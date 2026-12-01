"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
import { fereastraPaginii } from "@/lib/paginare";
import { buildAuthUrl, signState, googleMerchantConfigured, obtineTokenul, type EroareToken } from "@/lib/google-merchant/oauth";
import { listAccounts, registerGcp, listDataSources, createApiDataSource, deleteNotificationSubscription, listAccountIssues, listPrograms, enableProgram } from "@/lib/google-merchant/client";
import type { ProblemaStocata } from "@/lib/google-merchant/probleme";
import { GMC_PE_PAGINA } from "@/lib/google-merchant/types";
import { asiguraAbonarea } from "@/lib/google-merchant/abonare";
import { asiguraTarileSursei } from "@/lib/google-merchant/tari-sursa";
import {
  DEFAULT_FEED_LABEL, DEFAULT_CONTENT_LANGUAGE, DEFAULT_COUNTRY, type GoogleMerchantConfig,
} from "@/lib/google-merchant/types";
import { logError } from "@/lib/error-logger";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, SCHIMBA_LISTARI, VEDE_LISTARI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("Google Merchant");

type ServerClient = Awaited<ReturnType<typeof createClient>>;

interface OwnBiz {
  id: string; slug: string; custom_domain: string | null; store_name: string | null; business_name: string;
}

async function ownedBusiness(cerinta: Cerinta, supabase: ServerClient, businessId: string, userId: string): Promise<OwnBiz | null> {
  const { data } = await magazinulMeu(supabase, userId, businessId, cerinta, "id, slug, custom_domain, store_name, business_name");
  return (data as OwnBiz) ?? null;
}

/*
 * Citirea se face cu SERVICE ROLE, nu cu clientul utilizatorului.
 *
 * `privat.decripteaza_config` iese pe prima linie pentru `anon`/`authenticated`,
 * deci pe clientul utilizatorului vederea intoarce `refresh_token` ca sirul
 * `enc.v1.…`. Trimis asa la Google, produce `invalid_grant` si mesajul
 * „Sesiunea Google a expirat." la listarea conturilor, la selectia contului, la
 * problemele de cont si la deconectare (unde abonamentul de notificari ramanea
 * viu pe contul comerciantului). Callback-ul OAuth, webhook-ul si cronul
 * `gmc-sync` citesc deja cu service role.
 *
 * Service role ocoleste RLS, deci proprietatea magazinului TREBUIE dovedita
 * separat. Toti apelantii cheama `ownedBusiness()` inainte.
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
async function loadConfig(businessId: string): Promise<GoogleMerchantConfig> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("google_merchant_config").eq("business_id", businessId).maybeSingle();
  if (error) {
    throw new Error(`Configurarea nu s-a putut citi: ${error.message}`);
  }
  return ((data?.google_merchant_config as GoogleMerchantConfig) ?? {}) || {};
}

/**
 * Ce i se spune comerciantului cand tokenul Google nu vine.
 *
 * ⚠ Forma de dinainte spunea „Sesiunea Google a expirat. Reconecteaza-te.” la ORICE cadere, si la o pana
 * de o clipa a serverului Google. Omul se reconecta degeaba, iar cand chiar lipsea dreptul Shopping,
 * reconectarea fara bifa lui nu rezolva nimic. Vezi `obtineTokenul`.
 */
function mesajToken(e: EroareToken): string {
  if (e === "revocat") return "Accesul la contul Google a fost retras sau a expirat. Reconecteaza contul Google.";
  if (e === "fara-drept") return "Conexiunea Google nu include permisiunea pentru Google Shopping. Reconecteaza contul Google si lasa BIFATA permisiunea de gestionare a produselor Shopping.";
  return "Google nu a raspuns acum. Incearca din nou peste cateva minute.";
}

