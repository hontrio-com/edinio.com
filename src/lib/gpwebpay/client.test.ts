import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  RAMBURSARI_MAXIME_GP, intreabaStareaGp, messageIdRambursariiGp, ramburseazaLaGp, textulRaspunsuluiGp, verificaLegaturaGp,
  type ChemareGp,
} from "./client";
import { citesteXmlGp, type NodXmlGp } from "./soap";
import { semnaturaSeVerificaGp, sirulDeSemnatGp } from "./semnatura";
import { perecheFixa } from "./chei-de-proba";
import { EROARE_INTERNA_WS_DE_PROBA, eroareWsDeProba, raspunsWsDeProba } from "./gpe-de-proba";
import { inCp1250Gp } from "./codari";

/*
 * Clientul serviciului web GP webpay, cu `fetch` inlocuit. Raspunsurile au forma din exemplele WS API v1.19, semnate cu
 * o cheie „GPE” de proba facuta la rulare. Nimic de aici nu e masurat pe un cont GP webpay (vezi antetul din
 * `client.ts`). Numerele de comerciant si de plata sunt nascocite.
 */

const MAGAZIN = perecheFixa("magazin");
const GPE = perecheFixa("gpe");
const ALTA = perecheFixa("altcineva");
const MERCHANT = "9876543210";
const NUMAR = "500000000000042";
const ID = "3f2b8c1e-5d4a-4e7b-9c2d-1a2b3c4d5e6f";
const CONT: ChemareGp = { sandbox: true, merchantNumber: MERCHANT, cheiePrivata: MAGAZIN.privata, cheiePublicaGpe: GPE.publica };
const ADRESA_TEST = "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";

type Cerere = { adresa: string; metoda: string; antete: Record<string, string>; corp: string; redirect: unknown };
type Raspunde = (c: Cerere) => Response | Promise<Response>;

let cereri: Cerere[] = [];
let coada: Raspunde[] = [];
const fetchVechi = globalThis.fetch;

const xml = (corp: string | ((c: Cerere) => string), status = 200, antete: Record<string, string> = { "Content-Type": "text/xml; charset=utf-8" }) =>
  (c: Cerere) => new Response(typeof corp === "function" ? corp(c) : corp, { status, headers: antete });
const cade = (nume = "TimeoutError") => () => { const e = new Error("fara raspuns"); e.name = nume; throw e; };

