"use server";

// Dashboard server actions for the Trendyol integration (Faza 0: connect / test /
// disconnect / status / settings). Mirrors the About You action pattern: an owner
// `guard`, config load/save on store_settings.trendyol_config, count-only status
// queries (safe past the 1000-row PostgREST cap).
//
// SECURITY: api_key / api_secret live in trendyol_config (owner-only via RLS, like
// every other *_config secret). These actions NEVER return the raw secrets to the
// client — only a masked preview and booleans.

import { refuzaCanalDeclaratLaEasySales } from "@/lib/easysales/exclusivitate";
import { randomBytes } from "crypto";
import { randuriCitite } from "@/lib/supabase/rand-citit";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { enqueueTrendyolInventoryMany, enqueueTrendyolLivrareMany } from "@/lib/trendyol/queue";
import { areComutatoareProprii } from "@/lib/trendyol/politica-sincronizare";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { patchTrendyolConfig } from "@/lib/trendyol/config";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { fereastraPaginii } from "@/lib/paginare";
import { trendyolGloballyEnabled, maskSecret, trendyolWebhookUrl } from "@/lib/trendyol/auth";
import { createWebhook, deleteWebhook, getWebhooks, isTrendyolError, testConnection, type TrendyolAuth } from "@/lib/trendyol/client";
import { TRENDYOL_WEBHOOK_EVENTS } from "@/lib/trendyol/webhooks";
import {
  getCategoryAttributesCached, getCategoryAttributeValuesCached, getLeafCategoriesCached,
  getSupplierAddressesCached, searchBrands, searchLeafCategories,
} from "@/lib/trendyol/taxonomy";
import { indexeazaFrunze, potrivesteIndexat, type PotrivireCategorie } from "@/lib/trendyol/category-match";
import { sugereazaAtribute, type SugestieAtribut, type ValoriAtribut } from "@/lib/trendyol/attribute-autofill";
import {
  loadTrendyolContext, pushInventoryNow, relegaListarileExistente, removeProductNow, syncProductNow, syncProductsBulk,
} from "@/lib/trendyol/sync";
import {
  setPackageStatus, sendTrackingNumber, getFulfillmentState, nuPotFurniza,
  type TrendyolFulfillmentState,
} from "@/lib/trendyol/fulfillment";
import { barcodeDerivat, deriveVariantSlots, verificaBarcode, type MappableProduct } from "@/lib/trendyol/mapping";
import type {
  TrendyolBrand, TrendyolCategoryAttribute, TrendyolCategoryMapEntry, TrendyolConfig,
  TrendyolEnvironment, TrendyolProductAttribute, TrendyolStoreFront, TrendyolSupplierAddress,
} from "@/lib/trendyol/types";
import {
  TRENDYOL_DEFAULT_STOREFRONT, TRENDYOL_STOREFRONTS, curieriVitrina, infoVitrina,
} from "@/lib/trendyol/types";
import { refuzaContFolositDeAltMagazin } from "@/lib/integrari/cont-marketplace-unic";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("Trendyol");

type ServerClient = Awaited<ReturnType<typeof createClient>>;
const FEATURE_PATH = "/dashboard/features/trendyol";

interface OwnBiz { id: string; slug: string; store_name: string | null; business_name: string }

async function ownedBusiness(cerinta: Cerinta, supabase: ServerClient, businessId: string, userId: string): Promise<OwnBiz | null> {
  const { data } = await magazinulMeu(supabase, userId, businessId, cerinta, "id, slug, store_name, business_name");
  return (data as OwnBiz) ?? null;
}

async function guard(cerinta: Cerinta, businessId: string): Promise<{ supabase: ServerClient; userId: string; biz: OwnBiz } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const biz = await ownedBusiness(cerinta, supabase, businessId, user.id);
  if (!biz) return { error: "Magazin negasit" };
  return { supabase, userId: user.id, biz };
}

/*
 * Citirea se face cu SERVICE ROLE, nu cu clientul utilizatorului.
 *
 * `privat.decripteaza_config` iese pe prima linie pentru `anon`/`authenticated`,
 * deci pe clientul utilizatorului vederea intoarce `api_key`/`api_secret` ca
 * siruri `enc.v1.…` si Trendyol raspunde 401 la fiecare apel. Asimetria facea
 * defectul greu de recunoscut: publicarea produselor si fulfillment-ul MERGEAU
 * (`loadTrendyolContext` primeste service role de la cron si de la actiuni),
 * doar ecranele de nomenclator si dezabonarea webhook-ului cadeau.
 *
 * Service role ocoleste RLS, deci proprietatea magazinului TREBUIE dovedita
 * separat. Toti apelantii trec prin `guard()` inainte.
 *
 * Parametrul cu clientul utilizatorului a fost SCOS dinadins: lasat pe loc, ar
 * fi invitat pe urmatorul sa creada ca citirea se face cu el.
 */
/*
 * ⚠ O CITIRE CAZUTA NU ARE VOIE SA ARATE CA O CONFIGURARE GOALA.
 *
 * Forma dinainte ignora `error` si intorcea `{}` cand citirea dadea gres. Iar apelantii
 * fac apoi `saveConfig(...)` cu INTREGUL obiect — deci un gol inchipuit se scria peste
 * acreditari, si integrarea se deconecta singura, fara nicio eroare nicaieri.
 *
 * S-a intamplat: 24.08.2026, un magazin cu Trendyol si 1272 de listari active a ramas
 * cu `trendyol_config = {"reconcile_page": 20}`. Comerciantul n-a atins nimic.
 *
 * ⚠ `maybeSingle`, nu `single`: un magazin FARA rand e o stare legitima (nou creat), si
 * acolo `{}` e chiar raspunsul corect. Ce nu e legitim e sa nu poti citi si sa spui gol.
 * `single` le confunda: lipsa randului iesea tot ca eroare.
 *
 * ⚠ Aruncarea e voita. Apelantii au deja ramuri de esec; un gol tacut n-are.
 */
async function loadConfig(businessId: string): Promise<TrendyolConfig> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("trendyol_config").eq("business_id", businessId).maybeSingle();
  if (error) {
    throw new Error(`Configurarea nu s-a putut citi: ${error.message}`);
  }
  return ((data?.trendyol_config as TrendyolConfig) ?? {}) || {};
}

async function saveConfig(supabase: ServerClient, businessId: string, config: TrendyolConfig): Promise<boolean> {
  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();
  if (existing) {
    const { error } = await supabase.from("store_settings")
      .update({ trendyol_config: config as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId);
    return !error;
  }
  const { error } = await supabase.from("store_settings")
    .insert({ business_id: businessId, trendyol_config: config as never });
  return !error;
}

// Local (not exported): a "use server" module may only export async functions.
//
// Ce e cu adevarat obligatoriu ca sa poti lista: contul si brandul. Adresele sunt
// optionale in API (Trendyol foloseste implicitele contului), iar curierul se
// declara abia la expediere — cerute aici, blocau degeaba integrarea.
function trendyolReadinessError(config: TrendyolConfig): string | null {
  if (!config.connected || !config.api_key || !config.api_secret || !config.supplier_id) {
    return "Conectează mai întâi contul Trendyol (Seller ID + API Key + Secret).";
  }
  if (config.needs_reconnect) return "Sesiunea Trendyol a expirat. Reconectează contul.";
  return null;
}

// ── Status ────────────────────────────────────────────────────────────────────
export interface TrendyolStatus {
  globallyEnabled: boolean;
  connected: boolean;
  needsReconnect: boolean;
  environment: TrendyolEnvironment;
  storefront: TrendyolStoreFront;
  storefrontLabel: string;
  supplierId?: string;
  apiKeyMasked: string | null;
  sellerName?: string;
  shipmentAddressId?: number;
  /** In cate zile expediaza. `null` = „las cum e in contul Trendyol". */
  deliveryDuration?: number | null;
  returningAddressId?: number;
  defaultCarrierCode?: string;
  currency: string;
  brandId?: number;
  brandName?: string;
  autoSync: boolean;
  /** Comutatoarele separate. Cu `comutatoareProprii` fals, magazinul merge pe regula veche. */
  sincronizeazaStocul: boolean;
  sincronizeazaPretul: boolean;
  comutatoareProprii: boolean;
  autoPublish: boolean;
  /** Tara de FABRICATIE implicita a magazinului (ISO2), sau `""` daca n-a ales niciuna. */
  defaultCountryOfOrigin: string;
  /** Emitem si urcam facturile catre clientii lui de pe Trendyol? Stins din start. */
  factureazaClientul: boolean;
  lastSyncAt?: string;
  webhookActive: boolean;
  ordersSyncedAt?: string;
  ready: boolean;
  readinessError: string | null;
  categoryMap: Record<string, TrendyolCategoryMapEntry>;
  /*
   * ⚠ `preluate` NU e o statistică, e o EXCEPȚIE de la comutatorul de mai sus.
   *
   * Listările adoptate au `auto_inventory = false`, iar `sync.ts:854` le oprește tăcut:
   * `if (listing.auto_inventory === false && !manual && !forceZero) return null`.
   * Deci bifa „Sincronizează automat schimbările de produs, stoc și preț" poate fi
   * pornită, coada goală, zero erori, și prețul de pe Trendyol să rămână cel vechi.
   *
   * ⚠ Măsurat pe contul real, 24.08.2026: 29 de listări adoptate din 1287. Comerciantul
   * a aflat dintr-o comandă vândută cu 39,99 pentru un produs care în magazin e 43,99.
   */
  counts: { listings: number; approved: number; rejected: number; variants: number; queued: number; orders: number; preluate: number; erori: number };
}

export async function getTrendyolStatus(businessId: string): Promise<TrendyolStatus | { error: string }> {
  const g = await guard("integrari.vede", businessId);
  if ("error" in g) return g;
  const { supabase } = g;
  const config = await loadConfig(businessId);

  const [{ count: listings }, { count: approved }, { count: rejected }, { count: variants }, { count: queued }, { count: orders }, { count: preluate }, { count: erori }] = await Promise.all([
    supabase.from("trendyol_listings").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("trendyol_listings").select("id", { count: "exact", head: true }).eq("business_id", businessId).in("status", ["approved", "active"]),
    supabase.from("trendyol_listings").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "rejected"),
    supabase.from("trendyol_variants").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("trendyol_sync_queue").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("trendyol_orders").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    /* ⚠ Chiar steagul pe care se filtrează împingerea (`sync.ts:854`), ca numărătoarea de
       aici și fapta de acolo să citească ACELAȘI lucru. */
    supabase.from("trendyol_listings").select("id", { count: "exact", head: true })
      .eq("business_id", businessId).eq("auto_inventory", false),
    /* Acelasi set pe care il ia la rand `relegaListarileExistente`. */
    supabase.from("trendyol_listings").select("id", { count: "exact", head: true })
      .eq("business_id", businessId).eq("status", "error"),
  ]);

  const vitrina = config.storefront ?? TRENDYOL_DEFAULT_STOREFRONT;
  const info = infoVitrina(vitrina);
  return {
    globallyEnabled: trendyolGloballyEnabled(),
    connected: !!config.connected && !!config.api_key && !!config.supplier_id,
    needsReconnect: config.needs_reconnect === true,
    environment: config.environment ?? "production",
    storefront: vitrina,
    storefrontLabel: info.tara,
    supplierId: config.supplier_id,
    apiKeyMasked: config.api_key ? maskSecret(config.api_key) : null,
    sellerName: config.seller_name,
    /* ⚠ `?? undefined`: configul poate purta acum `null` pentru un camp GOLIT de om, iar
       ecranul face aceeasi treaba cu amandoua. Vezi nota din `types.ts`. */
    shipmentAddressId: config.shipment_address_id ?? undefined,
    deliveryDuration: config.delivery_duration ?? null,
    returningAddressId: config.returning_address_id ?? undefined,
    defaultCarrierCode: config.default_carrier_code ?? undefined,
    // Moneda o dicteaza vitrina, nu noi: preturile trimise sunt citite in ea.
    currency: info.moneda,
    brandId: config.brand_id ?? undefined,
    brandName: config.brand_name ?? undefined,
    autoSync: config.auto_sync !== false,
    sincronizeazaStocul: config.sincronizeaza_stocul !== false,
    sincronizeazaPretul: config.sincronizeaza_pretul !== false,
    comutatoareProprii: areComutatoareProprii(config),
    autoPublish: config.auto_publish === true,
    /* ⚠ Se intoarce GOL cand nu s-a ales, nu „RO": ecranul trebuie sa arate ca lipseste, nu
       sa para completat. */
    defaultCountryOfOrigin: (config.default_country_of_origin ?? "").toUpperCase(),
    factureazaClientul: config.factureaza_clientul === true,
    lastSyncAt: config.last_sync_at,
    webhookActive: !!config.webhook_id && !!config.webhook_secret,
    ordersSyncedAt: config.orders_synced_at,
    ready: trendyolReadinessError(config) === null,
    readinessError: trendyolReadinessError(config),
    categoryMap: config.category_map ?? {},
    counts: {
      listings: listings ?? 0, approved: approved ?? 0, rejected: rejected ?? 0,
      variants: variants ?? 0, queued: queued ?? 0, orders: orders ?? 0,
      preluate: preluate ?? 0,
      erori: erori ?? 0,
    },
  };
}

