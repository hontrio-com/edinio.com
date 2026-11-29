import type { PostgrestMaybeSingleResponse, PostgrestSingleResponse, SupabaseClient } from "@supabase/supabase-js";
import type { UnstableGetResult } from "@supabase/postgrest-js";
import type { Database } from "@/types/database.types";

/*
 * POARTA: „am voie in magazinul acesta?”
 *
 * Pana la lucrarea „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md), fiecare
 * actiune, ruta si pagina isi scria singura intrebarea, de 183 de ori, in aceeasi forma:
 *
 *     supabase.from("businesses").select("id").eq("id", magazinId).eq("user_id", user.id).single()
 *
 * Intrebarea era de fapt „magazinul primit de la pagina e al contului logat?”. Cat timp raspunsul sta scris in 183 de
 * locuri, nu se poate schimba: la roluri, „e al contului” devine „e al contului SAU contul e membru cu permisiunea
 * ceruta”, iar o singura copie uitata lasa un om fara drept sa treaca, ori il tine afara pe unul care are.
 *
 * De aceea intrebarea sta aici, o singura data. O proba statica (`poarta-unica.test.ts`) pica daca apare iar scrisa de
 * mana in alt fisier.
 *
 * ETAPA E1 (acum): regula e EXACT cea de dinainte, proprietarul. Functiile intorc acelasi raspuns PostgREST ca lantul
 * pe care il inlocuiesc (`data` + `error`), deci codul din jurul lor nu s-a schimbat cu nimic.
 * ETAPA E7: primesc si permisiunea ceruta (`comenzi.editeaza`, `produse.vede` ...) si lasa sa treaca si membrii.
 *
 * `coloane` e sirul dat lui `.select()`. Tipul randului se deduce din el, ca la un `.select()` scris direct: cu
 * `"id, slug"`, `data.slug` e `string`, iar o coloana neceruta nu exista pe tip.
 *
 * ⚠ TIPUL INTORS E SCRIS DE MANA, SI NU DE FRUMUSETE. Lasat pe seama compilatorului, tipul dedus al unei functii
 * EXPORTATE care intoarce un constructor de interogari PostgREST trage dupa el toata schema bazei. Cat timp lantul
 * statea in corpul unei actiuni, tipul nu parasea functia. Exportat de aici, compilatorul trebuie sa-l SCRIE in
 * semnatura modulului (o face la fiecare `tsc` incremental, ca sa stie ce fisiere depind de el), iar scrierea lui a
 * umplut memoria: masurat pe 29.11.2026, `tsc --noEmit` a cazut cu „heap out of memory” si la 4, si la 8 GB, desi
 * aceeasi verificare, fara modul incremental, trecea curat cu 3,6 GB. Cu tipul scris mai jos, semnatura e un rand.
 * Daca adaugi aici o functie care intoarce un lant, scrie-i tipul la fel.
 */

type ClientBaza = SupabaseClient<Database>;
type Public = Database["public"];
type TabelMagazine = Public["Tables"]["businesses"];

/** Randul pe care il da `.select(C)` pe `businesses`: aceeasi deducere ca la un `.select()` scris direct. */
export type RandMagazin<C extends string> = UnstableGetResult<
  Public,
  TabelMagazine["Row"],
  "businesses",
  TabelMagazine["Relationships"],
  C,
  Database["__InternalSupabase"]
>;

/**
 * Magazinul `magazinId`, daca e al contului `contId`. Cu zero randuri intoarce eroare (ca `.single()`).
 * Fara `coloane` cere doar `id`: destul cand intrebarea e numai „am voie?”.
 */
export function magazinulMeu<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  coloane?: C,
): PromiseLike<PostgrestSingleResponse<RandMagazin<C>>> {
  return db
    .from("businesses")
    .select((coloane ?? "id") as C)
    .eq("id", magazinId)
    .eq("user_id", contId)
    .single();
}

/** La fel, dar cu zero randuri intoarce `data: null` FARA eroare (ca `.maybeSingle()`). */
export function magazinulMeuSauNimic<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  coloane?: C,
): PromiseLike<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  return db
    .from("businesses")
    .select((coloane ?? "id") as C)
    .eq("id", magazinId)
    .eq("user_id", contId)
    .maybeSingle();
}
