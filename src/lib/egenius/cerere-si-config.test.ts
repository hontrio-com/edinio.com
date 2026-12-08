import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  EGENIUS_CONFIG_IMPLICITA, EGENIUS_GAZDA, EGENIUS_SCRIPT_PLATA, EGENIUS_TITLU_IMPLICIT, EGENIUS_VERSIUNE_API, ETICHETA_OPERATIE_EGENIUS,
  MERCHANT_ID_EGENIUS_VALID, MONEDA_EGENIUS, OPERATII_EGENIUS, PAROLA_EGENIUS_VALIDA, SESIUNE_PLATA_EGENIUS_MS, SESIUNE_PLATA_EGENIUS_S,
  accesRefuzatEgenius, adresaApiEgenius, areParolaInClarEgenius, citesteConfigEgenius, egeniusGata, egeniusPoateChema, gresealaConfigEgenius,
  mediulEgenius, mesajOperatieNeingaduita, piedicaIntrebariiEgenius, planulSalvariiEgenius, secretulNotificarilorEgenius,
  urmareaVerificariiEgenius,
  type EgeniusConfig, type EgeniusConfigInput,
} from "./config";
import {
  PREFIX_RAMBURSARE_EGENIUS, adresaDeIntoarcereBunaEgenius, adresaDeNotificareBunaEgenius, corpulInitieriiEgenius, corpulRambursariiEgenius,
  descriereaPlatiiEgenius, idTranzactieiDeRambursare, numeleMagazinuluiEgenius, referintaComenziiEgenius, sumaZecimalaEgenius,
  type DateInitiere,
} from "./cerere";

/*
 * Configurarea eGenius si corpurile cererilor: reguli pure, fara retea si fara baza. Datele de acces sunt nascocite.
 */

const PAROLA = "Parola-de-proba_1x";
const SECRET = "0123456789abcdef0123456789abcdef";
const CIFRAT = "enc.v1.YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=";
/**
 * ⚠ Forma ADEVARATA a unui secret cifrat de baza (`pgp_sym_encrypt`, apoi `encode(…, 'base64')`, masurata pe DEMO
 * la 07.12.2026 cu o valoare si o cheie nascocite): base64-ul se rupe pe randuri de 76 de caractere, deci are MEREU
 * un rand nou (89 de caractere pentru o parola de 8, 251 pentru una de 128). `CIFRAT` de mai sus n-are rand nou si
 * trece drept parola in clar; acestea doua nu. Continutul e nascocit, numai forma e cea reala.
 */
const CIFRAT_REAL = `enc.v1.wwQE${"A".repeat(72)}\n${"B".repeat(10)}==`;
const CIFRAT_REAL_LUNG = `enc.v1.wwQE${"A".repeat(72)}\n${"B".repeat(76)}\n${"C".repeat(76)}\n${"D".repeat(18)}==`;
const ID = "0b9f6a52-3c1e-4a8d-9f27-5d1c2e7a4b10";
const DIAC = String.fromCharCode(0x0103, 0x00e2, 0x00ee, 0x0219, 0x021b);

/** O configurare salvata, in regula: fiecare proba schimba ce ii trebuie. */
const salvata = (x: Partial<EgeniusConfig> = {}): EgeniusConfig => ({
  ...EGENIUS_CONFIG_IMPLICITA, enabled: true, merchant_id: "TESTEDINIO01", api_password: PAROLA, legatura_verificata: true,
  versiune_acces: "v1", operatii_ingaduite: ["PURCHASE", "AUTHORIZE"], ...x,
});

/** Formularul din panou, cu secretele goale („nu le schimba”). */
const formular = (x: Partial<EgeniusConfigInput> = {}): EgeniusConfigInput => ({
  enabled: true, merchant_id: "TESTEDINIO01", api_password: "", operatie: "PURCHASE", notificari: false, secret_notificari: "", ...x,
});

