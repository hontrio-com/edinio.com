/**
 * Ce trimitem la GP webpay si sirurile pe care le semnam. Modul PUR (fara chei deschise, fara retea). Fisa:
 * `docs/plati/GPWEBPAY.md`.
 *
 * ═══ FORMULARUL (`CREATE_ORDER`, HTTP API 5.1) ═══
 *
 * Trimitem numai campurile obligatorii si `MD`, in ordinea din tabelul specificatiei (ordinea intra in semnatura):
 *
 *   MERCHANTNUMBER | OPERATION | ORDERNUMBER | AMOUNT | CURRENCY | DEPOSITFLAG | URL | MD
 *
 * (In tabel, intre DEPOSITFLAG si URL e `MERORDERNUM`, iar intre URL si MD e `DESCRIPTION`; netrimise, se sar si in
 * sir, cum cere anexa despre semnare: „daca cererea nu contine un camp optional, campul se sare”.)
 *
 *   ORDERNUMBER   numarul platii la GPE: numeric, cel mult 15 cifre, UNIC la fiecare cerere a comerciantului. Il da
 *                 baza (`gpwebpay_plati.numar`), din 500000000000001 in sus.
 *   AMOUNT        in bani (cea mai mica unitate a monedei).
 *   DEPOSITFLAG   1 = incasare imediata (hotararea 9 din fisa).
 *   URL           intoarcerea: `/api/gpwebpay/intoarcere/<id>`, FARA parametri (specificatia: adresele cu parametri
 *                 pot fi blocate, iar verificarea nu se poate opri).
 *   MD            id-ul platii noastre; GPE il intoarce neschimbat (poate cu `#ID=...` adaugat de banca).
 *
 * ⚠ NICIO VALOARE NU ARE VOIE SA POARTE `|`: separatorul sirului semnat. Toate sunt facute de noi din caractere
 * cuminti; regulile de forma de aici o garanteaza, iar `campurileFormularuluiGp` refuza orice abatere.
 *
 * ═══ SERVICIUL WEB (WS API 4.2.1 si 4.2.7) ═══
 *
 *   getPaymentStatus   messageId | provider | merchantNumber | paymentNumber
 *   processRefund      messageId | provider | merchantNumber | paymentNumber | amount
 *
 * `messageId` are 16-256 caractere (litere, cifre, `+`, `/`, `=`) si trebuie sa fie UNIC pentru perechea comerciant +
 * operatie (altfel PRCODE 80). Il facem noi, la fiecare cerere.
 */

import { randomBytes } from "node:crypto";
import { MERCHANT_GP_VALID } from "./config";
import { SEPARATOR_GP, sirulDeSemnatGp } from "./semnatura";

/** Ordinea campurilor trimise in formular (subsetul nostru din tabelul HTTP API 5.1). */
export const ORDINEA_FORMULARULUI_GP = [
  "MERCHANTNUMBER", "OPERATION", "ORDERNUMBER", "AMOUNT", "CURRENCY", "DEPOSITFLAG", "URL", "MD",
] as const;

export type CampFormularGp = (typeof ORDINEA_FORMULARULUI_GP)[number];

/** Numarul platii la GPE: numeric, cel mult 15 cifre, fara zero in fata. */
export const NUMAR_PLATA_GP_VALID = /^[1-9][0-9]{0,14}$/;

/** Cel mai mic numar dat de baza: 15 cifre, peste orice marca de timp in milisecunde (13 cifre) ori data scrisa. */
export const PRIMUL_NUMAR_GP = 500_000_000_000_001;

/** Id-ul platii noastre (UUID), cum intra in `MD` si in adrese. */
export const ID_PLATA_GP_VALID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Cea mai mare suma pe care o trimitem, in bani (zece milioane de lei): peste ea e o greseala, nu o comanda. */
export const SUMA_MAXIMA_GP_BANI = 1_000_000_000;

/** Specificatia: `URL` are cel mult 300 de caractere. */
export const URL_MAXIM_GP = 300;

/**
 * Adresa de intoarcere e buna de trimis? http(s), fara utilizator ori parola in ea, fara parametri si fara fragment,
 * numai ASCII tiparibil, fara `|`, cel mult 300 de caractere.
 */
export function adresaDeIntoarcereBunaGp(adresa: string): boolean {
  if (typeof adresa !== "string" || adresa.length === 0 || adresa.length > URL_MAXIM_GP) return false;
  if (!/^[\x21-\x7E]+$/.test(adresa) || adresa.includes(SEPARATOR_GP)) return false;
  let u: URL;
  try {
    u = new URL(adresa);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password || u.search || u.hash || adresa.includes("?") || adresa.includes("#")) return false;
  /* Ce a scris omul trebuie sa fie chiar forma adresei (nimic normalizat pe drum, deci nimic altfel semnat). */
  return u.href === adresa;
}

