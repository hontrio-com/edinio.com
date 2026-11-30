import assert from "node:assert/strict";
import { test } from "node:test";
import { alegeDeVerificat } from "./reconciliere";

/** Abonamentul magazinului `id`, pe clientul Stripe `cid` (implicit unul al lui). */
const a = (id: string, cid: string | null = "cus_" + id, plan: string | null = "basic") => ({ business_id: id, plan, stripe_customer_id: cid });
const m = (id: string, suspended_until: string | null = null) => ({ id, suspended_until });
const clienti = (r: ReturnType<typeof alegeDeVerificat>) => r.map((x) => x.stripe_customer_id);

test("un magazin obisnuit, platit si nesuspendat, intra la verificare, cu magazinul lui", () => {
  assert.deepEqual(alegeDeVerificat([a("a")], [m("a")]), [{ stripe_customer_id: "cus_a", plan: "basic", magazine: ["a"] }]);
});

test("fara `stripe_customer_id` nu se verifica — n-avem ce intreba", () => {
  assert.deepEqual(alegeDeVerificat([a("a", null)], [m("a")]), []);
});

test("un plan neplatit nu se verifica: n-are ce abonament sa fi pierdut", () => {
  assert.deepEqual(alegeDeVerificat([a("a", "cus_a", "free")], [m("a")]), []);
  assert.deepEqual(alegeDeVerificat([a("a", "cus_a", null)], [m("a")]), []);
});

test("⚠ plata restanta nu se verifica aici: de ea se ocupa reincercarile Stripe", () => {
  assert.deepEqual(alegeDeVerificat([{ ...a("a"), payment_failed_at: "2026-11-01T00:00:00Z" }], [m("a")]), []);
});

test("fara niciun magazin nu se verifica — n-are ce sa fie suspendat", () => {
  assert.deepEqual(alegeDeVerificat([a("a")], []), []);
  /* O plata care isi asteapta magazinul (`business_id` gol) nu are ce suspenda. */
  assert.deepEqual(alegeDeVerificat([{ business_id: null, plan: "basic", stripe_customer_id: "cus_x" }], [m("a")]), []);
});

test("deja in gratie nu se re-verifica", () => {
  assert.deepEqual(alegeDeVerificat([a("a")], [m("a", "2026-09-01T00:00:00Z")]), []);
});

test("UN singur magazin suspendat il scoate pe tot clientul", () => {
  /*
   * Purtarea de dinainte, pastrata anume (atunci pe cont, acum pe clientul Stripe: un cont vechi cu doua magazine le
   * are pe amandoua pe acelasi client). Daca s-ar cere ca TOATE magazinele sa fie suspendate, un client cu doua
   * magazine si unul singur suspendat ar fi verificat la fiecare ora, la nesfarsit.
   */
  assert.deepEqual(alegeDeVerificat([a("a", "cus_comun"), a("b", "cus_comun")], [m("a"), m("b", "2026-09-01T00:00:00Z")]), []);
});

test("⚠⚠ doua magazine ale aceluiasi om, cu abonamente SEPARATE: cel suspendat nu il scoate pe celalalt, si invers", () => {
  /* Miezul etapei E3: fiecare magazin are clientul lui Stripe, deci se judeca singur. */
  const r = alegeDeVerificat([a("platit"), a("suspendat")], [m("platit"), m("suspendat", "2026-09-01T00:00:00Z")]);
  assert.deepEqual(r, [{ stripe_customer_id: "cus_platit", plan: "basic", magazine: ["platit"] }]);
});

test("un client mostenit pe mai multe magazine se intreaba O DATA si le poarta pe toate", () => {
  const r = alegeDeVerificat([a("a", "cus_comun", "ultra"), a("b", "cus_comun", "ultra")], [m("a"), m("b")]);
  assert.deepEqual(r, [{ stripe_customer_id: "cus_comun", plan: "ultra", magazine: ["a", "b"] }]);
});

test("magazinele altcuiva nu-l fac pe acesta verificabil", () => {
  // Magazinul abonamentului trebuie sa fie in lista citita; daca s-ar potrivi gresit, un abonament
  // fara magazin ar intra la verificare si gratia ar cadea pe magazinul altuia.
  assert.deepEqual(alegeDeVerificat([a("a")], [m("b")]), []);
});

test("alege doar pe cine trebuie dintr-un amestec", () => {
  const abonamente = [a("bun"), a("gratie"), a("fara-magazin"), a("fara-client", null)];
  const magazine = [m("bun"), m("gratie", "2026-09-01T00:00:00Z"), m("fara-client")];
  assert.deepEqual(clienti(alegeDeVerificat(abonamente, magazine)), ["cus_bun"]);
});

test("lista goala de abonamente nu produce nimic", () => {
  assert.deepEqual(alegeDeVerificat([], [m("a")]), []);
});
