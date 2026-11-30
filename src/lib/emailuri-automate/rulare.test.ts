import test from "node:test";
import assert from "node:assert/strict";

import type { BazaInMemorie, Rand } from "@/lib/probe/baza-in-memorie";
import { bazaAbonamente, client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import { ruleazaEmailurileAutomate, type UtilizatorAuth } from "./rulare";

/*
 * E-MAILURILE AUTOMATE, RULATE CAP-COADA pe o baza in memorie, cu un expeditor care doar tine minte
 * (etapa E4 din docs/magazine-si-roluri/PLAN.md).
 *
 * Cronul adevarat trimite si isi scrie urma, deci nu se poate rula pe o baza cu oameni ca sa vezi ce face. Aici
 * ruleaza ACELASI cod (ruta doar ii da uneltele), iar ce se pazeste e ce l-ar costa pe un comerciant:
 *  - al doilea magazin al unui om isi primeste e-mailurile lui (pana la E4 cronul vedea un singur magazin de om);
 *  - nimeni nu primeste a doua oara un e-mail primit inainte de E4, nici inainte, nici dupa completarea datelor vechi;
 *  - un e-mail despre OM („n-ai mai intrat”) pleaca o data, oricate magazine ar avea.
 */

const ACUM = new Date("2026-11-30T10:00:00.000Z");
const ZI = 86_400_000;
const acumZile = (n: number) => new Date(ACUM.getTime() - n * ZI).toISOString();
const pesteZile = (n: number) => new Date(ACUM.getTime() + n * ZI).toISOString();
const acumOre = (n: number) => new Date(ACUM.getTime() - n * 3_600_000).toISOString();

const OM = "om-1";

function numaraPeMagazin(randuri: Rand[]): Record<string, number> {
  const numar: Record<string, number> = {};
  for (const r of randuri) numar[r.business_id as string] = (numar[r.business_id as string] ?? 0) + 1;
  return numar;
}

/** Baza abonamentelor, plus ce mai citeste cronul: urma trimiterilor, comenzile si functia de numarat. */
function bazaCronului(): BazaInMemorie {
  const baza = bazaAbonamente();
  baza.tabel("email_automations", {
    implicite: (b) => ({ id: `urma-${b.numar()}`, business_id: null, sent_at: b.clipa() }),
    /* Unicitatea de dinainte de E4, pastrata: (om, cheie). Cheile pe magazin difera intre ele, deci nu se ciocnesc. */
    unice: [{ nume: "email_automations_user_id_email_key_key", coloane: ["user_id", "email_key"] }],
  });
  baza.tabel("orders", {
    implicite: (b) => ({ id: `comanda-${b.numar()}`, order_number: `#${b.numar()}`, customer_name: "Client", total: 100 }),
  });
  baza.tabel("products", { implicite: (b) => ({ id: `produs-${b.numar()}` }) });
  /* `numar_produse_si_comenzi()`: toate randurile, pe magazin, fara niciun filtru. */
  baza.functie("numar_produse_si_comenzi", (_argumente, b) => ({
    produse: numaraPeMagazin(b.randuri("products")),
    comenzi: numaraPeMagazin(b.randuri("orders")),
  }));
  return baza;
}

async function om(baza: BazaInMemorie, id = OM, campuri: Rand = {}): Promise<UtilizatorAuth> {
  await contNou(baza, id, {
    full_name: "Ana", onboarding_step: "done", onboarding_completed: true, created_at: acumZile(60), ...campuri,
  });
  return { id, email: `${id}@exemplu.test`, last_sign_in_at: acumOre(5), app_metadata: {} };
}

async function magazin(baza: BazaInMemorie, nume: string, campuri: Rand = {}, userId = OM): Promise<string> {
  return magazinNou(baza, userId, { slug: nume, business_name: nume, created_at: acumZile(30), ...campuri });
}

async function abonament(baza: BazaInMemorie, businessId: string, campuri: Rand): Promise<void> {
  const { error } = await baza.from("abonamente_magazin").insert({ business_id: businessId, ...campuri });
  assert.equal(error, null);
}

const deProba = (expiraPeste: number) => ({ plan: "free", plan_expires_at: pesteZile(expiraPeste) });
const platit = { plan: "ultra", plan_interval: "annual", plan_expires_at: pesteZile(200), sursa: "stripe" };

async function produse(baza: BazaInMemorie, businessId: string, cate: number): Promise<void> {
  for (let i = 0; i < cate; i++) await baza.from("products").insert({ business_id: businessId });
}

async function comenzi(baza: BazaInMemorie, businessId: string, cate: number, la = acumZile(3)): Promise<void> {
  for (let i = 0; i < cate; i++) await baza.from("orders").insert({ business_id: businessId, created_at: la });
}

async function urmaVeche(baza: BazaInMemorie, cheie: string, businessId: string | null = null, userId = OM): Promise<void> {
  const { error } = await baza.from("email_automations").insert({ user_id: userId, email_key: cheie, business_id: businessId });
  assert.equal(error, null);
}

interface Trimis { catre: string; cheie: string; continut: string }

async function ruleaza(baza: BazaInMemorie, utilizatori: UtilizatorAuth[], laTrimitere?: (t: Trimis) => Promise<void> | void) {
  const trimise: Trimis[] = [];
  const erori: { message: string; severity?: string }[] = [];
  const jurnal = console.log;
  console.log = () => {};
  try {
    const rezultat = await ruleazaEmailurileAutomate({
      admin: client(baza),
      acum: ACUM,
      utilizatori,
      trimite: async (catre, e) => {
        const t = { catre, cheie: e.key, continut: `${e.subject} ${e.html}` };
        trimise.push(t);
        await laTrimitere?.(t);
        return true;
      },
      noteazaEroare: async (e) => { erori.push(e); },
    });
    return { rezultat, trimise, erori, chei: trimise.map((t) => t.cheie) };
  } finally {
    console.log = jurnal;
  }
}

/** Magazinul in care deschide panoul butonul unui e-mail (prin `/dashboard/alt-magazin`), sau `null` la o adresa simpla. */
function magazinulButonului(continut: string): string | null {
  const m = /<a href="([^"]+)" style="display:inline-block;background:#07c527;/.exec(continut);
  assert.ok(m, "e-mailul nu are buton");
  const adresa = new URL(m[1].replace(/&amp;/g, "&"));
  return adresa.pathname === "/dashboard/alt-magazin" ? adresa.searchParams.get("magazin") : null;
}

