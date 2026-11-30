import test from "node:test";
import assert from "node:assert/strict";

import type { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import { abonamentul, bazaAbonamente, client, contNou, idMagazin, magazinNou } from "./baza-de-proba";
import { magazineleTintei } from "./eveniment";
import { campuriPentruCont, oglindestePeCont, scrieAbonament, tintaAbonamentului, tintaContului } from "./scriere";

/*
 * SCRIEREA ABONAMENTULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md): al cui e un eveniment, cum se scrie si cand
 * ajunge si pe coloanele vechi de pe cont. Scenariile intregi, cu evenimentele Stripe la rand, sunt in
 * `scenarii-bani.test.ts`; aici sunt regulile luate una cate una.
 */

const contul = (baza: BazaInMemorie, id: string) => baza.randuri("users_profile").find((r) => r.id === id);
const randuri = (baza: BazaInMemorie) => baza.randuri("abonamente_magazin");

/** Ana cu doua magazine: primul cu rand (client `cus_a`, abonament `sub_a`), al doilea fara rand. */
async function ana() {
  const baza = bazaAbonamente();
  await contNou(baza, "ana", { plan: "basic" });
  const primul = await magazinNou(baza, "ana");
  const alDoilea = await magazinNou(baza, "ana");
  await baza.from("abonamente_magazin").insert({ business_id: primul, plan: "basic", stripe_customer_id: "cus_a", stripe_subscription_id: "sub_a" });
  return { baza, db: client(baza), primul, alDoilea };
}

// ───────────────────────────── al cui e evenimentul ─────────────────────────────

test("magazinul din metadate castiga in fata oricarui alt indiciu", async () => {
  const { db, baza, primul, alDoilea } = await ana();
  /* Abonamentul si clientul sunt ale PRIMULUI magazin, dar plata numeste al doilea: al doilea e tinta. */
  const t = await tintaAbonamentului(db, { businessId: alDoilea, subscriptionId: "sub_a", customerId: "cus_a", userId: "ana" });
  assert.deepEqual(t, { fel: "gasita", randuri: [], deCreat: [{ business_id: alDoilea }] }, "magazin cunoscut, fara rand: se creeaza");

  const cuRand = await tintaAbonamentului(db, { businessId: primul });
  assert.equal(cuRand.fel, "gasita");
  assert.deepEqual(cuRand.fel === "gasita" ? cuRand.randuri.map((r) => r.business_id) : [], [primul]);
  assert.equal(randuri(baza).length, 1, "aflarea tintei nu scrie nimic");
});

test("⚠ un magazin din metadate care nu mai exista NU cade pe cont sau pe client: e al nimanui", async () => {
  const { db } = await ana();
  const t = await tintaAbonamentului(db, { businessId: idMagazin(999), subscriptionId: "sub_a", customerId: "cus_a", userId: "ana" });
  assert.equal(t.fel, "necunoscuta");
});

test("fara magazin in metadate: intai abonamentul Stripe cunoscut, apoi clientul Stripe", async () => {
  const { db, baza, primul, alDoilea } = await ana();
  await baza.from("abonamente_magazin").insert({ business_id: alDoilea, plan: "ultra", stripe_customer_id: "cus_a", stripe_subscription_id: "sub_b" });

  const dupaAbonament = await tintaAbonamentului(db, { subscriptionId: "sub_b", customerId: "cus_a", userId: "ana" });
  assert.deepEqual(dupaAbonament.fel === "gasita" ? dupaAbonament.randuri.map((r) => r.business_id) : null, [alDoilea],
    "abonamentul cunoscut alege UN rand, desi clientul e pe amandoua");

  const dupaClient = await tintaAbonamentului(db, { subscriptionId: "sub_necunoscut", customerId: "cus_a", userId: "ana" });
  assert.deepEqual(dupaClient.fel === "gasita" ? dupaClient.randuri.map((r) => r.business_id).sort() : null, [primul, alDoilea].sort(),
    "abonament necunoscut: toate randurile clientului (cine cheama hotaraste care pot fi preluate)");
});

test("magazin nou: randul care asteapta pe ACELASI client, altfel unul nou; niciodata randul unui magazin", async () => {
  const { db, baza } = await ana();
  const nou = await tintaAbonamentului(db, { magazinNou: true, userId: "ana", customerId: "cus_a", subscriptionId: "sub_nou" });
  assert.deepEqual(nou, { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: "ana" }] },
    "clientul e al primului magazin, dar plata e pentru unul nou: nu se atinge randul magazinului");

  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "ana", plan: "basic", stripe_customer_id: "cus_nou", stripe_subscription_id: "sub_vechi" });
  const reluata = await tintaAbonamentului(db, { magazinNou: true, userId: "ana", customerId: "cus_nou", subscriptionId: "sub_nou" });
  assert.deepEqual(reluata.fel === "gasita" ? reluata.randuri.map((r) => r.cont_in_asteptare) : null, ["ana"], "o plata reluata pe acelasi client preia randul care astepta");

  assert.equal((await tintaAbonamentului(db, { magazinNou: true, customerId: "cus_x" })).fel, "necunoscuta", "fara cont nu are cine astepta");
});

