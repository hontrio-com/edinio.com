import { createAdminClient } from "@/lib/supabase/admin";
import { MESAJ_STAREA_IN_BASELINKER, procesataInBaseLinker } from "@/lib/orders/origin";

/**
 * Portile din Edinio pentru comenzile vitrinei procesate in BaseLinker. Aceleasi reguli ca la easySales
 * (`easysales/paza.ts`):
 *
 *   starea      NU, dupa trimitere (vine din BaseLinker). Inainte, numai anularea: declansatorul o trece `anulata`;
 *   editarea    liniile si adresa NU, dupa trimitere (ar ramane altfel la ei);
 *   stergerea   NU, dupa trimitere (la ei comanda ramane);
 *   plata       DA: e contabilitatea Edinio; la o plata online marcata „platita”, comanda chiar trebuie sa plece.
 *
 * „Inainte de trimitere” inseamna: asteapta plata, asteapta plecarea, sau a fost refuzata fara sa fi ajuns vreodata
 * la ei (`eroare` fara `bl_order_id`). O comanda in curs de trimitere (`in_curs`) poate fi deja la ei, deci NU.
 *
 * ⚠ CAD INCHIS: daca legatura nu se poate citi, nu se lasa nimic sa treaca.
 * Fisierul NU e „use server”: se cheama din actiuni, dupa garda proprietarului.
 */

export const STARI_BL_INAINTE_DE_TRIMITERE: ReadonlySet<string> = new Set(["asteapta_plata", "de_trimis"]);

const MESAJ_NECITITA = "Nu am putut verifica legătura comenzii cu BaseLinker. Încearcă din nou peste câteva momente.";
const MESAJ_ANULATA =
  "Comanda a fost anulată înainte să plece în BaseLinker. Ca s-o redeschizi, folosește întâi „Preia în Edinio” din pagina comenzii.";

interface Legatura { stare: string | null; blOrderId: number | null }

async function legatura(orderId: string): Promise<Legatura | null> {
  const { data, error } = await createAdminClient().from("baselinker_comenzi").select("stare, bl_order_id").eq("order_id", orderId).maybeSingle();
  if (error) return null;
  const r = data as { stare?: string; bl_order_id?: number | null } | null;
  return { stare: r?.stare ?? null, blOrderId: r?.bl_order_id ?? null };
}

/** Comanda n-a ajuns (si nu e pe drum) la ei. PURA. */
export function netrimisa(l: Legatura): boolean {
  if (l.stare === null || STARI_BL_INAINTE_DE_TRIMITERE.has(l.stare)) return true;
  return l.stare === "eroare" && l.blOrderId === null;
}

/** Paza starii (`updateOrder`). `null` = trece. */
export async function refuzaStareaBaseLinker(
  orderSource: unknown, orderId: string, statusNou: string, statusVechi: string | null,
): Promise<string | null> {
  if (!procesataInBaseLinker(orderSource) || statusNou === statusVechi) return null;
  const leg = await legatura(orderId);
  if (!leg) return MESAJ_NECITITA;
  if (leg.stare === "anulata") return MESAJ_ANULATA;
  if (statusNou === "cancelled" && netrimisa(leg)) return null;
  return MESAJ_STAREA_IN_BASELINKER;
}

/** Paza editarii si a stergerii. `null` = trece (comanda inca netrimisa). */
export async function refuzaModificareaBaseLinker(
  orderSource: unknown, orderId: string, ce: "editarea" | "stergerea",
): Promise<string | null> {
  if (!procesataInBaseLinker(orderSource)) return null;
  const leg = await legatura(orderId);
  if (!leg) return MESAJ_NECITITA;
  if (netrimisa(leg) || leg.stare === "anulata") return null;
  return ce === "stergerea"
    ? "Comanda a fost trimisă în BaseLinker și nu se poate șterge de aici: acolo rămâne. Anuleaz-o cu „Anulează în BaseLinker”."
    : "Comanda a fost trimisă în BaseLinker: produsele și adresa se schimbă acolo. Modificate aici, n-ar ajunge la ei.";
}
