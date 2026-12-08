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
  COD_MONEDA_GP, GPWEBPAY_CONFIG_IMPLICITA, GPWEBPAY_TITLU_IMPLICIT, GP_FURNIZOR, GP_GAZDA_REALA, GP_GAZDA_TEST, MONEDA_GP,
  adresaPortiiGp, adresaServiciuluiGp, gpwebpayGata,
} from "./config";
import { STARI_DESCHISE_GP, STARI_PLATA_GP } from "./stari";
import { ORDINEA_FORMULARULUI_GP, PRIMUL_NUMAR_GP, adresaDeIntoarcereBunaGp, campurileFormularuluiGp } from "./cerere";
import { messageIdRambursariiGp } from "./client";
import { paginaFormularuluiGp, paginaFormularuluiIndisponibila } from "./formular";
import {
  BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY, BUTON_VERIFICA_GPWEBPAY, BUTON_VERIFICA_LEGATURA_GPWEBPAY,
  ETICHETA_CHEIE_GPE_GPWEBPAY, ETICHETA_CHEIE_PRIVATA_GPWEBPAY, ETICHETA_MERCHANT_GPWEBPAY, ETICHETA_PAROLA_CHEII_GPWEBPAY,
} from "./cuvinte";

/*
 * ═══ BCR GP webpay: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~30 de locuri (lista e in `docs/plati/GPWEBPAY.md`). Fiecare uitare de aici a
 * existat deja la altcineva (Netopia fara intoarcere, Klarna lipsa din selectul Setarilor, iPay pe ramura „altfel”,
 * selectul Setarilor fara `egenius_config`), iar la GP webpay una a fost gasita chiar la recensamant (07.12.2026):
 * foaia surselor vitrinei (`vitrina-surse.css`) ramasese fara `config.ts`. Proba asta cade la prima uitare.
 *
 * Fata de UniCredit eGenius: banca NU trimite notificari si nu are pagina-punte. Browserul clientului trimite un
 * formular SEMNAT de noi (cheia RSA a magazinului) la poarta GPE; rezultatul vine pe doua drumuri: raspunsul semnat
 * de GPE adus de client la intoarcere si serviciul web (SOAP), pe care il intrebam noi. De aici lucrurile tinute de
 * mana mai jos: comanda se marcheaza platita intr-un singur loc; banii pleaca inapoi numai din registru, numai cand
 * serviciul web arata plata incasata intreaga; formularul se da o singura data; si nimic nu se mai semneaza dupa un
 * refuz al cheilor, pus NUMAI de un raspuns la o cerere a serverului (niciodata de unul adus de client).
 *
 * Migratia e in productie din 08.12.2026 (lansarea unica): fisierul sta in `migrations/`, iar schema de referinta si
 * `permisiuni-baza.ts` o cuprind (proba de la sfarsitul sectiunii despre migratie).
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-03-04-gpwebpay.sql";
const FISA = "docs/plati/GPWEBPAY.md";
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const SERVER = "src/lib/gpwebpay/server.ts";
const CLIENT_GP = "src/lib/gpwebpay/client.ts";
const CONFIG = "src/lib/gpwebpay/config.ts";
const SALVARE = "src/lib/gpwebpay/salvare.ts";
const DIN_PANOU = "src/lib/gpwebpay/din-panou.ts";
const PANOU = "src/lib/gpwebpay/panou.ts";
const CUVINTE = "src/lib/gpwebpay/cuvinte.ts";
const FORMULAR = "src/lib/gpwebpay/formular.ts";
const ACTIUNI = "src/lib/actions/gpwebpay.actions.ts";
const RUTA_START = "src/app/api/gpwebpay/start/route.ts";
const RUTA_PLATA = "src/app/api/gpwebpay/plata/[plata]/route.ts";
const RUTA_INTOARCERE = "src/app/api/gpwebpay/intoarcere/[plata]/route.ts";
const CRON = "src/app/api/cron/gpwebpay-reconciliere/route.ts";
/* Rutele sunt numai porti: ce hotarasc sta in module fara Next, rulate in probe. */
const RECONCILIERE = "src/lib/gpwebpay/reconciliere.ts";
const INTOARCERE = "src/lib/gpwebpay/intoarcere.ts";
const PORTILE_RUTELOR = "src/app/api/gpwebpay/portile-rutelor.test.ts";
const PAGINA = "src/app/(dashboard)/dashboard/features/gpwebpay/page.tsx";
const PANOU_CONFIG = "src/components/dashboard/GpwebpayConfigClient.tsx";
const CASETA = "src/components/dashboard/gpwebpay/GpwebpayComandaPanel.tsx";

/*
 * Valori de proba, inventate: nu sunt datele niciunui cont. Secretele au forma celor cifrate in baza (`enc.v1.`),
 * pe care `gpwebpayGata` le socoteste scrise; certificatul are numai antetul (forma, nu o cheie).
 */
const CERT_FORMA = "-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----";
const CFG_GATA = {
  enabled: true, sandbox: true, merchant_number: "9876543210",
  cheie_privata: "enc.v1.AAAAAAAA", parola_cheii: "enc.v1.BBBBBBBB", cheie_publica_gpe: CERT_FORMA,
};
const ID_PROBA = "1a2b3c4d-0000-4000-8000-000000000000";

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

/** Reperele sunt in ordinea data (fiecare gasit, fiecare dupa cel dinainte). */
function inOrdine(text: string, repere: readonly string[], unde: string): void {
  const locuri = repere.map((r) => loc(text, r, unde));
  assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat in ${unde}: ${locuri.join(", ")}`);
}

/** Fisierele de cod ale integrarii: fara probe si fara ajutoarele lor (`*-de-proba.ts`, importate numai de probe). */
const MODULE = readdirSync("src/lib/gpwebpay")
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith("-de-proba.ts"))
  .map((f) => `src/lib/gpwebpay/${f}`);
/** Tot codul care ajunge in aplicatie si atinge GP webpay. */
const IN_APLICATIE = [...MODULE, ACTIUNI, RUTA_START, RUTA_PLATA, RUTA_INTOARCERE, CRON, PAGINA, PANOU_CONFIG, CASETA];

describe("modelul comun si regulile despre bani", () => {
  test("BCR GP webpay e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("gpwebpay"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.gpwebpay, "Card online (BCR)");
    assert.equal(GPWEBPAY_TITLU_IMPLICIT, PAYMENT_METHOD_DEFAULT_LABELS.gpwebpay);
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.gpwebpay));
    assert.equal(RUTA_PORNIRE_PLATA.gpwebpay, "/api/gpwebpay/start");
    assert.ok(existsSync(RUTA_START));
    assert.ok((PLATI_ONLINE as readonly string[]).includes("gpwebpay"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("gpwebpay"), true);
    assert.equal(tipIncasareOblio("gpwebpay"), "Card");
    assert.equal(modulDePlata("gpwebpay"), 1);
  });

  test("⚠ orice text care enumera procesatorii de card il numeste si pe el (Setari, casele de facturare, ghidul public)", () => {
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
    for (const { cale, rand } of enumerari) assert.ok(rand.includes("BCR GP webpay"), `${cale}: ${rand.trim().slice(0, 100)}`);
  });

  test("⚠ gata de incasat doar cu numar de comerciant, cheie, parola si certificat, pornita, si cu cheile NEREFUZATE de GPE", () => {
    assert.equal(processorReadiness({ gpwebpay_config: CFG_GATA }).gpwebpay, true);
    for (const camp of ["merchant_number", "cheie_privata", "parola_cheii", "cheie_publica_gpe"] as const) {
      assert.equal(processorReadiness({ gpwebpay_config: { ...CFG_GATA, [camp]: "" } }).gpwebpay, false, camp);
    }
    assert.equal(processorReadiness({ gpwebpay_config: { ...CFG_GATA, enabled: false } }).gpwebpay, false);
    assert.equal(processorReadiness({}).gpwebpay, false);
    /* Intrerupatorul: dupa un refuz al cheilor, metoda dispare de la comanda pana cand omul scrie din nou cheile. */
    const oprita = { ...CFG_GATA, chei_refuzate_la: "2026-12-07T10:00:00.000Z" };
    assert.equal(processorReadiness({ gpwebpay_config: oprita }).gpwebpay, false);
    assert.equal(gpwebpayGata(oprita), false);
    /* Serviciul web nu tine de „gata”: fara el plata merge, iar starea se afla din raspunsul semnat adus de client. */
    assert.equal(gpwebpayGata({ ...CFG_GATA, serviciu_web: "nu" }), true);
  });

  test("se ofera si comenzilor internationale si pe firma (card in lei, ca ceilalti procesatori de card)", () => {
    const m = metodeLaComanda([{ type: "gpwebpay" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
    assert.equal(MONEDA_GP, "RON");
    assert.equal(COD_MONEDA_GP, "946");
  });

  test("⚠ configurarea NU are „titlu afisat”: eticheta de la comanda se schimba numai din Setari, Metode de plata", () => {
    assert.ok(!("title" in GPWEBPAY_CONFIG_IMPLICITA));
    const panou = viu(PANOU_CONFIG);
    assert.ok(!/cfg\.title|"title"/.test(panou), "panoul are iar un camp de titlu");
    assert.ok(panou.includes('href="/dashboard/settings?sectiune=plati"'), "panoul nu mai trimite la Metode de plata");
  });

  test("⚠ doua gazde, test si real; mediul il alege PLATA (nu configurarea de acum), pentru formular si pentru serviciul web", () => {
    assert.equal(GP_GAZDA_REALA, "3dsecure.gpwebpay.com");
    assert.equal(GP_GAZDA_TEST, "test.3dsecure.gpwebpay.com");
    assert.equal(adresaPortiiGp(false), "https://3dsecure.gpwebpay.com/pgw/order.do");
    assert.equal(adresaPortiiGp(true), "https://test.3dsecure.gpwebpay.com/pgw/order.do");
    assert.equal(adresaServiciuluiGp(false), "https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService");
    assert.equal(adresaServiciuluiGp(true), "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService");
    /* Furnizorul serviciilor de plata pentru Romania (WS API, anexa 5). */
    assert.equal(GP_FURNIZOR, "0870");
    const s = viu(SERVER);
    assert.ok(s.includes('sandbox: plata.mediu === "test",'), "serviciul web nu mai e intrebat in mediul platii");
    assert.ok(s.includes('actiune: adresaPortiiGp(plata.mediu === "test"),'), "formularul nu mai pleaca in mediul platii");
    /* Nicio gazda nu vine din mediu (variabile, `localhost`): simulatorul nu are o usa in codul de productie. */
    for (const f of [CLIENT_GP, CONFIG, "src/lib/gpwebpay/soap.ts", "src/lib/gpwebpay/semnatura.ts", "src/lib/gpwebpay/cerere.ts"]) {
      assert.ok(!/process\.env|localhost|127\.0\.0\.1/.test(viu(f)), f);
    }
  });

  test("⚠⚠ `config.ts` se poate importa din BROWSER: niciun import care sa traga `node:` (cheile se deschid numai pe server)", () => {
    const cfg = viu(CONFIG);
    assert.ok(!/^import (?!type )/m.test(cfg), "config.ts importa cod: checkoutul il incarca in browser");
    assert.ok(!/from "node:|from "\.\/semnatura"/.test(cfg));
    /* Formularul de comanda il citeste prin `payment-methods.ts`: numai din `config`. */
    const pm = readFileSync("src/lib/payment-methods.ts", "utf8");
    assert.deepEqual([...pm.matchAll(/from "@\/lib\/gpwebpay\/([^"]+)"/g)].map((x) => x[1]), ["config"]);
    /* Clasele vitrinei se aduna din fisierele importate de ea (`scripts/foaie-vitrina.mjs`): `config.ts` e unul. */
    assert.ok(readFileSync("src/app/vitrina-surse.css", "utf8").includes('@source "../lib/gpwebpay/config.ts";'),
      "foaia surselor vitrinei e veche: `node scripts/foaie-vitrina.mjs --scrie`");
  });

  test("⚠ clientul serviciului web stie exact doua operatii (starea si rambursarea), o singura cerere, fara redirectari urmate", () => {
    const c = viu(CLIENT_GP);
    assert.deepEqual([...c.matchAll(/trimite\(c, "(\w+)"/g)].map((x) => x[1]).sort(), ["getPaymentStatus", "processRefund"],
      "o operatie noua la GPE: daca muta bani, cere registru, messageId tinut minte si fisa rescrisa");
    assert.equal(deCateOri(c, "fetch("), 1);
    assert.match(c, /redirect: "manual"/);
    assert.ok(c.includes("r = await fetch(adresaServiciuluiGp(c.sandbox), {"));
    /* Antetele cererii sunt numai cele ale plicului SOAP: niciunul nu numeste platforma ori omul (fara `User-Agent`). */
    assert.ok(c.includes(`headers: { "Content-Type": "text/xml; charset=utf-8", Accept: "text/xml", SOAPAction: '""' },`),
      "antetele cererii catre GPE s-au schimbat");
    assert.equal(deCateOri(c, "headers:"), 1);
    for (const f of MODULE) assert.ok(!/User-Agent/i.test(viu(f)), `${f}: un antet care numeste clientul`);
    /* Incasarea unei pre-autorizari si anularile raman in portal: nicio alta operatie a serviciului web in cod. */
    for (const f of MODULE) {
      /* (Raspunsurile lor, `...Response`, le citeste plicul SOAP.) */
      const operatii = [...viu(f).matchAll(/"((?:process|get)[A-Z]\w*)"/g)].map((x) => x[1]).filter((o) => !/^(getPaymentStatus|processRefund)(Response)?$/.test(o));
      assert.deepEqual(operatii, [], `${f}: o operatie noua a serviciului web`);
    }
  });

  test("⚠ formularul: CREATE_ORDER cu incasare pe loc, in lei, cu adresa noastra si id-ul nostru; nimic despre cumparator", () => {
    assert.deepEqual([...ORDINEA_FORMULARULUI_GP], ["MERCHANTNUMBER", "OPERATION", "ORDERNUMBER", "AMOUNT", "CURRENCY", "DEPOSITFLAG", "URL", "MD"],
      "un camp nou in formular: date personale nu pleaca la GPE, iar ordinea e cea semnata");
    const adresa = `https://www.edinio.com/api/gpwebpay/intoarcere/${ID_PROBA}`;
    const f = campurileFormularuluiGp({ merchantNumber: "9876543210", numar: String(PRIMUL_NUMAR_GP), sumaBani: 2413, adresaIntoarcere: adresa, idPlata: ID_PROBA });
    assert.ok(f.ok);
    const v = Object.fromEntries(f.campuri);
    assert.equal(v.OPERATION, "CREATE_ORDER");
    assert.equal(v.DEPOSITFLAG, "1", "plata nu se mai incaseaza pe loc: pre-autorizarile cer incasare din portal");
    assert.equal(v.CURRENCY, "946");
    assert.equal(v.AMOUNT, "2413");
    assert.equal(v.URL, adresa);
    assert.equal(v.MD, ID_PROBA);
    /* Adresa de intoarcere fara parametri (specificatia: pot fi blocate): plata se gaseste dupa id-ul din cale. */
    assert.equal(adresaDeIntoarcereBunaGp(`${adresa}?a=1`), false);
    assert.equal(PRIMUL_NUMAR_GP, 500_000_000_000_001);
  });

  test("⚠ adresele date GPE sunt rutele noastre, cu id-ul platii in cale; rambursarea are cheia ei de registru si messageId-ul ei", () => {
    const s = viu(SERVER);
    assert.ok(s.includes("return `${adresaAplicatiei()}/api/gpwebpay/intoarcere/${idPlata}`;"));
    assert.ok(s.includes("return `${adresaAplicatiei()}/api/gpwebpay/plata/${idPlata}`;"));
    assert.ok(s.includes("return cheieOperatie(\"rambursare\", \"gpwebpay\", `${idPlata}:${messageId}`);"));
    /* Acelasi messageId pentru aceeasi incercare: GPE nu executa de doua ori unul primit (PRCODE 80). */
    assert.match(messageIdRambursariiGp(ID_PROBA, 1) ?? "", /^ednR1x[0-9a-f]{32}$/);
    assert.equal(messageIdRambursariiGp(ID_PROBA, 1), messageIdRambursariiGp(ID_PROBA, 1));
    assert.equal(messageIdRambursariiGp(ID_PROBA, 0), null);
    assert.equal(messageIdRambursariiGp("nu-e-un-id", 1), null);
  });
});

