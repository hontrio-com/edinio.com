import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { refuzaDacaMfaNeconfirmat } from "@/lib/auth/cere-mfa";
import { getInvoicePdfUrl, getSmartbillAuthHeader, isSmartbillConfigured } from "@/lib/smartbill";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): furnizor extern sau fisier. */
export const maxDuration = 60;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  // Al doilea strat de poarta MFA (primul e in proxy): ruta intoarce facturi.
  const refuz = await refuzaDacaMfaNeconfirmat(user.id);
  if (refuz) return refuz;

  // RLS ensures the invoice belongs to the authenticated user
  const { data: invoice } = await supabase
    .from("invoices")
    .select("smartbill_series, smartbill_number, plan, business_id")
    .eq("id", id)
    .single();

  if (!invoice) {
    return NextResponse.json({ error: "Factura negasita" }, { status: 404 });
  }

  /*
   * Factura abonamentului unui magazin o vede proprietarul lui sau un membru cu `abonament.vede`. Una fara magazin
   * (dinaintea abonamentului pe magazin) e a contului: pe ea o arata doar regula bazei, celui care a platit-o.
   */
  if (invoice.business_id) {
    const { data: magazin } = await magazinulMeuSauNimic(supabase, user.id, invoice.business_id, "abonament.vede");
    if (!magazin) return NextResponse.json({ error: "Factura negasita" }, { status: 404 });
  }

  if (!invoice.smartbill_series || !invoice.smartbill_number) {
    return NextResponse.json({ error: "PDF indisponibil" }, { status: 404 });
  }

  if (!isSmartbillConfigured()) {
    return NextResponse.json({ error: "Serviciu indisponibil" }, { status: 503 });
  }

  const pdfUrl = getInvoicePdfUrl(invoice.smartbill_series, invoice.smartbill_number);

  try {
    const sbRes = await fetch(pdfUrl, {
      headers: {
        Authorization: getSmartbillAuthHeader(),
        Accept: "application/octet-stream",
      },
    });

    if (!sbRes.ok) {
      console.error("[invoice/pdf] Smartbill error:", sbRes.status);
      return NextResponse.json({ error: "PDF indisponibil" }, { status: 502 });
    }

    const pdfBuffer = await sbRes.arrayBuffer();
    const filename = `factura-${invoice.smartbill_series}-${invoice.smartbill_number}.pdf`;

    return new NextResponse(pdfBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    console.error("[invoice/pdf] Fetch error:", err);
    return NextResponse.json({ error: "Eroare server" }, { status: 500 });
  }
}
