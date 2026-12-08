import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CAMPURI_RASPUNS, citesteCampuriFormData, citesteCampuriUrlencoded, raspunsDinCampuri, semneaza, semneazaCererea,
  sirulCererii, sirulRaspunsului, verificaRaspunsul, type CampuriRaspunsBrute, type NumeCampRaspuns,
} from "./semnatura";

/*
 * ═══ SEMNATURA LIBRAPAY, PROBATA PE CE AU PUBLICAT EI ═══
 *
 * 1. Exemplul din manualul oficial (`LibraPay_implementation_documentation_EN.pdf`, capitolul IV.4): valorile, sirul,
 *    cheia si rezultatul. Daca asta trece, sunt bune ordinea campurilor cererii, lungimile, liniuta pentru NULL,
 *    cheia facuta binara si HMAC-SHA1 cu majuscule.
 * 2. Un raspuns real din august 2018 (din probele bibliotecii publice `paytic/omnipay-librapay`), care isi purta
 *    propriul camp `STRING`: sirul semnat, facut de LibraPay. Cheia acelui comerciant nu o avem (si nu o cautam), deci
 *    se probeaza ORDINEA si FORMA sirului raspunsului, nu HMAC-ul lui.
 */

const CHEIA_DIN_MANUAL = "00112233445566778899AABBCCDDEEFF";

const CEREREA_DIN_MANUAL = {
  amount: "11.48",
  currency: "USD",
  order: "771446",
  desc: "IT Books. Qty: 2",
  merchName: "Books Online Inc.",
  merchUrl: "www.sample.com",
  merchant: "123456789012345",
  terminal: "99999999",
  email: "pgw@mail.sample.com",
  trtype: "1",
  timestamp: "20030105153021",
  nonce: "F2B2DD7E603A7ADA",
  backref: "https://www.sample.com/shop/reply",
};

const oct = (s: string) => Buffer.from(s, "utf8");

function brute(c: Partial<Record<NumeCampRaspuns, string>>): CampuriRaspunsBrute {
  const out = {} as CampuriRaspunsBrute;
  for (const nume of CAMPURI_RASPUNS) out[nume] = oct(c[nume] ?? "");
  return out;
}

const RASPUNS_REAL_2018 = brute({
  TERMINAL: "88002369", TRTYPE: "0", ORDER: "100005", AMOUNT: "3.49", CURRENCY: "RON", DESC: "Comanda online #100005",
  ACTION: "0", RC: "00", MESSAGE: "Approved", RRN: "494108027545", INT_REF: "9121996457I63PCK", APPROVAL: "Z73S",
  TIMESTAMP: "20180807190200", NONCE: "5a4cacbc879f7d85f3992aeb928a89f0",
});
const SIRUL_LOR_2018 = "88800236910610000543.493RON22Comanda online #100005102008Approved12494108027545169121996457I63PCK4Z73S1420180807190200325a4cacbc879f7d85f3992aeb928a89f0";

describe("cererea: exemplul din manualul oficial", () => {
  test("sirul semnat e litera cu litera cel din manual", () => {
    assert.equal(
      sirulCererii(CEREREA_DIN_MANUAL).toString("utf8"),
      "511.483USD677144616IT Books. Qty: 217Books Online Inc.14www.sample.com1512345678901234589999999919pgw@mail.sample.com11--142003010515302116F2B2DD7E603A7ADA33https://www.sample.com/shop/reply",
    );
  });

  test("⚠⚠ HMAC-SHA1 cu cheia din manual da exact rezultatul din manual", () => {
    assert.equal(semneazaCererea(CEREREA_DIN_MANUAL, CHEIA_DIN_MANUAL), "FACC882CA67E109E409E3974DDEDA8AAB13A5E48");
  });

  test("cheia se citeste ca hexazecimal, fie cu litere mari, fie mici", () => {
    assert.equal(semneazaCererea(CEREREA_DIN_MANUAL, CHEIA_DIN_MANUAL.toLowerCase()), "FACC882CA67E109E409E3974DDEDA8AAB13A5E48");
  });

  test("⚠ o cheie goala, cu alte caractere ori cu numar impar de cifre NU semneaza nimic", () => {
    for (const rea of ["", "   ", "xyz", "0011223", "00112233445566778899AABBCCDDEEFG"]) {
      assert.equal(semneaza("orice", rea), null, `„${rea}” a semnat`);
    }
  });

  test("o singura litera schimbata in oricare camp schimba semnatura", () => {
    const buna = semneazaCererea(CEREREA_DIN_MANUAL, CHEIA_DIN_MANUAL);
    for (const camp of Object.keys(CEREREA_DIN_MANUAL) as (keyof typeof CEREREA_DIN_MANUAL)[]) {
      const alta = { ...CEREREA_DIN_MANUAL, [camp]: `${CEREREA_DIN_MANUAL[camp]}x` };
      assert.notEqual(semneazaCererea(alta, CHEIA_DIN_MANUAL), buna, camp);
    }
  });

  test("⚠ lungimea e in OCTETI, ca `strlen` din PHP: „ă” are doi", () => {
    const sir = sirulCererii({ ...CEREREA_DIN_MANUAL, merchName: "Casă", desc: "x" }).toString("utf8");
    assert.ok(sir.includes("5Casă"), sir);
    assert.ok(!sir.includes("4Casă"), "lungimea s-a numarat in caractere");
  });
});

