import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { storeBaseUrl } from "@/lib/seo";
import { hrefProdus, permalinkuriDin } from "@/lib/storefront/permalinkuri";
import {
  actualizeazaOferte, actualizeazaProdus, actualizeazaStocuri, adaugaOferta, adaugaProduse, oferteleAltex, produseleAltex,
  type CheiAltex, type RaspunsAltex, type VerdictAltex,
} from "./client";
import { citesteConfigulAltex, patchAltexConfig } from "./config";
import { articoleleAltex, eanurileLor, type ArticolAltex, type ProdusDeMapat, type ProblemaAltex } from "./mapare";
import { atributeleDinCache } from "./nomenclator";
import type { AltexConfig, OfertaAltex } from "./types";

/**
 * Ofertele Altex: ce a schimbat comerciantul pleaca la Altex.
 *
 * ═══ ACELASI TIPAR CA eMAG, PE SCURT ═══
 *
 *   - randurile cozii se REVENDICA (`revendica_din_coada`), iar scrierile pe ele cer GENERATIA revendicata
 *     (`coada-cas.ts`): o cerere noua venita intre timp nu se sterge;
 *   - o pana (429/5xx/retea) NU arde incercari; un refuz arde una, iar dupa 5 elementul se ABANDONEAZA;
 *   - cheile refuzate opresc MAGAZINUL (`needs_reconnect`), nu elementul.
 *
 * ═══ ⚠ CREAREA E IDEMPOTENTA ═══
 *
 * Inainte de orice `POST /catalog/product/` se intreaba Altex daca exista deja o oferta cu CODUL NOSTRU
 * (`GET /catalog/offer/?product_codes[]=`). O creare anterioara poate sa fi reusit la ei si sa fi picat pe drumul
 * inapoi (timp expirat): repetata orbeste, ar fi lovit „EAN already exists” si ar fi lasat oferta nelegata la noi.
 * Codul e determinist (uuid-ul produsului, plus identitatea variantei), deci intrebarea are mereu un raspuns exact.
 *
 * ⚠ CE PUNE IN COADA: declansatorul `altex_marcheaza_produsul` (stoc, pret, continut) la orice scriere pe un produs
 * ales, si comerciantul (publicarea). Vezi migratia `2027-02-23-okazii-si-altex.sql`.
 */

type Db = SupabaseClient<Database>;

export interface ContextAltex {
  businessId: string;
  chei: CheiAltex;
  config: AltexConfig;
  magazin: { vat_enabled: boolean; vat_rate: number; prices_include_vat: boolean };
  adresaProdus: (p: ProdusDeMapat) => string | null;
}

/** Contextul magazinului, sau `null` cand nu e conectat ori are cheile refuzate. Arunca la o citire cazuta. */
export async function contextAltex(admin: Db, businessId: string): Promise<ContextAltex | null> {
  const config = await citesteConfigulAltex(admin, businessId);
  if (!config?.connected || !config.public_key || !config.private_key || config.needs_reconnect) return null;
  const [{ data: s, error: eS }, { data: b, error: eB }] = await Promise.all([
    /* ⚠ Numai prefixele adreselor, nu tot `page_content` (poate avea sute de KB), ca la Compari. */
    admin.from("store_settings").select("vat_enabled, vat_rate, prices_include_vat, permalinks:page_content->permalinks").eq("business_id", businessId).maybeSingle(),
    admin.from("businesses").select("slug, custom_domain").eq("id", businessId).maybeSingle(),
  ]);
  if (eS) throw eS;
  if (eB) throw eB;
  const st = (s ?? {}) as { vat_enabled?: boolean | null; vat_rate?: number | null; prices_include_vat?: boolean | null; permalinks?: unknown };
  const biz = b as { slug?: string; custom_domain?: string | null } | null;
  const baza = biz?.slug ? storeBaseUrl({ slug: biz.slug, custom_domain: biz.custom_domain ?? null }) : null;
  const prefix = permalinkuriDin({ permalinks: st.permalinks }).produs;
  return {
    businessId,
    chei: { publica: config.public_key, privata: config.private_key },
    config,
    magazin: { vat_enabled: st.vat_enabled ?? false, vat_rate: Number(st.vat_rate ?? 0), prices_include_vat: st.prices_include_vat ?? true },
    adresaProdus: (p) => (baza ? hrefProdus(baza, p.slug || p.id, prefix) : null),
  };
}

