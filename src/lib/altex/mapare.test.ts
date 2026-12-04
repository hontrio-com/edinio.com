import test from "node:test";
import assert from "node:assert/strict";
import {
  amprenta, articoleleAltex, atributeleProdusului, descriereAltex, eanurileLor, imaginiAltex, obligatoriu, valoareAtribut,
  type ContextMapare, type ProdusDeMapat,
} from "./mapare";
import { desfaIdArticolOkazii } from "@/lib/okazii/articole";
import { STOC_NELIMITAT } from "@/lib/trendyol/mapping";
import { CONFIG_IMPLICIT_ALTEX, type AtributAltex } from "./types";

const DESCRIERE = "<p>Husa din silicon moale, compatibila cu modelele recente, protejeaza camera si colturile.</p>";
const ID = "0f3a2b1c-4d5e-6f70-8192-a3b4c5d6e7f8";

const ATRIBUTE: AtributAltex[] = [
  { code: "brand", name: "Brand", value_type: "select", required_attribute_sets: [456], attribute_values: [{ id: 3755, name: "Samsung" }, { id: 72463, name: "Little Tikes" }] },
  { code: "culoare_global", name: "Culoare", value_type: "multiselect", required_attribute_sets: { a: 456 }, attribute_values: [{ id: 54765, name: "Negru" }, { id: 59783, name: "Rosu" }] },
  { code: "material", name: "Material", value_type: "text", required_attribute_sets: [999] },
];

function produs(petic: Partial<ProdusDeMapat> = {}): ProdusDeMapat {
  return {
    id: ID, name: "Husa telefon", slug: "husa", description: DESCRIERE, price: 100, compare_at_price: null, images: ["https://cdn.ex/1.jpg", "https://cdn.ex/2.jpg", "http://nesigur/3.jpg"],
    category: "Huse", track_inventory: true, stock_quantity: 7,
    page_sections: { google: { brand: "Samsung", gtin: "5901234123457" }, specifications: [{ label: "Culoare", value: "Negru" }, { label: "Material", value: "Silicon" }] },
    is_active: true,
    ...petic,
  };
}

function ctx(petic: Partial<ContextMapare["config"]> = {}, magazin = { vat_enabled: true, vat_rate: 21, prices_include_vat: true }): ContextMapare {
  return {
    config: { ...CONFIG_IMPLICIT_ALTEX, harta_categorii: { Huse: { categorie_id: 2604, set_atribute_id: 456 } }, ...petic },
    magazin, atributeSet: ATRIBUTE, adresaProdus: () => "https://magazin.ro/produs/husa",
  };
}

test("produsul simplu: corpul pentru `POST /catalog/product/`, cu campurile cerute de specificatie", () => {
  const { articole, probleme } = articoleleAltex(produs(), ctx());
  assert.deepEqual(probleme.filter((p) => p.nivel === "eroare"), []);
  assert.equal(articole.length, 1);
  const a = articole[0];
  assert.equal(a.cod, ID, "codul vanzatorului e uuid-ul produsului");
  const p = a.produs as Record<string, unknown>;
  assert.equal(p.attribute_set_id, 456);
  assert.equal(p.category_id, 2604);
  assert.deepEqual(p.category_ids, [2604]);
  assert.equal(p.ean, "5901234123457");
  /* Si atributele NEobligatorii gasite in specificatii pleaca (aici „Material”): ajuta la filtrele lor. */
  assert.deepEqual(p.attributes, { brand: 3755, culoare_global: ["54765"], material: "Silicon" });
  assert.deepEqual(p.images, { main: "https://cdn.ex/1.jpg", 0: "https://cdn.ex/2.jpg" }, "poza http nu pleaca");
  const o = p.offer as Record<string, unknown>;
  assert.equal(o.seller_product_code, ID);
  assert.equal(o.status, 1);
  assert.equal(o.price, 100);
  assert.equal(o.selling_price, 100, "fara promotii: egal cu pretul, ca o promotie veche sa nu ramana agatata");
  assert.equal(o.min_selling_price, 100, "marja 0: nimeni nu vinde sub pretul comerciantului");
  assert.equal(o.vat, 21);
  assert.equal(o.stock, 7);
  assert.equal(o.min_delivery_interval, 1);
  assert.equal(o.max_delivery_interval, 3);
  assert.equal(o.seller_product_url, "https://magazin.ro/produs/husa");
  assert.equal("max_products_on_order" in o, false);
});

