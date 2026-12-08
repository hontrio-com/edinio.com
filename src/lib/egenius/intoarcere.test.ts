import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  CFG_BRUT, CONFIRMARE, MAGAZIN,
  adresaEsecului, comanda, comandaLaBanca, cuInterogarea, eroareBanca, inCursLaBanca, inchideLumea, istoric, laIntrebare, lume,
  lumeNoua, necunoscutaLaBanca, plataPornita, platitaLaBanca, preautorizataLaBanca, proaspata, refuzDeAcces, respinsaLaBanca,
  seminte, taceBanca, urme,
} from "./lumea-de-proba";
import {
  MESAJ_PLATA_NEFINALIZATA, MESAJ_PLATA_NEVERIFICATA, adusDinAdresa, undeMergeClientulIntorsDeLaEgenius, type AdusLaIntoarcere,
} from "./intoarcere";
import type { RandPlata } from "./server";

/*
 * ═══ INTOARCEREA CLIENTULUI DE PE PAGINA UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * `undeMergeClientulIntorsDeLaEgenius` ADEVARATA, pe baza de proba a proiectului si cu banca inlocuita la nivel de
 * `fetch` (`lumea-de-proba.ts`): ce se tine minte din adresa, ce se intreaba la banca, ce ramane pe plata si pe comanda,
 * si pe ce pagina ajunge omul.
 *
 * ⚠ Regula de aici: omul care poate tocmai a platit NU e trimis pe pagina de esec (cea cu butonul de reincercare).
 */

const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const ALTA_COMANDA = "00000000-0000-4000-8000-0000000000c9";
const ESEC = adresaEsecului(MESAJ_PLATA_NEFINALIZATA);
const NEVERIFICATA = adresaEsecului(MESAJ_PLATA_NEVERIFICATA);
const DIACRITICE = /[ăâîșțĂÂÎȘȚ]/;

const NIMIC_ADUS: AdusLaIntoarcere = { indicator: null, semnal: null, cauza: null };
const intors = (p: Pick<RandPlata, "id">, adus: Partial<AdusLaIntoarcere> = {}, admin: unknown = lume.baza) =>
  undeMergeClientulIntorsDeLaEgenius(admin as never, p.id, { ...NIMIC_ADUS, ...adus });
const banca = (raspuns: Parameters<typeof laIntrebare>[0]) => { lume.peBanca = laIntrebare(raspuns); };
const puneConfig = (cfg: Record<string, unknown> | null) =>
  lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { egenius_config: cfg });
const cade = (mesaj: string) => () => ({ data: null, error: { message: mesaj } });

