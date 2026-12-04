/**
 * O comanda Altex (`GET /sales/order/{id}/`), dusa la forma unei comenzi Edinio. PUR: nicio citire din baza.
 *
 * ═══ CE E O COMANDA ALTEX ═══
 *
 * Starea comenzii e una singura (`status`, 1-11), iar fiecare linie o are si pe a ei (`products[].status`). Preturile
 * vin CU TVA („catalog_price: Product price, tva included”), cu cota pe linie (`vat`). Din specificatie:
 *
 *   delivery_mode 4  curierul Altex: AWB-ul se genereaza prin Altex, iar TRANSPORTUL IL FACTUREAZA ALTEX („If
 *                    delivery_mode = 4 (Altex Courier), shipping_tax will be invoiced by Altex Romania”). Deci el
 *                    nu intra pe factura comerciantului.
 *   delivery_mode 5  curierul vanzatorului: AWB-ul il emite comerciantul si il urca la ei.
 *
 * ═══ HOTARARILE ═══
 *
 *   1. LINIILE ANULATE (5 anulata, 6 fara stoc, 7 anulare tehnica) ies din `items`, iar stocul lor se intoarce.
 *   2. STAREA NU SE DA INAPOI (vezi `marketplace/stare-fara-intoarcere.ts`).
 *   3. CARDUL CADOU ALTEX e un mijloc de plata, nu o reducere: totalul facturat ramane intreg, iar la ramburs se cere
 *      numai diferenta (`order_source.deja_achitat`, citit de `rambursDeIncasat`).
 *   4. TOTALUL LOR (`total_price`) se pastreaza alaturi; o deosebire fata de socoteala din linii se spune pe comanda.
 */

import { parseBillingCompany, type BillingCompany } from "@/lib/billing/company";
import type { StareComanda } from "@/lib/marketplace/stare-fara-intoarcere";
import type { ComandaAltex, LinieComandaAltex } from "./types";

export { stareaDeAplicat } from "@/lib/marketplace/stare-fara-intoarcere";

/* ═══════════════════════════════════════════════════════════════════════════
   NUMERELE
   ═══════════════════════════════════════════════════════════════════════════ */

export function rotunjeste2(n: number): number {
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
}

/** Un numar de la ei: `12.5`, `"12.5"`, `"12,5"`. Orice altceva e `null`, nu 0. */
export function numarLor(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const bani = (v: unknown) => rotunjeste2(numarLor(v) ?? 0);

/**
 * O data de la ei, ca ISO. Vine in doua forme: numar (secunde Unix, ca `created_date: 1702383361` la retururi) sau
 * text fara fus („2023-12-12 10:00:00”), care e ora ROMANIEI. Citit ca UTC, o comanda de la 00:30 ar fi cazut in
 * ziua de dinainte. `null` = nu se poate citi.
 */
export function dataLor(v: unknown): string | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{9,13}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (Number.isFinite(n)) {
    const ms = n > 1e12 ? n : n * 1000;
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const caUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
    const parti = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Bucharest", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(caUtc));
    const ia = (tip: string) => Number(parti.find((p) => p.type === tip)?.value);
    const vazut = Date.UTC(ia("year"), ia("month") - 1, ia("day"), ia("hour"), ia("minute"), ia("second"));
    return new Date(caUtc - (vazut - caUtc)).toISOString();
  }
  const p = Date.parse(s);
  return Number.isFinite(p) ? new Date(p).toISOString() : null;
}
const t = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : typeof v === "number" ? String(v) : "");

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Starea comenzii, tradusa. Necunoscuta = „pending” (nu muta nimic, fiindca `stareaDeAplicat` nu coboara).
 *
 *   1 Registered → pending            2 In Progress → confirmed       8 Ready to be shipped → processing
 *   3 Partial Shipped, 4 Shipped → shipped                           9 Completed, 5 Partial Returned → delivered
 *   6 Returned → refunded             7 Cancelled, 10 Technical cancelling, 11 Cancelled - Refund accepted → cancelled
 */
