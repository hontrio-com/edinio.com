import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { cheiaPozeiDeVarianta } from "@/lib/orders/poza-variantei";
import { liniileDeMarfa, miniaturiCuVariante } from "./poze-variante";

/*
 * Poza variantei cumparate, in contul cumparatorului (03.12.2026).
 *
 * Functiile din baza (`cont_comanda_mea`, `cont_comenzile_mele`) dau fiecarei linii prima poza a
 * produsului; regula din panou (`lib/orders/poza-variantei.ts`) se aplica peste raspunsul lor, ca
 * omul sa vada in cont culoarea pe care a cumparat-o. Baza ramane rezerva.
 */

const JACHETA = "0b7a6f52-3c1d-4e8f-9a2b-1c3d5e7f9a0b";
const galben = { product_id: JACHETA, name: "Jacheta (Galben / XL)", quantity: 1 };
const portocaliu = { product_id: JACHETA, name: "Jacheta (Portocaliu / XL)", quantity: 2 };
const ambalaj = { product_id: "extra_ambalaj", name: "Ambalaj (cadou)", quantity: 1 };
const HARTA = { [cheiaPozeiDeVarianta(JACHETA, galben)]: "/galben.webp" };

describe("liniile din care baza face miniaturile", () => {
  test("⚠ aceleasi ca in `cont_comenzile_mele`: toate liniile, fara extraoptiuni, primele cate se cer", () => {
    assert.deepEqual(liniileDeMarfa([ambalaj, galben, portocaliu, galben], 2), [galben, portocaliu]);
    assert.deepEqual(liniileDeMarfa([galben, ambalaj, portocaliu], 4), [galben, portocaliu]);
    /* O linie care nu e obiect ocupa si ea un loc, ca in baza: altfel miniaturile s-ar decala. */
    assert.deepEqual(liniileDeMarfa([null, galben], 4), [null, galben]);
    for (const items of [null, undefined, "x", {}]) assert.deepEqual(liniileDeMarfa(items, 4), []);
    assert.deepEqual(liniileDeMarfa([galben], 0), []);
    /* Regula din baza, cuvant cu cuvant: aceeasi cernere si aceeasi limita. */
    const baza = readFileSync("migrations/000-schema-baseline.sql", "utf8");
    const f = baza.slice(baza.indexOf("FUNCTION public.cont_comenzile_mele("));
    assert.match(f, /jsonb_build_object\('nume', y\.li->>'name', 'imagine', y\.imagine\) order by y\.ord\)[\s\S]{0,900}?where not \(coalesce\(z\.li->>'product_id', ''\) like 'extra\\_%'\)\s*order by z\.ord\s*limit 4/);
  });
});

describe("miniaturile cu poza variantei", () => {
  const dinBaza = [{ nume: "Jacheta (Galben / XL)", imagine: "/portocaliu.webp" }, { nume: "Jacheta (Portocaliu / XL)", imagine: "/portocaliu.webp" }];

  test("⚠⚠ linia cu varianta isi ia poza ei; celelalte raman cum le-a dat baza", () => {
    assert.deepEqual(miniaturiCuVariante(dinBaza, [ambalaj, galben, portocaliu], HARTA), [
      { nume: "Jacheta (Galben / XL)", imagine: "/galben.webp" },
      { nume: "Jacheta (Portocaliu / XL)", imagine: "/portocaliu.webp" },
    ]);
  });

  test("⚠ miniatura se leaga de linie prin loc si se verifica prin nume: nepotrivita, ramane a bazei", () => {
    /* Comanda editata intre cele doua citiri: pe locul intai sta acum alta linie. */
    assert.deepEqual(miniaturiCuVariante(dinBaza, [portocaliu, galben], HARTA), dinBaza);
    /* Liniile nu s-au putut citi deloc. */
    assert.deepEqual(miniaturiCuVariante(dinBaza, null, HARTA), dinBaza);
    assert.deepEqual(miniaturiCuVariante(dinBaza, [galben], {}), dinBaza);
    /* Numele din raspunsul bazei e curatat de spatii; al liniei, la fel. */
    assert.equal(miniaturiCuVariante([{ nume: "Jacheta (Galben / XL)", imagine: null }], [{ ...galben, name: " Jacheta (Galben / XL) " }], { [cheiaPozeiDeVarianta(JACHETA, { name: " Jacheta (Galben / XL) " })]: "/galben.webp" })[0].imagine, "/galben.webp");
  });
});

describe("cablarea", () => {
  const viu = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

  test("cele trei pagini cu miniaturi trec raspunsul bazei prin regula variantelor", () => {
    assert.match(viu("src/app/(public)/[slug]/cont/comenzi/[id]/page.tsx"), /comandaMea\(pag\.magazin\.id, pag\.sesiune\.contId, id\)\.then\(\(c\) => comandaCuPozeleVariantelor\(pag\.magazin\.id, c\)\),/);
    for (const pagina of ["src/app/(public)/[slug]/cont/comenzi/page.tsx", "src/app/(public)/[slug]/cont/page.tsx"]) {
      assert.match(viu(pagina), /comenzileMele\([^;]*?\)\s*\.then\(async \(r\) => \(\{ \.\.\.r, comenzi: await comenzileCuPozeleVariantelor\(pag\.magazin\.id, r\.comenzi\) \}\)\),/, pagina);
    }
  });

  test("⚠ citirile sunt legate de magazin si nu pot darama pagina contului", () => {
    const s = viu("src/lib/cont/poze-variante.ts");
    assert.match(s, /admin\.from\("orders"\)\.select\("id, items"\)\.eq\("business_id", businessId\)\.in\("id", ids\.slice\(i, i \+ PE_CERERE\)\)/);
    assert.match(s, /if \(error\) return comenzi;/);
    assert.equal((s.match(/\} catch \(e\) \{/g) ?? []).length, 2, "fiecare dintre cele doua drumuri isi prinde caderea");
    /* Descarcarea documentelor si emailul cu datele contului nu cer poze: `comenzi.ts` ramane fara ele. */
    assert.doesNotMatch(viu("src/lib/cont/comenzi.ts"), /pozeleVariantelor|poze-variante/);
  });
});
