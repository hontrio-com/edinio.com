import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { abonamentul, bazaAbonamente, client, contNou, magazinNou } from "./baza-de-proba";
import { abonamentulOpresteVitrina, eTestare, eTestareActiva, eTestareExpirata } from "./forma";
import { metadateleMagazinului } from "./eveniment";
import { laAbonamentNou } from "./evenimente-stripe";
import { abonamentulMagazinului, motivInactivMagazin } from "./magazin";
import { abonamentulPentruMagazinNou } from "./magazin-nou";
import { areDreptLaTestare, magazinulAreTestarea, ofertaPasuluiDePlan, pornesteTestarea, type OfertaPasuluiDePlan } from "./testare";
import { LIMITA_IN_TESTARE, PLAN_PRODUCT_LIMITS, limitaDeProduse } from "@/lib/plan-limits";
import { ETICHETA_TESTARE, PLAN_LABELS, ZILE_TESTARE, etichetaPlanului } from "@/lib/plans";
import { PRICING_PLANS } from "@/lib/website/pricing";
import { faraComentarii } from "@/lib/edinio-marketing/fara-comentarii";

/*
 * TESTAREA GRATUITA, READUSA (08.12.2026, `docs/testare-gratuita/TESTAREA-GRATUITA.md`).
 *
 * Hotararile lui: testarea e planul `free` cu limita de produse a planului Basic, o data pe cont, pentru primul
 * magazin, oferita peste tot ca inainte. Probele de aici tin trei lucruri:
 *  1. regulile pure (ce e o testare, limita ei, numele ei);
 *  2. modulul `lib/abonament/testare.ts`, chemat pe baza de proba, cu copia functiei `porneste_testarea`
 *     (functia adevarata se probeaza pe baza: repetitia migratiei 2027-03-06 si proba pe DEMO);
 *  3. textele: oriunde se promite testarea, spun aceleasi zile si aceeasi limita ca in cod.
 *
 * Inlocuieste proba „fara testare gratuita” din 12.10.2026 (`lib/website/fara-testare-gratuita.test.ts`), care cerea
 * pe dos: ca nicaieri sa nu se mai promita gratuitate.
 */

const ZI = 86_400_000;
const ACUM = Date.UTC(2027, 2, 10, 10);
const peste = (zile: number) => new Date(ACUM + zile * ZI).toISOString();

// ───────────────────────────── 1. regulile pure ─────────────────────────────

test("o testare e planul `free` cu o data de sfarsit; fara data nu e", () => {
  assert.equal(eTestare({ plan: "free", plan_expires_at: peste(3) }), true);
  assert.equal(eTestare({ plan: "free", plan_expires_at: peste(-3) }), true, "si incheiata, tot testare a fost");
  assert.equal(eTestare({ plan: "trial", plan_expires_at: peste(3) }), true, "numele vechi al planului de testare");
  assert.equal(eTestare({ plan: "free", plan_expires_at: null }), false, "contul care nu si-a terminat inscrierea");
  assert.equal(eTestare({ plan: "basic", plan_expires_at: peste(3) }), false, "un plan platit");
  assert.equal(eTestare({ plan: "free", plan_expires_at: "nu e o data" }), false);
  assert.equal(eTestare(null), false);
  assert.equal(eTestare(undefined), false);

  assert.equal(eTestareActiva({ plan: "free", plan_expires_at: peste(1) }, ACUM), true);
  assert.equal(eTestareActiva({ plan: "free", plan_expires_at: peste(-1) }, ACUM), false);
  assert.equal(eTestareActiva({ plan: "free", plan_expires_at: new Date(ACUM).toISOString() }, ACUM), false, "clipa sfarsitului");
  assert.equal(eTestareExpirata({ plan: "free", plan_expires_at: peste(-1) }, ACUM), true);
  assert.equal(eTestareExpirata({ plan: "free", plan_expires_at: peste(1) }, ACUM), false);
  assert.equal(eTestareExpirata({ plan: "free", plan_expires_at: null }, ACUM), false, "fara data nu s-a incheiat nicio testare");
});

