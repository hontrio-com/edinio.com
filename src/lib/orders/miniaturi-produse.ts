import type { SupabaseClient } from "@supabase/supabase-js";
import { esteUuid } from "@/lib/supabase/ids";
import { cheiaPozeiDeVarianta, liniaPoatePurtaVarianta, pozaVarianteiDePeLinie, produsulCheii, type LiniePentruPoza } from "./poza-variantei";

/**
 * Miniaturile din „Produse comandate” (pagina comenzii, in panou): poza fiecarei linii.
 *
 * ⚠ LINIILE COMENZII NU POARTA IMAGINEA. `orders.items` tine nume, pret, cantitate si `product_id`
 * (masurat pe productie 19.10.2026: 1.362 de linii, nicio cheie de imagine). Deci poza vine din
 * catalogul de AZI.
 *
 * Harta are doua feluri de chei:
 * - id-ul produsului -> PRIMA lui poza, dupa aceeasi regula ca in contul cumparatorului
 *   (`cont_comanda_mea`, `cont_comenzile_mele`): prima poza, numai cand e un sir;
 * - cheia liniei (`cheiaPozeiDeVarianta`) -> poza VARIANTEI vandute, cand linia poarta o varianta
 *   care are poza ei (03.12.2026: miniatura arata alta culoare decat cea comandata; regula si
 *   cifrele sunt in `poza-variantei.ts`). Linia se uita intai aici, apoi la produs (`pozaLiniei`).
 *
 * ⚠ Un produs sters, o extraoptiune (`extra_<id>`) sau o linie de marketplace nelegata de catalog n-au
 * poza: lipsesc din harta, iar ecranul pune pictograma de pana acum. Pe productie, 1.201 din 1.362 de
 * linii au gasit una.
 */

/** Cate id-uri pleaca intr-un `.in()`: lista sta in ADRESA cererii, nu in corp. */
const PE_CERERE = 100;

/** Id-urile de produs din liniile comenzii, fara dubluri, numai cele care chiar sunt UUID. */
export function idsProduseDinLinii(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  /*
   * ⚠ Numai UUID-urile: `product_id` e text liber in jsonb, iar un singur ne-UUID intr-un `.in()` face
   * PostgREST sa refuze TOT raspunsul (22P02), adica nicio miniatura pe toata comanda.
   */
  const ids = items.map((l) => (l && typeof l === "object" ? (l as { product_id?: unknown }).product_id : null));
  return [...new Set(ids.filter(esteUuid).map((id) => id.toLowerCase()))];
}

/**
 * Poza unei linii din harta de mai jos, sau `null`: a variantei vandute, cand harta o are, altfel prima
 * poza a produsului. Cheile de produs ale hartii sunt id-uri cu litere mici.
 */
export function pozaLiniei(harta: Record<string, string>, linie: unknown): string | null {
  if (!linie || typeof linie !== "object") return null;
  const l = linie as LiniePentruPoza;
  if (typeof l.product_id !== "string" || l.product_id === "") return null;
  const id = l.product_id.toLowerCase();
  /* ⚠ `product_id` e text liber in jsonb: fara `hasOwn`, un „constructor” ar fi scos o functie din harta. */
  const din = (cheie: string) => (Object.hasOwn(harta, cheie) ? harta[cheie] : undefined);
  return din(cheiaPozeiDeVarianta(id, l)) ?? din(id) ?? null;
}

/** Prima poza a produsului, ca in contul cumparatorului: `images[0]`, numai cand e un sir nevid. */
export function primaPoza(images: unknown): string | null {
  const p = Array.isArray(images) ? images[0] : null;
  return typeof p === "string" && p.trim() !== "" ? p.trim() : null;
}

function inFelii(ids: string[]): string[][] {
  const felii: string[][] = [];
  for (let i = 0; i < ids.length; i += PE_CERERE) felii.push(ids.slice(i, i + PE_CERERE));
  return felii;
}

/**
 * Pozele VARIANTELOR vandute pe liniile date: cheia liniei -> poza variantei ei.
 *
 * Se cer numai produsele liniilor care pot purta o varianta (`liniaPoatePurtaVarianta`): un magazin
 * fara variante nu plateste nimic in plus. Masurat pe productie: la cele mai noi 50 de comenzi ale
 * magazinului cu cele mai multe variante, 31 de produse si 143 KB de variante.
 *
 * ⚠ O citire picata nu strica nimic: harta iese goala (sau fara felia cazuta), iar liniile raman pe
 * prima poza a produsului, ca pana acum.
 */
