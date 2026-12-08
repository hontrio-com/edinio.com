import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { undeMergeClientulIntorsDeLaIng } from "@/lib/ingwebpay/intoarcere";

/**
 * Unde se intoarce clientul de pe pagina ING WebPay (`returnUrl`). Starea platii se INTREABA la ING (cu datele de
 * acces ale magazinului), se aplica pe acelasi drum ca la cron, si omul merge pe pagina de confirmare.
 *
 * ⚠ ADRESA NU E DOVADA. Plata se gaseste dupa id-ul NOSTRU din cale; orice parametru adaugat de banca ori de
 * altcineva (`orderId`, `status`) nu se citeste deloc: adresa o poate scrie oricine. Hotaraste numai ce raspunde ING.
 *
 * ⚠ ING NU TRIMITE NOTIFICARI: intoarcerea asta si cronul sunt singurele drumuri pe care o plata facuta ajunge pe
 * comanda. Daca aici nu se poate afla nimic (ING nu raspunde), cronul intreaba din nou in cel mult zece minute.
 *
 * ⚠ GET SI POST, MEREU CU 303. Ghidul nu spune cum trimite banca omul inapoi; platforma ei (aceeasi ca la BT iPay)
 * o face cu o redirectare obisnuita, dar nemasurat la ING. Un POST primit aici si redirectat cu 307 ar ajunge tot ca
 * POST pe pagina de confirmare, care nu-l primeste: cu 303 browserul trece pe GET in ambele cazuri. Corpul unui POST
 * nu se citeste (aceeasi regula: hotaraste numai ce raspunde ING).
 *
 * ⚠ AICI E NUMAI POARTA: id-ul din cale, clientul de sistem si redirectarea. Ce se citeste, ce se intreaba la banca si
 * unde merge omul se hotaraste in `lib/ingwebpay/intoarcere.ts`, ca sa poata fi rulat in probe.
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
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();

  const adresa = await undeMergeClientulIntorsDeLaIng(createAdminClient(), idPlata);
  return adresa ? catre(adresa) : acasa();
}
