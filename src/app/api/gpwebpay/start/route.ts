import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { pornestePlataGp } from "@/lib/gpwebpay/server";

/**
 * Porneste plata BCR GP webpay a unei comenzi: scrie randul platii si intoarce adresa paginii NOASTRE care trimite
 * formularul semnat la poarta Global Payments (`redirectUrl`, `/api/gpwebpay/plata/<plata>`). Clientul se intoarce la
 * `/api/gpwebpay/intoarcere/<plata>`. Starea platii se afla din raspunsul semnat adus de client si intreband serviciul
 * web (la intoarcere, din cron, din panou). Fisa: `docs/plati/GPWEBPAY.md`.
 */

export const dynamic = "force-dynamic";
/* Pana la patru intrebari despre plati mai vechi (fiecare cu cel mult 25 de secunde) si scrierea platii noi. */
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  /*
   * Ruta e publica si nu cere sesiune (ca la ceilalti procesatori). Doua linii: rafala pe IP, fara baza,
   * si plafonul DURABIL pe comanda (in `pornestePlataGp`), singurul care tine intre instante.
   */
  if (!rateLimit(`pay-start:${clientIp(request)}`, 10, 60_000)) {
    return NextResponse.json(
      { error: "Prea multe incercari de plata. Te rugam asteapta un minut si incearca din nou." },
      { status: 429 },
    );
  }

  let corp: { orderId?: unknown; businessId?: unknown };
  try {
    corp = (await request.json()) as typeof corp;
  } catch {
    return NextResponse.json({ error: "Cerere invalida." }, { status: 400 });
  }
  /* `null` e JSON valid: fara `?.` ar arunca aici (500) in loc sa raspunda 400. */
  const orderId = typeof corp?.orderId === "string" ? corp.orderId : "";
  const businessId = typeof corp?.businessId === "string" ? corp.businessId : "";
  if (!UUID.test(orderId) || !UUID.test(businessId)) {
    return NextResponse.json({ error: "Missing orderId or businessId" }, { status: 400 });
  }

  const r = await pornestePlataGp(createAdminClient(), { orderId, businessId });
  if (r.ok) return NextResponse.json({ redirectUrl: r.adresa });
  return NextResponse.json({ error: r.mesaj }, { status: r.status });
}
