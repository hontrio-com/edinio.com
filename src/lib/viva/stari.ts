/**
 * Starile platilor Viva si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 *
 * ═══ CE S-A MASURAT PE CONTUL DEMO AL PROPRIETARULUI (05.12.2026) ═══
 *
 * Comanda de plata (orderCode, 16 cifre) are `stateId`:
 *   0  deschisa: clientul poate plati (si dupa un card refuzat: reincearca pe aceeasi pagina)
 *   1  expirata (a trecut `paymentTimeout`)
 *   2  anulata (de noi, `DELETE /api/orders/{cod}`; masurat: 0 -> 2)
 *   3  platita (masurat dupa plata cu cardul de test; RAMANE 3 si dupa anularea integrala a platii)
 *
 * Tranzactiile comenzii (`GET /checkout/v2/transactions?orderCode=`), fiecare cu `statusId`:
 *   F  reusita            A  in curs (metode asincrone)      E  esuata (masurat: card refuzat, `eventId` 10006)
 *   R  rambursata (partial sau total)   X  anulata de comerciant (masurat: plata, dupa anularea ei integrala)
 *   C  capturata (pre-autorizare; nu folosim)   M, MA, MI, MS  contestatie in curs   ML  contestatie pierduta   MW  castigata
 * ⚠ O rambursare/anulare e o tranzactie NOUA, cu suma NEGATIVA si `statusId` F (masurat: -76,95, tip 7 „CardVoid”,
 * `ParentId` = plata). Sumele vin in LEI cu zecimale (76.95), nu in bani.
 *
 * ⚠ Codul comenzii (`orderCode`) are 16 cifre; unele depasesc `Number.MAX_SAFE_INTEGER`. Se pune intre ghilimele
 * INAINTE de `JSON.parse` (`jsonVivaSigur`) si se tine peste tot ca TEXT, cum cere si documentatia lor.
 */

export const STARI_PLATA_VIVA = ["creata", "trimisa", "in_curs", "platita", "anulata", "eroare"] as const;
export type StarePlataViva = (typeof STARI_PLATA_VIVA)[number];

/** Starile in care Viva mai poate hotari ceva. Pe ele lucreaza cronul. */
export const STARI_DESCHISE_VIVA: readonly StarePlataViva[] = ["creata", "trimisa", "in_curs"];

export function esteStareViva(v: unknown): v is StarePlataViva {
  return typeof v === "string" && (STARI_PLATA_VIVA as readonly string[]).includes(v);
}

const RANG: Record<StarePlataViva, number> = { eroare: 0, creata: 0, trimisa: 1, in_curs: 2, anulata: 3, platita: 4 };

/**
 * Starea dupa o veste noua: `platita` e finala si bate orice (banii chiar au intrat; o veste intarziata nu-i
 * sterge), `anulata` nu se redeschide, altfel starea doar inainteaza.
 */
export function treceLaViva(curenta: StarePlataViva, noua: StarePlataViva): StarePlataViva {
  if (curenta === "platita" || noua === "platita") return "platita";
  if (curenta === "anulata") return "anulata";
  return RANG[noua] >= RANG[curenta] ? noua : curenta;
}

/* ─── Ce trimite Viva, citit camp cu camp ─────────────────────────────────── */

/**
 * `JSON.parse` care nu pierde cifrele codului comenzii: valorile numerice lungi ale cheilor `orderCode` /
 * `OrderCode` se pun intre ghilimele inainte. `null` daca textul nu e JSON.
 */
export function jsonVivaSigur(text: string): unknown {
  const t = (text ?? "").trim();
  if (!t) return null;
  try {
    return JSON.parse(t.replace(/("(?:orderCode|OrderCode)"\s*:\s*)(-?\d{10,})/g, '$1"$2"'));
  } catch {
    return null;
  }
}

/** Codul comenzii ca text de cifre, sau `""`. Primeste si numar (sigur doar sub 2^53), si text. */
export function codComandaViva(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : "";
  return /^\d{6,20}$/.test(s) ? s : "";
}

/** O suma Viva (lei cu zecimale, cu semn) in bani. `null` daca nu e numar. */
export function baniDinViva(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  const b = Math.round(n * 100);
  return Number.isSafeInteger(b) ? b : null;
}

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

export type TranzactieViva = {
  transactionId: string;
  /** F, A, E, R, X, C, M, MA, MI, ML, MW, MS (cu majuscule). */
  statusId: string;
  /** Cu semn, in bani: rambursarile si anularile sunt NEGATIVE. `null` = necitibila. */
  sumaBani: number | null;
  /** Codul numeric al monedei („946”). */
  codMoneda: string;
  /** 5 plata card, 7 anulare card, 4 rambursare card... `null` = lipsa. */
  tip: number | null;
  /** `eventId` (motivul unui refuz), cand vine. */
  eventId: number | null;
};

