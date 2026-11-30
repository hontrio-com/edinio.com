import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DATE_DEMO_JUPITER } from "./jupiter/date-demo";
import { externalIdDemo } from "./import-demo";
import { citesteContextulPentruDemo, citesteLoculPentruDemo, loculDinContext, loculPentruDemo, motivulLimitei, produseDemoNoi } from "./limita-demo";
import { bazaAbonamente, client } from "@/lib/abonament/baza-de-proba";
import { getProductLimit } from "@/lib/plan-limits";
import { SURSA_DEMO } from "./produse-demo";

/*
 * Etapa 18.2: „Importă și datele demo” nu trece de limita de produse a planului (gratuit 10, Basic 500, Premium 2500,
 * Ultra fara limita), numarata pe MAGAZIN, ca la adaugarea de mana (din etapa E3 a lucrarii „magazine si roluri”
 * planul e al magazinului; pana atunci se numara pe cont). Jupiter are 10 produse demo (setul lui, etapa 20).
 */

const D = DATE_DEMO_JUPITER;
const N = D.produse.length;

test("limita: incap pana la limita inclusiv; peste ea, nu; Ultra fara limita; importul repetat, oricand", () => {
  assert.equal(loculPentruDemo(10, 3, N).incap, false, "gratuit, cu 3 produse ale lui: cele demo nu mai incap in 10");
  assert.equal(loculPentruDemo(10, 10 - N, N).incap, true, "gratuit, cu loc exact cat setul: incap");
  assert.equal(loculPentruDemo(500, 500 - N, N).incap, true, "exact la limita: incap");
  assert.equal(loculPentruDemo(500, 501 - N, N).incap, false, "un produs peste: nu");
  const ultra = loculPentruDemo(Infinity, 100_000, N);
  assert.equal(ultra.incap, true);
  assert.equal(ultra.limita, null, "Infinity nu pleaca spre browser (JSON il face null oricum)");
  assert.equal(loculPentruDemo(500, 900, 0).incap, true, "nimic nou de adaugat: nu e oprit nici peste limita");
});

test("produsele noi: doar cele ale temei care lipsesc din magazin, dupa cod", () => {
  assert.equal(produseDemoNoi("jupiter", D, []), N);
  const cateva = D.produse.slice(0, 4).map((p) => externalIdDemo("jupiter", p.cheie));
  assert.equal(produseDemoNoi("jupiter", D, cateva), N - 4);
  assert.equal(produseDemoNoi("jupiter", D, D.produse.map((p) => externalIdDemo("saturn", p.cheie))), N, "codurile altei teme nu conteaza");
  assert.equal(produseDemoNoi("jupiter", D, [null, ...D.produse.map((p) => externalIdDemo("jupiter", p.cheie))]), 0);
});

test("motivul, in romana cu „de”: ce adauga, ce permite planul si cate are", () => {
  assert.equal(motivulLimitei(loculPentruDemo(10, 3, 10)), "Datele demo adaugă 10 produse, iar planul tău permite 10 produse (ai deja 3).");
  assert.equal(motivulLimitei(loculPentruDemo(500, 1453, 58)), "Datele demo adaugă 58 de produse, iar planul tău permite 500 de produse (ai deja 1.453).");
});

const MAGAZIN = "00000000-0000-4000-8000-0000000000a1";
const ALT_MAGAZIN = "00000000-0000-4000-8000-0000000000a2";

/**
 * O baza in memorie: contul `u1` cu doua magazine. Cel probat are abonamentul `plan` (fara `plan`: niciun abonament),
 * `produse` produse in total, dintre care cele cu codurile `coduri` sunt demo. Celalalt magazin are 7 produse ale lui.
 */
