import { strict as assert } from "node:assert";
import { test, describe } from "node:test";
import { cosulComenzii, type ComandaPentruCos, type SetariMerchantBrute } from "./cos-comanda";
import type { ProdusVandut } from "@/lib/google-merchant/oferta-vanduta";

/*
 * ════════════════════════════════════════════════════════════════════════
 * COSUL UNEI COMENZI, PE VALORI                                    (14.12.2026)
 * ════════════════════════════════════════════════════════════════════════
 *
 * ⚠ EXPUNEREA MASURATA pe productie, 14.12.2026: 4 magazine trimit conversii Google Ads (ID `AW-` si
 * eticheta), toate patru cu Merchant Center legat. Felurile lor, luate drept cazuri mai jos:
 *   - doua cu TVA 21% inclus in pret;
 *   - unul neplatitor de TVA (cota 0 pe comanda);
 *   - unul cu TVA 21% ADAUGAT peste pret, cu 7 comenzi cu reducere pe comanda in 30 de zile;
 *   - o linie de extraoptiune in 30 de zile; nicio cantitate fractionara; nicio linie cu cota proprie.
 *
 * Aici se probeaza drumul de la randul comenzii la cos. Forma ceruta de Google e in
 * `google-ads-conform-documentatiei.test.ts`; legatura cu feedul, in
 * `google-merchant/cosul-are-id-urile-feedului.test.ts`.
 */

const HUSA = "9fca598b-313b-471f-b365-738b02bef486";
const CANA = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const TAPET = "7f8e9d0c-1b2a-4c3d-9e8f-7a6b5c4d3e2f";

const combo = (id: string, title: string, enabled = true) => ({
  id, title, price: "", compare_at_price: "", sku: "", stock_quantity: "", image: "", enabled,
});

const PRODUSE = new Map<string, ProdusVandut>([
  [HUSA, {
    id: HUSA, price: 121,
    page_sections: {
      variants: {
        enabled: true,
        options: [{ id: "o1", name: "Culoare", values: ["Gri", "Rosu", "Verde"] }],
        combinations: [combo("gri", "Gri"), combo("rosu-vechi", "Rosu"), combo("verde", "Verde", false)],
      },
    },
  }],
  [CANA, { id: CANA, price: 60.5, page_sections: {} }],
  /* Fototapetul la metru patrat: pretul din catalog nu e cel platit, deci feedul il retrage. */
  [TAPET, {
    id: TAPET, price: 89,
    page_sections: {
      customization: {
        enabled: true,
        fields: [
          { id: "dim", type: "dimensiuni", label: "Dimensiuni", required: true, unitate: "cm",
            latime: { min: 100, max: 500 }, inaltime: { min: 70, max: 350 } },
          { id: "mat", type: "butoane", label: "Material", required: true,
            optiuni: [{ id: "std", eticheta: "Standard", impact: { fel: "pe_m2", suma: 69 } }] },
        ],
        pret: { fel: "suprafata", campDimensiuni: "dim", tarif: 69, campTarif: "mat", includePretulProdusului: false },
      },
    },
  }],
]);

const MERCHANT: SetariMerchantBrute = { gmc_conectat: true, gmc_cont: "123456789", gmc_eticheta: "RO", gmc_limba: "ro" };

/** O comanda de vitrina: varianta e coapta in numele liniei, fara `variant_title`. Marfa: 302,50. */
const comanda = (extra: Partial<ComandaPentruCos> = {}): ComandaPentruCos => ({
  items: [
    { product_id: HUSA, name: "Husa (Rosu)", price: 121, quantity: 2 },
    { product_id: CANA, name: "Cana", price: 60.5, quantity: 1 },
  ],
  vat_rate: 21, prices_include_vat: true, discount_amount: 0, card_discount_amount: 0, cod_discount_amount: 0,
  ...extra,
});

/** Cana de doua ori (121,00) si ambalajul cadou (12,10): o comanda cu extraoptiune. */
const CU_AMBALAJ = [
  { product_id: CANA, name: "Cana", price: 60.5, quantity: 2 },
  { product_id: "extra_ambalaj", name: "Ambalaj cadou", price: 12.1, quantity: 1 },
];

