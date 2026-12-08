import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Semnatura LibraPay (`P_SIGN`), in ambele sensuri. Manualul, capitolul IV.4:
 *
 *   1. campurile mesajului se pun cap la cap, intr-o ordine fixa;
 *   2. in fata fiecaruia se lipeste LUNGIMEA lui;
 *   3. un camp NULL devine o liniuta („-”), fara lungime;
 *   4. cheia hexazecimala se face binara (`pack('H*', $key)`);
 *   5. HMAC-SHA1, scris cu majuscule (40 de cifre hexazecimale).
 *
 * ⚠ LUNGIMEA E IN OCTETI. Kitul lor e PHP, iar `strlen` numara octeti, nu caractere: „ă” are doi. Aici totul se
 * socoteste pe octeti (UTF-8 la ce trimitem noi, octetii PRIMITI la ce ne trimit ei).
 *
 * ⚠ RASPUNSUL SE VERIFICA PE OCTETII PRIMITI, nu pe un text decodat: o decodare care inlocuieste un octet nevalid ar
 * schimba si lungimea, si continutul, iar o semnatura buna ar parea falsa.
 *
 * Probat pe exemplul din manual (cheia `00112233445566778899AABBCCDDEEFF`, rezultatul
 * `FACC882CA67E109E409E3974DDEDA8AAB13A5E48`) si pe un raspuns real din 2018 care isi purta propriul sir semnat
 * (`semnatura.test.ts`).
 */

/** Cheia hexazecimala, ca octeti. `null` = nu e o cheie (gol, alte caractere, numar impar de cifre). */
function cheieOcteti(hex: string): Buffer | null {
  const h = (hex ?? "").trim();
  if (!/^(?:[0-9A-Fa-f]{2})+$/.test(h)) return null;
  return Buffer.from(h, "hex");
}

/** HMAC-SHA1 cu cheia hexazecimala, cu majuscule. `null` daca cheia nu e valida: nu se semneaza cu o cheie goala. */
export function semneaza(sir: Buffer | string, cheieHex: string): string | null {
  const cheie = cheieOcteti(cheieHex);
  if (!cheie || cheie.length === 0) return null;
  return createHmac("sha1", cheie).update(sir).digest("hex").toUpperCase();
}

/** Un camp al sirului semnat: lungimea in octeti lipita de valoare; `null` = liniuta, fara lungime. */
function camp(v: Buffer | string | null): Buffer {
  if (v === null) return Buffer.from("-");
  const o = typeof v === "string" ? Buffer.from(v, "utf8") : v;
  return Buffer.concat([Buffer.from(String(o.length)), o]);
}

// ─── Cererea de autorizare (manualul, IV.4.1) ───────────────────────────────

export type CampuriCerere = {
  amount: string;
  currency: string;
  order: string;
  desc: string;
  merchName: string;
  merchUrl: string;
  merchant: string;
  terminal: string;
  email: string;
  /** „0” la autorizarea unei plati. */
  trtype: string;
  timestamp: string;
  nonce: string;
  backref: string;
};

/**
 * Sirul semnat al cererii, in ordinea din manual: AMOUNT, CURRENCY, ORDER, DESC, MERCH_NAME, MERCH_URL, MERCHANT,
 * TERMINAL, EMAIL, TRTYPE, COUNTRY (NULL), MERCH_GMT (NULL), TIMESTAMP, NONCE, BACKREF.
 */
export function sirulCererii(c: CampuriCerere): Buffer {
  return Buffer.concat([
    camp(c.amount), camp(c.currency), camp(c.order), camp(c.desc), camp(c.merchName), camp(c.merchUrl),
    camp(c.merchant), camp(c.terminal), camp(c.email), camp(c.trtype), camp(null), camp(null),
    camp(c.timestamp), camp(c.nonce), camp(c.backref),
  ]);
}

export function semneazaCererea(c: CampuriCerere, cheieHex: string): string | null {
  return semneaza(sirulCererii(c), cheieHex);
}

// ─── Raspunsul (manualul, IV.4.2): intoarcerea clientului si notificarea IPN ─

