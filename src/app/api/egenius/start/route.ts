import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { pornestePlataEgenius } from "@/lib/egenius/server";

/**
 * Porneste plata UniCredit eGenius a unei comenzi: cere bancii o sesiune de plata si intoarce adresa paginii NOASTRE
 * de trecere spre banca (`redirectUrl`, pagina-punte `/api/egenius/plata/<plata>`). Clientul se intoarce la
 * `/api/egenius/intoarcere/<plata>`. Starea platii se afla intreband banca (la intoarcere, din cron, la o notificare,
 * din panou). Fisa: `docs/plati/EGENIUS.md`.
 */

export const dynamic = "force-dynamic";
/* Pana la patru intrebari despre plati mai vechi si o pornire, fiecare cu cel mult 25 de secunde. */
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  /*
   * Ruta e publica si nu cere sesiune (ca la ceilalti procesatori). Doua linii: rafala pe IP, fara baza,
   * si plafonul DURABIL pe comanda (in `pornestePlataEgenius`), singurul care tine intre instante.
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

  const r = await pornestePlataEgenius(createAdminClient(), { orderId, businessId });
  if (r.ok) return NextResponse.json({ redirectUrl: r.adresa });
  return NextResponse.json({ error: r.mesaj }, { status: r.status });
}
