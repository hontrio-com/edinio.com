import { orSafeTerm } from "@/lib/orders/pagination";
import type { PostgrestFilterBuilder } from "@supabase/postgrest-js";

/**
 * Filtrele listei de produse din panou, dintr-un singur loc.
 *
 * Pana acum traiau in `ProductsClient`, peste TOT catalogul adus in browser: la
 * eSAFE inseamna 4,9 MB de randuri ca sa se arate douazeci si cinci. Mutate pe
 * server, aceleasi reguli trebuie scrise in SQL — iar scrise si acolo si aici, ar
 * fi doua raspunsuri la aceeasi intrebare. De aia stau in fisierul asta, si le
 * folosesc si pagina (pentru o pagina de randuri), si actiunea care intoarce
 * id-urile pentru „selecteaza tot".
 *
 * Sunt copiate LITERAL din memo-ul `filtered` de dinainte, cu aceleasi ciudatenii:
 * cautarea prinde nume/categorie/SKU, iar „fara stoc" inseamna
 * `track_inventory && (stock_quantity ?? 0) <= 0` — deci un produs care nu tine
 * socoteala stocului nu e niciodata „fara stoc", oricat de gol ar fi.
 */

export interface FiltreProduse {
  /**
   * Textul cautat: nume, categorie, SKU. In adresa e `?search=`.
   *
   * `q` si `page`, ca la celelalte liste din panou (Comenzi, Retururi, Decontari): cautarea si paginarea
   * comune (`components/dashboard/liste/navigare`) lucreaza pe numele astea.
   */
  q: string;
  categorie: string;
  stare: "all" | "active" | "inactive";
  stoc: "all" | "in" | "out";
  /** Brandul exact (din `page_sections.google.brand`), `FARA_BRAND`, sau gol pentru toate. */
  brand: string;
  page: number;
}

export const PRODUSE_PE_PAGINA = 25;

export const FILTRE_PRODUSE_GOALE: FiltreProduse = { q: "", categorie: "", stare: "all", stoc: "all", brand: "", page: 1 };

function unul(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export function citesteFiltreProduse(sp: Record<string, string | string[] | undefined>): FiltreProduse {
  const stare = unul(sp.stare);
  const stoc = unul(sp.stoc);
  const pagina = parseInt(unul(sp.page), 10);
  return {
    /* Fara spatiile de la capete: „lumanare ” si „lumanare” sunt aceeasi cautare, deci si aceeasi adresa. */
    q: unul(sp.search).trim().slice(0, 100),
    categorie: unul(sp.cat).slice(0, 200),
    stare: stare === "active" || stare === "inactive" ? stare : "all",
    stoc: stoc === "in" || stoc === "out" ? stoc : "all",
    brand: unul(sp.brand).slice(0, 120),
    page: Number.isFinite(pagina) && pagina > 0 ? pagina : 1,
  };
}

/**
 * Filtrele, scrise ca interogare de adresa (fara `?`). Ce e pe implicit nu se scrie.
 *
 * ⚠ UN SINGUR LOC. Pana pe 02.12.2026 erau doua copii in lista (una pentru navigare, una pentru legatura de
 * editare), iar a doua uitase brandul: cine filtrase dupa brand se intorcea din editare intr-o lista nefiltrata.
 * Tot de aici isi ia cheile si pagina de editare, cand reface adresa listei (`intoarcereLaLista`).
 */
export function coadaFiltrelorProduse(f: FiltreProduse): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("search", f.q.trim());
  if (f.categorie) p.set("cat", f.categorie);
  if (f.stare !== "all") p.set("stare", f.stare);
  if (f.stoc !== "all") p.set("stoc", f.stoc);
  if (f.brand) p.set("brand", f.brand);
  if (f.page > 1) p.set("page", String(f.page));
  return p.toString();
}

/** Adresa listei pentru o stare a filtrelor. */
export function adresaProduselor(cale: string, f: FiltreProduse): string {
  const coada = coadaFiltrelorProduse(f);
  return coada ? `${cale}?${coada}` : cale;
}

/** Adevarat cand e pus vreun filtru (pagina nu e filtru). */
export function areFiltreProduse(f: FiltreProduse): boolean {
  return f.q.trim() !== "" || f.categorie !== "" || f.brand !== "" || f.stare !== "all" || f.stoc !== "all";
}

/**
 * Valoarea filtrului „produse fara categorie".
 *
 * ⚠ Un semn, nu un nume de categorie. Trece prin adresa (`?cat=`), deci trebuie
 * sa fie ceva ce nimeni nu si-ar numi categoria — altfel un magazin cu o
 * categorie numita asa ar vedea filtrul aratand altceva decat scrie pe el.
 */
