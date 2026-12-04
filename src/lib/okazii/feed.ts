import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { disponibilitatePachet, readBundleConfig } from "@/lib/bundles";
import { PLATFORM_ORIGIN } from "@/lib/seo";
import { caleaCategoriilor, type RandCategorie } from "@/lib/pepita/categorii";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { articoleleOkazii, type ContextArticoleOkazii, type ProdusOkazii } from "./articole";
import { citesteConfig } from "./config";
import type { OkaziiConfig } from "./types";
import { ANTET_OKAZII, INCHEIERE_OKAZII, auctionXml, settingsXml } from "./xml";

/**
 * Feedul de produse citit de Okazii.
 *
 * ═══ ADRESA ═══
 *
 *   https://www.edinio.com/api/okazii/feed/<magazin>/<cheie>.xml
 *
 * ⚠ PE DOMENIUL PLATFORMEI, nu pe al magazinului: un domeniu propriu se poate schimba sau pierde, iar adresa data
 * odata catre Okazii ar muri in tacere. ⚠ CHEIA E IN CALE, nu in interogare, si se compara dupa AMPRENTA (SHA-256),
 * in timp constant: nu se decripteaza nimic la fiecare citire, iar o scurgere a amprentei nu da cheia.
 *
 * ═══ CE PLEACA ═══
 *
 * Produsele active, alese dupa modul din configurare („toate” sau „doar cele alese”, cu abaterile din
 * `okazii_listari`), aplatizate pe variante, fara cele fara stoc. Hotararea e in `articole.ts`, aceeasi pe care o
 * citeste panoul.
 */

type Db = SupabaseClient<Database>;

/** Cate produse se citesc odata. Sub plafonul PostgREST de 1000. */
const PAGINA = 500;

/**
 * Plafonul fisierului. Sablonul lor de import spune „Dimensiunea maxima permisa a fisierului este de 30 Mb”.
 *
 * ⚠ LA DEPASIRE FLUXUL SE RUPE, nu se taie catalogul. Un feed taiat dar valid, cu optiunea „Elimina din Okazii
 * produsele care nu apar in feed”, ar sterge la ei restul catalogului. Rupt, e respins intreg si raman produsele de
 * ieri; panoul spune de ce.
 */
export const PLAFON_OCTETI = 29 * 1024 * 1024;

export const COLOANE_PRODUS = "id, name, description, price, compare_at_price, sku, images, category, "
  + "track_inventory, stock_quantity, page_sections, is_bundle, is_active";

/* ═══════════════════════════════════════════════════════════════════════════
   CHEIA FEEDULUI
   ═══════════════════════════════════════════════════════════════════════════ */

/** 32 de octeti aleatori, `base64url` (fara `+`, `/`, `=`): nu se strica la copiere sau in adresa. */
export function cheieFeedNoua(): string {
  return randomBytes(32).toString("base64url");
}

export function amprentaCheiiFeed(cheie: string): string {
  return createHash("sha256").update(cheie, "utf8").digest("hex");
}

/** Forma unei chei de-ale noastre. Se intreaba INAINTE de orice citire din baza. */
export function formaCheiiFeed(cheie: string | null | undefined): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test((cheie ?? "").trim());
}

export function adresaFeedului(businessId: string, cheie: string): string {
  return `${PLATFORM_ORIGIN}/api/okazii/feed/${businessId}/${cheie}.xml`;
}

