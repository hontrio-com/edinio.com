import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  anuleazaComandaPayu, captureazaComandaPayu, citesteComandaLaPayu, citesteRambursarilePayu, creeazaComandaPayu,
  creeazaRambursarePayu, obtineTokenPayu, uitaTokenurilePayu, verificaDateleDeAccesPayu,
} from "./client";

/*
 * Clientul HTTP PayU, cu `fetch` inlocuit. Raspunsurile sunt cele MASURATE pe mediul lor de test pe 05.12.2026
 * (vezi antetul din `client.ts`): tokenul, crearea cu 302 si JSON in corp, refuzul de moneda, citirea.
 */

type Apel = { url: string; init: RequestInit };
let apeluri: Apel[] = [];
let raspunsuri: Array<(a: Apel) => Response | Promise<Response>> = [];
const fetchOriginal = globalThis.fetch;

const CFG = { sandbox: true, pos_id: "300746", client_id: "", client_secret: "2ee86a66e5d97e3fadc400c9f19b065d" };
const json = (corp: unknown, status = 200, antete: Record<string, string> = {}) =>
  new Response(JSON.stringify(corp), { status, headers: { "content-type": "application/json", ...antete } });
const TOKEN = () => json({ access_token: "tok-1", token_type: "bearer", expires_in: 43199, grant_type: "client_credentials" });

beforeEach(() => {
  apeluri = [];
  raspunsuri = [];
  uitaTokenurilePayu();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const a = { url: String(url), init: init ?? {} };
    apeluri.push(a);
    const r = raspunsuri.shift();
    if (!r) throw new Error(`apel neasteptat: ${a.url}`);
    return r(a);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  uitaTokenurilePayu();
});

describe("tokenul OAuth", () => {
  test("cererea are forma lor: formular, client_credentials, client_id = POS ID cand e gol, mediul de test", async () => {
    raspunsuri.push(TOKEN);
    const r = await obtineTokenPayu(CFG);
    assert.deepEqual(r, { ok: true, token: "tok-1" });
    assert.equal(apeluri[0].url, "https://secure.snd.payu.com/pl/standard/user/oauth/authorize");
    assert.equal(apeluri[0].init.method, "POST");
    assert.equal((apeluri[0].init.headers as Record<string, string>)["Content-Type"], "application/x-www-form-urlencoded");
    const corp = new URLSearchParams(String(apeluri[0].init.body));
    assert.equal(corp.get("grant_type"), "client_credentials");
    assert.equal(corp.get("client_id"), "300746");
    assert.equal(corp.get("client_secret"), CFG.client_secret);
  });

  test("tokenul se tine minte: al doilea apel nu-l mai cere", async () => {
    raspunsuri.push(TOKEN, () => json({ orders: [{ orderId: "X", status: "NEW" }] }), () => json({ orders: [{ orderId: "X", status: "NEW" }] }));
    await citesteComandaLaPayu(CFG, "X");
    await citesteComandaLaPayu(CFG, "X");
    assert.equal(apeluri.filter((a) => a.url.includes("oauth")).length, 1);
    assert.equal((apeluri[1].init.headers as Record<string, string>).Authorization, "Bearer tok-1");
  });

  test("⚠ alt secret = alt token (un secret schimbat nu foloseste tokenul vechi)", async () => {
    raspunsuri.push(TOKEN, TOKEN);
    await obtineTokenPayu(CFG);
    await obtineTokenPayu({ ...CFG, client_secret: "altsecretaltsecretaltsecret12345" });
    assert.equal(apeluri.length, 2);
  });

  test("date gresite (masurat: 401 invalid_client) = refuz dovedit, cu mesaj pentru om", async () => {
    raspunsuri.push(() => json({ error: "invalid_client", error_description: "Bad client credentials" }, 401));
    const r = await obtineTokenPayu(CFG);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.fel, "refuz");
    /* Mesajul ajunge in PANOU („Verifica legatura”, salvarea), deci are diacritice. */
    assert.match(r.mesaj, /nu recunoaște POS ID-ul/);
  });

  test("„Verifica legatura” cere mereu un token nou, nu din memorie", async () => {
    raspunsuri.push(TOKEN, TOKEN);
    await obtineTokenPayu(CFG);
    const r = await verificaDateleDeAccesPayu(CFG);
    assert.equal(r.ok, true);
    assert.equal(apeluri.length, 2);
  });

  test("⚠ reteaua cazuta sau 5xx = necunoscut, nu refuz", async () => {
    raspunsuri.push(() => { throw new TypeError("fetch failed"); });
    const r1 = await obtineTokenPayu(CFG);
    assert.equal(!r1.ok && r1.fel, "necunoscut");
    raspunsuri.push(() => new Response("Bad Gateway", { status: 502 }));
    const r2 = await obtineTokenPayu(CFG);
    assert.equal(!r2.ok && r2.fel, "necunoscut");
  });
});

