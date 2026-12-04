/**
 * O comanda Okazii (`ExportOrder`), dusa la forma unei comenzi Edinio. PUR: nicio citire din baza.
 *
 * ═══ CE E O COMANDA OKAZII ═══
 *
 * O comanda are mai multe linii („bid”-uri), si FIECARE linie isi are starea, metoda de plata si expedierea ei.
 * De aici trei hotarari, scrise aici o singura data:
 *
 *   1. STAREA COMENZII se compune din starile liniilor active (cele neanulate): cea mai PUTIN inaintata, fiindca
 *      o comanda cu o linie „noua” nu e inca toata confirmata. Toate anulate = anulata; toate returnate = restituita.
 *   2. LINIILE ANULATE nu mai sunt ale comenzii: ies din `items`, iar stocul lor se intoarce (`ajusteaza_stoc...`).
 *   3. STAREA NU SE DA NICIODATA INAPOI de la noi. La ei nu exista „expediata”: dupa ce comerciantul emite AWB-ul,
 *      comanda e „shipped” la noi si inca „confirmed” la ei. Aplicata orbeste, recitirea ar fi coborat-o inapoi, iar
 *      urmatorul AWB ar fi parut necesar. Vezi `stareaDeAplicat`.
 *
 * ═══ BANII ═══
 *
 * Preturile vin de la ei, cu TVA (vanzare catre consumator). Totalul se socoteste din liniile ACTIVE + transport -
 * reducerea comerciala, ca o linie anulata sa nu ramana pe factura; totalul lor (`totalValue`) se pastreaza alaturi,
 * iar o deosebire se spune pe comanda. Okazii nu da cota de TVA pe linie, deci se foloseste cota magazinului.
 */

import { parseBillingCompany, type BillingCompany } from "@/lib/billing/company";
import type { OkaziiBid, OkaziiComanda, OkaziiPret } from "./types";

export type StareEdinio = "pending" | "confirmed" | "processing" | "shipped" | "delivered" | "cancelled" | "refunded";

/* ═══════════════════════════════════════════════════════════════════════════
   NUMERELE SI BANII
   ═══════════════════════════════════════════════════════════════════════════ */

export function rotunjeste2(n: number): number {
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
}

