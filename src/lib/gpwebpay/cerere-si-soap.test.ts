import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  adresaDeIntoarcereBunaGp, campurileFormularuluiGp, messageIdNouGp, MESSAGE_ID_GP_VALID, ORDINEA_FORMULARULUI_GP,
  sirulIntrebariiGp, sirulRambursariiGp, type DateFormularGp,
} from "./cerere";
import { citesteRaspunsulServiciuluiGp, citesteXmlGp, plicServiciuGp, raspunsulServiciuluiSeVerificaGp } from "./soap";
import { EROARE_INTERNA_WS_DE_PROBA, eroareWsDeProba, raspunsWsDeProba } from "./gpe-de-proba";
import { perecheFixa } from "./chei-de-proba";
import { areNonAsciiGp, inCp1250Gp } from "./codari";

const GPE = perecheFixa("gpe");
const ALTA = perecheFixa("altcineva");
const ID = "3f2b8c1e-5d4a-4e7b-9c2d-1a2b3c4d5e6f";
const BUN: DateFormularGp = {
  merchantNumber: "1234567890",
  numar: "500000000000123",
  sumaBani: 2413,
  adresaIntoarcere: `https://edinio.ro/api/gpwebpay/intoarcere/${ID}`,
  idPlata: ID,
};

describe("formularul CREATE_ORDER", () => {
  it("campurile obligatorii si MD, in ordinea din specificatie, iar sirul semnat e valorile lor unite cu |", () => {
    const r = campurileFormularuluiGp(BUN);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.campuri.map(([n]) => n), [...ORDINEA_FORMULARULUI_GP]);
    assert.deepEqual(r.campuri.map(([, v]) => v), ["1234567890", "CREATE_ORDER", "500000000000123", "2413", "946", "1", BUN.adresaIntoarcere, ID]);
    assert.equal(r.sir.toString("utf8"), `1234567890|CREATE_ORDER|500000000000123|2413|946|1|${BUN.adresaIntoarcere}|${ID}`);
  });

  it("refuza orice valoare fara forma ei: comerciant, numar, suma, adresa, id", () => {
    const rele: Partial<DateFormularGp>[] = [
      { merchantNumber: "" }, { merchantNumber: "12345678901" }, { merchantNumber: "123|456" }, { merchantNumber: "12 34" },
      { numar: "" }, { numar: "0123" }, { numar: "1234567890123456" }, { numar: "12a" }, { numar: "-5" },
      { sumaBani: 0 }, { sumaBani: -1 }, { sumaBani: 12.5 }, { sumaBani: NaN }, { sumaBani: 1_000_000_001 },
      { adresaIntoarcere: "" }, { idPlata: "nu-e-uuid" }, { idPlata: ID.toUpperCase() }, { idPlata: `${ID}0` }, { idPlata: `a${ID}` },
    ];
    for (const r of rele) assert.equal(campurileFormularuluiGp({ ...BUN, ...r }).ok, false, JSON.stringify(r));
  });

  it("adresa de intoarcere: http(s), fara parametri, fragment, utilizator, `|`, caractere ne-ASCII, cel mult 300", () => {
    assert.equal(adresaDeIntoarcereBunaGp(`https://magazin.ro/api/gpwebpay/intoarcere/${ID}`), true);
    assert.equal(adresaDeIntoarcereBunaGp(`http://localhost:3011/api/gpwebpay/intoarcere/${ID}`), true);
    for (const rea of [
      `https://magazin.ro/a?x=1`, `https://magazin.ro/a?`, `https://magazin.ro/a#f`, `https://u:p@magazin.ro/a`,
      `https://magazin.ro/a|b`, `https://magazin.ro/ă`, `https://magazin.ro/a b`, `ftp://magazin.ro/a`, `javascript:alert(1)`,
      `https://MAGAZIN.ro/a`, `https://magazin.ro`, `https://magazin.ro/${"a".repeat(290)}`, `/relativa`,
    ]) {
      assert.equal(adresaDeIntoarcereBunaGp(rea), false, rea);
    }
  });
});

