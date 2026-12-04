import test from "node:test";
import assert from "node:assert/strict";
import {
  adresaLivrare, adreseDiferite, baniiComenzii, dataLor, documenteSigure, firmaCumparatoare, linieActiva, liniiSigure,
  liniileComenzii, livrarePrinAltex, numarLor, plataEdinio, stareaComenzii, stareaDeAplicat,
} from "./comenzi";
import { canonic, cantitatiDeStoc, itemsDinLinii, noteInterne, type LinieLegataAltex } from "./ingest";
import type { ComandaAltex } from "./types";

/* O comanda in forma din specificatia lor (`GET /sales/order/{id}/`). Datele de client sunt inventate. */
function comanda(petic: Partial<ComandaAltex> = {}): ComandaAltex {
  return {
    order_id: 1001, order_code: "ALX1001", status: 1, payment_mode: 3, delivery_mode: 5,
    total_price: 239.98, products_price: 219.98, shipping_tax: 20, payment_tax: 0,
    billing_customer_name: "Ion Pop", shipping_customer_name: "Ion Pop", shipping_phone_number: "0722000000",
    shipping_address: "Str. Lunga 1", shipping_city: "Brasov", shipping_region: "Brasov", shipping_country: "Romania",
    order_date: "2026-12-04 00:30:00",
    products: [
      { id: 501, seller_product_code: "0f3a2b1c-4d5e-6f70-8192-a3b4c5d6e7f8", product_id: "65a1", name: "Husa", catalog_price: 99.99, selling_price: 89.99, vat: 21, quantity: 1, status: 1, aditional_data: { offer_id: 77 } },
      { id: 502, seller_product_code: "0f3a2b1c4d5e6f708192a3b4c5d6e7f8-1a2b3c4d5e6f7081", product_id: "65a2", name: "Folie", catalog_price: 64.995, selling_price: null as never, vat: 21, quantity: 2, status: 2 },
    ],
    ...petic,
  };
}

test("starea comenzii, cu toate cele 11 valori din specificatie", () => {
  const asteptat: Record<number, string> = {
    1: "pending", 2: "confirmed", 8: "processing", 3: "shipped", 4: "shipped", 5: "delivered", 9: "delivered",
    6: "refunded", 7: "cancelled", 10: "cancelled", 11: "cancelled",
  };
  for (const [s, e] of Object.entries(asteptat)) assert.equal(stareaComenzii(Number(s)), e, `status ${s}`);
  assert.equal(stareaComenzii(99), "pending", "necunoscuta nu muta nimic");
  assert.equal(stareaComenzii(undefined), "pending");
});

test("liniile: 5, 6 si 7 nu mai sunt ale comenzii; returnata (4) ramane, pe factura", () => {
  for (const s of [1, 2, 3, 4, 9, 10]) assert.equal(linieActiva(s), true, `linie ${s}`);
  for (const s of [5, 6, 7]) assert.equal(linieActiva(s), false, `linie ${s}`);
});

test("pretul liniei: cel promotional cand exista, altfel cel de catalog; cantitatea intreaga", () => {
  const l = liniileComenzii(comanda());
  assert.equal(l[0].pret, 89.99);
  assert.equal(l[1].pret, 65, "rotunjit la doua zecimale");
  assert.equal(l[1].cantitate, 2);
  assert.equal(l[0].offerId, 77);
  assert.equal(l[0].id, 501);
  /* `products` poate veni si ca obiect pe chei. */
  const caObiect = liniileComenzii({ products: { a: { id: 1, name: "X", catalog_price: "10,50", quantity: "3", status: 1 } } as never });
  assert.equal(caObiect.length, 1);
  assert.equal(caObiect[0].pret, 10.5);
  assert.equal(caObiect[0].cantitate, 3);
});

test("banii, curierul vanzatorului: transportul e pe factura comerciantului", () => {
  const b = baniiComenzii(comanda(), 21);
  assert.equal(b.subtotal, 219.99);
  assert.equal(b.transport, 20);
  assert.equal(b.total, 239.99);
  assert.equal(b.totalLor, 239.98);
  assert.equal(b.deosebire, 0.01, "rotunjirea lor la un ban nu e o deosebire de spus (pragul e 0,02)");
  assert.ok(b.tva > 41.6 && b.tva < 41.7, `TVA ${b.tva}`);
});

test("⚠ banii, curierul Altex (4): transportul il factureaza ei, deci NU intra pe factura comerciantului", () => {
  const c = comanda({ delivery_mode: 4, payment_mode: 1, payment_tax: 5 });
  const b = baniiComenzii(c, 21);
  assert.equal(livrarePrinAltex(c), true);
  assert.equal(b.transport, 0);
  assert.equal(b.taxaRamburs, 0);
  assert.equal(b.total, 219.99);
  /* Clientul plateste totusi totul (cu transportul lor): termenul de comparat cu `total_price`. */
  assert.equal(b.totalClient, 244.99);
});

