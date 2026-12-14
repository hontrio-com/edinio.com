import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ABONATI_IMPLICITI, OPTINMONSTER_GOL, caleaWebhookului, campaniaDin, campanieValida, citesteCodul, citesteOptinMonster,
  curata, idValid, numeleGlobal, optinMonsterGata, optinMonsterLegat, optinMonsterPeGazda, optinMonsterPrimeste,
  paragrafPolitica, secretWebhookValid, vitrinaOptinMonster,
} from "./config";

/*
 * Configurarea OptinMonster: ce se primeste de la om, ce ajunge in vitrina si pe ce gazda.
 *
 * ⚠ Codurile de instalare de mai jos sunt cele din documentatia lor (optinmonster.com/docs), cu numere
 * inventate. Ordinea argumentelor e (document, UTILIZATOR, CONT): inversata, scriptul ar cere campaniile
 * altui cont, fara nicio eroare la noi.
 */

const GLOBAL =
  "<!-- This site is converting visitors into subscribers and customers with OptinMonster - https://optinmonster.com -->" +
  "<script>(function(d,u,ac){var s=d.createElement('script');s.type='text/javascript';s.src='https://a.omappapi.com/app/js/api.min.js';" +
  "s.async=true;s.dataset.user=u;s.dataset.account=ac;d.getElementsByTagName('head')[0].appendChild(s);})(document,123456,654321);</script>";

const O_CAMPANIE =
  "<script>(function(d,u,ac){var s=d.createElement('script');s.type='text/javascript';s.src='https://a.omappapi.com/app/js/api.min.js';" +
  "s.async=true;s.dataset.user=u;s.dataset.campaign=ac;d.getElementsByTagName('head')[0].appendChild(s);})(document,123456,'abcd1234efgh5678ijkl');</script>";

test("identificatorii contului sunt numere intregi pozitive, ca text", () => {
  for (const bun of ["1", "42", "123456", "999999999999"]) assert.equal(idValid(bun), true, bun);
  for (const rau of ["", "0", "012", "12a", " 12", "12 ", "-5", "1.5", "1234567890123", "1e3"]) assert.equal(idValid(rau), false, JSON.stringify(rau));
  /* Un numar adevarat nu trece: in baza si in atributul scriptului sta text. */
  assert.equal(idValid(123456), false);
  assert.equal(idValid(null), false);
});

test("identificatorul unei campanii are exact 20 de litere si cifre", () => {
  assert.equal(campanieValida("abcd1234efgh5678ijkl"), true);
  assert.equal(campanieValida("ABCD1234EFGH5678IJKL"), true);
  assert.equal(campanieValida("abcd1234efgh5678ijk"), false);
  assert.equal(campanieValida("abcd1234efgh5678ijklm"), false);
  assert.equal(campanieValida("abcd1234efgh5678ij-l"), false);
  assert.equal(campanieValida(""), false);
  assert.equal(campanieValida(undefined), false);
});

test("secretul webhookului: numai semnele base64url, destul de lung", () => {
  assert.equal(secretWebhookValid("Ab3_-".repeat(7)), true);
  assert.equal(secretWebhookValid("a".repeat(24)), true);
  assert.equal(secretWebhookValid("a".repeat(23)), false);
  assert.equal(secretWebhookValid("a".repeat(65)), false);
  /* O valoare cifrata, cum o vede clientul omului, nu e un secret de pus in adresa. */
  assert.equal(secretWebhookValid("enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAA"), false);
  assert.equal(secretWebhookValid("a".repeat(30) + "/"), false);
  assert.equal(secretWebhookValid(undefined), false);
});

test("valorile scrise de om se curata o singura data", () => {
  assert.equal(curata("  123456\n"), "123456");
  assert.equal(curata(123456), "123456");
  assert.equal(curata(12.5), "");
  assert.equal(curata(null), "");
  assert.equal(curata({}), "");
});

