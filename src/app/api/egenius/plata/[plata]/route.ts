import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { ceArataPunteaEgenius } from "@/lib/egenius/punte";

/**
 * Pagina-punte a unei plati UniCredit eGenius: incarca biblioteca de plata a bancii, ii da sesiunea platii si duce
 * clientul pe pagina bancii. Aici ajunge clientul de la `/api/egenius/start`. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠ PAGINA SE HOTARASTE LA FIECARE DESCHIDERE, din starea de ACUM a platii, a comenzii si a configurarii (vezi
 * `lib/egenius/punte.ts`): nu se da pentru o plata inchisa, o comanda platita, anulata ori modificata intre timp, iar
 * o pagina redeschisa intreaba intai banca. Altfel omul merge la ruta de intoarcere, care intreaba banca si hotaraste.
 *
 * ⚠ NU SE TINE IN NICIUN CACHE (`no-store`): poarta sesiunea platii.
 *
 * ⚠ FARA O REGULA PROPRIE DE SECURITATE in `next.config.ts`: politica generala ingaduie deja scripturi `https:`
 * (biblioteca bancii) si scripturi in pagina, iar biblioteca nu trimite formulare (duce omul la banca schimband
 * adresa), deci `form-action` nu o atinge.
 *
 * ⚠ AICI E NUMAI POARTA: id-ul din cale, clientul de sistem si raspunsul.
 */

export const dynamic = "force-dynamic";
/* O pagina redeschisa intreaba banca: un apel de cel mult 25 de secunde, apoi scrierile lui. */
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FARA_CACHE = "no-store, max-age=0";
const ANTETE_PAGINA = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": FARA_CACHE,
  "X-Robots-Tag": "noindex, nofollow",
};

/** Redirectarea omului: 303 si fara cache. */
function catre(adresa: string | URL): NextResponse {
  const r = NextResponse.redirect(adresa, 303);
  r.headers.set("Cache-Control", FARA_CACHE);
  return r;
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ plata: string }> }) {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim() || request.nextUrl.origin;
  const acasa = () => catre(new URL("/", baseUrl));
  if (!rateLimit(`egenius-punte:${clientIp(request)}`, 30, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": FARA_CACHE },
    });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const r = await ceArataPunteaEgenius(createAdminClient(), idPlata, {
    cuParametri: request.nextUrl.search.length > 1,
    indicator: request.nextUrl.searchParams.get("resultIndicator"),
  });
  switch (r.fel) {
    case "pagina":
      return new NextResponse(r.html, { status: 200, headers: ANTETE_PAGINA });
    case "indisponibila":
      return new NextResponse(r.html, { status: 503, headers: ANTETE_PAGINA });
    case "intoarcere":
      return catre(r.adresa);
    case "acasa":
      return acasa();
  }
}
