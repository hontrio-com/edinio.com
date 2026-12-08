import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  ETICHETA_STARE_EGENIUS, MOTIV_ANULATA_LA_BANCA, STARI_DESCHISE_EGENIUS, STARI_PLATA_EGENIUS, TACERI_LA_RAND_EGENIUS,
  baniDinZecimal, citesteComandaEgenius, citesteInitiereaEgenius, citesteOptiunileEgenius, citesteTranzactiaEgenius,
  citireaComenziiEgenius, eroareaEgenius, esteStareEgenius, hotarasteBaniiEgenius, inBani, intorsDupaCitire,
  refuzEgeniusInCuvinte, socotealaTacerilorEgenius, stareaNegasiteiEgenius, statusEgeniusInCuvinte, toataIntoarsaEgenius,
  treceLaEgenius,
  type CitireEgenius, type ComandaPentruBani, type InchidereEgenius, type StarePlataEgenius,
} from "./stari";

/*
 * Starile eGenius si regula despre bani, fara retea si fara baza. Raspunsurile de aici au forma din referinta bancii
 * („Transaction > Retrieve Order”, versiunea 100): comanda cu totalurile ei si lista tranzactiilor.
 */

const ID = "0b9f6a52-3c1e-4a8d-9f27-5d1c2e7a4b10";
const ALT_ID = "c7d1e2f3-0a4b-4c5d-8e6f-7a8b9c0d1e2f";

type Json = Record<string, unknown>;

/** O tranzactie, cum sta in lista din raspunsul bancii. */
const tx = (type: string, result: string, cod: string, x: { id?: string; amount?: unknown } = {}): Json => ({
  result,
  transaction: { id: x.id ?? "1", type, amount: x.amount ?? 24.13, currency: "RON" },
  response: { gatewayCode: cod },
});

/** Comanda de la banca: 24,13 lei, nimic platit, nicio tranzactie; fiecare proba schimba ce ii trebuie. */
const laBanca = (x: Json = {}): Json => ({
  id: ID, merchant: "TESTEDINIO01", result: "SUCCESS", amount: 24.13, currency: "RON",
  totalAuthorizedAmount: 0, totalCapturedAmount: 0, totalRefundedAmount: 0, transaction: [],
  ...x,
});

const PLATITA: Json = laBanca({
  status: "CAPTURED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13,
  transaction: [tx("PAYMENT", "SUCCESS", "APPROVED")],
});

const comandaDin = (json: unknown) => {
  const r = citesteComandaEgenius(json);
  assert.equal(r.fel, "comanda");
  if (r.fel !== "comanda") throw new Error("necitita");
  return r.comanda;
};

type Inainte = { stare: StarePlataEgenius; incasatBani: number | null };
const NOU: Inainte = { stare: "trimisa", incasatBani: null };
const ERA_PLATITA: Inainte = { stare: "platita", incasatBani: 2413 };

/** Citirea unei comenzi de 24,13 lei cerute; `inchide` si `inainte` dupa proba. */
const citire = (json: unknown, inchide: InchidereEgenius = "nu", inainte: Inainte = NOU) =>
  citireaComenziiEgenius(comandaDin(json), { sumaCerutaBani: 2413, inchide, inainte });

const citita = (x: Partial<CitireEgenius> & Pick<CitireEgenius, "stare">) => ({
  fel: "citita" as const,
  citire: { incasatBani: 0, autorizatBani: 0, intorsBani: 0 as number | null, contestatie: false, contestatBani: null, motiv: "", ...x },
});

const comanda = (x: Partial<NonNullable<ComandaPentruBani>> = {}): ComandaPentruBani => ({
  status: "pending", payment_status: "unpaid", payment_method: "egenius", total: 24.13, egenius_order_id: null, ...x,
});

/** Regula, cu o plata intrata de 24,13 lei pe o comanda in regula; fiecare proba schimba un singur lucru. */
const hotaraste = (x: Partial<Parameters<typeof hotarasteBaniiEgenius>[0]> = {}) => hotarasteBaniiEgenius({
  stare: "platita", idPlata: ID, sumaBancaBani: 2413, monedaBanca: "RON", sumaCerutaBani: 2413, confirmatBani: 2413,
  intorsBani: 0, contestata: false, comanda: comanda(), ...x,
});

/** De la raspunsul bancii la hotarare, pe o plata de 24,13 lei: ce ar face serverul cu citirea. */
function dinRaspuns(json: unknown, c: ComandaPentruBani, inainte: Inainte = NOU) {
  const banca = comandaDin(json);
  const r = citireaComenziiEgenius(banca, { sumaCerutaBani: 2413, inchide: "nu", inainte });
  assert.equal(r.fel, "citita");
  if (r.fel !== "citita") throw new Error("nelamurit");
  const stare = treceLaEgenius(inainte.stare, r.citire.stare);
  return hotarasteBaniiEgenius({
    stare, idPlata: ID, sumaBancaBani: banca.sumaBani, monedaBanca: banca.moneda, sumaCerutaBani: 2413,
    confirmatBani: stare === "platita" ? r.citire.incasatBani : r.citire.autorizatBani,
    intorsBani: r.citire.intorsBani, contestata: r.citire.contestatie, comanda: c,
  });
}

describe("⚠⚠ banii intorsi nu mai incaseaza o comanda: anulata -> platita -> rambursata -> reactivata", () => {
  /*
   * Sirul care a muscat la PayU (05.12.2026): comerciantul isi intoarce banii din portalul bancii (ori din caseta
   * platii), iar comanda, reactivata mai tarziu, nu are voie sa fie marcata platita de plata intoarsa.
   */
  const anulata = comanda({ status: "cancelled" });
  const reactivata = comanda();
  const rambursata = laBanca({
    status: "REFUNDED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13, totalRefundedAmount: 24.13,
    transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("REFUND", "SUCCESS", "APPROVED", { id: "edn-r-1" })],
  });

  test("1. plata intra pe o comanda anulata: comanda nu se marcheaza, comerciantul afla", () => {
    assert.deepEqual(dinRaspuns(PLATITA, anulata), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });

  test("2. comerciantul ramburseaza TOT: plata nu mai cere nimic", () => {
    assert.deepEqual(citire(rambursata, "nu", ERA_PLATITA), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 2413 }));
    assert.deepEqual(dinRaspuns(rambursata, anulata, ERA_PLATITA), { fel: "bani_intorsi" });
  });

  test("3. ⚠⚠ comanda e reactivata: plata rambursata NU o mai marcheaza platita", () => {
    assert.deepEqual(dinRaspuns(rambursata, reactivata, ERA_PLATITA), { fel: "bani_intorsi" });
  });

  test("la fel dupa o ANULARE la banca (totalul luat cade la zero, `amount` poate fi zero)", () => {
    const anulataLaBanca = laBanca({
      status: "CANCELLED", amount: 0,
      transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("VOID_PAYMENT", "SUCCESS", "APPROVED", { id: "2" })],
    });
    assert.deepEqual(citire(anulataLaBanca, "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: 2413 }));
    assert.deepEqual(dinRaspuns(anulataLaBanca, reactivata, ERA_PLATITA), { fel: "bani_intorsi" });
    assert.deepEqual(dinRaspuns(anulataLaBanca, anulata, ERA_PLATITA), { fel: "bani_intorsi" });
  });

  test("o rambursare PARTIALA opreste si ea marcarea automata", () => {
    const partiala = laBanca({
      status: "PARTIALLY_REFUNDED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13, totalRefundedAmount: 5,
      transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("REFUND", "SUCCESS", "APPROVED", { id: "r1", amount: 5 })],
    });
    assert.deepEqual(dinRaspuns(partiala, reactivata, ERA_PLATITA), { fel: "bani_intorsi" });
    /* Cat comanda e anulata, plata mai tine bani: comerciantul afla ca are o plata pe o comanda anulata. */
    assert.deepEqual(dinRaspuns(partiala, anulata, ERA_PLATITA), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });

  test("„nu stim cat s-a intors” opreste marcarea la fel ca o suma", () => {
    const inCurs = laBanca({
      status: "REFUND_REQUESTED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13,
      transaction: [tx("PAYMENT", "SUCCESS", "APPROVED")],
    });
    assert.deepEqual(dinRaspuns(inCurs, reactivata, ERA_PLATITA), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ intorsBani: null }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ intorsBani: Number.NaN }), { fel: "bani_intorsi" });
  });

  test("⚠ o rambursare inceputa si CAZUTA: „nu stim cat” se vindeca la zero, iar plata buna se leaga din nou", () => {
    const cuRambursarea = (result: string, cod: string) => laBanca({
      status: "CAPTURED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13,
      transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("REFUND", result, cod, { id: "edn-r-1" })],
    });
    const inCurs = cuRambursarea("PENDING", "PENDING");
    const cazuta = cuRambursarea("FAILURE", "DECLINED");
    /* Ce tine minte randul, citire dupa citire: nimic intors, apoi „nu stim cat”, apoi din nou nimic. */
    let tinut: number | null = 0;
    for (const [raspuns, asteptat] of [[inCurs, null], [inCurs, null], [cazuta, 0], [cazuta, 0]] as const) {
      const r = citire(raspuns, "nu", ERA_PLATITA);
      assert.equal(r.fel, "citita");
      if (r.fel !== "citita") return;
      const nou = intorsDupaCitire(tinut, r.citire.intorsBani);
      if (nou !== "neschimbat") tinut = nou;
      assert.equal(tinut, asteptat);
    }
    assert.deepEqual(dinRaspuns(inCurs, reactivata, ERA_PLATITA), { fel: "bani_intorsi" });
    assert.deepEqual(dinRaspuns(cazuta, reactivata, ERA_PLATITA), { fel: "marcheaza_platita" });
  });

  test("fara bani intorsi, aceeasi comanda reactivata SE marcheaza (garda nu opreste plata buna)", () => {
    assert.deepEqual(dinRaspuns(PLATITA, reactivata, ERA_PLATITA), { fel: "marcheaza_platita" });
  });
});