test("⚠ limita de produse: in testare, a planului Basic; dupa ea si fara ea, a planului", () => {
  assert.equal(LIMITA_IN_TESTARE, PLAN_PRODUCT_LIMITS.basic, "hotararea lui: „Gratuit, cu 500 produse”");
  assert.equal(LIMITA_IN_TESTARE, 500);
  assert.equal(limitaDeProduse({ plan: "free", plan_expires_at: peste(5) }, ACUM), 500);
  assert.equal(limitaDeProduse({ plan: "trial", plan_expires_at: peste(5) }, ACUM), 500);
  assert.equal(limitaDeProduse({ plan: "free", plan_expires_at: peste(-5) }, ACUM), PLAN_PRODUCT_LIMITS.free, "testarea incheiata");
  assert.equal(limitaDeProduse({ plan: "free", plan_expires_at: null }, ACUM), PLAN_PRODUCT_LIMITS.free, "fara abonament");
  assert.equal(limitaDeProduse({ plan: "basic", plan_expires_at: peste(5) }, ACUM), 500);
  assert.equal(limitaDeProduse({ plan: "premium", plan_expires_at: peste(5) }, ACUM), 2500);
  assert.equal(limitaDeProduse({ plan: "ultra", plan_expires_at: null }, ACUM), Infinity);
  /* Un plan platit expirat nu devine „testare”: limita lui ramane a lui. */
  assert.equal(limitaDeProduse({ plan: "premium", plan_expires_at: peste(-5) }, ACUM), 2500);
});

test("numele planului: „Testare gratuită” cat tine testarea, altfel numele planului", () => {
  assert.equal(ETICHETA_TESTARE, "Testare gratuită");
  assert.equal(etichetaPlanului({ plan: "free", plan_expires_at: peste(2) }, ACUM), "Testare gratuită");
  assert.equal(etichetaPlanului({ plan: "free", plan_expires_at: peste(-2) }, ACUM), PLAN_LABELS.free);
  assert.equal(etichetaPlanului({ plan: "free", plan_expires_at: null }, ACUM), "Fără abonament");
  assert.equal(etichetaPlanului({ plan: "premium", plan_expires_at: peste(2) }, ACUM), "Premium");
  assert.equal(etichetaPlanului(null, ACUM), "Fără abonament");
});

test("⚠ nicio limita de produse nu se mai citeste din planul singur", () => {
  /*
   * `getProductLimit(plan)` nu stie de testare: un magazin in testare ar fi primit limita planului gratuit (10), iar
   * datele demo ale temei ar fi fost refuzate pe tacute. Orice limita trece prin `limitaDeProduse(abonament)`.
   */
  const vinovati: string[] = [];
  const mergi = (dosar: string) => {
    for (const n of readdirSync(dosar)) {
      const cale = join(dosar, n);
      if (statSync(cale).isDirectory()) { mergi(cale); continue; }
      if (!/\.(ts|tsx)$/.test(n) || /\.test\./.test(n)) continue;
      const rel = cale.replace(/\\/g, "/");
      if (rel.endsWith("src/lib/plan-limits.ts")) continue;
      if (readFileSync(cale, "utf8").includes("getProductLimit(")) vinovati.push(rel);
    }
  };
  mergi("src");
  assert.deepEqual(vinovati, []);
});

// ───────────────────────────── 2. modulul, pe baza de proba ─────────────────────────────

const CONT = "10000000-0000-4000-8000-000000000001";

test("⚠ prima pornire: un rand care asteapta magazinul, 15 zile, semnul pe cont si oglinda; a doua da aceeasi testare", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  const inainte = Date.now();

  const prima = await pornesteTestarea(client(baza), CONT);
  assert.equal(prima.fel, "pornita");
  const pana = prima.fel === "pornita" ? Date.parse(prima.pana) : NaN;
  assert.ok(Math.abs(pana - (inainte + ZILE_TESTARE * ZI)) < 60_000, "testarea nu tine 15 zile");

  const randuri = baza.randuri("abonamente_magazin");
  assert.equal(randuri.length, 1);
  assert.equal(randuri[0].cont_in_asteptare, CONT);
  assert.equal(randuri[0].business_id, null);
  assert.equal(randuri[0].sursa, "testare");
  assert.equal(randuri[0].plan, "free");
  const cont = baza.randuri("users_profile").find((r) => r.id === CONT);
  assert.ok(cont?.testarea_folosita_la, "contul n-a primit semnul: ar putea porni testarea iar");
  assert.equal(cont?.plan, "free");
  assert.equal(cont?.plan_expires_at, randuri[0].plan_expires_at, "oglinda de pe cont");

  /* A doua cerere (crearea magazinului a cazut, omul reia): aceeasi testare, niciun rand nou. */
  const a2a = await pornesteTestarea(client(baza), CONT);
  assert.deepEqual(a2a, prima);
  assert.equal(baza.randuri("abonamente_magazin").length, 1);
});

