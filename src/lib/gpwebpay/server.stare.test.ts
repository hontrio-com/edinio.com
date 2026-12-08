import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  COMANDA, MAGAZIN, MERCHANT, MIN, ORA, STRAINA,
  cfgInBaza, cfgProaspat, comanda, cuInainteDe, cuInterogarea, eroareInternaLaGpe, eroareLaGpe, inchideLumea, istoric, lume, lumeNoua, notificari,
  peRand, peste, plataTrimisa, proaspata, schimbaPlata, seminte, stareLaGpe, taceGpe, titluri, urme,
} from "./lumea-de-proba";
import type { GpwebpayConfig } from "./config";
import {
  aplicaCitireaGp, aplicaRezultatSemnatGp, intreabaSiAplicaGp, noteazaCeAAratatGpe, numarulRambursariiGp, sesiuneaAMurit,
  inchideNepornitaGp, succesulSemnatTine, type RandPlata, type SursaStare,
} from "./server";

/*
 * ═══ STAREA PLATII SI REGULA DESPRE BANI A BCR GP WEBPAY, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `server.ts` (intrebarea, aplicarea citirii, banii intorsi, intrerupatorul, semnele), pe baza
 * de proba si cu serviciul web inlocuit la nivel de `fetch` (`lumea-de-proba.ts`). Raspunsul GPE pleaca de la XML-ul
 * semnat si trece prin clientul, cititorul si verificatorul adevarat: se probeaza tot drumul, de la ce semneaza GPE la
 * ce ramane in baza (plata, comanda, vestile catre comerciant, jurnalul).
 *
 * ⚠ Raspunsurile au forma din WS API v1.19; nimic de aici nu a fost masurat pe un cont GP webpay. Cheile sunt facute la
 * rulare, numarul de comerciant e nascocit.
 */

let CFG: GpwebpayConfig;
const intreaba = (p: RandPlata, sursa: SursaStare = "cron", cfg: GpwebpayConfig = CFG) => intreabaSiAplicaGp(lume.baza as never, cfg, p, sursa);
const gpe = (...r: Parameters<typeof peRand>) => { lume.peGpe = peRand(...r); };
const ADRESA_TEST = "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";
const TITLU_OPRITE = "BCR GP webpay: plățile sunt oprite până scrii din nou cheile";

/** O plata facuta si legata de comanda: comanda e platita prin ea. */
async function plataIncasata(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const p = await plataTrimisa(extra);
  gpe(stareLaGpe("8", "CAPTURED"));
  const r = await intreaba(p);
  assert.equal(r.fel, "aplicata");
  assert.equal(comanda().payment_status, "paid");
  lume.apeluri = [];
  return proaspata(p);
}

