import type { KeyObject } from "node:crypto";
import { textDinRaspuns } from "@/lib/plati/text-din-raspuns";
import { GP_FURNIZOR, MERCHANT_GP_VALID, adresaServiciuluiGp } from "./config";
import { MESSAGE_ID_GP_VALID, NUMAR_PLATA_GP_VALID, messageIdNouGp, sirulIntrebariiGp, sirulRambursariiGp } from "./cerere";
import { semneazaGp } from "./semnatura";
import { dinCp1250Gp } from "./codari";
import {
  CARACTERE_MAXIME_XML_GP, citesteRaspunsulServiciuluiGp, plicServiciuGp, raspunsulServiciuluiSeVerificaGp,
  type OperatieWsGp,
} from "./soap";

/**
 * Apelurile catre serviciul web GP webpay (SOAP 1.1, WS API v1.19). Numai pe server: fiecare cerere e semnata cu
 * cheia PRIVATA a magazinului. Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ═══ CE S-A MASURAT, SI CE NU (07.12.2026) ═══
 *
 * ⚠ NIMIC MASURAT: nu avem cont GP webpay, nici de test. Totul vine din specificatie (WS API v1.19 si „Private key
 * management”) si e probat numai pe simulatorul nostru. Ce ramane de masurat: fisa, la „Ce nu stim” (`SOAPAction`,
 * codarea raspunsurilor, ordinea in care GPE verifica o cerere).
 *
 * ═══ FORMA APELURILOR ═══
 *
 *   POST https://[test.]3dsecure.gpwebpay.com/pay-ws/v1/PaymentService
 *   Content-Type: text/xml; charset=utf-8, SOAPAction: "" (SOAP 1.1; specificatia nu numeste nicio actiune)
 *
 *   getPaymentStatus   starea platii: messageId | state | status | subStatus, semnat de GPE
 *   processRefund      rambursarea (o suma, in bani): raspunsul are aceeasi forma ca starea
 *
 * ═══ CUM SE JUDECA UN RASPUNS ═══
 *
 *   stare (HTTP 200)               se crede numai daca SEMNATURA GPE se verifica si `messageId` e chiar al cererii
 *                                  noastre („Field content from the Request”)
 *   eroare semnata (Fault)         `primaryReturnCode` / `secondaryReturnCode`, cu aceleasi doua conditii. O eroare cu
 *                                  alt `messageId` e raspunsul la o cerere pe care GPE n-a putut-o citi: „nu stim”
 *   eroare nesemnata, HTML, alt    „nu stim” (`necunoscut`): niciodata o stare, niciodata un refuz
 *   status, nimic, timp depasit
 *
 * ⚠ O SEMNATURA CARE NU SE VERIFICA nu e „raspunsul bancii”: e „nu stim”, cu codul `SEMNATURA`, pe care serverul il
 * scrie in jurnal ca alarma (cheia publica GPE salvata nu e a mediului, ori raspunsul nu vine de la GPE).
 *
 * ═══ MESSAGEID ═══
 *
 * GPE cere ca `messageId` sa fie unic pentru perechea comerciant + operatie (altfel PRCODE 80). Intrebarile primesc
 * unul la intamplare. RAMBURSAREA primeste unul FACUT DIN PLATA SI DIN NUMARUL INCERCARII (`messageIdRambursariiGp`):
 * aceeasi rambursare retrimisa (un raspuns pierdut, o reluare) are acelasi `messageId`, deci GPE o respinge cu 80 in
 * loc s-o execute a doua oara.
 *
 * ⚠ Specificatia cere ca DISPONIBILITATEA serviciului sa se afle numai prin `echo` (altfel accesul poate fi limitat).
 * Edinio nu face asa ceva: intreaba numai platile lui si, la cererea comerciantului, un numar nou pentru verificarea
 * legaturii (`verificaLegaturaGp`).
 */

const TIMP_MAXIM_MS = 25_000;
/** Cat citim dintr-un raspuns: o stare are sub 2 KB, o eroare sub 3 KB. Peste prag e altceva decat GPE. */
const OCTETI_MAXIMI = CARACTERE_MAXIME_XML_GP * 2;

/** Cu ce se vorbeste cu GPE despre un cont: numarul de comerciant, cheile DESCHISE, mediul. */
export type ChemareGp = {
  sandbox: boolean;
  merchantNumber: string;
  cheiePrivata: KeyObject;
  cheiePublicaGpe: KeyObject;
};

