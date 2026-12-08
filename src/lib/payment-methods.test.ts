import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { checkoutPaymentMethods, computeCardDiscount, computeCodFee, codFeeInStoreMode, isCardPaymentMethod, metodeLaComanda, normalizePaymentMethod, parseCodFeeConfig, processorReadiness, PAYMENT_METHOD_DEFAULT_LABELS, PAYMENT_PROCESSOR_TYPES, RUTA_PORNIRE_PLATA, sanitizeCodFeeConfig, verificaMetodaPlata, METODA_NEOFERITA, type CodFeeConfig } from "./payment-methods";
import { computeVat } from "./utils/vat";
import { certificatDeProba, perecheDeProba } from "./gpwebpay/chei-de-proba";

/**
 * Taxa la plata ramburs. Partea care merita teste nu e semnul (aduna, nu scade),
 * ci TVA-ul: comerciantul scrie „10 lei" si alege daca cei 10 lei contin sau nu
 * TVA, iar magazinul poate lucra el insusi in oricare din cele doua regimuri. Sunt
 * patru combinatii, iar trei dintre ele cer o conversie — gresita, clientul
 * plateste alt pret decat a vrut comerciantul.
 */

const TVA_INCLUS = { vat_enabled: true, vat_rate: 19, prices_include_vat: true };
const TVA_EXCLUS = { vat_enabled: true, vat_rate: 19, prices_include_vat: false };
const FARA_TVA = { vat_enabled: false, vat_rate: 19, prices_include_vat: true };

const FIXA = (value: number, includesVat: boolean): CodFeeConfig => ({
  enabled: true, type: "fixed", value, amount_includes_vat: includesVat,
});

test("cand comerciantul si magazinul spun acelasi lucru, nu se converteste nimic", () => {
  assert.equal(codFeeInStoreMode(10, true, TVA_INCLUS), 10);
  assert.equal(codFeeInStoreMode(10, false, TVA_EXCLUS), 10);
});

test("suma cu TVA intr-un magazin care lucreaza in net se desface", () => {
  // 11.90 cu TVA => 10.00 fara TVA
  assert.equal(Math.round(codFeeInStoreMode(11.9, true, TVA_EXCLUS) * 100) / 100, 10);
});

test("suma fara TVA intr-un magazin care lucreaza in brut se completeaza", () => {
  assert.equal(Math.round(codFeeInStoreMode(10, false, TVA_INCLUS) * 100) / 100, 11.9);
});

test("cu TVA-ul oprit pe magazin, comutatorul nu are niciun efect", () => {
  assert.equal(codFeeInStoreMode(10, true, FARA_TVA), 10);
  assert.equal(codFeeInStoreMode(10, false, FARA_TVA), 10);
});

test("taxa se aplica DOAR la ramburs", () => {
  assert.equal(computeCodFee(FIXA(10, true), "cash_on_delivery", 100, TVA_INCLUS), 10);
  for (const m of ["stripe", "netopia", "ipay", "klarna", "revolut", null, undefined, ""]) {
    assert.equal(computeCodFee(FIXA(10, true), m, 100, TVA_INCLUS), 0, `metoda ${m}`);
  }
});

test("oprita sau cu valoare zero, taxa e zero", () => {
  assert.equal(computeCodFee({ ...FIXA(10, true), enabled: false }, "cash_on_delivery", 100, TVA_INCLUS), 0);
  assert.equal(computeCodFee(FIXA(0, true), "cash_on_delivery", 100, TVA_INCLUS), 0);
});

test("procentul se aplica pe baza de marfa si ignora comutatorul de TVA", () => {
  const cfg: CodFeeConfig = { enabled: true, type: "percent", value: 2, amount_includes_vat: false };
  // 2% din 250 = 5, in regimul magazinului, indiferent ce spune comutatorul.
  assert.equal(computeCodFee(cfg, "cash_on_delivery", 250, TVA_INCLUS), 5);
  assert.equal(computeCodFee(cfg, "cash_on_delivery", 250, TVA_EXCLUS), 5);
  // Pe o baza zero nu se ia procent din nimic.
  assert.equal(computeCodFee(cfg, "cash_on_delivery", 0, TVA_INCLUS), 0);
});

/**
 * Verificarea care conteaza cu adevarat: cat plateste omul. Se reface aici exact
 * formula serverului (`subtotal + taxa` in baza de TVA, apoi `+ vatAddOn` in
 * total), ca sa se vada ca ambele regimuri ajung la aceeasi suma finala pentru
 * aceeasi intentie a comerciantului.
 */
