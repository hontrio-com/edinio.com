import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  CFG_BRUT, COMANDA, MAGAZIN, MERCHANT, MIN, PAROLA_CHEII, ZI,
  cfgInBaza, comanda, eroareLaGpe, inchideLumea, lume, lumeNoua, neasteptat, notificari, peste, plataTrimisa, proaspata, seminte,
  stareLaGpe, taceGpe, titluri, urme,
} from "./lumea-de-proba";
import { messageIdRambursariiGp } from "./client";
import { gpwebpayGata } from "./config";
import {
  VERIFICARI_PLATA_GPWEBPAY_PE_ORA, intrebareaDeconectariiGp, platiInDrumGp, platileGpPentruPanou, ramburseazaDinPanouGp,
  verificaPlataGpDinPanou,
} from "./din-panou";
import type { RandPlata } from "./server";

/*
 * ═══ CASETA PLATILOR BCR GP WEBPAY, „VERIFICĂ LA BANCĂ” SI RAMBURSAREA DIN PAGINA COMENZII, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `din-panou.ts`, pe baza de proba a proiectului, cu serviciul web GPE inlocuit la nivel de
 * `fetch` (`lumea-de-proba.ts`: raspunsuri semnate, cereri verificate) si cu plafonul ADEVARAT (`consumaLimita`,
 * socotit de lumea de proba). Se masoara ce a plecat la GPE, ce s-a schimbat pe comanda si pe plata, ce s-a scris in
 * registru si ce i se spune omului.
 *
 * ⚠ Raspunsurile au forma din WS API v1.19; nimic de aici nu a fost masurat pe un cont GP webpay. Cheile sunt facute
 * la rulare, numarul de comerciant e nascocit.
 */

const ALT_MAGAZIN = "00000000-0000-4000-8000-0000000000b2";
const ALTA_COMANDA = "00000000-0000-4000-8000-0000000000c2";
/** Alt numar de comerciant, nascocit. */
const ALT_MERCHANT = "1111111111";
const CHEIE_PLAFON = `gpwebpay-panou:${MAGAZIN}`;
const ADRESA_TEST = "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";
const REFUZ_DEMULT = "2026-12-06T10:00:00.000Z";
const NECITITA = "enc.v1.AAAA";

/* ─── Ce i se spune omului ─────────────────────────────────────────────────── */

const unde = (p: Pick<RandPlata, "numar">) => `în portalul GP webpay, după Order number ${p.numar}`;
const referinta = (p: Pick<RandPlata, "numar">) => `în portalul GP webpay o găsești după numărul comenzii (Order number) ${p.numar}`;

const V_PLATITA = "GP webpay: plata e încasată. Comanda a fost marcată plătită.";
const V_A_COMENZII = "GP webpay: plata e încasată și e plata acestei comenzi.";
const V_NEPLATITA = "GP webpay: clientul nu a plătit încă.";
const V_IN_CURS = "GP webpay: clientul e în mijlocul plății (de pildă la autentificarea 3-D Secure); plata nu e încheiată.";
const V_RESPINSA = "GP webpay: plata e închisă fără bani luați (refuzată ori anulată la bancă); motivul e mai jos.";
const V_NETERMINATA = "GP webpay: plata nu a fost terminată. Nu s-au luat bani.";
const V_BLOCATI = "GP webpay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.";
const V_NELEGATA = "GP webpay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.";
const V_INTORSI_ACUM = "GP webpay: toți banii plății s-au întors la client (am aflat acum). Vezi mai jos ce urmează.";
const V_INTORSI_STIUT = "GP webpay: nimic nou. Toți banii plății s-au întors la client, cum știam deja.";
const V_PARTE_ACUM = "GP webpay: plata e încasată ori rambursată doar în parte (am aflat acum). Vezi mai jos ce ai de făcut.";
const V_TACERE = "GP webpay nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute.";
const V_EROARE_TEHNICA = "GP webpay a răspuns cu o eroare: problemă tehnică (PRCODE 1000, SRCODE 0). Nu am schimbat nimic; încearcă din nou peste câteva minute.";
const V_NELAMURITA = (p: Pick<RandPlata, "numar">) =>
  `Răspunsul GP webpay despre plată nu ajunge pentru o hotărâre. Nu am schimbat nimic; verifică plata ${unde(p)}.`;
const V_CHEI_REFUZATE = "GP webpay a respins cheile salvate. Ca să nu mai trimitem cereri semnate cu ele, plățile prin BCR GP webpay se opresc "
  + "până scrii din nou cheia privată și parola ei în Integrări > BCR GP webpay.";
const V_CHEI_NEDESCHISE = "Cheia privată salvată nu se poate deschide cu parola ei, ori certificatul GP webpay salvat nu se poate citi, deci nu putem "
  + "întreba banca. Scrie din nou cheia privată, parola ei și certificatul în Integrări > BCR GP webpay, apoi salvează.";

const NEGASITA = "Plata nu a fost găsită la această comandă.";
const FARA_FORMULAR = "Clientul nu a primit pagina de plată, deci GP webpay nu știe de plata aceasta.";
const NEPORNITA = "Plata nu a pornit la GP webpay (formularul ei a fost respins ori nu a plecat), deci banca nu are ce spune despre ea.";
const PLATA_NECITITA = "Plata nu s-a putut citi. Încearcă din nou peste câteva momente.";
const CFG_NECITITA = "Nu am putut citi configurarea BCR GP webpay. Încearcă din nou peste câteva momente.";
const PREA_MULTE = "Ai cerut prea multe verificări la BCR GP webpay într-o oră. Plățile se verifică oricum singure, la câteva minute.";
const P_DECONECTAT = (p: Pick<RandPlata, "numar">) => "BCR GP webpay nu mai e conectat la magazin, deci nu putem verifica plata. Reconectează contul cu "
  + `care a pornit, din Integrări > BCR GP webpay, ori caut-o ${unde(p)}.`;
const P_ALTE_DATE = (p: Pick<RandPlata, "numar">) => "Plata a pornit cu alt număr de comerciant ori în alt mediu (test ori real) decât cele salvate acum, "
  + `deci nu o putem verifica. Caut-o în portalul GP webpay, la contul cu care a pornit, după Order number ${p.numar}.`;
const P_CHEI = "GP webpay a respins cheile salvate, deci nu mai trimitem nimic semnat cu ele până nu scrii din nou cheia privată și parola ei "
  + "în Integrări > BCR GP webpay.";