test("⚠ magazinul ia randul testarii, iar `trial_start` se raporteaza numai atunci", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  assert.equal((await pornesteTestarea(client(baza), CONT)).fel, "pornita");
  const magazin = await magazinNou(baza, CONT);
  assert.equal(abonamentul(baza, magazin)?.sursa, "testare");
  assert.equal(await magazinulAreTestarea(client(baza), magazin), true);

  /* Al doilea magazin nu primeste nimic: o testare pe cont, pentru primul magazin. */
  assert.deepEqual(await pornesteTestarea(client(baza), CONT), { fel: "refuzata" });
  assert.equal(await areDreptLaTestare(client(baza), CONT), false);
});

test("⚠ o plata care asteapta bate testarea: magazinul o ia pe ea, iar testarea nu se raporteaza", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  assert.equal((await pornesteTestarea(client(baza), CONT)).fel, "pornita");
  /* Intre pornire si creare soseste webhook-ul unei plati facute din alta fila. */
  await baza.from("abonamente_magazin").insert({
    cont_in_asteptare: CONT, plan: "premium", plan_interval: "monthly", plan_expires_at: peste(400), sursa: "stripe",
    stripe_subscription_id: "sub_1",
  });
  const magazin = await magazinNou(baza, CONT);
  assert.equal(abonamentul(baza, magazin)?.plan, "premium");
  assert.equal(await magazinulAreTestarea(client(baza), magazin), false);
});

test("⚠ cine are deja o plata care asteapta nu porneste o testare", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  await baza.from("abonamente_magazin").insert({
    cont_in_asteptare: CONT, plan: "basic", plan_interval: "monthly", plan_expires_at: peste(400), sursa: "stripe",
    stripe_subscription_id: "sub_2",
  });
  assert.deepEqual(await pornesteTestarea(client(baza), CONT), { fel: "refuzata" });
  assert.equal(await areDreptLaTestare(client(baza), CONT), false, "chenarul n-are ce cauta pe pagina");
  assert.equal(baza.randuri("abonamente_magazin").length, 1);
  assert.equal(baza.randuri("users_profile")[0].testarea_folosita_la, null, "semnul nu se pune pe un refuz");
});

test("⚠ doua apasari deodata pe „Începe gratuit”: o singura testare, aceeasi pentru amandoua", async () => {
  /*
   * Din planul aprobat. Pe baza de proba functia e o copie fara concurenta reala: ordonarea pe randul contului o
   * probeaza functia adevarata (doua chemari deodata pe DEMO, M08). Aici se pazeste ca modulul nu adauga nimic peste
   * ea: amandoua cererile primesc aceeasi testare si ramane un singur rand.
   */
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  const [a, b] = await Promise.all([pornesteTestarea(client(baza), CONT), pornesteTestarea(client(baza), CONT)]);
  assert.equal(a.fel, "pornita");
  assert.deepEqual(b, a);
  assert.equal(baza.randuri("abonamente_magazin").length, 1);
});

