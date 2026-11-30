import test from "node:test";
import assert from "node:assert/strict";

import {
  indiciiDinMetadate, magazineleAbonamentuluiAnulat, magazineleTintei, metadateleMagazinului,
  randulUrmeazaAbonamentul, seAnuleazaLaSchimbare,
} from "./eveniment";

/* Regulile PURE ale webhookului Stripe despre „al cui e evenimentul” (etapa E3 din docs/magazine-si-roluri/PLAN.md). */

const MAGAZIN = "11111111-1111-4111-8111-111111111111";
const ALT_MAGAZIN = "22222222-2222-4222-8222-222222222222";
const rand = (id: string, businessId: string | null, abonament: string | null, cont: string | null = null) =>
  ({ id, business_id: businessId, cont_in_asteptare: cont, stripe_subscription_id: abonament });

test("metadatele unei plati: magazinul platit, sau semnul ca magazinul se creeaza dupa plata", () => {
  assert.deepEqual(metadateleMagazinului({ id: MAGAZIN }), { business_id: MAGAZIN });
  assert.deepEqual(metadateleMagazinului(null), { magazin_nou: "1" });
});

test("indiciile se citesc inapoi din ce a scris ruta de plata (cap-coada)", () => {
  const cuMagazin = indiciiDinMetadate({ user_id: "u1", plan: "basic", ...metadateleMagazinului({ id: MAGAZIN }) }, "cus_1", "sub_1");
  assert.deepEqual(cuMagazin, { businessId: MAGAZIN, magazinNou: false, userId: "u1", customerId: "cus_1", subscriptionId: "sub_1" });

  const inainteDeMagazin = indiciiDinMetadate({ user_id: "u1", ...metadateleMagazinului(null) }, "cus_1", "sub_1");
  assert.deepEqual(inainteDeMagazin, { businessId: null, magazinNou: true, userId: "u1", customerId: "cus_1", subscriptionId: "sub_1" });
});

test("un abonament deschis inainte de E3 nu are nici magazin, nici semn: raman contul si clientul Stripe", () => {
  assert.deepEqual(indiciiDinMetadate({ user_id: "u1", plan: "basic", interval: "monthly" }, "cus_1", "sub_1"),
    { businessId: null, magazinNou: false, userId: "u1", customerId: "cus_1", subscriptionId: "sub_1" });
  assert.deepEqual(indiciiDinMetadate(null, null, null),
    { businessId: null, magazinNou: false, userId: null, customerId: null, subscriptionId: null });
  assert.deepEqual(indiciiDinMetadate(undefined, "", ""),
    { businessId: null, magazinNou: false, userId: null, customerId: null, subscriptionId: null });
});

test("⚠ un `business_id` care nu arata a identificator se ignora, nu ajunge la baza", () => {
  /* Metadatele le scriem noi, dar trec prin Stripe si se pot edita din panoul lor. */
  for (const stricat of ["", "1", "magazin", `${MAGAZIN}' or '1'='1`, `${MAGAZIN},${ALT_MAGAZIN}`, "null"]) {
    assert.equal(indiciiDinMetadate({ business_id: stricat, user_id: "u1" }, null, null).businessId, null, stricat);
  }
  assert.equal(indiciiDinMetadate({ business_id: `  ${MAGAZIN}  ` }, null, null).businessId, MAGAZIN, "spatiile de la capete se taie");
});

test("⚠ cand exista si magazinul, si semnul de magazin nou, castiga magazinul", () => {
  const i = indiciiDinMetadate({ business_id: MAGAZIN, magazin_nou: "1", user_id: "u1" }, null, null);
  assert.equal(i.businessId, MAGAZIN);
  assert.equal(i.magazinNou, false);
  assert.equal(indiciiDinMetadate({ magazin_nou: "da" }, null, null).magazinNou, false, "doar „1” e semnul");
});