test("numele obiectului global are contul inaintea utilizatorului", () => {
  assert.equal(numeleGlobal("654321", "123456"), "om654321_123456");
});

/* ── codul lipit ─────────────────────────────────────────────────────────── */

test("din codul de instalare se citesc numerele: intai utilizatorul, apoi contul", () => {
  assert.deepEqual(citesteCodul(GLOBAL), { fel: "cont", cont: "654321", utilizator: "123456" });
  assert.deepEqual(citesteCodul("(document,1234,5678)"), { fel: "cont", cont: "5678", utilizator: "1234" });
  /* Forma cu spatii si cea cu functia numita, amandoua din documentatia lor. */
  assert.deepEqual(citesteCodul("})(document, 1234, 5678);"), { fel: "cont", cont: "5678", utilizator: "1234" });
  assert.deepEqual(citesteCodul("loadOM(document,71509,80383);"), { fel: "cont", cont: "80383", utilizator: "71509" });
});

test("se citesc si atributele unui script scris de mana", () => {
  assert.deepEqual(
    citesteCodul('<script src="https://a.omappapi.com/app/js/api.min.js" data-account="5678" data-user="1234" async></script>'),
    { fel: "cont", cont: "5678", utilizator: "1234" },
  );
});

test("codul unei singure campanii se recunoaste ca atare, nu ca un cont", () => {
  assert.deepEqual(citesteCodul(O_CAMPANIE), { fel: "campanie", campanie: "abcd1234efgh5678ijkl" });
  /* Lipit dintr-un editor care a scris ghilimelele ca entitati. */
  assert.deepEqual(citesteCodul("})(document,123456,&#39;ABCD1234EFGH5678IJKL&#39;);"), { fel: "campanie", campanie: "abcd1234efgh5678ijkl" });
});

test("ce nu e un cod de instalare nu produce numere", () => {
  assert.equal(citesteCodul(""), null);
  assert.equal(citesteCodul("contul meu e 123456"), null);
  assert.equal(citesteCodul(123456), null);
  assert.equal(citesteCodul(null), null);
  /* Exemplul din documentatie, cu zerouri in locul numerelor: nu e un cont. */
  assert.equal(citesteCodul("})(document,00000,00000);"), null);
  /* Un numar prea lung nu se taie in doua numere bune. */
  assert.equal(citesteCodul("(document,1234567890123,5678)"), null);
});

test("din codul lipit nu se pastreaza nimic in afara numerelor", () => {
  const cuCapcana = `${GLOBAL}<script>alert(document.cookie)</script><img src=x onerror=alert(1)>`;
  const citit = citesteCodul(cuCapcana);
  assert.deepEqual(citit, { fel: "cont", cont: "654321", utilizator: "123456" });
  assert.deepEqual(Object.keys(citit ?? {}).sort(), ["cont", "fel", "utilizator"]);
});

test("campania blocului: identificatorul, locul din pagina, codul ei sau o legatura MonsterLink", () => {
  assert.equal(campaniaDin("abcd1234efgh5678ijkl"), "abcd1234efgh5678ijkl");
  assert.equal(campaniaDin("  ABCD1234EFGH5678IJKL  "), "abcd1234efgh5678ijkl");
  assert.equal(campaniaDin('<div id="om-abcd1234efgh5678ijkl-holder"></div>'), "abcd1234efgh5678ijkl");
  assert.equal(campaniaDin(O_CAMPANIE), "abcd1234efgh5678ijkl");
  assert.equal(campaniaDin("https://app.monstercampaigns.com/c/abcd1234efgh5678ijkl/"), "abcd1234efgh5678ijkl");
  assert.equal(campaniaDin("ceva scris la intamplare"), "");
  assert.equal(campaniaDin(GLOBAL), "");
  assert.equal(campaniaDin(undefined), "");
});

/* ── citirea din baza ────────────────────────────────────────────────────── */

