import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import type { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import { bazaAbonamente, client, contNou, magazinNou } from "./baza-de-proba";
import { clientiiStripeAiContului, clientulStripeAlMagazinului, clientulStripeAlPlatii, contulClientuluiStripe } from "./client-stripe";
import {
  abonamenteleMagazinelor, abonamentulDeAratatAlContului, abonamentulInAsteptare, abonamentulMagazinului,
  abonamentulSeCitesteDePeCont, motivInactivMagazin, numaraProduseleMagazinului, planulMagazinului,
  planurileConturilor, toateAbonamentele,
} from "./magazin";
import { puneClientulDeServiciuDeProba } from "./serviciu";

/*
 * CITIREA ABONAMENTULUI, in cele doua stari (etapa E3 din docs/magazine-si-roluri/PLAN.md):
 *  - pe MAGAZIN (`abonamente_magazin`), cum lucreaza platforma dupa trecere;
 *  - de pe CONT (`ABONAMENT_DE_PE_CONT=1`), cum lucra inainte: starea de lansare si iesirea de urgenta.
 * Aceeasi baza, aceleasi intrebari, in amandoua.
 */

const ZI = 86_400_000;
const ACUM = Date.now();
const peste = (zile: number) => new Date(ACUM + zile * ZI).toISOString();

function dePeCont(baza: BazaInMemorie) {
  process.env.ABONAMENT_DE_PE_CONT = "1";
  puneClientulDeServiciuDeProba(client(baza));
}
afterEach(() => {
  delete process.env.ABONAMENT_DE_PE_CONT;
  puneClientulDeServiciuDeProba(null);
});

/** Ana: plan `basic` pe cont, doua magazine. Primul are rand `premium`, al doilea n-are niciun rand. */
async function anaCuDouaMagazine() {
  const baza = bazaAbonamente();
  baza.tabel("products");
  await contNou(baza, "ana", { plan: "basic", plan_expires_at: peste(10), stripe_customer_id: "cus_cont", plan_interval: "monthly" });
  const cuRand = await magazinNou(baza, "ana");
  const faraRand = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({
    business_id: cuRand, plan: "premium", plan_interval: "annual", plan_expires_at: peste(300),
    stripe_customer_id: "cus_magazin", stripe_subscription_id: "sub_magazin", sursa: "stripe",
  });
  await baza.from("products").insert([
    { id: "p1", business_id: cuRand }, { id: "p2", business_id: cuRand }, { id: "p3", business_id: faraRand },
  ]);
  return { baza, db: client(baza), cuRand, faraRand };
}

test("comutatorul: doar valoarea „1” intoarce citirile pe cont", () => {
  assert.equal(abonamentulSeCitesteDePeCont(), false, "fara variabila: pe magazin");
  for (const altceva of ["0", "true", "da", ""]) {
    process.env.ABONAMENT_DE_PE_CONT = altceva;
    assert.equal(abonamentulSeCitesteDePeCont(), false, `„${altceva}” nu e comutatorul`);
  }
  process.env.ABONAMENT_DE_PE_CONT = "1";
  assert.equal(abonamentulSeCitesteDePeCont(), true);
});

test("pe magazin: abonamentul e randul magazinului, nu planul contului", async () => {
  const { db, cuRand } = await anaCuDouaMagazine();
  const a = await abonamentulMagazinului(db, cuRand);
  assert.deepEqual(a, {
    stare: "citit", plan: "premium", plan_interval: "annual", plan_expires_at: peste(300), payment_failed_at: null,
    stripe_customer_id: "cus_magazin", stripe_subscription_id: "sub_magazin",
  });
  assert.equal(await planulMagazinului(db, cuRand), "premium");
  assert.equal(await clientulStripeAlMagazinului(db, cuRand), "cus_magazin");
});

test("⚠⚠ pe magazin: un magazin FARA rand nu are abonament si e inchis (nu „gratuit pe veci”)", async () => {
  const { db, faraRand } = await anaCuDouaMagazine();
  const a = await abonamentulMagazinului(db, faraRand);
  assert.equal(a.stare, "lipsa");
  assert.equal(a.plan, "free", "limitele sunt cele mai mici");
  assert.equal(motivInactivMagazin(a, [null]), "trial", "fara semnul „lipsa”, `free` fara data ar fi insemnat ACTIV");
  assert.equal(await clientulStripeAlMagazinului(db, faraRand), null);
});

test("⚠ o citire cazuta nu e „fara abonament”: magazinul ramane deschis, cu limitele cele mai mici", async () => {
  const { baza, db, cuRand } = await anaCuDouaMagazine();
  baza.cade("abonamente_magazin", "select");
  const a = await abonamentulMagazinului(db, cuRand);
  assert.equal(a.stare, "necitit");
  assert.equal(a.plan, "free");
  assert.equal(motivInactivMagazin(a, [null]), null, "„nu stiu” nu opreste un comerciant care plateste");
  /* Dar o suspendare cunoscuta il opreste si atunci. */
  assert.equal(motivInactivMagazin(a, [peste(-1)]), "subscription");
});

test("de pe cont: amandoua magazinele vad planul CONTULUI, ca inainte de E3", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  dePeCont(baza);
  for (const magazin of [cuRand, faraRand]) {
    const a = await abonamentulMagazinului(db, magazin);
    assert.deepEqual(a, {
      stare: "citit", plan: "basic", plan_interval: "monthly", plan_expires_at: peste(10), payment_failed_at: null,
      stripe_customer_id: "cus_cont", stripe_subscription_id: null,
    });
  }
  assert.equal(await clientulStripeAlMagazinului(db, cuRand), "cus_cont");
});

