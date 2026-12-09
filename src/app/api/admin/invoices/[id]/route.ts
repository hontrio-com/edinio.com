import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { emiteFacturaPlatforma } from "@/lib/billing/factura-platforma";
import { logAudit } from "@/lib/audit";
import { magazinulContului } from "@/lib/acces/magazin-curent";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): panoul de administrare. */
export const maxDuration = 60;

// PATCH: update invoice status (cancel = void)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json() as { status: string };

  const adminClient = createAdminClient();
  const { error } = await adminClient.from("invoices").update({ status: body.status }).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(admin.id, "invoice.cancel", "invoice", id, {
    new_status: body.status,
  });

  return NextResponse.json({ success: true });
}

// DELETE: permanently delete invoice
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const adminClient = createAdminClient();
  const { error } = await adminClient.from("invoices").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(admin.id, "invoice.delete", "invoice", id);

  return NextResponse.json({ success: true });
}

// PUT: retry SmartBill for an invoice missing series/number
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const adminClient = createAdminClient();

  const { data: invoice } = await adminClient
    .from("invoices")
    .select("id, user_id, business_id, plan, amount, smartbill_series, stripe_invoice_id")
    .eq("id", id)
    .single();

  if (!invoice) return NextResponse.json({ error: "Factura negasita" }, { status: 404 });
  if (invoice.smartbill_series) return NextResponse.json({ error: "Factura are deja serie SmartBill" }, { status: 400 });

  /*
   * ⚠ FIRMA E A MAGAZINULUI FACTURII, nu a celui mai nou magazin al contului (01.12.2026). Factura isi poarta
   * magazinul din etapa E4; pana acum butonul lua firma de la `magazinulContului`, adica de la cel mai nou magazin al
   * omului. Cu doua magazine pe doua firme, factura unuia s-ar fi reemis pe firma celuilalt, iar un document fiscal
   * gresit nu se ia inapoi, se storneaza. Numai o factura fara magazin (dinaintea etapei E4, ori a unei plati care
   * inca isi asteapta magazinul) cade pe magazinul contului, ca inainte.
   */
  const COLOANE_FIRMA = "business_name, address, city, county, cui";
  // Fetch client info
  const [{ data: bizData }, { data: profileData }, { data: authData }] = await Promise.all([
    invoice.business_id
      ? adminClient.from("businesses").select(COLOANE_FIRMA).eq("id", invoice.business_id).maybeSingle()
      : magazinulContului(adminClient, invoice.user_id, COLOANE_FIRMA),
    adminClient.from("users_profile").select("full_name").eq("id", invoice.user_id).maybeSingle(),
    adminClient.auth.admin.getUserById(invoice.user_id),
  ]);

  const userEmail = authData?.user?.email ?? "";
  const clientName = bizData?.business_name || profileData?.full_name || userEmail || "Client";

  const productName = invoice.plan === "domain" ? `Domeniu (factura #${invoice.id.slice(0, 8)})` : `Abonament Edinio ${invoice.plan}`;

  /*
   * ⚠ BUTONUL ASTA ERA CHIAR MECANISMUL CARE PRODUCEA DUPLICATUL.
   *
   * `createSmartbillInvoice` prinde orice excepție de retea si intoarce `{error}`,
   * deci o factura CHIAR EMISA al carei raspuns s-a pierdut ajunge pe rand ca
   * `smartbill_error` — adica exact starea in care administratorul vede „a esuat" si
   * apasa „Reincearca". Al doilea document fiscal pe aceeasi incasare.
   *
   * Cheia se compune din ACEEASI incasare Stripe ca in webhook (`stripe_invoice_id`),
   * nu din randul `invoices` — altfel butonul ar avea cheia lui si ar ocoli complet
   * registrul, ceea ce n-ar repara nimic.
   */
  const sbResult = await emiteFacturaPlatforma(
    adminClient,
    (invoice.stripe_invoice_id as string | null) ?? null,
    invoice.id as string,
    {
      name: clientName,
      email: userEmail,
      vatCode: bizData?.cui ?? undefined,
      address: bizData?.address ?? undefined,
      city: bizData?.city ?? undefined,
      county: bizData?.county ?? undefined,
    },
    { name: productName, price: Number(invoice.amount), quantity: 1 }
  );

  if (sbResult.fel === "eroare") {
    await adminClient.from("invoices").update({ smartbill_error: sbResult.mesaj }).eq("id", id);
    return NextResponse.json({ error: sbResult.mesaj }, { status: 500 });
  }

  await adminClient.from("invoices").update({
    smartbill_series: sbResult.series || null,
    smartbill_number: sbResult.number || null,
    smartbill_error: null,
  }).eq("id", id);

  // `adoptata` = documentul exista deja si NU s-a mai chemat SmartBill. Se scrie in
  // jurnal ca atare: altfel ar arata ca o emitere noua care n-a avut loc.
  await logAudit(admin.id, "invoice.smartbill_retry", "invoice", id, {
    series: sbResult.series,
    number: sbResult.number,
    adoptata: sbResult.fel === "adoptata",
  });

  return NextResponse.json({ success: true, series: sbResult.series, number: sbResult.number });
}

// POST: reissue invoice (create duplicate with pending status)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const adminClient = createAdminClient();

  const { data: invoice } = await adminClient
    .from("invoices")
    .select("user_id, business_id, plan, amount, currency")
    .eq("id", id)
    .single();

  if (!invoice) return NextResponse.json({ error: "Factura negasita" }, { status: 404 });

  const { data: newInvoice, error } = await adminClient
    .from("invoices")
    .insert({
      user_id: invoice.user_id,
      /* Copia ramane a aceluiasi magazin (etapa E4): altfel ar aparea in lista de facturi a tuturor magazinelor omului. */
      business_id: invoice.business_id,
      plan: invoice.plan,
      amount: invoice.amount,
      currency: invoice.currency,
      status: "pending",
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAudit(admin.id, "invoice.reissue", "invoice", id, {
    new_invoice_id: newInvoice?.id,
    plan: invoice.plan,
    amount: invoice.amount,
  });

  return NextResponse.json({ invoice: newInvoice }, { status: 201 });
}