async function baza(o: { plan?: string; coduri?: string[]; produse?: number }) {
  const b = bazaAbonamente();
  b.tabel("products");
  await b.from("users_profile").insert({ id: "u1" });
  await b.from("businesses").insert([{ id: MAGAZIN, user_id: "u1" }, { id: ALT_MAGAZIN, user_id: "u1" }]);
  if (o.plan) await b.from("abonamente_magazin").insert({ business_id: MAGAZIN, plan: o.plan });
  const coduri = o.coduri ?? [];
  const produse = [
    ...coduri.map((external_id, i) => ({ id: `demo-${i}`, business_id: MAGAZIN, source: SURSA_DEMO, external_id })),
    ...Array.from({ length: Math.max(0, (o.produse ?? 0) - coduri.length) }, (_, i) => ({ id: `p-${i}`, business_id: MAGAZIN, source: "manual", external_id: null })),
    ...Array.from({ length: 7 }, (_, i) => ({ id: `alt-${i}`, business_id: ALT_MAGAZIN, source: SURSA_DEMO, external_id: `alt:${i}` })),
  ];
  if (produse.length) await b.from("products").insert(produse);
  return b;
}

test("citirea: planul MAGAZINULUI, produsele lui demo si produsele lui, nu ale contului", async () => {
  const b = await baza({ plan: "basic", produse: 300, coduri: [externalIdDemo("jupiter", D.produse[0].cheie)] });
  const loc = await citesteLoculPentruDemo(client(b), "u1", MAGAZIN, "jupiter", D);
  assert.deepEqual(loc, { noi: N - 1, limita: 500, produse: 300, incap: true },
    "300 = produsele acestui magazin; cele 7 ale celuilalt magazin al contului nu se numara (planul e al magazinului)");
  /* Jurnalul tine si scrierile cu care proba si-a pregatit baza, deci se cauta doar CITIRILE. */
  const citite = b.jurnal.filter((j) => j.operatie === "select").map((j) => j.tabel);
  assert.ok(!citite.includes("users_profile"), "planul nu se mai citeste de pe cont");
  assert.ok(!citite.includes("businesses"), "nu se mai aduna produsele tuturor magazinelor contului");
  assert.deepEqual([...new Set(citite)].sort(), ["abonamente_magazin", "products"]);
});

test("⚠ un plan necitit e o eroare, nu „gratuit”; un magazin fara abonament e gratuit, ca la adaugarea de mana", async () => {
  const cuPlanCazut = await baza({ plan: "ultra", produse: 3 });
  cuPlanCazut.cade("abonamente_magazin", "select", "timeout");
  const cazut = await citesteLoculPentruDemo(client(cuPlanCazut), "u1", MAGAZIN, "jupiter", D);
  assert.ok("error" in cazut);

  const cuCoduriCazute = await baza({ plan: "ultra" });
  cuCoduriCazute.cade("products", "select", "timeout");
  const coduri = await citesteLoculPentruDemo(client(cuCoduriCazute), "u1", MAGAZIN, "jupiter", D);
  assert.ok("error" in coduri, "fara codurile demo nu se stie cate sunt noi");

  const faraAbonament = await citesteLoculPentruDemo(client(await baza({ produse: 3 })), "u1", MAGAZIN, "jupiter", D);
  assert.ok(!("error" in faraAbonament) && faraAbonament.limita === 10 && !faraAbonament.incap, "fara abonament: limita planului gratuit");
  assert.equal(getProductLimit("necunoscut"), 10, "un plan necunoscut are tot limita planului gratuit");

  const ultra = await citesteLoculPentruDemo(client(await baza({ plan: "ultra", produse: 5000 })), "u1", MAGAZIN, "jupiter", D);
  assert.ok(!("error" in ultra) && ultra.incap && ultra.limita === null);
});

test("pagina „Teme”: o singura citire pentru toate temele da acelasi loc ca citirea pe fiecare tema", async () => {
  const cuUnCod = { plan: "basic", produse: 300, coduri: [externalIdDemo("jupiter", D.produse[0].cheie)] };
  const context = await citesteContextulPentruDemo(client(await baza(cuUnCod)), "u1", MAGAZIN);
  assert.ok(!("error" in context));
  const unaCateUna = await citesteLoculPentruDemo(client(await baza(cuUnCod)), "u1", MAGAZIN, "jupiter", D);
  assert.deepEqual(loculDinContext(context, "jupiter", D), unaCateUna);
  // Codul demo al altei teme nu scade din produsele noi ale lui Jupiter.
  assert.equal(loculDinContext(context, "mercur", D).noi, N);
  const cazuta = await baza(cuUnCod);
  cazuta.cade("abonamente_magazin", "select", "timeout");
  assert.ok("error" in (await citesteContextulPentruDemo(client(cazuta), "u1", MAGAZIN)));
});
