/**
 * Starile platilor UniCredit eGenius si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 * Fisa: `docs/plati/EGENIUS.md`.
 *
 * ═══ CE SPUNE BANCA (referinta, „Transaction > Retrieve Order”, versiunea 100) ═══
 *
 * Raspunsul poarta comanda de la banca si TOATE tranzactiile ei. Trei totaluri sunt „ALWAYS PROVIDED”:
 *
 *   totalAuthorizedAmount   cat e autorizat (blocat ori luat)
 *   totalCapturedAmount     cat s-a LUAT de la cumparator
 *   totalRefundedAmount     cat i s-a intors
 *
 * `status` (CAPTURED, AUTHORIZED, FAILED, REFUNDED, ...) e „CONDITIONAL”, adica poate lipsi, si are valori pe care nu
 * le asteptam de la un magazin (DISBURSED, FUNDING). Fiecare tranzactie are `result` (SUCCESS, FAILURE, PENDING,
 * UNKNOWN), `transaction.type` (PAYMENT, AUTHORIZATION, CAPTURE, REFUND, AUTHENTICATION, VOID_...) si
 * `response.gatewayCode` (APPROVED, DECLINED, ...).
 *
 * ⚠⚠ BANII SE CITESC DIN TOTALURI, NU DIN `status` SI NU DIN CODURI. Un cuvant nou ori neasteptat in `status` nu are
 * voie sa marcheze ori sa inchida ceva. `status`, `result` si codurile hotarasc numai daca MAI ASTEPTAM (ceva e in
 * curs) ori INCHIDEM randul fara bani; iar un rand inchis fara bani e intrebat mai departe de cron (banii veniti
 * tarziu se vad tot in totaluri).
 *
 * ⚠ CE SE CONTRAZICE NU SE GHICESTE. O tranzactie reusita care poate lua bani, alaturi de totaluri zero si fara nicio
 * anulare, nu e nici „platita”, nici „neplatita”: e `nelamurit` (nu se schimba nimic, se intreaba din nou).
 *
 * ⚠ BANCA NU RASPUNDE „NEPLATITA” PENTRU O PAGINA NEFOLOSITA. Cat timp clientul nu a incercat nicio plata, comanda
 * nici nu exista la banca: intrebarea e respinsa (`negasita`, in `client.ts`). Aici asta inseamna „nimic platit,
 * nimic in curs”.
 *
 * ⚠ O PLATA RESPINSA NU INCHIDE PAGINA. Dupa un card refuzat clientul poate incerca altul, pe aceeasi pagina. Deci
 * un refuz inchide randul numai cand pagina nu mai e in mainile clientului: s-a intors in magazin ori i-a trecut
 * timpul (`inchide`).
 *
 * ═══ STARILE NOASTRE (aceleasi ca la ING WebPay) ═══
 *
 *   creata          randul e scris, `INITIATE_CHECKOUT` inca n-a raspuns
 *   trimisa         clientul are pagina de plata
 *   in_curs         ceva e in curs la banca (3-D Secure, o tranzactie fara raspuns inca)
 *   preautorizata   banii sunt BLOCATI; comerciantul ii incaseaza ori ii elibereaza din portalul bancii
 *   platita         banii AU INTRAT. Ce s-a intors apoi se tine in `intors_bani`, nu in stare
 *   respinsa        banca a refuzat plata si pagina nu mai e in mainile clientului; ori pre-autorizarea a fost anulata
 *   expirata        a ramas neplatita (eticheta noastra: „Neterminata”)
 *   eroare          n-a pornit (banca a refuzat pornirea ori n-a raspuns)
 */

import { MONEDA_EGENIUS } from "./config";

export const STARI_PLATA_EGENIUS = [
  "creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare",
] as const;
export type StarePlataEgenius = (typeof STARI_PLATA_EGENIUS)[number];

/** Starile in care banca mai poate hotari ceva. Pe ele lucreaza cronul. */
export const STARI_DESCHISE_EGENIUS: readonly StarePlataEgenius[] = ["creata", "trimisa", "in_curs", "preautorizata"];

/**
 * Cate zile mai e intrebata o plata deschisa. Ghidul: o autorizare tine banii blocati „in general 5-8 zile de
 * procesare”; raman intrebate cu o margine peste. O citesc cronul, care intreaba, si deconectarea din panou, care
 * numara platile ce ar ramane neintrebate.
 */
export const ZILE_PLATA_DESCHISA_EGENIUS = 15;

export function esteStareEgenius(v: unknown): v is StarePlataEgenius {
  return typeof v === "string" && (STARI_PLATA_EGENIUS as readonly string[]).includes(v);
}

const RANG: Record<StarePlataEgenius, number> = {
  eroare: 0,
  creata: 0,
  trimisa: 1,
  in_curs: 2,
  expirata: 3,
  respinsa: 3,
  preautorizata: 4,
  platita: 5,
};

/**
 * Starea dupa o intrebare noua.
 *
 *   - `platita` e finala si bate orice: daca banca spune ca banii au intrat, nicio citire intarziata nu-i mai sterge;
 *   - `preautorizata` (banii blocati) bate orice stare fara bani; din ea se iese numai spre `platita` ori, daca banca
 *     spune limpede ca autorizarea nu mai e (anulata), spre `respinsa`;
 *   - `respinsa` si `expirata` sunt finale fata de starile deschise (o citire intarziata nu redeschide plata);
 *   - altfel starea doar inainteaza.
 */
export function treceLaEgenius(curenta: StarePlataEgenius, noua: StarePlataEgenius): StarePlataEgenius {
  if (curenta === "platita" || noua === "platita") return "platita";
  if (noua === "preautorizata") return "preautorizata";
  if (curenta === "preautorizata") return noua === "respinsa" ? "respinsa" : "preautorizata";
  if (curenta === "respinsa") return "respinsa";
  if (curenta === "expirata") return noua === "respinsa" ? "respinsa" : "expirata";
  return RANG[noua] >= RANG[curenta] ? noua : curenta;
}