/**
 * Pornește trimiterea automată a prețului și stocului pentru TOATE listările adoptate.
 *
 * ═══ ⚠ DE CE EXISTĂ (24.08.2026) ═══
 *
 * O listare adoptată are `auto_inventory = false`, pus dinadins: produsul exista deja în
 * contul lui Trendyol, cu prețul pus de el acolo, și nu-l suprascriem fără să ceară.
 *
 * Dar cererea aia n-avea nicio formă la scara catalogului. Butonul „Trimite stocul" de pe
 * rândul produsului face o singură împingere (`manual: true`) și NU aprinde steagul —
 * deci la următoarea schimbare de preț se blochează iar. Ca să conducă din Edinio,
 * comerciantul trebuia să apese pe fiecare produs, la fiecare schimbare, pentru
 * totdeauna.
 *
 * ⚠ CE A COSTAT: 29 de listări înghețate la prețul din 19.08, cu bifa „Sincronizează
 * automat schimbările de produs, stoc și preț" PORNITĂ pe pagina de setări. A aflat
 * dintr-o comandă vândută cu 4 lei sub prețul din magazin.
 *
 * ⚠ Nu împinge nimic pe loc: doar aprinde steagul. Trimiterea a mii de listări deodată ar
 * arde limita contului, aceeași prin care pleacă o mișcare de stoc după o vânzare.
 * Prima atingere a produsului, sau deriva, le duce.
 */
export async function pornesteSincronizareaAdoptatelor(
  businessId: string,
): Promise<{ success: true; cate: number } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;

  /*
   * ═══ ⚠ CLIENT DE SERVICIU, NU AL COMERCIANTULUI (indreptat 24.08.2026) ═══
   *
   * Prima forma folosea `g.supabase`. `trendyol_listings` are o SINGURA politica RLS,
   * `owner_select_trendyol_listings`, si aceea numai pe SELECT — scrierile sunt service-role
   * peste toata integrarea.
   *
   * ⚠ Iar un UPDATE oprit de RLS NU da eroare: atinge zero randuri si raspunde linistit.
   * Deci butonul a raspuns „Nu era nimic de pornit" pentru 29 de listari care erau chiar
   * acolo. Cel mai prost fel de a gresi: un mesaj de reusita pentru o fapta care n-a avut
   * loc, pe un ecran facut anume ca sa nu mai minta.
   *
   * `guard()` de mai sus a verificat deja ca omul e proprietarul magazinului — el e
   * autorizarea, nu RLS-ul.
   */
  const { count, error } = await createAdminClient().from("trendyol_listings")
    .update({ auto_inventory: true, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("business_id", businessId).eq("auto_inventory", false);
  if (error) return { error: error.message };

  revalidatePath(FEATURE_PATH);
  return { success: true, cate: count ?? 0 };
}

// ── Connect / disconnect ────────────────────────────────────────────────────────
export async function connectTrendyol(
  businessId: string,
  input: { supplierId: string; apiKey: string; apiSecret: string; environment: TrendyolEnvironment; storefront?: TrendyolStoreFront; company?: string },
): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;
  if (!trendyolGloballyEnabled()) return { error: "Integrarea Trendyol nu este disponibilă momentan." };

  const supplierId = (input.supplierId ?? "").trim();
  const apiKey = (input.apiKey ?? "").trim();
  const apiSecret = (input.apiSecret ?? "").trim();
  if (!supplierId || !apiKey || apiSecret.length < 8) {
    return { error: "Completează Seller ID, API Key și API Secret din panoul Trendyol." };
  }
  // Seller ID-ul e numeric si intra direct in calea cererii. Lipit din portal, vine
  // adesea cu spatii sau cu alt camp cu totul (codul de referinta al integrarii),
  // si atunci Trendyol raspunde „furnizor negasit" — eroare care pare a cheilor.
  if (!/^\d+$/.test(supplierId)) {
    return { error: "Seller ID trebuie să fie doar cifre. Îl găsești în panoul Trendyol, la Informații cont > Detalii integrare (nu este codul de referință al integrării)." };
  }
  const env: TrendyolEnvironment = input.environment === "stage" ? "stage" : "production";
  const vitrina: TrendyolStoreFront =
    TRENDYOL_STOREFRONTS.find((s) => s.code === input.storefront)?.code ?? TRENDYOL_DEFAULT_STOREFRONT;
  const company = (input.company ?? "").trim() || undefined;

  // Un Seller ID legat de doua magazine = comenzi dublate (Okxi si VetDepo, 11.09.2026).
  const folosit = await refuzaContFolositDeAltMagazin("trendyol", businessId, { id: supplierId });
  if (folosit) return { error: folosit };
  /* Un canal, un drum: vandut si prin easySales, aceeasi comanda ar intra de doua ori. */
  const peDouaDrumuri = await refuzaCanalDeclaratLaEasySales(createAdminClient(), businessId, "trendyol", vitrina.toLowerCase());
  if (peDouaDrumuri) return { error: peDouaDrumuri };

  const test = await testConnection({ supplierId, apiKey, apiSecret, environment: env, storefront: vitrina, userAgentCompany: company });
  if (!test.ok) return { error: test.error };

  const prev = await loadConfig(businessId);
  const next: TrendyolConfig = {
    ...prev,
    connected: true,
    supplier_id: supplierId,
    api_key: apiKey,
    api_secret: apiSecret,
    environment: env,
    storefront: vitrina,
    user_agent_company: company,
    needs_reconnect: false,
    currency: infoVitrina(vitrina).moneda,
    auto_sync: prev.auto_sync ?? true,
  };
  const ok = await saveConfig(g.supabase, businessId, next);
  if (!ok) {
    logError({ action: "trendyol.connect", message: "saveConfig failed", details: { businessId }, businessId, userId: g.userId });
    return { error: "Eroare la salvarea conexiunii. Încearcă din nou." };
  }
  revalidatePath(FEATURE_PATH);
  return { success: true };
}

export async function disconnectTrendyol(businessId: string): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;
  // Best-effort: remove the order webhook on Trendyol before we drop the credentials.
  const prev = await loadConfig(businessId);
  const prevAuth = authFromConfig(prev);
  if (prevAuth && prev.webhook_id) { try { await deleteWebhook(prevAuth, prev.webhook_id); } catch { /* ignore */ } }
  await saveConfig(g.supabase, businessId, {});
  const admin = createAdminClient();
  await admin.from("trendyol_sync_queue").delete().eq("business_id", businessId);
  await admin.from("trendyol_variants").delete().eq("business_id", businessId);
  await admin.from("trendyol_batches").delete().eq("business_id", businessId);
  await admin.from("trendyol_listings").delete().eq("business_id", businessId);
  revalidatePath(FEATURE_PATH);
  return { success: true };
}

// ── Settings ────────────────────────────────────────────────────────────────────
export interface TrendyolSettingsInput {
  shipment_address_id?: number | null;
  /** In cate zile expediaza. `null` = „las cum e in contul Trendyol". Vezi `TrendyolConfig`. */
  delivery_duration?: number | null;
  returning_address_id?: number | null;
  default_carrier_code?: string | null;
  brand_id?: number | null;
  brand_name?: string | null;
  auto_sync?: boolean;
  /**
   * Cele doua comutatoare separate (04.11.2026). ⚠ Ecranul le trimite DOAR daca omul le-a atins
   * sau daca magazinul le are deja scrise: trimise din oficiu, o simpla salvare a adresei ar fi
   * pornit pretul pe listarile preluate. Vezi `politica-sincronizare.ts`.
   */
  sincronizeaza_stocul?: boolean;
  sincronizeaza_pretul?: boolean;
  auto_publish?: boolean;
  /**
   * ⚠ Tara de FABRICATIE implicita, ISO2. Din 23.10.2026 ei cer campul `origin` la nivel de
   * produs; pana atunci, unele categorii il cer si ca atribut.
   *
   * ⚠ NU SE PUNE „RO" DE LA SINE. Un magazin din Romania vinde in mare parte marfa fabricata
   * altundeva, iar o tara de origine declarata gresit e o declaratie vamala falsa, nu o
   * scapare de completare. Lipsa opreste publicarea cu mesaj; ghicita, ar fi trecut tacut.
   */
  default_country_of_origin?: string | null;
  /**
   * Comerciantul vrea ca Edinio sa emita si sa urce facturile catre clientii lui de pe Trendyol.
   *
   * ⚠ STINS DIN START, si nu din nehotarare: raspunderea fiscala e a lui, iar el poate emite
   * deja facturile astea de mana in alta parte. Pornit de noi, ar iesi doua documente fiscale
   * pentru aceeasi marfa.
   */
  factureaza_clientul?: boolean;
}

