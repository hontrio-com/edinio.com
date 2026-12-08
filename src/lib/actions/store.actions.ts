"use server";

import { revalidatePath } from "next/cache";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SmartbillConfig } from "@/lib/smartbill";
import { logError } from "@/lib/error-logger";
import type { Json } from "@/types/database.types";
import { bannerTbiPePaginaProdusului, limiteleTbi, type BannerTbiProdus, type LimiteTbi } from "@/lib/tbi/config";
import { checkoutPaymentMethods, processorReadiness, sanitizePaymentMethods, parseCardDiscountConfig, sanitizeCardDiscountConfig, parseCodFeeConfig, sanitizeCodFeeConfig, type PaymentMethodEntry, type PaymentMethodType, type CardDiscountConfig, type CodFeeConfig } from "@/lib/payment-methods";
import { parseCookieBannerConfig, type CookieBannerConfig } from "@/lib/cookie-consent";
import { parseShippingClasses, parseShippingRules, parseShippingZones, type ShippingClass, type ShippingRule } from "@/lib/shipping/rules";
import { normalizeazaTimpDeLivrare } from "@/lib/shipping/delivery-time";
import { imbinaButoanele, imbinaRetelele, pregatesteDateleGenerale, type DateleGenerale } from "@/lib/dashboard/datele-magazinului";
import { magazinulMeu } from "@/lib/acces/magazin";
import type { Permisiune } from "@/lib/acces/permisiuni";

/**
 * Public, secret-free view of a store's checkout configuration.
 * Used by the anonymous storefront (checkout modals). Reads via the service role
 * so it works regardless of who is viewing, and returns ONLY non-sensitive fields
 * plus readiness booleans — raw payment/courier credentials never leave the server.
 */
export async function getPublicStoreConfig(businessId: string): Promise<{
  page_content: Json | null;
  vat_enabled: boolean;
  vat_rate: number;
  prices_include_vat: boolean;
  show_vat_breakdown: boolean;
  /** Eticheta „(TVA inclus)" / „(fara TVA)" de langa pret. */
  show_vat_label: boolean;
  shipping_zones: Json | null;
  min_order_amount: number | null;
  payment_methods: { type: PaymentMethodType; label: string }[];
  /** Limitele platii in rate tbi (doua numere), `null` cand tbi nu e gata. Nimic secret. */
  tbi: LimiteTbi | null;
  /**
   * Mesajul „plateste in rate" de pe pagina produsului (forma aleasa in panoul tbi), `null` cand e
   * ascuns sau tbi nu e gata. ⚠ Numai pentru pagina produsului; formularul de comanda se uita la `tbi`.
   */
  tbi_produs: BannerTbiProdus | null;
  card_discount: CardDiscountConfig;
  cod_discount: CardDiscountConfig;
  cod_fee: CodFeeConfig;
  international_shipping: boolean;
  mailchimp_newsletter: boolean;
  brevo_newsletter: boolean;
  klaviyo_newsletter: boolean;
} | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("store_settings")
    .select("page_content, vat_enabled, vat_rate, prices_include_vat, show_vat_breakdown, show_vat_label, shipping_zones, min_order_amount, stripe_config, netopia_config, ipay_config, klarna_config, revolut_config, tbi_config, payu_config, viva_config, librapay_config, ingwebpay_config, egenius_config, gpwebpay_config, dpd_config, payment_methods, card_discount_config, cod_discount_config, cod_fee_config, mailchimp_config, brevo_config, klaviyo_config")
    .eq("business_id", businessId)
    .single();
  if (!data) return null;

  // International (EU) checkout is available only when DPD is enabled as a courier,
  // opted into international, and credentialed. Booleans only — no secrets leak.
  // `use_product_weight` NU mai pleaca spre browser: greutatea nu se mai
  // calculeaza acolo, ci din cosul incarcat din baza la cotare.
  const dc = data.dpd_config as { enabled?: boolean; international_enabled?: boolean; username?: string; client_id?: number } | null;
  const zonesCfg = (data.shipping_zones ?? {}) as Record<string, { enabled?: boolean }>;
  const internationalShipping = !!(dc?.enabled && dc?.international_enabled && dc?.username && dc?.client_id && zonesCfg["dpd"]?.enabled);

  // Aceeasi regula pe care o foloseste si verificarea de la plasarea comenzii:
  // daca ecranul si serverul ar decide separat ce procesator e gata, dezacordul
  // dintre ele ar refuza comenzi bune.
  const ready = processorReadiness(data);

  // Checkout newsletter opt-in is offered only when Mailchimp is connected, an
  // audience is chosen, and the checkout source is on. Booleans only — no secrets leak.
  const mc = data.mailchimp_config as { enabled?: boolean; audience_id?: string; sources?: { checkout?: boolean } } | null;
  const bv = data.brevo_config as { enabled?: boolean; list_id?: number; sources?: { checkout?: boolean } } | null;
  const kv = data.klaviyo_config as { enabled?: boolean; list_id?: string; sources?: { checkout?: boolean } } | null;

  return {
    page_content: (data.page_content as Json) ?? null,
    vat_enabled: data.vat_enabled ?? false,
    vat_rate: Number(data.vat_rate ?? 19),
    prices_include_vat: data.prices_include_vat ?? true,
    show_vat_breakdown: data.show_vat_breakdown ?? true,
    show_vat_label: data.show_vat_label ?? true,
    shipping_zones: (data.shipping_zones as Json) ?? null,
    min_order_amount: data.min_order_amount != null ? Number(data.min_order_amount) : null,
    payment_methods: checkoutPaymentMethods(data.payment_methods, ready),
    tbi: limiteleTbi(data.tbi_config),
    tbi_produs: bannerTbiPePaginaProdusului(data.tbi_config),
    card_discount: parseCardDiscountConfig(data.card_discount_config),
    cod_discount: parseCardDiscountConfig(data.cod_discount_config),
    cod_fee: parseCodFeeConfig(data.cod_fee_config),
    international_shipping: internationalShipping,
    mailchimp_newsletter: !!(mc?.enabled && mc?.audience_id && mc?.sources?.checkout !== false),
    brevo_newsletter: !!(bv?.enabled && bv?.list_id && bv?.sources?.checkout !== false),
    klaviyo_newsletter: !!(kv?.enabled && kv?.list_id && kv?.sources?.checkout !== false),
  };
}

