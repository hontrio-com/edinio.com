import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { undeMergeClientulIntorsDeLaGp } from "@/lib/gpwebpay/intoarcere";
import { OCTETI_MAXIMI_RASPUNS_GP } from "@/lib/gpwebpay/raspuns";

/**
 * Unde se intoarce clientul de pe pagina GP webpay (`URL` din formular), cu raspunsul semnat de GPE: prin adresa (GET,
 * cum spune specificatia) ori prin formular (POST). Raspunsul se verifica, se tine minte, starea platii se intreaba
 * la serviciul web (cand se poate) si omul merge pe pagina de confirmare. Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ⚠ ADRESA NU E DOVADA. Plata se gaseste dupa id-ul NOSTRU din cale; raspunsul se crede numai verificat (`DIGEST` si
 * `DIGEST1` cu certificatul GPE salvat), si numai pentru plata din cale (`lib/gpwebpay/intoarcere.ts`).
 *
 * ⚠ OCTETII SE DAU MAI DEPARTE ASA CUM AU AJUNS AICI: semnatura e peste octeti, nu peste text. Partea de dupa `?`
 * (GET) ori corpul (POST), cel mult 64 KB; unul mai lung nu se citeste ca raspuns. Corpul ajunge neatins; adresa nu:
 * Next o reface ca UTF-8 inainte de ruta, deci diacriticele unui `RESULTTEXT` in Windows-1250 (cum le trimite GPE prin
 * adresa) ajung U+FFFD, iar raspunsul acela nu se mai poate verifica (`lib/gpwebpay/raspuns.ts`, „OCTETI, NU TEXT”).
 *
 * ⚠ GET SI POST, MEREU CU 303: un POST redirectat cu 307 ar ajunge tot ca POST pe pagina de confirmare, care nu-l
 * primeste. Cu 303 browserul trece pe GET in ambele cazuri.
 *
 * ⚠ UN PLAFON PE ADRESA (60 pe minut, ca la eGenius) si unul pe plata, durabil (in `undeMergeClientulIntorsDeLaGp`):
 * fiecare intoarcere poate intreba serviciul web, cu cheile magazinului.
 *
 * ⚠ AICI E NUMAI POARTA: plafonul, id-ul din cale, octetii, clientul de sistem si redirectarea.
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
  return intoarcere(request, ctx, "adresa");
}

export async function POST(request: NextRequest, ctx: Context) {
  return intoarcere(request, ctx, "corp");
}

/** Partea de dupa `?`, asa cum a venit (codarea procentuala se desface in `desfaCampurileGp`). */
function dinAdresa(request: NextRequest): Uint8Array {
  return Buffer.from(request.nextUrl.search.replace(/^\?/, ""), "latin1");
}

/**
 * Corpul unui POST, ca octeti. Unul mai lung decat poate fi un raspuns GPE nu se citeste intreg: se da mai departe
 * un sir prea lung, pe care `desfaCampurileGp` il refuza. Fara corp, raspunsul poate fi totusi in adresa.
 */
async function dinCorp(request: NextRequest): Promise<Uint8Array> {
  const declarat = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declarat) && declarat > OCTETI_MAXIMI_RASPUNS_GP) return new Uint8Array(OCTETI_MAXIMI_RASPUNS_GP + 1);
  let corp: Uint8Array;
  try {
    corp = new Uint8Array(await request.arrayBuffer());
  } catch {
    corp = new Uint8Array(0);
  }
  return corp.length > 0 ? corp : dinAdresa(request);
}

async function intoarcere(request: NextRequest, ctx: Context, prin: "adresa" | "corp"): Promise<NextResponse> {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim() || request.nextUrl.origin;
  const acasa = () => catre(new URL("/", baseUrl));
  if (!rateLimit(`gpwebpay-intoarcere:${clientIp(request)}`, 60, 60_000)) {
    return new NextResponse("Prea multe incercari. Asteapta un minut si incearca din nou.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const octeti = prin === "adresa" ? dinAdresa(request) : await dinCorp(request);
  const adresa = await undeMergeClientulIntorsDeLaGp(createAdminClient(), idPlata, { octeti, prin });
  return adresa ? catre(adresa) : acasa();
}