describe("configurarea", () => {
  test("orice lipseste ia valoarea implicita; nimic nu arunca", () => {
    for (const v of [null, undefined, "", "text", 5, [], [{ enabled: true }], true]) {
      assert.deepEqual(citesteConfigEgenius(v), EGENIUS_CONFIG_IMPLICITA, JSON.stringify(v));
    }
    assert.deepEqual(citesteConfigEgenius({}), EGENIUS_CONFIG_IMPLICITA);
    assert.deepEqual(EGENIUS_CONFIG_IMPLICITA, {
      enabled: false, merchant_id: "", api_password: "", operatie: "PURCHASE", operatii_ingaduite: null, notificari: false,
      secret_notificari: "", legatura_verificata: false, versiune_acces: "", acces_refuzat_la: "", acces_refuzat_mesaj: "",
    });
  });

  test("campurile se curata: spatii la capete, comutatoare numai pe `true`, incasare directa daca nu scrie altceva", () => {
    const c = citesteConfigEgenius({
      enabled: "true", merchant_id: "  TESTEDINIO01 ", api_password: ` ${PAROLA}  `, operatie: "authorize", operatii_ingaduite: ["AUTHORIZE", "VERIFY", 5],
      notificari: 1, secret_notificari: ` ${SECRET} `, legatura_verificata: "da", versiune_acces: " v9 ", acces_refuzat_la: " 2026-12-07T00:00:00.000Z ",
      acces_refuzat_mesaj: "  refuzat  ", altceva: "ignorat",
    });
    assert.deepEqual(c, {
      enabled: false, merchant_id: "TESTEDINIO01", api_password: PAROLA, operatie: "PURCHASE", operatii_ingaduite: ["AUTHORIZE"], notificari: false,
      secret_notificari: SECRET, legatura_verificata: false, versiune_acces: "v9", acces_refuzat_la: "2026-12-07T00:00:00.000Z",
      acces_refuzat_mesaj: "refuzat",
    });
    assert.equal(citesteConfigEgenius({ operatie: "AUTHORIZE" }).operatie, "AUTHORIZE");
    assert.equal(citesteConfigEgenius({ enabled: true, notificari: true, legatura_verificata: true }).enabled, true);
    /* Valori care nu sunt siruri nu devin siruri. */
    assert.equal(citesteConfigEgenius({ merchant_id: 12345, api_password: { a: 1 } }).merchant_id, "");
    assert.equal(citesteConfigEgenius({ merchant_id: 12345, api_password: { a: 1 } }).api_password, "");
  });

  test("fiecare camp are o lungime cel mult; ce trece de ea se taie, nu se pastreaza intreg", () => {
    const c = citesteConfigEgenius({
      merchant_id: "M".repeat(100), api_password: "P".repeat(1000), secret_notificari: "S".repeat(1000), versiune_acces: "v".repeat(200),
      acces_refuzat_la: "2".repeat(100), acces_refuzat_mesaj: "x".repeat(1000),
    });
    assert.deepEqual(
      [c.merchant_id.length, c.api_password.length, c.secret_notificari.length, c.versiune_acces.length, c.acces_refuzat_la.length, c.acces_refuzat_mesaj.length],
      [60, 600, 600, 80, 40, 300],
    );
  });

  test("⚠⚠ o parola ori un secret LUNG, dar bun, se citeste INTREG: taiat, ar pleca la banca o parola gresita", () => {
    const P128 = "P".repeat(127) + "9";
    const S128 = "s".repeat(127) + "0";
    assert.equal(citesteConfigEgenius(salvata({ api_password: P128 })).api_password, P128);
    assert.equal(citesteConfigEgenius({ secret_notificari: S128 }).secret_notificari, S128);
    assert.equal(secretulNotificarilorEgenius(citesteConfigEgenius({ notificari: true, secret_notificari: S128 })), S128);
    /* Si la salvare: parola scrisa acum pleaca la verificare intreaga. */
    const plan = planulSalvariiEgenius(salvata(), formular({ api_password: P128, notificari: true, secret_notificari: S128 }));
    assert.equal(plan.fel, "verifica");
    if (plan.fel !== "verifica") throw new Error("plan");
    assert.equal(plan.date.api_password, P128);
    assert.equal(plan.date.secret_notificari, S128);
    /* Un secret cifrat e mai lung decat cel mai lung secret in clar (251 de caractere pentru unul de 128): ramane intreg. */
    assert.equal(citesteConfigEgenius({ api_password: CIFRAT_REAL_LUNG }).api_password, CIFRAT_REAL_LUNG);
    assert.equal(citesteConfigEgenius({ secret_notificari: CIFRAT_REAL_LUNG }).secret_notificari, CIFRAT_REAL_LUNG);
  });

  test("felurile ingaduite: numai cele cunoscute, in ordinea noastra; nimic cunoscut = `null` (banca n-a spus)", () => {
    const din = (v: unknown) => citesteConfigEgenius({ operatii_ingaduite: v }).operatii_ingaduite;
    assert.deepEqual(din(["AUTHORIZE", "PURCHASE"]), ["PURCHASE", "AUTHORIZE"]);
    assert.deepEqual(din(["PURCHASE"]), ["PURCHASE"]);
    for (const v of [[], ["VERIFY"], "PURCHASE", null, undefined, { 0: "PURCHASE" }]) assert.equal(din(v), null, JSON.stringify(v));
    assert.deepEqual([...OPERATII_EGENIUS], ["PURCHASE", "AUTHORIZE"]);
  });

  test("⚠ configurarea nu are „titlu afisat”: eticheta metodei vine numai din Setari, la Metode de plata", () => {
    assert.ok(!("titlu" in EGENIUS_CONFIG_IMPLICITA) && !("title" in EGENIUS_CONFIG_IMPLICITA));
    assert.equal(EGENIUS_TITLU_IMPLICIT, "Card online (UniCredit eGenius)");
  });

  test("adresele si constantele portii", () => {
    assert.equal(EGENIUS_GAZDA, "https://egenius.unicredit.ro");
    assert.equal(EGENIUS_VERSIUNE_API, "100");
    assert.equal(EGENIUS_SCRIPT_PLATA, "https://egenius.unicredit.ro/static/checkout/checkout.min.js");
    assert.equal(adresaApiEgenius("TESTEDINIO01"), "https://egenius.unicredit.ro/api/rest/version/100/merchant/TESTEDINIO01");
    /* Un ID cu caractere care ar schimba calea nu ajunge niciodata intreg in ea. */
    assert.equal(adresaApiEgenius("a/b?c#d"), "https://egenius.unicredit.ro/api/rest/version/100/merchant/a%2Fb%3Fc%23d");
    assert.equal(MONEDA_EGENIUS, "RON");
    assert.equal(SESIUNE_PLATA_EGENIUS_S, 1800);
    assert.equal(SESIUNE_PLATA_EGENIUS_MS, 1_800_000);
    assert.ok(SESIUNE_PLATA_EGENIUS_S >= 600 && SESIUNE_PLATA_EGENIUS_S <= 1800, "referinta: intre 600 si 1800 de secunde");
  });

  test("⚠ mediul nu e o bifa: il spune numai prefixul TEST al ID-ului", () => {
    assert.equal(mediulEgenius("TESTEDINIO01"), "test");
    assert.equal(mediulEgenius("TEST"), "test");
    assert.equal(mediulEgenius("EDINIO01"), "live");
    assert.equal(mediulEgenius("testEDINIO01"), "live");
    assert.equal(mediulEgenius("EDINIOTEST"), "live");
    assert.equal(mediulEgenius(""), "live");
    assert.equal(mediulEgenius(null as unknown as string), "live");
  });

  test("forma ID-ului si a parolei", () => {
    for (const bun of ["TESTEDINIO01", "a", "A-b_9", "x".repeat(40)]) assert.ok(MERCHANT_ID_EGENIUS_VALID.test(bun), bun);
    for (const rau of ["", "x".repeat(41), "cu spatiu", "a/b", "a.b", "a?b", `m${DIAC[0]}`, "a\nb", "merchant.X"]) assert.ok(!MERCHANT_ID_EGENIUS_VALID.test(rau), rau);
    for (const buna of [PAROLA, "12345678", "x".repeat(128), "a!#$%&()*+,-./:;<=>?@[]^_`{|}~"]) assert.ok(PAROLA_EGENIUS_VALIDA.test(buna), buna);
    for (const rea of ["", "1234567", "x".repeat(129), "cu spatiu aici", `parol${DIAC[0]}1234`, "tab\tin-parola", "rand\nnou-in-ea"]) assert.ok(!PAROLA_EGENIUS_VALIDA.test(rea), rea);
  });

  test("gata de oferit: pornita, cu ID si cu parola", () => {
    assert.equal(egeniusGata(salvata()), true);
    assert.equal(egeniusGata(salvata({ legatura_verificata: false, operatii_ingaduite: null })), true, "datele neverificate se folosesc si ele");
    assert.equal(egeniusGata(salvata({ enabled: false })), false);
    assert.equal(egeniusGata(salvata({ merchant_id: "" })), false);
    assert.equal(egeniusGata(salvata({ merchant_id: "cu spatiu" })), false);
    assert.equal(egeniusGata(salvata({ api_password: "" })), false);
    assert.equal(egeniusGata(salvata({ api_password: "scurta" })), false);
    for (const v of [null, undefined, {}, "x", []]) assert.equal(egeniusGata(v), false);
  });

  test("⚠⚠ datele de acces REFUZATE de banca: metoda nu se mai ofera si banca nu se mai cheama, pana nu sunt scrise din nou", () => {
    const refuzata = salvata({ acces_refuzat_la: "2026-12-07T00:00:00.000Z", acces_refuzat_mesaj: "HTTP 401" });
    assert.equal(egeniusGata(refuzata), false);
    assert.equal(egeniusPoateChema(refuzata), false);
    assert.equal(accesRefuzatEgenius(refuzata), true);
    assert.equal(accesRefuzatEgenius(salvata()), false);
    /* O valoare stricata in camp cade pe partea care NU cheama banca. */
    assert.equal(egeniusGata({ ...salvata(), acces_refuzat_la: "da" }), false);
    assert.equal(egeniusPoateChema({ ...salvata(), acces_refuzat_la: "x" }), false);
  });

  test("⚠⚠ parola NEDECRIPTATA (`enc.v1.…`, citita cu clientul omului): metoda e tot „gata de oferit”, dar banca NU se cheama", () => {
    const necitita = salvata({ api_password: CIFRAT });
    assert.equal(egeniusGata(necitita), true);
    assert.equal(egeniusPoateChema(necitita), false);
    assert.equal(areParolaInClarEgenius(necitita), false);
    assert.equal(areParolaInClarEgenius(salvata()), true);
    assert.equal(egeniusPoateChema(salvata()), true);
    assert.equal(areParolaInClarEgenius({ api_password: "" }), false);
    assert.equal(areParolaInClarEgenius({ api_password: "scurta" }), false);
    /* ⚠ Cu forma reala (rand nou in el, mai lung de 128): tot „gata”, tot fara chemarea bancii. */
    for (const cifrat of [CIFRAT_REAL, CIFRAT_REAL_LUNG]) {
      assert.equal(egeniusGata(salvata({ api_password: cifrat })), true);
      assert.equal(egeniusPoateChema(salvata({ api_password: cifrat })), false);
      assert.equal(areParolaInClarEgenius({ api_password: cifrat }), false);
      assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: cifrat }), null);
    }
  });

  test("numai PREFIXUL `enc.v1.` inseamna „cifrat” (ca in baza, `like 'enc.v1.%'`): in mijlocul unei parole nu conteaza", () => {
    const parola = "Ab1enc.v1.Zz9-lunga";
    const secret = "0123enc.v1.4567-secret";
    assert.equal(areParolaInClarEgenius({ api_password: parola }), true);
    assert.equal(egeniusPoateChema(salvata({ api_password: parola })), true);
    assert.equal(gresealaConfigEgenius(formular({ api_password: parola, secret_notificari: secret })), null);
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: secret }), secret);
  });

  test("⚠ secretul notificarilor: fara comutator, fara secret ori cu el cifrat nu se primeste nicio notificare", () => {
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: SECRET }), SECRET);
    assert.equal(secretulNotificarilorEgenius({ notificari: false, secret_notificari: SECRET }), null);
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: "" }), null);
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: CIFRAT }), null);
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: "scurt" }), null);
    assert.equal(secretulNotificarilorEgenius({ notificari: true, secret_notificari: "cu spatiu in el" }), null);
  });

  test("greselile de forma, in cuvintele comerciantului (cu diacritice)", () => {
    const g = (x: Partial<EgeniusConfigInput>) => gresealaConfigEgenius(formular(x));
    assert.equal(g({}), null, "secretele goale sunt primite: „pastreaza-l pe cel salvat”");
    assert.deepEqual(g({ merchant_id: "" }), { camp: "merchant_id", mesaj: "ID-ul de comerciant este obligatoriu." });
    assert.equal(g({ merchant_id: "cu spatiu" })?.camp, "merchant_id");
    assert.ok(g({ merchant_id: "a/b" })?.mesaj.startsWith("ID-ul de comerciant are numai litere, cifre"));
    assert.equal(g({ merchant_id: "x".repeat(41) })?.camp, "merchant_id");
    assert.equal(g({ api_password: PAROLA }), null);
    assert.equal(g({ secret_notificari: SECRET }), null);
    assert.deepEqual(g({ secret_notificari: CIFRAT }), {
      camp: "secret_notificari", mesaj: "Secretul notificărilor nu poate începe cu „enc.v1.”. Copiază-l din nou din Merchant Administration.",
    });
    assert.equal(g({ secret_notificari: "scurt" })?.camp, "secret_notificari");
    assert.equal(g({ secret_notificari: "cu spatiu in el" })?.camp, "secret_notificari");
    /* Prima greseala e a ID-ului, apoi a parolei, apoi a secretului. */
    assert.equal(g({ merchant_id: "", api_password: "x", secret_notificari: "y" })?.camp, "merchant_id");
    assert.equal(g({ api_password: "x", secret_notificari: "y" })?.camp, "api_password");
  });

  test("⚠ o parola scrisa acum are o forma: altfel nu pleaca la banca, iar mesajul o spune", () => {
    const g = (api_password: string) => gresealaConfigEgenius(formular({ api_password }));
    assert.deepEqual(g(CIFRAT), { camp: "api_password", mesaj: "Parola API nu poate începe cu „enc.v1.”. Copiaz-o din nou din Merchant Administration." });
    assert.deepEqual(g("cu spatiu in ea"), { camp: "api_password", mesaj: "Parola API are un spațiu în ea. Copiaz-o din nou, întreagă. Nu am trimis nimic la bancă." });
    assert.equal(g("tab\tinauntru-lung")?.mesaj, "Parola API are un spațiu în ea. Copiaz-o din nou, întreagă. Nu am trimis nimic la bancă.");
    for (const rea of ["scurta", "x".repeat(129), `parol${DIAC[0]}-lunga-de-tot`]) {
      const r = g(rea);
      assert.equal(r?.camp, "api_password", rea);
      assert.ok(r?.mesaj.endsWith("Nu am trimis nimic la bancă."), rea);
    }
  });

  test("felul tranzactiei, in cuvintele comerciantului", () => {
    assert.deepEqual(ETICHETA_OPERATIE_EGENIUS, { PURCHASE: "încasare directă", AUTHORIZE: "pre-autorizare" });
    assert.equal(
      mesajOperatieNeingaduita("PURCHASE", ["AUTHORIZE"]),
      "Banca spune că acest cont îngăduie numai: pre-autorizare. Ai ales încasare directă. Alege felul îngăduit ori cere băncii să-l deschidă pe celălalt. La pre-autorizare banii se blochează la plată și îi încasezi tu din Merchant Administration; comanda se marchează plătită după ce îi încasezi. Nu am salvat nimic.",
    );
    assert.equal(
      mesajOperatieNeingaduita("AUTHORIZE", ["PURCHASE"]),
      "Banca spune că acest cont îngăduie numai: încasare directă. Ai ales pre-autorizare. Alege felul îngăduit ori cere băncii să-l deschidă pe celălalt. Nu am salvat nimic.",
    );
    /* Lamurirea pre-autorizarii se da numai cand ea e SINGURUL fel ingaduit (altfel omul n-ar fi silit la ea). */
    assert.ok(!mesajOperatieNeingaduita("AUTHORIZE", ["PURCHASE", "AUTHORIZE"]).includes("La pre-autorizare"));
  });
});

