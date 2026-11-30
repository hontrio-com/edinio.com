import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { ABONAMENT_LIPSA, ABONAMENT_NECITIT, planulDeAratatInAdmin } from "./forma";
import { schimbariDeCont } from "./schimbari-de-cont";

/*
 * PANOUL DE ADMIN ADUS LA ZI (etapa E5 din docs/magazine-si-roluri/PLAN.md): un cont cu mai multe magazine, plan pe
 * magazin, magazinul fiecarei facturi.
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");

// ───────────────────────────── planul si rolul de pe pagina unui utilizator ─────────────────────────────

test("⚠⚠ pagina unui utilizator trimite doar ce s-a schimbat: o schimbare de ROL nu mai poarta si planul", () => {
  const pagina = { plan: "ultra", role: "user" };

  /* Doar rolul. Cheia `plan` lipseste cu totul: ruta scrie planul pe TOATE magazinele omului de cum o vede. */
  const doarRol = schimbariDeCont(pagina, { plan: "ultra", role: "admin" });
  assert.deepEqual(doarRol, { role: "admin" });
  assert.equal("plan" in doarRol, false, "planul neschimbat ar fi ridicat magazinele Basic ale omului la Ultra");

  assert.deepEqual(schimbariDeCont(pagina, { plan: "premium", role: "user" }), { plan: "premium" });
  assert.deepEqual(schimbariDeCont(pagina, { plan: "basic", role: "admin" }), { plan: "basic", role: "admin" });
  assert.deepEqual(schimbariDeCont(pagina, { ...pagina }), {});
});

test("⚠⚠ pagina foloseste regula, iar ruta nu atinge niciun abonament cand planul nu vine", () => {
  const pagina = citeste("src/components/admin/AdminUserDetail.tsx");
  assert.match(pagina, /body: JSON\.stringify\(schimbariDeCont\(\{ plan: profile\.plan, role: profile\.role \}, \{ plan, role \}\)\),/);
  assert.doesNotMatch(pagina, /JSON\.stringify\(\{ plan, role \}\)/, "forma veche: planul pleca la fiecare salvare");
  /* Fara nicio schimbare, butonul nu trimite nimic. */
  assert.match(pagina, /disabled=\{savingPlan \|\| \(plan === profile\.plan && role === profile\.role\)\}/);

  const ruta = citeste("src/app/api/admin/users/[id]/plan/route.ts");
  const iPlan = ruta.indexOf("if (body.plan) {");
  const iScriere = ruta.indexOf('await scrieAbonament(adminClient, tinta, { plan: body.plan }, "admin")');
  const iRol = ruta.indexOf("if (body.role) {");
  assert.ok(iPlan > 0 && iScriere > iPlan && iRol > iScriere, "scrierea abonamentului sta in ramura planului");
  assert.equal(ruta.split("scrieAbonament(").length - 1, 1, "o singura scriere de abonament in ruta");
  /* Planul unui SINGUR magazin: pagina magazinului il numeste. */
  assert.match(ruta, /const tinta = await tintaContului\(adminClient, id, body\.business_id\);/);
  assert.match(
    citeste("src/components/admin/AdminBusinessDetailClient.tsx"),
    /body: JSON\.stringify\(\{ plan: selectedPlan, business_id: business\.id \}\),/,
  );
});

test("cu mai multe magazine, pagina spune ca planul de sus e cel mai bun dintre ele si ca o schimbare le atinge pe toate", () => {
  const pagina = citeste("src/components/admin/AdminUserDetail.tsx");
  const iConditie = pagina.indexOf("{businesses.length > 1 && (");
  const iText = pagina.indexOf("Contul are {businesses.length} magazine, fiecare cu planul lui.");
  assert.ok(iConditie > 0 && iText > iConditie && iText - iConditie < 200);
  assert.match(pagina, /schimbare se aplică tuturor\. Pentru un singur magazin, deschide-l din lista „Magazine” de mai jos\./);
});

// ───────────────────────────── planul fiecarui magazin ─────────────────────────────

