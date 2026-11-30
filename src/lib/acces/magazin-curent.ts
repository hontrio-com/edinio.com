import "server-only";

import { cookies } from "next/headers";
import type { PostgrestMaybeSingleResponse, PostgrestResponse, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { DOAR_PROPRIETARUL, type Calitate, type Cerinta } from "./cerinte";
import { magazinulCuCalitate, magazinulMeuSauNimic, type RandMagazin } from "./magazin";

/*
 * MAGAZINUL CURENT: „in ce magazin lucreaza contul acum?”
 *
 * Pana la etapa E2 a lucrarii „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md),
 * 56 de pagini, actiuni si rute raspundeau singure, fiecare in felul ei: unele luau cel mai NOU magazin al contului,
 * altele cel mai VECHI, altele pe oricare (`limit(1)` fara ordine). Cu un singur magazin pe cont e totuna. Cu doua,
 * panoul ar fi aratat comenzile unuia langa produsele celuilalt, fara nicio eroare.
 *
 * Acum raspunsul e unul singur:
 *   1. magazinul ALES in acest browser (cookie-ul `COOKIE_MAGAZIN`), daca omul lucreaza in el (e proprietar sau
 *      membru activ);
 *   2. altfel cel mai nou magazin AL LUI, adica exact ce arata panoul inainte;
 *   3. altfel (un cont care e doar membru) primul magazin in care a fost primit.
 *
 * ETAPA E7: fiecare pagina spune si CE cere (`cerinta`, de pilda `comenzi.vede`). Intai se afla magazinul curent,
 * dupa regulile de mai sus, apoi se intreaba daca omul are in EL ce cere pagina. Fara permisiune, raspunsul e
 * `data: null` (pagina il duce in panou), NU alt magazin: altfel cadrul ar arata un magazin, iar pagina datele altuia.
 *
 * ⚠ COOKIE-UL NU DOVEDESTE NIMIC. E un identificator venit din browser: oricine il poate schimba de mana. De aceea
 * magazinul ales se cere MEREU impreuna cu `user_id = contul logat`; un identificator strain nu gaseste niciun rand si
 * se cade pe regula 2. Cookie-ul alege INTRE magazinele omului, nu ii da acces la altele.
 *
 * ⚠ PAGINILE isi iau magazinul de aici. ACTIUNILE il primesc de la pagina, ca argument, si il verifica prin
 * `magazinulMeu` (`./magazin`). Asa, doua file deschise pe doua magazine nu se incurca la salvare: fiecare salveaza in
 * magazinul paginii ei, nu in cel pe care s-a intamplat sa-l aleaga cealalta fila intre timp.
 *
 * ⚠ `magazinulCurent` e NUMAI pentru contul LOGAT, intr-o cerere. Pentru „magazinul contului X”, intrebat de un
 * webhook, de un cron sau de un administrator despre ALT cont, exista `magazinulContului`: acolo cookie-ul din
 * browserul celui care intreaba n-are ce cauta.
 *
 * Tipurile intoarse sunt scrise de mana, din acelasi motiv ca in `./magazin`: tipul dedus al unui lant PostgREST
 * exportat umple memoria compilatorului.
 */

type ClientBaza = SupabaseClient<Database>;

/** Cookie-ul in care sta magazinul ales in acest browser. Il scrie comutatorul de magazin (etapa E5). */
export const COOKIE_MAGAZIN = "edinio_magazin";

/**
 * Cum se scrie cookie-ul magazinului ales (`lib/actions/magazin-curent.actions.ts`, singurul loc care il scrie):
 *  - `httpOnly`: JavaScript din pagina nu il citeste si nu il schimba. Nu e un secret (e un identificator pe care omul
 *    il vede in adresele panoului), dar asa singura cale de a-l schimba e actiunea care il verifica;
 *  - `lax`: pleaca la navigarile catre panou (un link dintr-un e-mail deschide magazinul ales), nu si la cererile
 *    pornite de alte site-uri;
 *  - un an: alegerea ramane intre vizite. Pe un browser fara cookie se cade pe ultimul magazin folosit.
 */
export const OPTIUNI_COOKIE_MAGAZIN = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
};

