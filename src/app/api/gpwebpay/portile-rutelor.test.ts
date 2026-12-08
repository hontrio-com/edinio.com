/*
 * INTAI, inaintea oricarui modul din Next: `AsyncLocalStorage` pus pe `globalThis`, ca in serverul lui Next. Depozitele
 * cerute de `after()` il citesc O DATA, la incarcare; fara el ar fi niste inlocuitori care arunca la `run`.
 */
import "next/dist/server/node-environment-baseline";
import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { POST as porneste } from "./start/route";
import { GET as formularul } from "./plata/[plata]/route";
import { GET as intoarceCuGet, POST as intoarceCuPost } from "./intoarcere/[plata]/route";
import { GET as cron } from "@/app/api/cron/gpwebpay-reconciliere/route";
import { MESAJ_PLATA_NEVERIFICATA } from "@/lib/gpwebpay/intoarcere";
import { MOTIV_FARA_INTOARCERE } from "@/lib/gpwebpay/cuvinte";
import { ORDINEA_FORMULARULUI_GP } from "@/lib/gpwebpay/cerere";
import { certificatDeProba, perecheDeProba } from "@/lib/gpwebpay/chei-de-proba";
import { semnaturaSeVerificaGp, sirulDeSemnatGp } from "@/lib/gpwebpay/semnatura";

/*
 * ═══ PORTILE RUTELOR BCR GP WEBPAY, RULATE ═══
 *
 * Rutele GP webpay sunt subtiri: ce hotarasc sta in `lib/gpwebpay/` si e rulat acolo, pe baza din memorie (pornirea,
 * formularul, intoarcerea, starea, cronul). Aici se ruleaza chiar manuitoarele rutelor, pana la poarta: ce refuza ele
 * INAINTE sa atinga baza ori banca.
 *
 * ⚠ CUM SE VEDE CA O CERERE A TRECUT DE POARTA, fara o baza mimata: `createAdminClient()` arunca daca lipseste
 * `SUPABASE_SERVICE_ROLE_KEY`. Cheia se sterge din mediu pentru proba. O cerere oprita la poarta raspunde fara sa
 * ajunga la clientul de sistem; una care trece cade ACOLO, cu mesajul lui (ca la UniCredit eGenius).
 *
 * ⚠ FIECARE CERERE VINE DE PE O ADRESA NOUA: plafoanele de rafala tin minte adresele cat traieste procesul probei,
 * iar o cerere fara adresa ar cadea in acelasi cos („unknown”) cu toate celelalte.
 *
 * GP webpay nu trimite notificari: nu exista o ruta a bancii. Clientul aduce raspunsul semnat la intoarcere.
 *
 * La sfarsit, „dincolo de poarta”: aceleasi manuitoare rulate cap-coada, cu baza inlocuita la nivel de `fetch`.
 * Cheile sunt facute la rulare (`chei-de-proba.ts`); niciuna nu e a GPE ori a unui magazin.
 */

const UUID_A = "00000000-0000-4000-8000-0000000a0001";
const UUID_B = "00000000-0000-4000-8000-0000000000b1";
const FARA_CHEIE = /Missing SUPABASE_SERVICE_ROLE_KEY/;
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;
const NU_SUNT_UUID = ["nu-e-uuid", "", "..", "00000000-0000-4000-8000-00000000000g", `${UUID_A}x`, `x${UUID_A}`];
const FARA_CACHE = "no-store, max-age=0";

const MEDIU = ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "CRON_SECRET", "NEXT_PUBLIC_APP_URL"] as const;
let pastrat: Record<string, string | undefined>;
let nrAdresa = 0;
/** O adresa de client nefolosita inca. */
const adresaNoua = () => `198.51.${100 + Math.floor(++nrAdresa / 250)}.${nrAdresa % 250}`;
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

