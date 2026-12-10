import {
  bucatiDeCod, buildProductSearchIndex, COD_MIN, compactCod, queryProductSearchIndex, tokenize,
  type ProductSearchIndex, type SearchableProduct,
} from "@/lib/storefront/product-search";
import type { StorefrontProduct } from "@/lib/storefront/product.types";

/**
 * Ce anume din produs intra in cautare.
 *
 * DE CE EXISTA FISIERUL ASTA. Aceeasi transformare era scrisa in DOUA locuri, si
 * cele doua nu spuneau acelasi lucru: grila din `MiniStoreRenderer` includea
 * valorile de varianta, iar panoul de sub caseta de cautare (`RezultateCautare`)
 * nu — desi comentariul lui promitea literal „un singur motor de cautare ca
 * grila". Deci „Rosu" gasea in grila si nu gasea in panou, pentru acelasi
 * magazin. Cu palierul server apare si un al treilea apelant, care ruleaza in
 * Node peste candidatii din SQL; a treia copie ar fi facut divergenta certa.
 *
 * Ponderile si regulile de potrivire NU sunt aici — alea stau in
 * `product-search.ts` si nu se ating. Aici se decide doar CE CAMPURI se dau
 * motorului, si asta trebuie sa fie un singur raspuns.
 */

type PageSectionsVariante = {
  variants?: { enabled?: boolean; options?: { name: string; values: string[] }[] };
} | null;

/**
 * Valorile de varianta ale produsului, ca text.
 *
 * Doar cand variantele sunt PORNITE: un produs cu variante dezactivate isi
 * pastreaza opțiunile in `page_sections`, iar cautarea in ele ar fi gasit produse
 * dupa o marime care nu se poate cumpara.
 */
function valoriDeVarianta(pageSections: StorefrontProduct["page_sections"]): string[] | undefined {
  const ps = pageSections as PageSectionsVariante;
  if (!ps?.variants?.enabled) return undefined;
  const valori = (ps.variants.options ?? []).flatMap((o) =>
    Array.isArray(o?.values) ? o.values.map(String) : [],
  );
  return valori.length > 0 ? valori : undefined;
}

/** Cate coduri tine un produs. eSAFE are pana la ~150 de combinatii pe produs. */
const CODURI_MAX = 400;

/**
 * Codul fara prefixul modelului, cand codul il repeta: „C36-C363212” se gaseste si ca
 * „C363212”, iar „101-1010013” si ca „1010013”.
 *
 * ═══ DE CE (10.12.2026, eSAFE) ═══
 *
 * Importul Malfini scrie fiecare marime ca „MODEL-COD”, unde COD e codul adevarat al
 * furnizorului si incepe chiar cu modelul. Proprietarul cauta dupa codul din catalogul
 * furnizorului („C363212”), care nu e nici codul intreg, nici inceputul lui, deci nu gasea
 * nimic: masurat pe esafe.ro, 0 din 6, iar forma din magazin 4 din 4. Erau 9.984 de coduri
 * in 186 de produse, si numai la eSAFE pe toata platforma.
 *
 * Regula e ingusta dinadins: doar cand partea de dupa PRIMA cratima incepe cu partea
 * dinainte si e mai lunga decat ea. Asa „H5915-2XL” nu raspunde la „2XL” (ar fi fost cod
 * intreg pentru orice produs cu marimea asta), iar „2B14-REN-200-None” ramane cum e.
 */
export function codFaraModel(sku: string): string | null {
  const i = sku.indexOf("-");
  if (i <= 0) return null;
  const model = compactCod(sku.slice(0, i));
  const cod = compactCod(sku.slice(i + 1));
  if (model.length === 0 || cod.length <= model.length || !cod.startsWith(model)) return null;
  return cod.length >= COD_MIN ? cod : null;
}

/**
 * Codurile dupa care se gaseste un produs: SKU-ul lui si al fiecarei variante ACTIVE.
 *
 * Variantele dezactivate (sau toate, cand variantele sunt oprite) nu intra, din acelasi
 * motiv ca la `valoriDeVarianta`: n-ai ce cumpara dupa codul lor. Le calculeaza
 * proiectorul, din `page_sections` INTREG; dupa slimuire combinatiile nu mai exista.
 *
 * Dupa codurile intregi vin cele fara prefixul modelului (`codFaraModel`): plafonul le taie
 * intai pe ele, niciodata un cod adevarat.
 */