const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identificatorul magazinului ales in acest browser, daca exista si arata a identificator. NU e verificat: spune doar
 * ce a cerut browserul. In afara unei cereri (cron, webhook) nu exista cookie-uri si raspunsul e `null`.
 */
export async function magazinAlesInBrowser(): Promise<string | null> {
  try {
    const valoare = (await cookies()).get(COOKIE_MAGAZIN)?.value;
    return valoare && ARATA_A_ID.test(valoare) ? valoare : null;
  } catch {
    return null;
  }
}

/*
 * ⚠ „MAGAZINUL CURENT” E POARTA UNEI PAGINI, nu a unei fapte. Il cer paginile panoului (care deseneaza magazinul ales
 * in browser); actiunile si rutele isi primesc magazinul de la pagina si trec prin `magazinulMeu` si rudele lui. De
 * aceea trecerea pe aici NU se scrie in jurnal: deschiderea editorului nu e „a editat pagini”. O proba
 * (`permisiuni-pe-functii.test.ts`) nu lasa o actiune ori o ruta sa ceara o fapta pe drumul acesta.
 */
const DESCHIDERE = { deschidere: true } as const;

/**
 * Magazinul curent, cu alegerea data din afara. E miezul lui `magazinulCurent`, despartit de citirea cookie-ului ca sa
 * poata fi probat: `ales` e ce a cerut browserul (sau `null`).
 *
 * Pentru un PROPRIETAR e o singura interogare, ca pana la E7.
 */
export async function magazinulCurentCu<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  ales: string | null,
  cerinta: Cerinta,
  coloane?: C,
): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  const cerute = (coloane ?? "id") as C;
  if (ales) {
    const { raspuns, calitate } = await magazinulCuCalitate(db, contId, ales, cerinta, cerute, DESCHIDERE);
    /* Gasit, sau o eroare adevarata a bazei: in ambele cazuri raspunsul e cel de dat mai departe. */
    if (raspuns.data || raspuns.error) return raspuns;
    /*
     * Negasit. Daca omul LUCREAZA in magazinul ales, dar rolul lui n-are ce cere pagina, magazinul curent ramane
     * acesta, iar raspunsul e „nimic”. La fel cand baza n-a putut spune daca lucreaza („nu stiu” nu-l muta in alt
     * magazin). Doar un magazin in care nu lucreaza deloc lasa locul regulilor urmatoare.
     */
    if (calitate !== null) return raspuns;
  }
  const alLui = await db
    .from("businesses")
    .select(cerute)
    .eq("user_id", contId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (alLui.data || alLui.error || cerinta === DOAR_PROPRIETARUL) return alLui;

  /* Niciun magazin al lui: un cont care e doar membru lucreaza in primul magazin in care a fost primit. */
  const primul = await db
    .from("membri_magazin")
    .select("business_id")
    .eq("user_id", contId)
    .eq("stare", "activ")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (primul.error || !primul.data) return alLui;
  return magazinulMeuSauNimic(db, contId, primul.data.business_id, cerinta, cerute, DESCHIDERE);
}

/**
 * Magazinul in care lucreaza acum contul LOGAT, daca are in el ce cere pagina. `data: null`, fara eroare, cand contul
 * nu lucreaza in niciun magazin sau cand rolul lui n-are permisiunea ceruta. Fara `coloane` cere doar `id`.
 */
export async function magazinulCurent<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  cerinta: Cerinta,
  coloane?: C,
): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  return magazinulCurentCu(db, contId, await magazinAlesInBrowser(), cerinta, coloane);
}

/**
 * Cel mai nou magazin al contului `contId`, FARA cookie. Pentru cine intreaba despre un cont care nu e neaparat al
 * lui: webhookul de plata, facturile din Admin. Pana la etapa E3 (abonament pe magazin), „magazinul contului” e
 * magazinul pe care se scrie factura abonamentului.
 */
export function magazinulContului<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  coloane?: C,
): PromiseLike<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  return db
    .from("businesses")
    .select((coloane ?? "id") as C)
    .eq("user_id", contId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
}

