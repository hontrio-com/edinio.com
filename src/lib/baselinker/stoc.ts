/**
 * Stocul din BaseLinker, adus in Edinio. PUR.
 *
 * ═══ CINE E SURSA ═══
 *
 * Catalogul BaseLinker: din el isi iau stocul toate canalele legate acolo (marketplace-uri, alte magazine). Edinio
 * urmeaza disponibilul LOR (stocul depozitului ales, minus rezervarile, cand catalogul are rezervari), pentru
 * produsele legate dupa SKU sau EAN.
 *
 * ═══ CELE TREI PLASE ═══
 *
 *   1. CE N-A AJUNS INCA LA EI SE SCADE: o vanzare din vitrina scade stocul Edinio pe loc, dar ajunge la ei abia la
 *      urmatoarea trimitere (sau dupa plata, la card). Pana atunci, disponibilul lor e mai mare cu exact atat, si
 *      scris orbeste ar fi „inviat” bucata vanduta. Deci tinta = disponibil - cantitatile din comenzile netrimise.
 *   2. O CRESTERE ASTEAPTA DUPA O VANZARE RECENTA: o comanda trimisa acum cateva minute poate sa nu fi scazut inca
 *      stocul lor (rezervarea sau scaderea o face BaseLinker, dupa setarile contului). O SCADERE trece mereu (cel mult
 *      vindem mai putin cateva minute); o CRESTERE pe un articol vandut in ultimele minute asteapta trecerea urmatoare.
 *   3. SIGURANTA DE MASA: o citire care ar goli dintr-odata o mare parte din articolele legate (un depozit gresit, un
 *      import stricat la ei) NU se aplica; asteapta confirmarea omului.
 */

import type { StocProdusBL } from "./types";

/** Disponibilul unui articol la ei, in depozitul ales; `null` = nu stiu (articolul sau depozitul lipsesc). */
export function disponibilLaEi(rand: StocProdusBL | undefined, depozit: string, variantId: number): number | null {
  if (!rand) return null;
  const stoc = variantId ? rand.variants?.[String(variantId)]?.[depozit] : rand.stock?.[depozit];
  if (stoc == null || !Number.isFinite(Number(stoc))) return null;
  const rezervat = variantId
    ? Number(rand.variant_reservations?.[String(variantId)]?.[depozit] ?? 0)
    : Number(rand.reservations?.[depozit] ?? 0);
  return Math.max(0, Math.floor(Number(stoc) - (Number.isFinite(rezervat) ? rezervat : 0)));
}

export interface HotarareStoc {
  tinta: number | null;
  motiv: "neschimbat" | "scadere" | "crestere" | "crestere-amanata" | "fara-date";
}

export function hotarasteStocul(p: {
  curent: number | null;
  disponibil: number | null;
  /** Cantitatea din comenzile vitrinei inca netrimise la ei. */
  inAsteptare: number;
  /** Articolul a fost vandut intr-o comanda trimisa in ultimele minute. */
  vanzareRecenta: boolean;
}): HotarareStoc {
  if (p.disponibil == null) return { tinta: null, motiv: "fara-date" };
  const tinta = Math.max(0, p.disponibil - Math.max(0, Math.floor(p.inAsteptare)));
  const curent = p.curent == null ? null : Math.floor(p.curent);
  if (curent === tinta) return { tinta: null, motiv: "neschimbat" };
  if (curent != null && tinta > curent && p.vanzareRecenta) return { tinta: null, motiv: "crestere-amanata" };
  return { tinta, motiv: curent != null && tinta < curent ? "scadere" : "crestere" };
}

/**
 * Citirea arata a stricaciune? Peste 20 de articole legate, si cel putin jumatate ar ajunge pe zero dintr-unul pozitiv.
 */
export function sigurantaDeMasa(schimbari: { de: number | null; la: number }[], totalLegate: number): boolean {
  if (totalLegate < 20) return false;
  const golite = schimbari.filter((s) => (s.de ?? 0) > 0 && s.la === 0).length;
  return golite >= Math.ceil(totalLegate / 2);
}
