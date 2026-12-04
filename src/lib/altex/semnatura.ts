/**
 * Semnatura cererilor catre Altex Marketplace (antetele `X-Request-Public-Key` si `X-Request-Signature`).
 *
 * ═══ CE SPUNE DOCUMENTATIA LOR (`marketplace.altex.ro/api_doc/v2.0`, parametrul `X-Request-Signature`) ═══
 *
 *   sir = cheiePublica || sha512(cheiePrivata) || http_build_query(parametri, null, '|', PHP_QUERY_RFC3986) || ddmm
 *   semnatura = ddmm . strtolower(sha512(sir))
 *
 * unde parametrii sunt cei din interogare (GET) sau din corp (POST, PUT), FARA fisiere, iar `ddmm` e ziua si luna
 * in UTC. Exemplul lor e in PHP, deci regula adevarata e `http_build_query` din PHP: la ei semnatura se reface din
 * parametrii PRIMITI (corpul JSON decodat cu `json_decode(..., true)`), deci noi trebuie sa construim acelasi sir
 * din aceleasi valori, in aceeasi ordine.
 *
 * ═══ CE FACE `http_build_query`, si de ce conteaza fiecare rand ═══
 *
 *   - cheile imbricate devin `parinte%5Bcopil%5D` (parantezele se CODEAZA);
 *   - `null` se SARE cu totul (nici cheia nu apare); o lista goala nu da nimic;
 *   - `true` devine `1`, `false` devine `0`;
 *   - sirurile se codeaza `rawurlencode` (RFC 3986): spatiul e `%20`, iar `!'()*` SE codeaza (spre deosebire de
 *     `encodeURIComponent`, care le lasa); `~` nu se codeaza;
 *   - numerele zecimale se scriu cum le scrie PHP. ⚠ De aceea banii pleaca rotunjiti la doua zecimale: pentru
 *     astfel de valori PHP si JavaScript scriu acelasi sir („19.9”, „1500”), iar o valoare ca 0,1+0,2 nu ajunge
 *     niciodata intr-o cerere.
 *
 * ⚠ ORDINEA CHEILOR e cea din obiectul trimis. `JSON.stringify` si semnatura parcurg ACELASI obiect, deci aceeasi
 * ordine; PHP pastreaza ordinea din JSON la decodare. (Cheile numerice ies primele in JavaScript, si tot asa sunt
 * scrise si in JSON-ul trimis.)
 *
 * Verificat cu PHP 8.4 (`unelte/semnatura-altex.php`, vectorii din `semnatura.test.ts`).
 */

import { createHash } from "node:crypto";

/** `rawurlencode` din PHP: RFC 3986, cu `!'()*` codate. Surogatele orfane nu se pot coda in UTF-8 si se scot. */
export function rawurlencode(s: string): string {
  const curat = s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
  return encodeURIComponent(curat).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Un scalar, cum il scrie `http_build_query`. `null` = se sare. */
function scalar(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    /* Intregii si zecimalele scurte au aceeasi forma in PHP si in JavaScript. */
    return Number.isInteger(v) ? String(v) : String(v);
  }
  if (typeof v === "bigint") return v.toString();
  return rawurlencode(String(v));
}

/**
 * `http_build_query($date, null, $separator, PHP_QUERY_RFC3986)`.
 *
 * Primeste valoarea asa cum ar arata dupa `json_decode(..., true)`: obiecte si liste (ambele devin tablouri PHP),
 * siruri, numere, booleene, `null`.
 */
export function httpBuildQuery(date: unknown, separator = "|"): string {
  const parti: string[] = [];
  const umbla = (v: unknown, cheie: string) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => umbla(x, `${cheie}%5B${i}%5D`));
      return;
    }
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) umbla(x, `${cheie}%5B${rawurlencode(k)}%5D`);
      return;
    }
    const s = scalar(v);
    if (s !== null) parti.push(`${cheie}=${s}`);
  };
  if (date && typeof date === "object") {
    const intrari = Array.isArray(date) ? date.map((x, i) => [String(i), x] as const) : Object.entries(date as Record<string, unknown>);
    for (const [k, v] of intrari) umbla(v, rawurlencode(k));
  }
  return parti.join(separator);
}

/** `date('dm')` in UTC: ziua si luna, fiecare pe doua cifre. */
export function codZi(d: Date = new Date()): string {
  const zi = String(d.getUTCDate()).padStart(2, "0");
  const luna = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${zi}${luna}`;
}

function sha512(s: string): string {
  return createHash("sha512").update(s, "utf8").digest("hex");
}

/**
 * `X-Request-Signature` pentru parametrii dati (interogarea la GET, corpul la POST/PUT, fara fisiere).
 *
 * ⚠ `parametri` e valoarea care pleaca: la JSON, obiectul serializat cu `JSON.stringify`; la formular, campurile in
 * ordinea in care se adauga in `FormData`.
 */
export function semnatura(cheiePublica: string, cheiePrivata: string, parametri: unknown, d: Date = new Date()): string {
  const zi = codZi(d);
  const sir = `${cheiePublica}||${sha512(cheiePrivata)}||${httpBuildQuery(parametri ?? {})}||${zi}`;
  return `${zi}${sha512(sir).toLowerCase()}`;
}

/**
 * Valoarea cum o vede PHP dupa `json_decode(JSON.stringify(x), true)`: fara `undefined`, fara functii, cu datele
 * ca siruri. Semnatura se face pe ACEASTA forma, ca sa fie exact ce primesc ei.
 */
export function caLaEi<T>(valoare: T): unknown {
  return JSON.parse(JSON.stringify(valoare ?? {}));
}

/**
 * Numerele aduse la o forma pe care PHP si JavaScript o scriu LA FEL.
 *
 * ⚠ MASURAT CU PHP 8.4 (04.12.2026): `http_build_query` scrie zecimalele cu `precision = 14`. Deci `0.1 + 0.2` iese
 * „0.3” la ei si „0.30000000000000004” la noi, iar `1e20` iese „1.0E+20” la ei. O singura asemenea valoare in corp
 * si semnatura nu se mai potriveste: cererea e refuzata ca neautorizata, cu un mesaj care nu spune de ce.
 *
 * Leacul: zecimalele se rotunjesc la 6 cifre (scapa de zgomotul de virgula mobila, pastreaza orice pret sau greutate
 * reala), iar numerele de peste 1e14 pleaca ca SIR (la ei, un sir ramane exact cum l-am scris).
 */
export function numereCaInPhp<T>(valoare: T): T {
  const umbla = (v: unknown): unknown => {
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return null;
      if (Math.abs(v) >= 1e14) return Number.isInteger(v) ? String(v) : v.toFixed(2);
      return Number.isInteger(v) ? v : Number(v.toFixed(6));
    }
    if (Array.isArray(v)) return v.map(umbla);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, umbla(x)]));
    return v;
  };
  return umbla(valoare) as T;
}
