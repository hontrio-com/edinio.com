import test from "node:test";
import assert from "node:assert/strict";

import {
  ABONAMENT_LIPSA, ABONAMENT_NECITIT, abonamentelePeConturi, abonamentelePlatitoare, abonamentulDeAratatPeCont,
  abonamentulOpresteVitrina, celMaiBunAbonament, eAbonamentPlatitActiv, ePlanPlatit, type AbonamentMagazin,
} from "./forma";

/* Regulile PURE ale abonamentului (etapa E3 din docs/magazine-si-roluri/PLAN.md). Ceasul e mereu argument. */

const ACUM = Date.UTC(2026, 10, 30, 12);
const peste = (zile: number) => new Date(ACUM + zile * 86_400_000).toISOString();
const a = (plan: string, expira: string | null, rest: Partial<AbonamentMagazin> = {}): AbonamentMagazin => ({
  stare: "citit", plan, plan_interval: null, plan_expires_at: expira, payment_failed_at: null,
  stripe_customer_id: null, stripe_subscription_id: null, ...rest,
});

test("planurile platite sunt exact cele trei; `free`, `trial` si necunoscutele nu sunt", () => {
  for (const plan of ["basic", "premium", "ultra"]) assert.equal(ePlanPlatit(plan), true, plan);
  for (const plan of ["free", "trial", "", "gold", null, undefined]) assert.equal(ePlanPlatit(plan), false, String(plan));
});

test("⚠ abonament platit ACTIV: plan platit SI data in viitor; fara data nu ajunge", () => {
  assert.equal(eAbonamentPlatitActiv(a("basic", peste(1)), ACUM), true);
  assert.equal(eAbonamentPlatitActiv(a("basic", peste(-1)), ACUM), false, "expirat");
  /* Planul asezat de mana de un administrator n-are data: cu el nu se creeaza un magazin (regula de dinainte de E3). */
  assert.equal(eAbonamentPlatitActiv(a("ultra", null), ACUM), false, "fara data");
  assert.equal(eAbonamentPlatitActiv(a("free", peste(30)), ACUM), false, "plan gratuit");
  assert.equal(eAbonamentPlatitActiv(a("basic", "nu-e-data"), ACUM), false, "data stricata");
  assert.equal(eAbonamentPlatitActiv(null, ACUM), false);
  assert.equal(eAbonamentPlatitActiv(undefined, ACUM), false);
});

test("vitrina: oprita cand magazinul nu are abonament sau are plan gratuit cu data trecuta", () => {
  assert.equal(abonamentulOpresteVitrina(ABONAMENT_LIPSA, ACUM), true, "fara niciun rand de abonament");
  assert.equal(abonamentulOpresteVitrina(a("free", peste(-1)), ACUM), true, "plan gratuit expirat");
  assert.equal(abonamentulOpresteVitrina(a("trial", peste(-1)), ACUM), true, "vechiul `trial`, expirat");
  assert.equal(abonamentulOpresteVitrina(a("free", peste(1)), ACUM), false, "plan gratuit inca in termen");
  assert.equal(abonamentulOpresteVitrina(a("free", null), ACUM), false, "plan gratuit fara data: ca inainte, nu opreste");
});

test("⚠ vitrina NU se inchide la o citire cazuta si nici la un plan platit expirat (regula ei e mai blanda)", () => {
  /* „Nu stiu” nu inchide magazinul unui comerciant care plateste. */
  assert.equal(abonamentulOpresteVitrina(ABONAMENT_NECITIT, ACUM), false);
  /* Planul platit expirat il inchide gratia (`businesses.suspended_until`), nu regula asta: asa era si inainte de E3. */
  assert.equal(abonamentulOpresteVitrina(a("basic", peste(-90)), ACUM), false);
  assert.equal(abonamentulOpresteVitrina(a("ultra", null), ACUM), false);
});

test("⚠ randul pe care il ia magazinul nou: intai platit si neexpirat, apoi cel care expira cel mai tarziu", () => {
  /* ACEEASI ordine ca declansatorul din baza (`privat.revendica_abonamentul_in_asteptare`). */
  const expirat = a("ultra", peste(-3));
  const platit = a("basic", peste(20));
  const faraData = a("ultra", null);
  assert.equal(celMaiBunAbonament([expirat, platit], ACUM), platit, "platitul bate un plan mai mare, dar expirat");
  assert.equal(celMaiBunAbonament([platit, expirat], ACUM), platit, "ordinea din lista nu conteaza");
  assert.equal(celMaiBunAbonament([faraData, platit], ACUM), platit, "un plan fara data nu e „platit activ”");

  const maiTarziu = a("basic", peste(40));
  assert.equal(celMaiBunAbonament([platit, maiTarziu], ACUM), maiTarziu, "dintre doua platite, cel care tine mai mult");
  assert.equal(celMaiBunAbonament([expirat, a("basic", peste(-1))], ACUM)?.plan_expires_at, peste(-1), "dintre doua expirate, cel expirat mai de curand");
  assert.equal(celMaiBunAbonament([faraData, expirat], ACUM), expirat, "fara data vine la urma");
  assert.equal(celMaiBunAbonament([], ACUM), null);
  assert.equal(celMaiBunAbonament([faraData], ACUM), faraData, "unul singur e chiar el");

  const intaiul = a("basic", peste(20));
  const alDoilea = a("premium", peste(20));
  assert.equal(celMaiBunAbonament([intaiul, alDoilea], ACUM), intaiul, "la egalitate ramane primul (cel mai vechi, cand lista vine in ordinea crearii)");
});