async function saveConfig(supabase: ServerClient, businessId: string, config: GoogleMerchantConfig): Promise<boolean> {
  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();
  if (existing) {
    const { error } = await supabase.from("store_settings")
      .update({ google_merchant_config: config as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId);
    return !error;
  }
  const { error } = await supabase.from("store_settings")
    .insert({ business_id: businessId, google_merchant_config: config as never });
  return !error;
}

/**
 * ⚠ Statusul scris de NOI cand o oferta e retrasa fiindca `products.price` nu e suma platita
 * pe pagina. Nu vine de la Google, deci nu e nici „active", nici „pending", nici „disapproved".
 *
 * Sirul asta e scris in `src/app/api/cron/gmc-sync/route.ts` (`STARE_EXCLUS`) si citit in
 * `GoogleMerchantClient` (`StatusBadge`). Nu se importa dintr-un loc in altul fiindca ruta de
 * cron trage dupa ea `next/server` si tot cronul in pachetul actiunii; costul e ca sirul se
 * schimba in TREI locuri deodata sau in niciunul.
 */
const STARE_EXCLUS = "exclus";

/**
 * Statusul scris de NOI cand Google nu mai are o oferta pe care i-am trimis-o: a expirat (30 de zile
 * de la ultima trimitere) sau a fost scoasa din Merchant Center. Acelasi sir ca `STARE_EXPIRAT` din
 * cronul `gmc-sync`, citit si de `StatusBadge`; aceeasi regula a celor trei locuri ca mai sus.
 */
const STARE_EXPIRAT = "expirat";

/**
 * Dupa cate zile fara trimitere avertizeaza panoul. Google scoate produsul la 30; cu sincronizarea
 * automata pornita, cronul il retrimite oricum de la 7. Pragul conteaza deci doar cand ea e stinsa.
 */
const ZILE_PANA_LA_AVERTISMENT = 23;

// ── Status (for the dashboard) ──────────────────────────────────────────────────
export interface MerchantStatus {
  configured: boolean;
  hasDomain: boolean;
  connected: boolean;
  needsAccount: boolean;       // OAuth done but no account picked yet
  accountId?: string;
  accountName?: string;
  email?: string;
  feedLabel: string;
  contentLanguage: string;
  country: string;
  autoSync: boolean;
  brandDefault?: string;
  conditionDefault: string;
  lastSyncAt?: string;
  categoryMap: Record<string, string>;
  /**
   * `expirat`: ofertele pe care Google nu le mai are. `laExpirare`: ofertele netrimise de peste
   * `ZILE_PANA_LA_AVERTISMENT` zile, pe care Google le scoate curand daca nu pleaca din nou.
   */
  counts: { total: number; synced: number; active: number; pending: number; disapproved: number; queued: number; expirat: number; laExpirare: number; faraDestinatie: number };
  /**
   * Notificarile de stare in timp real. Fara ele, statusurile se reverifica din 30 in 30 de minute, deci
   * nu e o pana, doar o intarziere; panoul o spune ca atare.
   */
  abonare: { activa: boolean; eroare?: string };
}

export async function getMerchantStatus(businessId: string): Promise<MerchantStatus | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const biz = await ownedBusiness("integrari.vede", supabase, businessId, user.id);
  if (!biz) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);

  // Numaratori exclusiv prin count/head (exacte la orice volum) — fetch-ul de
  // randuri pentru numarat se trunchia silentios la 1000 (cap PostgREST).
  /*
   * ⚠ „PRODUSE ACTIVE" NUMARA CE E CHIAR LA VANZARE, nu cate randuri sunt in tabel.
   *
   * Randul retras de noi (`exclus`) si randul ramas in eroare exista in `gmc_products`, dar
   * niciunul n-are oferta la Google. Numarate laolalta cu restul, casuta arata un numar mai
   * mare decat adevarul — si tocmai din casuta aia isi face comerciantul parerea daca
   * integrarea merge; un fototapet retras il facea sa creada ca inca se vinde.
   *
   * ⚠ Celelalte numaratori NU au patania asta, si s-au citit ca sa se stie, nu s-a presupus:
   * `active`/`pending`/`disapproved` filtreaza fiecare pe cate un status anume (deci `exclus`
   * si `error` cad singure), `queued` numara in alt tabel (coada), iar `total` numara produsele
   * active din catalog, care habar n-au de Google.
   */
  /* ⚠ Si randul EXPIRAT iese din „Produse active": n-are oferta la Google, exact ca `exclus`. */
  const pragAvertisment = new Date(Date.now() - ZILE_PANA_LA_AVERTISMENT * 86_400_000).toISOString();
  /*
   * ═══ ⚠⚠ „IN ASTEPTARE” CARE NU ASTEAPTA NIMIC (masurat 17.09.2026) ═══
   *
   * 276 de produse din 6 magazine stateau „In asteptare” de pana la 7 zile. Google le verificase (aveau
   * `last_status_at`), dar le intorsese cu ZERO destinatii si zero probleme: n-aveau nicio tara in care sa
   * apara. Cauza gasita atunci: sursa de date fara `countries` (reparata de cron, vezi `tari-sursa.ts`);
   * programele erau pornite. Un program oprit da acelasi simptom, deci panoul le numara separat si arata
   * si programele.
   */
  const [{ count: total }, { count: synced }, { count: activeCnt }, { count: pendingCnt }, { count: disapprovedCnt }, { count: queued }, { count: expiratCnt }, { count: laExpirareCnt }, { count: faraDestinatieCnt }] = await Promise.all([
    // Produsele demo (etapa 18.1) nu pleaca la Google, deci nu se numara printre cele de trimis.
    supabase.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId)
      .not("status", "in", `(${STARE_EXCLUS},error,${STARE_EXPIRAT})`),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "active"),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "pending"),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "disapproved"),
    supabase.from("gmc_sync_queue").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", STARE_EXPIRAT),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId)
      .lt("last_synced_at", pragAvertisment)
      .or(`status.is.null,status.not.in.(${STARE_EXCLUS},error,${STARE_EXPIRAT})`),
    supabase.from("gmc_products").select("id", { count: "exact", head: true }).eq("business_id", businessId)
      .eq("status", "pending").not("last_status_at", "is", null).eq("destinations", "[]"),
  ]);
  const counts = {
    total: total ?? 0,
    synced: synced ?? 0,
    active: activeCnt ?? 0,
    pending: pendingCnt ?? 0,
    disapproved: disapprovedCnt ?? 0,
    queued: queued ?? 0,
    expirat: expiratCnt ?? 0,
    laExpirare: laExpirareCnt ?? 0,
    faraDestinatie: faraDestinatieCnt ?? 0,
  };

  return {
    configured: googleMerchantConfigured(),
    hasDomain: !!biz.custom_domain,
    connected: !!config.connected && !!config.account_id,
    needsAccount: !!config.refresh_token && !config.account_id,
    accountId: config.account_id,
    accountName: config.account_name,
    email: config.connected_email,
    feedLabel: config.feed_label || DEFAULT_FEED_LABEL,
    contentLanguage: config.content_language || DEFAULT_CONTENT_LANGUAGE,
    country: config.country || DEFAULT_COUNTRY,
    autoSync: config.auto_sync !== false,
    brandDefault: config.brand_default,
    conditionDefault: config.condition_default || "new",
    lastSyncAt: config.last_sync_at,
    categoryMap: config.category_map ?? {},
    counts,
    abonare: { activa: !!config.notification_subscription_name, eroare: config.abonare_eroare },
  };
}

