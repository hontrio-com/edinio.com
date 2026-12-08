import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BACKREF_MAXIM, ORDIN_LIBRAPAY, ORDIN_VALID, adresaIntoarceriiLibrapay, baniDinSumaLibrapay, clipaDinTimestampLibrapay,
  dateCustomLibrapay, dateCustomTablou, descriereLibrapay, faraDiacritice, ordinLibrapay, sumaLibrapay,
  timestampLibrapay, type DateCustom,
} from "./cerere";
import {
  CHEIE_HEX_VALIDA, LIBRAPAY_ADRESA_REALA, LIBRAPAY_ADRESA_TEST, LIBRAPAY_CONFIG_IMPLICITA, adresaPlatiiLibrapay,
  citesteConfigLibrapay, gresealaConfigLibrapay, greseliConfigLibrapay, identificatoriLibrapay, identificatoriNeobisnuiti,
  librapayGata, librapayPoateSemna,
} from "./config";
import { processorReadiness, resolvePaymentMethods } from "@/lib/payment-methods";
import { serializeazaPhp, serializeazaPhpBase64 } from "./serializare-php";

const text = (o: Uint8Array) => Buffer.from(o).toString("utf8");

describe("serialize() din PHP", () => {
  test("⚠⚠ acelasi rezultat ca PHP-ul adevarat (8.4), octet cu octet", () => {
    /*
     * Constanta de mai jos e iesirea lui `base64_encode(serialize(json_decode(..., true)))` din PHP 8.4.26, rulat pe
     * exact acest tablou (05.12.2026). Nu e scrisa de mana.
     */
    const dinPhp = "YToyOntzOjEyOiJQcm9kdWN0c0RhdGEiO2E6MTp7aTowO2E6Mjp7czo4OiJJdGVtTmFtZSI7czoxMjoiQ29tYW5kYSAxMzYyIjtzOjU6IlByaWNlIjtzOjU6Ijc2Ljk1Ijt9fXM6ODoiVXNlckRhdGEiO2E6Mjp7czo1OiJFbWFpbCI7czo2OiJhQGIucm8iO3M6NDoiTmFtZSI7czoxNToiU3RlZmFuIGNlbCBNYXJlIjt9fQ==";
    assert.equal(
      serializeazaPhpBase64({
        ProductsData: [{ ItemName: "Comanda 1362", Price: "76.95" }],
        UserData: { Email: "a@b.ro", Name: "Stefan cel Mare" },
      }),
      dinPhp,
    );
  });

  test("⚠ lungimea unui sir e in OCTETI: „Casă” are cinci", () => {
    assert.equal(text(serializeazaPhp({ a: "Casă" })), 'a:1:{s:1:"a";s:5:"Casă";}');
  });

  test("lista are chei intregi de la zero; sirul gol si ghilimelele raman cum sunt", () => {
    assert.equal(text(serializeazaPhp(["x", ""])), 'a:2:{i:0;s:1:"x";i:1;s:0:"";}');
    assert.equal(text(serializeazaPhp('a"b;c')), 's:5:"a"b;c";');
    assert.equal(text(serializeazaPhp({})), "a:0:{}");
  });

  test("o cheie care arata a intreg devine cheie intreaga, ca in PHP; „05” ramane text", () => {
    assert.equal(text(serializeazaPhp({ x: "a", "5": "b" })), 'a:2:{i:5;s:1:"b";s:1:"x";s:1:"a";}');
    assert.equal(text(serializeazaPhp({ "05": "b" })), 'a:1:{s:2:"05";s:1:"b";}');
  });
});

