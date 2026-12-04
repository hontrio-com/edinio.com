import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { logError } from "@/lib/error-logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { alegeInRotatie, magazineConectate } from "@/lib/marketplace/rotatie";
import { scrieDacaNeschimbat } from "@/lib/marketplace/coada-cas";
import { altexGloballyEnabled } from "@/lib/altex/config";
import { COADA, prelucreazaElementul, type ElementAltex } from "@/lib/altex/coada";
import { contextAltex, reconciliazaOfertele, retrageOferteleSterse, verificaAprobarile, type ContextAltex } from "@/lib/altex/oferte";
import { aduComenzileAltex, aduReturuileAltex, trimiteAwburileAltex, urcaFacturileAltex } from "@/lib/altex/sync";

/**
 * Trecerea integrarii Altex.
 *
 * ⚠ NU e programata singura in `vercel.json`: o porneste ruta comuna `/api/cron/sincronizari-marketplace`, in acelasi
 * minut cu celelalte (costul de memorie Vercel, vezi `lib/cron/impreuna.ts`). Ruta ramane, cu poarta ei.
 *
 *   in fiecare minut     coada ofertelor (`altex_sync_queue`), apoi comenzile, pentru cate `MAGAZINE_COMENZI` magazine;
 *   la cinci minute      AWB-urile si facturile de trimis, ofertele produselor sterse, aprobarile, reconcilierea;
 *   la 30 de minute      retururile.
 *
 * ⚠ BUGETUL SE VERIFICA INAINTEA FIECARUI PAS: ce nu incape se ia la trecerea urmatoare (inchirierea expira singura).
 */
export const maxDuration = 120;

const LOT_COADA = 30;
const BUGET_COADA_MS = 35_000;
const BUGET_TOTAL_MS = 95_000;
const MAGAZINE_COMENZI = 6;
const MAGAZINE_DOCUMENTE = 5;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!altexGloballyEnabled()) return NextResponse.json({ ok: true, oprit: "ALTEX_LIVE=false" });

  const admin = createAdminClient();
  const inceput = Date.now();
  const ramasa = (buget: number) => Date.now() - inceput < buget;
  const { ids: magazine, error } = await magazineConectate(admin, "altex_config");
  if (error) await logError({ action: "altex-sync", message: `magazinele conectate nu s-au putut citi: ${error}`, severity: "warning" });

  const rezultat = { coada: { gata: 0, amanate: 0, abandonate: 0, oprite: 0 }, noi: 0, actualizate: 0, acceptate: 0, awburi: 0, facturi: 0, retururi: 0, cazute: 0 };
  const contexte = new Map<string, ContextAltex | null>();
  const context = async (businessId: string): Promise<ContextAltex | null> => {
    if (!contexte.has(businessId)) contexte.set(businessId, await contextAltex(admin, businessId).catch(() => null));
    return contexte.get(businessId) ?? null;
  };

  /* ── 1. coada ofertelor ── */
  const { data: revendicate, error: eCoada } = await admin.rpc("revendica_din_coada", { p_coada: COADA, p_limita: LOT_COADA });
  if (eCoada) {
    await logError({ action: "altex-sync", severity: "critical", message: `coada nu s-a putut revendica: ${eCoada.message}` });
    rezultat.cazute++;
  } else {
    const pe = new Map<string, ElementAltex[]>();
    for (const el of (revendicate ?? []) as unknown as ElementAltex[]) {
      if (!pe.has(el.business_id)) pe.set(el.business_id, []);
      pe.get(el.business_id)!.push(el);
    }
    for (const [businessId, elemente] of pe) {
      const ctx = await context(businessId);
      if (!ctx) {
        /* Deconectat sau cu cheile refuzate: elementele asteapta (o ora), nu se pierd. La reconectare pleaca. */
        for (const el of elemente) {
          await scrieDacaNeschimbat(admin, COADA, el, { revendicat_pana: null, next_retry_at: new Date(Date.now() + 60 * 60_000).toISOString(), last_error: "Altex nu e conectat sau cheile au fost refuzate." });
        }
        continue;
      }
      for (const el of elemente) {
        if (!ramasa(BUGET_COADA_MS)) break;
        const s = await prelucreazaElementul(admin, ctx, el);
        if (s === "gata") rezultat.coada.gata++;
        else if (s === "amanat") rezultat.coada.amanate++;
        else if (s === "abandonat") rezultat.coada.abandonate++;
        else { rezultat.coada.oprite++; contexte.set(businessId, null); break; }
      }
    }
  }

  if (magazine.length === 0) return NextResponse.json({ ok: rezultat.cazute === 0, magazine: 0, ...rezultat });

  /* ── 2. comenzile ── */
  for (const businessId of alegeInRotatie(magazine, MAGAZINE_COMENZI)) {
    if (!ramasa(BUGET_TOTAL_MS)) break;
    try {
      const ctx = await context(businessId);
      if (!ctx) continue;
      const r = await aduComenzileAltex(admin, ctx, inceput);
      rezultat.noi += r.noi;
      rezultat.actualizate += r.actualizate;
      rezultat.acceptate += r.acceptate;
    } catch (e) {
      rezultat.cazute++;
      await logError({ action: "altex-sync", message: `comenzile magazinului au cazut: ${e instanceof Error ? e.message : String(e)}`, businessId, severity: "warning" });
    }
  }

  /* ── 3. documentele, retragerile, aprobarile, la cinci minute ── */
  const minut = new Date(inceput).getMinutes();
  if (minut % 5 === 3) {
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_DOCUMENTE, 5)) {
      if (!ramasa(BUGET_TOTAL_MS)) break;
      try {
        const ctx = await context(businessId);
        if (!ctx) continue;
        rezultat.awburi += await trimiteAwburileAltex(admin, ctx);
        if (ramasa(BUGET_TOTAL_MS)) rezultat.facturi += await urcaFacturileAltex(admin, ctx);
        if (ramasa(BUGET_TOTAL_MS)) await retrageOferteleSterse(admin, ctx);
        if (ramasa(BUGET_TOTAL_MS)) await reconciliazaOfertele(admin, ctx);
        if (ramasa(BUGET_TOTAL_MS)) await verificaAprobarile(admin, ctx);
        if (minut % 30 === 3 && ramasa(BUGET_TOTAL_MS)) rezultat.retururi += await aduReturuileAltex(admin, ctx, inceput);
      } catch (e) {
        rezultat.cazute++;
        await logError({ action: "altex-sync", message: `documentele magazinului au cazut: ${e instanceof Error ? e.message : String(e)}`, businessId, severity: "warning" });
      }
    }
  }

  return NextResponse.json({ ok: rezultat.cazute === 0, magazine: magazine.length, ...rezultat, durata_ms: Date.now() - inceput });
}