/** Urma din baza, ca perechi „cheie -> magazin”, sortate. */
function urma(baza: BazaInMemorie, userId = OM): string[] {
  return baza.randuri("email_automations")
    .filter((r) => r.user_id === userId)
    .map((r) => `${r.email_key} -> ${r.business_id ?? "cont"}`)
    .sort();
}

// ───────────────────────────── doua magazine pe un cont ─────────────────────────────

test("⚠⚠ doua magazine pe un cont: FIECARE isi primeste e-mailurile lui, o singura data", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  /* Primul: de 10 zile, in proba, fara produse. Al doilea: de 4 zile, in proba, cu produse. */
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(4) });
  await abonament(baza, m1, deProba(20));
  await abonament(baza, m2, deProba(26));
  await produse(baza, m2, 2);

  const prima = await ruleaza(baza, [ana]);
  assert.deepEqual(prima.rezultat, { ok: true, procesati: 1, trimise: 3 });
  assert.deepEqual(prima.chei, ["trial_tips_3d", "no_products_2d", "trial_tips_3d"], "primul: sfaturi + „nu ai produse”; al doilea: sfaturi");
  assert.match(prima.trimise[1].continut, /Primul/, "„nu ai produse” vorbeste despre magazinul fara produse");
  /*
   * Butonul fiecarui e-mail deschide panoul in magazinul LUI (etapa E5). Cu o adresa simpla, „Adauga primul produs”
   * l-ar fi dus pe om in magazinul in care se afla browserul, adica, la fel de bine, in cel care are deja produse.
   */
  assert.deepEqual(prima.trimise.map((t) => magazinulButonului(t.continut)), [m1, m1, m2]);
  assert.deepEqual(urma(baza), [
    `no_products_2d#${m1} -> ${m1}`,
    `trial_tips_3d#${m1} -> ${m1}`,
    `trial_tips_3d#${m2} -> ${m2}`,
  ]);

  const aDoua = await ruleaza(baza, [ana]);
  assert.deepEqual(aDoua.rezultat, { ok: true, procesati: 1, trimise: 0 }, "la rularea urmatoare nu pleaca nimic");
  assert.equal(urma(baza).length, 3);
});

