import "server-only";

import { after } from "next/server";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { COOKIE_IMPERSONARE } from "@/lib/auth/marcaj-impersonare";
import { clientIpFromHeaders } from "@/lib/utils/rate-limit";
import type { Json } from "@/types/database.types";
import type { Calitate } from "./cerinte";
import type { FaptaDeJurnal } from "./magazin";
import type { Permisiune } from "./permisiuni";
import type { CheieFapta } from "@/lib/echipa/etichete-jurnal";

/*
 * JURNALUL MAGAZINULUI: cine, in ce magazin, ce a facut (docs/magazine-si-roluri/PLAN.md, capitolul 5.7).
 *
 * Il hraneste POARTA (`./magazin`): orice fapta care trece de ea ajunge aici. Aici se hotaraste ce se scrie si se
 * face scrierea: cu cheia de serviciu (tabelul nu se scrie din browser), dupa ce raspunsul a plecat, ca actiunea
 * omului sa nu astepte dupa jurnal.
 *
 * CE SE SCRIE:
 *   - faptele MEMBRILOR, mereu;
 *   - faptele facute de SUPORTUL Edinio din contul omului (impersonare), mereu, marcate `ca_suport`;
 *   - faptele PROPRIETARULUI, numai intr-un magazin care are echipa. Intr-un magazin cu un singur om jurnalul n-ar
 *     spune nimic nou si ar creste cu fiecare apasare a fiecarui comerciant.
 *
 * ⚠ O scriere cazuta nu opreste nimic si nu ajunge la om: jurnalul e o urma, nu o paza. Paza e poarta.
 * ⚠ Poarta e chemata de mai multe ori intr-o actiune (si de zeci de ori intr-un import pe bucati). Aceeasi fapta a
 * aceluiasi om, in acelasi magazin, se scrie o data la `FEREASTRA_MS`.
 *
 * Fisier de server (antetele cererii, cheia de serviciu). Poarta il incarca abia la prima fapta, ca sa ramana ea
 * insasi fara importuri de server.
 */

/** Cat timp aceeasi fapta (om, magazin, permisiune) nu se mai scrie a doua oara. */
const FEREASTRA_MS = 30_000;
/** Cat se tine minte ca magazinul ARE echipa, respectiv ca n-are (scurt, ca jurnalul sa porneasca odata cu primul membru). */
const ECHIPA_ARE_MS = 10 * 60_000;
const ECHIPA_NU_ARE_MS = 60_000;
/** Peste atatea chei, tinerile de minte se golesc: sunt doar o economie, nu o stare. */
const PREA_MULTE = 5_000;

type ClientDeServiciu = ReturnType<typeof createAdminClient>;

const scriseDeCurand = new Map<string, number>();
const echipa = new Map<string, { are: boolean; pana: number }>();
const nume = new Map<string, string>();

interface Cerere {
  caSuport: boolean;
  adresaIp: string | null;
}

/** Ce se poate afla despre cererea in curs. In afara unei cereri (cron, proba) nu se stie nimic. */
async function cerereaInCurs(): Promise<Cerere> {
  try {
    const [c, h] = await Promise.all([cookies(), headers()]);
    const ip = clientIpFromHeaders(h);
    return { caSuport: c.get(COOKIE_IMPERSONARE)?.value != null, adresaIp: ip && ip !== "unknown" ? ip : null };
  } catch {
    return { caSuport: false, adresaIp: null };
  }
}

/** S-a mai scris aceeasi fapta in ultimele `FEREASTRA_MS`? Daca nu, o tine minte ca scrisa acum. */
export function scrisaDeCurand(cheie: string, acum: number): boolean {
  const ultima = scriseDeCurand.get(cheie);
  if (ultima !== undefined && acum - ultima < FEREASTRA_MS) return true;
  if (scriseDeCurand.size > PREA_MULTE) scriseDeCurand.clear();
  scriseDeCurand.set(cheie, acum);
  return false;
}

/** Are magazinul macar un om in echipa (activ sau suspendat)? La „nu stiu” raspunde da: mai bine un rand in plus. */
async function areEchipa(db: ClientDeServiciu, magazinId: string, acum: number): Promise<boolean> {
  const stiut = echipa.get(magazinId);
  if (stiut && stiut.pana > acum) return stiut.are;
  const { data, error } = await db.from("membri_magazin").select("user_id").eq("business_id", magazinId).limit(1);
  if (error) return true;
  const are = (data ?? []).length > 0;
  if (echipa.size > PREA_MULTE) echipa.clear();
  echipa.set(magazinId, { are, pana: acum + (are ? ECHIPA_ARE_MS : ECHIPA_NU_ARE_MS) });
  return are;
}

