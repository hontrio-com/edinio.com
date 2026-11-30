/*
 * Planurile dintre care alege omul cand ADAUGA un magazin (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Sunt cele de la inscriere, cu aceleasi nume, preturi si puncte: al doilea magazin plateste un abonament intreg, ca
 * primul (hotararea D4 din plan). Pagina de inscriere isi are lista ei, scrisa in pagina; o proba
 * (`planuri.test.ts`) le tine la un loc, iar pretul se verifica fata de `PLAN_PRICES`.
 */
export const PLANURI_DE_ALES = [
  { id: "basic", name: "Basic", price: 99, pentru: "Pentru început", puncte: ["Până la 500 de produse"] },
  { id: "premium", name: "Premium", price: 249, pentru: "Pentru magazine în creștere", puncte: ["Până la 2.500 de produse", "Manager dedicat"] },
  { id: "ultra", name: "Ultra", price: 499, pentru: "Pentru cataloage mari", puncte: ["Produse nelimitate", "Manager dedicat"] },
] as const;

export type PlanDeAles = (typeof PLANURI_DE_ALES)[number]["id"];

/** Ce au toate planurile, spus sub punctele fiecaruia. */
export const PUNCTE_COMUNE = ["Comenzi nelimitate", "Suport 7 zile din 7"] as const;

export function ePlanDeAles(v: unknown): v is PlanDeAles {
  return typeof v === "string" && PLANURI_DE_ALES.some((p) => p.id === v);
}
