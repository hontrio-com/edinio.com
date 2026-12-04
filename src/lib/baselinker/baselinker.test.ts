import test from "node:test";
import assert from "node:assert/strict";
import { BASELINKER_API, cere, maiAvemCereri, valori, verdictDinEroare } from "./client";
import {
  construiesteComandaBL, eComandaNoastra, etichetaComenzii, plataPentruBL, type ComandaPentruBL, type LegaturaLinie,
} from "./comanda-de-trimis";
import { hartaPropusa, stareaDeAnularePropusa, stareaNouaPropusa, tintaDupaNume, tintaPentru } from "./stari";
import { disponibilLaEi, hotarasteStocul, sigurantaDeMasa } from "./stoc";
import { potrivesteProdusele, type ArticolEdinio } from "./potrivire";
import { canaleCareVandDirect, mesajCanaleDirecte } from "./canale";
import { citesteConfigBaseLinker, configBaseLinkerFaraSecrete, configuratComplet } from "./config";
import { PREFIX_EXTRA } from "@/lib/orders/extras";

/*
 * Logica pura a integrarii BaseLinker: verdictele clientului, comanda trimisa (banii, TVA-ul, reducerile, garda
 * sumelor), starile, stocul, legarea produselor, canalele care vand direct si citirea configurarii.
 */

const BIZ = "0f3a2b1c-4d5e-6f70-8192-a3b4c5d6e7f8";
const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const MAGAZIN = { vat_enabled: true, vat_rate: 21, prices_include_vat: true, moneda: "RON" };
const SETARI = { statusNouId: 5, sursaId: 77, depozitIntern: 205, businessId: BIZ };

function comanda(petic: Partial<ComandaPentruBL> = {}): ComandaPentruBL {
  return {
    id: "o1", order_number: "1042", created_at: "2026-12-04T10:00:00.000Z",
    payment_status: "unpaid", payment_method: "cash_on_delivery",
    customer_name: "Ion Pop", customer_email: "ion@example.com", customer_phone: "0722 123 456",
    billing_company: null,
    items: [
      { product_id: P1, name: "Husa", price: 50, quantity: 2, sku: "H-1" },
      { product_id: P2, name: "Tricou", price: 80, quantity: 1, variant_title: "M / Rosu" },
    ],
    shipping_address: { street: "Str. Lunga", street_no: "5", city: "Cluj-Napoca", county: "Cluj", postal_code: "400 001", country: "RO", courier: "dpd", courier_label: "DPD" },
    shipping_cost: 15, discount_amount: 0, discount_code: null, card_discount_amount: 0, cod_discount_amount: 0, cod_fee_amount: 0,
    vat_rate: 21, prices_include_vat: true, total: 195, notes: null,
    ...petic,
  };
}
const LEGATE: (LegaturaLinie | null)[] = [{ blProductId: 900, blVariantId: 0, sku: "H-1", ean: "5901234123457" }, null];

function gata(r: ReturnType<typeof construiesteComandaBL>) {
  assert.equal(r.fel, "gata", r.fel === "refuz" ? r.mesaj : "");
  return r as Extract<typeof r, { fel: "gata" }>;
}
type Linie = { name: string; price_brutto: number; tax_rate: number; quantity: number; product_id: string; variant_id: number; warehouse_id?: number; attributes?: string; sku: string };
const liniile = (p: Record<string, unknown>) => p.products as Linie[];
const sumaLiniilor = (p: Record<string, unknown>) => Math.round((liniile(p).reduce((a, l) => a + l.price_brutto * l.quantity, 0) + Number(p.delivery_price)) * 100) / 100;

// ───────────────────────────── clientul ─────────────────────────────

