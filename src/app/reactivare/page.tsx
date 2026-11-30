import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { ReactivateClient } from "./ReactivateClient";
import { esteAdminConfirmat } from "@/lib/admin-guard";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { abonamentulMagazinului, motivInactivMagazin } from "@/lib/abonament/magazin";

export const metadata: Metadata = {
  title: "Reactiveaza-ti contul",
  robots: { index: false, follow: false },
};

export default async function ReactivarePage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("users_profile")
    .select("role")
    .eq("id", user.id)
    .single();

  // Adminii nu sunt blocati niciodata — dar cere ambele surse de rol.
  if (esteAdminConfirmat(user, profile?.role)) redirect("/dashboard");

  /*
   * Se reactiveaza MAGAZINUL in care esti (etapa E3 din docs/magazine-si-roluri/PLAN.md): abonamentul e al lui, nu al
   * contului. Cadrul panoului te trimite aici cand magazinul curent e inactiv; celelalte magazine ale tale nu sunt
   * atinse. Fara niciun magazin nu e nimic de reactivat.
   */
  const { data: magazin } = await magazinulCurent(supabase, user.id, "id, suspended_until");
  if (!magazin) redirect("/dashboard");
  const abonament = await abonamentulMagazinului(supabase, magazin.id);

  const reason = motivInactivMagazin(abonament, [magazin.suspended_until]);

  // Cont activ (platit / reactivat) → inapoi la dashboard. Pe ?success=1, cat timp
  // webhook-ul inca nu a procesat plata, reason ramane setat si ReactivateClient
  // afiseaza starea de activare + polling; la urmatorul refresh reason devine null
  // si ajungem aici la redirect.
  if (!reason) redirect("/dashboard");

  const { success } = await searchParams;

  return (
    <ReactivateClient
      reason={reason}
      success={success === "1"}
      currentPlan={abonament.plan}
      userEmail={user.email ?? ""}
      magazinId={magazin.id}
    />
  );
}
