import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  CFG_BRUT, COMANDA, MAGAZIN, MID, MIN, PAROLA,
  autorizareaAsteptata, cfgInBaza, comanda, comandaLaBanca, eroareBanca, inCursLaBanca, inchideLumea, indicator, json, laIntrebare, lume,
  lumeNoua, neasteptat, necunoscutaLaBanca, notificari, peste, plataPornita, platitaLaBanca, preautorizataLaBanca, proaspata,
  refuzDeAcces, respinsaLaBanca, seminte, sesiune, taceBanca, titluri, urme, zecimal,
  type TranzactieDeProba,
} from "./lumea-de-proba";
import { egeniusGata } from "./config";
import {
  VERIFICARI_PLATA_EGENIUS_PE_ORA, intrebareaDeconectariiEgenius, platiInDrumEgenius, platileEgeniusPentruPanou,
  ramburseazaDinPanouEgenius, verificaPlataEgeniusDinPanou,
} from "./din-panou";
import type { RandPlata } from "./server";

/*
 * ═══ CASETA PLATILOR UNICREDIT EGENIUS, „VERIFICĂ LA BANCĂ” SI RAMBURSAREA DIN PAGINA COMENZII, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `din-panou.ts`, pe baza de proba a proiectului, cu banca inlocuita la nivel de `fetch`
 * (`lumea-de-proba.ts`) si cu plafonul ADEVARAT (`consumaLimita`, socotit de lumea de proba). Se masoara ce a plecat
 * la banca, ce s-a schimbat pe comanda si pe plata, ce s-a scris in registru si ce i se spune omului.
 *
 * ⚠ Raspunsurile bancii au forma din referinta ei (versiunea 100); nimic de aici nu a fost masurat pe un cont al
 * bancii. Datele de acces sunt nascocite.
 */

const ALT_MAGAZIN = "00000000-0000-4000-8000-0000000000b2";
const ALTA_COMANDA = "00000000-0000-4000-8000-0000000000c2";
/** Alt ID de comerciant, nascocit. */
const ALT_MID = "TESTEDINIO02";
const CIFRAT = "enc.v1.YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=";
const ZI = 86_400_000;
const CHEIE_PLAFON = `egenius-panou:${MAGAZIN}`;

/* ─── Ce i se spune omului ─────────────────────────────────────────────────── */

const V_PLATITA = "UniCredit eGenius: plata e încasată. Comanda a fost marcată plătită.";
const V_A_COMENZII = "UniCredit eGenius: plata e încasată și e plata acestei comenzi.";
const V_NEPLATITA = "UniCredit eGenius: clientul nu a plătit încă.";
const V_IN_CURS = "UniCredit eGenius: clientul e în mijlocul plății (de pildă la autentificarea 3-D Secure); plata nu e încheiată.";
const V_RESPINSA = "UniCredit eGenius: plata e închisă fără bani luați (respinsă ori anulată la bancă); motivul e mai jos.";
const V_BLOCATI = "UniCredit eGenius: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.";
const V_NELEGATA = "UniCredit eGenius: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.";
const V_INTORSI_ACUM = "UniCredit eGenius: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut.";
const V_INTORSI_STIUT = "UniCredit eGenius: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.";
const V_TACERE = "UniCredit eGenius nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute.";
const V_NELAMURITA = "Răspunsul UniCredit eGenius despre plată nu ajunge pentru o hotărâre (se contrazice ori îi lipsesc sumele). "
  + "Nu am schimbat nimic; verifică plata în Merchant Administration, după Order ID.";
const V_REFUZ = "UniCredit eGenius a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o în Merchant Administration, după Order ID.";
const V_REFUZ_DE_ACCES = "UniCredit eGenius a refuzat datele de acces salvate. Ca să nu trimitem din nou date greșite, plățile prin UniCredit eGenius "
  + "se opresc până scrii din nou parola API în Integrări > UniCredit eGenius.";

const NEGASITA = "Plata nu a fost găsită la această comandă.";
const NEPORNITA = "Plata nu a ajuns la UniCredit eGenius, deci banca nu are ce spune despre ea.";
const PLATA_NECITITA = "Plata nu s-a putut citi. Încearcă din nou peste câteva momente.";
const CFG_NECITITA = "Nu am putut citi configurarea UniCredit eGenius. Încearcă din nou peste câteva momente.";
const PREA_MULTE = "Ai cerut prea multe verificări la UniCredit eGenius într-o oră. Plățile se verifică oricum singure, la câteva minute.";
const P_DECONECTAT = "UniCredit eGenius nu mai e conectat la magazin, deci nu putem verifica plata. Reconectează contul cu care a pornit, "
  + "din Integrări > UniCredit eGenius, ori caut-o în Merchant Administration, după Order ID.";
const P_ALTE_DATE = "Plata a pornit cu alt ID de comerciant UniCredit eGenius decât cel salvat acum, deci nu o putem verifica. "
  + "Caut-o în Merchant Administration, la contul cu care a pornit, după Order ID.";
const P_ACCES = "UniCredit eGenius a refuzat datele de acces salvate, deci nu mai trimitem nimic până nu scrii din nou parola API "
  + "în Integrări > UniCredit eGenius.";
const P_PAROLA = "Parola API UniCredit eGenius salvată nu se mai poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi verifică plata.";

