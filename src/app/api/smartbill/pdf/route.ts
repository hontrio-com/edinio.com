import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { refuzaDacaMfaNeconfirmat } from "@/lib/auth/cere-mfa";
import {
  fetchMerchantPdf,
  getMerchantInvoicePdfUrl,
  getMerchantEstimatePdfUrl,
  type SmartbillConfig,
} from "@/lib/smartbill";
import { magazinulMeu } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  // Al doilea strat de poarta MFA (primul e in proxy): ruta intoarce documente
  // fiscale ale comerciantului.
  const refuz = await refuzaDacaMfaNeconfirmat(user.id);
  if (refuz) return refuz;

  const { searchParams } = req.nextUrl;
  const orderId = searchParams.get("orderId");
  const docType = searchParams.get("type") as "invoice" | "estimate" | "storno" | null;

  if (!orderId || !docType) {
    return NextResponse.json({ error: "Parametri lipsa: orderId si type sunt necesari." }, { status: 400 });
  }

  // Fetch order and verify ownership
  const { data: order } = await supabase
    .from("orders")
    .select("business_id, smartbill_invoice_number, smartbill_invoice_series, smartbill_estimate_number, smartbill_estimate_series, smartbill_storno_number, smartbill_storno_series")
    .eq("id", orderId)
    .single();

  if (!order) return NextResponse.json({ error: "Comanda negasita." }, { status: 404 });

  const { data: biz } = await magazinulMeu(supabase, user.id, order.business_id, "comenzi.vede");
  if (!biz) return NextResponse.json({ error: "Acces interzis." }, { status: 403 });

  // Tokenul se citeste cu SERVICE ROLE: vederea store_settings nu mai
  // decripteaza pentru `authenticated`, deci pe clientul de mai sus am fi cerut
  // PDF-ul cu sirul `enc.v1.…` pe post de token si SmartBill ar fi raspuns 401.
  // Ocolirea RLS e acoperita de verificarea de proprietar de deasupra.
  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("store_settings").select("smartbill_config").eq("business_id", order.business_id).single();

  const config = settings?.smartbill_config as SmartbillConfig | null;
  if (!config?.enabled || !config.email || !config.token || !config.company_vat_code) {
    return NextResponse.json({ error: "SmartBill nu este configurat." }, { status: 400 });
  }

  // Determine which document to fetch
  let pdfUrl: string;
  let filename: string;

  if (docType === "invoice") {
    if (!order.smartbill_invoice_series || !order.smartbill_invoice_number) {
      return NextResponse.json({ error: "Aceasta comanda nu are factura." }, { status: 400 });
    }
    pdfUrl = getMerchantInvoicePdfUrl(
      config.company_vat_code,
      order.smartbill_invoice_series,
      order.smartbill_invoice_number
    );
    filename = `Factura_${order.smartbill_invoice_series}${order.smartbill_invoice_number}.pdf`;
  } else if (docType === "estimate") {
    if (!order.smartbill_estimate_series || !order.smartbill_estimate_number) {
      return NextResponse.json({ error: "Aceasta comanda nu are proforma." }, { status: 400 });
    }
    pdfUrl = getMerchantEstimatePdfUrl(
      config.company_vat_code,
      order.smartbill_estimate_series,
      order.smartbill_estimate_number
    );
    filename = `Proforma_${order.smartbill_estimate_series}${order.smartbill_estimate_number}.pdf`;
  } else if (docType === "storno") {
    if (!order.smartbill_storno_series || !order.smartbill_storno_number) {
      return NextResponse.json({ error: "Aceasta comanda nu are storno." }, { status: 400 });
    }
    pdfUrl = getMerchantInvoicePdfUrl(
      config.company_vat_code,
      order.smartbill_storno_series,
      order.smartbill_storno_number
    );
    filename = `Storno_${order.smartbill_storno_series}${order.smartbill_storno_number}.pdf`;
  } else {
    return NextResponse.json({ error: "Tip document invalid. Valori acceptate: invoice, estimate, storno." }, { status: 400 });
  }

  const pdf = await fetchMerchantPdf(config, pdfUrl);
  if ("error" in pdf) {
    return NextResponse.json({ error: pdf.error }, { status: 502 });
  }

  /*
   * ⚠ Numele fisierului se curata inainte sa intre intr-un ANTET.
   *
   * Seria vine din nomenclatorul SmartBill al comerciantului, aleasa dintr-un dropdown, deci azi
   * nu poate purta ghilimele sau rand nou. Dar un antet compus prin interpolare nu are voie sa se
   * bizuie pe asta: intre sursa valorii si antetul asta stau baza noastra si un formular, iar cine
   * schimba candva dropdown-ul intr-un camp liber n-o sa se uite aici.
   *
   * Se pastreaza doar ce are ce cauta intr-un nume de fisier; restul devine `_`.
   */
  const numeSigur = filename.replace(/[^A-Za-z0-9._-]/g, "_");

  return new NextResponse(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${numeSigur}"`,
      "Cache-Control": "no-store",
    },
  });
}
