import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { CAMPURI_SECRETE } from "@/lib/integrari/secrete";
import { COLOANE_SETARI } from "@/lib/acces/permisiuni-baza";
import { INTEGRARI_IN_JURNAL } from "@/lib/echipa/etichete-jurnal";
import { BLOCK_META, BLOCURI_INTEGRARI, createBlock } from "@/lib/pages/blocks.types";
import { GHIDURI_INTEGRARI } from "@/lib/dashboard/ghiduri-integrari";
import { SECRETE_OPTINMONSTER, caleaWebhookului } from "./config";
import { NUME_REGULI, NUME_TEXTE } from "./date-pagina";
import { ATRIBUT_INLINE } from "./semnale";

/*
 * OptinMonster, legat peste tot: probe pe SURSA, pentru legaturile care nu se vad intr-o proba de functie.
 * Fiecare apara o regula care, rupta, n-ar da nicio eroare: un script incarcat fara acord sau pe gazda
 * platformei, secretul webhookului ajuns in pagina vizitatorului, o actiune fara verificarea
 * proprietarului, o variabila promisa in panou pe care pagina n-o mai publica.
 */

const citeste = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
/** Codul viu, fara comentarii: o regula scrisa intr-un comentariu nu e o regula. */
const viu = (p: string) => citeste(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const NUME_MIGRATIE = "2027-03-08-optinmonster.sql";
const IN_DOCS = `docs/marketing/${NUME_MIGRATIE}`;
const IN_MIGRATII = `migrations/${NUME_MIGRATIE}`;
/** Pana la lansare migratia sta in `docs/marketing/`; in ziua lansarii se muta in `migrations/`. */
const MIGRATIA = existsSync(IN_MIGRATII) ? IN_MIGRATII : IN_DOCS;

const LAYOUT = "src/app/(public)/[slug]/layout.tsx";
const CONFIRMARE = "src/app/(public)/[slug]/confirm/page.tsx";
const RUTA = "src/app/api/optinmonster/webhook/[magazin]/[cheie]/route.ts";
const ACTIUNI = "src/lib/actions/optinmonster.actions.ts";
const PANOU = "src/components/dashboard/OptinMonsterClient.tsx";

/* ── baza ───────────────────────────────────────────────────────────────── */

test("secretul webhookului: acelasi camp in cod si in migratie, criptat in baza", () => {
  const sql = citeste(MIGRATIA);
  assert.deepEqual([...SECRETE_OPTINMONSTER], ["webhook_secret"]);
  for (const camp of SECRETE_OPTINMONSTER) {
    assert.match(sql, new RegExp(`\\('optinmonster_config', '${camp}'\\)`), camp);
  }
  assert.match(sql, /alter table privat\.store_settings\s+add column if not exists optinmonster_config jsonb;/);
  /* Fara cele doua reconstruiri, vederea nu stie de coloana si nu cripteaza campul. */
  assert.match(sql, /select privat\.reconstruieste_store_settings\(\);\s*select privat\.reconstruieste_store_settings_upd\(\);/);
  assert.ok(sql.indexOf("insert into privat.campuri_secrete") < sql.indexOf("select privat.reconstruieste_store_settings();"));
  assert.match(sql, /notify pgrst, 'reload schema';/);
  /*
   * ⚠ NU e in `CAMPURI_SECRETE`: lista aceea ascunde campul in panou, iar comerciantul trebuie sa poata
   * citi adresa webhookului ca s-o lipeasca in OptinMonster (ca la `notice_config.webhook_secret`).
   */
  assert.equal(Object.hasOwn(CAMPURI_SECRETE, "optinmonster_config"), false);
});

test("migratia e ori in asteptare, ori aplicata: niciodata intre", () => {
  const verificator = citeste("scripts/verifica-tipuri-db.mjs");
  const inAsteptare = verificator.includes(`"${IN_DOCS}"`);
  if (MIGRATIA === IN_DOCS) {
    /* Inainte de lansare: verificatorul de tipuri stie ca schema din productie nu are inca coloana. */
    assert.ok(inAsteptare, "migratia sta in docs/, dar nu e trecuta in IN_ASTEPTARE");
    assert.ok(!existsSync(IN_MIGRATII));
  } else {
    /* Dupa lansare: iese din asteptare, iar schema de referinta o cuprinde. */
    assert.ok(!inAsteptare, "migratia s-a mutat in migrations/, dar a ramas in IN_ASTEPTARE");
    assert.ok(!existsSync(IN_DOCS), "migratia a ramas si in docs/");
    assert.match(citeste("migrations/000-schema-baseline.sql"), /optinmonster_config/);
  }
  /* Tipurile generate o au in ambele stari: codul o scrie prin vedere. */
  assert.match(citeste("src/types/database.types.ts"), /optinmonster_config: Json \| null/);
});

test("cine poate schimba configurarea: `integrari.administreaza`, deschisa de migratie si, dupa lansare, de harta rolurilor", () => {
  const sql = citeste(MIGRATIA);
  /* Migratia insasi deschide coloana membrilor cu cheia integrarilor (peticeste harta din baza). */
  assert.ok(sql.includes("E'    when ''optinmonster_config'' then array[''integrari.administreaza'']\\n'"));
  /* Daca harta nu mai are forma asteptata, migratia se opreste in loc sa treaca tacut. */
  assert.match(sql, /raise exception 'harta coloanelor din setari nu are forma asteptata; nu s-a schimbat nimic';/);

  const roluri = citeste("migrations/2027-02-17-roluri-in-baza.sql");
  const revazute = citeste("src/lib/acces/permisiuni-pe-functii.test.ts");
  const RAND_HARTA = /when 'optinmonster_config' then array\['integrari\.administreaza'\]/;
  if (MIGRATIA === IN_DOCS) {
    /*
     * In asteptare: `COLOANE_SETARI` si bucata generata a rolurilor descriu baza de ACUM (amprentele lor sunt
     * comparate cu productia), deci coloana intra in ele abia la lansare. Pana atunci, cele trei scrieri ale
     * paginii stau, cu motivul lor, in `SCRIERI_REVAZUTE`.
     */
    assert.equal(Object.hasOwn(COLOANE_SETARI, "optinmonster_config"), false, "coloana a intrat in harta inainte ca migratia sa fie aplicata");
    assert.doesNotMatch(roluri, RAND_HARTA);
    for (const actiune of ["salveazaOptinMonster", "schimbaAdresaOptinMonster", "deconecteazaOptinMonster"]) {
      assert.ok(revazute.includes(`optinmonster.actions.ts::${actiune}|store_settings.update`), actiune);
    }
  } else {
    /* Lansata: coloana e in harta din cod, in bucata generata si in schema de referinta, cu aceeasi permisiune. */
    assert.deepEqual([...(COLOANE_SETARI.optinmonster_config ?? [])], ["integrari.administreaza"]);
    assert.deepEqual(COLOANE_SETARI.optinmonster_config, COLOANE_SETARI.themarketer_config);
    assert.match(roluri, RAND_HARTA);
    assert.match(citeste("migrations/000-schema-baseline.sql"), RAND_HARTA);
    assert.ok(!revazute.includes("optinmonster.actions.ts::"), "randurile de asteptare au ramas in SCRIERI_REVAZUTE dupa lansare");
  }
  assert.ok((INTEGRARI_IN_JURNAL as readonly string[]).includes("OptinMonster"));
  assert.match(viu(ACTIUNI), /const \{ magazinulMeuSauNimic \} = poartaIntegrarii\("OptinMonster"\);/);
});

/* ── vitrina ────────────────────────────────────────────────────────────── */

test("⚠ scriptul OptinMonster: numai sub acordul pentru marketing, numai in magazinul real si in afara contului", () => {
  const l = viu(LAYOUT);
  const i = l.indexOf("<OptinMonsterLaCerere");
  assert.ok(i > 0);
  const inainte = l.slice(0, i);
  assert.match(inainte.slice(inainte.lastIndexOf("<ConsentGate")), /^<ConsentGate slug=\{slug\} category="marketing" bypass=\{!requireConsent\}>/);
  assert.ok(inainte.lastIndexOf("<DoarInAfaraContului") > inainte.lastIndexOf("</DoarInAfaraContului>"), "in afara zonei de cont");
  assert.ok(inainte.lastIndexOf("<DoarInMagazinReal>") > inainte.lastIndexOf("</DoarInMagazinReal>"), "nu in editor");
  assert.equal(l.split("<OptinMonsterLaCerere").length - 1, 1);
  /* Bannerul trebuie sa aiba categoria: altfel nimeni n-ar putea da acordul, iar scriptul n-ar porni niciodata. */
  assert.match(l, /detectConsentCategories\(mc, gaMeasurementId, tm !== null \|\| om !== null, chat !== null\)/);
  assert.ok(l.includes('om && "OptinMonster"'), "bannerul nu numeste OptinMonster sub Marketing");
  /* Acordul retras se urmareste si dupa montare: componenta primeste daca magazinul are banner. */
  assert.match(l, /<OptinMonsterLaCerere cont=\{om\.cont\} utilizator=\{om\.utilizator\} slug=\{slug\} prefixe=\{permalinkuri\} cereAcord=\{requireConsent\} \/>/);
});

test("⚠ scriptul OptinMonster: numai pe domeniul propriu al magazinului, hotarat de aceeasi regula peste tot", () => {
  const l = viu(LAYOUT);
  /* Layoutul: treapta fara citire, pe loc (din ea afla bannerul ca are de cerut acordul). */
  assert.match(l, /const om = optinMonsterPeGazda\(\{\s+setari: setariOM,\s+peDomeniuPropriu: esteDomeniulPropriu\(host, customDomain\),\s+suspendatPana: \(business\?\.suspended_until as string \| null\) \?\? null,\s+\}\);/);
  /* `om` nu se mai atribuie nicaieri: nicio cale ocolita spre un script pe gazda platformei. */
  assert.equal(l.split(/\bom = /).length - 1, 1);
  assert.ok(!/vitrinaOptinMonster/.test(l), "layoutul intreaba direct `vitrinaOptinMonster`, fara regula de gazda");
  /* Pagina de multumire si blocurile paginilor intreaba raspunsul intreg. */
  const confirmare = viu(CONFIRMARE);
  assert.match(confirmare, /const omVenituri = \(await optinMonsterPeCerere\(slug\)\)\?\.venituri === true;/);
  assert.ok(!/vitrinaOptinMonster|optinMonsterPeGazda/.test(confirmare), "pagina de multumire ocoleste `optinMonsterPeCerere`");
  assert.match(viu("src/components/pages/BlocuriPagina.tsx"), /optinMonsterPeCerere\(storeSlug\)/);
  /* Raspunsul intreg porneste de la aceeasi regula de gazda. */
  const v = viu("src/lib/optinmonster/vitrina.ts");
  assert.match(v, /const om = optinMonsterPeGazda\(\{\s+setari: setarileDin<SetariOMBrute>\(antet\),\s+peDomeniuPropriu: esteDomeniulPropriu\(\(await headers\(\)\)\.get\("host"\), \(antet\.custom_domain as string \| null\) \?\? null\),\s+suspendatPana: \(antet\.suspended_until as string \| null\) \?\? null,\s+\}\);/);
  /* Regula pura: fara domeniu propriu, nimic. */
  const c = viu("src/lib/optinmonster/config.ts");
  const functie = c.slice(c.indexOf("export function optinMonsterPeGazda("));
  assert.match(functie, /^[^]*?\}\): VitrinaOM \| null \{\s+if \(!intrare\.peDomeniuPropriu\) return null;/);
});

