import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { cuPozeleVariantelor, idsProduseDinLinii, miniaturileProduselor, pozaLiniei, pozeleVariantelor, primaPoza } from "./miniaturi-produse";
import { cheiaPozeiDeVarianta } from "./poza-variantei";

/*
 * Miniaturile din „Produse comandate” (pagina comenzii, in panou). Liniile comenzii nu poarta imaginea,
 * deci poza vine din catalog: a variantei vandute, cand are una (03.12.2026, `poza-variantei.ts`),
 * altfel prima poza a produsului, dupa regula contului de client (numai cand e un sir).
 */

const A = "0b7a6f52-3c1d-4e8f-9a2b-1c3d5e7f9a0b";
const B = "1c8b7063-4d2e-4f90-8b3c-2d4e6f8a0b1c";

describe("id-urile din liniile comenzii", () => {
  test("numai UUID-urile, fara dubluri, cu litere mici", () => {
    const linii = [
      { product_id: A, name: "Inel", quantity: 1 },
      { product_id: A.toUpperCase(), name: "Inel, a doua linie", quantity: 2 },
      { product_id: B, name: "Cercei" },
      /* ⚠ Un singur ne-UUID in `.in()` face PostgREST sa refuze TOT raspunsul (22P02). */
      { product_id: "extra_ambalaj", name: "Ambalaj cadou" },
      { product_id: "12345", name: "Linie veche" },
      { product_id: 42 },
      { name: "Fara id" },
      null,
      "sir",
    ];
    assert.deepEqual(idsProduseDinLinii(linii), [A, B]);
  });

  test("orice nu e lista da lista goala", () => {
    for (const v of [null, undefined, {}, "x", 7]) assert.deepEqual(idsProduseDinLinii(v), []);
  });
});

describe("prima poza", () => {
  test("ca in contul clientului: `images[0]`, numai cand e un sir nevid", () => {
    assert.equal(primaPoza(["https://img.edinio-cdn.com/products/a.webp", "https://x/b.webp"]), "https://img.edinio-cdn.com/products/a.webp");
    assert.equal(primaPoza([" https://x/a.webp "]), "https://x/a.webp");
    assert.equal(primaPoza([{ url: "https://x/a.webp" }]), null, "un obiect nu e poza, nici in cont");
    assert.equal(primaPoza(["", "https://x/b.webp"]), null, "a doua poza nu urca in locul primei");
    assert.equal(primaPoza([]), null);
    assert.equal(primaPoza(null), null);
    assert.equal(primaPoza("https://x/a.webp"), null);
  });

  test("linia isi gaseste poza dupa id, oricum ar fi scris", () => {
    const harta = { [A]: "https://x/a.webp" };
    assert.equal(pozaLiniei(harta, { product_id: A }), "https://x/a.webp");
    assert.equal(pozaLiniei(harta, { product_id: A.toUpperCase() }), "https://x/a.webp");
    assert.equal(pozaLiniei(harta, { product_id: B }), null);
    assert.equal(pozaLiniei(harta, { product_id: "extra_ambalaj" }), null);
    for (const linie of [undefined, null, "sir", 7, {}, { product_id: 42 }, { product_id: "" }]) assert.equal(pozaLiniei(harta, linie), null);
  });

  test("⚠⚠ linia cu varianta isi ia poza VARIANTEI; fara ea, ramane prima poza a produsului", () => {
    const galben = { product_id: A, name: "Jacheta (Galben / XL)" };
    const rosu = { product_id: A, name: "Jacheta (Rosu / XL)" };
    const harta = { [A]: "https://x/prima.webp", [cheiaPozeiDeVarianta(A, galben)]: "https://x/galben.webp" };
    assert.equal(pozaLiniei(harta, galben), "https://x/galben.webp");
    assert.equal(pozaLiniei(harta, { ...galben, product_id: A.toUpperCase() }), "https://x/galben.webp");
    assert.equal(pozaLiniei(harta, rosu), "https://x/prima.webp", "alta varianta a aceluiasi produs nu ia poza galbena");
    assert.equal(pozaLiniei(harta, { product_id: A, name: "Jacheta" }), "https://x/prima.webp");
  });

  test("⚠ `product_id` e text liber: un nume de proprietate a obiectului nu scoate nimic din harta", () => {
    for (const product_id of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      assert.equal(pozaLiniei({ [A]: "https://x/a.webp" }, { product_id, name: "x" }), null, product_id);
    }
  });

  test("pozele variantelor intra in harta doar cand spun altceva decat prima poza", () => {
    const galben = cheiaPozeiDeVarianta(A, { name: "Jacheta (Galben / XL)" });
    const portocaliu = cheiaPozeiDeVarianta(A, { name: "Jacheta (Portocaliu / XL)" });
    const harta = cuPozeleVariantelor({ [A]: "https://x/portocaliu.webp" }, { [galben]: "https://x/galben.webp", [portocaliu]: "https://x/portocaliu.webp" });
    assert.deepEqual(harta, { [A]: "https://x/portocaliu.webp", [galben]: "https://x/galben.webp" });
    /* Produsul fara prima poza (obiect in loc de sir): varianta ramane singura lui poza. */
    assert.deepEqual(cuPozeleVariantelor({}, { [galben]: "https://x/galben.webp" }), { [galben]: "https://x/galben.webp" });
  });
});

