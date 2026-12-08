import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  COMANDA, CONFIRMARE, MAGAZIN, MID, MIN, ORA, SECRET_NOTIFICARI,
  autorizareaAsteptata, cfgInBaza, comanda, comandaLaBanca, cuInterogarea, eroareBanca, inCursLaBanca, inchideLumea, indicator, json, lume,
  lumeNoua, neasteptat, necunoscutaLaBanca, notificari, peste, plataPornita, plati, platitaLaBanca, preautorizataLaBanca, proaspata, punte,
  refuzDeAcces, respinsaLaBanca, seminte, sesiune, sesiuneNoua, taceBanca, titluri, urme,
  type ApelBanca,
} from "./lumea-de-proba";
import { MOTIV_PORNIRE_NEINCHEIATA, pornestePlataEgenius, type RandPlata } from "./server";

/*
 * ═══ PORNIREA PLATII UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * `pornestePlataEgenius` cea ADEVARATA, pe baza de proba a proiectului (scrierile chiar se intampla, indexul unic chiar
 * refuza a doua plata in pregatire) si cu banca inlocuita la nivel de `fetch` (`lumea-de-proba.ts`). Se masoara ce
 * ramane dupa: raspunsul catre vitrina, randul platii, comanda, vestile catre comerciant, jurnalul, plafoanele si
 * cererile plecate la banca.
 *
 * ⚠ Raspunsurile bancii au forma din referinta ei (versiunea 100); nimic de aici nu a fost masurat pe un cont al
 * bancii. Datele de acces sunt nascocite.
 */

const porneste = () => pornestePlataEgenius(lume.baza as never, { orderId: COMANDA, businessId: MAGAZIN });
const porniri = () => lume.apeluri.filter((a) => a.fel === "pornire");
const intrebari = () => lume.apeluri.filter((a) => a.fel === "intrebare");
/** Banca primeste pornirea si da o sesiune; la intrebari raspunde ca nu cunoaste comanda (nimic incercat). */
const bancaPorneste = (n = 900) => (a: ApelBanca): Response =>
  a.fel === "pornire" ? sesiuneNoua(sesiune(n), indicator(n)) : a.fel === "intrebare" ? necunoscutaLaBanca() : neasteptat(a);
const NEPORNITA = "Plata online nu poate fi pornita acum. Incearca din nou peste cateva momente sau alege alta metoda de plata.";
const NEPREGATITA = "Nu am putut pregati plata. Reincearca peste cateva momente.";
const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
const NEVERIFICATA = "Nu am putut verifica o plata inceputa mai devreme pentru aceasta comanda. Reincearca peste cateva minute.";
const IN_VERIFICARE = "O plata pentru aceasta comanda este in curs de verificare la banca. Finalizeaz-o in fereastra bancii sau reincearca peste cateva minute.";
const REUSITA_IN_VERIFICARE = "Banca a anuntat ca plata acestei comenzi a reusit si o verificam acum. Nu plati din nou: daca in cateva minute comanda nu apare platita, scrie magazinului.";
const NEDISPONIBILA = "Plata prin UniCredit eGenius nu este disponibila la acest magazin.";
const TITLU_OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";
const mediu = process.env as Record<string, string | undefined>;

