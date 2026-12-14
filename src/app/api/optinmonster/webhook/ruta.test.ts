import assert from "node:assert/strict";
import { test, before, after, beforeEach } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * WEBHOOKUL OPTINMONSTER, probat pe CHIAR RUTA, cu clientul supabase adevarat si un PostgREST de proba.
 *
 * ═══ CE SE PROBEAZA AICI SI NU SE POATE PROBA IN MODULELE PURE ═══
 *
 * Raspunsul rutei e ce vede VIZITATORUL in formularul campaniei si ce afla OptinMonster despre abonat. Trei
 * minciuni ar fi fost posibile, toate tacute:
 *   - un 200 dat inainte ca randul sa fie scris (abonat pierdut la orice cadere a bazei);
 *   - o reluare luata drept „deja pastrata” desi prima scriere cazuse (la fel, abonat pierdut);
 *   - o limita numarata inainte de potrivirea secretului (oricine ar fi oprit abonarile unui magazin).
 *
 * ⚠ FIECARE PROBA CERE DOUA LUCRURI: ce a raspuns ruta SI ce a ajuns in baza. „A raspuns 200” e verde si
 * pentru o ruta care nu scrie nimic.
 *
 * ⚠ Toate valorile sunt inventate. Adresele `example.com` nu pleaca la furnizorii de newsletter (asa cere
 * `adresaDeProba`), deci proba newsletterului foloseste alt domeniu inventat.
 */

const MAGAZIN = "11111111-1111-4111-8111-111111111111";
const SECRET = "Sec_ret-de-proba-0123456789abcdef";
const ALT_SECRET = "Alt_secret-de-proba-0123456789abc";

type Config = {
  activ: boolean; cont: string; utilizator: string; venituri: boolean;
  abonati: { activ: boolean; newsletter: boolean; cere_acord: boolean };
  webhook_secret?: string;
};

const configBuna = (p: Partial<Config> = {}): Config => ({
  activ: true, cont: "654321", utilizator: "123456", venituri: true,
  abonati: { activ: true, newsletter: false, cere_acord: true },
  webhook_secret: SECRET,
  ...p,
});

/* ── Baza de proba ───────────────────────────────────────────────────────── */

/** Configurarea fiecarui magazin, asa cum o vede cheia de serviciu (secretul in clar). */
let configuri = new Map<string, Config | null>();
/** Randurile scrise in `page_form_submissions`. */
let scrise: Record<string, unknown>[] = [];
/** Ce coloane de configurare s-au cerut din `store_settings` (asa se vede cine a pornit spre newsletter). */
let citiriSetari: string[] = [];
/** Cate cereri a primit baza, de orice fel. */
let cereri = 0;
let cadeCitireaConfigurarii = false;
let cadeScrierea = false;
let limitaPermite = true;
/** De cate ori s-a consumat din plafonul pe zi. */
let consumariLimita = 0;
/** Amprente (`om_cheie`) pe care baza le „are deja”, ca si cum le-ar fi scris alta instanta. */
let dejaInBaza = new Set<string>();

const baza = http.createServer((req, res) => {
  cereri += 1;
  const url = new URL(req.url ?? "/", "http://baza");
  const cale = url.pathname.replace("/rest/v1/", "");
  const bucati: Buffer[] = [];
  req.on("data", (c: Buffer) => bucati.push(c));
  req.on("end", () => {
    const json = (status: number, corp: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(corp === undefined ? "" : JSON.stringify(corp));
    };
    const unRand = String(req.headers.accept ?? "").includes("vnd.pgrst.object");

    if (cale === "store_settings" && req.method === "GET") {
      const select = url.searchParams.get("select") ?? "";
      citiriSetari.push(select);
      const id = (url.searchParams.get("business_id") ?? "").replace(/^eq\./, "");
      if (select === "optinmonster_config") {
        if (cadeCitireaConfigurarii) return json(500, { code: "57014", message: "baza de proba: citirea a cazut" });
        const c = configuri.get(id);
        const randuri = c === undefined ? [] : [{ optinmonster_config: c }];
        return json(200, unRand ? (randuri[0] ?? null) : randuri);
      }
      /* Furnizorii de newsletter isi cer configurarea: niciunul nu e conectat. */
      const rand = Object.fromEntries(select.split(",").map((col) => [col.trim().split(":")[0], null]));
      return json(200, unRand ? rand : [rand]);
    }

    if (cale === "rpc/consuma_limita") {
      consumariLimita += 1;
      return json(200, [{ permis: limitaPermite, blocat_pana: null }]);
    }

    if (cale === "page_form_submissions" && req.method === "GET") {
      const amprenta = (url.searchParams.get("data->>om_cheie") ?? "").replace(/^eq\./, "");
      return json(200, dejaInBaza.has(amprenta) ? [{ id: "rand-vechi" }] : []);
    }

    if (cale === "page_form_submissions" && req.method === "POST") {
      if (cadeScrierea) return json(500, { code: "57014", message: "baza de proba: scrierea a cazut" });
      scrise.push(JSON.parse(Buffer.concat(bucati).toString("utf8")) as Record<string, unknown>);
      return json(201, undefined);
    }

    /* `error_logs` si orice altceva: primit, fara continut. */
    return json(req.method === "GET" ? 200 : 201, req.method === "GET" ? [] : undefined);
  });
});

