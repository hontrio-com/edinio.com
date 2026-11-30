import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { createClient } from "@/lib/supabase/server";
import { abonamentulInAsteptare } from "@/lib/abonament/magazin";
import { eAbonamentPlatitActiv } from "@/lib/abonament/forma";
import { poateAdaugaMagazine } from "@/lib/magazine-multiple/comutator-functie";
import { magazineleContului } from "@/lib/acces/magazin-curent";
import { COOKIE_IMPERSONARE } from "@/lib/auth/marcaj-impersonare";
import { AdaugaMagazin } from "@/components/dashboard/AdaugaMagazin";

export const metadata: Metadata = { title: "Adaugă un magazin" };

/*
 * „ADAUGĂ UN MAGAZIN” (etapa E5 din docs/magazine-si-roluri/PLAN.md): al doilea magazin (si urmatoarele) pe acelasi
 * cont. Datele magazinului, planul si plata, crearea, saltul in el.
 *
 * ⚠ PLATA VINE INAINTEA MAGAZINULUI, ca la inscriere (regula din 12.10.2026: fara plata, fara magazin). Plata lasa un
 * abonament care „asteapta” pe cont, iar magazinul nou il ia in clipa in care e creat (declansatorul din baza). De
 * aceea pagina stie trei stari:
 *   - nimic platit: datele, apoi planul si plata;
 *   - intoarcerea de la plata (`?success=1&sid=...`): magazinul se creeaza singur, din datele pastrate in browser;
 *   - un abonament platit care inca isi asteapta magazinul (omul a platit si a inchis fila, sau crearea a cazut pe o
 *     adresa luata intre timp): doar datele, fara nicio plata noua.
 *
 * ⚠ Pagina e la vedere numai pentru conturile numite in `MAGAZINE_MULTIPLE` (si pentru cine n-are inca niciun magazin
 * al lui: un om care e doar membru intr-o echipa), si niciodata in impersonare. Aceeasi poarta e si pe ruta de plata,
 * si in `createBusiness`: un buton ascuns nu opreste o cerere scrisa de mana.
 */
export default async function MagazinNouPage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string; sid?: string; cancelled?: string }>;
}) {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  if ((await cookies()).get(COOKIE_IMPERSONARE)?.value != null) redirect("/dashboard");

  const supabase = await createClient();
  if (!poateAdaugaMagazine(user.id)) {
    /*
     * Un om care e doar membru intr-o echipa (etapa E8) n-are niciun magazin AL LUI: pentru el pagina deschide primul
     * magazin, nu „inca unul”, deci nu tine de `MAGAZINE_MULTIPLE`. Plata si crearea il lasa deja sa treaca. „Nu stiu
     * cate are” inchide pagina.
     */
    const { data: aleLui, error } = await magazineleContului(supabase, user.id, "id");
    if (error || (aleLui ?? []).length > 0) redirect("/dashboard");
  }

  const asteapta = await abonamentulInAsteptare(supabase, user.id);
  const platitDeja = asteapta && eAbonamentPlatitActiv(asteapta) ? asteapta.plan : null;

  const { success, sid, cancelled } = await searchParams;
  const intoarcere = success === "1" && typeof sid === "string" && sid
    ? ({ fel: "platit", sesiune: sid } as const)
    : cancelled === "1"
      ? ({ fel: "anulat" } as const)
      : null;

  return <AdaugaMagazin cont={user.id} platitDeja={platitDeja} intoarcere={intoarcere} />;
}
