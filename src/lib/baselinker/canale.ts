/**
 * Marketplace-urile care VAND DIRECT din Edinio. PUR.
 *
 * ═══ ⚠ DE CE CONTEAZA PENTRU STOCUL DIN BASELINKER ═══
 *
 * Cand stocul produselor legate vine din BaseLinker, Edinio il rescrie la fiecare citire cu disponibilul LOR. O
 * comanda de pe eMAG (sau Trendyol, About You, Pepita, Okazii.ro, Altex) conectat DIRECT in Edinio scade stocul
 * Edinio, dar nu ajunge in BaseLinker: comenzile marketplace-urilor nu pleaca acolo (le proceseaza marketplace-ul).
 * La urmatoarea citire, bucata vanduta ar fi „inviat”, iar Edinio ar fi impins-o inapoi pe toate canalele: o
 * vanzare dubla pe marfa care nu mai exista.
 *
 * Deci cele doua nu merg impreuna: marketplace-urile se conecteaza in BaseLinker (care le tine stocul), sau stocul
 * ramane in Edinio. Preluarea stocului nu porneste, si se opreste singura, cat timp un astfel de canal e conectat.
 *
 * ⚠ Se citesc numai steagurile (`->connected`), nu configurarile intregi: acolo stau cheile celorlalte integrari.
 */

export const SELECT_CANALE_DIRECTE =
  "emag:emag_config->connected, trendyol:trendyol_config->connected, aboutyou:aboutyou_config->connected, "
  + "pepita:pepita_config->activ, okazii:okazii_config->connected, altex:altex_config->connected";

export interface SteaguriCanale {
  emag?: unknown;
  trendyol?: unknown;
  aboutyou?: unknown;
  pepita?: unknown;
  okazii?: unknown;
  altex?: unknown;
}

/** Numele canalelor conectate direct care vand, in ordinea in care se spun omului. */
export function canaleCareVandDirect(s: SteaguriCanale | null | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  if (s.emag === true) out.push("eMAG");
  if (s.trendyol === true) out.push("Trendyol");
  if (s.aboutyou === true) out.push("About You");
  if (s.pepita === true) out.push("Pepita");
  if (s.okazii === true) out.push("Okazii.ro");
  if (s.altex === true) out.push("Altex");
  return out;
}

export function mesajCanaleDirecte(canale: string[]): string {
  const lista = canale.length === 1 ? canale[0] : `${canale.slice(0, -1).join(", ")} și ${canale[canale.length - 1]}`;
  return `Stocul nu se poate prelua din BaseLinker cât timp ${lista} ${canale.length === 1 ? "vinde" : "vând"} direct din Edinio: `
    + "vânzările de acolo nu ajung în BaseLinker, iar stocul lor le-ar acoperi. Conectează marketplace-urile în BaseLinker "
    + "sau lasă stocul în Edinio.";
}