describe("se poate intreba banca despre o plata cu datele salvate acum? (`piedicaIntrebariiEgenius`)", () => {
  const plata = { merchant_id: "TESTEDINIO01" };

  test("acelasi cont ca la pornirea platii, cu parola in clar si nerefuzat: se poate", () => {
    assert.equal(piedicaIntrebariiEgenius(salvata(), plata), null);
    assert.equal(piedicaIntrebariiEgenius(salvata({ enabled: false }), plata), null, "o integrare oprita mai poate intreba despre platile ei");
  });

  test("⚠ magazin DECONECTAT (fara configurare ori fara ID): e spus aparte, nu ca „alte date”", () => {
    assert.equal(piedicaIntrebariiEgenius(null, plata), "deconectat");
    assert.equal(piedicaIntrebariiEgenius(salvata({ merchant_id: "" }), plata), "deconectat");
    assert.equal(piedicaIntrebariiEgenius(EGENIUS_CONFIG_IMPLICITA, plata), "deconectat");
  });

  test("alt ID (si cel de test fata de cel real) ori plata fara ID: sunt ALTE date", () => {
    assert.equal(piedicaIntrebariiEgenius(salvata({ merchant_id: "EDINIO01" }), plata), "alte_date");
    assert.equal(piedicaIntrebariiEgenius(salvata({ merchant_id: "testedinio01" }), plata), "alte_date");
    assert.equal(piedicaIntrebariiEgenius(salvata(), { merchant_id: null }), "alte_date");
    assert.equal(piedicaIntrebariiEgenius(salvata(), { merchant_id: "" }), "alte_date");
  });

  test("⚠⚠ datele REFUZATE de banca opresc intrebarea, cu parola buna ori nu", () => {
    assert.equal(piedicaIntrebariiEgenius(salvata({ acces_refuzat_la: "2026-12-07T00:00:00.000Z" }), plata), "acces_refuzat");
    assert.equal(piedicaIntrebariiEgenius(salvata({ acces_refuzat_la: "x", api_password: CIFRAT }), plata), "acces_refuzat");
  });

  test("⚠ parola ramasa cifrata, goala ori cu forma gresita nu se trimite la banca", () => {
    for (const api_password of [CIFRAT, "", "scurta", "cu spatiu in ea"]) {
      assert.equal(piedicaIntrebariiEgenius(salvata({ api_password }), plata), "parola_necitita", api_password);
    }
  });

  test("⚠ intai CONTUL: o plata a altui cont ramane „alte date” si cand datele de acum sunt refuzate ori necitite", () => {
    const alta = { merchant_id: "EDINIO01" };
    assert.equal(piedicaIntrebariiEgenius(salvata({ acces_refuzat_la: "x" }), alta), "alte_date");
    assert.equal(piedicaIntrebariiEgenius(salvata({ api_password: CIFRAT }), alta), "alte_date");
  });
});

