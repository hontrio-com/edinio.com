/**
 * Campurile unui raspuns LibraPay, citite dintr-o cerere HTTP. Numai API-uri standard (`Request`), fara Next.
 *
 * LibraPay trimite ACELEASI campuri pe doua drumuri (manualul, capitolul III):
 *
 *   - intoarcerea clientului: prin GET la `BACKREF` (in adresa), ori prin POST daca `BACKREF` are deja variabile GET;
 *   - notificarea (IPN): prin POST, repetata pana raspundem „1”.
 *
 * Manualul nu spune cu ce `Content-Type` vine POST-ul, deci se citesc amandoua formele pe care le poate trimite un
 * server PHP: `application/x-www-form-urlencoded` (un sir) si `multipart/form-data` (cURL cu un tablou).
 *
 * ⚠ SE CITESC OCTETII, NU TEXTUL. Semnatura se face peste octetii campurilor (`strlen` din PHP numara octeti), iar un
 * cititor care decodeaza singur in UTF-8 ar schimba un octet strain in U+FFFD si ar strica verificarea. De aceea adresa
 * si corpul se despart aici, de mana (`citesteCampuriUrlencoded`), nu cu `URLSearchParams`.
 */

import { citesteCampuriFormData, citesteCampuriUrlencoded } from "./semnatura";

/** Un raspuns LibraPay are sub un kilooctet; plafonul taie corpurile care n-au ce cauta aici. */
export const CORP_MAXIM = 64 * 1024;

export type CerereCitita = {
  /** `null` = nu se poate citi ca mesaj (corp prea mare, prea multe campuri, forma necunoscuta). */
  campuri: Map<string, Buffer | null> | null;
  /**
   * Forma cererii, pentru jurnal: NUMAI numele campurilor, niciodata valorile (in ele sunt suma, referintele bancii si,
   * la un mesaj strain, orice).
   */
  forma: { metoda: string; tip: string; octeti: number; nume: string[] };
};

const numeDeJurnal = (campuri: Map<string, Buffer | null> | null): string[] =>
  campuri ? [...campuri.keys()].map((n) => n.replace(/[^A-Za-z0-9_]/g, "?").slice(0, 32)).slice(0, 24) : [];

export async function campuriDinCerere(request: Request): Promise<CerereCitita> {
  const metoda = request.method.toUpperCase();
  const tip = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase().slice(0, 60);

  if (metoda === "GET" || metoda === "HEAD") {
    const interogare = new URL(request.url).search;
    const campuri = interogare.length > CORP_MAXIM ? null : citesteCampuriUrlencoded(interogare);
    return { campuri, forma: { metoda, tip: "", octeti: interogare.length, nume: numeDeJurnal(campuri) } };
  }

  /* Marimea anuntata se crede numai ca sa refuzam devreme; corpul citit se masoara oricum. */
  const anuntat = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(anuntat) && anuntat > CORP_MAXIM) {
    return { campuri: null, forma: { metoda, tip, octeti: anuntat, nume: [] } };
  }

  if (tip === "multipart/form-data") {
    let campuri: Map<string, Buffer | null> | null = null;
    try {
      campuri = citesteCampuriFormData(await request.formData());
    } catch {
      campuri = null;
    }
    return { campuri, forma: { metoda, tip, octeti: Number.isFinite(anuntat) ? anuntat : 0, nume: numeDeJurnal(campuri) } };
  }

  /* Orice altceva se citeste ca sir `a=b&c=d` (asa trimite PHP implicit). Un corp JSON nu are campurile cerute si cade mai departe. */
  let octeti: Buffer;
  try {
    octeti = Buffer.from(await request.arrayBuffer());
  } catch {
    return { campuri: null, forma: { metoda, tip, octeti: 0, nume: [] } };
  }
  if (octeti.length > CORP_MAXIM) return { campuri: null, forma: { metoda, tip, octeti: octeti.length, nume: [] } };
  /* latin1: fiecare octet devine un caracter, deci nimic nu se pierde pana la decodarea `%XX`. */
  const campuri = citesteCampuriUrlencoded(octeti.toString("latin1"));
  return { campuri, forma: { metoda, tip, octeti: octeti.length, nume: numeDeJurnal(campuri) } };
}