test("planul de aratat pe cont: intai abonamentele vii, apoi planul mai mare, apoi expirarea mai tarzie", () => {
  const basicViu = a("basic", peste(10));
  const ultraExpirat = a("ultra", peste(-10));
  assert.equal(abonamentulDeAratatPeCont([ultraExpirat, basicViu], ACUM), basicViu, "viul bate planul mai mare, dar expirat");
  assert.equal(abonamentulDeAratatPeCont([basicViu, a("premium", peste(5))], ACUM)?.plan, "premium", "dintre doua vii, planul mai mare");
  /* Aici un plan platit FARA data e viu (nu expira): asa il vede si regula de blocare a panoului. */
  const ultraFaraData = a("ultra", null);
  assert.equal(abonamentulDeAratatPeCont([a("ultra", peste(100)), ultraFaraData], ACUM), ultraFaraData, "intre doua la fel, cel care nu expira");
  assert.equal(abonamentulDeAratatPeCont([a("free", peste(-200)), a("free", peste(-5))], ACUM)?.plan_expires_at, peste(-5));
  assert.equal(abonamentulDeAratatPeCont([], ACUM), null);
  assert.equal(abonamentulDeAratatPeCont([basicViu], ACUM), basicViu, "cu un singur magazin e chiar abonamentul lui");
});

test("abonamentele pe conturi: unul pe cont, cel de aratat; conturile fara abonament lipsesc", () => {
  const toate = [
    { cont: "ana", ...a("free", peste(-100)) },
    { cont: "ana", ...a("premium", peste(10)) },
    { cont: "bob", ...a("basic", peste(10)) },
  ];
  const pe = abonamentelePeConturi(toate, ACUM);
  assert.equal(pe.size, 2);
  assert.equal(pe.get("ana")?.plan, "premium");
  assert.equal(pe.get("bob")?.plan, "basic");
  assert.equal(pe.get("cineva-fara-abonament"), undefined);
});

test("⚠ abonamentele platitoare: unul pe client Stripe, iar planurile asezate de mana, unul pe cont", () => {
  const rand = (cont: string, plan: string, client: string | null) => ({ cont, plan, stripe_customer_id: client });

  /* Un cont vechi cu 30 de magazine pe acelasi plan dat de mana: 30 de randuri, O unitate. */
  const multe = Array.from({ length: 30 }, () => rand("edinio", "ultra", null));
  assert.equal(abonamentelePlatitoare(multe).length, 1);

  /* Un om cu doua magazine si doua abonamente (doi clienti Stripe) plateste de doua ori. */
  assert.equal(abonamentelePlatitoare([rand("ana", "basic", "cus_1"), rand("ana", "premium", "cus_2")]).length, 2);

  /* Un client Stripe impartit de doua randuri (cont vechi cu doua magazine pe acelasi abonament): o unitate. */
  const comun = abonamentelePlatitoare([rand("bob", "basic", "cus_3"), rand("bob", "basic", "cus_3")]);
  assert.equal(comun.length, 1);

  /* Planurile gratuite nu se numara, cu sau fara client Stripe. */
  assert.deepEqual(abonamentelePlatitoare([rand("cat", "free", "cus_4"), rand("dan", "free", null)]), []);

  /* Pentru conturile cu un singur magazin iese numarul de dinainte de E3: conturi cu plan platit. */
  const simple = [rand("u1", "basic", "cus_a"), rand("u2", "ultra", null), rand("u3", "free", null), rand("u4", "premium", "cus_b")];
  assert.deepEqual(abonamentelePlatitoare(simple).map((x) => x.cont), ["u1", "u2", "u4"]);
});

test("cele doua raspunsuri fara rand au planul `free` si nu se pot strica din greseala", () => {
  for (const gol of [ABONAMENT_LIPSA, ABONAMENT_NECITIT]) {
    assert.equal(gol.plan, "free");
    assert.equal(gol.plan_expires_at, null);
    assert.equal(gol.stripe_customer_id, null);
    assert.ok(Object.isFrozen(gol), "o constanta impartita de tot codul nu are voie sa fie schimbata de un apelant");
  }
  assert.equal(ABONAMENT_LIPSA.stare, "lipsa");
  assert.equal(ABONAMENT_NECITIT.stare, "necitit");
});