test("⚠ langa fiecare magazin: planul lui, „fara abonament”, sau nimic cand citirea a cazut", () => {
  assert.deepEqual(planulDeAratatInAdmin({ stare: "citit", plan: "basic" }), { plan: "basic", faraAbonament: false });
  assert.deepEqual(planulDeAratatInAdmin({ stare: "citit", plan: "free" }), { plan: "free", faraAbonament: false });
  assert.deepEqual(planulDeAratatInAdmin(ABONAMENT_LIPSA), { plan: null, faraAbonament: true });
  /* „Nu stiu” nu e „nu are”: nici plan ghicit, nici „fara abonament”. */
  assert.deepEqual(planulDeAratatInAdmin(ABONAMENT_NECITIT), { plan: null, faraAbonament: false });
  assert.deepEqual(planulDeAratatInAdmin(null), { plan: null, faraAbonament: false });
});

test("pagina unui utilizator citeste abonamentele TUTUROR magazinelor lui si le da listei", () => {
  const pagina = citeste("src/app/(admin)/admin/utilizatori/[id]/page.tsx");
  assert.match(pagina, /const abonamente = bizIds\.length > 0 \? await abonamenteleMagazinelor\(admin, bizIds\) : null;/);
  assert.match(pagina, /\(\{ \.\.\.b, \.\.\.planulDeAratatInAdmin\(abonamente\?\.deLa\(b\.id\) \?\? null\) \}\)/);
  assert.match(pagina, /businesses=\{magazineCuPlan\}/);

  const lista = citeste("src/components/admin/AdminUserDetail.tsx");
  assert.match(lista, /\{\(b\.plan \|\| b\.faraAbonament\) && \(/);
  assert.match(lista, /b\.faraAbonament \? "Fără abonament" : PLAN_LABELS\[b\.plan \?\? ""\] \?\? b\.plan/);
});

// ───────────────────────────── magazinul fiecarei facturi ─────────────────────────────

test("lista de facturi din Admin arata magazinul pentru care s-a platit si cauta dupa el", () => {
  const pagina = citeste("src/app/(admin)/admin/facturi/page.tsx");
  assert.match(pagina, /\.select\("id, user_id, business_id, plan, /);
  /* Se cer doar magazinele din lista aratata, iar factura fara magazin (a contului) ramane fara nume. */
  assert.match(pagina, /admin\.from\("businesses"\)\.select\("id, store_name, business_name"\)\.in\("id", idMagazine\)/);
  assert.match(pagina, /business_name: inv\.business_id \? magazinMap\.get\(inv\.business_id\) \?\? null : null,/);

  const lista = citeste("src/components/admin/AdminInvoicesClient.tsx");
  assert.match(lista, /\(i\.business_name \?\? ""\)\.toLowerCase\(\)\.includes\(q\) \|\|/);
  assert.match(lista, /\{inv\.business_name && <span className="block text-xs font-normal text-zinc-500">\{inv\.business_name\}<\/span>\}/);
  assert.match(lista, /placeholder="Cauta dupa client, magazin, nr\. factura, Stripe ID\.\.\."/);
});

test("⚠ exportul CSV al facturilor: „Magazin” e ULTIMA coloana, iar cele vechi isi pastreaza locul", () => {
  const ruta = citeste("src/app/api/admin/export/[type]/route.ts");
  const corp = ruta.slice(ruta.indexOf("async function exportInvoices("), ruta.indexOf("async function exportOrders("));
  assert.match(
    corp,
    /const headers = \["ID", "Utilizator", "Nume utilizator", "Plan", "Suma", "Moneda", "Status", "SmartBill serie", "SmartBill numar", "Stripe Invoice ID", "Creat la", "Magazin"\];/,
  );
  assert.match(corp, /inv\.created_at,\s*inv\.business_id \? numeMagazine\[inv\.business_id\] \?\? "" : "",\s*\]\)/);
  /* Numele magazinelor se citesc intreg si ARUNCA la o citire cazuta, ca restul exportului: fara coloana goala pe tacute. */
  assert.match(corp, /const magazine = await fetchAllOrThrow\(\(from, to\) =>\s*adminClient\.from\("businesses"\)\.select\("id, store_name, business_name"\)\.order\("id"\)\.range\(from, to\)/);
  assert.match(corp, /\.select\("id, user_id, business_id, plan, amount, currency, status, /);
});
