import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  emailFirstOrder, emailInactive14d, emailInactive7d, emailMilestone, emailMilestone10, emailNoOrders, emailNoProducts,
  emailOnboardingHelp, emailOnboardingLastChance, emailOnboardingNotStarted, emailOnboardingStuck, emailReactivate3d,
  emailReactivate7d, emailStoreOffline, emailTrialExpired, emailTrialExpires1d, emailTrialExpires3d, emailTrialTips,
  type AutomationEmail,
} from "@/lib/email-automations";
import { CALE_ALT_MAGAZIN, caleaDeIntoarcere, caleaDinEmail, magazinulTrecerii } from "@/lib/acces/alt-magazin";

/*
 * LEGATURILE DIN E-MAILURI DUC IN MAGAZINUL LOR (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Un om poate avea mai multe magazine, iar panoul lucreaza, intr-un browser, intr-unul singur. Un e-mail despre
 * magazinul B („Reactiveaza magazinul”, „Adauga primul produs”, „Vezi cererile de retur”) cu o legatura simpla catre
 * panou s-ar fi deschis in magazinul A, daca acolo era browserul: omul ar fi vazut abonamentul celuilalt magazin, ori
 * ar fi adaugat produsul unde nu trebuia. De aceea legaturile acestea trec prin `/dashboard/alt-magazin`.
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");
const MAGAZIN = "de000000-0002-4000-8000-0000000000a1";
const ALTUL = "de000000-0002-4000-8000-0000000000b2";

/** Adresa butonului verde al unui e-mail, cum o citeste un program de e-mail (cu `&amp;` desfacut). */
function butonul(html: string): string {
  const m = /<a href="([^"]+)" style="display:inline-block;background:#07c527;/.exec(html);
  assert.ok(m, "e-mailul nu are butonul verde");
  return m[1].replace(/&amp;/g, "&");
}

/** Magazinul si pagina la care duce o legatura de trecere; `null` cand legatura e una simpla. */
function trecerea(adresa: string): { magazin: string; inapoi: string } | null {
  const u = new URL(adresa);
  if (u.pathname !== CALE_ALT_MAGAZIN) return null;
  return { magazin: u.searchParams.get("magazin") ?? "", inapoi: u.searchParams.get("inapoi") ?? "" };
}

// ───────────────────────────── regula ─────────────────────────────

test("calea din e-mail: prin trecere cand mesajul e despre un magazin, simpla cand e despre cont", () => {
  assert.equal(caleaDinEmail("/dashboard/returns", MAGAZIN), `/dashboard/alt-magazin?magazin=${MAGAZIN}&inapoi=%2Fdashboard%2Freturns`);
  /* Ancora paginii (`#abonament`) trece codata si se intoarce intreaga. */
  const cuAncora = new URL(caleaDinEmail("/dashboard/settings#abonament", MAGAZIN), "https://www.edinio.com");
  assert.equal(cuAncora.hash, "", "ancora nu ramane pe adresa trecerii, unde s-ar pierde la redirectare");
  assert.equal(caleaDeIntoarcere(cuAncora.searchParams.get("inapoi")), "/dashboard/settings#abonament");

  for (const fara of [undefined, null, "", "nu-e-identificator", `${MAGAZIN}x`]) {
    assert.equal(caleaDinEmail("/dashboard/returns", fara), "/dashboard/returns", String(fara));
  }
});

// ───────────────────────────── e-mailurile automate ─────────────────────────────

const PE_MAGAZIN: [string, (m?: string) => AutomationEmail, string][] = [
  ["emailTrialTips", (m) => emailTrialTips("Ana", "casa", m), "/dashboard"],
  ["emailNoProducts", (m) => emailNoProducts("Ana", "Casa", m), "/dashboard/products/new"],
  ["emailNoOrders", (m) => emailNoOrders("Ana", "Casa", m), "/dashboard"],
  ["emailTrialExpires3d", (m) => emailTrialExpires3d("Ana", "Casa", m), "/dashboard/settings#abonament"],
  ["emailTrialExpires1d", (m) => emailTrialExpires1d("Ana", "Casa", m), "/dashboard/settings#abonament"],
  ["emailTrialExpired", (m) => emailTrialExpired("Ana", "Casa", m), "/dashboard/settings#abonament"],
  ["emailFirstOrder", (m) => emailFirstOrder("Ana", "Casa", "#1", "Ion", 100, m), "/dashboard/orders"],
  ["emailMilestone10", (m) => emailMilestone10("Ana", "Casa", m), "/dashboard/analytics"],
  ["emailMilestone", (m) => emailMilestone("Ana", "Casa", 50, m), "/dashboard"],
  ["emailReactivate3d", (m) => emailReactivate3d("Ana", "Casa", m), "/dashboard/settings#abonament"],
  ["emailReactivate7d", (m) => emailReactivate7d("Ana", "Casa", m), "/dashboard/settings#abonament"],
  ["emailStoreOffline", (m) => emailStoreOffline("Ana", "Casa", m), "/dashboard/settings#abonament"],
];

