import type { PostgrestMaybeSingleResponse, PostgrestSingleResponse, SupabaseClient } from "@supabase/supabase-js";
import type { UnstableGetResult } from "@supabase/postgrest-js";
import type { Database } from "@/types/database.types";
import {
  DOAR_PROPRIETARUL, eFapta, permisiuneaFolosita, trece, type Calitate, type Cerinta, type RolMembru,
} from "./cerinte";
import type { IntegrareInJurnal } from "@/lib/echipa/etichete-jurnal";

/*
 * POARTA: „am voie, in magazinul acesta, sa fac lucrul acesta?”
 *
 * Pana la lucrarea „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md), fiecare
 * actiune, ruta si pagina isi scria singura intrebarea, de 183 de ori, in aceeasi forma:
 *
 *     supabase.from("businesses").select("id").eq("id", magazinId).eq("user_id", user.id).single()
 *
 * Intrebarea era de fapt „magazinul primit de la pagina e al contului logat?”. Cat timp raspunsul statea scris in 183
 * de locuri, nu se putea schimba. De la etapa E1 sta aici, o singura data, iar o proba statica
 * (`poarta-unica.test.ts`) pica daca apare iar scrisa de mana in alt fisier.
 *
 * ETAPA E7: intrebarea are si a doua jumatate. Fiecare chemare spune CE cere (`cerinta`, vezi `./cerinte`): o
 * permisiune (`comenzi.editeaza`), una dintr-o lista, „orice om care lucreaza in magazin” sau „doar proprietarul”.
 * Trece:
 *   - PROPRIETARUL magazinului, mereu, cu aceeasi singura interogare ca pana acum;
 *   - un MEMBRU activ al magazinului, daca rolul lui are permisiunea ceruta.
 * Cerinta e obligatorie: o chemare care n-o da nu se compileaza. Asa fiecare actiune, ruta si pagina isi DECLARA
 * permisiunea, iar lista lor se poate citi din cod (`permisiuni-pe-functii.test.ts`).
 *
 * Functiile intorc acelasi raspuns PostgREST ca lantul pe care l-au inlocuit (`data` + `error`), deci codul din jurul
 * lor nu s-a schimbat. Un membru fara permisiune primeste exact raspunsul unui strain: zero randuri.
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

// ───────────────────────────── jurnalul ─────────────────────────────

export interface FaptaDeJurnal {
  magazinId: string;
  contId: string;
  /** Permisiunea cu care a trecut omul: spune ce fel de fapta a fost. */
  permisiune: string;
  /** Rolul membrului; `null` = proprietarul magazinului. */
  rol: RolMembru | null;
  /** La ce lucru anume s-a umblat (numele integrarii), cand poarta a fost chemata cu el. Lipseste altfel. */
  despre?: string;
}

type ScriitorJurnal = (fapta: FaptaDeJurnal) => void;
/** `undefined` = inca neincarcat; `null` = fara jurnal (probe, sau incarcarea a cazut). */
let scriitorJurnal: ScriitorJurnal | null | undefined;

/** Pentru probe: pune un scriitor de jurnal care doar tine minte, sau `null` ca sa nu se scrie nimic. */
export function puneScriitorulDeJurnal(scriitor: ScriitorJurnal | null | undefined): void {
  scriitorJurnal = scriitor;
}

/*
 * O fapta trecuta de poarta se da scriitorului de jurnal, fara ca actiunea sa astepte dupa el si fara ca o scriere
 * cazuta s-o opreasca. Scriitorul adevarat (`./jurnal`) foloseste cheia de serviciu si antetele cererii, deci se
 * incarca abia la prima fapta: fisierul acesta ramane fara importuri de server si se poate proba.
 *
 * Ce ajunge de fapt in jurnal hotaraste scriitorul (faptele membrilor, ale suportului Edinio si, intr-un magazin cu
 * echipa, ale proprietarului). Vederile nu ajung aici deloc.
 */
function noteazaFapta(calitate: Calitate, magazinId: string, contId: string, cerinta: Cerinta, despre?: string): void {
  if (scriitorJurnal === null || !eFapta(cerinta)) return;
  const permisiune = permisiuneaFolosita(calitate, cerinta);
  if (!permisiune) return;
  const fapta: FaptaDeJurnal = {
    magazinId, contId, permisiune, rol: calitate.fel === "membru" ? calitate.rol : null, ...(despre ? { despre } : null),
  };
  if (scriitorJurnal) {
    try { scriitorJurnal(fapta); } catch { /* jurnalul nu opreste nimic */ }
    return;
  }
  void import("./jurnal")
    .then((m) => { scriitorJurnal = m.scrieFaptaInJurnal; m.scrieFaptaInJurnal(fapta); })
    .catch(() => { scriitorJurnal = null; });
}

