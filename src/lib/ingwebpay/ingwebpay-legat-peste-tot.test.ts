import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { faraComentarii } from "@/lib/edinio-marketing/fara-comentarii";
import { apiFaraPoarta } from "@/lib/auth/poarta-mfa";
import { CAMPURI_SECRETE } from "@/lib/integrari/secrete";
import { PLATI_ONLINE } from "@/lib/orders/vanzare-confirmata";
import { PAYMENT_METHOD_DEFAULT_LABELS, PAYMENT_PROCESSOR_TYPES, RUTA_PORNIRE_PLATA, isCardPaymentMethod, metodeLaComanda, processorReadiness } from "@/lib/payment-methods";
import { tipIncasareOblio } from "@/lib/billing/incasare";
import { modulDePlata } from "@/lib/easysales/mapare-comanda";
import { GHIDURI_INTEGRARI } from "@/lib/dashboard/ghiduri-integrari";
import {
  COD_MONEDA_INGWEBPAY, INGWEBPAY_API_REAL, INGWEBPAY_API_TEST, INGWEBPAY_CONFIG_IMPLICITA, INGWEBPAY_TITLU_IMPLICIT, MONEDA_INGWEBPAY,
  SESIUNE_PLATA_ING_MS, VERIFICARI_ING_FARA_CONFIRMARE, adresaApiIngwebpay, ingwebpayGata, paginaDePlataEAIng,
} from "./config";
import { STARI_DESCHISE_INGWEBPAY, STARI_PLATA_INGWEBPAY } from "./stari";

/*
 * ═══ ING WebPay: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~30 de locuri (lista e in `docs/plati/INGWEBPAY.md`). Fiecare uitare de aici a
 * existat deja la altcineva (Netopia fara intoarcere, Klarna lipsa din selectul Setarilor, iPay pe ramura „altfel”).
 * Proba asta cade la prima uitare.
 *
 * In plus fata de ceilalti: ING WebPay NU trimite notificari si NU are un apel de rambursare, iar dupa trei parole
 * gresite la rand banca blocheaza utilizatorul. De aici doua lucruri tinute de mana mai jos: comanda se marcheaza
 * platita intr-un singur loc, numai dupa un raspuns al bancii la o intrebare pusa de noi; si nicio cerere nu mai
 * pleaca la banca dupa un refuz al datelor de acces.
 *
 * Migratia e in productie din 08.12.2026 (lansarea unica): fisierul sta in `migrations/`, iar schema de referinta si
 * `permisiuni-baza.ts` o cuprind (proba de la sfarsitul sectiunii despre migratie).
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-03-02-ingwebpay.sql";
const FISA = "docs/plati/INGWEBPAY.md";
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const SERVER = "src/lib/ingwebpay/server.ts";
const CLIENT_ING = "src/lib/ingwebpay/client.ts";
const SALVARE = "src/lib/ingwebpay/salvare.ts";
const DIN_PANOU = "src/lib/ingwebpay/din-panou.ts";
const ACTIUNI = "src/lib/actions/ingwebpay.actions.ts";
const RUTA_START = "src/app/api/ingwebpay/start/route.ts";
const RUTA_INTOARCERE = "src/app/api/ingwebpay/intoarcere/[plata]/route.ts";
const CRON = "src/app/api/cron/ingwebpay-reconciliere/route.ts";
/* Rutele de cron si de intoarcere sunt numai porti: ce hotarasc sta in doua module fara Next, rulate in probe. */
const RECONCILIERE = "src/lib/ingwebpay/reconciliere.ts";
const INTOARCERE = "src/lib/ingwebpay/intoarcere.ts";
const PORTILE_RUTELOR = "src/app/api/ingwebpay/portile-rutelor.test.ts";
const PAGINA = "src/app/(dashboard)/dashboard/features/ingwebpay/page.tsx";
const PANOU_CONFIG = "src/components/dashboard/IngwebpayConfigClient.tsx";
const CASETA = "src/components/dashboard/ingwebpay/IngwebpayComandaPanel.tsx";

/* Valori de proba, inventate: nu sunt datele niciunui cont. */
const CFG_GATA = { enabled: true, sandbox: false, username: "MAGAZIN_DE_PROBA_API", password: "o-parola-de-proba" };

/** Bucata dintr-un fisier dintre doua repere; cade daca vreunul lipseste. */
function intre(text: string, deLa: string, panaLa: string): string {
  const a = text.indexOf(deLa);
  assert.ok(a >= 0, `nu mai gasesc „${deLa}”`);
  const b = text.indexOf(panaLa, a + deLa.length);
  assert.ok(b > a, `nu mai gasesc „${panaLa}” dupa „${deLa}”`);
  return text.slice(a, b);
}

/** Locul unui reper intr-o bucata de cod; cade daca lipseste. */
function loc(text: string, reper: string, unde: string): number {
  const k = text.indexOf(reper);
  assert.ok(k >= 0, `nu mai gasesc „${reper}” in ${unde}`);
  return k;
}

const deCateOri = (text: string, reper: string) => text.split(reper).length - 1;

