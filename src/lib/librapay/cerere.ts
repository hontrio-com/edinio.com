import { serializeazaPhpBase64, type ValoarePhp } from "./serializare-php";

/**
 * Ce pleaca in formularul LibraPay (`pay_auth.php`), in afara semnaturii. Modul PUR.
 *
 * ═══ CE CERE MANUALUL (capitolul IV.1) ═══
 *
 *   AMOUNT      1-12, EXACT doua zecimale cu punct, fara separator de mii („11203.83”, „30.00”; nu „30”)
 *   CURRENCY    mereu „RON”
 *   ORDER       6-19 cifre, „unique for every order”, fara zero in fata
 *   DESC        1-50, descrierea aratata comerciantului in Internet Banking, la LibraPay
 *   TIMESTAMP   `gmdate("YmdHis")`; cererea e respinsa daca difera cu mai mult de o ora de ora GMT
 *   NONCE       32
 *   BACKREF     1-80; raspunsul vine prin GET (prin POST numai daca BACKREF are deja variabile GET)
 *   DATA_CUSTOM `base64_encode(serialize(array(ProductsData => array, UserData => array)))`
 *
 * ═══ HOTARARI ═══
 *
 * - ⚠ `ORDER` E AL PLATII, NU AL COMENZII. O comanda se poate plati din a doua incercare, iar un `ORDER` repetat e,
 *   la LibraPay, o tranzactie duplicata (ACTION 1). Deci fiecare pornire isi face numarul ei: cifrele numarului de
 *   comanda (ca omul sa-l recunoasca) si noua cifre la intamplare. Unic in toata platforma (index unic in baza).
 * - ⚠ `ORDER` E TEXT, PESTE TOT. Are pana la 15 cifre: incape intr-un numar JavaScript, dar nimic din ce facem cu el
 *   nu e aritmetica, iar un numar ar pierde zerourile si ar invita la `Number()`. Cel mult 15 cifre anume: sub 2^53,
 *   ca nici un sistem de la ei care l-ar tine ca numar real sa nu-l rotunjeasca.
 * - ⚠ `DESC` SI `DATA_CUSTOM` PLEACA FARA DIACRITICE (ASCII). `DESC` intra in semnatura, iar la ei lungimea se numara
 *   in octeti (`strlen`): un „ă” citit in alta codare ar da alta semnatura si clientul ar vedea o eroare. La
 *   `DATA_CUSTOM` nu e semnatura, dar e o baza de date a lor a carei codare n-o stim.
 * - ⚠ UN SINGUR PRODUS, „Comanda <numar>”, cu TOTALUL (ca la PayU). Manualul recomanda transportul si reducerile ca
 *   produse separate, dar o lista refacuta din articole, transport, reduceri si taxe trebuie sa adune exact totalul;
 *   un rand cu totalul il respecta prin constructie. Suma platita e `AMOUNT`, nu suma produselor.
 * - Campurile OBLIGATORII din `UserData` pleaca mereu, cu o liniuta unde comanda nu are valoarea; cele optionale
 *   pleaca numai cand au ce spune (un CNP gol ar fi „un CNP nevalid”).
 */

// ─── Suma ───────────────────────────────────────────────────────────────────

/** „76.95” din 7695 de bani. Arunca la o suma care nu e un numar intreg pozitiv de bani ori nu incape in 12 caractere. */
export function sumaLibrapay(bani: number): string {
  if (!Number.isSafeInteger(bani) || bani <= 0) throw new Error("Suma plății LibraPay trebuie să fie un număr întreg pozitiv de bani.");
  const text = `${Math.floor(bani / 100)}.${String(bani % 100).padStart(2, "0")}`;
  if (text.length > 12) throw new Error("Suma plății LibraPay e prea mare.");
  return text;
}