function totalCuTaxa(marfa: number, cfg: CodFeeConfig, vat: typeof TVA_INCLUS): number {
  const taxa = computeCodFee(cfg, "cash_on_delivery", marfa, vat);
  const { vatAddOn } = computeVat(marfa + taxa, vat);
  return Math.round((marfa + taxa + vatAddOn) * 100) / 100;
}

test("„10 lei cu TVA\" inseamna 10 lei in plus, in orice regim al magazinului", () => {
  // Magazin cu preturi cu TVA inclus: marfa 119 (adica 100 + TVA).
  assert.equal(totalCuTaxa(119, FIXA(10, true), TVA_INCLUS), 129);
  // Acelasi magazin tinut in net: marfa 100 net => 119 platiti, plus 10 cu TVA.
  assert.equal(totalCuTaxa(100, FIXA(10, true), TVA_EXCLUS), 129);
});

test("„10 lei fara TVA\" inseamna 11,90 in plus, in orice regim al magazinului", () => {
  assert.equal(totalCuTaxa(119, FIXA(10, false), TVA_INCLUS), 130.9);
  assert.equal(totalCuTaxa(100, FIXA(10, false), TVA_EXCLUS), 130.9);
});

test("taxa intra in baza de TVA, deci creste si TVA-ul raportat", () => {
  const cfg = FIXA(10, false);
  const taxa = computeCodFee(cfg, "cash_on_delivery", 100, TVA_EXCLUS);
  const faraTaxa = computeVat(100, TVA_EXCLUS).vatAmount;
  const cuTaxa = computeVat(100 + taxa, TVA_EXCLUS).vatAmount;
  assert.equal(faraTaxa, 19);
  assert.equal(cuTaxa, 20.9);
});

test("parsarea respinge gunoiul si pastreaza implicitul „contine TVA\"", () => {
  assert.deepEqual(parseCodFeeConfig(null), { enabled: false, type: "fixed", value: 0, amount_includes_vat: true });
  assert.deepEqual(parseCodFeeConfig("10 lei"), { enabled: false, type: "fixed", value: 0, amount_includes_vat: true });
  // Procent peste 100 se plafoneaza; valoarea negativa devine zero.
  assert.equal(parseCodFeeConfig({ enabled: true, type: "percent", value: 500 }).value, 100);
  assert.equal(parseCodFeeConfig({ enabled: true, type: "fixed", value: -5 }).value, 0);
  // Doar `false` explicit inseamna „fara TVA".
  assert.equal(parseCodFeeConfig({ amount_includes_vat: false }).amount_includes_vat, false);
  assert.equal(parseCodFeeConfig({}).amount_includes_vat, true);
});

/**
 * Metoda de plata era citita in doua feluri in aceeasi functie: bruta la calcule
 * si cu implicit „ramburs" la inserare. O cerere fara campul asta producea o
 * comanda ramburs perfect obisnuita, dar cu taxa zero — comerciantul platea
 * comisionul curierului si nu incasa taxa, fara nimic vizibil nicaieri.
 */
test("orice nu e o metoda cunoscuta devine ramburs, nu altceva", () => {
  assert.equal(normalizePaymentMethod(undefined), "cash_on_delivery");
  assert.equal(normalizePaymentMethod(null), "cash_on_delivery");
  assert.equal(normalizePaymentMethod(""), "cash_on_delivery");
  assert.equal(normalizePaymentMethod("bitcoin"), "cash_on_delivery");
  assert.equal(normalizePaymentMethod(42), "cash_on_delivery");
  assert.equal(normalizePaymentMethod({}), "cash_on_delivery");
  // Cele doua siruri care gasesc ceva pe lantul de prototip al obiectului. Cu o
  // citire simpla urmata de `??`, de aici ieseau functia `Object`, respectiv
  // `Object.prototype`, si mai departe o comanda cu o metoda de plata inexistenta.
  assert.equal(normalizePaymentMethod("constructor"), "cash_on_delivery");
  assert.equal(normalizePaymentMethod("__proto__"), "cash_on_delivery");
  assert.equal(normalizePaymentMethod("toString"), "cash_on_delivery");
});

test("codurile vechi si scrierea cu majuscule ajung la aceeasi metoda", () => {
  assert.equal(normalizePaymentMethod("cod"), "cash_on_delivery");
  assert.equal(normalizePaymentMethod("ramburs"), "cash_on_delivery");
  assert.equal(normalizePaymentMethod(" CASH_ON_DELIVERY "), "cash_on_delivery");
});