beforeEach(() => {
  lumeNoua();
  seminte();
  CFG = cfgProaspat();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════
describe("cererea catre serviciul web", () => {
  test("o plata de test: gazda de test, numarul ei, numarul de comerciant, semnata cu cheia magazinului", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(lume.apeluri.length, 1);
    const [a] = lume.apeluri;
    assert.equal(a.adresa, ADRESA_TEST);
    assert.equal(a.operatie, "getPaymentStatus");
    assert.equal(a.numar, String(p.numar));
    assert.equal(a.merchantNumber, MERCHANT);
    assert.equal(a.semnaturaBuna, true);
  });

  test("o plata reala merge la gazda reala", async () => {
    const p = await plataTrimisa({ mediu: "live" });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p, "cron", cfgProaspat({ sandbox: false }));
    assert.equal(lume.apeluri[0].adresa, "https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService");
  });

  test("fara formular dat (GPE nu stie de plata): nicio cerere", async () => {
    const p = await plataTrimisa({ stare: "creata", trimisa_la: null });
    const r = await intreaba(p);
    assert.equal(r.fel, "sarita");
    assert.equal(lume.apeluri.length, 0);
  });

  test("alt numar de comerciant ori alt mediu decat ale platii: nicio cerere", async () => {
    const p = await plataTrimisa();
    assert.equal((await intreaba(p, "cron", cfgProaspat({ merchant_number: "1111111111" }))).fel, "sarita");
    assert.equal((await intreaba(p, "cron", cfgProaspat({ sandbox: false }))).fel, "sarita");
    assert.equal(lume.apeluri.length, 0);
  });

  test("fara serviciu web (GPE a spus 25) ori cu cheile refuzate: nicio cerere", async () => {
    const p = await plataTrimisa();
    assert.equal((await intreaba(p, "cron", cfgProaspat({ serviciu_web: "nu" }))).fel, "sarita");
    assert.equal((await intreaba(p, "cron", cfgProaspat({ chei_refuzate_la: peste(-ORA) }))).fel, "sarita");
    assert.equal(lume.apeluri.length, 0);
  });

  test("cheia care nu se deschide cu parola salvata: nicio cerere; comerciantul afla o data, nu la fiecare plata", async () => {
    const p = await plataTrimisa();
    const strica = cfgProaspat({ parola_cheii: "alta-parola-decat-a-cheii" });
    assert.equal((await intreaba(p, "cron", strica)).fel, "sarita");
    assert.equal((await intreaba(p, "cron", cfgProaspat({ parola_cheii: "alta-parola-decat-a-cheii" }))).fel, "sarita");
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(titluri(), ["BCR GP webpay: cheile salvate nu se pot folosi"]);
    assert.equal(urme("critical").length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("CAPTURED: banii au intrat", () => {
  test("plata se scrie platita si comanda se marcheaza platita PRIN EA", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED", "SENT_TO_SETTLEMENT"));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita", intors: "nimic", intorsSchimbat: false });
    const x = proaspata(p);
    assert.equal(x.stare, "platita");
    assert.equal(x.status_banca, "CAPTURED");
    assert.equal(Number(x.intors_bani), 0);
    assert.ok(x.interogata_la);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().gpwebpay_order_id, p.id);
    assert.deepEqual(titluri(), []);
    const ultima = istoric(p).at(-1)!;
    assert.equal(ultima.fel, "cron");
    assert.equal(ultima.stare, "platita");
    assert.equal(ultima.state, "8");
  });

  test("prescurtarea „CA” se citeste la fel", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("7", "CA"));
    assert.equal((await intreaba(p)).fel, "aplicata");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("a doua citire la fel nu lungeste istoricul, nu mai marcheaza si nu spune nimic", async () => {
    const p = await plataIncasata();
    const lung = istoric(p).length;
    gpe(stareLaGpe("8", "CAPTURED"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "deja_platita");
    assert.equal(istoric(p).length, lung);
    assert.deepEqual(titluri(), []);
  });

  test("comanda modificata dupa pornire (alt total): NU se marcheaza; comerciantul afla o singura data", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { total: 30 });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"), stareLaGpe("8", "CAPTURED"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).semnal, "suma_diferita");
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), ["Suma plătită prin BCR GP webpay diferă de comanda #0123"]);
    assert.match(String(notificari()[0].message), /totalul comenzii este acum 30 lei/);
  });

  test("comanda anulata: nemarcata, comerciantul afla", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { status: "cancelled" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plată BCR GP webpay primită pentru o comandă anulată (#0123)"]);
  });

  test("comanda platita deja prin ALTA plata GP webpay: plata dubla, comanda neatinsa", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", gpwebpay_order_id: "00000000-0000-4000-8000-00000000aaaa" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(comanda().gpwebpay_order_id, "00000000-0000-4000-8000-00000000aaaa");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin BCR GP webpay"]);
  });

  test("comanda marcata platita de mana: „platita altfel”, nu „dubla”", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.deepEqual(titluri(), ["Plată BCR GP webpay primită pentru comanda #0123, deja marcată plătită"]);
  });

  test("comanda trecuta pe alta metoda de plata: nemarcata, comerciantul afla", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_method: "ramburs" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plată BCR GP webpay primită, dar comanda #0123 are altă metodă de plată"]);
  });

  test("⚠ numarul platii contestat (PRCODE 14 la pornire): banii aratati NU marcheaza comanda", async () => {
    const p = await plataTrimisa({ numar_contestat: true });
    gpe(stareLaGpe("8", "CAPTURED"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine (număr de plată contestat)"]);
  });

  test("marcarea comenzii pica: plata ramane platita, raspunsul cere reluarea, iar intrebarea urmatoare marcheaza", async () => {
    const p = await plataTrimisa();
    lume.baza.cade("orders", "update", "baza a cazut", 1);
    gpe(stareLaGpe("8", "CAPTURED"), stareLaGpe("8", "CAPTURED"));
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    const r2 = await intreaba(proaspata(p));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("PENDING_CAPTURE: banii doar blocati", () => {
  test("pre-autorizata: comanda nemarcata; comerciantul afla o data ca are de incasat din portal", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("4", "PENDING_CAPTURE"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "asteapta_incasarea");
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comanda().payment_status, "unpaid");
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 e pre-autorizată: încaseaz-o din portalul GP webpay"]);
  });

  test("incasata apoi din portal: platita, comanda marcata", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("7", "CAPTURED"));
    await intreaba(p);
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("blocarea anulata la banca (REVERSED): respinsa, cu motivul spus", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("5", "REVERSED"));
    await intreaba(p);
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(proaspata(p).cod_refuz, "ANULATA_LA_BANCA");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ o citire „neplatita” peste o plata vazuta blocata NU o inchide: nelamurita, nimic schimbat", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    const inainte = proaspata(p);
    const r = await intreaba(inainte);
    assert.equal(r.fel, "nelamurita");
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(proaspata(p).updated_at, inainte.updated_at);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("fara bani: in curs, respinsa, expirata", () => {
  test("PENDING_AUTHORIZATION (1) cat pagina e a clientului: ramane trimisa (cronul nu inchide nimic)", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.stare, "trimisa");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.ok(proaspata(p).interogata_la);
  });

  test("PENDING_AUTHORIZATION (1) dupa moartea paginii: expirata, cu motivul timpului", async () => {
    const p = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).motiv, "Pagina de plată a expirat fără ca plata să fie făcută.");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("PENDING_AUTHORIZATION (1) la intoarcerea clientului: expirata, „s-a intors fara sa plateasca”", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p, "intoarcere");
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).motiv, "Clientul s-a întors în magazin fără să plătească.");
  });

  test("3-D Secure in curs (2): in_curs; dupa moartea paginii, expirata", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("2", "PENDING_AUTHORIZATION"));
    await intreaba(p, "intoarcere");
    assert.equal(proaspata(p).stare, "in_curs");
    const veche = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(stareLaGpe("2", "PENDING_AUTHORIZATION"));
    await intreaba(veche);
    assert.equal(proaspata(veche).stare, "expirata");
  });

  test("autorizarea plecata la banca clientului (3): in_curs chiar dupa moartea paginii (banii pot aparea)", async () => {
    const p = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(stareLaGpe("3", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "in_curs");
  });

  for (const [state, cod] of [["6", "UNPAID_6"], ["13", "UNPAID_13"], ["14", "UNPAID_14"]] as const) {
    test(`UNPAID ${state}: respinsa, codul ${cod} pe plata, comanda neatinsa, nicio veste`, async () => {
      const p = await plataTrimisa();
      gpe(stareLaGpe(state, "UNPAID"));
      await intreaba(p);
      assert.equal(proaspata(p).stare, "respinsa");
      assert.equal(proaspata(p).cod_refuz, cod);
      assert.equal(comanda().payment_status, "unpaid");
      assert.deepEqual(titluri(), []);
    });
  }

  test("UNPAID 20: expirata, „clientul a renuntat pe pagina bancii”; UNPAID 21: „anulata automat”", async () => {
    const a = await plataTrimisa();
    gpe(stareLaGpe("20", "UNPAID"));
    await intreaba(a);
    assert.equal(proaspata(a).stare, "expirata");
    assert.equal(proaspata(a).cod_refuz, "UNPAID_20");
    assert.equal(proaspata(a).motiv, "Clientul a renunțat la plată pe pagina băncii.");
    const b = await plataTrimisa();
    gpe(stareLaGpe("21", "UNPAID"));
    await intreaba(b);
    assert.equal(proaspata(b).motiv, "Banca a anulat automat plata, fără ca ea să fie făcută.");
  });

  test("o plata expirata pe care banca o arata apoi incasata: platita, motivul expirarii sters, comanda marcata", async () => {
    const p = await plataTrimisa({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("banii intorsi", () => {
  test("REFUNDED dupa incasare: intoarsa toata, comanda rambursata, comerciantul afla", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("11", "REFUNDED"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.intors, "tot");
    assert.equal(r.fel === "aplicata" && r.intorsSchimbat, true);
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(titluri().length, 1);
  });

  test("REVERSED pe o plata vazuta incasata: intoarsa toata", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("5", "REVERSED"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(Number(proaspata(p).intors_bani), 2413);
  });

  test("PARTIAL_PAYMENT: „nu stim cat”, comanda neatinsa, comerciantul afla o singura data", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("8", "PARTIAL_PAYMENT"), stareLaGpe("8", "PARTIAL_PAYMENT"));
    await intreaba(p);
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comanda().payment_status, "paid");
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 e încasată ori rambursată doar în parte"]);
  });

  test("PARTIAL_PAYMENT pe o plata inca nelegata: comanda NU se marcheaza", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "PARTIAL_PAYMENT"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).semnal, "plata_partiala");
    assert.equal(titluri().length, 1);
  });

  test("dupa „in parte”, banca o arata iar intreaga (CAPTURED): nimic intors, comerciantul afla", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("8", "PARTIAL_PAYMENT"), stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    await intreaba(proaspata(p));
    assert.equal(Number(proaspata(p).intors_bani), 0);
    assert.equal(titluri().at(-1), "Plata BCR GP webpay a comenzii #0123: încasată întreagă");
  });

  test("plata in plus intoarsa: comanda (platita prin alta plata) ramane cum e", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", status: "confirmed", gpwebpay_order_id: "00000000-0000-4000-8000-00000000aaaa" });
    const p = await plataTrimisa({ stare: "platita" });
    gpe(stareLaGpe("11", "REFUNDED"));
    await intreaba(p);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(titluri().at(-1), "Plata în plus a comenzii #0123 a fost întoarsă");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("GPE nu cunoaste plata (PRCODE 15)", () => {
  test("cat pagina e a clientului: ramane trimisa (cronul ii scrie doar locul in rand)", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(15, 0, "Object not found"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.stare, "trimisa");
    assert.ok(proaspata(p).interogata_la);
  });

  test("dupa moartea paginii: expirata", async () => {
    const p = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(eroareLaGpe(15));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).motiv, "Pagina de plată a expirat fără ca plata să fie făcută.");
  });

  test("⚠ pentru o plata despre care banca ne-a mai spus ceva: nu se atinge, nelamurita, urma pentru noi", async () => {
    const p = await plataTrimisa({ stare: "in_curs", status_banca: "PENDING_AUTHORIZATION", created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(eroareLaGpe(15));
    const r = await intreaba(p);
    assert.equal(r.fel, "nelamurita");
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(urme().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("intrerupatorul: GPE respinge semnatura (31) ori numarul de comerciant (11)", () => {
  for (const cod of [31, 11]) {
    test(`PRCODE ${cod}: platile se opresc (in baza si pe loc), comerciantul afla o data, nimic nu se mai trimite`, async () => {
      const a = await plataTrimisa();
      const b = await plataTrimisa();
      gpe(eroareLaGpe(cod));
      const r = await intreaba(a);
      assert.deepEqual(r.fel === "refuz" && [r.fel, r.deChei], ["refuz", true]);
      assert.ok(CFG.chei_refuzate_la, "configurarea din mana nu s-a marcat pe loc");
      assert.ok(cfgInBaza().chei_refuzate_la, "intrerupatorul nu s-a scris in baza");
      assert.equal(cfgInBaza().legatura_verificata, false);
      assert.equal((await intreaba(b)).fel, "sarita");
      assert.equal(lume.apeluri.length, 1);
      assert.deepEqual(titluri(), [TITLU_OPRITE]);
      assert.equal(proaspata(a).stare, "trimisa");
    });
  }

  test("un refuz sosit pentru datele VECHI nu opreste datele noi, salvate intre timp", async () => {
    const p = await plataTrimisa();
    const vechi = cfgProaspat({ versiune_chei: "versiunea-0" });
    gpe(eroareLaGpe(31));
    await intreaba(p, "cron", vechi);
    assert.equal(cfgInBaza().chei_refuzate_la, "");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ refuzul nu se poate nota (raspuns fara forma): comerciantul afla oricum, cu urma critica", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    lume.baza.functie("gpwebpay_noteaza_refuz", () => null);
    const p = await plataTrimisa();
    gpe(eroareLaGpe(31));
    await intreaba(p);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.ok(urme("critical").some((j) => j.message.startsWith("refuzul cheilor GP webpay nu s-a putut nota")));
  });

  test("⚠ refuzul nu se poate nota de doua ori la rand (doua rulari): comerciantul afla o singura data in sase ore", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    lume.baza.cadeFunctia("gpwebpay_noteaza_refuz", "functia a cazut", 2);
    const a = await plataTrimisa();
    const b = await plataTrimisa();
    gpe(eroareLaGpe(31), eroareLaGpe(31));
    await intreaba(a, "cron", cfgProaspat());
    await intreaba(b, "cron", cfgProaspat());
    assert.equal(lume.apeluri.length, 2);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(lume.ferestre.get(`gpwebpay-configurare:${MAGAZIN}:chei`), 6 * 3600);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("fara serviciu web (PRCODE 25)", () => {
  test("se tine minte pe loc si cand baza nu poate nota: urmatoarele plati ale rularii nu mai intreaba", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    lume.baza.cadeFunctia("gpwebpay_noteaza_primire");
    const a = await plataTrimisa();
    const b = await plataTrimisa();
    gpe(eroareLaGpe(25));
    assert.equal((await intreaba(a)).fel, "sarita");
    assert.equal(CFG.serviciu_web, "nu");
    assert.equal((await intreaba(b)).fel, "sarita");
    assert.equal(lume.apeluri.length, 1);
    assert.equal(urme("error").length, 1);
  });

  test("se tine minte in configurare (in baza si pe loc); plata nu se atinge", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(25));
    const r = await intreaba(p);
    assert.equal(r.fel, "sarita");
    assert.equal(CFG.serviciu_web, "nu");
    assert.equal(cfgInBaza().serviciu_web, "nu");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal((await intreaba(p)).fel, "sarita");
    assert.equal(lume.apeluri.length, 1);
  });

  test("un raspuns semnat noteaza serviciul web pornit si legatura verificata", async () => {
    lume.baza.schimba("store_settings", () => true, { gpwebpay_config: { ...(lume.baza.randuri("store_settings")[0].gpwebpay_config as object), serviciu_web: "", legatura_verificata: false } });
    const cfg = cfgInBaza();
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p, "cron", cfg);
    assert.equal(cfgInBaza().serviciu_web, "da");
    assert.equal(cfgInBaza().legatura_verificata, true);
    /* Gasita la proba mutatiilor (08.12.2026): si configurarea din mana, ca o rulare sa nu cheme baza la fiecare plata. */
    assert.equal(cfg.legatura_verificata, true);
    assert.equal(cfg.serviciu_web, "da");
  });

  test("dupa un refuz al cheilor, ce arata GPE nu mai marcheaza configurarea din mana drept buna", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const cfg = cfgProaspat({ legatura_verificata: false, serviciu_web: "" });
    cfg.chei_refuzate_la = peste(-MIN);
    await noteazaCeAAratatGpe(lume.baza as never, cfg, {
      businessId: MAGAZIN, versiune: cfg.versiune_chei, serviciuWeb: "da", verificata: true, actiune: "gpwebpay-reconciliere",
    });
    assert.equal(cfg.legatura_verificata, false);
    assert.equal(cfg.serviciu_web, "");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("raspunsuri care nu se pot folosi: nimic nu se schimba", () => {
  test("semnat cu alta cheie decat a GPE: reincearca; comerciantul afla (o data la sase ore) ca certificatul nu se potriveste", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED", undefined, { gpe: STRAINA.privata }), stareLaGpe("8", "CAPTURED", undefined, { gpe: STRAINA.privata }));
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Răspunsurile BCR GP webpay nu trec verificarea semnăturii"]);
  });

  test("GPE tace: reincearca, randul neatins", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("eroarea generala nesemnata: reincearca", async () => {
    const p = await plataTrimisa();
    gpe(eroareInternaLaGpe());
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("o eroare semnata pe care n-o putem folosi (1000): reincearca, cu codul ei", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(1000, 0, "Technical problem"));
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(r.fel === "reincearca" && r.cod, "GP_1000_0");
  });

  test("o pereche state/status necunoscuta: nelamurita, randul neatins, urma pentru noi", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "CAPTURED"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(urme().length, 1);
  });

  test("⚠ banca nu „pierde” bani: o citire neplatita peste o plata incasata e nelamurita", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("20", "UNPAID"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("doi cititori deodata", () => {
  test("⚠ un raspuns mai vechi nu sterge ce a aflat altcineva intre timp (platita ramane platita)", async () => {
    const p = await plataTrimisa();
    /* Altcineva aplica CAPTURED chiar inaintea scrierii noastre; raspunsul nostru spune inca „in asteptare”. */
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ stare: "platita", status_banca: "CAPTURED" }).eq("id", p.id));
    });
    lume.peGpe = peRand(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    const r = await aplicaCitireaGp(baza as never, p, { state: "1", status: "PENDING_AUTHORIZATION" }, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita");
    lume.apeluri = [];
  });

  test("semnul „de intrebat” se sterge numai daca e cel vazut inainte de intrebare", async () => {
    const semn = peste(-5 * MIN);
    const p = await plataTrimisa({ de_intrebat_la: semn });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(proaspata(p).de_intrebat_la, null);

    const q = await plataTrimisa({ de_intrebat_la: semn });
    const nou = peste(-1 * MIN);
    /* O alta scriere (o rambursare noua din panou): muta si `updated_at`, ca in baza. */
    const baza = cuInainteDe(1, () => { lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ de_intrebat_la: nou }).eq("id", q.id)); });
    await aplicaCitireaGp(baza as never, q, { state: "1", status: "PENDING_AUTHORIZATION" }, "cron");
    assert.equal(proaspata(q).de_intrebat_la, nou);
  });

  test("o scriere care schimba doar istoricul (nu ce stim despre bani) nu opreste aplicarea", async () => {
    const p = await plataTrimisa();
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), { fel: "intoarcere" }] }).eq("id", p.id));
    });
    const r = await aplicaCitireaGp(baza as never, p, { state: "8", status: "CAPTURED" }, "cron");
    assert.equal(r.fel, "aplicata");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("„reusit” semnat fara bani la serviciul web", () => {
  test("NU se inchide cat tine; dupa un sfert de ora comerciantul afla o data, cu urma critica pentru noi", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-20 * MIN), created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"), stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "trimisa");
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine"]);
    assert.equal(urme("critical").length, 1);
  });

  test("mai devreme de un sfert de ora: nimic spus", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-2 * MIN) });
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.deepEqual(titluri(), []);
  });

  test("banii apar apoi: platita, comanda marcata, alarma scoasa de pe plata", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-20 * MIN), semnal: "succes_fara_bani" });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).semnal, null);
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ o plata vazuta incasata pe care banca n-o arata incasata (#PGP28)", () => {
  /** Plata marcata platita din raspunsul semnat (serviciul web cazut la intoarcere): comanda e platita prin ea. */
  async function platitaDinSemnat(deCand = 40 * MIN): Promise<RandPlata> {
    const p = await plataTrimisa({ succes_semnat_la: peste(-deCand), created_at: peste(-deCand - MIN), trimisa_la: peste(-deCand - MIN) });
    assert.equal((await aplicaRezultatSemnatGp(lume.baza as never, p, { fel: "platita" })).fel, "aplicata");
    assert.equal(comanda().payment_status, "paid");
    lume.apeluri = [];
    return proaspata(p);
  }
  const TITLU = "Comanda #0123 e marcată plătită, dar banca nu arată banii încasați";

  test("banca arata banii doar blocati (PENDING_CAPTURE): plata si comanda neatinse, comerciantul afla O DATA", async () => {
    const p = await platitaDinSemnat();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("4", "PENDING_CAPTURE"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    const x = proaspata(p);
    assert.equal(x.stare, "platita");
    assert.equal(x.semnal, "incasare_neconfirmata");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), [TITLU]);
    const m = String(notificari()[0].message);
    for (const bucata of [
      "a comenzii #0123 apare în Edinio încasată, dar banca arată acum banii doar blocați pe cardul clientului (pre-autorizare), nu încasați. ",
      "Înainte să trimiți comanda, încaseaz-o din portalul GP webpay (încasarea plății, „Deposit”), cât timp banca clientului mai ține banii blocați: "
        + "altfel banca eliberează banii, iar ei nu ajung la tine. În portalul GP webpay o găsești după numărul comenzii (Order number) ",
    ]) assert.ok(m.includes(bucata), m);
    assert.ok(m.endsWith(". După încasare nu mai ai nimic de făcut: Edinio vede singur banii încasați."), m);
    assert.equal(urme("critical").length, 1);
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), [TITLU], "se spune o singura data");
  });

  test("banca arata plata neincasata (UNPAID): comerciantul afla sa o verifice inainte sa trimita comanda", async () => {
    const p = await platitaDinSemnat();
    gpe(stareLaGpe("6", "UNPAID"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), [TITLU]);
    const m = String(notificari()[0].message);
    assert.ok(m.includes("apare în Edinio încasată, dar banca nu o arată acum încasată: neplătită (UNPAID). Verific-o înainte să trimiți comanda. "), m);
    assert.ok(m.endsWith(". Dacă nu e încasată, clientul nu a plătit: schimbă starea plății comenzii în „Neplătită” și lămurește cu clientul."), m);
  });

  test("mai devreme de un sfert de ora de la raspunsul semnat: nimic spus (banca poate inca sa arate banii)", async () => {
    const p = await platitaDinSemnat(5 * MIN);
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    await intreaba(p);
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(p).semnal, null);
  });

  test("o pereche state/status ciudata (PENDING_CAPTURE cu state 9): numai urma pentru noi, nimic spus", async () => {
    const p = await platitaDinSemnat();
    gpe(stareLaGpe("9", "PENDING_CAPTURE"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(p).semnal, null);
  });

  test("banca arata apoi banii incasati (CAPTURED): avertismentul scos de pe plata, nimic spus din nou", async () => {
    const p = await platitaDinSemnat();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    assert.equal(proaspata(p).semnal, "incasare_neconfirmata");
    assert.equal((await intreaba(proaspata(p))).fel, "aplicata");
    assert.equal(proaspata(p).semnal, null);
    assert.equal(proaspata(p).status_banca, "CAPTURED");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), [TITLU]);
  });

  test("blocarea eliberata apoi de banca (REVERSED): plata intoarsa toata, comanda rambursata, avertismentul scos", async () => {
    const p = await platitaDinSemnat();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), stareLaGpe("21", "REVERSED"));
    await intreaba(p);
    await intreaba(proaspata(p));
    const x = proaspata(p);
    assert.equal(x.semnal, null);
    assert.equal(Number(x.intors_bani), Number(x.suma_bani));
    assert.equal(comanda().payment_status, "refunded");
  });

  test("o plata incasata confirmata de banca, aratata apoi neplatita: comerciantul afla pe loc", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("20", "UNPAID"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.deepEqual(titluri(), [TITLU]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("istoricul platii", () => {
  /* Gasite la proba mutatiilor (08.12.2026): paza urmei rambursarilor nu era probata. */
  const idR = (n: number) => `ednR${n}x${"a".repeat(32)}`;
  const refuzata = (n: number) => [
    { la: peste(-ORA), fel: "rambursare_ceruta", id: idR(n), suma_bani: 2413 },
    { la: peste(-ORA), fel: "rambursare_refuzata", id: idR(n), cod: "GP_17_0" },
  ];

  test("tine cel mult 60 de intrari: cea mai veche cade, cea noua ramane ultima, iar urma rambursarilor NU cade", async () => {
    const p = await plataTrimisa();
    const alte = Array.from({ length: 58 }, (_, i) => ({ la: peste(-ORA), fel: "intoarcere", prin: "adresa", semnat: false, motiv: "fara raspunsul bancii", nr: i }));
    await schimbaPlata(p, { istoric: [...refuzata(1), ...alte] as never });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(proaspata(p));
    const dupa = istoric(p);
    assert.equal(dupa.length, 60);
    assert.deepEqual(dupa.slice(0, 2).map((x) => x.fel), ["rambursare_ceruta", "rambursare_refuzata"]);
    assert.equal(dupa[2].nr, 1, "nu a cazut cea mai veche intrare care nu e a unei rambursari");
    assert.equal(dupa.at(-1)!.fel, "cron");
    assert.equal(numarulRambursariiGp(proaspata(p).istoric), 2);
  });

  test("cand toate intrarile vechi sunt ale rambursarilor, cea noua tot ramane (istoricul trece de 60)", async () => {
    const p = await plataTrimisa();
    await schimbaPlata(p, { istoric: Array.from({ length: 30 }, (_, i) => refuzata(i + 1)).flat() as never });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(proaspata(p));
    const dupa = istoric(p);
    assert.equal(dupa.length, 61);
    assert.equal(dupa.at(-1)!.fel, "cron");
    assert.equal(numarulRambursariiGp(proaspata(p).istoric), 31);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("timpul platii", () => {
  test("viata paginii bancii se socoteste de la primirea formularului, nu de la pornire", () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    assert.equal(sesiuneaAMurit({ created_at: peste(-40 * MIN), trimisa_la: peste(-20 * MIN) }), false);
    assert.equal(sesiuneaAMurit({ created_at: peste(-40 * MIN), trimisa_la: peste(-31 * MIN) }), true);
    assert.equal(sesiuneaAMurit({ created_at: peste(-40 * MIN), trimisa_la: null }), true);
  });

  test("„reusit” semnat de GPE tine o zi", () => {
    /* Gasita la proba mutatiilor (08.12.2026): probele il atingeau numai sub o ora si peste o zi. */
    assert.equal(succesulSemnatTine({ succes_semnat_la: peste(-2 * ORA) }), true);
    assert.equal(succesulSemnatTine({ succes_semnat_la: peste(-23 * ORA) }), true);
    assert.equal(succesulSemnatTine({ succes_semnat_la: peste(-25 * ORA) }), false);
    assert.equal(succesulSemnatTine({ succes_semnat_la: null }), false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠ doi cititori deodata: ce a aflat randul intre timp", () => {
  /* Gasite la proba mutatiilor (08.12.2026): fiecare din cele patru semne ale „a aflat ceva” si fiecare raspuns cu bani. */
  /** Baza in care, chiar inaintea scrierii noastre, altcineva scrie `cu` pe plata (si muta `updated_at`, ca in baza). */
  const scrieIntreTimp = (p: RandPlata, cu: Record<string, unknown>, aCata = 1) => cuInainteDe(aCata, () => {
    lume.baza.executa(lume.baza.from("gpwebpay_plati").update(cu).eq("id", p.id));
  });

  for (const [ce, cu] of [
    ["starea (cronul a inchis-o)", { stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." }],
    ["status-ul bancii (alt cititor)", { status_banca: "PENDING_AUTHORIZATION" }],
    ["codul refuzului (raspunsul semnat al clientului)", { cod_refuz: "GP_50_0" }],
  ] as const) {
    test(`un raspuns fara bani nu se aplica peste un rand care a aflat intre timp ${ce}: se intreaba din nou`, async () => {
      const p = await plataTrimisa();
      const r = await aplicaCitireaGp(scrieIntreTimp(p, cu) as never, p, { state: "1", status: "PENDING_AUTHORIZATION" }, "cron");
      assert.equal(r.fel, "reincearca");
      const x = proaspata(p);
      for (const [k, v] of Object.entries(cu)) assert.equal(x[k as keyof RandPlata], v, k);
      assert.equal(x.interogata_la, null);
    });
  }

  test("un CAPTURED („nimic intors”) nu se aplica peste o plata care a aflat intre timp de bani intorsi", async () => {
    const p = await plataIncasata();
    const r = await aplicaCitireaGp(scrieIntreTimp(p, { intors_bani: 2413 }) as never, p, { state: "8", status: "CAPTURED" }, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(Number(proaspata(p).intors_bani), 2413);
  });

  test("o scriere care n-a aflat nimic despre bani (numai istoricul) nu opreste nici un raspuns fara bani", async () => {
    const p = await plataTrimisa();
    const baza = scrieIntreTimp(p, { istoric: [...(p.istoric as unknown[]), { fel: "intoarcere" }] });
    const r = await aplicaCitireaGp(baza as never, p, { state: "1", status: "PENDING_AUTHORIZATION" }, "cron");
    assert.equal(r.fel, "aplicata");
    assert.equal(proaspata(p).status_banca, "PENDING_AUTHORIZATION");
    assert.ok(proaspata(p).interogata_la);
  });

  test("REFUNDED se aplica si peste un rand care a aflat intre timp altceva (poarta bani: nu poate fi mai vechi)", async () => {
    const p = await plataIncasata();
    const baza = scrieIntreTimp(p, { status_banca: "PARTIAL_PAYMENT", intors_bani: null });
    const r = await aplicaCitireaGp(baza as never, p, { state: "11", status: "REFUNDED" }, "cron");
    assert.equal(r.fel === "aplicata" && r.intors, "tot");
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("PENDING_CAPTURE se aplica si peste un rand care a aflat intre timp un raspuns fara bani", async () => {
    const p = await plataTrimisa();
    const baza = scrieIntreTimp(p, { status_banca: "PENDING_AUTHORIZATION" });
    const r = await aplicaCitireaGp(baza as never, p, { state: "4", status: "PENDING_CAPTURE" }, "cron");
    assert.equal(r.fel === "aplicata" && r.stare, "preautorizata");
    assert.equal(proaspata(p).stare, "preautorizata");
  });

  test("⚠ un PENDING_CAPTURE (bani doar blocati) sosit dupa ce alt cititor a vazut-o incasata: se intreaba din nou, nimic spus", async () => {
    const p = await plataTrimisa();
    const baza = scrieIntreTimp(p, { stare: "platita", status_banca: "CAPTURED" });
    const r = await aplicaCitireaGp(baza as never, p, { state: "4", status: "PENDING_CAPTURE" }, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).semnal, null);
    assert.deepEqual(titluri(), []);
  });

  test("⚠ avertismentul „incasare neconfirmata” se scoate numai daca e tot el (alt semnal pus intre timp ramane)", async () => {
    const p = await schimbaPlata(await plataIncasata(), { semnal: "incasare_neconfirmata" });
    const r = await aplicaCitireaGp(scrieIntreTimp(p, { semnal: "plata_partiala" }, 2) as never, p, { state: "8", status: "CAPTURED" }, "cron");
    assert.equal(r.fel, "aplicata");
    assert.equal(proaspata(p).semnal, "plata_partiala");
  });

  test("⚠ „reusit” fara bani: doi cititori deodata il spun o singura data (revendicarea e conditionata)", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-20 * MIN) });
    const baza = scrieIntreTimp(p, { semnal: "succes_fara_bani" }, 2);
    await aplicaCitireaGp(baza as never, p, { state: "1", status: "PENDING_AUTHORIZATION" }, "cron");
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme("critical"), []);
  });

  test("⚠ „incasare neconfirmata”: doi cititori deodata o spun o singura data (revendicarea e conditionata)", async () => {
    const p = await plataIncasata();
    const baza = scrieIntreTimp(p, { semnal: "incasare_neconfirmata" });
    assert.equal((await aplicaCitireaGp(baza as never, p, { state: "20", status: "UNPAID" }, "cron")).fel, "nelamurita");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ un semnal al regulii despre bani: doi cititori deodata il spun o singura data (revendicarea e conditionata)", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { total: 30 });
    const p = await plataTrimisa();
    const baza = scrieIntreTimp(p, { semnal: "suma_diferita" }, 2);
    const r = await aplicaCitireaGp(baza as never, p, { state: "8", status: "CAPTURED" }, "cron");
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.deepEqual(titluri(), []);
  });

  test("revendicarea semnalului nu se poate scrie: se reia, nimic spus", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { total: 30 });
    const p = await plataTrimisa();
    const baza = cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut" } }));
    assert.equal((await aplicaCitireaGp(baza as never, p, { state: "8", status: "CAPTURED" }, "cron")).fel, "reincearca");
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(p).semnal, null);
  });

  test("⚠ GPE nu stie de plata, dar alt cititor a aflat intre timp ceva despre ea: nu se atinge, se intreaba din nou", async () => {
    const p = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    const baza = scrieIntreTimp(p, { stare: "in_curs", status_banca: "PENDING_AUTHORIZATION" });
    lume.peGpe = peRand(eroareLaGpe(15));
    const r = await intreabaSiAplicaGp(baza as never, CFG, p, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "in_curs");
    assert.deepEqual(urme(), []);
  });

  test("⚠ scrierea „GPE nu stie de plata” nu calca istoricul scris intre timp de altcineva", async () => {
    const p = await plataTrimisa({ created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    const strain = { la: peste(-MIN), fel: "intoarcere", prin: "adresa", semnat: false, motiv: "fara raspunsul bancii" };
    const baza = scrieIntreTimp(p, { istoric: [...(p.istoric as unknown[]), strain] });
    lume.peGpe = peRand(eroareLaGpe(15));
    const r = await intreabaSiAplicaGp(baza as never, CFG, p, "cron");
    assert.equal(r.fel === "aplicata" && r.stare, "expirata");
    const felurile = istoric(p).map((x) => x.fel);
    assert.ok(felurile.includes("intoarcere"), "intrarea scrisa intre timp s-a pierdut");
    assert.equal(felurile.at(-1), "cron");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("ce se scrie din citire: starea, status-ul, codul, istoricul, banii intorsi", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  test("in curs (2) sosit peste o plata respinsa: ramane respinsa, cu status-ul si codul ei, fara istoric nou", async () => {
    const p = await plataTrimisa({ stare: "respinsa", status_banca: "UNPAID", cod_refuz: "UNPAID_13" });
    const lung = istoric(p).length;
    gpe(stareLaGpe("2", "PENDING_AUTHORIZATION"), stareLaGpe("20", "UNPAID"));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.stare, "respinsa");
    let x = proaspata(p);
    assert.deepEqual([x.stare, x.status_banca, x.cod_refuz], ["respinsa", "UNPAID", "UNPAID_13"]);
    assert.equal(istoric(p).length, lung);
    /* Un refuz de alt fel (clientul a renuntat, 20) sosit peste respinsa: codul ei ramane. */
    await intreaba(x);
    x = proaspata(p);
    assert.deepEqual([x.stare, x.status_banca, x.cod_refuz], ["respinsa", "UNPAID", "UNPAID_13"]);
  });

  test("o plata respinsa, incasata apoi (clientul a reincercat pe pagina bancii): nu mai poarta codul refuzului", async () => {
    const p = await plataTrimisa({ stare: "respinsa", status_banca: "UNPAID", cod_refuz: "UNPAID_6" });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    const x = proaspata(p);
    assert.deepEqual([x.stare, x.status_banca, x.cod_refuz], ["platita", "CAPTURED", null]);
    assert.equal(comanda().payment_status, "paid");
  });

  test("un status nou al bancii, fara stare noua, intra in istoric (o singura data)", async () => {
    const p = await plataTrimisa();
    const lung = istoric(p).length;
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"), stareLaGpe("1", "PENDING_AUTHORIZATION"));
    await intreaba(p);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(istoric(p).length, lung + 1);
    assert.equal(istoric(p).at(-1)!.status, "PENDING_AUTHORIZATION");
    await intreaba(proaspata(p));
    assert.equal(istoric(p).length, lung + 1);
  });

  test("banii intorsi toti nu mai coboara: un CAPTURED ori un PARTIAL_PAYMENT de dupa o lasa intoarsa toata, fara vesti", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("11", "REFUNDED"), stareLaGpe("8", "CAPTURED"), stareLaGpe("8", "PARTIAL_PAYMENT"));
    await intreaba(p);
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    const spuse = titluri().length;
    await intreaba(proaspata(p));
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    await intreaba(proaspata(p));
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(titluri().length, spuse);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("GPE nu mai cunoaste o plata despre care ne-a spus ceva (PRCODE 15)", () => {
  /* Gasite la proba mutatiilor (08.12.2026): fiecare semn al „banca ne-a spus ceva”. */
  for (const [ce, cu] of [
    ["in curs", { stare: "in_curs" }],
    ["platita (din raspunsul semnat)", { stare: "platita" }],
    ["cu „reusit” semnat", { succes_semnat_la: peste(-2 * MIN) }],
    ["cu status de la banca", { status_banca: "PENDING_AUTHORIZATION" }],
    ["cu un cod GP din raspunsul semnat", { cod_refuz: "GP_50_0" }],
  ] as const) {
    test(`${ce}: nu se atinge, nelamurita, urma pentru noi`, async () => {
      const p = await plataTrimisa({ ...cu, created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
      gpe(eroareLaGpe(15));
      assert.equal((await intreaba(p)).fel, "nelamurita");
      const x = proaspata(p);
      assert.equal(x.stare, p.stare);
      assert.equal(x.updated_at, p.updated_at);
      assert.equal(urme().length, 1);
    });
  }

  test("cu „reusit” semnat de peste un sfert de ora: comerciantul afla o data, urma e critica", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-20 * MIN), created_at: peste(-2 * ORA), trimisa_la: peste(-2 * ORA) });
    gpe(eroareLaGpe(15), eroareLaGpe(15));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    await intreaba(proaspata(p));
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine"]);
    assert.equal(urme("critical").length, 2);
  });

  test("la intoarcerea clientului, pe o plata nestiuta de banca: expirata, „s-a intors fara sa plateasca”", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(15));
    await intreaba(p, "intoarcere");
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).motiv, "Clientul s-a întors în magazin fără să plătească.");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("formularul respins semnat (nepornita) si GPE nu stie de plata", () => {
  /* Gasite la proba mutatiilor (08.12.2026). PRCODE 3: un camp al formularului cu o valoare gresita. */
  const NEPORNITA = { prcode: 3, srcode: 0 };

  test("o plata trimisa se inchide `eroare`, cu codul; comerciantul afla ce are de verificat", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(15));
    const r = await intreabaSiAplicaGp(lume.baza as never, CFG, p, "intoarcere", NEPORNITA);
    assert.equal(r.fel === "aplicata" && r.stare, "eroare");
    assert.equal(proaspata(p).cod_refuz, "GP_3_0");
    assert.deepEqual(titluri(), ["BCR GP webpay a respins pornirea unei plăți"]);
  });

  test("o plata inchisa intre timp (expirata) nu se mai atinge si nu se spune nimic", async () => {
    const p = await plataTrimisa({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." });
    gpe(eroareLaGpe(15));
    const r = await intreabaSiAplicaGp(lume.baza as never, CFG, p, "intoarcere", NEPORNITA);
    assert.equal(r.fel === "aplicata" && r.stare, "expirata");
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.deepEqual(titluri(), []);
  });

  test("scrierea nu se poate face (baza a cazut): se reia, nimic spus", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }));
    lume.peGpe = peRand(eroareLaGpe(15));
    const r = await intreabaSiAplicaGp(baza as never, CFG, p, "intoarcere", NEPORNITA);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ randul a aflat altceva de la banca intre citire si scriere: raspunsul (poate mai vechi) nu se aplica", async () => {
    /* Gasita la proba mutatiilor (08.12.2026), runda 3: o proba o prindea numai la intamplare. */
    for (const intreTimp of [
      { stare: "in_curs", status_banca: "PENDING_AUTHORIZATION" },
      { stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." },
    ]) {
      const p = await plataTrimisa();
      const baza = cuInainteDe(1, () => {
        lume.baza.executa(lume.baza.from("gpwebpay_plati").update(intreTimp).eq("id", p.id));
      });
      lume.peGpe = peRand(eroareLaGpe(15));
      const r = await intreabaSiAplicaGp(baza as never, CFG, p, "intoarcere", NEPORNITA);
      assert.deepEqual(r, {
        fel: "reincearca",
        mesaj: "plata a aflat altceva de la banca in timpul intrebarii; raspunsul acesta poate fi mai vechi, deci nu se aplica",
      }, intreTimp.stare);
      assert.deepEqual([proaspata(p).stare, proaspata(p).cod_refuz], [intreTimp.stare, null], intreTimp.stare);
      assert.deepEqual(titluri(), [], intreTimp.stare);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("vestile catre comerciant: ce spun si cand", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  test("plata dubla doar blocata (pre-autorizare): „a blocat pe card”, iar banii se elibereaza, nu se intorc", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", gpwebpay_order_id: "00000000-0000-4000-8000-00000000aaaa" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    await intreaba(p);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin BCR GP webpay"]);
    const m = String(notificari()[0].message);
    assert.ok(m.startsWith("BCR GP webpay a blocat pe card (pre-autorizare, fără să încaseze încă) 24,13 lei pentru comanda #0123, care era deja plătită. "), m);
    assert.ok(m.includes("Clientul a plătit de două ori. Eliberează banii din portalul GP webpay (anularea autorizării) ("), m);
    assert.ok(!m.includes("Întoarce plata"), m);
  });

  test("plata dubla incasata: spune cum se intorc banii", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", gpwebpay_order_id: "00000000-0000-4000-8000-00000000aaaa" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    const m = String(notificari()[0].message);
    assert.ok(m.startsWith("BCR GP webpay a încasat 24,13 lei pentru comanda #0123, care era deja plătită. "), m);
    assert.ok(m.includes("Clientul a plătit de două ori. Întoarce plata din pagina comenzii, cu butonul de rambursare al plății, ori din portalul GP webpay ("), m);
  });

  test("blocata pentru o comanda stearsa: banii se elibereaza", async () => {
    lume.baza.sterge("orders", () => true);
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    await intreaba(p);
    assert.deepEqual(titluri(), ["Plată BCR GP webpay primită pentru o comandă ștearsă (#0123)"]);
    const m = String(notificari()[0].message);
    assert.ok(m.includes("care a fost ștearsă din Edinio. Eliberează banii din portalul GP webpay (anularea autorizării) ("), m);
  });

  test("blocata pentru o comanda marcata platita de mana: daca e plata comenzii, se incaseaza", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid" });
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    await intreaba(p);
    assert.deepEqual(titluri(), ["Plată BCR GP webpay primită pentru comanda #0123, deja marcată plătită"]);
    const m = String(notificari()[0].message);
    assert.ok(m.includes("Dacă e plata comenzii, încaseaz-o din portalul GP webpay (încasarea plății, „Deposit”)"), m);
  });

  test("pre-autorizata: se incaseaza ori se anuleaza autorizarea", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"));
    await intreaba(p);
    const m = String(notificari()[0].message);
    assert.ok(m.includes(", ori anulează autorizarea din portalul GP webpay (anularea autorizării) ("), m);
  });

  test("numarul contestat: spune unde se verifica plata si ce face omul daca e a comenzii", async () => {
    const p = await plataTrimisa({ numar_contestat: true });
    gpe(stareLaGpe("8", "CAPTURED"));
    await intreaba(p);
    const m = String(notificari()[0].message);
    assert.ok(m.includes("Comanda nu a fost marcată plătită. Verifică plata (în portalul GP webpay o găsești după numărul comenzii (Order number) "), m);
    assert.ok(m.endsWith("; dacă e a comenzii, marchează comanda plătită din pagina ei."), m);
  });

  test("„incasare neconfirmata” poarta in jurnal motivul ei, status-ul bancii si plata", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("20", "UNPAID"));
    await intreaba(p);
    const m = String(notificari()[0].message);
    const urma = lume.jurnal.find((j) => j.severity === "warning" && j.message === m);
    assert.equal(urma?.details.motiv, "incasare_neconfirmata");
    assert.equal(urma?.details.status, "UNPAID");
    assert.equal(urma?.details.plata, p.id);
  });

  test("o plata intoarsa toata, aratata apoi neplatita: nimic spus (banii s-au intors, comanda e rambursata)", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("11", "REFUNDED"), stareLaGpe("6", "UNPAID"));
    await intreaba(p);
    const spuse = titluri().length;
    assert.equal((await intreaba(proaspata(p))).fel, "nelamurita");
    assert.equal(titluri().length, spuse);
    assert.notEqual(proaspata(p).semnal, "incasare_neconfirmata");
  });

  test("un raspuns neinteles pe o plata cu „reusit” semnat de peste un sfert de ora: comerciantul afla", async () => {
    const p = await plataTrimisa({ succes_semnat_la: peste(-20 * MIN) });
    gpe(stareLaGpe("9", "CAPTURED"));
    assert.equal((await intreaba(p)).fel, "nelamurita");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("banii intorsi: comanda, vestea si caderile", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  test("⚠ comanda nu se poate marca rambursata: banii intorsi se dau inapoi pe plata, se reia; intrebarea urmatoare reuseste", async () => {
    const p = await plataIncasata();
    lume.baza.cadeFunctia("aplica_tranzitia_comenzii");
    gpe(stareLaGpe("11", "REFUNDED"), stareLaGpe("11", "REFUNDED"));
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal(Number(proaspata(p).intors_bani), 0);
    assert.equal(comanda().payment_status, "paid");
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.intorsSchimbat, true);
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comanda().payment_status, "refunded");
    /* Referinta intoarcerii (pentru registru si jurnal) e plata noastra. */
    const urma = lume.jurnal.find((j) => j.severity === "warning" && j.message.includes("Am marcat-o rambursata"));
    assert.equal(urma?.details.referinta, p.id);
  });

  /* Gasita la proba mutatiilor (08.12.2026, V228 si V259). */
  test("⚠ comanda marcata rambursata nu se poate reciti: se reia, fara hotarare pe comanda de dinainte; banii raman scrisi", async () => {
    const p = await plataIncasata();
    gpe(stareLaGpe("11", "REFUNDED"));
    /* A doua citire a comenzii e recitirea de dupa marcarea „rambursata” (prima e cea dinaintea vestii). */
    const baza = cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut", code: "XX000" } }), "orders");
    const r = await intreabaSiAplicaGp(baza as never, CFG, p, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comanda().payment_status, "refunded");
    /* Intrebarea urmatoare nu mai are nimic nou de scris: comanda e rambursata chiar prin plata asta. */
    gpe(stareLaGpe("11", "REFUNDED"));
    const r2 = await intreaba(proaspata(p));
    assert.equal(r2.fel === "aplicata" && r2.intorsSchimbat, false);
    assert.equal(r2.fel === "aplicata" && r2.decizie, "deja_platita");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ banii intorsi se dau inapoi numai daca pe plata e tot ce am scris noi (alta scriere intre timp ramane)", async () => {
    const p = await plataIncasata();
    lume.baza.cadeFunctia("aplica_tranzitia_comenzii");
    const baza = cuInainteDe(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ intors_bani: null, status_banca: "PARTIAL_PAYMENT" }).eq("id", p.id));
    });
    assert.equal((await aplicaCitireaGp(baza as never, p, { state: "11", status: "REFUNDED" }, "cron")).fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, null);
  });

  test("⚠ comanda nu se poate citi dupa scrierea banilor intorsi: se dau inapoi, se reia, nimic spus", async () => {
    const p = await plataIncasata();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "orders");
    assert.equal((await aplicaCitireaGp(baza as never, p, { state: "11", status: "REFUNDED" }, "cron")).fel, "reincearca");
    assert.equal(Number(proaspata(p).intors_bani), 0);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);
  });

  test("banii intorsi ai unei plati ramase fara comanda (stearsa): intoarsa toata, nimic altceva", async () => {
    const p = await plataTrimisa({ stare: "platita", status_banca: "CAPTURED" });
    lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { order_id: null });
    gpe(stareLaGpe("11", "REFUNDED"));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.deepEqual(titluri(), []);
  });

  test("plata in plus intoarsa, pe o comanda deja rambursata prin plata ei: tot „plata in plus”", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "refunded", status: "confirmed", gpwebpay_order_id: "00000000-0000-4000-8000-00000000aaaa" });
    const p = await plataTrimisa({ stare: "platita" });
    gpe(stareLaGpe("11", "REFUNDED"));
    await intreaba(p);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Plata în plus a comenzii #0123 a fost întoarsă"]);
  });

  test("plata intoarsa a unei comenzi marcate platita de mana: „plata nelegata”, cu ce are omul de facut", async () => {
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "paid", status: "confirmed" });
    const p = await plataTrimisa({ stare: "platita" });
    gpe(stareLaGpe("11", "REFUNDED"));
    await intreaba(p);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Plata nelegată de comanda #0123 a fost întoarsă"]);
    assert.match(String(notificari()[0].message), /Comanda e marcată plătită fără legătură cu plata aceasta, deci starea ei nu s-a schimbat/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("raspunsul semnat adus de client, aplicat (`aplicaRezultatSemnatGp`)", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  const semnat = (p: RandPlata, r: Parameters<typeof aplicaRezultatSemnatGp>[2], sursa: "intoarcere" | "cron" = "intoarcere", baza: unknown = lume.baza) =>
    aplicaRezultatSemnatGp(baza as never, p, r, sursa);

  test("un raspuns semnat pentru o plata al carei formular nu l-am dat: nu se aplica, urma e critica", async () => {
    const p = await plataTrimisa({ stare: "creata", trimisa_la: null });
    assert.equal((await semnat(p, { fel: "platita" })).fel, "nelamurita");
    assert.equal(proaspata(p).stare, "creata");
    assert.equal(urme("critical").length, 1);
    assert.deepEqual(urme("error"), []);
  });

  test("⚠⚠ „reusit” semnat peste o plata pe care banca a aratat-o expirata: nimic marcat; comerciantul afla dupa un sfert de ora", async () => {
    const p = await plataTrimisa({
      stare: "expirata", status_banca: "PENDING_AUTHORIZATION", motiv: "Pagina de plată a expirat fără ca plata să fie făcută.",
      succes_semnat_la: peste(-20 * MIN),
    });
    assert.equal((await semnat(p, { fel: "platita" }, "cron")).fel, "nelamurita");
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine"]);
  });

  test("⚠⚠ „reusit” semnat peste un formular respins semnat de GPE (eroare cu cod GP): nimic marcat", async () => {
    const p = await plataTrimisa({ stare: "eroare", cod_refuz: "GP_31_0", motiv: "GP webpay a respins formularul plății." });
    assert.equal((await semnat(p, { fel: "platita" })).fel, "nelamurita");
    assert.equal(proaspata(p).stare, "eroare");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("„reusit” semnat peste o eroare a noastra (fara cod GP): platita, fara motivul vechi, comanda marcata", async () => {
    const p = await plataTrimisa({ stare: "eroare", cod_refuz: null, motiv: "Plata nu a putut porni." });
    const r = await semnat(p, { fel: "platita" });
    assert.equal(r.fel === "aplicata" && r.stare, "platita");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(comanda().payment_status, "paid");
  });

  test("„reusit” semnat peste o plata expirata de noi (fara stire de la banca): platita, fara motivul expirarii", async () => {
    const p = await plataTrimisa({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." });
    await semnat(p, { fel: "platita" });
    assert.deepEqual([proaspata(p).stare, proaspata(p).motiv], ["platita", null]);
    assert.equal(comanda().payment_status, "paid");
  });

  test("„reusit” semnat dupa un refuz semnat (clientul a incercat din nou pe aceeasi pagina): platita, fara codul refuzului", async () => {
    const p = await plataTrimisa({ stare: "respinsa", cod_refuz: "GP_28_3000" });
    await semnat(p, { fel: "platita" });
    assert.deepEqual([proaspata(p).stare, proaspata(p).cod_refuz], ["platita", null]);
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ un refuz semnat peste o plata incasata: nimic scris, regula despre bani nu se reia", async () => {
    const p = await plataIncasata();
    const r = await semnat(p, { fel: "respinsa", motiv: "GP_28_0" });
    assert.equal(r.fel === "aplicata" && r.decizie, "nimic");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(comanda().payment_status, "paid");
  });

  test("o scriere intre timp (istoricul altuia): aplicarea se reia si reuseste, fara sa-l calce", async () => {
    const p = await plataTrimisa();
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), { la: peste(-MIN), fel: "intoarcere" }] }).eq("id", p.id));
    });
    const r = await semnat(p, { fel: "platita" }, "intoarcere", baza);
    assert.equal(r.fel === "aplicata" && r.stare, "platita");
    assert.ok(istoric(p).some((x) => x.fel === "intoarcere"));
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("formularul respins semnat, inchis fara serviciul web (`inchideNepornitaGp`)", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  const nepornita = (prcode: number, srcode = 0, cheile: "refuzate" | "nestiute" = "nestiute") => ({ prcode, srcode, cheile });
  const VESTE = "BCR GP webpay a respins pornirea unei plăți";

  test("plata trimisa se inchide `eroare`, cu codul si cu motivul in cuvinte; comerciantul afla, urma e critica", async () => {
    const p = await plataTrimisa();
    assert.equal((await inchideNepornitaGp(lume.baza as never, p, nepornita(5, 7))).stare, "eroare");
    assert.deepEqual([proaspata(p).stare, proaspata(p).cod_refuz], ["eroare", "GP_5_7"]);
    assert.match(String(proaspata(p).motiv), /^GP webpay a respins formularul plății: .+ \(PRCODE 5, SRCODE 7\)\.$/);
    assert.deepEqual(titluri(), [VESTE]);
    const m = String(notificari()[0].message);
    assert.ok(m.startsWith("Un client a vrut să plătească comanda #0123 prin BCR GP webpay, dar GP webpay a respins formularul plății: "), m);
    assert.ok(m.endsWith("Dacă se întâmplă și la alte comenzi, clienții nu pot plăti prin BCR GP webpay până se lămurește: scrie-ne."), m);
    assert.equal(urme("critical").filter((j) => j.message === "GP webpay a respins formularul platii: GP_5_7").length, 1);
    assert.equal(lume.ferestre.get(`gpwebpay-configurare:${MAGAZIN}:5`), 6 * 3600);
  });

  test("31 cu cheile nestiute: sfatul despre perechea de chei", async () => {
    await inchideNepornitaGp(lume.baza as never, await plataTrimisa(), nepornita(31));
    const m = String(notificari()[0].message);
    assert.ok(m.includes("De obicei înseamnă că cheia privată din Integrări > BCR GP webpay nu mai e pereche cu cheia publică din portalul GP webpay"), m);
  });

  test("11: numarul de comerciant si mediul", async () => {
    await inchideNepornitaGp(lume.baza as never, await plataTrimisa(), nepornita(11));
    const m = String(notificari()[0].message);
    assert.ok(m.includes("Verifică numărul de comerciant și mediul (test ori real) în Integrări > BCR GP webpay: poarta de plată nu recunoaște numărul acesta."), m);
  });

  test("82: contul de la banca, si cheia publica a magazinului", async () => {
    await inchideNepornitaGp(lume.baza as never, await plataTrimisa(), nepornita(82));
    const m = String(notificari()[0].message);
    assert.ok(m.includes("Ține de contul tău de la bancă: cere băncii (ori Global Payments) să verifice ce îngăduie contul pentru plățile cu cardul pe internet și dacă au cheia publică a magazinului. "), m);
  });

  test("31 cu cheile refuzate: inchisa, dar nimic spus (comerciantul a aflat cand s-a pus intrerupatorul)", async () => {
    const p = await plataTrimisa();
    await inchideNepornitaGp(lume.baza as never, p, nepornita(31, 0, "refuzate"));
    assert.equal(proaspata(p).stare, "eroare");
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme(), []);
  });

  test("doua coduri diferite se spun fiecare; acelasi cod, o data la sase ore", async () => {
    for (const cod of [11, 5, 5]) await inchideNepornitaGp(lume.baza as never, await plataTrimisa(), nepornita(cod));
    assert.deepEqual(titluri(), [VESTE, VESTE]);
  });

  test("⚠ nu se inchide o plata despre care banca ne-a spus ceva, nici una care nu mai e trimisa", async () => {
    const stiuta = await plataTrimisa({ status_banca: "PENDING_AUTHORIZATION" });
    assert.equal((await inchideNepornitaGp(lume.baza as never, stiuta, nepornita(5))).stare, "trimisa");
    assert.equal(proaspata(stiuta).stare, "trimisa");
    const inchisa = await plataTrimisa({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." });
    assert.equal((await inchideNepornitaGp(lume.baza as never, inchisa, nepornita(5))).stare, "expirata");
    assert.equal(proaspata(inchisa).stare, "expirata");
  });

  test("⚠ o scriere intre timp care a aflat ceva despre plata opreste inchiderea", async () => {
    const p = await plataTrimisa();
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ cod_refuz: "UNPAID_6" }).eq("id", p.id));
    });
    assert.equal((await inchideNepornitaGp(baza as never, p, nepornita(5))).stare, "trimisa");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("o scriere intre timp care n-a aflat nimic (istoricul altuia): inchiderea se reia si il pastreaza", async () => {
    const p = await plataTrimisa();
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), { la: peste(-MIN), fel: "intoarcere" }] }).eq("id", p.id));
    });
    assert.equal((await inchideNepornitaGp(baza as never, p, nepornita(5))).stare, "eroare");
    assert.ok(istoric(p).some((x) => x.fel === "intoarcere"));
    assert.equal(istoric(p).at(-1)!.fel, "inchisa");
  });

  test("baza cade la scriere: plata ramane trimisa (fara alta incercare in aceeasi chemare)", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }));
    assert.equal((await inchideNepornitaGp(baza as never, p, nepornita(5))).stare, "trimisa");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("31 cu cheile primite de serviciul web (GPE nu stie de plata): numai urma pentru noi, o data la sase ore", async () => {
    const a = await plataTrimisa();
    const b = await plataTrimisa();
    gpe(eroareLaGpe(15), eroareLaGpe(15));
    await intreabaSiAplicaGp(lume.baza as never, CFG, a, "intoarcere", { prcode: 31, srcode: 0 });
    await intreabaSiAplicaGp(lume.baza as never, CFG, b, "intoarcere", { prcode: 31, srcode: 0 });
    assert.deepEqual([proaspata(a).stare, proaspata(b).stare], ["eroare", "eroare"]);
    assert.deepEqual(titluri(), []);
    assert.equal(urme("error").filter((j) => j.message.includes("formularul a fost probabil modificat in browser")).length, 1);
    assert.deepEqual(urme("critical"), []);
  });
});
