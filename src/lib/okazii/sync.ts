import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { marcajUrmator } from "@/lib/marketplace/marcaj";
import { awbPropriuAlComenzii, CAMPURI_AWB_DE_CITIT } from "@/lib/emag/awb-propriu";
import { esteChiarPdf, facturaComenzii, facturaDeTest, DOCUMENT_DE_TEST, NU_E_PDF } from "@/lib/billing/factura-comenzii";
import { aduPdfFacturii } from "@/lib/billing/pdf-factura";
import { citesteComenzile, citesteFactura, trimiteAwbComanda, urcaFactura, type VerdictOkazii } from "./client";
import { citesteConfigulMagazinului, patchOkaziiConfig } from "./config";
import { curierOkazii } from "./curieri";
import { ingereazaComandaOkazii } from "./ingest";
import type { OkaziiConfig } from "./types";

/**
 * Pasii automati ai integrarii Okazii, pe un magazin.
 *
 *   1. COMENZILE: se citesc cele schimbate de la marcaj incoace si se aduc in Edinio.
 *   2. AWB-UL: AWB-ul curierului propriu, emis din Edinio, pleaca la ei. Cu el, Okazii urmareste singur coletul la
 *      Cargus, DPD, FAN Courier, GLS si Sameday si muta comanda (ghidul lor de integrari). La plata cu cardul e
 *      OBLIGATORIU.
 *   3. FACTURA: factura emisa pe comanda (automat sau de mana) pleaca la ei, ca PDF.
 *
 * ═══ ⚠ FEREASTRA COMENZILOR E PE ZILE ═══
 *
 * Filtrele lor (`updated_from`, `date_from`) primesc o DATA (`Y-m-d`), nu o ora. Deci fiecare trecere cere de la ziua
 * de dinaintea marcajului (o zi de suprapunere, pentru fusul orar si pentru ceasurile care nu bat la fel), iar
 * comenzile neschimbate se recunosc dupa `updatedAt` si nu se rescriu (`ingest.ts`, „neschimbata”).
 */

type Db = SupabaseClient<Database>;

export interface ContextOkazii {
  businessId: string;
  config: OkaziiConfig;
  cheie: string;
  cotaTva: number;
}

/** Contextul magazinului, sau `null` cand nu e conectat ori are cheia refuzata. Arunca la o citire cazuta. */
export async function contextOkazii(admin: Db, businessId: string): Promise<ContextOkazii | null> {
  const config = await citesteConfigulMagazinului(admin, businessId);
  if (!config?.connected || !config.api_key || config.needs_reconnect) return null;
  const { data, error } = await admin.from("store_settings").select("vat_enabled, vat_rate").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  const s = (data ?? {}) as { vat_enabled?: boolean | null; vat_rate?: number | null };
  const cota = s.vat_enabled ? Number(s.vat_rate ?? 0) : 0;
  return { businessId, config, cheie: config.api_key, cotaTva: Number.isFinite(cota) && cota > 0 ? cota : 0 };
}

/** O cheie refuzata opreste magazinul pana la reconectare: altfel am bate la usa lor din minut in minut. */
async function laRefuzDeCheie(admin: Db, businessId: string, verdict: VerdictOkazii): Promise<void> {
  if (verdict !== "chei") return;
  await patchOkaziiConfig(admin, businessId, { needs_reconnect: true });
  await logError({ action: "okazii-sync", message: "Okazii a refuzat cheia API; integrarea asteapta reconectarea", businessId, severity: "error" });
}

