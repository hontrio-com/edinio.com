import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  bucatiDeCod, buildProductSearchIndex, COD_CUVINTE_MAX, compactCod, queryProductSearchIndex, tokenize,
} from "@/lib/storefront/product-search";
import { codFaraModel, coduriDeCautare, documentDeCautare } from "./doc-cautare";
import { dinProiectie, type RandProiectie } from "./din-proiectie";
import { proiecteazaRand } from "./proiector";

/**
 * Cautarea dupa codul de produs (eSAFE, 05.11.2026: „nu gasesc produsele daca caut dupa
 * codul de produs"). Masurat pe esafe.ro: „C494" nu gasea vesta al carei cod este.
 *
 * Ce apara: (1) codul intreg si inceputul lui gasesc produsul, si il pun PRIMUL;
 * (2) codul unei variante active gaseste produsul, al uneia dezactivate nu;
 * (3) cautarea pe cuvinte ramane neschimbata; (4) regula din SQL e aceeasi cu cea din TS.
 */

const vesta = {
  id: "vesta",
  name: "Vesta Half Mesh Hi-Vis",
  category: "Veste",
  codes: coduriDeCautare("C494", {
    variants: {
      enabled: true,
      combinations: [
        { sku: "C494ORRS/M", enabled: true },
        { sku: "C494-YER L/XL" },
        { sku: "C494OFF", enabled: false },
      ],
    },
  }),
};
const alta = { id: "alta", name: "Vesta 494 reflectorizanta", category: "Veste", codes: coduriDeCautare("S476", null) };
const fara = { id: "fara", name: "Manusi Simon", category: "Manusi" };

