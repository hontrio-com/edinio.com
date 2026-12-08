import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  COD_ING_NECUNOSCUT,
  STARI_PLATA_INGWEBPAY, baniiDinStareaIng, cereDetaliiIng, citesteInregistrareaIng, citesteStareaIng, hotarasteBanii,
  imbinaCitirileIng, inBani, intorsDupaCitire, intregIng, socotealaTacerilorIng, stareaDinStatusIng, toataIntoarsa, treceLaIng,
  TACERI_LA_RAND_ING,
  type ComandaPentruBani, type StareIng, type StarePlataIngwebpay,
} from "./stari";

/*
 * Starile ING WebPay si regula despre bani, fara retea si fara baza. Raspunsurile de aici sunt cele din ghidul bancii
 * (capitolul 3.6): exemplul de inregistrare, exemplul `getOrderStatus` si exemplul `getOrderStatusExtended`.
 */

const ING_ID = "86faed41-d33b-4f10-b3bf-9c2a98ba4bd7";
const ALT_ID = "ff0b026c-c319-4e0f-af1f-230834b0eaec";

const comanda = (x: Partial<NonNullable<ComandaPentruBani>> = {}): ComandaPentruBani => ({
  status: "pending", payment_status: "unpaid", payment_method: "ingwebpay", total: 24.13, ingwebpay_order_id: null, ...x,
});

/** Regula, cu o plata intrata de 24,13 lei pe o comanda in regula; fiecare proba schimba un singur lucru. */
const hotaraste = (x: Partial<Parameters<typeof hotarasteBanii>[0]> = {}) => hotarasteBanii({
  stare: "platita", ingOrderId: ING_ID, sumaIngBani: 2413, monedaIng: "946", sumaCerutaBani: 2413, monedaCeruta: "946",
  intorsBani: 0, incasareNecitita: false, comanda: comanda(), ...x,
});

/** Ce stie regula despre bani dupa o citire cu statusul si incasarea date. */
const dupaCitire = (status: number, depusBani: number | null, rambursatBani: number | null = null) =>
  baniiDinStareaIng({ status, depusBani, rambursatBani }, 2413);

