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

/** Raspunsul la „pentru ce magazin e cererea asta?” (vezi `magazinulNumit`). */
export type MagazinNumit<C extends string> =
  | { fel: "gasit"; magazin: RandMagazin<C> }
  /** Magazinul numit nu e al contului, sau nu exista. */
  | { fel: "strain" }
  /** Cererea n-a numit magazinul, iar contul are mai multe: nu se ghiceste. */
  | { fel: "nenumit" }
  /** Cererea n-a numit magazinul, iar contul n-are niciunul. */
  | { fel: "fara-magazin" }
  /** Baza n-a raspuns: „nu stiu”, nu „nu ai voie”. */
  | { fel: "eroare" };

const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Magazinul NUMIT de o cerere (ruta de API), verificat prin poarta. Pentru rutele care pana la etapa E5 isi luau
 * magazinul din cookie.
 *
 * ⚠ DE CE NU DIN COOKIE. Cookie-ul spune ce magazin a ales omul ULTIMA oara in browserul lui, nu ce arata fila din
 * care a pornit cererea. Cu doua file deschise pe doua magazine, „descarca produsele” ori „plateste factura” ar fi
 * lucrat pe celalalt magazin, fara nicio eroare. Pagina stie ce magazin arata si il trimite.
 *
 * `numit` vine din corpul cererii sau din adresa, deci poate fi orice. Fara nume, raspunsul nu se ghiceste: un cont cu
 * UN singur magazin lucreaza in el (asa merg mai departe si filele deschise inainte de o urcare, care inca nu trimit
 * magazinul), iar unul cu mai multe primeste `nenumit`.
 */
export async function magazinulNumit<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  numit: unknown,
  coloane?: C,
): Promise<MagazinNumit<C>> {
  if (typeof numit === "string" && numit !== "") {
    /* Un text care nu arata a identificator nu ajunge la baza: ar fi raspuns cu o eroare de tip, nu cu „nu e al tau”. */
    if (!ARATA_A_ID.test(numit)) return { fel: "strain" };
    const { data, error } = await magazinulMeuSauNimic(db, contId, numit, coloane);
    if (error) return { fel: "eroare" };
    return data ? { fel: "gasit", magazin: data } : { fel: "strain" };
  }
  if (numit !== undefined && numit !== null && numit !== "") return { fel: "strain" };

  /* Doua randuri ajung ca sa stii daca e unul singur. */
  const { data, error } = await db
    .from("businesses")
    .select((coloane ?? "id") as C)
    .eq("user_id", contId)
    .order("created_at", { ascending: false })
    .limit(2);
  if (error || !data) return { fel: "eroare" };
  if (data.length === 0) return { fel: "fara-magazin" };
  if (data.length > 1) return { fel: "nenumit" };
  return { fel: "gasit", magazin: data[0] as RandMagazin<C> };
}