describe("raspunsul: ordinea si forma sirului", () => {
  test("⚠⚠ sirul refacut din campuri e chiar cel trimis de LibraPay intr-un raspuns real (2018)", () => {
    assert.equal(sirulRaspunsului(RASPUNS_REAL_2018, "kit").toString("utf8"), SIRUL_LOR_2018);
    /* Fara campuri goale, cele trei conventii dau acelasi sir: nu e nimic de ales la o plata aprobata. */
    assert.equal(sirulRaspunsului(RASPUNS_REAL_2018, "liniuta").toString("utf8"), SIRUL_LOR_2018);
    assert.equal(sirulRaspunsului(RASPUNS_REAL_2018, "lungime").toString("utf8"), SIRUL_LOR_2018);
  });

  test("cele 14 campuri semnate, in ordinea din manual", () => {
    assert.deepEqual([...CAMPURI_RASPUNS], [
      "TERMINAL", "TRTYPE", "ORDER", "AMOUNT", "CURRENCY", "DESC", "ACTION", "RC", "MESSAGE", "RRN", "INT_REF",
      "APPROVAL", "TIMESTAMP", "NONCE",
    ]);
  });

  test("campurile goale: fiecare conventie cunoscuta, pe un raspuns de „Transaction timeout”", () => {
    const expirat = brute({
      TERMINAL: "88002369", TRTYPE: "", ORDER: "188512", AMOUNT: "0.00", CURRENCY: "", DESC: "", ACTION: "", RC: "990",
      MESSAGE: "Transaction timeout", RRN: "", INT_REF: "1111", APPROVAL: "1111", TIMESTAMP: "20201011171601",
      NONCE: "5b8ec8212f41b7251f9a335066466b35",
    });
    /* kit: numai RRN, INT_REF si APPROVAL goale devin liniuta; restul isi pastreaza lungimea (0). */
    assert.equal(sirulRaspunsului(expirat, "kit").toString("utf8"),
      "8880023690618851240.0000" + "0" + "3990" + "19Transaction timeout" + "-" + "41111" + "41111" + "1420201011171601" + "325b8ec8212f41b7251f9a335066466b35");
    assert.equal(sirulRaspunsului(expirat, "liniuta").toString("utf8"),
      "888002369-618851240.00--" + "-" + "3990" + "19Transaction timeout" + "-" + "41111" + "41111" + "1420201011171601" + "325b8ec8212f41b7251f9a335066466b35");
    assert.equal(sirulRaspunsului(expirat, "lungime").toString("utf8"),
      "8880023690618851240.0000" + "0" + "3990" + "19Transaction timeout" + "0" + "41111" + "41111" + "1420201011171601" + "325b8ec8212f41b7251f9a335066466b35");
  });
});

