import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkCredit } from "@/lib/smso";
import type { SmsoConfig } from "@/lib/smso";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): cerere scurta. */
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  const businessId = req.nextUrl.searchParams.get("businessId");
  if (!businessId) return NextResponse.json({ error: "businessId lipsa" }, { status: 400 });

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "sms.vede");
  if (!biz) return NextResponse.json({ error: "Acces interzis" }, { status: 403 });

  // Cheia pleaca spre SMSO, deci trebuie sa fie in CLAR: vederea `store_settings`
  // nu mai decripteaza pentru `authenticated`, iar cu clientul utilizatorului
  // aici ar ajunge sirul `enc.v1.…` si SMSO ar raspunde „neautorizat".
  // Service role ocoleste RLS — dreptul asupra magazinului e verificat exact
  // deasupra (`businesses.user_id = user.id`, 403 daca nu e al lui).
  const { data: settings } = await createAdminClient()
    .from("store_settings").select("smso_config").eq("business_id", businessId).single();
  const config = settings?.smso_config as SmsoConfig | null;
  if (!config?.api_key) return NextResponse.json({ error: "SMSO nu este configurat." }, { status: 400 });

  const result = await checkCredit(config.api_key);
  if ("error" in result) return NextResponse.json(result, { status: 400 });

  return NextResponse.json(result);
}