test("⚠ pretul taiat NU devine promotie: pleaca pretul de vanzare, platit de client", () => {
  const [a] = articoleleAltex(produs({ price: 80, compare_at_price: 100 }), ctx()).articole;
  assert.equal(a.oferta.price, 80);
  assert.equal(a.oferta.selling_price, 80);
});

test("pretul: strategia, marja minima si magazinul cu preturi FARA TVA (se adauga cota)", () => {
  const [a] = articoleleAltex(produs(), ctx({ strategie_pret: { fel: "procent", valoare: 10 }, marja_minima: 5 })).articole;
  assert.equal(a.oferta.price, 110);
  assert.equal(a.oferta.min_selling_price, 104.5);
  const [b] = articoleleAltex(produs(), ctx({}, { vat_enabled: true, vat_rate: 21, prices_include_vat: false })).articole;
  assert.equal(b.oferta.price, 121, "pe Altex pretul e cu TVA");
  const [c] = articoleleAltex(produs(), ctx({ tva: 11 })).articole;
  assert.equal(c.oferta.vat, 11, "cota aleasa in setari bate cota magazinului");
  const [d] = articoleleAltex(produs(), ctx({}, { vat_enabled: false, vat_rate: 21, prices_include_vat: true })).articole;
  assert.equal(d.oferta.vat, 0, "neplatitor de TVA");
});

test("stocul: siguranta scazuta, neurmarit = STOC_NELIMITAT (ca la Trendyol), niciodata negativ", () => {
  assert.equal(articoleleAltex(produs(), ctx({ safety_stock: 2 })).articole[0].stoc, 5);
  assert.equal(articoleleAltex(produs({ stock_quantity: -3 }), ctx()).articole[0].stoc, 0);
  assert.equal(articoleleAltex(produs({ track_inventory: false, stock_quantity: null }), ctx()).articole[0].stoc, STOC_NELIMITAT);
  /* Stocul 0 lasa oferta ACTIVA (status 1, stoc 0): o oferta oprita n-ar mai reveni singura cand vine marfa. */
  const [z] = articoleleAltex(produs({ stock_quantity: 0 }), ctx()).articole;
  assert.equal(z.oferta.status, 1);
  assert.equal(z.oferta.stock, 0);
});

test("variantele: fiecare e un produs separat, cu EAN-ul ei si un cod care duce inapoi la ea", () => {
  const variante = {
    enabled: true,
    options: [{ name: "Culoare", values: ["Negru", "Rosu"] }],
    combinations: [
      { id: "negru", uid: "1a2b3c4d5e6f7081", title: "Negru", price: "", compare_at_price: "", sku: "", gtin: "5901234123457", stock_quantity: "3", image: "", enabled: true },
      { id: "rosu", uid: "aa2b3c4d5e6f7082", title: "Rosu", price: "120", compare_at_price: "", sku: "", gtin: "4006381333931", stock_quantity: "0", image: "https://cdn.ex/rosu.jpg", enabled: true },
    ],
  };
  const { articole } = articoleleAltex(produs({ page_sections: { ...(produs().page_sections as object), variants: variante } }), ctx());
  assert.equal(articole.length, 2);
  for (const a of articole) {
    assert.ok(a.cod.length <= 50, a.cod);
    assert.deepEqual(desfaIdArticolOkazii(a.cod)?.productId, ID);
  }
  assert.equal(articole[0].ean, "5901234123457");
  assert.equal(articole[1].ean, "4006381333931");
  assert.equal(articole[1].oferta.price, 120);
  assert.equal(articole[1].stoc, 0);
  assert.equal((articole[1].produs as { name: string }).name, "Husa telefon - Rosu");
  assert.equal((articole[1].produs as { images: Record<string, string> }).images.main, "https://cdn.ex/rosu.jpg", "poza variantei e prima");
});

test("refuzurile NOASTRE, inainte de orice cerere: fara categorie, fara EAN, descriere scurta, pachet", () => {
  const coduri = (p: ProdusDeMapat, c = ctx()) => articoleleAltex(p, c).probleme.filter((x) => x.nivel === "eroare").map((x) => x.cod);
  assert.deepEqual(coduri(produs({ category: "Altceva" })), ["fara-categorie"]);
  assert.deepEqual(coduri(produs({ page_sections: { google: { brand: "Samsung" }, specifications: [{ label: "Culoare", value: "Negru" }] } })), ["fara-ean"]);
  assert.deepEqual(coduri(produs({ description: "Scurt", page_sections: { google: { brand: "Samsung", gtin: "5901234123457" } } })), ["descriere-scurta", "atribut-lipsa"]);
  assert.ok(coduri(produs({ is_bundle: true })).includes("pachet"));
  assert.ok(coduri(produs({ images: ["http://nesigur.jpg"] })).includes("fara-imagine"));
  assert.ok(coduri(produs(), { ...ctx(), atributeSet: null }).includes("atribute-necitite"));
});

