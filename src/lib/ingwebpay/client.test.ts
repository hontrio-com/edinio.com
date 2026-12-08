import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  inregistreazaPlataIng, intreabaStareaLaIng, motivulRefuzuluiIng, refuzDeAccesIng, refuzulOpresteAccesulIng, verificaDateleDeAccesIng,
  type CredentialeIng,
} from "./client";
import { corpulInregistrariiIng } from "./cerere";

/*
 * Clientul ING WebPay, cu `fetch` inlocuit. Raspunsurile sunt cele din ghidul bancii (capitolul 3.6) ori au forma
 * lor; nimic de aici nu a fost masurat pe mediul ING (vezi antetul din `client.ts`). Datele de acces sunt nascocite.
 */

const PAROLA = "Parola-de-proba_1";
const TEST: CredentialeIng = { sandbox: true, username: "MAGAZIN_API", password: PAROLA };
const REAL: CredentialeIng = { ...TEST, sandbox: false };
const ING_ID = "86faed41-d33b-4f10-b3bf-9c2a98ba4bd7";
const PAGINA = `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_ro.html?mdOrder=${ING_ID}`;

type Cerere = { adresa: string; metoda: string; antete: Record<string, string>; corp: URLSearchParams; redirect: unknown };
type Raspunde = (c: Cerere) => Response | Promise<Response>;

let cereri: Cerere[] = [];
let coada: Raspunde[] = [];
const fetchVechi = globalThis.fetch;

const json = (corp: unknown, status = 200) => () => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
const html = (corp: string, status: number) => () => new Response(corp, { status, headers: { "Content-Type": "text/html" } });
const cade = (nume = "TimeoutError") => () => { const e = new Error("fara raspuns"); e.name = nume; throw e; };