test("⚠ plata in timpul testarii: randul magazinului devine platit, fara un al doilea rand, iar panoul ramane deschis", async () => {
  /*
   * Din planul aprobat. Plata din Setari > Abonament (ori din reactivare) duce magazinul in metadate, deci
   * evenimentele Stripe scriu chiar randul lui, peste testare: altfel magazinul ar ramane pe testare cu banii luati.
   */
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, CONT);
  assert.equal((await pornesteTestarea(db, CONT)).fel, "pornita");
  const magazin = await magazinNou(baza, CONT);
  assert.equal(abonamentul(baza, magazin)?.sursa, "testare");

  const metadata = { user_id: CONT, plan: "basic", interval: "monthly", ...metadateleMagazinului({ id: magazin }) };
  const expira = new Date(Date.now() + 30 * ZI).toISOString();
  assert.deepEqual(
    await laAbonamentNou(db, { metadata, customerId: "cus_t", subscriptionId: "sub_t", plan: "basic", interval: "monthly", expiraLa: expira }),
    { fel: "scris", magazine: [magazin] },
  );

  assert.equal(baza.randuri("abonamente_magazin").length, 1, "plata a scris un rand nou langa testare");
  const rand = abonamentul(baza, magazin);
  assert.equal(rand?.plan, "basic");
  assert.equal(rand?.plan_expires_at, expira);
  assert.equal(rand?.sursa, "stripe", "randul platit poarta inca sursa testarii");
  assert.equal(rand?.stripe_subscription_id, "sub_t");
  assert.equal(await magazinulAreTestarea(db, magazin), false);

  const dupaPlata = await abonamentulMagazinului(db, magazin);
  assert.equal(eTestare(dupaPlata), false);
  assert.equal(motivInactivMagazin(dupaPlata, []), null);
  assert.equal(limitaDeProduse(dupaPlata), PLAN_PRODUCT_LIMITS.basic);
  /* Semnul ramane: un magazin nou al aceluiasi cont nu mai primeste testarea. */
  assert.equal(await areDreptLaTestare(db, CONT), false);
});

test("⚠ oprirea la termen: pana la data testarii magazinul lucreaza, dupa ea panoul si vitrina se opresc", async () => {
  /* Din planul aprobat. Regula panoului citeste ceasul, nu primeste unul: trecerea zilelor se face pe data randului. */
  const baza = bazaAbonamente();
  const db = client(baza);
  await contNou(baza, CONT);
  assert.equal((await pornesteTestarea(db, CONT)).fel, "pornita");
  const magazin = await magazinNou(baza, CONT);

  const inTestare = await abonamentulMagazinului(db, magazin);
  assert.equal(eTestareActiva(inTestare), true);
  assert.equal(motivInactivMagazin(inTestare, []), null, "panoul se opreste in timpul testarii");
  assert.equal(abonamentulOpresteVitrina(inTestare), false, "vitrina se opreste in timpul testarii");
  assert.equal(limitaDeProduse(inTestare), LIMITA_IN_TESTARE);

  await baza.from("abonamente_magazin").update({ plan_expires_at: new Date(Date.now() - 60_000).toISOString() })
    .eq("business_id", magazin);
  const dupaTermen = await abonamentulMagazinului(db, magazin);
  assert.equal(eTestareExpirata(dupaTermen), true);
  assert.equal(motivInactivMagazin(dupaTermen, []), "trial", "panoul nu se opreste la termen");
  assert.equal(abonamentulOpresteVitrina(dupaTermen), true, "vitrina nu se opreste la termen");
  assert.equal(limitaDeProduse(dupaTermen), PLAN_PRODUCT_LIMITS.free);
  /* Testarea nu se reia: contul are magazin si semnul ramane. */
  assert.deepEqual(await pornesteTestarea(db, CONT), { fel: "refuzata" });
});

