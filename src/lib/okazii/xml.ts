/**
 * Scrierea XML-ului de import Okazii: `<OKAZII><SETTINGS>...</SETTINGS><AUCTION>...</AUCTION>...</OKAZII>`.
 *
 * ═══ FORMA, DUPA MANUALUL LOR („Manual de utilizare a sistemului Import XML”, noiembrie 2019) ═══
 *
 *   - `<SETTINGS>` e optional si da setari globale; ce lipseste se ia din setarile magazinului de la ei;
 *   - `<AUCTION>` e obligatoriu, unul pe produs; ordinea tagurilor din el nu conteaza;
 *   - descrierea se pune intre `<![CDATA[` si `]]>`;
 *   - preturile suporta zecimale „cu punct sau virgula”: scriem punct, fara separator de mii.
 *
 * ⚠ CE NU SE TRIMITE, dinadins, si de ce:
 *   - `<COURIERS>`: numele curierilor trebuie sa fie EXACT cele din lista lor („spatiile si cratima conteaza”), iar
 *     lista se descarca doar din contul de vanzator. Un nume gresit ar putea respinge produsul; nelipsit, se iau
 *     curierii alesi de comerciant in contul Okazii, unde oricum se aleg.
 *   - `<ATTRIBUTES>` si `<STOCKS>`: aceeasi poveste, cu numele si valorile atributelor pe categoria LOR. Variantele
 *     pleaca aplatizate (vezi `articole.ts`), fiecare cu `<UNIQUEID>`-ul ei, deci comanda se intoarce exact pe
 *     varianta vanduta.
 *
 * ⚠ Escaparea si curatarea octetilor de control sunt cele ale feedului Pepita (`pepita/xml.ts`): un singur caracter
 * de control intr-o descriere face TOT fisierul neparsabil, deci la ei n-ar mai intra niciun produs.
 */

import { el, escapeXml, grup, numar } from "@/lib/pepita/xml";
import type { ArticolOkazii } from "./articole";
import type { SetariFeedOkazii } from "./types";

export { escapeXml };

/** Antetul. UTF-8, fara BOM. */
export const ANTET_OKAZII = '<?xml version="1.0" encoding="UTF-8"?>\n<OKAZII>\n';

/**
 * Inchiderea.
 *
 * ⚠ SE SCRIE NUMAI PE CALEA DE SUCCES. Un flux rupt la mijloc ramane XML neinchis, deci invalid, deci respins
 * intreg: la ei raman produsele de ieri. Scrisa intr-un `finally`, o pana de baza ar fi dat un feed VALID cu
 * jumatate de catalog, iar cu optiunea lor „Elimina din Okazii produsele care nu apar in feed” (pe care le-o cerem)
 * cealalta jumatate s-ar fi STERS din magazinul lor, fara recuperare.
 */
export const INCHEIERE_OKAZII = "</OKAZII>\n";

/** Caracterele pe care XML 1.0 nu le poate purta deloc, nici in CDATA. Aceeasi lista ca `escapeXml`. */
const NEPERMISE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * `<![CDATA[...]]>`, cu `]]>` din text spart in doua sectiuni.
 *
 * ⚠ Un `]]>` ramas in descriere ar inchide sectiunea mai devreme, iar restul descrierii ar deveni marcaj XML,
 * de obicei invalid: tot fisierul respins. Forma standard e sa se inchida si sa se redeschida intre `]]` si `>`.
 */
export function cdata(valoare: string): string {
  const curat = (valoare ?? "").replace(NEPERMISE, "");
  return `<![CDATA[${curat.split("]]>").join("]]]]><![CDATA[>")}]]>`;
}

/** Un element cu continut CDATA, sau nimic cand e gol. */
function elCdata(nume: string, valoare: string | undefined): string {
  if (!valoare || !valoare.trim()) return "";
  return `<${nume}>${cdata(valoare)}</${nume}>`;
}

/** `<SETTINGS>` din setarile comerciantului. Ce nu e aici, se ia din contul lui de la Okazii. */
export function settingsXml(s: SetariFeedOkazii): string {
  const parti: string[] = [
    el("STATE", s.stare),
    el("INVOICE", s.factura),
    el("WARRANTY", s.garantie),
    el("REPOST", s.repunere),
    el("FORUM", s.forum),
  ];
  if (s.trimite_plata_livrare) {
    parti.push(grup("PAYMENT", [
      el("PERSONAL", s.plata.personal ? 1 : 0),
      el("RAMBURS", s.plata.ramburs ? 1 : 0),
      el("AVANS", s.plata.avans ? 1 : 0),
      el("DETAILS", s.plata.detalii),
    ].join("")));
    parti.push(grup("DELIVERY", [
      el("PERSONAL", s.livrare.personal ? 1 : 0),
      el("DELIVERY_TIME", s.livrare.termen),
      el("DETAILS", s.livrare.detalii),
    ].join("")));
  }
  parti.push(grup("RETURN", [
    el("DAYS", s.retur.zile),
    el("METHOD", s.retur.metoda),
    el("COST", s.retur.cost),
    el("DETAILS", s.retur.detalii),
  ].join("")));
  return `<SETTINGS>${parti.join("")}</SETTINGS>\n`;
}

/** Un `<AUCTION>`. */
export function auctionXml(a: ArticolOkazii): string {
  const parti = [
    el("UNIQUEID", a.id),
    el("TITLE", a.titlu),
    el("CATEGORY", a.categorie),
    elCdata("DESCRIPTION", a.descriere),
    el("PRICE", numar(a.pret)),
    a.pretRedus != null && a.pretRedus > 0 && a.pretRedus < a.pret ? el("DISCOUNT_PRICE", numar(a.pretRedus)) : "",
    el("CURRENCY", a.moneda),
    el("AMOUNT", a.cantitate),
    el("IN_STOCK", 1),
    el("BRAND", a.brand),
    el("SKU", a.mpn),
    el("GTIN", a.gtin),
    grup("PHOTOS", a.poze.map((u) => el("URL", u)).join("")),
  ];
  return `<AUCTION>${parti.join("")}</AUCTION>\n`;
}
