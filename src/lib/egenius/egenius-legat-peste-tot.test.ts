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
  EGENIUS_CONFIG_IMPLICITA, EGENIUS_GAZDA, EGENIUS_SCRIPT_PLATA, EGENIUS_TITLU_IMPLICIT, EGENIUS_VERSIUNE_API, MONEDA_EGENIUS,
  adresaApiEgenius, egeniusGata, mediulEgenius,
} from "./config";
import { STARI_DESCHISE_EGENIUS, STARI_PLATA_EGENIUS } from "./stari";
import { PREFIX_RAMBURSARE_EGENIUS } from "./cerere";
import { BUTON_RAMBURSEAZA_EGENIUS, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS, BUTON_VERIFICA_EGENIUS } from "./cuvinte";

/*
 * ═══ UniCredit eGenius: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~30 de locuri (lista e in `docs/plati/EGENIUS.md`). Fiecare uitare de aici a
 * existat deja la altcineva (Netopia fara intoarcere, Klarna lipsa din selectul Setarilor, iPay pe ramura „altfel”),
 * iar una chiar la eGenius: selectul Setarilor fara `egenius_config`, gasit la scrierea probei (07.12.2026). Proba
 * asta cade la prima uitare.
 *
 * Fata de ING WebPay: banca TRIMITE notificari (optionale si numai un semnal: din ele nu se crede nimic) si ARE un
 * apel de rambursare (sub registru). Pagina bancii nu are o adresa: clientul trece printr-o pagina-punte a noastra,
 * care incarca biblioteca bancii. De aici lucrurile tinute de mana mai jos: comanda se marcheaza platita intr-un
 * singur loc, numai dupa un raspuns al bancii la o intrebare pusa de noi; banii pleaca inapoi numai din registru,
 * dupa ce banca spune cat a ramas; si nicio cerere nu mai pleaca la banca dupa un refuz al datelor de acces.
 *
 * Migratia e in productie din 08.12.2026 (lansarea unica): fisierul sta in `migrations/`, iar schema de referinta si
 * `permisiuni-baza.ts` o cuprind (proba de la sfarsitul sectiunii despre migratie).
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-03-03-egenius.sql";
const FISA = "docs/plati/EGENIUS.md";
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const SERVER = "src/lib/egenius/server.ts";
const CLIENT_EGENIUS = "src/lib/egenius/client.ts";
const CERERE = "src/lib/egenius/cerere.ts";
const SALVARE = "src/lib/egenius/salvare.ts";
const DIN_PANOU = "src/lib/egenius/din-panou.ts";
const CUVINTE = "src/lib/egenius/cuvinte.ts";
const ACTIUNI = "src/lib/actions/egenius.actions.ts";
const RUTA_START = "src/app/api/egenius/start/route.ts";
const RUTA_PUNTE = "src/app/api/egenius/plata/[plata]/route.ts";
const RUTA_INTOARCERE = "src/app/api/egenius/intoarcere/[plata]/route.ts";
const RUTA_NOTIFICARE = "src/app/api/egenius/notificare/[plata]/route.ts";
const CRON = "src/app/api/cron/egenius-reconciliere/route.ts";
/* Rutele sunt numai porti: ce hotarasc sta in module fara Next, rulate in probe. */
const RECONCILIERE = "src/lib/egenius/reconciliere.ts";
const INTOARCERE = "src/lib/egenius/intoarcere.ts";
const PUNTE = "src/lib/egenius/punte.ts";
const NOTIFICARE = "src/lib/egenius/notificare.ts";
const PORTILE_RUTELOR = "src/app/api/egenius/portile-rutelor.test.ts";
const PAGINA = "src/app/(dashboard)/dashboard/features/egenius/page.tsx";
const PANOU_CONFIG = "src/components/dashboard/EgeniusConfigClient.tsx";
const CASETA = "src/components/dashboard/egenius/EgeniusComandaPanel.tsx";

/* Valori de proba, inventate: nu sunt datele niciunui cont. */
const CFG_GATA = { enabled: true, merchant_id: "MAGAZINPROBA01", api_password: "o-parola-de-proba-01" };
const ID_TEST = "TESTMAGAZINPROBA01";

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

/** Fisierele de cod ale integrarii (fara probe). */
const MODULE = readdirSync("src/lib/egenius").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `src/lib/egenius/${f}`);

