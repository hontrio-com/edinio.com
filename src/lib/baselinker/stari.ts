/**
 * Starile BaseLinker, citite in Edinio. PUR.
 *
 * ⚠ STARILE LOR SUNT ALE COMERCIANTULUI: le defineste el, cu nume in orice limba. Deci nu exista o harta fixa;
 * exista o harta PROPUSA dupa nume (romana, engleza, poloneza), pe care omul o vede si o schimba in setari. O stare
 * fara loc in harta nu muta nimic in Edinio, iar starea nu coboara niciodata (`stare-fara-intoarcere.ts`).
 */

import type { StareBL, TintaStare } from "./types";

const REGULI: [RegExp, TintaStare][] = [
  [/anul|cancel|anulow|storn|refuz/, "cancelled"],
  [/livrat|deliver|dostarcz|odebran|finaliz|complet|zakonczon|zrealizowan|incheiat/, "delivered"],
  [/expedi|trimis|shipped|wyslan|nadan|w drodze|in transit|la curier/, "shipped"],
  [/procesar|pregat|in lucru|processing|w realizacji|kompletow|pakow|impachet|gata de/, "processing"],
  [/confirmat|confirmed|potwierdz|acceptat|platit|oplacon/, "confirmed"],
];

function normal(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\u0142/g, "l");
}

/** Ce ar insemna o stare, dupa numele ei; `null` = nu se ghiceste. */
export function tintaDupaNume(nume: string | null | undefined): TintaStare | null {
  const n = normal(nume ?? "");
  if (!n.trim()) return null;
  for (const [re, tinta] of REGULI) if (re.test(n)) return tinta;
  return null;
}

/** Harta propusa pentru toate starile contului. */
export function hartaPropusa(stari: StareBL[]): Record<string, TintaStare> {
  const out: Record<string, TintaStare> = {};
  for (const s of stari) {
    const t = tintaDupaNume(s.name) ?? tintaDupaNume(s.name_for_customer);
    if (t && Number.isSafeInteger(Number(s.id))) out[String(s.id)] = t;
  }
  return out;
}

/** Starea in care intra comenzile noi, propusa: cea primara a contului, altfel prima. */
export function stareaNouaPropusa(stari: StareBL[]): number | null {
  const primara = stari.find((s) => Number(s.is_primary) === 1) ?? stari[0];
  return primara ? Number(primara.id) : null;
}

/** Starea de anulare propusa: prima care se cheama a anulare. */
export function stareaDeAnularePropusa(stari: StareBL[]): number | null {
  const s = stari.find((x) => tintaDupaNume(x.name) === "cancelled");
  return s ? Number(s.id) : null;
}

/** Ce face Edinio cu starea citita. */
export function tintaPentru(statusId: number | null | undefined, harta: Record<string, TintaStare>): TintaStare | null {
  if (statusId == null) return null;
  return harta[String(statusId)] ?? null;
}