describe("rutele publice, secretele, migratia", () => {
  test("poarta MFA lasa sa treaca cele trei rute ale cumparatorului; alte rute GP webpay nu exista (nici notificari)", () => {
    for (const ruta of ["/api/gpwebpay/start", `/api/gpwebpay/plata/${ID_PROBA}`, `/api/gpwebpay/intoarcere/${ID_PROBA}`]) {
      assert.equal(apiFaraPoarta(ruta), true, ruta);
    }
    assert.equal(apiFaraPoarta("/api/gpwebpay/altceva"), false);
    const mfa = readFileSync("src/lib/auth/poarta-mfa.ts", "utf8");
    assert.deepEqual([...mfa.matchAll(/"(\/api\/gpwebpay\/[^"]*)"/g)].map((x) => x[1]).sort(),
      ["/api/gpwebpay/intoarcere/", "/api/gpwebpay/plata/", "/api/gpwebpay/start"]);
    /* Singurul fisier de aici e proba portilor (ruleaza manuitoarele); orice alta intrare noua strica lista. */
    assert.deepEqual(readdirSync("src/app/api/gpwebpay").sort(), ["intoarcere", "plata", "portile-rutelor.test.ts", "start"]);
    assert.deepEqual(readdirSync("src/app/api/gpwebpay/start"), ["route.ts"]);
    for (const d of ["plata", "intoarcere"]) {
      assert.deepEqual(readdirSync(`src/app/api/gpwebpay/${d}`), ["[plata]"], d);
      assert.deepEqual(readdirSync(`src/app/api/gpwebpay/${d}/[plata]`), ["route.ts"], d);
    }
    assert.ok(existsSync(PORTILE_RUTELOR));
    const exceptie = readFileSync("src/lib/acces/exceptii-poarta.ts", "utf8").split("\n").find((l) => l.includes("api") && l.includes("gpwebpay")) ?? "";
    assert.ok(exceptie.includes("(start|plata|intoarcere)"), "exceptia de la poarta nu mai numeste cele trei rute");
    assert.ok(exceptie.includes('fel: "furnizor"'));
  });

  test("⚠ secretele: aceleasi nume in cod si in migratie, iar vederea se reface dupa ele", () => {
    assert.deepEqual([...CAMPURI_SECRETE.gpwebpay_config], ["cheie_privata", "parola_cheii"]);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("('gpwebpay_config', 'cheie_privata'),"), "cheia privata nu se cripteaza in baza");
    assert.ok(m.includes("('gpwebpay_config', 'parola_cheii')"), "parola cheii nu se cripteaza in baza");
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''gpwebpay_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
    assert.match(m, /raise exception 'harta coloanelor din setari nu are forma asteptata/, "o harta cu alta forma ar trece in tacere");
  });

  test("⚠ platile: scrie numai serverul, coloanele se dau pe nume, iar pe rand nu sta nimic secret", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /alter table public\.gpwebpay_plati enable row level security;/);
    assert.match(m, /revoke all on table public\.gpwebpay_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.gpwebpay_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    const date = grant.split(",").map((c) => c.trim());
    /* Fiecare coloana a tabelului, pe nume: una noua nu ajunge singura in browser (si nici nu e uitata). */
    const tabel = intre(m, "create table if not exists public.gpwebpay_plati (", "constraint gpwebpay_plati_numar_key");
    const coloane = [...tabel.matchAll(/^ {2}([a-z_]+) /gm)].map((x) => x[1]);
    assert.ok(coloane.length >= 20, `coloane: ${coloane.length}`);
    assert.deepEqual([...date].sort(), [...coloane].sort(), "o coloana noua: hotaraste daca o vede browserul, apoi scrie-o aici");
    for (const c of coloane) assert.ok(!/cheie|parola|digest|semnatura|card|email|telefon/.test(c) || c === "versiune_chei", `coloana ${c} pare secreta`);
    assert.ok(!/grant (insert|update|delete)[^;]*on table public\.gpwebpay_plati to (anon|authenticated)/.test(m), "browserul poate scrie plati");
    assert.match(m, /pune_regula_membri\('public\.gpwebpay_plati', 'select'/, "echipa magazinului nu-si vede platile");
    /* O singura plata in pregatire pe comanda: indexul desparte doua porniri sosite in aceeasi clipa. */
    assert.match(m, /create unique index if not exists gpwebpay_plati_in_pregatire_idx\s+on public\.gpwebpay_plati \(order_id\) where stare = 'creata';/);
    assert.ok(m.includes("constraint gpwebpay_plati_suma_check check (suma_bani > 0 and suma_bani <= 1000000000),"));
    assert.ok(m.includes("constraint gpwebpay_plati_moneda_check check (moneda = 'RON'),"));
    assert.ok(m.includes("intors_bani bigint default 0,"), "„nimic intors” nu mai e 0 din oficiu");
    /* Numarul la GPE: unic, din sirul bazei, de 15 cifre, fara ciclu (un numar folosit e respins: PRCODE 14). */
    assert.ok(m.includes("constraint gpwebpay_plati_numar_key unique (numar),"));
    assert.ok(m.includes("constraint gpwebpay_plati_numar_check check (numar between 500000000000001 and 999999999999999),"));
    assert.equal(PRIMUL_NUMAR_GP, 500_000_000_000_000 + 1);
    /*
     * ⚠ Deplasarea sta in EXPRESII, nu in sir: schema de referinta scrie sirurile fara parametri, deci un sir pornit de
     * la 500000000000001 ar reporni de la 1 pe o baza ridicata din ea, iar fiecare plata ar cadea pe `numar_check`.
     */
    assert.match(m, /create sequence if not exists public\.gpwebpay_numar_seq\s+as bigint\s+start with 1\s+minvalue 1\s+maxvalue 499999999999999\s+no cycle;/);
    assert.ok(m.includes("numar bigint not null default (500000000000000 + nextval('public.gpwebpay_numar_seq')),"));
    assert.ok(m.includes("  select 500000000000000 + nextval('public.gpwebpay_numar_seq');"));
    assert.equal(deCateOri(m, "nextval("), 2, "un al treilea loc ia numere din sir: are si el deplasarea?");
    /* Generatorul schemei de referinta (cel din productie, copiat in ea) chiar scrie sirurile fara parametri. */
    const generator = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(generator.includes("format('create sequence if not exists %I.%I;', schemaname, sequencename)"),
      "generatorul scrie acum si parametrii sirurilor: deplasarea din expresii se poate muta inapoi in sir");
    /* Starile din baza sunt chiar cele din cod: una in plus ori in minus ar rupe o scriere, tacut. */
    const stari = /constraint gpwebpay_plati_stare_check check \(stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(stari.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_PLATA_GP].sort());
    const deschise = /create index if not exists gpwebpay_plati_deschise_idx\s+on public\.gpwebpay_plati \(updated_at\)\s+where stare = any \(array\[([^\]]*)\]/.exec(m)?.[1] ?? "";
    assert.deepEqual(deschise.split(",").map((s) => s.trim().replace(/'/g, "")).sort(), [...STARI_DESCHISE_GP].sort());
    assert.match(m, /^begin;$/m);
    assert.match(m, /^commit;$/m);
    assert.match(m, /notify pgrst, 'reload schema';\s*$/);
  });

  test("⚠ cele trei functii sunt numai ale serverului; intrerupatorul si primirea scriu direct in tabelul privat", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    for (const functie of ["gpwebpay_numar_nou()", "gpwebpay_noteaza_refuz(uuid, text, text, text)", "gpwebpay_noteaza_primire(uuid, text, text, text, boolean)"]) {
      assert.ok(m.includes(`revoke all on function public.${functie} from public, anon, authenticated;`), functie);
      assert.ok(m.includes(`grant execute on function public.${functie} to service_role;`), functie);
    }
    assert.equal(deCateOri(m, "security definer\nset search_path = ''"), 3, "o functie `security definer` fara `search_path` gol");
    assert.ok(m.includes("revoke all on sequence public.gpwebpay_numar_seq from public, anon, authenticated;"));
    /* Intrerupatorul se pune numai pe ACELASI cont si pe ACEEASI versiune a datelor, si numai daca nu e deja pus. */
    const refuz = intre(m, "create or replace function public.gpwebpay_noteaza_refuz(", "comment on function public.gpwebpay_noteaza_refuz");
    for (const conditie of [
      "and coalesce(s.gpwebpay_config ->> 'versiune_chei', '') = coalesce(p_versiune, '')",
      "and btrim(coalesce(s.gpwebpay_config ->> 'merchant_number', '')) = v_merchant",
      "and coalesce(s.gpwebpay_config ->> 'chei_refuzate_la', '') = '';",
    ]) assert.ok(refuz.includes(conditie), conditie);
    assert.ok(refuz.includes("update privat.store_settings s"));
    assert.ok(!/update public\.store_settings/.test(m), "o scriere prin vedere rescrie toate coloanele randului");
    /* Primirea NU sterge intrerupatorul si scrie numai bifa si serviciul web. */
    const primire = intre(m, "create or replace function public.gpwebpay_noteaza_primire(", "comment on function public.gpwebpay_noteaza_primire");
    assert.ok(primire.includes("and coalesce(s.gpwebpay_config ->> 'chei_refuzate_la', '') = ''"));
    assert.deepEqual(primire.match(/jsonb_build_object\([^)]*\)/g),
      ["jsonb_build_object('legatura_verificata', true)", "jsonb_build_object('serviciu_web', v_serviciu)"], "primirea scrie si altceva");
    assert.ok(primire.includes("v_serviciu not in ('', 'da', 'nu')"));
  });

  test("⚠ rambursarea e o operatie de registru: furnizorul „gpwebpay” e in cod si in constrangerea din baza", () => {
    const r = viu("src/lib/operatii/registru.ts");
    assert.match(r, /\| "gpwebpay"/);
    assert.ok(r.includes('gpwebpay: "BCR GP webpay"'));
    const m = readFileSync(MIGRATIE, "utf8");
    /* Constrangerea se schimba numai daca are forma stiuta (cu `viva`); altfel migratia se opreste, nu ghiceste. */
    assert.ok(m.includes("replace(v_def, '''viva''::text', '''viva''::text, ''gpwebpay''::text')"));
    assert.ok(m.includes("raise exception 'constrangerea furnizorilor din registru nu are forma asteptata (fara viva); nu s-a schimbat nimic';"));
    assert.ok(m.includes("if position('''gpwebpay''' in v_def) = 0 then"), "migratia reluata ar adauga furnizorul de doua ori");
  });

  test("⚠ migratia e in productie (08.12.2026): nu mai asteapta, iar schema de referinta si harta bazei o cuprind", () => {
    assert.ok(!existsSync("docs/plati/2027-03-04-gpwebpay.sql"), "a ramas o copie a migratiei in docs/plati");
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-03-04-gpwebpay\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.gpwebpay_plati ("), "tabelul platilor BCR GP webpay lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}gpwebpay_order_id text,?$/m, "`orders.gpwebpay_order_id` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(gpwebpay_config, '{cheie_privata,parola_cheii}'::text[]) AS gpwebpay_config"),
      "vederea setarilor nu decripteaza secretele BCR GP webpay");
    assert.ok(baseline.includes("    when 'gpwebpay_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.gpwebpay_numar_nou()"));
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.gpwebpay_noteaza_refuz("));
    assert.ok(baseline.includes("CREATE OR REPLACE FUNCTION public.gpwebpay_noteaza_primire("));
    assert.ok(baseline.includes("'viva'::text, 'gpwebpay'::text, 'egenius'::text"));
    const harta = readFileSync("src/lib/acces/permisiuni-baza.ts", "utf8");
    assert.match(harta, /^ {2}gpwebpay_plati: \{ citeste: COMENZI_DIN_AFARA \},$/m, "membrii nu-si vad platile");
    assert.match(harta, /\bgpwebpay_config: CHEI,/, "coloana setarilor nu e in harta codului");
    /* Antetul migratiei spune ordinea: baza inaintea codului. */
    assert.match(readFileSync(MIGRATIE, "utf8"), /S-A APLICAT INAINTE DE DEPLOY/);
  });
});

