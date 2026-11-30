import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { produsePentruOferte } from "@/lib/offers/produse-pentru-formular";
import { getOffer } from "@/lib/actions/offer.actions";
import { OfferForm } from "@/components/dashboard/OfferForm";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

export default async function EditOfferPage({ params }: { params: Promise<{ offerId: string }> }) {
  const { offerId } = await params;
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: biz } = await magazinulCurent(supabase, user.id, "oferte.vede", "id, categories(id, name)");
  if (!biz) redirect("/dashboard");

  const offer = await getOffer(offerId, biz.id);
  if (!offer) notFound();

  const products = await produsePentruOferte(biz.id);
  const categories = Array.isArray(biz.categories) ? biz.categories.map((c) => ({ id: c.id, name: c.name })) : [];

  return (
    <div className="p-6">
      <OfferForm businessId={biz.id} products={products} categories={categories} offer={offer} />
    </div>
  );
}