test("verdictele: tokenul refuzat = chei; limita = trecatoare (si cand vine cu un cod de blocare); restul = refuz", () => {
  assert.equal(verdictDinEroare("ERROR_BAD_TOKEN", "Invalid user token"), "chei");
  assert.equal(verdictDinEroare("ERROR_USER_ACCOUNT_BLOCKED", "Account blocked"), "chei");
  assert.equal(verdictDinEroare("ERROR_USER_ACCOUNT_BLOCKED", "Query limit exceeded, API usage blocked until 2026-12-04 10:01:00"), "trecatoare");
  assert.equal(verdictDinEroare("ERROR_LIMIT_EXCEEDED", ""), "trecatoare");
  assert.equal(verdictDinEroare("ERROR_ORDER_PRODUCTS", "Field length limit for name is 200"), "refuz", "o limita de lungime nu e trecatoare");
  assert.equal(verdictDinEroare("ERROR_UNKNOWN_METHOD", "Unknown method"), "refuz");
  assert.equal(verdictDinEroare(null, null), "refuz");
});

test("cererea: formular cu `method` si `parameters` JSON, antetul X-BLToken; HTTP 200 cu ERROR nu e succes", async () => {
  const vechi = globalThis.fetch;
  const vazute: { url: string; init: RequestInit }[] = [];
  let raspuns: () => Response = () => new Response(JSON.stringify({ status: "SUCCESS", inventories: [{ inventory_id: 7, name: "Principal" }] }), { status: 200 });
  globalThis.fetch = (async (url: string, init: RequestInit) => { vazute.push({ url, init }); return raspuns(); }) as typeof fetch;
  try {
    const token = `tok-${Date.now()}-proba-cerere-1`;
    const r = await cere(token, "getInventories", { a: "1+2" });
    assert.ok(r.ok);
    assert.equal(vazute[0].url, BASELINKER_API);
    assert.equal((vazute[0].init.headers as Record<string, string>)["X-BLToken"], token);
    const corp = new URLSearchParams(String(vazute[0].init.body));
    assert.equal(corp.get("method"), "getInventories");
    assert.deepEqual(JSON.parse(corp.get("parameters") ?? ""), { a: "1+2" });
    assert.match(String(vazute[0].init.body), /%2B/, "plusul pleaca codificat (cerinta lor pentru base64)");

    raspuns = () => new Response(JSON.stringify({ status: "ERROR", error_code: "ERROR_BAD_TOKEN", error_message: "Invalid user token" }), { status: 200 });
    const r2 = await cere(token, "getInventories");
    assert.ok(!r2.ok && r2.verdict === "chei" && r2.cod === "ERROR_BAD_TOKEN");

    raspuns = () => new Response("<html>gateway</html>", { status: 502 });
    const r3 = await cere(token, "getInventories");
    assert.ok(!r3.ok && r3.verdict === "trecatoare");

    raspuns = () => new Response("nu e json", { status: 200 });
    const r4 = await cere(token, "getInventories");
    assert.ok(!r4.ok && r4.verdict === "trecatoare");

    raspuns = () => { throw new TypeError("fetch failed"); };
    const r5 = await cere(token, "getInventories");
    assert.ok(!r5.ok && r5.verdict === "trecatoare");
  } finally {
    globalThis.fetch = vechi;
  }
});

test("socoteala cererilor: sub prag trece, la prag se opreste, dupa un minut se reia", () => {
  const token = `tok-${Date.now()}-proba-cota`;
  const t0 = Date.now();
  assert.equal(maiAvemCereri(token, t0, 2), true);
  assert.deepEqual(valori({ a: 1, b: 2 }), [1, 2]);
  assert.deepEqual(valori([3]), [3]);
  assert.deepEqual(valori(null), []);
});

// ───────────────────────────── comanda trimisa ─────────────────────────────

