import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { getCOToken, getCOOrderAwb, type COConfig } from "@/lib/colete";
import { poartaEtichetei } from "@/lib/orders/poarta-eticheta";
import { raspunsEticheta } from "@/lib/orders/raspuns-eticheta";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const orderId = searchParams.get("orderId");
  const businessId = searchParams.get("businessId");
  const format = (searchParams.get("format") ?? "A4") as "A4" | "A6";

  if (!orderId || !businessId) {
    return NextResponse.json({ error: "Missing params" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "comenzi.vede");
  if (!biz) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  /* ⚠ SI STAREA CONTULUI, dupa dovedirea proprietatii. Vezi `poarta-eticheta.ts`. */
  const oprit = await poartaEtichetei(businessId);
  if (oprit) return oprit;

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const [{ data: order }, { data: settings }] = await Promise.all([
    admin.from("orders").select("colete_order_id, colete_awb_number, order_number").eq("id", orderId).eq("business_id", businessId).single(),
    admin.from("store_settings").select("colete_config").eq("business_id", businessId).single(),
  ]);

  if (!order?.colete_order_id) return NextResponse.json({ error: "AWB negasit" }, { status: 404 });

  const config = settings?.colete_config as COConfig | null;
  if (!config?.client_id || !config?.client_secret) {
    return NextResponse.json({ error: "Colete Online nu este configurat" }, { status: 400 });
  }

  try {
    const token = await getCOToken(config.client_id, config.client_secret);
    const pdfBuffer = await getCOOrderAwb(token, config.sandbox ?? false, order.colete_order_id, format);

    /* ⚠ Octetii erau corecti aici, dar lipsea `Cache-Control: private, no-store`: eticheta
       poarta numele, adresa si telefonul cumparatorului. Vezi `raspuns-eticheta.ts`. */
    return raspunsEticheta(pdfBuffer, `AWB-${order.order_number}.pdf`);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