beforeEach(() => {
  cereri = [];
  coada = [];
  globalThis.fetch = (async (adresa: unknown, init?: RequestInit) => {
    const cerere: Cerere = {
      adresa: String(adresa),
      metoda: String(init?.method ?? "GET"),
      antete: { ...(init?.headers as Record<string, string> | undefined) },
      corp: init?.body instanceof URLSearchParams ? init.body : new URLSearchParams(String(init?.body ?? "")),
      redirect: init?.redirect,
    };
    cereri.push(cerere);
    const raspunde = coada.shift();
    if (!raspunde) throw new Error(`cerere neasteptata catre ${cerere.adresa}`);
    return raspunde(cerere);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = fetchVechi;
  assert.equal(coada.length, 0, "au ramas raspunsuri nefolosite: s-au facut mai putine cereri decat astepta proba");
});

const campuri = () => corpulInregistrariiIng({
  utilizator: TEST.username, parola: TEST.password, sumaBani: 2413,
  adresaIntoarcere: "https://www.edinio.com/api/ingwebpay/intoarcere/11111111-2222-4333-8444-555555555555",
  numarComanda: "0123", numeMagazin: "Casa Lumen", idPlata: "11111111-2222-4333-8444-555555555555", cineDaNumarul: "ing",
  email: null, trimiteEmail: false,
}).campuri;

/** Un raspuns extins (`getOrderStatusExtended.do`), cu forma din ghid. */
const extins = (x: Record<string, unknown> = {}) => ({
  errorCode: "0", errorMessage: "Success", orderNumber: "107370", orderStatus: 2, actionCode: 0,
  actionCodeDescription: "Request processed successfully", amount: 2413, currency: "946", date: 1403680642722,
  attributes: [{ name: "mdOrder", value: ING_ID }], ...x,
});
/** Un raspuns simplu (`getOrderStatus.do`), cu forma din ghid. */
const simplu = (x: Record<string, unknown> = {}) => ({
  ErrorCode: "0", ErrorMessage: "Success", OrderStatus: 2, OrderNumber: "107370", Amount: 2413, depositAmount: 2413, currency: "946", ...x,
});

describe("cum pleaca o cerere", () => {
  test("POST, formular, pe adresa mediului ales; ⚠ parola e in corp, niciodata in adresa", async () => {
    coada.push(json({ orderId: ING_ID, formUrl: PAGINA }), json({ orderId: ING_ID, formUrl: PAGINA.replace("-uat", "").replace("mpi_uat", "mpi") }));
    await inregistreazaPlataIng(TEST, campuri());
    await inregistreazaPlataIng(REAL, campuri());

    assert.equal(cereri[0].adresa, "https://securepay-uat.ing.ro/mpi_uat/rest/register.do");
    assert.equal(cereri[1].adresa, "https://securepay.ing.ro/mpi/rest/register.do");
    for (const c of cereri) {
      assert.equal(c.metoda, "POST");
      assert.equal(c.antete["Content-Type"], "application/x-www-form-urlencoded");
      assert.equal(c.redirect, "manual");
      assert.ok(!c.adresa.includes("?"), "nimic in adresa");
      assert.ok(!c.adresa.includes(PAROLA));
      assert.equal(c.corp.get("userName"), "MAGAZIN_API");
      assert.equal(c.corp.get("password"), PAROLA);
      assert.equal(c.corp.get("amount"), "2413");
      assert.equal(c.corp.get("currency"), "946");
    }
  });

  test("intrebarea despre stare: aceiasi patru parametri, intai la serviciul simplu", async () => {
    coada.push(json(simplu({ OrderStatus: 0, depositAmount: 0 })));
    await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(cereri.length, 1);
    assert.equal(cereri[0].adresa, "https://securepay-uat.ing.ro/mpi_uat/rest/getOrderStatus.do");
    assert.deepEqual(Object.fromEntries(cereri[0].corp), { userName: "MAGAZIN_API", password: PAROLA, orderId: ING_ID, language: "ro" });
  });

  test("⚠ fiecare cerere are limita ei de timp: 25 de secunde, iar intrebarea de detalii 10", async () => {
    /* Fara limita, o banca muta ar tine pe loc pornirea, intoarcerea clientului si cronul (care isi numara tacerile). */
    const cerute: number[] = [];
    const date: AbortSignal[] = [];
    const primite: unknown[] = [];
    const limitaVeche = AbortSignal.timeout;
    const fetchulProbei = globalThis.fetch;
    AbortSignal.timeout = (ms: number) => {
      cerute.push(ms);
      const semnal = new AbortController().signal;
      date.push(semnal);
      return semnal;
    };
    globalThis.fetch = ((adresa: string, init?: RequestInit) => {
      primite.push(init?.signal);
      return fetchulProbei(adresa, init);
    }) as typeof fetch;
    try {
      coada.push(json({ orderId: ING_ID, formUrl: PAGINA }), json(simplu()), json(extins()), json({ ErrorCode: "6", ErrorMessage: "Order not found" }));
      await inregistreazaPlataIng(TEST, campuri());
      await intreabaStareaLaIng(TEST, ING_ID);
      await verificaDateleDeAccesIng(TEST);
    } finally {
      AbortSignal.timeout = limitaVeche;
      globalThis.fetch = fetchulProbei;
    }
    assert.deepEqual(cereri.map((c) => c.adresa.split("/").pop()), ["register.do", "getOrderStatus.do", "getOrderStatusExtended.do", "getOrderStatus.do"]);
    assert.deepEqual(cerute, [25_000, 25_000, 10_000, 25_000]);
    assert.equal(primite.length, 4);
    primite.forEach((semnal, i) => assert.equal(semnal, date[i], `cererea ${i + 1} nu poarta semnalul cu limita ei de timp`));
  });
});

describe("inregistrarea platii", () => {
  test("exemplul din ghid: id-ul platii si pagina de plata a bancii", async () => {
    coada.push(json({ formUrl: PAGINA, orderId: ING_ID }));
    assert.deepEqual(await inregistreazaPlataIng(TEST, campuri()), { fel: "creata", orderId: ING_ID, formUrl: PAGINA });
  });

  test("⚠ pagina de plata care nu e a bancii: plata exista, dar clientul NU se trimite acolo", async () => {
    for (const rea of ["https://exemplu.com/plata?mdOrder=1", "http://securepay.ing.ro/x", "javascript:alert(1)"]) {
      coada.push(json({ formUrl: rea, orderId: ING_ID }));
      const r = await inregistreazaPlataIng(TEST, campuri());
      assert.equal(r.fel, "fara_pagina", rea);
      if (r.fel === "fara_pagina") assert.equal(r.orderId, ING_ID);
    }
  });

  test("refuzurile din ghid, fiecare cu motivul lui", async () => {
    const cazuri: Array<[number, string, string]> = [
      [1, "O comanda cu acelasi numar a fost deja procesata.", "duplicat"],
      [1, "O comanda cu acelasi numar a fost inregistrata dar nu a fost platita", "duplicat"],
      [3, "Valuta necunoscuta.", "moneda"],
      [3, "Valuta gresita.", "moneda"],
      [4, "Parametrul “orderNumber” nu este completat", "numar_lipsa"],
      [5, "Parametrul “orderNumber” este eronat", "numar_gresit"],
      [5, "Parametrul “password” este eronat", "credentiale"],
      [5, "Numele comerciantului nu este cunoscut", "credentiale"],
      [5, "Codul de utilizator este inactiv", "credentiale"],
      [5, "Access denied", "credentiale"],
      [4, "Parametrul “password” nu este completat", "credentiale"],
      [4, "Parametrul “Merchant name” nu este completat", "credentiale"],
      [5, "Merchant must change the password", "credentiale"],
      [5, "Parametrul “Suma” este eronat", "date"],
      [4, "Lipseste parametrul “Currency”", "date"],
      [5, "Parametrul “Language” este eronat", "date"],
      [4, "Parametrul “amount” nu este completat", "date"],
      [4, "Parametrul “returnUrl” nu este completat", "date"],
      [5, "Parametrul “OrderId” este eronat", "date"],
      /* ⚠ Tot ce nu spune limpede despre ce e vorba: nelamurit (se poarta ca un refuz al datelor de acces). */
      [9, "ceva nou", "nelamurit"],
      [5, "Invalid request", "nelamurit"],
      [5, "", "nelamurit"],
      [4, "", "nelamurit"],
    ];
    for (const [cod, mesaj, motiv] of cazuri) {
      assert.equal(motivulRefuzuluiIng(cod, mesaj), motiv, `${cod} ${mesaj}`);
      coada.push(json({ errorCode: String(cod), errorMessage: mesaj }));
      const r = await inregistreazaPlataIng(TEST, campuri());
      assert.equal(r.fel, "refuz", `${cod} ${mesaj}`);
      if (r.fel !== "refuz") continue;
      assert.equal(r.motiv, motiv, `${cod} ${mesaj}`);
      assert.equal(r.cod, String(cod));
      assert.ok(r.mesaj.includes(mesaj), "mesajul bancii ajunge la comerciant");
    }
  });

  test("⚠⚠ ce refuzuri opresc cererile catre ING: cele despre datele de acces si cele NELAMURITE", () => {
    assert.deepEqual(
      (["duplicat", "moneda", "numar_lipsa", "numar_gresit", "credentiale", "date", "nelamurit"] as const).filter(refuzulOpresteAccesulIng),
      ["credentiale", "nelamurit"],
    );
    /* „Parametrul password este eronat” are si cuvantul „Parametrul”: datele de acces se cauta inaintea datelor platii. */
    assert.equal(motivulRefuzuluiIng(5, "Parametrul “password” este eronat"), "credentiale");
    assert.equal(motivulRefuzuluiIng(5, "Parametrul “Merchant name” nu este completat"), "credentiale");
  });

  test("⚠ un cod de eroare bate orice: nici cu `orderId` si pagina alaturi plata nu e „creata”", async () => {
    coada.push(json({ errorCode: "5", errorMessage: "Access denied", orderId: ING_ID, formUrl: PAGINA }));
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "refuz");
  });

  test("codul 7 (eroare de sistem) e „nu stim”, nu un refuz al datelor", async () => {
    coada.push(json({ errorCode: "7", errorMessage: "Eroare de sistem" }));
    const r = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(r.fel, "necunoscut");
    if (r.fel === "necunoscut") assert.equal(r.cod, "7");
  });

  test("⚠ orice alt raspuns e „nu stim”: fara raspuns, 503 de la Akamai, 403 fara corp JSON, 200 cu altceva decat JSON, JSON gol", async () => {
    coada.push(cade());
    const fara = await inregistreazaPlataIng(TEST, campuri());
    assert.deepEqual({ fel: fara.fel, status: "status" in fara ? fara.status : -1, cod: "cod" in fara ? fara.cod : "" }, { fel: "necunoscut", status: 0, cod: "RETEA" });

    coada.push(html("<html><head><script>var a=1</script></head><body><h1>Service Unavailable</h1></body></html>", 503));
    const akamai = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(akamai.fel, "necunoscut");
    if (akamai.fel === "necunoscut") {
      assert.equal(akamai.cod, "HTTP_503");
      assert.ok(akamai.mesaj.includes("Service Unavailable"));
      assert.ok(!/[<>]|var a=1/.test(akamai.mesaj), "fara HTML in mesaj");
    }

    /* Pagina unui filtru din fata bancii („Access Denied” de la Akamai): parola n-a ajuns la platforma, deci nu e un refuz al ei. */
    coada.push(html("<html><body><h1>Access Denied</h1>Reference #18.2c</body></html>", 403));
    const filtru = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(filtru.fel, "necunoscut");
    if (filtru.fel === "necunoscut") assert.equal(filtru.cod, "HTTP_403");

    /* ⚠ O plata „inregistrata” nu se citeste de la alt status decat 200: clientul nu se trimite la o pagina spusa de un raspuns ciudat. */
    coada.push(json({ orderId: ING_ID, formUrl: PAGINA }, 500));
    const ciudat = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(ciudat.fel, "necunoscut");
    if (ciudat.fel === "necunoscut") assert.equal(ciudat.cod, "HTTP_500");

    /* Eroarea de sistem ramane „nu stim” si cu alt status. */
    coada.push(json({ errorCode: "7", errorMessage: "System error" }, 500));
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "necunoscut");

    coada.push(html("OK", 200));
    const text = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(text.fel, "necunoscut");
    if (text.fel === "necunoscut") assert.equal(text.cod, "FORMA");

    coada.push(json({}));
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "necunoscut");
    coada.push(json({ orderId: ING_ID }));
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "necunoscut", "fara pagina de plata in raspuns");
  });

  test("⚠⚠ un REFUZ se citeste si de la alt status decat 200: corpul cu `errorCode` e raspunsul platformei; un 401 e tot un refuz", async () => {
    /* Altfel o parola respinsa cu 401 ori 403 ar trece drept „nu stim” si s-ar trimite din nou la fiecare client. */
    for (const status of [400, 401, 403, 500]) {
      coada.push(json({ errorCode: "5", errorMessage: "Access denied" }, status));
      const r = await inregistreazaPlataIng(TEST, campuri());
      assert.equal(r.fel, "refuz", String(status));
      if (r.fel !== "refuz") continue;
      assert.deepEqual([r.motiv, r.cod, r.status], ["credentiale", "5", status]);
      assert.equal(refuzulOpresteAccesulIng(r.motiv), true);
      assert.ok(r.mesaj.includes(`HTTP ${status}`) && r.mesaj.includes("Access denied"));
    }
    /* Si celelalte refuzuri isi pastreaza motivul. */
    coada.push(json({ errorCode: "1", errorMessage: "O comanda cu acelasi numar a fost deja procesata." }, 400));
    const dublura = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(dublura.fel === "refuz" && dublura.motiv, "duplicat");

    /* 401 fara un corp al platformei: refuz nelamurit, deci opreste cererile. */
    for (const corp of [html("<h1>Unauthorized</h1>", 401), html("", 401), json({}, 401), json({ mesaj: "nu" }, 401)]) {
      coada.push(corp);
      const r = await inregistreazaPlataIng(TEST, campuri());
      assert.equal(r.fel, "refuz");
      if (r.fel !== "refuz") continue;
      assert.deepEqual([r.motiv, r.cod, r.status], ["nelamurit", "HTTP_401", 401]);
      assert.equal(refuzulOpresteAccesulIng(r.motiv), true);
      assert.ok(r.mesaj.includes("HTTP 401"));
      assert.ok(!/[<>]/.test(r.mesaj), "fara HTML in mesaj");
    }
  });

  test("⚠ un cod de eroare care nu e un numar e tot un refuz (nelamurit daca mesajul nu spune despre ce e vorba)", async () => {
    coada.push(json({ errorCode: "E_17", errorMessage: "" }));
    const r = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(r.fel, "refuz");
    if (r.fel === "refuz") {
      assert.equal(r.motiv, "nelamurit");
      assert.ok(r.mesaj.includes("E_17"), "codul scris de banca ajunge in mesaj");
    }
    /* Textul codului se citeste si el: unul care vorbeste despre acces e un refuz al datelor de acces. */
    coada.push(json({ errorCode: "ACCESS_FAILURE" }));
    const acces = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(acces.fel === "refuz" && acces.motiv, "credentiale");
    coada.push(json({ errorCode: "E_PWD", errorMessage: "Wrong password" }));
    const parola = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(parola.fel === "refuz" && parola.motiv, "credentiale");
    /* Un cod gol ori `null` nu e un cod: raspunsul se citeste mai departe. */
    coada.push(json({ errorCode: "", orderId: ING_ID, formUrl: PAGINA }), json({ errorCode: null, orderId: ING_ID, formUrl: PAGINA }));
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "creata");
    assert.equal((await inregistreazaPlataIng(TEST, campuri())).fel, "creata");
  });

  test("⚠ niciun rezultat nu poarta parola", async () => {
    const raspunsuri = [json({ formUrl: PAGINA, orderId: ING_ID }), json({ errorCode: "5", errorMessage: "Access denied" }), cade(), html("x", 500), html("x", 401)];
    for (const r of raspunsuri) {
      coada.push(r);
      assert.ok(!JSON.stringify(await inregistreazaPlataIng(TEST, campuri())).includes(PAROLA));
    }
  });
});

