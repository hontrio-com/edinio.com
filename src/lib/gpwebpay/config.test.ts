import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { certificatDeProba, perecheDeProba } from "./chei-de-proba";
import {
  GPWEBPAY_CONFIG_IMPLICITA, LUNGIME_MAXIMA_PEM_GP, MESAJ_CHEIE_GPE, areCheiaInClarGp, citesteConfigGpwebpay,
  formaCheiiGpe, gpwebpayGata, gpwebpayPoateSemna, gresealaConfigGpwebpay, piedicaIntrebariiGp,
} from "./config";
import { citesteCheiaPublicaGpe, deschideCheiaPrivataGp } from "./semnatura";

/*
 * ═══ REGULILE PURE ALE CONFIGURARII BCR GP WEBPAY ═══
 *
 * `config.ts` il citeste si BROWSERUL (prin `lib/payment-methods.ts`: formularul de comanda, setarile, pagina comenzii),
 * deci nu are voie sa importe nimic din `node:`. Forma certificatului GPE se citeste aici fara criptografie; cheia din
 * el, pe server. Probele de aici tin cele doua in pas: tot ce primeste serverul e „ok” si in browser.
 *
 * Cheile sunt facute la rulare (`chei-de-proba.ts`); niciuna nu e a GPE ori a unui magazin.
 */

const PAROLA = "Parola-de-proba_3x";
const MAGAZINUL = perecheDeProba({ parola: PAROLA });
const GPE = perecheDeProba();
const CERT = certificatDeProba(GPE.privata, GPE.publica, { cn: "GPE de proba" });
const GPE_MARE = perecheDeProba({ biti: 4096 });
const CERT_MARE = certificatDeProba(GPE_MARE.privata, GPE_MARE.publica, { cn: "GPE de proba, 4096" });
const GPE_MIC = perecheDeProba({ biti: 1024 });
const CERT_MIC = certificatDeProba(GPE_MIC.privata, GPE_MIC.publica, { cn: "GPE de proba, 1024" });
const corpul = (pem: string) => pem.replace(/-----(BEGIN|END) [A-Z ]+-----/g, "").trim();
const NU_RECUNOSC = "Nu recunosc cheia privată. Lipește tot conținutul fișierului gpwebpay-pvk.key, de la „-----BEGIN” până la „-----END ...-----”.";
/**
 * Forma ADEVARATA a unui secret cifrat de `privat.cripteaza` (masurata pe baza DEMO, 08.12.2026): `enc.v1.` si
 * base64 rupt pe randuri de 76 de semne. `cifrat(100)` = parola de 18 semne ASCII (108 semne); `cifrat(592)` = parola
 * de 128 de semne de trei octeti (606 semne), cea mai lunga.
 */
const cifrat = (semne: number) => `enc.v1.${("A".repeat(semne).match(/.{1,76}/g) ?? []).join("\n")}`;

const CFG = {
  enabled: true,
  sandbox: true,
  merchant_number: "9876543210",
  cheie_privata: MAGAZINUL.pemCriptat,
  parola_cheii: PAROLA,
  cheie_publica_gpe: CERT,
  serviciu_web: "da",
  legatura_verificata: true,
  versiune_chei: "v-1",
  chei_refuzate_la: "",
  chei_refuzate_mesaj: "",
};

