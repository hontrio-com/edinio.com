import { contrastOn, culoareStinsa, esteInchisa, paletaFormularuluiInchis } from "@/lib/storefront/design/css-vars";
import type { ContactBlock } from "./blocks.types";

/*
  ═══════════════════════════════════════════════════════════════════════════
  FONDUL FORMULARULUI DE CONTACT                                   (18.12.2026)
  ═══════════════════════════════════════════════════════════════════════════

  Formularul isi scrie culorile pentru fond DESCHIS (etichete gri-700, campuri
  albe, text gri-800). Pe fond inchis nu se citeau: gasit pe print247, tema
  Saturn. Culorile de pe fond inchis le pun regulile din `stil-comun.css`
  („Formularul de contact pe fond inchis”), dupa doua marcaje: radacina temei
  inchise (`data-tema-inchisa`) si fondul formularului (`data-fond`), de aici.

  ⚠ In fisier separat, nu in `culori.ts`: acela e citit de `culoare-magazin.ts`,
  pe care il citeste `defaults.ts`, pe care il citeste `css-vars.ts`. Cu
  `esteInchisa` adusa acolo, cele patru s-ar fi citit in cerc.
*/

/**
 * „tema”: formularul sta pe suprafata sau pe fundalul temei, deci culorile le hotaraste tema (marcajul si variabilele
 * de pe radacina). „inchis” / „deschis”: sta pe o culoare aleasa de om, hex, si culorile se socotesc pe ea.
 */
export type FondFormular = { fel: "tema" } | { fel: "inchis" | "deschis"; culoare: string };

/**
 * Fondul pe care sta formularul: cel mai apropiat ales de om (cardul, apoi cutia, apoi sectiunea), daca e un hex.
 * Un card sau o cutie fara culoare au suprafata temei; o sectiune cu poza sau cu degrade nu se stie cat de inchisa
 * e. In toate trei, „tema”: ca pana acum.
 */
export function fondulFormularului(block: Pick<ContactBlock, "card" | "cardBg" | "style">): FondFormular {
  const s = block.style;
  const ales = block.card ? block.cardBg
    : s?.boxed ? s.boxBg
    : s?.bgImage || (s?.bgGradient?.from && s.bgGradient.to) ? undefined
    : s?.bg;
  const inchis = esteInchisa(ales);
  return inchis === null || !ales ? { fel: "tema" } : { fel: inchis ? "inchis" : "deschis", culoare: ales.trim() };
}

/**
 * Variabilele puse in linie pe formular, cand sta pe o culoare aleasa de om:
 *   - inchisa: toata paleta (`paletaFormularuluiInchis`, cu alb), pentru etichete, campuri, note si greseli;
 *   - deschisa: doar textul titlului si al subtitlului, pe care regula le citeste NUMAI pe o tema inchisa (acolo
 *     luau textul deschis al temei, deci alb pe alb). Pe o tema deschisa nu le citeste nimic.
 * Pe fondul temei, nimic: variabilele vin de pe radacina temei inchise.
 */
export function variabileleFormularului(fond: FondFormular): Record<string, string> {
  if (fond.fel === "inchis") return paletaFormularuluiInchis("#FFFFFF", [fond.culoare]);
  if (fond.fel === "deschis") {
    const text = contrastOn(fond.culoare);
    return { "--pgf-text": text, "--pgf-ajutor": culoareStinsa(text, [fond.culoare], 0.72) };
  }
  return {};
}
