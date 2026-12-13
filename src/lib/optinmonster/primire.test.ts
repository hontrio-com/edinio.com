import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
import {
  ABONATI_PE_ZI, FEREASTRA_RELUARE_MS, aFostPastrata, adresaDeProba, noteazaPastrata, secretulSePotriveste,
  stareaWebhookului, uitaPrimirea, type StareWebhook,
} from "./primire";

/*
 * Primirea abonatilor: al cui e secretul, ce se tine minte si ce adrese nu pleaca mai departe.
 * Drumul intreg (ruta, raspunsurile, scrierea) e probat in `src/app/api/optinmonster/webhook/ruta.test.ts`.
 */

const MAGAZIN = "11111111-1111-4111-8111-111111111111";
const SECRET = "Sec_ret-de-proba-0123456789abcdef";

type Raspuns = { data: unknown; error: { message: string } | null };

/** Un client care raspunde ce i se da si numara de cate ori a fost intrebat. */
function clientFals(raspuns: () => Raspuns) {
  const stare = { citiri: 0, tabele: [] as string[], coloane: [] as string[], filtre: [] as string[] };
  const client = {
    from(tabela: string) {
      stare.tabele.push(tabela);
      return {
        select(coloane: string) {
          stare.coloane.push(coloane);
          return {
            eq(coloana: string, valoare: string) {
              stare.filtre.push(`${coloana}=${valoare}`);
              return { maybeSingle: async () => { stare.citiri += 1; return raspuns(); } };
            },
          };
        },
      };
    },
  };
  return { client: client as never, stare };
}

const config = (p: Record<string, unknown> = {}) => ({
  optinmonster_config: {
    activ: true, cont: "654321", utilizator: "123456", venituri: true,
    abonati: { activ: true, newsletter: true, cere_acord: false },
    webhook_secret: SECRET,
    ...p,
  },
});

beforeEach(() => uitaPrimirea());

/* ── starea webhookului ──────────────────────────────────────────────────── */

test("starea se citeste dintr-un singur rand, dupa cheia magazinului", async () => {
  const { client, stare } = clientFals(() => ({ data: config(), error: null }));
  const s = await stareaWebhookului(client, MAGAZIN);
  assert.deepEqual(stare.tabele, ["store_settings"]);
  assert.deepEqual(stare.coloane, ["optinmonster_config"]);
  assert.deepEqual(stare.filtre, [`business_id=${MAGAZIN}`]);
  assert.equal(s?.primeste, true);
  assert.deepEqual(s?.abonati, { activ: true, newsletter: true, cere_acord: false });
  /* In memorie ramane amprenta secretului, nu secretul. */
  assert.match(String(s?.semn), /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(s).includes(SECRET));
});

test("starea se tine minte: a doua cerere nu mai intreaba baza", async () => {
  const { client, stare } = clientFals(() => ({ data: config(), error: null }));
  await stareaWebhookului(client, MAGAZIN);
  await stareaWebhookului(client, MAGAZIN);
  await stareaWebhookului(client, MAGAZIN);
  assert.equal(stare.citiri, 1);
  /* Alt magazin, alta citire. */
  await stareaWebhookului(client, "22222222-2222-4222-8222-222222222222");
  assert.equal(stare.citiri, 2);
});

