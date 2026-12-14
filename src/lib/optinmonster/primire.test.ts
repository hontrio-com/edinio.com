import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
import {
  ABONATI_PE_ZI, FEREASTRA_RELUARE_MS, RECITIRI_PE_INSTANTA, RECITIRI_PE_MAGAZIN, aFostPastrata, adresaDeProba,
  noteazaPastrata, secretulSePotriveste, stareaPentruCheie, stareaWebhookului, uitaPrimirea, type StareWebhook,
} from "./primire";

/*
 * Primirea abonatilor: al cui e secretul, ce se tine minte si ce adrese nu pleaca mai departe.
 * Drumul intreg (ruta, raspunsurile, scrierea) e probat in `src/app/api/optinmonster/webhook/ruta.test.ts`.
 */

const MAGAZIN = "11111111-1111-4111-8111-111111111111";
const SECRET = "Sec_ret-de-proba-0123456789abcdef";
const ALT_SECRET = "Alt_secret-de-proba-0123456789abc";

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

/*
 * ⚠ Comutatorul „Campaniile in magazin” (`activ`) NU opreste primirea: scoate doar scriptul din vitrina.
 * Cat a oprit-o, panoul arata adresa webhookului si bifa „Abonatii ajung in Mesaje”, iar serverul raspundea
 * `pastrat: false` (masurat la proba cu sesiune din 14.12.2026). La fel la un magazin fara domeniu propriu,
 * unde campaniile nici nu se pot porni.
 */
test("primeste cu contul legat si primirea pornita; campaniile oprite in magazin nu o opresc", async () => {
  const cazuri: [Record<string, unknown>, boolean][] = [
    [{}, true],
    [{ activ: false }, true],
    [{ activ: false, abonati: { activ: false, newsletter: true, cere_acord: false } }, false],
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

/* ── un refuz nu se da din memorie fara o recitire ───────────────────────── */

/*
 * ⚠ Gasit la proba cu sesiune din 14.12.2026: dupa „Genereaza o adresa noua”, adresa abia aratata de panou
 * raspundea 404 pe instanta calda, fiindca starea tinuta minte (pe magazin) purta inca un minut amprenta
 * secretului vechi. Fiecare proba de aici are magazinul ei: plafonul recitirilor se numara pe magazin.
 */
test("⚠ adresa abia schimbata merge pe loc, iar cea veche nu mai trece dupa recitire", async () => {
  const M = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  let secret = SECRET;
  const { client, stare } = clientFals(() => ({ data: config({ webhook_secret: secret }), error: null }));
  assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, true);
  assert.equal(stare.citiri, 1);
  /* Cat cheia e a starii tinute minte, baza nu mai e intrebata. */
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  assert.equal(stare.citiri, 1);

  secret = ALT_SECRET; // comerciantul a apasat „Genereaza o adresa noua”
  const noua = await stareaPentruCheie(client, M, ALT_SECRET);
  assert.ok(noua, "adresa noua a fost refuzata pe baza starii vechi");
  assert.equal(secretulSePotriveste(noua, ALT_SECRET), true);
  assert.equal(stare.citiri, 2, "nepotrivirea cu starea tinuta minte se verifica o singura data cu baza");
  assert.ok(await stareaPentruCheie(client, M, ALT_SECRET));
  assert.equal(stare.citiri, 2);
  /* Cea veche nu mai trece. */
  assert.equal(await stareaPentruCheie(client, M, SECRET), null);
});

test("⚠ primirea repornita din panou se vede la urmatoarea cerere, nu dupa zece secunde", async () => {
  const M = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  let pornita = false;
  const { client, stare } = clientFals(() => ({ data: config({ abonati: { activ: pornita, newsletter: false, cere_acord: true } }), error: null }));
  assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, false);
  assert.equal(stare.citiri, 1, "o stare abia citita nu se reciteste");
  pornita = true;
  assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, true);
  assert.equal(stare.citiri, 2);
});

