"use server";

/**
 * Actiunile panoului Okazii.ro.
 *
 * ═══ CE NU COBOARA NICIODATA IN BROWSER ═══
 *
 * Cheia API si cheia feedului. Stau criptate in `okazii_config`; pagina primeste doar `areCheieApi` / `areFeed`.
 * Adresa feedului (care contine cheia) se cere separat, prin `dezvaluieAdresaFeeduluiOkazii`, numai cand omul apasa
 * „Arată”, ca sa nu ramana in sarcina RSC a fiecarei incarcari.
 *
 * ⚠ Citirea cheilor se face cu cheia de serviciu, DUPA poarta: vederea `store_settings` nu decripteaza pentru
 * `authenticated`, deci pe clientul omului ar iesi `enc.v1.…`.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, citire, type Cerinta } from "@/lib/acces/cerinte";
import { amprentaCheii, refuzaContFolositDeAltMagazin } from "@/lib/integrari/cont-marketplace-unic";
import { refuzaCanalDeclaratLaEasySales } from "@/lib/easysales/exclusivitate";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import {
  citesteAdresaRidicare, citesteComanda, curataCheia, formaCheiiValida, salveazaAdresaRidicare, verificaCheia,
} from "@/lib/okazii/client";
import {
  citesteConfigulMagazinului, citesteSetarile, citesteStrategia, configFaraSecrete, okaziiGloballyEnabled, patchOkaziiConfig,
} from "@/lib/okazii/config";
import {
  adresaFeedului, amprentaCheiiFeed, cheieFeedNoua, COLOANE_PRODUS, disponibilitateaPachetelor, inclusInFeed,
  pregatireaMagazinului,
} from "@/lib/okazii/feed";
import { articoleleOkazii, type ProblemaOkazii, type ProdusOkazii } from "@/lib/okazii/articole";
import { ingereazaComandaOkazii } from "@/lib/okazii/ingest";
import { ceriAwbPrinOkazii, type ColetOkazii } from "@/lib/okazii/gdl";
import { contextOkazii } from "@/lib/okazii/sync";
import type { OkaziiAdresaRidicare } from "@/lib/okazii/types";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi. */
const { magazinulMeuSauNimic } = poartaIntegrarii("Okazii.ro");

const CALE = "/dashboard/features/okazii";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rezultat<T extends object = Record<never, never>> = ({ ok: true } & T) | { error: string };

/**
 * Poarta fiecarei actiuni: un om conectat, magazinul e al lui (sau e membru cu permisiunea ceruta).
 * ⚠ La FIECARE actiune: actiunile de server se cheama direct, dintr-un manifest global.
 */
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

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA SI CONECTAREA
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StareOkazii {
  config: ReturnType<typeof configFaraSecrete>;
  disponibila: boolean;
  /** Cate produse au abatere aleasa in `okazii_listari`: bifate (pe „alese”) si scoase (pe „toate”). */
  alese: number;
  scoase: number;
  comenziProblema: number;
  comenziTotal: number;
}