describe("modelul comun si regulile despre bani", () => {
  test("ING WebPay e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("ingwebpay"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.ingwebpay, "Card online (ING WebPay)");
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.ingwebpay));
    assert.equal(RUTA_PORNIRE_PLATA.ingwebpay, "/api/ingwebpay/start");
    assert.ok(existsSync(RUTA_START));
    assert.ok((PLATI_ONLINE as readonly string[]).includes("ingwebpay"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("ingwebpay"), true);
    assert.equal(tipIncasareOblio("ingwebpay"), "Card");
    assert.equal(modulDePlata("ingwebpay"), 1);
  });

  test("⚠ orice text care enumera procesatorii de card il numeste si pe el (Setari, casele de facturare, ghidul public)", () => {
    /*
     * Gasit la proba eGenius (07.12.2026): ghidul public spunea ca easybill, Factureaza.ro si Facturis inregistreaza
     * incasarea la plata cu cardul prin Netopia, ..., LibraPay, fara ING WebPay, desi o fac si pentru el
     * (`isCardPaymentMethod`). Orice rand care enumera procesatorii il numeste.
     */
    const enumerari: { cale: string; rand: string }[] = [];
    const cauta = (dosar: string): void => {
      for (const e of readdirSync(dosar, { withFileTypes: true })) {
        const cale = `${dosar}/${e.name}`;
        if (e.isDirectory()) cauta(cale);
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          for (const rand of readFileSync(cale, "utf8").split("\n")) {
            if (rand.includes("Netopia, Stripe, BT iPay")) enumerari.push({ cale, rand });
          }
        }
      }
    };
    cauta("src");
    assert.ok(enumerari.length >= 8, `numai ${enumerari.length} enumerari: s-a schimbat felul in care se scriu?`);
    assert.equal(isCardPaymentMethod("ingwebpay"), true);
    for (const { cale, rand } of enumerari) assert.ok(rand.includes("ING WebPay"), `${cale}: ${rand.trim().slice(0, 100)}`);
  });

  test("⚠ gata de incasat doar cu utilizator si parola, pornita, si cu datele de acces NEREFUZATE de banca", () => {
    assert.equal(processorReadiness({ ingwebpay_config: CFG_GATA }).ingwebpay, true);
    for (const camp of ["username", "password"] as const) {
      assert.equal(processorReadiness({ ingwebpay_config: { ...CFG_GATA, [camp]: "" } }).ingwebpay, false, camp);
    }
    assert.equal(processorReadiness({ ingwebpay_config: { ...CFG_GATA, enabled: false } }).ingwebpay, false);
    assert.equal(processorReadiness({}).ingwebpay, false);
    /* Intrerupatorul: dupa un refuz al bancii, metoda dispare de la comanda pana cand omul scrie datele din nou. */
    const oprita = { ...CFG_GATA, acces_refuzat_la: "2026-12-06T10:00:00.000Z" };
    assert.equal(processorReadiness({ ingwebpay_config: oprita }).ingwebpay, false);
    assert.equal(ingwebpayGata(oprita), false);
  });

  test("se ofera si comenzilor internationale si pe firma (card in lei, ca ceilalti procesatori de card)", () => {
    const m = metodeLaComanda([{ type: "ingwebpay" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
    assert.equal(MONEDA_INGWEBPAY, "RON");
    assert.equal(COD_MONEDA_INGWEBPAY, "946");
  });

  test("⚠ configurarea NU are „titlu afisat”: eticheta de la comanda se schimba numai din Setari, Metode de plata", () => {
    assert.ok(!("title" in INGWEBPAY_CONFIG_IMPLICITA));
    assert.equal(INGWEBPAY_TITLU_IMPLICIT, PAYMENT_METHOD_DEFAULT_LABELS.ingwebpay);
    const panou = viu(PANOU_CONFIG);
    assert.ok(!/cfg\.title|"title"/.test(panou), "panoul are iar un camp de titlu");
    assert.ok(panou.includes('href="/dashboard/settings?sectiune=plati"'), "panoul nu mai trimite la Metode de plata");
  });

  test("⚠ adresele bancii sunt cele din ghid, iar clientul ING stie exact trei servicii (niciunul nu muta bani inapoi)", () => {
    assert.equal(INGWEBPAY_API_REAL, "https://securepay.ing.ro/mpi/rest");
    assert.equal(INGWEBPAY_API_TEST, "https://securepay-uat.ing.ro/mpi_uat/rest");
    assert.equal(adresaApiIngwebpay(false), INGWEBPAY_API_REAL);
    assert.equal(adresaApiIngwebpay(true), INGWEBPAY_API_TEST);
    assert.equal(SESIUNE_PLATA_ING_MS, 10 * 60_000);
    const c = viu(CLIENT_ING);
    assert.match(c, /type Serviciu = "register\.do" \| "getOrderStatus\.do" \| "getOrderStatusExtended\.do";/);
    const servicii = [...new Set([...c.matchAll(/\b([A-Za-z]+)\.do\b/g)].map((x) => x[1]))].sort();
    assert.deepEqual(servicii, ["getOrderStatus", "getOrderStatusExtended", "register"], "un serviciu nou la ING: daca muta bani, cere registru, cheie de idempotenta si fisa rescrisa");
    /* O singura cerere pe retea in tot clientul, fara redirectari urmate (datele de acces nu pleaca spre alta gazda). */
    assert.equal(deCateOri(c, "fetch("), 1);
    assert.match(c, /redirect: "manual"/);
    assert.match(c, /await fetch\(`\$\{adresaApiIngwebpay\(c\.sandbox\)\}\/\$\{serviciu\}`/);
  });

  test("⚠ clientul e trimis numai pe o pagina de plata a bancii (https, gazda de sub ing.ro)", () => {
    assert.equal(paginaDePlataEAIng("https://securepay.ing.ro/mpi/merchants/x/payment_ro.html?mdOrder=1"), true);
    assert.equal(paginaDePlataEAIng("https://securepay-uat.ing.ro/mpi_uat/merchants/x/payment_ro.html?mdOrder=1"), true);
    for (const rea of [
      "http://securepay.ing.ro/mpi/x", "https://securepay.ing.ro.exemplu.ro/x", "https://exemplu.ro/securepay.ing.ro", "https://ing.ro@exemplu.ro/x",
      "https://xing.ro/x", "javascript:alert(1)", "//securepay.ing.ro/x", "",
    ]) assert.equal(paginaDePlataEAIng(rea), false, rea);
    const inregistrare = intre(viu(CLIENT_ING), "export async function inregistreazaPlataIng", "export type RezultatStare");
    assert.ok(loc(inregistrare, "if (!paginaDePlataEAIng(citit.formUrl))", "inregistrare") < loc(inregistrare, 'return { fel: "creata", orderId: citit.orderId, formUrl: citit.formUrl };', "inregistrare"));
  });
});

describe("rutele publice, secretul, migratia", () => {
  test("poarta MFA lasa sa treaca pornirea si intoarcerea (vin de la cumparator); alte rute ING nu exista", () => {
    assert.equal(apiFaraPoarta("/api/ingwebpay/start"), true);
    assert.equal(apiFaraPoarta("/api/ingwebpay/intoarcere/1a2b3c4d-0000-4000-8000-000000000000"), true);
    assert.ok(existsSync(RUTA_START));
    assert.ok(existsSync(RUTA_INTOARCERE));
    /* ING nu trimite notificari: o ruta de notificare ar fi un capat public pe care nu-l cheama nimeni cinstit. */
    /* Singurul fisier de aici e proba portilor (ruleaza manuitoarele); orice alta intrare noua strica lista. */
    assert.deepEqual(readdirSync("src/app/api/ingwebpay").sort(), ["intoarcere", "portile-rutelor.test.ts", "start"]);
    assert.ok(existsSync(PORTILE_RUTELOR));
    assert.deepEqual(readdirSync("src/app/api/ingwebpay/start"), ["route.ts"]);
    assert.deepEqual(readdirSync("src/app/api/ingwebpay/intoarcere/[plata]"), ["route.ts"]);
    assert.deepEqual(readdirSync("src/app/api/ingwebpay/intoarcere"), ["[plata]"]);
  });

  test("⚠ secretul: acelasi nume in cod si in migratie, iar vederea se reface dupa el", () => {
    assert.deepEqual([...CAMPURI_SECRETE.ingwebpay_config], ["password"]);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("('ingwebpay_config', 'password')"), "parola nu se cripteaza in baza");
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''ingwebpay_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
    assert.match(m, /raise exception 'harta coloanelor din setari nu are forma asteptata/, "o harta cu alta forma ar trece in tacere");
  });

  test("⚠ platile: scrie numai serverul, coloanele se dau pe nume, iar id-ul de la ING e unic in toata platforma", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /alter table public\.ingwebpay_plati enable row level security;/);
    assert.match(m, /revoke all on table public\.ingwebpay_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.ingwebpay_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    const coloane = grant.split(",").map((c) => c.trim());
    /* Pagina de plata e doar a clientului, iar utilizatorul API nu are ce cauta in browser. */
    assert.ok(!coloane.includes("adresa_plata"), "`adresa_plata` se poate citi din browser");
    assert.ok(!coloane.includes("utilizator"), "`utilizator` se poate citi din browser");
    for (const c of ["stare", "status_ing", "motiv", "ing_order_id", "numar_ing", "suma_bani", "intors_bani", "depus_bani", "semnal", "istoric"]) assert.ok(coloane.includes(c), c);
    assert.ok(!/grant (insert|update|delete)[^;]*on table public\.ingwebpay_plati to (anon|authenticated)/.test(m), "browserul poate scrie plati");
    assert.match(m, /pune_regula_membri\('public\.ingwebpay_plati', 'select'/, "echipa magazinului nu-si vede platile");
    assert.match(m, /create unique index if not exists ingwebpay_plati_ing_order_idx\s+on public\.ingwebpay_plati \(ing_order_id\) where ing_order_id is not null;/);
    assert.match(m, /create unique index if not exists ingwebpay_plati_numar_trimis_idx\s+on public\.ingwebpay_plati \(business_id, mediu, numar_trimis\) where numar_trimis is not null;/);
    /* O singura plata in pregatire pe comanda: indexul desparte doua porniri sosite in aceeasi clipa. */
    assert.match(m, /create unique index if not exists ingwebpay_plati_in_pregatire_idx\s+on public\.ingwebpay_plati \(order_id\) where stare = 'creata';/);
    assert.ok(m.includes("check (suma_bani > 0)"));
    assert.ok(m.includes("check (status_ing is null or (status_ing >= 0 and status_ing <= 7))"));
    assert.ok(m.includes("intors_bani bigint default 0,"), "„nimic intors” nu mai e 0 din oficiu");
    /* Starile din baza sunt chiar cele din cod: una in plus ori in minus ar rupe o scriere, tacut. */
    const stari = /constraint ingwebpay_plati_stare_check check \(stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(stari.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_PLATA_INGWEBPAY].sort());
    const deschise = /create index if not exists ingwebpay_plati_deschise_idx\s+on public\.ingwebpay_plati \(updated_at\)\s+where stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(deschise.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_DESCHISE_INGWEBPAY].sort());
    assert.match(m, /^begin;$/m);
    assert.match(m, /^commit;$/m);
    assert.match(m, /notify pgrst, 'reload schema';\s*$/);
  });

  test("⚠ socoteala refuzurilor si cele doua functii sunt numai ale serverului", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /alter table public\.ingwebpay_refuzuri enable row level security;/);
    assert.match(m, /revoke all on table public\.ingwebpay_refuzuri from anon, authenticated;/);
    assert.ok(!/create policy [^;]* on public\.ingwebpay_refuzuri/.test(m), "socoteala refuzurilor are o regula pentru browser");
    assert.ok(!/pune_regula_membri\('public\.ingwebpay_refuzuri'/.test(m), "socoteala refuzurilor se vede din panou");
    assert.ok(!/grant [^;]* on table public\.ingwebpay_refuzuri to (anon|authenticated)/.test(m));
    for (const functie of ["ingwebpay_noteaza_refuz(uuid, text, text, text, boolean, text)", "ingwebpay_noteaza_primire(uuid, text, text, text)"]) {
      assert.ok(m.includes(`revoke all on function public.${functie} from public, anon, authenticated;`), functie);
      assert.ok(m.includes(`grant execute on function public.${functie} to service_role;`), functie);
    }
    assert.equal(deCateOri(m, "security definer\nset search_path = ''"), 2, "o functie `security definer` fara `search_path` gol");
    /* Intrerupatorul se pune numai pe ACELASI cont si pe ACEEASI versiune a datelor, si numai daca nu e deja pus. */
    const refuz = intre(m, "create or replace function public.ingwebpay_noteaza_refuz(", "comment on function public.ingwebpay_noteaza_refuz");
    for (const conditie of [
      "coalesce(s.ingwebpay_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')",
      "lower(btrim(coalesce(s.ingwebpay_config ->> 'username', ''))) = v_utilizator",
      "and coalesce(s.ingwebpay_config ->> 'acces_refuzat_la', '') = '';",
    ]) assert.ok(refuz.includes(conditie), conditie);
    /* Scrie direct in tabelul privat (nu prin vedere, care rescrie toate coloanele randului). */
    assert.ok(refuz.includes("update privat.store_settings s"));
    assert.ok(!/update public\.store_settings/.test(m));
    /* Primirea NU sterge intrerupatorul: il sterge numai salvarea unei parole primite de banca. */
    const primire = intre(m, "create or replace function public.ingwebpay_noteaza_primire(", "comment on function public.ingwebpay_noteaza_primire");
    assert.ok(primire.includes("and coalesce(s.ingwebpay_config ->> 'acces_refuzat_la', '') = ''"));
    assert.deepEqual(primire.match(/jsonb_build_object\([^)]*\)/g), ["jsonb_build_object('legatura_verificata', true)"], "primirea scrie si altceva decat bifa");
  });

  test("ING WebPay NU are operatii in registrul de operatii externe (nu trimite nimic care muta bani)", () => {
    assert.ok(!/ingwebpay/i.test(viu("src/lib/operatii/registru.ts")));
    assert.ok(!/operatii_externe/.test(readFileSync(MIGRATIE, "utf8")), "migratia atinge registrul");
  });

  test("⚠ migratia e in productie (08.12.2026): nu mai asteapta, iar schema de referinta si harta bazei o cuprind", () => {
    assert.ok(!existsSync("docs/plati/2027-03-02-ingwebpay.sql"), "a ramas o copie a migratiei in docs/plati");
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-03-02-ingwebpay\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.ingwebpay_plati ("), "tabelul platilor ING WebPay lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}ingwebpay_order_id text,?$/m, "`orders.ingwebpay_order_id` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(ingwebpay_config, '{password}'::text[]) AS ingwebpay_config"),
      "vederea setarilor nu decripteaza secretele ING WebPay");
    assert.ok(baseline.includes("    when 'ingwebpay_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
    assert.ok(baseline.includes("create table if not exists public.ingwebpay_refuzuri ("));
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.ingwebpay_noteaza_refuz("));
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.ingwebpay_noteaza_primire("));
    const harta = readFileSync("src/lib/acces/permisiuni-baza.ts", "utf8");
    assert.match(harta, /^ {2}ingwebpay_plati: \{ citeste: COMENZI_DIN_AFARA \},$/m, "membrii nu-si vad platile");
    assert.match(harta, /\bingwebpay_config: CHEI,/, "coloana setarilor nu e in harta codului");
    /* Antetul migratiei spune ordinea: baza inaintea codului. */
    assert.match(readFileSync(MIGRATIE, "utf8"), /S-A APLICAT INAINTE DE DEPLOY/);
  });
});

describe("⚠⚠ starea platii se afla numai intreband, iar comanda se marcheaza intr-un singur loc", () => {
  const server = viu(SERVER);

  test("intoarcerea clientului: GET si POST, mereu redirectare 303 fara cache, si NIMIC citit din adresa ori din corp", () => {
    const r = viu(RUTA_INTOARCERE);
    assert.match(r, /export async function GET/);
    assert.match(r, /export async function POST/);
    assert.match(r, /NextResponse\.redirect\(adresa, 303\)/);
    assert.match(r, /r\.headers\.set\("Cache-Control", "no-store, max-age=0"\)/);
    assert.equal(deCateOri(r, "NextResponse."), 1, "ruta raspunde si altfel decat prin redirectarea 303");
    /* Adresa o poate scrie oricine: plata se gaseste dupa id-ul NOSTRU din cale, iar restul nu se citeste. */
    assert.ok(!/searchParams|formData|request\.json|request\.text|request\.body|request\.headers/.test(r), "intoarcerea citeste ceva din cerere");
    assert.match(r, /if \(!UUID\.test\(idPlata \?\? ""\)\) return acasa\(\);/);
    /* Ruta e numai poarta: hotararea sta in modulul rulat in probe, care primeste DOAR id-ul platii, nu cererea. */
    assert.match(r, /const adresa = await undeMergeClientulIntorsDeLaIng\(createAdminClient\(\), idPlata\);\s*return adresa \? catre\(adresa\) : acasa\(\);/);
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return acasa();', "ruta de intoarcere") < loc(r, "createAdminClient()", "ruta de intoarcere"), "clientul de sistem se face inaintea portii");
    assert.ok(!/\.from\(|intreabaSiAplicaIngwebpay|logError/.test(r), "ruta de intoarcere hotaraste ea insasi");
    const m = viu(INTOARCERE);
    assert.match(m, /export async function undeMergeClientulIntorsDeLaIng\(admin: Admin, idPlata: string\): Promise<string \| null> \{/);
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|request|searchParams/.test(m), "modulul intoarcerii atinge cererea ori Next");
    assert.match(m, /intreabaSiAplicaIngwebpay\(admin, cfg, plata, "intoarcere"\)/);
    /* Nici ruta, nici modulul nu scriu nimic ele insele: tot ce se schimba trece prin regula din `server.ts`. */
    for (const cod of [r, m]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(cod), "intoarcerea scrie pe ocolite");
    }
  });

  test("⚠ cand starea nu se poate afla, omul merge pe pagina de confirmare, nu pe cea de esec (care il indeamna sa plateasca din nou)", () => {
    const r = viu(INTOARCERE);
    const nestiut = intre(r, 'if (r.fel !== "aplicata") {', 'if (r.stare === "platita"');
    assert.match(nestiut, /return reusita\(\);/);
    assert.ok(!/esuata\(/.test(nestiut), "un om care poate tocmai a platit e trimis pe pagina cu „Incearca din nou”");
    assert.match(r, /if \(r\.stare === "platita" \|\| r\.stare === "preautorizata" \|\| r\.stare === "in_curs"\) return reusita\(\);/);
    /* Fara slug nu exista pagina de confirmare (`//confirm` ar fi o gazda straina): se judeca INAINTE de a construi adresa. */
    assert.ok(loc(r, "if (eB || !biz?.slug || !plata.order_id) {", "intoarcere") < loc(r, "adreseleConfirmarii(biz.slug, plata.order_id)", "intoarcere"));
    /* O comanda deja platita nu mai cere o intrebare la banca. */
    assert.ok(loc(r, 'if (order.payment_status === "paid") return reusita();', "intoarcere") < loc(r, "intreabaSiAplicaIngwebpay(", "intoarcere"));
  });

  test("⚠⚠ UN SINGUR LOC marcheaza comanda platita: `faEfectul`, dupa regula pura, cu id-ul platii de la ING", () => {
    const toate = readdirSync("src/lib/ingwebpay").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    let aparitii = 0;
    for (const f of toate) aparitii += (viu(`src/lib/ingwebpay/${f}`).match(/finalizeazaPlataComenzii\(/g) ?? []).length;
    assert.equal(aparitii, 1, "comanda se marcheaza platita din mai multe locuri");
    for (const f of [ACTIUNI, RUTA_START, RUTA_INTOARCERE, CRON, PAGINA, RECONCILIERE, INTOARCERE]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(viu(f)), `${f} marcheaza plata pe ocolite`);
    }
    const f = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(f, "hotarasteBanii({", "faEfectul") < loc(f, "finalizeazaPlataComenzii(", "faEfectul"));
    assert.match(f, /if \(d\.fel === "marcheaza_platita"\) \{\s*if \(!o \|\| !plata\.ing_order_id\) return gata\("nimic"\);\s*const r = await finalizeazaPlataComenzii\(admin, \{ id: o\.id, businessId: o\.business_id \}, \{ ingwebpay_order_id: plata\.ing_order_id \}\);/);
    /* O marcare picata nu se inghite: intrebarea urmatoare o reia. */
    assert.match(f, /if \(r\.fel === "esuat"\) return \{ fel: "reincearca", mesaj: r\.error \};/);
    /* „Nu stim cat s-a intors” ajunge la regula ca `null`, nu ca 0; o pre-autorizare nu are ce intoarce. */
    assert.match(f, /intorsBani: stare === "platita" \? intors : 0,/);
    assert.match(server, /function intorsulDin\(plata: Pick<RandPlata, "intors_bani">\): number \| null \{/);
    /* Suma si moneda spuse de ING se verifica fata de ce am cerut NOI, nu fata de ce spune comanda acum. */
    assert.match(f, /sumaCerutaBani: Number\(plata\.suma_bani\),\s*monedaCeruta: COD_MONEDA_INGWEBPAY,/);
  });

  test("⚠ randul platii se scrie INAINTE de efecte, cu starea si `updated_at` citite in `WHERE`", () => {
    const f = intre(server, "export async function aplicaStareaIngwebpay", "type Semnal =");
    assert.match(f, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    assert.ok(loc(f, '.eq("updated_at", curenta.updated_at)', "aplicare") < loc(f, "return await faEfectul(", "aplicare"));
    /* Un raspuns despre ALTA plata nu atinge nimic. */
    assert.ok(loc(f, "const straina = altaPlata(plata, citita);", "aplicare") < loc(f, ".update({", "aplicare"));
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    assert.match(f, /if \(!laZi \|\| \(stare !== "platita" && stare !== "preautorizata"\)\) \{/);
    /* `faEfectul` are un singur apelant. */
    assert.equal(deCateOri(server, "faEfectul("), 2);
  });

  test("⚠ banii intorsi: regula comuna, numai pentru plata care a incasat comanda, iar motivul se spune O DATA", () => {
    assert.equal(deCateOri(server, "baniiSAuIntors("), 1);
    const f = intre(server, "async function spuneBaniiIntorsi", "export type RezultatIntrebare");
    assert.match(f, /const aComenzii = !!plata\.ing_order_id && o\.ingwebpay_order_id === plata\.ing_order_id;/);
    assert.ok(loc(f, "if (!aComenzii) {", "bani intorsi") < loc(f, "baniiSAuIntors(", "bani intorsi"), "banii intorsi ai unei plati in plus muta comanda");
    assert.match(f, /\{ actiune, furnizor: "ING WebPay" \}/);
    /* Un semnal se revendica (scriere conditionata) si abia apoi se spune. */
    const efect = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(efect, ".update({ semnal: deSpus })", "faEfectul") < loc(efect, "await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr)", "faEfectul"));
    assert.match(efect, /if \(luat && luat\.length > 0\) \{/);
    /* Niciun alt drum nu muta comanda la „rambursata”. */
    assert.ok(!/aplica_tranzitia_comenzii|payment_status: "refunded"/.test(server));
  });
});

describe("⚠⚠ o parola refuzata nu pleaca de doua ori", () => {
  const server = viu(SERVER);

  test("cine cheama banca e NUMARAT: pornirea, intrebarea si verificarea datelor, si nimeni altcineva", () => {
    const fisiere = [
      ...readdirSync("src/lib/ingwebpay").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `src/lib/ingwebpay/${f}`),
      ACTIUNI, RUTA_START, RUTA_INTOARCERE, CRON, PAGINA, PANOU_CONFIG, CASETA,
    ];
    const chemari: Record<string, number> = {};
    for (const f of fisiere) {
      const cod = viu(f).replace(/export async function \w+\(/g, "");
      for (const nume of ["inregistreazaPlataIng", "intreabaStareaLaIng", "verificaDateleDeAccesIng"]) {
        const n = deCateOri(cod, `${nume}(`);
        if (n > 0) chemari[`${f.split("/").pop()}::${nume}`] = n;
      }
    }
    assert.deepEqual(chemari, {
      "server.ts::inregistreazaPlataIng": 1,
      "server.ts::intreabaStareaLaIng": 2,
      "salvare.ts::verificaDateleDeAccesIng": 2,
    }, "a aparut un drum nou spre banca: trebuie sa treaca prin intrerupator si prin socoteala refuzurilor");
    /* Pagina, panoul si caseta nu ating clientul ING nici macar prin import. */
    for (const f of [PAGINA, PANOU_CONFIG, CASETA, ACTIUNI, RUTA_START, RUTA_INTOARCERE, CRON]) {
      assert.ok(!/ingwebpay\/client"/.test(viu(f)), `${f} importa clientul ING`);
    }
    /* Cronul si intoarcerea ajung la banca numai prin regula din `server.ts`. */
    for (const f of [RECONCILIERE, INTOARCERE]) assert.ok(!/from "\.\/client"/.test(viu(f)), `${f} importa clientul ING`);
  });

  test("⚠ orice intrebare trece prin ACEEASI poarta (`piedicaIntrebariiIng`), inaintea cererii", () => {
    assert.match(server, /export function configPotrivita\(cfg: IngwebpayConfig, plata: Pick<RandPlata, "mediu" \| "utilizator">\): boolean \{\s*return piedicaIntrebariiIng\(cfg, plata\) === null;\s*\}/);
    const f = intre(server, "export async function intreabaSiAplicaIngwebpay", "export type RezultatPaza");
    assert.ok(loc(f, "if (!configPotrivita(cfg, plata)) {", "intrebare") < loc(f, "intreabaStareaLaIng(", "intrebare"));
    /* Refuzul de acces pune intrerupatorul chiar aici, oricine ar fi intrebat. */
    assert.match(f, /if \(r\.deAcces\) \{\s*await noteazaAccesulRefuzatIng\(admin, cfg, \{/);
    /* Iar intrerupatorul marcheaza configurarea din mana apelantului PE LOC, inaintea oricarei scrieri in baza. */
    const nota = intre(server, "export async function noteazaAccesulRefuzatIng", "export async function noteazaVerificareaNeprimitaIng");
    assert.ok(loc(nota, "cfg.acces_refuzat_la = new Date().toISOString();", "nota de refuz") < loc(nota, "await numaraRefuzulIng(", "nota de refuz"));
    const piedica = intre(viu("src/lib/ingwebpay/config.ts"), "export function piedicaIntrebariiIng", "export type CampIngwebpay");
    assert.match(piedica, /if \(cfg\.acces_refuzat_la\) return "acces_refuzat";/);
    assert.match(piedica, /if \(!areParolaInClar\(cfg\)\) return "parola_necitita";/);
  });

  test("⚠ pornirea: cu intrerupatorul pus nu pleaca nimic, iar dupa un refuz de acces nu mai urmeaza nicio cerere", () => {
    const f = intre(server, "export async function pornestePlataIngwebpay", "function vesteaDeConfigurare");
    const intaiaIntrebare = loc(f, "intreabaStareaLaIng(", "pornire");
    const inregistrare = loc(f, "inregistreazaPlataIng(", "pornire");
    assert.ok(loc(f, "if (!ingwebpayGata(raw))", "pornire") < intaiaIntrebare);
    assert.ok(loc(f, "if (!ingwebpayPoateChema(raw)) {", "pornire") < intaiaIntrebare, "o parola nedecriptata ar pleca la banca");
    assert.ok(intaiaIntrebare < inregistrare, "plata noua se inregistreaza inaintea intrebarii despre cele vechi");
    /* Se intreaba numai platile care trec de poarta. */
    assert.match(f, /const deschise = lista\.filter\(\(x\) => \(x\.stare === "trimisa" \|\| x\.stare === "in_curs"\) && !!x\.ing_order_id && configPotrivita\(cfg, x\)\);/);
    /* Refuz de acces la intrebare: se noteaza si se IESE (nici celelalte plati, nici inregistrarea). */
    assert.match(f, /if \(r\.fel === "refuz" && r\.deAcces\) \{\s*await noteazaAccesulRefuzatIng\(admin, cfg, \{[^}]*\}\);\s*return \{ ok: false, status: 502, mesaj: NEPORNITA \};\s*\}/);
    /* Refuz la inregistrare: intrerupatorul, apoi nimic. */
    const dupaInregistrare = f.slice(inregistrare);
    assert.match(dupaInregistrare, /if \(r\.fel === "refuz" && refuzulOpresteAccesulIng\(r\.motiv\)\) \{\s*await noteazaAccesulRefuzatIng\(admin, cfg, \{/);
    assert.equal(deCateOri(dupaInregistrare, "inregistreazaPlataIng("), 1);
    assert.ok(!/intreabaStareaLaIng\(/.test(dupaInregistrare), "dupa inregistrare se mai intreaba ceva la banca");
  });

  test("⚠ clientul ING: dupa un refuz ori un „nu stim” la intrebarea simpla, cea extinsa nu se mai pune", () => {
    const f = intre(viu(CLIENT_ING), "export async function intreabaStareaLaIng", "export type RezultatVerificare");
    const extinsa = loc(f, 'cereStarea(c, "getOrderStatusExtended.do"', "intrebare");
    for (const iesire of [
      'if (simpla.fel === "negasita") return simpla;',
      'if (simpla.fel === "refuz") return refuz(simpla);',
      'if (simpla.fel === "necunoscut") return simpla;',
      "if (!cereDetaliiIng(simpla.stare.status)) return simpla;",
    ]) assert.ok(loc(f, iesire, "intrebare") < extinsa, iesire);
    /* Lipsa detaliilor nu strica raspunsul simplu si nu e judecata ca refuz al datelor de acces. */
    assert.match(f, /if \(extinsa\.fel !== "stare"\) return simpla;/);
    /* Verificarea datelor de acces e o singura cerere, la serviciul simplu. */
    const verificare = viu(CLIENT_ING).slice(viu(CLIENT_ING).indexOf("export async function verificaDateleDeAccesIng"));
    assert.equal(deCateOri(verificare, "cereStarea("), 1);
    assert.match(verificare, /cereStarea\(c, "getOrderStatus\.do", id\)/);
  });

  test("⚠ rezultatul lui „Verifică legătura” se spune si printr-un toast: cardul se monteaza din nou cand starea salvata se schimba", () => {
    const pagina = viu(PAGINA);
    /* Cheia de montare tine starea datelor de acces: de aici vine remontarea. */
    assert.match(pagina, /JSON\.stringify\(\[initial, stare\.accesRefuzatLa, stare\.legaturaVerificata\]\)/);
    assert.match(pagina, /<IngwebpayConfigClient key=\{versiune\}/);
    const verifica = intre(viu(PANOU_CONFIG), "function verifica(", "function deconecteaza(");
    assert.match(verifica, /if \(r\.fel === "buna"\) toast\.success\("ING WebPay a primit datele de acces salvate\."\);/);
    assert.match(verifica, /else toast\.error\("ING WebPay a refuzat datele de acces salvate\.[^"]+"/);
    /* Toastul vine inaintea reincarcarii, in aceeasi ramura. */
    assert.ok(verifica.indexOf("toast.success(") < verifica.indexOf("router.refresh()"));
  });

  test("⚠ salvarea si „Verifică legătura”: cate o singura cerere, dupa socoteala refuzurilor si dupa confirmarea omului", () => {
    const s = viu(SALVARE);
    const salvare = intre(s, "export async function salveazaIngwebpay", "export async function verificaLegaturaSalvataIng");
    const verificare = s.slice(s.indexOf("export async function verificaLegaturaSalvataIng"));
    assert.equal(VERIFICARI_ING_FARA_CONFIRMARE, 2);
    for (const [nume, f] of [["salvare", salvare], ["verificare", verificare]] as const) {
      assert.equal(deCateOri(f, "verificaDateleDeAccesIng("), 1, nume);
      const cerere = loc(f, "verificaDateleDeAccesIng(", nume);
      assert.ok(loc(f, "if (numarate === null) return", nume) < cerere, `${nume}: fara socoteala citita se trimite totusi`);
      assert.ok(loc(f, "if (cereConfirmareIng(refuzuri) && optiuni.confirmat !== true) {", nume) < cerere, `${nume}: confirmarea vine dupa cerere`);
      assert.ok(loc(f, "ingwebpay-verificare:${businessId}", nume) < cerere, `${nume}: plafonul pe ora vine dupa cerere`);
    }
    /* Salvarea care schimba doar comutatoarele nu trimite nimic. */
    assert.ok(loc(salvare, 'if (plan.fel === "comutatoare") {', "salvare") < loc(salvare, "verificaDateleDeAccesIng(", "salvare"));
    assert.match(intre(salvare, 'if (plan.fel === "comutatoare") {', "const date = plan.date;"), /return \{\s*success: true, verificata: null,/);
    /* Datele refuzate nu se mai trimit nici din butonul de verificare. */
    assert.ok(loc(verificare, "if (cfg.acces_refuzat_la) {", "verificare") < loc(verificare, "verificaDateleDeAccesIng(", "verificare"));
    /* Un refuz dovedit nu salveaza nimic din formular. */
    const refuzate = intre(salvare, 'if (v.fel === "credentiale") {', "if (v.fel === \"necunoscut\" && v.faraRaspuns) {");
    assert.ok(!/scrieSiReciteste\(/.test(refuzate), "o parola refuzata de banca se salveaza");
    assert.match(refuzate, /success: false, fel: "refuzate"/);
  });

  test("⚠ cronul: o plata a unui magazin cu datele refuzate ori schimbate nu se intreaba, pe niciuna dintre treceri", () => {
    const c = viu(RECONCILIERE);
    assert.equal(deCateOri(c, "if (!cfg || !configPotrivita(cfg, p)) {"), 2);
    const primele = intre(c, "for (const p of deIntrebat) {", "sarite += laRand - deIntrebat.length;");
    assert.ok(loc(primele, "if (!cfg || !configPotrivita(cfg, p)) {", "trecerile 1-3") < loc(primele, 'intreabaSiAplicaIngwebpay(admin, cfg, p, "cron")', "trecerile 1-3"));
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "if (sarite > 0)");
    assert.ok(loc(paza, "if (!cfg || !configPotrivita(cfg, p)) {", "paza") < loc(paza, 'verificaBaniiIntorsiIngwebpay(admin, cfg, p, "cron")', "paza"));
    /* O configurare pe magazin pentru toata rularea: marcata pe loc la primul refuz, opreste si restul platilor lui. */
    assert.match(c, /const configuri = new Map<string, IngwebpayConfig \| null>\(\);/);
  });

  test("⚠ deschiderea paginii de configurare nu trimite nimic la ING", () => {
    const p = viu(PAGINA);
    assert.ok(!/ingwebpay\/(client|salvare|server|din-panou)"/.test(p), "pagina importa ceva care poate chema banca");
    assert.ok(!/\bfetch\(/.test(p));
    /* Din baza doar citeste (`.update(` de pe amprenta paginii e al lui `createHash`, nu al bazei). */
    const operatii = [...p.matchAll(/\.from\("[a-z_]+"\)\s*\.(\w+)\(/g)].map((x) => x[1]);
    assert.ok(operatii.length >= 3, `citiri gasite: ${operatii.length}`);
    assert.deepEqual([...new Set(operatii)], ["select"], "pagina scrie in baza la deschidere");
    assert.ok(!/\.rpc\(/.test(p), "pagina cheama o functie a bazei la deschidere");
  });
});

describe("pornirea platii", () => {
  const f = intre(viu(SERVER), "export async function pornestePlataIngwebpay", "function vesteaDeConfigurare");

  test("⚠ plafonul durabil se consuma abia dupa ce stim ca comanda exista, iar comanda platita ori anulata nu porneste nimic", () => {
    assert.ok(loc(f, "if (!order) return", "pornire") < loc(f, "consumaLimita(`pay-start:${order.id}`", "pornire"));
    const primaPlata = loc(f, '.from("ingwebpay_plati")', "pornire");
    for (const garda of [
      'if (order.payment_method !== "ingwebpay")',
      'if (order.payment_status === "paid" || order.payment_status === "refunded") {',
      'if (order.status === "cancelled" || order.status === "refunded")',
      "if (!ingwebpayGata(raw))",
      "if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0)",
    ]) assert.ok(loc(f, garda, "pornire") < primaPlata, garda);
    assert.match(f, /\.eq\("id", p\.orderId\)\.eq\("business_id", p\.businessId\)/, "comanda nu se cauta in magazinul din cerere");
  });

  test("⚠⚠ o plata facuta ori pre-autorizata opreste alta, iar platile deschise se INTREABA inaintea uneia noi", () => {
    const iFacuta = loc(f, 'if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();', "pornire");
    const iIntrebare = loc(f, "intreabaStareaLaIng(", "pornire");
    const iScriere = loc(f, ".insert({", "pornire");
    assert.ok(iFacuta < iIntrebare && iIntrebare < iScriere);
    /* Fara raspuns despre o plata deschisa nu se porneste alta (cel mult o zi), afara de pagina ei inca vie. */
    assert.match(f, /if \(!a \|\| a\.fel !== "aplicata"\) \{\s*if \(refolosibila\) return \{ ok: true, adresa: x\.adresa_plata! \};\s*if \(varsta < NESTIUTA_OPRESTE_MS\) return \{ ok: false, status: 503, mesaj: NEVERIFICATA \};/);
    /* Pagina se refoloseste numai pe aceeasi suma si cat mai are de trait. */
    assert.match(f, /const refolosibila = Number\(x\.suma_bani\) === sumaBani && !!x\.adresa_plata\s*&& !!x\.valabila_pana && Date\.parse\(x\.valabila_pana\) - MARJA_REFOLOSIRE_MS > Date\.now\(\);/);
    /* In mijlocul verificarii 3-D Secure nu se porneste o a doua plata. */
    assert.match(f, /if \(a\.stare === "in_curs" && varsta < TREI_D_SECURE_MS\) return \{ ok: false, status: 409, mesaj: IN_VERIFICARE \};/);
  });

  test("⚠ randul se scrie INAINTEA apelului, iar legatura cu plata de la ING inainte ca omul sa fie trimis la plata", () => {
    const iRand = loc(f, 'stare: "creata",', "pornire");
    const iApel = loc(f, "inregistreazaPlataIng(", "pornire");
    const iLegatura = loc(f, "ing_order_id: r.orderId,", "pornire");
    const iTrimis = loc(f, "return { ok: true, adresa: r.formUrl };", "pornire");
    assert.ok(iRand < iApel && iApel < iLegatura && iLegatura < iTrimis);
    assert.match(f, /\.eq\("id", plata\.id\)\.eq\("stare", "creata"\)\s*\.select\("id"\);\s*if \(error \|\| !scrise \|\| scrise\.length === 0\) \{/);
    /* Un numar de comanda deja folosit (indexul unic) se trage din nou; alta eroare opreste pornirea. */
    assert.match(f, /error\.code !== "23505"/);
    /* Ruta intoarce adresa sub numele citit de vitrina (`redirectUrl`). */
    assert.match(viu(RUTA_START), /if \(r\.ok\) return NextResponse\.json\(\{ redirectUrl: r\.adresa \}\);/);
    assert.match(viu(RUTA_START), /pornestePlataIngwebpay\(createAdminClient\(\), \{ orderId, businessId \}\)/);
  });

  test("pagina de confirmare ofera reincercarea si pentru ING WebPay", () => {
    assert.match(readFileSync("src/app/(public)/[slug]/confirm/page.tsx", "utf8"), /PROCESATORI_CU_REINCERCARE[^\n]*"ingwebpay"/);
  });

  test("⚠ „Incearca din nou” nu porneste doua plati din doua apasari sosite in aceeasi clipa: paza e un ref, schimbat pe loc", () => {
    const b = viu("src/components/storefront/ReincearcaPlata.tsx");
    assert.match(b, /const inLucru = useRef\(false\);/);
    /* Primul lucru din functie: verifica si ridica paza, inainte de orice `await` si de orice schimbare de stare. */
    assert.match(b, /async function reincearca\(\) \{\s*if \(inLucru\.current\) return;\s*inLucru\.current = true;\s*setSeLucreaza\(true\);/);
    /* Paza coboara numai pe ramura de esec (dupa mesaj); la reusita pagina pleaca, iar butonul ramane oprit. */
    assert.equal(b.split("inLucru.current = false;").length - 1, 1);
    assert.match(b, /window\.location\.href = adresa;\s*return;/);
    assert.ok(b.indexOf("window.location.href = adresa;") < b.indexOf("inLucru.current = false;"));
    /* Starea singura nu mai pazeste nimic (ar vedea aceeasi valoare veche in amandoua apasarile). */
    assert.ok(!/if \(seLucreaza\) return;/.test(b));
  });
});

describe("cronul", () => {
  /* Trecerile stau in modulul rulat in probe (`reconciliere.test.ts`); ruta e numai poarta. */
  const c = viu(RECONCILIERE);
  const ruta = viu(CRON);

  test("e programat din zece in zece minute, cere secretul de cron si nu tace cand citirea pica", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    const cron = vercel.crons.find((x) => x.path === "/api/cron/ingwebpay-reconciliere");
    assert.ok(cron, "cronul nu e programat");
    assert.equal(cron!.schedule, "9,19,29,39,49,59 * * * *");
    /* Ruta: secretul, clientul de sistem, bugetul rularii si statusul raspunsului. Nimic altceva. */
    assert.match(ruta, /if \(!verificaCron\(req\)\) \{\s*return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\);/);
    assert.ok(
      loc(ruta, "if (!verificaCron(req)) {", "ruta cronului") < loc(ruta, "reconciliazaIngwebpay(createAdminClient(), { bugetMs: BUGET_MS })", "ruta cronului"),
      "cronul ruleaza inaintea portii",
    );
    assert.match(ruta, /export const maxDuration = 120;\s*const BUGET_MS = maxDuration \* 1000 - 55_000;/);
    assert.match(ruta, /return NextResponse\.json\(r, \{ status: r\.ok \? 200 : 503 \}\);/);
    assert.ok(!/\.from\(|intreabaSiAplicaIngwebpay|verificaBaniiIntorsiIngwebpay|inchidePlataDeschisaIngwebpay|logError/.test(ruta), "ruta cronului hotaraste ea insasi");
    /* Modulul: fara Next si fara sa-si faca singur clientul de sistem; citirea picata nu arata ca „nimic de facut”. */
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|verificaCron/.test(c), "modulul reconcilierii atinge Next ori isi face singur clientul");
    assert.match(c, /export async function reconciliazaIngwebpay\(admin: Admin, optiuni: \{ bugetMs: number \}\): Promise<RezultatReconciliere> \{\s*const inceput = Date\.now\(\);\s*const termen = inceput \+ optiuni\.bugetMs;/);
    assert.match(c, /if \(eCitire\) \{\s*await logError\(\{ action: ACTIUNE, .*severity: "critical" \}\);\s*return \{ ok: false, error: "citire esuata" \};/);
    for (const trecere of [
      'intreabaSiAplicaIngwebpay(admin, cfg, p, "cron")', 'verificaBaniiIntorsiIngwebpay(admin, cfg, p, "cron")',
      "inchidePlataDeschisaIngwebpay(admin, p,", "spuneCaIngNuRaspunde(admin, businessId,",
    ]) assert.ok(c.includes(trecere), trecere);
  });

  test("⚠⚠ o plata deschisa NU se inchide fara un raspuns al bancii", () => {
    /* Doua inchideri, si atat: plata care n-a ajuns niciodata la ING, si plata despre care ING a raspuns ca n-o cunoaste. */
    assert.equal(deCateOri(c, "inchidePlataDeschisaIngwebpay("), 2);
    assert.match(c, /if \(!p\.ing_order_id\) \{\s*if \(p\.stare === "creata" && varsta > CREATA_UITATA_MS\s*&& await inchidePlataDeschisaIngwebpay\(admin, p, "eroare",/);
    assert.match(c, /if \(r\.fel === "negasita"\) \{\s*taceri\.raspunde\(p\.mediu\);\s*if \(deschisa && sesiuneaAMurit\(p\) && await inchidePlataDeschisaIngwebpay\(admin, p, "expirata", MOTIV_NECUNOSCUTA_LA_ING\)\) \{/);
    /* Cronul nu scrie el insusi starea unei plati: numai locul din rand. */
    const scrieri = [...c.matchAll(/\.update\(\{([^}]*)\}\)/g)].map((x) => x[1].trim().split(":")[0]);
    assert.deepEqual([...new Set(scrieri)], ["interogata_la"], "cronul scrie altceva decat locul din rand");
    /* Comerciantul afla cand despre o plata nu s-a putut afla nimic de sase ore. */
    assert.match(c, /const FARA_RASPUNS_DE_SPUS_MS = 6 \* ORA;/);
    assert.match(c, /inceput - Date\.parse\(p\.created_at\) > FARA_RASPUNS_DE_SPUS_MS\);/);
  });

  test("⚠ paza banilor intorsi: toate platile incasate din ultimele 120 de zile, iar o intrebare picata nu e „nimic intors”", () => {
    assert.match(c, /const ZILE_PAZA = 120;/);
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "if (sarite > 0)");
    assert.match(paza, /if \(intoarsaToata\(p\)\) \{ await amana\(p\.id, \(ZILE_PAZA \+ 1\) \* ZI\); continue; \}/);
    assert.match(paza, /if \(r\.fel !== "ok"\) \{[\s\S]*?await amana\(p\.id, PAZA_REIA_MS\);\s*continue;\s*\}/);
    /* Abia dupa un raspuns bun plata isi ia pauza ei obisnuita (ultima amanare din bucla). */
    assert.ok(loc(paza, 'if (r.fel !== "ok") {', "paza") < paza.lastIndexOf("await amana(p.id, cadenta);"));
    /* Platile incasate si nemarcate se aleg IN BAZA, cu banii neintorsi. */
    assert.match(c, /\.eq\("stare", "platita"\)\s*\.eq\("intors_bani", 0\)/);
    /* Cand banca tace, restul raman pentru rularea urmatoare. */
    assert.match(c, /const gata = \(p: Pick<RandPlata, "mediu">\) => Date\.now\(\) > termen \|\| taceri\.oprit\(p\.mediu\);/);
  });

  test("⚠⚠ tacerile bancii se numara PE MEDIU: mediul de test cazut nu opreste intrebarile despre platile reale", () => {
    assert.match(c, /const taceri = socotealaTacerilorIng\(\);/);
    /* Amandoua buclele intreaba poarta cu plata in mana (deci cu mediul ei), nu una pe toata rularea. */
    assert.equal(deCateOri(c, "if (gata(p)) { sarite++; continue; }"), 2);
    assert.ok(!c.includes("gata()"), "a ramas o poarta fara mediu");
    /* Fiecare tacere si fiecare raspuns se noteaza pe mediul platii intrebate. */
    assert.equal(deCateOri(c, "taceri.tace(p.mediu)"), 2);
    assert.equal(deCateOri(c, "taceri.raspunde(p.mediu)"), 5);
    assert.ok(!/taceri\s*(= 0|\+\+|>=)/.test(c), "a ramas o socoteala comuna a tacerilor");
    assert.ok(!c.includes("TACERI_LA_RAND"), "pragul sta in regula pura (`stari.ts`), nu in cron");
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `ingwebpay_config` pe AMBELE drumuri (altfel orice comanda ING e refuzata)", () => {
    const o = viu("src/lib/actions/order.actions.ts");
    assert.equal((o.match(/librapay_config, ingwebpay_config/g) ?? []).length, 2);
  });

  test("Setarile, vitrina si paginile citesc `ingwebpay_config` (altfel ING WebPay pare „neconfigurat”)", () => {
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /ingwebpay_config/, f);
    }
  });

  test("cardul ING WebPay e livrat in pagina Integrari (nu „in curand”), duce la configurare si are ghid", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/ing\.webp", id: "ingwebpay" \}/);
    assert.ok(!/ing\.webp", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "ingwebpay" \? "\/dashboard\/features\/ingwebpay"/);
    assert.match(pagina, /integration\.id === "ingwebpay" \? ingwebpayActive/);
    assert.match(pagina, /ingwebpayActive = ingwebpayGata\(settings\?\.ingwebpay_config\);/);
    for (const fisier of ["public/integrations/ing.webp", "public/integrations/ing-mic.webp", PAGINA]) assert.ok(existsSync(fisier), fisier);
    assert.deepEqual(GHIDURI_INTEGRARI.ingwebpay, ["plati-si-facturare", "cum-conectezi-ing-webpay"]);
  });

  test("⚠ pagina de configurare nu coboara parola in browser, iar managerul de parole nu o completeaza", () => {
    const p = viu(PAGINA);
    assert.match(p, /mascheazaConfig\("ingwebpay_config", settings\?\.ingwebpay_config \?\? null\)/);
    assert.match(p, /getCachedBusinessWithSettings\(user\.id, "integrari\.vede"\)/);
    const c = viu(PANOU_CONFIG);
    assert.match(c, /id="ingwebpay-parola" type="password"/);
    assert.match(c, /autoComplete="new-password"/, "managerul de parole ar completa parola");
    /* Parola pleaca la server numai daca omul a scris una; goala inseamna „pastreaz-o pe cea salvata”. */
    assert.match(c, /password: "" \}\), \[initialConfig\]\)/);
    /* Confirmarile sunt dialoguri ale paginii, cu textul serverului: nu `window.confirm`, care se apasa din reflex. */
    assert.ok(!/window\.confirm|\bconfirm\(|\balert\(/.test(c));
    /* Butonul de verificare nu apare cu datele refuzate. */
    assert.match(c, /configurat && !refuzate/);
    /*
     * ⚠ Niciun `maxLength` pe campurile datelor de acces (proba in browser, 06.12.2026): browserul ar taia pe tacute
     * un text lipit prea lung, iar ce ramane ar pleca la ING drept parola ori utilizator (o incercare din cele trei).
     * Lungimea o judeca serverul (`gresealaConfigIngwebpay`), care o spune in cuvinte si nu trimite nimic.
     */
    for (const camp of ["ingwebpay-utilizator", "ingwebpay-parola"]) {
      const eticheta = c.slice(c.indexOf(`<Input id="${camp}"`), c.indexOf("/>", c.indexOf(`<Input id="${camp}"`)));
      assert.ok(eticheta.length > 20, camp);
      assert.ok(!/maxLength/.test(eticheta), `${camp}: maxLength taie pe tacute`);
    }
  });

  test("⚠ forma parolei scrise acum e cea din ghid, iar textele spun ca nimic nu a plecat la banca", () => {
    const cfg = viu("src/lib/ingwebpay/config.ts");
    assert.match(cfg, /export const PAROLA_ING_MINIM = 8;/);
    assert.match(cfg, /export const PAROLA_ING_MAXIM = 30;/);
    /* Trei texte, toate cu aceeasi incheiere: omul trebuie sa stie ca nu a consumat o incercare. */
    assert.equal((cfg.match(/Nu am trimis nimic la ING\./g) ?? []).length, 3);
    /* Regula larga, pentru o parola deja salvata, ramane: cea noua nu intra in `ingwebpayGata`. */
    const gata = cfg.slice(cfg.indexOf("export function ingwebpayGata"), cfg.indexOf("export function ingwebpayPoateChema"));
    assert.ok(gata.length > 100);
    assert.ok(!/PAROLA_ING_MINIM|PAROLA_ING_MAXIM/.test(gata));
  });

  test("⚠ actiunile panoului: numai poarta; fiecare isi verifica omul, iar urmele poarta numele integrarii", () => {
    const a = viu(ACTIUNI);
    assert.match(a, /const \{ magazinulMeuSauNimic \} = poartaIntegrarii\("ING WebPay"\);/);
    assert.deepEqual(
      [...a.matchAll(/^export async function (\w+)/gm)].map((x) => x[1]).sort(),
      ["deconecteazaIngwebpay", "platileIngwebpayAleComenzii", "salveazaConfigIngwebpay", "verificaLegaturaIngwebpay", "verificaPlataIngwebpay"],
      "o actiune noua: daca muta bani, cere registru, cheie de idempotenta si fisa rescrisa",
    );
    const salvare = intre(a, "export async function salveazaConfigIngwebpay", "export async function verificaLegaturaIngwebpay");
    assert.match(salvare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.match(salvare, /salveazaIngwebpay\(createAdminClient\(\), businessId, input, \{ confirmat: confirmat === true, userId: om\.userId \}\)/);
    /* „Verifică legătura” e o scriere (bifeaza ori opreste): cere dreptul de a administra, nu doar de a vedea. */
    const verificare = intre(a, "export async function verificaLegaturaIngwebpay", "export type RezultatDeconectareIng");
    assert.match(verificare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.match(verificare, /verificaLegaturaSalvataIng\(createAdminClient\(\), businessId, \{ confirmat: confirmat === true, userId: om\.userId \}\)/);
    const plati = intre(a, "export async function platileIngwebpayAleComenzii", "export async function verificaPlataIngwebpay");
    assert.match(plati, /magazinulOmului\(VEDE_COMENZI_DIN_AFARA, businessId\)/);
    /* „Verifică la ING” poate marca o comanda platita: dreptul se cere pe magazinul COMENZII, nu pe unul din cerere. */
    const verificaPlata = a.slice(a.indexOf("export async function verificaPlataIngwebpay"));
    assert.match(verificaPlata, /magazinulMeuSauNimic\(supabase, user\.id, order\.business_id, "comenzi\.editeaza", "id, slug"\)/);
    assert.match(verificaPlata, /verificaPlataIngwebpayDinPanou\(admin, \{ businessId: order\.business_id, orderId: order\.id, idPlata: String\(idPlata \?\? ""\) \}\)/);
    /* ⚠ Poarta sta INAINTEA intrebarii: fara om ori fara drept pe magazinul comenzii nu pleaca nimic la banca. */
    const intrebare = loc(verificaPlata, "verificaPlataIngwebpayDinPanou(admin,", "verificaPlataIngwebpay");
    for (const garda of [
      'if (!user) return { success: false, error: "Neautorizat" };',
      'if (!order) return { success: false, error: "Comanda nu există" };',
      'if (!biz) return { success: false, error: "Acces interzis" };',
    ]) assert.ok(loc(verificaPlata, garda, "verificaPlataIngwebpay") < intrebare, garda);
    /* La fel in poarta comuna a celorlalte actiuni, si fiecare se opreste la ea inainte sa faca ceva. */
    const poarta = intre(a, "async function magazinulOmului", "function reimprospateazaIntegrarea");
    assert.ok(poarta.includes('if (!user) return { ok: false, error: "Neautorizat" };'));
    assert.ok(poarta.includes('if (!biz) return { ok: false, error: "Acces interzis" };'));
    for (const [nume, f, lucru] of [
      ["salvare", salvare, "salveazaIngwebpay("], ["verificare", verificare, "verificaLegaturaSalvataIng("], ["plati", plati, "platileIngwebpayPentruPanou("],
    ] as const) assert.ok(loc(f, "if (!om.ok) return", nume) < loc(f, lucru, nume), `${nume}: lucreaza inaintea portii`);
    /* O singura scriere in tot fisierul: stergerea configurarii la deconectare. */
    assert.deepEqual(a.match(/\.update\([^)]*\)|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/g), [".update({ ingwebpay_config: null })"]);
  });

  test("⚠⚠ deconectarea cu plati in drum cere confirmare, iar daca nu se pot numara nu se sterge nimic", () => {
    const a = viu(ACTIUNI);
    const f = intre(a, "export async function deconecteazaIngwebpay", "export async function platileIngwebpayAleComenzii");
    assert.match(f, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.ok(loc(f, "if (!om.ok) return", "deconectare") < loc(f, "platiInDrumIngwebpay(", "deconectare"), "deconectarea lucreaza inaintea portii");
    const stergere = loc(f, ".update({ ingwebpay_config: null })", "deconectare");
    assert.ok(loc(f, "if (confirmat !== true) {", "deconectare") < stergere);
    assert.ok(loc(f, "if (inDrum === null) return { success: false,", "deconectare") < stergere);
    assert.ok(loc(f, 'if (inDrum > 0) return { success: false, fel: "confirmare", inDrum, error: intrebareaDeconectariiIng(inDrum) };', "deconectare") < stergere);
    /* Se numara aceleasi stari si aceeasi fereastra in care cronul mai intreaba. */
    const numarare = viu(DIN_PANOU).slice(viu(DIN_PANOU).indexOf("export async function platiInDrumIngwebpay"));
    assert.match(numarare, /\.in\("stare", \[\.\.\.STARI_DESCHISE_INGWEBPAY\]\)/);
    assert.match(numarare, /ZILE_PLATA_DESCHISA_INGWEBPAY \* 86_400_000/);
    assert.match(numarare, /if \(error\) return null;/);
  });

  test("⚠⚠ ING WebPay NU are buton de rambursare: caseta comenzii arata platile si INTREABA banca, nimic altceva", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "ingwebpay" && \(\s*<IngwebpayComandaPanel /);
    assert.ok(!/rambourseazaPrinIng|prin: "ING/.test(o), "a aparut un buton de rambursare fara un apel de rambursare");
    assert.ok(!/ingwebpay/i.test(viu("src/lib/actions/order.actions.ts").replace(/ingwebpay_config/g, "")), "schimbarea de status cheama ceva de la ING");

    const caseta = viu(CASETA);
    assert.match(caseta, /useAreVoie\("comenzi\.editeaza"\)/);
    assert.match(caseta, /p\.poateVerifica && areVoieSaVerifice/);
    assert.match(caseta, /title="Plăți ING WebPay"/);
    assert.deepEqual([...caseta.matchAll(/from "@\/lib\/actions\/ingwebpay\.actions"/g)].length, 1);
    assert.match(caseta, /import \{ platileIngwebpayAleComenzii, verificaPlataIngwebpay \} from "@\/lib\/actions\/ingwebpay\.actions";/);

    const d = viu(DIN_PANOU);
    /* Id-ul platii vine din browser: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. */
    assert.match(d, /\.eq\("id", p\.idPlata\)\.eq\("business_id", p\.businessId\)\.eq\("order_id", p\.orderId\)\.maybeSingle\(\);/);
    const verificare = intre(d, "export async function verificaPlataIngwebpayDinPanou", "export async function platiInDrumIngwebpay");
    /* Cu o piedica nu pleaca nimic; e aceeasi intrebare ca a cronului, fara o regula a ei despre bani. */
    const intrebare = loc(verificare, 'intreabaSiAplicaIngwebpay(admin, cfg, plata as RandPlata, "panou")', "verificarea din panou");
    for (const piedica of ['if (piedica === "deconectat" || !cfg) {', 'if (piedica === "alte_date") {', 'if (piedica === "acces_refuzat") {', 'if (piedica === "parola_necitita") {', "ingwebpay-panou:${p.businessId}"]) {
      assert.ok(loc(verificare, piedica, "verificarea din panou") < intrebare, piedica);
    }
    assert.ok(!/finalizeazaPlataComenzii|\.from\("orders"\)\.update|payment_status:/.test(d), "panoul are o regula a lui despre bani");
    /* Pagina de plata e doar a clientului: caseta nu o citeste. */
    assert.ok(!/adresa_plata/.test(intre(d, "export async function platileIngwebpayPentruPanou", "export type RezultatVerificarePlataIng")));
  });

  test("⚠ banii intorsi si pre-autorizarea se SPUN: in caseta platii, in pagina de configurare, in pagina comenzii si in ghid", () => {
    const panou = viu("src/lib/ingwebpay/panou.ts");
    assert.match(panou, /„Complete”, în cel mult 14 zile de la plată \(7 la cardurile Maestro\)/);
    assert.match(panou, /export const CUM_SE_INTORC_BANII_ING = "din consola ING WebPay \(„Reverse” în aceeași zi, până la ora 22:00; „Refund” după aceea\)";/);
    const c = viu(PANOU_CONFIG);
    assert.match(c, /Din Edinio nu se pot rambursa/);
    assert.match(c, /14 zile de la plată \(7 la cardurile Maestro\)/);
    assert.match(viu("src/components/dashboard/OrderDetailClient.tsx"), /Banii se întorc clientului numai \{CUM_SE_INTORC_BANII_ING\}/);
    const ghid = readFileSync("src/lib/website/ajutor-categorii/plati-si-facturare.ts", "utf8");
    /* Numai ghidul lui: pana la urmatorul ghid (dupa el s-au adaugat altele, cu alte reguli si alte cuvinte). */
    const inceput = ghid.indexOf('slug: "cum-conectezi-ing-webpay"');
    const alNostru = ghid.slice(inceput, ghid.indexOf('slug: "', inceput + 10));
    assert.ok(alNostru.length > 2000, "ghidul ING WebPay lipseste");
    for (const cuvant of ["Din Edinio nu se pot trimite bani înapoi prin ING WebPay", "Reverse", "Refund", "14 zile", "trei parole greșite", "ING WebPay nu anunță magazinul", "Verifică la ING"]) {
      assert.ok(alNostru.includes(cuvant), `ghidul nu mai pomeneste „${cuvant}”`);
    }
    /* Ghidul bancii nu da un termen pentru „Refund” (cele 120 de zile din el sunt termenul de disputa): nu se promite. */
    for (const [nume, text] of [["ghidul", alNostru], ["panoul", panou], ["pagina de configurare", c]] as const) {
      assert.ok(!/120 de zile/.test(text), `${nume} promite un termen de rambursare pe care banca nu il da`);
    }
  });

  test("⚠ vestea despre numarul comenzii numeste campul si variantele CU NUMELE din pagina de configurare", () => {
    const s = viu(SERVER);
    const c = viu(PANOU_CONFIG);
    assert.match(c, /eticheta="Numărul comenzii pe pagina de plată"/);
    assert.match(c, /titlu: "Îl dă ING \(obișnuit\)"/);
    assert.match(c, /titlu: "Îl dă magazinul"/);
    assert.ok(s.includes("la „Numărul comenzii pe pagina de plată”, alege „Îl dă magazinul”."));
    assert.ok(s.includes("la „Numărul comenzii pe pagina de plată”, alege „Îl dă ING”."));
  });

  test("⚠⚠ porniri sosite deodata: indexul „in pregatire” e acelasi in migratie, in cod si in baza de proba, iar pornirea reciteste INAINTE de banca", () => {
    const s = viu(SERVER);
    assert.ok(s.includes('const INDEX_IN_PREGATIRE = "ingwebpay_plati_in_pregatire_idx";'));
    assert.ok(readFileSync("src/lib/ingwebpay/baza-de-proba.ts", "utf8")
      .includes('{ nume: "ingwebpay_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },'), "baza de proba nu mai are indexul din migratie");
    const pornire = intre(s, "export async function pornestePlataIngwebpay", "function vesteaDeConfigurare");
    /* A doua scriere cade pe index si se opreste, fara sa mai traga alt numar (asta e numai pentru numarul trimis). */
    assert.ok(pornire.includes('} else if (error?.code === "23505" && error.message.includes(INDEX_IN_PREGATIRE)) {'));
    /* Ordinea: randurile moarte se inchid, randul se scrie, platile se recitesc, abia apoi pleaca cererea la banca. */
    const locuri = [
      'inchidePlataDeschisaIngwebpay(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA)',
      'stare: "creata",',
      ".limit(lista.length + 1);",
      "acum.some((x) => x.id !== idMeu && !stiute.has(x.id))",
      "await inregistreazaPlataIng(credentiale, campuri)",
    ].map((bucata) => pornire.indexOf(bucata));
    assert.ok(locuri.every((l) => l > 0), `lipseste o bucata: ${locuri.join(", ")}`);
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat: ${locuri.join(", ")}`);
    /* Cronul inchide randurile uitate cu acelasi motiv, pe nume. */
    assert.ok(viu(RECONCILIERE).includes('inchidePlataDeschisaIngwebpay(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)'));
  });

  test("⚠ vestile de configurare au cate un plafon PE MOTIV: una spusa nu o inghite pe cea de dupa schimbarea omului", () => {
    const s = viu(SERVER);
    const pornire = intre(s, "export async function pornestePlataIngwebpay", "function vesteaDeConfigurare");
    /* Motivul refuzului e in cheie: „numarul lipseste” si „numarul e respins” nu impart acelasi plafon. */
    assert.ok(pornire.includes("consumaLimita(`ingwebpay-configurare:${p.businessId}:${r.motiv}`, 1, 6 * 3600)"));
    /* Vestea de rezerva despre accesul refuzat (cand baza n-a putut nota refuzul) are plafonul ei. */
    const acces = intre(s, "export async function noteazaAccesulRefuzatIng", "export async function noteazaVerificareaNeprimitaIng");
    assert.ok(acces.includes("consumaLimita(`ingwebpay-configurare:${p.businessId}:acces`, 1, 6 * 3600)"));
    /* Nicaieri nu a ramas plafonul comun, fara motiv. */
    assert.ok(!s.includes("`ingwebpay-configurare:${p.businessId}`"));
    assert.equal(s.split("ingwebpay-configurare:").length - 1, 2);
  });

  test("⚠ vestea „nu am putut verifica” are plafonul ei: cel mult una pe zi de magazin, consumat INAINTEA vestii", () => {
    /* `consumaLimita` isi face singur clientul si lasa sa treaca fara baza: in probele rulate plafonul nu se vede. */
    const s = viu(SERVER);
    const f = s.slice(s.indexOf("export async function spuneCaIngNuRaspunde"));
    const plafon = loc(f, "if (!(await consumaLimita(`ingwebpay-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;", "spuneCaIngNuRaspunde");
    assert.ok(plafon < loc(f, "semnaleazaExpedierea(admin, {", "spuneCaIngNuRaspunde"), "vestea pleaca inaintea plafonului");
    /* Fara nicio comanda de numit nu se consuma nici plafonul zilei. */
    assert.ok(loc(f, "if (numere.length === 0) return;", "spuneCaIngNuRaspunde") < plafon);
  });

  test("⚠⚠ urmele de eroare ale salvarii numesc CAMPURILE, nu valorile: peticul (care poarta parola) nu ajunge in jurnal", () => {
    const s = viu(SALVARE);
    assert.equal(deCateOri(s, "logError({"), 3);
    assert.deepEqual(s.match(/details: \{[^}]*\}/g), [
      'details: { campuri: Object.keys(petic).filter((k) => k !== "password") }',
      "details: { campuri: lipsa }",
    ], "o urma noua a salvarii: nu are voie sa poarte peticul");
    assert.match(s, /const lipsa = Object\.entries\(petic\)\.filter\(\(\[camp, valoare\]\) => scrisa\[camp\] !== valoare\)\.map\(\(\[camp\]\) => camp\);/);
  });

  test("⚠ ruta de pornire: plafonul pe adresa si forma id-urilor se judeca INAINTE de a atinge baza", () => {
    const r = viu(RUTA_START);
    const client = loc(r, "createAdminClient()", "ruta de pornire");
    const plafon = loc(r, "if (!rateLimit(`pay-start:${clientIp(request)}`, 10, 60_000)) {", "ruta de pornire");
    assert.ok(plafon < loc(r, "await request.json()", "ruta de pornire"), "corpul se citeste inaintea plafonului");
    assert.ok(loc(r, "if (!UUID.test(orderId) || !UUID.test(businessId)) {", "ruta de pornire") < client, "baza se atinge inaintea formei id-urilor");
    assert.match(r, /const r = await pornestePlataIngwebpay\(createAdminClient\(\), \{ orderId, businessId \}\);/);
    assert.equal(deCateOri(r, "createAdminClient()"), 1);
  });
});

describe("textele", () => {
  test("ce citeste CUMPARATORUL e fara diacritice: pornirea, intoarcerea, mesajele de refuz", () => {
    for (const f of [RUTA_START, RUTA_INTOARCERE, INTOARCERE]) assert.ok(!DIACRITICE.test(viu(f)), f);
    const s = viu(SERVER);
    for (const nume of ["NEPREGATITA", "NEPORNITA", "DEJA_FACUTA", "NEVERIFICATA", "IN_VERIFICARE"]) {
      const text = new RegExp(`const ${nume} = "([^"]*)";`).exec(s)?.[1];
      assert.ok(text, `nu mai gasesc textul ${nume}`);
      assert.ok(!DIACRITICE.test(text!), nume);
    }
    const pornire = intre(s, "export async function pornestePlataIngwebpay", "function vesteaDeConfigurare");
    const mesaje = pornire.match(/mesaj: "[^"]*"/g) ?? [];
    assert.ok(mesaje.length >= 7, `mesaje de pornire: ${mesaje.length}`);
    for (const m of mesaje) assert.ok(!DIACRITICE.test(m), m);
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.ingwebpay));
  });

  test("ce citeste COMERCIANTUL e cu diacritice: notificarile, caseta comenzii, pagina de configurare", () => {
    const s = viu(SERVER);
    assert.match(s, /ING WebPay: plățile sunt oprite până scrii din nou datele de acces/);
    assert.match(s, /ING WebPay: plăți pe care nu le-am putut verifica/);
    assert.match(s, /Comanda \$\{nr\} a fost plătită de două ori prin ING WebPay/);
    assert.match(viu(PANOU_CONFIG), /după trei parole greșite la rând, ING blochează utilizatorul/);
    assert.match(viu(CASETA), /Verifică la ING/);
    assert.match(viu(SALVARE), /După trei parole greșite la rând, ING blochează utilizatorul/);
  });

  test("nicio linie lunga si niciun sfarsit de rand Windows in fisierele ING WebPay", () => {
    const LINIE = String.fromCharCode(0x2014);
    const fisiere = [
      ...readdirSync("src/lib/ingwebpay").map((f) => `src/lib/ingwebpay/${f}`),
      RUTA_START, RUTA_INTOARCERE, CRON, ACTIUNI, PANOU_CONFIG, CASETA, PAGINA, MIGRATIE, FISA, PORTILE_RUTELOR,
    ];
    assert.ok(fisiere.length >= 30, `fisiere ING WebPay: ${fisiere.length}`);
    for (const f of fisiere) {
      const text = readFileSync(f, "utf8");
      assert.ok(!text.includes(LINIE), `linie lunga in ${f}`);
      assert.ok(!text.includes("\r"), `sfarsit de rand Windows in ${f}`);
    }
  });

  test("fisa exista si spune lucrurile care nu se vad din cod", () => {
    const fisa = readFileSync(FISA, "utf8");
    for (const cuvant of [
      "Ce nu stim", "getOrderStatus.do", "acces_refuzat_la", "ingwebpay_refuzuri", "trei parole", "Reverse", "Refund", "simulator", "Lansarea (facuta pe 08.12.2026",
      "SE APLICA INAINTE DE DEPLOY", "120 de zile",
    ]) {
      assert.ok(fisa.includes(cuvant), `fisa nu mai pomeneste „${cuvant}”`);
    }
  });
});