test("⚠ dreptul la testare: numai contul fara magazin, fara semn, fara plan si fara data", async () => {
  const cazuri: [string, Record<string, unknown>, boolean][] = [
    ["cont nou", {}, true],
    ["testarea folosita (semnul)", { testarea_folosita_la: peste(-30) }, false],
    ["o testare de dinainte de 12.10.2026 (data pe cont)", { plan_expires_at: peste(-30) }, false],
    ["un plan pe cont", { plan: "basic", plan_expires_at: peste(30) }, false],
    ["un plan pus de mana, fara data", { plan: "ultra" }, false],
  ];
  for (const [nume, campuri, asteptat] of cazuri) {
    const baza = bazaAbonamente();
    await contNou(baza, CONT, campuri);
    assert.equal(await areDreptLaTestare(client(baza), CONT), asteptat, nume);
    assert.equal((await pornesteTestarea(client(baza), CONT)).fel, asteptat ? "pornita" : "refuzata", `${nume}: baza spune altceva decat pagina`);
  }

  /* Un magazin (si sters, contul pastreaza semnul pus de migratie; aici: magazinul inca exista). */
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  await magazinNou(baza, CONT);
  assert.equal(await areDreptLaTestare(client(baza), CONT), false, "cont cu magazin");

  /* Testarea care asteapta magazinul (crearea a cazut): chenarul ramane, ca omul sa reia cu aceeasi testare. */
  const reluare = bazaAbonamente();
  await contNou(reluare, CONT);
  await pornesteTestarea(client(reluare), CONT);
  assert.equal(await areDreptLaTestare(client(reluare), CONT), true);
  /* Dupa 15 zile fara magazin, testarea care asteapta s-a incheiat: chenarul nu mai apare (baza ar refuza-o). */
  assert.equal(await areDreptLaTestare(client(reluare), CONT, Date.now() + (ZILE_TESTARE + 1) * ZI), false);

  /* O testare pusa de mana de un administrator, care asteapta magazinul, nu e una pornita de om: n-o mai porneste. */
  const deMana = bazaAbonamente();
  await contNou(deMana, CONT);
  await deMana.from("abonamente_magazin").insert({ cont_in_asteptare: CONT, plan: "free", plan_expires_at: peste(10), sursa: "admin" });
  assert.equal(await areDreptLaTestare(client(deMana), CONT), false, "un rand pus de mana in asteptare");
  assert.deepEqual(await pornesteTestarea(client(deMana), CONT), { fel: "refuzata" });

  /* Ce nu se poate citi raspunde „nu”: planurile raman, chenarul nu se arata. Tabelul cade pentru toate citirile lui. */
  for (const tabel of ["users_profile", "businesses", "abonamente_magazin"]) {
    const cazuta = bazaAbonamente();
    await contNou(cazuta, CONT);
    cazuta.cade(tabel, "select", "baza a cazut", 10);
    assert.equal(await areDreptLaTestare(client(cazuta), CONT), false, `citirea din ${tabel} a cazut`);
  }
});

test("baza care nu raspunde: `eroare`, nu „refuzata” si nici „pornita”", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  baza.cadeFunctia("porneste_testarea", "statement timeout");
  assert.deepEqual(await pornesteTestarea(client(baza), CONT), { fel: "eroare", mesaj: "statement timeout" });
  assert.equal(baza.randuri("abonamente_magazin").length, 0);
});

test("magazinul care nu e in testare (ori a carui citire cade) nu raporteaza o testare", async () => {
  const baza = bazaAbonamente();
  await contNou(baza, CONT);
  const magazin = await magazinNou(baza, CONT);
  assert.equal(await magazinulAreTestarea(client(baza), magazin), false, "magazin fara rand");
  baza.cade("abonamente_magazin", "select");
  assert.equal(await magazinulAreTestarea(client(baza), magazin), false, "citire cazuta");

  /* Randul magazinului, citit la ACUM: testarea omului in curs (martorul), incheiata, ori pusa de mana. */
  const cazuri: [string, Record<string, unknown>, boolean][] = [
    ["testarea omului, in curs", { sursa: "testare", plan_expires_at: peste(5) }, true],
    ["testarea omului, incheiata", { sursa: "testare", plan_expires_at: peste(-1) }, false],
    ["o testare pusa de mana", { sursa: "admin", plan_expires_at: peste(5) }, false],
  ];
  for (const [nume, campuri, asteptat] of cazuri) {
    const b = bazaAbonamente();
    await contNou(b, CONT);
    const m = await magazinNou(b, CONT);
    await b.from("abonamente_magazin").insert({ business_id: m, plan: "free", ...campuri });
    assert.equal(await magazinulAreTestarea(client(b), m, ACUM), asteptat, nume);
  }
});