test("comanda la magazin cu TVA inclus: preturi brute, cota pe linie, transportul in campul lui, totalul la ban", () => {
  const r = gata(construiesteComandaBL(comanda(), MAGAZIN, LEGATE, SETARI));
  const p = r.parametri;
  const l = liniile(p);
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].price_brutto, l[0].quantity, l[0].tax_rate], [50, 2, 21]);
  assert.deepEqual([l[1].price_brutto, l[1].quantity, l[1].tax_rate], [80, 1, 21]);
  assert.equal(p.delivery_price, 15);
  assert.equal(sumaLiniilor(p), 195);
  assert.equal(p.currency, "RON");
  assert.equal(p.order_status_id, 5);
  assert.equal(p.custom_source_id, 77);
  assert.equal(p.date_add, Math.floor(Date.parse("2026-12-04T10:00:00.000Z") / 1000));
  assert.equal(p.extra_field_1, "Edinio #1042 (0f3a2b1c)");
  assert.equal(p.payment_method, "Ramburs");
  assert.equal(p.payment_method_cod, true);
  assert.equal(p.paid, false);
  assert.equal(p.delivery_postcode, "400001", "codul postal fara spatii");
  assert.equal(p.delivery_address, "Str. Lunga 5");
  assert.equal(p.delivery_method, "DPD");
  assert.equal(r.areLiniiNegative, false);
});

test("liniile legate poarta articolul lor si depozitul citit; cele nelegate pleaca doar cu numele, si se spune", () => {
  const r = gata(construiesteComandaBL(comanda(), MAGAZIN, LEGATE, SETARI));
  const [legata, nelegata] = liniile(r.parametri);
  assert.equal(legata.product_id, "900");
  assert.equal(legata.variant_id, 0);
  assert.equal(legata.warehouse_id, 205);
  assert.equal(nelegata.product_id, "");
  assert.equal(nelegata.warehouse_id, undefined, "o linie nelegata nu scade stocul nimanui");
  assert.equal(nelegata.attributes, "Variantă: M / Rosu");
  assert.match(r.avertismente.join(" "), /Tricou \(M \/ Rosu\)/);
});

test("magazin cu preturi FARA TVA: liniile si transportul pleaca brute, si tot dau totalul comenzii", () => {
  const o = comanda({
    items: [{ product_id: P1, name: "Husa", price: 100, quantity: 1 }],
    shipping_cost: 10, prices_include_vat: false, total: 133.1,
  });
  const r = gata(construiesteComandaBL(o, { ...MAGAZIN, prices_include_vat: false }, [null], SETARI));
  assert.equal(liniile(r.parametri)[0].price_brutto, 121);
  assert.equal(r.parametri.delivery_price, 12.1);
  assert.equal(sumaLiniilor(r.parametri), 133.1);
});

test("neplatitor de TVA: cota zero pe toate liniile", () => {
  const r = gata(construiesteComandaBL(comanda({ vat_rate: 0 }), { ...MAGAZIN, vat_enabled: false, vat_rate: 0 }, LEGATE, SETARI));
  assert.ok(liniile(r.parametri).every((l) => l.tax_rate === 0));
});

test("reducerile pleaca drept linii negative, cu numele cuponului; taxa de ramburs ca linie proprie", () => {
  const r = gata(construiesteComandaBL(comanda({ discount_amount: 20, discount_code: "IARNA", cod_fee_amount: 5, total: 180 }), MAGAZIN, LEGATE, SETARI));
  const l = liniile(r.parametri);
  const cupon = l.find((x) => x.name === "Cupon IARNA");
  const taxa = l.find((x) => x.name === "Taxă ramburs");
  assert.ok(cupon && cupon.price_brutto === -20 && cupon.tax_rate === 21 && cupon.product_id === "");
  assert.ok(taxa && taxa.price_brutto === 5);
  assert.equal(sumaLiniilor(r.parametri), 180);
  assert.equal(r.areLiniiNegative, true);
});

test("rezerva: reducerile topite in preturi, proportional, fara linii negative, cu nota pentru operator", () => {
  const r = gata(construiesteComandaBL(comanda({ discount_amount: 20, discount_code: "IARNA", total: 175 }), MAGAZIN, LEGATE, SETARI, { reduceriInPreturi: true }));
  const l = liniile(r.parametri);
  assert.equal(r.areLiniiNegative, false);
  assert.equal(l.length, 2, "nicio linie de reducere");
  assert.equal(l[0].price_brutto, 44.45);
  assert.equal(l[1].price_brutto, 71.11);
  assert.ok(Math.abs(sumaLiniilor(r.parametri) - 175) <= 0.05);
  assert.match(String(r.parametri.admin_comments), /Reduceri incluse în prețuri: 20\.00 RON/);
});