test("⚠⚠ randurile de dinainte de E4 (fara magazin) nu se retrimit: nici primului magazin, nici celui de-al doilea", async () => {
  /* Starea dintre migratie si completarea datelor: urma veche are cheia simpla si niciun magazin. */
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(4) });
  await abonament(baza, m1, deProba(20));
  await abonament(baza, m2, deProba(26));
  await urmaVeche(baza, "trial_tips_3d");
  await urmaVeche(baza, "no_products_2d");

  const { rezultat, chei } = await ruleaza(baza, [ana]);
  /* Niciunul dintre magazine n-are produse si amandoua ar primi sfaturile: urma veche le tine loc amandurora. */
  assert.deepEqual(chei, [], "un rand vechi fara magazin nu spune al cui a fost, deci nu se retrimite nimanui");
  assert.deepEqual(rezultat, { ok: true, procesati: 1, trimise: 0 });
  assert.deepEqual(urma(baza), ["no_products_2d -> cont", "trial_tips_3d -> cont"], "urma veche ramane cum era");
});

test("⚠⚠ dupa completarea datelor vechi: primul magazin nu primeste nimic din nou, al doilea isi primeste e-mailurile", async () => {
  /* `privat.pune_magazinul_pe_datele_contului()` a pus magazinul pe randurile vechi: cheia a ramas simpla. */
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(40) });
  await abonament(baza, m1, deProba(20));
  await urmaVeche(baza, "trial_tips_3d", m1);
  await urmaVeche(baza, "no_products_2d", m1);

  assert.deepEqual((await ruleaza(baza, [ana])).chei, [], "cu un singur magazin, completarea nu schimba nimic");

  /* Omul isi face al doilea magazin (etapa E5). */
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(4) });
  await abonament(baza, m2, deProba(26));

  const { chei } = await ruleaza(baza, [ana]);
  assert.deepEqual(chei, ["trial_tips_3d", "no_products_2d"], "doar ale magazinului nou");
  assert.deepEqual(urma(baza), [
    `no_products_2d -> ${m1}`,
    `no_products_2d#${m2} -> ${m2}`,
    `trial_tips_3d -> ${m1}`,
    `trial_tips_3d#${m2} -> ${m2}`,
  ]);
});

test("planul e al MAGAZINULUI: cel platit nu primeste e-mailurile de proba ale celuilalt", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Platit");
  const m2 = await magazin(baza, "In proba", { created_at: acumZile(20) });
  await abonament(baza, m1, platit);
  await abonament(baza, m2, deProba(2));
  for (const m of [m1, m2]) { await produse(baza, m, 1); await comenzi(baza, m, 2); }

  const { chei, trimise } = await ruleaza(baza, [ana]);
  assert.deepEqual(chei, ["trial_expires_3d"]);
  assert.match(trimise[0].continut, /In proba/, "e-mailul numeste magazinul a carui proba expira");
  assert.deepEqual(urma(baza), [`trial_expires_3d#${m2} -> ${m2}`]);
});

test("un magazin fara niciun rand de abonament nu primeste e-mailuri de proba", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  await magazin(baza, "Fara abonament", { created_at: acumZile(20) });
  assert.deepEqual((await ruleaza(baza, [ana])).chei, []);
});

// ───────────────────────────── e-mailurile despre OM ─────────────────────────────

test("⚠ „n-ai mai intrat” e despre OM: cu doua magazine platite pleaca O DATA, cu urma pe cont", async () => {
  const baza = bazaCronului();
  const ana = { ...(await om(baza)), last_sign_in_at: acumZile(8) };
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(90) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(50) });
  await abonament(baza, m1, platit);
  await abonament(baza, m2, platit);

  const prima = await ruleaza(baza, [ana]);
  assert.deepEqual(prima.chei, ["inactive_7d"], "o data, nu cate o data pe magazin");
  assert.equal(magazinulButonului(prima.trimise[0].continut), null, "e despre om, nu despre un magazin: adresa simpla");
  assert.deepEqual(urma(baza), ["inactive_7d -> cont"], "cheia simpla, fara magazin");
  assert.deepEqual((await ruleaza(baza, [ana])).chei, []);

  /* Dupa inca o saptamana: al doilea e-mail de inactivitate, tot o data. */
  const maiTarziu = { ...ana, last_sign_in_at: acumZile(15) };
  assert.deepEqual((await ruleaza(baza, [maiTarziu])).chei, ["inactive_14d"]);
  assert.deepEqual((await ruleaza(baza, [maiTarziu])).chei, []);
});