export function stareaComenzii(status: unknown): StareComanda {
  switch (Number(status)) {
    case 2: return "confirmed";
    case 8: return "processing";
    case 3: case 4: return "shipped";
    case 5: case 9: return "delivered";
    case 6: return "refunded";
    case 7: case 10: case 11: return "cancelled";
    default: return "pending";
  }
}

/** Starile in care comanda nu se mai misca la ei: nu se mai recitesc periodic. */
export const STARI_FINALE_ALTEX = new Set([6, 7, 9, 11]);

/** 5 anulata, 6 fara stoc, 7 anulare tehnica: linia nu mai e a comenzii. */
export function linieActiva(status: unknown): boolean {
  const s = Number(status);
  return s !== 5 && s !== 6 && s !== 7;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LINIILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface LinieAltex {
  /** Id-ul liniei la ei: il cere factura (`products[]`). */
  id: number | null;
  /** `seller_product_code`: codul nostru, intors de ei. */
  cod: string;
  productIdAltex: string | null;
  offerId: number | null;
  titlu: string;
  cantitate: number;
  /** Pretul pe bucata, CU TVA: cel promotional cand exista, altfel cel de catalog. */
  pret: number;
  cotaTva: number | null;
  /** Voucherul pe linie, pozitiv (reducerea). */
  voucher: number;
  stare: number | null;
  activa: boolean;
  comision: number | null;
}

/** `products` vine ca tablou sau ca obiect pe chei; amandoua devin lista. */
export function liniileBrute(c: Pick<ComandaAltex, "products">): LinieComandaAltex[] {
  const p = c.products;
  if (Array.isArray(p)) return p.filter((x) => x && typeof x === "object");
  if (p && typeof p === "object") return Object.values(p).filter((x) => x && typeof x === "object");
  return [];
}

export function liniileComenzii(c: Pick<ComandaAltex, "products">): LinieAltex[] {
  return liniileBrute(c).map((l) => {
    const cantitate = Math.floor(numarLor(l.quantity) ?? 0);
    const promo = numarLor(l.selling_price);
    const catalog = numarLor(l.catalog_price);
    const pret = rotunjeste2(promo != null && promo > 0 ? promo : catalog ?? 0);
    const offer = numarLor((l.aditional_data as { offer_id?: unknown } | null)?.offer_id);
    const id = numarLor(l.id);
    return {
      id: id != null && Number.isSafeInteger(id) ? id : null,
      cod: t(l.seller_product_code),
      productIdAltex: t(l.product_id) || null,
      offerId: offer != null && Number.isSafeInteger(offer) ? offer : null,
      titlu: t(l.name) || "Produs Altex",
      cantitate: cantitate > 0 ? cantitate : 1,
      pret,
      cotaTva: numarLor(l.vat),
      voucher: Math.abs(bani(l.voucher)),
      stare: numarLor(l.status),
      activa: linieActiva(l.status),
      comision: numarLor(l.commission),
    };
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   BANII
   ═══════════════════════════════════════════════════════════════════════════ */

export interface BaniiAltex {
  subtotal: number;
  /** Transportul FACTURAT DE COMERCIANT: 0 cand il factureaza Altex (curierul lor). */
  transport: number;
  /** Taxa de ramburs, cand o incaseaza comerciantul. */
  taxaRamburs: number;
  reducere: number;
  total: number;
  tva: number;
  /** Ce s-a platit cu cardul cadou Altex (nu se mai cere la usa). */
  cardCadou: number;
  /** Ce a socotit Altex (`total_price`). */
  totalLor: number;
  /** Cat plateste clientul in total, la toti (cu transportul Altex): termenul de comparat cu `total_price`. */
  totalClient: number;
  deosebire: number;
}

export function livrarePrinAltex(c: Pick<ComandaAltex, "delivery_mode">): boolean {
  return Number(c.delivery_mode) === 4;
}

/**
 * Banii comenzii, din liniile ACTIVE.
 *
 * ⚠ TVA-UL SE SOCOTESTE PE COTA FIECAREI LINII (o comanda poate amesteca 21 cu 11), iar transportul si taxa de
 * ramburs pe cota dominanta a liniilor (sau pe a magazinului, cand nu e nicio linie).
 */
export function baniiComenzii(c: ComandaAltex, cotaMagazin: number): BaniiAltex {
  const active = liniileComenzii(c).filter((l) => l.activa);
  const subtotal = rotunjeste2(active.reduce((s, l) => s + l.pret * l.cantitate, 0));
  const reducere = rotunjeste2(active.reduce((s, l) => s + l.voucher, 0));
  const transportLor = Math.max(0, bani(c.shipping_tax));
  const taxaLor = Math.max(0, bani(c.payment_tax));
  const prinAltex = livrarePrinAltex(c);
  const transport = prinAltex ? 0 : transportLor;
  const taxaRamburs = prinAltex ? 0 : taxaLor;
  const total = Math.max(0, rotunjeste2(subtotal + transport + taxaRamburs - reducere));

  /* Cota dominanta: cea cu cea mai mare valoare pe liniile active. */
  const pePe = new Map<number, number>();
  for (const l of active) {
    const r = l.cotaTva != null && l.cotaTva >= 0 ? l.cotaTva : cotaMagazin;
    pePe.set(r, (pePe.get(r) ?? 0) + l.pret * l.cantitate);
  }
  const dominanta = [...pePe.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? cotaMagazin;
  const tvaDin = (brut: number, cota: number) => (cota > 0 ? brut - brut / (1 + cota / 100) : 0);
  let tva = 0;
  for (const l of active) {
    const r = l.cotaTva != null && l.cotaTva >= 0 ? l.cotaTva : cotaMagazin;
    tva += tvaDin(Math.max(0, l.pret * l.cantitate - l.voucher), r);
  }
  tva += tvaDin(transport + taxaRamburs, dominanta);

  const cardCadou = Math.max(0, bani(c.gift_card_amount));
  const totalLor = bani(c.total_price);
  const totalClient = Math.max(0, rotunjeste2(subtotal + transportLor + taxaLor - reducere));
  /* ⚠ `total_price` poate fi socotit inainte sau dupa cardul cadou; oricare se potriveste, nu e o deosebire. */
  const deosebire = rotunjeste2(Math.min(
    Math.abs(totalLor - totalClient),
    cardCadou > 0 ? Math.abs(totalLor - (totalClient - cardCadou)) : Infinity,
  ));
  return { subtotal, transport, taxaRamburs, reducere, total, tva: rotunjeste2(tva), cardCadou, totalLor, totalClient, deosebire };
}

/* ═══════════════════════════════════════════════════════════════════════════
   PLATA
   ═══════════════════════════════════════════════════════════════════════════ */

export const ETICHETE_PLATA_ALTEX: Record<number, string> = {
  1: "ramburs",
  2: "transfer bancar",
  3: "card online, prin Altex",
  4: "finanțare Credex, prin Altex",
};

/**
 * Cum se scrie plata pe comanda Edinio.
 *
 *   3 online, 4 Credex   platita la Altex; nimic de incasat la usa.
 *   1 ramburs + curierul Altex (4)    neplatita, dar banii ii ia curierul LOR: nimic de incasat cu AWB-ul tau.
 *   1 ramburs + curierul tau (5)      neplatita; o incaseaza curierul tau, deci rambursul se precompleteaza.
 *   2 transfer           neplatita pana o confirmi; nimic la usa, iar AWB-ul propriu asteapta confirmarea.
 *
 * ⚠ O METODA NECUNOSCUTA NU DEVINE RAMBURS: n-am sti ce cerem la usa. Ramane neplatita, fara incasare.
 */
export function plataEdinio(c: Pick<ComandaAltex, "payment_mode" | "delivery_mode">): {
  payment_method: string; payment_status: "paid" | "unpaid"; nimicLaUsa: boolean; cunoscuta: boolean; transfer: boolean;
} {
  const mod = Number(c.payment_mode);
  if (mod === 3 || mod === 4) return { payment_method: "altex", payment_status: "paid", nimicLaUsa: true, cunoscuta: true, transfer: false };
  if (mod === 1) {
    return livrarePrinAltex(c)
      ? { payment_method: "altex", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: true, transfer: false }
      : { payment_method: "cash_on_delivery", payment_status: "unpaid", nimicLaUsa: false, cunoscuta: true, transfer: false };
  }
  if (mod === 2) return { payment_method: "bank_transfer", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: true, transfer: true };
  return { payment_method: "altex", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: false, transfer: false };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CLIENTUL SI ADRESA
   ═══════════════════════════════════════════════════════════════════════════ */

export function numeleClientului(c: ComandaAltex): string {
  return t(c.shipping_customer_name) || t(c.billing_customer_name) || t(c.billing_company_name) || "Client Altex";
}

export function telefonulClientului(c: ComandaAltex): string {
  return t(c.shipping_phone_number) || t(c.billing_phone_number);
}

/**
 * Adresa de livrare, cu numele de campuri pe care le citeste restul aplicatiei.
 *
 * ⚠ `delivery_*` are intaietate (e locul unde se LIVREAZA), cu `shipping_*` ca rezerva. Cand amandoua sunt scrise si
 * difera, nota comenzii le arata pe amandoua: n-o hotaram noi in locul omului.
 */
export function adresaLivrare(c: ComandaAltex): Record<string, unknown> {
  const tara = t(c.shipping_country).toUpperCase();
  return {
    address: t(c.delivery_address) || t(c.shipping_address),
    city: t(c.delivery_city) || t(c.shipping_city),
    county: t(c.shipping_region),
    postal_code: "",
    country: !tara || tara === "ROMANIA" || tara === "ROMÂNIA" || tara === "RO" ? "RO" : tara.slice(0, 2),
    source: "altex",
  };
}

export function adreseDiferite(c: ComandaAltex): boolean {
  const d = `${t(c.delivery_address)} ${t(c.delivery_city)}`.trim().toLowerCase();
  const s = `${t(c.shipping_address)} ${t(c.shipping_city)}`.trim().toLowerCase();
  return !!d && !!s && d !== s;
}

/** Firma cumparatoare, cand comanda e pe firma. `verified: false`: nu intrebam ANAF pe calea de import. */
export function firmaCumparatoare(c: ComandaAltex): BillingCompany | null {
  const cui = t(c.billing_company_code);
  const nume = t(c.billing_company_name);
  if (!cui || !nume) return null;
  return parseBillingCompany({
    cui,
    company_name: nume,
    reg_com: t(c.billing_company_registration_number),
    address: t(c.billing_address),
    city: t(c.billing_city),
    county: t(c.billing_region),
    vat_payer: /^ro/i.test(cui),
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   CE SE PASTREAZA (fara date personale)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Liniile pentru `altex_comenzi.linii`: fara nume de client, fara adrese, fara telefoane. */
export function liniiSigure(c: Pick<ComandaAltex, "products">): Record<string, unknown>[] {
  return liniileComenzii(c).map((l) => ({
    id: l.id, cod: l.cod, product_id: l.productIdAltex, offer_id: l.offerId, titlu: l.titlu, cantitate: l.cantitate,
    pret: l.pret, tva: l.cotaTva, voucher: l.voucher, stare: l.stare, activa: l.activa, comision: l.comision,
  }));
}

/** Facturile si AWB-urile din raspunsul lor, fara nimic in afara de numere si adrese de document. */
export function documenteSigure(v: unknown): unknown[] {
  const lista = Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v as Record<string, unknown>) : [];
  return lista.slice(0, 20).map((x) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const pastrat: Record<string, unknown> = {};
    for (const k of ["id", "number", "awb_number", "invoice_number", "name", "courier_id", "courier", "url", "created_at", "type"]) {
      if (o[k] != null && (typeof o[k] === "string" || typeof o[k] === "number")) pastrat[k] = o[k];
    }
    return pastrat;
  });
}
