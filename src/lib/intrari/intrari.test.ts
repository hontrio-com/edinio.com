import assert from "node:assert/strict";
import { test, describe, before, after, beforeEach } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MemorieScurta, golesteMemoriileScurte } from "./memorie-scurta";
import { cuLoc, golesteLocurile, locuriOcupate, ocupaLoc } from "./locuri";

/**
 * UNELTELE RUTELOR CHEMATE DE ALTII, PE PIESE (09.12.2026).
 *
 * Memoria scurta, locurile pe instanta, clientul bazei fara reincercari si cautarea dupa secret. Rutele care
 * le folosesc au probele lor (`src/lib/google-merchant/cron-si-webhook-ruta.test.ts`); aici se vede ca
 * fiecare piesa face ce spune, inclusiv in cazurile urate: eroare, val la rece, baza agatata.
 */

const pauza = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("memoria scurta", () => {
  test("⚠ cererile simultane pentru aceeasi cheie asteapta O SINGURA cautare", async () => {
    const m = new MemorieScurta<number>({ ttlMs: 60_000 });
    let cautari = 0;
    const aduce = async () => { cautari++; await pauza(20); return 7; };

    const raspunsuri = await Promise.all(Array.from({ length: 50 }, () => m.ia("cont", aduce)));

    assert.equal(cautari, 1, "un val la rece a pornit cate o cautare pentru fiecare cerere");
    assert.ok(raspunsuri.every((v) => v === 7));
    assert.equal(await m.ia("cont", aduce), 7);
    assert.equal(cautari, 1);
  });

  test("⚠ o eroare nu se tine minte: urmatoarea cerere intreaba din nou", async () => {
    const m = new MemorieScurta<number>({ ttlMs: 60_000 });
    let cautari = 0;

    await assert.rejects(m.ia("cont", async () => { cautari++; throw new Error("baza cazuta"); }));
    assert.equal(await m.ia("cont", async () => { cautari++; return 1; }), 1);

    assert.equal(cautari, 2);
  });

  test("raspunsul plin traieste `ttlMs`, cel gol doar `ttlGolMs`", async () => {
    const m = new MemorieScurta<string[]>({ ttlMs: 5_000, ttlGolMs: 20 });
    let cautari = 0;
    const gol = async () => { cautari++; return []; };
    const plin = async () => { cautari++; return ["m1"]; };
    await m.ia("gol", gol);
    await m.ia("plin", plin);

    await pauza(40);
    await m.ia("gol", gol);
    await m.ia("plin", plin);

    assert.equal(cautari, 3, "golul a trait cat plinul, sau plinul a expirat prea devreme");
  });

  test("peste plafonul de chei pleaca intai cele mai vechi; `are`, `uita` si golirea pentru probe", async () => {
    const m = new MemorieScurta<number>({ ttlMs: 60_000, maxIntrari: 3 });
    for (const k of ["a", "b", "c", "d"]) m.pune(k, 1);

    assert.equal(m.are("a"), false, "plafonul de chei n-a scos cheia cea mai veche");
    assert.ok(m.are("b") && m.are("c") && m.are("d"));
    m.uita("b");
    assert.equal(m.are("b"), false);
    golesteMemoriileScurte();
    assert.equal(m.are("c"), false);
  });
});

