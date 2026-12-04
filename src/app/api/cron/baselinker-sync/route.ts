import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { logError } from "@/lib/error-logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { alegeInRotatie, magazineConectate } from "@/lib/marketplace/rotatie";
import { baselinkerGloballyEnabled } from "@/lib/baselinker/config";
import {
  aplicaStoculDinBaseLinker, contextBaseLinker, legaProdusele, oglindaComenzilor, plasaEvidentei, trimiteComenzile, type ContextBaseLinker,
} from "@/lib/baselinker/sync";

/**
 * Trecerea integrarii BaseLinker.
 *
 * ⚠ NU e programata singura in `vercel.json`: o porneste ruta comuna `/api/cron/sincronizari-marketplace`, in acelasi
 * minut cu celelalte (costul de memorie Vercel, vezi `lib/cron/impreuna.ts`). Ruta ramane, cu poarta ei.
 *
 *   in fiecare minut     comenzile de trimis, pentru cate `MAGAZINE_COMENZI` magazine;
 *   la doua minute       oglinda (jurnalul lor si recitirea comenzilor trimise);
 *   la cinci minute      stocul produselor legate;
 *   la zece minute       legarea produselor, pentru magazinele legate acum mai mult de o zi, si plasa evidentei
 *                        (comenzile stampilate fara rand, care altfel n-ar fi plecat niciodata).
 *
 * ⚠ COTA LOR (100 de cereri pe minut, pe cont) o pazeste clientul (`maiAvemCereri`); bugetul de timp se verifica
 * inaintea fiecarui pas, iar ce nu incape se ia la trecerea urmatoare.
 */
export const maxDuration = 120;

const BUGET_TOTAL_MS = 95_000;
const MAGAZINE_COMENZI = 6;
const MAGAZINE_OGLINDA = 4;
const MAGAZINE_STOC = 3;
const MAGAZINE_LEGARE = 2;
const LEGARE_LA_MS = 24 * 3600_000;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!baselinkerGloballyEnabled()) return NextResponse.json({ ok: true, oprit: "BASELINKER_LIVE=false" });

  const admin = createAdminClient();
  const inceput = Date.now();
  const ramasa = () => Date.now() - inceput < BUGET_TOTAL_MS;
  const { ids: magazine, error } = await magazineConectate(admin, "baselinker_config");
  if (error) await logError({ action: "baselinker-sync", message: `magazinele conectate nu s-au putut citi: ${error}`, severity: "warning" });

  const rezultat = { trimise: 0, refuzate: 0, amanate: 0, citite: 0, stoc: 0, legate: 0, reparate: 0, cazute: 0 };
  if (magazine.length === 0) return NextResponse.json({ ok: true, magazine: 0, ...rezultat });

  const contexte = new Map<string, ContextBaseLinker | null>();
  const context = async (businessId: string): Promise<ContextBaseLinker | null> => {
    if (!contexte.has(businessId)) contexte.set(businessId, await contextBaseLinker(admin, businessId).catch(() => null));
    const ctx = contexte.get(businessId) ?? null;
    /* Tokenul refuzat la un pas anterior al aceleiasi treceri: pasii urmatori nu mai suna. */
    return ctx && !ctx.config.needs_reconnect ? ctx : null;
  };
  const pas = async (businessId: string, nume: string, lucru: (ctx: ContextBaseLinker) => Promise<void>) => {
    if (!ramasa()) return;
    try {
      const ctx = await context(businessId);
      if (ctx) await lucru(ctx);
    } catch (e) {
      rezultat.cazute++;
      await logError({ action: "baselinker-sync", message: `${nume} au cazut: ${e instanceof Error ? e.message : String(e)}`, businessId, severity: "warning" });
    }
  };

  /* ── 1. comenzile de trimis ── */
  for (const businessId of alegeInRotatie(magazine, MAGAZINE_COMENZI)) {
    await pas(businessId, "comenzile", async (ctx) => {
      const r = await trimiteComenzile(admin, ctx);
      rezultat.trimise += r.trimise;
      rezultat.refuzate += r.refuzate;
      rezultat.amanate += r.amanate;
    });
  }

  const minut = new Date(inceput).getMinutes();
  /* ── 2. oglinda, la doua minute ── */
  if (minut % 2 === 1) {
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_OGLINDA, 2)) {
      await pas(businessId, "oglinda comenzilor", async (ctx) => { rezultat.citite += await oglindaComenzilor(admin, ctx); });
    }
  }
  /* ── 3. stocul, la cinci minute ── */
  if (minut % 5 === 2) {
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_STOC, 5)) {
      await pas(businessId, "stocul", async (ctx) => { rezultat.stoc += (await aplicaStoculDinBaseLinker(admin, ctx)).schimbate; });
    }
  }
  /* ── 4. plasa evidentei si legarea produselor, la zece minute ── */
  if (minut % 10 === 7) {
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_COMENZI, 10)) {
      await pas(businessId, "plasa evidentei", async (ctx) => { rezultat.reparate += await plasaEvidentei(admin, ctx); });
    }
    for (const businessId of alegeInRotatie(magazine, MAGAZINE_LEGARE, 10)) {
      await pas(businessId, "legarea produselor", async (ctx) => {
        if (!ctx.config.inventory_id || Date.now() - (Date.parse(ctx.config.legare_la ?? "") || 0) < LEGARE_LA_MS) return;
        const r = await legaProdusele(admin, ctx);
        if ("error" in r) throw new Error(r.error);
        rezultat.legate += r.legate;
      });
    }
  }

  return NextResponse.json({ ok: rezultat.cazute === 0, magazine: magazine.length, ...rezultat, durata_ms: Date.now() - inceput });
}