test("⚠ un magazin oprit de abonament nu primeste scriptul, iar citirea nu sta in fata paginii", () => {
  /*
   * Gasit la proba din browser (13.12.2026): cu regula numai pe `suspended_until`, scriptul se incarca peste
   * ecranul „Magazinul este momentan indisponibil” al unui magazin cu testarea gratuita trecuta.
   */
  const v = viu("src/lib/optinmonster/vitrina.ts");
  /* Aceeasi regula ca paginile vitrinei, nu una scrisa a doua oara; o singura citire pe randare. */
  assert.match(v, /export const magazinOpritDeAbonament = cache\(async \(businessId: string\): Promise<boolean> =>\s+abonamentulOpresteVitrina\(await abonamentulMagazinului\(createAdminClient\(\), businessId\)\)\);/);
  assert.match(viu("src/app/(public)/[slug]/page.tsx"), /isSuspended = abonamentulOpresteVitrina\(await abonamentulMagazinului\(createAdminClient\(\), business\.id\)\);/);
  /* Paginile: citirea abonamentului vine DUPA raspunsul gazdei, deci magazinele fara OptinMonster nu platesc nimic. */
  assert.match(v, /\}\);\s+if \(!om\) return null;\s+return \(await magazinOpritDeAbonament\(antet\.id as string\)\) \? null : om;\s+\}/);
  assert.ok(v.indexOf("optinMonsterPeGazda({") < v.indexOf("await magazinOpritDeAbonament("));
  /* Layoutul: scriptul sta sub poarta, iar poarta se deseneaza numai cand gazda a zis da. */
  const l = viu(LAYOUT);
  assert.match(l, /\{om && business && \(\s+<DoarLaMagazinPornit magazin=\{business\.id as string\}>\s+<ConsentGate slug=\{slug\} category="marketing" bypass=\{!requireConsent\}>\s+<OptinMonsterLaCerere [^>]+\/>\s+<\/ConsentGate>\s+<\/DoarLaMagazinPornit>\s+\)\}/);
  assert.equal(l.split("<DoarLaMagazinPornit").length - 1, 1);
  /*
   * ⚠ Corpul layoutului NU asteapta citirea abonamentului: ar sta in fata fiecarei pagini a magazinului cu
   * un drum la baza. O asteapta numai poarta, care se deseneaza in paralel cu pagina.
   */
  assert.ok(!/magazinOpritDeAbonament|optinMonsterPeCerere|abonamentulMagazinului/.test(l), "layoutul asteapta abonamentul in corpul lui");
  const poarta = viu("src/components/storefront/optinmonster/DoarLaMagazinPornit.tsx");
  assert.match(poarta, /export async function DoarLaMagazinPornit\(\{ magazin, children \}: \{ magazin: string; children: ReactNode \}\) \{\s+if \(await magazinOpritDeAbonament\(magazin\)\) return null;\s+return <>\{children\}<\/>;\s+\}/);
  assert.ok(!/"use client"/.test(poarta), "poarta trebuie sa ramana componenta de server");
});