beforeEach(() => {
  cereri = [];
  coada = [];
  globalThis.fetch = (async (adresa: unknown, init?: RequestInit) => {
    const cerere: Cerere = {
      adresa: String(adresa),
      metoda: String(init?.method ?? "GET"),
      antete: { ...(init?.headers as Record<string, string> | undefined) },
      corp: String(init?.body ?? ""),
      redirect: init?.redirect,
    };
    cereri.push(cerere);
    const raspunde = coada.shift();
    if (!raspunde) throw new Error(`cerere neasteptata catre ${cerere.adresa}`);
    return raspunde(cerere);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = fetchVechi;
  assert.equal(coada.length, 0, "au ramas raspunsuri nefolosite: s-au facut mai putine cereri decat astepta proba");
});

/** Campurile cererii (numele locale si textele), in ordinea din plic. */
function campurileCererii(corp: string): [string, string][] {
  const r = citesteXmlGp(corp);
  assert.equal(r.ok, true, "cererea trebuie sa fie XML citibil");
  if (!r.ok) return [];
  const body = r.radacina.copii.find((x) => x.local === "Body") as NodXmlGp;
  const interior = body.copii[0].copii[0];
  return interior.copii.map((x) => [x.local, x.text] as [string, string]);
}

/** `messageId`-ul cererii (raspunsurile de proba il intorc, ca GPE). */
const mid = (c: Cerere): string => campurileCererii(c.corp)[0][1];

describe("cererea catre serviciul web", () => {
  test("getPaymentStatus: adresa de test, POST, antetele SOAP 1.1, campurile in ordine si semnatura magazinului", async () => {
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" }, { gpe: GPE.privata })));
    const r = await intreabaStareaGp(CONT, NUMAR);
    assert.deepEqual(r, { fel: "stare", state: "8", status: "CAPTURED", subStatus: "SENT_TO_SETTLEMENT" });
    const [c] = cereri;
    assert.equal(c.adresa, ADRESA_TEST);
    assert.equal(c.metoda, "POST");
    assert.equal(c.redirect, "manual");
    assert.equal(c.antete["Content-Type"], "text/xml; charset=utf-8");
    assert.equal(c.antete.SOAPAction, '""');
    assert.ok(c.corp.includes("<v1:getPaymentStatus><v1:paymentStatusRequest>"));
    const campuri = campurileCererii(c.corp);
    assert.deepEqual(campuri.map(([n]) => n), ["messageId", "provider", "merchantNumber", "paymentNumber", "signature"]);
    const [m, provider, merchant, numar, semnatura] = campuri.map(([, v]) => v);
    assert.match(m, /^edn[0-9]{13}[0-9a-f]{16}$/);
    assert.deepEqual([provider, merchant, numar], ["0870", MERCHANT, NUMAR]);
    assert.equal(semnaturaSeVerificaGp(sirulDeSemnatGp([m, "0870", MERCHANT, NUMAR]), semnatura, MAGAZIN.publica), true);
  });

  test("mediul real merge la gazda reala", async () => {
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "1", status: "PENDING_AUTHORIZATION" }, { gpe: GPE.privata })));
    await intreabaStareaGp({ ...CONT, sandbox: false }, NUMAR);
    assert.equal(cereri[0].adresa, "https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService");
  });

  test("fiecare intrebare are alt messageId", async () => {
    for (let i = 0; i < 2; i++) coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "1", status: "UNPAID" }, { gpe: GPE.privata })));
    await intreabaStareaGp(CONT, NUMAR);
    await intreabaStareaGp(CONT, NUMAR);
    assert.notEqual(mid(cereri[0]), mid(cereri[1]));
  });

  test("processRefund: suma in bani dupa numarul platii, semnata; messageId-ul dat", async () => {
    const m = messageIdRambursariiGp(ID, 1)!;
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "11", status: "REFUNDED", subStatus: "PENDING_REFUND_SETTLEMENT" }, { gpe: GPE.privata, operatie: "processRefund" })));
    const r = await ramburseazaLaGp(CONT, NUMAR, 2413, m);
    assert.deepEqual(r, { fel: "stare", state: "11", status: "REFUNDED", subStatus: "PENDING_REFUND_SETTLEMENT" });
    const campuri = campurileCererii(cereri[0].corp);
    assert.ok(cereri[0].corp.includes("<v1:processRefund><v1:refundRequest>"));
    assert.deepEqual(campuri.map(([n]) => n), ["messageId", "provider", "merchantNumber", "paymentNumber", "amount", "signature"]);
    assert.equal(campuri[0][1], m);
    assert.equal(campuri[4][1], "2413");
    assert.equal(semnaturaSeVerificaGp(sirulDeSemnatGp([m, "0870", MERCHANT, NUMAR, "2413"]), campuri[5][1], MAGAZIN.publica), true);
  });

  test("date cu forma gresita nu pleaca: comerciant, numar, suma, messageId", async () => {
    const rele: Promise<unknown>[] = [
      intreabaStareaGp({ ...CONT, merchantNumber: "" }, NUMAR),
      intreabaStareaGp({ ...CONT, merchantNumber: "12|34" }, NUMAR),
      intreabaStareaGp(CONT, "0123"),
      intreabaStareaGp(CONT, "1234567890123456"),
      intreabaStareaGp(CONT, NUMAR, "scurt"),
      ramburseazaLaGp(CONT, NUMAR, 0, messageIdRambursariiGp(ID, 1)!),
      ramburseazaLaGp(CONT, NUMAR, 10.5, messageIdRambursariiGp(ID, 1)!),
      ramburseazaLaGp(CONT, NUMAR, NaN, messageIdRambursariiGp(ID, 1)!),
    ];
    for (const r of await Promise.all(rele)) assert.equal((r as { cod: string }).cod, "DATE");
    assert.equal(cereri.length, 0);
  });
});