const R_ALTA_METODA = "Comanda nu a fost plătită prin UniCredit eGenius.";
const R_DEJA_RAMBURSATA = "Comanda e deja marcată rambursată.";
const R_NEPLATITA = "Nu se poate rambursa o comandă care nu e plătită.";
const R_FARA_LEGATURA = "Comanda nu are legată nicio plată UniCredit eGenius, deci rambursarea se face din Merchant Administration.";
const R_NEGASITA = "Plata UniCredit eGenius nu a fost găsită în Edinio; rambursarea se face din Merchant Administration.";
const R_COMANDA_NECITITA = "Nu am putut citi comanda. Reîncearcă.";
const R_COMANDA_LIPSA = "Comanda nu există";
const R_PLATA_NECITITA = "Nu am putut citi plata UniCredit eGenius. Reîncearcă.";
const R_CFG_NECITITA = "Nu am putut citi configurarea UniCredit eGenius. Reîncearcă.";
const S_DECONECTAT = "UniCredit eGenius nu mai e conectat la acest magazin. Rambursează plata din Merchant Administration.";
const S_ALTE_DATE = "Plata a fost făcută cu alt ID de comerciant decât cel configurat acum. Rambursează-o din Merchant Administration.";
const S_ACCES = "Banca a refuzat datele de acces salvate. Scrie-le din nou în Integrări > UniCredit eGenius, apoi încearcă iar.";
const S_PAROLA = "Parola API salvată nu se poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi încearcă iar.";
const S_PREAUTORIZATA = "Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează din Merchant Administration "
  + "(operația Void).";
const S_NEINCASATA = "Plata nu e încasată, deci nu e nimic de rambursat.";
const S_FARA_SESIUNE = "Plata nu a ajuns la UniCredit eGenius (clientul nu a primit pagina de plată), deci nu s-au luat bani pentru ea.";
const S_INTORSI_A_COMENZII = "Am întors 24,13 lei prin UniCredit eGenius. Comanda se marchează rambursată.";
const S_INTORSI_ALTEIA = "Am întors 24,13 lei prin UniCredit eGenius. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.";

const TITLU_OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";
const TITLU_ANULATA = "Plată UniCredit eGenius primită pentru o comandă anulată (#0123)";

/* ─── Banca de proba, cu memorie ──────────────────────────────────────────── */

type ContLaBanca = { status: string; incasat: number; rambursat: number; tranzactii: TranzactieDeProba[] };
let laBanca: Map<string, ContLaBanca>;

/**
 * Banca tine minte platile date, incasate: le arata la intrebare (cu totalurile de acum) si executa pe loc
 * rambursarile cerute. Despre o plata pe care n-o tine minte, orice cerere e o greseala a probei.
 */
function bancaCuPlatile(...deTinut: Array<Pick<RandPlata, "id">>): void {
  for (const p of deTinut) {
    laBanca.set(p.id, { status: "CAPTURED", incasat: 2413, rambursat: 0, tranzactii: [{ tip: "AUTHENTICATION", suma: 2413 }, { tip: "PAYMENT" }] });
  }
  lume.peBanca = (a) => {
    const b = laBanca.get(a.idPlata);
    if (!b) return neasteptat(a);
    if (a.fel === "intrebare") {
      return json(comandaLaBanca(a.idPlata, { status: b.status, autorizat: 2413, incasat: b.incasat, rambursat: b.rambursat, tranzactii: b.tranzactii }));
    }
    if (a.fel === "rambursare") {
      const suma = Math.round(Number((a.corp!.transaction as Rand).amount) * 100);
      b.rambursat += suma;
      b.status = b.rambursat >= b.incasat ? "REFUNDED" : "PARTIALLY_REFUNDED";
      b.tranzactii.push({ tip: "REFUND", id: a.idTranzactie, suma });
      return json({
        result: "SUCCESS", response: { gatewayCode: "APPROVED" },
        order: { id: a.idPlata, totalCapturedAmount: zecimal(b.incasat), totalRefundedAmount: zecimal(b.rambursat) },
        transaction: { id: a.idTranzactie, type: "REFUND", amount: zecimal(suma), currency: "RON" },
      });
    }
    return neasteptat(a);
  };
}

/* ─── Chemarile probate ──────────────────────────────────────────────────── */

const verifica = (idPlata: string, peste: { businessId?: string; orderId?: string } = {}) =>
  verificaPlataEgeniusDinPanou(lume.baza as never, { businessId: peste.businessId ?? MAGAZIN, orderId: peste.orderId ?? COMANDA, idPlata });
const ramburseaza = (idPlata?: string, peste: { businessId?: string; orderId?: string } = {}) =>
  ramburseazaDinPanouEgenius(lume.baza as never, {
    businessId: peste.businessId ?? MAGAZIN, orderId: peste.orderId ?? COMANDA, ...(idPlata === undefined ? {} : { idPlata }),
  });
const caseta = async (magazin = MAGAZIN, comandaId = COMANDA) => {
  const r = await platileEgeniusPentruPanou(lume.baza as never, magazin, comandaId);
  if ("error" in r) throw new Error(r.error);
  return r.plati;
};
const brut = () => lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.egenius_config ?? null;
const schimbaConfigul = (cfg: Rand | null) => lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { egenius_config: cfg });
const schimbaComanda = (cu: Rand) => lume.baza.schimba("orders", (r) => r.id === COMANDA, cu);
const cereri = () => lume.apeluri.filter((a) => a.fel === "rambursare");
const registru = () => lume.baza.randuri("operatii_externe");
const folositeDinPlafon = () => lume.limite.get(CHEIE_PLAFON) ?? 0;

/** O plata facuta la banca si legata de comanda prin „Verifică la bancă”; banca o tine minte. */
async function plataIncasata(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const p = await plataPornita(extra);
  bancaCuPlatile(p);
  assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_PLATITA, accesOprit: false });
  assert.equal(comanda().egenius_order_id, p.id);
  lume.apeluri = [];
  return proaspata(p);
}

