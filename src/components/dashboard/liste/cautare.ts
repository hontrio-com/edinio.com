/*
  Ce se intampla cu campul de cautare al unei liste (Comenzi, Retururi, Decontări, Produse) intre
  ce scrie omul si ce raspunde adresa. Modul PUR, ca regulile sa poata fi probate: carligul din
  `navigare.tsx` (`useCautareServer`) doar le leaga de stare.

  ═══ ⚠ SPATIUL SCRIS SE PIERDEA (gasit pe 02.12.2026, la pagina de Produse) ═══

  Campul trimitea textul CUM ERA, cu tot cu spatiul de la capat, iar serverul il taia (`trim`).
  Adresa intorcea deci altceva decat se trimisese, iar regula „adresa s-a schimbat din alta parte,
  campul o urmeaza” punea in camp textul taiat. Cine scria „veioza”, apoi un spatiu, si facea o
  pauza de jumatate de secunda inainte de al doilea cuvant ramanea cu „veiozaopal”: cautarea dupa
  doua cuvinte (un nume si un prenume, la Comenzi) mergea doar pentru cine scrie repede.

  Acum se trimite si se compara textul fara spatiile de la capete: un spatiu scris la sfarsit nu
  e o cautare noua, deci nu pleaca nimic, iar raspunsul la ce am trimis nu mai atinge campul.
*/

export interface StareCautare {
  /** Ce e scris in camp. */
  text: string;
  /** Ultimul `q` vazut in adresa. */
  vazut: string;
  /** Ultimul text trimis spre adresa. */
  trimis: string;
}

export function stareaDeInceput(q: string): StareCautare {
  return { text: q, vazut: q, trimis: q };
}

/**
 * Ce e de trimis spre adresa, sau `null` cand campul spune deja ce spune ea.
 *
 * @param q Cautarea din adresa, asa cum a citit-o serverul (fara spatii la capete).
 */
export function deTrimis(text: string, q: string): string | null {
  const curat = text.trim();
  return curat === q ? null : curat;
}

/**
 * Adresa a adus alt `q`. Daca e chiar raspunsul la ce am trimis noi, campul NU se atinge: omul
 * poate ca a mai scris ceva intre timp, si ar pierde-o. Daca s-a schimbat din alta parte (Inapoi,
 * „Șterge filtrele”) ori serverul a scurtat textul, campul o urmeaza.
 */
export function laRaspuns(stare: StareCautare, q: string): StareCautare {
  if (q === stare.vazut) return stare;
  return q === stare.trimis ? { ...stare, vazut: q } : { text: q, vazut: q, trimis: q };
}
