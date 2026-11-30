/*
 * INVITATIA CARE ISI ASTEAPTA OMUL (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.6).
 *
 * Omul deschide legatura din e-mail fara sa fie logat. Intra in cont (sau isi face unul) si trebuie sa ajunga INAPOI
 * la invitatie, nu in panoul lui si nu la pasii de deschidere a unui magazin. Browserul tine minte jetonul invitatiei
 * intr-un cookie, pus cand se deschide pagina ei, iar cele trei locuri care hotarasc unde ajunge omul dupa intrare
 * (parola, codul de intrare, intoarcerea de la Google) il citesc.
 *
 * ⚠ Cookie-ul nu da nimic: e un jeton pe care omul il are oricum in e-mail, iar acceptarea cere tot sesiunea lui si
 * adresa la care a fost trimisa invitatia. Adresa de intoarcere se construieste DOAR dintr-un sir cu forma unui jeton,
 * deci nu poate trimite omul in alta parte.
 *
 * Modul PUR, fara importuri: il citeste si stratul de intrare al aplicatiei (`lib/supabase/middleware.ts`).
 */

/** Cookie-ul in care sta jetonul invitatiei deschise in acest browser. */
export const COOKIE_INVITATIE = "edinio_invitatie";

/** O ora: destul cat sa intre omul in cont sau sa-si faca unul. `httpOnly`: pagina nu are de ce sa-l citeasca. */
export const OPTIUNI_COOKIE_INVITATIE = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 60,
};

/** Forma unui jeton: 32 de octeti scrisi cu alfabetul sigur pentru adrese (43 de caractere). */
const FORMA_JETON = /^[A-Za-z0-9_-]{43}$/;

/** Arata sirul ca un jeton? Tot ce nu arata asa e respins inainte de orice intrebare pusa bazei. */
export function eJeton(valoare: unknown): valoare is string {
  return typeof valoare === "string" && FORMA_JETON.test(valoare);
}

const PREFIX = "/invitatie/";

/** Adresa unei invitatii in aplicatie. */
export function caleaInvitatiei(jeton: string): string {
  return `${PREFIX}${jeton}`;
}

/** Jetonul din adresa paginii unei invitatii (`/invitatie/<jeton>`), sau `null` daca adresa nu e una. */
export function jetonulDinCale(cale: string): string | null {
  if (!cale.startsWith(PREFIX)) return null;
  const rest = cale.slice(PREFIX.length).replace(/\/$/, "");
  return eJeton(rest) ? rest : null;
}

/** Unde se intoarce omul dupa intrarea in cont, daca are o invitatie care il asteapta: valoarea cookie-ului, verificata. */
export function caleaInvitatieiInAsteptare(valoareCookie: string | null | undefined): string | null {
  return eJeton(valoareCookie) ? caleaInvitatiei(valoareCookie) : null;
}