/* ── Ruta ────────────────────────────────────────────────────────────────── */

type Context = { params: Promise<{ magazin: string; cheie: string }> };
let POST: (req: Request, ctx: Context) => Promise<Response>;
let GET: (req: Request, ctx: Context) => Promise<Response>;
let uitaPrimirea: () => void;

before(async () => {
  await new Promise<void>((r) => baza.listen(0, "127.0.0.1", () => r()));
  const { port } = baza.address() as AddressInfo;
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-de-serviciu-de-proba";
  ({ POST, GET } = (await import("./[magazin]/[cheie]/route")) as unknown as { POST: typeof POST; GET: typeof GET });
  ({ uitaPrimirea } = await import("@/lib/optinmonster/primire"));
});

after(async () => {
  await new Promise<void>((r) => baza.close(() => r()));
});

beforeEach(() => {
  configuri = new Map([[MAGAZIN, configBuna()]]);
  scrise = [];
  citiriSetari = [];
  cereri = 0;
  cadeCitireaConfigurarii = false;
  cadeScrierea = false;
  limitaPermite = true;
  consumariLimita = 0;
  dejaInBaza = new Set();
  uitaPrimirea();
});

const ctx = (magazin = MAGAZIN, cheie = SECRET): Context => ({ params: Promise.resolve({ magazin, cheie }) });

const abonat = (p: { email?: string; moment?: number; acord?: boolean | null } = {}) => ({
  lead: {
    email: p.email ?? "ana@example.com",
    ipAddress: "203.0.113.7",
    timestamp: p.moment ?? 1765620000,
    ...(p.acord === null ? {} : { privacyConsent: p.acord ?? true }),
    firstName: "Ana",
    lastName: "Pop",
  },
  campaign: { id: "abcd1234efgh5678ijkl", title: "Reducere de bun venit" },
  smart_tags: { page_url: "https://magazin.example/cos" },
});

function cerere(corp: unknown, antete: Record<string, string> = {}): Request {
  return new Request("https://www.edinio.com/api/optinmonster/webhook/x/y", {
    method: "POST",
    headers: { "content-type": "application/json", "x-optinmonster-webhook-version": "2", ...antete },
    body: typeof corp === "string" ? corp : JSON.stringify(corp),
  });
}

async function trimite(corp: unknown, c: Context = ctx(), antete: Record<string, string> = {}) {
  const r = await POST(cerere(corp, antete), c);
  return { status: r.status, corp: (await r.json()) as Record<string, unknown>, antete: r.headers };
}

/** Lucrarile pornite dupa raspuns (trimiterea la newsletter) apuca sa-si faca citirile. */
const rasuflare = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const citiriNewsletter = () => citiriSetari.filter((s) => s !== "optinmonster_config");

/* ═══ Cine are voie ═══ */

test("o adresa stricata raspunde 404 fara sa atinga baza", async () => {
  for (const c of [ctx("nu-e-uuid"), ctx(MAGAZIN, "scurt"), ctx(MAGAZIN, `${SECRET}/x`), ctx("", "")]) {
    const r = await trimite(abonat(), c);
    assert.equal(r.status, 404);
    assert.deepEqual(r.corp, { error: "negasit" });
  }
  assert.equal(cereri, 0);
  assert.equal(scrise.length, 0);
});