test("de pe cont: un magazin necunoscut sau un cont fara profil dau „necitit”, nu „fara abonament”", async () => {
  const { baza, db } = await anaCuDouaMagazine();
  dePeCont(baza);
  assert.equal((await abonamentulMagazinului(db, "00000000-0000-4000-8000-999999999999")).stare, "necitit");
  const alNimanui = await magazinNou(baza, "cont-fara-profil");
  assert.equal((await abonamentulMagazinului(db, alNimanui)).stare, "necitit");
});

test("mai multe magazine dintr-o citire: fiecare cu starea lui", async () => {
  const { db, cuRand, faraRand } = await anaCuDouaMagazine();
  const pe = await abonamenteleMagazinelor(db, [cuRand, faraRand, cuRand]);
  assert.equal(pe.necitite, false);
  assert.equal(pe.deLa(cuRand).plan, "premium");
  assert.equal(pe.deLa(faraRand).stare, "lipsa");
  assert.equal(pe.deLa("necerut").stare, "lipsa");
});

test("⚠ mai multe magazine: o citire cazuta le face pe TOATE „necitit”, nu „fara abonament”", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  baza.cade("abonamente_magazin", "select");
  const pe = await abonamenteleMagazinelor(db, [cuRand, faraRand]);
  assert.equal(pe.necitite, true);
  assert.equal(pe.deLa(cuRand).stare, "necitit");
  assert.equal(pe.deLa(faraRand).stare, "necitit", "altfel un cron ar inchide (sau ar scrie) magazine pe o citire cazuta");
});

test("mai multe magazine, de pe cont: planul proprietarului fiecaruia", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  await contNou(baza, "bob", { plan: "ultra", plan_expires_at: peste(5) });
  const alLuiBob = await magazinNou(baza, "bob");
  dePeCont(baza);
  const pe = await abonamenteleMagazinelor(db, [cuRand, faraRand, alLuiBob]);
  assert.equal(pe.deLa(cuRand).plan, "basic");
  assert.equal(pe.deLa(faraRand).plan, "basic");
  assert.equal(pe.deLa(alLuiBob).plan, "ultra");
});

test("limita de produse se numara pe MAGAZIN; de pe cont, peste toate magazinele proprietarului", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  assert.equal(await numaraProduseleMagazinului(db, cuRand), 2);
  assert.equal(await numaraProduseleMagazinului(db, faraRand), 1);
  /* De pe cont planul e unul singur: numarate pe magazin, al doilea magazin ar fi dublat limita. */
  dePeCont(baza);
  assert.equal(await numaraProduseleMagazinului(db, cuRand), 3);
  assert.equal(await numaraProduseleMagazinului(db, faraRand), 3);
});