describe("⚠⚠ salvarea din panou: o verificare la banca pleaca numai pentru o parola scrisa ACUM", () => {
  test("numai comutatoarele: nimic nu pleaca la banca, iar peticul NU atinge datele de acces, versiunea ori intrerupatorul", () => {
    assert.deepEqual(planulSalvariiEgenius(salvata(), formular({ enabled: false, operatie: "AUTHORIZE" })), {
      fel: "comutatoare", petic: { enabled: false, operatie: "AUTHORIZE", notificari: false }, ramaneOprita: false,
    });
    const p = planulSalvariiEgenius(salvata(), formular());
    assert.equal(p.fel, "comutatoare");
    if (p.fel !== "comutatoare") return;
    for (const camp of ["merchant_id", "api_password", "versiune_acces", "acces_refuzat_la", "acces_refuzat_mesaj", "legatura_verificata", "operatii_ingaduite", "secret_notificari"]) {
      assert.ok(!(camp in p.petic), `${camp} nu are ce cauta intr-o salvare de comutatoare`);
    }
  });

  test("⚠⚠ datele sunt refuzate si omul apasa „Salveaza” fara sa scrie parola: NU se retrimite parola salvata; platile raman oprite", () => {
    const p = planulSalvariiEgenius(salvata({ acces_refuzat_la: "2026-12-07T00:00:00.000Z" }), formular());
    assert.deepEqual(p, { fel: "comutatoare", petic: { enabled: true, operatie: "PURCHASE", notificari: false }, ramaneOprita: true });
  });

  test("parola scrisa acum: se verifica la banca inaintea oricarei scrieri; campurile se curata ca la citire", () => {
    const p = planulSalvariiEgenius(salvata(), { enabled: true, merchant_id: "  TESTEDINIO01 ", api_password: ` ${PAROLA} `, operatie: "AUTHORIZE", notificari: false, secret_notificari: "" });
    assert.deepEqual(p, {
      fel: "verifica", contNou: false,
      date: { enabled: true, merchant_id: "TESTEDINIO01", api_password: PAROLA, operatie: "AUTHORIZE", notificari: false, secret_notificari: "" },
    });
  });

  test("o parola scrisa se verifica MEREU, si cand e chiar cea salvata ori cand datele sunt refuzate", () => {
    assert.equal(planulSalvariiEgenius(salvata(), formular({ api_password: PAROLA })).fel, "verifica");
    assert.equal(planulSalvariiEgenius(salvata({ acces_refuzat_la: "x" }), formular({ api_password: PAROLA })).fel, "verifica");
    assert.equal(planulSalvariiEgenius(EGENIUS_CONFIG_IMPLICITA, formular({ api_password: PAROLA })).fel, "verifica");
  });

  test("⚠ `contNou`: ID-ul scris e altul decat cel salvat, ori nu era niciunul salvat", () => {
    const cont = (vechea: EgeniusConfig, merchant_id: string) => {
      const p = planulSalvariiEgenius(vechea, formular({ merchant_id, api_password: PAROLA }));
      return p.fel === "verifica" ? p.contNou : null;
    };
    assert.equal(cont(salvata(), "TESTEDINIO01"), false);
    assert.equal(cont(salvata(), "EDINIO01"), true);
    assert.equal(cont(salvata(), "testedinio01"), true);
    assert.equal(cont(EGENIUS_CONFIG_IMPLICITA, "TESTEDINIO01"), true);
  });

  test("⚠⚠ alt ID cere si parola lui: parola unui cont nu se trimite pentru altul", () => {
    const p = planulSalvariiEgenius(salvata(), formular({ merchant_id: "EDINIO01" }));
    assert.deepEqual(p, {
      fel: "gresit", camp: "api_password",
      mesaj: "Ai schimbat ID-ul de comerciant: scrie și parola lui API. ID-ul de test și cel real sunt conturi diferite, fiecare cu parola lui.",
    });
  });

  test("fara parola salvata si fara parola scrisa: nu se salveaza", () => {
    assert.deepEqual(planulSalvariiEgenius(EGENIUS_CONFIG_IMPLICITA, formular()), { fel: "gresit", camp: "api_password", mesaj: "Parola API este obligatorie." });
    assert.deepEqual(planulSalvariiEgenius(salvata({ api_password: "" }), formular()), { fel: "gresit", camp: "api_password", mesaj: "Parola API este obligatorie." });
  });

  test("⚠ parola salvata a ajuns NEDECRIPTATA la server: integrarea nu se poate porni fara parola scrisa din nou", () => {
    assert.deepEqual(planulSalvariiEgenius(salvata({ api_password: CIFRAT }), formular()), {
      fel: "gresit", camp: "api_password", mesaj: "Parola salvată nu se mai poate citi. Scrie din nou parola API.",
    });
    /* Oprirea integrarii nu cere parola. */
    assert.equal(planulSalvariiEgenius(salvata({ api_password: CIFRAT }), formular({ enabled: false })).fel, "comutatoare");
  });

  test("o parola scrisa care arata ca un text cifrat nu se primeste (baza n-ar mai cifra-o)", () => {
    const p = planulSalvariiEgenius(salvata(), formular({ api_password: CIFRAT }));
    assert.equal(p.fel, "gresit");
    if (p.fel === "gresit") assert.equal(p.camp, "api_password");
  });

  test("greselile de forma opresc salvarea inaintea oricarei verificari; un formular strain nu arunca", () => {
    for (const v of [null, undefined, "", 5, [], "text"]) {
      const p = planulSalvariiEgenius(salvata(), v);
      assert.equal(p.fel, "gresit", JSON.stringify(v));
    }
    assert.deepEqual(planulSalvariiEgenius(salvata(), { ...formular(), merchant_id: "" }), { fel: "gresit", camp: "merchant_id", mesaj: "ID-ul de comerciant este obligatoriu." });
    assert.equal(planulSalvariiEgenius(salvata(), formular({ api_password: "scurta" })).fel, "gresit");
  });

  test("⚠ felul platii se alege limpede: fara el (ori cu altceva) nu se salveaza si nu se presupune incasarea directa", () => {
    for (const operatie of [undefined, "", "VERIFY", "purchase", null, 1]) {
      const p = planulSalvariiEgenius(salvata(), { ...formular(), operatie });
      assert.deepEqual(p, { fel: "gresit", camp: "operatie", mesaj: "Alege felul plății: încasare directă ori pre-autorizare." }, String(operatie));
    }
  });

  test("⚠ un fel pe care banca a spus ca nu il ingaduie contului nu se salveaza nici la o salvare de comutatoare", () => {
    const numaiBlocare = salvata({ operatii_ingaduite: ["AUTHORIZE"] });
    const p = planulSalvariiEgenius(numaiBlocare, formular({ operatie: "PURCHASE" }));
    assert.deepEqual(p, { fel: "gresit", camp: "operatie", mesaj: mesajOperatieNeingaduita("PURCHASE", ["AUTHORIZE"]) });
    assert.equal(planulSalvariiEgenius(numaiBlocare, formular({ operatie: "AUTHORIZE" })).fel, "comutatoare");
    /* Banca n-a spus felurile: alegerea omului trece. */
    assert.equal(planulSalvariiEgenius(salvata({ operatii_ingaduite: null }), formular({ operatie: "AUTHORIZE" })).fel, "comutatoare");
  });

  test("⚠ formularul nu poate scrie bifa, versiunea, felurile ingaduite ori intrerupatorul: campurile astea se ignora", () => {
    const strain = {
      ...formular(), legatura_verificata: true, versiune_acces: "a-mea", acces_refuzat_la: "", acces_refuzat_mesaj: "", operatii_ingaduite: ["PURCHASE"],
    };
    const refuzata = salvata({ acces_refuzat_la: "2026-12-07T00:00:00.000Z", operatii_ingaduite: ["AUTHORIZE"] });
    const p = planulSalvariiEgenius(refuzata, { ...strain, operatie: "AUTHORIZE" });
    assert.deepEqual(p, { fel: "comutatoare", petic: { enabled: true, operatie: "AUTHORIZE", notificari: false }, ramaneOprita: true });
    const v = planulSalvariiEgenius(refuzata, { ...strain, api_password: PAROLA });
    assert.equal(v.fel, "verifica");
    if (v.fel === "verifica") assert.deepEqual(Object.keys(v.date).sort(), ["api_password", "enabled", "merchant_id", "notificari", "operatie", "secret_notificari"]);
  });

  test("⚠ notificarile se pornesc numai cu secret: scris acum, ori deja salvat pentru ACELASI cont", () => {
    const fara = { fel: "gresit", camp: "secret_notificari", mesaj: "Ca să primești notificările băncii, scrie secretul lor: îl găsești în Merchant Administration, la Notificări Webhook, după ce le pornești acolo." };
    assert.deepEqual(planulSalvariiEgenius(salvata(), formular({ notificari: true })), fara);
    assert.deepEqual(planulSalvariiEgenius(salvata(), formular({ notificari: true, secret_notificari: SECRET })), {
      fel: "comutatoare", petic: { enabled: true, operatie: "PURCHASE", notificari: true, secret_notificari: SECRET }, ramaneOprita: false,
    });
    assert.deepEqual(planulSalvariiEgenius(salvata({ secret_notificari: SECRET }), formular({ notificari: true })), {
      fel: "comutatoare", petic: { enabled: true, operatie: "PURCHASE", notificari: true }, ramaneOprita: false,
    });
    /* Secretul salvat e al contului vechi: pentru alt ID nu se mosteneste. */
    assert.deepEqual(planulSalvariiEgenius(salvata({ secret_notificari: SECRET }), formular({ merchant_id: "EDINIO01", api_password: PAROLA, notificari: true })), fara);
    assert.equal(planulSalvariiEgenius(salvata({ secret_notificari: SECRET }), formular({ merchant_id: "EDINIO01", api_password: PAROLA, notificari: true, secret_notificari: SECRET })).fel, "verifica");
    /* Oprirea notificarilor nu cere nimic si nu sterge secretul salvat. */
    const oprite = planulSalvariiEgenius(salvata({ notificari: true, secret_notificari: SECRET }), formular({ notificari: false }));
    assert.deepEqual(oprite, { fel: "comutatoare", petic: { enabled: true, operatie: "PURCHASE", notificari: false }, ramaneOprita: false });
  });
});

