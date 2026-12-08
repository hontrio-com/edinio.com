/**
 * O comanda din vitrina, adusa la parametrii lui `addOrder` [BaseLinker, „Orders / addOrder”]. PURA.
 *
 * ═══ BANII ═══
 *
 *   - la ei pretul liniei e BRUT (`price_brutto`, „single item gross price”), cu cota pe linie (`tax_rate`), iar
 *     transportul e brut (`delivery_price`). Regimul se ia de pe COMANDA (`invoiceVat`), cota liniei din
 *     `planulCotelor` (zero pe toate liniile la un neplatitor), ca la facturi;
 *   - extraoptiunile si taxa de ramburs pleaca drept linii proprii, nelegate de catalog;
 *   - REDUCERILE pleaca drept linii cu pret NEGATIV („Cupon X”): `addOrder` n-are un camp de reducere, iar o reducere
 *     topita in preturile liniilor ar fi aratat pe factura lor alte preturi decat cele vazute de client;
 *   - GARDA SUMELOR: liniile + transportul trebuie sa dea `orders.total` (la ban, cu rotunjirea pe linii). Altfel
 *     comanda NU pleaca: o comanda trimisa cu alt total ar fi facturata gresit la ei.
 *
 * ═══ CINE E COMANDA LA EI ═══
 *
 * `extra_field_1` poarta numarul comenzii Edinio si marca magazinului („Edinio #1234 (a1b2c3d4)”, `etichetaComenzii`):
 * dupa un raspuns pierdut, comanda se cauta la ei dupa el, inainte de orice retrimitere (`sync.ts`). Liniile legate de catalog (`storage: "db"`, `product_id`,
 * `variant_id`) lasa BaseLinker sa-si tina singur stocul; cele nelegate pleaca doar cu numele si codul.
 */

import { invoiceVat } from "@/lib/billing/invoice-vat";
import { planulCotelor } from "@/lib/billing/cote-pe-linii";
import { readBillingCompany } from "@/lib/billing/company";
import { detaliileDeLaCheckout } from "@/lib/cont/detalii-checkout";
import { randurileInstantaneului } from "@/lib/customization/comanda";
import { liniaAdresei, type AdresaLivrare } from "@/lib/orders/adresa";
import { esteIdExtra } from "@/lib/orders/extras";
import { normalizePhone } from "@/lib/utils/phone";
import { numarCuDiez } from "@/lib/orders/numar";
import { LIMITE_BASELINKER } from "./types";

export const COLOANE_COMANDA_BL =
  "id, business_id, order_number, created_at, status, payment_status, payment_method, customer_name, customer_email, "
  + "customer_phone, billing_company, items, shipping_address, shipping_cost, discount_amount, discount_code, "
  + "card_discount_amount, cod_discount_amount, cod_fee_amount, vat_rate, prices_include_vat, total, notes, order_source";

export interface ComandaPentruBL {
  id: string;
  order_number: string | number;
  created_at: string;
  payment_status: string | null;
  payment_method: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  billing_company: unknown;
  items: unknown;
  shipping_address: unknown;
  shipping_cost: unknown;
  discount_amount: unknown;
  discount_code: string | null;
  card_discount_amount: unknown;
  cod_discount_amount: unknown;
  cod_fee_amount: unknown;
  vat_rate: unknown;
  prices_include_vat: unknown;
  total: unknown;
  notes: string | null;
}

export interface MagazinPentruBL {
  vat_enabled: boolean;
  vat_rate: unknown;
  prices_include_vat: boolean;
  /** Moneda magazinului (comenzile sunt in ea). */
  moneda: string;
}

/** Articolul la ei al unei linii de marfa, sau `null` cand linia nu e legata de catalogul lor. */
export interface LegaturaLinie {
  blProductId: number;
  blVariantId: number;
  sku: string | null;
  ean: string | null;
}

export interface SetariComanda {
  statusNouId: number;
  sursaId?: number;
  /** Magazinul Edinio (`business_id`): intra in eticheta comenzii, ca sa nu se confunde intre magazine. */
  businessId: string;
  /** `internal_warehouse_id` al depozitului citit: liniile legate scad stocul de acolo. */
  depozitIntern?: number;
}