test("abonament vechi fara nicio urma in tabel: magazinele contului nelegate de alt abonament", async () => {
  const { db, primul, alDoilea } = await ana();
  /* Primul magazin e legat de `sub_a`: abonamentul vechi al contului nu il mai atinge. Al doilea n-are rand. */
  const t = await tintaAbonamentului(db, { userId: "ana", customerId: "cus_necunoscut", subscriptionId: "sub_necunoscut" });
  assert.deepEqual(t, { fel: "gasita", randuri: [], deCreat: [{ business_id: alDoilea }] });
  assert.notEqual(primul, alDoilea);
});

test("abonament vechi cand TOATE magazinele contului au deja alt abonament: al nimanui", async () => {
  const { db, baza, alDoilea } = await ana();
  await baza.from("abonamente_magazin").insert({ business_id: alDoilea, plan: "ultra", stripe_subscription_id: "sub_b" });
  const t = await tintaAbonamentului(db, { userId: "ana", customerId: "cus_necunoscut", subscriptionId: "sub_necunoscut" });
  assert.equal(t.fel, "necunoscuta");
});

test("abonament vechi al unui om fara niciun magazin: un rand in asteptare", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, "bob");
  assert.deepEqual(await tintaAbonamentului(client(baza), { userId: "bob", customerId: "cus_b" }), { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: "bob" }] });
});

test("⚠ o citire cazuta se spune ca eroare, oricare ar fi pasul la care cade", async () => {
  const { db, baza, primul } = await ana();
  for (const indicii of [{ businessId: primul }, { subscriptionId: "sub_a" }, { customerId: "cus_a" }, { magazinNou: true, userId: "ana", customerId: "cus_a" }]) {
    baza.cade("abonamente_magazin", "select", "timeout");
    assert.deepEqual(await tintaAbonamentului(db, indicii), { fel: "eroare", mesaj: "timeout" }, JSON.stringify(indicii));
  }
  baza.cade("businesses", "select", "timeout");
  assert.deepEqual(await tintaAbonamentului(db, { userId: "ana" }), { fel: "eroare", mesaj: "timeout" });
});

// ───────────────────────────── scrierea ─────────────────────────────

test("scrierea atinge DOAR campurile date si pune sursa", async () => {
  const { db, baza, primul } = await ana();
  const t = await tintaAbonamentului(db, { businessId: primul });
  assert.equal(t.fel, "gasita");
  if (t.fel !== "gasita") return;

  const r = await scrieAbonament(db, t, { payment_failed_at: "2026-11-30T10:00:00.000Z" }, "stripe");
  assert.deepEqual(r, { eroare: null, magazine: [primul], conturiInAsteptare: [] });
  const rand = abonamentul(baza, primul);
  assert.equal(rand?.payment_failed_at, "2026-11-30T10:00:00.000Z");
  assert.equal(rand?.plan, "basic", "planul n-a fost atins");
  assert.equal(rand?.stripe_subscription_id, "sub_a");
  assert.equal(rand?.sursa, "stripe");
});

