/**
 * Cererea de inregistrare a unei plati la ING WebPay (`register.do`). Modul PUR: din datele comenzii iese corpul
 * cererii, camp cu camp, ca regula sa poata fi probata fara retea. Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ═══ CAMPURILE (ghidul ING, 3.6.1.1) ═══
 *
 *   userName, password   utilizatorul API si parola lui
 *   currency             946 (RON)
 *   amount               suma in bani, fara separator: 102,31 lei = 10231
 *   returnUrl            unde aduce ING clientul dupa plata
 *   orderNumber          NUMAI cand banca e configurata sa-l primeasca de la magazin
 *   description          apare in consola ING; optional
 *   language             ro
 *   email                optional: ING scrie atunci clientului o confirmare de plata
 *   orderBundle          obligatoriu, `{}`
 *   jsonParams           obligatoriu, `{"FORCE_3DS2":"true"}`
 *
 * ⚠ CORPUL PLEACA PRIN POST, ca formular (`application/x-www-form-urlencoded`), nu in adresa: parola nu are ce
 * cauta intr-un URL (jurnale de acces, istoric).
 *
 * ⚠ `reconciliationId` NU se trimite: ghidul il da „AN..20” fara sa spuna ce caractere primeste, iar o valoare
 * respinsa ar opri plata. Numarul comenzii e in `description`.
 */

import { COD_MONEDA_INGWEBPAY, type NumarComandaIng } from "./config";

/** `orderNumber` are cel mult 32 de caractere alfanumerice (ghid: AN..32). */
const NUMAR_MAXIM = 32;
/** Partea din id-ul platii care face numarul unic la fiecare incercare. */
const COADA = 8;

/**
 * `orderNumber` trimis de magazin: numarul comenzii, apoi „P” si primele 8 cifre hexazecimale din id-ul platii.
 *
 * ⚠ UNUL NOU LA FIECARE INCERCARE. La ING un `orderNumber` repetat e „comanda duplicata” (eroarea 1), deci o plata
 * reluata cu acelasi numar n-ar mai porni niciodata. Numarul comenzii ramane in fata, ca omul s-o recunoasca in
 * consola ING.
 */
export function numarComandaIng(numarComanda: string, idPlata: string): string {
  const coada = idPlata.replace(/[^0-9a-fA-F]/g, "").slice(0, COADA).toLowerCase();
  if (coada.length !== COADA) throw new Error("id-ul platii nu e un UUID");
  const numar = String(numarComanda ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, NUMAR_MAXIM - COADA - 1);
  return `${numar || "0"}P${coada}`;
}

/** Litere fara diacritice si numai caractere ASCII tiparibile: consola ING nu promite altceva. */
function ascii(text: string, max: number): string {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/["\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** `description`: „Comanda 0123 - Casa Lumen”. Fara date personale. */
export function descriereaPlatiiIng(numarComanda: string, numeMagazin: string): string {
  const nr = ascii(String(numarComanda ?? "").replace(/^#/, ""), 40);
  const magazin = ascii(numeMagazin, 60);
  return [`Comanda ${nr || "fara numar"}`, magazin].filter(Boolean).join(" - ");
}

const EMAIL_VALID = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** Adresa de intoarcere: https, fara parametri si fara fragment (ING isi adauga singur `?orderId=`). */
const INTOARCERE_HTTPS = /^https:\/\/[^\s?#]+$/;
/** Masina proprie, pe http: `localhost`, `127.0.0.1`, `[::1]` ori un nume `*.localhost`, cu port ori fara. */
const INTOARCERE_LOCALA = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(?::\d{1,5})?\/[^\s?#]*$/;

/**
 * E buna adresa de intoarcere?
 *
 * ⚠ IN PRODUCTIE NUMAI HTTPS. O variabila de mediu gresita (`NEXT_PUBLIC_APP_URL` ramasa pe http ori pe o masina de
 * dezvoltare) trebuie sa opreasca pornirea platii, cu o urma in jurnal: altfel clientul ar plati si ar fi trimis
 * intr-un loc din care nu se mai intoarce in magazin.
 *
 * `ingaduieLocala` (numai in dezvoltare, `next dev`): serverul local nu are https, deci adresa poate fi http, dar
 * NUMAI pe masina proprie. Fara asta fluxul nu se poate incerca local deloc (gasit la proba in browser, 06.12.2026).
 */
export function adresaDeIntoarcereBunaIng(adresa: string, ingaduieLocala = false): boolean {
  return INTOARCERE_HTTPS.test(adresa) || (ingaduieLocala && INTOARCERE_LOCALA.test(adresa));
}

export type DateInregistrare = {
  utilizator: string;
  parola: string;
  sumaBani: number;
  /** Adresa noastra de intoarcere, fara parametri (ING isi adauga singur `orderId`). */
  adresaIntoarcere: string;
  numarComanda: string;
  numeMagazin: string;
  idPlata: string;
  cineDaNumarul: NumarComandaIng;
  /** Adresa clientului; pleaca numai daca magazinul a pornit confirmarea ING prin e-mail. */
  email: string | null;
  trimiteEmail: boolean;
  /** Numai in dezvoltare: adresa de intoarcere poate fi http pe masina proprie (`adresaDeIntoarcereBunaIng`). */
  ingaduieIntoarcereaLocala?: boolean;
};

export type CorpInregistrare = {
  campuri: Record<string, string>;
  /** `orderNumber` trimis (numai in modul „magazin”); `null` cand il da ING. */
  numarTrimis: string | null;
};

/**
 * Corpul cererii `register.do`. Arunca daca suma nu e un intreg pozitiv: o suma gresita nu pleaca la banca.
 */
export function corpulInregistrariiIng(d: DateInregistrare): CorpInregistrare {
  if (!Number.isSafeInteger(d.sumaBani) || d.sumaBani <= 0) throw new Error("Suma platii nu e un numar intreg pozitiv de bani.");
  if (!adresaDeIntoarcereBunaIng(d.adresaIntoarcere, d.ingaduieIntoarcereaLocala === true)) {
    throw new Error("Adresa de intoarcere nu e o adresa https fara parametri.");
  }
  const numarTrimis = d.cineDaNumarul === "magazin" ? numarComandaIng(d.numarComanda, d.idPlata) : null;
  const email = d.trimiteEmail && d.email && EMAIL_VALID.test(d.email.trim()) ? d.email.trim() : null;
  const campuri: Record<string, string> = {
    userName: d.utilizator,
    password: d.parola,
    currency: COD_MONEDA_INGWEBPAY,
    amount: String(d.sumaBani),
    returnUrl: d.adresaIntoarcere,
    description: descriereaPlatiiIng(d.numarComanda, d.numeMagazin),
    language: "ro",
    orderBundle: "{}",
    jsonParams: JSON.stringify({ FORCE_3DS2: "true" }),
  };
  if (numarTrimis) campuri.orderNumber = numarTrimis;
  if (email) campuri.email = email;
  return { campuri, numarTrimis };
}

/** Corpul intrebarii de stare (`getOrderStatus.do`, `getOrderStatusExtended.do`): aceiasi parametri la amandoua. */
export function corpulIntrebariiIng(d: { utilizator: string; parola: string; ingOrderId: string }): Record<string, string> {
  return { userName: d.utilizator, password: d.parola, orderId: d.ingOrderId, language: "ro" };
}