/**
 * Save the merchant's card-payment discount config (Setari > Metode de plata).
 * Sanitized server-side; a zero/invalid value is coerced to disabled.
 */
export async function updateCardDiscount(
  businessId: string,
  config: CardDiscountConfig,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const sanitized = sanitizeCardDiscountConfig(config);
  const { error } = await supabase
    .from("store_settings")
    .update({ card_discount_config: sanitized as never })
    .eq("business_id", businessId);

  if (error) {
    logError({ action: "updateCardDiscount", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea discountului la plata cu cardul." };
  }

  if (biz.slug) revalidatePath(`/${biz.slug}`);
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * Save the merchant's ramburs (cash-on-delivery) discount config. Mirror of
 * updateCardDiscount, persisted to store_settings.cod_discount_config.
 */
export async function updateCodDiscount(
  businessId: string,
  config: CardDiscountConfig,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const sanitized = sanitizeCardDiscountConfig(config);
  const { error } = await supabase
    .from("store_settings")
    .update({ cod_discount_config: sanitized as never })
    .eq("business_id", businessId);

  if (error) {
    logError({ action: "updateCodDiscount", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea discountului la plata ramburs." };
  }

  if (biz.slug) revalidatePath(`/${biz.slug}`);
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * Salveaza taxa la plata ramburs. Aceeasi forma ca cele doua reduceri de mai sus,
 * dar cu un camp in plus: daca suma fixa scrisa de comerciant contine deja TVA.
 */
export async function updateCodFee(
  businessId: string,
  config: CodFeeConfig,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const sanitized = sanitizeCodFeeConfig(config);
  const { error } = await supabase
    .from("store_settings")
    .update({ cod_fee_config: sanitized as never })
    .eq("business_id", businessId);

  if (error) {
    logError({ action: "updateCodFee", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea taxei la plata ramburs." };
  }

  if (biz.slug) revalidatePath(`/${biz.slug}`);
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * Save the merchant's cookie banner appearance (enabled + position). The consent
 * categories themselves are derived from active integrations, not stored here.
 */
export async function updateCookieBannerConfig(
  businessId: string,
  config: CookieBannerConfig,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.legal.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const sanitized = parseCookieBannerConfig(config);
  const { error } = await supabase
    .from("store_settings")
    .update({ cookie_banner_config: sanitized as never })
    .eq("business_id", businessId);

  if (error) {
    logError({ action: "updateCookieBannerConfig", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea bannerului de cookie-uri." };
  }

  if (biz.slug) revalidatePath(`/${biz.slug}`);
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * Save the merchant's "Metode de plata" config (order, enabled, labels).
 * Sanitized server-side; COD is always guaranteed and at least one method stays enabled.
 */
export async function updatePaymentMethods(
  businessId: string,
  methods: PaymentMethodEntry[],
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const sanitized = sanitizePaymentMethods(methods);
  const { error } = await supabase
    .from("store_settings")
    .update({ payment_methods: sanitized as never })
    .eq("business_id", businessId);

  if (error) {
    logError({ action: "updatePaymentMethods", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea metodelor de plata." };
  }

  if (biz.slug) revalidatePath(`/${biz.slug}`);
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/*
 * Cheile din `page_content` care se scriu prin `updatePageContent`, fiecare cu permisiunea ei (etapa E7 din
 * docs/magazine-si-roluri/PLAN.md). O cheie care nu e aici o scrie doar cine editeaza designul: asa porneste orice
 * cheie noua, pana e trecuta in lista.
 */
const PERMISIUNEA_CHEII: Readonly<Record<string, Permisiune>> = {
  checkout_config: "setari.vanzare.editeaza",
  seo: "setari.magazin.editeaza",
  store_mode: "setari.magazin.editeaza",
  one_product_id: "setari.magazin.editeaza",
  hide_products_without_images: "setari.magazin.editeaza",
  hide_out_of_stock_products: "setari.magazin.editeaza",
  show_empty_categories: "setari.magazin.editeaza",
};
const CHEIE_NECUNOSCUTA: Permisiune = "design.editeaza";

export async function updatePageContent(businessId: string, pageContent: Record<string, unknown>): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  /*
   * Fiecare cheie trimisa isi cere permisiunea ei (`PERMISIUNEA_CHEII`). Functia imbina orice cheie de prim nivel,
   * deci fara asta un om cu voie doar la formularul de comanda ar fi putut rescrie si restul continutului.
   */
  const cerute = [...new Set(Object.keys(pageContent ?? {}).map((cheie) => PERMISIUNEA_CHEII[cheie] ?? CHEIE_NECUNOSCUTA))];
  if (cerute.length === 0) cerute.push("setari.magazin.editeaza");
  let biz: { id: string; slug: string } | null = null;
  for (const cerinta of cerute) {
    const { data } = await magazinulMeu(supabase, user.id, businessId, cerinta, "id, slug");
    if (!data) return { error: "Magazin negasit" };
    biz = data;
  }
  if (!biz) return { error: "Magazin negasit" };

  const { data: existing } = await supabase
    .from("store_settings").select("id, page_content").eq("business_id", businessId).single();

  // Shallow-merge over the existing JSON so keys managed by OTHER editors are not
  // wiped — e.g. the nav menu set in /dashboard/pages, or hero_banners. Callers
  // pass their full known set of fields, so overwriting per-key is the intent.
  //
  // ⚠ `permalinks` NU trece pe aici (25.09.2026). Editorul trimite `page_content`
  // INTREG, dintr-o copie facuta la deschidere: un editor deschis inainte ca omul
  // sa-si schimbe prefixele in Setari > Permalink-uri le-ar fi scris inapoi pe cele
  // vechi, tacut, cu tot istoricul lor de redirectionari. Cheia o scrie numai
  // `salveazaPermalinkurile`.
  // Acelasi motiv pentru `pagina_acasa`: o scrie numai `seteazaPaginaAcasa`.
  const { permalinks: _permalinksIgnorate, pagina_acasa: _paginaAcasaIgnorata, ...faraPermalinks } = pageContent;
  void _permalinksIgnorate;
  void _paginaAcasaIgnorata;
  const merged = { ...((existing?.page_content as Record<string, unknown>) ?? {}), ...faraPermalinks };

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ page_content: merged as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, page_content: merged as never }));
  }

  if (error) {
    logError({ action: "updatePageContent", message: error.message, details: { code: error.code, businessId }, userId: user.id });
    return { error: "Eroare la salvare." };
  }

  revalidatePath("/dashboard/editor");
  /*
   * ⚠ Si Setarile: filele Formular de comanda si Catalog scriu tot pe aici, iar
   * la schimbarea filei isi iau valorile din pagina. Next reface dupa o actiune
   * doar pagina revalidata; ca azi o reface pe oricare e o purtare numita
   * temporara in documentatia lui `revalidatePath`. Fara randul asta, fila
   * redeschisa ar arata valorile de la incarcare, iar o noua salvare le-ar scrie
   * inapoi.
   */
  revalidatePath("/dashboard/settings");
  if (biz.slug) revalidatePath(`/${biz.slug}`);

  return { success: true };
}

/**
 * Setari > General: datele publice ale magazinului, datele firmei si formatul
 * numarului de comanda, intr-o singura salvare.
 *
 * ⚠ `date` vine din browser, deci trece intai prin `pregatesteDateleGenerale`:
 * de acolo iese UPDATE-ul, nu din ce a trimis ecranul. `features` si `social` se
 * imbina pe server peste randul din baza, ca o fila deschisa de ieri sa nu stearga
 * cheile pe care ecranul asta nu le are.
 */
export async function updateGeneralSettings(
  businessId: string,
  date: DateleGenerale,
  orderNumberFormat: string,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const pregatite = pregatesteDateleGenerale(date);
  if (!pregatite.ok) return { error: pregatite.eroare };
  // Ecranul are exact doua alegeri; orice alt text ar ajunge in numerotarea comenzilor.
  const formatComanda = orderNumberFormat === "random" ? "random" : "sequential";

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.magazin.editeaza", "id, slug, features, social");
  if (!biz) return { error: "Magazin negasit" };

  /*
   * Cu cheia de serviciu, dupa poarta de mai sus: baza lasa doar PROPRIETARUL sa scrie in `businesses`, deci cu
   * drepturile unui membru scrierea n-ar fi schimbat niciun rand si n-ar fi spus nimic.
   */
  const { error: bizError } = await createAdminClient().from("businesses").update({
    ...pregatite.coloane,
    social: imbinaRetelele(biz.social, pregatite.retele),
    features: imbinaButoanele(biz.features, pregatite.butoane) as Json,
    updated_at: new Date().toISOString(),
  }).eq("id", businessId);
  if (bizError) {
    logError({ action: "updateGeneralSettings.business", message: bizError.message, details: { code: bizError.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea datelor magazinului." };
  }

  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();

  let settingsError;
  if (existing) {
    ({ error: settingsError } = await supabase.from("store_settings")
      .update({ order_number_format: formatComanda, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error: settingsError } = await supabase.from("store_settings")
      .insert({ business_id: businessId, order_number_format: formatComanda }));
  }
  if (settingsError) {
    logError({ action: "updateGeneralSettings.settings", message: settingsError.message, details: { code: settingsError.code, businessId }, userId: user.id });
    return { error: "Eroare la salvarea setarilor." };
  }

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard", "layout");
  if (biz.slug) revalidatePath(`/${biz.slug}`);
  return { success: true };
}

export async function updateNotificationsSettings(
  businessId: string,
  config: { notification_email: string; new_order: boolean },
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.magazin.editeaza");
  if (!biz) return { error: "Magazin negasit" };

  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ notifications_config: config as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, notifications_config: config as never }));
  }

  if (error) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  return { success: true };
}

export async function updateVatSettings(
  businessId: string,
  settings: { vat_enabled: boolean; vat_rate: number; prices_include_vat: boolean; show_vat_breakdown: boolean; show_vat_label: boolean },
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const { data: existing } = await supabase
    .from("store_settings")
    .select("id, vat_rate, prices_include_vat").eq("business_id", businessId).single();

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ ...settings, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, ...settings }));
  }

  if (error) return { error: "Eroare la salvare." };

  /*
   * ═══ ⚠ O SCHIMBARE DE TVA MIȘCĂ TOATE PREȚURILE DE PE MARKETPLACE ═══
   *
   * eMAG cere prețul FĂRĂ TVA, la toate cele patru câmpuri. Prețul afișat în magazin
   * nu se schimbă când comerciantul trece de la 19% la 21% cu „prețuri cu TVA incluse"
   * — dar prețul net, adică exact ce trimitem noi, se schimbă cu două procente.
   *
   * Fără repunerea în coadă, ofertele rămâneau cu prețul net vechi până când cineva
   * atingea fiecare produs în parte. Nimic n-ar fi dat eroare: ele s-ar fi vândut mai
   * departe, cu marja mutată, iar diferența s-ar fi văzut abia în contabilitate.
   *
   * ⚠ Numai când chiar s-a schimbat ceva. Salvarea altor setări din aceeași carte —
   * „arată defalcarea TVA", de pildă — n-are de ce să pună un catalog întreg la coadă.
   *
   * ⚠ NU BLOCHEAZĂ salvarea setărilor: eMAG n-are voie s-o întârzie sau s-o strice.
   *
   * ⚠ DAR NICI `void (async () => ...)()` (îndreptat 25.08.2026). Forma aceea pornea
   * lucrarea și dădea drumul răspunsului; pe Vercel, instanța poate fi înghețată în clipa
   * în care răspunsul se închide, deci repunerea în coadă putea să nu apuce să fie scrisă.
   * Iar aici tăcerea costă: prețurile nete de pe eMAG se socotesc din cota de TVA, deci un
   * catalog întreg ar fi rămas cu prețuri vechi la ei, fără nicio urmă.
   *
   * `dupaRaspuns` e chiar mecanismul scris în casă pentru asta — folosește `after()` din
   * Next, care ține instanța vie până termină. Aceeași clasă de problemă a fost reparată
   * în alte optzeci și patru de locuri; ăsta rămăsese.
   */
  const vechiRate = Number((existing as { vat_rate?: unknown } | null)?.vat_rate);
  const vechiInclus = (existing as { prices_include_vat?: boolean } | null)?.prices_include_vat;
  const sAuSchimbatPreturile =
    !!existing
    && (vechiRate !== settings.vat_rate || vechiInclus !== settings.prices_include_vat);

  if (sAuSchimbatPreturile) {
    dupaRaspuns(async () => {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const { fetchAllRowsStrict } = await import("@/lib/supabase/fetch-all");
      const { enqueueEmagPretMany } = await import("@/lib/emag/queue");
      const admin = createAdminClient();
      /* ⚠ `fetchAllRowsStrict`: PostgREST taie la 1000 FĂRĂ să spună, iar aici lista e
         chiar catalogul. Tăiată, restul ofertelor ar fi rămas cu prețul vechi. */
      const randuri = await fetchAllRowsStrict<{ product_id: string | null }>(
        "tva.emag", (from, to) =>
          admin.from("emag_offers").select("product_id")
            .eq("business_id", businessId).eq("auto_sync", true).not("product_id", "is", null)
            .order("emag_id", { ascending: true }).range(from, to),
      );
      const ids = [...new Set(randuri.map((r) => r.product_id).filter((x): x is string => !!x))];
      if (ids.length) await enqueueEmagPretMany(businessId, ids);
    }, "tvaEmag", businessId);
  }

  revalidatePath("/dashboard/settings");
  if (biz.slug) revalidatePath(`/${biz.slug}`);
  return { success: true };
}

export async function updateSmsoConfig(
  businessId: string,
  config: { enabled: boolean; api_key: string; sender_id: string; notify_status_change?: boolean },
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza", undefined, { despre: "SMSO" });
  if (!biz) return { error: "Magazin negasit" };

  // Citit cu SERVICE ROLE: `pastreazaSecretele` are nevoie de valoarea REALA a
  // cheii, ca sa o scrie la loc. Vederea `store_settings` nu mai decripteaza
  // pentru `authenticated`, deci cu clientul utilizatorului am lua sirul `enc.v1.…`
  // si l-am pastra ca atare in configul imbinat. Service role ocoleste RLS; dreptul
  // asupra magazinului e verificat exact deasupra.
  //
  // CORECTIE 15.08.2026: comentariul de aici sustinea ca rescrierea ar cripta cheia
  // A DOUA OARA si ar face-o nedescifrabila. Nu e adevarat, si merita spus, fiindca
  // teama asta duce la migratii de „salvare" inutile. `privat.cripteaza` iese pe
  // prima linie pentru orice sir care incepe deja cu `enc.v1.`, deci rescrierea e
  // no-op (2026-08-04-criptare-credentiale.sql). Verificat pe productie pe toate
  // cele 26 de campuri secrete cu valori: zero dublu-criptate. Motivul real pentru
  // service role e cel de mai sus — ce se strica e ce FOLOSESTE configul imbinat,
  // nu randul din baza.
  const { data: existing } = await createAdminClient()
    .from("store_settings").select("id, smso_config").eq("business_id", businessId).single();

  // Formularul primeste `api_key` MASCAT (gol), deci o salvare obisnuita
  // trebuie sa pastreze valoarea existenta. Fara asta, prima salvare o STERGE —
  // exact greseala impotriva careia avertizeaza comentariul din secrete.ts.
  const configFinal = pastreazaSecretele("smso_config", config, existing?.smso_config);

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ smso_config: configFinal as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, smso_config: configFinal as never }));
  }

  if (error) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/sms");
  return { success: true };
}

export async function updateSmartbillConfig(
  businessId: string,
  config: SmartbillConfig,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza", undefined, { despre: "SmartBill" });
  if (!biz) return { error: "Magazin negasit" };

  // Citit cu SERVICE ROLE, din acelasi motiv ca la `updateSmsoConfig`:
  // `pastreazaSecretele` scrie inapoi valoarea veche, iar cu clientul
  // utilizatorului aceea ar fi sirul `enc.v1.…`, care ar ajunge criptat a doua
  // oara si ar rupe tacit facturarea SmartBill. Dreptul asupra magazinului e
  // verificat exact deasupra; service role ocoleste RLS.
  const { data: existing } = await createAdminClient()
    .from("store_settings").select("id, smartbill_config").eq("business_id", businessId).single();

  // Formularul primeste `token` MASCAT (gol), deci o salvare obisnuita
  // trebuie sa pastreze valoarea existenta. Fara asta, prima salvare o STERGE —
  // exact greseala impotriva careia avertizeaza comentariul din secrete.ts.
  const configFinal = pastreazaSecretele("smartbill_config", config, existing?.smartbill_config);

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ smartbill_config: configFinal as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, smartbill_config: configFinal as never }));
  }

  if (error) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/features/smartbill");
  return { success: true };
}

