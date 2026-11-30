import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { createClient } from "@/lib/supabase/server";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { ORICE_MEMBRU } from "@/lib/acces/cerinte";
import { caleaDeIntoarcere, magazinulTrecerii } from "@/lib/acces/alt-magazin";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { TreceInMagazin } from "@/components/dashboard/TreceInMagazin";

export const metadata: Metadata = { title: "Alt magazin", robots: { index: false, follow: false } };

/*
 * TRECEREA IN ALT MAGAZIN AL TAU, cu intoarcere la pagina ceruta (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 * De ce exista: `lib/acces/alt-magazin.ts`.
 *
 * ⚠ CE POATE FACE O ADRESA DE FELUL ACESTA, deschisa de oriunde: muta browserul omului intr-un magazin care e AL LUI
 * (poarta de mai jos refuza orice alt magazin) si il duce la o pagina din panou (`caleaDeIntoarcere` refuza orice
 * altceva). Nu citeste si nu scrie nimic din magazin, iar omul vede pe ecran in ce magazin a ajuns. Pagina insasi nu
 * scrie nimic: cookie-ul il scrie componenta, printr-o actiune de server, dupa aceeasi poarta.
 */
export default async function AltMagazinPage({
  searchParams,
}: {
  searchParams: Promise<{ magazin?: string; inapoi?: string }>;
}) {
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { magazin: cerut, inapoi } = await searchParams;
  const cale = caleaDeIntoarcere(inapoi);
  const id = magazinulTrecerii(cerut);
  if (!id) redirect("/dashboard");

  const supabase = await createClient();
  const [{ data: magazin }, { data: curent }] = await Promise.all([
    magazinulMeuSauNimic(supabase, user.id, id, ORICE_MEMBRU, "id, store_name, business_name"),
    magazinulCurent(supabase, user.id, ORICE_MEMBRU),
  ]);
  /* Un magazin care nu e al omului: nimic de facut aici. */
  if (!magazin) redirect("/dashboard");
  /* Browserul e deja in el (trecerea s-a facut, sau adresa a fost redeschisa): direct la pagina ceruta. */
  if (curent?.id === magazin.id) redirect(cale);

  return <TreceInMagazin magazin={magazin.id} nume={numeleMagazinului(magazin)} inapoi={cale} />;
}
