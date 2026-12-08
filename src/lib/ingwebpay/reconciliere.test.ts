import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulIngInBaza, puneTabeleleIngInBaza } from "./baza-de-proba";
import { citesteConfigIngwebpay } from "./config";
import { cadentaPazei, imparte, linisteaDeschisei, reconciliazaIngwebpay } from "./reconciliere";
import { MOTIV_NECUNOSCUTA_LA_ING, MOTIV_PORNIRE_NEINCHEIATA, type RandPlata } from "./server";

/*
 * ═══ RECONCILIEREA ING WEBPAY, RULATA CAP-COADA PE O BAZA IN MEMORIE ═══
 *
 * Functia ADEVARATA a cronului (`reconciliazaIngwebpay`), cu interogarile ei adevarate, pe baza de proba a proiectului
 * (filtrele chiar aleg randuri, scrierile chiar se intampla) si cu ING inlocuit la nivel de `fetch`. Se masoara STAREA
 * de dupa (plata, comanda, vestile catre comerciant), ce cereri au plecat la banca si socoteala intoarsa de rulare.
 *
 * ⚠ DE CE E RULATA, nu doar recenzata: ING nu trimite notificari, deci cronul e drumul pe care o plata ajunge pe
 * comanda cand clientul inchide fereastra, si singurul loc in care se afla de banii intorsi. O regula stricata aici
 * (o plata inchisa fara raspunsul bancii, o trecere care nu mai intreaba) nu ar suna nicaieri. La proba mutatiilor
 * din 06.12.2026, cu regulile inca in ruta si pazite numai de recensamantul textului, mutatii ale cronului scapau.
 *
 * ⚠ Raspunsurile bancii au forma din ghidul ei (capitolul 3.6); nimic de aici nu a fost masurat pe mediul ING. Datele
 * de acces sunt nascocite. Fara chei Supabase in mediu: `logError` si `consumaLimita` cad tacut (asa sunt scrise).
 *
 * ⚠ Varstele se dau fata de ACUM (cronul citeste ceasul adevarat). Interogarile cronului ruleaza pe copia din memorie
 * a filtrelor PostgREST (`or`, `orders!inner`, `nullsFirst`: `lib/probe/baza-in-memorie.ts`); pe o baza adevarata au
 * fost rulate la proba cu simulatorul (`docs/plati/INGWEBPAY.md`).
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MIN = 60_000;
const ORA = 3600_000;
const ZI = 86_400_000;

/** Magazinul din mediul de test al bancii si cel din mediul real: tacerile se numara pe mediu. */
const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const MAGAZIN_REAL = "00000000-0000-4000-8000-0000000000b2";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const PAROLA = "Parola-de-proba_1";
const CFG_TEST = {
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
  legatura_verificata: true, versiune_acces: "versiunea-1",
};
const CFG_REAL = { ...CFG_TEST, sandbox: false, username: "MAGAZIN_REAL_API", versiune_acces: "versiunea-2" };
const GAZDA_TEST = "securepay-uat.ing.ro";
const GAZDA_REALA = "securepay.ing.ro";

const NIMIC = { ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, sarite: 0 };
const VESTE_NEVERIFICATE = "ING WebPay: plăți pe care nu le-am putut verifica";
const VESTE_OPRITE = "ING WebPay: plățile sunt oprite până scrii din nou datele de acces";

let baza: BazaInMemorie;
type Apel = { gazda: string; serviciu: string; ingId: string };
let apeluri: Apel[];
/** Ce raspunde banca despre fiecare plata (dupa id-ul ei de la ING). O plata fara raspuns pregatit nu are voie sa fie intrebata. */
let banca: Map<string, (a: Apel) => Response>;
let neasteptate: string[];
let nrComenzi: number;
let nrPlati: number;
const fetchOriginal = globalThis.fetch;

const json = (corp: unknown, status = 200) => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
/** Banca raspunde cu starea platii, la amandoua serviciile, cu forma din ghid. */
const cuStarea = (status: number, x: { depus?: number } = {}) => (a: Apel): Response => {
  if (a.serviciu === "getOrderStatusExtended.do") {
    return json({
      errorCode: "0", errorMessage: "Success", orderNumber: "107370", orderStatus: status, actionCode: 0,
      actionCodeDescription: "Request processed successfully", amount: 2413, currency: "946",
      attributes: [{ name: "mdOrder", value: a.ingId }],
    });
  }
  return json({
    ErrorCode: "0", ErrorMessage: "Success", OrderStatus: status, OrderNumber: "107370", Amount: 2413,
    depositAmount: x.depus ?? (status === 2 ? 2413 : 0), currency: "946",
  });
};
/** Banca nu da niciun raspuns de folosit. */
const tace = (): Response => new Response("<html>Service Unavailable</html>", { status: 503 });
const necunoscuta = (): Response => json({ errorCode: "6", errorMessage: "No such order" });
const accesRefuzat = (): Response => json({ errorCode: "5", errorMessage: "Access denied" });
/** Un refuz al intrebarii care NU priveste datele de acces. */
const altRefuz = (): Response => json({ errorCode: "5", errorMessage: "Parametrul “OrderId” este eronat" });

const inUrma = (ms: number) => new Date(Date.now() - ms).toISOString();

/** O interogare care raspunde cu o eroare orice filtru i s-ar pune; nu ajunge la baza. */
function interogareCuEroare(mesaj: string): unknown {
  const lant: unknown = new Proxy(() => undefined, {
    get: (...deCitit) => (deCitit[1] === "then"
      ? (bine: (v: unknown) => unknown, rau?: (e: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { message: mesaj }, count: null }).then(bine, rau)
      : () => lant),
  });
  return lant;
}
const idIng = (n: number) => `86faed41-d33b-4f10-b3bf-${String(n).padStart(12, "0")}`;
const pagina = (id: string) => `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_ro.html?mdOrder=${id}`;