// ── Category mapping (Edinio category -> Google product category) ────────────────
export async function setCategoryMap(
  businessId: string, map: Record<string, string>,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  /* Maparea sta in configurarea integrarii, in aceeasi coloana cu cheile ei: o schimba cine administreaza integrarile. */
  if (!(await ownedBusiness("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) if (k && v) clean[k] = v;
  const ok = await saveConfig(supabase, businessId, { ...config, category_map: clean });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/features/google-merchant");
  return { success: true };
}

// ── OAuth start ──────────────────────────────────────────────────────────────────
export async function startGoogleMerchantOAuth(businessId: string): Promise<{ url: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const biz = await ownedBusiness("integrari.administreaza", supabase, businessId, user.id);
  if (!biz) return { error: "Magazin negasit" };
  if (!googleMerchantConfigured()) return { error: "Integrarea Google nu este configurata pe server." };
  return { url: buildAuthUrl(signState(businessId)) };
}

// ── Account discovery + selection ────────────────────────────────────────────────
export async function listMerchantAccounts(businessId: string): Promise<{ accounts: { id: string; name: string }[] } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness(citire("integrari.administreaza"), supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (!config.refresh_token) return { error: "Conecteaza-te mai intai cu Google." };
  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) return { error: mesajToken(t.eroare) };
  const token = t.token;

  const res = await listAccounts(token);
  if ("error" in res) {
    logError({ action: "gmc.listAccounts", message: res.error, details: { businessId }, userId: user.id });
    // Token lacks the Shopping (`content`) scope — the stored connection was
    // granted without it. Point to the reconnect button rather than the raw error.
    if (/insufficient.*scope|scope.*insufficient|insufficient_scope|ACCESS_TOKEN_SCOPE/i.test(res.error)) {
      return { error: "Conexiunea Google nu include permisiunea pentru Google Shopping. Apasa \"Reconecteaza contul Google\" mai jos si lasa BIFATA permisiunea de gestionare a produselor Shopping." };
    }
    // v1 requires developer registration even for listing; if it was removed
    // (e.g. app deleted from Merchant Center), the manual-ID path below the
    // list re-registers automatically via selectMerchantAccount -> registerGcp.
    if (/not registered/i.test(res.error)) {
      return { error: "Aplicatia Edinio nu mai este inregistrata pe contul tau Merchant Center. Introdu manual ID-ul contului (il gasesti in Merchant Center, coltul din dreapta-sus) si apasa Conecteaza - inregistrarea se reface automat." };
    }
    return { error: res.error };
  }
  const accounts = (res.data.accounts ?? []).map((a) => ({
    id: (a.accountId ?? a.name?.split("/").pop() ?? "").toString(),
    name: a.accountName ?? a.name ?? "",
  })).filter((a) => a.id);
  return { accounts };
}

export async function selectMerchantAccount(
  businessId: string, accountId: string, accountName?: string,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (!config.refresh_token) return { error: "Conecteaza-te mai intai cu Google." };
  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) return { error: mesajToken(t.eroare) };
  const token = t.token;

  const feedLabel = config.feed_label || DEFAULT_FEED_LABEL;
  const lang = config.content_language || DEFAULT_CONTENT_LANGUAGE;

  // v1 prerequisite: register our GCP project against this account before any
  // write op. Re-registering an already-registered project returns an
  // ALREADY_EXISTS-style error we treat as success; any other failure is real
  // (e.g. the user is not an admin of the Merchant account) and must stop here.
  const reg = await registerGcp(token, accountId, config.connected_email);
  if ("error" in reg && reg.status !== 409 && !/already/i.test(reg.error)) {
    logError({ action: "gmc.registerGcp", message: reg.error, details: { businessId, accountId }, userId: user.id });
    // "Insufficient authentication scopes" is NOT an admin/T&C problem — the Google
    // connection simply lacks the Shopping (`content`) permission. Guide the real fix.
    if (/insufficient.*scope|scope.*insufficient|insufficient_scope|ACCESS_TOKEN_SCOPE/i.test(reg.error)) {
      return { error: "Conexiunea Google nu include permisiunea pentru Google Shopping. Deconecteaza-te si reconecteaza-te, iar pe ecranul Google lasa BIFATA permisiunea de gestionare a produselor pentru Google Shopping (nu o debifa)." };
    }
    if (/unverified homepage/i.test(reg.error)) {
      return { error: "Contul Merchant nu are homepage-ul verificat (cerinta Google pentru integrare). In Merchant Center: Setari -> Informatii despre afacere -> Site web -> verifica si revendica site-ul, apoi reincearca aici." };
    }
    return { error: `Google a refuzat inregistrarea aplicatiei pe contul Merchant: ${reg.error}. Verifica ca esti administrator al contului Merchant Center si ca ai acceptat Termenii si conditiile in Merchant Center.` };
  }

  // Ensure an API data source exists (reuse one named "Edinio" if present).
  /* ⚠ Sursa salvata se refoloseste DOAR daca e a contului ales: la schimbarea contului, numele vechi
     (`accounts/<alt cont>/dataSources/...`) ar fi trimis produsele intr-un cont strain sau n-ar fi mers deloc. */
  let dataSourceName = config.data_source_name?.startsWith(`accounts/${accountId}/`) ? config.data_source_name : undefined;
  const list = await listDataSources(token, accountId);
  if (!("error" in list)) {
    const existing = (list.data.dataSources ?? []).find((d) => (d.displayName ?? "").startsWith("Edinio"));
    if (existing) dataSourceName = existing.name;
  }
  if (!dataSourceName) {
    const created = await createApiDataSource(token, accountId, "Edinio", feedLabel, lang, config.country || DEFAULT_COUNTRY);
    if ("error" in created) {
      logError({ action: "gmc.createDataSource", message: created.error, details: { businessId, accountId }, userId: user.id });
      // Fresh GCP registrations take ~5 minutes to propagate on Google's side.
      if (/not registered/i.test(created.error)) {
        return { error: "Google tocmai a inregistrat aplicatia Edinio pe contul tau Merchant. Propagarea dureaza cateva minute - reincearca in ~5 minute (alege din nou contul)." };
      }
      // Registration exists but the account lacks an active API developer user.
      if (/API_DEVELOPER/i.test(created.error)) {
        return { error: "Contul Merchant are nevoie de un utilizator activ cu rolul \"API developer\". In Merchant Center: Setari -> Persoane si acces -> deschide utilizatorul tau -> bifeaza rolul \"API developer\" -> salveaza (daca utilizatorul e in asteptare, accepta mai intai invitatia de pe email). Apoi reincearca aici." };
      }
      if (/unverified homepage/i.test(created.error)) {
        return { error: "Contul Merchant nu are homepage-ul verificat. In Merchant Center: Setari -> Informatii despre afacere -> Site web -> verifica si revendica site-ul, apoi reincearca aici." };
      }
      return { error: `Nu am putut crea sursa de date Google: ${created.error}` };
    }
    dataSourceName = created.data.name;
  }

  /*
   * Abonarea la notificarile de stare. ⚠ Nu se mai inghite nimic: motivul unei caderi se scrie in configurare
   * si panoul il arata, iar cronul reia incercarea. Vezi `asiguraAbonarea`.
   *
   * ⚠ La schimbarea contului, abonarea contului VECHI se sterge: altfel Google ar tot trimite notificari
   * despre produse care nu mai sunt ale magazinului.
   */
  if (config.account_id && config.account_id !== accountId && config.notification_subscription_name) {
    await deleteNotificationSubscription(token, config.notification_subscription_name);
  }
  const abonare = await asiguraAbonarea(token, accountId);
  const acum = new Date().toISOString();
  /* ⚠ Tara sursei de date, si pentru o sursa refolosita: fara ea produsele n-apar nicaieri. Vezi `tari-sursa.ts`. */
  const tari = await asiguraTarileSursei(token, dataSourceName, config.country || DEFAULT_COUNTRY);
  if (tari.stare === "eroare") {
    logError({ action: "gmc.tariSursa", message: tari.mesaj, details: { businessId, accountId, reason: tari.reason }, userId: user.id, severity: "warning" });
  }
  if (abonare.stare === "eroare") {
    logError({ action: "gmc.abonare", message: abonare.mesaj, details: { businessId, accountId, reason: abonare.reason }, userId: user.id, severity: "warning" });
  }

  const ok = await saveConfig(supabase, businessId, {
    ...config,
    connected: true,
    account_id: accountId,
    account_name: accountName ?? config.account_name,
    data_source_name: dataSourceName,
    notification_subscription_name: abonare.stare === "activa" ? abonare.name : undefined,
    abonare_incercata_la: abonare.stare === "fara-secret" ? undefined : acum,
    abonare_eroare: abonare.stare === "eroare" ? abonare.mesaj.slice(0, 300) : undefined,
    sursa_tari: tari.stare === "eroare" ? config.sursa_tari : tari.tari,
    sursa_tari_inainte: tari.stare === "reparata" ? tari.inainte : config.sursa_tari_inainte,
    sursa_tari_verificate_la: acum,
    sursa_tari_eroare: tari.stare === "eroare" ? tari.mesaj.slice(0, 300) : undefined,
    feed_label: feedLabel,
    content_language: lang,
    country: config.country || DEFAULT_COUNTRY,
    auto_sync: config.auto_sync !== false,
  });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/features/google-merchant");
  return { success: true };
}

export async function disconnectMerchant(businessId: string): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (config.refresh_token && config.notification_subscription_name) {
    const t = await obtineTokenul(config.refresh_token);
    if ("token" in t) await deleteNotificationSubscription(t.token, config.notification_subscription_name);
  }
  await saveConfig(supabase, businessId, {});
  const admin = createAdminClient();
  await admin.from("gmc_products").delete().eq("business_id", businessId);
  await admin.from("gmc_sync_queue").delete().eq("business_id", businessId);
  revalidatePath("/dashboard/features/google-merchant");
  return { success: true };
}

