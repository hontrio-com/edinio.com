import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NUME_REGULI, NUME_TEXTE, cosulDinStocare, felulPaginii, produsulDinPagina, sumaScrisa, valoriPentruReguli,
  valoriPentruTexte, type StarePagina,
} from "./date-pagina";

/*
 * Ce afla o campanie OptinMonster despre pagina: felul ei, cosul si produsul privit.
 *
 * ⚠ Regula „JavaScript Variable” din OptinMonster compara TEXTE. De aceea probele de aici cer siruri, nu
 * numere, si verifica sablonul dat ca exemplu in panou pe valori adevarate.
 */

const stocare = (valoare: string | null) => ({ getItem: () => valoare });

/** Un document cu atatea blocuri JSON-LD cate texte primeste. */
const document = (...texte: string[]) => ({
  querySelectorAll: () => texte.map((t) => ({ textContent: t })),
}) as unknown as Pick<Document, "querySelectorAll">;

/* ── felul paginii ───────────────────────────────────────────────────────── */

test("felul paginii, pe domeniul propriu", () => {
  assert.equal(felulPaginii("/"), "acasa");
  assert.equal(felulPaginii(""), "acasa");
  assert.equal(felulPaginii("/product/scaun-de-birou"), "produs");
  assert.equal(felulPaginii("/magazin"), "catalog");
  assert.equal(felulPaginii("/magazin/mobila/scaune"), "catalog");
  assert.equal(felulPaginii("/brand/acme"), "brand");
  assert.equal(felulPaginii("/cos"), "cos");
  assert.equal(felulPaginii("/checkout"), "comanda");
  assert.equal(felulPaginii("/confirm"), "multumire");
  assert.equal(felulPaginii("/cautare"), "cautare");
  assert.equal(felulPaginii("/politici/retur"), "politici");
  assert.equal(felulPaginii("/despre-noi"), "pagina");
});

test("interogarea si ancora nu schimba felul paginii", () => {
  assert.equal(felulPaginii("/cos?cupon=X#sus"), "cos");
  assert.equal(felulPaginii("/?om-verify-site=true"), "acasa");
  assert.equal(felulPaginii("/product/scaun#recenzii"), "produs");
});

test("pe gazda platformei, prefixul magazinului se scoate din cale", () => {
  assert.equal(felulPaginii("/casa-lumen", undefined, "/casa-lumen"), "acasa");
  assert.equal(felulPaginii("/casa-lumen/cos", undefined, "/casa-lumen"), "cos");
  assert.equal(felulPaginii("/casa-lumen/product/scaun", undefined, "/casa-lumen"), "produs");
  /* Un magazin al carui nume incepe la fel nu e acelasi magazin. */
  assert.equal(felulPaginii("/casa-lumen-2/cos", undefined, "/casa-lumen"), "pagina");
});

test("prefixele din Setari > Permalink-uri sunt cele care hotarasc", () => {
  const prefixe = { produs: "produs", magazin: "catalog", brand: "marca" };
  assert.equal(felulPaginii("/produs/scaun", prefixe), "produs");
  assert.equal(felulPaginii("/catalog/mobila", prefixe), "catalog");
  assert.equal(felulPaginii("/marca/acme", prefixe), "brand");
  /* Adresele vechi nu mai sunt ale produselor. */
  assert.equal(felulPaginii("/product/scaun", prefixe), "pagina");
  /* Prefixul singur, fara produs, nu e o pagina de produs. */
  assert.equal(felulPaginii("/produs", prefixe), "pagina");
});

/* ── cosul ───────────────────────────────────────────────────────────────── */

test("cosul se aduna din stocarea magazinului", () => {
  const linii = JSON.stringify([{ quantity: 2, price: 49.95 }, { quantity: 1, price: 100 }]);
  assert.deepEqual(cosulDinStocare("casa-lumen", stocare(linii)), { produse: 3, valoare: 199.9 });
});

test("cosul se citeste de la cheia magazinului, nu a altuia", () => {
  const cerute: string[] = [];
  cosulDinStocare("casa-lumen", { getItem: (k: string) => { cerute.push(k); return null; } });
  assert.deepEqual(cerute, ["cart_casa-lumen"]);
});

test("o stocare lipsa, goala sau stricata inseamna cos gol, nu o eroare", () => {
  const gol = { produse: 0, valoare: 0 };
  assert.deepEqual(cosulDinStocare("m", null), gol);
  assert.deepEqual(cosulDinStocare("m", stocare(null)), gol);
  assert.deepEqual(cosulDinStocare("m", stocare("")), gol);
  assert.deepEqual(cosulDinStocare("m", stocare("{nu e json")), gol);
  assert.deepEqual(cosulDinStocare("m", stocare('{"quantity":2}')), gol);
  assert.deepEqual(cosulDinStocare("m", { getItem: () => { throw new Error("stocare blocata"); } }), gol);
});

test("liniile stricate nu strica suma", () => {
  const linii = JSON.stringify([
    null, "text", { quantity: -3, price: 10 }, { quantity: "2", price: 10 }, { quantity: 1, price: -5 },
    { quantity: 2, price: 10 },
  ]);
  /* Linia cu pret negativ se numara ca bucata, la pret zero; cea cu cantitate negativa sau text, deloc. */
  assert.deepEqual(cosulDinStocare("m", stocare(linii)), { produse: 3, valoare: 20 });
});

/* ── produsul ────────────────────────────────────────────────────────────── */

