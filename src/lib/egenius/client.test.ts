import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  initiazaPlataEgenius, intreabaComandaEgenius, motivulRefuzuluiEgenius, ramburseazaLaEgenius, refuzulOpresteAccesulEgenius,
  verificaDateleDeAccesEgenius,
  type CredentialeEgenius,
} from "./client";
import { corpulInitieriiEgenius, corpulRambursariiEgenius } from "./cerere";

/*
 * Clientul UniCredit eGenius, cu `fetch` inlocuit. Raspunsurile au forma din referinta bancii (versiunea 100); nimic
 * de aici nu a fost masurat pe un cont al bancii (vezi antetul din `client.ts`). Datele de acces sunt nascocite.
 */

const PAROLA = "Parola-de-proba_1x";
const MID = "TESTEDINIO01";
const CONT: CredentialeEgenius = { merchant_id: MID, api_password: PAROLA };
const JETON = Buffer.from(`merchant.${MID}:${PAROLA}`, "utf8").toString("base64");
const ID = "0b9f6a52-3c1e-4a8d-9f27-5d1c2e7a4b10";
const RADACINA = `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}`;
const SESIUNE = "SESSION0002776555632E1234567890";

type Cerere = { adresa: string; metoda: string; antete: Record<string, string>; corp: string | undefined; redirect: unknown };
type Raspunde = (c: Cerere) => Response | Promise<Response>;

let cereri: Cerere[] = [];
let coada: Raspunde[] = [];
const fetchVechi = globalThis.fetch;

const json = (corp: unknown, status = 200) => () => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
const html = (corp: string, status: number) => () => new Response(corp, { status, headers: { "Content-Type": "text/html" } });
const cade = (nume = "TimeoutError") => () => { const e = new Error("fara raspuns"); e.name = nume; throw e; };
const eroare = (cause: string, x: Record<string, unknown> = {}, status = 400) => json({ error: { cause, ...x }, result: "ERROR" }, status);

