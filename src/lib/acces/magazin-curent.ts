import "server-only";

import { cookies } from "next/headers";
import type { PostgrestMaybeSingleResponse, PostgrestResponse, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import type { RandMagazin } from "./magazin";

/*
 * MAGAZINUL CURENT: „in ce magazin lucreaza contul acum?”
 *
 * Pana la etapa E2 a lucrarii „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md),
 * 56 de pagini, actiuni si rute raspundeau singure, fiecare in felul ei: unele luau cel mai NOU magazin al contului,
 * altele cel mai VECHI, altele pe oricare (`limit(1)` fara ordine). Cu un singur magazin pe cont e totuna. Cu doua,
 * panoul ar fi aratat comenzile unuia langa produsele celuilalt, fara nicio eroare.
 *
 * Acum raspunsul e unul singur:
 *   1. magazinul ALES in acest browser (cookie-ul `COOKIE_MAGAZIN`), daca e al contului;
 *   2. altfel cel mai nou magazin al contului, adica exact ce arata panoul inainte.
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

/**
 * Magazinul curent, cu alegerea data din afara. E miezul lui `magazinulCurent`, despartit de citirea cookie-ului ca sa
 * poata fi probat: `ales` e ce a cerut browserul (sau `null`).
 */
export async function magazinulCurentCu<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  ales: string | null,
  coloane?: C,
): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  const cerute = (coloane ?? "id") as C;
  if (ales) {
    const alRaspuns = await db.from("businesses").select(cerute).eq("id", ales).eq("user_id", contId).maybeSingle();
    /* Gasit, sau o eroare adevarata a bazei: in ambele cazuri raspunsul e cel de dat mai departe. */
    if (alRaspuns.data || alRaspuns.error) return alRaspuns;
  }
  return await db
    .from("businesses")
    .select(cerute)
    .eq("user_id", contId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
}

/**
 * Magazinul in care lucreaza acum contul LOGAT. `data: null`, fara eroare, cand contul n-are niciun magazin.
 * Fara `coloane` cere doar `id`.
 */
export async function magazinulCurent<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  coloane?: C,
): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  return magazinulCurentCu(db, contId, await magazinAlesInBrowser(), coloane);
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

/**
 * Din lista magazinelor contului (cea de la `magazineleContului`, cel mai nou primul), cel curent: cel ales in browser
 * daca e in lista, altfel primul. Pentru locurile care au deja lista si nu mai fac inca o citire.
 */
export function curentulDinLista<T extends { id: string }>(magazine: readonly T[], ales: string | null): T | null {
  if (magazine.length === 0) return null;
  return (ales ? magazine.find((m) => m.id === ales) : undefined) ?? magazine[0];
}