async function comandaNoua(x: Partial<Rand> = {}): Promise<Rand> {
  nrComenzi++;
  const { data, error } = await baza.from("orders").insert({
    id: `00000000-0000-4000-8000-0000000c${String(nrComenzi).padStart(4, "0")}`, business_id: MAGAZIN,
    order_number: `#${1000 + nrComenzi}`, total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "ingwebpay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    ingwebpay_order_id: null, updated_at: null, ...x,
  }).select("*").single();
  assert.equal(error, null);
  return data as Rand;
}

type DePlata = Partial<RandPlata> & { comanda?: Rand; creataAcum?: number; atinsaAcum?: number };

/**
 * O plata, pe comanda data ori pe una noua. Fara alte date: trimisa clientului acum 25 de minute (pagina ei de zece
 * minute a murit), neatinsa de 15 minute, deci la rand in rularea asta.
 */
async function plata(x: DePlata = {}): Promise<RandPlata> {
  const { comanda: comandaData, creataAcum = 25 * MIN, atinsaAcum = 15 * MIN, ...rest } = x;
  const c = comandaData ?? await comandaNoua(rest.business_id ? { business_id: rest.business_id } : {});
  const ing = idIng(++nrPlati);
  const { data, error } = await baza.from("ingwebpay_plati").insert({
    business_id: c.business_id, order_id: c.id, order_number: c.order_number, mediu: "test", utilizator: "MAGAZIN_API",
    suma_bani: 2413, stare: "trimisa", status_ing: 0, ing_order_id: ing, adresa_plata: pagina(ing),
    created_at: inUrma(creataAcum), updated_at: inUrma(atinsaAcum), valabila_pana: inUrma(creataAcum - 10 * MIN),
    ...rest,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

/** O plata a magazinului din mediul real. */
const plataReala = (x: DePlata = {}) => plata({ business_id: MAGAZIN_REAL, mediu: "live", utilizator: "MAGAZIN_REAL_API", ...x });

/** O plata incasata acum doua ore, care a platit comanda ei; paza banilor intorsi nu a intrebat-o inca niciodata. */
async function incasata(x: DePlata = {}, comanda: Partial<Rand> = {}): Promise<RandPlata> {
  const c = await comandaNoua({ payment_status: "paid", status: "confirmed", ...(x.business_id ? { business_id: x.business_id } : {}), ...comanda });
  const p = await plata({ comanda: c, stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370", creataAcum: 2 * ORA, atinsaAcum: 115 * MIN, ...x });
  baza.schimba("orders", (r) => r.id === c.id, { ingwebpay_order_id: p.ing_order_id });
  return p;
}
const incasataReala = () => incasata({ business_id: MAGAZIN_REAL, mediu: "live", utilizator: "MAGAZIN_REAL_API" });

const proaspata = (p: RandPlata) => (baza.randuri("ingwebpay_plati") as unknown as RandPlata[]).find((x) => x.id === p.id)!;
const comandaLui = (p: RandPlata) => baza.randuri("orders").find((r) => r.id === p.order_id)!;
const notificari = () => baza.randuri("notifications");
const titluri = () => notificari().map((n) => String(n.title));
const cfgInBaza = (magazin = MAGAZIN) => citesteConfigIngwebpay(baza.randuri("store_settings").find((r) => r.business_id === magazin)?.ingwebpay_config ?? null);
const puneConfig = (cfg: Rand | null, magazin = MAGAZIN) => baza.schimba("store_settings", (r) => r.business_id === magazin, { ingwebpay_config: cfg });
const apeluriDespre = (p: RandPlata) => apeluri.filter((a) => a.ingId === p.ing_order_id);
/** Platile intrebate, in ordinea primei cereri despre fiecare. */
const intrebateLaRand = () => [...new Set(apeluri.map((a) => a.ingId))];
const raspunde = (p: RandPlata, cum: (a: Apel) => Response) => { banca.set(p.ing_order_id!, cum); return p; };
/** O rulare a cronului. Fara alt buget: un minut, ca niciuna sa nu se opreasca din lipsa de timp. */
const ruleaza = (bugetMs = MIN, admin: BazaInMemorie = baza) => reconciliazaIngwebpay(admin as never, { bugetMs });
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));
/** O clipa scrisa de cron e „cam acum minus `inUrmaMs`” (cu un minut de joc in fiecare parte). */
function cam(clipa: string | null, inUrmaMs: number, ce: string): void {
  assert.ok(clipa, `${ce}: nu s-a scris nimic`);
  const departe = Math.abs(Date.parse(clipa!) - (Date.now() - inUrmaMs));
  assert.ok(departe < MIN, `${ce}: ${clipa} e la ${Math.round(departe / 1000)} s de unde trebuia`);
}
/** Datele de acces refuzate de banca, asa cum le lasa intrerupatorul in configurarea salvata. */
const REFUZATA = { ...CFG_TEST, acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied", legatura_verificata: false };

beforeEach(async () => {
  baza = puneAccesulIngInBaza(puneTabeleleIngInBaza(new BazaInMemorie()));
  apeluri = [];
  banca = new Map();
  neasteptate = [];
  nrComenzi = 0;
  nrPlati = 0;
  await baza.from("businesses").insert([
    { id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" },
    { id: MAGAZIN_REAL, user_id: PROPRIETAR, slug: "atelier-real", business_name: "Atelier Real SRL", store_name: "Atelier Real" },
  ]);
  await baza.from("store_settings").insert([
    { business_id: MAGAZIN, ingwebpay_config: { ...CFG_TEST } },
    { business_id: MAGAZIN_REAL, ingwebpay_config: { ...CFG_REAL } },
  ]);
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const a: Apel = { gazda: u.host, serviciu: u.pathname.split("/").pop() ?? "", ingId: new URLSearchParams(String(init?.body ?? "")).get("orderId") ?? "" };
    apeluri.push(a);
    const cum = banca.get(a.ingId);
    if (!cum) { neasteptate.push(`${a.serviciu} ${a.ingId}`); return tace(); }
    return cum(a);
  }) as typeof fetch;
});
afterEach(async () => {
  await asteaptaFundalul();
  globalThis.fetch = fetchOriginal;
  assert.deepEqual(neasteptate, [], "banca a fost intrebata despre o plata care nu trebuia intrebata");
  /* Cronul numai intreaba: nu inregistreaza plati. */
  assert.deepEqual([...new Set(apeluri.map((a) => a.serviciu))].filter((s) => s !== "getOrderStatus.do" && s !== "getOrderStatusExtended.do"), []);
  /* Parola nu ajunge nicaieri: nici pe plata (istoric, motiv), nici in ce i se spune comerciantului. */
  const scris = JSON.stringify([baza.randuri("ingwebpay_plati"), baza.randuri("notifications")]);
  assert.ok(!scris.includes(PAROLA), "parola a ajuns in baza");
  assert.ok(!scris.includes(String.fromCharCode(0x2014)), "linie lunga intr-un text scris in baza");
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 1: platile deschise", () => {
  test("✅ clientul a platit si a inchis fereastra: cronul afla de la banca si comanda devine platita", async () => {
    const p = raspunde(await plata(), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).ingwebpay_order_id, p.ing_order_id);
    assert.deepEqual(apeluriDespre(p).map((a) => [a.gazda, a.serviciu]), [[GAZDA_TEST, "getOrderStatus.do"], [GAZDA_TEST, "getOrderStatusExtended.do"]]);
  });

  test("neplatita dupa moartea paginii: `expirata`; respinsa de banca: `respinsa`; comanda ramane neplatita", async () => {
    const neplatita = raspunde(await plata(), cuStarea(0));
    const respinsa = raspunde(await plata(), cuStarea(6));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, intrebate: 2 });
    assert.equal(proaspata(neplatita).stare, "expirata");
    assert.equal(proaspata(respinsa).stare, "respinsa");
    assert.equal(comandaLui(neplatita).payment_status, "unpaid");
    assert.equal(comandaLui(respinsa).payment_status, "unpaid");
  });

  test("⚠⚠ prima citire gaseste plata incasata si deja intoarsa din consola ING: comanda NU se marcheaza platita", async () => {
    const p = raspunde(await plata(), cuStarea(4));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1, intoarse: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.equal(comandaLui(p).ingwebpay_order_id, null);
    assert.equal(notificari().length, 1, "comerciantul afla ca plata a fost intoarsa");
  });

  test("⚠ fiecare plata are pauza ei dupa varsta: cea abia intrebata nu se intreaba din nou", async () => {
    /* [varsta, neatinsa de, se intreaba] */
    const cazuri: [number, number, boolean][] = [
      [30 * MIN, 8 * MIN, false], [30 * MIN, 10 * MIN, true],
      [2 * ORA, 50 * MIN, false], [2 * ORA, 56 * MIN, true],
      [2 * ZI, 5 * ORA, false], [2 * ZI, 6 * ORA + MIN, true],
      [5 * ZI, 23 * ORA, false], [5 * ZI, ZI + MIN, true],
    ];
    const deIntrebat: string[] = [];
    for (const [varsta, neatinsa, seIntreaba] of cazuri) {
      const p = await plata({ creataAcum: varsta, atinsaAcum: neatinsa });
      if (seIntreaba) { raspunde(p, cuStarea(0)); deIntrebat.push(p.ing_order_id!); }
    }
    /* Mai veche de 15 zile: nu se mai citeste deloc. */
    await plata({ creataAcum: 16 * ZI, atinsaAcum: 2 * ZI });
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 8, intrebate: 4 });
    assert.deepEqual(intrebateLaRand().sort(), deIntrebat.sort());
  });

  test("pauzele, pe trepte: zece minute in prima ora, apoi din ora in ora, la sase ore, zilnic; pre-autorizarea din ora in ora o zi", () => {
    assert.equal(linisteaDeschisei("trimisa", 0), 9 * MIN);
    assert.equal(linisteaDeschisei("in_curs", ORA - 1), 9 * MIN);
    assert.equal(linisteaDeschisei("trimisa", ORA), 55 * MIN);
    assert.equal(linisteaDeschisei("trimisa", ZI - 1), 55 * MIN);
    assert.equal(linisteaDeschisei("trimisa", ZI), 6 * ORA);
    assert.equal(linisteaDeschisei("trimisa", 3 * ZI - 1), 6 * ORA);
    assert.equal(linisteaDeschisei("trimisa", 3 * ZI), ZI);
    assert.equal(linisteaDeschisei("preautorizata", 10 * MIN), 55 * MIN);
    assert.equal(linisteaDeschisei("preautorizata", ZI - 1), 55 * MIN);
    assert.equal(linisteaDeschisei("preautorizata", ZI), 6 * ORA);
    assert.equal(linisteaDeschisei("preautorizata", 10 * ZI), 6 * ORA);
  });

  test("✅ o pre-autorizare incasata de comerciant din consola ajunge pe comanda", async () => {
    const p = raspunde(await plata({ stare: "preautorizata", status_ing: 1, creataAcum: 3 * ORA, atinsaAcum: 56 * MIN }), cuStarea(2));
    /* Devenita platita si mai veche de o jumatate de ora, intra in aceeasi rulare si la paza banilor intorsi. */
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, intrebate: 1, pazite: 1 });
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
  });

  test("⚠ o plata „creata” fara raspunsul bancii, mai veche de doua ore, se inchide; una mai tanara ori in alta stare, nu", async () => {
    const faraId = { ing_order_id: null, adresa_plata: null, valabila_pana: null, status_ing: null };
    const uitata = await plata({ ...faraId, stare: "creata", creataAcum: 3 * ORA, atinsaAcum: 3 * ORA });
    const tanara = await plata({ ...faraId, stare: "creata", creataAcum: ORA, atinsaAcum: ORA });
    const ciudata = await plata({ ...faraId, stare: "trimisa", creataAcum: 3 * ORA, atinsaAcum: 3 * ORA });
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, uitate: 1 });
    assert.equal(proaspata(uitata).stare, "eroare");
    assert.equal(proaspata(uitata).motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.equal(proaspata(tanara).stare, "creata");
    assert.equal(proaspata(ciudata).stare, "trimisa");
    assert.equal(apeluri.length, 0);
  });

  test("⚠⚠ banca nu cunoaste plata: se inchide numai dupa ce i-a murit pagina", async () => {
    const moarta = raspunde(await plata(), necunoscuta);
    /* Pornita acum 12 minute: pagina de zece minute a trecut, dar nu si marja de cinci de peste ea. */
    const vie = raspunde(await plata({ creataAcum: 12 * MIN, atinsaAcum: 10 * MIN }), necunoscuta);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, inchise: 1, sarite: 2 });
    assert.equal(proaspata(moarta).stare, "expirata");
    assert.equal(proaspata(moarta).motiv, MOTIV_NECUNOSCUTA_LA_ING);
    assert.equal(proaspata(vie).stare, "trimisa");
    assert.equal(proaspata(vie).motiv, null);
    cam(proaspata(vie).interogata_la, 0, "plata lasata deschisa isi lasa locul din rand");
    assert.equal(apeluri.length, 2, "despre o plata necunoscuta nu se cere si al doilea serviciu");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ fara un raspuns al bancii, o plata deschisa NU se inchide, oricat de veche, iar comerciantul afla dupa sase ore", async () => {
    const tanara = raspunde(await plata(), tace);
    const veche = raspunde(await plata({ stare: "in_curs", status_ing: 5, creataAcum: 60 * ORA, atinsaAcum: 7 * ORA }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 2 });
    assert.equal(proaspata(tanara).stare, "trimisa");
    assert.equal(proaspata(veche).stare, "in_curs");
    for (const p of [tanara, veche]) {
      assert.equal(proaspata(p).motiv, null);
      assert.equal(comandaLui(p).payment_status, "unpaid");
      cam(proaspata(p).interogata_la, 0, "plata fara raspuns isi lasa locul din rand");
      assert.equal(apeluriDespre(p).length, 1);
    }
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const veste = String(notificari()[0].message);
    assert.ok(veste.includes(String(veche.order_number)), "vestea nu numeste comanda veche");
    assert.ok(!veste.includes(String(tanara.order_number)), "vestea numeste o plata mai tanara de sase ore");
    assert.equal(notificari()[0].user_id, PROPRIETAR);
  });

  test("vestea „nu am putut verifica” nu numeste plata lamurita in rularea asta, nici una sub sase ore, nici o pre-autorizare", async () => {
    const muta = raspunde(await plata({ creataAcum: 7 * ORA, atinsaAcum: 2 * ORA }), tace);
    const lamurita = raspunde(await plata({ creataAcum: 7 * ORA, atinsaAcum: 119 * MIN }), cuStarea(0));
    const sub = raspunde(await plata({ creataAcum: 5 * ORA, atinsaAcum: 118 * MIN }), tace);
    /* O pre-autorizare asteapta omul (s-o incaseze din consola), nu banca: despre ea a aflat deja. */
    const blocata = raspunde(await plata({ stare: "preautorizata", status_ing: 1, creataAcum: 7 * ORA, atinsaAcum: 117 * MIN }), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 4, intrebate: 1, sarite: 3 });
    assert.equal(proaspata(lamurita).stare, "expirata");
    assert.equal(proaspata(blocata).stare, "preautorizata");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const veste = String(notificari()[0].message);
    assert.ok(veste.includes(String(muta.order_number)));
    for (const p of [lamurita, sub, blocata]) assert.ok(!veste.includes(String(p.order_number)), `vestea numeste ${p.order_number}`);
  });

  test("⚠⚠ tacerile se numara PE MEDIU: dupa trei la rand in mediul de test restul lui asteapta, iar platile reale se intreaba", async () => {
    const mute = [];
    for (const neatinsa of [20, 19, 18, 17]) mute.push(raspunde(await plata({ atinsaAcum: neatinsa * MIN }), tace));
    const reala = raspunde(await plataReala({ atinsaAcum: 16 * MIN }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 5, intrebate: 1, sarite: 4 });
    assert.deepEqual(mute.map((p) => apeluriDespre(p).length), [1, 1, 1, 0], "a patra intrebare a plecat la o banca muta");
    assert.equal(proaspata(mute[3]).interogata_la, null, "plata neintrebata isi pastreaza locul din rand");
    assert.deepEqual(apeluriDespre(reala).map((a) => a.gazda), [GAZDA_REALA, GAZDA_REALA]);
    assert.equal(comandaLui(reala).payment_status, "paid");
    assert.ok(apeluri.filter((a) => a.gazda === GAZDA_TEST).every((a) => a.serviciu === "getOrderStatus.do"));
  });

  for (const [nume, raspuns] of [["o stare", cuStarea(0)], ["„nu cunosc plata”", necunoscuta], ["un refuz care nu e de acces", altRefuz]] as const) {
    test(`⚠ un raspuns al bancii (${nume}) rupe sirul tacerilor: fara trei la rand, toate platile se intreaba`, async () => {
      const cum = [tace, tace, raspuns, tace, tace, cuStarea(2)];
      const p = [];
      for (let i = 0; i < cum.length; i++) p.push(raspunde(await plata({ atinsaAcum: (20 - i) * MIN }), cum[i]));
      const r = await ruleaza();
      assert.equal(r.ok && r.cercetate, 6);
      assert.deepEqual(p.map((x) => apeluriDespre(x).length > 0), [true, true, true, true, true, true]);
      assert.equal(comandaLui(p[5]).payment_status, "paid");
      assert.equal(cfgInBaza().acces_refuzat_la, "", "niciunul dintre raspunsuri nu e un refuz al datelor de acces");
    });
  }

  for (const [nume, cfg] of [
    ["deconectat", null],
    ["trecut pe alt utilizator API", { ...CFG_TEST, username: "ALTUL_API" }],
    ["trecut pe mediul real", { ...CFG_TEST, sandbox: false }],
    ["cu datele de acces refuzate de banca", REFUZATA],
    ["cu parola care nu se mai poate citi", { ...CFG_TEST, password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }],
  ] as const) {
    test(`⚠⚠ magazin ${nume}: nicio cerere nu pleaca la banca, plata ramane deschisa si comerciantul afla`, async () => {
      puneConfig(cfg === null ? null : { ...cfg });
      const p = await plata({ creataAcum: 7 * ORA, atinsaAcum: 2 * ORA });
      assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1, sarite: 1 });
      assert.equal(apeluri.length, 0);
      assert.equal(proaspata(p).stare, "trimisa");
      cam(proaspata(p).interogata_la, 0, "plata care nu se poate intreba isi lasa locul din rand");
      assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    });
  }

  test("⚠⚠ banca refuza datele de acces: intrerupatorul se pune, iar restul platilor magazinului NU se mai intreaba in rularea asta, pe nicio trecere", async () => {
    const prima = raspunde(await plata({ atinsaAcum: 20 * MIN }), accesRefuzat);
    const aDoua = await plata({ atinsaAcum: 19 * MIN });
    const reala = raspunde(await plataReala({ atinsaAcum: 18 * MIN }), cuStarea(2));
    /* O plata incasata a aceluiasi magazin, la rand la paza banilor intorsi: nici ea nu mai pleaca la banca. */
    const pazita = await incasata();
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 3, intrebate: 1, sarite: 3 });
    assert.deepEqual(apeluriDespre(prima).map((a) => a.serviciu), ["getOrderStatus.do"], "o parola refuzata nu se trimite si la al doilea serviciu");
    assert.equal(apeluriDespre(aDoua).length + apeluriDespre(pazita).length, 0, "o parola refuzata a plecat a doua oara");
    assert.ok(cfgInBaza().acces_refuzat_la, "intrerupatorul nu s-a pus pe configurarea salvata");
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    for (const p of [prima, aDoua]) {
      assert.equal(proaspata(p).stare, "trimisa");
      cam(proaspata(p).interogata_la, 0, "plata isi lasa locul din rand");
    }
    cam(proaspata(pazita).interogata_la, 0, "plata pazita isi lasa locul din rand");
    /* Alt magazin, alte date de acces: merge mai departe. */
    assert.equal(comandaLui(reala).payment_status, "paid");
    assert.equal(cfgInBaza(MAGAZIN_REAL).acces_refuzat_la, "");
  });

  test("setarile magazinului nu se pot citi: plata se sare fara sa fie atinsa, iar citirea se incearca din nou la urmatoarea", async () => {
    const prima = await plata({ atinsaAcum: 20 * MIN });
    const aDoua = raspunde(await plata({ atinsaAcum: 19 * MIN }), cuStarea(2));
    baza.cade("store_settings", "select");
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, intrebate: 1, sarite: 1 });
    assert.equal(apeluriDespre(prima).length, 0);
    assert.equal(proaspata(prima).interogata_la, null);
    assert.equal(proaspata(prima).stare, "trimisa");
    assert.equal(comandaLui(aDoua).payment_status, "paid");
  });

  test("⚠ platile nu se pot citi: rularea spune ca a cazut (ruta raspunde 503), nu „nimic de facut”", async () => {
    const p = await plata();
    /*
     * Oricare dintre cele trei citiri de la inceput: platile deschise, cele inchise fara bani, cele nemarcate. Citirea
     * a `aCata` primeste o eroare in locul raspunsului; celelalte doua ajung la baza.
     *
     * ⚠ Nu cu `baza.cade(...)`: cele trei citiri sunt intr-un `Promise.all`, deci se executa dupa ce s-au alcatuit
     * toate, iar `cade` pica urmatoarea citire EXECUTATA, adica mereu prima (gasit la proba eGenius, 07.12.2026: o
     * eroare a citirii a doua ori a treia, scoasa din socoteala, nu facea nicio proba sa cada).
     */
    for (const aCata of [1, 2, 3]) {
      let citiri = 0;
      let picate = 0;
      const cuCitireaPicata = new Proxy(baza, {
        get(tinta, cheie) {
          if (cheie === "from") {
            return (tabel: string) => {
              if (tabel !== "ingwebpay_plati" || ++citiri !== aCata) return tinta.from(tabel);
              picate++;
              return interogareCuEroare("baza a cazut");
            };
          }
          const v: unknown = Reflect.get(tinta, cheie, tinta);
          return typeof v === "function" ? v.bind(tinta) : v;
        },
      });
      assert.deepEqual(await ruleaza(MIN, cuCitireaPicata), { ok: false, error: "citire esuata" }, `citirea ${aCata}`);
      assert.deepEqual([citiri, picate], [3, 1], `citirea ${aCata}: trei citiri, numai ea picata`);
    }
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
  });

  test("timpul rularii s-a terminat: restul platilor raman pentru rularea urmatoare, neatinse", async () => {
    const p = [await plata(), await plata(), await incasata()];
    assert.deepEqual(await ruleaza(-1), { ...NIMIC, cercetate: 2, sarite: 3 });
    assert.equal(apeluri.length, 0);
    assert.deepEqual(p.map((x) => proaspata(x).interogata_la), [null, null, null]);
  });

  test("⚠ cel mult 40 de intrebari pe rulare, cele mai de demult atinse intai; restul raman la rand, numarate", async () => {
    const p = [];
    for (let i = 0; i < 42; i++) p.push(await plata({ creataAcum: 2 * ORA, atinsaAcum: (100 - i) * MIN }));
    for (const x of p.slice(0, 40)) raspunde(x, cuStarea(0));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 42, intrebate: 40, sarite: 2 });
    assert.deepEqual(intrebateLaRand(), p.slice(0, 40).map((x) => x.ing_order_id));
    assert.deepEqual(p.slice(40).map((x) => proaspata(x).stare), ["trimisa", "trimisa"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 2: platile inchise fara bani se mai intreaba o zi", () => {
  test("✅ platita dupa ce am socotit-o expirata: redevine platita si comanda se marcheaza; cea respinsa ramane respinsa", async () => {
    const expirata = raspunde(await plata({ stare: "expirata", creataAcum: 100 * MIN, atinsaAcum: 70 * MIN }), cuStarea(2));
    const respinsa = raspunde(await plata({ stare: "respinsa", status_ing: 6, creataAcum: 100 * MIN, atinsaAcum: 70 * MIN }), cuStarea(6));
    /* Plata redevenita platita e mai veche de o jumatate de ora: intra in aceeasi rulare si la paza banilor intorsi. */
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 2, pazite: 1 });
    assert.equal(proaspata(expirata).stare, "platita");
    assert.equal(comandaLui(expirata).payment_status, "paid");
    assert.equal(comandaLui(expirata).ingwebpay_order_id, expirata.ing_order_id);
    assert.equal(proaspata(respinsa).stare, "respinsa");
    assert.equal(comandaLui(respinsa).payment_status, "unpaid");
  });

  test("la o ora de la inchidere, apoi la sase ore, cel mult 26 de ore de la pornire", async () => {
    /* [varsta, neatinsa de, se intreaba] */
    const cazuri: [number, number, boolean][] = [
      [100 * MIN, 30 * MIN, false],
      [100 * MIN, 61 * MIN, true],
      [3 * ORA, 2 * ORA, false],
      [8 * ORA, 6 * ORA + MIN, true],
      [27 * ORA, 20 * ORA, false],
    ];
    const deIntrebat: string[] = [];
    for (const [varsta, neatinsa, seIntreaba] of cazuri) {
      const p = await plata({ stare: "expirata", creataAcum: varsta, atinsaAcum: neatinsa });
      if (seIntreaba) { raspunde(p, cuStarea(0)); deIntrebat.push(p.ing_order_id!); }
    }
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 2 });
    assert.deepEqual(intrebateLaRand().sort(), deIntrebat.sort());
  });

  test("o plata inchisa de noi ca „eroare” (n-a ajuns la banca) nu se mai intreaba", async () => {
    await plata({ stare: "eroare", creataAcum: 100 * MIN, atinsaAcum: 70 * MIN });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(apeluri.length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("trecerea 3: o plata incasata nu ramane nemarcata din cauza noastra", () => {
  /** O plata incasata a carei comanda a ramas neplatita (baza a cazut intre cele doua scrieri). Paza banilor intorsi a intrebat-o abia acum. */
  const nemarcata = (x: DePlata = {}, comanda: Partial<Rand> = {}) => comandaNoua(comanda).then((c) => plata({
    comanda: c, stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370", creataAcum: 2 * ORA, atinsaAcum: 20 * MIN,
    interogata_la: inUrma(0), ...x,
  }));

  test("✅ comanda ramasa neplatita se leaga la urmatoarea rulare", async () => {
    const p = raspunde(await nemarcata(), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1, legate: 1 });
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).ingwebpay_order_id, p.ing_order_id);
  });

  test("cu pauza: la un sfert de ora in prima zi, apoi la trei ore, cel mult sapte zile", async () => {
    const cazuri: [number, number, boolean][] = [
      [2 * ORA, 10 * MIN, false], [2 * ORA, 15 * MIN, true],
      [2 * ZI, 2 * ORA, false], [2 * ZI, 3 * ORA + MIN, true],
      [8 * ZI, ZI, false],
    ];
    const deIntrebat: string[] = [];
    for (const [varsta, neatinsa, seIntreaba] of cazuri) {
      const p = await nemarcata({ creataAcum: varsta, atinsaAcum: neatinsa });
      if (seIntreaba) { raspunde(p, cuStarea(2)); deIntrebat.push(p.ing_order_id!); }
    }
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 2, legate: 2 });
    assert.deepEqual(intrebateLaRand().sort(), deIntrebat.sort());
  });

  test("⚠ nu intra aici: comanda deja platita, rambursata, anulata ori cu alta metoda, si plata din care s-au intors bani (stiuti ori nu)", async () => {
    await nemarcata({}, { payment_status: "paid" });
    await nemarcata({}, { payment_status: "refunded" });
    await nemarcata({}, { status: "cancelled" });
    await nemarcata({}, { payment_method: "cash_on_delivery" });
    await nemarcata({ intors_bani: 500 });
    await nemarcata({ intors_bani: null });
    await nemarcata({ intors_bani: 2413 });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(apeluri.length, 0);
  });

  test("⚠ comanda editata dupa pornirea platii (alt total): plata se intreaba, dar nu se leaga singura; comerciantul afla o data", async () => {
    const p = raspunde(await nemarcata({}, { total: 30 }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, intrebate: 1 });
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.equal(notificari().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ trecerea 4: paza banilor intorsi", () => {
  test("✅ plata rambursata toata din consola ING: comanda devine „rambursata”, o singura data", async () => {
    const p = raspunde(await incasata(), cuStarea(4));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comandaLui(p).payment_status, "refunded");
    /* O plata de doua ore se intreaba din trei in trei ore: urmatoarea intrebare vine peste trei ore de acum. */
    cam(proaspata(p).interogata_la, 0, "locul din rand dupa o intrebare buna");
    assert.equal(notificari().length, 1);
    /* Rularea urmatoare nu o mai intreaba (nu i-a venit randul) si nu mai spune nimic. */
    banca.clear();
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(notificari().length, 1);
  });

  test("✅ rambursare in parte: suma se tine minte, comanda ramane platita, comerciantul afla", async () => {
    const p = raspunde(await incasata(), cuStarea(2, { depus: 1413 }));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1 });
    assert.equal(proaspata(p).intors_bani, 1000);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(notificari().length, 1);
  });

  test("nimic intors: plata e socotita pazita si isi ia pauza dupa varsta ei", async () => {
    const tanara = raspunde(await incasata(), cuStarea(2));
    const veche = raspunde(await incasata({ creataAcum: 3 * ZI, atinsaAcum: 2 * ZI }), cuStarea(2));
    const batrana = raspunde(await incasata({ creataAcum: 40 * ZI, atinsaAcum: 2 * ZI }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 3 });
    assert.equal(proaspata(tanara).intors_bani, 0);
    cam(proaspata(tanara).interogata_la, 0, "pana la doua zile: din trei in trei ore");
    cam(proaspata(veche).interogata_la, -9 * ORA, "pana la o luna: la douasprezece ore");
    cam(proaspata(batrana).interogata_la, -21 * ORA, "peste o luna: zilnic");
    assert.equal(notificari().length, 0);
  });

  test("cat de des: din trei in trei ore doua zile, la douasprezece ore o luna, apoi zilnic", () => {
    assert.equal(cadentaPazei(0), 3 * ORA);
    assert.equal(cadentaPazei(2 * ZI - 1), 3 * ORA);
    assert.equal(cadentaPazei(2 * ZI), 12 * ORA);
    assert.equal(cadentaPazei(30 * ZI - 1), 12 * ORA);
    assert.equal(cadentaPazei(30 * ZI), ZI);
  });

  test("⚠⚠ o intrebare fara raspuns NU inseamna „nimic intors”: nu se scrie nimic despre bani si plata se reia peste 20 de minute", async () => {
    const p = raspunde(await incasata(), tace);
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(comandaLui(p).payment_status, "paid");
    cam(proaspata(p).interogata_la, 3 * ORA - 20 * MIN, "locul din rand dupa o intrebare picata");
    assert.equal(notificari().length, 0);
  });

  test("plata din care s-au intors toti banii iese din rand fara nicio cerere la banca", async () => {
    const p = await incasata({ intors_bani: 2413 }, { payment_status: "refunded", status: "refunded" });
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(apeluri.length, 0);
    assert.ok(Date.parse(proaspata(p).interogata_la!) > Date.now() + 100 * ZI, "plata intoarsa toata mai sta la rand");
  });

  test("⚠ plata intoarsa doar in parte, ori cu suma nestiuta, ramane la rand: restul se poate intoarce si el", async () => {
    const inParte = raspunde(await incasata({ intors_bani: 1000 }), cuStarea(4));
    const nestiuta = raspunde(await incasata({ intors_bani: null }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 2, intoarse: 1 });
    assert.equal(proaspata(inParte).intors_bani, 2413);
    assert.equal(comandaLui(inParte).payment_status, "refunded");
    assert.equal(proaspata(nestiuta).intors_bani, null, "„nu stim cat” nu se sterge cu o citire care nu spune nimic nou");
  });

  test("fereastra: de la o jumatate de ora dupa pornire pana la 120 de zile, si numai cand i-a venit randul", async () => {
    await incasata({ creataAcum: 121 * ZI, atinsaAcum: 100 * ZI });
    await incasata({ creataAcum: 10 * MIN, atinsaAcum: 9 * MIN });
    await incasata({ interogata_la: inUrma(ORA) });
    const laRand = raspunde(await incasata({ interogata_la: inUrma(4 * ORA) }), cuStarea(2));
    const batrana = raspunde(await incasata({ creataAcum: 119 * ZI, atinsaAcum: 100 * ZI }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 2 });
    assert.deepEqual(intrebateLaRand().sort(), [laRand.ing_order_id, batrana.ing_order_id].sort());
  });

  test("⚠ randul: cele niciodata intrebate intai, apoi cea mai de demult intrebata; cel mult 60 pe rulare, restul la urmatoarea", async () => {
    const vechi = [];
    for (const ore of [5, 9, 7]) vechi.push(raspunde(await incasata({ creataAcum: 2 * ZI, atinsaAcum: ZI, interogata_la: inUrma(ore * ORA) }), cuStarea(2)));
    const ultima = await incasata({ creataAcum: 2 * ZI, atinsaAcum: ZI, interogata_la: inUrma(4 * ORA) });
    const niciodata: string[] = [];
    for (let i = 0; i < 57; i++) niciodata.push(raspunde(await incasata({ creataAcum: 2 * ZI, atinsaAcum: ZI }), cuStarea(2)).ing_order_id!);
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 60 });
    const laRand = intrebateLaRand();
    assert.deepEqual(laRand.slice(0, 57).sort(), [...niciodata].sort(), "cele niciodata intrebate nu au fost primele");
    assert.deepEqual(laRand.slice(57), [vechi[1].ing_order_id, vechi[2].ing_order_id, vechi[0].ing_order_id]);
    assert.equal(apeluriDespre(ultima).length, 0, "a 61-a plata a fost intrebata in aceeasi rulare");
  });

  for (const [nume, cfg] of [
    ["deconectat", null],
    ["trecut pe alt utilizator API", { ...CFG_TEST, username: "ALTUL_API" }],
    ["cu datele de acces refuzate de banca", REFUZATA],
  ] as const) {
    test(`⚠ magazin ${nume}: paza nu trimite nimic la banca, iar plata isi lasa locul din rand`, async () => {
      puneConfig(cfg === null ? null : { ...cfg });
      const p = await incasata();
      assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
      assert.equal(apeluri.length, 0);
      cam(proaspata(p).interogata_la, 0, "locul din rand al unei plati care nu se poate intreba");
      assert.equal(proaspata(p).intors_bani, 0);
    });
  }

  test("⚠⚠ banca refuza datele de acces la paza: intrerupatorul se pune, iar a doua plata a magazinului nu mai pleaca la banca", async () => {
    const prima = raspunde(await incasata(), accesRefuzat);
    const aDoua = await incasata();
    const reala = raspunde(await incasataReala(), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, sarite: 2 });
    assert.deepEqual(apeluriDespre(prima).map((a) => a.serviciu), ["getOrderStatus.do"]);
    assert.equal(apeluriDespre(aDoua).length, 0, "o parola refuzata a plecat a doua oara");
    assert.ok(cfgInBaza().acces_refuzat_la, "intrerupatorul nu s-a pus pe configurarea salvata");
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    assert.equal(proaspata(prima).intors_bani, 0);
    cam(proaspata(prima).interogata_la, 3 * ORA - 20 * MIN, "plata refuzata se reia curand (dupa ce omul scrie datele din nou)");
    cam(proaspata(aDoua).interogata_la, 0, "plata sarita isi lasa locul din rand");
    assert.equal(apeluriDespre(reala).length, 2, "alt magazin, alte date de acces: se intreaba");
  });

  test("setarile nu se pot citi: plata ramane in capul randului, neatinsa", async () => {
    const p = await incasata();
    baza.cade("store_settings", "select");
    assert.deepEqual(await ruleaza(), { ...NIMIC, sarite: 1 });
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
  });

  test("randul de paza nu se poate citi: rularea nu cade si nu intreaba nimic; se reia la urmatoarea", async () => {
    const p = await incasata();
    /* Cronul citeste platile de trei ori la inceput; a patra citire e randul de paza. */
    let citiri = 0;
    const cuPazaPicata = new Proxy(baza, {
      get(tinta, cheie) {
        if (cheie === "from") {
          return (tabel: string) => {
            if (tabel === "ingwebpay_plati" && ++citiri === 4) baza.cade("ingwebpay_plati", "select");
            return tinta.from(tabel);
          };
        }
        const v: unknown = Reflect.get(tinta, cheie, tinta);
        return typeof v === "function" ? v.bind(tinta) : v;
      },
    });
    assert.deepEqual(await ruleaza(MIN, cuPazaPicata), NIMIC);
    assert.equal(citiri, 4);
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(p).interogata_la, null);
    /* Rularea urmatoare o gaseste. */
    raspunde(p, cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1 });
  });

  test("⚠⚠ si paza numara tacerile pe mediu: dupa trei la rand in mediul de test, platile reale se intreaba mai departe", async () => {
    const mute = [];
    for (let i = 0; i < 4; i++) mute.push(raspunde(await incasata(), tace));
    const reala = raspunde(await incasataReala(), cuStarea(4));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, intoarse: 1, sarite: 4 });
    assert.deepEqual(mute.map((p) => apeluriDespre(p).length), [1, 1, 1, 0]);
    assert.equal(proaspata(mute[3]).interogata_la, null);
    assert.equal(comandaLui(reala).payment_status, "refunded");
  });

  test("⚠ un raspuns al bancii, chiar nefolositor („nu cunosc plata”), rupe sirul tacerilor si la paza", async () => {
    const cum = [tace, tace, necunoscuta, tace, tace, cuStarea(2)];
    const p = [];
    for (const c of cum) p.push(raspunde(await incasata(), c));
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1, sarite: 5 });
    assert.deepEqual(p.map((x) => apeluriDespre(x).length > 0), [true, true, true, true, true, true]);
    /* „Nu cunosc plata” nu e „nimic intors”: plata se reia curand, ca dupa o tacere. */
    cam(proaspata(p[2]).interogata_la, 3 * ORA - 20 * MIN, "locul din rand dupa un raspuns nefolositor");
    assert.equal(proaspata(p[2]).intors_bani, 0);
  });

  test("tacerile de la platile deschise se aduna cu cele de la paza: e aceeasi banca, in aceeasi rulare", async () => {
    const deschise = [raspunde(await plata({ atinsaAcum: 20 * MIN }), tace), raspunde(await plata({ atinsaAcum: 19 * MIN }), tace)];
    const pazite = [raspunde(await incasata(), tace), await incasata()];
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 2, sarite: 4 });
    assert.deepEqual([...deschise, ...pazite].map((p) => apeluriDespre(p).length), [1, 1, 1, 0]);
  });

  test("✅ o plata incasata a carei comanda a ramas nemarcata se leaga si la intrebarea de paza", async () => {
    const c = await comandaNoua();
    const p = raspunde(await plata({ comanda: c, stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370", creataAcum: 9 * ZI, atinsaAcum: ZI }), cuStarea(2));
    /* Mai veche de sapte zile: trecerea 3 nu o mai cauta, dar paza o intreaba 120 de zile. */
    assert.deepEqual(await ruleaza(), { ...NIMIC, pazite: 1 });
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).ingwebpay_order_id, p.ing_order_id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("impartirea locurilor unei rulari intre treceri", () => {
  const lista = (litera: string, n: number) => Array.from({ length: n }, (_, i) => `${litera}${i + 1}`);

  test("fiecare trecere isi are partea ei, in ordinea trecerilor", () => {
    const alese = imparte(40, [lista("d", 30), 25], [lista("n", 12), 10], [lista("i", 7), 5]);
    assert.equal(alese.length, 40);
    assert.deepEqual(alese.slice(0, 25), lista("d", 25));
    assert.deepEqual(alese.slice(25, 35), lista("n", 10));
    assert.deepEqual(alese.slice(35), lista("i", 5));
  });

  test("⚠ o zi cu multe plati deschise nu tine la coada o plata incasata si nemarcata", () => {
    const alese = imparte(40, [lista("d", 400), 25], [lista("n", 1), 10], [lista("i", 1), 5]);
    assert.ok(alese.includes("n1") && alese.includes("i1"));
    assert.equal(alese.length, 40);
    /* Locurile ramase libere se dau in ordinea trecerilor: aici, tot platilor deschise. */
    assert.deepEqual(alese.slice(27), lista("d", 38).slice(25));
  });

  test("mai putine decat locurile: toate, fara repetari", () => {
    const alese = imparte(40, [lista("d", 3), 25], [lista("n", 2), 10], [[], 5]);
    assert.deepEqual(alese, ["d1", "d2", "d3", "n1", "n2"]);
  });

  test("⚠ si in rulare: o plata incasata si nemarcata se intreaba chiar daca stau la rand 41 de plati deschise", async () => {
    const deschise = [];
    for (let i = 0; i < 41; i++) deschise.push(await plata({ creataAcum: 2 * ORA, atinsaAcum: (110 - i) * MIN }));
    for (const x of deschise.slice(0, 39)) raspunde(x, cuStarea(0));
    const c = await comandaNoua();
    const nemarcata = raspunde(await plata({
      comanda: c, stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370", creataAcum: 2 * ORA, atinsaAcum: 20 * MIN,
      interogata_la: inUrma(0),
    }), cuStarea(2));
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 41, intrebate: 40, legate: 1, sarite: 2 });
    assert.equal(comandaLui(nemarcata).payment_status, "paid");
    assert.equal(apeluriDespre(deschise[39]).length + apeluriDespre(deschise[40]).length, 0);
  });
});