describe("suma", () => {
  test("exact doua zecimale cu punct, fara separator de mii", () => {
    assert.equal(sumaLibrapay(7695), "76.95");
    assert.equal(sumaLibrapay(3000), "30.00");
    assert.equal(sumaLibrapay(5), "0.05");
    assert.equal(sumaLibrapay(1120383), "11203.83");
    assert.equal(sumaLibrapay(99999999999), "999999999.99");
  });

  test("⚠ o suma care nu e un numar intreg pozitiv de bani arunca", () => {
    for (const rea of [0, -1, 76.95, NaN, Infinity, 100000000000]) assert.throws(() => sumaLibrapay(rea), String(rea));
  });

  test("suma din raspuns: forma noastra si cele care inseamna acelasi numar", () => {
    assert.equal(baniDinSumaLibrapay("76.95"), 7695);
    assert.equal(baniDinSumaLibrapay("76.9"), 7690);
    assert.equal(baniDinSumaLibrapay("76"), 7600);
    assert.equal(baniDinSumaLibrapay("0.00"), 0);
    assert.equal(baniDinSumaLibrapay("11203.83"), 1120383);
  });

  test("⚠⚠ orice altceva nu e o suma (si `null` nu e niciodata „aceeasi suma”)", () => {
    for (const rea of ["", " ", "76,95", "76.955", "-76.95", "+76.95", "76.95 ", " 76.95", "1e3", "76.", ".95", "11,203.83", "abc", "0x10"]) {
      assert.equal(baniDinSumaLibrapay(rea), null, `„${rea}”`);
    }
  });

  test("dus-intors: ce trimitem se citeste la loc la fel", () => {
    for (const bani of [1, 99, 100, 7695, 123456, 99999999999]) assert.equal(baniDinSumaLibrapay(sumaLibrapay(bani)), bani);
  });
});

describe("ORDER", () => {
  test("cifrele numarului de comanda si noua cifre la intamplare", () => {
    assert.equal(ordinLibrapay("#1362", "123456789012"), "1362123456789");
    assert.equal(ordinLibrapay("1362", "000000000999"), "1362000000000");
    assert.equal(ordinLibrapay("#0281", "123456789012"), "281123456789");
  });

  test("numar lung: ultimele sase cifre, fara zerourile din fata", () => {
    assert.equal(ordinLibrapay("2026-000123", "123456789012"), "123123456789");
    assert.equal(ordinLibrapay("CMD-98765432", "123456789012"), "765432123456789");
  });

  test("fara nicio cifra (ori numai zerouri): douasprezece cifre la intamplare, fara zero in fata", () => {
    assert.equal(ordinLibrapay("ABC", "023456789012"), "123456789012");
    assert.equal(ordinLibrapay("#0000", "923456789012"), "923456789012");
    assert.equal(ordinLibrapay("", "000000000000"), "100000000000");
  });

  test("⚠ orice numar de comanda da un ORDER valid la LibraPay: 6-19 cifre, fara zero in fata, cel mult 15", () => {
    for (const numar of ["#1", "1362", "#0281", "999999", "1234567890123", "ABC", "", "  ", "#000001", "0"]) {
      for (const cifre of ["000000000000", "999999999999", "012345678901"]) {
        const o = ordinLibrapay(numar, cifre);
        assert.match(o, ORDIN_VALID, `${numar} / ${cifre} -> ${o}`);
        assert.match(o, ORDIN_LIBRAPAY);
        assert.ok(Number(o) < Number.MAX_SAFE_INTEGER, o);
      }
    }
  });

  test("cifrele la intamplare se cer exact 12", () => {
    for (const rele of ["", "12345678901", "1234567890123", "12345678901a"]) assert.throws(() => ordinLibrapay("1362", rele));
  });
});