describe("cosul unei comenzi de vitrina", () => {
  test("⚠ TVA inclus in pret: ID-ul variantei, pretul unei bucati fara TVA, contul si feedul", () => {
    assert.deepEqual(cosulComenzii(comanda(), PRODUSE, MERCHANT), {
      items: [{ id: `${HUSA}-rosu-vechi`, quantity: 2, price: 100 }, { id: CANA, quantity: 1, price: 50 }],
      aw_merchant_id: 123456789,
      aw_feed_country: "RO",
      aw_feed_language: "RO",
    });
  });

  test("⚠ pretul liniei e nerotunjit pe comanda (un pachet de 2 la 13,41): pleaca rotunjit la ban, fara TVA", () => {
    const cos = cosulComenzii(comanda({ items: [{ product_id: CANA, name: "Cana", price: 6.705, quantity: 2 }] }), PRODUSE, MERCHANT)!;
    assert.deepEqual(cos.items, [{ id: CANA, quantity: 2, price: 5.54 }]);
  });

  test("⚠ reducerile pe comanda (cupon, card, ramburs) pleaca intregi cand toate liniile sunt in cos, fara TVA", () => {
    const cos = cosulComenzii(comanda({ discount_amount: 12.1, card_discount_amount: 6.05, cod_discount_amount: 6.05 }), PRODUSE, MERCHANT)!;
    assert.equal(cos.discount, 20, "24,20 cu TVA = 20,00 fara");
    /* Venitul, asa cum il socoteste Google: preturile din cos minus reducerea. 2x100 + 50 - 20. */
    assert.equal(cos.items.reduce((s, i) => s + i.price * i.quantity, 0) - cos.discount!, 230);
  });

  test("⚠ reducerea din OFERTE nu se scade a doua oara: sta deja in pretul liniilor", () => {
    const cuOferta = { ...comanda(), offer_discount_amount: 40 } as ComandaPentruCos;
    assert.equal("discount" in cosulComenzii(cuOferta, PRODUSE, MERCHANT)!, false);
  });

  test("⚠ TVA ADAUGAT peste pret (regimul comenzii): pretul liniei e deja cel fara TVA, la fel si reducerea", () => {
    const cos = cosulComenzii(comanda({ prices_include_vat: false, discount_amount: 10 }), PRODUSE, MERCHANT)!;
    assert.deepEqual(cos.items.map((i) => i.price), [121, 60.5]);
    assert.equal(cos.discount, 10);
  });

  test("⚠ neplatitor de TVA (cota 0 pe comanda): pretul liniei ramane", () => {
    const cos = cosulComenzii(comanda({ vat_rate: 0 }), PRODUSE, MERCHANT)!;
    assert.deepEqual(cos.items.map((i) => i.price), [121, 60.5]);
  });

  test("⚠ regimul e cel INGHETAT pe comanda; `null` (comanda dinainte de 09.09.2026) se citeste „cu TVA inclus”, ca in GA4", () => {
    assert.equal(cosulComenzii(comanda({ prices_include_vat: null }), PRODUSE, MERCHANT)!.items[0].price, 100);
    assert.equal(cosulComenzii(comanda({ prices_include_vat: undefined }), PRODUSE, MERCHANT)!.items[0].price, 100);
  });

  test("`variant_title`, cand exista, bate numele liniei", () => {
    const cos = cosulComenzii(comanda({ items: [{ product_id: HUSA, name: "Husa", variant_title: "Gri", price: 121, quantity: 1 }] }), PRODUSE, MERCHANT)!;
    assert.equal(cos.items[0].id, `${HUSA}-gri`);
  });
});