const serviciile = () => cereri.map((c) => c.adresa.split("/").pop());

describe("intrebarea despre stare", () => {
  test("plata inca in asteptare (0, 5): o singura intrebare, la serviciul simplu", async () => {
    for (const status of [0, 5]) {
      cereri = [];
      coada.push(json(simplu({ OrderStatus: status, depositAmount: 0 })));
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "stare", String(status));
      if (r.fel === "stare") {
        assert.equal(r.stare.status, status);
        assert.equal(r.stare.sumaBani, 2413);
        assert.equal(r.stare.moneda, "946");
        assert.equal(r.stare.orderNumber, "107370");
      }
      assert.deepEqual(serviciile(), ["getOrderStatus.do"], `starea ${status} nu cere detalii`);
    }
  });

  test("⚠ plata a iesit din asteptare (1, 2, 3, 4, 7): suma incasata vine din raspunsul simplu, ecoul id-ului din cel extins", async () => {
    for (const [status, depus] of [[1, 0], [2, 2413], [3, 0], [4, 2000], [7, 2000]] as const) {
      cereri = [];
      coada.push(json(simplu({ OrderStatus: status, depositAmount: depus })), json(extins({ orderStatus: status })));
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "stare", String(status));
      if (r.fel !== "stare") continue;
      assert.equal(r.stare.status, status);
      assert.equal(r.stare.depusBani, depus);
      assert.equal(r.stare.ecouOrderId, ING_ID, "ecoul id-ului vine din raspunsul extins");
      assert.deepEqual(serviciile(), ["getOrderStatus.do", "getOrderStatusExtended.do"]);
      assert.equal(cereri[1].corp.get("orderId"), ING_ID);
    }
  });

  test("plata respinsa (6): motivul bancii vine din raspunsul extins (pentru istoricul comerciantului)", async () => {
    coada.push(json(simplu({ OrderStatus: 6, depositAmount: 0, ErrorCode: "2", ErrorMessage: "Payment is declined" })),
      json(extins({ orderStatus: 6, actionCode: 210, actionCodeDescription: "TransactionDenied" })));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "stare");
    if (r.fel === "stare") {
      assert.equal(r.stare.status, 6);
      assert.equal(r.stare.actionCode, 210);
      assert.equal(r.stare.actionCodeDescription, "TransactionDenied");
      assert.equal(r.stare.ecouOrderId, ING_ID);
    }
    assert.equal(cereri.length, 2);
  });

  test("raspunsul extins care poarta sumele platformei (`paymentAmountInfo`): suma rambursata ajunge in stare", async () => {
    coada.push(json(simplu({ OrderStatus: 4, depositAmount: 2000 })),
      json(extins({ orderStatus: 4, paymentAmountInfo: { approvedAmount: 2413, depositedAmount: 2000, refundedAmount: 413 } })));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "stare");
    if (r.fel === "stare") { assert.equal(r.stare.depusBani, 2000); assert.equal(r.stare.rambursatBani, 413); }
  });

  test("⚠⚠ cele doua raspunsuri nu vorbesc despre aceeasi stare ori aceiasi bani: „nu stim”, nu o stare lipita din doua", async () => {
    coada.push(json(simplu({ OrderStatus: 2 })), json(extins({ orderStatus: 4 })));
    const altaStare = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(altaStare.fel, "necunoscut");
    if (altaStare.fel === "necunoscut") assert.equal(altaStare.cod, "NEPOTRIVIRE");

    coada.push(json(simplu({ Amount: 2000, depositAmount: 2000 })), json(extins({ orderStatus: 2 })));
    assert.equal((await intreabaStareaLaIng(TEST, ING_ID)).fel, "necunoscut", "alta suma");

    coada.push(json(simplu({ OrderNumber: "999" })), json(extins({ orderStatus: 2 })));
    assert.equal((await intreabaStareaLaIng(TEST, ING_ID)).fel, "necunoscut", "alta comanda");

    coada.push(json(simplu({ depositAmount: 2413 })), json(extins({ orderStatus: 2, paymentAmountInfo: { depositedAmount: 2000, refundedAmount: 413 } })));
    assert.equal((await intreabaStareaLaIng(TEST, ING_ID)).fel, "necunoscut", "alta suma incasata");
  });

  test("⚠ detaliile sunt un adaos: fara ele (timp depasit, 503, „negasita”, raspuns necitibil) ramane raspunsul simplu, intreg", async () => {
    for (const al2lea of [cade(), html("<h1>Service Unavailable</h1>", 503), json({ errorCode: "6", errorMessage: "x" }), html("text", 200), json({ errorCode: "7", errorMessage: "System error" })]) {
      cereri = [];
      coada.push(json(simplu({ OrderStatus: 2, depositAmount: 2413 })), al2lea);
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "stare");
      if (r.fel === "stare") {
        assert.equal(r.stare.status, 2);
        assert.equal(r.stare.depusBani, 2413);
        assert.equal(r.stare.sumaBani, 2413);
        assert.equal(r.stare.ecouOrderId, "");
        assert.equal(r.stare.actionCode, null);
      }
      assert.equal(cereri.length, 2);
    }
  });

  test("⚠⚠ „Access denied” de la serviciul extins NU e o parola gresita: cel simplu tocmai a raspuns cu aceleasi date", async () => {
    /* Un serviciu nedeschis pentru comerciant raspunde la fel ca o parola gresita. Dupa un raspuns bun al celui simplu, nu poate fi parola. */
    coada.push(json(simplu({ OrderStatus: 2, depositAmount: 2413 })), json({ errorCode: "5", errorMessage: "Access denied" }));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "stare");
    if (r.fel === "stare") assert.equal(r.stare.depusBani, 2413);
  });

  test("serviciul simplu raspunde fara suma incasata: starea vine cu incasarea NECUNOSCUTA (regula nu marcheaza singura)", async () => {
    const fara = simplu();
    delete (fara as Record<string, unknown>).depositAmount;
    coada.push(json(fara), json(extins({ orderStatus: 2 })));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "stare");
    if (r.fel === "stare") { assert.equal(r.stare.status, 2); assert.equal(r.stare.depusBani, null); }
    /* Daca o poarta raspunsul extins (sumele platformei), se ia de acolo. */
    coada.push(json(fara), json(extins({ orderStatus: 2, paymentAmountInfo: { depositedAmount: 2413, refundedAmount: 0 } })));
    const cu = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(cu.fel, "stare");
    if (cu.fel === "stare") assert.equal(cu.stare.depusBani, 2413);
  });

  test("⚠⚠ fara o STARE de la serviciul simplu nu se mai intreaba nimic: cel extins ar purta parola intr-o cerere pe care n-o judeca nimeni", async () => {
    const necitibile = [
      html("Not Found", 404), html("<h1>Service Unavailable</h1>", 503), html("<h1>Bad Gateway</h1>", 502), html("text", 200),
      json({ ErrorCode: "7", ErrorMessage: "System error" }), json({ ErrorCode: "0" }), json({ ErrorCode: "2", ErrorMessage: "Payment is declined" }),
      json([]), json({ OrderStatus: 9 }),
    ];
    for (const necitibil of necitibile) {
      cereri = [];
      coada.push(necitibil);
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "necunoscut");
      assert.deepEqual(serviciile(), ["getOrderStatus.do"], "o singura cerere");
    }
    coada.push(html("<h1>Service Unavailable</h1>", 503));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    if (r.fel === "necunoscut") assert.equal(r.cod, "HTTP_503");
  });

  test("⚠ o stare ori „plata necunoscuta” NU se citesc de la alt status decat 200", async () => {
    coada.push(json(simplu({ OrderStatus: 2, depositAmount: 2413 }), 500));
    const stare = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(stare.fel, "necunoscut", "o plata nu se socoteste incasata dupa un raspuns cu alt status decat 200");
    coada.push(json({ ErrorCode: "6", ErrorMessage: "Order not found" }, 404));
    const negasita = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(negasita.fel, "necunoscut");
    if (negasita.fel === "necunoscut") assert.equal(negasita.cod, "HTTP_404");
    assert.equal(cereri.length, 2);
  });

  test("⚠⚠ un REFUZ al intrebarii se citeste si de la alt status decat 200; un 401 fara corp e refuz de acces", async () => {
    for (const status of [400, 401, 403, 500]) {
      cereri = [];
      coada.push(json({ errorCode: "5", errorMessage: "Access denied" }, status));
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "refuz", String(status));
      if (r.fel === "refuz") {
        assert.deepEqual([r.deAcces, r.cod, r.status], [true, "5", status]);
        assert.ok(r.mesaj.includes(`HTTP ${status}`));
      }
      assert.equal(cereri.length, 1);
    }
    for (const corp of [html("<h1>Unauthorized</h1>", 401), html("", 401), json({}, 401)]) {
      cereri = [];
      coada.push(corp);
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "refuz");
      if (r.fel === "refuz") {
        assert.deepEqual([r.deAcces, r.cod, r.status], [true, "HTTP_401", 401]);
        assert.ok(!/[<>]/.test(r.mesaj));
      }
      assert.equal(cereri.length, 1);
    }
    /* Pagina unui filtru din fata bancii (403 fara corp JSON) nu e un refuz al platformei. */
    coada.push(html("<h1>Access Denied</h1>", 403));
    assert.equal((await intreabaStareaLaIng(TEST, ING_ID)).fel, "necunoscut");
    /* Un 404 despre id-ul platii ramane un refuz care nu e despre datele de acces. */
    coada.push(json({ errorCode: "5", errorMessage: "Parametrul “OrderId” este eronat" }, 400));
    const id = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(id.fel === "refuz" && id.deAcces, false);
  });

  test("⚠⚠ un cod de eroare NEDOCUMENTAT e un refuz, nu „nu stim”: intrebarea nu se reia la nesfarsit cu aceleasi date", async () => {
    const cazuri: Array<[Record<string, unknown>, boolean]> = [
      [{ ErrorCode: "1", ErrorMessage: "" }, true],
      [{ ErrorCode: "3", ErrorMessage: "ceva nou" }, true],
      [{ errorCode: 4, errorMessage: "Parametrul “password” nu este completat" }, true],
      [{ errorCode: "9" }, true],
      [{ errorCode: "ACCESS_FAILURE" }, true],
      [{ errorCode: "4", errorMessage: "Parametrul “orderId” nu este completat" }, false],
      [{ errorCode: "1", errorMessage: "Expected orderId or orderNumber" }, false],
    ];
    for (const [raspuns, deAcces] of cazuri) {
      cereri = [];
      coada.push(json(raspuns));
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "refuz", JSON.stringify(raspuns));
      if (r.fel === "refuz") assert.equal(r.deAcces, deAcces, JSON.stringify(raspuns));
      assert.equal(cereri.length, 1);
    }
  });

  test("⚠ fara raspuns: mesajul e pe intelesul comerciantului (ajunge in caseta platii si in pagina de configurare), fara numele tehnic", async () => {
    const mesajul = async (nume: string) => {
      coada.push(cade(nume));
      const r = await intreabaStareaLaIng(TEST, ING_ID);
      assert.equal(r.fel, "necunoscut");
      return r.fel === "necunoscut" ? r.mesaj : "";
    };
    assert.equal(await mesajul("TimeoutError"), "ING WebPay nu a răspuns la timp.");
    assert.equal(await mesajul("AbortError"), "ING WebPay nu a răspuns la timp.");
    assert.equal(await mesajul("TypeError"), "Legătura cu ING WebPay nu s-a putut face.");
    /* Numai un nume neasteptat ramane scris, pentru diagnostic. */
    assert.equal(await mesajul("EroareCiudata"), "Legătura cu ING WebPay nu s-a putut face (EroareCiudata).");
    /* Ce se arunca fara sa fie o eroare (un text, de pilda) nu rupe nimic. */
    coada.push(() => { throw "un text"; });
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel === "necunoscut" ? r.mesaj : "", "Legătura cu ING WebPay nu s-a putut face (eroare necunoscută).");
    /* La fel la inregistrare. */
    coada.push(cade());
    const p = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(p.fel === "necunoscut" ? p.mesaj : "", "ING WebPay nu a răspuns la timp.");
  });

  test("⚠ fara niciun raspuns (retea, timp depasit) nu se mai face a doua intrebare", async () => {
    coada.push(cade());
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "necunoscut");
    if (r.fel === "necunoscut") { assert.equal(r.status, 0); assert.equal(r.cod, "RETEA"); }
    assert.equal(cereri.length, 1);
  });

  test("codul 6 = ING nu stie de plata; codul 5 = intrebarea refuzata; ⚠⚠ dupa un refuz NU se mai face nicio cerere", async () => {
    coada.push(json({ ErrorCode: "6", ErrorMessage: "Order not found" }));
    assert.deepEqual(await intreabaStareaLaIng(TEST, ING_ID), { fel: "negasita", mesaj: "Order not found" });
    assert.equal(cereri.length, 1);

    cereri = [];
    coada.push(json({ ErrorCode: "5", ErrorMessage: "Access denied" }));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "refuz");
    if (r.fel === "refuz") {
      assert.equal(r.cod, "5");
      assert.ok(r.mesaj.includes("Access denied"));
      assert.deepEqual(Object.keys(r).sort(), ["cod", "deAcces", "fel", "mesaj", "status"]);
      assert.equal(r.deAcces, true);
    }
    /* Ghidul bancii: trei parole gresite la rand blocheaza contul. O intrebare = cel mult o parola gresita. */
    assert.deepEqual(serviciile(), ["getOrderStatus.do"]);

    cereri = [];
    coada.push(json({ ErrorCode: "5", ErrorMessage: "Parametrul “OrderId” este eronat" }));
    const altul = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(altul.fel, "refuz");
    if (altul.fel === "refuz") assert.equal(altul.deAcces, false, "un cod 5 despre orderId nu e despre datele de acces");
    assert.equal(cereri.length, 1);
  });

  test("⚠ exemplul din ghid: plata respinsa vine cu codul 2 in raspunsul simplu; e o stare, nu o intrebare picata", async () => {
    coada.push(json({
      expiration: "201512", cardholderName: "testc", depositAmount: 0, currency: "946", authCode: 2, ErrorCode: "2",
      ErrorMessage: "Payment is declined", OrderStatus: 6, OrderNumber: "12266", Pan: "425601**0206", Amount: 100, Ip: "192.168.5.158",
    }), html("text", 200));
    const r = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(r.fel, "stare");
    if (r.fel === "stare") assert.equal(r.stare.status, 6);
    assert.ok(!/testc|4256|192\.168/.test(JSON.stringify(r)), "datele cardului nu trec mai departe");
  });

  test("⚠ niciun rezultat nu poarta parola", async () => {
    for (const r of [[json(simplu({ OrderStatus: 0 }))], [json({ ErrorCode: "5", ErrorMessage: "Access denied" })], [cade()], [json(simplu()), json(extins())]]) {
      coada.push(...r);
      assert.ok(!JSON.stringify(await intreabaStareaLaIng(TEST, ING_ID)).includes(PAROLA));
    }
  });
});

