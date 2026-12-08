import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { magazineleContului } from "@/lib/acces/magazin-curent";
import { ZILE_TESTARE } from "@/lib/plans";
import { eAbonamentPlatitActiv, eTestareActiva } from "./forma";
import { abonamentulInAsteptare } from "./magazin";

/*
 * TESTAREA GRATUITA, READUSA (08.12.2026, cerut de el: „Hai sa reactivam sistemul vechi de testare gratuita cu 15
 * zile”). Scoasa pe 12.10.2026 (commitul 1125a748). Fisa: `docs/testare-gratuita/TESTAREA-GRATUITA.md`.
 *
 * Hotararile lui, din 08.12.2026:
 *  - planul in testare: `free` cu limita de produse a planului Basic (`limitaDeProduse`); branding si fara echipa;
 *  - cine o primeste: conturile fara magazin, O SINGURA DATA. Cine a avut deja o testare, un plan, o plata ori un
 *    magazin nu o mai primeste, iar „Adaugă un magazin” ramane platit;
 *  - unde se ofera: peste tot, ca inainte (site, pagina de plan, centrul de ajutor, e-mailuri).
 *
 * ⚠ TESTAREA SE PORNESTE IN BAZA, nu aici: `porneste_testarea` verifica dreptul, pune semnul pe cont
 * (`testarea_folosita_la`), scrie randul care asteapta magazinul (`cont_in_asteptare`, sursa `testare`) si oglinda pe
 * cont, toate intr-o tranzactie. Doua cereri sosite deodata se ordoneaza pe randul contului, iar a doua primeste
 * testarea scrisa de prima, nu inca una. Magazinul o ia apoi prin acelasi declansator ca pe o plata facuta inaintea
 * lui (`businesses_revendica_abonamentul`), chiar in tranzactia care il creeaza.
 */

type ClientBaza = SupabaseClient<Database>;

export type PornireTestare =
  /** Testarea asteapta magazinul (pornita acum, sau de o cerere de mai devreme a carei creare de magazin a cazut). */
  | { fel: "pornita"; pana: string }
  /** Contul nu are drept: a avut deja o testare, un plan, o plata sau un magazin. */
  | { fel: "refuzata" }
  /** Baza n-a raspuns: nu se stie nimic, deci nu se creeaza nimic. */
  | { fel: "eroare"; mesaj: string };

/** Porneste testarea gratuita a contului (cheia de serviciu: functia nu e a browserului). */
export async function pornesteTestarea(admin: ClientBaza, userId: string): Promise<PornireTestare> {
  const { data, error } = await admin.rpc("porneste_testarea", { p_cont: userId, p_zile: ZILE_TESTARE });
  if (error) return { fel: "eroare", mesaj: error.message };
  if (typeof data !== "string" || !data) return { fel: "refuzata" };
  return { fel: "pornita", pana: data };
}

/**
 * A luat magazinul CHIAR randul testarii (sursa `testare`, inca in curs)? `trial_start` se raporteaza numai atunci:
 * daca intre pornire si creare a sosit o plata care astepta, declansatorul i-a dat-o pe ea (o plata bate o testare),
 * iar omul n-a inceput o testare, a cumparat. Ce nu se poate citi raspunde „nu”: o conversie lipsa e mai buna decat
 * una falsa.
 */
export async function magazinulAreTestarea(admin: ClientBaza, businessId: string, acum: number = Date.now()): Promise<boolean> {
  const { data, error } = await admin.from("abonamente_magazin").select("sursa, plan, plan_expires_at")
    .eq("business_id", businessId).maybeSingle();
  if (error || !data) return false;
  return data.sursa === "testare" && eTestareActiva(data, acum);
}

/** Ce ofera pasul de plan, pe langa planurile de plata. */
export type OfertaPasuluiDePlan =
  /**
   * Un plan PLATIT asteapta deja magazinul: pus de un administrator (ca la maroxshop27, 08.12.2026), ori platit cu o
   * intoarcere de la Stripe pierduta (omul a inchis fila). Magazinul se creeaza pe el, fara a doua plata.
   */
  | { fel: "plan"; plan: string; pana: string }
  /** Testarea gratuita (conturile fara magazin, o data). */
  | { fel: "testare" }
  | { fel: "nimic" };

const NIMIC: OfertaPasuluiDePlan = { fel: "nimic" };

/**
 * Ce sa-i arate pagina de plan, pe langa planuri. Raspunsul e doar pentru ecran: crearea il verifica din nou, iar
 * testarea o hotaraste functia din baza. Ce nu se poate citi raspunde „nimic”: raman planurile.
 *
 *  - `plan`: contul n-are magazin si un plan platit, neexpirat, il asteapta. Aceeasi intrebare ca poarta din
 *    `createBusiness` (`abonamentulPentruMagazinNou`, fara sesiune Stripe: `abonamentulInAsteptare`), deci ce arata
 *    pagina e chiar ce primeste crearea;
 *  - `testare`: contul n-are magazin si
 *     - are deja o testare care asteapta magazinul (crearea a cazut dupa pornire: o reia cu aceeasi testare), sau
 *     - n-are niciun abonament in asteptare, semnul e gol, iar pe cont nu e nimic platit ori pus de mana (`free`,
 *       fara data). Aceleasi conditii ca functia din baza, citite.
 */
export async function ofertaPasuluiDePlan(admin: ClientBaza, userId: string, acum: number = Date.now()): Promise<OfertaPasuluiDePlan> {
  const [magazine, asteapta, profil, platit] = await Promise.all([
    magazineleContului(admin, userId, "id"),
    admin.from("abonamente_magazin").select("plan, plan_expires_at, sursa").eq("cont_in_asteptare", userId).is("business_id", null),
    admin.from("users_profile").select("plan, plan_expires_at, testarea_folosita_la").eq("id", userId).maybeSingle(),
    abonamentulInAsteptare(admin, userId),
  ]);
  if (magazine.error || (magazine.data ?? []).length > 0) return NIMIC;
  if (platit && eAbonamentPlatitActiv(platit, acum) && platit.plan_expires_at) {
    return { fel: "plan", plan: platit.plan, pana: platit.plan_expires_at };
  }
  if (asteapta.error || profil.error || !profil.data) return NIMIC;

  const randuri = asteapta.data ?? [];
  if (randuri.some((r) => r.sursa === "testare" && eTestareActiva(r, acum))) return { fel: "testare" };
  if (randuri.length > 0) return NIMIC;

  const p = profil.data;
  return p.testarea_folosita_la === null && p.plan === "free" && p.plan_expires_at === null ? { fel: "testare" } : NIMIC;
}

/** Are contul dreptul la testare? (`ofertaPasuluiDePlan`, pentru probe si pentru cine intreaba doar atat.) */
export async function areDreptLaTestare(admin: ClientBaza, userId: string, acum: number = Date.now()): Promise<boolean> {
  return (await ofertaPasuluiDePlan(admin, userId, acum)).fel === "testare";
}