test("⚠ un plan platit care asteapta magazinul: pagina arata „plan”, iar crearea fara sesiune trece pe el", async () => {
  /*
   * Planul aprobat pe 08.12.2026: un cont caruia administratorul i-a pus un plan (ca maroxshop27) isi creeaza magazinul
   * de la pasul de plan, fara linia din Consola. Ce arata pagina (`ofertaPasuluiDePlan`) trebuie sa fie chiar ce
   * primeste crearea fara sesiune Stripe (`abonamentulPentruMagazinNou`): altfel butonul ar promite un magazin pe care
   * crearea il refuza, ori ar lipsi unde crearea l-ar da.
   */
  const FARA_SESIUNE = { ok: false, motiv: "fara-sesiune" } as const;
  const viitor = new Date(Date.now() + 10 * ZI).toISOString();
  const trecut = new Date(Date.now() - ZI).toISOString();
  const cazuri: [string, Record<string, unknown> | null, OfertaPasuluiDePlan["fel"]][] = [
    ["plan pus de un administrator", { plan: "basic", plan_interval: null, plan_expires_at: viitor, sursa: "admin" }, "plan"],
    ["plata cu intoarcerea pierduta", {
      plan: "premium", plan_interval: "monthly", plan_expires_at: viitor, sursa: "stripe", stripe_subscription_id: "sub_p",
    }, "plan"],
    ["plan platit, expirat", { plan: "ultra", plan_interval: null, plan_expires_at: trecut, sursa: "admin" }, "nimic"],
    ["o testare pusa de mana", { plan: "free", plan_interval: null, plan_expires_at: viitor, sursa: "admin" }, "nimic"],
    ["nimic in asteptare", null, "testare"],
  ];
  for (const [nume, rand, asteptat] of cazuri) {
    const baza = bazaAbonamente();
    await contNou(baza, CONT);
    if (rand) await baza.from("abonamente_magazin").insert({ cont_in_asteptare: CONT, ...rand });
    const oferta = await ofertaPasuluiDePlan(client(baza), CONT);
    assert.equal(oferta.fel, asteptat, nume);
    if (oferta.fel === "plan") {
      assert.equal(oferta.plan, rand?.plan, `${nume}: planul aratat`);
      assert.equal(oferta.pana, rand?.plan_expires_at, `${nume}: data aratata`);
    }
    const poarta = await abonamentulPentruMagazinNou(client(baza), CONT, FARA_SESIUNE);
    assert.equal(poarta.ok, asteptat === "plan", `${nume}: pagina si crearea nu spun acelasi lucru`);
  }

  /* Cu un plan platit care asteapta, testarea nu se mai ofera (si baza ar refuza-o). */
  const cuPlata = bazaAbonamente();
  await contNou(cuPlata, CONT);
  await cuPlata.from("abonamente_magazin").insert({ cont_in_asteptare: CONT, plan: "basic", plan_expires_at: viitor, sursa: "admin" });
  assert.equal(await areDreptLaTestare(client(cuPlata), CONT), false);
  assert.deepEqual(await pornesteTestarea(client(cuPlata), CONT), { fel: "refuzata" });

  /* Un cont care are deja magazin nu e la pasul de plan: nimic in plus (al doilea magazin are pagina lui). */
  const cuMagazin = bazaAbonamente();
  await contNou(cuMagazin, CONT);
  await magazinNou(cuMagazin, CONT);
  await cuMagazin.from("abonamente_magazin").insert({ cont_in_asteptare: CONT, plan: "basic", plan_expires_at: viitor, sursa: "admin" });
  assert.deepEqual(await ofertaPasuluiDePlan(client(cuMagazin), CONT), { fel: "nimic" });

  /* Magazinul creat ia chiar planul care il astepta. */
  const creare = bazaAbonamente();
  await contNou(creare, CONT);
  await creare.from("abonamente_magazin").insert({ cont_in_asteptare: CONT, plan: "basic", plan_expires_at: viitor, sursa: "admin" });
  const magazin = await magazinNou(creare, CONT);
  assert.equal(abonamentul(creare, magazin)?.plan, "basic");
  assert.equal(abonamentul(creare, magazin)?.sursa, "admin");
});

