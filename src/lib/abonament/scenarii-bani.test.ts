import test from "node:test";
import assert from "node:assert/strict";

import type { PlataVerificata } from "@/lib/edinio-marketing/verdict-plata";
import type { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import { abonamentul, bazaAbonamente, client, contNou, magazinNou } from "./baza-de-proba";
import { clientulStripeAlPlatii } from "./client-stripe";
import { metadateleMagazinului, seAnuleazaLaSchimbare } from "./eveniment";
import {
  laAbonamentAnulat, laAbonamentNou, laFacturaPlatita, laPlataEsuata,
  type AbonamentStripeVazut, type CitesteAbonamentStripe,
} from "./evenimente-stripe";
import { abonamentulMagazinului, motivInactivMagazin } from "./magazin";
import { abonamentulPentruMagazinNou } from "./magazin-nou";

/*
 * SCENARIILE CU BANI ALE ABONAMENTULUI PE MAGAZIN (etapa E3 din docs/magazine-si-roluri/PLAN.md).
 *
 * Fiecare scenariu trimite, in ordinea in care le trimite Stripe, aceleasi patru feluri de evenimente pe care le
 * primeste webhookul, si se uita la STAREA de dupa: randul de abonament al magazinului, suspendarea lui, coloanele
 * vechi de pe cont si ce spune regula de blocare a panoului.
 *
 * ⚠ Baza e in memorie (`baza-de-proba.ts`), iar Stripe e fals. Proba dovedeste regulile noastre, nu purtarea Stripe:
 * forma evenimentelor e cea citita din webhookul de dinainte de E3. Inainte de lansare, aceleasi scenarii se ruleaza
 * o data in modul de test al Stripe (vezi docs/magazine-si-roluri/REGISTRU.md).
 */

const ZI = 86_400_000;
/* Ceasul se citeste O data, la incarcarea probei: `peste(30)` da mereu aceeasi clipa, deci se poate compara exact. */
const ACUM = Date.now();
const peste = (zile: number) => new Date(ACUM + zile * ZI).toISOString();

/** Un Stripe fals: abonamentele cunoscute, cu starea si clipa crearii. Unul necunoscut arunca, ca Stripe. */
function stripeFals(abonamente: Record<string, AbonamentStripeVazut>): CitesteAbonamentStripe {
  return async (id) => {
    const a = abonamente[id];
    if (!a) throw new Error(`No such subscription: ${id}`);
    return a;
  };
}
const STRIPE_TACUT: CitesteAbonamentStripe = async () => { throw new Error("Stripe nu raspunde"); };

/**
 * O plata confirmata de Stripe, cum o intoarce `aduSiVerificaPlata`: facuta pentru un magazin NOU, cu abonamentul ei
 * in viata. Scenariile despre alte feluri de plati schimba campurile acestea pe fata.
 */
const plataBuna = (abonamentStripe: string | null, clientStripe: string | null, plan = "basic", interval: "monthly" | "annual" | null = "monthly"): PlataVerificata & { ok: true } =>
  ({ ok: true, sesiune: "cs_test", plan, interval, suma: 99, moneda: "RON", abonamentStripe, clientStripe, pentruMagazinNou: true, abonamentViu: true, platitPanaLa: null });

const contul = (baza: BazaInMemorie, id: string) => baza.randuri("users_profile").find((r) => r.id === id);
const magazinul = (baza: BazaInMemorie, id: string) => baza.randuri("businesses").find((r) => r.id === id);
const randuri = (baza: BazaInMemorie) => baza.randuri("abonamente_magazin");

/** Metadatele unei plati deschise dupa E3: contul, planul si magazinul (sau semnul „magazin nou”). */
const meta = (userId: string, plan: string, magazin: string | null, interval = "monthly") =>
  ({ user_id: userId, plan, interval, ...metadateleMagazinului(magazin ? { id: magazin } : null) });
/** Metadatele unui abonament deschis INAINTE de E3: fara magazin si fara semn. */
const metaVeche = (userId: string, plan: string, interval = "monthly") => ({ user_id: userId, plan, interval });

/** Un magazin cu abonament la zi, ca dupa o plata facuta pe drumul nou. */
async function magazinPlatit(baza: BazaInMemorie, userId: string, plan: string, clientStripe: string, abonamentStripe: string) {
  await laAbonamentNou(client(baza), {
    metadata: meta(userId, plan, null), customerId: clientStripe, subscriptionId: abonamentStripe,
    plan, interval: "monthly", expiraLa: peste(30),
  });
  return magazinNou(baza, userId);
}

// ───────────────────────────── 1. Abonament nou, platit INAINTEA magazinului (inscrierea) ─────────────────────────────

test("inscriere: plata, apoi cele doua evenimente Stripe, apoi magazinul. Un singur rand, luat de magazin", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");

  assert.equal(await clientulStripeAlPlatii(db, "ana", null), null, "prima plata: Stripe face un client nou");

  const m = meta("ana", "basic", null);
  const nou = await laAbonamentNou(db, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", plan: "basic", interval: "monthly", expiraLa: peste(30) });
  assert.deepEqual(nou, { fel: "scris", magazine: [] }, "nu exista inca niciun magazin");
  const factura = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "basic", interval: "monthly", expiraLa: peste(31) });
  assert.deepEqual(factura, { fel: "scris", magazine: [] });

  assert.equal(randuri(baza).length, 1, "cele doua evenimente ale aceleiasi plati scriu ACELASI rand");
  const asteapta = randuri(baza)[0];
  assert.equal(asteapta.cont_in_asteptare, "ana");
  assert.equal(asteapta.business_id, null);
  assert.equal(asteapta.plan, "basic");
  assert.equal(asteapta.plan_expires_at, peste(31), "ramane data facturii, sosita ultima");
  assert.equal(asteapta.stripe_customer_id, "cus_1");
  assert.equal(asteapta.stripe_subscription_id, "sub_1");
  assert.equal(asteapta.sursa, "stripe");

  /* Scrierea dubla: omul nu are inca niciun magazin, deci planul se vede si pe cont, ca inainte de E3. */
  assert.equal(contul(baza, "ana")?.plan, "basic");
  assert.equal(contul(baza, "ana")?.stripe_customer_id, "cus_1");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plataBuna("sub_1", "cus_1")), { ok: true });
  const magazin = await magazinNou(baza, "ana");

  assert.equal(randuri(baza).length, 1, "magazinul a LUAT randul care il astepta, nu s-a facut altul");
  assert.equal(abonamentul(baza, magazin)?.cont_in_asteptare, null);
  const citit = await abonamentulMagazinului(db, magazin);
  assert.equal(citit.stare, "citit");
  assert.equal(citit.plan, "basic");
  assert.equal(motivInactivMagazin(citit, [null]), null, "magazinul e deschis");
});