describe("locurile pe instanta", () => {
  beforeEach(() => golesteLocurile());

  test("⚠ peste plafon, refuz pe loc; eliberarea e idempotenta", () => {
    const a = ocupaLoc("proba", 2);
    const b = ocupaLoc("proba", 2);
    assert.ok(a && b);
    assert.equal(ocupaLoc("proba", 2), null, "al treilea a intrat peste plafon");
    assert.ok(ocupaLoc("alt-fel", 2), "felurile nu au locuri separate");

    a();
    a();
    assert.equal(locuriOcupate("proba"), 1, "o eliberare dubla a eliberat un loc strain");
    assert.ok(ocupaLoc("proba", 2));
  });

  test("⚠ `cuLoc`: 503 cu Retry-After cand e plin, fara sa porneasca lucrul; locul se elibereaza si cand lucrul arunca", async () => {
    const ocupat = ocupaLoc("proba", 1)!;
    let pornit = false;

    const r = await cuLoc("proba", 1, async () => { pornit = true; return new Response("ok"); });

    assert.equal(r.status, 503);
    assert.equal(r.headers.get("retry-after"), "30");
    assert.equal(pornit, false);
    ocupat();

    await assert.rejects(cuLoc("proba", 1, async () => { throw new Error("cadere"); }));
    assert.equal(locuriOcupate("proba"), 0, "locul a ramas ocupat dupa o eroare");
    assert.equal((await cuLoc("proba", 1, async () => new Response("ok"))).status, 200);
  });

  test("⚠ cu `{ plin }`, refuzul e raspunsul rutei (200 la cele care raspund mereu 200), tot fara lucru", async () => {
    const ocupat = ocupaLoc("proba", 1)!;
    let pornit = false;

    const r = await cuLoc("proba", 1, async () => { pornit = true; return new Response("lucrat"); },
      { plin: () => new Response("primit", { status: 200 }) });

    assert.equal(r.status, 200);
    assert.equal(await r.text(), "primit");
    assert.equal(pornit, false);
    ocupat();
  });
});

/* ── o baza PostgREST de proba, pentru client si pentru cautarea dupa secret ── */

let laBaza: string[] = [];
/** Cum raspunde baza: cod + corp, sau „agatat” (nu raspunde deloc). */
let raspunde: (cale: string, cautare: URLSearchParams) => { cod: number; corp: unknown } | "agatat" = () => ({ cod: 200, corp: [] });

const baza = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://baza");
  laBaza.push(`${req.method} ${url.pathname.replace("/rest/v1/", "")}`);
  const r = raspunde(url.pathname.replace("/rest/v1/", ""), url.searchParams);
  if (r === "agatat") return;
  res.writeHead(r.cod, { "content-type": "application/json" });
  res.end(JSON.stringify(r.corp));
});

let clientPentruIntrari: (typeof import("@/lib/supabase/admin"))["clientPentruIntrari"];
let createAdminClient: (typeof import("@/lib/supabase/admin"))["createAdminClient"];
let magazinulSecretului: (typeof import("./magazinul-secretului"))["magazinulSecretului"];
let CautareIndisponibila: (typeof import("./magazinul-secretului"))["CautareIndisponibila"];

before(async () => {
  await new Promise<void>((r) => baza.listen(0, "127.0.0.1", () => r()));
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(baza.address() as AddressInfo).port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-de-serviciu-de-proba";
  ({ clientPentruIntrari, createAdminClient } = await import("@/lib/supabase/admin"));
  ({ magazinulSecretului, CautareIndisponibila } = await import("./magazinul-secretului"));
});

after(async () => {
  baza.closeAllConnections();
  await new Promise<void>((r) => baza.close(() => r()));
});

beforeEach(() => {
  laBaza = [];
  raspunde = () => ({ cod: 200, corp: [] });
  golesteMemoriileScurte();
});

