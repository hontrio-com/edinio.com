import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildProductSearchIndex, queryProductSearchIndex } from "@/lib/storefront/product-search";
import { ascunseGasiteDupaCod, cautaCuAscunsele, coduriDeCautare, documentDeCautare } from "./doc-cautare";
import { dinProiectie, type RandProiectie } from "./din-proiectie";

/**
 * Cautarea dupa codul EXACT gaseste si produsele ascunse fiindca n-au stoc (eSAFE, 10.12.2026: „multe produse nu le
 * gaseste in bara de search dupa cod”). Magazinul are pornit „Ascunde produsele fara stoc”, iar cautarea le scotea si
 * la codul lor exact: 614 produse nu se gaseau deloc, masurat live 0 din 6.
 *
 * Ce apara: (1) codul EXACT scoate produsul ascuns la vedere, inceputul de cod si cuvintele nu; (2) motorul hotaraste ca
 * pentru oricare produs (cuvintele de langa cod trebuie sa potriveasca); (3) produsele vizibile nu se schimba deloc;
 * (4) baza aplica aceeasi regula pe palierul server, intr-un singur rand schimbat; (5) grila si panoul din header o
 * aplica amandoua pe palierul client.
 */

const rand = (id: string, name: string, coduri: string[]) =>
  dinProiectie({ product_id: id, name, coduri } as unknown as RandProiectie);

const vizibil = rand("vizibil", "Vesta reflectorizanta galbena", coduriDeCautare("C494", null));
const ascuns = rand("ascuns", "Vesta Half Mesh Hi-Vis", coduriDeCautare("CV06", {
  variants: { enabled: true, combinations: [{ sku: "CV06ORR S/M", enabled: true }, { sku: "CV06OFF", enabled: false }] },
}));
const altAscuns = rand("alt", "Manusi de protectie", coduriDeCautare("A850", null));
const ascunse = [ascuns, altAscuns];
const idx = buildProductSearchIndex([vizibil].map(documentDeCautare));

const gasite = (q: string) => {
  const r = cautaCuAscunsele(idx, q, ascunse);
  return {
    ids: r.potriviri ? [...r.potriviri.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id) : null,
    ascunse: r.gasiteAscunse.map((p) => p.id),
  };
};

test("codul EXACT scoate la vedere produsul ascuns pentru stoc, oricum ar fi scris", () => {
  for (const q of ["CV06", "cv06", "CV-06", "CV06ORR S/M", "cv06 orr s/m"]) {
    assert.deepEqual(gasite(q), { ids: ["ascuns"], ascunse: ["ascuns"] }, q);
  }
  assert.deepEqual(gasite("A850"), { ids: ["alt"], ascunse: ["alt"] });
});

test("inceputul de cod, codul unei marimi oprite si cuvintele NU scot la vedere un produs ascuns", () => {
  assert.deepEqual(gasite("CV0"), { ids: [], ascunse: [] }, "inceputul de cod nu ajunge");
  assert.deepEqual(gasite("CV06OFF"), { ids: [], ascunse: [] }, "marimea oprita nu are cod de cautare");
  assert.deepEqual(gasite("half mesh"), { ids: [], ascunse: [] }, "pe cuvinte produsul ramane ascuns");
  assert.deepEqual(gasite("vesta"), { ids: ["vizibil"], ascunse: [] });
});

test("langa cod, celelalte cuvinte trebuie sa potriveasca produsul, ca la orice cautare", () => {
  assert.deepEqual(gasite("vesta CV06"), { ids: ["ascuns"], ascunse: ["ascuns"] });
  assert.deepEqual(gasite("manusi CV06"), { ids: [], ascunse: [] }, "codul exista, dar „manusi” nu e vesta");
});

test("fara cautare nu apare nimic ascuns, iar produsele vizibile isi pastreaza exact scorurile", () => {
  for (const q of ["", "   "]) {
    const r = cautaCuAscunsele(idx, q, ascunse);
    assert.equal(r.potriviri, null);
    assert.deepEqual(r.gasiteAscunse, []);
  }
  for (const q of ["vesta", "C494", "galbena"]) {
    assert.deepEqual(cautaCuAscunsele(idx, q, ascunse).potriviri, queryProductSearchIndex(idx, q), q);
  }
  assert.deepEqual(cautaCuAscunsele(idx, "CV06", []).gasiteAscunse, [], "fara lista de ascunse, nimic in plus");
});

