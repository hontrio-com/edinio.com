import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { pornestePlataViva } from "@/lib/viva/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Porneste plata Viva a unei comenzi: creeaza comanda de plata la Viva si intoarce adresa paginii Smart Checkout
 * (`redirectUrl`). Clientul se intoarce la `/api/viva/intoarcere/<succes|esec>` (caile sursei de plata), iar
 * notificarile vin la `/api/viva/notificare/<magazin>`. Fisa: `docs/plati/VIVA.md`.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  /*
   * Ruta e publica si nu cere sesiune (ca la ceilalti procesatori). Doua linii: rafala pe IP, fara baza, si plafonul
   * DURABIL pe comanda, singurul care tine intre instante.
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
  const orderId = typeof corp.orderId === "string" ? corp.orderId : "";
  const businessId = typeof corp.businessId === "string" ? corp.businessId : "";
  if (!UUID.test(orderId) || !UUID.test(businessId)) {
    return NextResponse.json({ error: "Missing orderId or businessId" }, { status: 400 });
  }

  const ip = clientIp(request);
  const r = await pornestePlataViva(createAdminClient(), { orderId, businessId, ip: ip === "unknown" ? null : ip });
  if (r.ok) return NextResponse.json({ redirectUrl: r.adresa });
  return NextResponse.json({ error: r.mesaj }, { status: r.status });
}
