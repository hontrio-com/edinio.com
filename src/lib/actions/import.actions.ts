"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { uploadToR2, deleteFromR2, r2KeyFromUrl } from "@/lib/r2";
import { limitaDeProduse } from "@/lib/plan-limits";
import { logError } from "@/lib/error-logger";
import { parseCsv } from "@/lib/import/csv";
import { parseTabular, recordsToCsv } from "@/lib/import/tabular";
import { hasAcceptedExtension } from "@/lib/import/tabular-formats";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
import { detectFormat, autoMapColumns } from "@/lib/import/presets";
import { toStagedProducts } from "@/lib/import/adapters";
import { stageProducts, validateStaged, processImport } from "@/lib/import/committer";
import {
  DEFAULT_OPTIONS,
  EMPTY_TOTALS,
  type ColumnMapping,
  type ImportOptions,
  type ImportPreview,
  type ImportSource,
  type ImportStatus,
  type ImportTotals,
  type StagedProduct,
  type ValidationSummary,
} from "@/lib/import/types";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";
import { citire } from "@/lib/acces/cerinte";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SAMPLE_SIZE = 5;

type ServerClient = Awaited<ReturnType<typeof createClient>>;

async function getOwnedBusinessId(cerinta: Cerinta, magazinCerut: string, supabase: ServerClient, userId: string): Promise<string | null> {
  const { data } = await magazinulMeuSauNimic(supabase, userId, magazinCerut, cerinta);
  return data?.id ?? null;
}

async function fetchRawCsv(fileUrl: string): Promise<string> {
  const res = await fetch(fileUrl, { cache: "no-store" });
  if (!res.ok) throw new Error(`Nu am putut citi fisierul (HTTP ${res.status})`);
  return res.text();
}

/** Step 1: parse an uploaded CSV, detect the format, return a preview + job id. */
export async function createImportJob(
  magazinCerut: string, formData: FormData,
): Promise<{ importId: string; preview: ImportPreview } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const businessId = await getOwnedBusinessId("produse.import", magazinCerut, supabase, user.id);
  if (!businessId) return { error: "Magazin negasit" };

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Niciun fisier incarcat" };
  if (file.size === 0) return { error: "Fisierul este gol" };
  if (file.size > MAX_FILE_BYTES) return { error: "Fisierul este prea mare (maximum 8MB)" };

  if (!hasAcceptedExtension(file.name)) {
    return { error: "Acceptam fisiere CSV, XLSX sau XLSM" };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return { error: "Nu am putut citi fisierul" };
  }

  /*
   * Fisierul se aduce la CSV AICI si asa se pastreaza in R2. Pasii de mai departe
   * (previzualizare, pornire, cronul de recuperare) il recitesc de acolo si nu
   * trebuie sa stie nimic despre XLSX. Un singur punct de conversie.
   */
  const read = await parseTabular(buffer, file.name);
  if ("error" in read) return { error: read.error };
  const parsed = read.parsed;
  const text = read.format === "csv" ? buffer.toString("utf-8") : recordsToCsv(parsed);

  const source = detectFormat(parsed.headers);
  const mapping: ColumnMapping = source === "generic_csv" ? autoMapColumns(parsed.headers) : {};

  let staged: StagedProduct[];
  try {
    staged = toStagedProducts(source, parsed, mapping, DEFAULT_OPTIONS);
  } catch (e) {
    logError({ action: "createImportJob.adapt", message: e instanceof Error ? e.message : "adapt failed", details: { source }, userId: user.id });
    return { error: "Nu am putut interpreta fisierul. Verifica formatul." };
  }

  const sampleProducts = staged.slice(0, SAMPLE_SIZE);
  const totalRows = staged.length;

  // Store the raw CSV (non-guessable key) so later steps + the cron can re-read it.
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (e) {
    logError({ action: "createImportJob.admin", message: e instanceof Error ? e.message : "admin client init failed", userId: user.id });
    return { error: "Eroare de configurare a serverului" };
  }
  const { data: job, error: jobErr } = await admin
    .from("product_imports")
    .insert({
      business_id: businessId,
      user_id: user.id,
      source,
      status: "mapping",
      file_name: file.name,
      mapping: mapping as unknown as never,
      options: DEFAULT_OPTIONS as unknown as never,
      totals: { ...EMPTY_TOTALS, total: totalRows } as unknown as never,
    })
    .select("id")
    .single();

  if (jobErr || !job) {
    logError({ action: "createImportJob.insert", message: jobErr?.message ?? "insert failed", userId: user.id });
    return { error: "Eroare la initierea importului" };
  }

  try {
    const buffer = Buffer.from(text, "utf-8");
    const url = await uploadToR2(buffer, `imports/${user.id}/${job.id}.csv`, "text/csv; charset=utf-8");
    await admin.from("product_imports").update({ file_url: url }).eq("id", job.id);
  } catch (e) {
    await admin.from("product_imports").delete().eq("id", job.id);
    logError({ action: "createImportJob.upload", message: e instanceof Error ? e.message : "upload failed", userId: user.id });
    return { error: "Eroare la incarcarea fisierului" };
  }

  return {
    importId: job.id,
    preview: { source, headers: parsed.headers, mapping, sampleProducts, totalRows },
  };
}

