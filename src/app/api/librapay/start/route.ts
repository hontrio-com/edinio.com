import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { pornestePlataLibrapay } from "@/lib/librapay/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Porneste plata LibraPay a unei comenzi: scrie randul platii (cu `ORDER`-ul ei) si intoarce adresa paginii NOASTRE
 * care trimite formularul semnat la LibraPay (`/api/librapay/formular/<plata>`). LibraPay nu are o adresa de plata de
 * dat clientului: plata incepe cand browserul lui trimite formularul. Fisa: `docs/plati/LIBRAPAY.md`.
 *
 * ⚠ ADRESA INTOARSA E RELATIVA: clientul ramane pe gazda pe care e (domeniul magazinului ori platforma), iar pagina
 * formularului pleaca de acolo.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  /*
   * Ruta e publica si nu cere sesiune (ca la ceilalti procesatori). Doua linii: rafala pe IP, fara baza, si plafonul
   * DURABIL pe comanda (in `pornestePlataLibrapay`), singurul care tine intre instante.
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
  const orderId = typeof corp?.orderId === "string" ? corp.orderId : "";
  const businessId = typeof corp?.businessId === "string" ? corp.businessId : "";
  if (!UUID.test(orderId) || !UUID.test(businessId)) {
    return NextResponse.json({ error: "Missing orderId or businessId" }, { status: 400 });
  }

  const r = await pornestePlataLibrapay(createAdminClient(), { orderId, businessId });
  if (r.ok) return NextResponse.json({ redirectUrl: r.adresa });
  return NextResponse.json({ error: r.mesaj }, { status: r.status });
}