const idx = buildProductSearchIndex([alta, vesta, fara]);
const cauta = (q: string) => {
  const r = queryProductSearchIndex(idx, q)!;
  return [...r.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
};

test("codurile: lipite, fara diacritice, fara variantele dezactivate", () => {
  assert.deepEqual(vesta.codes, ["c494", "c494orrsm", "c494yerlxl"]);
  assert.deepEqual(coduriDeCautare("ab", null), [], "sub trei caractere nu e cod");
  assert.deepEqual(coduriDeCautare(null, { variants: { enabled: false, combinations: [{ sku: "X123" }] } }), [],
    "variantele oprite nu dau coduri");
  assert.equal(compactCod("Ș-12 a/B"), "s12ab");
});

test("codul compact e exact cuvintele interogarii lipite la loc (asa il compune SQL-ul)", () => {
  for (const q of ["C494", "c494 orr s/m", "H6220-S", "BX322BKYS", "ȘA-12"]) {
    assert.equal(tokenize(q).join(""), compactCod(q), q);
  }
});

test("codul intreg gaseste produsul si il pune primul", () => {
  assert.deepEqual(cauta("C494"), ["vesta"]);
  assert.deepEqual(cauta("c494"), ["vesta"]);
  assert.deepEqual(cauta("C494-ORR S/M"), ["vesta"], "codul unei variante, scris cu separatori");
});

test("inceputul de cod gaseste produsul cand are o cifra", () => {
  assert.deepEqual(cauta("C49"), ["vesta"]);
  assert.deepEqual(cauta("C494OR"), ["vesta"]);
  assert.deepEqual(cauta("C494OFF"), [], "varianta dezactivata nu gaseste produsul");
});

test("produsul cu codul cautat iese inaintea celui care are codul doar in nume", () => {
  const inNume = { id: "innume", name: "Bocanci C494 reflectorizanti", codes: coduriDeCautare("FW09", null) };
  const r = [...queryProductSearchIndex(buildProductSearchIndex([inNume, vesta]), "C494")!.entries()]
    .sort((a, b) => b[1] - a[1]).map(([id]) => id);
  assert.deepEqual(r, ["vesta", "innume"], "si cautarea pe cuvinte il gaseste in continuare pe cel din nume");
});

test("cautarea pe cuvinte nu se schimba", () => {
  assert.deepEqual(cauta("manusi"), ["fara"]);
  assert.deepEqual(new Set(cauta("vesta")), new Set(["vesta", "alta"]));
});

test("codurile trec prin proiector, randul de proiectie si documentul de cautare", () => {
  const pr = proiecteazaRand({
    id: "p1", business_id: "b", name: "Vesta", sku: "C494", description: null, category: null, tags: null,
    price: 10, page_sections: { variants: { enabled: true, combinations: [{ sku: "C494ORRS/M", enabled: true }] } },
  }, "2026-11-05T00:00:00Z");
  assert.deepEqual(pr.coduri, ["c494", "c494orrsm"]);

  const rand = { product_id: "p1", name: "Vesta", coduri: pr.coduri } as unknown as RandProiectie;
  assert.deepEqual(documentDeCautare(dinProiectie(rand)).codes, ["c494", "c494orrsm"]);
  const gol = { product_id: "p2", name: "X", coduri: [] } as unknown as RandProiectie;
  assert.equal("coduri" in dinProiectie(gol), false, "fara coduri, produsul ramane cu forma de dinainte");
});

test("codul scris langa alte cuvinte: celelalte cuvinte trebuie sa potriveasca si ele", () => {
  assert.deepEqual(cauta("vesta C494"), ["vesta"]);
  assert.deepEqual(cauta("C494 vesta"), ["vesta"]);
  assert.deepEqual(cauta("vesta half c494-orr"), ["vesta"], "codul unei variante, cu doua cuvinte inainte");
  assert.deepEqual(cauta("manusi C494"), [], "codul exista, dar „manusi” nu e vesta");
  assert.deepEqual(cauta("vesta S476"), ["alta"], "fiecare produs cu codul lui");
});

test("bucatile de cod: alaturate, lipite, minim trei caractere, cel mult opt cuvinte", () => {
  assert.deepEqual(bucatiDeCod(["vesta", "c", "494"]).map((b) => b.cod),
    ["vesta", "vestac", "vestac494", "c494", "494"]);
  const lung = bucatiDeCod(Array.from({ length: 12 }, () => "ab"));
  assert.ok(lung.every((b) => b.j - b.i < COD_CUVINTE_MAX));
});

test("SQL: aceeasi regula (intreg mereu, inceput doar cu cifra, minim trei) si aceleasi bucati", () => {
  const sql = readFileSync(
    path.resolve(process.cwd(), "migrations/2027-01-31-codul-langa-alte-cuvinte.sql"), "utf8");

  // Bucatile: aceleasi cuvinte alaturate, acelasi plafon (j - i <= 7, adica opt cuvinte), minim trei.
  const fn = sql.slice(sql.indexOf("function public.catalog_bucati_cod"), sql.indexOf("revoke execute"));
  assert.equal(COD_CUVINTE_MAX, 8);
  assert.match(fn, /generate_series\(i, least\(cardinality\(p_cuvinte\), i \+ 7\)\)/);
  assert.match(fn, /array_to_string\(p_cuvinte\[i:j\], ''\)/);
  assert.match(fn, /length\(x\) >= 3/);

  // Potrivirea, in ambele locuri care aleg dupa cod: intreg mereu (&&), inceput doar cu cifra.
  const intreg = sql.match(/c\.coduri && (bucati\.b|v_bucati)/g) ?? [];
  const inceput = sql.match(/where p ~ '\[0-9\]' and k like p \|\| '%'/g) ?? [];
  assert.equal(intreg.length, 2);
  assert.equal(inceput.length, 2);
  assert.doesNotMatch(sql, /catalog_potriveste_cod\(c\.coduri/, "regula veche, pe toata interogarea lipita");
});

/*
 * Codul furnizorului, fara prefixul modelului (eSAFE, 10.12.2026). Importul Malfini scrie fiecare marime „MODEL-COD”
 * („C36-C363212”, „101-1010013”), iar proprietarul cauta dupa codul din catalogul furnizorului („C363212”): nici cod
 * intreg, nici inceput de cod, deci nimic gasit. Masurat pe esafe.ro: 0 din 6 cu codul simplu.
 */
const tricou = {
  id: "tricou",
  name: "Tricou Classic 160",
  category: "Tricouri",
  codes: coduriDeCautare("101", {
    variants: {
      enabled: true,
      combinations: [
        { sku: "101-1010013", enabled: true },
        { sku: "101-1010014" },
        { sku: "101-1010099", enabled: false },
      ],
    },
  }),
};
const cuNumarulInNume = { id: "innume", name: "Tricou 1010013 aniversar", codes: coduriDeCautare("X100", null) };

test("codul fara model: doar cand coada de dupa prima cratima incepe cu modelul si e mai lunga", () => {
  assert.equal(codFaraModel("C36-C363212"), "c363212");
  assert.equal(codFaraModel("101-1010013"), "1010013");
  assert.equal(codFaraModel("c36-c36 32-12"), "c363212", "separatorii din coada se pierd, ca la orice cod");
  assert.equal(codFaraModel("H5915-2XL"), null, "marimea nu devine cod: „2XL” ar fi fost cod intreg pentru orice produs");
  assert.equal(codFaraModel("2B14-REN-200-None"), null);
  assert.equal(codFaraModel("C36-C36"), null, "coada egala cu modelul nu aduce nimic nou");
  assert.equal(codFaraModel("C494"), null, "fara cratima");
  assert.equal(codFaraModel("-C363212"), null, "fara model");
  assert.equal(codFaraModel("AB-AB1"), "ab1");
  assert.equal(codFaraModel("A-AB"), null, "sub trei caractere nu e cod");
});

test("codurile Malfini: intai cele intregi, apoi cele fara model; marimea oprita nu intra in niciuna", () => {
  assert.deepEqual(tricou.codes, ["101", "1011010013", "1011010014", "1010013", "1010014"]);
});

test("plafonul taie intai codurile fara model, niciodata un cod intreg", () => {
  const marimi = (n: number) => ({
    variants: {
      enabled: true,
      combinations: Array.from({ length: n }, (_, i) => ({ sku: `C36-C36${String(i).padStart(4, "0")}` })),
    },
  });
  const plin = coduriDeCautare("C36", marimi(450));
  assert.equal(plin.length, 400);
  assert.deepEqual(plin.filter((c) => !c.startsWith("c36c36")), ["c36"], "numai coduri intregi");
  const incape = coduriDeCautare("C36", marimi(151));
  assert.equal(incape.length, 1 + 151 + 151, "eSAFE are cel mult 151 de marimi pornite pe produs: incap toate");
});

test("codul Malfini simplu gaseste produsul si il pune primul; forma din magazin merge ca inainte", () => {
  const idxT = buildProductSearchIndex([cuNumarulInNume, tricou]);
  const cautaT = (q: string) => [...queryProductSearchIndex(idxT, q)!.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  assert.deepEqual(cautaT("1010013"), ["tricou", "innume"], "codul intreg intai, apoi produsul care il are doar in nume");
  assert.equal(cautaT("101-1010013")[0], "tricou", "forma din magazin: tot el primul (celalalt are cuvintele in nume)");
  assert.equal(cautaT("101001")[0], "tricou", "inceputul codului simplu, cu cifre, il gaseste si el, primul");
  assert.deepEqual(cautaT("1010099"), [], "marimea oprita nu gaseste produsul nici dupa codul simplu");
});

test("codurile fara model trec prin proiector, ca toate celelalte", () => {
  const pr = proiecteazaRand({
    id: "p3", business_id: "b", name: "Hanorac", sku: "C36", description: null, category: null, tags: null,
    price: 10, page_sections: { variants: { enabled: true, combinations: [{ sku: "C36-C363212", enabled: true }] } },
  }, "2026-12-10T00:00:00Z");
  assert.deepEqual(pr.coduri, ["c36", "c36c363212", "c363212"]);
});