test("panoul, reactivarea si expedierile recunosc testarea dupa aceeasi regula", () => {
  const panou = readFileSync("src/app/(dashboard)/layout.tsx", "utf8");
  assert.match(panou, /const zileTestare = eTestareActiva\(abonament\) \? zileRamase\(abonament\.plan_expires_at\) : null;/);
  assert.equal(panou.split("zileTestare={zileTestare}").length - 1, 2, "meniul lateral si antetul primesc amandoua zilele");
  assert.match(panou, /eTestare\(abonament\) && abonament\.plan_expires_at \? \(/, "banda testarii");

  /* „Lipsa” (magazin fara rand) nu e o testare incheiata: titlul ei apare numai pe forma `free` + data trecuta. */
  const reactivare = readFileSync("src/app/reactivare/page.tsx", "utf8");
  assert.match(reactivare, /testareExpirata=\{reason === "trial" && abonament\.stare !== "lipsa" && eTestareExpirata\(abonament\)\}/);
  /*
   * Pagina testarii incheiate: subtitlul spune ce e de facut. Ca datele raman o spune randul de dedesubt, pentru toti;
   * proba in browser (DEMO, 08.12.2026) a gasit subtitlul repetandu-l.
   */
  const pagina = readFileSync("src/app/reactivare/ReactivateClient.tsx", "utf8");
  assert.match(pagina, /\? "Perioada de testare gratuită a expirat"/);
  const subtitlu = pagina.match(/const subtitle = testareExpirata\n\s+\? "([^"]+)"/)?.[1] ?? "";
  assert.ok(subtitlu.startsWith("Alege un plan"), `subtitlul testarii incheiate: „${subtitlu}”`);
  assert.doesNotMatch(subtitlu, /păstr|pastr/);
  assert.match(pagina, /Datele tale \(produse, comenzi, setari\) sunt pastrate integral\./);
  const expedieri = readFileSync("src/lib/subscription-server.ts", "utf8");
  assert.match(expedieri, /if \(motiv === "trial" && abonament\.stare !== "lipsa" && eTestareExpirata\(abonament\)\) \{/);
});

// ───────────────────────────── 3. textele ─────────────────────────────

function fisiere(dosar: string): string[] {
  const iesire: string[] = [];
  for (const n of readdirSync(dosar)) {
    const p = join(dosar, n);
    if (statSync(p).isDirectory()) iesire.push(...fisiere(p));
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) iesire.push(p);
  }
  return iesire;
}

/* Textele juridice sunt ale proprietarului, transcrise; se schimba numai cu textul lui nou. */
const JURIDICE = ["src/lib/website/termeni.ts", "src/lib/website/confidentialitate.ts", "src/lib/website/cookies.ts"];

test("⚠ oriunde se promite testarea, se promit 15 zile, cat tine in cod", () => {
  /* „15 zile gratuit”, „Testează gratuit 15 zile”, „gratuita 15 zile”, „15 zile gratuite”. */
  const TIPAR = /(\d+)\s+(?:de\s+)?zile\s+(?:gratuit|gratis)|testeaz[aă] gratuit\s+(\d+)\s+zile|gratuit[aă]?\s+(\d+)\s+zile/gi;
  const gresite: string[] = [];
  let gasite = 0;
  for (const abs of fisiere("src")) {
    const rel = abs.replace(/\\/g, "/");
    if (JURIDICE.includes(rel)) continue;
    const text = readFileSync(abs, "utf8");
    for (const m of text.matchAll(TIPAR)) {
      gasite++;
      const zile = Number(m[1] ?? m[2] ?? m[3]);
      if (zile !== ZILE_TESTARE) gresite.push(`${rel}: „${m[0]}”`);
    }
  }
  assert.ok(gasite >= 5, `s-au gasit doar ${gasite} promisiuni: cautarea s-a stricat?`);
  assert.deepEqual(gresite, []);
});

