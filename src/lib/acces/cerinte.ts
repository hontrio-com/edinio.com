import type { Permisiune } from "./permisiuni";

/*
 * CE CERE O CHEMARE A PORTII, si cine trece de ea (docs/magazine-si-roluri/PLAN.md, capitolul 6.2).
 *
 * Fiecare actiune, ruta si pagina a panoului spune portii (`./magazin`) CE cere: o permisiune (`comenzi.editeaza`),
 * oricare dintr-o lista, „orice om care lucreaza in magazin” sau „doar proprietarul”. Aici stau felurile de cerinta,
 * regula de trecere si listele folosite in mai multe locuri.
 *
 * Modul PUR (fara importuri de server): il citesc si poarta, si harta bazei (`./permisiuni-baza`), si componentele
 * de client care ascund ce omul nu poate face.
 */

/** Cerinta „doar proprietarul”: stergerea magazinului, mutarea proprietatii, rolul unui administrator. */
export const DOAR_PROPRIETARUL = "proprietar" as const;
/** Cerinta „orice om care lucreaza in magazin”: proprietarul sau un membru activ, cu orice rol (cadrul panoului). */
export const ORICE_MEMBRU = "membru" as const;

/** Ce cere o chemare a portii: o permisiune, oricare dintr-o lista, orice membru, sau doar proprietarul. */
export type Cerinta = Permisiune | readonly Permisiune[] | typeof DOAR_PROPRIETARUL | typeof ORICE_MEMBRU;

export interface RolMembru {
  id: string;
  /** Cheia rolului de sistem (`manager`, `operator-comenzi` ...), sau `null` la un rol propriu al magazinului. */
  cheie: string | null;
  nume: string;
}

/** In ce calitate lucreaza un om intr-un magazin. */
export type Calitate =
  | { fel: "proprietar" }
  | { fel: "membru"; rol: RolMembru; permisiuni: readonly string[] };

/** Permisiunile numite de o cerinta; lista goala la „orice membru” si la „doar proprietarul”. */
export function permisiunileCerintei(cerinta: Cerinta): readonly Permisiune[] {
  if (cerinta === DOAR_PROPRIETARUL || cerinta === ORICE_MEMBRU) return [];
  return typeof cerinta === "string" ? [cerinta] : cerinta;
}

/** Trece calitatea asta de cerinta? Proprietarul trece de orice. */
export function trece(calitate: Calitate, cerinta: Cerinta): boolean {
  if (calitate.fel === "proprietar") return true;
  if (cerinta === DOAR_PROPRIETARUL) return false;
  if (cerinta === ORICE_MEMBRU) return true;
  return permisiunileCerintei(cerinta).some((p) => calitate.permisiuni.includes(p));
}

/** Are omul ce cere `cerinta`, in calitatea asta? Pentru meniu si butoane: adevarul ramane la poarta. */
export function areVoie(calitate: Calitate | null | undefined, cerinta: Cerinta): boolean {
  return !!calitate && trece(calitate, cerinta);
}

/**
 * Cerinta e o FAPTA, adica schimba ceva (nu o simpla vedere)? Faptele se scriu in jurnalul magazinului.
 * O lista e fapta numai daca niciuna dintre permisiunile ei nu e de vedere.
 */
export function eFapta(cerinta: Cerinta): boolean {
  if (eCitire(cerinta)) return false;
  const cerute = permisiunileCerintei(cerinta);
  return cerute.length > 0 && cerute.every((p) => !p.endsWith(".vede"));
}

/*
 * O CITIRE care cere o permisiune de fapta.
 *
 * Unele citiri sunt ale celui care face fapta, nu ale oricui vede modulul: istoricul designului il deschide cine
 * editeaza designul, preturile curierilor din fereastra de AWB le cere cine emite AWB-uri, cheia salvata a unei
 * integrari o foloseste cine o administreaza. Permisiunea ceruta ramane cea de fapta; lipseste doar urma din jurnal,
 * fiindca jurnalul magazinului scrie ce SCHIMBA ceva (PLAN.md, 5.7).
 *
 * Fara semnul acesta, simpla deschidere a paginii de teme scria in jurnal „Editează designul și temele”, iar a paginii
 * SMSO sau Oblio, „Conectează integrări și le schimbă cheile” (vazut in browser, la proba cap-coada din 01.12.2026).
 *
 * Semnul sta pe LISTA intoarsa, ca proprietate cu cheie de simbol, deci trece neschimbat prin ajutatoarele care doar
 * dau cerinta mai departe. O lista copiata il pierde, iar atunci urma se scrie: greseala cade in partea sigura.
 * `Symbol.for` da acelasi simbol in orice copie a modulului.
 *
 * ⚠ Ce se insemneaza cu `citire` sta scris in `citirile-nu-lasa-urma.test.ts`: o functie care schimba ceva nu are ce
 * cauta acolo.
 */
const SEMN_CITIRE = Symbol.for("edinio.acces.citire");

/** Aceeasi cerinta, insemnata ca citire: poarta verifica la fel, jurnalul nu scrie nimic. */
export function citire(cerinta: Cerinta): Cerinta {
  if (cerinta === DOAR_PROPRIETARUL || cerinta === ORICE_MEMBRU) return cerinta;
  const lista: Permisiune[] = typeof cerinta === "string" ? [cerinta] : [...cerinta];
  Object.defineProperty(lista, SEMN_CITIRE, { value: true });
  return Object.freeze(lista);
}

