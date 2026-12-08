import type { KeyObject } from "node:crypto";
import { semneazaGp, sirulDeSemnatGp } from "./semnatura";
import type { ELEMENTE_EROARE_SEMNATA } from "./soap";

/*
 * NUMAI PENTRU PROBE (si pentru simulator): ce face GPE cand semneaza un raspuns, dupa specificatie. Cheia „GPE” e o
 * cheie de proba facuta la rulare (`chei-de-proba.ts`), nu a lor.
 */

export type CampDeProba = readonly [string, string | Buffer];

/**
 * Ordinea campurilor in sirul semnat de GPE (HTTP API 5.2), scrisa aici DIN NOU, dupa specificatie. ⚠ Nu se ia din
 * `raspuns.ts`: o greseala in ordinea codului ar fi facut-o si „GPE”, iar probele ar fi trecut (gasit la proba
 * mutatiilor, 08.12.2026: PRCODE si SRCODE inversate nu le vedea nimeni).
 */
export const ORDINEA_DIN_SPECIFICATIE_GP = [
  "OPERATION", "ORDERNUMBER", "MERORDERNUM", "MD", "PRCODE", "SRCODE", "RESULTTEXT", "ADDINFO", "TOKEN", "EXPIRY",
  "ACSRES", "ACCODE", "PANPATTERN", "DAYTOCAPTURE", "TOKENREGSTATUS", "ACRC", "RRN", "PAR", "TRACEID",
] as const;

const octeti = (v: string | Buffer): Buffer => (typeof v === "string" ? Buffer.from(v, "utf8") : v);

/**
 * Semneaza campurile ca GPE: sirul din campurile date, in `ordine` (implicit ordinea din specificatie; numele pe care
 * ordinea nu le are nu intra), apoi `DIGEST` peste el si `DIGEST1` peste el plus `|` si numarul de comerciant.
 * Intoarce campurile in ordinea data, cu cele doua semnaturi la coada.
 */
export function raspunsSemnatDeGpe(
  campuri: readonly CampDeProba[],
  o: { gpe: KeyObject; merchantNumber: string; ordine?: readonly string[] },
): [string, Buffer][] {
  const ordine = o.ordine ?? ORDINEA_DIN_SPECIFICATIE_GP;
  const dupaNume = new Map(campuri.map(([n, v]) => [n, octeti(v)] as const));
  const valori = ordine.filter((n) => dupaNume.has(n)).map((n) => dupaNume.get(n)!);
  const digest = semneazaGp(sirulDeSemnatGp(valori), o.gpe);
  const digest1 = semneazaGp(sirulDeSemnatGp([...valori, o.merchantNumber]), o.gpe);
  return [...campuri.map(([n, v]) => [n, octeti(v)] as [string, Buffer]), ["DIGEST", Buffer.from(digest)], ["DIGEST1", Buffer.from(digest1)]];
}

const NEREZERVAT = /[A-Za-z0-9\-._~]/;

