"use server";

/**
 * Actiunile panoului Altex.
 *
 * ═══ CE NU COBOARA NICIODATA IN BROWSER ═══
 *
 * Cheia privata si cheia adresei de aprobari. Stau criptate in `altex_config`; pagina primeste doar
 * `areCheiePrivata` / `areAdresaAprobari`. Adresa de aprobari (care contine cheia) se cere separat, numai cand
 * omul apasa „Arată”.
 *
 * ⚠ Citirea cheilor se face cu cheia de serviciu, DUPA poarta: vederea `store_settings` nu decripteaza pentru
 * `authenticated`.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, citire, type Cerinta } from "@/lib/acces/cerinte";
import { refuzaContFolositDeAltMagazin } from "@/lib/integrari/cont-marketplace-unic";
import { refuzaCanalDeclaratLaEasySales } from "@/lib/easysales/exclusivitate";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { cotaTva } from "@/lib/pepita/pret";
import { comandaAltex, verificaCheileAltex } from "@/lib/altex/client";
import { altexGloballyEnabled, citesteConfigulAltex, citesteHarta, configAltexFaraSecrete, patchAltexConfig } from "@/lib/altex/config";
import { adresaAprobarilor, amprentaCheii as amprentaAprobari, cheieAprobariNoua } from "@/lib/altex/aprobare";
import { atributele, atributeleDinCache, categoriile, curierii, locatiile, seturile } from "@/lib/altex/nomenclator";
import { articoleleAltex, type ProblemaAltex, type ProdusDeMapat } from "@/lib/altex/mapare";
import { COLOANE_PRODUS_ALTEX, contextAltex, punePeAltex, type ContextAltex } from "@/lib/altex/oferte";
import { ingereazaComandaAltex } from "@/lib/altex/ingest";
import { MOTIVE_ANULARE, genereazaAwbPrinAltex, schimbaStareaLaAltex, type CerereAwbAltex } from "@/lib/altex/comanda";
import type { AtributAltex, CategorieAltex, ComandaAltex, SetAtributeAltex } from "@/lib/altex/types";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi. */
const { magazinulMeuSauNimic } = poartaIntegrarii("Altex");

const CALE = "/dashboard/features/altex";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHEIE = /^[A-Za-z0-9._~+/=-]{8,200}$/;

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

async function ctxSauEroare(businessId: string): Promise<{ ctx: ContextAltex } | { error: string }> {
  const ctx = await contextAltex(createAdminClient(), businessId).catch(() => null);
  if (!ctx) return { error: "Contul Altex nu e conectat sau cheile au fost refuzate. Reconectează-l." };
  return { ctx };
}

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA SI CONECTAREA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StareAltex {
  config: ReturnType<typeof configAltexFaraSecrete>;
  disponibila: boolean;
  produseAlese: number;
  oferte: Record<string, number>;
  coada: { inAsteptare: number; abandonate: number };
  comenziProblema: number;
  comenziTotal: number;
  retururi: number;
}

