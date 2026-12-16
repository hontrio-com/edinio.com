import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { normalizeazaDefinitia } from "./definitie";
import { pretulEstePeMetruPatrat } from "./pret";
import { slimPageSections } from "@/lib/storefront/catalog-slim";
import { dinProiectie, type RandProiectie } from "@/lib/storefront/catalog/din-proiectie";
import { getProductPriceRange } from "@/lib/utils/product-price";

/**
 * „/ m²” pe card: numai cand numarul de pe card chiar e pretul unui metru patrat.
 *
 * Cererea (16.12.2026, magazinul print247): bannerul scria pe card „de la 58,50 lei”, iar pagina
 * lui spunea „58,50 lei/m²”. Pe card nu se intelegea ca e un pret pe metru, nu pe bucata.
 *
 * ⚠ Formele de mai jos sunt cele REALE din productie la livrare: sapte produse pe suprafata (sase
 * la print247, unul la itp-blk), toate cu minim 1 m² si fara pretul de catalog adunat.
 */

const RAD = process.cwd();
const sursa = (relativ: string): string => readFileSync(path.join(RAD, relativ), "utf8").replace(/\r\n/g, "\n");

/** Bannerul de la print247, asa cum e salvat. */
function banner(pret: Record<string, unknown> = {}, campuriInPlus: unknown[] = []) {
  return {
    customization: {
      enabled: true,
      fields: [
        { id: "material", type: "butoane", stil: "radio", label: "Varianta", required: true,
          optiuni: [
            { id: "frontlit-440", eticheta: "Banner frontlit 440 g", impact: { fel: "pe_m2", suma: 74.5 } },
            { id: "mari-dimensiuni", eticheta: "Mari dimensiuni", impact: { fel: "pe_m2", suma: 58.5 } },
          ] },
        { id: "dimensiuni", type: "dimensiuni", label: "Dimensiuni", required: true, unitate: "cm",
          latime: { min: 10, max: 1000, implicit: 100 }, inaltime: { min: 10, max: 1000, implicit: 100 } },
        { id: "fisier", type: "fisier", label: "Fisierul grafic", required: false },
        { id: "observatii", type: "textarea", label: "Observatii", required: false, max_length: 1000 },
        ...campuriInPlus,
      ],
      pret: { fel: "suprafata", tarif: 58.5, minimM2: 1, campTarif: "material", rotunjire: 0.01,
        campDimensiuni: "dimensiuni", includePretulProdusului: false, ...pret },
    },
  };
}

/** Fototapetul de la itp-blk: laturile de jos dau 0,7 m², minimul il urca la 1 m². */
const fototapet = {
  customization: {
    enabled: true,
    fields: [
      { id: "dim", type: "dimensiuni", label: "Dimensiunile peretelui", required: true, unitate: "cm",
        latime: { min: 100, max: 500, implicit: 100 }, inaltime: { min: 70, max: 350, implicit: 70 } },
      { id: "tip", type: "butoane", label: "Tipul materialului", required: true,
        optiuni: [
          { id: "standard", eticheta: "Standard", impact: { fel: "pe_m2", suma: 120 } },
          { id: "premium", eticheta: "Premium", impact: { fel: "pe_m2", suma: 215 } },
        ] },
      { id: "protectie", type: "comutator", label: "Protectie hidrofuga", required: false,
        impact: { fel: "pe_m2", suma: 75 } },
    ],
    pret: { fel: "suprafata", tarif: 120, minimM2: 1, campTarif: "tip", rotunjire: 0.1,
      campDimensiuni: "dim", includePretulProdusului: false },
  },
};

function definitia(ps: { customization: unknown }) {
  const d = normalizeazaDefinitia(ps.customization);
  assert.ok(d, "definitia de proba nu se citeste");
  return d;
}

test("produsele pe suprafata din productie primesc „/ m²”, cu numarul neschimbat", () => {
  assert.equal(pretulEstePeMetruPatrat(definitia(banner())), true);
  const b = getProductPriceRange(58.5, banner());
  assert.equal(b.min, 58.5, "numarul de pe card s-a schimbat");
  assert.equal(b.dePornire, true);
  assert.equal(b.peM2, true);

  /* 100 x 70 cm = 0,7 m², facturat 1 m² x 120. */
  assert.equal(pretulEstePeMetruPatrat(definitia(fototapet)), true);
  const f = getProductPriceRange(200, fototapet);
  assert.equal(f.min, 120);
  assert.equal(f.peM2, true);
});

