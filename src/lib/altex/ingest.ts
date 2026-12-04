import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { combinatiiActiveUnice, parseVariants } from "@/lib/storefront/variants";
import { bucatiDeIduri } from "@/lib/supabase/id-chunks";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { impingeStoculPeCeleLalteCanale } from "@/lib/marketplace/stoc-pe-canale";
import { coteleLiniilor } from "@/lib/billing/cote-pe-linii";
import { desfaIdArticolOkazii, identitateCombinatie } from "@/lib/okazii/articole";
import {
  ETICHETE_PLATA_ALTEX, adresaLivrare, adreseDiferite, baniiComenzii, dataLor, documenteSigure, firmaCumparatoare,
  liniiSigure, liniileComenzii, livrarePrinAltex, numeleClientului, plataEdinio, stareaComenzii, stareaDeAplicat,
  telefonulClientului, type BaniiAltex, type LinieAltex,
} from "./comenzi";
import type { ComandaAltex } from "./types";

/**
 * Importul unei comenzi Altex in Edinio, si aducerea ei la zi la fiecare recitire.
 *
 * ═══ IDEMPOTENTA, IN TREI STRATURI (ca la celelalte marketplace-uri) ═══
 *
 *   1. `altex_comenzi (business_id, altex_order_id)` unic: o recitire nu face al doilea rand de evidenta;
 *   2. `orders (business_id, order_number)` unic: `ALX-<id>` nu se poate scrie de doua ori;
 *   3. `orders.stoc_marketplace_la`, pus de `consuma_stoc_comanda_marketplace` in aceeasi instructiune cu scaderea.
 *
 * ⚠ LEGAREA LINIILOR, IN DOUA FELURI, AMANDOUA EXACTE: intai codul vanzatorului (`seller_product_code`, chiar codul
 * trimis de noi: uuid-ul produsului sau `<32 hex>-<16 hex>` la varianta), apoi oferta (`aditional_data.offer_id`)
 * cautata in `altex_oferte`, pentru ofertele legate de mana. O linie care nu se leaga SIGUR nu se ghiceste: ramane pe
 * comanda (ca factura sa fie intreaga), fara produs, iar comanda intra in carantina cu motivul scris.
 *
 * ⚠ O COMANDA NESCHIMBATA NU SE RESCRIE: fiecare scriere pe `orders` re-arma clopotelul (memoria
 * „scrierea pe orders rearmeaza clopotelul”). Se compara liniile si starea cu cele tinute minte.
 */

type Db = SupabaseClient<Database>;

export interface ContextIngestAltex {
  businessId: string;
  /** Cota magazinului (0 cand nu e platitor): pentru liniile fara `vat` si pentru transport. */
  cotaTva: number;
}

export type RezultatIngestAltex = "noua" | "actualizata" | "neschimbata" | "sarita" | "esuata";

export interface LinieLegataAltex {
  linie: LinieAltex;
  productId: string | null;
  variantTitle: string | null;
  motiv: string | null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LEGAREA LINIILOR
   ═══════════════════════════════════════════════════════════════════════════ */

export async function leagaLiniile(admin: Db, businessId: string, linii: LinieAltex[]): Promise<LinieLegataAltex[]> {
  /* Ofertele legate de mana (sau create de noi): oferta lor -> produsul si combinatia noastra. */
  const oferte = [...new Set(linii.map((l) => l.offerId).filter((x): x is number => Number.isSafeInteger(x)))];
  /* Codurile intra intr-un filtru scris de mana (`or`): numai forma unui cod de articol, nimic care sa-l rupa. */
  const coduri = [...new Set(linii.map((l) => l.cod).filter((c): c is string => typeof c === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(c)))];
  const dinOferte = new Map<string, { product_id: string | null; combinatie: string }>();
  if (oferte.length || coduri.length) {
    let q = admin.from("altex_oferte").select("product_id, combinatie, cod_vanzator, altex_offer_id").eq("business_id", businessId);
    q = oferte.length && coduri.length
      ? q.or(`altex_offer_id.in.(${oferte.join(",")}),cod_vanzator.in.(${coduri.map((c) => `"${c.replace(/"/g, "")}"`).join(",")})`)
      : oferte.length ? q.in("altex_offer_id", oferte) : q.in("cod_vanzator", coduri);
    const { data, error } = await q;
    if (error) throw error;
    for (const o of (data ?? []) as { product_id: string | null; combinatie: string; cod_vanzator: string; altex_offer_id: number | null }[]) {
      if (o.altex_offer_id != null) dinOferte.set(`o:${o.altex_offer_id}`, o);
      dinOferte.set(`c:${o.cod_vanzator}`, o);
    }
  }

