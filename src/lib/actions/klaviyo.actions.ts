"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  pingKlaviyo, getLists, subscribeProfiles, toPublicKlaviyoConfig,
  type KlaviyoConfig, type KlaviyoList, type KlaviyoPublicConfig,
} from "@/lib/klaviyo";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
import { clientDeMarketplace } from "@/lib/orders/client-de-marketplace";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { logError } from "@/lib/error-logger";
import { sincronizeazaProduseleKlaviyo } from "@/lib/klaviyo-sync";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("Klaviyo");

type Supa = Awaited<ReturnType<typeof createClient>>;

async function requireOwned(cerinta: Cerinta, businessId: string): Promise<{ supabase: Supa } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
  if (!biz) return { error: "Magazin negasit" };
  return { supabase };
}

/*
 * Citirea merge cu SERVICE ROLE, nu cu clientul utilizatorului.
 *
 * Vederea `store_settings` nu mai decripteaza pentru `authenticated`, deci de
 * acolo `api_key` ar veni ca sir `enc.v1.…` si ar pleca asa catre Klaviyo, care
 * ar raspunde „cheie invalida". In plus, tot obiectul se scrie inapoi prin
 * `writeConfig`, deci valoarea cifrata ar fi criptata a doua oara peste ea
 * insasi si nu s-ar mai putea desface.
 *
 * Service role ocoleste RLS: fiecare apelant trece INTAI prin `requireOwned`
 * (`businesses.id = businessId AND businesses.user_id = auth.uid()`).
 */
async function readConfig(businessId: string): Promise<KlaviyoConfig | null> {
  const { data } = await createAdminClient()
    .from("store_settings").select("klaviyo_config").eq("business_id", businessId).single();
  return (data?.klaviyo_config as KlaviyoConfig | null) ?? null;
}

// Read-modify-write the jsonb (create the row if the store has no settings yet).
async function writeConfig(supabase: Supa, businessId: string, next: KlaviyoConfig | null): Promise<boolean> {
  const { data } = await supabase
    .from("store_settings").select("business_id").eq("business_id", businessId).single();
  const exists = !!data?.business_id;
  const { error } = exists
    ? await supabase.from("store_settings").update({ klaviyo_config: next as never }).eq("business_id", businessId)
    : await supabase.from("store_settings").insert({ business_id: businessId, klaviyo_config: next as never });
  return !error;
}

function revalidate() {
  revalidatePath("/dashboard/features/klaviyo");
  revalidatePath("/dashboard/features");
}

/** Validate a private API key, store it, and return the account + its lists. */
export async function connectKlaviyo(
  businessId: string,
  apiKey: string,
): Promise<{ config: KlaviyoPublicConfig; lists: KlaviyoList[] } | { error: string }> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;

  const key = apiKey.trim();
  if (!key) return { error: "Introdu cheia API Klaviyo." };

  const ping = await pingKlaviyo(key);
  if ("error" in ping) return ping;

  const current = await readConfig(businessId);
  const next: KlaviyoConfig = {
    ...(current ?? { enabled: false, api_key: "" }),
    enabled: true,
    api_key: key,
    account_name: ping.account_name,
  };
  if (!(await writeConfig(owned.supabase, businessId, next))) return { error: "Eroare la salvare." };

  const lists = await getLists(next);
  revalidate();
  return { config: toPublicKlaviyoConfig(next), lists: "error" in lists ? [] : lists };
}

/** Re-fetch the account's lists (for the picker / refresh). */
export async function getKlaviyoLists(
  businessId: string,
): Promise<{ lists: KlaviyoList[] } | { error: string }> {
  const owned = await requireOwned("integrari.vede", businessId);
  if ("error" in owned) return owned;
  const config = await readConfig(businessId);
  if (!config?.api_key) return { error: "Conecteaza-ti contul Klaviyo intai." };
  const res = await getLists(config);
  if ("error" in res) return res;
  return { lists: res };
}