/** Campurile semnate ale raspunsului, in ordinea din manual. */
export const CAMPURI_RASPUNS = [
  "TERMINAL", "TRTYPE", "ORDER", "AMOUNT", "CURRENCY", "DESC", "ACTION", "RC", "MESSAGE", "RRN", "INT_REF",
  "APPROVAL", "TIMESTAMP", "NONCE",
] as const;
export type NumeCampRaspuns = (typeof CAMPURI_RASPUNS)[number];
export type CampuriRaspunsBrute = Record<NumeCampRaspuns, Buffer>;

/**
 * Cum intra in sir un camp GOL. Manualul spune doar „NULL devine liniuta”; ce inseamna „NULL” pentru un camp venit
 * gol nu spune. Se stiu doua purtari, deci se incearca pe rand:
 *
 *   kit       RRN, INT_REF si APPROVAL goale devin „-”; celelalte isi pastreaza lungimea („0”). Asa face biblioteca
 *             Omnipay scrisa dupa kitul lor (`PurchaseConfirmation::__toString`).
 *   liniuta   orice camp gol devine „-” (citirea literala a manualului).
 *   lungime   niciun camp nu devine liniuta: un camp gol e „0”.
 *
 * La un raspuns FARA campuri goale (orice plata aprobata) cele trei dau acelasi sir, deci nu exista nimic de ales.
 */
export type ConventieGoluri = "kit" | "liniuta" | "lungime";
const CONVENTII: readonly ConventieGoluri[] = ["kit", "liniuta", "lungime"];
const CU_LINIUTA_IN_KIT: ReadonlySet<NumeCampRaspuns> = new Set(["RRN", "INT_REF", "APPROVAL"]);

const gol = (v: Buffer) => v.length === 0 || v.toString("latin1").trim() === "";

export function sirulRaspunsului(c: CampuriRaspunsBrute, conventie: ConventieGoluri): Buffer {
  const bucati: Buffer[] = [];
  for (const nume of CAMPURI_RASPUNS) {
    const v = c[nume];
    const liniuta = gol(v) && (conventie === "liniuta" || (conventie === "kit" && CU_LINIUTA_IN_KIT.has(nume)));
    bucati.push(camp(liniuta ? null : v));
  }
  return Buffer.concat(bucati);
}

export type VerificareRaspuns =
  | { ok: true; conventie: ConventieGoluri }
  /** `cheie`: nu avem cu ce verifica. `forma`: P_SIGN nu are 40 de cifre hexazecimale. `semnatura`: nu se potriveste. */
  | { ok: false; motiv: "cheie" | "forma" | "semnatura" };

/**
 * Verifica `P_SIGN`-ul unui raspuns. Comparatia e in timp constant, pe textul hexazecimal adus la majuscule.
 *
 * ⚠ NU se crede campul `STRING` pe care LibraPay il trimite uneori alaturi (sirul semnat, asa cum l-au facut ei):
 * sirul se reface aici, din campuri.
 */
export function verificaRaspunsul(c: CampuriRaspunsBrute, pSign: string, cheieHex: string): VerificareRaspuns {
  if (!cheieOcteti(cheieHex)) return { ok: false, motiv: "cheie" };
  const primit = (pSign ?? "").trim().toUpperCase();
  if (!/^[0-9A-F]{40}$/.test(primit)) return { ok: false, motiv: "forma" };
  const primitOcteti = Buffer.from(primit, "ascii");
  const incercate = new Set<string>();
  for (const conventie of CONVENTII) {
    const sir = sirulRaspunsului(c, conventie);
    const amprenta = sir.toString("latin1");
    if (incercate.has(amprenta)) continue;
    incercate.add(amprenta);
    const asteptat = semneaza(sir, cheieHex);
    if (asteptat && timingSafeEqual(Buffer.from(asteptat, "ascii"), primitOcteti)) return { ok: true, conventie };
  }
  return { ok: false, motiv: "semnatura" };
}

// ─── Campurile primite, ca octeti ───────────────────────────────────────────

const HEX = /^[0-9A-Fa-f]{2}$/;

/** O bucata `application/x-www-form-urlencoded`, decodata in OCTETI: `+` e spatiu, `%XX` e un octet. */
function decodeazaOcteti(s: string): Buffer {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "+") { out.push(0x20); continue; }
    if (ch === "%" && HEX.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; continue; }
    const cod = s.charCodeAt(i);
    if (cod <= 0xff) out.push(cod);
    else for (const b of Buffer.from(ch, "utf8")) out.push(b);
  }
  return Buffer.from(out);
}