test("descrierea scurta se completeaza din specificatii, ca sa treaca de cele 50 de caractere", () => {
  const spec = [
    { label: "Culoare", value: "Negru" }, { label: "Material", value: "Silicon moale" },
    { label: "Compatibilitate", value: "Galaxy S24, Galaxy S24+" },
  ];
  const p = produs({ description: "Husa buna.", page_sections: { google: { brand: "Samsung", gtin: "5901234123457" }, specifications: spec } });
  assert.match(descriereAltex(p), /<li><strong>Culoare:<\/strong> Negru<\/li>/);
  assert.equal(articoleleAltex(p, ctx()).probleme.some((x) => x.cod === "descriere-scurta"), false);
  /* Prea putin si cu specificatiile: se spune, nu pleaca. */
  const scurt = produs({ description: "Husa.", page_sections: { google: { brand: "Samsung", gtin: "5901234123457" }, specifications: [{ label: "Culoare", value: "Negru" }] } });
  assert.equal(articoleleAltex(scurt, ctx()).probleme.some((x) => x.cod === "descriere-scurta"), true);
});

test("atributele: marca din fisa Google, restul din specificatii; la liste nu se ghiceste", () => {
  const p = produs();
  const r = atributeleProdusului(p, 456, ATRIBUTE);
  assert.deepEqual(r.valori, { brand: 3755, culoare_global: ["54765"], material: "Silicon" });
  assert.deepEqual(r.lipsa, []);
  /* Marca necunoscuta la Altex: se spune, nu se trimite aproximativ. */
  const r2 = atributeleProdusului(produs({ page_sections: { google: { brand: "Marca Necunoscuta" }, specifications: [] } }), 456, ATRIBUTE);
  assert.equal(r2.nepotrivite.length, 1);
  assert.match(r2.nepotrivite[0], /Brand/);
  assert.deepEqual(r2.lipsa, ["Culoare"]);
  /* Alegerea omului bate tot. */
  const r3 = atributeleProdusului(p, 456, ATRIBUTE, { brand: 72463 });
  assert.equal(r3.valori.brand, 72463);
  assert.equal(obligatoriu(ATRIBUTE[1], 456), true, "lista ca obiect");
  assert.equal(obligatoriu(ATRIBUTE[2], 456), false);
  assert.deepEqual(valoareAtribut(ATRIBUTE[1], "Negru, Rosu"), ["54765", "59783"]);
  assert.equal(valoareAtribut(ATRIBUTE[1], "Negru, Verde"), null, "o valoare necunoscuta strica toata lista");
  assert.equal(valoareAtribut({ code: "g", value_type: "decimal" }, "2,5 kg"), 2.5);
});

test("imaginile si eanurile lor, in orice forma", () => {
  assert.deepEqual(imaginiAltex(["a", "b", "c"]), { main: "a", 0: "b", 1: "c" });
  assert.deepEqual(imaginiAltex([]), {});
  assert.deepEqual(eanurileLor(["5901234123457"]), ["5901234123457"]);
  assert.deepEqual(eanurileLor({ 0: "5901234123457" }), ["5901234123457"]);
  assert.deepEqual(eanurileLor("5901234123457"), ["5901234123457"]);
  assert.deepEqual(eanurileLor(null), []);
});

test("amprentele: aceeasi oferta, aceeasi amprenta; stocul nu intra in amprenta ofertei", () => {
  const [a] = articoleleAltex(produs({ stock_quantity: 7 }), ctx()).articole;
  const [b] = articoleleAltex(produs({ stock_quantity: 2 }), ctx()).articole;
  const [c] = articoleleAltex(produs({ price: 101 }), ctx()).articole;
  assert.equal(a.amprentaOferta, b.amprentaOferta);
  assert.notEqual(a.amprentaOferta, c.amprentaOferta);
  assert.equal(a.amprentaContinut, c.amprentaContinut);
  assert.equal(amprenta({ x: 1 }), amprenta({ x: 1 }));
  assert.match(amprenta("abc"), /^[0-9a-f]{16}$/);
});
