import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { incercareNouaIpay, IPAY_PAGINA_VECHE_MS, type IPayStatus } from "@/lib/ipay";
import { incercareNouaRevolut, type RevolutOrder, type RevolutResult } from "@/lib/revolut";

/*
 * ═══ ⚠⚠ O INCERCARE NOUA DE PLATA NUMAI DUPA CE CEA VECHE NU MAI POATE ADUCE BANI (05.12.2026) ═══
 *
 * De azi pagina de esec are „Incearca din nou”, care cheama ruta de pornire pentru ACEEASI comanda. La iPay si
 * Revolut fiecare incercare suprascrie referinta pe care intoarcerea si cronul o urmaresc, deci o incercare
 * veche inca platibila ar fi putut incasa bani pe care nu-i mai cauta nimeni (ori a doua plata). Probele trec
 * prin fiecare stare documentata si prin fiecare „nu stim”.
 */

const ACUM = Date.parse("2026-12-05T12:00:00Z");
const ipay = (orderStatus: number | undefined, extra: Partial<IPayStatus> = {}, raw: Record<string, unknown> = {}): IPayStatus =>
  ({ errorCode: "0", orderStatus, raw, ...extra });

describe("iPay: cand se poate porni o incercare noua", () => {
  test("refuzata (6) si anulata (3): da, deznodamant fara bani", () => {
    assert.deepEqual(incercareNouaIpay(ipay(6), ACUM), { ok: true });
    assert.deepEqual(incercareNouaIpay(ipay(3), ACUM), { ok: true });
  });

  test("⚠⚠ platita (2): NU, si omul afla ca plata e facuta", () => {
    const v = incercareNouaIpay(ipay(2), ACUM);
    assert.equal(v.ok, false);
    assert.match(!v.ok ? v.mesaj : "", /deja facuta/);
  });

  test("⚠ bani blocati (1) si 3DS in curs (5): NU, plata e pe drum", () => {
    for (const s of [1, 5]) {
      const v = incercareNouaIpay(ipay(s), ACUM);
      assert.equal(v.ok, false, `starea ${s}`);
      assert.match(!v.ok ? v.mesaj : "", /in curs/);
    }
  });

  test("rambursata (4, 7): NU, e treaba magazinului", () => {
    for (const s of [4, 7]) assert.equal(incercareNouaIpay(ipay(s), ACUM).ok, false, `starea ${s}`);
  });

  test("⚠⚠ inregistrata si neplatita (0): NU cat timp pagina veche poate fi platita, DA dupa ce a expirat", () => {
    const proaspata = incercareNouaIpay(ipay(0, {}, { date: ACUM - 5 * 60_000 }), ACUM);
    assert.equal(proaspata.ok, false);
    assert.match(!proaspata.ok ? proaspata.mesaj : "", /inca activa/);
    assert.equal(incercareNouaIpay(ipay(0, {}, { date: ACUM - IPAY_PAGINA_VECHE_MS + 1000 }), ACUM).ok, false);
    assert.deepEqual(incercareNouaIpay(ipay(0, {}, { date: ACUM - IPAY_PAGINA_VECHE_MS - 1000 }), ACUM), { ok: true });
    /* `date` poate veni si ca sir. */
    assert.deepEqual(incercareNouaIpay(ipay(0, {}, { date: String(ACUM - 2 * IPAY_PAGINA_VECHE_MS) }), ACUM), { ok: true });
  });

  test("⚠ inregistrata (0) FARA clipa inregistrarii: NU (nu stim cand expira)", () => {
    assert.equal(incercareNouaIpay(ipay(0), ACUM).ok, false);
    assert.equal(incercareNouaIpay(ipay(0, {}, { date: "nu-e-numar" }), ACUM).ok, false);
  });

  test("⚠⚠ „nu stim” (retea cazuta, raspuns stricat, eroare de la banca): NU, 503 de reluat", () => {
    for (const s of [
      ipay(undefined, { errorCode: "network" }),
      ipay(undefined, { errorCode: "parse" }),
      ipay(2, { errorCode: "5" }),
      ipay(undefined, { errorCode: "" }),
    ]) {
      const v = incercareNouaIpay(s, ACUM);
      assert.equal(v.ok, false);
      assert.equal(!v.ok ? v.status : 0, 503);
    }
  });

  test("raspuns fara `errorCode` (unele versiuni il omit la succes) se citeste ca succes", () => {
    assert.deepEqual(incercareNouaIpay(ipay(6, { errorCode: "" }), ACUM), { ok: true });
  });

  test("stare necunoscuta: NU", () => {
    assert.equal(incercareNouaIpay(ipay(42), ACUM).ok, false);
  });
});

const rev = (r: Partial<RevolutResult<RevolutOrder>>): RevolutResult<RevolutOrder> =>
  ({ ok: true, status: 200, data: null, ...r });

