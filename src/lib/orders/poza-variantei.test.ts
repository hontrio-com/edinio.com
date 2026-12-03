import { strict as assert } from "node:assert";
import { describe, test } from "node:test";

import {
  cheiaPozeiDeVarianta, liniaPoatePurtaVarianta, pozaVariantei, pozaVarianteiDePeLinie, produsulCheii, titlulVariantei,
} from "./poza-variantei";
import { pretulLiniei } from "./variant-guard";

/*
 * Poza variantei vandute pe o linie de comanda (03.12.2026).
 *
 * Raportat de un comerciant: la „Produse comandate” linia scria culoarea aleasa, iar miniatura arata
 * alta. Miniatura era mereu prima poza a produsului. Linia nu poarta nici poza, nici varianta: varianta
 * se regaseste din nume (`${nume} (${titlu})`, scris de server), iar poza ei din catalogul de azi.
 */

const GALBEN = "https://edinio-cdn.com/p/jacheta-galben.webp";
const PORTOCALIU = "https://edinio-cdn.com/p/jacheta-portocaliu.webp";
const DETALIU = "https://edinio-cdn.com/p/jacheta-detaliu.webp";

const combinatie = (title: string, image: string, enabled = true) => ({ id: title, title, price: "", compare_at_price: "", sku: "", stock_quantity: "", image, enabled });

/** O jacheta in doua culori si doua marimi; prima poza a produsului e cea PORTOCALIE. */
const jacheta = (peste: Record<string, unknown> = {}) => ({
  name: "Jacheta de iarna HiVis",
  images: [PORTOCALIU, GALBEN, DETALIU],
  variante: {
    enabled: true,
    options: [{ id: "c", name: "Culoare", values: ["Portocaliu", "Galben/Negru"] }, { id: "m", name: "Marime", values: ["XL", "XXL"] }],
    combinations: [
      combinatie("Portocaliu / XL", PORTOCALIU),
      combinatie("Portocaliu / XXL", PORTOCALIU),
      combinatie("Galben/Negru / XL", GALBEN),
      combinatie("Galben/Negru / XXL", GALBEN),
    ],
  },
  ...peste,
});