export async function setMerchantSettings(
  businessId: string,
  settings: { feed_label?: string; content_language?: string; country?: string; brand_default?: string; condition_default?: "new" | "refurbished" | "used"; auto_sync?: boolean },
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  const tara = settings.country?.trim() || config.country || DEFAULT_COUNTRY;
  const ok = await saveConfig(supabase, businessId, {
    ...config,
    /* ⚠ Tara noua trebuie sa ajunga si pe sursa de date: golind verificarea, cronul o adauga la urmatoarea rulare. */
    ...(tara !== (config.country || DEFAULT_COUNTRY) ? { sursa_tari_verificate_la: undefined } : {}),
    feed_label: settings.feed_label?.trim() || config.feed_label || DEFAULT_FEED_LABEL,
    content_language: settings.content_language?.trim() || config.content_language || DEFAULT_CONTENT_LANGUAGE,
    country: tara,
    brand_default: settings.brand_default?.trim() || undefined,
    condition_default: settings.condition_default || config.condition_default || "new",
    auto_sync: settings.auto_sync ?? config.auto_sync ?? true,
  });
  if (!ok) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/features/google-merchant");
  return { success: true };
}

// ── Bulk sync (enqueue all active products) ──────────────────────────────────────
export async function queueSyncAll(businessId: string): Promise<{ queued: number } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness(SCHIMBA_LISTARI, supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (!config.connected || !config.account_id) return { error: "Conecteaza mai intai Google Merchant." };

  // Windowed: catalogul intreg intra in coada, nu doar primele 1000 de produse.
  const products = await fetchAllRowsStrict("gmc.queueSyncAll.products", (from, to) =>
    // Fara produsele demo (etapa 18.1): oricum nu pleaca, deci n-au ce cauta in coada.
    supabase.from("products").select("id").eq("business_id", businessId).eq("is_active", true).or(FARA_PRODUSE_DEMO).order("id").range(from, to)
  );
  const rows = products.map((p) => ({ business_id: businessId, product_id: p.id, offer_id: p.id, op: "upsert" }));
  if (rows.length === 0) return { queued: 0 };

  const admin = createAdminClient();
  for (let i = 0; i < rows.length; i += 1000) {
    await admin.from("gmc_sync_queue").upsert(rows.slice(i, i + 1000) as never, { onConflict: "business_id,offer_id,op" });
  }
  revalidatePath("/dashboard/features/google-merchant");
  return { queued: rows.length };
}

