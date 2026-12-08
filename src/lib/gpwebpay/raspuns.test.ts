import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  desfaCampurileGp, MOTIV_SEMNATURA_NEVERIFICATA_GP, ORDINEA_RASPUNSULUI_GP, OCTETI_MAXIMI_RASPUNS_GP, textDinOctetiGp,
  verificaIntoarcereaGp, type AsteptatGp,
} from "./raspuns";
import { ORDINEA_DIN_SPECIFICATIE_GP, codeazaCampurileGp, prinNextGp, raspunsSemnatDeGpe, type CampDeProba } from "./gpe-de-proba";
import { MOTIV_TEXT_STRICAT_PE_DRUM_GP } from "./stari";
import { perecheFixa } from "./chei-de-proba";

const GPE = perecheFixa("gpe");
const ALTA = perecheFixa("altcineva");
const MERCHANT = "1234567890";
const ID = "3f2b8c1e-5d4a-4e7b-9c2d-1a2b3c4d5e6f";
const NUMAR = "500000000000123";
const ASTEPTAT: AsteptatGp = { idPlata: ID, numar: NUMAR, merchantNumber: MERCHANT };

const reusita: CampDeProba[] = [
  ["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", NUMAR], ["MD", ID], ["PRCODE", "0"], ["SRCODE", "0"], ["RESULTTEXT", "OK"],
];

/** Raspunsul semnat, trecut prin adresa si desfacut inapoi, ca la ruta. */
function primit(campuri: readonly CampDeProba[], o: { cheie?: typeof GPE.privata; merchant?: string; ordine?: readonly string[] } = {}) {
  const semnat = raspunsSemnatDeGpe(campuri, { gpe: o.cheie ?? GPE.privata, merchantNumber: o.merchant ?? MERCHANT, ordine: o.ordine });
  const d = desfaCampurileGp(Buffer.from(codeazaCampurileGp(semnat), "latin1"));
  assert.equal(d.ok, true);
  return d.ok ? d.campuri : [];
}

const verifica = (p: [string, Buffer][], a: AsteptatGp = ASTEPTAT) => verificaIntoarcereaGp(p, a, GPE.publica);

describe("desfacerea raspunsului in octeti", () => {
  it("`+` e spatiu, `%XX` e octetul, `%` fara doua cifre ramane, numele ciudate se sar, ordinea sosirii se pastreaza", () => {
    const d = desfaCampurileGp(Buffer.from("A=1+2&B=%2B%2f%3D&C=%zz%4&&D&E%5F=x&n%C3%A9=y&F=%8A", "latin1"));
    assert.equal(d.ok, true);
    if (!d.ok) return;
    assert.deepEqual(d.campuri.map(([n, v]) => [n, v.toString("latin1")]), [
      ["A", "1 2"], ["B", "+/="], ["C", "%zz%4"], ["D", ""], ["E_", "x"], ["F", "\x8a"],
    ]);
  });

  it("refuza un raspuns prea lung ori cu prea multe campuri; unul gol nu are campuri", () => {
    assert.equal(desfaCampurileGp(Buffer.alloc(OCTETI_MAXIMI_RASPUNS_GP + 1, 0x61)).ok, false);
    assert.equal(desfaCampurileGp(Buffer.from(Array.from({ length: 81 }, (_, i) => `X${i}=1`).join("&"))).ok, false);
    const gol = desfaCampurileGp(Buffer.alloc(0));
    assert.deepEqual(gol, { ok: true, campuri: [] });
  });
});