const PROPRIETAR: Calitate = { fel: "proprietar" };

/** Cum e chemata poarta. */
export interface OptiuniPoarta {
  /**
   * E DESCHIDEREA unei pagini, nu o fapta: omul a ajuns pe un ecran, n-a schimbat nimic. Trecerea nu se scrie in
   * jurnal, chiar daca pagina cere o permisiune de fapta (editorul se deschide cu `pagini.editeaza`, „Produs nou” cu
   * `produse.editeaza`). Fara ea, jurnalul scria „a editat pagini” la simpla deschidere a editorului, si chiar la
   * preincarcarea paginii de catre o legatura din meniu. Poarta verifica la fel; doar urma lipseste.
   */
  deschidere?: boolean;
  /**
   * LA CE LUCRU ANUME se umbla: numele integrarii. Ajunge in randul de jurnal, langa fapta („Conectează integrări și
   * le schimbă cheile, Netopia”). Nu se scrie de mana la fiecare chemare: fisierul unei integrari isi ia poarta cu
   * numele ei, o data (`poartaIntegrarii`, mai jos). Scris la chemare doar acolo unde un fisier tine mai multe integrari.
   */
  despre?: IntegrareInJurnal;
}

// ───────────────────────────── calitatea unui om intr-un magazin ─────────────────────────────

interface RandMembru {
  stare: string;
  rol: { id: string; cheie: string | null; nume: string; permisiuni: string[]; business_id: string | null } | null;
}

type CalitateDeMembru = Extract<Calitate, { fel: "membru" }> | { fel: "fara" } | { fel: "eroare" };

/**
 * Calitatea de MEMBRU a contului `contId` in magazinul `magazinId`: randul lui, daca e activ, cu rolul si
 * permisiunile. Merge si cu clientul omului logat (isi citeste randul lui), si cu cheia de serviciu.
 *
 * ⚠ Un rand suspendat nu da nimic. La fel un rol care nu e de sistem si nu e al ACESTUI magazin (aceeasi conditie
 * ca in `privat.magazinele_membrului`, din baza).
 */
export async function calitateaDeMembru(db: ClientBaza, contId: string, magazinId: string): Promise<CalitateDeMembru> {
  const { data, error } = await db
    .from("membri_magazin")
    .select("stare, rol:roluri_magazin(id, cheie, nume, permisiuni, business_id)")
    .eq("business_id", magazinId)
    .eq("user_id", contId)
    .maybeSingle();
  if (error) return { fel: "eroare" };
  const rand = data as RandMembru | null;
  if (!rand || rand.stare !== "activ" || !rand.rol) return { fel: "fara" };
  if (rand.rol.business_id !== null && rand.rol.business_id !== magazinId) return { fel: "fara" };
  return {
    fel: "membru",
    rol: { id: rand.rol.id, cheie: rand.rol.cheie, nume: rand.rol.nume },
    permisiuni: rand.rol.permisiuni ?? [],
  };
}

/**
 * Ce a aflat poarta despre om, pe langa raspuns: proprietar, membru (cu rolul lui), `null` = nu lucreaza in magazin,
 * `"eroare"` = baza n-a raspuns („nu stiu”).
 */
export type CalitateAflata = Calitate | null | "eroare";

/** PostgREST raspunde asa la `.single()` cu zero randuri: „nu e al tau”, nu „baza a cazut”. */
function eZeroRanduri(eroare: { code?: string } | null): boolean {
  return eroare?.code === "PGRST116";
}

/**
 * Magazinul, cerut de un MEMBRU: randul lui de membru si magazinul se citesc deodata. `magazin` e `null` cand omul nu
 * e membru activ, cand rolul lui nu are ce se cere, sau cand baza n-a raspuns („nu stiu” nu deschide nimic).
 */
