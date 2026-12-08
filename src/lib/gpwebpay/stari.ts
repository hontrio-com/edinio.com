/**
 * Starile platilor BCR GP webpay si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 * Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ═══ CE SPUNE BANCA ═══
 *
 * Doua izvoare, amandoua semnate de GPE:
 *
 *   1. Raspunsul adus de browser la intoarcere (HTTP API 5.2): `PRCODE` / `SRCODE` pentru `CREATE_ORDER`.
 *      0/0 = plata reusita (cu `DEPOSITFLAG=1`, incasata). Spune ce s-a intamplat ATUNCI, pe pagina bancii.
 *   2. Serviciul web (`getPaymentStatus`, WS API 4.2.1 si anexa 3): `state` (numeric) si `status` (rezumatul banilor):
 *
 *        PENDING_AUTHORIZATION (PA)  plata creata, clientul (poate) inca pe pagina ori in 3-D Secure
 *        UNPAID (UP)                 neplatita: refuzata, renuntata, ori inca nefacuta (cu `state` 1-3)
 *        PENDING_CAPTURE (PC)        bani BLOCATI, neincasati
 *        CAPTURED (CA)               „exista incasarea INTREAGA”
 *        PARTIAL_PAYMENT (PP)        incasata in parte ori rambursata in parte: NU STIM CAT
 *        REFUNDED (RF)               intoarsa TOATA
 *        REVERSED (RE)               blocarea anulata (de comerciant ori de sistem)
 *
 * ⚠ SERVICIUL WEB NU DA SUME. Suma o stim noi: e `AMOUNT` din formularul SEMNAT de noi, pe care GPE nu-l poate
 * schimba. Deci CAPTURED = toata suma noastra luata; REFUNDED = toata intoarsa; PARTIAL_PAYMENT = nu stim cat, iar
 * marcarea automata se opreste.
 *
 * ⚠ `status` SE CREDE NUMAI IMPREUNA CU UN `state` CARE I SE POTRIVESTE (anexa 3). O pereche nepotrivita ori un
 * cuvant necunoscut e „nelamurit”: nu se schimba nimic, se intreaba din nou. `status` vine si cu numele intreg (in
 * exemple), si cu prescurtarea din tabel; prescurtarile se citesc numai pentru platile standard (`CA` e CAPTURED aici,
 * desi la platile PUSH inseamna CANCELED: perechea cu `state` desparte oricum).
 *
 * ═══ STARILE NOASTRE (aceleasi ca la ING WebPay si eGenius) ═══
 *
 *   creata          randul e scris, formularul semnat inca nu s-a dat clientului
 *   trimisa         clientul are formularul ori pagina bancii
 *   in_curs         3-D Secure ori autorizarea in curs la banca
 *   preautorizata   banii sunt BLOCATI; comerciantul ii incaseaza ori ii elibereaza din portalul GP webpay
 *   platita         banii AU INTRAT. Ce s-a intors apoi se tine in `intors`, nu in stare
 *   respinsa        banca a refuzat plata; ori blocarea a fost anulata
 *   expirata        a ramas neplatita (eticheta noastra: „Neterminata”)
 *   eroare          n-a pornit (banca a respins formularul: semnatura, comerciant, campuri)
 */

import { MONEDA_GP } from "./config";

export const STARI_PLATA_GP = [
  "creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare",
] as const;
export type StarePlataGp = (typeof STARI_PLATA_GP)[number];

/** Starile in care banca mai poate hotari ceva. Pe ele lucreaza cronul. */
export const STARI_DESCHISE_GP: readonly StarePlataGp[] = ["creata", "trimisa", "in_curs", "preautorizata"];

/** Cate zile mai e intrebata o plata deschisa: o blocare tine banii cateva zile, cu o margine peste. */
export const ZILE_PLATA_DESCHISA_GP = 15;

export function esteStareGp(v: unknown): v is StarePlataGp {
  return typeof v === "string" && (STARI_PLATA_GP as readonly string[]).includes(v);
}