describe("⚠⚠ banii intorsi nu mai incaseaza o comanda: anulata -> platita -> rambursata -> reactivata", () => {
  /*
   * Sirul care a muscat la PayU (05.12.2026) si pe care ING il face la fel de usor: comerciantul isi intoarce banii
   * din consola ING, iar Edinio afla numai intreband. Proba e scrisa INAINTEA celorlalte, pe regula goala.
   */
  const anulata = comanda({ status: "cancelled" });
  const reactivata = comanda({ status: "pending" });

  test("1. plata intra pe o comanda anulata: comanda nu se marcheaza, comerciantul afla", () => {
    assert.deepEqual(hotaraste({ ...dupaCitire(2, 2413), comanda: anulata }), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });

  test("2. comerciantul ramburseaza TOT din consola (4, nimic ramas incasat): plata nu mai cere nimic", () => {
    const b = dupaCitire(4, 0);
    assert.deepEqual(b, { intorsBani: 2413, incasareNecitita: false });
    assert.deepEqual(hotaraste({ ...b, comanda: anulata }), { fel: "bani_intorsi" });
  });

  test("3. ⚠⚠ comanda e reactivata: plata rambursata NU o mai marcheaza platita", () => {
    assert.deepEqual(hotaraste({ ...dupaCitire(4, 0), comanda: reactivata }), { fel: "bani_intorsi" });
  });

  test("la fel dupa o REVERSARE in aceeasi zi (3)", () => {
    assert.deepEqual(dupaCitire(3, 0), { intorsBani: 2413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(3, null), { intorsBani: 2413, incasareNecitita: false });
    assert.deepEqual(hotaraste({ ...dupaCitire(3, 0), comanda: reactivata }), { fel: "bani_intorsi" });
  });

  test("⚠ la fel dupa o rambursare PARTIALA: orice ban intors opreste marcarea automata", () => {
    const b = dupaCitire(4, 2000);
    assert.deepEqual(b, { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(hotaraste({ ...b, comanda: reactivata }), { fel: "bani_intorsi" });
    /* Cat comanda e inca anulata, partea ramasa incasata se semnaleaza mai departe: mai e de rambursat. */
    assert.deepEqual(hotaraste({ ...b, comanda: anulata }), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });

  test("⚠⚠ „nu stim cat s-a intors” opreste marcarea la fel ca o suma: `null` nu e „nimic intors”", () => {
    const b = dupaCitire(4, null);
    assert.deepEqual(b, { intorsBani: null, incasareNecitita: false });
    assert.deepEqual(hotaraste({ ...b, comanda: reactivata }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ intorsBani: Number.NaN, comanda: reactivata }), { fel: "bani_intorsi" });
  });

  test("fara nicio intoarcere, comanda reactivata se marcheaza (banii chiar sunt la comerciant)", () => {
    assert.deepEqual(hotaraste({ ...dupaCitire(2, 2413), comanda: reactivata }), { fel: "marcheaza_platita" });
  });
});

describe("starile", () => {
  test("fiecare `orderStatus` din ghid are starea lui; ce nu stim nu se ghiceste", () => {
    assert.equal(stareaDinStatusIng(0), "trimisa");
    assert.equal(stareaDinStatusIng(5), "in_curs");
    assert.equal(stareaDinStatusIng(1), "preautorizata");
    assert.equal(stareaDinStatusIng(2), "platita");
    assert.equal(stareaDinStatusIng(3), "platita");
    assert.equal(stareaDinStatusIng(4), "platita");
    assert.equal(stareaDinStatusIng(6), "respinsa");
    for (const necunoscut of [8, -1, 99, null, undefined, Number.NaN]) assert.equal(stareaDinStatusIng(necunoscut as number), null);
  });

  test("⚠ 7 (rambursata partial, nedocumentata la ING, vazuta pe aceeasi platforma la BT iPay) e tot o plata intrata", () => {
    assert.equal(stareaDinStatusIng(7), "platita");
  });

  test("⚠ `platita` e finala si bate orice", () => {
    for (const s of STARI_PLATA_INGWEBPAY) {
      assert.equal(treceLaIng(s, "platita"), "platita", `${s} -> platita`);
      assert.equal(treceLaIng("platita", s), "platita", `platita -> ${s}`);
    }
  });

  test("starea doar inainteaza: o citire intarziata nu redeschide nimic", () => {
    const cazuri: Array<[StarePlataIngwebpay, StarePlataIngwebpay, StarePlataIngwebpay]> = [
      ["creata", "trimisa", "trimisa"],
      ["trimisa", "in_curs", "in_curs"],
      ["in_curs", "trimisa", "in_curs"],
      ["trimisa", "respinsa", "respinsa"],
      ["in_curs", "respinsa", "respinsa"],
      ["respinsa", "trimisa", "respinsa"],
      ["respinsa", "in_curs", "respinsa"],
      /* Verdictul bancii nu se pierde: un „0” citit tarziu, dupa moartea paginii, nu face din respinsa o expirata. */
      ["respinsa", "expirata", "respinsa"],
      ["expirata", "trimisa", "expirata"],
      ["expirata", "respinsa", "respinsa"],
      ["trimisa", "expirata", "expirata"],
      ["eroare", "trimisa", "trimisa"],
    ];
    for (const [curenta, noua, asteptata] of cazuri) assert.equal(treceLaIng(curenta, noua), asteptata, `${curenta} + ${noua}`);
  });

  test("⚠ pre-autorizarea (bani blocati) bate orice stare fara bani; iese numai spre platita ori respinsa", () => {
    for (const s of ["creata", "trimisa", "in_curs", "respinsa", "expirata", "eroare"] as const) {
      assert.equal(treceLaIng(s, "preautorizata"), "preautorizata", s);
    }
    assert.equal(treceLaIng("preautorizata", "trimisa"), "preautorizata");
    assert.equal(treceLaIng("preautorizata", "in_curs"), "preautorizata");
    assert.equal(treceLaIng("preautorizata", "expirata"), "preautorizata");
    assert.equal(treceLaIng("preautorizata", "respinsa"), "respinsa");
    assert.equal(treceLaIng("preautorizata", "platita"), "platita");
  });
});

describe("raspunsul la inregistrare (`register.do`)", () => {
  test("exemplul din ghid: pagina de plata si id-ul platii", () => {
    const r = citesteInregistrareaIng({
      formUrl: `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_en.html?mdOrder=${ING_ID}`,
      orderId: ING_ID,
    });
    assert.deepEqual(r, { fel: "creata", orderId: ING_ID, formUrl: `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_en.html?mdOrder=${ING_ID}` });
  });

  test("`errorCode` 0 langa o plata creata nu e o eroare", () => {
    const r = citesteInregistrareaIng({ errorCode: "0", orderId: ING_ID, formUrl: "https://securepay.ing.ro/mpi/merchants/x/payment_ro.html?mdOrder=1" });
    assert.equal(r.fel, "creata");
  });

  test("⚠ un cod de eroare nenul bate orice: nu trimitem clientul pe o pagina a unei plati refuzate", () => {
    for (const cod of [1, 3, 4, 5, 7]) {
      const r = citesteInregistrareaIng({ errorCode: String(cod), errorMessage: "ceva", orderId: ING_ID, formUrl: "https://securepay.ing.ro/x" });
      assert.deepEqual(r, { fel: "eroare", cod, mesaj: "ceva" });
    }
    assert.deepEqual(citesteInregistrareaIng({ errorCode: 5, errorMessage: "Access denied" }), { fel: "eroare", cod: 5, mesaj: "Access denied" });
  });

  test("⚠ un cod de eroare scris care NU e un numar e tot un cod de eroare, cu textul lui in fata mesajului", () => {
    assert.deepEqual(
      citesteInregistrareaIng({ errorCode: "E_PWD", errorMessage: "Wrong password", orderId: ING_ID, formUrl: "https://securepay.ing.ro/x" }),
      { fel: "eroare", cod: COD_ING_NECUNOSCUT, mesaj: "E_PWD: Wrong password" },
    );
    assert.deepEqual(citesteInregistrareaIng({ ErrorCode: "-5" }), { fel: "eroare", cod: COD_ING_NECUNOSCUT, mesaj: "-5" });
    assert.deepEqual(citesteInregistrareaIng({ errorCode: "5.5" }), { fel: "eroare", cod: COD_ING_NECUNOSCUT, mesaj: "5.5" });
    /* Gol, `null`, ori un tip fara text: niciun cod. */
    for (const gol of ["", "   ", null, undefined, true, {}, []]) {
      const r = citesteInregistrareaIng({ errorCode: gol, orderId: ING_ID, formUrl: "https://securepay.ing.ro/x" });
      assert.equal(r.fel, "creata", JSON.stringify(gol));
    }
  });

  test("fara id ori fara pagina de plata: necitibil, nu „creata”", () => {
    assert.equal(citesteInregistrareaIng({ orderId: ING_ID }).fel, "necitibil");
    assert.equal(citesteInregistrareaIng({ formUrl: "https://securepay.ing.ro/x" }).fel, "necitibil");
    assert.equal(citesteInregistrareaIng({ orderId: "a b", formUrl: "https://securepay.ing.ro/x" }).fel, "necitibil");
    for (const strain of [null, undefined, "text", 5, [], true]) assert.equal(citesteInregistrareaIng(strain).fel, "necitibil");
  });
});

describe("raspunsul la intrebarea de stare", () => {
  test("⚠ exemplul din ghid pentru `getOrderStatus`: codul 2 langa o plata respinsa NU e o intrebare picata", () => {
    const r = citesteStareaIng({
      expiration: "201512", cardholderName: "testc", depositAmount: 0, currency: "946", authCode: 2, ErrorCode: "2",
      ErrorMessage: "Payment is declined", OrderStatus: 6, OrderNumber: "12266", Pan: "425601**0206", Amount: 100, Ip: "192.168.5.158",
    });
    assert.equal(r.fel, "stare");
    if (r.fel !== "stare") return;
    assert.deepEqual(r.stare, {
      status: 6, orderNumber: "12266", ecouOrderId: "", sumaBani: 100, moneda: "946", depusBani: 0, rambursatBani: null,
      actionCode: null, actionCodeDescription: "",
    });
    /* Datele cardului si ale platitorului nu se tin minte nicaieri. */
    assert.ok(!/testc|4256|192\.168/.test(JSON.stringify(r)));
  });

  test("exemplul din ghid pentru `getOrderStatusExtended`: status, cod de raspuns, ecoul id-ului", () => {
    const r = citesteStareaIng({
      errorCode: "0", errorMessage: "Success", orderNumber: "107370", orderStatus: 6, actionCode: 210,
      actionCodeDescription: "TransactionDenied", amount: 100, currency: "946", date: 1403680642722, orderDescription: "null",
      ip: "193.17.195.110", merchantOrderParams: [], attributes: [{ name: "mdOrder", value: ALT_ID }],
      cardAuthInfo: { expiration: "201604", cardholderName: "testc", pan: "425603**2773" },
    });
    assert.equal(r.fel, "stare");
    if (r.fel !== "stare") return;
    assert.deepEqual(r.stare, {
      status: 6, orderNumber: "107370", ecouOrderId: ALT_ID, sumaBani: 100, moneda: "946", depusBani: null, rambursatBani: null,
      actionCode: 210, actionCodeDescription: "TransactionDenied",
    });
    assert.ok(!/testc|4256|193\.17/.test(JSON.stringify(r)));
  });

  test("raspunsul extins cu sumele platformei (`paymentAmountInfo`): incasat si rambursat se citesc de acolo", () => {
    const r = citesteStareaIng({
      errorCode: "0", orderStatus: 4, amount: 2413, currency: "946",
      paymentAmountInfo: { paymentState: "REFUNDED", approvedAmount: 2413, depositedAmount: 2000, refundedAmount: 413 },
    });
    assert.equal(r.fel, "stare");
    if (r.fel !== "stare") return;
    assert.equal(r.stare.depusBani, 2000);
    assert.equal(r.stare.rambursatBani, 413);
  });

  test("statusul vine si ca text („2”), si cu orice majuscule in numele campului", () => {
    for (const corp of [{ orderStatus: "2", amount: "2413" }, { OrderStatus: 2, Amount: 2413 }, { ORDERSTATUS: 2, AMOUNT: 2413 }]) {
      const r = citesteStareaIng(corp);
      assert.equal(r.fel, "stare");
      if (r.fel === "stare") { assert.equal(r.stare.status, 2); assert.equal(r.stare.sumaBani, 2413); }
    }
  });

  test("codul 6 = plata necunoscuta la ING; codul 5 = refuz (parametru ori acces)", () => {
    assert.deepEqual(citesteStareaIng({ errorCode: "6", errorMessage: "Order not found" }), { fel: "negasita", mesaj: "Order not found" });
    assert.deepEqual(citesteStareaIng({ ErrorCode: 6 }), { fel: "negasita", mesaj: "OrderId neinregistrat" });
    assert.deepEqual(citesteStareaIng({ errorCode: "5", errorMessage: "Access denied" }), { fel: "refuz", cod: 5, mesaj: "Access denied" });
    /* Chiar daca ar purta si un status: un refuz al intrebarii nu spune nimic despre plata. */
    assert.equal(citesteStareaIng({ errorCode: "5", orderStatus: 2, amount: 2413 }).fel, "refuz");
  });

  test("⚠⚠ orice alt cod de eroare e un REFUZ al intrebarii, nu „necitibil”: nedocumentat, ori care nu e un numar", () => {
    for (const cod of [1, 3, 4, 8, 9, 10, 99]) {
      assert.deepEqual(citesteStareaIng({ errorCode: String(cod), errorMessage: "ceva", orderStatus: 2, amount: 2413 }), { fel: "refuz", cod, mesaj: "ceva" }, String(cod));
    }
    assert.deepEqual(citesteStareaIng({ ErrorCode: "ACCESS_FAILURE", OrderStatus: 2 }), { fel: "refuz", cod: COD_ING_NECUNOSCUT, mesaj: "ACCESS_FAILURE" });
    assert.deepEqual(citesteStareaIng({ errorCode: "E1", errorMessage: "nu" }), { fel: "refuz", cod: COD_ING_NECUNOSCUT, mesaj: "E1: nu" });
    /* Cele care NU sunt refuzuri: 0 si 2 (hotaraste `orderStatus`), 6 (plata necunoscuta), 7 (eroare de sistem), cod gol. */
    assert.equal(citesteStareaIng({ errorCode: "0", orderStatus: 2 }).fel, "stare");
    assert.equal(citesteStareaIng({ errorCode: "2", errorMessage: "Payment is declined", orderStatus: 6 }).fel, "stare");
    assert.equal(citesteStareaIng({ errorCode: "", orderStatus: 2 }).fel, "stare");
    assert.equal(citesteStareaIng({ errorCode: null, orderStatus: 2 }).fel, "stare");
    assert.equal(citesteStareaIng({ errorCode: "6" }).fel, "negasita");
    assert.equal(citesteStareaIng({ errorCode: "7" }).fel, "necitibil");
    assert.equal(citesteStareaIng({ errorCode: "2", errorMessage: "Payment is declined" }).fel, "necitibil", "codul 2 fara stare nu spune nimic");
  });

  test("⚠ orice altceva e NECITIBIL, nu o stare: eroare de sistem, status lipsa, status necunoscut", () => {
    assert.equal(citesteStareaIng({ errorCode: "7", errorMessage: "System error", orderStatus: 2 }).fel, "necitibil");
    assert.equal(citesteStareaIng({ errorCode: "0", errorMessage: "Success" }).fel, "necitibil");
    assert.equal(citesteStareaIng({ orderStatus: 8 }).fel, "necitibil");
    assert.equal(citesteStareaIng({ orderStatus: -1 }).fel, "necitibil");
    assert.equal(citesteStareaIng({ orderStatus: "doi" }).fel, "necitibil");
    assert.equal(citesteStareaIng({ orderStatus: 2.5 }).fel, "necitibil");
    for (const strain of [null, undefined, "text", 5, [], true]) assert.equal(citesteStareaIng(strain).fel, "necitibil");
  });

  test("sumele se citesc numai ca intregi nenegativi; altfel `null`, nu zero", () => {
    assert.equal(intregIng(2413), 2413);
    assert.equal(intregIng("2413"), 2413);
    assert.equal(intregIng(0), 0);
    for (const rau of [-1, "-1", 24.13, "24.13", "24,13", "", " ", null, undefined, Number.NaN, Number.POSITIVE_INFINITY, "1e3", "abc", {}, []]) {
      assert.equal(intregIng(rau), null, String(rau));
    }
  });

  test("detaliile (serviciul extins) se cer ori de cate ori plata a iesit din asteptare: orice stare in afara de 0 si 5", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].filter(cereDetaliiIng), [1, 2, 3, 4, 6, 7]);
  });

  test("rambursarile insirate (`refunds[]`) sunt rezerva pentru `refundedAmount`; o lista necitibila nu e zero", () => {
    const cu = (refunds: unknown, sume?: unknown) => {
      const r = citesteStareaIng({ errorCode: "0", orderStatus: 4, amount: 2413, currency: "946", refunds, paymentAmountInfo: sume });
      assert.equal(r.fel, "stare");
      return r.fel === "stare" ? r.stare.rambursatBani : undefined;
    };
    assert.equal(cu([{ amount: 400 }, { amount: "13" }]), 413);
    assert.equal(cu([{ amount: 2413 }]), 2413);
    assert.equal(cu([]), null);
    assert.equal(cu(undefined), null);
    assert.equal(cu("text"), null);
    assert.equal(cu([{ amount: 400 }, { amount: "abc" }]), null, "o suma necitibila strica totalul");
    assert.equal(cu([{ amount: 400 }, null]), null);
    /* `refundedAmount` spus limpede bate lista. */
    assert.equal(cu([{ amount: 400 }], { refundedAmount: 413, depositedAmount: 2000 }), 413);
    assert.equal(cu([{ amount: 400 }], { refundedAmount: 0 }), 0);
  });
});

describe("cele doua citiri se imbina numai daca vorbesc despre aceeasi stare", () => {
  const extinsa: StareIng = {
    status: 2, orderNumber: "107370", ecouOrderId: ING_ID, sumaBani: 2413, moneda: "946", depusBani: null, rambursatBani: null,
    actionCode: 0, actionCodeDescription: "Request processed successfully",
  };
  const simpla: StareIng = {
    status: 2, orderNumber: "107370", ecouOrderId: "", sumaBani: 2413, moneda: "946", depusBani: 2413, rambursatBani: null,
    actionCode: null, actionCodeDescription: "",
  };

  test("suma incasata vine din citirea simpla, restul ramane din cea extinsa", () => {
    const r = imbinaCitirileIng(extinsa, simpla);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.stare.depusBani, 2413);
    assert.equal(r.stare.actionCode, 0);
    assert.equal(r.stare.ecouOrderId, ING_ID);
  });

  test("⚠ plata s-a schimbat intre citiri (alta stare, alta suma, alta comanda, alta suma incasata): nu se imbina nimic", () => {
    assert.equal(imbinaCitirileIng(extinsa, { ...simpla, status: 4 }).ok, false);
    assert.equal(imbinaCitirileIng(extinsa, { ...simpla, sumaBani: 2000 }).ok, false);
    assert.equal(imbinaCitirileIng(extinsa, { ...simpla, orderNumber: "999" }).ok, false);
    /* O rambursare facuta intre cele doua intrebari: cele doua sume incasate nu se mai potrivesc. */
    assert.equal(imbinaCitirileIng({ ...extinsa, depusBani: 2000 }, simpla).ok, false);
    const laFel = imbinaCitirileIng({ ...extinsa, depusBani: 2413 }, simpla);
    assert.ok(laFel.ok);
  });

  test("citirea simpla fara suma incasata lasa incasarea necunoscuta (nu o inventeaza)", () => {
    const r = imbinaCitirileIng(extinsa, { ...simpla, depusBani: null });
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.stare.depusBani, null);
  });
});