/**
 * Suma dintr-un raspuns LibraPay, in bani, sau `null` daca nu e o suma. Raspunsul intoarce „valoarea trimisa”, deci
 * forma asteptata e a noastra („76.95”); se primesc si „76.9” ori „76”, care inseamna acelasi numar. Orice altceva
 * (virgula, semn, spatii, litere) e `null`, iar `null` nu e niciodata „aceeasi suma”.
 */
export function baniDinSumaLibrapay(text: string): number | null {
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const bani = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(bani) ? bani : null;
}

// ─── ORDER si DESC ──────────────────────────────────────────────────────────

/** Forma unui `ORDER` facut de noi: 10-15 cifre, fara zero in fata. (Manualul primeste 6-19.) */
export const ORDIN_VALID = /^[1-9][0-9]{9,14}$/;
/** Forma oricarui `ORDER` LibraPay (din manual), pentru ce primim: nu orice mesaj e despre o plata de-a noastra. */
export const ORDIN_LIBRAPAY = /^[1-9][0-9]{5,18}$/;

/**
 * `ORDER`-ul unei plati: ultimele sase cifre ale numarului de comanda (fara zerourile din fata) si noua cifre la
 * intamplare. Fara nicio cifra in numarul comenzii: douasprezece cifre la intamplare.
 *
 * `cifre` sunt exact 12 cifre la intamplare, date de apelant (aici nu se trage nimic la sorti: modulul e pur).
 */
export function ordinLibrapay(numarComanda: string, cifre: string): string {
  if (!/^[0-9]{12}$/.test(cifre)) throw new Error("ordinLibrapay cere exact 12 cifre la intamplare.");
  const dinNumar = (numarComanda ?? "").replace(/[^0-9]+/g, "").slice(-6).replace(/^0+/, "");
  if (dinNumar) return `${dinNumar}${cifre.slice(0, 9)}`;
  return `${cifre[0] === "0" ? "1" : cifre[0]}${cifre.slice(1)}`;
}

