import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { getAbandonedCartsData } from "@/lib/actions/abandoned-cart.actions";
import { AbandonedCartsClient } from "@/components/dashboard/AbandonedCartsClient";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

export default async function AbandonedCartsPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: biz } = await magazinulCurent(supabase, user.id, "cosuri.vede");
  if (!biz) redirect("/dashboard");

  const data = await getAbandonedCartsData(biz.id);

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <AbandonedCartsClient businessId={biz.id} data={"error" in data ? null : data} />
    </div>
  );
}
