import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  STARI_PLATA_PAYU, citesteComandaPayu, citesteListaRambursarilor, citesteNotificareaPayu, hotarasteBanii, inBani,
  rambursareAnulata, stareaDinStatusPayu, sumaPayu, sumaRambursata, treceLaPayu,
  type ComandaPentruBani, type StarePlataPayu,
} from "./stari";

/*
 * Regula despre bani a platilor PayU, probata pe TOATE starile si pe toate cazurile care au costat bani la ceilalti
 * procesatori: o veste intarziata, o plata dubla, o comanda anulata, o suma schimbata, o rambursare care nu s-a facut.
 */

describe("statusurile PayU", () => {
  test("fiecare status cunoscut are starea lui; un status necunoscut nu se ghiceste", () => {
    assert.equal(stareaDinStatusPayu("NEW"), "trimisa");
    assert.equal(stareaDinStatusPayu("PENDING"), "in_curs");
    assert.equal(stareaDinStatusPayu("WAITING_FOR_CONFIRMATION"), "asteapta_confirmare");
    assert.equal(stareaDinStatusPayu("COMPLETED"), "platita");
    assert.equal(stareaDinStatusPayu("CANCELED"), "anulata");
    assert.equal(stareaDinStatusPayu("completed"), "platita");
    /* `REJECTED` e in SDK-ul lor (`OpenPayuOrderStatus`), nu si in documentatie; `CANCELLED` e scrierea din notificarile de rambursare. */
    assert.equal(stareaDinStatusPayu("REJECTED"), "anulata");
    assert.equal(stareaDinStatusPayu("CANCELLED"), "anulata");
    for (const x of ["", "PAID", "AUTHORIZED", null, undefined]) assert.equal(stareaDinStatusPayu(x), null, String(x));
  });
});

describe("treceLaPayu: starea nu se intoarce niciodata inapoi", () => {
  const RANG: Record<StarePlataPayu, number> = { eroare: 0, creata: 0, trimisa: 1, in_curs: 2, asteapta_confirmare: 3, anulata: 4, platita: 5 };

  test("⚠⚠ `platita` e finala si bate orice (PENDING intarziat, CANCELED intarziat)", () => {
    for (const noua of STARI_PLATA_PAYU) assert.equal(treceLaPayu("platita", noua), "platita", noua);
    for (const curenta of STARI_PLATA_PAYU) assert.equal(treceLaPayu(curenta, "platita"), "platita", curenta);
  });

  test("⚠ `anulata` nu se redeschide (doar COMPLETED o poate muta)", () => {
    for (const noua of STARI_PLATA_PAYU) {
      assert.equal(treceLaPayu("anulata", noua), noua === "platita" ? "platita" : "anulata", noua);
    }
  });

  test("toate perechile: rezultatul e mereu una din cele doua si niciodata sub starea curenta", () => {
    for (const curenta of STARI_PLATA_PAYU) {
      for (const noua of STARI_PLATA_PAYU) {
        const r = treceLaPayu(curenta, noua);
        assert.ok(r === curenta || r === noua, `${curenta} + ${noua} = ${r}`);
        assert.ok(RANG[r] >= RANG[curenta] || curenta === "eroare" || curenta === "creata", `${curenta} + ${noua} a coborat la ${r}`);
      }
    }
  });

  test("din `eroare` (raspunsul pierdut la pornire) orice veste PayU inainteaza", () => {
    assert.equal(treceLaPayu("eroare", "trimisa"), "trimisa");
    assert.equal(treceLaPayu("eroare", "in_curs"), "in_curs");
  });
});

