/**
 * Starile platilor PayU si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 *
 * ═══ CE SPUNE PAYU (documentatia „Payment Lifecycle” + SDK-ul lor oficial PHP) ═══
 *
 *   NEW                       comanda creata; clientul are pagina de plata
 *   PENDING                   plata in lucru (3-D Secure, transfer bancar inceput...)
 *   WAITING_FOR_CONFIRMATION  autorizata, ASTEAPTA CAPTURA: apare numai daca punctul de vanzare are
 *                             „auto-receive” oprit; fara captura sau anulare, PayU o anuleaza singura
 *                             dupa cateva zile (la card, 5-8), si banii nu ajung niciodata la comerciant
 *   COMPLETED                 banii au fost luati; finala
 *   CANCELED                  anulata, clientul n-a platit; finala
 *   REJECTED                  in SDK-ul lor (`OpenPayuOrderStatus`), nu si in documentatie: tratata ca anulare
 *
 * Notificarile vin pentru PENDING, WAITING_FOR_CONFIRMATION, COMPLETED si CANCELED, in ORICE ordine si
 * repetate (PayU reia pana la 72 de ore pana primeste 200). Deci starea noastra nu se intoarce niciodata
 * inapoi, iar efectele se fac numai la prima trecere intr-o stare.
 *
 * ⚠ Rambursarile au alt nume pentru acelasi lucru dupa cum le citesti: `CANCELED` in API-ul de rambursari,
 * `CANCELLED` (doi de L) in schema notificarii lor. Se primesc amandoua.
 */

export const STARI_PLATA_PAYU = [
  "creata", "trimisa", "in_curs", "asteapta_confirmare", "platita", "anulata", "eroare",
] as const;
export type StarePlataPayu = (typeof STARI_PLATA_PAYU)[number];

/** Starile in care PayU mai poate hotari ceva. Pe ele lucreaza cronul. */
export const STARI_DESCHISE_PAYU: readonly StarePlataPayu[] = ["creata", "trimisa", "in_curs", "asteapta_confirmare"];

export function esteStarePayu(v: unknown): v is StarePlataPayu {
  return typeof v === "string" && (STARI_PLATA_PAYU as readonly string[]).includes(v);
}

/** Starea noastra pentru statusul spus de PayU; `null` = un status pe care nu-l stim (nu se ghiceste). */
export function stareaDinStatusPayu(status: string | null | undefined): StarePlataPayu | null {
  switch (String(status ?? "").trim().toUpperCase()) {
    case "NEW": return "trimisa";
    case "PENDING": return "in_curs";
    case "WAITING_FOR_CONFIRMATION": return "asteapta_confirmare";
    case "COMPLETED": return "platita";
    case "CANCELED":
    case "CANCELLED":
    case "REJECTED": return "anulata";
    default: return null;
  }
}

const RANG: Record<StarePlataPayu, number> = {
  eroare: 0,
  creata: 0,
  trimisa: 1,
  in_curs: 2,
  asteapta_confirmare: 3,
  anulata: 4,
  platita: 5,
};

/**
 * Starea dupa o veste noua.
 *
 *   - `platita` e finala si bate orice: daca PayU spune COMPLETED, banii chiar s-au luat, si nicio veste
 *     intarziata (PENDING sosit dupa) nu-i poate sterge;
 *   - `anulata` e finala fata de starile deschise (o veste PENDING intarziata nu o redeschide);
 *   - altfel starea doar inainteaza.
 */
export function treceLaPayu(curenta: StarePlataPayu, noua: StarePlataPayu): StarePlataPayu {
  if (curenta === "platita" || noua === "platita") return "platita";
  if (curenta === "anulata") return "anulata";
  return RANG[noua] >= RANG[curenta] ? noua : curenta;
}

/* ─── Ce trimite PayU, citit camp cu camp ─────────────────────────────────── */

export type ComandaPayu = {
  orderId: string;
  extOrderId: string;
  /** Statusul brut, cu majuscule. */
  status: string;
  /** In subunitati (bani). `null` = lipsa sau necitibil: nu se poate verifica suma. */
  totalAmount: number | null;
  currencyCode: string;
  /** PBL (transfer), CARD_TOKEN (card), INSTALLMENTS. Doar pentru istoric. */
  payMethodType: string | null;
};

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

