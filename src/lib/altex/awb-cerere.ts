/**
 * Cererea de AWB prin Altex (`POST /sales/order/{id}/awb/generate`) si motivele de anulare. PUR: se poate proba.
 *
 * ⚠ Specificatia cere toate campurile ca formular (multipart), inclusiv destinatarul si codurile postale. Altex nu da
 * codul postal in comanda, deci il completeaza omul; telefonul expeditorului se cere „10 digits”.
 */

export const MOTIVE_ANULARE: Record<number, string> = {
  0: "Alt motiv",
  1: "Produsul nu mai este pe stoc",
  2: "Eroare de preț",
  3: "Probleme de logistică",
};

export interface CerereAwbAltex {
  curierId: number;
  locatieId: number;
  colete: number;
  greutateKg: number;
  lungimeCm: number;
  latimeCm: number;
  inaltimeCm: number;
  valoareDeclarata: number;
  asigurare: boolean;
  format: "A4" | "10x14";
  expeditor: { nume: string; persoana: string; telefon: string; adresa: string; judet: string; oras: string; codPostal: string };
  destinatar: { persoana: string; telefon: string; adresa: string; judet: string; oras: string; codPostal: string };
}

const tx = (v: unknown, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Ce lipseste sau e gresit in cerere, sau `null`. Mesajele le citeste omul. */
export function cerereAwbGresita(c: CerereAwbAltex): string | null {
  if (!Number.isSafeInteger(c.curierId) || c.curierId <= 0) return "Alege curierul.";
  if (!Number.isSafeInteger(c.locatieId) || c.locatieId <= 0) return "Alege locația de ridicare (depozitul înregistrat la Altex).";
  if (!Number.isInteger(c.colete) || c.colete < 1 || c.colete > 20) return "Numărul de colete trebuie să fie între 1 și 20.";
  const g = Number(c.greutateKg);
  if (!Number.isFinite(g) || g <= 0 || g > 1000) return "Greutatea trebuie să fie între 0,01 și 1000 kg.";
  for (const [nume, v] of [["lungimea", c.lungimeCm], ["lățimea", c.latimeCm], ["înălțimea", c.inaltimeCm]] as const) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1 || n > 500) return `Dimensiunea (${nume}) trebuie să fie între 1 și 500 cm.`;
  }
  if (!Number.isFinite(Number(c.valoareDeclarata)) || Number(c.valoareDeclarata) < 0) return "Valoarea declarată nu e validă.";
  const e = c.expeditor, d = c.destinatar;
  if (!tx(e.nume) || !tx(e.persoana)) return "Completează numele expeditorului și persoana de contact.";
  if (!/^\d{10}$/.test(tx(e.telefon).replace(/\D/g, ""))) return "Telefonul expeditorului trebuie să aibă 10 cifre.";
  if (!tx(e.adresa) || !tx(e.judet) || !tx(e.oras)) return "Completează adresa, județul și orașul expeditorului.";
  if (!/^\d{6}$/.test(tx(e.codPostal))) return "Codul poștal al expeditorului trebuie să aibă 6 cifre.";
  if (!tx(d.persoana) || !tx(d.telefon)) return "Completează destinatarul și telefonul lui.";
  if (!tx(d.adresa) || !tx(d.judet) || !tx(d.oras)) return "Completează adresa, județul și orașul destinatarului.";
  if (!/^\d{6}$/.test(tx(d.codPostal))) return "Codul poștal al destinatarului trebuie să aibă 6 cifre (Altex nu îl dă în comandă).";
  return null;
}

/** Campurile formularului, in ordinea din specificatie. Exportat ca sa se poata proba fara retea. */
export function campuriAwb(c: CerereAwbAltex): [string, string][] {
  const n = (v: number, z = 2) => String(Math.round(v * 10 ** z) / 10 ** z);
  return [
    ["courier_id", String(c.curierId)],
    ["address_id", String(c.locatieId)],
    ["destination_city", tx(c.destinatar.oras)],
    ["sender_name", tx(c.expeditor.nume)],
    ["sender_contact_person", tx(c.expeditor.persoana)],
    ["sender_phone", tx(c.expeditor.telefon).replace(/\D/g, "")],
    ["sender_address", tx(c.expeditor.adresa, 255)],
    ["sender_county", tx(c.expeditor.judet)],
    ["sender_city", tx(c.expeditor.oras)],
    ["sender_postalcode", tx(c.expeditor.codPostal)],
    ["destination_contact_person", tx(c.destinatar.persoana)],
    ["destination_phone", tx(c.destinatar.telefon).replace(/[^\d+]/g, "")],
    ["destination_address", tx(c.destinatar.adresa, 255)],
    ["destination_county", tx(c.destinatar.judet)],
    ["destination_postalcode", tx(c.destinatar.codPostal)],
    ["order_packages", String(c.colete)],
    ["order_weight", n(c.greutateKg)],
    ["order_height", n(c.inaltimeCm, 0)],
    ["order_size", n(c.latimeCm, 0)],
    ["order_length", n(c.lungimeCm, 0)],
    ["declared_value", n(c.valoareDeclarata)],
    ["apply_insurance", c.asigurare ? "1" : "0"],
    ["order_awb_format", c.format === "10x14" ? "1" : "0"],
    ["document_type", "pdf"],
  ];
}