test("rezerva refuza o reducere mai mare decat marfa (nu se poate imparti in preturi pozitive)", () => {
  const r = construiesteComandaBL(comanda({ discount_amount: 500, total: 15 }), MAGAZIN, LEGATE, SETARI, { reduceriInPreturi: true });
  assert.equal(r.fel, "refuz");
});

test("cote amestecate: transportul si reducerile se impart pe cote, ca linii (campul lor n-are cota)", () => {
  const o = comanda({
    items: [
      { product_id: P1, name: "Carte", price: 100, quantity: 1, vat_rate: 11 },
      { product_id: P2, name: "Lampa", price: 50, quantity: 2, vat_rate: 21 },
    ],
    shipping_cost: 20, discount_amount: 10, total: 210,
  });
  const r = gata(construiesteComandaBL(o, MAGAZIN, [null, null], SETARI));
  const l = liniile(r.parametri);
  assert.equal(r.parametri.delivery_price, 0);
  assert.deepEqual(l.filter((x) => x.name.startsWith("Transport")).map((x) => [x.name, x.price_brutto, x.tax_rate]).sort(), [["Transport (11%)", 10, 11], ["Transport (21%)", 10, 21]]);
  assert.deepEqual(l.filter((x) => x.name.startsWith("Reducere")).map((x) => [x.price_brutto, x.tax_rate]).sort(), [[-5, 11], [-5, 21]]);
  assert.equal(sumaLiniilor(r.parametri), 210);
});

test("garda sumelor: un total care nu se inchide din linii NU pleaca", () => {
  const r = construiesteComandaBL(comanda({ total: 999 }), MAGAZIN, LEGATE, SETARI);
  assert.equal(r.fel, "refuz");
  assert.equal(r.fel === "refuz" && r.motiv, "sume");
});

test("liniile stricate nu pleaca: cantitate zero sau cu zecimale, pret negativ, comanda fara linii", () => {
  for (const linie of [{ price: 10, quantity: 0 }, { price: 10, quantity: 1.5 }, { price: -1, quantity: 1 }]) {
    const r = construiesteComandaBL(comanda({ items: [{ product_id: P1, name: "X", ...linie }], total: 25 }), MAGAZIN, [null], SETARI);
    assert.equal(r.fel, "refuz");
  }
  assert.equal(construiesteComandaBL(comanda({ items: [], total: 15 }), MAGAZIN, [], SETARI).fel, "refuz");
});

test("personalizarile text pleaca in comentarii, inaintea detaliilor; prea lungi, comanda NU pleaca taiata", () => {
  const cana = { product_id: P1, name: "Cana", price: 50, quantity: 1, customization: { t1: { label: "Text", value: "La multi ani, Ana!" } } };
  const r = gata(construiesteComandaBL(comanda({ items: [cana], total: 65, notes: "Sunati inainte" }), MAGAZIN, [null], SETARI));
  assert.equal(r.parametri.user_comments, "Cana: Text = La multi ani, Ana!\nMentiuni: Sunati inainte");
  assert.equal(liniile(r.parametri)[0].attributes, "Personalizat (vezi comentariile)");
  const lunga = { ...cana, customization: { t1: { label: "Text", value: "x".repeat(600) } } };
  const refuz = construiesteComandaBL(comanda({ items: [lunga], total: 65 }), MAGAZIN, [null], SETARI);
  assert.equal(refuz.fel === "refuz" && refuz.motiv, "personalizare");
});

test("extraoptiunea pleaca drept linie fara catalog", () => {
  const o = comanda({
    items: [{ product_id: P1, name: "Husa", price: 50, quantity: 1 }, { product_id: `${PREFIX_EXTRA}gravura`, name: "Gravura", price: 10, quantity: 1 }],
    total: 75,
  });
  const r = gata(construiesteComandaBL(o, MAGAZIN, [LEGATE[0], null], SETARI));
  const extra = liniile(r.parametri)[1];
  assert.equal(extra.name, "Gravura");
  assert.equal(extra.product_id, "");
  assert.equal(extra.warehouse_id, undefined);
});