test("inscriere: ordinea evenimentelor nu conteaza (factura inaintea sesiunii)", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const m = meta("ana", "premium", null);

  await laFacturaPlatita(db, STRIPE_TACUT, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "premium", interval: "monthly", expiraLa: peste(31) });
  await laAbonamentNou(db, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", plan: "premium", interval: "monthly", expiraLa: peste(30) });

  assert.equal(randuri(baza).length, 1);
  assert.equal(randuri(baza)[0].plan, "premium");
  assert.equal(randuri(baza)[0].cont_in_asteptare, "ana");
});

test("⚠ inscriere: magazinul se creeaza INAINTE sa ajunga webhookul. Randul se scrie din sesiunea verificata", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plataBuna("sub_1", "cus_1", "ultra", "annual")), { ok: true });
  assert.equal(randuri(baza).length, 1);
  assert.equal(randuri(baza)[0].plan, "ultra");
  assert.equal(randuri(baza)[0].plan_interval, "annual");

  const magazin = await magazinNou(baza, "ana");
  assert.equal((await abonamentulMagazinului(db, magazin)).plan, "ultra", "magazinul are planul din clipa crearii, fara sa astepte webhookul");

  /* Webhookul soseste dupa: gaseste randul dupa abonamentul Stripe, acum al magazinului, si il aduce la zi. */
  const m = meta("ana", "ultra", null, "annual");
  const nou = await laAbonamentNou(db, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", plan: "ultra", interval: "annual", expiraLa: peste(365) });
  assert.deepEqual(nou, { fel: "scris", magazine: [magazin] });
  await laFacturaPlatita(db, STRIPE_TACUT, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "ultra", interval: "annual", expiraLa: peste(366) });

  assert.equal(randuri(baza).length, 1, "niciun rand in plus");
  assert.equal(abonamentul(baza, magazin)?.plan_expires_at, peste(366), "data facturii, sosita ultima");
  assert.equal(contul(baza, "ana")?.plan, "ultra", "scrierea dubla ajunge pe cont: magazinul e singurul (si cel mai vechi) al omului");
});

test("⚠⚠ o plata nu creeaza doua magazine", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const plata = plataBuna("sub_1", "cus_1");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plata), { ok: true });
  await magazinNou(baza, "ana");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plata), { ok: false, motiv: "plata-folosita" },
    "aceeasi sesiune platita, a doua oara");
  assert.equal(randuri(baza).length, 1, "si nu s-a scris un al doilea rand in asteptare");

  /* Chiar daca cineva sare peste verificare si creeaza magazinul direct, acela ramane FARA abonament. */
  const alDoilea = await magazinNou(baza, "ana");
  const citit = await abonamentulMagazinului(db, alDoilea);
  assert.equal(citit.stare, "lipsa");
  assert.equal(motivInactivMagazin(citit, [null]), "trial", "un magazin fara abonament e inchis pana la plata");
});

/*
 * ⚠⚠ NUMAI O PLATA FACUTA PENTRU UN MAGAZIN NOU, CU ABONAMENTUL IN VIATA, CREEAZA UN MAGAZIN (01.12.2026).
 *
 * Gasit la verificarea de dupa lansare. `createBusiness` primeste de la browser un identificator de sesiune Stripe si
 * intreaba Stripe daca e platita si a omului. Atat. Daca randul platii nu exista in tabel, il scria din sesiune, cu
 * data „de azi intr-o luna”. Trei drumuri prin care un om primea astfel un magazin pe care nu l-a platit:
 *   - sesiunea cu care si-a platit magazinul EXISTENT (reactivare, schimbare de plan), trimisa inainte sa ajunga
 *     webhookul, ori oricand cat randul magazinului nu e legat de abonament (dupa lansare, niciunul din cele 181 de
 *     randuri copiate de pe cont nu era);
 *   - o sesiune veche, platita candva: Stripe o arata „platita” pe veci;
 *   - sesiunea unui magazin sters intre timp (randul a plecat cu el, abonamentul e anulat): aceeasi sesiune dadea, la
 *     fiecare trimitere, inca o luna gratuita.
 * In toate trei abonamentul ramanea legat de randul magazinului nou, iar reinnoirile magazinului adevarat se scriau pe
 * cel fals.
 */
test("⚠⚠ plata facuta pentru un magazin care EXISTA nu creeaza altul, nici inainte sa ajunga webhookul", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  /* Magazinul Anei, cu randul copiat de pe cont la trecere: are clientul Stripe, dar nu e legat de niciun abonament. */
  const magazin = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({
    business_id: magazin, plan: "basic", plan_interval: "monthly", plan_expires_at: peste(20), stripe_customer_id: "cus_ana",
  });
  const cate = randuri(baza).length;

  /* Ana schimba planul magazinului (sesiunea poarta magazinul, nu semnul „magazin nou”) si o trimite la crearea altuia. */
  const pentruCelVechi: PlataVerificata = { ...plataBuna("sub_nou", "cus_ana", "ultra"), pentruMagazinNou: false };
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", pentruCelVechi), { ok: false, motiv: "fara-plata" });
  assert.equal(randuri(baza).length, cate, "nu s-a scris niciun rand care sa astepte un magazin");

  /* La fel dupa ce webhookul a scris plata pe magazinul ei: randul lui poarta abonamentul, deci plata e „folosita”. */
  await laAbonamentNou(db, {
    metadata: meta("ana", "ultra", magazin), customerId: "cus_ana", subscriptionId: "sub_nou", plan: "ultra", interval: "monthly", expiraLa: peste(30),
  });
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", pentruCelVechi), { ok: false, motiv: "plata-folosita" });
  assert.equal(randuri(baza).length, cate);
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra", "plata a ajuns unde trebuia");
});

test("⚠⚠ o sesiune al carei abonament a murit (magazin sters, abonament anulat) nu mai da nimic, oricat s-ar retrimite", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");

  /* Ana plateste, isi creeaza magazinul, apoi il sterge: randul pleaca odata cu el, abonamentul Stripe e anulat. */
  const plata = plataBuna("sub_1", "cus_1");
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plata), { ok: true });
  const magazin = await magazinNou(baza, "ana");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_1");
  await baza.from("businesses").delete().eq("id", magazin);
  assert.equal(randuri(baza).length, 0, "randul a plecat odata cu magazinul");

  /* Sesiunea ramane „platita” la Stripe pe veci, dar abonamentul ei nu mai e viu. */
  const aceeasiSesiune: PlataVerificata = { ...plata, abonamentViu: false };
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", aceeasiSesiune), { ok: false, motiv: "fara-plata" });
  }
  assert.equal(randuri(baza).length, 0, "nicio luna gratuita");
});

