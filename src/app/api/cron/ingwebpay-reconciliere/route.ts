import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconciliazaIngwebpay } from "@/lib/ingwebpay/reconciliere";

/**
 * Reconcilierea ING WebPay, din zece in zece minute (`vercel.json`). Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ⚠ AICI E NUMAI POARTA: secretul de cron si clientul de sistem. Cele patru treceri (platile deschise, cele inchise
 * fara bani, cele incasate si nemarcate, paza banilor intorsi) stau in `lib/ingwebpay/reconciliere.ts`, ca sa poata
 * fi rulate in probe.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 120;
/* O intrebare poate tine doua apeluri a cate cel mult 25 de secunde: ultima porneste cu loc sa se termine. */
const BUGET_MS = maxDuration * 1000 - 55_000;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const r = await reconciliazaIngwebpay(createAdminClient(), { bugetMs: BUGET_MS });
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: citirea picata raspunde 503, nu „nimic de facut”. */
  return NextResponse.json(r, { status: r.ok ? 200 : 503 });
}
