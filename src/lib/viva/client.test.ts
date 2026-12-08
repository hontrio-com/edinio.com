import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  anuleazaComandaViva, cheiaNotificarilorViva, citesteComandaLaViva, creeazaComandaViva, creeazaSursaViva, obtineTokenViva,
  ramburseazaTranzactiaViva, uitaTokenurileViva, verificaDateleDeAccesViva, type CredentialeViva,
} from "./client";

/*
 * Clientul HTTP Viva, cu `fetch` inlocuit si cu raspunsurile MASURATE pe contul demo (05.12.2026). Se masoara ce
 * pleaca (gazda, metoda, autentificarea, corpul) si cum se citeste ce vine (mai ales refuzurile cu HTTP 200).
 */

const C: CredentialeViva = { sandbox: true, merchant_id: "18a8c8bd-2c25-41b2-bb67-34f59b21b6f8", api_key: "(^&%a5", client_id: "abc.apps.vivapayments.com", client_secret: "secretsecret" };
type Apel = { url: URL; metoda: string; antete: Record<string, string>; corp: string };
let apeluri: Apel[];
let raspunde: (a: Apel) => Response | Promise<Response>;
const fetchOriginal = globalThis.fetch;
const r = (corp: string | null, status = 200) => new Response(corp, { status, headers: { "content-type": "application/json" } });
const j = (corp: unknown, status = 200) => r(JSON.stringify(corp), status);
const token = (t = "tok") => j({ access_token: t, expires_in: 3600, token_type: "Bearer", scope: "urn:viva:payments:core:api:redirectcheckout" });
const basic = (a: string, b: string) => `Basic ${Buffer.from(`${a}:${b}`).toString("base64")}`;

beforeEach(() => {
  apeluri = [];
  raspunde = () => { throw new Error("apel neasteptat"); };
  uitaTokenurileViva();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const a: Apel = { url: new URL(String(url)), metoda: init?.method ?? "GET", antete: (init?.headers ?? {}) as Record<string, string>, corp: init?.body ? String(init.body) : "" };
    apeluri.push(a);
    return raspunde(a);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = fetchOriginal; });

describe("tokenul", () => {
  test("se cere pe gazda conturilor demo, cu Client ID + Client Secret, si se tine minte", async () => {
    raspunde = () => token();
    assert.deepEqual(await obtineTokenViva(C), { ok: true, token: "tok" });
    assert.deepEqual(await obtineTokenViva(C), { ok: true, token: "tok" });
    assert.equal(apeluri.length, 1);
    assert.equal(apeluri[0].url.href, "https://demo-accounts.vivapayments.com/connect/token");
    assert.equal(apeluri[0].antete.Authorization, basic(C.client_id, C.client_secret));
    assert.equal(apeluri[0].corp, "grant_type=client_credentials");
  });
  test("⚠ un secret gresit nu primeste tokenul altuia (secretul e in cheia memoriei)", async () => {
    raspunde = () => token();
    await obtineTokenViva(C);
    raspunde = () => j({ error: "invalid_client" }, 400);
    const t = await obtineTokenViva({ ...C, client_secret: "altul" });
    assert.ok(!t.ok && t.fel === "refuz" && /Client ID și Client Secret/.test(t.mesaj));
    assert.equal(apeluri.length, 2);
  });
  test("mediul real merge pe gazdele reale", async () => {
    raspunde = () => token();
    await obtineTokenViva({ ...C, sandbox: false });
    assert.equal(apeluri[0].url.host, "accounts.vivapayments.com");
  });
  test("5xx si reteaua picata = nu stim (nu refuz)", async () => {
    raspunde = () => r("<html>bad gateway</html>", 502);
    const t1 = await obtineTokenViva(C);
    assert.ok(!t1.ok && t1.fel === "necunoscut");
    raspunde = () => { throw new TypeError("fetch failed"); };
    const t2 = await obtineTokenViva(C);
    assert.ok(!t2.ok && t2.fel === "necunoscut" && t2.cod === "RETEA");
  });
  test("⚠ pagina HTML a unei porti din fata Viva, cu entitati: „nu stim”, iar textul din mesaj se citeste (fara entitati, fara HTML)", async () => {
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
    raspunde = () => r(POARTA, 503);
    const t = await obtineTokenViva(C);
    assert.ok(!t.ok && t.fel === "necunoscut");
    curat(!t.ok ? t.mesaj : "");
  });
  test("un 401 pe un apel cere un token NOU si repeta o singura data", async () => {
    let n = 0;
    raspunde = (a) => {
      if (a.url.pathname === "/connect/token") return token(`tok${++n}`);
      return a.antete.Authorization === "Bearer tok1" ? r("", 401) : r(`{"orderCode":6907067782745478,"stateId":0,"transactions":[]}`);
    };
    const c = await citesteComandaLaViva(C, "6907067782745478");
    assert.equal(c.fel, "gasita");
    assert.equal(apeluri.filter((a) => a.url.pathname === "/connect/token").length, 2);
  });
});