test("plata care asteapta un magazin: cea mai buna a contului; de pe cont, planul contului", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana", { plan: "ultra", plan_expires_at: peste(7), stripe_customer_id: "cus_cont" });
  assert.equal(await abonamentulInAsteptare(db, "ana"), null, "pe magazin: nimic nu asteapta");

  await baza.from("abonamente_magazin").insert([
    { cont_in_asteptare: "ana", plan: "ultra", plan_expires_at: peste(-3), stripe_customer_id: "cus_expirat" },
    { cont_in_asteptare: "ana", plan: "basic", plan_expires_at: peste(20), stripe_customer_id: "cus_platit" },
    { cont_in_asteptare: "bob", plan: "premium", plan_expires_at: peste(99), stripe_customer_id: "cus_bob" },
  ]);
  const a = await abonamentulInAsteptare(db, "ana");
  assert.equal(a?.plan, "basic", "cel platit si neexpirat, nu planul mai mare dar expirat; si nu al altui om");
  assert.equal(await clientulStripeAlPlatii(db, "ana", null), "cus_platit");

  dePeCont(baza);
  assert.equal((await abonamentulInAsteptare(db, "ana"))?.plan, "ultra", "de pe cont: planul contului, ca inainte");
  assert.equal(await clientulStripeAlPlatii(db, "ana", null), "cus_cont");
});

test("clientul Stripe al unei plati pentru un magazin: al lui, daca nu e impartit cu alt rand", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  assert.equal(await clientulStripeAlPlatii(db, "ana", cuRand), "cus_magazin");
  assert.equal(await clientulStripeAlPlatii(db, "ana", faraRand), null, "n-a platit niciodata: client nou");

  /* Acelasi client pe doua randuri (cont vechi, abonament comun): magazinul care plateste separat primeste client nou. */
  await baza.from("abonamente_magazin").insert({ business_id: faraRand, plan: "premium", stripe_customer_id: "cus_magazin" });
  assert.equal(await clientulStripeAlPlatii(db, "ana", cuRand), null);

  /* De pe cont: clientul contului, mereu, ca inainte de E3. */
  dePeCont(baza);
  assert.equal(await clientulStripeAlPlatii(db, "ana", cuRand), "cus_cont");
});

test("stergerea contului: TOTI clientii Stripe ai omului (magazine, plati care asteapta, coloana veche)", async () => {
  const { baza, db } = await anaCuDouaMagazine();
  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "ana", plan: "basic", stripe_customer_id: "cus_asteapta" });
  await contNou(baza, "bob", { stripe_customer_id: "cus_bob" });

  const { clienti, necitit } = await clientiiStripeAiContului(db, "ana");
  assert.deepEqual([...clienti].sort(), ["cus_asteapta", "cus_cont", "cus_magazin"]);
  assert.equal(necitit, false);

  baza.cade("abonamente_magazin", "select");
  assert.equal((await clientiiStripeAiContului(db, "ana")).necitit, true, "o lista care poate fi incompleta se spune");
  assert.equal(await contulClientuluiStripe(db, "cus_bob"), "bob");
  assert.equal(await contulClientuluiStripe(db, "cus_necunoscut"), null);
});

test("toate abonamentele, cu proprietarii lor; de pe cont, cate unul pentru fiecare magazin", async () => {
  const { baza, db, cuRand, faraRand } = await anaCuDouaMagazine();
  await contNou(baza, "bob", { plan: "ultra", plan_expires_at: peste(5), stripe_customer_id: "cus_bob" });
  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "bob", plan: "ultra", plan_expires_at: peste(5) });

  const peMagazin = await toateAbonamentele(db);
  assert.deepEqual(peMagazin.map((a) => [a.business_id, a.cont, a.plan]), [[cuRand, "ana", "premium"], [null, "bob", "ultra"]]);

  dePeCont(baza);
  const peCont = await toateAbonamentele(db);
  assert.deepEqual(peCont.map((a) => [a.business_id, a.cont, a.plan]), [[cuRand, "ana", "basic"], [faraRand, "ana", "basic"], [null, "bob", "ultra"]],
    "ambele magazine ale Anei cu planul contului; Bob, fara magazin dar cu plan platit, „in asteptare”");
});

