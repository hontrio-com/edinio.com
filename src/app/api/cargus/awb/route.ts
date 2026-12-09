import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCargusAwbPdf, type CargusConfig } from "@/lib/cargus";
import { poartaEtichetei } from "@/lib/orders/poarta-eticheta";
import { raspunsEticheta } from "@/lib/orders/raspuns-eticheta";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderId = searchParams.get("orderId");
  const businessId = searchParams.get("businessId");
  const format = searchParams.get("format") === "1" ? 1 : 0;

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
  // decripteaza pentru `authenticated`, iar cu parola `enc.v1.…` Cargus nu ar
  // mai da PDF-ul AWB-ului. Service role OCOLESTE RLS — proprietatea magazinului
  // e verificata chiar deasupra.
  const admin = createAdminClient();
  const [{ data: settings }, { data: order }] = await Promise.all([
    admin.from("store_settings").select("cargus_config").eq("business_id", businessId).single(),
    supabase.from("orders").select("cargus_awb_number").eq("id", orderId).eq("business_id", businessId).single(),
  ]);

  const config = settings?.cargus_config as CargusConfig | null;
  if (!config?.enabled) return NextResponse.json({ error: "Cargus nu este configurat" }, { status: 400 });

  const orderData = order as typeof order & { cargus_awb_number?: string | null };
  if (!orderData?.cargus_awb_number) return NextResponse.json({ error: "AWB negasit" }, { status: 404 });

  try {
    const pdfBuffer = await getCargusAwbPdf(config, orderData.cargus_awb_number, format as 0 | 1);
    const filename = format === 1
      ? `awb-cargus-${orderData.cargus_awb_number}-eticheta.pdf`
      : `awb-cargus-${orderData.cargus_awb_number}-a4.pdf`;

    /* ⚠ Trimitea `pdfBuffer.buffer`, adica BLOCUL din spate, nu documentul. Regula si
       masuratoarea care a prins-o stau in `raspuns-eticheta.ts`. */
    return raspunsEticheta(pdfBuffer, filename);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