/** Step 2 (review): re-map with the chosen mapping/options, return sample + validation. */
export async function previewMapping(
  magazinCerut: string, importId: string,
  mapping: ColumnMapping,
  options: ImportOptions,
): Promise<{ sample: StagedProduct[]; summary: ValidationSummary } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const businessId = await getOwnedBusinessId(citire("produse.import"), magazinCerut, supabase, user.id);
  if (!businessId) return { error: "Magazin negasit" };

  const admin = createAdminClient();
  const { data: job } = await admin
    .from("product_imports")
    .select("id, business_id, source, file_url")
    .eq("id", importId)
    .single();
  if (!job || job.business_id !== businessId || !job.file_url) return { error: "Import negasit" };

  let products: StagedProduct[];
  try {
    const parsed = parseCsv(await fetchRawCsv(job.file_url));
    /* Ghilimea rupta se opreste aici: `rows` e gol, deci fara verificare importul
       ar merge mai departe pe zero produse si ar parea ca fisierul era gol. */
    if (parsed.parseError) return { error: parsed.parseError };
    products = toStagedProducts(job.source as ImportSource, parsed, mapping, options);
  } catch {
    return { error: "Nu am putut reinterpreta fisierul" };
  }

  const [cats, { count }, abonamentulMagazinuluiAcesta] = await Promise.all([
    // Windowed past the 1000-row PostgREST cap so "categorii noi" counts stay
    // correct for stores with big imported taxonomies.
    fetchAllRowsStrict("import.validate.categories", (from, to) =>
      supabase.from("categories").select("id, name").eq("business_id", businessId).order("id").range(from, to)
    ),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    /* Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md); testarea are limita Basic. */
    abonamentulMagazinului(supabase, businessId),
  ]);

  const existingCategories = new Set(cats.map((c) => c.name.toLowerCase()));
  const summary = validateStaged(products, {
    existingCategories,
    currentCount: count ?? 0,
    limit: limitaDeProduse(abonamentulMagazinuluiAcesta),
  });

  return { sample: products.slice(0, SAMPLE_SIZE), summary };
}

