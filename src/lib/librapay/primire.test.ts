import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { CORP_MAXIM, campuriDinCerere } from "./primire";
import {
  CAMPURI_RASPUNS, raspunsDinCampuri, semneaza, sirulRaspunsului, textulCampului, verificaRaspunsul,
  type CampuriRaspunsBrute, type NumeCampRaspuns,
} from "./semnatura";

/*
 * ═══ UN RASPUNS LIBRAPAY, DE PE FIR PANA LA SEMNATURA ═══
 *
 * Cererea HTTP e facuta aici cum ar face-o un server PHP (`urlencode`: spatiul e „+”, restul `%XX`), apoi trece prin
 * cititorul ADEVARAT al rutelor (`campuriDinCerere`) si prin verificarea adevarata a semnaturii. Ce se masoara: octetii
 * semnati ajung neschimbati, pe fiecare dintre cele trei drumuri (adresa, corp urlencoded, corp multipart).
 */

/* Cheia din exemplul manualului LibraPay (publica). */
const CHEIE = "00112233445566778899AABBCCDDEEFF";
const BAZA = "https://www.edinio.com/api/librapay/intoarcere";

/** `urlencode` din PHP: litere, cifre si `-_.` raman; spatiul e „+”; orice alt octet e `%XX`. */
function urlencodePhp(v: Buffer): string {
  let s = "";
  for (const o of v) {
    if ((o >= 0x30 && o <= 0x39) || (o >= 0x41 && o <= 0x5a) || (o >= 0x61 && o <= 0x7a) || o === 0x2d || o === 0x5f || o === 0x2e) s += String.fromCharCode(o);
    else if (o === 0x20) s += "+";
    else s += `%${o.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return s;
}

type Valori = Partial<Record<NumeCampRaspuns, string | Buffer>>;
function raspuns(peste: Valori = {}): { brute: CampuriRaspunsBrute; pSign: string; perechi: [string, Buffer][] } {
  const valori: Record<NumeCampRaspuns, string | Buffer> = {
    TERMINAL: "12345678", TRTYPE: "0", ORDER: "123000000001", AMOUNT: "24.13", CURRENCY: "RON",
    DESC: "Comanda 0123 Casa Lumen ref 123000000001", ACTION: "0", RC: "00", MESSAGE: "Approved", RRN: "124941080275",
    INT_REF: "45169121996457I6", APPROVAL: "3PCK4Z", TIMESTAMP: "20270301101530", NONCE: "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
    ...peste,
  };
  const brute = Object.fromEntries(CAMPURI_RASPUNS.map((n) => [n, Buffer.isBuffer(valori[n]) ? valori[n] : Buffer.from(valori[n] as string, "utf8")])) as CampuriRaspunsBrute;
  const pSign = semneaza(sirulRaspunsului(brute, "kit"), CHEIE)!;
  return { brute, pSign, perechi: [...CAMPURI_RASPUNS.map((n): [string, Buffer] => [n, brute[n]]), ["P_SIGN", Buffer.from(pSign)]] };
}
const sir = (perechi: [string, Buffer][]) => perechi.map(([n, v]) => `${n}=${urlencodePhp(v)}`).join("&");

async function verifica(cerere: Request): Promise<ReturnType<typeof verificaRaspunsul> | "nu_e_mesaj" | "necitit"> {
  const { campuri } = await campuriDinCerere(cerere);
  if (!campuri) return "necitit";
  const primit = raspunsDinCampuri(campuri);
  if (!primit) return "nu_e_mesaj";
  return verificaRaspunsul(primit.brute, primit.pSign, CHEIE);
}

describe("cele trei drumuri pe care vine un raspuns", () => {
  /* Ce poate purta un camp: spatii, semnele care despart campurile, diacritice (UTF-8) si un octet care nu e UTF-8. */
  const cazuri: [string, Valori][] = [
    ["obisnuit", {}],
    ["semne care despart campuri", { MESSAGE: "a&b=c+d%20e?f#g;h" }],
    ["diacritice UTF-8", { MESSAGE: "Tranzacție aprobată", DESC: "Comandă 0123 Brutăria Țărănească" }],
    ["un octet care NU e UTF-8 (latin1)", { MESSAGE: Buffer.from([0x52, 0x65, 0x66, 0x75, 0x73, 0xe9]) }],
    ["campuri goale (refuz)", { ACTION: "2", RC: "51", RRN: "", INT_REF: "", APPROVAL: "" }],
    ["timp expirat (TRTYPE si ACTION goale)", { TRTYPE: "", AMOUNT: "0.00", ACTION: "", RC: "990", RRN: "", INT_REF: "", APPROVAL: "" }],
  ];

  for (const [nume, peste] of cazuri) {
    test(`✅ ${nume}: in adresa (GET), in corp urlencoded (POST) si in corp multipart`, async () => {
      const r = raspuns(peste);
      assert.deepEqual(await verifica(new Request(`${BAZA}?${sir(r.perechi)}`)), { ok: true, conventie: "kit" }, "GET");
      assert.deepEqual(await verifica(new Request(BAZA, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" }, body: sir(r.perechi),
      })), { ok: true, conventie: "kit" }, "POST urlencoded");
      /* Fara `Content-Type` (unele biblioteci nu-l pun): tot ca sir. */
      assert.deepEqual(await verifica(new Request(BAZA, { method: "POST", body: Buffer.from(sir(r.perechi), "latin1") })), { ok: true, conventie: "kit" }, "POST fara tip");
      /* Multipart poarta text: un octet care nu e UTF-8 nu supravietuieste (si atunci semnatura cade, nu trece gresit). */
      if (!Buffer.isBuffer(peste.MESSAGE)) {
        const form = new FormData();
        for (const [n, v] of r.perechi) form.append(n, v.toString("utf8"));
        assert.deepEqual(await verifica(new Request(BAZA, { method: "POST", body: form })), { ok: true, conventie: "kit" }, "POST multipart");
      }
    });
  }

  test("octetii ajung neschimbati: „+” e spatiu, `%2B` e plus, iar octetul strain ramane octet", async () => {
    const r = raspuns({ MESSAGE: Buffer.from([0x41, 0x20, 0x2b, 0x20, 0xe9]) });
    const { campuri } = await campuriDinCerere(new Request(`${BAZA}?${sir(r.perechi)}`));
    assert.deepEqual([...campuri!.get("MESSAGE")!], [0x41, 0x20, 0x2b, 0x20, 0xe9]);
    assert.match(sir(r.perechi), /MESSAGE=A\+%2B\+%E9/);
    /* Ca text de tinut minte, octetul strain se citeste ca latin1, nu ca U+FFFD. */
    assert.equal(textulCampului(campuri!.get("MESSAGE")!, 50), "A + é");
  });

  test("campurile in plus (butonul formularului, `STRING`, orice altceva) nu strica nimic", async () => {
    const r = raspuns();
    const cuAltele = `trimite=Plateste&${sir(r.perechi)}&STRING=4123&LANG=ro&gol`;
    assert.deepEqual(await verifica(new Request(`${BAZA}?${cuAltele}`)), { ok: true, conventie: "kit" });
  });

  test("un camp semnat care lipseste cu totul e gol, ca in PHP (`$_POST['RRN']` nepus)", async () => {
    const r = raspuns({ ACTION: "2", RC: "51", RRN: "", INT_REF: "", APPROVAL: "" });
    const fara = r.perechi.filter(([n]) => !["RRN", "INT_REF", "APPROVAL"].includes(n));
    assert.deepEqual(await verifica(new Request(`${BAZA}?${sir(fara)}`)), { ok: true, conventie: "kit" });
  });
});

describe("ce NU trece", () => {
  test("⚠⚠ un camp schimbat pe drum: semnatura cade", async () => {
    const r = raspuns({ ACTION: "2", RC: "51" });
    for (const [camp, valoare] of [["ACTION", "0"], ["RC", "00"], ["AMOUNT", "0.01"], ["ORDER", "123000000002"], ["TERMINAL", "87654321"]] as const) {
      const schimbat = r.perechi.map(([n, v]): [string, Buffer] => (n === camp ? [n, Buffer.from(valoare)] : [n, v]));
      assert.deepEqual(await verifica(new Request(`${BAZA}?${sir(schimbat)}`)), { ok: false, motiv: "semnatura" }, camp);
    }
  });

  test("⚠⚠ un camp semnat trimis DE DOUA ORI nu e un mesaj (PHP l-ar lua pe ultimul, altii pe primul: nu alegem)", async () => {
    const r = raspuns({ ACTION: "2", RC: "51" });
    for (const adaos of ["&ACTION=0", "&RC=00", "&AMOUNT=24.13", "&ORDER=123000000001"]) {
      assert.equal(await verifica(new Request(`${BAZA}?${sir(r.perechi)}${adaos}`)), "nu_e_mesaj", adaos);
      assert.equal(await verifica(new Request(BAZA, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `${adaos.slice(1)}&${sir(r.perechi)}` })), "nu_e_mesaj", adaos);
    }
    const form = new FormData();
    for (const [n, v] of r.perechi) form.append(n, v.toString("utf8"));
    form.append("ACTION", "0");
    assert.equal(await verifica(new Request(BAZA, { method: "POST", body: form })), "nu_e_mesaj");
  });

  test("fara P_SIGN, fara ORDER ori fara TERMINAL: nu e un mesaj; adresa goala la fel", async () => {
    const r = raspuns();
    for (const lipsa of ["P_SIGN", "ORDER", "TERMINAL"]) {
      assert.equal(await verifica(new Request(`${BAZA}?${sir(r.perechi.filter(([n]) => n !== lipsa))}`)), "nu_e_mesaj", lipsa);
    }
    assert.equal(await verifica(new Request(BAZA)), "nu_e_mesaj");
    assert.equal(await verifica(new Request(`${BAZA}?`)), "nu_e_mesaj");
  });

  test("corp JSON, corp prea mare, prea multe campuri, un camp prea lung", async () => {
    const r = raspuns();
    const json = JSON.stringify(Object.fromEntries(r.perechi.map(([n, v]) => [n, v.toString("utf8")])));
    assert.equal(await verifica(new Request(BAZA, { method: "POST", headers: { "content-type": "application/json" }, body: json })), "nu_e_mesaj");

    const mare = `${sir(r.perechi)}&X=${"a".repeat(CORP_MAXIM)}`;
    assert.equal(await verifica(new Request(BAZA, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: mare })), "necitit");
    assert.equal(await verifica(new Request(BAZA, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(CORP_MAXIM + 1) }, body: "a=b" })), "necitit");

    const multe = `${sir(r.perechi)}&${Array.from({ length: 60 }, (_, i) => `c${i}=1`).join("&")}`;
    assert.equal(await verifica(new Request(`${BAZA}?${multe}`)), "necitit");
    assert.equal(await verifica(new Request(`${BAZA}?${sir(r.perechi)}&X=${"a".repeat(5000)}`)), "necitit");
  });

  test("jurnalul primeste NUMAI numele campurilor, niciodata valorile", async () => {
    const r = raspuns({ MESSAGE: "secret-de-nespus" });
    const { forma } = await campuriDinCerere(new Request(BAZA, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" }, body: `${sir(r.perechi)}&nume%20ciudat%3C=1`,
    }));
    assert.equal(forma.metoda, "POST");
    assert.equal(forma.tip, "application/x-www-form-urlencoded");
    assert.deepEqual(forma.nume, [...CAMPURI_RASPUNS, "P_SIGN", "nume?ciudat?"]);
    const text = JSON.stringify(forma);
    for (const valoare of ["secret-de-nespus", "124941080275", "24.13", r.pSign]) assert.ok(!text.includes(valoare), valoare);
  });
});