test("⚠ codul care porneste OptinMonster nu ajunge la magazinele fara OptinMonster", () => {
  const l = viu(LAYOUT);
  /* Layoutul importa numai invelisul; pornirea sta in bucata ei, adusa la cerere. */
  assert.match(l, /import \{ OptinMonsterLaCerere \} from "@\/components\/storefront\/optinmonster\/OptinMonsterLaCerere";/);
  assert.ok(!/from "@\/components\/storefront\/optinmonster\/OptinMonster"/.test(l), "layoutul importa componenta intreaga");
  assert.ok(!/optinmonster\/runtime/.test(l));
  const invelis = citeste("src/components/storefront/optinmonster/OptinMonsterLaCerere.tsx");
  assert.ok(invelis.startsWith('"use client"'), "invelisul trebuie sa fie componenta de client: altfel `dynamic` nu desparte codul");
  assert.match(viu("src/components/storefront/optinmonster/OptinMonsterLaCerere.tsx"), /const OptinMonster = dynamic\(\(\) => import\("\.\/OptinMonster"\)\.then\(\(m\) => m\.OptinMonster\), \{ ssr: false \}\);/);
  assert.match(viu("src/components/storefront/optinmonster/OptinMonsterLaCerere.tsx"), /import type \{ OptinMonster as OptinMonsterIntreg \} from "\.\/OptinMonster";/);
  /* Blocul paginii ajunge in pachetul oricarei pagini cu blocuri: nu are voie sa traga dupa el pornirea. */
  for (const f of ["src/components/pages/blocks/LocOptinMonster.tsx", "src/components/pages/blocks/OptinMonsterBlock.tsx", "src/components/public/VanzareOptinMonster.tsx"]) {
    assert.ok(!/optinmonster\/runtime/.test(viu(f)), `${f} importa pornirea scriptului`);
  }
  /* Nici modulul de semnale: doar doua nume, fara importuri. */
  assert.ok(!/^import /m.test(viu("src/lib/optinmonster/semnale.ts")));
});

test("⚠ vitrina si editorul citesc NUMAI campurile publice ale configurarii", () => {
  for (const f of ["src/lib/storefront/antet-magazin.ts", "src/lib/pages/integrari-pagini.ts", "src/app/(dashboard)/dashboard/settings/page.tsx"]) {
    const s = viu(f);
    assert.ok(!/optinmonster_config\s*[,)"]/.test(s), `${f} cere configurarea intreaga`);
    assert.ok(!/webhook_secret/.test(s), `${f} atinge secretul webhookului`);
    assert.match(s, /om_activ:optinmonster_config->activ/, f);
    assert.match(s, /om_cont:optinmonster_config->>cont/, f);
    assert.match(s, /om_utilizator:optinmonster_config->>utilizator/, f);
  }
  /* Antetul aduce si comutatorul veniturilor, pentru pagina de multumire. */
  assert.match(viu("src/lib/storefront/antet-magazin.ts"), /om_venituri:optinmonster_config->venituri/);
  /* Nici componentele din pagina vizitatorului, nici layoutul nu pomenesc secretul. */
  for (const f of [LAYOUT, CONFIRMARE, "src/lib/optinmonster/runtime.ts", "src/lib/optinmonster/vitrina.ts", "src/components/storefront/optinmonster/OptinMonster.tsx"]) {
    assert.ok(!/webhook_secret|caleaWebhookului/.test(viu(f)), `${f} atinge secretul webhookului`);
  }
});

test("⚠ campaniile se repornesc numai cand calea chiar s-a schimbat", () => {
  /*
   * Gasit la proba din browser (13.12.2026): cu un „prima rulare o sar” tinut intr-un ref, a doua rulare a
   * efectului la montare (React le ruleaza de doua ori in dezvoltare) trecea drept schimbare de pagina, iar
   * campaniile erau repornite imediat dupa incarcare. Regula sta pe cale: aceeasi cale, nicio repornire.
   */
  const s = viu("src/components/storefront/optinmonster/OptinMonster.tsx");
  assert.match(s, /const caleaPornita = useRef<string \| null \| undefined>\(undefined\);/);
  assert.match(s, /if \(caleaPornita\.current === undefined \|\| caleaPornita\.current === cale\) \{\s+caleaPornita\.current = cale;\s+return;\s+\}\s+caleaPornita\.current = cale;\s+paginaSchimbata\(\);\s+\}, \[cale\]\);/);
  assert.equal(s.split("paginaSchimbata()").length - 1, 1);
  assert.ok(!/useRef\(true\)|useRef\(false\)/.test(s), "un ref „prima rulare” nu tine la efectele rulate de doua ori");
});

