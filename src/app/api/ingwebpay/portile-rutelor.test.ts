import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { POST as porneste } from "./start/route";
import { GET as intoarceCuGet, POST as intoarceCuPost } from "./intoarcere/[plata]/route";
import { GET as cron } from "@/app/api/cron/ingwebpay-reconciliere/route";
import { MESAJ_PLATA_NEVERIFICATA } from "@/lib/ingwebpay/intoarcere";

/*
 * ═══ PORTILE RUTELOR ING WEBPAY, RULATE ═══
 *
 * Rutele ING WebPay sunt subtiri: ce hotarasc sta in `lib/ingwebpay/` si e rulat acolo, pe baza din memorie
 * (`server.test.ts` pornirea, `intoarcere.test.ts` intoarcerea, `reconciliere.test.ts` cronul). Aici se ruleaza chiar
 * manuitoarele rutelor, pana la poarta: ce refuza ele INAINTE sa atinga baza ori banca.
 *
 * ⚠ CUM SE VEDE CA O CERERE A TRECUT DE POARTA, fara o baza mimata: `createAdminClient()` arunca daca lipseste
 * `SUPABASE_SERVICE_ROLE_KEY`. Cheia se sterge din mediu pentru proba. O cerere oprita la poarta raspunde fara sa
 * ajunga la clientul de sistem; una care trece cade ACOLO, cu mesajul lui. E un esec cinstit, nu unul mimat.
 *
 * La proba mutatiilor din 06.12.2026, portile pornirii (plafonul pe adresa, forma id-urilor) erau pazite numai de
 * recensamantul textului si doua mutatii ale lor scapau.
 *
 * La sfarsit, „dincolo de poarta”: aceleasi manuitoare rulate cap-coada, cu baza inlocuita la nivel de `fetch`.
 */

const UUID_A = "00000000-0000-4000-8000-0000000c0001";
const UUID_B = "00000000-0000-4000-8000-0000000000b1";
const FARA_CHEIE = /Missing SUPABASE_SERVICE_ROLE_KEY/;
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const MEDIU = ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "CRON_SECRET", "NEXT_PUBLIC_APP_URL"] as const;
let pastrat: Record<string, string | undefined>;
let nrAdresa = 0;
/** O adresa de client nefolosita inca: plafonul de rafala tine minte adresele cat traieste procesul probei. */
const adresaNoua = () => `203.0.113.${++nrAdresa}`;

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