// ── Product status list (for the table) ──────────────────────────────────────────
export interface MerchantProductRow {
  product_id: string;
  name: string;
  offer_id: string;
  status: string;
  /* ⚠ Forma bruta de la Google; panoul o strange prin `problemeDeAfisat` (o problema vine o data pe suprafata). */
  issues: ProblemaStocata[];
  last_synced_at: string | null;
  error: string | null;
}

/** Aceleasi coloane pe amandoua filtrele. */
const COLOANE_LISTA = "product_id, offer_id, status, issues, last_synced_at, error, products(name)";

/**
 * Randurile la care comerciantul chiar are ceva de facut.
 *
 * ⚠⚠ `disapproved` LIPSEA DIN LISTA ASTA, si aia era jumatate din defect.
 *
 * Filtrul vechi era `status.eq.exclus, status.eq.error, error.not.is.null`. Masurat pe
 * productie la 23.09.2026, magazinul `okxi` avea 1.303 randuri `disapproved`, fiecare cu
 * probleme scrise de Google, si ZERO randuri `exclus` sau `error`. Adica felia care
 * trebuia sa aduca in capul listei tocmai randurile cu motiv nu aducea niciunul dintre
 * cele 1.303 produse pe care Google le refuzase.
 */
const STARI_DE_REPARAT = [STARE_EXCLUS, "error", "disapproved"] as const;