describe("clientul bazei pentru rutele chemate de altii", () => {
  test("⚠ fara reincercari: un 503 al bazei e o singura cerere, nu patru cu 7 secunde de pauze (08.12.2026)", async () => {
    raspunde = () => ({ cod: 503, corp: { message: "fara conexiuni" } });
    const inceput = Date.now();

    const { error } = await clientPentruIntrari().from("gmc_products").select("id").limit(1);

    assert.ok(error, "un 503 al bazei a iesit fara eroare");
    assert.deepEqual(laBaza, ["GET gmc_products"], "biblioteca a reluat singura cererea intr-o baza care nu raspunde");
    assert.ok(Date.now() - inceput < 900, "raspunsul a asteptat pauzele de reincercare");
  });

  test("⚠ termenul taie o cerere agatata si n-o mai reia", async () => {
    raspunde = () => "agatat";
    const inceput = Date.now();

    const { error } = await clientPentruIntrari(150).from("gmc_products").select("id").limit(1);

    assert.match(String(error?.message), /abort/i);
    assert.ok(Date.now() - inceput < 2_000, `a asteptat ${Date.now() - inceput} ms`);
    assert.equal(laBaza.length, 1);
  });

  test("clientul obisnuit nu primeste termen (cronurile si paginile raman cum erau)", async () => {
    raspunde = () => ({ cod: 200, corp: [{ id: "1" }] });
    const { data, error } = await createAdminClient().from("gmc_products").select("id");
    assert.equal(error, null);
    assert.deepEqual(data, [{ id: "1" }]);
  });
});

describe("magazinul dupa secretul din adresa webhook-ului", () => {
  const SECRET = "3f2a7c1e-9b4d-4e8a-a1c2-5d6e7f8a9b0c";
  const cuSecret = (coloana: string) => (cale: string, p: URLSearchParams) => {
    if (cale !== "store_settings") return { cod: 404, corp: {} };
    const gasit = p.get(`${coloana}->>webhook_secret`) === `eq.${SECRET}`;
    return { cod: 200, corp: gasit ? [{ business_id: "magazin-1" }] : [] };
  };

  test("⚠ secretul gasit se tine minte: un val de cereri ajunge la baza o singura data", async () => {
    raspunde = cuSecret("brevo_config");
    const admin = clientPentruIntrari();

    const gasite = await Promise.all(Array.from({ length: 20 }, () => magazinulSecretului(admin, "brevo_config", SECRET)));

    assert.ok(gasite.every((b) => b === "magazin-1"));
    assert.equal(laBaza.length, 1, "fiecare cerere a decriptat din nou configurarea tuturor magazinelor");
    assert.equal(await magazinulSecretului(admin, "mailchimp_config", SECRET), null, "coloanele nu au chei separate");
    assert.equal(laBaza.length, 2);
  });

  test("⚠ o baza cazuta arunca `CautareIndisponibila` (ruta raspunde cum raspundea la o cadere) si nu se tine minte", async () => {
    raspunde = () => ({ cod: 500, corp: { message: "cazuta" } });
    const admin = clientPentruIntrari();

    await assert.rejects(magazinulSecretului(admin, "notice_config", SECRET), CautareIndisponibila);
    raspunde = cuSecret("notice_config");

    assert.equal(await magazinulSecretului(admin, "notice_config", SECRET), "magazin-1");
  });

  test("un secret gol sau urias nu ajunge in baza; unul scurt, da (secretele vechi n-au toate forma de azi)", async () => {
    raspunde = cuSecret("brevo_config");
    const admin = clientPentruIntrari();
    for (const s of ["", "   ", "x".repeat(300)]) assert.equal(await magazinulSecretului(admin, "brevo_config", s), null);
    assert.equal(laBaza.length, 0);

    assert.equal(await magazinulSecretului(admin, "brevo_config", "scurt"), null);
    assert.equal(laBaza.length, 1);
  });

  test("⚠ secrete intamplatoare la gramada: peste 60 de cautari pe minut, refuz fara baza", async () => {
    raspunde = cuSecret("innoship_config");
    const admin = clientPentruIntrari();
    for (let i = 0; i < 60; i++) {
      assert.equal(await magazinulSecretului(admin, "innoship_config", `necunoscut-${i}-${"y".repeat(20)}`), null);
    }

    await assert.rejects(magazinulSecretului(admin, "innoship_config", `necunoscut-61-${"y".repeat(20)}`), CautareIndisponibila);

    assert.equal(laBaza.length, 60);
  });
});