/** Cheia prezentata se potriveste cu amprenta pastrata? In timp constant. */
export function cheiaSePotriveste(prezentata: string, amprentaPastrata: string | undefined): boolean {
  if (!amprentaPastrata || !formaCheiiFeed(prezentata)) return false;
  const a = Buffer.from(amprentaCheiiFeed(prezentata.trim()), "utf8");
  const b = Buffer.from(amprentaPastrata, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ═══════════════════════════════════════════════════════════════════════════
   PREGATIREA (inainte de primul octet)
   ═══════════════════════════════════════════════════════════════════════════ */

interface RandListare {
  product_id: string;
  inclus: boolean;
  safety_stock: number | null;
  pret_override: number | null;
}

export interface PregatireFeedOkazii {
  config: OkaziiConfig;
  ctx: ContextArticoleOkazii;
  listari: Map<string, RandListare>;
}

/**
 * Tot ce se citeste INAINTE de raspuns. Aici o cadere inca se poate transforma intr-un 503 cinstit; dupa primul
 * octet codul de stare a plecat deja.
 *
 * `null` = feedul nu raspunde (integrarea oprita sau cheia gresita): ruta da 404, iar Okazii pastreaza ce avea.
 * ⚠ NICIODATA un feed gol in locul lui: cu optiunea lor de eliminare, un `<OKAZII>` gol ar sterge tot catalogul.
 */
export async function pregatesteFeedul(admin: Db, businessId: string, cheie: string): Promise<PregatireFeedOkazii | null> {
  if (!/^[0-9a-f-]{36}$/i.test(businessId) || !formaCheiiFeed(cheie)) return null;
  /*
   * ⚠ CHEIA INTAI, CU O CITIRE MICA. Pregatirea (setarile, tot arborele de categorii, toate listarile) e grea; pornita
   * inainte de cheie, o rafala de chei inventate pentru un magazin cunoscut ar fi rulat-o la fiecare cerere.
   */
  const { data: k, error: eK } = await admin.from("store_settings")
    .select("activ:okazii_config->feed_activ, amprenta:okazii_config->>feed_amprenta")
    .eq("business_id", businessId).maybeSingle();
  if (eK) throw eK;
  const cheiaMica = k as { activ?: unknown; amprenta?: string | null } | null;
  if (!cheiaMica || cheiaMica.activ !== true || !cheiaSePotriveste(cheie, cheiaMica.amprenta ?? undefined)) return null;
  const pre = await pregatireaMagazinului(admin, businessId);
  if (!pre) return null;
  if (!pre.config.feed_activ || !cheiaSePotriveste(cheie, pre.config.feed_amprenta)) return null;
  return pre;
}

/**
 * Contextul hotararii pentru un magazin: setarile de TVA si moneda, arborele de categorii, abaterile de listare.
 *
 * ⚠ ACELASI pentru feed si pentru panou (`verificaProdusele`): judecate cu alt context, panoul ar fi spus „pleaca”
 * despre un produs pe care feedul il sare.
 */
export async function pregatireaMagazinului(admin: Db, businessId: string): Promise<PregatireFeedOkazii | null> {
  const { data: setari, error: eSet } = await admin
    .from("store_settings")
    .select("okazii_config, vat_enabled, vat_rate, prices_include_vat, currency")
    .eq("business_id", businessId).maybeSingle();
  if (eSet) throw eSet;
  if (!setari) return null;
  const s = setari as {
    okazii_config?: unknown; vat_enabled?: boolean | null; vat_rate?: number | null;
    prices_include_vat?: boolean | null; currency?: string | null;
  };
  const config = citesteConfig(s.okazii_config);

  /* ⚠ Paginat: PostgREST taie TACUT la 1000, iar un arbore taiat ar da cai de categorie gresite. */
  const categorii: RandCategorie[] = [];
  let dupaCategorie: string | null = null;
  for (;;) {
    let qc = admin.from("categories").select("id, name, parent_id")
      .eq("business_id", businessId).order("id").limit(1000);
    if (dupaCategorie) qc = qc.gt("id", dupaCategorie);
    const { data, error } = await qc;
    if (error) throw error;
    const randuri = (data ?? []) as RandCategorie[];
    if (randuri.length === 0) break;
    const ultima = randuri[randuri.length - 1].id;
    if (ultima === dupaCategorie) break;
    dupaCategorie = ultima;
    categorii.push(...randuri);
    if (randuri.length < 1000) break;
  }

  const listari = new Map<string, RandListare>();
  let dupaListare: string | null = null;
  for (;;) {
    let ql = admin.from("okazii_listari").select("product_id, inclus, safety_stock, pret_override")
      .eq("business_id", businessId).order("product_id").limit(1000);
    if (dupaListare) ql = ql.gt("product_id", dupaListare);
    const { data, error } = await ql;
    if (error) throw error;
    const randuri = (data ?? []) as RandListare[];
    if (randuri.length === 0) break;
    const ultima = randuri[randuri.length - 1].product_id;
    if (ultima === dupaListare) break;
    dupaListare = ultima;
    for (const r of randuri) listari.set(r.product_id, r);
    if (randuri.length < 1000) break;
  }

  return {
    config,
    listari,
    ctx: {
      config,
      magazin: {
        vat_enabled: s.vat_enabled ?? false,
        vat_rate: Number(s.vat_rate ?? 0),
        /* ⚠ Implicit ADEVARAT, ca in checkout: altfel TVA-ul s-ar adauga a doua oara. */
        prices_include_vat: s.prices_include_vat ?? true,
      },
      moneda: String(s.currency ?? "RON").trim() || "RON",
      caleCategorie: caleaCategoriilor(categorii),
    },
  };
}

/** Produsul intra in feed? Aceeasi regula ca la Pepita: modul general, apoi abaterea lui. */
export function inclusInFeed(p: { id: string; is_active: boolean }, config: Pick<OkaziiConfig, "mod_includere">, listari: Map<string, { inclus: boolean }>): boolean {
  if (!p.is_active) return false;
  const rand = listari.get(p.id);
  if (config.mod_includere === "toate") return rand ? rand.inclus : true;
  return rand ? rand.inclus : false;
}

/** Disponibilitatea pachetelor, din componentele lor (aceeasi socoteala ca in magazin). */
export async function disponibilitateaPachetelor(
  admin: Db, businessId: string, produse: { id: string; is_bundle?: boolean; page_sections?: unknown }[],
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const pachete = produse.filter((p) => p.is_bundle);
  if (pachete.length === 0) return out;
  const iduri = [...new Set(pachete.flatMap((p) => (readBundleConfig(p.page_sections)?.items ?? []).map((i) => i.product_id)))];
  const componente = new Map<string, { is_active: boolean; track_inventory: boolean; stock_quantity: number | null }>();
  for (let i = 0; i < iduri.length; i += 200) {
    const { data, error } = await admin.from("products").select("id, is_active, track_inventory, stock_quantity")
      .eq("business_id", businessId).in("id", iduri.slice(i, i + 200));
    if (error) throw error;
    for (const c of (data ?? []) as { id: string; is_active: boolean; track_inventory: boolean; stock_quantity: number | null }[]) {
      componente.set(c.id, c);
    }
  }
  for (const p of pachete) {
    const stare = (readBundleConfig(p.page_sections)?.items ?? []).map((it) => {
      const c = componente.get(it.product_id);
      return {
        quantity: it.quantity,
        vandabila: !!c && c.is_active,
        track_inventory: !!c?.track_inventory,
        stock_quantity: c?.stock_quantity ?? null,
      };
    });
    out.set(p.id, disponibilitatePachet(stare).inStock);
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   SCRIEREA
   ═══════════════════════════════════════════════════════════════════════════ */

/** Bucatile feedului, cu felul lor: ruta tine antetul pana la primul articol (vezi ruta). */
export type BucataFeed = { fel: "antet" | "articol" | "incheiere"; text: string };

/**
 * Feedul, bucata cu bucata.
 *
 * ⚠ PLIMBARE PE CHEIE (`id > ultimul`), nu pe offset: un produs inserat in timpul citirii ar muta fereastra si ar
 * sari un produs, adica l-ar sterge de pe Okazii la urmatorul import.
 *
 * ⚠ ORICE CITIRE CAZUTA ARUNCA, iar `</OKAZII>` nu se mai scrie: feedul ramane invalid si e respins intreg.
 */
export async function* scrieFeedulOkazii(admin: Db, businessId: string, pre: PregatireFeedOkazii): AsyncGenerator<BucataFeed> {
  yield { fel: "antet", text: ANTET_OKAZII + settingsXml(pre.config.setari) };

  let dupaId: string | null = null;
  for (;;) {
    let q = admin.from("products").select(COLOANE_PRODUS)
      .eq("business_id", businessId).eq("is_active", true)
      .or(FARA_PRODUSE_DEMO)
      .order("id").limit(PAGINA);
    if (dupaId) q = q.gt("id", dupaId);
    const { data, error } = await q;
    if (error) throw error;
    const produse = (data ?? []) as unknown as (ProdusOkazii & { is_active: boolean })[];
    if (produse.length === 0) break;
    const ultimul = produse[produse.length - 1].id;
    if (ultimul === dupaId) break;
    dupaId = ultimul;

    const alese = produse.filter((p) => inclusInFeed(p, pre.config, pre.listari));
    if (alese.length > 0) {
      const pachete = await disponibilitateaPachetelor(admin, businessId, alese);
      for (const p of alese) {
        const rand = pre.listari.get(p.id);
        const { articole } = articoleleOkazii(
          {
            ...p,
            /* ⚠ Pretul propriu intra INAINTE de strategie, ca la Pepita: „pe Okazii costa atat”, plus adaosul general. */
            price: rand?.pret_override ?? p.price,
            pachetDisponibil: p.is_bundle ? pachete.get(p.id) : undefined,
          },
          { ...pre.ctx, safetyStock: rand?.safety_stock ?? pre.config.safety_stock },
        );
        for (const a of articole) yield { fel: "articol", text: auctionXml(a) };
      }
    }
    if (produse.length < PAGINA) break;
  }

  yield { fel: "incheiere", text: INCHEIERE_OKAZII };
}