describe("sumele bancii, in bani", () => {
  test("zecimale cu punct, ca numar ori ca sir", () => {
    const cazuri: Array<[unknown, number | null]> = [
      [24.13, 2413], ["24.13", 2413], ["24.1", 2410], [24.1, 2410], ["24", 2400], [24, 2400], [0, 0], ["0", 0], ["0.00", 0],
      ["123.60", 12360], ["123.600", 12360], [" 5.05 ", 505], ["0.01", 1], [1234567.89, 123456789],
    ];
    for (const [v, bani] of cazuri) assert.equal(baniDinZecimal(v), bani, `valoarea ${JSON.stringify(v)}`);
  });

  test("⚠ ce nu e o suma limpede e `null`, nu zero", () => {
    const rele: unknown[] = [
      null, undefined, "", " ", "abc", "24,13", "-1", -1, "1e3", "24.", ".5", "24.135", 24.135, "0.001", "24.1234",
      Number.NaN, Number.POSITIVE_INFINITY, true, {}, [], ["24.13"], "12345678901234", "+5", "5 lei", "0x10",
      /* Patru zecimale nu sunt o suma a bancii (referinta: cel mult trei), nici cand a treia e zero: a patra s-ar pierde. */
      "24.1301", "24.1300", "24.0001", 24.0001, "0.0001",
    ];
    for (const v of rele) assert.equal(baniDinZecimal(v), null, `valoarea ${JSON.stringify(v)}`);
  });

  test("leii comenzii, in bani, cu rotunjire", () => {
    assert.equal(inBani(24.13), 2413);
    assert.equal(inBani("24.13"), 2413);
    assert.equal(inBani(0.1 + 0.2), 30);
    assert.equal(inBani(1.005), 100);
    /* Produsul cade putin SUB un intreg (19,99 * 100 = 1998,999...): taiat in loc de rotunjit, ar lipsi un ban. */
    assert.equal(inBani(19.99), 1999);
    assert.equal(inBani(0.29), 29);
    assert.equal(inBani(1.15), 115);
    assert.equal(inBani(4.35), 435);
    assert.equal(inBani("0.57"), 57);
    assert.equal(inBani(null), 0);
    assert.ok(Number.isNaN(inBani("abc")));
    assert.ok(Number.isNaN(inBani(undefined)));
  });
});

describe("starile si trecerea dintr-una in alta", () => {
  test("lista starilor si cele deschise", () => {
    assert.deepEqual([...STARI_PLATA_EGENIUS], ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"]);
    assert.deepEqual([...STARI_DESCHISE_EGENIUS], ["creata", "trimisa", "in_curs", "preautorizata"]);
    for (const s of STARI_PLATA_EGENIUS) assert.ok(esteStareEgenius(s));
    for (const v of ["", "PLATITA", "paid", null, undefined, 5, {}]) assert.equal(esteStareEgenius(v), false);
  });

  test("tabelul intreg: starea de acum (rand) dupa o citire care spune alta (coloana)", () => {
    const ordine: StarePlataEgenius[] = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];
    /* Coloanele sunt in aceeasi ordine ca `ordine`. */
    const tabel: Record<StarePlataEgenius, StarePlataEgenius[]> = {
      creata: ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"],
      trimisa: ["trimisa", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "trimisa"],
      in_curs: ["in_curs", "in_curs", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "in_curs"],
      preautorizata: ["preautorizata", "preautorizata", "preautorizata", "preautorizata", "platita", "respinsa", "preautorizata", "preautorizata"],
      platita: ["platita", "platita", "platita", "platita", "platita", "platita", "platita", "platita"],
      respinsa: ["respinsa", "respinsa", "respinsa", "preautorizata", "platita", "respinsa", "respinsa", "respinsa"],
      expirata: ["expirata", "expirata", "expirata", "preautorizata", "platita", "respinsa", "expirata", "expirata"],
      eroare: ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"],
    };
    for (const curenta of ordine) {
      ordine.forEach((noua, i) => {
        assert.equal(treceLaEgenius(curenta, noua), tabel[curenta][i], `${curenta} + ${noua}`);
      });
    }
  });

  test("⚠ `platita` nu se mai pierde, iar banii blocati nu se pierd fara o anulare", () => {
    for (const s of STARI_PLATA_EGENIUS) {
      assert.equal(treceLaEgenius("platita", s), "platita");
      assert.equal(treceLaEgenius(s, "platita"), "platita");
    }
    assert.equal(treceLaEgenius("preautorizata", "expirata"), "preautorizata");
    assert.equal(treceLaEgenius("preautorizata", "trimisa"), "preautorizata");
    assert.equal(treceLaEgenius("preautorizata", "respinsa"), "respinsa");
  });
});

