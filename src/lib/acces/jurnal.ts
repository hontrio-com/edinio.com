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

/** Ce se stie despre cererea in care s-a facut fapta. */
export interface Cerere {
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
function scrisaDeCurand(cheie: string, acum: number): boolean {
  const ultima = scriseDeCurand.get(cheie);
  if (ultima !== undefined && acum - ultima < FEREASTRA_MS) return true;
  if (scriseDeCurand.size > PREA_MULTE) scriseDeCurand.clear();
  scriseDeCurand.set(cheie, acum);
  return false;
}

/** Cheia sub care se tine minte o fapta a portii: magazinul, omul, permisiunea si daca a facut-o suportul. */
function cheiaFaptei(magazinId: string, contId: string, permisiune: string, caSuport: boolean): string {
  return `${magazinId}:${contId}:${permisiune}:${caSuport ? 1 : 0}`;
}

/*
 * RANDUL CU DETALIU IA LOCUL RANDULUI GENERAL. O actiune care isi scrie singura fapta („A șters un produs: Inel”) tine
 * minte aici cheia ei; randul general al portii pentru aceeasi apasare (amanat pana dupa raspuns) o gaseste si tace.
 * ⚠ Tinut separat de `scriseDeCurand`: cheia randurilor generale poarta si numele integrarii, iar un rand cu detaliu
 * trebuie sa le acopere pe toate, cu sau fara nume.
 */
const acoperite = new Map<string, number>();

function acoperaCuDetaliu(cheie: string, acum: number): void {
  if (acoperite.size > PREA_MULTE) acoperite.clear();
  acoperite.set(cheie, acum);
}

function acoperitaDeDetaliu(cheie: string, acum: number): boolean {
  const ultima = acoperite.get(cheie);
  return ultima !== undefined && acum - ultima < FEREASTRA_MS;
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

/**
 * Miezul scrierii unui rand al PORTII. Baza si clipa vin din afara: in aplicatie e clientul de serviciu si „acum”,
 * in probe o baza in memorie (`jurnal-reguli.test.ts`).
 */
export async function scrieRandulPortii(db: ClientDeServiciu, fapta: FaptaDeJurnal, cerere: Cerere, acum: number = Date.now()): Promise<void> {
  if (fapta.rol === null && !cerere.caSuport && !(await areEchipa(db, fapta.magazinId, acum))) return;
  const cheie = cheiaFaptei(fapta.magazinId, fapta.contId, fapta.permisiune, cerere.caSuport);
  /* Un rand cu detaliu a spus deja ce s-a facut la apasarea asta: cel general nu-l dubleaza. */
  if (acoperitaDeDetaliu(cheie, acum)) return;
  /* Integrarea la care s-a umblat face parte din cheie: doua integrari atinse in aceeasi jumatate de minut sunt doua randuri. */
  if (scrisaDeCurand(fapta.despre ? `${cheie}:${fapta.despre}` : cheie, acum)) return;
  await db.from("jurnal_magazin").insert({
    business_id: fapta.magazinId,
    user_id: fapta.contId,
    nume_om: await numeleOmului(db, fapta.contId),
    actiune: fapta.permisiune,
    ca_suport: cerere.caSuport,
    adresa_ip: cerere.adresaIp,
    detalii: { rol: fapta.rol ? fapta.rol.cheie ?? fapta.rol.nume : "proprietar", ...(fapta.despre ? { nume: fapta.despre } : null) },
  });
}

async function scrie(fapta: FaptaDeJurnal, cerere: Cerere): Promise<void> {
  try {
    await scrieRandulPortii(createAdminClient(), fapta, cerere);
  } catch {
    /* jurnalul nu opreste nimic */
  }
}

/** Pentru probe: uita tot ce tinea minte modulul (randuri scrise de curand, magazine cu echipa, nume). */
export function uitaCeTineaMinteJurnalul(): void {
  scriseDeCurand.clear();
  acoperite.clear();
  echipa.clear();
  nume.clear();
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
  if (fapta.permisiune) acoperaCuDetaliu(cheiaFaptei(fapta.magazinId, fapta.contId, fapta.permisiune, cerere.caSuport), Date.now());
  await scrieCuDetaliu(fapta, cerere);
}

/** O fapta sensibila facuta dintr-o actiune care a trecut de poarta fara sa afle in ce calitate lucreaza omul. */
export interface FaptaDinModul {
  magazinId: string;
  contId: string;
  /** Cheia faptei, din `FAPTE_CU_DETALIU`. */
  actiune: CheieFapta;
  /** Permisiunea cu care a trecut de poarta: randul general al portii pentru aceeasi apasare nu se mai scrie. */
  permisiune: Permisiune;
  tintaTip?: string;
  tintaId?: string;
  detalii?: Record<string, unknown>;
}

/**
 * Scrie in jurnal o fapta SENSIBILA dintr-un modul, cu detaliul ei: ce pret, ce produs, cate comenzi (PLAN.md 5.7).
 * Pentru actiunile vechi, care trec de poarta prin `magazinulMeu` si nu stiu daca omul e proprietar ori membru:
 * calitatea se citeste aici, din baza.
 *
 * Aceeasi regula ca la randurile portii: fapta PROPRIETARULUI se scrie numai intr-un magazin care are echipa (ori cand
 * e facuta de suportul Edinio din contul lui). Intr-un magazin cu un singur om, jurnalul n-ar spune nimic nou.
 * ⚠ Nu arunca si nu opreste nimic: e o urma. Cel care cheama o asteapta, ca randul sa plece inaintea raspunsului.
 */
export async function noteazaFaptaCuDetaliu(fapta: FaptaDinModul): Promise<void> {
  try {
    await scrieFaptaDinModul(createAdminClient(), await cerereaInCurs(), fapta);
  } catch {
    /* jurnalul nu opreste nimic */
  }
}

/** Miezul lui `noteazaFaptaCuDetaliu`, cu baza, cererea si clipa date din afara (probele dau o baza in memorie). */
export async function scrieFaptaDinModul(db: ClientDeServiciu, cerere: Cerere, fapta: FaptaDinModul, acum: number = Date.now()): Promise<void> {
  const { data: magazin } = await db.from("businesses").select("user_id").eq("id", fapta.magazinId).maybeSingle();
  if (!magazin) return;
  let rol = "proprietar";
  if (magazin.user_id === fapta.contId) {
    if (!cerere.caSuport && !(await areEchipa(db, fapta.magazinId, acum))) return;
  } else {
    const { data: membru } = await db
      .from("membri_magazin")
      .select("roluri_magazin(cheie, nume)")
      .eq("business_id", fapta.magazinId)
      .eq("user_id", fapta.contId)
      .maybeSingle();
    const r = (Array.isArray(membru?.roluri_magazin) ? membru?.roluri_magazin[0] : membru?.roluri_magazin) as
      { cheie: string | null; nume: string } | null | undefined;
    rol = r?.cheie ?? r?.nume ?? "membru";
  }
  /* Randul general al portii, amanat pana dupa raspuns, gaseste cheia tinuta minte si tace. */
  acoperaCuDetaliu(cheiaFaptei(fapta.magazinId, fapta.contId, fapta.permisiune, cerere.caSuport), acum);
  await db.from("jurnal_magazin").insert({
    business_id: fapta.magazinId,
    user_id: fapta.contId,
    nume_om: await numeleOmului(db, fapta.contId),
    actiune: fapta.actiune,
    ca_suport: cerere.caSuport,
    adresa_ip: cerere.adresaIp,
    tinta_tip: fapta.tintaTip ?? null,
    tinta_id: fapta.tintaId ?? null,
    detalii: { ...(fapta.detalii ?? {}), rol } as Json,
  });
}

/**
 * Scrie in jurnalul FIECARUI magazin in care lucreaza un cont ca suportul Edinio a intrat in el (PLAN.md 5.7:
 * „intrarea suportului Edinio in cont apare marcata ca atare”). O cheama ruta de preluare a contului, dupa ce
 * preluarea a reusit. Nu arunca: preluarea nu atarna de jurnal.
 */
export async function noteazaIntrareaSuportului(contId: string, adresaIp: string | null): Promise<void> {
  try {
    await scrieIntrareaSuportului(createAdminClient(), contId, adresaIp);
  } catch {
    /* jurnalul nu opreste nimic */
  }
}

/** Miezul lui `noteazaIntrareaSuportului`, cu baza data din afara (probele dau una in memorie). */
export async function scrieIntrareaSuportului(db: ClientDeServiciu, contId: string, adresaIp: string | null): Promise<void> {
  const [proprii, caMembru] = await Promise.all([
    db.from("businesses").select("id").eq("user_id", contId),
    db.from("membri_magazin").select("business_id").eq("user_id", contId).eq("stare", "activ"),
  ]);
  const magazine = new Map<string, string>();
  for (const m of proprii.data ?? []) magazine.set(m.id, "proprietar");
  for (const m of caMembru.data ?? []) if (!magazine.has(m.business_id)) magazine.set(m.business_id, "membru");
  if (magazine.size === 0) return;
  const numeOm = await numeleOmului(db, contId);
  await db.from("jurnal_magazin").insert([...magazine].map(([magazinId, rol]) => ({
    business_id: magazinId,
    user_id: contId,
    nume_om: numeOm,
    actiune: "suport.intrare" satisfies CheieFapta,
    ca_suport: true,
    adresa_ip: adresaIp,
    tinta_tip: "cont",
    tinta_id: contId,
    detalii: { rol, nume: numeOm ? `contul lui ${numeOm}` : null } as Json,
  })));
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
