import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import type { Factura } from "./factura-comenzii";

/**
 * Octetii facturii unei comenzi, de la casa care a emis-o. Pentru urcarea la marketplace (eMAG, Okazii, Altex).
 *
 * ⚠ CELE TREI CASE CARE DAU PDF-UL NUMAI PRIN API (Facturis, Factureaza.ro, easybill) se incarca LENES: importate
 * direct, modulele lor ar intra in pachetul fiecarui cron de marketplace cu tot cu dependintele lor.
 *
 * ⚠ Apelantul verifica INTOTDEAUNA antetul `%PDF-` (`esteChiarPdf`) inainte sa dea octetii mai departe: o adresa
 * care cere autentificare raspunde 200 cu pagina de login.
 */
const MODUL_PDF_PRIN_API = {
  facturis: () => import("@/lib/facturis/server"),
  factureaza: () => import("@/lib/factureaza/server"),
  easybill: () => import("@/lib/easybill/server"),
} as const;

export async function aduPdfFacturii(
  f: Factura, admin: SupabaseClient<Database>, businessId: string,
): Promise<ArrayBuffer | { error: string }> {
  if (f.furnizor === "facturis" || f.furnizor === "factureaza" || f.furnizor === "easybill") {
    const { pdfDocumentAlMagazinului } = await MODUL_PDF_PRIN_API[f.furnizor]();
    return pdfDocumentAlMagazinului(admin, businessId, f.cheie);
  }
  try {
    const r = await fetch(f.url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return { error: `Nu s-a putut descarca factura (${r.status}).` };
    return await r.arrayBuffer();
  } catch {
    return { error: "Eroare de retea la descarcarea facturii." };
  }
}