/*
 * Id-ul magazinului nu e un secret si se poate trimite la intamplare. O stare goala recitita ar fi golit plafonul
 * instantei pentru magazinele adevarate si ar fi facut cate o cheie in limitator pentru fiecare id.
 */
test("⚠ starea goala nu se reciteste: id-uri la intamplare costa o citire la zece secunde si nimic din plafon", async () => {
  const M = "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  for (const data of [null, { optinmonster_config: null }, config({ webhook_secret: undefined })]) {
    uitaPrimirea();
    const { client, stare } = clientFals(() => ({ data, error: null }));
    for (let i = 0; i < 50; i++) assert.equal(await stareaPentruCheie(client, M, SECRET), null);
    assert.equal(stare.citiri, 1, JSON.stringify(data));
  }
  /* Plafonul magazinului a ramas neatins: dupa ce apare o stare, o adresa schimbata se vede pe loc. */
  uitaPrimirea();
  let secret = SECRET;
  const { client, stare } = clientFals(() => ({ data: config({ webhook_secret: secret }), error: null }));
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  for (let i = 0; i < RECITIRI_PE_MAGAZIN; i++) {
    secret = i % 2 ? SECRET : ALT_SECRET;
    assert.ok(await stareaPentruCheie(client, M, secret), `recitirea ${i + 1} n-a mai avut loc`);
  }
  assert.equal(stare.citiri, 1 + RECITIRI_PE_MAGAZIN);
});

test("o stare abia citita nu se reciteste: cheia gresita costa o singura citire", async () => {
  const M = "aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
  const { client, stare } = clientFals(() => ({ data: config(), error: null }));
  assert.equal(await stareaPentruCheie(client, M, ALT_SECRET), null);
  assert.equal(stare.citiri, 1);
});

test("o cadere a bazei la recitire arunca, iar urmatoarea cerere intreaba din nou", async () => {
  const M = "aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
  let cade = false;
  const { client, stare } = clientFals(() => (cade ? { data: null, error: { message: "baza a cazut" } } : { data: config(), error: null }));
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  cade = true;
  await assert.rejects(() => stareaPentruCheie(client, M, ALT_SECRET), /baza a cazut/);
  cade = false;
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  assert.equal(stare.citiri, 3);
});

test("⚠ recitirile au plafon pe magazin: chei gresite trimise la gramada nu ajung fiecare in baza", async () => {
  const M = "aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
  const { client, stare } = clientFals(() => ({ data: config(), error: null }));
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  for (let i = 0; i < 200; i++) assert.equal(await stareaPentruCheie(client, M, ALT_SECRET), null);
  assert.equal(stare.citiri, 1 + RECITIRI_PE_MAGAZIN);
  /* Magazinul primeste in continuare, din memorie. */
  assert.ok(await stareaPentruCheie(client, M, SECRET));
  assert.equal(stare.citiri, 1 + RECITIRI_PE_MAGAZIN);
});

/* ── cat se tine minte, cu ceasul oprit ──────────────────────────────────── */

/** Ruleaza `lucru` cu un ceas pe care proba il muta singura; ceasul adevarat revine la sfarsit. */
async function cuCeas(lucru: (muta: (ms: number) => void) => Promise<void>): Promise<void> {
  const adevarat = Date.now;
  let acum = adevarat();
  Date.now = () => acum;
  try {
    await lucru((ms) => { acum += ms; });
  } finally {
    Date.now = adevarat;
  }
}

