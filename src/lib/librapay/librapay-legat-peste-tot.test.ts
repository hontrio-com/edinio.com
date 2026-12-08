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
  LIBRAPAY_ADRESA_REALA, LIBRAPAY_ADRESA_TEST, LIBRAPAY_CONFIG_IMPLICITA, LIBRAPAY_GAZDE, LIBRAPAY_TITLU_IMPLICIT, MONEDA_LIBRAPAY,
  adresaPlatiiLibrapay,
} from "./config";
import { paginaFormularului } from "./formular";

/*
 * ═══ LibraPay: LEGAT PESTE TOT, SI IN ORDINEA BUNA ═══
 *
 * Un procesator nou se leaga in ~30 de locuri (lista e in `docs/plati/LIBRAPAY.md`). Fiecare uitare de aici a existat
 * deja la altcineva (Netopia fara intoarcere, Klarna lipsa din selectul Setarilor, iPay pe ramura „altfel”). Proba asta
 * cade la prima uitare.
 *
 * In plus fata de PayU si Viva: LibraPay NU are un API de intrebat. Semnatura raspunsului e singura dovada, deci
 * comanda se marcheaza platita intr-un singur loc, o singura data pe plata, si numai de o veste proaspata.
 *
 * Migratia e in productie din 08.12.2026 (lansarea unica): fisierul sta in `migrations/`, iar schema de referinta si
 * `permisiuni-baza.ts` o cuprind (proba de la sfarsitul sectiunii despre migratie).
 */

const viu = (f: string) => faraComentarii(readFileSync(f, "utf8"));
const MIGRATIE = "migrations/2027-03-01-librapay.sql";
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const CFG_GATA = {
  enabled: true, sandbox: false, merchant_name: "Magazin de proba", merchant_url: "magazin-de-proba.ro",
  merchant_email: "plati@magazin-de-proba.ro", merchant_id: "000000012345678", terminal: "12345678",
  merchant_key: "00112233445566778899AABBCCDDEEFF",
};

/** Bucata dintr-un fisier dintre doua repere; cade daca vreunul lipseste. */
function intre(text: string, deLa: string, panaLa: string): string {
  const a = text.indexOf(deLa);
  assert.ok(a >= 0, `nu mai gasesc „${deLa}”`);
  const b = text.indexOf(panaLa, a + deLa.length);
  assert.ok(b > a, `nu mai gasesc „${panaLa}” dupa „${deLa}”`);
  return text.slice(a, b);
}

describe("modelul comun si regulile despre bani", () => {
  test("LibraPay e procesator, are eticheta de vitrina (fara diacritice), ruta de pornire si e plata online", () => {
    assert.ok((PAYMENT_PROCESSOR_TYPES as readonly string[]).includes("librapay"));
    assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.librapay, "Card online (LibraPay)");
    assert.ok(!DIACRITICE.test(PAYMENT_METHOD_DEFAULT_LABELS.librapay));
    assert.equal(RUTA_PORNIRE_PLATA.librapay, "/api/librapay/start");
    assert.ok(existsSync("src/app/api/librapay/start/route.ts"));
    assert.ok((PLATI_ONLINE as readonly string[]).includes("librapay"), "o plata anulata ar raporta venit");
  });

  test("e plata cu cardul, platita inainte: reducerea de card, „Card” pe factura, platita online la easySales", () => {
    assert.equal(isCardPaymentMethod("librapay"), true);
    assert.equal(tipIncasareOblio("librapay"), "Card");
    assert.equal(modulDePlata("librapay"), 1);
  });

  test("⚠ gata de incasat doar cu TOT ce intra in semnatura si cu cheia", () => {
    assert.equal(processorReadiness({ librapay_config: CFG_GATA }).librapay, true);
    for (const camp of ["merchant_name", "merchant_url", "merchant_email", "merchant_id", "terminal", "merchant_key"] as const) {
      assert.equal(processorReadiness({ librapay_config: { ...CFG_GATA, [camp]: "" } }).librapay, false, camp);
    }
    assert.equal(processorReadiness({ librapay_config: { ...CFG_GATA, enabled: false } }).librapay, false);
    assert.equal(processorReadiness({}).librapay, false);
  });

  test("se ofera si comenzilor internationale si pe firma (card in lei, ca Netopia, Stripe, Revolut, PayU si Viva)", () => {
    const m = metodeLaComanda([{ type: "librapay" as const }], { faraRamburs: true, international: true, firma: true, totalTbi: 0, tbi: null });
    assert.equal(m.length, 1);
    assert.equal(MONEDA_LIBRAPAY, "RON");
  });

  test("⚠ configurarea NU are „titlu afisat”: eticheta de la comanda se schimba numai din Setari, Metode de plata", () => {
    /* La ceilalti procesatori `title` se salveaza si nu il citeste nimeni; aici nu exista un asemenea camp mort. */
    assert.ok(!("title" in LIBRAPAY_CONFIG_IMPLICITA));
    assert.equal(LIBRAPAY_TITLU_IMPLICIT, PAYMENT_METHOD_DEFAULT_LABELS.librapay);
    const panou = viu("src/components/dashboard/LibrapayConfigClient.tsx");
    assert.ok(!/cfg\.title|"title"/.test(panou), "panoul are iar un camp de titlu");
    assert.ok(panou.includes('href="/dashboard/settings?sectiune=plati"'), "panoul nu mai trimite la Metode de plata");
  });
});