describe("dupa verificarea la banca a datelor scrise acum (`urmareaVerificariiEgenius`)", () => {
  const date = formular({ api_password: PAROLA });

  test("banca le-a primit: datele noi, verificate, cu versiune noua, cu intrerupatorul sters si cu felurile ingaduite", () => {
    assert.deepEqual(urmareaVerificariiEgenius(date, { fel: "buna", operatii: ["PURCHASE", "AUTHORIZE"] }, "v2", false), {
      fel: "scrie", verificata: true,
      petic: {
        enabled: true, merchant_id: "TESTEDINIO01", api_password: PAROLA, operatie: "PURCHASE", notificari: false,
        operatii_ingaduite: ["PURCHASE", "AUTHORIZE"], legatura_verificata: true, versiune_acces: "v2", acces_refuzat_la: "", acces_refuzat_mesaj: "",
      },
    });
  });

  test("banca le-a primit fara sa spuna felurile: se scriu, cu felurile nestiute (`null`, nu cele ale contului vechi)", () => {
    const r = urmareaVerificariiEgenius(date, { fel: "buna", operatii: null }, "v2", false);
    assert.equal(r.fel, "scrie");
    if (r.fel !== "scrie") return;
    assert.equal(r.verificata, true);
    assert.equal(r.petic.operatii_ingaduite, null);
    assert.ok("operatii_ingaduite" in r.petic, "se scrie `null`, ca sa stearga ce stiam despre contul vechi");
  });

  test("⚠⚠ banca le-a REFUZAT: nu se scrie nimic", () => {
    assert.deepEqual(urmareaVerificariiEgenius(date, { fel: "credentiale" }, "v2", false), { fel: "nimic", motiv: "refuzate" });
    assert.deepEqual(urmareaVerificariiEgenius(date, { fel: "credentiale" }, "v2", true), { fel: "nimic", motiv: "refuzate" });
  });

  test("⚠ banca le-a primit, dar felul ales nu e ingaduit contului: nu se scrie nimic, omul alege", () => {
    assert.deepEqual(urmareaVerificariiEgenius(date, { fel: "buna", operatii: ["AUTHORIZE"] }, "v2", false), {
      fel: "nimic", motiv: "neingaduita", mesaj: mesajOperatieNeingaduita("PURCHASE", ["AUTHORIZE"]),
    });
    assert.equal(urmareaVerificariiEgenius({ ...date, operatie: "AUTHORIZE" }, { fel: "buna", operatii: ["AUTHORIZE"] }, "v2", false).fel, "scrie");
    assert.equal(urmareaVerificariiEgenius({ ...date, operatie: "AUTHORIZE" }, { fel: "buna", operatii: ["PURCHASE"] }, "v2", false).fel, "nimic");
  });

  test("banca n-a raspuns limpede: datele se scriu NEverificate, cu versiune noua si cu intrerupatorul sters", () => {
    assert.deepEqual(urmareaVerificariiEgenius(date, { fel: "necunoscut" }, "v3", false), {
      fel: "scrie", verificata: false,
      petic: {
        enabled: true, merchant_id: "TESTEDINIO01", api_password: PAROLA, operatie: "PURCHASE", notificari: false,
        operatii_ingaduite: null, legatura_verificata: false, versiune_acces: "v3", acces_refuzat_la: "", acces_refuzat_mesaj: "",
      },
    });
  });

  test("⚠ secretul notificarilor: cel scris acum se scrie; la un ID NOU cel vechi se STERGE (`null`); altfel ramane neatins", () => {
    const cuSecret = urmareaVerificariiEgenius({ ...date, notificari: true, secret_notificari: SECRET }, { fel: "buna", operatii: null }, "v2", true);
    assert.equal(cuSecret.fel === "scrie" ? cuSecret.petic.secret_notificari : "?", SECRET);
    const contNou = urmareaVerificariiEgenius(date, { fel: "buna", operatii: null }, "v2", true);
    assert.equal(contNou.fel === "scrie" ? contNou.petic.secret_notificari : "?", null);
    assert.ok(contNou.fel === "scrie" && "secret_notificari" in contNou.petic);
    const acelasi = urmareaVerificariiEgenius(date, { fel: "buna", operatii: null }, "v2", false);
    assert.ok(acelasi.fel === "scrie" && !("secret_notificari" in acelasi.petic), "acelasi cont: secretul salvat nu se atinge");
    /* Si la „nu stim”: contul nou nu mosteneste secretul celui vechi. */
    const nestiut = urmareaVerificariiEgenius(date, { fel: "necunoscut" }, "v2", true);
    assert.equal(nestiut.fel === "scrie" ? nestiut.petic.secret_notificari : "?", null);
  });
});