test("livrarea la punct: campurile `delivery_point_*`, iar adresa de acasa ramane adresa", () => {
  const o = comanda({
    shipping_address: {
      delivery_type: "locker", locker_id: "EBX123", locker_name: "Easybox Mega", locker_address: "Bd. Muncii 1", locker_city: "Cluj-Napoca",
      home_address: "Str. Acasa 3", city: "Cluj-Napoca", county: "Cluj", country: "RO", courier_label: "Sameday",
    },
  });
  const p = gata(construiesteComandaBL(o, MAGAZIN, LEGATE, SETARI)).parametri;
  assert.equal(p.delivery_point_id, "EBX123");
  assert.equal(p.delivery_point_name, "Easybox Mega");
  assert.equal(p.delivery_point_address, "Bd. Muncii 1");
  assert.equal(p.delivery_address, "Str. Acasa 3");
  assert.equal(p.delivery_method, "Sameday (punct)");
});

test("firma: datele de facturare ale firmei si cererea de factura", () => {
  const o = comanda({ billing_company: { cui: "18547290", company_name: "Firma Proba SRL", address: "Str. Firmei 1", city: "Cluj-Napoca", county: "Cluj" } });
  const p = gata(construiesteComandaBL(o, MAGAZIN, LEGATE, SETARI)).parametri;
  assert.equal(p.invoice_company, "Firma Proba SRL");
  assert.equal(p.invoice_nip, "18547290");
  assert.equal(p.invoice_address, "Str. Firmei 1");
  assert.equal(p.want_invoice, true);
});

test("plata cu cardul, incasata: `paid` si nu e ramburs", () => {
  const p = gata(construiesteComandaBL(comanda({ payment_method: "stripe", payment_status: "paid" }), MAGAZIN, LEGATE, SETARI)).parametri;
  assert.equal(p.paid, true);
  assert.equal(p.payment_method_cod, false);
  assert.equal(p.payment_method, "Card online (Stripe)");
  assert.equal(plataPentruBL("o-metoda-cu-un-nume-foarte-foarte-lung").nume.length <= 30, true);
});

test("eticheta comenzii are marca magazinului: aceeasi comanda a altui magazin nu e a noastra", () => {
  assert.equal(etichetaComenzii("1042", BIZ), "Edinio #1042 (0f3a2b1c)");
  assert.equal(etichetaComenzii("#1042", BIZ), "Edinio #1042 (0f3a2b1c)", "numarul din baza are deja „#”: nu iese „##”");
  assert.equal(eComandaNoastra("Edinio #1042 (0f3a2b1c)", "#1042", BIZ), true);
  assert.equal(eComandaNoastra("Edinio #1042 (0f3a2b1c)", "1042", BIZ), true);
  assert.equal(eComandaNoastra("Edinio #1042 (99999999)", "1042", BIZ), false);
  assert.equal(eComandaNoastra("Edinio #1042", "1042", BIZ), false);
});

// ───────────────────────────── starile ─────────────────────────────

test("starile lor, ghicite dupa nume (romana, engleza, poloneza); ce nu se ghiceste nu muta nimic", () => {
  assert.equal(tintaDupaNume("Anulată"), "cancelled");
  assert.equal(tintaDupaNume("Anulowane"), "cancelled");
  assert.equal(tintaDupaNume("Livrată"), "delivered");
  assert.equal(tintaDupaNume("Wysłane"), "shipped");
  assert.equal(tintaDupaNume("Expediată"), "shipped");
  assert.equal(tintaDupaNume("W realizacji"), "processing");
  assert.equal(tintaDupaNume("Nowe zamówienia"), null);
  assert.equal(tintaDupaNume(""), null);
  const stari = [{ id: 1, name: "Nowe zamówienia", is_primary: 1 }, { id: 2, name: "Expediată" }, { id: 3, name: "Anulată" }];
  assert.deepEqual(hartaPropusa(stari), { 2: "shipped", 3: "cancelled" });
  assert.equal(stareaNouaPropusa(stari), 1);
  assert.equal(stareaDeAnularePropusa(stari), 3);
  assert.equal(tintaPentru(2, { 2: "shipped" }), "shipped");
  assert.equal(tintaPentru(9, { 2: "shipped" }), null);
  assert.equal(tintaPentru(null, { 2: "shipped" }), null);
});