test("⚠ un rand vechi de inactivitate ajuns pe un magazin (la completare) tot tine loc pentru cont", async () => {
  const baza = bazaCronului();
  const ana = { ...(await om(baza)), last_sign_in_at: acumZile(8) };
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(90) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(50) });
  await abonament(baza, m1, platit);
  await abonament(baza, m2, platit);
  await urmaVeche(baza, "inactive_7d", m1);

  assert.deepEqual((await ruleaza(baza, [ana])).chei, [], "altfel al doilea magazin l-ar fi pornit din nou");
});

test("pasii de inscriere (inainte de magazin) raman pe cont, cu cheile de pana acum", async () => {
  const baza = bazaCronului();
  const abiaVenit = await om(baza, "om-nou", { onboarding_step: "registered", onboarding_completed: false, created_at: acumOre(3) });
  const oprit = await om(baza, "om-oprit", { onboarding_step: "plan", onboarding_completed: false, created_at: acumZile(4) });

  const { trimise } = await ruleaza(baza, [abiaVenit, oprit]);
  assert.deepEqual(trimise.map((t) => `${t.catre}: ${t.cheie}`), [
    "om-nou@exemplu.test: onboarding_not_started_2h",
    "om-oprit@exemplu.test: onboarding_stuck_24h",
    "om-oprit@exemplu.test: onboarding_help_3d",
  ]);
  assert.deepEqual(urma(baza, "om-nou"), ["onboarding_not_started_2h -> cont"]);
  assert.deepEqual(urma(baza, "om-oprit"), ["onboarding_help_3d -> cont", "onboarding_stuck_24h -> cont"]);
  assert.deepEqual((await ruleaza(baza, [abiaVenit, oprit])).chei, []);
});

// ───────────────────────────── comenzi ─────────────────────────────

test("⚠ prima comanda e a MAGAZINULUI: al doilea magazin isi primeste e-mailul la prima lui comanda", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(90) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(20) });
  await abonament(baza, m1, platit);
  await abonament(baza, m2, platit);
  /* Primul magazin si-a primit e-mailul demult (rand vechi, completat). Azi mai are o comanda. */
  await comenzi(baza, m1, 3, acumZile(30));
  await comenzi(baza, m1, 1, acumOre(1));
  await urmaVeche(baza, "first_order", m1);
  /* Al doilea magazin primeste acum prima lui comanda. */
  await comenzi(baza, m2, 1, acumOre(1));

  const { chei, trimise } = await ruleaza(baza, [ana]);
  assert.deepEqual(chei, ["first_order"]);
  assert.match(trimise[0].continut, /Al doilea/);
  assert.deepEqual(urma(baza), [`first_order -> ${m1}`, `first_order#${m2} -> ${m2}`]);
  assert.deepEqual((await ruleaza(baza, [ana])).chei, [], "aceeasi comanda nu mai porneste e-mailul la rularea urmatoare");
});

test("pragurile de comenzi (10, 50) se numara pe magazin", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(90) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(20) });
  await abonament(baza, m1, platit);
  await abonament(baza, m2, platit);
  await comenzi(baza, m1, 52, acumZile(10));
  await comenzi(baza, m2, 9, acumZile(5));
  await urmaVeche(baza, "milestone_10", m1);

  const prima = await ruleaza(baza, [ana]);
  assert.deepEqual(prima.chei, ["milestone_50"], "primul: 10 il avea deja, 50 e nou; al doilea n-a ajuns la 10");

  await comenzi(baza, m2, 1, acumZile(1));
  const aDoua = await ruleaza(baza, [ana]);
  assert.deepEqual(aDoua.chei, ["milestone_10"], "al doilea ajunge la 10 comenzi: e-mailul lui, desi contul il primise pentru primul");
  assert.deepEqual(urma(baza), [
    `milestone_10 -> ${m1}`,
    `milestone_10#${m2} -> ${m2}`,
    `milestone_50#${m1} -> ${m1}`,
  ]);
});