const COLOANE_VARIANTE = "id, name, images, variante:page_sections->variants";

/** Un client care raspunde din `produse` si tine minte ce i s-a cerut. */
function clientFals(
  produse: { id: string; business_id: string; images: unknown; name?: string; variante?: unknown }[],
  opt: { cadeLaFelia?: number; arunca?: boolean; cadVariantele?: boolean } = {},
) {
  const cereri: { tabel: string; coloane: string; magazin: unknown; ids: string[] }[] = [];
  const client = {
    from(tabel: string) {
      const c = { tabel, coloane: "", magazin: undefined as unknown, ids: [] as string[] };
      const b = {
        select(coloane: string) { c.coloane = coloane; return b; },
        eq(col: string, v: unknown) { if (col === "business_id") c.magazin = v; return b; },
        in(col: string, ids: string[]) {
          assert.equal(col, "id");
          c.ids = ids;
          cereri.push(c);
          if (opt.arunca) return Promise.reject(new Error("retea"));
          if (opt.cadeLaFelia === cereri.length - 1) return Promise.resolve({ data: null, error: { message: "22P02" } });
          const aleMagazinului = produse.filter((p) => p.business_id === c.magazin && ids.includes(p.id));
          if (c.coloane === COLOANE_VARIANTE) {
            if (opt.cadVariantele) return Promise.resolve({ data: null, error: { message: "57014" } });
            return Promise.resolve({ data: aleMagazinului.map(({ id, name, images, variante }) => ({ id, name, images, variante })), error: null });
          }
          const data = aleMagazinului.map(({ id, images }) => ({ id, images }));
          return Promise.resolve({ data, error: null });
        },
      };
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, cereri };
}

describe("citirea din catalog", () => {
  const MAGAZIN = "ccdbd9cc-580e-4d3d-9860-13cde8a633af";

  test("cere numai produsele magazinului si da harta id -> poza", async () => {
    const { client, cereri } = clientFals([
      { id: A, business_id: MAGAZIN, images: ["https://x/a.webp"] },
      { id: B, business_id: "alt-magazin", images: ["https://x/strain.webp"] },
    ]);
    const harta = await miniaturileProduselor(client, MAGAZIN, [{ product_id: A }, { product_id: B }, { product_id: "extra_x" }]);
    assert.deepEqual(harta, { [A]: "https://x/a.webp" });
    assert.equal(cereri.length, 1);
    assert.equal(cereri[0].tabel, "products");
    assert.equal(cereri[0].coloane, "id, images");
    assert.equal(cereri[0].magazin, MAGAZIN, "fara filtrul pe magazin, interogarea s-ar bizui doar pe RLS");
    assert.deepEqual(cereri[0].ids, [A, B]);
  });

  test("fara linii de catalog nu se intreaba baza deloc", async () => {
    const { client, cereri } = clientFals([]);
    assert.deepEqual(await miniaturileProduselor(client, MAGAZIN, [{ product_id: "extra_x" }]), {});
    assert.equal(cereri.length, 0);
  });

  test("⚠ id-urile pleaca in felii de cate o suta: lista sta in ADRESA cererii", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const { client, cereri } = clientFals(ids.map((id) => ({ id, business_id: MAGAZIN, images: [`https://x/${id}.webp`] })));
    const harta = await miniaturileProduselor(client, MAGAZIN, ids.map((product_id) => ({ product_id })));
    assert.deepEqual(cereri.map((c) => c.ids.length), [100, 100, 30]);
    assert.equal(Object.keys(harta).length, 230);
  });

  test("⚠ o felie picata nu le strica pe celelalte, iar o cadere intreaga da harta goala, nu o pagina cazuta", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const produse = ids.map((id) => ({ id, business_id: MAGAZIN, images: [`https://x/${id}.webp`] }));
    const linii = ids.map((product_id) => ({ product_id }));
    const eroare = console.error;
    console.error = () => {};
    try {
      const { client } = clientFals(produse, { cadeLaFelia: 0 });
      assert.equal(Object.keys(await miniaturileProduselor(client, MAGAZIN, linii)).length, 50);
      const { client: cazut } = clientFals(produse, { arunca: true });
      assert.deepEqual(await miniaturileProduselor(cazut, MAGAZIN, linii), {});
    } finally {
      console.error = eroare;
    }
  });
});