describe("raspunsul bancii, citit camp cu camp", () => {
  test("comanda platita: totalurile, starea, ecourile si tranzactiile", () => {
    assert.deepEqual(comandaDin(PLATITA), {
      id: ID, comerciant: "TESTEDINIO01", status: "CAPTURED", sumaBani: 2413, moneda: "RON",
      autorizatBani: 2413, incasatBani: 2413, rambursatBani: 0, areContestatie: false, contestatBani: null,
      tranzactii: [{ id: "1", tip: "PAYMENT", rezultat: "SUCCESS", cod: "APPROVED", sumaBani: 2413 }],
      tranzactiiNecitite: false,
    });
  });

  test("totalurile ca siruri se citesc la fel", () => {
    const c = comandaDin(laBanca({ totalAuthorizedAmount: "24.13", totalCapturedAmount: "24.13", totalRefundedAmount: "0.00", amount: "24.13" }));
    assert.deepEqual([c.autorizatBani, c.incasatBani, c.rambursatBani, c.sumaBani], [2413, 2413, 0, 2413]);
  });

  test("campurile lipsa raman goale ori `null`, nu inventate", () => {
    const c = comandaDin({ id: ID });
    assert.deepEqual(c, {
      id: ID, comerciant: "", status: "", sumaBani: null, moneda: "", autorizatBani: null, incasatBani: null, rambursatBani: null,
      areContestatie: false, contestatBani: null, tranzactii: [], tranzactiiNecitite: true,
    });
  });

  test("lista tranzactiilor: lipsa ori cu un element stricat = necitita", () => {
    assert.equal(comandaDin(laBanca({ transaction: undefined })).tranzactiiNecitite, true);
    assert.equal(comandaDin(laBanca({ transaction: "nimic" })).tranzactiiNecitite, true);
    assert.equal(comandaDin(laBanca({ transaction: {} })).tranzactiiNecitite, true);
    const c = comandaDin(laBanca({ transaction: [tx("PAYMENT", "FAILURE", "DECLINED"), "stricat", null] }));
    assert.equal(c.tranzactiiNecitite, true);
    assert.equal(c.tranzactii.length, 1);
    assert.equal(comandaDin(laBanca({ transaction: [] })).tranzactiiNecitite, false);
  });

  test("o tranzactie fara campuri se citeste goala", () => {
    const c = comandaDin(laBanca({ transaction: [{}] }));
    assert.deepEqual(c.tranzactii, [{ id: "", tip: "", rezultat: "", cod: "", sumaBani: null }]);
    assert.equal(c.tranzactiiNecitite, false);
  });

  test("contestatia: din `status`, dintr-o tranzactie, ori din `chargeback` cu suma", () => {
    const c = (x: Json) => comandaDin({ ...PLATITA, ...x });
    assert.equal(c({}).areContestatie, false);
    assert.equal(c({ status: "DISPUTED" }).areContestatie, true);
    assert.equal(c({ status: "CHARGEBACK_PROCESSED" }).areContestatie, true);
    assert.deepEqual([c({ chargeback: { amount: 24.13, currency: "RON" } }).areContestatie, c({ chargeback: { amount: 24.13 } }).contestatBani], [true, 2413]);
    /* Zero spus limpede nu e contestatie; o suma lipsa ori necitibila se socoteste (prudent). */
    assert.equal(c({ chargeback: { amount: 0, currency: "RON" } }).areContestatie, false);
    assert.equal(c({ chargeback: { amount: "0.00" } }).areContestatie, false);
    assert.equal(c({ chargeback: {} }).areContestatie, true);
    assert.equal(c({ chargeback: { amount: "multi" } }).areContestatie, true);
    assert.equal(c({ chargeback: "da" }).areContestatie, false);
    assert.equal(c({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("CHARGEBACK", "SUCCESS", "APPROVED", { id: "cb" })] }).areContestatie, true);
    assert.equal(c({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("CHARGEBACK", "PENDING", "PENDING", { id: "cb" })] }).areContestatie, true);
    assert.equal(c({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("CHARGEBACK", "FAILURE", "DECLINED", { id: "cb" })] }).areContestatie, false);
  });

  test("eroarea bancii se recunoaste dupa `result` ori dupa obiectul `error`", () => {
    const e = { error: { cause: "INVALID_REQUEST", explanation: "Unable to find order", field: "orderId", validationType: "INVALID", supportCode: "S1" }, result: "ERROR" };
    assert.deepEqual(eroareaEgenius(e), { cauza: "INVALID_REQUEST", explicatie: "Unable to find order", camp: "orderId", tipValidare: "INVALID", codSuport: "S1" });
    assert.deepEqual(eroareaEgenius({ result: "ERROR" }), { cauza: "", explicatie: "", camp: "", tipValidare: "", codSuport: "" });
    assert.deepEqual(eroareaEgenius({ error: { cause: "SERVER_BUSY" } }), { cauza: "SERVER_BUSY", explicatie: "", camp: "", tipValidare: "", codSuport: "" });
    assert.equal(eroareaEgenius({ result: "SUCCESS" }), null);
    assert.equal(eroareaEgenius({ result: "FAILURE", error: "text" }), null);
    for (const v of [null, undefined, "", "ERROR", 5, []]) assert.equal(eroareaEgenius(v), null);
    assert.deepEqual(citesteComandaEgenius(e), { fel: "eroare", eroare: eroareaEgenius(e) });
    assert.equal(eroareaEgenius({ error: { explanation: "x".repeat(500) } })?.explicatie.length, 300);
  });

  test("textele bancii se citesc fara spatiile de pe margini, iar un numar se citeste ca text", () => {
    const c = comandaDin(laBanca({
      id: ` ${ID} `, merchant: " TESTEDINIO01 ", status: " CAPTURED ", currency: " RON ",
      totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13,
      transaction: [{ result: " SUCCESS ", transaction: { id: 7, type: " PAYMENT ", amount: 24.13 }, response: { gatewayCode: " APPROVED " } }],
    }));
    assert.deepEqual([c.id, c.comerciant, c.status, c.moneda], [ID, "TESTEDINIO01", "CAPTURED", "RON"]);
    assert.deepEqual(c.tranzactii.map((t) => [t.id, t.tip, t.rezultat, t.cod]), [["7", "PAYMENT", "SUCCESS", "APPROVED"]]);
    /* Codul de suport il cere banca la telefon: ca numar ori ca sir, ajunge la comerciant la fel. */
    assert.equal(eroareaEgenius({ result: "ERROR", error: { cause: "SERVER_FAILED", supportCode: 9031724 } })?.codSuport, "9031724");
  });

  test("ce nu e o comanda nu se citeste", () => {
    for (const v of [null, undefined, "", "OK", 5, [], [PLATITA]]) assert.equal(citesteComandaEgenius(v).fel, "necitibil");
    assert.deepEqual(citesteComandaEgenius({ result: "SUCCESS", totalCapturedAmount: 24.13 }), { fel: "necitibil", mesaj: "raspunsul nu poarta id-ul comenzii" });
    assert.equal(citesteComandaEgenius({ id: "" }).fel, "necitibil");
    assert.equal(citesteComandaEgenius({ id: {} }).fel, "necitibil");
  });
});

describe("raspunsul la pornire, la rambursare si la intrebarea despre cont", () => {
  const SESIUNE = "SESSION0002776555632E1234567890";

  test("pornirea: sesiunea si indicatorul", () => {
    assert.deepEqual(
      citesteInitiereaEgenius({ result: "SUCCESS", merchant: "TESTEDINIO01", session: { id: SESIUNE, updateStatus: "SUCCESS", version: "abc1234567" }, successIndicator: "a1b2c3d4e5f60718" }),
      { fel: "creata", sessionId: SESIUNE, indicator: "a1b2c3d4e5f60718" },
    );
  });

  test("sesiunea se citeste fara spatiile de pe margini", () => {
    assert.deepEqual(citesteInitiereaEgenius({ result: "SUCCESS", session: { id: ` ${SESIUNE} ` } }), { fel: "creata", sessionId: SESIUNE, indicator: null });
  });

  test("fara indicator (ori cu unul ciudat) plata porneste tot", () => {
    for (const ind of [undefined, null, "", "scurt", "cu spatiu in el", 123456789012, "x".repeat(200), "diacrită-lungă"]) {
      assert.deepEqual(citesteInitiereaEgenius({ result: "SUCCESS", session: { id: SESIUNE }, successIndicator: ind }), { fel: "creata", sessionId: SESIUNE, indicator: null });
    }
  });

  test("⚠ fara o sesiune cu forma asteptata nu exista pornire", () => {
    for (const session of [undefined, null, {}, { id: "" }, { id: "scurta" }, { id: `${SESIUNE}"onload="x` }, { id: "<script>alert(1)</script>xxxxxxxx" }, { id: "x".repeat(65) }, { id: 12345678901234567890 }, SESIUNE]) {
      assert.equal(citesteInitiereaEgenius({ result: "SUCCESS", session }).fel, "necitibil", JSON.stringify(session));
    }
  });

  test("pornirea: orice rezultat in afara de SUCCESS nu e o pornire", () => {
    for (const result of ["FAILURE", "PENDING", "UNKNOWN", "", undefined, "success"]) {
      assert.equal(citesteInitiereaEgenius({ result, session: { id: SESIUNE } }).fel, "necitibil", String(result));
    }
    assert.equal(citesteInitiereaEgenius({ result: "ERROR", error: { cause: "INVALID_REQUEST" }, session: { id: SESIUNE } }).fel, "eroare");
    for (const v of [null, "", [], 7]) assert.equal(citesteInitiereaEgenius(v).fel, "necitibil");
  });

  test("rambursarea: rezultatul, codul si totalul intors", () => {
    assert.deepEqual(
      citesteTranzactiaEgenius({ result: "SUCCESS", response: { gatewayCode: "APPROVED" }, order: { totalRefundedAmount: 24.13, totalCapturedAmount: 24.13 }, transaction: { type: "REFUND" } }),
      { fel: "tranzactie", rezultat: "SUCCESS", cod: "APPROVED", rambursatBani: 2413 },
    );
    assert.deepEqual(citesteTranzactiaEgenius({ result: "FAILURE", response: { gatewayCode: "DECLINED" } }), { fel: "tranzactie", rezultat: "FAILURE", cod: "DECLINED", rambursatBani: null });
    assert.deepEqual(citesteTranzactiaEgenius({ result: "PENDING" }), { fel: "tranzactie", rezultat: "PENDING", cod: "", rambursatBani: null });
    assert.equal(citesteTranzactiaEgenius({ result: "ERROR", error: { cause: "INVALID_REQUEST" } }).fel, "eroare");
    assert.equal(citesteTranzactiaEgenius({ response: { gatewayCode: "APPROVED" } }).fel, "necitibil");
    for (const v of [null, "", [], 7]) assert.equal(citesteTranzactiaEgenius(v).fel, "necitibil");
  });

  test("felurile de tranzactie ingaduite contului", () => {
    const optiuni = (ops: unknown) => citesteOptiunileEgenius({ result: "SUCCESS", merchant: "TESTEDINIO01", supportedPaymentOperations: ops });
    assert.deepEqual(optiuni([{ supportedPaymentOperation: "AUTHORIZE" }, { supportedPaymentOperation: "PURCHASE" }]), { fel: "optiuni", comerciant: "TESTEDINIO01", operatii: ["PURCHASE", "AUTHORIZE"] });
    assert.deepEqual(optiuni([{ supportedPaymentOperation: "AUTHORIZE" }]), { fel: "optiuni", comerciant: "TESTEDINIO01", operatii: ["AUTHORIZE"] });
    assert.deepEqual(optiuni([{ supportedPaymentOperation: "PURCHASE" }, { supportedPaymentOperation: "VERIFY" }, "x", null]), { fel: "optiuni", comerciant: "TESTEDINIO01", operatii: ["PURCHASE"] });
    /* Banca n-a spus (lipsa, lista goala, numai cuvinte necunoscute): `null`, nu „niciunul”. */
    for (const ops of [undefined, null, [], [{ supportedPaymentOperation: "VERIFY" }], "PURCHASE", { supportedPaymentOperation: "PURCHASE" }]) {
      assert.deepEqual(optiuni(ops), { fel: "optiuni", comerciant: "TESTEDINIO01", operatii: null });
    }
    assert.equal(citesteOptiunileEgenius({ result: "ERROR", error: { cause: "INVALID_REQUEST" } }).fel, "eroare");
    assert.equal(citesteOptiunileEgenius({ result: "FAILURE" }).fel, "necitibil");
    assert.equal(citesteOptiunileEgenius({ merchant: "TESTEDINIO01" }).fel, "necitibil");
    for (const v of [null, "", [], 7]) assert.equal(citesteOptiunileEgenius(v).fel, "necitibil");
  });
});