test("acordul retras opreste campaniile pe loc", () => {
  const s = viu("src/components/storefront/optinmonster/OptinMonster.tsx");
  assert.match(s, /const areAcord = \(\) => !cereAcord \|\| areAcordPentru\(readConsent\(slug\), \["marketing"\]\);/);
  assert.match(s, /if \(areAcord\(\)\) pornesteOptinMonster\(optiuni\);\s+else opresteOptinMonster\(\);/);
  assert.match(s, /if \(cereAcord\) window\.addEventListener\(CONSENT_EVENT, aliniaza\);/);
  /* La demontare (intrarea in zona de cont fara reincarcare) campaniile se opresc. */
  assert.match(s, /return \(\) => \{\s+if \(cereAcord\) window\.removeEventListener\(CONSENT_EVENT, aliniaza\);\s+opresteOptinMonster\(\);\s+\};/);
  /* Componenta nu deseneaza nimic: nicio diferenta intre server si browser. */
  assert.match(s, /\n  return null;\n\}/);
});

test("scriptul lor: adresa din codul de instalare, cu numerele in atributele lor", () => {
  const r = viu("src/lib/optinmonster/runtime.ts");
  assert.match(r, /s\.src = SCRIPT_OPTINMONSTER;/);
  /* ⚠ `data-user` = User ID, `data-account` = Account ID. Intoarse, scriptul lor n-ar gasi nicio campanie. */
  assert.match(r, /s\.dataset\.user = o\.utilizator;\s+s\.dataset\.account = o\.cont;/);
  assert.match(r, /if \(!idValid\(o\.cont\) \|\| !idValid\(o\.utilizator\)\) return;/);
  assert.match(viu("src/lib/optinmonster/config.ts"), /export const SCRIPT_OPTINMONSTER = "https:\/\/a\.omappapi\.com\/app\/js\/api\.min\.js";/);
});

/** Directivele politicii de continut a platformei, asa cum le scrie `next.config.ts`. */
function politica(): Map<string, string[]> {
  const sursa = viu("next.config.ts");
  const lista = sursa.slice(sursa.indexOf("const directive = ["), sursa.indexOf("const csp = directive.join("));
  const harta = new Map<string, string[]>();
  for (const m of lista.matchAll(/"([a-z-]+) ([^"]+)"/g)) harta.set(m[1], m[2].split(" "));
  return harta;
}

test("⚠ politica de continut a platformei lasa sa treaca tot ce cere OptinMonster", () => {
  /*
   * Documentatia lor („How to Set Up Your CSP for OptinMonster”, citita pe 13.12.2026) cere:
   *   script-src  https://a.omappapi.com (si https://a.optinmonster.com, reCAPTCHA) + 'unsafe-inline'
   *   style-src   https://a.omappapi.com + 'unsafe-inline' (si fonts.googleapis.com)
   *   img-src     https://a.omappapi.com + data:
   *   connect-src https://api.omappapi.com, https://a.omappapi.com, https://z.omappapi.com
   *   font-src    https://fonts.gstatic.com;   frame-src: YouTube, Vimeo, reCAPTCHA
   * Azi politica noastra primeste orice gazda `https:` la toate acestea. Cine o stramteaza la o lista de
   * gazde trebuie sa le treaca si pe cele de mai sus: altfel campaniile dispar ori nu-si mai numara
   * afisarile, fara nicio eroare in afara consolei browserului.
   */
  const p = politica();
  assert.ok(p.size >= 10, "nu am mai gasit politica in next.config.ts");
  for (const d of ["script-src", "style-src", "img-src", "connect-src", "font-src", "frame-src", "media-src"]) {
    assert.ok(p.get(d)?.includes("https:"), `${d} nu mai primeste orice gazda https: trece domeniile OptinMonster`);
  }
  assert.ok(p.get("script-src")?.includes("'unsafe-inline'"));
  assert.ok(p.get("style-src")?.includes("'unsafe-inline'"), "fara stiluri in linie, campaniile apar fara aspect");
  assert.ok(p.get("img-src")?.includes("data:"));
  /* O directiva mai ingusta pe elemente ar bate-o pe cea generala. */
  for (const d of ["script-src-elem", "style-src-elem"]) assert.equal(p.has(d), false, d);
});

test("⚠ formularele „Custom HTML” care trimit la alt site sunt blocate, iar panoul o spune", () => {
  /*
   * Citit in scriptul lor (13.12.2026): campurile OptinMonster se trimit cu `fetch`, deci trec. Un formular
   * „Custom HTML” (HTML-ul altui serviciu, lipit in campanie) se trimite insa de BROWSER la adresa lui, iar
   * `form-action` il opreste. OptinMonster socoteste campania completata si o inchide, deci vizitatorul
   * crede ca s-a abonat. Cat timp politica ramane asa, panoul si ghidul trebuie sa o spuna.
   */
  const actiuni = politica().get("form-action") ?? [];
  assert.ok(actiuni.includes("'self'"));
  assert.equal(actiuni.includes("https:"), false, "form-action s-a deschis: scoate avertismentul din panou, din ghid si din fisa");
  assert.match(citeste(PANOU), /„Custom HTML”/);
  assert.match(citeste("src/lib/website/ajutor-categorii/marketing-si-clienti.ts"), /Custom HTML/);
});

/* ── blocul paginii ─────────────────────────────────────────────────────── */