test("produsul vine din datele structurate ale paginii", () => {
  const ld = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: "Scaun  de\nbirou", offers: { "@type": "Offer", price: "249.90" } });
  assert.deepEqual(produsulDinPagina(document(ld)), { nume: "Scaun de birou", pret: 249.9 });
});

test("produsul se gaseste si intr-un graf, intr-o lista sau cu mai multe tipuri", () => {
  const graf = JSON.stringify({ "@graph": [{ "@type": "BreadcrumbList" }, { "@type": "Product", name: "Lampa", offers: [{ price: 80 }] }] });
  assert.deepEqual(produsulDinPagina(document(graf)), { nume: "Lampa", pret: 80 });
  const lista = JSON.stringify([{ "@type": "Organization" }, { "@type": ["Product", "Thing"], name: "Vaza", offers: { lowPrice: "35" } }]);
  assert.deepEqual(produsulDinPagina(document(lista)), { nume: "Vaza", pret: 35 });
});

test("fara produs in pagina, raspunsul e null", () => {
  assert.equal(produsulDinPagina(document()), null);
  assert.equal(produsulDinPagina(document("{stricat", JSON.stringify({ "@type": "Organization", name: "Magazin" }))), null);
  assert.equal(produsulDinPagina(document(JSON.stringify({ "@type": "Product", name: "   " }))), null);
});

test("un pret lipsa sau stricat ramane necunoscut, iar numele se taie", () => {
  const faraPret = JSON.stringify({ "@type": "Product", name: "Masa" });
  assert.deepEqual(produsulDinPagina(document(faraPret)), { nume: "Masa", pret: null });
  const pretStricat = JSON.stringify({ "@type": "Product", name: "Masa", offers: { price: "la cerere" } });
  assert.deepEqual(produsulDinPagina(document(pretStricat)), { nume: "Masa", pret: null });
  const lung = JSON.stringify({ "@type": "Product", name: "x".repeat(500) });
  assert.equal(produsulDinPagina(document(lung))?.nume.length, 120);
});

/* ── valorile ────────────────────────────────────────────────────────────── */

test("sumele se scriu romaneste, fara moneda", () => {
  assert.equal(sumaScrisa(249.9), "249,90");
  assert.equal(sumaScrisa(1250), "1.250");
  assert.equal(sumaScrisa(1234567.5), "1.234.567,50");
  assert.equal(sumaScrisa(0), "0");
  assert.equal(sumaScrisa(-1), "");
  assert.equal(sumaScrisa(Number.NaN), "");
});

const stare = (p: Partial<StarePagina>): StarePagina => ({ fel: "acasa", cos: { produse: 0, valoare: 0 }, produs: null, ...p });

test("valorile pentru reguli sunt TEXTE, cu numele aratate in panou", () => {
  const v = valoriPentruReguli(stare({ fel: "produs", cos: { produse: 3, valoare: 199.9 }, produs: { nume: "Scaun", pret: 249.9 } }));
  assert.deepEqual(v, { pagina: "produs", cos_gol: "nu", cos_produse: "3", cos_valoare: "199", produs: "Scaun" });
  assert.deepEqual(Object.keys(v), [...NUME_REGULI]);
  for (const valoare of Object.values(v)) assert.equal(typeof valoare, "string");
});

test("cosul gol se spune cu „da”, iar produsul lipseste in afara paginii de produs", () => {
  const v = valoriPentruReguli(stare({ fel: "catalog", produs: { nume: "Scaun", pret: 10 } }));
  assert.equal(v.cos_gol, "da");
  assert.equal(v.cos_produse, "0");
  assert.equal(v.cos_valoare, "0");
  assert.equal(v.produs, "");
});

test("sablonul din panou pentru „cos de cel putin 200 de lei” chiar asta potriveste", () => {
  /* Acelasi text ca in pagina integrarii. OptinMonster il trece prin `new RegExp(...)`. */
  const sablon = new RegExp("^([2-9]\\d{2}|\\d{4,})$");
  const valoare = (lei: number) => valoriPentruReguli(stare({ cos: { produse: 1, valoare: lei } })).cos_valoare;
  for (const lei of [200, 200.5, 999.99, 1000, 12345.6]) assert.equal(sablon.test(valoare(lei)), true, String(lei));
  for (const lei of [0, 19.99, 99, 199.99]) assert.equal(sablon.test(valoare(lei)), false, String(lei));
});

test("valorile pentru texte sunt scrise pentru om, cu numele aratate in panou", () => {
  const v = valoriPentruTexte(stare({ fel: "produs", cos: { produse: 2, valoare: 1250 }, produs: { nume: "Scaun", pret: 249.9 } }));
  assert.deepEqual(v, { edinio_cos_produse: "2", edinio_cos_valoare: "1.250", edinio_produs: "Scaun", edinio_produs_pret: "249,90" });
  assert.deepEqual(Object.keys(v), [...NUME_TEXTE]);
  for (const valoare of Object.values(v)) assert.equal(typeof valoare, "string");
});

test("in afara paginii de produs, textele despre produs sunt goale", () => {
  const v = valoriPentruTexte(stare({ fel: "cos", produs: { nume: "Scaun", pret: 249.9 } }));
  assert.equal(v.edinio_produs, "");
  assert.equal(v.edinio_produs_pret, "");
  /* Produs fara pret cunoscut: numele ramane, pretul e gol. */
  assert.equal(valoriPentruTexte(stare({ fel: "produs", produs: { nume: "Masa", pret: null } })).edinio_produs_pret, "");
});