/** Persist list choice + sync options (never touches the stored API key). */
export async function saveKlaviyoSettings(
  businessId: string,
  settings: {
    list_id?: string;
    list_name?: string;
    sources?: { checkout?: boolean; popup?: boolean; forms?: boolean };
    ecommerce_sync?: boolean;
  },
): Promise<{ config: KlaviyoPublicConfig } | { error: string }> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;

  const current = await readConfig(businessId);
  if (!current?.api_key) return { error: "Conecteaza-ti contul Klaviyo intai." };

  const next: KlaviyoConfig = {
    ...current,
    list_id: settings.list_id ?? current.list_id,
    list_name: settings.list_name ?? current.list_name,
    sources: { ...current.sources, ...settings.sources },
    ecommerce_sync: settings.ecommerce_sync ?? current.ecommerce_sync,
  };
  if (!(await writeConfig(owned.supabase, businessId, next))) return { error: "Eroare la salvare." };

  /*
   * ⚠ LA PORNIREA SINCRONIZARII E-COMMERCE, TOT CATALOGUL. Pana pe 18.09.2026 produsele existente nu
   * plecau nicaieri: in Klaviyo intrau doar cele editate de atunci incolo. Dupa raspuns, in joburi in lot.
   */
  if (!current.ecommerce_sync && next.ecommerce_sync) {
    dupaRaspuns(async () => {
      const r = await sincronizeazaProduseleKlaviyo(businessId);
      if ("error" in r) await logError({ action: "klaviyo.catalog.initial", message: r.error, businessId, severity: "warning" });
    }, "klaviyo.catalog.initial", businessId);
  }

  revalidate();
  return { config: toPublicKlaviyoConfig(next) };
}

/** Tot catalogul, acum (butonul „Sincronizeaza catalogul” din panou). */
export async function syncKlaviyoCatalog(
  businessId: string,
): Promise<{ active: number; inactive: number } | { error: string }> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;
  try {
    const r = await sincronizeazaProduseleKlaviyo(businessId);
    if ("error" in r) return { error: r.error };
    return { active: r.active, inactive: r.inactive };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sincronizarea catalogului a esuat." };
  }
}

/** Clear the connection entirely. */
export async function disconnectKlaviyo(
  businessId: string,
): Promise<{ success: true } | { error: string }> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;
  if (!(await writeConfig(owned.supabase, businessId, null))) return { error: "Eroare la salvare." };
  revalidate();
  return { success: true };
}

/**
 * One-off bulk sync of existing customers (from orders): subscribe every unique email to
 * the list with marketing consent (async subscribe job). Profilele suprimate in Klaviyo
 * (dezabonati, reclamatii de spam, respinse) se SAR: capatul de abonare le-ar sterge
 * suprimarea. The merchant confirms in the UI that they have consent to email these people.
 */
export async function syncExistingCustomers(
  businessId: string,
): Promise<{ total: number; sariti: number } | { error: string }> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;

  const config = await readConfig(businessId);
  if (!config?.enabled || !config.api_key || !config.list_id) {
    return { error: "Conecteaza contul si alege o lista intai." };
  }

  // fetchAllRows: sync-ul trebuie sa acopere TOATE comenzile, nu doar primele
  // 1000 (cap-ul silentios PostgREST) — altfel clientii vechi lipsesc din lista.
  const orders = await fetchAllRowsStrict("klaviyo.syncExistingCustomers.orders", (from, to) =>
    owned.supabase
      .from("orders")
      .select("customer_email, order_source")
      .eq("business_id", businessId)
      .not("customer_email", "is", null)
      /*
       * ⚠ CUMPARATORUL UNUI MARKETPLACE NU E CLIENTUL COMERCIANTULUI.
       *
       * Butonul „Sincronizeaza clientii existenti" ia TOT istoricul de comenzi al
       * magazinului. Fara randul de mai jos, o singura apasare ducea in lista de marketing
       * fiecare cumparator Pepita, eMAG, Trendyol si About You, cu tot cu emailul lui, care
       * la marketplace e adesea un ALIAS al platformei. Vezi `clientDeMarketplace`.
       *
       * Filtrul e in SQL ca sa nu-i aduca deloc, si e acelasi predicat cu care lista de
       * comenzi din panou desparte „Magazin" de marketplace-uri. „Fara marker" prinde si
       * comenzile vechi, care n-au deloc `order_source`.
       */
      .is("order_source->>marketplace", null)
      .order("id")
      .range(from, to)
  );

  const emails = Array.from(new Set(
    orders
      /*
       * ⚠ A DOUA trecere peste acelasi adevar, si nu e de prisos: pazeste ziua in care cineva
       * schimba interogarea de mai sus si scoate filtrul fara sa se uite incoace. Aici mai
       * atarna ceva: mai jos e `subscribeProfiles`, adica ABONARE la marketing, nu o simpla
       * scriere de contact.
       */
      .filter((o) => !clientDeMarketplace(o.order_source))
      .map((o) => (o.customer_email ?? "").trim().toLowerCase())
      .filter(Boolean),
  ));
  if (emails.length === 0) return { total: 0, sariti: 0 };

  const res = await subscribeProfiles(config, emails, "Edinio: clienti existenti");
  if ("error" in res) return { error: res.error };

  await writeConfig(owned.supabase, businessId, { ...config, last_sync_at: new Date().toISOString() });
  revalidate();
  return { total: emails.length - res.sariti, sariti: res.sariti };
}