describe("crearea comenzii", () => {
  const CORP = { merchantPosId: "300746", totalAmount: "1234", currencyCode: "RON" };

  test("⚠ 302 cu JSON in corp (masurat) = creata; cererea NU urmeaza redirectarea", async () => {
    raspunsuri.push(TOKEN, () => json(
      { status: { statusCode: "SUCCESS" }, redirectUri: "https://merch-prod.snd.payu.com/pay/?orderId=MTHM&token=x", orderId: "MTHM5GSTV3261204GUEST000P01", extOrderId: "e" },
      302, { location: "https://merch-prod.snd.payu.com/pay/?orderId=MTHM&token=x" },
    ));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.deepEqual(r, { fel: "creata", orderId: "MTHM5GSTV3261204GUEST000P01", redirectUri: "https://merch-prod.snd.payu.com/pay/?orderId=MTHM&token=x" });
    assert.equal(apeluri[1].url, "https://secure.snd.payu.com/api/v2_1/orders");
    assert.equal(apeluri[1].init.redirect, "manual");
    assert.deepEqual(JSON.parse(String(apeluri[1].init.body)), CORP);
  });

  test("adresa paginii se ia si din `Location` cand lipseste din corp", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "SUCCESS" }, orderId: "O1" }, 302, { location: "https://merch-prod.snd.payu.com/pay/?x" }));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "creata");
  });

  test("⚠ comanda creata fara pagina de plata = `fara_pagina` (avem orderId-ul, dar clientul nu poate plati)", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "SUCCESS" }, orderId: "O1" }, 201));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "fara_pagina");
  });

  test("⚠ punct in alta moneda (masurat: ERROR_INCONSISTENT_CURRENCIES) = refuz, motiv `moneda`", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "ERROR_INCONSISTENT_CURRENCIES", statusDesc: "Order and pos currencies are inconsistent" } }, 400));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "refuz");
    assert.equal(r.fel === "refuz" && r.motiv, "moneda");
  });

  test("refuzurile au motivul lor: date, duplicat, antifrauda, POS diferit de token", async () => {
    const cazuri: [unknown, number, string][] = [
      [{ status: { statusCode: "ERROR_VALUE_MISSING" } }, 400, "date"],
      [{ status: { statusCode: "ERROR_ORDER_NOT_UNIQUE" } }, 400, "duplicat"],
      [{ status: { statusCode: "BUSINESS_ERROR", codeLiteral: "ERROR_VALUE_INVALID", statusDesc: "Order was rejected by antifraud system" } }, 400, "antifrauda"],
      [{ status: { statusCode: "ERROR_VALUE_INVALID", codeLiteral: "INVALID_AUTH_FOR_THIS_ORDER" } }, 403, "credentiale"],
    ];
    for (const [corp, status, motiv] of cazuri) {
      uitaTokenurilePayu();
      raspunsuri.push(TOKEN, () => json(corp, status));
      const r = await creeazaComandaPayu(CFG, CORP);
      assert.equal(r.fel === "refuz" && r.motiv, motiv, JSON.stringify(corp));
    }
  });

  test("⚠ o pagina HTML cu 200 (redirect urmat de altcineva) sau un 5xx = NU STIM, nu refuz", async () => {
    raspunsuri.push(TOKEN, () => new Response("<html>plata</html>", { status: 200, headers: { "content-type": "text/html" } }));
    assert.equal((await creeazaComandaPayu(CFG, CORP)).fel, "necunoscut");
    raspunsuri.push(() => json({ status: { statusCode: "SERVICE_NOT_AVAILABLE" } }, 503));
    assert.equal((await creeazaComandaPayu(CFG, CORP)).fel, "necunoscut");
    raspunsuri.push(() => { throw new Error("timeout"); });
    assert.equal((await creeazaComandaPayu(CFG, CORP)).fel, "necunoscut");
  });

  test("⚠ pagina HTML a unei porti din fata PayU, cu entitati: „nu stim”, iar textul din mesaj se citeste (fara entitati, fara HTML)", async () => {
    /*
     * O pagina de eroare a unei porti din fata procesatorului, de forma celei Akamai masurate la ING WebPay pe 07.12.2026
     * (`plati/text-din-raspuns.test.ts`): textul vine cu entitati HTML. Referinta e inventata.
     */
    const POARTA = `<HTML><HEAD><TITLE>Error</TITLE></HEAD><BODY>
An error occurred while processing your request.<p>
Reference&#32;&#35;18&#46;2c4b1d17&#46;1765200000&#46;4f3a2b1
</BODY></HTML>
`;
    const curat = (mesaj: string) => {
      assert.ok(mesaj.includes("Reference #18.2c4b1d17.1765200000.4f3a2b1"), mesaj);
      assert.ok(!/&#|[<>]/.test(mesaj), `entitati ori HTML in mesaj: ${mesaj}`);
    };
    raspunsuri.push(TOKEN, () => new Response(POARTA, { status: 503, headers: { "content-type": "text/html" } }));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "necunoscut");
    curat(r.fel === "necunoscut" ? r.mesaj : "");
  });

  test("⚠ 401 pe apel (token revocat inainte de vreme): token nou si O SINGURA reluare", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "UNAUTHORIZED" } }, 401), TOKEN,
      () => json({ status: { statusCode: "SUCCESS" }, redirectUri: "https://p/x", orderId: "O2" }, 302));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "creata");
    assert.equal(apeluri.length, 4);
  });

  test("⚠ 401 si dupa reluare = refuz (datele de acces), fara bucla", async () => {
    raspunsuri.push(TOKEN, () => json({}, 401), TOKEN, () => json({}, 401));
    const r = await creeazaComandaPayu(CFG, CORP);
    assert.equal(r.fel, "refuz");
    assert.equal(apeluri.length, 4);
  });
});