/** Numele omului, scris in rand: jurnalul ramane de citit si dupa ce contul lui dispare. */
async function numeleOmului(db: ClientDeServiciu, contId: string): Promise<string> {
  const stiut = nume.get(contId);
  if (stiut !== undefined) return stiut;
  const { data } = await db.from("users_profile").select("full_name").eq("id", contId).maybeSingle();
  const gasit = (data?.full_name ?? "").trim();
  if (nume.size > PREA_MULTE) nume.clear();
  nume.set(contId, gasit);
  return gasit;
}

async function scrie(fapta: FaptaDeJurnal, cerere: Cerere): Promise<void> {
  try {
    const acum = Date.now();
    const db = createAdminClient();
    if (fapta.rol === null && !cerere.caSuport && !(await areEchipa(db, fapta.magazinId, acum))) return;
    if (scrisaDeCurand(`${fapta.magazinId}:${fapta.contId}:${fapta.permisiune}:${cerere.caSuport ? 1 : 0}`, acum)) return;
    await db.from("jurnal_magazin").insert({
      business_id: fapta.magazinId,
      user_id: fapta.contId,
      nume_om: await numeleOmului(db, fapta.contId),
      actiune: fapta.permisiune,
      ca_suport: cerere.caSuport,
      adresa_ip: cerere.adresaIp,
      detalii: { rol: fapta.rol ? fapta.rol.cheie ?? fapta.rol.nume : "proprietar" },
    });
  } catch {
    /* jurnalul nu opreste nimic */
  }
}

// ───────────────────────────── faptele cu detaliu ─────────────────────────────

/**
 * O fapta scrisa cu DETALIU: ce anume s-a facut si asupra carui lucru (PLAN.md 5.7: echipa, abonament, chei de
 * integrari, exporturi, stergeri, proprietate). O scrie chiar actiunea, dupa ce fapta a reusit.
 */
export interface FaptaCuDetaliu {
  magazinId: string;
  contId: string;
  /**
   * Cheia faptei in jurnal (`echipa.invitatie_trimisa` ...): una din lista `FAPTE_CU_DETALIU`, unde isi are si textul.
   * NU e o permisiune: permisiunile sunt cheile randurilor scrise singure de poarta.
   */
  actiune: CheieFapta;
  /** In ce calitate a facut-o omul. */
  calitate: Calitate;
  /**
   * Permisiunea cu care a trecut de poarta. Cu ea, randul general pe care poarta l-ar fi scris pentru aceeasi apasare
   * nu se mai scrie: in jurnal ramane randul cu detaliu, nu doua randuri despre acelasi lucru.
   */
  permisiune?: Permisiune;
  tintaTip?: string;
  tintaId?: string;
  detalii?: Record<string, unknown>;
}

async function scrieCuDetaliu(fapta: FaptaCuDetaliu, cerere: Cerere): Promise<void> {
  try {
    const db = createAdminClient();
    await db.from("jurnal_magazin").insert({
      business_id: fapta.magazinId,
      user_id: fapta.contId,
      nume_om: await numeleOmului(db, fapta.contId),
      actiune: fapta.actiune,
      ca_suport: cerere.caSuport,
      adresa_ip: cerere.adresaIp,
      tinta_tip: fapta.tintaTip ?? null,
      tinta_id: fapta.tintaId ?? null,
      detalii: {
        ...(fapta.detalii ?? {}),
        rol: fapta.calitate.fel === "membru" ? fapta.calitate.rol.cheie ?? fapta.calitate.rol.nume : "proprietar",
      } as Json,
    });
  } catch {
    /* jurnalul nu opreste nimic */
  }
}

/**
 * Scrie in jurnal o fapta cu detaliu. Spre deosebire de randurile portii, se scrie MEREU (si pentru proprietarul
 * unui magazin fara echipa, si a doua oara in aceleasi 30 de secunde): sunt faptele dupa care se cauta mai tarziu.
 * Se asteapta: cel care cheama stie ca randul a plecat inainte sa raspunda omului.
 */
export async function noteazaInJurnal(fapta: FaptaCuDetaliu): Promise<void> {
  const cerere = await cerereaInCurs();
  /* Randul general al portii, pentru aceeasi apasare, e amanat pana dupa raspuns: gaseste cheia tinuta minte si tace. */
  if (fapta.permisiune) scrisaDeCurand(`${fapta.magazinId}:${fapta.contId}:${fapta.permisiune}:${cerere.caSuport ? 1 : 0}`, Date.now());
  await scrieCuDetaliu(fapta, cerere);
}

/** Da fapta jurnalului, fara ca cel care cheama sa astepte. */
export function scrieFaptaInJurnal(fapta: FaptaDeJurnal): void {
  void cerereaInCurs().then((cerere) => {
    try {
      /* Dupa raspuns: pe gazduirea fara server, o promisiune lasata in urma poate fi taiata odata cu cererea. */
      after(() => scrie(fapta, cerere));
    } catch {
      void scrie(fapta, cerere);
    }
  });
}
