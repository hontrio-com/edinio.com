"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { COOKIE_MAGAZIN, OPTIUNI_COOKIE_MAGAZIN, magazinulCurent } from "@/lib/acces/magazin-curent";
import { ORICE_MEMBRU } from "@/lib/acces/cerinte";
import { magazinulDeTinutMinte, noteazaFolosirea } from "@/lib/acces/alegere";
import { COOKIE_IMPERSONARE } from "@/lib/auth/marcaj-impersonare";

/*
 * COMUTATORUL DE MAGAZIN: singurul loc care SCRIE magazinul ales in browser
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * ⚠ Cookie-ul nu da acces la nimic: alege INTRE magazinele omului. Se scrie numai dupa ce magazinul a trecut prin
 * poarta, iar la fiecare citire se cere iar impreuna cu contul logat (`magazinulCurent`). Un identificator strain
 * pus de mana in cookie nu gaseste niciun rand.
 *
 * ⚠ E singurul fisier de actiuni care are voie sa atinga cookie-ul (`magazinul-vine-de-la-pagina.test.ts`). Restul
 * actiunilor primesc magazinul de la pagina lor.
 */

type Raspuns = { ok: true; magazin: string } | { error: string };

async function scrieAlegerea(magazin: string): Promise<void> {
  (await cookies()).set(COOKIE_MAGAZIN, magazin, OPTIUNI_COOKIE_MAGAZIN);
}

/** Un administrator care lucreaza in contul altcuiva nu lasa urme in „ultimul magazin folosit” al acelui om. */
async function esteImpersonare(): Promise<boolean> {
  return (await cookies()).get(COOKIE_IMPERSONARE)?.value != null;
}

/**
 * Trece in magazinul `magazinCerut`. Pagina reincarca apoi panoul: tot ce e pe ecran e al magazinului de dinainte.
 */
export async function alegeMagazinul(magazinCerut: string): Promise<Raspuns> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Nu ești autentificat." };

  const { data: magazin, error } = await magazinulMeuSauNimic(supabase, user.id, magazinCerut, ORICE_MEMBRU);
  if (error) return { error: "Nu am putut verifica magazinul. Încearcă din nou." };
  if (!magazin) return { error: "Magazinul nu a fost găsit." };

  await scrieAlegerea(magazin.id);
  if (!(await esteImpersonare())) {
    /* Cazuta, nu opreste trecerea: e doar tinerea de minte pentru alt browser. */
    await noteazaFolosirea(createAdminClient(), user.id, magazin.id, new Date());
  }
  revalidatePath("/dashboard", "layout");
  return { ok: true, magazin: magazin.id };
}

/**
 * Magazinul in care lucreaza ACUM acest browser, cum il vede serverul. Pentru filele deschise: cand omul schimba
 * magazinul in alta fila, fila veche afla si intreaba ce vrea sa faca (`VegheMagazin`).
 */
export async function magazinulAcestuiBrowser(): Promise<{ magazin: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { magazin: null };
  const { data } = await magazinulCurent(supabase, user.id, ORICE_MEMBRU);
  return { magazin: data?.id ?? null };
}

/**
 * Pe un browser fara o alegere buna (calculator nou, cookie sters, alegerea altui cont), tine minte magazinul in care
 * omul a lucrat ULTIMA oara; daca n-a lucrat nicaieri, pe cel aratat acum. Intoarce magazinul tinut minte: cand nu e
 * cel de pe ecran, pagina se reincarca in el.
 *
 * Se cheama doar pentru conturile cu mai multe magazine. Cu unul singur nu e nimic de ales.
 */
export async function tineMinteMagazinul(magazinAfisat: string): Promise<{ magazin: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { magazin: null };

  const magazin = await magazinulDeTinutMinte(supabase, user.id, magazinAfisat);
  if (!magazin) return { magazin: null };
  await scrieAlegerea(magazin);
  return { magazin };
}