describe("„Verifica legatura”", () => {
  test("ING cauta plata si nu o gaseste (codul 6): datele de acces sunt bune", async () => {
    coada.push(json({ ErrorCode: "6", ErrorMessage: "Order not found" }));
    assert.deepEqual(await verificaDateleDeAccesIng(TEST), { fel: "buna" });
    assert.equal(cereri[0].adresa, "https://securepay-uat.ing.ro/mpi_uat/rest/getOrderStatus.do");
  });

  test("intreaba de o plata care nu exista: un UUID nou la fiecare verificare, nimic altceva", async () => {
    coada.push(json({ ErrorCode: "6" }), json({ ErrorCode: "6" }));
    await verificaDateleDeAccesIng(TEST);
    await verificaDateleDeAccesIng(REAL);
    const [a, b] = cereri.map((c) => c.corp.get("orderId") ?? "");
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(a, b);
    assert.equal(cereri[1].adresa, "https://securepay.ing.ro/mpi/rest/getOrderStatus.do");
    assert.deepEqual([...cereri[0].corp.keys()].sort(), ["language", "orderId", "password", "userName"]);
  });

  test("codul 5 care vorbeste despre datele de acces: refuz dovedit, dintr-O SINGURA cerere", async () => {
    for (const mesaj of ["Access denied", "Parametrul “password” este eronat", "Numele comerciantului nu este cunoscut", "Codul de utilizator este inactiv"]) {
      cereri = [];
      assert.equal(refuzDeAccesIng(mesaj), true, mesaj);
      coada.push(json({ ErrorCode: "5", ErrorMessage: mesaj }));
      const r = await verificaDateleDeAccesIng(TEST);
      assert.equal(r.fel, "credentiale", mesaj);
      if (r.fel === "credentiale") {
        assert.ok(r.mesaj.includes(mesaj));
        assert.match(r.mesaj, /utilizatorul API și parola/);
      }
      assert.equal(cereri.length, 1, "o parola gresita nu se trimite de doua ori");
    }
  });

  test("⚠ codul 5 despre id-ul platii ori despre limba e „nu stim”: banca nu spune ca a refuzat datele de acces", async () => {
    for (const mesaj of ["Parametrul “OrderId” este eronat", "Wrong orderId", "Invalid mdOrder", "Parametrul “Language” este eronat"]) {
      assert.equal(refuzDeAccesIng(mesaj), false, mesaj);
      coada.push(json({ ErrorCode: "5", ErrorMessage: mesaj }));
      const r = await verificaDateleDeAccesIng(TEST);
      assert.equal(r.fel, "necunoscut", mesaj);
      if (r.fel === "necunoscut") assert.equal(r.faraRaspuns, false, "banca a raspuns: nu e o cerere ramasa fara raspuns");
    }
  });

  test("⚠⚠ un cod 5 NELAMURIT (mesaj necunoscut ori lipsa) e socotit refuz al datelor de acces, dintr-o singura cerere", async () => {
    for (const mesaj of ["", "Invalid request", "Eroare", "Autentificare esuata"]) {
      cereri = [];
      assert.equal(refuzDeAccesIng(mesaj), true, mesaj);
      coada.push(json({ ErrorCode: "5", ErrorMessage: mesaj }));
      const r = await verificaDateleDeAccesIng(TEST);
      assert.equal(r.fel, "credentiale", mesaj);
      assert.equal(cereri.length, 1);
    }
    /* Parola numita anume bate orice altceva ar mai pomeni mesajul. */
    assert.equal(refuzDeAccesIng("Wrong password for orderId"), true);
    assert.equal(refuzDeAccesIng("Access denied (language)"), true);
  });

  test("fara raspuns ori raspuns necitibil: „nu stim”", async () => {
    coada.push(cade());
    const tacere = await verificaDateleDeAccesIng(TEST);
    assert.equal(tacere.fel, "necunoscut");
    /* ⚠ Fara niciun raspuns nu stim daca cererea a ajuns la banca: se numara ca o verificare neprimita. */
    if (tacere.fel === "necunoscut") assert.equal(tacere.faraRaspuns, true);
    assert.equal(cereri.length, 1, "fara raspuns nu se mai intreaba a doua oara");

    cereri = [];
    coada.push(html("<h1>Service Unavailable</h1>", 503));
    const r = await verificaDateleDeAccesIng(TEST);
    assert.equal(r.fel, "necunoscut");
    if (r.fel === "necunoscut") {
      assert.ok(r.mesaj.includes("Service Unavailable"));
      assert.equal(r.faraRaspuns, false, "un 503 de la poarta bancii nu e o parola judecata");
    }
    assert.equal(cereri.length, 1);

    /* Eroarea de sistem (codul 7): tot „nu stim”, cu raspuns. */
    coada.push(json({ ErrorCode: "7", ErrorMessage: "System error" }));
    const sistem = await verificaDateleDeAccesIng(TEST);
    assert.deepEqual([sistem.fel, sistem.fel === "necunoscut" && sistem.faraRaspuns], ["necunoscut", false]);

    /* ⚠ 504 de la poarta bancii: cererea poate a ajuns si a fost judecata, ca la un timp depasit al nostru. */
    coada.push(html("<h1>Gateway Timeout</h1>", 504));
    const poarta = await verificaDateleDeAccesIng(TEST);
    assert.deepEqual([poarta.fel, poarta.fel === "necunoscut" && poarta.faraRaspuns], ["necunoscut", true]);
  });

  test("⚠⚠ o verificare e O SINGURA cerere, orice ar raspunde banca: parola pleaca o data", async () => {
    const raspunsuri = [
      json({ ErrorCode: "6" }), json({ ErrorCode: "5", ErrorMessage: "Access denied" }), json({ ErrorCode: "5", ErrorMessage: "Wrong orderId" }),
      json({ ErrorCode: "7" }), json(simplu({ OrderStatus: 0 })), html("Not Found", 404), html("x", 200), html("x", 503), html("x", 401), cade(),
    ];
    for (const raspuns of raspunsuri) {
      cereri = [];
      coada.push(raspuns);
      await verificaDateleDeAccesIng(TEST);
      assert.deepEqual(serviciile(), ["getOrderStatus.do"]);
    }
  });

  test("⚠ refuzuri care nu sunt codul 5 din ghid: 401, cod nedocumentat, cod care nu e numar = date de acces refuzate", async () => {
    for (const raspuns of [html("<h1>Unauthorized</h1>", 401), json({ ErrorCode: "9" }), json({ errorCode: "ACCESS_FAILURE" }), json({ errorCode: "5", errorMessage: "Access denied" }, 403)]) {
      coada.push(raspuns);
      const r = await verificaDateleDeAccesIng(TEST);
      assert.equal(r.fel, "credentiale");
      if (r.fel === "credentiale") assert.ok(!/[<>]/.test(r.mesaj));
    }
    /* ⚠ „Plata necunoscuta” cu alt status decat 200 NU dovedeste ca datele sunt bune. */
    coada.push(json({ ErrorCode: "6" }, 404));
    assert.equal((await verificaDateleDeAccesIng(TEST)).fel, "necunoscut");
  });

  test("o stare primita pentru o plata nascocita nu dovedeste nimic", async () => {
    coada.push(json(simplu({ OrderStatus: 0 })));
    assert.equal((await verificaDateleDeAccesIng(TEST)).fel, "necunoscut");
    assert.equal(cereri.length, 1);
  });

  test("⚠ niciun rezultat nu poarta parola", async () => {
    for (const r of [json({ ErrorCode: "6" }), json({ ErrorCode: "5", ErrorMessage: "Access denied" }), cade()]) {
      coada.push(r);
      assert.ok(!JSON.stringify(await verificaDateleDeAccesIng(TEST)).includes(PAROLA));
    }
  });
});