const P_FARA_SERVICIU = (p: Pick<RandPlata, "numar">) => "Serviciul web GP webpay nu e pornit pentru contul tău, deci Edinio nu poate întreba banca. "
  + `Caută plata ${unde(p)}. După ce banca pornește serviciul web, apasă „Verifică legătura” în Integrări > BCR GP webpay.`;
const P_CHEIE = "Cheia privată salvată nu se poate citi. Scrie-o din nou, cu parola ei, în Integrări > BCR GP webpay, apoi verifică plata.";

const R_ALTA_METODA = "Comanda nu a fost plătită prin BCR GP webpay.";
const R_DEJA_RAMBURSATA = "Comanda e deja marcată rambursată.";
const R_NEPLATITA = "Nu se poate rambursa o comandă care nu e plătită.";
const R_FARA_LEGATURA = "Comanda nu are legată nicio plată BCR GP webpay, deci rambursarea se face din portalul GP webpay.";
const R_NEGASITA = "Plata BCR GP webpay nu a fost găsită în Edinio; rambursarea se face din portalul GP webpay.";
const R_COMANDA_NECITITA = "Nu am putut citi comanda. Reîncearcă.";
const R_COMANDA_LIPSA = "Comanda nu există";
const R_PLATA_NECITITA = "Nu am putut citi plata BCR GP webpay. Reîncearcă.";
const R_CFG_NECITITA = "Nu am putut citi configurarea BCR GP webpay. Reîncearcă.";
const S_DECONECTAT = "BCR GP webpay nu mai e conectat la acest magazin. Rambursează plata din portalul GP webpay.";
const S_ALTE_DATE = "Plata a fost făcută cu alt număr de comerciant ori în alt mediu decât cele configurate acum. Rambursează-o din portalul GP webpay.";
const S_CHEI = "GP webpay a respins cheile salvate. Scrie-le din nou în Integrări > BCR GP webpay, apoi încearcă iar.";
const S_FARA_SERVICIU = "Serviciul web GP webpay nu e pornit pentru contul tău, deci rambursarea nu poate pleca din Edinio. Rambursează plata din portalul GP webpay.";
const S_CHEIE = "Cheia privată salvată nu se poate citi. Scrie-o din nou în Integrări > BCR GP webpay, apoi încearcă iar.";
const S_PREAUTORIZATA = "Plata e doar pre-autorizată: banii nu sunt încasați, deci nu se rambursează, ci se eliberează din portalul GP webpay "
  + "(anularea autorizării).";
const S_NEINCASATA = "Plata nu e încasată, deci nu e nimic de rambursat.";
const S_FARA_FORMULAR = "Clientul nu a primit pagina de plată, deci nu s-au luat bani pentru plata aceasta.";
const S_CONTESTAT = (p: Pick<RandPlata, "numar">) => "La pornire, GP webpay a spus că numărul acestei plăți fusese deja folosit, deci banii arătați "
  + `pentru el pot fi ai altei plăți. Verifică plata și, dacă e a acestei comenzi, rambursează-o din portal: ${referinta(p)}.`;
const S_IN_PARTE = (p: Pick<RandPlata, "numar">) => "GP webpay arată plata încasată ori rambursată doar în parte, fără să spună cât a rămas, deci nu "
  + `trimitem o rambursare din Edinio. Rambursează restul din portal: ${referinta(p)}.`;
const S_INTORSI_A_COMENZII = "Am întors 24,13 lei prin BCR GP webpay. Comanda se marchează rambursată.";
const S_INTORSI_ALTEIA = "Am întors 24,13 lei prin BCR GP webpay. Starea comenzii nu se schimbă: plata nu e cea care a încasat-o.";
const S_DEJA_A_COMENZII = "Banii acestei plăți au fost deja întorși. Comanda se marchează rambursată.";

const TITLU_OPRITE = "BCR GP webpay: plățile sunt oprite până scrii din nou cheile";
const TITLU_CHEI_NEDESCHISE = "BCR GP webpay: cheile salvate nu se pot folosi";
const TITLU_ANULATA = "Plată BCR GP webpay primită pentru o comandă anulată (#0123)";
const TITLU_SUMA = "Suma plătită prin BCR GP webpay diferă de comanda #0123";
const TITLU_DUBLA = "Comanda #0123 a fost plătită de două ori prin BCR GP webpay";
const TITLU_ALTFEL = "Plată BCR GP webpay primită pentru comanda #0123, deja marcată plătită";
const TITLU_PARTIALA = "Plata BCR GP webpay a comenzii #0123 e încasată ori rambursată doar în parte";
const TITLU_RAMBURSATA = "Comanda #0123 a fost rambursata";

/* ─── GPE de proba, cu memorie ────────────────────────────────────────────── */

type ContLaGpe = { state: string; status: string; primite: string[]; intoarse: number[] };
let laGpe: Map<string, ContLaGpe>;

/**
 * GPE tine minte platile date, incasate (`CAPTURED`): le arata la intrebare cu starea de acum si executa pe loc o
 * rambursare ceruta (acelasi `messageId` a doua oara: PRCODE 80). Despre o plata pe care n-o tine minte, orice cerere
 * e o greseala a probei.
 */
function gpeCuPlatile(...deTinut: Array<Pick<RandPlata, "numar">>): void {
  for (const p of deTinut) laGpe.set(String(p.numar), { state: "8", status: "CAPTURED", primite: [], intoarse: [] });
  lume.peGpe = (a) => {
    const g = laGpe.get(a.numar);
    if (!g) return neasteptat(a);
    if (a.operatie === "getPaymentStatus") return stareLaGpe(g.state, g.status)(a);
    if (a.operatie === "processRefund") {
      if (g.primite.includes(a.messageId)) return eroareLaGpe(80, 0, "Duplicate MessageId")(a);
      g.primite.push(a.messageId);
      g.intoarse.push(Number(a.suma));
      Object.assign(g, { state: "11", status: "REFUNDED" });
      return stareLaGpe(g.state, g.status)(a);
    }
    return neasteptat(a);
  };
}

/* ─── Chemarile probate ──────────────────────────────────────────────────── */

const verifica = (idPlata: string, alt: { businessId?: string; orderId?: string } = {}) =>
  verificaPlataGpDinPanou(lume.baza as never, { businessId: alt.businessId ?? MAGAZIN, orderId: alt.orderId ?? COMANDA, idPlata });