test("randul scris din sesiune poarta data pana la care a platit Stripe; iar cand Stripe nu spune daca abonamentul e viu, asteapta webhookul", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await contNou(baza, "bob");

  /* Stripe da sfarsitul perioadei platite: acela se scrie, nu „de azi intr-o luna”. */
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ...plataBuna("sub_1", "cus_1"), platitPanaLa: peste(12) }), { ok: true });
  assert.equal(randuri(baza).find((r) => r.cont_in_asteptare === "ana")?.plan_expires_at, peste(12));

  /* Fara starea abonamentului (Stripe n-a dat obiectul), nu se scrie din sesiune: „nu stiu”, pagina reincearca. */
  const faraStare: PlataVerificata = { ...plataBuna("sub_2", "cus_2"), abonamentViu: null };
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "bob", faraStare), { ok: false, motiv: "indisponibil" });
  assert.equal(randuri(baza).filter((r) => r.cont_in_asteptare === "bob").length, 0);
  /* Webhookul isi scrie randul; de acum plata asteapta un magazin si creeaza unul. */
  await laAbonamentNou(db, { metadata: meta("bob", "basic", null), customerId: "cus_2", subscriptionId: "sub_2", plan: "basic", interval: "monthly", expiraLa: peste(30) });
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "bob", faraStare), { ok: true });
});

test("o sesiune fara semnul „magazin nou” (deschisa inainte de lansare) merge numai pe plata care asteapta deja", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await contNou(baza, "bob");
  const veche: PlataVerificata = { ...plataBuna("sub_vechi", "cus_vechi"), pentruMagazinNou: false };

  /* Ana a platit la inscriere inainte de lansare si nu si-a creat magazinul: plata ei a fost copiata intr-un rand care asteapta. */
  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "ana", plan: "basic", plan_interval: "monthly", plan_expires_at: peste(9), stripe_customer_id: "cus_vechi" });
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", veche), { ok: true });
  assert.equal(randuri(baza).filter((r) => r.cont_in_asteptare === "ana").length, 1, "nu i s-a mai scris un al doilea rand din sesiune");

  /* Bob n-are nicio plata care asteapta: sesiunea singura nu ajunge. */
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "bob", veche), { ok: false, motiv: "fara-plata" });
  assert.equal(randuri(baza).filter((r) => r.cont_in_asteptare === "bob").length, 0);
});

test("fara plata, fara magazin; iar „nu stiu” nu e „n-a platit”", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "fara-sesiune" }), { ok: false, motiv: "fara-plata" });
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "neplatita" }), { ok: false, motiv: "fara-plata" });
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "alt-om" }), { ok: false, motiv: "fara-plata" });
  /* Stripe n-a raspuns: pagina reincearca, omul NU e trimis la o plata noua. */
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "indisponibil" }), { ok: false, motiv: "indisponibil" });
  assert.equal(randuri(baza).length, 0);

  /* Baza n-a raspuns la citirea randului platii: tot „nu stiu”. */
  baza.cade("abonamente_magazin", "select");
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plataBuna("sub_1", "cus_1")), { ok: false, motiv: "indisponibil" });
});

test("a platit, a inchis fila, revine alta data fara sesiune: are un abonament care asteapta", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await laAbonamentNou(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_1", plan: "basic", interval: "monthly", expiraLa: peste(30) });

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "fara-sesiune" }), { ok: true });
  /* Alt om nu se poate folosi de plata Anei. */
  await contNou(baza, "bob");
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "bob", { ok: false, motiv: "fara-sesiune" }), { ok: false, motiv: "fara-plata" });
});

test("a platit de doua ori inainte sa-si creeze magazinul: aceeasi plata care asteapta, nu doua", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await laAbonamentNou(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_1", plan: "basic", interval: "monthly", expiraLa: peste(30) });

  assert.equal(await clientulStripeAlPlatii(db, "ana", null), "cus_1", "a doua plata refoloseste clientul celei care asteapta");
  await laAbonamentNou(db, { metadata: meta("ana", "premium", null), customerId: "cus_1", subscriptionId: "sub_2", plan: "premium", interval: "monthly", expiraLa: peste(30) });

  assert.equal(randuri(baza).length, 1, "abonamentul nou a preluat randul celui vechi");
  assert.equal(randuri(baza)[0].plan, "premium");
  assert.equal(randuri(baza)[0].stripe_subscription_id, "sub_2");
  assert.equal(seAnuleazaLaSchimbare(meta("ana", "basic", null), null, false), true, "iar abonamentul vechi se anuleaza la Stripe");
});

// ───────────────────────────── 2-4. Reinnoire, plata esuata si recuperata, anulare ─────────────────────────────

test("reinnoire: data se muta, semnul de plata restanta dispare, suspendarea se ridica", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");
  const m = meta("ana", "basic", null);

  const r = await laFacturaPlatita(db, stripeFals({ sub_1: { status: "active", created: 100 } }), { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "basic", interval: "monthly", expiraLa: peste(60) });
  assert.deepEqual(r, { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.plan_expires_at, peste(60));
  assert.equal(contul(baza, "ana")?.plan_expires_at, peste(60), "si pe cont, cat dureaza trecerea");
});

test("plata esuata aprinde semnul pe MAGAZIN; plata recuperata il stinge. Magazinul ramane deschis", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "premium", "cus_1", "sub_1");
  const m = meta("ana", "premium", null);
  const cand = new Date().toISOString();

  assert.deepEqual(await laPlataEsuata(db, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", laOra: cand }), { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.payment_failed_at, cand);
  assert.equal(contul(baza, "ana")?.payment_failed_at, cand, "scrierea dubla: banda de plata restanta apare si cand se citeste de pe cont");
  const restant = await abonamentulMagazinului(db, magazin);
  assert.equal(motivInactivMagazin(restant, [null]), null, "plata restanta nu inchide magazinul: Stripe inca reincearca");
  assert.equal(restant.plan, "premium", "si planul ramane");

  await laFacturaPlatita(db, STRIPE_TACUT, { metadata: m, customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "premium", interval: "monthly", expiraLa: peste(60) });
  assert.equal(abonamentul(baza, magazin)?.payment_failed_at, null);
  assert.equal(contul(baza, "ana")?.payment_failed_at, null);
});