export async function getStareAltex(businessId: string): Promise<Rezultat<{ stare: StareAltex }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  try {
    const config = await citesteConfigulAltex(admin, businessId);
    if (!config) return { error: "Setările magazinului nu există." };
    const [alese, oferte, coada, abandonate, probleme, total, retururi] = await Promise.all([
      admin.from("altex_produse").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("inclus", true),
      admin.from("altex_oferte").select("stare").eq("business_id", businessId).limit(5000),
      admin.from("altex_sync_queue").select("id", { count: "exact", head: true }).eq("business_id", businessId).is("abandonat_la", null),
      admin.from("altex_sync_queue").select("id", { count: "exact", head: true }).eq("business_id", businessId).not("abandonat_la", "is", null),
      admin.from("altex_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId).neq("stare", "importata"),
      admin.from("altex_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId),
      admin.from("altex_retururi").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    ]);
    const peStare: Record<string, number> = {};
    for (const r of (oferte.data ?? []) as { stare: string }[]) peStare[r.stare] = (peStare[r.stare] ?? 0) + 1;
    return {
      ok: true,
      stare: {
        config: configAltexFaraSecrete(config),
        disponibila: altexGloballyEnabled(),
        produseAlese: alese.count ?? 0,
        oferte: peStare,
        coada: { inAsteptare: coada.count ?? 0, abandonate: abandonate.count ?? 0 },
        comenziProblema: probleme.count ?? 0,
        comenziTotal: total.count ?? 0,
        retururi: retururi.count ?? 0,
      },
    };
  } catch (e) {
    await logError({ action: "altex.stare", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut citi starea integrării. Încearcă din nou." };
  }
}

/**
 * Conecteaza contul Altex cu cheia publica si cea privata.
 *
 * ⚠ CHEILE SE VERIFICA PE VIU inainte de salvare (lista curierilor, cel mai ieftin apel autentificat). Salvate fara
 * verificare, ar fi aratat „Conectat” si ar fi picat la prima citire de comenzi, in cron, unde nu le vede nimeni.
 */
export async function conecteazaAltex(businessId: string, publicaBruta: string, privataBruta: string): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  if (!altexGloballyEnabled()) return { error: "Integrarea Altex este oprită temporar pe platformă." };
  const publica = String(publicaBruta ?? "").trim();
  const privata = String(privataBruta ?? "").trim();
  if (!CHEIE.test(publica) || !CHEIE.test(privata)) return { error: "Cheile nu au forma așteptată. Copiază-le din contul Altex Marketplace (Setări API)." };
  if (publica === privata) return { error: "Cheia publică și cea privată nu pot fi aceleași." };

  const admin = createAdminClient();
  const refuzCont = await refuzaContFolositDeAltMagazin("altex", businessId, { id: publica });
  if (refuzCont) return { error: refuzCont };
  const refuzEs = await refuzaCanalDeclaratLaEasySales(admin, businessId, "altex", "ro");
  if (refuzEs) return { error: refuzEs };

  const r = await verificaCheileAltex({ publica, privata });
  if (!r.ok) {
    if (r.verdict === "chei") return { error: "Altex a refuzat cheile. Verifică-le în contul Altex Marketplace și copiază-le din nou." };
    return { error: `Nu am putut verifica cheile la Altex: ${r.mesaj} Încearcă din nou.` };
  }

  const existenta = await citesteConfigulAltex(admin, businessId).catch(() => null);
  const petic: Record<string, unknown> = {
    connected: true, public_key: publica, private_key: privata, needs_reconnect: false,
    conectat_la: new Date().toISOString(), comenzi_eroare: null,
  };
  /* Cheia adresei de aprobari se naste la prima conectare si nu se schimba la reconectare: adresa e deja la ei. */
  if (!existenta?.callback_amprenta) {
    const cheie = cheieAprobariNoua();
    petic.callback_token = cheie;
    petic.callback_amprenta = amprentaAprobari(cheie);
  }
  if (!(await patchAltexConfig(admin, businessId, petic))) return { error: "Nu am putut salva conectarea. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/**
 * Deconectarea: se sterge cheia privata. Evidenta (oferte, comenzi) ramane.
 * ⚠ Ofertele raman la Altex cu ultimul stoc trimis: de aceea panoul cere intai „Oprește toate ofertele”.
 */
export async function deconecteazaAltex(businessId: string): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const ok = await patchAltexConfig(createAdminClient(), businessId, { connected: false, private_key: null, needs_reconnect: false });
  if (!ok) return { error: "Nu am putut deconecta. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

export async function salveazaSetariAltex(businessId: string, intrare: Record<string, unknown>): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const petic: Record<string, unknown> = {};
  const intreg = (v: unknown, min: number, max: number, nume: string): number | string => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : `${nume} trebuie să fie între ${min} și ${max}.`;
  };
  for (const [camp, min, max, nume] of [
    ["livrare_min", 1, 60, "Termenul minim de livrare"], ["livrare_max", 1, 90, "Termenul maxim de livrare"],
    ["safety_stock", 0, 10_000, "Stocul de siguranță"], ["marja_minima", 0, 50, "Coborârea maximă a prețului"],
    ["zile_comenzi", 3, 90, "Fereastra comenzilor"],
  ] as const) {
    if (intrare[camp] === undefined) continue;
    const v = intreg(intrare[camp], min, max, nume);
    if (typeof v === "string") return { error: v };
    petic[camp] = v;
  }
  if (petic.livrare_min != null && petic.livrare_max != null && Number(petic.livrare_max) < Number(petic.livrare_min)) {
    return { error: "Termenul maxim de livrare nu poate fi mai mic decât cel minim." };
  }
  if (intrare.maxim_pe_comanda !== undefined) {
    if (intrare.maxim_pe_comanda === null || intrare.maxim_pe_comanda === "") petic.maxim_pe_comanda = null;
    else {
      const v = intreg(intrare.maxim_pe_comanda, 1, 999, "Cantitatea maximă pe comandă");
      if (typeof v === "string") return { error: v };
      petic.maxim_pe_comanda = v;
    }
  }
  if (intrare.tva !== undefined) {
    if (intrare.tva === null || intrare.tva === "") petic.tva = null;
    else {
      const n = Number(intrare.tva);
      if (!Number.isFinite(n) || n < 0 || n > 100) return { error: "Cota de TVA trebuie să fie între 0 și 100." };
      petic.tva = n;
    }
  }
  if (intrare.strategie_pret !== undefined) {
    const s = (intrare.strategie_pret ?? {}) as { fel?: unknown; valoare?: unknown };
    const fel = s.fel === "procent" || s.fel === "fix" ? s.fel : "identic";
    const valoare = Number(s.valoare);
    if (fel !== "identic" && !Number.isFinite(valoare)) return { error: "Ajustarea prețului nu e un număr." };
    if (fel === "procent" && (valoare < -50 || valoare > 300)) return { error: "Ajustarea procentuală trebuie să fie între -50% și +300%." };
    petic.strategie_pret = fel === "identic" ? { fel, valoare: 0 } : { fel, valoare };
  }
  if (intrare.factureaza_clientul !== undefined) petic.factureaza_clientul = intrare.factureaza_clientul === true;
  if (intrare.accepta_automat !== undefined) petic.accepta_automat = intrare.accepta_automat === true;
  if (Object.keys(petic).length === 0) return { ok: true };

  const admin = createAdminClient();
  if (!(await patchAltexConfig(admin, businessId, petic))) return { error: "Nu am putut salva setările. Încearcă din nou." };
  /* Pretul, TVA-ul si termenele schimba ofertele: toate produsele alese se retrimit (amprenta opreste ce e la fel). */
  if (["tva", "livrare_min", "livrare_max", "maxim_pe_comanda", "strategie_pret", "marja_minima", "safety_stock"].some((k) => k in petic)) {
    await retrimiteToateOfertele(admin, businessId);
  }
  revalidatePath(CALE);
  return { ok: true };
}

async function retrimiteToateOfertele(admin: ReturnType<typeof createAdminClient>, businessId: string): Promise<void> {
  let dupa: string | null = null;
  for (let i = 0; i < 40; i++) {
    let q = admin.from("altex_produse").select("product_id").eq("business_id", businessId).eq("inclus", true).order("product_id").limit(500);
    if (dupa) q = q.gt("product_id", dupa);
    const { data, error } = await q;
    if (error || !data?.length) return;
    const ids = (data as { product_id: string }[]).map((r) => r.product_id);
    await punePeAltex(admin, businessId, ids, "oferta");
    dupa = ids[ids.length - 1];
    if (ids.length < 500) return;
  }
}

/** Adresa de aprobari, cu cheia in ea. Se cere numai cand omul apasa „Arată”. */
export async function dezvaluieAdresaAprobarilorAltex(businessId: string): Promise<Rezultat<{ adresa: string }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const config = await citesteConfigulAltex(createAdminClient(), businessId).catch(() => null);
  if (!config?.callback_token) return { error: "Adresa nu există încă. Conectează contul întâi." };
  return { ok: true, adresa: adresaAprobarilor(businessId, config.callback_token) };
}

export async function rotesteCheiaAprobarilorAltex(businessId: string): Promise<Rezultat<{ adresa: string }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const cheie = cheieAprobariNoua();
  if (!(await patchAltexConfig(createAdminClient(), businessId, { callback_token: cheie, callback_amprenta: amprentaAprobari(cheie) }))) {
    return { error: "Nu am putut genera cheia nouă. Încearcă din nou." };
  }
  revalidatePath(CALE);
  return { ok: true, adresa: adresaAprobarilor(businessId, cheie) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CATEGORIILE SI ATRIBUTELE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface CategoriiAltex {
  categorii: { id: number; nume: string; cale: string; nivel: number | null; setId: number | null }[];
  seturi: { id: number; nume: string; sugerate: number[] }[];
  /** Categoriile magazinului (dupa nume), cu cate produse active are fiecare. */
  aleMagazinului: { nume: string; produse: number }[];
  harta: Record<string, { categorie_id: number; set_atribute_id: number; nume?: string }>;
  dinCache: boolean;
}

export async function categoriileAltex(businessId: string, forteaza = false): Promise<Rezultat<{ date: CategoriiAltex }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const admin = createAdminClient();
  const [cat, set] = await Promise.all([
    categoriile(admin, businessId, c.ctx.chei, forteaza),
    seturile(admin, businessId, c.ctx.chei, forteaza),
  ]);
  if ("error" in cat) return { error: `Altex: ${cat.error}` };
  if ("error" in set) return { error: `Altex: ${set.error}` };

  const peCategorie = new Map<string, number>();
  let dupa: string | null = null;
  for (let i = 0; i < 20; i++) {
    let q = admin.from("products").select("id, category").eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO).order("id").limit(1000);
    if (dupa) q = q.gt("id", dupa);
    const { data, error } = await q;
    if (error) return { error: "Nu am putut citi categoriile magazinului." };
    const randuri = (data ?? []) as { id: string; category: string | null }[];
    for (const r of randuri) {
      const n = (r.category ?? "").trim();
      if (n) peCategorie.set(n, (peCategorie.get(n) ?? 0) + 1);
    }
    if (randuri.length < 1000) break;
    dupa = randuri[randuri.length - 1].id;
  }
  const setPe = (x: CategorieAltex): number | null => {
    const s = x.attribute_set as { id?: unknown } | null | undefined;
    const n = Number(s?.id);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  return {
    ok: true,
    date: {
      categorii: cat.date.filter((x) => x && Number.isSafeInteger(Number(x.id)) && x.is_active !== 0).map((x) => ({
        id: Number(x.id), nume: String(x.name ?? ""), cale: String(x.path ?? x.url_path ?? x.name ?? ""),
        nivel: x.level ?? null, setId: setPe(x),
      })),
      seturi: (set.date as SetAtributeAltex[]).filter((x) => Number.isSafeInteger(Number(x?.id))).map((x) => ({
        id: Number(x.id), nume: String(x.name ?? `Set ${x.id}`), sugerate: Array.isArray(x.suggested_categories) ? x.suggested_categories.map(Number) : [],
      })),
      aleMagazinului: [...peCategorie.entries()].map(([nume, produse]) => ({ nume, produse })).sort((a, b) => b.produse - a.produse),
      harta: c.ctx.config.harta_categorii,
      dinCache: cat.din === "cache" && set.din === "cache",
    },
  };
}

/** Harta categoriilor, scrisa INTREAGA (imbinarea din baza e numai la nivelul de sus). */
export async function salveazaHartaCategoriilorAltex(businessId: string, harta: Record<string, unknown>): Promise<Rezultat<{ retrimise: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const curata = citesteHarta(harta);
  if (Object.keys(curata).length > 2000) return { error: "Prea multe categorii într-o singură salvare." };
  const admin = createAdminClient();
  if (!(await patchAltexConfig(admin, businessId, { harta_categorii: curata }))) return { error: "Nu am putut salva harta. Încearcă din nou." };
  /* Produsele alese din categoriile schimbate se publica din nou (creeaza ce lipseste; amprenta opreste ce e la fel). */
  const nume = Object.keys(curata);
  let retrimise = 0;
  if (nume.length) {
    const { data } = await admin.from("altex_produse").select("product_id, products!inner(category)").eq("business_id", businessId).eq("inclus", true)
      .in("products.category", nume.slice(0, 500)).limit(5000);
    const ids = ((data ?? []) as { product_id: string }[]).map((r) => r.product_id);
    retrimise = await punePeAltex(admin, businessId, ids, "publicare");
  }
  revalidatePath(CALE);
  return { ok: true, retrimise };
}

export async function atributeleSetuluiAltex(businessId: string, setId: number, forteaza = false): Promise<Rezultat<{ atribute: AtributAltex[] }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const id = Number(setId);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "Set de atribute necunoscut." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const r = await atributele(createAdminClient(), businessId, c.ctx.chei, id, forteaza);
  if ("error" in r) return { error: `Altex: ${r.error}` };
  return { ok: true, atribute: r.date };
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandProdusAltex {
  id: string;
  nume: string;
  poza: string | null;
  categorie: string | null;
  inclus: boolean;
  oferte: { cod: string; combinatie: string; stare: string; eroare: string | null; stoc: number | null; pret: number | null }[];
  probleme: ProblemaAltex[];
}

const PE_PAGINA = 30;

export async function listaProduseAltex(businessId: string, optiuni: { pagina?: number; cautare?: string; doarAlese?: boolean } = {}): Promise<Rezultat<{
  produse: RandProdusAltex[]; total: number; pagina: number; pagini: number;
}>> {
  const g = await poarta(citire(VEDE_LISTARI), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  try {
    const config = await citesteConfigulAltex(admin, businessId);
    if (!config) return { error: "Setările magazinului nu există." };
    const { data: s } = await admin.from("store_settings").select("vat_enabled, vat_rate, prices_include_vat").eq("business_id", businessId).maybeSingle();
    const st = (s ?? {}) as { vat_enabled?: boolean | null; vat_rate?: number | null; prices_include_vat?: boolean | null };
    const magazin = { vat_enabled: st.vat_enabled ?? false, vat_rate: Number(st.vat_rate ?? 0), prices_include_vat: st.prices_include_vat ?? true };

    const cautare = String(optiuni.cautare ?? "").trim().slice(0, 100).replace(/[%_,()]/g, " ");
    const pagina = Math.max(1, Math.floor(Number(optiuni.pagina) || 1));
    let ids: string[] | null = null;
    if (optiuni.doarAlese) {
      const { data } = await admin.from("altex_produse").select("product_id").eq("business_id", businessId).eq("inclus", true).limit(5000);
      ids = ((data ?? []) as { product_id: string }[]).map((r) => r.product_id);
      if (ids.length === 0) return { ok: true, produse: [], total: 0, pagina: 1, pagini: 1 };
    }
    let q = admin.from("products").select(COLOANE_PRODUS_ALTEX, { count: "exact" }).eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO);
    if (cautare) q = q.ilike("name", `%${cautare}%`);
    if (ids) q = q.in("id", ids.slice(0, 1000));
    const { data, error, count } = await q.order("name").range((pagina - 1) * PE_PAGINA, pagina * PE_PAGINA - 1);
    if (error) throw error;
    const produse = (data ?? []) as unknown as ProdusDeMapat[];
    const pid = produse.map((p) => p.id);
    const [{ data: alese }, { data: oferte }] = await Promise.all([
      admin.from("altex_produse").select("product_id, inclus, categorie_id, set_atribute_id, atribute").eq("business_id", businessId).in("product_id", pid.length ? pid : ["00000000-0000-0000-0000-000000000000"]),
      admin.from("altex_oferte").select("product_id, cod_vanzator, combinatie, stare, eroare, stoc_trimis, pret_trimis").eq("business_id", businessId).in("product_id", pid.length ? pid : ["00000000-0000-0000-0000-000000000000"]),
    ]);
    const alegeri = new Map(((alese ?? []) as { product_id: string; inclus: boolean; categorie_id: number | null; set_atribute_id: number | null; atribute: Record<string, unknown> }[]).map((r) => [r.product_id, r]));
    const ofPe = new Map<string, RandProdusAltex["oferte"]>();
    for (const o of (oferte ?? []) as { product_id: string; cod_vanzator: string; combinatie: string; stare: string; eroare: string | null; stoc_trimis: number | null; pret_trimis: number | null }[]) {
      if (!ofPe.has(o.product_id)) ofPe.set(o.product_id, []);
      ofPe.get(o.product_id)!.push({ cod: o.cod_vanzator, combinatie: o.combinatie, stare: o.stare, eroare: o.eroare, stoc: o.stoc_trimis, pret: o.pret_trimis != null ? Number(o.pret_trimis) : null });
    }
    const atributeCache = new Map<number, AtributAltex[] | null>();
    const randuri: RandProdusAltex[] = [];
    for (const p of produse) {
      const a = alegeri.get(p.id);
      const setId = Number(a?.set_atribute_id ?? (p.category ? config.harta_categorii[p.category]?.set_atribute_id : 0) ?? 0);
      if (setId && !atributeCache.has(setId)) atributeCache.set(setId, await atributeleDinCache(admin, businessId, setId));
      const { probleme } = articoleleAltex(p, { config, magazin, atributeSet: setId ? atributeCache.get(setId) ?? null : null }, {
        categorie_id: a?.categorie_id, set_atribute_id: a?.set_atribute_id, atribute: a?.atribute ?? {},
      });
      const poze = Array.isArray(p.images) ? (p.images as unknown[]).map(String) : [];
      randuri.push({ id: p.id, nume: p.name, poza: poze[0] ?? null, categorie: p.category, inclus: a?.inclus === true, oferte: ofPe.get(p.id) ?? [], probleme });
    }
    const total = count ?? 0;
    return { ok: true, produse: randuri, total, pagina, pagini: Math.max(1, Math.ceil(total / PE_PAGINA)) };
  } catch (e) {
    await logError({ action: "altex.produse", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut citi produsele. Încearcă din nou." };
  }
}

/** Alege (sau scoate) produse pentru Altex. Alese, pleaca la publicare; scoase, ofertele lor se opresc. */
export async function setareProduseAltex(businessId: string, productIds: string[], inclus: boolean): Promise<Rezultat<{ schimbate: number }>> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const ids = [...new Set((Array.isArray(productIds) ? productIds : []).filter((x) => typeof x === "string" && UUID.test(x)))].slice(0, 1000);
  if (ids.length === 0) return { ok: true, schimbate: 0 };
  const admin = createAdminClient();
  /* ⚠ Numai produsele magazinului asta: un id strain nu intra in tabela altui magazin. */
  const { data: ale, error: eAle } = await admin.from("products").select("id").eq("business_id", businessId).in("id", ids);
  if (eAle) return { error: "Nu am putut verifica produsele. Încearcă din nou." };
  const bune = ((ale ?? []) as { id: string }[]).map((r) => r.id);
  if (bune.length === 0) return { ok: true, schimbate: 0 };
  const acum = new Date().toISOString();
  const { error } = await admin.from("altex_produse").upsert(
    bune.map((product_id) => ({ business_id: businessId, product_id, inclus: inclus === true, actualizat_la: acum })),
    { onConflict: "business_id,product_id" },
  );
  if (error) return { error: "Nu am putut salva alegerea. Încearcă din nou." };
  await punePeAltex(admin, businessId, bune, inclus ? "publicare" : "retragere");
  revalidatePath(CALE);
  return { ok: true, schimbate: bune.length };
}

/** Republicarea ceruta de om (dupa ce a reparat ce lipsea): reia si articolele cazute. */
export async function publicaDinNouAltex(businessId: string, productIds: string[]): Promise<Rezultat<{ puse: number }>> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const ids = [...new Set((Array.isArray(productIds) ? productIds : []).filter((x) => typeof x === "string" && UUID.test(x)))].slice(0, 1000);
  const admin = createAdminClient();
  const { data } = await admin.from("altex_produse").select("product_id").eq("business_id", businessId).eq("inclus", true).in("product_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  const puse = await punePeAltex(admin, businessId, ((data ?? []) as { product_id: string }[]).map((r) => r.product_id), "publicare");
  revalidatePath(CALE);
  return { ok: true, puse };
}

/** Opreste TOATE ofertele la Altex (status 0, stoc 0). Inainte de deconectare sau de o pauza. */
export async function opresteToateOferteleAltex(businessId: string): Promise<Rezultat<{ puse: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const { data, error } = await admin.from("altex_oferte").select("product_id").eq("business_id", businessId).neq("stare", "retras").not("product_id", "is", null).limit(10_000);
  if (error) return { error: "Nu am putut citi ofertele. Încearcă din nou." };
  const ids = [...new Set(((data ?? []) as { product_id: string }[]).map((r) => r.product_id))];
  const { error: eUp } = await admin.from("altex_produse").update({ inclus: false, actualizat_la: new Date().toISOString() }).eq("business_id", businessId).in("product_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  if (eUp) return { error: "Nu am putut salva. Încearcă din nou." };
  const puse = await punePeAltex(admin, businessId, ids, "retragere");
  revalidatePath(CALE);
  return { ok: true, puse };
}

/** Elementele abandonate ale cozii se reaprind (dupa ce omul a reparat cauza). */
export async function reaprindeCoadaAltex(businessId: string): Promise<Rezultat<{ reaprinse: number }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const { data, error } = await createAdminClient().from("altex_sync_queue")
    .update({ abandonat_la: null, attempts: 0, pauze: 0, next_retry_at: null, last_error: null })
    .eq("business_id", businessId).not("abandonat_la", "is", null).select("id");
  if (error) return { error: "Nu am putut reaprinde coada. Încearcă din nou." };
  return { ok: true, reaprinse: (data ?? []).length };
}

export interface FisaAltex {
  produs: { id: string; nume: string; categorie: string | null };
  inclus: boolean;
  categorieId: number | null;
  setId: number | null;
  atribute: Record<string, unknown>;
  dinHarta: { categorie_id: number; set_atribute_id: number } | null;
  atributeSet: AtributAltex[] | null;
  probleme: ProblemaAltex[];
  oferte: { cod: string; combinatie: string; stare: string; eroare: string | null; motive: unknown; stoc: number | null; pret: number | null; altexProductId: string | null; altexOfferId: number | null }[];
}

export async function fisaProdusuluiAltex(businessId: string, productId: string): Promise<Rezultat<{ fisa: FisaAltex }>> {
  const g = await poarta(citire(VEDE_LISTARI), businessId);
  if ("error" in g) return g;
  if (!UUID.test(productId ?? "")) return { error: "Produs necunoscut." };
  const admin = createAdminClient();
  const config = await citesteConfigulAltex(admin, businessId).catch(() => null);
  if (!config) return { error: "Nu am putut citi setările." };
  const [{ data: p }, { data: a }, { data: o }, { data: s }] = await Promise.all([
    admin.from("products").select(COLOANE_PRODUS_ALTEX).eq("business_id", businessId).eq("id", productId).maybeSingle(),
    admin.from("altex_produse").select("inclus, categorie_id, set_atribute_id, atribute").eq("business_id", businessId).eq("product_id", productId).maybeSingle(),
    admin.from("altex_oferte").select("cod_vanzator, combinatie, stare, eroare, motive_respingere, stoc_trimis, pret_trimis, altex_product_id, altex_offer_id").eq("business_id", businessId).eq("product_id", productId),
    admin.from("store_settings").select("vat_enabled, vat_rate, prices_include_vat").eq("business_id", businessId).maybeSingle(),
  ]);
  const produs = p as unknown as ProdusDeMapat | null;
  if (!produs) return { error: "Produs negăsit." };
  const ale = a as { inclus: boolean; categorie_id: number | null; set_atribute_id: number | null; atribute: Record<string, unknown> } | null;
  const dinHarta = produs.category ? config.harta_categorii[produs.category] ?? null : null;
  const setId = ale?.set_atribute_id ?? dinHarta?.set_atribute_id ?? null;
  const atributeSet = setId ? await atributeleDinCache(admin, businessId, setId) : null;
  const st = (s ?? {}) as { vat_enabled?: boolean | null; vat_rate?: number | null; prices_include_vat?: boolean | null };
  const { probleme } = articoleleAltex(produs, {
    config, magazin: { vat_enabled: st.vat_enabled ?? false, vat_rate: Number(st.vat_rate ?? 0), prices_include_vat: st.prices_include_vat ?? true }, atributeSet,
  }, { categorie_id: ale?.categorie_id, set_atribute_id: ale?.set_atribute_id, atribute: ale?.atribute ?? {} });
  return {
    ok: true,
    fisa: {
      produs: { id: produs.id, nume: produs.name, categorie: produs.category },
      inclus: ale?.inclus === true,
      categorieId: ale?.categorie_id ?? null,
      setId: ale?.set_atribute_id ?? null,
      atribute: ale?.atribute ?? {},
      dinHarta: dinHarta ? { categorie_id: dinHarta.categorie_id, set_atribute_id: dinHarta.set_atribute_id } : null,
      atributeSet,
      probleme,
      oferte: ((o ?? []) as Record<string, unknown>[]).map((r) => ({
        cod: String(r.cod_vanzator), combinatie: String(r.combinatie ?? ""), stare: String(r.stare), eroare: (r.eroare as string | null) ?? null,
        motive: r.motive_respingere ?? [], stoc: (r.stoc_trimis as number | null) ?? null, pret: r.pret_trimis != null ? Number(r.pret_trimis) : null,
        altexProductId: (r.altex_product_id as string | null) ?? null, altexOfferId: (r.altex_offer_id as number | null) ?? null,
      })),
    },
  };
}

/** Alegerile pe produs: categoria si setul (cand difera de harta) si valorile atributelor. */
export async function salveazaFisaProdusuluiAltex(businessId: string, productId: string, fisa: {
  categorie_id?: unknown; set_atribute_id?: unknown; atribute?: unknown;
}): Promise<Rezultat> {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  if (!UUID.test(productId ?? "")) return { error: "Produs necunoscut." };
  const admin = createAdminClient();
  const { data: p } = await admin.from("products").select("id").eq("business_id", businessId).eq("id", productId).maybeSingle();
  if (!p) return { error: "Produs negăsit." };
  const id = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const atribute: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((fisa.atribute && typeof fisa.atribute === "object" ? fisa.atribute : {}) as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9_]{1,80}$/.test(k)) continue;
    if (v == null || v === "") continue;
    if (Array.isArray(v)) atribute[k] = v.slice(0, 50).map((x) => String(x).slice(0, 100));
    else if (typeof v === "number" || typeof v === "string") atribute[k] = typeof v === "string" ? v.slice(0, 255) : v;
  }
  if (Object.keys(atribute).length > 200) return { error: "Prea multe atribute." };
  const { error } = await admin.from("altex_produse").upsert({
    business_id: businessId, product_id: productId, inclus: true,
    categorie_id: id(fisa.categorie_id), set_atribute_id: id(fisa.set_atribute_id), atribute: atribute as never,
    actualizat_la: new Date().toISOString(),
  }, { onConflict: "business_id,product_id" });
  if (error) return { error: "Nu am putut salva fișa. Încearcă din nou." };
  await punePeAltex(admin, businessId, [productId], "publicare");
  revalidatePath(CALE);
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandComandaAltex {
  id: string;
  altexId: number;
  cod: string | null;
  orderId: string | null;
  stare: string;
  motiv: string | null;
  statusLaEi: number | null;
  livrarePrinAltex: boolean;
  awbNumar: string | null;
  awbEroare: string | null;
  facturaNumar: string | null;
  facturaEroare: string | null;
  creatLa: string;
}

export async function getComenziAltex(businessId: string, doarProbleme = false): Promise<Rezultat<{ comenzi: RandComandaAltex[] }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  let q = createAdminClient().from("altex_comenzi")
    .select("id, altex_order_id, cod_comanda, order_id, stare, motiv, status_la_ei, mod_livrare, awb_numar, awb_eroare, factura_numar, factura_eroare, creat_la")
    .eq("business_id", businessId).order("creat_la", { ascending: false }).limit(50);
  if (doarProbleme) q = q.or("stare.neq.importata,awb_eroare.not.is.null,factura_eroare.not.is.null,motiv.not.is.null");
  const { data, error } = await q;
  if (error) return { error: "Nu am putut citi comenzile. Încearcă din nou." };
  return {
    ok: true,
    comenzi: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id), altexId: Number(r.altex_order_id), cod: (r.cod_comanda as string | null) ?? null,
      orderId: (r.order_id as string | null) ?? null, stare: String(r.stare), motiv: (r.motiv as string | null) ?? null,
      statusLaEi: (r.status_la_ei as number | null) ?? null, livrarePrinAltex: Number(r.mod_livrare) === 4,
      awbNumar: (r.awb_numar as string | null) ?? null, awbEroare: (r.awb_eroare as string | null) ?? null,
      facturaNumar: (r.factura_numar as string | null) ?? null, facturaEroare: (r.factura_eroare as string | null) ?? null,
      creatLa: String(r.creat_la),
    })),
  };
}