async function drumulMembrului<C extends string>(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  cerinta: Cerinta,
  coloane: C,
  optiuni?: OptiuniPoarta,
): Promise<{ magazin: PostgrestSingleResponse<RandMagazin<C>> | null; calitate: CalitateAflata }> {
  const [membru, magazin] = await Promise.all([
    calitateaDeMembru(db, contId, magazinId),
    db.from("businesses").select(coloane).eq("id", magazinId).maybeSingle(),
  ]);
  if (membru.fel === "eroare") return { magazin: null, calitate: "eroare" };
  if (membru.fel !== "membru") return { magazin: null, calitate: null };
  if (!trece(membru, cerinta) || magazin.error || !magazin.data) return { magazin: null, calitate: membru };
  if (!optiuni?.deschidere) noteazaFapta(membru, magazinId, contId, cerinta, optiuni?.despre);
  return { magazin: magazin as unknown as PostgrestSingleResponse<RandMagazin<C>>, calitate: membru };
}

// ───────────────────────────── poarta ─────────────────────────────

/**
 * Magazinul `magazinId`, daca omul `contId` are voie in el la ce cere `cerinta`. Cu zero randuri intoarce eroare
 * (ca `.single()`). Fara `coloane` cere doar `id`: destul cand intrebarea e numai „am voie?”.
 */
export async function magazinulMeu<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  cerinta: Cerinta,
  coloane?: C,
  optiuni?: OptiuniPoarta,
): Promise<PostgrestSingleResponse<RandMagazin<C>>> {
  const cerute = (coloane ?? "id") as C;
  const alLui = await db.from("businesses").select(cerute).eq("id", magazinId).eq("user_id", contId).single();
  if (alLui.data) {
    if (!optiuni?.deschidere) noteazaFapta(PROPRIETAR, magazinId, contId, cerinta, optiuni?.despre);
    return alLui;
  }
  /* O eroare adevarata a bazei, ori o cerinta pe care o are doar proprietarul: raspunsul e acesta. */
  if (!eZeroRanduri(alLui.error) || cerinta === DOAR_PROPRIETARUL) return alLui;
  return (await drumulMembrului(db, contId, magazinId, cerinta, cerute, optiuni)).magazin ?? alLui;
}

/**
 * Ca `magazinulMeuSauNimic`, dar spune si in ce calitate a gasit omul. Pentru cine trebuie sa deosebeasca „nu lucreaza
 * in magazinul acesta” (`calitate: null`) de „lucreaza, dar rolul lui n-are ce se cere” (`calitate` de membru, fara
 * `data`): „magazinul curent” ramane pe magazinul ales in al doilea caz si cade pe altul doar in primul.
 *
 * Cu cerinta „doar proprietarul”, calitatea de membru nu se mai citeste: iese `null` si pentru un membru.
 */
export async function magazinulCuCalitate<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  cerinta: Cerinta,
  coloane?: C,
  optiuni?: OptiuniPoarta,
): Promise<{ raspuns: PostgrestMaybeSingleResponse<RandMagazin<C>>; calitate: CalitateAflata }> {
  const cerute = (coloane ?? "id") as C;
  const alLui = await db.from("businesses").select(cerute).eq("id", magazinId).eq("user_id", contId).maybeSingle();
  if (alLui.data) {
    if (!optiuni?.deschidere) noteazaFapta(PROPRIETAR, magazinId, contId, cerinta, optiuni?.despre);
    return { raspuns: alLui, calitate: PROPRIETAR };
  }
  if (alLui.error) return { raspuns: alLui, calitate: "eroare" };
  if (cerinta === DOAR_PROPRIETARUL) return { raspuns: alLui, calitate: null };
  const membru = await drumulMembrului(db, contId, magazinId, cerinta, cerute, optiuni);
  return { raspuns: membru.magazin ?? alLui, calitate: membru.calitate };
}

/** La fel ca `magazinulMeu`, dar cu zero randuri intoarce `data: null` FARA eroare (ca `.maybeSingle()`). */
export async function magazinulMeuSauNimic<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  magazinId: string,
  cerinta: Cerinta,
  coloane?: C,
  optiuni?: OptiuniPoarta,
): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> {
  return (await magazinulCuCalitate(db, contId, magazinId, cerinta, coloane, optiuni)).raspuns;
}

/** Raspunsul la „pentru ce magazin e cererea asta?” (vezi `magazinulNumit`). */
export type MagazinNumit<C extends string> =
  | { fel: "gasit"; magazin: RandMagazin<C> }
  /** Magazinul numit nu e al contului (nici ca membru cu ce se cere), sau nu exista. */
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
 * UN singur magazin AL LUI lucreaza in el (asa merg mai departe si filele deschise inainte de o urcare, care inca nu
 * trimit magazinul), iar unul cu mai multe primeste `nenumit`.
 *
 * ⚠ Fara nume se cauta doar printre magazinele PROPRII: un membru isi numeste mereu magazinul. Paginile panoului il
 * trimit toate, din etapa E5; ghicitul e pastrat doar pentru filele vechi ale proprietarilor.
 */
