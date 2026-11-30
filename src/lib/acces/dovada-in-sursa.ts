/*
 * Cum arata IN SURSA dovada „magazinul e al celui logat”, pentru probele care citesc textul codului.
 *
 * Zeci de probe pazesc acelasi lucru in locuri diferite: ca o ruta sau o actiune dovedeste proprietatea magazinului
 * (si o dovedeste cu clientul de SESIUNE, nu cu cel de serviciu, care ar raspunde „da” oricui) INAINTE sa citeasca un
 * secret, sa trimita bani inapoi sau sa serveasca un fisier. Pana la poarta unica, fiecare cauta in text
 * `.eq("user_id", user.id)`. Acum dovada e o chemare a portii din `./magazin`, iar forma ei sta aici, o singura data:
 * cand poarta primeste o forma noua (etapele E2 si E7 din docs/magazine-si-roluri/PLAN.md), se schimba un rand, nu
 * cate o expresie in fiecare proba.
 *
 * Ce cere expresia: numele portii (`magazinulMeu` si rudele ei pentru „magazinul primit e al contului”,
 * `magazinulCurent` pentru „magazinul in care lucreaza contul”, care e tot al lui prin constructie, `magazinulNumit`
 * pentru „magazinul numit de cerere”, verificat la fel), apoi `supabase`
 * (asa se numeste, peste tot in cod, clientul facut din sesiunea omului) si contul lui. O chemare cu alt client, de
 * pilda `magazinulMeu(admin, ...)`, NU e dovada si nu se potriveste.
 * `magazinulVerificat` e numele sub care poarta e importata acolo unde fisierul avea deja o functie locala
 * `magazinulMeu`.
 */
export const DOVADA_MAGAZIN = /magazinul(?:Meu|MeuSauNimic|Verificat|Curent|Numit)\(supabase, (?:user\.id|userId)[,)]/;

/** Pozitia primei dovezi in text, sau -1 daca lipseste. Pentru probele care verifica ORDINEA pasilor. */
export function pozitiaDovezii(sursa: string): number {
  return sursa.search(DOVADA_MAGAZIN);
}
