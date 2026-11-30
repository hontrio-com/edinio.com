import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import type { PlataVerificata } from "@/lib/edinio-marketing/verdict-plata";
import { eAbonamentPlatitActiv, ePlanPlatit } from "./forma";
import { abonamentulInAsteptare, abonamentulSeCitesteDePeCont } from "./magazin";

/*
 * FARA PLATA, FARA MAGAZIN, pe magazin (etapa E3 din docs/magazine-si-roluri/PLAN.md).
 *
 * Regula e din 12.10.2026, cand s-a scos testarea gratuita: un magazin se creeaza numai dupa o plata confirmata.
 * Pana la E3 „plata” insemna „contul are un plan platit activ”, iar un cont cu plan platit putea crea oricate
 * magazine pe el. Acum abonamentul e al magazinului, deci fiecare magazin nou CONSUMA o plata: randul care il
 * asteapta in `abonamente_magazin` (`cont_in_asteptare`) trece pe magazin chiar in tranzactia care il creeaza
 * (declansatorul `businesses_revendica_abonamentul`). Aici se verifica, INAINTE de creare, ca randul acela exista.
 */

type ClientBaza = SupabaseClient<Database>;

export type AbonamentPentruMagazinNou =
  | { ok: true }
  /**
   * `fara-plata`: nu exista nicio plata care sa astepte un magazin.
   * `plata-folosita`: sesiunea e platita, dar abonamentul ei a creat deja un magazin.
   * `indisponibil`: nu s-a putut afla (Stripe sau baza n-au raspuns); se reincearca, nu se plateste din nou.
   */
  | { ok: false; motiv: "fara-plata" | "plata-folosita" | "indisponibil" };

/** Data pana la care e platit un abonament abia cumparat. Aceeasi socoteala ca in webhook, pana vine factura. */
export function expirareaLaCumparare(interval: "monthly" | "annual" | null, acum: Date = new Date()): Date {
  const d = new Date(acum.getTime());
  if (interval === "annual") d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d;
}

/**
 * Are omul un abonament platit care sa astepte magazinul pe care vrea sa-l creeze?
 *
 * Doua drumuri, ca inainte:
 *  - a venit de la o plata si Stripe o confirma (`plata.ok`). Webhookul a scris de obicei randul in asteptare; daca
 *    n-a ajuns inca, randul se scrie AICI, din sesiunea verificata, ca magazinul sa nu astepte dupa el. Unicitatea
 *    din baza (o plata = un rand in asteptare) face ca webhookul, cand soseste, sa-l gaseasca pe acesta.
 *  - nu a venit de la o plata (a inchis fila dupa ce a platit, a revenit alta data): are un rand platit si neexpirat
 *    care asteapta.
 *
 * ⚠ O PLATA NU CREEAZA DOUA MAGAZINE. Daca abonamentul sesiunii sta deja pe un magazin, sesiunea a fost folosita.
 *
 * In starea „de pe cont” (`ABONAMENT_DE_PE_CONT=1`) regula e cea de dinainte de E3: plata confirmata, sau plan
 * platit activ pe cont.
 */
export async function abonamentulPentruMagazinNou(
  admin: ClientBaza,
  userId: string,
  plata: PlataVerificata,
): Promise<AbonamentPentruMagazinNou> {
  const dinAsteptare = async (): Promise<AbonamentPentruMagazinNou> => {
    if (eAbonamentPlatitActiv(await abonamentulInAsteptare(admin, userId))) return { ok: true };
    /* „Nu stiu” nu e „n-a platit”: cand Stripe n-a raspuns, pagina reincearca; nu trimitem omul la o plata noua. */
    const nuStim = plata.ok || plata.motiv === "indisponibil";
    return { ok: false, motiv: nuStim ? "indisponibil" : "fara-plata" };
  };

  if (abonamentulSeCitesteDePeCont()) return plata.ok ? { ok: true } : dinAsteptare();
  if (!plata.ok || !plata.abonamentStripe || !ePlanPlatit(plata.plan)) return dinAsteptare();

  const abonamentStripe = plata.abonamentStripe;
  /** Ce e cu randul acestei plati: asteapta inca un magazin, a creat deja unul, sau nu exista. */
  const randulPlatii = async (): Promise<"asteapta" | "folosit" | "lipsa" | "necitit"> => {
    const { data: randuri, error } = await admin
      .from("abonamente_magazin").select("id, business_id").eq("stripe_subscription_id", abonamentStripe);
    if (error) return "necitit";
    if (!randuri?.length) return "lipsa";
    return randuri.some((r) => r.business_id === null) ? "asteapta" : "folosit";
  };
  const raspuns = (stare: "asteapta" | "folosit" | "lipsa" | "necitit"): AbonamentPentruMagazinNou =>
    stare === "asteapta" ? { ok: true } : { ok: false, motiv: stare === "folosit" ? "plata-folosita" : "indisponibil" };

  const inainte = await randulPlatii();
  if (inainte !== "lipsa") return raspuns(inainte);

  const { error: eScriere } = await admin.from("abonamente_magazin").insert({
    cont_in_asteptare: userId,
    plan: plata.plan,
    plan_interval: plata.interval === "annual" ? "annual" : "monthly",
    plan_expires_at: expirareaLaCumparare(plata.interval).toISOString(),
    payment_failed_at: null,
    stripe_customer_id: plata.clientStripe,
    stripe_subscription_id: abonamentStripe,
    sursa: "stripe",
  });
  if (!eScriere) return { ok: true };
  if (eScriere.code !== "23505") return { ok: false, motiv: "indisponibil" };
  /*
   * 23505: randul platii a aparut intre citire si scriere. Baza nu lasa doua randuri nascute in asteptare pe aceeasi
   * plata, NICI dupa ce un magazin l-a luat pe primul, deci se intreaba din nou ce e cu el: scris de webhook si inca
   * in asteptare (bine), sau luat deja de un magazin creat de o cerere trimisa deodata cu asta (plata folosita).
   */
  return raspuns(await randulPlatii());
}