describe("citirea comenzii: bani luati", () => {
  test("platita: banii luati, nimic intors", () => {
    assert.deepEqual(citire(PLATITA), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
    assert.deepEqual(citire(PLATITA, "intoarcere"), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
    assert.deepEqual(citire(PLATITA, "timp"), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
  });

  test("⚠⚠ banii se citesc din totaluri: `status` lipsa, necunoscut ori contrar nu schimba nimic", () => {
    for (const status of [undefined, "", "DISBURSED", "FUNDING", "ALTCEVA_NOU", "FAILED", "AUTHENTICATED"]) {
      const r = citire({ ...PLATITA, status });
      assert.deepEqual(r, citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }), String(status));
    }
  });

  test("pre-autorizare incasata din portal (AUTHORIZATION + CAPTURE)", () => {
    const r = citire(laBanca({
      status: "CAPTURED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13,
      transaction: [tx("AUTHORIZATION", "SUCCESS", "APPROVED"), tx("CAPTURE", "SUCCESS", "APPROVED", { id: "2" })],
    }), "nu", { stare: "preautorizata", incasatBani: null });
    assert.deepEqual(r, citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
  });

  test("incasare partiala: se vede cat s-a luat", () => {
    const r = citire(laBanca({
      status: "PARTIALLY_CAPTURED", totalAuthorizedAmount: 24.13, totalCapturedAmount: 10,
      transaction: [tx("AUTHORIZATION", "SUCCESS", "APPROVED"), tx("CAPTURE", "SUCCESS", "APPROVED", { id: "2", amount: 10 })],
    }));
    assert.deepEqual(r, citita({ stare: "platita", incasatBani: 1000, autorizatBani: 2413 }));
  });

  test("bani intorsi: cat spune `totalRefundedAmount`", () => {
    const cu = (totalRefundedAmount: number, status: string) => citire({
      ...PLATITA, status, totalRefundedAmount,
      transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("REFUND", "SUCCESS", "APPROVED", { id: "r", amount: totalRefundedAmount })],
    });
    assert.deepEqual(cu(5, "PARTIALLY_REFUNDED"), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 500 }));
    assert.deepEqual(cu(24.13, "REFUNDED"), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 2413 }));
    assert.deepEqual(cu(30, "EXCESSIVELY_REFUNDED"), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 3000 }));
  });

  test("⚠⚠ rambursari REUSITE in lista pe care totalul nu le cuprinde (inca): nu stim cat s-a intors", () => {
    const cu = (totalRefundedAmount: number, ...t: Json[]) => citire({ ...PLATITA, totalRefundedAmount, transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), ...t] });
    const nuStim = citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: null });
    const stim = (intorsBani: number) => citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani });
    const r = (id: string, amount: unknown, result = "SUCCESS") => tx("REFUND", result, result === "SUCCESS" ? "APPROVED" : "DECLINED", { id, amount });
    const anulare = (amount: unknown, result = "SUCCESS") => tx("VOID_REFUND", result, result === "SUCCESS" ? "APPROVED" : "DECLINED", { id: "v", amount });
    /* Lista are rambursarea, totalul inca nu. */
    assert.deepEqual(cu(0, r("r1", 5)), nuStim);
    assert.deepEqual(cu(5, r("r1", 5), r("r2", 3)), nuStim);
    /* Cu un ban peste total e tot „nu stim”; exact totalul, ori sub el, e limpede. */
    assert.deepEqual(cu(4.99, r("r1", 5)), nuStim);
    assert.deepEqual(cu(5, r("r1", 5)), stim(500));
    assert.deepEqual(cu(8, r("r1", 5), r("r2", 3)), stim(800));
    assert.deepEqual(cu(8, r("r1", 5)), stim(800));
    /* O rambursare reusita cu suma necitibila nu se poate aduna. */
    assert.deepEqual(cu(5, r("r1", "cinci")), nuStim);
    /* Cele cazute nu se aduna. */
    assert.deepEqual(cu(0, r("r1", 5, "FAILURE")), stim(0));
    assert.deepEqual(cu(5, r("r1", 5), r("r2", 3, "FAILURE")), stim(500));
    /* O rambursare anulata apoi (`VOID_REFUND` reusit) se scade; o anulare cazuta ori cu suma necitibila, nu. */
    assert.deepEqual(cu(0, r("r1", 5), anulare(5)), stim(0));
    assert.deepEqual(cu(0, r("r1", 5), anulare(5, "FAILURE")), nuStim);
    assert.deepEqual(cu(0, r("r1", 5), anulare("x")), nuStim);
    assert.deepEqual(cu(3, r("r1", 5), r("r2", 3), anulare(5)), stim(300));
  });

  test("⚠ o rambursare ori o anulare IN CURS = nu stim cat s-a intors", () => {
    const cu = (t: Json, status = "CAPTURED") => citire({ ...PLATITA, status, transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), t] });
    const nuStim = citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: null });
    assert.deepEqual(cu(tx("REFUND", "PENDING", "PENDING", { id: "r" })), nuStim);
    assert.deepEqual(cu(tx("REFUND", "UNKNOWN", "UNKNOWN", { id: "r" })), nuStim);
    assert.deepEqual(cu(tx("REFUND", "SUCCESS", "SUBMITTED", { id: "r" })), nuStim);
    assert.deepEqual(cu(tx("REFUND", "", "", { id: "r" })), nuStim);
    assert.deepEqual(cu(tx("REFUND_REQUEST", "PENDING", "PENDING", { id: "r" })), nuStim);
    assert.deepEqual(cu(tx("VOID_PAYMENT", "PENDING", "PENDING", { id: "v" })), nuStim);
    assert.deepEqual(cu(tx("VOID_CAPTURE", "UNKNOWN", "UNKNOWN", { id: "v" })), nuStim);
    assert.deepEqual(citire({ ...PLATITA, status: "REFUND_REQUESTED" }), nuStim);
    /* O cerere de rambursare primita, fara `status` din care sa se vada daca mai e deschisa. */
    assert.deepEqual(cu(tx("REFUND_REQUEST", "SUCCESS", "APPROVED", { id: "r" }), ""), nuStim);
  });

  test("o rambursare CAZUTA ori o cerere inchisa nu ascund nimic: ramane ce spune totalul", () => {
    const cu = (t: Json, status = "CAPTURED") => citire({ ...PLATITA, status, transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), t] });
    const nimic = citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 0 });
    assert.deepEqual(cu(tx("REFUND", "FAILURE", "DECLINED", { id: "r" })), nimic);
    assert.deepEqual(cu(tx("REFUND_REQUEST", "SUCCESS", "APPROVED", { id: "r" }), "CAPTURED"), nimic);
    assert.deepEqual(cu(tx("REFUND_REQUEST", "FAILURE", "DECLINED", { id: "r" }), ""), nimic);
    assert.deepEqual(cu(tx("VOID_REFUND", "SUCCESS", "APPROVED", { id: "v" })), nimic);
    /* O autentificare ori o plata inca nehotarata nu e o intoarcere de bani. */
    assert.deepEqual(cu(tx("AUTHENTICATION", "PENDING", "AUTHENTICATION_IN_PROGRESS", { id: "a" })), nimic);
    assert.deepEqual(cu(tx("PAYMENT", "PENDING", "PENDING", { id: "p2" })), nimic);
  });

  test("⚠ totalul luat a SCAZUT fata de cel vazut (o incasare anulata): nu stim cat s-a intors", () => {
    const zece = { ...PLATITA, totalCapturedAmount: 10 };
    assert.deepEqual(citire(zece, "nu", ERA_PLATITA), citita({ stare: "platita", incasatBani: 1000, autorizatBani: 2413, intorsBani: null }));
    /* Acelasi total, ori unul mai mare, nu e o scadere. */
    assert.deepEqual(citire(PLATITA, "nu", ERA_PLATITA), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
    assert.deepEqual(citire(PLATITA, "nu", { stare: "platita", incasatBani: 1000 }), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413 }));
    /* Un rand care nu era platit (ori fara total tinut minte) nu are cu ce compara. */
    assert.deepEqual(citire(zece, "nu", { stare: "preautorizata", incasatBani: 2413 }), citita({ stare: "platita", incasatBani: 1000, autorizatBani: 2413 }));
    assert.deepEqual(citire(zece, "nu", { stare: "platita", incasatBani: null }), citita({ stare: "platita", incasatBani: 1000, autorizatBani: 2413 }));
  });

  test("lista tranzactiilor necitibila, cu bani luati: platita, dar nu stim daca s-a intors ceva", () => {
    assert.deepEqual(citire({ ...PLATITA, transaction: undefined }), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: null }));
    assert.deepEqual(citire({ ...PLATITA, transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), 5] }), citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: null }));
  });

  test("contestatia trece mai departe cu suma ei, fara sa schimbe banii intorsi", () => {
    assert.deepEqual(
      citire({ ...PLATITA, status: "DISPUTED", chargeback: { amount: 24.13, currency: "RON" } }),
      citita({ stare: "platita", incasatBani: 2413, autorizatBani: 2413, intorsBani: 0, contestatie: true, contestatBani: 2413 }),
    );
  });
});

