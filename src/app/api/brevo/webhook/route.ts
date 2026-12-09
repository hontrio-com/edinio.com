import { NextRequest, NextResponse } from "next/server";
import { clientPentruIntrari } from "@/lib/supabase/admin";
import { motivDeSuprimare } from "@/lib/brevo";
import { magazinulSecretului } from "@/lib/intrari/magazinul-secretului";
import { cuLoc, mesajPierdut } from "@/lib/intrari/locuri";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

// Brevo calls this on the account-level marketing events we registered (`registerWebhook`:
// `unsubscribed`, `hardBounce`, `spam`). Payload is JSON: `{ "event": "unsubscribe",
// "email": "...", ... }`. The per-store secret in the query string identifies the business
// (Brevo does not sign webhooks). We always answer 200 so Brevo never retry-storms us.
//
// ⚠ 09.12.2026 (valul Google Merchant din 08.12): magazinul vine din memoria instantei
// (`magazinulSecretului`), nu din vederea care decripteaza configurarea tuturor magazinelor la fiecare
// eveniment. Peste 20 de cereri in lucru pe instanta, restul primesc tot 200, pe loc, fara baza. Caderile
// raspund tot 200, ca inainte, dar acum lasa un rand in jurnal. Vezi src/lib/intrari/locuri.ts.

function ok() { return NextResponse.json({ ok: true }); }

async function handle(req: NextRequest): Promise<NextResponse> {
  const secret = new URL(req.url).searchParams.get("secret");
  if (!secret) return ok();

  const admin = clientPentruIntrari();
  let businessId: string | null;
  try {
    businessId = await magazinulSecretului(admin, "brevo_config", secret);
  } catch (e) {
    mesajPierdut("brevo/webhook", "magazinul nu s-a putut cauta", e instanceof Error ? e.message : String(e));
    return ok();
  }
  if (!businessId) return ok();

  // Brevo sends JSON; fall back to urlencoded just in case.
  const raw = await req.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(raw);
  } catch {
    try {
      const params = new URLSearchParams(raw);
      params.forEach((v, k) => { payload[k] = v; });
    } catch { /* ignore */ }
  }

  const email = String(payload["email"] ?? "").trim().toLowerCase();
  if (!email) return ok();

  const motiv = motivDeSuprimare(String(payload["event"] ?? ""));
  if (motiv) {
    // Record the suppression so we never re-add this contact (survives list changes).
    const { error } = await admin
      .from("brevo_suppressions")
      .upsert({ business_id: businessId, email, reason: motiv }, { onConflict: "business_id,email" });
    if (error) mesajPierdut("brevo/webhook", "suprimarea nu s-a putut scrie", error.message);
  }
  return ok();
}

export async function POST(req: NextRequest) {
  return cuLoc("brevo-webhook", 20, async () => {
    try { return await handle(req); } catch { return ok(); }
  }, { plin: ok });
}

// Brevo may validate the endpoint with a GET.
export async function GET() { return ok(); }