describe("textele trimise bancii", () => {
  test("numele magazinului: ASCII, cel mult 40 de caractere, niciodata gol", () => {
    assert.equal(numeleMagazinuluiEgenius("Casa Lumen"), "Casa Lumen");
    assert.equal(numeleMagazinuluiEgenius(`Pr${DIAC[0]}v${DIAC[0]}lia cu ${DIAC[3]}i ${DIAC[4]}`), "Pravalia cu si t");
    assert.equal(numeleMagazinuluiEgenius(""), "Magazin");
    assert.equal(numeleMagazinuluiEgenius("   "), "Magazin");
    assert.equal(numeleMagazinuluiEgenius("日本"), "Magazin");
    assert.equal(numeleMagazinuluiEgenius("x".repeat(60)).length, 40);
    assert.equal(numeleMagazinuluiEgenius(`${"x".repeat(39)} y`), "x".repeat(39));
    assert.equal(numeleMagazinuluiEgenius('Magazin "Ghilimele" <b>\\ si\nrand'), "Magazin Ghilimele b si rand");
    assert.equal(numeleMagazinuluiEgenius(null as unknown as string), "Magazin");
  });

  test("descrierea: „Comanda <numar> - <magazin>”, fara diacritice, cel mult 127 de caractere, fara date personale", () => {
    assert.equal(descriereaPlatiiEgenius("#0123", "Casa Lumen"), "Comanda 0123 - Casa Lumen");
    assert.equal(descriereaPlatiiEgenius("0123", ""), "Comanda 0123");
    assert.equal(descriereaPlatiiEgenius("", "Casa Lumen"), "Comanda fara numar - Casa Lumen");
    assert.equal(descriereaPlatiiEgenius(`#C${DIAC[0]}-7`, `Pr${DIAC[0]}v${DIAC[0]}lie`), "Comanda Ca-7 - Pravalie");
    assert.ok(descriereaPlatiiEgenius("x".repeat(80), "y".repeat(80)).length <= 127);
    assert.ok(/^[\x20-\x7E]*$/.test(descriereaPlatiiEgenius("#0123\n", `A "B" <c> ${DIAC}`)));
  });

  test("referinta comenzii: numarul fara „#”, cel mult 40 de caractere", () => {
    assert.equal(referintaComenziiEgenius("#0123"), "0123");
    assert.equal(referintaComenziiEgenius("0123"), "0123");
    assert.equal(referintaComenziiEgenius(""), "");
    assert.equal(referintaComenziiEgenius("#"), "");
    assert.equal(referintaComenziiEgenius("x".repeat(60)).length, 40);
    assert.equal(referintaComenziiEgenius(null as unknown as string), "");
  });

  test("suma: bani -> sir zecimal cu doua zecimale", () => {
    const cazuri: Array<[number, string]> = [[2413, "24.13"], [10231, "102.31"], [100, "1.00"], [1, "0.01"], [5, "0.05"], [10, "0.10"], [123456789, "1234567.89"], [2400, "24.00"]];
    for (const [bani, text] of cazuri) assert.equal(sumaZecimalaEgenius(bani), text);
  });

  test("⚠ o suma gresita nu pleaca la banca", () => {
    for (const rea of [0, -1, 24.13, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "2413" as unknown as number, null as unknown as number]) {
      assert.throws(() => sumaZecimalaEgenius(rea), /intreg pozitiv/, String(rea));
    }
  });
});

