import { strict as assert } from "node:assert";
import { test, describe } from "node:test";
import { expandProductOffers, type MappableProduct } from "./mapping";
import { idOferteiVandute } from "./oferta-vanduta";

/*
 * ════════════════════════════════════════════════════════════════════════
 * COSUL GOOGLE ADS ARE ID-URILE FEEDULUI                           (14.12.2026)
 * ════════════════════════════════════════════════════════════════════════
 *
 * Cosul din conversie cere ID-ul ofertei din Merchant Center, iar Google semnaleaza in contul de reclame
 * orice ID pe care nu-l gaseste in feed. `idOferteiVandute` raspunde pentru o linie vanduta; ofertele le
 * hotaraste `expandProductOffers`, prin care trece orice drum catre Google (cronul, conectorul Hontrio).
 *
 * ⚠ Proba le tine LEGATE: pe fiecare fel de produs, ID-urile pe care le poate intoarce `idOferteiVandute`
 * sunt EXACT ofertele mapperului. Cine schimba una dintre ele fara cealalta o vede aici, nu in contul de
 * reclame al unui comerciant.
 */

const MAGAZIN = { slug: "m", custom_domain: "m.ro", store_name: "M", business_name: "M SRL" };
const CONFIG = { connected: true, account_id: "123456", feed_label: "RO", content_language: "ro", country: "RO" };
const PID = "9fca598b-313b-471f-b365-738b02bef486";

const combo = (id: string, title: string, enabled = true) => ({
  id, title, price: "", compare_at_price: "", sku: "", stock_quantity: "", image: "", enabled,
});

function produs(page_sections: unknown, extra: Partial<MappableProduct> = {}): MappableProduct {
  return {
    id: PID, name: "Husa", slug: "husa", description: "descriere", price: 89, compare_at_price: null,
    images: ["https://exemplu.ro/a.jpg"], category: null, track_inventory: false, stock_quantity: null,
    weight_grams: null, page_sections, ...extra,
  };
}

const CU_VARIANTE = {
  variants: {
    enabled: true,
    options: [{ id: "o1", name: "Culoare", values: ["Gri", "Rosu", "Verde"] }],
    combinations: [combo("gri", "Gri"), combo("rosu-vechi", "Rosu"), combo("verde", "Verde", false)],
  },
};

/* Titluri duplicate: in productie sunt 31, pe 7 produse. Prima castiga, peste tot. */
const CU_DUPLICATE = {
  variants: {
    enabled: true,
    options: [{ id: "o1", name: "Marime", values: ["S", "M"] }],
    combinations: [combo("s-1", "S"), combo("s-2", "S"), combo("m", "M")],
  },
};

/* ID-ul plin trece de 50 de caractere: feedul foloseste forma scurta, cu identitatea combinatiei. */
const CU_ID_LUNG = {
  variants: {
    enabled: true,
    options: [{ id: "o1", name: "Dimensiune", values: ["180x200 cm alb", "180x200 cm alb mat"] }],
    combinations: [combo("180x200-cm-alb", "180x200 cm alb"), combo("180x200-cm-alb-mat", "180x200 cm alb mat")],
  },
};

const TOATE_STINSE = {
  variants: {
    enabled: true,
    options: [{ id: "o1", name: "Culoare", values: ["Gri"] }],
    combinations: [combo("gri", "Gri", false)],
  },
};

/* Fototapetul la metru patrat: pretul din catalog nu se incaseaza, deci feedul il retrage. */
const PE_M2 = {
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
};

/* Personalizarea fara pret (un nume gravat): pretul din catalog e cel platit, produsul ramane in feed. */
const GRAVURA = {
  customization: { enabled: true, fields: [{ id: "nume", type: "text", label: "Nume gravat", required: true, max_length: 20 }] },
};

const FELURI: [string, unknown][] = [
  ["produs simplu", {}],
  ["produs fara `page_sections`", null],
  ["produs cu variante", CU_VARIANTE],
  ["variante cu titluri duplicate", CU_DUPLICATE],
  ["variante cu ID lung", CU_ID_LUNG],
  ["variante, toate stinse", TOATE_STINSE],
  ["fototapet la metru patrat", PE_M2],
  ["produs cu gravura fara pret", GRAVURA],
];

/** Toate titlurile pe care le-ar putea purta o linie vanduta din produsul acesta, plus cateva straine. */
function titluriDeIncercat(ps: unknown): (string | null)[] {
  const combinatii = ((ps as { variants?: { combinations?: { title: string }[] } } | null)?.variants?.combinations ?? []);
  return [...combinatii.map((c) => c.title), null, "", "Titlu care nu exista"];
}

describe("ID-urile din cos sunt ofertele din feed", () => {
  for (const [nume, ps] of FELURI) {
    test(`⚠ ${nume}: ce intoarce cosul e exact ce trimite mapperul`, () => {
      const p = produs(ps);
      const dinFeed = expandProductOffers(MAGAZIN, p, CONFIG).map((o) => o.offerId).sort();
      const dinCos = [...new Set(titluriDeIncercat(ps).map((t) => idOferteiVandute(p, t)).filter((x): x is string => x !== null))].sort();
      assert.deepEqual(dinCos, dinFeed);
    });
  }

  test("produsul simplu: ID-ul produsului, orice ar scrie in numele liniei", () => {
    assert.equal(idOferteiVandute(produs({}), null), PID);
    assert.equal(idOferteiVandute(produs({}), "Rosu"), PID);
  });

  test("⚠ produsul cu variante: combinatia activa isi are ID-ul; cea stinsa, cea straina si lipsa ei n-au oferta", () => {
    const p = produs(CU_VARIANTE);
    assert.equal(idOferteiVandute(p, "Rosu"), `${PID}-rosu-vechi`, "ID-ul vine din combinatie, nu din titlu: a fost redenumita");
    assert.equal(idOferteiVandute(p, "Verde"), null, "combinatia stinsa nu e in feed");
    assert.equal(idOferteiVandute(p, "Albastru"), null);
    /* ⚠ NU ID-ul produsului: acela e `itemGroupId`, nu o oferta. La remarketing se trimite; in cos ar fi o semnalare. */
    assert.equal(idOferteiVandute(p, null), null);
  });

  test("⚠ titluri duplicate: prima combinatie, ca in feed si ca pe pagina", () => {
    assert.equal(idOferteiVandute(produs(CU_DUPLICATE), "S"), `${PID}-s-1`);
  });

  test("⚠ ID-ul lung are forma scurta a feedului, nu una taiata", () => {
    const p = produs(CU_ID_LUNG);
    const a = idOferteiVandute(p, "180x200 cm alb")!;
    const b = idOferteiVandute(p, "180x200 cm alb mat")!;
    assert.ok(a.length <= 50 && b.length <= 50);
    assert.notEqual(a, b, "doua variante cu acelasi ID: a doua ar fi luat costul primei");
  });

  test("⚠ produsul retras din feed (pret care minte) nu are oferta, cu sau fara variante", () => {
    assert.equal(idOferteiVandute(produs(PE_M2), null), null);
    assert.equal(idOferteiVandute(produs({ ...PE_M2, ...CU_VARIANTE }), "Rosu"), null);
    assert.deepEqual(expandProductOffers(MAGAZIN, produs({ ...PE_M2, ...CU_VARIANTE }), CONFIG), []);
  });
});