describe("DESC", () => {
  test("numarul comenzii, magazinul cat incape si ORDER-ul platii", () => {
    assert.equal(descriereLibrapay("#1362", "Casa Lumen", "1362123456789"), "Comanda 1362 Casa Lumen ref 1362123456789");
  });

  test("⚠ fara diacritice si fara semne care cer escapare intr-o adresa", () => {
    const d = descriereLibrapay("#1362", "Brânză & Șuncă 100% +bio", "1362123456789");
    assert.match(d, /^[A-Za-z0-9 ._-]+$/);
    assert.ok(d.startsWith("Comanda 1362 Branza Sunca 100"), d);
    assert.ok(d.endsWith(" ref 1362123456789"), d);
  });

  test("⚠ cel mult 50 de caractere, iar ORDER-ul nu se taie niciodata", () => {
    const lung = descriereLibrapay("COMANDA-FOARTE-LUNGA-123456789", "Magazinul cu cel mai lung nume din lume", "765432123456789");
    assert.ok(lung.length <= 50, `${lung.length}: ${lung}`);
    assert.ok(lung.endsWith(" ref 765432123456789"), lung);
    for (const magazin of ["", "A", "Casa Lumen", "Magazinul cu cel mai lung nume din lume"]) {
      for (const numar of ["", "#1", "#1362", "2026-000123", "COMANDA-FOARTE-LUNGA-123456789"]) {
        const d = descriereLibrapay(numar, magazin, "765432123456789");
        assert.ok(d.length >= 1 && d.length <= 50, d);
        assert.ok(d.endsWith(" ref 765432123456789"), d);
        assert.equal(d, d.trim());
        assert.ok(!/ {2}/.test(d), d);
      }
    }
  });

  test("fara numar de comanda si fara magazin ramane „Comanda ref ...”", () => {
    assert.equal(descriereLibrapay("", "", "123456789012"), "Comanda ref 123456789012");
  });
});

describe("TIMESTAMP", () => {
  test("ora GMT, 14 cifre, ca `gmdate(\"YmdHis\")`", () => {
    assert.equal(timestampLibrapay(new Date("2026-12-05T08:03:09.999Z")), "20261205080309");
    assert.equal(timestampLibrapay(new Date("2027-01-01T01:30:00+02:00")), "20261231233000");
  });

  test("clipa din raspuns, de aratat: citita ca GMT; o valoare stricata e `null`", () => {
    assert.equal(clipaDinTimestampLibrapay("20180807190200"), "2018-08-07T19:02:00.000Z");
    for (const rea of ["", "2018080719020", "201808071902000", "20181307190200", "20180230190200", "20180807250200", "abcdefghijklmn"]) {
      assert.equal(clipaDinTimestampLibrapay(rea), null, rea);
    }
  });
});

describe("BACKREF", () => {
  const APP = "https://www.edinio.com";

  test("pe domeniul magazinului cand are unul; altfel pe platforma", () => {
    assert.equal(adresaIntoarceriiLibrapay("https://www.esafe.ro", APP), "https://www.esafe.ro/api/librapay/intoarcere");
    assert.equal(adresaIntoarceriiLibrapay("https://www.esafe.ro/", APP), "https://www.esafe.ro/api/librapay/intoarcere");
    assert.equal(adresaIntoarceriiLibrapay(null, APP), "https://www.edinio.com/api/librapay/intoarcere");
    assert.equal(adresaIntoarceriiLibrapay("", `${APP}/`), "https://www.edinio.com/api/librapay/intoarcere");
  });

  test("⚠ cel mult 80 de caractere: un domeniu prea lung cade pe adresa platformei", () => {
    const lung = `https://www.${"a".repeat(50)}.ro`;
    assert.ok(`${lung}/api/librapay/intoarcere`.length > BACKREF_MAXIM);
    assert.equal(adresaIntoarceriiLibrapay(lung, APP), "https://www.edinio.com/api/librapay/intoarcere");
    const laLimita = `https://${"a".repeat(45)}.ro`;
    assert.equal(`${laLimita}/api/librapay/intoarcere`.length, 80);
    assert.equal(adresaIntoarceriiLibrapay(laLimita, APP), `${laLimita}/api/librapay/intoarcere`);
  });

  test("⚠ fara variabile in adresa (cu ele, raspunsul ar veni prin POST) si numai https", () => {
    assert.ok(!adresaIntoarceriiLibrapay("https://www.esafe.ro", APP).includes("?"));
    assert.equal(adresaIntoarceriiLibrapay("http://www.esafe.ro", APP), "https://www.edinio.com/api/librapay/intoarcere");
    assert.equal(adresaIntoarceriiLibrapay("https://magazin cu spatii.ro", APP), "https://www.edinio.com/api/librapay/intoarcere");
    assert.equal(adresaIntoarceriiLibrapay("https://ștefan.ro", APP), "https://www.edinio.com/api/librapay/intoarcere");
  });
});