describe("ce trimite PayU, citit camp cu camp", () => {
  test("comanda din notificare (forma din documentatie)", () => {
    const n = citesteNotificareaPayu(JSON.stringify({
      order: {
        orderId: "LDLW5N7MF4140324GUEST000P01", extOrderId: "0123-abcd", orderCreateDate: "2012-12-31T12:00:00",
        currencyCode: "RON", totalAmount: "200", status: "COMPLETED", payMethod: { type: "PBL" },
        buyer: { email: "x@y.ro" }, products: [{ name: "P", unitPrice: "200", quantity: "1" }],
      },
      localReceiptDateTime: "2016-03-02T12:58:14.828+01:00",
      properties: [{ name: "PAYMENT_ID", value: "151471228" }],
    }));
    assert.ok(!("eroare" in n));
    assert.equal(n.fel, "comanda");
    if (n.fel !== "comanda") return;
    assert.deepEqual(n.comanda, {
      orderId: "LDLW5N7MF4140324GUEST000P01", extOrderId: "0123-abcd", status: "COMPLETED", totalAmount: 200,
      currencyCode: "RON", payMethodType: "PBL",
    });
  });

  test("notificarea de rambursare, cu `CANCELLED` (doi de L) cum o scrie schema lor", () => {
    const n = citesteNotificareaPayu(JSON.stringify({
      orderId: "2DVZMPMFPN140219GUEST000P01", extOrderId: "0123-abcd",
      refund: { refundId: "912128", extRefundId: "edn-r-1", amount: "15516", currencyCode: "RON", status: "CANCELLED" },
    }));
    assert.ok(!("eroare" in n) && n.fel === "rambursare");
    if (n.fel !== "rambursare") return;
    assert.equal(n.rambursare.amount, 15516);
    assert.equal(rambursareAnulata(n.rambursare.status), true);
    assert.equal(rambursareAnulata("CANCELED"), true);
    assert.equal(rambursareAnulata("FINALIZED"), false);
  });

  test("⚠ o notificare stricata e o eroare spusa, nu o stare ghicita", () => {
    for (const corp of ["", "nu e json", "[]", "{}", '{"order":{"status":"COMPLETED"}}', '{"order":{"orderId":"X"}}', '{"refund":{"refundId":"1","status":"FINALIZED"}}']) {
      assert.ok("eroare" in citesteNotificareaPayu(corp), corp);
    }
  });

  test("sumele: numai intregi nenegativi, ca text sau numar; restul `null` (nu zero)", () => {
    assert.equal(sumaPayu("1234"), 1234);
    assert.equal(sumaPayu(1234), 1234);
    assert.equal(sumaPayu("0"), 0);
    for (const x of ["12.34", "-5", "", "abc", null, undefined, 12.5, "1e3"]) assert.equal(sumaPayu(x), null, String(x));
    const c = citesteComandaPayu({ orderId: "X", status: "NEW", totalAmount: "abc" });
    assert.equal(c?.totalAmount, null);
  });

  test("⚠ lista rambursarilor in AMBELE forme din documentatie; altceva = necitibil (`null`), nu „nicio rambursare”", () => {
    const r = { refundId: "1", extRefundId: "e", amount: "400", currencyCode: "RON", status: "FINALIZED" };
    assert.equal(citesteListaRambursarilor({ refunds: [r] })?.length, 1);
    assert.equal(citesteListaRambursarilor([r])?.length, 1);
    assert.deepEqual(citesteListaRambursarilor({ refunds: [] }), []);
    assert.equal(citesteListaRambursarilor({ status: { statusCode: "SUCCESS" } }), null);
    assert.equal(citesteListaRambursarilor(null), null);
  });

  test("⚠ banii intorsi = numai rambursarile FINALIZATE, in moneda platii", () => {
    const lista = citesteListaRambursarilor({
      refunds: [
        { refundId: "1", amount: "400", currencyCode: "RON", status: "FINALIZED" },
        { refundId: "2", amount: "300", currencyCode: "RON", status: "PENDING" },
        { refundId: "3", amount: "200", currencyCode: "RON", status: "CANCELED" },
        { refundId: "4", amount: "100", currencyCode: "EUR", status: "FINALIZED" },
        { refundId: "5", amount: "50", currencyCode: "RON", status: "FINALIZED" },
      ],
    })!;
    assert.equal(sumaRambursata(lista, "RON"), 450);
  });

  test("lei -> bani, fara erori de virgula mobila", () => {
    assert.equal(inBani(24.13), 2413);
    assert.equal(inBani("19.99"), 1999);
    assert.equal(inBani(0.1 + 0.2), 30);
    assert.ok(Number.isNaN(inBani("abc")));
  });
});