export const COLOANE_PRODUS_ALTEX =
  "id, name, slug, description, price, compare_at_price, sku, images, category, track_inventory, stock_quantity, page_sections, is_active, is_bundle";

/* ═══════════════════════════════════════════════════════════════════════════
   PUNEREA IN COADA
   ═══════════════════════════════════════════════════════════════════════════ */

export type OpAltex = "publicare" | "oferta" | "stoc" | "continut" | "retragere";

export async function punePeAltex(admin: Db, businessId: string, productIds: string[], op: OpAltex = "publicare"): Promise<number> {
  const ids = [...new Set(productIds.filter(Boolean))];
  if (ids.length === 0) return 0;
  const { error } = await admin.from("altex_sync_queue").upsert(
    ids.map((id) => ({
      business_id: businessId, product_id: id, offer_id: id, op, prioritate: op === "stoc" ? 3 : op === "oferta" ? 4 : 5,
      attempts: 0, pauze: 0, next_retry_at: null, abandonat_la: null, last_error: null, created_at: new Date().toISOString(),
    })),
    { onConflict: "business_id,offer_id,op" },
  );
  if (error) {
    await logError({ action: "altex.coada", message: `punerea in coada a picat: ${error.message}`, details: { cate: ids.length, op }, businessId, severity: "error" });
    return 0;
  }
  return ids.length;
}

/* ═══════════════════════════════════════════════════════════════════════════
   AJUTOARE
   ═══════════════════════════════════════════════════════════════════════════ */

export type RezultatElement = { verdict: "reusit" | "sarit" } | { verdict: VerdictAltex; mesaj: string };

interface RandOferta {
  id: string;
  cod_vanzator: string;
  altex_product_id: string | null;
  altex_offer_id: number | null;
  stare: string;
  stoc_trimis: number | null;
  amprenta_oferta: string | null;
  amprenta_continut: string | null;
}

const COLOANE_OFERTA = "id, cod_vanzator, altex_product_id, altex_offer_id, stare, stoc_trimis, amprenta_oferta, amprenta_continut";

/** `data.product` / `data.offer` din raspunsul de creare: tablou sau obiect pe index; valoarea e id-ul sau un obiect cu el. */
export function idDinRaspuns(x: unknown, index: number): string | null {
  let v: unknown = null;
  if (Array.isArray(x)) v = x[index];
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    v = o[String(index)] ?? Object.values(o)[index] ?? null;
  } else if ((typeof x === "string" || typeof x === "number") && index === 0) v = x;
  if (v == null || v === "") return null;
  if (typeof v === "string" || typeof v === "number") return String(v);
  const o = v as Record<string, unknown>;
  const id = o.id ?? o.product_id ?? o.offer_id ?? o.productId ?? o.offerId;
  return id == null || id === "" ? null : String(id);
}

/** Refuzul lor pentru EAN existent (mesajul din ghidul easySales: „This EAN is already exists on marketplace”). */
export function eanExistent(mesaj: string): boolean {
  return /ean.{0,40}(already|exist)|already exists on marketplace|does not allow ean duplicates/i.test(mesaj);
}

function eroareDinRaspuns<T>(r: RaspunsAltex<T>): RezultatElement {
  return r.ok ? { verdict: "reusit" } : { verdict: r.verdict, mesaj: r.mesaj };
}

const RANG: Record<string, number> = { reusit: 0, sarit: 0, refuz: 1, trecatoare: 2, chei: 3 };

