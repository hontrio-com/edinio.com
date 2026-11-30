"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { DOAR_PROPRIETARUL, type Cerinta } from "@/lib/acces/cerinte";
import { COOKIE_IMPERSONARE } from "@/lib/auth/marcaj-impersonare";
import { sesiuneCurentaNeconfirmata } from "@/lib/auth/cere-mfa";
import { consumaLimita, mesajLimita, reseteazaLimita } from "@/lib/utils/limita-durabila";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { mutaProprietatea, stergeMagazinul, type PlatiMagazin } from "@/lib/magazin/stergere";
import { removeDomainFromVercel } from "@/lib/vercel";
import { logError } from "@/lib/error-logger";

/*
 * PROPRIETATEA UNUI MAGAZIN: mutarea ei catre alt om si stergerea magazinului (etapa E8 din
 * docs/magazine-si-roluri/PLAN.md, hotararea D8). Amandoua sunt numai ale PROPRIETARULUI, in afara oricarui rol, si
 * niciuna nu se poate intoarce.
 *
 * De aceea omul se confirma de trei ori inainte de fapta (`confirmaOmul`), pe langa poarta:
 *   - nu e o sesiune preluata de suportul Edinio (impersonare): suportul nu sterge si nu da magazine;
 *   - sesiunea a trecut de al doilea factor, daca omul il are;
 *   - a scris numele magazinului (stie CE sterge sau da) si parola contului (e chiar el, nu o sesiune ramasa deschisa).
 *     Un cont fara parola (intrat doar cu Google) nu are ce parola sa dea: la el raman celelalte doua.
 */

type Raspuns = { success: true } | { error: string };

const COLOANE = "id, user_id, store_name, business_name, custom_domain";

/** Proprietarul logat al magazinului, trecut prin poarta. `null` = nu e proprietarul (sau nu e logat). */
async function intrare(cerinta: Cerinta, businessId: string) {
  if (typeof businessId !== "string") return null;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: magazin } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, COLOANE);
  return magazin ? { user, magazin } : null;
}

/** Are contul o parola? (altfel a intrat doar printr-un furnizor, de pilda Google) */
function areParola(user: User): boolean {
  const furnizori = (user.app_metadata?.providers as unknown) ?? [];
  return Array.isArray(furnizori) ? furnizori.includes("email") : user.app_metadata?.provider === "email";
}

/**
 * Confirmarile de dinaintea unei fapte care nu se mai poate intoarce. Intoarce textul refuzului, sau `null`.
 *
 * ⚠ Limita de incercari se consuma inaintea parolei si se reseteaza doar dupa ce toate confirmarile au trecut: cinci
 * incercari la un sfert de ora, pe cont.
 */