const ramburseaza = (idPlata?: string, alt: { businessId?: string; orderId?: string } = {}) =>
  ramburseazaDinPanouGp(lume.baza as never, {
    businessId: alt.businessId ?? MAGAZIN, orderId: alt.orderId ?? COMANDA, ...(idPlata === undefined ? {} : { idPlata }),
  });
const caseta = async (magazin = MAGAZIN, comandaId = COMANDA) => {
  const r = await platileGpPentruPanou(lume.baza as never, magazin, comandaId);
  if ("error" in r) throw new Error(r.error);
  return r.plati;
};
const brut = () => lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.gpwebpay_config ?? null;
const schimbaConfigul = (cfg: Rand | null) => lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { gpwebpay_config: cfg });
const schimbaComanda = (cu: Rand) => lume.baza.schimba("orders", (r) => r.id === COMANDA, cu);
const cereri = () => lume.apeluri.filter((a) => a.operatie === "processRefund");
const registru = () => lume.baza.randuri("operatii_externe");
const folositeDinPlafon = () => lume.limite.get(CHEIE_PLAFON) ?? 0;

/** O plata facuta la GPE si legata de comanda prin „Verifică la bancă”; GPE o tine minte. */
async function plataIncasata(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const p = await plataTrimisa(extra);
  gpeCuPlatile(p);
  assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_PLATITA, cheiOprite: false });
  assert.equal(comanda().gpwebpay_order_id, p.id);
  lume.apeluri = [];
  return proaspata(p);
}

/** A doua plata incasata pe o comanda deja platita: ramane nelegata („in plus” ori „platita altfel”). */
async function plataNelegata(): Promise<RandPlata> {
  const p = await plataTrimisa();
  gpeCuPlatile(p);
  assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, cheiOprite: false });
  lume.apeluri = [];
  return proaspata(p);
}

/** O alta comanda a aceluiasi magazin, cu o plata trimisa. */
async function plataAlteiComenzi(): Promise<RandPlata> {
  await lume.baza.from("orders").insert({
    id: ALTA_COMANDA, business_id: MAGAZIN, order_number: "#0124", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "gpwebpay", gpwebpay_order_id: null, updated_at: null,
  });
  return plataTrimisa({ order_id: ALTA_COMANDA, order_number: "#0124" });
}

beforeEach(() => {
  lumeNoua();
  laGpe = new Map();
});
afterEach(async () => { await inchideLumea(); });

// ════════════════════════════════════════════════════════════════════════════