export interface OptiuniComanda {
  /**
   * Reducerile topite in preturile liniilor, in loc de linii cu pret negativ. Documentatia lor nu spune daca
   * `addOrder` primeste preturi negative; cand un cont le refuza, comanda pleaca a doua oara asa, iar magazinul tine
   * minte forma care merge (`reduceri_in_preturi`, vezi `trimiteComenzile`).
   */
  reduceriInPreturi?: boolean;
}

export type RezultatComandaBL =
  | { fel: "gata"; parametri: Record<string, unknown>; avertismente: string[]; areLiniiNegative: boolean }
  | { fel: "refuz"; motiv: string; mesaj: string };

interface LinieItem {
  product_id?: unknown;
  name?: unknown;
  price?: unknown;
  quantity?: unknown;
  vat_rate?: unknown;
  variant_title?: unknown;
  sku?: unknown;
  customization?: unknown;
}

const t = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : typeof v === "number" ? String(v) : "");
const taie = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
function pozitiv(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Metoda de plata, cum o vede operatorul lor (max 30). `cod` = se incaseaza la livrare. */
export function plataPentruBL(metoda: string | null | undefined): { nume: string; cod: boolean } {
  const m = (metoda ?? "").trim().toLowerCase();
  const nume: Record<string, string> = {
    cash_on_delivery: "Ramburs", ramburs: "Ramburs", bank_transfer: "Transfer bancar",
    stripe: "Card online (Stripe)", netopia: "Card online (Netopia)", revolut: "Card online (Revolut)",
    ipay: "Card online (iPay)", klarna: "Klarna", tbi: "Finanțare TBI", payu: "Card online (PayU)", viva: "Card online (Viva)", librapay: "Card online (LibraPay)",
    ingwebpay: "Card online (ING WebPay)",
    egenius: "Card online (UniCredit eGenius)",
    gpwebpay: "Card online (BCR GP webpay)",
  };
  return { nume: taie(nume[m] ?? (m ? m.charAt(0).toUpperCase() + m.slice(1) : "Necunoscută"), LIMITE_BASELINKER.metodaPlata), cod: m === "cash_on_delivery" || m === "ramburs" };
}

/** Tara: doua litere; altfel RO. */
function tara(v: unknown): string {
  const s = t(v).toUpperCase();
  if (/^[A-Z]{2}$/.test(s)) return s;
  return "RO";
}

export function construiesteComandaBL(
  o: ComandaPentruBL,
  magazin: MagazinPentruBL,
  legaturi: ReadonlyArray<LegaturaLinie | null>,
  setari: SetariComanda,
  optiuni: OptiuniComanda = {},
): RezultatComandaBL {
  const avertismente: string[] = [];
  const items = (Array.isArray(o.items) ? o.items : []) as LinieItem[];
  const creata = Date.parse(o.created_at);
  if (!Number.isFinite(creata)) return { fel: "refuz", motiv: "data", mesaj: "Data comenzii nu se poate citi." };

  const regim = invoiceVat(o, { vat_enabled: magazin.vat_enabled, vat_rate: magazin.vat_rate, prices_include_vat: magazin.prices_include_vat });
  const plan = planulCotelor(items, regim.rate);
  const brut = regim.taxIncluded;
  const laBrut = (x: number, cota: number) => (brut || cota <= 0 ? x : x * (1 + cota / 100));

  const produse: Record<string, unknown>[] = [];
  /** Indicii liniilor de marfa (produse si extraoptiuni): numai pe ele se topesc reducerile. */
  const liniiMarfa: number[] = [];
  const nelegate: string[] = [];
  /*
   * Sumele fara cota proprie (taxa de ramburs, reducerile, transportul la cote amestecate) pleaca drept linii fara
   * catalog. La o comanda cu cote amestecate (carti la 11%, restul la 21%) se impart proportional pe cote, ca la
   * facturi (`planulCotelor`): o singura linie la cota dominanta ar fi aratat pe factura lor alt TVA decat cel real.
   */
  const liniiPeCote = (nume: string, valoare: number, semn: 1 | -1) => {
    for (const [cota, parte] of plan.peGrupe(valoare)) {
      const v = r2(laBrut(parte, cota));
      if (v === 0) continue;
      produse.push({ storage: "db", storage_id: 0, product_id: "", variant_id: 0, name: taie(plan.numeCuCota(nume, cota), 200), sku: "", ean: "", price_brutto: semn * v, tax_rate: cota, quantity: 1 });
    }
  };

  for (let i = 0; i < items.length; i++) {
    const l = items[i];
    const nume = t(l.name) || "Produs";
    const cantitate = Number(l.quantity);
    const pret = Number(l.price);
    if (!Number.isInteger(cantitate) || cantitate <= 0) return { fel: "refuz", motiv: "cantitate", mesaj: `Linia „${nume.slice(0, 60)}” are cantitatea ${String(l.quantity)}.` };
    if (!Number.isFinite(pret) || pret < 0) return { fel: "refuz", motiv: "pret", mesaj: `Linia „${nume.slice(0, 60)}” are prețul ${String(l.price)}.` };
    const cota = plan.cotaLiniei(l as { price?: unknown; quantity?: unknown; vat_rate?: unknown });
    const unitar = r2(laBrut(pret, cota));

    if (esteIdExtra(l.product_id)) {
      liniiMarfa.push(produse.length);
      produse.push({ storage: "db", storage_id: 0, product_id: "", variant_id: 0, name: taie(nume, 200), sku: "", ean: "", price_brutto: unitar, tax_rate: cota, quantity: cantitate });
      continue;
    }

    const leg = legaturi[i] ?? null;
    const varianta = t(l.variant_title);
    if (!leg) nelegate.push(varianta ? `${nume} (${varianta})` : nume);
    liniiMarfa.push(produse.length);
    produse.push({
      storage: "db",
      storage_id: 0,
      product_id: leg ? String(leg.blProductId) : "",
      variant_id: leg ? leg.blVariantId : 0,
      name: taie(nume, 200),
      sku: taie(leg?.sku ?? t(l.sku), 50),
      ean: taie(leg?.ean ?? "", 32),
      attributes: taie([varianta ? `Variantă: ${varianta}` : "", randurileInstantaneului(l.customization).length ? "Personalizat (vezi comentariile)" : ""].filter(Boolean).join("; "), 150),
      ...(leg && setari.depozitIntern ? { warehouse_id: setari.depozitIntern } : {}),
      price_brutto: unitar,
      tax_rate: cota,
      quantity: cantitate,
    });
  }

  if (produse.length === 0) return { fel: "refuz", motiv: "fara_linii", mesaj: "Comanda n-are nicio linie." };

  const taxaRamburs = pozitiv(o.cod_fee_amount);
  if (taxaRamburs > 0) liniiPeCote("Taxă ramburs", taxaRamburs, 1);
  const reduceri: [string, number][] = [
    [o.discount_code ? `Cupon ${o.discount_code}` : "Reducere", pozitiv(o.discount_amount)],
    ["Reducere plată online", pozitiv(o.card_discount_amount)],
    ["Reducere plată ramburs", pozitiv(o.cod_discount_amount)],
  ];
  const reduceriPeCota = new Map<number, number>();
  let reduceriTopite = 0;
  for (const [nume, valoare] of reduceri) {
    if (valoare <= 0) continue;
    if (!optiuni.reduceriInPreturi) { liniiPeCote(nume, valoare, -1); continue; }
    for (const [cota, parte] of plan.peGrupe(valoare)) reduceriPeCota.set(cota, (reduceriPeCota.get(cota) ?? 0) + laBrut(parte, cota));
  }
  /* Topite: fiecare cota isi imparte reducerea pe liniile ei, proportional cu valoarea lor; ultima ia restul. */
  for (const [cota, brutCota] of reduceriPeCota) {
    const d = r2(brutCota);
    const idx = liniiMarfa.filter((i) => produse[i].tax_rate === cota);
    const valori = idx.map((i) => Number(produse[i].price_brutto) * Number(produse[i].quantity));
    const totalCota = valori.reduce((a, b) => a + b, 0);
    if (d <= 0) continue;
    if (idx.length === 0 || d > totalCota + 0.005) {
      return { fel: "refuz", motiv: "reducere", mesaj: "Reducerea e mai mare decât valoarea produselor, deci nu se poate împărți în prețurile lor." };
    }
    let ramas = d;
    idx.forEach((i, k) => {
      const parte = k === idx.length - 1 ? ramas : r2((d * valori[k]) / totalCota);
      ramas = r2(ramas - parte);
      produse[i].price_brutto = r2((valori[k] - parte) / Number(produse[i].quantity));
    });
    reduceriTopite = r2(reduceriTopite + d);
  }

  /*
   * Transportul: la o singura cota, in campul lor (`delivery_price`, brut), unde il asteapta modulele de curier si
   * facturile lor. La cote amestecate, `addOrder` n-are cum sa-i spuna cota, deci pleaca impartit, ca linii.
   */
  const transportNet = pozitiv(o.shipping_cost);
  let transport = 0;
  if (transportNet > 0) {
    if (plan.amestecate) liniiPeCote("Transport", transportNet, 1);
    else transport = r2(laBrut(transportNet, plan.peGrupe(transportNet)[0]?.[0] ?? regim.rate));
  }
  const suma = r2(produse.reduce((a, p) => a + Number(p.price_brutto) * Number(p.quantity), 0) + transport);
  const total = r2(Number(o.total) || 0);
  /* Rotunjirea pe linii poate muta cate un ban pe linie (iar la reducerile topite, cate o jumatate de ban pe bucata);
     mai mult inseamna ca sumele nu sunt ale comenzii. */
  const bucatiTopite = reduceriTopite > 0 ? liniiMarfa.reduce((a, i) => a + Number(produse[i].quantity), 0) : 0;
  const toleranta = r2(0.01 * (produse.length + 1) + 0.005 * bucatiTopite);
  if (Math.abs(suma - total) > toleranta) {
    return { fel: "refuz", motiv: "sume", mesaj: `Liniile trimise însumează ${suma.toFixed(2)}, iar comanda are totalul ${total.toFixed(2)}. Comanda nu pleacă până nu se lămurește.` };
  }
  if (nelegate.length) avertismente.push(`linii nelegate de catalogul BaseLinker: ${nelegate.join("; ")}`);

  const plata = plataPentruBL(o.payment_method);
  const firma = readBillingCompany(o.billing_company);
  const sa = (o.shipping_address && typeof o.shipping_address === "object" ? o.shipping_address : {}) as Record<string, unknown>;
  const punct = sa.delivery_type === "locker" || t(sa.locker_id) !== "";
  const strada = punct ? (t(sa.home_address) || liniaAdresei(sa as AdresaLivrare)) : liniaAdresei(sa as AdresaLivrare);
  const numeClient = t(o.customer_name) || firma?.company_name || "Client";
  const detalii = detaliileDeLaCheckout(o.notes).map((d) => `${d.eticheta}: ${d.valoare}`).join("\n");
  /*
   * ⚠ PERSONALIZARILE TEXT pleaca si ele (cele cu fisiere nu se stampileaza deloc: `baselinker_se_stampileaza`).
   * Fara ele, operatorul din BaseLinker ar fi produs si trimis produsul fara inscriptia ceruta. Stau INAINTEA
   * detaliilor de la checkout, iar daca nu incap intregi in campul lor (510), comanda NU pleaca taiata.
   */
  const personalizari = items
    .map((l) => ({ nume: t(l.name) || "Produs", randuri: randurileInstantaneului(l.customization) }))
    .filter((x) => x.randuri.length > 0)
    .map((x) => `${x.nume}: ${x.randuri.map((p) => (p.eticheta ? `${p.eticheta} = ${p.text}` : p.text)).join("; ")}`)
    .join("\n");
  if (personalizari.length > LIMITE_BASELINKER.comentariiClient) {
    return {
      fel: "refuz", motiv: "personalizare",
      mesaj: `Personalizările comenzii au ${personalizari.length} de caractere, iar câmpul de comentarii din BaseLinker primește ${LIMITE_BASELINKER.comentariiClient}. Comanda nu pleacă tăiată: preia-o în Edinio și procesează-o de aici.`,
    };
  }
  const comentarii = [personalizari, detalii].filter(Boolean).join("\n");
  const curier = t(sa.courier_label) || t(sa.courier);
  const metodaLivrare = punct ? `${curier || "Livrare"} (punct)` : sa.courier === "pickup" ? "Ridicare personală" : curier || "Livrare";
  const numarEdinio = etichetaComenzii(o.order_number, setari.businessId);

  const parametri: Record<string, unknown> = {
    order_status_id: setari.statusNouId,
    ...(setari.sursaId ? { custom_source_id: setari.sursaId } : {}),
    date_add: Math.floor(creata / 1000),
    currency: (magazin.moneda || "RON").toUpperCase().slice(0, 3),
    payment_method: plata.nume,
    payment_method_cod: plata.cod,
    paid: o.payment_status === "paid",
    user_comments: taie(comentarii, LIMITE_BASELINKER.comentariiClient),
    admin_comments: taie(reduceriTopite > 0
      ? `${numarEdinio}. Trimisă din Edinio. Reduceri incluse în prețuri: ${reduceriTopite.toFixed(2)} ${(magazin.moneda || "RON").toUpperCase()}.`
      : `${numarEdinio}. Trimisă din Edinio.`, LIMITE_BASELINKER.comentariiVanzator),
    email: taie(t(o.customer_email), 150),
    phone: taie(normalizePhone(o.customer_phone), 100),
    delivery_method: taie(metodaLivrare, LIMITE_BASELINKER.metodaLivrare),
    delivery_price: transport,
    delivery_fullname: taie(numeClient, 156),
    delivery_company: taie(firma?.company_name ?? "", 156),
    delivery_address: taie(strada, 156),
    delivery_postcode: taie(t(sa.postal_code).replace(/\s+/g, ""), 100),
    delivery_city: taie(t(sa.city), 100),
    delivery_state: taie(t(sa.county), 35),
    delivery_country_code: tara(sa.country),
    ...(punct ? {
      delivery_point_id: taie(t(sa.locker_id), 40),
      delivery_point_name: taie(t(sa.locker_name), 100),
      delivery_point_address: taie(t(sa.locker_address) || liniaAdresei(sa as AdresaLivrare), 100),
      delivery_point_postcode: taie(t(sa.locker_post_code), 100),
      delivery_point_city: taie(t(sa.locker_city) || t(sa.city), 100),
    } : {}),
    invoice_fullname: taie(numeClient, 500),
    invoice_company: taie(firma?.company_name ?? "", 500),
    invoice_nip: taie(firma?.cui ?? "", 100),
    invoice_address: taie(firma ? firma.address : strada, 500),
    invoice_postcode: taie(firma ? "" : t(sa.postal_code), 20),
    invoice_city: taie(firma ? firma.city : t(sa.city), 100),
    invoice_state: taie(firma ? firma.county : t(sa.county), 35),
    invoice_country_code: tara(sa.country),
    want_invoice: !!firma,
    extra_field_1: taie(numarEdinio, LIMITE_BASELINKER.campExtra),
    products: produse,
  };
  return { fel: "gata", parametri, avertismente, areLiniiNegative: produse.some((p) => Number(p.price_brutto) < 0) };
}

/**
 * Eticheta comenzii la ei (`extra_field_1`): numarul Edinio si marca magazinului.
 *
 * ⚠ MARCA E NECESARA: un cont BaseLinker poate primi comenzi din mai multe magazine Edinio (acelasi comerciant, un
 * singur depozit), iar numerele de comanda se pot repeta intre magazine. Fara marca, cautarea dupa un raspuns pierdut
 * ar fi putut lua comanda altui magazin drept a noastra, si comanda noastra n-ar mai fi plecat niciodata.
 */
export function etichetaComenzii(orderNumber: string | number, businessId: string): string {
  const marca = businessId.replace(/-/g, "").slice(0, 8).toLowerCase();
  return `Edinio ${numarCuDiez(orderNumber)} (${marca})`;
}

/** Comanda gasita la ei e chiar a noastra? (dupa `extra_field_1`). */
export function eComandaNoastra(extra1: unknown, orderNumber: string | number, businessId: string): boolean {
  return t(extra1) === etichetaComenzii(orderNumber, businessId);
}
