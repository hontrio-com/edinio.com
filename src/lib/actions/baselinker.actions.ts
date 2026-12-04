"use server";

/**
 * Actiunile panoului BaseLinker si ale paginii comenzii.
 *
 * ═══ CE NU COBOARA NICIODATA IN BROWSER ═══
 *
 * Tokenul API. Sta criptat in `baselinker_config`; pagina primeste doar `areToken`. Se citeste cu cheia de serviciu,
 * DUPA poarta: vederea `store_settings` nu decripteaza pentru `authenticated`.
 *
 * ⚠ FIECARE EXPORT E UN CAPAT HTTP („use server”): primul lucru e poarta. Logica sta in `src/lib/baselinker/`, unde se
 * probeaza.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, citire, type Cerinta } from "@/lib/acces/cerinte";
import { amprentaCheii } from "@/lib/integrari/cont-marketplace-unic";
import { areFacturaEmisa } from "@/lib/billing/factura-pe-comanda";
import { awburiDinRand, coloanelePortii } from "@/lib/orders/awb-propriu";
import { tranzitieComandaMarketplace } from "@/lib/orders/tranzitie-marketplace";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { combinatiiActiveUnice, parseVariants } from "@/lib/storefront/variants";
import { identitateCombinatie } from "@/lib/okazii/articole";
import { cataloagele, cautaProduse, comanda, depozitele, schimbaStarea, starile, sursele } from "@/lib/baselinker/client";
import {
  baselinkerGloballyEnabled, citesteConfigulBaseLinker, citesteHartaStarilor, configBaseLinkerFaraSecrete, patchBaseLinkerConfig,
} from "@/lib/baselinker/config";
import { hartaPropusa, stareaDeAnularePropusa, stareaNouaPropusa } from "@/lib/baselinker/stari";
import { canaleCareVandDirect, mesajCanaleDirecte, type SteaguriCanale } from "@/lib/baselinker/canale";
import { netrimisa } from "@/lib/baselinker/paza";
import { eanNormal, skuNormal } from "@/lib/baselinker/potrivire";
import {
  aplicaStoculDinBaseLinker, contextBaseLinker, legaProdusele, oglindaComenzilor, trimiteComenzile, type ContextBaseLinker,
  type RezultatLegare,
} from "@/lib/baselinker/sync";
import type { ProdusListaBL, TintaStare } from "@/lib/baselinker/types";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi. */
const { magazinulMeuSauNimic } = poartaIntegrarii("BaseLinker");

const CALE = "/dashboard/features/baselinker";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9._-]{16,200}$/;
const TINTE: readonly TintaStare[] = ["confirmed", "processing", "shipped", "delivered", "cancelled"];

type Rezultat<T extends object = Record<never, never>> = ({ ok: true } & T) | { error: string };

/** Poarta fiecarei actiuni. ⚠ La FIECARE actiune: actiunile de server se cheama direct, dintr-un manifest global. */
async function poarta(cerinta: Cerinta, businessId: string): Promise<{ ok: true } | { error: string }> {
  if (!UUID.test(businessId ?? "")) return { error: "Magazin negăsit" };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const { data, error } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta);
  if (error) return { error: "Nu am putut verifica magazinul. Încearcă din nou." };
  if (!data) return { error: "Magazin negăsit" };
  return { ok: true };
}

async function ctxSauEroare(businessId: string): Promise<{ ctx: ContextBaseLinker } | { error: string }> {
  const ctx = await contextBaseLinker(createAdminClient(), businessId).catch(() => null);
  if (!ctx) return { error: "Contul BaseLinker nu e conectat sau tokenul a fost refuzat. Reconectează-l." };
  return { ctx };
}

function mesajBL(m: string): string {
  return `BaseLinker a răspuns: ${m}`;
}

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA SI CONECTAREA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StareBaseLinker {
  config: ReturnType<typeof configBaseLinkerFaraSecrete>;
  disponibila: boolean;
  easysalesConectat: boolean;
  canaleDirecte: string[];
  legaturi: number;
  comenzi: Record<string, number>;
}

const STARI_RAND = ["asteapta_plata", "de_trimis", "in_curs", "trimisa", "inchisa", "eroare", "preluata", "anulata"] as const;