describe("verificarea unui raspuns", () => {
  const cheie = "A1B2C3D4E5F60718293A4B5C6D7E8F90";
  const semnat = (c: CampuriRaspunsBrute, conventie: "kit" | "liniuta" | "lungime" = "kit") => semneaza(sirulRaspunsului(c, conventie), cheie)!;

  test("un raspuns semnat cu cheia magazinului trece; cu alta cheie, nu", () => {
    const p = semnat(RASPUNS_REAL_2018);
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, p, cheie), { ok: true, conventie: "kit" });
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, p, CHEIA_DIN_MANUAL), { ok: false, motiv: "semnatura" });
  });

  test("P_SIGN cu litere mici e acelasi lucru", () => {
    assert.equal(verificaRaspunsul(RASPUNS_REAL_2018, semnat(RASPUNS_REAL_2018).toLowerCase(), cheie).ok, true);
  });

  test("⚠⚠ orice camp schimbat dupa semnare (suma, comanda, ACTION, RC, TRTYPE) cade", () => {
    const p = semnat(RASPUNS_REAL_2018);
    const schimbari: Partial<Record<NumeCampRaspuns, string>> = {
      AMOUNT: "0.01", ORDER: "100006", ACTION: "2", RC: "51", TRTYPE: "24", TERMINAL: "88002360", CURRENCY: "EUR",
      DESC: "Comanda online #100006", MESSAGE: "Declined", RRN: "494108027546", INT_REF: "X", APPROVAL: "Z73T",
      TIMESTAMP: "20180807190201", NONCE: "5a4cacbc879f7d85f3992aeb928a89f1",
    };
    for (const [camp, valoare] of Object.entries(schimbari)) {
      const alt = { ...RASPUNS_REAL_2018, [camp]: oct(valoare!) };
      assert.deepEqual(verificaRaspunsul(alt, p, cheie), { ok: false, motiv: "semnatura" }, camp);
    }
  });

  test("⚠ un raspuns refuzat, cu campuri goale, trece in oricare dintre conventiile cunoscute", () => {
    const refuzat = brute({
      TERMINAL: "88002369", TRTYPE: "0", ORDER: "188512", AMOUNT: "76.95", CURRENCY: "RON", DESC: "Comanda 1362 ref 188512",
      ACTION: "2", RC: "51", MESSAGE: "Insufficient funds", RRN: "", INT_REF: "", APPROVAL: "", TIMESTAMP: "20261205101500",
      NONCE: "5b8ec8212f41b7251f9a335066466b35",
    });
    for (const conventie of ["kit", "liniuta", "lungime"] as const) {
      const r = verificaRaspunsul(refuzat, semnat(refuzat, conventie), cheie);
      assert.equal(r.ok, true, conventie);
    }
  });

  test("fara cheie ori cu un P_SIGN care nu are 40 de cifre hexazecimale nu se verifica nimic", () => {
    const p = semnat(RASPUNS_REAL_2018);
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, p, ""), { ok: false, motiv: "cheie" });
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, p, "nu-e-hex"), { ok: false, motiv: "cheie" });
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, p.slice(0, 39), cheie), { ok: false, motiv: "forma" });
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, `${p.slice(0, 39)}G`, cheie), { ok: false, motiv: "forma" });
    assert.deepEqual(verificaRaspunsul(RASPUNS_REAL_2018, "", cheie), { ok: false, motiv: "forma" });
  });

  test("⚠ campul `STRING` trimis alaturi nu e crezut: se semneaza sirul refacut din campuri", () => {
    /* Un mesaj cu suma schimbata si cu `STRING`-ul vechi alaturi: verificarea nu are de unde sa-l ia. */
    const p = semnat(RASPUNS_REAL_2018);
    const campuri = citesteCampuriUrlencoded(
      `TERMINAL=88002369&TRTYPE=0&ORDER=100005&AMOUNT=0.01&CURRENCY=RON&DESC=Comanda+online+%23100005&ACTION=0&RC=00&MESSAGE=Approved`
      + `&RRN=494108027545&INT_REF=9121996457I63PCK&APPROVAL=Z73S&TIMESTAMP=20180807190200&NONCE=5a4cacbc879f7d85f3992aeb928a89f0`
      + `&P_SIGN=${p}&STRING=${encodeURIComponent(SIRUL_LOR_2018)}`,
    )!;
    const r = raspunsDinCampuri(campuri)!;
    assert.deepEqual(verificaRaspunsul(r.brute, r.pSign, cheie), { ok: false, motiv: "semnatura" });
  });
});

