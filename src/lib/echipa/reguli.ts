import {
  CHEIE_ADMINISTRATOR, MODULE, PERMISIUNI, ePermisiune, limitaDeMembri, type Modul, type Permisiune,
} from "@/lib/acces/permisiuni";
import type { Calitate } from "@/lib/acces/cerinte";

/*
 * REGULILE ECHIPEI: cine pe cine poate invita, schimba, suspenda si scoate
 * (docs/magazine-si-roluri/PLAN.md, capitolele 5.4 si 5.6, hotararea D12).
 *
 * Poarta de pe server raspunde la „are omul `echipa.administreaza` in magazinul asta?”. Aici stau regulile de
 * DEASUPRA ei, care privesc doi oameni deodata:
 *
 *   1. PROPRIETARUL poate tot. Nu are rand de membru, deci nimeni nu-l poate schimba, suspenda sau scoate.
 *   2. Rolul de ADMINISTRATOR il da si il ia doar proprietarul: un administrator nu face alt administrator si nu
 *      atinge un administrator.
 *   3. NU POTI DA CE NU AI. Un membru cu `echipa.administreaza` da doar roluri ale caror permisiuni le are toate si
 *      schimba doar oameni ale caror permisiuni le are toate. Altfel, un om cu un rol propriu care are doar echipa
 *      si-ar putea face (lui sau altcuiva) un rol cu tot.
 *   4. NIMENI NU-SI SCHIMBA SINGUR locul in echipa (rolul, starea). Poate doar sa plece.
 *
 * Modul PUR (fara baza, fara cerere): probat dand cazuri si folosit si de interfata, ca sa ascunda ce oricum ar fi
 * refuzat. Adevarul ramane pe server: actiunile cheama aceleasi functii.
 */

/** Un rol, cat trebuie stiut despre el ca sa se judece o fapta. */
export interface RolJudecat {
  /** Cheia rolului de sistem (`administrator`, `manager`, ...); `null` la un rol propriu al magazinului. */
  cheie: string | null;
  /** Magazinul rolului; `null` la un rol de sistem. */
  business_id: string | null;
  permisiuni: readonly string[];
}

export type Verdict = { voie: true } | { voie: false; motiv: string };

const DA: Verdict = { voie: true };
const nu = (motiv: string): Verdict => ({ voie: false, motiv });

/** E rolul de sistem „Administrator”? Un rol propriu cu toate permisiunile NU e: regula 2 priveste rolul, nu puterea. */
export function eRolulAdministrator(rol: Pick<RolJudecat, "cheie" | "business_id">): boolean {
  return rol.business_id === null && rol.cheie === CHEIE_ADMINISTRATOR;
}

/** Le are omul pe toate? Proprietarul le are pe toate. */
export function leArePeToate(actor: Calitate, permisiuni: readonly string[]): boolean {
  if (actor.fel === "proprietar") return true;
  const ale = new Set<string>(actor.permisiuni);
  return permisiuni.every((p) => ale.has(p));
}

/** Poate omul sa dea rolul acesta (la invitare sau la schimbarea rolului unui membru)? */
export function poateDaRolul(actor: Calitate, rol: RolJudecat, magazinId: string): Verdict {
  if (rol.business_id !== null && rol.business_id !== magazinId) return nu("Rolul acesta este al altui magazin.");
  if (actor.fel === "proprietar") return DA;
  if (eRolulAdministrator(rol)) return nu("Doar proprietarul magazinului poate da rolul de Administrator.");
  if (!leArePeToate(actor, rol.permisiuni)) return nu("Nu poți da un rol care are mai multe drepturi decât ai tu.");
  return DA;
}

/** Poate omul sa schimbe locul in echipa al altui membru (rolul, suspendarea, scoaterea)? */
export function poateSchimbaMembrul(
  actor: Calitate,
  actorId: string,
  tinta: { userId: string; rol: RolJudecat },
): Verdict {
  if (tinta.userId === actorId) return nu("Nu îți poți schimba singur locul în echipă.");
  if (actor.fel === "proprietar") return DA;
  if (eRolulAdministrator(tinta.rol)) return nu("Doar proprietarul magazinului poate schimba un administrator.");
  if (!leArePeToate(actor, tinta.rol.permisiuni)) return nu("Nu poți schimba un om care are mai multe drepturi decât tine.");
  return DA;
}

/**
 * Poate omul sa scrie un rol propriu cu permisiunile `noi`? La editare se judeca si cele `vechi`: un om nu micsoreaza
 * un rol mai puternic decat el (ar lua altora drepturi pe care el nu le poate da inapoi).
 */