/* Promis in panou, sub „Genereaza o adresa noua”: cea veche se opreste in cel mult un minut. */
test("⚠ adresa veche se opreste in cel mult un minut: un „da” se tine minte saizeci de secunde", async () => {
  const M = "aaaaaaa8-aaaa-4aaa-8aaa-aaaaaaaaaaa8";
  await cuCeas(async (muta) => {
    let secret = SECRET;
    const { client, stare } = clientFals(() => ({ data: config({ webhook_secret: secret }), error: null }));
    assert.ok(await stareaPentruCheie(client, M, SECRET));
    secret = ALT_SECRET; // adresa schimbata din panou
    muta(59_000);
    assert.ok(await stareaPentruCheie(client, M, SECRET), "un „da” tinut minte nu mai intreaba baza");
    assert.equal(stare.citiri, 1);
    muta(2_000);
    assert.equal(await stareaPentruCheie(client, M, SECRET), null, "adresa veche trece si dupa un minut");
    assert.equal(stare.citiri, 2);
  });
});

/*
 * Plasa de sub recitire. Cand plafonul magazinului e atins, raspunde ce se tine minte; de aceea starea care NU
 * primeste traieste numai zece secunde, nu un minut: primirea repornita se vede oricum in cel mult zece secunde.
 */
test("⚠ cu plafonul recitirilor atins, primirea repornita se vede in cel mult zece secunde", async () => {
  const M = "aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaa7";
  await cuCeas(async (muta) => {
    let pornita = false;
    const { client, stare } = clientFals(() => ({ data: config({ abonati: { activ: pornita, newsletter: false, cere_acord: true } }), error: null }));
    assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, false);
    for (let i = 0; i < RECITIRI_PE_MAGAZIN; i++) await stareaPentruCheie(client, M, SECRET);
    assert.equal(stare.citiri, 1 + RECITIRI_PE_MAGAZIN, "plafonul magazinului nu s-a consumat cum se astepta");
    pornita = true; // comerciantul reporneste primirea
    muta(9_000);
    assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, false, "peste plafon raspunde ce se tine minte");
    assert.equal(stare.citiri, 1 + RECITIRI_PE_MAGAZIN);
    muta(2_000);
    assert.equal((await stareaPentruCheie(client, M, SECRET))?.primeste, true, "starea care nu primeste a fost tinuta peste zece secunde");
    assert.equal(stare.citiri, 2 + RECITIRI_PE_MAGAZIN);
  });
});

/* Numerele sunt scrise si in fisa integrarii (docs/marketing/OPTINMONSTER.md, „Securitate”): se schimba impreuna. */
test("plafoanele recitirilor: sase pe minut pentru un magazin, saizeci pe instanta", () => {
  assert.equal(RECITIRI_PE_MAGAZIN, 6);
  assert.equal(RECITIRI_PE_INSTANTA, 60);
});

/* ⚠ Ultima din grup: goleste plafonul instantei pentru minutul in curs. */
test("⚠ recitirile au plafon si pe instanta, cand fiecare magazin e sub plafonul lui", async () => {
  const MAGAZINE = 20;
  const { client, stare } = clientFals(() => ({ data: config(), error: null }));
  const id = (n: number) => `bbbbbb${String(n).padStart(2, "0")}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
  for (let m = 0; m < MAGAZINE; m++) {
    assert.ok(await stareaPentruCheie(client, id(m), SECRET));
    for (let i = 0; i < RECITIRI_PE_MAGAZIN; i++) assert.equal(await stareaPentruCheie(client, id(m), ALT_SECRET), null);
  }
  const recitiri = stare.citiri - MAGAZINE;
  assert.ok(recitiri > 0 && recitiri <= RECITIRI_PE_INSTANTA, `recitiri: ${recitiri}`);
  assert.ok(recitiri < MAGAZINE * RECITIRI_PE_MAGAZIN, "plafonul instantei n-a oprit nimic");
  /* Cu plafonul atins, un magazin neatins pana acum raspunde din memorie: o citire, nicio recitire. */
  const inainte = stare.citiri;
  assert.ok(await stareaPentruCheie(client, id(90), SECRET));
  assert.equal(await stareaPentruCheie(client, id(90), ALT_SECRET), null);
  assert.equal(stare.citiri, inainte + 1);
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