describe("raspunsul semnat de GPE: verificarea", () => {
  it("reusita semnata, a platii din adresa: verificat, PRCODE 0", () => {
    const v = verifica(primit(reusita));
    assert.equal(v.fel, "verificat");
    if (v.fel !== "verificat") return;
    assert.deepEqual([v.prcode, v.srcode, v.text, v.mdSufix, v.necunoscute, v.codare], [0, 0, "OK", "", [], "octeti"]);
  });

  it("toate campurile optionale, sosite in ALTA ordine decat cea semnata (ACCODE inaintea lui ACSRES, ca in anexa)", () => {
    const campuri: CampDeProba[] = [
      ["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", NUMAR], ["MERORDERNUM", NUMAR], ["MD", ID], ["PRCODE", "0"], ["SRCODE", "0"],
      ["RESULTTEXT", "OK"], ["TOKEN", "AA74E7D7"], ["EXPIRY", "2912"], ["ACCODE", "69Z4IV"], ["ACSRES", "A"],
      ["PANPATTERN", "405607******0016"], ["DAYTOCAPTURE", "04122026"], ["ACRC", "00"], ["RRN", "000001267633"],
      ["PAR", "V0010013818"], ["TRACEID", "123456789012345"],
    ];
    const amestecate = [...campuri].reverse();
    const v = verifica(primit(amestecate));
    assert.equal(v.fel, "verificat");
  });

  it("⚠ numele schimbate intre ele (SRCODE=50&PRCODE=0 in loc de PRCODE=50&SRCODE=0) NU trec: sirul se face dupa nume", () => {
    const anulat: CampDeProba[] = [["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", NUMAR], ["MD", ID], ["PRCODE", "50"], ["SRCODE", "0"]];
    const semnat = raspunsSemnatDeGpe(anulat, { gpe: GPE.privata, merchantNumber: MERCHANT });
    assert.equal(verifica(semnat).fel, "verificat");
    /*
     * Aceleasi valori, in aceeasi ordine a sosirii, cu numele mutate (`...&SRCODE=50&PRCODE=0&...`): in ordinea
     * sosirii sirul ar fi exact cel semnat.
     */
    const mutat = semnat.map(([n, v]) => [n === "PRCODE" ? "SRCODE" : n === "SRCODE" ? "PRCODE" : n, v] as [string, Buffer]);
    assert.deepEqual(mutat.slice(3, 5).map(([n, v]) => `${n}=${v.toString("latin1")}`), ["SRCODE=50", "PRCODE=0"]);
    const v = verifica(mutat);
    assert.equal(v.fel, "neverificat");
    if (v.fel === "neverificat") assert.equal(v.prcode, "0");
  });

  it("orice valoare schimbata, un camp scos ori unul cunoscut adaugat: neverificat", () => {
    const bun = primit([["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", NUMAR], ["MD", ID], ["PRCODE", "50"], ["SRCODE", "0"], ["RESULTTEXT", "Canceled"]]);
    const schimba = (nume: string, v: string) => bun.map(([n, x]) => [n, n === nume ? Buffer.from(v) : x] as [string, Buffer]);
    assert.equal(verifica(schimba("PRCODE", "0")).fel, "neverificat");
    assert.equal(verifica(schimba("RESULTTEXT", "OK")).fel, "neverificat");
    assert.equal(verifica(bun.filter(([n]) => n !== "RESULTTEXT")).fel, "neverificat");
    assert.equal(verifica([...bun, ["MERORDERNUM", Buffer.from(NUMAR)]]).fel, "neverificat");
    assert.equal(verifica([...bun, ["ACRC", Buffer.from("")]]).fel, "neverificat");
  });

  it("DIGEST1 e obligatoriu si poarta numarul de comerciant: lipsa, fara comerciant ori cu altul, nu trece", () => {
    const bun = primit(reusita);
    assert.equal(verifica(bun.filter(([n]) => n !== "DIGEST1")).fel, "neverificat");
    assert.equal(verifica(bun.filter(([n]) => n !== "DIGEST")).fel, "neverificat");
    /* DIGEST1 = DIGEST (semnatura fara numarul de comerciant). */
    const digest = bun.find(([n]) => n === "DIGEST")![1];
    assert.equal(verifica(bun.map(([n, v]) => [n, n === "DIGEST1" ? digest : v] as [string, Buffer])).fel, "neverificat");
    /* Semnat de GPE pentru alt comerciant. */
    assert.equal(verifica(primit(reusita, { merchant: "1234567891" })).fel, "neverificat");
  });

  /* Gasite la proba mutatiilor (08.12.2026). */
  it("ordinea semnata e cea din specificatie, scrisa de mana: un refuz cu PRCODE si SRCODE diferite se verifica", () => {
    assert.deepEqual([...ORDINEA_RASPUNSULUI_GP], [
      "OPERATION", "ORDERNUMBER", "MERORDERNUM", "MD", "PRCODE", "SRCODE", "RESULTTEXT", "ADDINFO", "TOKEN", "EXPIRY",
      "ACSRES", "ACCODE", "PANPATTERN", "DAYTOCAPTURE", "TOKENREGSTATUS", "ACRC", "RRN", "PAR", "TRACEID",
    ]);
    assert.deepEqual([...ORDINEA_DIN_SPECIFICATIE_GP], [...ORDINEA_RASPUNSULUI_GP]);
    const refuz = reusita.map(([n, v]) => [n, n === "PRCODE" ? "30" : n === "SRCODE" ? "7" : n === "RESULTTEXT" ? "Declined" : v] as CampDeProba);
    const v = verifica(primit(refuz, { ordine: ["OPERATION", "ORDERNUMBER", "MD", "PRCODE", "SRCODE", "RESULTTEXT"] }));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual([v.prcode, v.srcode, v.text], [30, 7, "Declined"]);
    /* Semnat cu cele doua coduri inversate: nu se crede. */
    const inversat = verifica(primit(refuz, { ordine: ["OPERATION", "ORDERNUMBER", "MD", "SRCODE", "PRCODE", "RESULTTEXT"] }));
    assert.equal(inversat.fel === "neverificat" && inversat.motiv, MOTIV_SEMNATURA_NEVERIFICATA_GP);
  });

  it("un DIGEST ori un DIGEST1 lipsa se spune ca atare, nu ca semnatura gresita (fara alarma de certificat)", () => {
    const bun = primit(reusita);
    const motivul = (v: ReturnType<typeof verifica>) => (v.fel === "neverificat" ? v.motiv : v.fel);
    assert.equal(motivul(verifica(bun.filter(([n]) => n !== "DIGEST1"))), "lipseste campul DIGEST1");
    assert.equal(motivul(verifica(bun.filter(([n]) => n !== "DIGEST"))), "lipseste campul DIGEST");
  });

  it("⚠ se cer AMANDOUA semnaturile: DIGEST stricat cu DIGEST1 bun nu trece, nici invers", () => {
    const bun = primit(reusita);
    const stricat = (nume: string) => bun.map(([n, x]) => {
      if (n !== nume) return [n, x] as [string, Buffer];
      const s = x.toString("latin1");
      return [n, Buffer.from((s[0] === "A" ? "B" : "A") + s.slice(1), "latin1")] as [string, Buffer];
    });
    for (const nume of ["DIGEST", "DIGEST1"]) {
      const v = verifica(stricat(nume));
      assert.equal(v.fel === "neverificat" && v.motiv, MOTIV_SEMNATURA_NEVERIFICATA_GP, nume);
    }
  });

  it("semnat cu alta cheie decat a GPE: neverificat", () => {
    assert.equal(verifica(primit(reusita, { cheie: ALTA.privata })).fel, "neverificat");
  });

  it("un camp cunoscut repetat, chiar cu aceeasi valoare: neverificat", () => {
    const bun = primit(reusita);
    assert.equal(verifica([...bun, ["PRCODE", Buffer.from("0")]]).fel, "neverificat");
    assert.equal(verifica([["PRCODE", Buffer.from("50")], ...bun]).fel, "neverificat");
    assert.equal(verifica([...bun, ["DIGEST", bun.find(([n]) => n === "DIGEST")![1]]]).fel, "neverificat");
  });

  it("⚠ o valoare cu `|` nu se crede, chiar semnata: s-ar putea despica in doua campuri vecine", () => {
    const cuBara = primit([["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", NUMAR], ["MD", ID], ["PRCODE", "0"], ["SRCODE", "0"], ["RESULTTEXT", "a|b"]]);
    const v = verifica(cuBara);
    assert.equal(v.fel, "neverificat");
  });

  it("un camp necunoscut adaugat de altcineva nu strica nimic si ramane numit", () => {
    const v = verifica([...primit(reusita), ["FOO", Buffer.from("1")], ["prcode", Buffer.from("50")]]);
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual(v.necunoscute, ["FOO", "prcode"]);
  });

  it("numele necunoscute se tin minte o data fiecare, cel mult 20 (gasit la proba mutatiilor, 08.12.2026)", () => {
    const straine = Array.from({ length: 25 }, (_, i) => [`X${i}`, Buffer.from("1")] as [string, Buffer]);
    const v = verifica([...primit(reusita), ["FOO", Buffer.from("1")], ["FOO", Buffer.from("2")], ...straine]);
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual(v.necunoscute, ["FOO", ...Array.from({ length: 19 }, (_, i) => `X${i}`)]);
  });

  it("un camp necunoscut SEMNAT de GPE (adaugat de ei mai tarziu) face verificarea sa pice, cu numele lui in urma", () => {
    const ordine = [...ORDINEA_RASPUNSULUI_GP.slice(0, 7), "DETAILS", ...ORDINEA_RASPUNSULUI_GP.slice(7)];
    const v = verifica(primit([...reusita, ["DETAILS", "59452c6a"]], { ordine }));
    assert.equal(v.fel, "neverificat");
    if (v.fel === "neverificat") assert.deepEqual(v.necunoscute, ["DETAILS"]);
  });

  it("caracterele de control din RESULTTEXT devin spatii: textul ajunge in jurnal si in panou (proba mutatiilor, 08.12.2026)", () => {
    const cuControl = reusita.map(([n, v]) => [n, n === "RESULTTEXT" ? "Plata\u001b[31m refuzata\nlinia 2\u007f" : v] as CampDeProba);
    const v = verifica(primit(cuControl));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.equal(v.text, "Plata [31m refuzata linia 2");
  });

  it("ce se tine minte din raspuns (codurile unui raspuns neverificat, coada lui MD) e ASCII: restul devine `?`", () => {
    const cuId = reusita.map(([n, v]) => [n, n === "MD" ? `${ID}#ID=x\u00e9y` : v] as CampDeProba);
    const v = verifica(primit(cuId));
    assert.equal(v.fel === "verificat" && v.mdSufix, "ID=x??y");
    const rau = verifica([["OPERATION", Buffer.from("CREATE_ORDER")], ["PRCODE", Buffer.from("\u00e90\n", "utf8")]]);
    assert.equal(rau.fel === "neverificat" && rau.prcode, "??0?");
  });

  it("un camp optional trimis GOL intra gol in sir (doua separatoare alaturate)", () => {
    assert.equal(verifica(primit([...reusita, ["ACRC", ""]])).fel, "verificat");
  });

  it("un `+` necodat in DIGEST (devenit spatiu la desfacere) se pune la loc", () => {
    const bun = raspunsSemnatDeGpe(reusita, { gpe: GPE.privata, merchantNumber: MERCHANT });
    const adresa = codeazaCampurileGp(bun.filter(([n]) => n !== "DIGEST" && n !== "DIGEST1"))
      + `&DIGEST=${bun.find(([n]) => n === "DIGEST")![1].toString("latin1").replace(/\//g, "%2F").replace(/=/g, "%3D")}`
      + `&DIGEST1=${bun.find(([n]) => n === "DIGEST1")![1].toString("latin1").replace(/\//g, "%2F").replace(/=/g, "%3D")}`;
    const d = desfaCampurileGp(Buffer.from(adresa, "latin1"));
    assert.equal(d.ok && verifica(d.campuri).fel, "verificat");
  });

  it("adresa fara niciun camp: fara_date; numai campuri straine: neverificat", () => {
    assert.deepEqual(verifica([]), { fel: "fara_date" });
    assert.deepEqual(verifica([["utm_source", Buffer.from("x")]]), {
      fel: "neverificat", motiv: "niciun camp al raspunsului GP webpay", prcode: "", srcode: "", necunoscute: ["utm_source"],
    });
  });
});