/** Oferta noastra la ei, dupa codul vanzatorului. `null` = nu exista. */
export async function gasesteOfertaDupaCod(chei: CheiAltex, cod: string): Promise<RaspunsAltex<OfertaAltex | null>> {
  const r = await oferteleAltex(chei, { product_codes: [cod] }, 1);
  if (!r.ok) return r;
  return { ok: true, status: r.status, mesaj: "", data: r.data.items.find((o) => String(o.seller_product_code ?? "") === cod) ?? null };
}

async function scrieOferta(admin: Db, businessId: string, a: ArticolAltex, petic: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from("altex_oferte").upsert({
    business_id: businessId, product_id: a.productId, combinatie: a.combinatie, cod_vanzator: a.cod, ean: a.ean,
    actualizat_la: new Date().toISOString(), ...petic,
  } as never, { onConflict: "business_id,cod_vanzator" });
  if (error) await logError({ action: "altex.oferte", message: `oferta nu s-a putut scrie: ${error.message}`, details: { cod: a.cod }, businessId, severity: "critical" });
}

/* ═══════════════════════════════════════════════════════════════════════════
   CREAREA UNUI ARTICOL (produs + oferta), IDEMPOTENTA
   ═══════════════════════════════════════════════════════════════════════════ */

async function creeazaArticolul(admin: Db, ctx: ContextAltex, a: ArticolAltex): Promise<RezultatElement> {
  const acum = new Date().toISOString();
  const trimise = { pret_trimis: a.pret, stoc_trimis: a.stoc, status_oferta: 1, amprenta_oferta: a.amprentaOferta, ultima_trimitere: acum };

  /* 1. Exista deja? (o creare care a reusit la ei si a picat pe drum) */
  const deja = await gasesteOfertaDupaCod(ctx.chei, a.cod);
  if (!deja.ok) return eroareDinRaspuns(deja);
  if (deja.data) {
    await scrieOferta(admin, ctx.businessId, a, {
      altex_product_id: deja.data.product_id ?? null, altex_offer_id: Number(deja.data.id) || null,
      stare: "trimis", eroare: null, ...trimise,
      /* Continutul nu se stie al cui e: nu se rescrie pana nu se vede ca e al nostru (aprobarea il arata). */
      amprenta_continut: null,
    });
    return { verdict: "reusit" };
  }

  /* 2. Produs nou, cu oferta lui. */
  const r = await adaugaProduse(ctx.chei, [a.produs]);
  if (r.ok) {
    let pid = idDinRaspuns((r.data as { product?: unknown } | null)?.product, 0);
    let oid = idDinRaspuns((r.data as { offer?: unknown } | null)?.offer, 0);
    if (!pid || !oid) {
      const g = await gasesteOfertaDupaCod(ctx.chei, a.cod);
      if (g.ok && g.data) { pid = pid ?? g.data.product_id ?? null; oid = oid ?? (g.data.id != null ? String(g.data.id) : null); }
    }
    await scrieOferta(admin, ctx.businessId, a, {
      altex_product_id: pid, altex_offer_id: oid ? Number(oid) || null : null,
      /* Fara id-uri inca: le aduce reconcilierea, dupa cod. */
      stare: pid ? "in_aprobare" : "trimis", aprobare: pid ? 0 : null, eroare: null,
      amprenta_continut: a.amprentaContinut, ...trimise,
    });
    return { verdict: "reusit" };
  }
  /* O pana sau cheile: nimic scris, se reia (la reluare, pasul 1 prinde o creare reusita pe ascuns). */
  if (r.verdict !== "refuz") return eroareDinRaspuns(r);

  /* 3. EAN-ul exista deja la Altex: oferta se pune pe produsul lor. Continutul ramane al lor. */
  if (eanExistent(r.mesaj)) {
    const g = await produseleAltex(ctx.chei, { eans: [a.ean] });
    if (!g.ok) {
      if (g.verdict !== "refuz") return eroareDinRaspuns(g);
      await scrieOferta(admin, ctx.businessId, a, { stare: "eroare", eroare: g.mesaj.slice(0, 500) });
      return eroareDinRaspuns(g);
    }
    const potrivite = g.data.items.filter((x) => eanurileLor(x.ean).includes(a.ean));
    const lor = potrivite[0] ?? (g.data.items.length === 1 ? g.data.items[0] : undefined);
    if (!lor?.id) {
      const mesaj = "EAN-ul există deja la Altex, dar produsul lor nu s-a găsit după EAN. Cere echipei Altex id-ul produsului.";
      await scrieOferta(admin, ctx.businessId, a, { stare: "eroare", eroare: mesaj });
      return { verdict: "refuz", mesaj };
    }
    const ro = await adaugaOferta(ctx.chei, String(lor.id), a.oferta);
    if (!ro.ok) {
      if (ro.verdict === "refuz") await scrieOferta(admin, ctx.businessId, a, { stare: "eroare", eroare: ro.mesaj.slice(0, 500) });
      return eroareDinRaspuns(ro);
    }
    const g2 = await gasesteOfertaDupaCod(ctx.chei, a.cod);
    const oid = g2.ok && g2.data?.id != null ? Number(g2.data.id) || null : null;
    await scrieOferta(admin, ctx.businessId, a, {
      altex_product_id: String(lor.id), altex_offer_id: oid,
      stare: Number(lor.approval_status) === 1 ? "aprobat" : "in_aprobare", aprobare: Number.isFinite(Number(lor.approval_status)) ? Number(lor.approval_status) : null,
      eroare: null, amprenta_continut: null, ...trimise,
    });
    return { verdict: "reusit" };
  }

  await scrieOferta(admin, ctx.businessId, a, { stare: "eroare", eroare: r.mesaj.slice(0, 500) });
  return eroareDinRaspuns(r);
}