test("linia anulata iese din bani; voucherul scade; cardul cadou NU scade totalul", () => {
  const c = comanda({
    gift_card_amount: 50, total_price: 189.98,
    products: [
      { id: 1, seller_product_code: "a", name: "A", catalog_price: 100, quantity: 1, status: 1, voucher: -10, vat: 21 },
      { id: 2, seller_product_code: "b", name: "B", catalog_price: 300, quantity: 1, status: 5, vat: 21 },
      { id: 3, seller_product_code: "c", name: "C", catalog_price: 100, quantity: 1, status: 6, vat: 21 },
    ],
    shipping_tax: 0,
  });
  const b = baniiComenzii(c, 21);
  assert.equal(b.subtotal, 100);
  assert.equal(b.reducere, 10);
  assert.equal(b.total, 90, "cardul cadou e plata, nu reducere");
  assert.equal(b.cardCadou, 50);
  /* `total_price` dupa card (40) sau inainte (90): amandoua se potrivesc, nu e deosebire. */
  assert.equal(baniiComenzii({ ...c, total_price: 40 }, 21).deosebire, 0);
  assert.equal(baniiComenzii({ ...c, total_price: 90 }, 21).deosebire, 0);
  assert.equal(baniiComenzii({ ...c, total_price: 120 }, 21).deosebire, 30);
});

test("TVA-ul pe cota fiecarei linii, nu pe una singura", () => {
  const c = comanda({
    shipping_tax: 0,
    products: [
      { id: 1, seller_product_code: "a", name: "Carte", catalog_price: 111, quantity: 1, status: 1, vat: 11 },
      { id: 2, seller_product_code: "b", name: "Lampa", catalog_price: 121, quantity: 1, status: 1, vat: 21 },
    ],
  });
  const b = baniiComenzii(c, 21);
  assert.equal(b.tva, 32, "11 din carte + 21 din lampa");
});

test("plata: cine incaseaza, si ce nu devine ramburs", () => {
  assert.deepEqual(plataEdinio({ payment_mode: 3, delivery_mode: 5 }), { payment_method: "altex", payment_status: "paid", nimicLaUsa: true, cunoscuta: true, transfer: false });
  assert.equal(plataEdinio({ payment_mode: 4, delivery_mode: 5 }).payment_status, "paid", "Credex");
  assert.deepEqual(plataEdinio({ payment_mode: 1, delivery_mode: 5 }), { payment_method: "cash_on_delivery", payment_status: "unpaid", nimicLaUsa: false, cunoscuta: true, transfer: false });
  /* ⚠ Rambursul dus de curierul Altex: banii ii ia curierul LOR, nu se cer cu AWB-ul comerciantului. */
  assert.equal(plataEdinio({ payment_mode: 1, delivery_mode: 4 }).nimicLaUsa, true);
  assert.equal(plataEdinio({ payment_mode: 2, delivery_mode: 5 }).transfer, true);
  assert.equal(plataEdinio({ payment_mode: 2, delivery_mode: 5 }).payment_status, "unpaid");
  const necunoscuta = plataEdinio({ payment_mode: 9, delivery_mode: 5 });
  assert.equal(necunoscuta.cunoscuta, false);
  assert.equal(necunoscuta.nimicLaUsa, true, "o metoda necunoscuta nu devine ramburs");
});

test("⚠ datele lor: ora Romaniei, nu UTC; si secunde Unix la retururi", () => {
  /* Iarna, UTC+2: 00:30 la Bucuresti e 22:30 in ziua de dinainte, in UTC. */
  assert.equal(dataLor("2026-12-04 00:30:00"), "2026-12-03T22:30:00.000Z");
  /* Vara, UTC+3. */
  assert.equal(dataLor("2026-07-15 10:00:00"), "2026-07-15T07:00:00.000Z");
  assert.equal(dataLor("2026-07-15"), "2026-07-14T21:00:00.000Z");
  assert.equal(dataLor(1702383361), "2023-12-12T12:16:01.000Z");
  assert.equal(dataLor("1702383361"), "2023-12-12T12:16:01.000Z");
  assert.equal(dataLor("2026-12-04T10:00:00Z"), "2026-12-04T10:00:00.000Z");
  for (const v of [null, undefined, "", "maine", {}]) assert.equal(dataLor(v), null, String(v));
});

