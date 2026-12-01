"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { MAX_STOCK_ROWS } from "@/lib/import/csv";
import { safeFetchFile } from "@/lib/import/ssrf";
import { parseTabular } from "@/lib/import/tabular";
import { autoMapStockColumns, suggestMatchKey } from "@/lib/import/stock-feed/mapping";
import { runSource } from "@/lib/import/stock-feed/runner";
import {
  getSource, insertSource, listSources, patchSource, removeSource,
  type FeedFrequency, type StockFeedSource,
} from "@/lib/import/stock-feed/sources";
import {
  DEFAULT_STOCK_OPTIONS,
  type StockFeedMapping, type StockFeedOptions, type StockMatchKey,
} from "@/lib/import/stock-feed/types";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";
import { citire } from "@/lib/acces/cerinte";

/**
 * Sursele de feed citite automat.
 *
 * Verificarea proprietarului se face explicit, cu clientul de administrare, la
 * fel ca in restul actiunilor de import. Politicile RLS din migratie sunt un al
 * doilea strat, nu singurul.
 */

type ServerClient = Awaited<ReturnType<typeof createClient>>;

async function getOwnedBusinessId(cerinta: Cerinta, magazinCerut: string, supabase: ServerClient, userId: string): Promise<string | null> {
  const { data } = await magazinulMeuSauNimic(supabase, userId, magazinCerut, cerinta);
  return data?.id ?? null;
}

type Owner =
  | { ok: false; error: string }
  | { ok: true; admin: ReturnType<typeof createAdminClient>; businessId: string; userId: string };

async function requireOwner(cerinta: Cerinta, magazinCerut: string): Promise<Owner> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Neautorizat" };

  const businessId = await getOwnedBusinessId(cerinta, magazinCerut, supabase, user.id);
  if (!businessId) return { ok: false, error: "Magazin negasit" };

  return { ok: true, admin: createAdminClient(), businessId, userId: user.id };
}

/** Sursa cerută, doar daca e a magazinului celui care intreaba. */
async function requireOwnedSource(cerinta: Cerinta, magazinCerut: string, id: string) {
  const owner = await requireOwner(cerinta, magazinCerut);
  if (!owner.ok) return owner;

  const source = await getSource(owner.admin, id);
  if (!source || source.business_id !== owner.businessId) {
    return { ok: false as const, error: "Sursa negasita" };
  }
  return { ...owner, source };
}

/**
 * Adresa, cu parola scoasa.
 *
 * Feedurile de distribuitor vin des ca `https://user:parola@gazda/stoc.csv`, iar
 * `error_logs` e citit de administratorii platformei. Adresa trebuie pastrata —
 * fara ea nu se poate reface cazul — dar parola nu.
 */
function adresaFaraParola(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.password) u.password = "***";
    return u.href;
  } catch {
    return raw;
  }
}