describe("⚠⚠ starea platii: raspunsul semnat adus de client si serviciul web; comanda se marcheaza intr-un singur loc", () => {
  const server = viu(SERVER);

  test("intoarcerea clientului: GET si POST, mereu 303 fara cache; numai octetii raspunsului, dati mai departe neatinsi", () => {
    const r = viu(RUTA_INTOARCERE);
    assert.match(r, /export async function GET/);
    assert.match(r, /export async function POST/);
    assert.ok(r.includes("const r = NextResponse.redirect(adresa, 303);"));
    assert.ok(r.includes('r.headers.set("Cache-Control", "no-store, max-age=0");'));
    assert.equal(deCateOri(r, "NextResponse.redirect("), 1, "ruta redirecteaza si altfel decat prin 303");
    /* Din cerere: partea de dupa `?` ori corpul, ca octeti; din antete numai lungimea (un corp prea lung nu se citeste). */
    assert.ok(!/formData|request\.json|request\.text|searchParams/.test(r), "intoarcerea citeste cererea altfel decat ca octeti");
    assert.deepEqual([...r.matchAll(/request\.headers\.get\("([^"]+)"\)/g)].map((x) => x[1]), ["content-length"]);
    assert.ok(r.includes('Buffer.from(request.nextUrl.search.replace(/^\\?/, ""), "latin1")'), "octetii adresei nu mai trec neatinsi");
    assert.ok(r.includes("if (Number.isFinite(declarat) && declarat > OCTETI_MAXIMI_RASPUNS_GP) return new Uint8Array(OCTETI_MAXIMI_RASPUNS_GP + 1);"));
    /* Plafonul pe adresa si forma id-ului, INAINTEA bazei. */
    assert.ok(loc(r, "rateLimit(`gpwebpay-intoarcere:${clientIp(request)}`, 60, 60_000)", "intoarcere") < loc(r, "createAdminClient()", "intoarcere"));
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return acasa();', "intoarcere") < loc(r, "createAdminClient()", "intoarcere"));
    /* (`Buffer.from` e citirea octetilor, nu a bazei.) */
    assert.ok(!/(?<!Buffer)\.from\(|intreabaSiAplicaGp|logError/.test(r), "ruta de intoarcere hotaraste ea insasi");
    const m = viu(INTOARCERE);
    assert.match(m, /export async function undeMergeClientulIntorsDeLaGp\(admin: Admin, idPlata: string, adus: AdusLaIntoarcereGp\): Promise<string \| null> \{/);
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|request/.test(m), "modulul intoarcerii atinge cererea ori Next");
    assert.ok(m.includes('intreabaSiAplicaGp(admin, cfg, plata, "intoarcere", nepornita)'));
    /* Un plafon durabil pe plata: fiecare intoarcere poate intreba serviciul web cu cheile magazinului. */
    assert.match(m, /const INTOARCERI_PE_ORA = 12;/);
    assert.ok(m.includes("consumaLimita(`gpwebpay-intoarcere:${plata.id}`, INTOARCERI_PE_ORA, 3600)"));
    /* Nici ruta, nici modulul nu scriu nimic ele insele: tot ce se schimba trece prin regulile din `server.ts`. */
    for (const cod of [r, m]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(cod), "intoarcerea scrie pe ocolite");
    }
  });

  test("⚠ cand starea nu se poate afla, omul merge pe pagina de confirmare, nu pe cea de esec (care il indeamna sa plateasca din nou)", () => {
    const r = viu(INTOARCERE);
    assert.match(r, /if \(stare === "platita" \|\| stare === "preautorizata" \|\| stare === "in_curs"\) return pagini\.reusita;/);
    /* „Reusit”-ul semnat tine omul departe de pagina de esec, si cand banca nu arata (inca) bani. */
    assert.ok(r.includes("if (succesulSemnatTine(plata)) return pagini.reusita;"));
    assert.ok(r.includes("return succesulSemnatTine(plata) || scrisReusit ? pagini.reusita : pagini.esuata(MESAJ_PLATA_NEVERIFICATA);"));
    assert.match(r.trimEnd(), /return pagini\.reusita;\s*\}$/, "ce nu se stie nu mai duce la pagina de confirmare");
    /* Ce a adus clientul se tine minte INAINTEA oricarei intrebari: o baza cazuta dupa n-o mai pierde. */
    assert.ok(loc(r, "plata = await noteazaIntoarcereaGp(admin, plata, v, adus.prin);", "intoarcere") < loc(r, "intreabaSiAplicaGp(", "intoarcere"));
    /* Fara slug nu exista pagina de confirmare (`//confirm` ar fi o gazda straina): se judeca INAINTE de a construi adresa. */
    assert.ok(loc(r, "if (eB || !biz?.slug || !plata.order_id) {", "intoarcere") < loc(r, "adreseleConfirmarii(biz.slug, plata.order_id)", "intoarcere"));
    /* O comanda deja platita, fara raspuns semnat, nu mai cere o intrebare la banca. */
    assert.ok(loc(r, 'if (order.payment_status === "paid" && !sens) return pagini.reusita;', "intoarcere") < loc(r, "intreabaSiAplicaGp(", "intoarcere"));
  });

  test("⚠⚠ intrerupatorul il pune NUMAI un raspuns la o cerere a serverului, niciodata unul adus de client", () => {
    /*
     * Clientul poate schimba un camp al formularului (suma) inainte sa-l trimita: GPE raspunde semnat „semnatura
     * gresita” (31), chiar pentru plata noastra. Daca asa ceva ar opri platile, orice client ar putea opri platile
     * unui magazin. Raspunsul adus de client inchide cel mult plata lui (`inchideNepornitaGp`).
     */
    const chemari: Record<string, number> = {};
    for (const f of IN_APLICATIE) {
      const n = deCateOri(viu(f).replace(/export async function noteazaCheileRefuzateGp\(/g, ""), "noteazaCheileRefuzateGp(");
      if (n > 0) chemari[f.split("/").pop()!] = n;
    }
    assert.deepEqual(chemari, { "salvare.ts": 1, "server.ts": 2 }, "un loc nou pune intrerupatorul: e un raspuns la o cerere a serverului?");
    assert.equal(deCateOri(intre(server, "async function aplicaRaspunsulServiciuluiGp", "function ultimaIntoarcere"), "noteazaCheileRefuzateGp("), 1);
    assert.equal(deCateOri(intre(server, "export async function ramburseazaPlataGp", "export async function inchidePlataDeschisaGp"), "noteazaCheileRefuzateGp("), 1);
    const s = viu(SALVARE);
    assert.equal(deCateOri(s.slice(s.indexOf("export async function verificaLegaturaSalvataGp")), "noteazaCheileRefuzateGp("), 1);
    /* Drumurile raspunsului adus de client: niciunul nu-l cheama. */
    assert.ok(!/noteazaCheileRefuzateGp/.test(viu(INTOARCERE)));
    for (const [de, pana] of [
      ["export async function noteazaIntoarcereaGp", "function contrazisaDeBanca"],
      ["export async function aplicaRezultatSemnatGp", "export type NepornitaGp"],
      ["async function scrieNepornita", "export type RezultatRambursareDinPanou"],
    ] as const) assert.ok(!intre(server, de, pana).includes("noteazaCheileRefuzateGp("), de);
    /* Configurarea din mana apelantului se marcheaza PE LOC (cand refuzul e al versiunii ei), inaintea scrierii in baza. */
    const nota = intre(server, "export async function noteazaCheileRefuzateGp", "export async function noteazaCeAAratatGpe");
    assert.ok(nota.includes('if ((cfg.versiune_chei || "") === (p.versiune || "")) {'));
    assert.ok(loc(nota, "cfg.chei_refuzate_la = new Date().toISOString();", "nota de refuz") < loc(nota, 'admin.rpc("gpwebpay_noteaza_refuz"', "nota de refuz"));
  });

  test("⚠⚠ UN SINGUR LOC marcheaza comanda platita: `faEfectul`, dupa regula pura, cu id-ul platii noastre", () => {
    let aparitii = 0;
    for (const f of MODULE) aparitii += (viu(f).match(/finalizeazaPlataComenzii\(/g) ?? []).length;
    assert.equal(aparitii, 1, "comanda se marcheaza platita din mai multe locuri");
    for (const f of [ACTIUNI, RUTA_START, RUTA_PLATA, RUTA_INTOARCERE, CRON, PAGINA, PANOU_CONFIG, CASETA]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(viu(f)), `${f} marcheaza plata pe ocolite`);
    }
    const f = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(f, "hotarasteBaniiGp({", "faEfectul") < loc(f, "finalizeazaPlataComenzii(", "faEfectul"));
    assert.match(f, /if \(d\.fel === "marcheaza_platita"\) \{\s*if \(!o\) return gata\("nimic"\);\s*const r = await finalizeazaPlataComenzii\(admin, \{ id: o\.id, businessId: o\.business_id \}, \{ gpwebpay_order_id: plata\.id \}\);/);
    /* O marcare picata nu se inghite: intrebarea urmatoare o reia. */
    assert.match(f, /if \(r\.fel === "esuat"\) return \{ fel: "reincearca", mesaj: r\.error \};/);
    /* Inainte de orice marcare se stie ce s-a intors; suma e cea ceruta de NOI; un numar contestat nu marcheaza singur. */
    assert.match(f, /intors: stare === "platita" \? intors : "nimic",/);
    assert.match(f, /sumaCerutaBani: suma,/);
    assert.match(f, /numarContestat: plata\.numar_contestat,/);
  });

  test("⚠ randul platii se scrie INAINTE de efecte, cu starea si `updated_at` citite in `WHERE` (si pentru raspunsul semnat)", () => {
    const f = intre(server, "export async function aplicaCitireaGp", "function stiutaDeBanca");
    assert.match(f, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    assert.ok(loc(f, '.eq("updated_at", curenta.updated_at)', "aplicare") < loc(f, "await faEfectul(", "aplicare"));
    /* Un raspuns care se contrazice nu atinge plata. */
    assert.ok(loc(f, 'if (rc.fel === "nelamurit") {', "aplicare") < loc(f, ".update({", "aplicare"));
    /* Banii se hotarasc numai cand citirea spune chiar starea in care am ajuns. */
    assert.match(f, /if \(!laZi \|\| \(stare !== "platita" && stare !== "preautorizata"\)\) \{/);
    const semnat = intre(server, "export async function aplicaRezultatSemnatGp", "export type NepornitaGp");
    assert.match(semnat, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    /* Un raspuns semnat pentru o plata al carei formular nu l-am dat ori un „reusit” contrazis de banca nu marcheaza nimic. */
    assert.ok(loc(semnat, "if (!curenta.trimisa_la) {", "raspunsul semnat") < loc(semnat, ".update({", "raspunsul semnat"));
    assert.ok(loc(semnat, 'if (rezultat.fel === "platita" && anterioara !== "platita" && contrazisaDeBanca(curenta)) {', "raspunsul semnat")
      < loc(semnat, ".update({", "raspunsul semnat"));
    /* `faEfectul` are numai apelantii stiuti: citirea serviciului web si raspunsul semnat (doua ramuri). */
    assert.equal(deCateOri(server, "faEfectul("), 4);
    assert.equal(deCateOri(f, "faEfectul("), 1);
    assert.equal(deCateOri(semnat, "faEfectul("), 2);
    /* Si „GPE nu cunoaste plata” (PRCODE 15): aceeasi scriere conditionata (gasita la proba mutatiilor, 08.12.2026). */
    const negasita = intre(server, "async function aplicaNegasitaGp", "type Semnal =");
    assert.match(negasita, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    /* Si inchiderea unei plati nepornite (gasita la proba mutatiilor, 08.12.2026). */
    const nepornita = intre(server, "async function scrieNepornita", "async function spuneNepornita");
    assert.match(nepornita, /\.eq\("id", plata\.id\)\.eq\("stare", plata\.stare\)\.eq\("updated_at", plata\.updated_at\)\s*\.select\("\*"\);/);
  });

  test("⚠ banii intorsi: regula comuna, numai pentru plata care a incasat comanda; „in parte, nu stim cat” nu misca nimic", () => {
    assert.equal(deCateOri(server, "baniiSAuIntors("), 1);
    const f = intre(server, "async function spuneBaniiIntorsi", "export type RezultatIntrebare");
    assert.match(f, /const aComenzii = o\.gpwebpay_order_id === plata\.id;/);
    assert.ok(loc(f, 'if (nou === "nestiut") {', "bani intorsi") < loc(f, "baniiSAuIntors(", "bani intorsi"));
    assert.ok(loc(f, "if (!aComenzii) {", "bani intorsi") < loc(f, "baniiSAuIntors(", "bani intorsi"), "banii intorsi ai unei plati in plus muta comanda");
    assert.match(f, /\{ actiune, furnizor: NUME_GPWEBPAY \}/);
    /* Un semnal se revendica (scriere conditionata) si abia apoi se spune. */
    const efect = intre(server, "async function faEfectul", "async function spuneBaniiIntorsi");
    assert.ok(loc(efect, ".update({ semnal: deSpus })", "faEfectul") < loc(efect, "await spune(admin, plata, actiune, TITLU_SEMNAL[deSpus](nr),", "faEfectul"));
    assert.match(efect, /if \(luat && luat\.length > 0 && !spusDeja\) \{/);
    /* Niciun alt drum nu muta comanda la „rambursata”. */
    assert.ok(!/aplica_tranzitia_comenzii|payment_status: "refunded"/.test(server));
  });
});

describe("⚠⚠ un refuz al cheilor opreste tot: nimic nu se mai semneaza cu ele", () => {
  const server = viu(SERVER);

  test("cine semneaza ori cheama serviciul web e NUMARAT: formularul, intrebarea, rambursarea, verificarea, si nimeni altcineva", () => {
    const chemari: Record<string, number> = {};
    for (const f of IN_APLICATIE) {
      const cod = viu(f).replace(/export (async )?function \w+\(/g, "");
      for (const nume of ["intreabaStareaGp", "ramburseazaLaGp", "verificaLegaturaGp", "semneazaGp"]) {
        const n = deCateOri(cod, `${nume}(`);
        if (n > 0) chemari[`${f.split("/").pop()}::${nume}`] = n;
      }
    }
    assert.deepEqual(chemari, {
      "client.ts::intreabaStareaGp": 1,
      "client.ts::semneazaGp": 1,
      "salvare.ts::verificaLegaturaGp": 2,
      "server.ts::intreabaStareaGp": 2,
      "server.ts::ramburseazaLaGp": 1,
      "server.ts::semneazaGp": 1,
    }, "a aparut un drum nou spre banca: trebuie sa treaca prin intrerupator (si, daca muta bani, prin registru)");
    /* Paginile, rutele si cronul nu ating clientul bancii ori semnarea nici macar prin import. */
    for (const f of [PAGINA, PANOU_CONFIG, CASETA, ACTIUNI, RUTA_START, RUTA_PLATA, RUTA_INTOARCERE, CRON]) {
      assert.ok(!/gpwebpay\/(client|semnatura)"/.test(viu(f)), `${f} importa clientul bancii ori semnarea`);
    }
    for (const f of [RECONCILIERE, INTOARCERE, DIN_PANOU, PANOU, FORMULAR]) assert.ok(!/from "\.\/client"/.test(viu(f)), `${f} importa clientul bancii`);
    /* Ajutoarele probelor (GPE de proba, baza de proba, chei de proba) nu ajung in aplicatie. */
    for (const f of IN_APLICATIE) assert.ok(!/-de-proba"/.test(viu(f)), `${f} importa un ajutor de proba`);
  });

  test("⚠ orice intrebare trece prin ACEEASI poarta (`piedicaIntrebariiGp`), inaintea cererii", () => {
    assert.match(server, /export function configPotrivita\(cfg: GpwebpayConfig, plata: Pick<RandPlata, "mediu" \| "merchant_number">\): boolean \{\s*return piedicaIntrebariiGp\(cfg, plata\) === null;\s*\}/);
    const f = intre(server, "export async function intreabaSiAplicaGp", "async function aplicaRaspunsulServiciuluiGp");
    const cerere = loc(f, "intreabaStareaGp(", "intrebare");
    assert.ok(loc(f, 'if (!plata.trimisa_la) return { fel: "sarita"', "intrebare") < cerere, "o plata al carei formular nu s-a dat se intreaba");
    assert.ok(loc(f, 'if (piedica) return { fel: "sarita", mesaj: PIEDICA_IN_JURNAL[piedica] };', "intrebare") < cerere);
    assert.ok(loc(f, "if (!chei.ok) {", "intrebare") < cerere);
    /* Refuzul cheilor pune intrerupatorul chiar aici, oricine ar fi intrebat; PRCODE 25 noteaza serviciul web oprit. */
    const a = intre(server, "async function aplicaRaspunsulServiciuluiGp", "function ultimaIntoarcere");
    assert.match(a, /if \(sens === "chei_refuzate"\) \{\s*await noteazaCheileRefuzateGp\(admin, cfg, \{/);
    assert.match(a, /if \(sens === "fara_serviciu"\) \{\s*await noteazaCeAAratatGpe\(/);
    assert.ok(a.includes('if (r.cod === "SEMNATURA") await spuneSemnaturaNeverificata(admin, plata, actiune, "serviciu");'));
    /* Poarta: intai contul, apoi intrerupatorul, apoi serviciul web, apoi cheia. */
    const piedica = intre(viu(CONFIG), "export function piedicaIntrebariiGp", "export type CampGpwebpay");
    inOrdine(piedica, [
      'if (!cfg || !cfg.merchant_number) return "deconectat";',
      'if (cfg.merchant_number !== plata.merchant_number || mediulGp(cfg) !== plata.mediu) return "alte_date";',
      'if (cfg.chei_refuzate_la) return "chei_refuzate";',
      'if (cfg.serviciu_web === "nu") return "fara_serviciu";',
      'if (!areCheiaInClarGp(cfg)) return "cheie_necitita";',
    ], "poarta intrebarii");
  });

  test("⚠ pornirea: fara configurare buna nu se intreaba nimic, iar dupa un refuz al cheilor nu urmeaza nimic", () => {
    const f = intre(server, "export async function pornestePlataGp", "export type RezultatFormular");
    /* La pornire nu se semneaza nimic: formularul il semneaza pagina lui, la deschidere. */
    assert.ok(!/semneazaGp\(|campurileFormularuluiGp\(|ramburseazaLaGp\(|intreabaStareaGp\(/.test(f));
    const intaiaIntrebare = loc(f, 'intreabaSiAplicaGp(admin, cfg, x, "pornire")', "pornire");
    for (const garda of ["if (!gpwebpayGata(raw))", "if (!gpwebpayPoateSemna(raw)) {", "if (!chei.ok) {"]) {
      assert.ok(loc(f, garda, "pornire") < intaiaIntrebare, garda);
    }
    assert.match(f, /const deIntrebat = deJudecat\.filter\(\(x\) => configPotrivita\(cfg, x\)\)\.slice\(0, MAX_INTREBATE_LA_PORNIRE\);/);
    assert.match(f, /if \(r\.fel === "refuz" && r\.deChei\) \{\s*return \{ ok: false, status: 502, mesaj: NEPORNITA \};\s*\}/);
  });

  test("⚠⚠ rambursarea: poarta, starea platii, intrebarea si aplicarea raspunsului, abia apoi cererea, din registru; numai TOATA plata", () => {
    const f = intre(server, "export async function ramburseazaPlataGp", "export async function inchidePlataDeschisaGp");
    inOrdine(f, [
      "if (piedica) return { ok: false, mesaj: PIEDICA_PENTRU_OM[piedica] };",
      'if (plata.stare === "preautorizata") {',
      'if (plata.stare !== "platita") return',
      "if (plata.numar_contestat) {",
      "const r0 = await intreabaStareaGp(chemare, String(plata.numar));",
      'aplicaCitireaGp(admin, plata, { state: r0.state, status: r0.status }, "panou")',
      'if (curenta.stare !== "platita") return',
      'if (intorsAcum === "tot") return',
      'if (status !== "CAPTURED" || intorsAcum !== "nimic") {',
      "const n = numarulRambursariiGp(curenta.istoric);",
      'fel: "rambursare_ceruta"',
      "await cuRegistru(",
      "ramburseazaLaGp(chemare, String(plata.numar), suma, messageId)",
      "if (vazut.refuzChei !== null) {",
      'intreabaSiAplicaGp(admin, cfg, curenta, "panou")',
    ], "rambursare");
    assert.equal(deCateOri(f, "ramburseazaLaGp("), 1);
    /* Suma e toata plata, citita de pe randul nostru: nimeni nu o alege. */
    assert.match(f, /const suma = Number\(curenta\.suma_bani\);/);
    /* Cererea se tine minte in istoric INAINTEA apelului, pe randul neschimbat (doua apasari deodata nu trec amandoua). */
    assert.match(f, /\.eq\("id", curenta\.id\)\.eq\("updated_at", curenta\.updated_at\)\s*\.select\("\*"\);/);
    /* PRCODE 80 si orice raspuns nestiut nu sunt „refuz”: nu stim daca banii au plecat. */
    assert.ok(f.includes('if (sensulEroriiLaRambursareGp(rod.prcode) === "nestiut") {'));
    assert.match(f, /if \(vazut\.refuzChei !== null\) \{\s*await noteazaCheileRefuzateGp\(admin, cfg, \{/);
    /* Starea comenzii nu se scrie de aici: dupa cerere se intreaba din nou serviciul web, pe regula comuna. */
    assert.ok(!/finalizeazaPlataComenzii|baniiSAuIntors|\.from\("orders"\)/.test(f));
  });

  test("⚠ rezultatul lui „Verifică legătura” se spune si printr-un toast: cardul se monteaza din nou cand starea salvata se schimba", () => {
    const pagina = viu(PAGINA);
    assert.match(pagina, /JSON\.stringify\(\[initial, stare\.cheiRefuzateLa, stare\.legaturaVerificata, stare\.serviciuWeb\]\)/);
    assert.match(pagina, /<GpwebpayConfigClient key=\{versiune\}/);
    const verifica = intre(viu(PANOU_CONFIG), "function verifica(", "function deconecteaza(");
    assert.match(verifica, /if \(r\.fel === "buna" \|\| r\.fel === "fara_serviciu" \|\| r\.fel === "credentiale"\) \{/);
    assert.ok(verifica.indexOf("toast.success(") > 0 && verifica.indexOf("toast.success(") < verifica.indexOf("router.refresh()"));
  });

  test("⚠ salvarea si „Verifică legătura”: cate o singura cerere, dupa plafonul pe ora; cheile refuzate nu se salveaza si nu se mai trimit", () => {
    const s = viu(SALVARE);
    const salvare = intre(s, "export async function salveazaGp", "export async function verificaLegaturaSalvataGp");
    const verificare = s.slice(s.indexOf("export async function verificaLegaturaSalvataGp"));
    assert.match(s, /export const VERIFICARI_GPWEBPAY_PE_ORA = 6;/);
    for (const [nume, f] of [["salvare", salvare], ["verificare", verificare]] as const) {
      assert.equal(deCateOri(f, "verificaLegaturaGp("), 1, nume);
      assert.ok(loc(f, "gpwebpay-verificare:${businessId}", nume) < loc(f, "verificaLegaturaGp(", nume), `${nume}: plafonul pe ora vine dupa cerere`);
    }
    /* Salvarea care schimba doar comutatorul nu trimite nimic; `input` se citeste numai prin planul salvarii. */
    assert.ok(loc(salvare, 'if (plan.fel === "comutatoare") {', "salvare") < loc(salvare, "verificaLegaturaGp(", "salvare"));
    assert.match(salvare, /const plan = planulSalvariiGp\(vechea, input\);/);
    /* Un refuz (ori un certificat care nu verifica raspunsul) nu salveaza nimic din formular. */
    const refuzate = intre(salvare, 'if (urmare.fel === "nimic") {', 'if (v.fel === "buna" && v.ciocnire) {');
    assert.ok(!/scrieSiReciteste\(/.test(refuzate), "o cheie refuzata de GPE se salveaza");
    assert.match(refuzate, /success: false, fel: "refuzate", oprite,/);
    /* Salvarea nu pune intrerupatorul: cheile refuzate sunt cele noi, nesalvate; cele salvate raman cum erau. */
    assert.ok(!salvare.includes("noteazaCheileRefuzateGp("));
    /* Cheile refuzate nu se mai trimit nici din butonul de verificare; nici o cheie care nu se poate citi. */
    assert.ok(loc(verificare, "if (cfg.chei_refuzate_la) return", "verificare") < loc(verificare, "verificaLegaturaGp(", "verificare"));
    assert.ok(loc(verificare, "if (!areCheiaInClarGp(cfg)) {", "verificare") < loc(verificare, "verificaLegaturaGp(", "verificare"));
  });

  test("⚠ cronul: o plata a unui magazin cu cheile refuzate ori schimbate nu se intreaba, pe nicio trecere", () => {
    const c = viu(RECONCILIERE);
    const treceri = intre(c, "for (const p of deIntrebat) {", "sarite += laRand - deIntrebat.length;");
    const intrebare = loc(treceri, 'intreabaSiAplicaGp(admin, cfg!, p, "cron")', "trecerile 1-5");
    assert.ok(loc(treceri, 'const piedica = cfg ? piedicaIntrebariiGp(cfg, p) : "deconectat";', "trecerile 1-5") < intrebare);
    assert.ok(loc(treceri, "if (piedica) {", "trecerile 1-5") < intrebare);
    /* Paza: fara GP webpay ori fara serviciu web n-are pe cine intreba; o plata care nu trece poarta e „sarita”. */
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "const tacute =");
    assert.ok(loc(paza, 'if (!cfg || piedicaIntrebariiGp(cfg, p) === "fara_serviciu") {', "paza") < loc(paza, 'intreabaSiAplicaGp(admin, cfg, p, "cron")', "paza"));
    assert.match(paza, /if \(r\.fel === "sarita"\) \{ await amana\(p\.id, cadenta\); continue; \}/);
    /* O configurare pe magazin pentru toata rularea: marcata pe loc la primul refuz, opreste si restul platilor lui. */
    assert.match(c, /const configuri = new Map<string, GpwebpayConfig \| null>\(\);/);
  });

  test("⚠ deschiderea paginii de configurare nu trimite nimic la banca si nu citeste cheia", () => {
    const p = viu(PAGINA);
    assert.ok(!/gpwebpay\/(client|salvare|server|din-panou|reconciliere|intoarcere|semnatura|formular)"/.test(p), "pagina importa ceva care poate chema banca");
    assert.ok(!/\bfetch\(/.test(p));
    const operatii = [...p.matchAll(/\.from\("[a-z_]+"\)\s*\.(\w+)\(/g)].map((x) => x[1]);
    assert.equal(operatii.length, 3, `citiri gasite: ${operatii.length}`);
    assert.deepEqual([...new Set(operatii)], ["select"], "pagina scrie in baza la deschidere");
    assert.ok(!/\.rpc\(/.test(p), "pagina cheama o functie a bazei la deschidere");
    /* Cu cheia de serviciu se citesc numai campurile nesecrete, pe nume (cheia privata ar veni decriptata). */
    const selecturi = [...p.matchAll(/\.select\("([^"]*)"\)/g)].map((x) => x[1]).join(",");
    assert.ok(selecturi.includes("gpwebpay_config"));
    for (const dupa of selecturi.split("gpwebpay_config").slice(1)) assert.ok(dupa.startsWith("->>"), "pagina citeste toata configurarea cu cheia de serviciu");
  });
});

describe("pornirea platii", () => {
  const f = intre(viu(SERVER), "export async function pornestePlataGp", "export type RezultatFormular");

  test("⚠ plafonul durabil se consuma abia dupa ce stim ca comanda exista, iar comanda platita ori anulata nu porneste nimic", () => {
    assert.ok(loc(f, "if (!order) return", "pornire") < loc(f, "consumaLimita(`pay-start:${order.id}`, 8, 3600)", "pornire"));
    const primaPlata = loc(f, '.from("gpwebpay_plati")', "pornire");
    for (const garda of [
      'if (order.payment_method !== "gpwebpay")',
      'if (order.payment_status === "paid" || order.payment_status === "refunded") {',
      'if (order.status === "cancelled" || order.status === "refunded")',
      "if (!gpwebpayGata(raw))",
      "if (!gpwebpayPoateSemna(raw)) {",
      "if (!Number.isSafeInteger(sumaBani) || sumaBani <= 0 || sumaBani > SUMA_MAXIMA_GP_BANI) {",
    ]) assert.ok(loc(f, garda, "pornire") < primaPlata, garda);
    assert.match(f, /\.eq\("id", p\.orderId\)\.eq\("business_id", p\.businessId\)/, "comanda nu se cauta in magazinul din cerere");
  });

  test("⚠⚠ o plata facuta ori pre-autorizata opreste alta, iar platile deschise se INTREABA inaintea uneia noi", () => {
    const iFacuta = loc(f, 'if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();', "pornire");
    const iIntrebare = loc(f, 'intreabaSiAplicaGp(admin, cfg, x, "pornire")', "pornire");
    const iScriere = loc(f, ".insert({", "pornire");
    assert.ok(iFacuta < iIntrebare && iIntrebare < iScriere);
    /* Un formular cerut de cel mult un minut (dublul clic) opreste a doua pornire. */
    assert.match(f, /if \(lista\.some\(\(x\) => x\.stare === "creata" && Date\.now\(\) - Date\.parse\(x\.created_at\) < IN_ZBOR_MS\)\) \{/);
    /* Fara raspuns despre o plata deschisa nu se porneste alta (cel mult o zi); in mijlocul 3-D Secure, nici atat. */
    assert.match(f, /if \(varsta < NESTIUTA_OPRESTE_MS\) return \{ ok: false, status: 503, mesaj: NEVERIFICATA \};/);
    assert.match(f, /if \(r\.stare === "in_curs" && varsta < IN_CURS_OPRESTE_MS\) return \{ ok: false, status: 409, mesaj: IN_VERIFICARE \};/);
    /* „Reusit” semnat de GPE, fara bani vazuti: nicio plata noua, pe niciunul dintre drumuri. */
    assert.equal(deCateOri(f, "mesaj: REUSITA_IN_VERIFICARE"), 3);
  });

  test("⚠ pornirea scrie randul si da adresa paginii NOASTRE; numarul la GPE il da baza, nou la fiecare incercare", () => {
    assert.ok(f.includes("return { ok: true, adresa: adresaFormularuluiGp(plata.id) };"));
    const scriere = intre(f, ".insert({", '.select("*")');
    assert.ok(!/\bnumar\b/.test(scriere), "numarul platii la GPE nu mai vine din sirul bazei");
    assert.ok(scriere.includes('stare: "creata",'));
    assert.ok(scriere.includes("merchant_number: cfg.merchant_number,"));
    assert.ok(scriere.includes("mediu,"));
    /* Adresa de intoarcere a platformei se judeca INAINTE de orice scriere: una gresita opreste toate platile. */
    assert.ok(loc(f, "if (!intoarcereaSePoateTrimite(adresaIntoarceriiGp(id))) {", "pornire") < loc(f, ".insert({", "pornire"));
    const ruta = viu(RUTA_START);
    assert.match(ruta, /if \(r\.ok\) return NextResponse\.json\(\{ redirectUrl: r\.adresa \}\);/);
    assert.match(ruta, /const r = await pornestePlataGp\(createAdminClient\(\), \{ orderId, businessId \}\);/);
  });

  test("pagina de confirmare ofera reincercarea si pentru BCR GP webpay", () => {
    assert.match(readFileSync("src/app/(public)/[slug]/confirm/page.tsx", "utf8"), /PROCESATORI_CU_REINCERCARE[^\n]*"gpwebpay"/);
  });

  test("⚠⚠ porniri sosite deodata: indexul „in pregatire” e acelasi in migratie, in cod si in baza de proba, iar pornirea reciteste", () => {
    assert.ok(viu(SERVER).includes('const INDEX_IN_PREGATIRE = "gpwebpay_plati_in_pregatire_idx";'));
    assert.ok(readFileSync("src/lib/gpwebpay/baza-de-proba.ts", "utf8")
      .includes('{ nume: "gpwebpay_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },'), "baza de proba nu mai are indexul din migratie");
    assert.ok(f.includes('if (eI?.code === "23505" && eI.message.includes(INDEX_IN_PREGATIRE)) {'));
    /* Ordinea: randurile moarte se inchid, randul se scrie, platile se recitesc, abia apoi se da adresa formularului. */
    inOrdine(f, [
      'inchidePlataDeschisaGp(admin, x, "eroare", MOTIV_PORNIRE_NEINCHEIATA)',
      'stare: "creata",',
      ".limit(lista.length + 1);",
      "acum.some((x) => x.id !== id && !stiute.has(x.id))",
      "return { ok: true, adresa: adresaFormularuluiGp(plata.id) };",
    ], "pornire");
    assert.ok(viu(RECONCILIERE).includes('inchidePlataDeschisaGp(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)'));
  });

  test("⚠ ruta de pornire: plafonul pe adresa si forma id-urilor se judeca INAINTE de a atinge baza; un corp `null` e 400, nu 500", () => {
    const r = viu(RUTA_START);
    const client = loc(r, "createAdminClient()", "ruta de pornire");
    const plafon = loc(r, "if (!rateLimit(`pay-start:${clientIp(request)}`, 10, 60_000)) {", "ruta de pornire");
    assert.ok(plafon < loc(r, "await request.json()", "ruta de pornire"), "corpul se citeste inaintea plafonului");
    assert.ok(loc(r, "if (!UUID.test(orderId) || !UUID.test(businessId)) {", "ruta de pornire") < client, "baza se atinge inaintea formei id-urilor");
    assert.match(r, /typeof corp\?\.orderId === "string"/);
    assert.match(r, /typeof corp\?\.businessId === "string"/);
    assert.equal(deCateOri(r, "createAdminClient()"), 1);
  });
});

describe("pagina formularului semnat", () => {
  test("⚠ ruta e numai poarta: GET, plafonul si forma id-ului inaintea bazei, fara cache; baza cazuta = pagina 503 cu „incearca din nou”", () => {
    const r = viu(RUTA_PLATA);
    assert.match(r, /export async function GET/);
    assert.ok(!/export async function POST/.test(r));
    assert.ok(!/formData|request\.json|request\.text|request\.body|request\.headers|searchParams|arrayBuffer/.test(r), "pagina formularului citeste ceva din cerere");
    assert.ok(loc(r, "rateLimit(`gpwebpay-plata:${clientIp(request)}`, 30, 60_000)", "formular") < loc(r, "createAdminClient()", "formular"));
    assert.ok(loc(r, 'if (!UUID.test(idPlata ?? "")) return acasa();', "formular") < loc(r, "createAdminClient()", "formular"));
    assert.ok(!/\.from\(|logError|semneazaGp|campurileFormularuluiGp/.test(r), "ruta formularului hotaraste ea insasi");
    /* Pagina poarta o semnatura buna pentru o plata: nu se tine in cache si nu se indexeaza. */
    assert.ok(r.includes('"Cache-Control": "no-store, max-age=0",'));
    assert.ok(r.includes('"X-Robots-Tag": "noindex, nofollow",'));
    assert.ok(r.includes("if (r.ok) return new NextResponse(r.html, { status: 200, headers: ANTETE_PAGINA });"));
    assert.ok(r.includes('if ("indisponibila" in r) return new NextResponse(r.indisponibila, { status: 503, headers: ANTETE_PAGINA });'));
  });

  test("⚠⚠ formularul se da O SINGURA DATA, semnat inaintea revendicarii, si numai dupa ce totul se verifica din nou", () => {
    const f = intre(viu(SERVER), "export async function formularulPlatiiGp", "const ACTIUNEA_SURSEI");
    /* O a doua deschidere (reincarcarea, „inapoi”, a doua fila) merge la intoarcere, care intreaba banca. */
    assert.ok(f.includes('if (plata.stare !== "creata") return { ok: false, catre: adresaIntoarceriiGp(plata.id) };'));
    inOrdine(f, [
      'if (order.payment_status === "paid" || order.payment_status === "refunded") {',
      'if (order.status === "cancelled" || order.status === "refunded") {',
      "if (!(Date.now() - Date.parse(plata.created_at) <= FORMULAR_VALABIL_MS)) {",
      'if (order.payment_method !== "gpwebpay" || inBani(order.total) !== Number(plata.suma_bani)) {',
      "if (tineComanda) {",
      "if (!gpwebpayPoateSemna(raw) || cfg.merchant_number !== plata.merchant_number || mediulGp(cfg) !== plata.mediu) {",
      "digest = semneazaGp(f.sir, chei.cheiePrivata);",
      'stare: "trimisa",',
      '.eq("id", plata.id).eq("stare", "creata")',
      "if (!luate || luate.length === 0) return { ok: false, catre: adresaIntoarceriiGp(plata.id) };",
      "html: paginaFormularuluiGp({",
    ], "formular");
    assert.equal(deCateOri(f, "semneazaGp("), 1);
    /* Versiunea cheilor cu care s-a semnat intra pe rand odata cu revendicarea. */
    assert.ok(f.includes("versiune_chei: cfg.versiune_chei || null,"));
    assert.ok(f.includes('campuri: [...f.campuri, ["DIGEST", digest]],'));
    /* Pagina 503 numai cand baza n-a raspuns inainte sa stim unde e magazinul: nimic nu s-a scris. */
    assert.equal(deCateOri(f, "return indisponibila();"), 2);
  });

  test("⚠ pagina: un singur formular, un singur script, nimic adus din afara; pagina 503 n-are nici formular, nici script", () => {
    const html = paginaFormularuluiGp({
      actiune: adresaPortiiGp(true),
      campuri: [["MERCHANTNUMBER", "9876543210"], ["DIGEST", "QUJD"]],
      intoarcere: `https://www.edinio.com/api/gpwebpay/intoarcere/${ID_PROBA}`,
    });
    assert.equal(html.split("<form").length - 1, 1);
    assert.equal(html.split("<script").length - 1, 1);
    for (const strain of ["<script src", "<link", "<img", "<iframe", "formaction", "@import", "url("]) assert.ok(!html.includes(strain), `pagina formularului a capatat ${strain}`);
    assert.ok(html.includes('method="post" action="https://test.3dsecure.gpwebpay.com/pgw/order.do"'));
    const indisponibila = paginaFormularuluiIndisponibila(`https://www.edinio.com/api/gpwebpay/plata/${ID_PROBA}`);
    assert.equal(indisponibila.split("<form").length - 1, 0);
    assert.equal(indisponibila.split("<script").length - 1, 0);
    assert.ok(indisponibila.includes(`href="https://www.edinio.com/api/gpwebpay/plata/${ID_PROBA}"`));
    assert.ok(!DIACRITICE.test(html) && !DIACRITICE.test(indisponibila), "paginile cumparatorului au diacritice");
  });

  test("⚠ politica generala numeste cele doua gazde GP webpay (plasa), iar pagina formularului are politica EI, dupa cea generala", () => {
    const csp = /^\s*"(form-action [^"]*)",\s*$/m.exec(readFileSync("next.config.ts", "utf8"))?.[1] ?? "";
    assert.ok(csp, "nu mai gasesc `form-action` in next.config.ts");
    for (const gazda of [GP_GAZDA_REALA, GP_GAZDA_TEST]) {
      assert.ok(csp.split(" ").includes(`https://${gazda}`), `${gazda} lipseste din form-action general: cu amandoua antetele aplicate, formularul n-ar mai pleca`);
    }
    assert.ok(!/form-action[^"]*\bhttps:(\s|$)/.test(csp), "form-action a redevenit „orice https”");
    /* Adresa regulii e calea rutei: dosarul `[plata]` e `:plata` in regula. */
    assert.ok(existsSync(RUTA_PLATA), "ruta formularului s-a mutat: se muta si regula din next.config.ts");
    const config = viu("next.config.ts");
    const antete = config.slice(loc(config, "async headers()", "next.config.ts"));
    /* Regulile de antete, in ordine, cu politica pusa de fiecare. Next o aplica pe ULTIMA care se potriveste. */
    const surse = [...antete.matchAll(/source: "([^"]+)"/g)];
    const reguli = surse.map((s, i) => {
      const bucata = antete.slice(s.index, surse[i + 1]?.index ?? antete.length);
      return [s[1], /key: "Content-Security-Policy", value: (\w+) \}/.exec(bucata)?.[1] ?? null];
    });
    assert.deepEqual(reguli, [
      ["/(.*)", "csp"],
      ["/api/gpwebpay/plata/:plata", "cspFormularPlata"],
      ["/api/librapay/formular/:plata", "cspFormularPlata"],
      ["/:path*.(jpg|jpeg|png|gif|svg|webp|avif|ico|woff|woff2)", null],
    ], "o regula noua de antete: verifica sa nu inlocuiasca politica paginii formularului");
    assert.ok(config.includes('const FORM_ACTION_FORMULAR_PLATA = "form-action https:";'), "directiva paginii s-a schimbat");
    assert.ok(config.includes('.map((d) => (d.startsWith("form-action ") ? FORM_ACTION_FORMULAR_PLATA : d))'), "politica paginii nu mai e cea generala cu o directiva inlocuita");
    assert.ok(config.includes('const csp = directive.join("; ");'), "politica generala nu mai e facuta din aceeasi lista de directive");
  });
});

describe("cronul", () => {
  /* Trecerile stau in modulul rulat in probe (`reconciliere.test.ts`); ruta e numai poarta. */
  const c = viu(RECONCILIERE);
  const ruta = viu(CRON);

  test("e programat din zece in zece minute, cere secretul de cron si nu tace cand citirea pica", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    const cron = vercel.crons.find((x) => x.path === "/api/cron/gpwebpay-reconciliere");
    assert.ok(cron, "cronul nu e programat");
    assert.equal(cron!.schedule, "3,13,23,33,43,53 * * * *");
    assert.match(ruta, /if \(!verificaCron\(req\)\) \{\s*return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\);/);
    assert.ok(
      loc(ruta, "if (!verificaCron(req)) {", "ruta cronului") < loc(ruta, "reconciliazaGp(createAdminClient(), { bugetMs: BUGET_MS })", "ruta cronului"),
      "cronul ruleaza inaintea portii",
    );
    assert.match(ruta, /export const maxDuration = 120;\s*const BUGET_MS = maxDuration \* 1000 - 40_000;/);
    assert.match(ruta, /return NextResponse\.json\(r, \{ status: r\.ok \? 200 : 503 \}\);/);
    assert.ok(!/\.from\(|intreabaSiAplicaGp|inchidePlataDeschisaGp|logError/.test(ruta), "ruta cronului hotaraste ea insasi");
    assert.ok(!/next\/|NextRequest|NextResponse|createAdminClient|verificaCron/.test(c), "modulul reconcilierii atinge Next ori isi face singur clientul");
    assert.match(c, /export async function reconciliazaGp\(admin: Admin, optiuni: \{ bugetMs: number \}\): Promise<RezultatReconciliere> \{/);
    assert.match(c, /if \(eCitire\) \{\s*await logError\(\{ action: ACTIUNE, message: `citirea platilor a esuat: \$\{eCitire\.message\}`, severity: "critical" \}\);\s*return \{ ok: false, error: "citire esuata" \};/);
  });

  test("⚠⚠ o plata deschisa NU se inchide fara un raspuns al bancii, afara de doua cazuri numite", () => {
    /* 1. Randul „creata” uitat: formularul n-a fost cerut, deci GPE nu stie de plata. */
    assert.equal(deCateOri(c, "inchidePlataDeschisaGp("), 1);
    assert.match(c, /&& await inchidePlataDeschisaGp\(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA\)\) uitate\+\+;/);
    /* 2. Fara serviciu web, pagina moarta, fara intoarcere si fara „reusit” semnat: comerciantul afla, adunat. */
    assert.equal(deCateOri(c, "inchideFaraIntoarcereGp("), 1);
    assert.ok(intre(c, 'if (piedica === "fara_serviciu") {', "if (piedica) {").includes("if (await inchideFaraIntoarcereGp(admin, p)) {"));
    const s = viu(SERVER);
    const fi = intre(s, "export async function inchideFaraIntoarcereGp", "const ZILE_FARA_INTOARCERE");
    assert.ok(fi.includes('if (plata.stare !== "trimisa" && plata.stare !== "in_curs") return false;'));
    assert.ok(fi.includes("if (!plata.trimisa_la || !sesiuneaAMurit(plata) || succesulSemnatTine(plata)) return false;"));
    assert.match(fi, /\.eq\("id", plata\.id\)\.eq\("stare", plata\.stare\)\.eq\("updated_at", plata\.updated_at\)/);
    /* Restul se inchid numai prin citirea bancii; cronul scrie el insusi numai locul din rand. */
    const scrieri = [...c.matchAll(/\.update\(\{([^}]*)\}\)/g)].map((x) => x[1].trim().split(":")[0]);
    assert.deepEqual([...new Set(scrieri)], ["interogata_la"], "cronul scrie altceva decat locul din rand");
    assert.ok(!/finalizeazaPlataComenzii|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(c));
    assert.match(c, /const FARA_RASPUNS_DE_SPUS_MS = 6 \* ORA;/);
  });

  test("⚠ paza banilor intorsi: TOATE platile incasate din ultimele 120 de zile, iar o intrebare picata nu e „nimic intors”", () => {
    assert.match(c, /const ZILE_PAZA = 120;/);
    const citire = intre(c, "const { data: deVerificat, error: eVerificat } = await admin", ".limit(MAX_PAZA);");
    assert.match(citire, /\.eq\("stare", "platita"\)\s*\.gte\("created_at", iso\(Date\.now\(\) - ZILE_PAZA \* ZI\)\)/);
    /* Si cele in plus ori nelegate de comanda: o rambursare facuta din portal se afla numai asa. */
    assert.ok(!/intors_bani|order_id|orders/.test(citire), "paza nu mai vede toate platile incasate");
    const paza = intre(c, "for (const p of (deVerificat ?? []) as RandPlata[]) {", "const tacute =");
    assert.match(paza, /if \(intoarsaToata\(p\)\) \{ await amana\(p\.id, \(ZILE_PAZA \+ 1\) \* ZI\); continue; \}/);
    assert.match(paza, /await faraRaspunsDeFolosit\(p, r\);\s*await amana\(p\.id, PAZA_REIA_MS\);/);
  });

  test("⚠ tacerile bancii se numara PE MEDIU: gazda de test si cea reala sunt altele", () => {
    assert.match(c, /const taceri = \{ test: socotealaTacerilorGp\(\), live: socotealaTacerilorGp\(\) \};/);
    assert.match(c, /const tacerea = \(p: RandPlata\) => \(p\.mediu === "test" \? taceri\.test : taceri\.live\);/);
    assert.notEqual(new URL(adresaServiciuluiGp(true)).host, new URL(adresaServiciuluiGp(false)).host);
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `gpwebpay_config` pe AMBELE drumuri (altfel orice comanda GP webpay e refuzata)", () => {
    assert.equal((viu("src/lib/actions/order.actions.ts").match(/egenius_config, gpwebpay_config/g) ?? []).length, 2);
  });

  test("⚠ Setarile, vitrina si paginile citesc `gpwebpay_config` (altfel BCR GP webpay pare „neconfigurat”)", () => {
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /gpwebpay_config/, f);
    }
    assert.ok(readFileSync("src/components/dashboard/SettingsClient.tsx", "utf8").includes('gpwebpay: "BCR GP webpay"'));
    assert.ok(readFileSync("src/lib/dashboard/setari-sectiuni.ts", "utf8").includes("bcr gp webpay global payments"), "cautarea din Setari nu-l mai gaseste");
  });

  test("cardul BCR GP webpay e livrat in pagina Integrari (nu „in curand”), duce la configurare si are ghid", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/bcr\.webp", id: "gpwebpay" \}/);
    assert.ok(!/bcr\.webp", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "gpwebpay" \? "\/dashboard\/features\/gpwebpay"/);
    assert.match(pagina, /integration\.id === "gpwebpay" \? gpwebpayActive/);
    assert.match(pagina, /gpwebpayActive = gpwebpayGata\(settings\?\.gpwebpay_config\);/);
    for (const fisier of ["public/integrations/bcr.webp", "public/integrations/bcr-mic.webp", PAGINA]) assert.ok(existsSync(fisier), fisier);
    assert.deepEqual(GHIDURI_INTEGRARI.gpwebpay, ["plati-si-facturare", "cum-conectezi-bcr-gp-webpay"]);
    /* Sigla de la comanda (masurata la 375 px). */
    assert.ok(readFileSync("src/components/storefront/sections/checkout/AlegereMetodaPlata.tsx", "utf8")
      .includes('gpwebpay: { src: "/integrations/bcr-mic.webp", inaltime: "h-7" },'));
  });

  test("⚠ pagina de configurare nu coboara secretele in browser, iar managerul de parole nu completeaza parola cheii", () => {
    const p = viu(PAGINA);
    assert.match(p, /mascheazaConfig\("gpwebpay_config", settings\?\.gpwebpay_config \?\? null\)/);
    assert.match(p, /getCachedBusinessWithSettings\(user\.id, "integrari\.vede"\)/);
    const c = viu(PANOU_CONFIG);
    /* Secretele pleaca la server numai daca omul a scris unul; gol inseamna „pastreaza-l pe cel salvat”. */
    assert.match(c, /cheie_privata: "", parola_cheii: "" \}\),\s*\[initialConfig\]/);
    /*
     * ⚠ Niciun `maxLength` pe campuri: browserul ar taia pe tacute un text lipit prea lung (o cheie PEM e lunga), iar
     * ce ramane ar pleca la banca. Lungimea o judeca serverul (`gresealaConfigGpwebpay`), care o spune in cuvinte.
     */
    for (const [eticheta, camp] of [["Input", "gpwebpay-merchant"], ["Input", "gpwebpay-parola"], ["Textarea", "gpwebpay-cheie"], ["Textarea", "gpwebpay-certificat"]] as const) {
      const inceput = loc(c, `<${eticheta} id="${camp}"`, "panou");
      const element = c.slice(inceput, c.indexOf("/>", inceput));
      assert.ok(element.length > 20, camp);
      assert.ok(!/maxLength/.test(element), `${camp}: maxLength taie pe tacute`);
      if (camp === "gpwebpay-parola") {
        assert.match(element, /type="password"/, camp);
        assert.match(element, /autoComplete="new-password"/, `${camp}: managerul de parole l-ar completa`);
      } else {
        assert.match(element, /autoComplete="off"/, camp);
      }
    }
    /* Confirmarile sunt dialoguri ale paginii, cu textul serverului: nu `window.confirm`, care se apasa din reflex. */
    assert.ok(!/window\.confirm|\bconfirm\(|\balert\(/.test(c));
    /* Butonul de verificare nu apare cu cheile refuzate. */
    assert.match(c, /configurat && !refuzate && \(/);
  });

  test("⚠ actiunile panoului: numai poarta; fiecare isi verifica omul, iar urmele poarta numele integrarii", () => {
    const a = viu(ACTIUNI);
    assert.match(a, /const \{ magazinulMeuSauNimic \} = poartaIntegrarii\("BCR GP webpay"\);/);
    assert.deepEqual(
      [...a.matchAll(/^export async function (\w+)/gm)].map((x) => x[1]).sort(),
      ["deconecteazaGpwebpay", "platileGpwebpayAleComenzii", "rambourseazaPrinGpwebpay", "salveazaConfigGpwebpay", "verificaLegaturaGpwebpay", "verificaPlataGpwebpay"],
      "o actiune noua: daca muta bani, cere registru, messageId tinut minte si fisa rescrisa",
    );
    const salvare = intre(a, "export async function salveazaConfigGpwebpay", "export async function verificaLegaturaGpwebpay");
    assert.match(salvare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.match(salvare, /salveazaGp\(createAdminClient\(\), businessId, input, \{ userId: om\.userId \}\)/);
    /* „Verifică legătura” e o scriere (bifeaza ori opreste): cere dreptul de a administra, nu doar de a vedea. */
    const verificare = intre(a, "export async function verificaLegaturaGpwebpay", "export type RezultatDeconectareGpwebpay");
    assert.match(verificare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    const plati = intre(a, "export async function platileGpwebpayAleComenzii", "async function comandaOmului");
    assert.match(plati, /magazinulOmului\(VEDE_COMENZI_DIN_AFARA, businessId\)/);
    /* ⚠ Verificarea si rambursarea cer dreptul pe magazinul COMENZII, nu pe unul din cerere, inainte de orice. */
    const comanda = intre(a, "async function comandaOmului", "export async function verificaPlataGpwebpay");
    assert.match(comanda, /magazinulMeuSauNimic\(supabase, user\.id, order\.business_id, cerinta, "id, slug"\)/);
    for (const garda of [
      'if (!user) return { ok: false, error: "Neautorizat" };',
      'if (!order) return { ok: false, error: "Comanda nu există" };',
      'if (!biz) return { ok: false, error: "Acces interzis" };',
      '.eq("id", String(orderId ?? "")).maybeSingle();',
    ]) assert.ok(comanda.includes(garda), garda);
    const verificaPlata = intre(a, "export async function verificaPlataGpwebpay", "export async function rambourseazaPrinGpwebpay");
    assert.match(verificaPlata, /comandaOmului\("comenzi\.editeaza", orderId\)/);
    assert.ok(loc(verificaPlata, "if (!c.ok) return", "verificaPlataGpwebpay") < loc(verificaPlata, "verificaPlataGpDinPanou(", "verificaPlataGpwebpay"));
    assert.ok(verificaPlata.includes('businessId: c.order.business_id, orderId: c.order.id, idPlata: String(idPlata ?? ""),'), "plata aleasa nu ajunge la verificare");
    /* Rambursarea muta bani: cere `comenzi.anuleaza`, iar banii plecati raman in jurnalul magazinului. */
    const rambursare = a.slice(a.indexOf("export async function rambourseazaPrinGpwebpay"));
    assert.match(rambursare, /comandaOmului\("comenzi\.anuleaza", orderId\)/);
    assert.ok(loc(rambursare, "if (!c.ok) return", "rambourseazaPrinGpwebpay") < loc(rambursare, "ramburseazaDinPanouGp(", "rambourseazaPrinGpwebpay"));
    assert.match(rambursare, /actiune: "comenzi\.plata_rambursata", permisiune: "comenzi\.anuleaza"/);
    /* ⚠ Un id gol venit din browser NU inseamna „plata comenzii”: ar intoarce banii altei plati decat cea aleasa. */
    assert.ok(rambursare.includes("...(idPlata === undefined || idPlata === null ? {} : { idPlata: String(idPlata) }),"), "un id gol ajunge plata comenzii");
    /* In jurnalul magazinului intra numai banii care au plecat acum (nu un „deja”), cu suma in lei. */
    assert.equal(deCateOri(rambursare, "noteazaFaptaCuDetaliu("), 1);
    assert.ok(loc(rambursare, "if (!r.deja) {", "rambursare") < loc(rambursare, "noteazaFaptaCuDetaliu(", "rambursare"));
    assert.ok(rambursare.includes('detaliulRambursarii(c.order.order_number, r.sumaBani / 100, "BCR GP webpay")'), "suma din jurnal nu e in lei");
    /* Ce s-a schimbat la integrare (salvata, refuzata, oprita) se vede pe loc: paginile ei se reimprospateaza. */
    assert.ok(salvare.includes('if (r.success || r.fel === "refuzate") reimprospateazaIntegrarea(om.slug);'));
    assert.ok(verificare.includes('if (r.fel === "buna" || r.fel === "fara_serviciu" || r.fel === "credentiale") reimprospateazaIntegrarea(om.slug);'));
    assert.ok(verificaPlata.includes("if (r.cheiOprite) reimprospateazaIntegrarea(c.slug);"));
    assert.ok(verificaPlata.includes("return r.success ? { success: true, mesaj: r.mesaj } : { success: false, error: r.error };"),
      "o verificare nereusita ar fi spusa reusita");
    /* ⚠ O rambursare refuzata se opreste aici: altfel ar ajunge in jurnal ca bani plecati, iar omul ar citi „reusit”. */
    assert.match(rambursare, /if \(!r\.success\) \{\s*reimprospateazaIntegrarea\(c\.slug\);\s*return \{ success: false, error: r\.error \};\s*\}/);
    const poarta = intre(a, "async function magazinulOmului", "function reimprospateazaIntegrarea");
    assert.ok(poarta.includes('if (!user) return { ok: false, error: "Neautorizat" };'));
    assert.ok(poarta.includes('if (!biz) return { ok: false, error: "Acces interzis" };'));
    assert.ok(poarta.includes('magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug")'));
    for (const [nume, f, lucru] of [
      ["salvare", salvare, "salveazaGp("], ["verificare", verificare, "verificaLegaturaSalvataGp("], ["plati", plati, "platileGpPentruPanou("],
    ] as const) assert.ok(loc(f, "if (!om.ok) return", nume) < loc(f, lucru, nume), `${nume}: lucreaza inaintea portii`);
    /* O singura scriere in tot fisierul: stergerea configurarii la deconectare. */
    assert.deepEqual(a.match(/\.update\([^)]*\)|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/g), [".update({ gpwebpay_config: null })"]);
  });

  test("⚠⚠ deconectarea cu plati in drum cere confirmare, iar daca nu se pot numara nu se sterge nimic", () => {
    const a = viu(ACTIUNI);
    const f = intre(a, "export async function deconecteazaGpwebpay", "export async function platileGpwebpayAleComenzii");
    assert.match(f, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.ok(loc(f, "if (!om.ok) return", "deconectare") < loc(f, "platiInDrumGp(", "deconectare"), "deconectarea lucreaza inaintea portii");
    const stergere = loc(f, ".update({ gpwebpay_config: null })", "deconectare");
    assert.ok(f.includes('.update({ gpwebpay_config: null }).eq("business_id", businessId);'), "deconectarea nu e legata de magazin");
    /* O stergere cazuta nu se spune „deconectat”: omul ar crede ca platile s-au oprit. */
    assert.match(f, /if \(error\) \{\s*await logError\(\{ action: "deconecteazaGpwebpay"[^\n]*\n\s*return \{ success: false, fel: "eroare", error: "Eroare la ștergere\." \};\s*\}/);
    assert.ok(loc(f, "if (confirmat !== true) {", "deconectare") < stergere);
    assert.ok(loc(f, "if (inDrum === null) {", "deconectare") < stergere);
    assert.ok(loc(f, 'if (inDrum > 0) return { success: false, fel: "confirmare", inDrum, error: intrebareaDeconectariiGp(inDrum) };', "deconectare") < stergere);
    /* Se numara aceleasi stari si aceeasi fereastra in care cronul mai intreaba. */
    const d = viu(DIN_PANOU);
    const numarare = d.slice(d.indexOf("export async function platiInDrumGp"));
    assert.match(numarare, /\.in\("stare", \[\.\.\.STARI_DESCHISE_GP\]\)/);
    assert.match(numarare, /ZILE_PLATA_DESCHISA_GP \* 86_400_000/);
    assert.match(numarare, /if \(error\) return null;/);
    /* Panoul cere confirmarea intr-un dialog al paginii, cu textul serverului. */
    assert.match(intre(viu(PANOU_CONFIG), "function deconecteaza(", "return ("), /if \(r\.fel === "confirmare"\) \{\s*setDeConfirmat\(r\.error\);/);
  });

  test("⚠⚠ caseta comenzii: platile, „Verifică la bancă” si rambursarea platilor care NU sunt ale comenzii, fiecare cu dreptul ei", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "gpwebpay" && \(\s*<GpwebpayComandaPanel /);
    /* Schimbarea starii comenzii nu cheama nimic de la banca: rambursarea are butonul ei. */
    assert.ok(!/gpwebpay/i.test(viu("src/lib/actions/order.actions.ts").replace(/gpwebpay_config/g, "")), "schimbarea de status cheama ceva de la GP webpay");

    const caseta = viu(CASETA);
    assert.match(caseta, /useAreVoie\("comenzi\.editeaza"\)/);
    assert.match(caseta, /useAreVoie\("comenzi\.anuleaza"\)/);
    assert.match(caseta, /p\.poateVerifica && areVoieSaVerifice/);
    assert.match(caseta, /p\.poateRambursa && areVoieSaRamburseze/);
    assert.ok(caseta.includes("title={`Plăți ${NUME_GPWEBPAY}`}"));
    assert.equal([...caseta.matchAll(/from "@\/lib\/actions\/gpwebpay\.actions"/g)].length, 1);
    assert.match(caseta, /import \{ platileGpwebpayAleComenzii, rambourseazaPrinGpwebpay, verificaPlataGpwebpay \} from "@\/lib\/actions\/gpwebpay\.actions";/);
    /* Rambursarea pleaca numai din dialog, cu plata aleasa (id-ul ei). */
    assert.match(caseta, /rambourseazaPrinGpwebpay\(orderId, p\.id\)/);
    /* Numele butoanelor vin din `cuvinte.ts`: aceleasi le citeste omul in ghid si in vesti. */
    assert.ok(caseta.includes("{BUTON_VERIFICA_GPWEBPAY}"));
    assert.ok(caseta.includes("{p.inPlus ? BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY : BUTON_RAMBURSEAZA_GPWEBPAY}"));
    for (const text of [BUTON_VERIFICA_GPWEBPAY, BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY]) {
      assert.ok(!caseta.includes(text), `caseta scrie de mana „${text}”`);
    }

    const d = viu(DIN_PANOU);
    /* ⚠ Citirile de aici pleaca cu clientul de SISTEM: fiecare e legata de magazinul verificat de poarta actiunii. */
    const citiri = [...d.matchAll(/admin\.from\("(\w+)"\)([\s\S]*?)(?:\.maybeSingle\(\)|\.limit\(|;)/g)];
    assert.equal(citiri.length, 7, "o citire noua in din-panou.ts: leag-o de magazin si numar-o aici");
    for (const [, tabel, lant] of citiri) assert.ok(lant.includes('.eq("business_id", '), `${tabel}: citire nelegata de magazin`);
    /* Id-ul platii vine din browser: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. */
    assert.match(d, /\.eq\("id", p\.idPlata\)\.eq\("business_id", p\.businessId\)\.eq\("order_id", p\.orderId\)\.maybeSingle\(\);/);
    const verificare = intre(d, "export async function verificaPlataGpDinPanou", "export type RezultatRambursarePanouGp");
    /* Cu o piedica nu pleaca nimic; e aceeasi intrebare ca a cronului, fara o regula a ei despre bani. */
    const intrebare = loc(verificare, 'intreabaSiAplicaGp(admin, cfg, plata as RandPlata, "panou")', "verificarea din panou");
    for (const piedica of [
      'if (piedica === "deconectat" || !cfg) {', 'if (piedica === "alte_date") {', 'if (piedica === "chei_refuzate") {',
      'if (piedica === "fara_serviciu") return', 'if (piedica === "cheie_necitita") {', "gpwebpay-panou:${p.businessId}",
    ]) assert.ok(loc(verificare, piedica, "verificarea din panou") < intrebare, piedica);
    assert.ok(!/finalizeazaPlataComenzii|payment_status:|\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(d), "panoul are o regula a lui despre bani");
  });

  test("⚠⚠ rambursarea platii comenzii: din caseta „Plată”, fara id; „a comenzii” se afla din comanda, nu din buton", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /result = await rambourseazaPrinGpwebpay\(order\.id\);/);
    assert.match(o, /poateAnula && order\.payment_method === "gpwebpay"\s*&& order\.payment_status === "paid"\s*&& Boolean\(order\.gpwebpay_order_id\) && \(/);
    const d = viu(DIN_PANOU);
    const f = intre(d, "export async function ramburseazaDinPanouGp", "export async function platiInDrumGp");
    assert.match(f, /idPlata = order\.gpwebpay_order_id;/);
    assert.match(f, /ramburseazaPlataGp\(admin, cfg \?\? citesteConfigGpwebpay\(null\), plata as RandPlata, plata\.id === order\.gpwebpay_order_id\)/);
    assert.match(f, /\.eq\("id", idPlata\)\.eq\("business_id", p\.businessId\)\.eq\("order_id", order\.id\)\.maybeSingle\(\);/);
    /* Aici nu se socoteste nicio suma: o socoteste regula, dupa ce intreaba banca. */
    assert.ok(!/suma_bani|incasat|intors/.test(f));
  });

  test("⚠ portalul, incasarea si rambursarea se spun cu cuvintele din `cuvinte.ts`, in panou si in ghid", () => {
    assert.match(viu(CUVINTE), /export const PORTAL_GPWEBPAY = "portalul GP webpay";/);
    const c = viu(PANOU_CONFIG);
    for (const nume of ["CUM_SE_INCASEAZA_GPWEBPAY", "PORTAL_GPWEBPAY", "GPWEBPAY_TITLU_IMPLICIT"]) assert.ok(c.includes(nume), nume);
    const ghid = readFileSync("src/lib/website/ajutor-categorii/plati-si-facturare.ts", "utf8");
    /* Numai ghidul lui: pana la urmatorul ghid. */
    const inceput = ghid.indexOf('slug: "cum-conectezi-bcr-gp-webpay"');
    assert.ok(inceput > 0, "ghidul BCR GP webpay lipseste");
    const urmatorul = ghid.indexOf('slug: "', inceput + 10);
    const alNostru = ghid.slice(inceput, urmatorul > 0 ? urmatorul : undefined);
    assert.ok(alNostru.length > 2000, "ghidul BCR GP webpay e gol");
    for (const cuvant of [
      "portalul GP webpay", "gpwebpay-pvk.key", "gpe.signing_test", "gpe.signing_prod", "serviciul web", "Order number", "Card online (BCR)",
      ETICHETA_MERCHANT_GPWEBPAY, ETICHETA_CHEIE_PRIVATA_GPWEBPAY, ETICHETA_PAROLA_CHEII_GPWEBPAY, ETICHETA_CHEIE_GPE_GPWEBPAY,
      BUTON_VERIFICA_LEGATURA_GPWEBPAY, BUTON_VERIFICA_GPWEBPAY, BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY,
    ]) {
      assert.ok(alNostru.includes(cuvant), `ghidul nu mai pomeneste „${cuvant}”`);
    }
  });

  test("⚠ vestile serverului numesc campul si butonul CU NUMELE din pagina de configurare (aceleasi constante)", () => {
    const s = viu(SERVER);
    const c = viu(PANOU_CONFIG);
    for (const nume of ["BUTON_VERIFICA_LEGATURA_GPWEBPAY", "ETICHETA_CHEIE_GPE_GPWEBPAY"]) {
      assert.ok(s.includes("„${" + nume + "}”"), `vestea serverului nu mai foloseste ${nume}`);
      assert.ok(c.includes("{" + nume + "}"), `pagina de configurare nu mai foloseste ${nume}`);
    }
  });

  test("⚠⚠ urmele de eroare numesc CAMPURILE ori mediul, nu valorile: peticul (care poarta cheia) nu ajunge in jurnal", () => {
    const s = viu(SALVARE);
    assert.deepEqual(s.match(/details: \{ campuri: [^}]*\}/g), [
      "details: { campuri: Object.keys(petic) }",
      "details: { campuri: Object.keys(petic) }",
      "details: { campuri: lipsa }",
    ], "o urma noua a salvarii: nu are voie sa poarte peticul");
    for (const alta of (s.match(/details: \{[^}]*\}/g) ?? []).filter((x) => !x.startsWith("details: { campuri:"))) {
      assert.match(alta, /^details: \{ mediu: (date\.sandbox \? "test" : "live"|mediulGp\(cfg\)) \}$/, alta);
    }
    assert.match(s, /const lipsa = Object\.keys\(petic\)\.filter\(\(camp\) => JSON\.stringify\(scrisa\[camp\]\) !== JSON\.stringify\(asteptata\[camp\]\)\);/);
    /* In niciun modul o urma nu poarta cheia, parola ori configurarea intreaga. */
    for (const f of IN_APLICATIE) {
      for (const urma of viu(f).match(/details: \{[^}]*\}/g) ?? []) {
        assert.ok(!/cheie_privata|parola|cheiePrivata|\.\.\.cfg|\bcfg\b(?!\))|\binput\b/.test(urma), `${f}: ${urma}`);
      }
    }
  });

  test("⚠ vestile adunate au plafonul lor, consumat INAINTEA vestii; „fara intoarcere” se revendica pe rand inainte de a se spune", () => {
    const s = viu(SERVER);
    const f = s.slice(s.indexOf("export async function spuneCaGpNuRaspunde"));
    const plafon = loc(f, "if (!(await consumaLimita(`gpwebpay-fara-raspuns:${businessId}`, 1, 24 * 3600)).permis) return;", "spuneCaGpNuRaspunde");
    assert.ok(plafon < loc(f, "await spuneMagazinului(admin, businessId, actiune,", "spuneCaGpNuRaspunde"), "vestea pleaca inaintea plafonului");
    assert.ok(loc(f, "if (numere.length === 0) return;", "spuneCaGpNuRaspunde") < plafon);
    const fi = intre(s, "export async function spuneFaraIntoarcereGp", "export async function spuneCaGpNuRaspunde");
    inOrdine(fi, [
      "consumaLimita(`gpwebpay-fara-intoarcere:${businessId}`, 1, 6 * 3600)",
      '.update({ semnal: "fara_intoarcere" })',
      "await spuneMagazinului(",
    ], "spuneFaraIntoarcereGp");
  });
});

describe("textele", () => {
  test("ce citeste CUMPARATORUL e fara diacritice: rutele, intoarcerea, paginile formularului, mesajele de pornire", () => {
    for (const f of [RUTA_START, RUTA_PLATA, RUTA_INTOARCERE, INTOARCERE, FORMULAR]) assert.ok(!DIACRITICE.test(viu(f)), f);
    const s = viu(SERVER);
    for (const nume of ["NEPREGATITA", "NEPORNITA", "DEJA_FACUTA", "NEVERIFICATA", "IN_VERIFICARE", "SE_PREGATESTE", "REUSITA_IN_VERIFICARE", "PAGINA_EXPIRATA", "COMANDA_SCHIMBATA"]) {
      const text = new RegExp(`const ${nume} = "([^"]*)";`).exec(s)?.[1];
      assert.ok(text, `nu mai gasesc textul ${nume}`);
      assert.ok(!DIACRITICE.test(text!), nume);
    }
    const pornire = intre(s, "export async function pornestePlataGp", "export type RezultatFormular");
    const mesaje = pornire.match(/mesaj: "[^"]*"/g) ?? [];
    assert.ok(mesaje.length >= 6, `mesaje de pornire: ${mesaje.length}`);
    for (const m of mesaje) assert.ok(!DIACRITICE.test(m), m);
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.gpwebpay));
  });

  test("ce citeste COMERCIANTUL e cu diacritice: vestile, caseta comenzii, pagina de configurare", () => {
    const s = viu(SERVER);
    assert.match(s, /plățile sunt oprite până scrii din nou cheile/);
    assert.match(s, /plăți pe care nu le-am putut verifica/);
    assert.match(s, /care era deja plătită\. Clientul a plătit de două ori\./);
    assert.match(viu(CUVINTE), /export const BUTON_VERIFICA_GPWEBPAY = "Verifică la bancă";/);
    assert.match(viu(SALVARE), /Nu am salvat nimic\./);
    assert.match(viu(CASETA), /Nu am putut citi plățile \{NUME_GPWEBPAY\}\./);
    assert.match(viu(PANOU_CONFIG), /Neconfigurată/);
  });

  test("nicio linie lunga si niciun sfarsit de rand Windows in fisierele BCR GP webpay", () => {
    const LINIE = String.fromCharCode(0x2014);
    const fisiere = [
      ...readdirSync("src/lib/gpwebpay").map((f) => `src/lib/gpwebpay/${f}`),
      RUTA_START, RUTA_PLATA, RUTA_INTOARCERE, CRON, ACTIUNI, PANOU_CONFIG, CASETA, PAGINA, MIGRATIE, FISA, PORTILE_RUTELOR,
    ];
    assert.ok(fisiere.length >= 45, `fisiere BCR GP webpay: ${fisiere.length}`);
    for (const f of fisiere) {
      const text = readFileSync(f, "utf8");
      assert.ok(!text.includes(LINIE), `linie lunga in ${f}`);
      assert.ok(!text.includes("\r"), `sfarsit de rand Windows in ${f}`);
    }
  });

  test("fisa exista, spune lucrurile care nu se vad din cod si e in cuprinsul documentelor", () => {
    const fisa = readFileSync(FISA, "utf8");
    assert.ok(!/IN LUCRU/.test(fisa), "fisa e tot ciorna dinaintea codului");
    for (const cuvant of [
      "Ce nu stim", "CREATE_ORDER", "DEPOSITFLAG", "getPaymentStatus", "processRefund", "PRCODE 14", "PRCODE 11", "PRCODE 31",
      "PRCODE 25", "PRCODE 15", "PRCODE 80", "chei_refuzate_la", "serviciu_web", "gpwebpay_plati", "gpwebpay_numar_seq", "ednR",
      "portalul GP webpay", "Deposit", "form-action", "503", "simulator", "Unde e legat", "Lansarea (facuta pe 08.12.2026", "S-A APLICAT INAINTE DE DEPLOY",
    ]) {
      assert.ok(fisa.includes(cuvant), `fisa nu mai pomeneste „${cuvant}”`);
    }
    assert.ok(readFileSync("docs/README.md", "utf8").includes("`GPWEBPAY.md`"), "fisa nu e in cuprinsul documentelor");
    assert.ok(readFileSync("docs/plati/REINCERCAREA-PLATII.md", "utf8").includes("| BCR GP webpay |"), "reincercarea nu mai pomeneste BCR GP webpay");
  });
});