describe("citirea comenzii: banii luati au disparut", () => {
  test("⚠ randul era platit si banca nu mai arata nimic luat, cu anulare vizibila: s-au intors toti", () => {
    const cuStatus = laBanca({ status: "CANCELLED", transaction: [tx("PAYMENT", "SUCCESS", "APPROVED")] });
    const cuTranzactie = laBanca({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("VOID_PAYMENT", "SUCCESS", "APPROVED", { id: "v" })] });
    assert.deepEqual(citire(cuStatus, "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: 2413 }));
    assert.deepEqual(citire(cuTranzactie, "timp", ERA_PLATITA), citita({ stare: "platita", intorsBani: 2413 }));
    /* Suma intoarsa e cea LUATA (cel mai mare total vazut), nu cea ceruta. */
    assert.deepEqual(citire(cuStatus, "nu", { stare: "platita", incasatBani: 1000 }), citita({ stare: "platita", intorsBani: 1000 }));
    /* Fara un total tinut minte, suma ceruta. */
    assert.deepEqual(citire(cuStatus, "nu", { stare: "platita", incasatBani: null }), citita({ stare: "platita", intorsBani: 2413 }));
    assert.deepEqual(citire(cuStatus, "nu", { stare: "platita", incasatBani: 0 }), citita({ stare: "platita", intorsBani: 2413 }));
    /* Banii mai sunt blocati (incasarea anulata, autorizarea ramasa): tot plecati de la noi. */
    assert.deepEqual(
      citire(laBanca({ status: "AUTHORIZED", totalAuthorizedAmount: 24.13, transaction: [tx("AUTHORIZATION", "SUCCESS", "APPROVED"), tx("CAPTURE", "SUCCESS", "APPROVED", { id: "2" }), tx("VOID_CAPTURE", "SUCCESS", "APPROVED", { id: "3" })] }), "nu", ERA_PLATITA),
      citita({ stare: "platita", autorizatBani: 2413, intorsBani: 2413 }),
    );
  });

  test("⚠ fara nicio anulare vizibila: banii nu mai sunt, dar nu stim cati s-au intors", () => {
    assert.deepEqual(citire(laBanca({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED")] }), "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: null }));
    assert.deepEqual(citire(laBanca(), "timp", ERA_PLATITA), citita({ stare: "platita", intorsBani: null }));
    assert.deepEqual(citire(laBanca({ transaction: undefined }), "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: null }));
    /* O anulare alaturi de bani intorsi care nu se leaga de nimic luat: tot nu stim. */
    assert.deepEqual(citire(laBanca({ status: "CANCELLED", totalRefundedAmount: 5 }), "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: null }));
    /* O anulare inca nehotarata nu e o anulare. */
    assert.deepEqual(citire(laBanca({ transaction: [tx("VOID_PAYMENT", "PENDING", "PENDING", { id: "v" })] }), "nu", ERA_PLATITA), citita({ stare: "platita", intorsBani: null }));
  });

  test("bani intorsi fara bani luati, pe un rand care n-a fost platit: se contrazice", () => {
    for (const inchide of ["nu", "intoarcere", "timp"] as const) {
      assert.deepEqual(citire(laBanca({ totalRefundedAmount: 5 }), inchide), { fel: "nelamurit", mesaj: "banca arata bani intorsi fara bani luati" });
    }
  });
});

describe("citirea comenzii: fara totaluri nu se hotaraste nimic", () => {
  test("fiecare total lipsa ori necitibil = nelamurit", () => {
    for (const camp of ["totalAuthorizedAmount", "totalCapturedAmount", "totalRefundedAmount"]) {
      for (const v of [undefined, null, "", "abc", "24,13", -1, "24.135"]) {
        const r = citire({ ...PLATITA, [camp]: v }, "timp", ERA_PLATITA);
        assert.deepEqual(r, { fel: "nelamurit", mesaj: "totalurile comenzii lipsesc ori nu se pot citi" }, `${camp} = ${JSON.stringify(v)}`);
      }
    }
  });
});

describe("citirea comenzii: bani blocati", () => {
  const BLOCATA = laBanca({ status: "AUTHORIZED", totalAuthorizedAmount: 24.13, transaction: [tx("AUTHORIZATION", "SUCCESS", "APPROVED")] });

  test("pre-autorizata: banii sunt blocati, nu luati", () => {
    for (const inchide of ["nu", "intoarcere", "timp"] as const) {
      assert.deepEqual(citire(BLOCATA, inchide), citita({ stare: "preautorizata", autorizatBani: 2413 }));
    }
    assert.deepEqual(citire({ ...BLOCATA, status: undefined }), citita({ stare: "preautorizata", autorizatBani: 2413 }));
    assert.deepEqual(citire({ ...BLOCATA, transaction: undefined }), citita({ stare: "preautorizata", autorizatBani: 2413 }));
  });

  test("autorizare pentru alta suma: se vede cat e blocat (regula despre bani o opreste)", () => {
    assert.deepEqual(citire({ ...BLOCATA, totalAuthorizedAmount: 20 }), citita({ stare: "preautorizata", autorizatBani: 2000 }));
  });

  test("pre-autorizarea anulata la banca: respinsa", () => {
    const anulata = laBanca({ status: "CANCELLED", transaction: [tx("AUTHORIZATION", "SUCCESS", "APPROVED"), tx("VOID_AUTHORIZATION", "SUCCESS", "APPROVED", { id: "2" })] });
    const inainte: Inainte = { stare: "preautorizata", incasatBani: null };
    assert.deepEqual(citire(anulata, "nu", inainte), citita({ stare: "respinsa", motiv: MOTIV_ANULATA_LA_BANCA }));
    assert.equal(treceLaEgenius("preautorizata", "respinsa"), "respinsa");
    /* Si fara `status`, numai din tranzactia de anulare. */
    assert.deepEqual(citire({ ...anulata, status: undefined }, "nu", inainte), citita({ stare: "respinsa", motiv: MOTIV_ANULATA_LA_BANCA }));
  });

  test("⚠ pre-autorizarea nu mai apare si banca nu arata nicio anulare: nu se ghiceste", () => {
    const inainte: Inainte = { stare: "preautorizata", incasatBani: null };
    for (const inchide of ["nu", "intoarcere", "timp"] as const) {
      assert.deepEqual(citire(laBanca(), inchide, inainte), { fel: "nelamurit", mesaj: "pre-autorizarea nu mai apare la banca, fara o anulare" });
      assert.deepEqual(citire(laBanca({ status: "FAILED", transaction: [tx("PAYMENT", "FAILURE", "DECLINED")] }), inchide, inainte), { fel: "nelamurit", mesaj: "pre-autorizarea nu mai apare la banca, fara o anulare" });
    }
  });
});

describe("citirea comenzii: niciun ban", () => {
  const TOATE: InchidereEgenius[] = ["nu", "intoarcere", "timp"];

  test("⚠ o tranzactie care poate lua bani, inca nehotarata: `in_curs`, oricat ar fi trecut", () => {
    const nehotarate: Json[] = [
      tx("PAYMENT", "PENDING", "PENDING"),
      tx("PAYMENT", "UNKNOWN", "UNKNOWN"),
      tx("PAYMENT", "SUCCESS", "SUBMITTED"),
      tx("PAYMENT", "FAILURE", "UNKNOWN"),
      tx("PAYMENT", "FAILURE", "PENDING"),
      tx("PAYMENT", "FAILURE", "DEFERRED_TRANSACTION_RECEIVED"),
      tx("PAYMENT", "FAILURE", "AUTHENTICATION_IN_PROGRESS"),
      tx("PAYMENT", "", "DECLINED"),
      tx("PAYMENT", "ALTCEVA", "DECLINED"),
      tx("AUTHORIZATION", "PENDING", "PENDING"),
      tx("CAPTURE", "UNKNOWN", "UNKNOWN"),
      /* Un tip necunoscut ori lipsa se socoteste ca poate lua bani. */
      tx("TIP_NOU", "PENDING", "PENDING"),
      tx("", "PENDING", "PENDING"),
    ];
    for (const t of nehotarate) {
      for (const inchide of TOATE) {
        assert.deepEqual(citire(laBanca({ transaction: [t] }), inchide), citita({ stare: "in_curs" }), `${JSON.stringify(t)} / ${inchide}`);
      }
    }
    /* Si dupa un refuz mai vechi, si cu o anulare alaturi. */
    assert.deepEqual(citire(laBanca({ status: "FAILED", transaction: [tx("PAYMENT", "FAILURE", "DECLINED"), tx("PAYMENT", "PENDING", "PENDING", { id: "2" })] }), "timp"), citita({ stare: "in_curs" }));
    assert.deepEqual(citire(laBanca({ status: "CANCELLED", transaction: [tx("PAYMENT", "PENDING", "PENDING")] }), "timp"), citita({ stare: "in_curs" }));
  });

  test("⚠⚠ o tranzactie REUSITA care poate lua bani, cu totaluri zero si fara anulare: contradictie, nu „neplatita”", () => {
    const mesaj = "o tranzactie reusita la banca, fara niciun ban in totaluri";
    for (const tip of ["PAYMENT", "AUTHORIZATION", "CAPTURE", "TIP_NOU", ""]) {
      for (const cod of ["APPROVED", "APPROVED_AUTO", "APPROVED_PENDING_SETTLEMENT", "PARTIALLY_APPROVED", ""]) {
        for (const inchide of TOATE) {
          assert.deepEqual(citire(laBanca({ status: "CAPTURED", transaction: [tx(tip, "SUCCESS", cod)] }), inchide), { fel: "nelamurit", mesaj }, `${tip} / ${cod} / ${inchide}`);
        }
      }
    }
    /* Una reusita alaturi de una respinsa: tot contradictie. */
    assert.deepEqual(citire(laBanca({ transaction: [tx("PAYMENT", "FAILURE", "DECLINED"), tx("PAYMENT", "SUCCESS", "APPROVED", { id: "2" })] }), "intoarcere"), { fel: "nelamurit", mesaj });
    /* Tranzactiile reusite care NU iau bani (autentificarea, verificarea cardului) nu contrazic nimic. */
    assert.deepEqual(citire(laBanca({ transaction: [tx("AUTHENTICATION", "SUCCESS", "APPROVED")] }), "intoarcere"), citita({ stare: "expirata" }));
    assert.deepEqual(citire(laBanca({ transaction: [tx("VERIFICATION", "SUCCESS", "APPROVED")] }), "intoarcere"), citita({ stare: "expirata" }));
  });

  test("platita si anulata la banca inainte sa o vedem: respinsa, fara bani", () => {
    const cuTranzactie = laBanca({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("VOID_PAYMENT", "SUCCESS", "APPROVED", { id: "2" })] });
    for (const inchide of TOATE) {
      assert.deepEqual(citire(cuTranzactie, inchide), citita({ stare: "respinsa", motiv: MOTIV_ANULATA_LA_BANCA }));
      assert.deepEqual(citire(laBanca({ status: "CANCELLED" }), inchide), citita({ stare: "respinsa", motiv: MOTIV_ANULATA_LA_BANCA }));
    }
    /* O anulare cazuta nu e o anulare: tranzactia reusita ramane o contradictie. */
    assert.equal(citire(laBanca({ transaction: [tx("PAYMENT", "SUCCESS", "APPROVED"), tx("VOID_PAYMENT", "FAILURE", "DECLINED", { id: "2" })] })).fel, "nelamurit");
  });

  test("3-D Secure in curs: se asteapta cat pagina e vie ori clientul abia s-a intors; dupa timp se inchide", () => {
    const inAutentificare = laBanca({ status: "AUTHENTICATION_INITIATED", transaction: [tx("AUTHENTICATION", "PENDING", "AUTHENTICATION_IN_PROGRESS")] });
    assert.deepEqual(citire(inAutentificare, "nu"), citita({ stare: "in_curs" }));
    assert.deepEqual(citire(inAutentificare, "intoarcere"), citita({ stare: "in_curs" }));
    assert.deepEqual(citire(inAutentificare, "timp"), citita({ stare: "expirata" }));
    /* Numai din tranzactie, fara `status`. */
    assert.deepEqual(citire({ ...inAutentificare, status: undefined }, "intoarcere"), citita({ stare: "in_curs" }));
    assert.deepEqual(citire({ ...inAutentificare, status: undefined }, "timp"), citita({ stare: "expirata" }));
  });

  test("`status` care spune ca platitorul e la mijloc tine randul deschis pana trece timpul", () => {
    for (const status of ["AUTHENTICATION_INITIATED", "AUTHENTICATED", "AUTHENTICATION_NOT_NEEDED", "INITIATED"]) {
      const c = laBanca({ status, transaction: [tx("AUTHENTICATION", "SUCCESS", "APPROVED")] });
      assert.deepEqual(citire(c, "nu"), citita({ stare: "in_curs" }), status);
      assert.deepEqual(citire(c, "intoarcere"), citita({ stare: "in_curs" }), status);
      assert.deepEqual(citire(c, "timp"), citita({ stare: "expirata" }), status);
    }
    /* Dupa timp, cu un refuz mai vechi: respinsa, cu motivul lui. */
    assert.deepEqual(
      citire(laBanca({ status: "AUTHENTICATED", transaction: [tx("PAYMENT", "FAILURE", "DECLINED"), tx("AUTHENTICATION", "SUCCESS", "APPROVED", { id: "2" })] }), "timp"),
      citita({ stare: "respinsa", motiv: "DECLINED" }),
    );
  });

  test("⚠ un card respins NU inchide pagina: randul se inchide numai la intoarcere ori dupa timp", () => {
    const respinsa = laBanca({ status: "FAILED", transaction: [tx("PAYMENT", "FAILURE", "DECLINED")] });
    assert.deepEqual(citire(respinsa, "nu"), citita({ stare: "trimisa", motiv: "DECLINED" }));
    assert.deepEqual(citire(respinsa, "intoarcere"), citita({ stare: "respinsa", motiv: "DECLINED" }));
    assert.deepEqual(citire(respinsa, "timp"), citita({ stare: "respinsa", motiv: "DECLINED" }));
  });

  test("motivul e ULTIMUL refuz al bancii", () => {
    const cu = (transaction: Json[], status?: string) => citire(laBanca({ status, transaction }), "intoarcere");
    assert.deepEqual(cu([tx("PAYMENT", "FAILURE", "INSUFFICIENT_FUNDS"), tx("PAYMENT", "FAILURE", "EXPIRED_CARD", { id: "2" })]), citita({ stare: "respinsa", motiv: "EXPIRED_CARD" }));
    assert.deepEqual(cu([tx("PAYMENT", "FAILURE", "EXPIRED_CARD"), tx("AUTHENTICATION", "SUCCESS", "APPROVED", { id: "2" })]), citita({ stare: "respinsa", motiv: "EXPIRED_CARD" }));
    assert.deepEqual(cu([tx("AUTHENTICATION", "FAILURE", "AUTHENTICATION_FAILED")], "AUTHENTICATION_UNSUCCESSFUL"), citita({ stare: "respinsa", motiv: "AUTHENTICATION_FAILED" }));
    /* Un refuz fara cod, apoi numai `status`. */
    assert.deepEqual(cu([tx("PAYMENT", "FAILURE", "")]), citita({ stare: "respinsa", motiv: "FAILURE" }));
    assert.deepEqual(cu([], "FAILED"), citita({ stare: "respinsa", motiv: "FAILED" }));
    assert.deepEqual(cu([], "AUTHENTICATION_UNSUCCESSFUL"), citita({ stare: "respinsa", motiv: "AUTHENTICATION_UNSUCCESSFUL" }));
  });

  test("`TIMED_OUT` si celelalte caderi cu `result: FAILURE` sunt hotarate: nu tin randul deschis", () => {
    for (const cod of ["TIMED_OUT", "ACQUIRER_SYSTEM_ERROR", "SYSTEM_ERROR", "LOCK_FAILURE", "UNSPECIFIED_FAILURE", "BLOCKED", "COD_NOU"]) {
      const c = laBanca({ status: "FAILED", transaction: [tx("PAYMENT", "FAILURE", cod)] });
      assert.deepEqual(citire(c, "intoarcere"), citita({ stare: "respinsa", motiv: cod }), cod);
      assert.deepEqual(citire(c, "nu"), citita({ stare: "trimisa", motiv: cod }), cod);
    }
  });

  test("nimic la banca (clientul a deschis pagina si atat): deschisa cat e a lui, apoi neterminata", () => {
    assert.deepEqual(citire(laBanca(), "nu"), citita({ stare: "trimisa" }));
    assert.deepEqual(citire(laBanca(), "intoarcere"), citita({ stare: "expirata" }));
    assert.deepEqual(citire(laBanca(), "timp"), citita({ stare: "expirata" }));
    /* Un `status` necunoscut nu tine randul deschis si nu-l respinge. */
    assert.deepEqual(citire(laBanca({ status: "ALTCEVA_NOU" }), "intoarcere"), citita({ stare: "expirata" }));
    assert.deepEqual(citire(laBanca({ status: "VERIFIED" }), "nu"), citita({ stare: "trimisa" }));
  });

  test("lista tranzactiilor necitibila, fara bani: nu se inchide si nu se ghiceste", () => {
    for (const inchide of TOATE) {
      assert.deepEqual(citire(laBanca({ transaction: undefined }), inchide), { fel: "nelamurit", mesaj: "lista tranzactiilor lipseste ori nu se poate citi" });
      assert.deepEqual(citire(laBanca({ status: "FAILED", transaction: [tx("PAYMENT", "FAILURE", "DECLINED"), "x"] }), inchide), { fel: "nelamurit", mesaj: "lista tranzactiilor lipseste ori nu se poate citi" });
    }
  });

  test("o tranzactie care NU poate lua bani, inca nehotarata, nu tine randul deschis dupa timpul paginii", () => {
    /* Lista intreaga a felurilor care nu iau bani de la cumparator: rambursari, anulari, verificari, contestatii. */
    const FARA_BANI = [
      "AUTHENTICATION", "VERIFICATION", "REFUND", "REFUND_REQUEST", "CHARGEBACK", "DISBURSEMENT", "FUNDING",
      "VOID_AUTHORIZATION", "VOID_CAPTURE", "VOID_PAYMENT", "VOID_REFUND", "AUTHORIZATION_UPDATE",
    ];
    const stareDupaTimp = (tip: string) => {
      const r = citire(laBanca({ transaction: [tx(tip, "PENDING", "PENDING")] }), "timp");
      assert.equal(r.fel, "citita", tip);
      return r.fel === "citita" ? r.citire.stare : null;
    };
    for (const tip of FARA_BANI) assert.equal(stareDupaTimp(tip), "expirata", tip);
    /* Cele care pot lua bani, in aceeasi stare, il tin deschis oricat ar fi trecut. */
    for (const tip of ["PAYMENT", "AUTHORIZATION", "CAPTURE", "", "UN_FEL_NOU"]) assert.equal(stareDupaTimp(tip), "in_curs", tip || "(gol)");
  });

  test("plata negasita la banca: deschisa cat pagina e a clientului, altfel neterminata", () => {
    assert.equal(stareaNegasiteiEgenius("nu"), "trimisa");
    assert.equal(stareaNegasiteiEgenius("intoarcere"), "expirata");
    assert.equal(stareaNegasiteiEgenius("timp"), "expirata");
  });
});

describe("cat s-a intors, tinut minte peste citiri", () => {
  test("toata intoarsa: numai o suma stiuta, cel putin cat e luat acum", () => {
    assert.equal(toataIntoarsaEgenius({ incasatBani: 2413, intorsBani: 2413 }), true);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 2413, intorsBani: 3000 }), true);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 0, intorsBani: 2413 }), true);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 2413, intorsBani: 2412 }), false);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 2413, intorsBani: 0 }), false);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 0, intorsBani: 0 }), false);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 2413, intorsBani: null }), false);
    assert.equal(toataIntoarsaEgenius({ incasatBani: 0, intorsBani: null }), false);
  });

  test("suma intoarsa stiuta nu scade, „nu stim” nu sterge o suma stiuta, iar un zero limpede vindeca „nu stim”", () => {
    const cazuri: Array<[number | null, number | null, number | null | "neschimbat"]> = [
      [0, 0, "neschimbat"], [500, 0, "neschimbat"], [null, 0, 0],
      [0, null, null], [500, null, "neschimbat"], [null, null, "neschimbat"],
      [0, 500, 500], [500, 500, "neschimbat"], [500, 400, "neschimbat"], [500, 2413, 2413], [null, 500, 500],
    ];
    for (const [vechi, citit, asteptat] of cazuri) assert.equal(intorsDupaCitire(vechi, citit), asteptat, `${vechi} apoi ${citit}`);
  });
});