describe("⚠ pagina ADEVARATA a portii Akamai din fata ING (masurata pe 07.12.2026)", () => {
  /*
   * Primita la `POST https://securepay-uat.ing.ro/mpi_uat/rest/getOrderStatus.do`, cu utilizatorul de test din ghid:
   * HTTP 503, `text/html`, 278 de octeti, copiata octet cu octet (aceeasi in `plati/text-din-raspuns.test.ts`).
   */
  const AKAMAI = "<HTML><HEAD><TITLE>Error</TITLE></HEAD><BODY>\nAn error occurred while processing your request.<p>\n"
    + "Reference&#32;&#35;30&#46;dda0d517&#46;1796656986&#46;e925da3\n"
    + "<P>https&#58;&#47;&#47;errors&#46;edgesuite&#46;net&#47;30&#46;dda0d517&#46;1796656986&#46;e925da3</P>\n"
    + "</BODY></HTML>\n";
  const REFERINTA = "Reference #30.dda0d517.1796656986.e925da3 https://errors.edgesuite.net/30.dda0d517.1796656986.e925da3";

  test("verificarea, intrebarea si inregistrarea: „nu stim”, iar referinta portii se citeste in mesaj", async () => {
    assert.equal(AKAMAI.length, 278);
    const curat = (mesaj: string) => {
      assert.ok(mesaj.includes(REFERINTA), mesaj);
      assert.ok(!/&#|[<>]/.test(mesaj), `entitati ori HTML in mesaj: ${mesaj}`);
    };

    coada.push(html(AKAMAI, 503));
    const v = await verificaDateleDeAccesIng(TEST);
    assert.equal(v.fel, "necunoscut");
    if (v.fel === "necunoscut") {
      assert.equal(v.faraRaspuns, false, "pagina portii nu e o parola judecata (nu se numara)");
      curat(v.mesaj);
    }

    coada.push(html(AKAMAI, 503));
    const s = await intreabaStareaLaIng(TEST, ING_ID);
    assert.equal(s.fel, "necunoscut");
    if (s.fel === "necunoscut") {
      assert.equal(s.cod, "HTTP_503");
      curat(s.mesaj);
    }

    coada.push(html(AKAMAI, 503));
    const i = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(i.fel, "necunoscut");
    if (i.fel === "necunoscut") {
      assert.equal(i.cod, "HTTP_503");
      curat(i.mesaj);
    }
    assert.equal(cereri.length, 3, "o cerere la fiecare: dupa pagina portii nu se mai intreaba nimic");
  });

  test("⚠ un 401 cu pagina portii: refuz, iar mesajul ramane fara entitati si fara HTML", async () => {
    coada.push(html(AKAMAI, 401));
    const v = await verificaDateleDeAccesIng(TEST);
    assert.equal(v.fel, "credentiale");
    coada.push(html(AKAMAI, 401));
    const i = await inregistreazaPlataIng(TEST, campuri());
    assert.equal(i.fel, "refuz");
    if (i.fel === "refuz") {
      assert.ok(i.mesaj.includes("Reference #30.dda0d517"), i.mesaj);
      assert.ok(!/&#|[<>]/.test(i.mesaj), i.mesaj);
    }
  });
});