test("magazinele unei tinte: randurile gasite plus cele de creat, fara dubluri", () => {
  const t = magazineleTintei({
    randuri: [rand("r1", "m1", null), rand("r2", null, null, "u9"), rand("r3", "m1", null)],
    deCreat: [{ business_id: "m2" }, { cont_in_asteptare: "u8" }, { business_id: "m1" }],
  });
  assert.deepEqual(t, { magazine: ["m1", "m2"], conturiInAsteptare: ["u9", "u8"] });
  assert.deepEqual(magazineleTintei({ randuri: [], deCreat: [] }), { magazine: [], conturiInAsteptare: [] });
});

test("randul urmeaza abonamentul evenimentului cand nu e legat de altul", () => {
  assert.equal(randulUrmeazaAbonamentul({ stripe_subscription_id: null }, "sub_1"), true, "rand copiat de pe cont, nelegat inca");
  assert.equal(randulUrmeazaAbonamentul({ stripe_subscription_id: "sub_1" }, "sub_1"), true, "legat chiar de acesta");
  assert.equal(randulUrmeazaAbonamentul({ stripe_subscription_id: "sub_1" }, null), true, "evenimentul nu-si cunoaste abonamentul");
  assert.equal(randulUrmeazaAbonamentul({ stripe_subscription_id: "sub_vechi" }, "sub_1"), false, "legat de altul: hotaraste Stripe");
});

test("⚠ la anulare intra in gratie doar magazinele ale caror randuri nu sunt legate de ALT abonament", () => {
  const tinta = {
    randuri: [rand("r1", "m1", "sub_anulat"), rand("r2", "m2", "sub_nou"), rand("r3", "m3", null), rand("r4", null, "sub_anulat", "u1")],
    deCreat: [{ business_id: "m4" }],
  };
  assert.deepEqual(magazineleAbonamentuluiAnulat(tinta, "sub_anulat"), ["m1", "m3", "m4"]);
  /* O plata care isi asteapta magazinul nu are ce suspenda. */
  assert.deepEqual(magazineleAbonamentuluiAnulat({ randuri: [rand("r4", null, "sub_anulat", "u1")], deCreat: [] }, "sub_anulat"), []);
});

test("la schimbarea planului se anuleaza abonamentul vechi al ACELUIASI magazin", () => {
  assert.equal(seAnuleazaLaSchimbare({ business_id: MAGAZIN }, MAGAZIN, false), true);
  assert.equal(seAnuleazaLaSchimbare({ business_id: MAGAZIN }, MAGAZIN, true), true, "chiar daca clientul mai tine si alte randuri");
});

test("⚠⚠ abonamentul ALTUI magazin de pe acelasi client nu se anuleaza niciodata", () => {
  assert.equal(seAnuleazaLaSchimbare({ business_id: ALT_MAGAZIN }, MAGAZIN, false), false);
  assert.equal(seAnuleazaLaSchimbare({ business_id: ALT_MAGAZIN }, null, false), false, "nici cand plata de acum e pentru un magazin nou");
});

test("un abonament vechi fara magazin in metadate: se anuleaza, ca inainte de E3, daca e singurul al clientului", () => {
  assert.equal(seAnuleazaLaSchimbare({ user_id: "u1", plan: "basic" }, MAGAZIN, false), true, "planul vechi al unui cont cu un singur magazin");
  assert.equal(seAnuleazaLaSchimbare(null, MAGAZIN, false), true);
  assert.equal(seAnuleazaLaSchimbare({ magazin_nou: "1" }, null, false), true, "o plata reluata inainte de a crea magazinul");
});

test("⚠ un client Stripe impartit de mai multe magazine nu-si pierde abonamentul comun cand unul plateste separat", () => {
  assert.equal(seAnuleazaLaSchimbare({ user_id: "u1", plan: "ultra" }, MAGAZIN, true), false);
  assert.equal(seAnuleazaLaSchimbare(undefined, null, true), false);
});