describe("config.ts e pur (il citeste si browserul)", () => {
  test("⚠⚠ nu importa nimic: nici `node:`, nici `semnatura.ts`, nici alt modul", () => {
    const text = readFileSync(new URL("./config.ts", import.meta.url), "utf8");
    assert.deepEqual(text.split("\n").filter((r) => /^\s*import\b|\brequire\(|\bimport\(/.test(r)), []);
  });
});

describe("forma certificatului GPE (`formaCheiiGpe`) tine pasul cu cititorul de pe server (`citesteCheiaPublicaGpe`)", () => {
  const BUNE: [string, string][] = [
    ["certificat PEM", CERT],
    ["certificat PEM cu randuri CRLF", CERT.replace(/\n/g, "\r\n")],
    ["certificat PEM cu spatii in jur", `\n\n   ${CERT}   \n`],
    ["certificat PEM cu randuri inainte (exportat cu atribute)", `Bag Attributes\n    friendlyName: gpe\nsubject=CN = GPE de proba\n${CERT}`],
    ["certificat de 4096 de biti", CERT_MARE],
    ["cheie publica PEM (SPKI)", GPE.publica.export({ type: "spki", format: "pem" }).toString()],
    ["cheie publica RSA PEM (PKCS#1)", GPE.publica.export({ type: "pkcs1", format: "pem" }).toString()],
    ["DER in base64, pe randuri", corpul(CERT)],
    ["DER in base64, pe un rand", corpul(CERT).replace(/\s+/g, "")],
  ];
  for (const [nume, text] of BUNE) {
    test(`primit de server, „ok” si in browser: ${nume}`, () => {
      assert.equal(citesteCheiaPublicaGpe(text).ok, true, "proba insasi: serverul trebuie sa-l primeasca");
      assert.equal(formaCheiiGpe(text), "ok");
      assert.equal(gpwebpayGata({ ...CFG, cheie_publica_gpe: text }), true);
    });
  }

  test("ce respinge si forma: gol, o cheie privata, text oarecare, base64 prea scurt, prea lung", () => {
    const cazuri: [string, ReturnType<typeof formaCheiiGpe>][] = [
      ["", "lipsa"],
      ["   \n  ", "lipsa"],
      [MAGAZINUL.pemCriptat, "privata"],
      [MAGAZINUL.pemClar, "privata"],
      [MAGAZINUL.privata.export({ type: "pkcs1", format: "pem" }).toString(), "privata"],
      ["nu e un certificat", "format"],
      ["QUJD", "format"],
      ["QUJD".repeat(99), "format"],
      /* Gasite la proba mutatiilor (08.12.2026): base64 numai strict. */
      ["!".repeat(400), "format"],
      [`${"QUJD".repeat(60)}=${"QUJD".repeat(60)}`, "format"],
      [`${"QUJD".repeat(100)}Q`, "format"],
      ["A".repeat(LUNGIME_MAXIMA_PEM_GP + 1), "format"],
      [`-----BEGIN CERTIFICATE-----\n${"QUJD".repeat(3100)}\n-----END CERTIFICATE-----`, "format"],
    ];
    for (const [text, forma] of cazuri) {
      assert.equal(formaCheiiGpe(text), forma, text.slice(0, 40));
      const server = citesteCheiaPublicaGpe(text);
      assert.equal(server.ok, false, text.slice(0, 40));
      if (!server.ok && forma !== "format") assert.equal(server.motiv, forma);
      assert.equal(gpwebpayGata({ ...CFG, cheie_publica_gpe: text }), false);
    }
  });

  test("forma buna, cheia nu: numai serverul o vede (salvarea o opreste; aici „ok”)", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString();
    const cazuri: [string, "tip" | "marime" | "format"][] = [
      [ec, "tip"],
      [CERT_MIC, "marime"],
      [`-----BEGIN CERTIFICATE-----\n${"QUJD".repeat(200)}\n-----END CERTIFICATE-----`, "format"],
      ["QUJD".repeat(200), "format"],
    ];
    for (const [text, motiv] of cazuri) {
      assert.equal(formaCheiiGpe(text), "ok");
      assert.deepEqual(citesteCheiaPublicaGpe(text), { ok: false, motiv });
      assert.ok(MESAJ_CHEIE_GPE[motiv]);
    }
  });

  test("intrari ciudate nu arunca", () => {
    for (const x of [undefined, null, 5, {}, [], true] as unknown[]) {
      assert.equal(formaCheiiGpe(x as string), "lipsa");
      assert.equal(gpwebpayGata({ ...CFG, cheie_publica_gpe: x }), false);
    }
    for (const raw of [undefined, null, 5, "text", [], [CFG]] as unknown[]) assert.equal(gpwebpayGata(raw), false);
  });
});

describe("`gpwebpayGata` si `gpwebpayPoateSemna`", () => {
  test("gata: cu cheia si parola in clar (citita cu cheia de serviciu) si cu ele cifrate (citita cu clientul omului)", () => {
    assert.equal(gpwebpayGata(CFG), true);
    assert.equal(gpwebpayPoateSemna(CFG), true);
    const cifrata = { ...CFG, cheie_privata: "enc.v1.AAAAAAAA", parola_cheii: "enc.v1.BBBBBBBB" };
    assert.equal(gpwebpayGata(cifrata), true);
    assert.equal(gpwebpayPoateSemna(cifrata), false, "cu textul cifrat nu se semneaza nimic");
    assert.equal(gpwebpayPoateSemna({ ...CFG, parola_cheii: "enc.v1.BBBBBBBB" }), false);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠⚠ secretele cifrate cu forma lor ADEVARATA (randuri de 76 de semne, pana la 606): gata, dar nu se semneaza", () => {
    assert.deepEqual([cifrat(100), cifrat(592)].map((p) => p.length), [108, 606], "proba insasi: lungimile masurate");
    for (const parola of [cifrat(100), cifrat(592)]) {
      const cfg = { ...CFG, cheie_privata: cifrat(4000), parola_cheii: parola };
      assert.equal(citesteConfigGpwebpay(cfg).parola_cheii, parola, "parola cifrata se citeste intreaga");
      assert.equal(gpwebpayGata(cfg), true, "marcajul face parola „scrisa”, nu forma ei");
      assert.equal(gpwebpayPoateSemna(cfg), false);
    }
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("marcajul conteaza numai la INCEPUT; o cheie goala ori fara antet nu e „in clar”", () => {
    assert.equal(gpwebpayPoateSemna({ ...CFG, parola_cheii: "Parola-enc.v1.de-proba" }), true);
    assert.equal(areCheiaInClarGp({ cheie_privata: MAGAZINUL.pemCriptat, parola_cheii: "Parola-enc.v1.de-proba" }), true);
    assert.equal(areCheiaInClarGp({ cheie_privata: "", parola_cheii: PAROLA }), false);
    assert.equal(areCheiaInClarGp({ cheie_privata: "nu e cheie", parola_cheii: PAROLA }), false);
  });

  test("nu e gata: oprita, respinsa de GPE, fara numar ori cu numar stricat, fara cheie ori parola", () => {
    const nu: [string, Record<string, unknown>][] = [
      ["oprita", { enabled: false }],
      ["enabled nu e chiar `true`", { enabled: "true" }],
      ["⚠ datele respinse de GPE", { chei_refuzate_la: "2026-12-07T08:00:00.000Z" }],
      ["⚠ intrerupatorul cu o valoare stricata tot opreste", { chei_refuzate_la: "x" }],
      ["fara numar de comerciant", { merchant_number: "" }],
      ["numar cu separatorul semnat", { merchant_number: "98765|4321" }],
      ["numar prea lung", { merchant_number: "12345678901" }],
      ["fara cheie", { cheie_privata: "" }],
      ["cheia e o cheie publica", { cheie_privata: GPE.publica.export({ type: "spki", format: "pem" }).toString() }],
      ["fara parola", { parola_cheii: "" }],
      ["parola cu rand nou", { parola_cheii: "abc\ndef" }],
      ["fara certificat", { cheie_publica_gpe: "" }],
    ];
    for (const [nume, x] of nu) {
      assert.equal(gpwebpayGata({ ...CFG, ...x }), false, nume);
      assert.equal(gpwebpayPoateSemna({ ...CFG, ...x }), false, nume);
    }
  });

  test("serviciul web oprit (PRCODE 25) NU opreste plata: platile merg si fara el", () => {
    assert.equal(gpwebpayGata({ ...CFG, serviciu_web: "nu", legatura_verificata: false }), true);
    assert.equal(gpwebpayGata({ ...CFG, serviciu_web: "", legatura_verificata: false }), true);
  });
});

describe("`piedicaIntrebariiGp`: de ce nu se poate intreba GPE, in ordine", () => {
  const plata = { mediu: "test", merchant_number: "9876543210" };
  const cfg = citesteConfigGpwebpay(CFG);

  test("fiecare piedica, iar cand sunt mai multe, prima din ordine", () => {
    assert.equal(piedicaIntrebariiGp(cfg, plata), null);
    assert.equal(piedicaIntrebariiGp(null, plata), "deconectat");
    assert.equal(piedicaIntrebariiGp({ ...cfg, merchant_number: "" }, plata), "deconectat");
    assert.equal(piedicaIntrebariiGp({ ...cfg, merchant_number: "1234567890" }, plata), "alte_date");
    assert.equal(piedicaIntrebariiGp({ ...cfg, sandbox: false }, plata), "alte_date");
    assert.equal(piedicaIntrebariiGp(cfg, { ...plata, merchant_number: null }), "alte_date");
    assert.equal(piedicaIntrebariiGp({ ...cfg, chei_refuzate_la: "x" }, plata), "chei_refuzate");
    assert.equal(piedicaIntrebariiGp({ ...cfg, serviciu_web: "nu" }, plata), "fara_serviciu");
    assert.equal(piedicaIntrebariiGp({ ...cfg, cheie_privata: "enc.v1.AAAA" }, plata), "cheie_necitita");
    assert.equal(piedicaIntrebariiGp({ ...cfg, parola_cheii: "" }, plata), "cheie_necitita");
    assert.equal(piedicaIntrebariiGp({ ...cfg, cheie_privata: "" }, plata), "cheie_necitita");
    /* Ordinea: contul, intrerupatorul, serviciul web, cheia. */
    const toate = { ...cfg, chei_refuzate_la: "x", serviciu_web: "nu" as const, cheie_privata: "enc.v1.AAAA" };
    assert.equal(piedicaIntrebariiGp({ ...toate, sandbox: false }, plata), "alte_date");
    assert.equal(piedicaIntrebariiGp(toate, plata), "chei_refuzate");
    assert.equal(piedicaIntrebariiGp({ ...toate, chei_refuzate_la: "" }, plata), "fara_serviciu");
  });
});

describe("`gresealaConfigGpwebpay`: prima greseala de forma, cu campul ei", () => {
  const forma = { merchant_number: "9876543210", cheie_privata: "", parola_cheii: "", cheie_publica_gpe: CERT };

  test("cheia si parola goale inseamna „pastreaza-le”: nicio greseala", () => {
    assert.equal(gresealaConfigGpwebpay(forma), null);
    assert.equal(gresealaConfigGpwebpay({ ...forma, cheie_privata: MAGAZINUL.pemCriptat, parola_cheii: PAROLA }), null);
  });

  test("ordinea campurilor: numarul, cheia, parola, certificatul", () => {
    const toate = { merchant_number: "", cheie_privata: "nu e cheie", parola_cheii: "a\u0000b", cheie_publica_gpe: "" };
    assert.equal(gresealaConfigGpwebpay(toate)?.camp, "merchant_number");
    assert.equal(gresealaConfigGpwebpay({ ...toate, merchant_number: "9876543210" })?.camp, "cheie_privata");
    assert.equal(gresealaConfigGpwebpay({ ...toate, merchant_number: "9876543210", cheie_privata: "" })?.camp, "parola_cheii");
    assert.equal(gresealaConfigGpwebpay({ ...toate, merchant_number: "9876543210", cheie_privata: "", parola_cheii: "" })?.camp, "cheie_publica_gpe");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("parola: cel mult 128 de semne, fara caractere de control (nici DEL); spatiile, diacriticele si semnele trec", () => {
    const greseala = { camp: "parola_cheii", mesaj: "Parola cheii nu poate conține rânduri noi ori caractere de control și are cel mult 128 de caractere." };
    for (const buna of ["p".repeat(128), " parola cu spații ", "Ăîșțâ€!@#"]) {
      assert.equal(gresealaConfigGpwebpay({ ...forma, parola_cheii: buna }), null, buna);
    }
    for (const rea of ["p".repeat(129), "a\u007fb", "a\u001fb", "a\tb"]) {
      assert.deepEqual(gresealaConfigGpwebpay({ ...forma, parola_cheii: rea }), greseala, JSON.stringify(rea));
    }
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("cheia privata: o cheie EC ori OpenSSH e „nu recunosc” si in browser, ca pe server", () => {
    for (const fel of ["EC", "OPENSSH"]) {
      const text = `-----BEGIN ${fel} PRIVATE KEY-----\nAAAA\n-----END ${fel} PRIVATE KEY-----`;
      assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_privata: text }), { camp: "cheie_privata", mesaj: NU_RECUNOSC }, fel);
      assert.deepEqual(deschideCheiaPrivataGp(text, PAROLA), { ok: false, motiv: "format" }, fel);
    }
  });

  /* Gasita la proba mutatiilor (08.12.2026): `privat.cripteaza` nu cifreaza ce incepe cu marcajul (il crede cifrat). */
  test("⚠ o cheie ori o parola SCRISA care incepe cu `enc.v1.` nu se primeste: ar ramane in clar in baza si s-ar citi goala", () => {
    assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_privata: `enc.v1.\n${MAGAZINUL.pemCriptat}` }),
      { camp: "cheie_privata", mesaj: NU_RECUNOSC });
    assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_privata: MAGAZINUL.pemCriptat, parola_cheii: `enc.v1.${PAROLA}` }),
      { camp: "parola_cheii", mesaj: "Parola cheii nu poate începe cu „enc.v1.”: așa ar rămâne necifrată. Fă cheia din nou în portalul GP webpay, cu altă parolă." });
    assert.equal(gresealaConfigGpwebpay({ ...forma, cheie_privata: MAGAZINUL.pemCriptat, parola_cheii: `${PAROLA}enc.v1.` }), null);
  });

  test("certificatul: mesajele dupa forma, aceleasi cu cele de pe server", () => {
    assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_publica_gpe: "" }), { camp: "cheie_publica_gpe", mesaj: MESAJ_CHEIE_GPE.lipsa });
    assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_publica_gpe: MAGAZINUL.pemClar }), { camp: "cheie_publica_gpe", mesaj: MESAJ_CHEIE_GPE.privata });
    assert.deepEqual(gresealaConfigGpwebpay({ ...forma, cheie_publica_gpe: "abc" }), { camp: "cheie_publica_gpe", mesaj: MESAJ_CHEIE_GPE.format });
  });

  test("cheia privata: prea lunga, o cheie publica ori un certificat in locul ei, text oarecare", () => {
    assert.equal(gresealaConfigGpwebpay({ ...forma, cheie_privata: "A".repeat(LUNGIME_MAXIMA_PEM_GP + 1) })?.mesaj,
      "Textul cheii private e prea lung. Lipește numai conținutul fișierului gpwebpay-pvk.key.");
    for (const gresit of [CERT, GPE.publica.export({ type: "spki", format: "pem" }).toString(), GPE.publica.export({ type: "pkcs1", format: "pem" }).toString()]) {
      assert.equal(gresealaConfigGpwebpay({ ...forma, cheie_privata: gresit })?.mesaj,
        "Ai lipit o cheie publică ori un certificat. Aici intră cheia PRIVATĂ a magazinului (fișierul gpwebpay-pvk.key).");
    }
    assert.equal(gresealaConfigGpwebpay({ ...forma, cheie_privata: "cheia mea" })?.camp, "cheie_privata");
  });
});

