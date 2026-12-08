import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  COMANDA, MAGAZIN, MID, MIN,
  autorizareaAsteptata, cfgInBaza, cfgProaspat, comanda, comandaLaBanca, cuInainteDe, eroareBanca, inchideLumea, istoric, json, laIntrebare, lume,
  lumeNoua, neasteptat, necunoscutaLaBanca, notificari, peste, plataPornita, platitaLaBanca, proaspata, refuzDeAcces, schimbaPlata, seminte,
  taceBanca, titluri, urme, zecimal,
  type ApelBanca, type TranzactieDeProba,
} from "./lumea-de-proba";
import type { EgeniusConfig } from "./config";
import {
  cheieRambursariiEgenius, intreabaSiAplicaEgenius, noteazaNotificareaEgenius, rambursariNeincheiate, ramburseazaPlataEgenius,
  type RandPlata,
} from "./server";

/*
 * ═══ RAMBURSAREA PORNITA DIN PANOU LA UNICREDIT EGENIUS, CAP-COADA ═══
 *
 * `ramburseazaPlataEgenius` cea ADEVARATA, sub registrul adevarat (`cuRegistru`), pe baza de proba a proiectului si cu
 * o banca de proba care TINE MINTE: ce i s-a cerut ramane in lista ei de tranzactii si in totaluri, iar intrebarea
 * urmatoare le arata. Se masoara cererile plecate (cate, pe ce suma, sub ce id), randul din registru, urma din
 * istoricul platii, comanda si vestile catre comerciant.
 *
 * ⚠ Raspunsurile bancii au forma din referinta ei (versiunea 100); nimic de aici nu a fost masurat pe un cont al
 * bancii. Datele de acces sunt nascocite.
 */

type Banca = {
  status: string;
  incasat: number;
  rambursat: number;
  tranzactii: TranzactieDeProba[];
  extra: Record<string, unknown>;
  /** Ce face banca la o cerere de rambursare (PUT); implicit o executa pe loc. */
  laRambursare: (a: ApelBanca, b: Banca) => Response | Promise<Response>;
  /** Ce raspunde la intrebare; implicit starea ei de acum. */
  laIntrebare: ((a: ApelBanca, b: Banca) => Response | Promise<Response>) | null;
};

const sumaCeruta = (a: ApelBanca): number => Math.round(Number((a.corp!.transaction as Record<string, unknown>).amount) * 100);

/** Raspunsul bancii la `REFUND`, cu forma din referinta. */
const raspunsLaRambursare = (a: ApelBanca, b: Banca, rezultat: string, cod: string): Response => json({
  result: rezultat,
  response: { gatewayCode: cod },
  order: { id: a.idPlata, totalCapturedAmount: zecimal(b.incasat), totalRefundedAmount: zecimal(b.rambursat) },
  transaction: { id: a.idTranzactie, type: "REFUND", amount: zecimal(sumaCeruta(a)), currency: "RON" },
});

/** Banca executa rambursarea pe loc: totalul intors creste, iar tranzactia apare in lista ei sub id-ul cerut. */
const executa = (a: ApelBanca, b: Banca): Response => {
  const suma = sumaCeruta(a);
  b.rambursat += suma;
  b.status = b.rambursat >= b.incasat ? "REFUNDED" : "PARTIALLY_REFUNDED";
  b.tranzactii.push({ tip: "REFUND", id: a.idTranzactie, suma });
  return raspunsLaRambursare(a, b, "SUCCESS", "APPROVED");
};
/** Banca primeste rambursarea, dar inca n-a executat-o. */
const lasaInCurs = (a: ApelBanca, b: Banca): Response => {
  b.tranzactii.push({ tip: "REFUND", id: a.idTranzactie, rezultat: "PENDING", cod: "PENDING", suma: sumaCeruta(a) });
  return raspunsLaRambursare(a, b, "PENDING", "PENDING");
};
/** Banca primeste rambursarea si o respinge: tranzactia ramane in lista ei, cazuta. */
const respinge = (a: ApelBanca, b: Banca): Response => {
  b.tranzactii.push({ tip: "REFUND", id: a.idTranzactie, rezultat: "FAILURE", cod: "DECLINED", suma: sumaCeruta(a) });
  return raspunsLaRambursare(a, b, "FAILURE", "DECLINED");
};

const stareaBancii = (b: Banca, idPlata: string) =>
  comandaLaBanca(idPlata, { status: b.status, autorizat: 2413, incasat: b.incasat, rambursat: b.rambursat, tranzactii: b.tranzactii, extra: b.extra });

/** O banca de proba care tine minte plata `p`; raspunde numai despre ea. */
function bancaPlatii(p: Pick<RandPlata, "id">, x: Partial<Banca> = {}): Banca {
  const b: Banca = {
    status: "CAPTURED", incasat: 2413, rambursat: 0,
    tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }],
    extra: {}, laRambursare: executa, laIntrebare: null,
    ...x,
  };
  lume.peBanca = (a) => {
    if (a.idPlata !== p.id) return neasteptat(a);
    if (a.fel === "intrebare") return b.laIntrebare ? b.laIntrebare(a, b) : json(stareaBancii(b, p.id));
    if (a.fel === "rambursare") return b.laRambursare(a, b);
    return neasteptat(a);
  };
  return b;
}

let CFG: EgeniusConfig;
const ramburseaza = (p: RandPlata, aComenzii = true, cfg: EgeniusConfig = CFG) => ramburseazaPlataEgenius(lume.baza as never, cfg, p, aComenzii);
const intreaba = (p: RandPlata, sursa: "cron" | "notificare" | "panou" = "cron") => intreabaSiAplicaEgenius(lume.baza as never, CFG, p, sursa);
const cereri = () => lume.apeluri.filter((a) => a.fel === "rambursare");
const registru = () => lume.baza.randuri("operatii_externe");
const urmaRambursarii = (p: Pick<RandPlata, "id">) => istoric(p).filter((i) => String(i.fel).startsWith("rambursare")).map((i) => [i.fel, i.id, i.cod ?? null]);
const undeEPlata = (p: Pick<RandPlata, "id">) => `în Merchant Administration o găsești după Order ID ${p.id}`;
const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";
const NESTIUTA = (p: Pick<RandPlata, "id">) =>
  `UniCredit eGenius nu a răspuns la timp. Nu știm dacă rambursarea a ajuns la bancă. Verifică plata înainte să încerci din nou: ${undeEPlata(p)}.`;
const BLOCATA_NESTIUTA = "Rambursarea a fost trimisa catre UniCredit eGenius, dar raspunsul nu a ajuns, deci nu stim daca s-a facut. "
  + "Verifica in contul UniCredit eGenius inainte de a incerca din nou: daca exista deja, o a doua incercare ar produce un duplicat. "
  + "Daca nu exista, deblocheaza operatia din pagina comenzii.";
const BLOCATA_IN_LUCRU = "Rambursarea pentru aceasta comanda este deja in lucru la UniCredit eGenius. Nu trimitem a doua oara ca sa nu se creeze un duplicat. "
  + "Daca a ramas asa, verifica in contul UniCredit eGenius si deblocheaza operatia din pagina comenzii.";
const IN_CURS_LA_BANCA = "La bancă e în curs o rambursare ori o anulare a acestei plăți, ori suma întoarsă până acum nu se poate afla, deci nu trimitem alta peste ea. "
  + "Întrebăm din nou singuri; dacă după aceea mai rămâne ceva de întors, încearcă iar, ori rambursează din Merchant Administration.";