describe("raspunsul semnat de GPE: legatura cu plata", () => {
  it("semnat, dar pentru alt numar de plata ori alt MD: nelegat", () => {
    assert.equal(verifica(primit(reusita), { ...ASTEPTAT, numar: "500000000000124" }).fel, "nelegat");
    assert.equal(verifica(primit(reusita), { ...ASTEPTAT, idPlata: "3f2b8c1e-5d4a-4e7b-9c2d-1a2b3c4d5e70" }).fel, "nelegat");
  });

  it("MD cu `#ID=...` adaugat de banca e al platii; MD lipit de alt text, nu", () => {
    const cuId = reusita.map(([n, v]) => [n, n === "MD" ? `${ID}#ID=200323-S1APST31-000001299560` : v] as CampDeProba);
    const v = verifica(primit(cuId));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.equal(v.mdSufix, "ID=200323-S1APST31-000001299560");
    const lipit = reusita.map(([n, v]) => [n, n === "MD" ? `${ID}0` : v] as CampDeProba);
    assert.equal(verifica(primit(lipit)).fel, "nelegat");
    assert.equal(verifica(primit(reusita.filter(([n]) => n !== "MD"))).fel, "nelegat");
  });

  it("alta operatie, MERORDERNUM altul, coduri nenumerice: nelegat; MERORDERNUM egal cu numarul: bun", () => {
    assert.equal(verifica(primit(reusita.map(([n, v]) => [n, n === "OPERATION" ? "CARD_VERIFICATION" : v] as CampDeProba))).fel, "nelegat");
    assert.equal(verifica(primit([...reusita, ["MERORDERNUM", "1"]])).fel, "nelegat");
    assert.equal(verifica(primit([...reusita, ["MERORDERNUM", NUMAR]])).fel, "verificat");
    assert.equal(verifica(primit(reusita.map(([n, v]) => [n, n === "PRCODE" ? "x" : v] as CampDeProba))).fel, "nelegat");
    assert.equal(verifica(primit(reusita.map(([n, v]) => [n, n === "SRCODE" ? "" : v] as CampDeProba))).fel, "nelegat");
  });
});