export type FiltruMerchant = "toate" | "de-reparat";

export interface PaginaMerchant {
  randuri: MerchantProductRow[];
  /** Cate randuri are filtrul ales, numarate in baza. */
  total: number;
  /** Cate randuri sunt de reparat, oricare ar fi filtrul ales. Pentru eticheta de pe fila. */
  deReparat: number;
  pagina: number;
  pePagina: number;
  filtru: FiltruMerchant;
}

const PAGINA_GOALA: PaginaMerchant = {
  randuri: [], total: 0, deReparat: 0, pagina: 1, pePagina: GMC_PE_PAGINA, filtru: "toate",
};

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * TABELUL „PRODUSE IN GOOGLE", PAGINAT                          (23.09.2026)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠⚠ CE ERA INAINTE, SI CE A COSTAT. Se citeau DOUA felii taiate fiecare la 200 de
 * randuri, se lipeau si se dezduplicau, iar ecranul scria in antet `products.length`,
 * adica numarul randurilor ADUSE, ca si cum ar fi fost totalul. Nicio bara de rasfoire.
 *
 * Masurat pe productie, 23.09.2026, pe `okxi`: 1.304 randuri in `gmc_products`, dintre
 * care 1.303 refuzate de Google. Ecranul arata 200 si scria „(200)". Restul de 1.103
 * produse erau refuzate la vanzare si nu se puteau vedea in niciun fel, iar cifra din
 * antet spunea ca aia e tot. Semnalat de el.
 *
 * ⚠ CELE DOUA FELII AU FOST INLOCUITE CU UN FILTRU, si nu din lene. Felia „cu motiv"
 * incerca sa tina randurile importante deasupra taieturii; un filtru le face pe TOATE
 * ajungibile, nu doar primele 200, si se poate numara si rasfoi cinstit. Ecranul se
 * deschide pe „De reparat" cand exista ceva de reparat, deci ce voia felia sa asigure se
 * intampla acum in intregime.
 *
 * ⚠ Numaratoarea „de reparat" se face MEREU, si cand te uiti la „Toate": altfel fila
 * n-ar putea spune cate sunt, iar comerciantul n-ar avea de unde sa stie ca merita apasata.
 */
