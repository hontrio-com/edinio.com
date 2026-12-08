/*
 * INTAI, inaintea oricarui modul din Next: `AsyncLocalStorage` pus pe `globalThis`, ca in serverul lui Next. Depozitele
 * cerute de `after()` il citesc O DATA, la incarcare; fara el ar fi niste inlocuitori care arunca la `run`.
 */
import "next/dist/server/node-environment-baseline";
import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { POST as porneste } from "./start/route";
import { GET as punte } from "./plata/[plata]/route";
import { GET as intoarceCuGet, POST as intoarceCuPost } from "./intoarcere/[plata]/route";
import { POST as notifica } from "./notificare/[plata]/route";
import { GET as cron } from "@/app/api/cron/egenius-reconciliere/route";
import { MESAJ_PLATA_NEVERIFICATA } from "@/lib/egenius/intoarcere";

/*
 * ═══ PORTILE RUTELOR UNICREDIT EGENIUS, RULATE ═══
 *
 * Rutele eGenius sunt subtiri: ce hotarasc sta in `lib/egenius/` si e rulat acolo, pe baza din memorie (pornirea,
 * starea, pagina-punte, intoarcerea, notificarea, cronul). Aici se ruleaza chiar manuitoarele rutelor, pana la poarta:
 * ce refuza ele INAINTE sa atinga baza ori banca.
 *
 * ⚠ CUM SE VEDE CA O CERERE A TRECUT DE POARTA, fara o baza mimata: `createAdminClient()` arunca daca lipseste
 * `SUPABASE_SERVICE_ROLE_KEY`. Cheia se sterge din mediu pentru proba. O cerere oprita la poarta raspunde fara sa
 * ajunga la clientul de sistem; una care trece cade ACOLO, cu mesajul lui (ca la ING WebPay).
 *
 * ⚠ FIECARE CERERE VINE DE PE O ADRESA NOUA: plafoanele de rafala tin minte adresele cat traieste procesul probei,
 * iar o cerere fara adresa ar cadea in acelasi cos („unknown”) cu toate celelalte.
 *
 * La sfarsit, „dincolo de poarta”: aceleasi manuitoare rulate cap-coada, cu baza inlocuita la nivel de `fetch`.
 */

const UUID_A = "00000000-0000-4000-8000-0000000e0001";
const UUID_B = "00000000-0000-4000-8000-0000000000b1";
const FARA_CHEIE = /Missing SUPABASE_SERVICE_ROLE_KEY/;
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;
const NU_SUNT_UUID = ["nu-e-uuid", "", "..", "00000000-0000-4000-8000-00000000000g", `${UUID_A}x`, `x${UUID_A}`];
const FARA_CACHE = "no-store, max-age=0";

const MEDIU = ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "CRON_SECRET", "NEXT_PUBLIC_APP_URL"] as const;
let pastrat: Record<string, string | undefined>;
let nrAdresa = 0;
/** O adresa de client nefolosita inca. */
const adresaNoua = () => `198.51.${Math.floor(++nrAdresa / 250)}.${nrAdresa % 250}`;
const cale = (id: string) => ({ params: Promise.resolve({ plata: id }) });