/* ═══════════════════════════════════════════════════════════════════════════
   UN PRODUS: SE CALCULEAZA SI SE TRIMITE
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Trimite un produs la Altex, dupa operatie. Intoarce verdictul cel mai rau dintre articolele lui.
 *
 *   - produs scos din lista, inactiv, sters, sau `retragere`: ofertele se OPRESC (status 0, stoc 0);
 *   - articol fara oferta: se creeaza la `publicare`; la celelalte operatii numai daca n-a fost incercat niciodata
 *     (o varianta noua). Un articol cazut se reia la urmatoarea publicare ceruta de om, nu la fiecare vanzare;
 *   - oferta: se trimite cand amprenta s-a schimbat (sau la `publicare`);
 *   - stocul: cand difera de ce s-a trimis;
 *   - continutul: numai pe produsele create de noi, cand amprenta s-a schimbat.
 */
export async function trimiteProdusul(admin: Db, ctx: ContextAltex, productId: string, op: OpAltex): Promise<RezultatElement> {
  const [{ data: p, error: eP }, { data: alegere, error: eA }, { data: oferteExistente, error: eO }] = await Promise.all([
    admin.from("products").select(COLOANE_PRODUS_ALTEX).eq("business_id", ctx.businessId).eq("id", productId).maybeSingle(),
    admin.from("altex_produse").select("inclus, categorie_id, set_atribute_id, atribute").eq("business_id", ctx.businessId).eq("product_id", productId).maybeSingle(),
    admin.from("altex_oferte").select(COLOANE_OFERTA).eq("business_id", ctx.businessId).eq("product_id", productId),
  ]);
  if (eP || eA || eO) return { verdict: "trecatoare", mesaj: "Baza de date n-a răspuns." };
  const produs = p as unknown as ProdusDeMapat | null;
  const ale = alegere as { inclus: boolean; categorie_id: number | null; set_atribute_id: number | null; atribute: Record<string, unknown> } | null;
  let existente = new Map(((oferteExistente ?? []) as RandOferta[]).map((o) => [o.cod_vanzator, o]));
  const acum = () => new Date().toISOString();

  /*
   * ── Retragerea: produsul nu mai pleaca pe Altex. ──
   * ⚠ Hotaraste STAREA de acum, nu operatia: un produs scos si pus inapoi in cateva clipe are in coada si
   * „retragere”, si „publicare”; retragerea ceruta inainte nu mai are de ce sa-i opreasca ofertele.
   */
  if (op === "retragere" && produs && ale?.inclus && produs.is_active !== false) return { verdict: "sarit" };
  if (!produs || !ale?.inclus || produs.is_active === false || op === "retragere") {
    const deOprit = [...existente.values()].filter((o) => o.altex_offer_id && o.stare !== "retras");
    if (deOprit.length === 0) return { verdict: "sarit" };
    const r = await actualizeazaOferte(ctx.chei, deOprit.map((o) => ({ offer_id: o.altex_offer_id, status: 0 })));
    if (!r.ok) return eroareDinRaspuns(r);
    const rs = await actualizeazaStocuri(ctx.chei, deOprit.map((o) => ({ offer_id: o.altex_offer_id!, stock: 0 })));
    if (!rs.ok) return eroareDinRaspuns(rs);
    await admin.from("altex_oferte").update({ stare: "retras", status_oferta: 0, stoc_trimis: 0, actualizat_la: acum() } as never)
      .in("id", deOprit.map((o) => o.id));
    return { verdict: "reusit" };
  }

  const setId = Number(ale.set_atribute_id ?? (produs.category ? ctx.config.harta_categorii[produs.category]?.set_atribute_id : 0) ?? 0);
  const atributeSet = setId ? await atributeleDinCache(admin, ctx.businessId, setId) : null;
  const { articole, probleme } = articoleleAltex(produs, {
    config: ctx.config, magazin: ctx.magazin, atributeSet, adresaProdus: ctx.adresaProdus,
  }, { categorie_id: ale.categorie_id, set_atribute_id: ale.set_atribute_id, atribute: ale.atribute ?? {} });

  const eroriNoastre = probleme.filter((x) => x.nivel === "eroare");
  if (articole.length === 0) {
    const mesaj = eroriNoastre.map((x) => x.mesaj).join(" ") || "Produsul nu are niciun articol care poate pleca.";
    /* ⚠ Un refuz de-al NOSTRU (date lipsa), scris pe oferte ca omul sa-l vada; nicio cerere n-a plecat. */
    if (existente.size > 0) {
      await admin.from("altex_oferte").update({ eroare: mesaj.slice(0, 500), actualizat_la: acum() } as never)
        .in("id", [...existente.values()].map((o) => o.id));
    }
    return { verdict: "refuz", mesaj };
  }

  let rezultat: RezultatElement = { verdict: "reusit" };
  const rau = (r: RezultatElement) => { if (RANG[r.verdict] > RANG[rezultat.verdict]) rezultat = r; };

  /* ── 1. Articolele fara oferta la Altex. ── */
  let create = 0;
  for (const a of articole) {
    const o = existente.get(a.cod);
    if (o?.altex_offer_id) continue;
    if (o && op !== "publicare") continue;
    const r = await creeazaArticolul(admin, ctx, a);
    rau(r);
    if (r.verdict === "chei") return r;
    if (r.verdict === "reusit") create++;
  }
  if (create > 0) {
    const { data: din_nou, error: eN } = await admin.from("altex_oferte").select(COLOANE_OFERTA).eq("business_id", ctx.businessId).eq("product_id", productId);
    if (!eN) existente = new Map(((din_nou ?? []) as RandOferta[]).map((o) => [o.cod_vanzator, o]));
  }

  const cuOferta = articole.map((a) => ({ a, o: existente.get(a.cod) })).filter((x): x is { a: ArticolAltex; o: RandOferta } => !!x.o?.altex_offer_id);

  /* ── 2. Pretul si conditiile: cand s-au schimbat, sau la publicare. ── */
  const deTrimis = cuOferta.filter(({ a, o }) => op === "publicare" || o.amprenta_oferta !== a.amprentaOferta || o.stare === "retras");
  if (deTrimis.length > 0 && op !== "stoc") {
    const corp = deTrimis.map(({ a, o }) => {
      const { stock: _stoc, ...rest } = a.oferta;
      void _stoc;
      return { offer_id: o.altex_offer_id, ...rest };
    });
    const r = await actualizeazaOferte(ctx.chei, corp);
    if (r.ok) {
      for (const { a, o } of deTrimis) {
        await admin.from("altex_oferte").update({
          pret_trimis: a.pret, status_oferta: 1, amprenta_oferta: a.amprentaOferta, eroare: null,
          stare: o.stare === "retras" ? "aprobat" : o.stare, ultima_trimitere: acum(), actualizat_la: acum(),
        } as never).eq("id", o.id);
      }
    } else {
      rau(eroareDinRaspuns(r));
      if (r.verdict === "chei") return eroareDinRaspuns(r);
      if (r.verdict === "refuz") {
        await admin.from("altex_oferte").update({ eroare: r.mesaj.slice(0, 500), actualizat_la: acum() } as never).in("id", deTrimis.map((x) => x.o.id));
      }
    }
  }

  /* ── 3. Stocul: cand difera de ce s-a trimis. ── */
  const stocuri = cuOferta.filter(({ a, o }) => o.stoc_trimis !== a.stoc);
  if (stocuri.length > 0) {
    const r = await actualizeazaStocuri(ctx.chei, stocuri.map(({ a, o }) => ({ offer_id: o.altex_offer_id!, stock: a.stoc })));
    if (r.ok) {
      for (const { a, o } of stocuri) {
        await admin.from("altex_oferte").update({ stoc_trimis: a.stoc, ultima_trimitere: acum(), actualizat_la: acum() } as never).eq("id", o.id);
      }
    } else {
      rau(eroareDinRaspuns(r));
      if (r.verdict === "chei") return eroareDinRaspuns(r);
    }
  }

  /* ── 4. Continutul: numai la produsele create de noi (cu amprenta de continut), cand s-a schimbat. ── */
  if (op === "continut" || op === "publicare") {
    for (const { a, o } of cuOferta) {
      if (!o.altex_product_id || !o.amprenta_continut || o.amprenta_continut === a.amprentaContinut) continue;
      const { name, description, attributes, images } = a.produs as Record<string, unknown>;
      const r = await actualizeazaProdus(ctx.chei, o.altex_product_id, { name, description, attributes, images });
      if (r.ok) {
        await admin.from("altex_oferte").update({
          amprenta_continut: a.amprentaContinut, stare: "in_aprobare", aprobare: 0, eroare: null, ultima_trimitere: acum(), actualizat_la: acum(),
        } as never).eq("id", o.id);
      } else {
        rau(eroareDinRaspuns(r));
        if (r.verdict === "chei") return eroareDinRaspuns(r);
        if (r.verdict === "refuz") await admin.from("altex_oferte").update({ eroare: r.mesaj.slice(0, 500) } as never).eq("id", o.id);
      }
    }
  }

  /* Variantele oprite de noi (fara EAN, EAN dublu) se spun, chiar daca restul a plecat. */
  if (rezultat.verdict === "reusit" && eroriNoastre.length > 0 && op === "publicare") {
    return { verdict: "refuz", mesaj: eroriNoastre.map((x) => x.mesaj).join(" ") };
  }
  return rezultat;
}