/** Un numar de la ei: accepta `12.5`, `"12.5"` si `"12,5"`. Orice altceva e `null`, nu 0. */
export function numarLor(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function suma(p: OkaziiPret | null | undefined): number {
  return rotunjeste2(numarLor(p?.amount) ?? 0);
}

/** Moneda comenzii: RON sau EUR, din prima suma care o spune. `null` = n-au spus-o nicaieri (atunci RON). */
export function monedaComenzii(c: OkaziiComanda): { moneda: "RON" | "EUR" | string; necitita: boolean } {
  const toate = [c.totalValue, c.orderValue, c.deliveryPrice, ...(c.bids ?? []).map((b) => b.itemPrice)]
    .map((p) => (typeof p?.currency === "string" ? p.currency.trim().toUpperCase() : ""))
    .filter(Boolean);
  if (toate.length === 0) return { moneda: "RON", necitita: false };
  const prima = toate[0];
  /* ⚠ Doua monede pe aceeasi comanda nu se pot aduna: se spune, nu se alege tacut. */
  if (toate.some((m) => m !== prima)) return { moneda: prima, necitita: true };
  if (prima !== "RON" && prima !== "EUR") return { moneda: prima, necitita: true };
  return { moneda: prima, necitita: false };
}

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA
   ═══════════════════════════════════════════════════════════════════════════ */

const RANG_STARE_OKAZII: Record<string, number> = { new: 0, confirmed: 1, delivered: 2, finished: 3 };

/** Starea unei linii, tradusa. O valoare necunoscuta ramane „pending”, adica nu muta nimic. */
export function stareLinie(s: unknown): StareEdinio {
  switch (String(s ?? "").toLowerCase()) {
    case "confirmed": return "confirmed";
    case "delivered": return "delivered";
    case "finished": return "delivered";
    case "canceled": case "cancelled": return "cancelled";
    case "returned": return "refunded";
    default: return "pending";
  }
}

export function linieAnulata(b: OkaziiBid): boolean {
  const s = String(b.status ?? "").toLowerCase();
  return s === "canceled" || s === "cancelled";
}

/** Starea comenzii, din liniile ei. Vezi antetul, punctul 1. */
export function stareaComenzii(c: OkaziiComanda): StareEdinio {
  const linii = c.bids ?? [];
  if (linii.length === 0) return "pending";
  const active = linii.filter((b) => !linieAnulata(b));
  if (active.length === 0) return "cancelled";
  const returnate = active.filter((b) => String(b.status ?? "").toLowerCase() === "returned");
  if (returnate.length === active.length) return "refunded";
  const restul = active.filter((b) => String(b.status ?? "").toLowerCase() !== "returned");
  let rang = Infinity;
  for (const b of restul) {
    const r = RANG_STARE_OKAZII[String(b.status ?? "").toLowerCase()];
    rang = Math.min(rang, r ?? 0);
  }
  if (rang === 0 || !Number.isFinite(rang)) return "pending";
  if (rang === 1) return "confirmed";
  return "delivered";
}

const RANG_EDINIO: Record<string, number> = { pending: 0, confirmed: 1, processing: 2, shipped: 3, delivered: 4 };

/**
 * Starea pe care o aplica recitirea, sau `null` cand nu e de schimbat nimic.
 *
 * ⚠ NU COBOARA NICIODATA. „confirmed” de la ei peste „shipped” de la noi e doar lipsa lor de stare intermediara.
 * ⚠ ANULAREA SI RESTITUIREA trec mereu (sunt finale), dar nu peste ele insele.
 */
export function stareaDeAplicat(curenta: string | null | undefined, dinOkazii: StareEdinio): StareEdinio | null {
  const c = String(curenta ?? "pending");
  if (dinOkazii === c) return null;
  if (dinOkazii === "cancelled" || dinOkazii === "refunded") {
    /* O comanda deja anulata nu devine restituita (si invers) din recitire: amandoua sunt capat de drum. */
    if (c === "cancelled" || c === "refunded") return null;
    return dinOkazii;
  }
  if (c === "cancelled" || c === "refunded") return null;
  const rc = RANG_EDINIO[c] ?? 0;
  const rn = RANG_EDINIO[dinOkazii] ?? 0;
  return rn > rc ? dinOkazii : null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   PLATA
   ═══════════════════════════════════════════════════════════════════════════ */

export const ETICHETE_PLATA: Record<string, string> = {
  card: "card, prin Okazii",
  ramburs_okazii: "ramburs prin livrarea Okazii",
  ramburs: "ramburs la curierul tău",
  avans: "transfer bancar în avans",
  predare_personala: "plată la predarea personală",
};

/** Metoda de plata a comenzii: a primei linii active (la ei, o comanda se plateste intr-un singur fel). */
export function plataComenzii(c: OkaziiComanda): { metoda: string; amestecata: boolean } {
  const active = (c.bids ?? []).filter((b) => !linieAnulata(b));
  const metode = [...new Set((active.length ? active : c.bids ?? []).map((b) => String(b.paymentMethod ?? "").trim()).filter(Boolean))];
  return { metoda: metode[0] ?? "", amestecata: metode.length > 1 };
}

/**
 * Cum se scrie plata pe comanda Edinio.
 *
 *   card            platita (la ei, la checkout); nimic de incasat la usa.
 *   ramburs_okazii  neplatita, dar banii ii ia curierul livrarii Okazii: nimic de incasat cu AWB-ul TAU.
 *   ramburs         neplatita; o incaseaza curierul tau, deci rambursul se precompleteaza.
 *   avans           neplatita pana o marchezi; nimic de incasat la usa (banii vin prin banca, direct la tine).
 *   predare_personala neplatita; se plateste la predare, fara curier.
 *
 * ⚠ O METODA NECUNOSCUTA NU DEVINE RAMBURS: n-am sti ce cerem la usa. Ramane neplatita si fara incasare.
 */
export function plataEdinio(metoda: string): {
  payment_method: string; payment_status: "paid" | "unpaid"; nimicLaUsa: boolean; cunoscuta: boolean;
} {
  switch (metoda) {
    case "card": return { payment_method: "okazii", payment_status: "paid", nimicLaUsa: true, cunoscuta: true };
    case "ramburs_okazii": return { payment_method: "okazii", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: true };
    case "ramburs": return { payment_method: "cash_on_delivery", payment_status: "unpaid", nimicLaUsa: false, cunoscuta: true };
    case "avans": return { payment_method: "bank_transfer", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: true };
    case "predare_personala": return { payment_method: "okazii", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: true };
    default: return { payment_method: "okazii", payment_status: "unpaid", nimicLaUsa: true, cunoscuta: false };
  }
}

/** Livrarea o face Okazii (GDL), deci AWB-ul se cere prin ei, nu prin curierul tau. */
export function livrarePrinOkazii(c: OkaziiComanda): boolean {
  const g = String(c.gdlOption ?? "").toLowerCase();
  if (g === "enabled") return true;
  if (g === "disabled") return false;
  /* „mixed”: unele linii da, altele nu. Hotaraste prima linie activa care o spune. */
  return (c.bids ?? []).some((b) => !linieAnulata(b) && String(b.gdlOption ?? "").toLowerCase() === "enabled");
}

/* ═══════════════════════════════════════════════════════════════════════════
   CLIENTUL SI ADRESA
   ═══════════════════════════════════════════════════════════════════════════ */

const t = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

export function numeleClientului(c: OkaziiComanda): string {
  const ct = c.buyerContact ?? {};
  const f = c.billingInfo ?? {};
  return [t(ct.firstName), t(ct.lastName)].filter(Boolean).join(" ")
    || [t(f.firstName), t(f.lastName)].filter(Boolean).join(" ")
    || t(f.company)
    || "Client Okazii";
}

/**
 * Adresa de livrare, cu numele de campuri pe care le citeste restul aplicatiei (`address`, `city`, `county`,
 * `postal_code`, `country`). ⚠ Strada se compune din bucati DOAR cand `address` lipseste: lipite peste el, ar fi
 * iesit „Str. X 10 Str. X nr. 10”.
 */
export function adresaLivrare(c: OkaziiComanda): Record<string, unknown> {
  const a = c.deliveryAddress ?? {};
  const bucati = [
    t(a.street),
    t(a.streetNr) ? `nr. ${t(a.streetNr)}` : "",
    t(a.building) ? `bl. ${t(a.building)}` : "",
    t(a.entrance) ? `sc. ${t(a.entrance)}` : "",
    t(a.floor) ? `et. ${t(a.floor)}` : "",
    t(a.apartment) ? `ap. ${t(a.apartment)}` : "",
  ].filter(Boolean).join(", ");
  return {
    address: t(a.address) || bucati,
    city: t(a.city),
    county: t(a.county),
    postal_code: t(a.zipcode),
    country: "RO",
    source: "okazii",
    ...(t(a.lockerid) ? { locker_okazii: t(a.lockerid) } : {}),
  };
}

/**
 * Firma cumparatoare, cand comanda e pe firma. `verified: false`, dinadins: nu intrebam ANAF pe calea de import;
 * panoul arata „date neconfirmate la ANAF” inainte de factura. Un CUI care nu trece verificarea da `null`.
 */
export function firmaCumparatoare(c: OkaziiComanda): BillingCompany | null {
  const f = c.billingInfo ?? {};
  const cui = t(f.cui);
  if (!cui || !t(f.company)) return null;
  return parseBillingCompany({
    cui,
    company_name: t(f.company),
    reg_com: "",
    address: t(f.address),
    city: t(f.city),
    county: t(f.county),
    vat_payer: /^ro/i.test(cui),
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   LINIILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface LinieOkazii {
  bidId: number | null;
  /** `<UNIQUEID>`-ul nostru, intors de ei. */
  idArticol: string;
  titlu: string;
  cantitate: number;
  /** Pretul pe bucata, cu TVA. */
  pret: number;
  stare: string;
  plata: string;
  anulata: boolean;
  expediere: { awb: string | null; curier: string | null; stare: string | null } | null;
  atribute: Record<string, string> | null;
}

export function liniileComenzii(c: OkaziiComanda): LinieOkazii[] {
  return (c.bids ?? []).map((b) => {
    const cantitate = Math.max(0, Math.floor(numarLor(b.amount) ?? 0));
    return {
      bidId: numarLor(b.bidId),
      idArticol: t(b.auctionUniqueId),
      titlu: t(b.auctionTitle) || "Produs Okazii",
      cantitate: cantitate > 0 ? cantitate : 1,
      pret: suma(b.itemPrice),
      stare: String(b.status ?? "").toLowerCase(),
      plata: String(b.paymentMethod ?? ""),
      anulata: linieAnulata(b),
      expediere: b.shipment
        ? { awb: t(b.shipment.awbCode) || null, curier: t(b.shipment.courier) || null, stare: t(b.shipment.status) || null }
        : null,
      atribute: b.stocks && typeof b.stocks === "object" && !Array.isArray(b.stocks) ? b.stocks : null,
    };
  });
}

/** Banii comenzii, din liniile active. Vezi antetul, „BANII”. */
export function baniiComenzii(c: OkaziiComanda, cotaTva: number): {
  subtotal: number; transport: number; reducere: number; total: number; tva: number; totalLor: number; deosebire: number;
} {
  const active = liniileComenzii(c).filter((l) => !l.anulata);
  const subtotal = rotunjeste2(active.reduce((s, l) => s + l.pret * l.cantitate, 0));
  const transport = suma(c.deliveryPrice);
  const reducere = Math.abs(suma(c.commercialDiscount));
  const total = Math.max(0, rotunjeste2(subtotal + transport - reducere));
  const cota = Number.isFinite(cotaTva) && cotaTva > 0 ? cotaTva : 0;
  const tva = cota > 0 ? rotunjeste2(total - total / (1 + cota / 100)) : 0;
  const totalLor = suma(c.totalValue);
  return { subtotal, transport, reducere, total, tva, totalLor, deosebire: rotunjeste2(Math.abs(totalLor - total)) };
}

/**
 * Ce se pastreaza in `okazii_comenzi.rezumat`: FARA date personale. Ajunge pentru „de ce n-a intrat comanda asta”
 * si pentru a sti ce linii s-au trimis.
 */
export function rezumatSigur(c: OkaziiComanda): Record<string, unknown> {
  return {
    id: c.id ?? null,
    createdAt: c.createdAt ?? null,
    updatedAt: c.updatedAt ?? null,
    gdlOption: c.gdlOption ?? null,
    totalValue: c.totalValue ?? null,
    deliveryPrice: c.deliveryPrice ?? null,
    commercialDiscount: c.commercialDiscount ?? null,
    linii: liniileComenzii(c).map((l) => ({
      bidId: l.bidId, idArticol: l.idArticol, titlu: l.titlu, cantitate: l.cantitate, pret: l.pret,
      stare: l.stare, plata: l.plata, expediere: l.expediere, atribute: l.atribute,
    })),
  };
}