test("o configurare lipsa sau stricata e una goala, cu implicitele", () => {
  for (const brut of [null, undefined, "text", 7]) {
    assert.deepEqual(citesteOptinMonster(brut), { ...OPTINMONSTER_GOL, abonati: { ...ABONATI_IMPLICITI } });
  }
  /* Implicitele: oprit, veniturile pornite, abonatii opriti, newsletterul oprit, acordul cerut. */
  assert.deepEqual(citesteOptinMonster({}), {
    activ: false, cont: "", utilizator: "", venituri: true,
    abonati: { activ: false, newsletter: false, cere_acord: true },
  });
});

test("campurile necunoscute se arunca, iar valorile de alt tip iau implicitul", () => {
  const c = citesteOptinMonster({
    activ: "da", cont: 654321, utilizator: " 123456 ", venituri: "nu",
    abonati: { activ: true, newsletter: 1, cere_acord: false, altceva: true },
    webhook_secret: "s".repeat(32), strain: "x",
  });
  assert.deepEqual(c, {
    activ: false, cont: "654321", utilizator: "123456", venituri: true,
    abonati: { activ: true, newsletter: false, cere_acord: false },
    webhook_secret: "s".repeat(32),
  });
});

test("implicitele nu se impart intre citiri", () => {
  const a = citesteOptinMonster(null);
  a.abonati.activ = true;
  assert.equal(citesteOptinMonster(null).abonati.activ, false);
  assert.equal(ABONATI_IMPLICITI.activ, false);
});

test("legat inseamna ambele numere; gata inseamna si pornit", () => {
  assert.equal(optinMonsterLegat({ cont: "654321", utilizator: "123456" }), true);
  assert.equal(optinMonsterLegat({ cont: "654321", utilizator: "" }), false);
  assert.equal(optinMonsterLegat({ cont: "abc", utilizator: "123456" }), false);
  assert.equal(optinMonsterLegat(null), false);
  assert.equal(optinMonsterGata({ cont: "654321", utilizator: "123456", activ: true }), true);
  assert.equal(optinMonsterGata({ cont: "654321", utilizator: "123456", activ: false }), false);
  assert.equal(optinMonsterGata({ cont: "654321", utilizator: "123456", activ: "true" }), false);
  assert.equal(optinMonsterGata({ activ: true }), false);
});

/*
 * ⚠ Primirea abonatilor are comutatorul ei si NU tine de „Campaniile in magazin”. Un magazin cu campaniile
 * oprite, sau fara domeniu propriu (unde nu se pot porni), primeste in continuare la adresa din panou.
 */
test("primirea abonatilor cere contul legat si comutatorul ei, nu si campaniile pornite", () => {
  const legat = { cont: "654321", utilizator: "123456" };
  const pornita = { activ: true, newsletter: false, cere_acord: true };
  assert.equal(optinMonsterPrimeste({ ...legat, activ: true, abonati: pornita }), true);
  assert.equal(optinMonsterPrimeste({ ...legat, activ: false, abonati: pornita }), true);
  assert.equal(optinMonsterPrimeste({ ...legat, abonati: pornita }), true);
  assert.equal(optinMonsterPrimeste({ ...legat, activ: true, abonati: { ...pornita, activ: false } }), false);
  assert.equal(optinMonsterPrimeste({ ...legat, activ: true }), false);
  assert.equal(optinMonsterPrimeste({ ...legat, activ: true, abonati: { activ: "true" } }), false);
  assert.equal(optinMonsterPrimeste({ cont: "", utilizator: "123456", activ: true, abonati: pornita }), false);
  assert.equal(optinMonsterPrimeste({ activ: true, abonati: pornita }), false);
  assert.equal(optinMonsterPrimeste(null), false);
});

/* ── vitrina ─────────────────────────────────────────────────────────────── */

const SETARI = { om_activ: true, om_cont: "654321", om_utilizator: "123456", om_venituri: true };