/* ═══════════════════════════════════════════════════════════════════════════
   APROBARILE, RECONCILIEREA SI RETRAGERILE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Starea aprobarii la ei, adusa pe ofertele in asteptare (cele citite cel mai demult, intai). */
export async function verificaAprobarile(admin: Db, ctx: ContextAltex, limita = 50, doarProdusul?: string): Promise<number> {
  let q = admin.from("altex_oferte").select("id, altex_product_id")
    .eq("business_id", ctx.businessId).not("altex_product_id", "is", null);
  q = doarProdusul ? q.eq("altex_product_id", doarProdusul) : q.in("stare", ["trimis", "in_aprobare"]);
  const { data, error } = await q.order("ultima_citire", { ascending: true, nullsFirst: true }).limit(limita);
  if (error || !data?.length) return 0;
  const randuri = data as { id: string; altex_product_id: string }[];
  const r = await produseleAltex(ctx.chei, { product_ids: [...new Set(randuri.map((x) => x.altex_product_id))] });
  if (!r.ok) {
    if (r.verdict === "chei") await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
    return 0;
  }
  const peId = new Map(r.data.items.map((x) => [String(x.id), x]));
  let schimbate = 0;
  for (const rand of randuri) {
    const p = peId.get(rand.altex_product_id);
    const acum = new Date().toISOString();
    if (!p) { await admin.from("altex_oferte").update({ ultima_citire: acum } as never).eq("id", rand.id); continue; }
    const a = Number(p.approval_status);
    const stare = a === 1 ? "aprobat" : a === 2 ? "respins" : "in_aprobare";
    const motive = Array.isArray(p.rejection_reason) ? p.rejection_reason : p.rejection_reason ? [p.rejection_reason] : [];
    await admin.from("altex_oferte").update({
      aprobare: Number.isFinite(a) ? a : null, stare, motive_respingere: motive as never, ultima_citire: acum,
      ...(stare === "respins" ? { eroare: motive.map(String).join("; ").slice(0, 500) || "Respins de Altex." } : stare === "aprobat" ? { eroare: null } : {}),
    } as never).eq("id", rand.id);
    if (stare !== "in_aprobare") schimbate++;
  }
  return schimbate;
}

