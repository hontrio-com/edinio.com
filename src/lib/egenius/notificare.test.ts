import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  CFG_BRUT, MAGAZIN, SECRET_NOTIFICARI,
  comanda, cuInainteDe, cuInterogarea, inchideLumea, istoric, laIntrebare, lume, lumeNoua, plataPornita, platitaLaBanca, proaspata,
  seminte, taceBanca, urme,
} from "./lumea-de-proba";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import { primesteNotificareaEgenius, type AnteteNotificare, type RaspunsNotificare } from "./notificare";
import type { RandPlata } from "./server";

/*
 * ═══ NOTIFICAREA UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * `primesteNotificareaEgenius` ADEVARATA, pe baza de proba a proiectului si cu banca inlocuita la nivel de `fetch`
 * (`lumea-de-proba.ts`): cine e primit, ce se scrie inainte de raspuns si ce face intrebarea de dupa raspuns.
 *
 * ⚠ Forma antetelor e cea din ghidul bancii („Notificari Webhook”); nicio notificare reala n-a fost masurata.
 */

const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const ANTETE_BUNE: AnteteNotificare = { secret: SECRET_NOTIFICARI, id: "1a2b3c4d-0001", incercare: "1" };
const CFG_CU_NOTIFICARI = { ...CFG_BRUT, notificari: true, secret_notificari: SECRET_NOTIFICARI };
const ALT_SECRET = "notificare cu alt secret decat cel salvat de magazin; nu a fost primita";
const FARA_SECRET = "notificare fara antetul secretului; nu a fost primita";

type Primita = Extract<RaspunsNotificare, { fel: "primita" }>;
const primeste = (p: Pick<RandPlata, "id">, antete: Partial<AnteteNotificare> = {}, admin: unknown = lume.baza) =>
  primesteNotificareaEgenius(admin as never, p.id, { ...ANTETE_BUNE, ...antete });
const primita = (r: RaspunsNotificare): Primita => {
  assert.equal(r.fel, "primita");
  return r as Primita;
};
const puneConfig = (cfg: Record<string, unknown> | null) =>
  lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { egenius_config: cfg });
const cade = (mesaj: string) => () => ({ data: null, error: { message: mesaj } });
/** Ce a lasat notificarea in jurnal (si atentionarile, nu numai erorile). */
const dinNotificare = () => lume.jurnal.filter((j) => j.action === "egenius/notificare");
/** Intrarile „a sosit o notificare” din istoric, fara clipa lor. */
const sosite = (p: Pick<RandPlata, "id">) => istoric(p).filter((x) => x.fel === "notificare" && !("stare" in x)).map((x): Rand => ({ ...x, la: "" }));