beforeEach(() => {
  cereri = [];
  coada = [];
  globalThis.fetch = (async (adresa: unknown, init?: RequestInit) => {
    const cerere: Cerere = {
      adresa: String(adresa),
      metoda: String(init?.method ?? "GET"),
      antete: { ...(init?.headers as Record<string, string> | undefined) },
      corp: init?.body === undefined || init?.body === null ? undefined : String(init.body),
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

const corpPornire = () => corpulInitieriiEgenius({
  operatie: "PURCHASE", sumaBani: 2413, adresaIntoarcere: `https://www.edinio.com/api/egenius/intoarcere/${ID}`, adresaNotificare: null,
  numarComanda: "#0123", numeMagazin: "Casa Lumen", idPlata: ID,
});

const pornita = (x: Record<string, unknown> = {}) => ({
  checkoutMode: "WEBSITE", merchant: MID, result: "SUCCESS", session: { id: SESIUNE, updateStatus: "SUCCESS", version: "8a1b2c3d01" },
  successIndicator: "a1b2c3d4e5f60718", ...x,
});

/** Comanda de la banca: 24,13 lei incasati. */
const comanda = (x: Record<string, unknown> = {}) => ({
  id: ID, merchant: MID, result: "SUCCESS", status: "CAPTURED", amount: 24.13, currency: "RON",
  totalAuthorizedAmount: 24.13, totalCapturedAmount: 24.13, totalRefundedAmount: 0,
  transaction: [{ result: "SUCCESS", transaction: { id: "1", type: "PAYMENT", amount: 24.13, currency: "RON" }, response: { gatewayCode: "APPROVED" } }],
  ...x,
});

const rambursata = (x: Record<string, unknown> = {}) => ({
  result: "SUCCESS", response: { gatewayCode: "APPROVED" }, order: { id: ID, totalRefundedAmount: 24.13, totalCapturedAmount: 24.13, status: "REFUNDED" },
  transaction: { id: "edn-r-1", type: "REFUND", amount: 24.13, currency: "RON" }, ...x,
});

const optiuni = (x: Record<string, unknown> = {}) => ({
  merchant: MID, result: "SUCCESS", supportedPaymentOperations: [{ supportedPaymentOperation: "AUTHORIZE" }, { supportedPaymentOperation: "PURCHASE" }], ...x,
});

describe("cum pleaca o cerere", () => {
  test("pornirea: POST cu JSON pe calea comerciantului; ⚠ parola e numai in antetul de autentificare", async () => {
    coada.push(json(pornita(), 201));
    await initiazaPlataEgenius(CONT, corpPornire());
    const c = cereri[0];
    assert.equal(c.adresa, `${RADACINA}/session`);
    assert.equal(c.metoda, "POST");
    assert.deepEqual(c.antete, { Accept: "application/json", Authorization: `Basic ${JETON}`, "Content-Type": "application/json; charset=UTF-8" });
    assert.equal(c.redirect, "manual");
    assert.ok(!c.adresa.includes("?") && !c.adresa.includes(PAROLA));
    assert.ok(!String(c.corp).includes(PAROLA) && !String(c.corp).includes(JETON));
    assert.deepEqual(JSON.parse(String(c.corp)), corpPornire());
  });

  test("intrebarea: GET fara corp, pe id-ul platii noastre", async () => {
    coada.push(json(comanda()));
    await intreabaComandaEgenius(CONT, ID);
    const c = cereri[0];
    assert.equal(c.adresa, `${RADACINA}/order/${ID}`);
    assert.equal(c.metoda, "GET");
    assert.equal(c.corp, undefined);
    assert.deepEqual(c.antete, { Accept: "application/json", Authorization: `Basic ${JETON}` });
    assert.equal(c.redirect, "manual");
  });

  test("rambursarea: PUT pe comanda si pe id-ul de tranzactie ales de noi, cu suma si moneda", async () => {
    coada.push(json(rambursata()));
    await ramburseazaLaEgenius(CONT, ID, "edn-r-1", corpulRambursariiEgenius(2413));
    const c = cereri[0];
    assert.equal(c.adresa, `${RADACINA}/order/${ID}/transaction/edn-r-1`);
    assert.equal(c.metoda, "PUT");
    assert.equal(c.antete["Content-Type"], "application/json; charset=UTF-8");
    assert.equal(c.antete.Authorization, `Basic ${JETON}`);
    assert.deepEqual(JSON.parse(String(c.corp)), { apiOperation: "REFUND", transaction: { amount: "24.13", currency: "RON" } });
  });

  test("verificarea legaturii: POST cu corpul gol `{}`, fara `apiOperation`", async () => {
    coada.push(json(optiuni()));
    await verificaDateleDeAccesEgenius(CONT);
    const c = cereri[0];
    assert.equal(c.adresa, `${RADACINA}/paymentOptionsInquiry`);
    assert.equal(c.metoda, "POST");
    assert.equal(c.corp, "{}");
    assert.equal(c.antete.Authorization, `Basic ${JETON}`);
  });

  test("⚠ fiecare cerere are limita ei de timp: 25 de secunde", async () => {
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
      coada.push(json(pornita()), json(comanda()), json(rambursata()), json(optiuni()));
      await initiazaPlataEgenius(CONT, corpPornire());
      await intreabaComandaEgenius(CONT, ID);
      await ramburseazaLaEgenius(CONT, ID, "edn-r-1", corpulRambursariiEgenius(2413));
      await verificaDateleDeAccesEgenius(CONT);
    } finally {
      AbortSignal.timeout = limitaVeche;
      globalThis.fetch = fetchulProbei;
    }
    assert.deepEqual(cerute, [25_000, 25_000, 25_000, 25_000]);
    assert.equal(primite.length, 4);
    primite.forEach((semnal, i) => assert.equal(semnal, date[i], `cererea ${i + 1} nu poarta semnalul cu limita ei de timp`));
  });

  test("⚠⚠ date de acces cu forma gresita NU pleaca la banca: un ID care ar strica adresa, o parola ramasa cifrata ori lipsa", async () => {
    const rele: CredentialeEgenius[] = [
      { merchant_id: "TEST/../altul", api_password: PAROLA },
      { merchant_id: "TEST CU SPATIU", api_password: PAROLA },
      { merchant_id: "", api_password: PAROLA },
      { merchant_id: `${MID}?x=1`, api_password: PAROLA },
      { merchant_id: MID, api_password: "enc.v1.YWJjZGVmZ2hpamtsbW5vcA==" },
      { merchant_id: MID, api_password: "" },
      { merchant_id: MID, api_password: "scurta" },
      { merchant_id: MID, api_password: "cu spatiu in ea" },
    ];
    for (const c of rele) {
      const rezultate = [
        await initiazaPlataEgenius(c, corpPornire()),
        await intreabaComandaEgenius(c, ID),
        await ramburseazaLaEgenius(c, ID, "edn-r-1", corpulRambursariiEgenius(2413)),
      ];
      for (const r of rezultate) {
        assert.equal(r.fel, "necunoscut", JSON.stringify(c.merchant_id));
        if (r.fel === "necunoscut") { assert.equal(r.status, 0); assert.equal(r.cod, "DATE"); }
      }
      assert.equal((await verificaDateleDeAccesEgenius(c)).fel, "necunoscut");
    }
    assert.equal(cereri.length, 0, "nicio cerere nu a plecat");
  });

  test("⚠ id-uri cu alta forma decat a noastra nu pleaca: id-ul platii e un UUID, al rambursarii e `edn-r-<n>`", async () => {
    for (const id of ["", "0123", "../session", `${ID}/transaction/1`, ID.toUpperCase(), `${ID} `]) {
      const r = await intreabaComandaEgenius(CONT, id);
      assert.equal(r.fel === "necunoscut" ? r.cod : "", "DATE", id);
      const rr = await ramburseazaLaEgenius(CONT, id, "edn-r-1", corpulRambursariiEgenius(2413));
      assert.equal(rr.fel === "necunoscut" ? rr.cod : "", "DATE", id);
    }
    for (const tx of ["", "1", "edn-r-0", "edn-r-", "edn-r-12345", "edn-r-1/x", "EDN-R-1", "refund-1"]) {
      const r = await ramburseazaLaEgenius(CONT, ID, tx, corpulRambursariiEgenius(2413));
      assert.equal(r.fel === "necunoscut" ? r.cod : "", "DATE", tx);
    }
    assert.equal(cereri.length, 0, "nicio cerere nu a plecat");
  });
});

describe("pornirea platii", () => {
  test("sesiunea si indicatorul, la 201 si la 200", async () => {
    for (const status of [201, 200]) {
      coada.push(json(pornita(), status));
      assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), { fel: "creata", sessionId: SESIUNE, indicator: "a1b2c3d4e5f60718" });
    }
    coada.push(json(pornita({ successIndicator: undefined })));
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), { fel: "creata", sessionId: SESIUNE, indicator: null });
  });

  test("⚠ HTTP 401 = ID-ul si parola refuzate, cu ori fara corp, orice ar scrie in el", async () => {
    const raspunsuri = [
      html("", 401), html("<html><body>Unauthorized</body></html>", 401),
      eroare("INVALID_REQUEST", { explanation: "Invalid credentials." }, 401), json(pornita(), 401),
    ];
    for (const r of raspunsuri) {
      coada.push(r);
      assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), {
        fel: "refuz", status: 401, cod: "HTTP_401", motiv: "credentiale",
        mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).",
      });
    }
  });

  test("⚠⚠ numai refuzul datelor de acces opreste cererile catre banca", () => {
    assert.equal(refuzulOpresteAccesulEgenius("credentiale"), true);
    for (const m of ["operatie", "moneda", "notificare", "date", "respinsa"] as const) assert.equal(refuzulOpresteAccesulEgenius(m), false, m);
  });

  test("refuzurile cererii, fiecare cu motivul lui, dupa campul numit de banca", async () => {
    const cazuri: Array<[Record<string, unknown>, string, string]> = [
      [{ field: "interaction.operation", validationType: "UNSUPPORTED", explanation: "Value 'PURCHASE' is unsupported." }, "operatie",
        "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST, câmpul „interaction.operation” (UNSUPPORTED): „Value 'PURCHASE' is unsupported.”)."],
      [{ field: "order.currency", validationType: "UNSUPPORTED" }, "moneda",
        "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST, câmpul „order.currency” (UNSUPPORTED))."],
      [{ field: "order.notificationUrl", validationType: "INVALID" }, "notificare",
        "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST, câmpul „order.notificationUrl” (INVALID))."],
      [{ field: "order.amount", validationType: "INVALID", explanation: "Value '0.00' is invalid." }, "date",
        "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST, câmpul „order.amount” (INVALID): „Value '0.00' is invalid.”)."],
      [{ explanation: "Merchant not enabled." }, "date",
        "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST: „Merchant not enabled.”)."],
      [{}, "date", "UniCredit eGenius a refuzat pornirea plății (HTTP 400, INVALID_REQUEST)."],
    ];
    for (const [x, motiv, mesaj] of cazuri) {
      coada.push(eroare("INVALID_REQUEST", x));
      assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), { fel: "refuz", status: 400, cod: "INVALID_REQUEST", motiv, mesaj });
    }
    coada.push(eroare("REQUEST_REJECTED", { supportCode: "S-123" }, 403));
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), {
      fel: "refuz", status: 403, cod: "REQUEST_REJECTED", motiv: "respinsa",
      mesaj: "UniCredit eGenius a refuzat pornirea plății (HTTP 403, REQUEST_REJECTED).",
    });
    /* Aceeasi eroare, cu status 200: tot un refuz, fara status in mesaj. */
    coada.push(eroare("INVALID_REQUEST", { field: "order.id" }, 200));
    const r = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(r.fel === "refuz" ? r.mesaj : "", "UniCredit eGenius a refuzat pornirea plății (INVALID_REQUEST, câmpul „order.id”).");
  });

  test("motivul se ia din NUMELE campului, nu din text", () => {
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "interaction.operation"), "operatie");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "operation"), "operatie");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "order.currency"), "moneda");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "currency"), "moneda");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "order.notificationUrl"), "notificare");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "notificationUrl"), "notificare");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "order.notificationUrlX"), "date");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "apiOperation"), "date");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "order.currencyConversion.x"), "date");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", ""), "date");
    assert.equal(motivulRefuzuluiEgenius("REQUEST_REJECTED", "interaction.operation"), "respinsa");
    /* Numele campului se recunoaste oricum ar fi scris cu litere mari ori mici. */
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "INTERACTION.OPERATION"), "operatie");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "Interaction.Operation"), "operatie");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "ORDER.CURRENCY"), "moneda");
    assert.equal(motivulRefuzuluiEgenius("INVALID_REQUEST", "order.notificationurl"), "notificare");
  });

  test("⚠ o eroare bate orice: nici cu sesiunea alaturi plata nu e „creata”", async () => {
    coada.push(json({ ...pornita(), result: "ERROR", error: { cause: "INVALID_REQUEST" } }));
    assert.equal((await initiazaPlataEgenius(CONT, corpPornire())).fel, "refuz");
    coada.push(json({ ...pornita(), error: { cause: "SERVER_FAILED" } }));
    assert.equal((await initiazaPlataEgenius(CONT, corpPornire())).fel, "necunoscut");
  });

  test("⚠ o sesiune NU se citeste de la un status care nu e 2xx", async () => {
    for (const status of [500, 502, 400, 404, 302, 300]) {
      coada.push(json(pornita(), status));
      const r = await initiazaPlataEgenius(CONT, corpPornire());
      assert.equal(r.fel, "necunoscut", String(status));
      if (r.fel === "necunoscut") assert.equal(r.cod, `HTTP_${status}`);
    }
  });

  test("poarta ocupata ori cazuta (SERVER_BUSY, SERVER_FAILED) e „nu stim”, nu un refuz", async () => {
    coada.push(eroare("SERVER_BUSY", { explanation: "Try again later." }, 503));
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), {
      fel: "necunoscut", status: 503, cod: "SERVER_BUSY",
      mesaj: "UniCredit eGenius nu a putut răspunde la pornirea plății (HTTP 503, SERVER_BUSY: „Try again later.”).",
    });
    coada.push(eroare("SERVER_FAILED", { supportCode: "X1" }, 500));
    const r = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(r.fel === "necunoscut" ? r.cod : "", "SERVER_FAILED");
    /* O cauza pe care referinta nu o are ori una lipsa: tot „nu stim”. */
    coada.push(eroare("CEVA_NOU"), json({ result: "ERROR" }));
    const nou = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(nou.fel === "necunoscut" ? nou.cod : "", "CEVA_NOU");
    const fara = await initiazaPlataEgenius(CONT, corpPornire());
    assert.deepEqual(fara, { fel: "necunoscut", status: 200, cod: "EROARE", mesaj: "UniCredit eGenius nu a putut răspunde la pornirea plății (eroare fără cauză)." });
  });

  test("⚠ orice alt raspuns e „nu stim”: fara raspuns, 503 cu HTML, 403 fara JSON, 200 cu altceva decat JSON, JSON fara sesiune", async () => {
    coada.push(cade());
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: "UniCredit eGenius nu a răspuns la timp." });

    coada.push(html("<html><head><script>var x = 1;</script></head><body><h1>Service  Unavailable</h1></body></html>", 503));
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), {
      fel: "necunoscut", status: 503, cod: "HTTP_503", mesaj: "UniCredit eGenius a răspuns neașteptat la pornirea plății: Service Unavailable",
    });

    coada.push(html("Forbidden", 403));
    const interzis = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(interzis.fel === "necunoscut" ? interzis.cod : "", "HTTP_403");

    coada.push(html("", 502));
    const gol = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(gol.fel === "necunoscut" ? gol.mesaj : "", "UniCredit eGenius a răspuns neașteptat la pornirea plății: HTTP 502");

    /* O pagina lunga ajunge in mesaj numai cu primele 300 de caractere. */
    coada.push(html(`<p>${"y".repeat(1000)}</p>`, 503));
    const lunga = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(lunga.fel === "necunoscut" ? lunga.mesaj : "", `UniCredit eGenius a răspuns neașteptat la pornirea plății: ${"y".repeat(300)}`);

    coada.push(html("OK", 200));
    assert.deepEqual(await initiazaPlataEgenius(CONT, corpPornire()), {
      fel: "necunoscut", status: 200, cod: "FORMA",
      mesaj: "Răspunsul UniCredit eGenius la pornirea plății nu are forma așteptată (raspunsul nu e un obiect): OK",
    });

    coada.push(json({ result: "SUCCESS", merchant: MID }));
    const faraSesiune = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(faraSesiune.fel === "necunoscut" ? faraSesiune.cod : "", "FORMA");

    for (const result of ["FAILURE", "PENDING", "UNKNOWN"]) {
      coada.push(json(pornita({ result })));
      const r = await initiazaPlataEgenius(CONT, corpPornire());
      assert.equal(r.fel === "necunoscut" ? r.cod : "", "FORMA", result);
    }
  });

  test("explicatia bancii se arata curatata: pe un rand, fara caractere de control, scurta", async () => {
    coada.push(eroare("INVALID_REQUEST", { explanation: `  Linia unu\nlinia\tdoi\u0000\u0007\u007f  ${"x".repeat(400)}`, field: "order.description" }));
    const r = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(r.fel, "refuz");
    if (r.fel !== "refuz") return;
    assert.ok(r.mesaj.includes("„Linia unu linia doi xxx"), r.mesaj);
    assert.ok(!/[\n\t]/.test(r.mesaj) && !r.mesaj.includes("\u0000") && !r.mesaj.includes("\u0007") && !r.mesaj.includes("\u007f"));
    assert.ok(r.mesaj.length < 340, String(r.mesaj.length));
  });

  test("⚠ fara raspuns: mesajul e pe intelesul comerciantului, fara numele tehnic", async () => {
    const mesajul = async (raspunde: Raspunde) => {
      coada.push(raspunde);
      const r = await initiazaPlataEgenius(CONT, corpPornire());
      assert.equal(r.fel, "necunoscut");
      return r.fel === "necunoscut" ? r.mesaj : "";
    };
    assert.equal(await mesajul(cade("TimeoutError")), "UniCredit eGenius nu a răspuns la timp.");
    assert.equal(await mesajul(cade("AbortError")), "UniCredit eGenius nu a răspuns la timp.");
    assert.equal(await mesajul(cade("TypeError")), "Legătura cu UniCredit eGenius nu s-a putut face.");
    assert.equal(await mesajul(cade("EroareCiudata")), "Legătura cu UniCredit eGenius nu s-a putut face (EroareCiudata).");
    assert.equal(await mesajul(() => { throw "un text"; }), "Legătura cu UniCredit eGenius nu s-a putut face (eroare necunoscută).");
  });

  test("⚠ niciun rezultat nu poarta parola ori jetonul de autentificare", async () => {
    const raspunsuri = [json(pornita()), eroare("INVALID_REQUEST", { explanation: "x" }), cade(), html("x", 500), html("x", 401), html(`ecou ${PAROLA}`, 418)];
    for (const [i, r] of raspunsuri.entries()) {
      coada.push(r);
      const text = JSON.stringify(await initiazaPlataEgenius(CONT, corpPornire()));
      assert.ok(!text.includes(JETON), `raspunsul ${i}`);
      /* Singurul loc din care parola ar putea aparea e un ecou al bancii; raspunsul bancii nu o poarta. */
      if (i !== 5) assert.ok(!text.includes(PAROLA), `raspunsul ${i}`);
    }
  });
});