/** Reia o comanda (dupa ce s-a reparat cauza): se reciteste de la ei si se aduce iar, pe drumul cronului. */
export async function reiaComandaAltex(businessId: string, altexOrderId: number): Promise<Rezultat<{ rezultat: string }>> {
  const g = await poarta(["integrari.administreaza", "comenzi.editeaza"], businessId);
  if ("error" in g) return g;
  const id = Number(altexOrderId);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "Comandă necunoscută." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const r = await comandaAltex(c.ctx.chei, id);
  if (!r.ok) return { error: `Altex: ${r.mesaj}` };
  const admin = createAdminClient();
  const rez = await ingereazaComandaAltex(admin, { businessId, cotaTva: cotaTva(c.ctx.magazin) }, { ...(r.data as ComandaAltex), order_id: id });
  revalidatePath(CALE);
  return { ok: true, rezultat: rez };
}

/** Reincearca trimiterea AWB-ului si a facturii la Altex (dupa ce s-a reparat cauza). */
export async function retrimiteDocumenteleAltex(businessId: string, orderId: string): Promise<Rezultat> {
  const g = await poarta(["comenzi.awb", "comenzi.facturi", "integrari.administreaza"], businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const { error } = await createAdminClient().from("altex_comenzi").update({
    awb_incercari: 0, awb_eroare: null, awb_urcat_la: null, factura_incercari: 0, factura_eroare: null,
  }).eq("business_id", businessId).eq("order_id", orderId);
  if (error) return { error: "Nu am putut salva. Încearcă din nou." };
  return { ok: true };
}

export interface StareComandaAltex {
  altexId: number;
  cod: string | null;
  statusLaEi: number | null;
  livrarePrinAltex: boolean;
  plata: number | null;
  awbNumar: string | null;
  awbGeneratPrinAltex: boolean;
  awbEroare: string | null;
  facturaNumar: string | null;
  facturaEroare: string | null;
  stare: string;
  motiv: string | null;
  etichetaUrl: string | null;
}

export async function stareComandaAltex(businessId: string, orderId: string): Promise<Rezultat<{ comanda: StareComandaAltex | null }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const admin = createAdminClient();
  const { data, error } = await admin.from("altex_comenzi")
    .select("altex_order_id, cod_comanda, status_la_ei, mod_livrare, mod_plata, awb_numar, awb_generat_prin_altex, awb_eroare, factura_numar, factura_eroare, stare, motiv")
    .eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) return { error: "Nu am putut citi comanda. Încearcă din nou." };
  if (!data) return { ok: true, comanda: null };
  const r = data as Record<string, unknown>;
  let etichetaUrl: string | null = null;
  if (r.awb_generat_prin_altex === true) {
    const { data: op } = await admin.from("operatii_externe").select("detalii").eq("business_id", businessId)
      .eq("cheie", `awb:altex:${orderId}`).maybeSingle();
    const u = (op as { detalii?: { url?: unknown } | null } | null)?.detalii?.url;
    etichetaUrl = typeof u === "string" && /^https:\/\//.test(u) ? u : null;
  }
  return {
    ok: true,
    comanda: {
      altexId: Number(r.altex_order_id), cod: (r.cod_comanda as string | null) ?? null, statusLaEi: (r.status_la_ei as number | null) ?? null,
      livrarePrinAltex: Number(r.mod_livrare) === 4, plata: (r.mod_plata as number | null) ?? null,
      awbNumar: (r.awb_numar as string | null) ?? null, awbGeneratPrinAltex: r.awb_generat_prin_altex === true,
      awbEroare: (r.awb_eroare as string | null) ?? null, facturaNumar: (r.factura_numar as string | null) ?? null,
      facturaEroare: (r.factura_eroare as string | null) ?? null, stare: String(r.stare), motiv: (r.motiv as string | null) ?? null,
      etichetaUrl,
    },
  };
}

