import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { clientIpFromHeaders, rateLimit } from "@/lib/utils/rate-limit";
import { altexGloballyEnabled, citesteConfigulAltex } from "@/lib/altex/config";
import { cheiaSePotriveste, formaCheii, idProdusDinApel } from "@/lib/altex/aprobare";
import { contextAltex, verificaAprobarile } from "@/lib/altex/oferte";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): cerere scurta. */
export const maxDuration = 30;

/**
 * Apelul Altex la aprobarea sau respingerea unui produs: `POST /api/altex/aprobare/<magazin>/<cheie>`.
 *
 * ⚠ Continutul apelului nu se crede: el doar porneste recitirea AUTENTIFICATA a produsului de la Altex (vezi
 * `lib/altex/aprobare.ts`). Raspunsurile:
 *   404  integrarea oprita, magazin necunoscut, cheie gresita (nedeosebite din afara, dinadins);
 *   429  prea multe apeluri pe aceeasi cheie;
 *   200  primit (si cand recitirea pica: ea se reia oricum la cinci minute, prin cron).
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function raspuns(status: number, corp: Record<string, unknown>): Response {
  return Response.json(corp, { status, headers: { "cache-control": "no-store" } });
}

/** Corpul lor: JSON sau formular; din el se ia doar id-ul produsului. */
async function produsulDinCorp(req: Request): Promise<string | null> {
  const tip = req.headers.get("content-type") ?? "";
  try {
    const text = (await req.text()).slice(0, 10_000);
    if (/json/i.test(tip) || /^\s*[{[]/.test(text)) {
      const j = JSON.parse(text) as Record<string, unknown>;
      return idProdusDinApel(j?.product ?? j?.productId ?? j?.product_id);
    }
    const f = new URLSearchParams(text);
    return idProdusDinApel(f.get("product") ?? f.get("productId") ?? f.get("product_id"));
  } catch {
    return null;
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ magazin: string; cheie: string }> }) {
  const { magazin, cheie } = await params;
  /* Forma cheii INAINTE de orice citire din baza: o cheie care nu e de-a noastra nu costa nimic. */
  if (!altexGloballyEnabled() || !UUID.test(magazin) || !formaCheii(cheie)) return raspuns(404, { error: "Not found" });
  if (!rateLimit(`altex:aprobare:${magazin}:${cheie.slice(0, 24)}`, 60, 60_000)) return raspuns(429, { error: "Too many requests" });
  if (!rateLimit(`altex:aprobare:ip:${clientIpFromHeaders(req.headers)}`, 120, 60_000)) return raspuns(429, { error: "Too many requests" });

  const admin = createAdminClient();
  let config;
  try {
    config = await citesteConfigulAltex(admin, magazin);
  } catch {
    return raspuns(503, { error: "Temporarily unavailable" });
  }
  if (!config?.connected || !cheiaSePotriveste(cheie, config.callback_amprenta)) return raspuns(404, { error: "Not found" });

  const produs = await produsulDinCorp(req);
  try {
    const ctx = await contextAltex(admin, magazin);
    if (ctx) await verificaAprobarile(admin, ctx, 20, produs ?? undefined);
  } catch (e) {
    await logError({ action: "altex/aprobare", message: `recitirea dupa apel a cazut: ${e instanceof Error ? e.message : String(e)}`, businessId: magazin, severity: "warning" });
  }
  return raspuns(200, { ok: true });
}

export async function GET() {
  return raspuns(405, { error: "Method not allowed" });
}