test("fara configurare sau fara un secret bun nu exista stare", async () => {
  for (const data of [null, {}, { optinmonster_config: null }, { optinmonster_config: "text" }, config({ webhook_secret: undefined }), config({ webhook_secret: "scurt" }), config({ webhook_secret: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" })]) {
    uitaPrimirea();
    const { client } = clientFals(() => ({ data, error: null }));
    assert.equal(await stareaWebhookului(client, MAGAZIN), null, JSON.stringify(data));
  }
});

test("primeste numai cu integrarea pornita, contul legat si primirea pornita", async () => {
  const cazuri: [Record<string, unknown>, boolean][] = [
    [{}, true],
    [{ activ: false }, false],
    [{ cont: "" }, false],
    [{ utilizator: "abc" }, false],
    [{ abonati: { activ: false, newsletter: true, cere_acord: false } }, false],
    [{ abonati: null }, false],
  ];
  for (const [schimbare, asteptat] of cazuri) {
    uitaPrimirea();
    const { client } = clientFals(() => ({ data: config(schimbare), error: null }));
    assert.equal((await stareaWebhookului(client, MAGAZIN))?.primeste, asteptat, JSON.stringify(schimbare));
  }
});

test("o citire cazuta arunca si nu se tine minte", async () => {
  let cade = true;
  const { client, stare } = clientFals(() => (cade ? { data: null, error: { message: "baza a cazut" } } : { data: config(), error: null }));
  await assert.rejects(() => stareaWebhookului(client, MAGAZIN), /baza a cazut/);
  cade = false;
  assert.equal((await stareaWebhookului(client, MAGAZIN))?.primeste, true);
  assert.equal(stare.citiri, 2);
});

test("secretul se compara intreg, pe amprenta", async () => {
  const { client } = clientFals(() => ({ data: config(), error: null }));
  const s = (await stareaWebhookului(client, MAGAZIN)) as StareWebhook;
  assert.equal(secretulSePotriveste(s, SECRET), true);
  for (const gresit of [SECRET.slice(0, -1), `${SECRET}a`, SECRET.toUpperCase(), "", "a".repeat(SECRET.length)]) {
    assert.equal(secretulSePotriveste(s, gresit), false, gresit);
  }
});

/* ── aceeasi trimitere, venita a doua oara ───────────────────────────────── */

test("o trimitere pastrata se recunoaste un sfert de ora, pe magazinul ei", () => {
  const t0 = 1_800_000_000_000;
  assert.equal(aFostPastrata(MAGAZIN, "cheie", t0), false);
  noteazaPastrata(MAGAZIN, "cheie", t0);
  assert.equal(aFostPastrata(MAGAZIN, "cheie", t0 + 1), true);
  assert.equal(aFostPastrata(MAGAZIN, "cheie", t0 + FEREASTRA_RELUARE_MS - 1), true);
  assert.equal(aFostPastrata(MAGAZIN, "cheie", t0 + FEREASTRA_RELUARE_MS), false);
  /* Alta cheie sau alt magazin: alta trimitere. */
  assert.equal(aFostPastrata(MAGAZIN, "alta-cheie", t0 + 1), false);
  assert.equal(aFostPastrata("22222222-2222-4222-8222-222222222222", "cheie", t0 + 1), false);
  assert.equal(FEREASTRA_RELUARE_MS, 15 * 60_000);
});

test("memoria trimiterilor nu creste fara margine", () => {
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < 5000; i++) noteazaPastrata(MAGAZIN, `cheie-${i}`, t0);
  /* Ultima notata se recunoaste; nu se cere ca toate cele 5000 sa fi ramas. */
  assert.equal(aFostPastrata(MAGAZIN, "cheie-4999", t0 + 1), true);
});

/* ── adresele de proba ───────────────────────────────────────────────────── */

test("adresele de proba nu sunt ale unui om", () => {
  for (const a of ["a@example.com", "a@example.org", "a@example.net", "a@sub.example.com", "a@optinmonster.com", "a@x.test", "a@x.example", "a@x.invalid", "a@x.localhost"]) {
    assert.equal(adresaDeProba(a), true, a);
  }
  for (const a of ["a@firma.ro", "a@gmail.com", "a@example.com.ro", "a@notexample.com", "a@myoptinmonster.com", "a@contest.ro", "a@testare.ro"]) {
    assert.equal(adresaDeProba(a), false, a);
  }
});

test("plafonul pe zi e cel scris in fisa", () => {
  assert.equal(ABONATI_PE_ZI, 3000);
});