async function confirmaOmul(user: User, numeMagazin: string, date: { numeScris?: unknown; parola?: unknown }): Promise<string | null> {
  if ((await cookies()).get(COOKIE_IMPERSONARE)?.value != null) {
    return "Asta nu se poate face dintr-un cont preluat de suportul Edinio. O face proprietarul, din contul lui.";
  }
  const lim = await consumaLimita(`proprietate:${user.id}`, 5, 900, 900);
  if (!lim.permis) return mesajLimita(lim, "Prea multe încercări. Încearcă mai târziu.");

  if (await sesiuneCurentaNeconfirmata(user.id)) return "Termină intrarea în doi pași înainte de a continua.";

  const scris = typeof date.numeScris === "string" ? date.numeScris.trim().toLocaleLowerCase("ro") : "";
  if (!scris || scris !== numeMagazin.trim().toLocaleLowerCase("ro")) return "Numele scris nu este cel al magazinului.";

  if (areParola(user)) {
    if (typeof date.parola !== "string" || date.parola === "") return "Scrie parola contului ca să confirmi.";
    if (!user.email) return "Contul nu are o adresă de e-mail. Scrie-ne din Suport.";
    const { createClient: clientCurat } = await import("@supabase/supabase-js");
    const verificator = clientCurat(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    const { error } = await verificator.auth.signInWithPassword({ email: user.email, password: date.parola });
    if (error) return "Parola este incorectă.";
  }

  await reseteazaLimita(`proprietate:${user.id}`);
  return null;
}

/**
 * Muta proprietatea magazinului catre un om din echipa lui. Fostul proprietar ramane in echipa, ca Administrator.
 * Abonamentul si cardul salvat sunt ale magazinului si raman ale lui.
 */
export async function mutaProprietateaMagazinului(
  businessId: string,
  date: { catre: string; numeScris: string; parola?: string },
): Promise<Raspuns> {
  const intrat = await intrare(DOAR_PROPRIETARUL, businessId);
  if (!intrat) return { error: "Doar proprietarul magazinului îi poate muta proprietatea." };
  const refuz = await confirmaOmul(intrat.user, numeleMagazinului(intrat.magazin), date ?? {});
  if (refuz) return { error: refuz };
  if (typeof date?.catre !== "string" || !/^[0-9a-f-]{36}$/i.test(date.catre)) return { error: "Alege omul căruia îi dai magazinul." };

  const rezultat = await mutaProprietatea(createAdminClient(), intrat.magazin.id, intrat.user.id, date.catre);
  if (!rezultat.ok) return { error: rezultat.mesaj };
  revalidatePath("/dashboard", "layout");
  return { success: true };
}

/** Serviciul de plati, cat ii trebuie stergerii. `null` = nicio cheie aici. */
function platile(): PlatiMagazin | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const INCHEIATE = new Set(["canceled", "incomplete_expired"]);
  return {
    async activeAleClientului(clientId) {
      const { stripe } = await import("@/lib/stripe");
      /* Toate cele care ar mai putea taxa omul, nu doar cele „active”: si cele cu plata restanta sau in proba. */
      const lista = await stripe.subscriptions.list({ customer: clientId, status: "all", limit: 100 });
      return lista.data.filter((a) => !INCHEIATE.has(a.status)).map((a) => a.id);
    },
    async anuleaza(abonamentId) {
      const { stripe } = await import("@/lib/stripe");
      try {
        const abonament = await stripe.subscriptions.retrieve(abonamentId);
        if (INCHEIATE.has(abonament.status)) return;
      } catch (e) {
        /* Abonamentul nu mai exista la serviciul de plati: nu mai e nimic de anulat. */
        if ((e as { code?: string } | null)?.code === "resource_missing") return;
        throw e;
      }
      await stripe.subscriptions.cancel(abonamentId);
    },
  };
}

/**
 * Sterge magazinul cu tot ce tine de el. Contul omului ramane, la fel celelalte magazine ale lui. Dupa stergere,
 * panoul lui cade pe alt magazin in care lucreaza; daca nu mai are niciunul, i se spune asta.
 */
export async function stergeMagazinulMeu(businessId: string, date: { numeScris: string; parola?: string }): Promise<Raspuns> {
  const intrat = await intrare(DOAR_PROPRIETARUL, businessId);
  if (!intrat) return { error: "Doar proprietarul magazinului îl poate șterge." };
  const nume = numeleMagazinului(intrat.magazin);
  const refuz = await confirmaOmul(intrat.user, nume, date ?? {});
  if (refuz) return { error: refuz };

  const rezultat = await stergeMagazinul(
    { admin: createAdminClient(), plati: platile(), scoateDomeniul: removeDomainFromVercel },
    { id: intrat.magazin.id, custom_domain: intrat.magazin.custom_domain },
    intrat.user.id,
  );
  if (!rezultat.ok) {
    /* Un pas cazut dupa ce abonamentul sau domeniul au fost deja atinse trebuie vazut de suport, nu doar de om. */
    if (rezultat.pas === "domeniu" || rezultat.pas === "baza") {
      await logError({
        action: "magazin.stergere",
        message: `Stergerea magazinului s-a oprit la pasul „${rezultat.pas}”`,
        severity: "critical",
        userId: intrat.user.id,
        details: { magazin: intrat.magazin.id, nume, mesaj: rezultat.mesaj },
      });
    }
    return { error: rezultat.mesaj };
  }

  /* Jurnalul magazinului a plecat odata cu el: urma stergerii ramane in jurnalul platformei. */
  await logError({
    action: "magazin.sters",
    message: `Magazinul „${nume}” a fost sters de proprietarul lui`,
    severity: "info",
    userId: intrat.user.id,
    details: { magazin: intrat.magazin.id, abonamenteAnulate: rezultat.abonamenteAnulate, domeniuScos: rezultat.domeniuScos },
  });
  revalidatePath("/dashboard", "layout");
  return { success: true };
}
