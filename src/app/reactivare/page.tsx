import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { MagazinInactivPentruEchipa, ReactivateClient } from "./ReactivateClient";
import { esteAdminConfirmat } from "@/lib/admin-guard";
import { curentulDinLista, magazinAlesInBrowser, magazineleInCareLucrez } from "@/lib/acces/magazin-curent";
import { areVoie } from "@/lib/acces/cerinte";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { abonamentulMagazinului, motivInactivMagazin } from "@/lib/abonament/magazin";
import { eTestareExpirata } from "@/lib/abonament/forma";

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
  /*
   * Se citesc TOATE magazinele omului (etapa E5), cu aceeasi regula a magazinului curent ca in panou (cel ales in
   * browser, altfel cel mai nou): de aici omul trebuie sa poata trece in alt magazin al lui. Fara asta, cu magazinul
   * curent neplatit, pagina asta ar fi fost singurul lucru pe care il mai putea vedea, desi celelalte magazine merg.
   */
  /*
   * Din etapa E7 sunt magazinele in care omul LUCREAZA, nu doar ale lui: cadrul panoului trimite aici si un membru al
   * echipei cand magazinul in care lucreaza e inactiv. Cu lista veche (doar magazinele proprii), magazinul lui curent
   * n-ar fi fost in ea, pagina l-ar fi intors in panou, iar panoul inapoi aici, la nesfarsit.
   */
  const { magazine: lucru } = await magazineleInCareLucrez(supabase, user.id, "id, store_name, business_name, suspended_until");
  const magazine = lucru.map((m) => m.magazin);
  const magazin = curentulDinLista(magazine, await magazinAlesInBrowser());
  if (!magazin) redirect("/dashboard");
  const calitate = lucru.find((m) => m.magazin.id === magazin.id)?.calitate ?? null;
  const alteMagazine = magazine
    .filter((m) => m.id !== magazin.id)
    .map((m) => ({ id: m.id, nume: numeleMagazinului(m) }));
  const abonament = await abonamentulMagazinului(supabase, magazin.id);

  const reason = motivInactivMagazin(abonament, [magazin.suspended_until]);

  // Cont activ (platit / reactivat) → inapoi la dashboard. Pe ?success=1, cat timp
  // webhook-ul inca nu a procesat plata, reason ramane setat si ReactivateClient
  // afiseaza starea de activare + polling; la urmatorul refresh reason devine null
  // si ajungem aici la redirect.
  if (!reason) redirect("/dashboard");

  /*
   * Abonamentul il plateste proprietarul sau un membru cu `abonament.administreaza`. Un alt membru n-are ce plati:
   * i se spune cine poate reactiva magazinul si de aici poate trece in alt magazin in care lucreaza.
   */
  if (!areVoie(calitate, "abonament.administreaza")) {
    return (
      <MagazinInactivPentruEchipa
        numeMagazin={numeleMagazinului(magazin)}
        alteMagazine={alteMagazine}
        userEmail={user.email ?? ""}
      />
    );
  }

  const { success } = await searchParams;

  return (
    <ReactivateClient
      reason={reason}
      success={success === "1"}
      currentPlan={abonament.plan}
      userEmail={user.email ?? ""}
      magazinId={magazin.id}
      numeMagazin={numeleMagazinului(magazin)}
      alteMagazine={alteMagazine}
      testareExpirata={reason === "trial" && abonament.stare !== "lipsa" && eTestareExpirata(abonament)}
    />
  );
}