describe("rutele publice, secretele, migratia", () => {
  test("poarta MFA lasa sa treaca pornirea, formularul, intoarcerea si notificarile (vin de la cumparator si de la LibraPay)", () => {
    assert.equal(apiFaraPoarta("/api/librapay/start"), true);
    assert.equal(apiFaraPoarta("/api/librapay/formular/1a2b3c4d-0000-4000-8000-000000000000"), true);
    assert.equal(apiFaraPoarta("/api/librapay/intoarcere"), true);
    assert.equal(apiFaraPoarta("/api/librapay/notificare"), true);
    for (const r of ["start", "formular/[plata]", "intoarcere", "notificare"]) {
      assert.ok(existsSync(`src/app/api/librapay/${r}/route.ts`), r);
    }
  });

  test("⚠ secretul: acelasi nume in cod si in migratie, iar vederea se reface dupa el", () => {
    assert.deepEqual([...CAMPURI_SECRETE.librapay_config], ["merchant_key"]);
    const m = readFileSync(MIGRATIE, "utf8");
    assert.ok(m.includes("('librapay_config', 'merchant_key')"), "cheia nu se cripteaza in baza");
    assert.match(m, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
    assert.match(m, /when ''librapay_config'' then array\[''integrari\.administreaza''\]/, "coloana nu se poate scrie din panou");
    assert.match(m, /raise exception 'harta coloanelor din setari nu are forma asteptata/, "o harta cu alta forma ar trece in tacere");
  });

  test("⚠ platile: scrie numai serverul, coloanele se dau pe nume, iar `ORDER`-ul e unic in toata platforma", () => {
    const m = readFileSync(MIGRATIE, "utf8");
    assert.match(m, /alter table public\.librapay_plati enable row level security;/);
    assert.match(m, /revoke all on table public\.librapay_plati from anon, authenticated;/);
    const grant = /grant select \(([^)]*)\) on table public\.librapay_plati to authenticated/.exec(m)?.[1] ?? "";
    assert.ok(grant, "nu mai gasesc privilegiul pe coloane");
    const coloane = grant.split(",").map((c) => c.trim());
    /* Adresa de intoarcere nu are ce cauta in browser; restul platii il citeste caseta comenzii. */
    assert.ok(!coloane.includes("backref"), "`backref` se poate citi din browser");
    for (const c of ["stare", "hotarare", "motiv", "ordin", "suma_bani", "intors_bani", "istoric", "rrn"]) assert.ok(coloane.includes(c), c);
    assert.ok(!/grant (insert|update|delete)[^;]*on table public\.librapay_plati to (anon|authenticated)/.test(m), "browserul poate scrie plati");
    assert.match(m, /pune_regula_membri\('public\.librapay_plati', 'select'/, "echipa magazinului nu-si vede platile");
    assert.match(m, /create unique index if not exists librapay_plati_ordin_idx\s+on public\.librapay_plati \(ordin\);/);
    assert.ok(m.includes("check (ordin ~ '^[1-9][0-9]{9,14}$')"), "ORDER-ul nu e pazit ca text de cifre");
    assert.ok(m.includes("check (terminal ~ '^[0-9]{8}$')"));
    /* O hotarare exista numai pentru o plata aprobata, si orice plata aprobata are una. */
    assert.ok(m.includes("check ((hotarare is not null) = (stare = 'autorizata'))"));
    assert.ok(m.includes("intors_bani bigint default 0,"), "„nicio anulare vazuta” nu mai e 0 din oficiu");
    assert.match(m, /^begin;$/m);
    assert.match(m, /^commit;$/m);
    assert.match(m, /notify pgrst, 'reload schema';\s*$/);
  });

  test("LibraPay NU are operatii in registrul de operatii externe (v1 nu trimite nimic la LibraPay in afara formularului)", () => {
    assert.ok(!/librapay/i.test(viu("src/lib/operatii/registru.ts")));
    assert.ok(!/operatii_externe/.test(readFileSync(MIGRATIE, "utf8")), "migratia atinge registrul");
    assert.ok(!existsSync("src/lib/librapay/client.ts"), "a aparut un client de API: fisa si regulile despre bani trebuie regandite");
  });

  test("⚠ migratia e in productie (08.12.2026): nu mai asteapta, iar schema de referinta si harta bazei o cuprind", () => {
    assert.ok(!existsSync("docs/plati/2027-03-01-librapay.sql"), "a ramas o copie a migratiei in docs/plati");
    assert.doesNotMatch(readFileSync("scripts/verifica-tipuri-db.mjs", "utf8"), /2027-03-01-librapay\.sql/, "a ramas in `IN_ASTEPTARE` dupa lansare");
    const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    assert.ok(baseline.includes("create table if not exists public.librapay_plati ("), "tabelul platilor LibraPay lipseste din schema de referinta");
    const comenzi = /create table if not exists public\.orders \(\n([\s\S]*?)\);\n/.exec(baseline)?.[1] ?? "";
    assert.match(comenzi, /^ {2}librapay_order text,?$/m, "`orders.librapay_order` lipseste din schema de referinta");
    assert.ok(baseline.includes("privat.decripteaza_config(librapay_config, '{merchant_key}'::text[]) AS librapay_config"),
      "vederea setarilor nu decripteaza secretele LibraPay");
    assert.ok(baseline.includes("    when 'librapay_config' then array['integrari.administreaza']"), "coloana nu e deschisa membrilor in harta din baza");
    const harta = readFileSync("src/lib/acces/permisiuni-baza.ts", "utf8");
    assert.match(harta, /^ {2}librapay_plati: \{ citeste: COMENZI_DIN_AFARA \},$/m, "membrii nu-si vad platile");
    assert.match(harta, /\blibrapay_config: CHEI,/, "coloana setarilor nu e in harta codului");
    /* Antetul migratiei spune ordinea: baza inaintea codului. */
    assert.match(readFileSync(MIGRATIE, "utf8"), /S-A APLICAT INAINTE DE DEPLOY/);
  });
});

describe("pagina formularului semnat", () => {
  test("⚠ politica generala numeste cele doua gazde LibraPay (plasa paginii formularului), si ele sunt chiar cele din cod", () => {
    /* Directiva insasi (un rand intreg), nu vreo pomenire a ei dintr-un comentariu. Pagina formularului are politica
       ei (proba urmatoare); gazdele raman si aici pentru cazul in care browserul ar primi amandoua antetele. */
    const csp = /^\s*"(form-action [^"]*)",\s*$/m.exec(readFileSync("next.config.ts", "utf8"))?.[1] ?? "";
    assert.ok(csp, "nu mai gasesc `form-action` in next.config.ts");
    assert.deepEqual([...LIBRAPAY_GAZDE].sort(), ["https://merchant.librapay.ro", "https://secure.librapay.ro"]);
    for (const gazda of LIBRAPAY_GAZDE) assert.ok(csp.split(" ").includes(gazda), `${gazda} lipseste din form-action general: cu amandoua antetele aplicate, formularul n-ar mai pleca`);
    assert.ok(!/form-action[^"]*\bhttps:(\s|$)/.test(csp), "form-action a redevenit „orice https”");
    assert.equal(LIBRAPAY_ADRESA_REALA, "https://secure.librapay.ro/pay_auth.php");
    assert.equal(LIBRAPAY_ADRESA_TEST, "https://merchant.librapay.ro/pay_auth.php");
    assert.equal(adresaPlatiiLibrapay(false), LIBRAPAY_ADRESA_REALA);
    assert.equal(adresaPlatiiLibrapay(true), LIBRAPAY_ADRESA_TEST);
    for (const adresa of [LIBRAPAY_ADRESA_REALA, LIBRAPAY_ADRESA_TEST]) assert.ok((LIBRAPAY_GAZDE as readonly string[]).includes(new URL(adresa).origin));
  });

  test("⚠ pagina formularului are politica EI, `form-action https:`, intr-o regula pusa DUPA cea generala", () => {
    /* Masurat in Chrome: `form-action` se aplica si redirectarii cu care raspunde gazda. Cu o lista de gazde, o
       redirectare a lui `pay_auth.php` in alta parte ar opri plata, tacut. Vezi nota din next.config.ts. */
    const config = viu("next.config.ts");
    /* Adresa regulii e calea rutei: dosarul `[plata]` e `:plata` in regula. */
    assert.ok(existsSync("src/app/api/librapay/formular/[plata]/route.ts"), "ruta formularului s-a mutat: se muta si regula din next.config.ts");
    const REGULA = 'source: "/api/librapay/formular/:plata"';
    const generala = config.indexOf('source: "/(.*)"');
    const aPaginii = config.indexOf(REGULA);
    assert.ok(generala > 0, "nu mai gasesc regula generala de antete");
    assert.ok(aPaginii > 0, "nu mai gasesc regula paginii formularului");
    assert.equal(config.split(REGULA).length - 1, 1, "regula paginii apare de mai multe ori");
    assert.ok(aPaginii > generala, "regula paginii sta inaintea celei generale: Next o aplica pe ULTIMA care se potriveste");
    /* Ultima regula care pune antetul asta e a paginii, si poarta politica paginii. */
    const ANTET = 'key: "Content-Security-Policy"';
    const ultima = config.lastIndexOf(ANTET);
    assert.ok(ultima > aPaginii, "regula paginii nu mai pune antetul de securitate");
    assert.ok(config.slice(ultima).startsWith(`${ANTET}, value: cspFormularPlata }`), "dupa regula paginii mai e una cu acelasi antet: ar castiga aceea");
    assert.equal(config.slice(aPaginii, ultima).split("source:").length - 1, 1, "antetul nu mai e in regula paginii");
    /* Politica paginii = cea generala, cu o singura directiva inlocuita. */
    assert.ok(config.includes('const FORM_ACTION_FORMULAR_PLATA = "form-action https:";'), "directiva paginii s-a schimbat");
    assert.ok(config.includes('.map((d) => (d.startsWith("form-action ") ? FORM_ACTION_FORMULAR_PLATA : d))'), "politica paginii nu mai e cea generala cu o directiva inlocuita");
    assert.ok(config.includes('const csp = directive.join("; ");'), "politica generala nu mai e facuta din aceeasi lista de directive");
    /* Pagina nu aduce nimic din afara si are un singur formular: directiva deschisa nu are ce sa scape. */
    const html = paginaFormularului({ actiune: LIBRAPAY_ADRESA_TEST, campuri: [["ORDER", "1234567890123"]], inapoi: "https://magazin.example/confirm" });
    assert.equal(html.split("<form").length - 1, 1);
    assert.equal(html.split("<script").length - 1, 1);
    for (const strain of ["<script src", "<link", "<img", "<iframe", "formaction", "@import", "url("]) assert.ok(!html.includes(strain), `pagina formularului a capatat ${strain}`);
  });

  test("pagina nu se tine in cache, nu se indexeaza, iar id-ul platii e verificat ca UUID", () => {
    const r = viu("src/app/api/librapay/formular/[plata]/route.ts");
    /* Antetele PAGINII anume (ruta mai scrie `no-store` si pe raspunsurile ei de refuz). */
    const antete = intre(r, "const ANTETE_PAGINA = {", "};");
    assert.match(antete, /"Cache-Control": "no-store, max-age=0"/);
    assert.match(antete, /"X-Robots-Tag": "noindex, nofollow"/);
    assert.match(r, /new NextResponse\(r\.html, \{ status: 200, headers: ANTETE_PAGINA \}\)/);
    assert.match(r, /if \(!UUID\.test\(idPlata \?\? ""\)\) return acasa\(\);/);
    assert.match(r, /formularulPlatiiLibrapay\(createAdminClient\(\), idPlata\)/);
  });

  test("⚠ formularul se face din starea de ACUM: comanda, suma, metoda si configurarea se verifica din nou", () => {
    const f = intre(viu("src/lib/librapay/server.ts"), "export async function formularulPlatiiLibrapay", "export type SursaMesaj");
    const i = (s: string) => {
      const k = f.indexOf(s);
      assert.ok(k >= 0, `nu mai gasesc „${s}” in formular`);
      return k;
    };
    const semnare = i("semneazaCererea(");
    for (const garda of [
      'if (plata.stare === "autorizata") return { ok: false, catre: pagini.reusita };',
      'if (order.payment_status === "paid" || order.payment_status === "refunded") return { ok: false, catre: pagini.reusita };',
      'if (order.status === "cancelled" || order.status === "refunded") return { ok: false, catre: pagini.reusita };',
      'if (plata.stare !== "creata")',
      "<= FORMULAR_VALABIL_MS))",
      'if (order.payment_method !== "librapay")',
      "if (inBani(order.total) !== Number(plata.suma_bani))",
      "!librapayPoateSemna(raw) || cfg.terminal !== plata.terminal",
    ]) assert.ok(i(garda) < semnare, `garda vine dupa semnare: ${garda}`);
    /* TIMESTAMP si NONCE sunt ale deschiderii (LibraPay respinge o cerere mai veche de o ora). */
    assert.ok(i("timestampLibrapay(new Date())") < semnare);
    assert.ok(i("randomBytes(16)") < semnare);
    /* Cele zece campuri ale manualului, in ordinea lui. */
    const campuri = [...f.matchAll(/^\s*\["([A-Z_]+)", /gm)].map((x) => x[1]);
    assert.deepEqual(campuri, ["AMOUNT", "CURRENCY", "ORDER", "DESC", "TERMINAL", "TIMESTAMP", "NONCE", "BACKREF", "DATA_CUSTOM", "P_SIGN"]);
    /* Cheia nu ajunge in pagina: din ea pleaca numai semnatura. */
    assert.ok(!/\["[A-Z_]+", cfg\.merchant_key\]/.test(f));
  });
});

describe("⚠⚠ raspunsul LibraPay: nimic nu se crede fara semnatura, iar comanda se marcheaza intr-un singur loc", () => {
  const server = viu("src/lib/librapay/server.ts");

  test("intoarcerea si notificarea trec prin ACELASI drum si nu ating singure nicio comanda", () => {
    for (const f of ["src/app/api/librapay/intoarcere/route.ts", "src/app/api/librapay/notificare/route.ts"]) {
      const r = viu(f);
      assert.match(r, /primesteMesajulLibrapay\(createAdminClient\(\), campuri, "(intoarcere|notificare)"\)/, f);
      assert.ok(!/finalizeazaPlataComenzii|payment_status|\.from\("orders"\)|\.update\(|\.insert\(|\.rpc\(/.test(r), `${f} scrie pe ocolite`);
    }
    for (const f of ["src/app/api/librapay/start/route.ts", "src/app/api/librapay/formular/[plata]/route.ts", "src/app/api/cron/librapay-reconciliere/route.ts"]) {
      assert.ok(!/finalizeazaPlataComenzii|payment_status: "paid"/.test(viu(f)), `${f} marcheaza plata pe ocolite`);
    }
  });

  test("ordinea dovezilor: `ORDER`-ul nostru, apoi semnatura cu cheia magazinului platii, apoi terminalul; abia apoi se scrie", () => {
    const f = intre(server, "export async function primesteMesajulLibrapay", "type Context =");
    const i = (s: string) => {
      const k = f.indexOf(s);
      assert.ok(k >= 0, `nu mai gasesc „${s}” in primirea mesajului`);
      return k;
    };
    assert.ok(i("raspunsDinCampuri(campuri)") < i('.eq("ordin", ordin)'));
    assert.ok(i('.eq("ordin", ordin)') < i("verificaRaspunsul("));
    assert.ok(i("verificaRaspunsul(") < i("if (m.terminal !== plata.terminal)"));
    assert.ok(i("if (m.terminal !== plata.terminal)") < i("aplicaAprobarea(ctx, plata)"));
    assert.ok(i("if (m.terminal !== plata.terminal)") < i("aplicaAlteMesaje(ctx, plata, fel)"));
    /* Cheia e a magazinului PLATII (nu una venita in cerere), si una cu alta forma nu verifica nimic. */
    assert.match(f, /\.from\("store_settings"\)\.select\("librapay_config"\)\.eq\("business_id", plata\.business_id\)/);
    assert.match(f, /CHEIE_HEX_VALIDA\.test\(cfg\.merchant_key\) \? cfg\.merchant_key : ""/);
    /* Pana la semnatura nu se scrie nimic in baza. */
    const panaLaSemnatura = f.slice(0, i("verificaRaspunsul("));
    assert.ok(!/\.update\(|\.insert\(|\.upsert\(|\.delete\(|\.rpc\(/.test(panaLaSemnatura), "se scrie inaintea verificarii semnaturii");
    /* Cine nu a dovedit ca vine de la LibraPay nu afla id-ul comenzii. */
    assert.match(f, /const neclar = slug \? adresaFaraComanda\(slug, NEVERIFICATA\) : null;/);
    assert.match(f, /return \{ fel: "neverificat", motiv: v\.motiv, catre: neclar \};/);
    assert.ok(!/orderId/.test(intre(server, "export function adresaFaraComanda", "function istoricCu")), "pagina raspunsului neverificat poarta id-ul comenzii");
  });

  test("⚠⚠ UN SINGUR LOC marcheaza comanda platita: `executaHotararea`, dupa regula pura, cu `ORDER`-ul platii", () => {
    const toate = readdirSync("src/lib/librapay").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    let aparitii = 0;
    for (const f of toate) aparitii += (viu(`src/lib/librapay/${f}`).match(/finalizeazaPlataComenzii\(/g) ?? []).length;
    assert.equal(aparitii, 1, "comanda se marcheaza platita din mai multe locuri");
    assert.ok(!/finalizeazaPlataComenzii/.test(viu("src/lib/actions/librapay.actions.ts")), "panoul marcheaza plata");

    const f = intre(server, "async function executaHotararea", "export async function reiaHotararileLibrapay");
    assert.ok(f.indexOf("hotarasteBanii({") > 0 && f.indexOf("hotarasteBanii({") < f.indexOf("finalizeazaPlataComenzii("));
    assert.match(f, /if \(d\.fel === "marcheaza_platita" && orderRow\) \{\s*const r = await finalizeazaPlataComenzii\(admin, \{ id: orderRow\.id, businessId: orderRow\.business_id \}, \{ librapay_order: plata\.ordin \}\);/);
    /* „Nu stim cat s-a intors” ajunge la regula ca `null`, nu ca 0. */
    assert.match(f, /intorsBani: plata\.intors_bani === null \? null : Number\(plata\.intors_bani\)/);
    assert.match(f, /sumaAprobataBani: plata\.aprobat_bani === null \? null : Number\(plata\.aprobat_bani\)/);
    /* Varsta se masoara dupa ceasul nostru, de la pornirea platii. */
    assert.match(f, /varstaMs: Date\.now\(\) - Date\.parse\(plata\.created_at\)/);
    /* Fiecare scriere de incheiere cere revendicarea noastra. */
    assert.match(f, /\.eq\("id", plata\.id\)\.eq\("hotarare", "in_lucru"\);\s*q = revendicare \? q\.eq\("hotarare_la", revendicare\) : q\.is\("hotarare_la", null\);/);
  });

  test("⚠⚠ prima aprobare se revendica intr-o singura scriere; o plata „marcata” ori „nelegata” nu se mai judeca niciodata", () => {
    const aprobare = intre(server, "async function aplicaAprobarea", "async function aprobareRepetata");
    assert.match(aprobare, /hotarare: "in_lucru",/);
    assert.match(aprobare, /\.eq\("id", curenta\.id\)\s*\.eq\("stare", curenta\.stare\)\s*\.eq\("updated_at", curenta\.updated_at\)/);
    assert.match(aprobare, /if \(curenta\.stare === "autorizata"\) return await aprobareRepetata\(ctx, curenta\);/);
    /* Suma aprobata se tine minte numai in moneda platii. */
    assert.match(aprobare, /m\.currency\.toUpperCase\(\) === plata\.moneda\.toUpperCase\(\) \? baniDinSumaLibrapay\(m\.amount\) : null/);
    const preia = intre(server, "async function preiaHotararea", "const TITLU_NELEGARE");
    assert.match(preia, /if \(hotarare !== "de_marcat" && hotarare !== "in_lucru"\) return null;/);
    /*
     * Trei drumuri spre hotarare, si atat: randul abia revendicat de prima aprobare (`scrise`) si cele doua reluari
     * (aprobarea repetata, cronul), amandoua numai cu ce a dat `preiaHotararea`.
     */
    const cheama = [...server.matchAll(/executaHotararea\(admin, (\w+)/g)].map((x) => x[1]);
    assert.deepEqual(cheama.sort(), ["preluata", "preluata", "scrise"], "a aparut un drum nou spre hotarare");
    assert.equal((server.match(/const preluata = await preiaHotararea\(admin, \w+\);/g) ?? []).length, 2);
  });

  test("⚠ plata ramasa in plus se spune O DATA: limita durabila pe plata, luata inaintea semnalarii, dintr-un singur loc", () => {
    /*
     * Purtarea e probata in `server.test.ts`, dar acolo limitatorul durabil raspunde mereu „permis” (nu are baza), deci
     * „o singura data” nu se poate proba prin purtare. Aici se tine de mana randul care o face.
     */
    const f = intre(server, "async function spunePlatileRamaseInPlus", "function durata");
    /* Numai platile aprobate si nelegate ale aceleiasi comenzi: plata platitoare e deja „marcata”, deci nu e printre ele. */
    assert.match(f, /\.eq\("order_id", platitoare\.order_id\)\.eq\("stare", "autorizata"\)\.eq\("hotarare", "nelegata"\);/);
    const limita = f.indexOf("if (!(await consumaLimita(`librapay-in-plus:${r.id}`, 1, 30 * 86_400)).permis) continue;");
    assert.ok(limita > 0, "plata ramasa in plus se poate spune de mai multe ori");
    const intoarsa = f.indexOf("if (toataIntoarsa(");
    assert.ok(intoarsa > 0 && intoarsa < limita, "limita se consuma si pe o plata cu banii intorsi toti");
    assert.ok(limita < f.indexOf("await spune(admin, r, actiune, TITLU_NELEGARE.plata_in_plus"), "semnalarea pleaca inaintea limitei");
    /* Un singur loc o cheama: dupa ce plata aceasta a marcat comanda platita. */
    assert.equal(server.split("spunePlatileRamaseInPlus(").length - 1, 2, "plata in plus se spune si din alt loc");
    assert.match(server, /if \(dupa\) await spunePlatileRamaseInPlus\(admin, dupa, actiune\);/);
  });

  test("⚠ o anulare anuntata de LibraPay NU muta singura nicio comanda (mesajele ei nu sunt in manual)", () => {
    assert.ok(!/aplica_tranzitia_comenzii|baniiSAuIntors|payment_status: "refunded"/.test(server), "o anulare schimba singura comanda");
    const f = intre(server, "async function aplicaAlteMesaje", "async function spuneAnularea");
    assert.ok(!/\.from\("orders"\)/.test(f), "celelalte mesaje ating comanda");
    /* Se tine minte in orice stare: o anulare sosita inaintea aprobarii tot opreste marcarea. */
    assert.match(f, /patch\.intors_bani = intorsDupaAnulare\(\{/);
  });

  test("⚠ notificarea raspunde „1” numai cand o repetare n-ar schimba nimic; restul nu poarta cifra 1", () => {
    const r = viu("src/app/api/librapay/notificare/route.ts");
    assert.match(r, /const PRIMIT = \(\) => text\("1", 200\);/);
    assert.match(r, /case "aplicat":\s*case "strain":\s*return PRIMIT\(\);/);
    assert.match(r, /case "neverificat":\s*return text\("neverificat", 401\);/);
    assert.match(r, /case "reincearca":\s*return text\("reincearca", 503\);/);
    assert.match(r, /return text\("nu e un mesaj LibraPay", 400\);/);
    const corpuri = [...r.matchAll(/text\("([^"]*)", (\d+)\)/g)].map((x) => ({ corp: x[1], status: Number(x[2]) }));
    assert.ok(corpuri.length >= 6, `raspunsuri gasite: ${corpuri.length}`);
    for (const { corp, status } of corpuri) {
      if (corp === "1") assert.equal(status, 200);
      else assert.ok(!corp.includes("1"), `un raspuns care nu e „1” poarta cifra 1: ${corp}`);
    }
    assert.equal(corpuri.filter((c) => c.corp === "1").length, 1, "„1” se scrie intr-un singur loc");
    /* `PRIMIT()` se da de trei ori: aplicat/strain (un singur `return`) si ORDER necunoscut. */
    assert.equal((r.match(/return PRIMIT\(\);/g) ?? []).length, 2);
  });

  test("⚠ intoarcerea clientului raspunde mereu cu o redirectare 303, fara cache (adresa semnata nu ramane in istoric)", () => {
    const r = viu("src/app/api/librapay/intoarcere/route.ts");
    assert.match(r, /NextResponse\.redirect\(adresa, 303\)/);
    assert.match(r, /r\.headers\.set\("Cache-Control", "no-store, max-age=0"\)/);
    assert.match(r, /return r\.catre \? catre\(r\.catre\) : acasa\(\);/);
    assert.match(r, /export async function GET/);
    assert.match(r, /export async function POST/);
  });
});

describe("pornirea platii", () => {
  const f = intre(viu("src/lib/librapay/server.ts"), "export async function pornestePlataLibrapay", "export type RezultatFormular");

  test("⚠ plafonul durabil se consuma abia dupa ce stim ca comanda exista, iar comanda platita ori anulata nu porneste nimic", () => {
    assert.ok(f.indexOf("if (!order) return") > 0 && f.indexOf("if (!order) return") < f.indexOf("consumaLimita(`pay-start:${order.id}`"));
    for (const garda of [
      'if (order.payment_method !== "librapay")',
      'if (order.payment_status === "paid" || order.payment_status === "refunded")',
      'if (order.status === "cancelled" || order.status === "refunded")',
      "if (!librapayPoateSemna(raw))",
    ]) assert.ok(f.indexOf(garda) > 0 && f.indexOf(garda) < f.indexOf('.from("librapay_plati")'), garda);
    assert.match(f, /\.eq\("id", p\.orderId\)\.eq\("business_id", p\.businessId\)/, "comanda nu se cauta in magazinul din cerere");
  });

  test("⚠ o plata aprobata si neintoarsa opreste alta; dublul clic refoloseste plata din ultimul minut", () => {
    const iAprobata = f.indexOf('x.stare === "autorizata" && !toataIntoarsa(');
    const iRefolosit = f.indexOf("const deRefolosit");
    const iScriere = f.indexOf(".insert({");
    assert.ok(iAprobata > 0 && iAprobata < iRefolosit && iRefolosit < iScriere);
    assert.match(f, /acum - Date\.parse\(x\.created_at\) < REFOLOSIRE_MS/);
    assert.match(f, /const deDat = \(x: RandPlata\) => nedeschisa\(x\) && /);
    assert.ok(viu("src/lib/librapay/server.ts").includes('return x.stare === "creata" && !x.formular_la && !x.intoarcere_la && !x.ultima_notificare_la;'),
      "se refoloseste o plata al carei formular a plecat deja ori despre care a venit o veste");
    /* Un ORDER nou la fiecare incercare; unul care exista deja (indexul unic) se trage din nou. */
    assert.match(f, /ordinLibrapay\(order\.order_number, cifreLaIntamplare\(12\)\)/);
    assert.match(f, /error\.code !== "23505"/);
    /* Adresa intoarsa e a paginii NOASTRE, relativa. */
    assert.match(viu("src/lib/librapay/server.ts"), /return `\/api\/librapay\/formular\/\$\{idPlata\}`;/);
  });

  test("⚠⚠ porniri sosite deodata (08.12.2026): o singura plata nedeschisa pe comanda, cu aceleasi patru conditii in migratie, in cod si in baza de proba", () => {
    assert.match(readFileSync(MIGRATIE, "utf8"), /create unique index if not exists librapay_plati_nedeschisa_idx\s+on public\.librapay_plati \(order_id\)\s+where stare = 'creata' and formular_la is null and intoarcere_la is null and ultima_notificare_la is null;/);
    const s = viu("src/lib/librapay/server.ts");
    assert.ok(s.includes('const INDEX_NEDESCHISA = "librapay_plati_nedeschisa_idx";'));
    const baza = readFileSync("src/lib/librapay/server.test.ts", "utf8");
    assert.ok(baza.includes('nume: "librapay_plati_nedeschisa_idx", coloane: ["order_id"],')
      && baza.includes('unde: (r) => r.stare === "creata" && !r.formular_la && !r.intoarcere_la && !r.ultima_notificare_la,'), "baza de proba nu mai are indexul din migratie");
    /* A doua scriere cade pe index si primeste plata scrisa prima, numai daca e pe aceleasi date. */
    assert.ok(f.includes('else if (error?.code === "23505" && error.message.includes(INDEX_NEDESCHISA)) {'));
    assert.ok(f.includes("if (aceea && deDat(aceea as RandPlata)) return { ok: true, adresa: adresaFormularului((aceea as RandPlata).id) };"));
    /* Ordinea: refolosirea, apoi inchiderea platii nedeschise pe care n-o mai dam, abia apoi scrierea celei noi. */
    const locuri = [
      "const deRefolosit = lista.find(deDat);",
      '.update({ stare: "expirata", istoric: istoricCu(x.istoric, { la: new Date().toISOString(), fel: "inlocuita" }) })',
      'stare: "creata",',
    ].map((bucata) => f.indexOf(bucata));
    assert.ok(locuri.every((l) => l > 0), `lipseste o bucata: ${locuri.join(", ")}`);
    assert.deepEqual([...locuri].sort((a, b) => a - b), locuri, `ordinea s-a schimbat: ${locuri.join(", ")}`);
    /* Inchiderea e conditionata de randul citit: un formular deschis ori o veste sosita intre timp il lasa neatins. */
    assert.ok(f.includes('.eq("id", x.id).eq("stare", "creata").eq("updated_at", x.updated_at)\n      .is("formular_la", null).is("intoarcere_la", null).is("ultima_notificare_la", null);'));
  });
});

describe("cronul", () => {
  test("e programat, cere secretul de cron si nu tace cand o trecere pica", () => {
    const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    const cron = vercel.crons.find((c) => c.path === "/api/cron/librapay-reconciliere");
    assert.ok(cron, "cronul nu e programat");
    assert.equal(cron!.schedule, "8,18,28,38,48,58 * * * *");
    const c = viu("src/app/api/cron/librapay-reconciliere/route.ts");
    assert.match(c, /if \(!verificaCron\(req\)\) \{\s*return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\);/);
    for (const trecere of ["reiaHotararileLibrapay(admin,", "expiraPlatileLibrapay(admin)", "semnaleazaNotificariLipsaLibrapay(admin)"]) assert.ok(c.includes(trecere), trecere);
    assert.match(c, /\{ status: cazute\.length === 0 \? 200 : 503 \}/);
    assert.match(c, /severity: "critical"/);
  });

  test("⚠ reluarea hotararilor trece prin aceeasi regula (nu marcheaza pe alt drum)", () => {
    const s = viu("src/lib/librapay/server.ts");
    const f = intre(s, "export async function reiaHotararileLibrapay", "export async function expiraPlatileLibrapay");
    assert.match(f, /const preluata = await preiaHotararea\(admin, rand\);\s*if \(!preluata\) continue;\s*const r = await executaHotararea\(admin, preluata, "cron"\);/);
    assert.ok(!/finalizeazaPlataComenzii/.test(f));
    /* Expirarea e doar o eticheta pe platile fara nicio veste. */
    const e = intre(s, "export async function expiraPlatileLibrapay", "const FARA_NOTIFICARE_DUPA_MS");
    assert.match(e, /\.update\(\{ stare: "expirata" \}\)\s*\.eq\("stare", "creata"\)/);
  });
});

describe("plasarea comenzii, Setarile, panoul", () => {
  test("⚠ selectul de configurare al comenzii aduce `librapay_config` pe AMBELE drumuri (altfel orice comanda LibraPay e refuzata)", () => {
    const o = viu("src/lib/actions/order.actions.ts");
    assert.equal((o.match(/payu_config, viva_config, librapay_config/g) ?? []).length, 2);
  });

  test("Setarile, vitrina si paginile citesc `librapay_config` (altfel LibraPay pare „neconfigurat”)", () => {
    for (const f of [
      "src/app/(dashboard)/dashboard/settings/page.tsx",
      "src/lib/actions/store.actions.ts",
      "src/lib/pages/integrari-pagini.ts",
    ]) {
      assert.match(readFileSync(f, "utf8"), /librapay_config/, f);
    }
  });

  test("cardul LibraPay e livrat in pagina Integrari (nu „in curand”), duce la configurare si are ghid", () => {
    const pagina = readFileSync("src/app/(dashboard)/dashboard/features/page.tsx", "utf8");
    assert.match(pagina, /logo: "\/integrations\/librapay\.png", id: "librapay"/);
    assert.ok(!/librapay\.png", soon: true/.test(pagina));
    assert.match(pagina, /integration\.id === "librapay" \? "\/dashboard\/features\/librapay"/);
    assert.match(pagina, /integration\.id === "librapay" \? librapayActive/);
    assert.match(pagina, /librapayActive = librapayGata\(settings\?\.librapay_config\);/);
    assert.ok(existsSync("public/integrations/librapay.png"));
    assert.ok(existsSync("src/app/(dashboard)/dashboard/features/librapay/page.tsx"));
    assert.deepEqual(GHIDURI_INTEGRARI.librapay, ["plati-si-facturare", "cum-conectezi-librapay"]);
  });

  test("⚠ pagina de configurare nu coboara cheia in browser si arata adresa de notificare a platformei", () => {
    const p = viu("src/app/(dashboard)/dashboard/features/librapay/page.tsx");
    assert.match(p, /mascheazaConfig\("librapay_config", settings\?\.librapay_config \?\? null\)/);
    assert.match(p, /getCachedBusinessWithSettings\(user\.id, "integrari\.vede"\)/);
    assert.match(p, /adresaNotificari: adresaNotificariiLibrapay\(\)/);
    const c = viu("src/components/dashboard/LibrapayConfigClient.tsx");
    assert.match(c, /id="librapay-cheie" type="password"/);
    assert.match(c, /autoComplete="new-password"/, "managerul de parole ar completa cheia");
    /* Cheia pleaca la server numai daca omul a scris una; goala inseamna „pastreaz-o pe cea salvata”. */
    assert.match(c, /merchant_key: "" \}\), \[initialConfig\]\)/);
    /* LibraPay nu are un apel de proba: panoul nu promite o verificare a legaturii. */
    assert.ok(!/Verifică legătura/.test(c));
  });

  test("actiunile panoului: fiecare isi verifica omul, salvarea cere `integrari.administreaza`, iar urmele poarta numele integrarii", () => {
    const a = viu("src/lib/actions/librapay.actions.ts");
    assert.match(a, /const \{ magazinulMeuSauNimic \} = poartaIntegrarii\("LibraPay"\);/);
    const salvare = intre(a, "export async function salveazaConfigLibrapay", "export async function deconecteazaLibrapay");
    assert.match(salvare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    assert.match(salvare, /pastreazaSecretele\("librapay_config"/);
    const deconectare = intre(a, "export async function deconecteazaLibrapay", "export async function platileLibrapayAleComenzii");
    assert.match(deconectare, /magazinulOmului\("integrari\.administreaza", businessId\)/);
    const plati = intre(a, "export async function platileLibrapayAleComenzii", "export async function declaraPlataLibrapayAnulata");
    assert.match(plati, /VEDE_COMENZI_DIN_AFARA/);
    assert.match(plati, /plataPentruPanou\(/);
    /* Adresa de intoarcere nu se citeste pentru caseta. */
    assert.ok(!/backref/.test(plati));
  });

  test("⚠⚠ LibraPay NU are buton de rambursare: caseta comenzii doar arata si tine o DECLARATIE, care nu muta bani si nu atinge comanda", () => {
    const o = viu("src/components/dashboard/OrderDetailClient.tsx");
    assert.match(o, /order\.payment_method === "librapay" && \(\s*<LibrapayComandaPanel /);
    assert.ok(!/rambourseazaPrinLibrapay|prin: "LibraPay"/.test(o), "a aparut un buton de rambursare fara un apel de rambursare");
    assert.ok(!/librapay/i.test(viu("src/lib/actions/order.actions.ts").replace(/librapay_config/g, "")), "schimbarea de status cheama ceva de la LibraPay");

    const a = viu("src/lib/actions/librapay.actions.ts");
    assert.deepEqual(
      [...a.matchAll(/^export async function (\w+)/gm)].map((x) => x[1]).sort(),
      ["declaraPlataLibrapayAnulata", "deconecteazaLibrapay", "platileLibrapayAleComenzii", "salveazaConfigLibrapay"],
      "o actiune noua: daca muta bani, cere registru, cheie de idempotenta si fisa rescrisa",
    );
    const declaratie = a.slice(a.indexOf("export async function declaraPlataLibrapayAnulata"));
    assert.match(declaratie, /magazinulMeuSauNimic\(supabase, user\.id, order\.business_id, "comenzi\.anuleaza", "id"\)/);
    /* Plata trebuie sa fie a ACESTEI comenzi: id-ul vine din browser. */
    assert.match(declaratie, /\.eq\("id", String\(idPlata \?\? ""\)\)\.eq\("business_id", order\.business_id\)\.eq\("order_id", order\.id\)/);
    assert.ok(!/\.update\(|\.rpc\(|payment_status/.test(declaratie), "declaratia scrie pe comanda");

    const regula = intre(viu("src/lib/librapay/server.ts"), "export async function declaraPlataAnulataLibrapay", "\n}\n");
    assert.ok(!/\.from\("orders"\)|finalizeazaPlataComenzii|aplica_tranzitia_comenzii/.test(regula), "declaratia atinge comanda");
    assert.match(regula, /const poate = \(r: RandPlata\) => r\.stare === "autorizata" && r\.hotarare === "nelegata";/);

    const caseta = viu("src/components/dashboard/librapay/LibrapayComandaPanel.tsx");
    assert.match(caseta, /useAreVoie\("comenzi\.anuleaza"\)/);
    assert.match(caseta, /p\.poateDeclara && areVoieSaDeclare/);
    assert.match(caseta, /Edinio nu anulează nimic la LibraPay/);
  });

  test("⚠ pre-autorizarea se SPUNE: in caseta platii, in pagina de configurare si in ghid", () => {
    assert.match(viu("src/lib/librapay/panou.ts"), /pre-autorizare/);
    const c = viu("src/components/dashboard/LibrapayConfigClient.tsx");
    assert.match(c, /O plată aprobată nu e încă încasată/);
    assert.match(c, /30 de zile/);
    const ghid = readFileSync("src/lib/website/ajutor-categorii/plati-si-facturare.ts", "utf8");
    /* Numai ghidul lui: pana la urmatorul ghid (dupa el s-au adaugat altele, cu alte reguli si alte cuvinte). */
    const inceput = ghid.indexOf('slug: "cum-conectezi-librapay"');
    const alNostru = ghid.slice(inceput, ghid.indexOf('slug: "', inceput + 10));
    assert.ok(alNostru.length > 500, "ghidul LibraPay lipseste");
    assert.match(alNostru, /pre-autorizare/);
    assert.match(alNostru, /30 de zile/);
    assert.match(alNostru, /Din Edinio nu se pot trimite bani înapoi prin LibraPay/);
  });
});

describe("textele", () => {
  test("ce citeste CUMPARATORUL e fara diacritice: pornirea, pagina formularului, intoarcerea, motivele de refuz", () => {
    for (const f of [
      "src/app/api/librapay/start/route.ts",
      "src/app/api/librapay/formular/[plata]/route.ts",
      "src/app/api/librapay/intoarcere/route.ts",
      "src/lib/librapay/formular.ts",
    ]) assert.ok(!DIACRITICE.test(viu(f)), f);
    const s = viu("src/lib/librapay/server.ts");
    for (const nume of ["NEPREGATITA", "NEPORNITA", "NEFINALIZATA", "DUPLICATA", "LEGATURA_EXPIRATA", "NEVERIFICATA"]) {
      const text = new RegExp(`const ${nume} = "([^"]*)";`).exec(s)?.[1];
      assert.ok(text, `nu mai gasesc textul ${nume}`);
      assert.ok(!DIACRITICE.test(text!), nume);
    }
    const pornire = intre(s, "export async function pornestePlataLibrapay", "export type RezultatFormular");
    const mesaje = pornire.match(/mesaj: "[^"]*"/g) ?? [];
    assert.ok(mesaje.length >= 6, `mesaje de pornire: ${mesaje.length}`);
    for (const m of mesaje) assert.ok(!DIACRITICE.test(m), m);
    const formular = intre(s, "export async function formularulPlatiiLibrapay", "export type SursaMesaj");
    for (const m of formular.match(/esuata\("[^"]*"\)/g) ?? []) assert.ok(!DIACRITICE.test(m), m);
    const refuz = intre(viu("src/lib/librapay/stari.ts"), "export function motivPentruClient", "\n}\n");
    assert.ok((refuz.match(/return "/g) ?? []).length >= 4);
    assert.ok(!DIACRITICE.test(refuz), "motivul aratat cumparatorului are diacritice");
  });

  test("ce citeste COMERCIANTUL e cu diacritice: notificarile, caseta comenzii, pagina de configurare", () => {
    const s = viu("src/lib/librapay/server.ts");
    assert.match(s, /Răspunsurile LibraPay nu trec verificarea/);
    assert.match(s, /Notificările LibraPay nu ajung la Edinio/);
    assert.match(viu("src/components/dashboard/LibrapayConfigClient.tsx"), /Adresa de notificare \(necesară\)/);
    assert.match(viu("src/components/dashboard/librapay/LibrapayComandaPanel.tsx"), /title="Plăți LibraPay"/);
  });

  test("nicio linie lunga in fisierele LibraPay", () => {
    const LINIE = String.fromCharCode(0x2014);
    const fisiere = [
      ...readdirSync("src/lib/librapay").map((f) => `src/lib/librapay/${f}`),
      "src/app/api/librapay/start/route.ts",
      "src/app/api/librapay/formular/[plata]/route.ts",
      "src/app/api/librapay/intoarcere/route.ts",
      "src/app/api/librapay/notificare/route.ts",
      "src/app/api/cron/librapay-reconciliere/route.ts",
      "src/lib/actions/librapay.actions.ts",
      "src/components/dashboard/LibrapayConfigClient.tsx",
      "src/components/dashboard/librapay/LibrapayComandaPanel.tsx",
      "src/app/(dashboard)/dashboard/features/librapay/page.tsx",
      MIGRATIE,
      "docs/plati/LIBRAPAY.md",
    ];
    assert.ok(fisiere.length >= 24, `fisiere LibraPay: ${fisiere.length}`);
    for (const f of fisiere) assert.ok(!readFileSync(f, "utf8").includes(LINIE), `linie lunga in ${f}`);
  });

  test("fisa exista si spune lucrurile care nu se vad din cod", () => {
    const fisa = readFileSync("docs/plati/LIBRAPAY.md", "utf8");
    for (const cuvant of ["pre-autorizare", "IPN", "STRING", "form-action", "un terminal", "simulator", "Lansarea (facuta pe 08.12.2026"]) {
      assert.ok(fisa.includes(cuvant), `fisa nu mai pomeneste „${cuvant}”`);
    }
  });
});
