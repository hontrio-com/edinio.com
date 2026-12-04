/**
 * Legarea produselor Edinio de catalogul BaseLinker, dupa SKU, apoi dupa EAN. PURA.
 *
 * ⚠ NUMAI POTRIVIRILE UNICE: un SKU (sau EAN) care se gaseste la ei pe doua produse nu leaga nimic, si se spune. O
 * legatura ghicita ar scadea stocul altui produs si ar pune alt articol pe comanda trimisa.
 *
 * ⚠ UN PRODUS LOR CU VARIANTE NU SE LEAGA DE UN PRODUS SIMPLU de-al nostru: stocul lui de „parinte” nu e al unui
 * articol anume. Se leaga variantele (cu `parent_id`), de combinatiile noastre.
 */

import { normalizeGtin } from "@/lib/gtin";
import type { ProdusListaBL } from "./types";

export interface ArticolEdinio {
  productId: string;
  /** Identitatea combinatiei ('' la produsul simplu). */
  identitate: string;
  combinatie: string;
  sku: string | null;
  ean: string | null;
}

export interface LegaturaGasita {
  productId: string;
  identitate: string;
  combinatie: string;
  blProductId: number;
  blVariantId: number;
  sku: string | null;
  ean: string | null;
  prin: "sku" | "ean";
}

export interface RezultatPotrivire {
  legaturi: LegaturaGasita[];
  /** Coduri gasite pe mai multe produse la ei. */
  ambigue: { articol: ArticolEdinio; cod: string }[];
  nepotrivite: ArticolEdinio[];
}

export function skuNormal(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : typeof v === "number" ? String(v) : "";
}
export function eanNormal(v: unknown): string {
  return normalizeGtin(typeof v === "string" ? v : v == null ? "" : String(v));
}

export function potrivesteProdusele(edinio: ArticolEdinio[], bl: ProdusListaBL[]): RezultatPotrivire {
  const cuVariante = new Set(bl.filter((p) => Number(p.parent_id) > 0).map((p) => Number(p.parent_id)));
  const peSku = new Map<string, ProdusListaBL[]>();
  const peEan = new Map<string, ProdusListaBL[]>();
  for (const p of bl) {
    const id = Number(p.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    /* Parintele cu variante nu e un articol. */
    if (!(Number(p.parent_id) > 0) && cuVariante.has(id)) continue;
    const s = skuNormal(p.sku);
    if (s) peSku.set(s, [...(peSku.get(s) ?? []), p]);
    const e = eanNormal(p.ean);
    if (e) peEan.set(e, [...(peEan.get(e) ?? []), p]);
  }

  const legaturi: LegaturaGasita[] = [];
  const ambigue: RezultatPotrivire["ambigue"] = [];
  const nepotrivite: ArticolEdinio[] = [];
  const folosite = new Set<number>();

  for (const a of edinio) {
    const s = skuNormal(a.sku);
    const e = eanNormal(a.ean);
    let gasit: ProdusListaBL | null = null;
    let prin: "sku" | "ean" = "sku";
    if (s) {
      const l = peSku.get(s) ?? [];
      if (l.length > 1) { ambigue.push({ articol: a, cod: a.sku ?? "" }); continue; }
      if (l.length === 1) gasit = l[0];
    }
    if (!gasit && e) {
      const l = peEan.get(e) ?? [];
      if (l.length > 1) { ambigue.push({ articol: a, cod: a.ean ?? "" }); continue; }
      if (l.length === 1) { gasit = l[0]; prin = "ean"; }
    }
    if (!gasit) { nepotrivite.push(a); continue; }
    const id = Number(gasit.id);
    /* Doua articole de-ale noastre pe acelasi articol al lor: al doilea nu se leaga (stocul s-ar dubla). */
    if (folosite.has(id)) { ambigue.push({ articol: a, cod: prin === "sku" ? a.sku ?? "" : a.ean ?? "" }); continue; }
    folosite.add(id);
    const parinte = Number(gasit.parent_id) > 0 ? Number(gasit.parent_id) : 0;
    legaturi.push({
      productId: a.productId, identitate: a.identitate, combinatie: a.combinatie,
      blProductId: parinte || id, blVariantId: parinte ? id : 0,
      sku: typeof gasit.sku === "string" && gasit.sku.trim() ? gasit.sku.trim() : null,
      ean: eanNormal(gasit.ean) || null,
      prin,
    });
  }
  return { legaturi, ambigue, nepotrivite };
}