describe("„Verifică la bancă”: intrebarea si urmarile ei", () => {
  test("✅ plata incasata pe o comanda in regula: comanda se marcheaza platita, cu id-ul platii, iar omul afla", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("8", "CAPTURED");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_PLATITA, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["paid", p.id]);
    assert.deepEqual([proaspata(p).stare, proaspata(p).status_banca, proaspata(p).intors_bani], ["platita", "CAPTURED", 0]);
    /* O singura intrebare, despre plata asta, la gazda mediului ei, cu numarul de comerciant salvat. */
    assert.equal(lume.apeluri.length, 1);
    const [a] = lume.apeluri;
    assert.deepEqual([a.operatie, a.adresa, a.numar, a.merchantNumber], ["getPaymentStatus", ADRESA_TEST, String(p.numar), MERCHANT]);
    /* Plafonul ADEVARAT: cheia magazinului, fereastra de o ora. */
    assert.equal(folositeDinPlafon(), 1);
    assert.equal(lume.ferestre.get(CHEIE_PLAFON), 3600);
    assert.deepEqual(urme(), []);
  });

  test("a doua apasare pe aceeasi plata nu mai spune „a fost marcata”: e deja plata comenzii", async () => {
    seminte();
    const p = await plataIncasata();
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_A_COMENZII, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["paid", p.id]);
  });

  test("plata inca nefacuta (GPE n-o stie ori clientul e pe pagina) ori clientul la 3-D Secure: comanda nu se atinge", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = eroareLaGpe(15);
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NEPLATITA, cheiOprite: false });
    assert.equal(proaspata(p).stare, "trimisa", "o plata a carei pagina mai traieste nu se inchide de aici");
    lume.peGpe = stareLaGpe("1", "PENDING_AUTHORIZATION");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NEPLATITA, cheiOprite: false });
    assert.equal(proaspata(p).stare, "trimisa");
    lume.peGpe = stareLaGpe("2", "PENDING_AUTHORIZATION");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_IN_CURS, cheiOprite: false });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["unpaid", null]);
  });

  test("plata refuzata: comanda ramane neplatita si NU se anuleaza; caseta spune motivul bancii", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("13", "UNPAID");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_RESPINSA, cheiOprite: false });
    assert.deepEqual([proaspata(p).stare, proaspata(p).cod_refuz], ["respinsa", "UNPAID_13"]);
    assert.deepEqual([comanda().payment_status, comanda().status], ["unpaid", "pending"]);
    const [c] = await caseta();
    assert.deepEqual([c.eticheta, c.detaliu], ["Respinsă", "refuzată (autentificarea ori autorizarea nu a reușit) (UNPAID, state 13)"]);
  });

  test("pagina bancii a murit fara plata: plata se inchide neterminata, comanda nu se atinge", async () => {
    seminte();
    const p = await plataTrimisa({ created_at: peste(-61 * MIN), trimisa_la: peste(-60 * MIN) });
    lume.peGpe = stareLaGpe("1", "PENDING_AUTHORIZATION");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NETERMINATA, cheiOprite: false });
    assert.deepEqual([proaspata(p).stare, proaspata(p).motiv], ["expirata", "Pagina de plată a expirat fără ca plata să fie făcută."]);
    assert.deepEqual([comanda().payment_status, comanda().status], ["unpaid", "pending"]);
  });

  test("pre-autorizarea: banii blocati nu platesc comanda; caseta spune s-o incaseze din portal", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("4", "PENDING_CAPTURE");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_BLOCATI, cheiOprite: false });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["unpaid", null]);
    const [c] = await caseta();
    assert.deepEqual([c.eticheta, c.deIncasat, c.poateRambursa], ["Pre-autorizată, de încasat", true, false]);
  });

  test("⚠⚠ comanda ANULATA cu plata incasata: nu se marcheaza platita; omul e trimis la caseta si afla si din clopotel", async () => {
    seminte({ status: "cancelled" });
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("8", "CAPTURED");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, comanda().status, comanda().gpwebpay_order_id], ["unpaid", "cancelled", null]);
    assert.equal(proaspata(p).stare, "platita");
    assert.deepEqual(titluri(), [TITLU_ANULATA]);
    /* Caseta, recitita, spune de ce si ce are de facut. */
    const [c] = await caseta();
    assert.deepEqual([c.nelegata, c.aComenzii, c.poateRambursa], [true, false, true]);
    assert.match(c.indrumare ?? "", /^Comanda e anulată, deci nu a fost marcată plătită\./);
  });

  test("⚠⚠ comanda modificata dupa pornirea platii (alt total): comanda NU se marcheaza platita", async () => {
    seminte({ total: 30 });
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("8", "CAPTURED");
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_NELEGATA, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["unpaid", null]);
    assert.deepEqual(titluri(), [TITLU_SUMA]);
    const [c] = await caseta();
    assert.match(c.indrumare ?? "", /^Plata e de 24,13 lei, iar comanda are acum 30 lei/);
  });

  test("⚠⚠ banii intorsi din portal se afla la apasare: comanda platita prin plata asta trece la „rambursata”", async () => {
    seminte();
    const p = await plataIncasata();
    Object.assign(laGpe.get(String(p.numar))!, { state: "11", status: "REFUNDED" });
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_INTORSI_ACUM, cheiOprite: false });
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.ok(titluri().includes(TITLU_RAMBURSATA));
    /* A doua apasare nu mai e o veste. */
    const vesti = notificari().length;
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_INTORSI_STIUT, cheiOprite: false });
    assert.equal(notificari().length, vesti);
    const [c] = await caseta();
    assert.deepEqual([c.intoarsaIntegral, c.poateVerifica, c.poateRambursa], [true, false, false]);
  });

  test("⚠ „in parte” (PARTIAL_PAYMENT): comanda ramane platita, omul afla, iar caseta nu mai da rambursarea", async () => {
    seminte();
    const p = await plataIncasata();
    Object.assign(laGpe.get(String(p.numar))!, { state: "8", status: "PARTIAL_PAYMENT" });
    assert.deepEqual(await verifica(p.id), { success: true, mesaj: V_PARTE_ACUM, cheiOprite: false });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), [TITLU_PARTIALA]);
    const [c] = await caseta();
    assert.deepEqual([c.partiala, c.aComenzii, c.poateRambursa, c.intorsBani], [true, true, false, null]);
  });

  test("⚠ GPE nu raspunde: nimic nu se schimba, nimic nu se trage ca o concluzie si nu se intreaba a doua oara", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = taceGpe();
    assert.deepEqual(await verifica(p.id), { success: false, error: V_TACERE, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, proaspata(p).stare], ["unpaid", "trimisa"]);
    assert.deepEqual(notificari(), []);
    assert.equal(lume.apeluri.length, 1, "o tacere nu se incearca a doua oara in aceeasi apasare");
  });

  test("GPE raspunde, semnat, cu o eroare tehnica: nimic nu se schimba, iar omul afla ce a spus GPE", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = eroareLaGpe(1000);
    assert.deepEqual(await verifica(p.id), { success: false, error: V_EROARE_TEHNICA, cheiOprite: false });
    assert.deepEqual([comanda().payment_status, proaspata(p).stare], ["unpaid", "trimisa"]);
    assert.ok(!cfgInBaza().chei_refuzate_la, "o eroare tehnica nu opreste platile");
    assert.deepEqual(notificari(), []);
  });

  test("GPE nu mai cunoaste o plata despre care ne-a mai raspuns: nimic nu se schimba, iar omul e trimis in portal", async () => {
    seminte();
    const p = await plataTrimisa({ stare: "in_curs", status_banca: "PENDING_AUTHORIZATION" });
    lume.peGpe = eroareLaGpe(15);
    assert.deepEqual(await verifica(p.id), { success: false, error: V_NELAMURITA(p), cheiOprite: false });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ CHEILE RESPINSE la apasare: platile magazinului se opresc, comerciantul afla o data, iar a doua apasare nu mai trimite nimic", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = eroareLaGpe(31);
    assert.deepEqual(await verifica(p.id), { success: false, error: V_CHEI_REFUZATE, cheiOprite: true });
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.equal(gpwebpayGata(brut()), false, "metoda nu se mai ofera clientilor");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(lume.apeluri.length, 1);

    lume.peGpe = neasteptat;
    assert.deepEqual(await verifica(p.id), { success: false, error: P_CHEI, cheiOprite: false });
    assert.equal(lume.apeluri.length, 1, "cheile respinse nu au mai plecat");
    assert.deepEqual(titluri(), [TITLU_OPRITE]);
    assert.equal(folositeDinPlafon(), 1, "o cerere oprita nu consuma din plafon");
    /* Caseta nu mai arata butonul si spune de ce. */
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /^Edinio nu mai poate verifica plata: GP webpay a respins cheile salvate\./);
  });

  test("⚠ serviciul web oprit chiar acum (PRCODE 25): omul afla unde cauta plata; apoi nu se mai intreaba degeaba", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = eroareLaGpe(25);
    assert.deepEqual(await verifica(p.id), { success: false, error: P_FARA_SERVICIU(p), cheiOprite: false });
    assert.equal(cfgInBaza().serviciu_web, "nu");
    assert.ok(!cfgInBaza().chei_refuzate_la, "fara serviciu web, platile prin formular merg mai departe");
    assert.equal(lume.apeluri.length, 1);
    lume.peGpe = neasteptat;
    assert.deepEqual(await verifica(p.id), { success: false, error: P_FARA_SERVICIU(p), cheiOprite: false });
    assert.equal(lume.apeluri.length, 1);
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /^Serviciul web GP webpay nu e pornit pentru contul tău/);
  });

  test("⚠ cheia salvata nu se deschide cu parola ei: nicio cerere; omul afla ce sa scrie din nou, iar comerciantul si din clopotel", async () => {
    seminte({}, { parola_cheii: "Alta-parola-de-proba_2y" });
    const p = await plataTrimisa();
    lume.peGpe = neasteptat;
    assert.deepEqual(await verifica(p.id), { success: false, error: V_CHEI_NEDESCHISE, cheiOprite: false });
    assert.equal(lume.apeluri.length, 0);
    assert.deepEqual(titluri(), [TITLU_CHEI_NEDESCHISE]);
    assert.equal(urme("critical").length, 1);
    assert.equal(proaspata(p).stare, "trimisa");
  });
});