test("blocul „Campanie OptinMonster”: in lista de integrari, cu identificatorul curatat la salvare", () => {
  assert.ok(BLOCURI_INTEGRARI.includes("optinmonster"));
  assert.equal(BLOCK_META.optinmonster.category, "integrations");
  assert.equal(BLOCK_META.optinmonster.label, "Campanie OptinMonster");
  const nou = createBlock("optinmonster") as { type: string; campanie?: string };
  assert.equal(nou.type, "optinmonster");
  assert.equal(nou.campanie, "");
  /* Identificatorul ajunge intr-un id din pagina si intr-un sir de HTML: numai forma lui trece de salvare. */
  assert.match(viu("src/lib/pages/prepare-blocks.ts"), /if \(r\.type === "optinmonster"\) r\.campanie = campanieValida\(r\.campanie\) \? r\.campanie\.toLowerCase\(\) : "";/);
  const bloc = viu("src/components/pages/blocks/OptinMonsterBlock.tsx");
  assert.match(bloc, /const campanie = campanieValida\(block\.campanie\) \? block\.campanie\.toLowerCase\(\) : "";/);
  assert.match(bloc, /if \(!activ \|\| !campanie\) return null;/);
  /* In editor nu se scrie locul campaniei: scriptul lor nu ruleaza in previzualizare. */
  assert.ok(bloc.indexOf("if (preview) {") < bloc.indexOf("<LocOptinMonster"));
  assert.match(viu("src/components/pages/blocks/LocOptinMonster.tsx"), /dangerouslySetInnerHTML=\{\{ __html: `<div id="om-\$\{campanie\}-holder"><\/div>` \}\}/);
});

test("blocul lasa locul campaniei numai unde scriptul lor are voie", () => {
  const b = viu("src/components/pages/BlocuriPagina.tsx");
  assert.match(b, /tipuri\.has\("optinmonster"\) \? optinMonsterPeCerere\(storeSlug\) : Promise\.resolve\(null\),/);
  assert.match(b, /optinmonster: om !== null,/);
  assert.match(viu("src/components/pages/BlockRenderer.tsx"), /case "optinmonster": return <OptinMonsterBlockView block=\{block\} activ=\{ctx\.optinmonster === true\} preview=\{ctx\.preview\} \/>;/);
  /* Se poate adauga cu contul legat; paleta spune ce lipseste. */
  assert.match(viu("src/components/editor-magazin/PanouriPagina.tsx"), /optinmonster: date\?\.integrari\.optinmonster\.legat === true,/);
  assert.match(viu("src/components/pages/PaletaBlocuri.tsx"), /optinmonster: "Conectează OptinMonster",/);
});

test("blocul gol nu ocupa loc: regula din foaia comuna foloseste marcajul invelisului", () => {
  assert.equal(ATRIBUT_INLINE, "data-edinio-om-inline");
  const css = citeste("src/app/stil-comun.css");
  assert.ok(css.includes(`.pg-om-bloc:not(:has([${ATRIBUT_INLINE}] > div > *)) { height: 0; overflow: hidden; }`));
  assert.match(viu("src/components/pages/blocks/OptinMonsterBlock.tsx"), /<div className="pg-om-bloc">/);
  assert.match(viu("src/components/pages/blocks/LocOptinMonster.tsx"), /\{\.\.\.\{ \[ATRIBUT_INLINE\]: campanie \}\}/);
});

/* ── pagina de multumire ────────────────────────────────────────────────── */

test("⚠ vanzarea pleaca la OptinMonster numai confirmata, din magazin, cu acord si fara date personale", () => {
  const s = viu(CONFIRMARE);
  assert.match(s, /\{orderId && orderNumber && vanzareConfirmata && omVenituri && !clientDeMarketplace\(sursaComenzii\) && \(\s+<VanzareOptinMonster slug=\{slug\} orderId=\{orderId\} numar=\{orderNumber\} total=\{displayTotal\} cereAcord=\{cereAcordMarketing\} \/>\s+\)\}/);
  assert.match(s, /const omVenituri = \(await optinMonsterPeCerere\(slug\)\)\?\.venituri === true;/);
  const v = viu("src/components/public/VanzareOptinMonster.tsx");
  /* Exact forma documentata, si nimic altceva in ea. */
  assert.match(v, /w\._omq\.push\(\["sale", \{ value: total\.toFixed\(2\), currency: "RON", transaction_id: numar, test: false \}\]\);/);
  assert.ok(!/email|telefon|phone|customer|adresa|nume\b/i.test(v), "componenta atinge date personale");
  assert.match(v, /if \(cereAcord && !areAcordPentru\(readConsent\(slug\), \["marketing"\]\)\) return;/);
  /* O singura data pe comanda: o reincarcare a paginii nu trimite a doua vanzare. */
  assert.match(v, /if \(localStorage\.getItem\(cheie\)\) return;/);
  assert.ok(v.indexOf("areAcordPentru(readConsent(slug)") < v.indexOf("localStorage.setItem(cheie"), "comanda se socoteste trimisa inainte de acord");
});

/* ── panoul ─────────────────────────────────────────────────────────────── */

