import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { createHash } from "node:crypto";
import { algoritmulNode, antetulSemnaturii, citesteAntetulSemnaturii, verificaSemnaturaPayu } from "./semnatura";

/*
 * Semnatura notificarilor PayU: hash(corpul EXACT + second key), cu algoritmul scris in antet.
 *
 * ⚠ VECTORII DE MAI JOS NU SUNT CALCULATI CU `node:crypto`: au fost scosi cu `md5sum` si `sha256sum` (coreutils),
 * pe 05.12.2026, din acelasi corp si aceeasi cheie (cheia PUBLICA a punctului de test PayU 300746, din documentatia
 * lor). O proba care calculeaza asteptarea cu aceeasi unealta ca codul ar trece si daca formula e gresita.
 */

const CORP = '{"order":{"orderId":"WZHF5FFDRJ140731GUEST000P01","extOrderId":"0123-1a2b3c4d","status":"COMPLETED","totalAmount":"1234","currencyCode":"RON"}}';
const CHEIE = "b6ca15b0d1020e8094d9b5f8d163db54";
const MD5 = "dc67fd0188393975ccc9c4133449d60e";
const SHA256 = "e338b2009b88c73948cb4c5fa3d36e4e5335c3431cb54c306b4fedfe5ebdda64";
const antet = (sig: string, alg = "MD5") => `sender=checkout;signature=${sig};algorithm=${alg};content=DOCUMENT`;

describe("verificaSemnaturaPayu", () => {
  test("✅ forma din documentatie: MD5(corp + second key), antetul `OpenPayu-Signature`", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), CORP), true);
  });

  test("✅ acelasi corp primit ca octeti (asa il citeste ruta)", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), Buffer.from(CORP, "utf8")), true);
  });

  test("✅ SHA-256 si numele lui din SDK-ul oficial (`SHA`, `SHA-256`, `SHA256`)", () => {
    for (const alg of ["SHA-256", "SHA256", "SHA", "sha-256"]) {
      assert.equal(verificaSemnaturaPayu(CHEIE, antet(SHA256, alg), CORP), true, alg);
    }
  });

  test("✅ semnatura cu majuscule si campuri in alta ordine, cu spatii", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, ` algorithm=MD5 ; signature=${MD5.toUpperCase()} ; sender=checkout`, CORP), true);
  });

  test("✅ fara `algorithm` in antet se citeste MD5 (asa scrie documentatia)", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, `sender=checkout;signature=${MD5}`, CORP), true);
  });

  test("✅ corpul cu un rand nou la coada trece (modulul lor oficial verifica pe corpul taiat)", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), CORP + "\n"), true);
  });

  test("⚠⚠ un corp SCHIMBAT nu trece: nici o cifra din suma, nici statusul", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), CORP.replace('"1234"', '"1235"')), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), CORP.replace("COMPLETED", "CANCELED")), false);
    /* Un JSON reformatat (alt spatiu) e alt corp: semnatura e pe octeti, nu pe inteles. */
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5), JSON.stringify(JSON.parse(CORP), null, 1)), false);
  });

  test("⚠⚠ alta cheie nu trece", () => {
    assert.equal(verificaSemnaturaPayu("13a980d4f851f3d9a1cfc792fb1f5e50", antet(MD5), CORP), false);
  });

  test("⚠⚠ cheia GOALA nu poate fi folosita ca sa se falsifice", () => {
    /* `md5(corp + "")` il poate calcula oricine. Fara garda, o notificare falsa ar trece la orice magazin fara cheie. */
    const forjat = createHash("md5").update(CORP).digest("hex");
    assert.equal(forjat, "739c6b47a991c6ab52fb2c8d19f81810", "vectorul independent (md5sum) al corpului fara cheie");
    for (const k of ["", "   ", null, undefined]) {
      assert.equal(verificaSemnaturaPayu(k, antet(forjat), CORP), false, String(k));
    }
  });

  test("⚠ cheia se foloseste fara spatii la capete (o cheie copiata cu spatiu nu strica verificarea)", () => {
    assert.equal(verificaSemnaturaPayu(`  ${CHEIE}\n`, antet(MD5), CORP), true);
  });

  test("⚠ un rand nou INTRE corp si cheie nu e semnatura lor", () => {
    /* md5sum pe `corp\ncheie`: alta valoare. Daca vreodata s-ar potrivi, ar insemna ca alipirea e gresita. */
    assert.equal(verificaSemnaturaPayu(CHEIE, antet("c58c4c59b20a4ab2468f1f37623f2be7"), CORP), false);
  });

  test("⚠ antet lipsa, fara semnatura, semnatura nehexazecimala, algoritm necunoscut = refuz", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, null, CORP), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, "", CORP), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, "sender=checkout;algorithm=MD5", CORP), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, antet("zz" + MD5.slice(2)), CORP), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5, "CRC32"), CORP), false);
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5.slice(0, 31)), CORP), false);
  });

  test("⚠ o semnatura MD5 declarata SHA-256 nu trece (algoritmul din antet chiar se foloseste)", () => {
    assert.equal(verificaSemnaturaPayu(CHEIE, antet(MD5, "SHA-256"), CORP), false);
  });
});

describe("citesteAntetulSemnaturii si antetul cererii", () => {
  test("campurile, cu cheile fara majuscule", () => {
    assert.deepEqual(citesteAntetulSemnaturii(`Sender=checkout;SIGNATURE=${MD5};Algorithm=SHA-256;content=DOCUMENT`), {
      signature: MD5, algorithm: "SHA-256", sender: "checkout", content: "DOCUMENT",
    });
    assert.equal(citesteAntetulSemnaturii("fara egal"), null);
  });

  test("algoritmii primiti sunt cei din SDK-ul oficial", () => {
    assert.equal(algoritmulNode("MD5"), "md5");
    assert.equal(algoritmulNode("SHA"), "sha256");
    assert.equal(algoritmulNode("SHA-1"), "sha1");
    assert.equal(algoritmulNode("SHA-512"), "sha512");
    assert.equal(algoritmulNode("BLAKE2"), null);
  });

  test("antetul se ia din `OpenPayu-Signature`, sau din varianta `X-OpenPayU-Signature`", () => {
    assert.equal(antetulSemnaturii(new Headers({ "OpenPayu-Signature": "a" })), "a");
    assert.equal(antetulSemnaturii(new Headers({ "X-OpenPayU-Signature": "b" })), "b");
    assert.equal(antetulSemnaturii(new Headers({ "openpayu-signature": "a", "x-openpayu-signature": "b" })), "a");
    assert.equal(antetulSemnaturii(new Headers()), null);
  });
});
