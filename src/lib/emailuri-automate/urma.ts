/*
 * URMA „S-A TRIMIS DEJA” A E-MAILURILOR AUTOMATE, pe magazin (etapa E4 din docs/magazine-si-roluri/PLAN.md).
 *
 * Pana la E4 urma era pe CONT: `email_automations (user_id, email_key)`. Cronul lucra pe un singur magazin de om, deci
 * „nu ai niciun produs” sau „prima comanda” se trimiteau o data pe cont. Cu doua magazine, al doilea n-ar fi primit
 * niciodata e-mailurile lui, fiindca pe ale primului le „primise deja”.
 *
 * Acum:
 *  - un e-mail despre un MAGAZIN isi tine urma pe magazin: cheia poarta magazinul (`<cheie>#<magazin>`), iar randul
 *    are si `business_id`. Unicitatea din baza (`user_id`, `email_key`) ramane cea de pana acum si ajunge: chei
 *    diferite pentru magazine diferite;
 *  - un e-mail al CONTULUI (pasii de inscriere, cand magazinul nu exista inca; „n-ai mai intrat de o saptamana”)
 *    isi tine urma pe cont, cu cheia simpla.
 *
 * ⚠ RANDURILE DE PANA ACUM NU SE PIERD. Un rand vechi (cheia simpla) tine loc pentru ORICE magazin al omului daca nu
 * are magazin, si doar pentru magazinul lui daca a fost completat la trecere. Asa, oricand ar rula completarea
 * (inainte sau dupa urcarea codului), nimeni nu primeste a doua oara un e-mail pe care l-a primit deja.
 */

export interface RandUrma {
  user_id: string;
  business_id: string | null;
  email_key: string;
}

const DESPARTITOR = "#";
const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cheia sub care se scrie in baza e-mailul unui magazin. */
export function cheiaPeMagazin(cheie: string, businessId: string): string {
  return `${cheie}${DESPARTITOR}${businessId}`;
}

/** Desface o cheie din baza in cheia e-mailului si, daca il poarta, magazinul. */
function desface(cheieDinBaza: string): { cheie: string; magazin: string | null } {
  const i = cheieDinBaza.lastIndexOf(DESPARTITOR);
  if (i > 0) {
    const coada = cheieDinBaza.slice(i + 1);
    if (ARATA_A_ID.test(coada)) return { cheie: cheieDinBaza.slice(0, i), magazin: coada };
  }
  return { cheie: cheieDinBaza, magazin: null };
}

export class UrmaTrimiterilor {
  /** `<om>|<cheie>|<magazin>`, cu `*` pentru un rand vechi fara magazin (tine loc pentru orice magazin al omului). */
  private readonly peMagazin = new Set<string>();
  /** `<om>|<cheie>`: s-a trimis vreodata, oricui. */
  private readonly oricui = new Set<string>();

  constructor(randuri: readonly RandUrma[] = []) {
    for (const rand of randuri) this.noteaza(rand);
  }

  /** Tine minte un rand (citit din baza sau abia scris). */
  noteaza(rand: RandUrma): void {
    const { cheie, magazin } = desface(rand.email_key);
    this.oricui.add(`${rand.user_id}|${cheie}`);
    this.peMagazin.add(`${rand.user_id}|${cheie}|${magazin ?? rand.business_id ?? "*"}`);
  }

  /**
   * S-a trimis deja? Cu `businessId`: pentru acel magazin (sau printr-un rand vechi fara magazin). Fara: pe cont,
   * adica oricand, oricarui magazin al omului.
   */
  trimis(userId: string, businessId: string | null, cheie: string): boolean {
    if (businessId === null) return this.oricui.has(`${userId}|${cheie}`);
    return this.peMagazin.has(`${userId}|${cheie}|${businessId}`) || this.peMagazin.has(`${userId}|${cheie}|*`);
  }

  /** Randul de scris in baza ca sa revendici o trimitere. */
  randNou(userId: string, businessId: string | null, cheie: string): RandUrma {
    return {
      user_id: userId,
      business_id: businessId,
      email_key: businessId === null ? cheie : cheiaPeMagazin(cheie, businessId),
    };
  }
}