/** Un octet in adresa: neschimbat daca e nerezervat, `+` pentru spatiu, `%XX` altfel. */
function codeaza(b: Buffer): string {
  let s = "";
  for (const x of b) {
    const ch = String.fromCharCode(x);
    if (x < 0x80 && NEREZERVAT.test(ch)) s += ch;
    else if (x === 0x20) s += "+";
    else s += `%${x.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return s;
}

/** Campurile scrise ca in adresa ori in corpul unui formular (`application/x-www-form-urlencoded`). */
export function codeazaCampurileGp(campuri: readonly CampDeProba[]): string {
  return campuri.map(([n, v]) => `${codeaza(Buffer.from(n, "latin1"))}=${codeaza(octeti(v))}`).join("&");
}

/**
 * Ce face Next cu interogarea unei cereri, inainte de proxy (`stripInternalSearchParams`) si de ruta
 * (`normalizeCdnUrl`): o desface si o scrie la loc ca UTF-8, deci un octet care nu e UTF-8 devine U+FFFD (`%EF%BF%BD`).
 * Masurat pe Next 16.3.3, pe ruta pornita (07.12.2026); aici, cu acelasi `URLSearchParams` (stergerea unui nume
 * care lipseste rescrie si ea toata interogarea).
 */
export function prinNextGp(interogare: string): string {
  const u = new URL(`http://n/?${interogare}`);
  u.searchParams.delete("_rsc");
  return u.search.replace(/^\?/, "");
}

/* ─── Serviciul web, ca GPE ───────────────────────────────────────────────── */

const xml = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Un element in raspuns; `undefined` = lipseste, `""` = gol. */
const element = (nume: string, v: string | undefined): string => (v === undefined ? "" : `<ns3:${nume}>${xml(v)}</ns3:${nume}>`);

export type StareWsDeProba = { messageId: string; state: string; status?: string; subStatus?: string };

/**
 * Raspunsul la `getPaymentStatus` (ori `processRefund`), cu forma din exemplele specificatiei (prefixe `ns3`/`ns4`,
 * spatiile de nume declarate pe elementul raspunsului) si semnat ca GPE: messageId | state | status | subStatus, cu
 * campurile lipsa sarite. `semnatura` inlocuieste semnatura calculata (pentru probe cu semnaturi stricate).
 */
export function raspunsWsDeProba(
  s: StareWsDeProba,
  o: { gpe: KeyObject; operatie?: "getPaymentStatus" | "processRefund"; semnatura?: string; codare?: "utf8" | "cp1250"; cp1250?: (t: string) => Buffer | null },
): string {
  const valori = [s.messageId, s.state, ...(s.status === undefined ? [] : [s.status]), ...(s.subStatus === undefined ? [] : [s.subStatus])];
  const octetiValori = valori.map((v) => (o.codare === "cp1250" && o.cp1250 ? (o.cp1250(v) ?? Buffer.from(v, "utf8")) : Buffer.from(v, "utf8")));
  const semnatura = o.semnatura ?? semneazaGp(sirulDeSemnatGp(octetiValori), o.gpe);
  const [exterior, interior] = o.operatie === "processRefund"
    ? ["processRefundResponse", "refundRequestResponse"]
    : ["getPaymentStatusResponse", "paymentStatusResponse"];
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
     <soapenv:Body>
          <ns4:${exterior} xmlns:ns4="http://gpe.cz/pay/pay-ws/proc/v1" xmlns:ns2="http://gpe.cz/pay/pay-ws/core/type" xmlns="http://gpe.cz/gpwebpay/additionalInfo/response" xmlns:ns3="http://gpe.cz/pay/pay-ws/proc/v1/type" xmlns:ns5="http://gpe.cz/gpwebpay/additionalInfo/response/v1">
                <ns4:${interior}>
                     ${element("messageId", s.messageId)}
                     ${element("state", s.state)}
                     ${element("status", s.status)}
                     ${element("subStatus", s.subStatus)}
                     ${element("signature", semnatura)}
                </ns4:${interior}>
          </ns4:${exterior}>
     </soapenv:Body>
</soapenv:Envelope>`;
}

export type EroareWsDeProba = { messageId: string; prcode: string; srcode: string; text?: string };

/**
 * O eroare semnata ca GPE (`Fault` cu `serviceException`): messageId | primaryReturnCode | secondaryReturnCode.
 * `element` = numele elementului din `detail` (HTTP API v1.19 arata si `paymentServiceException`).
 */
export function eroareWsDeProba(
  e: EroareWsDeProba,
  o: { gpe: KeyObject; semnatura?: string; element?: (typeof ELEMENTE_EROARE_SEMNATA)[number] },
): string {
  const semnatura = o.semnatura ?? semneazaGp(sirulDeSemnatGp([e.messageId, e.prcode, e.srcode]), o.gpe);
  const exceptie = o.element ?? "serviceException";
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
     <soapenv:Body>
          <soapenv:Fault>
                <faultcode>soapenv:Server</faultcode>
                <faultstring>${xml(e.text ?? "Other problem")}</faultstring>
                <detail>
                     <ns4:${exceptie} xmlns:ns4="http://gpe.cz/pay/pay-ws/proc/v1" xmlns:ns2="http://gpe.cz/pay/pay-ws/core/type" xmlns:ns3="http://gpe.cz/pay/pay-ws/proc/v1/type" xmlns:ns5="http://gpe.cz/gpwebpay/additionalInfo/response/v1" xmlns:axis2ns1="http://gpe.cz/gpwebpay/additionalInfo/response">
                           <ns3:messageId>${xml(e.messageId)}</ns3:messageId>
                           <ns3:primaryReturnCode>${xml(e.prcode)}</ns3:primaryReturnCode>
                           <ns3:secondaryReturnCode>${xml(e.srcode)}</ns3:secondaryReturnCode>
                           <ns3:signature>${semnatura}</ns3:signature>
                     </ns4:${exceptie}>
                </detail>
          </soapenv:Fault>
     </soapenv:Body>
</soapenv:Envelope>`;
}

/** Eroarea generala, nesemnata (WS API 4.8.1). */
export const EROARE_INTERNA_WS_DE_PROBA = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
     <soapenv:Body>
          <soapenv:Fault xmlns:axis2ns1="http://schemas.xmlsoap.org/soap/envelope/">
                <faultcode>axis2ns1:Server</faultcode>
                <faultstring>Internal Error</faultstring>
                <detail/>
          </soapenv:Fault>
     </soapenv:Body>
</soapenv:Envelope>`;