test("⚠ randul de creat a aparut intre timp: se scrie pe cel existent, nu se renunta", async () => {
  const { db, baza, alDoilea } = await ana();
  /* Tinta spune „magazinul n-are rand”, dar pana la scriere un alt eveniment al aceleiasi plati l-a facut. */
  const tinta = { randuri: [], deCreat: [{ business_id: alDoilea }] };
  await baza.from("abonamente_magazin").insert({ business_id: alDoilea, plan: "basic" });

  const r = await scrieAbonament(db, tinta, { plan: "ultra", stripe_subscription_id: "sub_x" }, "stripe");
  assert.deepEqual(r, { eroare: null, magazine: [alDoilea], conturiInAsteptare: [] });
  assert.equal(abonamentul(baza, alDoilea)?.plan, "ultra");
  assert.equal(randuri(baza).filter((x) => x.business_id === alDoilea).length, 1);
});

test("⚠ acelasi lucru pentru o plata care asteapta: al doilea eveniment gaseste randul primului, dupa abonamentul Stripe", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "bob");
  const tinta = { randuri: [], deCreat: [{ cont_in_asteptare: "bob" }] };

  await scrieAbonament(db, tinta, { plan: "basic", stripe_subscription_id: "sub_1" }, "stripe");
  const r = await scrieAbonament(db, tinta, { plan: "basic", plan_expires_at: "2027-01-01T00:00:00.000Z", stripe_subscription_id: "sub_1" }, "stripe");
  assert.deepEqual(r, { eroare: null, magazine: [], conturiInAsteptare: ["bob"] });
  assert.equal(randuri(baza).length, 1, "o plata = un rand");
  assert.equal(randuri(baza)[0].plan_expires_at, "2027-01-01T00:00:00.000Z");
});

test("un rand in asteptare luat de un magazin intre citire si scriere e urmat pana la magazin", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "bob");
  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "bob", plan: "basic", plan_expires_at: "2099-01-01T00:00:00.000Z", stripe_subscription_id: "sub_1" });
  const t = await tintaAbonamentului(db, { subscriptionId: "sub_1" });
  assert.equal(t.fel, "gasita");
  if (t.fel !== "gasita") return;

  const magazin = await magazinNou(baza, "bob");
  const r = await scrieAbonament(db, t, { plan: "premium" }, "stripe");
  assert.deepEqual(r, { eroare: null, magazine: [magazin], conturiInAsteptare: [] }, "scrierea merge dupa `id`, deci a ajuns pe randul magazinului");
  assert.equal(abonamentul(baza, magazin)?.plan, "premium");
});

test("o scriere cazuta se intoarce ca eroare, cu ce s-a apucat sa scrie", async () => {
  const { db, baza, primul } = await ana();
  const t = await tintaAbonamentului(db, { businessId: primul });
  if (t.fel !== "gasita") return assert.fail("tinta trebuia gasita");
  baza.cade("abonamente_magazin", "update", "nu merge");
  assert.deepEqual(await scrieAbonament(db, t, { plan: "ultra" }, "stripe"), { eroare: "nu merge", magazine: [], conturiInAsteptare: [] });
  assert.equal(abonamentul(baza, primul)?.plan, "basic");
});

// ───────────────────────────── scrierea dubla, pe cont ─────────────────────────────

test("pe cont se scrie cand plata e a celui mai VECHI magazin al omului", async () => {
  const { db, baza, primul } = await ana();
  assert.equal(await oglindestePeCont(db, { magazine: [primul], conturiInAsteptare: [] }, { plan: "ultra", payment_failed_at: null }), null);
  assert.equal(contul(baza, "ana")?.plan, "ultra");
});

test("⚠⚠ plata celui de-al DOILEA magazin nu calca planul de pe cont, care e al primului", async () => {
  const { db, baza, alDoilea } = await ana();
  assert.equal(await oglindestePeCont(db, { magazine: [alDoilea], conturiInAsteptare: [] }, { plan: "ultra" }), null);
  assert.equal(contul(baza, "ana")?.plan, "basic");
});

test("o plata care asteapta un magazin ajunge pe cont DOAR daca omul nu are inca niciun magazin", async () => {
  const { db, baza } = await ana();
  await oglindestePeCont(db, { magazine: [], conturiInAsteptare: ["ana"] }, { plan: "ultra" });
  assert.equal(contul(baza, "ana")?.plan, "basic", "Ana are magazine: plata pentru inca unul nu-i schimba planul de pe cont");

  await contNou(baza, "bob");
  await oglindestePeCont(db, { magazine: [], conturiInAsteptare: ["bob"] }, { plan: "ultra" });
  assert.equal(contul(baza, "bob")?.plan, "ultra", "Bob e la inscriere: planul platit se vede pe cont, ca inainte de E3");
});