export async function saveTrendyolSettings(
  businessId: string, input: TrendyolSettingsInput,
): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);

  // Curierul trebuie sa existe si sa fie valabil pe vitrina magazinului; altfel
  // AWB-ul e respins abia la expediere, cand comerciantul are coletul in mana.
  let carrier = input.default_carrier_code === null ? undefined : (input.default_carrier_code ?? config.default_carrier_code);
  if (carrier) {
    const permis = curieriVitrina(config.storefront).some((c) => c.code === carrier);
    if (!permis) return { error: "Curierul ales nu este disponibil pe vitrina magazinului tău." };
  } else {
    carrier = undefined;
  }

  /*
   * ═══ ⚠ PETIC, NU OBIECTUL INTREG (26.08.2026) ═══
   *
   * Forma dinainte pornea de la `...config` — configurarea citita cu cateva zeci de
   * milisecunde mai devreme — si scria inapoi TOT. Intre citire si scriere, cronul apuca sa
   * scrie marcaje de-ale lui in acelasi JSON, iar acelea se pierdeau:
   *
   *   cursorul de comenzi per vitrina, `reconcile_page`, `last_sync_at`, `needs_reconnect`
   *
   * Un cursor intors inapoi se repara singur — dedublarea prinde comenzile recitite. Dar
   * `catalog_citit_la` si marcajele scrise O SINGURA DATA nu se repara: pierdute, raman
   * pierdute.
   *
   * Acum pleaca numai campurile pe care le-a atins omul, iar imbinarea o face Postgres pe
   * randul INCUIAT (`jsonb_merge_config`). Ce n-a atins nimeni de aici nu se mai poate pierde
   * de aici.
   *
   * ⚠ CAMPUL GOLIT SE TRIMITE `null`, NU `undefined`. Intr-o imbinare, cheia absenta inseamna
   * „las-o cum e", iar `undefined` dispare cu totul la serializare — deci adresa stearsa de
   * comerciant ar fi ramas pe loc. Cititorii iau deja `null` drept lipsa.
   */
  const petic: Partial<TrendyolConfig> = {
    ...(input.shipment_address_id !== undefined
      ? { shipment_address_id: input.shipment_address_id ?? null } : {}),
    /*
     * ⚠ `null` inseamna „nu trimite campul", deci Trendyol pastreaza termenul implicit al
     * contului. Nu inseamna „zero zile" — vezi nota de la `TrendyolConfig.delivery_duration`.
     */
    ...(input.delivery_duration !== undefined
      ? { delivery_duration: input.delivery_duration ?? null } : {}),
    ...(input.returning_address_id !== undefined
      ? { returning_address_id: input.returning_address_id ?? null } : {}),
    ...(input.default_carrier_code !== undefined
      ? { default_carrier_code: carrier ?? null } : {}),
    ...(input.brand_id !== undefined ? { brand_id: input.brand_id ?? null } : {}),
    ...(input.brand_name !== undefined ? { brand_name: input.brand_name ?? null } : {}),
    ...(input.auto_sync !== undefined ? { auto_sync: input.auto_sync } : {}),
    ...(typeof input.sincronizeaza_stocul === "boolean" ? { sincronizeaza_stocul: input.sincronizeaza_stocul } : {}),
    ...(typeof input.sincronizeaza_pretul === "boolean" ? { sincronizeaza_pretul: input.sincronizeaza_pretul } : {}),
    ...(input.auto_publish !== undefined ? { auto_publish: input.auto_publish } : {}),
    /* ⚠ Golita dinadins => `null`, nu „lasa cum era": altfel comerciantul nu si-ar putea SCOATE
       niciodata o tara pusa gresit. */
    ...(input.factureaza_clientul !== undefined ? { factureaza_clientul: input.factureaza_clientul } : {}),
    ...(input.default_country_of_origin !== undefined ? {
      default_country_of_origin:
        (input.default_country_of_origin ?? "").trim().toUpperCase() || null,
    } : {}),
    /* ⚠ Moneda NU vine de la om: se deduce din vitrina si se rescrie la fiecare salvare, ca
       sa nu ramana o moneda veche dupa o schimbare de vitrina. */
    currency: infoVitrina(config.storefront).moneda,
  };

  const admin = createAdminClient();
  const ok = await patchTrendyolConfig(admin, businessId, petic);
  if (!ok) return { error: "Eroare la salvare." };

  /*
   * ═══ ⚠ SETAREA SALVATA NU AJUNGE SINGURA LA PRODUSE (27.08.2026) ═══
   *
   * Termenul de expediere pleaca in incarcatura de produs — deci, fara pasul asta, la Trendyol ar
   * ramane cel vechi pana cand produsul se modifica din alt motiv. Poate niciodata. Iar setarea
   * SE SALVEAZA, deci ecranul arata ca a mers: chiar felul de defect care nu se plange.
   *
   * ⚠ E ACELASI LUCRU REPARAT AZI LA ABOUT YOU, unde o schimbare de curs nu ajungea la preturi.
   * A doua oara intr-o zi, in doua integrari — semn ca e usor de scapat, nu ca am fost neatent
   * intr-un singur loc.
   *
   * ⚠ SE PUNE `livrare`, NU `upsert`: `upsert` trimite continutul intreg si trece produsul din
   * nou prin revizuia lor, pentru un singur numar. Vezi `pushLivrareNow`.
   */
  const termenSchimbat = input.delivery_duration !== undefined
    && (input.delivery_duration ?? null) !== (config.delivery_duration ?? null);
  if (termenSchimbat && (input.delivery_duration ?? null) != null) {
    const ids = randuriCitite<{ product_id: string | null }>("trendyol.listariPentruLivrare", await admin
      .from("trendyol_listings").select("product_id").eq("business_id", businessId)
      .not("product_id", "is", null).limit(5000) as never);
    dupaRaspuns(
      () => enqueueTrendyolLivrareMany(businessId, ids.map((r: { product_id: string | null }) => r.product_id)),
      "enqueueTrendyolLivrareMany", businessId,
    );
  }

  /*
   * ═══ ⚠ SI COMUTATOARELE DE STOC / PRET AJUNG SINGURE LA PRODUSE (04.11.2026) ═══
   *
   * Aceeasi lectie ca termenul de mai sus: salvata doar in configurare, schimbarea ar fi ajuns la
   * un produs abia la urmatoarea lui vanzare sau modificare. La VetDepo, 998 de listari preluate
   * n-au primit niciodata stocul. Deci, cand politica se schimba, fiecare listare publicata isi
   * reprimeste stocul (si pretul, daca e pornit), prin coada obisnuita si ritmul ei.
   *
   * ⚠ Se compara POLITICA, nu bifele: la un magazin fara comutatoare scrise, „stoc pornit, pret
   * pornit” schimba ceva doar pentru listarile preluate, iar ele sunt tocmai motivul.
   */
  const inainte = { s: config.sincronizeaza_stocul, p: config.sincronizeaza_pretul };
  const dupa = {
    s: typeof input.sincronizeaza_stocul === "boolean" ? input.sincronizeaza_stocul : inainte.s,
    p: typeof input.sincronizeaza_pretul === "boolean" ? input.sincronizeaza_pretul : inainte.p,
  };
  const politicaSchimbata = dupa.s !== inainte.s || dupa.p !== inainte.p;
  const pornesteCeva = dupa.s !== false || dupa.p !== false;
  if (politicaSchimbata && pornesteCeva) {
    const ids = randuriCitite<{ product_id: string | null }>("trendyol.listariPentruStoc", await admin
      .from("trendyol_listings").select("product_id").eq("business_id", businessId)
      .in("status", ["approved", "active", "created"])
      .not("product_id", "is", null).limit(5000) as never);
    dupaRaspuns(
      () => enqueueTrendyolInventoryMany(businessId, ids.map((r: { product_id: string | null }) => r.product_id)),
      "enqueueTrendyolInventoryMany", businessId,
    );
  }

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/**
 * Butonul „Leagă produsele care există deja pe Trendyol”: o fereastra din listarile pe eroare.
 *
 * ⚠ O FEREASTRA PE APEL, nu tot catalogul: 500 de intrebari la ei, una dupa alta, trec de timpul
 * unei cereri. Ecranul cheama din nou cu `urmatorul` pana ajunge la `total`, si arata unde e.
 * Cronul face acelasi lucru singur, la cinci minute (vezi `relegaListarileExistente`).
 */
export async function leagaProduseleExistente(
  businessId: string, deLa: number,
): Promise<{ success: true; verificate: number; legate: number; total: number; urmatorul: number; oprit?: string } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;
  const admin = createAdminClient();
  const ctx = await loadTrendyolContext(admin, businessId);
  if (!ctx) return { error: "Trendyol nu este conectat." };
  const r = await relegaListarileExistente(admin, ctx, { max: 40, deLa: Math.max(0, Math.floor(Number(deLa) || 0)) });
  if (r.legate > 0) revalidatePath(FEATURE_PATH);
  return { success: true, ...r };
}

// ── Order webhook (subscribe / unsubscribe) ─────────────────────────────────────
// Trendyol pushes order lifecycle events to /api/ty/webhook. We authenticate
// incoming calls with the API_KEY scheme: a random secret we register is echoed
// back in the x-api-key header. Re-subscribing is idempotent (any prior webhook on
// the same URL is deleted first, since Trendyol rejects duplicate URLs).
export async function subscribeTrendyolWebhook(businessId: string): Promise<{ success: true } | { error: string }> {
  const g = await guardedAuth("integrari.administreaza", businessId);
  if ("error" in g) return g;

  const url = `${trendyolWebhookUrl()}?businessId=${encodeURIComponent(businessId)}`;
  const existing = await getWebhooks(g.auth);
  if (!isTrendyolError(existing)) {
    for (const w of existing.data ?? []) {
      if (w.id && (w.id === g.config.webhook_id || w.url === url)) await deleteWebhook(g.auth, w.id);
    }
  } else if (g.config.webhook_id) {
    await deleteWebhook(g.auth, g.config.webhook_id);
  }

  const secret = randomBytes(24).toString("hex");
  const res = await createWebhook(g.auth, {
    url, authenticationType: "API_KEY", apiKey: secret, subscribedStatuses: TRENDYOL_WEBHOOK_EVENTS,
    // Fara tara, abonamentul prinde toate vitrinele contului; magazinul asculta
    // doar de a lui, ca sa nu importe comenzi din alta tara si alta moneda.
    countryCodes: [g.config.storefront ?? TRENDYOL_DEFAULT_STOREFRONT],
  });
  if (isTrendyolError(res)) return { error: res.error };

  const next: TrendyolConfig = { ...g.config, webhook_id: res.data?.id ?? g.config.webhook_id, webhook_secret: secret };
  if (!(await saveConfig(g.supabase, businessId, next))) return { error: "Eroare la salvarea webhook-ului." };
  revalidatePath(FEATURE_PATH);
  return { success: true };
}

export async function unsubscribeTrendyolWebhook(businessId: string): Promise<{ success: true } | { error: string }> {
  const g = await guardedAuth("integrari.administreaza", businessId);
  if ("error" in g) return g;
  if (g.config.webhook_id) await deleteWebhook(g.auth, g.config.webhook_id);
  const next: TrendyolConfig = { ...g.config, webhook_id: undefined, webhook_secret: undefined };
  if (!(await saveConfig(g.supabase, businessId, next))) return { error: "Eroare la salvare." };
  revalidatePath(FEATURE_PATH);
  return { success: true };
}