describe("DATA_CUSTOM", () => {
  const BAZA: DateCustom = {
    numarComanda: "#1362",
    ordin: "1362123456789",
    sumaBani: 7695,
    numeMagazin: "Casa Lumen",
    emailComerciant: "plati@casalumen.ro",
    client: { nume: "Ștefan Țăranu", email: "stefan@example.com", telefon: "0722 123 456" },
    livrare: { adresa: "Str. Învățătorului nr. 5, bl. A", oras: "Iași", judet: "Iași", codPostal: "700001", tara: null },
    firma: null,
  };
  const OBLIGATORII = [
    "Email", "Name", "Phone", "BillingEmail", "BillingName", "BillingPhone", "BillingCity", "BillingCountry",
    "ShippingEmail", "ShippingName", "ShippingAddress", "ShippingPhone", "ShippingCity", "ShippingCountry",
  ];

  test("un singur produs, cu totalul comenzii, si campurile obligatorii ale produsului", () => {
    const t = dateCustomTablou(BAZA);
    assert.deepEqual(t.ProductsData, [{
      ItemName: "Comanda 1362", ItemDesc: "Comanda 1362 Casa Lumen", Categ: "Comanda online", Quantity: "1", Price: "76.95", ProductId: "1362",
    }]);
  });

  test("⚠ toate campurile obligatorii ale clientului pleaca, fara diacritice", () => {
    const u = dateCustomTablou(BAZA).UserData;
    for (const k of OBLIGATORII) assert.ok(u[k] && u[k].length > 0, k);
    assert.equal(u.Name, "Stefan Taranu");
    assert.equal(u.ShippingAddress, "Str. Invatatorului nr. 5, bl. A");
    assert.equal(u.ShippingCity, "Iasi");
    assert.equal(u.ShippingDistrict, "Iasi");
    assert.equal(u.ShippingPostalCode, "700001");
    assert.equal(u.ShippingCountry, "Romania");
    assert.equal(u.BillingName, "Stefan Taranu");
    assert.equal(u.Email, "stefan@example.com");
    for (const v of Object.values(u)) assert.match(v, /^[ -~]+$/);
  });

  test("⚠ comanda fara e-mail (ori cu unul stricat ori prea lung) pleaca cu adresa comerciantului, nu cu un camp gol", () => {
    for (const email of [null, "", "nu-e-email", `${"a".repeat(45)}@example.com`, "ștefan@example.com"]) {
      const u = dateCustomTablou({ ...BAZA, client: { ...BAZA.client, email } }).UserData;
      assert.equal(u.Email, "plati@casalumen.ro", String(email));
      assert.equal(u.BillingEmail, "plati@casalumen.ro");
      assert.equal(u.ShippingEmail, "plati@casalumen.ro");
    }
  });

  test("valorile obligatorii care lipsesc de pe comanda devin o liniuta, nu un sir gol", () => {
    const u = dateCustomTablou({
      ...BAZA,
      client: { nume: "", email: null, telefon: null },
      livrare: { adresa: null, oras: "", judet: null, codPostal: null, tara: null },
    }).UserData;
    for (const k of OBLIGATORII) assert.ok(u[k].length > 0, k);
    assert.equal(u.Name, "Client");
    assert.equal(u.Phone, "-");
    assert.equal(u.ShippingAddress, "-");
    assert.equal(u.ShippingCity, "-");
    assert.ok(!("ShippingDistrict" in u) && !("ShippingPostalCode" in u) && !("BillingID" in u) && !("CNP" in u));
  });

  test("factura pe firma: numele, CUI-ul si adresa firmei la facturare; livrarea ramane a clientului", () => {
    const u = dateCustomTablou({
      ...BAZA,
      firma: { nume: "Lumen Design SRL", cui: "RO 12345678", adresa: "Bd. Unirii 10", oras: "București", judet: "București" },
    }).UserData;
    assert.equal(u.BillingName, "Lumen Design SRL");
    assert.equal(u.BillingID, "RO12345678");
    assert.equal(u.BillingAddress, "Bd. Unirii 10");
    assert.equal(u.BillingCity, "Bucuresti");
    assert.equal(u.BillingDistrict, "Bucuresti");
    assert.equal(u.ShippingName, "Stefan Taranu");
    assert.equal(u.ShippingCity, "Iasi");
    assert.ok(!("BillingPostalCode" in u));
  });

  test("limitele de lungime din manual se respecta", () => {
    const u = dateCustomTablou({
      ...BAZA,
      client: { nume: "N".repeat(300), email: "stefan@example.com", telefon: "0".repeat(100) },
      livrare: { adresa: "A".repeat(400), oras: "O".repeat(90), judet: "J".repeat(90), codPostal: "7".repeat(90), tara: "HU" },
      firma: { nume: "F".repeat(300), cui: "1".repeat(40), adresa: "B".repeat(400), oras: "C".repeat(90), judet: "D".repeat(90) },
    }).UserData;
    assert.equal(u.Name.length, 100);
    assert.equal(u.Phone.length, 50);
    assert.equal(u.ShippingAddress.length, 255);
    assert.equal(u.ShippingCity.length, 50);
    assert.equal(u.BillingName.length, 100);
    assert.equal(u.BillingID.length, 15);
    assert.equal(u.BillingAddress.length, 255);
    assert.equal(u.ShippingCountry, "HU");
    const p = dateCustomTablou({ ...BAZA, numarComanda: "X".repeat(80), numeMagazin: "M".repeat(80) }).ProductsData[0];
    assert.ok(p.ItemName.length <= 50 && p.ItemDesc.length <= 50 && p.ProductId.length <= 19);
  });

  test("codarea: base64 al tabloului serializat, cu cele doua chei din manual", () => {
    const brut = Buffer.from(dateCustomLibrapay(BAZA), "base64").toString("latin1");
    assert.ok(brut.startsWith('a:2:{s:12:"ProductsData";a:1:{i:0;a:6:{s:8:"ItemName";s:12:"Comanda 1362";'), brut.slice(0, 90));
    assert.ok(brut.includes('s:8:"UserData";a:'), brut);
    assert.ok(brut.endsWith("}}"));
  });

  test("fara diacritice: literele romanesti, cele cu sedila si alte alfabete", () => {
    assert.equal(faraDiacritice("ĂÂÎȘȚ ăâîșț ŞŢ şţ"), "AAIST aaist ST st");
    assert.equal(faraDiacritice("Straße  Łódź\tØre"), "Strasse Lodz Ore");
    assert.equal(faraDiacritice("Иван 北京 ok"), "ok");
    assert.equal(faraDiacritice(null), "");
  });
});

