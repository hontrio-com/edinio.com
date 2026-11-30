import { stareMagazin, type MagazinPentruStare } from "@/lib/stare-magazin";

/*
 * LISTA DIN COMUTATORUL DE MAGAZIN (etapa E5 din docs/magazine-si-roluri/PLAN.md): ce stie browserul despre fiecare
 * magazin al omului. Doar ce se arata: nume, adresa, sigla, bulina de stare si, cand e cazul, ca abonamentul lui are
 * o problema. Niciun plan, nicio data, niciun identificator de plata.
 */

/** Ce are abonamentul unui magazin de spus in comutator. `null`: e in regula, sau nu s-a putut citi (nu se ghiceste). */
export type AbonamentInComutator = "inchis" | "restant" | null;

export interface MagazinDeAles {
  id: string;
  nume: string;
  /** Domeniul propriu, sau `edinio.com/<adresa>`. */
  adresa: string | null;
  sigla: string | null;
  culoare: string;
  /** Bulina de langa adresa: aceeasi regula ca in cardul magazinului (`stareMagazin`). */
  stare: { culoare: string; text: string };
  abonament: AbonamentInComutator;
}

export interface MagazinBrut extends MagazinPentruStare {
  id: string;
  store_name: string | null;
  business_name: string;
  slug: string | null;
  logo_url: string | null;
  primary_color: string | null;
}

const CULOARE_IMPLICITA = "#07c527";

export function numeleMagazinului(m: { store_name: string | null; business_name: string }): string {
  return m.store_name?.trim() || m.business_name?.trim() || "Magazinul tău";
}

export function adresaMagazinului(m: { custom_domain: string | null; slug: string | null }): string | null {
  if (m.custom_domain) return m.custom_domain;
  return m.slug ? `edinio.com/${m.slug}` : null;
}

/**
 * Magazinele contului, in forma pentru comutator. Ordinea e a listei primite (cel mai nou primul, ca in
 * `magazineleContului`), cu magazinul curent mutat in fata: omul isi vede intai locul in care e.
 */
export function magazinePentruComutator(
  magazine: readonly MagazinBrut[],
  curent: string | null,
  abonament: (id: string) => AbonamentInComutator,
): MagazinDeAles[] {
  const lista = magazine.map((m) => ({
    id: m.id,
    nume: numeleMagazinului(m),
    adresa: adresaMagazinului(m),
    sigla: m.logo_url,
    culoare: m.primary_color ?? CULOARE_IMPLICITA,
    stare: stareMagazin(m),
    abonament: abonament(m.id),
  }));
  const i = lista.findIndex((m) => m.id === curent);
  return i > 0 ? [lista[i], ...lista.slice(0, i), ...lista.slice(i + 1)] : lista;
}

/** Cauta in lista dupa nume sau adresa, fara sa conteze literele mari si diacriticele. */
export function filtreazaMagazine(lista: readonly MagazinDeAles[], cautat: string): MagazinDeAles[] {
  const curat = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const q = curat(cautat);
  if (!q) return [...lista];
  return lista.filter((m) => curat(m.nume).includes(q) || curat(m.adresa ?? "").includes(q));
}

/** De la cate magazine in sus apare campul de cautare din comutator. */
export const CAUTARE_DE_LA = 8;