test("anulare: magazinul intra in gratie, apoi se inchide; o plata noua il redeschide", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");

  const anulat = await laAbonamentAnulat(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_1", gratiePanaLa: peste(15) });
  assert.deepEqual(anulat, { fel: "scris", magazine: [magazin] });
  assert.equal(magazinul(baza, magazin)?.suspended_until, peste(15));
  assert.equal(abonamentul(baza, magazin)?.plan, "basic", "planul nu se schimba la anulare: ramane cel platit, cu data lui");

  const a = await abonamentulMagazinului(db, magazin);
  assert.equal(motivInactivMagazin(a, [peste(15)]), null, "in gratie magazinul inca lucreaza");
  assert.equal(motivInactivMagazin(a, [peste(-1)]), "subscription", "dupa gratie e inchis");

  /* Omul plateste din nou, de pe pagina de reactivare: plata poarta magazinul. */
  const dinNou = await laAbonamentNou(db, { metadata: meta("ana", "basic", magazin), customerId: "cus_1", subscriptionId: "sub_2", plan: "basic", interval: "monthly", expiraLa: peste(30) });
  assert.deepEqual(dinNou, { fel: "scris", magazine: [magazin] });
  assert.equal(magazinul(baza, magazin)?.suspended_until, null);
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_2");
});

// ───────────────────────────── 5-7. Schimbare de plan, anual, pret special ─────────────────────────────

test("⚠⚠ schimbare de plan: o plata intarziata a abonamentului VECHI nu calca planul nou", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_vechi");

  assert.equal(await clientulStripeAlPlatii(db, "ana", magazin), "cus_1", "schimbarea de plan refoloseste clientul magazinului");
  await laAbonamentNou(db, { metadata: meta("ana", "ultra", magazin), customerId: "cus_1", subscriptionId: "sub_nou", plan: "ultra", interval: "monthly", expiraLa: peste(30) });
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_nou");
  assert.equal(seAnuleazaLaSchimbare(meta("ana", "basic", null), magazin, false), true, "abonamentul vechi al magazinului se anuleaza la Stripe");

  /* Incidentul din 24.07, pe usa noua: factura abonamentului vechi soseste DUPA schimbare. Amandoua sunt inca vii. */
  const stripe = stripeFals({ sub_vechi: { status: "active", created: 100 }, sub_nou: { status: "active", created: 200 } });
  const tarzie = await laFacturaPlatita(db, stripe, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_vechi", subscriptionCreated: 100, plan: "basic", interval: "monthly", expiraLa: peste(31) });
  /*
   * ⚠ Nu s-a scris pe niciun magazin, DAR se spune care a fost sarit (01.12.2026): banii s-au incasat pe un abonament
   * inlocuit, adica omul plateste de doua ori pentru acelasi magazin. Ruta striga asta (`abonament.plataPeAbonamentInlocuit`).
   */
  assert.deepEqual(tarzie, { fel: "scris", magazine: [], sarite: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra", "planul nou a ramas");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_nou");
  /*
   * ⚠ Si NU s-a nascut un rand platit care sa astepte un magazin. Abonamentul vechi a fost deschis la inscriere, deci
   * poarta semnul „magazin nou”: pana la 01.12.2026 plata lui tarzie, negasind niciun rand legat de el, isi facea unul
   * in asteptare, cu care omul putea deschide inca un magazin, pe tacute.
   */
  assert.equal(randuri(baza).filter((r) => r.business_id === null).length, 0, "niciun rand in asteptare");
  assert.equal(randuri(baza).length, 1, "magazinul are in continuare un singur rand");

  /* Si anularea abonamentului vechi nu suspenda magazinul, care il plateste pe cel nou. */
  const anulat = await laAbonamentAnulat(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_vechi", gratiePanaLa: peste(15) });
  assert.deepEqual(anulat, { fel: "scris", magazine: [] });
  assert.equal(magazinul(baza, magazin)?.suspended_until, null);

  /* Nici plata lui esuata nu aprinde banda pe magazin. */
  await laPlataEsuata(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_vechi", laOra: new Date().toISOString() });
  assert.equal(abonamentul(baza, magazin)?.payment_failed_at, null);
});

test("schimbare de plan: factura abonamentului NOU poate sosi inaintea sesiunii si tot preia randul", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "ultra", "cus_1", "sub_vechi");
  const stripe = stripeFals({ sub_vechi: { status: "active", created: 100 }, sub_nou: { status: "active", created: 200 } });

  await laFacturaPlatita(db, stripe, { metadata: meta("ana", "basic", magazin), customerId: "cus_1", subscriptionId: "sub_nou", subscriptionCreated: 200, plan: "basic", interval: "monthly", expiraLa: peste(31) });
  assert.equal(abonamentul(baza, magazin)?.plan, "basic", "trecerea la un plan mai mic se scrie si ea");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_nou");
});

test("un rand legat de un abonament MORT e preluat de orice abonament viu; iar cand Stripe tace, se scrie", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_mort");
  const m = meta("ana", "premium", magazin);

  /* Abonamentul de care era legat randul a fost anulat; unul facut de mana in panoul Stripe ii ia locul. */
  const stripe = stripeFals({ sub_mort: { status: "canceled", created: 300 } });
  await laFacturaPlatita(db, stripe, { metadata: m, customerId: "cus_1", subscriptionId: "sub_altul", subscriptionCreated: 50, plan: "premium", interval: "monthly", expiraLa: peste(31) });
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_altul");

  /* „Nu stiu” scrie: un platitor nu ramane neprelungit fiindca Stripe n-a raspuns la o intrebare. */
  await laFacturaPlatita(db, STRIPE_TACUT, { metadata: meta("ana", "ultra", magazin), customerId: "cus_1", subscriptionId: "sub_inca_unul", subscriptionCreated: null, plan: "ultra", interval: "monthly", expiraLa: peste(31) });
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra");
});

test("plata anuala: intervalul si data de peste un an ajung pe magazin", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");

  await laAbonamentNou(db, { metadata: meta("ana", "basic", magazin, "annual"), customerId: "cus_1", subscriptionId: "sub_anual", plan: "basic", interval: "annual", expiraLa: peste(365) });
  const a = await abonamentulMagazinului(db, magazin);
  assert.equal(a.plan_interval, "annual");
  assert.equal(a.plan_expires_at, peste(365));
  assert.equal(contul(baza, "ana")?.plan_interval, "annual");
});