beforeEach(() => {
  lumeNoua();
  seminte({}, { notificari: true, secret_notificari: SECRET_NOTIFICARI });
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("notificarea bancii: ce se face cu una primita", () => {
  test("⚠ cu secretul magazinului: semnul se scrie INAINTE de raspuns, fara nicio intrebare la banca; istoricul tine minte ca a sosit", async () => {
    const p = await plataPornita();
    primita(await primeste(p));
    assert.ok(proaspata(p).notificata_la, "semnul nu s-a scris inainte de raspuns");
    assert.equal(lume.apeluri.length, 0, "banca a fost intrebata inainte de raspuns (banca asteapta numai doua secunde)");
    assert.deepEqual(sosite(p), [{ la: "", fel: "notificare", id: "1a2b3c4d-0001", incercare: 1 }]);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.deepEqual(dinNotificare(), []);
  });

  test("dupa raspuns se intreaba banca si se aplica raspunsul ei: plata si comanda se marcheaza, semnul se stinge", async () => {
    const p = await plataPornita();
    const r = primita(await primeste(p));
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    await r.dupa();
    assert.deepEqual(lume.apeluri.map((a) => [a.fel, a.idPlata]), [["intrebare", p.id]]);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).notificata_la, null);
    assert.ok(istoric(p).some((x) => x.fel === "notificare" && x.stare === "platita"), "istoricul nu spune cine a aflat");
  });

  test("⚠ o intrebare fara raspuns lasa semnul pe plata (cronul o intreaba la rularea urmatoare)", async () => {
    const p = await plataPornita();
    const r = primita(await primeste(p));
    lume.peBanca = () => taceBanca();
    await r.dupa();
    assert.ok(proaspata(p).notificata_la, "semnul s-a stins fara un raspuns aplicat");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ intrebarea de dupa raspuns care arunca nu iese din `dupa`: ramane o urma, iar semnul ramane pe plata", async () => {
    const p = await plataPornita();
    /* A treia interogare pe plati, dupa citire si semn, e a intrebarii de dupa raspuns: arunca. */
    const admin = cuInterogarea(3, () => { throw new Error("baza a aruncat"); });
    const r = primita(await primeste(p, {}, admin));
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    await r.dupa();
    assert.deepEqual(urme().filter((u) => u.action === "egenius/notificare").map((u) => [u.message, u.business_id]), [
      ["intrebarea de dupa notificare a cazut: baza a aruncat", MAGAZIN],
    ]);
    assert.ok(proaspata(p).notificata_la);
  });

  test("numarul notificarii si incercarea intra in istoric numai cu forma lor", async () => {
    const cazuri: [Partial<AnteteNotificare>, Record<string, unknown>][] = [
      [{ id: "abc-123", incercare: "20" }, { id: "abc-123", incercare: 20 }],
      [{ id: "x".repeat(64), incercare: "007" }, { id: "x".repeat(64), incercare: 7 }],
      [{ id: "a b", incercare: "1000" }, {}],
      [{ id: "x".repeat(65), incercare: "-1" }, {}],
      [{ id: "<i>", incercare: "2a" }, {}],
      [{ id: null, incercare: null }, {}],
    ];
    for (const [antete, asteptat] of cazuri) {
      const p = await plataPornita();
      primita(await primeste(p, antete));
      assert.deepEqual(sosite(p), [{ la: "", fel: "notificare", ...asteptat }], JSON.stringify(antete));
    }
  });

  test("reluarea aceleiasi notificari de catre banca pune semnul din nou; istoricul le tine pe amandoua", async () => {
    const p = await plataPornita();
    primita(await primeste(p));
    primita(await primeste(p, { incercare: "2" }));
    assert.deepEqual(sosite(p).map((x) => x.incercare), [1, 2]);
  });

  test("randul s-a miscat intre citire si scriere: semnul se scrie totusi, fara istoric (istoricul altuia nu se calca)", async () => {
    const p = await plataPornita();
    const altIstoric = [{ la: "2026-12-07T08:00:00.000Z", fel: "cron", stare: "trimisa" }];
    /* A doua interogare pe plati e scrierea semnului cu istoric; chiar inainte, altcineva scrie randul. */
    const admin = cuInainteDe(2, () => lume.baza.schimba("egenius_plati", (r) => r.id === p.id, {
      updated_at: new Date(Date.now() + 1000).toISOString(), istoric: altIstoric,
    }));
    primita(await primeste(p, {}, admin));
    assert.ok(proaspata(p).notificata_la);
    assert.deepEqual(istoric(p), altIstoric);
    /* La fel cand prima scriere cade: a doua pune macar semnul. */
    const q = await plataPornita();
    lume.baza.cade("egenius_plati", "update", "scrierea a cazut", 1);
    primita(await primeste(q));
    assert.ok(proaspata(q).notificata_la);
    assert.deepEqual(sosite(q), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("notificarea bancii: cine NU e primit", () => {
  test("⚠ un secret gresit, de alta lungime ori lipsa: nimic scris; o atentionare in jurnal, cel mult trei pe ora pe magazin", async () => {
    const p = await plataPornita();
    const cazuri: [string | null, string][] = [
      [`${SECRET_NOTIFICARI.slice(0, -1)}y`, ALT_SECRET],
      [`${SECRET_NOTIFICARI}x`, ALT_SECRET],
      [null, FARA_SECRET],
      ["", FARA_SECRET],
    ];
    for (const [secret] of cazuri) assert.deepEqual(await primeste(p, { secret }), { fel: "neautorizata" }, String(secret));
    assert.deepEqual(dinNotificare().map((j) => [j.message, j.severity, j.business_id, j.details]), cazuri.slice(0, 3).map(([, m]) => [
      m, "warning", MAGAZIN, { plata: p.id },
    ]));
    assert.equal(lume.limite.get(`egenius-notificare-secret:${MAGAZIN}`), 4);
    assert.equal(lume.ferestre.get(`egenius-notificare-secret:${MAGAZIN}`), 3600);
    assert.equal(proaspata(p).notificata_la, null);
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ magazinul nu asteapta notificari ori secretul e al altui ID de comerciant: refuzata chiar cu secretul salvat, fara urma", async () => {
    const cazuri: [string, Record<string, unknown> | null, string | null][] = [
      ["deconectat", null, SECRET_NOTIFICARI],
      ["cu notificarile oprite", { ...CFG_CU_NOTIFICARI, notificari: false }, SECRET_NOTIFICARI],
      ["fara secret", { ...CFG_CU_NOTIFICARI, secret_notificari: "" }, ""],
      ["cu secretul necitit (ramas cifrat)", { ...CFG_CU_NOTIFICARI, secret_notificari: "enc.v1.ramas-cifrat" }, "enc.v1.ramas-cifrat"],
      ["cu alt ID de comerciant", { ...CFG_CU_NOTIFICARI, merchant_id: "TESTALTUL02" }, SECRET_NOTIFICARI],
    ];
    const p = await plataPornita();
    for (const [nume, cfg, secret] of cazuri) {
      puneConfig(cfg);
      assert.deepEqual(await primeste(p, { secret }), { fel: "neautorizata" }, nume);
    }
    assert.deepEqual(dinNotificare(), []);
    assert.equal(proaspata(p).notificata_la, null);
    /* Configurarea pusa la loc: aceeasi cerere e primita. */
    puneConfig({ ...CFG_CU_NOTIFICARI });
    primita(await primeste(p));
  });

  test("⚠ un id de plata necunoscut primeste acelasi raspuns ca un secret gresit, fara urma si fara nicio scriere", async () => {
    const dela = lume.baza.jurnal.length;
    assert.deepEqual(await primesteNotificareaEgenius(lume.baza as never, ALTA_PLATA, ANTETE_BUNE), { fel: "neautorizata" });
    assert.deepEqual(lume.baza.jurnal.slice(dela).map((j) => `${j.operatie} ${j.tabel}`), ["select egenius_plati"]);
    assert.deepEqual(lume.jurnal, []);
  });

  test("⚠ baza nu raspunde (plata, setarile ori semnul): „reincearca” (banca o trimite din nou), cu o urma de fiecare", async () => {
    const p = await plataPornita();
    assert.deepEqual(await primeste(p, {}, cuInterogarea(1, cade("plata a cazut"))), { fel: "reincearca" });
    assert.deepEqual(await primeste(p, {}, cuInterogarea(1, cade("setarile au cazut"), "store_settings")), { fel: "reincearca" });
    lume.baza.cade("egenius_plati", "update", "scrierea a cazut", 2);
    assert.deepEqual(await primeste(p), { fel: "reincearca" });
    assert.deepEqual(urme().map((u) => [u.message, u.business_id, u.severity]), [
      ["plata nu s-a putut citi: plata a cazut", null, "error"],
      ["setarile magazinului nu s-au putut citi: setarile au cazut", MAGAZIN, "error"],
      ["semnul notificarii nu s-a putut scrie; banca o va trimite din nou", MAGAZIN, "error"],
    ]);
    assert.equal(proaspata(p).notificata_la, null);
    assert.equal(lume.apeluri.length, 0);
  });
});