beforeEach(() => { lumeNoua(); });
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: calea buna", () => {
  test("✅ scrie plata INAINTE de apel, trimite suma, id-ul platii si adresa de intoarcere, tine minte sesiunea si intoarce pagina-punte", async () => {
    seminte();
    lume.peBanca = (a) => {
      /* In clipa apelului plata exista deja („creata”): un raspuns pierdut o lasa de gasit. */
      assert.equal(plati().length, 1);
      assert.equal(plati()[0].stare, "creata");
      assert.equal(plati()[0].sesiune_id, null);
      return bancaPorneste()(a);
    };
    const inainte = Date.now();
    const r = await porneste();
    const p = plati()[0];
    assert.deepEqual(r, { ok: true, adresa: punte(p.id) });
    assert.match(p.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(p.stare, "trimisa");
    assert.equal(p.sesiune_id, sesiune(900));
    assert.equal(p.indicator_succes, indicator(900));
    assert.equal(p.suma_bani, 2413);
    assert.equal(p.moneda, "RON");
    assert.equal(p.mediu, "test");
    assert.equal(p.merchant_id, MID);
    assert.equal(p.operatie, "PURCHASE");
    assert.equal(p.business_id, MAGAZIN);
    assert.equal(p.order_id, COMANDA);
    assert.equal(p.order_number, "#0123");
    assert.equal(p.intors_bani, 0);
    assert.equal(p.incasat_bani, null);
    assert.equal(p.succes_pagina_la, null);
    /* Pagina bancii se mai deschide 30 de minute de acum. */
    const pana = Date.parse(p.valabila_pana!);
    assert.ok(pana >= inainte + 30 * MIN && pana <= Date.now() + 30 * MIN, `valabila_pana = ${p.valabila_pana}`);
    const ist = p.istoric as unknown as Array<Record<string, unknown>>;
    assert.equal(ist.length, 1);
    assert.equal(ist[0].fel, "inregistrata");
    assert.equal(ist[0].stare, "trimisa");

    /* O singura cerere, cea de pornire, cu datele comerciantului in antet si nimic personal in corp. */
    assert.equal(lume.apeluri.length, 1);
    const a = lume.apeluri[0];
    assert.equal(a.adresa, `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}/session`);
    assert.equal(a.metoda, "POST");
    assert.equal(a.autorizare, autorizareaAsteptata());
    const intoarcere = `https://www.edinio.com/api/egenius/intoarcere/${p.id}`;
    assert.deepEqual(a.corp, {
      apiOperation: "INITIATE_CHECKOUT",
      interaction: {
        operation: "PURCHASE",
        merchant: { name: "Casa Lumen" },
        returnUrl: intoarcere,
        cancelUrl: intoarcere,
        timeoutUrl: intoarcere,
        timeout: 1800,
        displayControl: { billingAddress: "HIDE", customerEmail: "HIDE" },
      },
      order: { id: p.id, amount: "24.13", currency: "RON", description: "Comanda 0123 - Casa Lumen", reference: "0123" },
    });

    /* Comanda nu s-a atins; comerciantul n-are ce afla; jurnalul e curat; plafonul comenzii a numarat o incercare. */
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(comanda().egenius_order_id, null);
    assert.deepEqual(titluri(), []);
    assert.deepEqual(lume.jurnal, []);
    assert.deepEqual([...lume.limite], [[`pay-start:${COMANDA}`, 1]]);
  });

  test("pre-autorizarea aleasa in configurare pleaca la banca drept AUTHORIZE si se tine minte pe plata", async () => {
    seminte({}, { operatie: "AUTHORIZE" });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal((porniri()[0].corp!.interaction as Record<string, unknown>).operation, "AUTHORIZE");
    assert.equal(plati()[0].operatie, "AUTHORIZE");
  });

  test("cu notificarile pornite, adresa de notificare a platii pleaca la banca; secretul lor nu pleaca niciodata", async () => {
    seminte({}, { notificari: true, secret_notificari: SECRET_NOTIFICARI });
    lume.peBanca = bancaPorneste();
    assert.equal((await porneste()).ok, true);
    const p = plati()[0];
    assert.equal((porniri()[0].corp!.order as Record<string, unknown>).notificationUrl, `https://www.edinio.com/api/egenius/notificare/${p.id}`);
    assert.ok(!JSON.stringify(porniri()[0]).includes(SECRET_NOTIFICARI));
  });

  test("notificarile bifate, dar cu secretul lipsa ori ramas cifrat: plata porneste FARA adresa de notificare", async () => {
    for (const secret of ["", "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
      lumeNoua();
      seminte({}, { notificari: true, secret_notificari: secret });
      lume.peBanca = bancaPorneste();
      assert.equal((await porneste()).ok, true, secret);
      assert.equal("notificationUrl" in (porniri()[0].corp!.order as Record<string, unknown>), false, secret);
    }
  });

  test("banca nu da `successIndicator` (ori unul fara forma asteptata): plata porneste, fara semnul de comparat la intoarcere", async () => {
    for (const ind of [null, "scurt", "cu spatiu inauntru si diacritice ăî"]) {
      lumeNoua();
      seminte();
      lume.peBanca = (a) => (a.fel === "pornire" ? sesiuneNoua(sesiune(7), ind) : neasteptat(a));
      const r = await porneste();
      assert.deepEqual(r, { ok: true, adresa: punte(plati()[0].id) }, String(ind));
      assert.equal(plati()[0].indicator_succes, null, String(ind));
      assert.equal(plati()[0].sesiune_id, sesiune(7));
    }
  });

  test("numele magazinului lipseste: banca primeste numele firmei; fara niciunul, „Magazin”", async () => {
    seminte();
    lume.baza.schimba("businesses", () => true, { store_name: null });
    lume.peBanca = bancaPorneste();
    await porneste();
    assert.deepEqual((porniri()[0].corp!.interaction as Record<string, unknown>).merchant, { name: "Casa Lumen SRL" });

    lumeNoua();
    seminte();
    lume.baza.schimba("businesses", () => true, { store_name: "", business_name: null });
    lume.peBanca = bancaPorneste();
    await porneste();
    assert.deepEqual((porniri()[0].corp!.interaction as Record<string, unknown>).merchant, { name: "Magazin" });
    assert.equal((porniri()[0].corp!.order as Record<string, unknown>).description, "Comanda 0123");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: ce o opreste inainte de banca", () => {
  test("comanda altui magazin (ori inexistenta): 404, fara nicio urma si fara sa consume plafonul", async () => {
    seminte();
    const r = await pornestePlataEgenius(lume.baza as never, { orderId: COMANDA, businessId: "00000000-0000-4000-8000-0000000000b2" });
    assert.deepEqual(r, { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." });
    const r2 = await pornestePlataEgenius(lume.baza as never, { orderId: "00000000-0000-4000-8000-0000000000c9", businessId: MAGAZIN });
    assert.deepEqual(r2, { ok: false, status: 404, mesaj: "Comanda nu a fost gasita." });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    assert.equal(lume.limite.size, 0);
  });

  test("comanda cu alta metoda, deja platita, rambursata ori anulata: 400, nimic scris, nimic la banca", async () => {
    const cazuri: Array<[Record<string, unknown>, string]> = [
      [{ payment_method: "ramburs" }, "Comanda nu are aleasa plata prin UniCredit eGenius."],
      [{ payment_method: "ingwebpay" }, "Comanda nu are aleasa plata prin UniCredit eGenius."],
      [{ payment_status: "paid" }, "Comanda a fost deja platita."],
      [{ payment_status: "refunded" }, "Comanda a fost deja platita."],
      [{ status: "cancelled" }, "Comanda a fost anulata."],
      [{ status: "refunded" }, "Comanda a fost anulata."],
    ];
    for (const [schimbare, mesaj] of cazuri) {
      lumeNoua();
      seminte(schimbare);
      assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj }, JSON.stringify(schimbare));
      assert.equal(lume.apeluri.length, 0);
      assert.equal(plati().length, 0);
    }
  });

  test("magazin fara UniCredit eGenius, cu el oprit, cu ID stricat ori cu datele de acces refuzate: 400, nimic la banca", async () => {
    const cazuri: Array<Record<string, unknown>> = [
      { enabled: false },
      { merchant_id: "" },
      { merchant_id: "cu spatiu" },
      { api_password: "" },
      { api_password: "scurta" },
      { acces_refuzat_la: "2026-12-07T10:00:00.000Z" },
    ];
    for (const cfg of cazuri) {
      lumeNoua();
      seminte({}, cfg);
      assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj: NEDISPONIBILA }, JSON.stringify(cfg));
      assert.equal(lume.apeluri.length, 0);
      assert.equal(plati().length, 0);
    }
    /* Si fara nicio configurare. */
    lumeNoua();
    seminte();
    lume.baza.schimba("store_settings", () => true, { egenius_config: null });
    assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj: NEDISPONIBILA });
    lumeNoua();
    seminte();
    lume.baza.sterge("store_settings", () => true);
    assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj: NEDISPONIBILA });
  });

  test("⚠ parola ajunsa NEDECRIPTATA la server nu pleaca la banca: 503 si o urma critica", async () => {
    seminte({}, { api_password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPORNITA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    const u = urme("critical");
    assert.equal(u.length, 1);
    assert.equal(u[0].action, "egenius/start");
    assert.match(u[0].message, /parola API UniCredit eGenius a ajuns nedecriptata/);
    assert.equal(u[0].business_id, MAGAZIN);
  });

  test("total zero, negativ ori necitibil: 400, nimic la banca", async () => {
    for (const total of [0, -5, "abc", null]) {
      lumeNoua();
      seminte({ total });
      assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj: "Totalul comenzii nu poate fi platit online." }, String(total));
      assert.equal(lume.apeluri.length, 0);
      assert.equal(plati().length, 0);
      /* E o comanda care nu se plateste online, nu o greseala a platformei: se opreste inainte de orice, fara urma in jurnal. */
      assert.deepEqual(urme(), [], String(total));
    }
  });

  test("baza nu raspunde la citirile de inceput (comanda, setari, magazin, platile comenzii): 503 si o urma, nimic la banca", async () => {
    for (const tabel of ["orders", "store_settings", "businesses", "egenius_plati"]) {
      lumeNoua();
      seminte();
      lume.baza.cade(tabel, "select");
      assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPREGATITA }, tabel);
      assert.equal(lume.apeluri.length, 0, tabel);
      assert.equal(plati().length, 0, tabel);
      assert.equal(urme("error").length, 1, tabel);
      assert.equal(urme("error")[0].action, "egenius/start");
    }
  });

  test("⚠ plafonul pe COMANDA: a noua pornire intr-o ora e refuzata (429), iar alta comanda nu e atinsa", async () => {
    seminte();
    lume.baza.from("orders").insert({
      id: "00000000-0000-4000-8000-0000000000c2", business_id: MAGAZIN, order_number: "#0124", total: 10, status: "pending",
      payment_status: "unpaid", payment_method: "egenius", egenius_order_id: null,
    }).then(() => undefined);
    lume.limite.set(`pay-start:${COMANDA}`, 8);
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 429, mesaj: "Ai incercat de prea multe ori sa platesti aceasta comanda. Incearca din nou peste o ora sau scrie magazinului." });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    /* Cealalta comanda a aceluiasi magazin porneste: plafonul nu e pe magazin. */
    lume.peBanca = bancaPorneste();
    const r2 = await pornestePlataEgenius(lume.baza as never, { orderId: "00000000-0000-4000-8000-0000000000c2", businessId: MAGAZIN });
    assert.equal(r2.ok, true);
  });

  test("primele opt porniri trec de plafon (a opta inclusiv)", async () => {
    seminte();
    lume.limite.set(`pay-start:${COMANDA}`, 7);
    lume.peBanca = bancaPorneste();
    assert.equal((await porneste()).ok, true);
  });

  test("plafoanele nu raspund (baza lor a cazut): pornirea NU se opreste din cauza asta", async () => {
    seminte();
    lume.limiteleCad = true;
    lume.peBanca = bancaPorneste();
    assert.equal((await porneste()).ok, true);
  });

  test("⚠ adresa platformei nu e https: nicio plata nu porneste (503, urma critica), nimic scris, nimic la banca", async () => {
    seminte();
    const veche = mediu.NEXT_PUBLIC_APP_URL;
    mediu.NEXT_PUBLIC_APP_URL = "http://www.edinio.com";
    try {
      assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPORNITA });
    } finally {
      mediu.NEXT_PUBLIC_APP_URL = veche;
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /adresa de intoarcere a platformei nu e o adresa https/);
  });

  test("masina proprie pe http e ingaduita NUMAI in dezvoltare; adresa de notificare nu pleaca niciodata pe http", async () => {
    const vecheAdresa = mediu.NEXT_PUBLIC_APP_URL;
    const vechiMediu = mediu.NODE_ENV;
    mediu.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    try {
      /* Orice build (productie, previzualizare) are NODE_ENV „production”: masina proprie e refuzata. */
      for (const nodeEnv of ["production", "test", undefined]) {
        lumeNoua();
        seminte();
        if (nodeEnv === undefined) delete mediu.NODE_ENV; else mediu.NODE_ENV = nodeEnv;
        assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPORNITA }, String(nodeEnv));
        assert.equal(lume.apeluri.length, 0);
      }
      lumeNoua();
      seminte({}, { notificari: true, secret_notificari: SECRET_NOTIFICARI });
      mediu.NODE_ENV = "development";
      lume.peBanca = bancaPorneste();
      const r = await porneste();
      const p = plati()[0];
      assert.deepEqual(r, { ok: true, adresa: `http://localhost:3000/api/egenius/plata/${p.id}` });
      const corp = porniri()[0].corp!;
      assert.equal((corp.interaction as Record<string, unknown>).returnUrl, `http://localhost:3000/api/egenius/intoarcere/${p.id}`);
      assert.equal("notificationUrl" in (corp.order as Record<string, unknown>), false);
    } finally {
      mediu.NEXT_PUBLIC_APP_URL = vecheAdresa;
      if (vechiMediu === undefined) delete mediu.NODE_ENV; else mediu.NODE_ENV = vechiMediu;
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: o plata mai veche a aceleiasi comenzi", () => {
  test("⚠ o plata deja FACUTA (comanda inca nemarcata) nu se mai porneste o data: clientul merge la confirmare, fara nicio cerere", async () => {
    seminte();
    await plataPornita({ stare: "platita", incasat_bani: 2413 });
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 1);
  });

  test("la fel o plata PRE-AUTORIZATA", async () => {
    seminte();
    await plataPornita({ stare: "preautorizata", autorizat_bani: 2413 });
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(lume.apeluri.length, 0);
  });

  test("magazin fara adresa (slug): plata deja facuta raspunde 409 cu un mesaj, nu cu o adresa stricata", async () => {
    seminte();
    lume.baza.schimba("businesses", () => true, { slug: null });
    await plataPornita({ stare: "platita", incasat_bani: 2413 });
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: "Plata pentru aceasta comanda a fost deja facuta. Daca nu vezi asta, scrie magazinului." });
  });

  test("⚠ o plata din care s-au intors TOTI banii nu mai tine comanda: clientul poate plati din nou", async () => {
    seminte();
    const intoarsa = await plataPornita({ stare: "platita", incasat_bani: 2413, intors_bani: 2413 });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(plati().length, 2);
    const noua = plati().find((x) => x.id !== intoarsa.id)!;
    assert.deepEqual(r, { ok: true, adresa: punte(noua.id) });
    /* Plata intoarsa nu se mai intreaba: nu mai are ce afla. */
    assert.equal(intrebari().length, 0);
    assert.equal(porniri().length, 1);
  });

  test("plata incasata doar in parte si intoarsa TOATA (cat s-a luat): nu mai tine comanda, clientul poate plati din nou", async () => {
    seminte();
    const intoarsa = await plataPornita({ stare: "platita", incasat_bani: 1000, intors_bani: 1000 });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    const noua = plati().find((x) => x.id !== intoarsa.id)!;
    assert.deepEqual(r, { ok: true, adresa: punte(noua.id) });
    assert.equal(porniri().length, 1);
  });

  test("⚠ intoarsa doar IN PARTE, ori cu suma NESTIUTA: plata ramane oprita, clientul merge la confirmare", async () => {
    for (const intors of [1000, null]) {
      lumeNoua();
      seminte();
      await plataPornita({ stare: "platita", incasat_bani: 2413, intors_bani: intors });
      assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE }, String(intors));
      assert.equal(lume.apeluri.length, 0);
    }
  });

  test("dublul clic: o plata „creata” de mai putin de un minut opreste a doua pornire (409), fara nicio cerere", async () => {
    seminte();
    await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, created_at: peste(-20_000), istoric: [] });
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "creata");
  });

  test("⚠ un rand „creata” ramas de la o pornire MOARTA (mai vechi de un minut) se inchide si nu tine comanda fara plata", async () => {
    seminte();
    const moarta = await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, created_at: peste(-2 * MIN), istoric: [] });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(r.ok, true);
    const m = proaspata(moarta);
    assert.equal(m.stare, "eroare");
    assert.equal(m.motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.equal(plati().length, 2);
    /* Randul fara sesiune n-a pornit la banca: nu se intreaba. */
    assert.equal(intrebari().length, 0);
  });

  test("⚠ randul „creata” vechi nu se lasa inchis (baza nu raspunde): pornirea se opreste, nu scrie peste el", async () => {
    seminte();
    await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, created_at: peste(-2 * MIN), istoric: [] });
    lume.baza.cade("egenius_plati", "update");
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(plati().length, 1);
    assert.equal(lume.apeluri.length, 0);
  });

  test("✅ intoarcerea din pagina bancii si reincercarea: plata deschisa, pe aceeasi suma, cu pagina vie, se REFOLOSESTE dupa ce e intrebata", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare" ? necunoscutaLaBanca() : neasteptat(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: punte(deschisa.id) });
    assert.equal(plati().length, 1);
    assert.equal(porniri().length, 0);
    assert.equal(intrebari().length, 1);
    assert.equal(intrebari()[0].idPlata, deschisa.id);
    assert.equal(intrebari()[0].autorizare, autorizareaAsteptata());
    assert.equal(proaspata(deschisa).stare, "trimisa");
  });

  test("⚠⚠ plata deschisa e de fapt PLATITA la banca: comanda se marcheaza si clientul merge la confirmare, fara a doua plata", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(platitaLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(proaspata(deschisa).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().egenius_order_id, deschisa.id);
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
  });

  test("⚠ plata deschisa e PRE-AUTORIZATA la banca: clientul merge la confirmare, comerciantul afla ca are de incasat", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(preautorizataLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(proaspata(deschisa).stare, "preautorizata");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(porniri().length, 0);
    assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 e pre-autorizată: încaseaz-o din Merchant Administration"]);
  });

  test("⚠ plata deschisa a fost platita si INTOARSA toata intre timp: nu mai tine comanda, se porneste una noua", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => {
      if (a.fel === "pornire") return sesiuneNoua();
      if (a.fel !== "intrebare") return neasteptat(a);
      return json(platitaLaBanca(a.idPlata, {
        status: "REFUNDED", rambursat: 2413,
        tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1" }],
      }));
    };
    const r = await porneste();
    const veche = proaspata(deschisa);
    assert.equal(veche.stare, "platita");
    assert.equal(veche.intors_bani, 2413);
    /* Banii intorsi nu mai incaseaza comanda: ramane neplatita, iar clientul primeste o plata noua. */
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(plati().length, 2);
    assert.deepEqual(r, { ok: true, adresa: punte(plati().find((x) => x.id !== deschisa.id)!.id) });
    assert.deepEqual(titluri(), ["Plata nelegată de comanda #0123 a fost întoarsă"]);
  });

  test("ceva e in curs la banca (3-D Secure) si pagina e vie: clientul e trimis tot pe ea, nu pe una noua", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(inCursLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: punte(deschisa.id) });
    assert.equal(proaspata(deschisa).stare, "in_curs");
    assert.equal(porniri().length, 0);
  });

  test("⚠⚠ o plata ramasa „in_curs” de la o intrebare mai veche e tot DESCHISA: se intreaba, iar banii gasiti opresc a doua plata", async () => {
    seminte();
    await plataPornita({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED" });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(platitaLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(intrebari().length, 1);
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
  });

  test("o plata „in_curs” cu pagina vie, la care banca arata tot ceva in curs: clientul e trimis pe ACEEASI pagina, nu pe una noua", async () => {
    seminte();
    const deschisa = await plataPornita({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED" });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(inCursLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: punte(deschisa.id) });
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
  });

  test("⚠ ceva e in curs la banca, iar pagina nu se mai poate refolosi (alta suma): o plata noua ar putea fi a doua, deci 409", async () => {
    seminte();
    const deschisa = await plataPornita({ suma_bani: 1999 });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(inCursLaBanca(a.idPlata, { suma: 1999 })) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: IN_VERIFICARE });
    assert.equal(proaspata(deschisa).stare, "in_curs");
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
  });

  test("ceva in curs la banca de peste o ora de la pornirea platii nu mai opreste o plata noua", async () => {
    seminte();
    const veche = await plataPornita({ suma_bani: 1999, created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    lume.peBanca = (a) => (a.fel === "pornire" ? sesiuneNoua() : a.fel === "intrebare" ? json(inCursLaBanca(a.idPlata, { suma: 1999 })) : neasteptat(a));
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(plati().length, 2);
    /* O tranzactie care nu poate lua bani (autentificarea) nu tine randul deschis dupa ce paginii i-a trecut timpul. */
    assert.equal(proaspata(veche).stare, "expirata");
  });

  test("⚠ o tranzactie de PLATA nehotarata la banca tine clientul pe loc cel mult o ora de la pornirea platii; apoi porneste una noua, iar cea veche ramane „in_curs”", async () => {
    seminte();
    const veche = await plataPornita({ created_at: peste(-59 * MIN), valabila_pana: peste(-29 * MIN) });
    const nehotarata = (id: string) => comandaLaBanca(id, { status: "INITIATED", tranzactii: [{ tip: "PAYMENT", rezultat: "PENDING", cod: "PENDING" }] });
    lume.peBanca = (a) => (a.fel === "pornire" ? sesiuneNoua() : a.fel === "intrebare" ? json(nehotarata(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: IN_VERIFICARE });
    assert.equal(proaspata(veche).stare, "in_curs");
    assert.equal(porniri().length, 0);
    /* Aceeasi plata, la peste o ora de la pornirea ei. */
    lume.baza.schimba("egenius_plati", (r) => r.id === veche.id, { created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(porniri().length, 1);
    assert.equal(plati().length, 2);
    /* O tranzactie care poate lua bani si e nehotarata nu se inchide „dupa timp”: banii pot aparea, deci ramane de intrebat. */
    assert.equal(proaspata(veche).stare, "in_curs");
  });

  test("⚠ banca NU RASPUNDE despre plata deschisa: pagina ei vie se refoloseste; nu se porneste alta", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare" ? taceBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: punte(deschisa.id) });
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
    assert.equal(proaspata(deschisa).stare, "trimisa");
  });

  test("⚠⚠ banca nu raspunde despre o plata deschisa care NU se poate refolosi: nicio plata noua cat soarta ei e nestiuta (503)", async () => {
    seminte();
    await plataPornita({ suma_bani: 1999 });
    for (const raspuns of [() => taceBanca(), () => json({ oarecare: true }, 500), () => eroareBanca("SERVER_BUSY", {}, 503), () => new Response("<html>eroare</html>", { status: 502 })]) {
      lume.apeluri = [];
      lume.peBanca = (a) => (a.fel === "intrebare" ? raspuns() : neasteptat(a));
      assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEVERIFICATA });
      assert.equal(porniri().length, 0);
      assert.equal(plati().length, 1);
    }
  });

  test("dupa o zi de la pornirea ei, o plata cu soarta nestiuta nu mai opreste o plata noua", async () => {
    seminte();
    await plataPornita({ suma_bani: 1999, created_at: peste(-25 * ORA), valabila_pana: peste(-24.5 * ORA) });
    lume.peBanca = (a) => (a.fel === "pornire" ? sesiuneNoua() : a.fel === "intrebare" ? taceBanca() : neasteptat(a));
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ un raspuns care SE CONTRAZICE (bani posibili) nu trimite omul nici pe pagina veche, nici pe una noua", async () => {
    seminte();
    const deschisa = await plataPornita();
    /* O plata reusita in lista, fara niciun ban in totaluri. */
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(comandaLaBanca(a.idPlata, { status: "CAPTURED", tranzactii: [{ tip: "PAYMENT" }] })) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEVERIFICATA });
    assert.equal(proaspata(deschisa).stare, "trimisa");
    assert.equal(porniri().length, 0);
    /* Urma se scrie o data la sase ore pe plata, oricate porniri ar urma. */
    assert.equal(urme().length, 1);
    assert.equal(urme()[0].action, "egenius/start");
    assert.match(urme()[0].message, /nu ajunge pentru o hotarare: o tranzactie reusita la banca, fara niciun ban in totaluri/);
    await porneste();
    assert.equal(urme().length, 1);
  });

  test("plata deschisa pe ALTA suma (comanda editata), neincercata la banca: nu se refoloseste, se porneste una noua pe suma de acum", async () => {
    seminte();
    const veche = await plataPornita({ suma_bani: 1999 });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(plati().length, 2);
    const noua = plati().find((x) => x.id !== veche.id)!;
    assert.deepEqual(r, { ok: true, adresa: punte(noua.id) });
    assert.equal(noua.suma_bani, 2413);
    assert.equal((porniri()[0].corp!.order as Record<string, unknown>).amount, "24.13");
    /* Cea veche a fost intrebata inainte. */
    assert.deepEqual(intrebari().map((a) => a.idPlata), [veche.id]);
  });

  test("plata deschisa pornita cu ALT fel de tranzactie decat cel de acum nu se refoloseste", async () => {
    seminte({}, { operatie: "AUTHORIZE" });
    const veche = await plataPornita({ operatie: "PURCHASE" });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(plati().length, 2);
    assert.deepEqual(r, { ok: true, adresa: punte(plati().find((x) => x.id !== veche.id)!.id) });
  });

  test("pagina bancii pe sfarsite (mai putin de cinci minute): clientul nu mai e trimis pe ea, primeste una noua", async () => {
    seminte();
    const veche = await plataPornita({ created_at: peste(-27 * MIN), valabila_pana: peste(3 * MIN) });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(plati().length, 2);
    assert.deepEqual(r, { ok: true, adresa: punte(plati().find((x) => x.id !== veche.id)!.id) });
    /* Cea veche ramane deschisa: clientul o mai poate avea in alta fila, deci cronul o intreaba mai departe. */
    assert.equal(proaspata(veche).stare, "trimisa");
  });

  test("un card REFUZAT pe pagina vie nu o inchide: clientul e trimis tot pe ea (poate incerca alt card)", async () => {
    seminte();
    const deschisa = await plataPornita();
    lume.peBanca = (a) => (a.fel === "intrebare"
      ? json(comandaLaBanca(a.idPlata, { status: "FAILED", tranzactii: [{ tip: "PAYMENT", rezultat: "FAILURE", cod: "DECLINED" }] }))
      : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: punte(deschisa.id) });
    const p = proaspata(deschisa);
    assert.equal(p.stare, "trimisa");
    assert.equal(p.cod_refuz, "DECLINED");
    assert.equal(p.status_banca, "FAILED");
  });

  test("o plata pornita cu ALT ID de comerciant decat cel de acum nu se intreaba cu datele noi; se porneste una noua", async () => {
    seminte({}, { merchant_id: "TESTALTUL02" });
    const veche = await plataPornita();
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(intrebari().length, 0);
    assert.equal(porniri().length, 1);
    assert.equal(porniri()[0].comerciant, "TESTALTUL02");
    assert.equal(porniri()[0].autorizare, autorizareaAsteptata("TESTALTUL02"));
    const noua = plati().find((x) => x.id !== veche.id)!;
    assert.equal(noua.merchant_id, "TESTALTUL02");
    assert.deepEqual(r, { ok: true, adresa: punte(noua.id) });
  });

  test("cel mult patru plati deschise se intreaba la o pornire, cele mai noi intai", async () => {
    seminte();
    const vechi: RandPlata[] = [];
    for (let i = 0; i < 6; i++) vechi.push(await plataPornita({ suma_bani: 1000 + i, created_at: peste(-(20 - i) * MIN) }));
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.deepEqual(intrebari().map((a) => a.idPlata), [vechi[5].id, vechi[4].id, vechi[3].id, vechi[2].id]);
    assert.equal(porniri().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: pagina bancii a spus „reusit”", () => {
  test("⚠⚠ „reusit” pe pagina bancii si niciun ban la banca: nici pagina veche, nici o plata noua (409), cat tine semnul", async () => {
    seminte();
    const deschisa = await plataPornita({ succes_pagina_la: peste(-1 * MIN) });
    lume.peBanca = (a) => (a.fel === "intrebare" ? necunoscutaLaBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.equal(proaspata(deschisa).stare, "trimisa");
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 1);
    /* Sub un sfert de ora comerciantul nu e inca deranjat. */
    assert.deepEqual(titluri(), []);
  });

  test("⚠ la un sfert de ora de la „reusit” fara bani, comerciantul afla o data, iar jurnalul primeste o urma critica", async () => {
    seminte();
    const deschisa = await plataPornita({ succes_pagina_la: peste(-16 * MIN), created_at: peste(-20 * MIN), valabila_pana: peste(10 * MIN) });
    lume.peBanca = (a) => (a.fel === "intrebare" ? necunoscutaLaBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 trebuie verificată de tine"]);
    assert.equal(proaspata(deschisa).semnal, "succes_fara_bani");
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /pagina bancii a spus «reusit», dar UniCredit eGenius nu arata niciun ban/);
    /* A doua pornire nu mai spune nimic. */
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.equal(titluri().length, 1);
    assert.equal(urme("critical").length, 1);
  });

  test("⚠ „reusit” si banca nu raspunde, ori raspunde contradictoriu: tot 409, nu pagina veche si nu „reincearca”", async () => {
    seminte();
    await plataPornita({ succes_pagina_la: peste(-1 * MIN) });
    lume.peBanca = (a) => (a.fel === "intrebare" ? taceBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(comandaLaBanca(a.idPlata, { incasat: null })) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.equal(porniri().length, 0);
  });

  test("⚠ „reusit” pe o plata INCHISA dupa timp (clientul s-a intors tarziu): nici peste ea nu se porneste alta plata", async () => {
    seminte();
    const inchisa = await plataPornita({
      stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută.", succes_pagina_la: peste(-2 * MIN),
      created_at: peste(-70 * MIN), valabila_pana: peste(-40 * MIN),
    });
    lume.peBanca = (a) => (a.fel === "intrebare" ? necunoscutaLaBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.deepEqual(intrebari().map((a) => a.idPlata), [inchisa.id]);
    assert.equal(porniri().length, 0);
  });

  test("⚠ „reusit” pe o plata inchisa RESPINSA (un card refuzat, apoi clientul s-a intors cu semnul reusitei): nici peste ea nu se porneste alta plata", async () => {
    seminte();
    const inchisa = await plataPornita({
      stare: "respinsa", cod_refuz: "DECLINED", status_banca: "FAILED", succes_pagina_la: peste(-2 * MIN),
      created_at: peste(-70 * MIN), valabila_pana: peste(-40 * MIN),
    });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(respinsaLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.deepEqual(intrebari().map((a) => a.idPlata), [inchisa.id]);
    assert.equal(porniri().length, 0);
    assert.equal(proaspata(inchisa).stare, "respinsa");
  });

  test("⚠ „reusit” pe o plata care NU se poate intreba acum (alt ID de comerciant intre timp): 409, fara nicio cerere", async () => {
    seminte({}, { merchant_id: "TESTALTUL02" });
    await plataPornita({ succes_pagina_la: peste(-1 * MIN) });
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 1);
  });

  test("„reusit”-ul paginii tine o zi: dupa aceea plata fara bani nu mai opreste una noua", async () => {
    seminte();
    await plataPornita({ succes_pagina_la: peste(-25 * ORA), created_at: peste(-26 * ORA), valabila_pana: peste(-25.5 * ORA) });
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(plati().length, 2);
  });

  test("✅ „reusit” si banii CHIAR sunt la banca: comanda se marcheaza, clientul merge la confirmare", async () => {
    seminte();
    const deschisa = await plataPornita({ succes_pagina_la: peste(-1 * MIN) });
    lume.peBanca = (a) => (a.fel === "intrebare" ? json(platitaLaBanca(a.idPlata)) : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().egenius_order_id, deschisa.id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: doua porniri deodata", () => {
  test("⚠⚠ doua porniri sosite in aceeasi clipa: una singura ajunge la banca; cealalta primeste „se pregateste”", async () => {
    seminte();
    lume.peBanca = bancaPorneste();
    const [a, b] = await Promise.all([porneste(), porneste()]);
    const reusite = [a, b].filter((r) => r.ok);
    const oprite = [a, b].filter((r) => !r.ok);
    assert.equal(reusite.length, 1);
    assert.deepEqual(oprite, [{ ok: false, status: 409, mesaj: SE_PREGATESTE }]);
    assert.equal(porniri().length, 1, "doua sesiuni de plata au pornit la banca");
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "trimisa");
    assert.deepEqual(reusite[0], { ok: true, adresa: punte(plati()[0].id) });
    /* Pornirea oprita de index nu lasa nicio urma: nu e o problema. */
    assert.deepEqual(urme(), []);
  });

  test("⚠⚠ cinci porniri deodata: tot una singura la banca", async () => {
    seminte();
    lume.peBanca = bancaPorneste();
    const toate = await Promise.all([porneste(), porneste(), porneste(), porneste(), porneste()]);
    assert.equal(toate.filter((r) => r.ok).length, 1);
    assert.equal(porniri().length, 1);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ o pornire care a terminat intre citirea si scrierea mea (cat am asteptat banca): recitirea de dupa scriere o vede si ma opresc", async () => {
    seminte();
    /* O plata mai veche, pe alta suma: nu se refoloseste, deci pornirea intreaba banca despre ea, apoi vrea una noua. */
    const veche = await plataPornita({ suma_bani: 1999, created_at: peste(-20 * MIN), valabila_pana: peste(10 * MIN) });
    let strecurata: RandPlata | null = null;
    lume.peBanca = async (a) => {
      if (a.fel !== "intrebare") return neasteptat(a);
      if (!strecurata) {
        /* Cat astept eu raspunsul bancii, alta pornire a aceleiasi comenzi isi termina treaba: are pagina ei. */
        strecurata = await plataPornita({ created_at: peste(0), valabila_pana: peste(30 * MIN) });
      }
      return necunoscutaLaBanca();
    };
    assert.deepEqual(await porneste(), { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(porniri().length, 0, "a doua pagina de plata a ajuns la banca");
    assert.equal(plati().length, 3);
    const alMeu = plati().find((x) => x.id !== veche.id && x.id !== strecurata!.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^O altă pornire a plății acestei comenzi a ajuns prima la bancă/);
    assert.equal(proaspata(strecurata!).stare, "trimisa");

    /* Clientul reia: pornirea urmatoare o vede, o intreaba si ii refoloseste pagina. Tot nicio sesiune noua. */
    assert.deepEqual(await porneste(), { ok: true, adresa: punte(strecurata!.id) });
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 3);
  });

  test("⚠ recitirea de dupa scriere cade (baza): pornirea se opreste inainte de banca, iar randul ei se inchide", async () => {
    seminte();
    const veche = await plataPornita({ suma_bani: 1999 });
    let stricata = false;
    lume.peBanca = (a) => {
      if (a.fel !== "intrebare") return neasteptat(a);
      /* Dupa raspunsul bancii despre plata veche, a doua citire a platilor (recitirea) nu mai raspunde. */
      if (!stricata) { stricata = true; lume.baza.cade("egenius_plati", "select"); }
      return json(comandaLaBanca(a.idPlata, { suma: 1999, status: "FAILED", tranzactii: [{ tip: "PAYMENT", rezultat: "FAILURE", suma: 1999 }] }));
    };
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPREGATITA });
    assert.equal(porniri().length, 0);
    const alMeu = plati().find((x) => x.id !== veche.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^Plata nu a putut fi pregătită \(baza de date nu a răspuns\)/);
    assert.equal(urme("error").length, 1);
    assert.match(urme("error")[0].message, /nu s-au putut reciti dupa scriere/);
  });

  test("scrierea platii cade din alt motiv decat indexul: 503 si o urma critica, nimic la banca", async () => {
    seminte();
    lume.baza.cade("egenius_plati", "insert");
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPREGATITA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /plata nu s-a putut scrie/);
  });

  test("⚠ o ciocnire pe ALTA unicitate decat indexul platii in pregatire nu e „se pregateste”: 503 si o urma critica", async () => {
    seminte();
    /* A doua interogare pe plati e scrierea randului nou (prima e citirea celor existente): raspunde ca la o cheie primara dublata. */
    const baza = cuInterogarea(2, () => ({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "egenius_plati_pkey"' } }));
    assert.deepEqual(await pornestePlataEgenius(baza as never, { orderId: COMANDA, businessId: MAGAZIN }), { ok: false, status: 503, mesaj: NEPREGATITA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(plati().length, 0);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /plata nu s-a putut scrie: duplicate key value/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii: ce raspunde banca", () => {
  test("⚠⚠ banca refuza datele de acces (HTTP 401): plata se inchide nepornita, platile se OPRESC si comerciantul afla o data", async () => {
    seminte();
    lume.peBanca = (a) => (a.fel === "pornire" ? refuzDeAcces() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
    const p = plati()[0];
    assert.equal(p.stare, "eroare");
    assert.equal(p.motiv, "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).");
    assert.equal(p.sesiune_id, null);
    const ist = p.istoric as unknown as Array<Record<string, unknown>>;
    assert.equal(ist[0].fel, "refuz");
    assert.equal(ist[0].status, 401);
    assert.equal(ist[0].cod, "HTTP_401");
    /* Intrerupatorul e pus in baza, pe configurarea salvata. */
    const c = cfgInBaza();
    assert.ok(c.acces_refuzat_la, "intrerupatorul nu e pus");
    assert.equal(c.legatura_verificata, false);
    assert.equal(c.acces_refuzat_mesaj, "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /^Un client a vrut să plătească comanda #0123 prin UniCredit eGenius, dar banca a refuzat cererea făcută cu ID-ul de comerciant și parola API din configurare\./);
    assert.match(mesaj, /Scrie ID-ul de comerciant și parola API corecte în Integrări > UniCredit eGenius și salvează/);
    assert.equal(notificari()[0].user_id, "00000000-0000-4000-8000-0000000000a1");
    assert.equal(notificari()[0].type, "plata");
    const critice = urme("critical");
    assert.equal(critice.length, 1);
    assert.match(critice[0].message, /^banca a refuzat pornirea platii \(credentiale\)/);

    /* De aici incolo nicio cerere nu mai pleaca: magazinul nu mai are plata disponibila pana nu scrie datele din nou. */
    lume.apeluri = [];
    assert.deepEqual(await porneste(), { ok: false, status: 400, mesaj: NEDISPONIBILA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(titluri().length, 1);
  });

  test("⚠⚠ refuz de acces la intrebarea despre o plata deschisa: nicio alta cerere, nici pornirea unei plati noi; omul nu e trimis nici pe pagina veche", async () => {
    seminte();
    const a1 = await plataPornita({ suma_bani: 1999, created_at: peste(-10 * MIN) });
    const a2 = await plataPornita({ created_at: peste(-5 * MIN) });
    lume.peBanca = (a) => (a.fel === "intrebare" ? refuzDeAcces() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
    /* O singura intrebare (cea mai noua plata); a doua plata deschisa nu s-a mai intrebat. */
    assert.deepEqual(intrebari().map((a) => a.idPlata), [a2.id]);
    assert.equal(porniri().length, 0);
    assert.equal(plati().length, 2);
    assert.equal(proaspata(a1).stare, "trimisa");
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.match(String(notificari()[0].message), /^Am vrut să aflăm de la UniCredit eGenius starea plății comenzii #0123, dar banca a refuzat cererea/);
  });

  test("⚠ banca refuza felul platii, moneda, adresa de notificare, ori cererea: comerciantul afla CE are de schimbat, cu numele din pagina de configurare", async () => {
    const cazuri: Array<{ raspuns: () => Response; motiv: string; titlu: string; contine: RegExp }> = [
      {
        raspuns: () => eroareBanca("INVALID_REQUEST", { explanation: "Value 'PURCHASE' is invalid.", field: "interaction.operation", validationType: "INVALID" }),
        motiv: "operatie", titlu: "UniCredit eGenius: felul plății ales nu e primit de bancă",
        contine: /banca a refuzat felul plății din configurare \(încasare directă\)\. În Integrări > UniCredit eGenius apasă „Verifică legătura”.*alege la „Felul plății”/,
      },
      {
        raspuns: () => eroareBanca("INVALID_REQUEST", { explanation: "Currency not supported.", field: "order.currency", validationType: "UNSUPPORTED" }),
        motiv: "moneda", titlu: "UniCredit eGenius: contul nu primește plăți în lei",
        contine: /contul tău de comerciant nu e deschis pentru plăți în lei/,
      },
      {
        raspuns: () => eroareBanca("INVALID_REQUEST", { explanation: "Notifications are not enabled.", field: "order.notificationUrl", validationType: "INVALID" }),
        motiv: "notificare", titlu: "UniCredit eGenius: banca nu primește adresa de notificare",
        contine: /debifează „Primesc notificări de la bancă” în Integrări > UniCredit eGenius și salvează/,
      },
      {
        raspuns: () => eroareBanca("REQUEST_REJECTED", { explanation: "Rejected.", supportCode: "ABC123" }),
        motiv: "respinsa", titlu: "UniCredit eGenius a respins pornirea unei plăți",
        contine: /Un client a vrut să plătească comanda #0123 prin UniCredit eGenius, dar banca a respins cererea din motive de securitate/,
      },
      {
        raspuns: () => eroareBanca("INVALID_REQUEST", { explanation: "Missing parameter.", field: "order.description", validationType: "MISSING" }),
        motiv: "date", titlu: "UniCredit eGenius a refuzat pornirea unei plăți",
        contine: /banca a refuzat cererea de pornire a plății\..*Scrie-ne: e posibil să fie nevoie de o schimbare la noi/,
      },
    ];
    for (const caz of cazuri) {
      lumeNoua();
      seminte();
      lume.peBanca = (a) => (a.fel === "pornire" ? caz.raspuns() : neasteptat(a));
      assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA }, caz.motiv);
      assert.equal(plati()[0].stare, "eroare", caz.motiv);
      assert.deepEqual(titluri(), [caz.titlu], caz.motiv);
      assert.match(String(notificari()[0].message), caz.contine, caz.motiv);
      /* Platile NU se opresc: nu e un refuz al datelor de acces. */
      assert.equal(cfgInBaza().acces_refuzat_la, "", caz.motiv);
      assert.equal(lume.limite.get(`egenius-configurare:${MAGAZIN}:${caz.motiv}`), 1, caz.motiv);
      const critice = urme("critical");
      assert.equal(critice.length, 1, caz.motiv);
      assert.ok(critice[0].message.startsWith(`banca a refuzat pornirea platii (${caz.motiv})`), critice[0].message);
    }
  });

  test("⚠ acelasi refuz de configurare se spune o data la sase ore PE MOTIV: al doilea, de alt fel, se spune si el", async () => {
    seminte();
    const operatie = () => eroareBanca("INVALID_REQUEST", { explanation: "x", field: "interaction.operation" });
    const moneda = () => eroareBanca("INVALID_REQUEST", { explanation: "x", field: "order.currency" });
    lume.peBanca = (a) => (a.fel === "pornire" ? operatie() : neasteptat(a));
    await porneste();
    /* Randul nepornit n-are sesiune: pornirea urmatoare nu-l intreaba si incearca din nou. */
    await porneste();
    assert.equal(porniri().length, 2);
    assert.equal(titluri().length, 1);
    assert.equal(urme("critical").length, 2);
    lume.peBanca = (a) => (a.fel === "pornire" ? moneda() : neasteptat(a));
    await porneste();
    assert.deepEqual(titluri(), ["UniCredit eGenius: felul plății ales nu e primit de bancă", "UniCredit eGenius: contul nu primește plăți în lei"]);
    assert.equal(plati().length, 3);
    assert.ok(plati().every((p) => p.stare === "eroare"));
  });

  test("banca nu raspunde la pornire: plata se inchide nepornita, cu motivul pe intelesul omului; comerciantul nu e deranjat", async () => {
    seminte();
    lume.peBanca = (a) => (a.fel === "pornire" ? taceBanca() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
    const p = plati()[0];
    assert.equal(p.stare, "eroare");
    assert.equal(p.motiv, "UniCredit eGenius nu a răspuns la timp.");
    assert.deepEqual(titluri(), []);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(urme("critical").length, 0);
    assert.equal(urme("error").length, 1);
    assert.match(urme("error")[0].message, /^raspuns necunoscut de la banca/);
    /* Clientul reia imediat: randul nepornit nu-l tine. */
    lume.peBanca = bancaPorneste();
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(plati().length, 2);
  });

  test("raspuns reusit fara o sesiune cu forma asteptata, HTML ori eroare de server: nu exista pornire", async () => {
    const raspunsuri: Array<() => Response> = [
      () => json({ result: "SUCCESS", session: { id: "scurta" } }),
      () => json({ result: "SUCCESS", session: { id: 12345678901234567890123 } }),
      () => json({ result: "PENDING", session: { id: sesiune(1) } }),
      () => new Response("<html><body>Service unavailable</body></html>", { status: 503, headers: { "Content-Type": "text/html" } }),
      () => eroareBanca("SERVER_FAILED", { explanation: "Internal error" }, 500),
      () => new Response("", { status: 200 }),
    ];
    for (const raspuns of raspunsuri) {
      lumeNoua();
      seminte();
      lume.peBanca = (a) => (a.fel === "pornire" ? raspuns() : neasteptat(a));
      assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
      assert.equal(plati()[0].stare, "eroare");
      assert.equal(plati()[0].sesiune_id, null);
      assert.deepEqual(titluri(), []);
      assert.equal(cfgInBaza().acces_refuzat_la, "");
    }
  });

  test("⚠ sesiunea primita nu se poate SCRIE (baza): omul nu e trimis la plata fara ea; 503 si o urma critica", async () => {
    seminte();
    lume.peBanca = (a) => {
      if (a.fel !== "pornire") return neasteptat(a);
      lume.baza.cade("egenius_plati", "update");
      return sesiuneNoua();
    };
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPREGATITA });
    assert.equal(plati()[0].stare, "creata");
    assert.equal(plati()[0].sesiune_id, null);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /raspunsul bancii nu s-a scris/);
  });

  test("⚠ randul platii nu mai e „creata” cand soseste raspunsul bancii (l-a inchis altcineva intre timp): sesiunea NU se scrie peste el; 503 si o urma critica", async () => {
    seminte();
    lume.peBanca = (a) => {
      if (a.fel !== "pornire") return neasteptat(a);
      lume.baza.schimba("egenius_plati", (r) => r.id === a.idPlata, { stare: "eroare", motiv: MOTIV_PORNIRE_NEINCHEIATA });
      return sesiuneNoua();
    };
    assert.deepEqual(await porneste(), { ok: false, status: 503, mesaj: NEPREGATITA });
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "eroare");
    assert.equal(plati()[0].sesiune_id, null);
    assert.equal(plati()[0].motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /raspunsul bancii nu s-a scris: randul nu mai era «creata»/);
  });

  test("refuzul datelor de acces nu se poate nota in baza: urma critica, iar comerciantul afla oricum (cel mult o data la sase ore)", async () => {
    seminte();
    lume.baza.cadeFunctia("egenius_noteaza_refuz", "functia a cazut", 2);
    lume.peBanca = (a) => (a.fel === "pornire" ? refuzDeAcces() : neasteptat(a));
    assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
    assert.equal(cfgInBaza().acces_refuzat_la, "", "intrerupatorul nu avea cum sa fie pus");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.ok(urme("critical").some((u) => /intrerupatorul NU e pus/.test(u.message)));
    /* A doua oara, tot fara baza: aceeasi veste nu se mai spune. */
    assert.deepEqual(await porneste(), { ok: false, status: 502, mesaj: NEPORNITA });
    assert.equal(titluri().length, 1);
    assert.equal(lume.limite.get(`egenius-configurare:${MAGAZIN}:acces`), 2);
  });
});