/** A doua plata incasata pe o comanda deja platita: ramane nelegata („in plus”). */
async function plataInPlus(): Promise<RandPlata> {
  const p = await plataPornita();
  bancaCuPlatile(p);
  assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, accesOprit: false });
  lume.apeluri = [];
  return proaspata(p);
}

/** O alta comanda a aceluiasi magazin, cu o plata pornita. */
async function plataAlteiComenzi(): Promise<RandPlata> {
  await lume.baza.from("orders").insert({
    id: ALTA_COMANDA, business_id: MAGAZIN, order_number: "#0124", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "egenius", egenius_order_id: null, updated_at: null,
  });
  return plataPornita({ order_id: ALTA_COMANDA, order_number: "#0124" });
}

beforeEach(() => {
  lumeNoua();
  laBanca = new Map();
});
afterEach(async () => { await inchideLumea(); });

// ════════════════════════════════════════════════════════════════════════════

describe("„Verifică la bancă”: intrebarea si urmarile ei", () => {
  test("✅ plata incasata pe o comanda in regula: comanda se marcheaza platita, cu id-ul platii, iar omul afla", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: V_PLATITA, accesOprit: false });
    assert.deepEqual([comanda().payment_status, comanda().egenius_order_id], ["paid", p.id]);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).incasat_bani, 2413);
    /* O singura intrebare, despre plata asta, cu datele salvate. */
    assert.equal(lume.apeluri.length, 1);
    const [a] = lume.apeluri;
    assert.deepEqual([a.fel, a.metoda], ["intrebare", "GET"]);
    assert.equal(a.adresa, `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}/order/${p.id}`);
    assert.equal(a.autorizare, autorizareaAsteptata());
    /* Plafonul ADEVARAT: cheia magazinului, fereastra de o ora. */
    assert.equal(folositeDinPlafon(), 1);
    assert.equal(lume.ferestre.get(CHEIE_PLAFON), 3600);
    assert.deepEqual(urme(), []);
  });

  test("a doua apasare pe aceeasi plata nu mai spune „a fost marcata”: e deja plata comenzii", async () => {
    seminte();
    const p = await plataIncasata();
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_A_COMENZII, accesOprit: false });
    assert.deepEqual([comanda().payment_status, comanda().egenius_order_id], ["paid", p.id]);
  });

  test("plata inca nefacuta (banca n-o cunoaste, pagina ei e inca vie) ori clientul la 3-D Secure: comanda nu se atinge", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = laIntrebare(() => necunoscutaLaBanca());
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NEPLATITA, accesOprit: false });
    assert.equal(proaspata(p).stare, "trimisa", "o plata a carei pagina mai traieste nu se inchide de aici");
    lume.peBanca = laIntrebare((a) => inCursLaBanca(a.idPlata));
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_IN_CURS, accesOprit: false });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("plata respinsa: comanda ramane neplatita si NU se anuleaza; cat pagina bancii traieste, clientul mai poate incerca", async () => {
    seminte();
    lume.peBanca = laIntrebare((a) => respinsaLaBanca(a.idPlata));
    const vie = await plataPornita();
    assert.deepEqual(await verifica(vie.id), { success: true, mesaj: V_NEPLATITA, accesOprit: false });
    assert.equal(proaspata(vie).stare, "trimisa", "pe aceeasi pagina clientul poate incerca alt card");
    /* Pagina bancii moare la 30 de minute dupa termenul nostru (clientul o poate fi deschis in ultima clipa). */
    const moarta = await plataPornita({ created_at: peste(-61 * MIN), valabila_pana: peste(-31 * MIN) });
    assert.deepEqual(await verifica(moarta.id), { success: true, mesaj: V_RESPINSA, accesOprit: false });
    assert.equal(proaspata(moarta).stare, "respinsa");
    assert.deepEqual([comanda().payment_status, comanda().status], ["unpaid", "pending"]);
  });

  test("pre-autorizarea: banii blocati nu platesc comanda", async () => {
    seminte();
    const p = await plataPornita({ operatie: "AUTHORIZE" });
    lume.peBanca = laIntrebare((a) => preautorizataLaBanca(a.idPlata));
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_BLOCATI, accesOprit: false });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.deepEqual([comanda().payment_status, comanda().egenius_order_id], ["unpaid", null]);
  });

  test("⚠⚠ comanda ANULATA cu plata incasata: nu se marcheaza platita; omul e trimis la caseta si afla si din clopotel", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata));
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, accesOprit: false });
    assert.deepEqual([comanda().payment_status, comanda().status, comanda().egenius_order_id], ["unpaid", "cancelled", null]);
    assert.equal(proaspata(p).stare, "platita");
    assert.deepEqual(titluri(), [TITLU_ANULATA]);
    /* Caseta, recitita, spune de ce si ce are de facut. */
    const [c] = await caseta();
    assert.deepEqual([c.nelegata, c.aComenzii, c.poateRambursa], [true, false, true]);
    assert.match(c.indrumare ?? "", /^Comanda e anulată, deci nu a fost marcată plătită\./);
  });

  test("⚠⚠ banca arata alta suma ori alta moneda decat am cerut: comanda NU se marcheaza platita", async () => {
    seminte();
    for (const laEa of [{ suma: 3000, autorizat: 3000, incasat: 3000 }, { moneda: "EUR" }]) {
      const p = await plataPornita();
      lume.peBanca = laIntrebare((a) => platitaLaBanca(a.idPlata, laEa));
      assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, accesOprit: false }, JSON.stringify(laEa));
      assert.deepEqual([comanda().payment_status, comanda().egenius_order_id], ["unpaid", null], JSON.stringify(laEa));
    }
  });

  test("⚠⚠ banii intorsi din portalul bancii se afla la apasare: comanda platita prin plata asta trece la „rambursata”", async () => {
    seminte();
    const p = await plataIncasata();
    const b = laBanca.get(p.id)!;
    b.rambursat = 2413;
    b.status = "REFUNDED";
    b.tranzactii.push({ tip: "REFUND", id: "din-portal-1" });
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_INTORSI_ACUM, accesOprit: false });
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    /* A doua apasare nu mai e o veste. */
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_INTORSI_STIUT, accesOprit: false });
    const [c] = await caseta();
    assert.deepEqual([c.intoarsaIntegral, c.poateVerifica, c.poateRambursa], [true, false, false]);
  });

  test("⚠ banca nu raspunde: nimic nu se schimba, nimic nu se trage ca o concluzie si nu se intreaba a doua oara", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = taceBanca;
    assert.deepEqual(await verifica(p.id), { success: false, error: V_TACERE, accesOprit: false });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.deepEqual(notificari(), []);
    assert.equal(lume.apeluri.length, 1, "o tacere nu se incearca a doua oara in aceeasi apasare");
  });

  test("banca nu mai cunoaste o plata despre care ne-a mai raspuns: nimic nu se schimba, iar omul e trimis in portal", async () => {
    seminte();
    const p = await plataPornita({ stare: "in_curs", status_banca: "AUTHENTICATION_INITIATED" });
    lume.peBanca = laIntrebare(() => necunoscutaLaBanca());
    assert.deepEqual(await verifica(p.id), { success: false, error: V_NELAMURITA, accesOprit: false });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("banca refuza intrebarea (nu datele de acces): nimic nu se schimba si nimic nu se opreste", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = () => eroareBanca("REQUEST_REJECTED", { explanation: "Request rejected" });
    assert.deepEqual(await verifica(p.id), { success: false, error: V_REFUZ, accesOprit: false });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.ok(!cfgInBaza().acces_refuzat_la, "un refuz al intrebarii nu opreste platile");
    assert.deepEqual(notificari(), []);
  });

  test("⚠⚠ REFUZ DE ACCES la apasare: platile magazinului se opresc, comerciantul afla o data, iar a doua apasare nu mai trimite nimic", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = () => refuzDeAcces();
    assert.deepEqual(await verifica(p.id), { success: false, error: V_REFUZ_DE_ACCES, accesOprit: true });
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.equal(egeniusGata(brut()), false, "metoda nu se mai ofera clientilor");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(lume.apeluri.length, 1);

    lume.peBanca = neasteptat;
    assert.deepEqual(await verifica(p.id), { success: false, error: P_ACCES, accesOprit: false });
    assert.equal(lume.apeluri.length, 1, "parola refuzata nu a mai plecat");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(folositeDinPlafon(), 1, "o cerere oprita nu consuma din plafon");
    /* Caseta nu mai arata butonul si spune de ce. */
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /^Edinio nu mai poate verifica plata: UniCredit eGenius a refuzat datele de acces salvate\./);
  });
});