describe("configurarea", () => {
  const BUNA = {
    enabled: true, sandbox: false, merchant_name: "Casa Lumen SRL", merchant_url: "www.casalumen.ro",
    merchant_email: "plati@casalumen.ro", merchant_id: "000000088002369", terminal: "88002369",
    merchant_key: "00112233445566778899AABBCCDDEEFF",
  };

  test("o configurare goala nu arunca si nu e gata; implicit, mediul de test", () => {
    for (const raw of [null, undefined, "x", 5, [], {}]) {
      assert.deepEqual(citesteConfigLibrapay(raw), LIBRAPAY_CONFIG_IMPLICITA);
      assert.equal(librapayGata(raw), false);
    }
    assert.equal(LIBRAPAY_CONFIG_IMPLICITA.sandbox, true);
    assert.equal(LIBRAPAY_CONFIG_IMPLICITA.enabled, false);
  });

  test("gata numai pornita si cu tot ce intra in semnatura", () => {
    assert.equal(librapayGata(BUNA), true);
    assert.equal(librapayGata({ ...BUNA, enabled: false }), false);
    for (const camp of ["merchant_name", "merchant_url", "merchant_email", "merchant_id", "terminal", "merchant_key"]) {
      assert.equal(librapayGata({ ...BUNA, [camp]: "" }), false, camp);
    }
    assert.equal(librapayGata({ ...BUNA, merchant_id: "88002369" }), false);
    assert.equal(librapayGata({ ...BUNA, terminal: "8800236" }), false);
    assert.equal(librapayGata({ ...BUNA, merchant_key: "0011223" }), false);
    assert.equal(librapayGata({ ...BUNA, merchant_key: "nu-e-cheie" }), false);
  });

  test("⚠⚠ cheia NEDECRIPTATA (`enc.v1.…`, cum o vede clientul omului): gata de oferit, dar NU de semnat", () => {
    /* `store_settings` decripteaza numai pentru cheia de serviciu. Setarile si lista de integrari citesc cu clientul
       omului: cu regula care cerea cheia in clar, randul LibraPay lipsea din Metode de plata, desi magazinul incasa. */
    const NEDECRIPTATA = { ...BUNA, merchant_key: "enc.v1.kJ8xZ0Zb3mQ2c1dVb0tKc2xhZGpmbGFrc2pkZmxha3NqZGZsYWtzamRmbA==" };
    assert.equal(librapayGata(NEDECRIPTATA), true);
    assert.equal(librapayPoateSemna(NEDECRIPTATA), false);
    assert.equal(librapayPoateSemna(BUNA), true);
    /* Restul regulii ramane intreg si cu cheia nedecriptata. */
    assert.equal(librapayGata({ ...NEDECRIPTATA, enabled: false }), false);
    assert.equal(librapayGata({ ...NEDECRIPTATA, merchant_url: "" }), false);
    assert.equal(librapayGata({ ...NEDECRIPTATA, terminal: "8800236" }), false);
    /* Numai prefixul vederii: un sir oarecare ori unul care doar contine marcajul nu e o cheie. */
    assert.equal(librapayGata({ ...BUNA, merchant_key: "xenc.v1.abc" }), false);
    assert.equal(librapayGata({ ...BUNA, merchant_key: "enc.v2.abc" }), false);
    for (const camp of ["merchant_name", "merchant_url", "merchant_email", "merchant_id", "terminal", "merchant_key"]) {
      assert.equal(librapayPoateSemna({ ...BUNA, [camp]: "" }), false, camp);
    }
    assert.equal(librapayPoateSemna({ ...BUNA, enabled: false }), false);
    /* In Setari: randul LibraPay apare (adaugat singur, pornit), ca al oricarui procesator gata. */
    const gata = processorReadiness({ librapay_config: NEDECRIPTATA });
    assert.equal(gata.librapay, true);
    assert.deepEqual(resolvePaymentMethods([{ type: "cash_on_delivery", enabled: true, label: "Ramburs la curier" }], gata).map((m) => m.type), ["cash_on_delivery", "librapay"]);
  });

  test("⚠⚠ numele, adresa si e-mailul comerciantului raman EXACT cum au fost scrise (intra in semnatura)", () => {
    const c = citesteConfigLibrapay({ ...BUNA, merchant_name: "  S.C. Casa  Lumen S.R.L. ", merchant_url: "WWW.CasaLumen.ro/", merchant_email: " Plati@CasaLumen.ro " });
    assert.equal(c.merchant_name, "S.C. Casa  Lumen S.R.L.");
    assert.equal(c.merchant_url, "WWW.CasaLumen.ro/");
    assert.equal(c.merchant_email, "Plati@CasaLumen.ro");
  });

  test("cheia se curata de spatii; ID-ul si terminalul, de tot ce nu e cifra", () => {
    const c = citesteConfigLibrapay({ ...BUNA, merchant_key: " 0011 2233 4455 6677 8899 AABB CCDD EEFF ", merchant_id: "0000000-88002369", terminal: " 8800 2369 " });
    assert.equal(c.merchant_key, "00112233445566778899AABBCCDDEEFF");
    assert.equal(c.merchant_id, "000000088002369");
    assert.equal(c.terminal, "88002369");
  });

  test("ID Merchant si Terminalul din ce scrie omul: 15 cifre ori numai cele 8 ale terminalului", () => {
    assert.deepEqual(identificatoriLibrapay("000000088002369", ""), { merchant_id: "000000088002369", terminal: "88002369" });
    assert.deepEqual(identificatoriLibrapay("88002369", ""), { merchant_id: "000000088002369", terminal: "88002369" });
    assert.deepEqual(identificatoriLibrapay("123456788002369", "11112222"), { merchant_id: "123456788002369", terminal: "11112222" });
    assert.ok("eroare" in identificatoriLibrapay("", ""));
    assert.ok("eroare" in identificatoriLibrapay("1234", ""));
    assert.ok("eroare" in identificatoriLibrapay("000000088002369", "123"));
    assert.equal(identificatoriNeobisnuiti({ merchant_id: "000000088002369", terminal: "88002369" }), false);
    assert.equal(identificatoriNeobisnuiti({ merchant_id: "123456788002369", terminal: "88002369" }), true);
  });

  test("greselile de forma, in cuvintele comerciantului; cheia goala e primita (inseamna „pastreaz-o”)", () => {
    const c = citesteConfigLibrapay(BUNA);
    assert.equal(greseliConfigLibrapay(c), null);
    assert.equal(greseliConfigLibrapay({ ...c, merchant_key: "" }), null);
    assert.match(greseliConfigLibrapay({ ...c, merchant_name: "" })!, /Nume merchant/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_name: "x".repeat(51) })!, /50 de caractere/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_name: "ă".repeat(26) })!, /50 de caractere/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_url: "" })!, /URL merchant/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_email: "nu-e-email" })!, /Merchant Email/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_id: "123" })!, /15 cifre/);
    assert.match(greseliConfigLibrapay({ ...c, terminal: "123" })!, /8 cifre/);
    assert.match(greseliConfigLibrapay({ ...c, merchant_key: "xyz" })!, /Merchant Key/);
  });

  test("fiecare greseala isi numeste campul (panoul o arata sub el), iar textul e acelasi", () => {
    const c = citesteConfigLibrapay(BUNA);
    assert.equal(gresealaConfigLibrapay(c), null);
    const cazuri = [
      [{ merchant_name: "" }, "merchant_name"], [{ merchant_name: "x".repeat(51) }, "merchant_name"],
      [{ merchant_url: "" }, "merchant_url"], [{ merchant_url: "x".repeat(51) }, "merchant_url"],
      [{ merchant_email: "" }, "merchant_email"], [{ merchant_email: "nu-e-email" }, "merchant_email"],
      [{ merchant_id: "123" }, "merchant_id"], [{ terminal: "123" }, "terminal"], [{ merchant_key: "xyz" }, "merchant_key"],
    ] as const;
    for (const [peste, camp] of cazuri) {
      const g = gresealaConfigLibrapay({ ...c, ...peste });
      assert.equal(g?.camp, camp, JSON.stringify(peste));
      assert.equal(g?.mesaj, greseliConfigLibrapay({ ...c, ...peste }));
    }
  });

  test("⚠ configurarea nu are „titlu afisat”: eticheta se schimba doar in Setari, la Metode de plata", () => {
    /* La ceilalti procesatori `title` se salveaza si nu il citeste nimeni. Aici nu exista, nici daca vine din afara. */
    assert.ok(!("title" in LIBRAPAY_CONFIG_IMPLICITA));
    assert.ok(!("title" in citesteConfigLibrapay({ ...BUNA, title: "Alt titlu" })));
  });

  test("cheia: hexazecimal, numar par de cifre, intre 16 si 128", () => {
    assert.match("00112233445566778899AABBCCDDEEFF", CHEIE_HEX_VALIDA);
    assert.match("00112233445566778899aabbccddeeff", CHEIE_HEX_VALIDA);
    assert.match("0011223344556677", CHEIE_HEX_VALIDA);
    for (const rea of ["", "00112233445566", "001122334455667", "0011223344556677889g", "00 11 22 33 44 55 66 77", "a".repeat(130)]) {
      assert.doesNotMatch(rea, CHEIE_HEX_VALIDA, rea);
    }
  });

  test("adresa paginii de plata: cea de test si cea reala, din manual", () => {
    assert.equal(adresaPlatiiLibrapay(true), LIBRAPAY_ADRESA_TEST);
    assert.equal(adresaPlatiiLibrapay(false), LIBRAPAY_ADRESA_REALA);
    assert.equal(LIBRAPAY_ADRESA_TEST, "https://merchant.librapay.ro/pay_auth.php");
    assert.equal(LIBRAPAY_ADRESA_REALA, "https://secure.librapay.ro/pay_auth.php");
  });
});
