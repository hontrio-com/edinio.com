import { NextRequest, NextResponse } from "next/server";
import { clientPentruIntrari } from "@/lib/supabase/admin";
import { magazinulSecretului } from "@/lib/intrari/magazinul-secretului";
import { cuLoc, mesajPierdut } from "@/lib/intrari/locuri";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

// Mailchimp calls this on audience events (we register it for unsubscribe/cleaned/
// subscribe). Payload is form-encoded: `type=unsubscribe&data[email]=...&data[list_id]=...`.
// The per-store secret in the query string identifies the business (Mailchimp does
// not sign webhooks). We always answer 200 so Mailchimp never retry-storms us.
//
// ⚠ 09.12.2026, ca la Brevo: magazinul vine din memoria instantei, peste 20 de cereri in lucru pe instanta
// restul primesc tot 200, pe loc, fara baza, iar caderile raspund tot 200, dar lasa un rand in jurnal.

function ok() { return NextResponse.json({ ok: true }); }

async function parseBody(req: NextRequest): Promise<Record<string, string>> {
  try {
    const fd = await req.formData();
    const o: Record<string, string> = {};
    fd.forEach((v, k) => { o[k] = typeof v === "string" ? v : ""; });
    return o;
  } catch {
    try {
      const params = new URLSearchParams(await req.text());
      const o: Record<string, string> = {};
      params.forEach((v, k) => { o[k] = v; });
      return o;
    } catch { return {}; }
  }
}

async function handle(req: NextRequest): Promise<NextResponse> {
  const secret = new URL(req.url).searchParams.get("secret");
  if (!secret) return ok();

  const admin = clientPentruIntrari();
  let businessId: string | null;
  try {
    businessId = await magazinulSecretului(admin, "mailchimp_config", secret);
  } catch (e) {
    mesajPierdut("mailchimp/webhook", "magazinul nu s-a putut cauta", e instanceof Error ? e.message : String(e));
    return ok();
  }
  if (!businessId) return ok();

  const payload = await parseBody(req);
  const type = (payload["type"] || "").toLowerCase();
  const email = (payload["data[email]"] || "").trim().toLowerCase();
  if (!email) return ok();

  if (type === "unsubscribe" || type === "cleaned") {
    // Record the suppression so we never re-add this contact (survives audience changes).
    const { error } = await admin
      .from("mailchimp_suppressions")
      .upsert({ business_id: businessId, email, reason: payload["data[reason]"] || type }, { onConflict: "business_id,email" });
    if (error) mesajPierdut("mailchimp/webhook", "suprimarea nu s-a putut scrie", error.message);
  } else if (type === "subscribe") {
    // They opted back in — lift any suppression.
    const { error } = await admin.from("mailchimp_suppressions").delete().eq("business_id", businessId).eq("email", email);
    if (error) mesajPierdut("mailchimp/webhook", "suprimarea nu s-a putut ridica", error.message);
  }
  return ok();
}

export async function POST(req: NextRequest) {
  return cuLoc("mailchimp-webhook", 20, async () => {
    try { return await handle(req); } catch { return ok(); }
  }, { plin: ok });
}

// Mailchimp validates the endpoint with a GET when the webhook is created.
export async function GET() { return ok(); }
