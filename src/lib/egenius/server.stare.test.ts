import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  COMANDA, MID, MIN, ORA, PROPRIETAR,
  autorizareaAsteptata, cfgInBaza, cfgProaspat, comanda, comandaLaBanca, cuInainteDe, cuInterogarea, eroareBanca, inCursLaBanca, inchideLumea,
  indicator, istoric, json, laIntrebare, lume, lumeNoua, necunoscutaLaBanca, notificari, peste, plataPornita, platitaLaBanca,
  preautorizataLaBanca, proaspata, refuzDeAcces, respinsaLaBanca, schimbaPlata, seminte, sesiune, taceBanca, titluri, urme,
} from "./lumea-de-proba";
import type { EgeniusConfig } from "./config";
import {
  aplicaCitireaEgenius, inchidePlataDeschisaEgenius, indicatorulSePotriveste, intoarsaToata, intreabaSiAplicaEgenius,
  noteazaIntoarcereaEgenius, noteazaNotificareaEgenius, paginaBanciiSePoateDeschide, sesiuneaAMurit,
  type RandPlata, type SursaStare,
} from "./server";
import { citesteComandaEgenius, type ComandaEgenius } from "./stari";

/*
 * ═══ STAREA PLATII SI REGULA DESPRE BANI A UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `server.ts` (intrebarea, aplicarea citirii, banii intorsi, contestatia, semnele), pe baza de
 * proba a proiectului si cu banca inlocuita la nivel de `fetch` (`lumea-de-proba.ts`). Raspunsul bancii pleaca de la
 * JSON-ul ei si trece prin clientul si prin cititorul adevarat, deci se probeaza tot drumul: de la ce scrie banca la
 * ce ramane in baza (plata, comanda, vestile catre comerciant, jurnalul).
 *
 * ⚠ Raspunsurile bancii au forma din referinta ei (versiunea 100); nimic de aici nu a fost masurat pe un cont al
 * bancii. Datele de acces sunt nascocite.
 */

let CFG: EgeniusConfig;
const intreaba = (p: RandPlata, sursa: SursaStare = "cron", cfg: EgeniusConfig = CFG) => intreabaSiAplicaEgenius(lume.baza as never, cfg, p, sursa);
/** Banca raspunde la intrebare cu aceasta comanda (ori cu acest raspuns). */
const banca = (raspuns: Parameters<typeof laIntrebare>[0]) => { lume.peBanca = laIntrebare(raspuns); };
/** Comanda bancii, deja citita (pentru aplicarea directa, fara intrebare). */
function cititaDe(raspuns: unknown): ComandaEgenius {
  const c = citesteComandaEgenius(raspuns);
  assert.equal(c.fel, "comanda");
  return (c as { comanda: ComandaEgenius }).comanda;
}
const aplica = (p: RandPlata, raspuns: unknown, sursa: SursaStare = "cron") => aplicaCitireaEgenius(lume.baza as never, p, cititaDe(raspuns), sursa);
/** O plata facuta si legata de comanda: comanda e platita prin ea. */
async function plataIncasata(): Promise<RandPlata> {
  const p = await plataPornita();
  banca((a) => platitaLaBanca(a.idPlata));
  const r = await intreaba(p);
  assert.equal(r.fel, "aplicata");
  assert.equal(comanda().payment_status, "paid");
  lume.apeluri = [];
  return proaspata(p);
}
/** O plata facuta la banca, pe o comanda care nu se poate marca (de aici: plata nelegata). */
async function plataNelegata(comandaCu: Record<string, unknown>): Promise<RandPlata> {
  lume.baza.schimba("orders", (r) => r.id === COMANDA, comandaCu);
  const p = await plataPornita();
  banca((a) => platitaLaBanca(a.idPlata));
  const r = await intreaba(p);
  assert.equal(r.fel, "aplicata");
  lume.apeluri = [];
  return proaspata(p);
}
const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const rambursata = (id: string, bani: number, x: Parameters<typeof platitaLaBanca>[1] = {}) => platitaLaBanca(id, {
  status: bani >= 2413 ? "REFUNDED" : "PARTIALLY_REFUNDED", rambursat: bani,
  tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: bani }],
  ...x,
});
const cuRambursareInCurs = (id: string) => platitaLaBanca(id, {
  tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "PENDING", cod: "PENDING" }],
});
const RASPUNS_MAI_VECHI = "plata a aflat altceva de la banca in timpul intrebarii; raspunsul acesta poate fi mai vechi, deci nu se aplica";
const TITLU_OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";
const TITLU_PREAUTORIZATA = "Plata UniCredit eGenius a comenzii #0123 e pre-autorizată: încaseaz-o din Merchant Administration";