test("magazin necunoscut, magazin fara secret sau secret gresit: 404, fara amanunte si fara scriere", async () => {
  configuri.set("22222222-2222-4222-8222-222222222222", configBuna({ webhook_secret: undefined }));
  const cazuri = [
    ctx("33333333-3333-4333-8333-333333333333"),
    ctx("22222222-2222-4222-8222-222222222222"),
    ctx(MAGAZIN, ALT_SECRET),
    ctx(MAGAZIN, SECRET.slice(0, -1)),
    ctx(MAGAZIN, `${SECRET}a`),
    ctx(MAGAZIN, SECRET.toLowerCase()),
  ];
  for (const c of cazuri) {
    const r = await trimite(abonat(), c);
    assert.equal(r.status, 404);
    /* Un 404 nu poarta niciun text pentru vizitator: cine ghiceste adrese nu afla nimic din raspuns. */
    assert.equal(r.corp.om_error_message, undefined);
    assert.deepEqual(r.corp, { error: "negasit" });
  }
  assert.equal(scrise.length, 0);
});

test("magazinul din adresa se potriveste si scris cu litere mari", async () => {
  const r = await trimite(abonat(), ctx(MAGAZIN.toUpperCase()));
  assert.equal(r.status, 200);
  assert.equal(scrise[0]?.business_id, MAGAZIN);
});

test("secretul unui magazin nu deschide webhookul altuia", async () => {
  const ALT = "44444444-4444-4444-8444-444444444444";
  configuri.set(ALT, configBuna({ webhook_secret: ALT_SECRET }));
  assert.equal((await trimite(abonat(), ctx(ALT, SECRET))).status, 404);
  assert.equal((await trimite(abonat(), ctx(MAGAZIN, ALT_SECRET))).status, 404);
  assert.equal(scrise.length, 0);
  assert.equal((await trimite(abonat(), ctx(ALT, ALT_SECRET))).status, 200);
  assert.equal(scrise[0]?.business_id, ALT);
});

/*
 * ⚠ Gasit la proba cu sesiune din 14.12.2026, in browser: adresa abia aratata de panou dupa „Genereaza o
 * adresa noua” raspundea 404 pe instanta calda, fiindca starea tinuta minte purta inca un minut amprenta
 * secretului vechi. Un refuz dat din memorie se verifica acum intai cu baza (`stareaPentruCheie`).
 */
test("⚠ dupa „Genereaza o adresa noua”, adresa noua primeste pe loc pe aceeasi instanta, iar cea veche nu", async () => {
  const ROTIT = "66666666-6666-4666-8666-666666666666";
  configuri.set(ROTIT, configBuna());
  assert.deepEqual((await trimite(abonat({ moment: 11 }), ctx(ROTIT))).corp, { ok: true, pastrat: true });
  /* Comerciantul schimba adresa din panou; instanta tine inca minte starea veche. */
  configuri.set(ROTIT, configBuna({ webhook_secret: ALT_SECRET }));
  const laNoua = await trimite(abonat({ moment: 12 }), ctx(ROTIT, ALT_SECRET));
  assert.equal(laNoua.status, 200);
  assert.deepEqual(laNoua.corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 2);
  const laVeche = await trimite(abonat({ moment: 13 }), ctx(ROTIT, SECRET));
  assert.equal(laVeche.status, 404);
  assert.deepEqual(laVeche.corp, { error: "negasit" });
  assert.equal(scrise.length, 2);
});

test("⚠ dupa repornirea primirii din panou, urmatorul abonat se pastreaza", async () => {
  const REPORNIT = "77777777-7777-4777-8777-777777777777";
  configuri.set(REPORNIT, configBuna({ abonati: { activ: false, newsletter: false, cere_acord: true } }));
  assert.deepEqual((await trimite(abonat({ moment: 21 }), ctx(REPORNIT))).corp, { ok: true, pastrat: false });
  assert.equal(scrise.length, 0);
  configuri.set(REPORNIT, configBuna());
  assert.deepEqual((await trimite(abonat({ moment: 22 }), ctx(REPORNIT))).corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 1);
  assert.equal(scrise[0]?.business_id, REPORNIT);
});

/* ═══ Ce se pastreaza ═══ */