describe("modelul comun si regulile despre bani", () => {
  test("UniCredit eGenius e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("egenius"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.egenius, "Card online (UniCredit eGenius)");
    assert.equal(EGENIUS_TITLU_IMPLICIT, PAYMENT_METHOD_DEFAULT_LABELS.egenius);
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.egenius));
    assert.equal(RUTA_PORNIRE_PLATA.egenius, "/api/egenius/start");
    assert.ok(existsSync(RUTA_START));
    assert.ok((PLATI_ONLINE as readonly string[]).includes("egenius"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("egenius"), true);
    assert.equal(tipIncasareOblio("egenius"), "Card");
    assert.equal(modulDePlata("egenius"), 1);
  });

  test("⚠ orice text care enumera procesatorii de card il numeste si pe el (Setari, casele de facturare, ghidul public)", () => {
    /*
     * Gasit in proba din Chrome (07.12.2026): Setari > Metode de plata spunea ca apar automat acolo Netopia, ...,
     * ING WebPay, fara UniCredit eGenius; la fel easybill, Factureaza.ro si Facturis, desi incasarea se inregistreaza
     * pe factura si pentru el (`isCardPaymentMethod`). Orice rand care enumera procesatorii il numeste.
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
    assert.equal(isCardPaymentMethod("egenius"), true);
    for (const { cale, rand } of enumerari) assert.ok(rand.includes("UniCredit eGenius"), `${cale}: ${rand.trim().slice(0, 100)}`);
  });

  test("⚠ gata de incasat doar cu ID de comerciant si parola API, pornita, si cu datele de acces NEREFUZATE de banca", () => {
    assert.equal(processorReadiness({ egenius_config: CFG_GATA }).egenius, true);
    for (const camp of ["merchant_id", "api_password"] as const) {
      assert.equal(processorReadiness({ egenius_config: { ...CFG_GATA, [camp]: "" } }).egenius, false, camp);
    }
    assert.equal(processorReadiness({ egenius_config: { ...CFG_GATA, enabled: false } }).egenius, false);
    assert.equal(processorReadiness({}).egenius, false);
    /* Intrerupatorul: dupa un refuz al bancii, metoda dispare de la comanda pana cand omul scrie din nou parola. */
    const oprita = { ...CFG_GATA, acces_refuzat_la: "2026-12-07T10:00:00.000Z" };
    assert.equal(processorReadiness({ egenius_config: oprita }).egenius, false);
    assert.equal(egeniusGata(oprita), false);
    /* Notificarile nu tin de „gata”: platile merg si fara ele (starea se afla intreband banca). */
    assert.equal(egeniusGata({ ...CFG_GATA, notificari: true, secret_notificari: "" }), true);
  });

  test("se ofera si comenzilor internationale si pe firma (card in lei, ca ceilalti procesatori de card)", () => {
    const m = metodeLaComanda([{ type: "egenius" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
    assert.equal(MONEDA_EGENIUS, "RON");
  });

  test("⚠ configurarea NU are „titlu afisat”: eticheta de la comanda se schimba numai din Setari, Metode de plata", () => {
    assert.ok(!("title" in EGENIUS_CONFIG_IMPLICITA));
    const panou = viu(PANOU_CONFIG);
    assert.ok(!/cfg\.title|"title"/.test(panou), "panoul are iar un camp de titlu");
    assert.ok(panou.includes('href="/dashboard/settings?sectiune=plati"'), "panoul nu mai trimite la Metode de plata");
  });

  test("⚠ o singura gazda a bancii, pentru conturile de test si pentru cele reale; contul de test se cunoaste dupa ID", () => {
    assert.equal(EGENIUS_GAZDA, "https://egenius.unicredit.ro");
    assert.equal(EGENIUS_VERSIUNE_API, "100");
    assert.equal(adresaApiEgenius(ID_TEST), `https://egenius.unicredit.ro/api/rest/version/100/merchant/${ID_TEST}`);
    assert.equal(adresaApiEgenius(CFG_GATA.merchant_id), `https://egenius.unicredit.ro/api/rest/version/100/merchant/${CFG_GATA.merchant_id}`);
    assert.equal(EGENIUS_SCRIPT_PLATA, "https://egenius.unicredit.ro/static/checkout/checkout.min.js");
    assert.equal(mediulEgenius(ID_TEST), "test");
    assert.equal(mediulEgenius(CFG_GATA.merchant_id), "live");
  });

  test("⚠ clientul bancii stie exact patru operatii, iar una singura muta bani (rambursarea); Capture si Void nu sunt in Edinio", () => {
    const c = viu(CLIENT_EGENIUS);
    const operatii = [...c.matchAll(/trimite\(c, "(GET|POST|PUT)", ("[^"]*"|`[^`]*`)/g)].map((x) => `${x[1]} ${x[2]}`).sort();
    assert.deepEqual(operatii, [
      "GET `/order/${encodeURIComponent(idPlata)}`",
      "POST \"/paymentOptionsInquiry\"",
      "POST \"/session\"",
      "PUT `/order/${encodeURIComponent(idPlata)}/transaction/${encodeURIComponent(idTranzactie)}`",
    ], "o operatie noua la banca: daca muta bani, cere registru, cheie de idempotenta si fisa rescrisa");
    /* O singura cerere pe retea in tot clientul, fara redirectari urmate (parola nu pleaca spre alta gazda). */
    assert.equal(deCateOri(c, "fetch("), 1);
    assert.match(c, /redirect: "manual"/);
    assert.match(c, /r = await fetch\(`\$\{adresaApiEgenius\(c\.merchant_id\)\}\$\{cale\}`/);
    /* Corpurile cererilor: pornirea si rambursarea; verificarea datelor are corpul gol. */
    const cerere = viu(CERERE);
    assert.deepEqual([...new Set([...cerere.matchAll(/apiOperation: "([A-Z_]+)"/g)].map((x) => x[1]))].sort(), ["INITIATE_CHECKOUT", "REFUND"]);
    assert.ok(!/apiOperation/.test(c), "clientul isi alcatuieste singur o operatie");
    for (const f of MODULE) assert.ok(!/"(CAPTURE|VOID)"/.test(viu(f)), `${f}: incasarea ori eliberarea s-au mutat in Edinio`);
  });

  test("⚠ adresele date bancii sunt rutele noastre, cu id-ul platii in cale; intoarcerea, renuntarea si timpul duc in acelasi loc", () => {
    const s = viu(SERVER);
    assert.ok(s.includes("return `${adresaAplicatiei()}/api/egenius/intoarcere/${idPlata}`;"));
    assert.ok(s.includes("return `${adresaAplicatiei()}/api/egenius/notificare/${idPlata}`;"));
    assert.ok(s.includes("return `${adresaAplicatiei()}/api/egenius/plata/${idPlata}`;"));
    const cerere = viu(CERERE);
    assert.match(cerere, /returnUrl: d\.adresaIntoarcere,\s*cancelUrl: d\.adresaIntoarcere,\s*timeoutUrl: d\.adresaIntoarcere,/);
    /* `order.id` la banca e id-ul randului nostru: dupa el se intreaba plata, chiar daca raspunsul pornirii se pierde. */
    assert.match(cerere, /order: \{\s*id: d\.idPlata,/);
    assert.ok(cerere.includes("if (d.adresaNotificare !== null) corp.order.notificationUrl = d.adresaNotificare;"));
  });
});

describe("rutele publice, secretele, migratia", () => {
  test("poarta MFA lasa sa treaca cele patru rute ale cumparatorului si ale bancii; alte rute eGenius nu exista", () => {
    const id = "1a2b3c4d-0000-4000-8000-000000000000";
    for (const ruta of ["/api/egenius/start", `/api/egenius/plata/${id}`, `/api/egenius/intoarcere/${id}`, `/api/egenius/notificare/${id}`]) {
      assert.equal(apiFaraPoarta(ruta), true, ruta);
    }
    const mfa = readFileSync("src/lib/auth/poarta-mfa.ts", "utf8");
    assert.deepEqual([...mfa.matchAll(/"(\/api\/egenius\/[^"]*)"/g)].map((x) => x[1]).sort(),
      ["/api/egenius/intoarcere/", "/api/egenius/notificare/", "/api/egenius/plata/", "/api/egenius/start"]);
    /* Singurul fisier de aici e proba portilor (ruleaza manuitoarele); orice alta intrare noua strica lista. */
    assert.deepEqual(readdirSync("src/app/api/egenius").sort(), ["intoarcere", "notificare", "plata", "portile-rutelor.test.ts", "start"]);
    assert.deepEqual(readdirSync("src/app/api/egenius/start"), ["route.ts"]);
    for (const d of ["plata", "intoarcere", "notificare"]) {
      assert.deepEqual(readdirSync(`src/app/api/egenius/${d}`), ["[plata]"], d);
      assert.deepEqual(readdirSync(`src/app/api/egenius/${d}/[plata]`), ["route.ts"], d);
    }
    assert.ok(existsSync(PORTILE_RUTELOR));
    /* Lista exceptiilor de la poarta de acces le numeste pe toate patru, ca rute ale furnizorului. */
    const exceptie = readFileSync("src/lib/acces/exceptii-poarta.ts", "utf8").split("\n").find((l) => l.includes("api") && l.includes("egenius")) ?? "";
    assert.ok(exceptie.includes("(start|plata|intoarcere|notificare)"), "exceptia de la poarta nu mai numeste cele patru rute");
    assert.ok(exceptie.includes('fel: "furnizor"'));
  });

  test("⚠ secretele: aceleasi nume in cod si in migratie, iar vederea se reface dupa ele", () => {
    assert.deepEqual([...CAMPURI_SECRETE.egenius_config], ["api_password", "secret_notificari"]);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("('egenius_config', 'api_password')"), "parola API nu se cripteaza in baza");
    assert.ok(m.includes("('egenius_config', 'secret_notificari')"), "secretul notificarilor nu se cripteaza in baza");
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''egenius_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
    assert.match(m, /raise exception 'harta coloanelor din setari nu are forma asteptata/, "o harta cu alta forma ar trece in tacere");
  });

  test("⚠ platile: scrie numai serverul, coloanele se dau pe nume, iar sesiunea si semnul reusitei nu ajung in browser", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /alter table public\.egenius_plati enable row level security;/);
    assert.match(m, /revoke all on table public\.egenius_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.egenius_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    const coloane = grant.split(",").map((c) => c.trim());
    /* Cu sesiunea, pagina de plata se poate deschide; semnul reusitei e ce compara intoarcerea. */
    for (const c of ["sesiune_id", "indicator_succes"]) assert.ok(!coloane.includes(c), `\`${c}\` se poate citi din browser`);
    for (const c of [
      "stare", "status_banca", "motiv", "cod_refuz", "merchant_id", "operatie", "suma_bani", "incasat_bani", "autorizat_bani", "intors_bani",
      "contestata", "semnal", "istoric",
    ]) assert.ok(coloane.includes(c), c);
    assert.ok(!/grant (insert|update|delete)[^;]*on table public\.egenius_plati to (anon|authenticated)/.test(m), "browserul poate scrie plati");
    assert.match(m, /pune_regula_membri\('public\.egenius_plati', 'select'/, "echipa magazinului nu-si vede platile");
    /* O singura plata in pregatire pe comanda: indexul desparte doua porniri sosite in aceeasi clipa. */
    assert.match(m, /create unique index if not exists egenius_plati_in_pregatire_idx\s+on public\.egenius_plati \(order_id\) where stare = 'creata';/);
    assert.ok(m.includes("constraint egenius_plati_suma_check check (suma_bani > 0)"));
    assert.ok(m.includes("constraint egenius_plati_operatie_check check (operatie = any (array['PURCHASE', 'AUTHORIZE']::text[]))"));
    assert.ok(m.includes("intors_bani bigint default 0,"), "„nimic intors” nu mai e 0 din oficiu");
    /* Starile din baza sunt chiar cele din cod: una in plus ori in minus ar rupe o scriere, tacut. */
    const stari = /constraint egenius_plati_stare_check check \(stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(stari.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_PLATA_EGENIUS].sort());
    const deschise = /create index if not exists egenius_plati_deschise_idx\s+on public\.egenius_plati \(updated_at\)\s+where stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(deschise.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_DESCHISE_EGENIUS].sort());
    assert.match(m, /^begin;$/m);
    assert.match(m, /^commit;$/m);
    assert.match(m, /notify pgrst, 'reload schema';\s*$/);
  });

  test("⚠ cele doua functii ale intrerupatorului sunt numai ale serverului si scriu direct in tabelul privat", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    for (const functie of ["egenius_noteaza_refuz(uuid, text, text, text)", "egenius_noteaza_primire(uuid, text, text)"]) {
      assert.ok(m.includes(`revoke all on function public.${functie} from public, anon, authenticated;`), functie);
      assert.ok(m.includes(`grant execute on function public.${functie} to service_role;`), functie);
    }
    assert.equal(deCateOri(m, "security definer\nset search_path = ''"), 2, "o functie `security definer` fara `search_path` gol");
    /* Intrerupatorul se pune numai pe ACELASI cont si pe ACEEASI versiune a datelor, si numai daca nu e deja pus. */
    const refuz = intre(m, "create or replace function public.egenius_noteaza_refuz(", "comment on function public.egenius_noteaza_refuz");
    for (const conditie of [
      "coalesce(s.egenius_config ->> 'versiune_acces', '') = coalesce(p_versiune, '')",
      "btrim(coalesce(s.egenius_config ->> 'merchant_id', '')) = v_merchant",
      "and coalesce(s.egenius_config ->> 'acces_refuzat_la', '') = '';",
    ]) assert.ok(refuz.includes(conditie), conditie);
    /* Scrie direct in tabelul privat (nu prin vedere, care rescrie toate coloanele randului). */
    assert.ok(refuz.includes("update privat.store_settings s"));
    assert.ok(!/update public\.store_settings/.test(m));
    /* Primirea NU sterge intrerupatorul: il sterge numai salvarea unei parole primite de banca. */
    const primire = intre(m, "create or replace function public.egenius_noteaza_primire(", "comment on function public.egenius_noteaza_primire");
    assert.ok(primire.includes("and coalesce(s.egenius_config ->> 'acces_refuzat_la', '') = ''"));
    assert.deepEqual(primire.match(/jsonb_build_object\([^)]*\)/g), ["jsonb_build_object('legatura_verificata', true)"], "primirea scrie si altceva decat bifa");
  });

  test("⚠ rambursarea e o operatie de registru: furnizorul „egenius” e in cod si in constrangerea din baza", () => {
    const r = viu("src/lib/operatii/registru.ts");
    assert.match(r, /\| "egenius"/);
    assert.ok(r.includes('egenius: "UniCredit eGenius"'));
    const m = readFileSync(MIGRATIE, "utf8");
    /* Constrangerea se schimba numai daca are forma stiuta (cu `viva`); altfel migratia se opreste, nu ghiceste. */
    assert.ok(m.includes("replace(v_def, '''viva''::text', '''viva''::text, ''egenius''::text')"));
    assert.ok(m.includes("raise exception 'constrangerea furnizorilor din registru nu are forma asteptata (fara viva); nu s-a schimbat nimic';"));
    /* Cheia unei rambursari: plata si id-ul tranzactiei trimis bancii (`edn-r-<n>`), deci aceeasi cerere reluata e oprita. */
    assert.equal(PREFIX_RAMBURSARE_EGENIUS, "edn-r-");
    assert.match(viu(SERVER), /return cheieOperatie\("rambursare", "egenius", `\$\{idPlata\}:\$\{idRambursare\}`\);/);
  });

  test("⚠ migratia e in productie (08.12.2026): nu mai asteapta, iar schema de referinta si harta bazei o cuprind", () => {
    assert.ok(!existsSync("docs/plati/2027-03-03-egenius.sql"), "a ramas o copie a migratiei in docs/plati");
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-03-03-egenius\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.egenius_plati ("), "tabelul platilor UniCredit eGenius lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}egenius_order_id text,?$/m, "`orders.egenius_order_id` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(egenius_config, '{api_password,secret_notificari}'::text[]) AS egenius_config"),
      "vederea setarilor nu decripteaza secretele UniCredit eGenius");
    assert.ok(baseline.includes("    when 'egenius_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.egenius_noteaza_refuz("));
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.egenius_noteaza_primire("));
    assert.ok(baseline.includes("'viva'::text, 'gpwebpay'::text, 'egenius'::text"));
    const harta = readFileSync("src/lib/acces/permisiuni-baza.ts", "utf8");
    assert.match(harta, /^ {2}egenius_plati: \{ citeste: COMENZI_DIN_AFARA \},$/m, "membrii nu-si vad platile");
    assert.match(harta, /\begenius_config: CHEI,/, "coloana setarilor nu e in harta codului");
    /* Antetul migratiei spune ordinea: baza inaintea codului. */
    assert.match(readFileSync(MIGRATIE, "utf8"), /S-A APLICAT INAINTE DE DEPLOY/);
  });
});

describe("⚠⚠ starea platii se afla numai intreband, iar comanda se marcheaza intr-un singur loc", () => {
  const server = viu(SERVER);

  test("intoarcerea clientului: GET si POST, mereu 303 fara cache; din adresa trei parametri pe nume, nimic din corp ori din antete", () => {
    const r = viu(RUTA_INTOARCERE);
    assert.match(r, /export async function GET/);
    assert.match(r, /export async function POST/);
    assert.match(r, /NextResponse\.redirect\(adresa, 303\)/);
    assert.match(r, /r\.headers\.set\("Cache-Control", "no-store, max-age=0"\)/);
    assert.equal(deCateOri(r, "NextResponse.redirect("), 1, "ruta redirecteaza si altfel decat prin 303");
    assert.ok(!/formData|request\.json|request\.text|request\.body|request\.headers/.test(r), "intoarcerea citeste ceva din cerere");
    /* Parametrii adresei trec numai prin `adusDinAdresa`, pe nume; niciunul nu marcheaza nimic. */
    assert.equal(deCateOri(r, "searchParams"), 1);
    assert.ok(r.includes("adusDinAdresa(request.nextUrl.searchParams)"));
    const m = viu(INTOARCERE);
    const adus = intre(m, "export function adusDinAdresa", "export async function undeMergeClientulIntorsDeLaEgenius");
    assert.deepEqual([...adus.matchAll(/parametri\.get\("([^"]+)"\)/g)].map((x) => x[1]).sort(), ["cauza", "resultIndicator", "semnal"]);
    /* Plafonul pe adresa si forma id-ului, INAINTEA bazei. */
    assert.ok(loc(r, "rateLimit(`egenius-intoarcere:${clientIp(request)}`, 60, 60_000)", "intoarcere") < loc(r, "createAdminClient()", "intoarcere"));
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return acasa();', "intoarcere") < loc(r, "createAdminClient()", "intoarcere"));
    assert.ok(!/\.from\(|intreabaSiAplicaEgenius|logError/.test(r), "ruta de intoarcere hotaraste ea insasi");
    assert.match(m, /export async function undeMergeClientulIntorsDeLaEgenius\(admin: Admin, idPlata: string, adus: AdusLaIntoarcere\): Promise<string \| null> \{/);
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|request/.test(m), "modulul intoarcerii atinge cererea ori Next");
    assert.match(m, /intreabaSiAplicaEgenius\(admin, cfg, plata, "intoarcere"\)/);
    /* Nici ruta, nici modulul nu scriu nimic ele insele: tot ce se schimba trece prin regulile din `server.ts`. */
    for (const cod of [r, m]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(cod), "intoarcerea scrie pe ocolite");
    }
  });

  test("⚠ cand starea nu se poate afla, omul merge pe pagina de confirmare, nu pe cea de esec (care il indeamna sa plateasca din nou)", () => {
    const r = viu(INTOARCERE);
    const nestiut = intre(r, 'if (r.fel !== "aplicata") {', 'if (r.stare === "platita"');
    assert.match(nestiut, /return pagini\.reusita;/);
    assert.ok(!/esuata\(/.test(nestiut), "un om care poate tocmai a platit e trimis pe pagina cu „Incearca din nou”");
    assert.match(r, /if \(r\.stare === "platita" \|\| r\.stare === "preautorizata" \|\| r\.stare === "in_curs"\) return pagini\.reusita;/);
    /* „Reusit”-ul paginii bancii tine omul departe de pagina de esec, si cand banca nu arata (inca) bani. */
    assert.match(r, /if \(paginaASpusReusit\) return pagini\.reusita;/);
    /* Ce a spus pagina se tine minte INAINTEA oricarei alte citiri: o baza cazuta dupa n-o mai pierde. */
    assert.ok(loc(r, "await noteazaIntoarcereaEgenius(admin,", "intoarcere") < loc(r, "await Promise.all([", "intoarcere"));
    /* Fara slug nu exista pagina de confirmare (`//confirm` ar fi o gazda straina): se judeca INAINTE de a construi adresa. */
    assert.ok(loc(r, "if (eB || !biz?.slug || !plata.order_id) {", "intoarcere") < loc(r, "adreseleConfirmarii(biz.slug, plata.order_id)", "intoarcere"));
    /* O comanda deja platita nu mai cere o intrebare la banca. */
    assert.ok(loc(r, 'if (order.payment_status === "paid") return pagini.reusita;', "intoarcere") < loc(r, "intreabaSiAplicaEgenius(", "intoarcere"));
  });

  test("⚠⚠ UN SINGUR LOC marcheaza comanda platita: `faEfectul`, dupa regula pura, cu id-ul platii noastre", () => {
    let aparitii = 0;
    for (const f of MODULE) aparitii += (viu(f).match(/finalizeazaPlataComenzii\(/g) ?? []).length;
    assert.equal(aparitii, 1, "comanda se marcheaza platita din mai multe locuri");
    for (const f of [ACTIUNI, RUTA_START, RUTA_PUNTE, RUTA_INTOARCERE, RUTA_NOTIFICARE, CRON, PAGINA, PANOU_CONFIG, CASETA]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(viu(f)), `${f} marcheaza plata pe ocolite`);
    }
    const f = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(f, "hotarasteBaniiEgenius({", "faEfectul") < loc(f, "finalizeazaPlataComenzii(", "faEfectul"));
    assert.match(f, /if \(d\.fel === "marcheaza_platita"\) \{\s*if \(!o\) return gata\("nimic"\);\s*const r = await finalizeazaPlataComenzii\(admin, \{ id: o\.id, businessId: o\.business_id \}, \{ egenius_order_id: plata\.id \}\);/);
    /* O marcare picata nu se inghite: intrebarea urmatoare o reia. */
    assert.match(f, /if \(r\.fel === "esuat"\) return \{ fel: "reincearca", mesaj: r\.error \};/);
    /* „Nu stim cat s-a intors” ajunge la regula ca `null`, nu ca 0; o pre-autorizare nu are ce intoarce. */
    assert.match(f, /intorsBani: stare === "platita" \? intors : 0,/);
    assert.match(server, /function intorsulDin\(plata: Pick<RandPlata, "intors_bani">\): number \| null \{/);
    /* Suma spusa de banca se verifica fata de ce am cerut NOI, iar banii confirmati dupa felul platii. */
    assert.match(f, /sumaCerutaBani: Number\(plata\.suma_bani\),/);
    assert.match(f, /confirmatBani: stare === "platita" \? citire\.incasatBani : citire\.autorizatBani,/);
  });

  test("⚠ randul platii se scrie INAINTE de efecte, cu starea si `updated_at` citite in `WHERE`", () => {
    const f = intre(server, "export async function aplicaCitireaEgenius", "export function rambursariNeincheiate");
    assert.match(f, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    assert.ok(loc(f, '.eq("updated_at", curenta.updated_at)', "aplicare") < loc(f, "await faEfectul(", "aplicare"));
    /* Un raspuns care se contrazice nu atinge plata: comerciantul afla, iar citirea urmatoare reia. */
    assert.ok(loc(f, 'if (rc.fel === "nelamurit") {', "aplicare") < loc(f, ".update({", "aplicare"));
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    assert.match(f, /if \(!laZi \|\| \(stare !== "platita" && stare !== "preautorizata"\)\) \{/);
    /* `faEfectul` are un singur apelant. */
    assert.equal(deCateOri(server, "faEfectul("), 2);
  });

  test("⚠ banii intorsi: regula comuna, numai pentru plata care a incasat comanda, iar motivul se spune O DATA", () => {
    /* Regula comuna se cheama din doua locuri: banii intorsi (numai ai platii comenzii) si contestatia (care nu misca nimic). */
    assert.equal(deCateOri(server, "baniiSAuIntors("), 2);
    const f = intre(server, "async function spuneBaniiIntorsi", "async function spuneContestatia");
    assert.equal(deCateOri(f, "baniiSAuIntors("), 1);
    assert.match(f, /const aComenzii = o\.egenius_order_id === plata\.id;/);
    assert.ok(loc(f, "if (!aComenzii) {", "bani intorsi") < loc(f, "baniiSAuIntors(", "bani intorsi"), "banii intorsi ai unei plati in plus muta comanda");
    /* „Nu stim cat” nu misca nimic: se spune, iar citirea urmatoare reia. */
    assert.ok(loc(f, "if (nou === null) {", "bani intorsi") < loc(f, "baniiSAuIntors(", "bani intorsi"));
    assert.match(f, /\{ actiune, furnizor: "UniCredit eGenius" \}/);
    /* Contestatia trece prin aceeasi regula cu `contestatie: true`: se spune o data, iar comanda nu se atinge. */
    const contestatie = intre(server, "async function spuneContestatia", "export type RezultatIntrebare");
    assert.equal(deCateOri(contestatie, "baniiSAuIntors("), 1);
    assert.match(contestatie, /baniiSAuIntors\(admin, o, \{ intors: suma, incasat, moneda: MONEDA_EGENIUS, contestatie: true, referinta: plata\.id \}/);
    /* Un semnal se revendica (scriere conditionata) si abia apoi se spune. */
    const efect = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(efect, ".update({ semnal: deSpus })", "faEfectul") < loc(efect, "await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr),", "faEfectul"));
    assert.match(efect, /if \(luat && luat\.length > 0\) \{/);
    /* Niciun alt drum nu muta comanda la „rambursata”. */
    assert.ok(!/aplica_tranzitia_comenzii|payment_status: "refunded"/.test(server));
  });

  test("⚠ notificarea bancii: secretul contului, comparat in timp constant; din ea nu se crede nimic, iar raspunsul pleaca inaintea intrebarii", () => {
    const r = viu(RUTA_NOTIFICARE);
    assert.match(r, /export async function POST/);
    assert.ok(!/export async function GET/.test(r));
    /* Corpul NU se citeste: din antete numai cele trei ale notificarii. */
    assert.ok(!/formData|request\.json|request\.text|request\.body|arrayBuffer/.test(r), "ruta notificarii citeste corpul");
    assert.deepEqual([...r.matchAll(/request\.headers\.get\("([^"]+)"\)/g)].map((x) => x[1]).sort(),
      ["x-notification-attempt", "x-notification-id", "x-notification-secret"]);
    assert.ok(loc(r, "rateLimit(`egenius-notificare:${clientIp(request)}`, 240, 60_000)", "notificare") < loc(r, "createAdminClient()", "notificare"));
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return text("neautorizat", 401);', "notificare") < loc(r, "createAdminClient()", "notificare"));
    /* Se raspunde 200 abia cu semnul scris; intrebarea la banca vine DUPA raspuns. */
    assert.ok(loc(r, 'if (r.fel === "reincearca") return text("reincearca", 503);', "notificare") < loc(r, "after(r.dupa);", "notificare"));
    assert.ok(loc(r, "after(r.dupa);", "notificare") < loc(r, 'return text("primit", 200);', "notificare"));
    assert.ok(!/\.from\(|intreabaSiAplicaEgenius|logError/.test(r), "ruta notificarii hotaraste ea insasi");
    const n = viu(NOTIFICARE);
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient/.test(n));
    assert.match(n, /return a\.length === b\.length && timingSafeEqual\(a, b\);/);
    /* Secretul e al contului: unul salvat pentru alt ID de comerciant nu dovedeste nimic despre plata. */
    assert.match(n, /const secret = cfg\.merchant_id === plata\.merchant_id \? secretulNotificarilorEgenius\(cfg\) : null;/);
    assert.ok(loc(n, "if (!acelasiSecret(secret, antete.secret)) {", "notificare") < loc(n, "noteazaNotificareaEgenius(admin,", "notificare"));
    assert.ok(loc(n, "noteazaNotificareaEgenius(admin,", "notificare") < loc(n, 'intreabaSiAplicaEgenius(admin, cfg, notata, "notificare")', "notificare"));
    /* O plata necunoscuta primeste acelasi raspuns ca un secret gresit: nu se afla daca exista. */
    assert.match(n, /if \(!rand\) return \{ fel: "neautorizata" \};/);
    /* Modulul nu scrie el insusi: semnul il pune `noteazaNotificareaEgenius`, starea o aplica regula din `server.ts`. */
    assert.ok(!/finalizeazaPlataComenzii|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(n));
  });
});

describe("⚠⚠ un refuz al datelor de acces opreste tot: nicio cerere nu mai pleaca cu ele", () => {
  const server = viu(SERVER);

  test("cine cheama banca e NUMARAT: pornirea, intrebarea, rambursarea si verificarea datelor, si nimeni altcineva", () => {
    const fisiere = [...MODULE, ACTIUNI, RUTA_START, RUTA_PUNTE, RUTA_INTOARCERE, RUTA_NOTIFICARE, CRON, PAGINA, PANOU_CONFIG, CASETA];
    const chemari: Record<string, number> = {};
    for (const f of fisiere) {
      const cod = viu(f).replace(/export async function \w+\(/g, "");
      for (const nume of ["initiazaPlataEgenius", "intreabaComandaEgenius", "ramburseazaLaEgenius", "verificaDateleDeAccesEgenius"]) {
        const n = deCateOri(cod, `${nume}(`);
        if (n > 0) chemari[`${f.split("/").pop()}::${nume}`] = n;
      }
    }
    assert.deepEqual(chemari, {
      "server.ts::initiazaPlataEgenius": 1,
      "server.ts::intreabaComandaEgenius": 2,
      "server.ts::ramburseazaLaEgenius": 1,
      "salvare.ts::verificaDateleDeAccesEgenius": 2,
    }, "a aparut un drum nou spre banca: trebuie sa treaca prin intrerupator (si, daca muta bani, prin registru)");
    /* Paginile, rutele si cronul nu ating clientul bancii nici macar prin import. */
    for (const f of [PAGINA, PANOU_CONFIG, CASETA, ACTIUNI, RUTA_START, RUTA_PUNTE, RUTA_INTOARCERE, RUTA_NOTIFICARE, CRON]) {
      assert.ok(!/egenius\/client"/.test(viu(f)), `${f} importa clientul bancii`);
    }
    for (const f of [RECONCILIERE, INTOARCERE, NOTIFICARE, PUNTE, DIN_PANOU]) assert.ok(!/from "\.\/client"/.test(viu(f)), `${f} importa clientul bancii`);
  });

  test("⚠ orice intrebare trece prin ACEEASI poarta (`piedicaIntrebariiEgenius`), inaintea cererii", () => {
    assert.match(server, /export function configPotrivita\(cfg: EgeniusConfig, plata: Pick<RandPlata, "merchant_id">\): boolean \{\s*return piedicaIntrebariiEgenius\(cfg, plata\) === null;\s*\}/);
    const f = intre(server, "export async function intreabaSiAplicaEgenius", "export function indicatorulSePotriveste");
    const cerere = loc(f, "intreabaComandaEgenius(", "intrebare");
    assert.ok(loc(f, 'if (!plata.sesiune_id) return { fel: "sarita"', "intrebare") < cerere, "o plata care n-a pornit la banca se intreaba");
    assert.ok(loc(f, 'if (piedica) return { fel: "sarita", mesaj: PIEDICA_IN_JURNAL[piedica] };', "intrebare") < cerere);
    /* Refuzul de acces pune intrerupatorul chiar aici, oricine ar fi intrebat. */
    assert.match(f, /if \(r\.fel === "refuz"\) \{\s*if \(r\.deAcces\) \{\s*await noteazaAccesulRefuzatEgenius\(admin, cfg, \{/);
    /* Iar intrerupatorul marcheaza configurarea din mana apelantului PE LOC, inaintea oricarei scrieri in baza. */
    const nota = intre(server, "export async function noteazaAccesulRefuzatEgenius", "export async function noteazaPrimireaEgenius");
    assert.ok(loc(nota, "cfg.acces_refuzat_la = new Date().toISOString();", "nota de refuz") < loc(nota, 'admin.rpc("egenius_noteaza_refuz"', "nota de refuz"));
    const piedica = intre(viu("src/lib/egenius/config.ts"), "export function piedicaIntrebariiEgenius", "export type CampEgenius");
    assert.match(piedica, /if \(cfg\.merchant_id !== plata\.merchant_id\) return "alte_date";/);
    assert.match(piedica, /if \(cfg\.acces_refuzat_la\) return "acces_refuzat";/);
    assert.match(piedica, /if \(!areParolaInClarEgenius\(cfg\)\) return "parola_necitita";/);
  });

  test("⚠ pornirea: fara configurare buna nu pleaca nimic, iar dupa un refuz de acces nu mai urmeaza nicio cerere", () => {
    const f = intre(server, "export async function pornestePlataEgenius", "function vesteaDeConfigurare");
    const intaiaIntrebare = loc(f, "intreabaSiAplicaEgenius(", "pornire");
    const initiere = loc(f, "initiazaPlataEgenius(", "pornire");
    assert.ok(loc(f, "if (!egeniusGata(raw))", "pornire") < intaiaIntrebare);
    assert.ok(loc(f, "if (!egeniusPoateChema(raw)) {", "pornire") < intaiaIntrebare, "o parola nedecriptata ar pleca la banca");
    assert.ok(intaiaIntrebare < initiere, "plata noua porneste inaintea intrebarii despre cele vechi");
    /* Se intreaba numai platile care trec de poarta, si cel mult patru. */
    assert.match(f, /const deIntrebat = deJudecat\.filter\(\(x\) => configPotrivita\(cfg, x\)\)\.slice\(0, MAX_INTREBATE_LA_PORNIRE\);/);
    /* Refuz de acces la intrebare: se IESE (nici celelalte plati, nici pornirea); intrerupatorul l-a pus intrebarea. */
    assert.match(f, /if \(r\.fel === "refuz" && r\.deAcces\) \{\s*return \{ ok: false, status: 502, mesaj: NEPORNITA \};\s*\}/);
    /* Refuz al datelor de acces la pornire: intrerupatorul, apoi nimic. */
    const dupaInitiere = f.slice(initiere);
    assert.match(dupaInitiere, /if \(refuzulOpresteAccesulEgenius\(motiv\)\) \{\s*await noteazaAccesulRefuzatEgenius\(admin, cfg, \{/);
    assert.equal(deCateOri(dupaInitiere, "initiazaPlataEgenius("), 1);
    assert.ok(!/intreabaSiAplicaEgenius\(|intreabaComandaEgenius\(/.test(dupaInitiere), "dupa pornire se mai intreaba ceva la banca");
  });

  test("⚠⚠ rambursarea: poarta, intrebarea si aplicarea raspunsului, abia apoi restul, din registru; un refuz de acces o opreste", () => {
    const f = intre(server, "export async function ramburseazaPlataEgenius", "export async function inchidePlataDeschisaEgenius");
    const locuri = [
      "if (piedica) return { ok: false, mesaj: PIEDICA_PENTRU_OM[piedica] };",
      "intreabaComandaEgenius(cred, plata.id)",
      'aplicaCitireaEgenius(admin, plata, r0.comanda, "panou")',
      "if (citire.contestatie || curenta.contestata) {",
      "if (citire.intorsBani === null || intorsStiut === null) {",
      "const ramas = citire.incasatBani - intors;",
      "if (ramas <= 0) {",
      'fel: "rambursare_ceruta"',
      "await cuRegistru(",
      "ramburseazaLaEgenius(cred, plata.id, idRambursare, corpulRambursariiEgenius(ramas))",
    ].map((bucata) => loc(f, bucata, "rambursare"));
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea rambursarii s-a schimbat: ${locuri.join(", ")}`);
    assert.equal(deCateOri(f, "ramburseazaLaEgenius("), 1);
    assert.match(f, /if \(r0\.fel === "refuz" && r0\.deAcces\) \{\s*await noteazaAccesulRefuzatEgenius\(admin, cfg, \{[^}]*\}\);\s*return \{ ok: false,/);
    /* Refuzul de acces vazut in apel pune intrerupatorul DUPA registru, ca sa nu atarne de soarta randului de registru. */
    assert.match(f, /if \(vazut\.refuzDeAcces !== null\) \{\s*await noteazaAccesulRefuzatEgenius\(admin, cfg,/);
    /* Starea comenzii nu se scrie de aici: dupa cerere se intreaba din nou banca, pe regula comuna. */
    assert.ok(!/finalizeazaPlataComenzii|baniiSAuIntors|\.from\("orders"\)/.test(f));
    assert.ok(loc(f, 'await noteaza("rambursare", r.valoare.rezultat);', "rambursare") < loc(f, 'intreabaSiAplicaEgenius(admin, cfg, curenta, "panou")', "rambursare"));
  });

  test("⚠ rezultatul lui „Verifică legătura” se spune si printr-un toast: cardul se monteaza din nou cand starea salvata se schimba", () => {
    const pagina = viu(PAGINA);
    /* Cheia de montare tine starea datelor de acces: de aici vine remontarea. */
    assert.match(pagina, /JSON\.stringify\(\[initial, stare\.accesRefuzatLa, stare\.legaturaVerificata\]\)/);
    assert.match(pagina, /<EgeniusConfigClient key=\{versiune\}/);
    const verifica = intre(viu(PANOU_CONFIG), "function verifica(", "function deconecteaza(");
    assert.match(verifica, /if \(r\.fel === "buna"\) toast\.success\("UniCredit eGenius a primit datele de acces salvate\."\);/);
    /* Toastul vine inaintea reincarcarii, in aceeasi ramura. */
    assert.ok(verifica.indexOf("toast.success(") < verifica.indexOf("router.refresh()"));
  });

  test("⚠ salvarea si „Verifică legătura”: cate o singura cerere, dupa plafonul pe ora; datele refuzate nu se salveaza si nu se mai trimit", () => {
    const s = viu(SALVARE);
    const salvare = intre(s, "export async function salveazaEgenius", "export async function verificaLegaturaSalvataEgenius");
    const verificare = s.slice(s.indexOf("export async function verificaLegaturaSalvataEgenius"));
    assert.match(s, /export const VERIFICARI_EGENIUS_PE_ORA = 6;/);
    for (const [nume, f] of [["salvare", salvare], ["verificare", verificare]] as const) {
      assert.equal(deCateOri(f, "verificaDateleDeAccesEgenius("), 1, nume);
      assert.ok(loc(f, "egenius-verificare:${businessId}", nume) < loc(f, "verificaDateleDeAccesEgenius(", nume), `${nume}: plafonul pe ora vine dupa cerere`);
    }
    /* Salvarea care schimba doar comutatoarele nu trimite nimic. */
    assert.ok(loc(salvare, 'if (plan.fel === "comutatoare") {', "salvare") < loc(salvare, "verificaDateleDeAccesEgenius(", "salvare"));
    assert.match(intre(salvare, 'if (plan.fel === "comutatoare") {', "const date = plan.date;"), /return \{\s*success: true, verificata: null,/);
    /* `input` vine din browser: se citeste numai prin planul salvarii. */
    assert.match(salvare, /const plan = planulSalvariiEgenius\(vechea, input\);/);
    /* Datele refuzate nu se mai trimit nici din butonul de verificare; nici o parola care nu se poate citi. */
    assert.ok(loc(verificare, "if (cfg.acces_refuzat_la) {", "verificare") < loc(verificare, "verificaDateleDeAccesEgenius(", "verificare"));
    assert.ok(loc(verificare, "if (!areParolaInClarEgenius(cfg))", "verificare") < loc(verificare, "verificaDateleDeAccesEgenius(", "verificare"));
    /* Un refuz dovedit nu salveaza nimic din formular. */
    const refuzate = intre(salvare, 'if (v.fel === "credentiale") {', "const urmare = urmareaVerificariiEgenius(");
    assert.ok(!/scrieSiReciteste\(/.test(refuzate), "o parola refuzata de banca se salveaza");
    assert.match(refuzate, /success: false, fel: "refuzate"/);
  });

  test("⚠ cronul: o plata a unui magazin cu datele refuzate ori schimbate nu se intreaba, pe nicio trecere", () => {
    const c = viu(RECONCILIERE);
    const treceri = intre(c, "for (const p of deIntrebat) {", "sarite += laRand - deIntrebat.length;");
    assert.ok(loc(treceri, "if (!cfg || !configPotrivita(cfg, p)) {", "trecerile 1-5") < loc(treceri, 'intreabaSiAplicaEgenius(admin, cfg, p, "cron")', "trecerile 1-5"));
    /* Paza (trecerea 6) se bizuie pe poarta din `intreabaSiAplicaEgenius`: o plata care n-o trece e „sarita”, fara cerere. */
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "if (taceri.oprit() &&");
    assert.match(paza, /if \(r\.fel === "sarita"\) \{ await amana\(p\.id, cadenta\); continue; \}/);
    /* O configurare pe magazin pentru toata rularea: marcata pe loc la primul refuz, opreste si restul platilor lui. */
    assert.match(c, /const configuri = new Map<string, EgeniusConfig \| null>\(\);/);
  });

  test("⚠ deschiderea paginii de configurare nu trimite nimic la banca", () => {
    const p = viu(PAGINA);
    assert.ok(!/egenius\/(client|salvare|server|din-panou|notificare|punte|reconciliere|intoarcere)"/.test(p), "pagina importa ceva care poate chema banca");
    assert.ok(!/\bfetch\(/.test(p));
    /* Din baza doar citeste (`.update(` de pe amprenta paginii e al lui `createHash`, nu al bazei). */
    const operatii = [...p.matchAll(/\.from\("[a-z_]+"\)\s*\.(\w+)\(/g)].map((x) => x[1]);
    assert.ok(operatii.length >= 3, `citiri gasite: ${operatii.length}`);
    assert.deepEqual([...new Set(operatii)], ["select"], "pagina scrie in baza la deschidere");
    assert.ok(!/\.rpc\(/.test(p), "pagina cheama o functie a bazei la deschidere");
  });
});

describe("pornirea platii", () => {
  const f = intre(viu(SERVER), "export async function pornestePlataEgenius", "function vesteaDeConfigurare");

  test("⚠ plafonul durabil se consuma abia dupa ce stim ca comanda exista, iar comanda platita ori anulata nu porneste nimic", () => {
    assert.ok(loc(f, "if (!order) return", "pornire") < loc(f, "consumaLimita(`pay-start:${order.id}`", "pornire"));
    const primaPlata = loc(f, '.from("egenius_plati")', "pornire");
    for (const garda of [
      'if (order.payment_method !== "egenius")',
      'if (order.payment_status === "paid" || order.payment_status === "refunded") {',
      'if (order.status === "cancelled" || order.status === "refunded")',
      "if (!egeniusGata(raw))",
      "if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0)",
    ]) assert.ok(loc(f, garda, "pornire") < primaPlata, garda);
    assert.match(f, /\.eq\("id", p\.orderId\)\.eq\("business_id", p\.businessId\)/, "comanda nu se cauta in magazinul din cerere");
  });

  test("⚠⚠ o plata facuta ori pre-autorizata opreste alta, iar platile deschise se INTREABA inaintea uneia noi", () => {
    const iFacuta = loc(f, 'if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();', "pornire");
    const iIntrebare = loc(f, 'intreabaSiAplicaEgenius(admin, cfg, x, "pornire")', "pornire");
    const iScriere = loc(f, ".insert({", "pornire");
    assert.ok(iFacuta < iIntrebare && iIntrebare < iScriere);
    /* Fara raspuns despre o plata deschisa nu se porneste alta (cel mult o zi), afara de pagina ei inca vie. */
    assert.match(f, /if \(r\.fel !== "nelamurita" && refolosibila\) return \{ ok: true, adresa: adresaPuntii\(x\.id\) \};\s*if \(varsta < NESTIUTA_OPRESTE_MS\) return \{ ok: false, status: 503, mesaj: NEVERIFICATA \};/);
    /* Pagina se refoloseste numai pe aceeasi suma, cu acelasi fel de plata, cat mai traieste. */
    assert.match(f, /const refolosibila = deschisa\(x\) && Number\(x\.suma_bani\) === sumaBani && x\.operatie === cfg\.operatie && paginaBanciiSePoateDeschide\(x\);/);
    /* In mijlocul verificarii 3-D Secure nu se porneste o a doua plata. */
    assert.match(f, /if \(r\.stare === "in_curs" && varsta < IN_CURS_OPRESTE_MS\) return \{ ok: false, status: 409, mesaj: IN_VERIFICARE \};/);
    /* „Reusit” pe pagina bancii, fara bani vazuti: nicio plata noua, pe niciunul dintre cele trei drumuri. */
    assert.equal(deCateOri(f, "mesaj: REUSITA_IN_VERIFICARE"), 3);
  });

  test("⚠ randul se scrie INAINTEA apelului, iar sesiunea inainte ca omul sa fie trimis la plata (prin pagina-punte)", () => {
    const iRand = loc(f, 'stare: "creata",', "pornire");
    const iApel = loc(f, "initiazaPlataEgenius(", "pornire");
    const iSesiune = loc(f, "sesiune_id: r.sessionId,", "pornire");
    const iTrimis = loc(f, "return { ok: true, adresa: adresaPuntii(plata.id) };", "pornire");
    assert.ok(iRand < iApel && iApel < iSesiune && iSesiune < iTrimis);
    assert.match(f, /\.eq\("id", plata\.id\)\.eq\("stare", "creata"\)\s*\.select\("id"\);\s*if \(error \|\| !scrise \|\| scrise\.length === 0\) \{/);
    /* Adresa de intoarcere a platformei se judeca INAINTE de orice scriere: una gresita opreste toate platile. */
    assert.ok(loc(f, "if (!adresaDeIntoarcereBunaEgenius(adresaIntoarcerii(id), ingaduieIntoarcereaLocala)) {", "pornire") < loc(f, ".insert({", "pornire"));
    /* Adresa de notificare pleaca numai cu secretul notificarilor salvat si numai pe https. */
    assert.match(f, /const notificare = secretulNotificarilorEgenius\(cfg\) && adresaDeNotificareBunaEgenius\(adresaNotificarii\(id\)\) \? adresaNotificarii\(id\) : null;/);
    /* Ruta intoarce adresa puntii sub numele citit de vitrina (`redirectUrl`). */
    const ruta = viu(RUTA_START);
    assert.match(ruta, /if \(r\.ok\) return NextResponse\.json\(\{ redirectUrl: r\.adresa \}\);/);
    assert.match(ruta, /pornestePlataEgenius\(createAdminClient\(\), \{ orderId, businessId \}\)/);
  });

  test("pagina de confirmare ofera reincercarea si pentru UniCredit eGenius", () => {
    assert.match(readFileSync("src/app/(public)/[slug]/confirm/page.tsx", "utf8"), /PROCESATORI_CU_REINCERCARE[^\n]*"egenius"/);
  });

  test("⚠⚠ porniri sosite deodata: indexul „in pregatire” e acelasi in migratie, in cod si in baza de proba, iar pornirea reciteste INAINTE de banca", () => {
    assert.ok(viu(SERVER).includes('const INDEX_IN_PREGATIRE = "egenius_plati_in_pregatire_idx";'));
    assert.ok(readFileSync("src/lib/egenius/baza-de-proba.ts", "utf8")
      .includes('{ nume: "egenius_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },'), "baza de proba nu mai are indexul din migratie");
    /* A doua scriere cade pe index si se opreste. */
    assert.ok(f.includes('if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {'));
    /* Ordinea: randurile moarte se inchid, randul se scrie, platile se recitesc, abia apoi pleaca cererea la banca. */
    const locuri = [
      'inchidePlataDeschisaEgenius(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA)',
      'stare: "creata",',
      ".limit(lista.length + 1);",
      "acum.some((x) => x.id !== id && !stiute.has(x.id))",
      "await initiazaPlataEgenius(credentiale, corp)",
    ].map((bucata) => f.indexOf(bucata));
    assert.ok(locuri.every((l) => l > 0), `lipseste o bucata: ${locuri.join(", ")}`);
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat: ${locuri.join(", ")}`);
    /* Cronul inchide randurile uitate cu acelasi motiv, pe nume. */
    assert.ok(viu(RECONCILIERE).includes('inchidePlataDeschisaEgenius(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)'));
  });

  test("⚠ vestile de configurare au cate un plafon PE MOTIV: una spusa nu o inghite pe cea de dupa schimbarea omului", () => {
    const s = viu(SERVER);
    assert.ok(f.includes("consumaLimita(`egenius-configurare:${p.businessId}:${motiv}`, 1, 6 * 3600)"));
    /* Vestea de rezerva despre accesul refuzat (cand baza n-a putut nota refuzul) are plafonul ei. */
    const acces = intre(s, "export async function noteazaAccesulRefuzatEgenius", "export async function noteazaPrimireaEgenius");
    assert.ok(acces.includes("consumaLimita(`egenius-configurare:${p.businessId}:acces`, 1, 6 * 3600)"));
    assert.ok(!s.includes("`egenius-configurare:${p.businessId}`"));
    assert.equal(s.split("egenius-configurare:").length - 1, 2);
  });

  test("⚠ ruta de pornire: plafonul pe adresa si forma id-urilor se judeca INAINTE de a atinge baza; un corp `null` e 400, nu 500", () => {
    const r = viu(RUTA_START);
    const client = loc(r, "createAdminClient()", "ruta de pornire");
    const plafon = loc(r, "if (!rateLimit(`pay-start:${clientIp(request)}`, 10, 60_000)) {", "ruta de pornire");
    assert.ok(plafon < loc(r, "await request.json()", "ruta de pornire"), "corpul se citeste inaintea plafonului");
    assert.ok(loc(r, "if (!UUID.test(orderId) || !UUID.test(businessId)) {", "ruta de pornire") < client, "baza se atinge inaintea formei id-urilor");
    assert.match(r, /typeof corp\?\.orderId === "string"/);
    assert.match(r, /typeof corp\?\.businessId === "string"/);
    assert.match(r, /const r = await pornestePlataEgenius\(createAdminClient\(\), \{ orderId, businessId \}\);/);
    assert.equal(deCateOri(r, "createAdminClient()"), 1);
  });
});

describe("pagina-punte (trecerea spre pagina bancii)", () => {
  test("⚠ ruta e numai poarta: GET, plafonul si forma id-ului inaintea bazei; din adresa numai semnul reusitei", () => {
    const r = viu(RUTA_PUNTE);
    assert.match(r, /export async function GET/);
    assert.ok(!/export async function POST/.test(r));
    assert.ok(!/formData|request\.json|request\.text|request\.body|request\.headers/.test(r), "puntea citeste ceva din cerere");
    assert.ok(loc(r, "rateLimit(`egenius-punte:${clientIp(request)}`, 30, 60_000)", "punte") < loc(r, "createAdminClient()", "punte"));
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return acasa();', "punte") < loc(r, "createAdminClient()", "punte"));
    assert.deepEqual([...r.matchAll(/searchParams\.get\("([^"]+)"\)/g)].map((x) => x[1]), ["resultIndicator"]);
    assert.ok(!/\.from\(|intreabaSiAplicaEgenius|logError/.test(r), "ruta puntii hotaraste ea insasi");
    /* Pagina poarta sesiunea platii: nu se tine in cache si nu se indexeaza. */
    assert.match(r, /const FARA_CACHE = "no-store, max-age=0";/);
    assert.ok(r.includes('"Cache-Control": FARA_CACHE,'));
    assert.ok(r.includes('"X-Robots-Tag": "noindex, nofollow",'));
  });

  test("⚠ pagina incarca biblioteca bancii de pe gazda ei si nu trimite formulare (`form-action` le-ar opri pe tacute)", () => {
    const p = viu(PUNTE);
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient/.test(p));
    const brut = readFileSync(PUNTE, "utf8");
    assert.ok(brut.includes("<script src=\"${escapeazaHtml(EGENIUS_SCRIPT_PLATA)}\""), "biblioteca bancii nu mai vine din constanta");
    /*
     * Biblioteca bancii duce omul pe pagina de plata schimbandu-i adresa (citita la integrare), nu trimitand un
     * formular. Un formular spre banca ar fi oprit de `form-action` din `next.config.ts`, care nu are gazda bancii:
     * plata n-ar mai porni, iar singurul semn ar fi in consola (lectia de la LibraPay, 06.12.2026).
     */
    assert.ok(!/<form/i.test(brut), "pagina-punte are un formular");
    const cfg = readFileSync("next.config.ts", "utf8");
    assert.ok(cfg.includes(`"script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",`), "politica nu mai lasa biblioteca bancii");
    assert.ok(!/form-action[^"]*unicredit/.test(cfg));
    assert.ok(!/source: "\/api\/egenius/.test(cfg), "pagina-punte are o politica a ei: proba asta trebuie rescrisa");
  });
});

describe("cronul", () => {
  /* Trecerile stau in modulul rulat in probe (`reconciliere.test.ts`); ruta e numai poarta. */
  const c = viu(RECONCILIERE);
  const ruta = viu(CRON);

  test("e programat din zece in zece minute, cere secretul de cron si nu tace cand citirea pica", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    const cron = vercel.crons.find((x) => x.path === "/api/cron/egenius-reconciliere");
    assert.ok(cron, "cronul nu e programat");
    assert.equal(cron!.schedule, "1,11,21,31,41,51 * * * *");
    /* Ruta: secretul, clientul de sistem, bugetul rularii si statusul raspunsului. Nimic altceva. */
    assert.match(ruta, /if \(!verificaCron\(req\)\) \{\s*return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\);/);
    assert.ok(
      loc(ruta, "if (!verificaCron(req)) {", "ruta cronului") < loc(ruta, "reconciliazaEgenius(createAdminClient(), { bugetMs: BUGET_MS })", "ruta cronului"),
      "cronul ruleaza inaintea portii",
    );
    assert.match(ruta, /export const maxDuration = 120;\s*const BUGET_MS = maxDuration \* 1000 - 40_000;/);
    assert.match(ruta, /return NextResponse\.json\(r, \{ status: r\.ok \? 200 : 503 \}\);/);
    assert.ok(!/\.from\(|intreabaSiAplicaEgenius|inchidePlataDeschisaEgenius|logError/.test(ruta), "ruta cronului hotaraste ea insasi");
    /* Modulul: fara Next si fara sa-si faca singur clientul de sistem; citirea picata nu arata ca „nimic de facut”. */
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|verificaCron/.test(c), "modulul reconcilierii atinge Next ori isi face singur clientul");
    assert.match(c, /export async function reconciliazaEgenius\(admin: Admin, optiuni: \{ bugetMs: number \}\): Promise<RezultatReconciliere> \{/);
    assert.match(c, /if \(eCitire\) \{\s*await logError\(\{ action: ACTIUNE, message: `citirea platilor a esuat: \$\{eCitire\.message\}`, severity: "critical" \}\);\s*return \{ ok: false, error: "citire esuata" \};/);
    for (const trecere of ['intreabaSiAplicaEgenius(admin, cfg, p, "cron")', "inchidePlataDeschisaEgenius(admin, p,", "spuneCaEgeniusNuRaspunde(admin, businessId,"]) {
      assert.ok(c.includes(trecere), trecere);
    }
  });

  test("⚠⚠ o plata deschisa NU se inchide fara un raspuns al bancii", () => {
    /* O singura inchidere in cron: randul „creata” fara sesiune (pornirea a murit inainte de raspunsul bancii). */
    assert.equal(deCateOri(c, "inchidePlataDeschisaEgenius("), 1);
    assert.match(c, /if \(!p\.sesiune_id\) \{\s*if \(p\.stare === "creata" && varsta > CREATA_UITATA_MS\s*&& await inchidePlataDeschisaEgenius\(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA\)\) uitate\+\+;/);
    /* Restul se inchid numai prin citirea bancii (`aplicaCitireaEgenius`); cronul scrie el insusi numai locul din rand. */
    const scrieri = [...c.matchAll(/\.update\(\{([^}]*)\}\)/g)].map((x) => x[1].trim().split(":")[0]);
    assert.deepEqual([...new Set(scrieri)], ["interogata_la"], "cronul scrie altceva decat locul din rand");
    assert.ok(!/finalizeazaPlataComenzii|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(c));
    /* Comerciantul afla cand despre o plata nu s-a putut afla nimic de sase ore. */
    assert.match(c, /const FARA_RASPUNS_DE_SPUS_MS = 6 \* ORA;/);
    assert.ok(c.includes("inceput - Date.parse(p.created_at) > FARA_RASPUNS_DE_SPUS_MS"));
  });

  test("⚠ paza banilor intorsi: TOATE platile incasate din ultimele 120 de zile, iar o intrebare picata nu e „nimic intors”", () => {
    assert.match(c, /const ZILE_PAZA = 120;/);
    const citire = intre(c, "const { data: deVerificat, error: eVerificat } = await admin", ".limit(MAX_PAZA);");
    assert.match(citire, /\.eq\("stare", "platita"\)\s*\.gte\("created_at", iso\(Date\.now\(\) - ZILE_PAZA \* ZI\)\)/);
    /* Si cele in plus ori nelegate de comanda: o rambursare facuta din portalul bancii se afla numai asa. */
    assert.ok(!/intors_bani|order_id|orders/.test(citire), "paza nu mai vede toate platile incasate");
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "if (taceri.oprit() &&");
    assert.match(paza, /if \(intoarsaToata\(p\)\) \{ await amana\(p\.id, \(ZILE_PAZA \+ 1\) \* ZI\); continue; \}/);
    assert.match(paza, /await faraRaspunsDeFolosit\(p, r\);\s*await amana\(p\.id, PAZA_REIA_MS\);/);
    /* Abia dupa un raspuns bun plata isi ia pauza ei obisnuita. */
    assert.match(paza, /if \(r\.fel === "aplicata"\) \{[^}]*await amana\(p\.id, cadenta\);\s*continue;\s*\}/);
    /* Cand banca tace, restul raman pentru rularea urmatoare. */
    assert.match(c, /const gata = \(\) => Date\.now\(\) > termen \|\| taceri\.oprit\(\);/);
    assert.equal(deCateOri(c, "if (gata()) { sarite++; continue; }"), 2);
  });

  test("⚠ tacerile bancii se numara O DATA pe rulare: conturile de test si cele reale sunt pe aceeasi gazda", () => {
    assert.match(c, /const taceri = socotealaTacerilorEgenius\(\);/);
    assert.ok(!c.includes("TACERI_LA_RAND"), "pragul sta in regula pura (`stari.ts`), nu in cron");
    /* Daca vreodata contul de test ar avea alta gazda, tacerile trebuie numarate pe mediu (ca la ING WebPay). */
    assert.equal(new URL(adresaApiEgenius(ID_TEST)).host, new URL(adresaApiEgenius(CFG_GATA.merchant_id)).host);
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `egenius_config` pe AMBELE drumuri (altfel orice comanda eGenius e refuzata)", () => {
    const o = viu("src/lib/actions/order.actions.ts");
    assert.equal((o.match(/ingwebpay_config, egenius_config/g) ?? []).length, 2);
  });

  test("⚠ Setarile, vitrina si paginile citesc `egenius_config` (altfel UniCredit eGenius pare „neconfigurat”)", () => {
    /* Selectul Setarilor l-a lipsit pana la 07.12.2026: la Metode de plata, metoda aparea neconfigurata. */
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /egenius_config/, f);
    }
    assert.ok(readFileSync("src/components/dashboard/SettingsClient.tsx", "utf8").includes('egenius: "UniCredit eGenius"'));
  });

  test("cardul UniCredit eGenius e livrat in pagina Integrari (nu „in curand”), duce la configurare si are ghid", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/unicredit\.png", id: "egenius" \}/);
    assert.ok(!/unicredit\.png", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "egenius" \? "\/dashboard\/features\/egenius"/);
    assert.match(pagina, /integration\.id === "egenius" \? egeniusActive/);
    assert.match(pagina, /egeniusActive = egeniusGata\(settings\?\.egenius_config\);/);
    for (const fisier of ["public/integrations/unicredit.png", PAGINA]) assert.ok(existsSync(fisier), fisier);
    assert.deepEqual(GHIDURI_INTEGRARI.egenius, ["plati-si-facturare", "cum-conectezi-unicredit-egenius"]);
    /* Sigla de la comanda e aceeasi ca in panou (masurata la 375 px). */
    assert.ok(readFileSync("src/components/storefront/sections/checkout/AlegereMetodaPlata.tsx", "utf8")
      .includes('egenius: { src: "/integrations/unicredit.png", inaltime: "h-[18px]" },'));
  });

  test("⚠ pagina de configurare nu coboara secretele in browser, iar managerul de parole nu le completeaza", () => {
    const p = viu(PAGINA);
    assert.match(p, /mascheazaConfig\("egenius_config", settings\?\.egenius_config \?\? null\)/);
    assert.match(p, /getCachedBusinessWithSettings\(user\.id, "integrari\.vede"\)/);
    const c = viu(PANOU_CONFIG);
    /* Secretele pleaca la server numai daca omul a scris unul; gol inseamna „pastreaza-l pe cel salvat”. */
    assert.match(c, /api_password: "", secret_notificari: "" \}\),\s*\[initialConfig\]/);
    /*
     * ⚠ Niciun `maxLength` pe campurile datelor de acces: browserul ar taia pe tacute un text lipit prea lung, iar ce
     * ramane ar pleca la banca. Lungimea o judeca serverul (`gresealaConfigEgenius`), care o spune in cuvinte.
     */
    for (const camp of ["egenius-merchant", "egenius-parola", "egenius-secret"]) {
      const inceput = loc(c, `<Input id="${camp}"`, "panou");
      const eticheta = c.slice(inceput, c.indexOf("/>", inceput));
      assert.ok(eticheta.length > 20, camp);
      assert.ok(!/maxLength/.test(eticheta), `${camp}: maxLength taie pe tacute`);
      if (camp !== "egenius-merchant") {
        assert.match(eticheta, /type="password"/, camp);
        assert.match(eticheta, /autoComplete="new-password"/, `${camp}: managerul de parole l-ar completa`);
      }
    }
    /* Confirmarile sunt dialoguri ale paginii, cu textul serverului: nu `window.confirm`, care se apasa din reflex. */
    assert.ok(!/window\.confirm|\bconfirm\(|\balert\(/.test(c));
    /* Butonul de verificare nu apare cu datele refuzate. */
    assert.match(c, /configurat && !refuzate/);
  });

  test("⚠ actiunile panoului: numai poarta; fiecare isi verifica omul, iar urmele poarta numele integrarii", () => {
    const a = viu(ACTIUNI);
    assert.match(a, /const \{ magazinulMeuSauNimic \} = poartaIntegrarii\("UniCredit eGenius"\);/);
    assert.deepEqual(
      [...a.matchAll(/^export async function (\w+)/gm)].map((x) => x[1]).sort(),
      ["deconecteazaEgenius", "platileEgeniusAleComenzii", "rambourseazaPrinEgenius", "salveazaConfigEgenius", "verificaLegaturaEgenius", "verificaPlataEgenius"],
      "o actiune noua: daca muta bani, cere registru, cheie de idempotenta si fisa rescrisa",
    );
    const salvare = intre(a, "export async function salveazaConfigEgenius", "export async function verificaLegaturaEgenius");
    assert.match(salvare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.match(salvare, /salveazaEgenius\(createAdminClient\(\), businessId, input, \{ userId: om\.userId \}\)/);
    /* „Verifică legătura” e o scriere (bifeaza ori opreste): cere dreptul de a administra, nu doar de a vedea. */
    const verificare = intre(a, "export async function verificaLegaturaEgenius", "export type RezultatDeconectareEgenius");
    assert.match(verificare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    const plati = intre(a, "export async function platileEgeniusAleComenzii", "async function comandaOmului");
    assert.match(plati, /magazinulOmului\(VEDE_COMENZI_DIN_AFARA, businessId\)/);
    /* ⚠ Verificarea si rambursarea cer dreptul pe magazinul COMENZII, nu pe unul din cerere, inainte de orice. */
    const comanda = intre(a, "async function comandaOmului", "export async function verificaPlataEgenius");
    assert.match(comanda, /magazinulMeuSauNimic\(supabase, user\.id, order\.business_id, cerinta, "id, slug"\)/);
    for (const garda of [
      'if (!user) return { ok: false, error: "Neautorizat" };',
      'if (!order) return { ok: false, error: "Comanda nu există" };',
      'if (!biz) return { ok: false, error: "Acces interzis" };',
    ]) assert.ok(comanda.includes(garda), garda);
    const verificaPlata = intre(a, "export async function verificaPlataEgenius", "export async function rambourseazaPrinEgenius");
    assert.match(verificaPlata, /comandaOmului\("comenzi\.editeaza", orderId\)/);
    assert.ok(loc(verificaPlata, "if (!c.ok) return", "verificaPlataEgenius") < loc(verificaPlata, "verificaPlataEgeniusDinPanou(", "verificaPlataEgenius"));
    /* Rambursarea muta bani: cere `comenzi.anuleaza`, iar banii plecati raman in jurnalul magazinului. */
    const rambursare = a.slice(a.indexOf("export async function rambourseazaPrinEgenius"));
    assert.match(rambursare, /comandaOmului\("comenzi\.anuleaza", orderId\)/);
    assert.ok(loc(rambursare, "if (!c.ok) return", "rambourseazaPrinEgenius") < loc(rambursare, "ramburseazaDinPanouEgenius(", "rambourseazaPrinEgenius"));
    assert.match(rambursare, /actiune: "comenzi\.plata_rambursata", permisiune: "comenzi\.anuleaza"/);
    /* ⚠ Un id gol venit din browser NU inseamna „plata comenzii”: ar intoarce banii altei plati decat cea aleasa. */
    assert.ok(rambursare.includes("...(idPlata === undefined || idPlata === null ? {} : { idPlata: String(idPlata) }),"), "un id gol ajunge plata comenzii");
    /* In jurnalul magazinului intra numai banii care au plecat acum (nu un „deja”), cu suma in lei. */
    assert.equal(deCateOri(rambursare, "noteazaFaptaCuDetaliu("), 1);
    assert.ok(loc(rambursare, "if (!r.deja) {", "rambursare") < loc(rambursare, "noteazaFaptaCuDetaliu(", "rambursare"));
    assert.ok(!/if \(r\.deja\)/.test(rambursare), "jurnalul scrie si cand n-a plecat nimic");
    assert.ok(rambursare.includes('detaliulRambursarii(c.order.order_number, r.sumaBani / 100, "UniCredit eGenius")'), "suma din jurnal nu e in lei");
    /* AC022-AC024: comanda se cauta dupa id-ul cerut, iar plata aleasa ajunge NESCHIMBATA la verificare. */
    assert.ok(comanda.includes('.eq("id", String(orderId ?? "")).maybeSingle();'), "comanda nu se mai cauta dupa id-ul cerut");
    assert.ok(verificaPlata.includes('businessId: c.order.business_id, orderId: c.order.id, idPlata: String(idPlata ?? ""),'), "plata aleasa nu ajunge la verificare");
    /* AC018-AC021: ce s-a schimbat la integrare (salvata, refuzata, oprita) se vede pe loc: paginile ei se reimprospateaza. */
    assert.ok(salvare.includes('if (r.success || r.fel === "refuzate") reimprospateazaIntegrarea(om.slug);'), "salvarea refuzata nu reimprospateaza");
    assert.ok(verificare.includes('if (r.fel === "buna" || r.fel === "neingaduita" || r.fel === "credentiale") reimprospateazaIntegrarea(om.slug);'),
      "verificarea refuzata nu reimprospateaza");
    assert.ok(verificaPlata.includes("if (r.accesOprit) reimprospateazaIntegrarea(c.slug);"), "accesul oprit la verificare nu reimprospateaza");
    assert.match(rambursare, /if \(!r\.success\) \{\s*reimprospateazaIntegrarea\(c\.slug\);/, "rambursarea oprita nu reimprospateaza");
    const poarta = intre(a, "async function magazinulOmului", "function reimprospateazaIntegrarea");
    assert.ok(poarta.includes('if (!user) return { ok: false, error: "Neautorizat" };'));
    assert.ok(poarta.includes('if (!biz) return { ok: false, error: "Acces interzis" };'));
    /* Dreptul cerut de fiecare actiune ajunge NESCHIMBAT la poarta comuna, pe magazinul din cerere. */
    assert.ok(poarta.includes('magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug")'));
    for (const [nume, f, lucru] of [
      ["salvare", salvare, "salveazaEgenius("], ["verificare", verificare, "verificaLegaturaSalvataEgenius("], ["plati", plati, "platileEgeniusPentruPanou("],
    ] as const) assert.ok(loc(f, "if (!om.ok) return", nume) < loc(f, lucru, nume), `${nume}: lucreaza inaintea portii`);
    /* O singura scriere in tot fisierul: stergerea configurarii la deconectare. */
    assert.deepEqual(a.match(/\.update\([^)]*\)|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/g), [".update({ egenius_config: null })"]);
  });

  test("⚠⚠ deconectarea cu plati in drum cere confirmare, iar daca nu se pot numara nu se sterge nimic", () => {
    const a = viu(ACTIUNI);
    const f = intre(a, "export async function deconecteazaEgenius", "export async function platileEgeniusAleComenzii");
    assert.match(f, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.ok(loc(f, "if (!om.ok) return", "deconectare") < loc(f, "platiInDrumEgenius(", "deconectare"), "deconectarea lucreaza inaintea portii");
    const stergere = loc(f, ".update({ egenius_config: null })", "deconectare");
    /* Se sterge numai configurarea magazinului verificat de poarta: nu a altuia, nu a tuturor. */
    assert.ok(f.includes('.update({ egenius_config: null }).eq("business_id", businessId);'), "deconectarea nu e legata de magazin");
    assert.ok(loc(f, "if (confirmat !== true) {", "deconectare") < stergere);
    assert.ok(loc(f, "if (inDrum === null) {", "deconectare") < stergere);
    assert.ok(loc(f, 'if (inDrum > 0) return { success: false, fel: "confirmare", inDrum, error: intrebareaDeconectariiEgenius(inDrum) };', "deconectare") < stergere);
    /* Se numara aceleasi stari si aceeasi fereastra in care cronul mai intreaba. */
    const numarare = viu(DIN_PANOU).slice(viu(DIN_PANOU).indexOf("export async function platiInDrumEgenius"));
    assert.match(numarare, /\.in\("stare", \[\.\.\.STARI_DESCHISE_EGENIUS\]\)/);
    assert.match(numarare, /ZILE_PLATA_DESCHISA_EGENIUS \* 86_400_000/);
    assert.match(numarare, /if \(error\) return null;/);
    /* Panoul cere confirmarea intr-un dialog al paginii, cu textul serverului. */
    assert.match(intre(viu(PANOU_CONFIG), "function deconecteaza(", "return ("), /if \(r\.fel === "confirmare"\) \{\s*setDeConfirmat\(r\.error\);/);
  });

  test("⚠⚠ caseta comenzii: platile, „Verifică la bancă” si rambursarea platilor care NU sunt ale comenzii, fiecare cu dreptul ei", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "egenius" && \(\s*<EgeniusComandaPanel /);
    /* Schimbarea starii comenzii nu cheama nimic de la banca: rambursarea are butonul ei. */
    assert.ok(!/egenius/i.test(viu("src/lib/actions/order.actions.ts").replace(/egenius_config/g, "")), "schimbarea de status cheama ceva de la UniCredit eGenius");

    const caseta = viu(CASETA);
    assert.match(caseta, /useAreVoie\("comenzi\.editeaza"\)/);
    assert.match(caseta, /useAreVoie\("comenzi\.anuleaza"\)/);
    assert.match(caseta, /p\.poateVerifica && areVoieSaVerifice/);
    assert.match(caseta, /p\.poateRambursa && areVoieSaRamburseze/);
    assert.match(caseta, /title="Plăți UniCredit eGenius"/);
    assert.equal([...caseta.matchAll(/from "@\/lib\/actions\/egenius\.actions"/g)].length, 1);
    assert.match(caseta, /import \{ platileEgeniusAleComenzii, rambourseazaPrinEgenius, verificaPlataEgenius \} from "@\/lib\/actions\/egenius\.actions";/);
    /* Rambursarea pleaca numai din dialog, cu plata aleasa (id-ul ei). */
    assert.match(caseta, /rambourseazaPrinEgenius\(orderId, p\.id\)/);
    /* Numele butoanelor vin din `cuvinte.ts`: aceleasi le citeste omul in indrumari si in notificari. */
    assert.ok(caseta.includes("{BUTON_VERIFICA_EGENIUS}"));
    assert.ok(caseta.includes("{p.inPlus ? BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS : BUTON_RAMBURSEAZA_EGENIUS}"));
    for (const text of [BUTON_VERIFICA_EGENIUS, BUTON_RAMBURSEAZA_EGENIUS, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS]) {
      assert.ok(!caseta.includes(text), `caseta scrie de mana „${text}”`);
    }

    const d = viu(DIN_PANOU);
    /* ⚠ Citirile de aici pleaca cu clientul de SISTEM: fiecare e legata de magazinul verificat de poarta actiunii. */
    const citiri = [...d.matchAll(/admin\.from\("(\w+)"\)([\s\S]*?)(?:\.maybeSingle\(\)|\.limit\(|;)/g)];
    assert.equal(citiri.length, 7, "o citire noua in din-panou.ts: leag-o de magazin si numar-o aici");
    for (const [, tabel, lant] of citiri) assert.ok(lant.includes('.eq("business_id", '), `${tabel}: citire nelegata de magazin`);
    /* Id-ul platii vine din browser: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. */
    assert.match(d, /\.eq\("id", p\.idPlata\)\.eq\("business_id", p\.businessId\)\.eq\("order_id", p\.orderId\)\.maybeSingle\(\);/);
    const verificare = intre(d, "export async function verificaPlataEgeniusDinPanou", "export type RezultatRambursarePanouEgenius");
    /* Cu o piedica nu pleaca nimic; e aceeasi intrebare ca a cronului, fara o regula a ei despre bani. */
    const intrebare = loc(verificare, 'intreabaSiAplicaEgenius(admin, cfg, plata as RandPlata, "panou")', "verificarea din panou");
    for (const piedica of [
      'if (piedica === "deconectat" || !cfg) {', 'if (piedica === "alte_date") {', 'if (piedica === "acces_refuzat") {',
      'if (piedica === "parola_necitita") {', "egenius-panou:${p.businessId}",
    ]) assert.ok(loc(verificare, piedica, "verificarea din panou") < intrebare, piedica);
    assert.ok(!/finalizeazaPlataComenzii|payment_status:|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(d), "panoul are o regula a lui despre bani");
    /* Semnul reusitei nu ajunge in caseta, iar caseta nu primeste nici sesiunea platii. */
    assert.ok(!/indicator_succes/.test(intre(d, "export async function platileEgeniusPentruPanou", "export type RezultatVerificarePlataEgenius")));
    const tip = intre(viu("src/lib/egenius/panou.ts"), "export type PlataEgeniusPanou = {", "};");
    assert.ok(!/sesiune|indicator/i.test(tip), "caseta primeste sesiunea ori semnul reusitei");
  });

  test("⚠⚠ rambursarea platii comenzii: din caseta „Plată”, fara id; „a comenzii” se afla din comanda, nu din buton", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /result = await rambourseazaPrinEgenius\(order\.id\);/);
    assert.match(o, /poateAnula && order\.payment_method === "egenius"\s*&& order\.payment_status === "paid"\s*&& Boolean\(order\.egenius_order_id\) && \(/);
    const d = viu(DIN_PANOU);
    const f = intre(d, "export async function ramburseazaDinPanouEgenius", "export async function platiInDrumEgenius");
    /* Fara id, plata e cea din `orders.egenius_order_id`; „a comenzii” se judeca tot dupa comanda. */
    assert.match(f, /idPlata = order\.egenius_order_id;/);
    assert.match(f, /ramburseazaPlataEgenius\(admin, cfg \?\? citesteConfigEgenius\(null\), plata as RandPlata, plata\.id === order\.egenius_order_id\)/);
    assert.match(f, /\.eq\("id", idPlata\)\.eq\("business_id", p\.businessId\)\.eq\("order_id", order\.id\)\.maybeSingle\(\);/);
    /* Aici nu se socoteste nicio suma: o socoteste regula, dupa ce intreaba banca. */
    assert.ok(!/suma_bani|incasat|intors/.test(f));
  });

  test("⚠ pre-autorizarea, incasarea si banii intorsi se spun cu cuvintele din `cuvinte.ts`, in panou si in ghid", () => {
    const cuv = viu(CUVINTE);
    assert.match(cuv, /export const PORTAL_EGENIUS = "Merchant Administration";/);
    assert.match(cuv, /export const CUM_SE_ELIBEREAZA_EGENIUS = `din \$\{PORTAL_EGENIUS\} \(operația Void\)`;/);
    assert.ok(cuv.includes("(operația Capture)"));
    const c = viu(PANOU_CONFIG);
    for (const nume of ["CUM_SE_INCASEAZA_EGENIUS", "CUM_SE_INTORC_BANII_EGENIUS", "PORTAL_EGENIUS"]) assert.ok(c.includes(`{${nume}}`), nume);
    const ghid = readFileSync("src/lib/website/ajutor-categorii/plati-si-facturare.ts", "utf8");
    /* Numai ghidul lui: pana la urmatorul ghid (dupa el s-au adaugat altele, cu alte reguli si alte cuvinte). */
    const inceput = ghid.indexOf('slug: "cum-conectezi-unicredit-egenius"');
    const alNostru = ghid.slice(inceput, ghid.indexOf('slug: "', inceput + 10));
    assert.ok(alNostru.length > 2000, "ghidul UniCredit eGenius lipseste");
    for (const cuvant of [
      "Merchant Administration", "Capture", "Void", "Pre-autorizare", "Verifică legătura", "Primesc notificări de la bancă", "ePOS", "Order ID",
      BUTON_VERIFICA_EGENIUS, BUTON_RAMBURSEAZA_EGENIUS, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS, "Rambursează banii prin UniCredit eGenius",
    ]) {
      assert.ok(alNostru.includes(cuvant), `ghidul nu mai pomeneste „${cuvant}”`);
    }
  });

  test("⚠ vestile serverului numesc campul si butonul CU NUMELE din pagina de configurare (aceleasi constante)", () => {
    const s = viu(SERVER);
    const c = viu(PANOU_CONFIG);
    for (const nume of ["BUTON_VERIFICA_LEGATURA_EGENIUS", "ETICHETA_FELUL_PLATII_EGENIUS", "ETICHETA_NOTIFICARI_EGENIUS"]) {
      assert.ok(s.includes("„${" + nume + "}”"), `vestea serverului nu mai foloseste ${nume}`);
      assert.ok(c.includes("{" + nume + "}"), `pagina de configurare nu mai foloseste ${nume}`);
    }
    assert.match(c, /eticheta=\{ETICHETA_FELUL_PLATII_EGENIUS\}/);
  });

  test("⚠⚠ urmele de eroare ale salvarii numesc CAMPURILE, nu valorile: peticul (care poarta parola) nu ajunge in jurnal", () => {
    const s = viu(SALVARE);
    assert.deepEqual(s.match(/details: \{[^}]*\}/g), [
      "details: { campuri: Object.keys(petic) }",
      "details: { campuri: Object.keys(petic) }",
      "details: { campuri: lipsa }",
    ], "o urma noua a salvarii: nu are voie sa poarte peticul");
    assert.match(s, /const lipsa = Object\.keys\(petic\)\.filter\(\(camp\) => JSON\.stringify\(scrisa\[camp\]\) !== JSON\.stringify\(asteptata\[camp\]\)\);/);
  });

  test("⚠ vestea „nu am putut verifica” are plafonul ei: cel mult una pe zi de magazin, consumat INAINTEA vestii", () => {
    const s = viu(SERVER);
    const f = s.slice(s.indexOf("export async function spuneCaEgeniusNuRaspunde"));
    const plafon = loc(f, "if (!(await consumaLimita(`egenius-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;", "spuneCaEgeniusNuRaspunde");
    assert.ok(plafon < loc(f, "semnaleazaExpedierea(admin, {", "spuneCaEgeniusNuRaspunde"), "vestea pleaca inaintea plafonului");
    /* Fara nicio comanda de numit nu se consuma nici plafonul zilei. */
    assert.ok(loc(f, "if (numere.length === 0) return;", "spuneCaEgeniusNuRaspunde") < plafon);
  });
});

describe("textele", () => {
  test("ce citeste CUMPARATORUL e fara diacritice: rutele, intoarcerea, pagina-punte, mesajele de pornire", () => {
    for (const f of [RUTA_START, RUTA_PUNTE, RUTA_INTOARCERE, RUTA_NOTIFICARE, INTOARCERE, PUNTE]) assert.ok(!DIACRITICE.test(viu(f)), f);
    const s = viu(SERVER);
    for (const nume of ["NEPREGATITA", "NEPORNITA", "DEJA_FACUTA", "NEVERIFICATA", "IN_VERIFICARE", "SE_PREGATESTE", "REUSITA_IN_VERIFICARE"]) {
      const text = new RegExp(`const ${nume} = "([^"]*)";`).exec(s)?.[1];
      assert.ok(text, `nu mai gasesc textul ${nume}`);
      assert.ok(!DIACRITICE.test(text!), nume);
    }
    const pornire = intre(s, "export async function pornestePlataEgenius", "function vesteaDeConfigurare");
    const mesaje = pornire.match(/mesaj: "[^"]*"/g) ?? [];
    assert.ok(mesaje.length >= 7, `mesaje de pornire: ${mesaje.length}`);
    for (const m of mesaje) assert.ok(!DIACRITICE.test(m), m);
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.egenius));
  });

  test("ce citeste COMERCIANTUL e cu diacritice: vestile, caseta comenzii, pagina de configurare", () => {
    const s = viu(SERVER);
    assert.match(s, /UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces/);
    assert.match(s, /UniCredit eGenius: plăți pe care nu le-am putut verifica/);
    assert.match(s, /care era deja plătită\. Clientul a plătit de două ori\./);
    assert.match(viu(CUVINTE), /export const BUTON_VERIFICA_EGENIUS = "Verifică la bancă";/);
    assert.match(viu(SALVARE), /Nu am salvat nimic\./);
    assert.match(viu(CASETA), /Nu am putut citi plățile UniCredit eGenius\./);
    assert.match(viu(PANOU_CONFIG), /Neconfigurată/);
  });

  test("nicio linie lunga si niciun sfarsit de rand Windows in fisierele UniCredit eGenius", () => {
    const LINIE = String.fromCharCode(0x2014);
    const fisiere = [
      ...readdirSync("src/lib/egenius").map((f) => `src/lib/egenius/${f}`),
      RUTA_START, RUTA_PUNTE, RUTA_INTOARCERE, RUTA_NOTIFICARE, CRON, ACTIUNI, PANOU_CONFIG, CASETA, PAGINA, MIGRATIE, FISA, PORTILE_RUTELOR,
    ];
    assert.ok(fisiere.length >= 40, `fisiere UniCredit eGenius: ${fisiere.length}`);
    for (const f of fisiere) {
      const text = readFileSync(f, "utf8");
      assert.ok(!text.includes(LINIE), `linie lunga in ${f}`);
      assert.ok(!text.includes("\r"), `sfarsit de rand Windows in ${f}`);
    }
  });

  test("fisa exista, spune lucrurile care nu se vad din cod si e in cuprinsul documentelor", () => {
    const fisa = readFileSync(FISA, "utf8");
    for (const cuvant of [
      "Ce nu stim", "INITIATE_CHECKOUT", "RETRIEVE_ORDER", "REFUND", "paymentOptionsInquiry", "acces_refuzat_la", "egenius_plati",
      "Merchant Administration", "notificationUrl", "X-Notification-Secret", "pagina-punte", "edn-r-", "Capture", "Void",
      "simulator", "Lansarea (facuta pe 08.12.2026", "SE APLICA INAINTE DE DEPLOY",
    ]) {
      assert.ok(fisa.includes(cuvant), `fisa nu mai pomeneste „${cuvant}”`);
    }
    assert.ok(readFileSync("docs/README.md", "utf8").includes("`EGENIUS.md`"), "fisa nu e in cuprinsul documentelor");
    assert.ok(readFileSync("docs/plati/REINCERCAREA-PLATII.md", "utf8").includes("| UniCredit eGenius |"), "reincercarea nu mai pomeneste eGenius");
  });
});
