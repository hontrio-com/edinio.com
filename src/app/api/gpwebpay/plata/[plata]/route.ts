import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { formularulPlatiiGp } from "@/lib/gpwebpay/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Pagina care trimite formularul semnat al unei plati BCR GP webpay la poarta Global Payments (`order.do`). Aici
 * ajunge clientul de la `/api/gpwebpay/start`; pagina se trimite singura. Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ⚠ FORMULARUL SE DA O SINGURA DATA (vezi `formularulPlatiiGp`): randul platii se revendica in baza, iar o a doua
 * deschidere (reincarcarea, „inapoi” de pe pagina bancii, a doua fila) merge la ruta de intoarcere, care afla ce s-a
 * intamplat. GPE nu primeste de doua ori acelasi numar de plata. Totul se verifica din nou la deschidere: comanda
 * platita, anulata ori modificata intre timp nu primeste formular.
 *
 * ⚠ NU SE TINE IN NICIUN CACHE (`no-store`): poarta o semnatura buna pentru o plata.
 *
 * ⚠ PAGINA ASTA ARE POLITICA EI DE SECURITATE: `form-action https:` (regula proprie din `next.config.ts`, pusa dupa
 * cea generala, ca la LibraPay). `form-action` se aplica si redirectarii cu care raspunde poarta la trimiterea
 * formularului (masurat in Chrome la LibraPay), iar cum raspunde `order.do` nu stim. Cele doua gazde GP webpay raman
 * si in politica generala, ca plasa. Adresa regulii e chiar calea de aici: daca ruta se muta, se muta si regula (proba
 * `gpwebpay-legat-peste-tot`).
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ANTETE_PAGINA = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(request: NextRequest, ctx: { params: Promise<{ plata: string }> }) {
  /* Acasa = prima pagina a gazdei pe care e clientul (magazinul, pe domeniul lui; platforma, altfel). */
  const acasa = () => NextResponse.redirect(new URL("/", request.nextUrl.origin), 303);
  if (!rateLimit(`gpwebpay-plata:${clientIp(request)}`, 30, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const r = await formularulPlatiiGp(createAdminClient(), idPlata);
  if (r.ok) return new NextResponse(r.html, { status: 200, headers: ANTETE_PAGINA });
  /* Baza n-a raspuns: pagina cu „incearca din nou” spre aceeasi adresa (fara cache: altfel ar ramane pagina de eroare). */
  if ("indisponibila" in r) return new NextResponse(r.indisponibila, { status: 503, headers: ANTETE_PAGINA });
  if (!r.catre) return acasa();
  const raspuns = NextResponse.redirect(r.catre, 303);
  raspuns.headers.set("Cache-Control", "no-store, max-age=0");
  return raspuns;
}