export async function getMerchantProducts(
  businessId: string,
  optiuni?: { pagina?: number; filtru?: FiltruMerchant },
): Promise<PaginaMerchant> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return PAGINA_GOALA;
  if (!(await ownedBusiness(VEDE_LISTARI, supabase, businessId, user.id))) return PAGINA_GOALA;

  const filtru: FiltruMerchant = optiuni?.filtru === "de-reparat" ? "de-reparat" : "toate";
  const deReparatFiltru = `status.in.(${STARI_DE_REPARAT.join(",")}),error.not.is.null`;

  const deBaza = () => supabase.from("gmc_products").select(COLOANE_LISTA, { count: "exact", head: true }).eq("business_id", businessId);

  const [numarTot, numarDeReparat] = await Promise.all([
    deBaza(),
    deBaza().or(deReparatFiltru),
  ]);

  const deReparat = numarDeReparat.count ?? 0;
  const total = filtru === "de-reparat" ? deReparat : (numarTot.count ?? 0);

  /*
    ⚠ Pagina se STRANGE la cate exista. Numarul cerut poate fi orice: scris de mana, ramas de
    pe un filtru mai lung, sau pur si simplu vechi. Fara strangere, ecranul ar arata o lista
    goala si bara ar spune „pagina 9 din 2", adica o pagina care nu exista.

    ⚠ Masurat pe cererile chiar ale clientului nostru: `.range(a, b)` pleaca drept
    `offset=a&limit=b-a+1` in adresa, NU ca antet `Range`. Peste capat, PostgREST raspunde
    200 cu lista goala, nu 416 — deci nimic nu s-ar fi plans, si golul ar fi trecut drept
    adevar. Vezi `motivul-nu-cade-sub-taietura.test.ts`, unde se probeaza chiar rasfoirea.
  */
  const { pagina, deLa, panaLa } = fereastraPaginii(optiuni?.pagina ?? 1, total, GMC_PE_PAGINA);

  let cerere = supabase
    .from("gmc_products")
    .select(COLOANE_LISTA)
    .eq("business_id", businessId);
  if (filtru === "de-reparat") cerere = cerere.or(deReparatFiltru);

  const { data, error } = await cerere
    /*
      ⚠ `nullsFirst: false` PLUS o a doua cheie. Randul retras de noi are `last_status_at`
      gol dinadins (asa prima verificare vine imediat dupa ce comerciantul repara pretul),
      deci fara a doua cheie ordinea randurilor fara data era nestatornica intre pagini, si
      acelasi rand putea aparea pe doua pagini sau pe niciuna.
    */
    .order("last_status_at", { ascending: false, nullsFirst: false })
    .order("offer_id", { ascending: true })
    .range(deLa, panaLa);

  if (error) {
    logError({
      action: "gmc.getMerchantProducts", message: error.message,
      details: { businessId, filtru, pagina }, userId: user.id,
    });
    return { ...PAGINA_GOALA, total, deReparat, pagina, filtru };
  }

  const randuri = (data ?? []).map((r) => {
    const prod = r.products as { name?: string } | { name?: string }[] | null;
    const name = Array.isArray(prod) ? prod[0]?.name : prod?.name;
    return {
      product_id: r.product_id,
      name: name ?? "Produs",
      offer_id: r.offer_id,
      status: r.status,
      issues: Array.isArray(r.issues) ? (r.issues as MerchantProductRow["issues"]) : [],
      last_synced_at: r.last_synced_at,
      error: r.error,
    };
  });

  return { randuri, total, deReparat, pagina, pePagina: GMC_PE_PAGINA, filtru };
}

// ── Account-level issues (surfaces WHY products may be disapproved: shipping/tax
// not set up in Merchant Center, policy problems, etc. — not visible per-product). ─
export interface MerchantAccountIssueRow { title: string; severity: string; detail?: string; documentationUri?: string; }