test("alegerea candidatilor: doar codurile EGALE cu o bucata a cautarii", () => {
  assert.deepEqual(ascunseGasiteDupaCod(ascunse, "CV06").map((p) => p.id), ["ascuns"]);
  assert.deepEqual(ascunseGasiteDupaCod(ascunse, "CV0").map((p) => p.id), []);
  assert.deepEqual(ascunseGasiteDupaCod(ascunse, "vesta half CV06").map((p) => p.id), ["ascuns"],
    "codul scris langa alte cuvinte e tot o bucata (le judeca motorul pe celelalte)");
  assert.deepEqual(ascunseGasiteDupaCod(ascunse, "ab").map((p) => p.id), [], "sub trei caractere nu e cod");
  assert.deepEqual(ascunseGasiteDupaCod([rand("fara", "Fara coduri", [])], "CV06"), []);
});

const citeste = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), "utf8").replace(/\r\n/g, "\n");
const functia = (sql: string) => {
  const i = sql.indexOf("create or replace function public.catalog_candidati(");
  assert.ok(i >= 0);
  return sql.slice(i, sql.indexOf("$function$;", i));
};

test("SQL: un singur rand schimbat fata de 2027-02-21, cu regula codului EXACT, nu a inceputului", () => {
  const noua = citeste("migrations/2027-03-07-cautarea-dupa-cod-si-fara-stoc.sql");
  const a = functia(citeste("migrations/2027-02-21-cautarea-cu-cuvinte-scurte.sql")).split("\n");
  const b = functia(noua).split("\n");
  assert.deepEqual(a.filter((l) => !b.includes(l)), ["     and (not f.fara_stoc_ascuns or not c.fara_stoc)"]);
  const adaugate = b.filter((l) => !a.includes(l));
  assert.equal(adaugate.length, 2);
  assert.match(adaugate[0], /^\s+-- Ascuns pentru stoc/);
  assert.equal(adaugate[1], "     and (not f.fara_stoc_ascuns or not c.fara_stoc or (c.coduri && (select b from bucati)))");
  // Bucatile sunt cele din `catalog_bucati_cod`, perechea lui `bucatiDeCod` din motor (vezi `cautarea-dupa-cod.test.ts`).
  assert.match(functia(noua), /with bucati as \(select public\.catalog_bucati_cod\(p_cuvinte\) as b\)/);
  // Bifa „doar in stoc” a vizitatorului ramane mai tare decat codul.
  assert.match(functia(noua), /\n {5}and \(not f\.stoc or not c\.fara_stoc\)\n/);
  // Migratia nu atinge nimic altceva: listele (`catalog_pagina`) raman curate.
  assert.equal((noua.match(/create or replace function/g) ?? []).length, 1);
  assert.doesNotMatch(noua, /function public\.catalog_pagina/);
});

test("palierul client: grila si panoul din header aplica aceeasi regula, pe produsele ascunse NUMAI pentru stoc", () => {
  const grila = citeste("src/components/ministore/MiniStoreRenderer.tsx");
  // Impartirea, intr-o singura trecere: categoria stinsa si lipsa imaginii scot produsul din amandoua listele.
  assert.match(grila, /if \(hideNoStock && isProductOutOfStock\(p\)\) \{\s+ascunse\.push\(p\);\s+continue;\s+\}\s+vizibile\.push\(p\);/);
  assert.match(grila, /if \(peServer\) return \{ visibleProducts: products, ascunsePentruStoc: FARA_PRODUSE \};/,
    "pe palierul server regula e a bazei");
  assert.match(grila, /cautaCuAscunsele\(searchIdx, deferredSearch, ascunsePentruStoc\)/);
  assert.match(grila, /const baza = gasiteAscunse\.length > 0 \? visibleProducts\.concat\(gasiteAscunse\) : visibleProducts;/);
  // Filtrul „doar in stoc” al vizitatorului ramane in acelasi loc, deci le scoate si pe ele.
  assert.match(grila, /const matchesStock = !inStockOnly \|\| !isProductOutOfStock\(p\);/);
  assert.match(grila, /\n {4}ascunsePentruStoc,\n/, "lista ajunge in context, pentru panoul din header");

  const panou = citeste("src/components/storefront/sections/_shared/RezultateCautare.tsx");
  assert.match(panou, /const ascunse = peServer \? undefined : catalog\?\.ascunsePentruStoc;/);
  assert.match(panou, /cautaCuAscunsele\(index, text, ascunse \?\? \[\]\)/);
  assert.match(panou, /\.filter\(\(p\) => potriviri\.has\(p\.id\)\)\s+\.concat\(gasiteAscunse\)/);
});