/** E cerinta insemnata ca citire, cu `citire(...)`? */
export function eCitire(cerinta: Cerinta): boolean {
  return typeof cerinta === "object" && (cerinta as unknown as Record<symbol, unknown>)[SEMN_CITIRE] === true;
}

/**
 * Permisiunea cu care se noteaza in jurnal trecerea de o cerinta: prima din lista pe care omul o are (proprietarul
 * le are pe toate, deci prima).
 */
export function permisiuneaFolosita(calitate: Calitate, cerinta: Cerinta): Permisiune | null {
  const cerute = permisiunileCerintei(cerinta);
  if (calitate.fel === "proprietar") return cerute[0] ?? null;
  return cerute.find((p) => calitate.permisiuni.includes(p)) ?? null;
}

// ───────────────────────────── liste folosite in mai multe locuri ─────────────────────────────
// O lista inseamna „oricare dintre ele”. Aceleasi liste le foloseste harta bazei, ca poarta si baza sa spuna la fel.

/** Listarile pe marketplace-uri apar si pe paginile de produse: le vede cine vede integrarile sau produsele. */
export const VEDE_LISTARI = ["integrari.vede", "produse.vede"] as const satisfies readonly Permisiune[];

/**
 * O listare (publicare, retragere, maparea categoriilor) o schimba cine administreaza integrarile sau cine editeaza
 * produsele. Conectarea, cheile si setarile integrarii raman la `integrari.administreaza`.
 */
export const SCHIMBA_LISTARI = ["integrari.administreaza", "produse.editeaza"] as const satisfies readonly Permisiune[];

/** Comenzile, retururile si AWB-urile venite din marketplace-uri apar si la comenzi. */
export const VEDE_COMENZI_DIN_AFARA = ["integrari.vede", "comenzi.vede"] as const satisfies readonly Permisiune[];

/** Orice schimbare a unei comenzi existente. */
export const SCRIE_COMENZI = [
  "comenzi.editeaza", "comenzi.anuleaza", "comenzi.awb", "comenzi.facturi",
] as const satisfies readonly Permisiune[];

/**
 * Facturarea automata o porneste ORICE fapta pe o comanda (schimbarea starii, un AWB, o anulare):
 * e automatizarea magazinului, nu hotararea omului care a apasat. De aceea trece cu oricare dintre ele.
 * `comenzi.facturi` e prima, ca in jurnal sa apara ca emitere de factura.
 */
export const ORICE_FAPTA_PE_COMENZI = [
  "comenzi.facturi", "comenzi.editeaza", "comenzi.anuleaza", "comenzi.awb",
] as const satisfies readonly Permisiune[];

/**
 * Un fisier urcat in timpul lucrului (poza unui produs, a unei pagini, sigla) intra in biblioteca magazinului si
 * fara `media.incarca`: altfel ar ramane un fisier pe care nu-l mai poate sterge nimeni.
 */
export const INCARCA_FISIERE = [
  "media.incarca", "produse.editeaza", "design.editeaza", "pagini.editeaza", "formulare.editeaza", "setari.magazin.editeaza",
] as const satisfies readonly Permisiune[];

/** Pagina de Setari se deschide cu oricare dintre vederile ei; fiecare sectiune isi cere apoi permisiunea ei. */
export const VEDE_SETARI = [
  "setari.magazin.vede", "setari.vanzare.vede", "setari.clienti.vede", "setari.legal.vede",
] as const satisfies readonly Permisiune[];

/** Editorul magazinului il deschide cine editeaza designul sau paginile; fiecare salvare isi cere apoi permisiunea ei. */
export const EDITEAZA_VITRINA = ["design.editeaza", "pagini.editeaza"] as const satisfies readonly Permisiune[];

// ───────────────────────────── cerinte care atarna de ce se cere ─────────────────────────────

/** Starile care inseamna ca o comanda a fost data inapoi. */
const STARI_DE_ANULARE: ReadonlySet<string> = new Set(["cancelled", "refunded"]);

/**
 * Ce cere schimbarea starii unei comenzi: anularea si rambursarea (starea comenzii sau a platii) cer
 * `comenzi.anuleaza`; orice alta schimbare, `comenzi.editeaza`. Fara `veche` (schimbarea in masa) starea ceruta se
 * socoteste schimbata.
 */
export function cerintaStariiComenzii(
  noua: { stare?: string; plata?: string },
  veche?: { stare?: string | null; plata?: string | null },
): "comenzi.anuleaza" | "comenzi.editeaza" {
  const stareaSeSchimba = noua.stare !== undefined && noua.stare !== veche?.stare;
  const plataSeSchimba = noua.plata !== undefined && noua.plata !== veche?.plata;
  if (stareaSeSchimba && STARI_DE_ANULARE.has(noua.stare ?? "")) return "comenzi.anuleaza";
  if (plataSeSchimba && noua.plata === "refunded") return "comenzi.anuleaza";
  return "comenzi.editeaza";
}