describe("„Verifică la bancă”: cand nu pleaca nimic la GPE", () => {
  test("⚠⚠ id-ul platii vine din browser: plata ALTEI comenzi ori a ALTUI magazin nu se intreaba si nu se atinge", async () => {
    seminte();
    const aAlteia = await plataAlteiComenzi();
    const aAltuia = await plataTrimisa({ business_id: ALT_MAGAZIN });
    lume.peGpe = neasteptat;
    for (const [id, alt] of [
      [aAlteia.id, {}],
      [aAltuia.id, {}],
      [aAlteia.id, { orderId: COMANDA }],
      [aAlteia.id, { businessId: ALT_MAGAZIN, orderId: ALTA_COMANDA }],
      ["00000000-0000-4000-8000-00000000ffff", {}],
    ] as const) {
      assert.deepEqual(await verifica(id, alt), { success: false, error: NEGASITA, cheiOprite: false }, `${id} ${JSON.stringify(alt)}`);
    }
    /*
     * Celalalt magazin, despre plata LUI: se cauta, iar configurarea citita e a LUI (n-are BCR GP webpay), nu a
     * magazinului nostru. Nicio cerere semnata cu cheile noastre pentru plata altuia.
     */
    assert.deepEqual(await verifica(aAltuia.id, { businessId: ALT_MAGAZIN }), { success: false, error: P_DECONECTAT(aAltuia), cheiOprite: false });
    /* Un id fara forma de uuid nu ajunge la baza: in Postgres ar fi o eroare („nu s-a putut citi”), nu „nu exista”. */
    const citiriInainte = lume.baza.jurnal.length;
    for (const id of ["", "nu-e-un-id", `${aAlteia.id}x`, "' or 1=1 --"]) {
      assert.deepEqual(await verifica(id), { success: false, error: NEGASITA, cheiOprite: false }, id);
    }
    assert.equal(lume.baza.jurnal.length, citiriInainte, "un id fara forma de uuid a ajuns la baza");
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
    assert.deepEqual(lume.baza.randuri("orders").map((o) => o.payment_status), ["unpaid", "unpaid"]);

    /* Paza nu le opreste pe toate: plata celeilalte comenzi, intrebata prin comanda ei, pleaca. */
    lume.peGpe = stareLaGpe("1", "PENDING_AUTHORIZATION");
    assert.deepEqual(await verifica(aAlteia.id, { orderId: ALTA_COMANDA }), { success: true, mesaj: V_NEPLATITA, cheiOprite: false });
    assert.deepEqual(lume.apeluri.map((a) => a.numar), [String(aAlteia.numar)]);
  });

  test("plata al carei formular nu l-a primit clientul, ori respinsa la pornire: GPE n-are ce spune", async () => {
    seminte();
    const creata = await plataTrimisa({ stare: "creata", trimisa_la: null });
    const nepornita = await plataTrimisa({ stare: "eroare", cod_refuz: "GP_31_0", motiv: "x" });
    lume.peGpe = neasteptat;
    assert.deepEqual(await verifica(creata.id), { success: false, error: FARA_FORMULAR, cheiOprite: false });
    assert.deepEqual(await verifica(nepornita.id), { success: false, error: NEPORNITA, cheiOprite: false });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("⚠ plata pornita cu ALT numar de comerciant ori in ALT mediu, ori magazin deconectat: nu se semneaza pentru alt cont", async () => {
    seminte();
    const aAltuiCont = await plataTrimisa({ merchant_number: ALT_MERCHANT });
    const reala = await plataTrimisa({ mediu: "live" });
    for (const p of [aAltuiCont, reala]) assert.deepEqual(await verifica(p.id), { success: false, error: P_ALTE_DATE(p), cheiOprite: false });
    /* Magazin deconectat: omului i se spune sa reconecteze contul, nu ca „numarul salvat acum” ar fi altul. */
    const p = await plataTrimisa();
    for (const cfg of [null, { ...CFG_BRUT, merchant_number: "" }]) {
      schimbaConfigul(cfg);
      for (const plata of [p, aAltuiCont, reala]) {
        assert.deepEqual(await verifica(plata.id), { success: false, error: P_DECONECTAT(plata), cheiOprite: false }, JSON.stringify(cfg));
      }
    }
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("⚠ chei respinse mai demult, serviciu web oprit ori cheie necitita: nu pleaca nimic, iar omul afla ce are de facut", async () => {
    seminte({}, { chei_refuzate_la: REFUZ_DEMULT });
    const p = await plataTrimisa();
    lume.peGpe = neasteptat;
    assert.deepEqual(await verifica(p.id), { success: false, error: P_CHEI, cheiOprite: false });
    schimbaConfigul({ ...CFG_BRUT, serviciu_web: "nu" });
    assert.deepEqual(await verifica(p.id), { success: false, error: P_FARA_SERVICIU(p), cheiOprite: false });
    schimbaConfigul({ ...CFG_BRUT, cheie_privata: NECITITA });
    assert.deepEqual(await verifica(p.id), { success: false, error: P_CHEIE, cheiOprite: false });
    schimbaConfigul({ ...CFG_BRUT, parola_cheii: NECITITA });
    assert.deepEqual(await verifica(p.id), { success: false, error: P_CHEIE, cheiOprite: false });
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /^Edinio nu mai poate verifica plata: cheia privată salvată nu se mai poate citi\./);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(folositeDinPlafon(), 0);
  });

  test("baza nu raspunde (plata ori configurarea): nu pleaca nimic", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = neasteptat;
    lume.baza.cade("gpwebpay_plati", "select");
    assert.deepEqual(await verifica(p.id), { success: false, error: PLATA_NECITITA, cheiOprite: false });
    lume.baza.cade("store_settings", "select");
    assert.deepEqual(await verifica(p.id), { success: false, error: CFG_NECITITA, cheiOprite: false });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ plafonul: 60 de verificari pe ora pe magazin; peste el nu pleaca nimic, iar omul afla ca platile se verifica oricum singure", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("1", "PENDING_AUTHORIZATION");
    lume.limite.set(CHEIE_PLAFON, VERIFICARI_PLATA_GPWEBPAY_PE_ORA - 1);
    assert.equal((await verifica(p.id)).success, true, "a 60-a trece");
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(await verifica(p.id), { success: false, error: PREA_MULTE, cheiOprite: false });
    assert.equal(lume.apeluri.length, 1, "a 61-a nu a plecat la GPE");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(VERIFICARI_PLATA_GPWEBPAY_PE_ORA, 60);
  });

  test("plafonul e al magazinului; daca plafoanele nu raspund, butonul merge (cronul oricum intreaba)", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = stareLaGpe("1", "PENDING_AUTHORIZATION");
    lume.limite.set(`gpwebpay-panou:${ALT_MAGAZIN}`, 10_000);
    assert.equal((await verifica(p.id)).success, true);
    lume.limiteleCad = true;
    assert.equal((await verifica(p.id)).success, true);
    assert.equal(lume.apeluri.length, 2);
  });

  test("un plafon dat ia locul celui din baza, cu aceeasi cheie si aceeasi masura", async () => {
    seminte();
    const p = await plataTrimisa();
    lume.peGpe = neasteptat;
    const cerute: Array<[string, number, number]> = [];
    const r = await verificaPlataGpDinPanou(lume.baza as never, { businessId: MAGAZIN, orderId: COMANDA, idPlata: p.id }, {
      limita: async (cheie, limita, fereastra) => { cerute.push([cheie, limita, fereastra]); return { permis: false }; },
    });
    assert.deepEqual(r, { success: false, error: PREA_MULTE, cheiOprite: false });
    assert.deepEqual(cerute, [[CHEIE_PLAFON, 60, 3600]]);
    assert.equal(lume.limite.size, 0);
    assert.equal(lume.apeluri.length, 0);
  });
});

describe("caseta platii: ce coboara in pagina", () => {
  test("platile comenzii, cele mai noi intai; fara nimic din configurare", async () => {
    seminte();
    const veche = await plataTrimisa({ created_at: peste(-60 * MIN), stare: "expirata" });
    const noua = await plataTrimisa({ created_at: peste(-2 * MIN) });
    const r = await platileGpPentruPanou(lume.baza as never, MAGAZIN, COMANDA);
    assert.ok("plati" in r);
    if (!("plati" in r)) return;
    assert.deepEqual(r.plati.map((p) => p.id), [noua.id, veche.id]);
    const text = JSON.stringify(r);
    for (const secret of [PAROLA_CHEII, "versiunea-1", "PRIVATE KEY", "CERTIFICATE", MERCHANT]) {
      assert.ok(!text.includes(secret), `caseta poarta ceva din configurare (${secret.slice(0, 12)})`);
    }
    assert.equal(r.plati[0].poateVerifica, true);
    assert.equal(r.plati[0].numar, String(noua.numar));
    assert.equal(lume.apeluri.length, 0, "caseta nu intreaba GPE");
  });

  test("⚠ numai platile ACESTEI comenzi a ACESTUI magazin", async () => {
    seminte();
    const aMea = await plataTrimisa();
    await plataAlteiComenzi();
    await plataTrimisa({ business_id: ALT_MAGAZIN });
    assert.deepEqual((await caseta()).map((p) => p.id), [aMea.id]);
    assert.deepEqual(await caseta(ALT_MAGAZIN, ALTA_COMANDA), []);
  });

  test("caseta arata cele mai noi 20 de plati ale comenzii (o comanda cu multe incercari nu umple pagina)", async () => {
    seminte();
    const toate: RandPlata[] = [];
    for (let i = 0; i < 21; i++) toate.push(await plataTrimisa({ created_at: peste(-(i + 2) * MIN), stare: "expirata" }));
    assert.deepEqual((await caseta()).map((p) => p.id), toate.slice(0, 20).map((p) => p.id));
  });

  test("⚠ butonul apare numai cand GPE se poate intreba: alt cont, chei respinse ori magazin deconectat il ascund", async () => {
    seminte();
    const buna = await plataTrimisa();
    const altCont = await plataTrimisa({ merchant_number: ALT_MERCHANT });
    const pe = async () => Object.fromEntries((await caseta()).map((p) => [p.id, p.poateVerifica]));
    assert.deepEqual(await pe(), { [buna.id]: true, [altCont.id]: false });
    const aAltuiCont = (await caseta()).find((p) => p.id === altCont.id)!;
    assert.match(aAltuiCont.indrumare ?? "", /^Edinio nu mai poate verifica plata: plata a pornit cu alt număr de comerciant ori în alt mediu/);

    schimbaConfigul({ ...CFG_BRUT, chei_refuzate_la: REFUZ_DEMULT });
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    assert.match((await caseta()).find((p) => p.id === buna.id)!.indrumare ?? "", /GP webpay a respins cheile salvate/);

    schimbaConfigul(null);
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    /* Deconectat: amandoua platile spun acelasi lucru, „nu mai e conectat”, nu „alt numar decat cel salvat acum”. */
    for (const plata of await caseta()) {
      assert.match(plata.indrumare ?? "", /^Edinio nu mai poate verifica plata: BCR GP webpay nu mai e conectat la magazin\./, plata.id);
      assert.ok(!/alt număr|a respins/.test(plata.indrumare ?? ""), plata.id);
    }
  });

  test("baza cazuta: caseta spune ca nu a putut citi, nu arata o lista goala ori un buton ghicit", async () => {
    seminte();
    await plataTrimisa();
    for (const tabel of ["gpwebpay_plati", "orders", "store_settings"]) {
      lume.baza.cade(tabel, "select");
      assert.deepEqual(await platileGpPentruPanou(lume.baza as never, MAGAZIN, COMANDA), { error: "Nu am putut citi plățile BCR GP webpay." }, tabel);
    }
  });

  test("starea comenzii intra in regula casetei: pe o comanda platita prin ALTA plata, plata incasata e „in plus”", async () => {
    seminte();
    const a = await plataIncasata();
    const b = await plataNelegata();
    assert.deepEqual(titluri(), [TITLU_DUBLA]);
    const c = Object.fromEntries((await caseta()).map((p) => [p.id, p]));
    assert.deepEqual([c[a.id].aComenzii, c[a.id].poateRambursa], [true, false], "plata comenzii se rambureaza din caseta „Plată”");
    assert.deepEqual([c[b.id].inPlus, c[b.id].eticheta, c[b.id].poateRambursa], [true, "Plată în plus", true]);
  });

  test("⚠ o rambursare ramasa fara raspuns se numara in caseta si ascunde butonul pana se lamureste", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payment_method: "cash_on_delivery" });
    const id = `ednR1x${"0".repeat(32)}`;
    const ceruta = { la: peste(-MIN), fel: "rambursare_ceruta", id, suma_bani: 2413 };
    const p = await plataTrimisa({ stare: "platita", status_banca: "CAPTURED", intors_bani: 0, istoric: [ceruta] });
    let [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [1, false]);
    await lume.baza.from("gpwebpay_plati").update({ istoric: [ceruta, { la: peste(0), fel: "rambursare_nesigura", id, cod: "RETEA" }] }).eq("id", p.id);
    [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [1, false], "„nesigura” nu e un raspuns");
    await lume.baza.from("gpwebpay_plati").update({ istoric: [ceruta, { la: peste(0), fel: "rambursare_refuzata", id, cod: "GP_18_0" }] }).eq("id", p.id);
    [c] = await caseta();
    assert.deepEqual([c.rambursariFaraRaspuns, c.poateRambursa], [0, true]);
  });
});

