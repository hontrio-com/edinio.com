import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  INGWEBPAY_API_REAL, INGWEBPAY_API_TEST, INGWEBPAY_CONFIG_IMPLICITA, INGWEBPAY_TITLU_IMPLICIT, PAROLA_ING_MAXIM, PAROLA_ING_MINIM,
  VERIFICARI_ING_FARA_CONFIRMARE,
  accesRefuzatIng, acelasiContIng, adresaApiIngwebpay, areParolaInClar, cereConfirmareIng, citesteConfigIngwebpay, contulIng,
  gresealaConfigIngwebpay, ingwebpayGata, ingwebpayPoateChema, paginaDePlataEAIng, piedicaIntrebariiIng, planulSalvariiIng,
  refuzuriDeLuatInSeama, urmareaVerificariiIng,
} from "./config";
import {
  adresaDeIntoarcereBunaIng, corpulInregistrariiIng, corpulIntrebariiIng, descriereaPlatiiIng, numarComandaIng, type DateInregistrare,
} from "./cerere";

/*
 * Configurarea si cererea catre ING WebPay, fara retea. Valorile de aici sunt nascocite pentru probe: nu sunt datele
 * de test ale bancii.
 */

const PAROLA = "Parola-de-proba_1";
const ID_PLATA = "86faed41-d33b-4f10-b3bf-9c2a98ba4bd7";

const buna = (x: Record<string, unknown> = {}) => ({ enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, ...x });