  const desfacute = linii.map((l) => desfaIdArticolOkazii(l.cod));
  const iduri = new Set<string>();
  for (const d of desfacute) if (d) iduri.add(d.productId);
  for (const o of dinOferte.values()) if (o.product_id) iduri.add(o.product_id);
  const produse = new Map<string, { id: string; page_sections: unknown }>();
  for (const bucata of bucatiDeIduri([...iduri])) {
    const { data, error } = await admin.from("products").select("id, page_sections").eq("business_id", businessId).in("id", bucata);
    if (error) throw error;
    for (const p of (data ?? []) as { id: string; page_sections: unknown }[]) produse.set(p.id, p);
  }

  return linii.map((linie, i) => {
    const d = desfacute[i];
    if (d) {
      const p = produse.get(d.productId);
      if (!p) return { linie, productId: null, variantTitle: null, motiv: "produsul nu mai există în catalog" };
      if (!d.identitate) return { linie, productId: p.id, variantTitle: null, motiv: null };
      const variante = parseVariants(p.page_sections);
      const combo = (variante?.combinations ?? combinatiiActiveUnice(variante)).find((c) => identitateCombinatie(c) === d.identitate);
      if (!combo) return { linie, productId: null, variantTitle: null, motiv: "varianta vândută nu mai există (a fost ștearsă)" };
      return { linie, productId: p.id, variantTitle: combo.title, motiv: null };
    }
    /* Codul nu e de-al nostru: oferta legata de mana spune produsul. */
    const o = (linie.offerId != null ? dinOferte.get(`o:${linie.offerId}`) : undefined) ?? dinOferte.get(`c:${linie.cod}`);
    if (o?.product_id && produse.has(o.product_id)) {
      return { linie, productId: o.product_id, variantTitle: o.combinatie || null, motiv: null };
    }
    return { linie, productId: null, variantTitle: null, motiv: `codul „${linie.cod || "lipsă"}” nu e o ofertă Edinio` };
  });
}

/** Liniile active, in forma `orders.items`. */
export function itemsDinLinii(legate: LinieLegataAltex[], cotaMagazin: number): Record<string, unknown>[] {
  return legate.filter((l) => l.linie.activa).map((l) => {
    const cota = l.linie.cotaTva != null && l.linie.cotaTva >= 0 ? l.linie.cotaTva : cotaMagazin;
    return {
      product_id: l.productId,
      name: l.linie.titlu,
      price: l.linie.pret,
      quantity: l.linie.cantitate,
      ...(cota > 0 ? { vat_rate: cota } : {}),
      ...(l.variantTitle ? { variant_title: l.variantTitle } : {}),
      ...(l.linie.voucher > 0 ? { discount: l.linie.voucher } : {}),
      altex_line_id: l.linie.id,
    };
  });
}