test("⚠ lista tuturor abonamentelor ARUNCA la o citire cazuta: o lista pe jumatate nu se poate deosebi de una intreaga", async () => {
  const { baza, db } = await anaCuDouaMagazine();
  baza.cade("abonamente_magazin", "select", "timeout");
  await assert.rejects(toateAbonamentele(db), /abonamentele nu s-au putut citi: timeout/);
  baza.cade("businesses", "select", "timeout");
  await assert.rejects(planurileConturilor(db), /magazinele nu s-au putut citi/);
});

/**
 * Maria, ca primul cont adunat din productie (01.12.2026): trei magazine platite separat. Coloanele de pe cont il
 * oglindesc pe cel mai VECHI (`basic`); al doilea e `ultra`, al treilea `premium`, fiecare cu randul si clientul lui.
 */
async function mariaCuTreiMagazinePlatiteSeparat() {
  const baza = bazaAbonamente();
  baza.tabel("products");
  await contNou(baza, "maria", { plan: "basic", plan_expires_at: peste(13), stripe_customer_id: "cus_vechi", plan_interval: "monthly" });
  const vechi = await magazinNou(baza, "maria");
  const mare = await magazinNou(baza, "maria");
  const mijlociu = await magazinNou(baza, "maria");
  await baza.from("abonamente_magazin").insert([
    { business_id: vechi, plan: "basic", plan_interval: "monthly", plan_expires_at: peste(13), stripe_customer_id: "cus_vechi" },
    { business_id: mare, plan: "ultra", plan_interval: "monthly", plan_expires_at: peste(23), stripe_customer_id: "cus_mare" },
    { business_id: mijlociu, plan: "premium", plan_interval: "monthly", plan_expires_at: peste(23), stripe_customer_id: "cus_mijlociu" },
  ]);
  await baza.from("products").insert([
    { id: "v1", business_id: vechi }, { id: "m1", business_id: mare }, { id: "m2", business_id: mare }, { id: "m3", business_id: mare },
    { id: "j1", business_id: mijlociu }, { id: "j2", business_id: mijlociu },
  ]);
  return { baza, db: client(baza), vechi, mare, mijlociu };
}

test("⚠⚠ de pe cont: un magazin platit separat isi citeste planul LUI, nu pe al celui mai vechi magazin al contului", async () => {
  const { baza, db, vechi, mare, mijlociu } = await mariaCuTreiMagazinePlatiteSeparat();
  dePeCont(baza);

  /* Cel mai vechi e chiar cel pe care il descriu coloanele contului. */
  assert.deepEqual(await abonamentulMagazinului(db, vechi), {
    stare: "citit", plan: "basic", plan_interval: "monthly", plan_expires_at: peste(13), payment_failed_at: null,
    stripe_customer_id: "cus_vechi", stripe_subscription_id: null,
  });
  /* Celelalte doua nu pot fi descrise de cont: citite de pe el, un magazin Ultra ar fi fost tratat ca Basic. */
  assert.equal(await planulMagazinului(db, mare), "ultra");
  assert.equal((await abonamentulMagazinului(db, mare)).plan_expires_at, peste(23));
  assert.equal(await planulMagazinului(db, mijlociu), "premium");
  assert.equal(await clientulStripeAlMagazinului(db, mare), "cus_mare", "si clientul de plata e al magazinului");

  const pe = await abonamenteleMagazinelor(db, [mare, vechi, mijlociu]);
  assert.deepEqual([pe.deLa(vechi).plan, pe.deLa(mare).plan, pe.deLa(mijlociu).plan], ["basic", "ultra", "premium"]);
  assert.equal(pe.necitite, false);
  /* Si cand lista cere doar un magazin al contului, „e cel mai vechi?” se afla tot de la baza. */
  assert.equal((await abonamenteleMagazinelor(db, [mare])).deLa(mare).plan, "ultra");
  assert.equal((await abonamenteleMagazinelor(db, [vechi])).deLa(vechi).plan, "basic");

  /* Limita de produse: fiecare magazin platit separat se numara singur, fata de planul lui. */
  assert.equal(await numaraProduseleMagazinului(db, vechi), 1);
  assert.equal(await numaraProduseleMagazinului(db, mare), 3);
  assert.equal(await numaraProduseleMagazinului(db, mijlociu), 2);

  const toate = await toateAbonamentele(db);
  assert.deepEqual(toate.map((a) => [a.business_id, a.cont, a.plan]), [[vechi, "maria", "basic"], [mare, "maria", "ultra"], [mijlociu, "maria", "premium"]]);
  assert.equal((await planurileConturilor(db)).get("maria")?.plan, "ultra", "in admin, contul se arata cu cel mai bun plan al lui");
  assert.equal((await abonamentulDeAratatAlContului(db, "maria"))?.plan, "ultra");
});