/** Ofertele trimise fara id (raspuns fara id-uri): se cauta la ei dupa cod si se leaga. */
export async function reconciliazaOfertele(admin: Db, ctx: ContextAltex, limita = 50): Promise<number> {
  const { data, error } = await admin.from("altex_oferte").select("id, cod_vanzator")
    .eq("business_id", ctx.businessId).is("altex_offer_id", null).in("stare", ["trimis", "in_aprobare"]).limit(limita);
  if (error || !data?.length) return 0;
  const randuri = data as { id: string; cod_vanzator: string }[];
  const r = await oferteleAltex(ctx.chei, { product_codes: randuri.map((x) => x.cod_vanzator) }, 2);
  if (!r.ok) return 0;
  const peCod = new Map(r.data.items.map((o) => [String(o.seller_product_code ?? ""), o]));
  let legate = 0;
  for (const rand of randuri) {
    const o = peCod.get(rand.cod_vanzator);
    if (!o?.id) continue;
    await admin.from("altex_oferte").update({
      altex_offer_id: Number(o.id) || null, altex_product_id: o.product_id ?? null, actualizat_la: new Date().toISOString(),
    } as never).eq("id", rand.id);
    legate++;
  }
  return legate;
}

/** Ofertele produselor sterse la noi (marcate de declansator): se opresc la Altex. */
export async function retrageOferteleSterse(admin: Db, ctx: ContextAltex, limita = 50): Promise<number> {
  const { data, error } = await admin.from("altex_oferte").select("id, altex_offer_id")
    .eq("business_id", ctx.businessId).eq("de_retras", true).limit(limita);
  if (error || !data?.length) return 0;
  const randuri = data as { id: string; altex_offer_id: number | null }[];
  const cuOferta = randuri.filter((x) => x.altex_offer_id);
  if (cuOferta.length > 0) {
    const r = await actualizeazaOferte(ctx.chei, cuOferta.map((x) => ({ offer_id: x.altex_offer_id, status: 0 })));
    if (!r.ok) {
      if (r.verdict === "chei") await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
      return 0;
    }
    const rs = await actualizeazaStocuri(ctx.chei, cuOferta.map((x) => ({ offer_id: x.altex_offer_id!, stock: 0 })));
    if (!rs.ok) return 0;
  }
  await admin.from("altex_oferte").update({ de_retras: false, stare: "retras", status_oferta: 0, stoc_trimis: 0, actualizat_la: new Date().toISOString() } as never)
    .in("id", randuri.map((x) => x.id));
  return randuri.length;
}

export type { ProblemaAltex };