describe("citirea, captura, anularea", () => {
  test("citirea gaseste comanda ceruta in `orders`; 404 = negasita", async () => {
    raspunsuri.push(TOKEN, () => json({ orders: [{ orderId: "A", status: "COMPLETED", totalAmount: "1234", currencyCode: "RON", extOrderId: "e" }], status: { statusCode: "SUCCESS" } }));
    const r = await citesteComandaLaPayu(CFG, "A");
    assert.equal(r.fel === "gasita" && r.comanda.status, "COMPLETED");
    assert.equal(apeluri[1].init.method, "GET");
    assert.equal(apeluri[1].init.body, undefined, "PayU respinge GET cu corp (403)");
    raspunsuri.push(() => json({ status: { statusCode: "DATA_NOT_FOUND" } }, 404));
    assert.equal((await citesteComandaLaPayu(CFG, "B")).fel, "negasita");
  });

  test("⚠ captura INTREAGA pleaca fara corp (schema `Full` e `null`), la `/captures`", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "SUCCESS", statusDesc: "Status was updated" } }));
    const r = await captureazaComandaPayu(CFG, "WZHF5FFDRJ140731GUEST000P01");
    assert.deepEqual(r, { ok: true });
    assert.equal(apeluri[1].url, "https://secure.snd.payu.com/api/v2_1/orders/WZHF5FFDRJ140731GUEST000P01/captures");
    assert.equal(apeluri[1].init.method, "POST");
    assert.equal(apeluri[1].init.body, undefined);
  });

  test("anularea e DELETE pe comanda; un refuz se spune", async () => {
    raspunsuri.push(TOKEN, () => json({ orderId: "A", status: { statusCode: "SUCCESS" } }));
    assert.deepEqual(await anuleazaComandaPayu(CFG, "A"), { ok: true });
    assert.equal(apeluri[1].init.method, "DELETE");
    raspunsuri.push(() => json({ status: { statusCode: "ERROR_VALUE_INVALID", statusDesc: "Order already completed" } }, 400));
    const r = await anuleazaComandaPayu(CFG, "A");
    assert.equal(!r.ok && r.fel, "refuz");
  });
});