// ── Nomenclature (live from Trendyol) ───────────────────────────────────────────
function authFromConfig(config: TrendyolConfig): TrendyolAuth | null {
  if (!config.supplier_id || !config.api_key || !config.api_secret) return null;
  return {
    supplierId: config.supplier_id, apiKey: config.api_key, apiSecret: config.api_secret,
    environment: config.environment, storefront: config.storefront ?? TRENDYOL_DEFAULT_STOREFRONT,
    userAgentCompany: config.user_agent_company,
  };
}
async function guardedAuth(
  cerinta: Cerinta, businessId: string,
): Promise<{ supabase: ServerClient; userId: string; config: TrendyolConfig; auth: TrendyolAuth } | { error: string }> {
  const g = await guard(cerinta, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);
  const auth = authFromConfig(config);
  if (!auth) return { error: "Conectează mai întâi contul Trendyol." };
  return { supabase: g.supabase, userId: g.userId, config, auth };
}

export async function searchTrendyolCategories(businessId: string, query: string): Promise<{ categories: { id: number; label: string }[] } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const categories = await searchLeafCategories(g.auth, query);
  if (categories === null) return { error: "Nu am putut încărca categoriile Trendyol." };
  return { categories };
}
export async function getTrendyolCategoryAttributes(businessId: string, categoryId: number): Promise<{ attributes: TrendyolCategoryAttribute[] } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const attributes = await getCategoryAttributesCached(g.auth, categoryId);
  if (attributes === null) return { error: "Nu am putut încărca atributele categoriei." };
  return { attributes };
}
export async function getTrendyolAttributeValues(businessId: string, categoryId: number, attributeId: number): Promise<{ values: { attributeValueId: number; attributeValue: string }[] } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const values = await getCategoryAttributeValuesCached(g.auth, categoryId, attributeId);
  if (values === null) return { error: "Nu am putut încărca valorile atributului." };
  return { values };
}
/**
 * Valorile propuse pentru atributele categoriei.
 *
 * Datele de conformitate (producător, importatori) sunt identice pe tot catalogul
 * și se iau din datele firmei; restul se deduc din produs, dar numai când sunt
 * fără echivoc. Vezi lib/trendyol/attribute-autofill.ts.
 */
export async function suggestTrendyolAttributes(
  businessId: string, productId: string, categoryId: number,
): Promise<{ sugestii: SugestieAtribut[] } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;

  const [{ data: product }, { data: biz }] = await Promise.all([
    g.supabase.from("products").select("name, description, page_sections, weight_grams")
      .eq("id", productId).eq("business_id", businessId).maybeSingle(),
    g.supabase.from("businesses").select("business_name, email, address, city, county, cui")
      .eq("id", businessId).maybeSingle(),
  ]);
  if (!product) return { error: "Produs negăsit." };

  const atribute = await getCategoryAttributesCached(g.auth, categoryId);
  if (atribute === null) return { error: "Nu am putut încărca atributele categoriei." };

  // Valorile se iau doar pentru atributele cu listă; la cele libere nu există ce cere.
  const valori: ValoriAtribut = {};
  for (const a of atribute.slice(0, 20)) {
    if (a.allowCustom && (!a.attributeValues || a.attributeValues.length === 0)) continue;
    const v = await getCategoryAttributeValuesCached(g.auth, categoryId, a.attribute.id);
    if (v) valori[a.attribute.id] = v;
  }

  const b = (biz ?? {}) as { business_name?: string; email?: string | null; address?: string | null; city?: string | null; county?: string | null; cui?: string | null };
  const google = ((product.page_sections as { google?: { gtin?: string; brand?: string } } | null)?.google) ?? {};
  return {
    sugestii: sugereazaAtribute(atribute, valori, {
      nume: b.business_name ?? "",
      email: b.email ?? null,
      adresa: b.address ?? null,
      oras: b.city ?? null,
      judet: b.county ?? null,
      cui: b.cui ?? null,
      tara: "România",
    }, {
      nume: product.name,
      descriere: product.description,
      brand: google.brand?.trim() || null,
      gtin: google.gtin?.trim() || null,
      weightGrams: product.weight_grams,
    }),
  };
}

export async function searchTrendyolBrands(businessId: string, query: string): Promise<{ brands: TrendyolBrand[] } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const q = query.trim();

  /*
   * Un numar curat se accepta ca ID de brand.
   *
   * Ultima portita a comerciantului cand cautarea dupa nume nu-i arata brandul:
   * ia ID-ul din panoul Trendyol si il scrie aici. Nu il putem verifica —
   * Trendyol n-are serviciu „brand dupa id", iar lista completa are peste doua
   * sute de mii de randuri — deci il luam ca atare. Daca e gresit, refuzul vine
   * de la ei, cu mesaj explicit, la trimitere.
   */
  if (/^\d{4,12}$/.test(q)) {
    return { brands: [{ id: Number(q), name: `Brand #${q}` }] };
  }

  const brands = await searchBrands(g.auth, q);
  if (brands === null) return { error: "Nu am putut căuta brandurile." };
  return { brands };
}
export async function getTrendyolAddresses(businessId: string): Promise<{ addresses: TrendyolSupplierAddress[] } | { error: string }> {
  const g = await guardedAuth("integrari.vede", businessId);
  if ("error" in g) return g;
  const data = await getSupplierAddressesCached(g.auth, true);
  if (data === null) return { error: "Nu am putut încărca adresele Trendyol." };
  return { addresses: data.supplierAddresses ?? [] };
}

// ── Mapare automată a categoriilor ──────────────────────────────────────────────
// Propune, nu aplica. Comerciantul vede fiecare potrivire, cu increderea ei si cu
// alternativele, si bifeaza ce vrea. Vezi lib/trendyol/category-match.ts pentru de
// ce increderea „sigura" cere si scor mare, si distanta fata de urmatoarea varianta.

// Cate categorii procesam intr-o rulare; peste atat, comerciantul le ia in transe.
// Nu e exportat: un fisier "use server" are voie sa exporte doar functii async.
const MAX_CATEGORII_MAPARE = 300;

export interface TrendyolMapSuggestion {
  edinioCategory: string;
  /** Prima varianta si urmatoarele doua, in ordinea increderii. */
  optiuni: PotrivireCategorie[];
  /** Maparea existenta, daca e deja mapata (o aratam ca sa nu se piarda din greseala). */
  existent: { category_id: number; label: string } | null;
}

export async function suggestTrendyolCategoryMap(
  businessId: string, categories: string[],
): Promise<{ sugestii: TrendyolMapSuggestion[]; totalFrunze: number } | { error: string }> {
  const g = await guardedAuth(VEDE_LISTARI, businessId);
  if ("error" in g) return g;

  const frunze = await getLeafCategoriesCached(g.auth);
  if (frunze === null) return { error: "Nu am putut încărca lista de categorii Trendyol. Încearcă din nou." };
  if (frunze.length === 0) return { error: "Trendyol nu a returnat nicio categorie pentru vitrina aleasă." };

  // Indexul se construieste O SINGURA data pentru toate categoriile magazinului:
  // catalogul lor are mii de frunze, iar tokenizarea repetata ar fi facut din
  // butonul asta o asteptare de zeci de secunde.
  const index = indexeazaFrunze(frunze);
  const map = g.config.category_map ?? {};
  const sugestii = categories.slice(0, MAX_CATEGORII_MAPARE).map((cat) => ({
    edinioCategory: cat,
    optiuni: potrivesteIndexat(cat, index),
    existent: map[cat] ? { category_id: map[cat].category_id, label: map[cat].label } : null,
  }));
  return { sugestii, totalFrunze: frunze.length };
}

export async function applyTrendyolCategoryMap(
  businessId: string, intrari: { edinioCategory: string; category_id: number; label: string }[],
): Promise<{ success: true; aplicate: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  if (intrari.length === 0) return { error: "Nu ai selectat nicio mapare." };

  const config = await loadConfig(businessId);
  const map = { ...(config.category_map ?? {}) };
  let aplicate = 0;
  for (const intrare of intrari) {
    const cat = (intrare.edinioCategory ?? "").trim();
    if (!cat || !Number.isInteger(intrare.category_id) || intrare.category_id <= 0) continue;
    // Brandul si atributele deja alese pe categoria asta raman: schimbam doar
    // categoria Trendyol, nu si munca facuta manual peste ea.
    const prev = map[cat];
    map[cat] = { category_id: intrare.category_id, label: intrare.label, brand_id: prev?.brand_id, attributes: prev?.attributes };
    aplicate++;
  }
  if (aplicate === 0) return { error: "Nicio mapare validă." };
  /* ⚠ Numai harta, nu tot configul: altfel cursoarele scrise de cron intre timp se pierd. */
  if (!(await patchTrendyolConfig(createAdminClient(), businessId, { category_map: map }))) {
    return { error: "Eroare la salvarea mapărilor." };
  }
  revalidatePath(FEATURE_PATH);
  return { success: true, aplicate };
}

// ── Category mapping ────────────────────────────────────────────────────────────
export async function saveTrendyolCategoryMapEntry(
  businessId: string, edinioCategory: string, entry: TrendyolCategoryMapEntry | null,
): Promise<{ success: true } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);
  const map = { ...(config.category_map ?? {}) };
  if (entry === null) delete map[edinioCategory];
  else map[edinioCategory] = entry;
  /* ⚠ Idem: petic, nu obiectul intreg. */
  const ok = await patchTrendyolConfig(createAdminClient(), businessId, { category_map: map });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath(FEATURE_PATH);
  return { success: true };
}

// ── Per-product listing editor ──────────────────────────────────────────────────
export interface TrendyolEditorVariant {
  key: string; label: string; barcode: string; ron_price: number;
  /** Titlul combinatiei din Edinio; trimis inapoi la salvare, ca sa nu se piarda. */
  variant_title: string | null;
  /** Stocul viu al combinatiei, cand exista unul. Cand e `null`, stocul e scris de mana. */
  stoc_viu: number | null;
  stock_code: string | null; attributes: TrendyolProductAttribute[];
  quantity: number | null; list_price: number | null; sale_price: number | null; vat_rate: number | null; enabled: boolean;
}
export interface TrendyolEditorData {
  productName: string;
  category: string | null;
  images: string[];
  mappedCategoryId: number | null;
  mappedBrandId: number | null;
  mappedBrandName: string | null;
  /** Marca din atributele Google ale produsului, pentru alegerea automata a brandului. */
  productBrand: string | null;
  /** Valorile salvate ca implicite pentru categoria produsului. */
  mappedAttributes: TrendyolProductAttribute[];
  listing: {
    brand_id: number | null; category_id: number | null; attributes: TrendyolProductAttribute[];
    dimensional_weight: number | null; cargo_company_id: number | null; status: string;
    sgr_units: number | null;
    country_of_origin: string | null;
  } | null;
  variants: TrendyolEditorVariant[];
}
interface StoredVariantRow {
  barcode: string; stock_code: string | null; variant_title: string | null; attributes: unknown; quantity: number | null;
  list_price: number | null; sale_price: number | null; vat_rate: number | null; enabled: boolean;
}