export async function pozeleVariantelor(
  supabase: SupabaseClient,
  businessId: string,
  linii: unknown,
): Promise<Record<string, string>> {
  const candidate: { id: string; linie: LiniePentruPoza }[] = [];
  for (const l of Array.isArray(linii) ? linii : []) {
    if (!l || typeof l !== "object") continue;
    const linie = l as LiniePentruPoza;
    if (esteUuid(linie.product_id) && liniaPoatePurtaVarianta(linie)) candidate.push({ id: linie.product_id.toLowerCase(), linie });
  }
  if (candidate.length === 0) return {};
  const ids = [...new Set(candidate.map((c) => c.id))];
  try {
    const raspunsuri = await Promise.all(inFelii(ids).map((felie) =>
      supabase.from("products").select("id, name, images, variante:page_sections->variants").eq("business_id", businessId).in("id", felie)));
    const produse = new Map<string, { name: unknown; images: unknown; variante: unknown }>();
    for (const { data, error } of raspunsuri) {
      if (error) {
        console.error("[comanda] pozele variantelor", error.message);
        continue;
      }
      for (const p of (data ?? []) as unknown as { id: string; name: unknown; images: unknown; variante: unknown }[]) {
        produse.set(p.id.toLowerCase(), p);
      }
    }
    const harta: Record<string, string> = {};
    for (const { id, linie } of candidate) {
      const produs = produse.get(id);
      const poza = produs ? pozaVarianteiDePeLinie(linie, produs) : null;
      if (poza) harta[cheiaPozeiDeVarianta(id, linie)] = poza;
    }
    return harta;
  } catch (e) {
    console.error("[comanda] pozele variantelor", (e as Error).message);
    return {};
  }
}

/** Prima poza a fiecarui produs din liniile date: id -> poza. Fara variante. */
async function primelePoze(
  supabase: SupabaseClient,
  businessId: string,
  items: unknown,
): Promise<Record<string, string>> {
  const ids = idsProduseDinLinii(items);
  if (ids.length === 0) return {};
  try {
    const raspunsuri = await Promise.all(inFelii(ids).map((felie) =>
      supabase.from("products").select("id, images").eq("business_id", businessId).in("id", felie)));
    const harta: Record<string, string> = {};
    for (const { data, error } of raspunsuri) {
      if (error) {
        console.error("[comanda] miniaturile produselor", error.message);
        continue;
      }
      for (const p of (data ?? []) as { id: string; images: unknown }[]) {
        const poza = primaPoza(p.images);
        if (poza) harta[p.id.toLowerCase()] = poza;
      }
    }
    return harta;
  } catch (e) {
    console.error("[comanda] miniaturile produselor", (e as Error).message);
    return {};
  }
}

/**
 * Harta de poze pentru liniile unei comenzi (cheile: vezi capul fisierului). Se cheama cu clientul
 * COMERCIANTULUI: RLS il lasa sa-si vada toate produsele, si pe cele inactive, iar `business_id` tine
 * interogarile in magazinul lui.
 *
 * ⚠ O citire picata NU strica pagina comenzii: harta iese goala si fiecare linie isi pastreaza
 * pictograma. O poza lipsa e un neajuns, o pagina de comanda cazuta e o comanda pe care nu o poti
 * expedia. Cele doua citiri pleaca deodata si cad fiecare pe cont propriu.
 */
export async function miniaturileProduselor(
  supabase: SupabaseClient,
  businessId: string,
  items: unknown,
): Promise<Record<string, string>> {
  const [prime, variante] = await Promise.all([
    primelePoze(supabase, businessId, items),
    pozeleVariantelor(supabase, businessId, items),
  ]);
  return cuPozeleVariantelor(prime, variante);
}

/**
 * Pune pozele variantelor langa cele de produs, intr-o singura harta. O varianta cu aceeasi poza ca
 * produsul nu mai intra: linia ajunge oricum la ea prin cheia produsului, iar harta pleaca in browser.
 */
export function cuPozeleVariantelor(prime: Record<string, string>, variante: Record<string, string>): Record<string, string> {
  const harta = { ...prime };
  for (const [cheie, poza] of Object.entries(variante)) {
    if (poza !== prime[produsulCheii(cheie)]) harta[cheie] = poza;
  }
  return harta;
}
