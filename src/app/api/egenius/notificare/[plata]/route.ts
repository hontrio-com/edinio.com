import { NextRequest, NextResponse, after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { primesteNotificareaEgenius } from "@/lib/egenius/notificare";

/**
 * Notificarile UniCredit eGenius („Webhook”) despre o plata. Adresa e data bancii la pornirea platii
 * (`order.notificationUrl`), numai cand magazinul are secretul notificarilor salvat. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠ NOTIFICAREA E NUMAI UN SEMNAL: corpul ei nu se citeste. O cerere care poarta secretul magazinului pune pe plata
 * semnul „de intrebat”; dupa raspuns se INTREABA banca si se aplica raspunsul ei (`lib/egenius/notificare.ts`).
 *
 * ═══ CE RASPUNDE ═══
 *
 *   200   semnul e scris. Banca socoteste livrarea reusita (ghidul: un 200 primit in doua secunde); intrebarea catre
 *         banca se face DUPA raspuns (`after`), iar daca nu afla nimic, cronul o reia la rularea urmatoare;
 *   401   id-ul din cale nu e al unei plati de la noi, magazinul nu asteapta notificari, ori secretul nu se potriveste.
 *         Acelasi raspuns in toate cazurile: nu spune daca plata exista;
 *   429   prea multe cereri de la aceeasi adresa;
 *   503   baza n-a raspuns: banca reia (de cel mult 20 de ori in trei zile).
 *
 * ⚠ AICI E NUMAI POARTA: id-ul din cale, antetele, clientul de sistem si raspunsul.
 */

export const dynamic = "force-dynamic";
/* Dupa raspuns: o intrebare la banca de cel mult 25 de secunde, apoi scrierile ei. */
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ANTETE = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" };
const text = (corp: string, status: number) => new NextResponse(corp, { status, headers: ANTETE });

export async function POST(request: NextRequest, ctx: { params: Promise<{ plata: string }> }) {
  if (!rateLimit(`egenius-notificare:${clientIp(request)}`, 240, 60_000)) return text("prea multe cereri", 429);
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return text("neautorizat", 401);

  const r = await primesteNotificareaEgenius(createAdminClient(), idPlata, {
    secret: request.headers.get("x-notification-secret"),
    id: request.headers.get("x-notification-id"),
    incercare: request.headers.get("x-notification-attempt"),
  });
  if (r.fel === "neautorizata") return text("neautorizat", 401);
  if (r.fel === "reincearca") return text("reincearca", 503);
  after(r.dupa);
  return text("primit", 200);
}