export async function updateStorePolicies(
  businessId: string,
  policies: Record<string, { content: string; enabled: boolean }>,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.legal.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({ store_policies: policies as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({ business_id: businessId, store_policies: policies as never }));
  }

  if (error) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  if (biz.slug) revalidatePath(`/${biz.slug}`);
  return { success: true };
}

export async function updateShippingConfig(
  businessId: string,
  config: {
    shipping_enabled: boolean;
    free_shipping_threshold: number | null;
    min_order_amount: number | null;
    shipping_zones: Record<string, { enabled: boolean; price: number; auto_price?: boolean; label?: string; locker_price?: number; pudo?: boolean }>;
    // Clase de transport + reguli condiționale (Faza 1). Sanitizate defensiv la salvare.
    shipping_classes?: ShippingClass[];
    shipping_rules?: ShippingRule[];
    /*
     * Termenul de livrare: procesare + tranzit, in zile.
     *
     * Sta in `page_content`, nu intr-o coloana proprie, fiindca acolo era deja
     * jumatatea veche a setarii (`delivery_estimate`, comutatorul de afisare din
     * editor) si fiindca amandoua se citesc impreuna, dintr-un singur camp deja
     * adus de fiecare pagina publica.
     */
    delivery_time?: unknown;
  },
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "setari.vanzare.editeaza", "id, slug");
  if (!biz) return { error: "Magazin negasit" };

  /*
   * ⚠ ZONELE SE CURATA INAINTE DE ORICE ALTCEVA (14.09.2026).
   *
   * Clasele si regulile treceau de mult prin parserele lor, „ca sa garanteze forma jsonb
   * valida"; zonele se scriau brut. Iar `min="0"` din formular e doar o sugestie a
   * navigatorului: serverul nu se uita deloc la pret, iar in ecran o casuta golita devine
   * `parseFloat("") || 0`, deci un pret sters ca sa fie retastat se salveaza ca ZERO.
   *
   * ⚠ SI ORDINEA E CHIAR REGULA. `default_shipping_cost` se deduce din prima zona pornita, iar
   * el e pretul pe care il vad toti cumparatorii pe pagina de produs, in cos, la finalizare, si
   * pe care il citeste Google din datele structurate. Socotit din zonele BRUTE, un `NaN` sau un
   * negativ ar fi ajuns acolo chiar cu parserul pus alaturi: curatarea ar fi fost decorativa.
   */
  const zonesRow = parseShippingZones(config.shipping_zones);
  const enabledZone = Object.values(zonesRow).find((z) => z.enabled);
  const defaultShippingCost = enabledZone ? enabledZone.price : 20;

  // Re-parse clasele/regulile prin parserele partajate — garanteaza forma jsonb valida.
  const classesRow = parseShippingClasses(config.shipping_classes ?? []);
  const rulesRow = parseShippingRules(config.shipping_rules ?? []);

  const { data: existing } = await supabase
    .from("store_settings").select("id, page_content").eq("business_id", businessId).single();

  /*
   * Termenul de livrare se imbina PESTE `page_content`, cheie cu cheie: acolo
   * stau si meniul, si estimarea din editor, si SEO-ul magazinului, scrise de
   * alte ecrane. Un `page_content` inlocuit intreg de pe fila de livrare le-ar
   * sterge pe toate.
   *
   * Un formular invalid (max sub min, zile lipsa) intoarce `null` din
   * normalizator si atunci randul de dinainte ramane neatins — nu se sterge in
   * tacere un termen bun din cauza unei greseli de tastare.
   */
  const timpDeLivrare = normalizeazaTimpDeLivrare(config.delivery_time);
  const pageContentActual = (existing?.page_content as Record<string, unknown> | null) ?? {};
  const pageContentNou = timpDeLivrare
    ? { ...pageContentActual, delivery_time: timpDeLivrare }
    : pageContentActual;

  let error;
  if (existing) {
    ({ error } = await supabase.from("store_settings")
      .update({
        ...(timpDeLivrare ? { page_content: pageContentNou as never } : {}),
        shipping_enabled: config.shipping_enabled,
        free_shipping_threshold: config.free_shipping_threshold,
        min_order_amount: config.min_order_amount,
        shipping_zones: zonesRow as never,
        shipping_classes: classesRow as never,
        shipping_rules: rulesRow as never,
        default_shipping_cost: defaultShippingCost,
        updated_at: new Date().toISOString(),
      })
      .eq("business_id", businessId));
  } else {
    ({ error } = await supabase.from("store_settings")
      .insert({
        business_id: businessId,
        ...(timpDeLivrare ? { page_content: pageContentNou as never } : {}),
        shipping_enabled: config.shipping_enabled,
        free_shipping_threshold: config.free_shipping_threshold,
        min_order_amount: config.min_order_amount,
        shipping_zones: zonesRow as never,
        shipping_classes: classesRow as never,
        shipping_rules: rulesRow as never,
        default_shipping_cost: defaultShippingCost,
      }));
  }

  if (error) return { error: "Eroare la salvare." };
  revalidatePath("/dashboard/settings");
  if (biz.slug) revalidatePath(`/${biz.slug}`);
  return { success: true };
}