export type DateFormularGp = {
  merchantNumber: string;
  /** Numarul platii la GPE (`ORDERNUMBER`), ca text. */
  numar: string;
  sumaBani: number;
  adresaIntoarcere: string;
  /** Id-ul platii noastre (`MD`). */
  idPlata: string;
};

export type CampuriFormularGp =
  | { ok: true; campuri: readonly (readonly [CampFormularGp, string])[]; sir: Buffer }
  | { ok: false; motiv: string };

/**
 * Campurile formularului, in ordinea lor, si sirul de semnat. Refuza orice valoare care nu are forma ei: o plata
 * cu o valoare stricata nu se semneaza.
 */
export function campurileFormularuluiGp(d: DateFormularGp): CampuriFormularGp {
  if (!MERCHANT_GP_VALID.test(d.merchantNumber)) return { ok: false, motiv: "numarul de comerciant nu are forma asteptata" };
  if (!NUMAR_PLATA_GP_VALID.test(d.numar)) return { ok: false, motiv: "numarul platii nu are forma asteptata" };
  if (!Number.isSafeInteger(d.sumaBani) || d.sumaBani <= 0 || d.sumaBani > SUMA_MAXIMA_GP_BANI) {
    return { ok: false, motiv: "suma nu e un numar intreg pozitiv de bani" };
  }
  if (!adresaDeIntoarcereBunaGp(d.adresaIntoarcere)) return { ok: false, motiv: "adresa de intoarcere nu e buna de trimis" };
  if (!ID_PLATA_GP_VALID.test(d.idPlata)) return { ok: false, motiv: "id-ul platii nu are forma asteptata" };
  const campuri: (readonly [CampFormularGp, string])[] = [
    ["MERCHANTNUMBER", d.merchantNumber],
    ["OPERATION", "CREATE_ORDER"],
    ["ORDERNUMBER", d.numar],
    ["AMOUNT", String(d.sumaBani)],
    ["CURRENCY", "946"],
    ["DEPOSITFLAG", "1"],
    ["URL", d.adresaIntoarcere],
    ["MD", d.idPlata],
  ];
  /* Plasa: ordinea e cea din specificatie si nicio valoare nu poarta separatorul. */
  if (campuri.some(([nume, v], i) => nume !== ORDINEA_FORMULARULUI_GP[i] || v.includes(SEPARATOR_GP))) {
    return { ok: false, motiv: "campurile nu au ordinea ori forma din specificatie" };
  }
  return { ok: true, campuri, sir: sirulDeSemnatGp(campuri.map(([, v]) => v)) };
}

/* ─── Serviciul web ───────────────────────────────────────────────────────── */

/** `messageId`: 16-256 caractere, litere, cifre, `+`, `/`, `=`. */
export const MESSAGE_ID_GP_VALID = /^[A-Za-z0-9+/=]{16,256}$/;

/**
 * Un `messageId` nou: `edn`, clipa in milisecunde si 16 cifre hexazecimale la intamplare (32 de caractere). Unic in
 * practica pentru fiecare cerere; o repetare ar primi PRCODE 80, nu o operatie dubla.
 */
export function messageIdNouGp(acum: number = Date.now()): string {
  return `edn${Math.floor(acum)}${randomBytes(8).toString("hex")}`;
}

export type DateIntrebareGp = { messageId: string; merchantNumber: string; numar: string };

/** Sirul de semnat pentru `getPaymentStatus`; `null` daca o valoare nu are forma ei. */
export function sirulIntrebariiGp(d: DateIntrebareGp, furnizor: string): Buffer | null {
  if (!MESSAGE_ID_GP_VALID.test(d.messageId) || !MERCHANT_GP_VALID.test(d.merchantNumber) || !NUMAR_PLATA_GP_VALID.test(d.numar)) return null;
  if (!/^[0-9]{4}$/.test(furnizor)) return null;
  return sirulDeSemnatGp([d.messageId, furnizor, d.merchantNumber, d.numar]);
}

/** Sirul de semnat pentru `processRefund`; `null` daca o valoare nu are forma ei. */
export function sirulRambursariiGp(d: DateIntrebareGp & { sumaBani: number }, furnizor: string): Buffer | null {
  const baza = sirulIntrebariiGp(d, furnizor);
  if (!baza) return null;
  if (!Number.isSafeInteger(d.sumaBani) || d.sumaBani <= 0 || d.sumaBani > SUMA_MAXIMA_GP_BANI) return null;
  return sirulDeSemnatGp([d.messageId, furnizor, d.merchantNumber, d.numar, String(d.sumaBani)]);
}