export async function getMerchantAccountIssues(businessId: string): Promise<MerchantAccountIssueRow[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  if (!(await ownedBusiness("integrari.vede", supabase, businessId, user.id))) return [];

  const config = await loadConfig(businessId);
  if (!config.connected || !config.account_id || !config.refresh_token) return [];
  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) return [];

  const res = await listAccountIssues(t.token, config.account_id);
  if ("error" in res) {
    /* ⚠ Panoul arata „nicio problema” si cand citirea a cazut; macar jurnalul trebuie sa stie. */
    logError({ action: "gmc.listAccountIssues", message: res.error, details: { businessId, reason: res.reason }, userId: user.id, severity: "warning" });
    return [];
  }
  return (res.data.accountIssues ?? [])
    .map((i) => ({ title: i.title ?? "Problemă cont", severity: (i.severity ?? "").toUpperCase(), detail: i.detail, documentationUri: i.documentationUri }))
    .filter((i) => i.severity === "CRITICAL" || i.severity === "ERROR");
}

// ── Programs (listari gratuite, reclame Shopping) ───────────────────────────────────
export interface MerchantProgramRow {
  id: string;                    // free-listings | shopping-ads | ...
  state: "NOT_ELIGIBLE" | "ELIGIBLE" | "ENABLED" | "NECUNOSCUT";
  documentationUri?: string;
  activeRegionCodes: string[];
  unmetRequirements: { title: string; documentationUri?: string; affectedRegionCodes: string[] }[];
}

/** Doar programele care hotarasc daca produsele trimise de noi apar undeva. */
const PROGRAME_AFISATE = ["free-listings", "shopping-ads"];

/**
 * Programele contului Merchant, cu cerintele neindeplinite.
 *
 * ⚠ DE CE: un produs fara destinatie ramane „In asteptare” pentru totdeauna, iar singurul loc care spune
 * de ce e starea programelor (vezi numaratoarea `faraDestinatie` din `getMerchantStatus`).
 */
export async function getMerchantPrograms(businessId: string): Promise<{ programs: MerchantProgramRow[] } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness("integrari.vede", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (!config.connected || !config.account_id || !config.refresh_token) return { error: "Conecteaza mai intai Google Merchant." };
  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) return { error: mesajToken(t.eroare) };

  const res = await listPrograms(t.token, config.account_id);
  if ("error" in res) {
    logError({ action: "gmc.listPrograms", message: res.error, details: { businessId, reason: res.reason }, userId: user.id, severity: "warning" });
    return { error: `Google nu a trimis starea programelor: ${res.error}` };
  }
  const programs = (res.data.programs ?? [])
    .map((p): MerchantProgramRow => {
      const state = p.state === "NOT_ELIGIBLE" || p.state === "ELIGIBLE" || p.state === "ENABLED" ? p.state : "NECUNOSCUT";
      return {
        id: String(p.name ?? "").split("/").pop() ?? "",
        state,
        documentationUri: p.documentationUri,
        activeRegionCodes: p.activeRegionCodes ?? [],
        unmetRequirements: (p.unmetRequirements ?? []).map((r) => ({
          title: r.title ?? "Cerință neîndeplinită",
          documentationUri: r.documentationUri,
          affectedRegionCodes: r.affectedRegionCodes ?? [],
        })),
      };
    })
    .filter((p) => PROGRAME_AFISATE.includes(p.id))
    .sort((a, b) => PROGRAME_AFISATE.indexOf(a.id) - PROGRAME_AFISATE.indexOf(b.id));
  return { programs };
}

/**
 * Porneste listarile gratuite din panou.
 *
 * ⚠ Doar `free-listings`: reclamele Shopping cer un cont Google Ads legat si buget, adica o hotarare a
 * comerciantului care nu se ia dintr-un buton de aici. Google refuza singur un program `NOT_ELIGIBLE`,
 * iar mesajul lui ajunge la om neschimbat.
 */
export async function enableMerchantFreeListings(businessId: string): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  if (!(await ownedBusiness("integrari.administreaza", supabase, businessId, user.id))) return { error: "Magazin negasit" };

  const config = await loadConfig(businessId);
  if (!config.connected || !config.account_id || !config.refresh_token) return { error: "Conecteaza mai intai Google Merchant." };
  const t = await obtineTokenul(config.refresh_token);
  if ("eroare" in t) return { error: mesajToken(t.eroare) };

  const res = await enableProgram(t.token, config.account_id, "free-listings");
  if ("error" in res) {
    logError({ action: "gmc.enableProgram", message: res.error, details: { businessId, reason: res.reason }, userId: user.id, severity: "warning" });
    return { error: `Google nu a pornit listarile gratuite: ${res.error}` };
  }
  revalidatePath("/dashboard/features/google-merchant");
  return { success: true };
}