describe("varianta se regaseste din linie", () => {
  test("⚠⚠ numele scris de server la comanda duce la varianta lui, iar varianta la poza ei", () => {
    const p = jacheta();
    /* Numele liniei e chiar cel pe care il scrie poarta comenzii: daca forma lui se schimba, proba cade. */
    const scris = pretulLiniei({ name: p.name, price: 100, page_sections: { variants: p.variante } }, "Galben/Negru / XXL");
    assert.equal(scris.fel, "ok");
    const linie = { product_id: "x", name: scris.fel === "ok" ? scris.nume : "" };
    assert.equal(linie.name, "Jacheta de iarna HiVis (Galben/Negru / XXL)");
    assert.equal(titlulVariantei(linie, p), "Galben/Negru / XXL");
    assert.equal(pozaVarianteiDePeLinie(linie, p), GALBEN, "nu prima poza a produsului, care e portocalie");
    assert.equal(pozaVarianteiDePeLinie({ name: "Jacheta de iarna HiVis (Portocaliu / XL)" }, p), PORTOCALIU);
  });

  test("⚠ produsul redenumit dupa comanda: conteaza capatul numelui, nu numele intreg", () => {
    const p = jacheta({ name: "PW3 Jachetă de Iarnă Hi-Vis" });
    assert.equal(titlulVariantei({ name: "Jacheta de iarna HiVis (Galben/Negru / XL)" }, p), "Galben/Negru / XL");
  });

  test("dintre titlurile care se potrivesc la capat castiga cel mai lung", () => {
    const p = {
      name: "Tricou",
      images: ["/a.webp", "/b.webp"],
      variante: { combinations: [combinatie("L", "/a.webp"), combinatie("Rosu (inchis) / L", "/b.webp")] },
    };
    /* Numele se termina si cu „ (L)”? Nu: inaintea lui „L)” sta „/ ”, nu „(”. Dar un titlu cu paranteze in el da. */
    const cuParanteze = { name: "Tricou", images: ["/a.webp", "/b.webp"], variante: { combinations: [combinatie("L)", "/a.webp"), combinatie("X (L)", "/b.webp")] } };
    assert.equal(titlulVariantei({ name: "Tricou (Rosu (inchis) / L)" }, p), "Rosu (inchis) / L");
    assert.equal(titlulVariantei({ name: "Tricou (X (L))" }, cuParanteze), "X (L)");
  });

  test("⚠ titlul se potriveste intreg, cu paranteza lui: „XL” nu e „L”", () => {
    /* Marimea XL a fost stearsa din produs dupa comanda. Linia nu are voie sa cada pe „L”, care se termina la fel. */
    const p = { name: "Tricou", images: ["/a.webp", "/l.webp"], variante: { combinations: [combinatie("L", "/l.webp"), combinatie("M", "/a.webp")] } };
    assert.equal(titlulVariantei({ name: "Tricou (XL)" }, p), null);
    assert.equal(pozaVarianteiDePeLinie({ name: "Tricou (XL)" }, p), null);
    assert.equal(titlulVariantei({ name: "Tricou (L)" }, p), "L");
    /* La fel pe a doua optiune: „Rosu / XL” nu e „L”. */
    assert.equal(titlulVariantei({ name: "Tricou (Rosu / XL)" }, p), null);
  });

  test("⚠ linia cu exact numele de azi al produsului n-are varianta, oricum s-ar termina el", () => {
    const p = { name: "Cercei rotunzi (M3)", images: ["/a.webp", "/m3.webp"], variante: { enabled: false, combinations: [combinatie("M3", "/m3.webp", false)] } };
    assert.equal(titlulVariantei({ name: "Cercei rotunzi (M3)" }, p), null);
    assert.equal(pozaVarianteiDePeLinie({ name: "Cercei rotunzi (M3)" }, p), null);
    /* Aceeasi marime, comandata cand variantele erau pornite: numele o poarta dupa numele produsului. */
    assert.equal(titlulVariantei({ name: "Cercei rotunzi (M3) (M3)" }, p), "M3");
  });

  test("`variant_title` (comenzile eMAG) trece inaintea numelui, dar numai daca produsul are combinatia", () => {
    const p = jacheta();
    assert.equal(titlulVariantei({ name: "Jacheta reflectorizanta, marimea XL", variant_title: "Galben/Negru / XL" }, p), "Galben/Negru / XL");
    assert.equal(pozaVarianteiDePeLinie({ name: "Orice", variant_title: "Galben/Negru / XL" }, p), GALBEN);
    /* Un titlu necunoscut nu inventeaza nimic: cade pe nume. */
    assert.equal(titlulVariantei({ name: "Jacheta de iarna HiVis (Portocaliu / XL)", variant_title: "Mov / S" }, p), "Portocaliu / XL");
    assert.equal(titlulVariantei({ name: "Jacheta", variant_title: "Mov / S" }, p), null);
    assert.equal(titlulVariantei({ name: "Jacheta", variant_title: null }, p), null);
  });

  test("fara varianta in linie sau fara combinatii in produs: nimic", () => {
    const p = jacheta();
    for (const name of ["Jacheta de iarna HiVis", "Jacheta de iarna HiVis (Mov / S)", "Jacheta de iarna HiVis (Galben/Negru / XXL) x", "", null, 7, undefined]) {
      assert.equal(titlulVariantei({ name }, p), null, String(name));
    }
    for (const variante of [null, undefined, {}, { combinations: "x" }, { combinations: [] }, { combinations: [null, "x", {}, { title: "" }, { title: 5 }] }]) {
      assert.equal(pozaVarianteiDePeLinie({ name: "Produs (Galben/Negru / XXL)" }, { name: "Produs", images: [GALBEN], variante }), null);
    }
  });
});

