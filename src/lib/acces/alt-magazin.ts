/*
 * „LUCRUL ACESTA E DIN ALT MAGAZIN AL TAU” (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Cateva pagini din panou deschid un lucru dupa identificatorul lui (o comanda, un formular) din ORICE magazin al
 * omului: asa ajunge la ele linkul „Vezi comanda” din e-mail. Cat timp omul avea un singur magazin, era totuna. Cu
 * doua, comanda magazinului B s-ar fi deschis sub numele, meniul si clopotelul magazinului A, in care se afla
 * browserul. Pagina trimite atunci la `/dashboard/alt-magazin`, care trece browserul in magazinul lucrului si se
 * intoarce la el.
 *
 * Aici sta doar adresa trecerii si regula caii de intoarcere, ca sa poata fi probate fara pagina.
 */

export const CALE_ALT_MAGAZIN = "/dashboard/alt-magazin";

const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Calea la care se intoarce omul dupa trecere, sau `/dashboard` daca cea primita nu e una a panoului.
 *
 * ⚠ Vine din adresa, deci din afara. Se primeste numai o cale de pe ACEST site, din panou: incepe cu `/dashboard`,
 * fara gazda (`//alt-site.ro`), fara bara inversa (pe care browserele o citesc ca `/`), fara caractere de control si
 * fara trecerea insasi (o bucla). Altfel pagina ar fi fost o redirectare deschisa, gazduita pe domeniul platformei.
 */
export function caleaDeIntoarcere(primita: unknown): string {
  if (typeof primita !== "string") return "/dashboard";
  const cale = primita.trim();
  if (cale.length > 500) return "/dashboard";
  if (!/^\/dashboard(?:[/?#]|$)/.test(cale)) return "/dashboard";
  if (cale.includes("//") || cale.includes("\\")) return "/dashboard";
  /* Fara caractere de control (taburi, randuri noi): unele browsere le sar, deci doua bare cu un tab intre ele ar fi citite ca o gazda. */
  if (/[\u0000-\u001f\u007f]/.test(cale)) return "/dashboard";
  if (cale === CALE_ALT_MAGAZIN || cale.startsWith(`${CALE_ALT_MAGAZIN}?`) || cale.startsWith(`${CALE_ALT_MAGAZIN}/`)) return "/dashboard";
  return cale;
}

/** Adresa trecerii in magazinul `magazin`, cu intoarcerea la `inapoi`. */
export function adresaTrecerii(magazin: string, inapoi: string): string {
  return `${CALE_ALT_MAGAZIN}?magazin=${encodeURIComponent(magazin)}&inapoi=${encodeURIComponent(caleaDeIntoarcere(inapoi))}`;
}

/** Magazinul cerut in adresa trecerii, daca arata a identificator. */
export function magazinulTrecerii(primit: unknown): string | null {
  return typeof primit === "string" && ARATA_A_ID.test(primit) ? primit : null;
}

/**
 * Calea pusa intr-un E-MAIL catre o pagina a panoului.
 *
 * Cand mesajul e despre un magazin anume (abonamentul lui, o plata esuata, un retur), legatura trece prin
 * `/dashboard/alt-magazin`: omul cu mai multe magazine ajunge in magazinul despre care e mesajul, nu in cel in care se
 * afla browserul lui. Altfel „Reactiveaza magazinul” i-ar fi deschis abonamentul CELUILALT magazin, cel platit. La un
 * cont cu un singur magazin trecerea duce direct la pagina, fara niciun ecran intre.
 *
 * Fara magazin (mesaje despre cont) sau cu unul care nu arata a identificator, ramane calea simpla.
 */
export function caleaDinEmail(cale: string, magazin?: string | null): string {
  const id = magazinulTrecerii(magazin);
  return id ? adresaTrecerii(id, cale) : cale;
}
