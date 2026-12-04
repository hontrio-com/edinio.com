import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { scrieDacaNeschimbat, stergeDacaNeschimbat, type ElementRevendicat } from "@/lib/marketplace/coada-cas";
import { patchAltexConfig } from "./config";
import { trimiteProdusul, type ContextAltex, type OpAltex, type RezultatElement } from "./oferte";

/**
 * Lucratorul cozii `altex_sync_queue`.
 *
 * ═══ CE ARDE INCERCARI SI CE NU ═══
 *
 *   reusit / sarit   elementul se STERGE (numai daca generatia e tot cea revendicata);
 *   trecatoare       nu arde nimic: `pauze + 1` si asteptare crescatoare (1, 2, 5, 10, 30 de minute, apoi orar);
 *   refuz            arde o incercare; dupa `INCERCARI_MAXIME` elementul se ABANDONEAZA (ramane, se vede in panou,
 *                    si se reaprinde la urmatoarea atingere a produsului, prin declansator);
 *   chei             magazinul trece pe `needs_reconnect`; elementul asteapta o ora, fara sa arda nimic.
 */

type Db = SupabaseClient<Database>;

export const COADA = "altex_sync_queue" as const;
export const INCERCARI_MAXIME = 5;

export interface ElementAltex extends ElementRevendicat {
  product_id: string | null;
  offer_id: string;
  op: OpAltex;
  attempts: number;
  pauze: number;
  created_at: string;
}

export type Soarta = "gata" | "amanat" | "abandonat" | "oprit";

const TREPTE_MIN = [1, 2, 5, 10, 30];
export function asteptareaDupaPauze(pauze: number): number {
  return (pauze >= 0 && pauze < TREPTE_MIN.length ? TREPTE_MIN[pauze] : 60) * 60_000;
}

/** Dupa un refuz, se reia mai rar: 10, 20, 40, 80 de minute. */
export function asteptareaDupaRefuz(incercari: number): number {
  return Math.min(8, 2 ** Math.max(0, incercari - 1)) * 10 * 60_000;
}

export async function prelucreazaElementul(admin: Db, ctx: ContextAltex, el: ElementAltex): Promise<Soarta> {
  const productId = el.product_id ?? el.offer_id;
  let r: RezultatElement;
  try {
    r = await trimiteProdusul(admin, ctx, productId, el.op);
  } catch (e) {
    r = { verdict: "trecatoare", mesaj: e instanceof Error ? e.message : String(e) };
  }

  if (!("mesaj" in r)) {
    await stergeDacaNeschimbat(admin, COADA, el);
    return "gata";
  }
  const mesaj = r.mesaj.slice(0, 500);
  if (r.verdict === "chei") {
    await patchAltexConfig(admin, ctx.businessId, { needs_reconnect: true });
    await logError({ action: "altex-sync", message: "Altex a refuzat cheile; integrarea asteapta reconectarea", businessId: ctx.businessId, severity: "error" });
    await scrieDacaNeschimbat(admin, COADA, el, { last_error: mesaj, next_retry_at: new Date(Date.now() + 60 * 60_000).toISOString(), revendicat_pana: null });
    return "oprit";
  }
  if (r.verdict === "trecatoare") {
    await scrieDacaNeschimbat(admin, COADA, el, {
      pauze: el.pauze + 1, last_error: mesaj, revendicat_pana: null,
      next_retry_at: new Date(Date.now() + asteptareaDupaPauze(el.pauze)).toISOString(),
    });
    return "amanat";
  }
  const incercari = el.attempts + 1;
  if (incercari >= INCERCARI_MAXIME) {
    await scrieDacaNeschimbat(admin, COADA, el, { attempts: incercari, last_error: mesaj, abandonat_la: new Date().toISOString(), revendicat_pana: null });
    return "abandonat";
  }
  await scrieDacaNeschimbat(admin, COADA, el, {
    attempts: incercari, last_error: mesaj, revendicat_pana: null,
    next_retry_at: new Date(Date.now() + asteptareaDupaRefuz(incercari)).toISOString(),
  });
  return "amanat";
}