describe("liniile care raman in afara cosului", () => {
  test("⚠ extraoptiunea nu e un produs: nu intra in cos", () => {
    assert.deepEqual(cosulComenzii(comanda({ items: CU_AMBALAJ }), PRODUSE, MERCHANT)!.items, [{ id: CANA, quantity: 2, price: 50 }]);
  });

  test("⚠ linia fara oferta in feed: varianta stinsa, varianta lipsa, produs retras, produs sters, linie fara produs", () => {
    const amestec = comanda({
      items: [
        { product_id: HUSA, name: "Husa (Verde)", price: 121, quantity: 1 },
        { product_id: HUSA, name: "Husa", price: 121, quantity: 1 },
        { product_id: TAPET, name: "Fototapet", price: 603.75, quantity: 1 },
        { product_id: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", name: "Produs sters", price: 10, quantity: 1 },
        { name: "Linie scrisa de mana", price: 10, quantity: 1 },
        null,
        { product_id: CANA, name: "Cana", price: 60.5, quantity: 1 },
      ],
    });
    assert.deepEqual(cosulComenzii(amestec, PRODUSE, MERCHANT)!.items, [{ id: CANA, quantity: 1, price: 50 }]);
  });

  test("⚠ nicio linie cu oferta: `null`, iar conversia pleaca fara cos, ca inainte", () => {
    const doarTapet = comanda({ items: [{ product_id: TAPET, name: "Fototapet", price: 603.75, quantity: 1 }] });
    assert.equal(cosulComenzii(doarTapet, PRODUSE, MERCHANT), null);
    assert.equal(cosulComenzii(comanda({ items: [] }), PRODUSE, MERCHANT), null);
    assert.equal(cosulComenzii(comanda({ items: null }), PRODUSE, MERCHANT), null);
    assert.equal(cosulComenzii(comanda(), new Map(), MERCHANT), null, "produsele n-au putut fi citite: fara ID-uri, fara cos");
  });

  test("o cantitate care nu e macar 1 nu e o vanzare; un pret negativ nu scade venitul", () => {
    const cos = cosulComenzii(comanda({
      items: [
        { product_id: CANA, name: "Cana", price: 60.5, quantity: 0 },
        { product_id: HUSA, name: "Husa (Gri)", price: -5, quantity: 1 },
      ],
    }), PRODUSE, MERCHANT)!;
    assert.deepEqual(cos.items, [{ id: `${HUSA}-gri`, quantity: 1, price: 0 }]);
    /* Nici la impartirea reducerii: o linie negativa din afara cosului ar fi umflat partea celor din cos. */
    const cuNegativ = cosulComenzii(comanda({
      items: [
        { product_id: HUSA, name: "Husa (Verde)", price: -100, quantity: 1 },
        { product_id: CANA, name: "Cana", price: 60.5, quantity: 2 },
      ],
      discount_amount: 12.1,
    }), PRODUSE, MERCHANT)!;
    assert.equal(cuNegativ.discount, 10);
  });
});

/*
 * ⚠ Fiecare reducere se imparte pe baza pe care a socotit-o comanda (`placeOrder`): cuponul pe PRODUSE,
 * reducerea de plata pe produse plus extraoptiuni, dupa cupon. Cifrele de mai jos sunt alese ca o
 * impartire „dupa valoare” a tot ce e reducere sa dea ALT rezultat.
 */
describe("partea din reducere care pleaca odata cu cosul", () => {
  test("⚠ reducerea de plata priveste si extraoptiunea: din 13,31 pleaca 12,10, partea produselor", () => {
    /* 10% la plata cu cardul pe 133,10 (cana 121,00 + ambalaj 12,10). */
    const cos = cosulComenzii(comanda({ items: CU_AMBALAJ, card_discount_amount: 13.31 }), PRODUSE, MERCHANT)!;
    assert.equal(cos.discount, 10, "12,10 cu TVA = 10,00 fara");
  });

  test("⚠ cuponul NU priveste extraoptiunea: pleaca intreg, desi o linie a ramas afara", () => {
    /* 10% cu un cod pe marfa de 121,00. Impartit dupa valoare pe toata comanda, ar fi plecat 9,09. */
    const cos = cosulComenzii(comanda({ items: CU_AMBALAJ, discount_amount: 12.1 }), PRODUSE, MERCHANT)!;
    assert.equal(cos.discount, 10);
  });

  test("⚠ cupon si reducere de plata pe aceeasi comanda cu extraoptiune", () => {
    /* Cupon 12,10. Baza platii: 121 + 12,10 - 12,10 = 121, deci 5% = 6,05, din care 90% (108,90 din 121) e a canii. */
    const cos = cosulComenzii(comanda({ items: CU_AMBALAJ, discount_amount: 12.1, cod_discount_amount: 6.05 }), PRODUSE, MERCHANT)!;
    assert.equal(cos.discount, 14.5, "(12,10 + 5,445) cu TVA = 14,50 fara");
  });

  test("⚠ un produs fara oferta ia cu el partea lui din cupon", () => {
    /* Husa verde (stinsa, fara oferta) si doua cani: 121 + 121. Cupon 10% = 24,20, jumatate e a canilor. */
    const cos = cosulComenzii(comanda({
      items: [
        { product_id: HUSA, name: "Husa (Verde)", price: 121, quantity: 1 },
        { product_id: CANA, name: "Cana", price: 60.5, quantity: 2 },
      ],
      discount_amount: 24.2,
    }), PRODUSE, MERCHANT)!;
    assert.deepEqual(cos.items, [{ id: CANA, quantity: 2, price: 50 }]);
    assert.equal(cos.discount, 10);
  });

  test("⚠ reducerea nu trece de marfa din cos: venitul socotit de Google nu iese negativ", () => {
    const cos = cosulComenzii(comanda({ discount_amount: 5000 }), PRODUSE, MERCHANT)!;
    assert.equal(cos.discount, 250, "toata marfa din cos, fara TVA");
    const negativ = cosulComenzii(comanda({ discount_amount: -30, card_discount_amount: "nu e numar" as unknown as number }), PRODUSE, MERCHANT)!;
    assert.equal("discount" in negativ, false);
    /* O suma negativa nu e o reducere si nu o micsoreaza pe cealalta. */
    assert.equal(cosulComenzii(comanda({ discount_amount: -30, card_discount_amount: 12.1 }), PRODUSE, MERCHANT)!.discount, 10);
    assert.equal(cosulComenzii(comanda({ discount_amount: 12.1, cod_discount_amount: -30 }), PRODUSE, MERCHANT)!.discount, 10);
  });
});

describe("Merchant Center", () => {
  test("⚠⚠ nelegat: NICIUN cos. ID-urile noastre ajung la Google numai prin feedul trimis de Edinio", () => {
    for (const nelegat of [null, undefined, {}, { ...MERCHANT, gmc_conectat: false }, { ...MERCHANT, gmc_conectat: null }, { ...MERCHANT, gmc_conectat: 1 }]) {
      assert.equal(cosulComenzii(comanda(), PRODUSE, nelegat), null, JSON.stringify(nelegat));
    }
  });

  test("legat: `true`, sau textul \"true\", cum il citeste si cronul feedului", () => {
    assert.equal(cosulComenzii(comanda(), PRODUSE, { ...MERCHANT, gmc_conectat: "true" })!.items.length, 2);
  });

  test("⚠ eticheta si limba au valorile implicite ale feedului", () => {
    const implicit = cosulComenzii(comanda(), PRODUSE, { gmc_conectat: true, gmc_cont: "123456789" })!;
    assert.equal(implicit.aw_feed_country, "RO");
    assert.equal(implicit.aw_feed_language, "RO");
    const gol = cosulComenzii(comanda(), PRODUSE, { gmc_conectat: true, gmc_cont: "123456789", gmc_eticheta: "  ", gmc_limba: "" })!;
    assert.equal(gol.aw_feed_country, "RO");
    assert.equal(gol.aw_feed_language, "RO");
  });

  test("⚠ ce nu se poate scrie in forma ceruta nu se trimite: eticheta care nu e o tara, contul care nu e numar", () => {
    const cos = cosulComenzii(comanda(), PRODUSE, { gmc_conectat: true, gmc_cont: "accounts/123", gmc_eticheta: "PROMO", gmc_limba: "hu" })!;
    assert.equal("aw_feed_country" in cos, false, "`aw_feed_country` cere un cod de tara");
    assert.equal("aw_merchant_id" in cos, false, "`aw_merchant_id` e un intreg");
    assert.equal(cos.aw_feed_language, "HU");
    assert.equal(cos.items.length, 2, "cosul pleaca oricum: campurile sunt optionale");
  });
});