/** O suma PayU („1234” sau 1234), in bani. `null` daca nu e un intreg nenegativ. */
export function sumaPayu(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Obiectul `order` (din notificare sau din `GET /api/v2_1/orders/{id}` -> `orders[0]`). */
export function citesteComandaPayu(o: unknown): ComandaPayu | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const orderId = text(r.orderId, 100);
  const status = text(r.status, 60).toUpperCase();
  if (!orderId || !status) return null;
  const pm = r.payMethod && typeof r.payMethod === "object" ? (r.payMethod as Record<string, unknown>) : null;
  return {
    orderId,
    extOrderId: text(r.extOrderId, 1024),
    status,
    totalAmount: sumaPayu(r.totalAmount),
    currencyCode: text(r.currencyCode, 10).toUpperCase(),
    payMethodType: pm ? text(pm.type, 40) || null : null,
  };
}

export type RambursarePayu = {
  refundId: string;
  extRefundId: string;
  /** In bani. `null` = necitibil. */
  amount: number | null;
  currencyCode: string;
  /** PENDING | FINALIZED | CANCELED (si CANCELLED, din notificari), cu majuscule. */
  status: string;
  /** `statusError.code` / `.description`, cand PayU spune de ce a picat. */
  eroare: string;
};

export function citesteRambursareaPayu(o: unknown): RambursarePayu | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const refundId = text(r.refundId, 100);
  const status = text(r.status, 40).toUpperCase();
  if (!refundId || !status) return null;
  const se = r.statusError && typeof r.statusError === "object" ? (r.statusError as Record<string, unknown>) : null;
  return {
    refundId,
    extRefundId: text(r.extRefundId, 1024),
    amount: sumaPayu(r.amount),
    currencyCode: text(r.currencyCode, 10).toUpperCase(),
    status,
    eroare: se ? [text(se.code, 60), text(se.description, 300)].filter(Boolean).join(": ") : "",
  };
}

/**
 * Lista rambursarilor unei comenzi. ⚠ Documentatia spune doua lucruri: ghidul arata `{ "refunds": [...] }`,
 * referinta API un sir gol. Se primesc amandoua; altceva = `null` (necitibil, NU „nicio rambursare”).
 */
export function citesteListaRambursarilor(json: unknown): RambursarePayu[] | null {
  const lista = Array.isArray(json)
    ? json
    : json && typeof json === "object" && Array.isArray((json as { refunds?: unknown }).refunds)
      ? ((json as { refunds: unknown[] }).refunds)
      : null;
  if (!lista) return null;
  const out: RambursarePayu[] = [];
  for (const x of lista) {
    const r = citesteRambursareaPayu(x);
    if (r) out.push(r);
  }
  return out;
}

export const RAMBURSARE_FINALIZATA = "FINALIZED";
export function rambursareAnulata(status: string): boolean {
  const s = status.toUpperCase();
  return s === "CANCELED" || s === "CANCELLED";
}

/**
 * Cat s-a intors efectiv, in bani: numai rambursarile FINALIZATE, in moneda platii. O rambursare PENDING
 * poate fi inca respinsa de banca cardului (documentatia lor: „do not assume that an accepted refund
 * request will be completed”), deci nu se numara.
 */
export function sumaRambursata(rambursari: RambursarePayu[], moneda: string): number {
  let s = 0;
  for (const r of rambursari) {
    if (r.status !== RAMBURSARE_FINALIZATA) continue;
    if (r.currencyCode && moneda && r.currencyCode !== moneda.toUpperCase()) continue;
    if (r.amount !== null) s += r.amount;
  }
  return s;
}

export type NotificarePayu =
  | { fel: "comanda"; comanda: ComandaPayu }
  | { fel: "rambursare"; orderId: string; extOrderId: string; rambursare: RambursarePayu };

