/*
 * Forma abonamentului unui magazin si regulile PURE despre el (fara baza, fara ceas ascuns), ca sa poata fi probate
 * dand cazuri si folosite si din componentele de client. Citirea sta in `./magazin.ts`, scrierea in `./scriere.ts`.
 */

/** Campurile abonamentului, cu numele coloanelor din `abonamente_magazin` (aceleasi ca pe `users_profile`). */
export interface RandAbonament {
  plan: string;
  plan_interval: string | null;
  plan_expires_at: string | null;
  payment_failed_at: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

/**
 * `citit` = randul exista. `lipsa` = magazinul nu are abonament. `necitit` = baza n-a raspuns.
 * „Nu are” inchide magazinul pana la plata; „nu stiu” nu inchide nimic. Vezi `motivInactivMagazin`.
 */
export type StareAbonament = "citit" | "lipsa" | "necitit";

export interface AbonamentMagazin extends RandAbonament {
  stare: StareAbonament;
}

export const COLOANE_ABONAMENT =
  "plan, plan_interval, plan_expires_at, payment_failed_at, stripe_customer_id, stripe_subscription_id" as const;

/** Aceleasi campuri, cate exista pe cont (acolo nu s-a tinut niciodata abonamentul Stripe, doar clientul). */
export const COLOANE_ABONAMENT_PE_CONT =
  "plan, plan_interval, plan_expires_at, payment_failed_at, stripe_customer_id" as const;

const GOL: RandAbonament = {
  plan: "free",
  plan_interval: null,
  plan_expires_at: null,
  payment_failed_at: null,
  stripe_customer_id: null,
  stripe_subscription_id: null,
};

export const ABONAMENT_LIPSA: AbonamentMagazin = Object.freeze({ stare: "lipsa", ...GOL });
export const ABONAMENT_NECITIT: AbonamentMagazin = Object.freeze({ stare: "necitit", ...GOL });

/** Planurile care se platesc, de la cel mai mic la cel mai mare. `free` (si vechiul `trial`) nu sunt abonament. */
export const PLANURI_PLATITE = ["basic", "premium", "ultra"] as const;

export function ePlanPlatit(plan: string | null | undefined): boolean {
  return (PLANURI_PLATITE as readonly string[]).includes(plan ?? "");
}

function rangulPlanului(plan: string | null | undefined): number {
  return (PLANURI_PLATITE as readonly string[]).indexOf(plan ?? "") + 1;
}

function clipa(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Abonament PLATIT si ACTIV: plan platit cu data de expirare in viitor. Regula cu care se creeaza un magazin
 * („fara plata, fara magazin”): un plan platit FARA data (asezat de mana de un administrator) nu ajunge.
 */
export function eAbonamentPlatitActiv(
  a: Pick<RandAbonament, "plan" | "plan_expires_at"> | null | undefined,
  acum: number = Date.now(),
): boolean {
  if (!a || !ePlanPlatit(a.plan)) return false;
  const expira = clipa(a.plan_expires_at);
  return expira !== null && expira > acum;
}

/**
 * Abonamentul opreste VITRINA? (pagina magazinului, cosul, finalizarea comenzii, zona de cont a clientilor)
 *
 * Regula vitrinei, scrisa pana la E3 in sase locuri, litera cu litera: magazinul nu are abonament, adica plan gratuit
 * cu data TRECUTA, sau, din E3, niciun rand de abonament. Suspendarea (`businesses.suspended_until`) o verifica
 * fiecare loc inainte, fiindca are deja magazinul in mana si nu mai cere nimic bazei.
 *
 * ⚠ E MAI BLANDA decat regula panoului (`motivInactivMagazin`), dinadins: un plan platit expirat de mult nu inchide
 * vitrina aici, il inchide gratia pusa de webhook sau de cronul de reconciliere. Nu se „aliniaza” intr-un sens sau
 * altul fara o hotarare: de regula asta atarna daca un magazin mai poate lua comenzi.
 *
 * ⚠ `necitit` NU opreste nimic: o citire cazuta nu inchide magazinul unui comerciant care plateste.
 */
export function abonamentulOpresteVitrina(a: AbonamentMagazin, acum: number = Date.now()): boolean {
  if (a.stare === "lipsa") return true;
  if (a.plan !== "free" && a.plan !== "trial") return false;
  const expira = clipa(a.plan_expires_at);
  return expira !== null && expira < acum;
}

/**
 * TESTAREA GRATUITA (readusa pe 08.12.2026, `docs/testare-gratuita/TESTAREA-GRATUITA.md`): planul `free` cu o data de
 * sfarsit. Asa arata si testarile dinainte de 12.10.2026, si randul scris de `porneste_testarea` (sursa `testare`),
 * deci regula sta pe FORMA, nu pe sursa: o testare pusa de mana de un administrator e tot o testare.
 *
 * ⚠ `free` FARA data nu e o testare (asa arata un cont care nu si-a terminat inscrierea), iar `lipsa` si `necitit` nu
 * sunt nici ele: au `free` fara data.
 */
export function eTestare(a: Pick<RandAbonament, "plan" | "plan_expires_at"> | null | undefined): boolean {
  return !!a && (a.plan === "free" || a.plan === "trial") && clipa(a.plan_expires_at) !== null;
}

/** O testare care inca tine: data de sfarsit e in viitor. */
export function eTestareActiva(
  a: Pick<RandAbonament, "plan" | "plan_expires_at"> | null | undefined,
  acum: number = Date.now(),
): boolean {
  if (!a || !eTestare(a)) return false;
  return (clipa(a.plan_expires_at) ?? 0) > acum;
}

/** O testare a carei data a trecut: magazinul e inchis pana la un plan (`getInactiveReason` da `trial`). */
export function eTestareExpirata(
  a: Pick<RandAbonament, "plan" | "plan_expires_at"> | null | undefined,
  acum: number = Date.now(),
): boolean {
  return !!a && eTestare(a) && !eTestareActiva(a, acum);
}

/**
 * Dintre abonamentele care ASTEAPTA un magazin, pe care il ia magazinul nou.
 *
 * ⚠ ACEEASI ORDINE ca declansatorul `privat.revendica_abonamentul_in_asteptare` din baza: intai unul platit si
 * neexpirat, apoi cel care expira cel mai tarziu (fara data la urma). Poarta din `createBusiness` intreaba „are omul
 * un abonament care asteapta?” cu functia asta, iar baza il ia pe cel ales de declansator: daca cele doua ar alege
 * diferit, poarta ar spune „da” pentru un rand si magazinul ar primi altul.
 */
export function celMaiBunAbonament<T extends Pick<RandAbonament, "plan" | "plan_expires_at">>(
  randuri: readonly T[],
  acum: number = Date.now(),
): T | null {
  let ales: T | null = null;
  for (const r of randuri) {
    if (!ales) { ales = r; continue; }
    const [a, b] = [eAbonamentPlatitActiv(r, acum), eAbonamentPlatitActiv(ales, acum)];
    if (a !== b) { if (a) ales = r; continue; }
    const [ea, eb] = [clipa(r.plan_expires_at), clipa(ales.plan_expires_at)];
    if (ea !== null && (eb === null || ea > eb)) ales = r;
  }
  return ales;
}

/**
 * Planul „contului”, acolo unde ecranul arata un singur plan pentru un om (lista de utilizatori din admin, e-mailurile
 * automate): cel mai bun dintre abonamentele magazinelor lui. Intai cele VII (platit, cu data in viitor sau fara
 * data), apoi planul mai mare, apoi expirarea cea mai tarzie. Cu un singur magazin e chiar abonamentul lui.
 */
export function abonamentulDeAratatPeCont<T extends Pick<RandAbonament, "plan" | "plan_expires_at">>(
  randuri: readonly T[],
  acum: number = Date.now(),
): T | null {
  const viu = (r: T) => {
    if (!ePlanPlatit(r.plan)) return false;
    const expira = clipa(r.plan_expires_at);
    return expira === null || expira > acum;
  };
  let ales: T | null = null;
  for (const r of randuri) {
    if (!ales) { ales = r; continue; }
    const [a, b] = [viu(r), viu(ales)];
    if (a !== b) { if (a) ales = r; continue; }
    const [ra, rb] = [rangulPlanului(r.plan), rangulPlanului(ales.plan)];
    if (ra !== rb) { if (ra > rb) ales = r; continue; }
    const [ea, eb] = [clipa(r.plan_expires_at), clipa(ales.plan_expires_at)];
    /* Intre doua planuri la fel: „fara data” (nu expira) bate orice data; altfel data mai tarzie. */
    if (eb !== null && (ea === null || ea > eb)) ales = r;
  }
  return ales;
}

/**
 * Abonamentul de aratat pentru FIECARE cont, din lista tuturor abonamentelor (cu proprietarii lor): paginile de admin
 * si exportul arata un plan pe om. Conturile fara niciun abonament lipsesc din harta: pentru ele planul e `free`.
 */
export function abonamentelePeConturi<T extends { cont: string } & Pick<RandAbonament, "plan" | "plan_expires_at">>(
  toate: readonly T[],
  acum: number = Date.now(),
): Map<string, T> {
  const peCont = new Map<string, T[]>();
  for (const a of toate) peCont.set(a.cont, [...(peCont.get(a.cont) ?? []), a]);
  const alese = new Map<string, T>();
  for (const [cont, randuri] of peCont) {
    const ales = abonamentulDeAratatPeCont(randuri, acum);
    if (ales) alese.set(cont, ales);
  }
  return alese;
}

/**
 * Cate abonamente PLATITE sunt, numarate ca unitati care platesc: unul pentru fiecare client Stripe, iar pentru
 * planurile platite fara client Stripe (asezate de mana), unul pe cont.
 *
 * Nu „cate randuri”: un cont vechi cu 30 de magazine acoperite de acelasi plan are 30 de randuri si plateste (cel
 * mult) o data. Si nu „cate conturi”: un om cu doua magazine si doua abonamente plateste de doua ori. Pentru conturile
 * cu un singur magazin iese exact numarul de dinainte de E3 (conturi cu plan platit).
 */
export function abonamentelePlatitoare<T extends { cont: string } & Pick<RandAbonament, "plan" | "stripe_customer_id">>(
  toate: readonly T[],
): T[] {
  const unitati = new Map<string, T>();
  for (const a of toate) {
    if (!ePlanPlatit(a.plan)) continue;
    const cheie = a.stripe_customer_id ? `client:${a.stripe_customer_id}` : `cont:${a.cont}`;
    const avut = unitati.get(cheie);
    /* Acelasi client pe mai multe randuri: se tine planul cel mai mare (toate au, de regula, acelasi). */
    if (!avut || rangulPlanului(a.plan) > rangulPlanului(avut.plan)) unitati.set(cheie, a);
  }
  return [...unitati.values()];
}

/**
 * Ce scrie panoul de Admin langa un magazin, in lista magazinelor unui om: planul lui, „fara abonament”, sau nimic.
 *
 * ⚠ „Nu stiu” nu e „nu are”: cand citirea a cazut (`necitit`, sau nicio citire) nu se scrie nici planul, nici „fara
 * abonament”. Un „Gratuit” ghicit langa un magazin platit l-ar fi facut pe om sa-i schimbe planul de mana.
 */
export function planulDeAratatInAdmin(a: Pick<AbonamentMagazin, "stare" | "plan"> | null): { plan: string | null; faraAbonament: boolean } {
  if (!a || a.stare === "necitit") return { plan: null, faraAbonament: false };
  if (a.stare === "lipsa") return { plan: null, faraAbonament: true };
  return { plan: a.plan, faraAbonament: false };
}