export async function getTrendyolListingEditor(businessId: string, productId: string): Promise<TrendyolEditorData | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);

  const { data: product } = await g.supabase
    .from("products").select("id, name, category, images, price, compare_at_price, sku, page_sections, track_inventory, stock_quantity")
    .eq("id", productId).eq("business_id", businessId).maybeSingle();
  if (!product) return { error: "Produs negăsit." };

  const slots = deriveVariantSlots(product as unknown as MappableProduct);

  const { data: listing } = await g.supabase
    .from("trendyol_listings")
    .select("id, brand_id, category_id, attributes, dimensional_weight, cargo_company_id, status, sgr_units, country_of_origin")
    .eq("business_id", businessId).eq("product_id", productId).maybeSingle();

  let stored: StoredVariantRow[] = [];
  if (listing) {
    const { data: vs } = await g.supabase
      .from("trendyol_variants")
      .select("barcode, stock_code, variant_title, attributes, quantity, list_price, sale_price, vat_rate, enabled")
      .eq("listing_id", (listing as { id: string }).id);
    stored = (vs ?? []) as StoredVariantRow[];
  }
  const byBarcode = new Map(stored.map((v) => [v.barcode, v]));
  /*
   * `byTitle` pastreaza PRIMUL rand al unui titlu, nu ultimul.
   *
   * `new Map(...)` pe o lista cu chei duplicate pastreaza ultima intrare — deci
   * doua variante cu acelasi titlu ar fi primit amandoua acelasi rand.
   */
  const byTitle = new Map<string, StoredVariantRow>();
  for (const v of stored) {
    if (v.variant_title && !byTitle.has(v.variant_title)) byTitle.set(v.variant_title, v);
  }
  /*
   * ⚠ UN RAND SALVAT NU POATE FI REVENDICAT DE DOUA SLOTURI.
   *
   * Fara evidenta asta, doua sloturi puteau iesi din editor cu ACELASI barcode.
   * Salvarea sterge intai toate randurile listarii si abia apoi insereaza, deci
   * insertul cadea pe cheia unica `(business_id, barcode)` DUPA stergere:
   * listarea ramanea cu zero variante, stocul nu mai pleca niciodata la Trendyol
   * si comenzile de acolo nu mai gaseau produsul de scazut.
   */
  const revendicate = new Set<string>();
  /*
   * Si barcodurile care IES din editor trebuie sa fie distincte intre ele.
   *
   * `revendicate` apara doar randurile salvate. Un slot respins de el cade pe
   * barcode-ul derivat, care poate fi exact codul adoptat de slotul dinainte:
   * comerciantul care corecteaza SKU-uri incrucisat („S" avea codul lui „M")
   * vedea doua variante cu acelasi cod, fara niciun avertisment, si salvarea ii
   * era refuzata pana ghicea singur ce camp sa schimbe.
   */
  const emise = new Set<string>();

  const variants: TrendyolEditorVariant[] = slots.map((s, i) => {
    /*
     * Potrivirea se face INTAI pe titlul combinatiei, si abia apoi pe barcode.
     *
     * Barcode-ul derivat azi poate sa nu mai fie cel de la crearea listarii —
     * si nici nu trebuie sa fie: odata trimis la Trendyol, barcode-ul ESTE
     * identitatea articolului acolo. Potrivit doar pe el, o varianta deja
     * listata s-ar fi intors in editor goala (fara pretul, atributele si TVA-ul
     * completate), iar salvarea ar fi trimis un barcode nou — adica un al doilea
     * produs pe Trendyol, cu primul ramas orfan si vandabil.
     */
    /*
     * A treia plasa, pentru produsul FARA variante.
     *
     * Acolo `variantTitle` e `null`, deci potrivirea pe titlu nu-l atinge, iar
     * barcode-ul e singura legatura — exact cel care se poate schimba. Se
     * intampla real: un produs fara SKU era listat cu uuid-ul lui drept cod, iar
     * dupa ce comerciantul ii completeaza GTIN-ul in formular, derivarea da alt
     * barcode. Randul salvat devine negasibil, editorul arata varianta goala, si
     * salvarea creeaza AL DOILEA produs pe Trendyol — primul ramas acolo
     * vandabil si fara niciun rand la noi din care sa-l mai oprim.
     *
     * O singura varianta si un singur rand inseamna, fara dubiu, ca ele sunt
     * acelasi lucru. Barcode-ul ramane cel deja trimis la ei.
     */
    const singurul = slots.length === 1 && stored.length === 1 ? stored[0] : undefined;
    const candidat = (s.variantTitle ? byTitle.get(s.variantTitle) : undefined)
      ?? byBarcode.get(s.barcode)
      ?? singurul;
    // Deja luat de alt slot: mai bine o varianta noua, goala, decat doua
    // variante cu acelasi barcode si o listare golita la salvare.
    const ex = candidat && !revendicate.has(candidat.barcode) ? candidat : undefined;
    if (ex) revendicate.add(ex.barcode);
    // Varianta deja salvata isi pastreaza barcode-ul; cel derivat e doar
    // propunerea pentru variantele care inca n-au plecat nicaieri — si atunci
    // cedeaza in fata unuia deja emis, ca sa nu iasa doua variante identice.
    let barcode = ex?.barcode ?? s.barcode;
    if (!ex && emise.has(barcode)) barcode = barcodeDerivat(productId, s.key, i);
    emise.add(barcode);
    return {
      key: s.key, label: s.label,
      barcode,
      ron_price: s.ron_price,
      variant_title: s.variantTitle,
      stoc_viu: s.stocViu ? s.quantity : null,
      stock_code: ex?.stock_code ?? null,
      attributes: Array.isArray(ex?.attributes) ? (ex.attributes as unknown as TrendyolProductAttribute[]) : [],
      quantity: ex?.quantity ?? null, list_price: ex?.list_price ?? null, sale_price: ex?.sale_price ?? null,
      vat_rate: ex?.vat_rate ?? null, enabled: ex?.enabled ?? true,
    };
  });

  const entry = product.category ? config.category_map?.[product.category] : undefined;
  const l = listing as (Record<string, unknown> & { id: string }) | null;
  return {
    productName: product.name,
    category: product.category,
    images: Array.isArray(product.images) ? (product.images as unknown[]).map(String) : [],
    mappedCategoryId: entry?.category_id ?? null,
    mappedBrandId: entry?.brand_id ?? config.brand_id ?? null,
    // Fara nume, editorul afisa „#2969976" in campul de brand.
    mappedBrandName: entry?.brand_name ?? (entry?.brand_id ? null : config.brand_name) ?? null,
    productBrand: ((product.page_sections as { google?: { brand?: string } } | null)?.google?.brand ?? "").trim() || null,
    mappedAttributes: entry?.attributes ?? [],
    listing: l ? {
      brand_id: (l.brand_id as number | null) ?? null,
      category_id: (l.category_id as number | null) ?? null,
      attributes: Array.isArray(l.attributes) ? (l.attributes as unknown as TrendyolProductAttribute[]) : [],
      dimensional_weight: (l.dimensional_weight as number | null) ?? null,
      cargo_company_id: (l.cargo_company_id as number | null) ?? null,
      status: (l.status as string) ?? "draft",
      sgr_units: (l.sgr_units as number | null) ?? null,
      country_of_origin: (l.country_of_origin as string | null) ?? null,
    } : null,
    variants,
  };
}

export interface TrendyolListingInput {
  brand_id: number | null;
  category_id: number | null;
  attributes: TrendyolProductAttribute[];
  /** Ridica brandul si atributele ca implicite pentru categoria produsului. */
  save_as_category_defaults?: boolean;
  brand_name?: string | null;
  dimensional_weight: number | null;
  cargo_company_id: number | null;
  /** Cate ambalaje are produsul, pentru garantia SGR (doar RO, doar bauturi si uleiuri). */
  sgr_units?: number | null;
  /**
   * ⚠ Tara in care s-a FABRICAT produsul (ISO2), nu tara vanzatorului. Goala, se cade pe cea
   * din setarile magazinului. Ceruta de ei la nivel de produs din 23.10.2026.
   */
  country_of_origin?: string | null;
  variants: {
    barcode: string; stock_code: string | null; attributes: TrendyolProductAttribute[];
    /**
     * Titlul combinatiei din Edinio, trimis de editor.
     *
     * Fara el, salvarea (care sterge si reinsereaza randurile) golea coloana
     * scrisa la crearea listarii, iar comanda venita de pe Trendyol nu mai stia
     * ce marime sa scada. Serverul il rededuce oricum din produs cand lipseste,
     * ca un editor vechi sa nu poata sterge legatura.
     */
    variant_title?: string | null;
    quantity: number | null; list_price: number | null; sale_price: number | null; vat_rate: number | null; enabled: boolean;
  }[];
}

