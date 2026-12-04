/**
 * Starea pe care o aplica recitirea unei comenzi de marketplace, sau `null` cand nu e de schimbat nimic.
 *
 * ═══ ⚠ NU COBOARA NICIODATA ═══
 *
 * Marketplace-urile nu au toate starile noastre. La Okazii nu exista „expediata”: dupa ce comerciantul emite AWB-ul,
 * comanda e „shipped” la noi si inca „confirmed” la ei. La Altex, „In progress” poate ramane asa pana la livrare.
 * Aplicata orbeste, recitirea ar fi coborat comanda inapoi la fiecare trecere, iar lista ar fi aratat-o „de
 * expediat” desi coletul e pe drum.
 *
 * ⚠ Anularea si restituirea trec mereu (sunt capat de drum), dar nu una peste alta: o comanda anulata nu devine
 * „restituita” din recitire, si invers.
 */
export type StareComanda = "pending" | "confirmed" | "processing" | "shipped" | "delivered" | "cancelled" | "refunded";

const RANG: Record<string, number> = { pending: 0, confirmed: 1, processing: 2, shipped: 3, delivered: 4 };

export function stareaDeAplicat(curenta: string | null | undefined, dinMarketplace: StareComanda): StareComanda | null {
  const c = String(curenta ?? "pending");
  if (dinMarketplace === c) return null;
  if (dinMarketplace === "cancelled" || dinMarketplace === "refunded") {
    if (c === "cancelled" || c === "refunded") return null;
    return dinMarketplace;
  }
  if (c === "cancelled" || c === "refunded") return null;
  return (RANG[dinMarketplace] ?? 0) > (RANG[c] ?? 0) ? dinMarketplace : null;
}
