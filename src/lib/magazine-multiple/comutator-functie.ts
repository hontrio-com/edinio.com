/*
 * „ADAUGA UN MAGAZIN”: la vedere doar pentru conturile numite (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Planul cere ca deschiderea unui al doilea magazin sa stea, la lansare, „in spatele unui comutator de functie pornit
 * doar la contul tau”: restul lucrarii (abonamentul pe magazin, datele pe magazin, magazinul curent) urca pentru toata
 * lumea, iar butonul apare intai la un singur om, care il incearca pe datele adevarate.
 *
 * Variabila de mediu `MAGAZINE_MULTIPLE` (doar pe server):
 *  - lipsa sau goala: nimeni;
 *  - `toti`: toata lumea;
 *  - altfel: identificatorii conturilor, despartiti prin virgula.
 *
 * ⚠ Comutatorul pazeste ADAUGAREA, nu schimbarea magazinului. Un cont care are deja mai multe magazine (contul
 * tehnic al temelor, de pilda) le vede si trece intre ele oricum: altfel ar ramane blocat in cel mai nou.
 *
 * ⚠ Se verifica pe SERVER in trei locuri, nu doar la desenarea butonului: pagina „Adauga un magazin”, ruta de plata
 * (cand plata e pentru un magazin nou si contul are deja unul) si `createBusiness` (la fel). Un buton ascuns nu
 * opreste o cerere scrisa de mana.
 */

const TOTI = "toti";

export function poateAdaugaMagazine(contId: string, valoare: string | undefined = process.env.MAGAZINE_MULTIPLE): boolean {
  const curat = (valoare ?? "").trim();
  if (!curat) return false;
  if (curat.toLowerCase() === TOTI) return true;
  return curat.split(",").map((bucata) => bucata.trim().toLowerCase()).filter(Boolean).includes(contId.toLowerCase());
}
