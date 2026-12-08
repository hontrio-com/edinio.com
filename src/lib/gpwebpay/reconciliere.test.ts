import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  CFG_BRUT, MAGAZIN, MERCHANT, MIN, ORA, PROPRIETAR, STRAINA,
  cuInainteDe, cuInterogarea, eroareLaGpe, inchideLumea, istoric, lume, lumeNoua, notificari, plati, proaspata, seminte, stareLaGpe, taceGpe,
  titluri, urme,
  type ApelGp,
} from "./lumea-de-proba";
import { citesteConfigGpwebpay } from "./config";
import {
  cadentaPazei, deCandNuSeStie, imparte, linisteaDeschisei, linisteaInchisei, linisteaNemarcatei, linisteaNestiutei, linisteaSemnului,
  reconciliazaGp,
} from "./reconciliere";
import {
  MOTIV_FARA_INTOARCERE, MOTIV_PORNIRE_NEINCHEIATA, inchideFaraIntoarcereGp, inchidePlataDeschisaGp, spuneCaGpNuRaspunde,
  spuneFaraIntoarcereGp, type RandPlata,
} from "./server";

/*
 * ═══ RECONCILIEREA BCR GP WEBPAY, RULATA CAP-COADA PE O BAZA IN MEMORIE ═══
 *
 * Functia ADEVARATA a cronului (`reconciliazaGp`), cu interogarile ei adevarate, pe baza de proba (filtrele chiar
 * aleg randuri, scrierile chiar se intampla) si cu serviciul web GPE inlocuit la nivel de `fetch` (raspunsuri semnate,
 * verificate de clientul adevarat). Se masoara STAREA de dupa (plata, comanda, vestile catre comerciant, jurnalul), ce
 * cereri au plecat la GPE si socoteala intoarsa de rulare.
 *
 * ⚠⚠ DE CE E RULATA: o plata facuta de un client care a inchis fereastra inainte de intoarcere ajunge pe comanda numai
 * de aici; iar la un magazin fara serviciu web, cronul e cel care inchide platile ramase fara intoarcere si ii spune
 * comerciantului ce sa caute in portal.
 *
 * ⚠ Raspunsurile au forma din WS API v1.19; nimic de aici nu a fost masurat pe un cont GP webpay. Varstele se dau fata
 * de ACUM (cronul citeste ceasul adevarat).
 */

const ZI = 24 * ORA;
const GAZDA_TEST = "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";
const GAZDA_REALA = "https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";

/** Al doilea magazin: alt cont GP webpay, in mediul real (nascocit). */
const MAGAZIN_2 = "00000000-0000-4000-8000-0000000000b2";
const MERCHANT_2 = "1234567890";
const CFG_2 = { ...CFG_BRUT, merchant_number: MERCHANT_2, sandbox: false, versiune_chei: "versiunea-2" };

const NIMIC = {
  ok: true, cercetate: 0, intrebate: 0, uitate: 0, inchise: 0, legate: 0, pazite: 0, intoarse: 0, semnate: 0, spuseFaraIntoarcere: 0, sarite: 0,
};
const ACTIUNE = "gpwebpay-reconciliere";
const VESTE_NEVERIFICATE = "BCR GP webpay: plăți pe care nu le-am putut verifica";
const VESTE_OPRITE = "BCR GP webpay: plățile sunt oprite până scrii din nou cheile";
const VESTE_FARA_INTOARCERE = "BCR GP webpay: plăți de verificat în portal";
const MOTIV_EXPIRATA = "Pagina de plată a expirat fără ca plata să fie făcută.";

type Raspuns = (a: ApelGp) => Response | Promise<Response>;
/** Ce raspunde GPE despre fiecare plata (dupa numarul ei). O plata fara raspuns pregatit nu are voie sa fie intrebata. */
let gpe: Map<string, Raspuns>;
let neasteptate: string[];
let nrComenzi: number;

const platitaLaGpe: Raspuns = stareLaGpe("8", "CAPTURED", "SENT_TO_SETTLEMENT");
const neinceputa: Raspuns = stareLaGpe("1", "PENDING_AUTHORIZATION", "PGW_PAGE");
const in3ds: Raspuns = stareLaGpe("2", "PENDING_AUTHORIZATION", "3DS_REDIRECT");
const laBancaClientului: Raspuns = stareLaGpe("3", "PENDING_AUTHORIZATION", "PAYMENT_REDIRECT");
const respinsaLaGpe: Raspuns = stareLaGpe("13", "UNPAID", "DECLINED");
const renuntataLaGpe: Raspuns = stareLaGpe("20", "UNPAID", "CANCELED");
const blocataLaGpe: Raspuns = stareLaGpe("4", "PENDING_CAPTURE");
const rambursataLaGpe: Raspuns = stareLaGpe("11", "REFUNDED", "SENT_TO_SETTLEMENT");
const inParteLaGpe: Raspuns = stareLaGpe("11", "PARTIAL_PAYMENT", "PENDING_REFUND_SETTLEMENT");
const negasita: Raspuns = eroareLaGpe(15, 0, "Object not found");
const tace: Raspuns = taceGpe();
const cheiRefuzate: Raspuns = eroareLaGpe(31, 0, "Wrong digest");
const faraServiciu: Raspuns = eroareLaGpe(25, 0, "Operation not allowed for user");
const tehnica: Raspuns = eroareLaGpe(1000, 0, "Technical problem");
const strain: Raspuns = stareLaGpe("8", "CAPTURED", undefined, { gpe: STRAINA.privata });
/** O pereche state/status care nu se potriveste: nimic de hotarat din ea. */
const neinteleasa: Raspuns = stareLaGpe("4", "CAPTURED");

const inUrma = (ms: number) => new Date(Date.now() - ms).toISOString();

async function comandaNoua(x: Partial<Rand> = {}): Promise<Rand> {
  nrComenzi++;
  const { data, error } = await lume.baza.from("orders").insert({
    id: `00000000-0000-4000-8000-0000000c${String(nrComenzi).padStart(4, "0")}`, business_id: MAGAZIN,
    order_number: `#${1000 + nrComenzi}`, total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "gpwebpay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    gpwebpay_order_id: null, updated_at: null, ...x,
  }).select("*").single();
  assert.equal(error, null);
  return data as Rand;
}

type DePlata = Partial<RandPlata> & { comanda?: Rand; trimisaAcum?: number; atinsaAcum?: number };

/**
 * O plata, pe comanda data ori pe una noua. Fara alte date: formularul primit acum 24 de minute (pagina GPE mai
 * traieste), neatinsa de 15 minute, deci la rand in rularea asta.
 */
async function plata(x: DePlata = {}): Promise<RandPlata> {
  const { comanda: data, trimisaAcum = 24 * MIN, atinsaAcum = 15 * MIN, ...rest } = x;
  const c = data ?? await comandaNoua(rest.business_id ? { business_id: rest.business_id } : {});
  const { data: p, error } = await lume.baza.from("gpwebpay_plati").insert({
    business_id: c.business_id, order_id: c.id, order_number: c.order_number, mediu: "test", merchant_number: MERCHANT,
    suma_bani: 2413, stare: "trimisa", versiune_chei: "versiunea-1",
    created_at: inUrma(trimisaAcum + MIN), trimisa_la: inUrma(trimisaAcum), updated_at: inUrma(atinsaAcum),
    istoric: [{ la: inUrma(trimisaAcum + MIN), fel: "pornita" }, { la: inUrma(trimisaAcum), fel: "formular" }],
    ...rest,
  } as Rand).select("*").single();
  assert.equal(error, null);
  return p as RandPlata;
}

/** O plata a celui de-al doilea magazin (mediul real). */
const plata2 = async (x: DePlata = {}) =>
  plata({ business_id: MAGAZIN_2, mediu: "live", merchant_number: MERCHANT_2, versiune_chei: "versiunea-2", ...x });

/** O plata a carei pagina a murit (formularul dat acum doua ore), neatinsa de o ora: la rand. */
const veche = (x: DePlata = {}) => plata({ trimisaAcum: 2 * ORA, atinsaAcum: ORA, ...x });

/**
 * O plata incasata acum doua ore, care a platit comanda ei; paza n-a intrebat-o inca niciodata. Cu `gpwebpay_order_id`
 * dat anume in `comanda`, comanda ramane legata de ce s-a dat.
 */