test("metodele reale trec neatinse", () => {
  for (const m of ["stripe", "netopia", "ipay", "klarna", "revolut"]) {
    assert.equal(normalizePaymentMethod(m), m);
  }
});

test("dupa normalizare, o cerere fara metoda incaseaza taxa", () => {
  const cfg = FIXA(15, true);
  // Inainte: valoarea bruta `undefined` nu era ramburs, deci taxa 0.
  assert.equal(computeCodFee(cfg, undefined, 300, TVA_INCLUS), 0);
  // Dupa: aceeasi cerere trece prin normalizare si taxa se aplica.
  assert.equal(computeCodFee(cfg, normalizePaymentMethod(undefined), 300, TVA_INCLUS), 15);
});

test("o taxa de zero nu se poate salva ca pornita", () => {
  const s = sanitizeCodFeeConfig({ enabled: true, type: "fixed", value: 0, amount_includes_vat: true });
  assert.equal(s.enabled, false);
  assert.equal(s.value, 0);
});

/* ─── Metoda de plata, verificata fata de ce ofera magazinul ──────────────── */

/**
 * Comanda accepta pana acum orice cod cunoscut, indiferent daca magazinul il
 * ofera. De metoda atarna trei sume, deci „stripe" trimis catre un magazin care
 * are doar ramburs lua reducerea de card si scapa de taxa.
 *
 * Testele astea sunt teste pe APELANT, nu doar pe modul: actiunile de comanda nu
 * se pot incarca in harnas, de aceea decizia intreaga sta in `verificaMetodaPlata`,
 * care primeste exact ce are actiunea (sirul brut si randul de setari) si intoarce
 * exact ce face actiunea.
 */

const NETOPIA_GATA = { netopia_config: { enabled: true, pos_signature: "sig", api_key: "key" } };
const STRIPE_GATA = { stripe_config: { enabled: true, charges_enabled: true, account_id: "acct_1" } };
const DOAR_RAMBURS = { payment_methods: [{ type: "cash_on_delivery", enabled: true }] };

