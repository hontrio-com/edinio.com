import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/utils/rate-limit";
import { logError } from "@/lib/error-logger";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { VEDE_COMENZI_DIN_AFARA } from "@/lib/acces/cerinte";
import { esteChiarPdf } from "@/lib/billing/factura-comenzii";
import { descarcaEtichetaOkazii } from "@/lib/okazii/client";
import { contextOkazii } from "@/lib/okazii/sync";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

/**
 * Eticheta AWB-ului facut prin Okazii (livrarea prin Okazii), adusa de la ei la fiecare cerere.
 *
 * ⚠ NU SE PASTREAZA LA NOI: o cerem de la Okazii cand o cere omul. Asa nu tinem un document cu numele si adresa
 * cumparatorului intr-un depozit, iar eticheta e mereu cea de la ei.
 *
 * ⚠ SE VERIFICA CE A VENIT (`%PDF-`): specificatia lor descrie raspunsul ca un obiect gol, deci forma nu e garantata.
 * Altceva decat un PDF nu se da mai departe ca eticheta.
 */
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refuz(status: number, mesaj: string): NextResponse {
  return NextResponse.json({ error: mesaj }, { status, headers: { "cache-control": "private, no-store" } });
}

export async function GET(req: NextRequest) {
  const businessId = req.nextUrl.searchParams.get("business") ?? "";
  const orderId = req.nextUrl.searchParams.get("comanda") ?? "";
  if (!UUID.test(businessId) || !UUID.test(orderId)) return refuz(400, "Cerere nevalidă.");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return refuz(401, "Neautentificat.");
  if (!rateLimit(`okazii-eticheta:${user.id}`, 30, 60_000)) return refuz(429, "Prea multe cereri. Încearcă din nou peste un minut.");

  const { data: biz, error: eBiz } = await magazinulMeuSauNimic(supabase, user.id, businessId, VEDE_COMENZI_DIN_AFARA);
  if (eBiz) return refuz(503, "Nu s-a putut verifica magazinul. Încearcă din nou.");
  if (!biz) return refuz(404, "Comandă negăsită.");

  const admin = createAdminClient();
  const { data: rand, error: eRand } = await admin.from("okazii_comenzi").select("gdl_cod")
    .eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (eRand) return refuz(503, "Nu s-a putut verifica comanda. Încearcă din nou.");
  const cod = (rand as { gdl_cod?: string | null } | null)?.gdl_cod;
  if (!cod) return refuz(404, "Comanda nu are un AWB făcut prin Okazii.");

  const ctx = await contextOkazii(admin, businessId).catch(() => null);
  if (!ctx) return refuz(409, "Contul Okazii nu e conectat sau cheia a fost refuzată. Reconectează-l.");

  const r = await descarcaEtichetaOkazii(ctx.cheie, cod);
  if (!r.ok) {
    await logError({ action: "okazii/eticheta", message: `eticheta nu s-a putut aduce: ${r.mesaj}`, details: { orderId }, businessId, severity: "warning" });
    return refuz(502, `Okazii nu a dat eticheta: ${r.mesaj}`);
  }
  if (!esteChiarPdf(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength) as ArrayBuffer)) {
    await logError({ action: "okazii/eticheta", message: "raspunsul pentru eticheta nu e un PDF", details: { orderId, octeti: r.data.byteLength }, businessId, severity: "warning" });
    return refuz(502, "Okazii a răspuns, dar nu cu un PDF. Descarcă eticheta din contul Okazii.");
  }
  const copie = new Uint8Array(r.data.byteLength);
  copie.set(r.data);
  return new NextResponse(copie, {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="awb-okazii-${cod.replace(/[^A-Za-z0-9_-]/g, "")}.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