/** Corpul unei notificari, deja verificat prin semnatura. Orice abatere e o eroare spusa, nu ghicita. */
export function citesteNotificareaPayu(corp: string): NotificarePayu | { eroare: string } {
  let o: unknown;
  try {
    o = JSON.parse(corp);
  } catch {
    return { eroare: "Notificarea nu e JSON." };
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { eroare: "Notificarea nu e un obiect." };
  const r = o as Record<string, unknown>;
  if (r.refund && typeof r.refund === "object") {
    const rambursare = citesteRambursareaPayu(r.refund);
    const orderId = text(r.orderId, 100);
    if (!rambursare || !orderId) return { eroare: "Notificarea de rambursare nu are refundId, status sau orderId." };
    return { fel: "rambursare", orderId, extOrderId: text(r.extOrderId, 1024), rambursare };
  }
  if (r.order && typeof r.order === "object") {
    const comanda = citesteComandaPayu(r.order);
    if (!comanda) return { eroare: "Notificarea nu are orderId sau status." };
    return { fel: "comanda", comanda };
  }
  return { eroare: "Notificarea nu are nici `order`, nici `refund`." };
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
  payu_order_id: string | null;
} | null;

export type MotivSemnal =
  | "plata_dubla" | "comanda_anulata" | "comanda_stearsa" | "alta_metoda" | "suma_diferita" | "suma_payu_diferita";

export type DecizieBani =
  /** COMPLETED pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta (veste repetata). Nimic. */
  | { fel: "deja_platita" }
  /** Autorizata si de capturat: banii ar ramane altfel blocati si PayU ar anula plata singura. */
  | { fel: "captureaza" }
  /** Autorizata, dar banii nu trebuie luati: se elibereaza la PayU (DELETE). */
  | { fel: "anuleaza_la_payu"; motiv: "plata_dubla" | "comanda_anulata" | "comanda_stearsa" }
  /** Ceva nu se potriveste: comanda NU se atinge, comerciantul afla. */
  | { fel: "semnaleaza"; motiv: MotivSemnal }
  /**
   * Plata a incasat, dar din ea s-au intors bani (ori sunt pe drum inapoi): NU mai marcheaza singura comanda. Ce s-a
   * intors spune paza rambursarilor (`verificaRambursarilePayu`), o data.
   */
  | { fel: "bani_intorsi" }
  | { fel: "nimic" };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platita = (ps: string | null) => ps === "paid" || ps === "refunded";

/**
 * Ce facem cu banii, dupa ce PayU spune ca plata e COMPLETED (`platita`) sau autorizata
 * (`asteapta_confirmare`). Pentru celelalte stari: nimic.
 *
 * ═══ HOTARARILE, SI DE CE ═══
 *
 * 1. ⚠ SUMA SE VERIFICA DE DOUA ORI. Intai ce a luat PayU fata de ce am cerut (`suma_bani` din plata, in
 *    RON). Apoi ce am cerut fata de totalul comenzii ACUM: o comanda editata dupa pornirea platii are alt
 *    total, iar o plata cu alta suma nu inchide comanda (ca la Revolut si tbi). Nepotrivirea se spune.
 * 2. ⚠ PLATA DUBLA. Comanda deja platita printr-o ALTA plata PayU (doua taburi, dublul clic, o plata lasata
 *    deschisa): la COMPLETED banii s-au luat de doua ori, deci comerciantul afla imediat, cu id-ul platii
 *    de rambursat. Nu se rambureaza singur: mutarea banilor inapoi o hotaraste omul. La autorizare (inca
 *    necapturata) plata a doua se ANULEAZA la PayU: banii doar sunt blocati, iar eliberarea lor e exact
 *    ce trebuie (asa face si modulul lor oficial de WooCommerce).
 * 3. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA (ca la tbi): ar porni facturarea automata si ar aparea ca
 *    vanzare. La COMPLETED comerciantul afla si rambureaza; la autorizare plata se anuleaza la PayU.
 * 4. Comanda cu ALTA metoda de plata intre timp: nu se marcheaza; se spune (si autorizarea ramane, omul
 *    hotaraste in panoul PayU).
 * 5. ⚠⚠ BANII INTORSI NU MAI INCASEAZA O COMANDA (05.12.2026). Plata PayU ramane COMPLETED si dupa rambursare
 *    (rambursarea e un obiect separat), iar regula se reia la fiecare veste, ca sa repare o marcare picata. Fara
 *    garda asta, o plata NELEGATA de comanda (comanda anulata, alt total, alta metoda), rambursata de comerciant,
 *    marca mai tarziu comanda PLATITA, de cum comanda redevenea potrivita (reactivata, total readus): o vanzare
 *    aratata ca incasata, cu banii deja la client. Orice ban intors opreste marcarea AUTOMATA; omul poate marca de
 *    mana, din caseta „Plată”. Intoarsa TOATA, plata nu mai are nici ce cere: plata dubla, comanda anulata ori
 *    stearsa nu se mai semnaleaza. Intoarsa in parte, se semnaleaza ca inainte: mai e de rambursat.
 */
export function hotarasteBanii(p: {
  stare: StarePlataPayu;
  payuOrderId: string;
  /** Ce spune PayU ca a luat. */
  sumaPayuBani: number | null;
  monedaPayu: string;
  /** Ce am cerut noi la pornirea platii. */
  sumaCerutaBani: number;
  monedaCeruta: string;
  /** Cat s-a intors din plata (rambursari finalizate; la reluare, si cele in curs: banii sunt pe drum), in bani. */
  intorsBani: number;
  comanda: ComandaPentruBani;
}): DecizieBani {
  if (p.stare !== "platita" && p.stare !== "asteapta_confirmare") return { fel: "nimic" };
  const capturata = p.stare === "platita";

  const altaSumaLaPayu = p.sumaPayuBani === null
    || p.sumaPayuBani !== p.sumaCerutaBani
    || (p.monedaPayu || "").toUpperCase() !== (p.monedaCeruta || "").toUpperCase();
  if (altaSumaLaPayu) return { fel: "semnaleaza", motiv: "suma_payu_diferita" };

  /* Numai o plata CAPTURATA poate avea bani intorsi (autorizarea se anuleaza, nu se rambureaza). */
  const toataIntoarsa = capturata && p.sumaCerutaBani > 0 && p.intorsBani >= p.sumaCerutaBani;

  const c = p.comanda;
  if (!c) {
    if (!capturata) return { fel: "anuleaza_la_payu", motiv: "comanda_stearsa" };
    return toataIntoarsa ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "comanda_stearsa" };
  }

  if (platita(c.payment_status)) {
    if (c.payu_order_id && c.payu_order_id === p.payuOrderId) return capturata ? { fel: "deja_platita" } : { fel: "nimic" };
    if (!capturata) return { fel: "anuleaza_la_payu", motiv: "plata_dubla" };
    return toataIntoarsa ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "plata_dubla" };
  }
  if (toataIntoarsa) return { fel: "bani_intorsi" };
  if (anulata(c.status)) {
    return capturata ? { fel: "semnaleaza", motiv: "comanda_anulata" } : { fel: "anuleaza_la_payu", motiv: "comanda_anulata" };
  }
  if (c.payment_method !== "payu") return { fel: "semnaleaza", motiv: "alta_metoda" };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "suma_diferita" };

  if (!capturata) return { fel: "captureaza" };
  /* `!== 0`, nu `> 0`: o valoare necitibila (NaN) opreste si ea marcarea. La bani, „nu stiu” nu inseamna „nimic intors”. */
  if (p.intorsBani !== 0) return { fel: "bani_intorsi" };
  return { fel: "marcheaza_platita" };
}

/** Pentru panou: fiecare stare, in cuvintele comerciantului. */
export const ETICHETA_STARE_PAYU: Record<StarePlataPayu, string> = {
  creata: "Se pornește la PayU",
  trimisa: "Clientul are pagina de plată",
  in_curs: "Plată în curs",
  asteapta_confirmare: "Autorizată, de capturat",
  platita: "Plătită",
  anulata: "Anulată",
  eroare: "Nepornită",
};
