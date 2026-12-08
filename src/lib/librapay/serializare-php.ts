/**
 * `serialize()` din PHP, atat cat cere LibraPay: siruri, liste si tablouri cu chei text.
 *
 * Manualul (IV.1): `DATA_CUSTOM = base64_encode(serialize(array(ProductsData => array, UserData => array)))`. Kitul lor
 * e PHP, deci pagina de plata asteapta chiar forma asta; un JSON codat base64 nu e acelasi lucru.
 *
 * Forma (documentatia PHP, „serialize”):
 *
 *   sir      s:<lungime in OCTETI>:"<octeti>";
 *   tablou   a:<numar de elemente>:{<cheie><valoare>...}
 *   cheie    i:<numar>;  ori  s:<lungime>:"<text>";
 *
 * ⚠ LUNGIMEA UNUI SIR E IN OCTETI, nu in caractere: `unserialize` citeste exact atatia octeti si apoi cere `";`. O
 * lungime numarata in caractere, pe un text cu „ă”, strica tot ce urmeaza.
 *
 * ⚠ TOATE VALORILE PLEACA CA SIRURI, si cantitatea, si pretul. Un numar real serializat (`d:76.95;`) depinde de
 * precizia setata pe serverul care l-ar fi scris; un sir e octet cu octet ce am pus. PHP citeste „76.95” ca numar
 * oriunde are nevoie de unul.
 *
 * Modul PUR (fara `node:`): `TextEncoder` si `btoa` exista si in browser, si in Node.
 */

export type ValoarePhp = string | ValoarePhp[] | { [cheie: string]: ValoarePhp };

const codor = new TextEncoder();

/** O cheie de tablou care arata a intreg canonic devine, in PHP, cheie INTREAGA („5” -> 5; „05” ramane text). */
const CHEIE_INTREAGA = /^(?:0|-?[1-9][0-9]{0,17})$/;

function lipeste(bucati: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const b of bucati) n += b.length;
  const out = new Uint8Array(n);
  let i = 0;
  for (const b of bucati) { out.set(b, i); i += b.length; }
  return out;
}

const ascii = (s: string) => codor.encode(s);

function sir(s: string): Uint8Array {
  const o = codor.encode(s);
  return lipeste([ascii(`s:${o.length}:"`), o, ascii('";')]);
}

function cheie(k: string | number): Uint8Array {
  if (typeof k === "number") return ascii(`i:${k};`);
  return CHEIE_INTREAGA.test(k) ? ascii(`i:${k};`) : sir(k);
}

/** Octetii lui `serialize($v)`. Ordinea cheilor e cea a obiectului primit (ca in PHP: ordinea inserarii). */
export function serializeazaPhp(v: ValoarePhp): Uint8Array {
  if (typeof v === "string") return sir(v);
  if (Array.isArray(v)) {
    const bucati: Uint8Array[] = [ascii(`a:${v.length}:{`)];
    v.forEach((x, i) => { bucati.push(cheie(i), serializeazaPhp(x)); });
    bucati.push(ascii("}"));
    return lipeste(bucati);
  }
  const chei = Object.keys(v);
  const bucati: Uint8Array[] = [ascii(`a:${chei.length}:{`)];
  for (const k of chei) bucati.push(cheie(k), serializeazaPhp(v[k]));
  bucati.push(ascii("}"));
  return lipeste(bucati);
}

/** `base64_encode(serialize($v))`. */
export function serializeazaPhpBase64(v: ValoarePhp): string {
  const o = serializeazaPhp(v);
  let binar = "";
  for (let i = 0; i < o.length; i++) binar += String.fromCharCode(o[i]);
  return btoa(binar);
}
