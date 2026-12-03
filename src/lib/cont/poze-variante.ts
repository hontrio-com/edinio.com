import { createAdminClient } from "@/lib/supabase/admin";
import { pozaLiniei, pozeleVariantelor } from "@/lib/orders/miniaturi-produse";
import type { ComandaDinCont, DetaliuComanda, MiniaturaComenzii } from "./comenzi";

/**
 * Poza VARIANTEI cumparate, in contul cumparatorului (03.12.2026).
 *
 * `cont_comanda_mea` si `cont_comenzile_mele` dau fiecarei linii PRIMA poza a produsului. Aceeasi
 * comanda arata atunci o culoare in cont si alta in colet: regula din panou (`lib/orders/poza-variantei.ts`)
 * se aplica si aici, peste raspunsul bazei. Functiile din baza raman neschimbate, deci ce dau ele e si
 * rezerva: fara varianta, fara poza pe varianta sau cu o citire picata, ramane prima poza.
 *
 * ⚠ Se cheama din PAGINILE care deseneaza miniaturi (comanda, lista, acasa), nu din `comandaMea` /
 * `comenzileMele`: acelea servesc si descarcarea documentelor si emailul cu datele contului, care
 * n-au nevoie de poze si n-au de ce sa plateasca inca o citire.
 */

/** Cate comenzi intra intr-un `.in()`: lista sta in adresa cererii. */
const PE_CERERE = 100;

/** Numele liniei asa cum il da baza in raspunsul ei (`li->>'name'`, curatat de `sir`). */
function numeleLiniei(linie: unknown): string {
  const nume = linie && typeof linie === "object" ? (linie as { name?: unknown }).name : null;
  return typeof nume === "string" ? nume.trim() : "";
}

/**
 * Primele linii de MARFA ale comenzii, in ordinea lor: exact cele din care `cont_comenzile_mele` face
 * miniaturile (toate liniile, fara extraoptiunile `extra_...`, primele `cate`).
 */
export function liniileDeMarfa(items: unknown, cate: number): unknown[] {
  if (!Array.isArray(items)) return [];
  const eExtra = (l: unknown) => {
    const id = l && typeof l === "object" ? (l as { product_id?: unknown }).product_id : null;
    return typeof id === "string" && id.startsWith("extra_");
  };
  return items.filter((l) => !eExtra(l)).slice(0, Math.max(0, cate));
}

/**
 * Miniaturile unei comenzi, cu poza variantei acolo unde linia ei poarta una.
 *
 * ⚠ Baza si pagina numara liniile fiecare pe cont propriu, deci miniatura se leaga de linie prin
 * LOCUL ei si se verifica prin NUME: daca nu se potrivesc (comanda editata intre cele doua citiri),
 * miniatura ramane cum a dat-o baza.
 */
export function miniaturiCuVariante(miniaturi: MiniaturaComenzii[], items: unknown, harta: Record<string, string>): MiniaturaComenzii[] {
  const marfa = liniileDeMarfa(items, miniaturi.length);
  return miniaturi.map((m, i) => {
    const linie = marfa[i];
    if (!linie || typeof linie !== "object" || numeleLiniei(linie) !== m.nume) return m;
    const poza = pozaLiniei(harta, linie);
    return poza ? { ...m, imagine: poza } : m;
  });
}

/** Lista „Comenzile mele” si cele patru comenzi de pe prima pagina a contului. Nu arunca. */
export async function comenzileCuPozeleVariantelor(businessId: string, comenzi: ComandaDinCont[]): Promise<ComandaDinCont[]> {
  const ids = comenzi.filter((c) => c.miniaturi.length > 0).map((c) => c.orderId);
  if (ids.length === 0) return comenzi;
  try {
    const admin = createAdminClient();
    const liniiPeComanda = new Map<string, unknown>();
    for (let i = 0; i < ids.length; i += PE_CERERE) {
      /* Id-urile vin din raspunsul bazei pentru ACEST cont; magazinul le mai leaga o data. */
      const { data, error } = await admin.from("orders").select("id, items").eq("business_id", businessId).in("id", ids.slice(i, i + PE_CERERE));
      if (error) return comenzi;
      for (const r of data ?? []) liniiPeComanda.set(r.id, r.items);
    }
    const marfa = comenzi.flatMap((c) => liniileDeMarfa(liniiPeComanda.get(c.orderId), c.miniaturi.length));
    const harta = await pozeleVariantelor(admin, businessId, marfa);
    if (Object.keys(harta).length === 0) return comenzi;
    return comenzi.map((c) => ({ ...c, miniaturi: miniaturiCuVariante(c.miniaturi, liniiPeComanda.get(c.orderId), harta) }));
  } catch (e) {
    console.error("[cont] pozele variantelor", (e as Error).message);
    return comenzi;
  }
}

/** Liniile unei comenzi, pe pagina ei din cont. Nu arunca. */
export async function comandaCuPozeleVariantelor(businessId: string, comanda: DetaliuComanda | null): Promise<DetaliuComanda | null> {
  if (!comanda) return comanda;
  try {
    const linii = comanda.linii.map((l) => ({ product_id: l.produsId, name: l.nume }));
    const harta = await pozeleVariantelor(createAdminClient(), businessId, linii);
    if (Object.keys(harta).length === 0) return comanda;
    return {
      ...comanda,
      linii: comanda.linii.map((l, i) => {
        const poza = pozaLiniei(harta, linii[i]);
        return poza ? { ...l, imagine: poza } : l;
      }),
    };
  } catch (e) {
    console.error("[cont] pozele variantelor", (e as Error).message);
    return comanda;
  }
}