test("un abonament care acopera toate magazinele contului (mostenit) ajunge pe cont; fara campuri nu se scrie nimic", async () => {
  const { db, baza, primul, alDoilea } = await ana();
  await oglindestePeCont(db, { magazine: [alDoilea, primul], conturiInAsteptare: [] }, { plan: "premium" });
  assert.equal(contul(baza, "ana")?.plan, "premium");

  const inainte = baza.jurnal.length;
  assert.equal(await oglindestePeCont(db, { magazine: [primul], conturiInAsteptare: [] }, {}), null);
  assert.equal(baza.jurnal.length, inainte, "nicio interogare");
});

test("o eroare la scrierea pe cont se intoarce: cele doua locuri nu raman despartite in tacere", async () => {
  const { db, baza, primul } = await ana();
  baza.cade("users_profile", "update", "contul a cazut");
  assert.equal(await oglindestePeCont(db, { magazine: [primul], conturiInAsteptare: [] }, { plan: "ultra" }), "contul a cazut");
  baza.cade("businesses", "select", "magazinele au cazut");
  assert.equal(await oglindestePeCont(db, { magazine: [primul], conturiInAsteptare: [] }, { plan: "ultra" }), "magazinele au cazut");
});

test("pe cont nu ajunge abonamentul Stripe: coloana aceea exista doar pe magazin", () => {
  assert.deepEqual(campuriPentruCont({ plan: "basic", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" }), { plan: "basic", stripe_customer_id: "cus_1" });
  assert.deepEqual(campuriPentruCont({ stripe_subscription_id: "sub_1" }), {});
});

// ───────────────────────────── schimbarile facute din panoul de admin ─────────────────────────────

test("admin, pe un utilizator: planul se schimba la TOATE magazinele lui (si se creeaza randul care lipseste)", async () => {
  const { db, baza, primul, alDoilea } = await ana();
  const t = await tintaContului(db, "ana");
  if (t.fel !== "gasita") return assert.fail("tinta trebuia gasita");
  assert.deepEqual(magazineleTintei(t).magazine.sort(), [primul, alDoilea].sort());

  const r = await scrieAbonament(db, t, { plan: "ultra" }, "admin");
  assert.equal(r.eroare, null);
  assert.equal(abonamentul(baza, primul)?.plan, "ultra");
  assert.equal(abonamentul(baza, primul)?.sursa, "admin");
  assert.equal(abonamentul(baza, primul)?.stripe_subscription_id, "sub_a", "doar planul: restul ramane, ca inainte de E3");
  assert.equal(abonamentul(baza, alDoilea)?.plan, "ultra");

  await oglindestePeCont(db, magazineleTintei(t), { plan: "ultra" });
  assert.equal(contul(baza, "ana")?.plan, "ultra", "si pe cont, cum scria butonul pana acum");
});

test("admin, pe un magazin: doar acel magazin; un magazin al altcuiva e refuzat", async () => {
  const { db, baza, primul, alDoilea } = await ana();
  const t = await tintaContului(db, "ana", alDoilea);
  if (t.fel !== "gasita") return assert.fail("tinta trebuia gasita");
  await scrieAbonament(db, t, { plan: "premium" }, "admin");
  assert.equal(abonamentul(baza, alDoilea)?.plan, "premium");
  assert.equal(abonamentul(baza, primul)?.plan, "basic", "celalalt magazin al omului nu se atinge");

  await contNou(baza, "bob");
  const alLuiBob = await magazinNou(baza, "bob");
  assert.equal((await tintaContului(db, "ana", alLuiBob)).fel, "necunoscuta", "magazinul lui Bob, cerut pe contul Anei");
});

test("admin, pe un om fara magazin: plata care il asteapta, sau un rand nou in asteptare", async () => {
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, "bob");
  assert.deepEqual(await tintaContului(db, "bob"), { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: "bob" }] });

  await baza.from("abonamente_magazin").insert({ cont_in_asteptare: "bob", plan: "basic" });
  const t = await tintaContului(db, "bob");
  assert.deepEqual(t.fel === "gasita" ? [t.randuri.length, t.deCreat.length] : null, [1, 0]);
});
