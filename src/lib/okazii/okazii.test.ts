import test from "node:test";
import assert from "node:assert/strict";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import {
  articoleleOkazii, desfaIdArticolOkazii, gtinOkazii, idArticolOkazii, titluOkazii,
  type ContextArticoleOkazii, type ProdusOkazii,
} from "./articole";
import { ANTET_OKAZII, INCHEIERE_OKAZII, auctionXml, cdata, settingsXml } from "./xml";
import { curierOkazii } from "./curieri";
import {
  adresaLivrare, baniiComenzii, livrarePrinOkazii, monedaComenzii, plataComenzii, plataEdinio, rezumatSigur,
  stareaComenzii,
} from "./comenzi";
import { CONFIG_IMPLICIT, SETARI_FEED_IMPLICITE, type OkaziiComanda } from "./types";

const ID = "0f3a2b1c-4d5e-6f70-8192-a3b4c5d6e7f8";
const DESCRIERE = "<p>Husa din silicon moale, compatibila cu modelele recente.</p>";

function produs(petic: Partial<ProdusOkazii> = {}): ProdusOkazii {
  return {
    id: ID, name: "Husa telefon Galaxy", description: DESCRIERE, price: 100, compare_at_price: null, sku: null,
    images: ["https://cdn.ex/1.jpg"], category: "Huse", track_inventory: true, stock_quantity: 7,
    page_sections: { google: { brand: "Samsung", gtin: "5901234123457" } },
    ...petic,
  };
}

function ctx(petic: Partial<ContextArticoleOkazii> = {}): ContextArticoleOkazii {
  return {
    config: { strategie_pret: CONFIG_IMPLICIT.strategie_pret, safety_stock: 0, cantitate_maxima: 100 },
    magazin: { vat_enabled: true, vat_rate: 21, prices_include_vat: true },
    moneda: "RON",
    caleCategorie: (nume) => (nume ? [{ nume: "Telefoane" }, { nume }] : []),
    ...petic,
  };
}

/* ── identitatea: cum incape o varianta in cei 50 de caractere ai lor ── */

test("UNIQUEID: produsul ramane uuid-ul, varianta `<32 hex>-<16 hex>`, si drumul inapoi e exact", () => {
  assert.equal(idArticolOkazii(ID, null), ID);
  const v = idArticolOkazii(ID, { title: "Rosu / M", uid: "1a2b3c4d5e6f7081" });
  assert.equal(v, "0f3a2b1c4d5e6f708192a3b4c5d6e7f8-1a2b3c4d5e6f7081");
  assert.ok(v.length <= 50);
  assert.deepEqual(desfaIdArticolOkazii(v), { productId: ID, identitate: "1a2b3c4d5e6f7081" });
  assert.deepEqual(desfaIdArticolOkazii(ID.toUpperCase()), { productId: ID, identitate: null });
  /* Combinatiile vechi, fara uid: identitatea vine din titlu, tot de 16 hex. */
  assert.match(idArticolOkazii(ID, { title: "Rosu / M" }), /^[0-9a-f]{32}-[0-9a-f]{16}$/);
  for (const strain of ["", "SKU-123", "x".repeat(60), null, 42]) assert.equal(desfaIdArticolOkazii(strain), null, String(strain));
});

test("titlul: cel mult 80, iar la variante se scurteaza numele, nu combinatia", () => {
  const lung = "Tricou din bumbac organic cu imprimeu desenat de mana si guler rotund, croiala dreapta";
  const m = titluOkazii(lung, "M");
  const l = titluOkazii(lung, "L");
  assert.ok(m.length <= 80 && l.length <= 80);
  assert.notEqual(m, l);
  assert.match(m, / - M$/);
  assert.equal(titluOkazii("Husa", ""), "Husa");
});