describe("serviciul web: cererile", () => {
  it("messageId nou: 16-256 caractere permise, diferit la fiecare chemare", () => {
    const a = messageIdNouGp(1_765_000_000_000);
    const b = messageIdNouGp(1_765_000_000_000);
    assert.match(a, MESSAGE_ID_GP_VALID);
    assert.equal(a.length, 32);
    assert.notEqual(a, b);
  });

  it("sirurile semnate: getPaymentStatus si processRefund, in ordinea din tabel; o valoare stricata nu se semneaza", () => {
    const d = { messageId: "edn1765000000000abcdef0123456789", merchantNumber: "1234567890", numar: "500000000000123" };
    assert.equal(sirulIntrebariiGp(d, "0870")?.toString(), "edn1765000000000abcdef0123456789|0870|1234567890|500000000000123");
    assert.equal(sirulRambursariiGp({ ...d, sumaBani: 2413 }, "0870")?.toString(), "edn1765000000000abcdef0123456789|0870|1234567890|500000000000123|2413");
    assert.equal(sirulIntrebariiGp({ ...d, messageId: "scurt" }, "0870"), null);
    assert.equal(sirulIntrebariiGp({ ...d, messageId: "edn1765000000000abcdef012345678|" }, "0870"), null);
    assert.equal(sirulIntrebariiGp({ ...d, numar: "0" }, "0870"), null);
    assert.equal(sirulIntrebariiGp(d, "870"), null);
    assert.equal(sirulRambursariiGp({ ...d, sumaBani: 0 }, "0870"), null);
    assert.equal(sirulRambursariiGp({ ...d, sumaBani: 10.5 }, "0870"), null);
    /* Gasit la proba mutatiilor (08.12.2026): si la rambursare, o valoare de baza stricata nu se semneaza. */
    for (const rau of [{ messageId: "scurt" }, { merchantNumber: "123|456" }, { numar: "0" }]) {
      assert.equal(sirulRambursariiGp({ ...d, ...rau, sumaBani: 2413 }, "0870"), null, JSON.stringify(rau));
    }
    assert.equal(sirulRambursariiGp({ ...d, sumaBani: 2413 }, "870"), null);
  });

  it("codarile: ce e ASCII si ce incape in Windows-1250 (gasit la proba mutatiilor, 08.12.2026)", () => {
    assert.equal(areNonAsciiGp(Uint8Array.of(0x41, 0x7f)), false);
    assert.equal(areNonAsciiGp(Uint8Array.of(0x41, 0x80)), true);
    assert.equal(areNonAsciiGp(new Uint8Array(0)), false);
    assert.deepEqual([...(inCp1250Gp("a\u015f\u0163\u20ac") ?? [])], [0x61, 0xba, 0xfe, 0x80]);
    /* ș si ț cu virgula (U+0219, U+021B) nu sunt in Windows-1250: textul nu se poate scrie, nu se sare litera. */
    assert.equal(inCp1250Gp("a\u0219"), null);
    assert.equal(inCp1250Gp("\u021b"), null);
  });

  it("plicul: forma din exemple, campurile in ordine, citibil de cititorul nostru", () => {
    const plic = plicServiciuGp("getPaymentStatus", [["messageId", "m"], ["provider", "0870"], ["merchantNumber", "1"], ["paymentNumber", "5"], ["signature", "a+b/c="]]);
    assert.match(plic, /^<soapenv:Envelope xmlns:soapenv="http:\/\/schemas\.xmlsoap\.org\/soap\/envelope\/" xmlns:v1="http:\/\/gpe\.cz\/pay\/pay-ws\/proc\/v1" xmlns:type="http:\/\/gpe\.cz\/pay\/pay-ws\/proc\/v1\/type">/);
    assert.ok(plic.includes("<v1:getPaymentStatus><v1:paymentStatusRequest><type:messageId>m</type:messageId><type:provider>0870</type:provider>"));
    assert.ok(plic.includes("<type:signature>a+b/c=</type:signature></v1:paymentStatusRequest></v1:getPaymentStatus>"));
    const r = citesteXmlGp(plic);
    assert.equal(r.ok, true);
    const ramb = plicServiciuGp("processRefund", [["amount", "<&>"]]);
    assert.ok(ramb.includes("<v1:processRefund><v1:refundRequest><type:amount>&lt;&amp;&gt;</type:amount></v1:refundRequest></v1:processRefund>"));
  });
});