test("pret special: planul schimbat in metadatele ACELUIASI abonament se scrie la urmatoarea plata", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "premium", "cus_1", "sub_1");

  /* In panoul Stripe: pretul Ultra + cupon, iar `plan: ultra` in metadatele abonamentului. Abonamentul ramane acelasi. */
  await laFacturaPlatita(db, stripeFals({ sub_1: { status: "active", created: 100 } }), { metadata: meta("ana", "ultra", null), customerId: "cus_1", subscriptionId: "sub_1", subscriptionCreated: 100, plan: "ultra", interval: "monthly", expiraLa: peste(31) });
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra");
  assert.equal(contul(baza, "ana")?.plan, "ultra");
});

// ───────────────────────────── 8. Al doilea magazin ─────────────────────────────

test("⚠⚠ al doilea magazin: plata lui, clientul lui Stripe, si nimic din ce i se intampla unuia nu-l atinge pe celalalt", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const primul = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");

  /* „Adauga un magazin”: plata se face inaintea magazinului, pe un client Stripe NOU. */
  assert.equal(await clientulStripeAlPlatii(db, "ana", null), null, "al doilea magazin nu refoloseste clientul primului");
  const m2 = meta("ana", "ultra", null);
  await laAbonamentNou(db, { metadata: m2, customerId: "cus_2", subscriptionId: "sub_2", plan: "ultra", interval: "monthly", expiraLa: peste(30) });

  assert.equal(contul(baza, "ana")?.plan, "basic", "coloanele de pe cont raman ale PRIMULUI magazin: plata celui de-al doilea nu le calca");
  assert.equal(abonamentul(baza, primul)?.plan, "basic");

  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", plataBuna("sub_2", "cus_2", "ultra")), { ok: true });
  const alDoilea = await magazinNou(baza, "ana");
  assert.equal((await abonamentulMagazinului(db, alDoilea)).plan, "ultra");
  assert.equal((await abonamentulMagazinului(db, primul)).plan, "basic", "fiecare cu planul lui");

  /* Primul nu-si mai plateste abonamentul: plata esuata, apoi anulare. */
  const cand = new Date().toISOString();
  await laPlataEsuata(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_1", laOra: cand });
  assert.equal(abonamentul(baza, primul)?.payment_failed_at, cand);
  assert.equal(abonamentul(baza, alDoilea)?.payment_failed_at, null, "al doilea nu primeste semnul");

  const anulat = await laAbonamentAnulat(db, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_1", gratiePanaLa: peste(-1) });
  assert.deepEqual(anulat, { fel: "scris", magazine: [primul] });
  assert.equal(magazinul(baza, alDoilea)?.suspended_until, null, "al doilea nu intra in gratie");

  const stareaPrimului = await abonamentulMagazinului(db, primul);
  const stareaCeluiDeAlDoilea = await abonamentulMagazinului(db, alDoilea);
  assert.equal(motivInactivMagazin(stareaPrimului, [magazinul(baza, primul)?.suspended_until as string]), "subscription", "primul e inchis");
  assert.equal(motivInactivMagazin(stareaCeluiDeAlDoilea, [magazinul(baza, alDoilea)?.suspended_until as null]), null, "al doilea lucreaza mai departe");

  /* Reinnoirea celui de-al doilea il prelungeste doar pe el si nu redeschide primul. */
  await laFacturaPlatita(db, STRIPE_TACUT, { metadata: m2, customerId: "cus_2", subscriptionId: "sub_2", subscriptionCreated: 200, plan: "ultra", interval: "monthly", expiraLa: peste(60) });
  assert.equal(abonamentul(baza, alDoilea)?.plan_expires_at, peste(60));
  assert.notEqual(magazinul(baza, primul)?.suspended_until, null, "primul ramane suspendat");
  assert.equal(contul(baza, "ana")?.plan, "basic", "si coloanele de pe cont au ramas ale primului");
});

// ───────────────────────────── 9. Abonamente deschise INAINTE de E3 ─────────────────────────────

/** Un cont de dinainte de E3: planul pe cont, magazinele fara rand sau cu rand copiat. */
async function contVechi(baza: BazaInMemorie, id: string, plan: string, clientStripe: string | null, magazine: number, copiat: boolean) {
  await contNou(baza, id, { plan, plan_expires_at: peste(10), stripe_customer_id: clientStripe });
  const iduri: string[] = [];
  for (let i = 0; i < magazine; i++) iduri.push(await magazinNou(baza, id));
  if (copiat) {
    /* Ce face `privat.copiaza_abonamentele_de_pe_cont`: fiecare magazin primeste abonamentul contului. */
    for (const business_id of iduri) {
      await baza.from("abonamente_magazin").insert({ business_id, plan, plan_expires_at: peste(10), stripe_customer_id: clientStripe, sursa: "copiat" });
    }
  }
  return iduri;
}

test("abonament vechi, DUPA copiere: reinnoirea gaseste magazinul dupa clientul Stripe si leaga randul", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  const [magazin] = await contVechi(baza, "ana", "basic", "cus_vechi", 1, true);

  const r = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: metaVeche("ana", "basic"), customerId: "cus_vechi", subscriptionId: "sub_vechi", subscriptionCreated: 10, plan: "basic", interval: "monthly", expiraLa: peste(40) });
  assert.deepEqual(r, { fel: "scris", magazine: [magazin] });
  const rand = abonamentul(baza, magazin);
  assert.equal(rand?.plan_expires_at, peste(40));
  assert.equal(rand?.stripe_subscription_id, "sub_vechi", "de acum randul e legat de abonamentul lui");
  assert.equal(rand?.sursa, "stripe", "nu mai e „copiat”: o noua copiere de pe cont nu-l mai atinge");
  assert.equal(contul(baza, "ana")?.plan_expires_at, peste(40), "contul ramane la zi, ca inainte");
});