test("GTIN: 13 cifre; UPC-ul primeste un zero in fata; EAN-8 si codurile gresite nu pleaca", () => {
  assert.deepEqual(gtinOkazii("5901234123457"), { gtin: "5901234123457" });
  assert.deepEqual(gtinOkazii("036000291452"), { gtin: "0036000291452" });
  assert.match(gtinOkazii("96385074").problema ?? "", /13 cifre/);
  assert.match(gtinOkazii("5901234123458").problema ?? "", /cifra de control/);
  assert.deepEqual(gtinOkazii(""), {});
});

/* ── articolele ── */

test("produsul simplu: tot ce cere manualul lor, cu categoria pe calea ei", () => {
  const { articole, probleme } = articoleleOkazii(produs(), ctx());
  assert.deepEqual(probleme.filter((p) => p.nivel === "eroare"), []);
  assert.equal(articole.length, 1);
  const a = articole[0];
  assert.equal(a.id, ID);
  assert.equal(a.categorie, "Telefoane > Huse");
  assert.equal(a.pret, 100);
  assert.equal(a.pretRedus, null);
  assert.equal(a.moneda, "RON");
  assert.equal(a.cantitate, 7);
  assert.equal(a.gtin, "5901234123457");
  assert.equal(a.brand, "Samsung");
});

test("pretul taiat devine PRICE, iar pretul de vanzare DISCOUNT_PRICE (cum il cer ei)", () => {
  const [a] = articoleleOkazii(produs({ price: 80, compare_at_price: 100 }), ctx()).articole;
  assert.equal(a.pret, 100);
  assert.equal(a.pretRedus, 80);
});

test("stocul: fara stoc nu pleaca (cantitatea 0 nu e valida la ei); plafonul; siguranta", () => {
  const fara = articoleleOkazii(produs({ stock_quantity: 0 }), ctx());
  assert.equal(fara.articole.length, 0);
  assert.ok(fara.probleme.some((p) => p.cod === "fara-stoc"));
  assert.equal(articoleleOkazii(produs({ stock_quantity: 500 }), ctx()).articole[0].cantitate, 100);
  assert.equal(articoleleOkazii(produs({ track_inventory: false, stock_quantity: null }), ctx()).articole[0].cantitate, 100);
  assert.equal(articoleleOkazii(produs(), ctx({ safetyStock: 5 })).articole[0].cantitate, 2);
});

test("refuzurile: fara poza, moneda pe care n-o primesc, fara descriere", () => {
  const coduri = (p: ProdusOkazii, c = ctx()) => articoleleOkazii(p, c).probleme.filter((x) => x.nivel === "eroare").map((x) => x.cod);
  assert.ok(coduri(produs({ images: ["http://nesigur.jpg", "/relativ.jpg"] })).includes("fara-imagine"));
  assert.ok(coduri(produs(), ctx({ moneda: "HUF" })).includes("moneda"));
  assert.ok(coduri(produs({ description: "", page_sections: {} })).includes("fara-descriere"));
  assert.equal(articoleleOkazii(produs({ images: [] }), ctx()).articole.length, 0, "o eroare opreste produsul");
});

test("variantele: aplatizate, fiecare cu id-ul ei; EAN-ul dublat nu pleaca la niciuna", () => {
  const ps = {
    google: { brand: "Samsung" },
    variants: {
      enabled: true,
      options: [{ name: "Culoare", values: ["Negru", "Rosu", "Alb"] }],
      combinations: [
        { id: "n", uid: "1a2b3c4d5e6f7081", title: "Negru", price: "", compare_at_price: "", sku: "", gtin: "5901234123457", stock_quantity: "3", image: "", enabled: true },
        { id: "r", uid: "aa2b3c4d5e6f7082", title: "Rosu", price: "120", compare_at_price: "", sku: "", gtin: "5901234123457", stock_quantity: "2", image: "", enabled: true },
        { id: "a", uid: "ba2b3c4d5e6f7083", title: "Alb", price: "", compare_at_price: "", sku: "", stock_quantity: "0", image: "", enabled: true },
      ],
    },
  };
  const { articole, probleme } = articoleleOkazii(produs({ page_sections: ps }), ctx());
  assert.deepEqual(articole.map((a) => a.combinatie), ["Negru", "Rosu"]);
  assert.deepEqual(articole.map((a) => a.cantitate), [3, 2]);
  assert.equal(articole[1].pret, 120);
  assert.ok(articole.every((a) => a.gtin === undefined), "acelasi cod pe doua variante nu identifica un articol");
  assert.ok(probleme.some((p) => p.cod === "ean-duplicat"));
  assert.ok(probleme.some((p) => p.cod === "fara-stoc" && p.combinatie === "Alb"));
  assert.ok(articole.every((a) => a.titlu.endsWith(` - ${a.combinatie}`)));
});