describe("adresele noastre date bancii", () => {
  test("adresa de intoarcere e https si fara parametri (banca isi adauga singura `resultIndicator`)", () => {
    assert.equal(adresaDeIntoarcereBunaEgenius(`https://www.edinio.com/api/egenius/intoarcere/${ID}`), true);
    for (const rea of [
      `http://www.edinio.com/api/egenius/intoarcere/${ID}`, `https://www.edinio.com/api/egenius/intoarcere/${ID}?x=1`,
      `https://www.edinio.com/api/egenius/intoarcere/${ID}#f`, "https://", "", "www.edinio.com/x", `https://www.edinio.com/a b`, "javascript:alert(1)",
    ]) assert.equal(adresaDeIntoarcereBunaEgenius(rea), false, rea);
  });

  test("⚠⚠ masina proprie pe http trece NUMAI cu ingaduinta de dezvoltare; alta gazda pe http, niciodata", () => {
    const locale = [
      `http://localhost:3010/api/egenius/intoarcere/${ID}`, `http://127.0.0.1:3010/api/egenius/intoarcere/${ID}`, `http://[::1]:3010/x`,
      "http://casa-lumen.localhost:3010/x", "http://localhost/x",
    ];
    for (const a of locale) {
      assert.equal(adresaDeIntoarcereBunaEgenius(a), false, a);
      assert.equal(adresaDeIntoarcereBunaEgenius(a, false), false, a);
      assert.equal(adresaDeIntoarcereBunaEgenius(a, true), true, a);
    }
    for (const a of [
      `http://www.edinio.com/api/egenius/intoarcere/${ID}`, "http://localhost.rau.ro/x", "http://192.168.1.10:3010/x", "http://localhost:3010/x?y=1",
      "http://localhost:3010", "http://rau.ro/localhost/x", "http://localhost@rau.ro/x", "http://127.0.0.1.rau.ro/x", "ftp://localhost/x",
    ]) assert.equal(adresaDeIntoarcereBunaEgenius(a, true), false, a);
    /* https ramane bun cu ori fara ingaduinta. */
    assert.equal(adresaDeIntoarcereBunaEgenius("https://www.edinio.com/x", true), true);
  });

  test("⚠ adresa de notificare se da bancii numai pe https: nici pe masina proprie nu pleaca pe http", () => {
    assert.equal(adresaDeNotificareBunaEgenius(`https://www.edinio.com/api/egenius/notificare/${ID}`), true);
    for (const rea of [`http://localhost:3010/api/egenius/notificare/${ID}`, `http://www.edinio.com/x`, "https://www.edinio.com/x?y=1", ""]) {
      assert.equal(adresaDeNotificareBunaEgenius(rea), false, rea);
    }
  });

  test("⚠ adresa INCEPE cu https: un „https://” aflat mai incolo in sir nu o face buna", () => {
    for (const rea of [
      `http://www.edinio.com/https://www.edinio.com/api/egenius/intoarcere/${ID}`, "javascript:https://www.edinio.com/x",
      " https://www.edinio.com/x", "xhttps://www.edinio.com/x", "data:text/html,https://www.edinio.com/x",
    ]) {
      assert.equal(adresaDeIntoarcereBunaEgenius(rea), false, rea);
      assert.equal(adresaDeIntoarcereBunaEgenius(rea, true), false, rea);
      assert.equal(adresaDeNotificareBunaEgenius(rea), false, rea);
    }
  });
});