describe("comanda de plata", () => {
  test("✅ se creeaza pe API-ul nou, cu tokenul; codul de 16 cifre ramane exact", async () => {
    raspunde = (a) => (a.url.pathname === "/connect/token" ? token() : r('{"orderCode":9907067782745479}'));
    const c = await creeazaComandaViva(C, { amount: 7695 });
    assert.deepEqual(c, { fel: "creata", orderCode: "9907067782745479" });
    const p = apeluri[1];
    assert.equal(p.url.href, "https://demo-api.vivapayments.com/checkout/v2/orders");
    assert.equal(p.metoda, "POST");
    assert.equal(p.antete.Authorization, "Bearer tok");
    assert.deepEqual(JSON.parse(p.corp), { amount: 7695 });
  });
  test("refuzurile se citesc: 400 = datele cererii, 403 = credentialele; 500 si 200 fara cod = nu stim", async () => {
    const cu = async (rasp: Response) => {
      uitaTokenurileViva();
      raspunde = (a) => (a.url.pathname === "/connect/token" ? token() : rasp.clone());
      return creeazaComandaViva(C, { amount: 7695 });
    };
    const c400 = await cu(j({ message: "Invalid amount", code: "InvalidAmount" }, 400));
    assert.ok(c400.fel === "refuz" && c400.motiv === "date");
    const c403 = await cu(j({}, 403));
    assert.ok(c403.fel === "refuz" && c403.motiv === "credentiale");
    assert.equal((await cu(r("", 500))).fel, "necunoscut");
    const fara = await cu(j({}));
    assert.ok(fara.fel === "necunoscut" && fara.cod === "FORMA");
  });
  test("citirea: 404 = negasita; raspuns despre ALTA comanda = nu stim (nu se aplica)", async () => {
    raspunde = (a) => (a.url.pathname === "/connect/token" ? token() : r("", 404));
    assert.deepEqual(await citesteComandaLaViva(C, "6907067782745478"), { fel: "negasita", status: 404 });
    raspunde = (a) => (a.url.pathname === "/connect/token" ? token() : r('{"orderCode":1111222233334444,"stateId":3,"transactions":[]}'));
    const c = await citesteComandaLaViva(C, "6907067782745478");
    assert.ok(c.fel === "necunoscut" && c.cod === "ALTA_COMANDA");
  });
  test("anularea comenzii deschise: Basic pe API-ul clasic; `Success: false` cu 200 = refuz", async () => {
    raspunde = () => j({ Success: true, ErrorCode: 0 });
    assert.deepEqual(await anuleazaComandaViva(C, "6907067782745478"), { ok: true });
    assert.equal(apeluri[0].url.href, "https://demo.vivapayments.com/api/orders/6907067782745478");
    assert.equal(apeluri[0].metoda, "DELETE");
    assert.equal(apeluri[0].antete.Authorization, basic(C.merchant_id, C.api_key));
    raspunde = () => j({ Success: false, ErrorCode: 404, ErrorText: "Order not found" });
    const a = await anuleazaComandaViva(C, "6907067782745478");
    assert.ok(!a.ok && a.fel === "refuz");
  });
});

describe("⚠⚠ rambursarea: Viva raspunde 200 si la refuz", () => {
  test("✅ anularea reusita (forma masurata): tranzactia noua, suma, tipul", async () => {
    raspunde = () => j({ Success: true, StatusId: "F", ErrorCode: 0, TransactionId: "355BF4F1-1E32-48D7-BC92-3DECE036AFEC", Amount: 76.95, TransactionTypeId: 7 });
    const x = await ramburseazaTranzactiaViva(C, "055cfa1c-a628-4c0f-82b6-c9e850b442e6", { sumaBani: 7695, codSursa: "5277", cheieIdempotenta: "edn-abc-1", merchantTrns: "Rambursare comanda #1368" });
    assert.deepEqual(x, { ok: true, transactionId: "355bf4f1-1e32-48d7-bc92-3dece036afec", sumaBani: 7695, tip: 7 });
    const u = apeluri[0].url;
    assert.equal(apeluri[0].metoda, "DELETE");
    assert.equal(u.pathname, "/api/transactions/055cfa1c-a628-4c0f-82b6-c9e850b442e6");
    assert.equal(u.searchParams.get("amount"), "7695");
    assert.equal(u.searchParams.get("currencyCode"), "946");
    assert.equal(u.searchParams.get("sourceCode"), "5277");
    assert.equal(u.searchParams.get("idempotencyKey"), "edn-abc-1");
  });
  test("⚠⚠ sold insuficient (452, HTTP 200, `Success: false`) e REFUZ dovedit, nu reusita", async () => {
    raspunde = () => j({ Success: false, StatusId: "E", ErrorCode: 452, ErrorText: "PaymentsInsufficientFundsForReversal", EventId: 2050, TransactionId: null });
    const x = await ramburseazaTranzactiaViva(C, "t", { sumaBani: 2000, codSursa: "5277", cheieIdempotenta: "k" });
    assert.ok(!x.ok && x.fel === "refuz" && x.cod === "452", JSON.stringify(x));
  });
  test("⚠ `Success: true` fara tranzactia `F` = nu stim (nu se declara intors ce nu vedem)", async () => {
    raspunde = () => j({ Success: true, StatusId: "A", ErrorCode: 0, TransactionId: "x" });
    const x = await ramburseazaTranzactiaViva(C, "t", { sumaBani: 2000, codSursa: "5277", cheieIdempotenta: "k" });
    assert.ok(!x.ok && x.fel === "necunoscut");
  });
  test("5xx si reteaua = nu stim; suma proasta nu pleaca deloc", async () => {
    raspunde = () => r("", 503);
    const x = await ramburseazaTranzactiaViva(C, "t", { sumaBani: 2000, codSursa: "5277", cheieIdempotenta: "k" });
    assert.ok(!x.ok && x.fel === "necunoscut");
    raspunde = () => { throw new TypeError("fetch failed"); };
    const y = await ramburseazaTranzactiaViva(C, "t", { sumaBani: 2000, codSursa: "5277", cheieIdempotenta: "k" });
    assert.ok(!y.ok && y.fel === "necunoscut");
    const n = apeluri.length;
    for (const sumaBani of [0, -5, 12.5, Number.NaN]) {
      const z = await ramburseazaTranzactiaViva(C, "t", { sumaBani, codSursa: "5277", cheieIdempotenta: "k" });
      assert.ok(!z.ok && z.fel === "refuz");
    }
    assert.equal(apeluri.length, n, "o suma proasta a plecat la Viva");
  });
});