export type NecunoscutGp = {
  fel: "necunoscut";
  /** Statusul HTTP; 0 = n-a venit niciun raspuns (ori cererea nici n-a plecat). */
  status: number;
  /** `RETEA`, `DATE`, `FORMA`, `SEMNATURA`, `STRAIN`, `FAULT`, `HTTP_<n>`, `MARE`. */
  cod: string;
  mesaj: string;
};

export type RaspunsWsGp =
  /** Starea platii, semnata de GPE si legata de cererea noastra. */
  | { fel: "stare"; state: string; status: string | null; subStatus: string | null }
  /** O eroare SEMNATA de GPE, pentru cererea noastra: un refuz dovedit, cu codurile lui. */
  | { fel: "eroare"; prcode: number; srcode: number; text: string }
  | NecunoscutGp;

/**
 * Ce spunem cand cererea n-a primit niciun raspuns. Mesajul ajunge la comerciant (motivul platii, rezultatul
 * verificarii): numele tehnic al erorii ramane scris numai cand e neasteptat.
 */
function mesajFaraRaspuns(e: unknown): string {
  const nume = e instanceof Error ? e.name : "";
  if (nume === "TimeoutError" || nume === "AbortError") return "GP webpay nu a răspuns la timp.";
  if (nume === "TypeError") return "Legătura cu GP webpay nu s-a putut face.";
  return `Legătura cu GP webpay nu s-a putut face (${nume || "eroare necunoscută"}).`;
}

/**
 * Corpul raspunsului, citit cel mult pana la `max` octeti. `"mare"` = mai mare (nu se citeste mai departe);
 * `"rupt"` = citirea a cazut pe drum: o bucata de raspuns nu se citeste, iar mesajul nu spune „prea lung” (gasit la
 * proba mutatiilor, 08.12.2026).
 */
async function corpMarginit(r: Response, max: number): Promise<Buffer | "mare" | "rupt"> {
  if (!r.body) return Buffer.alloc(0);
  const cititor = r.body.getReader();
  const bucati: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await cititor.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await cititor.cancel().catch(() => {});
        return "mare";
      }
      bucati.push(value);
    }
  } catch {
    return "rupt";
  }
  return Buffer.concat(bucati);
}

/**
 * Textul unui raspuns XML: in codarea din declaratia lui (`<?xml ... encoding="windows-1250"?>`), altfel UTF-8. Un
 * text gresit decodat nu trece de semnatura (ori trece dupa a doua incercare, in Windows-1250, din `soap.ts`).
 */