export type ComandaViva = {
  orderCode: string;
  /** 0 deschisa, 1 expirata, 2 anulata, 3 platita; `null` = lipsa (nu se ghiceste). */
  stateId: number | null;
  tranzactii: TranzactieViva[];
};

function citesteTranzactia(o: unknown): TranzactieViva | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const transactionId = text(r.transactionId ?? r.TransactionId, 60).toLowerCase();
  const statusId = text(r.statusId ?? r.StatusId, 4).toUpperCase();
  if (!transactionId || !statusId) return null;
  const tip = Number(r.transactionTypeId ?? r.TransactionTypeId);
  const ev = Number(r.eventId ?? r.EventId);
  return {
    transactionId,
    statusId,
    sumaBani: baniDinViva(r.amount ?? r.Amount),
    codMoneda: text(r.currencyCode ?? r.CurrencyCode, 6),
    tip: Number.isInteger(tip) ? tip : null,
    eventId: Number.isInteger(ev) && ev !== 0 ? ev : null,
  };
}

/** Raspunsul `GET /checkout/v2/transactions?orderCode=` (`{orderCode, stateId, transactions}`). `null` = alta forma. */
export function citesteComandaViva(json: unknown): ComandaViva | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const r = json as Record<string, unknown>;
  const orderCode = codComandaViva(r.orderCode);
  const lista = r.transactions;
  if (!orderCode || !Array.isArray(lista)) return null;
  const st = Number(r.stateId);
  const tranzactii: TranzactieViva[] = [];
  for (const x of lista) {
    const t = citesteTranzactia(x);
    if (t) tranzactii.push(t);
  }
  return { orderCode, stateId: Number.isInteger(st) ? st : null, tranzactii };
}

/** Starile unei plati care A INCASAT bani (chiar daca apoi s-au intors ori sunt contestati). */
const INCASATA = new Set(["F", "R", "X", "C", "M", "MA", "MI", "ML", "MW", "MS"]);

/**
 * Plata (tranzactia pozitiva) care a incasat comanda: suma, moneda, id. `null` = nimic incasat inca.
 * ⚠ Dupa anularea ei integrala, plata ramane cu `X`: banii AU intrat, apoi s-au intors (rambursarea se vede separat).
 */
export function incasareaViva(c: ComandaViva): { transactionId: string; sumaBani: number | null; codMoneda: string; statusId: string; numar: number } | null {
  const incasari = c.tranzactii.filter((t) => (t.sumaBani === null || t.sumaBani > 0) && INCASATA.has(t.statusId));
  if (incasari.length === 0) return null;
  const p = incasari[0];
  return { transactionId: p.transactionId, sumaBani: p.sumaBani, codMoneda: p.codMoneda, statusId: p.statusId, numar: incasari.length };
}

/** Cat s-a intors (anulari si rambursari REUSITE, tranzactii negative cu F), in bani, ca numar pozitiv. */
export function sumaIntoarsaViva(c: ComandaViva): number {
  let s = 0;
  for (const t of c.tranzactii) {
    if (t.statusId === "F" && t.sumaBani !== null && t.sumaBani < 0) s += -t.sumaBani;
  }
  return s;
}

/** Contestatia pe plata: `deschisa` (M, MA, MI, MS) ori `pierduta` (ML); `null` = niciuna (ori castigata, MW). */
export function contestatiaViva(c: ComandaViva): "deschisa" | "pierduta" | null {
  const p = incasareaViva(c);
  if (!p) return null;
  if (p.statusId === "ML") return "pierduta";
  if (p.statusId === "M" || p.statusId === "MA" || p.statusId === "MI" || p.statusId === "MS") return "deschisa";
  return null;
}

/**
 * Starea noastra pentru ce spune Viva despre o comanda de plata; `null` = o forma pe care n-o stim (nu se ghiceste).
 *
 * ⚠ O tranzactie incasata bate starea comenzii: daca exista, plata e `platita`, oricum ar arata `stateId` in clipa
 * citirii (masurat: comanda ramane 3 si dupa anulare; nu ne bazam ca s-a actualizat deodata cu tranzactia).
 */
export function stareaDinComandaViva(c: ComandaViva): StarePlataViva | null {
  if (incasareaViva(c)) return "platita";
  switch (c.stateId) {
    case 3: return "platita";
    case 1:
    case 2: return "anulata";
    case 0: return c.tranzactii.some((t) => t.statusId === "A") ? "in_curs" : "trimisa";
    default: return null;
  }
}

/** Ce s-a refuzat ultima data (cardul), pentru mesajul cumparatorului si istoric. */
export function ultimulRefuzViva(c: ComandaViva): number | null {
  for (let i = c.tranzactii.length - 1; i >= 0; i--) {
    const t = c.tranzactii[i];
    if (t.statusId === "E" && t.eventId) return t.eventId;
  }
  return null;
}