describe("„Verifică la bancă”: cand nu pleaca nimic la banca", () => {
  test("⚠⚠ id-ul platii vine din browser: plata ALTEI comenzi ori a ALTUI magazin nu se intreaba si nu se atinge", async () => {
    seminte();
    const aAlteia = await plataAlteiComenzi();
    const aAltuia = await plataPornita({ business_id: ALT_MAGAZIN });
    lume.peBanca = neasteptat;
    for (const [id, peste] of [
      [aAlteia.id, {}],
      [aAltuia.id, {}],
      [aAlteia.id, { orderId: COMANDA }],
      [aAltuia.id, { businessId: ALT_MAGAZIN }],
      ["00000000-0000-4000-8000-00000000ffff", {}],
      ["", {}],
      ["' or 1=1 --", {}],
    ] as const) {
      const r = await verifica(id, peste);
      assert.equal(r.success, false, `${id} ${JSON.stringify(peste)}`);
      assert.equal(r.accesOprit, false);
    }
    assert.equal((await verifica(aAlteia.id)).error, NEGASITA);
    assert.equal((await verifica(aAltuia.id)).error, NEGASITA);
    assert.equal((await verifica("nu-e-un-id")).error, NEGASITA);
    /* Un id fara forma de uuid nu ajunge la baza: in Postgres ar fi o eroare („nu s-a putut citi”), nu „nu exista”. */
    const citiriInainte = lume.baza.jurnal.length;
    for (const id of ["", "nu-e-un-id", `${aAlteia.id}x`, "' or 1=1 --"]) assert.equal((await verifica(id)).error, NEGASITA, id);
    assert.equal(lume.baza.jurnal.length, citiriInainte, "un id fara forma de uuid a ajuns la baza");
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
    assert.deepEqual(lume.baza.randuri("orders").map((o) => o.payment_status), ["unpaid", "unpaid"]);

    /* Paza nu le opreste pe toate: plata celeilalte comenzi, intrebata prin comanda ei, pleaca. */
    lume.peBanca = laIntrebare(() => necunoscutaLaBanca());
    assert.deepEqual(await verifica(aAlteia.id, { orderId: ALTA_COMANDA }), { success: true, mesaj: V_NEPLATITA, accesOprit: false });
    assert.deepEqual(lume.apeluri.map((a) => a.idPlata), [aAlteia.id]);
  });

  test("plata care n-a ajuns la banca (fara sesiune): banca n-are ce spune", async () => {
    seminte();
    const p = await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null });
    assert.deepEqual(await verifica(p.id), { success: false, error: NEPORNITA, accesOprit: false });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("⚠ plata pornita cu ALT ID de comerciant, ori magazin deconectat: nu se trimit datele unui cont pentru altul", async () => {
    seminte();
    const aAltuiCont = await plataPornita({ merchant_id: ALT_MID });
    assert.deepEqual(await verifica(aAltuiCont.id), { success: false, error: P_ALTE_DATE, accesOprit: false });
    /* Magazin deconectat: omului i se spune sa reconecteze contul, nu ca „ID-ul salvat acum” ar fi altul. */
    const p = await plataPornita();
    for (const cfg of [null, { ...CFG_BRUT, merchant_id: "" }]) {
      schimbaConfigul(cfg);
      for (const plata of [p, aAltuiCont]) {
        assert.deepEqual(await verifica(plata.id), { success: false, error: P_DECONECTAT, accesOprit: false }, JSON.stringify(cfg));
      }
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("⚠ date de acces refuzate mai demult ori parola salvata necitibila: nu pleaca nimic, iar omul afla ce are de facut", async () => {
    seminte({}, { acces_refuzat_la: "2026-12-06T10:00:00.000Z" });
    const p = await plataPornita();
    assert.deepEqual(await verifica(p.id), { success: false, error: P_ACCES, accesOprit: false });
    schimbaConfigul({ ...CFG_BRUT, api_password: CIFRAT });
    assert.deepEqual(await verifica(p.id), { success: false, error: P_PAROLA, accesOprit: false });
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /^Edinio nu mai poate verifica plata: parola API salvată nu se mai poate citi\./);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("baza nu raspunde (plata ori configurarea): nu pleaca nimic", async () => {
    seminte();
    const p = await plataPornita();
    lume.baza.cade("egenius_plati", "select");
    assert.deepEqual(await verifica(p.id), { success: false, error: PLATA_NECITITA, accesOprit: false });
    lume.baza.cade("store_settings", "select");
    assert.deepEqual(await verifica(p.id), { success: false, error: CFG_NECITITA, accesOprit: false });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ plafonul: 60 de verificari pe ora pe magazin; peste el nu pleaca nimic, iar omul afla ca platile se verifica oricum singure", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = laIntrebare(() => necunoscutaLaBanca());
    lume.limite.set(CHEIE_PLAFON, VERIFICARI_PLATA_EGENIUS_PE_ORA - 1);
    assert.equal((await verifica(p.id)).success, true, "a 60-a trece");
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(await verifica(p.id), { success: false, error: PREA_MULTE, accesOprit: false });
    assert.equal(lume.apeluri.length, 1, "a 61-a nu a plecat la banca");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(VERIFICARI_PLATA_EGENIUS_PE_ORA, 60);
  });

  test("plafonul e al magazinului; daca plafoanele nu raspund, butonul merge (cronul oricum intreaba)", async () => {
    seminte();
    const p = await plataPornita();
    lume.peBanca = laIntrebare(() => necunoscutaLaBanca());
    lume.limite.set(`egenius-panou:${ALT_MAGAZIN}`, 10_000);
    assert.equal((await verifica(p.id)).success, true);
    lume.limiteleCad = true;
    assert.equal((await verifica(p.id)).success, true);
    assert.equal(lume.apeluri.length, 2);
  });

  test("un plafon dat ia locul celui din baza, cu aceeasi cheie si aceeasi masura", async () => {
    seminte();
    const p = await plataPornita();
    const cerute: Array<[string, number, number]> = [];
    const r = await verificaPlataEgeniusDinPanou(lume.baza as never, { businessId: MAGAZIN, orderId: COMANDA, idPlata: p.id }, {
      limita: async (cheie, limita, fereastra) => { cerute.push([cheie, limita, fereastra]); return { permis: false }; },
    });
    assert.deepEqual(r, { success: false, error: PREA_MULTE, accesOprit: false });
    assert.deepEqual(cerute, [[CHEIE_PLAFON, 60, 3600]]);
    assert.equal(lume.limite.size, 0);
    assert.equal(lume.apeluri.length, 0);
  });
});

describe("caseta platii: ce coboara in pagina", () => {
  test("platile comenzii, cele mai noi intai; fara sesiunea bancii, fara indicatorul de reusita si fara nimic din configurare", async () => {
    seminte();
    const veche = await plataPornita({ created_at: peste(-60 * MIN), stare: "expirata" });
    const noua = await plataPornita({ created_at: peste(-2 * MIN) });
    const r = await platileEgeniusPentruPanou(lume.baza as never, MAGAZIN, COMANDA);
    assert.ok("plati" in r);
    if (!("plati" in r)) return;
    assert.deepEqual(r.plati.map((p) => p.id), [noua.id, veche.id]);
    const text = JSON.stringify(r);
    for (const n of [1, 2]) {
      assert.ok(!text.includes(sesiune(n)), "sesiunea deschide pagina de plata a clientului");
      assert.ok(!text.includes(indicator(n)), "indicatorul de reusita e al serverului");
    }
    assert.ok(!text.includes(PAROLA) && !text.includes("versiunea-1"), "nimic din configurare");
    assert.equal(r.plati[0].poateVerifica, true);
    assert.equal(lume.apeluri.length, 0, "caseta nu intreaba banca");
  });

  test("⚠ numai platile ACESTEI comenzi a ACESTUI magazin", async () => {
    seminte();
    const aMea = await plataPornita();
    await plataAlteiComenzi();
    await plataPornita({ business_id: ALT_MAGAZIN });
    assert.deepEqual((await caseta()).map((p) => p.id), [aMea.id]);
    assert.deepEqual(await caseta(ALT_MAGAZIN, ALTA_COMANDA), []);
  });

  test("caseta arata cele mai noi 20 de plati ale comenzii (o comanda cu multe incercari nu umple pagina)", async () => {
    seminte();
    const toate: RandPlata[] = [];
    for (let i = 0; i < 21; i++) toate.push(await plataPornita({ created_at: peste(-(i + 2) * MIN), stare: "expirata" }));
    assert.deepEqual((await caseta()).map((p) => p.id), toate.slice(0, 20).map((p) => p.id));
  });

  test("⚠ butonul apare numai cand banca se poate intreba: alt cont, date refuzate ori magazin deconectat il ascund", async () => {
    seminte();
    const buna = await plataPornita();
    const altCont = await plataPornita({ merchant_id: ALT_MID });
    const pe = async () => Object.fromEntries((await caseta()).map((p) => [p.id, p.poateVerifica]));
    assert.deepEqual(await pe(), { [buna.id]: true, [altCont.id]: false });
    const aAltuiCont = (await caseta()).find((p) => p.id === altCont.id)!;
    assert.match(aAltuiCont.indrumare ?? "", /^Edinio nu mai poate verifica plata: plata a pornit cu alt ID de comerciant decât cel salvat acum\./);

    schimbaConfigul({ ...CFG_BRUT, acces_refuzat_la: "2026-12-06T10:00:00.000Z" });
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    assert.match((await caseta()).find((p) => p.id === buna.id)!.indrumare ?? "", /UniCredit eGenius a refuzat datele de acces salvate/);

    schimbaConfigul(null);
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    /* Deconectat: amandoua platile spun acelasi lucru, „nu mai e conectat”, nu „alt ID decat cel salvat acum”. */
    for (const plata of await caseta()) {
      assert.match(plata.indrumare ?? "", /^Edinio nu mai poate verifica plata: UniCredit eGenius nu mai e conectat la magazin\./, plata.id);
      assert.ok(!/alt ID|a refuzat/.test(plata.indrumare ?? ""), plata.id);
    }
  });

  test("baza cazuta: caseta spune ca nu a putut citi, nu arata o lista goala ori un buton ghicit", async () => {
    seminte();
    await plataPornita();
    for (const tabel of ["egenius_plati", "orders", "store_settings"]) {
      lume.baza.cade(tabel, "select");
      assert.deepEqual(await platileEgeniusPentruPanou(lume.baza as never, MAGAZIN, COMANDA), { error: "Nu am putut citi plățile UniCredit eGenius." }, tabel);
    }
  });

  test("starea comenzii intra in regula casetei: pe o comanda platita prin ALTA plata, plata incasata e „in plus”", async () => {
    seminte();
    const a = await plataIncasata();
    const b = await plataInPlus();
    const c = Object.fromEntries((await caseta()).map((p) => [p.id, p]));
    assert.deepEqual([c[a.id].aComenzii, c[a.id].poateRambursa], [true, false], "plata comenzii se rambureaza din caseta „Plată”");
    assert.deepEqual([c[b.id].inPlus, c[b.id].eticheta, c[b.id].poateRambursa], [true, "Plată în plus", true]);
  });

  test("⚠ o rambursare ramasa fara raspuns se numara in caseta si ascunde butonul pana se lamureste", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payment_method: "cod" });
    const p = await plataPornita({
      stare: "platita", incasat_bani: 2413, autorizat_bani: 2413, intors_bani: 0,
      istoric: [{ la: peste(-MIN), fel: "rambursare_ceruta", id: "edn-r-1", suma_bani: 2413 }],
    });
    let [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [1, false]);
    await lume.baza.from("egenius_plati").update({
      istoric: [{ la: peste(-MIN), fel: "rambursare_ceruta", id: "edn-r-1", suma_bani: 2413 }, { la: peste(0), fel: "rambursare_nesigura", id: "edn-r-1" }],
    }).eq("id", p.id);
    [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [1, false], "„nesigura” nu e un raspuns");
    await lume.baza.from("egenius_plati").update({
      istoric: [{ la: peste(-MIN), fel: "rambursare_ceruta", id: "edn-r-1", suma_bani: 2413 }, { la: peste(0), fel: "rambursare_refuzata", id: "edn-r-1", cod: "DECLINED" }],
    }).eq("id", p.id);
    [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [0, true]);
  });
});

describe("rambursarea din pagina comenzii", () => {
  test("✅ caseta „Plată” (fara id): plata comenzii se intoarce toata, sub registru, iar comanda trece la „rambursata”", async () => {
    seminte();
    const p = await plataIncasata();
    assert.deepEqual(await ramburseaza(), { success: true, mesaj: S_INTORSI_A_COMENZII, sumaBani: 2413, deja: false });
    assert.deepEqual(lume.apeluri.map((a) => a.fel), ["intrebare", "rambursare", "intrebare"]);
    const [c] = cereri();
    assert.equal(c.adresa, `https://egenius.unicredit.ro/api/rest/version/100/merchant/${MID}/order/${p.id}/transaction/edn-r-1`);
    assert.equal(c.autorizare, autorizareaAsteptata());
    assert.deepEqual(c.corp, { apiOperation: "REFUND", transaction: { amount: "24.13", currency: "RON" } });
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.deepEqual(registru().map((r) => [r.fel, r.furnizor, r.stare, r.referinta_externa]), [["rambursare", "egenius", "reusit", "edn-r-1"]]);
    assert.deepEqual(titluri(), ["Comanda #0123 a fost rambursata"]);

    /* Al doilea clic: comanda e rambursata, nu mai pleaca nimic. */
    lume.apeluri = [];
    assert.deepEqual(await ramburseaza(), { success: false, error: R_DEJA_RAMBURSATA });
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠⚠ „a comenzii” se afla din comanda, nu din butonul apasat: plata comenzii, ceruta cu id, face acelasi lucru", async () => {
    seminte();
    const p = await plataIncasata();
    assert.deepEqual(await ramburseaza(p.id), { success: true, mesaj: S_INTORSI_A_COMENZII, sumaBani: 2413, deja: false });
    assert.equal(comanda().payment_status, "refunded");
    /* Apasata iar, cu id: banca e intrebata, nu mai e nimic de intors, nu pleaca nicio rambursare. */
    lume.apeluri = [];
    assert.deepEqual(await ramburseaza(p.id), { success: true, mesaj: "Banii acestei plăți au fost deja întorși. Comanda se marchează rambursată.", sumaBani: 0, deja: true });
    assert.deepEqual(lume.apeluri.map((a) => a.fel), ["intrebare"]);
    assert.equal(registru().length, 1);
  });

  test("✅ plata in plus (cu id): se intoarce ea, iar comanda ramane platita prin plata ei", async () => {
    seminte();
    const a = await plataIncasata();
    const b = await plataInPlus();
    assert.deepEqual(await ramburseaza(b.id), { success: true, mesaj: S_INTORSI_ALTEIA, sumaBani: 2413, deja: false });
    assert.deepEqual(cereri().map((c) => c.idPlata), [b.id]);
    assert.deepEqual([comanda().payment_status, comanda().egenius_order_id], ["paid", a.id]);
    assert.deepEqual([proaspata(a).intors_bani, proaspata(b).intors_bani], [0, 2413]);
    assert.equal(laBanca.get(a.id)!.rambursat, 0, "plata comenzii nu s-a atins");
    const c = (await caseta()).find((x) => x.id === b.id)!;
    assert.deepEqual([c.intoarsaIntegral, c.poateRambursa], [true, false]);
  });

  test("plata incasata pe o comanda platita ALTFEL (ramburs): se poate intoarce din caseta, iar comanda nu se atinge", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payment_method: "cod" });
    const p = await plataInPlus();
    assert.deepEqual(await ramburseaza(p.id), { success: true, mesaj: S_INTORSI_ALTEIA, sumaBani: 2413, deja: false });
    assert.deepEqual([comanda().payment_status, comanda().payment_method, comanda().egenius_order_id], ["paid", "cod", null]);
    /* Fara id, caseta „Plată” a unei comenzi platite altfel nu rambureaza nimic prin UniCredit eGenius. */
    lume.apeluri = [];
    assert.deepEqual(await ramburseaza(), { success: false, error: R_ALTA_METODA });
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ caseta „Plată” (fara id): ce o opreste inainte de orice cerere, cu motivul pe intelesul omului", async () => {
    seminte();
    const p = await plataPornita();
    const aAlteia = await plataAlteiComenzi();
    lume.peBanca = neasteptat;
    const cazuri: Array<[Rand, string]> = [
      [{ payment_method: "payu", payment_status: "paid", egenius_order_id: p.id }, R_ALTA_METODA],
      [{ payment_method: "egenius", payment_status: "refunded", egenius_order_id: p.id }, R_DEJA_RAMBURSATA],
      [{ payment_status: "unpaid", egenius_order_id: null }, R_NEPLATITA],
      [{ payment_status: "unpaid", egenius_order_id: p.id }, R_NEPLATITA],
      [{ payment_status: "paid", egenius_order_id: null }, R_FARA_LEGATURA],
      [{ payment_status: "paid", egenius_order_id: "   " }, R_FARA_LEGATURA],
      [{ payment_status: "paid", egenius_order_id: "nu-e-un-id" }, R_NEGASITA],
      [{ payment_status: "paid", egenius_order_id: ` ${p.id}` }, R_NEGASITA],
      [{ payment_status: "paid", egenius_order_id: aAlteia.id }, R_NEGASITA],
      [{ payment_status: "paid", egenius_order_id: "00000000-0000-4000-8000-00000000ffff" }, R_NEGASITA],
    ];
    for (const [schimbare, error] of cazuri) {
      schimbaComanda({ payment_method: "egenius", ...schimbare });
      assert.deepEqual(await ramburseaza(), { success: false, error }, JSON.stringify(schimbare));
    }
    /* Legata de o plata a ei care nu a luat bani: nici atunci nu pleaca nimic. */
    schimbaComanda({ payment_method: "egenius", payment_status: "paid", egenius_order_id: p.id });
    assert.deepEqual(await ramburseaza(), { success: false, error: S_NEINCASATA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ cu id: plata ALTEI comenzi ori a ALTUI magazin nu se rambureaza; nici una pre-autorizata, neincasata ori nepornita", async () => {
    seminte({ payment_status: "paid", status: "confirmed" });
    const aAlteia = await plataAlteiComenzi();
    const aAltuia = await plataPornita({ business_id: ALT_MAGAZIN, stare: "platita", incasat_bani: 2413 });
    const blocata = await plataPornita({ operatie: "AUTHORIZE", stare: "preautorizata", autorizat_bani: 2413 });
    const neincasata = await plataPornita();
    const nepornita = await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null });
    lume.peBanca = neasteptat;
    const cazuri: Array<[string, string]> = [
      [aAlteia.id, R_NEGASITA],
      [aAltuia.id, R_NEGASITA],
      ["00000000-0000-4000-8000-00000000ffff", R_NEGASITA],
      ["", R_NEGASITA],
      ["nu-e-un-id", R_NEGASITA],
      [blocata.id, S_PREAUTORIZATA],
      [neincasata.id, S_NEINCASATA],
      [nepornita.id, S_FARA_SESIUNE],
    ];
    for (const [id, error] of cazuri) assert.deepEqual(await ramburseaza(id), { success: false, error }, id);
    /* Un id fara forma de uuid nu ajunge la tabelul platilor (in Postgres ar fi o eroare, nu „nu exista”). */
    const citiriPlati = () => lume.baza.jurnal.filter((j) => j.tabel === "egenius_plati").length;
    const platiCititeInainte = citiriPlati();
    for (const id of ["", "nu-e-un-id", `${neincasata.id}x`, "' or 1=1 --"]) {
      assert.deepEqual(await ramburseaza(id), { success: false, error: R_NEGASITA }, id);
    }
    assert.equal(citiriPlati(), platiCititeInainte, "un id fara forma de uuid a ajuns la tabelul platilor");
    /* Comanda altui magazin, ori una care nu exista: nici nu se ajunge la plata. */
    assert.deepEqual(await ramburseaza(neincasata.id, { businessId: ALT_MAGAZIN }), { success: false, error: R_COMANDA_LIPSA });
    assert.deepEqual(await ramburseaza(undefined, { orderId: "00000000-0000-4000-8000-0000000000c9" }), { success: false, error: R_COMANDA_LIPSA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠ magazin deconectat, alt ID de comerciant, date refuzate ori parola necitita: nicio cerere, iar omul afla de unde intoarce banii", async () => {
    seminte();
    await plataIncasata();
    lume.peBanca = neasteptat;
    const cazuri: Array<[Rand | null, string]> = [
      [null, S_DECONECTAT],
      [{ ...CFG_BRUT, merchant_id: "" }, S_DECONECTAT],
      [{ ...CFG_BRUT, merchant_id: ALT_MID }, S_ALTE_DATE],
      [{ ...CFG_BRUT, acces_refuzat_la: "2026-12-06T10:00:00.000Z" }, S_ACCES],
      [{ ...CFG_BRUT, api_password: CIFRAT }, S_PAROLA],
    ];
    for (const [cfg, error] of cazuri) {
      schimbaConfigul(cfg);
      assert.deepEqual(await ramburseaza(), { success: false, error }, JSON.stringify(cfg));
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
    assert.equal(comanda().payment_status, "paid");
  });

  test("baza nu raspunde (comanda, plata ori configurarea): nu pleaca nimic", async () => {
    seminte();
    await plataIncasata();
    lume.peBanca = neasteptat;
    for (const [tabel, error] of [
      ["orders", R_COMANDA_NECITITA],
      ["egenius_plati", R_PLATA_NECITITA],
      ["store_settings", R_CFG_NECITITA],
    ] as const) {
      lume.baza.cade(tabel, "select");
      assert.deepEqual(await ramburseaza(), { success: false, error }, tabel);
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });
});

describe("platile in drum, numarate inaintea deconectarii", () => {
  test("se numara starile deschise ale magazinului, din fereastra in care cronul le mai intreaba", async () => {
    seminte();
    assert.equal(await platiInDrumEgenius(lume.baza as never, MAGAZIN), 0);
    await plataPornita({ stare: "trimisa" });
    await plataPornita({ stare: "in_curs" });
    await plataPornita({ stare: "preautorizata", operatie: "AUTHORIZE", autorizat_bani: 2413, created_at: peste(-10 * ZI) });
    await plataPornita({ stare: "creata", sesiune_id: null, indicator_succes: null });
    /* Nu se numara: inchise, incasate, prea vechi, ale altui magazin. */
    await plataPornita({ stare: "platita", incasat_bani: 2413 });
    await plataPornita({ stare: "respinsa" });
    await plataPornita({ stare: "expirata" });
    await plataPornita({ stare: "eroare", sesiune_id: null, indicator_succes: null });
    await plataPornita({ stare: "preautorizata", operatie: "AUTHORIZE", autorizat_bani: 2413, created_at: peste(-16 * ZI) });
    await plataPornita({ stare: "trimisa", business_id: ALT_MAGAZIN });
    assert.equal(await platiInDrumEgenius(lume.baza as never, MAGAZIN), 4);
    assert.equal(await platiInDrumEgenius(lume.baza as never, ALT_MAGAZIN), 1);
  });

  test("⚠ daca nu se pot numara, raspunsul e „nu stiu” (`null`), nu zero", async () => {
    seminte();
    await plataPornita();
    lume.baza.cade("egenius_plati", "select");
    assert.equal(await platiInDrumEgenius(lume.baza as never, MAGAZIN), null);
  });

  test("intrebarea de dinaintea deconectarii spune cate plati sunt si ce pierde omul", () => {
    const una = intrebareaDeconectariiEgenius(1);
    assert.match(una, /^O plată UniCredit eGenius e încă în drum /);
    assert.match(una, /Edinio nu mai află dacă plata a fost făcută/);
    const trei = intrebareaDeconectariiEgenius(3);
    assert.match(trei, /^3 plăți UniCredit eGenius sunt încă în drum /);
    assert.match(trei, /Edinio nu mai află dacă plățile au fost făcute/);
    /* Numarul se acorda pana la capat: o plata („verific-o”), mai multe („verifică-le”). */
    assert.match(una, /: verific-o în Merchant Administration și, dacă e încasată, marchează comanda plătită de mână\.$/);
    assert.ok(!una.includes("verifică-le") && !una.includes("comenzile"));
    assert.match(trei, /: verifică-le în Merchant Administration și marchează de mână comenzile plătite\.$/);
    for (const t of [una, trei]) {
      assert.match(t, /cu datele de acces pe care le ștergi acum/);
      assert.match(t, /ori banii sunt blocați și așteaptă încasarea/);
      assert.ok(!t.includes(String.fromCharCode(0x2014)));
    }
  });
});