async function incasata(x: DePlata = {}, comanda: Partial<Rand> = {}): Promise<RandPlata> {
  const c = await comandaNoua({ payment_status: "paid", status: "confirmed", ...(x.business_id ? { business_id: x.business_id } : {}), ...comanda });
  const p = await plata({ comanda: c, stare: "platita", status_banca: "CAPTURED", trimisaAcum: 2 * ORA, atinsaAcum: 115 * MIN, ...x });
  if (!("gpwebpay_order_id" in comanda)) lume.baza.schimba("orders", (r) => r.id === c.id, { gpwebpay_order_id: p.id });
  return p;
}

/**
 * O plata incasata a carei comanda a ramas NEMARCATA (baza a cazut intre scrierea platii si marcarea comenzii):
 * formular dat acum 39 de minute, neatinsa de 15, pazita acum zece minute (deci numai trecerea 3 o cere).
 */
async function nemarcata(x: DePlata = {}, comanda: Partial<Rand> = {}): Promise<RandPlata> {
  const c = await comandaNoua(comanda);
  return plata({ comanda: c, stare: "platita", status_banca: "CAPTURED", trimisaAcum: 39 * MIN, interogata_la: inUrma(10 * MIN), ...x });
}

/** O plata incasata despre care nu stim cat s-a intors (PARTIAL_PAYMENT), de `deCat` incoace; pazita acum zece minute. */
const nestiuta = (deCat: number, x: DePlata = {}) => incasata({
  intors_bani: null, status_banca: "PARTIAL_PAYMENT", interogata_la: inUrma(10 * MIN), trimisaAcum: deCat + 2 * ORA,
  istoric: [
    { la: inUrma(deCat + 2 * ORA), fel: "formular" },
    { la: inUrma(deCat + ORA), fel: "cron", stare: "platita", state: "8", status: "CAPTURED", intors: "nimic" },
    { la: inUrma(deCat), fel: "cron", stare: "platita", state: "11", status: "PARTIAL_PAYMENT", intors: "nestiut" },
  ],
  ...x,
});

const comandaLui = (p: Pick<RandPlata, "order_id">) => lume.baza.randuri("orders").find((r) => r.id === p.order_id)!;
const cfgInBazaLui = (magazin: string) =>
  citesteConfigGpwebpay(lume.baza.randuri("store_settings").find((r) => r.business_id === magazin)?.gpwebpay_config ?? null);
const puneConfig = (cfg: Rand | null, magazin = MAGAZIN) => lume.baza.schimba("store_settings", (r) => r.business_id === magazin, { gpwebpay_config: cfg });
const despre = (p: Pick<RandPlata, "numar">) => lume.apeluri.filter((a) => a.numar === String(p.numar));
const raspunde = <T extends Pick<RandPlata, "numar">>(p: T, cum: Raspuns): T => { gpe.set(String(p.numar), cum); return p; };
/** O rulare a cronului. Fara alt buget: un minut, ca niciuna sa nu se opreasca din lipsa de timp. */
const ruleaza = (bugetMs = MIN, admin: unknown = lume.baza) => reconciliazaGp(admin as never, { bugetMs });
/** Da inapoi `updated_at` al platii (de mana, fara declansator): ca si cum de la ultima scriere ar fi trecut `ms`. */
const neatinsaDe = (p: Pick<RandPlata, "id">, ms: number, cu: Partial<RandPlata> = {}) =>
  lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { updated_at: inUrma(ms), ...cu });
/** O clipa scrisa de cron e „cam acum minus `inUrmaMs`” (cu un minut de joc in fiecare parte). */
function cam(clipa: string | null, inUrmaMs: number, ce: string): void {
  assert.ok(clipa, `${ce}: nu s-a scris nimic`);
  const departe = Math.abs(Date.parse(clipa!) - (Date.now() - inUrmaMs));
  assert.ok(departe < MIN, `${ce}: ${clipa} e la ${Math.round(departe / 1000)} s de unde trebuia`);
}
const urmeCu = (inceput: string) => lume.jurnal.filter((j) => j.action === ACTIUNE && j.message.startsWith(inceput));

beforeEach(async () => {
  lumeNoua();
  seminte();
  await lume.baza.from("businesses").insert({ id: MAGAZIN_2, user_id: PROPRIETAR, slug: "atelier-real", business_name: "Atelier Real SRL", store_name: "Atelier Real" });
  await lume.baza.from("store_settings").insert({ business_id: MAGAZIN_2, gpwebpay_config: { ...CFG_2 } });
  gpe = new Map();
  neasteptate = [];
  nrComenzi = 0;
  lume.peGpe = (a) => {
    const cum = a.operatie === "getPaymentStatus" ? gpe.get(a.numar) : undefined;
    if (!cum) {
      neasteptate.push(`${a.operatie} ${a.numar}`);
      return tace(a);
    }
    return cum(a);
  };
});
afterEach(async () => {
  await inchideLumea();
  /* Cronul numai intreaba (nu porneste plati, nu ramburseaza), si numai platile care trebuiau intrebate. */
  assert.deepEqual(neasteptate, [], "GPE a primit o cerere care nu trebuia sa plece");
  /* Fiecare intrebare pleaca pe contul si la gazda mediului platii. */
  for (const a of lume.apeluri) {
    const p = plati().find((x) => String(x.numar) === a.numar);
    assert.ok(p, `intrebare despre o plata necunoscuta: ${a.numar}`);
    assert.equal(a.merchantNumber, p.merchant_number, "intrebarea a plecat pe alt cont decat al platii");
    assert.equal(a.adresa, p.mediu === "live" ? GAZDA_REALA : GAZDA_TEST, "intrebarea a plecat la gazda altui mediu");
  }
});

