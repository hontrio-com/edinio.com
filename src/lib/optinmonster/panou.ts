import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Cifrele paginii OptinMonster din panou: cati abonati au venit prin webhook si cand a venit ultimul.
 *
 * Numai pe server si numai dupa ce pagina a hotarat ca omul are voie la magazin: citirea e cu cheia de
 * serviciu, marginita la `business_id`.
 *
 * ⚠ O citire cazuta nu strica pagina: cifrele lipsesc (`null`), iar restul paginii se arata.
 */
export type DatePanouOM = {
  abonati: { total: number; ultimul: string | null } | null;
};

export async function datePanouOptinMonster(businessId: string): Promise<DatePanouOM> {
  try {
    const admin = createAdminClient();
    const [numar, ultim] = await Promise.all([
      admin.from("page_form_submissions").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("data->>optinmonster", "true"),
      admin.from("page_form_submissions").select("created_at")
        .eq("business_id", businessId).eq("data->>optinmonster", "true")
        .order("created_at", { ascending: false }).limit(1),
    ]);
    if (numar.error || ultim.error) return { abonati: null };
    return { abonati: { total: numar.count ?? 0, ultimul: ultim.data?.[0]?.created_at ?? null } };
  } catch {
    return { abonati: null };
  }
}
