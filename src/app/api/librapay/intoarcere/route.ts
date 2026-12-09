import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { campuriDinCerere } from "@/lib/librapay/primire";
import { primesteMesajulLibrapay } from "@/lib/librapay/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Unde se intoarce clientul de pe pagina LibraPay (`BACKREF`). LibraPay il trimite inapoi cu raspunsul platii in
 * adresa (GET; manualul: prin POST numai daca `BACKREF` are deja variabile GET, iar al nostru nu are). Fisa:
 * `docs/plati/LIBRAPAY.md`.
 *
 * ⚠ ADRESA NU E DOVADA: o poate scrie oricine. Dovada e semnatura (`P_SIGN`), verificata cu cheia magazinului platii;
 * raspunsul trece pe ACELASI drum ca notificarea (`primesteMesajulLibrapay`), cu aceleasi garzi. Fara semnatura buna
 * nu se schimba nimic, iar clientul nu afla de aici nici macar id-ul comenzii.
 *
 * ⚠ RASPUNSUL E MEREU O REDIRECTARE 303 (deci un GET, si dupa un POST), fara cache: adresa cu campurile semnate nu
 * ramane in istoric si nu ajunge la paginile magazinului.
 */

export const dynamic = "force-dynamic";

async function primeste(request: NextRequest): Promise<NextResponse> {
  const catre = (adresa: string | URL) => {
    const r = NextResponse.redirect(adresa, 303);
    r.headers.set("Cache-Control", "no-store, max-age=0");
    return r;
  };
  /* Acasa = prima pagina a gazdei pe care s-a intors clientul (magazinul, pe domeniul lui; platforma, altfel). */
  const acasa = () => catre(new URL("/", request.nextUrl.origin));

  if (!rateLimit(`librapay-intoarcere:${clientIp(request)}`, 60, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }

  const { campuri } = await campuriDinCerere(request);
  if (!campuri) return acasa();
  const r = await primesteMesajulLibrapay(createAdminClient(), campuri, "intoarcere");
  return r.catre ? catre(r.catre) : acasa();
}

export async function GET(request: NextRequest) {
  return primeste(request);
}

export async function POST(request: NextRequest) {
  return primeste(request);
}
