import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { abonamentul, bazaAbonamente, client, contNou, magazinNou } from "./baza-de-proba";
import { laFacturaPlatita, laPlataEsuata, omulEvenimentului } from "./evenimente-stripe";

/*
 * OMUL UNUI EVENIMENT DE PLATA E PROPRIETARUL DE ACUM AL MAGAZINULUI (01.12.2026).
 *
 * Gasit la prima mutare de proprietate din productie: trei magazine ale aceluiasi comerciant au fost adunate pe un
 * singur cont. Abonamentele lor Stripe poarta in metadate conturile care le-au deschis, adica fostii proprietari, iar
 * webhookul scria pe numele contului din metadate factura fiscala, e-mailul si notificarea de plata esuata si
 * e-mailul de plata recuperata. Planul se prelungea corect (magazinul se gaseste dupa clientul Stripe), dar:
 *   - factura noua nu aparea la proprietar: lista din Setari se citeste cu drepturile omului, dupa `user_id`;
 *   - vestea unei plati esuate ajungea la un cont care nu mai raspunde de magazin.
 * La fel cand plata o deschide un administrator din echipa: contul din metadate e un membru, nu proprietarul.
 *
 * Doua jumatati, ca la celelalte probe ale webhookului: regula se probeaza chemand-o, pe baza din memorie; ruta (care
 * cere semnatura Stripe si nu ruleaza in nicio proba) se citeste, ca sa nu se intoarca la contul din metadate.
 */

const ZI = 86_400_000;
const ACUM = Date.now();
const peste = (zile: number) => new Date(ACUM + zile * ZI).toISOString();
const stripeTacut = async () => { throw new Error("Stripe nu raspunde"); };

/** Ana si-a platit magazinul inainte de E3 (metadate fara magazin), apoi magazinul a trecut la Bob. */
async function magazinMutat() {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana", { plan: "basic", plan_expires_at: peste(3), stripe_customer_id: "cus_ana", plan_interval: "monthly" });
  await contNou(baza, "bob");
  const magazin = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({
    business_id: magazin, plan: "basic", plan_interval: "monthly", plan_expires_at: peste(3), stripe_customer_id: "cus_ana",
  });
  /* Mutarea proprietatii: abonamentul ramane al magazinului, cu clientul si metadatele de la Ana. */
  baza.schimba("businesses", (r) => r.id === magazin, { user_id: "bob" });
  const eveniment = { metadata: { user_id: "ana", plan: "basic", interval: "monthly" }, customerId: "cus_ana", subscriptionId: "sub_ana" };
  return { baza, db, magazin, eveniment };
}

test("magazinul platit are un singur proprietar: el e omul, oricine ar fi deschis plata", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const unu = await magazinNou(baza, "ana");
  const doi = await magazinNou(baza, "ana");

  assert.equal(await omulEvenimentului(db, [unu], "ana"), "ana", "proprietarul a platit");
  assert.equal(await omulEvenimentului(db, [unu], "membrul-care-a-platit"), "ana", "a platit un administrator din echipa");
  assert.equal(await omulEvenimentului(db, [unu, doi], "altcineva"), "ana", "un abonament vechi, pe doua magazine ale aceluiasi om");
});

test("fara magazin, cu proprietari diferiti ori cu baza cazuta: contul din eveniment, ca pana acum", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  await contNou(baza, "bob");
  const alAnei = await magazinNou(baza, "ana");
  const alLuiBob = await magazinNou(baza, "bob");

  assert.equal(await omulEvenimentului(db, [], "ana"), "ana", "plata care inca isi asteapta magazinul");
  /* Contul din eveniment e aici un AL TREILEA om, ca „primul proprietar gasit” sa nu treaca drept raspuns bun. */
  assert.equal(await omulEvenimentului(db, [alAnei, alLuiBob], "cel-care-a-platit"), "cel-care-a-platit", "nu se alege la intamplare intre doi proprietari");
  assert.equal(await omulEvenimentului(db, [alLuiBob, alAnei], "cel-care-a-platit"), "cel-care-a-platit", "in nicio ordine");
  assert.equal(await omulEvenimentului(db, ["00000000-0000-4000-8000-999999999999"], "ana"), "ana", "magazinul nu mai exista");

  baza.cade("businesses", "select");
  assert.equal(await omulEvenimentului(db, [alLuiBob], "ana"), "ana", "„nu stiu” nu muta vestea la altcineva");
  assert.equal(await omulEvenimentului(db, [alLuiBob], "ana"), "bob", "dupa ce baza isi revine, raspunsul e iar cel adevarat");
});