test("procesatorul gata se decide dupa aceleasi campuri peste tot", () => {
  assert.deepEqual(processorReadiness(null),
    { netopia: false, stripe: false, ipay: false, klarna: false, revolut: false, tbi: false, payu: false, viva: false, librapay: false, ingwebpay: false, egenius: false, gpwebpay: false });
  /*
   * UniCredit eGenius (07.12.2026): ID-ul de comerciant, parola API scrisa SI date de acces pe care banca nu le-a
   * refuzat. Parola poate sosi si nedecriptata (`enc.v1.…`, citita cu clientul omului): regula raspunde la fel.
   * Notificarile nu intra in regula: starea platii o afla intrebarea, notificarea doar o grabeste.
   */
  const EGENIUS = { enabled: true, merchant_id: "TESTMAGAZIN01", api_password: "o-parola-de-proba", operatie: "PURCHASE", notificari: false };
  assert.equal(processorReadiness({ egenius_config: EGENIUS }).egenius, true);
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, merchant_id: "MAGAZIN01" } }).egenius, true, "si contul de productie");
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, api_password: "enc.v1.AAAA" } }).egenius, true);
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, operatie: "AUTHORIZE" } }).egenius, true);
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, notificari: true, secret_notificari: "" } }).egenius, true);
  for (const camp of ["merchant_id", "api_password"] as const) {
    assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, [camp]: "" } }).egenius, false, `fara ${camp}`);
  }
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, enabled: false } }).egenius, false);
  assert.equal(processorReadiness({ egenius_config: { ...EGENIUS, merchant_id: "cu spatiu" } }).egenius, false);
  /* ⚠ Cu datele de acces refuzate de banca metoda nu se mai ofera: plata n-ar mai putea porni. */
  const EGENIUS_REFUZATE = { ...EGENIUS, acces_refuzat_la: "2026-12-07T10:00:00.000Z" };
  assert.equal(processorReadiness({ egenius_config: EGENIUS_REFUZATE }).egenius, false);
  const cuEgenius = { ...DOAR_RAMBURS, egenius_config: EGENIUS };
  assert.deepEqual(verificaMetodaPlata("egenius", cuEgenius), { metoda: "egenius" });
  assert.ok("error" in verificaMetodaPlata("egenius", { ...DOAR_RAMBURS, egenius_config: EGENIUS_REFUZATE }));
  assert.ok("error" in verificaMetodaPlata("egenius", DOAR_RAMBURS));
  assert.deepEqual(
    checkoutPaymentMethods(cuEgenius.payment_methods, processorReadiness(cuEgenius)).map((m) => [m.type, m.label]),
    [["cash_on_delivery", "Ramburs la curier"], ["egenius", "Card online (UniCredit eGenius)"]],
  );
  assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.egenius, "Card online (UniCredit eGenius)");
  assert.equal(isCardPaymentMethod("egenius"), true);
  assert.equal(computeCardDiscount({ enabled: true, type: "percent", value: 10 }, "egenius", 200), 20);
  assert.equal(RUTA_PORNIRE_PLATA.egenius, "/api/egenius/start");
  /*
   * BCR GP webpay (07.12.2026): numarul de comerciant, cheia privata si parola ei scrise, un certificat GP webpay care
   * ARATA a certificat SI chei pe care banca nu le-a respins. Regula e a FORMEI (o citeste si browserul): cheia si
   * parola pot sosi nedecriptate (`enc.v1.…`, citite cu clientul omului). Serviciul web nu intra in regula: fara el
   * platile merg, starea lor se afla din raspunsul adus de client. Cheile sunt facute la rulare (`chei-de-proba.ts`).
   */
  const GPE = perecheDeProba();
  const MAGAZIN_GP = perecheDeProba({ parola: "Parola-de-proba_1" });
  const GP = {
    enabled: true, sandbox: true, merchant_number: "9876543210", cheie_privata: MAGAZIN_GP.pemCriptat,
    parola_cheii: "Parola-de-proba_1", cheie_publica_gpe: certificatDeProba(GPE.privata, GPE.publica, { cn: "GPE de proba" }),
  };
  assert.equal(processorReadiness({ gpwebpay_config: GP }).gpwebpay, true);
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, sandbox: false } }).gpwebpay, true, "si mediul real");
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, cheie_privata: "enc.v1.AAAA", parola_cheii: "enc.v1.BBBB" } }).gpwebpay, true);
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, serviciu_web: "nu" } }).gpwebpay, true, "fara serviciu web platile merg");
  for (const camp of ["merchant_number", "cheie_privata", "parola_cheii", "cheie_publica_gpe"] as const) {
    assert.equal(processorReadiness({ gpwebpay_config: { ...GP, [camp]: "" } }).gpwebpay, false, `fara ${camp}`);
  }
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, enabled: false } }).gpwebpay, false);
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, merchant_number: "cu spatiu" } }).gpwebpay, false);
  /* Cheia privata pusa in locul certificatului nu trece nici macar ca forma. */
  assert.equal(processorReadiness({ gpwebpay_config: { ...GP, cheie_publica_gpe: MAGAZIN_GP.pemClar } }).gpwebpay, false);
  /* ⚠ Cu cheile respinse de GP webpay metoda nu se mai ofera: clientul ar ajunge la o pagina de eroare a bancii. */
  const GP_REFUZATE = { ...GP, chei_refuzate_la: "2026-12-07T10:00:00.000Z" };
  assert.equal(processorReadiness({ gpwebpay_config: GP_REFUZATE }).gpwebpay, false);
  const cuGp = { ...DOAR_RAMBURS, gpwebpay_config: GP };
  assert.deepEqual(verificaMetodaPlata("gpwebpay", cuGp), { metoda: "gpwebpay" });
  assert.ok("error" in verificaMetodaPlata("gpwebpay", { ...DOAR_RAMBURS, gpwebpay_config: GP_REFUZATE }));
  assert.ok("error" in verificaMetodaPlata("gpwebpay", DOAR_RAMBURS));
  assert.deepEqual(
    checkoutPaymentMethods(cuGp.payment_methods, processorReadiness(cuGp)).map((m) => [m.type, m.label]),
    [["cash_on_delivery", "Ramburs la curier"], ["gpwebpay", "Card online (BCR)"]],
  );
  assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.gpwebpay, "Card online (BCR)");
  assert.equal(isCardPaymentMethod("gpwebpay"), true);
  assert.equal(computeCardDiscount({ enabled: true, type: "percent", value: 10 }, "gpwebpay", 200), 20);
  assert.equal(RUTA_PORNIRE_PLATA.gpwebpay, "/api/gpwebpay/start");
  /*
   * ING WebPay (06.12.2026): utilizatorul API, parola scrisa SI date de acces pe care ING nu le-a refuzat. Parola poate
   * sosi si nedecriptata (`enc.v1.…`, citita cu clientul omului): regula raspunde la fel.
   */
  const ING = { enabled: true, sandbox: true, username: "UTILIZATOR_API", password: "o parola de proba", numar_comanda: "ing" };
  assert.equal(processorReadiness({ ingwebpay_config: ING }).ingwebpay, true);
  assert.equal(processorReadiness({ ingwebpay_config: { ...ING, sandbox: false } }).ingwebpay, true);
  assert.equal(processorReadiness({ ingwebpay_config: { ...ING, password: "enc.v1.AAAA" } }).ingwebpay, true);
  for (const camp of ["username", "password"] as const) {
    assert.equal(processorReadiness({ ingwebpay_config: { ...ING, [camp]: "" } }).ingwebpay, false, `fara ${camp}`);
  }
  assert.equal(processorReadiness({ ingwebpay_config: { ...ING, enabled: false } }).ingwebpay, false);
  assert.equal(processorReadiness({ ingwebpay_config: { ...ING, username: "cu spatiu" } }).ingwebpay, false);
  /* ⚠ Cu datele de acces refuzate de ING metoda nu se mai ofera: fiecare incercare ar trimite inca o data parola gresita. */
  const REFUZATE = { ...ING, acces_refuzat_la: "2026-12-06T10:00:00.000Z" };
  assert.equal(processorReadiness({ ingwebpay_config: REFUZATE }).ingwebpay, false);
  const cuIng = { ...DOAR_RAMBURS, ingwebpay_config: ING };
  assert.deepEqual(verificaMetodaPlata("ingwebpay", cuIng), { metoda: "ingwebpay" });
  assert.ok("error" in verificaMetodaPlata("ingwebpay", { ...DOAR_RAMBURS, ingwebpay_config: REFUZATE }));
  assert.ok("error" in verificaMetodaPlata("ingwebpay", DOAR_RAMBURS));
  assert.deepEqual(
    checkoutPaymentMethods(cuIng.payment_methods, processorReadiness(cuIng)).map((m) => [m.type, m.label]),
    [["cash_on_delivery", "Ramburs la curier"], ["ingwebpay", "Card online (ING WebPay)"]],
  );
  assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.ingwebpay, "Card online (ING WebPay)");
  assert.equal(isCardPaymentMethod("ingwebpay"), true);
  assert.equal(computeCardDiscount({ enabled: true, type: "percent", value: 10 }, "ingwebpay", 200), 20);
  /*
   * LibraPay (05.12.2026): tot ce intra in semnatura cererii (numele, adresa, e-mailul, ID Merchant, Terminalul) SI
   * cheia. Fara oricare, pagina LibraPay refuza cererea la client, deci metoda nu se arata.
   */
  const LIBRAPAY = {
    enabled: true, sandbox: false, merchant_name: "Magazin de proba", merchant_url: "magazin-de-proba.ro",
    merchant_email: "plati@magazin-de-proba.ro", merchant_id: "000000012345678", terminal: "12345678",
    merchant_key: "00112233445566778899AABBCCDDEEFF",
  };
  assert.equal(processorReadiness({ librapay_config: LIBRAPAY }).librapay, true);
  assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, sandbox: true } }).librapay, true);
  for (const camp of ["merchant_name", "merchant_url", "merchant_email", "merchant_id", "terminal", "merchant_key"] as const) {
    assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, [camp]: "" } }).librapay, false, `fara ${camp}`);
  }
  assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, enabled: false } }).librapay, false);
  /* Forma gresita nu e „gata”: un ID Merchant de 8 cifre, un terminal de 7, o cheie care nu e hexazecimala. */
  assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, merchant_id: "12345678" } }).librapay, false);
  assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, terminal: "1234567" } }).librapay, false);
  assert.equal(processorReadiness({ librapay_config: { ...LIBRAPAY, merchant_key: "nu-e-o-cheie" } }).librapay, false);
  /* Si chiar ajunge in formularul de comanda, cu eticheta ei, numai cand e gata. */
  const cuLibrapay = { ...DOAR_RAMBURS, librapay_config: LIBRAPAY };
  assert.deepEqual(verificaMetodaPlata("librapay", cuLibrapay), { metoda: "librapay" });
  assert.ok("error" in verificaMetodaPlata("librapay", { ...DOAR_RAMBURS, librapay_config: { ...LIBRAPAY, merchant_key: "" } }));
  assert.ok("error" in verificaMetodaPlata("librapay", DOAR_RAMBURS));
  assert.deepEqual(
    checkoutPaymentMethods(cuLibrapay.payment_methods, processorReadiness(cuLibrapay)).map((m) => [m.type, m.label]),
    [["cash_on_delivery", "Ramburs la curier"], ["librapay", "Card online (LibraPay)"]],
  );
  assert.equal(PAYMENT_METHOD_DEFAULT_LABELS.librapay, "Card online (LibraPay)");
  /* E plata cu cardul: primeste reducerea de card, ca ceilalti procesatori de card. */
  assert.equal(isCardPaymentMethod("librapay"), true);
  assert.equal(computeCardDiscount({ enabled: true, type: "percent", value: 10 }, "librapay", 200), 20);
  assert.equal(computeCardDiscount({ enabled: true, type: "percent", value: 10 }, "cash_on_delivery", 200), 0);
  /* Viva (05.12.2026): ambele perechi de chei SI sursa de plata facuta pentru contul si mediul de acum. */
  const VIVA = {
    enabled: true, sandbox: true, merchant_id: "18a8c8bd-2c25-41b2-bb67-34f59b21b6f8", api_key: "k",
    client_id: "c.apps.vivapayments.com", client_secret: "s", cod_sursa: "5277",
    sursa_pentru: "test:18a8c8bd-2c25-41b2-bb67-34f59b21b6f8",
  };
  assert.equal(processorReadiness({ viva_config: VIVA }).viva, true);
  assert.equal(processorReadiness({ viva_config: { ...VIVA, cod_sursa: "" } }).viva, false);
  assert.equal(processorReadiness({ viva_config: { ...VIVA, sursa_pentru: "live:18a8c8bd-2c25-41b2-bb67-34f59b21b6f8" } }).viva, false);
  assert.equal(processorReadiness({ viva_config: { ...VIVA, client_secret: "" } }).viva, false);
  assert.equal(processorReadiness({ viva_config: { ...VIVA, enabled: false } }).viva, false);
  /* PayU (05.12.2026): fara „second key”, notificarile nu se pot verifica, deci nu e gata. */
  const PAYU = { enabled: true, pos_id: "300746", client_secret: "secret", second_key: "cheie" };
  assert.equal(processorReadiness({ payu_config: PAYU }).payu, true);
  assert.equal(processorReadiness({ payu_config: { ...PAYU, second_key: "" } }).payu, false);
  assert.equal(processorReadiness({ payu_config: { ...PAYU, client_secret: "" } }).payu, false);
  assert.equal(processorReadiness({ payu_config: { ...PAYU, enabled: false } }).payu, false);
  assert.equal(processorReadiness(NETOPIA_GATA).netopia, true);
  assert.equal(processorReadiness(STRIPE_GATA).stripe, true);
  // Stripe cere in plus contul activat pentru incasari: fara el, magazinul nu-l arata.
  assert.equal(processorReadiness({ stripe_config: { enabled: true, account_id: "acct_1" } }).stripe, false);
  // Credentialele goale nu inseamna gata.
  assert.equal(processorReadiness({ netopia_config: { enabled: true, pos_signature: "", api_key: "key" } }).netopia, false);
  assert.equal(processorReadiness({ ipay_config: { enabled: false, username: "u", password: "p" } }).ipay, false);
  assert.equal(processorReadiness({ klarna_config: { enabled: true, username: "u", password: "p" } }).klarna, true);
  assert.equal(processorReadiness({ revolut_config: { enabled: true, secret_key: "sk" } }).revolut, true);
  /* tbi (Fusion Pay): fara cheia de criptare, nici cererea nu pleaca, nici vestea aprobarii nu se poate citi. */
  const TBI = { enabled: true, reseller_code: "magazin_ro", reseller_key: "cheie", cheie_criptare: "secret" };
  assert.equal(processorReadiness({ tbi_config: TBI }).tbi, true);
  assert.equal(processorReadiness({ tbi_config: { ...TBI, cheie_criptare: "" } }).tbi, false);
  assert.equal(processorReadiness({ tbi_config: { ...TBI, reseller_key: "" } }).tbi, false);
  assert.equal(processorReadiness({ tbi_config: { ...TBI, enabled: false } }).tbi, false);
  /* O configurare a API-ului vechi nu mai inseamna „gata”. */
  assert.equal(processorReadiness({ tbi_config: { enabled: true, store_id: "magazin_ro", username: "u", password: "p", cheie_publica_tbi: "x", cheie_privata: "y" } }).tbi, false);
});