export const CAMPURI_MAXIME = 60;
export const OCTETI_PE_CAMP = 4096;

/**
 * Campurile unei interogari sau ale unui corp `application/x-www-form-urlencoded`, ca OCTETI.
 *
 * `text` e sirul BRUT (interogarea din adresa, fara „?”, ori corpul citit octet cu octet ca latin1). Un camp care apare
 * de doua ori devine `null`: PHP l-ar lua pe ultimul, alt cititor pe primul, iar noi nu alegem. `null` la intoarcere =
 * prea multe campuri ori un camp prea lung (nu e un mesaj LibraPay).
 */
export function citesteCampuriUrlencoded(text: string): Map<string, Buffer | null> | null {
  const out = new Map<string, Buffer | null>();
  const curat = text.replace(/^\?/, "");
  if (!curat) return out;
  const bucati = curat.split("&");
  if (bucati.length > CAMPURI_MAXIME) return null;
  for (const b of bucati) {
    if (!b) continue;
    const egal = b.indexOf("=");
    const nume = decodeazaOcteti(egal < 0 ? b : b.slice(0, egal)).toString("latin1");
    const valoare = egal < 0 ? Buffer.alloc(0) : decodeazaOcteti(b.slice(egal + 1));
    if (!nume || nume.length > 64) continue;
    if (valoare.length > OCTETI_PE_CAMP) return null;
    out.set(nume, out.has(nume) ? null : valoare);
  }
  return out;
}

/** La fel, dintr-un `FormData` (corp `multipart/form-data`; asa trimite cURL din PHP un tablou). Fisierele se ignora. */
export function citesteCampuriFormData(form: FormData): Map<string, Buffer | null> | null {
  const out = new Map<string, Buffer | null>();
  let n = 0;
  for (const [nume, v] of form.entries()) {
    if (++n > CAMPURI_MAXIME) return null;
    if (typeof v !== "string" || !nume || nume.length > 64) continue;
    const valoare = Buffer.from(v, "utf8");
    if (valoare.length > OCTETI_PE_CAMP) return null;
    out.set(nume, out.has(nume) ? null : valoare);
  }
  return out;
}

export type RaspunsPrimit = {
  brute: CampuriRaspunsBrute;
  pSign: string;
};

/**
 * Un camp, ca text de citit si de tinut minte: UTF-8 daca octetii sunt UTF-8 valid, altfel latin1 (fiecare octet, un
 * caracter); fara caractere de control, taiat la `max`. Campurile dupa care se hotaraste ceva (ORDER, TERMINAL,
 * TRTYPE, ACTION, RC, AMOUNT, CURRENCY) sunt ASCII, deci textul lor e chiar ce a fost semnat.
 */
export function textulCampului(v: Buffer, max: number): string {
  const utf8 = v.toString("utf8");
  const text = Buffer.from(utf8, "utf8").equals(v) ? utf8 : v.toString("latin1");
  let curat = "";
  for (const ch of text) {
    const cod = ch.codePointAt(0)!;
    curat += cod < 0x20 || cod === 0x7f ? " " : ch;
  }
  return curat.trim().slice(0, max);
}

/**
 * Cele 14 campuri semnate si `P_SIGN`, din campurile primite. Un camp care lipseste cu totul e gol (asa il vede si
 * PHP). `null` = nu e un raspuns LibraPay de luat in seama: un camp semnat repetat, ori fara ORDER, TERMINAL sau P_SIGN.
 */
export function raspunsDinCampuri(campuri: Map<string, Buffer | null>): RaspunsPrimit | null {
  const brute = {} as CampuriRaspunsBrute;
  for (const nume of CAMPURI_RASPUNS) {
    const v = campuri.get(nume);
    if (v === null) return null;
    brute[nume] = v ?? Buffer.alloc(0);
  }
  const semn = campuri.get("P_SIGN");
  if (!semn || semn.length === 0) return null;
  if (brute.ORDER.length === 0 || brute.TERMINAL.length === 0) return null;
  return { brute, pSign: semn.toString("latin1") };
}