test("fiecare actiune a paginii incepe cu verificarea proprietarului", () => {
  const s = viu(ACTIUNI);
  assert.ok(citeste(ACTIUNI).startsWith('"use server";'));
  const exporturi = [...s.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(exporturi.sort(), ["adresaWebhookOptinMonster", "deconecteazaOptinMonster", "salveazaOptinMonster", "schimbaAdresaOptinMonster"]);
  for (const nume of exporturi) {
    const corp = s.slice(s.indexOf(`export async function ${nume}(`));
    const prima = corp.slice(corp.indexOf("{") + 1, corp.indexOf("\n  if (\"error\" in owned)"));
    /* Cele care scriu trec ca fapta si raman in jurnal; adresa webhookului e o citire, cu aceeasi permisiune. */
    const poarta = nume === "adresaWebhookOptinMonster"
      ? /^\s+const owned = await requireOwned\(citire\("integrari\.administreaza"\), businessId\);$/
      : /^\s+const owned = await requireOwned\("integrari\.administreaza", businessId\);$/;
    assert.match(prima, poarta, nume);
  }
  /* "use server" expune orice export: nimic altceva in afara de actiuni si de tipuri. */
  assert.deepEqual([...s.matchAll(/^export (?!async function|type)/gm)].length, 0);
});

test("⚠ salvarea: nu porneste fara domeniu propriu si nu scrie peste o configurare necitita", () => {
  const s = viu(ACTIUNI);
  const salvare = s.slice(s.indexOf("export async function salveazaOptinMonster("), s.indexOf("export async function schimbaAdresaOptinMonster("));
  assert.match(salvare, /if \(activ\) \{\s+const domeniu = await areDomeniuPropriu\(businessId\);\s+if \(domeniu === null\) return \{ error: "[^"]+" \};\s+if \(!domeniu\) \{\s+return \{ error: "OptinMonster se poate porni numai pe domeniul propriu al magazinului\./);
  assert.ok(salvare.indexOf("areDomeniuPropriu(businessId)") < salvare.indexOf("scrie(owned.supabase"), "domeniul se verifica dupa scriere");
  /* Citirea cazuta sau nedecriptata opreste scrierea: altfel secretul s-ar pierde ori s-ar cifra a doua oara. */
  assert.ok(salvare.indexOf("citesteSigur(businessId)") < salvare.indexOf("scrie(owned.supabase"));
  assert.match(s, /if \(config\?\.webhook_secret\?\.startsWith\("enc\."\)\) throw new Error\(/);
  /* Secretul il face numai serverul, si ramane acelasi cat timp are forma buna. */
  assert.match(salvare, /const secret = secretWebhookValid\(salvata\.webhook_secret\) \? salvata\.webhook_secret : abonati\.activ \? secretNou\(\) : "";/);
  assert.ok(!/intrare\.webhook_secret/.test(s), "secretul vine din browser");
  /* Citirea decriptata: cu cheia de serviciu, numai pe server. */
  const server = citeste("src/lib/optinmonster/server.ts");
  assert.ok(server.startsWith('import "server-only";'));
  assert.match(viu("src/lib/optinmonster/server.ts"), /return randomBytes\(24\)\.toString\("base64url"\);/);
});

test("pagina din panou: aceeasi cerinta la citire, adresa webhookului numai prin poarta ei", () => {
  const p = viu("src/app/(dashboard)/dashboard/features/optinmonster/page.tsx");
  assert.match(p, /getCachedBusinessWithSettings\(user\.id, "integrari\.vede"\)/);
  /* Pagina afla doar DACA exista o adresa; adresa insasi o cere prin poarta celui care administreaza. */
  assert.match(p, /const primireConfigurata = secretWebhookValid\(c\.webhook_secret\);/);
  assert.match(p, /adresaWebhookOptinMonster\(business\.id\)\.catch\(\(\) => null\),/);
  assert.match(p, /const adresaWebhook = adresa && "adresa" in adresa \? adresa\.adresa : null;/);
  assert.ok(!/caleaWebhookului|adresaPublica/.test(p), "pagina compune singura adresa webhookului, pentru oricine o poate deschide");
  assert.equal(caleaWebhookului("abc", "xyz"), "/api/optinmonster/webhook/abc/xyz");
  /* Numarul de abonati se citeste pe semnul pus de webhook, nu pe alt camp. */
  assert.equal(viu("src/lib/optinmonster/panou.ts").split('.eq("data->>optinmonster", "true")').length - 1, 2);
  assert.match(viu("src/lib/optinmonster/primire.ts"), /optinmonster: true,/);
});

/*
 * ⚠ Gasit la proba din 14.12.2026, pe drumul unui membru care doar VEDE integrarile (managerul): pagina compunea
 * adresa webhookului pentru oricine o putea deschide. Adresa tine loc de parola (OptinMonster nu semneaza nimic),
 * deci e o capabilitate: o primeste numai cine administreaza integrarile, ca la SMSO (`getSmsoWebhookUrl`).
 */
test("⚠ adresa webhookului pleaca numai catre cine administreaza integrarile", () => {
  const s = viu(ACTIUNI);
  const actiune = s.slice(s.indexOf("export async function adresaWebhookOptinMonster("), s.indexOf("export async function deconecteazaOptinMonster("));
  /* Poarta e prima; abia dupa ea se citeste secretul si se compune adresa. */
  const poarta = actiune.indexOf('requireOwned(citire("integrari.administreaza"), businessId)');
  const citirea = actiune.indexOf("citesteSigur(businessId)");
  const compunerea = actiune.indexOf("caleaWebhookului(businessId, secret)");
  assert.ok(poarta > 0 && poarta < citirea && citirea < compunerea, "adresa se compune inainte de poarta");
  assert.match(actiune, /return \{ adresa: secretWebhookValid\(secret\) \? `\$\{adresaPublica\(\)\}\$\{caleaWebhookului\(businessId, secret\)\}` : null \};/);
  /* Niciun alt loc nu compune adresa: celelalte actiuni raspund doar `{ ok: true }`. */
  assert.equal(s.split("caleaWebhookului(").length - 1, 1);
  assert.ok(!/caleaWebhookului\(/.test(viu("src/app/(dashboard)/dashboard/features/optinmonster/page.tsx")));
  for (const f of [PANOU, "src/lib/optinmonster/panou.ts"]) {
    assert.ok(!/caleaWebhookului\(|webhook_secret/.test(viu(f)), `${f} atinge secretul webhookului`);
  }
  /* E o citire stiuta: nu lasa urma in jurnal la deschiderea paginii, iar lista citirilor o are. */
  assert.ok(citeste("src/lib/acces/citirile-nu-lasa-urma.test.ts").includes('"src/lib/actions/optinmonster.actions.ts::adresaWebhookOptinMonster",'));

  /* Panoul: starea primirii vine din semnul ei, nu din adresa; adresa se arata numai cand a venit. */
  const panou = viu(PANOU);
  assert.match(panou, /const primireSalvata = conectat && initial\.abonati\.activ && primireConfigurata;/);
  assert.match(panou, /\{primireSalvata && f\.abonati\.activ && adresaWebhook && \(/);
  assert.match(panou, /\{primireSalvata && f\.abonati\.activ && !adresaWebhook && \(/);
  assert.ok(!panou.includes("adresaWebhook!"), "panoul presupune ca adresa exista");
  assert.match(panou, /const administreaza = useAreVoie\("integrari\.administreaza"\);/);
  assert.ok(citeste(PANOU).includes("o vede numai proprietarul magazinului și cine administrează integrările."));
});

/*
 * ⚠ Gasit la proba cu sesiune din 14.12.2026, in browser: dupa „Genereaza o adresa noua”, adresa abia aratata
 * de panou raspundea 404 pe instanta calda. Starea se tine minte pe magazin, cu amprenta secretului vechi.
 */
test("⚠ ruta cere starea cu cheia cererii: un refuz din memorie se verifica intai cu baza", () => {
  const r = viu(RUTA);
  assert.match(r, /stare = await stareaPentruCheie\(clientPentruIntrari\(\), idMagazin, cheie\);/);
  assert.match(r, /if \(!stare\) return negasit\(\);/);
  assert.ok(!/stareaWebhookului|secretulSePotriveste/.test(r), "ruta compara din nou cheia cu starea tinuta minte");
  const p = viu("src/lib/optinmonster/primire.ts");
  assert.match(p, /const tinutaMinte = stari\.are\(businessId\);/);
  /* Se reciteste numai o stare tinuta minte si nevida: id-urile la intamplare nu ajung la plafon. */
  assert.match(p, /const refuzDinMemorie = tinutaMinte && stare !== null && \(!secretulSePotriveste\(stare, cheie\) \|\| !stare\.primeste\);/);
  assert.ok(p.indexOf("refuzDinMemorie\n    && rateLimit(") > 0, "plafonul se consuma si fara un refuz din memorie");
  /* Plafonul magazinului se consuma inaintea celui de pe instanta: un magazin batut nu le mananca pe ale celorlalte. */
  const peMagazin = p.indexOf("rateLimit(`optinmonster:recitire:${businessId}`, RECITIRI_PE_MAGAZIN, 60_000)");
  const peInstanta = p.indexOf('rateLimit("optinmonster:recitire", RECITIRI_PE_INSTANTA, 60_000)');
  assert.ok(peMagazin > 0 && peMagazin < peInstanta);
  assert.match(p, /return stare && secretulSePotriveste\(stare, cheie\) \? stare : null;/);
});

test("⚠ ce promite panoul, pagina chiar publica: variabilele pentru reguli si pentru texte", () => {
  const panou = citeste(PANOU);
  const reguli = panou.slice(panou.indexOf("const REGULI = ["), panou.indexOf("const TEXTE = ["));
  const texte = panou.slice(panou.indexOf("const TEXTE = ["));
  assert.deepEqual([...reguli.matchAll(/nume: "edinio\.([a-z_]+)"/g)].map((m) => m[1]), [...NUME_REGULI]);
  assert.deepEqual([...texte.slice(0, texte.indexOf("];")).matchAll(/nume: "\{\{([a-z_]+)\}\}"/g)].map((m) => m[1]), [...NUME_TEXTE]);
  /* Pagina le publica din aceleasi liste. */
  const r = viu("src/lib/optinmonster/runtime.ts");
  assert.match(r, /for \(const nume of NUME_REGULI\) \{/);
  assert.match(r, /const valori = valoriPentruTexte\(stareaPaginii\(\)\);/);
  assert.match(r, /w\.edinio = tinta;/);
});

/*
 * ⚠ Gasit la proba cu sesiune din 14.12.2026: cu „Campaniile in magazin” oprite, panoul arata adresa
 * webhookului si bifa „Abonatii ajung in Mesaje”, iar serverul raspundea `pastrat: false`. Primirea are
 * comutatorul ei; serverul, panoul si lista trebuie sa spuna acelasi lucru.
 */
test("⚠ primirea abonatilor nu tine de comutatorul campaniilor: serverul si panoul spun acelasi lucru", () => {
  const primire = viu("src/lib/optinmonster/primire.ts");
  assert.match(primire, /primeste: optinMonsterPrimeste\(config\),/);
  assert.ok(!primire.includes("optinMonsterGata"), "primirea a fost legata din nou de comutatorul campaniilor");
  assert.match(viu("src/lib/optinmonster/config.ts"),
    /export function optinMonsterPrimeste\(c: unknown\): boolean \{\s+return optinMonsterLegat\(c\) && abonatiDin\(\(c as Partial<OptinMonsterConfig>\)\.abonati\)\.activ;\s+\}/);
  const panou = viu(PANOU);
  /* Bifa din lista tine de aceeasi conditie ca serverul: legat, primirea pornita, adresa facuta. */
  assert.match(panou, /const primireSalvata = conectat && initial\.abonati\.activ && primireConfigurata;/);
  assert.match(panou, /\{ text: "Abonații ajung în Mesaje", facut: primireSalvata \},/);
  /* Antetul nu mai spune un „oprit” singur cat timp abonatii intra. */
  assert.ok(!panou.includes('"Conectat, oprit"'));
  assert.match(panou, /\? \{ ton: "neutru", text: "Conectat, campanii oprite" \}/);
  assert.match(panou, /\.\.\.\(primireSalvata \? \[\{ ton: "bun" as const, text: "Primește abonați" \}\] : \[\]\),/);
});

test("pagina e legata de lista integrarilor, de ghid, de catalog si de sigla ei", () => {
  const lista = viu("src/app/(dashboard)/dashboard/features/page.tsx");
  assert.match(lista, /\{ name: "OptinMonster",\s+logo: "\/integrations\/optinmonster\.png", id: "optinmonster" \}/);
  assert.ok(lista.includes('integration.id === "optinmonster" ? "/dashboard/features/optinmonster"'));
  assert.ok(lista.includes('integration.id === "optinmonster" ? optinMonsterActive'));
  /*
   * „Activ” cand face ceva pentru magazin: primeste abonati (nu cere domeniu) sau are campaniile pornite pe
   * domeniul propriu. Numai „pornit”, fara domeniu, ar promite ceva ce nu se vede nicaieri.
   */
  assert.match(lista, /let optinMonsterActive = !!business && optinMonsterPrimeste\(preloadedSettings\?\.optinmonster_config\);/);
  assert.match(lista, /if \(business && !optinMonsterActive && optinMonsterGata\(preloadedSettings\?\.optinmonster_config\)\) \{/);
  assert.match(lista, /optinMonsterActive = !!\(\(cuDomeniu as \{ custom_domain\?: string \| null \} \| null\)\?\.custom_domain \?\? ""\)\.trim\(\);/);
  assert.ok(existsSync("public/integrations/optinmonster.png"));
  assert.match(viu("src/components/dashboard/IntegrationHeader.tsx"), /optinmonster: \{ src: "\/integrations\/optinmonster\.png", alt: "OptinMonster" \},/);
  assert.deepEqual(GHIDURI_INTEGRARI.optinmonster, ["marketing-si-clienti", "cum-conectezi-optinmonster"]);
  const ghiduri = citeste("src/lib/website/ajutor-categorii/marketing-si-clienti.ts");
  for (const slug of ["cum-conectezi-optinmonster", "cum-primesti-abonatii-din-optinmonster", "cum-arati-o-campanie-optinmonster-dupa-cos-sau-pagina"]) {
    assert.ok(ghiduri.includes(`"${slug}"`), slug);
  }
  assert.match(viu(PANOU), /<PaginaIntegrare\s+id="optinmonster"/);
  /* In previzualizarea bannerului din Setari, OptinMonster conteaza numai cu domeniu propriu, ca in vitrina. */
  assert.match(viu("src/app/(dashboard)/dashboard/settings/page.tsx"), /const omInVitrina = !!bizRow\?\.custom_domain && vitrinaOptinMonster\(storeSettings as SetariOMBrute \| null\) !== null;/);
});

/* ── webhookul ──────────────────────────────────────────────────────────── */

test("webhookul: fara cookie, cu durata marginita, cu locuri pe instanta si cu limita dupa secret", () => {
  const poarta = viu("src/lib/auth/poarta-mfa.ts");
  assert.ok(poarta.includes('"/api/optinmonster/webhook/",'));
  const r = viu(RUTA);
  assert.match(r, /export const maxDuration = 15;/);
  assert.match(r, /return cuLoc\("optinmonster-webhook", 20, async \(\) => \{/);
  /* Forma adresei se judeca inainte de orice drum la baza. */
  assert.ok(r.indexOf("if (!UUID.test(magazin) || !secretWebhookValid(cheie)) return negasit();") < r.indexOf("stareaPentruCheie("));
  /* ⚠ Limita se numara numai dupa ce secretul s-a potrivit: id-ul magazinului nu e un secret. */
  const refuz = r.indexOf("if (!stare) return negasit();");
  assert.ok(refuz > 0 && refuz < r.indexOf("return lucru(idMagazin, stare);"));
  const post = r.slice(r.indexOf("export async function POST("));
  assert.ok(post.indexOf("rateLimit(`optinmonster-webhook:${magazin}`, PE_MINUT, 60_000)") < post.indexOf("citesteCorpul(req)"));
  /* Nicio citire filtrata pe un camp al coloanei care se decripteaza (ar decripta toate randurile). */
  for (const f of [RUTA, "src/lib/optinmonster/primire.ts", "src/lib/optinmonster/panou.ts", "src/lib/optinmonster/server.ts"]) {
    assert.ok(!/\.eq\("optinmonster_config->/.test(viu(f)), f);
  }
  /* Citirile rutei nu se reiau singure: o baza lenta nu tine vizitatorul sa astepte de patru ori. */
  assert.ok(!/createAdminClient\(/.test(r));
  assert.equal(r.split("clientPentruIntrari()").length - 1, 2);
});

test("⚠ secretul se compara in timp constant, pe amprenta, si nu se tine minte in clar", () => {
  const p = viu("src/lib/optinmonster/primire.ts");
  assert.match(p, /timingSafeEqual\(/);
  assert.match(p, /createHash\("sha256"\)/);
  /* Starea tinuta minte nu are secretul: numai amprenta lui. */
  const tip = p.slice(p.indexOf("export type StareWebhook = {"), p.indexOf("};", p.indexOf("export type StareWebhook = {")));
  assert.ok(!/secret/.test(tip), "starea tinuta minte poarta secretul");
  /* Abonatul se scrie inainte de raspuns, iar reluarea se noteaza numai dupa o scriere reusita. */
  const asezare = p.slice(p.indexOf("export async function asazaAbonatul("));
  assert.ok(asezare.indexOf('.from("page_form_submissions")') < asezare.lastIndexOf("noteazaPastrata("));
});

test("abonatii OptinMonster in Mesaje: cu sursa lor, fara sa incurce formularul de contact", () => {
  assert.match(viu("src/app/(dashboard)/dashboard/pages/messages/page.tsx"), /const sursa = d\?\.optinmonster \? `OptinMonster\$\{pagina \? ` · \$\{pagina\}` : ""\}`/);
  /* Limita de rafala a formularului de contact nu numara abonatii veniti prin webhook. */
  const pagini = viu("src/lib/actions/page.actions.ts");
  const rafala = pagini.slice(pagini.indexOf("const since = new Date(Date.now() - 60_000).toISOString();"));
  assert.match(rafala.slice(0, 400), /\.is\("data->>optinmonster", null\)/);
  /* Corectarea unui mesaj din panou pastreaza semnele sursei. */
  assert.match(viu("src/lib/actions/form.actions.ts"), /\.update\(\{ data: \{ \.\.\.vechi, fields: clean \} as never \}\)/);
});

test("textele vazute de vizitator sunt fara diacritice, iar cele din panou cu diacritice", () => {
  const r = citeste(RUTA);
  for (const m of r.matchAll(/(?:const [A-Z_]+ = |refuzVazut\(\d+, )"([^"]+)"/g)) {
    assert.equal(/[^\x20-\x7e]/.test(m[1]), false, m[1]);
  }
  /* Panoul: cel putin textele cu „ă/â/î/ș/ț” asteptate exista, si niciun cuvant-cheie scris fara ele. */
  const panou = citeste(PANOU);
  assert.ok(/Campaniile în magazin/.test(panou));
  for (const gresit of [/\bAbonatii\b/, /\bSalveaza\b/, /\bConecteaza\b/, /\bmagazinului tau\b/, /\bcampaniile tale apar in\b/]) {
    assert.equal(gresit.test(panou.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "")), false, String(gresit));
  }
});
