import type { FirmaFacturare } from "@/lib/billing/firma-abonament";

/*
 * Ciorna unui magazin NOU, in browser, cat omul e plecat la plata (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Magazinul se creeaza abia DUPA plata: omul scrie numele, adresa si telefonul, pleaca la Stripe si se intoarce.
 * Datele asteapta aici. Stau si in `sessionStorage` (aceeasi fila), si in `localStorage` (o fila noua, sau una
 * inchisa din greseala), ca la inscriere.
 *
 * ⚠ CHEIE PROPRIE, alta decat a inscrierii (`onboarding_details`): cele doua drumuri nu se calca.
 *
 * ⚠ CIORNA E A UNUI CONT. Poarta identificatorul celui care a scris-o si se citeste numai de el: in acelasi browser
 * poate intra alt om, iar magazinul lui nu are voie sa porneasca cu numele scris de primul.
 */

export interface CiornaMagazinNou {
  /** Contul care a scris ciorna. */
  cont: string;
  nume: string;
  adresa: string;
  telefon: string;
  /** Firma verificata la plata, pentru factura; ajunge la `createBusiness`, care o verifica din nou. */
  firma?: FirmaFacturare;
}

export const CHEIE_CIORNA_MAGAZIN_NOU = "magazin_nou_ciorna";

type Depozit = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function depozitele(): Depozit[] {
  if (typeof window === "undefined") return [];
  const lista: Depozit[] = [];
  /* Cititul proprietatii poate arunca in navigarea privata. */
  for (const ia of [() => window.sessionStorage, () => window.localStorage]) {
    try { lista.push(ia()); } catch { /* fara acest depozit */ }
  }
  return lista;
}

function citesteDin(d: Depozit): Partial<CiornaMagazinNou> | null {
  try {
    const brut = d.getItem(CHEIE_CIORNA_MAGAZIN_NOU);
    if (!brut) return null;
    const v = JSON.parse(brut) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<CiornaMagazinNou>) : null;
  } catch {
    return null;
  }
}

/** Ciorna contului `cont`, sau `null`. O ciorna scrisa de alt cont nu se intoarce. */
export function citesteCiornaMagazinNou(cont: string, depozite: Depozit[] = depozitele()): Partial<CiornaMagazinNou> | null {
  for (const d of depozite) {
    const c = citesteDin(d);
    if (c && c.cont === cont) return c;
  }
  return null;
}

/** Ciorna are tot ce cere crearea magazinului. */
export function ciornaMagazinNouCompleta(c: Partial<CiornaMagazinNou> | null): c is CiornaMagazinNou {
  return !!c && typeof c.cont === "string" && c.cont.length > 0
    && typeof c.nume === "string" && c.nume.trim().length >= 2
    && typeof c.adresa === "string" && c.adresa.length >= 3
    && typeof c.telefon === "string" && c.telefon.length > 0;
}

/** Adauga la ciorna contului `cont`. O ciorna ramasa de la alt cont e inlocuita, nu completata. */
export function scrieCiornaMagazinNou(cont: string, parte: Partial<Omit<CiornaMagazinNou, "cont">>, depozite: Depozit[] = depozitele()): void {
  const noua = { ...(citesteCiornaMagazinNou(cont, depozite) ?? {}), ...parte, cont };
  const text = JSON.stringify(noua);
  for (const d of depozite) {
    try { d.setItem(CHEIE_CIORNA_MAGAZIN_NOU, text); } catch { /* plin sau interzis: ramane in celalalt */ }
  }
}

export function stergeCiornaMagazinNou(depozite: Depozit[] = depozitele()): void {
  for (const d of depozite) {
    try { d.removeItem(CHEIE_CIORNA_MAGAZIN_NOU); } catch { /* nimic de sters */ }
  }
}
