import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { combinatiiActiveUnice, parseVariants } from "@/lib/storefront/variants";
import { bucatiDeIduri } from "@/lib/supabase/id-chunks";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { impingeStoculPeCeleLalteCanale } from "@/lib/marketplace/stoc-pe-canale";
import { coteleLiniilor } from "@/lib/billing/cote-pe-linii";
import { desfaIdArticolOkazii, identitateCombinatie } from "./articole";
import {
  ETICHETE_PLATA, adresaLivrare, baniiComenzii, firmaCumparatoare, liniileComenzii, livrarePrinOkazii,
  monedaComenzii, numeleClientului, plataComenzii, plataEdinio, rezumatSigur, stareaComenzii, stareaDeAplicat,
  type LinieOkazii,
} from "./comenzi";
import type { OkaziiComanda } from "./types";

/**
 * Importul unei comenzi Okazii in Edinio, si aducerea ei la zi la fiecare recitire.
 *
 * ═══ IDEMPOTENTA, IN TREI STRATURI (ca la celelalte marketplace-uri) ═══
 *
 *   1. `okazii_comenzi (business_id, okazii_order_id)` unic: o recitire nu face al doilea rand de evidenta;
 *   2. `orders (business_id, order_number)` unic: `OKZ-<id>` nu se poate scrie de doua ori;
 *   3. `orders.stoc_marketplace_la`, pus de `consuma_stoc_comanda_marketplace` IN ACEEASI instructiune cu scaderea:
 *      stocul nu scade de doua ori, oricate treceri ar vedea comanda.
 *
 * ⚠ PAGUBA DE TEMUT nu e comanda dubla, ci comanda UNICA cu stocul scazut de doua ori, sau o linie legata de alt
 * produs decat cel vandut. De aceea o linie care nu se poate lega SIGUR nu se ghiceste: ramane pe comanda (ca
 * factura sa fie intreaga), fara produs, si comanda intra in carantina cu motivul scris.
 */

type Db = SupabaseClient<Database>;

export interface ContextIngestOkazii {
  businessId: string;
  /** Cota de TVA a magazinului (0 cand nu e platitor). Okazii nu o trimite pe linie. */
  cotaTva: number;
}

export type RezultatIngestOkazii = "noua" | "actualizata" | "neschimbata" | "sarita" | "esuata";