export function coduriDeCautare(sku: unknown, pageSections: unknown): string[] {
  const brute: unknown[] = [sku];
  const v = (pageSections as {
    variants?: { enabled?: boolean; combinations?: { sku?: unknown; enabled?: boolean }[] };
  } | null)?.variants;
  if (v?.enabled && Array.isArray(v.combinations)) {
    for (const c of v.combinations) {
      if (c && c.enabled !== false) brute.push(c.sku);
    }
  }
  const out = new Set<string>();
  for (const b of brute) {
    if (typeof b !== "string") continue;
    const c = compactCod(b);
    if (c.length >= COD_MIN) out.add(c);
    if (out.size >= CODURI_MAX) break;
  }
  for (const b of brute) {
    if (out.size >= CODURI_MAX) break;
    if (typeof b !== "string") continue;
    const c = codFaraModel(b);
    if (c) out.add(c);
  }
  return [...out];
}

/**
 * Dintre produsele ascunse fiindca n-au stoc, cele care au un cod EXACT in cautare.
 *
 * ═══ DE CE (10.12.2026, eSAFE) ═══
 *
 * Comutatorul „Ascunde produsele fara stoc” le scotea si din cautare, chiar si la codul
 * exact: la eSAFE 614 produse nu se gaseau deloc, iar proprietarul credea ca s-a stricat
 * cautarea. Cine scrie codul intreg stie ce cauta: primeste produsul, cu „Stoc epuizat”,
 * iar listele raman curate.
 *
 * ⚠ ACEEASI regula ca in SQL (`catalog_candidati`, migratia 2027-03-07): un cod al produsului
 * e EGAL cu o bucata a cautarii (`bucatiDeCod` aici, `catalog_bucati_cod` acolo). Inceputul
 * de cod NU ajunge. Aici doar se aleg candidatii; motorul hotaraste apoi, ca pentru oricare
 * alt produs (cuvintele de langa cod trebuie sa potriveasca si ele). Bifa „doar in stoc” a
 * vizitatorului ramane mai tare: acolo produsul fara stoc nu se arata.
 */
export function ascunseGasiteDupaCod(ascunse: StorefrontProduct[], q: string): StorefrontProduct[] {
  if (ascunse.length === 0) return [];
  const bucati = new Set(bucatiDeCod(tokenize(q)).map((b) => b.cod));
  if (bucati.size === 0) return [];
  return ascunse.filter((p) => (p.coduri ?? []).some((c) => bucati.has(c)));
}

/**
 * Cautarea de pe palierul client, cu produsele ascunse pentru stoc gasite dupa codul exact.
 *
 * Indexul mare ramane al produselor VIZIBILE (se construieste o data, nu la fiecare tasta).
 * Cele cateva produse ascunse care au codul in cautare primesc un index al lor, pe loc, iar
 * potrivirile se unesc. `gasiteAscunse` sunt cele pe care motorul chiar le-a primit, deci
 * cele care trebuie adaugate langa lista vizibila.
 *
 * Pe palierul server aceeasi regula o aplica baza, in `catalog_candidati`.
 */
export function cautaCuAscunsele(
  index: ProductSearchIndex,
  q: string,
  ascunse: StorefrontProduct[],
): { potriviri: Map<string, number> | null; gasiteAscunse: StorefrontProduct[] } {
  const potriviri = queryProductSearchIndex(index, q);
  if (!potriviri) return { potriviri, gasiteAscunse: [] };
  const candidate = ascunseGasiteDupaCod(ascunse, q);
  if (candidate.length === 0) return { potriviri, gasiteAscunse: [] };
  const ale = queryProductSearchIndex(buildProductSearchIndex(candidate.map(documentDeCautare)), q);
  if (!ale || ale.size === 0) return { potriviri, gasiteAscunse: [] };
  const toate = new Map(potriviri);
  for (const [id, scor] of ale) toate.set(id, scor);
  return { potriviri: toate, gasiteAscunse: candidate.filter((p) => ale.has(p.id)) };
}

/** Produsul, redus la campurile pe care le indexeaza motorul de cautare. */
export function documentDeCautare(p: StorefrontProduct): SearchableProduct {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    /*
     * Descrierea e cea SCURTA, taiata la 300 de caractere.
     *
     * Asa a fost dintotdeauna in lista (vezi `descriereDeCautare`), iar acum vine
     * gata taiata din proiectie. Conteaza sa fie acelasi text si pe server: cu
     * descrierea INTREAGA, un cuvant aflat la caracterul 900 ar fi gasit produsul
     * pe palierul server si nu pe cel client.
     */
    description: p.description,
    optionValues: valoriDeVarianta(p.page_sections),
    codes: p.coduri,
  };
}