/* ── XML-ul ── */

test("feedul e XML valid, si cu descrieri care incearca sa-l rupa", () => {
  const [a] = articoleleOkazii(produs({ price: 80, compare_at_price: 100 }), ctx()).articole;
  const rau = { ...a, descriere: "<p>Text cu ]]> in el si \u0001 caracter de control & <b>marcaj</b></p>", titlu: "Husa & cablu <USB>" };
  const xml = ANTET_OKAZII + settingsXml(SETARI_FEED_IMPLICITE) + auctionXml(rau) + auctionXml(a) + INCHEIERE_OKAZII;
  assert.equal(XMLValidator.validate(xml), true);
  const date = new XMLParser({ cdataPropName: "__cdata" }).parse(xml) as { OKAZII: { AUCTION: Record<string, unknown>[]; SETTINGS: Record<string, unknown> } };
  const primul = date.OKAZII.AUCTION[0];
  assert.equal(primul.UNIQUEID, ID);
  assert.equal(primul.PRICE, 100);
  assert.equal(primul.DISCOUNT_PRICE, 80);
  assert.equal(primul.CURRENCY, "RON");
  assert.match(String((primul.DESCRIPTION as { __cdata: unknown }).__cdata), /Text cu \]\]/);
  /* Plata si livrarea raman cele din contul Okazii, implicit. */
  assert.equal("PAYMENT" in date.OKAZII.SETTINGS, false);
  assert.equal("DELIVERY" in date.OKAZII.SETTINGS, false);
  assert.ok("RETURN" in date.OKAZII.SETTINGS);
});

test("DISCOUNT_PRICE numai cand e chiar mai mic; CDATA sparge `]]>`", () => {
  const [a] = articoleleOkazii(produs(), ctx()).articole;
  assert.doesNotMatch(auctionXml({ ...a, pretRedus: 100 }), /DISCOUNT_PRICE/);
  assert.doesNotMatch(auctionXml({ ...a, pretRedus: 120 }), /DISCOUNT_PRICE/);
  assert.equal(cdata("a]]>b"), "<![CDATA[a]]]]><![CDATA[>b]]>");
  const cuPlata = settingsXml({ ...SETARI_FEED_IMPLICITE, trimite_plata_livrare: true });
  assert.match(cuPlata, /<PAYMENT>.*<RAMBURS>1<\/RAMBURS>/);
});

/* ── curierii ── */

test("curierul: identificatorul lor, si numai daca e in lista lor vie", () => {
  const vie = ["prioripost", "cargus", "fancourier", "dpd", "gls", "sameday", "ups"];
  assert.equal(curierOkazii("FAN Courier", vie), "fancourier");
  assert.equal(curierOkazii("Urgent Cargus", vie), "cargus");
  assert.equal(curierOkazii("Posta Romana", vie), "prioripost");
  assert.equal(curierOkazii("UPS", vie), "ups");
  assert.equal(curierOkazii("DHL", vie), null, "lipsa din lista lor: nu se trimite");
  assert.equal(curierOkazii("Woot", vie), null);
  assert.equal(curierOkazii("", vie), null);
});

/* ── comenzile ── */