describe("raspunsul serviciului web", () => {
  test("semnat cu alta cheie decat a GPE: necunoscut, SEMNATURA", async () => {
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED" }, { gpe: ALTA.privata })));
    const r = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(r.fel === "necunoscut" && r.cod, "SEMNATURA");
  });

  test("raspuns pentru alt messageId: necunoscut, STRAIN (si pentru o eroare)", async () => {
    coada.push(xml(() => raspunsWsDeProba({ messageId: "edn0000000000000aaaaaaaaaaaaaaaa", state: "8", status: "CAPTURED" }, { gpe: GPE.privata })));
    coada.push(xml(() => eroareWsDeProba({ messageId: "altul000000000000000", prcode: "1", srcode: "0" }, { gpe: GPE.privata }), 500));
    const a = await intreabaStareaGp(CONT, NUMAR);
    const b = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(a.fel === "necunoscut" && a.cod, "STRAIN");
    assert.equal(b.fel === "necunoscut" && b.cod, "STRAIN");
  });

  test("eroarea semnata (HTTP 500), pentru cererea noastra: eroare cu codurile ei", async () => {
    coada.push(xml((c) => eroareWsDeProba({ messageId: mid(c), prcode: "15", srcode: "0", text: "Object not found" }, { gpe: GPE.privata }), 500));
    assert.deepEqual(await intreabaStareaGp(CONT, NUMAR), { fel: "eroare", prcode: 15, srcode: 0, text: "Object not found" });
  });

  test("eroarea cu semnatura stricata: necunoscut; eroarea generala nesemnata: FAULT", async () => {
    coada.push(xml((c) => eroareWsDeProba({ messageId: mid(c), prcode: "15", srcode: "0" }, { gpe: ALTA.privata }), 500));
    coada.push(xml(EROARE_INTERNA_WS_DE_PROBA, 500));
    const a = await intreabaStareaGp(CONT, NUMAR);
    const b = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(a.fel === "necunoscut" && a.cod, "SEMNATURA");
    assert.equal(b.fel === "necunoscut" && b.cod, "FAULT");
  });

  test("o stare cu HTTP 500 nu e o stare", async () => {
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED" }, { gpe: GPE.privata }), 500));
    const r = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(r.fel === "necunoscut" && r.cod, "FORMA");
  });

  test("pagina HTML de la o poarta din fata (503), redirectare, timp depasit, retea: necunoscut, fara HTML in mesaj", async () => {
    coada.push(xml("<html><body><h1>Service&#32;Unavailable</h1><script>x()</script></body></html>", 503, { "Content-Type": "text/html" }));
    coada.push(() => new Response(null, { status: 302, headers: { Location: "https://altundeva.example/" } }));
    coada.push(cade("TimeoutError"));
    coada.push(cade("TypeError"));
    const r = [await intreabaStareaGp(CONT, NUMAR), await intreabaStareaGp(CONT, NUMAR), await intreabaStareaGp(CONT, NUMAR), await intreabaStareaGp(CONT, NUMAR)];
    assert.deepEqual(r.map((x) => x.fel === "necunoscut" && [x.status, x.cod]), [[503, "HTTP_503"], [302, "HTTP_302"], [0, "RETEA"], [0, "RETEA"]]);
    const m = (r[0] as { mesaj: string }).mesaj;
    assert.ok(m.includes("Service Unavailable") && !m.includes("<") && !m.includes("x()"), m);
    assert.equal((r[2] as { mesaj: string }).mesaj, "GP webpay nu a răspuns la timp.");
  });

  test("XML necitibil ori cu DOCTYPE: FORMA", async () => {
    coada.push(xml("nu e xml"));
    coada.push(xml((c) => `<!DOCTYPE x [<!ENTITY a "b">]>${raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED" }, { gpe: GPE.privata })}`));
    const a = await intreabaStareaGp(CONT, NUMAR);
    const b = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(a.fel === "necunoscut" && a.cod, "FORMA");
    assert.equal(b.fel === "necunoscut" && b.cod, "FORMA");
  });

  test("un raspuns urias nu se citeste pana la capat: MARE", async () => {
    coada.push(xml(`<a>${"x".repeat(300 * 1024)}</a>`));
    const r = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(r.fel === "necunoscut" && r.cod, "MARE");
  });

  test("un raspuns declarat Windows-1250, cu `É` in subStatus: decodat si verificat", async () => {
    coada.push((c) => {
      const corp = raspunsWsDeProba({ messageId: mid(c), state: "5", status: "REVERSED", subStatus: "REVERSED_BY_SYSTÉM" }, { gpe: GPE.privata, codare: "cp1250", cp1250: inCp1250Gp });
      const cuDeclaratie = `<?xml version="1.0" encoding="windows-1250"?>\n${corp}`;
      const octeti = inCp1250Gp(cuDeclaratie);
      assert.ok(octeti, "textul de proba nu incape in Windows-1250");
      return new Response(new Uint8Array(octeti), { status: 200, headers: { "Content-Type": "text/xml" } });
    });
    assert.deepEqual(await intreabaStareaGp(CONT, NUMAR), { fel: "stare", state: "5", status: "REVERSED", subStatus: "REVERSED_BY_SYSTÉM" });
    assert.equal(textulRaspunsuluiGp(Buffer.from("<a>ă</a>", "utf8")), "<a>ă</a>");
  });
});