export async function magazinulNumit<const C extends string = "id">(
  db: ClientBaza,
  contId: string,
  numit: unknown,
  cerinta: Cerinta,
  coloane?: C,
  optiuni?: OptiuniPoarta,
): Promise<MagazinNumit<C>> {
  if (typeof numit === "string" && numit !== "") {
    /* Un text care nu arata a identificator nu ajunge la baza: ar fi raspuns cu o eroare de tip, nu cu „nu e al tau”. */
    if (!ARATA_A_ID.test(numit)) return { fel: "strain" };
    const { data, error } = await magazinulMeuSauNimic(db, contId, numit, cerinta, coloane, optiuni);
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

// ───────────────────────────── poarta unei integrari ─────────────────────────────

/** Functiile portii, cu numele unei integrari pus in randul de jurnal (vezi `poartaIntegrarii`). */
export interface PoartaIntegrarii {
  magazinulMeu<const C extends string = "id">(
    db: ClientBaza, contId: string, magazinId: string, cerinta: Cerinta, coloane?: C, optiuni?: OptiuniPoarta,
  ): Promise<PostgrestSingleResponse<RandMagazin<C>>>;
  magazinulCuCalitate<const C extends string = "id">(
    db: ClientBaza, contId: string, magazinId: string, cerinta: Cerinta, coloane?: C, optiuni?: OptiuniPoarta,
  ): Promise<{ raspuns: PostgrestMaybeSingleResponse<RandMagazin<C>>; calitate: CalitateAflata }>;
  magazinulMeuSauNimic<const C extends string = "id">(
    db: ClientBaza, contId: string, magazinId: string, cerinta: Cerinta, coloane?: C, optiuni?: OptiuniPoarta,
  ): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>>;
  magazinulNumit<const C extends string = "id">(
    db: ClientBaza, contId: string, numit: unknown, cerinta: Cerinta, coloane?: C, optiuni?: OptiuniPoarta,
  ): Promise<MagazinNumit<C>>;
}

/**
 * POARTA UNUI FISIER CARE LUCREAZA CU O INTEGRARE (etapa E8; docs/magazine-si-roluri/PLAN.md, capitolul 5.7: pentru
 * cheile de integrari, jurnalul scrie si detaliul).
 *
 * Aceleasi functii, cu aceleasi verificari. In plus, fiecare fapta trecuta de ele ajunge in jurnal cu numele
 * integrarii alaturi („Conectează integrări și le schimbă cheile, Netopia”). Fisierul de actiuni al unei integrari isi
 * ia poarta de aici, o data, sus, iar chemarile din el raman cum erau:
 *
 *     const { magazinulMeu } = poartaIntegrarii("Netopia");
 *
 * ⚠ Numele vine din COD, nu din cerere: un om din echipa nu poate face ca schimbarea cheilor de plata sa apara in
 * jurnal sub alt nume. De aceea nu s-a luat din adresa paginii din care a pornit cererea, pe care browserul o poate
 * scrie cum vrea.
 * ⚠ Randul ramane al portii: spune ca omul a trecut de ea catre integrarea aceea, nu si ce anume a schimbat acolo.
 */
export function poartaIntegrarii(despre: IntegrareInJurnal): PoartaIntegrarii {
  const cu = (optiuni?: OptiuniPoarta): OptiuniPoarta => ({ ...optiuni, despre });
  return {
    magazinulMeu: (db, contId, magazinId, cerinta, coloane, optiuni) => magazinulMeu(db, contId, magazinId, cerinta, coloane, cu(optiuni)),
    magazinulCuCalitate: (db, contId, magazinId, cerinta, coloane, optiuni) => magazinulCuCalitate(db, contId, magazinId, cerinta, coloane, cu(optiuni)),
    magazinulMeuSauNimic: (db, contId, magazinId, cerinta, coloane, optiuni) => magazinulMeuSauNimic(db, contId, magazinId, cerinta, coloane, cu(optiuni)),
    magazinulNumit: (db, contId, numit, cerinta, coloane, optiuni) => magazinulNumit(db, contId, numit, cerinta, coloane, cu(optiuni)),
  };
}