const ACCES_REFUZAT = "Banca a refuzat datele de acces salvate. Scrie-le din nou în Integrări > UniCredit eGenius, apoi încearcă iar. Rambursarea nu a plecat.";
const TITLU_OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";

/** O plata facuta si legata de comanda: comanda e platita prin ea. */
async function plataIncasata(): Promise<RandPlata> {
  const p = await plataPornita();
  lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
  const r = await intreaba(p);
  assert.equal(r.fel, "aplicata");
  assert.equal(comanda().payment_status, "paid");
  lume.apeluri = [];
  return proaspata(p);
}

beforeEach(() => {
  lumeNoua();
  CFG = cfgProaspat();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarea din panou: calea buna", () => {
  test("✅ toti banii: intreaba banca, trimite REFUND pe suma ramasa sub `edn-r-1`, intreaba din nou si comanda devine rambursata", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p);
    const r = await ramburseaza(p);
    assert.deepEqual(r, { ok: true, sumaBani: 2413, deja: false, mesaj: "Am întors 24,13 lei prin UniCredit eGenius. Comanda se marchează rambursată." });

    /* Trei cereri, in ordinea asta: ce s-a intors deja, rambursarea, ce arata banca dupa. */
    assert.deepEqual(lume.apeluri.map((a) => a.fel), ["intrebare", "rambursare", "intrebare"]);
    const c = cereri()[0];
    assert.equal(c.adresa, `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}/order/${p.id}/transaction/edn-r-1`);
    assert.equal(c.metoda, "PUT");
    assert.equal(c.autorizare, autorizareaAsteptata());
    assert.deepEqual(c.corp, { apiOperation: "REFUND", transaction: { amount: "24.13", currency: "RON" } });
    assert.equal(b.rambursat, 2413);

    const d = proaspata(p);
    assert.equal(d.stare, "platita");
    assert.equal(d.intors_bani, 2413);
    assert.equal(d.status_banca, "REFUNDED");
    assert.equal(d.notificata_la, null, "banii se vad deja in totaluri: plata nu mai are de ce sa fie intrebata curand");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);

    /* Registrul: un rand, incheiat reusit, cu id-ul tranzactiei drept referinta. */
    const reg = registru();
    assert.equal(reg.length, 1);
    assert.equal(reg[0].business_id, MAGAZIN);
    assert.equal(reg[0].order_id, COMANDA);
    assert.equal(reg[0].fel, "rambursare");
    assert.equal(reg[0].furnizor, "egenius");
    assert.equal(reg[0].cheie, `rambursare:egenius:${p.id}:edn-r-1`);
    assert.equal(reg[0].cheie, cheieRambursariiEgenius(p.id, "edn-r-1"));
    assert.equal(reg[0].stare, "reusit");
    assert.equal(reg[0].referinta_externa, "edn-r-1");
    assert.deepEqual(reg[0].detalii, { suma_bani: 2413, rezultat: "SUCCESS", cod: "APPROVED", plata: p.id });

    /* Istoricul platii: cererea tinuta minte INAINTE de apel, apoi ce a raspuns banca. */
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare", "edn-r-1", "SUCCESS"]]);
    assert.equal(istoric(p).find((i) => i.fel === "rambursare_ceruta")!.suma_bani, 2413);
    assert.deepEqual(rambursariNeincheiate(d.istoric), []);
    assert.deepEqual(urme(), []);
  });

  test("cererea se tine minte in istoric INAINTE sa plece la banca", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, {
      laRambursare: (a, b) => {
        assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null]]);
        assert.equal(registru().length, 1);
        assert.equal(registru()[0].stare, "in_curs");
        return executa(a, b);
      },
    });
    assert.equal((await ramburseaza(p)).ok, true);
  });

  test("o parte s-a intors deja din portalul bancii: pleaca NUMAI restul, iar comerciantul afla intai de partea intoarsa", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, {
      status: "PARTIALLY_REFUNDED", rambursat: 1000,
      tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 1000 }],
    });
    const r = await ramburseaza(p);
    assert.deepEqual(r, { ok: true, sumaBani: 1413, deja: false, mesaj: "Am întors 14,13 lei prin UniCredit eGenius. Comanda se marchează rambursată." });
    assert.equal(cereri().length, 1);
    assert.equal(cereri()[0].idTranzactie, "edn-r-1");
    assert.deepEqual(cereri()[0].corp, { apiOperation: "REFUND", transaction: { amount: "14.13", currency: "RON" } });
    assert.equal(b.rambursat, 2413);
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Rambursare partiala la comanda #0123", "Comanda #0123 a fost rambursata"]);
  });

  test("⚠ banii s-au intors deja toti (din portalul bancii): nu pleaca nicio cerere; comanda se marcheaza din raspunsul bancii", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { status: "REFUNDED", rambursat: 2413, tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1" }] });
    const r = await ramburseaza(p);
    assert.deepEqual(r, { ok: true, sumaBani: 0, deja: true, mesaj: "Banii acestei plăți au fost deja întorși. Comanda se marchează rambursată." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
    assert.deepEqual(urmaRambursarii(p), []);
  });

  test("⚠ incasarea ANULATA la banca (Void): nimic de intors, nicio cerere", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { status: "CANCELLED", incasat: 0, tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "VOID_PAYMENT", id: "3" }] });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.deja, true);
    assert.equal(cereri().length, 0);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ randul tine minte MAI MULT intors decat arata banca acum: se scade ce stim, nu pleaca nimic in plus", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, {
      status: "PARTIALLY_REFUNDED", rambursat: 1000,
      tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 1000 }],
    });
    await intreaba(p);
    assert.equal(proaspata(p).intors_bani, 1000);
    /* Banca arata acum mai putin (nu ar trebui): suma tinuta minte nu scade, deci restul se socoteste fata de ea. */
    b.rambursat = 500;
    b.tranzactii = [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 500 }];
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 1413);
    assert.deepEqual(cereri()[0].corp, { apiOperation: "REFUND", transaction: { amount: "14.13", currency: "RON" } });
  });

  test("plata incasata doar in parte: se intoarce ce s-a LUAT, nu totalul comenzii", async () => {
    seminte();
    const p = await plataPornita();
    const b = bancaPlatii(p, { status: "PARTIALLY_CAPTURED", incasat: 1000, tranzactii: [{ tip: "AUTHORIZATION" }, { tip: "CAPTURE", id: "2", suma: 1000 }] });
    await intreaba(p);
    assert.equal(proaspata(p).incasat_bani, 1000);
    assert.equal(comanda().payment_status, "unpaid");
    const r = await ramburseaza(proaspata(p), false);
    assert.deepEqual(r, {
      ok: true, sumaBani: 1000, deja: false,
      mesaj: "Am întors 10 lei prin UniCredit eGenius. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.",
    });
    assert.deepEqual(cereri()[0].corp, { apiOperation: "REFUND", transaction: { amount: "10.00", currency: "RON" } });
    assert.equal(b.rambursat, 1000);
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("id-ul rambursarii se ia din lista BANCII: dupa `edn-r-1` respinsa si `edn-r-3` reusita urmeaza `edn-r-4`; cele din portal nu se numara", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, {
      status: "PARTIALLY_REFUNDED", rambursat: 500,
      tranzactii: [
        { tip: "AUTHENTICATION" }, { tip: "PAYMENT" },
        { tip: "REFUND", id: "edn-r-1", rezultat: "FAILURE", cod: "DECLINED", suma: 2413 },
        { tip: "REFUND", id: "edn-r-3", suma: 500 },
        { tip: "REFUND", id: "portal-77", rezultat: "FAILURE", cod: "DECLINED", suma: 100 },
        { tip: "REFUND", id: "edn-r-0", rezultat: "FAILURE", cod: "DECLINED", suma: 100 },
        { tip: "REFUND", id: "EDN-R-9", rezultat: "FAILURE", cod: "DECLINED", suma: 100 },
      ],
    });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.sumaBani, 1913);
    assert.equal(cereri()[0].idTranzactie, "edn-r-4");
    assert.deepEqual(cereri()[0].corp, { apiOperation: "REFUND", transaction: { amount: "19.13", currency: "RON" } });
    assert.equal(registru()[0].cheie, `rambursare:egenius:${p.id}:edn-r-4`);
  });

  test("⚠ plata IN PLUS (comanda e incasata prin alta plata): banii se intorc, starea comenzii nu se atinge, iar mesajul o spune", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: ALTA_PLATA });
    const p = await plataPornita();
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    assert.equal(proaspata(p).semnal, "plata_dubla");
    lume.apeluri = [];
    const b = bancaPlatii(p);
    const r = await ramburseaza(proaspata(p), false);
    assert.deepEqual(r, {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Am întors 24,13 lei prin UniCredit eGenius. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.",
    });
    assert.equal(b.rambursat, 2413);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().egenius_order_id, ALTA_PLATA);
    assert.equal(titluri().at(-1), "Plata în plus a comenzii #0123 a fost întoarsă");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarea din panou: ce o opreste inainte de orice cerere", () => {
  test("plata fara comanda, nepornita la banca, pre-autorizata ori neincasata: nicio cerere, cu motivul pe intelesul omului", async () => {
    seminte();
    const p = await plataIncasata();
    const cazuri: Array<[Partial<RandPlata>, string]> = [
      [{ order_id: null }, "Plata nu e legată de o comandă din Edinio, deci rambursarea se face din Merchant Administration."],
      [{ sesiune_id: null }, "Plata nu a ajuns la UniCredit eGenius (clientul nu a primit pagina de plată), deci nu s-au luat bani pentru ea."],
      [{ stare: "preautorizata" }, "Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează din Merchant Administration (operația Void)."],
      [{ stare: "trimisa" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
      [{ stare: "in_curs" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
      [{ stare: "respinsa" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
      [{ stare: "expirata" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
      [{ stare: "eroare" }, "Plata nu e încasată, deci nu e nimic de rambursat."],
    ];
    for (const [schimbare, mesaj] of cazuri) {
      assert.deepEqual(await ramburseaza({ ...p, ...schimbare }), { ok: false, mesaj }, JSON.stringify(schimbare));
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠ alt ID de comerciant decat al platii, magazin deconectat, date de acces refuzate, parola necitita: nicio cerere", async () => {
    seminte();
    const p = await plataIncasata();
    const cazuri: Array<[Record<string, unknown>, string]> = [
      [{ merchant_id: "TESTALTUL02" }, "Plata a fost făcută cu alt ID de comerciant decât cel configurat acum. Rambursează-o din Merchant Administration."],
      [{ merchant_id: "" }, "UniCredit eGenius nu mai e conectat la acest magazin. Rambursează plata din Merchant Administration."],
      [{ acces_refuzat_la: "2026-12-07T10:00:00.000Z" }, "Banca a refuzat datele de acces salvate. Scrie-le din nou în Integrări > UniCredit eGenius, apoi încearcă iar."],
      [{ api_password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, "Parola API salvată nu se poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi încearcă iar."],
      [{ api_password: "" }, "Parola API salvată nu se poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi încearcă iar."],
    ];
    for (const [cfg, mesaj] of cazuri) {
      assert.deepEqual(await ramburseaza(p, true, cfgProaspat(cfg)), { ok: false, mesaj }, JSON.stringify(cfg));
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarea din panou: intai se intreaba banca, iar fara un raspuns limpede nu pleaca nimic", () => {
  test("⚠⚠ banca refuza datele de acces la intrebare (HTTP 401): nicio rambursare, platile se opresc, comerciantul afla ca rambursarea NU a plecat", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { laIntrebare: () => refuzDeAcces() });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: ACCES_REFUZAT });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.ok(CFG.acces_refuzat_la, "configurarea din mana nu e marcata");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.match(String(notificari()[0].message), /^Am vrut să trimitem la UniCredit eGenius rambursarea plății comenzii #0123, dar banca a refuzat cererea făcută cu ID-ul de comerciant și parola API din configurare\. Rambursarea NU a plecat\./);
    /* A doua apasare, cu aceeasi configurare in mana: nici macar intrebarea nu mai pleaca. */
    lume.apeluri = [];
    assert.equal((await ramburseaza(p)).ok, false);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(titluri().length, 1);
  });

  test("⚠ banca spune ca nu cunoaste o plata incasata: nimic trimis, urma critica", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { laIntrebare: () => necunoscutaLaBanca() });
    assert.deepEqual(await ramburseaza(p), {
      ok: false, mesaj: `Banca a răspuns că nu cunoaște plata aceasta, deși o arătase încasată. Nu am trimis nimic. Verifică plata: ${undeEPlata(p)}.`,
    });
    assert.equal(cereri().length, 0);
    assert.equal(urme("critical").length, 1);
    assert.equal(urme("critical")[0].action, "egenius/rambursare");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ banca tace, raspunde cu eroare de server, necitibil, ori despre alta plata: nimic trimis", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p);
    for (const raspuns of [
      () => taceBanca(),
      () => eroareBanca("SERVER_BUSY", { explanation: "busy" }, 503),
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
      () => new Response("nu e json", { status: 200 }),
      () => json(platitaLaBanca(ALTA_PLATA)),
      () => json(platitaLaBanca(p.id, { comerciant: "TESTALTUL02" })),
      () => eroareBanca("REQUEST_REJECTED", { explanation: "Rejected" }, 403),
    ]) {
      b.laIntrebare = raspuns;
      const r = await ramburseaza(p);
      assert.equal(r.ok, false);
      assert.match(r.mesaj, /^Nu am putut afla de la bancă ce s-a întors deja \(.+\)\. Nu am trimis nimic\. Încearcă din nou peste câteva minute\.$/);
    }
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), []);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
  });

  test("⚠ raspunsul bancii se contrazice (totaluri lipsa): nimic trimis, cu plata de cautat in portal", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { laIntrebare: (a) => json(comandaLaBanca(a.idPlata, { status: "CAPTURED", incasat: null, tranzactii: [{ tip: "PAYMENT" }] })) });
    assert.deepEqual(await ramburseaza(p), {
      ok: false,
      mesaj: `Răspunsul băncii despre plată se contrazice (totalurile comenzii lipsesc ori nu se pot citi), deci nu am trimis nicio rambursare. Verifică plata: ${undeEPlata(p)}.`,
    });
    assert.equal(cereri().length, 0);
  });

  test("baza nu raspunde la aplicarea raspunsului ori la recitirea platii: nimic trimis", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p);
    lume.baza.cade("egenius_plati", "update");
    assert.deepEqual(await ramburseaza(p), {
      ok: false,
      mesaj: "Nu am putut aplica starea plății citită de la bancă (plata s-a schimbat chiar atunci, ori baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde.",
    });
    lume.baza.cade("egenius_plati", "select");
    assert.deepEqual(await ramburseaza(proaspata(p)), {
      ok: false, mesaj: "Nu am putut citi plata (baza de date nu a răspuns). Nu am trimis nimic. Încearcă din nou peste câteva secunde.",
    });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ plata CONTESTATA (o spune banca acum, ori o tine minte randul): nicio rambursare peste banii deja retinuti", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { extra: { chargeback: { amount: 24.13, currency: "RON" } } });
    const mesaj = "Plata e contestată de client la banca lui: banii contestați sunt deja reținuți, deci nu trimitem și o rambursare. Lămurește contestația în Merchant Administration.";
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj });
    assert.equal(proaspata(p).contestata, true);
    assert.deepEqual(titluri(), ["Contestatie la plata cu cardul"]);
    /* Banca nu mai pomeneste contestatia: randul o tine minte. */
    b.extra = {};
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ contestatia vazuta ACUM la banca opreste rambursarea si cand randul n-o mai tine minte (alt cititor tocmai si-a dat-o inapoi)", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { extra: { chargeback: { amount: 24.13, currency: "RON" } } });
    /*
     * A doua interogare pe plati e recitirea randului de dupa aplicarea citirii (prima e scrierea citirii). Chiar
     * inaintea ei, alt cititor, caruia vestea contestatiei nu i-a iesit, isi da contestatia inapoi de pe rand.
     */
    let dataInapoi = 0;
    const baza = cuInainteDe(2, () => {
      dataInapoi++;
      assert.equal(proaspata(p).contestata, true, "citirea noastra nu fusese inca aplicata");
      lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { contestata: false });
    });
    assert.deepEqual(await ramburseazaPlataEgenius(baza as never, CFG, p, true), {
      ok: false,
      mesaj: "Plata e contestată de client la banca lui: banii contestați sunt deja reținuți, deci nu trimitem și o rambursare. Lămurește contestația în Merchant Administration.",
    });
    assert.equal(dataInapoi, 1);
    assert.equal(proaspata(p).contestata, false);
    assert.equal(cereri().length, 0, "a plecat o rambursare peste banii contestati");
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ „nu stim cat s-a intors” tinut minte de RAND opreste rambursarea si cand citirea de acum arata limpede zero (alt cititor a aflat intre timp de o intoarcere in curs)", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p);
    /* Chiar inaintea recitirii randului, alt cititor (cu un raspuns mai nou al bancii) scrie pe el „se intorc bani, nu stim cati”. */
    let scris = 0;
    const baza = cuInainteDe(2, () => {
      scris++;
      assert.equal(proaspata(p).intors_bani, 0);
      lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { intors_bani: null });
    });
    assert.deepEqual(await ramburseazaPlataEgenius(baza as never, CFG, p, true), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(scris, 1);
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(cereri().length, 0, "a plecat o rambursare peste una pe care randul o stia in curs");
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), []);
  });

  test("⚠⚠ o rambursare deja IN CURS la banca (pornita din portal): nu pleaca alta peste ea; dupa ce aceea cade, rambursarea merge", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "PENDING", cod: "PENDING" }] });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 0);
    assert.equal(proaspata(p).intors_bani, null);
    assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani"]);
    /* Si a doua apasare, cat e inca in curs. */
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 0);

    /* Rambursarea din portal cade: banca arata limpede zero, deci a noastra poate pleca, pe toata suma. */
    b.tranzactii = [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "FAILURE", cod: "DECLINED" }];
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.equal(cereri().length, 1);
    assert.equal(cereri()[0].idTranzactie, "edn-r-1");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠⚠ randul STIE o suma intoarsa, iar la banca e in curs INCA o rambursare: „nu stim cat” al citirii opreste, desi randul tine o suma", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, {
      status: "PARTIALLY_REFUNDED", rambursat: 1000,
      tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 1000 }],
    });
    await intreaba(p);
    assert.equal(proaspata(p).intors_bani, 1000);
    b.tranzactii.push({ tip: "REFUND", id: "portal-2", rezultat: "PENDING", cod: "PENDING", suma: 500 });
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 0, "a plecat o rambursare peste una inca in curs");
    assert.equal(proaspata(p).intors_bani, 1000, "suma stiuta nu se sterge");
    assert.equal(registru().length, 0);
  });

  test("⚠ alte semne ca suma intoarsa nu se poate afla: cerere de rambursare deschisa, rambursari reusite pe care totalul nu le cuprinde, lista lipsa", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p);
    for (const raspuns of [
      () => json(platitaLaBanca(p.id, { status: "REFUND_REQUESTED" })),
      () => json(platitaLaBanca(p.id, { tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 500 }] })),
      () => json(platitaLaBanca(p.id, { tranzactii: null })),
      () => json(platitaLaBanca(p.id, { incasat: 1000 })),
    ]) {
      b.laIntrebare = raspuns;
      assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    }
    assert.equal(cereri().length, 0);
  });

  test("dupa „nu stim cat”, o suma limpede a bancii: pleaca numai restul", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "PENDING", cod: "PENDING", suma: 1000 }] });
    assert.equal((await ramburseaza(p)).ok, false);
    b.status = "PARTIALLY_REFUNDED";
    b.rambursat = 1000;
    b.tranzactii = [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: 1000 }];
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 1413);
    assert.deepEqual(cereri()[0].corp, { apiOperation: "REFUND", transaction: { amount: "14.13", currency: "RON" } });
  });

  test("prea multe rambursari pornite din Edinio pe aceeasi plata: nu se mai inventeaza un id, omul e trimis in portal", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, {
      status: "PARTIALLY_REFUNDED", rambursat: 100,
      tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "edn-r-9999", suma: 100 }],
    });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: "Plata are deja prea multe rambursări pornite din Edinio. Rambursează restul din Merchant Administration." });
    assert.equal(cereri().length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarea din panou: ce raspunde banca la cerere", () => {
  test("banca refuza CEREREA (nu s-a creat nicio tranzactie): banii n-au plecat, registrul nu mai blocheaza, reluarea pleaca sub acelasi id", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: () => eroareBanca("INVALID_REQUEST", { explanation: "Value is invalid.", field: "transaction.amount", validationType: "INVALID" }) });
    const r = await ramburseaza(p);
    assert.equal(r.ok, false);
    assert.match(r.mesaj, /^UniCredit eGenius a refuzat rambursarea \(HTTP 400, INVALID_REQUEST, câmpul „transaction\.amount” \(INVALID\): „Value is invalid\.”\)\. Banii nu au plecat\.$/);
    assert.equal(registru().length, 1);
    assert.equal(registru()[0].stare, "esuat");
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_refuzata", "edn-r-1", "INVALID_REQUEST"]]);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).notificata_la, null);
    assert.equal(cfgInBaza().acces_refuzat_la, "");

    b.laRambursare = executa;
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.idTranzactie), ["edn-r-1", "edn-r-1"]);
    assert.deepEqual(registru().map((x) => x.stare), ["esuat", "reusit"]);
    assert.equal(b.rambursat, 2413);
  });

  test("⚠ banca primeste cererea si RESPINGE rambursarea: banii n-au plecat; urmatoarea incercare ia id-ul urmator", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: respinge });
    assert.deepEqual(await ramburseaza(p), {
      ok: false, mesaj: "UniCredit eGenius a respins rambursarea (DECLINED). Banii nu au plecat. Încearcă din nou ori rambursează din Merchant Administration.",
    });
    assert.equal(registru()[0].stare, "esuat");
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_refuzata", "edn-r-1", "DECLINED"]]);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);

    b.laRambursare = executa;
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.idTranzactie), ["edn-r-1", "edn-r-2"]);
    assert.equal(b.rambursat, 2413);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠⚠ raspunsul la cerere NU AJUNGE: „nu stim”; a doua apasare e OPRITA de registru, fara a doua cerere", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: () => taceBanca() });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: NESTIUTA(p) });
    assert.equal(cereri().length, 1);
    const reg = registru();
    assert.equal(reg.length, 1);
    assert.equal(reg[0].stare, "necunoscut");
    assert.equal(reg[0].referinta_externa, "edn-r-1");
    assert.equal(reg[0].ultima_eroare, NESTIUTA(p));
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_nesigura", "edn-r-1", "RETEA"]]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"]);
    assert.ok(proaspata(p).notificata_la, "plata nu e pusa la intrebat curand");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), []);

    /* A doua apasare: banca nu arata rambursarea (n-a ajuns ori n-o arata inca), deci id-ul e acelasi si registrul opreste. */
    b.laRambursare = executa;
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: BLOCATA_NESTIUTA });
    assert.equal(cereri().length, 1, "a doua cerere de rambursare a plecat la banca");
    assert.equal(b.rambursat, 0);
    assert.equal(registru().length, 1);
    assert.equal(registru()[0].stare, "necunoscut");
    assert.deepEqual(urmaRambursarii(p).slice(2), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_oprita", "edn-r-1", "registru_blocat"]]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"], "cererea oprita nu schimba soarta celei ramase fara raspuns");
  });

  test("la fel un raspuns necitibil ori o eroare de server la cerere: „nu stim”, registrul blocheaza", async () => {
    for (const raspuns of [
      () => new Response("<html>Gateway timeout</html>", { status: 504 }),
      () => eroareBanca("SERVER_FAILED", { explanation: "Internal error" }, 500),
      () => new Response("", { status: 200 }),
      () => json({ oarecare: 1 }),
      () => json({ result: "ERROR" }),
    ]) {
      lumeNoua();
      CFG = cfgProaspat();
      seminte();
      const p = await plataIncasata();
      bancaPlatii(p, { laRambursare: raspuns });
      const r = await ramburseaza(p);
      assert.equal(r.ok, false);
      /* ⚠ Si semnul dinainte (07.12.2026): pagina 504 si corpul gol dau mesaje FARA punct, care curgeau „...: Gateway timeout Nu știm...”. */
      assert.match(r.mesaj, /[.!?] Nu știm dacă rambursarea a ajuns la bancă\. Verifică plata înainte să încerci din nou: în Merchant Administration o găsești după Order ID [0-9a-f-]{36}\.$/);
      assert.doesNotMatch(r.mesaj, /[^.!?] Nu știm/);
      assert.equal(registru()[0].stare, "necunoscut");
      assert.equal(urmaRambursarii(p)[1][0], "rambursare_nesigura");
    }
  });

  test("✅ raspunsul pierdut, dar rambursarea AJUNSESE: prima citire de dupa o gaseste, marcheaza comanda si inchide singura randul de registru", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: (a, x) => { executa(a, x); return taceBanca(); } });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: NESTIUTA(p) });
    assert.equal(b.rambursat, 2413);
    assert.equal(registru()[0].stare, "necunoscut");
    assert.equal(comanda().payment_status, "paid");

    /* Cronul intreaba plata la rularea urmatoare (semnul pus de rambursare). */
    const r = await intreaba(proaspata(p), "cron");
    assert.equal(r.fel === "aplicata" && r.intors, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
    const reg = registru()[0];
    assert.equal(reg.stare, "reusit");
    assert.equal(reg.referinta_externa, "edn-r-1");
    assert.equal(reg.ultima_eroare, null);
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", "edn-r-1", "APPROVED"]);
    assert.equal(istoric(p).at(-1)!.rezultat, "SUCCESS");
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
    assert.equal(proaspata(p).notificata_la, null);

    /* O noua apasare nu mai trimite nimic: banii sunt intorsi. */
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.deja, true);
    assert.equal(cereri().length, 1);
    /* Iar citirile urmatoare nu mai ating registrul si nu mai lungesc istoricul. */
    const lungime = istoric(p).length;
    await intreaba(proaspata(p), "cron");
    assert.equal(istoric(p).length, lungime);
  });

  test("⚠ raspunsul pierdut, iar rambursarea apare apoi RESPINSA la banca: registrul nu mai blocheaza, comerciantul afla ca banii NU au plecat, reluarea ia alt id", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: (a, x) => { respinge(a, x); return taceBanca(); } });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: NESTIUTA(p) });
    assert.equal(registru()[0].stare, "necunoscut");

    const r = await intreaba(proaspata(p), "cron");
    assert.equal(r.fel === "aplicata" && r.intors, 0);
    assert.equal(comanda().payment_status, "paid");
    const reg = registru()[0];
    assert.equal(reg.stare, "esuat");
    assert.equal(reg.ultima_eroare, "rambursarea edn-r-1 apare respinsa la banca (DECLINED)");
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", "edn-r-1", "DECLINED"]);
    assert.deepEqual(titluri(), ["Rambursarea plății UniCredit eGenius a comenzii #0123 nu a reușit"]);
    assert.equal(
      String(notificari()[0].message),
      "Rambursarea pornită din Edinio pentru comanda #0123 nu a reușit: la UniCredit eGenius apare respinsă (DECLINED). Banii NU au plecat către client. "
        + "Dacă mai vrei să-i întorci, încearcă din nou din pagina comenzii, cu butonul de rambursare al plății, ori din Merchant Administration.",
    );
    /* O singura data, oricate citiri ar urma. */
    await intreaba(proaspata(p), "cron");
    await intreaba(proaspata(p), "panou");
    assert.equal(titluri().length, 1);

    b.laRambursare = executa;
    const r2 = await ramburseaza(proaspata(p));
    assert.equal(r2.ok && r2.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.idTranzactie), ["edn-r-1", "edn-r-2"]);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("raspunsul pierdut, iar rambursarea apare INCA IN CURS la banca: nimic nu se inchide pe ghicite; se inchide cand banca o hotaraste", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: (a, x) => { lasaInCurs(a, x); return taceBanca(); } });
    assert.equal((await ramburseaza(p)).ok, false);
    await intreaba(proaspata(p), "cron");
    assert.equal(registru()[0].stare, "necunoscut");
    assert.equal(proaspata(p).intors_bani, null);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"]);
    /* Cat e in curs, o noua apasare nu trimite alta peste ea. */
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 1);

    b.tranzactii = [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "edn-r-1", suma: 2413 }];
    b.rambursat = 2413;
    b.status = "REFUNDED";
    await intreaba(proaspata(p), "cron");
    assert.equal(registru()[0].stare, "reusit");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ raspunsul pierdut si rambursarea NU apare la banca: randul ramane blocat; dupa ce omul il deblocheaza, reluarea pleaca sub ACELASI id", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: () => taceBanca() });
    assert.equal((await ramburseaza(p)).ok, false);
    /* Oricate citiri: banca nu arata tranzactia, deci nu se trage nicio concluzie. */
    await intreaba(proaspata(p), "cron");
    await intreaba(proaspata(p), "cron");
    assert.equal(registru()[0].stare, "necunoscut");
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(p).notificata_la, null, "semnul „de intrebat” se sterge la prima citire aplicata");

    /* Comerciantul verifica in portal si deblocheaza operatia din pagina comenzii (`deblocheazaOperatie`). */
    await lume.baza.rpc("incheie_operatie_externa", { p_id: registru()[0].id, p_business_id: MAGAZIN, p_stare: "esuat", p_eroare: "deblocat de comerciant: nu exista la banca" });
    b.laRambursare = executa;
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.deepEqual(cereri().map((c) => c.idTranzactie), ["edn-r-1", "edn-r-1"]);
    assert.equal(b.rambursat, 2413);
    assert.deepEqual(registru().map((x) => x.stare), ["esuat", "reusit"]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
  });

  test("⚠⚠ banca refuza datele de acces la cerere (HTTP 401): banii n-au plecat, registrul nu blocheaza, platile se opresc si comerciantul afla", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, { laRambursare: () => refuzDeAcces() });
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: ACCES_REFUZAT });
    assert.equal(registru()[0].stare, "esuat");
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_refuzata", "edn-r-1", "HTTP_401"]]);
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.equal(cfgInBaza().legatura_verificata, false);
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.match(String(notificari()[0].message), /Rambursarea NU a plecat\./);
    assert.equal(comanda().payment_status, "paid");
  });

  test("banca primeste rambursarea si o lasa IN CURS: omul afla ca nu s-a incheiat; comanda devine rambursata cand o incheie banca", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, { laRambursare: lasaInCurs });
    assert.deepEqual(await ramburseaza(p), {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Rambursarea de 24,13 lei a fost trimisă la bancă și e încă în curs acolo. Afli când se încheie; comanda se marchează rambursată atunci.",
    });
    assert.equal(registru()[0].stare, "reusit");
    assert.deepEqual(registru()[0].detalii, { suma_bani: 2413, rezultat: "PENDING", cod: "PENDING", plata: p.id });
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare", "edn-r-1", "PENDING"]]);
    assert.equal(proaspata(p).intors_bani, null);
    assert.ok(proaspata(p).notificata_la);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Din plata UniCredit eGenius a comenzii #0123 se întorc bani"]);
    /* Cat e in curs, a doua apasare nu trimite alta. */
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 1);

    b.tranzactii = [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "edn-r-1", suma: 2413 }];
    b.rambursat = 2413;
    b.status = "REFUNDED";
    await intreaba(proaspata(p), "cron");
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(titluri().at(-1), "Comanda #0123 a fost rambursata");
    assert.equal(proaspata(p).notificata_la, null);
  });

  test("plata in plus, rambursare ramasa in curs: mesajul spune ca starea comenzii nu se schimba", async () => {
    seminte({ payment_status: "paid", status: "confirmed", egenius_order_id: ALTA_PLATA });
    const p = await plataPornita();
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    await intreaba(p);
    bancaPlatii(p, { laRambursare: lasaInCurs });
    const r = await ramburseaza(proaspata(p), false);
    assert.equal(r.ok && r.mesaj, "Rambursarea de 24,13 lei a fost trimisă la bancă și e încă în curs acolo. Afli când se încheie. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.");
  });

  test("banca a primit rambursarea, dar intrebarea de dupa nu raspunde: omul afla ca s-a primit; plata e pusa la intrebat curand", async () => {
    seminte();
    const p = await plataIncasata();
    let intrebari = 0;
    const b = bancaPlatii(p);
    b.laIntrebare = (a, x) => (++intrebari === 2 ? taceBanca() : json(stareaBancii(x, a.idPlata)));
    assert.deepEqual(await ramburseaza(p), {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Banca a primit rambursarea de 24,13 lei. Comanda se marchează rambursată la următoarea verificare a plății.",
    });
    assert.equal(b.rambursat, 2413);
    assert.equal(comanda().payment_status, "paid");
    assert.ok(proaspata(p).notificata_la, "plata nu e pusa la intrebat curand");
    await intreaba(proaspata(p), "cron");
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(proaspata(p).notificata_la, null);
  });

  test("⚠⚠ banca a primit rambursarea, dar lista si totalurile ei raman in urma: a doua apasare NU trimite a doua rambursare (registrul o stie plecata)", async () => {
    seminte();
    const p = await plataIncasata();
    let primite = 0;
    /* Banca raspunde „reusit”, dar intrebarile de dupa arata inca starea veche. */
    const b = bancaPlatii(p, { laRambursare: (a, x) => { primite++; return raspunsLaRambursare(a, { ...x, rambursat: 2413 }, "SUCCESS", "APPROVED"); } });
    assert.deepEqual(await ramburseaza(p), {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Banca a primit rambursarea de 24,13 lei. Comanda se marchează rambursată la următoarea verificare a plății.",
    });
    assert.ok(proaspata(p).notificata_la);
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: true, sumaBani: 0, deja: true, mesaj: "Rambursarea fusese deja trimisă la bancă pentru această plată." });
    assert.equal(primite, 1, "a doua rambursare a plecat la banca");
    assert.equal(cereri().length, 1);
    assert.deepEqual(urmaRambursarii(p), [
      ["rambursare_ceruta", "edn-r-1", null], ["rambursare", "edn-r-1", "SUCCESS"],
      ["rambursare_ceruta", "edn-r-1", null], ["rambursare_oprita", "edn-r-1", "deja_trimisa"],
    ]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), [], "cererea oprita nu trebuie sa para una ramasa fara raspuns");
    /* Banca ajunge la zi: citirea urmatoare marcheaza comanda. */
    b.tranzactii.push({ tip: "REFUND", id: "edn-r-1", suma: 2413 });
    b.rambursat = 2413;
    b.status = "REFUNDED";
    await intreaba(proaspata(p), "cron");
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("banca lasa rambursarea in curs, iar intrebarea de dupa nu raspunde: omul afla tot ca e in curs (o spune raspunsul la cerere)", async () => {
    seminte();
    const p = await plataIncasata();
    let intrebate = 0;
    const b = bancaPlatii(p, { laRambursare: lasaInCurs });
    b.laIntrebare = (a, x) => (++intrebate === 2 ? taceBanca() : json(stareaBancii(x, a.idPlata)));
    assert.deepEqual(await ramburseaza(p), {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Rambursarea de 24,13 lei a fost trimisă la bancă și e încă în curs acolo. Afli când se încheie; comanda se marchează rambursată atunci.",
    });
    assert.ok(proaspata(p).notificata_la, "plata nu e pusa la intrebat curand");
    assert.equal(comanda().payment_status, "paid");
  });

  test("banca raspunde „reusit” si arata rambursarea in lista, dar totalul intors e inca in urma: „nu stim cat”, deci omul afla ca e in curs", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p, {
      laRambursare: (a, x) => {
        x.tranzactii.push({ tip: "REFUND", id: a.idTranzactie, suma: sumaCeruta(a) });
        return raspunsLaRambursare(a, { ...x, rambursat: 2413 }, "SUCCESS", "APPROVED");
      },
    });
    assert.deepEqual(await ramburseaza(p), {
      ok: true, sumaBani: 2413, deja: false,
      mesaj: "Rambursarea de 24,13 lei a fost trimisă la bancă și e încă în curs acolo. Afli când se încheie; comanda se marchează rambursată atunci.",
    });
    assert.equal(proaspata(p).intors_bani, null);
    assert.ok(proaspata(p).notificata_la, "plata nu e pusa la intrebat curand");
    assert.equal(comanda().payment_status, "paid");
    /* Cat totalul e in urma, o noua apasare nu trimite alta rambursare. */
    assert.deepEqual(await ramburseaza(proaspata(p)), { ok: false, mesaj: IN_CURS_LA_BANCA });
    assert.equal(cereri().length, 1);
    /* Totalul ajunge la zi: citirea urmatoare marcheaza comanda. */
    b.rambursat = 2413;
    b.status = "REFUNDED";
    await intreaba(proaspata(p), "cron");
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(proaspata(p).intors_bani, 2413);
  });

  test("registrul nu raspunde la rezervare: cererea NU pleaca la banca, iar urma ei se inchide", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p);
    lume.baza.cadeFunctia("rezerva_operatie_externa");
    assert.deepEqual(await ramburseaza(p), { ok: false, mesaj: "Nu am putut porni operatia in siguranta. Incearca din nou peste un minut." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare_oprita", "edn-r-1", "registru_cazut"]]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
    assert.ok(lume.jurnal.some((j) => j.action === "cuRegistru.rezerva" && j.severity === "critical"));
    /* Reluarea merge. */
    const r = await ramburseaza(proaspata(p));
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.equal(cereri().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarea din panou: doua deodata", () => {
  test("⚠⚠ doua apasari sosite in aceeasi clipa: o singura rambursare pleaca la banca", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p);
    const rezultate = await Promise.all([ramburseaza(p), ramburseaza(p)]);
    assert.equal(cereri().length, 1, "doua rambursari au plecat la banca");
    assert.equal(b.rambursat, 2413, "banii s-au intors de doua ori");
    assert.equal(rezultate.filter((r) => r.ok && !r.deja).length, 1);
    assert.equal(registru().filter((x) => x.stare === "reusit").length, 1);
    assert.equal(comanda().payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
  });

  test("⚠⚠ cinci apasari deodata: tot una singura", async () => {
    seminte();
    const p = await plataIncasata();
    const b = bancaPlatii(p);
    await Promise.all([ramburseaza(p), ramburseaza(p), ramburseaza(p), ramburseaza(p), ramburseaza(p)]);
    assert.equal(cereri().length, 1);
    assert.equal(b.rambursat, 2413);
  });

  test("⚠⚠ a doua apasare soseste CAT PRIMA ASTEAPTA BANCA: trece de randul platii, dar o opreste registrul, fara a doua cerere", async () => {
    seminte();
    const p = await plataIncasata();
    let aDoua: Awaited<ReturnType<typeof ramburseaza>> | null = null;
    const b = bancaPlatii(p, {
      laRambursare: async (a, x) => {
        /* Banca n-a executat inca nimic: a doua apasare vede aceeasi stare si alege acelasi id. */
        if (!aDoua) aDoua = await ramburseaza(proaspata(p));
        return executa(a, x);
      },
    });
    const prima = await ramburseaza(p);
    assert.deepEqual(aDoua, { ok: false, mesaj: BLOCATA_IN_LUCRU });
    assert.equal(prima.ok && prima.sumaBani, 2413);
    assert.equal(cereri().length, 1, "a doua rambursare a plecat la banca");
    assert.equal(b.rambursat, 2413);
    assert.equal(registru().length, 1);
    assert.equal(registru()[0].stare, "reusit");
    /* Urma primei rambursari nu s-a pierdut, desi randul s-a miscat sub ea. */
    assert.deepEqual(urmaRambursarii(p), [
      ["rambursare_ceruta", "edn-r-1", null],
      ["rambursare_ceruta", "edn-r-1", null], ["rambursare_oprita", "edn-r-1", "registru_blocat"],
      ["rambursare", "edn-r-1", "SUCCESS"],
    ]);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ o NOTIFICARE a bancii sosita in timpul cererii nu pierde urma rambursarii din istoric", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, {
      laRambursare: async (a, x) => {
        const r = executa(a, x);
        await noteazaNotificareaEgenius(lume.baza as never, proaspata(p), { idNotificare: "n-1", incercare: "1" });
        return r;
      },
    });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare", "edn-r-1", "SUCCESS"]]);
    assert.ok(istoric(p).some((i) => i.fel === "notificare"));
    assert.equal(proaspata(p).notificata_la, null, "intrebarea de dupa rambursare a inceput dupa notificare, deci ii sterge semnul");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ o citire sosita CAT cererea e in zbor (notificarea bancii) nu atinge randul de registru al apelului: nicio alarma falsa", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p, {
      laRambursare: async (a, x) => {
        const r = executa(a, x);
        /* Banca a executat deja; notificarea ei ne ajunge inaintea raspunsului la cerere. */
        const citire = await intreaba(proaspata(p), "notificare");
        assert.equal(citire.fel === "aplicata" && citire.intors, 2413);
        assert.equal(registru()[0].stare, "in_curs", "citirea a inchis randul de registru al unui apel inca in zbor");
        return r;
      },
    });
    const r = await ramburseaza(p);
    assert.equal(r.ok && r.sumaBani, 2413);
    assert.equal(registru()[0].stare, "reusit");
    assert.ok(!lume.jurnal.some((j) => j.action.startsWith("cuRegistru")), "registrul a scris o alarma");
    assert.deepEqual(urme(), []);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);
    assert.deepEqual(urmaRambursarii(p), [["rambursare_ceruta", "edn-r-1", null], ["rambursare", "edn-r-1", "SUCCESS"]]);
  });

  test("⚠ plata se schimba intre citirea ei si tinerea de minte a cererii (o notificare): nu pleaca nimic", async () => {
    seminte();
    const p = await plataIncasata();
    bancaPlatii(p);
    const adevarata = lume.baza;
    /* Chiar inaintea scrierii care tine minte cererea, altcineva atinge randul. */
    const cuMiscare = new Proxy(adevarata, {
      get(tinta, cheie) {
        if (cheie === "from") {
          return (tabel: string) => {
            const q = tinta.from(tabel);
            if (tabel !== "egenius_plati") return q;
            const scrie = q.update.bind(q);
            q.update = ((valori: Record<string, unknown>) => {
              const ist = Array.isArray(valori.istoric) ? (valori.istoric as Array<Record<string, unknown>>) : [];
              if (ist.at(-1)?.fel === "rambursare_ceruta") {
                tinta.executa(tinta.from("egenius_plati").update({ notificata_la: new Date().toISOString() }).eq("id", p.id));
              }
              return scrie(valori);
            }) as typeof q.update;
            return q;
          };
        }
        const v = Reflect.get(tinta, cheie, tinta) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(tinta) : v;
      },
    });
    const r = await ramburseazaPlataEgenius(cuMiscare as never, CFG, p, true);
    assert.deepEqual(r, { ok: false, mesaj: "Plata s-a schimbat chiar acum (o notificare ori o altă rambursare). Nu am trimis nimic. Încearcă din nou peste câteva secunde." });
    assert.equal(cereri().length, 0);
    assert.equal(registru().length, 0);
    assert.deepEqual(urmaRambursarii(p), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("rambursarile ramase fara raspuns se lamuresc la o citire de mai tarziu", () => {
  /** O plata cu o rambursare ceruta din panou a carei soarta nu e scrisa nicaieri (apelul s-a intrerupt). */
  async function cuCerereIntrerupta(varstaRegistru: number): Promise<RandPlata> {
    const p = await plataIncasata();
    await schimbaPlata(p, { istoric: [...(p.istoric as unknown[]), { la: peste(-varstaRegistru), fel: "rambursare_ceruta", id: "edn-r-1", suma_bani: 2413 }] as never });
    lume.baza.executa(lume.baza.from("operatii_externe").insert({
      business_id: MAGAZIN, order_id: COMANDA, fel: "rambursare", furnizor: "egenius", cheie: cheieRambursariiEgenius(p.id, "edn-r-1"),
      stare: "in_curs", creat_la: peste(-varstaRegistru),
    }));
    return proaspata(p);
  }
  const cuRambursareaExecutata = (p: RandPlata) => bancaPlatii(p, {
    status: "REFUNDED", rambursat: 2413, tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "REFUND", id: "edn-r-1", suma: 2413 }],
  });

  test("⚠ apelul s-a intrerupt dupa ce cererea a plecat (rand de registru ramas „in lucru” de zece minute): citirea il inchide dupa ce arata banca", async () => {
    seminte();
    const p = await cuCerereIntrerupta(10 * MIN);
    cuRambursareaExecutata(p);
    await intreaba(p, "cron");
    assert.equal(registru()[0].stare, "reusit");
    assert.equal(registru()[0].referinta_externa, "edn-r-1");
    assert.deepEqual(urmaRambursarii(p).at(-1), ["rambursare_lamurita", "edn-r-1", "APPROVED"]);
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ un rand de registru „in lucru” de mai putin de trei minute e al unui apel inca in zbor: nu se atinge, iar soarta ramane de aflat", async () => {
    seminte();
    const p = await cuCerereIntrerupta(1 * MIN);
    cuRambursareaExecutata(p);
    await intreaba(p, "cron");
    assert.equal(registru()[0].stare, "in_curs");
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"]);
    /* Banii intorsi se aplica oricum: regula despre bani nu atarna de registru. */
    assert.equal(comanda().payment_status, "refunded");
  });

  test("registrul nu raspunde la citire ori la incheiere: se scrie o urma si se reia la citirea urmatoare", async () => {
    seminte();
    const p = await cuCerereIntrerupta(10 * MIN);
    cuRambursareaExecutata(p);
    lume.baza.cade("operatii_externe", "select");
    await intreaba(p, "cron");
    assert.equal(registru()[0].stare, "in_curs");
    assert.equal(urme("error").length, 1);
    assert.match(urme("error")[0].message, /^registrul nu s-a putut citi pentru rambursarea edn-r-1/);

    lume.baza.cadeFunctia("incheie_operatie_externa");
    await intreaba(proaspata(p), "cron");
    assert.equal(registru()[0].stare, "in_curs");
    assert.equal(urme("error").length, 2);
    assert.match(urme("error")[1].message, /randul ei de registru nu s-a putut incheia/);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"]);

    await intreaba(proaspata(p), "cron");
    assert.equal(registru()[0].stare, "reusit");
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
  });

  test("o tranzactie cu acelasi id, dar de ALT fel decat rambursarea, nu lamureste nimic", async () => {
    seminte();
    const p = await cuCerereIntrerupta(10 * MIN);
    bancaPlatii(p, { tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "PAYMENT" }, { tip: "CAPTURE", id: "edn-r-1", suma: 0 }] });
    await intreaba(p, "cron");
    assert.equal(registru()[0].stare, "in_curs");
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), ["edn-r-1"]);
  });

  test("⚠ lamurirea atinge NUMAI randul de registru al rambursarii ei: alte operatii ramase fara raspuns (alta cheie, alt magazin) raman cum erau", async () => {
    seminte();
    const p = await cuCerereIntrerupta(10 * MIN);
    const demult = peste(-10 * MIN);
    for (const rand of [
      { business_id: MAGAZIN, order_id: COMANDA, fel: "awb", furnizor: "sameday", cheie: "awb:sameday:altceva", stare: "necunoscut", creat_la: demult },
      { business_id: MAGAZIN, order_id: COMANDA, fel: "rambursare", furnizor: "egenius", cheie: cheieRambursariiEgenius(p.id, "edn-r-2"), stare: "necunoscut", creat_la: demult },
      { business_id: "alt-magazin", order_id: null, fel: "rambursare", furnizor: "egenius", cheie: cheieRambursariiEgenius(p.id, "edn-r-1"), stare: "necunoscut", creat_la: demult },
    ]) lume.baza.executa(lume.baza.from("operatii_externe").insert(rand));
    cuRambursareaExecutata(p);
    await intreaba(p, "cron");
    assert.deepEqual(registru().map((x) => x.stare), ["reusit", "necunoscut", "necunoscut", "necunoscut"]);
    assert.deepEqual(urme(), []);
    assert.deepEqual(rambursariNeincheiate(proaspata(p).istoric), []);
  });

  test("`rambursariNeincheiate`: hotaraste ultima intrare a fiecarui id; o cerere oprita lasa soarta de dinainte", () => {
    const i = (fel: string, id: unknown = "edn-r-1") => ({ la: "x", fel, id });
    assert.deepEqual(rambursariNeincheiate([]), []);
    assert.deepEqual(rambursariNeincheiate(null), []);
    assert.deepEqual(rambursariNeincheiate("text" as never), []);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta")] as never), ["edn-r-1"]);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_nesigura")] as never), ["edn-r-1"]);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare")] as never), []);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_refuzata")] as never), []);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_nesigura"), i("rambursare_lamurita")] as never), []);
    /* Reluata sub acelasi id dupa un refuz al cererii, si ramasa fara raspuns. */
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_refuzata"), i("rambursare_ceruta"), i("rambursare_nesigura")] as never), ["edn-r-1"]);
    /* O cerere oprita de registru nu schimba soarta de dinaintea ei. */
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare"), i("rambursare_ceruta"), i("rambursare_oprita")] as never), []);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_nesigura"), i("rambursare_ceruta"), i("rambursare_oprita")] as never), ["edn-r-1"]);
    assert.deepEqual(rambursariNeincheiate([i("rambursare_ceruta"), i("rambursare_oprita")] as never), []);
    /* Fiecare id cu soarta lui; numai id-urile puse de noi; alte feluri de intrari nu se socotesc. */
    assert.deepEqual(
      rambursariNeincheiate([
        i("rambursare_ceruta", "edn-r-1"), i("rambursare", "edn-r-1"), i("rambursare_ceruta", "edn-r-2"), i("rambursare_ceruta", "portal-1"),
        i("rambursare_ceruta", 7), i("cron", "edn-r-3"), null, "x", [1], { fel: "rambursare_ceruta" },
      ] as never),
      ["edn-r-2"],
    );
  });
});
