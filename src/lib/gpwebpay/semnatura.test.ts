import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import {
  aceeasiPerecheGp, citesteCheiaPublicaGpe, deschideCheiaPrivataGp, LUNGIME_MAXIMA_PEM, semnaturaSeVerificaGp,
  semneazaGp, sirulDeSemnatGp,
} from "./semnatura";
import { certificatDeProba, parolaCareTreceDeUmplutura, perecheDeProba } from "./chei-de-proba";

/*
 * Cheile si certificatele se fac AICI, la rulare: nicio cheie privata nu sta in cod (si nimic nu e al GPE). Parola de
 * proba e inventata.
 */
const PAROLA = "Proba-Cheie-2026";

describe("semnatura GP webpay: sirul si algoritmul", () => {
  it("sirul: valorile unite cu |, fara spatii, gol inclus ca gol (doua separatoare alaturate)", () => {
    assert.equal(sirulDeSemnatGp(["9999999021", "CREATE_ORDER", "1", "100"]).toString("utf8"), "9999999021|CREATE_ORDER|1|100");
    assert.equal(sirulDeSemnatGp(["a", "", "b"]).toString("utf8"), "a||b");
    assert.equal(sirulDeSemnatGp([]).length, 0);
    assert.equal(sirulDeSemnatGp(["unul"]).toString("utf8"), "unul");
  });

  it("sirul pastreaza OCTETII primiti (Windows-1250), iar un text intra in UTF-8", () => {
    const cp1250 = Buffer.from([0x8a, 0x65]); // „Še” in Windows-1250
    const s = sirulDeSemnatGp(["OK", cp1250, "Še"]);
    assert.deepEqual([...s], [0x4f, 0x4b, 0x7c, 0x8a, 0x65, 0x7c, 0xc5, 0xa0, 0x65]);
  });

  it("semnatura e RSA PKCS#1 v1.5 cu SHA-1 (aceeasi cu `sign(\"sha1\")` din Node), in base64, de 256 de octeti", () => {
    const { privata, publica } = perecheDeProba();
    const sir = sirulDeSemnatGp(["9999999021", "CREATE_ORDER", "500000000000001", "2413", "946", "1", "https://x.test/a", "md"]);
    const s = semneazaGp(sir, privata);
    assert.equal(Buffer.from(s, "base64").length, 256);
    assert.equal(verify("sha1", sir, publica, Buffer.from(s, "base64")), true);
    /* PKCS#1 v1.5 e determinist: aceeasi cheie si acelasi sir dau aceeasi semnatura. */
    assert.equal(semneazaGp(sir, privata), s);
    assert.equal(semneazaGp(sir, privata), sign("sha1", sir, privata).toString("base64"));
    /* Nu e SHA-256: o semnatura facuta cu SHA-256 nu se verifica. */
    const s256 = sign("sha256", sir, privata).toString("base64");
    assert.equal(semnaturaSeVerificaGp(sir, s256, publica), false);
    assert.equal(semnaturaSeVerificaGp(sir, s, publica), true);
  });

  it("verificarea pica la orice schimbare: un octet din sir, un octet din semnatura, alta cheie", () => {
    const { privata, publica } = perecheDeProba();
    const alta = perecheDeProba();
    const sir = sirulDeSemnatGp(["CREATE_ORDER", "500000000000001", "md", "0", "0"]);
    const s = semneazaGp(sir, privata);
    assert.equal(semnaturaSeVerificaGp(sir, s, publica), true);
    assert.equal(semnaturaSeVerificaGp(sirulDeSemnatGp(["CREATE_ORDER", "500000000000001", "md", "0", "1"]), s, publica), false);
    const stricata = Buffer.from(s, "base64");
    stricata[100] ^= 1;
    assert.equal(semnaturaSeVerificaGp(sir, stricata.toString("base64"), publica), false);
    assert.equal(semnaturaSeVerificaGp(sir, s, alta.publica), false);
  });

  it("o semnatura care nu se poate verifica e GRESITA, fara exceptii: base64 rupt, taiata, lunga, goala, cu spatii", () => {
    const { privata, publica } = perecheDeProba();
    const sir = sirulDeSemnatGp(["a", "b"]);
    const s = semneazaGp(sir, privata);
    for (const rea of [
      "", " ", "!!!!", s.slice(0, -4), `${s}AAAA`, s.replace(/=+$/, ""), `${s.slice(0, 10)} ${s.slice(10)}`,
      `${s}\n`, s.replace(/\+/g, "-").replace(/\//g, "_"), "A".repeat(3000),
    ]) {
      assert.equal(semnaturaSeVerificaGp(sir, rea, publica), false, `trebuia respinsa: ${JSON.stringify(rea.slice(0, 20))}`);
    }
    assert.equal(semnaturaSeVerificaGp(sir, undefined as unknown as string, publica), false);
    assert.equal(semnaturaSeVerificaGp(sir, 42 as unknown as string, publica), false);
  });

  it("o verificare care cade ea insasi (date care nu sunt octeti) da `false`, nu altceva (proba mutatiilor, 08.12.2026)", () => {
    const { privata, publica } = perecheDeProba();
    const s = semneazaGp(sirulDeSemnatGp(["a"]), privata);
    assert.equal(semnaturaSeVerificaGp(undefined as unknown as Uint8Array, s, publica), false);
    assert.equal(semnaturaSeVerificaGp({} as unknown as Uint8Array, s, publica), false);
  });

  it("o cheie care nu e RSA nu verifica nimic (si nu arunca)", () => {
    const { privata } = perecheDeProba();
    const sir = sirulDeSemnatGp(["a"]);
    const s = semneazaGp(sir, privata);
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
    assert.equal(semnaturaSeVerificaGp(sir, s, ec), false);
  });
});

describe("cheia privata a magazinului", () => {
  it("se deschide cheia PKCS#8 criptata (AES) si cea PKCS#1 criptata (3DES), numai cu parola ei", () => {
    for (const forma of ["pkcs8", "pkcs1"] as const) {
      const { pemCriptat, publica } = perecheDeProba({ forma, parola: PAROLA });
      const r = deschideCheiaPrivataGp(pemCriptat, PAROLA);
      assert.equal(r.ok, true, forma);
      if (!r.ok) continue;
      assert.equal(r.biti, 2048);
      const sir = sirulDeSemnatGp(["x"]);
      assert.equal(semnaturaSeVerificaGp(sir, semneazaGp(sir, r.cheie), publica), true);
      assert.deepEqual(deschideCheiaPrivataGp(pemCriptat, "parola-gresita"), { ok: false, motiv: "parola" }, forma);
      assert.deepEqual(deschideCheiaPrivataGp(pemCriptat, ""), { ok: false, motiv: "parola" }, forma);
    }
  });

  it("primeste si o cheie necriptata (parola nu conteaza) si spatiile de la capete", () => {
    const { pemClar } = perecheDeProba();
    assert.equal(deschideCheiaPrivataGp(pemClar, "").ok, true);
    assert.equal(deschideCheiaPrivataGp(`\n  ${pemClar}  \n`, "orice").ok, true);
  });

  it("refuza ce nu e cheia privata buna: nimic, gunoi, cheia publica, alt tip, alta marime, prea lunga", () => {
    const { pemClar, publica } = perecheDeProba();
    assert.deepEqual(deschideCheiaPrivataGp("", PAROLA), { ok: false, motiv: "lipsa" });
    assert.deepEqual(deschideCheiaPrivataGp("   ", PAROLA), { ok: false, motiv: "lipsa" });
    assert.deepEqual(deschideCheiaPrivataGp(undefined as unknown as string, PAROLA), { ok: false, motiv: "lipsa" });
    assert.deepEqual(deschideCheiaPrivataGp("nu e o cheie", PAROLA), { ok: false, motiv: "format" });
    assert.deepEqual(deschideCheiaPrivataGp(publica.export({ type: "spki", format: "pem" }).toString(), PAROLA), { ok: false, motiv: "format" });
    /* Antetul bun, continutul rupt. */
    const rupt = pemClar.replace(/\n[A-Za-z0-9+/]{20}/, "\n!!!!");
    assert.deepEqual(deschideCheiaPrivataGp(rupt, PAROLA), { ok: false, motiv: "format" });
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    assert.deepEqual(deschideCheiaPrivataGp(ec, ""), { ok: false, motiv: "tip" });
    const mica = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    assert.deepEqual(deschideCheiaPrivataGp(mica, ""), { ok: false, motiv: "marime" });
    assert.deepEqual(deschideCheiaPrivataGp(`${pemClar}${"A".repeat(12_000)}`, ""), { ok: false, motiv: "format" });
  });

  /* Gasite masurand, la proba mutatiilor (08.12.2026). */
  it("⚠ o parola gresita care trece de umplutura (cam una din 250) nu se spune „format”: parola ori fisierul", () => {
    for (const forma of ["pkcs8", "pkcs1"] as const) {
      const { pemCriptat } = perecheDeProba({ forma, parola: PAROLA });
      const norocoasa = parolaCareTreceDeUmplutura(pemCriptat);
      assert.deepEqual(deschideCheiaPrivataGp(pemCriptat, norocoasa), { ok: false, motiv: "parola_ori_format" }, forma);
      assert.equal(deschideCheiaPrivataGp(pemCriptat, PAROLA).ok, true, forma);
    }
  });

  it("o parola de peste 1024 de octeti (OpenSSL n-o primeste: „interrupted or cancelled”) e tot „parola”", () => {
    const { pemCriptat } = perecheDeProba({ parola: PAROLA });
    assert.deepEqual(deschideCheiaPrivataGp(pemCriptat, "x".repeat(1025)), { ok: false, motiv: "parola" });
    assert.deepEqual(deschideCheiaPrivataGp(pemCriptat, "\u0103".repeat(600)), { ok: false, motiv: "parola" });
  });

  it("o cheie criptata lipita pe jumatate ori cu semne straine: „parola ori format”; un cifru vechi: „format”", () => {
    for (const forma of ["pkcs8", "pkcs1"] as const) {
      const { pemCriptat } = perecheDeProba({ forma, parola: PAROLA });
      const randuri = pemCriptat.split("\n");
      const taiata = [...randuri.slice(0, 5), ...randuri.slice(8)].join("\n");
      assert.deepEqual(deschideCheiaPrivataGp(taiata, PAROLA), { ok: false, motiv: "parola_ori_format" }, forma);
      const straina = pemCriptat.replace(/\n[A-Za-z0-9+/]{20}/, "\n!!!!!!!!!!!!!!!!!!!!");
      assert.deepEqual(deschideCheiaPrivataGp(straina, PAROLA), { ok: false, motiv: "parola_ori_format" }, forma);
    }
    const veche = perecheDeProba({ forma: "pkcs1", parola: PAROLA }).pemCriptat.replace("DEK-Info: DES-EDE3-CBC,", "DEK-Info: DES-CBC,");
    assert.deepEqual(deschideCheiaPrivataGp(veche, PAROLA), { ok: false, motiv: "format" });
  });
});

describe("cheia publica a GPE", () => {
  it("se citeste din certificatul PEM, cu datele lui pentru panou", () => {
    const { privata, publica } = perecheDeProba();
    const pem = certificatDeProba(privata, publica, { cn: "gpe.signing_test", de: new Date("2025-01-01T00:00:00Z"), pana: new Date("2030-01-01T00:00:00Z") });
    const r = citesteCheiaPublicaGpe(pem);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.biti, 2048);
    assert.match(r.certificat?.subiect ?? "", /gpe\.signing_test/);
    assert.match(r.certificat?.valabilPana ?? "", /2030/);
    const sir = sirulDeSemnatGp(["CREATE_ORDER", "1"]);
    assert.equal(semnaturaSeVerificaGp(sir, semneazaGp(sir, privata), r.cheie), true);
  });

  it("subiectul si emitentul se arata pe un rand, cu spatiile stranse, cel mult 300 de semne (proba mutatiilor, 08.12.2026)", () => {
    const { privata, publica } = perecheDeProba();
    const pem = certificatDeProba(privata, publica, { cn: "gpe.signing_test", inainte: [["2.5.4.6", "CZ"], ["2.5.4.10", "Global  Payments"]] });
    const r = citesteCheiaPublicaGpe(pem);
    assert.equal(r.ok && r.certificat?.subiect, "C=CZ O=Global Payments CN=gpe.signing_test");
    assert.equal(r.ok && r.certificat?.emitent, "C=CZ O=Global Payments CN=gpe.signing_test");
    const lung = citesteCheiaPublicaGpe(certificatDeProba(privata, publica, { cn: "x", inainte: [["2.5.4.10", "O".repeat(400)]] }));
    assert.equal(lung.ok && lung.certificat?.subiect, `O=${"O".repeat(298)}`);
  });

  it("se citeste si din certificatul DER scris in base64 (fisierul .cer binar), cu randuri noi in el", () => {
    const { privata, publica } = perecheDeProba();
    const pem = certificatDeProba(privata, publica, { cn: "gpe.signing_prod" });
    const corp = pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    const cuRanduri = corp.replace(/(.{64})/g, "$1\r\n");
    const r = citesteCheiaPublicaGpe(cuRanduri);
    assert.equal(r.ok, true);
    if (r.ok) assert.match(r.certificat?.subiect ?? "", /gpe\.signing_prod/);
  });

  it("se citeste si dintr-o cheie publica PEM (SPKI si PKCS#1), fara certificat", () => {
    const { publica } = perecheDeProba();
    for (const type of ["spki", "pkcs1"] as const) {
      const r = citesteCheiaPublicaGpe(publica.export({ type, format: "pem" }).toString());
      assert.equal(r.ok, true, type);
      if (r.ok) assert.equal(r.certificat, null);
    }
  });

  it("un certificat EXPIRAT se primeste (GPE il foloseste ca purtator al cheii), cu data lui", () => {
    const { privata, publica } = perecheDeProba();
    const pem = certificatDeProba(privata, publica, { cn: "vechi", de: new Date("2015-01-01T00:00:00Z"), pana: new Date("2016-01-01T00:00:00Z") });
    const r = citesteCheiaPublicaGpe(pem);
    assert.equal(r.ok, true);
    if (r.ok) assert.match(r.certificat?.valabilPana ?? "", /2016/);
  });

  it("un certificat lungit cu randuri goale peste margine se refuza, desi curatat s-ar citi (proba mutatiilor, 08.12.2026)", () => {
    const { privata, publica } = perecheDeProba();
    const corp = certificatDeProba(privata, publica, { cn: "gpe.signing_test" }).replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    assert.equal(citesteCheiaPublicaGpe(corp).ok, true);
    const lungit = `${corp.slice(0, 64)}${"\n".repeat(LUNGIME_MAXIMA_PEM)}${corp.slice(64)}`;
    assert.deepEqual(citesteCheiaPublicaGpe(lungit), { ok: false, motiv: "format" });
  });

  it("refuza: nimic, gunoi, o cheie PRIVATA (nu se pastreaza), alt tip, alta marime, prea lunga", () => {
    const { pemClar, pemCriptat } = perecheDeProba({ parola: PAROLA });
    assert.deepEqual(citesteCheiaPublicaGpe(""), { ok: false, motiv: "lipsa" });
    assert.deepEqual(citesteCheiaPublicaGpe("nu e un certificat"), { ok: false, motiv: "format" });
    assert.deepEqual(citesteCheiaPublicaGpe("-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"), { ok: false, motiv: "format" });
    assert.deepEqual(citesteCheiaPublicaGpe(pemClar), { ok: false, motiv: "privata" });
    assert.deepEqual(citesteCheiaPublicaGpe(pemCriptat), { ok: false, motiv: "privata" });
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString();
    assert.deepEqual(citesteCheiaPublicaGpe(ec), { ok: false, motiv: "tip" });
    const mica = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    assert.deepEqual(citesteCheiaPublicaGpe(mica), { ok: false, motiv: "marime" });
    assert.deepEqual(citesteCheiaPublicaGpe("A".repeat(12_001)), { ok: false, motiv: "format" });
    assert.deepEqual(citesteCheiaPublicaGpe(undefined as unknown as string), { ok: false, motiv: "lipsa" });
  });

  it("recunoaste cand cheia „publica a GPE” e de fapt perechea cheii magazinului (fisierul gresit pus in camp)", () => {
    const a = perecheDeProba();
    const b = perecheDeProba();
    assert.equal(aceeasiPerecheGp(a.privata, a.publica), true);
    assert.equal(aceeasiPerecheGp(a.privata, b.publica), false);
    const din = citesteCheiaPublicaGpe(certificatDeProba(a.privata, a.publica, { cn: "magazin" }));
    assert.equal(din.ok && aceeasiPerecheGp(a.privata, din.cheie), true);
    /* Nu arunca pe chei de alt tip. */
    assert.equal(aceeasiPerecheGp(a.privata, generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey), false);
  });

  it("perechea de proba e chiar RSA 2048 (cheile ajutatoare nu mint)", () => {
    const { pemClar } = perecheDeProba();
    const k = createPrivateKey(pemClar);
    assert.equal(k.asymmetricKeyDetails?.modulusLength, 2048);
    assert.equal(createPublicKey(k).asymmetricKeyType, "rsa");
  });
});
