import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createClient } from "@supabase/supabase-js";
import { listAllAuthUsers } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { sendAutomationEmail } from "@/lib/email-automations";
import { ruleazaEmailurileAutomate } from "@/lib/emailuri-automate/rulare";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): cron: lucru pe loturi, cat plafonul platformei. */
export const maxDuration = 300;

// Verify cron secret to prevent unauthorized calls
function verifyCron(req: NextRequest): boolean {
  // Vezi src/lib/cron-auth.ts: varianta de dinainte trecea cand CRON_SECRET
  // lipsea din mediu (undefined === undefined).
  return verificaCron(req);
}

/*
 * Cine primeste ce e-mail, si o singura data: `lib/emailuri-automate/rulare.ts`. Ruta doar verifica cine cheama si
 * ii da miezului uneltele adevarate (baza, ceasul, utilizatorii, expeditorul).
 *
 * `?simulare=1` (cu acelasi secret de cron): numara ce ar pleca, fara sa scrie si fara sa trimita nimic.
 */
export async function GET(req: NextRequest) {
  if (!verifyCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const doarSimuleaza = req.nextUrl.searchParams.get("simulare") === "1";
  const rezultat = await ruleazaEmailurileAutomate({
    admin,
    acum: new Date(),
    utilizatori: await listAllAuthUsers(admin),
    trimite: sendAutomationEmail,
    noteazaEroare: logError,
    doarSimuleaza,
  });

  if (!rezultat.ok) {
    const mesaj = rezultat.motiv === "abonamente" ? "subscriptions unavailable" : "counts unavailable";
    return NextResponse.json({ error: mesaj }, { status: 500 });
  }
  if (doarSimuleaza) {
    const deTrimis = rezultat.deTrimis ?? {};
    const total = Object.values(deTrimis).reduce((suma, n) => suma + n, 0);
    return NextResponse.json({ ok: true, simulare: true, processed: rezultat.procesati, wouldSend: total, deTrimis });
  }
  return NextResponse.json({ ok: true, processed: rezultat.procesati, sent: rezultat.trimise });
}