describe("cererea de pornire (`INITIATE_CHECKOUT`)", () => {
  const date = (x: Partial<DateInitiere> = {}): DateInitiere => ({
    operatie: "PURCHASE", sumaBani: 2413, adresaIntoarcere: `https://www.edinio.com/api/egenius/intoarcere/${ID}`, adresaNotificare: null,
    numarComanda: "#0123", numeMagazin: "Casa Lumen", idPlata: ID, ...x,
  });

  test("campurile, exact: suma ca sir zecimal, lei, cele trei adrese aceleasi, durata ca numar", () => {
    assert.deepEqual(corpulInitieriiEgenius(date()), {
      apiOperation: "INITIATE_CHECKOUT",
      interaction: {
        operation: "PURCHASE",
        merchant: { name: "Casa Lumen" },
        returnUrl: `https://www.edinio.com/api/egenius/intoarcere/${ID}`,
        cancelUrl: `https://www.edinio.com/api/egenius/intoarcere/${ID}`,
        timeoutUrl: `https://www.edinio.com/api/egenius/intoarcere/${ID}`,
        timeout: 1800,
        displayControl: { billingAddress: "HIDE", customerEmail: "HIDE" },
      },
      order: { id: ID, amount: "24.13", currency: "RON", description: "Comanda 0123 - Casa Lumen", reference: "0123" },
    });
    assert.equal(corpulInitieriiEgenius(date({ operatie: "AUTHORIZE" })).interaction.operation, "AUTHORIZE");
  });

  test("⚠ nimic in plus: fara limba, fara date personale, fara adresa de notificare cand magazinul nu primeste notificari", () => {
    const corp = corpulInitieriiEgenius(date());
    assert.deepEqual(Object.keys(corp).sort(), ["apiOperation", "interaction", "order"]);
    assert.deepEqual(Object.keys(corp.interaction).sort(), ["cancelUrl", "displayControl", "merchant", "operation", "returnUrl", "timeout", "timeoutUrl"]);
    assert.deepEqual(Object.keys(corp.order).sort(), ["amount", "currency", "description", "id", "reference"]);
    /* Singurele chei din tot corpul: nimic despre cumparator, nicio limba, nicio adresa de notificare. */
    const chei = new Set<string>();
    const aduna = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      for (const [k, x] of Object.entries(v)) { chei.add(k); aduna(x); }
    };
    aduna(corp);
    assert.deepEqual([...chei].sort(), [
      "amount", "apiOperation", "billingAddress", "cancelUrl", "currency", "customerEmail", "description", "displayControl", "id", "interaction",
      "merchant", "name", "operation", "order", "reference", "returnUrl", "timeout", "timeoutUrl",
    ]);
    assert.deepEqual(corp.interaction.displayControl, { billingAddress: "HIDE", customerEmail: "HIDE" }, "datele cumparatorului nu se cer pe pagina bancii");
  });

  test("adresa de notificare pleaca numai cand e data, si numai pe https", () => {
    const cu = corpulInitieriiEgenius(date({ adresaNotificare: `https://www.edinio.com/api/egenius/notificare/${ID}` }));
    assert.equal(cu.order.notificationUrl, `https://www.edinio.com/api/egenius/notificare/${ID}`);
    assert.throws(() => corpulInitieriiEgenius(date({ adresaNotificare: `http://localhost:3010/api/egenius/notificare/${ID}` })), /notificare/);
    assert.throws(() => corpulInitieriiEgenius(date({ adresaNotificare: "" })), /notificare/);
    /* Nici cu ingaduinta de dezvoltare pentru intoarcere. */
    assert.throws(() => corpulInitieriiEgenius(date({ adresaNotificare: "http://localhost:3010/x", ingaduieIntoarcereaLocala: true })), /notificare/);
  });

  test("fara numar de comanda nu pleaca o referinta goala", () => {
    const corp = corpulInitieriiEgenius(date({ numarComanda: "" }));
    assert.ok(!("reference" in corp.order));
    assert.equal(corp.order.description, "Comanda fara numar - Casa Lumen");
  });

  test("⚠ o cerere stricata nu pleaca: suma, id-ul platii, felul tranzactiei, adresa de intoarcere", () => {
    assert.throws(() => corpulInitieriiEgenius(date({ sumaBani: 0 })), /intreg pozitiv/);
    assert.throws(() => corpulInitieriiEgenius(date({ sumaBani: 24.13 })), /intreg pozitiv/);
    for (const idPlata of ["", "0123", ID.toUpperCase(), `${ID}x`, ID.replace(/-/g, "")]) {
      assert.throws(() => corpulInitieriiEgenius(date({ idPlata })), /UUID/, idPlata);
    }
    for (const operatie of ["VERIFY", "NONE", "purchase", ""]) {
      assert.throws(() => corpulInitieriiEgenius(date({ operatie: operatie as DateInitiere["operatie"] })), /Felul tranzactiei/, operatie);
    }
    assert.throws(() => corpulInitieriiEgenius(date({ adresaIntoarcere: `http://www.edinio.com/api/egenius/intoarcere/${ID}` })), /intoarcere/);
    assert.throws(() => corpulInitieriiEgenius(date({ adresaIntoarcere: `http://localhost:3010/api/egenius/intoarcere/${ID}` })), /intoarcere/);
  });

  test("in dezvoltare, adresa de intoarcere poate fi pe masina proprie", () => {
    const corp = corpulInitieriiEgenius(date({ adresaIntoarcere: `http://localhost:3010/api/egenius/intoarcere/${ID}`, ingaduieIntoarcereaLocala: true }));
    assert.equal(corp.interaction.returnUrl, `http://localhost:3010/api/egenius/intoarcere/${ID}`);
    assert.equal(corp.interaction.cancelUrl, corp.interaction.returnUrl);
    assert.equal(corp.interaction.timeoutUrl, corp.interaction.returnUrl);
  });

  test("ingaduinta de dezvoltare se da numai cu `true`, nu cu o valoare care doar pare adevarata", () => {
    const locala = `http://localhost:3010/api/egenius/intoarcere/${ID}`;
    for (const v of ["da", "false", 1, {}]) {
      assert.throws(
        () => corpulInitieriiEgenius(date({ adresaIntoarcere: locala, ingaduieIntoarcereaLocala: v as unknown as boolean })),
        /intoarcere/, JSON.stringify(v),
      );
    }
  });

  test("numele si descrierea pleaca in ASCII (restrictia ISO-8859-1 a procesatorului)", () => {
    const corp = corpulInitieriiEgenius(date({ numeMagazin: `Pr${DIAC[0]}v${DIAC[0]}lia ${DIAC[3]}i ${DIAC[4]}ara "X"`, numarComanda: `#${DIAC[1]}-9` }));
    assert.equal(corp.interaction.merchant.name, "Pravalia si tara X");
    assert.equal(corp.order.description, "Comanda a-9 - Pravalia si tara X");
    assert.equal(corp.order.reference, "a-9");
    assert.ok(/^[\x20-\x7E]*$/.test(JSON.stringify(corp)));
  });
});

describe("rambursarea", () => {
  test("id-ul tranzactiei: cel mai mare numar pus de NOI pe comanda, plus unu", () => {
    assert.equal(PREFIX_RAMBURSARE_EGENIUS, "edn-r-");
    assert.equal(idTranzactieiDeRambursare([]), "edn-r-1");
    assert.equal(idTranzactieiDeRambursare(["1"]), "edn-r-1");
    assert.equal(idTranzactieiDeRambursare(["1", "edn-r-1"]), "edn-r-2");
    assert.equal(idTranzactieiDeRambursare(["edn-r-3", "1", "edn-r-1"]), "edn-r-4");
    assert.equal(idTranzactieiDeRambursare(["edn-r-9"]), "edn-r-10");
    assert.equal(idTranzactieiDeRambursare(["edn-r-9998"]), "edn-r-9999");
  });

  test("⚠ rambursarile din portalul bancii si id-urile cu alta forma nu schimba numaratoarea", () => {
    const straine = ["2", "refund-7", "EDN-R-5", "edn-r-", "edn-r-0", "edn-r-05", "edn-r-12345", "edn-r-2x", "x-edn-r-8", " edn-r-6", "edn-r-1.5", ""];
    assert.equal(idTranzactieiDeRambursare(straine), "edn-r-1");
    assert.equal(idTranzactieiDeRambursare([...straine, "edn-r-2"]), "edn-r-3");
    assert.equal(idTranzactieiDeRambursare([null, undefined, 5] as unknown as string[]), "edn-r-1");
  });

  test("⚠ aceeasi lista da acelasi id: o cerere reluata dupa un raspuns pierdut pleaca sub ACELASI id", () => {
    const vazute = ["1", "edn-r-1"];
    assert.equal(idTranzactieiDeRambursare(vazute), idTranzactieiDeRambursare([...vazute]));
  });

  test("numaratoarea are un capat: dupa 9999 nu se mai nascoceste un id", () => {
    assert.throws(() => idTranzactieiDeRambursare(["edn-r-9999"]), /Prea multe/);
  });

  test("corpul: `REFUND`, suma ca sir zecimal, lei; o suma gresita nu pleaca", () => {
    assert.deepEqual(corpulRambursariiEgenius(2413), { apiOperation: "REFUND", transaction: { amount: "24.13", currency: "RON" } });
    assert.deepEqual(corpulRambursariiEgenius(500), { apiOperation: "REFUND", transaction: { amount: "5.00", currency: "RON" } });
    for (const rea of [0, -5, 1.5, Number.NaN]) assert.throws(() => corpulRambursariiEgenius(rea), /intreg pozitiv/);
  });
});
