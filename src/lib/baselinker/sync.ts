import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { bucatiDeIduri } from "@/lib/supabase/id-chunks";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { impingeStoculPeCeleLalteCanale } from "@/lib/marketplace/stoc-pe-canale";
import { stareaDeAplicat } from "@/lib/marketplace/stare-fara-intoarcere";
import { applyStockPlan } from "@/lib/import/stock-feed/applier";
import type { StockChange } from "@/lib/import/stock-feed/types";
import { esteIdExtra } from "@/lib/orders/extras";
import { monedaComenzii } from "@/lib/orders/origin";
import { numarCuDiez } from "@/lib/orders/numar";
import { pluralRo } from "@/lib/utils/format";
import { combinatiiActiveUnice, comboStock, parseVariants } from "@/lib/storefront/variants";
import { identitateCombinatie } from "@/lib/okazii/articole";
import {
  adaugaComanda, comanda, comenzile, coletele, facturile, jurnalul, maiAvemCereri, paginaProduse, paginaStoc,
} from "./client";
import { citesteConfigulBaseLinker, configuratComplet, patchBaseLinkerConfig } from "./config";
import {
  COLOANE_COMANDA_BL, construiesteComandaBL, eComandaNoastra, type ComandaPentruBL, type LegaturaLinie, type MagazinPentruBL,
} from "./comanda-de-trimis";
import { canaleCareVandDirect, mesajCanaleDirecte, type SteaguriCanale } from "./canale";
import { anuntaBaseLinker } from "./notificari";
import { tintaPentru } from "./stari";
import { disponibilLaEi, hotarasteStocul, sigurantaDeMasa } from "./stoc";
import { eanNormal, potrivesteProdusele, type ArticolEdinio } from "./potrivire";
import { JURNAL_TIPURI, LIMITE_BASELINKER, type BaseLinkerConfig, type ComandaBL, type ProdusListaBL, type StocProdusBL } from "./types";

/**
 * Pasii automati ai integrarii BaseLinker, pe un magazin.
 *
 *   1. COMENZILE vitrinei, stampilate la plasare, pleaca la ei (`addOrder`). Dupa un raspuns nesigur (timp expirat,
 *      retea), comanda se CAUTA la ei dupa `extra_field_1` inainte de orice retrimitere: altfel ar fi aparut de doua
 *      ori, cu doua AWB-uri si doua facturi.
 *   2. OGLINDA: starea (prin harta omului), AWB-ul si factura se intorc. Jurnalul lor (`getJournalList`, ultimele
 *      3 zile, cand e pornit in contul lor) spune ce s-a schimbat; o recitire la 30 de minute prinde restul.
 *   3. STOCUL produselor legate urmeaza disponibilul lor (vezi `stoc.ts`, cele trei plase, si `canale.ts`).
 *   4. LEGAREA produselor dupa SKU si EAN, la conectare, la cerere si o data pe zi.
 *
 * ⚠ COTA LOR E A CONTULUI: 100 de cereri pe minut. Fiecare bucla se opreste cand socoteala locala spune ca s-a
 * ajuns aproape de prag (`maiAvemCereri`), iar ce ramane se face la trecerea urmatoare.
 */

type Db = SupabaseClient<Database>;

export interface ContextBaseLinker {
  businessId: string;
  token: string;
  config: BaseLinkerConfig;
  magazin: MagazinPentruBL;
  /** Marketplace-urile conectate DIRECT in Edinio, care vand (vezi `canale.ts`). */
  canaleDirecte: string[];
}

/** Contextul magazinului, sau `null` cand nu e conectat ori are tokenul refuzat. Arunca la o citire cazuta. */
export async function contextBaseLinker(admin: Db, businessId: string): Promise<ContextBaseLinker | null> {
  const config = await citesteConfigulBaseLinker(admin, businessId);
  if (!config?.connected || !config.token || config.needs_reconnect) return null;
  const { data, error } = await admin.from("store_settings")
    .select("vat_enabled, vat_rate, prices_include_vat, currency, emag:emag_config->connected, trendyol:trendyol_config->connected, aboutyou:aboutyou_config->connected, pepita:pepita_config->activ, okazii:okazii_config->connected, altex:altex_config->connected")
    .eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  const s = (data ?? {}) as unknown as SteaguriCanale & {
    vat_enabled?: boolean | null; vat_rate?: number | null; prices_include_vat?: boolean | null; currency?: string | null;
  };
  return {
    businessId, token: config.token, config,
    magazin: { vat_enabled: s.vat_enabled ?? false, vat_rate: Number(s.vat_rate ?? 0), prices_include_vat: s.prices_include_vat ?? true, moneda: s.currency || "RON" },
    canaleDirecte: canaleCareVandDirect(s),
  };
}

const acum = () => new Date().toISOString();

/**
 * Tokenul refuzat: integrarea se opreste pana la reconectare, iar omul afla o singura data (contextul nu se mai
 * construieste cat timp `needs_reconnect` e pus, deci nici anuntul nu se repeta).
 */
