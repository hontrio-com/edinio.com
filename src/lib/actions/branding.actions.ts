"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { planulMagazinului } from "@/lib/abonament/magazin";

/**
 * Whether to hide the "Creat cu Edinio" footer credit. Allowed only on a
 * purchased plan (anything except free/trial) AND when the merchant opted in.
 * Public — anonymous storefront visitors call it; returns only a boolean, so no
 * secrets leak. Short-circuits before the plan lookup when the flag is unset.
 */
export async function getEdinioBadgeHidden(businessId: string): Promise<boolean> {
  if (!businessId) return false;
  const admin = createAdminClient();

  const { data: ss } = await admin
    .from("store_settings")
    .select("page_content")
    .eq("business_id", businessId)
    .single();
  const hideFlag = (ss?.page_content as { hide_edinio_badge?: boolean } | null)?.hide_edinio_badge;
  if (!hideFlag) return false;

  /* Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md): un magazin fara abonament nu ascunde insigna. */
  const plan = await planulMagazinului(admin, businessId);
  return plan !== "free" && plan !== "trial";
}