describe("intrebarea despre comanda", () => {
  test("comanda platita: totalurile si tranzactiile, citite", async () => {
    coada.push(json(comanda()));
    const r = await intreabaComandaEgenius(CONT, ID);
    assert.equal(r.fel, "comanda");
    if (r.fel !== "comanda") return;
    assert.deepEqual(
      [r.comanda.id, r.comanda.comerciant, r.comanda.status, r.comanda.incasatBani, r.comanda.autorizatBani, r.comanda.rambursatBani, r.comanda.tranzactii.length],
      [ID, MID, "CAPTURED", 2413, 2413, 0, 1],
    );
  });

  test("⚠⚠ raspunsul trebuie sa fie despre plata intrebata si despre comerciantul intrebat", async () => {
    const straine = [
      comanda({ id: "c7d1e2f3-0a4b-4c5d-8e6f-7a8b9c0d1e2f" }), comanda({ merchant: "ALTCOMERCIANT" }), comanda({ merchant: undefined }),
      comanda({ merchant: MID.toLowerCase() }), comanda({ id: ID.toUpperCase() }),
    ];
    for (const s of straine) {
      coada.push(json(s));
      assert.deepEqual(await intreabaComandaEgenius(CONT, ID), {
        fel: "necunoscut", status: 200, cod: "STRAIN", mesaj: "UniCredit eGenius a răspuns despre altă plată ori alt comerciant decât cele întrebate.",
      });
    }
  });

  test("⚠⚠ comanda necunoscuta la banca (clientul n-a incercat nicio plata): un INVALID_REQUEST fara camp ori despre comanda", async () => {
    const cazuri: Array<[Record<string, unknown>, number]> = [
      [{ explanation: `Unable to find order ${ID}` }, 400],
      [{ explanation: "Value is invalid.", field: "orderId", validationType: "INVALID" }, 400],
      [{ field: "order.id" }, 400],
      [{}, 400],
      [{ explanation: "Not found" }, 404],
      [{ field: "orderid" }, 200],
      /* Numele campului, cu orice litere mari ori mici. */
      [{ field: "Order.Id" }, 400],
      [{ field: "ORDERID" }, 400],
    ];
    for (const [x, status] of cazuri) {
      coada.push(eroare("INVALID_REQUEST", x, status));
      const r = await intreabaComandaEgenius(CONT, ID);
      assert.equal(r.fel, "negasita", JSON.stringify(x));
      if (r.fel === "negasita") assert.ok(r.mesaj.startsWith("UniCredit eGenius a refuzat întrebarea despre plată ("), r.mesaj);
    }
  });

  test("⚠ un INVALID_REQUEST despre ALT camp nu e „comanda negasita”: e un refuz, iar randul nu se inchide din el", async () => {
    for (const field of ["merchantId", "version", "apiOperation"]) {
      coada.push(eroare("INVALID_REQUEST", { field }));
      const r = await intreabaComandaEgenius(CONT, ID);
      assert.equal(r.fel, "refuz", field);
      if (r.fel === "refuz") { assert.equal(r.deAcces, false); assert.equal(r.cod, "INVALID_REQUEST"); }
    }
  });

  test("⚠⚠ HTTP 401 e refuzul datelor de acces, chiar daca in corp scrie INVALID_REQUEST: nu e „comanda negasita”", async () => {
    for (const r of [html("", 401), eroare("INVALID_REQUEST", { explanation: "Invalid credentials." }, 401), eroare("INVALID_REQUEST", { field: "orderId" }, 401), json(comanda(), 401)]) {
      coada.push(r);
      assert.deepEqual(await intreabaComandaEgenius(CONT, ID), {
        fel: "refuz", status: 401, cod: "HTTP_401", deAcces: true, mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).",
      });
    }
  });

  test("respinsa de poarta (REQUEST_REJECTED): refuz, dar nu al datelor de acces", async () => {
    coada.push(eroare("REQUEST_REJECTED", {}, 403));
    assert.deepEqual(await intreabaComandaEgenius(CONT, ID), {
      fel: "refuz", status: 403, cod: "REQUEST_REJECTED", deAcces: false,
      mesaj: "UniCredit eGenius a refuzat întrebarea despre plată (HTTP 403, REQUEST_REJECTED).",
    });
  });

  test("⚠ o comanda NU se citeste de la un status care nu e 2xx", async () => {
    for (const status of [500, 503, 400, 404, 403, 302, 300]) {
      coada.push(json(comanda(), status));
      const r = await intreabaComandaEgenius(CONT, ID);
      assert.equal(r.fel, "necunoscut", String(status));
      if (r.fel === "necunoscut") assert.equal(r.cod, `HTTP_${status}`);
    }
  });

  test("„nu stim”: fara raspuns, poarta ocupata, HTML, JSON fara id", async () => {
    coada.push(cade("TypeError"));
    assert.deepEqual(await intreabaComandaEgenius(CONT, ID), { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: "Legătura cu UniCredit eGenius nu s-a putut face." });
    coada.push(eroare("SERVER_BUSY", {}, 503));
    const ocupata = await intreabaComandaEgenius(CONT, ID);
    assert.equal(ocupata.fel === "necunoscut" ? ocupata.cod : "", "SERVER_BUSY");
    coada.push(eroare("SERVER_FAILED", {}, 500));
    const cazuta = await intreabaComandaEgenius(CONT, ID);
    assert.equal(cazuta.fel === "necunoscut" ? cazuta.cod : "", "SERVER_FAILED");
    coada.push(html("<html><body>Bad Gateway</body></html>", 502));
    const poarta = await intreabaComandaEgenius(CONT, ID);
    assert.equal(poarta.fel === "necunoscut" ? poarta.cod : "", "HTTP_502");
    coada.push(html("nu e json", 200));
    const text = await intreabaComandaEgenius(CONT, ID);
    assert.equal(text.fel === "necunoscut" ? text.cod : "", "FORMA");
    coada.push(json({ result: "SUCCESS", totalCapturedAmount: 24.13 }));
    assert.deepEqual(await intreabaComandaEgenius(CONT, ID), {
      fel: "necunoscut", status: 200, cod: "FORMA",
      mesaj: "Răspunsul UniCredit eGenius la întrebarea despre plată nu are forma așteptată (raspunsul nu poarta id-ul comenzii): {\"result\":\"SUCCESS\",\"totalCapturedAmount\":24.13}",
    });
    coada.push(json([comanda()]));
    const lista = await intreabaComandaEgenius(CONT, ID);
    assert.equal(lista.fel === "necunoscut" ? lista.cod : "", "FORMA");
  });

  test("o singura cerere, orice ar raspunde banca", async () => {
    for (const r of [json(comanda()), eroare("INVALID_REQUEST"), html("", 401), cade(), html("x", 500)]) {
      cereri = [];
      coada.push(r);
      await intreabaComandaEgenius(CONT, ID);
      assert.equal(cereri.length, 1);
    }
  });

  test("⚠ niciun rezultat nu poarta parola ori jetonul", async () => {
    for (const r of [json(comanda()), eroare("INVALID_REQUEST", { explanation: "x" }), html("", 401), cade(), html("x", 500)]) {
      coada.push(r);
      const text = JSON.stringify(await intreabaComandaEgenius(CONT, ID));
      assert.ok(!text.includes(PAROLA) && !text.includes(JETON));
    }
  });
});