describe("configurarea", () => {
  test("orice lipseste ia valoarea implicita; nimic nu arunca", () => {
    for (const strain of [null, undefined, "text", 7, [], true]) {
      assert.deepEqual(citesteConfigIngwebpay(strain), INGWEBPAY_CONFIG_IMPLICITA);
    }
    assert.deepEqual(INGWEBPAY_CONFIG_IMPLICITA, {
      enabled: false, sandbox: true, username: "", password: "", numar_comanda: "ing", trimite_email: false, legatura_verificata: false,
      versiune_acces: "", acces_refuzat_la: "", acces_refuzat_mesaj: "",
    });
  });

  test("campurile se curata: spatii la capete, comutatoare numai pe `true`, mediul de test daca nu scrie altceva", () => {
    const c = citesteConfigIngwebpay({ enabled: "da", sandbox: 0, username: "  MAGAZIN_API \n", password: ` ${PAROLA} `, numar_comanda: "altceva", trimite_email: 1, legatura_verificata: "true" });
    assert.deepEqual(c, {
      enabled: false, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false, legatura_verificata: false,
      versiune_acces: "", acces_refuzat_la: "", acces_refuzat_mesaj: "",
    });
    const cu = citesteConfigIngwebpay({ versiune_acces: " v-7 ", acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "x".repeat(400) });
    assert.equal(cu.versiune_acces, "v-7");
    assert.equal(cu.acces_refuzat_la, "2026-12-06T10:00:00.000Z");
    assert.equal(cu.acces_refuzat_mesaj.length, 300);
    for (const strain of [7, true, null, {}, []]) {
      const x = citesteConfigIngwebpay({ versiune_acces: strain, acces_refuzat_la: strain, acces_refuzat_mesaj: strain });
      assert.deepEqual([x.versiune_acces, x.acces_refuzat_la, x.acces_refuzat_mesaj], ["", "", ""]);
    }
    assert.equal(citesteConfigIngwebpay({ sandbox: false }).sandbox, false);
    assert.equal(citesteConfigIngwebpay({ numar_comanda: "magazin" }).numar_comanda, "magazin");
    assert.equal(citesteConfigIngwebpay({ trimite_email: true }).trimite_email, true);
  });

  test("⚠ configurarea nu are „titlu afisat”: eticheta metodei vine numai din Setari, la Metode de plata", () => {
    assert.ok(!("title" in INGWEBPAY_CONFIG_IMPLICITA));
    assert.ok(!("title" in citesteConfigIngwebpay({ title: "Altceva" })));
    assert.equal(INGWEBPAY_TITLU_IMPLICIT, "Card online (ING WebPay)");
  });

  test("gata de oferit: pornita, cu utilizator si cu parola", () => {
    assert.equal(ingwebpayGata(buna()), true);
    assert.equal(ingwebpayGata(buna({ sandbox: false })), true);
    assert.equal(ingwebpayGata(buna({ enabled: false })), false);
    assert.equal(ingwebpayGata(buna({ username: "" })), false);
    assert.equal(ingwebpayGata(buna({ username: "cu spatiu" })), false);
    assert.equal(ingwebpayGata(buna({ password: "" })), false);
    assert.equal(ingwebpayGata(null), false);
    assert.equal(ingwebpayGata({}), false);
  });

  test("⚠⚠ datele de acces REFUZATE de ING: metoda nu se mai ofera si banca nu se mai cheama, pana nu sunt scrise din nou", () => {
    const refuzata = buna({ acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied" });
    assert.equal(ingwebpayGata(refuzata), false, "clientul n-ar putea plati, iar incercarea lui ar trimite inca o data parola gresita");
    assert.equal(ingwebpayPoateChema(refuzata), false);
    assert.equal(accesRefuzatIng(citesteConfigIngwebpay(refuzata)), true);
    assert.equal(accesRefuzatIng(citesteConfigIngwebpay(buna())), false);
    /* Si cu parola nedecriptata (paginile care citesc cu clientul omului): tot oprita. */
    assert.equal(ingwebpayGata(buna({ password: `enc.v1.${"A".repeat(200)}`, acces_refuzat_la: "2026-12-06T10:00:00.000Z" })), false);
    /* ⚠ O valoare stricata in camp cade pe partea care NU cheama banca. */
    assert.equal(ingwebpayGata(buna({ acces_refuzat_la: "nu-e-o-data" })), false);
    assert.equal(ingwebpayGata(buna({ acces_refuzat_la: "" })), true);
    assert.equal(ingwebpayGata(buna({ acces_refuzat_la: "   " })), true);
  });

  test("⚠⚠ parola NEDECRIPTATA (`enc.v1.…`, citita cu clientul omului): metoda e tot „gata de oferit”, dar banca NU se cheama", () => {
    const cifrata = buna({ password: `enc.v1.${"A".repeat(200)}` });
    assert.equal(ingwebpayGata(cifrata), true, "Setarile si lista de integrari citesc cu clientul omului");
    assert.equal(ingwebpayPoateChema(cifrata), false, "textul cifrat nu se trimite la banca drept parola");
    assert.equal(areParolaInClar(citesteConfigIngwebpay(cifrata)), false);

    assert.equal(ingwebpayPoateChema(buna()), true);
    assert.equal(areParolaInClar(citesteConfigIngwebpay(buna())), true);
    assert.equal(ingwebpayPoateChema(buna({ enabled: false })), false);
    assert.equal(areParolaInClar({ password: "" }), false);
  });

  test("greselile de forma, in cuvintele comerciantului (cu diacritice)", () => {
    assert.equal(gresealaConfigIngwebpay({ username: "MAGAZIN_API", password: PAROLA }), null);
    assert.equal(gresealaConfigIngwebpay({ username: "MAGAZIN_API", password: "" }), null, "parola goala = pastreaz-o pe cea salvata");

    const fara = gresealaConfigIngwebpay({ username: "", password: PAROLA });
    assert.deepEqual(fara, { camp: "username", mesaj: "Utilizatorul API este obligatoriu." });

    for (const rau of ["cu spatiu", "x", "A".repeat(31), "diacritică"]) {
      const g = gresealaConfigIngwebpay({ username: rau, password: PAROLA });
      assert.equal(g?.camp, "username", rau);
      assert.match(g?.mesaj ?? "", /fără spații/);
    }
    const parola = gresealaConfigIngwebpay({ username: "MAGAZIN_API", password: "doua\nrânduri" });
    assert.equal(parola?.camp, "password");
    assert.match(parola?.mesaj ?? "", /rânduri noi/);
  });

  test("⚠ o parola scrisa acum are forma din ghid (8-30 de caractere, fara spatiu): altfel nu pleaca la banca", () => {
    const g = (password: string) => gresealaConfigIngwebpay({ username: "MAGAZIN_API", password });
    /* Marginile, primite: exact 8 si exact 30. */
    assert.equal(g("Abcdef1!"), null);
    assert.equal(g(`A1!${"x".repeat(27)}`), null);
    assert.equal(PAROLA_ING_MINIM, 8);
    assert.equal(PAROLA_ING_MAXIM, 30);
    /* Compozitia nu se judeca aici: o parola numai din litere mici trece (o refuza banca, daca e cazul). */
    assert.equal(g("numailitere"), null);

    for (const [rea, text] of [
      ["Abcde1!", /prea scurtă: parolele ING au cel puțin 8 caractere/],
      [`A1!${"x".repeat(28)}`, /prea lungă: parola utilizatorului API are cel mult 30 de caractere/],
      ["Abc def1!", /are un spațiu în ea, iar parolele ING nu conțin spații/],
      ["Abc def1!", /nu conțin spații/],
      ["Abc def1!", /nu conțin spații/],
    ] as const) {
      const r = g(rea);
      assert.equal(r?.camp, "password", rea);
      assert.match(r?.mesaj ?? "", text, rea);
      /* Omul trebuie sa stie ca nu a consumat o incercare la banca. */
      assert.match(r?.mesaj ?? "", /Nu am trimis nimic la ING\.$/, rea);
    }
    /* Un rand nou ramane cu textul lui (caracter de control), nu „spatiu”. */
    assert.match(g("Abc\ndef1!")?.mesaj ?? "", /rânduri noi/);

    /* Planul salvarii: forma gresita se spune inainte de orice verificare. Spatiile de la CAPETE se taie, nu se refuza. */
    const salvata = citesteConfigIngwebpay({ enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA });
    const formular = (password: string) => ({ enabled: true, sandbox: true, username: "MAGAZIN_API", password, numar_comanda: "ing", trimite_email: false });
    assert.equal(planulSalvariiIng(salvata, formular("Abc def1!")).fel, "gresit");
    assert.equal(planulSalvariiIng(salvata, formular("Abcde1!")).fel, "gresit");
    assert.equal(planulSalvariiIng(salvata, formular(`A1!${"x".repeat(28)}`)).fel, "gresit");
    const taiata = planulSalvariiIng(salvata, formular("  Abcdef1!  \n"));
    assert.equal(taiata.fel, "verifica");
    assert.equal(taiata.fel === "verifica" && taiata.date.password, "Abcdef1!");

    /* ⚠ Regula e numai pentru o parola scrisa acum: una deja salvata, mai scurta ori mai lunga, ramane buna de folosit. */
    for (const veche of ["scurta", `L1!${"x".repeat(60)}`]) {
      const cfg = { enabled: true, sandbox: true, username: "MAGAZIN_API", password: veche };
      assert.equal(ingwebpayGata(cfg), true, veche);
      assert.equal(ingwebpayPoateChema(cfg), true, veche);
      assert.equal(areParolaInClar({ password: veche }), true, veche);
    }
  });

  test("adresele sunt cele din ghid, pe medii", () => {
    assert.equal(adresaApiIngwebpay(true), INGWEBPAY_API_TEST);
    assert.equal(adresaApiIngwebpay(false), INGWEBPAY_API_REAL);
    assert.equal(INGWEBPAY_API_REAL, "https://securepay.ing.ro/mpi/rest");
    assert.equal(INGWEBPAY_API_TEST, "https://securepay-uat.ing.ro/mpi_uat/rest");
  });

  test("⚠ clientul se trimite numai pe o pagina a bancii: https si o gazda de sub ing.ro", () => {
    for (const buna of [
      `https://securepay.ing.ro/mpi/merchants/x/payment_ro.html?mdOrder=${ID_PLATA}`,
      `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_en.html?mdOrder=${ID_PLATA}`,
      "https://ing.ro/plata",
      "https://SECUREPAY.ING.RO/x",
    ]) assert.equal(paginaDePlataEAIng(buna), true, buna);

    for (const rea of [
      "http://securepay.ing.ro/mpi/x",
      "https://securepay.ing.ro.exemplu.com/x",
      "https://exemplu-ing.ro/x",
      "https://xing.ro/x",
      "https://securepay.ing.ro@exemplu.com/x",
      "https://utilizator:parola@securepay.ing.ro/x",
      "https://exemplu.com/?u=https://securepay.ing.ro/",
      "javascript:alert(1)",
      "//securepay.ing.ro/x",
      "/mpi/x",
      "",
      "securepay.ing.ro/x",
    ]) assert.equal(paginaDePlataEAIng(rea), false, rea);
  });
});

describe("⚠⚠ salvarea din panou: o verificare la ING pleaca numai pentru o parola scrisa ACUM", () => {
  const salvata = (x: Record<string, unknown> = {}) => citesteConfigIngwebpay({
    enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
    legatura_verificata: true, versiune_acces: "versiunea-1", ...x,
  });
  const formular = (x: Record<string, unknown> = {}) => ({ enabled: true, sandbox: true, username: "MAGAZIN_API", password: "", numar_comanda: "ing", trimite_email: false, ...x });
  const REFUZATA = { acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied", legatura_verificata: false };

  test("numai comutatoarele: nimic nu pleaca la ING, iar peticul NU atinge datele de acces, versiunea ori intrerupatorul", () => {
    const plan = planulSalvariiIng(salvata(), formular({ enabled: false, numar_comanda: "magazin", trimite_email: true }));
    assert.deepEqual(plan, { fel: "comutatoare", petic: { enabled: false, numar_comanda: "magazin", trimite_email: true }, ramaneOprita: false });
    /* Un refuz notat de cron in aceeasi clipa nu poate fi sters de o asemenea salvare: campurile lui nu sunt in petic. */
    if (plan.fel === "comutatoare") {
      for (const camp of ["username", "password", "sandbox", "versiune_acces", "acces_refuzat_la", "acces_refuzat_mesaj", "legatura_verificata"]) {
        assert.ok(!(camp in plan.petic), camp);
      }
    }
  });

  test("⚠⚠ datele sunt refuzate si omul apasa „Salveaza” fara sa scrie parola: NU se retrimite parola salvata; platile raman oprite", () => {
    const plan = planulSalvariiIng(salvata(REFUZATA), formular());
    assert.equal(plan.fel, "comutatoare", "o salvare fara parola scrisa nu e o incercare noua la banca");
    assert.equal(plan.fel === "comutatoare" && plan.ramaneOprita, true);
  });

  test("parola scrisa acum: se verifica la ING inaintea oricarei scrieri; campurile se curata ca la citire", () => {
    const plan = planulSalvariiIng(salvata(), formular({ username: "  ALT_UTILIZATOR ", password: " Parola-noua_2 ", sandbox: false, numar_comanda: "altceva", trimite_email: 1 }));
    assert.deepEqual(plan, {
      fel: "verifica",
      date: { enabled: true, sandbox: false, username: "ALT_UTILIZATOR", password: "Parola-noua_2", numar_comanda: "ing", trimite_email: false },
    });
    /* Prima salvare (nimic salvat inainte). */
    const prima = planulSalvariiIng(citesteConfigIngwebpay(null), formular({ password: PAROLA }));
    assert.equal(prima.fel, "verifica");
  });

  test("o parola scrisa se verifica MEREU, si cand e chiar cea salvata ori cand datele sunt refuzate", () => {
    for (const vechea of [salvata(), salvata(REFUZATA)]) {
      for (const parola of [PAROLA, "Parola-noua_2"]) {
        assert.equal(planulSalvariiIng(vechea, formular({ password: parola })).fel, "verifica");
      }
    }
  });

  test("⚠⚠ alt utilizator ori alt mediu cer si parola lor: parola unui cont nu se trimite pentru altul", () => {
    for (const schimbare of [{ username: "ALT_UTILIZATOR" }, { sandbox: false }, { username: "magazin_api" }]) {
      const plan = planulSalvariiIng(salvata(), formular(schimbare));
      assert.equal(plan.fel, "gresit", JSON.stringify(schimbare));
      if (plan.fel === "gresit") {
        assert.equal(plan.camp, "password");
        assert.match(plan.mesaj, /scrie și parola lui/);
      }
    }
  });

  test("fara parola salvata si fara parola scrisa: nu se salveaza", () => {
    for (const vechea of [citesteConfigIngwebpay(null), salvata({ password: "" })]) {
      const plan = planulSalvariiIng(vechea, formular());
      assert.deepEqual(plan, { fel: "gresit", camp: "password", mesaj: "Parola utilizatorului API este obligatorie." });
    }
  });

  test("⚠ parola salvata a ajuns NEDECRIPTATA la server: integrarea nu se poate porni fara parola scrisa din nou", () => {
    const cifrata = salvata({ password: `enc.v1.${"A".repeat(200)}` });
    const plan = planulSalvariiIng(cifrata, formular({ enabled: true }));
    assert.equal(plan.fel, "gresit");
    assert.match(String(plan.fel === "gresit" && plan.mesaj), /nu se mai poate citi/);
    /* Oprirea integrarii ramane posibila. */
    assert.equal(planulSalvariiIng(cifrata, formular({ enabled: false })).fel, "comutatoare");
  });

  test("o parola scrisa care arata ca un text cifrat nu se primeste (baza n-ar mai cifra-o)", () => {
    const plan = planulSalvariiIng(salvata(), formular({ password: "enc.v1.parola-mea" }));
    assert.equal(plan.fel, "gresit");
    assert.equal(plan.fel === "gresit" && plan.camp, "password");
  });

  test("greselile de forma opresc salvarea inaintea oricarei verificari; un formular strain nu arunca", () => {
    assert.deepEqual(planulSalvariiIng(salvata(), formular({ username: "" })), { fel: "gresit", camp: "username", mesaj: "Utilizatorul API este obligatoriu." });
    assert.equal(planulSalvariiIng(salvata(), formular({ username: "cu spatiu", password: PAROLA })).fel, "gresit");
    assert.equal(planulSalvariiIng(salvata(), formular({ password: "doua\nrânduri" })).fel, "gresit");
    for (const strain of [null, undefined, "text", 7, [], true]) assert.equal(planulSalvariiIng(salvata(), strain).fel, "gresit");
  });

  test("⚠ formularul nu poate scrie bifa, versiunea ori intrerupatorul: campurile astea se ignora", () => {
    const plan = planulSalvariiIng(salvata(REFUZATA), formular({ password: "Parola-noua_2", legatura_verificata: true, versiune_acces: "a-mea", acces_refuzat_la: "", acces_refuzat_mesaj: "" }));
    assert.equal(plan.fel, "verifica");
    if (plan.fel === "verifica") assert.deepEqual(Object.keys(plan.date).sort(), ["enabled", "numar_comanda", "password", "sandbox", "trimite_email", "username"]);
    const comutatoare = planulSalvariiIng(salvata(REFUZATA), formular({ legatura_verificata: true, acces_refuzat_la: "" }));
    assert.equal(comutatoare.fel === "comutatoare" && comutatoare.ramaneOprita, true);
    if (comutatoare.fel === "comutatoare") assert.deepEqual(Object.keys(comutatoare.petic).sort(), ["enabled", "numar_comanda", "trimite_email"]);
  });

  describe("ce se face dupa raspunsul ING (`urmareaVerificariiIng`)", () => {
    const date = () => {
      const plan = planulSalvariiIng(salvata(REFUZATA), formular({ password: "Parola-noua_2", trimite_email: true }));
      assert.equal(plan.fel, "verifica");
      if (plan.fel !== "verifica") throw new Error("plan neasteptat");
      return plan.date;
    };

    test("ING a primit datele: se scriu, bifate verificate, cu versiune NOUA si cu intrerupatorul sters (oricate refuzuri au fost)", () => {
      for (const refuzuri of [0, 1, 2, 7]) {
        assert.deepEqual(urmareaVerificariiIng(date(), "buna", refuzuri, "versiunea-2"), {
          fel: "scrie",
          petic: {
            enabled: true, sandbox: true, username: "MAGAZIN_API", password: "Parola-noua_2", numar_comanda: "ing", trimite_email: true,
            legatura_verificata: true, versiune_acces: "versiunea-2", acces_refuzat_la: "", acces_refuzat_mesaj: "",
          },
          verificata: true,
        });
      }
    });

    test("ING a refuzat datele scrise: nu se scrie nimic", () => {
      for (const refuzuri of [0, 1, 5]) {
        assert.deepEqual(urmareaVerificariiIng(date(), "credentiale", refuzuri, "versiunea-2"), { fel: "nimic", motiv: "refuzate" });
      }
    });

    test("ING n-a raspuns limpede, iar contul NU are refuzuri: datele se scriu neverificate; isi merita prima incercare", () => {
      const r = urmareaVerificariiIng(date(), "necunoscut", 0, "versiunea-2");
      assert.equal(r.fel, "scrie");
      if (r.fel !== "scrie") return;
      assert.equal(r.verificata, false);
      assert.equal(r.petic.legatura_verificata, false);
      assert.equal(r.petic.versiune_acces, "versiunea-2");
      assert.equal(r.petic.acces_refuzat_la, "");
      assert.equal(r.petic.password, "Parola-noua_2");
    });

    test("⚠⚠ ING n-a raspuns limpede, iar contul ARE refuzuri: nu se scrie nimic (incercarea urmatoare nu se lasa pe seama platilor)", () => {
      for (const refuzuri of [1, 2, 3]) {
        assert.deepEqual(urmareaVerificariiIng(date(), "necunoscut", refuzuri, "versiunea-2"), { fel: "nimic", motiv: "nelamurit_dupa_refuzuri" });
      }
    });
  });

  describe("socoteala verificarilor neprimite", () => {
    test("contul ING: mediul si utilizatorul cu litere mici, cum il tine baza", () => {
      assert.deepEqual(contulIng({ sandbox: true, username: "MAGAZIN_API" }), { mediu: "test", utilizator: "magazin_api" });
      assert.deepEqual(contulIng({ sandbox: false, username: " Magazin_Api " }), { mediu: "live", utilizator: "magazin_api" });
      assert.equal(acelasiContIng({ sandbox: true, username: "MAGAZIN_API" }, { sandbox: true, username: "magazin_api" }), true);
      assert.equal(acelasiContIng({ sandbox: true, username: "MAGAZIN_API" }, { sandbox: false, username: "MAGAZIN_API" }), false);
      assert.equal(acelasiContIng({ sandbox: true, username: "MAGAZIN_API" }, { sandbox: true, username: "ALTUL" }), false);
      assert.equal(acelasiContIng({ sandbox: true, username: "" }, { sandbox: true, username: "" }), false, "fara utilizator nu e niciun cont");
    });

    test("⚠ a treia verificare la rand cere confirmarea omului: a treia parola gresita poate bloca utilizatorul la ING", () => {
      assert.equal(VERIFICARI_ING_FARA_CONFIRMARE, 2);
      assert.deepEqual([0, 1, 2, 3, 10].map(cereConfirmareIng), [false, false, true, true, true]);
    });

    test("⚠ intrerupatorul e el insusi un refuz tinut minte: contul salvat si oprit are cel putin o verificare neprimita", () => {
      const oprita = salvata(REFUZATA);
      assert.equal(refuzuriDeLuatInSeama(oprita, { sandbox: true, username: "MAGAZIN_API" }, 0), 1);
      assert.equal(refuzuriDeLuatInSeama(oprita, { sandbox: true, username: "magazin_api" }, 0), 1);
      assert.equal(refuzuriDeLuatInSeama(oprita, { sandbox: true, username: "MAGAZIN_API" }, 3), 3);
      /* Alt cont decat cel oprit: numai ce e numarat pentru el. */
      assert.equal(refuzuriDeLuatInSeama(oprita, { sandbox: false, username: "MAGAZIN_API" }, 0), 0);
      assert.equal(refuzuriDeLuatInSeama(oprita, { sandbox: true, username: "ALTUL" }, 2), 2);
      /* Cont salvat si neoprit: numai socoteala. */
      assert.equal(refuzuriDeLuatInSeama(salvata(), { sandbox: true, username: "MAGAZIN_API" }, 0), 0);
      assert.equal(refuzuriDeLuatInSeama(salvata(), { sandbox: true, username: "MAGAZIN_API" }, 1), 1);
      /* O socoteala stricata nu scade sub zero si nu e fractie. */
      for (const stricat of [-3, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(refuzuriDeLuatInSeama(salvata(), { sandbox: true, username: "X1" }, stricat), 0);
      assert.equal(refuzuriDeLuatInSeama(salvata(), { sandbox: true, username: "X1" }, 2.9), 2);
    });
  });
});

describe("numarul comenzii trimis la ING (numai cand il da magazinul)", () => {
  test("numarul comenzii, apoi „P” si primele 8 cifre din id-ul platii", () => {
    assert.equal(numarComandaIng("#0123", ID_PLATA), "0123P86faed41");
    assert.equal(numarComandaIng("CL-2026/00077", ID_PLATA), "CL202600077P86faed41");
    assert.equal(numarComandaIng("", ID_PLATA), "0P86faed41");
    assert.equal(numarComandaIng("###", ID_PLATA), "0P86faed41");
  });

  test("⚠ alt numar la fiecare incercare: la ING un numar repetat e „comanda duplicata”", () => {
    const a = numarComandaIng("0123", ID_PLATA);
    const b = numarComandaIng("0123", "ff0b026c-c319-4e0f-af1f-230834b0eaec");
    assert.notEqual(a, b);
  });

  test("cel mult 32 de caractere, numai litere si cifre", () => {
    const lung = numarComandaIng("COMANDA-FOARTE-LUNGA-0000000000000000000000000123", ID_PLATA);
    assert.ok(lung.length <= 32, String(lung.length));
    assert.match(lung, /^[A-Za-z0-9]+$/);
    assert.ok(lung.endsWith("P86faed41"), "coada care face numarul unic nu se taie niciodata");
  });

  test("fara un id de plata adevarat nu se nascoceste un numar", () => {
    assert.throws(() => numarComandaIng("0123", "abc"));
    assert.throws(() => numarComandaIng("0123", ""));
  });
});

describe("cererea de inregistrare (`register.do`)", () => {
  const date = (x: Partial<DateInregistrare> = {}): DateInregistrare => ({
    utilizator: "MAGAZIN_API", parola: PAROLA, sumaBani: 2413,
    adresaIntoarcere: `https://www.edinio.com/api/ingwebpay/intoarcere/${ID_PLATA}`,
    numarComanda: "#0123", numeMagazin: "Căsuța Lumen „SRL”", idPlata: ID_PLATA, cineDaNumarul: "ing", email: "client@exemplu.ro", trimiteEmail: false,
    ...x,
  });

  test("campurile, exact: suma in bani, lei (946), limba, cele doua campuri obligatorii ale ghidului", () => {
    const { campuri, numarTrimis } = corpulInregistrariiIng(date());
    assert.deepEqual(campuri, {
      userName: "MAGAZIN_API",
      password: PAROLA,
      currency: "946",
      amount: "2413",
      returnUrl: `https://www.edinio.com/api/ingwebpay/intoarcere/${ID_PLATA}`,
      description: "Comanda 0123 - Casuta Lumen SRL",
      language: "ro",
      orderBundle: "{}",
      jsonParams: '{"FORCE_3DS2":"true"}',
    });
    assert.equal(numarTrimis, null);
  });

  test("⚠ `orderNumber` pleaca NUMAI cand numarul il da magazinul (o nepotrivire cu banca respinge fiecare plata)", () => {
    assert.ok(!("orderNumber" in corpulInregistrariiIng(date({ cineDaNumarul: "ing" })).campuri));
    const { campuri, numarTrimis } = corpulInregistrariiIng(date({ cineDaNumarul: "magazin" }));
    assert.equal(campuri.orderNumber, "0123P86faed41");
    assert.equal(numarTrimis, "0123P86faed41");
  });

  test("⚠ adresa clientului pleaca la ING numai daca magazinul a pornit confirmarea prin e-mail, si numai una valida", () => {
    assert.ok(!("email" in corpulInregistrariiIng(date({ trimiteEmail: false })).campuri));
    assert.equal(corpulInregistrariiIng(date({ trimiteEmail: true })).campuri.email, "client@exemplu.ro");
    assert.equal(corpulInregistrariiIng(date({ trimiteEmail: true, email: "  client@exemplu.ro " })).campuri.email, "client@exemplu.ro");
    for (const rea of [null, "", "fara-arond", "a@b", "doua adrese@exemplu.ro"]) {
      assert.ok(!("email" in corpulInregistrariiIng(date({ trimiteEmail: true, email: rea })).campuri), String(rea));
    }
  });

  test("nimic in plus: fara `reconciliationId`, fara date personale in descriere", () => {
    const { campuri } = corpulInregistrariiIng(date({ cineDaNumarul: "magazin", trimiteEmail: true }));
    assert.deepEqual(Object.keys(campuri).sort(), [
      "amount", "currency", "description", "email", "jsonParams", "language", "orderBundle", "orderNumber", "password", "returnUrl", "userName",
    ]);
    assert.ok(!campuri.description.includes("client@"));
  });

  test("⚠ o suma gresita nu pleaca la banca", () => {
    for (const rea of [0, -1, 24.13, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
      assert.throws(() => corpulInregistrariiIng(date({ sumaBani: rea })), /Suma/, String(rea));
    }
  });

  test("adresa de intoarcere e https si fara parametri (ING isi adauga singur `orderId`)", () => {
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: "http://www.edinio.com/api/ingwebpay/intoarcere/x" })), /intoarcere/);
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: "https://www.edinio.com/api/ingwebpay/intoarcere/x?a=1" })), /intoarcere/);
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: "https://www.edinio.com/x#y" })), /intoarcere/);
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: "" })), /intoarcere/);
  });

  test("⚠⚠ masina proprie pe http trece NUMAI cu ingaduinta de dezvoltare; alta gazda pe http, niciodata", () => {
    const locala = `http://localhost:3010/api/ingwebpay/intoarcere/${ID_PLATA}`;
    /* Fara ingaduinta (productie, previzualizare, probe): numai https. */
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: locala })), /intoarcere/);
    assert.throws(() => corpulInregistrariiIng(date({ adresaIntoarcere: locala, ingaduieIntoarcereaLocala: false })), /intoarcere/);
    assert.equal(adresaDeIntoarcereBunaIng(locala), false);
    /* Cu ea: adresa pleaca neschimbata. */
    assert.equal(corpulInregistrariiIng(date({ adresaIntoarcere: locala, ingaduieIntoarcereaLocala: true })).campuri.returnUrl, locala);

    for (const buna of [
      "http://localhost/api/x", "http://localhost:3010/api/x", "http://127.0.0.1:3010/api/x", "http://[::1]:3010/api/x",
      "http://magazin.localhost:3010/api/x", "http://localhost:3010/",
    ]) {
      assert.equal(adresaDeIntoarcereBunaIng(buna, true), true, buna);
      assert.equal(adresaDeIntoarcereBunaIng(buna, false), false, buna);
    }
    /* ⚠ Ingaduinta e numai pentru masina proprie: o gazda care doar SEAMANA cu ea ramane refuzata. */
    for (const rea of [
      "http://www.edinio.com/api/x",
      "http://localhost.edinio.com/api/x",
      "http://localhost.evil.example/api/x",
      "http://evil.example/localhost/api/x",
      "http://localhost@evil.example/api/x",
      "http://localhost:3010@evil.example/api/x",
      "http://127.0.0.1.evil.example/api/x",
      "http://127.0.0.2:3010/api/x",
      "http://192.168.1.10:3010/api/x",
      "http://LOCALHOST:3010/api/x",
      "http://localhost:3010",
      "http://localhost:3010/api/x?a=1",
      "http://localhost:3010/api/x#y",
      "http://localhost:3010/api/ x",
      "http://localhost:123456/api/x",
      "ftp://localhost/api/x",
      "//localhost:3010/api/x",
      "",
    ]) {
      assert.equal(adresaDeIntoarcereBunaIng(rea, true), false, rea);
    }
    /* https ramane bun cu ori fara ingaduinta, si tot fara parametri. */
    assert.equal(adresaDeIntoarcereBunaIng("https://www.edinio.com/api/x", true), true);
    assert.equal(adresaDeIntoarcereBunaIng("https://www.edinio.com/api/x", false), true);
    assert.equal(adresaDeIntoarcereBunaIng("https://www.edinio.com/api/x?a=1", true), false);
  });

  test("descrierea e ASCII: fara diacritice, fara ghilimele, fara randuri noi", () => {
    assert.equal(descriereaPlatiiIng("#0123", "Căsuța Lumen „SRL”"), "Comanda 0123 - Casuta Lumen SRL");
    assert.equal(descriereaPlatiiIng("0123", 'Magazin "cu" \\ ghilimele\nsi rand nou'), "Comanda 0123 - Magazin cu ghilimele si rand nou");
    assert.equal(descriereaPlatiiIng("0123", "Șțăîâ ȘȚĂÎÂ"), "Comanda 0123 - Staia STAIA");
    assert.equal(descriereaPlatiiIng("", ""), "Comanda fara numar");
    assert.match(descriereaPlatiiIng("0123", "É".repeat(300)), /^[\x20-\x7E]{1,120}$/);
  });

  test("corpul se trimite ca formular, cu adresa de intoarcere codata O SINGURA data", () => {
    const corp = new URLSearchParams(corpulInregistrariiIng(date()).campuri).toString();
    assert.ok(corp.includes(`returnUrl=https%3A%2F%2Fwww.edinio.com%2Fapi%2Fingwebpay%2Fintoarcere%2F${ID_PLATA}`));
    assert.ok(!corp.includes("%253A"), "nicio codare dubla");
    assert.ok(corp.includes("jsonParams=%7B%22FORCE_3DS2%22%3A%22true%22%7D"));
    assert.ok(corp.includes("orderBundle=%7B%7D"));
  });
});