test("⚠⚠ cele 12 sabloane despre un magazin: butonul duce, prin trecere, la pagina lor din ACEL magazin", () => {
  for (const [nume, sablon, cale] of PE_MAGAZIN) {
    const cu = sablon(MAGAZIN);
    const adresa = butonul(cu.html);
    assert.equal(new URL(adresa).origin, "https://www.edinio.com", nume);
    const t = trecerea(adresa);
    assert.ok(t, `${nume}: legatura nu trece prin ${CALE_ALT_MAGAZIN}`);
    assert.equal(magazinulTrecerii(t.magazin), MAGAZIN, nume);
    /* Pagina de trecere primeste calea si o lasa neschimbata: e una a panoului. */
    assert.equal(caleaDeIntoarcere(t.inapoi), cale, nume);
    /* In atributul HTML, `&` e scris `&amp;`. */
    assert.ok(cu.html.includes(`?magazin=${MAGAZIN}&amp;inapoi=`), `${nume}: \`&\` neescapat in atribut`);
    assert.ok(!cu.html.includes(`?magazin=${MAGAZIN}&inapoi=`), nume);

    /* Fara magazin (cum pleca pana la E5): adresa simpla, neschimbata. */
    assert.equal(butonul(sablon().html), `https://www.edinio.com${cale}`, nume);
    /* Restul mesajului e acelasi: se schimba doar adresa butonului. */
    assert.equal(cu.subject, sablon().subject, nume);
    assert.equal(cu.html.replace(/href="[^"]+" style="display:inline-block;background:#07c527;/, ""), sablon().html.replace(/href="[^"]+" style="display:inline-block;background:#07c527;/, ""), nume);
  }
});

test("e-mailurile despre OM (pasii de inscriere, „n-ai mai intrat”) raman cu adresa simpla", () => {
  for (const [nume, e] of [
    ["emailOnboardingNotStarted", emailOnboardingNotStarted("Ana")],
    ["emailOnboardingStuck", emailOnboardingStuck("Ana", "plan")],
    ["emailOnboardingHelp", emailOnboardingHelp("Ana")],
    ["emailOnboardingLastChance", emailOnboardingLastChance("Ana")],
    ["emailInactive7d", emailInactive7d("Ana", "Casa")],
    ["emailInactive14d", emailInactive14d("Ana", "Casa")],
  ] as const) {
    assert.equal(trecerea(butonul(e.html)), null, nume);
  }
});

test("⚠ rularea da fiecarui sablon despre un magazin magazinul LUI (`biz.id`), la toate cele 13 trimiteri", () => {
  const rulare = citeste("src/lib/emailuri-automate/rulare.ts");
  let trimiteri = 0;
  for (const [nume] of PE_MAGAZIN) {
    /* Fiecare chemare, cu restul randului ei: magazinul e ultimul argument al sablonului. */
    const chemari = [...rulare.matchAll(new RegExp(`\\b${nume}\\((.*)`, "g"))].map((m) => m[1]);
    assert.ok(chemari.length > 0, `${nume} nu mai e chemat din rulare`);
    for (const c of chemari) assert.match(c, /^[^()]*(?:\([^()]*\)[^()]*)*, biz\.id\)/, `${nume}(${c}`);
    trimiteri += chemari.length;
  }
  assert.equal(trimiteri, 13, "12 sabloane, dintre care pragul de comenzi e folosit de doua ori (50 si 100)");
});

// ───────────────────────────── e-mailurile din `lib/email.ts` ─────────────────────────────