describe("cititorul XML, strict", () => {
  it("citeste declaratia, BOM-ul, comentariile, prefixele si atributele (care nu se pastreaza)", () => {
    const r = citesteXmlGp(`﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- x --><a:R xmlns:a="u" b='2'><a:x>1 &lt; 2 &amp; 3 &#x41;&#66; &gt; ></a:x><y/><!-- c --></a:R>\n`);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.radacina.local, "R");
    assert.equal(r.radacina.prefix, "a");
    assert.equal(r.radacina.copii[0].text, "1 < 2 & 3 AB > >");
    assert.equal(r.radacina.copii[1].local, "y");
  });

  it("refuza DOCTYPE, ENTITY, CDATA, instructiuni, entitati necunoscute, `&` singur, etichete stricate", () => {
    const rele = [
      `<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>`, `<a><!ENTITY x "y"></a>`, `<a><![CDATA[x]]></a>`, `<a><?php x ?></a>`,
      `<a>&x;</a>`, `<a>&nbsp;</a>`, `<a>A & B</a>`, `<a>&#0;</a>`, `<a>&#xD800;</a>`, `<a>&lt</a>`, `<a>&verylongentityname;</a>`,
      `<a><b></a></b>`, `<a>`, `<a></b>`, `<a/><b/>`, `x<a/>`, `<a/>x`, `<1a/>`, `<a b="<"/>`, `<a b=1/>`, `<a b="&x;"/>`,
      `<a><!-- neinchis </a>`, ``, `   `,
      /* Gasit la proba mutatiilor (08.12.2026): `&lt` fara `;`, iar textul de dupa pare sa-l inchida. */
      `<a>&lt&gt;;</a>`,
    ];
    for (const x of rele) assert.equal(citesteXmlGp(x).ok, false, x);
  });

  it("DOCTYPE, ENTITY si CDATA se refuza cu motivul lor (gasit la proba mutatiilor, 08.12.2026)", () => {
    for (const x of [`<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>`, `<a><!ENTITY x "y"></a>`, `<a><![CDATA[x]]></a>`]) {
      assert.deepEqual(citesteXmlGp(x), { ok: false, motiv: "DOCTYPE, ENTITY ori CDATA nu se primesc" }, x);
    }
  });

  it("refuza documentele prea adanci, prea mari ori cu prea multe elemente", () => {
    assert.equal(citesteXmlGp(`${"<a>".repeat(40)}${"</a>".repeat(40)}`).ok, false);
    assert.equal(citesteXmlGp(`<a>${"<b/>".repeat(1001)}</a>`).ok, false);
    assert.equal(citesteXmlGp(`<a>${"x".repeat(130 * 1024)}</a>`).ok, false);
    assert.equal(citesteXmlGp(`<a>${"<b/>".repeat(900)}</a>`).ok, true);
  });
});