export async function saveTrendyolListing(
  businessId: string, productId: string, input: TrendyolListingInput,
): Promise<{ success: true } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const { data: product } = await g.supabase
    // `page_sections` si `sku`: din ele se rededuc combinatiile, ca sa putem
    // recompune titlul variantei cand editorul nu-l trimite.
    .from("products").select("id, sku, price, page_sections")
    .eq("id", productId).eq("business_id", businessId).maybeSingle();
  if (!product) return { error: "Produs negăsit." };

  const admin = createAdminClient();
  const now = new Date().toISOString();
  const { data: up, error: upErr } = await admin.from("trendyol_listings").upsert(
    {
      business_id: businessId, product_id: productId, product_main_id: productId,
      brand_id: input.brand_id, category_id: input.category_id,
      attributes: (input.attributes as unknown) as never,
      dimensional_weight: input.dimensional_weight, cargo_company_id: input.cargo_company_id,
      sgr_units: input.sgr_units ?? null,
      /* ⚠ Tara de FABRICATIE a produsului. Goala aici, se foloseste cea din setari; lipsind si
         aia, publicarea se opreste cu mesaj in loc sa declare ceva neadevarat. */
      country_of_origin: (input.country_of_origin ?? "").trim().toUpperCase() || null,
      updated_at: now,
    } as never,
    { onConflict: "business_id,product_main_id" },
  ).select("id").single();
  if (upErr || !up) return { error: "Eroare la salvarea listării." };
  const listingId = (up as { id: string }).id;

  /*
   * Titlul combinatiei se PASTREAZA la salvare.
   *
   * Salvarea sterge randurile si le reinsereaza. Cat timp `variant_title` nu era
   * printre campurile scrise, fiecare salvare golea coloana pe care crearea
   * listarii o completase — deci o comanda de pe Trendyol nu mai stia ce marime
   * sa scada si scadea din stocul de produs, de unde disparea la prima editare
   * de variante (declansatorul recalculeaza coloana din suma combinatiilor).
   *
   * Trei surse, in ordine: ce trimite editorul, ce deduce serverul din produs,
   * si ce era deja salvat. Ultimele doua exista ca un editor vechi, sau un
   * barcode schimbat de mana, sa nu poata rupe legatura in tacere.
   */
  const titluriDerivate = new Map(
    deriveVariantSlots(product as unknown as MappableProduct).map((s) => [s.barcode, s.variantTitle]),
  );
  const { data: existente } = await admin.from("trendyol_variants")
    .select("barcode, variant_title, exista_la_ei").eq("listing_id", listingId);
  const titluriSalvate = new Map(
    (existente ?? []).map((v) => [(v as { barcode: string }).barcode, (v as { variant_title: string | null }).variant_title]),
  );
  /*
   * ⚠ „BARCODUL E DEJA LA TRENDYOL" TREBUIE SA SUPRAVIETUIASCA SALVARII.
   *
   * Salvarea sterge randurile si le reinsereaza, iar orice coloana lipsa din
   * payload-ul de inserare se intoarce la valoarea implicita. Pe `variant_title`
   * exact asta s-a intamplat o data si e reparat mai sus — apoi am introdus
   * `exista_la_ei` cu ACELASI viciu, si a costat imediat:
   *
   * Un produs respins la revizuie, salvat din editor si retrimis, pleca pe
   * CREARE in loc de actualizare (fiindca marcajul fusese sters), iar Trendyol
   * il refuza cu „codul de bare exista deja". Adica exact bucla pe care ruta de
   * actualizare tocmai o desfacuse. Vazut in productie, la 22:14:27.
   */
  const laEiSalvate = new Map(
    (existente ?? []).map((v) => [(v as { barcode: string }).barcode, (v as { exista_la_ei: boolean | null }).exista_la_ei === true]),
  );

  // Guard against cross-product barcode clashes BEFORE deleting anything, so a
  // duplicate barcode never wipes a listing's variants.
  const rows = input.variants.filter((v) => v.barcode?.trim()).map((v) => {
    const barcode = v.barcode.trim();
    return {
      listing_id: listingId, business_id: businessId, product_id: productId,
      barcode, stock_code: v.stock_code, attributes: (v.attributes as unknown) as never,
      variant_title: v.variant_title ?? titluriDerivate.get(barcode) ?? titluriSalvate.get(barcode) ?? null,
      exista_la_ei: laEiSalvate.get(barcode) ?? false,
      quantity: v.quantity, list_price: v.list_price, sale_price: v.sale_price, vat_rate: v.vat_rate, enabled: v.enabled,
    };
  });
  // Barcode is Trendyol's cross-endpoint identifier (create, inventory, order match):
  // validate here so the merchant sees the problem while editing, not hours later in
  // a batch result that only names the barcode.
  for (const r of rows) {
    const problema = verificaBarcode(r.barcode);
    if (problema) return { error: problema };
  }

  /*
   * ⚠ DUPLICATELE DIN ACEEASI LISTARE SE PRIND INAINTE DE STERGERE.
   *
   * Verificarea de mai jos cauta doar conflicte cu ALTE listari. Doua randuri cu
   * acelasi barcode in aceeasi listare treceau de ea, se executa `delete` pe
   * toate variantele, si abia insertul cadea pe cheia unica `(business_id,
   * barcode)` — cu stergerea deja commitata. Listarea ramanea fara nicio
   * varianta: stocul nu mai pleca la Trendyol, iar comenzile de acolo nu mai
   * gaseau ce produs sa scada.
   */
  const newBarcodes = rows.map((r) => r.barcode);
  const duplicat = newBarcodes.find((b, i) => newBarcodes.indexOf(b) !== i);
  if (duplicat) {
    return { error: `Barcode-ul „${duplicat}" apare la două variante ale aceluiași produs. Fiecare variantă are nevoie de un cod unic.` };
  }
  if (newBarcodes.length > 0) {
    const { data: clash } = await admin.from("trendyol_variants")
      .select("barcode, listing_id").eq("business_id", businessId).in("barcode", newBarcodes);
    const conflict = (clash ?? []).find((c) => (c as { listing_id: string }).listing_id !== listingId);
    if (conflict) return { error: `Barcode-ul „${(conflict as { barcode: string }).barcode}" este deja folosit de alt produs. Folosește barcode-uri unice.` };
  }
  /*
   * ⚠ SE FACE UPSERT, NU „STERGE TOT SI REINSEREAZA".
   *
   * Reinserarea readuce la valoarea implicita ORICE coloana care nu e in
   * payload. A costat de doua ori, pe coloane diferite: intai `variant_title`
   * (o vanzare de pe Trendyol nu mai stia ce marime sa scada), apoi
   * `exista_la_ei` (un produs respins, salvat din editor, pleca pe creare in loc
   * de actualizare si Trendyol il refuza ca duplicat).
   *
   * Reparate una cate una, urmatoarea coloana adaugata ar fi cazut la fel.
   * `upsert` scrie doar campurile trimise si lasa restul neatinse — deci
   * problema dispare din clasa, nu doar din cazul de fata.
   *
   * Randurile care nu mai sunt in payload se sterg dupa, tintit: o varianta
   * scoasa din produs nu trebuie sa ramana agatata de listare.
   */
  if (rows.length > 0) {
    const { error: vErr } = await admin.from("trendyol_variants")
      .upsert(rows as never, { onConflict: "business_id,barcode" });
    if (vErr) return { error: "Eroare la salvarea variantelor. Verifică barcode-urile duplicate." };
  }
  const stergere = admin.from("trendyol_variants").delete().eq("listing_id", listingId);
  const { error: dErr } = rows.length > 0
    ? await stergere.not("barcode", "in", `(${rows.map((r) => `"${r.barcode}"`).join(",")})`)
    : await stergere;
  if (dErr) return { error: "Eroare la curățarea variantelor vechi." };

  // „Salvează ca implicite": munca facuta pe primul produs dintr-o categorie se
  // aplica de la sine pe urmatoarele. Explicit, nu automat — unele atribute chiar
  // sunt specifice produsului (ingrediente, volum).
  if (input.save_as_category_defaults) {
    const { data: prod } = await g.supabase
      .from("products").select("category").eq("id", productId).eq("business_id", businessId).maybeSingle();
    const cat = (prod as { category: string | null } | null)?.category;
    if (cat) {
      const config = await loadConfig(businessId);
      const map = { ...(config.category_map ?? {}) };
      const prev = map[cat];
      if (prev) {
        map[cat] = {
          ...prev,
          brand_id: input.brand_id ?? prev.brand_id,
          brand_name: input.brand_name ?? prev.brand_name,
          attributes: input.attributes,
        };
        await patchTrendyolConfig(createAdminClient(), businessId, { category_map: map });
      }
    }
  }

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

// ── Push / remove ─────────────────────────────────────────────────────────────
async function withContext<T>(cerinta: Cerinta, businessId: string, fn: (admin: ReturnType<typeof createAdminClient>, ctx: NonNullable<Awaited<ReturnType<typeof loadTrendyolContext>>>) => Promise<T>): Promise<T | { error: string }> {
  const g = await guard(cerinta, businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();
  const ctx = await loadTrendyolContext(admin, businessId);
  if (!ctx) return { error: "Conexiunea Trendyol nu este disponibilă. Reconectează contul." };
  return fn(admin, ctx);
}

export async function syncTrendyolProduct(businessId: string, productId: string): Promise<{ success: true } | { error: string }> {
  // `manual`: apasarea comerciantului trece si peste garda listarilor adoptate.
  const res = await withContext(SCHIMBA_LISTARI, businessId, (admin, ctx) => syncProductNow(admin, ctx, productId, true));
  if ("error" in res) {
    logError({ action: "trendyol.sync", message: res.error, details: { businessId, productId }, businessId });
    return { error: res.error };
  }
  revalidatePath(FEATURE_PATH);
  revalidatePath("/dashboard/products");
  return { success: true };
}

/**
 * Împinge acum stocul și prețul din Edinio către Trendyol, pentru un produs.
 *
 * Există pentru listările ADOPTATE — cele legate de produse pe care comerciantul
 * le avea deja în contul lui Trendyol, listate pe altă cale. Acolo nu
 * suprascriem nimic din oficiu, fiindcă valorile de acolo sunt ale lui; dar
 * trebuie să poată cere el însuși, când vrea, ca Edinio să preia.
 */
export async function pushTrendyolInventory(
  businessId: string, productId: string,
): Promise<{ success: true; trimis: boolean } | { error: string }> {
  const res = await withContext(SCHIMBA_LISTARI, businessId, (admin, ctx) =>
    pushInventoryNow(admin, ctx, productId, false, true));
  if ("error" in res) {
    logError({ action: "trendyol.inventory", message: res.error, details: { businessId, productId }, businessId });
    return { error: res.error };
  }
  revalidatePath(FEATURE_PATH);
  // `skipped` = listarea nu e (inca) pe Trendyol, deci n-avea ce impinge.
  return { success: true, trimis: res.ok && res.action === "submitted" };
}

/**
 * „Publică pe Trendyol" din pagina produsului.
 *
 * Butonul echivalent pentru OLX publică dintr-un click, așa că și acesta trebuie
 * să funcționeze fără o trecere prealabilă prin ecranul de listare: dacă produsul
 * n-are încă o configurare Trendyol, i-o construim din maparea categoriei
 * (categorie + brand) și din variantele produsului, apoi trimitem.
 *
 * Când lipsește ceva ce nu putem deduce, spunem exact ce și de unde se rezolvă —
 * o eroare de tipul „produsul nu are configurare" ar fi o fundătură.
 */
export async function publishTrendyolProduct(
  businessId: string, productId: string,
): Promise<{ success: true; creatAcum: boolean } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);
  const gata = trendyolReadinessError(config);
  if (gata) return { error: gata };

  const { data: product } = await g.supabase
    .from("products").select("id, name, category, price, sku, page_sections, is_active, track_inventory, stock_quantity")
    .eq("id", productId).eq("business_id", businessId).maybeSingle();
  if (!product) return { error: "Produs negăsit." };
  if ((product as { is_active?: boolean }).is_active === false) {
    return { error: "Produsul este inactiv. Activează-l înainte să îl publici pe Trendyol." };
  }

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("trendyol_listings").select("id").eq("business_id", businessId).eq("product_id", productId).maybeSingle();

  let creatAcum = false;
  if (!existing) {
    const entry = product.category ? config.category_map?.[product.category] : undefined;
    if (!entry?.category_id) {
      return {
        error: product.category
          ? `Categoria „${product.category}" nu este mapată la Trendyol. Mapeaz-o în Integrări > Trendyol (poți folosi maparea automată).`
          : "Produsul nu are categorie. Alege una și mapeaz-o la Trendyol.",
      };
    }
    const brandId = entry.brand_id ?? config.brand_id;
    if (!brandId) {
      return { error: "Alege brandul Trendyol pentru această categorie, în Integrări > Trendyol." };
    }

    const slots = deriveVariantSlots(product as unknown as MappableProduct);
    for (const s of slots) {
      const problema = verificaBarcode(s.barcode.trim());
      if (problema) return { error: problema };
    }

    const now = new Date().toISOString();
    const { data: up, error: upErr } = await admin.from("trendyol_listings").upsert(
      {
        business_id: businessId, product_id: productId, product_main_id: productId,
        brand_id: brandId, category_id: entry.category_id,
        attributes: ((entry.attributes ?? []) as unknown) as never,
        dimensional_weight: null, cargo_company_id: null, updated_at: now,
      } as never,
      { onConflict: "business_id,product_main_id" },
    ).select("id").single();
    if (upErr || !up) return { error: "Eroare la pregătirea listării." };
    const listingId = (up as { id: string }).id;

    const rows = slots.map((s) => ({
      listing_id: listingId, business_id: businessId, product_id: productId,
      barcode: s.barcode.trim(), stock_code: null, attributes: [] as unknown as never,
      // Titlul combinatiei, fara de care o vanzare de pe Trendyol nu stie ce
      // marime sa scada si dispare din stoc la prima editare de variante.
      // `ensureListingFromMapping` il scria deja; calea asta nu.
      variant_title: s.variantTitle,
      quantity: null, list_price: null, sale_price: null, vat_rate: null, enabled: true,
    }));
    // Acelasi barcode nu poate sta la doua produse: Trendyol l-ar suprascrie pe primul.
    const { data: clash } = await admin.from("trendyol_variants")
      .select("barcode, listing_id").eq("business_id", businessId).in("barcode", rows.map((r) => r.barcode));
    const conflict = (clash ?? []).find((c) => (c as { listing_id: string }).listing_id !== listingId);
    if (conflict) {
      return { error: `Barcode-ul „${(conflict as { barcode: string }).barcode}" este deja folosit de alt produs. Schimbă SKU-ul sau completează manual listarea.` };
    }
    await admin.from("trendyol_variants").delete().eq("listing_id", listingId);
    if (rows.length > 0) await admin.from("trendyol_variants").insert(rows as never);
    creatAcum = true;
  }

  const ctx = await loadTrendyolContext(admin, businessId);
  if (!ctx) return { error: "Conexiunea Trendyol nu este disponibilă. Reconectează contul." };
  const res = await syncProductNow(admin, ctx, productId);
  if (!res.ok) {
    logError({ action: "trendyol.publish", message: res.error, details: { businessId, productId }, businessId });
    return { error: res.error };
  }
  revalidatePath(FEATURE_PATH);
  revalidatePath("/dashboard/products");
  return { success: true, creatAcum };
}

