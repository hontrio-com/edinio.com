import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSamedayAwbLabel, type SamedayConfig } from "@/lib/sameday/client";
import { poartaEtichetei } from "@/lib/orders/poarta-eticheta";
import { raspunsEticheta } from "@/lib/orders/raspuns-eticheta";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderId = searchParams.get("orderId");
  const businessId = searchParams.get("businessId");
  const labelType = (searchParams.get("format") ?? "A6") as "A6" | "A4";

  if (!orderId || !businessId) {
    return NextResponse.json({ error: "Parametri lipsa" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "comenzi.vede");
  if (!biz) return NextResponse.json({ error: "Acces interzis" }, { status: 403 });

  /* ⚠ SI STAREA CONTULUI, dupa dovedirea proprietatii. Vezi `poarta-eticheta.ts`. */
  const oprit = await poartaEtichetei(businessId);
  if (oprit) return oprit;

  // Configul se citeste cu service role: vederea public.store_settings nu mai
  // decripteaza pentru `authenticated`, iar cu parola `enc.v1.…` Sameday nu ar mai
  // da eticheta. Service role OCOLESTE RLS — proprietatea magazinului e
  // verificata chiar deasupra.
  const admin = createAdminClient();
  const [{ data: settings }, { data: order }] = await Promise.all([
    admin.from("store_settings").select("sameday_config").eq("business_id", businessId).single(),
    supabase.from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single(),
  ]);

  const config = settings?.sameday_config as SamedayConfig | null;
  if (!config?.enabled) return NextResponse.json({ error: "Sameday nu este configurat" }, { status: 400 });

  const orderData = order as typeof order & { sameday_awb_number?: string | null };
  if (!orderData?.sameday_awb_number) return NextResponse.json({ error: "AWB negasit" }, { status: 404 });

  try {
    const pdfBuffer = await getSamedayAwbLabel(config, orderData.sameday_awb_number, labelType);
    const filename = `awb-sameday-${orderData.sameday_awb_number}.pdf`;

    /* ⚠ Trimitea `pdfBuffer.buffer`, adica BLOCUL din spate, nu documentul. Sameday NU a
       fost numit de niciun audit; a iesit la cautarea pe TIPAR, nu pe instantele raportate.
       Regula sta in `raspuns-eticheta.ts`. */
    return raspunsEticheta(pdfBuffer, filename);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