test("abonatul bun se pastreaza in Mesaje inainte de raspuns, fara adresa IP", async () => {
  const r = await trimite(abonat());
  assert.equal(r.status, 200);
  assert.deepEqual(r.corp, { ok: true, pastrat: true });
  assert.equal(r.antete.get("cache-control"), "no-store");

  assert.equal(scrise.length, 1);
  const rand = scrise[0] as { business_id: string; page_id: unknown; block_id: unknown; form_id: unknown; data: Record<string, unknown> };
  assert.equal(rand.business_id, MAGAZIN);
  assert.equal(rand.page_id, null);
  assert.equal(rand.block_id, null);
  assert.equal(rand.form_id, null);
  assert.equal(rand.data.optinmonster, true);
  assert.equal(rand.data.loc, "Reducere de bun venit");
  assert.match(String(rand.data.om_cheie), /^[0-9a-f]{32}$/);
  assert.deepEqual(rand.data.fields, [
    { label: "Email", value: "ana@example.com" },
    { label: "Nume", value: "Ana Pop" },
    { label: "Campanie", value: "Reducere de bun venit" },
    { label: "Pagina", value: "https://magazin.example/cos" },
    { label: "Acord (bifa din campanie)", value: "Da" },
  ]);
  assert.ok(!JSON.stringify(rand).includes("203.0.113.7"), "adresa IP nu se scrie");
});

test("o cerere fara abonat (proba conexiunii) raspunde 200 si nu scrie nimic", async () => {
  for (const corp of ["", "{}", "nu e json", JSON.stringify({ lead: {} }), JSON.stringify({ lead: { email: "nu-e-adresa" } })]) {
    const r = await trimite(corp);
    assert.equal(r.status, 200);
    assert.deepEqual(r.corp, { ok: true });
  }
  assert.equal(scrise.length, 0);
});

test("GET cu secretul bun raspunde 200; cu unul gresit, 404", async () => {
  const cere = (c: Context) => GET(new Request("https://www.edinio.com/api/optinmonster/webhook/x/y"), c);
  const bun = await cere(ctx());
  assert.equal(bun.status, 200);
  assert.deepEqual(await bun.json(), { ok: true });
  assert.equal((await cere(ctx(MAGAZIN, ALT_SECRET))).status, 404);
  assert.equal(scrise.length, 0);
});

test("cu primirea oprita sau cu contul nelegat, abonatul nu se pastreaza si vizitatorul nu vede o eroare", async () => {
  const opriri: Partial<Config>[] = [
    { abonati: { activ: false, newsletter: true, cere_acord: false } },
    { activ: false, abonati: { activ: false, newsletter: false, cere_acord: true } },
    { cont: "" },
  ];
  for (const oprire of opriri) {
    configuri.set(MAGAZIN, configBuna(oprire));
    uitaPrimirea();
    const r = await trimite(abonat());
    assert.equal(r.status, 200);
    assert.deepEqual(r.corp, { ok: true, pastrat: false });
  }
  await rasuflare();
  assert.equal(scrise.length, 0);
  assert.deepEqual(citiriNewsletter(), []);
});

/*
 * ⚠ „Campaniile in magazin” oprite NU inseamna primirea oprita. Comutatorul acela scoate scriptul din vitrina;
 * adresa webhookului ramane afisata in panou si trebuie sa primeasca. Un magazin fara domeniu propriu e mereu
 * in starea asta (acolo campaniile nu se pot porni), deci altfel n-ar fi primit niciodata niciun abonat.
 */
test("cu campaniile oprite in magazin, abonatul trimis la adresa din panou se pastreaza", async () => {
  configuri.set(MAGAZIN, configBuna({ activ: false }));
  uitaPrimirea();
  const r = await trimite(abonat());
  assert.equal(r.status, 200);
  assert.deepEqual(r.corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 1);
  assert.equal((scrise[0].data as Record<string, unknown>).optinmonster, true);
});

/* ═══ Aceeasi trimitere, venita a doua oara ═══ */

test("o reluare a aceleiasi trimiteri nu dubleaza mesajul", async () => {
  assert.deepEqual((await trimite(abonat())).corp, { ok: true, pastrat: true });
  assert.deepEqual((await trimite(abonat())).corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 1);
  /* Alt moment sau alta adresa: alt abonat. */
  await trimite(abonat({ moment: 1765620999 }));
  await trimite(abonat({ email: "ion@example.com" }));
  assert.equal(scrise.length, 3);
});