describe("ce stim despre bani dintr-o citire", () => {
  test("2 (autorizata): incasat cat suma = nimic intors", () => {
    assert.deepEqual(dupaCitire(2, 2413), { intorsBani: 0, incasareNecitita: false });
    assert.deepEqual(dupaCitire(2, 2413, 0), { intorsBani: 0, incasareNecitita: false });
  });

  test("2 cu mai putin incasat decat suma: diferenta s-a intors", () => {
    assert.deepEqual(dupaCitire(2, 2000), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(2, 0), { intorsBani: 2413, incasareNecitita: false });
  });

  test("⚠ 2 fara suma incasata: nu arata o intoarcere, dar incasarea e NECITITA", () => {
    assert.deepEqual(dupaCitire(2, null), { intorsBani: 0, incasareNecitita: true });
    assert.deepEqual(dupaCitire(2, null, 0), { intorsBani: 0, incasareNecitita: true });
    assert.deepEqual(dupaCitire(2, null, 413), { intorsBani: 413, incasareNecitita: true });
  });

  test("3 (reversata): toata suma, afara de cazul in care raspunsul se contrazice", () => {
    assert.deepEqual(dupaCitire(3, 0), { intorsBani: 2413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(3, 2413), { intorsBani: null, incasareNecitita: false });
  });

  test("4 (rambursata): suma minus ce a ramas incasat; fara ce a ramas, numai daca platforma spune cat s-a rambursat", () => {
    assert.deepEqual(dupaCitire(4, 0), { intorsBani: 2413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(4, 2000), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(4, 2000, 413), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(4, null, 413), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(4, null), { intorsBani: null, incasareNecitita: false });
  });

  test("7 (rambursata partial) se citeste ca 4: cat s-a intors spun sumele, nu numarul starii", () => {
    assert.deepEqual(dupaCitire(7, 2000), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(7, 2000, 413), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(7, null, 413), { intorsBani: 413, incasareNecitita: false });
    assert.deepEqual(dupaCitire(7, null), { intorsBani: null, incasareNecitita: false });
    assert.deepEqual(dupaCitire(7, 2413), { intorsBani: null, incasareNecitita: false });
    assert.deepEqual(hotaraste({ ...dupaCitire(7, 2000) }), { fel: "bani_intorsi" });
  });

  test("⚠ orice contrazicere da „nu stim”, in niciun caz zero ori toata suma", () => {
    assert.deepEqual(dupaCitire(4, 2413), { intorsBani: null, incasareNecitita: false }, "rambursata, dar tot incasat");
    assert.deepEqual(dupaCitire(4, 3000), { intorsBani: null, incasareNecitita: false }, "incasat peste suma");
    assert.deepEqual(dupaCitire(2, 3000), { intorsBani: null, incasareNecitita: false }, "incasat peste suma");
    assert.deepEqual(dupaCitire(4, 2000, 100), { intorsBani: null, incasareNecitita: false }, "sumele nu se aduna");
    assert.deepEqual(dupaCitire(2, 2413, 100), { intorsBani: null, incasareNecitita: false }, "tot incasat, dar si rambursat");
    assert.deepEqual(dupaCitire(4, null, 0), { intorsBani: null, incasareNecitita: false }, "rambursata cu zero rambursat");
    assert.deepEqual(dupaCitire(4, null, 9999), { intorsBani: null, incasareNecitita: false }, "rambursat peste suma");
  });

  test("starile fara bani intrati nu au ce intoarce", () => {
    for (const status of [0, 1, 5, 6]) assert.deepEqual(dupaCitire(status, null), { intorsBani: 0, incasareNecitita: false });
  });

  test("„toata intoarsa” cere o suma stiuta: `null` nu e „toata”", () => {
    assert.equal(toataIntoarsa({ sumaBani: 2413, intorsBani: 2413 }), true);
    assert.equal(toataIntoarsa({ sumaBani: 2413, intorsBani: 3000 }), true);
    assert.equal(toataIntoarsa({ sumaBani: 2413, intorsBani: 2412 }), false);
    assert.equal(toataIntoarsa({ sumaBani: 2413, intorsBani: 0 }), false);
    assert.equal(toataIntoarsa({ sumaBani: 2413, intorsBani: null }), false);
    assert.equal(toataIntoarsa({ sumaBani: 0, intorsBani: 0 }), false);
  });
});

describe("ce se tine minte despre banii intorsi: suma nu scade, iar „nu stim” nu sterge o suma stiuta", () => {
  test("nimic intors la citire: nu se schimba nimic, orice stiam", () => {
    assert.equal(intorsDupaCitire(0, 0), "neschimbat");
    assert.equal(intorsDupaCitire(413, 0), "neschimbat");
    assert.equal(intorsDupaCitire(null, 0), "neschimbat");
  });

  test("o suma noua mai mare se scrie; una egala ori mai mica nu", () => {
    assert.equal(intorsDupaCitire(0, 413), 413);
    assert.equal(intorsDupaCitire(413, 2413), 2413);
    assert.equal(intorsDupaCitire(413, 413), "neschimbat");
    assert.equal(intorsDupaCitire(2413, 413), "neschimbat");
  });

  test("„nu stim cat” se scrie numai peste „nimic”; o suma aflata mai tarziu il inlocuieste", () => {
    assert.equal(intorsDupaCitire(0, null), null);
    assert.equal(intorsDupaCitire(413, null), "neschimbat");
    assert.equal(intorsDupaCitire(null, null), "neschimbat");
    assert.equal(intorsDupaCitire(null, 413), 413);
  });
});

describe("regula despre bani", () => {
  test("✅ plata intrata, suma si comanda in regula: se marcheaza platita", () => {
    assert.deepEqual(hotaraste(), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: "24.13" }) }), { fel: "marcheaza_platita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "confirmed" }) }), { fel: "marcheaza_platita" });
  });

  test("starile fara bani nu hotarasc nimic", () => {
    for (const stare of ["creata", "trimisa", "in_curs", "respinsa", "expirata", "eroare"] as const) {
      assert.deepEqual(hotaraste({ stare }), { fel: "nimic" }, stare);
    }
  });

  test("⚠ suma de la ING se verifica intai: lipsa, alta suma ori alta moneda nu marcheaza nimic", () => {
    const asteptat = { fel: "semnaleaza", motiv: "suma_ing_diferita" };
    assert.deepEqual(hotaraste({ sumaIngBani: null }), asteptat);
    assert.deepEqual(hotaraste({ sumaIngBani: 2412 }), asteptat);
    assert.deepEqual(hotaraste({ sumaIngBani: 241300 }), asteptat);
    assert.deepEqual(hotaraste({ monedaIng: "978" }), asteptat);
    assert.deepEqual(hotaraste({ monedaIng: "" }), asteptat);
    /* Si bate tot restul: nici „deja platita” nu se spune despre o plata cu alta suma. */
    assert.deepEqual(hotaraste({ sumaIngBani: 1, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ING_ID }) }), asteptat);
  });

  test("⚠ totalul comenzii s-a schimbat dupa pornirea platii: nu se marcheaza", () => {
    assert.deepEqual(hotaraste({ comanda: comanda({ total: 30 }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: null }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ comanda: comanda({ total: "abc" }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
  });

  test("comanda stearsa, anulata ori cu alta metoda de plata: se spune, nu se marcheaza", () => {
    assert.deepEqual(hotaraste({ comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ comanda: comanda({ status: "refunded" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: "cash_on_delivery" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_method: "ipay" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
  });

  test("⚠⚠ plata dubla: comanda e deja platita prin ALTA plata ING", () => {
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "refunded", ingwebpay_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
  });

  test("⚠⚠ comanda marcata platita FARA nicio plata ING legata (de mana, alta metoda): NU e „dubla”, e alt motiv", () => {
    /*
     * La ING totul se afla intreband; cand banca tace, comerciantului i se spune sa se uite in consola si sa marcheze
     * comanda de mana. Plata lui, aflata mai tarziu, nu are voie sa fie numita „dubla, intoarce-o”.
     */
    for (const gol of [null, "", undefined]) {
      assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", ingwebpay_order_id: gol as never }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    }
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "refunded", ingwebpay_order_id: null }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    /* Si cu alta metoda pe comanda, si anulata: „deja platita” se spune intai (ca la plata dubla). */
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", payment_method: "cash_on_delivery", ingwebpay_order_id: null }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    /* Pre-autorizata: la fel. */
    assert.deepEqual(hotaraste({ stare: "preautorizata", comanda: comanda({ payment_status: "paid", ingwebpay_order_id: null }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    /* Intoarsa toata: nu mai are ce cere. */
    assert.deepEqual(hotaraste({ intorsBani: 2413, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: null }) }), { fel: "bani_intorsi" });
  });

  test("comanda platita CHIAR prin plata asta: intrebare repetata, nimic de facut", () => {
    assert.deepEqual(hotaraste({ comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ING_ID }) }), { fel: "deja_platita" });
    /* Si dupa ce banii ei s-au intors: comanda o muta paza banilor intorsi, nu regula de marcare. */
    assert.deepEqual(hotaraste({ intorsBani: 2413, comanda: comanda({ payment_status: "refunded", ingwebpay_order_id: ING_ID }) }), { fel: "deja_platita" });
  });

  test("⚠ o plata intoarsa TOATA nu mai striga nimic: nici plata dubla, nici comanda anulata, nici comanda stearsa", () => {
    const toata = { intorsBani: 2413 };
    assert.deepEqual(hotaraste({ ...toata, comanda: null }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ALT_ID }) }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ status: "cancelled" }) }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ payment_method: "ipay" }) }), { fel: "bani_intorsi" });
    assert.deepEqual(hotaraste({ ...toata, comanda: comanda({ total: 30 }) }), { fel: "bani_intorsi" });
  });

  test("intoarsa in parte ori „nu stim cat”: se semnaleaza ca inainte (mai e de intors), dar nu se marcheaza", () => {
    for (const intorsBani of [413, null]) {
      assert.deepEqual(hotaraste({ intorsBani, comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
      assert.deepEqual(hotaraste({ intorsBani, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
      assert.deepEqual(hotaraste({ intorsBani, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
      assert.deepEqual(hotaraste({ intorsBani }), { fel: "bani_intorsi" });
    }
  });

  test("⚠ incasarea necitita nu se ghiceste: comanda in regula NU se marcheaza singura", () => {
    assert.deepEqual(hotaraste({ incasareNecitita: true }), { fel: "semnaleaza", motiv: "incasare_necitita" });
    /* Dar nu acopera o nepotrivire mai grava, care se spune pe numele ei. */
    assert.deepEqual(hotaraste({ incasareNecitita: true, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ incasareNecitita: true, intorsBani: 413 }), { fel: "bani_intorsi" });
  });

  test("⚠ pre-autorizarea nu e plata: comanda nu se marcheaza; comerciantul afla ce are de facut", () => {
    const pre = { stare: "preautorizata" as const };
    assert.deepEqual(hotaraste(pre), { fel: "asteapta_incasarea" });
    assert.deepEqual(hotaraste({ ...pre, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotaraste({ ...pre, comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotaraste({ ...pre, comanda: comanda({ payment_method: "ipay" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotaraste({ ...pre, comanda: comanda({ total: 30 }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotaraste({ ...pre, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ALT_ID }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotaraste({ ...pre, comanda: comanda({ payment_status: "paid", ingwebpay_order_id: ING_ID }) }), { fel: "nimic" });
    assert.deepEqual(hotaraste({ ...pre, sumaIngBani: 1 }), { fel: "semnaleaza", motiv: "suma_ing_diferita" });
    /* Banii intorsi nu au inteles la o pre-autorizare: nu o fac „intoarsa toata”. */
    assert.deepEqual(hotaraste({ ...pre, intorsBani: 2413, comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
  });

  test("leii se fac bani cu rotunjire, nu cu trunchiere", () => {
    assert.equal(inBani(24.13), 2413);
    assert.equal(inBani("24.13"), 2413);
    assert.equal(inBani(0.29), 29);
    assert.equal(inBani(1.005), 100);
    assert.equal(inBani(19.99), 1999);
    assert.ok(Number.isNaN(inBani("abc")));
    assert.ok(Number.isNaN(inBani(undefined)));
  });
});

describe("⚠ cronul: tacerile bancii se numara PE MEDIU (`socotealaTacerilorIng`)", () => {
  test("dupa trei intrebari la rand fara raspuns, mediul acela nu se mai intreaba in rularea asta", () => {
    assert.equal(TACERI_LA_RAND_ING, 3);
    const t = socotealaTacerilorIng();
    assert.equal(t.oprit("test"), false);
    t.tace("test");
    t.tace("test");
    assert.equal(t.oprit("test"), false);
    t.tace("test");
    assert.equal(t.oprit("test"), true);
    assert.deepEqual(t.oprite(), ["test"]);
  });

  test("⚠⚠ mediul de test cazut NU opreste intrebarile despre platile reale (si invers)", () => {
    const t = socotealaTacerilorIng();
    for (let i = 0; i < 10; i++) t.tace("test");
    assert.equal(t.oprit("test"), true);
    assert.equal(t.oprit("live"), false, "trei plati de proba fara raspuns au oprit platile reale");
    /* Doua taceri pe mediul real si una pe cel de test nu fac trei „la rand” pe cel real. */
    const u = socotealaTacerilorIng();
    u.tace("live");
    u.tace("test");
    u.tace("live");
    assert.equal(u.oprit("live"), false);
    assert.equal(u.oprit("test"), false);
    u.tace("live");
    assert.equal(u.oprit("live"), true);
    assert.equal(u.oprit("test"), false);
    assert.deepEqual(u.oprite(), ["live"]);
  });

  test("un raspuns rupe sirul numai pe mediul lui", () => {
    const t = socotealaTacerilorIng();
    t.tace("live");
    t.tace("live");
    t.tace("test");
    t.tace("test");
    /* Banca a raspuns pe mediul real: sirul lui o ia de la capat, al celui de test ramane. */
    t.raspunde("live");
    t.tace("live");
    t.tace("live");
    assert.equal(t.oprit("live"), false);
    t.tace("test");
    assert.equal(t.oprit("test"), true);
    t.tace("live");
    assert.equal(t.oprit("live"), true);
    assert.deepEqual(t.oprite(), ["test", "live"]);
    /* Odata oprit, un raspuns tarziu il reporneste (bucla nu mai intreaba, dar regula ramane simpla). */
    t.raspunde("test");
    assert.equal(t.oprit("test"), false);
    assert.deepEqual(t.oprite(), ["live"]);
  });

  test("un mediu necunoscut se socoteste „test”, iar pragul se poate da", () => {
    const t = socotealaTacerilorIng(1);
    assert.equal(t.oprit(null), false);
    t.tace(undefined);
    assert.equal(t.oprit("test"), true);
    assert.equal(t.oprit("orice"), true);
    assert.equal(t.oprit("live"), false);
  });
});

describe("⚠ ce spun citirile cand raspunsul nu e bun ajunge la comerciant (motivul platii, pagina de configurare)", () => {
  const FARA_DIACRITICE = /\b(raspuns|raspunsul|plata|doua|stari|incasate|si)\b/;

  test("fragmentele sunt cu diacritice, ca restul textelor din panou", () => {
    const mesaje: string[] = [];
    for (const o of [null, "text", {}, { orderId: "x" }, { orderId: "70906e55-7114-41d6-8332-4609dc6590f3" }]) {
      const r = citesteInregistrareaIng(o);
      if (r.fel === "necitibil") mesaje.push(r.mesaj);
    }
    for (const o of [null, [], {}, { errorCode: "0" }]) {
      const r = citesteStareaIng(o);
      if (r.fel === "necitibil") mesaje.push(r.mesaj);
    }
    const stare = (peste: Partial<StareIng> = {}): StareIng => ({
      status: 2, orderNumber: "17", ecouOrderId: "", sumaBani: 2413, moneda: "946", depusBani: 2413, rambursatBani: null,
      actionCode: null, actionCodeDescription: "", ...peste,
    });
    for (const [a, b] of [
      [stare({ status: 4 }), stare()], [stare({ sumaBani: 1 }), stare()], [stare({ depusBani: 1 }), stare()], [stare({ orderNumber: "18" }), stare()],
    ] as const) {
      const r = imbinaCitirileIng(a, b);
      if (!r.ok) mesaje.push(r.mesaj);
    }
    assert.ok(mesaje.length >= 8, `mesaje adunate: ${mesaje.length}: ${mesaje.join(" | ")}`);
    for (const m of mesaje) assert.ok(!FARA_DIACRITICE.test(m), `fara diacritice: „${m}”`);
    assert.ok(mesaje.includes("răspunsul nu e un obiect JSON"));
    assert.ok(mesaje.includes("răspunsul nu are pagina de plată (formUrl)"));
    assert.ok(mesaje.some((m) => m.startsWith("cele două citiri dau stări diferite (4 și 2)")));
  });
});
