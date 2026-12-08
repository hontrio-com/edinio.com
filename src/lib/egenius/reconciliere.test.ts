import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  CFG_BRUT, MAGAZIN, MID, MIN, ORA, PROPRIETAR,
  autorizareaAsteptata, cfgInBaza, comandaLaBanca, cuInainteDe, cuInterogarea, eroareBanca, inCursLaBanca, inchideLumea, indicator, istoric, json, lume,
  lumeNoua, necunoscutaLaBanca, notificari, plati, platitaLaBanca, preautorizataLaBanca, proaspata, refuzDeAcces, respinsaLaBanca, seminte,
  sesiune, taceBanca, titluri, urme,
  type ApelBanca,
} from "./lumea-de-proba";
import { citesteConfigEgenius } from "./config";
import {
  cadentaPazei, deCandNuSeStie, imparte, linisteaDeschisei, linisteaInchisei, linisteaNemarcatei, linisteaNestiutei, linisteaSemnului,
  reconciliazaEgenius,
} from "./reconciliere";
import { MOTIV_PORNIRE_NEINCHEIATA, type RandPlata } from "./server";

/*
 * ═══ RECONCILIEREA UNICREDIT EGENIUS, RULATA CAP-COADA PE O BAZA IN MEMORIE ═══
 *
 * Functia ADEVARATA a cronului (`reconciliazaEgenius`), cu interogarile ei adevarate, pe baza de proba a proiectului
 * (filtrele chiar aleg randuri, scrierile chiar se intampla) si cu banca inlocuita la nivel de `fetch`
 * (`lumea-de-proba.ts`). Se masoara STAREA de dupa (plata, comanda, vestile catre comerciant, jurnalul), ce cereri au
 * plecat la banca si socoteala intoarsa de rulare.
 *
 * ⚠ DE CE E RULATA, nu doar recenzata: notificarea bancii e optionala si e numai un semnal, deci cronul e drumul pe
 * care o plata ajunge pe comanda cand clientul inchide fereastra, si singurul loc in care se afla sigur de banii
 * intorsi din portalul bancii. O regula stricata aici (o plata inchisa fara raspunsul bancii, o trecere care nu mai
 * intreaba) nu ar suna nicaieri.
 *
 * ⚠ Raspunsurile bancii au forma din referinta ei (versiunea 100); nimic de aici nu a fost masurat pe un cont al
 * bancii. Datele de acces sunt nascocite.
 *
 * ⚠ Varstele se dau fata de ACUM (cronul citeste ceasul adevarat). Interogarile cronului ruleaza pe copia din memorie
 * a filtrelor PostgREST (`or`, `orders!inner`, `nullsFirst`: `lib/probe/baza-in-memorie.ts`).
 */

const ZI = 24 * ORA;

/** Al doilea magazin: alt cont la aceeasi banca. ID-ul lui nu are prefixul TEST (un cont „real”, nascocit). */
const MAGAZIN_2 = "00000000-0000-4000-8000-0000000000b2";
const MID_2 = "EDINIOREAL02";
const CFG_2 = { ...CFG_BRUT, merchant_id: MID_2, versiune_acces: "versiunea-2" };
/** Datele de acces refuzate de banca, asa cum le lasa intrerupatorul in configurarea salvata. */
const REFUZATA = { ...CFG_BRUT, acces_refuzat_la: "2026-12-07T10:00:00.000Z", acces_refuzat_mesaj: "HTTP 401", legatura_verificata: false };
/** Id-ul altei plati eGenius: comanda care il poarta e incasata prin acea plata. */
const ALTA_PLATA = "00000000-0000-4000-8000-00000000aaaa";

const NIMIC = { ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, sarite: 0 };
const ACTIUNE = "egenius-reconciliere";
const VESTE_NEVERIFICATE = "UniCredit eGenius: plăți pe care nu le-am putut verifica";
const VESTE_OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";
const MOTIV_EXPIRATA = "Pagina de plată a expirat fără ca plata să fie făcută.";

type Raspuns = (a: ApelBanca) => Rand | Response;
/** Ce raspunde banca despre fiecare plata (dupa id-ul ei). O plata fara raspuns pregatit nu are voie sa fie intrebata. */
let banca: Map<string, Raspuns>;
let neasteptate: string[];
let nrComenzi: number;
let nrPlati: number;

/* Raspunsurile bancii. Fiecare poarta ID-ul de comerciant intrebat: clientul nostru refuza un raspuns despre alt cont. */
const platitaAcum: Raspuns = (a) => platitaLaBanca(a.idPlata, { comerciant: a.comerciant });
/** Banca cunoaste comanda, dar pe ea nu s-a intamplat nimic: niciun ban, nicio tranzactie. */
const nimicLaBanca: Raspuns = (a) => comandaLaBanca(a.idPlata, { comerciant: a.comerciant });
const respinsaAcum: Raspuns = (a) => respinsaLaBanca(a.idPlata, { comerciant: a.comerciant });
const inCursAcum: Raspuns = (a) => inCursLaBanca(a.idPlata, { comerciant: a.comerciant });
const preautorizataAcum: Raspuns = (a) => preautorizataLaBanca(a.idPlata, { comerciant: a.comerciant });
/** O tranzactie care poate lua bani, inca nehotarata la banca. */
const cuPlataNehotarata: Raspuns = (a) => comandaLaBanca(a.idPlata, {
  comerciant: a.comerciant, tranzactii: [{ tip: "PAYMENT", rezultat: "PENDING", cod: "PENDING" }],
});
/** Banca nu da niciun raspuns la timp. */
const tace: Raspuns = () => taceBanca();
const necunoscuta: Raspuns = () => necunoscutaLaBanca();
const accesRefuzat: Raspuns = () => refuzDeAcces();
/** Un refuz al intrebarii care NU priveste datele de acces. */
const altRefuz: Raspuns = () => eroareBanca("REQUEST_REJECTED", { explanation: "Request rejected by the gateway" });
/** Un raspuns din care nu se poate hotari nimic: lipseste un total. */
const neinteles: Raspuns = (a) => comandaLaBanca(a.idPlata, { comerciant: a.comerciant, incasat: null });
/** Plata incasata, din care s-au intors `bani` (rambursare facuta din portalul bancii). */
const rambursata = (bani: number): Raspuns => (a) => platitaLaBanca(a.idPlata, {
  comerciant: a.comerciant, status: bani >= 2413 ? "REFUNDED" : "PARTIALLY_REFUNDED", rambursat: bani,
  tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", suma: bani }],
});
/** Plata incasata, cu o rambursare inca nehotarata la banca: se intorc bani, nu stim inca daca si cati. */
const cuRambursareInCurs: Raspuns = (a) => platitaLaBanca(a.idPlata, {
  comerciant: a.comerciant, tranzactii: [{ tip: "PAYMENT" }, { tip: "REFUND", id: "portal-1", rezultat: "PENDING", cod: "PENDING" }],
});
/** Plata incasata si contestata de platitor la banca lui. */
const contestata: Raspuns = (a) => platitaLaBanca(a.idPlata, { comerciant: a.comerciant, status: "DISPUTED" });

const inUrma = (ms: number) => new Date(Date.now() - ms).toISOString();

async function comandaNoua(x: Partial<Rand> = {}): Promise<Rand> {
  nrComenzi++;
  const { data, error } = await lume.baza.from("orders").insert({
    id: `00000000-0000-4000-8000-0000000c${String(nrComenzi).padStart(4, "0")}`, business_id: MAGAZIN,
    order_number: `#${1000 + nrComenzi}`, total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "egenius", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    egenius_order_id: null, updated_at: null, ...x,
  }).select("*").single();
  assert.equal(error, null);
  return data as Rand;
}

type DePlata = Partial<RandPlata> & { comanda?: Rand; creataAcum?: number; atinsaAcum?: number };

/**
 * O plata, pe comanda data ori pe una noua. Fara alte date: trimisa clientului acum 25 de minute (pagina bancii mai
 * poate fi folosita), neatinsa de 15 minute, deci la rand in rularea asta.
 */