describe("rambursarile", () => {
  test("cererea: `refund` cu suma ca TEXT in bani, extRefundId si moneda; raspunsul PENDING se citeste", async () => {
    raspunsuri.push(TOKEN, () => json({
      orderId: "A",
      refund: { refundId: "5000009987", extRefundId: "edn-r-1a2b3c4d-1", amount: "2413", currencyCode: "RON", description: "x", status: "PENDING" },
      status: { statusCode: "SUCCESS", statusDesc: "Refund queued for processing" },
    }));
    const r = await creeazaRambursarePayu(CFG, "A", { sumaBani: 2413, extRefundId: "edn-r-1a2b3c4d-1", descriere: "Rambursare comanda 0123" });
    assert.equal(r.ok && r.rambursare.status, "PENDING");
    assert.deepEqual(JSON.parse(String(apeluri[1].init.body)), {
      refund: { description: "Rambursare comanda 0123", amount: "2413", extRefundId: "edn-r-1a2b3c4d-1", currencyCode: "RON" },
    });
  });

  test("un refuz documentat (de ex. NO_BALANCE, 9102) e refuz dovedit, cu codul lor", async () => {
    raspunsuri.push(TOKEN, () => json({ status: { statusCode: "OPENPAYU_BUSINESS_ERROR", code: "9102", codeLiteral: "NO_BALANCE", statusDesc: "Lack of funds in account." } }, 400));
    const r = await creeazaRambursarePayu(CFG, "A", { sumaBani: 1, extRefundId: "x", descriere: "x" });
    assert.equal(!r.ok && r.fel, "refuz");
    assert.equal(!r.ok && r.cod, "NO_BALANCE");
  });

  test("lista: ambele forme din documentatie; o forma necunoscuta e `necunoscut`, nu „nimic rambursat”", async () => {
    raspunsuri.push(TOKEN, () => json({ refunds: [{ refundId: "1", amount: "100", currencyCode: "RON", status: "FINALIZED" }] }));
    const r1 = await citesteRambursarilePayu(CFG, "A");
    assert.equal(r1.ok && r1.rambursari.length, 1);
    raspunsuri.push(() => json([{ refundId: "1", amount: "100", currencyCode: "RON", status: "FINALIZED" }]));
    const r2 = await citesteRambursarilePayu(CFG, "A");
    assert.equal(r2.ok && r2.rambursari.length, 1);
    raspunsuri.push(() => json({ status: { statusCode: "SUCCESS" } }));
    const r3 = await citesteRambursarilePayu(CFG, "A");
    assert.equal(!r3.ok && r3.fel, "necunoscut");
  });
});