export async function getStareOkazii(businessId: string): Promise<Rezultat<{ stare: StareOkazii }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  try {
    const config = await citesteConfigulMagazinului(admin, businessId);
    if (!config) return { error: "Setările magazinului nu există." };
    const [alese, scoase, probleme, total] = await Promise.all([
      admin.from("okazii_listari").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("inclus", true),
      admin.from("okazii_listari").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("inclus", false),
      admin.from("okazii_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId).neq("stare", "importata"),
      admin.from("okazii_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    ]);
    return {
      ok: true,
      stare: {
        config: configFaraSecrete(config),
        disponibila: okaziiGloballyEnabled(),
        alese: alese.count ?? 0,
        scoase: scoase.count ?? 0,
        comenziProblema: probleme.count ?? 0,
        comenziTotal: total.count ?? 0,
      },
    };
  } catch (e) {
    await logError({ action: "okazii.stare", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut citi starea integrării. Încearcă din nou." };
  }
}

/**
 * Conecteaza contul Okazii cu cheia API.
 *
 * ⚠ CHEIA SE VERIFICA PE VIU inainte de salvare (lista curierilor, cel mai ieftin apel autentificat). O cheie
 * salvata fara verificare ar fi aratat „Conectat” si ar fi picat la prima citire de comenzi, in cron, unde nu o vede
 * nimeni. Lista vie de curieri se pastreaza: e mai noua decat specificatia lor.
 */
export async function conecteazaOkazii(businessId: string, cheieBruta: string): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  if (!okaziiGloballyEnabled()) return { error: "Integrarea Okazii este oprită temporar pe platformă." };
  const cheie = curataCheia(cheieBruta ?? "");
  if (!formaCheiiValida(cheie)) return { error: "Cheia API nu are forma așteptată. Copiaz-o din Okazii, Contul meu, Setări API (fără „Bearer”)." };

  const admin = createAdminClient();
  const amprenta = amprentaCheii(cheie);
  const refuzCont = await refuzaContFolositDeAltMagazin("okazii", businessId, { id: amprenta });
  if (refuzCont) return { error: refuzCont };
  const refuzEs = await refuzaCanalDeclaratLaEasySales(admin, businessId, "okazii", "ro");
  if (refuzEs) return { error: refuzEs };

  const r = await verificaCheia(cheie);
  if (!r.ok) {
    if (r.verdict === "chei") return { error: "Okazii a refuzat cheia. Verifică-o în Contul meu, Setări API, și copiaz-o din nou." };
    return { error: `Nu am putut verifica cheia la Okazii: ${r.mesaj} Încearcă din nou.` };
  }

  const existenta = await citesteConfigulMagazinului(admin, businessId).catch(() => null);
  const petic: Record<string, unknown> = {
    connected: true,
    api_key: cheie,
    api_key_amprenta: amprenta,
    needs_reconnect: false,
    conectat_la: new Date().toISOString(),
    curieri: r.data,
    comenzi_eroare: null,
  };
  /* Cheia feedului se naste la prima conectare si nu se schimba la reconectare: adresa e deja la ei. */
  if (!existenta?.feed_amprenta) {
    const feed = cheieFeedNoua();
    petic.feed_token = feed;
    petic.feed_amprenta = amprentaCheiiFeed(feed);
  }
  if (!(await patchOkaziiConfig(admin, businessId, petic))) return { error: "Nu am putut salva conectarea. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/**
 * Deconectarea: se sterge cheia API si se opreste feedul (404 la ei, nu feed gol). Evidenta comenzilor ramane.
 */
export async function deconecteazaOkazii(businessId: string): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const ok = await patchOkaziiConfig(admin, businessId, {
    connected: false, api_key: null, api_key_amprenta: null, needs_reconnect: false, feed_activ: false,
  });
  if (!ok) return { error: "Nu am putut deconecta. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   FEEDUL: SETARI, ADRESA, PORNIRE
   ═══════════════════════════════════════════════════════════════════════════ */

export async function salveazaSetariOkazii(businessId: string, intrare: {
  mod_includere?: unknown; strategie_pret?: unknown; safety_stock?: unknown; cantitate_maxima?: unknown;
  setari?: unknown; factureaza_clientul?: unknown; zile_prima_citire?: unknown;
}): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const petic: Record<string, unknown> = {};
  if (intrare.mod_includere !== undefined) petic.mod_includere = intrare.mod_includere === "toate" ? "toate" : "alese";
  if (intrare.strategie_pret !== undefined) petic.strategie_pret = citesteStrategia(intrare.strategie_pret);
  if (intrare.safety_stock !== undefined) {
    const n = Number(intrare.safety_stock);
    if (!Number.isFinite(n) || n < 0 || n > 10_000) return { error: "Stocul de siguranță trebuie să fie între 0 și 10.000." };
    petic.safety_stock = Math.floor(n);
  }
  if (intrare.cantitate_maxima !== undefined) {
    const n = Number(intrare.cantitate_maxima);
    if (!Number.isFinite(n) || n < 1 || n > 999) return { error: "Cantitatea maximă pe produs trebuie să fie între 1 și 999." };
    petic.cantitate_maxima = Math.floor(n);
  }
  if (intrare.setari !== undefined) petic.setari = citesteSetarile(intrare.setari);
  if (intrare.factureaza_clientul !== undefined) petic.factureaza_clientul = intrare.factureaza_clientul === true;
  if (intrare.zile_prima_citire !== undefined) {
    const n = Number(intrare.zile_prima_citire);
    if (!Number.isFinite(n) || n < 1 || n > 60) return { error: "Zilele citite la prima trecere trebuie să fie între 1 și 60." };
    petic.zile_prima_citire = Math.floor(n);
  }
  if (!(await patchOkaziiConfig(createAdminClient(), businessId, petic))) return { error: "Nu am putut salva setările. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/** Porneste sau opreste feedul. Oprit, adresa raspunde 404 (la ei raman produsele de ieri, nu se sterg). */
export async function pornesteFeedulOkazii(businessId: string, pornit: boolean): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const config = await citesteConfigulMagazinului(admin, businessId).catch(() => null);
  if (!config) return { error: "Nu am putut citi setările. Încearcă din nou." };
  const petic: Record<string, unknown> = { feed_activ: pornit === true };
  if (pornit && !config.feed_amprenta) {
    const feed = cheieFeedNoua();
    petic.feed_token = feed;
    petic.feed_amprenta = amprentaCheiiFeed(feed);
  }
  if (!(await patchOkaziiConfig(admin, businessId, petic))) return { error: "Nu am putut salva. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true };
}

/** Adresa feedului, cu cheia in ea. Se cere numai cand omul apasa „Arată”. */
export async function dezvaluieAdresaFeeduluiOkazii(businessId: string): Promise<Rezultat<{ adresa: string }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const config = await citesteConfigulMagazinului(createAdminClient(), businessId).catch(() => null);
  if (!config?.feed_token) return { error: "Feedul nu are încă o adresă. Pornește-l întâi." };
  return { ok: true, adresa: adresaFeedului(businessId, config.feed_token) };
}

/**
 * O cheie noua de feed. Adresa veche moare pe loc: omul trebuie sa o puna pe cea noua in contul Okazii.
 * ⚠ Cheia noua se scrie intr-o singura imbinare (token + amprenta), deci nu exista clipa fara nicio cheie valida.
 */
export async function rotesteCheiaFeeduluiOkazii(businessId: string): Promise<Rezultat<{ adresa: string }>> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const feed = cheieFeedNoua();
  if (!(await patchOkaziiConfig(createAdminClient(), businessId, { feed_token: feed, feed_amprenta: amprentaCheiiFeed(feed) }))) {
    return { error: "Nu am putut genera cheia nouă. Încearcă din nou." };
  }
  revalidatePath(CALE);
  return { ok: true, adresa: adresaFeedului(businessId, feed) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandProdusOkazii {
  id: string;
  nume: string;
  poza: string | null;
  inclus: boolean;
  articole: number;
  probleme: ProblemaOkazii[];
}

const PE_PAGINA = 30;

export async function listaProduseOkazii(businessId: string, optiuni: { pagina?: number; cautare?: string } = {}): Promise<Rezultat<{
  produse: RandProdusOkazii[]; total: number; pagina: number; pagini: number;
}>> {
  const g = await poarta(citire(VEDE_LISTARI), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  try {
    const pre = await pregatireaMagazinului(admin, businessId);
    if (!pre) return { error: "Setările magazinului nu există." };
    const cautare = String(optiuni.cautare ?? "").trim().slice(0, 100).replace(/[%_,()]/g, " ");
    let q = admin.from("products").select(`${COLOANE_PRODUS}`, { count: "exact" })
      .eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO);
    if (cautare) q = q.ilike("name", `%${cautare}%`);
    const pagina = Math.max(1, Math.floor(Number(optiuni.pagina) || 1));
    const { data, error, count } = await q.order("name").range((pagina - 1) * PE_PAGINA, pagina * PE_PAGINA - 1);
    if (error) throw error;
    const produse = (data ?? []) as unknown as (ProdusOkazii & { is_active: boolean })[];
    const pachete = await disponibilitateaPachetelor(admin, businessId, produse);
    const randuri: RandProdusOkazii[] = produse.map((p) => {
      const rand = pre.listari.get(p.id);
      const { articole, probleme } = articoleleOkazii(
        { ...p, price: rand?.pret_override ?? p.price, pachetDisponibil: p.is_bundle ? pachete.get(p.id) : undefined },
        { ...pre.ctx, safetyStock: rand?.safety_stock ?? pre.config.safety_stock },
      );
      const poze = Array.isArray(p.images) ? (p.images as unknown[]).map(String) : [];
      return {
        id: p.id, nume: p.name, poza: poze[0] ?? null,
        inclus: inclusInFeed(p, pre.config, pre.listari), articole: articole.length, probleme,
      };
    });
    const total = count ?? 0;
    return { ok: true, produse: randuri, total, pagina, pagini: Math.max(1, Math.ceil(total / PE_PAGINA)) };
  } catch (e) {
    await logError({ action: "okazii.produse", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut citi produsele. Încearcă din nou." };
  }
}

/** Include sau scoate produse din feed (abateri de la modul general). */
export async function setareProduseOkazii(businessId: string, productIds: string[], inclus: boolean): Promise<Rezultat<{ schimbate: number }>> {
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
  const { error } = await admin.from("okazii_listari").upsert(
    bune.map((product_id) => ({ business_id: businessId, product_id, inclus: inclus === true, actualizat_la: acum })),
    { onConflict: "business_id,product_id" },
  );
  if (error) return { error: "Nu am putut salva alegerea. Încearcă din nou." };
  revalidatePath(CALE);
  return { ok: true, schimbate: bune.length };
}

export interface RezumatProduseOkazii {
  active: number;
  incluse: number;
  cuArticole: number;
  articole: number;
  faraStoc: number;
  cuErori: number;
  /** Cele mai dese probleme, cu cate produse au fiecare. */
  probleme: { cod: string; nivel: string; mesaj: string; produse: number }[];
  /** `true` cand s-a oprit la plafon (catalog foarte mare): cifrele sunt atunci pe primele produse. */
  partial: boolean;
}

/**
 * Ce pleaca in feed si de ce nu pleaca restul, pe tot catalogul activ. Aceeasi hotarare ca feedul.
 * ⚠ Plimbare pe cheie, cu plafon: un catalog urias nu tine pagina deschisa minute in sir.
 */
export async function verificaProduseleOkazii(businessId: string): Promise<Rezultat<{ rezumat: RezumatProduseOkazii }>> {
  const g = await poarta(citire(VEDE_LISTARI), businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const PLAFON = 20_000;
  try {
    const pre = await pregatireaMagazinului(admin, businessId);
    if (!pre) return { error: "Setările magazinului nu există." };
    const r: RezumatProduseOkazii = { active: 0, incluse: 0, cuArticole: 0, articole: 0, faraStoc: 0, cuErori: 0, probleme: [], partial: false };
    const peCod = new Map<string, { cod: string; nivel: string; mesaj: string; produse: number }>();
    let dupaId: string | null = null;
    for (;;) {
      let q = admin.from("products").select(COLOANE_PRODUS).eq("business_id", businessId).eq("is_active", true)
        .or(FARA_PRODUSE_DEMO).order("id").limit(500);
      if (dupaId) q = q.gt("id", dupaId);
      const { data, error } = await q;
      if (error) throw error;
      const produse = (data ?? []) as unknown as (ProdusOkazii & { is_active: boolean })[];
      if (produse.length === 0) break;
      dupaId = produse[produse.length - 1].id;
      const pachete = await disponibilitateaPachetelor(admin, businessId, produse);
      for (const p of produse) {
        r.active++;
        if (!inclusInFeed(p, pre.config, pre.listari)) continue;
        r.incluse++;
        const rand = pre.listari.get(p.id);
        const { articole, probleme } = articoleleOkazii(
          { ...p, price: rand?.pret_override ?? p.price, pachetDisponibil: p.is_bundle ? pachete.get(p.id) : undefined },
          { ...pre.ctx, safetyStock: rand?.safety_stock ?? pre.config.safety_stock },
        );
        if (articole.length > 0) r.cuArticole++;
        r.articole += articole.length;
        if (probleme.some((x) => x.cod === "fara-stoc") && articole.length === 0) r.faraStoc++;
        if (probleme.some((x) => x.nivel === "eroare")) r.cuErori++;
        const vazute = new Set<string>();
        for (const x of probleme) {
          if (vazute.has(x.cod)) continue;
          vazute.add(x.cod);
          const e = peCod.get(x.cod) ?? { cod: x.cod, nivel: x.nivel, mesaj: x.mesaj, produse: 0 };
          e.produse++;
          peCod.set(x.cod, e);
        }
      }
      if (r.active >= PLAFON) { r.partial = true; break; }
      if (produse.length < 500) break;
    }
    r.probleme = [...peCod.values()].sort((a, b) => b.produse - a.produse).slice(0, 12);
    return { ok: true, rezumat: r };
  } catch (e) {
    await logError({ action: "okazii.verificare", message: e instanceof Error ? e.message : String(e), businessId, severity: "warning" });
    return { error: "Nu am putut verifica produsele. Încearcă din nou." };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandComandaOkazii {
  id: string;
  okaziiId: number;
  orderId: string | null;
  stare: string;
  motiv: string | null;
  gdl: boolean;
  awbTrimis: string | null;
  awbEroare: string | null;
  facturaTrimisa: string | null;
  facturaEroare: string | null;
  creatLa: string;
}

export async function getComenziOkazii(businessId: string, doarProbleme = false): Promise<Rezultat<{ comenzi: RandComandaOkazii[] }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  let q = createAdminClient().from("okazii_comenzi")
    .select("id, okazii_order_id, order_id, stare, motiv, gdl, awb_trimis, awb_eroare, factura_trimisa, factura_eroare, creat_la")
    .eq("business_id", businessId).order("creat_la", { ascending: false }).limit(50);
  if (doarProbleme) q = q.or("stare.neq.importata,awb_eroare.not.is.null,factura_eroare.not.is.null");
  const { data, error } = await q;
  if (error) return { error: "Nu am putut citi comenzile. Încearcă din nou." };
  return {
    ok: true,
    comenzi: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id), okaziiId: Number(r.okazii_order_id), orderId: (r.order_id as string | null) ?? null,
      stare: String(r.stare), motiv: (r.motiv as string | null) ?? null, gdl: r.gdl === true,
      awbTrimis: (r.awb_trimis as string | null) ?? null, awbEroare: (r.awb_eroare as string | null) ?? null,
      facturaTrimisa: (r.factura_trimisa as string | null) ?? null, facturaEroare: (r.factura_eroare as string | null) ?? null,
      creatLa: String(r.creat_la),
    })),
  };
}

/** Reia o comanda (dupa ce s-a creat produsul lipsa, de exemplu): se reciteste de la ei si se aduce iar. */
export async function reiaComandaOkazii(businessId: string, okaziiOrderId: number): Promise<Rezultat<{ rezultat: string }>> {
  const g = await poarta(["integrari.administreaza", "comenzi.editeaza"], businessId);
  if ("error" in g) return g;
  const id = Number(okaziiOrderId);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "Comandă necunoscută." };
  const admin = createAdminClient();
  const ctx = await contextOkazii(admin, businessId).catch(() => null);
  if (!ctx) return { error: "Contul Okazii nu e conectat sau cheia a fost refuzată. Reconectează-l." };
  const r = await citesteComanda(ctx.cheie, id);
  if (!r.ok) return { error: `Okazii: ${r.mesaj}` };
  /* Ca la o comanda noua: carantina se reia intreaga, prin aceeasi functie ca cronul. */
  await admin.from("okazii_comenzi").update({ actualizat_la_ei: null }).eq("business_id", businessId).eq("okazii_order_id", id);
  const rez = await ingereazaComandaOkazii(admin, { businessId, cotaTva: ctx.cotaTva }, r.data);
  revalidatePath(CALE);
  return { ok: true, rezultat: rez };
}

/** Reincearca trimiterea AWB-ului si a facturii la Okazii (dupa ce s-a reparat cauza). */
export async function retrimiteDocumenteleOkazii(businessId: string, orderId: string): Promise<Rezultat> {
  const g = await poarta(["comenzi.awb", "comenzi.facturi", "integrari.administreaza"], businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const { error } = await createAdminClient().from("okazii_comenzi").update({
    awb_incercari: 0, awb_eroare: null, awb_trimis_la: null, factura_incercari: 0, factura_eroare: null,
  }).eq("business_id", businessId).eq("order_id", orderId);
  if (error) return { error: "Nu am putut salva. Încearcă din nou." };
  return { ok: true };
}

export interface StareComandaOkazii {
  okaziiId: number;
  gdl: boolean;
  gdlAwb: string | null;
  awbTrimis: string | null;
  awbCurier: string | null;
  awbEroare: string | null;
  facturaTrimisa: string | null;
  facturaEroare: string | null;
  stare: string;
  motiv: string | null;
}

/** Ce stie integrarea despre o comanda: pentru panoul Okazii din pagina comenzii. */
export async function stareComandaOkazii(businessId: string, orderId: string): Promise<Rezultat<{ comanda: StareComandaOkazii | null }>> {
  const g = await poarta(citire(VEDE_COMENZI_DIN_AFARA), businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const { data, error } = await createAdminClient().from("okazii_comenzi")
    .select("okazii_order_id, gdl, gdl_awb, awb_trimis, awb_curier, awb_eroare, factura_trimisa, factura_eroare, stare, motiv")
    .eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) return { error: "Nu am putut citi comanda. Încearcă din nou." };
  if (!data) return { ok: true, comanda: null };
  const r = data as Record<string, unknown>;
  return {
    ok: true,
    comanda: {
      okaziiId: Number(r.okazii_order_id), gdl: r.gdl === true, gdlAwb: (r.gdl_awb as string | null) ?? null,
      awbTrimis: (r.awb_trimis as string | null) ?? null, awbCurier: (r.awb_curier as string | null) ?? null,
      awbEroare: (r.awb_eroare as string | null) ?? null, facturaTrimisa: (r.factura_trimisa as string | null) ?? null,
      facturaEroare: (r.factura_eroare as string | null) ?? null, stare: String(r.stare), motiv: (r.motiv as string | null) ?? null,
    },
  };
}

/** AWB prin livrarea Okazii (contractul lor). Un singur foc: vezi `gdl.ts`. */
export async function cereAwbPrinOkazii(businessId: string, orderId: string, colet: ColetOkazii): Promise<Rezultat<{ awb: string | null }>> {
  const g = await poarta("comenzi.awb", businessId);
  if ("error" in g) return g;
  if (!UUID.test(orderId ?? "")) return { error: "Comandă necunoscută." };
  const admin = createAdminClient();
  const ctx = await contextOkazii(admin, businessId).catch(() => null);
  if (!ctx) return { error: "Contul Okazii nu e conectat sau cheia a fost refuzată. Reconectează-l." };
  const r = await ceriAwbPrinOkazii(admin, ctx, orderId, {
    greutateKg: Number(colet?.greutateKg), latimeCm: Number(colet?.latimeCm),
    lungimeCm: Number(colet?.lungimeCm), inaltimeCm: Number(colet?.inaltimeCm),
  });
  if (r.fel === "esec") return { error: r.mesaj };
  revalidatePath(`/dashboard/orders/${orderId}`);
  return { ok: true, awb: r.awb };
}

/* ═══════════════════════════════════════════════════════════════════════════
   ADRESA DE RIDICARE (pentru livrarea prin Okazii)
   ═══════════════════════════════════════════════════════════════════════════ */

export async function citesteAdresaRidicareOkazii(businessId: string): Promise<Rezultat<{ adresa: OkaziiAdresaRidicare }>> {
  const g = await poarta(citire("integrari.vede"), businessId);
  if ("error" in g) return g;
  const ctx = await contextOkazii(createAdminClient(), businessId).catch(() => null);
  if (!ctx) return { error: "Contul Okazii nu e conectat." };
  const r = await citesteAdresaRidicare(ctx.cheie);
  if (!r.ok) return { error: `Okazii: ${r.mesaj}` };
  return { ok: true, adresa: r.data };
}

const CAMPURI_ADRESA = ["firstname", "lastname", "company", "email", "phone", "city", "countyCode", "zip", "address", "street", "streetNo", "building", "entrance", "floor", "apartment"] as const;

export async function salveazaAdresaRidicareOkazii(businessId: string, adresa: Partial<OkaziiAdresaRidicare>): Promise<Rezultat> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const ctx = await contextOkazii(createAdminClient(), businessId).catch(() => null);
  if (!ctx) return { error: "Contul Okazii nu e conectat." };
  const curata: OkaziiAdresaRidicare = { id: "me", countryCode: "RO" };
  for (const c of CAMPURI_ADRESA) {
    const v = (adresa as Record<string, unknown> | null)?.[c];
    if (typeof v === "string") (curata as Record<string, unknown>)[c] = v.trim().slice(0, 200);
  }
  if (!curata.city || !curata.countyCode || !(curata.street || curata.address) || !curata.phone) {
    return { error: "Completează orașul, județul, strada și telefonul." };
  }
  const r = await salveazaAdresaRidicare(ctx.cheie, curata);
  if (!r.ok) return { error: `Okazii a refuzat adresa: ${r.mesaj}` };
  return { ok: true };
}
