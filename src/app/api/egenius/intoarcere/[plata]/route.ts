import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { adusDinAdresa, undeMergeClientulIntorsDeLaEgenius } from "@/lib/egenius/intoarcere";

/**
 * Unde se intoarce clientul de pe pagina UniCredit eGenius (`returnUrl`, `cancelUrl` si `timeoutUrl` sunt toate adresa
 * asta) si unde il trimite pagina-punte cand biblioteca bancii striga o eroare, o renuntare ori timpul depasit. Starea
 * platii se INTREABA la banca (cu datele de acces ale magazinului), se aplica pe acelasi drum ca la cron, si omul
 * merge pe pagina de confirmare. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠ ADRESA NU E DOVADA. Plata se gaseste dupa id-ul NOSTRU din cale. Din parametri se citesc numai `resultIndicator`
 * (pus de banca la o plata reusita), `semnal` si `cauza` (puse de pagina-punte); niciunul nu marcheaza nimic.
 * `resultIndicator` se compara cu cel pastrat la pornire si e folosit numai in directia prudenta (omul caruia pagina
 * bancii i-a spus „reusit” nu e trimis pe pagina cu butonul de reincercare). Hotaraste numai ce raspunde banca.
 *
 * ⚠ GET SI POST, MEREU CU 303. Referinta spune ca banca aduce omul inapoi cu o redirectare (GET, cu
 * `resultIndicator` in adresa), dar nemasurat. Un POST primit aici si redirectat cu 307 ar ajunge tot ca POST pe
 * pagina de confirmare, care nu-l primeste: cu 303 browserul trece pe GET in ambele cazuri. Corpul unui POST nu se
 * citeste.
 *
 * ⚠ UN PLAFON PE ADRESA (60 pe minut, ca la LibraPay): fiecare intoarcere poate intreba banca, cu datele de acces ale
 * magazinului. Un om se intoarce de cateva ori; o rafala de pe aceeasi adresa se opreste aici, inainte de baza.
 *
 * ⚠ AICI E NUMAI POARTA: plafonul, id-ul din cale, parametrii, clientul de sistem si redirectarea. Ce se citeste, ce
 * se intreaba la banca si unde merge omul se hotaraste in `lib/egenius/intoarcere.ts`, ca sa poata fi rulat in probe.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Redirectarea omului: 303 (GET la destinatie, orice metoda a avut cererea) si fara cache. */
function catre(adresa: string | URL): NextResponse {
  const r = NextResponse.redirect(adresa, 303);
  r.headers.set("Cache-Control", "no-store, max-age=0");
  return r;
}

type Context = { params: Promise<{ plata: string }> };

export async function GET(request: NextRequest, ctx: Context) {
  return intoarcere(request, ctx);
}

export async function POST(request: NextRequest, ctx: Context) {
  return intoarcere(request, ctx);
}

async function intoarcere(request: NextRequest, ctx: Context): Promise<NextResponse> {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim() || request.nextUrl.origin;
  const acasa = () => catre(new URL("/", baseUrl));
  if (!rateLimit(`egenius-intoarcere:${clientIp(request)}`, 60, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const adresa = await undeMergeClientulIntorsDeLaEgenius(createAdminClient(), idPlata, adusDinAdresa(request.nextUrl.searchParams));
  return adresa ? catre(adresa) : acasa();
}