/* ─── Notificarile (webhook) ──────────────────────────────────────────────── */

export type NotificareViva = {
  eventTypeId: number;
  /** Codul comenzii (text), cand vine. */
  orderCode: string;
  transactionId: string;
  merchantId: string;
};

/**
 * Corpul unei notificari. ⚠ NU E O DOVADA: Viva nu semneaza notificarile. Din ea se iau doar codul comenzii si
 * tranzactia, ca sa stim CE sa intrebam; starea si suma se citesc apoi din API, cu cheile magazinului (exact cum
 * cere si documentatia lor: „you SHOULD always retrieve its details from Viva”).
 */
export function citesteNotificareaViva(corp: string): NotificareViva | { eroare: string } {
  const o = jsonVivaSigur(corp);
  if (!o || typeof o !== "object" || Array.isArray(o)) return { eroare: "Notificarea nu e un obiect JSON." };
  const r = o as Record<string, unknown>;
  const ev = Number(r.EventTypeId ?? r.eventTypeId);
  const d = (r.EventData ?? r.eventData) as Record<string, unknown> | undefined;
  if (!Number.isInteger(ev)) return { eroare: "Notificarea nu are EventTypeId." };
  if (!d || typeof d !== "object" || Array.isArray(d)) return { eroare: "Notificarea nu are EventData." };
  const orderCode = codComandaViva(d.OrderCode ?? d.orderCode);
  const transactionId = text(d.TransactionId ?? d.transactionId, 60).toLowerCase();
  if (!orderCode && !transactionId) return { eroare: "Notificarea nu are nici OrderCode, nici TransactionId." };
  return { eventTypeId: ev, orderCode, transactionId, merchantId: text(d.MerchantId ?? d.merchantId, 60).toLowerCase() };
}

/** Evenimentele pe care le asculta Edinio (le porneste comerciantul in contul lui). */
export const EVENIMENTE_VIVA = [
  { id: 1796, nume: "Transaction Payment Created", rost: "plata reușită" },
  { id: 1798, nume: "Transaction Failed", rost: "plata refuzată" },
  { id: 1797, nume: "Transaction Reversal Created", rost: "rambursare sau anulare" },
] as const;

/* ─── Mesajul cumparatorului dupa un refuz (fara diacritice: il citeste in vitrina) ─── */

const MOTIV_REFUZ: Record<number, string> = {
  10051: "Cardul nu are fonduri suficiente. Poti incerca alt card.",
  10054: "Cardul este expirat. Poti incerca alt card.",
  10014: "Numarul cardului nu este valid. Verifica datele si incearca din nou.",
  10041: "Cardul a fost raportat pierdut. Foloseste alt card.",
  10043: "Cardul a fost raportat furat. Foloseste alt card.",
  10057: "Cardul nu poate fi folosit pentru acest tip de plata. Incearca alt card.",
  10061: "Ai depasit limita cardului. Incearca alt card.",
  10062: "Banca a restrictionat cardul. Incearca alt card.",
  10065: "Banca cere confirmarea platii (3-D Secure). Incearca din nou.",
  10210: "Codul CVV nu este corect. Verifica datele si incearca din nou.",
  2061: "Confirmarea platii la banca (3-D Secure) nu a fost incheiata. Poti incerca din nou.",
  2062: "Confirmarea platii la banca (3-D Secure) a esuat. Poti incerca din nou.",
};

export const MESAJ_PLATA_NEFINALIZATA = "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";

export function mesajRefuzViva(eventId: number | null | undefined): string {
  return (eventId && MOTIV_REFUZ[eventId]) || "Banca a refuzat plata. Poti incerca din nou sau alege alta metoda de plata.";
}

/* ─── Regula despre bani ──────────────────────────────────────────────────── */

