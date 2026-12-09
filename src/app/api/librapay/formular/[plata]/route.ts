import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { formularulPlatiiLibrapay } from "@/lib/librapay/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Pagina care trimite formularul semnat al unei plati la LibraPay (`pay_auth.php`). Aici ajunge clientul de la
 * `/api/librapay/start`; pagina se trimite singura. Fisa: `docs/plati/LIBRAPAY.md`.
 *
 * ⚠ FORMULARUL SE FACE LA FIECARE DESCHIDERE, din starea de ACUM a comenzii si a configurarii (vezi
 * `formularulPlatiiLibrapay`): nu se da pentru o comanda platita, anulata ori modificata intre timp.
 *
 * ⚠ NU SE TINE IN NICIUN CACHE (`no-store`): poarta o semnatura valabila o ora si datele clientului (`DATA_CUSTOM`).
 *
 * ⚠ PAGINA ASTA ARE POLITICA EI DE SECURITATE: `form-action https:` (regula proprie din `next.config.ts`, pusa dupa
 * cea generala). Chrome aplica `form-action` si redirectarii cu care raspunde gazda la trimiterea formularului
 * (masurat), iar cum raspunde `pay_auth.php` nu stim: cu o lista de gazde, o redirectare in alta parte ar fi oprit
 * plata, tacut. Cele doua gazde LibraPay raman si in politica generala, ca plasa. Adresa regulii e chiar calea de
 * aici: daca ruta se muta, se muta si regula (proba `librapay-legat-peste-tot`).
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
  if (!rateLimit(`librapay-formular:${clientIp(request)}`, 30, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const r = await formularulPlatiiLibrapay(createAdminClient(), idPlata);
  if (r.ok) return new NextResponse(r.html, { status: 200, headers: ANTETE_PAGINA });
  if (!r.catre) return acasa();
  const raspuns = NextResponse.redirect(r.catre, 303);
  raspuns.headers.set("Cache-Control", "no-store, max-age=0");
  return raspuns;
}
