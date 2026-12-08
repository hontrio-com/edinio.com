/**
 * Starile platilor ING WebPay si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 * Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ═══ CE SPUNE ING (ghidul, 3.6.3.3, citit alaturi de capitolul consolei, 2.4) ═══
 *
 *   0  inregistrata, neplatita        clientul are (ori a parasit) pagina de plata          consola: Created
 *   1  pre-autorizata                 banii sunt BLOCATI, nu luati (plata in doi pasi)       consola: Approved
 *   2  autorizata                     banii au fost luati                                   consola: Deposited
 *   3  anulata                        autorizarea a fost intoarsa TOATA („Reverse”, in       consola: Reversed
 *                                     aceeasi zi, pana la inchiderea de la 22:00)
 *   4  reversata                      s-au rambursat bani („Refund”, dupa inchiderea zilei,  consola: Refunded
 *                                     si in parte; ghidul nu da un termen)
 *   5  autentificare la banca cardului (3-D Secure) in curs
 *   6  respinsa                                                                             consola: Declined
 *
 * ⚠ 7 NU E IN GHIDUL ING, dar exista pe aceeasi platforma la BT iPay („rambursata partial”, documentatia lor din
 * 12.02.2026; acolo 4 inseamna „rambursata integral”). Daca ING o trimite vreodata, e citita ca 4: bani intrati,
 * din care o parte s-au intors. Cat anume se ia din sume, nu din numarul starii.
 *
 * ⚠ TRADUCEREA DIN GHID INSALA: „3 = Tranzactie anulata” e REVERSAREA autorizarii, iar „4 = Tranzactie reversata” e
 * RAMBURSAREA. Intelesul l-am luat potrivind tabelul cu butoanele consolei („Reverse”, „Refund”) si cu platforma
 * (aceeasi familie ca BT iPay), nu din cuvinte.
 *
 * ⚠ ING NU TRIMITE NOTIFICARI: fiecare stare de aici vine dintr-o INTREBARE facuta de noi. Deci starea nu se
 * intoarce niciodata inapoi (doua intrebari se pot incrucisa), iar ce se spune omului se spune numai la prima
 * trecere intr-o stare.
 *
 * ═══ STARILE NOASTRE ═══
 *
 *   creata          randul e scris, `register.do` inca n-a raspuns
 *   trimisa         (0) clientul are pagina de plata
 *   in_curs         (5) 3-D Secure in curs
 *   preautorizata   (1) banii sunt blocati; comerciantul ii incaseaza („Complete”) ori ii elibereaza din consola ING
 *   platita         (2, 3, 4, 7) banii AU INTRAT. Ce s-a intors apoi se tine in `intors_bani`, nu in stare: o plata
 *                   reversata ori rambursata ramane „platita” cu toti banii intorsi (ca la PayU si Viva)
 *   respinsa        (6)
 *   expirata        a ramas neplatita (0) mult peste viata paginii de plata; eticheta noastra
 *   eroare          n-a pornit (ING a refuzat inregistrarea ori n-a raspuns)
 */

export const STARI_PLATA_INGWEBPAY = [
  "creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare",
] as const;
export type StarePlataIngwebpay = (typeof STARI_PLATA_INGWEBPAY)[number];

/** Starile in care ING mai poate hotari ceva. Pe ele lucreaza cronul. */
export const STARI_DESCHISE_INGWEBPAY: readonly StarePlataIngwebpay[] = ["creata", "trimisa", "in_curs", "preautorizata"];

/**
 * Cate zile mai e intrebata o plata deschisa (o pre-autorizare traieste 14 zile). O citesc cronul, care intreaba, si
 * deconectarea din panou, care numara platile ce ar ramane neintrebate.
 */
export const ZILE_PLATA_DESCHISA_INGWEBPAY = 15;

export function esteStareIngwebpay(v: unknown): v is StarePlataIngwebpay {
  return typeof v === "string" && (STARI_PLATA_INGWEBPAY as readonly string[]).includes(v);
}