describe("rambursarea din pagina comenzii", () => {
  test("✅ caseta „Plată” (fara id): plata comenzii se intoarce toata, sub registru, iar comanda trece la „rambursata”", async () => {
    seminte();
    const p = await plataIncasata();
    assert.deepEqual(await ramburseaza(), { success: true, mesaj: S_INTORSI_A_COMENZII, sumaBani: 2413, deja: false });
    assert.deepEqual(lume.apeluri.map((a) => a.operatie), ["getPaymentStatus", "processRefund", "getPaymentStatus"]);
    const [c] = cereri();
    assert.deepEqual([c.numar, c.suma, c.messageId, c.merchantNumber], [String(p.numar), "2413", messageIdRambursariiGp(p.id, 1), MERCHANT]);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.deepEqual(registru().map((r) => [r.fel, r.furnizor, r.stare]), [["rambursare", "gpwebpay", "reusit"]]);
    assert.ok(titluri().includes(TITLU_RAMBURSATA));
    assert.deepEqual(laGpe.get(String(p.numar))!.intoarse, [2413]);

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
    /* Apasata iar, cu id: GPE e intrebat, nu mai e nimic de intors, nu pleaca nicio rambursare. */
    lume.apeluri = [];
    assert.deepEqual(await ramburseaza(p.id), { success: true, mesaj: S_DEJA_A_COMENZII, sumaBani: 0, deja: true });
    assert.deepEqual(lume.apeluri.map((a) => a.operatie), ["getPaymentStatus"]);
    assert.equal(registru().length, 1);
    assert.deepEqual(laGpe.get(String(p.numar))!.intoarse, [2413]);
  });

  test("✅ plata in plus (cu id): se intoarce ea, iar comanda ramane platita prin plata ei", async () => {
    seminte();
    const a = await plataIncasata();
    const b = await plataNelegata();
    assert.deepEqual(await ramburseaza(b.id), { success: true, mesaj: S_INTORSI_ALTEIA, sumaBani: 2413, deja: false });
    assert.deepEqual(cereri().map((c) => c.numar), [String(b.numar)]);
    assert.deepEqual([comanda().payment_status, comanda().gpwebpay_order_id], ["paid", a.id]);
    assert.deepEqual([proaspata(a).intors_bani, proaspata(b).intors_bani], [0, 2413]);
    assert.deepEqual(laGpe.get(String(a.numar))!.intoarse, [], "plata comenzii nu s-a atins");
    const c = (await caseta()).find((x) => x.id === b.id)!;
    assert.deepEqual([c.intoarsaIntegral, c.poateRambursa], [true, false]);
  });

  test("plata incasata pe o comanda platita ALTFEL (ramburs): se poate intoarce din caseta, iar comanda nu se atinge", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payment_method: "cash_on_delivery" });
    const p = await plataNelegata();
    assert.deepEqual(titluri(), [TITLU_ALTFEL]);
    assert.deepEqual(await ramburseaza(p.id), { success: true, mesaj: S_INTORSI_ALTEIA, sumaBani: 2413, deja: false });
    assert.deepEqual([comanda().payment_status, comanda().payment_method, comanda().gpwebpay_order_id], ["paid", "cash_on_delivery", null]);
    /* Fara id, caseta „Plată” a unei comenzi platite altfel nu rambureaza nimic prin BCR GP webpay. */
    lume.apeluri = [];
    assert.deepEqual(await ramburseaza(), { success: false, error: R_ALTA_METODA });
    assert.equal(lume.apeluri.length, 0);
  });

  test("⚠ caseta „Plată” (fara id): ce o opreste inainte de orice cerere, cu motivul pe intelesul omului", async () => {
    seminte();
    const p = await plataTrimisa();
    const aAlteia = await plataAlteiComenzi();
    lume.peGpe = neasteptat;
    const cazuri: Array<[Rand, string]> = [
      [{ payment_method: "payu", payment_status: "paid", gpwebpay_order_id: p.id }, R_ALTA_METODA],
      [{ payment_method: "gpwebpay", payment_status: "refunded", gpwebpay_order_id: p.id }, R_DEJA_RAMBURSATA],
      [{ payment_status: "unpaid", gpwebpay_order_id: null }, R_NEPLATITA],
      [{ payment_status: "unpaid", gpwebpay_order_id: p.id }, R_NEPLATITA],
      [{ payment_status: "paid", gpwebpay_order_id: null }, R_FARA_LEGATURA],
      [{ payment_status: "paid", gpwebpay_order_id: "   " }, R_FARA_LEGATURA],
      [{ payment_status: "paid", gpwebpay_order_id: "nu-e-un-id" }, R_NEGASITA],
      [{ payment_status: "paid", gpwebpay_order_id: ` ${p.id}` }, R_NEGASITA],
      [{ payment_status: "paid", gpwebpay_order_id: aAlteia.id }, R_NEGASITA],
      [{ payment_status: "paid", gpwebpay_order_id: "00000000-0000-4000-8000-00000000ffff" }, R_NEGASITA],
    ];
    for (const [schimbare, error] of cazuri) {
      schimbaComanda({ payment_method: "gpwebpay", ...schimbare });
      assert.deepEqual(await ramburseaza(), { success: false, error }, JSON.stringify(schimbare));
    }
    /* Legata de o plata a ei care nu a luat bani: nici atunci nu pleaca nimic. */
    schimbaComanda({ payment_method: "gpwebpay", payment_status: "paid", gpwebpay_order_id: p.id });
    assert.deepEqual(await ramburseaza(), { success: false, error: S_NEINCASATA });
    assert.equal(lume.apeluri.length, 0);
    assert.equal(registru().length, 0);
  });

  test("⚠⚠ cu id: plata ALTEI comenzi ori a ALTUI magazin nu se rambureaza; nici una pre-autorizata, neincasata, nepornita ori contestata", async () => {
    seminte({ payment_status: "paid", status: "confirmed" });
    const aAlteia = await plataAlteiComenzi();
    const aAltuia = await plataTrimisa({ business_id: ALT_MAGAZIN, stare: "platita", status_banca: "CAPTURED" });
    const blocata = await plataTrimisa({ stare: "preautorizata", status_banca: "PENDING_CAPTURE" });
    const neincasata = await plataTrimisa();
    const nepornita = await plataTrimisa({ stare: "creata", trimisa_la: null });
    const contestata = await plataTrimisa({ stare: "platita", status_banca: "CAPTURED", numar_contestat: true });
    lume.peGpe = neasteptat;
    const cazuri: Array<[string, string]> = [
      [aAlteia.id, R_NEGASITA],
      [aAltuia.id, R_NEGASITA],
      ["00000000-0000-4000-8000-00000000ffff", R_NEGASITA],
      [blocata.id, S_PREAUTORIZATA],
      [neincasata.id, S_NEINCASATA],
      [nepornita.id, S_FARA_FORMULAR],
      [contestata.id, S_CONTESTAT(contestata)],
    ];
    for (const [id, error] of cazuri) assert.deepEqual(await ramburseaza(id), { success: false, error }, id);
    /* Un id fara forma de uuid nu ajunge la tabelul platilor (in Postgres ar fi o eroare, nu „nu exista”). */
    const citiriPlati = () => lume.baza.jurnal.filter((j) => j.tabel === "gpwebpay_plati").length;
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

  test("⚠ plata incasata „in parte” (aflat abia la intrebarea dinaintea rambursarii): nu pleaca nicio rambursare", async () => {
    seminte();
    const p = await plataIncasata();
    Object.assign(laGpe.get(String(p.numar))!, { state: "8", status: "PARTIAL_PAYMENT" });
    assert.deepEqual(await ramburseaza(), { success: false, error: S_IN_PARTE(p) });
    assert.deepEqual(lume.apeluri.map((a) => a.operatie), ["getPaymentStatus"]);
    assert.deepEqual([comanda().payment_status, proaspata(p).intors_bani], ["paid", null]);
    assert.equal(registru().length, 0);
  });

  test("⚠ magazin deconectat, alt cont, chei respinse, serviciu web oprit ori cheie necitita: nicio cerere, iar omul afla de unde intoarce banii", async () => {
    seminte();
    await plataIncasata();
    lume.peGpe = neasteptat;
    const cazuri: Array<[Rand | null, string]> = [
      [null, S_DECONECTAT],
      [{ ...CFG_BRUT, merchant_number: "" }, S_DECONECTAT],
      [{ ...CFG_BRUT, merchant_number: ALT_MERCHANT }, S_ALTE_DATE],
      [{ ...CFG_BRUT, sandbox: false }, S_ALTE_DATE],
      [{ ...CFG_BRUT, chei_refuzate_la: REFUZ_DEMULT }, S_CHEI],
      [{ ...CFG_BRUT, serviciu_web: "nu" }, S_FARA_SERVICIU],
      [{ ...CFG_BRUT, cheie_privata: NECITITA }, S_CHEIE],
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
    lume.peGpe = neasteptat;
    for (const [tabel, error] of [
      ["orders", R_COMANDA_NECITITA],
      ["gpwebpay_plati", R_PLATA_NECITITA],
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
    assert.equal(await platiInDrumGp(lume.baza as never, MAGAZIN), 0);
    await plataTrimisa({ stare: "trimisa" });
    await plataTrimisa({ stare: "in_curs" });
    await plataTrimisa({ stare: "preautorizata", status_banca: "PENDING_CAPTURE", created_at: peste(-10 * ZI) });
    await plataTrimisa({ stare: "creata", trimisa_la: null });
    /* Nu se numara: inchise, incasate, prea vechi, ale altui magazin. */
    await plataTrimisa({ stare: "platita", status_banca: "CAPTURED" });
    await plataTrimisa({ stare: "respinsa" });
    await plataTrimisa({ stare: "expirata" });
    await plataTrimisa({ stare: "eroare", motiv: "x" });
    await plataTrimisa({ stare: "preautorizata", status_banca: "PENDING_CAPTURE", created_at: peste(-16 * ZI) });
    await plataTrimisa({ stare: "trimisa", business_id: ALT_MAGAZIN });
    assert.equal(await platiInDrumGp(lume.baza as never, MAGAZIN), 4);
    assert.equal(await platiInDrumGp(lume.baza as never, ALT_MAGAZIN), 1);
  });

  test("⚠ daca nu se pot numara, raspunsul e „nu stiu” (`null`), nu zero", async () => {
    seminte();
    await plataTrimisa();
    lume.baza.cade("gpwebpay_plati", "select");
    assert.equal(await platiInDrumGp(lume.baza as never, MAGAZIN), null);
  });

  test("intrebarea de dinaintea deconectarii spune cate plati sunt si ce pierde omul", () => {
    const una = intrebareaDeconectariiGp(1);
    assert.match(una, /^O plată BCR GP webpay e încă în drum /);
    assert.match(una, /Edinio nu mai află dacă plata a fost făcută/);
    const trei = intrebareaDeconectariiGp(3);
    assert.match(trei, /^3 plăți BCR GP webpay sunt încă în drum /);
    assert.match(trei, /Edinio nu mai află dacă plățile au fost făcute/);
    /* Numarul se acorda pana la capat: o plata („verific-o”), mai multe („verifică-le”). */
    assert.match(una, /: verific-o în portalul GP webpay și, dacă e încasată, marchează comanda plătită de mână\.$/);
    assert.ok(!una.includes("verifică-le") && !una.includes("comenzile"));
    assert.match(trei, /: verifică-le în portalul GP webpay și marchează de mână comenzile plătite\.$/);
    for (const t of [una, trei]) {
      assert.match(t, /întrebând banca, cu cheile pe care le ștergi acum, ori din răspunsul semnat adus de client/);
      assert.match(t, /ori banii sunt blocați și așteaptă încasarea/);
      assert.ok(!t.includes(String.fromCharCode(0x2014)));
    }
  });
});