describe("rambursarea", () => {
  const cere = () => ramburseazaLaEgenius(CONT, ID, "edn-r-1", corpulRambursariiEgenius(2413));

  test("primita si aprobata: rezultatul, codul si totalul intors al comenzii", async () => {
    coada.push(json(rambursata()));
    assert.deepEqual(await cere(), { fel: "tranzactie", rezultat: "SUCCESS", cod: "APPROVED", rambursatBani: 2413 });
    coada.push(json(rambursata(), 201));
    assert.equal((await cere()).fel, "tranzactie");
  });

  test("respinsa de banca procesatoare ori inca in curs: tot un raspuns despre tranzactie, cu rezultatul ei", async () => {
    coada.push(json({ result: "FAILURE", response: { gatewayCode: "DECLINED" }, order: { totalRefundedAmount: 0 } }));
    assert.deepEqual(await cere(), { fel: "tranzactie", rezultat: "FAILURE", cod: "DECLINED", rambursatBani: 0 });
    coada.push(json({ result: "PENDING", response: { gatewayCode: "SUBMITTED" } }));
    assert.deepEqual(await cere(), { fel: "tranzactie", rezultat: "PENDING", cod: "SUBMITTED", rambursatBani: null });
    coada.push(json({ result: "UNKNOWN", response: { gatewayCode: "UNKNOWN" } }));
    assert.deepEqual(await cere(), { fel: "tranzactie", rezultat: "UNKNOWN", cod: "UNKNOWN", rambursatBani: null });
  });

  test("cererea refuzata de poarta: refuz (nu al datelor de acces); HTTP 401: al datelor de acces", async () => {
    coada.push(eroare("INVALID_REQUEST", { field: "transaction.amount", validationType: "INVALID", explanation: "Requested refund amount exceeds available amount." }));
    assert.deepEqual(await cere(), {
      fel: "refuz", status: 400, cod: "INVALID_REQUEST", deAcces: false,
      mesaj: "UniCredit eGenius a refuzat rambursarea (HTTP 400, INVALID_REQUEST, câmpul „transaction.amount” (INVALID): „Requested refund amount exceeds available amount.”).",
    });
    coada.push(eroare("REQUEST_REJECTED", {}, 403));
    const respinsa = await cere();
    assert.equal(respinsa.fel === "refuz" ? respinsa.deAcces : null, false);
    coada.push(html("", 401));
    assert.deepEqual(await cere(), { fel: "refuz", status: 401, cod: "HTTP_401", deAcces: true, mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401)." });
  });

  test("⚠ „nu stim” (poate s-a facut): fara raspuns, poarta cazuta, raspuns necitibil, un raspuns bun cu status rau", async () => {
    coada.push(cade());
    assert.deepEqual(await cere(), { fel: "necunoscut", status: 0, cod: "RETEA", mesaj: "UniCredit eGenius nu a răspuns la timp." });
    coada.push(eroare("SERVER_FAILED", {}, 500));
    const cazuta = await cere();
    assert.equal(cazuta.fel === "necunoscut" ? cazuta.cod : "", "SERVER_FAILED");
    coada.push(html("gata", 200));
    const text = await cere();
    assert.equal(text.fel === "necunoscut" ? text.cod : "", "FORMA");
    coada.push(json({ response: { gatewayCode: "APPROVED" } }));
    assert.deepEqual(await cere(), {
      fel: "necunoscut", status: 200, cod: "FORMA",
      mesaj: "Răspunsul UniCredit eGenius la rambursare nu are forma așteptată (raspunsul nu poarta un rezultat): {\"response\":{\"gatewayCode\":\"APPROVED\"}}",
    });
    coada.push(json(rambursata(), 502));
    const rau = await cere();
    assert.equal(rau.fel === "necunoscut" ? rau.cod : "", "HTTP_502");
  });

  test("o singura cerere, orice ar raspunde banca", async () => {
    for (const r of [json(rambursata()), eroare("INVALID_REQUEST"), html("", 401), cade(), html("x", 500)]) {
      cereri = [];
      coada.push(r);
      await cere();
      assert.equal(cereri.length, 1);
    }
  });
});

describe("„Verifica legatura”", () => {
  test("banca primeste datele si spune ce feluri de tranzactie ingaduie contul", async () => {
    coada.push(json(optiuni()));
    assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "buna", operatii: ["PURCHASE", "AUTHORIZE"] });
    coada.push(json(optiuni({ supportedPaymentOperations: [{ supportedPaymentOperation: "AUTHORIZE" }] })));
    assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "buna", operatii: ["AUTHORIZE"] });
    /* Banca n-a spus felurile: datele sunt bune, felurile raman nestiute. */
    coada.push(json(optiuni({ supportedPaymentOperations: undefined })));
    assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "buna", operatii: null });
    coada.push(json(optiuni({ merchant: undefined })));
    assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "buna", operatii: ["PURCHASE", "AUTHORIZE"] });
  });

  test("HTTP 401: ID-ul si parola sunt refuzate, dintr-o singura cerere", async () => {
    for (const r of [html("", 401), eroare("INVALID_REQUEST", { explanation: "Invalid credentials." }, 401)]) {
      cereri = [];
      coada.push(r);
      assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), {
        fel: "credentiale", mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401). Verifică-le în Merchant Administration.",
      });
      assert.equal(cereri.length, 1);
    }
  });

  test("⚠ un raspuns despre alt comerciant nu dovedeste nimic", async () => {
    coada.push(json(optiuni({ merchant: "ALTCOMERCIANT" })));
    assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "necunoscut", mesaj: "UniCredit eGenius a răspuns despre alt comerciant decât cel întrebat." });
  });

  test("⚠ orice altceva e „nu stim”: corpul respins, poarta respinge, poarta cazuta, fara raspuns, alt rezultat, HTML", async () => {
    const cazuri: Array<[Raspunde, string]> = [
      [eroare("INVALID_REQUEST", { field: "apiOperation", validationType: "MISSING" }),
        "UniCredit eGenius a refuzat verificarea legăturii (HTTP 400, INVALID_REQUEST, câmpul „apiOperation” (MISSING))."],
      [eroare("REQUEST_REJECTED", {}, 403), "UniCredit eGenius a refuzat verificarea legăturii (HTTP 403, REQUEST_REJECTED)."],
      [eroare("SERVER_FAILED", {}, 500), "UniCredit eGenius nu a putut răspunde la verificarea legăturii (HTTP 500, SERVER_FAILED)."],
      [cade(), "UniCredit eGenius nu a răspuns la timp."],
      [json(optiuni({ result: "FAILURE" })), "Răspunsul UniCredit eGenius la verificarea legăturii nu are forma așteptată (rezultatul nu e SUCCESS (FAILURE))."],
      [html("<html><body>Service Unavailable</body></html>", 503), "UniCredit eGenius a răspuns neașteptat la verificarea legăturii: Service Unavailable"],
      [html("OK", 200), "Răspunsul UniCredit eGenius la verificarea legăturii nu are forma așteptată (raspunsul nu e un obiect)."],
      [json(optiuni(), 500), "UniCredit eGenius a răspuns neașteptat la verificarea legăturii: " + JSON.stringify(optiuni())],
    ];
    for (const [raspunde, mesaj] of cazuri) {
      coada.push(raspunde);
      assert.deepEqual(await verificaDateleDeAccesEgenius(CONT), { fel: "necunoscut", mesaj });
    }
  });

  test("⚠⚠ o verificare e O SINGURA cerere, orice ar raspunde banca: parola pleaca o data", async () => {
    for (const r of [json(optiuni()), html("", 401), eroare("INVALID_REQUEST"), cade(), html("x", 500), json({})]) {
      cereri = [];
      coada.push(r);
      await verificaDateleDeAccesEgenius(CONT);
      assert.equal(cereri.length, 1);
    }
  });

  test("⚠ niciun rezultat nu poarta parola ori jetonul", async () => {
    for (const r of [json(optiuni()), html("", 401), eroare("INVALID_REQUEST", { explanation: "x" }), cade(), html("x", 500)]) {
      coada.push(r);
      const text = JSON.stringify(await verificaDateleDeAccesEgenius(CONT));
      assert.ok(!text.includes(PAROLA) && !text.includes(JETON));
    }
  });
});