describe("de aproape: timpul, caderile, codarile si mesajele (gasite la proba mutatiilor, 08.12.2026)", () => {
  test("cererea are un timp maxim de 25 de secunde: nici cronul, nici un buton din panou nu asteapta la nesfarsit", async () => {
    const semnal = AbortSignal as unknown as { timeout: (ms: number) => AbortSignal };
    const vechi = semnal.timeout;
    const cerute: number[] = [];
    semnal.timeout = (ms: number) => { cerute.push(ms); return vechi.call(AbortSignal, ms); };
    try {
      coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED" }, { gpe: GPE.privata })));
      await intreabaStareaGp(CONT, NUMAR);
    } finally {
      semnal.timeout = vechi;
    }
    assert.deepEqual(cerute, [25_000]);
  });

  test("fara raspuns: abandonul „nu a raspuns la timp”, reteaua „nu s-a putut face”, alta cadere isi spune numele", async () => {
    coada.push(cade("AbortError"));
    coada.push(cade("TypeError"));
    coada.push(cade("RangeError"));
    const r = [await intreabaStareaGp(CONT, NUMAR), await intreabaStareaGp(CONT, NUMAR), await intreabaStareaGp(CONT, NUMAR)];
    assert.deepEqual(r.map((x) => x.fel === "necunoscut" && [x.status, x.cod, x.mesaj]), [
      [0, "RETEA", "GP webpay nu a răspuns la timp."],
      [0, "RETEA", "Legătura cu GP webpay nu s-a putut face."],
      [0, "RETEA", "Legătura cu GP webpay nu s-a putut face (RangeError)."],
    ]);
  });

  test("un raspuns rupt pe drum nu se citeste pe jumatate: necunoscut, RETEA, spus ca rupt (nu „prea lung”)", async () => {
    coada.push(() => {
      let pas = 0;
      const corp = new ReadableStream<Uint8Array>({
        pull(ctl) {
          if (pas++ === 0) ctl.enqueue(new TextEncoder().encode('<?xml version="1.0"?><soapenv:Envelope'));
          else ctl.error(new TypeError("terminated"));
        },
      });
      return new Response(corp, { status: 200, headers: { "Content-Type": "text/xml" } });
    });
    const r = await intreabaStareaGp(CONT, NUMAR);
    assert.deepEqual(r, { fel: "necunoscut", status: 200, cod: "RETEA", mesaj: "Legătura cu GP webpay s-a rupt în timpul răspunsului; nu l-am citit." });
  });

  test("o declaratie „cp1250” e tot Windows-1250", () => {
    const octeti = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="cp1250"?><a>'), Buffer.from([0xc9, 0xe8]), Buffer.from("</a>")]);
    assert.equal(textulRaspunsuluiGp(octeti), '<?xml version="1.0" encoding="cp1250"?><a>Éč</a>');
  });

  test("datele cu forma gresita se spun ca atare, nu ca o semnatura picata", async () => {
    const r = await intreabaStareaGp({ ...CONT, merchantNumber: "12|34" }, NUMAR);
    assert.deepEqual(r, { fel: "necunoscut", status: 0, cod: "DATE", mesaj: "Datele cererii către GP webpay nu au forma așteptată; nu am trimis nimic." });
    assert.equal(cereri.length, 0);
  });

  test("raspunsul pentru alta cerere: o eroare isi spune codurile, o stare nu", async () => {
    coada.push(xml(() => eroareWsDeProba({ messageId: "altul000000000000000", prcode: "1", srcode: "2" }, { gpe: GPE.privata }), 500));
    coada.push(xml(() => raspunsWsDeProba({ messageId: "edn0000000000000aaaaaaaaaaaaaaaa", state: "8", status: "CAPTURED" }, { gpe: GPE.privata })));
    const a = await intreabaStareaGp(CONT, NUMAR);
    const b = await intreabaStareaGp(CONT, NUMAR);
    assert.equal(a.fel === "necunoscut" && a.mesaj,
      "GP webpay a răspuns cu o eroare pentru altă cerere decât a noastră (PRCODE 1, SRCODE 2): de regulă, cererea n-a putut fi citită.");
    assert.equal(b.fel === "necunoscut" && b.mesaj, "GP webpay a răspuns pentru altă cerere decât a noastră.");
  });

  test("eroarea semnata isi pastreaza si SRCODE-ul", async () => {
    coada.push(xml((c) => eroareWsDeProba({ messageId: mid(c), prcode: "1", srcode: "3", text: "camp prea lung (proba)" }, { gpe: GPE.privata }), 500));
    assert.deepEqual(await intreabaStareaGp(CONT, NUMAR), { fel: "eroare", prcode: 1, srcode: 3, text: "camp prea lung (proba)" });
  });
});