test("⚠ nicaieri nu mai scrie limita veche a testarii (10 produse)", () => {
  /* Numai textul care ajunge la oameni: comentariile pot povesti ce a fost (in `pricing.ts`, cardul de dinainte). */
  const TIPAR = /(testar|testăr|testare|trial)[^\n.]{0,80}\b10 (de )?produse|\b10 (de )?produse[^\n.]{0,80}(testar|testăr|trial)/i;
  const gasite: string[] = [];
  for (const abs of fisiere("src")) {
    const rel = abs.replace(/\\/g, "/");
    if (JURIDICE.includes(rel)) continue;
    faraComentarii(readFileSync(abs, "utf8")).split("\n").forEach((rand, i) => {
      if (TIPAR.test(rand)) gasite.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(gasite, []);
});

test("cardul „Testare” din preturi spune zilele si limita din cod", () => {
  const card = PRICING_PLANS.find((p) => p.id === "trial");
  assert.ok(card, "cardul testarii lipseste din preturi");
  assert.ok(card.features.includes(`Acces complet ${ZILE_TESTARE} zile`), card.features.join(" | "));
  assert.ok(card.features.includes(`Până la ${LIMITA_IN_TESTARE} de produse`), card.features.join(" | "));
  /* Patru carduri, patru coloane: testarea plus cele trei planuri. */
  assert.deepEqual(PRICING_PLANS.map((p) => p.id), ["trial", "basic", "premium", "ultra"]);
  assert.match(readFileSync("src/components/website/PricingSection.tsx", "utf8"), /lg:grid-cols-4/);
});

test("⚠ butoanele de pornire ale site-ului ofera testarea, ca inainte de 12.10.2026", () => {
  const cere = (cale: string, text: string) =>
    assert.ok(readFileSync(cale, "utf8").includes(text), `${cale} nu mai spune „${text}”`);
  cere("src/components/website/site-header/SiteHeader.tsx", "Începe gratuit");
  cere("src/components/website/site-header/MobileNav.tsx", "Începe gratuit");
  cere("src/components/website/sections/Hero.tsx", 'label: "Începe gratuit"');
  cere("src/components/website/PageShell.tsx", "Începe gratuit");
  cere("src/components/website/sections/FinalCta.tsx", "Începe gratuit acum");
  cere("src/lib/blog/indemn.ts", 'eticheta: "Începe gratuit"');
  /* Promisiunea „fara card” e adevarata: testarea nu cere nicio plata. */
  cere("src/components/website/sections/Hero.tsx", "fără card de credit");

  /* Nicio pagina a site-ului nu a ramas pe eticheta din vremea fara testare. */
  const ramase = fisiere("src/app/(website)").concat(fisiere("src/components/website"))
    .filter((f) => readFileSync(f, "utf8").includes('label: "Începe acum"'))
    .map((f) => f.replace(/\\/g, "/"));
  assert.deepEqual(ramase, []);
});

test("emailul pentru conturile fara magazin pomeneste testarea", () => {
  const sursa = readFileSync("src/lib/email-automations.ts", "utf8");
  assert.match(sursa, new RegExp(`Testarea e gratuita ${ZILE_TESTARE} zile, fara card\\.`));
});

test("⚠ lista de produse vorbeste de testare cat tine ea, nu de „fara abonament”", () => {
  /*
   * In testare planul e tot `free`. Fara ramura `testare`, capul listei scria „Fără abonament, magazinul poate avea
   * 500 de produse” (proba in browser pe DEMO, 08.12.2026), desi un magazin fara abonament are 10.
   */
  const s = readFileSync("src/components/dashboard/produse/piese.tsx", "utf8");
  const antet = s.slice(s.indexOf("export function AntetProduse"), s.indexOf("export function ActiuniAntetProduse"));
  assert.match(
    antet,
    /limita\.testare \? "Testarea gratuită include" : limita\.plan \? `Planul \$\{limita\.plan\} include` : "Fără abonament, magazinul poate avea"/,
  );
  /* Nota de langa limita: si aproape de ea, si la ea. */
  const nota = s.slice(s.indexOf("export function NotaLimita"));
  assert.equal((nota.match(/\(limita\.testare\n\s+\? `Ai/g) ?? []).length, 2);
  /* Pagina ii da semnul testarii si nu numeste planul gratuit. */
  const pagina = readFileSync("src/app/(dashboard)/dashboard/products/page.tsx", "utf8");
  assert.match(pagina, /const testare = eTestareActiva\(abonament\);/);
  assert.match(pagina, /plan: testare \|\| plan === "free" \|\| plan === "trial" \? null : PLAN_LABELS\[plan\] \?\? null, testare \}/);
});