test("⚠⚠ dupa o mutare de proprietate: reinnoirea prelungeste planul magazinului, iar omul ei e proprietarul NOU", async () => {
  const { baza, db, magazin, eveniment } = await magazinMutat();

  const urmare = await laFacturaPlatita(db, stripeTacut, { ...eveniment, subscriptionCreated: 100, plan: "basic", interval: "monthly", expiraLa: peste(33) });
  assert.deepEqual(urmare, { fel: "scris", magazine: [magazin] }, "magazinul se gaseste dupa clientul Stripe, nu dupa contul din metadate");
  assert.equal(abonamentul(baza, magazin)?.plan_expires_at, peste(33));
  assert.equal(abonamentul(baza, magazin)?.stripe_subscription_id, "sub_ana");

  assert.equal(await omulEvenimentului(db, urmare.fel === "scris" ? urmare.magazine : [], "ana"), "bob");
  /* Oglinda de pe cont urmeaza si ea proprietarul de acum: planul apare pe contul lui Bob, nu se intoarce la Ana. */
  assert.equal(baza.randuri("users_profile").find((r) => r.id === "bob")?.plan_expires_at, peste(33));
  assert.equal(baza.randuri("users_profile").find((r) => r.id === "ana")?.plan_expires_at, peste(3), "contul Anei nu mai e atins");
});

test("⚠ si plata esuata: semnul se aprinde pe magazin, iar vestea e a proprietarului nou", async () => {
  const { baza, db, magazin, eveniment } = await magazinMutat();
  const laOra = new Date(ACUM).toISOString();

  const urmare = await laPlataEsuata(db, { ...eveniment, laOra });
  assert.deepEqual(urmare, { fel: "scris", magazine: [magazin] });
  assert.equal(abonamentul(baza, magazin)?.payment_failed_at, laOra);
  assert.equal(await omulEvenimentului(db, urmare.fel === "scris" ? urmare.magazine : [], "ana"), "bob");
});

// ───────────────────────────── ruta ─────────────────────────────

const ruta = readFileSync("src/app/api/stripe/webhook/route.ts", "utf8");
const REINNOIRE = 'if (event.type === "invoice.payment_succeeded")';
const ESEC = 'if (event.type === "invoice.payment_failed")';

/** Corpul unei ramuri a webhookului, pana la marcajul urmator (sau pana la capatul fisierului). */
function ramura(dela: string, panaLa?: string): string {
  const i = ruta.indexOf(dela);
  assert.notEqual(i, -1, `n-am gasit ramura ${dela}`);
  const j = panaLa ? ruta.indexOf(panaLa, i + dela.length) : ruta.length;
  assert.notEqual(j, -1, `n-am gasit sfarsitul ramurii ${dela}`);
  return ruta.slice(i, j);
}