export const FARA_CATEGORIE = "__fara_categorie__";

/** Valoarea filtrului „produse fara brand”. Tot un semn, nu un nume: vezi `FARA_CATEGORIE`. */
export const FARA_BRAND = "__fara_brand__";

/**
 * ⚠ Calea JSON a brandului, scrisa O SINGURA DATA: de aici il citesc si feedurile,
 * si pagina produsului, si functiile `produse_*_brand*` din baza.
 */
const CALE_BRAND = "page_sections->google->>brand";

/**
 * Categoria plus copiii ei DIRECTI — un singur nivel.
 *
 * Nu recursiv, si nu din greseala: asa facea `subtreeByName` in browser, iar
 * catalogul public foloseste alt ajutator, recursiv (`numeSubarbore`). Adus aici
 * pe cel recursiv, filtrul din panou ar fi inceput sa arate alte produse decat
 * pana acum, fara ca nimeni sa fi cerut asta.
 */
export function subarboreUnNivel(
  categories: { id: string; name: string; parent_id: string | null }[],
  nume: string,
): string[] {
  const parinte = categories.find((c) => c.name === nume);
  if (!parinte) return [nume];
  return [nume, ...categories.filter((c) => c.parent_id === parinte.id).map((c) => c.name)];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Interogare = PostgrestFilterBuilder<any, any, any, any, any>;

/**
 * Aplica filtrele pe o interogare de `products`, oricare ar fi coloanele cerute.
 *
 * Aceeasi functie pentru pagina de randuri si pentru lista de id-uri, ca „ce se
 * vede" si „ce se selecteaza cu Selecteaza tot" sa nu se poata despartI niciodata.
 */
export function aplicaFiltreProduse(
  q: Interogare,
  filtre: FiltreProduse,
  categories: { id: string; name: string; parent_id: string | null }[],
): Interogare {
  // Pachetele au pagina lor; lista de produse nu le-a aratat niciodata.
  let out = q.eq("is_bundle", false);

  const termen = orSafeTerm(filtre.q);
  if (termen) {
    out = out.or(`name.ilike.%${termen}%,category.ilike.%${termen}%,sku.ilike.%${termen}%`);
  }
  if (filtre.categorie === FARA_CATEGORIE) {
    /*
     * ⚠ Si `NULL`, si sirul gol.
     *
     * Azi, in productie, toate cele 584 de produse fara categorie au `NULL` —
     * dar un import care scrie `""` in loc de nimic ar fi lasat produsele alea
     * pe dinafara exact la filtrul facut ca sa le gaseasca. `is.null` singur nu
     * le-ar fi prins: in SQL, `category = ''` si `category IS NULL` sunt lucruri
     * diferite.
     */
    out = out.or("category.is.null,category.eq.");
  } else if (filtre.categorie) {
    out = out.in("category", subarboreUnNivel(categories, filtre.categorie));
  }
  if (filtre.brand === FARA_BRAND) {
    /* Si cheia lipsa, si sirul gol: un import vechi putea scrie `""`. */
    out = out.or(`${CALE_BRAND}.is.null,${CALE_BRAND}.eq.`);
  } else if (filtre.brand) {
    out = out.eq(CALE_BRAND, filtre.brand);
  }
  if (filtre.stare === "active") out = out.eq("is_active", true);
  if (filtre.stare === "inactive") out = out.eq("is_active", false);

  /*
   * „Fara stoc" = tine socoteala SI a ajuns la zero. `stock_quantity` NULL
   * inseamna zero (in browser era `?? 0`), deci intra si el — iar `lte` singur ar
   * fi sarit peste NULL, fiindca in SQL orice comparatie cu NULL da necunoscut.
   */
  if (filtre.stoc === "out") {
    out = out.eq("track_inventory", true).or("stock_quantity.lte.0,stock_quantity.is.null");
  }
  if (filtre.stoc === "in") {
    out = out.or("track_inventory.eq.false,track_inventory.is.null,stock_quantity.gt.0");
  }
  return out;
}

/**
 * Ordinea listei, identica cu sortarea din browser, plus departajare pe `id`.
 *
 * `id`-ul la sfarsit nu e cosmetic: felierea se face acum in SQL, cu LIMIT/OFFSET,
 * iar fara ordine TOTALA doua cereri pentru pagini diferite pot aseza altfel
 * randurile egale — un produs apare pe doua pagini si altul pe niciuna. Aceeasi
 * lectie ca la catalogul public (lib/storefront/catalog/sortare.ts).
 */
export function ordoneazaProduse(q: Interogare): Interogare {
  return q
    .order("is_featured", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: true });
}