describe("⚠⚠ hotarasteBanii: ce se face cu banii", () => {
  const BUNA: NonNullable<ComandaPentruBani> = {
    status: "pending", payment_status: "unpaid", payment_method: "payu", total: 12.34, payu_order_id: null,
  };
  /* Tipul luat din functie: `sumaPayuBani` poate fi si `null` (PayU n-a spus suma), iar proba trebuie sa-l poata da. */
  type DatePayu = Omit<Parameters<typeof hotarasteBanii>[0], "stare" | "comanda">;
  const baza: DatePayu = { payuOrderId: "P1", sumaPayuBani: 1234, monedaPayu: "RON", sumaCerutaBani: 1234, monedaCeruta: "RON", intorsBani: 0 };
  const h = (stare: StarePlataPayu, comanda: ComandaPentruBani, extra: Partial<DatePayu> = {}) =>
    hotarasteBanii({ stare, comanda, ...baza, ...extra });

  test("✅ COMPLETED pe o comanda in regula: se marcheaza platita", () => {
    assert.deepEqual(h("platita", BUNA), { fel: "marcheaza_platita" });
  });

  test("✅ autorizata pe o comanda in regula: se captureaza (altfel PayU o anuleaza singura)", () => {
    assert.deepEqual(h("asteapta_confirmare", BUNA), { fel: "captureaza" });
  });

  test("⚠⚠ BANII INTORSI nu mai incaseaza o comanda: orice ban intors opreste marcarea", () => {
    assert.deepEqual(h("platita", BUNA, { intorsBani: 1234 }), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", BUNA, { intorsBani: 1 }), { fel: "bani_intorsi" });
    /* „Nu stiu cat s-a intors” nu inseamna „nimic intors”. */
    assert.deepEqual(h("platita", BUNA, { intorsBani: Number.NaN }), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", BUNA, { intorsBani: undefined as unknown as number }), { fel: "bani_intorsi" });
  });

  test("⚠ intoarsa TOATA: nu mai e nimic de cerut (plata dubla, comanda anulata, stearsa, alta metoda, alt total)", () => {
    const toata = { intorsBani: 1234 };
    assert.deepEqual(h("platita", { ...BUNA, payment_status: "paid", payu_order_id: "P0" }, toata), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", { ...BUNA, status: "cancelled" }, toata), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", null, toata), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", { ...BUNA, payment_method: "cash_on_delivery" }, toata), { fel: "bani_intorsi" });
    assert.deepEqual(h("platita", { ...BUNA, total: 15 }, toata), { fel: "bani_intorsi" });
  });

  test("⚠ intoarsa DOAR IN PARTE: ce nu se potriveste se spune ca inainte (mai e de rambursat)", () => {
    const parte = { intorsBani: 500 };
    assert.deepEqual(h("platita", { ...BUNA, payment_status: "paid", payu_order_id: "P0" }, parte), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(h("platita", { ...BUNA, status: "cancelled" }, parte), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(h("platita", null, parte), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(h("platita", { ...BUNA, payment_method: "cash_on_delivery" }, parte), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(h("platita", { ...BUNA, total: 15 }, parte), { fel: "semnaleaza", motiv: "suma_diferita" });
  });

  test("✅ comanda incasata chiar prin plata asta ramane „deja platita”, oricat s-a intors apoi", () => {
    for (const intorsBani of [0, 500, 1234]) {
      for (const payment_status of ["paid", "refunded"]) {
        assert.deepEqual(h("platita", { ...BUNA, payment_status, payu_order_id: "P1" }, { intorsBani }), { fel: "deja_platita" });
      }
    }
  });

  test("⚠ plata doar AUTORIZATA nu are bani intorsi: regula ei ramane cea dinainte, orice ar spune campul", () => {
    for (const intorsBani of [0, 500, 1234, Number.NaN]) {
      assert.deepEqual(h("asteapta_confirmare", BUNA, { intorsBani }), { fel: "captureaza" });
      assert.deepEqual(h("asteapta_confirmare", { ...BUNA, status: "cancelled" }, { intorsBani }), { fel: "anuleaza_la_payu", motiv: "comanda_anulata" });
      assert.deepEqual(h("asteapta_confirmare", null, { intorsBani }), { fel: "anuleaza_la_payu", motiv: "comanda_stearsa" });
      assert.deepEqual(h("asteapta_confirmare", { ...BUNA, payment_status: "paid", payu_order_id: "P0" }, { intorsBani }), { fel: "anuleaza_la_payu", motiv: "plata_dubla" });
    }
  });

  test("celelalte stari nu misca bani", () => {
    for (const s of ["creata", "trimisa", "in_curs", "anulata", "eroare"] as const) assert.deepEqual(h(s, BUNA), { fel: "nimic" }, s);
  });

  test("⚠ veste repetata pe o comanda deja platita CHIAR prin plata asta: nimic", () => {
    const platita = { ...BUNA, payment_status: "paid", status: "confirmed", payu_order_id: "P1" };
    assert.deepEqual(h("platita", platita), { fel: "deja_platita" });
    assert.deepEqual(h("asteapta_confirmare", platita), { fel: "nimic" });
  });

  test("⚠⚠ PLATA DUBLA: incasata = se spune (nu se rambureaza singur); autorizata = se anuleaza la PayU", () => {
    const platitaAltfel = { ...BUNA, payment_status: "paid", payu_order_id: "P0" };
    assert.deepEqual(h("platita", platitaAltfel), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(h("asteapta_confirmare", platitaAltfel), { fel: "anuleaza_la_payu", motiv: "plata_dubla" });
    /* Si o comanda deja rambursata: banii in plus nu sunt ai ei. */
    const rambursata = { ...BUNA, payment_status: "refunded", payu_order_id: "P0" };
    assert.deepEqual(h("platita", rambursata), { fel: "semnaleaza", motiv: "plata_dubla" });
    /* Platita prin ALT procesator (fara payu_order_id): tot plata in plus. */
    const platitaCuCard = { ...BUNA, payment_status: "paid", payu_order_id: null };
    assert.deepEqual(h("platita", platitaCuCard), { fel: "semnaleaza", motiv: "plata_dubla" });
  });

  test("⚠⚠ COMANDA ANULATA nu se marcheaza platita: incasata = se spune; autorizata = se anuleaza la PayU", () => {
    for (const status of ["cancelled", "refunded"]) {
      const c = { ...BUNA, status };
      assert.deepEqual(h("platita", c), { fel: "semnaleaza", motiv: "comanda_anulata" }, status);
      assert.deepEqual(h("asteapta_confirmare", c), { fel: "anuleaza_la_payu", motiv: "comanda_anulata" }, status);
    }
  });

  test("⚠ COMANDA STEARSA: la fel", () => {
    assert.deepEqual(h("platita", null), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(h("asteapta_confirmare", null), { fel: "anuleaza_la_payu", motiv: "comanda_stearsa" });
  });

  test("⚠ ALTA METODA de plata intre timp: se spune, nimic nu se misca (nici captura)", () => {
    const c = { ...BUNA, payment_method: "cash_on_delivery" };
    assert.deepEqual(h("platita", c), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(h("asteapta_confirmare", c), { fel: "semnaleaza", motiv: "alta_metoda" });
  });

  test("⚠⚠ COMANDA EDITATA dupa pornirea platii (alt total): se spune, nu se marcheaza si nu se captureaza", () => {
    const c = { ...BUNA, total: 15 };
    assert.deepEqual(h("platita", c), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(h("asteapta_confirmare", c), { fel: "semnaleaza", motiv: "suma_diferita" });
    /* Un ban diferenta e tot diferenta. */
    assert.deepEqual(h("platita", { ...BUNA, total: 12.33 }), { fel: "semnaleaza", motiv: "suma_diferita" });
    /* Totalul scris ca text (asa vine din baza `numeric`) e acelasi total. */
    assert.deepEqual(h("platita", { ...BUNA, total: "12.34" }), { fel: "marcheaza_platita" });
  });

  test("⚠⚠ PayU spune alta suma sau alta moneda decat am cerut: NICIODATA platita, orice ar fi comanda", () => {
    for (const extra of [{ sumaPayuBani: 1233 }, { sumaPayuBani: 1235 }, { sumaPayuBani: null }, { monedaPayu: "PLN" }, { monedaPayu: "" }]) {
      assert.deepEqual(h("platita", BUNA, extra), { fel: "semnaleaza", motiv: "suma_payu_diferita" }, JSON.stringify(extra));
      assert.deepEqual(h("asteapta_confirmare", BUNA, extra), { fel: "semnaleaza", motiv: "suma_payu_diferita" }, JSON.stringify(extra));
    }
    assert.deepEqual(h("platita", BUNA, { monedaPayu: "ron" }), { fel: "marcheaza_platita" });
  });

  test("⚠ ordinea garzilor: suma la PayU se verifica INAINTEA a orice (o plata dubla cu alta suma nu se anuleaza orbeste)", () => {
    const platitaAltfel = { ...BUNA, payment_status: "paid", payu_order_id: "P0" };
    assert.deepEqual(h("asteapta_confirmare", platitaAltfel, { sumaPayuBani: 999 }), { fel: "semnaleaza", motiv: "suma_payu_diferita" });
  });
});