beforeEach(() => {
  lumeNoua();
  seminte();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("ce a adus adresa de intoarcere", () => {
  test("indicatorul si cauza trec asa cum sunt (le judeca cine le foloseste); un semnal necunoscut, nu", () => {
    assert.deepEqual(adusDinAdresa(new URLSearchParams("resultIndicator=abc&semnal=eroare&cauza=INVALID_REQUEST")), {
      indicator: "abc", semnal: "eroare", cauza: "INVALID_REQUEST",
    });
    for (const s of ["renuntare", "timp"]) assert.equal(adusDinAdresa(new URLSearchParams(`semnal=${s}`)).semnal, s);
    for (const s of ["reusit", "platita", "EROARE", "", "eroare "]) {
      assert.equal(adusDinAdresa(new URLSearchParams(`semnal=${encodeURIComponent(s)}`)).semnal, null, s);
    }
    assert.deepEqual(adusDinAdresa(new URLSearchParams("")), NIMIC_ADUS);
  });

  test("mesajele de pe pagina de esec le citeste cumparatorul: fara diacritice", () => {
    for (const m of [MESAJ_PLATA_NEFINALIZATA, MESAJ_PLATA_NEVERIFICATA]) assert.ok(!DIACRITICE.test(m), m);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("unde merge clientul intors de la banca", () => {
  test("plata necunoscuta: acasa, fara nicio intrebare la banca", async () => {
    assert.equal(await intors({ id: ALTA_PLATA }), null);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ plata nu se poate citi: acasa, cu o urma critica", async () => {
    const p = await plataPornita();
    assert.equal(await intors(p, {}, cuInterogarea(1, cade("baza a cazut"))), null);
    assert.deepEqual(urme("critical").map((u) => [u.action, u.message, u.business_id]), [
      ["egenius/intoarcere", "plata nu s-a putut citi: baza a cazut", null],
    ]);
    assert.equal(lume.apeluri.length, 0);
  });

  test("clientul a platit: banca o spune, comanda se marcheaza, omul ajunge pe confirmare; a doua intoarcere nu mai intreaba", async () => {
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    assert.equal(await intors(p, { indicator: p.indicator_succes }), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.ok(istoric(p).some((x) => x.fel === "intoarcere" && x.stare === "platita"), "istoricul nu spune cine a aflat");
    assert.deepEqual(lume.apeluri.map((a) => [a.fel, a.idPlata]), [["intrebare", p.id]]);
    /* Omul revine cu „inapoi”: comanda e platita, nu se mai intreaba nimic. */
    assert.equal(await intors(p), CONFIRMARE);
    assert.equal(lume.apeluri.length, 1);
  });

  test("comanda deja platita (alt drum a aflat inainte): confirmarea, fara nicio intrebare", async () => {
    lume.baza.schimba("orders", () => true, { payment_status: "paid" });
    const p = await plataPornita();
    assert.equal(await intors(p), CONFIRMARE);
    assert.equal(lume.apeluri.length, 0);
  });

  test("pre-autorizata ori cu 3-D Secure in curs la banca: confirmarea", async () => {
    const p = await plataPornita();
    banca((a) => preautorizataLaBanca(a.idPlata));
    assert.equal(await intors(p), CONFIRMARE);
    assert.equal(proaspata(p).stare, "preautorizata");
    const q = await plataPornita();
    banca((a) => inCursLaBanca(a.idPlata));
    assert.equal(await intors(q), CONFIRMARE);
    assert.equal(proaspata(q).stare, "in_curs");
  });

  test("omul a renuntat pe pagina bancii (nimic la banca): pagina de esec, cu reincercarea; plata se inchide", async () => {
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata));
    assert.equal(await intors(p, { semnal: "renuntare" }), ESEC);
    assert.equal(proaspata(p).stare, "expirata");
    assert.ok(istoric(p).some((x) => x.fel === "pagina" && x.semnal === "renuntare"));
  });

  test("cardul refuzat, iar omul s-a intors: pagina de esec; plata se inchide respinsa", async () => {
    const p = await plataPornita();
    banca((a) => respinsaLaBanca(a.idPlata));
    assert.equal(await intors(p), ESEC);
    assert.equal(proaspata(p).stare, "respinsa");
  });

  test("⚠ pagina bancii a spus „reusit”, dar banca nu arata (inca) bani: confirmarea, iar plata ramane deschisa", async () => {
    const p = await plataPornita();
    banca((a) => comandaLaBanca(a.idPlata));
    assert.equal(await intors(p, { indicator: p.indicator_succes }), CONFIRMARE);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.ok(proaspata(p).succes_pagina_la);
    /* Un indicator care nu e al platii nu spune nimic: omul a renuntat, plata se inchide. */
    const q = await plataPornita();
    assert.equal(await intors(q, { indicator: p.indicator_succes }), ESEC);
    assert.equal(proaspata(q).succes_pagina_la, null);
    assert.equal(proaspata(q).stare, "expirata");
  });

  test("⚠ ce a spus pagina se tine minte INAINTEA oricarei alte citiri: cu comanda ori setarile necitite, „reusit” = confirmarea", async () => {
    for (const tabel of ["orders", "store_settings"]) {
      const p = await plataPornita();
      assert.equal(await intors(p, { indicator: p.indicator_succes }, cuInterogarea(1, cade(`${tabel} a cazut`), tabel)), CONFIRMARE, tabel);
      assert.ok(proaspata(p).succes_pagina_la, `${tabel}: „reusit”-ul paginii s-a pierdut`);
      /* Fara „reusit”: pagina de esec, dar cu „nu am putut verifica”, nu cu reincercarea obisnuita. */
      const q = await plataPornita();
      assert.equal(await intors(q, { semnal: "renuntare" }, cuInterogarea(1, cade(`${tabel} a cazut`), tabel)), NEVERIFICATA, tabel);
      assert.ok(istoric(q).some((x) => x.fel === "pagina" && x.semnal === "renuntare"), `${tabel}: semnalul paginii s-a pierdut`);
    }
    assert.deepEqual(urme("critical").map((u) => [u.message, u.business_id]), [
      ["citire picata inainte de verificare: orders a cazut", MAGAZIN],
      ["citire picata inainte de verificare: orders a cazut", MAGAZIN],
      ["citire picata inainte de verificare: store_settings a cazut", MAGAZIN],
      ["citire picata inainte de verificare: store_settings a cazut", MAGAZIN],
    ]);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ magazinul nu se poate citi ori n-are pagina (fara slug, `//confirm` ar fi o gazda straina): acasa", async () => {
    const p = await plataPornita();
    assert.equal(await intors(p, {}, cuInterogarea(1, cade("magazinele au cazut"), "businesses")), null);
    assert.deepEqual(urme("critical").map((u) => [u.message, u.business_id]), [["magazinul nu s-a putut citi: magazinele au cazut", MAGAZIN]]);
    for (const slug of ["", null]) {
      lume.baza.schimba("businesses", (r) => r.id === MAGAZIN, { slug });
      assert.equal(await intors(p), null, String(slug));
    }
    assert.equal(lume.apeluri.length, 0);
  });

  test("fara comanda legata ori cu comanda stearsa: acasa", async () => {
    const faraComanda = await plataPornita({ order_id: null });
    assert.equal(await intors(faraComanda), null);
    const stearsa = await plataPornita({ order_id: ALTA_COMANDA });
    assert.equal(await intors(stearsa), null);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ o plata fara sesiune n-a ajuns la nimeni: pagina de esec, fara nicio intrebare (omul poate incerca din nou)", async () => {
    const p = await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null });
    assert.equal(await intors(p), ESEC);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ cand nu se poate afla nimic, omul merge pe confirmare (nu i se propune sa plateasca din nou), cu o urma", async () => {
    const cazuri: [string, () => void, string][] = [
      ["banca tace", () => { lume.peBanca = () => taceBanca(); }, "reincearca"],
      ["datele de acces refuzate", () => banca(() => refuzDeAcces()), "refuz"],
      ["intrebarea refuzata", () => banca(() => eroareBanca("REQUEST_REJECTED", { explanation: "Request rejected by the gateway" })), "refuz"],
      ["raspuns neinteles", () => banca((a) => comandaLaBanca(a.idPlata, { incasat: null })), "nelamurita"],
      ["magazin deconectat", () => puneConfig(null), "sarita"],
      ["alt ID de comerciant", () => puneConfig({ ...CFG_BRUT, merchant_id: "TESTALTUL02" }), "sarita"],
    ];
    for (const [nume, pregateste, fel] of cazuri) {
      puneConfig({ ...CFG_BRUT });
      const dela = lume.jurnal.length;
      const p = await plataPornita();
      pregateste();
      assert.equal(await intors(p), CONFIRMARE, nume);
      /*
       * Urma intoarcerii. Altele pot sta langa ea, ale drumului comun: oglinda vestii catre comerciant (la datele
       * refuzate) ori urma raspunsului neinteles (cel mult una la sase ore pe plata).
       */
      const u = lume.jurnal.slice(dela).filter((x) => x.action === "egenius/intoarcere" && x.message.startsWith("starea platii"));
      assert.equal(u.length, 1, nume);
      assert.ok(u[0].message.startsWith(`starea platii nu s-a putut afla: ${fel}: `), `${nume}: ${u[0].message}`);
      assert.equal(u[0].business_id, MAGAZIN);
      assert.equal(u[0].severity, "error");
      assert.equal(proaspata(p).stare, "trimisa", nume);
      assert.equal(comanda().payment_status, "unpaid", nume);
    }
  });

  test("banca nu cunoaste comanda: omul s-a intors, deci plata se inchide (pagina de esec); dupa „reusit”-ul paginii, nu", async () => {
    const p = await plataPornita();
    banca(() => necunoscutaLaBanca());
    assert.equal(await intors(p), ESEC);
    assert.equal(proaspata(p).stare, "expirata");
    const q = await plataPornita();
    assert.equal(await intors(q, { indicator: q.indicator_succes }), CONFIRMARE);
    assert.equal(proaspata(q).stare, "trimisa");
  });

  test("⚠ adresa nu e dovada: semnalul de eroare intra numai in istoric si in jurnal (cauza numai cu forma ei); hotaraste banca", async () => {
    const p = await plataPornita();
    banca((a) => platitaLaBanca(a.idPlata));
    assert.equal(await intors(p, { semnal: "eroare", cauza: "<script>" }), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    const pePagina = istoric(p).filter((x) => x.fel === "pagina");
    assert.deepEqual(pePagina.map((x) => ({ ...x, la: "" })), [{ la: "", fel: "pagina", semnal: "eroare" }]);
    assert.deepEqual(urme().filter((u) => u.action === "egenius/punte").map((u) => u.message), [
      "biblioteca de plata a bancii a raportat o eroare pe pagina-punte; clientul a fost adus inapoi",
    ]);
  });
});
