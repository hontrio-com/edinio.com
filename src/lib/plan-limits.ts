export const PLAN_PRODUCT_LIMITS: Record<string, number> = {
  free:    10,
  basic:   500,
  premium: 2500,
  ultra:   Infinity,
};

export function getProductLimit(plan: string): number {
  return PLAN_PRODUCT_LIMITS[plan] ?? PLAN_PRODUCT_LIMITS.free;
}

export function isAtProductLimit(plan: string, currentCount: number): boolean {
  const limit = getProductLimit(plan);
  return currentCount >= limit;
}

/*
 * Cate produse are magazinul se numara in `lib/abonament/magazin.ts` (`numaraProduseleMagazinului`).
 *
 * Pana la etapa E3 (docs/magazine-si-roluri/PLAN.md) planul era al CONTULUI, iar numaratoarea de aici mergea peste
 * toate magazinele lui: numarata pe magazin, al doilea magazin ar fi dublat limita. Acum planul e al MAGAZINULUI,
 * fiecare cu abonamentul si limita lui, deci numaratoarea a trecut langa plan.
 */