describe("regula despre bani", () => {
  test("plata intrata pe o comanda in regula o marcheaza platita", () => {
    assert.deepEqual(hotaraste(), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: "24.13" }) }), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "processing" }) }), { fel: "marcheaza_platita" });
  });

  test("starile fara bani nu hotarasc nimic", () => {
    for (const stare of ["creata", "trimisa", "in_curs", "respinsa", "expirata", "eroare"] as const) {
      assert.deepEqual(hotaraste({ stare }), { fel: "nimic" }, stare);
    }
  });

  test("⚠ ce spune banca despre comanda ei: alta suma ori alta moneda nu marcheaza", () => {
    const semnal = { fel: "semnaleaza", motiv: "suma_banca_diferita" };
    assert.deepEqual(hotaraste({ sumaBancaBani: 2412 }), semnal);
    assert.deepEqual(hotaraste({ sumaBancaBani: 2414 }), semnal);
    assert.deepEqual(hotaraste({ sumaBancaBani: null }), semnal);
    assert.deepEqual(hotaraste({ monedaBanca: "EUR" }), semnal);
    assert.deepEqual(hotaraste({ monedaBanca: "" }), semnal);
    assert.deepEqual(hotaraste({ monedaBanca: "ron" }), semnal);
    assert.deepEqual(hotaraste({ monedaBanca: " RON " }), { fel: "marcheaza_platita" });
    /* Si pe o comanda deja platita chiar prin plata asta: comerciantul trebuie sa afle. */
    assert.deepEqual(hotaraste({ sumaBancaBani: 5000, comanda: comanda({ payment_status: "paid", egenius_order_id: ID }) }), semnal);
    assert.deepEqual(hotaraste({ stare: "preautorizata", sumaBancaBani: 2412 }), semnal);
  });

  test("`amount` zero in raspuns e ingaduit: banii se judeca din totaluri", () => {
    assert.deepEqual(hotaraste({ sumaBancaBani: 0 }), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", sumaBancaBani: 0 }), { fel: "asteapta_incasarea" });
  });

  test("⚠ cat a confirmat banca: bani luati PESTE suma nu marcheaza; mai putini = incasare partiala", () => {
    assert.deepEqual(hotaraste({ confirmatBani: 2414 }), { fel: "semnaleaza", motiv: "suma_banca_diferita" });
    assert.deepEqual(hotaraste({ confirmatBani: 4826 }), { fel: "semnaleaza", motiv: "suma_banca_diferita" });
    assert.deepEqual(hotaraste({ confirmatBani: 2412 }), { fel: "semnaleaza", motiv: "incasare_partiala" });
    assert.deepEqual(hotaraste({ confirmatBani: 1 }), { fel: "semnaleaza", motiv: "incasare_partiala" });
    /* Incasarea partiala se spune dupa celelalte garzi: o comanda anulata ramane „anulata”. */
    assert.deepEqual(hotaraste({ confirmatBani: 1000, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ confirmatBani: 1000, intorsBani: 200 }), { fel: "bani_intorsi" });
  });

  test("pre-autorizarea: se asteapta incasarea numai daca e blocata exact suma ceruta", () => {
    assert.deepEqual(hotaraste({ stare: "preautorizata" }), { fel: "asteapta_incasarea" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", confirmatBani: 2000 }), { fel: "semnaleaza", motiv: "suma_banca_diferita" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", confirmatBani: 3000 }), { fel: "semnaleaza", motiv: "suma_banca_diferita" });
    /* Banii intorsi nu au sens la o pre-autorizare: nu o opresc si nu o „intorc”. */
    assert.deepEqual(hotaraste({ stare: "preautorizata", intorsBani: 2413 }), { fel: "asteapta_incasarea" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", intorsBani: null }), { fel: "asteapta_incasarea" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: null, intorsBani: 2413 }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
  });

  test("comanda stearsa", () => {
    assert.deepEqual(hotaraste({ comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotaraste({ comanda: null, intorsBani: 500 }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotaraste({ comanda: null, intorsBani: 2413 }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ comanda: null, confirmatBani: 0, intorsBani: 2413 }), { fel: "bani_intorsi" });
  });

  test("comanda deja platita CHIAR prin plata asta: nimic de facut", () => {
    const aMea = comanda({ payment_status: "paid", egenius_order_id: ID });
    assert.deepEqual(hotaraste({ comanda: aMea }), { fel: "deja_platita" });
    assert.deepEqual(hotaraste({ comanda: aMea, intorsBani: 500 }), { fel: "deja_platita" });
    assert.deepEqual(hotaraste({ comanda: aMea, intorsBani: 2413 }), { fel: "deja_platita" });
    assert.deepEqual(hotaraste({ comanda: aMea, contestata: true }), { fel: "deja_platita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "refunded", egenius_order_id: ID }), intorsBani: 2413 }), { fel: "deja_platita" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: aMea }), { fel: "nimic" });
  });

  test("⚠⚠ „dubla” numai cand comanda poarta id-ul ALTEI plati eGenius", () => {
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "refunded", egenius_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: null }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: "" }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    /* Intoarsa toata, plata in plus nu mai are ce cere. */
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }), intorsBani: 2413 }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: null }), intorsBani: 2413 }), { fel: "bani_intorsi" });
    /* Intoarsa numai in parte, mai tine bani: se spune in continuare. */
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }), intorsBani: 500 }), { fel: "semnaleaza", motiv: "plata_dubla" });
  });

  test("comanda anulata, alta metoda, alt total: nu se marcheaza, in ordinea asta", () => {
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "refunded" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: "ramburs" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: null }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: "ingwebpay" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: 24.14 }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: null }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: "abc" }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "cancelled", payment_method: "ramburs", total: 1 }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: "ramburs", total: 1 }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    /* Aceleasi garzi si la pre-autorizare. */
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: comanda({ payment_method: "ramburs" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: comanda({ total: 30 }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
  });

  test("totalul comenzii se compara in bani, rotunjit, nu in lei cu virgula mobila", () => {
    const de30 = { sumaBancaBani: 30, sumaCerutaBani: 30, confirmatBani: 30 };
    assert.deepEqual(hotaraste({ ...de30, comanda: comanda({ total: 0.1 + 0.2 }) }), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ ...de30, comanda: comanda({ total: 0.31 }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    const de1999 = { sumaBancaBani: 1999, sumaCerutaBani: 1999, confirmatBani: 1999 };
    assert.deepEqual(hotaraste({ ...de1999, comanda: comanda({ total: 19.99 }) }), { fel: "marcheaza_platita" });
  });

  test("⚠ incasare partiala intoarsa TOATA: plata nu mai cere nimic, oricum ar sta comanda", () => {
    /* Banca a luat 10 lei din 24,13 (o pre-autorizare incasata in parte din portal), apoi s-au intors toti 10. */
    const toata = { confirmatBani: 1000, intorsBani: 1000 };
    assert.deepEqual(hotaraste({ ...toata, comanda: null }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ status: "cancelled" }) }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }) }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ payment_status: "paid" }) }), { fel: "bani_intorsi" });
    /* Intors numai o parte din ce s-a luat: pe o comanda platita prin alta plata, plata ramane „dubla”. */
    assert.deepEqual(
      hotaraste({ confirmatBani: 1000, intorsBani: 999, comanda: comanda({ payment_status: "paid", egenius_order_id: ALT_ID }) }),
      { fel: "semnaleaza", motiv: "plata_dubla" },
    );
  });

  test("⚠ orice ban intors si orice contestatie opresc marcarea automata", () => {
    assert.deepEqual(hotaraste({ intorsBani: 1 }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ intorsBani: 2413 }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ intorsBani: null }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ contestata: true }), { fel: "bani_intorsi" });
    /* Dupa o anulare la banca (nimic luat acum, toti intorsi). */
    assert.deepEqual(hotaraste({ confirmatBani: 0, sumaBancaBani: 0, intorsBani: 2413 }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ confirmatBani: 0, intorsBani: null }), { fel: "bani_intorsi" });
    /* Intoarsa toata pe o comanda anulata: nu se mai semnaleaza nimic. */
    assert.deepEqual(hotaraste({ intorsBani: 2413, comanda: comanda({ status: "cancelled" }) }), { fel: "bani_intorsi" });
    /* Intoarsa in parte pe o comanda anulata: mai tine bani, se spune. */
    assert.deepEqual(hotaraste({ intorsBani: 500, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });
});