test("vitrina primeste numai cele doua numere si comutatorul veniturilor", () => {
  assert.deepEqual(vitrinaOptinMonster(SETARI), { cont: "654321", utilizator: "123456", venituri: true });
  assert.deepEqual(vitrinaOptinMonster({ ...SETARI, om_venituri: false })?.venituri, false);
  /* Veniturile lipsa (configurare veche) iau implicitul. */
  assert.equal(vitrinaOptinMonster({ om_activ: true, om_cont: "654321", om_utilizator: "123456" })?.venituri, true);
});

test("vitrina nu primeste nimic cand integrarea e oprita sau numerele nu sunt bune", () => {
  assert.equal(vitrinaOptinMonster(null), null);
  assert.equal(vitrinaOptinMonster({ ...SETARI, om_activ: false }), null);
  assert.equal(vitrinaOptinMonster({ ...SETARI, om_activ: "true" }), null);
  assert.equal(vitrinaOptinMonster({ ...SETARI, om_cont: "" }), null);
  /* Un numar care ar rupe atributul scriptului sau numele variabilei globale. */
  assert.equal(vitrinaOptinMonster({ ...SETARI, om_utilizator: '1"><script>' }), null);
});

test("scriptul are voie numai pe domeniul propriu al magazinului", () => {
  const acum = new Date("2026-12-13T10:00:00Z");
  assert.deepEqual(
    optinMonsterPeGazda({ setari: SETARI, peDomeniuPropriu: true, suspendatPana: null, acum }),
    { cont: "654321", utilizator: "123456", venituri: true },
  );
  /* Pe gazda platformei toate magazinele si panoul stau pe aceeasi origine. */
  assert.equal(optinMonsterPeGazda({ setari: SETARI, peDomeniuPropriu: false, suspendatPana: null, acum }), null);
});

test("un magazin oprit nu primeste scriptul; unul inca in termen, da", () => {
  const acum = new Date("2026-12-13T10:00:00Z");
  assert.equal(optinMonsterPeGazda({ setari: SETARI, peDomeniuPropriu: true, suspendatPana: "2026-12-12T10:00:00Z", acum }), null);
  assert.notEqual(optinMonsterPeGazda({ setari: SETARI, peDomeniuPropriu: true, suspendatPana: "2026-12-14T10:00:00Z", acum }), null);
  /* O data stricata nu opreste un magazin care merge. */
  assert.notEqual(optinMonsterPeGazda({ setari: SETARI, peDomeniuPropriu: true, suspendatPana: "nu-e-data", acum }), null);
  assert.equal(optinMonsterPeGazda({ setari: { ...SETARI, om_activ: false }, peDomeniuPropriu: true, suspendatPana: null, acum }), null);
});

/* ── adresa si textele ───────────────────────────────────────────────────── */

test("calea webhookului poarta magazinul si secretul, in ordinea citita de ruta", () => {
  assert.equal(
    caleaWebhookului("11111111-1111-4111-8111-111111111111", "s".repeat(32)),
    `/api/optinmonster/webhook/11111111-1111-4111-8111-111111111111/${"s".repeat(32)}`,
  );
});

test("paragraful pentru politica spune numai ce e pornit", () => {
  const tot = paragrafPolitica(true, true);
  assert.match(tot, /OptinMonster/);
  assert.match(tot, /Retyp, LLC/);
  assert.match(tot, /Statele Unite/);
  assert.match(tot, /evidența magazinului/);
  assert.match(tot, /valoarea și numărul/);
  const minim = paragrafPolitica(false, false);
  assert.doesNotMatch(minim, /evidența magazinului/);
  assert.doesNotMatch(minim, /valoarea și numărul/);
  for (const t of [tot, minim, paragrafPolitica(true, false), paragrafPolitica(false, true)]) {
    assert.ok(!t.includes("—") && !t.includes("–"), "fara liniuta lunga");
    assert.ok(!/\s{2,}/.test(t), "fara spatii duble");
  }
});