function validUrl(raw: string): boolean {
  try {
    // https OBLIGATORIU. `saveStockFeedSource` NU trece prin `safeFetchFile`,
    // deci fara verificarea de aici un http:// se salva cu succes si abia cronul
    // orar il refuza, umpland `consecutive_failures` pana la dezactivarea automata
    // a sursei — cu comerciantul convins ca a salvat corect.
    // TLS-ul e si ce inchide rebinding-ul DNS pe calea feed-urilor (vezi ssrf.ts).
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

export async function listStockFeedSources(magazinCerut: string): Promise<StockFeedSource[] | { error: string }> {
  const owner = await requireOwner(citire("produse.stoc"), magazinCerut);
  if (!owner.ok) return { error: owner.error };
  try {
    return await listSources(owner.admin, owner.businessId);
  } catch (e) {
    logError({ action: "listStockFeedSources", message: e instanceof Error ? e.message : "list failed", businessId: owner.businessId });
    return { error: "Nu am putut citi sursele" };
  }
}

export interface ProbeResult {
  headers: string[];
  mapping: StockFeedMapping;
  sampleRows: Record<string, string>[];
  totalRows: number;
  /**
   * Cheia de potrivire care se potriveste cu coloana ghicita, cand e alta decat
   * implicitul.
   *
   * Fara ea, un feed cu antetul „EAN" isi lua coloana corect, dar cheia ramanea
   * „SKU (produs sau varianta)", si FIECARE rand iesea „negasit".
   */
  suggestedMatchKey?: StockMatchKey;
  /** Cate randuri de preambul am sarit inaintea antetului, daca am sarit. */
  skippedBeforeHeader?: number;
}

/**
 * Citeste adresa o singura data, ca omul sa poata alege coloanele.
 *
 * Nu salveaza nimic si nu atinge catalogul. Descarcarea trece prin
 * `safeFetchFile`, deci o adresa care duce in reteaua interna e refuzata. Se
 * accepta si XLSX: formatul se recunoaste din continut.
 */
export async function probeStockFeedUrl(magazinCerut: string, url: string): Promise<ProbeResult | { error: string }> {
  const owner = await requireOwner(citire("produse.stoc"), magazinCerut);
  if (!owner.ok) return { error: owner.error };
  if (!validUrl(url)) return { error: "Adresa trebuie sa fie https (http nu e acceptat)" };

  /*
   * O proba cazuta LASA URMA.
   *
   * Pana acum nu lasa niciuna: proba nu salveaza nimic, deci un comerciant care
   * se opreste la primul ecran nu ajunge nici in `stock_feed_sources`, nici in
   * `error_logs`. Cand a venit intrebarea „de ce imi da «Descarcare esuata»",
   * baza n-a avut ce raspunde — nici adresa incercata, nici motivul. Adresa e
   * singurul lucru cu care se poate reface cazul.
   */
  const noteaza = (error: string) =>
    logError({
      action: "probeStockFeedUrl",
      message: error,
      businessId: owner.businessId,
      details: { url: adresaFaraParola(url) },
    });

  const fetched = await safeFetchFile(url);
  if ("error" in fetched) {
    noteaza(fetched.error);
    return { error: fetched.error };
  }

  const read = await parseTabular(fetched.buffer, url, MAX_STOCK_ROWS);
  if ("error" in read) {
    noteaza(read.error);
    return { error: read.error };
  }
  if (read.parsed.truncated) {
    const error = `Feedul are peste ${MAX_STOCK_ROWS.toLocaleString("ro-RO")} de randuri.`;
    noteaza(error);
    return { error };
  }

  const mapping = autoMapStockColumns(read.parsed.headers);
  const sugerata = suggestMatchKey(mapping.identifier);

  return {
    headers: read.parsed.headers,
    mapping,
    sampleRows: read.parsed.rows.slice(0, 8),
    totalRows: read.parsed.rows.length,
    ...(sugerata ? { suggestedMatchKey: sugerata } : {}),
    ...(read.parsed.skippedBeforeHeader
      ? { skippedBeforeHeader: read.parsed.skippedBeforeHeader }
      : {}),
  };
}

export interface SaveSourceInput {
  id?: string;
  name: string;
  url: string;
  mapping: StockFeedMapping;
  options: StockFeedOptions;
  frequency: FeedFrequency;
  run_hour: number;
  enabled?: boolean;
}

export async function saveStockFeedSource(
  magazinCerut: string, input: SaveSourceInput,
): Promise<{ id: string } | { error: string }> {
  const owner = await requireOwner("produse.stoc", magazinCerut);
  if (!owner.ok) return { error: owner.error };

  if (!validUrl(input.url)) return { error: "Adresa trebuie sa fie https (http nu e acceptat)" };
  if (!input.mapping.identifier) return { error: "Alege coloana cu identificatorul produsului" };
  if (!input.mapping.stock && !(input.options.update_price && input.mapping.price)) {
    return { error: "Alege cel putin coloana de stoc" };
  }
  const hour = Number.isInteger(input.run_hour) && input.run_hour >= 0 && input.run_hour <= 23
    ? input.run_hour
    : 4;

  const payload = {
    name: input.name.trim().slice(0, 120),
    url: input.url.trim(),
    mapping: input.mapping,
    options: { ...DEFAULT_STOCK_OPTIONS, ...input.options },
    frequency: input.frequency,
    run_hour: hour,
  };

  try {
    if (input.id) {
      const found = await requireOwnedSource("produse.stoc", magazinCerut, input.id);
      if (!found.ok) return { error: found.error };

      const res = await patchSource(owner.admin, input.id, {
        ...payload,
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        /* O sursa reparata de om porneste de la zero: altfel ar ramane aproape
           de dezactivarea automata din cauza eșecurilor de dinainte. */
        consecutive_failures: 0,
      });
      if (res.error) return { error: res.error };
      return { id: input.id };
    }

    const res = await insertSource(owner.admin, {
      business_id: owner.businessId,
      user_id: owner.userId,
      ...payload,
    });
    if ("error" in res) return { error: res.error };
    return { id: res.id };
  } catch (e) {
    logError({ action: "saveStockFeedSource", message: e instanceof Error ? e.message : "save failed", businessId: owner.businessId });
    return { error: "Nu am putut salva sursa" };
  }
}

export async function setStockFeedSourceEnabled(
  magazinCerut: string, id: string,
  enabled: boolean,
): Promise<{ ok: true } | { error: string }> {
  const found = await requireOwnedSource("produse.stoc", magazinCerut, id);
  if (!found.ok) return { error: found.error };

  const res = await patchSource(found.admin, id, {
    enabled,
    ...(enabled ? { consecutive_failures: 0 } : {}),
  });
  return res.error ? { error: res.error } : { ok: true };
}

export async function deleteStockFeedSource(magazinCerut: string, id: string): Promise<{ ok: true } | { error: string }> {
  const found = await requireOwnedSource("produse.stoc", magazinCerut, id);
  if (!found.ok) return { error: found.error };

  const res = await removeSource(found.admin, id);
  return res.error ? { error: res.error } : { ok: true };
}

/**
 * Ruleaza sursa acum.
 *
 * Are un termen mai scurt decat cronul, ca actiunea sa nu depaseasca limita de
 * timp a serverului. Ce nu apuca sa scrie ramane pentru tura urmatoare a cronului.
 */
export async function runStockFeedSourceNow(
  magazinCerut: string, id: string,
): Promise<{ ok: true; unfinished: boolean } | { error: string }> {
  const found = await requireOwnedSource("produse.stoc", magazinCerut, id);
  if (!found.ok) return { error: found.error };

  try {
    const res = await runSource(found.admin, found.source, Date.now() + 25 * 1000);
    if (!res.ok) return { error: res.error ?? "Rularea a eșuat" };
    return { ok: true, unfinished: res.unfinished === true };
  } catch (e) {
    logError({ action: "runStockFeedSourceNow", message: e instanceof Error ? e.message : "run failed", businessId: found.businessId });
    return { error: "Rularea a eșuat" };
  }
}