test("o reluare ajunsa pe alta instanta se recunoaste dupa amprenta din baza", async () => {
  await trimite(abonat());
  assert.equal(scrise.length, 1);
  dejaInBaza.add(String((scrise[0].data as Record<string, unknown>).om_cheie));
  /* Instanta noua nu-si aminteste nimic. */
  uitaPrimirea();
  const r = await trimite(abonat());
  assert.deepEqual(r.corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 1);
});

test("o reluare nu consuma din plafonul pe zi si nu e refuzata cand plafonul e atins", async () => {
  await trimite(abonat());
  assert.equal(consumariLimita, 1);
  /* Aceeasi instanta: reluarea se recunoaste din memorie, fara niciun drum la baza pentru plafon. */
  await trimite(abonat());
  assert.equal(consumariLimita, 1);

  /* Alta instanta, cu plafonul atins intre timp: abonatul e deja pastrat, deci raspunsul ramane de succes. */
  dejaInBaza.add(String((scrise[0].data as Record<string, unknown>).om_cheie));
  uitaPrimirea();
  limitaPermite = false;
  const r = await trimite(abonat());
  assert.equal(r.status, 200);
  assert.deepEqual(r.corp, { ok: true, pastrat: true });
  assert.equal(consumariLimita, 1, "o reluare a consumat din plafonul pe zi");
  assert.equal(scrise.length, 1);

  /* Un abonat nou, cu plafonul atins: refuzat, cum era. */
  assert.equal((await trimite(abonat({ email: "alta@example.com" }))).status, 429);
  assert.equal(consumariLimita, 2);
  assert.equal(scrise.length, 1);
});

/* ═══ Caderile nu se ascund ═══ */

test("cand scrierea cade, raspunsul e 503 cu text pentru vizitator, iar reluarea chiar pastreaza abonatul", async () => {
  cadeScrierea = true;
  const cazut = await trimite(abonat());
  assert.equal(cazut.status, 503);
  assert.equal(cazut.antete.get("retry-after"), "30");
  assert.equal(cazut.corp.om_error_message, "Nu am putut inregistra datele. Te rugam sa incerci din nou.");
  assert.equal(scrise.length, 0);

  /* ⚠ Prima incercare NU are voie sa fi fost notata drept pastrata. */
  cadeScrierea = false;
  const reluat = await trimite(abonat());
  assert.deepEqual(reluat.corp, { ok: true, pastrat: true });
  assert.equal(scrise.length, 1);
});

test("cand configurarea nu se poate citi, raspunsul e 503, nu 404 si nu 200", async () => {
  cadeCitireaConfigurarii = true;
  const r = await trimite(abonat());
  assert.equal(r.status, 503);
  assert.equal(r.antete.get("retry-after"), "30");
  assert.equal(typeof r.corp.om_error_message, "string");
  assert.equal(scrise.length, 0);
  /* O citire cazuta nu se tine minte: urmatoarea cerere merge. */
  cadeCitireaConfigurarii = false;
  assert.equal((await trimite(abonat())).status, 200);
  assert.equal(scrise.length, 1);
});

test("peste plafonul pe zi, abonatul nu se pastreaza si vizitatorul afla", async () => {
  limitaPermite = false;
  const r = await trimite(abonat());
  assert.equal(r.status, 429);
  assert.equal(r.antete.get("retry-after"), "3600");
  assert.match(String(r.corp.om_error_message), /^Prea multe inscrieri/);
  assert.equal(scrise.length, 0);
});

test("un corp peste 256 KB e refuzat fara scriere", async () => {
  const mare = JSON.stringify({ ...abonat(), meta: { camp: "x".repeat(300 * 1024) } });
  const r = await trimite(mare);
  assert.equal(r.status, 413);
  assert.equal(r.corp.om_error_message, "Datele trimise sunt prea mari.");
  /* Si cand marimea e doar declarata in antet. */
  assert.equal((await trimite(abonat(), ctx(), { "content-length": String(300 * 1024) })).status, 413);
  assert.equal(scrise.length, 0);
});

test("textele aratate vizitatorului sunt fara diacritice si fara liniuta lunga", async () => {
  const texte: string[] = [];
  cadeScrierea = true;
  texte.push(String((await trimite(abonat())).corp.om_error_message));
  cadeScrierea = false;
  limitaPermite = false;
  texte.push(String((await trimite(abonat({ moment: 2 }))).corp.om_error_message));
  texte.push(String((await trimite("x".repeat(300 * 1024))).corp.om_error_message));
  for (const t of texte) {
    assert.match(t, /^[\x20-\x7e]+$/, `numai ASCII in: ${t}`);
  }
});