describe("raspunsul semnat de GPE: codarea lui RESULTTEXT", () => {
  const cp1250 = Buffer.from([0x8a, 0x70, 0x61, 0x74, 0x6e, 0xe1]); // „Špatná” in Windows-1250
  const cuText = (t: string | Buffer): CampDeProba[] => reusita.map(([n, v]) => [n, n === "RESULTTEXT" ? t : v] as CampDeProba);

  it("semnat si trimis in Windows-1250 (prin adresa): verificat pe octeti, text citit", () => {
    const v = verifica(primit(cuText(cp1250)));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual([v.text, v.codare], ["Špatná", "octeti"]);
  });

  it("semnat in Windows-1250, adus de browser in UTF-8 (formular recodat): verificat dupa recodare", () => {
    const semnat = raspunsSemnatDeGpe(cuText(cp1250), { gpe: GPE.privata, merchantNumber: MERCHANT });
    const recodat = semnat.map(([n, v]) => [n, n === "RESULTTEXT" ? Buffer.from("Špatná", "utf8") : v] as [string, Buffer]);
    const v = verifica(recodat);
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual([v.text, v.codare], ["Špatná", "recodat"]);
  });

  it("semnat in UTF-8, adus in Windows-1250: verificat dupa recodare; alt text: tot neverificat", () => {
    const semnat = raspunsSemnatDeGpe(cuText(Buffer.from("Špatná", "utf8")), { gpe: GPE.privata, merchantNumber: MERCHANT });
    const recodat = semnat.map(([n, v]) => [n, n === "RESULTTEXT" ? cp1250 : v] as [string, Buffer]);
    assert.equal(verifica(recodat).fel, "verificat");
    const altul = semnat.map(([n, v]) => [n, n === "RESULTTEXT" ? Buffer.from([0x8a, 0x70, 0x61, 0x74, 0x6e, 0xe9]) : v] as [string, Buffer]);
    assert.equal(verifica(altul).fel, "neverificat");
  });

  /** Raspunsul semnat, trecut prin adresa, apoi prin Next (interogarea refacuta ca UTF-8), desfacut ca la ruta. */
  const prinNext = (campuri: readonly [string, Buffer][]) => {
    const d = desfaCampurileGp(Buffer.from(prinNextGp(codeazaCampurileGp(campuri)), "latin1"));
    assert.equal(d.ok, true);
    return d.ok ? d.campuri : [];
  };
  const semnatDeGpe = (campuri: readonly CampDeProba[], cheie = GPE.privata) => raspunsSemnatDeGpe(campuri, { gpe: cheie, merchantNumber: MERCHANT });

  it("⚠⚠ semnat in Windows-1250, venit prin adresa si refacut de Next: neverificat, cu motivul textului stricat, nu al semnaturii", () => {
    const semnat = semnatDeGpe(cuText(cp1250));
    assert.ok(prinNextGp(codeazaCampurileGp(semnat)).includes("&RESULTTEXT=%EF%BF%BDpatn%EF%BF%BD&DIGEST="));
    const v = verifica(prinNext(semnat));
    assert.equal(v.fel, "neverificat");
    if (v.fel === "neverificat") assert.deepEqual([v.motiv, v.prcode, v.srcode], [MOTIV_TEXT_STRICAT_PE_DRUM_GP, "0", "0"]);
    /* Acelasi raspuns, neatins (prin formular): verificat. */
    assert.equal(verifica(primit(cuText(cp1250))).fel, "verificat");
  });

  it("Next nu strica un text ASCII ori UTF-8: semnatura se verifica si dupa el", () => {
    assert.equal(verifica(prinNext(semnatDeGpe(reusita))).fel, "verificat");
    const v = verifica(prinNext(semnatDeGpe(cuText(Buffer.from("Špatná, zamítnuto + 100%", "utf8")))));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.deepEqual([v.text, v.codare], ["Špatná, zamítnuto + 100%", "octeti"]);
  });

  it("⚠ fara semnul de inlocuire in RESULTTEXT, o semnatura care pica e a semnaturii (alarma ramane), oriunde altundeva ar fi semnul", () => {
    const strain = verifica(primit(cuText(cp1250), { cheie: ALTA.privata }));
    assert.equal(strain.fel === "neverificat" ? strain.motiv : strain.fel, MOTIV_SEMNATURA_NEVERIFICATA_GP);
    /* Semnul in MD (Windows-1250 stricat de Next), cu RESULTTEXT „OK”: tot semnatura. */
    const mdStricat = semnatDeGpe(reusita.map(([n, v]) => [n, n === "MD" ? Buffer.concat([Buffer.from(ID), Buffer.from([0x8a])]) : v] as CampDeProba));
    const v = verifica(prinNext(mdStricat));
    assert.equal(v.fel === "neverificat" ? v.motiv : v.fel, MOTIV_SEMNATURA_NEVERIFICATA_GP);
  });

  it("textul stricat pe drum, dar semnat cu alta cheie: tot textul stricat (certificatul gresit se vede la reusita, care e ASCII)", () => {
    const v = verifica(prinNext(semnatDeGpe(cuText(cp1250), ALTA.privata)));
    assert.equal(v.fel === "neverificat" ? v.motiv : v.fel, MOTIV_TEXT_STRICAT_PE_DRUM_GP);
  });

  it("U+FFFD semnat chiar de GPE in RESULTTEXT: verificat (semnul nu strica nimic singur)", () => {
    const v = verifica(primit(cuText("Zam�tnuto")));
    assert.equal(v.fel, "verificat");
    if (v.fel === "verificat") assert.equal(v.text, "Zam�tnuto");
  });

  it("motivul textului stricat incape intreg in urma platii (120 de semne)", () => {
    assert.ok(MOTIV_TEXT_STRICAT_PE_DRUM_GP.length <= 120, `${MOTIV_TEXT_STRICAT_PE_DRUM_GP.length} de semne`);
  });

  it("textul pentru om: UTF-8 cand e valid, Windows-1250 altfel", () => {
    assert.equal(textDinOctetiGp(Buffer.from("Plată", "utf8")), "Plată");
    assert.equal(textDinOctetiGp(cp1250), "Špatná");
  });
});
