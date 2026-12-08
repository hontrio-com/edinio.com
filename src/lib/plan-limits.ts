import { eTestareActiva } from "@/lib/abonament/forma";

export const PLAN_PRODUCT_LIMITS: Record<string, number> = {
  free:    10,
  basic:   500,
  premium: 2500,
  ultra:   Infinity,
};

export function getProductLimit(plan: string): number {
  return PLAN_PRODUCT_LIMITS[plan] ?? PLAN_PRODUCT_LIMITS.free;
}

/*
 * ⚠ TESTAREA GRATUITA ARE LIMITA PLANULUI BASIC (hotararea lui, 08.12.2026: „Gratuit, cu 500 produse”). Planul ramane
 * `free` (branding, fara echipa), dar produsele se numara ca la Basic cat tine testarea, ca omul sa-si poata incerca
 * magazinul cu catalogul lui si cu datele demo ale temei. Dupa sfarsitul ei magazinul se inchide pana la un plan, deci
 * nu ramane nimic de oprit: produsele puse raman, iar Basic (cel mai mic plan) are aceeasi limita.
 *
 * ⚠ ORICE LIMITA DE PRODUSE SE CITESTE DE AICI, din abonamentul intreg, nu din `getProductLimit(plan)`: planul singur
 * nu stie de testare (proba `src/lib/abonament/testare-gratuita.test.ts` cauta chemarile ramase pe plan).
 */
export const LIMITA_IN_TESTARE = PLAN_PRODUCT_LIMITS.basic;

/** Limita de produse a unui abonament: cat tine testarea gratuita, a planului Basic; altfel a planului. */
export function limitaDeProduse(a: { plan: string; plan_expires_at: string | null }, acum: number = Date.now()): number {
  return eTestareActiva(a, acum) ? LIMITA_IN_TESTARE : getProductLimit(a.plan);
}

/*
 * Cate produse are magazinul se numara in `lib/abonament/magazin.ts` (`numaraProduseleMagazinului`).
 *
 * Pana la etapa E3 (docs/magazine-si-roluri/PLAN.md) planul era al CONTULUI, iar numaratoarea de aici mergea peste
 * toate magazinele lui: numarata pe magazin, al doilea magazin ar fi dublat limita. Acum planul e al MAGAZINULUI,
 * fiecare cu abonamentul si limita lui, deci numaratoarea a trecut langa plan.
 */