describe("pornirea platii: POST /api/gpwebpay/start", () => {
  const cerere = (corp: unknown, ip = adresaNoua()) => new NextRequest("https://www.edinio.com/api/gpwebpay/start", {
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

describe("formularul semnat: GET /api/gpwebpay/plata/<plata>", () => {
  const cerere = (id: string, ip = adresaNoua()) => new NextRequest(
    `https://magazin.example/api/gpwebpay/plata/${encodeURIComponent(id)}`, { headers: { "x-forwarded-for": ip } },
  );

  test("⚠ un id care nu e UUID: 303 spre prima pagina a gazdei pe care e clientul, fara sa se ajunga la baza", async () => {
    for (const id of NU_SUNT_UUID) {
      const r = await formularul(cerere(id), cale(id));
      assert.equal(r.status, 303, id);
      /* Gazda cererii, nu adresa platformei (ca la pagina formularului LibraPay). */
      assert.equal(r.headers.get("location"), "https://magazin.example/");
    }
  });

  test("un id bun trece de poarta si ajunge la clientul de sistem", async () => {
    await assert.rejects(formularul(cerere(UUID_A), cale(UUID_A)), FARA_CHEIE);
  });

  test("⚠ rafala de pe aceeasi adresa: a treizeci si una cerere dintr-un minut primeste 429, fara cache", async () => {
    const ip = adresaNoua();
    for (let i = 0; i < 30; i++) assert.equal((await formularul(cerere("nu-e-uuid", ip), cale("nu-e-uuid"))).status, 303, `cererea ${i + 1}`);
    const r = await formularul(cerere(UUID_A, ip), cale(UUID_A));
    assert.equal(r.status, 429);
    assert.equal(await r.text(), "Prea multe incercari. Asteapta un minut si incearca din nou.");
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("intoarcerea clientului: /api/gpwebpay/intoarcere/<plata>", () => {
  const cerere = (id: string, metoda: "GET" | "POST", coada = "", ip = adresaNoua()) => new NextRequest(
    `https://magazin.example/api/gpwebpay/intoarcere/${encodeURIComponent(id)}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip }, body: `MD=${UUID_A}&PRCODE=0` }
      : { method: "GET", headers: { "x-forwarded-for": ip } },
  );
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;

  test("⚠ un id care nu e UUID: 303 spre casa, fara cache, pe GET si pe POST, fara sa se ajunga la baza", async () => {
    for (const id of NU_SUNT_UUID) {
      for (const [metoda, ruta] of cai) {
        /* Un id bun in `MD` (adresa ori corp) nu tine loc de cel din cale. */
        const r = await ruta(cerere(id, metoda, `?MD=${UUID_A}&PRCODE=0&SRCODE=0`), cale(id));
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
      const [metoda, ruta] = cai[i % 2];
      assert.equal((await ruta(cerere("nu-e-uuid", metoda, "", ip), cale("nu-e-uuid"))).status, 303, `cererea ${i + 1}`);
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

describe("cronul: GET /api/cron/gpwebpay-reconciliere", () => {
  const cerere = (antete: Record<string, string> = {}) => new NextRequest("https://www.edinio.com/api/cron/gpwebpay-reconciliere", { headers: antete });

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
 * scrierea peste ele; la o adaugare, randul adaugat) si tine minte fiecare cerere. Se vede ce pleaca DE FAPT spre
 * baza: forma adevarata a cererilor, pe care baza din memorie a celorlalte probe doar o mimeaza. Orice cerere spre alta
 * gazda (poarta ori serviciul web GP webpay) e o greseala: nicio proba de aici nu are voie sa intrebe banca.
 *
 * ⚠ Caderea bazei e aici un raspuns 500: un 503 ori o cadere de retea ar fi reincercate de clientul bazei, cu pauze.
 */

describe("dincolo de poarta: rutele cap-coada, cu baza inlocuita la nivel de `fetch`", () => {
  const GAZDA_BAZEI = "baza-de-proba.invalid";
  const COMANDA = "00000000-0000-4000-8000-0000000c0a02";
  const MERCHANT = "9876543210";
  const NUMAR = 500_000_000_000_042;
  const PAROLA_CHEII = "Parola-nascocita-de-poarta_3z";
  const ZI = 86_400_000;
  const ORA = 3_600_000;
  const MIN = 60_000;
  /* Cheile probei: a magazinului (criptata cu parola, cum o lipeste omul) si a „GPE”, in certificat. */
  const MAGAZIN_CHEI = perecheDeProba({ parola: PAROLA_CHEII });
  const GPE = perecheDeProba();
  const CERT_GPE = certificatDeProba(GPE.privata, GPE.publica, { cn: "GPE de proba" });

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
      const antete = new Headers(init?.headers);
      const json = (corp: unknown, status: number) => new Response(JSON.stringify(corp), { status, headers: { "content-type": "application/json" } });
      if (u.host !== GAZDA_BAZEI || !u.pathname.startsWith("/rest/v1/")) {
        inAfaraBazei.push(`${metoda} ${u.origin}${u.pathname}`);
        return json({ message: "in afara bazei de proba" }, 500);
      }
      const tabel = u.pathname.slice("/rest/v1/".length);
      const corp = String(init?.body ?? "");
      cereri.push({ metoda, tabel, cauta: [...u.searchParams], corp });
      /* Plafonul durabil: ingaduie (contorul insusi e probat in `limita-durabila`). */
      if (tabel === "rpc/consuma_limita") return json([{ permis: true, blocat_pana: null }], 200);
      if (metoda === "GET") return cazute.has(tabel) ? json({ message: "baza a cazut", code: "XX000" }, 500) : json(randuri[tabel] ?? [], 200);
      if (metoda === "PATCH" && randuri[tabel]?.length) return json(randuri[tabel].map((r) => ({ ...r, ...(JSON.parse(corp) as object) })), 200);
      if (metoda === "POST" && /return=representation/.test(antete.get("prefer") ?? "")) {
        /* O adaugare cu `select`: randul adaugat, cu ce pune baza singura (numarul din sir, clipele). */
        const adaugat = { numar: NUMAR, created_at: clipa(0), updated_at: clipa(0), ...(JSON.parse(corp) as object) };
        return json(/vnd\.pgrst\.object/.test(antete.get("accept") ?? "") ? adaugat : [adaugat], 201);
      }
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
  /* ⚠ Nicio cerere spre baza nu poarta cheia privata ori parola ei (citirile le aduc, nimic nu le scrie). */
  const faraSecrete = () => {
    for (const c of cereri) {
      assert.ok(!c.corp.includes("PRIVATE KEY") && !c.corp.includes(PAROLA_CHEII), `${scurt(c)} poarta un secret`);
    }
  };

  const configul = (extra: Record<string, unknown> = {}) => ({
    enabled: true, sandbox: true, merchant_number: MERCHANT, cheie_privata: MAGAZIN_CHEI.pemCriptat, parola_cheii: PAROLA_CHEII,
    cheie_publica_gpe: CERT_GPE, serviciu_web: "da", legatura_verificata: true, versiune_chei: "v-poarta",
    chei_refuzate_la: "", chei_refuzate_mesaj: "", ...extra,
  });
  /** Plata proaspat pornita (acum zece secunde), comanda ei si setarile magazinului: ce ii trebuie formularului. */
  const cuPlataPornita = (extra: Record<string, unknown> = {}) => ({
    gpwebpay_plati: [{
      id: UUID_A, business_id: UUID_B, order_id: COMANDA, order_number: "#0042", mediu: "test", merchant_number: MERCHANT,
      numar: NUMAR, versiune_chei: null, suma_bani: 2413, moneda: "RON", stare: "creata", status_banca: null, motiv: null,
      cod_refuz: null, intors_bani: 0, numar_contestat: false, succes_semnat_la: null, trimisa_la: null, semnal: null,
      interogata_la: null, de_intrebat_la: null, istoric: [], created_at: clipa(-10_000), updated_at: clipa(-10_000), ...extra,
    }],
    orders: [{ id: COMANDA, total: 24.13, status: "pending", payment_status: "unpaid", payment_method: "gpwebpay" }],
    store_settings: [{ gpwebpay_config: configul() }],
    businesses: [{ slug: "casa-lumen" }],
  });
  /** Aceeasi plata, cu formularul dat acum doua minute (clientul e ori a fost pe pagina bancii). */
  const cuPlataTrimisa = (extra: Record<string, unknown> = {}) =>
    cuPlataPornita({ stare: "trimisa", trimisa_la: clipa(-2 * MIN), versiune_chei: "v-poarta", ...extra });

  // ─── formularul ───

  const cerereFormular = () => new NextRequest(`https://www.edinio.com/api/gpwebpay/plata/${UUID_A}`, {
    headers: { "x-forwarded-for": adresaNoua() },
  });
  /** Campurile ascunse ale formularului, in ordinea din pagina, cu entitatile HTML desfacute. */
  const campurile = (html: string): [string, string][] => {
    const desface = (v: string) => v.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    return [...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map((m) => [desface(m[1]), desface(m[2])]);
  };

  test("formularul pentru o plata necunoscuta: o singura citire, dupa id-ul din cale, apoi prima pagina", async () => {
    const r = await formularul(cerereFormular(), cale(UUID_A));
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "https://www.edinio.com/");
    assert.deepEqual(cereri.map(scurt), [`GET gpwebpay_plati select=*&id=eq.${UUID_A}`]);
  });

  test("⚠⚠ formularul unei plati proaspat pornite: semnat cu cheia magazinului, spre poarta de test; randul se revendica cu `stare=creata` in WHERE", async () => {
    randuri = cuPlataPornita();
    const r = await formularul(cerereFormular(), cale(UUID_A));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    const html = await r.text();
    assert.ok(html.includes('<form id="PaymentForm" method="post" action="https://test.3dsecure.gpwebpay.com/pgw/order.do"'));
    const c = campurile(html);
    assert.deepEqual(c.map(([n]) => n), [...ORDINEA_FORMULARULUI_GP, "DIGEST"]);
    const v = new Map(c);
    assert.equal(v.get("MERCHANTNUMBER"), MERCHANT);
    assert.equal(v.get("ORDERNUMBER"), String(NUMAR));
    assert.equal(v.get("AMOUNT"), "2413");
    assert.equal(v.get("URL"), `https://www.edinio.com/api/gpwebpay/intoarcere/${UUID_A}`);
    assert.equal(v.get("MD"), UUID_A);
    const sir = sirulDeSemnatGp(ORDINEA_FORMULARULUI_GP.map((n) => v.get(n)!));
    assert.equal(semnaturaSeVerificaGp(sir, v.get("DIGEST")!, MAGAZIN_CHEI.publica), true, "semnatura formularului nu se verifica");
    /* Cinci citiri, apoi revendicarea: numai daca randul e inca „creata” (a doua fila ori o reincarcare nu-l mai ia). */
    assert.deepEqual(cereri.map(scurt).sort(), [
      `GET businesses select=slug&id=eq.${UUID_B}`,
      `GET gpwebpay_plati select=*&id=eq.${UUID_A}`,
      `GET gpwebpay_plati select=id,stare,intors_bani,suma_bani&order_id=eq.${COMANDA}&stare=in.(platita,preautorizata)&limit=20`,
      `GET orders select=id,total,status,payment_status,payment_method&id=eq.${COMANDA}&business_id=eq.${UUID_B}`,
      `GET store_settings select=gpwebpay_config&business_id=eq.${UUID_B}`,
      `PATCH gpwebpay_plati id=eq.${UUID_A}&stare=eq.creata&select=id`,
    ]);
    const revendicare = cereri.find((c) => c.metoda === "PATCH")!;
    const scris = JSON.parse(revendicare.corp) as { stare: string; trimisa_la: string; versiune_chei: string; istoric: Record<string, unknown>[] };
    assert.deepEqual(Object.keys(scris).sort(), ["istoric", "stare", "trimisa_la", "versiune_chei"]);
    assert.equal(scris.stare, "trimisa");
    assert.equal(scris.versiune_chei, "v-poarta");
    assert.ok(Date.now() - Date.parse(scris.trimisa_la) < 30_000);
    assert.deepEqual({ ...scris.istoric.at(-1), la: "" }, { la: "", fel: "formular" });
    faraSecrete();
  });

  test("formularul unei plati deja trimise (a doua fila, reincarcarea): o citire, apoi la intoarcere, fara cache si fara scrieri", async () => {
    randuri = cuPlataTrimisa();
    const r = await formularul(cerereFormular(), cale(UUID_A));
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), `https://www.edinio.com/api/gpwebpay/intoarcere/${UUID_A}`);
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.deepEqual(cereri.map(scurt), [`GET gpwebpay_plati select=*&id=eq.${UUID_A}`]);
  });

  test("⚠ formularul cand plata nu se poate citi: 503, pagina fara cache, cu „Incearca din nou” spre ea; o urma", async () => {
    cazute.add("gpwebpay_plati");
    const r = await formularul(cerereFormular(), cale(UUID_A));
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(r.headers.get("cache-control"), FARA_CACHE);
    assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    const html = await r.text();
    assert.ok(html.includes(`href="https://www.edinio.com/api/gpwebpay/plata/${UUID_A}"`));
    assert.ok(!/<form|order\.do/.test(html));
    assert.deepEqual(urme().map((u) => [u.action, u.severity]), [["gpwebpay/formular", "error"]]);
    assert.deepEqual(scrieri(), ["POST error_logs"]);
  });

  // ─── intoarcerea ───

  const cerereIntoarcere = (metoda: "GET" | "POST", coada = "", corp = "", antete: Record<string, string> = {}) => new NextRequest(
    `https://www.edinio.com/api/gpwebpay/intoarcere/${UUID_A}${coada}`,
    metoda === "POST"
      ? { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": adresaNoua(), ...antete }, body: corp }
      : { method: "GET", headers: { "x-forwarded-for": adresaNoua() } },
  );
  const cai = [["GET", intoarceCuGet], ["POST", intoarceCuPost]] as const;
  /** Intrarea de istoric scrisa de intoarcere (fara clipa). */
  const intrareaScrisa = (): Record<string, unknown> => {
    const p = cereri.filter((c) => c.metoda === "PATCH" && c.tabel === "gpwebpay_plati");
    assert.equal(p.length, 1, "intoarcerea nu si-a scris urma o data");
    const scris = JSON.parse(p[0].corp) as { istoric: Record<string, unknown>[] };
    return { ...scris.istoric.at(-1), la: "" };
  };

  test("intoarcerea pentru o plata necunoscuta: o singura citire, dupa id-ul din cale, apoi acasa", async () => {
    for (const [metoda, ruta] of cai) {
      cereri = [];
      const r = await ruta(cerereIntoarcere(metoda, `?MD=${COMANDA}&ORDERNUMBER=1`), cale(UUID_A));
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), "https://www.edinio.com/");
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
      assert.deepEqual(cereri.map(scurt), [`GET gpwebpay_plati select=*&id=eq.${UUID_A}`]);
    }
  });

  test("⚠ intoarcerea fara raspunsul bancii, la o comanda deja platita: confirmarea; plafonul pe plata si urma, nimic altceva", async () => {
    for (const [metoda, ruta] of cai) {
      cereri = [];
      randuri = { ...cuPlataTrimisa(), orders: [{ id: COMANDA, payment_status: "paid" }] };
      const r = await ruta(cerereIntoarcere(metoda, ""), cale(UUID_A));
      assert.equal(r.status, 303, metoda);
      assert.equal(r.headers.get("location"), `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`);
      assert.equal(r.headers.get("cache-control"), FARA_CACHE);
      assert.deepEqual(cereri.map(scurt).sort(), [
        `GET businesses select=slug&id=eq.${UUID_B}`,
        `GET gpwebpay_plati select=*&id=eq.${UUID_A}`,
        `GET orders select=id,payment_status&id=eq.${COMANDA}`,
        `GET store_settings select=gpwebpay_config&business_id=eq.${UUID_B}`,
        `PATCH gpwebpay_plati id=eq.${UUID_A}&updated_at=eq.<clipa>&select=*`,
        "POST rpc/consuma_limita ",
      ], metoda);
      /* Plafonul e pe PLATA (oricine are adresa o poate chema), doisprezece pe ora. */
      const limita = JSON.parse(cereri.find((c) => c.tabel === "rpc/consuma_limita")!.corp) as Record<string, unknown>;
      assert.deepEqual(limita, { p_cheie: `gpwebpay-intoarcere:${UUID_A}`, p_limita: 12, p_fereastra_sec: 3600, p_blocare_sec: 0 });
      /* Scrierea nu calca o schimbare facuta intre timp: `updated_at` citit e in WHERE. */
      const patch = cereri.find((c) => c.metoda === "PATCH")!;
      assert.deepEqual(patch.cauta.find(([k]) => k === "updated_at"), ["updated_at", `eq.${randuri.gpwebpay_plati[0].updated_at}`]);
      assert.deepEqual(intrareaScrisa(), { la: "", fel: "intoarcere", prin: metoda === "GET" ? "adresa" : "corp", semnat: false, motiv: "fara raspunsul bancii" });
    }
  });

  test("⚠ un POST fara corp: raspunsul se cauta in adresa; unul cu corp: adresa nu se citeste", async () => {
    const baza = () => ({ ...cuPlataTrimisa(), orders: [{ id: COMANDA, payment_status: "paid" }] });
    randuri = baza();
    await intoarceCuPost(cerereIntoarcere("POST", "?PRCODE=0&SRCODE=0", ""), cale(UUID_A));
    const dinAdresa = intrareaScrisa();
    assert.equal(dinAdresa.prin, "corp");
    assert.equal(dinAdresa.prcode_scris, "0");
    assert.equal(dinAdresa.srcode_scris, "0");
    assert.equal(dinAdresa.semnat, false);

    cereri = [];
    randuri = baza();
    await intoarceCuPost(cerereIntoarcere("POST", "?PRCODE=0&SRCODE=0", "PRCODE=14&SRCODE=0"), cale(UUID_A));
    assert.equal(intrareaScrisa().prcode_scris, "14", "corpul trebuia sa bata adresa");
  });

  test("⚠ un POST care isi declara corpul mai lung decat poate fi un raspuns GPE nu se citeste", async () => {
    randuri = { ...cuPlataTrimisa(), orders: [{ id: COMANDA, payment_status: "paid" }] };
    const r = await intoarceCuPost(cerereIntoarcere("POST", "", "PRCODE=0&SRCODE=0", { "content-length": String(64 * 1024 + 1) }), cale(UUID_A));
    assert.equal(r.status, 303);
    const scris = intrareaScrisa();
    assert.equal(scris.motiv, "raspunsul e prea lung");
    assert.equal(scris.prcode_scris, undefined, "corpul a fost citit");
  });

  test("⚠ intoarcerea cand comanda nu se poate citi: pagina de esec cu mesajul intreg, codat o singura data; o urma critica", async () => {
    randuri = cuPlataTrimisa();
    cazute.add("orders");
    const r = await intoarceCuGet(cerereIntoarcere("GET"), cale(UUID_A));
    assert.equal(r.status, 303);
    const l = new URL(r.headers.get("location") ?? "");
    assert.equal(`${l.origin}${l.pathname}`, "https://www.edinio.com/casa-lumen/confirm");
    assert.deepEqual([...l.searchParams], [["status", "esuat"], ["motiv", MESAJ_PLATA_NEVERIFICATA], ["orderId", COMANDA]]);
    assert.ok(!DIACRITICE.test(MESAJ_PLATA_NEVERIFICATA));
    assert.deepEqual(urme().map((u) => [u.action, u.severity, u.business_id]), [["gpwebpay/intoarcere", "critical", UUID_B]]);
  });

  test("⚠ un „reusit” scris, dar nesemnat, cand comanda nu se poate citi: confirmarea, nu pagina cu reincercarea", async () => {
    randuri = cuPlataTrimisa();
    cazute.add("orders");
    const r = await intoarceCuGet(cerereIntoarcere("GET", "?OPERATION=CREATE_ORDER&PRCODE=0&SRCODE=0"), cale(UUID_A));
    assert.equal(r.headers.get("location"), `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`);
  });

  // ─── cronul ───

  const cerereCron = () => new NextRequest("https://www.edinio.com/api/cron/gpwebpay-reconciliere", { headers: { authorization: "Bearer secret-de-proba" } });

  test("cronul fara nicio plata: 200 cu numaratorile pe zero; spre baza pleaca cele sapte citiri, cu forma lor adevarata", async () => {
    const acum = Date.now();
    const r = await cron(cerereCron());
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {
      ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, semnate: 0, spuseFaraIntoarcere: 0, sarite: 0,
    });
    assert.deepEqual(cereri.map((c) => `${c.metoda} ${c.tabel}`), Array(7).fill("GET gpwebpay_plati"));
    const cu = (o: string): Cerere => {
      const c = cereri.filter((x) => forma(x).includes(o));
      assert.equal(c.length, 1, o);
      return c[0];
    };

    /* 1. Platile cu semn de intrebat (o intoarcere) din ultimele trei zile, cele mai noi intai. */
    const semne = cu("order=de_intrebat_la.desc");
    assert.deepEqual(forma(semne), ["select=*", "de_intrebat_la=gte.<clipa>", "order=de_intrebat_la.desc", "limit=200"]);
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
      "select=*,orders!inner(status,payment_status,payment_method)", "stare=eq.platita", "intors_bani=eq.0", "numar_contestat=eq.false",
      "created_at=gte.<clipa>", "orders.payment_method=eq.gpwebpay", "orders.payment_status=not.in.(paid,refunded)",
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

    /* 6. Magazinele cu plati inchise fara intoarcere (fara serviciu web), inca nespuse. */
    const faraIntoarcere = cu("select=business_id");
    assert.deepEqual(forma(faraIntoarcere), [
      "select=business_id", "stare=eq.expirata", `motiv=eq.${MOTIV_FARA_INTOARCERE}`, "semnal=is.null", "created_at=gte.<clipa>", "limit=200",
    ]);
    camAtat(inUrma(faraIntoarcere, acum), [15 * ZI], "platile fara intoarcere");

    /* 7. Paza banilor intorsi: platile incasate din 120 de zile, mai vechi de 30 de minute, neintrebate de 3 ore. */
    const paza = cu("limit=60");
    assert.deepEqual(forma(paza), [
      "select=*", "stare=eq.platita", "created_at=gte.<clipa>", "created_at=lt.<clipa>",
      'or=(interogata_la.is.null,interogata_la.lt."<clipa>")', "order=interogata_la.asc.nullsfirst", "limit=60",
    ]);
    camAtat(inUrma(paza, acum), [120 * ZI, 30 * MIN, 3 * ORA], "paza");
  });

  test("⚠ cronul cand citirea platilor pica: 503 cu „citire esuata” si o urma critica; paza nu mai porneste", async () => {
    cazute.add("gpwebpay_plati");
    const r = await cron(cerereCron());
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { ok: false, error: "citire esuata" });
    assert.equal(cereri.filter((c) => c.metoda === "GET").length, 6, "dupa citirile picate s-a mai citit ceva");
    const u = urme();
    assert.deepEqual(u.map((x) => [x.action, x.severity, x.message]), [["gpwebpay-reconciliere", "critical", "citirea platilor a esuat: baza a cazut"]]);
    assert.deepEqual(scrieri(), ["POST error_logs"]);
  });

  // ─── pornirea ───

  const cererePornire = (corp: unknown) => new NextRequest("https://www.edinio.com/api/gpwebpay/start", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": adresaNoua() }, body: JSON.stringify(corp),
  });

  test("pornirea pentru o comanda necunoscuta: 404 cu mesajul regulii; comanda se cauta dupa id SI dupa magazin", async () => {
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { error: "Comanda nu a fost gasita." });
    assert.deepEqual(cereri.map(scurt).sort(), [
      `GET businesses select=slug&id=eq.${UUID_B}`,
      `GET orders select=id,business_id,order_number,total,status,payment_status,payment_method&id=eq.${COMANDA}&business_id=eq.${UUID_B}`,
      `GET store_settings select=gpwebpay_config&business_id=eq.${UUID_B}`,
    ]);
  });

  test("pornirea cand baza nu raspunde: 503 cu un mesaj pentru cumparator si o urma in jurnal, fara nicio scriere", async () => {
    cazute.add("orders");
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 503);
    const corp = (await r.json()) as { error: string };
    assert.deepEqual(corp, { error: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.ok(!DIACRITICE.test(corp.error));
    assert.deepEqual(urme().map((u) => [u.action, u.business_id]), [["gpwebpay/start", UUID_B]]);
    assert.deepEqual(scrieri(), ["POST error_logs"]);
  });

  test("⚠⚠ pornirea unei plati noi: plafonul pe comanda, randul scris cu coloanele pe nume (fara secrete, numarul il da baza), recitirea, adresa paginii NOASTRE", async () => {
    randuri = {
      orders: [{ id: COMANDA, business_id: UUID_B, order_number: "#0042", total: 24.13, status: "pending", payment_status: "unpaid", payment_method: "gpwebpay" }],
      store_settings: [{ gpwebpay_config: configul() }],
      businesses: [{ slug: "casa-lumen" }],
    };
    const r = await porneste(cererePornire({ orderId: COMANDA, businessId: UUID_B }));
    assert.equal(r.status, 200);
    const { redirectUrl } = (await r.json()) as { redirectUrl: string };
    const m = /^https:\/\/www\.edinio\.com\/api\/gpwebpay\/plata\/([0-9a-f-]{36})$/.exec(redirectUrl);
    assert.ok(m, redirectUrl);
    const id = m![1];
    /* Intai cele trei citiri (deodata), apoi, pe rand: plafonul, platile comenzii, scrierea, recitirea. */
    assert.deepEqual(cereri.slice(0, 3).map(scurt).sort(), [
      `GET businesses select=slug&id=eq.${UUID_B}`,
      `GET orders select=id,business_id,order_number,total,status,payment_status,payment_method&id=eq.${COMANDA}&business_id=eq.${UUID_B}`,
      `GET store_settings select=gpwebpay_config&business_id=eq.${UUID_B}`,
    ]);
    assert.deepEqual(cereri.slice(3).map(scurt), [
      "POST rpc/consuma_limita ",
      `GET gpwebpay_plati select=*&order_id=eq.${COMANDA}&order=created_at.desc&limit=20`,
      "POST gpwebpay_plati select=*",
      `GET gpwebpay_plati select=id&order_id=eq.${COMANDA}&order=created_at.desc&limit=1`,
    ]);
    const limita = JSON.parse(cereri.find((c) => c.tabel === "rpc/consuma_limita")!.corp) as Record<string, unknown>;
    assert.deepEqual(limita, { p_cheie: `pay-start:${COMANDA}`, p_limita: 8, p_fereastra_sec: 3600, p_blocare_sec: 0 });
    const scrisa = JSON.parse(cereri.find((c) => c.metoda === "POST" && c.tabel === "gpwebpay_plati")!.corp) as Record<string, unknown>;
    assert.deepEqual(Object.keys(scrisa).sort(), [
      "business_id", "id", "istoric", "mediu", "merchant_number", "moneda", "order_id", "order_number", "stare", "suma_bani",
    ]);
    assert.deepEqual({ ...scrisa, istoric: null }, {
      id, business_id: UUID_B, order_id: COMANDA, order_number: "#0042", mediu: "test", merchant_number: MERCHANT,
      suma_bani: 2413, moneda: "RON", stare: "creata", istoric: null,
    });
    faraSecrete();
  });
});