test("⚠⚠ ruta: reinnoirea si plata esuata scriu omului de ACUM, nu contului din metadatele abonamentului", () => {
  const reinnoire = ramura(REINNOIRE, ESEC);
  const esec = ramura(ESEC);

  /* Omul se afla DUPA ce se stie al caror magazine e evenimentul, din ele. */
  assert.match(reinnoire, /const omul = await omulEvenimentului\(admin, magazinePlatite, userId\);/);
  assert.ok(reinnoire.indexOf("await laFacturaPlatita(") < reinnoire.indexOf("await omulEvenimentului("), "intai planul, apoi omul");
  assert.match(esec, /const omul = await omulEvenimentului\(admin, urmare\.magazine, userId\);/);
  assert.ok(esec.indexOf("await laPlataEsuata(") < esec.indexOf("await omulEvenimentului("), "intai semnul, apoi omul");

  /* Factura fiscala, pe numele lui (de `user_id`-ul ei atarna cine o vede in Setari). */
  assert.match(reinnoire, /after\(\(\) => emitSubscriptionInvoice\(admin, invoice, \{ userId: omul, /);
  assert.match(ruta, /const \{ error: invoiceError \} = await admin\.from\("invoices"\)\.insert\(\{\s*user_id: userId,/,
    "functia facturii scrie randul pe numele primit, deci cel dat de ramura");
  /* Notificarea de plata esuata, a lui si a magazinului. */
  assert.match(esec, /\.insert\(\{\s*user_id: omul,\s*business_id: magazinRestant,/);

  /* Nimic despre OM nu se mai citeste si nu se mai scrie dupa contul din metadate, in niciuna dintre cele doua ramuri. */
  for (const [nume, corp] of [["reinnoirea", reinnoire], ["plata esuata", esec]] as const) {
    assert.doesNotMatch(corp, /getUserById\(userId\)/, `${nume}: adresa de e-mail se ia de la proprietarul de acum`);
    assert.doesNotMatch(corp, /\.eq\("user_id", userId\)/, `${nume}: notificarile se cauta la proprietarul de acum`);
    assert.doesNotMatch(corp, /\.eq\("id", userId\)/, `${nume}: numele din e-mail e al proprietarului de acum`);
    assert.doesNotMatch(corp, /user_id: userId,/, `${nume}: nimic nu se scrie pe numele contului din metadate`);
    assert.equal(corp.split("getUserById(omul)").length - 1, 1, `${nume}: o singura adresa, a omului`);
  }
});

/*
 * PLATA UNUI DOMENIU (01.12.2026). Aceeasi regula, alt eveniment: plata o poate deschide un membru al echipei cu voie
 * la abonament, iar `domain_orders`, `domains` si factura se citesc cu drepturile omului, dupa `user_id`, si se muta
 * odata cu proprietatea magazinului. Scrise pe numele membrului, proprietarul nu si-ar fi vazut domeniul in „Domeniile
 * tale”, iar contul membrului, sters, ar fi luat randurile cu el (`on delete cascade`).
 */
test("⚠ ruta: comanda si factura unui domeniu se scriu pe numele proprietarului de ACUM al magazinului", () => {
  const domeniu = ramura('if (session.metadata?.type === "domain_order")', "// ── Subscription plan payment");

  assert.match(domeniu, /const omul = await omulEvenimentului\(admin, \[business_id\], user_id\);/);
  assert.match(domeniu, /const orderRow = \{\s*user_id: omul,\s*business_id,/, "comanda, pe numele proprietarului");
  assert.match(domeniu, /after\(\(\) => emitDomainOrderInvoice\(admin, \{\s*userId: omul,\s*businessId: business_id,/, "factura, la fel");
  assert.ok(domeniu.indexOf("await omulEvenimentului(") < domeniu.indexOf("const orderRow = {"), "omul se afla inaintea scrierii comenzii");
  /* Platitorul din metadate mai apare numai ca intrare a regulii si in verificarea metadatelor. */
  assert.doesNotMatch(domeniu, /\buser_id,\s*business_id,\s*domain,\s*tld,\s*period: periodYears/, "comanda nu se mai scrie pe numele platitorului");
  assert.doesNotMatch(domeniu, /userId: user_id\b/);

  /* Finalizarea comenzii (din Admin) pune domeniul pe numele de pe comanda, deci tot al proprietarului. */
  const finalizare = readFileSync("src/app/api/admin/domain-orders/route.ts", "utf8");
  assert.match(finalizare, /const domainRow = \{\s*business_id: order\.business_id,\s*user_id: order\.user_id,/);
  /* Iar functia facturii scrie randul pe numele primit. */
  assert.match(ruta, /const \{ error: invoiceError \} = await admin\.from\("invoices"\)\.insert\(\{\s*user_id: o\.userId,\s*business_id: o\.businessId,\s*plan: "domain",/);
});

test("regula, la plata unui domeniu: proprietarul magazinului; daca magazinul nu se poate citi, platitorul", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "ana");
  const magazin = await magazinNou(baza, "ana");

  assert.equal(await omulEvenimentului(db, [magazin], "ana"), "ana", "a platit proprietarul: nimic nu se schimba");
  assert.equal(await omulEvenimentului(db, [magazin], "membrul-cu-voie-la-abonament"), "ana", "a platit un membru al echipei");
  baza.cade("businesses", "select");
  assert.equal(await omulEvenimentului(db, [magazin], "membrul-cu-voie-la-abonament"), "membrul-cu-voie-la-abonament", "comanda platita nu se pierde: ramane pe platitor");
});

test("anularea abonamentului anunta tot proprietarii de acum (era asa dinainte; proba o tine)", () => {
  const anulare = ramura('if (event.type === "customer.subscription.deleted")', REINNOIRE);
  assert.match(anulare, /const \{ data: proprietari \} = await admin\.from\("businesses"\)\.select\("user_id"\)\.in\("id", magazineInGratie\);/);
  assert.match(anulare, /for \(const userId of deAnuntat\) \{/);
});
