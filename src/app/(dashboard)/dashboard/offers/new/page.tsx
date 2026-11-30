import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { produsePentruOferte } from "@/lib/offers/produse-pentru-formular";
import { OfferForm } from "@/components/dashboard/OfferForm";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

export default async function NewOfferPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: biz } = await magazinulCurent(supabase, user.id, "oferte.editeaza", "id, categories(id, name)");
  if (!biz) redirect("/dashboard");

  const products = await produsePentruOferte(biz.id);
  const categories = Array.isArray(biz.categories) ? biz.categories.map((c) => ({ id: c.id, name: c.name })) : [];

  return (
    <div className="p-6">
      <OfferForm businessId={biz.id} products={products} categories={categories} />
    </div>
  );
}