test("procesatorul gata dar netrecut in lista ramane ACCEPTAT", () => {
  // Cinci magazine din productie chiar asa functioneaza: coloana contine doar
  // ramburs, iar netopia/stripe apar in magazin fiindca se adauga singure cand
  // sunt configurate. O verificare scrisa pe coloana bruta le-ar fi refuzat toate
  // comenzile online — inclusiv cinci comenzi care chiar exista.
  assert.deepEqual(verificaMetodaPlata("netopia", { ...DOAR_RAMBURS, ...NETOPIA_GATA }), { metoda: "netopia" });
  assert.deepEqual(verificaMetodaPlata("stripe", { ...DOAR_RAMBURS, ...STRIPE_GATA }), { metoda: "stripe" });
});

test("metoda pe care magazinul nu o ofera opreste comanda", () => {
  const rez = verificaMetodaPlata("stripe", DOAR_RAMBURS);
  assert.ok("error" in rez);
  assert.equal(rez.error, METODA_NEOFERITA);
  // Cazul din productie: comerciantul a stins Stripe dupa ce a primit comenzi.
  assert.ok("error" in verificaMetodaPlata("stripe", {
    payment_methods: [{ type: "cash_on_delivery", enabled: true }, { type: "stripe", enabled: false }],
  }));
  // Procesator listat si pornit, dar fara credentiale: magazinul nu-l arata.
  assert.ok("error" in verificaMetodaPlata("netopia", {
    payment_methods: [{ type: "cash_on_delivery", enabled: true }, { type: "netopia", enabled: true }],
  }));
});