test("⚠ abonament vechi, INAINTE de copiere (tabelul e gol): evenimentul isi face singur randul", async () => {
  /* Fereastra de lansare: codul nou e urcat, copierea de pe cont inca n-a rulat. */
  const baza = bazaAbonamente();
  const db = client(baza);
  const [magazin] = await contVechi(baza, "ana", "basic", "cus_vechi", 1, false);

  const r = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: metaVeche("ana", "premium"), customerId: "cus_vechi", subscriptionId: "sub_vechi", subscriptionCreated: 10, plan: "premium", interval: "monthly", expiraLa: peste(40) });
  assert.deepEqual(r, { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.plan, "premium");
  assert.equal(contul(baza, "ana")?.plan, "premium", "iar contul e scris ca inainte, deci citirea „de pe cont” vede plata");

  /* Plata esuata in aceeasi fereastra, pentru alt om fara rand: nu se face un rand `free` doar ca sa poarte semnul. */
  const [altMagazin] = await contVechi(baza, "bob", "basic", "cus_bob", 1, false);
  const cand = new Date().toISOString();
  assert.deepEqual(await laPlataEsuata(db, { metadata: metaVeche("bob", "basic"), customerId: "cus_bob", subscriptionId: "sub_bob", laOra: cand }), { fel: "scris", magazine: [altMagazin] });
  assert.equal(abonamentul(baza, altMagazin), undefined, "niciun rand nou");
  assert.equal(contul(baza, "bob")?.payment_failed_at, cand, "semnul ajunge pe cont, de unde il ia copierea");
});

test("abonament vechi pe un cont cu mai multe magazine: le acopera pe toate, ca inainte", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  const magazine = await contVechi(baza, "edinio", "ultra", "cus_comun", 3, true);

  const r = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: metaVeche("edinio", "ultra"), customerId: "cus_comun", subscriptionId: "sub_comun", subscriptionCreated: 10, plan: "ultra", interval: "monthly", expiraLa: peste(40) });
  assert.equal(r.fel, "scris");
  assert.deepEqual(r.fel === "scris" ? [...r.magazine].sort() : [], [...magazine].sort());
  for (const m of magazine) assert.equal(abonamentul(baza, m)?.stripe_subscription_id, "sub_comun");

  /* Anularea lui le pune pe toate in gratie, tot ca inainte. */
  const anulat = await laAbonamentAnulat(db, { metadata: metaVeche("edinio", "ultra"), customerId: "cus_comun", subscriptionId: "sub_comun", gratiePanaLa: peste(15) });
  assert.deepEqual(anulat.fel === "scris" ? [...anulat.magazine].sort() : [], [...magazine].sort());
});

test("⚠ un magazin iese de sub abonamentul comun platind separat: client nou, iar comunul nu-l mai atinge", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  const [a, b, c] = await contVechi(baza, "edinio", "ultra", "cus_comun", 3, true);

  assert.equal(await clientulStripeAlPlatii(db, "edinio", a), null, "clientul e impartit de trei magazine: nu se refoloseste");
  await laAbonamentNou(db, { metadata: meta("edinio", "basic", a), customerId: "cus_a", subscriptionId: "sub_a", plan: "basic", interval: "monthly", expiraLa: peste(30) });
  assert.equal(abonamentul(baza, a)?.plan, "basic");
  assert.equal(seAnuleazaLaSchimbare(metaVeche("edinio", "ultra"), a, true), false, "abonamentul comun NU se anuleaza: il mai tin doua magazine");

  /* Reinnoirea comunului: doar celelalte doua. */
  const r = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: metaVeche("edinio", "ultra"), customerId: "cus_comun", subscriptionId: "sub_comun", subscriptionCreated: 10, plan: "ultra", interval: "monthly", expiraLa: peste(40) });
  assert.deepEqual(r.fel === "scris" ? [...r.magazine].sort() : [], [b, c].sort());
  assert.equal(abonamentul(baza, a)?.plan, "basic", "magazinul iesit ramane pe planul lui");

  /* Contul are acum abonamente diferite: coloanele de pe cont raman ale celui mai vechi magazin. */
  assert.equal(contul(baza, "edinio")?.plan, "basic", "cel mai vechi magazin e chiar cel care a platit separat");
});

test("cont vechi FARA magazin (a platit la inscriere inainte de E3, magazinul inca necreat): plata il asteapta", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana", { plan: "basic", plan_expires_at: peste(10), stripe_customer_id: "cus_vechi" });

  const r = await laFacturaPlatita(db, STRIPE_TACUT, { metadata: metaVeche("ana", "basic"), customerId: "cus_vechi", subscriptionId: "sub_vechi", subscriptionCreated: 10, plan: "basic", interval: "monthly", expiraLa: peste(40) });
  assert.deepEqual(r, { fel: "scris", magazine: [] });
  assert.equal(randuri(baza)[0].cont_in_asteptare, "ana");
  assert.deepEqual(await abonamentulPentruMagazinNou(db, "ana", { ok: false, motiv: "fara-sesiune" }), { ok: true });
});

// ───────────────────────────── 10. Cand ceva nu merge ─────────────────────────────

test("⚠ baza nu raspunde: evenimentul cere sa fie RELUAT (nu se inchide ca reusit)", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");
  const ev = { metadata: meta("ana", "basic", magazin), customerId: "cus_1", subscriptionId: "sub_1" };
  const plata = { ...ev, subscriptionCreated: 100, plan: "basic", interval: "monthly" as const, expiraLa: peste(60) };

  baza.cade("abonamente_magazin", "select", "citirea a cazut");
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plata), { fel: "eroare", mesaj: "citirea a cazut" });

  baza.cade("abonamente_magazin", "update", "scrierea a cazut");
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plata), { fel: "eroare", mesaj: "scrierea a cazut" });

  /* Planul s-a scris, dar contul nu: tot eroare. Stripe reia si cele doua locuri ajung la fel. */
  baza.cade("users_profile", "update", "contul a cazut");
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plata), { fel: "eroare", mesaj: "contul a cazut" });

  /* Planul si contul s-au scris, dar suspendarea nu s-a ridicat: un om care a platit nu ramane suspendat in tacere. */
  baza.cade("businesses", "update", "suspendarea a cazut");
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plata), { fel: "eroare", mesaj: "suspendarea a cazut" });

  baza.cade("businesses", "update", "gratia a cazut");
  assert.deepEqual(await laAbonamentAnulat(db, { ...ev, gratiePanaLa: peste(15) }), { fel: "eroare", mesaj: "gratia a cazut" });

  /* Reluat, evenimentul trece si lasa starea buna. */
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plata), { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.plan_expires_at, peste(60));
});

test("plata pentru un magazin care nu mai exista nu se scrie pe altcineva: „fara tinta”", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const ramas = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_1");
  const sters = "99999999-9999-4999-8999-999999999999";

  const r = await laAbonamentNou(db, { metadata: meta("ana", "ultra", sters), customerId: "cus_9", subscriptionId: "sub_9", plan: "ultra", interval: "monthly", expiraLa: peste(30) });
  assert.equal(r.fel, "fara-tinta");
  assert.equal(abonamentul(baza, ramas)?.plan, "basic", "magazinul care a ramas nu primeste planul platit pentru cel sters");
  assert.equal(contul(baza, "ana")?.plan, "basic");
  assert.equal(randuri(baza).length, 1);
});