test("magazin oprit: fiecare magazin e anuntat pentru suspendarea LUI, iar o suspendare noua se anunta din nou", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const s1 = acumZile(2);
  const s2 = acumZile(1);
  const m1 = await magazin(baza, "Primul", { suspended_until: s1 });
  const m2 = await magazin(baza, "Al doilea", { suspended_until: s2 });
  /* Primul fusese anuntat inainte de E4. */
  await urmaVeche(baza, `store_offline:${s1}`);

  const prima = await ruleaza(baza, [ana]);
  assert.deepEqual(prima.chei, ["store_offline"]);
  assert.match(prima.trimise[0].continut, /Al doilea/);
  assert.deepEqual(urma(baza), [`store_offline:${s1} -> cont`, `store_offline:${s2}#${m2} -> ${m2}`]);

  /* Primul e repornit si cade iar, cu alta data de suspendare. */
  const s3 = acumOre(2);
  baza.schimba("businesses", (r) => r.id === m1, { suspended_until: s3 });
  const aDoua = await ruleaza(baza, [ana]);
  assert.deepEqual(aDoua.chei, ["store_offline"]);
  assert.match(aDoua.trimise[0].continut, /Primul/);
  assert.ok(urma(baza).includes(`store_offline:${s3}#${m1} -> ${m1}`));
});

// ───────────────────────────── cine nu primeste nimic ─────────────────────────────

test("administratorii, conturile fara adresa si cele lipsa din autentificare nu primesc nimic", async () => {
  const baza = bazaCronului();
  const admin = { ...(await om(baza, "om-admin")), app_metadata: { role: "admin" } };
  const faraAdresa = { ...(await om(baza, "om-fara-adresa")), email: null };
  await om(baza, "om-lipsa");
  for (const id of ["om-admin", "om-fara-adresa", "om-lipsa"]) {
    const m = await magazin(baza, `Magazinul lui ${id}`, { created_at: acumZile(10) }, id);
    await abonament(baza, m, deProba(20));
  }

  const { rezultat, chei } = await ruleaza(baza, [admin, faraAdresa]);
  assert.deepEqual(chei, []);
  assert.deepEqual(rezultat, { ok: true, procesati: 3, trimise: 0 });
  assert.equal(baza.randuri("email_automations").length, 0);
});

// ───────────────────────────── cand baza nu raspunde ─────────────────────────────

test("⚠ marcajul care nu se poate scrie opreste trimiterea: intai se revendica, apoi se trimite", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
  await abonament(baza, m1, deProba(20));
  baza.cade("email_automations", "insert", "disc plin");

  const { chei, erori } = await ruleaza(baza, [ana]);
  assert.deepEqual(chei, ["no_products_2d"], "primul e-mail (sfaturile) nu pleaca: marcajul lui a cazut");
  assert.equal(erori.length, 1);
  assert.equal(erori[0].severity, "critical");
  assert.match(erori[0].message, /NU s-a trimis: disc plin/);
  assert.deepEqual(urma(baza), [`no_products_2d#${m1} -> ${m1}`]);

  /* La rularea urmatoare, e-mailul pierdut pleaca: nu fusese marcat. */
  assert.deepEqual((await ruleaza(baza, [ana])).chei, ["trial_tips_3d"]);
});

test("⚠ doua rulari in acelasi timp: e-mailul revendicat de cealalta nu mai pleaca, si nu e o eroare", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
  await abonament(baza, m1, deProba(20));

  /* In timp ce pleaca primul e-mail, cealalta rulare il revendica pe urmatorul. */
  const { chei, erori } = await ruleaza(baza, [ana], async (t) => {
    if (t.cheie === "trial_tips_3d") await urmaVeche(baza, `no_products_2d#${m1}`, m1);
  });
  assert.deepEqual(chei, ["trial_tips_3d"], "„nu ai produse” l-a luat cealalta rulare");
  assert.deepEqual(erori, [], "unicitatea incalcata e raspunsul corect, nu o eroare");
});

test("⚠ o citire cazuta opreste rularea inainte de orice e-mail", async () => {
  const stricaciuni = [
    { motiv: "abonamente", strica: (b: BazaInMemorie) => b.cade("abonamente_magazin", "select") },
    { motiv: "numaratori", strica: (b: BazaInMemorie) => b.cadeFunctia("numar_produse_si_comenzi") },
  ] as const;
  for (const { motiv, strica } of stricaciuni) {
    const baza = bazaCronului();
    /* Un om oprit la inscriere si unul cu magazin in proba: amandoi ar primi e-mailuri la o rulare buna. */
    const oprit = await om(baza, "om-oprit", { onboarding_step: "plan", onboarding_completed: false, created_at: acumZile(4) });
    const ana = await om(baza);
    const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
    await abonament(baza, m1, deProba(20));
    strica(baza);

    const { rezultat, chei } = await ruleaza(baza, [oprit, ana]);
    assert.deepEqual(rezultat, { ok: false, motiv }, motiv);
    assert.deepEqual(chei, [], `${motiv}: fara planuri sau fara numere, toata lumea ar primi e-mailul gresit`);
    assert.equal(baza.randuri("email_automations").length, 0);

    /* Urmatoarea rulare, cu baza intreaga, trimite tot ce era de trimis. */
    const dupa = await ruleaza(baza, [oprit, ana]);
    assert.deepEqual([...dupa.chei].sort(), ["no_products_2d", "onboarding_help_3d", "onboarding_stuck_24h", "trial_tips_3d"]);
  }
});