/* ─── Ce raspunde banca, citit camp cu camp ───────────────────────────────── */

const obiect = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

/**
 * O suma zecimala a bancii, in bani: `123.6`, `"123.60"`, `0` -> 12360, 12360, 0. `null` la orice altceva.
 *
 * Referinta da sumele ca „Decimal”, cu cel mult 3 zecimale. Leul are doua: o a treia zecimala diferita de zero nu se
 * rotunjeste, e „necitibila” (nu se ghiceste un ban in plus ori in minus).
 */
export function baniDinZecimal(v: unknown): number | null {
  const s = typeof v === "number" ? (Number.isFinite(v) && v >= 0 ? String(v) : "") : typeof v === "string" ? v.trim() : "";
  const m = /^(\d{1,13})(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const zecimale = (m[2] ?? "").padEnd(3, "0");
  if (zecimale[2] !== "0") return null;
  const bani = Number(m[1]) * 100 + Number(zecimale.slice(0, 2));
  return Number.isSafeInteger(bani) ? bani : null;
}

/** Eroarea bancii (`result: "ERROR"`), aceeasi forma la toate operatiile. `explicatie` e text pentru om: NU se analizeaza. */
export type EroareEgenius = {
  /** `error.cause`: INVALID_REQUEST | REQUEST_REJECTED | SERVER_BUSY | SERVER_FAILED; gol daca lipseste. */
  cauza: string;
  explicatie: string;
  /** `error.field`: numele campului respins, cand validarea a cazut pe un camp. */
  camp: string;
  /** `error.validationType`: INVALID | MISSING | UNSUPPORTED. */
  tipValidare: string;
  /** `error.supportCode`, pentru discutia cu banca. */
  codSuport: string;
};

/** Eroarea din raspuns, daca raspunsul e unul de eroare; altfel `null`. */
export function eroareaEgenius(o: unknown): EroareEgenius | null {
  const r = obiect(o);
  if (!r) return null;
  const e = obiect(r.error);
  if (r.result !== "ERROR" && !e) return null;
  return {
    cauza: text(e?.cause, 40),
    explicatie: text(e?.explanation, 300),
    camp: text(e?.field, 100),
    tipValidare: text(e?.validationType, 40),
    codSuport: text(e?.supportCode, 100),
  };
}

/** Referinta: `session.id` are 31-35 de caractere ASCII. Ajunge in pagina-punte, deci forma se tine strans. */
export const SESIUNE_EGENIUS_VALIDA = /^[A-Za-z0-9_.:-]{20,64}$/;
/** Referinta: `successIndicator` are 16-32 de caractere ASCII. Se compara numai, nu ajunge in nicio pagina. */
export const INDICATOR_EGENIUS_VALID = /^[\x21-\x7E]{8,128}$/;

export type RaspunsInitiere =
  /** `indicator` = `successIndicator`, ori `null` daca lipseste ori n-are forma asteptata (plata porneste si fara el). */
  | { fel: "creata"; sessionId: string; indicator: string | null }
  | { fel: "eroare"; eroare: EroareEgenius }
  | { fel: "necitibil"; mesaj: string };

/** Raspunsul la `INITIATE_CHECKOUT`: sesiunea, o eroare a bancii, ori ceva ce nu se poate citi. */
export function citesteInitiereaEgenius(o: unknown): RaspunsInitiere {
  const r = obiect(o);
  if (!r) return { fel: "necitibil", mesaj: "raspunsul nu e un obiect" };
  const eroare = eroareaEgenius(r);
  if (eroare) return { fel: "eroare", eroare };
  if (r.result !== "SUCCESS") return { fel: "necitibil", mesaj: `rezultatul nu e SUCCESS (${text(r.result, 30) || "lipsa"})` };
  /* Numai un SIR: un numar lung, trecut prin virgula mobila, si-ar pierde cifrele si ar arata totusi ca o sesiune. */
  const bruta = obiect(r.session)?.id;
  const sessionId = typeof bruta === "string" ? bruta.trim() : "";
  if (!SESIUNE_EGENIUS_VALIDA.test(sessionId)) return { fel: "necitibil", mesaj: "sesiunea lipseste ori nu are forma asteptata" };
  const indicator = typeof r.successIndicator === "string" && INDICATOR_EGENIUS_VALID.test(r.successIndicator) ? r.successIndicator : null;
  return { fel: "creata", sessionId, indicator };
}

/** O tranzactie a comenzii de la banca, cu ce ne trebuie din ea. */
export type TranzactieEgenius = {
  /** `transaction.id`; gol daca lipseste. */
  id: string;
  /** `transaction.type`: PAYMENT, AUTHORIZATION, CAPTURE, REFUND, AUTHENTICATION, VOID_...; gol daca lipseste. */
  tip: string;
  /** `result`: SUCCESS | FAILURE | PENDING | UNKNOWN; gol daca lipseste. */
  rezultat: string;
  /** `response.gatewayCode`; gol daca lipseste. */
  cod: string;
  /** `transaction.amount`, in bani; `null` = lipsa ori necitibila. */
  sumaBani: number | null;
};

/** Comanda de la banca, asa cum o citim din `RETRIEVE ORDER`. */
export type ComandaEgenius = {
  /** `id`: ecoul id-ului intrebat. */
  id: string;
  /** `merchant`: ecoul ID-ului de comerciant. */
  comerciant: string;
  /** `status`; gol daca lipseste (e „conditional”). */
  status: string;
  /** `amount`, in bani; `null` = lipsa ori necitibila. */
  sumaBani: number | null;
  /** `currency`; gol daca lipseste. */
  moneda: string;
  /** `totalAuthorizedAmount`, `totalCapturedAmount`, `totalRefundedAmount`, in bani; `null` = lipsa ori necitibil. */
  autorizatBani: number | null;
  incasatBani: number | null;
  rambursatBani: number | null;
  /**
   * Raspunsul pomeneste o contestatie: `status` DISPUTED ori CHARGEBACK_PROCESSED, o tranzactie CHARGEBACK, ori
   * `chargeback` cu o suma diferita de zero.
   */
  areContestatie: boolean;
  /** `chargeback.amount`, in bani; `null` = lipsa ori necitibila. */
  contestatBani: number | null;
  tranzactii: TranzactieEgenius[];
  /** Lista tranzactiilor lipseste ori are un element care nu e un obiect: nu putem sti ce e in curs. */
  tranzactiiNecitite: boolean;
};

export type RaspunsComanda =
  | { fel: "comanda"; comanda: ComandaEgenius }
  | { fel: "eroare"; eroare: EroareEgenius }
  | { fel: "necitibil"; mesaj: string };

/** Raspunsul la `RETRIEVE ORDER`: comanda, o eroare a bancii, ori ceva ce nu se poate citi. */
export function citesteComandaEgenius(o: unknown): RaspunsComanda {
  const r = obiect(o);
  if (!r) return { fel: "necitibil", mesaj: "raspunsul nu e un obiect" };
  const eroare = eroareaEgenius(r);
  if (eroare) return { fel: "eroare", eroare };
  const id = text(r.id, 80);
  if (!id) return { fel: "necitibil", mesaj: "raspunsul nu poarta id-ul comenzii" };

  const status = text(r.status, 40);
  const cb = obiect(r.chargeback);
  const contestatBani = cb ? baniDinZecimal(cb.amount) : null;
  /* O contestatie cu suma zero spusa limpede nu e contestatie; una fara suma citibila se socoteste (prudent). */
  let areContestatie = (cb !== null && contestatBani !== 0) || status === "DISPUTED" || status === "CHARGEBACK_PROCESSED";

  const lista = Array.isArray(r.transaction) ? r.transaction : null;
  let tranzactiiNecitite = lista === null;
  const tranzactii: TranzactieEgenius[] = [];
  for (const element of lista ?? []) {
    const t = obiect(element);
    if (!t) {
      tranzactiiNecitite = true;
      continue;
    }
    const tr = obiect(t.transaction);
    const tip = text(tr?.type, 40);
    const rezultat = text(t.result, 20);
    if (tip === "CHARGEBACK" && rezultat !== "FAILURE") areContestatie = true;
    tranzactii.push({
      id: text(tr?.id, 60),
      tip,
      rezultat,
      cod: text(obiect(t.response)?.gatewayCode, 60),
      sumaBani: baniDinZecimal(tr?.amount),
    });
  }
  return {
    fel: "comanda",
    comanda: {
      id,
      comerciant: text(r.merchant, 60),
      status,
      sumaBani: baniDinZecimal(r.amount),
      moneda: text(r.currency, 10),
      autorizatBani: baniDinZecimal(r.totalAuthorizedAmount),
      incasatBani: baniDinZecimal(r.totalCapturedAmount),
      rambursatBani: baniDinZecimal(r.totalRefundedAmount),
      areContestatie,
      contestatBani,
      tranzactii,
      tranzactiiNecitite,
    },
  };
}

/** Ce spune banca despre o tranzactie pornita de noi (rambursarea): rezultatul, codul si totalul intors al comenzii. */
export type RaspunsTranzactie =
  | { fel: "tranzactie"; rezultat: string; cod: string; rambursatBani: number | null }
  | { fel: "eroare"; eroare: EroareEgenius }
  | { fel: "necitibil"; mesaj: string };

/** Raspunsul la `REFUND`. */
export function citesteTranzactiaEgenius(o: unknown): RaspunsTranzactie {
  const r = obiect(o);
  if (!r) return { fel: "necitibil", mesaj: "raspunsul nu e un obiect" };
  const eroare = eroareaEgenius(r);
  if (eroare) return { fel: "eroare", eroare };
  const rezultat = text(r.result, 20);
  if (!rezultat) return { fel: "necitibil", mesaj: "raspunsul nu poarta un rezultat" };
  return {
    fel: "tranzactie",
    rezultat,
    cod: text(obiect(r.response)?.gatewayCode, 60),
    rambursatBani: baniDinZecimal(obiect(r.order)?.totalRefundedAmount),
  };
}

/** Felurile de tranzactie ingaduite contului, din raspunsul la `PAYMENT OPTIONS INQUIRY`; `null` = banca n-a spus. */
export type RaspunsOptiuni =
  | { fel: "optiuni"; comerciant: string; operatii: Array<"PURCHASE" | "AUTHORIZE"> | null }
  | { fel: "eroare"; eroare: EroareEgenius }
  | { fel: "necitibil"; mesaj: string };

export function citesteOptiunileEgenius(o: unknown): RaspunsOptiuni {
  const r = obiect(o);
  if (!r) return { fel: "necitibil", mesaj: "raspunsul nu e un obiect" };
  const eroare = eroareaEgenius(r);
  if (eroare) return { fel: "eroare", eroare };
  if (r.result !== "SUCCESS") return { fel: "necitibil", mesaj: `rezultatul nu e SUCCESS (${text(r.result, 30) || "lipsa"})` };
  let operatii: Array<"PURCHASE" | "AUTHORIZE"> | null = null;
  if (Array.isArray(r.supportedPaymentOperations)) {
    const spuse = r.supportedPaymentOperations.map((x) => text(obiect(x)?.supportedPaymentOperation, 20));
    const gasite = (["PURCHASE", "AUTHORIZE"] as const).filter((op) => spuse.includes(op));
    operatii = gasite.length > 0 ? gasite : null;
  }
  return { fel: "optiuni", comerciant: text(r.merchant, 60), operatii };
}

/* ─── De la comanda bancii la starea noastra ──────────────────────────────── */

/** Tranzactiile care NU pot lua bani de la cumparator. Un tip gol ori necunoscut se socoteste ca poate lua (prudent). */
const TIPURI_FARA_BANI = new Set([
  "AUTHENTICATION", "VERIFICATION", "REFUND", "REFUND_REQUEST", "CHARGEBACK", "DISBURSEMENT", "FUNDING",
  "VOID_AUTHORIZATION", "VOID_CAPTURE", "VOID_PAYMENT", "VOID_REFUND", "AUTHORIZATION_UPDATE",
]);
const poateLuaBani = (t: TranzactieEgenius): boolean => !TIPURI_FARA_BANI.has(t.tip);

/** Coduri care spun „inca nu stim”, orice ar scrie in `result`. */
const CODURI_NELAMURITE = new Set(["PENDING", "SUBMITTED", "UNKNOWN", "AUTHENTICATION_IN_PROGRESS", "DEFERRED_TRANSACTION_RECEIVED"]);

/**
 * Soarta tranzactiei e inca nestiuta? `result` e semnalul bancii: SUCCESS si FAILURE sunt hotarate, PENDING si
 * UNKNOWN nu (referinta: la UNKNOWN poarta „actualizeaza codul daca afla”). Orice alt cuvant, si un rezultat lipsa,
 * se socotesc nehotarate; la fel un cod de asteptare alaturi de un rezultat „hotarat”.
 *
 * ⚠ `TIMED_OUT` cu `result: FAILURE` e HOTARATA (cazuta): poarta spune ca n-a primit raspuns de la achizitor si nu
 * mai actualizeaza tranzactia. Banii, daca apar totusi, se vad in totaluri, iar randul inchis mai e intrebat.
 */
function nehotarata(t: TranzactieEgenius): boolean {
  if (t.rezultat !== "SUCCESS" && t.rezultat !== "FAILURE") return true;
  return CODURI_NELAMURITE.has(t.cod);
}

/**
 * Soarta unei tranzactii din lista bancii, pe ACEEASI regula ca restul cititului (`nehotarata`): reusita, cazuta, ori
 * inca nestiuta. O citeste cine vrea sa afle ce s-a ales de o rambursare al carei raspuns s-a pierdut.
 */
export function soartaTranzactieiEgenius(t: TranzactieEgenius): "reusita" | "cazuta" | "nehotarata" {
  if (nehotarata(t)) return "nehotarata";
  return t.rezultat === "SUCCESS" ? "reusita" : "cazuta";
}

/** `status` care spune ca platitorul e in mijlocul platii (autentificare pornita ori trecuta, plata prin browser pornita). */
const STATUS_IN_CURS = new Set(["AUTHENTICATION_INITIATED", "AUTHENTICATED", "AUTHENTICATION_NOT_NEEDED", "INITIATED"]);

/** Banca arata o anulare: `status` CANCELLED ori o tranzactie de anulare (VOID_...) reusita. */
const anulataLaBanca = (c: ComandaEgenius): boolean =>
  c.status === "CANCELLED" || c.tranzactii.some((t) => t.tip.startsWith("VOID_") && t.rezultat === "SUCCESS");

/**
 * Din plata se intorc bani CHIAR ACUM, fara sa stim inca daca s-au si intors: o rambursare ori o anulare inca
 * nehotarata, ori o cerere de rambursare deschisa (`REFUND_REQUESTED`: ceruta, neexecutata).
 */
function intoarcereInCurs(c: ComandaEgenius): boolean {
  if (c.status === "REFUND_REQUESTED") return true;
  if (c.tranzactii.some((t) => (t.tip === "REFUND" || t.tip === "REFUND_REQUEST" || t.tip.startsWith("VOID_")) && nehotarata(t))) return true;
  /* Fara `status`, o cerere de rambursare primita nu se poate sti daca mai e deschisa. */
  return c.status === "" && c.tranzactii.some((t) => t.tip === "REFUND_REQUEST" && t.rezultat !== "FAILURE");
}

/**
 * Lista tranzactiilor arata rambursari REUSITE mai mari decat `totalRefundedAmount`: totalul n-a prins inca o
 * rambursare facuta (referinta nu spune ca lista si totalurile se schimba deodata), ori suma uneia nu se poate citi.
 * Atunci nu stim cat s-a intors. O rambursare anulata apoi (`VOID_REFUND` reusit) se scade.
 */
function rambursariPesteTotal(c: ComandaEgenius, totalIntors: number): boolean {
  let suma = 0;
  for (const t of c.tranzactii) {
    const semn = t.tip === "REFUND" ? 1 : t.tip === "VOID_REFUND" ? -1 : 0;
    if (semn === 0 || t.rezultat !== "SUCCESS") continue;
    if (t.sumaBani === null) return true;
    suma += semn * t.sumaBani;
  }
  return suma > totalIntors;
}

/**
 * De unde vine citirea:
 *
 *   nu           pagina de plata e (poate) inca in mainile clientului: nimic nu se inchide
 *   intoarcere   clientul s-a intors in magazin: randul se inchide daca la banca NIMIC nu e in curs
 *   timp         i-a trecut timpul paginii: randul se inchide daca nicio tranzactie care poate lua bani nu e nehotarata
 */
export type InchidereEgenius = "nu" | "intoarcere" | "timp";

export type CitireEgenius = {
  stare: StarePlataEgenius;
  /** `totalCapturedAmount` si `totalAuthorizedAmount`, in bani, cum le arata banca ACUM. */
  incasatBani: number;
  autorizatBani: number;
  /**
   * Cat s-a intors din plata: 0 = nimic; `null` = s-au intors bani, se intorc chiar acum ori raspunsul se
   * contrazice, si NU stim cat. La bani, „nu stim” nu e niciodata „nimic intors”.
   */
  intorsBani: number | null;
  /** Raspunsul pomeneste o contestatie a platii; `contestatBani` = suma ei, daca banca a spus-o. */
  contestatie: boolean;
  contestatBani: number | null;
  /** De ce e respinsa ori neterminata, pe scurt (codul bancii); gol altfel. */
  motiv: string;
};

export type RezultatCitire =
  | { fel: "citita"; citire: CitireEgenius }
  /** Raspunsul nu ajunge pentru o hotarare: nu se schimba nimic, se intreaba din nou mai tarziu. */
  | { fel: "nelamurit"; mesaj: string };

/** Ultimul refuz spus de banca, pentru motivul randului: codul tranzactiei respinse, ori `status`. */
function ultimulRefuz(c: ComandaEgenius): string {
  for (let i = c.tranzactii.length - 1; i >= 0; i--) {
    const t = c.tranzactii[i];
    if (t.rezultat === "FAILURE") return t.cod || "FAILURE";
  }
  return c.status === "FAILED" || c.status === "AUTHENTICATION_UNSUCCESSFUL" ? c.status : "";
}

/** Motivul scris pe un rand a carui plata a fost anulata la banca inainte sa o vedem platita. */
export const MOTIV_ANULATA_LA_BANCA = "ANULATA_LA_BANCA";

/**
 * Starea si banii unei plati, dintr-o citire a comenzii de la banca.
 *
 * `sumaCerutaBani` = cat am cerut noi la pornirea platii. `inainte` = ce stia randul inaintea citirii: starea lui si
 * cat aratase banca luat (cel mai mare total vazut).
 *
 * ═══ REGULA, IN ORDINE ═══
 *
 * 1. Fara cele trei totaluri nu se hotaraste nimic (`nelamurit`).
 * 2. S-AU LUAT BANI (`totalCapturedAmount` > 0): `platita`. Cat s-a intors: `totalRefundedAmount`, afara de cazurile
 *    in care nu stim cat (`null`): o rambursare ori o anulare in curs, un total luat mai MIC decat cel vazut inainte
 *    (o incasare a fost anulata), o lista de tranzactii necitibila, ori rambursari reusite in lista pe care totalul
 *    nu le cuprinde (inca).
 * 3. NU MAI E NIMIC LUAT, dar randul era `platita`: banii au plecat inapoi. Daca banca arata anularea (`CANCELLED`, o
 *    tranzactie VOID reusita), s-au intors TOTI cei luati; altfel nu stim cat.
 * 4. Bani intorsi fara bani luati, pe un rand care n-a fost platit: se contrazice (`nelamurit`).
 * 5. NU S-AU LUAT, DAR SUNT BLOCATI (`totalAuthorizedAmount` > 0): `preautorizata`.
 * 6. NICIUN BAN:
 *    a. o tranzactie care poate lua bani e nehotarata: `in_curs`, oricat ar fi trecut (banii pot aparea);
 *    b. o tranzactie care poate lua bani e REUSITA, fara nicio anulare: se contrazice cu totalurile (`nelamurit`);
 *    c. banca arata o anulare: `respinsa`;
 *    d. randul era `preautorizata` si banca nu arata nicio anulare: `nelamurit`;
 *    e. altceva e in curs (3-D Secure): `in_curs`, afara de cazul in care a trecut timpul paginii (atunci se inchide);
 *    f. nimic in curs: `trimisa` cat pagina e a clientului; altfel `respinsa` (banca a refuzat ceva) ori `expirata`.
 */
export function citireaComenziiEgenius(
  c: ComandaEgenius,
  p: {
    sumaCerutaBani: number;
    inchide: InchidereEgenius;
    inainte: { stare: StarePlataEgenius; incasatBani: number | null };
  },
): RezultatCitire {
  const inc = c.incasatBani;
  const aut = c.autorizatBani;
  const ram = c.rambursatBani;
  if (inc === null || aut === null || ram === null) return { fel: "nelamurit", mesaj: "totalurile comenzii lipsesc ori nu se pot citi" };
  const citita = (stare: StarePlataEgenius, intorsBani: number | null, motiv = ""): RezultatCitire => ({
    fel: "citita",
    citire: { stare, incasatBani: inc, autorizatBani: aut, intorsBani, contestatie: c.areContestatie, contestatBani: c.contestatBani, motiv },
  });
  const eraPlatita = p.inainte.stare === "platita";
  const luatInainte = eraPlatita && p.inainte.incasatBani !== null && p.inainte.incasatBani > 0 ? p.inainte.incasatBani : 0;

  if (inc > 0) {
    if (intoarcereInCurs(c) || inc < luatInainte || c.tranzactiiNecitite || rambursariPesteTotal(c, ram)) return citita("platita", null);
    return citita("platita", ram);
  }
  if (eraPlatita) {
    return citita("platita", anulataLaBanca(c) && ram === 0 ? (luatInainte > 0 ? luatInainte : p.sumaCerutaBani) : null);
  }
  if (ram > 0) return { fel: "nelamurit", mesaj: "banca arata bani intorsi fara bani luati" };
  if (aut > 0) return citita("preautorizata", 0);

  if (c.tranzactiiNecitite) return { fel: "nelamurit", mesaj: "lista tranzactiilor lipseste ori nu se poate citi" };
  const iauBani = c.tranzactii.filter(poateLuaBani);
  if (iauBani.some(nehotarata)) return citita("in_curs", 0);
  const anulata = anulataLaBanca(c);
  if (!anulata && iauBani.some((t) => t.rezultat === "SUCCESS")) {
    return { fel: "nelamurit", mesaj: "o tranzactie reusita la banca, fara niciun ban in totaluri" };
  }
  if (anulata) return citita("respinsa", 0, MOTIV_ANULATA_LA_BANCA);
  if (p.inainte.stare === "preautorizata") return { fel: "nelamurit", mesaj: "pre-autorizarea nu mai apare la banca, fara o anulare" };

  const cevaInCurs = STATUS_IN_CURS.has(c.status) || c.tranzactii.some(nehotarata);
  if (cevaInCurs && p.inchide !== "timp") return citita("in_curs", 0);
  const refuz = ultimulRefuz(c);
  if (!cevaInCurs && p.inchide === "nu") return citita("trimisa", 0, refuz);
  return refuz ? citita("respinsa", 0, refuz) : citita("expirata", 0);
}

/**
 * Starea unui rand despre care banca spune ca nu il cunoaste (clientul n-a incercat nicio plata): nimic platit,
 * nimic in curs. Cat pagina e a clientului ramane `trimisa`; altfel se inchide `expirata`.
 *
 * ⚠ Numai pentru un rand care n-a avut niciodata bani. „Negasita” pentru o plata pe care banca o aratase platita
 * ori pre-autorizata se contrazice: acolo nu se schimba nimic (`server.ts`).
 */
export function stareaNegasiteiEgenius(inchide: InchidereEgenius): StarePlataEgenius {
  return inchide === "nu" ? "trimisa" : "expirata";
}

/* ─── Regula despre bani ──────────────────────────────────────────────────── */

/** Lei -> bani, cu rotunjire (o comanda de 24,13 lei = 2413). */
export function inBani(lei: unknown): number {
  const n = Number(lei);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/**
 * Din plata s-au intors TOTI banii luati, din cate stim. `null` (nu stim cat) nu e „toti”.
 *
 * `incasatBani` = cat arata banca luat ACUM. Dupa o anulare e 0, iar suma intoarsa e toata plata: de aceea se
 * compara cu ce e luat acum, nu cu suma ceruta.
 */
export function toataIntoarsaEgenius(p: { incasatBani: number; intorsBani: number | null }): boolean {
  return p.intorsBani !== null && p.intorsBani > 0 && p.intorsBani >= p.incasatBani;
}

/**
 * Ce se tine minte dupa o citire noua, peste ce stiam: o suma intoarsa STIUTA nu scade niciodata, iar „nu stim cat”
 * nu sterge o suma deja stiuta.
 *
 * ⚠ UN ZERO LIMPEDE VINDECA „NU STIM CAT”. Citirea da zero numai cand banca arata bani luati, nicio intoarcere in
 * curs, lista tranzactiilor citibila si nicio rambursare reusita pe care totalul sa nu o cuprinda. Dupa o rambursare
 * inceputa si CAZUTA (ori dupa un raspuns stricat o singura data), asta e adevarul bancii: fara vindecare, plata ar
 * ramane pe veci „cu bani intorsi, nu stim cati”, nelegabila de comanda si nerambursabila din panou.
 *
 * Intoarce valoarea de scris ori `"neschimbat"`.
 */
export function intorsDupaCitire(vechi: number | null, citit: number | null): number | null | "neschimbat" {
  if (citit === 0) return vechi === null ? 0 : "neschimbat";
  if (citit === null) return vechi === 0 ? null : "neschimbat";
  if (vechi !== null && citit <= vechi) return "neschimbat";
  return citit;
}

/** Comanda Edinio, asa cum o vede regula. `null` = stearsa. */
export type ComandaPentruBani = {
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  total: number | string | null;
  egenius_order_id: string | null;
} | null;

export type MotivSemnal =
  | "plata_dubla" | "platita_altfel" | "comanda_anulata" | "comanda_stearsa" | "alta_metoda" | "suma_diferita"
  | "suma_banca_diferita" | "incasare_partiala";

export type DecizieBani =
  /** Banii au intrat, pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta (intrebare repetata). Nimic. */
  | { fel: "deja_platita" }
  /** Pre-autorizata pe o comanda in regula: banii sunt blocati; comerciantul ii incaseaza din portalul bancii. */
  | { fel: "asteapta_incasarea" }
  /** Ceva nu se potriveste: comanda NU se atinge, comerciantul afla. */
  | { fel: "semnaleaza"; motiv: MotivSemnal }
  /** Din plata s-au intors bani (ori nu stim cati), ori e contestata: NU mai marcheaza singura comanda. */
  | { fel: "bani_intorsi" }
  | { fel: "nimic" };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platita = (ps: string | null) => ps === "paid" || ps === "refunded";

/**
 * Ce facem cu banii, dupa ce banca spune ca plata a intrat (`platita`) ori ca e pre-autorizata. Pentru celelalte
 * stari: nimic.
 *
 * ═══ HOTARARILE, SI DE CE (aceleasi ca la PayU, Viva si ING WebPay) ═══
 *
 * 1. ⚠ SUMA SE VERIFICA DE TREI ORI. Intai ce spune banca despre comanda ei (`currency`, `amount`) fata de ce am
 *    cerut. Apoi cat a CONFIRMAT banca (cat a luat, ori cat a blocat) fata de ce am cerut: bani luati peste suma,
 *    ori o autorizare aprobata pentru alta suma, nu inchid comanda. Apoi ce am cerut fata de totalul comenzii ACUM:
 *    o comanda editata dupa pornirea platii are alt total.
 *    ⚠ `amount` ZERO e ingaduit: referinta spune ca in raspuns e zero „daca banii platitorului nu sunt transferati”
 *    (de pilda dupa o anulare). Banii se judeca oricum din totaluri.
 * 2. ⚠ PLATA DUBLA. Comanda deja platita printr-o ALTA plata eGenius (doua file, o pagina lasata deschisa):
 *    comerciantul afla, cu plata de intors (o poate intoarce din caseta platii). Nimic nu se intoarce singur.
 *    ⚠⚠ „DUBLA” NUMAI CAND SE STIE: comanda poarta id-ul ALTEI plati eGenius (`egenius_order_id`). O comanda marcata
 *    platita fara nicio plata eGenius legata (de mana, ori prin alta metoda) poate fi marcata tocmai PENTRU plata
 *    asta. De aceea e alt motiv (`platita_altfel`), cu alta veste.
 * 3. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA: ar porni facturarea automata si ar aparea ca vanzare.
 * 4. Comanda cu ALTA metoda de plata intre timp: nu se marcheaza; se spune.
 * 5. ⚠⚠ BANII INTORSI NU MAI INCASEAZA O COMANDA. Regula se reia la fiecare intrebare (ca sa repare o marcare
 *    picata). Fara garda asta, o plata NELEGATA de comanda (comanda anulata, alt total), intoarsa de comerciant, ar
 *    marca mai tarziu comanda PLATITA, de cum comanda redevine potrivita (reactivata, total readus). Orice ban intors
 *    opreste marcarea AUTOMATA; „nu stim cat s-a intors” (`null`) si o contestatie o opresc la fel. Intoarsa TOATA,
 *    plata nu mai are nici ce cere: plata dubla, comanda anulata ori stearsa nu se mai semnaleaza.
 * 6. ⚠ INCASAREA PARTIALA NU INCHIDE COMANDA. Banca a luat mai putin decat suma (o pre-autorizare incasata in
 *    parte din portal): comanda nu se marcheaza singura; comerciantul afla si hotaraste.
 * 7. PRE-AUTORIZAREA NU E PLATA. Banii sunt doar blocati. Edinio nu ii incaseaza si nu ii elibereaza. Comerciantul
 *    afla ce are de facut; cand ii incaseaza din portal, intrebarea urmatoare gaseste banii luati si regula se reia.
 */
export function hotarasteBaniiEgenius(p: {
  stare: StarePlataEgenius;
  /** Id-ul comenzii de la banca = id-ul platii noastre. */
  idPlata: string;
  /** Ce spune banca despre comanda ei: suma si moneda. */
  sumaBancaBani: number | null;
  monedaBanca: string;
  /** Ce am cerut noi la pornirea platii, in bani. */
  sumaCerutaBani: number;
  /** Cat a confirmat banca ACUM: cat e LUAT (la `platita`), ori cat e BLOCAT (la `preautorizata`). */
  confirmatBani: number;
  /** Cat s-a intors din plata: 0 = nimic; `null` = nu stim cat. */
  intorsBani: number | null;
  /** Plata e contestata la banca. */
  contestata: boolean;
  comanda: ComandaPentruBani;
}): DecizieBani {
  if (p.stare !== "platita" && p.stare !== "preautorizata") return { fel: "nimic" };
  const intrata = p.stare === "platita";

  const altaSumaLaBanca = p.sumaBancaBani === null
    || (p.sumaBancaBani !== 0 && p.sumaBancaBani !== p.sumaCerutaBani)
    || (p.monedaBanca || "").trim() !== MONEDA_EGENIUS
    || (intrata ? p.confirmatBani > p.sumaCerutaBani : p.confirmatBani !== p.sumaCerutaBani);
  if (altaSumaLaBanca) return { fel: "semnaleaza", motiv: "suma_banca_diferita" };

  /* Numai o plata INTRATA poate avea bani intorsi (pre-autorizarea se elibereaza, nu se ramburseaza). */
  const toata = intrata && toataIntoarsaEgenius({ incasatBani: p.confirmatBani, intorsBani: p.intorsBani });

  const c = p.comanda;
  if (!c) return toata ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "comanda_stearsa" };

  if (platita(c.payment_status)) {
    if (c.egenius_order_id && c.egenius_order_id === p.idPlata) return intrata ? { fel: "deja_platita" } : { fel: "nimic" };
    if (toata) return { fel: "bani_intorsi" };
    /* „Dubla” numai cand comanda poarta id-ul altei plati eGenius; altfel nu stim pentru ce plata a fost marcata (regula 2). */
    return { fel: "semnaleaza", motiv: c.egenius_order_id ? "plata_dubla" : "platita_altfel" };
  }
  if (toata) return { fel: "bani_intorsi" };
  if (anulata(c.status)) return { fel: "semnaleaza", motiv: "comanda_anulata" };
  if (c.payment_method !== "egenius") return { fel: "semnaleaza", motiv: "alta_metoda" };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "suma_diferita" };

  if (!intrata) return { fel: "asteapta_incasarea" };
  /* `!== 0`, nu `> 0`: `null` (nu stim cat) si o valoare necitibila (NaN) opresc si ele marcarea. */
  if (p.intorsBani !== 0 || p.contestata) return { fel: "bani_intorsi" };
  if (p.confirmatBani !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "incasare_partiala" };
  return { fel: "marcheaza_platita" };
}