beforeEach(() => {
  lumeNoua();
  CFG = cfgProaspat();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("starea platii: de la raspunsul bancii la plata si la comanda", () => {
  test("✅ banii au intrat: plata devine „platita”, comanda se marcheaza platita si confirmata si poarta id-ul platii", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita", intors: 0, incasat: 2413, intorsSchimbat: false });
    const d = proaspata(p);
    assert.equal(d.stare, "platita");
    assert.equal(d.incasat_bani, 2413);
    assert.equal(d.autorizat_bani, 2413);
    assert.equal(d.intors_bani, 0);
    assert.equal(d.status_banca, "CAPTURED");
    assert.equal(d.cod_refuz, null);
    assert.equal(d.contestata, false);
    assert.equal(d.semnal, null);
    const ultima = istoric(p).at(-1)!;
    assert.equal(ultima.fel, "cron");
    assert.equal(ultima.stare, "platita");
    assert.equal(ultima.status, "CAPTURED");
    assert.equal(ultima.incasat, 2413);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().egenius_order_id, p.id);
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme(), []);
    /* Intrebarea a plecat cu ID-ul platii in cale si cu datele comerciantului in antet. */
    assert.equal(lume.apeluri.length, 1);
    assert.equal(lume.apeluri[0].adresa, `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}/order/${p.id}`);
    assert.equal(lume.apeluri[0].metoda, "GET");
    assert.equal(lume.apeluri[0].autorizare, autorizareaAsteptata());
    assert.equal(lume.apeluri[0].corp, null);
  });

  test("o a doua citire a aceleiasi plati nu mai schimba nimic si nu lungeste istoricul; `updated_at` se muta totusi", async () => {
    seminte();
    const p = await plataIncasata();
    const lungime = istoric(p).length;
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 0, incasat: 2413, intorsSchimbat: false });
    assert.equal(istoric(p).length, lungime);
    assert.ok(proaspata(p).updated_at > p.updated_at, "scrierea nu a mutat updated_at");
    assert.deepEqual(titluri(), []);
  });

  test("istoricul tine cel mult ultimele 60 de intrari: cea mai veche cade, cea noua ramane ultima", async () => {
    seminte();
    const p = await plataPornita();
    const vechi = Array.from({ length: 60 }, (_, i) => ({ la: peste(-ORA), fel: "pagina", nr: i }));
    await schimbaPlata(p, { istoric: vechi as never });
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(proaspata(p));
    const dupa = istoric(p);
    assert.equal(dupa.length, 60);
    assert.equal(dupa[0].nr, 1, "nu a cazut intrarea cea mai veche");
    assert.equal(dupa.at(-1)!.fel, "cron");
    assert.equal(dupa.at(-1)!.stare, "platita");
  });

  test("comanda deja expediata nu se intoarce la „confirmata” cand plata se marcheaza", async () => {
    seminte({ status: "shipped" });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "shipped");
  });

  test("⚠ pre-autorizarea NU e plata: comanda ramane neplatita, iar comerciantul afla o singura data ca are de incasat", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "preautorizata", decizie: "asteapta_incasarea", intors: 0, incasat: null, intorsSchimbat: false });
    const d = proaspata(p);
    assert.equal(d.stare, "preautorizata");
    assert.equal(d.autorizat_bani, 2413);
    assert.equal(d.incasat_bani, null);
    assert.equal(d.semnal, "asteapta_incasarea");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(comanda().egenius_order_id, null);
    assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 e pre-autorizată: încaseaz-o din Merchant Administration"]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /^UniCredit eGenius a blocat 24,13 lei pe cardul clientului pentru comanda #0123 \(pre-autorizare\), dar banii nu sunt încă încasați\./);
    assert.match(mesaj, /Încasează plata din Merchant Administration \(operația Capture\)/);
    assert.ok(mesaj.includes(`Order ID ${p.id}`));
    /* Plata a pornit ca incasare directa: omul afla ca asa e configurat contul lui la banca. */
    assert.match(mesaj, /Edinio a cerut încasare directă: contul tău e probabil configurat la bancă pentru plăți în doi pași\.$/);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
    await intreaba(proaspata(p));
    await intreaba(proaspata(p));
    assert.equal(titluri().length, 1);
  });

  test("pre-autorizarea ceruta de comerciant: vestea spune ca asa e ales in configurare", async () => {
    seminte();
    const p = await plataPornita({ operatie: "AUTHORIZE" });
    banca((a) => preautorizataLaBanca(a.idPlata));
    await intreaba(p);
    assert.match(String(notificari()[0].message), /Plata a pornit ca pre-autorizare fiindcă așa e ales în Integrări > UniCredit eGenius, la „Felul plății”\.$/);
  });

  test("✅ pre-autorizarea incasata apoi din portalul bancii: intrebarea urmatoare gaseste banii si marcheaza comanda", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2" }] }));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().egenius_order_id, p.id);
    assert.equal(titluri().length, 1);
  });

  test("pre-autorizarea ANULATA la banca (Void): plata se inchide „respinsa”, comanda nu se atinge", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => comandaLaBanca(a.idPlata, { status: "CANCELLED", tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "VOID_AUTHORIZATION", id: "2" }] }));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.stare, "respinsa");
    const d = proaspata(p);
    assert.equal(d.stare, "respinsa");
    assert.equal(d.cod_refuz, "ANULATA_LA_BANCA");
    assert.equal(d.autorizat_bani, 0);
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ pre-autorizarea nu mai apare la banca, fara nicio anulare: se contrazice, deci nu se schimba nimic (urma critica)", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => comandaLaBanca(a.idPlata, { status: "FAILED" }));
    const r = await intreaba(proaspata(p));
    assert.deepEqual(r, { fel: "nelamurita", mesaj: "pre-autorizarea nu mai apare la banca, fara o anulare" });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(proaspata(p).autorizat_bani, 2413);
    assert.equal(urme("critical").length, 1);
    assert.equal(urme("critical")[0].action, "egenius-reconciliere");
  });

  test("⚠ o citire care nu spune starea in care RAMANE randul nu hotaraste nimic despre bani: pre-autorizata, iar banca arata doar o incasare nehotarata", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    await intreaba(p);
    assert.deepEqual(titluri(), [TITLU_PREAUTORIZATA]);
    /* Incasarea e pornita din portalul bancii si inca nehotarata; totalurile nu arata (inca) nimic. */
    banca((a) => comandaLaBanca(a.idPlata, { status: "AUTHORIZED", tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2", rezultat: "PENDING", cod: "PENDING" }] }));
    const r = await intreaba(proaspata(p));
    assert.deepEqual(r, { fel: "aplicata", stare: "preautorizata", decizie: "nimic", intors: 0, incasat: null, intorsSchimbat: false });
    const d = proaspata(p);
    assert.equal(d.stare, "preautorizata");
    assert.equal(d.autorizat_bani, 2413, "o citire intarziata a sters banii blocati");
    assert.equal(d.semnal, "asteapta_incasarea");
    assert.deepEqual(titluri(), [TITLU_PREAUTORIZATA], "comerciantul a primit o veste dintr-o citire care nu hotara nimic");
    assert.deepEqual(urme(), []);
  });

  test("o contestatie pomenita pe o plata doar PRE-AUTORIZATA nu se tine minte si nu se spune: nu s-a luat niciun ban de contestat", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata, { extra: { chargeback: { amount: 24.13, currency: "RON" } } }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "asteapta_incasarea");
    assert.equal(proaspata(p).contestata, false);
    assert.equal("contestatie" in istoric(p).at(-1)!, false);
    assert.deepEqual(titluri(), [TITLU_PREAUTORIZATA]);
  });

  test("un card REFUZAT nu inchide pagina cat e a clientului; o inchide intoarcerea lui in magazin, ori timpul", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => respinsaLaBanca(a.idPlata));
    const r1 = await intreaba(p, "cron");
    assert.equal(r1.fel === "aplicata" && r1.stare, "trimisa");
    let d = proaspata(p);
    assert.equal(d.stare, "trimisa");
    assert.equal(d.cod_refuz, "DECLINED");
    assert.equal(d.status_banca, "FAILED");
    assert.equal(istoric(p).at(-1)!.cod, "DECLINED");
    /* Clientul se intoarce in magazin: pagina nu mai e in mainile lui. */
    const r2 = await intreaba(d, "intoarcere");
    assert.equal(r2.fel === "aplicata" && r2.stare, "respinsa");
    d = proaspata(p);
    assert.equal(d.stare, "respinsa");
    assert.equal(d.motiv, null);
    assert.equal(istoric(p).at(-1)!.fel, "intoarcere");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), []);

    /* Fara intoarcere: o inchide timpul paginii (o ora de la pornire). */
    const q = await plataPornita({ created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    const r3 = await intreaba(q, "cron");
    assert.equal(r3.fel === "aplicata" && r3.stare, "respinsa");
  });

  test("clientul n-a incercat nimic (banca nu cunoaste comanda): „trimisa” cat pagina e a lui; inchisa la intoarcere ori dupa timp, cu motivul ei", async () => {
    seminte();
    const p = await plataPornita();
    banca(() => necunoscutaLaBanca());
    const r1 = await intreaba(p, "cron");
    assert.deepEqual(r1, { fel: "aplicata", stare: "trimisa", decizie: "nimic", intors: 0, incasat: null, intorsSchimbat: false });
    assert.equal(istoric(p).length, 1, "o citire care nu afla nimic nu lungeste istoricul");
    assert.ok(proaspata(p).updated_at > p.updated_at, "cronul isi socoteste pauza dupa updated_at");

    const r2 = await intreaba(proaspata(p), "intoarcere");
    assert.equal(r2.fel === "aplicata" && r2.stare, "expirata");
    let d = proaspata(p);
    assert.equal(d.stare, "expirata");
    assert.equal(d.motiv, "Clientul s-a întors în magazin fără să plătească.");
    assert.deepEqual({ fel: istoric(p).at(-1)!.fel, stare: istoric(p).at(-1)!.stare, banca: istoric(p).at(-1)!.banca }, { fel: "intoarcere", stare: "expirata", banca: "necunoscuta" });

    const q = await plataPornita({ created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    await intreaba(q, "cron");
    d = proaspata(q);
    assert.equal(d.stare, "expirata");
    assert.equal(d.motiv, "Pagina de plată a expirat fără ca plata să fie făcută.");
  });

  test("⚠ intre minutul 30 si ora intreaga pagina bancii mai poate trai: cronul NU inchide randul „dupa timp”", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-45 * MIN), valabila_pana: peste(-15 * MIN) });
    for (const raspuns of [() => necunoscutaLaBanca(), (id: string) => comandaLaBanca(id, {})]) {
      banca((a) => raspuns(a.idPlata));
      const r = await intreaba(proaspata(p), "cron");
      assert.equal(r.fel === "aplicata" && r.stare, "trimisa");
      assert.equal(proaspata(p).stare, "trimisa");
      assert.equal(proaspata(p).motiv, null);
    }
  });

  test("⚠ „necunoscuta” nu redeschide un rand INCHIS: inchis la intoarcerea clientului, cu pagina inca vie, ramane „expirata” cand il intreaba cronul", async () => {
    seminte();
    const p = await plataPornita();
    banca(() => necunoscutaLaBanca());
    const r1 = await intreaba(p, "intoarcere");
    assert.equal(r1.fel === "aplicata" && r1.stare, "expirata");
    const inchisa = proaspata(p);
    assert.equal(inchisa.motiv, "Clientul s-a întors în magazin fără să plătească.");
    const r2 = await intreaba(inchisa, "cron");
    assert.deepEqual(r2, { fel: "aplicata", stare: "expirata", decizie: "nimic", intors: 0, incasat: null, intorsSchimbat: false });
    const d = proaspata(p);
    assert.equal(d.stare, "expirata");
    assert.equal(d.motiv, inchisa.motiv);
    assert.equal(istoric(p).length, (inchisa.istoric as unknown[]).length, "intrebarea repetata a lungit istoricul");
  });

  test("forma `error.field` a raspunsului „comanda necunoscuta”: gol ori despre comanda = necunoscuta; alt camp = refuz, fara nicio concluzie", async () => {
    seminte();
    const p = await plataPornita();
    for (const camp of [undefined, "orderId", "order.id"]) {
      banca(() => eroareBanca("INVALID_REQUEST", { explanation: "Unable to find order", ...(camp ? { field: camp } : {}) }));
      const r = await intreaba(proaspata(p), "cron");
      assert.equal(r.fel, "aplicata", String(camp));
    }
    banca(() => eroareBanca("INVALID_REQUEST", { explanation: "Bad value", field: "merchant" }));
    const r = await intreaba(proaspata(p), "intoarcere");
    assert.equal(r.fel, "refuz");
    assert.equal(r.fel === "refuz" && r.deAcces, false);
    assert.equal(proaspata(p).stare, "trimisa", "un refuz al intrebarii nu inchide plata");
    assert.equal(cfgInBaza().acces_refuzat_la, "");
  });

  test("comanda exista la banca, dar fara nicio tranzactie: aceeasi purtare ca la „necunoscuta”", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata, {}));
    assert.equal(((await intreaba(p, "cron")) as { stare: string }).stare, "trimisa");
    assert.equal(((await intreaba(proaspata(p), "intoarcere")) as { stare: string }).stare, "expirata");
    assert.equal(proaspata(p).motiv, "Clientul s-a întors în magazin fără să plătească.");
  });

  test("3-D Secure pornit: „in_curs”; nici intoarcerea clientului nu o inchide; banii veniti apoi marcheaza comanda", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => inCursLaBanca(a.idPlata));
    const r1 = await intreaba(p, "intoarcere");
    assert.equal(r1.fel === "aplicata" && r1.stare, "in_curs");
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(proaspata(p).status_banca, "AUTHENTICATION_INITIATED");
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(proaspata(p), "cron");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ o tranzactie de PLATA nehotarata tine randul „in_curs” oricat ar fi trecut: banii pot aparea", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-3 * ORA), valabila_pana: peste(-2.5 * ORA) });
    for (const t of [{ tip: "PAYMENT", rezultat: "PENDING" }, { tip: "PAYMENT", rezultat: "UNKNOWN" }, { tip: "PAYMENT", rezultat: "SUCCESS", cod: "SUBMITTED" }, { tip: "", rezultat: "PENDING" }]) {
      banca((a) => comandaLaBanca(a.idPlata, { status: "INITIATED", tranzactii: [t] }));
      const r = await intreaba(proaspata(p), "cron");
      assert.equal(r.fel === "aplicata" && r.stare, "in_curs", JSON.stringify(t));
    }
  });

  test("⚠ banii aparuti pe o plata INCHISA (clientul a platit in ultima clipa): plata devine „platita”, isi pierde motivul si marcheaza comanda", async () => {
    seminte();
    const p = await plataPornita({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută.", created_at: peste(-70 * MIN), valabila_pana: peste(-40 * MIN) });
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(p, "cron");
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    const d = proaspata(p);
    assert.equal(d.stare, "platita");
    assert.equal(d.motiv, null);
    assert.equal(comanda().payment_status, "paid");
  });

  test("o citire intarziata nu redeschide o plata inchisa si nu ii schimba ce stia", async () => {
    seminte();
    const p = await plataPornita({ stare: "respinsa", status_banca: "FAILED", cod_refuz: "DECLINED" });
    banca((a) => inCursLaBanca(a.idPlata));
    const r = await intreaba(p, "cron");
    assert.deepEqual(r, { fel: "aplicata", stare: "respinsa", decizie: "nimic", intors: 0, incasat: null, intorsSchimbat: false });
    const d = proaspata(p);
    assert.equal(d.stare, "respinsa");
    assert.equal(d.status_banca, "FAILED");
    assert.equal(d.cod_refuz, "DECLINED");
    assert.equal(istoric(p).length, 1);
  });

  test("⚠ raspuns fara totaluri: nu se hotaraste nimic; urma se scrie o data la sase ore pe plata", async () => {
    seminte();
    const p = await plataPornita();
    for (const lipsa of [{ incasat: null }, { autorizat: null }, { rambursat: null }]) {
      banca((a) => comandaLaBanca(a.idPlata, { status: "CAPTURED", ...lipsa }));
      const r = await intreaba(proaspata(p), "intoarcere");
      assert.deepEqual(r, { fel: "nelamurita", mesaj: "totalurile comenzii lipsesc ori nu se pot citi" }, JSON.stringify(lipsa));
    }
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).updated_at, p.updated_at, "un raspuns neinteles nu atinge randul");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(urme().length, 1);
    assert.equal(urme()[0].severity, "error");
    assert.equal(urme()[0].action, "egenius/intoarcere");
    assert.equal(lume.limite.get(`egenius-nelamurit:${p.id}`), 3);
  });

  test("⚠ sume cu a treia zecimala nenula nu se rotunjesc: raspunsul e „necitibil”, nu un ban in plus ori in minus", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => ({ ...platitaLaBanca(a.idPlata), totalCapturedAmount: 24.135 }));
    const r = await intreaba(p);
    assert.equal(r.fel, "nelamurita");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ o tranzactie reusita in lista, fara niciun ban in totaluri: nici platita, nici neplatita; nu se schimba nimic", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata, { status: "CAPTURED", tranzactii: [{ tip: "PAYMENT" }] }));
    const r = await intreaba(p, "intoarcere");
    assert.deepEqual(r, { fel: "nelamurita", mesaj: "o tranzactie reusita la banca, fara niciun ban in totaluri" });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("lista tranzactiilor lipseste din raspuns: cu bani luati plata e platita, dar „nu stim cat s-a intors” opreste marcarea", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: null }));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi", intors: null, incasat: 2413, intorsSchimbat: true });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comanda().payment_status, "unpaid");
    /* Fara bani, o lista lipsa nu spune nimic. */
    const q = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata, { tranzactii: null }));
    assert.equal((await intreaba(q)).fel, "nelamurita");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("regula despre bani: cand NU se marcheaza comanda", () => {
  test("⚠⚠ plata DUBLA (comanda e deja platita prin alta plata eGenius): comanda nu se atinge, comerciantul afla o data", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: ALTA_PLATA });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(proaspata(p).semnal, "plata_dubla");
    assert.equal(comanda().egenius_order_id, ALTA_PLATA);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin UniCredit eGenius"]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /^UniCredit eGenius a încasat 24,13 lei pentru comanda #0123, care era deja plătită\. Clientul a plătit de două ori\./);
    assert.match(mesaj, /Întoarce plata din pagina comenzii, cu butonul de rambursare al plății, ori din Merchant Administration/);
    assert.match(mesaj, /Comanda nu a fost modificată\.$/);
    await intreaba(proaspata(p));
    assert.equal(titluri().length, 1);
  });

  test("⚠ comanda marcata platita FARA nicio plata eGenius legata (de mana, alta metoda): nu e „dubla”, e alta veste", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: null });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(proaspata(p).semnal, "platita_altfel");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită pentru comanda #0123, deja marcată plătită"]);
    assert.match(String(notificari()[0].message), /Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut\./);
    assert.equal(comanda().egenius_order_id, null);
  });

  test("⚠ comanda ANULATA nu se marcheaza platita; reactivata apoi, citirea urmatoare o marcheaza", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(comanda().status, "cancelled");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită pentru o comandă anulată (#0123)"]);
    assert.match(String(notificari()[0].message), /reactivează comanda dacă o trimiți \(apoi apasă „Verifică la bancă” în pagina comenzii/);
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { status: "pending" });
    const r = await intreaba(proaspata(p), "panou");
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().egenius_order_id, p.id);
    assert.equal(titluri().length, 1);
  });

  test("⚠ vestea unei PRE-AUTORIZARI pe o comanda nepotrivita spune ca banii sunt doar blocati si cum se elibereaza, nu ca au fost incasati", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită pentru o comandă anulată (#0123)"]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /^UniCredit eGenius a blocat pe card \(pre-autorizare, fără să încaseze încă\) 24,13 lei pentru comanda #0123, care e anulată\. Comanda nu a fost marcată plătită\. Eliberează banii din Merchant Administration \(operația Void\) /);
    assert.ok(mesaj.endsWith(", și încaseaz-o din Merchant Administration (operația Capture), cât timp banca clientului mai ține banii blocați (în general 5-8 zile))."), mesaj);
    assert.ok(!mesaj.includes("a încasat"), "vestea spune ca banii au fost incasati");
    assert.ok(!mesaj.includes("Întoarce plata"), "vestea trimite omul sa intoarca bani care nu au fost luati");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ doua citiri deodata ajung la aceeasi veste: o spune numai cea care apuca sa o revendice", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    /* Cealalta citire isi revendica vestea chiar inaintea revendicarii noastre (a doua interogare pe plati; prima e scrierea starii). */
    const baza = cuInainteDe(2, () => lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { semnal: "comanda_anulata" }));
    const r = await aplicaCitireaEgenius(baza as never, p, cititaDe(platitaLaBanca(p.id)), "cron");
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.deepEqual(titluri(), [], "vestea s-a spus fara sa fi fost revendicata");
    assert.equal(proaspata(p).semnal, "comanda_anulata");
  });

  test("⚠ revendicarea vestii pica (baza): intrebarea cere reluarea, iar citirea urmatoare spune vestea", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    const baza = cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut" } }));
    const r = await aplicaCitireaEgenius(baza as never, p, cititaDe(platitaLaBanca(p.id)), "cron");
    assert.deepEqual(r, { fel: "reincearca", mesaj: "baza a cazut" });
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(p).semnal, null);
    const r2 = await aplica(proaspata(p), platitaLaBanca(p.id));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "semnaleaza");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită pentru o comandă anulată (#0123)"]);
  });

  test("comanda STEARSA din Edinio: comerciantul afla ca are bani de intors", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.sterge("orders", (r) => r.id === COMANDA);
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(proaspata(p).semnal, "comanda_stearsa");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită pentru o comandă ștearsă (#0123)"]);
  });

  test("comanda cu ALTA metoda de plata intre timp nu se marcheaza", async () => {
    seminte({ payment_method: "ramburs" });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plată UniCredit eGenius primită, dar comanda #0123 are altă metodă de plată"]);
  });

  test("⚠ comanda EDITATA dupa pornirea platii (alt total) nu se marcheaza; vestea spune totalul de acum", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Suma plătită prin UniCredit eGenius diferă de comanda #0123"]);
    assert.match(String(notificari()[0].message), /a încasat 24,13 lei pentru comanda #0123, dar totalul comenzii este acum 30 lei/);
  });

  test("⚠⚠ banca arata ALTA suma, alta moneda, ori mai mult luat decat am cerut: comanda nu se marcheaza", async () => {
    const cazuri: Array<Parameters<typeof platitaLaBanca>[1]> = [
      { suma: 1999 },
      { suma: null },
      { moneda: "EUR" },
      { moneda: "" },
      { incasat: 3000, autorizat: 3000 },
    ];
    for (const caz of cazuri) {
      lumeNoua();
      seminte();
      const p = await plataPornita();
      banca((a) => platitaLaBanca(a.idPlata, caz));
      const r = await intreaba(p);
      assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza", JSON.stringify(caz));
      assert.equal(proaspata(p).semnal, "suma_banca_diferita", JSON.stringify(caz));
      assert.equal(comanda().payment_status, "unpaid", JSON.stringify(caz));
      assert.deepEqual(titluri(), ["UniCredit eGenius arată altă sumă pentru comanda #0123"]);
    }
    /* La fel o pre-autorizare aprobata pentru alta suma decat cea ceruta. */
    lumeNoua();
    seminte();
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata, { autorizat: 2000 }));
    await intreaba(p);
    assert.equal(proaspata(p).semnal, "suma_banca_diferita");
  });

  test("`amount` ZERO la banca e ingaduit (referinta: zero cand banii nu sunt transferati): banii se judeca din totaluri", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata, { suma: 0 }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ incasarea PARTIALA nu inchide comanda; cand restul e incasat, citirea urmatoare o marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata, {
      status: "PARTIALLY_CAPTURED", autorizat: 2413, incasat: 1000, tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2", suma: 1000 }],
    }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(proaspata(p).semnal, "incasare_partiala");
    assert.equal(proaspata(p).incasat_bani, 1000);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 e încasată doar în parte"]);
    assert.match(String(notificari()[0].message), /^UniCredit eGenius a încasat doar 10 lei din 24,13 lei pentru comanda #0123/);
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2", suma: 1000 }, { tip: "CAPTURE", id: "3", suma: 1413 }] }));
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).incasat_bani, 2413);
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ marcarea comenzii pica (baza): intrebarea cere reluarea, cu o urma critica; citirea urmatoare o marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    lume.baza.cade("orders", "update");
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita", "plata tine minte ca banii au intrat");
    assert.equal(comanda().payment_status, "unpaid");
    assert.ok(lume.jurnal.some((j) => j.action === "finalizeazaPlataComenzii" && j.severity === "critical"));
    const r2 = await intreaba(proaspata(p));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ comanda nu se poate citi (baza): nimic nu se hotaraste pe ghicite; se reia", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    lume.baza.cade("orders", "select");
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), []);
  });

  test("scrierea platii pica (baza): se reia, fara niciun efect", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    lume.baza.cade("egenius_plati", "update");
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "reincearca", mesaj: "baza a cazut" });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("banii care s-au intors", () => {
  test("✅ toti banii platii care a incasat comanda s-au intors (din portalul bancii): comanda devine rambursata, comerciantul afla o data", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 2413, incasat: 2413, intorsSchimbat: true });
    const d = proaspata(p);
    assert.equal(d.stare, "platita");
    assert.equal(d.intors_bani, 2413);
    assert.equal(d.status_banca, "REFUNDED");
    assert.equal(istoric(p).at(-1)!.intors, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(comanda().status, "confirmed");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
    /* A doua citire: nimic nou. */
    const r2 = await intreaba(d);
    assert.equal(r2.fel === "aplicata" && r2.intorsSchimbat, false);
    assert.equal(titluri().length, 1);
  });

  test("o parte din bani: comanda ramane platita, comerciantul afla; restul intors apoi o face rambursata", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 1000));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.intors, 1000);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123"]);
    banca((a) => rambursata(a.idPlata, 2413, { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 1000 }, { tip: "REFUND", id: "portal-2", suma: 1413 }] }));
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123", "Comanda #0123 a fost rambursata"]);
  });

  test("⚠ o rambursare INCA IN CURS: „nu stim cat” (comerciantul afla, comanda nu se misca); cand se incheie, comanda devine rambursata", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => cuRambursareInCurs(a.idPlata));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: null, incasat: 2413, intorsSchimbat: true });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(istoric(p).at(-1)!.intors, "necunoscut");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani"]);
    assert.match(String(notificari()[0].message), /Starea comenzii nu s-a schimbat deocamdată: se marchează rambursată singură dacă banca arată că s-au întors toți banii\.$/);
    /* Inca in curs la citirea urmatoare: nimic nou de spus. */
    await intreaba(proaspata(p));
    assert.equal(titluri().length, 1);
    banca((a) => rambursata(a.idPlata, 2413));
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(titluri().at(-1), "Comanda #0123 a fost rambursata");
  });

  test("alte semne ca se intorc bani fara sa stim cat: cerere de rambursare deschisa, anulare in curs, rambursari reusite pe care totalul nu le cuprinde", async () => {
    const cazuri: Array<Parameters<typeof platitaLaBanca>[1]> = [
      { status: "REFUND_REQUESTED" },
      { tranzactii: [{ tip: "PAYMENT" }, { tip: "VOID_PAYMENT", rezultat: "PENDING" }] },
      { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", suma: 500 }] },
      { rambursat: 500, tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", suma: 500 }, { tip: "REFUND", id: "x2", suma: null }] },
      { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", rezultat: "SUCCESS", cod: "SUBMITTED", suma: 500 }] },
    ];
    for (const caz of cazuri) {
      lumeNoua();
      seminte();
      const p = await plataIncasata();
      banca((a) => platitaLaBanca(a.idPlata, caz));
      const r = await intreaba(p);
      assert.equal(r.fel === "aplicata" && r.intors, null, JSON.stringify(caz));
      assert.equal(comanda().payment_status, "paid", JSON.stringify(caz));
    }
    /* O rambursare anulata apoi (VOID_REFUND reusit) se scade: totalul zero e adevarul. */
    lumeNoua();
    seminte();
    const p = await plataIncasata();
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", suma: 500 }, { tip: "VOID_REFUND", id: "v", suma: 500 }] }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.intors, 0);
    assert.deepEqual(titluri(), []);
  });

  test("⚠ rambursarea inceputa a CAZUT: banca arata limpede zero, deci „nu stim cat” se vindeca si omul afla ca nu s-a intors nimic", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => cuRambursareInCurs(a.idPlata));
    await intreaba(p);
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "FAILURE", cod: "DECLINED" }] }));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.intors, 0);
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani", "Plata UniCredit eGenius a comenzii #0123: nu s-a întors niciun ban"]);
  });

  test("suma intoarsa tinuta minte nu scade niciodata, iar „nu stim cat” nu sterge o suma stiuta", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 1000));
    await intreaba(p);
    banca((a) => rambursata(a.idPlata, 500));
    const r1 = await intreaba(proaspata(p));
    assert.equal(r1.fel === "aplicata" && r1.intors, 1000);
    assert.equal(r1.fel === "aplicata" && r1.intorsSchimbat, false);
    banca((a) => cuRambursareInCurs(a.idPlata));
    const r2 = await intreaba(proaspata(p));
    assert.equal(r2.fel === "aplicata" && r2.intors, 1000);
    assert.equal(proaspata(p).intors_bani, 1000);
    assert.equal(titluri().length, 1);
  });

  test("⚠ incasarea ANULATA la banca (Void): nimic nu mai e luat, banca arata anularea, deci s-au intors toti banii", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => comandaLaBanca(a.idPlata, { status: "CANCELLED", tranzactii: [{ tip: "PAYMENT" }, { tip: "VOID_PAYMENT", id: "2" }] }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.intors, 2413);
    const d = proaspata(p);
    assert.equal(d.stare, "platita");
    assert.equal(d.intors_bani, 2413);
    assert.equal(d.incasat_bani, 2413, "cel mai mare total luat vazut ramane");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("⚠ nimic luat pe o plata platita, FARA anulare vizibila, ori un total luat mai mic decat cel vazut: „nu stim cat”, nu „nimic”", async () => {
    for (const raspuns of [
      (id: string) => comandaLaBanca(id, { status: "CAPTURED", tranzactii: [{ tip: "PAYMENT" }] }),
      (id: string) => platitaLaBanca(id, { incasat: 1000 }),
      (id: string) => comandaLaBanca(id, { status: "CANCELLED", rambursat: 500, tranzactii: [{ tip: "PAYMENT" }, { tip: "VOID_PAYMENT" }] }),
    ]) {
      lumeNoua();
      seminte();
      const p = await plataIncasata();
      banca((a) => raspuns(a.idPlata));
      const r = await intreaba(p);
      assert.equal(r.fel === "aplicata" && r.stare, "platita");
      assert.equal(r.fel === "aplicata" && r.intors, null);
      assert.equal(proaspata(p).incasat_bani, 2413);
      assert.equal(comanda().payment_status, "paid");
      assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani"]);
    }
  });

  test("⚠ banii intorsi ai unei plati IN PLUS nu sunt rambursarea comenzii: starea ei nu se schimba", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: ALTA_PLATA });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().egenius_order_id, ALTA_PLATA);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin UniCredit eGenius", "Plata în plus a comenzii #0123 a fost întoarsă"]);
    assert.match(String(notificari()[1].message), /^UniCredit eGenius a întors 24,13 lei din plata de 24,13 lei a comenzii #0123/);
    assert.match(String(notificari()[1].message), /Era o plată în plus \(comanda e încasată prin altă plată UniCredit eGenius\), deci starea comenzii nu s-a schimbat\.$/);
  });

  test("la fel pe o comanda deja RAMBURSATA prin alta plata eGenius: banii intorsi ai celei in plus se spun tot ca „plata in plus”", async () => {
    seminte({ payment_status: "refunded", status: "confirmed", egenius_order_id: ALTA_PLATA });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin UniCredit eGenius", "Plata în plus a comenzii #0123 a fost întoarsă"]);
  });

  test("banii intorsi ai unei plati pe o comanda marcata platita DE MANA: omul e trimis sa schimbe el starea, daca era chiar plata comenzii", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: null });
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    banca((a) => rambursata(a.idPlata, 2413));
    await intreaba(proaspata(p));
    assert.equal(comanda().payment_status, "paid");
    assert.equal(titluri().at(-1), "Plata nelegată de comanda #0123 a fost întoarsă");
    assert.match(String(notificari().at(-1)!.message), /dacă banii întorși erau chiar plata comenzii, schimbă tu starea plății în „Rambursată”\.$/);
  });

  test("banii intorsi ai unei plati a carei comanda a fost stearsa: se tin minte, fara nicio veste", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.sterge("orders", (r) => r.id === COMANDA);
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(titluri().length, 1);
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(titluri().length, 1);
  });

  test("plata comenzii incasata doar IN PARTE si intoarsa toata (cat s-a luat): comanda devine rambursata, nu „rambursata partial”", async () => {
    seminte({ payment_status: "paid", status: "confirmed" });
    const p = await plataPornita({ stare: "platita", incasat_bani: 2000, autorizat_bani: 2413, status_banca: "PARTIALLY_CAPTURED" });
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { egenius_order_id: p.id });
    banca((a) => platitaLaBanca(a.idPlata, {
      status: "REFUNDED", incasat: 2000, rambursat: 2000,
      tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2", suma: 2000 }, { tip: "REFUND", id: "portal-1", suma: 2000 }],
    }));
    const r = await intreaba(p);
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 2000, incasat: 2000, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("comanda legata de plata, trecuta de mana pe „neplatita”: toti banii intorsi o fac rambursata, iar hotararea se ia pe comanda RECITITA", async () => {
    seminte();
    const p = await plataIncasata();
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { payment_status: "unpaid" });
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(p);
    /* „deja_platita” (comanda recitita e „rambursata” si legata de plata asta), nu „bani_intorsi” pe comanda de dinainte. */
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 2413, incasat: 2413, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("⚠ comanda nu se poate marca rambursata (baza): suma se da inapoi, ca citirea urmatoare sa reia; vestea se spune o singura data", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 2413));
    lume.baza.cadeFunctia("aplica_tranzitia_comenzii");
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, 0, "cresterea nu s-a dat inapoi");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);
    assert.ok(urme("critical").some((u) => /NU s-a putut marca rambursata/.test(u.message)));
    const r2 = await intreaba(proaspata(p));
    assert.equal(r2.fel === "aplicata" && r2.intors, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("⚠ comanda nu se poate citi cand se afla banii intorsi si contestatia: amandoua se dau inapoi si se reiau", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 1000, { extra: { chargeback: { amount: 14.13, currency: "RON" } } }));
    lume.baza.cade("orders", "select");
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(proaspata(p).contestata, false);
    assert.deepEqual(titluri(), []);
    await intreaba(proaspata(p));
    assert.equal(proaspata(p).intors_bani, 1000);
    assert.equal(proaspata(p).contestata, true);
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123", "Contestatie la plata cu cardul"]);
  });

  test("⚠ comanda nu se poate marca rambursata cand se afla deodata si contestatia: amandoua se dau inapoi, iar la reluare se spun amandoua", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 2413, { extra: { chargeback: { amount: 24.13, currency: "RON" } } }));
    lume.baza.cadeFunctia("aplica_tranzitia_comenzii");
    const r = await intreaba(p);
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(proaspata(p).contestata, false, "contestatia a ramas scrisa nespusa: citirea urmatoare n-ar mai spune-o");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);
    await intreaba(proaspata(p));
    assert.deepEqual([proaspata(p).intors_bani, proaspata(p).contestata, comanda().payment_status], [2413, true, "refunded"]);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata", "Contestatie la plata cu cardul"]);
  });

  test("⚠ comanda trecuta pe „rambursata”, apoi recitirea ei pica: numai contestatia se da inapoi; rambursarea spusa nu se mai spune", async () => {
    seminte();
    const p = await plataIncasata();
    const raspuns = rambursata(p.id, 2413, { extra: { chargeback: { amount: 24.13, currency: "RON" } } });
    /* A doua citire a comenzii pica: cea de dupa trecerea ei pe „rambursata” (prima e cea dinaintea vestii). */
    const baza = cuInterogarea(2, () => ({ data: null, error: { message: "baza a cazut" } }), "orders");
    const r = await aplicaCitireaEgenius(baza as never, p, cititaDe(raspuns), "cron");
    assert.deepEqual(r, { fel: "reincearca", mesaj: "baza a cazut" });
    assert.equal(proaspata(p).intors_bani, 2413, "suma deja spusa s-a dat inapoi");
    assert.equal(proaspata(p).contestata, false, "contestatia a ramas scrisa nespusa");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
    const r2 = await aplica(proaspata(p), raspuns);
    assert.equal(r2.fel, "aplicata");
    assert.equal(proaspata(p).contestata, true);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata", "Contestatie la plata cu cardul"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("o plata din care s-au intors bani nu mai marcheaza singura comanda platita", () => {
  for (const [nume, raspuns, intors] of [
    ["toti banii", (id: string) => rambursata(id, 2413), 2413],
    ["o parte din bani", (id: string) => rambursata(id, 1000), 1000],
    ["bani, nu stim cati", (id: string) => cuRambursareInCurs(id), null],
  ] as Array<[string, (id: string) => Record<string, unknown>, number | null]>) {
    test(`⚠⚠ plata nelegata (comanda anulata), din care s-au intors ${nume}: comanda REACTIVATA nu mai e marcata platita`, async () => {
      seminte();
      const p = await plataNelegata({ status: "cancelled" });
      assert.equal(proaspata(p).semnal, "comanda_anulata");
      banca((a) => raspuns(a.idPlata));
      await intreaba(p);
      assert.equal(proaspata(p).intors_bani, intors);
      /* Comerciantul reactiveaza comanda. Fara garda, plata intoarsa ar marca-o platita la prima intrebare. */
      lume.baza.schimba("orders", (r) => r.id === COMANDA, { status: "pending" });
      for (const sursa of ["cron", "panou", "intoarcere", "notificare"] as const) {
        const r = await intreaba(proaspata(p), sursa);
        assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi", sursa);
      }
      assert.equal(comanda().payment_status, "unpaid");
      assert.equal(comanda().egenius_order_id, null);
    });
  }

  test("⚠⚠ banii intorsi se afla in ACEEASI citire care ar marca: plata facuta si intoarsa inainte de prima intrebare nu marcheaza comanda", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => rambursata(a.idPlata, 2413));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata nelegată de comanda #0123 a fost întoarsă"]);
    assert.match(String(notificari()[0].message), /Plata nu fusese legată de comandă \(comanda n-a fost marcată plătită\), deci starea comenzii nu s-a schimbat\.$/);
  });

  test("⚠ la fel o rambursare partiala ori in curs aflata la prima citire", async () => {
    for (const raspuns of [(id: string) => rambursata(id, 1), (id: string) => cuRambursareInCurs(id)]) {
      lumeNoua();
      seminte();
      const p = await plataPornita();
      banca((a) => raspuns(a.idPlata));
      const r = await intreaba(p);
      assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
      assert.equal(comanda().payment_status, "unpaid");
    }
  });

  test("⚠ dupa „nu stim cat”, un zero limpede al bancii ridica piedica: plata marcheaza comanda", async () => {
    seminte();
    const p = await plataPornita();
    banca((a) => cuRambursareInCurs(a.idPlata));
    await intreaba(p);
    assert.equal(comanda().payment_status, "unpaid");
    banca((a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "FAILURE" }] }));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("contestatia", () => {
  test("⚠ plata contestata la banca: comerciantul afla o data, comanda nu se misca, suma e cea spusa de banca", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => platitaLaBanca(a.idPlata, { extra: { chargeback: { amount: 20, currency: "RON" } } }));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "deja_platita");
    assert.equal(proaspata(p).contestata, true);
    assert.equal(istoric(p).at(-1)!.contestatie, true);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Contestatie la plata cu cardul"]);
    assert.match(String(notificari()[0].message), /a contestat plata de 20\.00 RON pentru comanda #0123/);
    assert.match(String(notificari()[0].message), /Raspunde in contul tau UniCredit eGenius/);
    await intreaba(proaspata(p));
    assert.equal(titluri().length, 1);
  });

  test("contestatia fara suma (status DISPUTED, CHARGEBACK_PROCESSED, ori o tranzactie CHARGEBACK): se spune cu suma incasata", async () => {
    const cazuri: Array<Parameters<typeof platitaLaBanca>[1]> = [
      { status: "DISPUTED" },
      { status: "CHARGEBACK_PROCESSED" },
      { tranzactii: [{ tip: "PAYMENT" }, { tip: "CHARGEBACK", id: "cb" }] },
      { extra: { chargeback: { currency: "RON" } } },
    ];
    for (const caz of cazuri) {
      lumeNoua();
      seminte();
      const p = await plataIncasata();
      banca((a) => platitaLaBanca(a.idPlata, caz));
      await intreaba(p);
      assert.equal(proaspata(p).contestata, true, JSON.stringify(caz));
      assert.match(String(notificari()[0].message), /a contestat plata de 24\.13 RON/, JSON.stringify(caz));
    }
  });

  test("o contestatie cu suma zero spusa limpede, ori o tranzactie CHARGEBACK cazuta, nu e contestatie", async () => {
    for (const caz of [{ extra: { chargeback: { amount: 0, currency: "RON" } } }, { tranzactii: [{ tip: "PAYMENT" }, { tip: "CHARGEBACK", rezultat: "FAILURE" }] }] as Array<Parameters<typeof platitaLaBanca>[1]>) {
      lumeNoua();
      seminte();
      const p = await plataIncasata();
      banca((a) => platitaLaBanca(a.idPlata, caz));
      await intreaba(p);
      assert.equal(proaspata(p).contestata, false);
      assert.deepEqual(titluri(), []);
    }
  });

  test("⚠⚠ o plata contestata nu mai marcheaza singura nicio comanda, nici dupa ce comanda redevine potrivita", async () => {
    seminte();
    const p = await plataNelegata({ status: "cancelled" });
    banca((a) => platitaLaBanca(a.idPlata, { status: "DISPUTED" }));
    await intreaba(p);
    assert.equal(proaspata(p).contestata, true);
    lume.baza.schimba("orders", (r) => r.id === COMANDA, { status: "pending" });
    /* Chiar daca banca nu mai pomeneste contestatia: plata o tine minte. */
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(proaspata(p));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("contestatia unei plati a carei comanda a fost stearsa: vestea ei, cu plata de cautat in portal", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.sterge("orders", (r) => r.id === COMANDA);
    banca((a) => platitaLaBanca(a.idPlata, { status: "DISPUTED" }));
    await intreaba(p);
    assert.ok(titluri().includes("Contestație la o plată UniCredit eGenius (comanda #0123, ștearsă din Edinio)"));
    assert.equal(proaspata(p).contestata, true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("intrebarea", () => {
  test("o plata fara sesiune n-a pornit la banca: nu se intreaba", async () => {
    seminte();
    const p = await plataPornita({ stare: "eroare", sesiune_id: null });
    assert.deepEqual(await intreaba(p), { fel: "sarita", mesaj: "plata n-a pornit la banca" });
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ plata pornita cu ALT ID de comerciant, magazin deconectat, date refuzate, parola necitita: sarita, fara nicio cerere", async () => {
    seminte();
    const p = await plataPornita();
    const cazuri: Array<[Record<string, unknown>, RegExp]> = [
      [{ merchant_id: "TESTALTUL02" }, /altui ID de comerciant/],
      [{ merchant_id: "" }, /nu mai are UniCredit eGenius conectat/],
      [{ acces_refuzat_la: "2026-12-07T10:00:00.000Z" }, /a refuzat datele de acces/],
      [{ api_password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, /nu se poate citi/],
      [{ api_password: "" }, /nu se poate citi/],
    ];
    for (const [cfg, mesaj] of cazuri) {
      const r = await intreaba(p, "cron", cfgProaspat(cfg));
      assert.equal(r.fel, "sarita", JSON.stringify(cfg));
      assert.match((r as { mesaj: string }).mesaj, mesaj);
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠⚠ un raspuns despre ALTA plata ori alt comerciant nu e raspunsul nostru: nimic nu se marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    banca(() => platitaLaBanca(ALTA_PLATA));
    const r1 = await intreaba(p);
    assert.deepEqual(r1, { fel: "reincearca", mesaj: "UniCredit eGenius a răspuns despre altă plată ori alt comerciant decât cele întrebate." });
    banca((a) => platitaLaBanca(a.idPlata, { comerciant: "TESTALTUL02" }));
    assert.equal((await intreaba(p)).fel, "reincearca");
    banca((a) => ({ ...platitaLaBanca(a.idPlata), id: undefined }));
    assert.equal((await intreaba(p)).fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("banca tace, raspunde cu eroare de server ori cu ceva necitibil: se reia, nimic nu se schimba si nimic nu se inchide", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    for (const raspuns of [
      () => taceBanca(),
      () => eroareBanca("SERVER_BUSY", { explanation: "busy" }, 503),
      () => eroareBanca("SERVER_FAILED", {}, 500),
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
      () => new Response("nu e json", { status: 200 }),
      () => json([1, 2, 3]),
      () => json({ result: "SUCCESS" }),
    ]) {
      banca(raspuns);
      const r = await intreaba(p, "intoarcere");
      assert.equal(r.fel, "reincearca");
    }
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
  });

  test("banca respinge intrebarea din alte motive decat datele de acces: refuz, fara intrerupator", async () => {
    seminte();
    const p = await plataPornita();
    banca(() => eroareBanca("REQUEST_REJECTED", { explanation: "Rejected" }, 403));
    const r = await intreaba(p);
    assert.equal(r.fel, "refuz");
    assert.equal(r.fel === "refuz" && r.deAcces, false);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(CFG.acces_refuzat_la, "");
    assert.deepEqual(titluri(), []);
  });

  test("⚠⚠ refuzul datelor de acces (HTTP 401) pune intrerupatorul: in baza, pe configurarea din mana, si comerciantul afla o data", async () => {
    seminte();
    const p = await plataPornita();
    const q = await plataPornita();
    banca(() => refuzDeAcces());
    const r = await intreaba(p, "cron");
    assert.deepEqual(r, { fel: "refuz", mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).", deAcces: true });
    assert.ok(CFG.acces_refuzat_la, "configurarea din mana nu e marcata");
    assert.equal(CFG.legatura_verificata, false, "configurarea din mana a ramas „verificata”");
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.equal(cfgInBaza().legatura_verificata, false);
    assert.equal(titluri().length, 1);
    /* Cu aceeasi configurare in mana (cronul o tine pe toata rularea), urmatoarea plata nu se mai intreaba. */
    const r2 = await intreaba(q, "cron");
    assert.equal(r2.fel, "sarita");
    assert.equal(lume.apeluri.length, 1);
    assert.equal(titluri().length, 1);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ notarea refuzului raspunde fara forma asteptata (nici „l-am pus”, nici „era pus”): se socoteste NEPUS, cu urma critica si cu vestea catre comerciant", async () => {
    seminte();
    lume.baza.functie("egenius_noteaza_refuz", () => null);
    const p = await plataPornita();
    banca(() => refuzDeAcces());
    const r = await intreaba(p, "cron");
    assert.equal(r.fel, "refuz");
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.ok(CFG.acces_refuzat_la, "configurarea din mana nu e marcata");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(urme("critical").length, 1);
    assert.match(urme("critical")[0].message, /intrerupatorul NU e pus: raspuns fara forma asteptata$/);
  });

  test("⚠ o intrebare picata NU inseamna „nu s-a intors nimic”: tacerea, un raspuns neinteles, o sarire ori un refuz lasa neatinsa suma intoarsa tinuta minte", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => rambursata(a.idPlata, 1000));
    const r = await intreaba(p);
    assert.deepEqual([r.fel === "aplicata" && r.intors, r.fel === "aplicata" && r.intorsSchimbat], [1000, true]);
    banca(() => taceBanca());
    assert.equal((await intreaba(proaspata(p))).fel, "reincearca");
    banca((a) => comandaLaBanca(a.idPlata, { incasat: null }));
    assert.equal((await intreaba(proaspata(p))).fel, "nelamurita");
    assert.equal((await intreaba(proaspata(p), "cron", cfgProaspat({ merchant_id: "TESTALTUL02" }))).fel, "sarita");
    banca(() => refuzDeAcces());
    assert.deepEqual(await intreaba(proaspata(p)), { fel: "refuz", mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401).", deAcces: true });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).intors_bani, 1000);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("banca nu mai cunoaste o plata pe care o cunostea", () => {
  test("⚠⚠ „necunoscuta” pentru o plata PLATITA ori pre-autorizata: nu se atinge nimic, urma critica; banii nu se pierd", async () => {
    seminte();
    const p = await plataIncasata();
    banca(() => necunoscutaLaBanca());
    const r = await intreaba(p, "cron");
    assert.deepEqual(r, { fel: "nelamurita", mesaj: "banca nu mai cunoaste o plata despre care ne-a mai raspuns" });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(urme("critical").length, 1);
    assert.deepEqual(titluri(), []);
  });

  test("⚠ „necunoscuta” pentru o plata despre care banca a mai spus ceva (in curs, un refuz, o stare): nu se inchide", async () => {
    seminte();
    for (const stiut of [{ stare: "in_curs" }, { status_banca: "FAILED" }, { cod_refuz: "DECLINED" }, { stare: "respinsa" }, { stare: "expirata", incasat_bani: 0, autorizat_bani: 2413 }] as Array<Partial<RandPlata>>) {
      const p = await plataPornita({ ...stiut, created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
      banca(() => necunoscutaLaBanca());
      const r = await intreaba(p, "intoarcere");
      assert.equal(r.fel, "nelamurita", JSON.stringify(stiut));
      assert.equal(proaspata(p).stare, stiut.stare ?? "trimisa");
      assert.equal(proaspata(p).updated_at, p.updated_at);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("un raspuns al bancii poate fi mai vechi decat randul peste care ajunge", () => {
  /** Cat „asteptam” noi raspunsul bancii, alt cititor (notificarea) isi aplica raspunsul lui, mai nou. */
  const intreTimp = (p: RandPlata, alCeluilalt: unknown, alNostru: () => Record<string, unknown> | Response) => {
    let facut = false;
    lume.peBanca = async (a) => {
      if (a.fel !== "intrebare") throw new Error("apel neasteptat");
      if (!facut) {
        facut = true;
        const r = await aplica(proaspata(p), alCeluilalt, "notificare");
        assert.equal(r.fel, "aplicata");
      }
      const raspuns = alNostru();
      return raspuns instanceof Response ? raspuns : json(raspuns);
    };
  };
  /** Cat „asteptam” noi raspunsul bancii, altcineva scrie pe rand NUMAI `aflat` (un singur lucru, ca sa se vada ca el conteaza). */
  const scrisIntreTimp = (p: RandPlata, aflat: Partial<RandPlata>, alNostru: (id: string) => Record<string, unknown> | Response) => {
    let facut = false;
    lume.peBanca = async (a) => {
      if (a.fel !== "intrebare") throw new Error("apel neasteptat");
      if (!facut) {
        facut = true;
        await schimbaPlata(p, aflat);
      }
      const raspuns = alNostru(a.idPlata);
      return raspuns instanceof Response ? raspuns : json(raspuns);
    };
  };

  test("⚠⚠ raspunsul nostru „fara niciun ban” ajunge DUPA ce alt cititor a scris plata platita: nu se aplica; banii nu par intorsi", async () => {
    for (const alNostru of [() => necunoscutaLaBanca(), () => comandaLaBanca("x", {}), () => inCursLaBanca("x")]) {
      lumeNoua();
      seminte();
      const p = await plataPornita();
      intreTimp(p, platitaLaBanca(p.id), () => {
        const r = alNostru();
        return r instanceof Response ? r : { ...r, id: p.id };
      });
      const r = await intreaba(p, "intoarcere");
      assert.deepEqual(r, { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
      const d = proaspata(p);
      assert.equal(d.stare, "platita");
      assert.equal(d.intors_bani, 0, "un raspuns vechi a facut banii sa para intorsi");
      assert.equal(comanda().payment_status, "paid");
      assert.deepEqual(titluri(), [], "comerciantul a primit o veste neadevarata");
      /* Un raspuns intarziat nu e o contrazicere a bancii: nicio alarma in jurnal. */
      assert.deepEqual(urme(), []);
    }
  });

  test("raspunsul nostru arata aceiasi bani pe care i-a aflat celalalt: se aplica peste, fara nimic dublat", async () => {
    seminte();
    const p = await plataPornita();
    intreTimp(p, platitaLaBanca(p.id), () => platitaLaBanca(p.id));
    const r = await intreaba(p, "intoarcere");
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 0, incasat: 2413, intorsSchimbat: false });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(istoric(p).filter((i) => i.stare === "platita").length, 1);
  });

  test("⚠ raspunsul nostru arata MAI PUTINI bani intorsi decat a aflat celalalt: nu se aplica; cu aceeasi suma se aplica, fara a doua veste", async () => {
    seminte();
    const p = await plataIncasata();
    intreTimp(p, rambursata(p.id, 1000), () => platitaLaBanca(p.id));
    assert.deepEqual(await intreaba(p), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).intors_bani, 1000);
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123"]);

    const tinut = proaspata(p);
    intreTimp(tinut, rambursata(p.id, 2413), () => rambursata(p.id, 2413));
    const r = await intreaba(tinut);
    assert.equal(r.fel === "aplicata" && r.intors, 2413);
    assert.equal(r.fel === "aplicata" && r.intorsSchimbat, false);
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123", "Comanda #0123 a fost rambursata"]);
  });

  test("⚠ celalalt a aflat „nu stim cat s-a intors” (rambursare in curs); zeroul nostru limpede, poate mai vechi, nu il sterge", async () => {
    seminte();
    const p = await plataIncasata();
    intreTimp(p, cuRambursareInCurs(p.id), () => platitaLaBanca(p.id));
    assert.deepEqual(await intreaba(p), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).intors_bani, null);
    assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani"]);
  });

  test("⚠ randul tinea deja „nu stim cat” si a aflat altceva intre timp: nici atunci o suma limpede de-a noastra nu se aplica", async () => {
    seminte();
    const p = await plataIncasata();
    banca((a) => cuRambursareInCurs(a.idPlata));
    await intreaba(p);
    const tinut = proaspata(p);
    assert.equal(tinut.intors_bani, null);
    /* Celalalt vede tot rambursarea in curs, dar si o stare noua a comenzii la banca. */
    intreTimp(tinut, { ...cuRambursareInCurs(p.id), status: "REFUND_REQUESTED" }, () => platitaLaBanca(p.id));
    assert.deepEqual(await intreaba(tinut), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(titluri().filter((t) => /nu s-a întors niciun ban/.test(t)).length, 0);
  });

  test("raspunsul nostru arata bani pe care randul nu-i stie inca (celalalt aflase doar un refuz): se aplica", async () => {
    seminte();
    const p = await plataPornita();
    intreTimp(p, respinsaLaBanca(p.id), () => platitaLaBanca(p.id));
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("intre timp s-a scris doar un SEMN (notificarea a sosit, pagina a spus „reusit”): raspunsul nostru se aplica", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = async (a) => {
      await noteazaNotificareaEgenius(lume.baza as never, proaspata(p), { idNotificare: "n-1", incercare: "1" });
      await noteazaIntoarcereaEgenius(lume.baza as never, proaspata(p), { indicator: indicator(1), semnal: null, cauza: null });
      return json(platitaLaBanca(a.idPlata));
    };
    const r = await intreaba(p);
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    /* Notificarea a sosit CAT asteptam raspunsul: poate vorbi despre ceva ce raspunsul nu cuprinde, deci ramane de intrebat. */
    assert.ok(proaspata(p).notificata_la, "semnul notificarii a fost sters de o citire inceputa inaintea lui");
    assert.ok(proaspata(p).succes_pagina_la);
  });

  test("⚠ oricare dintre lucrurile aflate de la banca (starea, banii luati, banii blocati, banii intorsi, starea de la banca, codul de refuz), schimbat SINGUR intre timp, opreste un raspuns fara bani", async () => {
    const aflate: Array<[string, Partial<RandPlata>]> = [
      ["starea", { stare: "in_curs" }],
      ["banii luati", { incasat_bani: 2413 }],
      ["banii blocati", { autorizat_bani: 2413 }],
      ["banii intorsi", { intors_bani: null }],
      ["starea de la banca", { status_banca: "AUTHENTICATION_INITIATED" }],
      ["codul de refuz", { cod_refuz: "DECLINED" }],
    ];
    for (const [nume, aflat] of aflate) {
      for (const alNostru of [() => necunoscutaLaBanca(), (id: string) => comandaLaBanca(id, {})]) {
        lumeNoua();
        seminte();
        const p = await plataPornita();
        scrisIntreTimp(p, aflat, alNostru);
        assert.deepEqual(await intreaba(p, "cron"), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI }, nume);
        assert.equal(proaspata(p).stare, aflat.stare ?? "trimisa", nume);
        assert.equal(istoric(p).length, 1, nume);
        assert.deepEqual(titluri(), [], nume);
        assert.deepEqual(urme(), [], nume);
      }
    }
  });

  test("intre timp s-a scris doar un semn, iar raspunsul nostru e FARA bani (ceva in curs, un card refuzat, nimic incercat): se aplica si el", async () => {
    const cazuri: Array<[(id: string) => Response, string, string | null]> = [
      [(id) => json(inCursLaBanca(id)), "in_curs", null],
      [(id) => json(respinsaLaBanca(id)), "trimisa", "DECLINED"],
      [() => necunoscutaLaBanca(), "trimisa", null],
    ];
    for (const [alNostru, stare, cod] of cazuri) {
      lumeNoua();
      seminte();
      const p = await plataPornita();
      lume.peBanca = async (a) => {
        await noteazaNotificareaEgenius(lume.baza as never, proaspata(p), { idNotificare: "n-1", incercare: "1" });
        return alNostru(a.idPlata);
      };
      const r = await intreaba(p);
      assert.equal(r.fel === "aplicata" && r.stare, stare);
      assert.equal(proaspata(p).stare, stare);
      assert.equal(proaspata(p).cod_refuz, cod);
      assert.ok(proaspata(p).notificata_la, "semnul sosit cat asteptam raspunsul a fost sters");
    }
  });

  test("⚠ raspunsul nostru „fara niciun ban” ajunge dupa ce alt cititor a scris plata PRE-AUTORIZATA: nu se aplica si nu da alarma ca pre-autorizarea a disparut", async () => {
    seminte();
    const p = await plataPornita();
    intreTimp(p, preautorizataLaBanca(p.id), () => comandaLaBanca(p.id, { status: "FAILED" }));
    assert.deepEqual(await intreaba(p, "intoarcere"), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(proaspata(p).autorizat_bani, 2413);
    assert.deepEqual(urme(), [], "un raspuns intarziat a fost luat drept o contrazicere a bancii");
  });

  test("⚠ raspunsul nostru arata MAI PUTINI bani luati decat a aflat celalalt (o incasare in parte, mai veche): nu se aplica; banii nu par intorsi", async () => {
    seminte();
    const p = await plataPornita();
    intreTimp(p, platitaLaBanca(p.id), () => platitaLaBanca(p.id, { status: "PARTIALLY_CAPTURED", incasat: 1000 }));
    assert.deepEqual(await intreaba(p, "intoarcere"), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    const d = proaspata(p);
    assert.equal(d.incasat_bani, 2413);
    assert.equal(d.intors_bani, 0, "un raspuns vechi a facut banii sa para intorsi");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), [], "comerciantul a primit o veste neadevarata");
  });

  test("randul scris „platita” de altcineva FARA totalul luat (un rand scris de mana): raspunsul nostru „doar bani blocati” tot nu se aplica", async () => {
    seminte();
    const p = await plataPornita();
    scrisIntreTimp(p, { stare: "platita" }, (id) => preautorizataLaBanca(id));
    assert.deepEqual(await intreaba(p), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).intors_bani, 0);
    assert.deepEqual(titluri(), []);
  });

  test("⚠ „necunoscuta” sosita dupa ce alt cititor a aflat ceva FARA sa schimbe starea (un card refuzat): randul nu se inchide „dupa timp” peste ce a aflat el", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    scrisIntreTimp(p, { status_banca: "FAILED", cod_refuz: "DECLINED" }, () => necunoscutaLaBanca());
    assert.deepEqual(await intreaba(p, "cron"), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(proaspata(p).cod_refuz, "DECLINED");
    assert.deepEqual(urme(), []);
  });

  test("randul se schimba la fiecare incercare (fara sa afle nimic): dupa trei, se reia mai tarziu, fara niciun efect", async () => {
    seminte();
    const p = await plataPornita();
    const adevarata = lume.baza;
    const cuCiocniri = new Proxy(adevarata, {
      get(tinta, cheie) {
        if (cheie === "from") {
          return (tabel: string) => {
            /* Inaintea fiecarei interogari pe plati, altcineva atinge randul (ii muta `updated_at`). */
            if (tabel === "egenius_plati") tinta.executa(tinta.from("egenius_plati").update({ notificata_la: new Date().toISOString() }).eq("id", p.id));
            return tinta.from(tabel);
          };
        }
        const v = Reflect.get(tinta, cheie, tinta) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(tinta) : v;
      },
    });
    const r = await aplicaCitireaEgenius(cuCiocniri as never, p, cititaDe(platitaLaBanca(p.id)), "cron");
    assert.deepEqual(r, { fel: "reincearca", mesaj: "plata s-a schimbat de trei ori in timpul aplicarii" });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ „necunoscuta” sosita dupa ce alt cititor a scris plata platita: nu e o contrazicere, se reia in liniste", async () => {
    seminte();
    const p = await plataPornita();
    intreTimp(p, platitaLaBanca(p.id), () => necunoscutaLaBanca());
    assert.deepEqual(await intreaba(p, "cron"), { fel: "reincearca", mesaj: RASPUNS_MAI_VECHI });
    assert.deepEqual(urme(), []);
    assert.equal(proaspata(p).stare, "platita");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("semnele: intoarcerea clientului si notificarea bancii", () => {
  const intors = (p: RandPlata, x: Partial<{ indicator: string | null; semnal: "eroare" | "renuntare" | "timp" | null; cauza: string | null }> = {}) =>
    noteazaIntoarcereaEgenius(lume.baza as never, p, { indicator: null, semnal: null, cauza: null, ...x });

  test("✅ `resultIndicator` egal cu cel pastrat: se tine minte ca pagina bancii a spus „reusit”; NU marcheaza nimic", async () => {
    seminte();
    const p = await plataPornita();
    const inainte = Date.now();
    const d = await intors(p, { indicator: indicator(1) });
    assert.ok(d.succes_pagina_la);
    assert.ok(Date.parse(d.succes_pagina_la!) >= inainte);
    assert.equal(proaspata(p).succes_pagina_la, d.succes_pagina_la);
    assert.deepEqual({ fel: istoric(p).at(-1)!.fel, semnal: istoric(p).at(-1)!.semnal }, { fel: "pagina", semnal: "reusit" });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(lume.apeluri.length, 0);
    /* A doua intoarcere cu acelasi semn nu mai scrie nimic si nici nu mai intreaba baza. */
    const panaAcum = lume.baza.jurnal.length;
    const d2 = await intors(d, { indicator: indicator(1) });
    assert.equal(d2.succes_pagina_la, d.succes_pagina_la);
    assert.equal(istoric(p).length, 2);
    assert.deepEqual(lume.baza.jurnal.slice(panaAcum), [], "a doua intoarcere a mai atins baza");
    /* Semnul e pus deja: un semnal al paginii sosit la o intoarcere de dupa intra in istoric, nu se pierde in spatele lui. */
    await intors(d2, { indicator: indicator(1), semnal: "renuntare" });
    assert.deepEqual({ fel: istoric(p).at(-1)!.fel, semnal: istoric(p).at(-1)!.semnal }, { fel: "pagina", semnal: "renuntare" });
    assert.equal(proaspata(p).succes_pagina_la, d.succes_pagina_la);
  });

  test("⚠ un indicator gresit, lipsa, prea lung, ori pe o plata fara indicator pastrat: niciun semn", async () => {
    seminte();
    const p = await plataPornita();
    for (const ind of [null, "", "altceva", indicator(2), `${indicator(1)}x`, indicator(1).toUpperCase(), "x".repeat(129)]) {
      const d = await intors(proaspata(p), { indicator: ind });
      assert.equal(d.succes_pagina_la, null, String(ind));
    }
    const faraIndicator = await plataPornita({ indicator_succes: null });
    for (const ind of [null, "", "orice"]) {
      assert.equal((await intors(faraIndicator, { indicator: ind })).succes_pagina_la, null);
    }
    assert.equal(proaspata(p).succes_pagina_la, null);
    assert.equal(istoric(p).length, 1);
  });

  test("semnalul paginii-punte intra numai in istoric; eroarea bibliotecii bancii lasa si o urma, cu o cauza doar daca are forma asteptata", async () => {
    seminte();
    const p = await plataPornita();
    let d = await intors(p, { semnal: "renuntare" });
    assert.deepEqual({ fel: istoric(p).at(-1)!.fel, semnal: istoric(p).at(-1)!.semnal }, { fel: "pagina", semnal: "renuntare" });
    assert.deepEqual(urme(), []);
    d = await intors(d, { semnal: "timp" });
    assert.equal(istoric(p).at(-1)!.semnal, "timp");
    d = await intors(d, { semnal: "eroare", cauza: "SESSION_INVALID" });
    assert.equal(istoric(p).at(-1)!.cauza, "SESSION_INVALID");
    assert.equal(urme("error").length, 1);
    assert.equal(urme("error")[0].action, "egenius/punte");
    assert.match(urme("error")[0].message, /a raportat o eroare pe pagina-punte \(SESSION_INVALID\)/);
    await intors(d, { semnal: "eroare", cauza: "<script>alert(1)</script>" });
    assert.equal("cauza" in istoric(p).at(-1)!, false);
    assert.equal(urme("error").length, 2);
    assert.ok(!urme("error")[1].message.includes("script"));
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).succes_pagina_la, null);
  });

  test("indicatorul bun bate semnalul din adresa: se tine minte „reusit”, nu ce a scris cineva in adresa", async () => {
    seminte();
    const p = await plataPornita();
    const d = await intors(p, { indicator: indicator(1), semnal: "renuntare" });
    assert.ok(d.succes_pagina_la);
    assert.equal(istoric(p).at(-1)!.semnal, "reusit");
  });

  test("randul s-a miscat intre timp: semnul „reusit” se pune oricum, fara sa calce istoricul scris de altcineva", async () => {
    seminte();
    const p = await plataPornita();
    await schimbaPlata(p, { istoric: [...(p.istoric as unknown[]), { la: "x", fel: "cron", stare: "trimisa", status: "FAILED" }] as never, status_banca: "FAILED" });
    const d = await intors(p, { indicator: indicator(1) });
    assert.ok(d.succes_pagina_la);
    assert.equal(d.status_banca, "FAILED", "s-a intors randul proaspat");
    assert.equal(istoric(p).length, 2);
    assert.equal(istoric(p).at(-1)!.fel, "cron");
  });

  test("randul s-a miscat intre timp: semnalul paginii NU se mai scrie, ca sa nu calce istoricul scris de altcineva", async () => {
    seminte();
    const p = await plataPornita();
    await schimbaPlata(p, { istoric: [...(p.istoric as unknown[]), { la: "x", fel: "cron", stare: "trimisa", status: "FAILED" }] as never, status_banca: "FAILED" });
    const d = await intors(p, { semnal: "renuntare" });
    assert.equal(d.updated_at, p.updated_at, "s-a intors alt rand decat cel din mana");
    assert.equal(istoric(p).length, 2);
    assert.equal(istoric(p).at(-1)!.fel, "cron");
  });

  test("baza nu raspunde la intoarcere: randul din mana pleaca mai departe MARCAT (directia prudenta)", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.cade("egenius_plati", "update", "baza a cazut", 2);
    lume.baza.cade("egenius_plati", "select");
    const d = await intors(p, { indicator: indicator(1) });
    assert.ok(d.succes_pagina_la);
    assert.equal(proaspata(p).succes_pagina_la, null);
  });

  test("notificarea bancii: se pune semnul ca plata e de intrebat; din ea nu se crede nimic", async () => {
    seminte();
    const p = await plataPornita();
    const d = await noteazaNotificareaEgenius(lume.baza as never, p, { idNotificare: "a1b2c3-44", incercare: "2" });
    assert.ok(d?.notificata_la);
    assert.deepEqual({ fel: istoric(p).at(-1)!.fel, id: istoric(p).at(-1)!.id, incercare: istoric(p).at(-1)!.incercare }, { fel: "notificare", id: "a1b2c3-44", incercare: 2 });
    assert.equal(proaspata(p).stare, "trimisa");
    /* Antete fara forma asteptata nu ajung in istoric. */
    const d2 = await noteazaNotificareaEgenius(lume.baza as never, d!, { idNotificare: "<b>x</b>", incercare: "doi" });
    assert.ok(d2?.notificata_la);
    assert.equal("id" in istoric(p).at(-1)!, false);
    assert.equal("incercare" in istoric(p).at(-1)!, false);
    /* Randul din mana e vechi: semnul se pune oricum (fara istoric). */
    const lungime = istoric(p).length;
    const d3 = await noteazaNotificareaEgenius(lume.baza as never, p, { idNotificare: "n3", incercare: null });
    assert.ok(d3?.notificata_la);
    assert.equal(istoric(p).length, lungime);
  });

  test("⚠ notificarea nu se poate nota (baza): `null`, ca ruta sa raspunda cu eroare si banca sa o trimita din nou", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.cade("egenius_plati", "update", "baza a cazut", 2);
    assert.equal(await noteazaNotificareaEgenius(lume.baza as never, p, { idNotificare: "n1", incercare: "1" }), null);
    assert.equal(proaspata(p).notificata_la, null);
  });

  test("semnul notificarii il sterge prima citire APLICATA inceputa dupa el; un raspuns neinteles ori o tacere il lasa", async () => {
    seminte();
    const p = await plataPornita();
    const cuSemn = (await noteazaNotificareaEgenius(lume.baza as never, p, { idNotificare: "n1", incercare: "1" }))!;
    banca((a) => comandaLaBanca(a.idPlata, { incasat: null }));
    assert.equal((await intreaba(cuSemn, "notificare")).fel, "nelamurita");
    assert.ok(proaspata(p).notificata_la);
    banca(() => taceBanca());
    assert.equal((await intreaba(cuSemn, "notificare")).fel, "reincearca");
    assert.ok(proaspata(p).notificata_la);
    banca(() => necunoscutaLaBanca());
    assert.equal((await intreaba(cuSemn, "notificare")).fel, "aplicata");
    assert.equal(proaspata(p).notificata_la, null);

    const q = await plataPornita();
    const qCuSemn = (await noteazaNotificareaEgenius(lume.baza as never, q, { idNotificare: "n2", incercare: "1" }))!;
    banca((a) => platitaLaBanca(a.idPlata));
    await intreaba(qCuSemn, "notificare");
    assert.equal(proaspata(q).notificata_la, null);
    assert.equal(istoric(q).at(-1)!.fel, "notificare");
    assert.equal(istoric(q).at(-1)!.stare, "platita");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pagina bancii a spus „reusit”, iar banca nu arata niciun ban", () => {
  test("⚠⚠ cat tine semnul, randul NU se inchide: nici la intoarcerea clientului, nici dupa timpul paginii, nici la un card refuzat", async () => {
    seminte();
    for (const raspuns of [() => necunoscutaLaBanca(), (id: string) => comandaLaBanca(id, {}), (id: string) => respinsaLaBanca(id)]) {
      const p = await plataPornita({ succes_pagina_la: peste(-2 * MIN), created_at: peste(-70 * MIN), valabila_pana: peste(-40 * MIN) });
      banca((a) => raspuns(a.idPlata));
      for (const sursa of ["intoarcere", "cron"] as const) {
        const r = await intreaba(proaspata(p), sursa);
        assert.equal(r.fel === "aplicata" && r.stare, "trimisa");
      }
      assert.equal(proaspata(p).stare, "trimisa");
      assert.equal(proaspata(p).motiv, null);
    }
    assert.deepEqual(titluri(), []);
  });

  test("⚠ la un sfert de ora dupa „reusit” fara bani: comerciantul afla o data, cu ce are de facut, si se scrie o urma critica", async () => {
    seminte();
    const p = await plataPornita({ succes_pagina_la: peste(-16 * MIN), created_at: peste(-20 * MIN) });
    banca(() => necunoscutaLaBanca());
    await intreaba(p, "cron");
    assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 trebuie verificată de tine"]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /^Pagina de plată UniCredit eGenius i-a arătat clientului că plata de 24,13 lei a comenzii #0123 a reușit, dar banca nu ne arată încă niciun ban pentru ea\./);
    assert.ok(mesaj.includes(`Order ID ${p.id}`));
    assert.match(mesaj, /în acest timp clientul nu poate porni altă plată pentru comandă\.$/);
    assert.equal(proaspata(p).semnal, "succes_fara_bani");
    assert.equal(urme("critical").length, 1);
    assert.equal(urme("critical")[0].action, "egenius-reconciliere");
    await intreaba(proaspata(p), "cron");
    await intreaba(proaspata(p), "intoarcere");
    assert.equal(titluri().length, 1);
    assert.equal(urme("critical").length, 1);
  });

  test("⚠ la fel cand banca CUNOASTE comanda si nu arata niciun ban (nicio tranzactie, ori un card refuzat): alarma se da si pe drumul citirii", async () => {
    for (const raspuns of [(id: string) => comandaLaBanca(id, {}), (id: string) => respinsaLaBanca(id)]) {
      lumeNoua();
      seminte();
      const p = await plataPornita({ succes_pagina_la: peste(-16 * MIN), created_at: peste(-20 * MIN) });
      banca((a) => raspuns(a.idPlata));
      const r = await intreaba(p, "cron");
      assert.equal(r.fel === "aplicata" && r.stare, "trimisa");
      assert.deepEqual(titluri(), ["Plata UniCredit eGenius a comenzii #0123 trebuie verificată de tine"]);
      assert.equal(proaspata(p).semnal, "succes_fara_bani");
      assert.equal(urme("critical").length, 1);
      assert.match(urme("critical")[0].message, /^pagina bancii a spus «reusit», dar UniCredit eGenius nu arata niciun ban pentru plata/);
      await intreaba(proaspata(p), "cron");
      assert.equal(titluri().length, 1);
      assert.equal(urme("critical").length, 1);
    }
  });

  test("⚠ doua citiri deodata dau alarma O SINGURA DATA: cea care nu apuca sa o revendice nu mai spune nimic", async () => {
    seminte();
    const p = await plataPornita({ succes_pagina_la: peste(-16 * MIN), created_at: peste(-20 * MIN) });
    banca(() => necunoscutaLaBanca());
    /* Cealalta citire isi revendica alarma chiar inaintea revendicarii noastre (a doua interogare pe plati; prima e scrierea starii). */
    const baza = cuInainteDe(2, () => lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { semnal: "succes_fara_bani" }));
    const r = await intreabaSiAplicaEgenius(baza as never, CFG, p, "cron");
    assert.equal(r.fel, "aplicata");
    assert.deepEqual(titluri(), [], "alarma s-a dat fara sa fi fost revendicata");
    assert.deepEqual(urme(), []);
  });

  test("✅ banii apar dupa alarma: comanda se marcheaza, iar alarma se stinge de pe plata", async () => {
    seminte();
    const p = await plataPornita({ succes_pagina_la: peste(-16 * MIN), created_at: peste(-20 * MIN) });
    banca(() => necunoscutaLaBanca());
    await intreaba(p, "cron");
    assert.equal(proaspata(p).semnal, "succes_fara_bani");
    banca((a) => platitaLaBanca(a.idPlata));
    const r = await intreaba(proaspata(p), "cron");
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(proaspata(p).semnal, null);
    assert.equal(comanda().payment_status, "paid");
  });

  test("dupa o zi semnul nu mai tine: randul fara bani se inchide ca oricare altul", async () => {
    seminte();
    const p = await plataPornita({ succes_pagina_la: peste(-25 * ORA), created_at: peste(-26 * ORA), valabila_pana: peste(-25.5 * ORA), semnal: "succes_fara_bani" });
    banca(() => necunoscutaLaBanca());
    const r = await intreaba(p, "cron");
    assert.equal(r.fel === "aplicata" && r.stare, "expirata");
    assert.deepEqual(titluri(), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("regulile de timp si de bani, luate singure", () => {
  const ACUM = Date.parse("2027-03-03T10:00:00.000Z");
  const la = (minute: number) => new Date(ACUM + minute * MIN).toISOString();

  test("pagina bancii se mai poate deschide numai cu o sesiune si cu mai mult de cinci minute ramase", () => {
    const cu = (x: Partial<Pick<RandPlata, "sesiune_id" | "valabila_pana">>) => ({ sesiune_id: sesiune(1), valabila_pana: la(20), ...x });
    assert.equal(paginaBanciiSePoateDeschide(cu({}), ACUM), true);
    assert.equal(paginaBanciiSePoateDeschide(cu({ valabila_pana: la(6) }), ACUM), true);
    assert.equal(paginaBanciiSePoateDeschide(cu({ valabila_pana: la(5) }), ACUM), false);
    assert.equal(paginaBanciiSePoateDeschide(cu({ valabila_pana: la(-1) }), ACUM), false);
    assert.equal(paginaBanciiSePoateDeschide(cu({ valabila_pana: null }), ACUM), false);
    /* O plata fara sesiune n-a pornit la banca: nu are ce pagina deschide, oricat timp i-ar mai ramane. */
    assert.equal(paginaBanciiSePoateDeschide(cu({ sesiune_id: null }), ACUM), false);
    assert.equal(paginaBanciiSePoateDeschide(cu({ sesiune_id: "" }), ACUM), false);
  });

  test("paginii ii trece timpul la o ORA de la pornire, nu la capatul celor 30 de minute in care o mai deschidem noi", () => {
    const pornita = (acumMinute: number) => ({ created_at: la(-acumMinute), valabila_pana: la(30 - acumMinute) });
    for (const [minute, moarta] of [[1, false], [29, false], [31, false], [59, false], [60, false], [61, true], [600, true]] as Array<[number, boolean]>) {
      assert.equal(sesiuneaAMurit(pornita(minute), ACUM), moarta, `pornita acum ${minute} minute`);
    }
    /* Fara `valabila_pana`: se socoteste de la scrierea randului, cu aceeasi ora intreaga. */
    const faraTermen = (acumMinute: number) => ({ created_at: la(-acumMinute), valabila_pana: null });
    for (const [minute, moarta] of [[1, false], [31, false], [59, false], [61, true]] as Array<[number, boolean]>) {
      assert.equal(sesiuneaAMurit(faraTermen(minute), ACUM), moarta, `scrisa acum ${minute} minute, fara termen`);
    }
    /* O data necitibila nu inchide nimic. */
    assert.equal(sesiuneaAMurit({ created_at: "nu e o data", valabila_pana: null }, ACUM), false);
  });

  test("„intoarsa toata” e numai o plata PLATITA din care s-au intors toti banii luati", () => {
    const plata = (x: Partial<Pick<RandPlata, "stare" | "suma_bani" | "incasat_bani" | "intors_bani">> = {}) =>
      ({ stare: "platita", suma_bani: 2413, incasat_bani: 2413, intors_bani: 2413, ...x });
    assert.equal(intoarsaToata(plata()), true);
    assert.equal(intoarsaToata(plata({ intors_bani: 2412 })), false);
    assert.equal(intoarsaToata(plata({ intors_bani: 0 })), false);
    assert.equal(intoarsaToata(plata({ intors_bani: null })), false, "„nu stim cat” nu e „toti”");
    /* Incasata doar in parte: „toti” inseamna cat s-a LUAT. Fara total luat tinut minte: fata de suma ceruta. */
    assert.equal(intoarsaToata(plata({ incasat_bani: 1000, intors_bani: 1000 })), true);
    assert.equal(intoarsaToata(plata({ incasat_bani: null, intors_bani: 2412 })), false);
    assert.equal(intoarsaToata(plata({ incasat_bani: null, intors_bani: 2413 })), true);
    /* O plata care nu e platita nu are ce „intoarce”, orice sume ar purta randul. */
    for (const stare of ["trimisa", "in_curs", "preautorizata", "respinsa", "expirata", "eroare"]) {
      assert.equal(intoarsaToata(plata({ stare })), false, stare);
    }
  });

  test("`resultIndicator` se compara intreg; unul mai lung de 128 de caractere nu se compara deloc", () => {
    assert.equal(indicatorulSePotriveste("abc12345", "abc12345"), true);
    assert.equal(indicatorulSePotriveste("abc12345", "abc12346"), false);
    assert.equal(indicatorulSePotriveste("abc12345", "abc1234"), false);
    assert.equal(indicatorulSePotriveste("abc12345", "abc123456"), false);
    assert.equal(indicatorulSePotriveste(null, "abc12345"), false);
    assert.equal(indicatorulSePotriveste("abc12345", null), false);
    assert.equal(indicatorulSePotriveste("", ""), false);
    assert.equal(indicatorulSePotriveste("x".repeat(128), "x".repeat(128)), true);
    assert.equal(indicatorulSePotriveste("x".repeat(129), "x".repeat(129)), false);
  });

  test("inchiderea unei plati deschise atinge randul numai daca mai e in starea citita, si spune daca l-a inchis", async () => {
    seminte();
    const tinut = await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, istoric: [] });
    /* Intre timp pornirea aceea a terminat: randul e „trimisa”, cu sesiune. */
    await schimbaPlata(tinut, { stare: "trimisa", sesiune_id: sesiune(7) });
    assert.equal(await inchidePlataDeschisaEgenius(lume.baza as never, tinut, "eroare", "motiv de proba"), false);
    assert.equal(proaspata(tinut).stare, "trimisa");
    assert.equal(proaspata(tinut).motiv, null);
    assert.equal(istoric(tinut).length, 0);
    /* Pe randul neschimbat: il inchide, cu motivul si cu urma in istoric. */
    assert.equal(await inchidePlataDeschisaEgenius(lume.baza as never, proaspata(tinut), "expirata", "motiv de proba"), true);
    const d = proaspata(tinut);
    assert.deepEqual([d.stare, d.motiv], ["expirata", "motiv de proba"]);
    assert.deepEqual({ fel: istoric(tinut).at(-1)!.fel, stare: istoric(tinut).at(-1)!.stare }, { fel: "inchisa", stare: "expirata" });
    /* Baza nu raspunde: „nu l-am inchis”. */
    const alta = await plataPornita();
    lume.baza.cade("egenius_plati", "update");
    assert.equal(await inchidePlataDeschisaEgenius(lume.baza as never, alta, "expirata", "motiv de proba"), false);
    assert.equal(proaspata(alta).stare, "trimisa");
  });
});