/* Semnele diacritice despartite de litera lor (U+0300 ... U+036F). Construite din cod: o escapare se poate pierde pe drum. */
const SEMNE_DIACRITICE = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, "g");
const ALTE_LITERE: Record<string, string> = { "ß": "ss", "đ": "d", "Đ": "D", "ł": "l", "Ł": "L", "ø": "o", "Ø": "O", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE" };

/** Textul in ASCII tiparibil: diacriticele devin litera lor, restul caracterelor din afara ASCII dispar, spatiile se strang. */
export function faraDiacritice(s: string | null | undefined): string {
  let t = (s ?? "").normalize("NFD").replace(SEMNE_DIACRITICE, "");
  t = t.replace(/[^ -~]/g, (ch) => ALTE_LITERE[ch] ?? " ");
  return t.replace(/\s+/g, " ").trim();
}

/** Text pentru LibraPay: ASCII, cel mult `max` caractere (deci si octeti). */
function text(s: string | null | undefined, max: number): string {
  return faraDiacritice(s).slice(0, max).trim();
}

/** Numarul comenzii, pentru descriere: litere, cifre, punct, liniuta. */
function numarPentruDescriere(numar: string, max: number): string {
  return faraDiacritice(numar).replace(/[^A-Za-z0-9._-]+/g, "").slice(0, max);
}

/**
 * `DESC`: „Comanda 1362 Casa Lumen ref 1362123456789”. Cel mult 50 de caractere ASCII, fara semne care ar cere
 * escapare intr-o adresa (`#`, `&`, `+`, `%`): raspunsul vine prin GET si poarta `DESC` inapoi, semnat.
 *
 * Kitul lor cere ca descrierea sa fie „dinamica, unica per tranzactie”, fiindca dupa ea isi recunoaste comerciantul
 * plata in Internet Banking: de aceea poarta si `ORDER`-ul. Numele magazinului intra cat incape (un comerciant poate
 * avea mai multe magazine pe acelasi terminal).
 */
export function descriereLibrapay(numarComanda: string, numeMagazin: string, ordin: string): string {
  const numar = numarPentruDescriere(numarComanda, 20);
  const cap = numar ? `Comanda ${numar}` : "Comanda";
  const coada = ` ref ${ordin}`;
  const loc = 50 - cap.length - coada.length - 1;
  const magazin = loc >= 3 ? faraDiacritice(numeMagazin).replace(/[^A-Za-z0-9 .-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, loc).trim() : "";
  return `${cap}${magazin ? ` ${magazin}` : ""}${coada}`.slice(0, 50);
}

// ─── TIMESTAMP ──────────────────────────────────────────────────────────────

const doua = (n: number) => String(n).padStart(2, "0");

/** `gmdate("YmdHis")`: ora GMT, 14 cifre. */
export function timestampLibrapay(d: Date): string {
  return `${d.getUTCFullYear()}${doua(d.getUTCMonth() + 1)}${doua(d.getUTCDate())}${doua(d.getUTCHours())}${doua(d.getUTCMinutes())}${doua(d.getUTCSeconds())}`;
}

/**
 * Clipa dintr-un `TIMESTAMP` de raspuns, citit ca GMT (asa spune manualul), sau `null`.
 *
 * ⚠ NUMAI DE ARATAT. Nicio regula despre bani nu se sprijina pe ceasul lor: daca valoarea ar fi, de fapt, ora
 * Romaniei, o regula „vestea e prea veche” ar opri fiecare plata.
 */
export function clipaDinTimestampLibrapay(t: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(t);
  if (!m) return null;
  const [an, luna, zi, ora, min, sec] = m.slice(1).map(Number);
  if (luna < 1 || luna > 12 || zi < 1 || zi > 31 || ora > 23 || min > 59 || sec > 59 || an < 2000 || an > 2100) return null;
  const d = new Date(Date.UTC(an, luna - 1, zi, ora, min, sec));
  return d.getUTCDate() === zi ? d.toISOString() : null;
}

// ─── BACKREF ────────────────────────────────────────────────────────────────

export const CALEA_INTOARCERII = "/api/librapay/intoarcere";
export const BACKREF_MAXIM = 80;

/**
 * `BACKREF`: unde se intoarce clientul. Pe domeniul propriu al magazinului cand are unul si adresa incape in 80 de
 * caractere (kitul lor sta pe site-ul comerciantului, deci acolo se asteapta LibraPay sa intoarca omul); altfel pe
 * adresa platformei.
 *
 * ⚠ FARA VARIABILE IN ADRESA: cu ele, LibraPay ar trimite raspunsul prin POST. Plata se gaseste dupa `ORDER`, care
 * vine in raspuns si e unic in toata platforma.
 */
export function adresaIntoarceriiLibrapay(origineMagazin: string | null, origineAplicatie: string): string {
  const curata = (o: string) => o.trim().replace(/\/+$/, "");
  const aMagazinului = origineMagazin ? `${curata(origineMagazin)}${CALEA_INTOARCERII}` : "";
  if (aMagazinului && aMagazinului.length <= BACKREF_MAXIM && /^https:\/\/[A-Za-z0-9.-]+\/[!-~]*$/.test(aMagazinului)) return aMagazinului;
  return `${curata(origineAplicatie)}${CALEA_INTOARCERII}`;
}

// ─── DATA_CUSTOM ────────────────────────────────────────────────────────────

export type DateCustom = {
  numarComanda: string;
  ordin: string;
  sumaBani: number;
  numeMagazin: string;
  /** Adresa comerciantului din configurare: tine locul e-mailului clientului cand comanda nu are unul. */
  emailComerciant: string;
  client: { nume: string | null; email: string | null; telefon: string | null };
  livrare: { adresa: string | null; oras: string | null; judet: string | null; codPostal: string | null; tara: string | null };
  /** Firma de pe factura, cand clientul a cerut factura pe firma. */
  firma: { nume: string | null; cui: string | null; adresa: string | null; oras: string | null; judet: string | null } | null;
};

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const LINIUTA = "-";

/** Tara, in cuvinte: fara cod ori cu „RO” e Romania; altfel codul, asa cum e pe comanda. */
function tara(cod: string | null): string {
  const v = text(cod, 50);
  return !v || v.toUpperCase() === "RO" ? "Romania" : v;
}

/** Tabloul din care se face `DATA_CUSTOM` (inainte de `serialize`). Despartit de codare ca sa se poata proba. */
export function dateCustomTablou(d: DateCustom): { ProductsData: Record<string, string>[]; UserData: Record<string, string> } {
  const numar = numarPentruDescriere(d.numarComanda, 30);
  const titlu = numar ? `Comanda ${numar}` : "Comanda";
  const magazin = text(d.numeMagazin, 50);

  /*
   * E-mailul e obligatoriu la ei (`Email`, 1-50). O comanda fara e-mail (ori cu unul prea lung pentru campul lor)
   * pleaca cu adresa COMERCIANTULUI: confirmarea LibraPay ajunge la el, nu se pierde, iar plata nu e respinsa
   * pentru un camp lipsa. Clientul primeste oricum e-mailurile comenzii de la magazin.
   */
  const alClientului = (d.client.email ?? "").trim();
  const email = EMAIL.test(alClientului) && /^[!-~]{1,50}$/.test(alClientului) ? alClientului : text(d.emailComerciant, 50) || LINIUTA;
  const nume = text(d.client.nume, 100) || "Client";
  const telefon = text(d.client.telefon, 50) || LINIUTA;

  const adresa = text(d.livrare.adresa, 255) || LINIUTA;
  const oras = text(d.livrare.oras, 50) || LINIUTA;
  const judet = text(d.livrare.judet, 50);
  const codPostal = text(d.livrare.codPostal, 50);
  const taraLivrarii = tara(d.livrare.tara);

  const firma = d.firma && text(d.firma.nume, 100) ? d.firma : null;
  const cui = firma ? text(firma.cui, 15).replace(/[^A-Za-z0-9]+/g, "") : "";

  const utilizator: Record<string, string> = { Email: email, Name: nume, Phone: telefon };

  if (cui) utilizator.BillingID = cui;
  utilizator.BillingEmail = email;
  utilizator.BillingName = firma ? text(firma.nume, 100) : nume;
  utilizator.BillingAddress = (firma ? text(firma.adresa, 255) : "") || adresa;
  utilizator.BillingPhone = telefon;
  utilizator.BillingCity = (firma ? text(firma.oras, 50) : "") || oras;
  if (!firma && codPostal) utilizator.BillingPostalCode = codPostal;
  const judetFactura = (firma ? text(firma.judet, 50) : "") || judet;
  if (judetFactura) utilizator.BillingDistrict = judetFactura;
  utilizator.BillingCountry = firma ? "Romania" : taraLivrarii;

  utilizator.ShippingEmail = email;
  utilizator.ShippingName = nume;
  utilizator.ShippingAddress = adresa;
  utilizator.ShippingPhone = telefon;
  utilizator.ShippingCity = oras;
  if (codPostal) utilizator.ShippingPostalCode = codPostal;
  if (judet) utilizator.ShippingDistrict = judet;
  utilizator.ShippingCountry = taraLivrarii;

  const produs: Record<string, string> = {
    ItemName: titlu.slice(0, 50),
    ItemDesc: (magazin ? `${titlu} ${magazin}` : titlu).slice(0, 50).trim(),
    Categ: "Comanda online",
    Quantity: "1",
    Price: sumaLibrapay(d.sumaBani),
    ProductId: (numar || d.ordin).slice(0, 19),
  };

  return { ProductsData: [produs], UserData: utilizator };
}

/** `DATA_CUSTOM`: `base64_encode(serialize(array(ProductsData => ..., UserData => ...)))`. */
export function dateCustomLibrapay(d: DateCustom): string {
  const t = dateCustomTablou(d);
  return serializeazaPhpBase64({ ProductsData: t.ProductsData, UserData: t.UserData } as ValoarePhp);
}