describe("`citesteConfigGpwebpay`: orice intrare, aceeasi forma", () => {
  test("valorile implicite si ce nu se primeste", () => {
    const c = citesteConfigGpwebpay({ enabled: "da", sandbox: 0, serviciu_web: "poate", legatura_verificata: "true" });
    assert.equal(c.enabled, false);
    assert.equal(c.sandbox, true, "orice altceva decat `false` inseamna mediul de test");
    assert.equal(c.serviciu_web, "");
    assert.equal(c.legatura_verificata, false);
    assert.equal(citesteConfigGpwebpay({ sandbox: false }).sandbox, false);
    for (const raw of [null, undefined, "x", [1], 7]) assert.deepEqual(citesteConfigGpwebpay(raw), citesteConfigGpwebpay({}));
  });

  test("⚠ un text de cheie prea lung se citeste gol, nu taiat (taiat ar parea alta cheie, ori un certificat intreg)", () => {
    const lung = `-----BEGIN CERTIFICATE-----\n${"QUJD".repeat(3100)}\n-----END CERTIFICATE-----`;
    const c = citesteConfigGpwebpay({ cheie_publica_gpe: lung, cheie_privata: `${MAGAZINUL.pemCriptat}${"A".repeat(LUNGIME_MAXIMA_PEM_GP * 2)}`, parola_cheii: "p".repeat(1025) });
    assert.equal(c.cheie_publica_gpe, "");
    assert.equal(c.cheie_privata, "");
    assert.equal(c.parola_cheii, "");
    assert.equal(citesteConfigGpwebpay({ cheie_publica_gpe: CERT }).cheie_publica_gpe, CERT.trim());
    assert.equal(citesteConfigGpwebpay({ cheie_privata: MAGAZINUL.pemCriptat }).cheie_privata, MAGAZINUL.pemCriptat.trim());
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("#bani: configurarea goala a panoului e cea citita din nimic: OPRITA si pe mediul de TEST", () => {
    assert.deepEqual(GPWEBPAY_CONFIG_IMPLICITA, citesteConfigGpwebpay({}));
    assert.equal(GPWEBPAY_CONFIG_IMPLICITA.enabled, false);
    assert.equal(GPWEBPAY_CONFIG_IMPLICITA.sandbox, true, "un magazin nou nu porneste pe bani adevarati");
  });

  /* Gasita la proba mutatiilor (08.12.2026); lungimea masurata pe baza DEMO cu `privat.cripteaza`. */
  test("cheia cifrata cea mai lunga (12 000 de semne in clar dau 16 306 cifrate) se citeste intreaga", () => {
    const cheie = cifrat(16088);
    assert.equal(cheie.length, 16306, "proba insasi: lungimea masurata");
    assert.equal(citesteConfigGpwebpay({ cheie_privata: cheie }).cheie_privata, cheie);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("mesajul refuzului cheilor se citeste intreg pana la 300 de semne (panoul il arata omului)", () => {
    const m = "GP webpay a respins cererea: semnatura cererii nu se verifica cu cheia publica a magazinului (PRCODE 31, SRCODE 0).";
    assert.equal(citesteConfigGpwebpay({ chei_refuzate_mesaj: m }).chei_refuzate_mesaj, m);
    assert.equal(citesteConfigGpwebpay({ chei_refuzate_mesaj: "x".repeat(400) }).chei_refuzate_mesaj, "x".repeat(300));
  });

  test("parola NU se taie la margini (spatiul poate fi al ei); restul da", () => {
    const c = citesteConfigGpwebpay({ merchant_number: "  9876543210 ", parola_cheii: " parola cu spatii " });
    assert.equal(c.merchant_number, "9876543210");
    assert.equal(c.parola_cheii, " parola cu spatii ");
  });
});