export async function schimbaStareaComenziiAltex(businessId: string, orderId: string, status: number, motiv?: number): Promise<Rezultat<{ mesaj: string }>> {
  /* Acceptarea, „gata de expediere” si anularea sunt toate schimbari ale comenzii: aceeasi cerinta, scrisa static. */
  const g = await poarta(["comenzi.editeaza", "integrari.administreaza"], businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  if (status !== 2 && status !== 7 && status !== 8) return { error: "Schimbare de stare necunoscută." };
  if (status === 7 && (motiv == null || !(Number(motiv) in MOTIVE_ANULARE))) return { error: "Alege motivul anulării." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const r = await schimbaStareaLaAltex(createAdminClient(), c.ctx, orderId, status, status === 7 ? Number(motiv) : undefined);
  revalidatePath(`/dashboard/orders/${orderId}`);
  return r.ok ? { ok: true, mesaj: r.mesaj } : { error: r.mesaj };
}

export interface OptiuniAwbAltex {
  curieri: { id: number; nume: string }[];
  locatii: { id: number; nume: string }[];
  expeditor: CerereAwbAltex["expeditor"];
  destinatar: CerereAwbAltex["destinatar"];
  valoare: number;
}

/** Ce trebuie formularului de AWB prin Altex: curierii lor, locatiile, si adresele precompletate. */
export async function optiuniAwbAltex(businessId: string, orderId: string): Promise<Rezultat<{ optiuni: OptiuniAwbAltex }>> {
  /* O citire (curierii, locatiile, adresele): nu lasa urma in jurnal. Cere totusi dreptul de AWB, ca fereastra lui. */
  const g = await poarta(citire("comenzi.awb"), businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const admin = createAdminClient();
  const [cur, loc, { data: o }, { data: b }] = await Promise.all([
    curierii(admin, businessId, c.ctx.chei),
    locatiile(admin, businessId, c.ctx.chei),
    admin.from("orders").select("customer_name, customer_phone, shipping_address, total").eq("id", orderId).eq("business_id", businessId).maybeSingle(),
    admin.from("businesses").select("business_name, store_name, phone, address, city, county, store_address, store_city, store_county").eq("id", businessId).maybeSingle(),
  ]);
  if ("error" in cur) return { error: `Altex: ${cur.error}` };
  if ("error" in loc) return { error: `Altex: ${loc.error}` };
  const comanda = o as { customer_name?: string; customer_phone?: string; shipping_address?: Record<string, unknown> | null; total?: number } | null;
  if (!comanda) return { error: "Comandă negăsită." };
  const biz = (b ?? {}) as Record<string, string | null>;
  const a = (comanda.shipping_address ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    ok: true,
    optiuni: {
      curieri: cur.date.filter((x) => x.forGenerateAwb !== false).map((x) => ({ id: Number(x.id), nume: String(x.name ?? `Curier ${x.id}`) })),
      locatii: loc.date.map((x) => ({ id: Number(x.id), nume: [x.name, x.address].filter(Boolean).join(", ") || `Locația ${x.id}` })),
      expeditor: {
        nume: s(biz.business_name) || s(biz.store_name), persoana: s(biz.business_name) || s(biz.store_name), telefon: s(biz.phone),
        adresa: s(biz.store_address) || s(biz.address), judet: s(biz.store_county) || s(biz.county), oras: s(biz.store_city) || s(biz.city), codPostal: "",
      },
      destinatar: {
        persoana: s(comanda.customer_name), telefon: s(comanda.customer_phone), adresa: s(a.address), judet: s(a.county), oras: s(a.city),
        codPostal: s(a.postal_code),
      },
      valoare: Number(comanda.total) || 0,
    },
  };
}

export async function cereAwbPrinAltex(businessId: string, orderId: string, cerere: CerereAwbAltex): Promise<Rezultat<{ awb: string | null; url: string | null }>> {
  const g = await poarta("comenzi.awb", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const c = await ctxSauEroare(businessId);
  if ("error" in c) return c;
  const n = (v: unknown) => Number(v);
  const t = (v: unknown) => (typeof v === "string" ? v : "");
  const e = (cerere?.expeditor ?? {}) as Partial<CerereAwbAltex["expeditor"]>;
  const d = (cerere?.destinatar ?? {}) as Partial<CerereAwbAltex["destinatar"]>;
  const r = await genereazaAwbPrinAltex(createAdminClient(), c.ctx, orderId, {
    curierId: n(cerere?.curierId), locatieId: n(cerere?.locatieId), colete: Math.floor(n(cerere?.colete)),
    greutateKg: n(cerere?.greutateKg), lungimeCm: n(cerere?.lungimeCm), latimeCm: n(cerere?.latimeCm), inaltimeCm: n(cerere?.inaltimeCm),
    valoareDeclarata: n(cerere?.valoareDeclarata), asigurare: cerere?.asigurare === true, format: cerere?.format === "10x14" ? "10x14" : "A4",
    expeditor: { nume: t(e.nume), persoana: t(e.persoana), telefon: t(e.telefon), adresa: t(e.adresa), judet: t(e.judet), oras: t(e.oras), codPostal: t(e.codPostal) },
    destinatar: { persoana: t(d.persoana), telefon: t(d.telefon), adresa: t(d.adresa), judet: t(d.judet), oras: t(d.oras), codPostal: t(d.codPostal) },
  });
  if (r.fel === "esec") return { error: r.mesaj };
  revalidatePath(`/dashboard/orders/${orderId}`);
  return { ok: true, awb: r.awb, url: r.url };
}

/* ═══════════════════════════════════════════════════════════════════════════
   RETURURILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandReturAltex {
  id: string;
  rmaId: number;
  altexOrderId: number | null;
  orderId: string | null;
  status: number | null;
  linii: unknown;
  client: Record<string, unknown>;
  creatLaEi: string | null;
}

/** ⚠ Poarta proprie (`retururi.vede`): aici stau datele de rambursare ale clientului (IBAN, titular). */
export async function getRetururiAltex(businessId: string): Promise<Rezultat<{ retururi: RandReturAltex[] }>> {
  const g = await poarta(citire("retururi.vede"), businessId);
  if ("error" in g) return g;
  const { data, error } = await createAdminClient().from("altex_retururi")
    .select("id, altex_rma_id, altex_order_id, order_id, status_la_ei, linii, client, creat_la_ei")
    .eq("business_id", businessId).order("creat_la", { ascending: false }).limit(50);
  if (error) return { error: "Nu am putut citi retururile. Încearcă din nou." };
  return {
    ok: true,
    retururi: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id), rmaId: Number(r.altex_rma_id), altexOrderId: (r.altex_order_id as number | null) ?? null,
      orderId: (r.order_id as string | null) ?? null, status: (r.status_la_ei as number | null) ?? null,
      linii: r.linii ?? [], client: (r.client as Record<string, unknown>) ?? {}, creatLaEi: (r.creat_la_ei as string | null) ?? null,
    })),
  };
}
