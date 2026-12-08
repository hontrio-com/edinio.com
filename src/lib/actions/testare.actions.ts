"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ofertaPasuluiDePlan as oferta, type OfertaPasuluiDePlan } from "@/lib/abonament/testare";

/*
 * CE OFERA PAGINA DE PLAN, PE LANGA PLANURI (08.12.2026, `docs/testare-gratuita/TESTAREA-GRATUITA.md`).
 *
 *  - testarea gratuita, numai cui are dreptul la ea (conturile fara magazin, o data);
 *  - crearea magazinului pe un plan platit care il asteapta deja (pus de un administrator, ori platit cu intoarcerea
 *    de la Stripe pierduta), fara a doua plata si fara linia din Consola de pana acum.
 *
 * Raspunsul e doar pentru ecran: `createBusiness` verifica din nou plata, iar testarea o hotaraste baza
 * (`porneste_testarea`), deci un raspuns gresit ori o chemare falsificata nu da nimanui nimic.
 *
 * ⚠ Raspunde numai despre contul omului logat; nu primeste niciun argument.
 */
export async function ofertaPasuluiDePlan(): Promise<OfertaPasuluiDePlan> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { fel: "nimic" };
  return oferta(createAdminClient(), user.id);
}