export function poateScrieRolul(actor: Calitate, noi: readonly string[], vechi?: readonly string[]): Verdict {
  if (actor.fel === "proprietar") return DA;
  if (vechi && !leArePeToate(actor, vechi)) return nu("Nu poți schimba un rol care are mai multe drepturi decât ai tu.");
  if (!leArePeToate(actor, noi)) return nu("Nu poți pune într-un rol drepturi pe care nu le ai.");
  return DA;
}

const MODULUL = (p: Permisiune): Modul => p.slice(0, p.lastIndexOf(".")) as Modul;
const FAPTA = (p: Permisiune): string => p.slice(p.lastIndexOf(".") + 1);

/** Are modulul fapta „vede”? */
function areVedere(modul: Modul): boolean {
  return Object.prototype.hasOwnProperty.call(MODULE[modul].fapte, "vede");
}

/** Vederea de care atarna o fapta: `comenzi.editeaza` -> `comenzi.vede`. `null` daca fapta e chiar vederea sau modulul n-are una. */
export function vedereaFaptei(p: Permisiune): Permisiune | null {
  const modul = MODULUL(p);
  if (FAPTA(p) === "vede" || !areVedere(modul)) return null;
  return `${modul}.vede` as Permisiune;
}

/** Faptele care atarna de vederea `p` (`comenzi.vede` -> `comenzi.editeaza`, ...). Goala daca `p` nu e o vedere. */
export function fapteleVederii(p: Permisiune): Permisiune[] {
  if (FAPTA(p) !== "vede") return [];
  const modul = MODULUL(p);
  return PERMISIUNI.filter((x) => x !== p && MODULUL(x) === modul);
}

/** Panoul principal il vede orice om din echipa: pagina se deschide oricui, iar clopotelul se citeste cu permisiunea asta. */
export const PERMISIUNE_DE_BAZA: Permisiune = "panou.vede";

/**
 * Permisiunile unui rol propriu, gata de scris: doar chei cunoscute, fara dubluri, in ordinea din lista, CU vederile
 * de care atarna faptele alese si cu panoul principal.
 *
 * De ce se adauga vederile: o fapta fara vederea modulului ei nu atinge nimic. Baza ii arata omului randurile unui
 * modul doar cu `.vede`, iar pagina modulului il intoarce in panou. Un rol cu „Editeaza comenzi” si fara „Vede
 * comenzile” ar fi un rol care pare sa dea ceva si nu da nimic.
 */
export function permisiuniIntregi(alese: readonly unknown[]): Permisiune[] {
  const cerute = new Set<Permisiune>(alese.filter(ePermisiune));
  for (const p of [...cerute]) {
    const vedere = vedereaFaptei(p);
    if (vedere) cerute.add(vedere);
  }
  cerute.add(PERMISIUNE_DE_BAZA);
  return PERMISIUNI.filter((p) => cerute.has(p));
}

/** Numele unui rol propriu, curatat. `null` = nu se poate folosi. */
export function numeDeRol(brut: unknown): string | null {
  if (typeof brut !== "string") return null;
  const nume = brut.replace(/\s+/g, " ").trim();
  if (nume.length < 2 || nume.length > 40) return null;
  return nume;
}

/** O adresa de e-mail, curatata (fara spatii, cu litere mici). `null` = nu arata a adresa. */
export function emailCurat(brut: unknown): string | null {
  if (typeof brut !== "string") return null;
  const adresa = brut.trim().toLowerCase();
  if (adresa.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(adresa)) return null;
  return adresa;
}

export interface LocuriInEchipa {
  /** Cati oameni poate avea echipa pe planul magazinului; `null` = fara limita. */
  limita: number | null;
  /** Locuri ocupate: membrii (activi sau suspendati) si invitatiile care asteapta. */
  ocupate: number;
  /** Cate invitatii se mai pot trimite; `null` = oricate. */
  libere: number | null;
}

/**
 * Locurile din echipa pe planul magazinului (hotararea D3). Un membru suspendat isi tine locul (poate fi reactivat
 * oricand), la fel o invitatie care asteapta; una expirata nu.
 */
export function locuriInEchipa(plan: string | null | undefined, membri: number, invitatiiCareAsteapta: number): LocuriInEchipa {
  const limita = limitaDeMembri(plan);
  const ocupate = membri + invitatiiCareAsteapta;
  return { limita, ocupate, libere: limita === null ? null : Math.max(0, limita - ocupate) };
}