/** Step 3: stage all rows with the confirmed mapping/options and start importing. */
export async function startImport(
  magazinCerut: string, importId: string,
  mapping: ColumnMapping,
  options: ImportOptions,
): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const businessId = await getOwnedBusinessId("produse.import", magazinCerut, supabase, user.id);
  if (!businessId) return { error: "Magazin negasit" };

  const admin = createAdminClient();
  const { data: job } = await admin
    .from("product_imports")
    .select("id, business_id, source, status, file_url")
    .eq("id", importId)
    .single();
  if (!job || job.business_id !== businessId || !job.file_url) return { error: "Import negasit" };
  if (job.status !== "mapping") return { error: "Importul a fost deja pornit" };

  let products: StagedProduct[];
  try {
    const parsed = parseCsv(await fetchRawCsv(job.file_url));
    /* Ghilimea rupta se opreste aici: `rows` e gol, deci fara verificare importul
       ar merge mai departe pe zero produse si ar parea ca fisierul era gol. */
    if (parsed.parseError) return { error: parsed.parseError };
    products = toStagedProducts(job.source as ImportSource, parsed, mapping, options);
  } catch (e) {
    logError({ action: "startImport.adapt", message: e instanceof Error ? e.message : "adapt failed", businessId, userId: user.id });
    return { error: "Nu am putut interpreta fisierul" };
  }

  if (products.length === 0) return { error: "Nu exista produse de importat" };

  try {
    // Fresh start: clear any rows from a previous attempt on this job.
    await admin.from("product_import_rows").delete().eq("import_id", importId);
    const { total, imagesTotal } = await stageProducts(admin, importId, businessId, products, options.import_images);

    await admin
      .from("product_imports")
      .update({
        status: "importing",
        mapping: mapping as unknown as never,
        options: options as unknown as never,
        totals: { ...EMPTY_TOTALS, total, images_total: imagesTotal } as unknown as never,
        started_at: new Date().toISOString(),
      })
      .eq("id", importId);
  } catch (e) {
    logError({ action: "startImport.stage", message: e instanceof Error ? e.message : "stage failed", businessId, userId: user.id });
    return { error: "Eroare la pregatirea importului" };
  }

  return { ok: true };
}

/** Step 4: advance the import by one chunk (called in a loop by the client). */
export async function processImportChunk(
  magazinCerut: string, importId: string,
): Promise<{ status: ImportStatus; totals: ImportTotals; done: boolean } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const businessId = await getOwnedBusinessId("produse.import", magazinCerut, supabase, user.id);
  if (!businessId) return { error: "Magazin negasit" };

  const admin = createAdminClient();
  const { data: job } = await admin.from("product_imports").select("business_id").eq("id", importId).single();
  if (!job || job.business_id !== businessId) return { error: "Import negasit" };

  try {
    const result = await processImport(admin, importId);
    if (result.done) {
      await cleanupRawFile(importId, admin);
      revalidatePath("/dashboard/products");
    }
    return result;
  } catch (e) {
    logError({ action: "processImportChunk", message: e instanceof Error ? e.message : "process failed", businessId, userId: user.id });
    await admin.from("product_imports").update({ status: "failed", error: "Eroare la procesare", finished_at: new Date().toISOString() }).eq("id", importId);
    return { error: "Eroare la procesarea importului" };
  }
}

/** Read current job status (for resuming the UI / history). */
export async function getImportStatus(
  importId: string,
): Promise<{ status: ImportStatus; totals: ImportTotals } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: job } = await supabase
    .from("product_imports")
    .select("status, totals, business_id")
    .eq("id", importId)
    .single();
  if (!job) return { error: "Import negasit" };
  const { data: magazin } = await magazinulMeuSauNimic(supabase, user.id, job.business_id, citire("produse.import"));
  if (!magazin) return { error: "Import negasit" };

  return {
    status: job.status as ImportStatus,
    totals: { ...EMPTY_TOTALS, ...((job.totals as Partial<ImportTotals>) ?? {}) },
  };
}

export async function cancelImport(magazinCerut: string, importId: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const businessId = await getOwnedBusinessId("produse.import", magazinCerut, supabase, user.id);
  if (!businessId) return { error: "Magazin negasit" };

  const admin = createAdminClient();
  const { data: job } = await admin.from("product_imports").select("business_id, status").eq("id", importId).single();
  if (!job || job.business_id !== businessId) return { error: "Import negasit" };

  await admin
    .from("product_imports")
    .update({ status: "cancelled", finished_at: new Date().toISOString() })
    .eq("id", importId);
  await cleanupRawFile(importId, admin);
  revalidatePath("/dashboard/products");
  return { ok: true };
}

async function cleanupRawFile(importId: string, admin: ReturnType<typeof createAdminClient>): Promise<void> {
  const { data: job } = await admin.from("product_imports").select("file_url").eq("id", importId).single();
  if (job?.file_url) {
    const key = r2KeyFromUrl(job.file_url);
    if (key) deleteFromR2(key).catch(() => {});
    await admin.from("product_imports").update({ file_url: null }).eq("id", importId);
  }
}