test("rambursul nu poate fi refuzat de o configuratie lipsa sau veche", () => {
  // Toate cele 127 de magazine ofera ramburs, iar codurile vechi si campul gol
  // devin ramburs INAINTE de verificare. Nimic din toate astea nu are voie sa
  // produca un refuz: ar fi capcana de la constatarea 6.
  for (const brut of [undefined, null, "", "cod", "ramburs", "cash_on_delivery", "__proto__", "constructor", 42]) {
    assert.deepEqual(verificaMetodaPlata(brut, DOAR_RAMBURS), { metoda: "cash_on_delivery" }, `brut: ${String(brut)}`);
  }
  // Magazin fara niciun rand de setari, si lista in formatul vechi, de siruri.
  assert.deepEqual(verificaMetodaPlata("cod", null), { metoda: "cash_on_delivery" });
  assert.deepEqual(verificaMetodaPlata(undefined, { payment_methods: ["cod"] }), { metoda: "cash_on_delivery" });
  assert.deepEqual(verificaMetodaPlata("cash_on_delivery", { payment_methods: [] }), { metoda: "cash_on_delivery" });
});

test("singurul refuz de ramburs e cel voit de comerciant", () => {
  // Ramburs stins explicit, cu un procesator gata: magazinul chiar nu-l ofera.
  const cfg = { payment_methods: [{ type: "cash_on_delivery", enabled: false }], ...NETOPIA_GATA };
  assert.deepEqual(checkoutPaymentMethods(cfg.payment_methods, processorReadiness(cfg)).map((m) => m.type), ["netopia"]);
  assert.ok("error" in verificaMetodaPlata("cash_on_delivery", cfg));
  assert.deepEqual(verificaMetodaPlata("netopia", cfg), { metoda: "netopia" });
});