/** Dupa cate intrebari la rand fara raspuns nu mai intrebam banca in aceeasi rulare a cronului. */
export const TACERI_LA_RAND_EGENIUS = 3;

/**
 * Socoteala tacerilor bancii dintr-o rulare a cronului.
 *
 * Fiecare intrebare fara raspuns asteapta pana la limita de timp a cererii; dupa `TACERI_LA_RAND_EGENIUS` la rand,
 * restul platilor raman pentru rularea urmatoare. Un raspuns (orice ar spune) rupe sirul.
 *
 * ⚠ UNA SINGURA, nu cate una pe mediu ca la ING: conturile de test si cele reale sunt pe ACEEASI gazda a bancii.
 */
export function socotealaTacerilorEgenius(prag: number = TACERI_LA_RAND_EGENIUS) {
  let laRand = 0;
  return {
    /** Banca n-a raspuns la o intrebare. */
    tace(): void { laRand++; },
    /** Banca a raspuns: sirul de taceri se rupe. */
    raspunde(): void { laRand = 0; },
    /** Platile nu se mai intreaba in rularea asta. */
    oprit(): boolean { return laRand >= prag; },
  };
}

/** Pentru panou: fiecare stare, in cuvintele comerciantului. */
export const ETICHETA_STARE_EGENIUS: Record<StarePlataEgenius, string> = {
  creata: "Se pornește la bancă",
  trimisa: "Clientul are pagina de plată",
  in_curs: "În curs la bancă",
  preautorizata: "Pre-autorizată, de încasat",
  platita: "Plătită",
  respinsa: "Respinsă",
  expirata: "Neterminată",
  eroare: "Nepornită",
};

