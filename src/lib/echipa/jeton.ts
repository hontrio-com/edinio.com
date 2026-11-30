import { createHash, randomBytes } from "node:crypto";

/*
 * JETONUL UNEI INVITATII IN ECHIPA (docs/magazine-si-roluri/PLAN.md, capitolul 5.6).
 *
 * Jetonul pleaca o singura data, in legatura din e-mail. In baza se tine doar AMPRENTA lui (sha256): cine citeste
 * tabelul de invitatii nu poate accepta in locul celui invitat, fiindca din amprenta nu se poate reface jetonul.
 *
 * 32 de octeti luati la intamplare = 256 de biti: nu se poate ghici, deci amprenta nu are nevoie de sare.
 *
 * Forma jetonului si adresa invitatiei stau in `./invitatie-in-asteptare` (fara `node:crypto`, ca sa poata fi citite
 * si din stratul de intrare al aplicatiei).
 */

export { caleaInvitatiei, eJeton } from "./invitatie-in-asteptare";

/** Cate zile e valabila o invitatie. */
export const ZILE_INVITATIE = 7;

export function jetonNou(): string {
  return randomBytes(32).toString("base64url");
}

export function amprentaJetonului(jeton: string): string {
  return createHash("sha256").update(jeton).digest("hex");
}

/** Clipa pana la care e valabila o invitatie trimisa acum. */
export function expirareaInvitatiei(acum: Date = new Date()): Date {
  return new Date(acum.getTime() + ZILE_INVITATIE * 24 * 60 * 60 * 1000);
}
