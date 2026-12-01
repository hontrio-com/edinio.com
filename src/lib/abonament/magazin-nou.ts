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
 * ⚠⚠ „PLATITA SI A OMULUI” NU AJUNGE CA SA SE SCRIE UN RAND DIN SESIUNE (01.12.2026). Identificatorul sesiunii vine
 * din browser, iar Stripe arata „platita” orice sesiune platita candva de omul acela, pe veci. Randul se scrie din
 * sesiune numai daca:
 *   - plata a fost facuta PENTRU UN MAGAZIN NOU (`pentruMagazinNou`). Sesiunea cu care omul si-a platit magazinul
 *     existent ar fi dat, trimisa aici, inca un magazin; iar abonamentul ar fi ramas legat de randul celui nou, deci
 *     reinnoirile magazinului adevarat s-ar fi scris pe cel fals;
 *   - abonamentul ei e in viata si la zi (`abonamentViu`). Sesiunea unui magazin sters intre timp (randul a plecat
 *     cu el, abonamentul e anulat) ar fi dat, la fiecare trimitere, inca o luna gratuita;
 *   - data scrisa e cea pana la care a platit Stripe (`platitPanaLa`), nu „de azi intr-o luna”.
 * Altfel se merge numai pe ce asteapta deja in tabel (scris de webhook ori copiat de pe cont la trecere). Cand Stripe
 * n-a dat starea abonamentului, raspunsul e „nu stiu”: pagina reincearca, iar webhookul isi scrie randul.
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

  /*
   * Randul platii nu exista. Din sesiune il scrie numai o plata facuta pentru un magazin nou, cu abonamentul in viata
   * (vezi antetul). Orice alta sesiune platita merge doar pe ce asteapta deja: daca nu asteapta nimic, omul n-a platit
   * pentru un magazin nou.
   */
  if (!plata.pentruMagazinNou || plata.abonamentViu === false) {
    return eAbonamentPlatitActiv(await abonamentulInAsteptare(admin, userId)) ? { ok: true } : { ok: false, motiv: "fara-plata" };
  }
  if (plata.abonamentViu === null) return dinAsteptare();

  const { error: eScriere } = await admin.from("abonamente_magazin").insert({
    cont_in_asteptare: userId,
    plan: plata.plan,
    plan_interval: plata.interval === "annual" ? "annual" : "monthly",
    plan_expires_at: plata.platitPanaLa ?? expirareaLaCumparare(plata.interval).toISOString(),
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
