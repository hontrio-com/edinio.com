import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { stripe } from "@/lib/stripe";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { clientulStripeAlMagazinului } from "@/lib/abonament/client-stripe";

// Portalul Stripe al MAGAZINULUI in care lucreaza omul: fiecare magazin are abonamentul si clientul lui Stripe
// (etapa E3), deci portalul arata doar abonamentul acelui magazin.
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  const { data: magazin } = await magazinulCurent(supabase, user.id);
  const clientStripe = magazin ? await clientulStripeAlMagazinului(supabase, magazin.id) : null;

  if (!clientStripe) {
    return NextResponse.json(
      { error: "Nu exista un abonament activ asociat magazinului tau." },
      { status: 400 }
    );
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: clientStripe,
    return_url: `${siteUrl}/dashboard/settings`,
  });

  return NextResponse.json({ url: portalSession.url });
}