describe("pornirea platii: POST /api/ingwebpay/start", () => {
  const cerere = (corp: unknown, ip: string) => new NextRequest("https://www.edinio.com/api/ingwebpay/start", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof corp === "string" ? corp : JSON.stringify(corp),
  });

  test("⚠ id-uri care nu sunt UUID: 400, fara sa se ajunga la baza", async () => {
    const ip = adresaNoua();
    for (const corp of [
      {},
      { orderId: UUID_A },
      { businessId: UUID_B },
      { orderId: "1", businessId: UUID_B },
      { orderId: UUID_A, businessId: "x' or '1'='1" },
      { orderId: `${UUID_A} `, businessId: UUID_B },
      { orderId: [UUID_A], businessId: UUID_B },
      { orderId: 5, businessId: UUID_B },
      { orderId: UUID_A, businessId: null },
      [UUID_A, UUID_B],
    ]) {
      const r = await porneste(cerere(corp, ip));
      assert.equal(r.status, 400, JSON.stringify(corp));
      assert.deepEqual(await r.json(), { error: "Missing orderId or businessId" });
    }
  });

  test("⚠ un corp JSON care nu e obiect (`null`, un numar, un sir): 400, nu o exceptie", async () => {
    for (const corp of ["null", "7", "\"text\"", "true"]) {
      const r = await porneste(cerere(corp, adresaNoua()));
      assert.equal(r.status, 400, corp);
      assert.deepEqual(await r.json(), { error: "Missing orderId or businessId" });
    }
  });

  test("un corp care nu e JSON: 400, cu un mesaj pentru cumparator", async () => {
    const r = await porneste(cerere("orderId=1&businessId=2", adresaNoua()));
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: "Cerere invalida." });
  });

  test("id-uri bune trec de porti si ajung la clientul de sistem", async () => {
    await assert.rejects(porneste(cerere({ orderId: UUID_A, businessId: UUID_B }, adresaNoua())), FARA_CHEIE);
    /* Litere mari in UUID: tot un UUID. */
    await assert.rejects(porneste(cerere({ orderId: UUID_A.toUpperCase(), businessId: UUID_B }, adresaNoua())), FARA_CHEIE);
  });

  test("⚠ rafala de pe aceeasi adresa: a unsprezecea cerere dintr-un minut primeste 429 si nu mai ajunge la baza", async () => {
    const ip = adresaNoua();
    /* Zece cereri trec de plafon (oricum ar fi ele: aici, cu id-uri rele, deci 400). */
    for (let i = 0; i < 10; i++) assert.equal((await porneste(cerere({}, ip))).status, 400, `cererea ${i + 1}`);
    /* A unsprezecea e oprita, chiar daca e una buna: nu ajunge la clientul de sistem (altfel ar cadea acolo). */
    const r = await porneste(cerere({ orderId: UUID_A, businessId: UUID_B }, ip));
    assert.equal(r.status, 429);
    const corp = (await r.json()) as { error: string };
    assert.deepEqual(corp, { error: "Prea multe incercari de plata. Te rugam asteapta un minut si incearca din nou." });
    assert.ok(!DIACRITICE.test(corp.error), "mesajul il citeste cumparatorul: fara diacritice");
    /* Plafonul e pe adresa: alt client nu e oprit. */
    assert.equal((await porneste(cerere({}, adresaNoua()))).status, 400);
    /* Prima adresa dintr-un lant de proxy-uri e cea a clientului. */
    assert.equal((await porneste(cerere({}, `${ip}, 198.51.100.7`))).status, 429);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("intoarcerea clientului: /api/ingwebpay/intoarcere/<plata>", () => {
  const cerere = (id: string, metoda: "GET" | "POST", coada = "") => new NextRequest(
    `https://magazin.example/api/ingwebpay/intoarcere/${encodeURIComponent(id)}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "orderId=altul&status=DEPOSITED" }
      : { method: "GET" },
  );
  const cu = (id: string) => ({ params: Promise.resolve({ plata: id }) });
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;

  test("⚠ un id care nu e UUID: 303 spre casa, fara cache, pe GET si pe POST, fara sa se ajunga la baza", async () => {
    for (const id of ["nu-e-uuid", "", "..", "00000000-0000-4000-8000-00000000000g", `${UUID_A}x`, `x${UUID_A}`]) {
      for (const [metoda, ruta] of cai) {
        const r = await ruta(cerere(id, metoda), cu(id));
        assert.equal(r.status, 303, `${metoda} ${id}`);
        assert.equal(r.headers.get("location"), "https://www.edinio.com/");
        assert.equal(r.headers.get("cache-control"), "no-store, max-age=0");
      }
    }
  });

  test("⚠ ce vine in adresa ori in corp nu deschide nimic: plata se cauta numai dupa id-ul din cale", async () => {
    /* Un id bun in `?orderId=` nu tine loc de cel din cale. */
    for (const [metoda, ruta] of cai) {
      const r = await ruta(cerere("nu-e-uuid", metoda, `?orderId=${UUID_A}&status=DEPOSITED&plata=${UUID_A}`), cu("nu-e-uuid"));
      assert.equal(r.status, 303);
      assert.equal(r.headers.get("location"), "https://www.edinio.com/");
    }
  });

  test("un id bun trece de poarta si ajunge la clientul de sistem, pe GET si pe POST", async () => {
    for (const [metoda, ruta] of cai) {
      await assert.rejects(ruta(cerere(UUID_A, metoda), cu(UUID_A)), FARA_CHEIE, metoda);
    }
  });

  test("fara adresa aplicatiei in mediu, „acasa” e originea cererii", async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const r = await intoarceCuGet(cerere("nu-e-uuid", "GET"), cu("nu-e-uuid"));
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "https://magazin.example/");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("cronul: GET /api/cron/ingwebpay-reconciliere", () => {
  const cerere = (antete: Record<string, string> = {}) => new NextRequest("https://www.edinio.com/api/cron/ingwebpay-reconciliere", { headers: antete });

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
      const incercari: Array<Record<string, string>> = [{}, { authorization: "Bearer undefined" }, { authorization: "" }];
      for (const antete of incercari) {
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
 * Mediul primeste o adresa de baza NASCOCITA (un domeniu `.invalid`, care nu exista) si o cheie nascocita, iar `fetch`
 * e cel al probei: raspunde in locul bazei cu randurile pregatite pe tabel si tine minte fiecare cerere. Asa se ruleaza
 * si lipitura rutelor (ce dau modulului si ce raspund cu ce intoarce el) si se vede ce pleaca DE FAPT spre baza: forma
 * adevarata a cererilor, pe care baza din memorie a celorlalte probe doar o mimeaza.
 *
 * ⚠ Caderea bazei e aici un raspuns 500. Un 503 ori o cadere de retea ar fi reincercate de clientul bazei (de trei
 * ori, cu pauze de 1, 2 si 4 secunde), iar proba ar sta sapte secunde degeaba.
 * ⚠ Nimic nu pleaca in afara bazei nascocite: o cerere spre orice alta gazda (banca, de pilda) strica proba.
 */
describe("dincolo de poarta: rutele cap-coada, cu baza inlocuita la nivel de `fetch`", () => {
  const GAZDA_BAZEI = "baza-de-proba.invalid";
  const COMANDA = "00000000-0000-4000-8000-0000000c0002";
  const ZI = 86_400_000;
  const ORA = 3_600_000;
  const MIN = 60_000;

  type Cerere = { metoda: string; tabel: string; cauta: [string, string][]; corp: string };
  let cereri: Cerere[];
  /** Ce raspunde „baza” la o citire, pe tabel. Fara intrare: niciun rand. */
  let randuri: Record<string, unknown[]>;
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
      cereri.push({ metoda, tabel, cauta: [...u.searchParams], corp: String(init?.body ?? "") });
      if (metoda !== "GET") return new Response(null, { status: 201 });
      if (cazute.has(tabel)) return json({ message: "baza a cazut", code: "XX000" }, 500);
      return json(randuri[tabel] ?? [], 200);
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = fetchAdevarat;
    assert.deepEqual(inAfaraBazei, [], "a plecat o cerere in afara bazei de proba");
  });

  const CLIPA = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
  /** Parametrii unei cereri, in ordinea trimisa, cu clipele inlocuite (ele se masoara separat, cu `inUrma`). */
  const forma = (c: Cerere) => c.cauta.map(([k, v]) => `${k}=${v.replace(CLIPA, "<clipa>")}`);
  const scurt = (c: Cerere) => `${c.metoda} ${c.tabel} ${forma(c).join("&")}`;
  /** Cu cat in urma (in milisecunde) e fiecare clipa din cerere, in ordinea in care apar. */
  const inUrma = (c: Cerere, acum: number) => c.cauta.flatMap(([, v]) => v.match(CLIPA) ?? []).map((t) => acum - Date.parse(t));
  const camAtat = (masurat: number[], asteptat: number[], ce: string) => {
    assert.equal(masurat.length, asteptat.length, `${ce}: ${masurat.length} clipe in cerere`);
    masurat.forEach((ms, i) => assert.ok(Math.abs(ms - asteptat[i]) < 30_000, `${ce}, clipa ${i + 1}: ${ms} in loc de ${asteptat[i]}`));
  };
  const citiri = () => cereri.filter((c) => c.metoda === "GET");
  const urme = () => cereri.filter((c) => c.metoda === "POST" && c.tabel === "error_logs").map((c) => JSON.parse(c.corp) as Record<string, unknown>);

  const cerereCron = () => new NextRequest("https://www.edinio.com/api/cron/ingwebpay-reconciliere", { headers: { authorization: "Bearer secret-de-proba" } });
  const cererePornire = (corp: unknown) => new NextRequest("https://www.edinio.com/api/ingwebpay/start", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": adresaNoua() }, body: JSON.stringify(corp),
  });
  const cerereIntoarcere = (metoda: "GET" | "POST", coada = "") => new NextRequest(
    `https://www.edinio.com/api/ingwebpay/intoarcere/${UUID_A}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "orderId=altul&status=DEPOSITED" }
      : { method: "GET" },
  );
  const caleaPlatii = { params: Promise.resolve({ plata: UUID_A }) };
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;
  /** Plata, magazinul, comanda si setarile, cat le trebuie rutei de intoarcere ca sa-si gaseasca pagina. */
  const cuComanda = (stareaPlatiiComenzii: string) => ({
    ingwebpay_plati: [{ id: UUID_A, order_id: COMANDA, business_id: UUID_B }],
    businesses: [{ slug: "casa-lumen" }],
    orders: [{ id: COMANDA, payment_status: stareaPlatiiComenzii }],
    store_settings: [{ ingwebpay_config: null }],
  });

  // ─── cronul ───

  test("cronul fara nicio plata: 200 cu numaratorile pe zero; spre baza pleaca cele patru citiri, cu forma lor adevarata", async () => {
    const acum = Date.now();
    const r = await cron(cerereCron());
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, sarite: 0 });
    assert.deepEqual(cereri.map((c) => `${c.metoda} ${c.tabel}`), Array(4).fill("GET ingwebpay_plati"));
    const cuLimita = (n: number): Cerere => {
      const c = cereri.filter((x) => x.cauta.some(([k, v]) => k === "limit" && v === String(n)));
      assert.equal(c.length, 1, `citirea cu limita ${n}`);
      return c[0];
    };

    /* 1. Platile deschise din ultimele 15 zile, cele mai de demult atinse intai. */
    assert.deepEqual(forma(cuLimita(500)), [
      "select=*", "stare=in.(creata,trimisa,in_curs,preautorizata)", "created_at=gte.<clipa>", "order=updated_at.asc", "limit=500",
    ]);
    camAtat(inUrma(cuLimita(500), acum), [15 * ZI], "platile deschise");

    /* 2. Plasa: platile inchise fara bani din ultimele 26 de ore, neatinse de o ora. */
    assert.deepEqual(forma(cuLimita(100)), [
      "select=*", "stare=in.(expirata,respinsa)", "created_at=gte.<clipa>", "updated_at=lt.<clipa>", "order=updated_at.asc", "limit=100",
    ]);
    camAtat(inUrma(cuLimita(100), acum), [26 * ORA, ORA], "platile inchise");

    /* 3. Platile incasate ale caror comenzi nu sunt marcate: alese IN BAZA, dupa comanda legata strans. */
    assert.deepEqual(forma(cuLimita(200)), [
      "select=*,orders!inner(status,payment_status,payment_method)", "stare=eq.platita", "intors_bani=eq.0", "created_at=gte.<clipa>",
      "orders.payment_method=eq.ingwebpay", "orders.payment_status=not.in.(paid,refunded)", "orders.status=neq.cancelled",
      "order=updated_at.asc", "limit=200",
    ]);
    camAtat(inUrma(cuLimita(200), acum), [7 * ZI], "platile nemarcate");

    /* 4. Paza banilor intorsi: platile incasate din 120 de zile, mai vechi de 30 de minute, neintrebate de 3 ore. */
    assert.deepEqual(forma(cuLimita(60)), [
      "select=*", "stare=eq.platita", "created_at=gte.<clipa>", "created_at=lt.<clipa>",
      'or=(interogata_la.is.null,interogata_la.lt."<clipa>")', "order=interogata_la.asc.nullsfirst", "limit=60",
    ]);
    camAtat(inUrma(cuLimita(60), acum), [120 * ZI, 30 * MIN, 3 * ORA], "paza");
  });

  test("⚠ cronul cand citirea platilor pica: 503 cu „citire esuata” si o urma critica in jurnal; paza nu mai porneste", async () => {
    cazute.add("ingwebpay_plati");
    const r = await cron(cerereCron());
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { ok: false, error: "citire esuata" });
    assert.equal(citiri().length, 3, "dupa citirea picata s-a mai citit ceva");
    const u = urme();
    assert.equal(u.length, 1);
    assert.equal(u[0].action, "ingwebpay-reconciliere");
    assert.equal(u[0].severity, "critical");
    assert.match(String(u[0].message), /citirea platilor a esuat: baza a cazut/);
    assert.equal(cereri.length, 4, "spre baza a plecat si altceva decat cele trei citiri si urma");
  });

  // ─── intoarcerea ───

  test("intoarcerea pentru o plata necunoscuta: o singura citire, dupa id-ul din cale, apoi acasa", async () => {
    for (const [metoda, ruta] of cai) {
      cereri = [];
      /* Un `plata=` ori un `orderId=` pus in adresa nu schimba ce plata se cauta. */
      const r = await ruta(cerereIntoarcere(metoda, `?orderId=${COMANDA}&plata=${COMANDA}`), caleaPlatii);
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), "https://www.edinio.com/");
      assert.equal(r.headers.get("cache-control"), "no-store, max-age=0");
      assert.deepEqual(cereri.map(scurt), [`GET ingwebpay_plati select=*&id=eq.${UUID_A}`]);
    }
  });

  test("intoarcerea la o comanda deja platita: pagina de confirmare a magazinului, pe GET si pe POST, numai din patru citiri", async () => {
    randuri = cuComanda("paid");
    for (const [metoda, ruta] of cai) {
      cereri = [];
      /* Ce scrie in adresa ori in corp („esuat”, alt orderId) nu schimba nimic. */
      const r = await ruta(cerereIntoarcere(metoda, "?orderId=altul&status=esuat"), caleaPlatii);
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`);
      assert.equal(r.headers.get("cache-control"), "no-store, max-age=0");
      assert.deepEqual(cereri.map(scurt).sort(), [
        `GET businesses select=slug&id=eq.${UUID_B}`,
        `GET ingwebpay_plati select=*&id=eq.${UUID_A}`,
        `GET orders select=id,payment_status&id=eq.${COMANDA}`,
        `GET store_settings select=ingwebpay_config&business_id=eq.${UUID_B}`,
      ]);
    }
  });

  test("⚠ intoarcerea cand comanda nu se poate citi: pagina de esec poarta mesajul intreg, codat o singura data, si ramane o urma", async () => {
    randuri = cuComanda("unpaid");
    cazute.add("orders");
    const r = await intoarceCuGet(cerereIntoarcere("GET"), caleaPlatii);
    assert.equal(r.status, 303);
    const l = new URL(r.headers.get("location") ?? "");
    assert.equal(`${l.origin}${l.pathname}`, "https://www.edinio.com/casa-lumen/confirm");
    assert.deepEqual([...l.searchParams], [["status", "esuat"], ["motiv", MESAJ_PLATA_NEVERIFICATA], ["orderId", COMANDA]]);
    assert.equal(r.headers.get("cache-control"), "no-store, max-age=0");
    const u = urme();
    assert.equal(u.length, 1);
    assert.equal(u[0].action, "ingwebpay/intoarcere");
    assert.equal(u[0].severity, "critical");
    assert.equal(u[0].business_id, UUID_B);
  });

  // ─── pornirea ───

  test("pornirea pentru o comanda necunoscuta: 404 cu mesajul regulii; comanda se cauta dupa id SI dupa magazin", async () => {
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { error: "Comanda nu a fost gasita." });
    assert.deepEqual(cereri.map(scurt).sort(), [
      `GET businesses select=slug,business_name,store_name&id=eq.${UUID_B}`,
      `GET orders select=id,business_id,order_number,total,status,payment_status,payment_method,customer_email&id=eq.${COMANDA}&business_id=eq.${UUID_B}`,
      `GET store_settings select=ingwebpay_config&business_id=eq.${UUID_B}`,
    ]);
  });

  test("pornirea cand baza nu raspunde: 503 cu un mesaj pentru cumparator si o urma in jurnal, fara nicio scriere", async () => {
    cazute.add("orders");
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 503);
    const corp = (await r.json()) as { error: string };
    assert.deepEqual(corp, { error: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.ok(!DIACRITICE.test(corp.error));
    const u = urme();
    assert.equal(u.length, 1);
    assert.equal(u[0].action, "ingwebpay/start");
    assert.equal(u[0].business_id, UUID_B);
    assert.deepEqual(cereri.filter((c) => c.metoda !== "GET").map((c) => `${c.metoda} ${c.tabel}`), ["POST error_logs"]);
  });
});