async function plata(x: DePlata = {}): Promise<RandPlata> {
  const { comanda: comandaData, creataAcum = 25 * MIN, atinsaAcum = 15 * MIN, ...rest } = x;
  const c = comandaData ?? await comandaNoua(rest.business_id ? { business_id: rest.business_id } : {});
  const n = ++nrPlati;
  const { data, error } = await lume.baza.from("egenius_plati").insert({
    business_id: c.business_id, order_id: c.id, order_number: c.order_number, mediu: "test", merchant_id: MID, operatie: "PURCHASE",
    suma_bani: 2413, stare: "trimisa", sesiune_id: sesiune(n), indicator_succes: indicator(n),
    created_at: inUrma(creataAcum), updated_at: inUrma(atinsaAcum), valabila_pana: inUrma(creataAcum - 30 * MIN),
    istoric: [{ la: inUrma(creataAcum), fel: "inregistrata", stare: "trimisa" }],
    ...rest,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

/** O plata a celui de-al doilea magazin. */
const plata2 = (x: DePlata = {}) => plata({ business_id: MAGAZIN_2, mediu: "live", merchant_id: MID_2, ...x });

const INCASATA = { stare: "platita", status_banca: "CAPTURED", incasat_bani: 2413, autorizat_bani: 2413 } as const;

/**
 * O plata incasata acum doua ore, care a platit comanda ei; paza banilor intorsi n-a intrebat-o inca niciodata. Cu
 * `egenius_order_id` dat anume in `comanda`, comanda ramane legata de ce s-a dat (o alta plata, ori nimic).
 */
async function incasata(x: DePlata = {}, comanda: Partial<Rand> = {}): Promise<RandPlata> {
  const c = await comandaNoua({ payment_status: "paid", status: "confirmed", ...(x.business_id ? { business_id: x.business_id } : {}), ...comanda });
  const p = await plata({ comanda: c, ...INCASATA, creataAcum: 2 * ORA, atinsaAcum: 115 * MIN, ...x });
  if (!("egenius_order_id" in comanda)) lume.baza.schimba("orders", (r) => r.id === c.id, { egenius_order_id: p.id });
  return p;
}

/**
 * O plata incasata a carei comanda a ramas NEMARCATA (baza a cazut intre scrierea platii si marcarea comenzii):
 * pornita acum 40 de minute, neatinsa de 15, intrebata de paza acum zece minute (deci numai trecerea 3 o mai cere).
 */
async function nemarcata(x: DePlata = {}, comanda: Partial<Rand> = {}): Promise<RandPlata> {
  const c = await comandaNoua(comanda);
  return plata({ comanda: c, ...INCASATA, creataAcum: 40 * MIN, atinsaAcum: 15 * MIN, interogata_la: inUrma(10 * MIN), ...x });
}

/**
 * O plata incasata despre care nu stim cat s-a intors (o rambursare in curs la banca), de `deCat` incoace. Paza a
 * intrebat-o acum zece minute, deci numai trecerea 4 o mai cere.
 */
const nestiuta = (deCat: number, x: DePlata = {}) => incasata({
  intors_bani: null, interogata_la: inUrma(10 * MIN), creataAcum: deCat + 2 * ORA,
  istoric: [
    { la: inUrma(deCat + 2 * ORA), fel: "inregistrata", stare: "trimisa" },
    { la: inUrma(deCat), fel: "cron", stare: "platita", status: "CAPTURED", intors: "necunoscut" },
    { la: inUrma(deCat / 2), fel: "notificare", stare: "platita", status: "REFUND_REQUESTED" },
  ],
  ...x,
});

const comandaLui = (p: Pick<RandPlata, "order_id">) => lume.baza.randuri("orders").find((r) => r.id === p.order_id)!;
const cfg2InBaza = () => citesteConfigEgenius(lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN_2)?.egenius_config ?? null);
const puneConfig = (cfg: Rand | null, magazin = MAGAZIN) => lume.baza.schimba("store_settings", (r) => r.business_id === magazin, { egenius_config: cfg });
const apeluriDespre = (p: Pick<RandPlata, "id">) => lume.apeluri.filter((a) => a.idPlata === p.id);
/** Platile intrebate, in ordinea intrebarilor. */
const intrebateLaRand = () => lume.apeluri.map((a) => a.idPlata);
const raspunde = (p: RandPlata, cum: Raspuns) => { banca.set(p.id, cum); return p; };
/** O rulare a cronului. Fara alt buget: un minut, ca niciuna sa nu se opreasca din lipsa de timp. */
const ruleaza = (bugetMs = MIN, admin: unknown = lume.baza) => reconciliazaEgenius(admin as never, { bugetMs });
/** Da inapoi `updated_at` al platii (de mana, fara declansator): ca si cum de la ultima scriere ar fi trecut `ms`. */
const neatinsaDe = (p: Pick<RandPlata, "id">, ms: number, cu: Partial<RandPlata> = {}) =>
  lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { updated_at: inUrma(ms), ...cu });
/** O clipa scrisa de cron e „cam acum minus `inUrmaMs`” (cu un minut de joc in fiecare parte). */
function cam(clipa: string | null, inUrmaMs: number, ce: string): void {
  assert.ok(clipa, `${ce}: nu s-a scris nimic`);
  const departe = Math.abs(Date.parse(clipa!) - (Date.now() - inUrmaMs));
  assert.ok(departe < MIN, `${ce}: ${clipa} e la ${Math.round(departe / 1000)} s de unde trebuia`);
}
/** Urmele lasate de cron in jurnal pentru NOI (nu oglinzile vestilor catre comerciant), dupa inceputul mesajului. */
const urmeCu = (inceput: string) => lume.jurnal.filter((j) => j.action === ACTIUNE && j.message.startsWith(inceput));

/*
 * `cuInterogarea(aCata, raspuns)` (`lumea-de-proba.ts`) inlocuieste a `aCata` interogare pe `egenius_plati` a rularii
 * cu un raspuns dat. Cele cinci citiri de la inceput sunt interogarile 1-5 (semnele, deschisele, nemarcatele,
 * nestiutele, inchisele), in ordinea din cod.
 */

beforeEach(async () => {
  lumeNoua();
  seminte();
  await lume.baza.from("businesses").insert({ id: MAGAZIN_2, user_id: PROPRIETAR, slug: "atelier-real", business_name: "Atelier Real SRL", store_name: "Atelier Real" });
  await lume.baza.from("store_settings").insert({ business_id: MAGAZIN_2, egenius_config: { ...CFG_2 } });
  banca = new Map();
  neasteptate = [];
  nrComenzi = 0;
  nrPlati = 0;
  lume.peBanca = (a) => {
    const cum = a.fel === "intrebare" ? banca.get(a.idPlata) : undefined;
    if (!cum) {
      neasteptate.push(`${a.fel} ${a.idPlata}`);
      return taceBanca();
    }
    const r = cum(a);
    return r instanceof Response ? r : json(r);
  };
});
afterEach(async () => {
  await inchideLumea();
  /* Cronul numai intreaba (nu porneste plati, nu ramburseaza), si numai platile care trebuiau intrebate. */
  assert.deepEqual(neasteptate, [], "banca a primit o cerere care nu trebuia sa plece");
  /* Fiecare intrebare pleaca pe contul platii, cu parola magazinului ei. */
  for (const a of lume.apeluri) {
    assert.equal(a.comerciant, plati().find((p) => p.id === a.idPlata)?.merchant_id, "intrebarea a plecat pe alt cont decat al platii");
    assert.equal(a.autorizare, autorizareaAsteptata(a.comerciant));
  }
});

// ═══════════════════════════════════════════════════════════════════════════

describe("o rulare fara nimic de facut", () => {
  test("nicio plata: nimic intrebat, nimic scris", async () => {
    const panaAcum = lume.baza.jurnal.length;
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(lume.baza.jurnal.slice(panaAcum).filter((j) => j.operatie !== "select"), []);
    assert.deepEqual(lume.jurnal, []);
  });

  test("platile care nu mai au nimic de aflat nu se ating: cea neajunsa la banca, cea inchisa de mai bine de o zi, cea incasata si intrebata de curand", async () => {
    const p = [
      await plata({ stare: "eroare", sesiune_id: null, creataAcum: 3 * ORA, atinsaAcum: 3 * ORA }),
      await plata({ stare: "expirata", creataAcum: 27 * ORA, atinsaAcum: 20 * ORA }),
      await plata({ stare: "respinsa", creataAcum: 27 * ORA, atinsaAcum: 20 * ORA }),
      await incasata({ interogata_la: inUrma(10 * MIN) }),
    ];
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(p.map((x) => proaspata(x).updated_at), p.map((x) => x.updated_at));
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 2: platile deschise", () => {
  test("✅ clientul a platit si a inchis fereastra: cronul afla de la banca si comanda devine platita", async () => {
    const p = raspunde(await plata(), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(Number(proaspata(p).incasat_bani), 2413);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).egenius_order_id, p.id);
    assert.equal(apeluriDespre(p).length, 1);
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme(), []);
    /* Istoricul spune cine a aflat: cronul. */
    assert.ok(istoric(p).some((x) => x.fel === "cron" && x.stare === "platita"), "istoricul nu spune ca a aflat cronul");
  });

  test("neplatita dupa moartea paginii: `expirata`; respinsa de banca: `respinsa`; comenzile raman neplatite", async () => {
    const goala = raspunde(await plata({ creataAcum: 70 * MIN, atinsaAcum: 12 * MIN }), nimicLaBanca);
    const refuzata = raspunde(await plata({ creataAcum: 70 * MIN, atinsaAcum: 11 * MIN }), respinsaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, intrebate: 2, inchise: 2 });
    assert.equal(proaspata(goala).stare, "expirata");
    assert.equal(proaspata(goala).motiv, MOTIV_EXPIRATA);
    assert.equal(proaspata(refuzata).stare, "respinsa");
    assert.equal(proaspata(refuzata).cod_refuz, "DECLINED");
    for (const p of [goala, refuzata]) assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ cat pagina bancii mai poate fi folosita, o plata fara bani NU se inchide: nici goala, nici cu un card refuzat, nici cu 3-D Secure pornit", async () => {
    const goala = raspunde(await plata(), nimicLaBanca);
    const refuzata = raspunde(await plata({ atinsaAcum: 14 * MIN }), respinsaAcum);
    const inCurs = raspunde(await plata({ atinsaAcum: 13 * MIN }), inCursAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, intrebate: 3 });
    assert.equal(proaspata(goala).stare, "trimisa");
    assert.equal(proaspata(refuzata).stare, "trimisa");
    assert.equal(proaspata(refuzata).cod_refuz, "DECLINED");
    assert.equal(proaspata(inCurs).stare, "in_curs");
    for (const p of [goala, refuzata, inCurs]) {
      assert.equal(proaspata(p).motiv, null);
      cam(proaspata(p).updated_at, 0, "plata intrebata isi socoteste pauza de la intrebare");
    }
  });

  test("⚠⚠ o tranzactie nehotarata la banca tine plata „in curs” si dupa moartea paginii: banii pot aparea", async () => {
    const p = raspunde(await plata({ creataAcum: 3 * ORA, atinsaAcum: 56 * MIN }), cuPlataNehotarata);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comandaLui(p).payment_status, "unpaid");
  });

  test("⚠ fiecare plata are pauza ei dupa varsta: cea abia intrebata nu se intreaba din nou; cele mai de demult atinse intai", async () => {
    const laRand = {
      tanara: await plata({ creataAcum: 25 * MIN, atinsaAcum: 8 * MIN }),
      deTreiOre: await plata({ creataAcum: 3 * ORA, atinsaAcum: 56 * MIN }),
      deDouaZile: await plata({ creataAcum: 2 * ZI, atinsaAcum: 6 * ORA + MIN }),
      deCinciZile: await plata({ creataAcum: 5 * ZI, atinsaAcum: ZI + MIN }),
    };
    const inPauza = [
      await plata({ creataAcum: 25 * MIN, atinsaAcum: 6 * MIN }),
      await plata({ creataAcum: 3 * ORA, atinsaAcum: 50 * MIN }),
      await plata({ creataAcum: 2 * ZI, atinsaAcum: 5 * ORA }),
      await plata({ creataAcum: 5 * ZI, atinsaAcum: 23 * ORA }),
    ];
    /* Mai veche de 15 zile: nu se mai citeste deloc. */
    const preaVeche = await plata({ creataAcum: 16 * ZI, atinsaAcum: 2 * ZI });
    for (const p of Object.values(laRand)) raspunde(p, nimicLaBanca);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 8, intrebate: 4, inchise: 3 });
    assert.deepEqual(intrebateLaRand(), [laRand.deCinciZile.id, laRand.deDouaZile.id, laRand.deTreiOre.id, laRand.tanara.id]);
    assert.equal(proaspata(laRand.tanara).stare, "trimisa");
    for (const p of [...inPauza, preaVeche]) assert.equal(proaspata(p).updated_at, p.updated_at, "o plata in pauza a fost atinsa");
  });

  test("pauzele, pe trepte: la fiecare rulare cat traieste pagina, apoi din ora in ora, la sase ore, zilnic; pre-autorizarea din ora in ora o zi", () => {
    assert.equal(linisteaDeschisei("trimisa", 0), 7 * MIN);
    assert.equal(linisteaDeschisei("in_curs", 75 * MIN - 1), 7 * MIN);
    assert.equal(linisteaDeschisei("trimisa", 75 * MIN), 55 * MIN);
    assert.equal(linisteaDeschisei("in_curs", ZI - 1), 55 * MIN);
    assert.equal(linisteaDeschisei("trimisa", ZI), 6 * ORA);
    assert.equal(linisteaDeschisei("trimisa", 3 * ZI - 1), 6 * ORA);
    assert.equal(linisteaDeschisei("trimisa", 3 * ZI), ZI);
    assert.equal(linisteaDeschisei("preautorizata", 0), 55 * MIN);
    assert.equal(linisteaDeschisei("preautorizata", ZI - 1), 55 * MIN);
    assert.equal(linisteaDeschisei("preautorizata", ZI), 6 * ORA);
    assert.equal(linisteaDeschisei("preautorizata", 10 * ZI), 6 * ORA);
    /* ⚠ Sub ritmul cronului (zece minute), cu loc pentru o rulare inceata: altfel plata ar sari o rulare. */
    assert.ok(linisteaDeschisei("trimisa", 0) <= 8 * MIN);
  });

  test("✅ o pre-autorizare incasata de comerciant din portalul bancii ajunge pe comanda", async () => {
    const p = raspunde(await plata({
      stare: "preautorizata", operatie: "AUTHORIZE", status_banca: "AUTHORIZED", autorizat_bani: 2413, semnal: "asteapta_incasarea",
      creataAcum: 5 * ORA, atinsaAcum: 56 * MIN,
    }), (a) => platitaLaBanca(a.idPlata, { tranzactii: [{ tip: "AUTHENTICATION" }, { tip: "AUTHORIZATION" }, { tip: "CAPTURE" }] }));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).egenius_order_id, p.id);
    /* Devenita „platita” in rularea asta, e si in randul de paza: nu se intreaba a doua oara, isi ia doar locul. */
    assert.equal(apeluriDespre(p).length, 1);
    cam(proaspata(p).interogata_la, 0, "plata abia lamurita isi ia locul in randul de paza");
  });

  test("o pre-autorizare neincasata ramane deschisa: se intreaba din ora in ora, iar comerciantul afla o singura data", async () => {
    const p = raspunde(await plata(), preautorizataAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), [`Plata UniCredit eGenius a comenzii ${p.order_number} e pre-autorizată: încaseaz-o din Merchant Administration`]);
    neatinsaDe(p, 50 * MIN);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1 });
    neatinsaDe(p, 56 * MIN);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(apeluriDespre(p).length, 2);
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(titluri().length, 1, "aceeasi veste s-a spus de doua ori");
  });

  test("⚠ o plata „creata” fara raspunsul bancii, mai veche de doua ore, se inchide; una mai tanara ori in alta stare, nu", async () => {
    const faraSesiune = { stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null };
    const uitata = await plata({ ...faraSesiune, creataAcum: 121 * MIN, atinsaAcum: 121 * MIN });
    const tanara = await plata({ ...faraSesiune, creataAcum: 119 * MIN, atinsaAcum: 119 * MIN });
    const ciudata = await plata({ ...faraSesiune, stare: "trimisa", creataAcum: 3 * ORA, atinsaAcum: 3 * ORA });
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, uitate: 1 });
    assert.equal(proaspata(uitata).stare, "eroare");
    assert.equal(proaspata(uitata).motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.equal(istoric(uitata).at(-1)?.fel, "inchisa");
    assert.equal(proaspata(tanara).stare, "creata");
    assert.equal(proaspata(ciudata).stare, "trimisa");
    for (const p of [tanara, ciudata]) assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(titluri(), []);
  });

  test("⚠ inchiderea platii „uitate” n-a reusit (baza): nu se numara inchisa, iar la rularea urmatoare se inchide", async () => {
    const uitata = await plata({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, creataAcum: 121 * MIN, atinsaAcum: 121 * MIN });
    lume.baza.cade("egenius_plati", "update");
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1 });
    assert.equal(proaspata(uitata).stare, "creata");
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, uitate: 1 });
    assert.equal(proaspata(uitata).stare, "eroare");
  });

  test("⚠ pornirea s-a incheiat chiar cand cronul inchidea plata „uitata”: plata ramane trimisa, cu sesiunea ei, si nu se numara inchisa", async () => {
    const p = await plata({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, creataAcum: 121 * MIN, atinsaAcum: 121 * MIN });
    /* A sasea interogare pe plati e inchiderea (dupa cele cinci citiri); chiar inainte, pornirea isi scrie sesiunea. */
    const admin = cuInainteDe(6, () => lume.baza.schimba("egenius_plati", (r) => r.id === p.id, {
      stare: "trimisa", sesiune_id: sesiune(77), indicator_succes: indicator(77),
    }));
    assert.deepEqual(await ruleaza(MIN, admin), { ...NIMIC, cercetate: 1 });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).sesiune_id, sesiune(77));
    assert.equal(proaspata(p).motiv, null);
  });

  test("⚠⚠ banca nu cunoaste plata: se inchide numai dupa ce i-a murit pagina", async () => {
    const vie = raspunde(await plata(), necunoscuta);
    const moarta = raspunde(await plata({ creataAcum: 70 * MIN, atinsaAcum: 12 * MIN }), necunoscuta);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, intrebate: 2, inchise: 1 });
    assert.equal(proaspata(vie).stare, "trimisa");
    assert.equal(proaspata(vie).motiv, null);
    cam(proaspata(vie).updated_at, 0, "plata lasata deschisa isi socoteste pauza de la intrebare");
    assert.equal(proaspata(moarta).stare, "expirata");
    assert.equal(proaspata(moarta).motiv, MOTIV_EXPIRATA);
    assert.equal(lume.apeluri.length, 2);
    assert.deepEqual(titluri(), []);
  });

  test("⚠⚠ fara un raspuns al bancii, o plata deschisa NU se inchide, oricat de veche, iar comerciantul afla dupa sase ore, o data pe zi", async () => {
    const tanara = raspunde(await plata(), tace);
    const veche = raspunde(await plata({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED", creataAcum: 14 * ZI, atinsaAcum: 25 * ORA }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 2 });
    assert.equal(proaspata(tanara).stare, "trimisa");
    assert.equal(proaspata(veche).stare, "in_curs");
    for (const p of [tanara, veche]) {
      assert.equal(proaspata(p).motiv, null);
      assert.equal(comandaLui(p).payment_status, "unpaid");
      cam(proaspata(p).interogata_la, 0, "plata fara raspuns isi lasa locul din rand");
      cam(proaspata(p).updated_at, 0, "plata fara raspuns isi socoteste pauza de la intrebare");
      assert.equal(apeluriDespre(p).length, 1);
    }
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const veste = String(notificari()[0].message);
    assert.ok(veste.includes(String(veche.order_number)), "vestea nu numeste comanda veche");
    assert.ok(!veste.includes(String(tanara.order_number)), "vestea numeste o plata mai tanara de sase ore");
    assert.equal(notificari()[0].user_id, PROPRIETAR);
    /* A doua zi inca nu: la rularea urmatoare, cu plata veche din nou la rand si banca tot muta, vestea nu se repeta. */
    neatinsaDe(veche, 25 * ORA);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 1 });
    assert.equal(apeluriDespre(veche).length, 2);
    assert.equal(titluri().length, 1, "vestea s-a spus de doua ori in aceeasi zi");
  });

  test("vestea „nu am putut verifica” numeste platile fara raspuns si pe cele ramase „trimise” de tot atata timp; nu pe cea lamurita acum, nu una sub sase ore, nu o pre-autorizare, nu una tinuta de „reusit”-ul paginii, nu una fara sesiune", async () => {
    const muta = raspunde(await plata({ creataAcum: 7 * ORA, atinsaAcum: 100 * MIN }), tace);
    const sub = raspunde(await plata({ creataAcum: 5 * ORA, atinsaAcum: 90 * MIN }), tace);
    const lamurita = raspunde(await plata({ creataAcum: 7 * ORA, atinsaAcum: 80 * MIN }), nimicLaBanca);
    /* O pre-autorizare asteapta omul (s-o incaseze din portalul bancii), nu banca: despre ea a aflat deja. */
    const blocata = raspunde(await plata({ stare: "preautorizata", status_banca: "AUTHORIZED", autorizat_bani: 2413, creataAcum: 7 * ORA, atinsaAcum: 70 * MIN }), tace);
    const inCursMuta = raspunde(await plata({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED", creataAcum: 7 * ORA, atinsaAcum: 60 * MIN }), tace);
    /* Neintrebate acum (abia atinse): una ramasa „trimisa” de sapte ore, una la fel dar tinuta de „reusit”-ul paginii, una „in curs”. */
    const uitata = await plata({ creataAcum: 7 * ORA, atinsaAcum: 10 * MIN });
    const cuReusit = await plata({ creataAcum: 7 * ORA, atinsaAcum: 10 * MIN, succes_pagina_la: inUrma(2 * ORA) });
    const inCursLinistita = await plata({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED", creataAcum: 7 * ORA, atinsaAcum: 10 * MIN });
    /* Una „trimisa” fara sesiune (o pornire scrisa pe jumatate): pe ea n-avea cine sa plateasca. */
    const faraSesiune = await plata({ sesiune_id: null, indicator_succes: null, creataAcum: 7 * ORA, atinsaAcum: 10 * MIN });
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 9, intrebate: 1, inchise: 1, sarite: 4 });
    assert.equal(proaspata(lamurita).stare, "expirata");
    assert.equal(proaspata(blocata).stare, "preautorizata");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const veste = String(notificari()[0].message);
    for (const p of [muta, inCursMuta, uitata]) assert.ok(veste.includes(String(p.order_number)), `vestea nu numeste ${p.order_number}`);
    for (const p of [sub, lamurita, blocata, cuReusit, inCursLinistita, faraSesiune]) assert.ok(!veste.includes(String(p.order_number)), `vestea numeste ${p.order_number}`);
  });

  test("magazinul fara nicio intrebare picata ACUM nu primeste vestea, oricat de vechi i-ar fi platile ramase deschise", async () => {
    const uitata = await plata({ creataAcum: 7 * ORA, atinsaAcum: 10 * MIN });
    /* Alt magazin, cu o intrebare picata acum: vestea lui nu o numeste pe a celuilalt. */
    const aAltuia = raspunde(await plata2({ creataAcum: 7 * ORA, atinsaAcum: 2 * ORA }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 1 });
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const veste = String(notificari()[0].message);
    assert.ok(veste.includes(String(aAltuia.order_number)));
    assert.ok(!veste.includes(String(uitata.order_number)), "vestea unui magazin numeste plata altuia");
  });

  test("⚠⚠ dupa trei intrebari la rand fara raspuns, restul platilor asteapta rularea urmatoare, neatinse: e aceeasi banca pentru toate magazinele", async () => {
    const mute = [];
    for (const neatinsa of [20, 19, 18]) mute.push(raspunde(await plata({ atinsaAcum: neatinsa * MIN }), tace));
    const aAltuia = await plata2({ atinsaAcum: 17 * MIN });
    const pazita = await incasata();
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 4, sarite: 5 });
    assert.deepEqual(mute.map((p) => apeluriDespre(p).length), [1, 1, 1]);
    assert.equal(lume.apeluri.length, 3, "banca muta a mai fost intrebata");
    assert.equal(proaspata(aAltuia).interogata_la, null, "plata neintrebata isi pastreaza locul din rand");
    assert.equal(proaspata(aAltuia).updated_at, aAltuia.updated_at);
    assert.equal(proaspata(pazita).interogata_la, null);
    /* Noi aflam (o urma, cel mult una pe ora); comerciantul nu: platile sunt mai tinere de sase ore. */
    assert.equal(urmeCu("trei intrebari la rand despre plati au ramas fara raspuns").length, 1);
    assert.equal(lume.limite.get("egenius-banca-tace"), 1);
    /* O atentionare, nu o urma critica: banca muta nu e o greseala a noastra, iar platile asteapta rularea urmatoare. */
    assert.equal(urmeCu("trei intrebari la rand despre plati au ramas fara raspuns")[0].severity, "warning");
    assert.equal(lume.ferestre.get("egenius-banca-tace"), 3600, "urma despre banca muta: cel mult una pe ora");
    assert.deepEqual(titluri(), []);
    /* Rularea urmatoare o ia de la capat: cele sarite se intreaba, cele mute isi asteapta pauza. */
    raspunde(aAltuia, nimicLaBanca);
    raspunde(pazita, platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 4, intrebate: 1, pazite: 1 });
    assert.equal(urmeCu("trei intrebari la rand").length, 1);
  });

  test("urma despre banca muta se scrie cel mult o data pe ora", async () => {
    for (const neatinsa of [20, 19, 18]) raspunde(await plata({ atinsaAcum: neatinsa * MIN }), tace);
    await ruleaza();
    for (const p of plati()) neatinsaDe(p, 8 * MIN);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, sarite: 3 });
    assert.equal(lume.apeluri.length, 6);
    assert.equal(urmeCu("trei intrebari la rand").length, 1);
    assert.equal(lume.limite.get("egenius-banca-tace"), 2);
  });

  for (const [nume, raspuns] of [
    ["o stare", nimicLaBanca], ["„nu cunosc plata”", necunoscuta], ["un raspuns neinteles", neinteles], ["un refuz care nu e de acces", altRefuz],
  ] as const) {
    test(`⚠ un raspuns al bancii (${nume}) rupe sirul tacerilor: fara trei la rand, toate platile se intreaba`, async () => {
      const cum: Raspuns[] = [tace, tace, raspuns, tace, tace, platitaAcum];
      const p = [];
      for (let i = 0; i < cum.length; i++) p.push(raspunde(await plata({ atinsaAcum: (20 - i) * MIN }), cum[i]));
      const r = await ruleaza();
      assert.equal(r.ok && r.cercetate, 6);
      assert.deepEqual(p.map((x) => apeluriDespre(x).length), [1, 1, 1, 1, 1, 1]);
      assert.equal(comandaLui(p[5]).payment_status, "paid");
      assert.equal(cfgInBaza().acces_refuzat_la, "", "niciunul dintre raspunsuri nu e un refuz al datelor de acces");
      assert.equal(urmeCu("trei intrebari la rand").length, 0);
    });
  }

  for (const [nume, cfg] of [
    ["deconectat", null],
    ["trecut pe alt ID de comerciant", { ...CFG_BRUT, merchant_id: "TESTALTUL02" }],
    ["cu datele de acces refuzate de banca", REFUZATA],
    ["cu parola care nu se mai poate citi", { ...CFG_BRUT, api_password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }],
  ] as const) {
    test(`⚠⚠ magazin ${nume}: nicio cerere nu pleaca la banca, plata ramane deschisa si comerciantul afla`, async () => {
      puneConfig(cfg === null ? null : { ...cfg });
      const p = await plata({ creataAcum: 7 * ORA, atinsaAcum: 2 * ORA });
      assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, sarite: 1 });
      assert.equal(lume.apeluri.length, 0);
      assert.equal(proaspata(p).stare, "trimisa");
      cam(proaspata(p).interogata_la, 0, "plata care nu se poate intreba isi lasa locul din rand");
      assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    });
  }

  test("⚠⚠ banca refuza datele de acces: intrerupatorul se pune, iar restul platilor magazinului NU se mai intreaba in rularea asta, pe nicio trecere", async () => {
    const prima = raspunde(await plata({ atinsaAcum: 20 * MIN }), accesRefuzat);
    const aDoua = await plata({ atinsaAcum: 19 * MIN });
    const aAltuia = raspunde(await plata2({ atinsaAcum: 18 * MIN }), platitaAcum);
    /* O plata incasata a aceluiasi magazin, la rand la paza banilor intorsi: nici ea nu mai pleaca la banca. */
    const pazita = await incasata();
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, intrebate: 1, sarite: 3 });
    assert.equal(apeluriDespre(prima).length, 1);
    assert.equal(apeluriDespre(aDoua).length + apeluriDespre(pazita).length, 0, "o parola refuzata a plecat a doua oara");
    assert.ok(cfgInBaza().acces_refuzat_la, "intrerupatorul nu s-a pus pe configurarea salvata");
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    for (const p of [prima, aDoua]) {
      assert.equal(proaspata(p).stare, "trimisa");
      cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
    }
    cam(proaspata(pazita).interogata_la, 0, "plata pazita isi lasa locul din rand");
    /* Un refuz al datelor de acces nu e o greseala a intrebarii: nu lasa urma de eroare. */
    assert.deepEqual(urme(), []);
    /* Alt magazin, alte date de acces: merge mai departe. */
    assert.equal(comandaLui(aAltuia).payment_status, "paid");
    assert.equal(cfg2InBaza().acces_refuzat_la, "");
  });

  test("⚠⚠ refuzul datelor de acces nu se poate nota in baza: configurarea tinuta de rulare e marcata pe loc, deci restul platilor magazinului tot nu pleaca la banca", async () => {
    const prima = raspunde(await plata({ atinsaAcum: 20 * MIN }), accesRefuzat);
    const aDoua = await plata({ atinsaAcum: 19 * MIN });
    const pazita = await incasata();
    lume.baza.cadeFunctia("egenius_noteaza_refuz");
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 3 });
    assert.equal(apeluriDespre(prima).length, 1);
    /* ⚠ O configurare citita din nou din baza n-ar purta refuzul: parola refuzata ar pleca a doua oara. */
    assert.equal(apeluriDespre(aDoua).length + apeluriDespre(pazita).length, 0, "o parola refuzata a plecat a doua oara");
    assert.equal(cfgInBaza().acces_refuzat_la, "", "baza a notat refuzul, desi proba o voia cazuta");
    /* Fara intrerupator in baza, comerciantul afla oricum, iar noi aflam ca nu s-a putut pune. */
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    assert.ok(urme("critical").some((u) => u.message.startsWith("refuzul datelor de acces UniCredit eGenius nu s-a putut nota")));
  });

  test("⚠ un refuz al intrebarii care NU e al datelor de acces: platile raman la rand, intrerupatorul nu se pune, iar noi aflam (o urma la sase ore pe magazin)", async () => {
    const p = [raspunde(await plata({ atinsaAcum: 20 * MIN }), altRefuz), raspunde(await plata({ atinsaAcum: 19 * MIN }), altRefuz)];
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 2 });
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    for (const x of p) {
      assert.equal(proaspata(x).stare, "trimisa");
      assert.equal(apeluriDespre(x).length, 1);
      cam(proaspata(x).interogata_la, 0, "plata refuzata isi lasa locul din rand");
    }
    const urma = urmeCu("UniCredit eGenius a refuzat intrebarea despre o plata");
    assert.equal(urma.length, 1);
    assert.equal(urma[0].severity, "error");
    assert.equal(urma[0].business_id, MAGAZIN);
    assert.equal(lume.limite.get(`egenius-refuz-intrebare:${MAGAZIN}`), 2);
    assert.equal(lume.ferestre.get(`egenius-refuz-intrebare:${MAGAZIN}`), 6 * 3600, "urma refuzului: cel mult una la sase ore pe magazin");
    assert.deepEqual(titluri(), []);
  });

  test("setarile magazinului nu se pot citi: plata se sare fara sa fie atinsa, iar citirea se incearca din nou la urmatoarea", async () => {
    const prima = await plata({ atinsaAcum: 20 * MIN });
    const aDoua = raspunde(await plata({ atinsaAcum: 19 * MIN }), platitaAcum);
    lume.baza.cade("store_settings", "select");
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, intrebate: 1, sarite: 1 });
    assert.equal(apeluriDespre(prima).length, 0);
    assert.equal(proaspata(prima).interogata_la, null);
    assert.equal(proaspata(prima).updated_at, prima.updated_at);
    assert.equal(proaspata(prima).stare, "trimisa");
    assert.equal(comandaLui(aDoua).payment_status, "paid");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ platile nu se pot citi: rularea spune ca a cazut (ruta raspunde 503), nu „nimic de facut”; oricare dintre cele cinci citiri", async () => {
    const p = await plata();
    for (const aCata of [1, 2, 3, 4, 5]) {
      const admin = cuInterogarea(aCata, () => ({ data: null, error: { message: `citirea ${aCata} a cazut` } }));
      assert.deepEqual(await ruleaza(MIN, admin), { ok: false, error: "citire esuata" }, `citirea ${aCata}`);
      assert.equal(urme("critical").at(-1)?.message, `citirea platilor a esuat: citirea ${aCata} a cazut`);
    }
    assert.equal(urme("critical").length, 5);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("timpul rularii s-a terminat: restul platilor raman pentru rularea urmatoare, neatinse", async () => {
    const p = [await plata(), await plata(), await incasata()];
    assert.deepEqual(await ruleaza(-1), { ...NIMIC, cercetate: 2, sarite: 3 });
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(p.map((x) => proaspata(x).interogata_la), [null, null, null]);
    assert.deepEqual(p.map((x) => proaspata(x).updated_at), p.map((x) => x.updated_at));
  });

  test("⚠ termenul se socoteste de la pornirea rularii: dupa o intrebare care trece de el, restul platilor raman neatinse", async () => {
    const inceata = raspunde(await plata({ atinsaAcum: 20 * MIN }), nimicLaBanca);
    const urmatoarea = await plata({ atinsaAcum: 19 * MIN });
    const raspundeLaTimp = lume.peBanca;
    let pornita = 0;
    /* Bugetul rularii e de o jumatate de secunda; banca raspunde abia la 900 ms de la pornirea ei. */
    lume.peBanca = async (a) => {
      await new Promise((gata) => setTimeout(gata, Math.max(0, pornita + 900 - Date.now())));
      return raspundeLaTimp(a);
    };
    pornita = Date.now();
    assert.deepEqual(await ruleaza(500), { ...NIMIC, cercetate: 2, intrebate: 1, sarite: 1 });
    assert.equal(apeluriDespre(inceata).length, 1);
    assert.equal(apeluriDespre(urmatoarea).length, 0);
    assert.equal(proaspata(urmatoarea).updated_at, urmatoarea.updated_at);
  });

  test("⚠ cel mult 50 de intrebari pe rulare, cele mai de demult atinse intai; restul raman la rand, numarate", async () => {
    const p = [];
    for (let i = 0; i < 52; i++) p.push(await plata({ creataAcum: 2 * ORA, atinsaAcum: (120 - i) * MIN }));
    for (const x of p.slice(0, 50)) raspunde(x, nimicLaBanca);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 52, intrebate: 50, inchise: 50, sarite: 2 });
    assert.deepEqual(intrebateLaRand(), p.slice(0, 50).map((x) => x.id));
    assert.deepEqual(p.slice(50).map((x) => proaspata(x).stare), ["trimisa", "trimisa"]);
    assert.deepEqual(p.slice(50).map((x) => proaspata(x).updated_at), p.slice(50).map((x) => x.updated_at));
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 1: platile cu semnul „de intrebat acum”", () => {
  /** O plata inchisa de mult (nicio alta trecere nu o mai cere), cu semnul pus acum `semn`, neatinsa de `atinsa`. */
  const semnata = (semn: number, atinsa: number, x: DePlata = {}) =>
    plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 5 * ZI, notificata_la: inUrma(semn), atinsaAcum: atinsa, ...x });

  test("✅ o rambursare pornita din panou, nevazuta inca la banca: plata se intreaba la rularea urmatoare, chiar abia scrisa, si semnul se stinge", async () => {
    const p = raspunde(await incasata({ notificata_la: inUrma(2 * MIN), atinsaAcum: 2 * MIN, interogata_la: inUrma(10 * MIN) }), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.equal(proaspata(p).notificata_la, null);
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.deepEqual(titluri(), [`Comanda ${p.order_number} a fost rambursata`]);
    /* Semnul stins: rularea urmatoare nu mai intreaba nimic. */
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(apeluriDespre(p).length, 1);
  });

  test("✅ notificarea bancii a ramas fara intrebare (ruta ei n-a apucat): plata deschisa se intreaba aici si ajunge pe comanda", async () => {
    const p = raspunde(await plata({ notificata_la: inUrma(MIN), atinsaAcum: 15 * MIN }), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).notificata_la, null);
    assert.equal(comandaLui(p).payment_status, "paid");
    /*
     * O plata sta intr-o singura trecere: semnul a cerut-o, iar trecerea platilor deschise, unde e si ea la rand
     * (neatinsa de un sfert de ora), n-o mai intreaba o data.
     */
    assert.equal(apeluriDespre(p).length, 1);
  });

  test("⚠ o plata ceruta si de semn si de alta trecere se intreaba o singura data, cu semnele: deschisa, nemarcata, nestiuta, inchisa", async () => {
    /* Fiecare e la rand si in trecerea ei (neatinsa de cat ii cere pauza de acolo). */
    const deschisa = raspunde(await plata({ notificata_la: inUrma(MIN), atinsaAcum: 15 * MIN }), platitaAcum);
    const nemarcataSemnata = raspunde(await nemarcata({ notificata_la: inUrma(2 * MIN) }), platitaAcum);
    const nestiutaSemnata = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN, notificata_la: inUrma(3 * MIN) }), rambursata(2413));
    const inchisaSemnata = raspunde(await plata({
      stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 2 * ORA, atinsaAcum: 56 * MIN, notificata_la: inUrma(4 * MIN),
    }), platitaAcum);
    const toate = [deschisa, nemarcataSemnata, nestiutaSemnata, inchisaSemnata];
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 4, legate: 1, intoarse: 1 });
    assert.deepEqual(intrebateLaRand(), toate.map((p) => p.id));
    for (const p of toate) assert.equal(proaspata(p).notificata_la, null, "semnul nu s-a stins");
  });

  test("fara un raspuns aplicat semnul ramane: la fiecare rulare in prima lui ora, apoi din ora in ora o zi, la sase ore, cel mult trei zile", async () => {
    const laRand = [
      raspunde(await semnata(30 * MIN, MIN), neinteles),
      raspunde(await semnata(2 * ORA, 56 * MIN), neinteles),
      raspunde(await semnata(2 * ZI, 6 * ORA + MIN), neinteles),
    ];
    const inPauza = [await semnata(2 * ORA, 50 * MIN), await semnata(2 * ZI, 5 * ORA)];
    /* Semn mai vechi de trei zile: nu se mai tine seama de el. */
    const stins = await semnata(3 * ZI + ORA, 2 * ZI);
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 3 });
    /* Cele mai noi semne intai. */
    assert.deepEqual(intrebateLaRand(), laRand.map((p) => p.id));
    for (const p of laRand) {
      assert.equal(proaspata(p).notificata_la, p.notificata_la, "semnul s-a stins fara un raspuns aplicat");
      assert.equal(proaspata(p).stare, "expirata");
      cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
    }
    for (const p of [...inPauza, stins]) assert.equal(proaspata(p).updated_at, p.updated_at);
    /* Raspunsul neinteles lasa urma lui, pe plata. */
    assert.equal(urme("error").length, 3);
  });

  test("treptele semnului", () => {
    assert.equal(linisteaSemnului(0), 0);
    assert.equal(linisteaSemnului(ORA - 1), 0);
    assert.equal(linisteaSemnului(ORA), 55 * MIN);
    assert.equal(linisteaSemnului(ZI - 1), 55 * MIN);
    assert.equal(linisteaSemnului(ZI), 6 * ORA);
    assert.equal(linisteaSemnului(3 * ZI), 6 * ORA);
  });

  test("⚠ cele mai noi semne intai: semnele vechi, care nu se pot stinge, nu tin la coada un semn nou", async () => {
    const semne = [40, 10, 50, 20, 30];
    const p = [];
    for (const s of semne) p.push(raspunde(await semnata(s * MIN, 5 * MIN), neinteles));
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 5 });
    assert.deepEqual(intrebateLaRand(), [p[1].id, p[3].id, p[4].id, p[0].id, p[2].id]);
  });

  test("semnul unei plati care n-a pornit la banca (fara sesiune) nu intreaba nimic", async () => {
    const p = await plata({ stare: "eroare", sesiune_id: null, creataAcum: 3 * ORA, atinsaAcum: MIN, notificata_la: inUrma(MIN) });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ magazin deconectat: semnul nu se poate stinge; plata isi lasa locul si asteapta pauza treptei ei, fara nicio cerere", async () => {
    puneConfig(null);
    const p = await incasata({ notificata_la: inUrma(2 * ORA), atinsaAcum: 56 * MIN, interogata_la: inUrma(10 * MIN) });
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).notificata_la, p.notificata_la);
    cam(proaspata(p).updated_at, 0, "plata isi socoteste pauza de acum");
    assert.deepEqual(await ruleaza(), NIMIC);
    /* O plata incasata nu e „de verificat” de catre comerciant: vestea e numai pentru platile deschise. */
    assert.deepEqual(titluri(), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 3: o plata incasata nu ramane nemarcata din cauza noastra", () => {
  test("✅ comanda ramasa neplatita se leaga la urmatoarea rulare", async () => {
    const p = raspunde(await nemarcata({ interogata_la: null }), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, legate: 1 });
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).egenius_order_id, p.id);
    /* Era si in randul de paza: intrebata o singura data, isi ia doar locul. */
    assert.equal(apeluriDespre(p).length, 1);
    cam(proaspata(p).interogata_la, 0, "plata lamurita isi ia locul in randul de paza");
    assert.deepEqual(titluri(), []);
  });

  test("cu pauza: la un sfert de ora in prima zi, apoi la trei ore, cel mult 16 zile", async () => {
    assert.equal(linisteaNemarcatei(0), 14 * MIN);
    assert.equal(linisteaNemarcatei(ZI - 1), 14 * MIN);
    assert.equal(linisteaNemarcatei(ZI), 3 * ORA);
    const laRand = [
      raspunde(await nemarcata({ creataAcum: 2 * ZI, atinsaAcum: 3 * ORA + MIN }), platitaAcum),
      raspunde(await nemarcata({ creataAcum: 2 * ORA, atinsaAcum: 15 * MIN }), platitaAcum),
    ];
    const inPauza = [
      await nemarcata({ creataAcum: 2 * ORA, atinsaAcum: 13 * MIN }),
      await nemarcata({ creataAcum: 2 * ZI, atinsaAcum: 3 * ORA - MIN }),
      await nemarcata({ creataAcum: 17 * ZI, atinsaAcum: ZI }),
    ];
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 2, legate: 2 });
    assert.deepEqual(intrebateLaRand(), laRand.map((p) => p.id));
    for (const p of laRand) assert.equal(comandaLui(p).payment_status, "paid");
    for (const p of inPauza) {
      assert.equal(comandaLui(p).payment_status, "unpaid");
      assert.equal(proaspata(p).updated_at, p.updated_at);
    }
  });

  test("⚠ nu intra aici: comanda deja platita, rambursata, anulata ori cu alta metoda, si plata din care s-au intors bani (stiuti ori nu) ori contestata", async () => {
    await nemarcata({}, { payment_status: "paid", status: "confirmed" });
    await nemarcata({}, { payment_status: "refunded", status: "refunded" });
    await nemarcata({}, { payment_status: "refunded", status: "confirmed" });
    await nemarcata({}, { status: "cancelled" });
    await nemarcata({}, { payment_method: "cod" });
    await nemarcata({ intors_bani: 500 });
    await nemarcata({ intors_bani: null });
    await nemarcata({ contestata: true });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
  });

  test("a doua paza, pe randul citit: chiar daca interogarea ar lasa sa treaca alte plati, ele nu se intreaba", async () => {
    const buna = raspunde(await nemarcata(), platitaAcum);
    const altele = [
      await nemarcata({}, { payment_status: "paid", status: "confirmed" }),
      await nemarcata({}, { payment_status: "refunded", status: "refunded" }),
      await nemarcata({}, { payment_status: "refunded", status: "confirmed" }),
      await nemarcata({}, { status: "cancelled" }),
      await nemarcata({}, { status: "refunded" }),
      await nemarcata({}, { payment_method: "cod" }),
      await nemarcata({ intors_bani: 500 }),
      await nemarcata({ intors_bani: null }),
      await nemarcata({ contestata: true }),
      await nemarcata({ sesiune_id: null }),
    ];
    const stearsa = await nemarcata();
    const cuComanda = (p: RandPlata) => {
      const c = comandaLui(p);
      return { ...proaspata(p), orders: { status: c.status, payment_status: c.payment_status, payment_method: c.payment_method } };
    };
    /* A treia citire (candidatele) raspunde cu TOATE platile incasate, nefiltrate; una are comanda stearsa. */
    const admin = cuInterogarea(3, () => ({ data: [...altele.map(cuComanda), { ...proaspata(stearsa), orders: null }, cuComanda(buna)], error: null }));
    assert.deepEqual(await ruleaza(MIN, admin), { ...NIMIC, intrebate: 1, legate: 1 });
    assert.deepEqual(intrebateLaRand(), [buna.id]);
    assert.equal(comandaLui(buna).payment_status, "paid");
  });

  test("⚠ magazin trecut pe alt ID de comerciant: plata incasata si nemarcata nu pleaca la banca si isi lasa locul ca oricare alta, nu ca o intrebare picata", async () => {
    puneConfig({ ...CFG_BRUT, merchant_id: "TESTALTUL02" });
    const p = await nemarcata();
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(lume.apeluri.length, 0);
    cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), []);
  });

  for (const [nume, x, laComanda] of [
    ["cu bani intorsi", { intors_bani: 500 }, {}],
    ["contestate", { contestata: true }, {}],
    ["ale unor comenzi cu alta metoda de plata", {}, { payment_method: "cod" }],
    ["ale unor comenzi deja platite", {}, { payment_status: "paid", status: "confirmed" }],
    ["ale unor comenzi anulate", {}, { status: "cancelled" }],
  ] as const) {
    test(`⚠ candidatele se aleg in baza: 200 de plati incasate ${nume}, mai de demult atinse, nu tin la coada plata nemarcata`, async () => {
      for (let i = 0; i < 200; i++) await nemarcata({ ...x, atinsaAcum: 30 * MIN }, { ...laComanda });
      const p = raspunde(await nemarcata(), platitaAcum);
      assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, legate: 1 });
      assert.deepEqual(intrebateLaRand(), [p.id]);
      assert.equal(comandaLui(p).payment_status, "paid");
    });
  }

  test("⚠ comanda editata dupa pornirea platii (alt total): plata se intreaba, dar nu se leaga singura; comerciantul afla o data", async () => {
    const p = raspunde(await nemarcata({}, { total: 30 }), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1 });
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), [`Suma plătită prin UniCredit eGenius diferă de comanda ${p.order_number}`]);
    neatinsaDe(p, 15 * MIN);
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1 });
    assert.equal(apeluriDespre(p).length, 2);
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.equal(titluri().length, 1, "aceeasi veste s-a spus de doua ori");
  });

  test("⚠ o intrebare picata despre o plata incasata se reia peste 20 de minute si in randul de paza; in aceeasi rulare nu se intreaba a doua oara", async () => {
    const p = raspunde(await nemarcata({ interogata_la: null }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(apeluriDespre(p).length, 1);
    cam(proaspata(p).interogata_la, 160 * MIN, "plata fara raspuns se reia peste 20 de minute");
    cam(proaspata(p).updated_at, 0, "plata fara raspuns isi socoteste pauza de la intrebare");
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.equal(Number(proaspata(p).intors_bani), 0);
  });

  test("⚠ chiar daca scrierea locului din rand pica, paza NU intreaba a doua oara aceeasi plata in aceeasi rulare", async () => {
    const p = raspunde(await nemarcata({ interogata_la: null }), tace);
    /* Prima scriere a rularii e cea care ii lasa platii locul (intrebarea fara raspuns nu scrie nimic). */
    lume.baza.cade("egenius_plati", "update");
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(apeluriDespre(p).length, 1, "aceeasi plata a fost intrebata de doua ori in aceeasi rulare");
    cam(proaspata(p).interogata_la, 160 * MIN, "paza ii lasa platii locul: se reia peste 20 de minute");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 4: „nu stim cat s-a intors” nu ramane asa", () => {
  test("✅ rambursarea in curs s-a incheiat: suma se afla si comanda devine „rambursata”", async () => {
    const p = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.deepEqual(titluri(), [`Comanda ${p.order_number} a fost rambursata`]);
  });

  test("✅ rambursarea inceputa a cazut: „nu stim cat” se vindeca in zero si comerciantul afla ca banii sunt tot la el", async () => {
    const p = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 0);
    assert.notEqual(proaspata(p).intors_bani, null);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.deepEqual(titluri(), [`Plata UniCredit eGenius a comenzii ${p.order_number}: nu s-a întors niciun ban`]);
  });

  test("pauza dupa DE CAND nu stim: la fiecare rulare o ora, din ora in ora o zi, la sase ore o saptamana; apoi ramane pe seama pazei", async () => {
    assert.equal(linisteaNestiutei(0), 7 * MIN);
    assert.equal(linisteaNestiutei(ORA - 1), 7 * MIN);
    assert.equal(linisteaNestiutei(ORA), 55 * MIN);
    assert.equal(linisteaNestiutei(ZI - 1), 55 * MIN);
    assert.equal(linisteaNestiutei(ZI), 6 * ORA);
    assert.equal(linisteaNestiutei(7 * ZI - 1), 6 * ORA);
    assert.equal(linisteaNestiutei(7 * ZI), null);
    const laRand = [
      raspunde(await nestiuta(3 * ZI, { atinsaAcum: 6 * ORA + MIN }), cuRambursareInCurs),
      raspunde(await nestiuta(5 * ORA, { atinsaAcum: 56 * MIN }), cuRambursareInCurs),
      raspunde(await nestiuta(30 * MIN, { atinsaAcum: 8 * MIN }), cuRambursareInCurs),
    ];
    const inPauza = [
      await nestiuta(30 * MIN, { atinsaAcum: 6 * MIN }),
      await nestiuta(5 * ORA, { atinsaAcum: 50 * MIN }),
      await nestiuta(3 * ZI, { atinsaAcum: 5 * ORA }),
      await nestiuta(8 * ZI, { atinsaAcum: 2 * ZI }),
    ];
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 3 });
    assert.deepEqual(intrebateLaRand(), laRand.map((p) => p.id));
    for (const p of laRand) assert.equal(proaspata(p).intors_bani, null, "o rambursare inca in curs a fost socotita incheiata");
    for (const p of inPauza) assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.deepEqual(titluri(), []);
  });

  test("de cand nu stim: clipa ultimei intrari din istoric care a schimbat suma intoarsa", () => {
    const la = "2026-12-07T08:00:00.000Z";
    assert.equal(deCandNuSeStie([{ la: "2026-12-07T06:00:00.000Z", fel: "cron", intors: 500 }, { la, fel: "cron", intors: "necunoscut" }]), Date.parse(la));
    /* Intrarile de dupa, care nu spun nimic despre suma intoarsa, nu muta clipa. */
    assert.equal(deCandNuSeStie([{ la, fel: "cron", intors: "necunoscut" }, { la: "2026-12-07T09:00:00.000Z", fel: "notificare", stare: "platita" }]), Date.parse(la));
    /* ⚠ O suma in istoric pe un rand care tine „nu stim”: scrierea a fost data inapoi atunci; tot de atunci e de intrebat. */
    assert.equal(deCandNuSeStie([{ la: "2026-12-07T06:00:00.000Z", fel: "cron", intors: "necunoscut" }, { la, fel: "cron", intors: 500 }]), Date.parse(la));
    assert.equal(deCandNuSeStie([{ la, fel: "inregistrata", stare: "trimisa" }]), null);
    assert.equal(deCandNuSeStie([{ fel: "cron", intors: "necunoscut" }]), null);
    assert.equal(deCandNuSeStie([{ la: "nu e o clipa", fel: "cron", intors: "necunoscut" }]), null);
    assert.equal(deCandNuSeStie([null, "text", ["lista"], 7]), null);
    assert.equal(deCandNuSeStie(null), null);
    assert.equal(deCandNuSeStie("istoric"), null);
  });

  test("fara intrarea din istoric nu se poate afla de cand: plata nu se intreaba aici, ramane pe seama pazei", async () => {
    const laPaza = raspunde(await incasata({ intors_bani: null }), platitaAcum);
    const nuInca = await incasata({ intors_bani: null, interogata_la: inUrma(10 * MIN) });
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(Number(proaspata(laPaza).intors_bani), 0);
    assert.equal(apeluriDespre(nuInca).length, 0);
    assert.equal(proaspata(nuInca).intors_bani, null);
  });

  test("⚠ dupa o scriere data inapoi (vestea n-a putut pleca), randul tine „nu stim” iar istoricul o suma: se intreaba repede, nu la cadenta pazei", async () => {
    const p = raspunde(await incasata({
      intors_bani: null, interogata_la: inUrma(10 * MIN), atinsaAcum: 8 * MIN,
      istoric: [{ la: inUrma(2 * ORA), fel: "inregistrata", stare: "trimisa" }, { la: inUrma(10 * MIN), fel: "cron", stare: "platita", intors: 500 }],
    }), rambursata(500));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 500);
    assert.deepEqual(titluri(), [`Rambursare partiala la comanda ${p.order_number}`]);
    assert.equal(comandaLui(p).payment_status, "paid");
  });

  test("nu intra aici: o plata fara bani (respinsa de doua zile) ramasa cu „nu stim cat”, nici una incasata mai veche de 120 de zile (fereastra pazei)", async () => {
    const respinsa = await nestiuta(20 * MIN, {
      atinsaAcum: 8 * MIN, creataAcum: 2 * ZI, stare: "respinsa", status_banca: "FAILED", incasat_bani: 0, autorizat_bani: 0,
    });
    const preaVeche = await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN, creataAcum: 121 * ZI });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    for (const p of [respinsa, preaVeche]) assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ nestiutele se aleg in baza: o suta de plati incasate cu suma intoarsa stiuta, mai de demult atinse, nu tin la coada o plata nestiuta", async () => {
    for (let i = 0; i < 100; i++) await incasata({ interogata_la: inUrma(10 * MIN), atinsaAcum: 30 * MIN });
    const p = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.deepEqual(intrebateLaRand(), [p.id]);
    assert.equal(comandaLui(p).payment_status, "refunded");
  });

  test("a doua paza, pe randul citit: chiar daca interogarea ar lasa sa treaca alte plati, ele nu se intreaba si nu se ating", async () => {
    const buna = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), rambursata(2413));
    const altele = [
      /* N-a pornit la banca: n-are ce intreba. Interogarea n-o opreste; numai paza de aici. */
      await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN, sesiune_id: null, indicator_succes: null }),
      await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN, intors_bani: 0 }),
      await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN, intors_bani: 500 }),
    ];
    /* A patra citire (nestiutele) raspunde cu toate, nefiltrate. */
    const admin = cuInterogarea(4, () => ({ data: [...altele.map((p) => proaspata(p)), proaspata(buna)], error: null }));
    assert.deepEqual(await ruleaza(MIN, admin), { ...NIMIC, intrebate: 1, intoarse: 1 });
    assert.deepEqual(intrebateLaRand(), [buna.id]);
    for (const p of altele) assert.equal(proaspata(p).updated_at, p.updated_at, "o plata care nu trebuia sa intre aici a fost atinsa");
  });

  test("⚠ fara raspuns, „nu stim cat” ramane „nu stim cat”: nimic nu se scrie despre bani si plata se reia peste 20 de minute", async () => {
    const p = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comandaLui(p).payment_status, "paid");
    cam(proaspata(p).interogata_la, 160 * MIN, "plata fara raspuns se reia peste 20 de minute");
    assert.deepEqual(titluri(), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 5: platile inchise fara bani se mai intreaba o zi", () => {
  test("✅ platita dupa ce am socotit-o expirata: redevine platita si comanda se marcheaza; cea respinsa ramane respinsa", async () => {
    const intarziata = raspunde(await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 70 * MIN, atinsaAcum: 57 * MIN }), platitaAcum);
    const respinsa = raspunde(await plata({ stare: "respinsa", status_banca: "FAILED", cod_refuz: "DECLINED", creataAcum: 70 * MIN, atinsaAcum: 56 * MIN }), respinsaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 2 });
    assert.equal(proaspata(intarziata).stare, "platita");
    assert.equal(proaspata(intarziata).motiv, null, "plata platita poarta inca motivul expirarii");
    assert.equal(comandaLui(intarziata).payment_status, "paid");
    assert.equal(proaspata(respinsa).stare, "respinsa");
    assert.equal(comandaLui(respinsa).payment_status, "unpaid");
    /* Devenita „platita” in rularea asta: paza n-o mai intreaba o data, ii da doar locul din rand. */
    assert.equal(apeluriDespre(intarziata).length, 1);
    cam(proaspata(intarziata).interogata_la, 0, "plata abia lamurita isi ia locul in randul de paza");
  });

  test("cat pagina mai poate fi folosita, la fiecare rulare; apoi din ora in ora pana la trei ore de la pornire, apoi la sase ore, cel mult 26 de ore", async () => {
    const acum = Date.now();
    const pornita = (ms: number) => ({ created_at: new Date(acum - ms).toISOString(), valabila_pana: new Date(acum - ms + 30 * MIN).toISOString() });
    assert.equal(linisteaInchisei(pornita(59 * MIN), acum), 7 * MIN);
    assert.equal(linisteaInchisei(pornita(61 * MIN), acum), 55 * MIN);
    assert.equal(linisteaInchisei(pornita(3 * ORA - MIN), acum), 55 * MIN);
    assert.equal(linisteaInchisei(pornita(3 * ORA), acum), 6 * ORA);
    /* Un rand fara `valabila_pana` se socoteste de la scrierea lui. */
    assert.equal(linisteaInchisei({ created_at: new Date(acum - 59 * MIN).toISOString(), valabila_pana: null }, acum), 7 * MIN);
    assert.equal(linisteaInchisei({ created_at: new Date(acum - 61 * MIN).toISOString(), valabila_pana: null }, acum), 55 * MIN);

    const inchisa = (x: DePlata) => plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, ...x });
    const laRand = [
      raspunde(await inchisa({ creataAcum: 10 * ORA, atinsaAcum: 6 * ORA + MIN }), nimicLaBanca),
      raspunde(await inchisa({ creataAcum: 2 * ORA, atinsaAcum: 56 * MIN }), nimicLaBanca),
      raspunde(await inchisa({ creataAcum: 50 * MIN, atinsaAcum: 8 * MIN }), nimicLaBanca),
    ];
    const inPauza = [
      await inchisa({ creataAcum: 50 * MIN, atinsaAcum: 6 * MIN }),
      await inchisa({ creataAcum: 2 * ORA, atinsaAcum: 50 * MIN }),
      await inchisa({ creataAcum: 10 * ORA, atinsaAcum: 5 * ORA }),
      await inchisa({ creataAcum: 27 * ORA, atinsaAcum: 20 * ORA }),
    ];
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 3 });
    assert.deepEqual(intrebateLaRand(), laRand.map((p) => p.id));
    for (const p of laRand) assert.equal(proaspata(p).stare, "expirata");
    for (const p of inPauza) assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("o plata inchisa de noi ca „eroare” (n-a ajuns la banca) nu se mai intreaba", async () => {
    await plata({ stare: "eroare", motiv: MOTIV_PORNIRE_NEINCHEIATA, sesiune_id: null, creataAcum: 70 * MIN, atinsaAcum: 57 * MIN });
    await plata({ stare: "eroare", creataAcum: 70 * MIN, atinsaAcum: 57 * MIN });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
  });

  test("o plata inchisa fara sesiune (n-a ajuns la banca) nu se intreaba si nu se atinge", async () => {
    const buna = raspunde(await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 2 * ORA, atinsaAcum: 56 * MIN }), nimicLaBanca);
    const faraSesiune = await plata({ stare: "respinsa", sesiune_id: null, indicator_succes: null, creataAcum: 2 * ORA, atinsaAcum: 56 * MIN });
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1 });
    assert.deepEqual(intrebateLaRand(), [buna.id]);
    assert.equal(proaspata(faraSesiune).updated_at, faraSesiune.updated_at);
  });

  test("fara raspuns, plata inchisa ramane inchisa si isi lasa locul; comerciantul nu e chemat sa verifice o plata inchisa", async () => {
    const p = raspunde(await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 7 * ORA, atinsaAcum: 6 * ORA + MIN }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(proaspata(p).stare, "expirata");
    cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
    assert.deepEqual(titluri(), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ trecerea 6: paza banilor intorsi", () => {
  test("✅ plata rambursata toata din portalul bancii: comanda devine „rambursata”, o singura data", async () => {
    const p = raspunde(await incasata(), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.deepEqual(titluri(), [`Comanda ${p.order_number} a fost rambursata`]);
    cam(proaspata(p).interogata_la, 0, "plata pazita isi ia locul dupa cadenta ei");
    /* Istoricul spune cine a aflat: cronul. */
    assert.ok(istoric(p).some((x) => x.fel === "cron" && x.intors === 2413), "istoricul nu spune ca a aflat cronul");
    /* Abia intrebata: nu-i vine randul. */
    assert.deepEqual(await ruleaza(), NIMIC);
    /* Cand ii vine din nou randul, plata intoarsa toata iese din rand de tot, fara nicio cerere la banca. */
    lume.baza.schimba("egenius_plati", (r) => r.id === p.id, { interogata_la: inUrma(3 * ORA + MIN) });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(apeluriDespre(p).length, 1);
    cam(proaspata(p).interogata_la, -(121 * ZI - 3 * ORA), "plata intoarsa toata iese din rand");
    assert.equal(titluri().length, 1);
  });

  test("✅ rambursare in parte: suma se tine minte, comanda ramane platita, comerciantul afla", async () => {
    const p = raspunde(await incasata(), rambursata(500));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 500);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.deepEqual(titluri(), [`Rambursare partiala la comanda ${p.order_number}`]);
  });

  test("✅ o contestatie a platitorului se afla tot aici; comanda nu se misca", async () => {
    const p = raspunde(await incasata(), contestata);
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1 });
    assert.equal(proaspata(p).contestata, true);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.deepEqual(titluri(), ["Contestatie la plata cu cardul"]);
  });

  test("⚠ si platile in plus ori nelegate de comanda stau la rand: banii lor intorsi se afla la fel, fara sa miste comanda", async () => {
    const inPlus = raspunde(await incasata({ semnal: "plata_dubla" }, { egenius_order_id: ALTA_PLATA }), rambursata(2413));
    const nelegata = raspunde(await incasata({ semnal: "comanda_anulata" }, { payment_status: "unpaid", status: "cancelled", egenius_order_id: null }), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 2, intoarse: 2 });
    assert.deepEqual(new Set(titluri()), new Set([
      `Plata în plus a comenzii ${inPlus.order_number} a fost întoarsă`, `Plata nelegată de comanda ${nelegata.order_number} a fost întoarsă`,
    ]));
    assert.equal(comandaLui(inPlus).payment_status, "paid");
    assert.equal(comandaLui(nelegata).status, "cancelled");
  });

  test("nimic intors: plata e socotita pazita si isi ia pauza dupa varsta ei", async () => {
    const p = [
      raspunde(await incasata(), platitaAcum),
      raspunde(await incasata({ creataAcum: 5 * ZI }), platitaAcum),
      raspunde(await incasata({ creataAcum: 40 * ZI }), platitaAcum),
    ];
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 3 });
    cam(proaspata(p[0]).interogata_la, 0, "in primele doua zile: din trei in trei ore");
    cam(proaspata(p[1]).interogata_la, -9 * ORA, "pana la o luna: la douasprezece ore");
    cam(proaspata(p[2]).interogata_la, -21 * ORA, "apoi zilnic");
    for (const x of p) {
      assert.equal(Number(proaspata(x).intors_bani), 0);
      assert.equal(comandaLui(x).payment_status, "paid");
    }
    assert.deepEqual(titluri(), []);
  });

  test("cat de des: din trei in trei ore doua zile, la douasprezece ore o luna, apoi zilnic", () => {
    assert.equal(cadentaPazei(0), 3 * ORA);
    assert.equal(cadentaPazei(2 * ZI - 1), 3 * ORA);
    assert.equal(cadentaPazei(2 * ZI), 12 * ORA);
    assert.equal(cadentaPazei(30 * ZI - 1), 12 * ORA);
    assert.equal(cadentaPazei(30 * ZI), ZI);
  });

  for (const [nume, raspuns, urma] of [
    ["banca tace", tace, ""],
    ["raspunsul nu se intelege", neinteles, "raspunsul UniCredit eGenius despre plata nu ajunge pentru o hotarare"],
    ["banca refuza intrebarea", altRefuz, "UniCredit eGenius a refuzat intrebarea despre o plata"],
  ] as const) {
    test(`⚠⚠ o intrebare fara raspuns de folosit (${nume}) NU inseamna „nimic intors”: nu se scrie nimic despre bani si plata se reia peste 20 de minute`, async () => {
      const p = raspunde(await incasata(), raspuns);
      assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
      assert.equal(Number(proaspata(p).intors_bani), 0);
      assert.equal(proaspata(p).contestata, false);
      assert.equal(comandaLui(p).payment_status, "paid");
      cam(proaspata(p).interogata_la, 160 * MIN, "plata fara raspuns se reia peste 20 de minute");
      assert.deepEqual(titluri(), []);
      assert.equal(urme().length, urma ? 1 : 0);
      if (urma) assert.ok(urme()[0].message.startsWith(urma), urme()[0].message);
    });
  }

  test("plata din care s-au intors toti banii iese din rand fara nicio cerere la banca", async () => {
    const p = await incasata({ intors_bani: 2413 }, { payment_status: "refunded", status: "refunded" });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    cam(proaspata(p).interogata_la, -(121 * ZI - 3 * ORA), "plata intoarsa toata iese din rand");
  });

  test("⚠ plata intoarsa doar in parte ramane la rand: restul se poate intoarce si el", async () => {
    const p = raspunde(await incasata({ intors_bani: 500 }), rambursata(2413));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(Number(proaspata(p).intors_bani), 2413);
    assert.equal(comandaLui(p).payment_status, "refunded");
  });

  test("fereastra: de la o jumatate de ora dupa pornire pana la 120 de zile, si numai cand i-a venit randul", async () => {
    const laRand = [
      raspunde(await incasata({ creataAcum: 31 * MIN, atinsaAcum: 20 * MIN }), platitaAcum),
      raspunde(await incasata({ creataAcum: 119 * ZI }), platitaAcum),
      raspunde(await incasata({ interogata_la: inUrma(3 * ORA + MIN) }), platitaAcum),
    ];
    const afara = [
      await incasata({ creataAcum: 29 * MIN, atinsaAcum: 20 * MIN }),
      await incasata({ creataAcum: 121 * ZI }),
      await incasata({ interogata_la: inUrma(3 * ORA - MIN) }),
      /* Lasata pentru mai tarziu (`amana`): locul ei din rand e in viitor. */
      await incasata({ interogata_la: inUrma(-2 * ORA) }),
    ];
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 3 });
    assert.deepEqual(new Set(intrebateLaRand()), new Set(laRand.map((p) => p.id)));
    for (const p of afara) assert.equal(proaspata(p).interogata_la, p.interogata_la);
  });

  test("⚠ randul: cele niciodata intrebate intai, apoi cea mai de demult intrebata; cel mult 60 pe rulare, restul la urmatoarea", async () => {
    const intrebate = [];
    /* 60 de plati intrebate candva (acum 4 pana la 63 de ore) si doua niciodata intrebate, scrise la intamplare. */
    for (let i = 0; i < 60; i++) intrebate.push(await incasata({ creataAcum: 4 * ZI, interogata_la: inUrma((4 + ((i * 7) % 60)) * ORA) }));
    const niciodata = [await incasata({ creataAcum: 4 * ZI }), await incasata({ creataAcum: 4 * ZI })];
    for (const p of [...intrebate, ...niciodata]) raspunde(p, platitaAcum);
    const dupaVechime = [...intrebate].sort((a, b) => Date.parse(String(a.interogata_la)) - Date.parse(String(b.interogata_la)));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 60 });
    const ordine = intrebateLaRand();
    assert.equal(ordine.length, 60);
    assert.deepEqual(new Set(ordine.slice(0, 2)), new Set(niciodata.map((p) => p.id)));
    assert.deepEqual(ordine.slice(2), dupaVechime.slice(0, 58).map((p) => p.id));
    /* Cele doua intrebate cel mai de curand raman pentru rularea urmatoare. */
    for (const p of dupaVechime.slice(58)) assert.equal(apeluriDespre(p).length, 0);
  });

  test("⚠⚠ banca refuza datele de acces la paza: intrerupatorul se pune, iar a doua plata a magazinului nu mai pleaca la banca", async () => {
    const prima = raspunde(await incasata({ interogata_la: inUrma(5 * ORA) }), accesRefuzat);
    const aDoua = await incasata({ interogata_la: inUrma(4 * ORA) });
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 2 });
    assert.equal(lume.apeluri.length, 1);
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    cam(proaspata(prima).interogata_la, 160 * MIN, "plata refuzata se reia peste 20 de minute");
    cam(proaspata(aDoua).interogata_la, 0, "plata care nu se mai poate intreba isi ia locul dupa cadenta");
    for (const p of [prima, aDoua]) assert.equal(Number(proaspata(p).intors_bani), 0);
  });

  for (const [nume, cfg] of [["deconectat", null], ["trecut pe alt ID de comerciant", { ...CFG_BRUT, merchant_id: "TESTALTUL02" }]] as const) {
    test(`magazin ${nume}: plata incasata nu se poate intreba; isi lasa locul la cadenta ei, fara nicio cerere`, async () => {
      puneConfig(cfg === null ? null : { ...cfg });
      const p = await incasata();
      assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
      assert.equal(lume.apeluri.length, 0);
      cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
      assert.deepEqual(titluri(), []);
    });
  }

  test("setarile nu se pot citi: plata ramane in capul randului, neatinsa", async () => {
    const p = await incasata();
    lume.baza.cade("store_settings", "select");
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ randul de paza nu se poate citi: rularea spune ca a cazut, cu o urma critica in care spune si ce apucase sa faca; nimic nu se intreaba", async () => {
    const p = await incasata();
    /* O plata „creata” uitata, inchisa in trecerea 2: a sasea interogare pe plati e inchiderea ei, a saptea randul de paza. */
    const uitata = await plata({ stare: "creata", sesiune_id: null, indicator_succes: null, valabila_pana: null, creataAcum: 121 * MIN, atinsaAcum: 121 * MIN });
    const admin = cuInterogarea(7, () => ({ data: null, error: { message: "randul a cazut" } }));
    assert.deepEqual(await ruleaza(MIN, admin), { ok: false, error: "citire esuata" });
    const urma = urme("critical").at(-1);
    assert.equal(urma?.message, "platile incasate nu s-au putut citi pentru paza banilor intorsi: randul a cazut");
    assert.deepEqual(urma?.details, { intrebate: 0, uitate: 1, inchise: 0, legate: 0, intoarse: 0, sarite: 0 });
    assert.equal(proaspata(uitata).stare, "eroare");
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
  });

  test("⚠ un raspuns aplicat rupe si el sirul tacerilor la paza", async () => {
    const cum: Raspuns[] = [tace, tace, platitaAcum, tace, tace, platitaAcum];
    const p = [];
    for (let i = 0; i < cum.length; i++) p.push(raspunde(await incasata({ interogata_la: inUrma((20 - i) * ORA) }), cum[i]));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 2, sarite: 4 });
    assert.deepEqual(p.map((x) => apeluriDespre(x).length), [1, 1, 1, 1, 1, 1]);
    assert.equal(urmeCu("trei intrebari la rand").length, 0);
  });

  test("o plata incasata fara sesiune (n-a pornit la banca) n-are ce intreba: isi lasa locul la cadenta ei, fara nicio cerere", async () => {
    const p = await incasata({ sesiune_id: null, indicator_succes: null });
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(lume.apeluri.length, 0);
    cam(proaspata(p).interogata_la, 0, "plata isi lasa locul la cadenta ei, nu peste 20 de minute");
  });

  test("tacerile de la platile deschise se aduna cu cele de la paza: e aceeasi banca, in aceeasi rulare", async () => {
    const deschise = [raspunde(await plata({ atinsaAcum: 20 * MIN }), tace), raspunde(await plata({ atinsaAcum: 19 * MIN }), tace)];
    const pazita = raspunde(await incasata({ interogata_la: inUrma(5 * ORA) }), tace);
    const neintrebata = await incasata({ interogata_la: inUrma(4 * ORA) });
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 4 });
    assert.equal(lume.apeluri.length, 3);
    assert.equal(apeluriDespre(deschise[0]).length + apeluriDespre(deschise[1]).length + apeluriDespre(pazita).length, 3);
    assert.equal(proaspata(neintrebata).interogata_la, neintrebata.interogata_la, "plata neintrebata isi pastreaza locul din rand");
    assert.equal(urmeCu("trei intrebari la rand").length, 1);
  });

  test("⚠ un raspuns al bancii, chiar nefolositor, rupe sirul tacerilor si la paza", async () => {
    const cum: Raspuns[] = [tace, tace, neinteles, tace, tace, platitaAcum];
    const p = [];
    for (let i = 0; i < cum.length; i++) p.push(raspunde(await incasata({ interogata_la: inUrma((20 - i) * ORA) }), cum[i]));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, sarite: 5 });
    assert.deepEqual(p.map((x) => apeluriDespre(x).length), [1, 1, 1, 1, 1, 1]);
    assert.equal(urmeCu("trei intrebari la rand").length, 0);
  });

  test("✅ o plata incasata a carei comanda a ramas nemarcata se leaga si la intrebarea de paza", async () => {
    /* Abia atinsa (trecerea 3 n-o cere inca), dar niciodata intrebata de paza. */
    const p = raspunde(await nemarcata({ atinsaAcum: 5 * MIN, interogata_la: null }), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, legate: 1, pazite: 1 });
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).egenius_order_id, p.id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("impartirea locurilor unei rulari intre treceri", () => {
  test("fiecare trecere isi are partea ei, in ordinea trecerilor", () => {
    assert.deepEqual(imparte(5, [[1, 2, 3, 4], 2], [[10, 11, 12], 2], [[20], 1]), [1, 2, 10, 11, 20]);
  });

  test("ce ramane liber se da in ordinea trecerilor", () => {
    assert.deepEqual(imparte(6, [[1, 2, 3, 4], 2], [[10], 2], [[20, 21, 22], 1]), [1, 2, 10, 20, 3, 4]);
  });

  test("⚠ o zi cu multe plati deschise nu tine la coada o plata incasata si nemarcata", () => {
    const deschise = Array.from({ length: 80 }, (_, i) => `d${i}`);
    const alese = imparte(50, [[], 10], [deschise, 20], [["nemarcata"], 10], [["nestiuta"], 5], [["inchisa"], 5]);
    assert.equal(alese.length, 50);
    for (const x of ["nemarcata", "nestiuta", "inchisa"]) assert.ok(alese.includes(x), `${x} a ramas pe dinafara`);
    assert.deepEqual(alese.slice(0, 20), deschise.slice(0, 20));
  });

  test("mai putine decat locurile: toate, fara repetari", () => {
    assert.deepEqual(imparte(50, [[1, 2], 10], [[3], 20], [[], 10]), [1, 2, 3]);
  });

  test("⚠ si in rulare: o plata incasata si nemarcata se intreaba chiar daca stau la rand 51 de plati deschise", async () => {
    const deschise = [];
    for (let i = 0; i < 51; i++) deschise.push(raspunde(await plata({ creataAcum: 2 * ORA, atinsaAcum: (120 - i) * MIN }), nimicLaBanca));
    const p = raspunde(await nemarcata(), platitaAcum);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 51, intrebate: 50, inchise: 49, legate: 1, sarite: 2 });
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(apeluriDespre(p).length, 1);
    assert.deepEqual(deschise.slice(49).map((x) => apeluriDespre(x).length), [0, 0]);
  });

  test("⚠ si in rulare, fiecare trecere isi are locurile ei, in ordinea trecerilor (semnele intai); ce ramane se da in aceeasi ordine", async () => {
    const semne = [];
    for (let i = 0; i < 60; i++) {
      semne.push(raspunde(await plata({
        stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 5 * ZI, atinsaAcum: 5 * MIN, notificata_la: inUrma(30_000 + i * 40_000),
      }), neinteles));
    }
    const deschise = [];
    for (let i = 0; i < 60; i++) deschise.push(raspunde(await plata({ creataAcum: 2 * ORA, atinsaAcum: (120 - i) * MIN }), neinteles));
    const nemarcataLaRand = raspunde(await nemarcata(), neinteles);
    const nestiutaLaRand = raspunde(await nestiuta(20 * MIN, { atinsaAcum: 8 * MIN }), neinteles);
    const inchisaLaRand = raspunde(await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, creataAcum: 2 * ORA, atinsaAcum: 56 * MIN }), neinteles);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 60, sarite: 123 });
    assert.deepEqual(intrebateLaRand(), [
      ...semne.slice(0, 10), ...deschise.slice(0, 20), nemarcataLaRand, nestiutaLaRand, inchisaLaRand, ...semne.slice(10, 27),
    ].map((p) => p.id));
  });
});