test("⚠ de pe cont: un magazin fara rand al lui ramane acoperit de planul contului, ca inainte de E3", async () => {
  const { baza, db, vechi, mare, mijlociu } = await mariaCuTreiMagazinePlatiteSeparat();
  baza.sterge("abonamente_magazin", (r) => r.business_id === mijlociu);
  dePeCont(baza);

  assert.equal(await planulMagazinului(db, mijlociu), "basic", "n-are rand: il acopera planul contului");
  assert.equal(await planulMagazinului(db, mare), "ultra", "cel cu rand ramane pe al lui");
  /* Magazinele acoperite de planul contului se numara impreuna (altfel al doilea ar dubla limita). */
  assert.equal(await numaraProduseleMagazinului(db, vechi), 3);
  assert.equal(await numaraProduseleMagazinului(db, mijlociu), 3);
  assert.equal(await numaraProduseleMagazinului(db, mare), 3, "trei produse, toate ale lui");
});

test("⚠ de pe cont, cu tabelul abonamentelor cazut: planul contului pentru toate (e iesirea de urgenta tocmai pentru ziua aceea)", async () => {
  const { baza, db, vechi, mare, mijlociu } = await mariaCuTreiMagazinePlatiteSeparat();
  dePeCont(baza);
  baza.cade("abonamente_magazin", "select");
  assert.equal(await planulMagazinului(db, mare), "basic", "„necitit” ar fi insemnat limitele planului gratuit");
  baza.cade("abonamente_magazin", "select");
  const pe = await abonamenteleMagazinelor(db, [vechi, mare, mijlociu]);
  assert.equal(pe.necitite, false);
  assert.deepEqual([pe.deLa(vechi).plan, pe.deLa(mare).plan, pe.deLa(mijlociu).plan], ["basic", "basic", "basic"]);
  /* Magazinele NU se pot citi: atunci chiar nu se stie nimic. */
  baza.cade("businesses", "select");
  assert.equal((await abonamentulMagazinului(db, mare)).stare, "necitit");
});

test("⚠⚠ stergerea contului dupa o mutare de proprietate: clientul magazinului dat NU mai e al fostului proprietar", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  /* Ana si-a platit magazinul inainte de E3: clientul e si pe cont, si pe randul magazinului. Apoi magazinul trece la Bob. */
  await contNou(baza, "ana", { stripe_customer_id: "cus_magazin" });
  await contNou(baza, "bob", { stripe_customer_id: "cus_bob" });
  const magazin = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({ business_id: magazin, plan: "premium", stripe_customer_id: "cus_magazin" });
  assert.deepEqual((await clientiiStripeAiContului(db, "ana")).clienti, ["cus_magazin"], "cat e al ei, stergerea contului il opreste");

  baza.schimba("businesses", (r) => r.id === magazin, { user_id: "bob" });
  assert.deepEqual(await clientiiStripeAiContului(db, "ana"), { clienti: [], necitit: false },
    "abonamentul il plateste acum Bob: stergerea contului Anei nu are voie sa i-l anuleze");
  assert.deepEqual((await clientiiStripeAiContului(db, "bob")).clienti.sort(), ["cus_bob", "cus_magazin"], "la Bob, da");

  /* Un client de pe cont care nu mai apare pe niciun rand ramane al omului (abonament de dinaintea randurilor). */
  await contNou(baza, "carmen", { stripe_customer_id: "cus_vechi_de_tot" });
  assert.deepEqual((await clientiiStripeAiContului(db, "carmen")).clienti, ["cus_vechi_de_tot"]);

  /* La fel o plata care asteapta magazinul ALTUI cont, pe acelasi client: nu e a ei. */
  await contNou(baza, "dana", { stripe_customer_id: "cus_asteapta" });
  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "bob", plan: "basic", stripe_customer_id: "cus_asteapta" });
  assert.deepEqual((await clientiiStripeAiContului(db, "dana")).clienti, []);
});

