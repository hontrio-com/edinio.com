import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { cheiaPeMagazin, UrmaTrimiterilor } from "./urma";

/*
 * Urma „s-a trimis deja” a e-mailurilor automate, pe magazin (etapa E4 din docs/magazine-si-roluri/PLAN.md).
 * Ce se pazeste: al doilea magazin isi primeste e-mailurile lui, iar NIMENI nu primeste a doua oara un e-mail primit
 * inainte de E4, oricand ar rula completarea datelor vechi.
 */

const OM = "om-1";
const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";

test("un e-mail despre un magazin se trimite o data pe MAGAZIN: al doilea magazin il primeste si el", () => {
  const urma = new UrmaTrimiterilor();
  assert.equal(urma.trimis(OM, M1, "no_products"), false);

  const rand = urma.randNou(OM, M1, "no_products");
  assert.deepEqual(rand, { user_id: OM, business_id: M1, email_key: `no_products#${M1}` });
  urma.noteaza(rand);

  assert.equal(urma.trimis(OM, M1, "no_products"), true, "primul magazin l-a primit");
  assert.equal(urma.trimis(OM, M2, "no_products"), false, "al doilea magazin inca nu");
  assert.equal(urma.trimis("alt-om", M1, "no_products"), false);
  assert.equal(urma.trimis(OM, M1, "no_orders"), false, "alta cheie, alt e-mail");

  /* Cheile celor doua magazine difera, deci unicitatea din baza (`user_id`, `email_key`) nu le ciocneste. */
  assert.notEqual(urma.randNou(OM, M1, "no_products").email_key, urma.randNou(OM, M2, "no_products").email_key);
});

test("un e-mail al CONTULUI se trimite o data pe cont, cu cheia simpla", () => {
  const urma = new UrmaTrimiterilor();
  const rand = urma.randNou(OM, null, "inactive_7d");
  assert.deepEqual(rand, { user_id: OM, business_id: null, email_key: "inactive_7d" });
  urma.noteaza(rand);
  assert.equal(urma.trimis(OM, null, "inactive_7d"), true);
});

test("⚠⚠ un rand de dinainte de E4, FARA magazin, tine loc pentru orice magazin al omului", () => {
  /* Starea dintre migratie si completarea datelor: toate randurile vechi au cheia simpla si niciun magazin. */
  const urma = new UrmaTrimiterilor([{ user_id: OM, business_id: null, email_key: "trial_tips" }]);
  assert.equal(urma.trimis(OM, M1, "trial_tips"), true, "magazinul lui l-a primit deja: nu se retrimite");
  assert.equal(urma.trimis(OM, M2, "trial_tips"), true, "nici unui al doilea magazin: nu se poate sti al cui a fost");
  assert.equal(urma.trimis(OM, null, "trial_tips"), true);
});

test("⚠ un rand vechi completat cu magazinul lui tine loc doar pentru ACEL magazin", () => {
  /* Dupa `privat.pune_magazinul_pe_datele_contului()`: cheia ramane simpla, randul primeste magazinul. */
  const urma = new UrmaTrimiterilor([{ user_id: OM, business_id: M1, email_key: "milestone_10" }]);
  assert.equal(urma.trimis(OM, M1, "milestone_10"), true);
  assert.equal(urma.trimis(OM, M2, "milestone_10"), false, "al doilea magazin isi primeste e-mailul la cele 10 comenzi ale lui");
});

test("⚠ un e-mail al contului nu se retrimite fiindca urma lui a ajuns pe un magazin", () => {
  /* „N-ai mai intrat de o saptamana” era, pana la E4, pe acelasi fel de rand ca restul; completarea ii poate pune magazinul. */
  const completat = new UrmaTrimiterilor([{ user_id: OM, business_id: M1, email_key: "inactive_7d" }]);
  assert.equal(completat.trimis(OM, null, "inactive_7d"), true);
  const peMagazin = new UrmaTrimiterilor([{ user_id: OM, business_id: M1, email_key: cheiaPeMagazin("inactive_7d", M1) }]);
  assert.equal(peMagazin.trimis(OM, null, "inactive_7d"), true);
});

test("cheile care au deja doua puncte in ele („magazin oprit”, cu data suspendarii) merg la fel", () => {
  const cheie = "store_offline:2026-11-30T10:00:00+00:00";
  const urma = new UrmaTrimiterilor();
  urma.noteaza(urma.randNou(OM, M1, cheie));
  assert.equal(urma.trimis(OM, M1, cheie), true);
  assert.equal(urma.trimis(OM, M2, cheie), false);
  assert.equal(urma.trimis(OM, M1, "store_offline:2026-12-30T10:00:00+00:00"), false, "o suspendare noua se anunta din nou");
});

test("un diez in cheie care nu e urmat de un identificator de magazin ramane parte din cheie", () => {
  const urma = new UrmaTrimiterilor([{ user_id: OM, business_id: null, email_key: "promo#1" }]);
  assert.equal(urma.trimis(OM, null, "promo#1"), true);
  assert.equal(urma.trimis(OM, null, "promo"), false);
});

test("citita din baza (cu randuri vechi si noi amestecate), urma raspunde la fel ca dupa trimitere", () => {
  const urma = new UrmaTrimiterilor([
    { user_id: OM, business_id: null, email_key: "onboarding_stuck_24h" },
    { user_id: OM, business_id: M1, email_key: `no_products#${M1}` },
    { user_id: OM, business_id: M2, email_key: `first_order#${M2}` },
  ]);
  assert.equal(urma.trimis(OM, null, "onboarding_stuck_24h"), true);
  assert.equal(urma.trimis(OM, M1, "no_products"), true);
  assert.equal(urma.trimis(OM, M2, "no_products"), false);
  assert.equal(urma.trimis(OM, M2, "first_order"), true);
  assert.equal(urma.trimis(OM, M1, "first_order"), false);
});

test("cronul: pasii de inscriere si „n-ai mai intrat” sunt pe cont; restul, pe magazin; fiecare magazin e parcurs", () => {
  const cron = readFileSync("src/lib/emailuri-automate/rulare.ts", "utf8");
  assert.match(cron, /for \(const biz of magazineleLui\) \{/, "cronul nu mai trece prin fiecare magazin al omului");
  assert.doesNotMatch(cron, /new Map\(businesses\.map\(b => \[b\.user_id, b\]\)\)/, "s-a intors la un singur magazin de om");

  const peCont = [...cron.matchAll(/await trimiteOData\(profile\.id, null, email, (\w+)\);/g)].length;
  const peMagazin = [...cron.matchAll(/await trimiteOData\(profile\.id, biz\.id, /g)].length;
  assert.equal(peCont, 6, "4 pasi de inscriere + 2 de inactivitate");
  assert.equal(peMagazin, 13, "8 de plan + magazin oprit + 3 praguri de comenzi + prima comanda");

  /* Urma se citeste cu magazinul si se scrie cu randul dat de ea (nu cu o cheie construita pe loc). */
  assert.match(cron, /select\("user_id, business_id, email_key"\)/);
  assert.match(cron, /const rand = urma\.randNou\(userId, magazin, key\);\s*const \{ error \} = await admin\.from\("email_automations"\)\.insert\(rand\);/);
  /* Intai se revendica, apoi se trimite: ordinea care face dintr-o cadere un e-mail pierdut, nu unul repetat. */
  assert.match(cron, /if \(await revendicaTrimiterea\(userId, magazin, cheie\) && await trimite\(catre, e\)\) sent\+\+;/);
});