test("un eveniment fara niciun indiciu (nici magazin, nici abonament, nici client, nici cont) e al nimanui", async () => {
  const baza = bazaAbonamente();
  const r = await laPlataEsuata(client(baza), { metadata: {}, customerId: null, subscriptionId: null, laOra: new Date().toISOString() });
  assert.equal(r.fel, "fara-tinta");
});

// ───────────────────────────── Abonamentul VECHI al unui magazin, dupa schimbarea planului ─────────────────────────────

/*
 * Un abonament deschis la inscriere poarta pe veci semnul „magazin nou”. Dupa schimbarea planului, randul magazinului
 * trece pe abonamentul nou, iar cel vechi nu mai e legat de nimic. Daca anularea lui a cazut, el mai incaseaza: plata
 * aceea nu are voie sa nasca un rand platit „in asteptarea unui magazin” (pana la 01.12.2026 asta facea, pe tacute).
 * Scenariul de baza (abonamentul nou e viu: plata se sare si se striga) e mai sus, la „o plata intarziata a
 * abonamentului VECHI”. Aici sunt marginile regulii.
 */

/** Ana: magazin deschis la inscriere pe `sub_vechi`, trecut apoi pe `sub_nou` (acelasi client Stripe). */
async function magazinCuPlanSchimbat() {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinPlatit(baza, "ana", "basic", "cus_1", "sub_vechi");
  await laAbonamentNou(db, { metadata: meta("ana", "ultra", magazin), customerId: "cus_1", subscriptionId: "sub_nou", plan: "ultra", interval: "monthly", expiraLa: peste(30) });
  const plataPeCelVechi = { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_vechi", subscriptionCreated: 100, plan: "basic", interval: "monthly" as const, expiraLa: peste(31) };
  return { baza, db, magazin, plataPeCelVechi };
}

test("⚠ abonamentul nou a MURIT, cel vechi inca incaseaza: cel vechi preia randul magazinului, nu naste altul", async () => {
  const { baza, db, magazin, plataPeCelVechi } = await magazinCuPlanSchimbat();
  /* Omul a renuntat la abonamentul nou; magazinul e in gratie. Cel vechi (anularea lui cazuse) e inca viu si plateste. */
  await laAbonamentAnulat(db, { metadata: meta("ana", "ultra", magazin), customerId: "cus_1", subscriptionId: "sub_nou", gratiePanaLa: peste(15) });
  assert.ok(magazinul(baza, magazin)?.suspended_until, "magazinul a intrat in gratie");

  const stripe = stripeFals({ sub_vechi: { status: "active", created: 100 }, sub_nou: { status: "canceled", created: 200 } });
  assert.deepEqual(await laFacturaPlatita(db, stripe, plataPeCelVechi), { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.plan, "basic", "magazinul traieste din abonamentul care chiar plateste");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_vechi");
  assert.equal(magazinul(baza, magazin)?.suspended_until, null, "plata ridica gratia");
  assert.equal(randuri(baza).length, 1, "niciun rand in asteptare");
});

test("⚠⚠ o plata NOUA facuta pe clientul unui magazin (abonament mai nou decat al lui) isi asteapta magazinul, nu il calca pe cel vechi", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const primul = await magazinPlatit(baza, "ana", "ultra", "cus_1", "sub_primul");
  const stripe = stripeFals({ sub_primul: { status: "active", created: 100 }, sub_al_doilea: { status: "active", created: 500 } });

  /* Factura platii pentru AL DOILEA magazin soseste inaintea sesiunii, pe acelasi client: e mai noua decat abonamentul primului. */
  const r = await laFacturaPlatita(db, stripe, { metadata: meta("ana", "basic", null), customerId: "cus_1", subscriptionId: "sub_al_doilea", subscriptionCreated: 500, plan: "basic", interval: "monthly", expiraLa: peste(30) });
  assert.deepEqual(r, { fel: "scris", magazine: [] });
  assert.equal(abonamentul(baza, primul)?.plan, "ultra", "primul magazin, neatins");
  assert.equal(abonamentul(baza, primul)?.stripe_subscription_id, "sub_primul");
  const asteapta = randuri(baza).filter((x) => x.business_id === null);
  assert.equal(asteapta.length, 1, "plata noua isi asteapta magazinul");
  assert.equal(asteapta[0].stripe_subscription_id, "sub_al_doilea");
  assert.equal(asteapta[0].plan, "basic");
});

test("⚠ cand Stripe nu spune nimic despre abonamentul de pe rand, plata ramane una noua: „nu stiu” nu ia nimanui magazinul platit", async () => {
  const { baza, db, magazin, plataPeCelVechi } = await magazinCuPlanSchimbat();

  /* Stripe tace: nu se stie daca abonamentul de pe rand e viu si mai nou. Randul magazinului nu se atinge. */
  assert.deepEqual(await laFacturaPlatita(db, STRIPE_TACUT, plataPeCelVechi), { fel: "scris", magazine: [] });
  assert.equal(abonamentul(baza, magazin)?.plan, "ultra");
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_nou");

  /* La fel cand evenimentul nu-si cunoaste varsta (Stripe n-a dat abonamentul facturii). */
  const { baza: b2, db: db2, magazin: m2, plataPeCelVechi: p2 } = await magazinCuPlanSchimbat();
  const stripe = stripeFals({ sub_vechi: { status: "active", created: 100 }, sub_nou: { status: "active", created: 200 } });
  assert.deepEqual(await laFacturaPlatita(db2, stripe, { ...p2, subscriptionCreated: null }), { fel: "scris", magazine: [] });
  assert.equal(abonamentul(b2, m2)?.plan, "ultra");
});

test("ruta striga cele doua semne de taxare dubla: plata pe un abonament inlocuit si anularea cazuta a celui vechi", async () => {
  const { readFileSync } = await import("node:fs");
  const ruta = readFileSync("src/app/api/stripe/webhook/route.ts", "utf8");
  const reinnoire = ruta.slice(ruta.indexOf('if (event.type === "invoice.payment_succeeded")'), ruta.indexOf('if (event.type === "invoice.payment_failed")'));
  assert.match(reinnoire, /if \(urmare\.fel === "scris" && urmare\.sarite && urmare\.sarite\.length > 0 && amountPaid > 0\) \{\s*await logError\(\{\s*action: "abonament\.plataPeAbonamentInlocuit",[\s\S]*?severity: "critical",/);
  /* Alarma vine inaintea facturii fiscale, care se emite oricum: banii s-au incasat. */
  assert.ok(reinnoire.indexOf('"abonament.plataPeAbonamentInlocuit"') < reinnoire.indexOf("emitSubscriptionInvoice(admin, invoice,"));

  const sesiune = ruta.slice(ruta.indexOf("// ── Subscription plan payment"), ruta.indexOf('if (event.type === "customer.subscription.deleted")'));
  assert.match(sesiune, /console\.error\("\[webhook\] cancel old subscriptions failed:", err\);[\s\S]*?await logError\(\{\s*action: "abonament\.anulareaVechiuluiEsuata",[\s\S]*?severity: "critical",/);
});

// ───────────────────────────── Un cont cu mai multe magazine, fiecare platit de clientul lui ─────────────────────────────

/*
 * ⚠⚠ UN EVENIMENT NU ATINGE MAGAZINELE PLATITE DE ALT CLIENT STRIPE (01.12.2026).
 *
 * Prima mutare de proprietate din productie a adunat trei magazine pe un cont. Fiecare isi are abonamentul si clientul
 * lui Stripe, iar randurile lor (copiate de pe conturi la lansare) nu sunt inca legate de niciun abonament: se leaga
 * la prima plata. Ultimul pas al regulii „al cui e evenimentul” (abonamente vechi, fara nicio urma in tabel) lua
 * „magazinele contului care nu sunt legate de alt abonament”, adica pe TOATE trei. Daca unul dintre magazine e sters
 * (randul lui pleaca, abonamentul e anulat), evenimentul de anulare soseste dupa: nu mai gaseste nici abonamentul,
 * nici clientul, si cadea pe celelalte doua, pe care le punea in gratie, desi sunt platite la zi. La fel, o plata
 * ratacita le-ar fi scris planul ei. Un rand care poarta ALT client Stripe e platit de altcineva: nu se atinge.
 */
async function contCuTreiMagazinePlatiteSeparat() {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazine: string[] = [];
  for (const [plan, clientStripe] of [["basic", "cus_a"], ["ultra", "cus_b"], ["premium", "cus_c"]] as const) {
    const m = await magazinNou(baza, "ana");
    /* Rand copiat de pe cont la lansare: are clientul Stripe, dar nu e legat de niciun abonament. */
    await baza.from("abonamente_magazin").insert({ business_id: m, plan, plan_interval: "monthly", plan_expires_at: peste(20), stripe_customer_id: clientStripe });
    magazine.push(m);
  }
  return { baza, db, magazine };
}

test("⚠⚠ un magazin sters, apoi evenimentul de anulare al abonamentului lui: celelalte magazine ale contului NU intra in gratie", async () => {
  const { baza, db, magazine: [a, b, c] } = await contCuTreiMagazinePlatiteSeparat();

  /* Magazinul B e sters: randul lui pleaca odata cu el, abonamentul lui (deschis inainte de lansare) e anulat la Stripe. */
  await baza.from("businesses").delete().eq("id", b);
  const anulat = await laAbonamentAnulat(db, { metadata: metaVeche("ana", "ultra"), customerId: "cus_b", subscriptionId: "sub_b", gratiePanaLa: peste(15) });

  assert.equal(magazinul(baza, a)?.suspended_until, null, "magazinul A e platit de clientul lui");
  assert.equal(magazinul(baza, c)?.suspended_until, null, "magazinul C la fel");
  assert.deepEqual(anulat, { fel: "fara-tinta", motiv: "toate magazinele contului au deja alt abonament" });
});

test("⚠⚠ o plata ori o plata esuata a unui abonament fara rand nu se scrie pe magazinele platite de alt client", async () => {
  const { baza, db, magazine: [a, b, c] } = await contCuTreiMagazinePlatiteSeparat();
  await baza.from("businesses").delete().eq("id", b);
  const stripe = stripeFals({ sub_b: { status: "active", created: 100 } });

  const platita = await laFacturaPlatita(db, stripe, { metadata: metaVeche("ana", "ultra"), customerId: "cus_b", subscriptionId: "sub_b", subscriptionCreated: 100, plan: "ultra", interval: "monthly", expiraLa: peste(40) });
  assert.equal(platita.fel, "fara-tinta", "banii se striga in ruta (`abonament.plataFaraTinta`), nu se scriu pe altcineva");
  assert.deepEqual([abonamentul(baza, a)?.plan, abonamentul(baza, a)?.stripe_customer_id, abonamentul(baza, a)?.plan_expires_at], ["basic", "cus_a", peste(20)]);
  assert.deepEqual([abonamentul(baza, c)?.plan, abonamentul(baza, c)?.stripe_customer_id, abonamentul(baza, c)?.plan_expires_at], ["premium", "cus_c", peste(20)]);

  await laPlataEsuata(db, { metadata: metaVeche("ana", "ultra"), customerId: "cus_b", subscriptionId: "sub_b", laOra: new Date().toISOString() });
  assert.equal(abonamentul(baza, a)?.payment_failed_at, null);
  assert.equal(abonamentul(baza, c)?.payment_failed_at, null);
});

test("un rand FARA client Stripe (plan pus de mana) ori cu ACELASI client ramane al abonamentului vechi al contului, ca inainte", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const faraClient = await magazinNou(baza, "ana");
  const cuAltClient = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({ business_id: faraClient, plan: "basic", plan_expires_at: peste(5) });
  await baza.from("abonamente_magazin").insert({ business_id: cuAltClient, plan: "premium", plan_expires_at: peste(5), stripe_customer_id: "cus_altul" });

  /* Abonamentul vechi al contului, cu un client care nu apare pe niciun rand: ia magazinul fara client, nu si pe cel al altui client. */
  const r = await laFacturaPlatita(db, stripeFals({}), { metadata: metaVeche("ana", "ultra"), customerId: "cus_vechi", subscriptionId: "sub_vechi", subscriptionCreated: 100, plan: "ultra", interval: "monthly", expiraLa: peste(30) });
  assert.deepEqual(r, { fel: "scris", magazine: [faraClient] });
  assert.equal(abonamentul(baza, faraClient)?.plan, "ultra");
  assert.equal(abonamentul(baza, faraClient)?.stripe_customer_id, "cus_vechi");
  assert.equal(abonamentul(baza, cuAltClient)?.plan, "premium", "platit de alt client: neatins");
});