const RANG: Record<StarePlataGp, number> = {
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
 * Starea dupa o citire noua (aceeasi regula ca la eGenius):
 *
 *   - `platita` e finala si bate orice: daca banca spune ca banii au intrat, nicio citire intarziata nu-i mai sterge;
 *   - `preautorizata` bate orice stare fara bani; din ea se iese numai spre `platita` ori, daca banca spune limpede ca
 *     blocarea nu mai e (anulata), spre `respinsa`;
 *   - `respinsa` si `expirata` sunt finale fata de starile deschise;
 *   - altfel starea doar inainteaza.
 */
export function treceLaGp(curenta: StarePlataGp, noua: StarePlataGp): StarePlataGp {
  if (curenta === "platita" || noua === "platita") return "platita";
  if (noua === "preautorizata") return "preautorizata";
  if (curenta === "preautorizata") return noua === "respinsa" ? "respinsa" : "preautorizata";
  if (curenta === "respinsa") return "respinsa";
  if (curenta === "expirata") return noua === "respinsa" ? "respinsa" : "expirata";
  return RANG[noua] >= RANG[curenta] ? noua : curenta;
}

/* ─── Raspunsul adus de browser (PRCODE / SRCODE) ─────────────────────────── */

/**
 * Ce inseamna, pentru plata, un raspuns VERIFICAT la `CREATE_ORDER` (lista codurilor: WS API anexa 2, aceeasi pentru
 * HTTP):
 *
 *   platita      0 / 0
 *   respinsa     refuzata la banca clientului ori in 3-D Secure: 28, 30, 32, 37, 38, 39, 40, 46, 83, 85, 300
 *   expirata     clientul a renuntat (50) ori i-a expirat sesiunea pe pagina bancii (35)
 *   nepornita    banca a respins formularul: campuri (1-6), comerciant necunoscut (11), operatie neingaduita (25),
 *                tip de plata (27), semnatura gresita (31), cheie lipsa la banca (82). `refuzChei` = 11 ori 31: datele
 *                de semnare de acum nu merg (intrerupatorul).
 *   nestiut      orice altceva, si mai ales: 14 (numar de plata deja folosit), 20 (plata exista deja, intr-o stare
 *                oarecare: clientul s-a intors ori a reincarcat pagina), 26 si 1000 (probleme tehnice). Se intreaba
 *                serviciul web; raspunsul singur nu inchide nimic.
 */
export type SensIntoarcereGp =
  | { fel: "platita" }
  | { fel: "respinsa"; motiv: string }
  | { fel: "expirata"; motiv: string }
  | { fel: "nepornita"; motiv: string; refuzChei: boolean }
  | { fel: "nestiut"; motiv: string };

const RESPINSE = new Set([28, 30, 32, 37, 38, 39, 40, 46, 83, 85, 300]);
const NEPORNITE = new Set([1, 2, 3, 4, 5, 6, 11, 25, 27, 31, 82]);

/** Codul scris pe plata: `PRCODE/SRCODE` (cu `GP` in fata, ca sa nu se confunde cu alte coduri). */
export const codIntoarcereGp = (prcode: number, srcode: number): string => `GP_${prcode}_${srcode}`;

export function sensulIntoarceriiGp(prcode: number, srcode: number): SensIntoarcereGp {
  const motiv = codIntoarcereGp(prcode, srcode);
  if (prcode === 0) return srcode === 0 ? { fel: "platita" } : { fel: "nestiut", motiv };
  if (RESPINSE.has(prcode)) return { fel: "respinsa", motiv };
  if (prcode === 50 || prcode === 35) return { fel: "expirata", motiv };
  if (NEPORNITE.has(prcode)) return { fel: "nepornita", motiv, refuzChei: prcode === 11 || prcode === 31 };
  return { fel: "nestiut", motiv };
}

/* ─── Starea de la serviciul web ─────────────────────────────────────────── */

const PRESCURTARI: Record<string, string> = {
  PA: "PENDING_AUTHORIZATION", UP: "UNPAID", PC: "PENDING_CAPTURE", RE: "REVERSED", CA: "CAPTURED",
  PJ: "PENDING_ADJUSTMENT", PP: "PARTIAL_PAYMENT", RF: "REFUNDED",
};

/** `status` cu numele intreg (prescurtarea din anexa 3 desfacuta); gol pentru `null`. */
export function statusIntregGp(status: string | null | undefined): string {
  const s = (status ?? "").trim();
  return PRESCURTARI[s] ?? s;
}

/**
 * De unde vine citirea:
 *
 *   nu           pagina de plata e (poate) inca in mainile clientului: nimic nu se inchide
 *   intoarcere   clientul s-a intors in magazin: se inchide ce nu mai e in curs la banca
 *   timp         i-a trecut timpul paginii si al lui 3-D Secure: se inchide tot ce nu e autorizare in curs
 */
export type InchidereGp = "nu" | "intoarcere" | "timp";

/** Ce s-a intors din plata, din cate arata banca: nimic, tot, ori nu stim cat. */
export type IntorsGp = "nimic" | "tot" | "nestiut";

export type CitireGp = {
  stare: StarePlataGp;
  intors: IntorsGp;
  /** PARTIAL_PAYMENT: incasata ori rambursata in parte, nu stim cat. */
  partiala: boolean;
  /** Codul pus pe plata (pentru afisare): `status`, `status/subStatus` ori motivul nostru; gol cand n-are ce spune. */
  motiv: string;
};

export type RezultatCitireGp =
  | { fel: "citita"; citire: CitireGp }
  /** Raspunsul nu ajunge pentru o hotarare: nu se schimba nimic, se intreaba din nou mai tarziu. */
  | { fel: "nelamurit"; mesaj: string };

/** Motivul scris pe un rand a carui blocare a fost anulata la banca inainte sa o vedem incasata. */
export const MOTIV_ANULATA_LA_BANCA_GP = "ANULATA_LA_BANCA";

/**
 * Motivul unui raspuns adus prin adresa (GET) al carui `RESULTTEXT` a sosit cu semnul de inlocuire U+FFFD: diacriticele
 * in Windows-1250 (cum le trimite GPE prin adresa) nu trec de Next, care reface interogarea cererii ca UTF-8 inainte de
 * proxy si de ruta. Octetii semnati de GPE nu se mai pot afla, deci raspunsul nu se poate verifica; nu e insa semnul
 * unui certificat gresit ori al unui raspuns modificat: fara alarma de semnatura, starea o spune serviciul web
 * (`raspuns.ts`, „OCTETI, NU TEXT”). Sta aici, nu in `raspuns.ts`, ca sa-l poata citi si panoul (fara `node:crypto`).
 * Cel mult 120 de semne: atat tine urma platii (`noteazaIntoarcereaGp`).
 */
export const MOTIV_TEXT_STRICAT_PE_DRUM_GP = "RESULTTEXT stricat pe drum (Windows-1250 prin adresa, refacut ca UTF-8 de server): nu se poate verifica";

/**
 * Semnalul (`semnal`) unei plati vazute incasate pe care serviciul web a aratat-o apoi neincasata: banii doar blocati
 * (PENDING_CAPTURE) ori deloc luati. Il scrie serverul (`spuneIncasareNeconfirmata`), il citeste caseta platii.
 */
export const SEMNAL_INCASARE_NECONFIRMATA_GP = "incasare_neconfirmata";

/**
 * Starea si banii unei plati, din `state` + `status` (WS API, anexa 3). `inainte` = starea randului inaintea citirii.
 *
 * ═══ REGULA ═══
 *
 *   CAPTURED          7, 8         platita, nimic intors
 *   PARTIAL_PAYMENT   7, 8, 11, 12 platita, in parte (nu stim cat s-a luat ori s-a intors)
 *   REFUNDED          11, 12       platita, intoarsa toata
 *   PENDING_CAPTURE   4            preautorizata
 *   REVERSED          5, 21        blocarea anulata: respinsa; ori, pe un rand vazut platit, intoarsa toata
 *   PENDING_AUTH.     1            trimisa cat pagina e a clientului, altfel expirata
 *   / UNPAID          2            in_curs (3-D Secure), afara de cazul in care a trecut timpul: expirata
 *                     3            in_curs (autorizarea a plecat la banca clientului): banii pot aparea
 *   UNPAID            6, 13, 14    respinsa (neaprobata, 3-D Secure nereusit, oprita de sistemul antifrauda)
 *                     20, 21       expirata (clientul a renuntat pe pagina bancii; anulata automat de sistem)
 *
 * Pe o plata `UNPAID` inchisa (6, 13, 14, 20, 21) motivul e `UNPAID_<state>` (`codRefuzWsGp`): spune comerciantului
 * DE CE, iar serverul il scrie in `cod_refuz`.
 *
 * Orice alta pereche e `nelamurit`. La fel o citire fara bani pe un rand vazut `platita` ori `preautorizata` fara
 * anulare: banca nu „pierde” bani incasati; se intreaba din nou.
 */
export function citireaStariiGp(
  s: { state: string; status: string | null },
  p: { inchide: InchidereGp; inainte: StarePlataGp },
): RezultatCitireGp {
  const state = /^[0-9]{1,4}$/.test(s.state) ? Number(s.state) : NaN;
  const status = statusIntregGp(s.status);
  const citita = (stare: StarePlataGp, intors: IntorsGp = "nimic", partiala = false, motiv = status): RezultatCitireGp =>
    ({ fel: "citita", citire: { stare, intors, partiala, motiv } });
  const nelamurit = (mesaj: string): RezultatCitireGp => ({ fel: "nelamurit", mesaj });
  if (!Number.isFinite(state)) return nelamurit("state nu e un numar");
  if (!status) return nelamurit("banca n-a spus status-ul platii");
  const eraPlatita = p.inainte === "platita";

  switch (status) {
    case "CAPTURED":
      return state === 7 || state === 8 ? citita("platita") : nelamurit(`CAPTURED cu state ${state}`);
    case "PARTIAL_PAYMENT":
      return [7, 8, 11, 12].includes(state) ? citita("platita", "nestiut", true) : nelamurit(`PARTIAL_PAYMENT cu state ${state}`);
    case "REFUNDED":
      return state === 11 || state === 12 ? citita("platita", "tot") : nelamurit(`REFUNDED cu state ${state}`);
    case "PENDING_CAPTURE":
      if (state !== 4) return nelamurit(`PENDING_CAPTURE cu state ${state}`);
      return eraPlatita ? nelamurit("banca arata blocata o plata vazuta incasata") : citita("preautorizata");
    case "REVERSED":
      if (state !== 5 && state !== 21) return nelamurit(`REVERSED cu state ${state}`);
      return eraPlatita ? citita("platita", "tot") : citita("respinsa", "nimic", false, MOTIV_ANULATA_LA_BANCA_GP);
    case "PENDING_AUTHORIZATION":
    case "UNPAID": {
      if (eraPlatita) return nelamurit(`banca arata ${status} o plata vazuta incasata`);
      if (p.inainte === "preautorizata") return nelamurit(`banca arata ${status} o plata vazuta blocata, fara anulare`);
      if (state === 1) return citita(p.inchide === "nu" ? "trimisa" : "expirata");
      if (state === 2) return citita(p.inchide === "timp" ? "expirata" : "in_curs");
      if (state === 3) return citita("in_curs");
      if (status === "UNPAID") {
        const cod = codRefuzWsGp(status, String(state));
        if (state === 6 || state === 13 || state === 14) return citita("respinsa", "nimic", false, cod);
        if (state === 20 || state === 21) return citita("expirata", "nimic", false, cod);
      }
      return nelamurit(`${status} cu state ${state}`);
    }
    default:
      return nelamurit(`status necunoscut (${status.slice(0, 40)})`);
  }
}

/* ─── Erorile serviciului web ────────────────────────────────────────────── */

/**
 * Ce inseamna o eroare SEMNATA a serviciului web la o intrebare despre o plata (`getPaymentStatus`):
 *
 *   negasita        15: GPE nu cunoaste plata (formularul n-a ajuns la ei)
 *   chei_refuzate   11 (comerciant necunoscut) ori 31 (semnatura noastra gresita): intrerupatorul
 *   fara_serviciu   25: operatia nu e ingaduita contului
 *   nestiut         orice altceva (80 = messageId folosit, 26 si 1000 = tehnic, 1-6 = cererea noastra stricata)
 */
export type SensEroareIntrebareGp = "negasita" | "chei_refuzate" | "fara_serviciu" | "nestiut";

export function sensulEroriiLaIntrebareGp(prcode: number): SensEroareIntrebareGp {
  if (prcode === 15) return "negasita";
  if (prcode === 11 || prcode === 31) return "chei_refuzate";
  if (prcode === 25) return "fara_serviciu";
  return "nestiut";
}

/**
 * Ce inseamna o eroare SEMNATA la rambursare (`processRefund`):
 *
 *   refuz      dovedit ca nu s-a intors nimic: 18 (s-ar intoarce peste suma incasata), 20 (plata nu e intr-o stare
 *              care se poate rambursa), 15 (plata necunoscuta), 25 (neingaduit), 1-6 (cererea noastra), 11 si 31
 *              (datele de semnare; pun si intrerupatorul)
 *   nestiut    80 (messageId deja primit: o cerere cu acelasi id a ajuns la GPE, poate executata), 26, 1000 si orice
 *              altceva
 */
export function sensulEroriiLaRambursareGp(prcode: number): "refuz" | "nestiut" {
  return [1, 2, 3, 4, 5, 6, 11, 15, 18, 20, 25, 31].includes(prcode) ? "refuz" : "nestiut";
}

/* ─── Regula despre bani ──────────────────────────────────────────────────── */

/** Lei -> bani, cu rotunjire (o comanda de 24,13 lei = 2413). */
export function inBani(lei: unknown): number {
  const n = Number(lei);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/**
 * Ce se tine minte dupa o citire noua, peste ce stiam despre banii intorsi. „tot” nu mai scade; „nestiut” nu sterge
 * „tot”; iar „nimic” limpede (CAPTURED) vindeca un „nestiut” ramas dintr-o rambursare cazuta ori dintr-o citire
 * PARTIAL_PAYMENT trecuta (banca arata iar incasarea intreaga).
 */
export function intorsDupaCitireGp(vechi: IntorsGp, citit: IntorsGp): IntorsGp {
  if (vechi === "tot") return "tot";
  return citit;
}

/**
 * Ce stim ca s-a intors din plata (`intors_bani`): 0 = nimic, NULL = nu stim cat, suma = tot. Aceeasi regula o citesc
 * serverul si caseta platii.
 */
export function intorsDin(p: { intors_bani: number | string | null | undefined; suma_bani: number | string }): IntorsGp {
  if (p.intors_bani === null || p.intors_bani === undefined) return "nestiut";
  const v = Number(p.intors_bani);
  if (v === 0) return "nimic";
  return v >= Number(p.suma_bani) ? "tot" : "nestiut";
}

/** Din plata s-au intors TOTI banii: nu mai tine comanda (clientul poate plati din nou). „Nu stim cat” NU e „toti”. */
export function intoarsaToata(p: { stare: string; intors_bani: number | string | null | undefined; suma_bani: number | string }): boolean {
  return p.stare === "platita" && intorsDin(p) === "tot";
}

/** Comanda Edinio, asa cum o vede regula. `null` = stearsa. */
export type ComandaPentruBaniGp = {
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  total: number | string | null;
  gpwebpay_order_id: string | null;
} | null;

export type MotivSemnalGp =
  | "plata_dubla" | "platita_altfel" | "comanda_anulata" | "comanda_stearsa" | "alta_metoda" | "suma_diferita"
  | "plata_partiala" | "numar_contestat";

export type DecizieBaniGp =
  /** Banii au intrat, pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta (intrebare repetata). Nimic. */
  | { fel: "deja_platita" }
  /** Pre-autorizata pe o comanda in regula: banii sunt blocati; comerciantul ii incaseaza din portal. */
  | { fel: "asteapta_incasarea" }
  /** Ceva nu se potriveste: comanda NU se atinge, comerciantul afla. */
  | { fel: "semnaleaza"; motiv: MotivSemnalGp }
  /** Din plata s-au intors bani (ori nu stim cati): NU mai marcheaza singura comanda. */
  | { fel: "bani_intorsi" }
  | { fel: "nimic" };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platitaComanda = (ps: string | null) => ps === "paid" || ps === "refunded";

/**
 * Ce facem cu banii, dupa ce banca spune ca plata a intrat (`platita`) ori ca e pre-autorizata. Pentru celelalte
 * stari: nimic.
 *
 * ═══ HOTARARILE (aceleasi ca la PayU, Viva, ING WebPay si eGenius, cu doua in plus) ═══
 *
 * 1. Suma: ce am semnat noi la pornire fata de totalul comenzii ACUM (o comanda editata dupa pornire are alt total).
 *    Banca nu poate schimba suma semnata, deci nu mai e o a doua comparatie cu „suma bancii”.
 * 2. ⚠ PLATA DUBLA: comanda deja platita printr-o ALTA plata GP webpay. „Dubla” numai cand comanda poarta id-ul altei
 *    plati GP; altfel `platita_altfel`.
 * 3. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA. 4. Alta metoda de plata intre timp: se spune.
 * 5. ⚠⚠ BANII INTORSI NU MAI INCASEAZA O COMANDA: orice ban intors (ori „nu stim cat”) opreste marcarea automata.
 *    Intoarsa TOATA, plata nu mai are ce cere: plata dubla, comanda anulata ori stearsa nu se mai semnaleaza.
 * 6. ⚠ PLATA PARTIALA (PARTIAL_PAYMENT) NU INCHIDE COMANDA: nu stim cat s-a luat; comerciantul afla si hotaraste.
 * 7. ⚠ NUMARUL CONTESTAT (nou): GPE a raspuns semnat, la pornire, ca numarul platii era deja folosit (PRCODE 14).
 *    Starea pe care o da serviciul web pentru numarul acela poate fi a ALTEI plati (alt sistem pe acelasi cont): banii
 *    ei nu marcheaza singuri comanda; comerciantul afla si verifica in portal.
 * 8. PRE-AUTORIZAREA NU E PLATA: banii sunt doar blocati; comerciantul afla ce are de facut.
 */
export function hotarasteBaniiGp(p: {
  stare: StarePlataGp;
  /** Id-ul platii noastre (`MD`). */
  idPlata: string;
  /** Ce am semnat noi la pornirea platii (`AMOUNT`), in bani. */
  sumaCerutaBani: number;
  intors: IntorsGp;
  partiala: boolean;
  numarContestat: boolean;
  comanda: ComandaPentruBaniGp;
}): DecizieBaniGp {
  if (p.stare !== "platita" && p.stare !== "preautorizata") return { fel: "nimic" };
  const intrata = p.stare === "platita";
  if (p.numarContestat) return { fel: "semnaleaza", motiv: "numar_contestat" };

  /* Numai o plata INTRATA poate avea bani intorsi (blocarea se elibereaza, nu se ramburseaza). */
  const toata = intrata && p.intors === "tot";

  const c = p.comanda;
  if (!c) return toata ? { fel: "bani_intorsi" } : { fel: "semnaleaza", motiv: "comanda_stearsa" };

  if (platitaComanda(c.payment_status)) {
    if (c.gpwebpay_order_id && c.gpwebpay_order_id === p.idPlata) return intrata ? { fel: "deja_platita" } : { fel: "nimic" };
    if (toata) return { fel: "bani_intorsi" };
    return { fel: "semnaleaza", motiv: c.gpwebpay_order_id ? "plata_dubla" : "platita_altfel" };
  }
  if (toata) return { fel: "bani_intorsi" };
  if (anulata(c.status)) return { fel: "semnaleaza", motiv: "comanda_anulata" };
  if (c.payment_method !== "gpwebpay") return { fel: "semnaleaza", motiv: "alta_metoda" };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "semnaleaza", motiv: "suma_diferita" };

  if (!intrata) return { fel: "asteapta_incasarea" };
  if (p.partiala) return { fel: "semnaleaza", motiv: "plata_partiala" };
  if (p.intors !== "nimic") return { fel: "bani_intorsi" };
  return { fel: "marcheaza_platita" };
}

/** Dupa cate intrebari la rand fara raspuns nu mai intrebam banca in aceeasi rulare a cronului. */
export const TACERI_LA_RAND_GP = 3;

/** Socoteala tacerilor bancii dintr-o rulare a cronului (ca la eGenius): un raspuns rupe sirul. */
export function socotealaTacerilorGp(prag: number = TACERI_LA_RAND_GP) {
  let laRand = 0;
  return {
    tace(): void { laRand++; },
    raspunde(): void { laRand = 0; },
    oprit(): boolean { return laRand >= prag; },
  };
}

/* ─── Cuvintele pentru panou (cu diacritice) ─────────────────────────────── */

export const ETICHETA_STARE_GP: Record<StarePlataGp, string> = {
  creata: "Se pregătește",
  trimisa: "Clientul are pagina de plată",
  in_curs: "În curs la bancă",
  preautorizata: "Pre-autorizată, de încasat",
  platita: "Plătită",
  respinsa: "Respinsă",
  expirata: "Neterminată",
  eroare: "Nepornită",
};

/** Eticheta unei plati a carei blocare a fost anulata la banca (nu e un refuz al bancii). */
export const ETICHETA_ANULATA_LA_BANCA_GP = "Anulată la bancă";

/** `status`-ul de la banca, in cuvintele comerciantului, cu cuvantul din portal in paranteza. */
export function statusGpInCuvinte(status: string | null | undefined): string {
  const s = statusIntregGp(status);
  switch (s) {
    case "PENDING_AUTHORIZATION": return "plată pornită, încă neautorizată (PENDING_AUTHORIZATION)";
    case "UNPAID": return "neplătită (UNPAID)";
    case "PENDING_CAPTURE": return "pre-autorizată, bani blocați (PENDING_CAPTURE)";
    case "CAPTURED": return "bani încasați (CAPTURED)";
    case "PARTIAL_PAYMENT": return "încasată ori rambursată în parte (PARTIAL_PAYMENT)";
    case "REFUNDED": return "rambursată integral (REFUNDED)";
    case "REVERSED": return "blocare anulată (REVERSED)";
    case "PENDING_ADJUSTMENT": return "în așteptarea sumei finale (PENDING_ADJUSTMENT)";
    default: return s ? `stare necunoscută (${s.slice(0, 40)})` : "stare nespusă de bancă";
  }
}

const CUVINTE_PRCODE: Record<number, string> = {
  1: "un câmp prea lung", 2: "un câmp prea scurt", 3: "un câmp cu conținut greșit", 4: "un câmp gol",
  5: "lipsește un câmp obligatoriu", 6: "un câmp lipsă", 11: "comerciant necunoscut", 14: "număr de plată deja folosit",
  15: "plată negăsită", 16: "suma de autorizat depășește suma plății", 17: "suma de încasat depășește suma autorizată",
  18: "rambursările ar depăși suma încasată", 20: "plata nu e într-o stare potrivită", 25: "operație neîngăduită contului",
  26: "problemă tehnică la centrul de autorizare", 27: "tip de plată greșit", 28: "refuzată în 3-D Secure",
  30: "refuzată de banca clientului", 31: "semnătură greșită", 32: "card expirat", 33: "plata inițială nu a fost autorizată",
  34: "plata inițială nu se poate folosi pentru plăți ulterioare", 35: "sesiunea de plată a expirat",
  37: "card blocat de bancă", 38: "card nesusținut", 39: "card sub observație (prea multe încercări)",
  40: "oprită de sistemul antifraudă", 46: "oprită de analiza tranzacției", 50: "clientul a renunțat",
  80: "messageId deja folosit", 82: "lipsește cheia la bancă", 83: "anulată de banca clientului", 84: "valoare dublă",
  85: "oprită de regulile comerciantului", 200: "banca cere informații suplimentare",
  300: "banca clientului cere autentificare", 1000: "problemă tehnică",
};

/** Starile in care serviciul web spune ca plata e inchisa fara bani (`UNPAID` cu `state` 6, 13, 14, 20, 21), in cuvinte. */
const CUVINTE_REFUZ_WS: Record<string, string> = {
  "6": "neaprobată de bancă",
  "13": "refuzată (autentificarea ori autorizarea nu a reușit)",
  "14": "oprită de sistemul antifraudă",
  "20": "clientul a renunțat pe pagina băncii",
  "21": "anulată automat de bancă",
};

/** Codul pus pe o plata refuzata dupa serviciul web: `<status>_<state>` (de pilda `UNPAID_13`). */
export const codRefuzWsGp = (status: string, state: string): string => `${statusIntregGp(status)}_${state}`;

/** Un cod `GP_<PRCODE>_<SRCODE>`, `UNPAID_<state>` (ori alt motiv pus de noi), in cuvintele comerciantului. */
export function motivGpInCuvinte(motiv: string | null | undefined): string {
  if (!motiv) return "";
  if (motiv === MOTIV_ANULATA_LA_BANCA_GP) return "blocarea a fost anulată la bancă";
  const ws = /^UNPAID_(\d{1,4})$/.exec(motiv);
  if (ws) return `${CUVINTE_REFUZ_WS[ws[1]] ?? "neplătită"} (UNPAID, state ${ws[1]})`;
  const m = /^GP_(\d{1,6})_(\d{1,6})$/.exec(motiv);
  if (m) {
    const pr = Number(m[1]);
    const cuvinte = CUVINTE_PRCODE[pr];
    return cuvinte ? `${cuvinte} (PRCODE ${m[1]}, SRCODE ${m[2]})` : `PRCODE ${m[1]}, SRCODE ${m[2]}`;
  }
  return statusGpInCuvinte(motiv);
}

/** Pentru verificarea legaturii si pentru mesaje: un PRCODE in cuvinte. */
export function prcodeGpInCuvinte(prcode: number): string {
  return CUVINTE_PRCODE[prcode] ?? `cod ${prcode}`;
}

/** Moneda e una singura (lei); o citeste panoul. */
export const MONEDA_PLATILOR_GP = MONEDA_GP;