test("⚠ fiecare procesator are ruta lui de pornire, si niciunul nu cade pe iPay", () => {
  /*
   * Pana la tbi, ambele formulare aveau un lant de ternare cu iPay pe ramura „altfel": un procesator
   * nou, uitat din lant, pleca TACUT la `/api/ipay/start`. Harta comuna face uitarea o eroare de tsc.
   */
  for (const tip of PAYMENT_PROCESSOR_TYPES) {
    assert.match(RUTA_PORNIRE_PLATA[tip], /^\/api\//, `${tip} n-are ruta de pornire`);
  }
  assert.equal(RUTA_PORNIRE_PLATA.tbi, "/api/tbi/start");
  assert.equal(RUTA_PORNIRE_PLATA.librapay, "/api/librapay/start");
  /* Ruta din harta chiar exista pe disc: o cale scrisa gresit ar trece de tsc si ar da 404 la plata. */
  for (const tip of PAYMENT_PROCESSOR_TYPES) {
    assert.ok(existsSync(`src/app${RUTA_PORNIRE_PLATA[tip]}/route.ts`), `${tip}: lipseste ruta ${RUTA_PORNIRE_PLATA[tip]}`);
  }
  for (const f of ["src/components/storefront/sections/checkout/checkout-core.ts", "src/components/ministore/OrderModal.tsx"]) {
    const cod = readFileSync(f, "utf8");
    assert.match(cod, /RUTA_PORNIRE_PLATA\[paymentMethod as PaymentProcessorType\]/, `${f} nu mai foloseste harta comuna`);
    assert.ok(!cod.includes(': "/api/ipay/start";'), `${f} are iar iPay pe ramura „altfel"`);
  }
});

test("⚠ plata in rate tbi: numai in Romania, numai persoane fizice, numai intre limite", () => {
  const metode = [
    { type: "cash_on_delivery" as const, label: "Ramburs" },
    { type: "tbi" as const, label: "Rate" },
    { type: "klarna" as const, label: "Klarna" },
  ];
  const ctx: Parameters<typeof metodeLaComanda>[1] = { faraRamburs: false, international: false, firma: false, totalTbi: 500, tbi: { min: 300, max: 30000 } };
  const tipuri = (c: typeof ctx) => metodeLaComanda(metode, c).map((m) => m.type);

  assert.deepEqual(tipuri(ctx), ["cash_on_delivery", "tbi", "klarna"]);
  assert.deepEqual(tipuri({ ...ctx, totalTbi: 299.99 }), ["cash_on_delivery", "klarna"], "sub limita minima");
  assert.deepEqual(tipuri({ ...ctx, totalTbi: 300 }), ["cash_on_delivery", "tbi", "klarna"], "limita e inclusa");
  assert.deepEqual(tipuri({ ...ctx, totalTbi: 30000.01 }), ["cash_on_delivery", "klarna"], "peste limita maxima");
  assert.deepEqual(tipuri({ ...ctx, firma: true }), ["cash_on_delivery", "klarna"], "comanda pe firma");
  assert.deepEqual(tipuri({ ...ctx, tbi: null }), ["cash_on_delivery", "klarna"], "tbi neconfigurat");
  /* International: fara ramburs, fara Klarna (moneda), fara tbi (CNP). Regula veche ramane neatinsa. */
  assert.deepEqual(tipuri({ ...ctx, international: true, faraRamburs: true }), []);
  /* Pall-Ex: fara ramburs, dar restul ramane. */
  assert.deepEqual(tipuri({ ...ctx, faraRamburs: true }), ["tbi", "klarna"]);
});

test("⚠ fiecare metoda de plata are sigla PE DISC in alegerea de la comanda", () => {
  /*
   * `SIGLE` e `Record<PaymentMethodType, Sigla>`, deci tsc cere o intrare pentru fiecare metoda. Calea din intrare
   * insa e un text: una gresita trece de tsc si de build, iar cumparatorii vad o placa alba goala in locul siglei.
   */
  const sursa = readFileSync("src/components/storefront/sections/checkout/AlegereMetodaPlata.tsx", "utf8");
  const tabel = sursa.slice(sursa.indexOf("const SIGLE"), sursa.indexOf("export function AlegereMetodaPlata"));
  const intrari = [...tabel.matchAll(/^\s*(\w+): \{ src: "(\/[^"]+)"/gm)].map((m) => ({ metoda: m[1], src: m[2] }));
  const cuSigla = new Set(intrari.map((i) => i.metoda));
  for (const tip of ["cash_on_delivery", ...PAYMENT_PROCESSOR_TYPES]) assert.ok(cuSigla.has(tip), `${tip} n-are sigla in tabel`);
  for (const { metoda, src } of intrari) assert.ok(existsSync(`public${src}`), `lipseste public${src} (${metoda})`);
  /*
   * Viva: fisierul FARA slogan. Cel cu „First Tech Bank in Europe” dedesubt (3,2:1) iesea de 57 px latime la
   * inaltimea wordmark-urilor, vizibil mai mic decat celelalte sigle, cu sloganul necitit (masurat la 375 px, 05.12.2026).
   */
  assert.equal(intrari.find((i) => i.metoda === "viva")?.src, "/integrations/viva-fara-slogan.webp");
});
