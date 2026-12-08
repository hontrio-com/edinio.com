import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { runInNewContext } from "node:vm";
import { EGENIUS_SCRIPT_PLATA } from "./config";
import {
  CFG_BRUT, COMANDA, MAGAZIN, MIN, ORA,
  cfgInBaza, comanda, comandaLaBanca, cuInainteDe, cuInterogarea, eroareBanca, inCursLaBanca, inchideLumea, istoric, laIntrebare,
  lume, lumeNoua, necunoscutaLaBanca, plataPornita, platitaLaBanca, proaspata, punte, refuzDeAcces, respinsaLaBanca, seminte,
  sesiune, taceBanca, urme,
} from "./lumea-de-proba";
import {
  PUNTE_INTREABA_DUPA_MS, ceArataPunteaEgenius, paginaPuntiiEgenius, paginaPuntiiIndisponibile, type RaspunsPunte,
} from "./punte";
import type { RandPlata } from "./server";

/*
 * ═══ PAGINA-PUNTE UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * `ceArataPunteaEgenius` ADEVARATA, pe baza de proba a proiectului si cu banca inlocuita la nivel de `fetch`
 * (`lumea-de-proba.ts`): ce primeste clientul care deschide pagina de trecere spre banca, din starea de ACUM a platii,
 * a comenzii si a configurarii.
 *
 * La sfarsit, scriptul paginii, RULAT pe o pagina de browser simulata (`node:vm`): cand porneste plata, cand nu, unde
 * trimite omul la fiecare functie chemata de biblioteca bancii. Biblioteca bancii nu se incarca: `Checkout` e
 * nascocit aici, cu cele doua functii din referinta ei (`configure`, `showPaymentPage`).
 *
 * ⚠ Nimic de aici nu a fost masurat pe pagina bancii: forma functiilor si a erorii lor e cea din referinta.
 */

const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const ALTA_COMANDA = "00000000-0000-4000-8000-0000000000c9";
const INTOARCERE = (id: string) => `https://www.edinio.com/api/egenius/intoarcere/${id}`;
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;
const NEINCARCATA = "Pagina de plata a bancii nu s-a putut incarca. Verifica legatura la internet si incearca din nou.";
const DIN_NOU = "Apasa butonul ca sa mergi din nou pe pagina de plata a bancii.";

type Cerere = { cuParametri: boolean; indicator: string | null };
const FARA_PARAMETRI: Cerere = { cuParametri: false, indicator: null };
const arata = (p: Pick<RandPlata, "id">, o: { cerere?: Cerere; acum?: number; admin?: unknown } = {}) =>
  ceArataPunteaEgenius((o.admin ?? lume.baza) as never, p.id, o.cerere ?? FARA_PARAMETRI, o.acum);
/** Banca raspunde la intrebare cu aceasta comanda (ori cu acest raspuns). */
const banca = (raspuns: Parameters<typeof laIntrebare>[0]) => { lume.peBanca = laIntrebare(raspuns); };
/** O plata pornita acum zece secunde: clientul n-a apucat sa ajunga pe pagina bancii. */
const proaspatPornita = (x: Partial<RandPlata> = {}) => plataPornita({ created_at: new Date(Date.now() - 10_000).toISOString(), ...x });
const pagina = (p: RandPlata): RaspunsPunte => ({ fel: "pagina", html: paginaPuntiiEgenius({ sesiune: p.sesiune_id!, intoarcere: INTOARCERE(p.id) }) });
const inapoi = (p: Pick<RandPlata, "id">): RaspunsPunte => ({ fel: "intoarcere", adresa: INTOARCERE(p.id) });
const indisponibila = (p: Pick<RandPlata, "id">): RaspunsPunte => ({ fel: "indisponibila", html: paginaPuntiiIndisponibile(punte(p.id)) });
/** Interogarile duse la baza de la clipa `dela` (numarul de intrari din jurnalul ei), ca „operatie tabel”, in ordine. */
const interogariDupa = (dela: number) => lume.baza.jurnal.slice(dela).map((j) => `${j.operatie} ${j.tabel}`);
const puneConfig = (cfg: Record<string, unknown> | null) =>
  lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { egenius_config: cfg });
const COMANDA_BUNA = { total: 24.13, status: "pending", payment_status: "unpaid", payment_method: "egenius" };
const schimbaComanda = (x: Record<string, unknown>) => lume.baza.schimba("orders", (r) => r.id === COMANDA, { ...COMANDA_BUNA, ...x });