export async function removeTrendyolListing(businessId: string, productId: string): Promise<{ success: true } | { error: string }> {
  const res = await withContext(SCHIMBA_LISTARI, businessId, (admin, ctx) => removeProductNow(admin, ctx, productId));
  if ("error" in res) return { error: res.error };
  revalidatePath(FEATURE_PATH);
  revalidatePath("/dashboard/products");
  return { success: true };
}

// ── Listings table ────────────────────────────────────────────────────────────────
export interface TrendyolListingRow {
  product_id: string | null;
  product_main_id: string;
  name: string;
  status: string;
  error: string | null;
  lastSyncedAt: string | null;
}

// ── Lista de produse (căutare + filtre + paginare) ──────────────────────────────
// Un magazin cu mii de produse nu poate fi servit ca listă întreagă: pagina ar
// cădea, iar comerciantul tot n-ar găsi produsul căutat. Totul se face pe server;
// numărătorile sunt exacte, iar când o parcurgere atinge plafonul o spunem în loc
// să lăsăm impresia că atât există.

const TRENDYOL_PAGE_SIZE = 25;
// Cate produse trimitem intr-o apasare. Clientul imparte selectia in transe si
// arata progresul: o singura actiune cu mii de produse ar depasi timpul functiei.
const MAX_TRANSA = 100;
// Plafonul pentru „selecteaza toate cele N".
const MAX_SELECTIE = 2000;
/** Plafon de parcurgere pentru filtrul „nelistate" (fara echivalent SQL direct). */
const MAX_PARCURGERE = 5000;

export type TrendyolProductStatusFilter =
  | "toate" | "listate" | "nelistate" | "eroare" | "in_asteptare" | "aprobate";

export interface TrendyolProductFilters {
  q?: string;
  category?: string;
  status?: TrendyolProductStatusFilter;
  page?: number;
}

export interface TrendyolProductRow {
  id: string;
  name: string;
  category: string | null;
  is_active: boolean;
  status: string | null;
  error: string | null;
  lastSyncedAt: string | null;
  /**
   * Listare ADOPTATA: produsul exista deja in contul Trendyol al comerciantului,
   * listat pe alta cale. Edinio l-a legat, dar NU-i suprascrie stocul si pretul.
   */
  adoptata: boolean;
  /**
   * Necazuri pe care le stim, dar care NU sunt `error`.
   *
   * ═══ ⚠ SE SCRIAU SI NU LE CITEA NIMENI (24.08.2026) ═══
   *
   * `trendyol_listings.issues` era scris de doua cai — esecul unei actualizari si, de
   * azi, epuizarea reluarilor de stoc — si nu ajungea in niciun rand de ecran. Masurat:
   * 23 de listari cu `status: 'approved'` si `error: null` care nu mai primeau nici pret,
   * nici stoc, si aratau perfect sanatoase.
   *
   * ⚠ De ce nu se scrie in `error`: acolo umbla reconcilierile, care il pun pe `null`
   * cand produsul apare aprobat — in ACEEASI trecere de cron. Mesajul ar fi disparut
   * inainte sa-l vada cineva.
   */
  probleme: string[];
}

export interface TrendyolProductPage {
  items: TrendyolProductRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Am atins plafonul de parcurgere: `total` e un minim, nu totalul real. */
  truncat: boolean;
}

const STATUSURI_FILTRU: Record<string, string[]> = {
  eroare: ["error", "rejected"],
  in_asteptare: ["pending", "created", "draft"],
  aprobate: ["approved", "active"],
};

interface ProdusBrut { id: string; name: string; category: string | null; is_active: boolean }

export async function getTrendyolProductPage(
  businessId: string, filters: TrendyolProductFilters = {},
): Promise<TrendyolProductPage | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return g;
  const { supabase } = g;

  const q = (filters.q ?? "").trim();
  const categorie = (filters.category ?? "").trim();
  const status: TrendyolProductStatusFilter = filters.status ?? "toate";
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const pageSize = TRENDYOL_PAGE_SIZE;

  // Listarile sunt doar cate produse a configurat comerciantul, deci se pot tine
  // in memorie fara grija; produsele nu.
  const listari = await fetchAllRows<{ product_id: string | null; status: string; error: string | null; last_synced_at: string | null; auto_inventory: boolean | null; issues: unknown }>(
    "trendyol.listings", (from, to) =>
      supabase.from("trendyol_listings").select("product_id, status, error, last_synced_at, auto_inventory, issues")
        .eq("business_id", businessId).order("product_id").range(from, to),
  );
  const dupaProdus = new Map(listari.filter((l) => l.product_id).map((l) => [l.product_id as string, l]));

  // `%`, `_` si `\` sunt metacaractere de LIKE: cine cauta „50%" ar primi altfel
  // tot catalogul.
  const tipar = q ? `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%` : null;

  const randuri = (produse: ProdusBrut[]): TrendyolProductRow[] =>
    produse.map((p) => {
      const l = dupaProdus.get(p.id);
      return {
        id: p.id, name: p.name, category: p.category, is_active: p.is_active,
        status: l?.status ?? null, error: l?.error ?? null, lastSyncedAt: l?.last_synced_at ?? null,
        adoptata: l?.auto_inventory === false,
        /* ⚠ Forma lui `issues` vine din jsonb, deci poate fi orice. Se citeste aparat: un
           obiect stalcit ar fi ajuns pe rand ca „[object Object]". */
        probleme: (Array.isArray(l?.issues) ? (l.issues as unknown[]) : [])
          .map((x) => (x && typeof x === "object" ? String((x as { mesaj?: unknown }).mesaj ?? "") : String(x)))
          .filter((t) => t.trim() !== ""),
      };
    });

  // ── Fără filtru de stare: numărătoarea o face baza, exact ──────────────────
  if (status === "toate") {
    /*
     * ═══ ⚠ SE NUMARA INTAI, SI ABIA APOI SE CERE FEREASTRA (22.09.2026) ═══
     *
     * Ceruta direct, `range(de_la, ...)` peste numarul de randuri primeste 416 cu `PGRST103`,
     * iar `postgrest-js` citeste `count` DOAR cand raspunsul e bun: arunca taman numarul pe
     * care serverul tocmai i-l trimisese in `Content-Range`. Ieseau `total: 0` si `items: []`,
     * deci ecranul scria „Nu ai produse de listat încă" cu baza perfect sanatoasa, iar bara de
     * paginare disparea odata cu el, adica omul ramanea acolo fara drum inapoi.
     *
     * ⚠ DE AZI SE POATE NIMERI MAI USOR: bara are numere, deci se sare dintr-un gest pe ultima
     * pagina. Daca intre incarcare si apasare catalogul s-a micsorat (un import, alta fila),
     * pagina ceruta nu mai exista. `fereastraPaginii` o stramteaza la ultima care exista.
     *
     * ⚠ ACELEASI FILTRE IN AMANDOUA INTEROGARILE. Scrise o data si copiate, se despart la prima
     * indreptare care le atinge pe rand, iar atunci numaratoarea ar fi a altei liste decat
     * randurile aratate, si nimic n-ar parea gresit pe ecran.
     */
    let qNumar = supabase.from("products").select("id", { count: "exact", head: true })
      .eq("business_id", businessId);
    if (tipar) qNumar = qNumar.ilike("name", tipar);
    if (categorie) qNumar = qNumar.eq("category", categorie);
    const { count } = await qNumar;

    const total = count ?? 0;
    const fereastra = fereastraPaginii(page, total, pageSize);

    let qb = supabase.from("products").select("id, name, category, is_active")
      .eq("business_id", businessId);
    if (tipar) qb = qb.ilike("name", tipar);
    if (categorie) qb = qb.eq("category", categorie);
    const { data } = await qb.order("name").order("id").range(fereastra.deLa, fereastra.panaLa);

    return {
      items: randuri((data ?? []) as ProdusBrut[]),
      total, page: fereastra.pagina, pageSize, totalPages: fereastra.pagini, truncat: false,
    };
  }

  // ── Stări care presupun o listare: pornim de la listări, nu de la produse ──
  if (status !== "nelistate") {
    const permise = STATUSURI_FILTRU[status];
    const ids = listari
      .filter((l) => l.product_id && (status === "listate" || permise?.includes(l.status)))
      .map((l) => l.product_id as string);
    if (ids.length === 0) return { items: [], total: 0, page, pageSize, totalPages: 1, truncat: false };

    // Pe bucati: id-urile intra in URL-ul cererii, iar o mie de uuid-uri deodata
    // ar depasi lungimea acceptata si ar da 414.
    const gasite: ProdusBrut[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      let qb = supabase.from("products").select("id, name, category, is_active")
        .eq("business_id", businessId).in("id", ids.slice(i, i + 200));
      if (tipar) qb = qb.ilike("name", tipar);
      if (categorie) qb = qb.eq("category", categorie);
      const { data } = await qb.order("name").order("id");
      gasite.push(...((data ?? []) as ProdusBrut[]));
    }
    gasite.sort((a, b) => a.name.localeCompare(b.name, "ro"));
    /* ⚠ Aceeasi stramtorare ca mai sus, si din acelasi motiv: o pagina care nu mai exista se
       intoarce ca ultima care exista, nu ca o lista goala peste o bara care arata 40 de pagini. */
    const fereastra = fereastraPaginii(page, gasite.length, pageSize);
    return {
      items: randuri(gasite.slice(fereastra.deLa, fereastra.deLa + pageSize)),
      total: gasite.length, page: fereastra.pagina, pageSize,
      totalPages: fereastra.pagini, truncat: false,
    };
  }

  // ── „Nelistate": diferenta dintre produse si listări ───────────────────────
  const nelistate: ProdusBrut[] = [];
  let truncat = false;
  for (let from = 0; from < MAX_PARCURGERE; from += 1000) {
    let qb = supabase.from("products").select("id, name, category, is_active")
      .eq("business_id", businessId);
    if (tipar) qb = qb.ilike("name", tipar);
    if (categorie) qb = qb.eq("category", categorie);
    const { data } = await qb.order("name").order("id").range(from, from + 999);
    const lot = (data ?? []) as ProdusBrut[];
    nelistate.push(...lot.filter((p) => !dupaProdus.has(p.id)));
    if (lot.length < 1000) break;
    if (from + 1000 >= MAX_PARCURGERE) truncat = true;
  }
  /* ⚠ Si aici: pagina ceruta se stramteaza la ultima care exista. */
  const fereastra = fereastraPaginii(page, nelistate.length, pageSize);
  return {
    items: randuri(nelistate.slice(fereastra.deLa, fereastra.deLa + pageSize)),
    total: nelistate.length, page: fereastra.pagina, pageSize,
    totalPages: fereastra.pagini, truncat,
  };
}