export function textulRaspunsuluiGp(octeti: Buffer): string {
  const inceput = octeti.subarray(0, 200).toString("latin1");
  const declarata = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([A-Za-z0-9._-]{1,40})["']/.exec(inceput)?.[1]?.toLowerCase() ?? "";
  if (declarata === "windows-1250" || declarata === "cp1250") {
    const t = dinCp1250Gp(octeti);
    if (t !== null) return t;
  }
  return octeti.toString("utf8");
}

/**
 * O cerere catre serviciul web, semnata. Nu arunca: fara raspuns intoarce „nu stim” cu status 0.
 *
 * ⚠ DATE CU FORMA GRESITA NU PLEACA: numarul de comerciant, numarul platii, `messageId` si suma se verifica inainte
 * de semnare (`sirulIntrebariiGp`, `sirulRambursariiGp`); o abatere da `DATE`, fara nicio cerere.
 */
async function trimite(
  c: ChemareGp,
  operatie: OperatieWsGp,
  d: { messageId: string; numar: string; sumaBani?: number },
): Promise<RaspunsWsGp> {
  const date = { messageId: d.messageId, merchantNumber: c.merchantNumber, numar: d.numar };
  const sir = !MERCHANT_GP_VALID.test(c.merchantNumber) || !NUMAR_PLATA_GP_VALID.test(d.numar)
    ? null
    : operatie === "processRefund"
      ? sirulRambursariiGp({ ...date, sumaBani: d.sumaBani ?? NaN }, GP_FURNIZOR)
      : sirulIntrebariiGp(date, GP_FURNIZOR);
  if (!sir) {
    return { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Datele cererii către GP webpay nu au forma așteptată; nu am trimis nimic." };
  }
  let semnatura: string;
  try {
    semnatura = semneazaGp(sir, c.cheiePrivata);
  } catch {
    return { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Cererea către GP webpay nu s-a putut semna; nu am trimis nimic." };
  }
  const campuri: [string, string][] = [
    ["messageId", d.messageId], ["provider", GP_FURNIZOR], ["merchantNumber", c.merchantNumber], ["paymentNumber", d.numar],
    ...(operatie === "processRefund" ? [["amount", String(d.sumaBani)] as [string, string]] : []),
    ["signature", semnatura],
  ];
  let r: Response;
  try {
    r = await fetch(adresaServiciuluiGp(c.sandbox), {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", Accept: "text/xml", SOAPAction: '""' },
      body: plicServiciuGp(operatie, campuri),
      /* Un raspuns care ne trimite in alta parte nu e al serviciului web; nu se urmeaza. */
      redirect: "manual",
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
    });
  } catch (e) {
    return { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: mesajFaraRaspuns(e) };
  }
  const octeti = await corpMarginit(r, OCTETI_MAXIMI);
  if (octeti === "mare") {
    return { fel: "necunoscut", status: r.status, cod: "MARE", mesaj: "Răspunsul GP webpay e mult mai lung decât unul adevărat; nu l-am citit." };
  }
  if (octeti === "rupt") {
    return {
      fel: "necunoscut", status: r.status, cod: "RETEA",
      mesaj: "Legătura cu GP webpay s-a rupt în timpul răspunsului; nu l-am citit.",
    };
  }
  const text = textulRaspunsuluiGp(octeti);
  if (r.status !== 200 && r.status !== 500) {
    return {
      fel: "necunoscut", status: r.status, cod: `HTTP_${r.status}`,
      mesaj: `GP webpay a răspuns neașteptat: ${textDinRaspuns(text) || `HTTP ${r.status}`}`,
    };
  }
  const citit = citesteRaspunsulServiciuluiGp(text, operatie);
  if (citit.fel === "necitibil") {
    return {
      fel: "necunoscut", status: r.status, cod: "FORMA",
      mesaj: `Răspunsul GP webpay nu are forma așteptată (${citit.motiv}): ${textDinRaspuns(text) || "răspuns gol"}`,
    };
  }
  if (citit.fel === "eroare_nesemnata") {
    return {
      fel: "necunoscut", status: r.status, cod: "FAULT",
      mesaj: `GP webpay a răspuns cu o eroare generală${citit.text ? ` („${citit.text.slice(0, 120)}”)` : ""}.`,
    };
  }
  if (citit.fel === "stare" && r.status !== 200) {
    return { fel: "necunoscut", status: r.status, cod: "FORMA", mesaj: `GP webpay a trimis o stare a plății cu HTTP ${r.status}.` };
  }
  if (citit.messageId !== d.messageId) {
    return {
      fel: "necunoscut", status: r.status, cod: "STRAIN",
      mesaj: citit.fel === "eroare"
        ? `GP webpay a răspuns cu o eroare pentru altă cerere decât a noastră (PRCODE ${citit.prcode}, SRCODE ${citit.srcode}): de regulă, cererea n-a putut fi citită.`
        : "GP webpay a răspuns pentru altă cerere decât a noastră.",
    };
  }
  if (!raspunsulServiciuluiSeVerificaGp(citit, c.cheiePublicaGpe)) {
    return {
      fel: "necunoscut", status: r.status, cod: "SEMNATURA",
      mesaj: "Semnătura răspunsului GP webpay nu se verifică cu cheia publică GP webpay salvată (ori cheia e a celuilalt mediu, ori răspunsul nu vine de la GP webpay).",
    };
  }
  if (citit.fel === "eroare") {
    return { fel: "eroare", prcode: Number(citit.prcode), srcode: Number(citit.srcode), text: citit.text };
  }
  return { fel: "stare", state: citit.state, status: citit.status, subStatus: citit.subStatus };
}

/** `getPaymentStatus`: starea platii cu numarul `numar` (`ORDERNUMBER`). */
export async function intreabaStareaGp(c: ChemareGp, numar: string, messageId: string = messageIdNouGp()): Promise<RaspunsWsGp> {
  return trimite(c, "getPaymentStatus", { messageId, numar });
}

/** Cate rambursari pornite din Edinio primeste o plata (fiecare cu numarul ei in `messageId`). */
export const RAMBURSARI_MAXIME_GP = 99;

/**
 * `messageId`-ul rambursarii cu numarul `n` (1, 2, ...) a platii `idPlata`: `ednR<n>x` + id-ul fara cratime (37-39
 * caractere). Acelasi pentru aceeasi incercare, oricate ori ar fi trimisa; altul pentru incercarea urmatoare.
 */
export function messageIdRambursariiGp(idPlata: string, n: number): string | null {
  if (!Number.isSafeInteger(n) || n < 1 || n > RAMBURSARI_MAXIME_GP) return null;
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(idPlata) ? idPlata.replace(/-/g, "") : null;
  if (!id) return null;
  const m = `ednR${n}x${id}`;
  return MESSAGE_ID_GP_VALID.test(m) ? m : null;
}

/**
 * `processRefund`: intoarce `sumaBani` din plata `numar`. ⚠ Nu e dovada banilor: dupa orice rambursare se intreaba
 * starea din nou. `messageId` vine din `messageIdRambursariiGp`.
 */
export async function ramburseazaLaGp(c: ChemareGp, numar: string, sumaBani: number, messageId: string): Promise<RaspunsWsGp> {
  return trimite(c, "processRefund", { messageId, numar, sumaBani });
}

/* ─── Verificarea legaturii ───────────────────────────────────────────────── */

export type RezultatVerificareGp =
  /** GPE a primit cererea semnata de noi si a raspuns semnat: numar de comerciant, chei si serviciu web, toate bune. */
  | { fel: "buna"; ciocnire: boolean }
  /** GPE a respins semnatura noastra (31) ori nu cunoaste numarul de comerciant (11). */
  | { fel: "chei_refuzate"; prcode: number; mesaj: string }
  /** Serviciul web nu e ingaduit contului (25): platile merg, dar starea lor se afla numai din intoarcerea clientului. */
  | { fel: "fara_serviciu"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string; cod: string };

/**
 * „Verifica legatura”: `getPaymentStatus` pe un numar de plata NOU (`numarNou`, luat din acelasi sir din baza ca
 * platile, deci nefolosit niciodata).
 *
 *   PRCODE 15, semnat   „plata negasita”: GPE a citit cererea, a recunoscut comerciantul si semnatura, iar raspunsul
 *                       lui se verifica cu cheia salvata. Legatura e buna.
 *   o stare, semnata    numarul nou e deja al unei plati (alt sistem pe acelasi cont foloseste numerele noastre!):
 *                       legatura e buna, dar `ciocnire` e de spus.
 *   PRCODE 31 ori 11    semnatura ori numarul de comerciant respinse
 *   PRCODE 25           serviciul web nu e ingaduit contului
 *   orice altceva       nu stim
 *
 * ⚠ O SINGURA CERERE. ⚠ NEMASURAT: ordinea in care GPE verifica o cerere (semnatura inaintea platii?). Daca ar cauta
 * plata inainte de semnatura, un 15 n-ar dovedi cheia; prima plata o dovedeste oricum (PRCODE 31 pune
 * intrerupatorul).
 */
export async function verificaLegaturaGp(c: ChemareGp, numarNou: string): Promise<RezultatVerificareGp> {
  const r = await intreabaStareaGp(c, numarNou);
  if (r.fel === "stare") return { fel: "buna", ciocnire: true };
  if (r.fel === "necunoscut") return { fel: "necunoscut", mesaj: r.mesaj, cod: r.cod };
  if (r.prcode === 15) return { fel: "buna", ciocnire: false };
  if (r.prcode === 31) {
    return {
      fel: "chei_refuzate", prcode: 31,
      mesaj: "GP webpay a respins semnătura (PRCODE 31): cheia privată salvată nu e cea a cărei parte publică o are banca pentru numărul de comerciant.",
    };
  }
  if (r.prcode === 11) {
    return { fel: "chei_refuzate", prcode: 11, mesaj: "GP webpay nu cunoaște numărul de comerciant (PRCODE 11) în mediul ales." };
  }
  if (r.prcode === 25) {
    return { fel: "fara_serviciu", mesaj: "GP webpay spune că serviciul web nu e îngăduit contului tău (PRCODE 25)." };
  }
  return { fel: "necunoscut", mesaj: `GP webpay a răspuns cu PRCODE ${r.prcode}, SRCODE ${r.srcode}${r.text ? ` („${r.text.slice(0, 120)}”)` : ""}.`, cod: `PRCODE_${r.prcode}` };
}