/** Cantitatile pe produs si pe varianta, din liniile ACTIVE si legate. */
export function cantitatiDeStoc(legate: LinieLegataAltex[]): {
  produse: { product_id: string; quantity: number }[];
  variante: { product_id: string; variant_title: string; quantity: number }[];
} {
  const peProdus = new Map<string, number>();
  const peVarianta = new Map<string, { product_id: string; variant_title: string; quantity: number }>();
  for (const l of legate) {
    if (!l.linie.activa || !l.productId) continue;
    peProdus.set(l.productId, (peProdus.get(l.productId) ?? 0) + l.linie.cantitate);
    if (l.variantTitle) {
      const k = `${l.productId}::${l.variantTitle}`;
      const e = peVarianta.get(k);
      if (e) e.quantity += l.linie.cantitate;
      else peVarianta.set(k, { product_id: l.productId, variant_title: l.variantTitle, quantity: l.linie.cantitate });
    }
  }
  return {
    produse: [...peProdus.entries()].map(([product_id, quantity]) => ({ product_id, quantity })),
    variante: [...peVarianta.values()],
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   NOTELE SI SURSA
   ═══════════════════════════════════════════════════════════════════════════ */

export function noteInterne(c: ComandaAltex, legate: LinieLegataAltex[], b: BaniiAltex): string {
  const randuri = [`Comandă Altex ${c.order_id}${c.order_code ? ` (${c.order_code})` : ""}.`];
  const mod = Number(c.payment_mode);
  const p = plataEdinio(c);
  randuri.push(`Plată: ${ETICHETE_PLATA_ALTEX[mod] ?? "nespecificată"}.`);
  if (!p.cunoscuta) randuri.push(`⚠ Metodă de plată necunoscută (${String(c.payment_mode ?? "lipsă")}). Verifică în contul Altex dacă banii au fost încasați.`);
  if (p.transfer) randuri.push("⚠ Plata e prin transfer bancar. Verifică încasarea în contul Altex și marchează comanda ca plătită înainte de expediere.");
  if (livrarePrinAltex(c)) {
    randuri.push(`Livrare prin curierul Altex: AWB-ul se generează din panoul „Altex” al comenzii, iar transportul (${b.totalClient > 0 ? `${(Number(c.shipping_tax) || 0).toFixed(2)} lei` : "dacă există"}) îl facturează Altex, deci nu intră pe factura ta.`);
  } else {
    randuri.push("Livrare cu curierul tău: AWB-ul emis aici pleacă automat la Altex.");
  }
  if (b.cardCadou > 0) randuri.push(`Card cadou Altex: ${b.cardCadou.toFixed(2)} lei plătiți deja; la ramburs se cere numai diferența.`);
  if (b.reducere > 0) randuri.push(`Vouchere pe linii: ${b.reducere.toFixed(2)} lei. Verifică în contul Altex cine suportă reducerea înainte de factură.`);
  if (adreseDiferite(c)) {
    randuri.push(`⚠ Adresa de livrare diferă de cea a clientului: livrare la „${[c.delivery_address, c.delivery_city].filter(Boolean).join(", ")}”, client la „${[c.shipping_address, c.shipping_city].filter(Boolean).join(", ")}”.`);
  }
  randuri.push("Acceptarea, „Gata de expediere” și anularea se fac din panoul „Altex” al comenzii. Factura emisă aici pleacă automat la Altex.");
  const nelegate = legate.filter((l) => !l.productId && l.linie.activa);
  if (nelegate.length > 0) {
    randuri.push(`⚠ Linii fără corespondent în catalog (stocul lor NU s-a scăzut): ${nelegate.map((l) => `${l.linie.titlu} (${l.motiv})`).join("; ")}.`);
  }
  if (b.deosebire > 0.02) {
    randuri.push(`⚠ Totalul Altex (${b.totalLor.toFixed(2)}) diferă de suma liniilor active cu ${b.deosebire.toFixed(2)}. Verifică comanda în contul Altex înainte de factură.`);
  }
  return randuri.join("\n");
}

function sursaComenzii(c: ComandaAltex, b: BaniiAltex, cote: ReturnType<typeof coteleLiniilor>): Record<string, unknown> {
  const p = plataEdinio(c);
  return {
    marketplace: "altex",
    altex_order_id: c.order_id,
    altex_order_code: c.order_code ?? null,
    altex_plata: Number(c.payment_mode) || null,
    altex_livrare: Number(c.delivery_mode) || null,
    ...(p.transfer ? { altex_transfer: true } : {}),
    /* ⚠ CINE INCASEAZA, hotarat aici si scris pe comanda; `rambursDeIncasat` il citeste. */
    incaseaza_marketplace: p.nimicLaUsa,
    /* ⚠ Curierul Altex opreste AWB-ul propriu (`livrareaEDusaDeMarketplace`). */
    livrare_marketplace: livrarePrinAltex(c),
    ...(b.cardCadou > 0 ? { deja_achitat: b.cardCadou } : {}),
    currency: "RON",
    ...(cote.uniforma ? {} : { vat_mixt: cote.cote }),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   IMPORTUL
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * JSON cu cheile ordonate, la orice adancime. ⚠ `jsonb` isi rearanjeaza cheile (dupa lungime, apoi alfabetic), deci
 * ce vine din baza nu se poate compara cu `JSON.stringify` simplu: ar fi parut mereu „schimbat”.
 */
export function canonic(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonic).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonic((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export async function ingereazaComandaAltex(admin: Db, ctx: ContextIngestAltex, c: ComandaAltex): Promise<RezultatIngestAltex> {
  const id = Number(c?.order_id);
  if (!Number.isSafeInteger(id) || id <= 0) return "sarita";
  const numar = `ALX-${id}`;
  const acum = new Date().toISOString();

  const { data: ex, error: eEx } = await admin.from("altex_comenzi")
    .select("id, order_id, stare, status_la_ei, linii")
    .eq("business_id", ctx.businessId).eq("altex_order_id", id).maybeSingle();
  if (eEx) {
    await logError({ action: "altex/comenzi", message: `evidenta comenzii nu s-a putut citi: ${eEx.message}`, businessId: ctx.businessId, severity: "warning" });
    return "esuata";
  }
  const existent = ex as { id: string; order_id: string | null; stare: string; status_la_ei: number | null; linii: unknown } | null;

  const linii = liniiSigure(c);
  const evidenta = {
    cod_comanda: c.order_code ?? null,
    status_la_ei: Number(c.status) || null,
    mod_plata: Number(c.payment_mode) || null,
    mod_livrare: Number(c.delivery_mode) || null,
    linii: linii as never,
    facturi: documenteSigure(c.invoices) as never,
    awburi: documenteSigure(c.awbs) as never,
    data_comenzii: dataLor(c.order_date),
    ultima_citire: acum,
  };

  /* ⚠ Neschimbata (aceleasi linii, aceeasi stare) si deja dusa la capat: numai clipa citirii. */
  if (existent?.order_id && existent.stare === "importata" && existent.status_la_ei === evidenta.status_la_ei
    && canonic(existent.linii) === canonic(linii)) {
    await admin.from("altex_comenzi").update({ ultima_citire: acum, facturi: evidenta.facturi, awburi: evidenta.awburi }).eq("id", existent.id);
    return "neschimbata";
  }

  let legate: LinieLegataAltex[];
  try {
    legate = await leagaLiniile(admin, ctx.businessId, liniileComenzii(c));
  } catch (e) {
    await logError({ action: "altex/comenzi", message: `liniile nu s-au putut lega: ${e instanceof Error ? e.message : String(e)}`, businessId: ctx.businessId, severity: "warning" });
    return "esuata";
  }

  const pe = plataEdinio(c);
  const b = baniiComenzii(c, ctx.cotaTva);
  const items = itemsDinLinii(legate, ctx.cotaTva);
  const cote = coteleLiniilor(items);
  const stare = stareaComenzii(c.status);
  const nelegate = legate.filter((l) => !l.productId && l.linie.activa);
  const motivCarantina = nelegate.length ? `${nelegate.length} ${nelegate.length === 1 ? "linie nelegată" : "linii nelegate"} de catalog` : null;
  const note = noteInterne(c, legate, b);

  /* ── Comanda pe care o stim ─────────────────────────────────────────────── */
  if (existent?.order_id) {
    const orderId = existent.order_id;
    const { data: curenta, error: eCur } = await admin.from("orders").select("status").eq("id", orderId).eq("business_id", ctx.businessId).maybeSingle();
    if (eCur) return "esuata";
    if (!curenta) {
      /* Comanda stearsa din Edinio: evidenta ramane, dar nu se mai reface (comerciantul a hotarat). */
      await admin.from("altex_comenzi").update({ ...evidenta, actualizat_la: acum }).eq("id", existent.id);
      return "neschimbata";
    }

    /*
     * ⚠ SE RESCRIE si cand liniile sunt aceleasi dar comanda e in carantina: o linie nelegata la import (varianta
     * stearsa intre timp, refacuta apoi) se leaga acum, iar comanda si stocul trebuie sa afle.
     */
    const deRescris = canonic(existent.linii) !== canonic(linii) || existent.stare !== "importata";
    if (deRescris) {
      /* ⚠ Banii se aduc la zi din liniile active (o linie anulata la ei iese si de pe factura). */
      const { error: eUpd } = await admin.from("orders").update({
        items: items as never,
        subtotal: b.subtotal,
        shipping_cost: b.transport,
        cod_fee_amount: b.taxaRamburs,
        discount_amount: b.reducere,
        total: b.total,
        vat_amount: b.tva,
        internal_notes: note,
        updated_at: acum,
      }).eq("id", orderId).eq("business_id", ctx.businessId);
      if (eUpd) {
        await logError({ action: "altex/comenzi", message: `comanda nu s-a putut aduce la zi: ${eUpd.message}`, details: { altexId: id }, businessId: ctx.businessId, severity: "critical" });
        return "esuata";
      }
    }

    const deAplicat = stareaDeAplicat((curenta as { status: string }).status, stare);
    if (stare !== "cancelled") {
      const consum = await consumaStocul(admin, ctx.businessId, orderId, legate);
      if (consum === "esuat") return "esuata";
      if (deRescris) await ajusteazaStocul(admin, ctx.businessId, orderId, legate);
    }
    if (deAplicat) {
      const tr = await tranzitieComandaMarketplace(admin, {
        orderId, businessId: ctx.businessId, status: deAplicat, sursa: "altex",
        /* ⚠ Returul nu pune marfa inapoi pe raft: o verifica omul (ca la eMAG). Anularea o pune. */
        elibereazaStoc: deAplicat !== "refunded",
      });
      if (tr === "reincearca") return "esuata";
    }

    await admin.from("altex_comenzi").update({
      ...evidenta,
      stare: motivCarantina ? "carantina" : "importata",
      motiv: motivCarantina, raw: null, ingest_eroare: null, actualizat_la: acum,
    }).eq("id", existent.id);

    if (deAplicat) await poateFactura(admin, ctx.businessId, orderId, deAplicat);
    return "actualizata";
  }

  /* ── Comanda noua ───────────────────────────────────────────────────────── */
  let randId = existent?.id ?? null;
  if (!randId) {
    const { data: creat, error: eNou } = await admin.from("altex_comenzi").insert({
      business_id: ctx.businessId, altex_order_id: id, stare: "carantina", ...evidenta,
    }).select("id").maybeSingle();
    if (eNou) {
      /* `23505`: alta trecere a scris-o in clipa asta. Se reia la trecerea urmatoare, pe ramura „o stim”. */
      if (eNou.code === "23505") return "esuata";
      await logError({ action: "altex/comenzi", message: `evidenta comenzii nu s-a putut scrie: ${eNou.message}`, businessId: ctx.businessId, severity: "critical" });
      return "esuata";
    }
    randId = (creat as { id: string } | null)?.id ?? null;
    if (!randId) return "esuata";
  }

  const { data: comandaNoua, error: eComanda } = await admin.from("orders").insert({
    business_id: ctx.businessId,
    order_number: numar,
    customer_name: numeleClientului(c),
    customer_phone: telefonulClientului(c),
    /* Altex nu da adresa de e-mail a clientului. */
    customer_email: null,
    shipping_address: adresaLivrare(c) as never,
    items: items as never,
    subtotal: b.subtotal,
    shipping_cost: b.transport,
    cod_fee_amount: b.taxaRamburs,
    discount_amount: b.reducere,
    total: b.total,
    vat_amount: b.tva,
    vat_rate: cote.cotaDominanta ?? ctx.cotaTva,
    /* ⚠ Sumele sunt BRUTE (cu TVA): altfel facturarea le-ar citi nete pe un magazin fara TVA inclus. */
    prices_include_vat: true,
    status: stare,
    payment_method: pe.payment_method,
    payment_status: pe.payment_status,
    internal_notes: note,
    billing_company: firmaCumparatoare(c) as never,
    order_source: sursaComenzii(c, b, cote) as never,
    ...(dataLor(c.order_date) ? { created_at: dataLor(c.order_date)! } : {}),
  } as never).select("id").maybeSingle();

  let orderId: string;
  if (eComanda || !comandaNoua) {
    const { data: gasita } = await admin.from("orders").select("id").eq("business_id", ctx.businessId).eq("order_number", numar).maybeSingle();
    if (!gasita) {
      const cod = eComanda?.code ?? null;
      /* ⚠ Un refuz de DATE (constrangere) se PARCHEAZA cu ce a venit (`raw`), ca fereastra sa nu inghete. */
      const permanent = cod === "23502" || cod === "23514" || cod === "22001" || cod === "22P02";
      await admin.from("altex_comenzi").update({
        stare: permanent ? "parcata" : "carantina",
        ingest_eroare: `${cod ?? "?"}: ${eComanda?.message ?? "comanda nu s-a putut scrie"}`.slice(0, 500),
        raw: permanent ? (c as never) : null,
        actualizat_la: acum,
      }).eq("id", randId);
      await logError({ action: "altex/comenzi", message: `comanda nu s-a putut scrie: ${eComanda?.message ?? "?"}`, details: { altexId: id, cod, permanent }, businessId: ctx.businessId, severity: "critical" });
      return permanent ? "sarita" : "esuata";
    }
    orderId = (gasita as { id: string }).id;
  } else {
    orderId = (comandaNoua as { id: string }).id;
  }

  /* ⚠ Evidenta se leaga INAINTE de stoc: o pana intre cele doua ar lasa o comanda fara urma in evidenta. */
  await admin.from("altex_comenzi").update({
    order_id: orderId, stare: motivCarantina ? "carantina" : "importata", motiv: motivCarantina,
    raw: null, ingest_eroare: null, actualizat_la: acum,
  }).eq("id", randId);

  if (nelegate.length > 0) {
    await logError({
      action: "altex/comenzi",
      message: `comanda ${numar}: ${nelegate.length} linii nu s-au legat de catalog, deci stocul lor NU scade`,
      details: { altexId: id, linii: nelegate.map((l) => ({ cod: l.linie.cod, motiv: l.motiv })) },
      businessId: ctx.businessId, severity: "warning",
    });
  }

  /* ⚠ O comanda care intra DEJA anulata nu consuma stoc: n-ar mai avea cine sa-l elibereze. */
  if (stare !== "cancelled") {
    const consum = await consumaStocul(admin, ctx.businessId, orderId, legate);
    if (consum === "esuat") return "esuata";
  }
  await poateFactura(admin, ctx.businessId, orderId, stare);
  return "noua";
}

/* ═══════════════════════════════════════════════════════════════════════════
   STOCUL
   ═══════════════════════════════════════════════════════════════════════════ */

async function consumaStocul(admin: Db, businessId: string, orderId: string, legate: LinieLegataAltex[]): Promise<"ok" | "esuat"> {
  const { produse, variante } = cantitatiDeStoc(legate);
  const { data, error } = await admin.rpc("consuma_stoc_comanda_marketplace", {
    p_order_id: orderId, p_business_id: businessId, p_produse: produse as never, p_variante: variante as never,
  });
  const r = data as { gasit?: boolean; deja?: boolean; lipsa?: unknown[] } | null;
  if (error || r?.gasit !== true) {
    await logError({ action: "altex/stoc", message: error?.message ?? "consumul de stoc n-a raspuns valid", details: { orderId, raspuns: r }, businessId, severity: "critical" });
    return "esuat";
  }
  if (!r.deja && Array.isArray(r.lipsa) && r.lipsa.length > 0) {
    await logError({ action: "altex/stoc", message: "comanda Altex a cerut mai mult stoc decat exista; s-a scazut cat s-a putut", details: { orderId, lipsa: r.lipsa }, businessId, severity: "warning" });
    await admin.from("altex_comenzi").update({ motiv: "stoc insuficient la import" }).eq("order_id", orderId).eq("business_id", businessId);
  }
  /* ⚠ Celelalte canale afla. Altex insusi primeste stocul nou prin declansatorul produsului (coada „stoc”). */
  if (!r.deja) await impingeStoculPeCeleLalteCanale(businessId, produse.map((p) => p.product_id), "altex");
  return "ok";
}

/** Linii anulate sau schimbate la ei: stocul consumat se aduce la cele active. */
async function ajusteazaStocul(admin: Db, businessId: string, orderId: string, legate: LinieLegataAltex[]): Promise<void> {
  const { produse, variante } = cantitatiDeStoc(legate);
  const { data, error } = await admin.rpc("ajusteaza_stoc_comanda_marketplace", {
    p_order_id: orderId, p_business_id: businessId, p_produse: produse as never, p_variante: variante as never,
  });
  const r = data as { gasit?: boolean; schimbat?: boolean; lipsa?: unknown[] } | null;
  if (error || r?.gasit !== true) {
    await logError({ action: "altex/stoc", message: `ajustarea stocului n-a raspuns valid: ${error?.message ?? "raspuns gol"}`, details: { orderId }, businessId, severity: "critical" });
    return;
  }
  if (r.schimbat) {
    await logError({ action: "altex/stoc", message: "Altex a modificat liniile comenzii; stocul a fost adus la zi", details: { orderId, lipsa: r.lipsa ?? [] }, businessId, severity: "info" });
    await impingeStoculPeCeleLalteCanale(businessId, produse.map((p) => p.product_id), "altex");
  }
}

/** Facturarea automata, daca magazinul a pornit-o pentru Altex. Nereusita nu darama importul. */
async function poateFactura(admin: Db, businessId: string, orderId: string, status: string): Promise<void> {
  try {
    const { data, error } = await admin.from("orders").select("payment_status").eq("id", orderId).maybeSingle();
    if (error) throw error;
    const { maybeAutoInvoice } = await import("@/lib/actions/invoice-auto.actions");
    await maybeAutoInvoice(businessId, orderId, status, (data as { payment_status?: string } | null)?.payment_status ?? "", admin as never);
  } catch (e) {
    void logError({ action: "altex/comenzi", message: e instanceof Error ? e.message : "facturarea automata n-a putut fi chemata", details: { orderId, status }, businessId, severity: "warning" });
  }
}
