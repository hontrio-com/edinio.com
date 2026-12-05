import { COD_MONEDA_VIVA, SUMA_MINIMA_VIVA_BANI } from "./config";

/**
 * Cererea `POST /checkout/v2/orders` (comanda de plata Smart Checkout). Modul PUR.
 *
 * ═══ CE CERE VIVA ═══
 *
 * Obligatoriu doar `amount` (in subunitati, minim 30). Restul e optional, dar documentatia recomanda numele,
 * emailul, descrierea pentru client, limba si tara (pagina nu le mai cere omului, iar tara alege metodele de
 * plata afisate). Masurat pe demo: pagina arata „Comanda de proba Edinio  lei 76,95”, cu emailul si numele
 * precompletate, in romana (`requestLang: "ro-RO"`).
 *
 * ═══ HOTARARI ═══
 *
 * - `currencyCode: "946"` (lei) pus pe fata: comanda nu pleaca in moneda implicita a contului, oricare ar fi ea.
 *   Un cont in alta moneda fara lei activati refuza comanda, iar refuzul se spune comerciantului.
 * - `sourceCode`: sursa creata de Edinio, cu intoarcerea pe adresele noastre. Fara ea, Viva ar trimite clientul
 *   pe adresele sursei implicite a contului (ale comerciantului, nu ale noastre).
 * - `merchantTrns`: numarul comenzii si opt caractere din id-ul platii, ca omul sa le gaseasca in contul Viva.
 * - `paymentTimeout`: 30 de minute (implicitul lor). Dupa atat comanda expira si nu mai primeste plati; o noua
 *   incercare din magazin creeaza alta.
 * - Fara pre-autorizare, fara recurenta, fara rate: plata se incaseaza deodata.
 */

export type DateCerereViva = {
  sumaBani: number;
  numarComanda: string;
  numeMagazin: string;
  codSursa: string;
  idPlata: string;
  timpSecunde: number;
  client: { email?: string | null; telefon?: string | null; nume?: string | null };
};

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** Numarul comenzii, curatat pentru descrieri: fara `#` si spatii la capete, cel mult 40 de caractere. */
export function numarCuratViva(numar: string): string {
  return numar.replace(/[#\s]+/g, "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40) || "comanda";
}

/** Telefonul, daca arata a numar (6-20 de cifre, cel mult un `+` la inceput), altfel `null`. */
export function telefonPentruViva(t: string | null | undefined): string | null {
  const v = (t ?? "").replace(/[\s().-]/g, "");
  if (!/^\+?\d{6,20}$/.test(v)) return null;
  if (/^07\d{8}$/.test(v)) return `+40${v.slice(1)}`;
  return v;
}

export function corpulComenziiViva(d: DateCerereViva): Record<string, unknown> {
  if (!Number.isSafeInteger(d.sumaBani) || d.sumaBani < SUMA_MINIMA_VIVA_BANI) {
    throw new Error("Suma plății Viva trebuie să fie un număr întreg de bani, de cel puțin 0,30 lei.");
  }
  if (!d.codSursa) throw new Error("Lipsește sursa de plată Viva.");
  const numar = numarCuratViva(d.numarComanda);
  const magazin = d.numeMagazin.trim().slice(0, 200);
  const email = (d.client.email ?? "").trim();
  const nume = (d.client.nume ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  const telefon = telefonPentruViva(d.client.telefon);

  const customer: Record<string, string> = { countryCode: "RO", requestLang: "ro-RO" };
  if (EMAIL.test(email) && email.length <= 255) customer.email = email;
  if (nume.length >= 2) customer.fullName = nume;
  if (telefon) customer.phone = telefon;

  const titlu = `Comanda ${numar}`;
  return {
    amount: d.sumaBani,
    customerTrns: (magazin ? `${titlu} - ${magazin}` : titlu).slice(0, 2048),
    customer,
    paymentTimeout: Math.max(300, Math.min(Math.floor(d.timpSecunde), 7200)),
    preauth: false,
    allowRecurring: false,
    sourceCode: d.codSursa,
    merchantTrns: `${titlu} (Edinio ${d.idPlata.replace(/[^0-9a-f]/gi, "").slice(0, 8)})`.slice(0, 2048),
    currencyCode: COD_MONEDA_VIVA,
  };
}