describe("sursa de plata si cheia notificarilor", () => {
  const s = { cod: "5277", nume: "Edinio 5277", domeniu: "127.0.0.1:3010", securizat: false, caleSucces: "api/viva/intoarcere/succes", caleEsec: "api/viva/intoarcere/esec" };
  test("✅ sursa se creeaza cu adresele noastre de intoarcere (200 cu corp gol, masurat)", async () => {
    raspunde = () => r(null, 200);
    assert.deepEqual(await creeazaSursaViva(C, s), { fel: "creata" });
    assert.equal(apeluri[0].url.href, "https://demo.vivapayments.com/api/sources");
    assert.deepEqual(JSON.parse(apeluri[0].corp), { domain: "127.0.0.1:3010", isSecure: false, name: "Edinio 5277", pathSuccess: "api/viva/intoarcere/succes", pathFail: "api/viva/intoarcere/esec", sourceCode: "5277" });
  });
  test("codul ocupat (409) = alt cod; 400 = domeniul; 401 = cheile; 5xx = nu stim", async () => {
    raspunde = () => r("", 409);
    assert.deepEqual(await creeazaSursaViva(C, s), { fel: "exista" });
    raspunde = () => j({ message: "Invalid domain" }, 400);
    const d = await creeazaSursaViva(C, s);
    assert.ok(d.fel === "refuz" && d.motiv === "domeniu");
    raspunde = () => r("", 401);
    const k = await creeazaSursaViva(C, s);
    assert.ok(k.fel === "refuz" && k.motiv === "credentiale");
    raspunde = () => r("", 500);
    assert.equal((await creeazaSursaViva(C, s)).fel, "necunoscut");
  });
  test("cheia notificarilor: `{Key}` cu Basic; 401 = cheile", async () => {
    raspunde = () => j({ Key: "B3248B5F0B0D4A8BB5A8A4E1A5E6C4D2A1B2C3D4" });
    assert.deepEqual(await cheiaNotificarilorViva(C), { ok: true, cheie: "B3248B5F0B0D4A8BB5A8A4E1A5E6C4D2A1B2C3D4" });
    assert.equal(apeluri[0].url.href, "https://demo.vivapayments.com/api/messages/config/token");
    raspunde = () => r("", 401);
    const k = await cheiaNotificarilorViva(C);
    assert.ok(!k.ok && k.fel === "refuz");
  });
});

describe("verificarea datelor de acces (ambele perechi de chei)", () => {
  test("✅ buna: token NOU (chiar daca era unul tinut minte) si cheia notificarilor", async () => {
    raspunde = (a) => (a.url.pathname === "/connect/token" ? token() : j({ Key: "K" }));
    await obtineTokenViva(C);
    assert.deepEqual(await verificaDateleDeAccesViva(C), { fel: "buna", cheieNotificari: "K" });
    assert.equal(apeluri.filter((a) => a.url.pathname === "/connect/token").length, 2, "verificarea a folosit tokenul tinut minte");
  });
  test("spune CARE pereche e gresita", async () => {
    raspunde = () => j({ error: "invalid_client" }, 400);
    const a = await verificaDateleDeAccesViva(C);
    assert.ok(a.fel === "credentiale" && a.care === "smart_checkout");
    raspunde = (x) => (x.url.pathname === "/connect/token" ? token() : r("", 401));
    const b = await verificaDateleDeAccesViva(C);
    assert.ok(b.fel === "credentiale" && b.care === "api_key");
    raspunde = (x) => (x.url.pathname === "/connect/token" ? token() : r("", 502));
    assert.equal((await verificaDateleDeAccesViva(C)).fel, "necunoscut");
  });
});
