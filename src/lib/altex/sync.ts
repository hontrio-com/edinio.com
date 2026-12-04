import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { cheieOperatie, cuRegistru } from "@/lib/operatii/registru";
import { eroareRefuz, verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { awbPropriuAlComenzii, CAMPURI_AWB_DE_CITIT, paginaAwb } from "@/lib/emag/awb-propriu";
import { esteChiarPdf, facturaComenzii, facturaDeTest, DOCUMENT_DE_TEST, NU_E_PDF } from "@/lib/billing/factura-comenzii";
import { aduPdfFacturii } from "@/lib/billing/pdf-factura";
import { cotaTva } from "@/lib/pepita/pret";
import { COLOANA_EXPEDIERII, curierulEtichetei } from "@/lib/orders/etichete-lot";
import { etichetaComenzii, setarileCurierilor } from "@/lib/orders/eticheta-sursa";
import {
  comandaAltex, comenzileAltex, retururileAltex, returAltex, schimbaStareaComenzii, urcaAwbAltex, urcaFacturaAltex,
  type VerdictAltex,
} from "./client";
import { patchAltexConfig } from "./config";
import { dataLor, documenteSigure, STARI_FINALE_ALTEX } from "./comenzi";
import { ingereazaComandaAltex } from "./ingest";
import { curierAltexPentru, curierii } from "./nomenclator";
import type { ContextAltex } from "./oferte";
import { LIMITE_ALTEX, type ComandaAltex } from "./types";

/**
 * Pasii automati ai integrarii Altex pe un magazin: comenzile, AWB-ul curierului propriu, factura, retururile.
 *
 * ═══ ⚠ LISTA COMENZILOR E PE DATA COMENZII, NU PE DATA SCHIMBARII ═══
 *
 * `GET /sales/order/` filtreaza numai dupa `start_date`/`end_date` (data comenzii, `Y-m-d`), fara „schimbate de la”.
 * Deci o comanda anulata la zece zile dupa ce a intrat nu se vede decat recitind fereastra. Asa ca:
 *
 *   - la fiecare trecere se citesc ultimele 3 zile; o data pe ora, toata fereastra (`zile_comenzi`, implicit 30);
 *   - din lista se cer detaliile NUMAI pentru: comenzile noi, cele cu starea schimbata, cele in carantina, si cele
 *     inca deschise necitite de 3 ore (o linie anulata la ei nu schimba neaparat starea comenzii);
 *   - comenzile neschimbate nu se rescriu (`ingest.ts`): fiecare scriere pe `orders` re-arma clopotelul.
 */

type Db = SupabaseClient<Database>;

const ZI_MS = 24 * 3600_000;
const ZILE_SCURT = 3;
const FEREASTRA_LUNGA_MS = 60 * 60_000;
const RECITIRE_DESCHISE_MS = 3 * 3600_000;
const DETALII_PE_TRECERE = 40;

function ziua(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

async function laRefuzDeChei(admin: Db, businessId: string, verdict: VerdictAltex): Promise<void> {
  if (verdict !== "chei") return;
  await patchAltexConfig(admin, businessId, { needs_reconnect: true });
  await logError({ action: "altex-sync", message: "Altex a refuzat cheile; integrarea asteapta reconectarea", businessId, severity: "error" });
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RezultatComenziAltex {
  ok: boolean;
  noi: number;
  actualizate: number;
  acceptate: number;
}

/** Ce comenzi din lista merita citite in detaliu la trecerea asta, in ordinea importantei. */
export function deCititInDetaliu(
  lista: { order_id: number; status?: number }[],
  stiute: Map<number, { status_la_ei: number | null; stare: string; ultima_citire: string | null }>,
  acumMs: number,
  limita = DETALII_PE_TRECERE,
): number[] {
  const noi: number[] = [], schimbate: number[] = [], vechi: number[] = [];
  for (const r of lista) {
    const id = Number(r.order_id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const s = stiute.get(id);
    if (!s) { noi.push(id); continue; }
    if (s.stare !== "importata" || Number(r.status) !== s.status_la_ei) { schimbate.push(id); continue; }
    const citita = Date.parse(s.ultima_citire ?? "");
    if (!STARI_FINALE_ALTEX.has(Number(r.status)) && (!Number.isFinite(citita) || acumMs - citita > RECITIRE_DESCHISE_MS)) vechi.push(id);
  }
  return [...new Set([...noi, ...schimbate, ...vechi])].slice(0, limita);
}

export async function aduComenzileAltex(admin: Db, ctx: ContextAltex, inceputMs: number): Promise<RezultatComenziAltex> {
  const ultimaLunga = Date.parse(ctx.config.comenzi_citite_la ?? "");
  const lunga = !Number.isFinite(ultimaLunga) || inceputMs - ultimaLunga >= FEREASTRA_LUNGA_MS;
  const zile = lunga ? ctx.config.zile_comenzi : ZILE_SCURT;

  const r = await comenzileAltex(ctx.chei, { start_date: ziua(inceputMs - zile * ZI_MS) });
  if (!r.ok) {
    await laRefuzDeChei(admin, ctx.businessId, r.verdict);
    await patchAltexConfig(admin, ctx.businessId, { comenzi_eroare: r.mesaj });
    return { ok: false, noi: 0, actualizate: 0, acceptate: 0 };
  }

  const iduri = r.data.items.map((x) => Number(x.order_id)).filter((x) => Number.isSafeInteger(x) && x > 0);
  const stiute = new Map<number, { status_la_ei: number | null; stare: string; ultima_citire: string | null }>();
  for (let i = 0; i < iduri.length; i += 200) {
    const { data, error } = await admin.from("altex_comenzi").select("altex_order_id, status_la_ei, stare, ultima_citire")
      .eq("business_id", ctx.businessId).in("altex_order_id", iduri.slice(i, i + 200));
    if (error) {
      await logError({ action: "altex-sync", message: `evidenta comenzilor nu s-a putut citi: ${error.message}`, businessId: ctx.businessId, severity: "warning" });
      return { ok: false, noi: 0, actualizate: 0, acceptate: 0 };
    }
    for (const x of (data ?? []) as { altex_order_id: number; status_la_ei: number | null; stare: string; ultima_citire: string | null }[]) {
      stiute.set(Number(x.altex_order_id), x);
    }
  }

  const deCitit = deCititInDetaliu(r.data.items, stiute, inceputMs);
  const cota = cotaTva(ctx.magazin);
  let noi = 0, actualizate = 0, esuate = 0, acceptate = 0;
  for (const id of deCitit) {
    const d = await comandaAltex(ctx.chei, id);
    if (!d.ok) {
      if (d.verdict === "chei") { await laRefuzDeChei(admin, ctx.businessId, d.verdict); esuate++; break; }
      esuate++;
      continue;
    }
    const comanda = { ...(d.data as ComandaAltex), order_id: Number((d.data as ComandaAltex)?.order_id ?? id) };
    const rez = await ingereazaComandaAltex(admin, { businessId: ctx.businessId, cotaTva: cota }, comanda);
    if (rez === "noua") {
      noi++;
      if (await acceptaAutomat(admin, ctx, comanda)) acceptate++;
    } else if (rez === "actualizata") actualizate++;
    else if (rez === "esuata") esuate++;
  }

  const petic: Record<string, unknown> = {
    comenzi_eroare: esuate > 0 ? `${esuate} comenzi nu s-au putut aduce; se reîncearcă.` : null,
  };
  /* ⚠ Fereastra lunga se socoteste facuta NUMAI cand s-a citit tot, nimic n-a esuat si n-a ramas nimic pe dinafara. */
  const totCitit = r.data.complet && esuate === 0 && deCitit.length < DETALII_PE_TRECERE;
  if (lunga && totCitit) petic.comenzi_citite_la = new Date(inceputMs).toISOString();
  await patchAltexConfig(admin, ctx.businessId, petic);
  return { ok: esuate === 0, noi, actualizate, acceptate };
}

/**
 * Acceptarea automata (`status = 2`, „In Progress”) a unei comenzi noi.
 *
 * ⚠ NUMAI CAND TOTUL E LIMPEDE: comanda „Registered”, toate liniile legate de catalog si stocul ajuns. O comanda cu
 * o linie nelegata sau fara marfa ramane neacceptata, ca omul sa hotarasca (s-o accepte sau s-o anuleze cu motivul
 * „Product is out of stock”). Acceptata orbeste, comerciantul s-ar fi angajat la o livrare pe care n-o poate face.
 */
async function acceptaAutomat(admin: Db, ctx: ContextAltex, c: ComandaAltex): Promise<boolean> {
  if (ctx.config.accepta_automat === false || Number(c.status) !== 1) return false;
  const { data } = await admin.from("altex_comenzi").select("id, stare, motiv").eq("business_id", ctx.businessId).eq("altex_order_id", c.order_id).maybeSingle();
  const rand = data as { id: string; stare: string; motiv: string | null } | null;
  if (!rand || rand.stare !== "importata" || rand.motiv) return false;
  const r = await schimbaStareaComenzii(ctx.chei, c.order_id, 2);
  if (!r.ok) {
    await laRefuzDeChei(admin, ctx.businessId, r.verdict);
    await admin.from("altex_comenzi").update({ motiv: `Acceptarea automată a picat: ${r.mesaj}`.slice(0, 500) }).eq("id", rand.id);
    return false;
  }
  /* Starea noua o aduce trecerea urmatoare (lista spune 2, deci se reciteste si se aplica „confirmata”). */
  return true;
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. AWB-UL CURIERULUI PROPRIU
   ═══════════════════════════════════════════════════════════════════════════ */

const AWB_PE_TRECERE = 10;

/**
 * Coloanele comenzii pentru AWB: cele din care se alege AWB-ul (`CAMPURI_AWB_DE_CITIT`) si cele de care are nevoie
 * eticheta curierului (`COLOANA_EXPEDIERII`, ca in ruta de etichete). Fara dubluri: aceeasi coloana ceruta de doua ori
 * nu-i trebuie nimanui.
 */
const COLOANE_COMANDA_AWB = [...new Set([
  "id", "order_number", ...Object.values(COLOANA_EXPEDIERII), "fan_courier_awb_client_id",
  ...CAMPURI_AWB_DE_CITIT.split(",").map((x) => x.trim()),
])].join(", ");

/** PDF-ul care insoteste AWB-ul: eticheta curierului cand se poate aduce, altfel pagina informativa. */
async function pdfulAwb(businessId: string, rand: Record<string, unknown>, awb: { awb: string; curier: string }, numarComanda: string): Promise<{ octeti: Uint8Array; nume: string }> {
  const curier = curierulEtichetei(rand);
  if (curier) {
    try {
      const e = await etichetaComenzii(businessId, rand, curier, "A4", await setarileCurierilor(businessId));
      if (e.ok && e.octeti.byteLength > 0 && e.octeti.byteLength <= LIMITE_ALTEX.fisierOcteti) {
        return { octeti: e.octeti, nume: `awb-${awb.awb.replace(/[^A-Za-z0-9_-]/g, "")}.pdf` };
      }
    } catch { /* se cade pe pagina informativa */ }
  }
  return { octeti: new Uint8Array(paginaAwb(awb, numarComanda)), nume: `awb-${awb.awb.replace(/[^A-Za-z0-9_-]/g, "")}.pdf` };
}

export async function trimiteAwburileAltex(admin: Db, ctx: ContextAltex): Promise<number> {
  const { data: candidati, error } = await admin.rpc("altex_comenzi_cu_awb_de_trimis", { p_business_id: ctx.businessId, p_limita: AWB_PE_TRECERE });
  if (error) {
    await logError({ action: "altex-sync", message: `comenzile cu AWB de trimis nu s-au putut citi: ${error.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const randuri = (candidati ?? []) as { id: string; order_id: string; altex_order_id: number; awb_numar: string | null }[];
  if (randuri.length === 0) return 0;

  const { data: comenzi, error: eCom } = await admin.from("orders").select(COLOANE_COMANDA_AWB)
    .eq("business_id", ctx.businessId).in("id", randuri.map((r) => r.order_id));
  if (eCom) {
    await logError({ action: "altex-sync", message: `AWB-urile comenzilor nu s-au putut citi: ${eCom.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const peId = new Map(((comenzi ?? []) as unknown as Record<string, unknown>[]).map((o) => [String(o.id), o]));
  const lista = await curierii(admin, ctx.businessId, ctx.chei);
  if ("error" in lista) return 0;

  let trimise = 0;
  for (const r of randuri) {
    const rand = peId.get(r.order_id);
    const awb = awbPropriuAlComenzii(rand);
    const acum = new Date().toISOString();
    if (!rand || !awb) continue;
    if (awb.awb === r.awb_numar) {
      await admin.from("altex_comenzi").update({ awb_urcat_la: acum, actualizat_la: acum }).eq("id", r.id);
      continue;
    }
    const curierId = curierAltexPentru(awb.curier, lista.date);
    if (!curierId) {
      await admin.from("altex_comenzi").update({
        awb_eroare: `Curierul „${awb.curier}” nu e în lista Altex. Adaugă AWB-ul ${awb.awb} din contul Altex.`,
        awb_incercari: 5, awb_urcat_la: acum, actualizat_la: acum,
      }).eq("id", r.id);
      continue;
    }
    const numar = String(rand.order_number ?? r.order_id);
    const rez = await cuRegistru(
      admin,
      { businessId: ctx.businessId, orderId: r.order_id, fel: "awb", furnizor: "altex", cheie: cheieOperatie("awb", "altex", `${r.order_id}:${awb.awb}`) },
      async () => {
        const pdf = await pdfulAwb(ctx.businessId, rand, awb, numar);
        const rasp = await urcaAwbAltex(ctx.chei, r.altex_order_id, { numar: awb.awb, curierId, pdf: pdf.octeti, numeFisier: pdf.nume });
        if (!rasp.ok) {
          /* 409: comanda are deja un AWB la ei. Daca e chiar al nostru (o urcare reusita pe ascuns), e facut. */
          if (rasp.status === 409) {
            const d = await comandaAltex(ctx.chei, r.altex_order_id);
            const are = d.ok && JSON.stringify(documenteSigure((d.data as ComandaAltex)?.awbs)).includes(awb.awb);
            if (are) return { referinta: awb.awb, detalii: { curierId, deja: true }, valoare: awb.awb };
            throw eroareRefuz(`Comanda are deja alt AWB la Altex. Șterge-l din contul Altex, apoi se reîncearcă. (${rasp.mesaj})`);
          }
          if (rasp.verdict === "refuz" || rasp.verdict === "chei") throw eroareRefuz(rasp.mesaj);
          throw new Error(rasp.mesaj);
        }
        return { referinta: awb.awb, detalii: { curierId }, valoare: awb.awb };
      },
      (e) => (verdictFurnizor(e) === "esuat" ? "esuat" : "necunoscut"),
    );
    if (rez.fel === "facut" || rez.fel === "deja") {
      await admin.from("altex_comenzi").update({ awb_numar: awb.awb, awb_urcat_la: acum, awb_eroare: null, actualizat_la: acum }).eq("id", r.id);
      trimise++;
      continue;
    }
    const { data: rnd } = await admin.from("altex_comenzi").select("awb_incercari").eq("id", r.id).maybeSingle();
    const arde = rez.fel === "blocat" || (rez.fel === "eroare" && rez.verdict === "esuat");
    await admin.from("altex_comenzi").update({
      awb_eroare: rez.mesaj.slice(0, 500),
      awb_incercari: ((rnd as { awb_incercari?: number } | null)?.awb_incercari ?? 0) + (arde ? 1 : 0),
      actualizat_la: acum,
    }).eq("id", r.id);
  }
  return trimise;
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. FACTURA
   ═══════════════════════════════════════════════════════════════════════════ */

const FACTURI_PE_TRECERE = 8;
const COLOANE_FACTURA = "id, order_number, smartbill_invoice_number, smartbill_invoice_series, smartbill_invoice_url, oblio_invoice_number, "
  + "oblio_invoice_series, oblio_invoice_link, fgo_invoice_number, fgo_invoice_series, fgo_invoice_link, facturis_invoice_key, "
  + "facturis_invoice_series, facturis_invoice_number, factureaza_invoice_key, factureaza_invoice_series, factureaza_invoice_number, "
  + "easybill_invoice_key, easybill_invoice_series, easybill_invoice_number";

/**
 * Numarul facturii ca INTREG (`invoice_number: integer` la ei): cifrele de la coada („EDN 0123” da 123).
 * `null` cand numarul nu se termina in cifre.
 */
export function numarFacturaIntreg(numar: string): number | null {
  const m = String(numar ?? "").match(/(\d{1,15})\s*$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Id-urile liniilor ACTIVE ale comenzii (`products[]` cerut de factura), din evidenta fara date personale. */
export function liniileDeFacturat(linii: unknown): number[] {
  if (!Array.isArray(linii)) return [];
  return linii.filter((l) => l && (l as { activa?: unknown }).activa !== false)
    .map((l) => Number((l as { id?: unknown }).id)).filter((x) => Number.isSafeInteger(x) && x > 0);
}

export async function urcaFacturileAltex(admin: Db, ctx: ContextAltex): Promise<number> {
  const { data: candidati, error } = await admin.rpc("altex_comenzi_cu_factura_de_trimis", { p_business_id: ctx.businessId, p_limita: FACTURI_PE_TRECERE });
  if (error) {
    await logError({ action: "altex-sync", message: `comenzile cu factura de trimis nu s-au putut citi: ${error.message}`, businessId: ctx.businessId, severity: "warning" });
    return 0;
  }
  const randuri = (candidati ?? []) as { id: string; order_id: string; altex_order_id: number }[];
  let urcate = 0;
  for (const r of randuri) {
    const acum = new Date().toISOString();
    const ardeSiSpune = async (mesaj: string, arde = true) => {
      const { data: rnd } = await admin.from("altex_comenzi").select("factura_incercari").eq("id", r.id).maybeSingle();
      const incercari = ((rnd as { factura_incercari?: number } | null)?.factura_incercari ?? 0) + (arde ? 1 : 0);
      await admin.from("altex_comenzi").update({ factura_eroare: mesaj.slice(0, 500), factura_incercari: incercari, actualizat_la: acum }).eq("id", r.id);
    };
    const [{ data: o, error: eO }, { data: ev, error: eE }] = await Promise.all([
      admin.from("orders").select(COLOANE_FACTURA).eq("id", r.order_id).eq("business_id", ctx.businessId).maybeSingle(),
      admin.from("altex_comenzi").select("linii").eq("id", r.id).maybeSingle(),
    ]);
    if (eO || eE || !o) continue;
    const factura = facturaComenzii(o as never);
    if (!factura) continue;
    if (facturaDeTest(factura)) { await ardeSiSpune(DOCUMENT_DE_TEST); continue; }
    const numar = numarFacturaIntreg(factura.numar);
    if (numar == null) { await ardeSiSpune(`Altex cere numărul facturii ca număr întreg, iar „${factura.numar}” nu se termină în cifre. Urc-o din contul Altex.`); continue; }
    const linii = liniileDeFacturat((ev as { linii?: unknown } | null)?.linii);
    if (linii.length === 0) { await ardeSiSpune("Comanda nu are linii active la Altex de pus pe factură."); continue; }

    const pdf = await aduPdfFacturii(factura, admin, ctx.businessId);
    if ("error" in pdf) { await ardeSiSpune(pdf.error); continue; }
    /* ⚠ Ce a venit chiar e un PDF? O adresa cu logare raspunde 200 cu pagina de login. */
    if (!esteChiarPdf(pdf)) { await ardeSiSpune(NU_E_PDF); continue; }
    if (pdf.byteLength > LIMITE_ALTEX.fisierOcteti) { await ardeSiSpune("PDF-ul facturii trece de 2 MB, cât primește Altex. Urc-o din contul Altex."); continue; }

    const rez = await cuRegistru(
      admin,
      { businessId: ctx.businessId, orderId: r.order_id, fel: "factura", furnizor: "altex", cheie: cheieOperatie("factura", "altex", `${r.order_id}:${factura.numar}`) },
      async () => {
        /* ⚠ INTAI SE INTREABA DACA E DEJA LA EI: o urcare reusita care a picat pe drumul inapoi ar da doua documente. */
        const d = await comandaAltex(ctx.chei, r.altex_order_id);
        if (d.ok && documenteSigure((d.data as ComandaAltex)?.invoices).some((x) => JSON.stringify(x).includes(String(numar)))) {
          return { referinta: factura.numar, detalii: { deja: true }, valoare: factura.numar };
        }
        if (!d.ok && d.verdict !== "refuz") throw new Error(d.mesaj);
        const nume = `factura-${factura.numar.replace(/[^A-Za-z0-9_-]/g, "") || "comanda"}.pdf`;
        const rasp = await urcaFacturaAltex(ctx.chei, r.altex_order_id, {
          pdf: new Uint8Array(pdf), numeFisier: nume, nume: `Factura ${factura.numar}`.slice(0, 120), numar, linii,
        });
        if (!rasp.ok) {
          if (rasp.verdict === "refuz" || rasp.verdict === "chei") throw eroareRefuz(rasp.mesaj);
          throw new Error(rasp.mesaj);
        }
        return { referinta: factura.numar, detalii: { numar }, valoare: factura.numar };
      },
      (e) => (verdictFurnizor(e) === "esuat" ? "esuat" : "necunoscut"),
    );
    if (rez.fel === "facut" || rez.fel === "deja") {
      await admin.from("altex_comenzi").update({ factura_numar: factura.numar, factura_urcata_la: acum, factura_eroare: null, actualizat_la: acum }).eq("id", r.id);
      urcate++;
      continue;
    }
    await ardeSiSpune(rez.mesaj, rez.fel === "blocat" || (rez.fel === "eroare" && rez.verdict === "esuat"));
  }
  return urcate;
}

/* ═══════════════════════════════════════════════════════════════════════════
   4. RETURURILE (RMA)
   ═══════════════════════════════════════════════════════════════════════════ */

const RETURURI_PE_TRECERE = 15;

/**
 * Retururile Altex se tin minte cu datele de rambursare date de Altex (IBAN, titular): rambursarea o face vanzatorul.
 * ⚠ Starea comenzii NU se muta de aici: comanda o muta Altex insusi („Returned” / „Partial Returned”), iar ingestul
 * o urmeaza. Marfa nu se pune inapoi pe raft singura (o verifica omul, ca la eMAG).
 */
export async function aduReturuileAltex(admin: Db, ctx: ContextAltex, inceputMs: number): Promise<number> {
  const deLa = Date.parse(ctx.config.retururi_citite_la ?? "");
  const start = Number.isFinite(deLa) ? deLa - ZI_MS : inceputMs - ctx.config.zile_comenzi * ZI_MS;
  const r = await retururileAltex(ctx.chei, { created_at: ziua(start) });
  if (!r.ok) {
    await laRefuzDeChei(admin, ctx.businessId, r.verdict);
    return 0;
  }
  const iduri = r.data.items.map((x) => Number(x.rma_id ?? x.id)).filter((x) => Number.isSafeInteger(x) && x > 0);
  const { data: stiute } = await admin.from("altex_retururi").select("altex_rma_id, status_la_ei").eq("business_id", ctx.businessId).in("altex_rma_id", iduri.length ? iduri : [0]);
  const peId = new Map(((stiute ?? []) as { altex_rma_id: number; status_la_ei: number | null }[]).map((x) => [Number(x.altex_rma_id), x.status_la_ei]));
  let scrise = 0, esuate = 0;
  for (const x of r.data.items) {
    if (scrise >= RETURURI_PE_TRECERE) break;
    const id = Number(x.rma_id ?? x.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (peId.has(id) && peId.get(id) === Number(x.status)) continue;
    const d = await returAltex(ctx.chei, id);
    if (!d.ok) { esuate++; continue; }
    const rma = d.data;
    const { data: comanda } = await admin.from("altex_comenzi").select("order_id").eq("business_id", ctx.businessId).eq("altex_order_id", Number(rma.order_id)).maybeSingle();
    const { error } = await admin.from("altex_retururi").upsert({
      business_id: ctx.businessId,
      altex_rma_id: id,
      altex_order_id: Number(rma.order_id) || null,
      order_id: (comanda as { order_id?: string | null } | null)?.order_id ?? null,
      status_la_ei: Number(rma.rma_status ?? x.status) || null,
      linii: (rma.products ?? []).map((p) => ({ id: p.id ?? null, nume: p.name ?? null, actiune: p.action ?? null, motiv: p.reason ?? null, linie: p.rma_line_id ?? null })) as never,
      client: {
        nume: rma.customer_name ?? null, telefon: rma.customer_phone_number != null ? String(rma.customer_phone_number) : null,
        adresa: [rma.customer_street, rma.customer_city, rma.customer_region].filter(Boolean).join(", ") || null,
        banca: rma.bank_name ?? null, iban: rma.bank_iban ?? null, titular: rma.bank_account_owner ?? null,
      } as never,
      creat_la_ei: dataLor(rma.created_date),
      actualizat_la: new Date().toISOString(),
    }, { onConflict: "business_id,altex_rma_id" });
    if (error) { esuate++; continue; }
    scrise++;
  }
  if (r.data.complet && esuate === 0 && scrise < RETURURI_PE_TRECERE) {
    await patchAltexConfig(admin, ctx.businessId, { retururi_citite_la: new Date(inceputMs).toISOString() });
  }
  return scrise;
}