describe("raspunsul serviciului web", () => {
  const MID = "edn1765000000000abcdef0123456789";

  it("starea, cu forma din exemplul specificatiei: citita si verificata cu cheia GPE", () => {
    const xml = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" }, { gpe: GPE.privata });
    const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
    assert.equal(r.fel, "stare");
    if (r.fel !== "stare") return;
    assert.deepEqual([r.messageId, r.state, r.status, r.subStatus], [MID, "8", "CAPTURED", "SENT_TO_SETTLEMENT"]);
    assert.equal(raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
    assert.equal(raspunsulServiciuluiSeVerificaGp(r, ALTA.publica), false);
  });

  it("campurile lipsa se sar din sir, cele goale intra goale; o lipsa transformata in gol nu se mai verifica", () => {
    const fara = raspunsWsDeProba({ messageId: MID, state: "1", status: "UNPAID" }, { gpe: GPE.privata });
    const r = citesteRaspunsulServiciuluiGp(fara, "getPaymentStatus");
    assert.equal(r.fel === "stare" && r.subStatus === null && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
    const gol = raspunsWsDeProba({ messageId: MID, state: "1", status: "UNPAID", subStatus: "" }, { gpe: GPE.privata });
    const g = citesteRaspunsulServiciuluiGp(gol, "getPaymentStatus");
    assert.equal(g.fel === "stare" && g.subStatus === "" && raspunsulServiciuluiSeVerificaGp(g, GPE.publica), true);
    /* Semnat fara subStatus, primit cu subStatus gol: alt sir. */
    const semnFara = /<ns3:signature>([^<]+)</.exec(fara)![1];
    const cuGol = raspunsWsDeProba({ messageId: MID, state: "1", status: "UNPAID", subStatus: "" }, { gpe: GPE.privata, semnatura: semnFara });
    const cg = citesteRaspunsulServiciuluiGp(cuGol, "getPaymentStatus");
    assert.equal(cg.fel === "stare" && raspunsulServiciuluiSeVerificaGp(cg, GPE.publica), false);
  });

  it("o valoare schimbata dupa semnare nu se mai verifica", () => {
    const xml = raspunsWsDeProba({ messageId: MID, state: "1", status: "UNPAID", subStatus: "CANCELED" }, { gpe: GPE.privata });
    const schimbat = xml.replace("<ns3:state>1</ns3:state>", "<ns3:state>7</ns3:state>").replace(">UNPAID<", ">CAPTURED<");
    const r = citesteRaspunsulServiciuluiGp(schimbat, "getPaymentStatus");
    assert.equal(r.fel === "stare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), false);
  });

  it("subStatus cu `É` (ca in anexa 3): semnat in UTF-8 ori in Windows-1250, se verifica", () => {
    for (const codare of ["utf8", "cp1250"] as const) {
      const xml = raspunsWsDeProba(
        { messageId: MID, state: "5", status: "REVERSED", subStatus: "REVERSED_BY_SYSTÉM" },
        { gpe: GPE.privata, codare, cp1250: inCp1250Gp },
      );
      const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
      assert.equal(r.fel === "stare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true, codare);
    }
  });

  it("semnatura scrisa pe mai multe randuri in XML se citeste fara spatii", () => {
    const xml = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED" }, { gpe: GPE.privata });
    const rupt = xml.replace(/<ns3:signature>([^<]+)</, (_t, s: string) => `<ns3:signature>${s.slice(0, 60)}\n    ${s.slice(60)}<`);
    const r = citesteRaspunsulServiciuluiGp(rupt, "getPaymentStatus");
    assert.equal(r.fel === "stare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
  });

  it("raspunsul rambursarii (`refundRequestResponse`) se citeste numai pentru processRefund", () => {
    const xml = raspunsWsDeProba({ messageId: MID, state: "11", status: "REFUNDED", subStatus: "PENDING_REFUND_SETTLEMENT" }, { gpe: GPE.privata, operatie: "processRefund" });
    assert.equal(citesteRaspunsulServiciuluiGp(xml, "processRefund").fel, "stare");
    assert.equal(citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus").fel, "necitibil");
  });

  it("eroarea semnata (Fault cu serviceException): citita si verificata; cea generala e nesemnata", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0", text: "Object not found" }, { gpe: GPE.privata });
    const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
    assert.equal(r.fel, "eroare");
    if (r.fel === "eroare") {
      assert.deepEqual([r.messageId, r.prcode, r.srcode, r.text], [MID, "15", "0", "Object not found"]);
      assert.equal(raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
    }
    const schimbat = citesteRaspunsulServiciuluiGp(xml.replace(">15<", ">0<"), "getPaymentStatus");
    assert.equal(schimbat.fel === "eroare" && raspunsulServiciuluiSeVerificaGp(schimbat, GPE.publica), false);
    assert.deepEqual(citesteRaspunsulServiciuluiGp(EROARE_INTERNA_WS_DE_PROBA, "getPaymentStatus"), { fel: "eroare_nesemnata", text: "Internal Error" });
  });

  it("eroarea semnata sub `paymentServiceException` (exemplul din HTTP API, PRCODE 7): citita si verificata la fel", () => {
    for (const operatie of ["getPaymentStatus", "processRefund"] as const) {
      const xml = eroareWsDeProba({ messageId: MID, prcode: "80", srcode: "0", text: "Duplicate MessageId" }, { gpe: GPE.privata, element: "paymentServiceException" });
      assert.ok(xml.includes("<ns4:paymentServiceException ") && !xml.includes("<ns4:serviceException "));
      const r = citesteRaspunsulServiciuluiGp(xml, operatie);
      assert.equal(r.fel, "eroare", operatie);
      if (r.fel !== "eroare") return;
      assert.deepEqual([r.messageId, r.prcode, r.srcode, r.text], [MID, "80", "0", "Duplicate MessageId"]);
      assert.equal(raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
      assert.equal(raspunsulServiciuluiSeVerificaGp(r, ALTA.publica), false);
      const schimbat = citesteRaspunsulServiciuluiGp(xml.replace(">80<", ">0<"), operatie);
      assert.equal(schimbat.fel === "eroare" && raspunsulServiciuluiSeVerificaGp(schimbat, GPE.publica), false);
    }
  });

  it("doua erori semnate in acelasi Fault (oricare nume, ori acelasi de doua ori): necitibil, nu se alege una", () => {
    const a = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0" }, { gpe: GPE.privata });
    const b = eroareWsDeProba({ messageId: MID, prcode: "0", srcode: "0" }, { gpe: GPE.privata, element: "paymentServiceException" });
    const exceptia = (x: string) => /<ns4:(?:payment)?[sS]erviceException [\s\S]*<\/ns4:(?:payment)?[sS]erviceException>/.exec(x)![0];
    const ambele = a.replace("</detail>", `${exceptia(b)}</detail>`);
    const dubla = a.replace("</detail>", `${exceptia(a)}</detail>`);
    const dublaPlatita = b.replace("</detail>", `${exceptia(b)}</detail>`);
    for (const x of [ambele, dubla, dublaPlatita]) {
      const r = citesteRaspunsulServiciuluiGp(x, "getPaymentStatus");
      assert.deepEqual(r, { fel: "necitibil", motiv: "Fault cu mai multe erori semnate" });
    }
  });

  it("un Fault cu alt element in `detail` (nici unul din cele doua nume) ramane nesemnat", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0", text: "Object not found" }, { gpe: GPE.privata })
      .replace(/ns4:serviceException/g, "ns4:otherException");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus"), { fel: "eroare_nesemnata", text: "Object not found" });
  });

  it("necitibil: element dublu, valoare cu elemente in ea, forma gresita, plic strain, Body cu doua elemente", () => {
    const bun = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED" }, { gpe: GPE.privata });
    const rele = [
      bun.replace("<ns3:state>8</ns3:state>", "<ns3:state>8</ns3:state><ns3:state>1</ns3:state>"),
      bun.replace("<ns3:state>8</ns3:state>", "<ns3:state><x>8</x></ns3:state>"),
      bun.replace("<ns3:state>8</ns3:state>", "<ns3:state>opt</ns3:state>"),
      bun.replace("<ns3:state>8</ns3:state>", ""),
      bun.replace(">CAPTURED<", ">captured<"),
      bun.replace(">CAPTURED<", ">CAPTURED|X<"),
      bun.replace(`<ns3:messageId>${MID}</ns3:messageId>`, "<ns3:messageId>a|b</ns3:messageId>"),
      bun.replace(/<ns3:signature>[^<]+<\/ns3:signature>/, ""),
      bun.replace("soapenv:Envelope", "soapenv:Plic").replace("/soapenv:Envelope", "/soapenv:Plic"),
      bun.replace("</soapenv:Body>", "<x/></soapenv:Body>"),
      "nu e xml", "",
    ];
    for (const x of rele) assert.equal(citesteRaspunsulServiciuluiGp(x, "getPaymentStatus").fel, "necitibil", x.slice(0, 80));
    const eroareRea = eroareWsDeProba({ messageId: MID, prcode: "x", srcode: "0" }, { gpe: GPE.privata });
    assert.equal(citesteRaspunsulServiciuluiGp(eroareRea, "getPaymentStatus").fel, "necitibil");
  });

  /* Gasite la proba mutatiilor (08.12.2026). */
  it("plicul fara Body ori cu doua Body: necitibil, fara sa arunce", () => {
    const bun = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED" }, { gpe: GPE.privata });
    const fara = bun.replace(/<soapenv:Body>[\s\S]*<\/soapenv:Body>/, "");
    const doua = bun.replace("</soapenv:Body>", "</soapenv:Body><soapenv:Body/>");
    assert.ok(!fara.includes("Body") && doua.split("<soapenv:Body").length === 3);
    for (const x of [fara, doua]) {
      assert.deepEqual(citesteRaspunsulServiciuluiGp(x, "getPaymentStatus"), { fel: "necitibil", motiv: "plicul nu are un singur Body" });
    }
  });

  it("un Fault cu doua `detail`: necitibil, fara sa arunce", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0" }, { gpe: GPE.privata }).replace("</detail>", "</detail><detail/>");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus"), { fel: "necitibil", motiv: "Fault cu mai multe detail" });
  });

  it("#semnatura: o bara in subStatus nu muta granitele campurilor semnate (status lipsa, subStatus „CAPTURED|...”)", () => {
    const bun = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" }, { gpe: GPE.privata });
    const semnatura = /<ns3:signature>([^<]+)</.exec(bun)![1];
    /* Acelasi sir semnat („MID|8|CAPTURED|SENT_TO_SETTLEMENT”), alte campuri: semnatura GPE s-ar verifica. */
    const mutat = raspunsWsDeProba({ messageId: MID, state: "8", subStatus: "CAPTURED|SENT_TO_SETTLEMENT" }, { gpe: GPE.privata, semnatura });
    assert.deepEqual(citesteRaspunsulServiciuluiGp(mutat, "getPaymentStatus"), { fel: "necitibil", motiv: "subStatus nu are forma lui" });
  });

  it("o eroare semnata cu un camp dublu ori lipsa: necitibil, cu motivul lui, fara sa arunce", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0" }, { gpe: GPE.privata });
    const pr = "<ns3:primaryReturnCode>15</ns3:primaryReturnCode>";
    assert.ok(xml.includes(pr));
    const dublu = xml.replace(pr, `${pr}<ns3:primaryReturnCode>0</ns3:primaryReturnCode>`);
    const lipsa = xml.replace(/<ns3:secondaryReturnCode>[^<]*<\/ns3:secondaryReturnCode>/, "");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(dublu, "getPaymentStatus"), { fel: "necitibil", motiv: "primaryReturnCode apare de mai multe ori" });
    assert.deepEqual(citesteRaspunsulServiciuluiGp(lipsa, "getPaymentStatus"), { fel: "necitibil", motiv: "lipseste secondaryReturnCode din eroare" });
  });

  it("un camp al erorii semnate cu elemente in el: necitibil, cu motivul lui", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0" }, { gpe: GPE.privata });
    const imbricat = xml.replace("<ns3:primaryReturnCode>15</ns3:primaryReturnCode>", "<ns3:primaryReturnCode><x>15</x></ns3:primaryReturnCode>");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(imbricat, "getPaymentStatus"), { fel: "necitibil", motiv: "primaryReturnCode are elemente in el" });
  });

  it("semnatura erorii scrisa pe mai multe randuri se citeste fara spatii si se verifica", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0" }, { gpe: GPE.privata });
    const semnatura = /<ns3:signature>([^<]+)</.exec(xml)![1];
    const rupt = xml.replace(semnatura, `${semnatura.slice(0, 60)}\n      ${semnatura.slice(60)}`);
    const r = citesteRaspunsulServiciuluiGp(rupt, "getPaymentStatus");
    assert.equal(r.fel === "eroare" && r.semnatura, semnatura);
    assert.equal(r.fel === "eroare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
  });

  it("#bani: raspunsul trebuie sa fie al operatiei cerute, cu un singur element inauntru", () => {
    const stare = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED" }, { gpe: GPE.privata });
    const rambursare = raspunsWsDeProba({ messageId: MID, state: "11", status: "REFUNDED" }, { gpe: GPE.privata, operatie: "processRefund" });
    /* Numai elementul din afara e al altei operatii; cel dinauntru e cel asteptat. */
    const afaraRambursare = stare.replace(/getPaymentStatusResponse/g, "processRefundResponse");
    const afaraStare = rambursare.replace(/processRefundResponse/g, "getPaymentStatusResponse");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(afaraRambursare, "getPaymentStatus"), { fel: "necitibil", motiv: "raspunsul nu e getPaymentStatusResponse" });
    assert.deepEqual(citesteRaspunsulServiciuluiGp(afaraStare, "processRefund"), { fel: "necitibil", motiv: "raspunsul nu e processRefundResponse" });
    const inPlus = stare.replace("</ns4:paymentStatusResponse>", "</ns4:paymentStatusResponse><ns4:altceva/>");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(inPlus, "getPaymentStatus"), { fel: "necitibil", motiv: "lipseste paymentStatusResponse" });
  });

  it("un camp al starii cu elemente in el: necitibil, cu numele lui (si subStatus, care poate fi gol)", () => {
    const bun = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" }, { gpe: GPE.privata });
    const state = bun.replace("<ns3:state>8</ns3:state>", "<ns3:state><x>8</x></ns3:state>");
    const sub = bun.replace(">SENT_TO_SETTLEMENT<", "><x>SENT_TO_SETTLEMENT</x><");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(state, "getPaymentStatus"), { fel: "necitibil", motiv: "state nu se poate citi" });
    assert.deepEqual(citesteRaspunsulServiciuluiGp(sub, "getPaymentStatus"), { fel: "necitibil", motiv: "subStatus nu se poate citi" });
  });

  it("campurile starii cu spatii ori randuri noi in jur se citesc taiate si se verifica", () => {
    const bun = raspunsWsDeProba({ messageId: MID, state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" }, { gpe: GPE.privata });
    const cuSpatii = bun.replace(/(<ns3:(messageId|state|status|subStatus)>)([^<]+)</g, (_t, a: string, _n: string, v: string) => `${a}\n   ${v}  \n<`);
    assert.notEqual(cuSpatii, bun);
    const r = citesteRaspunsulServiciuluiGp(cuSpatii, "getPaymentStatus");
    assert.equal(r.fel, "stare");
    if (r.fel !== "stare") return;
    assert.deepEqual([r.messageId, r.state, r.status, r.subStatus], [MID, "8", "CAPTURED", "SENT_TO_SETTLEMENT"]);
    assert.equal(raspunsulServiciuluiSeVerificaGp(r, GPE.publica), true);
  });

  it("#semnatura: o valoare cu diacritice semnata de altcineva nu se verifica in nicio codare, fara sa arunce", () => {
    for (const codare of ["utf8", "cp1250"] as const) {
      const xml = raspunsWsDeProba(
        { messageId: MID, state: "5", status: "REVERSED", subStatus: "REVERSED_BY_SYSTÉM" },
        { gpe: ALTA.privata, codare, cp1250: inCp1250Gp },
      );
      const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
      assert.equal(r.fel, "stare", codare);
      assert.equal(r.fel === "stare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), false, codare);
    }
    /* `Ș` (cu virgula) nu e in Windows-1250: a doua incercare nu se poate face, iar raspunsul ramane neverificat. */
    const xml = raspunsWsDeProba({ messageId: MID, state: "5", status: "REVERSED", subStatus: "ȘTERS" }, { gpe: ALTA.privata });
    const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
    assert.equal(r.fel, "stare");
    assert.equal(r.fel === "stare" && raspunsulServiciuluiSeVerificaGp(r, GPE.publica), false);
  });

  it("codurile erorii semnate sunt numere fara semn", () => {
    for (const [prcode, srcode] of [["-1", "0"], ["15", "-3"]]) {
      const xml = eroareWsDeProba({ messageId: MID, prcode, srcode }, { gpe: GPE.privata });
      assert.deepEqual(citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus"), { fel: "necitibil", motiv: "eroarea nu are forma din specificatie" });
    }
  });

  it("textul unui Fault iese fara caractere de control (ajunge in jurnal si in panou)", () => {
    const xml = eroareWsDeProba({ messageId: MID, prcode: "15", srcode: "0", text: "Obiect\u0007negasit\r\nlinia 2\u001b[31m" }, { gpe: GPE.privata });
    const r = citesteRaspunsulServiciuluiGp(xml, "getPaymentStatus");
    assert.equal(r.fel === "eroare" && r.text, "Obiect negasit linia 2 [31m");
    const nesemnata = EROARE_INTERNA_WS_DE_PROBA.replace("Internal Error", "Internal\nError\t\u0000");
    assert.deepEqual(citesteRaspunsulServiciuluiGp(nesemnata, "getPaymentStatus"), { fel: "eroare_nesemnata", text: "Internal Error" });
  });
});