describe("⚠ o pagina de eroare a unei porti din fata bancii, cu entitati HTML", () => {
  /*
   * Forma MASURATA la ING WebPay pe 07.12.2026 (poarta Akamai, HTTP 503): UniCredit poate avea alta poarta, dar
   * mesajul catre comerciant trebuie sa se citeasca oricum. Aceeasi pagina e in `plati/text-din-raspuns.test.ts`.
   */
  const AKAMAI = "<HTML><HEAD><TITLE>Error</TITLE></HEAD><BODY>\nAn error occurred while processing your request.<p>\n"
    + "Reference&#32;&#35;30&#46;dda0d517&#46;1796656986&#46;e925da3\n"
    + "<P>https&#58;&#47;&#47;errors&#46;edgesuite&#46;net&#47;30&#46;dda0d517&#46;1796656986&#46;e925da3</P>\n"
    + "</BODY></HTML>\n";
  const REFERINTA = "Reference #30.dda0d517.1796656986.e925da3 https://errors.edgesuite.net/30.dda0d517.1796656986.e925da3";

  test("pornirea, intrebarea si rambursarea: „nu stim”, iar referinta portii se citeste in mesaj", async () => {
    const curat = (mesaj: string) => {
      assert.ok(mesaj.includes(REFERINTA), mesaj);
      assert.ok(!/&#|[<>]/.test(mesaj), `entitati ori HTML in mesaj: ${mesaj}`);
    };

    coada.push(html(AKAMAI, 503));
    const p = await initiazaPlataEgenius(CONT, corpPornire());
    assert.equal(p.fel, "necunoscut");
    if (p.fel === "necunoscut") {
      assert.equal(p.cod, "HTTP_503");
      curat(p.mesaj);
    }

    coada.push(html(AKAMAI, 503));
    const s = await intreabaComandaEgenius(CONT, ID);
    assert.equal(s.fel, "necunoscut");
    if (s.fel === "necunoscut") curat(s.mesaj);

    coada.push(html(AKAMAI, 503));
    const r = await ramburseazaLaEgenius(CONT, ID, "edn-r-1", corpulRambursariiEgenius(1000));
    assert.equal(r.fel, "necunoscut");
    if (r.fel === "necunoscut") curat(r.mesaj);
    assert.equal(cereri.length, 3);
  });
});