test("adresa: locul livrarii are intaietate; doua adrese diferite se spun", () => {
  const c = comanda({ delivery_address: "Easybox Mall", delivery_city: "Brasov" });
  assert.equal(adresaLivrare(c).address, "Easybox Mall");
  assert.equal(adresaLivrare(comanda()).address, "Str. Lunga 1");
  assert.equal(adresaLivrare(comanda()).country, "RO");
  assert.equal(adreseDiferite(c), true);
  assert.equal(adreseDiferite(comanda()), false);
});

test("firma: numai cu CUI valid si denumire; neverificata la ANAF", () => {
  assert.equal(firmaCumparatoare(comanda()), null);
  const f = firmaCumparatoare(comanda({ billing_company_name: "Exemplu SRL", billing_company_code: "RO18547290", billing_company_registration_number: "J40/1/2000" }));
  assert.ok(f);
  assert.equal(f!.verified, false);
  assert.equal(f!.vat_payer, true);
  assert.equal(firmaCumparatoare(comanda({ billing_company_name: "X SRL", billing_company_code: "123" })), null);
});

test("⚠ ce se pastreaza in evidenta nu poarta date personale", () => {
  const sigure = JSON.stringify([liniiSigure(comanda()), documenteSigure([{ number: "123", url: "https://x/y.pdf", customer_name: "Ion Pop", phone: "0722000000" }])]);
  assert.doesNotMatch(sigure, /Ion Pop|0722000000|Lunga/);
  assert.match(sigure, /"cod"/);
});

test("starea nu coboara, iar anularea si restituirea nu se calca una pe alta", () => {
  assert.equal(stareaDeAplicat("shipped", "confirmed"), null);
  assert.equal(stareaDeAplicat("confirmed", "shipped"), "shipped");
  assert.equal(stareaDeAplicat("shipped", "cancelled"), "cancelled");
  assert.equal(stareaDeAplicat("cancelled", "refunded"), null);
  assert.equal(stareaDeAplicat("refunded", "delivered"), null);
  assert.equal(stareaDeAplicat("pending", "pending"), null);
  assert.equal(numarLor("12,5"), 12.5);
  assert.equal(numarLor("abc"), null);
});

/* ── importul: liniile in forma comenzii, stocul si notele ── */

function legate(): LinieLegataAltex[] {
  const l = liniileComenzii(comanda());
  return [
    { linie: l[0], productId: "p1", variantTitle: null, motiv: null },
    { linie: l[1], productId: "p2", variantTitle: "Negru", motiv: null },
    { linie: { ...l[1], id: 503, activa: false, cantitate: 5 }, productId: "p2", variantTitle: "Negru", motiv: null },
    { linie: { ...l[0], id: 504, cod: "strain" }, productId: null, variantTitle: null, motiv: "codul „strain” nu e o ofertă Edinio" },
  ];
}

test("items: numai liniile active, cu cota lor si id-ul liniei Altex (pentru factura)", () => {
  const items = itemsDinLinii(legate(), 21);
  assert.equal(items.length, 3);
  assert.equal(items[0].altex_line_id, 501);
  assert.equal(items[0].vat_rate, 21);
  assert.equal(items[1].variant_title, "Negru");
  assert.equal(items[2].product_id, null, "linia nelegata ramane pe comanda, fara produs");
});

test("stocul: numai liniile active SI legate", () => {
  const s = cantitatiDeStoc(legate());
  assert.deepEqual(s.produse.sort((a, b) => a.product_id.localeCompare(b.product_id)), [{ product_id: "p1", quantity: 1 }, { product_id: "p2", quantity: 2 }]);
  assert.deepEqual(s.variante, [{ product_id: "p2", variant_title: "Negru", quantity: 2 }]);
});

test("notele spun livrarea, cardul cadou si liniile nelegate", () => {
  const c = comanda({ delivery_mode: 4, payment_mode: 2, gift_card_amount: 30 });
  const note = noteInterne(c, legate(), baniiComenzii(c, 21));
  assert.match(note, /curierul Altex/);
  assert.match(note, /transfer bancar/);
  assert.match(note, /Card cadou Altex: 30\.00/);
  assert.match(note, /stocul lor NU s-a scăzut/);
  assert.doesNotMatch(note, /\u2014/, "fara linie de dialog");
});

test("⚠ comparatia cu evidenta nu atarna de ordinea cheilor (jsonb le rearanjeaza)", () => {
  assert.equal(canonic({ b: 1, a: [2, { d: 3, c: null }] }), canonic({ a: [2, { c: null, d: 3 }], b: 1 }));
  assert.notEqual(canonic({ a: 1 }), canonic({ a: 2 }));
  assert.equal(canonic({ a: undefined, b: 1 }), canonic({ b: 1 }));
});