test("⚠ fara „/ m²” cand numarul de pe card NU e pretul unui metru", () => {
  /* Fara minim: podeaua e 0,7 m² x 69 = 48,30, iar metrul costa 69. */
  const faraMinim = {
    customization: {
      ...fototapet.customization,
      pret: { fel: "suprafata", campDimensiuni: "dim", tarif: 69, campTarif: "tip", includePretulProdusului: false },
      fields: [
        fototapet.customization.fields[0],
        { id: "tip", type: "butoane", label: "Material", required: true,
          optiuni: [{ id: "std", eticheta: "Standard", impact: { fel: "pe_m2", suma: 69 } }] },
      ],
    },
  };
  assert.equal(getProductPriceRange(89, faraMinim).min, 48.3);
  assert.equal(pretulEstePeMetruPatrat(definitia(faraMinim)), false, "48,30 lei / m² pe un metru de 69");
  assert.equal(getProductPriceRange(89, faraMinim).peM2, undefined);

  /* Minim 2 m²: podeaua e pretul a doi metri. */
  assert.equal(pretulEstePeMetruPatrat(definitia(banner({ minimM2: 2 }))), false);

  /* Pretul de catalog adunat: „catalog + un metru”, iar al doilea metru nu-l dubleaza. */
  assert.equal(pretulEstePeMetruPatrat(definitia(banner({ includePretulProdusului: true }))), false);

  /* Un camp OBLIGATORIU cu suma fixa: se plateste o data pe bucata, nu pe metru. */
  const montaj = { id: "montaj", type: "text", label: "Adresa de montaj", required: true,
    impact: { fel: "fix", suma: 100 } };
  assert.equal(pretulEstePeMetruPatrat(definitia(banner({}, [montaj]))), false);

  /* ⚠ Si cand suma fixa sta pe o optiune pe care podeaua NU o alege: la alta suprafata poate iesi ea. */
  const finisaj = { id: "finisaj", type: "butoane", label: "Finisaj", required: true,
    optiuni: [
      { id: "tiv", eticheta: "Tiv", impact: { fel: "pe_m2", suma: 1 } },
      { id: "capse", eticheta: "Capse", impact: { fel: "fix", suma: 5 } },
    ] };
  assert.equal(pretulEstePeMetruPatrat(definitia(banner({}, [finisaj]))), false);
});

test("un supliment OPTIONAL nu sterge eticheta: podeaua nu-l alege, „de la” ramane adevarat", () => {
  const optional = { id: "montaj", type: "comutator", label: "Montaj", required: false,
    impact: { fel: "fix", suma: 100 } };
  assert.equal(pretulEstePeMetruPatrat(definitia(banner({}, [optional]))), true);
});

test("produsele care nu sunt pe suprafata raman exact cum erau", () => {
  const adaugat = { customization: { enabled: true, fields: [
    { id: "f1", type: "text", label: "Nume gravat", required: true, max_length: 20 },
  ] } };
  const r = getProductPriceRange(89, adaugat);
  assert.equal(r.peM2, undefined);
  assert.deepEqual(slimPageSections(adaugat, 89)?.customization, { cere: true });
  assert.equal(getProductPriceRange(89, null).peM2, undefined);
});

test("steagul trece prin slim si prin proiectie, pana la cardul din grila", () => {
  /* Cardul din grila nu are campurile: are doar ce lasa slimul. */
  const slim = slimPageSections(banner(), 58.5);
  assert.deepEqual(slim?.customization, { cere: true, dePornire: true, peM2: true });
  assert.equal(getProductPriceRange(58.5, slim).peM2, true);

  /* Iar slimul ajunge in browser prin `catalog_produs.optiuni`. */
  const rand = {
    product_id: "p1", name: "Banner", slug: "banner", category: null, prima_imagine: null,
    price: "58.50", compare_at_price: null, is_featured: false, is_bundle: false, track_inventory: false,
    stock_quantity: null, sort_order: 0, creat: "2026-12-16T00:00:00Z", fara_stoc: false,
    price_min: "58.5", price_max: "58.5", has_range: false, fara_oferta: false,
    optiuni: slim, descriere_scurta: "", fatete: null, coduri: null,
  } as unknown as RandProiectie;
  assert.equal(dinProiectie(rand).price_range.peM2, true);
  assert.equal(
    dinProiectie({ ...rand, optiuni: { customization: { cere: true, dePornire: true } } }).price_range.peM2,
    undefined,
    "un rand proiectat inainte de livrare a capatat eticheta",
  );
});

test("toate cele patru carduri care scriu „de la” scriu si „/ m²”", () => {
  for (const fisier of [
    "src/components/storefront/product/ProductCard.tsx",
    "src/components/storefront/product/ProductCardJupiter.tsx",
    "src/components/storefront/product/ProductCardMinimal.tsx",
    "src/components/pages/blocks/PageProductCard.tsx",
  ]) {
    const s = sursa(fisier);
    assert.ok(s.includes("peM2"), `${fisier} nu citeste steagul`);
    assert.ok(s.includes("/ m²"), `${fisier} nu scrie eticheta`);
  }
});