export async function getStareBaseLinker(businessId: string): Promise<Rezultat<{ stare: StareBaseLinker }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  try {
    const config = await citesteConfigulBaseLinker(admin, businessId);
    if (!config) return { error: "Setările magazinului nu există." };
    const [setari, legaturi, ...numarate] = await Promise.all([
      admin.from("store_settings")
        .select("easysales:easysales_config->connected, emag:emag_config->connected, trendyol:trendyol_config->connected, aboutyou:aboutyou_config->connected, pepita:pepita_config->activ, okazii:okazii_config->connected, altex:altex_config->connected")
        .eq("business_id", businessId).maybeSingle(),
      admin.from("baselinker_legaturi").select("id", { count: "exact", head: true }).eq("business_id", businessId),
      ...STARI_RAND.map((s) => admin.from("baselinker_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("stare", s)),
    ]);
    const s = (setari.data ?? {}) as unknown as SteaguriCanale & { easysales?: unknown };
    const comenzi: Record<string, number> = {};
    STARI_RAND.forEach((st, i) => { comenzi[st] = numarate[i]?.count ?? 0; });
    return {
      ok: true,
      stare: {
        config: configBaseLinkerFaraSecrete(config),
        disponibila: baselinkerGloballyEnabled(),
        easysalesConectat: s.easysales === true,
        canaleDirecte: canaleCareVandDirect(s),
        legaturi: legaturi.count ?? 0,
        comenzi,
      },
    };
  } catch (e) {
    await logError({ action: "baselinker.stare", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut citi starea integrării. Încearcă din nou." };
  }
}

/**
 * Conecteaza contul cu tokenul API (BaseLinker: Contul meu > API).
 *
 * ⚠ TOKENUL SE VERIFICA PE VIU inainte de salvare (lista cataloagelor). Salvat fara verificare, ar fi aratat
 * „Conectat” si ar fi picat la prima trimitere de comanda, in cron, unde nu-l vede nimeni.
 *
 * ⚠ UN SINGUR HUB: cu easySales conectat, comenzile vitrinei s-ar fi impartit intre doua locuri de procesare.
 */
export async function conecteazaBaseLinker(businessId: string, token: string): Promise<Rezultat<{ cataloage: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  if (!baselinkerGloballyEnabled()) return { error: "Integrarea BaseLinker nu e deschisă acum. Revino mai târziu." };
  const t = (token ?? "").trim();
  if (!TOKEN.test(t)) return { error: "Tokenul nu arată ca un token BaseLinker. Copiază-l din BaseLinker: Contul meu > API." };

  const admin = createAdminClient();
  const { data: setari, error: eS } = await admin.from("store_settings").select("easysales:easysales_config->connected").eq("business_id", businessId).maybeSingle();
  if (eS || !setari) return { error: "Nu am putut citi setările magazinului. Încearcă din nou." };
  if ((setari as unknown as { easysales?: unknown }).easysales === true) {
    return { error: "Magazinul e conectat la easySales. Comenzile se pot procesa într-un singur loc: deconectează întâi easySales." };
  }

  const r = await cataloagele(t);
  if (!r.ok) {
    if (r.verdict === "chei") return { error: "BaseLinker a refuzat tokenul. Verifică-l (Contul meu > API) și încearcă din nou." };
    return { error: r.verdict === "trecatoare" ? "BaseLinker nu a răspuns acum. Încearcă din nou peste un minut." : mesajBL(r.mesaj) };
  }

  let vechi;
  try { vechi = await citesteConfigulBaseLinker(admin, businessId); } catch { return { error: "Nu am putut citi configurarea. Încearcă din nou." }; }
  const amprenta = amprentaCheii(t);
  const petic: Record<string, unknown> = {
    token: t, token_amprenta: amprenta, connected: true, needs_reconnect: false, token_refuzat_la: null,
    conectat_la: new Date().toISOString(),
  };
  /* Alt token: jurnalul lor e al contului, deci marcajul vechi nu mai inseamna nimic. Alt cont (catalogul ales nu mai
     exista): setarile care tin de contul vechi se golesc, iar trimiterea si stocul se opresc pana la o alegere noua. */
  if (vechi?.token_amprenta !== amprenta) {
    petic.jurnal_ultimul_id = null;
    if (vechi?.inventory_id && !r.data.some((c) => Number(c.inventory_id) === vechi.inventory_id)) {
      Object.assign(petic, {
        inventory_id: null, depozit: null, depozit_intern: null, sursa_id: null, status_nou_id: null, status_anulare_id: null,
        harta_stari: {}, nume_stari: {}, comenzi_active: false, stoc_activ: false, legare_la: null, legare_raport: null,
      });
      await admin.from("baselinker_legaturi").delete().eq("business_id", businessId);
    }
  }
  if (!(await patchBaseLinkerConfig(admin, businessId, petic))) return { error: "Conectarea nu s-a putut salva. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true, cataloage: r.data.length };
}

export interface OptiuniBaseLinker {
  cataloage: { id: number; nume: string; depozite: string[]; implicit: string | null; rezervari: boolean }[];
  depozite: { cheie: string; intern: number; nume: string; implicit: boolean }[];
  stari: { id: number; nume: string }[];
  surse: { id: number; nume: string }[];
  propuneri: { harta: Record<string, TintaStare>; statusNou: number | null; statusAnulare: number | null };
}

async function optiuniDeLaEi(token: string): Promise<OptiuniBaseLinker | { error: string; chei?: boolean }> {
  const [c, d, s, u] = await Promise.all([cataloagele(token), depozitele(token), starile(token), sursele(token)]);
  for (const r of [c, d, s, u]) {
    if (!r.ok) return { error: r.verdict === "trecatoare" ? "BaseLinker nu a răspuns acum. Încearcă din nou peste un minut." : mesajBL(r.mesaj), chei: r.verdict === "chei" };
  }
  if (!c.ok || !d.ok || !s.ok || !u.ok) return { error: "BaseLinker nu a răspuns." };
  const stari = s.data.filter((x) => Number.isSafeInteger(Number(x.id))).map((x) => ({ id: Number(x.id), nume: String(x.name ?? `Stare ${x.id}`).slice(0, 100) }));
  return {
    cataloage: c.data.map((x) => ({
      id: Number(x.inventory_id), nume: String(x.name ?? `Catalog ${x.inventory_id}`).slice(0, 100),
      depozite: Array.isArray(x.warehouses) ? x.warehouses.map(String) : [], implicit: x.default_warehouse ? String(x.default_warehouse) : null,
      rezervari: x.reservations === true,
    })),
    /* Numai depozitele lor („bl”): celelalte tin stocul unui magazin sau furnizor legat, si nu primesc scaderi. */
    depozite: d.data.filter((x) => (x.warehouse_type ?? "bl") === "bl").map((x) => ({
      cheie: `bl_${Number(x.warehouse_id)}`, intern: Number(x.internal_warehouse_id ?? x.warehouse_id),
      nume: String(x.name ?? `Depozit ${x.warehouse_id}`).slice(0, 100), implicit: x.is_default === true,
    })),
    stari,
    surse: Object.entries(u.data.personal ?? {}).map(([id, nume]) => ({ id: Number(id), nume: String(nume).slice(0, 100) })).filter((x) => Number.isSafeInteger(x.id) && x.id > 0),
    propuneri: { harta: hartaPropusa(s.data), statusNou: stareaNouaPropusa(s.data), statusAnulare: stareaDeAnularePropusa(s.data) },
  };
}

/** Cataloagele, depozitele, starile si sursele din contul lor, pentru setari. Nu schimba nimic. */
export async function optiuniBaseLinker(businessId: string): Promise<Rezultat<{ optiuni: OptiuniBaseLinker }>> {
  const g = await poarta(citire("integrari.administreaza"), businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const o = await optiuniDeLaEi(c.ctx.token);
  if ("error" in o) return { error: o.error };
  return { ok: true, optiuni: o };
}

export interface SetariBaseLinker {
  inventory_id: number;
  depozit: string;
  sursa_id: number | null;
  status_nou_id: number;
  status_anulare_id: number | null;
  harta_stari: Record<string, string>;
  comenzi_active: boolean;
  stoc_activ: boolean;
}

/** Intoarce in Edinio comenzile stampilate care n-au plecat inca. Intoarce cate. */
async function intoarceNetrimisele(businessId: string): Promise<number> {
  const admin = createAdminClient();
  const { data } = await admin.from("baselinker_comenzi").select("order_id, stare, bl_order_id")
    .eq("business_id", businessId).not("order_id", "is", null).in("stare", ["asteapta_plata", "de_trimis", "eroare"]).limit(1000);
  let intoarse = 0;
  for (const r of (data ?? []) as { order_id: string; stare: string; bl_order_id: number | null }[]) {
    if (r.stare === "eroare" && r.bl_order_id !== null) continue;
    const { data: v } = await admin.rpc("baselinker_preia_in_edinio", { p_business: businessId, p_order: r.order_id, p_stari: [r.stare] });
    if (v === "preluata") intoarse++;
  }
  return intoarse;
}

export async function salveazaSetarileBaseLinker(businessId: string, s: SetariBaseLinker): Promise<Rezultat<{ intoarse: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const ctx = c.ctx;
  const o = await optiuniDeLaEi(ctx.token);
  if ("error" in o) return { error: o.error };

  const catalog = o.cataloage.find((x) => x.id === Number(s.inventory_id));
  if (!catalog) return { error: "Catalogul ales nu mai există în BaseLinker. Reîncarcă pagina." };
  const depozit = o.depozite.find((x) => x.cheie === s.depozit);
  if (!depozit || (catalog.depozite.length > 0 && !catalog.depozite.includes(depozit.cheie))) {
    return { error: "Depozitul ales nu ține de catalogul ales. Alege un depozit al catalogului." };
  }
  const idStare = (v: unknown) => (v == null ? null : o.stari.find((x) => x.id === Number(v))?.id ?? -1);
  const statusNou = idStare(s.status_nou_id);
  const statusAnulare = idStare(s.status_anulare_id);
  if (statusNou === null || statusNou === -1) return { error: "Alege starea în care intră comenzile noi în BaseLinker." };
  if (statusAnulare === -1) return { error: "Starea de anulare aleasă nu mai există în BaseLinker." };
  const sursa = s.sursa_id == null ? null : o.surse.find((x) => x.id === Number(s.sursa_id))?.id ?? -1;
  if (sursa === -1) return { error: "Sursa aleasă nu mai există în BaseLinker." };
  const harta = citesteHartaStarilor(s.harta_stari);
  for (const [id, tinta] of Object.entries(harta)) {
    if (!o.stari.some((x) => String(x.id) === id) || !TINTE.includes(tinta)) delete harta[id];
  }
  if (s.stoc_activ && ctx.canaleDirecte.length) return { error: mesajCanaleDirecte(ctx.canaleDirecte) };

  const admin = createAdminClient();
  const catalogNou = ctx.config.inventory_id !== catalog.id;
  const petic: Record<string, unknown> = {
    inventory_id: catalog.id, depozit: depozit.cheie, depozit_intern: depozit.intern, sursa_id: sursa,
    status_nou_id: statusNou, status_anulare_id: statusAnulare, harta_stari: harta,
    nume_stari: Object.fromEntries(o.stari.map((x) => [String(x.id), x.nume])),
    comenzi_active: s.comenzi_active === true, stoc_activ: s.stoc_activ === true,
    ...(s.stoc_activ && !ctx.config.stoc_activ ? { stoc_eroare: null, stoc_de_confirmat: null, stoc_confirmat_pana: null } : {}),
    ...(!s.stoc_activ ? { stoc_eroare: null, stoc_de_confirmat: null } : {}),
    /* Alt catalog: legaturile vechi arata spre produse care nu-s in el. Se refac la urmatoarea legare. */
    ...(catalogNou ? { legare_la: null, legare_raport: null } : {}),
  };
  if (catalogNou) {
    const { error } = await admin.from("baselinker_legaturi").delete().eq("business_id", businessId);
    if (error) return { error: "Legăturile vechi nu s-au putut șterge. Încearcă din nou." };
  }
  if (!(await patchBaseLinkerConfig(admin, businessId, petic))) return { error: "Setările nu s-au putut salva. Încearcă din nou." };
  /* Trimiterea oprita: comenzile netrimise se proceseaza din Edinio (altfel ar fi ramas ale nimanui). */
  const intoarse = ctx.config.comenzi_active && !s.comenzi_active ? await intoarceNetrimisele(businessId) : 0;
  revalidatePath(CALE);
  return { ok: true, intoarse };
}

/**
 * Deconectarea: comenzile netrimise se intorc in Edinio, tokenul se sterge, trimiterea si stocul se opresc. Comenzile
 * deja trimise raman in BaseLinker (acolo se proceseaza); din pagina lor se pot prelua in Edinio, cu confirmare.
 */
export async function deconecteazaBaseLinker(businessId: string): Promise<Rezultat<{ intoarse: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  /* Intai se opreste stampilarea (comenzile noi raman in Edinio), apoi se intorc cele netrimise. */
  if (!(await patchBaseLinkerConfig(admin, businessId, { comenzi_active: false, stoc_activ: false }))) {
    return { error: "Deconectarea nu s-a putut salva. Încearcă din nou." };
  }
  const intoarse = await intoarceNetrimisele(businessId);
  const ok = await patchBaseLinkerConfig(admin, businessId, {
    token: null, token_amprenta: null, connected: false, needs_reconnect: false, jurnal_ultimul_id: null,
    stoc_eroare: null, stoc_de_confirmat: null, comenzi_eroare: null,
  });
  if (!ok) return { error: "Deconectarea nu s-a putut salva. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true, intoarse };
}

/** „Sincronizeaza acum”: comenzile de trimis, oglinda si stocul, pentru magazinul acesta. */
export async function sincronizeazaBaseLinker(businessId: string): Promise<Rezultat<{ trimise: number; citite: number; stoc: number; oprit: string | null }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const admin = createAdminClient();
  try {
    const t = await trimiteComenzile(admin, c.ctx);
    const citite = c.ctx.config.needs_reconnect ? 0 : await oglindaComenzilor(admin, c.ctx);
    const s = c.ctx.config.needs_reconnect ? null : await aplicaStoculDinBaseLinker(admin, c.ctx);
    revalidatePath(CALE);
    if (c.ctx.config.needs_reconnect) return { error: "BaseLinker a refuzat tokenul. Reconectează contul." };
    return { ok: true, trimise: t.trimise, citite, stoc: s?.schimbate ?? 0, oprit: s?.oprit ?? null };
  } catch (e) {
    await logError({ action: "baselinker.sincronizeaza", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Sincronizarea s-a oprit la jumătate. Încearcă din nou." };
  }
}

/** Siguranta de masa: omul confirma ca citirea care golea mult stoc e buna. Se aplica pe loc. */
export async function confirmaStoculBaseLinker(businessId: string): Promise<Rezultat<{ schimbate: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const admin = createAdminClient();
  const pana = new Date(Date.now() + 60 * 60_000).toISOString();
  if (!(await patchBaseLinkerConfig(admin, businessId, { stoc_confirmat_pana: pana, stoc_de_confirmat: null, stoc_eroare: null }))) {
    return { error: "Confirmarea nu s-a putut salva. Încearcă din nou." };
  }
  c.ctx.config.stoc_confirmat_pana = pana;
  c.ctx.config.stoc_de_confirmat = null;
  c.ctx.config.stoc_eroare = null;
  try {
    const r = await aplicaStoculDinBaseLinker(admin, c.ctx);
    revalidatePath(CALE);
    if (r.oprit) return { error: c.ctx.config.stoc_eroare ?? "Stocul nu s-a putut aplica acum. Se reîncearcă singur." };
    return { ok: true, schimbate: r.schimbate };
  } catch (e) {
    await logError({ action: "baselinker.confirmaStocul", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Stocul nu s-a putut aplica acum. Se reîncearcă singur la următoarea trecere." };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE LEGATE
   ═══════════════════════════════════════════════════════════════════════════ */

export async function legaProduseleBaseLinker(businessId: string): Promise<Rezultat<{ raport: RezultatLegare }>> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  try {
    const r = await legaProdusele(createAdminClient(), c.ctx);
    if ("error" in r) return r;
    revalidatePath(CALE);
    return { ok: true, raport: r };
  } catch (e) {
    await logError({ action: "baselinker.legare", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Legarea s-a oprit la jumătate. Încearcă din nou." };
  }
}

export interface RandLegaturaBL {
  id: string;
  productId: string;
  produs: string;
  combinatie: string;
  sku: string | null;
  ean: string | null;
  blProductId: number;
  blVariantId: number;
  prin: string;
  stocBl: number | null;
  stocAplicat: number | null;
  cititLa: string | null;
}

export async function legaturileBaseLinker(businessId: string, pagina: number, cautare: string): Promise<Rezultat<{ randuri: RandLegaturaBL[]; total: number }>> {
  const g = await poarta(citire(VEDE_LISTARI), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const p = Math.max(0, Math.min(500, Math.floor(Number(pagina) || 0)));
  const PE_PAGINA = 50;
  let q = admin.from("baselinker_legaturi")
    .select("id, product_id, combinatie, sku, ean, bl_product_id, bl_variant_id, legat_prin, stoc_bl, stoc_aplicat, citit_la", { count: "exact" })
    .eq("business_id", businessId);
  /* Textul intra intr-un filtru `or` scris de mana: numai litere, cifre si cateva semne, nimic care sa-l rupa. */
  const text = String(cautare ?? "").slice(0, 60).replace(/[^\p{L}\p{N} ._\-/]/gu, " ").replace(/\s+/g, " ").trim();
  if (text) q = q.or(`sku.ilike.%${text}%,ean.ilike.%${text}%,combinatie.ilike.%${text}%`);
  const { data, count, error } = await q.order("actualizat_la", { ascending: false }).range(p * PE_PAGINA, p * PE_PAGINA + PE_PAGINA - 1);
  if (error) return { error: "Legăturile nu s-au putut citi. Încearcă din nou." };
  const randuri = (data ?? []) as { id: string; product_id: string; combinatie: string; sku: string | null; ean: string | null; bl_product_id: number; bl_variant_id: number; legat_prin: string; stoc_bl: number | null; stoc_aplicat: number | null; citit_la: string | null }[];
  const ids = [...new Set(randuri.map((r) => r.product_id))];
  const nume = new Map<string, string>();
  if (ids.length) {
    const { data: produse } = await admin.from("products").select("id, name").eq("business_id", businessId).in("id", ids);
    for (const x of (produse ?? []) as { id: string; name: string }[]) nume.set(x.id, x.name);
  }
  return {
    ok: true,
    total: count ?? randuri.length,
    randuri: randuri.map((r) => ({
      id: r.id, productId: r.product_id, produs: nume.get(r.product_id) ?? "Produs șters", combinatie: r.combinatie, sku: r.sku, ean: r.ean,
      blProductId: Number(r.bl_product_id), blVariantId: Number(r.bl_variant_id), prin: r.legat_prin, stocBl: r.stoc_bl, stocAplicat: r.stoc_aplicat, cititLa: r.citit_la,
    })),
  };
}

/**
 * Legarea de mana: articolul Edinio (dupa SKU-ul lui) de articolul BaseLinker (dupa SKU, EAN sau id).
 *
 * ⚠ NUMAI POTRIVIRI UNICE, de ambele parti: un cod gasit de doua ori nu leaga nimic (o legatura ghicita ar scadea
 * stocul altui produs). Un produs al lor CU variante nu se leaga: se leaga una dintre variante.
 */
export async function legaDeManaBaseLinker(businessId: string, skuEdinio: string, codBaseLinker: string): Promise<Rezultat> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const ctx = c.ctx;
  if (!ctx.config.inventory_id) return { error: "Alege întâi catalogul BaseLinker, în Setări." };
  const sku = skuNormal((skuEdinio ?? "").slice(0, 100));
  const cod = (codBaseLinker ?? "").trim().slice(0, 50);
  if (!sku || !cod) return { error: "Scrie SKU-ul din Edinio și codul din BaseLinker." };

  /* Articolul Edinio cu acest SKU: produsul simplu sau o combinatie. */
  const admin = createAdminClient();
  const articole: { productId: string; identitate: string; combinatie: string }[] = [];
  let dupa: string | null = null;
  for (let i = 0; i < 400; i++) {
    let q = admin.from("products").select("id, sku, page_sections").eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO).order("id").limit(500);
    if (dupa) q = q.gt("id", dupa);
    const { data, error } = await q;
    if (error) return { error: "Produsele nu s-au putut citi. Încearcă din nou." };
    const randuri = (data ?? []) as { id: string; sku: string | null; page_sections: unknown }[];
    for (const p of randuri) {
      const combos = combinatiiActiveUnice(parseVariants(p.page_sections));
      if (combos.length === 0 && skuNormal(p.sku) === sku) articole.push({ productId: p.id, identitate: "", combinatie: "" });
      for (const x of combos) if (skuNormal(x.sku) === sku) articole.push({ productId: p.id, identitate: identitateCombinatie(x), combinatie: x.title });
    }
    if (randuri.length < 500) break;
    dupa = randuri[randuri.length - 1].id;
  }
  if (articole.length === 0) return { error: "Niciun produs activ din Edinio nu are acest SKU." };
  if (articole.length > 1) return { error: "SKU-ul e pe mai multe articole în Edinio. Fă-l unic, apoi leagă din nou." };

  /* Articolul lor: dupa SKU, apoi EAN, apoi id. */
  const incercari: { filter_sku?: string; filter_ean?: string; filter_id?: number }[] = [{ filter_sku: cod }];
  if (eanNormal(cod)) incercari.push({ filter_ean: eanNormal(cod) });
  if (/^\d{1,15}$/.test(cod)) incercari.push({ filter_id: Number(cod) });
  let gasite: ProdusListaBL[] = [];
  for (const f of incercari) {
    const r = await cautaProduse(ctx.token, ctx.config.inventory_id, f);
    if (!r.ok) return { error: r.verdict === "trecatoare" ? "BaseLinker nu a răspuns acum. Încearcă din nou." : mesajBL(r.mesaj) };
    const parinti = new Set(r.data.filter((x) => Number(x.parent_id) > 0).map((x) => Number(x.parent_id)));
    gasite = r.data.filter((x) => {
      if (!(Number(x.parent_id) > 0) && parinti.has(Number(x.id))) return false;
      if (f.filter_sku) return skuNormal(x.sku) === skuNormal(cod);
      if (f.filter_ean) return eanNormal(x.ean) === eanNormal(cod);
      return Number(x.id) === f.filter_id;
    });
    if (gasite.length) break;
  }
  if (gasite.length === 0) return { error: "Codul nu se găsește în catalogul BaseLinker ales (ca SKU, EAN sau id de articol)." };
  if (gasite.length > 1) return { error: "Codul se găsește pe mai multe articole în BaseLinker. Folosește id-ul articolului." };
  const x = gasite[0];
  const parinte = Number(x.parent_id) > 0 ? Number(x.parent_id) : 0;
  const blProductId = parinte || Number(x.id);
  const blVariantId = parinte ? Number(x.id) : 0;

  /* Articolul lor nu poate sta pe doua articole de-ale noastre (stocul s-ar fi scris de doua ori). */
  const a = articole[0];
  const { data: ocupat } = await admin.from("baselinker_legaturi").select("product_id, identitate")
    .eq("business_id", businessId).eq("bl_product_id", blProductId).eq("bl_variant_id", blVariantId).limit(5);
  if (((ocupat ?? []) as { product_id: string; identitate: string }[]).some((o) => o.product_id !== a.productId || o.identitate !== a.identitate)) {
    return { error: "Articolul din BaseLinker e deja legat de alt produs din Edinio. Dezleagă-l întâi pe acela." };
  }
  const { error } = await admin.from("baselinker_legaturi").upsert({
    business_id: businessId, product_id: a.productId, identitate: a.identitate, combinatie: a.combinatie,
    bl_product_id: blProductId, bl_variant_id: blVariantId,
    sku: typeof x.sku === "string" && x.sku.trim() ? x.sku.trim() : null, ean: eanNormal(x.ean) || null,
    legat_prin: "manual", actualizat_la: new Date().toISOString(),
  }, { onConflict: "business_id,product_id,identitate" });
  if (error) return { error: "Legătura nu s-a putut salva. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/** Scoate o legatura. Una automata revine la urmatoarea legare, daca acele coduri inca se potrivesc. */
export async function dezleagaBaseLinker(businessId: string, legaturaId: string): Promise<Rezultat> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  if (!UUID.test(legaturaId ?? "")) return { error: "Legătura nu există." };
  const { error } = await createAdminClient().from("baselinker_legaturi").delete().eq("business_id", businessId).eq("id", legaturaId);
  if (error) return { error: "Legătura nu s-a putut scoate. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandComandaBL {
  orderId: string;
  numar: string;
  stare: string;
  blOrderId: number | null;
  statusBl: string | null;
  awb: string | null;
  factura: string | null;
  eroare: string | null;
  trimisaLa: string | null;
  actualizatLa: string;
}

export async function comenzileBaseLinker(businessId: string, stare: string, pagina: number): Promise<Rezultat<{ randuri: RandComandaBL[]; total: number }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const p = Math.max(0, Math.min(500, Math.floor(Number(pagina) || 0)));
  const PE_PAGINA = 30;
  let q = admin.from("baselinker_comenzi")
    .select("order_id, stare, bl_order_id, status_bl, awb, factura_nr, eroare, trimisa_la, actualizat_la", { count: "exact" })
    .eq("business_id", businessId).not("order_id", "is", null);
  if ((STARI_RAND as readonly string[]).includes(stare)) q = q.eq("stare", stare);
  const { data, count, error } = await q.order("actualizat_la", { ascending: false }).range(p * PE_PAGINA, p * PE_PAGINA + PE_PAGINA - 1);
  if (error) return { error: "Comenzile nu s-au putut citi. Încearcă din nou." };
  const randuri = (data ?? []) as { order_id: string; stare: string; bl_order_id: number | null; status_bl: number | null; awb: string | null; factura_nr: string | null; eroare: string | null; trimisa_la: string | null; actualizat_la: string }[];
  const numere = new Map<string, string>();
  const ids = randuri.map((r) => r.order_id);
  if (ids.length) {
    const { data: o } = await admin.from("orders").select("id, order_number").eq("business_id", businessId).in("id", ids);
    for (const x of (o ?? []) as { id: string; order_number: string }[]) numere.set(x.id, String(x.order_number));
  }
  const config = await citesteConfigulBaseLinker(admin, businessId).catch(() => null);
  return {
    ok: true,
    total: count ?? randuri.length,
    randuri: randuri.map((r) => ({
      orderId: r.order_id, numar: numere.get(r.order_id) ?? "?", stare: r.stare, blOrderId: r.bl_order_id,
      statusBl: r.status_bl ? config?.nume_stari?.[String(r.status_bl)] ?? `Starea ${r.status_bl}` : null,
      awb: r.awb, factura: r.factura_nr, eroare: r.eroare, trimisaLa: r.trimisa_la, actualizatLa: r.actualizat_la,
    })),
  };
}

const COLOANE_DESCHISE = `id, order_source, status, smartbill_invoice_number, oblio_invoice_number, fgo_invoice_number, facturis_invoice_key, factureaza_invoice_key, easybill_invoice_key, ${coloanelePortii().join(", ")}`;

/** Comenzile deschise din ultimele zile care ar putea pleca: fara factura si fara AWB in Edinio, nestampilate. */
async function comenzileDeschise(businessId: string, zile: number): Promise<string[] | { error: string }> {
  const z = Math.max(1, Math.min(30, Math.floor(Number(zile) || 7)));
  const { data, error } = await createAdminClient().from("orders").select(COLOANE_DESCHISE)
    .eq("business_id", businessId).in("status", ["pending", "confirmed", "processing"])
    .gte("created_at", new Date(Date.now() - z * 24 * 3600_000).toISOString()).limit(500);
  if (error) return { error: "Comenzile nu s-au putut citi." };
  return ((data ?? []) as unknown as Record<string, unknown>[]).filter((o) => {
    const src = o.order_source as Record<string, unknown> | null;
    if (src && typeof src === "object" && ("easysales" in src || "baselinker" in src || (typeof src.marketplace === "string" && src.marketplace))) return false;
    if (areFacturaEmisa(o)) return false;
    return Object.values(awburiDinRand(o)).every((v) => !v);
  }).map((o) => String(o.id));
}

/** Cate comenzi deschise ar pleca. Panoul o arata INAINTE. */
export async function numaraComenzileDeschiseBaseLinker(businessId: string, zile: number): Promise<Rezultat<{ cate: number }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const r = await comenzileDeschise(businessId, zile);
  return Array.isArray(r) ? { ok: true, cate: r.length } : r;
}

export async function trimiteComenzileDeschiseBaseLinker(businessId: string, zile: number): Promise<Rezultat<{ trimise: number; sarite: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const config = await citesteConfigulBaseLinker(createAdminClient(), businessId).catch(() => null);
  if (!config?.connected || !config.comenzi_active) return { error: "Pornește întâi trimiterea comenzilor, în Setări." };
  const ids = await comenzileDeschise(businessId, zile);
  if (!Array.isArray(ids)) return ids;
  const admin = createAdminClient();
  let trimise = 0;
  let sarite = 0;
  for (const id of ids) {
    const { data, error } = await admin.rpc("baselinker_stampileaza_existenta", { p_business: businessId, p_order: id });
    if (!error && data === "stampilata") trimise++;
    else sarite++;
  }
  revalidatePath(CALE);
  return { ok: true, trimise, sarite };
}

/* ─── Pe comanda ──────────────────────────────────────────────────────────── */

export interface StareComandaBaseLinker {
  stare: string;
  blOrderId: number | null;
  statusBl: string | null;
  awb: string | null;
  curier: string | null;
  trackingUrl: string | null;
  factura: string | null;
  eroare: string | null;
  trimisaLa: string | null;
  ultimaCitire: string | null;
  conectat: boolean;
  areStareDeAnulare: boolean;
}

export async function stareaBaseLinkerAComenzii(businessId: string, orderId: string): Promise<Rezultat<{ comanda: StareComandaBaseLinker | null }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comanda nu există." };
  const admin = createAdminClient();
  const [{ data, error }, config] = await Promise.all([
    admin.from("baselinker_comenzi").select("stare, bl_order_id, status_bl, awb, curier, tracking_url, factura_nr, eroare, trimisa_la, ultima_citire")
      .eq("business_id", businessId).eq("order_id", orderId).maybeSingle(),
    citesteConfigulBaseLinker(admin, businessId).catch(() => null),
  ]);
  if (error) return { error: "Legătura comenzii nu s-a putut citi." };
  if (!data) return { ok: true, comanda: null };
  const r = data as { stare: string; bl_order_id: number | null; status_bl: number | null; awb: string | null; curier: string | null; tracking_url: string | null; factura_nr: string | null; eroare: string | null; trimisa_la: string | null; ultima_citire: string | null };
  return {
    ok: true,
    comanda: {
      stare: r.stare, blOrderId: r.bl_order_id,
      statusBl: r.status_bl ? config?.nume_stari?.[String(r.status_bl)] ?? `Starea ${r.status_bl}` : null,
      awb: r.awb, curier: r.curier, trackingUrl: r.tracking_url, factura: r.factura_nr, eroare: r.eroare,
      trimisaLa: r.trimisa_la, ultimaCitire: r.ultima_citire,
      conectat: !!config?.connected && !config.needs_reconnect,
      areStareDeAnulare: !!config?.status_anulare_id,
    },
  };
}

async function legaturaComenzii(businessId: string, orderId: string): Promise<{ stare: string; blOrderId: number | null } | null | { error: string }> {
  const { data, error } = await createAdminClient().from("baselinker_comenzi").select("stare, bl_order_id").eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) return { error: "Legătura comenzii nu s-a putut citi. Încearcă din nou." };
  if (!data) return null;
  const r = data as { stare: string; bl_order_id: number | null };
  return { stare: r.stare, blOrderId: r.bl_order_id };
}

/**
 * „Preia in Edinio”. Netrimisa (sau disparuta de la ei): trece pe loc. Trimisa: cere confirmarea omului si, cand se
 * poate, o anuleaza INTAI la ei (starea de anulare aleasa in setari); abia apoi stampila devine `stapan: edinio`.
 * Fara conexiune sau fara stare de anulare, omul a confirmat ca o anuleaza el acolo.
 */
export async function preiaInEdinioBaseLinker(businessId: string, orderId: string, confirmat: boolean): Promise<Rezultat> {
  const g = await poarta("comenzi.editeaza", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comanda nu există." };
  const leg = await legaturaComenzii(businessId, orderId);
  if (leg && "error" in leg) return leg;
  if (!leg || leg.stare === "preluata") return { error: "Comanda nu se procesează în BaseLinker." };
  if (leg.stare === "in_curs") return { error: "Comanda tocmai pleacă în BaseLinker. Încearcă din nou peste un minut." };
  if (leg.stare === "anulata") return { error: "Comanda a fost anulată înainte să plece; n-are ce prelua." };
  const admin = createAdminClient();

  const trimisa = leg.stare === "trimisa" || leg.stare === "inchisa";
  if (trimisa) {
    if (!confirmat) return { error: "Comanda e deja în BaseLinker. Confirmă că vrei s-o anulezi acolo și s-o procesezi din Edinio." };
    if (leg.stare === "trimisa" && leg.blOrderId) {
      const ctx = await contextBaseLinker(admin, businessId).catch(() => null);
      if (ctx?.config.status_anulare_id) {
        const r = await schimbaStarea(ctx.token, leg.blOrderId, ctx.config.status_anulare_id);
        if (!r.ok) return { error: r.verdict === "trecatoare" ? "Nu am putut anula comanda în BaseLinker acum. Încearcă din nou." : `BaseLinker n-a anulat comanda: ${r.mesaj}` };
      }
    }
  } else if (!netrimisa({ stare: leg.stare, blOrderId: leg.blOrderId }) && leg.stare !== "eroare") {
    return { error: "Comanda nu e într-o stare din care se poate prelua." };
  }
  const { data, error } = await admin.rpc("baselinker_preia_in_edinio", { p_business: businessId, p_order: orderId, p_stari: [leg.stare] });
  if (error || data !== "preluata") return { error: "Comanda s-a schimbat între timp. Reîncarcă pagina și încearcă din nou." };
  revalidatePath(`/dashboard/orders/${orderId}`);
  return { ok: true };
}

/** „Anuleaza in BaseLinker”: intai la ei (starea de anulare), apoi in Edinio (stocul, daca n-a plecat), apoi GA4. */
export async function anuleazaInBaseLinker(businessId: string, orderId: string): Promise<Rezultat<{ avertisment: string | null }>> {
  const g = await poarta("comenzi.anuleaza", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comanda nu există." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const ctx = c.ctx;
  if (!ctx.config.status_anulare_id) return { error: "Alege în Setări starea de anulare din BaseLinker." };
  const leg = await legaturaComenzii(businessId, orderId);
  if (leg && "error" in leg) return leg;
  if (!leg || leg.stare !== "trimisa" || !leg.blOrderId) return { error: "Comanda nu e una trimisă și deschisă în BaseLinker." };
  const admin = createAdminClient();
  const { data: o } = await admin.from("orders").select("status, payment_status, payment_method").eq("id", orderId).eq("business_id", businessId).maybeSingle();
  if (!o) return { error: "Comanda nu există." };

  const r = await schimbaStarea(ctx.token, leg.blOrderId, ctx.config.status_anulare_id);
  if (!r.ok) return { error: r.verdict === "trecatoare" ? "Nu am putut anula comanda în BaseLinker acum. Încearcă din nou." : `BaseLinker n-a anulat comanda: ${r.mesaj}` };
  await admin.from("baselinker_comenzi").update({ stare: "inchisa", status_bl: ctx.config.status_anulare_id, ultima_citire: new Date().toISOString(), actualizat_la: new Date().toISOString() })
    .eq("business_id", businessId).eq("order_id", orderId).eq("stare", "trimisa");

  const comandaEdinio = o as { status: string; payment_status: string | null; payment_method: string | null };
  const plecata = comandaEdinio.status === "shipped" || comandaEdinio.status === "delivered";
  const t = await tranzitieComandaMarketplace(admin, { orderId, businessId, status: "cancelled", sursa: "baselinker", elibereazaStoc: !plecata });
  if (t !== "ok") return { error: "Comanda s-a anulat în BaseLinker, dar starea din Edinio nu s-a putut schimba. Reîncarcă pagina." };
  try {
    const { raporteazaRambursareaGa4 } = await import("@/lib/orders/ga4-comanda");
    await raporteazaRambursareaGa4(orderId, admin);
  } catch { /* GA4 nu opreste anularea */ }
  revalidatePath(`/dashboard/orders/${orderId}`);
  const ramburs = ["cash_on_delivery", "ramburs"].includes((comandaEdinio.payment_method ?? "").toLowerCase());
  return {
    ok: true,
    avertisment: comandaEdinio.payment_status === "paid" && !ramburs ? "Comanda era plătită online: banii NU s-au întors automat. Rambursează plata din procesatorul de plăți." : null,
  };
}

/**
 * „Retrimite”: o comanda refuzata (dupa ce omul a corectat-o), sau una disparuta de la ei. La cea disparuta se intreaba
 * INTAI BaseLinker: daca a reaparut, se reia urmarirea ei, nu se trimite a doua.
 */
export async function retrimiteInBaseLinker(businessId: string, orderId: string): Promise<Rezultat<{ mesaj: string }>> {
  const g = await poarta("comenzi.editeaza", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comanda nu există." };
  const leg = await legaturaComenzii(businessId, orderId);
  if (leg && "error" in leg) return leg;
  if (!leg || leg.stare !== "eroare") return { error: "Comanda nu e una care așteaptă retrimiterea." };
  const admin = createAdminClient();
  const { data: o } = await admin.from("orders").select("status").eq("id", orderId).eq("business_id", businessId).maybeSingle();
  if (!o) return { error: "Comanda nu există." };
  if (["cancelled", "refunded"].includes((o as { status: string }).status)) return { error: "Comanda e anulată în Edinio; n-are ce pleca." };

  const acum = new Date().toISOString();
  if (leg.blOrderId) {
    const c = await ctxSauEroare(businessId);
    if ("error" in c) return c;
    const r = await comanda(c.ctx.token, leg.blOrderId);
    if (!r.ok) return { error: r.verdict === "trecatoare" ? "BaseLinker nu a răspuns acum. Încearcă din nou." : mesajBL(r.mesaj) };
    if (r.data) {
      await admin.from("baselinker_comenzi").update({ stare: "trimisa", eroare: null, cautari: 0, ultima_citire: null, actualizat_la: acum })
        .eq("business_id", businessId).eq("order_id", orderId).eq("stare", "eroare");
      revalidatePath(`/dashboard/orders/${orderId}`);
      return { ok: true, mesaj: "Comanda există în BaseLinker; am reluat urmărirea ei." };
    }
  }
  const { data: prinsa } = await admin.from("baselinker_comenzi")
    .update({ stare: "de_trimis", bl_order_id: null, eroare: null, incercari: 0, cautari: 0, in_curs_la: null, status_bl: null, awb: null, curier: null, tracking_url: null, actualizat_la: acum })
    .eq("business_id", businessId).eq("order_id", orderId).eq("stare", "eroare").select("id");
  if (!prinsa?.length) return { error: "Comanda s-a schimbat între timp. Reîncarcă pagina." };
  revalidatePath(`/dashboard/orders/${orderId}`);
  return { ok: true, mesaj: "Comanda pleacă în BaseLinker în cel mult un minut." };
}

/** „Trimite din nou in BaseLinker” o comanda preluata in Edinio (fara factura si fara AWB facute aici). */
export async function trimiteInBaseLinker(businessId: string, orderId: string): Promise<Rezultat> {
  const g = await poarta("comenzi.editeaza", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comanda nu există." };
  const admin = createAdminClient();
  const { data: o, error } = await admin.from("orders").select(COLOANE_DESCHISE).eq("id", orderId).eq("business_id", businessId).maybeSingle();
  if (error || !o) return { error: "Comanda nu s-a putut citi." };
  const rand = o as unknown as Record<string, unknown>;
  if (areFacturaEmisa(rand)) return { error: "Comanda are deja factură în Edinio; în BaseLinker s-ar fi emis a doua." };
  if (Object.values(awburiDinRand(rand)).some((v) => !!v)) return { error: "Comanda are deja AWB în Edinio; în BaseLinker s-ar fi emis al doilea." };
  const { data, error: eR } = await admin.rpc("baselinker_stampileaza_existenta", { p_business: businessId, p_order: orderId });
  if (eR) return { error: "Comanda nu s-a putut trimite. Încearcă din nou." };
  const mesaje: Record<string, string> = {
    deja: "Comanda se procesează deja în BaseLinker.",
    inchisa: "Comanda e livrată sau anulată; n-are ce pleca.",
    refuzata: "Comanda nu poate pleca: trimiterea comenzilor e oprită, contul cere reconectare, sau comanda are fișiere de personalizare.",
    negasita: "Comanda nu există.",
  };
  if (data !== "stampilata") return { error: mesaje[String(data)] ?? "Comanda nu s-a putut trimite." };
  revalidatePath(`/dashboard/orders/${orderId}`);
  return { ok: true };
}