describe("campurile primite, ca octeti", () => {
  test("interogarea intoarcerii: `+` e spatiu, `%23` e diez, iar raspunsul real se verifica dupa decodare", () => {
    const cheie = "A1B2C3D4E5F60718293A4B5C6D7E8F90";
    const p = semneaza(Buffer.from(SIRUL_LOR_2018, "utf8"), cheie)!;
    const campuri = citesteCampuriUrlencoded(
      `?TERMINAL=88002369&TRTYPE=0&ORDER=100005&AMOUNT=3.49&CURRENCY=RON&DESC=Comanda+online+%23100005&ACTION=0&RC=00&MESSAGE=Approved`
      + `&RRN=494108027545&INT_REF=9121996457I63PCK&APPROVAL=Z73S&TIMESTAMP=20180807190200&NONCE=5a4cacbc879f7d85f3992aeb928a89f0&P_SIGN=${p}`,
    )!;
    const r = raspunsDinCampuri(campuri)!;
    assert.equal(r.brute.DESC.toString("utf8"), "Comanda online #100005");
    assert.deepEqual(verificaRaspunsul(r.brute, r.pSign, cheie), { ok: true, conventie: "kit" });
  });

  test("⚠ un octet care nu e UTF-8 ramane octetul primit (nu e inlocuit), deci lungimea si semnatura raman bune", () => {
    const campuri = citesteCampuriUrlencoded("MESSAGE=Tranzac%FEie&DESC=a%C4%83")!;
    assert.deepEqual([...campuri.get("MESSAGE")!], [0x54, 0x72, 0x61, 0x6e, 0x7a, 0x61, 0x63, 0xfe, 0x69, 0x65]);
    assert.equal(campuri.get("DESC")!.length, 3);
    /* Un `%` care nu e urmat de doua cifre hexazecimale ramane un `%`. */
    assert.equal(citesteCampuriUrlencoded("DESC=100%+sigur%2")!.get("DESC")!.toString("latin1"), "100% sigur%2");
  });

  test("⚠⚠ un camp semnat care apare de doua ori nu se alege: raspunsul e respins", () => {
    const campuri = citesteCampuriUrlencoded("ORDER=100005&ORDER=100006&TERMINAL=88002369&P_SIGN=AB")!;
    assert.equal(campuri.get("ORDER"), null);
    assert.equal(raspunsDinCampuri(campuri), null);
    /* Un camp din afara semnaturii, repetat, nu strica nimic. */
    const altele = citesteCampuriUrlencoded("ORDER=100005&TERMINAL=88002369&P_SIGN=AB&STRING=a&STRING=b")!;
    assert.ok(raspunsDinCampuri(altele));
  });

  test("fara ORDER, TERMINAL ori P_SIGN nu e un raspuns LibraPay; un camp care lipseste e gol", () => {
    assert.equal(raspunsDinCampuri(citesteCampuriUrlencoded("TERMINAL=88002369&P_SIGN=AB")!), null);
    assert.equal(raspunsDinCampuri(citesteCampuriUrlencoded("ORDER=100005&P_SIGN=AB")!), null);
    assert.equal(raspunsDinCampuri(citesteCampuriUrlencoded("ORDER=100005&TERMINAL=88002369")!), null);
    assert.equal(raspunsDinCampuri(citesteCampuriUrlencoded("")!), null);
    const r = raspunsDinCampuri(citesteCampuriUrlencoded("ORDER=100005&TERMINAL=88002369&P_SIGN=AB")!)!;
    assert.equal(r.brute.RRN.length, 0);
    assert.equal(r.pSign, "AB");
  });

  test("prea multe campuri ori un camp urias: nu e un mesaj de luat in seama", () => {
    const multe = Array.from({ length: 61 }, (_, i) => `c${i}=1`).join("&");
    assert.equal(citesteCampuriUrlencoded(multe), null);
    assert.equal(citesteCampuriUrlencoded(`DESC=${"a".repeat(4097)}`), null);
    assert.ok(citesteCampuriUrlencoded(`DESC=${"a".repeat(4096)}`));
  });

  test("corpul multipart (cURL din PHP cu un tablou) se citeste la fel; un camp repetat devine nul", () => {
    const f = new FormData();
    f.append("ORDER", "100005");
    f.append("TERMINAL", "88002369");
    f.append("DESC", "Comanda online #100005");
    f.append("P_SIGN", "AB");
    const campuri = citesteCampuriFormData(f)!;
    assert.equal(campuri.get("DESC")!.toString("utf8"), "Comanda online #100005");
    assert.ok(raspunsDinCampuri(campuri));
    f.append("ORDER", "100006");
    assert.equal(citesteCampuriFormData(f)!.get("ORDER"), null);
  });
});
