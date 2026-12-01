import "server-only";

import type { PlatiMagazin } from "@/lib/magazin/stergere";

/*
 * ANULAREA ABONAMENTELOR DE PLATA, cand dispare ce plateau: un magazin, un cont (01.12.2026).
 *
 * Trei locuri sterg lucruri pentru care cineva plateste: proprietarul isi sterge magazinul, omul isi sterge contul,
 * administratorul platformei sterge un cont. Inainte de asta, fiecare isi facea (ori nu-si facea) socoteala lui:
 *   - stergerea magazinului (etapa E8) anula tot ce ar mai putea taxa omul si se oprea daca o anulare cadea;
 *   - stergerea contului anula numai abonamentele „active” si INGHITEA esecul fiecarei anulari: un abonament cu plata
 *     restanta (Stripe il mai reincearca saptamani) ori unul a carui anulare a cazut ramanea viu, iar omul era taxat
 *     mai departe fara cont din care sa-l opreasca;
 *   - stergerea din panoul de Admin nu anula nimic.
 * Acum toate trei trec pe aici.
 */

/** Statusurile Stripe ale unui abonament incheiat: nu mai taxeaza pe nimeni. Toate celelalte se anuleaza. */
export const ABONAMENT_INCHEIAT: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);

/** Serviciul de plati, cat le trebuie stergerilor. `null` = nicio cheie aici (nu se poate nici intreba, nici anula). */
export function platileStripe(): PlatiMagazin | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return {
    async activeAleClientului(clientId) {
      const { stripe } = await import("@/lib/stripe");
      /* Toate cele care ar mai putea taxa omul, nu doar cele „active”: si cele cu plata restanta sau in proba. */
      const lista = await stripe.subscriptions.list({ customer: clientId, status: "all", limit: 100 });
      return lista.data.filter((a) => !ABONAMENT_INCHEIAT.has(a.status)).map((a) => a.id);
    },
    async anuleaza(abonamentId) {
      const { stripe } = await import("@/lib/stripe");
      try {
        const abonament = await stripe.subscriptions.retrieve(abonamentId);
        if (ABONAMENT_INCHEIAT.has(abonament.status)) return;
      } catch (e) {
        /* Abonamentul nu mai exista la serviciul de plati: nu mai e nimic de anulat. */
        if ((e as { code?: string } | null)?.code === "resource_missing") return;
        throw e;
      }
      await stripe.subscriptions.cancel(abonamentId);
    },
  };
}

export interface AnulareaClientilor {
  /** Cate abonamente s-au anulat pana la capat ori pana la primul esec. */
  anulate: number;
  /** `true` = o intrebare ori o anulare a cazut: ce a ramas neanulat nu se stie, deci nu se merge mai departe. */
  esec: boolean;
}

/**
 * Anuleaza tot ce ar mai putea taxa clientii de plata dati (ai unui cont care se sterge).
 *
 * ⚠ SE OPRESTE LA PRIMUL ESEC si il spune. Cine cheama nu sterge nimic dupa un esec: un cont sters cu un abonament
 * ramas viu inseamna un om taxat luna de luna, fara cont din care sa-l opreasca si fara rand in baza dupa care sa-l
 * mai gasim. Aceeasi regula ca la stergerea magazinului (`lib/magazin/stergere.ts`).
 */
export async function anuleazaAbonamenteleClientilor(plati: PlatiMagazin, clienti: readonly string[]): Promise<AnulareaClientilor> {
  let anulate = 0;
  for (const client of new Set(clienti)) {
    let abonamente: string[];
    try {
      abonamente = await plati.activeAleClientului(client);
    } catch {
      return { anulate, esec: true };
    }
    for (const abonament of abonamente) {
      try {
        await plati.anuleaza(abonament);
        anulate++;
      } catch {
        return { anulate, esec: true };
      }
    }
  }
  return { anulate, esec: false };
}