describe("Revolut: ce se face cu incercarea veche", () => {
  test("⚠⚠ pagina veche neplatita (pending), pe aceeasi suma: se REFOLOSESTE, nu se naste a doua", () => {
    const v = incercareNouaRevolut(rev({ data: { state: "pending", amount: 50401, checkout_url: "https://checkout.revolut.com/pay/x" } }), 50401);
    assert.deepEqual(v, { fel: "refoloseste", url: "https://checkout.revolut.com/pay/x" });
  });

  test("⚠ pending pe ALTA suma (comanda editata) ori fara pagina: refuz, nu o a doua comanda langa una platibila", () => {
    assert.equal(incercareNouaRevolut(rev({ data: { state: "pending", amount: 40000, checkout_url: "https://x" } }), 50401).fel, "refuz");
    assert.equal(incercareNouaRevolut(rev({ data: { state: "pending", amount: 50401 } }), 50401).fel, "refuz");
  });

  test("anulata ori esuata: se porneste una noua", () => {
    assert.deepEqual(incercareNouaRevolut(rev({ data: { state: "cancelled" } }), 50401), { fel: "noua" });
    assert.deepEqual(incercareNouaRevolut(rev({ data: { state: "FAILED" } }), 50401), { fel: "noua" });
  });

  test("⚠⚠ bani pe drum ori incasati (processing, authorised, completed): refuz", () => {
    for (const state of ["processing", "authorised", "completed"]) {
      const v = incercareNouaRevolut(rev({ data: { state } }), 50401);
      assert.equal(v.fel, "refuz", state);
    }
    const gata = incercareNouaRevolut(rev({ data: { state: "completed" } }), 50401);
    assert.match(gata.fel === "refuz" ? gata.mesaj : "", /deja facuta/);
  });

  test("comanda veche DOVEDIT disparuta (404): una noua; orice alt esec de citire: 503", () => {
    assert.deepEqual(incercareNouaRevolut(rev({ ok: false, status: 404 }), 50401), { fel: "noua" });
    for (const status of [0, 401, 429, 500, 503]) {
      const v = incercareNouaRevolut(rev({ ok: false, status }), 50401);
      assert.equal(v.fel, "refuz", `HTTP ${status}`);
      assert.equal(v.fel === "refuz" ? v.status : 0, 503);
    }
  });

  test("stare necunoscuta ori lipsa: refuz", () => {
    assert.equal(incercareNouaRevolut(rev({ data: { state: "ceva-nou" } }), 50401).fel, "refuz");
    assert.equal(incercareNouaRevolut(rev({ data: {} }), 50401).fel, "refuz");
  });
});

/*
 * Legatura: gardele chiar se cheama din rutele de pornire, INAINTEA crearii unei plati noi. O garda scrisa si
 * nechemata e exact clasa „integrarea care n-a rulat niciodata”.
 */
const sursa = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("gardele sunt legate in rutele de pornire, inainte de crearea platii", () => {
  test("iPay: `incercareNouaIpay` inainte de `ipayRegister`", () => {
    const s = sursa("src/app/api/ipay/start/route.ts");
    const garda = s.indexOf("incercareNouaIpay(");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("ipayRegister(cfg"), "garda trebuie sa stea inaintea inregistrarii la banca");
  });

  test("Revolut: `incercareNouaRevolut` inainte de `createOrder`", () => {
    const s = sursa("src/app/api/revolut/start/route.ts");
    const garda = s.indexOf("incercareNouaRevolut(");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("createOrder(cfg"));
  });

  test("Klarna: comanda plasata (`klarna_order_id`) opreste inainte de `createSession`", () => {
    const s = sursa("src/app/api/klarna/start/route.ts");
    const garda = s.indexOf("if (order.klarna_order_id)");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("createSession(cfg"));
  });

  test("Stripe: sesiunea incheiata (`complete`) opreste inainte de `sessions.create`", () => {
    const s = sursa("src/app/api/stripe/order-checkout/route.ts");
    const garda = s.indexOf('veche.status === "complete"');
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("stripe.checkout.sessions.create("));
  });

  test("Viva: plata incasata duce la confirmare, iar pagina inca deschisa la Viva se refoloseste, inainte de `creeazaComandaViva`", () => {
    const s = sursa("src/lib/viva/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataViva"));
    const creare = corp.indexOf("creeazaComandaViva(");
    assert.ok(creare > 0);
    assert.ok(corp.indexOf('x.stare === "platita"') > 0 && corp.indexOf('x.stare === "platita"') < creare, "o plata incasata poate porni a doua plata");
    assert.ok(corp.indexOf("deRefolosit") > 0 && corp.indexOf("deRefolosit") < creare, "o reincercare nu mai intreaba de pagina deschisa");
    /* Starea paginii vechi se CITESTE la Viva inainte de a o refolosi (un card refuzat o lasa deschisa, una expirata nu). */
    assert.ok(corp.indexOf("citesteComandaLaViva(") > 0 && corp.indexOf("citesteComandaLaViva(") < creare);
  });

  test("pagina de esec: butonul numai la procesatorii aparati, si nu la tbi ori Netopia", () => {
    const s = sursa("src/app/(public)/[slug]/confirm/page.tsx");
    const m = /PROCESATORI_CU_REINCERCARE[^=]*=\s*new Set<PaymentProcessorType>\(\[([^\]]*)\]\)/.exec(s);
    assert.ok(m, "lista procesatorilor cu reincercare lipseste");
    const lista = m![1].split(",").map((x) => x.trim().replace(/"/g, "")).filter(Boolean).sort();
    assert.deepEqual(lista, ["ipay", "klarna", "payu", "revolut", "stripe", "viva"]);
    /* Starea vine din baza: o comanda platita nu mai arata pagina de esec. */
    assert.match(s, /status === "esuat" && !vanzareConfirmata\)/);
  });
});
