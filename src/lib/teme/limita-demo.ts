import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { limitaDeProduse } from "@/lib/plan-limits";
import { abonamentulMagazinului, numaraProduseleMagazinului } from "@/lib/abonament/magazin";
import { pluralRo } from "@/lib/utils/format";
import { externalIdDemo } from "./import-demo";
import { SURSA_DEMO } from "./produse-demo";
import type { SetDateDemo } from "./tipuri";

/*
  ═══════════════════════════════════════════════════════════════════════════
  LIMITA PLANULUI LA „Importă și datele demo” (etapa 18.2 din `docs/editor-magazin/PLAN.md`)
  ═══════════════════════════════════════════════════════════════════════════

  Produsele demo sunt randuri obisnuite in `products`, deci intra in limita de produse a planului ca oricare altele,
  numarata pe MAGAZIN (`numaraProduseleMagazinului`: din etapa E3 planul e al magazinului), ca la adaugarea de mana si
  la importul din fisier: importul demo nu trece de ea. Se numara doar produsele temei care lipsesc din magazin (dupa cod), ca un import repetat sa nu fie oprit de
  cele de data trecuta.
*/

export interface LoculPentruDemo {
  /** Produsele demo care s-ar adauga acum. */
  noi: number;
  /** Limita planului; `null` = fara limita (Ultra). */
  limita: number | null;
  /** Produsele magazinului acum (pana la E3: ale contului, pe toate magazinele lui). */
  produse: number;
  incap: boolean;
}

/** Cate produse ale temei lipsesc din magazin, dupa cod (`<tema>:<cheie>`). */
export function produseDemoNoi(tema: string, date: SetDateDemo, coduri: Iterable<string | null>): number {
  const are = new Set(coduri);
  return date.produse.filter((p) => !are.has(externalIdDemo(tema, p.cheie))).length;
}

export function loculPentruDemo(limita: number, produse: number, noi: number): LoculPentruDemo {
  const faraLimita = !Number.isFinite(limita);
  return { noi, limita: faraLimita ? null : limita, produse, incap: noi === 0 || faraLimita || produse + noi <= limita };
}

/** De ce nu incap datele demo: pe pagina „Teme”, sub bifa oprita, si in refuzul actiunii. */
export function motivulLimitei(loc: LoculPentruDemo): string {
  return `Datele demo adaugă ${pluralRo(loc.noi)}, iar planul tău permite ${pluralRo(loc.limita ?? 0)} (ai deja ${loc.produse.toLocaleString("ro-RO")}).`;
}

/**
 * Citirea, pentru pagina „Teme” si pentru `aplicaTema`, care o reface la apasare (pagina poate fi deschisa de mult).
 * ⚠ Un plan necitit e o eroare, nu „gratuit”: altfel un plan platit ar fi primit, pentru o clipa, limita celui gratuit
 * (ca la `lib/import/committer.ts`).
 */
export async function citesteLoculPentruDemo(
  supabase: SupabaseClient<Database>,
  userId: string,
  businessId: string,
  tema: string,
  date: SetDateDemo,
): Promise<LoculPentruDemo | { error: string }> {
  const context = await citesteContextulPentruDemo(supabase, userId, businessId);
  return "error" in context ? context : loculDinContext(context, tema, date);
}

/** Ce nu depinde de tema: planul magazinului, codurile demo din el si cate produse are. */
export interface ContextPentruDemo {
  limita: number;
  produse: number;
  coduri: (string | null)[];
}

/**
 * Citirea comuna tuturor temelor. Pagina „Teme” o face O DATA si socoteste locul pentru fiecare tema din ea: cu 30 de
 * teme (loturile 1-7), `citesteLoculPentruDemo` pe fiecare facea 90 de interogari identice la fiecare deschidere.
 */
export async function citesteContextulPentruDemo(
  supabase: SupabaseClient<Database>,
  userId: string,
  businessId: string,
): Promise<ContextPentruDemo | { error: string }> {
  /* Planul si limita lui sunt ale MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md). */
  const [abonament, { data: coduri, error: eCoduri }] = await Promise.all([
    abonamentulMagazinului(supabase, businessId),
    supabase.from("products").select("external_id").eq("business_id", businessId).eq("source", SURSA_DEMO),
  ]);
  if (abonament.stare === "necitit") return { error: "planul: nu s-a putut citi" };
  if (eCoduri) return { error: `produsele demo: ${eCoduri.message}` };
  const produse = await numaraProduseleMagazinului(supabase, businessId);
  /* In testarea gratuita, limita planului Basic: datele demo ale temei incap (`limitaDeProduse`). */
  return { limita: limitaDeProduse(abonament), produse, coduri: (coduri ?? []).map((c) => c.external_id) };
}

/**
 * Locul pentru datele demo ale unei teme, din citirea comuna. Etapa 25.3: datele demo ale CELORLALTE teme pleaca la
 * aplicare (in magazin ramane o singura tema demo), deci produsele lor nu mai ocupa loc.
 */
export function loculDinContext(context: ContextPentruDemo, tema: string, date: SetDateDemo): LoculPentruDemo {
  const pleaca = context.coduri.filter((c) => !String(c ?? "").startsWith(`${tema}:`)).length;
  return loculPentruDemo(context.limita, Math.max(0, context.produse - pleaca), produseDemoNoi(tema, date, context.coduri));
}