function ziua(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RezultatComenziOkazii {
  ok: boolean;
  noi: number;
  actualizate: number;
}

export async function aduComenzileOkazii(admin: Db, ctx: ContextOkazii, inceputMs: number): Promise<RezultatComenziOkazii> {
  const marcaj = Date.parse(ctx.config.comenzi_citite_pana ?? "");
  const filtru = Number.isFinite(marcaj)
    ? { updated_from: ziua(marcaj - 24 * 60 * 60 * 1000) }
    : { date_from: ziua(inceputMs - ctx.config.zile_prima_citire * 24 * 60 * 60 * 1000) };

  const r = await citesteComenzile(ctx.cheie, filtru);
  if (!r.ok) {
    await laRefuzDeCheie(admin, ctx.businessId, r.verdict);
    await patchOkaziiConfig(admin, ctx.businessId, { comenzi_eroare: r.mesaj });
    return { ok: false, noi: 0, actualizate: 0 };
  }

  let noi = 0, actualizate = 0, esuate = 0;
  /* Cele mai vechi intai: o comanda veche schimbata nu asteapta dupa una noua. */
  const comenzi = [...r.data.comenzi].sort((a, b) => Date.parse(a.updatedAt ?? "") - Date.parse(b.updatedAt ?? ""));
  for (const c of comenzi) {
    const rez = await ingereazaComandaOkazii(admin, { businessId: ctx.businessId, cotaTva: ctx.cotaTva }, c);
    if (rez === "noua") noi++;
    else if (rez === "actualizata") actualizate++;
    else if (rez === "esuata") esuate++;
  }

  /* ⚠ Marcajul avanseaza NUMAI cand s-a citit tot si nimic n-a esuat; altfel trecerea urmatoare reia aceeasi zi. */
  const urmator = marcajUrmator({ ok: r.data.complet && esuate === 0 }, { runStartMs: inceputMs, overlapMs: 0 });
  const petic: Record<string, unknown> = { comenzi_eroare: esuate > 0 ? `${esuate} comenzi nu s-au putut aduce; se reîncearcă.` : null };
  if (urmator != null) petic.comenzi_citite_pana = new Date(urmator).toISOString();
  await patchOkaziiConfig(admin, ctx.businessId, petic);
  return { ok: urmator != null, noi, actualizate };
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. AWB-UL CURIERULUI PROPRIU
   ═══════════════════════════════════════════════════════════════════════════ */

const AWB_PE_TRECERE = 15;

export async function trimiteAwburileOkazii(admin: Db, ctx: ContextOkazii, curieriVii?: readonly string[]): Promise<number> {
  const { data: candidati, error } = await admin.rpc("okazii_comenzi_cu_awb_de_trimis", { p_business_id: ctx.businessId, p_limita: AWB_PE_TRECERE });
  if (error) {
    await logError({ action: "okazii-sync", message: `comenzile cu AWB de trimis nu s-au putut citi: ${error.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const randuri = (candidati ?? []) as { id: string; order_id: string; okazii_order_id: number; awb_trimis: string | null }[];
  if (randuri.length === 0) return 0;

  const { data: comenzi, error: eCom } = await admin.from("orders").select(`id, ${CAMPURI_AWB_DE_CITIT}`)
    .eq("business_id", ctx.businessId).in("id", randuri.map((r) => r.order_id));
  if (eCom) {
    await logError({ action: "okazii-sync", message: `AWB-urile comenzilor nu s-au putut citi: ${eCom.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const peId = new Map(((comenzi ?? []) as unknown as Record<string, unknown>[]).map((o) => [String(o.id), o]));

  let trimise = 0;
  for (const r of randuri) {
    const awb = awbPropriuAlComenzii(peId.get(r.order_id));
    const acum = new Date().toISOString();
    if (!awb) continue;
    /* Acelasi AWB deja trimis: doar se stampileaza clipa, ca randul sa iasa din lista. */
    if (awb.awb === r.awb_trimis) {
      await admin.from("okazii_comenzi").update({ awb_trimis_la: acum, actualizat_la: acum }).eq("id", r.id);
      continue;
    }
    const curier = curierOkazii(awb.curier, curieriVii);
    if (!curier) {
      await admin.from("okazii_comenzi").update({
        awb_eroare: `Curierul „${awb.curier}” nu e în lista Okazii. Adaugă AWB-ul ${awb.awb} din contul Okazii.`,
        awb_incercari: 5, awb_trimis_la: acum, actualizat_la: acum,
      }).eq("id", r.id);
      continue;
    }
    const rasp = await trimiteAwbComanda(ctx.cheie, r.okazii_order_id, curier, awb.awb);
    if (rasp.ok) {
      await admin.from("okazii_comenzi").update({
        awb_trimis: awb.awb, awb_curier: curier, awb_trimis_la: acum, awb_eroare: null, actualizat_la: acum,
      }).eq("id", r.id);
      trimise++;
      continue;
    }
    if (rasp.verdict === "chei") { await laRefuzDeCheie(admin, ctx.businessId, rasp.verdict); break; }
    /* ⚠ Un refuz arde o incercare (din 5); o pana trecatoare nu arde nimic si se reia. */
    const { data: rand } = await admin.from("okazii_comenzi").select("awb_incercari").eq("id", r.id).maybeSingle();
    const incercari = ((rand as { awb_incercari?: number } | null)?.awb_incercari ?? 0) + (rasp.verdict === "refuz" ? 1 : 0);
    await admin.from("okazii_comenzi").update({
      awb_eroare: rasp.mesaj, awb_incercari: incercari, actualizat_la: acum,
    }).eq("id", r.id);
  }
  return trimise;
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. FACTURA
   ═══════════════════════════════════════════════════════════════════════════ */

const FACTURI_PE_TRECERE = 10;
const COLOANE_FACTURA = "id, smartbill_invoice_number, smartbill_invoice_series, smartbill_invoice_url, oblio_invoice_number, "
  + "oblio_invoice_series, oblio_invoice_link, fgo_invoice_number, fgo_invoice_series, fgo_invoice_link, facturis_invoice_key, "
  + "facturis_invoice_series, facturis_invoice_number, factureaza_invoice_key, factureaza_invoice_series, factureaza_invoice_number, "
  + "easybill_invoice_key, easybill_invoice_series, easybill_invoice_number";

export async function urcaFacturileOkazii(admin: Db, ctx: ContextOkazii): Promise<number> {
  const { data: candidati, error } = await admin.rpc("okazii_comenzi_cu_factura_de_trimis", { p_business_id: ctx.businessId, p_limita: FACTURI_PE_TRECERE });
  if (error) {
    await logError({ action: "okazii-sync", message: `comenzile cu factura de trimis nu s-au putut citi: ${error.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const randuri = (candidati ?? []) as { id: string; order_id: string; okazii_order_id: number }[];
  let urcate = 0;
  for (const r of randuri) {
    const acum = new Date().toISOString();
    const { data: o, error: eO } = await admin.from("orders").select(COLOANE_FACTURA).eq("id", r.order_id).eq("business_id", ctx.businessId).maybeSingle();
    if (eO || !o) continue;
    const factura = facturaComenzii(o as never);
    if (!factura) continue;
    const ardeSiSpune = async (mesaj: string, arde = true) => {
      const { data: rand } = await admin.from("okazii_comenzi").select("factura_incercari").eq("id", r.id).maybeSingle();
      const incercari = ((rand as { factura_incercari?: number } | null)?.factura_incercari ?? 0) + (arde ? 1 : 0);
      await admin.from("okazii_comenzi").update({ factura_eroare: mesaj, factura_incercari: incercari, actualizat_la: acum }).eq("id", r.id);
    };
    /* ⚠ Un document de TEST nu e fiscal: la ei ar arata exact ca o factura. */
    if (facturaDeTest(factura)) { await ardeSiSpune(DOCUMENT_DE_TEST); continue; }
    const pdf = await aduPdfFacturii(factura, admin, ctx.businessId);
    if ("error" in pdf) { await ardeSiSpune(pdf.error); continue; }
    /* ⚠ Ce a venit chiar e un PDF? O adresa cu logare raspunde 200 cu pagina de login. */
    if (!esteChiarPdf(pdf)) { await ardeSiSpune(NU_E_PDF); continue; }
    /*
     * ⚠ INTAI SE INTREABA DACA FACTURA E DEJA LA EI. O urcare anterioara poate sa fi reusit la ei si sa fi picat pe
     * drumul inapoi (timp expirat): urcata din nou, comanda ar avea doua documente. Resursa lor are chiar id-ul
     * comenzii, deci `GET` spune limpede daca exista.
     */
    const exista = await citesteFactura(ctx.cheie, r.okazii_order_id);
    if (exista.ok && exista.data && (exista.data.dateSent || exista.data.orderid)) {
      await admin.from("okazii_comenzi").update({
        factura_trimisa: factura.numar, factura_trimisa_la: acum, factura_eroare: null, actualizat_la: acum,
      }).eq("id", r.id);
      urcate++;
      continue;
    }
    if (!exista.ok && exista.verdict !== "refuz") {
      if (exista.verdict === "chei") { await laRefuzDeCheie(admin, ctx.businessId, exista.verdict); break; }
      continue;
    }
    const nume = `factura-${factura.numar.replace(/[^A-Za-z0-9_-]/g, "") || "comanda"}.pdf`;
    const rasp = await urcaFactura(ctx.cheie, r.okazii_order_id, new Uint8Array(pdf), nume);
    if (rasp.ok) {
      await admin.from("okazii_comenzi").update({
        factura_trimisa: factura.numar, factura_trimisa_la: acum, factura_eroare: null, actualizat_la: acum,
      }).eq("id", r.id);
      urcate++;
      continue;
    }
    if (rasp.verdict === "chei") { await laRefuzDeCheie(admin, ctx.businessId, rasp.verdict); break; }
    await ardeSiSpune(rasp.mesaj, rasp.verdict === "refuz");
  }
  return urcate;
}