// ───────────────────────────── simularea ─────────────────────────────

async function simuleaza(baza: BazaInMemorie, utilizatori: UtilizatorAuth[]) {
  const jurnal = console.log;
  console.log = () => {};
  try {
    return await ruleazaEmailurileAutomate({
      admin: client(baza),
      acum: ACUM,
      utilizatori,
      doarSimuleaza: true,
      trimite: async () => { throw new Error("simularea nu are voie sa trimita"); },
      noteazaEroare: async () => { throw new Error("simularea nu are ce eroare sa noteze"); },
    });
  } finally {
    console.log = jurnal;
  }
}

test("⚠ simularea numara ce ar pleca, fara sa scrie urma si fara sa trimita; rularea de dupa trimite exact atat", async () => {
  const baza = bazaCronului();
  const ana = await om(baza);
  const m1 = await magazin(baza, "Primul", { created_at: acumZile(10) });
  const m2 = await magazin(baza, "Al doilea", { created_at: acumZile(4) });
  await abonament(baza, m1, deProba(20));
  await abonament(baza, m2, deProba(26));
  await produse(baza, m2, 2);
  /* Un rand vechi, completat: „nu ai produse” al primului magazin a plecat demult si nu se numara. */
  await urmaVeche(baza, "no_products_2d", m1);

  const scrieri = () => baza.jurnal.filter((j) => j.operatie !== "select").length;
  const inainte = scrieri();
  const simulat = await simuleaza(baza, [ana]);
  assert.deepEqual(simulat, { ok: true, procesati: 1, trimise: 0, deTrimis: { trial_tips_3d: 2 } });
  assert.equal(scrieri(), inainte, "simularea nu scrie nimic in baza");
  assert.deepEqual(urma(baza), [`no_products_2d -> ${m1}`]);
  assert.deepEqual(await simuleaza(baza, [ana]), simulat, "a doua simulare da acelasi raspuns: prima n-a lasat nimic in urma");

  const adevarat = await ruleaza(baza, [ana]);
  assert.deepEqual(adevarat.chei, ["trial_tips_3d", "trial_tips_3d"], "rularea adevarata trimite exact ce a anuntat simularea");
  assert.deepEqual(await simuleaza(baza, [ana]), { ok: true, procesati: 1, trimise: 0, deTrimis: {} }, "dupa rulare nu mai e nimic de trimis");
});

test("⚠ simularea, in starea din ziua lansarii: toata urma e veche si fara magazin, deci nu ar pleca nimic", async () => {
  /* Zece oameni, fiecare cu magazinul lui in proba si cu e-mailurile lui deja primite inainte de E4. */
  const baza = bazaCronului();
  const oameni: UtilizatorAuth[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = `om-${i}`;
    oameni.push(await om(baza, id));
    const m = await magazin(baza, `Magazinul ${i}`, { created_at: acumZile(10) }, id);
    await abonament(baza, m, deProba(20));
    await urmaVeche(baza, "trial_tips_3d", null, id);
    await urmaVeche(baza, "no_products_2d", null, id);
  }

  assert.deepEqual(await simuleaza(baza, oameni), { ok: true, procesati: 10, trimise: 0, deTrimis: {} });
  /* Si dupa completarea datelor vechi (fiecare rand isi primeste magazinul): tot nimic. */
  for (const rand of baza.randuri("email_automations")) {
    const m = baza.randuri("businesses").find((b) => b.user_id === rand.user_id);
    baza.schimba("email_automations", (r) => r.id === rand.id, { business_id: m?.id });
  }
  assert.deepEqual(await simuleaza(baza, oameni), { ok: true, procesati: 10, trimise: 0, deTrimis: {} });
});
