/**
 * Serviciul web GP webpay (SOAP 1.1): plicul cererii si citirea raspunsului. Modul PUR. Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ═══ CITITORUL XML E AL NOSTRU, SI STRICT ═══
 *
 * Raspunsurile sunt mici si au o forma fixa (WS API 4.2.1, 4.2.7, 4.8). Nu tragem o biblioteca XML in server pentru
 * ele: cititorul de aici primeste numai elemente, atribute, text, comentarii si declaratia XML. Orice `<!DOCTYPE`,
 * `<!ENTITY`, `<![CDATA[`, instructiune de procesare ori entitate necunoscuta face raspunsul NECITIBIL (fara entitati
 * externe, fara „bombe” de entitati). Elementele se cauta dupa numele LOCAL (fara prefix): prefixele difera intre
 * exemple (`ns3:`, `type:`), iar continutul il apara semnatura, nu spatiile de nume.
 *
 * ═══ CE CITIM ═══
 *
 *   starea       `paymentStatusResponse` (getPaymentStatus) ori `refundRequestResponse` (processRefund):
 *                messageId | state | status | subStatus, apoi `signature`
 *   eroarea      `Fault` cu `detail/serviceException`: messageId | primaryReturnCode | secondaryReturnCode, apoi
 *                `signature` (exemplele 4.8.2-4.8.4). Un `Fault` fara `serviceException` („Internal Error”) nu e semnat.
 *
 * ⚠ DOUA NUME PENTRU EROAREA SEMNATA. WS API v1.19 scrie `serviceException` in toate exemplele; HTTP API v1.19 (anexa
 * codurilor, PRCODE 7) arata o eroare a serviciului web cu `paymentServiceException`, cu aceleasi campuri. Se citeste
 * oricare, dar NUMAI UNUL pe `Fault`: ce spune eroarea il apara semnatura GPE si `messageId`-ul cererii noastre, nu
 * numele elementului. Fara al doilea nume, un refuz dovedit (15, 25, 31, 80) ar fi ajuns „nu stim”.
 *
 * Sirul semnat se face DUPA NUME, in ordinea din tabel: un camp lipsa se sare, unul gol intra gol. Un element repetat
 * face raspunsul necitibil.
 */

import { areNonAsciiGp, inCp1250Gp } from "./codari";
import { semnaturaSeVerificaGp, sirulDeSemnatGp } from "./semnatura";
import type { KeyObject } from "node:crypto";

export const NS_SOAP_GP = "http://schemas.xmlsoap.org/soap/envelope/";
export const NS_PROC_GP = "http://gpe.cz/pay/pay-ws/proc/v1";
export const NS_TYPE_GP = "http://gpe.cz/pay/pay-ws/proc/v1/type";

export type OperatieWsGp = "getPaymentStatus" | "processRefund";

const ELEMENT_CERERE: Record<OperatieWsGp, string> = { getPaymentStatus: "paymentStatusRequest", processRefund: "refundRequest" };
const ELEMENT_RASPUNS: Record<OperatieWsGp, readonly [string, string]> = {
  getPaymentStatus: ["getPaymentStatusResponse", "paymentStatusResponse"],
  processRefund: ["processRefundResponse", "refundRequestResponse"],
};