describe("rambursarea: messageId-ul ei", () => {
  test("acelasi pentru aceeasi incercare, altul pentru urmatoarea; forma ceruta de GPE", () => {
    const a = messageIdRambursariiGp(ID, 1);
    assert.equal(a, `ednR1x${ID.replace(/-/g, "")}`);
    assert.equal(messageIdRambursariiGp(ID, 1), a);
    assert.notEqual(messageIdRambursariiGp(ID, 2), a);
    assert.match(messageIdRambursariiGp(ID, RAMBURSARI_MAXIME_GP)!, /^[A-Za-z0-9]{16,256}$/);
    for (const [id, n] of [[ID, 0], [ID, RAMBURSARI_MAXIME_GP + 1], [ID, 1.5], [ID, NaN], ["nu-e-uuid", 1], [ID.toUpperCase(), 1]] as const) {
      assert.equal(messageIdRambursariiGp(id, n), null, `${id} ${n}`);
    }
  });
});

describe("verificarea legaturii", () => {
  const raspunde = (pr: string) => xml((c) => eroareWsDeProba({ messageId: mid(c), prcode: pr, srcode: "0" }, { gpe: GPE.privata }), 500);

  test("PRCODE 15 semnat pe un numar nou: buna, fara ciocnire; o stare: buna, CU ciocnire", async () => {
    coada.push(raspunde("15"));
    coada.push(xml((c) => raspunsWsDeProba({ messageId: mid(c), state: "8", status: "CAPTURED" }, { gpe: GPE.privata })));
    assert.deepEqual(await verificaLegaturaGp(CONT, "500000000000099"), { fel: "buna", ciocnire: false });
    assert.deepEqual(await verificaLegaturaGp(CONT, "500000000000100"), { fel: "buna", ciocnire: true });
    assert.equal(campurileCererii(cereri[0].corp)[3][1], "500000000000099");
  });

  test("31 si 11: chei respinse; 25: fara serviciu; alt cod ori semnatura stricata: necunoscut", async () => {
    for (const pr of ["31", "11", "25", "1000"]) coada.push(raspunde(pr));
    coada.push(xml((c) => eroareWsDeProba({ messageId: mid(c), prcode: "15", srcode: "0" }, { gpe: ALTA.privata }), 500));
    const r = [];
    for (let i = 0; i < 5; i++) r.push(await verificaLegaturaGp(CONT, "500000000000101"));
    assert.deepEqual(r.map((x) => x.fel), ["chei_refuzate", "chei_refuzate", "fara_serviciu", "necunoscut", "necunoscut"]);
    assert.equal(r[0].fel === "chei_refuzate" && r[0].prcode, 31);
    assert.equal(r[1].fel === "chei_refuzate" && r[1].prcode, 11);
    /* Gasit la proba mutatiilor (08.12.2026): codul poarta PRCODE-ul, pentru jurnal si panou. */
    assert.equal(r[3].fel === "necunoscut" && r[3].cod, "PRCODE_1000");
    assert.equal(r[4].fel === "necunoscut" && r[4].cod, "SEMNATURA");
  });
});