beforeEach(() => {
  lumeNoua();
  seminte();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("pagina-punte: ce primeste clientul", () => {
  test("prima deschidere, imediat dupa pornire: pagina, fara nicio intrebare la banca si fara nicio scriere", async () => {
    const p = await proaspatPornita();
    const dela = lume.baza.jurnal.length;
    assert.deepEqual(await arata(p), pagina(p));
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(interogariDupa(dela).sort(), ["select egenius_plati", "select orders", "select store_settings"]);
  });

  test("⚠ o cerere cu parametri merge la intoarcere fara sa atinga baza; `resultIndicator` merge si el, codat, cat are forma lui", async () => {
    const p = await proaspatPornita();
    const dela = lume.baza.jurnal.length;
    const cu = (indicator: string | null, id = p.id) => ceArataPunteaEgenius(lume.baza as never, id, { cuParametri: true, indicator });
    assert.deepEqual(await cu(null), inapoi(p));
    assert.deepEqual(await cu("ind0000000000001"), { fel: "intoarcere", adresa: `${INTOARCERE(p.id)}?resultIndicator=ind0000000000001` });
    assert.deepEqual(await cu("a&b=c d#e"), { fel: "intoarcere", adresa: `${INTOARCERE(p.id)}?resultIndicator=a%26b%3Dc%20d%23e` });
    assert.deepEqual(await cu("x".repeat(128)), { fel: "intoarcere", adresa: `${INTOARCERE(p.id)}?resultIndicator=${"x".repeat(128)}` });
    /* Mai lung decat poate fi un indicator al bancii: nu se mai duce nicaieri. */
    assert.deepEqual(await cu("x".repeat(129)), inapoi(p));
    assert.deepEqual(await cu(""), inapoi(p));
    /* Nici pentru o plata care nu exista nu se citeste nimic: raspunsul nu spune daca exista. */
    assert.deepEqual(await cu(null, ALTA_PLATA), inapoi({ id: ALTA_PLATA }));
    assert.deepEqual(interogariDupa(dela), []);
    assert.equal(lume.apeluri.length, 0);
  });

  test("plata necunoscuta: acasa, dupa o singura citire", async () => {
    const dela = lume.baza.jurnal.length;
    assert.deepEqual(await arata({ id: ALTA_PLATA }), { fel: "acasa" });
    assert.deepEqual(interogariDupa(dela), ["select egenius_plati"]);
  });

  test("⚠ plata nu se poate citi: pagina „incearca din nou” spre pagina-punte, fara scriptul bancii, cu o urma in jurnal", async () => {
    const p = await proaspatPornita();
    const r = await arata(p, { admin: cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } })) });
    assert.deepEqual(r, indisponibila(p));
    assert.ok(!(r as { html: string }).html.includes(EGENIUS_SCRIPT_PLATA));
    assert.deepEqual(urme().map((u) => [u.action, u.message, u.severity]), [["egenius/punte", "plata nu s-a putut citi: baza a cazut", "error"]]);
    assert.equal(lume.apeluri.length, 0);
  });

  test("nu se deschide pentru o plata care nu mai e deschisa: omul merge la intoarcere, fara nicio intrebare", async () => {
    for (const stare of ["creata", "preautorizata", "platita", "respinsa", "expirata", "eroare"] as const) {
      const p = await proaspatPornita({ stare });
      assert.deepEqual(await arata(p), inapoi(p), stare);
    }
    /* Nici pentru una fara comanda (comanda stearsa a lasat plata fara legatura). */
    const faraComanda = await proaspatPornita({ order_id: null });
    assert.deepEqual(await arata(faraComanda), inapoi(faraComanda));
    assert.equal(lume.apeluri.length, 0);
  });

  test("viata paginii bancii: se deschide numai cu mai mult de cinci minute ramase; fara sesiune ori fara termen, nu", async () => {
    const acum = Date.now();
    const la = (ms: number) => new Date(acum + ms).toISOString();
    const cu = async (x: Partial<RandPlata>) => {
      const p = await plataPornita({ created_at: la(-10_000), ...x });
      return { p, r: await arata(p, { acum }) };
    };
    let c = await cu({ valabila_pana: la(5 * MIN + 1) });
    assert.deepEqual(c.r, pagina(c.p));
    c = await cu({ valabila_pana: la(5 * MIN) });
    assert.deepEqual(c.r, inapoi(c.p), "pagina bancii s-a deschis cu numai cinci minute ramase");
    c = await cu({ valabila_pana: null });
    assert.deepEqual(c.r, inapoi(c.p));
    c = await cu({ sesiune_id: null });
    assert.deepEqual(c.r, inapoi(c.p));
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ viata paginii se socoteste la ceasul DAT (`acum`), nu la ceasul serverului: zece minute departe, in ambele sensuri", async () => {
    /* In aceeasi milisecunda cele doua ceasuri coincid; departate, numai ceasul dat hotaraste. */
    for (const departe of [-10 * MIN, 10 * MIN]) {
      const acum = Date.now() + departe;
      const la = (ms: number) => new Date(acum + ms).toISOString();
      const deschisa = await plataPornita({ created_at: la(-10_000), valabila_pana: la(5 * MIN + 1) });
      assert.deepEqual(await arata(deschisa, { acum }), pagina(deschisa), `ceasul mutat cu ${departe / MIN} minute`);
      const peSfarsite = await plataPornita({ created_at: la(-10_000), valabila_pana: la(5 * MIN) });
      assert.deepEqual(await arata(peSfarsite, { acum }), inapoi(peSfarsite), `ceasul mutat cu ${departe / MIN} minute`);
    }
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ „reusit”-ul paginii bancii tine o zi: pana atunci pagina nu se mai deschide (poate omul a platit)", async () => {
    const acum = Date.now();
    const la = (ms: number) => new Date(acum + ms).toISOString();
    const tine = await plataPornita({ created_at: la(-10_000), succes_pagina_la: la(-24 * ORA + 1) });
    assert.deepEqual(await arata(tine, { acum }), inapoi(tine));
    const atrecut = await plataPornita({ created_at: la(-10_000), succes_pagina_la: la(-24 * ORA) });
    assert.deepEqual(await arata(atrecut, { acum }), pagina(atrecut));
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ o sesiune cu alta forma decat cea asteptata nu intra in pagina: intoarcere, cu o urma critica", async () => {
    for (const s of ["SESSION01", "S".repeat(65), 'SESSION0000000000000"</script>']) {
      const p = await proaspatPornita({ sesiune_id: s });
      assert.deepEqual(await arata(p), inapoi(p), s);
    }
    const u = urme("critical");
    assert.deepEqual(u.map((x) => x.message), Array(3).fill("sesiunea pastrata pe plata nu are forma asteptata; pagina de plata nu se deschide"));
    for (const x of u) assert.equal(x.business_id, MAGAZIN);
    assert.equal(lume.apeluri.length, 0);
  });

  test("comanda de acum nu mai cere plata asta (platita, anulata, alta metoda, alt total, stearsa): intoarcere, fara nicio intrebare", async () => {
    const cazuri: [string, Record<string, unknown>][] = [
      ["platita", { payment_status: "paid" }],
      ["rambursata", { payment_status: "refunded" }],
      ["anulata", { status: "cancelled" }],
      ["cu banii dati inapoi", { status: "refunded" }],
      ["cu alta metoda de plata", { payment_method: "cod" }],
      ["cu alt total", { total: 24.14 }],
    ];
    for (const [nume, x] of cazuri) {
      schimbaComanda(x);
      const p = await proaspatPornita();
      assert.deepEqual(await arata(p), inapoi(p), nume);
    }
    /* O comanda confirmata de magazin, dar tot neplatita, tot cu plata asta: pagina se deschide. */
    schimbaComanda({ status: "confirmed" });
    const confirmata = await proaspatPornita();
    assert.deepEqual(await arata(confirmata), pagina(confirmata));
    /* Comanda platii nu (mai) exista. */
    const alta = await proaspatPornita({ order_id: ALTA_COMANDA });
    assert.deepEqual(await arata(alta), inapoi(alta));
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ comanda ori setarile nu se pot citi: pagina „incearca din nou”, cu o urma; nimic nu pleaca la banca", async () => {
    for (const tabel of ["orders", "store_settings"]) {
      const p = await proaspatPornita();
      const admin = cuInterogarea(1, () => ({ data: null, error: { message: `${tabel} a cazut` } }), tabel);
      assert.deepEqual(await arata(p, { admin }), indisponibila(p), tabel);
    }
    assert.deepEqual(urme().map((u) => [u.message, u.business_id, u.severity]), [
      ["citire picata: orders a cazut", MAGAZIN, "error"],
      ["citire picata: store_settings a cazut", MAGAZIN, "error"],
    ]);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ magazinul de acum nu mai poate afla soarta platii: intoarcere (o plata facuta acolo ar ramane neconfirmata)", async () => {
    const cazuri: [string, Record<string, unknown> | null][] = [
      ["deconectat", null],
      ["oprit", { ...CFG_BRUT, enabled: false }],
      ["cu datele de acces refuzate", { ...CFG_BRUT, acces_refuzat_la: new Date().toISOString() }],
      ["cu parola necitita", { ...CFG_BRUT, api_password: "enc.v1.ramasa-cifrata" }],
      ["cu alt ID de comerciant", { ...CFG_BRUT, merchant_id: "TESTALTUL02" }],
      ["cu alta operatie decat a platii", { ...CFG_BRUT, operatie: "AUTHORIZE" }],
    ];
    for (const [nume, cfg] of cazuri) {
      puneConfig(cfg);
      const p = await proaspatPornita();
      assert.deepEqual(await arata(p), inapoi(p), nume);
    }
    puneConfig({ ...CFG_BRUT });
    const buna = await proaspatPornita();
    assert.deepEqual(await arata(buna), pagina(buna));
    assert.equal(lume.apeluri.length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("o pagina redeschisa (mai veche de un minut) intreaba intai banca", () => {
  test("⚠ clientul a platit si a inchis fereastra, apoi a redeschis pagina: nu se mai deschide; plata si comanda se marcheaza", async () => {
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    assert.deepEqual(await arata(p), inapoi(p));
    assert.deepEqual(lume.apeluri.map((a) => [a.fel, a.idPlata]), [["intrebare", p.id]]);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.ok(istoric(p).some((x) => x.fel === "pornire" && x.stare === "platita"), "istoricul nu spune de unde s-a aflat");
  });

  test("banca n-are nimic pe plata: pagina se deschide din nou, cu aceeasi sesiune", async () => {
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata));
    assert.deepEqual(await arata(p), pagina(p));
    assert.equal(lume.apeluri.length, 1);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("3-D Secure in curs: pagina se deschide (aceeasi sesiune); o plata „in curs” se intreaba chiar daca e proaspata", async () => {
    const p = await plataPornita();
    banca((a) => inCursLaBanca(a.idPlata));
    assert.deepEqual(await arata(p), pagina(p));
    assert.equal(proaspata(p).stare, "in_curs");
    const q = await proaspatPornita({ stare: "in_curs" });
    assert.deepEqual(await arata(q), pagina(q));
    assert.deepEqual(lume.apeluri.map((a) => a.idPlata), [p.id, q.id]);
  });

  test("un card refuzat cat pagina bancii e inca a clientului: pagina se deschide din nou (acolo poate incerca alt card)", async () => {
    const p = await plataPornita();
    banca((a) => respinsaLaBanca(a.idPlata));
    assert.deepEqual(await arata(p), pagina(p));
    /* `respinsa` = banca a refuzat si pagina nu mai e a clientului (`stari.ts`); pana atunci plata ramane deschisa. */
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ banca tace: pagina se deschide totusi (e aceeasi sesiune, nu o plata noua), iar plata ramane neatinsa", async () => {
    const p = await plataPornita();
    lume.peBanca = () => taceBanca();
    assert.deepEqual(await arata(p), pagina(p));
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ banca tace, iar plata a aflat intre timp altceva (alt cititor a scris-o): se judeca randul de acum", async () => {
    const p = await plataPornita();
    lume.peBanca = () => taceBanca();
    /* A doua interogare pe plati e recitirea; chiar inainte, cronul scrie ca plata e facuta. */
    const admin = cuInainteDe(2, () => lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { stare: "platita" }));
    assert.deepEqual(await arata(p, { admin }), inapoi(p));
    /* Ori randul a disparut. */
    const q = await plataPornita();
    assert.deepEqual(await arata(q, { admin: cuInterogarea(2, () => ({ data: null, error: null })) }), inapoi(q));
  });

  test("⚠ banca tace si plata nu se poate reciti: pagina „incearca din nou”, cu o urma", async () => {
    const p = await plataPornita();
    lume.peBanca = () => taceBanca();
    assert.deepEqual(await arata(p, { admin: cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut" } })) }), indisponibila(p));
    assert.deepEqual(urme().map((u) => [u.message, u.business_id]), [["plata nu s-a putut reciti: baza a cazut", MAGAZIN]]);
  });

  test("⚠ banca refuza datele de acces: pagina nu se deschide, iar intrerupatorul se pune", async () => {
    const p = await plataPornita();
    banca(() => refuzDeAcces());
    assert.deepEqual(await arata(p), inapoi(p));
    assert.ok(cfgInBaza().acces_refuzat_la, "refuzul nu s-a notat");
  });

  test("un refuz al intrebarii (nu al datelor de acces) ori un raspuns care nu ajunge pentru o hotarare: pagina nu se deschide", async () => {
    const p = await plataPornita();
    banca(() => eroareBanca("REQUEST_REJECTED", { explanation: "Request rejected by the gateway" }));
    assert.deepEqual(await arata(p), inapoi(p));
    const q = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata, { incasat: null }));
    assert.deepEqual(await arata(q), inapoi(q));
    for (const x of [p, q]) assert.equal(proaspata(x).stare, "trimisa");
  });

  test("banca nu cunoaste comanda, iar pagina mai traieste: pagina se deschide; despre una stiuta de banca, nu", async () => {
    const p = await plataPornita();
    banca(() => necunoscutaLaBanca());
    assert.deepEqual(await arata(p), pagina(p));
    assert.equal(proaspata(p).stare, "trimisa");
    /* Banca ne-a mai raspuns despre ea: „necunoscuta” acum e o contrazicere, nu o pagina libera. */
    const stiuta = await plataPornita({ status_banca: "AUTHENTICATION_INITIATED" });
    assert.deepEqual(await arata(stiuta), inapoi(stiuta));
  });

  test("pragul: la un minut de la pornire inca nu se intreaba; dupa, da", async () => {
    assert.equal(PUNTE_INTREABA_DUPA_MS, 60_000);
    const acum = Date.now();
    const p = await plataPornita({ created_at: new Date(acum - PUNTE_INTREABA_DUPA_MS).toISOString() });
    banca((a) => comandaLaBanca(a.idPlata));
    assert.deepEqual(await arata(p, { acum }), pagina(p));
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(await arata(p, { acum: acum + 1 }), pagina(p));
    assert.equal(lume.apeluri.length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("textul paginii-punte", () => {
  const I = INTOARCERE(ALTA_PLATA);

  test("⚠ o sesiune cu alta forma arunca; adresa intra codata si in atribut, si in script", () => {
    assert.throws(() => paginaPuntiiEgenius({ sesiune: "scurta", intoarcere: I }), /forma asteptata/);
    assert.throws(() => paginaPuntiiEgenius({ sesiune: `${sesiune(7)}"</script>`, intoarcere: I }), /forma asteptata/);
    const html = paginaPuntiiEgenius({ sesiune: sesiune(7), intoarcere: `https://www.edinio.com/a?b="c"&d=<e>'f` });
    assert.ok(html.includes(`<a href="https://www.edinio.com/a?b=&quot;c&quot;&amp;d=&lt;e&gt;&#39;f?semnal=renuntare">Inapoi la comanda</a>`));
    assert.ok(html.includes(`var INTOARCERE = "https://www.edinio.com/a?b=\\"c\\"&d=\\u003ce\\u003e'f";`));
    assert.ok(html.includes(`var SESIUNE = "${sesiune(7)}";`));
    assert.ok(!html.includes("<e>"));
  });

  test("scriptul bancii: adresa din configurare, cu functiile noastre numite si definite INAINTEA lui; fara `data-complete`", () => {
    assert.equal(EGENIUS_SCRIPT_PLATA, "https://egenius.unicredit.ro/static/checkout/checkout.min.js");
    const html = paginaPuntiiEgenius({ sesiune: sesiune(7), intoarcere: I });
    const eticheta = `<script src="${EGENIUS_SCRIPT_PLATA}" data-error="egeniusEroare" data-cancel="egeniusRenuntare" `
      + `data-timeout="egeniusTimp" onload="egeniusIncarcat()" onerror="egeniusNeincarcat()"></script>`;
    assert.equal(html.split(eticheta).length, 2, "eticheta scriptului bancii lipseste ori e de doua ori");
    for (const f of ["egeniusEroare", "egeniusRenuntare", "egeniusTimp", "egeniusIncarcat", "egeniusNeincarcat"]) {
      assert.ok(html.indexOf(`window.${f} = function`) < html.indexOf(eticheta), f);
    }
    assert.ok(!html.includes("data-complete"));
    assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'));
    assert.ok(html.includes('<html lang="ro">'));
    assert.ok(!DIACRITICE.test(html));
    assert.ok(!html.includes(String.fromCharCode(0x2014)));
  });

  test("pagina „indisponibila”: un buton spre pagina-punte, codat; fara scriptul bancii si fara nicio afirmatie despre plata", () => {
    const h = paginaPuntiiIndisponibile(`https://www.edinio.com/api/egenius/plata/x?a="b"&c`);
    assert.ok(h.includes(`<a class="buton" href="https://www.edinio.com/api/egenius/plata/x?a=&quot;b&quot;&amp;c">Incearca din nou</a>`));
    assert.ok(h.includes("Nu am putut pregati pagina de plata. Incearca din nou peste cateva momente."));
    assert.ok(!h.includes("<script"));
    assert.ok(!DIACRITICE.test(h));
  });
});

// ═══════════════════════════════════════════════════════════════════════════

/** O pagina-punte deschisa intr-un browser simulat: scriptul ei ruleaza; biblioteca bancii e nascocita aici. */
type Browser = {
  /** Scriptul bancii s-a incarcat (`onload`): `Checkout` apare, apoi se cheama `egeniusIncarcat`. */
  incarca: () => void;
  /** Scriptul bancii nu s-a incarcat (`onerror`). */
  nuSeIncarca: () => void;
  apasa: () => void;
  /** `pageshow`: `dinMemorie` = browserul a adus pagina din memoria lui, fara s-o ceara serverului. */
  revine: (dinMemorie: boolean) => void;
  /** Trec `ms` milisecunde: ruleaza ceasurile ajunse la termen. */
  trec: (ms: number) => void;
  /** Cheama o functie a paginii, cum o cheama biblioteca bancii. */
  cheama: (functia: string, ...argumente: unknown[]) => void;
  /** Adresele catre care pagina a trimis omul (`location.replace`). */
  plecari: string[];
  reincarcari: () => number;
  configurari: () => unknown[];
  porniri: () => number;
  mesaj: () => string;
  buton: () => { text: string; ascuns: boolean };
};

function inBrowser(html: string, o: { fragment?: string; navigare?: string; checkout?: "da" | "nu" | "arunca" } = {}): Browser {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script, "pagina n-are scriptul ei");
  const mesaj = { textContent: "Te trimitem catre pagina securizata de plata a UniCredit Bank." };
  const peButon = new Map<string, () => void>();
  const buton = { textContent: "Continua catre plata", hidden: true, addEventListener: (ev: string, f: () => void) => { peButon.set(ev, f); } };
  const peFereastra = new Map<string, (e: { persisted: boolean }) => void>();
  let ceas = 0;
  const ceasuri: { la: number; f: () => void }[] = [];
  const plecari: string[] = [];
  let reincarcari = 0;
  const configurari: unknown[] = [];
  let porniri = 0;
  const fereastra: Record<string, unknown> = {
    document: { getElementById: (id: string) => (id === "mesaj" ? mesaj : id === "continua" ? buton : null) },
    location: { hash: o.fragment ?? "", replace: (u: string) => { plecari.push(u); }, reload: () => { reincarcari++; } },
    performance: { getEntriesByType: (t: string) => (t === "navigation" ? [{ type: o.navigare ?? "navigate" }] : []) },
    setTimeout: (f: () => void, ms: number) => { ceasuri.push({ la: ceas + ms, f }); return ceasuri.length; },
    addEventListener: (ev: string, f: (e: { persisted: boolean }) => void) => { peFereastra.set(ev, f); },
  };
  fereastra.window = fereastra;
  runInNewContext(script, fereastra);
  const cheama = (functia: string, ...argumente: unknown[]) => { (fereastra[functia] as (...a: unknown[]) => void)(...argumente); };
  return {
    incarca: () => {
      if (o.checkout !== "nu") {
        fereastra.Checkout = {
          configure: (x: unknown) => {
            if (o.checkout === "arunca") throw new Error("biblioteca bancii a cazut");
            configurari.push(JSON.parse(JSON.stringify(x)));
          },
          showPaymentPage: () => { porniri++; },
        };
      }
      cheama("egeniusIncarcat");
    },
    nuSeIncarca: () => cheama("egeniusNeincarcat"),
    apasa: () => peButon.get("click")?.(),
    revine: (dinMemorie) => peFereastra.get("pageshow")?.({ persisted: dinMemorie }),
    trec: (ms) => {
      const pana = ceas + ms;
      for (;;) {
        const urm = ceasuri.filter((c) => c.la <= pana).sort((a, b) => a.la - b.la)[0];
        if (!urm) break;
        ceasuri.splice(ceasuri.indexOf(urm), 1);
        ceas = urm.la;
        urm.f();
      }
      ceas = pana;
    },
    cheama,
    plecari,
    reincarcari: () => reincarcari,
    configurari: () => configurari,
    porniri: () => porniri,
    mesaj: () => mesaj.textContent,
    buton: () => ({ text: buton.textContent, ascuns: buton.hidden }),
  };
}

describe("pagina-punte in browser: scriptul ei, rulat pe o pagina simulata", () => {
  const I = INTOARCERE(ALTA_PLATA);
  const PAGINA = paginaPuntiiEgenius({ sesiune: sesiune(7), intoarcere: I });
  const SESIUNEA = [{ session: { id: sesiune(7) } }];

  test("o deschidere obisnuita: plata porneste singura dupa incarcarea bibliotecii, o data, cu sesiunea platii", () => {
    const b = inBrowser(PAGINA);
    assert.deepEqual(b.configurari(), []);
    b.incarca();
    assert.deepEqual(b.configurari(), SESIUNEA);
    assert.equal(b.porniri(), 1);
    assert.deepEqual(b.plecari, []);
    assert.deepEqual(b.buton(), { text: "Continua catre plata", ascuns: true });
    /* Biblioteca isi cheama din nou functia de incarcare: plata nu porneste a doua oara. */
    b.cheama("egeniusIncarcat");
    assert.equal(b.porniri(), 1);
    /* Pagina bancii nu apare in 15 secunde: un buton care reincarca pagina (serverul hotaraste din nou). */
    b.trec(14_999);
    assert.equal(b.buton().ascuns, true);
    b.trec(1);
    assert.equal(b.mesaj(), "Pagina bancii se deschide mai greu decat de obicei. Daca nu apare, apasa butonul.");
    assert.deepEqual(b.buton(), { text: "Incearca din nou", ascuns: false });
    b.apasa();
    assert.equal(b.reincarcari(), 1);
    assert.equal(b.porniri(), 1, "butonul a pornit plata a doua oara pe aceeasi pagina");
  });

  test("⚠ intors cu „inapoi” de pe pagina bancii: plata nu porneste singura (omul n-ar mai putea iesi); butonul o porneste", () => {
    const b = inBrowser(PAGINA, { navigare: "back_forward" });
    b.incarca();
    assert.deepEqual(b.configurari(), []);
    assert.equal(b.mesaj(), DIN_NOU);
    assert.deepEqual(b.buton(), { text: "Continua catre plata", ascuns: false });
    /* Omul sta 15 secunde pe pagina fara sa apese: tot butonul de pornire, nu „se deschide mai greu”. */
    b.trec(15_000);
    assert.equal(b.mesaj(), DIN_NOU);
    b.apasa();
    assert.deepEqual(b.configurari(), SESIUNEA);
    assert.equal(b.porniri(), 1);
    /* Al doilea clic nu porneste a doua oara: reincarca. */
    b.apasa();
    assert.equal(b.porniri(), 1);
    assert.equal(b.reincarcari(), 1);
  });

  test("⚠ pagina adusa din memoria browserului la „inapoi”: butonul o reincarca, deci serverul hotaraste din nou", () => {
    const b = inBrowser(PAGINA);
    b.incarca();
    b.revine(false);
    assert.equal(b.buton().ascuns, true, "o deschidere obisnuita a aratat butonul");
    b.revine(true);
    assert.equal(b.mesaj(), DIN_NOU);
    assert.deepEqual(b.buton(), { text: "Continua catre plata", ascuns: false });
    b.apasa();
    assert.equal(b.reincarcari(), 1);
    assert.equal(b.porniri(), 1);
    /* Dupa plecarea spre intoarcere, revenirea din memorie nu mai arata nimic. */
    const c = inBrowser(PAGINA);
    c.incarca();
    c.cheama("egeniusRenuntare");
    c.revine(true);
    assert.equal(c.buton().ascuns, true);
  });

  test("⚠ adresa cu fragment (banca a adus omul inapoi aici): plata nu porneste; dupa o clipa omul merge la intoarcere, fara semnal", () => {
    const b = inBrowser(PAGINA, { fragment: "#ceva" });
    b.incarca();
    assert.deepEqual(b.configurari(), []);
    b.trec(1499);
    assert.deepEqual(b.plecari, []);
    b.trec(1);
    assert.deepEqual(b.plecari, [I]);
    b.trec(20_000);
    assert.deepEqual(b.plecari, [I]);
    assert.equal(b.buton().ascuns, true);
    /* Biblioteca nu se incarca: omul merge la intoarcere pe loc. */
    const c = inBrowser(PAGINA, { fragment: "#ceva" });
    c.nuSeIncarca();
    assert.deepEqual(c.plecari, [I]);
    /* Un „#” singur nu e un fragment adus de banca. */
    const d = inBrowser(PAGINA, { fragment: "#" });
    d.incarca();
    assert.equal(d.porniri(), 1);
  });

  test("biblioteca bancii nu se incarca: un mesaj si un buton care reincarca pagina; plata nu porneste", () => {
    const b = inBrowser(PAGINA);
    b.nuSeIncarca();
    assert.equal(b.mesaj(), NEINCARCATA);
    assert.deepEqual(b.buton(), { text: "Incearca din nou", ascuns: false });
    b.apasa();
    assert.equal(b.reincarcari(), 1);
    assert.deepEqual(b.configurari(), []);
    /* Nici incarcata, nici cazuta, in 15 secunde: acelasi mesaj. */
    const c = inBrowser(PAGINA);
    c.trec(15_000);
    assert.equal(c.mesaj(), NEINCARCATA);
    assert.deepEqual(c.buton(), { text: "Incearca din nou", ascuns: false });
    /* Incarcata, dar fara `Checkout`: acelasi mesaj, nimic pornit. */
    const d = inBrowser(PAGINA, { checkout: "nu" });
    d.incarca();
    assert.equal(d.mesaj(), NEINCARCATA);
    assert.deepEqual(d.buton(), { text: "Incearca din nou", ascuns: false });
    assert.equal(d.porniri(), 0);
  });

  test("functiile chemate de biblioteca trimit omul la intoarcere, o singura data, cu semnalul lor; cauza numai cu forma asteptata", () => {
    const cazuri: [string, unknown[], string][] = [
      ["egeniusEroare", [{ cause: "INVALID_REQUEST" }], `${I}?semnal=eroare&cauza=INVALID_REQUEST`],
      ["egeniusEroare", [{ cause: "A".repeat(40) }], `${I}?semnal=eroare&cauza=${"A".repeat(40)}`],
      ["egeniusEroare", [{ cause: "A".repeat(41) }], `${I}?semnal=eroare`],
      ["egeniusEroare", [{ cause: "<b>x</b>" }], `${I}?semnal=eroare`],
      ["egeniusEroare", [{ cause: "a&semnal=reusit" }], `${I}?semnal=eroare`],
      ["egeniusEroare", [{}], `${I}?semnal=eroare`],
      ["egeniusEroare", [null], `${I}?semnal=eroare`],
      ["egeniusRenuntare", [], `${I}?semnal=renuntare`],
      ["egeniusTimp", [], `${I}?semnal=timp`],
    ];
    for (const [functia, argumente, asteptat] of cazuri) {
      const b = inBrowser(PAGINA);
      b.incarca();
      b.cheama(functia, ...argumente);
      b.cheama("egeniusRenuntare");
      b.cheama("egeniusEroare", { cause: "ALTA" });
      assert.deepEqual(b.plecari, [asteptat], `${functia} ${JSON.stringify(argumente)}`);
      b.trec(20_000);
      assert.equal(b.buton().ascuns, true, `${functia}: dupa plecare pagina a mai aratat un buton`);
    }
  });

  test("`Checkout.configure` arunca: omul merge la intoarcere cu semnalul de eroare", () => {
    const b = inBrowser(PAGINA, { checkout: "arunca" });
    b.incarca();
    assert.deepEqual(b.plecari, [`${I}?semnal=eroare`]);
    assert.equal(b.porniri(), 0);
  });

  test("legatura „Inapoi la comanda” duce la intoarcere cu semnalul de renuntare", () => {
    assert.ok(PAGINA.includes(`<a href="${I}?semnal=renuntare">Inapoi la comanda</a>`));
  });
});