describe("⚠⚠ poza variantei vandute, din catalog", () => {
  const MAGAZIN = "ccdbd9cc-580e-4d3d-9860-13cde8a633af";
  const combinatie = (title: string, image: string) => ({ title, image, enabled: true });
  const jacheta = {
    id: A, business_id: MAGAZIN, name: "Jacheta",
    images: ["https://x/portocaliu.webp", "https://x/galben.webp"],
    variante: { enabled: true, combinations: [combinatie("Portocaliu / XL", "https://x/portocaliu.webp"), combinatie("Galben / XL", "https://x/galben.webp")] },
  };
  const inel = { id: B, business_id: MAGAZIN, name: "Inel", images: ["https://x/inel.webp"], variante: null };
  const galben = { product_id: A, name: "Jacheta (Galben / XL)", quantity: 1 };
  const portocaliu = { product_id: A, name: "Jacheta (Portocaliu / XL)", quantity: 2 };

  test("pagina comenzii: fiecare linie isi ia poza variantei ei, nu prima poza a produsului", async () => {
    const { client, cereri } = clientFals([jacheta, inel]);
    const harta = await miniaturileProduselor(client, MAGAZIN, [galben, portocaliu, { product_id: B, name: "Inel" }, { product_id: "extra_x", name: "Ambalaj (cadou)" }]);
    assert.equal(pozaLiniei(harta, galben), "https://x/galben.webp");
    assert.equal(pozaLiniei(harta, portocaliu), "https://x/portocaliu.webp");
    assert.equal(pozaLiniei(harta, { product_id: B, name: "Inel" }), "https://x/inel.webp");
    /* O cerere pentru prima poza a tuturor, una pentru variante, numai la produsul care poate purta una. */
    assert.deepEqual(cereri.map((c) => [c.coloane, c.ids]).sort(), [[COLOANE_VARIANTE, [A]], ["id, images", [A, B]]].sort());
    for (const c of cereri) assert.equal(c.magazin, MAGAZIN, "fara filtrul pe magazin, interogarea s-ar bizui doar pe RLS");
  });

  test("un magazin fara variante nu plateste nimic in plus: variantele nu se cer", async () => {
    const { client, cereri } = clientFals([inel]);
    assert.deepEqual(await pozeleVariantelor(client, MAGAZIN, [{ product_id: B, name: "Inel" }, { product_id: "extra_x", name: "Ambalaj (cadou)" }, null, "x"]), {});
    assert.deepEqual(await pozeleVariantelor(client, MAGAZIN, "nu e o lista"), {});
    assert.equal(cereri.length, 0);
  });

  test("⚠ poza altui magazin nu ajunge pe linie, nici prin varianta", async () => {
    const { client } = clientFals([{ ...jacheta, business_id: "alt-magazin" }]);
    assert.deepEqual(await pozeleVariantelor(client, MAGAZIN, [galben]), {});
  });

  test("⚠ citirea variantelor picata lasa prima poza, nu o pagina fara poze si nici una cazuta", async () => {
    const eroare = console.error;
    console.error = () => {};
    try {
      const { client } = clientFals([jacheta], { cadVariantele: true });
      const harta = await miniaturileProduselor(client, MAGAZIN, [galben]);
      assert.deepEqual(harta, { [A]: "https://x/portocaliu.webp" });
      assert.equal(pozaLiniei(harta, galben), "https://x/portocaliu.webp");
      const { client: cazut } = clientFals([jacheta], { arunca: true });
      assert.deepEqual(await pozeleVariantelor(cazut, MAGAZIN, [galben]), {});
    } finally {
      console.error = eroare;
    }
  });

  test("variantele se cer si ele in felii de cate o suta", async () => {
    const ids = Array.from({ length: 130 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const produse = ids.map((id) => ({ ...jacheta, id }));
    const { client, cereri } = clientFals(produse);
    const harta = await pozeleVariantelor(client, MAGAZIN, ids.map((product_id) => ({ product_id, name: "Jacheta (Galben / XL)" })));
    assert.deepEqual(cereri.map((c) => c.ids.length), [100, 30]);
    assert.equal(Object.keys(harta).length, 130);
    /* ⚠ O felie picata nu le strica pe celelalte: liniile ei raman pe prima poza, restul isi iau varianta. */
    const eroare = console.error;
    console.error = () => {};
    try {
      const { client: schiop } = clientFals(produse, { cadeLaFelia: 0 });
      const ramase = await pozeleVariantelor(schiop, MAGAZIN, ids.map((product_id) => ({ product_id, name: "Jacheta (Galben / XL)" })));
      assert.equal(Object.keys(ramase).length, 30);
    } finally {
      console.error = eroare;
    }
  });
});

describe("cablarea", () => {
  const viu = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^[ \t]*\/\/.*$/gm, "");

  test("pagina comenzii cere miniaturile odata cu restul si le da ecranului", () => {
    const s = viu("src/app/(dashboard)/dashboard/orders/[orderId]/page.tsx");
    assert.match(s, /const \[\{ data: biz \}, \{ data: settings \}, miniaturi\] = await Promise\.all\(\[/);
    assert.match(s, /miniaturileProduselor\(supabase, order\.business_id, order\.items\),\s*\]\);/);
    assert.match(s, /miniaturi=\{miniaturi\}/);
  });

  test("„Produse comandate” arata poza liniei, cu pictograma doar cand poza lipseste", () => {
    const s = viu("src/components/dashboard/OrderDetailClient.tsx");
    const i = s.indexOf("Produse comandate");
    assert.notEqual(i, -1);
    const card = s.slice(i, i + 2500);
    /* ⚠ Linia INTREAGA, nu doar id-ul produsului: varianta sta in numele ei. */
    assert.match(card, /const poza = pozaLiniei\(miniaturi, item\);/);
    assert.match(card, /<MiniaturaProdus poza=\{poza\} \/>/);
    /* ⚠ Poza de catalog trece prin optimizator NUMAI din componenta ei: fisierele de personalizare
       din pagina comenzii raman `<img>` pe ruta cu sesiune (`panou-fisiere.test.ts`). */
    assert.doesNotMatch(s, /from "next\/image"/);
    const m = viu("src/components/dashboard/MiniaturaProdus.tsx");
    assert.match(m, /if \(!poza\) \{\s*return \(\s*<span className="grid h-10 w-10[^"]*">\s*<Package /);
    assert.match(m, /<Image src=\{poza\} alt="" width=\{40\} height=\{40\}/);
  });
});