export async function updateProfileName(
  fullName: string,
): Promise<{ error: string } | { success: true }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { error } = await supabase
    .from("users_profile")
    .update({ full_name: fullName })
    .eq("id", user.id);

  if (error) return { error: "Nu am putut salva modificarile." };

  revalidatePath("/dashboard", "layout");
  return { success: true };
}

/**
 * Preturile autoritare ale produselor dintr-un cos: pretul de baza, preturile
 * variantelor si configuratia de trepte.
 *
 * Cosul din browser tine identitati si cantitati, nu preturi de incredere: ce s-a
 * salvat in localStorage la adaugare poate fi vechi de zile. Serverul recalculeaza
 * oricum totul la plasarea comenzii, deci fara pasul asta cosul afiseaza un pret
 * si comanda pleaca cu altul. Aceleasi date alimenteaza si motorul de trepte, ca
 * pretul de pachet sa se vada in cos, nu doar la finalizare.
 *
 * Public si fara secrete: doar produse active ale magazinului cerut.
 */
export async function getCartPricing(
  businessId: string,
  productIds: string[],
): Promise<Record<string, {
  price: number;
  combos: Record<string, number>;
  tiers: Json | null;
  customization: Json | null;
  areVariante: boolean;
  /** Prima poza de ACUM a produsului. Vezi `lineImage` din `CartProvider`. */
  imagine: string | null;
}>> {
  const ids = [...new Set((productIds ?? []).filter((id) => typeof id === "string" && id))].slice(0, 200);
  if (!businessId || ids.length === 0) return {};

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("products")
    .select("id, price, page_sections, images")
    .eq("business_id", businessId)
    .eq("is_active", true)
    .in("id", ids);

  /*
   * ═══ ⚠ O CITIRE CAZUTA ARUNCA, NU INTOARCE UN COS GOL ═══
   *
   * `error` nu se citea deloc, iar functia mergea mai departe cu `data ?? []` si intorcea `{}`.
   * Pentru apelant, aia arata IDENTIC cu „magazinul n-are produsele astea": raspuns reusit, zero
   * reguli.
   *
   * Ce strica: `CartProvider` are de pe 08.09.2026 trei stari, `incarca`, `gata` si `eroare`, cu o
   * reincercare si un buton. Un `{}` intors ca succes le ocoleste pe toate. Cosul ramanea la
   * „Se verifica preturile produselor personalizate..." PENTRU TOTDEAUNA, cu butonul de comanda
   * stins si fara nicio cale de a mai incerca: linia personalizata e pe drept nevalidata, dar omul
   * nu afla niciodata ca a fost o eroare si nu primeste butonul de reincercare.
   *
   * ⚠ SE ARUNCA, nu se intoarce un semn: functia asta e chemata dintr-un `.then/.catch` care stie
   * deja ce sa faca cu un esec. Un al treilea fel de raspuns ar fi cerut fiecarui apelant sa-l
   * inteleaga, si primul care l-ar fi uitat ar fi adus inapoi chiar starea de acum.
   */
  if (error) {
    logError({
      action: "getCartPricing",
      message: `preturile cosului nu s-au putut citi: ${error.message}`,
      businessId,
      severity: "error",
    });
    throw new Error("Preturile cosului nu s-au putut citi.");
  }

  const { enabledComboPriceMap, parseVariants } = await import("@/lib/storefront/variants");
  const out: Record<string, {
    price: number;
    combos: Record<string, number>;
    tiers: Json | null;
    customization: Json | null;
    areVariante: boolean;
    imagine: string | null;
  }> = {};
  for (const p of data ?? []) {
    const base = Math.round((Number(p.price) || 0) * 100) / 100;
    /*
     * ⚠ POZA DE REZERVA A LINIEI, nu un pret. Linia din localStorage isi tine poza de la adaugare,
     * dar unele intra in cos fara ea: cosul refacut din linkul de recuperare (`getRecoverableCart`)
     * poarta doar ce s-a salvat in `abandoned_carts.items`, iar un produs fara poze la adaugare
     * ramane fara ea si dupa ce comerciantul i-a pus. Rezumatul de la finalizare le arata atunci
     * fara nicio miniatura, langa altele cu miniatura.
     */
    const primaPoza = Array.isArray(p.images)
      ? p.images.find((x): x is string => typeof x === "string" && x.trim() !== "")
      : undefined;
    out[p.id] = {
      imagine: primaPoza ?? null,
      price: base,
      combos: Object.fromEntries(enabledComboPriceMap(p.page_sections, base)),
      /*
       * ⚠ NU SE POATE DEDUCE DIN `combos`. Un produs cu toate combinatiile STINSE are `combos` gol
       * si totusi cere o alegere: poarta comenzii refuza linia fara titlu. Fara steagul asta, cosul
       * ar fi lasat linia sa ajunga la finalizare, unde serverul o respinge. Vezi `cereRevizuire`.
       */
      areVariante: parseVariants(p.page_sections) !== null,
      tiers: ((p.page_sections ?? {}) as { quantity_tiers?: Json }).quantity_tiers ?? null,
      /*
       * ⚠ DEFINITIA PERSONALIZARII, si de-aia e aici.
       *
       * Fara ea cosul afisa pretul de CATALOG pentru un produs personalizat, iar serverul incasa
       * pretul adevarat: fototapet de 3,5 x 2,5 m aratat cu 89 de lei in cos si in finalizare, si
       * scris in comanda cu 778,75. Clientul confirma o suma si i se cerea alta la usa.
       *
       * ⚠ Pleaca DEFINITIA, nu un pret. Pretul se socoteste din ea cu acelasi modul pur pe care il
       * foloseste si poarta comenzii — un numar trimis de aici ar fi fost tot un pret de client,
       * doar cu alt drum.
       *
       * ⚠ E deja publica: aceeasi definitie sta in `page_sections` pe pagina de produs, de unde
       * clientul isi completeaza campurile.
       */
      customization: ((p.page_sections ?? {}) as { customization?: Json }).customization ?? null,
    };
  }
  return out;
}