test("⚠ „nu stiu al cui e clientul de pe cont” se spune: lista e declarata incompleta, iar clientul ramane neatins", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana", { stripe_customer_id: "cus_de_verificat" });
  /* Ana n-are magazine, deci tabelul e citit de doua ori: platile care asteapta, apoi „al cui e clientul de pe cont”. */
  baza.cade("abonamente_magazin", "select", "baza a cazut", 2);
  assert.deepEqual(await clientiiStripeAiContului(db, "ana"), { clienti: [], necitit: true });
  /* Dupa ce baza isi revine: e al ei (nu apare pe niciun rand) si lista e intreaga. */
  assert.deepEqual(await clientiiStripeAiContului(db, "ana"), { clienti: ["cus_de_verificat"], necitit: false });
});

test("planul de aratat pe cont: cel mai bun dintre magazinele lui si platile care asteapta", async () => {
  const { baza, db } = await anaCuDouaMagazine();
  assert.equal((await planurileConturilor(db)).get("ana")?.plan, "premium");
  assert.equal((await abonamentulDeAratatAlContului(db, "ana"))?.plan, "premium");
  assert.equal(await abonamentulDeAratatAlContului(db, "cineva"), null);

  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "ana", plan: "ultra", plan_expires_at: peste(30) });
  assert.equal((await abonamentulDeAratatAlContului(db, "ana"))?.plan, "ultra");

  dePeCont(baza);
  assert.equal((await abonamentulDeAratatAlContului(db, "ana"))?.plan, "basic", "de pe cont: planul contului");
  assert.equal((await planurileConturilor(db)).get("ana")?.plan, "basic");
});

test("⚠ de pe cont: plata pentru INCA un magazin nu refoloseste clientul Stripe al primului", async () => {
  /*
   * 01.12.2026. In starea „de pe cont”, „plata care asteapta un magazin” e planul contului, cu clientul celui mai
   * vechi magazin al omului. Refolosit la „Adaugă un magazin”, clientul ar fi ajuns impartit intre doua magazine: la
   * stergerea primului, abonamentul lui n-ar mai fi fost anulat (`abonamenteleDeAnulatLaStergere` nu atinge un client
   * care mai tine si alt rand), iar omul ar fi platit mai departe pentru un magazin sters.
   */
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana", { plan: "basic", plan_expires_at: peste(10), stripe_customer_id: "cus_cont", plan_interval: "monthly" });
  await contNou(baza, "bob", { plan: "basic", plan_expires_at: peste(10), stripe_customer_id: "cus_bob", plan_interval: "monthly" });
  await magazinNou(baza, "ana");
  dePeCont(baza);

  assert.equal((await abonamentulInAsteptare(db, "ana"))?.stripe_customer_id, "cus_cont", "planul contului e „plata care asteapta”, ca inainte");
  assert.equal(await clientulStripeAlPlatii(db, "ana", null), null, "Ana are deja un magazin: al doilea isi primeste clientul lui");
  /* Bob a platit la inscriere si inca n-are magazin: plata reluata refoloseste clientul, ca sa nu se dubleze. */
  assert.equal(await clientulStripeAlPlatii(db, "bob", null), "cus_bob");

  /* Daca magazinele nu se pot citi, nu se refoloseste: un client nou in plus e mai ieftin decat unul impartit. */
  baza.cade("businesses", "select");
  assert.equal(await clientulStripeAlPlatii(db, "bob", null), null);
});