// ═══════════════════════════════════════════════════════════════════════════
describe("o rulare fara nimic de facut", () => {
  test("nicio plata: nimic intrebat, nimic scris", async () => {
    assert.deepEqual(await ruleaza(), NIMIC);
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(notificari(), []);
  });

  test("platile care nu mai au nimic de aflat nu se ating: cea abia pornita, cea inchisa de mai bine de o zi, cea pazita de curand, cea intoarsa toata", async () => {
    const creata = await plata({ stare: "creata", trimisa_la: null, trimisaAcum: 5 * MIN });
    const demult = await plata({ stare: "expirata", trimisaAcum: 2 * ZI, atinsaAcum: 2 * ZI });
    const pazita = await incasata({ interogata_la: inUrma(10 * MIN) });
    const intoarsa = await incasata({ intors_bani: 2413, interogata_la: inUrma(10 * MIN) });
    const inainte = plati().map((p) => p.updated_at);
    assert.deepEqual(await ruleaza(), { ...NIMIC, cercetate: 1 });
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(plati().map((p) => p.updated_at), inainte);
    for (const p of [creata, demult, pazita, intoarsa]) assert.equal(proaspata(p).stare, p.stare);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("trecerea 2: platile deschise", () => {
  test("✅ clientul a platit si a inchis fereastra: cronul afla de la GPE si comanda devine platita", async () => {
    const p = raspunde(await plata(), platitaLaGpe);
    const r = await ruleaza();
    assert.equal(r.ok && r.intrebate, 1);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).gpwebpay_order_id, p.id);
    assert.equal(istoric(p).at(-1)!.fel, "cron");
    assert.deepEqual(titluri(), []);
  });

  test("dupa moartea paginii: neinceputa -> `expirata`; refuzata -> `respinsa`; clientul a renuntat -> `expirata` cu motivul lui", async () => {
    const a = raspunde(await veche(), neinceputa);
    const b = raspunde(await veche(), respinsaLaGpe);
    const c = raspunde(await veche(), renuntataLaGpe);
    const r = await ruleaza();
    assert.equal(r.ok && r.inchise, 3);
    assert.equal(proaspata(a).stare, "expirata");
    assert.equal(proaspata(a).motiv, MOTIV_EXPIRATA);
    assert.equal(proaspata(b).stare, "respinsa");
    assert.equal(proaspata(b).cod_refuz, "UNPAID_13");
    assert.equal(proaspata(c).stare, "expirata");
    assert.equal(proaspata(c).motiv, "Clientul a renunțat la plată pe pagina băncii.");
    for (const p of [a, b, c]) assert.equal(comandaLui(p).payment_status, "unpaid");
  });

  test("⚠ cat pagina GPE mai poate fi folosita, o plata fara bani NU se inchide (neinceputa, ori cu 3-D Secure pornit)", async () => {
    const a = raspunde(await plata(), neinceputa);
    const b = raspunde(await plata(), in3ds);
    const r = await ruleaza();
    assert.equal(r.ok && r.inchise, 0);
    assert.equal(proaspata(a).stare, "trimisa");
    assert.equal(proaspata(b).stare, "in_curs");
    cam(proaspata(a).interogata_la, 0, "locul din rand");
  });

  test("⚠⚠ autorizarea plecata la banca clientului (state 3) tine plata „in curs” si dupa moartea paginii: banii pot aparea", async () => {
    const p = raspunde(await veche(), laBancaClientului);
    await ruleaza();
    assert.equal(proaspata(p).stare, "in_curs");
  });

  test("⚠ fiecare plata are pauza ei dupa varsta: cea abia intrebata nu se intreaba din nou in rularea urmatoare", async () => {
    const p = raspunde(await plata(), neinceputa);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    await ruleaza();
    assert.equal(despre(p).length, 1, "intrebata din nou inainte de pauza ei");
    neatinsaDe(p, 8 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 2);
  });

  test("pauzele, pe trepte: la fiecare rulare cat traieste pagina, apoi din ora in ora, la sase ore, zilnic; pre-autorizarea din ora in ora o zi", () => {
    assert.equal(linisteaDeschisei("trimisa", 10 * MIN), 7 * MIN);
    assert.equal(linisteaDeschisei("trimisa", 44 * MIN), 7 * MIN);
    assert.equal(linisteaDeschisei("trimisa", 46 * MIN), 55 * MIN);
    assert.equal(linisteaDeschisei("in_curs", 23 * ORA), 55 * MIN);
    assert.equal(linisteaDeschisei("trimisa", 25 * ORA), 6 * ORA);
    assert.equal(linisteaDeschisei("trimisa", 4 * ZI), ZI);
    assert.equal(linisteaDeschisei("preautorizata", 10 * MIN), 55 * MIN);
    assert.equal(linisteaDeschisei("preautorizata", 2 * ZI), 6 * ORA);
  });

  test("✅ o pre-autorizare: comerciantul afla o data ca are de incasat din portal; incasata apoi, ajunge pe comanda", async () => {
    const p = raspunde(await plata(), blocataLaGpe);
    await ruleaza();
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #1001 e pre-autorizată: încaseaz-o din portalul GP webpay"]);
    neatinsaDe(p, ORA);
    await ruleaza();
    assert.equal(titluri().length, 1, "vestea pre-autorizarii s-a repetat");
    raspunde(p, platitaLaGpe);
    neatinsaDe(p, ORA);
    await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
  });

  test("⚠ o plata „creata” al carei formular nu s-a cerut se inchide dupa o jumatate de ora; una mai tanara nu; GPE nu e intrebat", async () => {
    const uitata = await plata({ stare: "creata", trimisa_la: null, trimisaAcum: 40 * MIN });
    const tanara = await plata({ stare: "creata", trimisa_la: null, trimisaAcum: 10 * MIN });
    const r = await ruleaza();
    assert.equal(r.ok && r.uitate, 1);
    assert.equal(proaspata(uitata).stare, "eroare");
    assert.equal(proaspata(uitata).motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.equal(proaspata(tanara).stare, "creata");
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠⚠ GPE nu cunoaste plata (15): se inchide numai dupa ce i-a murit pagina", async () => {
    const vie = raspunde(await plata(), negasita);
    const moarta = raspunde(await veche(), negasita);
    await ruleaza();
    assert.equal(proaspata(vie).stare, "trimisa");
    assert.equal(proaspata(moarta).stare, "expirata");
  });

  test("⚠⚠ fara un raspuns al GPE, o plata deschisa NU se inchide, oricat de veche, iar comerciantul afla dupa sase ore, o data pe zi", async () => {
    const p = raspunde(await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA }), tace);
    const tanara = raspunde(await plata(), tace);
    await ruleaza();
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(tanara).stare, "trimisa");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    assert.match(String(notificari()[0].message), /plata pornită pentru comanda #1001,/);
    neatinsaDe(p, ORA);
    neatinsaDe(tanara, 8 * MIN);
    await ruleaza();
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE], "vestea s-a repetat in aceeasi zi");
  });

  test("vestea „nu am putut verifica” numeste platile intrebate acum fara folos si pe cele ramase „trimise” de tot atata timp; nu pe cele tinute de un „reusit” semnat, nu una „in curs” neintrebata, nu una sub sase ore", async () => {
    /* Intrebata acum: serviciul web raspunde ceva ce nu se intelege, deci nici „reusit”-ul semnat nu se aplica. */
    const a = raspunde(await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA, succes_semnat_la: inUrma(5 * MIN) }), neinteleasa);
    /* Neintrebate acum (intrebate de curand). */
    await plata({ trimisaAcum: 8 * ORA, atinsaAcum: MIN, succes_semnat_la: inUrma(5 * MIN) });
    const c = await plata({ trimisaAcum: 8 * ORA, atinsaAcum: MIN });
    await plata({ trimisaAcum: 8 * ORA, atinsaAcum: MIN, stare: "in_curs" });
    await plata({ trimisaAcum: 5 * ORA, atinsaAcum: MIN });
    await ruleaza();
    assert.equal(proaspata(a).stare, "trimisa");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const text = String(notificari()[0].message);
    assert.ok(text.includes(`plățile pornite pentru comenzile ${a.order_number}, ${c.order_number},`), text);
  });

  test("⚠ o plata „in curs” intrebata acum fara folos e tot deschisa: intra in vestea „nu am putut verifica”; inchisa de banca, se numara", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const tacuta = raspunde(await plata({ stare: "in_curs", trimisaAcum: 8 * ORA, atinsaAcum: ORA }), tace);
    const inchisa = raspunde(await plata({ stare: "in_curs" }), respinsaLaGpe);
    const r = await ruleaza();
    assert.equal(proaspata(tacuta).stare, "in_curs");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    assert.match(String(notificari()[0].message), /plata pornită pentru comanda #1001,/);
    assert.equal(proaspata(inchisa).stare, "respinsa");
    assert.equal(r.ok && r.inchise, 1);
  });

  test("⚠ o pre-autorizare intrebata acum fara folos nu intra in vestea „nu am putut verifica”: banii ei se stiu (blocati)", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await plata({ stare: "preautorizata", status_banca: "PENDING_CAPTURE", trimisaAcum: 8 * ORA, atinsaAcum: ORA }), tace);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ vestea „nu am putut verifica” nu numeste o plata lamurita acum de banca, desi la citire era „trimisa”", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    raspunde(await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA }), tace);
    const lamurita = raspunde(await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA }), respinsaLaGpe);
    await ruleaza();
    assert.equal(proaspata(lamurita).stare, "respinsa");
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const text = String(notificari()[0].message);
    assert.match(text, /plata pornită pentru comanda #1001,/);
    assert.ok(!text.includes(lamurita.order_number), text);
  });

  test("⚠⚠ #altui magazin: vestea „nu am putut verifica” numeste numai comenzile magazinului ei", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    raspunde(await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA }), tace);
    const straina = await plata2({ trimisaAcum: 8 * ORA, atinsaAcum: MIN });
    await ruleaza();
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const text = String(notificari()[0].message);
    assert.match(text, /plata pornită pentru comanda #1001,/);
    assert.ok(!text.includes(straina.order_number), text);
  });

  test("⚠ cu cheile refuzate (nicio cerere), o plata deschisa de peste sase ore intra si ea in vestea „nu am putut verifica”", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    puneConfig({ ...CFG_BRUT, chei_refuzate_la: inUrma(ORA), legatura_verificata: false });
    await plata({ trimisaAcum: 8 * ORA, atinsaAcum: ORA });
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    const veste = notificari().find((n) => n.title === VESTE_NEVERIFICATE);
    assert.ok(veste, JSON.stringify(titluri()));
    assert.match(String(veste.message), /plata pornită pentru comanda #1001,/);
  });

  test("⚠ numai o plata ramasa „creata” se inchide ca pornire neincheiata: un rand ajuns mai departe nu, nici fara data formularului", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). Un asemenea rand nu iese din cod; aici se fixeaza regula. */
    const a = await plata({ stare: "trimisa", trimisa_la: null, trimisaAcum: 2 * ORA });
    const b = await plata({ stare: "in_curs", trimisa_la: null, trimisaAcum: 2 * ORA });
    const r = await ruleaza();
    assert.equal(proaspata(a).stare, "trimisa");
    assert.equal(proaspata(b).stare, "in_curs");
    assert.equal(r.ok && r.uitate, 0);
    assert.equal(lume.apeluri.length, 0);
  });

  test("magazinul fara nicio intrebare picata ACUM nu primeste vestea, oricat de vechi i-ar fi platile ramase deschise", async () => {
    await plata({ trimisaAcum: 8 * ORA, atinsaAcum: MIN });
    raspunde(await plata(), neinceputa);
    await ruleaza();
    assert.deepEqual(titluri(), []);
  });

  test("⚠⚠ dupa trei intrebari la rand fara raspuns, restul platilor ACELUIASI MEDIU asteapta; celalalt mediu (alta gazda) se intreaba", async () => {
    const tacute = [];
    for (let i = 0; i < 5; i++) tacute.push(raspunde(await plata({ atinsaAcum: (30 - i) * MIN }), tace));
    const reala = raspunde(await plata2(), platitaLaGpe);
    const inainte = proaspata(tacute[4]).updated_at;
    const r = await ruleaza();
    assert.equal(lume.apeluri.filter((a) => a.adresa === GAZDA_TEST).length, 3);
    assert.equal(despre(reala).length, 1, "tacerea gazdei de test a oprit intrebarile pe gazda reala");
    assert.equal(proaspata(reala).stare, "platita");
    assert.equal(proaspata(tacute[4]).updated_at, inainte, "o plata ramasa pentru rularea urmatoare a fost atinsa");
    assert.equal(r.ok && r.sarite, 5);
    assert.equal(urmeCu("trei intrebari la rand").length, 1);
    assert.match(urmeCu("trei intrebari la rand")[0].message, /pe test;/);
  });

  test("urma despre banca muta se scrie cel mult o data pe ora", async () => {
    for (let i = 0; i < 3; i++) raspunde(await plata({ atinsaAcum: (30 - i) * MIN }), tace);
    await ruleaza();
    for (const p of plati()) neatinsaDe(p, 30 * MIN);
    await ruleaza();
    assert.equal(urmeCu("trei intrebari la rand").length, 1);
  });

  test("⚠ un raspuns rupe sirul tacerilor: fara trei la rand, toate platile se intreaba", async () => {
    const lista = [];
    for (const cum of [tace, tace, neinceputa, tace, tace, neinceputa]) lista.push(raspunde(await plata({ atinsaAcum: (40 - lista.length) * MIN }), cum));
    await ruleaza();
    assert.equal(lume.apeluri.length, 6);
  });

  test("⚠ si un raspuns neinteles rupe sirul tacerilor: banca a raspuns, chiar daca nu ne foloseste", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const lista = [];
    for (const cum of [tace, tace, neinteleasa, tace, tace, neinteleasa]) lista.push(raspunde(await plata({ atinsaAcum: (40 - lista.length) * MIN }), cum));
    await ruleaza();
    assert.equal(lume.apeluri.length, 6);
  });

  test("⚠⚠ GPE respinge cheile (31): intrerupatorul se pune, iar restul platilor magazinului NU se mai intreaba in rularea asta, pe nicio trecere", async () => {
    const a = raspunde(await plata({ atinsaAcum: 30 * MIN }), cheiRefuzate);
    const b = raspunde(await plata({ atinsaAcum: 20 * MIN }), platitaLaGpe);
    const pazita = raspunde(await incasata(), rambursataLaGpe);
    const alt = raspunde(await plata2(), platitaLaGpe);
    await ruleaza();
    assert.equal(despre(a).length, 1);
    assert.equal(despre(b).length, 0, "dupa refuzul cheilor a mai plecat o intrebare");
    assert.equal(despre(pazita).length, 0, "paza a intrebat cu cheile refuzate");
    assert.equal(proaspata(b).stare, "trimisa");
    assert.ok(cfgInBazaLui(MAGAZIN).chei_refuzate_la);
    assert.equal(cfgInBazaLui(MAGAZIN_2).chei_refuzate_la, "");
    assert.equal(proaspata(alt).stare, "platita", "refuzul cheilor unui magazin a oprit alt magazin");
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
  });

  test("⚠ GPE spune ca serviciul web nu e pornit (25): se tine minte, iar restul platilor magazinului nu se mai intreaba", async () => {
    const a = raspunde(await plata({ atinsaAcum: 30 * MIN }), faraServiciu);
    const b = raspunde(await plata({ atinsaAcum: 20 * MIN }), platitaLaGpe);
    await ruleaza();
    assert.equal(cfgInBazaLui(MAGAZIN).serviciu_web, "nu");
    assert.equal(despre(a).length, 1);
    assert.equal(despre(b).length, 0);
    assert.equal(proaspata(a).stare, "trimisa");
    assert.equal(proaspata(b).stare, "trimisa");
  });

  test("⚠ o eroare semnata pe care n-o putem folosi (1000): plata ramane la rand, se socoteste tacere, iar noi aflam (o urma la sase ore pe magazin)", async () => {
    const a = raspunde(await plata({ atinsaAcum: 30 * MIN }), tehnica);
    const b = raspunde(await plata({ atinsaAcum: 20 * MIN }), tehnica);
    await ruleaza();
    assert.equal(proaspata(a).stare, "trimisa");
    assert.equal(proaspata(b).stare, "trimisa");
    const urmele = urmeCu("serviciul web GP webpay a raspuns cu o eroare la intrebarea despre o plata");
    assert.equal(urmele.length, 1);
    assert.equal(urmele[0].severity, "error");
    assert.equal(urmele[0].details.cod, "GP_1000_0");
    assert.equal(cfgInBazaLui(MAGAZIN).chei_refuzate_la, "");
  });

  test("tacerea nu e o eroare a serviciului web: fara urma „a raspuns cu o eroare” (aceea e numai pentru erorile semnate)", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    raspunde(await plata(), tace);
    await ruleaza();
    assert.equal(urmeCu("serviciul web GP webpay a raspuns cu o eroare").length, 0);
  });

  test("un raspuns neinteles ori semnat de altcineva: plata ramane deschisa, neatinsa ca stare", async () => {
    const a = raspunde(await plata(), neinteleasa);
    const b = raspunde(await plata(), strain);
    await ruleaza();
    assert.equal(proaspata(a).stare, "trimisa");
    assert.equal(proaspata(b).stare, "trimisa");
    assert.equal(comandaLui(b).payment_status, "unpaid");
    assert.ok(titluri().includes("Răspunsurile BCR GP webpay nu trec verificarea semnăturii"));
  });

  test("⚠⚠ magazin deconectat, trecut pe alt numar de comerciant ori pe alt mediu: nicio cerere, plata ramane deschisa", async () => {
    for (const cfg of [null, { ...CFG_BRUT, merchant_number: "5555555555" }, { ...CFG_BRUT, sandbox: false }] as (Rand | null)[]) {
      lumeNoua();
      seminte();
      gpe = new Map();
      nrComenzi = 0;
      puneConfig(cfg);
      const p = await plata();
      const r = await ruleaza();
      assert.equal(lume.apeluri.length, 0);
      assert.equal(proaspata(p).stare, "trimisa");
      assert.equal(r.ok && r.sarite, 1);
      cam(proaspata(p).interogata_la, 0, "locul din rand");
    }
  });

  test("setarile magazinului nu se pot citi: plata se sare fara sa fie atinsa", async () => {
    const p = raspunde(await plata(), platitaLaGpe);
    const r = await ruleaza(MIN, cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "store_settings"));
    assert.equal(r.ok && r.sarite, 1);
    assert.equal(proaspata(p).updated_at, p.updated_at);
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ platile nu se pot citi: rularea spune ca a cazut (ruta raspunde 503), oricare dintre cele sapte citiri", async () => {
    for (let i = 1; i <= 7; i++) {
      lume.jurnal = [];
      const r = await ruleaza(MIN, cuInterogarea(i, () => ({ data: null, error: { message: `citirea ${i} a cazut` } })));
      assert.deepEqual(r, { ok: false, error: "citire esuata" }, `citirea ${i}`);
      assert.equal(urme("critical").length, 1, `citirea ${i}: nicio urma critica`);
    }
  });

  test("timpul rularii s-a terminat: restul platilor raman pentru rularea urmatoare, neatinse", async () => {
    const p = raspunde(await plata(), platitaLaGpe);
    const r = await ruleaza(-1);
    assert.equal(r.ok && r.sarite, 1);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ cel mult 50 de intrebari pe rulare, cele mai de demult atinse intai; restul raman la rand, numarate", async () => {
    const lista: RandPlata[] = [];
    for (let i = 0; i < 53; i++) lista.push(raspunde(await plata({ atinsaAcum: (70 - i) * MIN }), neinceputa));
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 50);
    assert.equal(r.ok && r.sarite, 3);
    for (const p of lista.slice(50)) assert.equal(despre(p).length, 0, "o plata atinsa mai de curand a trecut inaintea celor vechi");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("trecerea 1: platile cu semnul „de intrebat acum”", () => {
  test("✅ o rambursare pornita din panou, nevazuta inca la GPE: plata se intreaba la rularea urmatoare, chiar abia scrisa, si semnul se stinge", async () => {
    const p = raspunde(await incasata({ de_intrebat_la: inUrma(MIN), interogata_la: inUrma(MIN), atinsaAcum: 0 }), rambursataLaGpe);
    const r = await ruleaza();
    assert.equal(despre(p).length, 1);
    assert.equal(r.ok && r.intoarse, 1);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.equal(proaspata(p).de_intrebat_la, null);
  });

  test("fara un raspuns aplicat semnul ramane; treptele lui", async () => {
    const p = raspunde(await incasata({ de_intrebat_la: inUrma(MIN), interogata_la: inUrma(MIN), atinsaAcum: 0 }), tace);
    await ruleaza();
    assert.ok(proaspata(p).de_intrebat_la);
    assert.equal(linisteaSemnului(10 * MIN), 0);
    assert.equal(linisteaSemnului(2 * ORA), 55 * MIN);
    assert.equal(linisteaSemnului(2 * ZI), 6 * ORA);
  });

  test("semnul unei plati al carei formular nu s-a dat nu intreaba nimic si nu atinge plata", async () => {
    const p = await plata({ stare: "creata", trimisa_la: null, trimisaAcum: 5 * MIN, de_intrebat_la: inUrma(MIN) });
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    /* Gasit la proba mutatiilor (08.12.2026): pusa la rand, ar fi fost socotita sarita si atinsa. */
    assert.equal(r.ok && r.sarite, 0);
    assert.equal(proaspata(p).updated_at, p.updated_at);
  });

  test("⚠ o plata ceruta si de semn si de alta trecere se intreaba o singura data", async () => {
    const p = raspunde(await plata({ de_intrebat_la: inUrma(MIN) }), neinceputa);
    await ruleaza();
    assert.equal(despre(p).length, 1);
  });

  test("⚠ semnul mai vechi de o ora nu intreaba la fiecare rulare: plata scrisa acum zece minute asteapta; dupa 55 de minute, da", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await incasata({ de_intrebat_la: inUrma(2 * ORA), interogata_la: inUrma(MIN), atinsaAcum: 10 * MIN }), rambursataLaGpe);
    await ruleaza();
    assert.equal(despre(p).length, 0);
    neatinsaDe(p, 56 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("trecerea 3: o plata incasata nu ramane nemarcata din cauza noastra", () => {
  test("✅ comanda ramasa neplatita se leaga la urmatoarea rulare", async () => {
    const p = raspunde(await nemarcata(), platitaLaGpe);
    const r = await ruleaza();
    assert.equal(r.ok && r.legate, 1);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(comandaLui(p).gpwebpay_order_id, p.id);
  });

  test("cu pauza: un sfert de ora in prima zi, apoi la trei ore", () => {
    assert.equal(linisteaNemarcatei(10 * MIN), 14 * MIN);
    assert.equal(linisteaNemarcatei(2 * ZI), 3 * ORA);
  });

  test("⚠ nu intra aici: comanda platita, rambursata, anulata ori cu alta metoda; plata din care s-au intors bani ori contestata", async () => {
    await nemarcata({}, { payment_status: "paid" });
    await nemarcata({}, { payment_status: "refunded" });
    await nemarcata({}, { status: "cancelled" });
    await nemarcata({}, { payment_method: "ramburs" });
    await nemarcata({ intors_bani: null });
    await nemarcata({ numar_contestat: true });
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ comanda editata dupa pornirea platii (alt total): plata se intreaba, dar nu se leaga singura; comerciantul afla o data", async () => {
    const p = raspunde(await nemarcata({}, { total: 30 }), platitaLaGpe);
    await ruleaza();
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Suma plătită prin BCR GP webpay diferă de comanda #1001"]);
    neatinsaDe(p, 20 * MIN);
    await ruleaza();
    assert.equal(titluri().length, 1);
  });

  test("⚠ o intrebare picata despre o plata incasata se reia peste 20 de minute; in aceeasi rulare nu se intreaba a doua oara (nici de paza)", async () => {
    const p = raspunde(await nemarcata({ interogata_la: null }), tace);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    cam(proaspata(p).interogata_la, 3 * ORA - 20 * MIN, "locul din rand al pazei");
  });

  test("⚠ si cand amanarea nu s-a putut scrie (baza), paza nu mai intreaba in aceeasi rulare o plata intrebata degeaba", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await nemarcata({ interogata_la: null }), tace);
    lume.baza.cade("gpwebpay_plati", "update");
    await ruleaza();
    assert.equal(despre(p).length, 1);
  });

  test("⚠ o plata nemarcata ceruta si de semn se intreaba o singura data", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await nemarcata({ de_intrebat_la: inUrma(MIN) }), platitaLaGpe);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    assert.equal(comandaLui(p).payment_status, "paid");
  });

  test("⚠ pauza se tine: o plata nemarcata scrisa acum cinci minute nu se intreaba; dupa un sfert de ora, da", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await nemarcata({ atinsaAcum: 5 * MIN }), platitaLaGpe);
    await ruleaza();
    assert.equal(despre(p).length, 0);
    neatinsaDe(p, 15 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    assert.equal(comandaLui(p).payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("trecerea 4: „nu stim cat s-a intors” nu ramane asa", () => {
  test("✅ GPE o arata iar intreaga (rambursarea anulata): nimic intors, comerciantul afla", async () => {
    const p = raspunde(await nestiuta(10 * MIN), platitaLaGpe);
    neatinsaDe(p, 10 * MIN);
    await ruleaza();
    assert.equal(Number(proaspata(p).intors_bani), 0);
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #1001: încasată întreagă"]);
  });

  test("✅ rambursata toata apoi: comanda devine rambursata", async () => {
    const p = raspunde(await nestiuta(10 * MIN), rambursataLaGpe);
    neatinsaDe(p, 10 * MIN);
    const r = await ruleaza();
    assert.equal(r.ok && r.intoarse, 1);
    assert.equal(comandaLui(p).payment_status, "refunded");
  });

  test("pauza dupa DE CAND nu stim: la fiecare rulare o ora, din ora in ora o zi, la sase ore o saptamana; apoi ramane pe seama pazei", () => {
    assert.equal(linisteaNestiutei(10 * MIN), 7 * MIN);
    assert.equal(linisteaNestiutei(5 * ORA), 55 * MIN);
    assert.equal(linisteaNestiutei(3 * ZI), 6 * ORA);
    assert.equal(linisteaNestiutei(8 * ZI), null);
  });

  test("de cand nu stim: clipa ultimei intrari din istoric care a schimbat suma intoarsa; fara ea, nu se poate afla", () => {
    assert.equal(deCandNuSeStie([{ la: "2026-12-01T10:00:00.000Z", fel: "cron", intors: "nestiut" }, { la: "2026-12-02T10:00:00.000Z", fel: "intoarcere" }]),
      Date.parse("2026-12-01T10:00:00.000Z"));
    assert.equal(deCandNuSeStie([{ la: "x", intors: "nestiut" }]), null);
    assert.equal(deCandNuSeStie([]), null);
    assert.equal(deCandNuSeStie(null), null);
  });

  test("fara intrarea din istoric, plata nu se intreaba aici: ramane pe seama pazei", async () => {
    const p = raspunde(await nestiuta(10 * MIN, { istoric: [{ la: inUrma(3 * ORA), fel: "formular" }] }), platitaLaGpe);
    neatinsaDe(p, 10 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 0);
  });

  test("⚠ fara raspuns, „nu stim cat” ramane „nu stim cat”: nimic nu se scrie despre bani si plata se reia peste 20 de minute", async () => {
    const p = raspunde(await nestiuta(10 * MIN), tace);
    neatinsaDe(p, 10 * MIN);
    await ruleaza();
    assert.equal(proaspata(p).intors_bani, null);
    cam(proaspata(p).interogata_la, 3 * ORA - 20 * MIN, "locul din rand al pazei");
  });

  test("⚠ pauza se tine: o plata „nu stim cat” scrisa acum trei minute nu se intreaba; dupa sapte minute, da", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await nestiuta(10 * MIN), platitaLaGpe);
    neatinsaDe(p, 3 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 0);
    neatinsaDe(p, 8 * MIN);
    await ruleaza();
    assert.equal(despre(p).length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("trecerea 5: platile inchise fara bani se mai intreaba o zi", () => {
  test("✅ platita dupa ce am socotit-o expirata: redevine platita si comanda se marcheaza; cea respinsa ramane respinsa", async () => {
    const a = raspunde(await veche({ stare: "expirata", motiv: MOTIV_EXPIRATA }), platitaLaGpe);
    const b = raspunde(await veche({ stare: "respinsa", cod_refuz: "UNPAID_13" }), respinsaLaGpe);
    await ruleaza();
    assert.equal(proaspata(a).stare, "platita");
    assert.equal(proaspata(a).motiv, null);
    assert.equal(comandaLui(a).payment_status, "paid");
    assert.equal(proaspata(b).stare, "respinsa");
  });

  test("cat pagina mai poate fi folosita, la fiecare rulare; apoi din ora in ora pana la trei ore, apoi la sase ore, cel mult 26 de ore", async () => {
    const acum = Date.now();
    assert.equal(linisteaInchisei({ trimisa_la: inUrma(10 * MIN), created_at: inUrma(11 * MIN) }, acum), 7 * MIN);
    assert.equal(linisteaInchisei({ trimisa_la: inUrma(2 * ORA), created_at: inUrma(2 * ORA) }, acum), 55 * MIN);
    assert.equal(linisteaInchisei({ trimisa_la: inUrma(5 * ORA), created_at: inUrma(5 * ORA) }, acum), 6 * ORA);
    const tarzie = await plata({ stare: "expirata", trimisaAcum: 27 * ORA, atinsaAcum: 7 * ORA });
    await ruleaza();
    assert.equal(despre(tarzie).length, 0, "o plata inchisa de peste 26 de ore a fost intrebata");
  });

  test("o plata inchisa de noi ca „eroare” (n-a ajuns la GPE) ori fara formular dat nu se intreaba si nu se atinge", async () => {
    const e = await veche({ stare: "eroare" });
    const f = await veche({ stare: "expirata", trimisa_la: null });
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    /* Gasit la proba mutatiilor (08.12.2026): pusa la rand, cea fara formular ar fi fost socotita sarita si atinsa. */
    assert.equal(r.ok && r.sarite, 0);
    assert.deepEqual([proaspata(e).updated_at, proaspata(f).updated_at], [e.updated_at, f.updated_at]);
  });

  test("fara raspuns, plata inchisa ramane inchisa; comerciantul nu e chemat sa verifice o plata inchisa", async () => {
    const p = raspunde(await veche({ stare: "expirata", trimisaAcum: 8 * ORA, atinsaAcum: 7 * ORA }), tace);
    await ruleaza();
    assert.equal(proaspata(p).stare, "expirata");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ pauza se tine: o plata inchisa, cu formularul dat acum doua ore si scrisa acum zece minute, nu se intreaba; dupa 55 de minute, da", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, trimisaAcum: 2 * ORA, atinsaAcum: 10 * MIN }), platitaLaGpe);
    await ruleaza();
    assert.equal(despre(p).length, 0);
    neatinsaDe(p, 56 * MIN);
    await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ trecerea 6: paza banilor intorsi", () => {
  test("✅ plata rambursata toata din portal: comanda devine „rambursata”, o singura data", async () => {
    const p = raspunde(await incasata(), rambursataLaGpe);
    const r = await ruleaza();
    assert.equal(r.ok && r.pazite, 1);
    assert.equal(r.ok && r.intoarse, 1);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.deepEqual(titluri(), ["Comanda #1001 a fost rambursata"]);
    await ruleaza();
    assert.equal(despre(p).length, 1);
  });

  test("✅ rambursare in parte: „nu stim cat”, comanda ramane platita, comerciantul afla", async () => {
    const p = raspunde(await incasata(), inParteLaGpe);
    await ruleaza();
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #1001 e încasată ori rambursată doar în parte"]);
  });

  test("nimic intors: plata e socotita pazita si isi ia pauza dupa varsta ei", async () => {
    const p = raspunde(await incasata(), platitaLaGpe);
    const r = await ruleaza();
    assert.equal(r.ok && r.pazite, 1);
    cam(proaspata(p).interogata_la, 0, "locul din rand al pazei");
  });

  test("cat de des: din trei in trei ore doua zile, la douasprezece ore o luna, apoi zilnic", () => {
    assert.equal(cadentaPazei(ORA), 3 * ORA);
    assert.equal(cadentaPazei(3 * ZI), 12 * ORA);
    assert.equal(cadentaPazei(40 * ZI), ZI);
  });

  for (const [nume, cum] of [["tacere", tace], ["eroare tehnica", tehnica], ["semnatura straina", strain], ["pereche neinteleasa", neinteleasa]] as const) {
    test(`⚠⚠ o intrebare fara raspuns de folosit (${nume}) NU inseamna „nimic intors”: nu se scrie nimic despre bani si plata se reia peste 20 de minute`, async () => {
      const p = raspunde(await incasata(), cum);
      await ruleaza();
      assert.equal(Number(proaspata(p).intors_bani), 0);
      assert.equal(proaspata(p).stare, "platita");
      assert.equal(comandaLui(p).payment_status, "paid");
      cam(proaspata(p).interogata_la, 3 * ORA - 20 * MIN, "locul din rand al pazei");
    });
  }

  test("plata din care s-au intors toti banii iese din rand fara nicio cerere", async () => {
    const p = await incasata({ intors_bani: 2413 });
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    cam(proaspata(p).interogata_la, 3 * ORA - 121 * ZI, "iesirea din rand");
  });

  test("fereastra: de la o jumatate de ora dupa pornire pana la 120 de zile", async () => {
    await incasata({ trimisaAcum: 20 * MIN, atinsaAcum: 20 * MIN });
    await incasata({ trimisaAcum: 121 * ZI, atinsaAcum: 121 * ZI });
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ randul: cele niciodata intrebate intai, apoi cea mai de demult intrebata; cel mult 60 pe rulare", async () => {
    const lista: RandPlata[] = [];
    for (let i = 0; i < 62; i++) lista.push(raspunde(await incasata({ interogata_la: i < 2 ? null : inUrma((200 - i) * ORA) }), platitaLaGpe));
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 60);
    assert.equal(r.ok && r.pazite, 60);
    assert.equal(despre(lista[0]).length, 1);
    assert.equal(despre(lista[1]).length, 1);
    assert.equal(despre(lista[61]).length, 0);
  });

  test("⚠⚠ GPE respinge cheile la paza: intrerupatorul se pune, iar a doua plata a magazinului nu mai pleaca", async () => {
    raspunde(await incasata({ interogata_la: inUrma(10 * ORA) }), cheiRefuzate);
    const b = raspunde(await incasata({ interogata_la: inUrma(5 * ORA) }), platitaLaGpe);
    await ruleaza();
    assert.ok(cfgInBazaLui(MAGAZIN).chei_refuzate_la);
    assert.equal(despre(b).length, 0);
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
  });

  test("⚠ dupa trei intrebari la rand fara raspuns, nici paza nu mai intreaba pe acelasi mediu", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    for (let i = 0; i < 3; i++) raspunde(await plata({ atinsaAcum: (30 - i) * MIN }), tace);
    const pazita = raspunde(await incasata(), rambursataLaGpe);
    await ruleaza();
    assert.equal(despre(pazita).length, 0);
    assert.equal(proaspata(pazita).interogata_la, null);
  });

  test("paza cu setarile magazinului necitite (baza): plata ramane la rand pentru rularea urmatoare, neatinsa", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await incasata(), platitaLaGpe);
    lume.baza.cade("store_settings", "select");
    const r = await ruleaza();
    assert.equal(despre(p).length, 0);
    assert.equal(proaspata(p).interogata_la, null);
    assert.equal(r.ok && r.sarite, 1);
  });

  test("⚠ paza lamurita isi ia pauza dupa varsta platii: una de trei zile se intreaba iar peste 12 ore, nu peste trei", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = raspunde(await incasata({ trimisaAcum: 3 * ZI }), platitaLaGpe);
    await ruleaza();
    assert.equal(despre(p).length, 1);
    cam(proaspata(p).interogata_la, 3 * ORA - 12 * ORA, "locul din rand al pazei");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ magazinele FARA serviciu web (GPE a spus 25)", () => {
  beforeEach(() => { puneConfig({ ...CFG_BRUT, serviciu_web: "nu" }); });

  test("⚠⚠ nicio cerere nu pleaca; pagina vie: plata ramane deschisa; pagina moarta fara intoarcere: `expirata`, cu motivul care trimite in portal", async () => {
    const vie = await plata();
    const moarta = await veche();
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(vie).stare, "trimisa");
    /* Atinsa, ca sa-si astepte pauza (gasit la proba mutatiilor, 08.12.2026). */
    cam(proaspata(vie).interogata_la, 0, "atingerea platii ramase deschise");
    assert.equal(proaspata(moarta).stare, "expirata");
    assert.equal(proaspata(moarta).motiv, MOTIV_FARA_INTOARCERE);
    assert.equal(istoric(moarta).at(-1)!.motiv, "fara_intoarcere");
    assert.equal(comandaLui(moarta).payment_status, "unpaid");
    assert.equal(r.ok && r.inchise, 1);
    assert.equal(r.ok && r.spuseFaraIntoarcere, 1);
  });

  test("⚠⚠ comerciantul afla ADUNAT ce are de cautat in portal (comanda si Order number), o singura data pentru fiecare plata", async () => {
    const a = await veche();
    const b = await veche();
    await ruleaza();
    assert.deepEqual(titluri(), [VESTE_FARA_INTOARCERE]);
    const text = String(notificari()[0].message);
    assert.match(text, /^2 clienți au primit pagina de plată, dar nu s-au întors în magazin/);
    assert.ok(text.includes(`comanda #1001 (Order number ${a.numar})`));
    assert.ok(text.includes(`comanda #1002 (Order number ${b.numar})`));
    assert.match(text, /cere băncii să pornească serviciul web GP webpay pentru contul tău, apoi apasă „Verifică legătura”/);
    assert.equal(proaspata(a).semnal, "fara_intoarcere");
    await ruleaza();
    assert.equal(titluri().length, 1, "aceleasi plati au fost spuse de doua ori");
  });

  test("vestea adunata pleaca cel mult o data la sase ore; platile inchise intre timp se spun la urmatoarea", async () => {
    await veche();
    await ruleaza();
    const c = await veche();
    const r = await ruleaza();
    assert.equal(r.ok && r.inchise, 1);
    assert.equal(r.ok && r.spuseFaraIntoarcere, 0);
    assert.equal(titluri().length, 1);
    assert.equal(proaspata(c).semnal, null);
    /* Trec sase ore: fereastra plafonului se goleste. */
    lume.limite.delete(`gpwebpay-fara-intoarcere:${MAGAZIN}`);
    const r2 = await ruleaza();
    assert.equal(r2.ok && r2.spuseFaraIntoarcere, 1);
    assert.equal(titluri().length, 2);
    assert.ok(String(notificari()[1].message).startsWith("Un client a primit pagina de plată"));
  });

  test("⚠⚠ un „reusit” semnat ramas neaplicat (baza cazuse la intoarcere) se aplica: platita, comanda marcata; NU se inchide fara intoarcere", async () => {
    const p = await veche({ succes_semnat_la: inUrma(90 * MIN) });
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(r.ok && r.semnate, 1);
    assert.equal(r.ok && r.legate, 1);
    /* Paza n-o mai socoteste sarita: e lamurita (gasit la proba mutatiilor, 08.12.2026). */
    assert.equal(r.ok && r.sarite, 0);
    assert.deepEqual([istoric(p).at(-1)!.fel, istoric(p).at(-1)!.din], ["semnat", "cron"]);
  });

  test("⚠ un „reusit” semnat a carui aplicare pica iar (baza) nu se socoteste aplicat: plata ramane la rand si se aplica la rularea urmatoare", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = await plata({ succes_semnat_la: inUrma(5 * MIN) });
    lume.baza.cade("gpwebpay_plati", "update");
    const r = await ruleaza();
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comandaLui(p).payment_status, "unpaid");
    assert.equal(r.ok && r.semnate, 0);
    assert.equal(r.ok && r.sarite, 1);
    neatinsaDe(p, 8 * MIN);
    const r2 = await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(r2.ok && r2.semnate, 1);
  });

  test("⚠ o plata incasata a carei comanda a ramas nemarcata isi reia regula despre bani, fara intrebare", async () => {
    const p = await nemarcata();
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(r.ok && r.legate, 1);
    /* Apoi isi ia locul din randul pazei (gasit la proba mutatiilor, 08.12.2026). */
    cam(proaspata(p).interogata_la, 0, "locul din rand al pazei");
  });

  test("o plata intoarsa toata nu-si reia regula despre bani „platita”: ramane cum e, la rand", async () => {
    /* Gasit la proba mutatiilor (08.12.2026). */
    const p = await incasata({ intors_bani: 2413, status_banca: "REFUNDED", de_intrebat_la: inUrma(MIN), interogata_la: inUrma(MIN) }, { payment_status: "refunded" });
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(comandaLui(p).payment_status, "refunded");
    assert.equal(r.ok && r.sarite, 1);
    assert.equal(r.ok && r.legate, 0);
  });

  test("paza n-are pe cine intreba: plata incasata isi ia pauza obisnuita, fara cerere", async () => {
    const p = await incasata();
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    cam(proaspata(p).interogata_la, 0, "locul din rand al pazei");
  });

  test("al doilea magazin, cu serviciu web, se intreaba ca de obicei", async () => {
    const p = raspunde(await plata2(), platitaLaGpe);
    await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ „reusit”-ul semnat ramas neaplicat, la un magazin CU serviciu web", () => {
  test("serviciul web tace: raspunsul semnat se aplica de aici", async () => {
    const p = raspunde(await plata({ succes_semnat_la: inUrma(5 * MIN) }), tace);
    const r = await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(r.ok && r.semnate, 1);
    assert.equal(r.ok && r.sarite, 0);
  });

  test("⚠ un raspuns neinteles al serviciului web NU lasa raspunsul semnat sa se aplice: plata ramane deschisa", async () => {
    const p = raspunde(await plata({ succes_semnat_la: inUrma(5 * MIN) }), neinteleasa);
    await ruleaza();
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comandaLui(p).payment_status, "unpaid");
  });

  test("cheile refuzate (intrerupatorul pus): nicio cerere, raspunsul semnat se aplica", async () => {
    puneConfig({ ...CFG_BRUT, chei_refuzate_la: inUrma(ORA), legatura_verificata: false });
    const p = await plata({ succes_semnat_la: inUrma(5 * MIN) });
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "platita");
  });

  test("⚠ serviciul web arata banii: se aplica din raspunsul lui (nu se numara ca „reusit” semnat)", async () => {
    const p = raspunde(await plata({ succes_semnat_la: inUrma(5 * MIN) }), platitaLaGpe);
    const r = await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(r.ok && r.semnate, 0);
    assert.equal(r.ok && r.intrebate, 1);
  });

  test("⚠ serviciul web il contrazice (UNPAID 13) dupa un sfert de ora: respinsa, dar comerciantul afla si noi avem urma critica", async () => {
    const p = raspunde(await plata({ succes_semnat_la: inUrma(20 * MIN) }), respinsaLaGpe);
    await ruleaza();
    assert.equal(proaspata(p).stare, "respinsa");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #1001 trebuie verificată de tine"]);
    assert.ok(urme("critical").length >= 1);
    /* Plasa o mai intreaba o zi: daca banii apar, castiga ei. */
    raspunde(p, platitaLaGpe);
    neatinsaDe(p, 10 * MIN);
    await ruleaza();
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ „reusit”-ul semnat ramas pe o plata inchisa fara vorba bancii (gasit la proba mutatiilor, 08.12.2026)", () => {
  /*
   * Clientul s-a intors tarziu cu „reusit”-ul semnat, dupa ce plata fusese inchisa fara ca banca sa fi spus ceva (fara
   * intoarcere, ori un refuz semnat), iar baza a cazut chiar la aplicare. La intoarcere plata s-ar fi facut platita
   * (banii bat orice); cronul o duce la capat pe aceeasi regula.
   */
  const inchisaFaraBanca = (x: DePlata = {}) => plata({
    stare: "expirata", motiv: MOTIV_FARA_INTOARCERE, semnal: "fara_intoarcere", succes_semnat_la: inUrma(10 * MIN),
    trimisaAcum: 2 * ORA, atinsaAcum: ORA, ...x,
  });

  test("⚠⚠ fara serviciu web: plata inchisa fara intoarcere devine platita, iar comanda se marcheaza", async () => {
    puneConfig({ ...CFG_BRUT, serviciu_web: "nu" });
    const p = await inchisaFaraBanca();
    const r = await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(comandaLui(p).payment_status, "paid");
    assert.equal(r.ok && r.semnate, 1);
    assert.deepEqual([istoric(p).at(-1)!.fel, istoric(p).at(-1)!.din], ["semnat", "cron"]);
  });

  test("⚠ cu cheile refuzate (nicio cerere): la fel", async () => {
    puneConfig({ ...CFG_BRUT, chei_refuzate_la: inUrma(ORA), legatura_verificata: false });
    const p = await inchisaFaraBanca();
    await ruleaza();
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaLui(p).payment_status, "paid");
  });

  test("⚠ cu serviciul web tacut: la fel, si dupa un refuz semnat (banii bat orice)", async () => {
    const a = raspunde(await inchisaFaraBanca(), tace);
    const b = raspunde(await inchisaFaraBanca({ stare: "respinsa", motiv: null, semnal: null, cod_refuz: "GP_30_1002" }), tace);
    const r = await ruleaza();
    assert.equal(proaspata(a).stare, "platita");
    assert.equal(proaspata(b).stare, "platita");
    assert.equal(comandaLui(a).payment_status, "paid");
    assert.equal(comandaLui(b).payment_status, "paid");
    assert.equal(r.ok && r.semnate, 2);
  });

  test("⚠⚠ NU pe una inchisa de serviciul web (doua raspunsuri ale bancii se bat cap in cap), NU pe o pre-autorizare: raman asa, fara veste si fara urma critica", async () => {
    const respinsa = raspunde(await inchisaFaraBanca({
      stare: "respinsa", motiv: null, semnal: null, status_banca: "UNPAID", cod_refuz: "UNPAID_13", succes_semnat_la: inUrma(20 * MIN),
    }), tace);
    const blocata = raspunde(await plata({
      stare: "preautorizata", status_banca: "PENDING_CAPTURE", succes_semnat_la: inUrma(20 * MIN), trimisaAcum: 2 * ORA, atinsaAcum: ORA,
    }), tace);
    const r = await ruleaza();
    assert.equal(despre(respinsa).length, 1);
    assert.equal(despre(blocata).length, 1);
    assert.equal(proaspata(respinsa).stare, "respinsa");
    assert.equal(proaspata(blocata).stare, "preautorizata");
    assert.equal(comandaLui(respinsa).payment_status, "unpaid");
    assert.equal(comandaLui(blocata).payment_status, "unpaid");
    assert.equal(r.ok && r.semnate, 0);
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme("critical"), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("impartirea locurilor", () => {
  test("`imparte`: fiecare trecere isi ia partea, iar ce ramane liber se da in ordinea trecerilor", () => {
    assert.deepEqual(imparte(5, [[1, 2, 3], 2], [[4, 5, 6], 1], [[7], 1]), [1, 2, 4, 7, 3]);
    assert.deepEqual(imparte(10, [[1], 2], [[], 3]), [1]);
    assert.deepEqual(imparte(2, [[1, 2, 3], 5]), [1, 2]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("inchiderile si vestile cronului, de aproape", () => {
  /* Gasite la proba mutatiilor (08.12.2026). */
  const expirataFaraIntoarcere = (x: DePlata = {}) => plata({ stare: "expirata", motiv: MOTIV_FARA_INTOARCERE, trimisaAcum: 2 * ORA, ...x });

  test("o plata deschisa se inchide numai din starea citita; una miscata intre timp nu se atinge si nu se numara", async () => {
    const p = await plata({ stare: "creata", trimisa_la: null });
    /* Intre citire si scriere, clientul a primit formularul. */
    lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { stare: "trimisa", trimisa_la: inUrma(MIN) });
    assert.equal(await inchidePlataDeschisaGp(lume.baza as never, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA), false);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(await inchidePlataDeschisaGp(lume.baza as never, proaspata(p), "expirata", MOTIV_EXPIRATA), true);
    assert.equal(proaspata(p).stare, "expirata");
  });

  test("inchiderea fara intoarcere nu calca o plata scrisa intre timp si nu se numara", async () => {
    const p = await veche();
    lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), { la: inUrma(MIN), fel: "intoarcere" }] }).eq("id", p.id));
    assert.equal(await inchideFaraIntoarcereGp(lume.baza as never, p), false);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(await inchideFaraIntoarcereGp(lume.baza as never, proaspata(p)), true);
    assert.equal(proaspata(p).motiv, MOTIV_FARA_INTOARCERE);
  });

  test("vestea adunata ia numai platile inchise fara intoarcere, nespuse, din ultimele 15 zile; fara ele plafonul ramane neatins", async () => {
    const cheie = `gpwebpay-fara-intoarcere:${MAGAZIN}`;
    assert.equal(await spuneFaraIntoarcereGp(lume.baza as never, MAGAZIN, ACTIUNE), 0);
    await plata({ stare: "expirata", motiv: MOTIV_EXPIRATA, trimisaAcum: 2 * ORA });
    await expirataFaraIntoarcere({ semnal: "fara_intoarcere" });
    await expirataFaraIntoarcere({ trimisaAcum: 20 * ZI });
    assert.equal(await spuneFaraIntoarcereGp(lume.baza as never, MAGAZIN, ACTIUNE), 0);
    assert.equal(lume.ferestre.has(cheie), false, "plafonul s-a ars pe nimic");
    assert.deepEqual(titluri(), []);
    const p = await expirataFaraIntoarcere();
    assert.equal(await spuneFaraIntoarcereGp(lume.baza as never, MAGAZIN, ACTIUNE), 1);
    assert.deepEqual(titluri(), [VESTE_FARA_INTOARCERE]);
    const text = String(notificari()[0].message);
    assert.ok(text.startsWith("Un client a primit pagina de plată"), text);
    assert.ok(text.includes(`(Order number ${p.numar})`), text);
  });

  test("⚠ doua rulari deodata: o plata revendicata intre timp nu se spune a doua oara; vestea numara doar ce a revendicat", async () => {
    const a = await expirataFaraIntoarcere();
    const b = await expirataFaraIntoarcere();
    const baza = cuInainteDe(2, () => { lume.baza.schimba("gpwebpay_plati", (r) => r.id === a.id, { semnal: "fara_intoarcere" }); });
    assert.equal(await spuneFaraIntoarcereGp(baza as never, MAGAZIN, ACTIUNE), 1);
    const text = String(notificari()[0].message);
    assert.ok(text.startsWith("Un client a primit pagina de plată"), text);
    assert.ok(text.includes(`(Order number ${b.numar})`) && !text.includes(`(Order number ${a.numar})`), text);
  });

  test("⚠ o plata redeschisa intre timp (un „reusit” semnat aplicat) nu se revendica; fara nimic revendicat, nicio veste", async () => {
    const a = await expirataFaraIntoarcere();
    const baza = cuInainteDe(2, () => { lume.baza.schimba("gpwebpay_plati", (r) => r.id === a.id, { stare: "platita", motiv: null }); });
    assert.equal(await spuneFaraIntoarcereGp(baza as never, MAGAZIN, ACTIUNE), 0);
    assert.deepEqual(titluri(), []);
    assert.equal(proaspata(a).semnal, null);
  });

  test("vestea adunata numeste cel mult zece plati, restul numarate", async () => {
    const toate: RandPlata[] = [];
    for (let i = 0; i < 12; i++) toate.push(await expirataFaraIntoarcere());
    assert.equal(await spuneFaraIntoarcereGp(lume.baza as never, MAGAZIN, ACTIUNE), 12);
    const text = String(notificari()[0].message);
    assert.ok(text.startsWith("12 clienți au primit pagina de plată"), text);
    assert.ok(text.includes(`comanda #1010 (Order number ${toate[9].numar}) și încă 2. `), text);
    assert.ok(!text.includes("comanda #1011"), text);
  });

  test("vestea „nu am putut verifica” numeste cel mult cinci comenzi, restul numarate", async () => {
    await spuneCaGpNuRaspunde(lume.baza as never, MAGAZIN, ["#1001", "#1002", "#1003", "#1004", "#1005", "#1006", "#1007"], ACTIUNE);
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const text = String(notificari()[0].message);
    assert.ok(text.includes("plățile pornite pentru comenzile #1001, #1002, #1003, #1004, #1005 și încă 2, "), text);
  });

  test("vestea „nu am putut verifica” numeste fiecare comanda o singura data si nu pleaca fara niciuna", async () => {
    /* Gasita la proba mutatiilor (08.12.2026), runda 3: o proba o prindea numai la intamplare. */
    await spuneCaGpNuRaspunde(lume.baza as never, MAGAZIN, ["", ""], ACTIUNE);
    assert.deepEqual(titluri(), []);
    await spuneCaGpNuRaspunde(lume.baza as never, MAGAZIN, ["#1001", "", "#1001", "#1002"], ACTIUNE);
    assert.deepEqual(titluri(), [VESTE_NEVERIFICATE]);
    const text = String(notificari()[0].message);
    assert.ok(text.includes("plățile pornite pentru comenzile #1001, #1002, "), text);
  });
});
