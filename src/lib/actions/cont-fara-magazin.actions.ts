"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { magazineleContului } from "@/lib/acces/magazin-curent";

/*
 * CONTUL CARE NU MAI LUCREAZA IN NICIUN MAGAZIN (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Un om poate ramane fara niciun magazin: a fost scos dintr-o echipa (sau suspendat) si n-are magazin al lui, ori
 * si-a sters singurul magazin. Contul lui are pasii de deschidere socotiti incheiati (asa nu e trimis la ei cat
 * lucreaza in magazinul altcuiva), deci drumul obisnuit spre „deschide un magazin” ii e inchis: stratul de intrare
 * l-ar intoarce in panou.
 *
 * Actiunea de aici ii redeschide drumul, la cererea LUI: pune pasii de deschidere inapoi pe „neincheiati”. De acolo
 * merge exact ca un cont nou: datele magazinului, aspectul, planul si plata.
 */

/**
 * „Vreau sa-mi deschid un magazin.” Merge doar pentru un cont care NU are niciun magazin al lui: cine are unul isi
 * adauga altul din comutatorul de magazine, nu de aici.
 */
export async function vreauMagazinulMeu(): Promise<{ mergiLa: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Nu ești autentificat." };

  const admin = createAdminClient();
  const { data: aleLui, error } = await magazineleContului(admin, user.id, "id");
  if (error) return { error: "Nu am putut verifica magazinele contului. Încearcă din nou." };
  if ((aleLui ?? []).length > 0) return { mergiLa: "/dashboard" };

  /*
   * Cine lucreaza ACUM in magazinul altcuiva isi deschide magazinul din „Adaugă un magazin”, fara sa-si atinga pasii de
   * deschidere: cu ei pusi pe „neincheiati”, stratul de intrare nu l-ar mai lasa in panoul in care lucreaza.
   */
  const { count: undeLucreaza, error: eMembru } = await admin
    .from("membri_magazin").select("business_id", { count: "exact", head: true }).eq("user_id", user.id).eq("stare", "activ");
  if (eMembru) return { error: "Nu am putut verifica magazinele contului. Încearcă din nou." };
  if ((undeLucreaza ?? 0) > 0) return { mergiLa: "/dashboard/magazin-nou" };

  /* Coloana e privilegiata (omul logat nu o poate scrie), deci scrierea trece prin cheia de serviciu. */
  const { error: eScriere } = await admin.from("users_profile").update({ onboarding_completed: false }).eq("id", user.id);
  if (eScriere) return { error: "Nu am putut porni deschiderea magazinului. Încearcă din nou." };

  /* Semnul din browser spune „pasii sunt incheiati” si ar sari peste intrebarea pusa bazei. */
  (await cookies()).delete("onboarding_done");
  revalidatePath("/", "layout");
  return { mergiLa: "/onboarding/details" };
}