describe("poza variantei", () => {
  test("⚠ numai o poza care e inca in galeria produsului, ca pe pagina lui din magazin", () => {
    /* Comerciantul a scos poza galbena din galerie: varianta a ramas cu adresa ei, poate stearsa de tot. */
    const p = jacheta({ images: [PORTOCALIU, DETALIU] });
    assert.equal(pozaVariantei(p, "Galben/Negru / XL"), null);
    assert.equal(pozaVariantei(p, "Portocaliu / XL"), PORTOCALIU);
    /* Spatiile de la capete nu fac doua poze din una, nici in galerie, nici pe varianta. */
    const cuSpatii = jacheta({ images: [PORTOCALIU, ` ${GALBEN} `] });
    assert.equal(pozaVariantei(cuSpatii, "Galben/Negru / XL"), GALBEN);
    const variantaCuSpatii = jacheta();
    variantaCuSpatii.variante.combinations[2] = combinatie("Galben/Negru / XL", ` ${GALBEN}  `);
    assert.equal(pozaVariantei(variantaCuSpatii, "Galben/Negru / XL"), GALBEN);
  });

  test("varianta fara poza a ei nu imprumuta poza altei variante", () => {
    /*
     * Marimea XXL a culorii galbene n-are poza. Nu se ia a „vecinei”: cu poze puse doar pe unele
     * combinatii nu se poate sti care optiune e culoarea, iar o marime ar putea aduce alta culoare.
     * Ramane prima poza a produsului, exact ce arata si pagina lui pentru varianta asta.
     */
    const p = jacheta();
    p.variante.combinations[3] = combinatie("Galben/Negru / XXL", "");
    assert.equal(pozaVarianteiDePeLinie({ name: "Jacheta de iarna HiVis (Galben/Negru / XXL)" }, p), null);
    assert.equal(pozaVarianteiDePeLinie({ name: "Jacheta de iarna HiVis (Galben/Negru / XL)" }, p), GALBEN);
  });

  test("⚠ o varianta oprita dupa comanda isi pastreaza poza; la titluri dublate castiga cea pornita", () => {
    const oprita = jacheta();
    oprita.variante.combinations[2] = combinatie("Galben/Negru / XL", GALBEN, false);
    assert.equal(pozaVariantei(oprita, "Galben/Negru / XL"), GALBEN);
    /* Variantele oprite cu totul pe produs: comanda s-a dat cand erau pornite. */
    assert.equal(pozaVarianteiDePeLinie({ name: "Jacheta de iarna HiVis (Galben/Negru / XL)" }, { ...oprita, variante: { ...oprita.variante, enabled: false } }), GALBEN);
    const dublate = {
      name: "Manusi", images: ["/vechi.webp", "/nou.webp", "/fara.webp"],
      variante: { combinations: [combinatie("9", "/vechi.webp", false), combinatie("9", "", true), combinatie("9", "/nou.webp", true)] },
    };
    assert.equal(pozaVariantei(dublate, "9"), "/nou.webp", "prima PORNITA care are poza");
    dublate.variante.combinations[2] = combinatie("9", "/nou.webp", false);
    assert.equal(pozaVariantei(dublate, "9"), "/vechi.webp", "fara una pornita cu poza, prima oprita");
  });
});

describe("filtrul de dinaintea citirii si cheia din harta", () => {
  test("numai liniile care pot purta o varianta cer variantele produsului", () => {
    assert.equal(liniaPoatePurtaVarianta({ name: "Jacheta (Galben / XL)" }), true);
    assert.equal(liniaPoatePurtaVarianta({ name: "Inel", variant_title: "16" }), true);
    assert.equal(liniaPoatePurtaVarianta({ name: "Inel" }), false);
    assert.equal(liniaPoatePurtaVarianta({ name: "Inel", variant_title: "" }), false);
    assert.equal(liniaPoatePurtaVarianta({ name: "Inel", variant_title: null }), false);
    assert.equal(liniaPoatePurtaVarianta({}), false);
    /* ⚠ Filtrul nu are voie sa sara o linie careia regula i-ar gasi poza. */
    const p = jacheta();
    for (const linie of [{ name: "Jacheta de iarna HiVis (Galben/Negru / XL)" }, { name: "Altceva", variant_title: "Portocaliu / XL" }]) {
      assert.ok(pozaVarianteiDePeLinie(linie, p));
      assert.equal(liniaPoatePurtaVarianta(linie), true);
    }
  });

  test("doua variante ale aceluiasi produs au chei diferite, iar cheia isi stie produsul", () => {
    const id = "0B7A6F52-3C1D-4E8F-9A2B-1C3D5E7F9A0B";
    const xl = cheiaPozeiDeVarianta(id, { name: "Jacheta (Galben / XL)" });
    const xxl = cheiaPozeiDeVarianta(id, { name: "Jacheta (Galben / XXL)" });
    assert.notEqual(xl, xxl);
    assert.equal(produsulCheii(xl), id.toLowerCase());
    assert.equal(xl, cheiaPozeiDeVarianta(id.toLowerCase(), { name: "Jacheta (Galben / XL)" }), "id-ul, oricum ar fi scris");
    /* Acelasi nume, alta varianta spusa de linie (eMAG): alta cheie. */
    assert.notEqual(cheiaPozeiDeVarianta(id, { name: "Jacheta", variant_title: "XL" }), cheiaPozeiDeVarianta(id, { name: "Jacheta", variant_title: "XXL" }));
    /* O cheie de varianta nu poate fi luata drept id de produs. */
    assert.notEqual(xl, id.toLowerCase());
  });
});