/**
 * Eticheta unei plati inchise fara bani pentru ca banca arata o ANULARE (`MOTIV_ANULATA_LA_BANCA`: comanda
 * CANCELLED ori o tranzactie VOID reusita), de pilda o pre-autorizare eliberata din Merchant Administration.
 *
 * ⚠ NU E UN REFUZ: „Respinsă” ar spune ca banca n-a primit plata, cand de fapt a primit-o si apoi a anulat-o (gasit in
 * proba din Chrome, 07.12.2026: o pre-autorizare eliberata din consola aparea „Respinsă”).
 */
export const ETICHETA_ANULATA_LA_BANCA_EGENIUS = "Anulată la bancă";

/** `status`-ul comenzii de la banca, in cuvintele comerciantului (alaturi de cuvantul din portal). */
export function statusEgeniusInCuvinte(status: string | null | undefined): string {
  switch (status) {
    case "AUTHENTICATION_INITIATED": return "autentificare 3-D Secure pornită (AUTHENTICATION_INITIATED)";
    case "AUTHENTICATED": return "client autentificat, plata încă nefăcută (AUTHENTICATED)";
    case "AUTHENTICATION_NOT_NEEDED": return "fără autentificare, plata încă nefăcută (AUTHENTICATION_NOT_NEEDED)";
    case "AUTHENTICATION_UNSUCCESSFUL": return "autentificare 3-D Secure nereușită (AUTHENTICATION_UNSUCCESSFUL)";
    case "INITIATED": return "plată pornită, nefinalizată (INITIATED)";
    case "AUTHORIZED": return "pre-autorizată, bani blocați (AUTHORIZED)";
    case "CAPTURED": return "bani încasați (CAPTURED)";
    case "PARTIALLY_CAPTURED": return "bani încasați în parte (PARTIALLY_CAPTURED)";
    case "REFUNDED": return "rambursată (REFUNDED)";
    case "PARTIALLY_REFUNDED": return "rambursată în parte (PARTIALLY_REFUNDED)";
    case "EXCESSIVELY_REFUNDED": return "rambursată peste suma încasată (EXCESSIVELY_REFUNDED)";
    case "REFUND_REQUESTED": return "rambursare cerută, neexecutată încă (REFUND_REQUESTED)";
    case "CANCELLED": return "anulată la bancă (CANCELLED)";
    case "FAILED": return "plată nereușită (FAILED)";
    case "CHARGEBACK_PROCESSED": return "contestație procesată (CHARGEBACK_PROCESSED)";
    case "DISPUTED": return "plată contestată (DISPUTED)";
    case "VERIFIED": return "card verificat, fără plată (VERIFIED)";
    case "DISBURSED": return "DISBURSED";
    case "FUNDING": return "FUNDING";
    default: return status ? `stare necunoscută (${String(status).slice(0, 40)})` : "stare nespusă de bancă";
  }
}