const XML_ESCAPARI: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const escapeazaXml = (v: string): string => v.replace(/[&<>"']/g, (ch) => XML_ESCAPARI[ch]);

/** Plicul unei cereri catre serviciul web: campurile in ordinea data (cea din tabel), apoi semnatura. */
export function plicServiciuGp(operatie: OperatieWsGp, campuri: readonly (readonly [string, string])[]): string {
  const cerere = ELEMENT_CERERE[operatie];
  const interior = campuri.map(([n, v]) => `<type:${n}>${escapeazaXml(v)}</type:${n}>`).join("");
  return `<soapenv:Envelope xmlns:soapenv="${NS_SOAP_GP}" xmlns:v1="${NS_PROC_GP}" xmlns:type="${NS_TYPE_GP}">`
    + `<soapenv:Header/><soapenv:Body><v1:${operatie}><v1:${cerere}>${interior}</v1:${cerere}></v1:${operatie}>`
    + `</soapenv:Body></soapenv:Envelope>`;
}

/* ─── Cititorul XML ───────────────────────────────────────────────────────── */

export type NodXmlGp = { local: string; prefix: string; copii: NodXmlGp[]; text: string };

/** Cat citim: un raspuns de stare are sub 2 KB, o eroare sub 3 KB. */
export const CARACTERE_MAXIME_XML_GP = 128 * 1024;
const ADANCIME_MAXIMA = 32;
const NODURI_MAXIME = 1000;
const NUME_XML = /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/;

function entitati(s: string): string | null {
  let gresit = false;
  const out = s.replace(/&([^;&\s]{1,10});?/g, (tot, nume: string) => {
    if (!tot.endsWith(";")) {
      gresit = true;
      return "";
    }
    switch (nume) {
      case "lt": return "<";
      case "gt": return ">";
      case "amp": return "&";
      case "quot": return '"';
      case "apos": return "'";
    }
    const m = /^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(nume);
    const cod = m ? parseInt(m[1] ?? m[2], m[1] ? 16 : 10) : NaN;
    if (!Number.isFinite(cod) || cod === 0 || cod > 0x10ffff || (cod >= 0xd800 && cod <= 0xdfff)) {
      gresit = true;
      return "";
    }
    return String.fromCodePoint(cod);
  });
  if (gresit || /&(?![^;&\s]{1,10};)/.test(s.replace(/&[^;&\s]{1,10};/g, ""))) return null;
  return out;
}

export type CitireXmlGp = { ok: true; radacina: NodXmlGp } | { ok: false; motiv: string };

/** Citeste un document XML mic, strict (vezi antetul). Nu arunca. */
export function citesteXmlGp(sursa: string): CitireXmlGp {
  if (typeof sursa !== "string") return { ok: false, motiv: "nu e text" };
  if (sursa.length > CARACTERE_MAXIME_XML_GP) return { ok: false, motiv: "raspunsul e prea lung" };
  let i = sursa.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = sursa.length;
  const stiva: NodXmlGp[] = [];
  let radacina: NodXmlGp | null = null;
  let noduri = 0;
  const gresit = (motiv: string): CitireXmlGp => ({ ok: false, motiv });

  while (i < n && /\s/.test(sursa[i])) i++;
  if (sursa.startsWith("<?xml", i)) {
    const sf = sursa.indexOf("?>", i);
    if (sf < 0) return gresit("declaratia XML nu se inchide");
    i = sf + 2;
  }

  while (i < n) {
    const lt = sursa.indexOf("<", i);
    const text = sursa.slice(i, lt < 0 ? n : lt);
    if (text) {
      if (stiva.length === 0) {
        if (/\S/.test(text)) return gresit("text in afara elementului radacina");
      } else {
        const t = entitati(text);
        if (t === null) return gresit("entitate necunoscuta ori `&` singur in text");
        stiva[stiva.length - 1].text += t;
      }
    }
    if (lt < 0) break;
    i = lt;
    if (sursa.startsWith("<!--", i)) {
      const sf = sursa.indexOf("-->", i + 4);
      if (sf < 0) return gresit("comentariu neinchis");
      i = sf + 3;
      continue;
    }
    if (sursa.startsWith("<!", i)) return gresit("DOCTYPE, ENTITY ori CDATA nu se primesc");
    if (sursa.startsWith("<?", i)) return gresit("instructiunile de procesare nu se primesc");
    const sf = sursa.indexOf(">", i);
    if (sf < 0) return gresit("eticheta neinchisa");
    const eticheta = sursa.slice(i + 1, sf);
    i = sf + 1;
    if (eticheta.startsWith("/")) {
      const nume = eticheta.slice(1).trim();
      const sus = stiva.pop();
      if (!sus || nume !== (sus.prefix ? `${sus.prefix}:${sus.local}` : sus.local)) return gresit("etichete care nu se potrivesc");
      continue;
    }
    const goala = eticheta.endsWith("/");
    const corp = goala ? eticheta.slice(0, -1) : eticheta;
    const m = /^([^\s/>]+)([\s\S]*)$/.exec(corp);
    if (!m || !NUME_XML.test(m[1])) return gresit("nume de element nepermis");
    const atribute = m[2];
    /* Atributele: nume="valoare" ori nume='valoare', fara `<`, cu entitatile cunoscute. Nu se pastreaza. */
    const restAtribute = atribute.replace(/\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g, (_t, _a, v1?: string, v2?: string) => {
      return entitati(v1 ?? v2 ?? "") === null ? "\u0000" : "";
    });
    if (restAtribute.trim() !== "") return gresit("atribute care nu se pot citi");
    const [prefix, local] = m[1].includes(":") ? m[1].split(":") : ["", m[1]];
    const nod: NodXmlGp = { local, prefix, copii: [], text: "" };
    if (++noduri > NODURI_MAXIME) return gresit("prea multe elemente");
    if (stiva.length === 0) {
      if (radacina) return gresit("mai multe elemente radacina");
      radacina = nod;
    } else {
      stiva[stiva.length - 1].copii.push(nod);
    }
    if (!goala) {
      stiva.push(nod);
      if (stiva.length > ADANCIME_MAXIMA) return gresit("prea adanc");
    }
  }
  if (stiva.length > 0) return gresit("elemente neinchise");
  if (!radacina) return gresit("niciun element");
  return { ok: true, radacina };
}

/** Copilul cu numele local dat: `null` daca lipseste, `"dublu"` daca sunt mai multi. */
function copil(nod: NodXmlGp | null, local: string): NodXmlGp | null | "dublu" {
  if (!nod) return null;
  const gasiti = nod.copii.filter((c) => c.local === local);
  if (gasiti.length > 1) return "dublu";
  return gasiti[0] ?? null;
}

/** Ca `copil`, dar un element dublu ori lipsa intrerupe citirea. */
function singur(nod: NodXmlGp | null, local: string): NodXmlGp | null {
  const c = copil(nod, local);
  return c === "dublu" ? null : c;
}

/* ─── Raspunsurile ────────────────────────────────────────────────────────── */

export type RaspunsServiciuGp =
  /** Starea platii (dupa intrebare ori dupa rambursare). `status`/`subStatus` = `null` cand elementul lipseste. */
  | { fel: "stare"; messageId: string; state: string; status: string | null; subStatus: string | null; semnatura: string; valori: string[] }
  /** O eroare semnata (`serviceException` ori `paymentServiceException`). */
  | { fel: "eroare"; messageId: string; prcode: string; srcode: string; text: string; semnatura: string; valori: string[] }
  /** Un `Fault` fara niciuna din cele doua: nesemnat, deci numai un text. */
  | { fel: "eroare_nesemnata"; text: string }
  | { fel: "necitibil"; motiv: string };

const MESSAGE_ID = /^[A-Za-z0-9+/=]{1,256}$/;
const STATE = /^[0-9]{1,4}$/;
const STATUS = /^[A-Z_]{1,40}$/;
/** `subStatus` e numai pentru om; anexa 3 il scrie o data cu un `É` („REVERSED_BY_SYSTÉM”). Fara `|` si control. */
const SUBSTATUS = /^[^|\x00-\x1F\x7F]{0,100}$/;
const COD = /^[0-9]{1,6}$/;

/** Numele elementului erorii semnate din `Fault/detail` (vezi antetul: doua nume, unul singur pe raspuns). */
export const ELEMENTE_EROARE_SEMNATA = ["serviceException", "paymentServiceException"] as const;

const textCurat = (s: string, max = 300): string => s.replace(/[\x00-\x1F\x7F]+/g, " ").trim().slice(0, max);
/** Base64 din XML: spatiile si randurile noi nu fac parte din el. */
const fara_spatii = (s: string): string => s.replace(/[\s]+/g, "");

function elementulRaspunsului(radacina: NodXmlGp): { corp: NodXmlGp } | { motiv: string } {
  if (radacina.local !== "Envelope") return { motiv: "nu e un plic SOAP" };
  const corp = singur(radacina, "Body");
  if (!corp) return { motiv: "plicul nu are un singur Body" };
  if (corp.copii.length !== 1) return { motiv: "Body nu are un singur element" };
  return { corp: corp.copii[0] };
}

/** Citeste raspunsul serviciului web la operatia data. Nu arunca. */
export function citesteRaspunsulServiciuluiGp(xml: string, operatie: OperatieWsGp): RaspunsServiciuGp {
  const c = citesteXmlGp(xml);
  if (!c.ok) return { fel: "necitibil", motiv: c.motiv };
  const e = elementulRaspunsului(c.radacina);
  if ("motiv" in e) return { fel: "necitibil", motiv: e.motiv };
  const el = e.corp;

  if (el.local === "Fault") {
    const faultstring = singur(el, "faultstring");
    const text = textCurat(faultstring?.text ?? "");
    const detaliu = copil(el, "detail");
    if (detaliu === "dublu") return { fel: "necitibil", motiv: "Fault cu mai multe detail" };
    const gasite = ELEMENTE_EROARE_SEMNATA.map((nume) => copil(detaliu, nume));
    if (gasite.some((x) => x === "dublu") || gasite.filter((x) => x !== null).length > 1) {
      return { fel: "necitibil", motiv: "Fault cu mai multe erori semnate" };
    }
    const exceptie = gasite.find((x): x is NodXmlGp => x !== null && x !== "dublu");
    if (!exceptie) return { fel: "eroare_nesemnata", text };
    const campuri: string[] = [];
    for (const nume of ["messageId", "primaryReturnCode", "secondaryReturnCode", "signature"]) {
      const x = copil(exceptie, nume);
      if (x === "dublu") return { fel: "necitibil", motiv: `${nume} apare de mai multe ori` };
      if (!x) return { fel: "necitibil", motiv: `lipseste ${nume} din eroare` };
      if (x.copii.length) return { fel: "necitibil", motiv: `${nume} are elemente in el` };
      campuri.push(nume === "signature" ? fara_spatii(x.text) : x.text.trim());
    }
    const [messageId, prcode, srcode, semnatura] = campuri;
    if (!MESSAGE_ID.test(messageId) || !COD.test(prcode) || !COD.test(srcode)) return { fel: "necitibil", motiv: "eroarea nu are forma din specificatie" };
    return { fel: "eroare", messageId, prcode, srcode, text, semnatura, valori: [messageId, prcode, srcode] };
  }

  const [numeRaspuns, numeInterior] = ELEMENT_RASPUNS[operatie];
  if (el.local !== numeRaspuns) return { fel: "necitibil", motiv: `raspunsul nu e ${numeRaspuns}` };
  const interior = copil(el, numeInterior);
  if (!interior || interior === "dublu" || el.copii.length !== 1) return { fel: "necitibil", motiv: `lipseste ${numeInterior}` };

  const ia = (nume: string): string | null | "dublu" | "imbricat" => {
    const x = copil(interior, nume);
    if (x === "dublu") return "dublu";
    if (!x) return null;
    return x.copii.length ? "imbricat" : x.text;
  };
  const valori: Record<string, string | null> = {};
  for (const nume of ["messageId", "state", "status", "subStatus", "signature"]) {
    const v = ia(nume);
    if (v === "dublu" || v === "imbricat") return { fel: "necitibil", motiv: `${nume} nu se poate citi` };
    valori[nume] = v;
  }
  const messageId = valori.messageId?.trim() ?? "";
  const state = valori.state?.trim() ?? "";
  const status = valori.status === null ? null : valori.status.trim();
  const subStatus = valori.subStatus === null ? null : valori.subStatus.trim();
  const semnatura = fara_spatii(valori.signature ?? "");
  if (!MESSAGE_ID.test(messageId) || !STATE.test(state)) return { fel: "necitibil", motiv: "messageId ori state lipsesc ori nu au forma lor" };
  if (status !== null && !STATUS.test(status)) return { fel: "necitibil", motiv: "status nu are forma lui" };
  if (subStatus !== null && !SUBSTATUS.test(subStatus)) return { fel: "necitibil", motiv: "subStatus nu are forma lui" };
  if (!semnatura) return { fel: "necitibil", motiv: "lipseste semnatura" };
  const sir = [messageId, state, ...(status === null ? [] : [status]), ...(subStatus === null ? [] : [subStatus])];
  return { fel: "stare", messageId, state, status, subStatus, semnatura, valori: sir };
}

/**
 * Semnatura raspunsului se verifica cu cheia publica a GPE? Valorile intra in UTF-8; daca nu se verifica si una are
 * caractere in afara ASCII, se mai incearca o data in Windows-1250 (codarea in care semneaza unelte GPE). Nu arunca.
 */
export function raspunsulServiciuluiSeVerificaGp(
  r: Extract<RaspunsServiciuGp, { fel: "stare" | "eroare" }>,
  cheiePublicaGpe: KeyObject,
): boolean {
  if (semnaturaSeVerificaGp(sirulDeSemnatGp(r.valori), r.semnatura, cheiePublicaGpe)) return true;
  const octeti = r.valori.map((v) => Buffer.from(v, "utf8"));
  if (!octeti.some(areNonAsciiGp)) return false;
  const alte = r.valori.map((v) => inCp1250Gp(v));
  if (alte.some((v) => v === null)) return false;
  return semnaturaSeVerificaGp(sirulDeSemnatGp(alte as Buffer[]), r.semnatura, cheiePublicaGpe);
}
