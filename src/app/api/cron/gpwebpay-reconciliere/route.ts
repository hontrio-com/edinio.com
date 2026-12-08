import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconciliazaGp } from "@/lib/gpwebpay/reconciliere";

/**
 * Reconcilierea BCR GP webpay, din zece in zece minute (`vercel.json`). Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ⚠ AICI E NUMAI POARTA: secretul de cron si clientul de sistem. Trecerile (platile cu semn, cele deschise, cele
 * incasate si nemarcate, cele cu suma intoarsa nestiuta, cele inchise fara bani, paza banilor intorsi, si ce cere un
 * magazin fara serviciu web) stau in `lib/gpwebpay/reconciliere.ts`, ca sa poata fi rulate in probe.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 120;
/* O intrebare e un singur apel de cel mult 25 de secunde, apoi scrierile ei: ultima porneste cu loc sa se termine. */
const BUGET_MS = maxDuration * 1000 - 40_000;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const r = await reconciliazaGp(createAdminClient(), { bugetMs: BUGET_MS });
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: citirea picata raspunde 503, nu „nimic de facut”. */
  return NextResponse.json(r, { status: r.ok ? 200 : 503 });
}
