import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getStripe } from "@/lib/stripe";
import { magazinulNumit } from "@/lib/acces/magazin";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { clientulStripeAlMagazinului } from "@/lib/abonament/client-stripe";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

// „Reia plata" din bannerul de plata restanta. Duce userul DIRECT la pagina
// hosted a facturii deschise (past-due), unde poate plati pe loc cu un card nou;
// plata reusita declanseaza `invoice.payment_succeeded` → abonamentul se
// reactiveaza si suspendarea se ridica automat (vezi webhook).
// Daca nu exista factura deschisa (abonament deja sters sau alt caz), cade pe
// portalul Stripe pentru actualizarea cardului / re-abonare.
// Factura cautata e a MAGAZINULUI numit de pagina (`business_id`; etapa E3: abonamentul si clientul Stripe sunt pe
// magazin). Magazinul nu se ia din cookie (etapa E5): banda de plata restanta e a magazinului pe care il arata fila.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  let cerut: string | null = null;
  try {
    const corp = (await request.json()) as { business_id?: string } | null;
    cerut = typeof corp?.business_id === "string" ? corp.business_id : null;
  } catch { /* fara corp: merge doar la contul cu un singur magazin */ }
  const numit = await magazinulNumit(supabase, user.id, cerut, "abonament.administreaza");
  if (numit.fel === "eroare") return NextResponse.json({ error: "Magazinul nu a putut fi verificat. Incearca din nou." }, { status: 500 });
  if (numit.fel === "nenumit") return NextResponse.json({ error: "Reincarca pagina si incearca din nou." }, { status: 400 });
  const magazin = numit.fel === "gasit" ? numit.magazin : null;
  const clientStripe = magazin ? await clientulStripeAlMagazinului(supabase, magazin.id) : null;

  if (!clientStripe) {
    return NextResponse.json(
      { error: "Nu exista un abonament asociat magazinului tau." },
      { status: 400 }
    );
  }

  const stripe = getStripe();
  const customerId = clientStripe;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  // 1. Factura restanta (open) → pagina ei hosted plateste pe loc si reactiveaza.
  try {
    const openInvoices = await stripe.invoices.list({
      customer: customerId,
      status: "open",
      limit: 1,
    });
    const invoice = openInvoices.data[0];
    if (invoice?.hosted_invoice_url) {
      if (magazin) {
        await noteazaFaptaCuDetaliu({
          magazinId: magazin.id, contId: user.id, actiune: "abonament.plata_reincercata", permisiune: "abonament.administreaza",
        });
      }
      return NextResponse.json({ url: invoice.hosted_invoice_url });
    }
  } catch (err) {
    console.error("[retry-payment] invoice lookup failed:", err);
    // continua catre fallback-ul de portal
  }

  // 2. Fallback: portalul Stripe (actualizare card / re-abonare).
  try {
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${siteUrl}/dashboard`,
    });
    if (magazin) {
      await noteazaFaptaCuDetaliu({
        magazinId: magazin.id, contId: user.id, actiune: "abonament.pagina_de_plati", permisiune: "abonament.administreaza",
      });
    }
    return NextResponse.json({ url: portalSession.url });
  } catch (err) {
    console.error("[retry-payment] portal session failed:", err);
    return NextResponse.json(
      { error: "Nu am putut deschide plata. Incearca din nou sau contacteaza-ne." },
      { status: 500 }
    );
  }
}