describe("se poate intreba ING despre o plata cu datele salvate acum? (`piedicaIntrebariiIng`)", () => {
  const cfg = citesteConfigIngwebpay(buna());
  const plata = { mediu: "test", utilizator: "MAGAZIN_API" };

  test("aceleasi date ca la pornirea platii, cu parola in clar si nerefuzate: se poate", () => {
    assert.equal(piedicaIntrebariiIng(cfg, plata), null);
    assert.equal(piedicaIntrebariiIng({ ...cfg, sandbox: false }, { ...plata, mediu: "live" }), null);
  });

  test("⚠ magazin DECONECTAT (fara configurare ori fara utilizator): e spus aparte, nu ca „alte date”", () => {
    assert.equal(piedicaIntrebariiIng(null, plata), "deconectat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, username: "" }, plata), "deconectat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, username: "" }, { ...plata, utilizator: "" }), "deconectat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, username: "" }, { ...plata, utilizator: null }), "deconectat");
    /* Bate si intrerupatorul, si parola: fara cont nu e nimic de scris din nou „la pasul 2”, e de reconectat. */
    assert.equal(piedicaIntrebariiIng({ ...cfg, username: "", acces_refuzat_la: "x" }, plata), "deconectat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, username: "", password: "" }, plata), "deconectat");
  });

  test("alt utilizator, alt mediu ori plata fara utilizator: sunt ALTE date", () => {
    assert.equal(piedicaIntrebariiIng(cfg, { ...plata, mediu: "live" }), "alte_date");
    assert.equal(piedicaIntrebariiIng({ ...cfg, sandbox: false }, plata), "alte_date");
    assert.equal(piedicaIntrebariiIng(cfg, { ...plata, utilizator: "ALT_UTILIZATOR" }), "alte_date");
    assert.equal(piedicaIntrebariiIng(cfg, { ...plata, utilizator: null }), "alte_date");
    assert.equal(piedicaIntrebariiIng(cfg, { ...plata, utilizator: "" }), "alte_date");
    /* Utilizatorul se compara litera cu litera: nu stim daca ING deosebeste literele mari de cele mici. */
    assert.equal(piedicaIntrebariiIng(cfg, { ...plata, utilizator: "magazin_api" }), "alte_date");
  });

  test("⚠⚠ datele REFUZATE de ING opresc intrebarea, cu parola buna ori nu", () => {
    assert.equal(piedicaIntrebariiIng({ ...cfg, acces_refuzat_la: "2026-12-06T10:00:00.000Z" }, plata), "acces_refuzat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, acces_refuzat_la: "orice" }, plata), "acces_refuzat");
    assert.equal(piedicaIntrebariiIng({ ...cfg, acces_refuzat_la: "x", password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, plata), "acces_refuzat");
  });

  test("⚠ parola ramasa cifrata, goala ori cu forma gresita nu se trimite la banca", () => {
    for (const password of ["enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "", "cu\nrand nou", "x".repeat(129)]) {
      assert.equal(piedicaIntrebariiIng({ ...cfg, password }, plata), "parola_necitita", JSON.stringify(password));
    }
  });

  test("⚠ intai CONTUL: o plata a altui cont ramane „alte date” si cand datele de acum sunt refuzate ori necitite", () => {
    const alta = { mediu: "live", utilizator: "MAGAZIN_API" };
    assert.equal(piedicaIntrebariiIng({ ...cfg, acces_refuzat_la: "x" }, alta), "alte_date");
    assert.equal(piedicaIntrebariiIng({ ...cfg, password: "" }, alta), "alte_date");
  });
});

describe("intrebarea despre stare", () => {
  test("aceiasi patru parametri la amandoua serviciile", () => {
    assert.deepEqual(corpulIntrebariiIng({ utilizator: "MAGAZIN_API", parola: PAROLA, ingOrderId: ID_PLATA }), {
      userName: "MAGAZIN_API", password: PAROLA, orderId: ID_PLATA, language: "ro",
    });
  });
});