export interface LinieLegata {
  linie: LinieOkazii;
  productId: string | null;
  variantTitle: string | null;
  motiv: string | null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LEGAREA LINIILOR DE PRODUSE
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Leaga liniile de produsele (si variantele) magazinului, dupa `<UNIQUEID>`-ul trimis de noi.
 *
 * ⚠ PRODUSUL SE CAUTA NUMAI IN MAGAZINUL ASTA: un uuid venit de afara nu are voie sa scada stocul altui magazin.
 * ⚠ VARIANTA SE CAUTA PRINTRE TOATE COMBINATIILE produsului, nu doar cele active: o varianta oprita dupa vanzare
 * tot a fost vanduta.
 */
export async function leagaLiniile(admin: Db, businessId: string, linii: LinieOkazii[]): Promise<LinieLegata[]> {
  const desfacute = linii.map((l) => desfaIdArticolOkazii(l.idArticol));
  const iduri = [...new Set(desfacute.map((d) => d?.productId).filter((x): x is string => !!x))];
  const produse = new Map<string, { id: string; page_sections: unknown }>();
  for (const bucata of bucatiDeIduri(iduri)) {
    const { data, error } = await admin.from("products").select("id, page_sections")
      .eq("business_id", businessId).in("id", bucata);
    if (error) throw error;
    for (const p of (data ?? []) as { id: string; page_sections: unknown }[]) produse.set(p.id, p);
  }

  return linii.map((linie, i) => {
    const d = desfacute[i];
    if (!d) return { linie, productId: null, variantTitle: null, motiv: `codul „${linie.idArticol || "lipsă"}” nu vine din feedul Edinio` };
    const p = produse.get(d.productId);
    if (!p) return { linie, productId: null, variantTitle: null, motiv: "produsul nu mai există în catalog" };
    if (!d.identitate) return { linie, productId: p.id, variantTitle: null, motiv: null };
    const variante = parseVariants(p.page_sections);
    const combo = (variante?.combinations ?? combinatiiActiveUnice(variante))
      .find((c) => identitateCombinatie(c) === d.identitate);
    if (!combo) return { linie, productId: null, variantTitle: null, motiv: "varianta vândută nu mai există (a fost redenumită sau ștearsă)" };
    return { linie, productId: p.id, variantTitle: combo.title, motiv: null };
  });
}

/** Liniile active, in forma `orders.items`. */
export function itemsDinLinii(legate: LinieLegata[], cotaTva: number): Record<string, unknown>[] {
  return legate.filter((l) => !l.linie.anulata).map((l) => ({
    product_id: l.productId,
    name: l.linie.titlu,
    price: l.linie.pret,
    quantity: l.linie.cantitate,
    ...(cotaTva > 0 ? { vat_rate: cotaTva } : {}),
    ...(l.variantTitle ? { variant_title: l.variantTitle } : {}),
    okazii_bid: l.linie.bidId,
  }));
}

/** Cantitatile pe produs si pe varianta, din liniile ACTIVE si legate. */
export function cantitatiDeStoc(legate: LinieLegata[]): {
  produse: { product_id: string; quantity: number }[];
  variante: { product_id: string; variant_title: string; quantity: number }[];
} {
  const peProdus = new Map<string, number>();
  const peVarianta = new Map<string, { product_id: string; variant_title: string; quantity: number }>();
  for (const l of legate) {
    if (l.linie.anulata || !l.productId) continue;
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

function noteInterne(c: OkaziiComanda, legate: LinieLegata[], plata: string, amestecata: boolean, deosebire: number, monedaRea: boolean): string {
  const randuri = [`Comandă Okazii ${c.id}.`];
  randuri.push(`Plată: ${ETICHETE_PLATA[plata] ?? (plata || "nespecificată")}.`);
  if (amestecata) randuri.push("⚠ Liniile comenzii au metode de plată diferite. Verifică în contul Okazii ce se încasează și cum.");
  if (livrarePrinOkazii(c)) {
    randuri.push("Livrare prin Okazii: AWB-ul se generează din panoul Okazii al comenzii (prin contractul lor), nu cu curierul tău.");
  }
  if (plata === "avans") {
    randuri.push("⚠ Plata e în avans, prin transfer bancar direct la tine. Verifică încasarea și marchează comanda ca plătită înainte de expediere.");
  }
  if (plata === "predare_personala") randuri.push("Predare personală: nu se expediază prin curier.");
  if (!plataEdinio(plata).cunoscuta) {
    randuri.push(`⚠ Metodă de plată necunoscută („${plata || "lipsă"}”). Verifică în contul Okazii dacă banii au fost încasați.`);
  }
  const locker = (c.deliveryAddress?.lockerid ?? "").toString().trim();
  if (locker) randuri.push(`Livrare la locker (${locker}).`);
  randuri.push("Confirmarea și anularea comenzii se fac în contul Okazii; Edinio citește starea de acolo. AWB-ul și factura emise aici pleacă automat la Okazii.");
  const nelegate = legate.filter((l) => !l.productId && !l.linie.anulata);
  if (nelegate.length > 0) {
    randuri.push(`⚠ Linii fără corespondent în catalog (stocul lor NU s-a scăzut): ${nelegate.map((l) => `${l.linie.titlu} (${l.motiv})`).join("; ")}.`);
  }
  if (monedaRea) randuri.push("⚠ Moneda comenzii nu s-a putut citi sigur. Verifică suma înainte de AWB cu ramburs și de factură.");
  if (deosebire > 0.02) {
    randuri.push(`⚠ Totalul Okazii diferă de suma liniilor active cu ${deosebire.toFixed(2)}. Verifică comanda în contul Okazii înainte de factură.`);
  }
  return randuri.join("\n");
}

function sursaComenzii(c: OkaziiComanda, plata: string, moneda: { moneda: string; necitita: boolean }, cote: ReturnType<typeof coteleLiniilor>): Record<string, unknown> {
  const p = plataEdinio(plata);
  return {
    marketplace: "okazii",
    okazii_order_id: c.id,
    okazii_plata: plata || null,
    /* ⚠ CINE INCASEAZA, hotarat aici si scris pe comanda; `rambursDeIncasat` il citeste. Vezi `plataEdinio`. */
    incaseaza_marketplace: p.nimicLaUsa,
    /* ⚠ Livrarea prin Okazii opreste AWB-ul propriu (`livrareaEDusaDeMarketplace`). */
    livrare_marketplace: livrarePrinOkazii(c),
    currency: moneda.moneda,
    ...(moneda.necitita ? { moneda_necitita: true } : {}),
    ...(cote.uniforma ? {} : { vat_mixt: cote.cote }),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   IMPORTUL
   ═══════════════════════════════════════════════════════════════════════════ */

export async function ingereazaComandaOkazii(admin: Db, ctx: ContextIngestOkazii, c: OkaziiComanda): Promise<RezultatIngestOkazii> {
  const id = Number(c?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return "sarita";
  const numar = `OKZ-${id}`;
  const acum = new Date().toISOString();

  const { data: ex, error: eEx } = await admin.from("okazii_comenzi")
    .select("id, order_id, stare, actualizat_la_ei")
    .eq("business_id", ctx.businessId).eq("okazii_order_id", id).maybeSingle();
  if (eEx) {
    await logError({ action: "okazii/comenzi", message: `evidenta comenzii nu s-a putut citi: ${eEx.message}`, businessId: ctx.businessId, severity: "warning" });
    return "esuata";
  }
  const existent = ex as { id: string; order_id: string | null; stare: string; actualizat_la_ei: string | null } | null;

  /* ⚠ Neschimbata la ei si deja dusa la capat la noi: nimic de facut. O comanda in carantina se reia mereu. */
  const venitLa = Date.parse(c.updatedAt ?? "");
  const scrisLa = Date.parse(existent?.actualizat_la_ei ?? "");
  if (existent?.order_id && existent.stare === "importata" && Number.isFinite(venitLa) && Number.isFinite(scrisLa) && venitLa <= scrisLa) {
    return "neschimbata";
  }

  let legate: LinieLegata[];
  try {
    legate = await leagaLiniile(admin, ctx.businessId, liniileComenzii(c));
  } catch (e) {
    await logError({ action: "okazii/comenzi", message: `liniile nu s-au putut lega: ${e instanceof Error ? e.message : String(e)}`, businessId: ctx.businessId, severity: "warning" });
    return "esuata";
  }

  const { metoda: plata, amestecata } = plataComenzii(c);
  const pe = plataEdinio(plata);
  const moneda = monedaComenzii(c);
  const bani = baniiComenzii(c, ctx.cotaTva);
  const items = itemsDinLinii(legate, ctx.cotaTva);
  const cote = coteleLiniilor(items);
  const stare = stareaComenzii(c);
  const nelegate = legate.filter((l) => !l.productId && !l.linie.anulata);
  const motivCarantina = [
    nelegate.length ? `${nelegate.length} ${nelegate.length === 1 ? "linie nelegată" : "linii nelegate"} de catalog` : null,
    moneda.necitita ? "monedă necitită" : null,
  ].filter(Boolean).join("; ") || null;
  const note = noteInterne(c, legate, plata, amestecata, bani.deosebire, moneda.necitita);

  /* ── Comanda pe care o stim ─────────────────────────────────────────────── */
  if (existent?.order_id) {
    const orderId = existent.order_id;
    const { data: curenta, error: eCur } = await admin.from("orders").select("status").eq("id", orderId).eq("business_id", ctx.businessId).maybeSingle();
    if (eCur) return "esuata";
    if (!curenta) {
      /* Comanda stearsa din Edinio: evidenta ramane, dar nu se mai reface (comerciantul a hotarat). */
      await admin.from("okazii_comenzi").update({ actualizat_la_ei: c.updatedAt ?? null, rezumat: rezumatSigur(c) as never, actualizat_la: acum }).eq("id", existent.id);
      return "neschimbata";
    }

    /* ⚠ Banii se aduc la zi din liniile active (o linie anulata la ei iese si de pe factura). */
    const { error: eUpd } = await admin.from("orders").update({
      items: items as never,
      subtotal: bani.subtotal,
      shipping_cost: bani.transport,
      discount_amount: bani.reducere,
      total: bani.total,
      vat_amount: bani.tva,
      internal_notes: note,
      updated_at: acum,
    }).eq("id", orderId).eq("business_id", ctx.businessId);
    if (eUpd) {
      await logError({ action: "okazii/comenzi", message: `comanda nu s-a putut aduce la zi: ${eUpd.message}`, details: { okaziiId: id }, businessId: ctx.businessId, severity: "critical" });
      return "esuata";
    }

    const deAplicat = stareaDeAplicat((curenta as { status: string }).status, stare);
    if (stare !== "cancelled") {
      const consum = await consumaStocul(admin, ctx.businessId, orderId, legate);
      if (consum === "esuat") return "esuata";
      await ajusteazaStocul(admin, ctx.businessId, orderId, legate);
    }
    if (deAplicat) {
      const t = await tranzitieComandaMarketplace(admin, {
        orderId, businessId: ctx.businessId, status: deAplicat, sursa: "okazii",
        /* ⚠ Returul nu pune marfa inapoi pe raft: o verifica omul (ca la eMAG). Anularea o pune. */
        elibereazaStoc: deAplicat !== "refunded",
      });
      if (t === "reincearca") return "esuata";
    }

    await admin.from("okazii_comenzi").update({
      rezumat: rezumatSigur(c) as never,
      actualizat_la_ei: c.updatedAt ?? null,
      gdl: livrarePrinOkazii(c),
      stare: motivCarantina ? "carantina" : "importata",
      motiv: motivCarantina,
      raw: null,
      ingest_eroare: null,
      actualizat_la: acum,
    }).eq("id", existent.id);

    if (deAplicat) await poateFactura(admin, ctx.businessId, orderId, deAplicat);
    return "actualizata";
  }

  /* ── Comanda noua ───────────────────────────────────────────────────────── */
  let randId = existent?.id ?? null;
  if (!randId) {
    const { data: creat, error: eNou } = await admin.from("okazii_comenzi").insert({
      business_id: ctx.businessId, okazii_order_id: id, stare: "carantina", rezumat: rezumatSigur(c) as never,
      actualizat_la_ei: c.updatedAt ?? null, gdl: livrarePrinOkazii(c),
    }).select("id").maybeSingle();
    if (eNou) {
      /* `23505`: alta trecere a scris-o in clipa asta. Se reia la trecerea urmatoare, pe ramura „o stim”. */
      if (eNou.code === "23505") return "esuata";
      await logError({ action: "okazii/comenzi", message: `evidenta comenzii nu s-a putut scrie: ${eNou.message}`, businessId: ctx.businessId, severity: "critical" });
      return "esuata";
    }
    randId = (creat as { id: string } | null)?.id ?? null;
    if (!randId) return "esuata";
  }

  const { data: comandaNoua, error: eComanda } = await admin.from("orders").insert({
    business_id: ctx.businessId,
    order_number: numar,
    customer_name: numeleClientului(c),
    customer_phone: (c.buyerContact?.phone ?? "").toString().trim(),
    customer_email: (c.buyerContact?.email ?? "").toString().trim() || null,
    shipping_address: adresaLivrare(c) as never,
    items: items as never,
    subtotal: bani.subtotal,
    shipping_cost: bani.transport,
    discount_amount: bani.reducere,
    total: bani.total,
    vat_amount: bani.tva,
    vat_rate: cote.cotaDominanta ?? ctx.cotaTva,
    /* ⚠ Sumele sunt BRUTE (cu TVA), si se scrie asa; altfel facturarea le-ar citi nete pe un magazin fara TVA inclus. */
    prices_include_vat: true,
    status: stare,
    payment_method: pe.payment_method,
    payment_status: pe.payment_status,
    notes: (c.deliveryAddress?.observations ?? "").toString().trim() || null,
    internal_notes: note,
    billing_company: firmaCumparatoare(c) as never,
    order_source: sursaComenzii(c, plata, moneda, cote) as never,
  } as never).select("id").maybeSingle();

  let orderId: string;
  if (eComanda || !comandaNoua) {
    const { data: gasita } = await admin.from("orders").select("id").eq("business_id", ctx.businessId).eq("order_number", numar).maybeSingle();
    if (!gasita) {
      const cod = eComanda?.code ?? null;
      /* ⚠ Un refuz de DATE (constrangere) nu trebuie sa inghete fereastra magazinului: comanda se PARCHEAZA cu
         ce a venit (`raw`), se spune, si se reia din ea dupa o reparatie. O pana trecatoare se reia singura. */
      const permanent = cod === "23502" || cod === "23514" || cod === "22001" || cod === "22P02";
      await admin.from("okazii_comenzi").update({
        stare: permanent ? "parcata" : "carantina",
        ingest_eroare: `${cod ?? "?"}: ${eComanda?.message ?? "comanda nu s-a putut scrie"}`.slice(0, 500),
        raw: permanent ? (c as never) : null,
        actualizat_la: acum,
      }).eq("id", randId);
      await logError({ action: "okazii/comenzi", message: `comanda nu s-a putut scrie: ${eComanda?.message ?? "?"}`, details: { okaziiId: id, cod, permanent }, businessId: ctx.businessId, severity: "critical" });
      return permanent ? "sarita" : "esuata";
    }
    orderId = (gasita as { id: string }).id;
  } else {
    orderId = (comandaNoua as { id: string }).id;
  }

  /* ⚠ Evidenta se leaga INAINTE de stoc: o pana intre cele doua ar lasa o comanda fara urma in evidenta. */
  await admin.from("okazii_comenzi").update({
    order_id: orderId, stare: motivCarantina ? "carantina" : "importata", motiv: motivCarantina,
    raw: null, ingest_eroare: null, actualizat_la: acum,
  }).eq("id", randId);

  if (nelegate.length > 0) {
    await logError({
      action: "okazii/comenzi",
      message: `comanda ${numar}: ${nelegate.length} linii nu s-au legat de catalog, deci stocul lor NU scade`,
      details: { okaziiId: id, linii: nelegate.map((l) => ({ cod: l.linie.idArticol, motiv: l.motiv })) },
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

async function consumaStocul(admin: Db, businessId: string, orderId: string, legate: LinieLegata[]): Promise<"ok" | "esuat"> {
  const { produse, variante } = cantitatiDeStoc(legate);
  const { data, error } = await admin.rpc("consuma_stoc_comanda_marketplace", {
    p_order_id: orderId, p_business_id: businessId, p_produse: produse as never, p_variante: variante as never,
  });
  const r = data as { gasit?: boolean; deja?: boolean; lipsa?: unknown[] } | null;
  if (error || r?.gasit !== true) {
    await logError({ action: "okazii/stoc", message: error?.message ?? "consumul de stoc n-a raspuns valid", details: { orderId, raspuns: r }, businessId, severity: "critical" });
    return "esuat";
  }
  if (!r.deja && Array.isArray(r.lipsa) && r.lipsa.length > 0) {
    await logError({ action: "okazii/stoc", message: "comanda Okazii a cerut mai mult stoc decat exista; s-a scazut cat s-a putut", details: { orderId, lipsa: r.lipsa }, businessId, severity: "warning" });
  }
  /* ⚠ Si celelalte canale afla: Okazii insasi isi citeste feedul la intervalul lui, deci nu e pe lista. */
  if (!r.deja) await impingeStoculPeCeleLalteCanale(businessId, produse.map((p) => p.product_id), "okazii");
  return "ok";
}

/** Linii anulate sau schimbate la ei: stocul consumat se aduce la cele active. */
async function ajusteazaStocul(admin: Db, businessId: string, orderId: string, legate: LinieLegata[]): Promise<void> {
  const { produse, variante } = cantitatiDeStoc(legate);
  const { data, error } = await admin.rpc("ajusteaza_stoc_comanda_marketplace", {
    p_order_id: orderId, p_business_id: businessId, p_produse: produse as never, p_variante: variante as never,
  });
  const r = data as { gasit?: boolean; schimbat?: boolean; lipsa?: unknown[] } | null;
  if (error || r?.gasit !== true) {
    await logError({ action: "okazii/stoc", message: `ajustarea stocului n-a raspuns valid: ${error?.message ?? "raspuns gol"}`, details: { orderId }, businessId, severity: "critical" });
    return;
  }
  if (r.schimbat) {
    await logError({ action: "okazii/stoc", message: "Okazii a modificat liniile comenzii; stocul a fost adus la zi", details: { orderId, lipsa: r.lipsa ?? [] }, businessId, severity: "info" });
    await impingeStoculPeCeleLalteCanale(businessId, produse.map((p) => p.product_id), "okazii");
  }
}

/** Facturarea automata, daca magazinul a pornit-o pentru Okazii. Nereusita nu darama importul. */
async function poateFactura(admin: Db, businessId: string, orderId: string, status: string): Promise<void> {
  try {
    const { data, error } = await admin.from("orders").select("payment_status").eq("id", orderId).maybeSingle();
    if (error) throw error;
    const { maybeAutoInvoice } = await import("@/lib/actions/invoice-auto.actions");
    await maybeAutoInvoice(businessId, orderId, status, (data as { payment_status?: string } | null)?.payment_status ?? "", admin as never);
  } catch (e) {
    void logError({ action: "okazii/comenzi", message: e instanceof Error ? e.message : "facturarea automata n-a putut fi chemata", details: { orderId, status }, businessId, severity: "warning" });
  }
}