/**
 * Toate id-urile care se potrivesc filtrelor, pentru „selectează tot".
 *
 * Separată de pagină fiindcă selecția „toate cele N" nu are voie să depindă de ce
 * s-a întâmplat să fie afișat. Plafonată: peste atât, comerciantul le ia în tranșe.
 */
export async function getTrendyolProductIds(
  businessId: string, filters: TrendyolProductFilters = {},
): Promise<{ ids: string[]; truncat: boolean } | { error: string }> {
  const strans: string[] = [];
  let truncat = false;
  for (let page = 1; page <= Math.ceil(MAX_SELECTIE / TRENDYOL_PAGE_SIZE); page++) {
    const res = await getTrendyolProductPage(businessId, { ...filters, page });
    if ("error" in res) return res;
    strans.push(...res.items.map((i) => i.id));
    if (page >= res.totalPages) break;
    if (strans.length >= MAX_SELECTIE) { truncat = true; break; }
  }
  return { ids: strans.slice(0, MAX_SELECTIE), truncat };
}

/**
 * Trimite mai multe produse deodată pe Trendyol.
 *
 * Articolele întregii tranșe pleacă într-o singură cerere de creare (serviciul lor
 * acceptă până la 1000), nu una pe produs. Produsele care nu se pot construi —
 * categorie nemapată, fără brand, barcode invalid — sunt raportate individual, ca
 * să nu pice toată tranșa din cauza unuia.
 */
export async function bulkPublishTrendyol(
  businessId: string, productIds: string[],
): Promise<{ submitted: number; failed: number; errors: { product: string; message: string }[] } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);
  const gata = trendyolReadinessError(config);
  if (gata) return { error: gata };

  const ids = [...new Set((productIds ?? []).filter(Boolean))].slice(0, MAX_TRANSA);
  if (ids.length === 0) return { error: "Niciun produs selectat." };

  const admin = createAdminClient();
  const ctx = await loadTrendyolContext(admin, businessId);
  if (!ctx) return { error: "Conexiunea Trendyol nu este disponibilă. Reconectează contul." };

  const res = await syncProductsBulk(admin, ctx, ids);

  /*
   * MOTIVELE se scriu in log, nu doar numerele.
   *
   * Pana acum se inregistra `submitted=0 failed=25` si atat. Cele mai multe
   * produse pica INAINTE de trimitere (categorie nemapata, fara brand, barcode
   * invalid), deci nu apuca sa aiba nici macar un rand in `trendyol_listings` —
   * adica motivul exista doar in raspunsul catre interfata si dispare in clipa in
   * care comerciantul inchide pagina. Verificat pe productie: 52 de esecuri in
   * trei rulari, din care DOUA au lasat vreo urma.
   *
   * Se grupeaza dupa mesaj, nu se scriu toate: douazeci si cinci de produse pica
   * de obicei din acelasi motiv, iar o lista de douazeci si cinci de randuri
   * identice ascunde tocmai asta. Se pastreaza si un exemplu de produs pentru
   * fiecare motiv, ca sa se poata deschide unul si vedea.
   *
   * `warning` cand a picat ceva, `info` cand a mers tot: un esec tacut la
   * severitatea `info` nu se vede in /admin/logs printre rularile reusite.
   */
  const peMotiv = new Map<string, { nr: number; exemplu: string }>();
  for (const e of res.errors) {
    const cheie = e.message.slice(0, 200);
    const intrare = peMotiv.get(cheie);
    if (intrare) intrare.nr++;
    else peMotiv.set(cheie, { nr: 1, exemplu: e.product });
  }
  logError({
    action: "trendyol.bulkPublish",
    message: `submitted=${res.submitted} failed=${res.failed}`,
    details: {
      businessId,
      cerute: ids.length,
      motive: [...peMotiv.entries()]
        .sort((a, b) => b[1].nr - a[1].nr)
        .slice(0, 10)
        .map(([mesaj, v]) => ({ mesaj, produse: v.nr, exemplu: v.exemplu })),
    },
    businessId, userId: g.userId,
    severity: res.failed > 0 ? "warning" : "info",
  });
  revalidatePath(FEATURE_PATH);
  revalidatePath("/dashboard/products");
  return { submitted: res.submitted, failed: res.failed, errors: res.errors.slice(0, 20) };
}

export async function getTrendyolListings(businessId: string): Promise<TrendyolListingRow[]> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return [];
  const { data } = await g.supabase
    .from("trendyol_listings")
    .select("product_id, product_main_id, status, error, last_synced_at, products(name)")
    .eq("business_id", businessId)
    .order("updated_at", { ascending: false })
    .limit(200);

  return (data ?? []).map((r) => {
    const prod = r.products as { name?: string } | { name?: string }[] | null;
    const name = Array.isArray(prod) ? prod[0]?.name : prod?.name;
    return {
      product_id: r.product_id,
      product_main_id: r.product_main_id,
      name: name ?? "Produs",
      status: r.status,
      error: r.error,
      lastSyncedAt: r.last_synced_at,
    };
  });
}

// ── Fulfillment (Trendyol cargo) ────────────────────────────────────────────────
// Trendyol ships with its own contracted cargo; the seller only advances the
// package Picking -> Invoiced (no AWB to create). Read + the two transitions.
export async function getTrendyolOrderFulfillment(
  businessId: string, orderId: string,
): Promise<TrendyolFulfillmentState | null | { error: string }> {
  return withContext(VEDE_COMENZI_DIN_AFARA, businessId, (admin, ctx) => getFulfillmentState(admin, ctx, orderId));
}

export async function markTrendyolPicking(
  businessId: string, orderId: string,
): Promise<{ success: true; status: string; avertisment?: string } | { error: string }> {
  const res = await withContext("comenzi.editeaza", businessId, (admin, ctx) => setPackageStatus(admin, ctx, orderId, "Picking"));
  if ("error" in res) return { error: res.error };
  revalidatePath("/dashboard/orders");
  // `avertisment` = s-a facut la Trendyol, dar comanda locala n-a preluat starea.
  // Se DUCE pana la om: altfel panoul spune „reusit" peste o divergenta reala.
  return { success: true, status: res.status, avertisment: res.avertisment };
}

export async function markTrendyolInvoiced(
  businessId: string, orderId: string, invoiceNumber?: string,
): Promise<{ success: true; status: string; avertisment?: string } | { error: string }> {
  const res = await withContext("comenzi.facturi", businessId, (admin, ctx) => setPackageStatus(admin, ctx, orderId, "Invoiced", invoiceNumber?.trim() || undefined));
  if ("error" in res) return { error: res.error };
  revalidatePath("/dashboard/orders");
  return { success: true, status: res.status, avertisment: res.avertisment };
}

/**
 * „Nu pot furniza comanda asta": anulare adevarata, la ei si la noi.
 *
 * ═══ ⚠ ASTA INLOCUIESTE „ANULAT" DIN SELECTORUL GENERIC ═══
 *
 * Selectorul generic schimba starea doar la noi. Comanda ramanea activa la Trendyol si pleca
 * la client, iar recitirea revendica marfa inapoi in stoc. De azi comenzile Trendyol sunt in
 * `MARKETPLACE_CU_CICLU_PROPRIU`, deci selectorul nu le mai atinge — si asta e iesirea.
 *
 * ⚠ MOTIVUL E OBLIGATORIU LA EI, si e si drept: o anulare fara motiv le ramane in socoteala
 * vanzatorului fara sa se stie de ce.
 */
export async function anuleazaComandaTrendyol(
  businessId: string, orderId: string, reasonId: number,
  /* ⚠ Lipsa inseamna „tot pachetul", ca pana acum. Cu linii, se anuleaza doar ele, iar restul
     comenzii pleaca mai departe la client. */
  liniiAlese?: { lineId: number; quantity: number }[],
): Promise<{ success: true; status: string; avertisment?: string } | { error: string }> {
  const res = await withContext("comenzi.anuleaza", businessId, (admin, ctx) => nuPotFurniza(admin, ctx, orderId, reasonId, liniiAlese));
  if ("error" in res) return { error: res.error };
  revalidatePath("/dashboard/orders");
  return { success: true, status: res.status, avertisment: res.avertisment };
}

/**
 * Trimite catre Trendyol AWB-ul facut cu curierul propriu.
 *
 * Necesar pentru curierii pe care ii plateste vanzatorul (DPD, DHL, GLS,
 * PACKETA): fara numar, coletul ramane blocat in „Picking" la Trendyol, oricat
 * de repede l-ar preda comerciantul.
 */
export async function sendTrendyolTracking(
  businessId: string, orderId: string,
  input: { trackingNumber: string; providerCode: string; returnTrackingNumber?: string },
): Promise<{ success: true; avertisment?: string } | { error: string }> {
  const res = await withContext("comenzi.awb", businessId, (admin, ctx) => sendTrackingNumber(admin, ctx, orderId, input));
  if ("error" in res) return { error: res.error };
  revalidatePath("/dashboard/orders");
  return { success: true, avertisment: res.avertisment };
}