async function laRefuzDeChei(admin: Db, ctx: ContextBaseLinker, mesaj: string): Promise<void> {
  if (ctx.config.needs_reconnect) return;
  ctx.config.needs_reconnect = true;
  await patchBaseLinkerConfig(admin, ctx.businessId, { needs_reconnect: true, token_refuzat_la: acum() });
  await anuntaBaseLinker(admin, ctx.businessId, {
    titlu: "BaseLinker a refuzat tokenul",
    mesaj: "Până reconectezi contul (Integrări > BaseLinker), comenzile noi rămân în Edinio, cele deja marcate așteaptă, "
      + `iar stocul nu se mai citește. Răspunsul lor: ${mesaj}`,
    severitate: "error",
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Legatura fiecarei linii cu catalogul lor, pe acelasi indice; `null` = nelegata (sau extraoptiune). */
export async function legaturileLiniilor(admin: Db, businessId: string, items: unknown): Promise<(LegaturaLinie | null)[]> {
  const linii = (Array.isArray(items) ? items : []) as { product_id?: unknown; variant_title?: unknown }[];
  const iduri = [...new Set(linii.map((l) => l?.product_id).filter((x): x is string => typeof x === "string" && !esteIdExtra(x) && /^[0-9a-f-]{36}$/i.test(x)))];
  if (iduri.length === 0) return linii.map(() => null);
  const [{ data: produse, error: eP }, { data: leg, error: eL }] = await Promise.all([
    admin.from("products").select("id, page_sections").eq("business_id", businessId).in("id", iduri),
    admin.from("baselinker_legaturi").select("product_id, identitate, bl_product_id, bl_variant_id, sku, ean").eq("business_id", businessId).in("product_id", iduri),
  ]);
  if (eP) throw eP;
  if (eL) throw eL;
  const pagini = new Map(((produse ?? []) as { id: string; page_sections: unknown }[]).map((p) => [p.id, p.page_sections]));
  const peCheie = new Map(((leg ?? []) as { product_id: string; identitate: string; bl_product_id: number; bl_variant_id: number; sku: string | null; ean: string | null }[])
    .map((l) => [`${l.product_id}|${l.identitate}`, l]));
  return linii.map((l) => {
    const pid = typeof l?.product_id === "string" ? l.product_id : "";
    if (!pid || esteIdExtra(pid)) return null;
    const titlu = typeof l.variant_title === "string" ? l.variant_title.trim() : "";
    let identitate = "";
    if (titlu) {
      const combo = (parseVariants(pagini.get(pid))?.combinations ?? []).find((c) => c?.title === titlu);
      if (!combo) return null;
      identitate = identitateCombinatie(combo);
    }
    const x = peCheie.get(`${pid}|${identitate}`);
    return x ? { blProductId: Number(x.bl_product_id), blVariantId: Number(x.bl_variant_id) || 0, sku: x.sku, ean: x.ean } : null;
  });
}

type RaspunsCautare = { ok: true; data: number | null } | { ok: false; verdict: "chei" | "refuz" | "trecatoare"; mesaj: string };

/**
 * Comanda noastra la ei, dupa `extra_field_1`; `null` = nu e acolo.
 *
 * Filtrul cel mai ingust care se poate: emailul clientului (campul lor are 50 de caractere; unul mai lung nu s-ar
 * potrivi niciodata), altfel sursa comenzilor noastre, altfel doar data. Data e cea a comenzii (`date_add`, trimisa
 * de noi), deci fereastra porneste cu o ora inaintea ei.
 */
export async function cautaComandaLaEi(
  ctx: ContextBaseLinker, o: { order_number: string | number; created_at: string; customer_email: string | null },
): Promise<RaspunsCautare> {
  const de = Math.floor((Date.parse(o.created_at) || Date.now()) / 1000) - 3600;
  const email = (o.customer_email ?? "").trim();
  const filtru: Record<string, unknown> = {
    date_from: de, get_unconfirmed_orders: true,
    ...(email && email.length <= 50 ? { filter_email: email }
      : ctx.config.sursa_id ? { filter_order_source: "personal", filter_order_source_id: ctx.config.sursa_id } : {}),
  };
  const pagini = email && email.length <= 50 ? 3 : 10;
  let idDe: number | undefined;
  for (let pagina = 0; pagina < pagini; pagina++) {
    const r = await comenzile(ctx.token, { ...filtru, ...(idDe ? { id_from: idDe } : {}) });
    if (!r.ok) return { ok: false, verdict: r.verdict, mesaj: r.mesaj };
    const gasita = r.data.find((c) => eComandaNoastra(c.extra_field_1, o.order_number, ctx.businessId));
    if (gasita) return { ok: true, data: Number(gasita.order_id) };
    if (r.data.length < 100) return { ok: true, data: null };
    idDe = Math.max(...r.data.map((c) => Number(c.order_id))) + 1;
  }
  return { ok: true, data: null };
}

/**
 * PLASA: comenzile stampilate fara rand de evidenta.
 *
 * Declansatorul `hub_baselinker_marcheaza` isi inghite erorile (o comanda nu cade din cauza integrarii). Dar o
 * comanda stampilata fara rand n-ar fi plecat niciodata, iar stampila ar fi oprit si factura, si AWB-ul din Edinio:
 * ar fi ramas a nimanui. Ca la easySales (`easysales_plasa_legaturilor`), cronul ii face randul. Intoarce cate.
 */
export async function plasaEvidentei(admin: Db, ctx: ContextBaseLinker): Promise<number> {
  const { data, error } = await admin.from("orders").select("id, status, payment_status, payment_method")
    .eq("business_id", ctx.businessId).eq("order_source->baselinker->>stapan", "baselinker")
    .in("status", ["pending", "confirmed", "processing"])
    .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString()).limit(500);
  if (error) throw error;
  const comenzi = (data ?? []) as { id: string; status: string; payment_status: string | null; payment_method: string | null }[];
  if (comenzi.length === 0) return 0;
  const existente = new Set<string>();
  for (const bucata of bucatiDeIduri(comenzi.map((o) => o.id))) {
    const { data: r, error: e } = await admin.from("baselinker_comenzi").select("order_id").eq("business_id", ctx.businessId).in("order_id", bucata);
    if (e) throw e;
    for (const x of (r ?? []) as { order_id: string | null }[]) if (x.order_id) existente.add(x.order_id);
  }
  let reparate = 0;
  for (const o of comenzi) {
    if (existente.has(o.id)) continue;
    /* Aceeasi regula ca declansatorul: online neincasata asteapta plata; rambursul (si lipsa metodei) pleaca. */
    const ramburs = ["", "cash_on_delivery", "ramburs"].includes((o.payment_method ?? "").trim().toLowerCase());
    const stare = !ramburs && o.payment_status !== "paid" ? "asteapta_plata" : "de_trimis";
    const { error: eI } = await admin.from("baselinker_comenzi").upsert({ business_id: ctx.businessId, order_id: o.id, stare }, { onConflict: "business_id,order_id", ignoreDuplicates: true });
    if (!eI) reparate++;
  }
  if (reparate) await logError({ action: "baselinker/plasa", severity: "warning", businessId: ctx.businessId, message: `${reparate} comenzi stampilate n-aveau rand de evidenta; l-am facut` });
  return reparate;
}

export interface RezultatTrimitere { trimise: number; refuzate: number; amanate: number }

const RECUPERARE_DUPA_MS = 2 * 60_000;
const RETRIMITERE_DUPA_MS = 10 * 60_000;
/**
 * Cate cicluri nesigure (trimisa, raspuns pierdut, negasita la ei, retrimisa) are o comanda inainte sa se opreasca la
 * om. Fara plafon, un refuz luat drept trecator s-ar fi reluat la nesfarsit, cu patru cereri la fiecare ciclu.
 */
const CICLURI_NESIGURE_MAXIM = 6;

async function anuntaComandaRefuzata(admin: Db, ctx: ContextBaseLinker, orderId: string, numar: string | number, motiv: string): Promise<void> {
  await anuntaBaseLinker(admin, ctx.businessId, {
    titlu: `Comanda ${numarCuDiez(numar)} n-a plecat în BaseLinker`,
    mesaj: `${motiv} Corecteaz-o și apasă „Retrimite”, sau preia-o în Edinio, din pagina comenzii.`,
    detalii: { orderId },
  });
}

/** Rezumatul din panou: cate comenzi au nevoie de om. Se scrie numai cand se schimba. */
async function rezumatulComenzilor(admin: Db, ctx: ContextBaseLinker): Promise<void> {
  const { count, error } = await admin.from("baselinker_comenzi").select("id", { count: "exact", head: true })
    .eq("business_id", ctx.businessId).eq("stare", "eroare");
  if (error) return;
  const text = count ? `${pluralRo(count, "comandă are", "comenzi au")} nevoie de atenție: n-au plecat sau nu mai sunt în BaseLinker.` : null;
  if (text === (ctx.config.comenzi_eroare ?? null)) return;
  if (await patchBaseLinkerConfig(admin, ctx.businessId, { comenzi_eroare: text })) ctx.config.comenzi_eroare = text;
}

export async function trimiteComenzile(admin: Db, ctx: ContextBaseLinker, limita = 8): Promise<RezultatTrimitere> {
  const rez: RezultatTrimitere = { trimise: 0, refuzate: 0, amanate: 0 };
  if (!configuratComplet(ctx.config)) return rez;

  /* ── a. Raspunsurile nesigure: se cauta comanda la ei inainte de orice retrimitere. ── */
  const { data: nesigure, error: eN } = await admin.from("baselinker_comenzi").select("id, order_id, cautari, incercari, in_curs_la")
    .eq("business_id", ctx.businessId).eq("stare", "in_curs").not("order_id", "is", null)
    .lt("in_curs_la", new Date(Date.now() - RECUPERARE_DUPA_MS).toISOString()).order("in_curs_la", { ascending: true }).limit(5);
  if (eN) throw eN;
  for (const n of (nesigure ?? []) as { id: string; order_id: string; cautari: number; incercari: number; in_curs_la: string | null }[]) {
    if (ctx.config.needs_reconnect || !maiAvemCereri(ctx.token)) return rez;
    const { data: o, error } = await admin.from("orders").select("order_number, created_at, customer_email")
      .eq("id", n.order_id).eq("business_id", ctx.businessId).maybeSingle();
    if (error || !o) continue;
    const g = await cautaComandaLaEi(ctx, o as { order_number: string; created_at: string; customer_email: string | null });
    if (!g.ok) {
      if (g.verdict === "chei") { await laRefuzDeChei(admin, ctx, g.mesaj); return rez; }
      continue;
    }
    if (g.data) {
      const { data: prinsa } = await admin.from("baselinker_comenzi")
        .update({ stare: "trimisa", bl_order_id: g.data, trimisa_la: acum(), in_curs_la: null, cautari: 0, eroare: null, actualizat_la: acum() })
        .eq("id", n.id).eq("stare", "in_curs").select("id");
      if (prinsa?.length) rez.trimise++;
      continue;
    }
    /* Doua cautari goale si zece minute trecute: n-a ajuns la ei, deci se poate trimite din nou. */
    const vechime = Date.now() - Date.parse(n.in_curs_la ?? "");
    const cautari = n.cautari + 1;
    await admin.from("baselinker_comenzi").update(
      cautari >= 2 && vechime >= RETRIMITERE_DUPA_MS
        ? { stare: "de_trimis", cautari: 0, in_curs_la: null, incercari: n.incercari + 1, actualizat_la: acum() }
        : { cautari, actualizat_la: acum() },
    ).eq("id", n.id).eq("stare", "in_curs");
  }

  /* ── b. Cele gata de plecare, revendicate una cate una (o alta rulare nu le ia pe aceleasi). ── */
  const { data: deTrimis, error: eD } = await admin.from("baselinker_comenzi").select("id, order_id, incercari")
    .eq("business_id", ctx.businessId).eq("stare", "de_trimis").not("order_id", "is", null)
    .order("creat_la", { ascending: true }).limit(limita);
  if (eD) throw eD;
  for (const d of (deTrimis ?? []) as { id: string; order_id: string; incercari: number }[]) {
    /* Cota lor se pastreaza si pentru ecranele omului: ce ramane, pleaca la trecerea urmatoare (nerevendicat). */
    if (ctx.config.needs_reconnect || !maiAvemCereri(ctx.token)) break;
    if (d.incercari >= CICLURI_NESIGURE_MAXIM) {
      const { data: oprita } = await admin.from("baselinker_comenzi")
        .update({ stare: "eroare", eroare: `N-a putut pleca după ${d.incercari} încercări fără răspuns sigur de la BaseLinker. Verifică dacă e acolo, apoi retrimite-o sau preia-o în Edinio.`, actualizat_la: acum() })
        .eq("id", d.id).eq("stare", "de_trimis").select("id");
      if (oprita?.length) {
        const { data: o } = await admin.from("orders").select("order_number").eq("id", d.order_id).eq("business_id", ctx.businessId).maybeSingle();
        await anuntaComandaRefuzata(admin, ctx, d.order_id, (o as { order_number?: string } | null)?.order_number ?? "?", "BaseLinker n-a răspuns sigur la mai multe trimiteri.");
      }
      rez.refuzate++;
      continue;
    }
    const { data: luata } = await admin.from("baselinker_comenzi").update({ stare: "in_curs", in_curs_la: acum(), cautari: 0, actualizat_la: acum() })
      .eq("id", d.id).eq("stare", "de_trimis").select("id");
    if (!luata?.length) continue;
    const elibereaza = () => admin.from("baselinker_comenzi").update({ stare: "de_trimis", in_curs_la: null, actualizat_la: acum() }).eq("id", d.id).eq("stare", "in_curs");
    const inchide = (stare: "preluata" | "anulata") => admin.from("baselinker_comenzi").update({ stare, in_curs_la: null, actualizat_la: acum() }).eq("id", d.id).eq("stare", "in_curs");

    const { data: o, error: eO } = await admin.from("orders").select(COLOANE_COMANDA_BL).eq("id", d.order_id).eq("business_id", ctx.businessId).maybeSingle();
    if (eO) { await elibereaza(); rez.amanate++; continue; }
    if (!o) { await inchide("anulata"); continue; }
    const comandaEdinio = o as unknown as ComandaPentruBL & { order_source: unknown; status: string };
    /* Preluata intre timp in Edinio: nu mai pleaca. */
    if ((comandaEdinio.order_source as { baselinker?: { stapan?: string } } | null)?.baselinker?.stapan !== "baselinker") {
      await inchide("preluata");
      continue;
    }
    /* Anulata intre timp (declansatorul o prinde, dar nu si pe cea revendicata chiar atunci). */
    if (comandaEdinio.status === "cancelled" || comandaEdinio.status === "refunded") {
      await inchide("anulata");
      continue;
    }
    let legaturi: (LegaturaLinie | null)[];
    try { legaturi = await legaturileLiniilor(admin, ctx.businessId, comandaEdinio.items); } catch {
      await elibereaza();
      rez.amanate++;
      continue;
    }
    const magazin = { ...ctx.magazin, moneda: monedaComenzii(comandaEdinio.order_source) ?? ctx.magazin.moneda };
    const setari = {
      statusNouId: ctx.config.status_nou_id!, sursaId: ctx.config.sursa_id, depozitIntern: ctx.config.depozit_intern, businessId: ctx.businessId,
    };
    let m = construiesteComandaBL(comandaEdinio, magazin, legaturi, setari, { reduceriInPreturi: ctx.config.reduceri_in_preturi === true });
    if (m.fel === "refuz") {
      const { data: prinsa } = await admin.from("baselinker_comenzi")
        .update({ stare: "eroare", eroare: m.mesaj.slice(0, 500), in_curs_la: null, incercari: d.incercari + 1, actualizat_la: acum() })
        .eq("id", d.id).eq("stare", "in_curs").select("id");
      if (prinsa?.length) await anuntaComandaRefuzata(admin, ctx, d.order_id, comandaEdinio.order_number, m.mesaj);
      rez.refuzate++;
      continue;
    }
    let r = await adaugaComanda(ctx.token, m.parametri);
    /*
     * ⚠ REZERVA PENTRU REDUCERI: documentatia lor nu spune daca `addOrder` primeste linii cu pret negativ. Un refuz
     * (au spus NU, deci comanda nu exista la ei) pe o comanda cu asemenea linii se incearca o data cu reducerile topite
     * in preturi; daca asa trece, magazinul tine minte forma (fara o cerere refuzata la fiecare comanda).
     */
    if (!r.ok && r.verdict === "refuz" && m.areLiniiNegative && !ctx.config.reduceri_in_preturi) {
      const topita = construiesteComandaBL(comandaEdinio, magazin, legaturi, setari, { reduceriInPreturi: true });
      if (topita.fel === "gata") {
        const a2 = await adaugaComanda(ctx.token, topita.parametri);
        if (a2.ok) {
          if (await patchBaseLinkerConfig(admin, ctx.businessId, { reduceri_in_preturi: true })) ctx.config.reduceri_in_preturi = true;
          await logError({ action: "baselinker/comenzi", severity: "info", businessId: ctx.businessId, message: `liniile cu pret negativ refuzate (${r.mesaj}); reducerile pleaca de acum topite in preturi` });
          m = topita;
        }
        r = a2;
      }
    }
    if (r.ok) {
      await admin.from("baselinker_comenzi").update({
        stare: "trimisa", bl_order_id: r.data.order_id, trimisa_la: acum(), in_curs_la: null, cautari: 0,
        eroare: m.avertismente.length ? m.avertismente.join(" ").slice(0, 500) : null, actualizat_la: acum(),
      }).eq("id", d.id).eq("stare", "in_curs");
      rez.trimise++;
      continue;
    }
    if (r.verdict === "chei" || r.cod === "LIMITA_LOCALA") {
      /* Tokenul refuzat sau socoteala noastra: cererea sigur n-a ajuns la ei, deci comanda se poate trimite iar. */
      await elibereaza();
      if (r.verdict === "chei") await laRefuzDeChei(admin, ctx, r.mesaj);
      rez.amanate++;
      break;
    }
    if (r.verdict === "refuz") {
      const { data: prinsa } = await admin.from("baselinker_comenzi")
        .update({ stare: "eroare", eroare: r.mesaj.slice(0, 500), in_curs_la: null, incercari: d.incercari + 1, actualizat_la: acum() })
        .eq("id", d.id).eq("stare", "in_curs").select("id");
      if (prinsa?.length) await anuntaComandaRefuzata(admin, ctx, d.order_id, comandaEdinio.order_number, `BaseLinker a răspuns: ${r.mesaj}`);
      rez.refuzate++;
      continue;
    }
    /* Raspuns nesigur: ramane `in_curs`, iar pasul a. o cauta la ei inainte de orice retrimitere. */
    await admin.from("baselinker_comenzi").update({ eroare: r.mesaj.slice(0, 500), actualizat_la: acum() }).eq("id", d.id).eq("stare", "in_curs");
    rez.amanate++;
  }
  await rezumatulComenzilor(admin, ctx);
  return rez;
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. OGLINDA: starea, AWB-ul si factura
   ═══════════════════════════════════════════════════════════════════════════ */

const RECITIRE_MS = 30 * 60_000;
/** Comenzile mai vechi de atat nu se mai recitesc periodic (jurnalul le prinde, daca se schimba). */
const RECITIRE_PANA_LA_ZILE = 60;
const JURNAL_PE_TRECERE = 40;
const MESAJ_DISPARUTA = "Comanda nu mai există în BaseLinker (ștearsă sau unită cu alta acolo). Preia-o în Edinio ca s-o procesezi de aici.";

export interface RandTrimis {
  id: string;
  order_id: string | null;
  bl_order_id: number | null;
  stare: string;
  status_bl: number | null;
  awb: string | null;
  curier: string | null;
  factura_nr: string | null;
  cautari: number;
}

const COLOANE_RAND = "id, order_id, bl_order_id, stare, status_bl, awb, curier, factura_nr, cautari";

export async function aplicaComandaCitita(
  admin: Db, ctx: ContextBaseLinker, rand: RandTrimis, c: ComandaBL | null, semne: { factura: boolean } = { factura: false },
): Promise<"ok" | "reincearca"> {
  if (!rand.order_id) return "ok";
  const { data: o, error } = await admin.from("orders").select("status, order_number, payment_status, payment_method")
    .eq("id", rand.order_id).eq("business_id", ctx.businessId).maybeSingle();
  if (error) return "reincearca";
  if (!o) return "ok";
  const comandaEdinio = o as { status: string; order_number: string | number; payment_status: string | null; payment_method: string | null };

  /* ⚠ Doua citiri goale la rand, nu una: o lipsa de-o clipa nu trebuie sa scoata comanda din fluxul ei. */
  if (!c) {
    if (rand.stare === "eroare") return "ok";
    if (rand.cautari < 1) {
      await admin.from("baselinker_comenzi").update({ cautari: rand.cautari + 1, ultima_citire: acum(), actualizat_la: acum() })
        .eq("id", rand.id).eq("stare", rand.stare);
      return "ok";
    }
    const { data: prinsa } = await admin.from("baselinker_comenzi")
      .update({ stare: "eroare", eroare: MESAJ_DISPARUTA, cautari: 0, ultima_citire: acum(), actualizat_la: acum() })
      .eq("id", rand.id).eq("stare", rand.stare).select("id");
    if (prinsa?.length) {
      await anuntaBaseLinker(admin, ctx.businessId, {
        titlu: `Comanda ${numarCuDiez(comandaEdinio.order_number)} nu mai există în BaseLinker`,
        mesaj: MESAJ_DISPARUTA, detalii: { orderId: rand.order_id, bl: rand.bl_order_id },
      });
    }
    return "ok";
  }

  const awb = (c.delivery_package_nr ?? "").trim() || null;
  const statusId = Number(c.order_status_id) || null;
  const tinta = tintaPentru(statusId, ctx.config.harta_stari);
  const petic: Record<string, unknown> = {
    status_bl: statusId, awb, cautari: 0, ultima_citire: acum(), actualizat_la: acum(),
  };
  /* AWB nou: coletul lui, pentru adresa de urmarire si curierul real (la brokeri, `courier_other_name`). */
  if (awb && awb !== rand.awb) {
    petic.curier = (c.delivery_package_module ?? "").trim() || null;
    petic.tracking_url = null;
    const p = await coletele(ctx.token, Number(c.order_id));
    if (p.ok) {
      const colet = p.data.find((x) => (x.courier_package_nr ?? "").trim() === awb) ?? null;
      if (colet) {
        petic.tracking_url = (colet.tracking_url ?? "").trim() || null;
        const real = (colet.courier_other_name ?? "").trim();
        if (real) petic.curier = real;
      }
    }
  } else if (!awb) {
    petic.curier = null;
    petic.tracking_url = null;
  }
  /* Factura: cand jurnalul spune ca s-a emis una, sau cand comanda tocmai a plecat ori a ajuns. */
  const schimbata = statusId !== rand.status_bl;
  if (!rand.factura_nr && (semne.factura || (schimbata && (tinta === "shipped" || tinta === "delivered")))) {
    const f = await facturile(ctx.token, Number(c.order_id));
    if (f.ok) {
      const buna = f.data.find((x) => (x.type ?? "normal") !== "correcting") ?? null;
      if (buna) { petic.factura_nr = buna.number ?? null; petic.factura_id = Number(buna.invoice_id) || null; }
    }
  }
  /* Finala la ei: iese din recitirea periodica. Redeschisa la ei: intra inapoi. Gasita din nou: iese din eroare. */
  petic.stare = tinta === "delivered" || tinta === "cancelled" ? "inchisa" : "trimisa";
  if (rand.stare === "eroare") petic.eroare = null;
  const { data: prinsa } = await admin.from("baselinker_comenzi").update(petic as never).eq("id", rand.id).eq("stare", rand.stare).select("id");
  /* Randul s-a schimbat intre timp (preluata in Edinio): starea ei nu mai vine de la ei. */
  if (!prinsa?.length) return "ok";

  if (!tinta) return "ok";
  const deAplicat = stareaDeAplicat(comandaEdinio.status, tinta);
  if (!deAplicat) return "ok";
  const plecata = comandaEdinio.status === "shipped" || comandaEdinio.status === "delivered";
  const tr = await tranzitieComandaMarketplace(admin, {
    orderId: rand.order_id, businessId: ctx.businessId, status: deAplicat, sursa: "baselinker",
    /* ⚠ Anularea pune marfa inapoi pe raft numai daca n-a plecat; un colet anulat pe drum se intoarce ca retur. */
    elibereazaStoc: deAplicat === "cancelled" && !plecata,
    ...(awb && (deAplicat === "shipped" || deAplicat === "delivered") ? { campuriSuplimentare: { tracking_number: awb } } : {}),
  });
  if (tr === "ok" && deAplicat === "cancelled") {
    try {
      const { raporteazaRambursareaGa4 } = await import("@/lib/orders/ga4-comanda");
      await raporteazaRambursareaGa4(rand.order_id, admin);
    } catch (e) {
      await logError({ action: "baselinker/ga4", severity: "info", businessId: ctx.businessId, message: (e as Error).message, details: { orderId: rand.order_id } });
    }
    const ramburs = ["cash_on_delivery", "ramburs"].includes((comandaEdinio.payment_method ?? "").toLowerCase());
    if (comandaEdinio.payment_status === "paid" && !ramburs) {
      await anuntaBaseLinker(admin, ctx.businessId, {
        titlu: `Comanda ${numarCuDiez(comandaEdinio.order_number)} a fost anulată în BaseLinker`,
        mesaj: "Comanda era plătită online: banii NU s-au întors automat. Rambursează plata din procesatorul de plăți.",
        severitate: "error", detalii: { orderId: rand.order_id },
      });
    }
  }
  return tr === "reincearca" ? "reincearca" : "ok";
}

export async function oglindaComenzilor(admin: Db, ctx: ContextBaseLinker, limita = 15): Promise<number> {
  /* Jurnalul lor: ce comenzi s-au schimbat. E al contului intreg, deci se pastreaza numai comenzile noastre. */
  const schimbate = new Set<number>();
  const cuFactura = new Set<number>();
  let ultim = ctx.config.jurnal_ultimul_id ?? 0;
  for (let pagina = 0; pagina < 3; pagina++) {
    if (!maiAvemCereri(ctx.token)) break;
    const j = await jurnalul(ctx.token, ultim || undefined, Object.values(JURNAL_TIPURI));
    if (!j.ok) {
      if (j.verdict === "chei") { await laRefuzDeChei(admin, ctx, j.mesaj); return 0; }
      break;
    }
    let nou = ultim;
    for (const e of j.data) {
      const idLog = Number(e.log_id ?? e.id) || 0;
      /* `last_log_id` poate fi inclusiv: evenimentul deja vazut nu se numara a doua oara. */
      if (idLog && idLog <= ultim) continue;
      const id = Number(e.order_id);
      if (Number.isSafeInteger(id) && id > 0) {
        schimbate.add(id);
        if (Number(e.log_type) === JURNAL_TIPURI.factura) cuFactura.add(id);
      }
      nou = Math.max(nou, idLog);
    }
    if (nou <= ultim) break;
    ultim = nou;
    if (j.data.length < 100) break;
  }
  if (ultim > (ctx.config.jurnal_ultimul_id ?? 0) && await patchBaseLinkerConfig(admin, ctx.businessId, { jurnal_ultimul_id: ultim })) {
    ctx.config.jurnal_ultimul_id = ultim;
  }

  const randuri: RandTrimis[] = [];
  if (schimbate.size) {
    for (const bucata of bucatiDeIduri([...schimbate], 200)) {
      const { data, error } = await admin.from("baselinker_comenzi").select(COLOANE_RAND)
        .eq("business_id", ctx.businessId).in("bl_order_id", bucata).in("stare", ["trimisa", "inchisa", "eroare"]);
      if (error) throw error;
      randuri.push(...((data ?? []) as RandTrimis[]));
    }
  }
  /* Ce s-a schimbat intai, apoi cele citite demult (fara cele inchise si fara cele foarte vechi). */
  const deLaJurnal = randuri.slice(0, JURNAL_PE_TRECERE);
  if (randuri.length > JURNAL_PE_TRECERE) {
    await logError({ action: "baselinker/oglinda", severity: "info", businessId: ctx.businessId, message: `${randuri.length - JURNAL_PE_TRECERE} comenzi schimbate raman pentru recitirea periodica` });
  }
  const { data: vechi, error: eV } = await admin.from("baselinker_comenzi").select(COLOANE_RAND)
    .eq("business_id", ctx.businessId).eq("stare", "trimisa")
    .gt("trimisa_la", new Date(Date.now() - RECITIRE_PANA_LA_ZILE * 86_400_000).toISOString())
    .or(`ultima_citire.is.null,ultima_citire.lt.${new Date(Date.now() - RECITIRE_MS).toISOString()}`)
    .order("ultima_citire", { ascending: true, nullsFirst: true }).limit(limita);
  if (eV) throw eV;
  const vazute = new Set(deLaJurnal.map((r) => r.id));
  const deCitit = [...deLaJurnal, ...((vechi ?? []) as RandTrimis[]).filter((r) => !vazute.has(r.id))];

  let citite = 0;
  for (const r of deCitit) {
    if (!r.bl_order_id) continue;
    if (ctx.config.needs_reconnect || !maiAvemCereri(ctx.token)) break;
    const c = await comanda(ctx.token, Number(r.bl_order_id));
    if (!c.ok) {
      if (c.verdict === "chei") { await laRefuzDeChei(admin, ctx, c.mesaj); break; }
      continue;
    }
    await aplicaComandaCitita(admin, ctx, r, c.data, { factura: cuFactura.has(Number(r.bl_order_id)) });
    citite++;
  }
  await rezumatulComenzilor(admin, ctx);
  return citite;
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. STOCUL
   ═══════════════════════════════════════════════════════════════════════════ */

const PAGINI_MAXIM = 40;
const FEREASTRA_VANZARE_MS = 15 * 60_000;

interface RandLegatura {
  id: string;
  product_id: string;
  identitate: string;
  combinatie: string;
  bl_product_id: number;
  bl_variant_id: number;
  sku: string | null;
  stoc_bl: number | null;
}

async function toateLegaturile(admin: Db, businessId: string): Promise<RandLegatura[]> {
  const out: RandLegatura[] = [];
  let dupa: string | null = null;
  for (let i = 0; i < 100; i++) {
    let q = admin.from("baselinker_legaturi").select("id, product_id, identitate, combinatie, bl_product_id, bl_variant_id, sku, stoc_bl")
      .eq("business_id", businessId).order("id").limit(1000);
    if (dupa) q = q.gt("id", dupa);
    const { data, error } = await q;
    if (error) throw error;
    const r = (data ?? []) as RandLegatura[];
    out.push(...r);
    if (r.length < 1000) break;
    dupa = r[r.length - 1].id;
  }
  return out;
}

/**
 * Cantitatile din comenzile vitrinei care NU sunt inca la ei (de scazut din disponibilul lor), si articolele din
 * comenzile trimise de curand (a caror crestere asteapta), pe articol (`produs|identitate`).
 */
async function cantitatiInAsteptare(admin: Db, businessId: string): Promise<{ inAsteptare: Map<string, number>; recente: Set<string> }> {
  const inAsteptare = new Map<string, number>();
  const recente = new Set<string>();
  const stareA = new Map<string, string>();
  const prag = new Date(Date.now() - FEREASTRA_VANZARE_MS).toISOString();
  let dupa: string | null = null;
  for (let i = 0; i < 20; i++) {
    let q = admin.from("baselinker_comenzi").select("id, order_id, stare")
      .eq("business_id", businessId).not("order_id", "is", null)
      .or(`stare.in.(asteapta_plata,de_trimis,in_curs),and(stare.eq.trimisa,trimisa_la.gt.${prag})`)
      .order("id").limit(1000);
    if (dupa) q = q.gt("id", dupa);
    const { data, error } = await q;
    if (error) throw error;
    const r = (data ?? []) as { id: string; order_id: string; stare: string }[];
    for (const x of r) stareA.set(x.order_id, x.stare);
    if (r.length < 1000) break;
    dupa = r[r.length - 1].id;
  }
  if (stareA.size === 0) return { inAsteptare, recente };

  /* Intai comenzile, apoi produsele lor intr-o singura trecere (nu cate o citire pe comanda). */
  const comenzi: { id: string; items: unknown; status: string }[] = [];
  for (const bucata of bucatiDeIduri([...stareA.keys()])) {
    const { data, error } = await admin.from("orders").select("id, items, status").eq("business_id", businessId).in("id", bucata);
    if (error) throw error;
    comenzi.push(...((data ?? []) as { id: string; items: unknown; status: string }[]));
  }
  const linii = (o: { items: unknown }) => (Array.isArray(o.items) ? o.items : []) as { product_id?: unknown; variant_title?: unknown; quantity?: unknown }[];
  const ids = [...new Set(comenzi.flatMap((o) => linii(o).map((l) => l.product_id)).filter((x): x is string => typeof x === "string" && !esteIdExtra(x)))];
  const pagini = new Map<string, unknown>();
  for (const bucata of bucatiDeIduri(ids)) {
    const { data, error } = await admin.from("products").select("id, page_sections").eq("business_id", businessId).in("id", bucata);
    if (error) throw error;
    for (const p of (data ?? []) as { id: string; page_sections: unknown }[]) pagini.set(p.id, p.page_sections);
  }
  for (const o of comenzi) {
    if (o.status === "cancelled" || o.status === "refunded") continue;
    const stare = stareA.get(o.id);
    for (const l of linii(o)) {
      const pid = typeof l.product_id === "string" ? l.product_id : "";
      if (!pid || esteIdExtra(pid)) continue;
      const titlu = typeof l.variant_title === "string" ? l.variant_title.trim() : "";
      let identitate = "";
      if (titlu) {
        const combo = (parseVariants(pagini.get(pid))?.combinations ?? []).find((c) => c?.title === titlu);
        if (!combo) continue;
        identitate = identitateCombinatie(combo);
      }
      const cheie = `${pid}|${identitate}`;
      if (stare === "trimisa") recente.add(cheie);
      else inAsteptare.set(cheie, (inAsteptare.get(cheie) ?? 0) + Math.max(0, Math.floor(Number(l.quantity) || 0)));
    }
  }
  return { inAsteptare, recente };
}

export interface RezultatStoc { schimbate: number; amanate: number; faraDate: number; faraEvidenta: number; oprit: string | null }

/** Scrie motivul opririi si il anunta, o singura data pe motiv. */
async function oprireStoc(admin: Db, ctx: ContextBaseLinker, mesaj: string, anunta: boolean, extra: Record<string, unknown> = {}): Promise<void> {
  const nou = ctx.config.stoc_eroare !== mesaj;
  await patchBaseLinkerConfig(admin, ctx.businessId, { stoc_eroare: mesaj, ...extra });
  ctx.config.stoc_eroare = mesaj;
  if (nou && anunta) {
    await anuntaBaseLinker(admin, ctx.businessId, { titlu: "Stocul din BaseLinker nu s-a aplicat", mesaj, severitate: "error" });
  }
}

export async function aplicaStoculDinBaseLinker(admin: Db, ctx: ContextBaseLinker): Promise<RezultatStoc> {
  const rez: RezultatStoc = { schimbate: 0, amanate: 0, faraDate: 0, faraEvidenta: 0, oprit: null };
  if (!ctx.config.stoc_activ || !ctx.config.inventory_id || !ctx.config.depozit) return rez;

  /* ⚠ Marketplace-urile conectate direct: vanzarile lor nu ajung in BaseLinker (vezi `canale.ts`). */
  if (ctx.canaleDirecte.length) {
    await oprireStoc(admin, ctx, mesajCanaleDirecte(ctx.canaleDirecte), true);
    rez.oprit = "canale-directe";
    return rez;
  }
  const legaturi = await toateLegaturile(admin, ctx.businessId);
  if (legaturi.length === 0) return rez;

  /* Stocul lor, pagina cu pagina (1000 de produse pe pagina, cu variantele lor). Partial NU se aplica. */
  const stoc = new Map<number, StocProdusBL>();
  for (let pagina = 1; pagina <= PAGINI_MAXIM; pagina++) {
    const r = await paginaStoc(ctx.token, ctx.config.inventory_id, pagina);
    if (!r.ok) {
      if (r.verdict === "chei") { await laRefuzDeChei(admin, ctx, r.mesaj); rez.oprit = r.mesaj; return rez; }
      /* O cadere trecatoare se reia singura; un refuz (catalog sters, depozit disparut) il afla omul. */
      await oprireStoc(admin, ctx, `Stocul nu s-a putut citi: ${r.mesaj}`, r.verdict === "refuz");
      rez.oprit = r.mesaj;
      return rez;
    }
    for (const p of r.data) stoc.set(Number(p.product_id), p);
    if (r.data.length < LIMITE_BASELINKER.pePagina) break;
    if (pagina === PAGINI_MAXIM) {
      await oprireStoc(admin, ctx, `Catalogul din BaseLinker are peste ${PAGINI_MAXIM * LIMITE_BASELINKER.pePagina} de produse; stocul nu s-a aplicat.`, true);
      rez.oprit = "catalog-prea-mare";
      return rez;
    }
  }

  const { inAsteptare, recente } = await cantitatiInAsteptare(admin, ctx.businessId);
  const iduri = [...new Set(legaturi.map((l) => l.product_id))];
  const produse = new Map<string, { id: string; name: string; stock_quantity: number | null; track_inventory: boolean; page_sections: unknown }>();
  for (const bucata of bucatiDeIduri(iduri)) {
    const { data, error } = await admin.from("products").select("id, name, stock_quantity, track_inventory, page_sections").eq("business_id", ctx.businessId).in("id", bucata);
    if (error) throw error;
    for (const p of (data ?? []) as { id: string; name: string; stock_quantity: number | null; track_inventory: boolean; page_sections: unknown }[]) produse.set(p.id, p);
  }

  const schimbari: StockChange[] = [];
  const legaturaRandului = new Map<number, string>();
  const citite: { id: string; stoc: number | null }[] = [];
  for (const l of legaturi) {
    const p = produse.get(l.product_id);
    if (!p) continue;
    const disponibil = disponibilLaEi(stoc.get(Number(l.bl_product_id)), ctx.config.depozit, Number(l.bl_variant_id) || 0);
    citite.push({ id: l.id, stoc: disponibil });
    if (disponibil == null) { rez.faraDate++; continue; }
    if (!p.track_inventory) { rez.faraEvidenta++; continue; }
    const cheie = `${l.product_id}|${l.identitate}`;
    let curent: number | null = p.stock_quantity;
    let combo: { id: string; sku?: string; title: string } | null = null;
    if (l.identitate) {
      const c = combinatiiActiveUnice(parseVariants(p.page_sections)).find((x) => identitateCombinatie(x) === l.identitate) ?? null;
      if (!c) continue;
      combo = c;
      curent = comboStock(c);
    }
    const h = hotarasteStocul({ curent, disponibil, inAsteptare: inAsteptare.get(cheie) ?? 0, vanzareRecenta: recente.has(cheie) });
    if (h.motiv === "crestere-amanata") { rez.amanate++; continue; }
    if (h.tinta == null) continue;
    const rowIndex = schimbari.length;
    legaturaRandului.set(rowIndex, l.id);
    schimbari.push({
      rowIndex, identifier: l.sku ?? `${l.bl_product_id}/${l.bl_variant_id}`, productId: p.id, productName: p.name,
      variantId: combo ? combo.id : null, variantSku: combo?.sku?.trim() ? combo.sku.trim() : null, variantTitle: combo?.title ?? null,
      stockFrom: curent, stockTo: h.tinta, priceFrom: null, priceTo: null, inventoryOff: false,
    });
  }

  /* Siguranta de masa, cu exceptia unei confirmari a omului din ultima ora. */
  const confirmat = Date.parse(ctx.config.stoc_confirmat_pana ?? "") > Date.now();
  if (!confirmat && sigurantaDeMasa(schimbari.map((s) => ({ de: s.stockFrom, la: s.stockTo ?? 0 })), legaturi.length)) {
    const golite = schimbari.filter((s) => (s.stockFrom ?? 0) > 0 && s.stockTo === 0).length;
    await oprireStoc(admin, ctx,
      `Citirea din BaseLinker ar fi pus pe zero ${pluralRo(golite, "articol", "articole")} deodată. N-am aplicat-o: verifică depozitul ales și confirmă din panou.`,
      !ctx.config.stoc_de_confirmat, { stoc_de_confirmat: { cate: golite, la: acum() } });
    rez.oprit = "siguranta-de-masa";
    return rez;
  }

  if (schimbari.length) {
    const aplicat = await applyStockPlan(admin, ctx.businessId, schimbari);
    rez.schimbate = aplicat.written.length;
    if (aplicat.failed.length) {
      await logError({ action: "baselinker/stoc", message: `${aplicat.failed.length} articole n-au primit stocul`, details: { primele: aplicat.failed.slice(0, 5).map((f) => ({ produs: f.change.productId, motiv: f.message })) }, businessId: ctx.businessId, severity: "warning" });
    }
    await impingeStoculPeCeleLalteCanale(ctx.businessId, [...new Set(aplicat.written.map((w) => w.productId))], "baselinker");
    for (const w of aplicat.written) {
      const id = legaturaRandului.get(w.rowIndex);
      if (id) await admin.from("baselinker_legaturi").update({ stoc_aplicat: w.stockTo, actualizat_la: acum() }).eq("id", id);
    }
  }
  /* Ce s-a citit la ei, pe legatura (pentru ecran), numai unde s-a schimbat. */
  const peId = new Map(legaturi.map((l) => [l.id, l.stoc_bl]));
  for (const c of citite) {
    if (peId.get(c.id) === c.stoc) continue;
    await admin.from("baselinker_legaturi").update({ stoc_bl: c.stoc, citit_la: acum() }).eq("id", c.id);
  }
  await patchBaseLinkerConfig(admin, ctx.businessId, { stoc_citit_la: acum(), stoc_eroare: null, stoc_de_confirmat: null });
  ctx.config.stoc_eroare = null;
  return rez;
}

/* ═══════════════════════════════════════════════════════════════════════════
   4. LEGAREA PRODUSELOR
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RezultatLegare { legate: number; ambigue: number; nepotrivite: number; faraCod: number; produseLaEi: number; complet: boolean }

/** Articolele Edinio (produse simple si combinatii), cu SKU-ul si EAN-ul lor. */
export async function articoleleEdinio(admin: Db, businessId: string): Promise<{ articole: ArticolEdinio[]; faraCod: number }> {
  const articole: ArticolEdinio[] = [];
  let faraCod = 0;
  let dupa: string | null = null;
  for (let i = 0; i < 400; i++) {
    let q = admin.from("products").select("id, sku, page_sections").eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO).order("id").limit(500);
    if (dupa) q = q.gt("id", dupa);
    const { data, error } = await q;
    if (error) throw error;
    const randuri = (data ?? []) as { id: string; sku: string | null; page_sections: unknown }[];
    for (const p of randuri) {
      const combos = combinatiiActiveUnice(parseVariants(p.page_sections));
      const gtin = (p.page_sections as { google?: { gtin?: unknown } } | null)?.google?.gtin;
      if (combos.length === 0) {
        const a = { productId: p.id, identitate: "", combinatie: "", sku: p.sku?.trim() || null, ean: eanNormal(gtin) || null };
        if (!a.sku && !a.ean) faraCod++;
        articole.push(a);
        continue;
      }
      for (const c of combos) {
        const a = { productId: p.id, identitate: identitateCombinatie(c), combinatie: c.title, sku: c.sku?.trim() || null, ean: eanNormal(c.gtin) || (combos.length === 1 ? eanNormal(gtin) || null : null) };
        if (!a.sku && !a.ean) faraCod++;
        articole.push(a);
      }
    }
    if (randuri.length < 500) break;
    dupa = randuri[randuri.length - 1].id;
  }
  return { articole, faraCod };
}

export async function legaProdusele(admin: Db, ctx: ContextBaseLinker): Promise<RezultatLegare | { error: string }> {
  if (!ctx.config.inventory_id) return { error: "Alege întâi catalogul BaseLinker." };
  const laEi: ProdusListaBL[] = [];
  let complet = false;
  for (let pagina = 1; pagina <= PAGINI_MAXIM; pagina++) {
    const r = await paginaProduse(ctx.token, ctx.config.inventory_id, pagina);
    if (!r.ok) {
      if (r.verdict === "chei") await laRefuzDeChei(admin, ctx, r.mesaj);
      return { error: `BaseLinker: ${r.mesaj}` };
    }
    laEi.push(...r.data);
    if (r.data.length < LIMITE_BASELINKER.pePagina) { complet = true; break; }
  }
  const { articole, faraCod } = await articoleleEdinio(admin, ctx.businessId);
  const p = potrivesteProdusele(articole, laEi);

  /* Cele puse de mana raman; cele automate se refac. Un articol legat de mana nu primeste si o legatura automata. */
  const { data: manuale, error: eM } = await admin.from("baselinker_legaturi").select("product_id, identitate, bl_product_id, bl_variant_id")
    .eq("business_id", ctx.businessId).eq("legat_prin", "manual").limit(10_000);
  if (eM) return { error: "Legăturile existente nu s-au putut citi. Încearcă din nou." };
  const deMana = new Set(((manuale ?? []) as { product_id: string; identitate: string }[]).map((m) => `${m.product_id}|${m.identitate}`));
  const ocupate = new Set(((manuale ?? []) as { bl_product_id: number; bl_variant_id: number }[]).map((m) => `${m.bl_product_id}/${m.bl_variant_id}`));
  const automate = p.legaturi.filter((l) => !deMana.has(`${l.productId}|${l.identitate}`) && !ocupate.has(`${l.blProductId}/${l.blVariantId}`));

  /* ⚠ Numai cand lista lor s-a citit intreaga se sterg legaturile automate disparute: o lista taiata ar fi sters
     legaturi bune. */
  const t = acum();
  for (let i = 0; i < automate.length; i += 500) {
    const bucata = automate.slice(i, i + 500).map((l) => ({
      business_id: ctx.businessId, product_id: l.productId, identitate: l.identitate, combinatie: l.combinatie,
      bl_product_id: l.blProductId, bl_variant_id: l.blVariantId, sku: l.sku, ean: l.ean, legat_prin: l.prin, actualizat_la: t,
    }));
    const { error } = await admin.from("baselinker_legaturi").upsert(bucata, { onConflict: "business_id,product_id,identitate" });
    if (error) return { error: "Legăturile nu s-au putut salva. Încearcă din nou." };
  }
  if (complet) {
    const { error } = await admin.from("baselinker_legaturi").delete().eq("business_id", ctx.businessId).neq("legat_prin", "manual").lt("actualizat_la", t);
    if (error) await logError({ action: "baselinker/legare", severity: "warning", businessId: ctx.businessId, message: `legaturile vechi nu s-au sters: ${error.message}` });
  }
  const raport: RezultatLegare = {
    legate: automate.length + deMana.size, ambigue: p.ambigue.length, nepotrivite: p.nepotrivite.length, faraCod, produseLaEi: laEi.length, complet,
  };
  await patchBaseLinkerConfig(admin, ctx.businessId, { legare_la: t, legare_raport: raport });
  ctx.config.legare_la = t;
  ctx.config.legare_raport = raport;
  return raport;
}