/** Starea noastra pentru `orderStatus`-ul spus de ING; `null` = un status pe care nu-l stim (nu se ghiceste). */
export function stareaDinStatusIng(status: number | null | undefined): StarePlataIngwebpay | null {
  switch (status) {
    case 0: return "trimisa";
    case 5: return "in_curs";
    case 1: return "preautorizata";
    case 2:
    case 3:
    case 4:
    case 7: return "platita";
    case 6: return "respinsa";
    default: return null;
  }
}

const RANG: Record<StarePlataIngwebpay, number> = {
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
 *   - `platita` e finala si bate orice: daca ING spune ca banii au intrat, nicio citire intarziata nu-i mai sterge;
 *   - `preautorizata` (banii blocati) bate orice stare fara bani; din ea se iese numai spre `platita` ori, daca ING
 *     spune limpede ca a respins-o, spre `respinsa`;
 *   - `respinsa` si `expirata` sunt finale fata de starile deschise (un „0” citit tarziu nu redeschide plata);
 *   - altfel starea doar inainteaza.
 */
export function treceLaIng(curenta: StarePlataIngwebpay, noua: StarePlataIngwebpay): StarePlataIngwebpay {
  if (curenta === "platita" || noua === "platita") return "platita";
  if (noua === "preautorizata") return "preautorizata";
  if (curenta === "preautorizata") return noua === "respinsa" ? "respinsa" : "preautorizata";
  if (curenta === "respinsa") return "respinsa";
  if (curenta === "expirata") return noua === "respinsa" ? "respinsa" : "expirata";
  return RANG[noua] >= RANG[curenta] ? noua : curenta;
}

/* ─── Ce raspunde ING, citit camp cu camp ─────────────────────────────────── */

/**
 * Cheile raspunsului, cu litere mici. ING scrie aceleasi campuri cu majuscula in `getOrderStatus.do` (`OrderStatus`,
 * `ErrorCode`, `Amount`) si cu minuscula in `getOrderStatusExtended.do` (`orderStatus`, `errorCode`, `amount`).
 */
function chei(o: unknown): Map<string, unknown> | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const m = new Map<string, unknown>();
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) m.set(k.toLowerCase(), v);
  return m;
}

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