/** Toate magazinele contului `contId`, cel mai nou primul. Din lista asta se face comutatorul de magazin. */
export function magazineleContului<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  coloane?: C,
): PromiseLike<PostgrestResponse<RandMagazin<C>>> {
  return db
    .from("businesses")
    .select((coloane ?? "id") as C)
    .eq("user_id", contId)
    .order("created_at", { ascending: false });
}

export interface MagazinDeLucru<C extends string> {
  magazin: RandMagazin<C>;
  calitate: Calitate;
}

/** Magazinele in care lucreaza omul; `eroare` = una dintre citiri a cazut, deci lista poate fi incompleta. */
export interface ListaDeLucru<C extends string> {
  magazine: MagazinDeLucru<C>[];
  eroare: boolean;
}

interface RandCalitate {
  business_id: string;
  created_at: string;
  rol: { id: string; cheie: string | null; nume: string; permisiuni: string[]; business_id: string | null } | null;
}

/**
 * Toate magazinele in care LUCREAZA contul: ale lui (cel mai nou primul), apoi cele in care e membru activ (in
 * ordinea in care a fost primit), fiecare cu calitatea lui acolo. Din lista asta se fac cadrul panoului si
 * comutatorul de magazin. `eroare` = baza n-a raspuns la una dintre citiri (lista poate fi incompleta).
 * Coloanele cerute trebuie sa cuprinda `id`: dupa el se leaga fiecare magazin de calitatea omului.
 *
 * ⚠ `magazineleContului` ramane „magazinele al caror PROPRIETAR e contul”: pentru Admin, facturi si abonament.
 */
export async function magazineleInCareLucrez<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  coloane?: C,
): Promise<ListaDeLucru<C>> {
  const cerute = (coloane ?? "id") as C;
  const [aleLui, caMembru] = await Promise.all([
    db.from("businesses").select(cerute).eq("user_id", contId).order("created_at", { ascending: false }),
    db
      .from("membri_magazin")
      .select("business_id, created_at, rol:roluri_magazin(id, cheie, nume, permisiuni, business_id)")
      .eq("user_id", contId)
      .eq("stare", "activ")
      .order("created_at", { ascending: true }),
  ]);
  const magazine: MagazinDeLucru<C>[] = ((aleLui.data ?? []) as RandMagazin<C>[]).map((magazin) => ({
    magazin,
    calitate: { fel: "proprietar" },
  }));
  let eroare = !!aleLui.error || !!caMembru.error;

  /* Un rol care nu e de sistem si nu e al acelui magazin nu deschide nimic (aceeasi conditie ca in poarta). */
  const calitati = ((caMembru.data ?? []) as unknown as RandCalitate[]).filter(
    (r) => r.rol && (r.rol.business_id === null || r.rol.business_id === r.business_id),
  );
  if (calitati.length > 0) {
    const iduri = calitati.map((r) => r.business_id);
    const deMembru = await db.from("businesses").select(cerute).in("id", iduri);
    if (deMembru.error) eroare = true;
    const dupaId = new Map(((deMembru.data ?? []) as unknown as (RandMagazin<C> & { id: string })[]).map((m) => [m.id, m]));
    for (const r of calitati) {
      const magazin = dupaId.get(r.business_id);
      if (!magazin || !r.rol) continue;
      magazine.push({
        magazin,
        calitate: { fel: "membru", rol: { id: r.rol.id, cheie: r.rol.cheie, nume: r.rol.nume }, permisiuni: r.rol.permisiuni ?? [] },
      });
    }
  }
  return { magazine, eroare };
}

/**
 * Din lista magazinelor contului (cea de la `magazineleContului`, cel mai nou primul), cel curent: cel ales in browser
 * daca e in lista, altfel primul. Pentru locurile care au deja lista si nu mai fac inca o citire.
 */
export function curentulDinLista<T extends { id: string }>(magazine: readonly T[], ales: string | null): T | null {
  if (magazine.length === 0) return null;
  return (ales ? magazine.find((m) => m.id === ales) : undefined) ?? magazine[0];
}