/** Lei -> bani, cu rotunjire (o comanda de 24,13 lei = 2413). */
export function inBani(lei: unknown): number {
  const n = Number(lei);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** Comanda Edinio, asa cum o vede regula. `null` = stearsa. */
export type ComandaPentruBani = {
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  total: number | string | null;
  viva_order_code: string | null;
} | null;

export type MotivSemnal =
  | "plata_dubla" | "comanda_anulata" | "comanda_stearsa" | "alta_metoda" | "suma_diferita" | "suma_viva_diferita";

export type DecizieBani =
  /** Plata incasata pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta (veste repetata). Nimic. */
  | { fel: "deja_platita" }
  /** Ceva nu se potriveste: comanda NU se atinge, comerciantul afla. */
  | { fel: "semnaleaza"; motiv: MotivSemnal }
  /**
   * Plata a incasat, dar din ea s-au intors bani (anulare, rambursare, contestatie pierduta) ori e contestata: NU mai
   * marcheaza singura comanda. Ce s-a intors spune paza banilor intorsi (`verificaRambursarileViva`), o data.
   */
  | { fel: "bani_intorsi" }
  | { fel: "nimic" };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platita = (ps: string | null) => ps === "paid" || ps === "refunded";

/**
 * Ce facem cu banii dupa ce Viva arata plata incasata. Pentru celelalte stari: nimic.
 *
 * ═══ HOTARARILE (aceleasi ca la PayU, fara captura: plata Viva se incaseaza deodata) ═══
 *
 * 1. ⚠ SUMA SE VERIFICA DE DOUA ORI: ce a incasat Viva fata de ce am cerut (in RON), apoi ce am cerut fata de
 *    totalul comenzii ACUM (o comanda editata dupa pornirea platii nu se inchide cu suma veche).
 * 2. ⚠ PLATA DUBLA: comanda deja platita printr-o ALTA plata Viva. Comerciantul afla, cu codul platii de
 *    rambursat; banii nu se intorc singuri (omul hotaraste).
 * 3. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA: ar porni facturarea si ar aparea ca vanzare.
 * 4. Comanda cu ALTA metoda de plata intre timp: nu se marcheaza; se spune.
 * 5. ⚠⚠ BANII INTORSI NU MAI INCASEAZA O COMANDA (05.12.2026). La Viva plata ramane „incasata” si dupa ce banii s-au
 *    intors (tranzactia trece pe X ori R, rambursarea e o tranzactie separata), iar regula se reia la fiecare citire,
 *    ca sa repare o marcare picata. Fara garda asta, o plata NELEGATA de comanda (comanda anulata, alt total, alta
 *    metoda), rambursata de comerciant, marca mai tarziu comanda PLATITA, de cum comanda redevenea potrivita
 *    (reactivata, total readus): o vanzare aratata ca incasata, cu banii deja la client. Orice ban intors si orice
 *    contestatie (deschisa ori pierduta) opresc marcarea AUTOMATA; omul poate marca de mana, din caseta „Plată”.
 *    Intoarsa TOATA, plata nu mai are nici ce cere: plata dubla, comanda anulata ori stearsa nu se mai semnaleaza
 *    („rambursează plata” despre bani deja intorsi). Intoarsa in parte, se semnaleaza ca inainte: mai e de rambursat.
 */
export function hotarasteBaniiViva(p: {
  stare: StarePlataViva;
  orderCode: string;
  /** Ce spune Viva ca a incasat. */
  sumaVivaBani: number | null;
  codMonedaViva: string;
  /** Ce am cerut noi la pornirea platii. */
  sumaCerutaBani: number;
  /** Cat s-a intors deja din plata (anulari, rambursari; contestatia pierduta = toata), in bani. */
  intorsBani: number;
  /** Contestatie deschisa pe plata: banii sunt retinuti de banca pana se lamureste. */
  contestata: boolean;
  comanda: ComandaPentruBani;
}): DecizieBani {
  if (p.stare !== "platita") return { fel: "nimic" };
  if (p.sumaVivaBani === null || p.sumaVivaBani !== p.sumaCerutaBani || (p.codMonedaViva && p.codMonedaViva !== COD_MONEDA)) {
    return { fel: "semnaleaza", motiv: "suma_viva_diferita" };
  }
  const toataIntoarsa = p.sumaCerutaBani > 0 && p.intorsBani >= p.sumaCerutaBani;
  const c = p.comanda;
  if (!c) return toataIntoarsa ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "comanda_stearsa" };
  if (platita(c.payment_status)) {
    if (c.viva_order_code && c.viva_order_code === p.orderCode) return { fel: "deja_platita" };
    return toataIntoarsa ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "plata_dubla" };
  }
  if (toataIntoarsa) return { fel: "bani_intorsi" };
  if (anulata(c.status)) return { fel: "semnaleaza", motiv: "comanda_anulata" };
  if (c.payment_method !== "viva") return { fel: "semnaleaza", motiv: "alta_metoda" };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "suma_diferita" };
  /* `!== 0`, nu `> 0`: o valoare necitibila (NaN) opreste si ea marcarea. La bani, „nu stiu” nu inseamna „nimic intors”. */
  if (p.intorsBani !== 0 || p.contestata) return { fel: "bani_intorsi" };
  return { fel: "marcheaza_platita" };
}

/** Codul leului; aici, ca modulul sa nu depinda de configurare. */
const COD_MONEDA = "946";

/** Pentru panou: fiecare stare, in cuvintele comerciantului. */
export const ETICHETA_STARE_VIVA: Record<StarePlataViva, string> = {
  creata: "Se pornește la Viva",
  trimisa: "Clientul are pagina de plată",
  in_curs: "Plată în curs",
  platita: "Plătită",
  anulata: "Anulată sau expirată",
  eroare: "Nepornită",
};
