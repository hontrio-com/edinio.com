import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { poartaIntegrarii } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulNumit } = poartaIntegrarii("Stripe");

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  /*
   * Magazinul il numeste pagina, nu cookie-ul (etapa E5 a lucrarii „magazine si roluri”): cu doua file pe doua
   * magazine, deconectarea ar fi scos platile cu cardul din CELALALT magazin. Fara magazin in cerere se merge mai
   * departe doar cand contul are unul singur.
   */
  let cerut: string | null = null;
  try {
    const corp = (await request.json()) as { businessId?: string } | null;
    cerut = typeof corp?.businessId === "string" ? corp.businessId : null;
  } catch { /* fara corp */ }
  const numit = await magazinulNumit(supabase, user.id, cerut, "integrari.administreaza");
  if (numit.fel !== "gasit") return NextResponse.json({ error: "No business found" }, { status: 400 });
  const business = numit.magazin;

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  await admin
    .from("store_settings")
    .update({ stripe_config: null })
    .eq("business_id", business.id);

  return NextResponse.json({ success: true });
}