beforeEach(() => {
  pastrat = Object.fromEntries(MEDIU.map((k) => [k, process.env[k]]));
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.CRON_SECRET = "secret-de-proba";
  process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";
});
afterEach(() => {
  for (const k of MEDIU) {
    if (pastrat[k] === undefined) delete process.env[k];
    else process.env[k] = pastrat[k];
  }
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: POST /api/egenius/start", () => {
  const cerere = (corp: unknown, ip = adresaNoua()) => new NextRequest("https://www.edinio.com/api/egenius/start", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof corp === "string" ? corp : JSON.stringify(corp),
  });

  test("⚠ id-uri care nu sunt UUID (ori nu sunt siruri): 400, fara sa se ajunga la baza", async () => {
    const corpuri: unknown[] = [
      ...NU_SUNT_UUID.map((id) => ({ orderId: id, businessId: UUID_B })),
      ...NU_SUNT_UUID.map((id) => ({ orderId: UUID_A, businessId: id })),
      { orderId: UUID_A }, { businessId: UUID_B }, {}, { orderId: [UUID_A], businessId: UUID_B }, { orderId: 1, businessId: UUID_B },
      null, [UUID_A, UUID_B], "123",
    ];
    for (const corp of corpuri) {
      const r = await porneste(cerere(corp));
      assert.equal(r.status, 400, JSON.stringify(corp));
      assert.deepEqual(await r.json(), { error: "Missing orderId or businessId" });
    }
  });

  test("un corp care nu e JSON: 400, cu un mesaj pentru cumparator", async () => {
    const r = await porneste(cerere("{nu e json"));
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: "Cerere invalida." });
  });

  test("id-uri bune trec de porti si ajung la clientul de sistem", async () => {
    await assert.rejects(porneste(cerere({ orderId: UUID_A, businessId: UUID_B })), FARA_CHEIE);
  });

  test("⚠ rafala de pe aceeasi adresa: a unsprezecea cerere dintr-un minut primeste 429 si nu mai ajunge la baza", async () => {
    const ip = adresaNoua();
    for (let i = 0; i < 10; i++) assert.equal((await porneste(cerere("{", ip))).status, 400, `cererea ${i + 1}`);
    const r = await porneste(cerere({ orderId: UUID_A, businessId: UUID_B }, ip));
    assert.equal(r.status, 429);
    const corp = (await r.json()) as { error: string };
    assert.deepEqual(corp, { error: "Prea multe incercari de plata. Te rugam asteapta un minut si incearca din nou." });
    assert.ok(!DIACRITICE.test(corp.error));
    /* Alta adresa trece mai departe. */
    assert.equal((await porneste(cerere("{"))).status, 400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pagina-punte: GET /api/egenius/plata/<plata>", () => {
  const cerere = (id: string, coada = "", ip = adresaNoua()) => new NextRequest(
    `https://magazin.example/api/egenius/plata/${encodeURIComponent(id)}${coada}`, { headers: { "x-forwarded-for": ip } },
  );

  test("⚠ un id care nu e UUID: 303 spre casa, fara cache, fara sa se ajunga la baza", async () => {
    for (const id of NU_SUNT_UUID) {
      const r = await punte(cerere(id, `?resultIndicator=${UUID_A}`), cale(id));
      assert.equal(r.status, 303, id);
      assert.equal(r.headers.get("location"), "https://www.edinio.com/");
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    }
  });

  test("un id bun trece de poarta si ajunge la clientul de sistem", async () => {
    await assert.rejects(punte(cerere(UUID_A), cale(UUID_A)), FARA_CHEIE);
  });

  test("⚠ rafala de pe aceeasi adresa: a treizeci si una cerere dintr-un minut primeste 429, fara cache", async () => {
    const ip = adresaNoua();
    for (let i = 0; i < 30; i++) assert.equal((await punte(cerere("nu-e-uuid", "", ip), cale("nu-e-uuid"))).status, 303, `cererea ${i + 1}`);
    const r = await punte(cerere(UUID_A, "", ip), cale(UUID_A));
    assert.equal(r.status, 429);
    assert.equal(await r.text(), "Prea multe incercari. Asteapta un minut si incearca din nou.");
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
  });

  test("fara adresa aplicatiei in mediu, „acasa” e originea cererii", async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const r = await punte(cerere("nu-e-uuid"), cale("nu-e-uuid"));
    assert.equal(r.headers.get("location"), "https://magazin.example/");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("intoarcerea clientului: /api/egenius/intoarcere/<plata>", () => {
  const cerere = (id: string, metoda: "GET" | "POST", coada = "", ip = adresaNoua()) => new NextRequest(
    `https://magazin.example/api/egenius/intoarcere/${encodeURIComponent(id)}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip }, body: `resultIndicator=x&plata=${UUID_A}` }
      : { method: "GET", headers: { "x-forwarded-for": ip } },
  );
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;

  test("⚠ un id care nu e UUID: 303 spre casa, fara cache, pe GET si pe POST, fara sa se ajunga la baza", async () => {
    for (const id of NU_SUNT_UUID) {
      for (const [metoda, ruta] of cai) {
        /* Un id bun in adresa ori in corp nu tine loc de cel din cale. */
        const r = await ruta(cerere(id, metoda, `?plata=${UUID_A}&resultIndicator=x`), cale(id));
        assert.equal(r.status, 303, `${metoda} ${id}`);
        assert.equal(r.headers.get("location"), "https://www.edinio.com/");
        assert.equal(r.headers.get("cache-control"), FARA_CACHE);
      }
    }
  });

  test("un id bun trece de poarta si ajunge la clientul de sistem, pe GET si pe POST", async () => {
    for (const [metoda, ruta] of cai) await assert.rejects(ruta(cerere(UUID_A, metoda), cale(UUID_A)), FARA_CHEIE, metoda);
  });

  test("⚠ rafala de pe aceeasi adresa: a saizeci si una intoarcere dintr-un minut primeste 429 (fiecare poate intreba banca)", async () => {
    const ip = adresaNoua();
    for (let i = 0; i < 60; i++) {
      const [, ruta] = cai[i % 2];
      assert.equal((await ruta(cerere("nu-e-uuid", cai[i % 2][0], "", ip), cale("nu-e-uuid"))).status, 303, `cererea ${i + 1}`);
    }
    for (const [metoda, ruta] of cai) {
      const r = await ruta(cerere(UUID_A, metoda, "", ip), cale(UUID_A));
      assert.equal(r.status, 429, metoda);
      assert.equal(await r.text(), "Prea multe incercari. Asteapta un minut si incearca din nou.");
      assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    }
  });

  test("fara adresa aplicatiei in mediu, „acasa” e originea cererii", async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const r = await intoarceCuGet(cerere("nu-e-uuid", "GET"), cale("nu-e-uuid"));
    assert.equal(r.headers.get("location"), "https://magazin.example/");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("notificarea bancii: POST /api/egenius/notificare/<plata>", () => {
  const cerere = (id: string, ip = adresaNoua()) => new NextRequest(`https://www.edinio.com/api/egenius/notificare/${encodeURIComponent(id)}`, {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, "x-notification-secret": "orice" }, body: "{}",
  });

  test("⚠ un id care nu e UUID: 401, fara cache, fara sa se ajunga la baza", async () => {
    for (const id of NU_SUNT_UUID) {
      const r = await notifica(cerere(id), cale(id));
      assert.equal(r.status, 401, id);
      assert.equal(await r.text(), "neautorizat");
      assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    }
  });

  test("un id bun trece de poarta si ajunge la clientul de sistem", async () => {
    await assert.rejects(notifica(cerere(UUID_A), cale(UUID_A)), FARA_CHEIE);
  });

  test("⚠ rafala de pe aceeasi adresa: a doua suta patruzeci si una cerere dintr-un minut primeste 429", async () => {
    const ip = adresaNoua();
    for (let i = 0; i < 240; i++) assert.equal((await notifica(cerere("nu-e-uuid", ip), cale("nu-e-uuid"))).status, 401, `cererea ${i + 1}`);
    const r = await notifica(cerere(UUID_A, ip), cale(UUID_A));
    assert.equal(r.status, 429);
    assert.equal(await r.text(), "prea multe cereri");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("cronul: GET /api/cron/egenius-reconciliere", () => {
  const cerere = (antete: Record<string, string> = {}) => new NextRequest("https://www.edinio.com/api/cron/egenius-reconciliere", { headers: antete });

  test("⚠ fara secret, cu unul gresit ori numai cu antetul `x-vercel-cron`: 401, fara sa se ajunga la baza", async () => {
    const incercari: Array<Record<string, string>> = [
      {},
      { authorization: "Bearer gresit" },
      { authorization: "Bearer secret-de-proba-si-inca-ceva" },
      { authorization: "Bearer " },
      { "x-vercel-cron": "1" },
      { "x-cron-secret": "secret-de-proba" },
    ];
    for (const antete of incercari) {
      const r = await cron(cerere(antete));
      assert.equal(r.status, 401, JSON.stringify(antete));
      assert.deepEqual(await r.json(), { error: "Unauthorized" });
    }
  });

  test("⚠ fara `CRON_SECRET` in mediu nu intra nimeni (nici cu antetul gol, nici cu „undefined”)", async () => {
    delete process.env.CRON_SECRET;
    const eroare = console.error;
    console.error = () => {};
    try {
      for (const antete of [{}, { authorization: "Bearer undefined" }, { authorization: "" }] as Array<Record<string, string>>) {
        assert.equal((await cron(cerere(antete))).status, 401, JSON.stringify(antete));
      }
    } finally {
      console.error = eroare;
    }
  });

  test("cu secretul bun trece de poarta si ajunge la clientul de sistem", async () => {
    await assert.rejects(cron(cerere({ authorization: "Bearer secret-de-proba" })), FARA_CHEIE);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

/*
 * ═══ DINCOLO DE POARTA: RUTELE CAP-COADA, CU BAZA INLOCUITA LA NIVEL DE `fetch` ═══
 *
 * Mediul primeste o adresa de baza NASCOCITA (un domeniu `.invalid`) si o cheie nascocita, iar `fetch` e cel al
 * probei: raspunde in locul bazei cu randurile pregatite pe tabel (la o scriere cu `select`, aceleasi randuri cu
 * scrierea peste ele) si tine minte fiecare cerere. Se vede ce pleaca DE FAPT spre baza: forma adevarata a cererilor,
 * pe care baza din memorie a celorlalte probe doar o mimeaza. Orice cerere spre alta gazda (banca) e o greseala.
 *
 * ⚠ Caderea bazei e aici un raspuns 500: un 503 ori o cadere de retea ar fi reincercate de clientul bazei, cu pauze.
 *
 * ⚠ `after` (raspunsul notificarii, apoi intrebarea bancii) cere o cerere „de Next”. Proba ii da depozitele de cerere
 * ale lui Next cu un `afterContext` care numai strange sarcinile: se vede ca intrebarea e lasata PE DUPA raspuns.
 */

describe("dincolo de poarta: rutele cap-coada, cu baza inlocuita la nivel de `fetch`", () => {
  const GAZDA_BAZEI = "baza-de-proba.invalid";
  const COMANDA = "00000000-0000-4000-8000-0000000c0e02";
  const MID = "TESTEDINIO02";
  const SECRET = "Secret-nascocit-pentru-poarta_2y";
  const SESIUNE = "SESSION0002776555630000000042";
  const ZI = 86_400_000;
  const ORA = 3_600_000;
  const MIN = 60_000;

  type Cerere = { metoda: string; tabel: string; cauta: [string, string][]; corp: string };
  let cereri: Cerere[];
  /** Ce raspunde „baza” la o citire, pe tabel. Fara intrare: niciun rand. */
  let randuri: Record<string, Record<string, unknown>[]>;
  /** Tabelele ale caror citiri cad. */
  let cazute: Set<string>;
  let inAfaraBazei: string[];
  const fetchAdevarat = globalThis.fetch;

  beforeEach(() => {
    cereri = [];
    randuri = {};
    cazute = new Set();
    inAfaraBazei = [];
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${GAZDA_BAZEI}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-de-proba-nascocita";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const metoda = init?.method ?? "GET";
      const json = (corp: unknown, status: number) => new Response(JSON.stringify(corp), { status, headers: { "content-type": "application/json" } });
      if (u.host !== GAZDA_BAZEI || !u.pathname.startsWith("/rest/v1/")) {
        inAfaraBazei.push(`${metoda} ${u.origin}${u.pathname}`);
        return json({ message: "in afara bazei de proba" }, 500);
      }
      const tabel = u.pathname.slice("/rest/v1/".length);
      const corp = String(init?.body ?? "");
      cereri.push({ metoda, tabel, cauta: [...u.searchParams], corp });
      if (metoda === "GET") return cazute.has(tabel) ? json({ message: "baza a cazut", code: "XX000" }, 500) : json(randuri[tabel] ?? [], 200);
      if (metoda === "PATCH" && randuri[tabel]?.length) return json(randuri[tabel].map((r) => ({ ...r, ...(JSON.parse(corp) as object) })), 200);
      return new Response(null, { status: 201 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = fetchAdevarat;
    assert.deepEqual(inAfaraBazei, [], "a plecat o cerere in afara bazei de proba");
  });

  const CLIPA = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
  const forma = (c: Cerere) => c.cauta.map(([k, v]) => `${k}=${v.replace(CLIPA, "<clipa>")}`);
  const scurt = (c: Cerere) => `${c.metoda} ${c.tabel} ${forma(c).join("&")}`;
  const inUrma = (c: Cerere, acum: number) => c.cauta.flatMap(([, v]) => v.match(CLIPA) ?? []).map((t) => acum - Date.parse(t));
  const camAtat = (masurat: number[], asteptat: number[], ce: string) => {
    assert.equal(masurat.length, asteptat.length, `${ce}: ${masurat.length} clipe in cerere`);
    masurat.forEach((ms, i) => assert.ok(Math.abs(ms - asteptat[i]) < 30_000, `${ce}, clipa ${i + 1}: ${ms} in loc de ${asteptat[i]}`));
  };
  const urme = () => cereri.filter((c) => c.metoda === "POST" && c.tabel === "error_logs").map((c) => JSON.parse(c.corp) as Record<string, unknown>);
  const scrieri = () => cereri.filter((c) => c.metoda !== "GET").map((c) => `${c.metoda} ${c.tabel}`);
  const clipa = (ms: number) => new Date(Date.now() + ms).toISOString();

  /** Plata proaspat pornita (acum zece secunde), comanda ei si setarile magazinului: ce ii trebuie paginii-punte. */
  const cuPlataPornita = (extra: Record<string, unknown> = {}) => ({
    egenius_plati: [{
      id: UUID_A, business_id: UUID_B, order_id: COMANDA, order_number: "#0042", stare: "trimisa", sesiune_id: SESIUNE,
      indicator_succes: "ind0000000000042", succes_pagina_la: null, notificata_la: null, status_banca: null, merchant_id: MID,
      operatie: "PURCHASE", suma_bani: 2413, created_at: clipa(-10_000), updated_at: clipa(-10_000), valabila_pana: clipa(28 * MIN),
      istoric: [], ...extra,
    }],
    orders: [{ id: COMANDA, total: 24.13, status: "pending", payment_status: "unpaid", payment_method: "egenius" }],
    store_settings: [{
      egenius_config: {
        enabled: true, merchant_id: MID, api_password: "Parola-nascocita-de-poarta_2y", operatie: "PURCHASE", notificari: true,
        secret_notificari: SECRET,
      },
    }],
    businesses: [{ slug: "casa-lumen" }],
  });

  // ─── pagina-punte ───

  const cererePunte = (coada = "") => new NextRequest(`https://www.edinio.com/api/egenius/plata/${UUID_A}${coada}`, {
    headers: { "x-forwarded-for": adresaNoua() },
  });

  test("pagina-punte pentru o plata necunoscuta: o singura citire, dupa id-ul din cale, apoi acasa", async () => {
    const r = await punte(cererePunte(), cale(UUID_A));
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "https://www.edinio.com/");
    assert.deepEqual(cereri.map(scurt), [`GET egenius_plati select=*&id=eq.${UUID_A}`]);
  });

  test("⚠ pagina-punte cu parametri: omul merge la intoarcere (cu `resultIndicator`, codat), fara nicio cerere spre baza", async () => {
    randuri = cuPlataPornita();
    const cazuri: [string, string][] = [
      ["?resultIndicator=a%26b", `https://www.edinio.com/api/egenius/intoarcere/${UUID_A}?resultIndicator=a%26b`],
      ["?alt=1", `https://www.edinio.com/api/egenius/intoarcere/${UUID_A}`],
    ];
    for (const [coada, asteptat] of cazuri) {
      const r = await punte(cererePunte(coada), cale(UUID_A));
      assert.equal(r.status, 303, coada);
      assert.equal(r.headers.get("location"), asteptat);
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    }
    assert.deepEqual(cereri, []);
    /* Un „?” gol nu e un parametru: pagina se hotaraste ca de obicei. */
    const r = await punte(cererePunte("?"), cale(UUID_A));
    assert.equal(r.status, 200);
  });

  test("pagina-punte pentru o plata proaspat pornita: 200, fara cache, neindexata; din trei citiri, fara scrieri si fara banca", async () => {
    randuri = cuPlataPornita();
    const r = await punte(cererePunte(), cale(UUID_A));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    const html = await r.text();
    assert.ok(html.includes(`var SESIUNE = "${SESIUNE}";`));
    assert.ok(html.includes(`var INTOARCERE = "https://www.edinio.com/api/egenius/intoarcere/${UUID_A}";`));
    assert.deepEqual(cereri.map(scurt).sort(), [
      `GET egenius_plati select=*&id=eq.${UUID_A}`,
      `GET orders select=id,total,status,payment_status,payment_method&id=eq.${COMANDA}`,
      `GET store_settings select=egenius_config&business_id=eq.${UUID_B}`,
    ]);
  });

  test("⚠ pagina-punte cand plata nu se poate citi: 503, pagina fara cache, cu butonul de reincercare spre ea; o urma", async () => {
    cazute.add("egenius_plati");
    const r = await punte(cererePunte(), cale(UUID_A));
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.ok((await r.text()).includes(`href="https://www.edinio.com/api/egenius/plata/${UUID_A}"`));
    assert.deepEqual(urme().map((u) => [u.action, u.severity]), [["egenius/punte", "error"]]);
  });

  // ─── intoarcerea ───

  const cerereIntoarcere = (metoda: "GET" | "POST", coada = "") => new NextRequest(
    `https://www.edinio.com/api/egenius/intoarcere/${UUID_A}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": adresaNoua() }, body: "status=platita" }
      : { method: "GET", headers: { "x-forwarded-for": adresaNoua() } },
  );
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;

  test("intoarcerea pentru o plata necunoscuta: o singura citire, dupa id-ul din cale, apoi acasa", async () => {
    for (const [metoda, ruta] of cai) {
      cereri = [];
      const r = await ruta(cerereIntoarcere(metoda, `?orderId=${COMANDA}&plata=${COMANDA}`), cale(UUID_A));
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), "https://www.edinio.com/");
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
      assert.deepEqual(cereri.map(scurt), [`GET egenius_plati select=*&id=eq.${UUID_A}`]);
    }
  });

  test("intoarcerea la o comanda deja platita: confirmarea magazinului, pe GET si pe POST, numai din patru citiri", async () => {
    randuri = { ...cuPlataPornita(), orders: [{ id: COMANDA, payment_status: "paid" }] };
    for (const [metoda, ruta] of cai) {
      cereri = [];
      const r = await ruta(cerereIntoarcere(metoda, "?orderId=altul&status=esuat"), cale(UUID_A));
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`);
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
      assert.deepEqual(cereri.map(scurt).sort(), [
        `GET businesses select=slug&id=eq.${UUID_B}`,
        `GET egenius_plati select=*&id=eq.${UUID_A}`,
        `GET orders select=id,payment_status&id=eq.${COMANDA}`,
        `GET store_settings select=egenius_config&business_id=eq.${UUID_B}`,
      ]);
    }
  });

  test("⚠ intoarcerea cand comanda nu se poate citi: pagina de esec cu mesajul intreg, codat o singura data; o urma critica", async () => {
    randuri = cuPlataPornita();
    cazute.add("orders");
    const r = await intoarceCuGet(cerereIntoarcere("GET"), cale(UUID_A));
    assert.equal(r.status, 303);
    const l = new URL(r.headers.get("location") ?? "");
    assert.equal(`${l.origin}${l.pathname}`, "https://www.edinio.com/casa-lumen/confirm");
    assert.deepEqual([...l.searchParams], [["status", "esuat"], ["motiv", MESAJ_PLATA_NEVERIFICATA], ["orderId", COMANDA]]);
    assert.deepEqual(urme().map((u) => [u.action, u.severity, u.business_id]), [["egenius/intoarcere", "critical", UUID_B]]);
  });

  // ─── notificarea ───

  const cerereNotificare = (secret: string | null) => new NextRequest(`https://www.edinio.com/api/egenius/notificare/${UUID_A}`, {
    method: "POST",
    headers: {
      "content-type": "application/json", "x-forwarded-for": adresaNoua(), "x-notification-id": "abc-1", "x-notification-attempt": "2",
      ...(secret === null ? {} : { "x-notification-secret": secret }),
    },
    body: JSON.stringify({ order: { status: "CAPTURED", amount: 999 } }),
  });
  /** Ruleaza ruta intr-o cerere „de Next” cat ii trebuie lui `after`: ce se lasa pe dupa raspuns se strange, nu ruleaza. */
  async function cuDupaRaspuns(f: () => Promise<Response>): Promise<{ r: Response; sarcini: unknown[] }> {
    const sarcini: unknown[] = [];
    const depozit = { afterContext: { after: (sarcina: unknown) => { sarcini.push(sarcina); } } };
    const r = await workAsyncStorage.run(depozit as never, () => workUnitAsyncStorage.run({} as never, f));
    return { r, sarcini };
  }

  test("⚠ notificarea cu secretul magazinului: 200 „primit”, cu semnul scris; intrebarea bancii e lasata pe dupa raspuns", async () => {
    randuri = cuPlataPornita();
    const { r, sarcini } = await cuDupaRaspuns(() => notifica(cerereNotificare(SECRET), cale(UUID_A)));
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "primit");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.equal(sarcini.length, 1, "intrebarea bancii nu a fost lasata pe dupa raspuns");
    /* Banca n-a fost intrebata inainte de raspuns (orice cerere spre ea ar fi in `inAfaraBazei`). */
    assert.deepEqual(scrieri(), ["PATCH egenius_plati"]);
    const semn = cereri.find((c) => c.metoda === "PATCH")!;
    const scris = JSON.parse(semn.corp) as { notificata_la: string; istoric: Record<string, unknown>[] };
    assert.ok(Date.now() - Date.parse(scris.notificata_la) < 30_000);
    assert.deepEqual({ ...scris.istoric.at(-1), la: "" }, { la: "", fel: "notificare", id: "abc-1", incercare: 2 });
    /* Corpul notificarii nu se citeste: nimic din el nu ajunge in baza. */
    assert.ok(!semn.corp.includes("CAPTURED"));
  });

  test("⚠ notificarea pentru o plata necunoscuta primeste exact raspunsul unui secret gresit", async () => {
    const raspunsul = async (r: Response) => [r.status, await r.text(), r.headers.get("content-type"), r.headers.get("cache-control")];
    const necunoscuta = await raspunsul(await notifica(cerereNotificare(SECRET), cale(UUID_A)));
    randuri = cuPlataPornita();
    const gresit = await raspunsul(await notifica(cerereNotificare(`${SECRET}x`), cale(UUID_A)));
    const fara = await raspunsul(await notifica(cerereNotificare(null), cale(UUID_A)));
    assert.deepEqual(necunoscuta, [401, "neautorizat", "text/plain; charset=utf-8", FARA_CACHE]);
    assert.deepEqual(gresit, necunoscuta);
    assert.deepEqual(fara, necunoscuta);
    assert.ok(!cereri.some((c) => c.metoda === "PATCH"), "o notificare neprimita a scris pe plata");
  });

  test("⚠ notificarea cand baza nu raspunde: 503 „reincearca” (banca o trimite din nou)", async () => {
    cazute.add("egenius_plati");
    const r = await notifica(cerereNotificare(SECRET), cale(UUID_A));
    assert.equal(r.status, 503);
    assert.equal(await r.text(), "reincearca");
  });

  // ─── cronul ───

  const cerereCron = () => new NextRequest("https://www.edinio.com/api/cron/egenius-reconciliere", { headers: { authorization: "Bearer secret-de-proba" } });

  test("cronul fara nicio plata: 200 cu numaratorile pe zero; spre baza pleaca cele sase citiri, cu forma lor adevarata", async () => {
    const acum = Date.now();
    const r = await cron(cerereCron());
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, sarite: 0 });
    assert.deepEqual(cereri.map((c) => `${c.metoda} ${c.tabel}`), Array(6).fill("GET egenius_plati"));
    const cu = (o: string): Cerere => {
      const c = cereri.filter((x) => forma(x).includes(o));
      assert.equal(c.length, 1, o);
      return c[0];
    };

    /* 1. Platile cu semn de la banca din ultimele trei zile, cele mai noi intai. */
    const semne = cu("order=notificata_la.desc");
    assert.deepEqual(forma(semne), ["select=*", "notificata_la=gte.<clipa>", "order=notificata_la.desc", "limit=200"]);
    camAtat(inUrma(semne, acum), [3 * ZI], "semnele");

    /* 2. Platile deschise din ultimele 15 zile, cele mai de demult atinse intai. */
    const deschise = cu("limit=500");
    assert.deepEqual(forma(deschise), [
      "select=*", "stare=in.(creata,trimisa,in_curs,preautorizata)", "created_at=gte.<clipa>", "order=updated_at.asc", "limit=500",
    ]);
    camAtat(inUrma(deschise, acum), [15 * ZI], "platile deschise");

    /* 3. Platile incasate ale caror comenzi nu sunt marcate: alese IN BAZA, dupa comanda legata strans. */
    const nemarcate = cu("select=*,orders!inner(status,payment_status,payment_method)");
    assert.deepEqual(forma(nemarcate), [
      "select=*,orders!inner(status,payment_status,payment_method)", "stare=eq.platita", "intors_bani=eq.0", "contestata=eq.false",
      "created_at=gte.<clipa>", "orders.payment_method=eq.egenius", "orders.payment_status=not.in.(paid,refunded)",
      "orders.status=not.in.(cancelled,refunded)", "order=updated_at.asc", "limit=200",
    ]);
    camAtat(inUrma(nemarcate, acum), [16 * ZI], "platile nemarcate");

    /* 4. Platile incasate din care s-au intors bani, cu suma nestiuta. */
    const nestiute = cu("intors_bani=is.null");
    assert.deepEqual(forma(nestiute), ["select=*", "stare=eq.platita", "intors_bani=is.null", "created_at=gte.<clipa>", "order=updated_at.asc", "limit=100"]);
    camAtat(inUrma(nestiute, acum), [120 * ZI], "sumele nestiute");

    /* 5. Plasa: platile inchise fara bani din ultimele 26 de ore. */
    const inchise = cu("stare=in.(expirata,respinsa)");
    assert.deepEqual(forma(inchise), ["select=*", "stare=in.(expirata,respinsa)", "created_at=gte.<clipa>", "order=updated_at.asc", "limit=200"]);
    camAtat(inUrma(inchise, acum), [26 * ORA], "platile inchise");

    /* 6. Paza banilor intorsi: platile incasate din 120 de zile, mai vechi de 30 de minute, neintrebate de 3 ore. */
    const paza = cu("limit=60");
    assert.deepEqual(forma(paza), [
      "select=*", "stare=eq.platita", "created_at=gte.<clipa>", "created_at=lt.<clipa>",
      'or=(interogata_la.is.null,interogata_la.lt."<clipa>")', "order=interogata_la.asc.nullsfirst", "limit=60",
    ]);
    camAtat(inUrma(paza, acum), [120 * ZI, 30 * MIN, 3 * ORA], "paza");
  });

  test("⚠ cronul cand citirea platilor pica: 503 cu „citire esuata” si o urma critica; paza nu mai porneste", async () => {
    cazute.add("egenius_plati");
    const r = await cron(cerereCron());
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { ok: false, error: "citire esuata" });
    assert.equal(cereri.filter((c) => c.metoda === "GET").length, 5, "dupa citirile picate s-a mai citit ceva");
    const u = urme();
    assert.deepEqual(u.map((x) => [x.action, x.severity, x.message]), [["egenius-reconciliere", "critical", "citirea platilor a esuat: baza a cazut"]]);
    assert.deepEqual(scrieri(), ["POST error_logs"]);
  });

  // ─── pornirea ───

  const cererePornire = (corp: unknown) => new NextRequest("https://www.edinio.com/api/egenius/start", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": adresaNoua() }, body: JSON.stringify(corp),
  });

  test("pornirea pentru o comanda necunoscuta: 404 cu mesajul regulii; comanda se cauta dupa id SI dupa magazin", async () => {
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { error: "Comanda nu a fost gasita." });
    assert.deepEqual(cereri.map(scurt).sort(), [
      `GET businesses select=slug,business_name,store_name&id=eq.${UUID_B}`,
      `GET orders select=id,business_id,order_number,total,status,payment_status,payment_method&id=eq.${COMANDA}&business_id=eq.${UUID_B}`,
      `GET store_settings select=egenius_config&business_id=eq.${UUID_B}`,
    ]);
  });

  test("pornirea cand baza nu raspunde: 503 cu un mesaj pentru cumparator si o urma in jurnal, fara nicio scriere", async () => {
    cazute.add("orders");
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 503);
    const corp = (await r.json()) as { error: string };
    assert.deepEqual(corp, { error: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.ok(!DIACRITICE.test(corp.error));
    assert.deepEqual(urme().map((u) => [u.action, u.business_id]), [["egenius/start", UUID_B]]);
    assert.deepEqual(scrieri(), ["POST error_logs"]);
  });
});