/* ═══ Newsletterul ═══ */

test("fara trimiterea la newsletter pornita, niciun furnizor nu e intrebat", async () => {
  await trimite(abonat({ email: "ana@firma-inventata.ro" }));
  await rasuflare();
  assert.equal(scrise.length, 1);
  assert.deepEqual(citiriNewsletter(), []);
});

test("cu newsletterul pornit si acordul bifat, abonatul pleaca spre cei patru furnizori", async () => {
  configuri.set(MAGAZIN, configBuna({ abonati: { activ: true, newsletter: true, cere_acord: true } }));
  const r = await trimite(abonat({ email: "ana@firma-inventata.ro", acord: true }));
  assert.deepEqual(r.corp, { ok: true, pastrat: true });
  for (let i = 0; i < 40 && citiriNewsletter().length < 4; i++) await rasuflare(25);
  const cerute = citiriNewsletter().join(" ");
  for (const coloana of ["mailchimp_config", "brevo_config", "klaviyo_config", "themarketer_config"]) {
    assert.ok(cerute.includes(coloana), `${coloana} n-a fost cerut: ${cerute}`);
  }
});

test("cu acordul cerut si nebifat, abonatul ramane in Mesaje si nu pleaca la newsletter", async () => {
  configuri.set(MAGAZIN, configBuna({ abonati: { activ: true, newsletter: true, cere_acord: true } }));
  await trimite(abonat({ email: "ana@firma-inventata.ro", acord: false }));
  await trimite(abonat({ email: "ion@firma-inventata.ro", acord: null }));
  await rasuflare();
  assert.equal(scrise.length, 2);
  assert.deepEqual(citiriNewsletter(), []);
});

test("o adresa de proba ajunge in Mesaje, dar nu la furnizorul de newsletter", async () => {
  configuri.set(MAGAZIN, configBuna({ abonati: { activ: true, newsletter: true, cere_acord: false } }));
  await trimite(abonat({ email: "test@example.com" }));
  await trimite(abonat({ email: "proba@optinmonster.com" }));
  await rasuflare();
  assert.equal(scrise.length, 2);
  assert.deepEqual(citiriNewsletter(), []);
});

test("o reluare nu trimite a doua oara abonatul la newsletter", async () => {
  configuri.set(MAGAZIN, configBuna({ abonati: { activ: true, newsletter: true, cere_acord: false } }));
  await trimite(abonat({ email: "ana@firma-inventata.ro" }));
  for (let i = 0; i < 40 && citiriNewsletter().length < 4; i++) await rasuflare(25);
  const dupaPrima = citiriNewsletter().length;
  assert.ok(dupaPrima >= 4);
  await trimite(abonat({ email: "ana@firma-inventata.ro" }));
  await rasuflare();
  assert.equal(citiriNewsletter().length, dupaPrima);
  assert.equal(scrise.length, 1);
});

/* ═══ Limita pe minut ═══ */

test("limita pe minut se numara numai dupa ce secretul s-a potrivit", async () => {
  const VAL = "55555555-5555-4555-8555-555555555555";
  configuri.set(VAL, configBuna());
  /* Un strain care stie doar id-ul magazinului bate de 300 de ori cu un secret gresit... */
  for (let i = 0; i < 300; i++) assert.equal((await trimite("{}", ctx(VAL, ALT_SECRET))).status, 404);
  /* ...si magazinul primeste in continuare abonati. */
  assert.equal((await trimite(abonat(), ctx(VAL))).status, 200);
  assert.equal(scrise.length, 1);

  /* Cu secretul bun, a 241-a cerere din acelasi minut e refuzata (una s-a consumat mai sus). */
  for (let i = 0; i < 239; i++) assert.equal((await trimite("{}", ctx(VAL))).status, 200);
  const peste = await trimite(abonat({ moment: 7 }), ctx(VAL));
  assert.equal(peste.status, 429);
  assert.equal(peste.antete.get("retry-after"), "60");
  assert.match(String(peste.corp.om_error_message), /^Prea multe inscrieri/);
  assert.equal(scrise.length, 1);
});