/** Ruleaza o trimitere adevarata cu un raspuns de retea fals si intoarce HTML-ul plecat catre serviciu. */
async function htmlulTrimis(trimite: () => Promise<unknown>): Promise<string> {
  const cheie = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "cheie-de-proba";
  const adevarat = globalThis.fetch;
  const corpuri: string[] = [];
  globalThis.fetch = (async (intrare: RequestInfo | URL, optiuni?: RequestInit) => {
    corpuri.push(await new Request(intrare, optiuni).text());
    return new Response(JSON.stringify({ id: "e-mail-1" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await trimite();
  } finally {
    globalThis.fetch = adevarat;
    if (cheie === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = cheie;
  }
  assert.equal(corpuri.length, 1, "o singura cerere catre serviciul de e-mail");
  return (JSON.parse(corpuri[0]) as { html: string }).html;
}

const CU_NUME = { id: MAGAZIN, nume: "Casa & Co" };

test("⚠⚠ e-mailurile de abonament spun despre ce magazin e vorba, iar butonul deschide panoul in el", async () => {
  const email = await import("@/lib/email");
  const om = "om@exemplu.test";
  const data = "2027-03-18T00:00:00.000Z";

  const cazuri: [string, (m: typeof CU_NUME | null) => Promise<unknown>, string, RegExp][] = [
    ["activat", (m) => email.sendSubscriptionActivatedEmail(om, { name: "Ana", plan: "Basic", expiresAt: data, magazin: m }), "/dashboard", /Plan Basic &middot; Casa &amp; Co</],
    ["plata recuperata", (m) => email.sendPaymentRecoveredEmail(om, { name: "Ana", plan: "Basic", expiresAt: data, magazin: m }), "/dashboard", /Plan Basic &middot; Casa &amp; Co</],
    ["plata esuata", (m) => email.sendPaymentFailedEmail(om, { name: "Ana", plan: "Basic", magazin: m }), "/dashboard/settings", /abonamentul tau <strong>Basic<\/strong>, al magazinului <strong>Casa &amp; Co<\/strong>, dar aceasta nu a reusit\./],
    ["suspendat", (m) => email.sendStoreSuspendedEmail(om, { name: "Ana", graceUntil: data, magazin: m }), "/dashboard/settings", /Abonamentul Edinio al magazinului <strong>Casa &amp; Co<\/strong> a fost anulat/],
  ];
  for (const [nume, trimite, cale, text] of cazuri) {
    const cu = await htmlulTrimis(() => trimite(CU_NUME));
    assert.match(cu, text, `${nume}: e-mailul nu numeste magazinul`);
    const t = trecerea(butonul(cu));
    assert.ok(t, `${nume}: butonul nu trece prin ${CALE_ALT_MAGAZIN}`);
    assert.deepEqual([magazinulTrecerii(t.magazin), caleaDeIntoarcere(t.inapoi)], [MAGAZIN, cale], nume);

    /* Fara magazin (un abonament vechi care acopera mai multe): textul si adresa de dinainte. */
    const fara = await htmlulTrimis(() => trimite(null));
    assert.doesNotMatch(fara, /Casa|magazinului <strong>|&middot; /, nume);
    assert.equal(trecerea(butonul(fara)), null, nume);
    assert.equal(new URL(butonul(fara)).pathname, cale, nume);
    assert.equal(new URL(butonul(fara)).origin, new URL(butonul(cu)).origin, nume);
  }
  /* Textul fara magazin al e-mailului de suspendare e cel de dinainte, cuvant cu cuvant. */
  assert.match(await htmlulTrimis(() => email.sendStoreSuspendedEmail(om, { name: "Ana", graceUntil: data })), /Buna, Ana\. Abonamentul tau Edinio a fost anulat din cauza unei plati esuate\./);
});

test("⚠ bun venit, cererea de retur si cererea de stergere deschid panoul in magazinul lor", async () => {
  const email = await import("@/lib/email");
  const cazuri: [string, (m?: string) => Promise<unknown>, string][] = [
    ["bun venit", (m) => email.sendWelcomeEmail("om@exemplu.test", { name: "Ana", business_name: "Casa", slug: "casa", business_id: m }), "/dashboard"],
    ["retur", (m) => email.sendReturnRequestToMerchant("om@exemplu.test", {
      order_number: "#12", business_name: "Casa", business_id: m, items: [{ name: "Vaza", quantity: 1 }], receivedAt: "2026-11-30T10:00:00.000Z",
    }), "/dashboard/returns"],
    ["cerere de stergere", (m) => email.sendCerereDeStergere("om@exemplu.test", {
      business_name: "Casa", business_id: m, emailuri: ["client@exemplu.test"], telefoane: [], comenzi: 1,
      numere: [{ numar: "#12", id: "4c10740f-df21-4c1d-b111-746d1b0f68d5" }], primitaLa: "2026-11-30T10:00:00.000Z",
    }), "/dashboard/customers"],
  ];
  for (const [nume, trimite, cale] of cazuri) {
    const t = trecerea(butonul(await htmlulTrimis(() => trimite(MAGAZIN))));
    assert.ok(t, `${nume}: butonul nu trece prin ${CALE_ALT_MAGAZIN}`);
    assert.deepEqual([magazinulTrecerii(t.magazin), caleaDeIntoarcere(t.inapoi)], [MAGAZIN, cale], nume);
    const fara = butonul(await htmlulTrimis(() => trimite()));
    assert.equal(trecerea(fara), null, nume);
    assert.equal(new URL(fara).pathname, cale, nume);
  }
});

test("domeniul stricat: setarile magazinului cu domeniul; cu domenii din DOUA magazine, adresa simpla", async () => {
  const email = await import("@/lib/email");
  const domeniu = (domain: string, businessId?: string) => ({
    store: "Casa", slug: "casa", domain, problem: "nu raspunde", pasi: ["Schimba nameserverele."], alNostru: false, businessId,
  });
  const trimis = (items: ReturnType<typeof domeniu>[]) => htmlulTrimis(() => email.sendBrokenDomainToOwner("om@exemplu.test", items));

  const unul = trecerea(butonul(await trimis([domeniu("casa.ro", MAGAZIN)])));
  assert.deepEqual(unul && [unul.magazin, caleaDeIntoarcere(unul.inapoi)], [MAGAZIN, "/dashboard/settings"]);
  /* Doua domenii ale ACELUIASI magazin: tot in el. */
  assert.equal(trecerea(butonul(await trimis([domeniu("casa.ro", MAGAZIN), domeniu("casa.com", MAGAZIN)])))?.magazin, MAGAZIN);
  /* Doua magazine intr-un singur e-mail: butonul nu poate alege, ramane adresa simpla. */
  assert.equal(trecerea(butonul(await trimis([domeniu("casa.ro", MAGAZIN), domeniu("alta.ro", ALTUL)]))), null);
  /* Fara magazin (cum pleca inainte), sau cu unul stiut si unul nu: adresa simpla. */
  assert.equal(trecerea(butonul(await trimis([domeniu("casa.ro")]))), null);
  assert.equal(trecerea(butonul(await trimis([domeniu("casa.ro", MAGAZIN), domeniu("alta.ro")]))), null);
});

// ───────────────────────────── cine le trimite ─────────────────────────────

test("⚠⚠ locurile care trimit aceste e-mailuri le dau magazinul", () => {
  assert.match(citeste("src/lib/actions/business.actions.ts"), /slug: business\.slug,\s*business_id: business\.id,\s*\}\)\.catch\(/);
  assert.match(citeste("src/lib/actions/return.actions.ts"), /business_name: businessName,\s*business_id: input\.businessId,\s*items: emailItems,/);
  assert.match(citeste("src/lib/cont/cerere-stergere.ts"), /business_name: magazin\.store_name \?\? magazin\.business_name \?\? "magazin",\s*business_id: magazin\.id,/);
  assert.match(citeste("src/app/api/cron/domains-reconcile/route.ts"), /slug: store\.slug,\s*businessId: store\.id,\s*domain,/);

  /* Webhookul Stripe: magazinul e cel al evenimentului, si numai cand e UNUL singur (regula notificarilor). */
  const webhook = citeste("src/app/api/stripe/webhook/route.ts");
  assert.match(webhook, /async function magazinulPentruEmail\(admin: SupabaseClient, magazine: readonly string\[\]\): Promise<MagazinInEmail \| null> \{\s*const id = magazinulNotificarii\(magazine\);\s*if \(!id\) return null;/);
  for (const [variabila, lista, functie] of [
    ["magazinActivat", "magazinePlatite", "sendSubscriptionActivatedEmail"],
    ["magazinSuspendat", "magazineInGratie", "sendStoreSuspendedEmail"],
    ["magazinPlatit", "magazinePlatite", "sendPaymentRecoveredEmail"],
    ["magazinNeplatit", "urmare.magazine", "sendPaymentFailedEmail"],
  ]) {
    const iCitire = webhook.indexOf(`const ${variabila} = await magazinulPentruEmail(admin, ${lista});`);
    const iTrimitere = webhook.indexOf(`${functie}(`, iCitire);
    const iDat = webhook.indexOf(`magazin: ${variabila},`, iTrimitere);
    assert.ok(iCitire > 0 && iTrimitere > iCitire && iDat > iTrimitere && iDat - iTrimitere < 400, functie);
  }
});

test("recensamant: nicio legatura simpla catre o pagina a panoului n-a ramas in e-mailurile despre un magazin", () => {
  /*
   * In `lib/email.ts` raman cu adresa simpla doar: comanda noua si comenzile din cererea de stergere (pagina comenzii
   * trece singura in magazinul ei, vezi `DoarInMagazinul`) si tichetele de suport (sunt ale contului).
   */
  const sursa = citeste("src/lib/email.ts");
  const simple = [...sursa.matchAll(/\$\{SITE_URL\}\/dashboard[^`"\s]*/g)].map((m) => m[0]).sort();
  assert.deepEqual(simple, [
    "${SITE_URL}/dashboard/orders/${encodeURIComponent(x.id)}",
    "${SITE_URL}/dashboard/orders/${order.order_id}",
    "${SITE_URL}/dashboard/suport/${data.ticketId}",
    "${SITE_URL}/dashboard/suport/${data.ticketId}",
    "${SITE_URL}/dashboard/suport/${data.ticketId}",
  ]);
  assert.equal((sursa.match(/legaturaPanou\("/g) ?? []).length, 8, "bun venit, domeniu, patru de abonament, retur, cerere de stergere");
});