describe("tacerile bancii intr-o rulare a cronului", () => {
  test("dupa trei intrebari la rand fara raspuns, restul raman pentru rularea urmatoare", () => {
    assert.equal(TACERI_LA_RAND_EGENIUS, 3);
    const t = socotealaTacerilorEgenius();
    assert.equal(t.oprit(), false);
    t.tace(); t.tace();
    assert.equal(t.oprit(), false);
    t.tace();
    assert.equal(t.oprit(), true);
  });

  test("un raspuns rupe sirul", () => {
    const t = socotealaTacerilorEgenius();
    t.tace(); t.tace(); t.raspunde(); t.tace(); t.tace();
    assert.equal(t.oprit(), false);
    t.tace();
    assert.equal(t.oprit(), true);
    t.raspunde();
    assert.equal(t.oprit(), false);
  });

  test("pragul se poate da", () => {
    const t = socotealaTacerilorEgenius(1);
    t.tace();
    assert.equal(t.oprit(), true);
  });
});

describe("cuvintele pentru comerciant", () => {
  test("fiecare stare are eticheta ei", () => {
    assert.deepEqual(Object.keys(ETICHETA_STARE_EGENIUS).sort(), [...STARI_PLATA_EGENIUS].sort());
    assert.equal(ETICHETA_STARE_EGENIUS.expirata, "Neterminată");
    assert.equal(ETICHETA_STARE_EGENIUS.eroare, "Nepornită");
    assert.equal(ETICHETA_STARE_EGENIUS.preautorizata, "Pre-autorizată, de încasat");
    assert.equal(ETICHETA_STARE_EGENIUS.platita, "Plătită");
    for (const e of Object.values(ETICHETA_STARE_EGENIUS)) assert.ok(e.length > 3 && !e.includes(String.fromCharCode(0x2014)));
  });

  test("starea de la banca, pe intelesul omului, cu cuvantul din portal alaturi", () => {
    const cunoscute = [
      "AUTHENTICATION_INITIATED", "AUTHENTICATED", "AUTHENTICATION_NOT_NEEDED", "AUTHENTICATION_UNSUCCESSFUL", "INITIATED", "AUTHORIZED",
      "CAPTURED", "PARTIALLY_CAPTURED", "REFUNDED", "PARTIALLY_REFUNDED", "EXCESSIVELY_REFUNDED", "REFUND_REQUESTED", "CANCELLED", "FAILED",
      "CHARGEBACK_PROCESSED", "DISPUTED", "VERIFIED", "DISBURSED", "FUNDING",
    ];
    for (const s of cunoscute) {
      const text = statusEgeniusInCuvinte(s);
      assert.ok(text.includes(s), s);
      assert.ok(!text.startsWith("stare necunoscută"), s);
    }
    assert.equal(statusEgeniusInCuvinte("CAPTURED"), "bani încasați (CAPTURED)");
    assert.equal(statusEgeniusInCuvinte("ALTCEVA"), "stare necunoscută (ALTCEVA)");
    assert.equal(statusEgeniusInCuvinte("X".repeat(100)), `stare necunoscută (${"X".repeat(40)})`);
    for (const v of [null, undefined, ""]) assert.equal(statusEgeniusInCuvinte(v), "stare nespusă de bancă");
  });

  test("motivul unui refuz, pe intelesul omului", () => {
    assert.equal(refuzEgeniusInCuvinte("DECLINED"), "refuzată de banca clientului (DECLINED)");
    assert.equal(refuzEgeniusInCuvinte("INSUFFICIENT_FUNDS"), "fonduri insuficiente (INSUFFICIENT_FUNDS)");
    assert.equal(refuzEgeniusInCuvinte("EXPIRED_CARD"), "card expirat (EXPIRED_CARD)");
    assert.equal(refuzEgeniusInCuvinte("INVALID_CSC"), "cod de securitate greșit (INVALID_CSC)");
    assert.equal(refuzEgeniusInCuvinte("DECLINED_CSC"), "cod de securitate greșit (DECLINED_CSC)");
    assert.equal(refuzEgeniusInCuvinte("TIMED_OUT"), "banca procesatoare nu a răspuns la timp (TIMED_OUT)");
    assert.equal(refuzEgeniusInCuvinte("ABORTED"), "clientul a renunțat (ABORTED)");
    assert.equal(refuzEgeniusInCuvinte(MOTIV_ANULATA_LA_BANCA), "plata a fost anulată la bancă");
    assert.equal(refuzEgeniusInCuvinte("FAILED"), "plată nereușită");
    assert.equal(refuzEgeniusInCuvinte("COD_NOU"), "respinsă (COD_NOU)");
    for (const v of [null, undefined, ""]) assert.equal(refuzEgeniusInCuvinte(v), "");
    const coduri = [
      "DECLINED", "DECLINED_AVS", "DECLINED_AVS_CSC", "DECLINED_CSC", "DECLINED_DO_NOT_CONTACT", "DECLINED_INVALID_PIN", "DECLINED_PAYMENT_PLAN",
      "DECLINED_PIN_REQUIRED", "EXPIRED_CARD", "INSUFFICIENT_FUNDS", "INVALID_CSC", "REFERRED", "BLOCKED", "AUTHENTICATION_FAILED",
      "NOT_ENROLLED_3D_SECURE", "ABORTED", "CANCELLED", "TIMED_OUT", "ACQUIRER_SYSTEM_ERROR", "SYSTEM_ERROR", "UNSPECIFIED_FAILURE",
      "EXCEEDED_RETRY_LIMIT", "NOT_SUPPORTED",
    ];
    for (const c of coduri) {
      const text = refuzEgeniusInCuvinte(c);
      assert.ok(text.includes(`(${c})`) && !text.startsWith("respinsă ("), c);
    }
  });
});