/**
 * De ce a fost respinsa o incercare, in cuvintele comerciantului: codul bancii (`response.gatewayCode`) ori motivul
 * pus de noi. Codul ramane in paranteza, ca omul sa il poata cauta in portal.
 */
export function refuzEgeniusInCuvinte(cod: string | null | undefined): string {
  switch (cod) {
    case MOTIV_ANULATA_LA_BANCA: return "plata a fost anulată la bancă";
    case "DECLINED": return "refuzată de banca clientului (DECLINED)";
    case "DECLINED_AVS": return "refuzată la verificarea adresei (DECLINED_AVS)";
    case "DECLINED_CSC": case "INVALID_CSC": return `cod de securitate greșit (${cod})`;
    case "DECLINED_AVS_CSC": return "refuzată la verificarea adresei și a codului de securitate (DECLINED_AVS_CSC)";
    case "DECLINED_DO_NOT_CONTACT": return "refuzată de banca clientului, fără reîncercare (DECLINED_DO_NOT_CONTACT)";
    case "DECLINED_INVALID_PIN": case "DECLINED_PIN_REQUIRED": return `refuzată la verificarea PIN-ului (${cod})`;
    case "DECLINED_PAYMENT_PLAN": return "planul de rate a fost refuzat (DECLINED_PAYMENT_PLAN)";
    case "EXPIRED_CARD": return "card expirat (EXPIRED_CARD)";
    case "INSUFFICIENT_FUNDS": return "fonduri insuficiente (INSUFFICIENT_FUNDS)";
    case "REFERRED": return "banca clientului cere o aprobare suplimentară (REFERRED)";
    case "BLOCKED": return "blocată de regulile de risc ale porții (BLOCKED)";
    case "AUTHENTICATION_FAILED": case "AUTHENTICATION_UNSUCCESSFUL": return `autentificare 3-D Secure nereușită (${cod})`;
    case "NOT_ENROLLED_3D_SECURE": return "cardul nu e înrolat la 3-D Secure (NOT_ENROLLED_3D_SECURE)";
    case "ABORTED": case "CANCELLED": return `clientul a renunțat (${cod})`;
    case "TIMED_OUT": return "banca procesatoare nu a răspuns la timp (TIMED_OUT)";
    case "ACQUIRER_SYSTEM_ERROR": case "SYSTEM_ERROR": case "UNSPECIFIED_FAILURE": return `eroare la bancă (${cod})`;
    case "EXCEEDED_RETRY_LIMIT": return "prea multe încercări (EXCEEDED_RETRY_LIMIT)";
    case "NOT_SUPPORTED": return "tranzacție nesusținută de bancă (NOT_SUPPORTED)";
    case "FAILED": case "FAILURE": return "plată nereușită";
    default: return cod ? `respinsă (${String(cod).slice(0, 40)})` : "";
  }
}
