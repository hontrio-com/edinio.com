import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { logError } from "@/lib/error-logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { alegeInRotatie, magazineConectate } from "@/lib/marketplace/rotatie";
import { okaziiGloballyEnabled } from "@/lib/okazii/config";
import { aduComenzileOkazii, contextOkazii, trimiteAwburileOkazii, urcaFacturileOkazii } from "@/lib/okazii/sync";

/**
 * Trecerea integrarii Okazii.ro.
 *
 * ⚠ NU e programata singura in `vercel.json`: o porneste, in acelasi minut si in aceeasi rulare, ruta comuna
 * `/api/cron/sincronizari-marketplace` (costul de memorie Vercel, vezi `lib/cron/impreuna.ts`). Ruta ramane, cu poarta
 * ei, si poate fi chemata si direct.
 *
 *   in fiecare minut      comenzile, pentru cate `MAGAZINE_COMENZI` magazine prin rotatie;
 *   la cinci minute       AWB-urile si facturile de trimis la ei, pentru cate `MAGAZINE_DOCUMENTE` magazine.
 *
 * ⚠ Produsele NU trec pe aici: feedul il citesc ei, la intervalul ales in contul Okazii.
 */
export const maxDuration = 120;

const MAGAZINE_COMENZI = 8;
const MAGAZINE_DOCUMENTE = 6;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!okaziiGloballyEnabled()) return NextResponse.json({ ok: true, oprit: "OKAZII_LIVE=false" });

  const admin = createAdminClient();
  const inceput = Date.now();
  const { ids: magazine, error } = await magazineConectate(admin, "okazii_config");
  if (error) {
    await logError({ action: "okazii-sync", message: `magazinele conectate nu s-au putut citi: ${error}`, severity: "warning" });
  }
  if (magazine.length === 0) return NextResponse.json({ ok: true, magazine: 0 });

  let noi = 0, actualizate = 0, awburi = 0, facturi = 0, cazute = 0;

  for (const businessId of alegeInRotatie(magazine, MAGAZINE_COMENZI)) {
    try {
      const ctx = await contextOkazii(admin, businessId);
      if (!ctx) continue;
      const r = await aduComenzileOkazii(admin, ctx, inceput);
      noi += r.noi;
      actualizate += r.actualizate;
    } catch (e) {
      cazute++;
      await logError({ action: "okazii-sync", message: `comenzile magazinului au cazut: ${e instanceof Error ? e.message : String(e)}`, businessId, severity: "warning" });
    }
  }

  if (new Date(inceput).getMinutes() % 5 === 2) {
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_DOCUMENTE, 5)) {
      try {
        const ctx = await contextOkazii(admin, businessId);
        if (!ctx) continue;
        awburi += await trimiteAwburileOkazii(admin, ctx, ctx.config.curieri);
        facturi += await urcaFacturileOkazii(admin, ctx);
      } catch (e) {
        cazute++;
        await logError({ action: "okazii-sync", message: `documentele magazinului au cazut: ${e instanceof Error ? e.message : String(e)}`, businessId, severity: "warning" });
      }
    }
  }

  return NextResponse.json({ ok: cazute === 0, magazine: magazine.length, noi, actualizate, awburi, facturi, cazute });
}