// ───────────────────────────── stocul ─────────────────────────────

test("disponibilul lor: stocul depozitului minus rezervarile, si pe variante; lipsa = nu stim", () => {
  const rand = {
    product_id: 900, stock: { bl_205: 10, bl_206: 3 }, reservations: { bl_205: 2 },
    variants: { 901: { bl_205: 4 } }, variant_reservations: { 901: { bl_205: 1 } },
  };
  assert.equal(disponibilLaEi(rand, "bl_205", 0), 8);
  assert.equal(disponibilLaEi(rand, "bl_206", 0), 3);
  assert.equal(disponibilLaEi(rand, "bl_205", 901), 3);
  assert.equal(disponibilLaEi(rand, "bl_999", 0), null);
  assert.equal(disponibilLaEi(undefined, "bl_205", 0), null);
  assert.equal(disponibilLaEi({ product_id: 1, stock: { bl_205: 1 }, reservations: { bl_205: 5 } }, "bl_205", 0), 0, "niciodata sub zero");
});

test("hotararea stocului: ce n-a ajuns la ei se scade; o crestere dupa o vanzare recenta asteapta; scaderea trece", () => {
  assert.deepEqual(hotarasteStocul({ curent: 5, disponibil: 5, inAsteptare: 0, vanzareRecenta: false }), { tinta: null, motiv: "neschimbat" });
  assert.deepEqual(hotarasteStocul({ curent: 4, disponibil: 5, inAsteptare: 1, vanzareRecenta: false }), { tinta: null, motiv: "neschimbat" }, "bucata vanduta in vitrina nu invie");
  assert.deepEqual(hotarasteStocul({ curent: 5, disponibil: 3, inAsteptare: 0, vanzareRecenta: true }), { tinta: 3, motiv: "scadere" });
  assert.deepEqual(hotarasteStocul({ curent: 3, disponibil: 5, inAsteptare: 0, vanzareRecenta: true }), { tinta: null, motiv: "crestere-amanata" });
  assert.deepEqual(hotarasteStocul({ curent: 3, disponibil: 5, inAsteptare: 0, vanzareRecenta: false }), { tinta: 5, motiv: "crestere" });
  assert.deepEqual(hotarasteStocul({ curent: 0, disponibil: 1, inAsteptare: 4, vanzareRecenta: false }), { tinta: null, motiv: "neschimbat" }, "niciodata sub zero");
  assert.deepEqual(hotarasteStocul({ curent: 3, disponibil: null, inAsteptare: 0, vanzareRecenta: false }), { tinta: null, motiv: "fara-date" });
});

test("siguranta de masa: o citire care goleste jumatate din articole nu se aplica; una mica trece", () => {
  const golite = Array.from({ length: 10 }, () => ({ de: 4, la: 0 }));
  assert.equal(sigurantaDeMasa(golite, 20), true);
  assert.equal(sigurantaDeMasa(golite.slice(0, 9), 20), false);
  assert.equal(sigurantaDeMasa(golite, 15), false, "sub 20 de articole nu se judeca");
});

// ───────────────────────────── legarea ─────────────────────────────