function comanda(petic: Partial<OkaziiComanda> = {}): OkaziiComanda {
  return {
    id: 555, updatedAt: "2026-12-04T10:00:00+02:00",
    totalValue: { amount: 219.99, currency: "RON" }, deliveryPrice: { amount: 20, currency: "RON" },
    buyerContact: { firstName: "Ion", lastName: "Pop", phone: "0722000000", email: "ion@exemplu.ro" } as never,
    deliveryAddress: { street: "Str. Lunga", streetNr: "1", city: "Brasov", county: "Brasov", zipcode: "500001" },
    bids: [
      { bidId: 1, auctionUniqueId: ID, auctionTitle: "Husa", amount: 1, itemPrice: { amount: 99.99, currency: "RON" }, paymentMethod: "card", status: "confirmed" },
      { bidId: 2, auctionUniqueId: ID, auctionTitle: "Husa 2", amount: 1, itemPrice: { amount: 100, currency: "RON" }, paymentMethod: "card", status: "new" },
      { bidId: 3, auctionUniqueId: ID, auctionTitle: "Folie", amount: 2, itemPrice: { amount: 50, currency: "RON" }, paymentMethod: "card", status: "canceled" },
    ],
    ...petic,
  };
}

test("starea comenzii: cea mai putin inaintata dintre liniile active", () => {
  assert.equal(stareaComenzii(comanda()), "pending", "o linie noua tine comanda noua");
  assert.equal(stareaComenzii(comanda({ bids: comanda().bids!.map((b) => ({ ...b, status: b.status === "canceled" ? "canceled" : "confirmed" })) })), "confirmed");
  assert.equal(stareaComenzii(comanda({ bids: comanda().bids!.map((b) => ({ ...b, status: "canceled" })) })), "cancelled");
  assert.equal(stareaComenzii(comanda({ bids: [{ ...comanda().bids![0], status: "returned" }] })), "refunded");
  assert.equal(stareaComenzii(comanda({ bids: [] })), "pending");
});

test("banii: linia anulata iese; transportul intra; deosebirea fata de totalul lor se masoara", () => {
  const b = baniiComenzii(comanda(), 21);
  assert.equal(b.subtotal, 199.99);
  assert.equal(b.transport, 20);
  assert.equal(b.total, 219.99);
  assert.equal(b.deosebire, 0);
  assert.equal(monedaComenzii(comanda()).necitita, false);
  assert.equal(monedaComenzii(comanda({ deliveryPrice: { amount: 5, currency: "EUR" } })).necitita, true, "doua monede nu se aduna");
});

test("plata: cardul e platit; rambursul Okazii nu se cere cu AWB-ul tau; necunoscuta nu devine ramburs", () => {
  assert.equal(plataComenzii(comanda()).metoda, "card");
  assert.deepEqual(plataEdinio("card"), { payment_method: "okazii", payment_status: "paid", nimicLaUsa: true, cunoscuta: true });
  assert.equal(plataEdinio("ramburs_okazii").nimicLaUsa, true);
  assert.equal(plataEdinio("ramburs").payment_method, "cash_on_delivery");
  assert.equal(plataEdinio("avans").payment_status, "unpaid");
  assert.equal(plataEdinio("ceva-nou").cunoscuta, false);
  assert.equal(plataEdinio("ceva-nou").nimicLaUsa, true);
});

test("adresa si livrarea prin Okazii", () => {
  assert.equal(adresaLivrare(comanda()).address, "Str. Lunga, nr. 1");
  assert.equal(adresaLivrare(comanda({ deliveryAddress: { address: "Str. Lunga 1", street: "Str. Lunga", streetNr: "1" } })).address, "Str. Lunga 1", "fara lipire peste adresa intreaga");
  assert.equal(livrarePrinOkazii(comanda({ gdlOption: "enabled" })), true);
  assert.equal(livrarePrinOkazii(comanda({ gdlOption: "mixed", bids: [{ ...comanda().bids![0], gdlOption: "enabled" }] })), true);
  assert.equal(livrarePrinOkazii(comanda()), false);
});

test("⚠ rezumatul tinut in evidenta n-are date personale", () => {
  const r = JSON.stringify(rezumatSigur(comanda()));
  assert.doesNotMatch(r, /Ion|Pop|0722000000|ion@exemplu|Lunga|500001/);
  assert.match(r, /"idArticol"/);
});