/** Un intreg nenegativ („1234” ori 1234); `null` la orice altceva. */
export function intregIng(v: unknown): number | null {
  const s = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** `errorCode` scris in raspuns, dar care nu e un numar: tot un cod de eroare, nu un raspuns „necitibil”. */
export const COD_ING_NECUNOSCUT = -1;

/**
 * Codul de eroare al unui raspuns ING si mesajul lui. `cod: null` = raspunsul nu poarta niciun cod (ori unul gol).
 *
 * ⚠ UN COD SCRIS CARE NU E UN NUMAR RAMANE UN COD DE EROARE (`COD_ING_NECUNOSCUT`), cu textul lui pus in fata
 * mesajului. Altfel raspunsul ar trece drept „necitibil”, adica „nu stim, mai intreaba”: iar un refuz pe care nu-l
 * intelegem nu se repeta (regula 3 din antetul `client.ts`).
 */
function eroareaIng(c: Map<string, unknown>): { cod: number | null; mesaj: string } {
  const brut = c.get("errorcode");
  const mesaj = text(c.get("errormessage"), 300);
  const cod = intregIng(brut);
  if (cod !== null) return { cod, mesaj };
  const scris = text(brut, 40);
  if (!scris) return { cod: null, mesaj };
  return { cod: COD_ING_NECUNOSCUT, mesaj: mesaj ? `${scris}: ${mesaj}`.slice(0, 300) : scris };
}

/** Un cod cu semn (`actionCode` poate fi negativ pe platforma lor); `null` la orice altceva. */
function codCuSemn(v: unknown): number | null {
  const s = typeof v === "number" ? (Number.isFinite(v) ? String(v) : "") : typeof v === "string" ? v.trim() : "";
  if (!/^-?\d{1,9}$/.test(s)) return null;
  return Number(s);
}

/** Id-ul unei plati la ING (`orderId`, „mdOrder”): un UUID in exemplele lor; primim orice sir cuminte de 8-64. */
export const ING_ORDER_ID_VALID = /^[A-Za-z0-9-]{8,64}$/;

export type RaspunsInregistrare =
  | { fel: "creata"; orderId: string; formUrl: string }
  /**
   * ING a raspuns cu un cod de eroare (1 duplicat, 3 moneda, 4 parametru lipsa, 5 valoare gresita, 7 sistem;
   * `COD_ING_NECUNOSCUT` = un cod scris care nu e un numar).
   */
  | { fel: "eroare"; cod: number; mesaj: string }
  | { fel: "necitibil"; mesaj: string };

/** Raspunsul `register.do`. Un cod de eroare nenul bate orice alt camp. */
export function citesteInregistrareaIng(o: unknown): RaspunsInregistrare {
  const c = chei(o);
  if (!c) return { fel: "necitibil", mesaj: "răspunsul nu e un obiect JSON" };
  const { cod, mesaj } = eroareaIng(c);
  if (cod !== null && cod !== 0) return { fel: "eroare", cod, mesaj };
  const orderId = text(c.get("orderid"), 80);
  const formUrl = text(c.get("formurl"), 1000).replace(/\s+/g, "");
  if (!ING_ORDER_ID_VALID.test(orderId)) return { fel: "necitibil", mesaj: "răspunsul nu are un orderId" };
  if (!formUrl) return { fel: "necitibil", mesaj: "răspunsul nu are pagina de plată (formUrl)" };
  return { fel: "creata", orderId, formUrl };
}

/** Starea unei plati, asa cum a spus-o ING la o intrebare. */
export type StareIng = {
  /** `orderStatus`, 0-7 (vezi antetul). */
  status: number;
  /** `orderNumber`: al nostru (cand il da magazinul) ori dat de ING. Gol daca lipseste. */
  orderNumber: string;
  /** `mdOrder` din `attributes`: ecoul id-ului intrebat. Gol daca raspunsul nu-l poarta. */
  ecouOrderId: string;
  /** Suma platii la ING, in bani. `null` = lipsa ori necitibila: suma nu se poate verifica. */
  sumaBani: number | null;
  /** Codul numeric al monedei (946 = RON). Gol daca lipseste. */
  moneda: string;
  /** Cat e incasat ACUM, in bani (`depositAmount` ori `paymentAmountInfo.depositedAmount`). `null` = nu stim. */
  depusBani: number | null;
  /** `paymentAmountInfo.refundedAmount`, cand raspunsul il poarta. */
  rambursatBani: number | null;
  /** Codul de raspuns al autorizarii si descrierea lui. Doar pentru istoric (ING nu publica un tabel al lor). */
  actionCode: number | null;
  actionCodeDescription: string;
};

export type RaspunsStare =
  | { fel: "stare"; stare: StareIng }
  /** Codul 6: „OrderId neinregistrat”. */
  | { fel: "negasita"; mesaj: string }
  /**
   * Intrebarea a fost refuzata: codul 5 (valoare gresita a unui parametru; pe platforma lor, si utilizator ori parola
   * respinse) si ORICE alt cod de eroare in afara de 6 (plata necunoscuta), 7 (eroare de sistem) si 2 (plata respinsa).
   */
  | { fel: "refuz"; cod: number; mesaj: string }
  | { fel: "necitibil"; mesaj: string };

/**
 * Suma rambursarilor insirate (`refunds[]`), cand raspunsul le poarta: rezerva pentru `refundedAmount`, ca pe
 * platforma de la BT iPay. O lista goala ori o suma necitibila in ea dau `null` („nu stim”), nu zero.
 */
function sumaRambursarilor(lista: unknown): number | null {
  if (!Array.isArray(lista) || lista.length === 0) return null;
  let total = 0;
  for (const r of lista) {
    const suma = intregIng(chei(r)?.get("amount"));
    if (suma === null) return null;
    total += suma;
  }
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Raspunsul unei intrebari de stare, de la oricare dintre cele doua servicii.
 *
 * ⚠ CODUL 2 NU E O EROARE A INTREBARII. Exemplul din ghid pentru o plata respinsa poarta
 * `"ErrorCode":"2","ErrorMessage":"Payment is declined","OrderStatus":6`: intrebarea a reusit, plata e respinsa. Deci
 * la 0 si la 2 hotaraste `orderStatus`.
 *
 * ⚠ UN COD DE EROARE NEDOCUMENTAT E UN REFUZ, NU „NU STIM”. Ghidul da pentru intrebare numai 0, 2, 5 si 6 (si 7,
 * eroarea de sistem, la inregistrare). Orice alt cod spune ca banca a refuzat intrebarea: daca l-am lua drept
 * „necitibil”, intrebarea s-ar relua la nesfarsit cu aceleasi date de acces. Ce fel de refuz e hotaraste `client.ts`.
 */
export function citesteStareaIng(o: unknown): RaspunsStare {
  const c = chei(o);
  if (!c) return { fel: "necitibil", mesaj: "răspunsul nu e un obiect JSON" };
  const { cod, mesaj } = eroareaIng(c);
  if (cod === 6) return { fel: "negasita", mesaj: mesaj || "OrderId neinregistrat" };
  /* 7 = eroare de sistem: nu dovedeste nimic, nici despre plata, nici despre datele de acces. */
  if (cod === 7) return { fel: "necitibil", mesaj: `errorCode 7${mesaj ? `: ${mesaj}` : ""}` };
  if (cod !== null && cod !== 0 && cod !== 2) return { fel: "refuz", cod, mesaj };
  const status = intregIng(c.get("orderstatus"));
  if (status === null || status > 7) {
    return { fel: "necitibil", mesaj: `răspunsul nu are un orderStatus cunoscut${cod === null ? "" : ` (errorCode ${cod})`}` };
  }

  let ecouOrderId = "";
  const atribute = c.get("attributes");
  if (Array.isArray(atribute)) {
    for (const a of atribute) {
      const ca = chei(a);
      if (ca && text(ca.get("name"), 40).toLowerCase() === "mdorder") ecouOrderId = text(ca.get("value"), 80);
    }
  }
  const sume = chei(c.get("paymentamountinfo"));
  const depus = sume ? intregIng(sume.get("depositedamount")) : null;
  const rambursat = sume ? intregIng(sume.get("refundedamount")) : null;
  return {
    fel: "stare",
    stare: {
      status,
      orderNumber: text(c.get("ordernumber"), 64),
      ecouOrderId,
      sumaBani: intregIng(c.get("amount")),
      moneda: text(c.get("currency"), 8),
      depusBani: depus ?? intregIng(c.get("depositamount")) ?? intregIng(c.get("depositedamount")),
      rambursatBani: rambursat ?? sumaRambursarilor(c.get("refunds")),
      actionCode: codCuSemn(c.get("actioncode")),
      actionCodeDescription: text(c.get("actioncodedescription"), 200),
    },
  };
}

/**
 * Starile ING la care se intreaba si serviciul extins: toate cele in care plata a IESIT DIN ASTEPTARE (1, 2, 3, 4, 6,
 * 7). Numai el poarta ecoul id-ului intrebat (`mdOrder`: dovada ca raspunsul e despre plata asta, inainte de orice
 * hotarare), motivul unui refuz (`actionCode`) si, pe platforma, sumele rambursate. La 0 (inca neplatita) si la 5
 * (3-D Secure in curs) nu se hotaraste nimic, iar ele sunt si cele mai dese: a doua intrebare nu se mai face.
 */
export function cereDetaliiIng(status: number): boolean {
  return status === 1 || status === 2 || status === 3 || status === 4 || status === 6 || status === 7;
}

/**
 * `getOrderStatus.do` da starea, suma si `depositAmount` (cat e incasat acum); raspunsul extins adauga motivul
 * refuzului, ecoul id-ului si, pe platforma, sumele rambursate. Cele doua citiri se imbina numai daca vorbesc despre
 * ACEEASI stare si aceiasi bani: altfel plata s-a schimbat intre ele si se intreaba din nou.
 */
export function imbinaCitirileIng(extinsa: StareIng, simpla: StareIng): { ok: true; stare: StareIng } | { ok: false; mesaj: string } {
  if (extinsa.status !== simpla.status) {
    return { ok: false, mesaj: `cele două citiri dau stări diferite (${extinsa.status} și ${simpla.status})` };
  }
  if (extinsa.sumaBani !== null && simpla.sumaBani !== null && extinsa.sumaBani !== simpla.sumaBani) {
    return { ok: false, mesaj: "cele două citiri dau sume diferite" };
  }
  if (extinsa.depusBani !== null && simpla.depusBani !== null && extinsa.depusBani !== simpla.depusBani) {
    return { ok: false, mesaj: "cele două citiri dau sume încasate diferite" };
  }
  if (extinsa.orderNumber && simpla.orderNumber && extinsa.orderNumber !== simpla.orderNumber) {
    return { ok: false, mesaj: "cele două citiri sunt despre comenzi diferite" };
  }
  return {
    ok: true,
    stare: {
      ...extinsa,
      orderNumber: extinsa.orderNumber || simpla.orderNumber,
      sumaBani: extinsa.sumaBani ?? simpla.sumaBani,
      moneda: extinsa.moneda || simpla.moneda,
      depusBani: extinsa.depusBani ?? simpla.depusBani,
    },
  };
}

/* ─── Regula despre bani ──────────────────────────────────────────────────── */

/** Lei -> bani, cu rotunjire (o comanda de 24,13 lei = 2413). */
export function inBani(lei: unknown): number {
  const n = Number(lei);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export type BaniiPlatii = {
  /**
   * Cat s-a intors din plata, in bani: 0 = nimic; `null` = s-au intors bani ori raspunsul se contrazice, si NU stim
   * cat. La bani, „nu stim” nu e niciodata „nimic intors”.
   */
  intorsBani: number | null;
  /** Plata e autorizata (2), dar suma incasata nu s-a putut citi. Nu arata o intoarcere; nici nu se poate marca. */
  incasareNecitita: boolean;
};

/**
 * Ce stim despre banii unei plati intrate, dintr-o citire: cat s-a intors si daca incasarea s-a putut citi.
 *
 *   2 (autorizata)   incasat = suma: nimic intors; incasat mai mic: diferenta s-a intors; incasat necitibil: nu
 *                    marcam pe nevazute (`incasareNecitita`)
 *   3 (reversata)    autorizarea a fost intoarsa TOATA (ghidul: „Reverse” e mereu pe toata suma)
 *   4 (rambursata)   s-a intors suma minus ce a ramas incasat; daca ce a ramas nu se poate citi, nu stim cat
 *   7 (in parte)     la fel ca 4: cat s-a intors spun sumele, nu numarul starii
 *
 * Orice contrazicere din raspuns (incasat peste suma, „rambursata” cu toti banii incasati, „reversata” cu bani
 * ramasi) da `null`: nu se ghiceste in niciun sens.
 */
export function baniiDinStareaIng(s: Pick<StareIng, "status" | "depusBani" | "rambursatBani">, sumaCerutaBani: number): BaniiPlatii {
  const suma = sumaCerutaBani;
  const depus = s.depusBani;
  const rambursat = s.rambursatBani;
  if (s.status === 3) {
    return { intorsBani: depus !== null && depus > 0 ? null : suma, incasareNecitita: false };
  }
  if (s.status === 4 || s.status === 7) {
    if (depus !== null) {
      if (depus >= suma) return { intorsBani: null, incasareNecitita: false };
      if (rambursat !== null && rambursat !== suma - depus) return { intorsBani: null, incasareNecitita: false };
      return { intorsBani: suma - depus, incasareNecitita: false };
    }
    if (rambursat !== null && rambursat > 0 && rambursat <= suma) return { intorsBani: rambursat, incasareNecitita: false };
    return { intorsBani: null, incasareNecitita: false };
  }
  if (s.status === 2) {
    if (depus === null) {
      if (rambursat !== null && rambursat > 0) return { intorsBani: rambursat <= suma ? rambursat : null, incasareNecitita: true };
      return { intorsBani: 0, incasareNecitita: true };
    }
    if (depus > suma) return { intorsBani: null, incasareNecitita: false };
    const intors = suma - depus;
    if (rambursat !== null && rambursat !== intors) return { intorsBani: null, incasareNecitita: false };
    return { intorsBani: intors, incasareNecitita: false };
  }
  return { intorsBani: 0, incasareNecitita: false };
}

/** Din plata s-au intors TOTI banii, din cate stim. `null` (nu stim cat) nu e „toti”. */
export function toataIntoarsa(p: { sumaBani: number; intorsBani: number | null }): boolean {
  return p.sumaBani > 0 && p.intorsBani !== null && p.intorsBani >= p.sumaBani;
}

/**
 * Ce se tine minte dupa o citire noua, peste ce stiam: suma intoarsa nu scade niciodata, iar „nu stim cat” nu
 * sterge o suma deja stiuta.
 *
 * Intoarce valoarea de scris ori `"neschimbat"`.
 */
export function intorsDupaCitire(vechi: number | null, citit: number | null): number | null | "neschimbat" {
  if (citit === 0) return "neschimbat";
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
  ingwebpay_order_id: string | null;
} | null;

export type MotivSemnal =
  | "plata_dubla" | "platita_altfel" | "comanda_anulata" | "comanda_stearsa" | "alta_metoda" | "suma_diferita"
  | "suma_ing_diferita" | "incasare_necitita";

export type DecizieBani =
  /** Banii au intrat, pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta (intrebare repetata). Nimic. */
  | { fel: "deja_platita" }
  /** Pre-autorizata pe o comanda in regula: banii sunt blocati; comerciantul ii incaseaza din consola ING. */
  | { fel: "asteapta_incasarea" }
  /** Ceva nu se potriveste: comanda NU se atinge, comerciantul afla. */
  | { fel: "semnaleaza"; motiv: MotivSemnal }
  /** Din plata s-au intors bani (ori nu stim cati): NU mai marcheaza singura comanda. */
  | { fel: "bani_intorsi" }
  | { fel: "nimic" };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platita = (ps: string | null) => ps === "paid" || ps === "refunded";

/**
 * Ce facem cu banii, dupa ce ING spune ca plata a intrat (`platita`) ori ca e pre-autorizata. Pentru celelalte
 * stari: nimic.
 *
 * ═══ HOTARARILE, SI DE CE (aceleasi ca la PayU si Viva) ═══
 *
 * 1. ⚠ SUMA SE VERIFICA DE DOUA ORI. Intai ce spune ING fata de ce am cerut (`suma_bani` din plata, in lei). Apoi
 *    ce am cerut fata de totalul comenzii ACUM: o comanda editata dupa pornirea platii are alt total, iar o plata cu
 *    alta suma nu inchide comanda.
 * 2. ⚠ PLATA DUBLA. Comanda deja platita printr-o ALTA plata ING (doua file, o pagina lasata deschisa): comerciantul
 *    afla, cu id-ul platii de intors. Nimic nu se intoarce singur: ING nu are un apel de rambursare, iar mutarea
 *    banilor inapoi o hotaraste omul, in consola ING.
 *    ⚠⚠ „DUBLA” NUMAI CAND SE STIE: comanda poarta id-ul ALTEI plati ING (`ingwebpay_order_id`). O comanda marcata
 *    platita fara nicio plata ING legata (de mana, ori prin alta metoda) poate fi marcata tocmai PENTRU plata asta:
 *    la ING totul se afla intreband, iar cand banca tace comerciantului i se spune chiar sa se uite in consola si sa
 *    marcheze comanda de mana. Daca plata lui ar fi numita apoi „dubla, intoarce-o”, ar intoarce singura plata a
 *    comenzii. De aceea e alt motiv (`platita_altfel`), cu alta veste: „daca ai marcat-o pentru plata asta, nu mai
 *    e nimic de facut”.
 * 3. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA: ar porni facturarea automata si ar aparea ca vanzare.
 * 4. Comanda cu ALTA metoda de plata intre timp: nu se marcheaza; se spune.
 * 5. ⚠⚠ BANII INTORSI NU MAI INCASEAZA O COMANDA. Regula se reia la fiecare intrebare (ca sa repare o marcare
 *    picata). Fara garda asta, o plata NELEGATA de comanda (comanda anulata, alt total), intoarsa de comerciant din
 *    consola ING, ar marca mai tarziu comanda PLATITA, de cum comanda redevine potrivita (reactivata, total readus).
 *    Orice ban intors opreste marcarea AUTOMATA; „nu stim cat s-a intors” (`null`) o opreste la fel. Intoarsa
 *    TOATA, plata nu mai are nici ce cere: plata dubla, comanda anulata ori stearsa nu se mai semnaleaza.
 * 6. ⚠ INCASAREA NECITITA NU SE GHICESTE. Daca ING spune „autorizata” dar suma incasata nu se poate citi, comanda
 *    nu se marcheaza singura: comerciantul afla si hotaraste, cu consola ING in fata.
 * 7. PRE-AUTORIZAREA NU E PLATA. Banii sunt doar blocati (14 zile; 7 la Maestro). Edinio nu ii incaseaza si nu ii
 *    elibereaza: apelurile bancii pentru asta cer drepturi in plus, date pe formular. Comerciantul afla ce are de
 *    facut; cand ii incaseaza din consola, intrebarea urmatoare gaseste plata „autorizata” si regula se reia.
 */
export function hotarasteBanii(p: {
  stare: StarePlataIngwebpay;
  ingOrderId: string;
  /** Ce spune ING ca e suma platii, si in ce moneda (codul numeric). */
  sumaIngBani: number | null;
  monedaIng: string;
  /** Ce am cerut noi la pornirea platii, in bani. */
  sumaCerutaBani: number;
  /** Codul numeric al monedei cerute (946). */
  monedaCeruta: string;
  /** Cat s-a intors din plata: 0 = nimic; `null` = nu stim cat. */
  intorsBani: number | null;
  /** Plata e autorizata, dar suma incasata nu s-a putut citi. */
  incasareNecitita: boolean;
  comanda: ComandaPentruBani;
}): DecizieBani {
  if (p.stare !== "platita" && p.stare !== "preautorizata") return { fel: "nimic" };
  const intrata = p.stare === "platita";

  const altaSumaLaIng = p.sumaIngBani === null
    || p.sumaIngBani !== p.sumaCerutaBani
    || (p.monedaIng || "").trim() !== (p.monedaCeruta || "").trim();
  if (altaSumaLaIng) return { fel: "semnaleaza", motiv: "suma_ing_diferita" };

  /* Numai o plata INTRATA poate avea bani intorsi (pre-autorizarea se elibereaza, nu se rambureaza). */
  const toata = intrata && toataIntoarsa({ sumaBani: p.sumaCerutaBani, intorsBani: p.intorsBani });

  const c = p.comanda;
  if (!c) return toata ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "comanda_stearsa" };

  if (platita(c.payment_status)) {
    if (c.ingwebpay_order_id && c.ingwebpay_order_id === p.ingOrderId) return intrata ? { fel: "deja_platita" } : { fel: "nimic" };
    if (toata) return { fel: "bani_intorsi" };
    /* „Dubla” numai cand comanda poarta id-ul altei plati ING; altfel nu stim pentru ce plata a fost marcata (regula 2). */
    return { fel: "semnaleaza", motiv: c.ingwebpay_order_id ? "plata_dubla" : "platita_altfel" };
  }
  if (toata) return { fel: "bani_intorsi" };
  if (anulata(c.status)) return { fel: "semnaleaza", motiv: "comanda_anulata" };
  if (c.payment_method !== "ingwebpay") return { fel: "semnaleaza", motiv: "alta_metoda" };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "suma_diferita" };

  if (!intrata) return { fel: "asteapta_incasarea" };
  /* `!== 0`, nu `> 0`: `null` (nu stim cat) si o valoare necitibila (NaN) opresc si ele marcarea. */
  if (p.intorsBani !== 0) return { fel: "bani_intorsi" };
  if (p.incasareNecitita) return { fel: "semnaleaza", motiv: "incasare_necitita" };
  return { fel: "marcheaza_platita" };
}

/** Dupa cate intrebari la rand fara raspuns nu mai intrebam banca, pe mediul acela, in aceeasi rulare a cronului. */
export const TACERI_LA_RAND_ING = 3;

export type MediuPlataIng = "test" | "live";

/**
 * Socoteala tacerilor bancii dintr-o rulare a cronului, PE MEDIU.
 *
 * Fiecare intrebare fara raspuns asteapta pana la 25 de secunde; dupa `TACERI_LA_RAND_ING` la rand, restul platilor
 * raman pentru rularea urmatoare. Un raspuns (orice ar spune) rupe sirul.
 *
 * ⚠ DE CE PE MEDIU, nu una pe rulare. Mediul de test si cel real sunt doua gazde ale bancii (`securepay-uat.ing.ro`
 * si `securepay.ing.ro`), iar cea de test cade fara ca cea reala sa pateasca ceva (duminica, 06.12.2026, raspundea
 * 503). Cu o singura socoteala, trei plati de PROBA fara raspuns opreau in rularea aceea si intrebarile despre
 * platile REALE: la ING cronul e singurul drum pe care o plata facuta cu fereastra inchisa ajunge pe comanda.
 *
 * Un mediu necunoscut se socoteste „test” (asa il scrie si pornirea: orice nu e „live” e test).
 */
export function socotealaTacerilorIng(prag: number = TACERI_LA_RAND_ING) {
  const laRand: Record<MediuPlataIng, number> = { test: 0, live: 0 };
  const care = (mediu: string | null | undefined): MediuPlataIng => (mediu === "live" ? "live" : "test");
  return {
    /** Banca n-a raspuns la o intrebare despre o plata de pe mediul acesta. */
    tace(mediu: string | null | undefined): void { laRand[care(mediu)]++; },
    /** Banca a raspuns pe mediul acesta: sirul lui de taceri se rupe (al celuilalt mediu ramane cum era). */
    raspunde(mediu: string | null | undefined): void { laRand[care(mediu)] = 0; },
    /** Platile de pe mediul acesta nu se mai intreaba in rularea asta. */
    oprit(mediu: string | null | undefined): boolean { return laRand[care(mediu)] >= prag; },
    /** Mediile oprite, pentru jurnal. */
    oprite(): MediuPlataIng[] { return (["test", "live"] as const).filter((m) => laRand[m] >= prag); },
  };
}

/** Pentru panou: fiecare stare, in cuvintele comerciantului. */
export const ETICHETA_STARE_INGWEBPAY: Record<StarePlataIngwebpay, string> = {
  creata: "Se pornește la ING",
  trimisa: "Clientul are pagina de plată",
  in_curs: "Autentificare 3-D Secure în curs",
  preautorizata: "Pre-autorizată, de încasat",
  platita: "Plătită",
  respinsa: "Respinsă",
  expirata: "Neterminată",
  eroare: "Nepornită",
};

/** `orderStatus`-ul ING, in cuvintele comerciantului (cum apare si in consola ING). */
export function statusIngInCuvinte(status: number | null | undefined): string {
  switch (status) {
    case 0: return "înregistrată, neplătită (Created)";
    case 1: return "pre-autorizată (Approved)";
    case 2: return "autorizată, bani încasați (Deposited)";
    case 3: return "autorizare anulată (Reversed)";
    case 4: return "rambursată (Refunded)";
    case 5: return "autentificare 3-D Secure în curs";
    case 6: return "respinsă (Declined)";
    case 7: return "rambursată parțial";
    default: return "stare necunoscută";
  }
}