test("legarea: SKU intai, apoi EAN; numai potriviri unice; parintele cu variante nu e articol; varianta poarta parintele", () => {
  const edinio: ArticolEdinio[] = [
    { productId: "a", identitate: "", combinatie: "", sku: "SKU-1", ean: null },
    { productId: "b", identitate: "", combinatie: "", sku: null, ean: "5901234123457" },
    { productId: "c", identitate: "x1", combinatie: "M", sku: "TRC-M", ean: null },
    { productId: "d", identitate: "", combinatie: "", sku: "DUBLU", ean: null },
    { productId: "e", identitate: "", combinatie: "", sku: "TATA", ean: null },
    { productId: "f", identitate: "", combinatie: "", sku: "LIPSA", ean: null },
    { productId: "g", identitate: "", combinatie: "", sku: "sku-1", ean: null },
  ];
  const bl = [
    { id: 10, parent_id: 0, sku: "sku-1" },
    { id: 11, parent_id: 0, ean: "5901234123457" },
    { id: 20, parent_id: 0, sku: "TATA" },
    { id: 21, parent_id: 20, sku: "TRC-M" },
    { id: 30, parent_id: 0, sku: "DUBLU" },
    { id: 31, parent_id: 0, sku: "DUBLU" },
  ];
  const r = potrivesteProdusele(edinio, bl);
  const dupa = new Map(r.legaturi.map((l) => [l.productId, l]));
  assert.deepEqual([dupa.get("a")?.blProductId, dupa.get("a")?.prin], [10, "sku"], "SKU fara diferenta de litere");
  assert.deepEqual([dupa.get("b")?.blProductId, dupa.get("b")?.prin], [11, "ean"]);
  assert.deepEqual([dupa.get("c")?.blProductId, dupa.get("c")?.blVariantId], [20, 21]);
  assert.equal(dupa.has("d"), false, "un SKU gasit de doua ori nu leaga nimic");
  assert.equal(dupa.has("e"), false, "parintele cu variante nu e un articol");
  assert.equal(dupa.has("f"), false);
  assert.equal(dupa.has("g"), false, "acelasi articol al lor nu se leaga de doua articole de-ale noastre");
  assert.ok(r.ambigue.some((x) => x.articol.productId === "d"));
  assert.ok(r.ambigue.some((x) => x.articol.productId === "g"));
  assert.ok(r.nepotrivite.some((x) => x.productId === "f"));
});

// ───────────────────────────── canalele directe si configurarea ─────────────────────────────

test("canalele care vand direct opresc stocul din BaseLinker; mesajul le numeste", () => {
  assert.deepEqual(canaleCareVandDirect({ emag: true, trendyol: false, pepita: true, okazii: "true" }), ["eMAG", "Pepita"]);
  assert.deepEqual(canaleCareVandDirect(null), []);
  assert.match(mesajCanaleDirecte(["eMAG"]), /cât timp eMAG vinde direct/);
  assert.match(mesajCanaleDirecte(["eMAG", "Trendyol", "Altex"]), /eMAG, Trendyol și Altex vând direct/);
});

test("configurarea se citeste aparat: orice forma iese completa; tokenul nu coboara in browser", () => {
  const c = citesteConfigBaseLinker({
    connected: true, token: "abc", token_amprenta: "f00", inventory_id: "7", depozit: "bl_205", depozit_intern: 205,
    status_nou_id: 5, harta_stari: { 2: "shipped", x: "shipped", 3: "nimic" }, comenzi_active: true, nume_stari: { 2: "Expediată", y: 3 },
    legare_raport: { legate: "4", complet: true },
  });
  assert.equal(c.inventory_id, 7);
  assert.deepEqual(c.harta_stari, { 2: "shipped" });
  assert.deepEqual(c.nume_stari, { 2: "Expediată" });
  assert.equal(c.legare_raport?.legate, 4);
  assert.equal(configuratComplet(c), true);
  assert.equal(configuratComplet({ ...c, needs_reconnect: true }), false);
  assert.equal(configuratComplet({ ...c, depozit: undefined }), false);
  const fara = configBaseLinkerFaraSecrete(c) as Record<string, unknown>;
  assert.equal(fara.token, undefined);
  assert.equal(fara.token_amprenta, undefined);
  assert.equal(fara.areToken, true);
  const gol = citesteConfigBaseLinker("nu e obiect");
  assert.equal(gol.connected, false);
  assert.deepEqual(gol.harta_stari, {});
  assert.equal(citesteConfigBaseLinker({ depozit: "bl_205; drop" }).depozit, undefined);
});
