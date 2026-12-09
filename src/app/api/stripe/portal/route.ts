import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { stripe } from "@/lib/stripe";
import { magazinulNumit } from "@/lib/acces/magazin";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { clientulStripeAlMagazinului } from "@/lib/abonament/client-stripe";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

// Portalul Stripe al MAGAZINULUI numit de pagina (`business_id`): fiecare magazin are abonamentul si clientul lui
// Stripe (etapa E3), deci portalul arata doar abonamentul acelui magazin. Magazinul nu se ia din cookie (etapa E5): cu
// doua file pe doua magazine, „Gestioneaza abonamentul” ar fi deschis abonamentul celuilalt.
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
      { error: "Nu exista un abonament activ asociat magazinului tau." },
      { status: 400 }
    );
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: clientStripe,
    return_url: `${siteUrl}/dashboard/settings`,
  });

  /*
   * Din pagina de plati (Stripe) se schimba cardul, planul ori se anuleaza abonamentul. Ce face omul acolo nu trece
   * prin Edinio; in jurnalul magazinului ramane cine a deschis-o si cand (docs/magazine-si-roluri/PLAN.md, 5.7).
   */
  if (magazin) {
    await noteazaFaptaCuDetaliu({
      magazinId: magazin.id, contId: user.id, actiune: "abonament.pagina_de_plati", permisiune: "abonament.administreaza",
    });
  }

  return NextResponse.json({ url: portalSession.url });
}
