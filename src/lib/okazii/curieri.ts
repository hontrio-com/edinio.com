/**
 * Curierul unui AWB emis din Edinio, tradus in identificatorul Okazii (`PUT /order_awbs/{id}`, campul `courier`).
 *
 * Lista lor vie (`GET /v2/bid_awb_couriers`, citita 04.12.2026): prioripost, cargus, fancourier, dpd, gls, sameday,
 * bookurier, dhl, dhl-germany, dpd-poland, fedex, gebrder-weiss-gw, ptt, packeta, ups, econt. „O valoare necunoscuta
 * intoarce eroare” (specificatia), deci ce nu se potriveste NU se trimite, si se spune omului.
 *
 * ⚠ La intermediari (Innoship, SmartShip, Shipo, e-packet) numele vine de la curierul de DEDESUBT, citit de
 * `awbPropriuAlComenzii` (eMAG are aceeasi nevoie): AWB-ul e chiar al lui, iar Okazii il urmareste la el.
 */

const POTRIVIRI: { cuvinte: RegExp; id: string }[] = [
  { cuvinte: /\bfan\b|fancourier|fan courier/i, id: "fancourier" },
  { cuvinte: /sameday|easybox/i, id: "sameday" },
  { cuvinte: /cargus|urgent/i, id: "cargus" },
  { cuvinte: /dpd/i, id: "dpd" },
  { cuvinte: /\bgls\b/i, id: "gls" },
  { cuvinte: /po[sș]ta|prioripost/i, id: "prioripost" },
  { cuvinte: /fedex/i, id: "fedex" },
  { cuvinte: /\bups\b/i, id: "ups" },
  { cuvinte: /packeta|zasilkovna/i, id: "packeta" },
  { cuvinte: /bookurier/i, id: "bookurier" },
  { cuvinte: /econt/i, id: "econt" },
  { cuvinte: /\bdhl\b/i, id: "dhl" },
];

/** Identificatorul Okazii pentru numele curierului, sau `null` cand nu e in lista lor. */
export function curierOkazii(nume: string | null | undefined, lista?: readonly string[]): string | null {
  const n = (nume ?? "").trim();
  if (!n) return null;
  for (const p of POTRIVIRI) {
    if (!p.cuvinte.test(n)) continue;
    /* ⚠ Cand avem lista vie, se cere ca id-ul sa fie chiar in ea: altfel Okazii il refuza. */
    if (lista && lista.length > 0 && !lista.includes(p.id)) return null;
    return p.id;
  }
  return null;
}
