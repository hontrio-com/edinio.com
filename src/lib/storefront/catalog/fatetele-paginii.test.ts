import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  construiesteFateteDinJetoane, despartaJeton, fateteInContext, grupuriDinJetoane, indiciSelectati, jeton,
  numaraJetoaneInContext, trecefiltrele, type SelectieFatete,
} from "./facets";

/**
 * FATETELE PAGINII: garantia, si cele trei locuri care numara.
 *
 * ═══ CE S-A INTAMPLAT (04.12.2026) ═══
 *
 * Proprietarul unui magazin mare: categorie cu 17 produse, filtrul „Varianta” oferea „1.5 m (2)”,
 * iar bifat dadea „Niciun produs gasit”. Bara de filtre arata fatetele si numaratorile INTREGULUI
 * magazin pe orice pagina; cele doua produse cu „1.5 m” stateau in alta categorie.
 *
 * ═══ GARANTIA ═══
 *
 * O valoare aratata in bara cu N produse, bifata, lasa pe pagina N produse (cand fateta ei n-are
 * alta bifa) si niciodata zero. Probele de aici o verifica pe cataloage generate, cu filtrul
 * grilei din browser (`trecefiltrele`); pe functiile bazei a fost verificata la scriere, pe
 * catalogul adevarat al unui magazin mare: 640 de stari de filtre, 3.109 valori bifate una cate
 * una prin `catalog_pagina`, zero abateri.
 *
 * ═══ TREI LOCURI NUMARA ═══
 *
 * Baza (`catalog_fatete`), serverul peste produsele unei cautari si browserul la magazinele care
 * isi filtreaza catalogul acolo. Primele doua pleaca de la jetoane ca siruri, al treilea de la
 * indici in dictionar. Aici se tin la un loc ultimele doua si o numaratoare NAIVA, scrisa altfel;
 * SQL-ul nu se poate rula in probe, deci lui i se pazesc textul si conditiile, sa ramana cele ale
 * lui `catalog_pagina`.
 */

// ---------------------------------------------------------------------------
// Cataloage generate, cu samanta fixa
// ---------------------------------------------------------------------------

function generator(samanta: number): () => number {
  let a = samanta;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Produs { id: string; categorie: string; fatete: string[] }

/** Cheile si cate valori are fiecare; „s.Material” trece de patruzeci, ca vocabularul sa aiba coada. */
const CHEI: [string, number][] = [["a.Culoare", 12], ["a.Marime", 8], ["brand", 5], ["tag", 20], ["s.Material", 60]];
const CATEGORII = ["Bocanci", "Manusi", "Casti", "Veste", "Ochelari", "Franghii"];

function catalogGenerat(rng: () => number, n: number): Produs[] {
  const produse: Produs[] = [];
  for (let i = 0; i < n; i++) {
    const fatete: string[] = [];
    for (const [cheie, valori] of CHEI) {
      // Unele produse n-au cheia deloc, altele au doua valori (etichetele, marimile).
      const cate = rng() < 0.15 ? 0 : rng() < 0.25 ? 2 : 1;
      // Distributie stramba: valorile mici sunt frecvente, cele mari rare (unele raman la un produs).
      for (let k = 0; k < cate; k++) fatete.push(jeton(cheie, `v${Math.floor(rng() * rng() * valori)}`));
    }
    produse.push({ id: `p${i}`, categorie: CATEGORII[Math.floor(rng() * rng() * CATEGORII.length)], fatete });
  }
  return produse;
}

const cheia = (j: string) => despartaJeton(j).cheie;

/** Numaratoarea NAIVA: produsele care poarta jetonul si trec de bifele CELORLALTE chei. */
function naiv(produse: Produs[], selectie: SelectieFatete, vocabular: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const j of vocabular) {
    let n = 0;
    for (const p of produse) {
      if (!p.fatete.includes(j)) continue;
      const trece = Object.entries(selectie).every(([k, valori]) =>
        k === cheia(j) || valori.some((v) => p.fatete.includes(jeton(k, v))));
      if (trece) n += 1;
    }
    if (n > 0) out.set(j, n);
  }
  return out;
}

function selectieLaIntamplare(rng: () => number, vocabular: string[]): SelectieFatete {
  const selectie: SelectieFatete = {};
  const cate = [0, 1, 1, 2, 2, 3][Math.floor(rng() * 6)];
  for (let i = 0; i < cate; i++) {
    const { cheie, valoare } = despartaJeton(vocabular[Math.floor(rng() * vocabular.length)]);
    selectie[cheie] = [...new Set([...(selectie[cheie] ?? []), valoare])];
  }
  return selectie;
}

/** O stare a paginii: catalogul, contextul (o categorie sau toate) si bifele. */
function* stari(cate: number, samanta: number) {
  const rng = generator(samanta);
  for (let s = 0; s < cate; s++) {
    const catalog = catalogGenerat(rng, 60 + Math.floor(rng() * 340));
    const index = construiesteFateteDinJetoane(catalog.map((p) => ({ id: p.id, fatete: p.fatete })));
    if (index.jetoane.length === 0) continue;
    const categorie = rng() < 0.7 ? CATEGORII[Math.floor(rng() * CATEGORII.length)] : null;
    const context = categorie ? catalog.filter((p) => p.categorie === categorie) : catalog;
    yield { catalog, index, context, selectie: selectieLaIntamplare(rng, index.jetoane) };
  }
}

const caObiect = <T,>(m: Map<T, number>, nume: (j: T) => string) =>
  Object.fromEntries([...m].filter(([, n]) => n > 0).map(([j, n]) => [nume(j), n]).sort(([a], [b]) => (a < b ? -1 : 1)));

// ---------------------------------------------------------------------------
// Garantia si cele doua drumuri din Node
// ---------------------------------------------------------------------------

test("⚠ numaratoarea din context e cea naiva, pe siruri (server) si pe indici (browser)", () => {
  let verificate = 0;
  for (const { index, context, selectie } of stari(120, 20261204)) {
    const asteptat = caObiect(naiv(context, selectie, index.jetoane), (j) => j);

    // Serverul: jetoane ca siruri, grupurile asa cum pleaca spre baza.
    const grupuri = Object.entries(selectie).map(([k, valori]) => valori.map((v) => jeton(k, v)));
    const peSiruri = numaraJetoaneInContext(context.map((p) => p.fatete), grupuriDinJetoane(grupuri), cheia);
    const inVocabular = new Map([...peSiruri].filter(([j]) => index.jetoane.includes(j)));
    assert.deepEqual(caObiect(inVocabular, (j) => j), asteptat);

    // Browserul: indici in dictionar, grupurile din `indiciSelectati`.
    const cheiaLoc = index.jetoane.map(cheia);
    const peIndici = numaraJetoaneInContext(
      context.map((p) => index.perProdus.get(p.id)),
      [...indiciSelectati(selectie, index.jetoane)].map(([k, locuri]) => ({ cheie: k, jetoane: locuri })),
      (loc) => cheiaLoc[loc],
    );
    assert.deepEqual(caObiect(peIndici, (loc) => index.jetoane[loc]), asteptat);
    verificate += 1;
  }
  assert.ok(verificate >= 100, `prea putine stari verificate: ${verificate}`);
});

test("⚠ GARANTIA: o valoare aratata cu N produse, bifata, lasa pe pagina N produse si niciodata zero", () => {
  let valori = 0;
  let cuCoada = 0;
  for (const { index, context, selectie } of stari(120, 4122026)) {
    const cheiaLoc = index.jetoane.map(cheia);
    const locuri = indiciSelectati(selectie, index.jetoane);
    const numar = numaraJetoaneInContext(
      context.map((p) => index.perProdus.get(p.id)),
      [...locuri].map(([k, set]) => ({ cheie: k, jetoane: set })),
      (loc) => cheiaLoc[loc],
    );
    const aratate = fateteInContext(index.fatete, index.jetoane, (_j, loc) => numar.get(loc) ?? 0, selectie);
    const acum = context.filter((p) => trecefiltrele(index.perProdus.get(p.id), locuri)).length;

    for (const f of aratate) {
      assert.ok(f.valori.length <= 40 + (selectie[f.cheie]?.length ?? 0), "cel mult patruzeci, plus cele bifate");
      const aleMagazinului = new Set(index.fatete.find((x) => x.cheie === f.cheie)?.valori.map((v) => v.valoare));
      for (const v of f.valori) {
        const bifate = selectie[f.cheie] ?? [];
        if (bifate.includes(v.valoare)) continue;
        if (!aleMagazinului.has(v.valoare)) cuCoada += 1;
        const cuEa = indiciSelectati({ ...selectie, [f.cheie]: [...bifate, v.valoare] }, index.jetoane);
        const ramase = context.filter((p) => trecefiltrele(index.perProdus.get(p.id), cuEa)).length;
        assert.ok(v.cate > 0 && ramase > 0, `„${f.cheie}=${v.valoare}” arata ${v.cate} si lasa ${ramase}`);
        // Fara alta bifa in fateta ei, numarul de langa valoare E numarul de produse ramase.
        if (bifate.length === 0) assert.equal(ramase, v.cate, `„${f.cheie}=${v.valoare}”`);
        // Cu alta bifa, valorile se aduna: raman cel putin cate erau, si cel putin cate arata ea.
        else assert.ok(ramase >= acum && ramase >= v.cate);
        valori += 1;
      }
    }
  }
  assert.ok(valori > 2000, `prea putine valori verificate: ${valori}`);
  // Proba atinge si valori din afara celor aratate pe tot magazinul (coada vocabularului).
  assert.ok(cuCoada > 0, "nicio valoare din coada vocabularului n-a ajuns in vreo bara");
});

test("⚠ pagina intregului magazin, fara niciun filtru, arata exact fatetele magazinului", () => {
  /*
   * Leaga regula paginii de politica magazinului: aceleasi praguri, aceeasi ordine, acelasi plafon.
   * De asta pe palierul server pagina nefiltrata nici nu mai intreaba baza (`eTotMagazinul`).
   */
  let verificate = 0;
  for (const { catalog, index } of stari(60, 777)) {
    const numar = numaraJetoaneInContext(catalog.map((p) => p.fatete), [], cheia);
    assert.deepEqual(fateteInContext(index.fatete, index.jetoane, (j) => numar.get(j) ?? 0, {}), index.fatete);
    verificate += 1;
  }
  assert.ok(verificate >= 50);
});

test("⚠ cazul raportat: valoarea altei categorii nu se mai ofera, iar ce se ofera chiar exista", () => {
  const f = (categorie: string, n: number, perechi: [string, string][]) =>
    Array.from({ length: n }, (_, i) => ({ id: `${categorie}-${perechi.map((p) => p[1]).join("-")}-${i}`, categorie, fatete: perechi.map(([k, v]) => jeton(k, v)) }));
  const catalog: Produs[] = [
    // Cele doua produse cu „1.5 m” stau in „Lucru la inaltime”.
    ...f("Lucru la inaltime", 2, [["a.Varianta", "1.5 m"], ["brand", "Portwest"]]),
    ...f("Lucru la inaltime", 2, [["a.Varianta", "2 m"], ["brand", "Portwest"]]),
    ...f("Echipamente tehnice", 13, [["brand", "Renania"]]),
    ...f("Echipamente tehnice", 3, [["brand", "Portwest"]]),
    ...f("Echipamente tehnice", 1, [["brand", "Draeger"]]),
    ...f("Bocanci", 40, [["brand", "Portwest"], ["a.Marime", "XL"]]),
    ...f("Bocanci", 2, [["brand", "Draeger"], ["a.Marime", "L"]]),
  ];
  const index = construiesteFateteDinJetoane(catalog.map((p) => ({ id: p.id, fatete: p.fatete })));
  // In magazinul intreg „Varianta” e fateta, cu „1.5 m (2)”: exact ce vedea vizitatorul pe ORICE pagina.
  assert.deepEqual(index.fatete.find((x) => x.cheie === "a.Varianta")?.valori, [{ valoare: "1.5 m", cate: 2 }, { valoare: "2 m", cate: 2 }]);

  const context = catalog.filter((p) => p.categorie === "Echipamente tehnice");
  assert.equal(context.length, 17);
  const numar = numaraJetoaneInContext(context.map((p) => p.fatete), [], cheia);
  const aratate = fateteInContext(index.fatete, index.jetoane, (j) => numar.get(j) ?? 0, {});
  // Pe pagina categoriei raman numai brandurile ei, cu numerele ei.
  assert.deepEqual(aratate.map((x) => [x.cheie, x.valori.map((v) => `${v.valoare} (${v.cate})`)]),
    [["brand", ["Renania (13)", "Portwest (3)", "Draeger (1)"]]]);
});

// ---------------------------------------------------------------------------
// Paza functiei din baza si a legaturilor din pagina
// ---------------------------------------------------------------------------

const sursa = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n");
const faraSpatii = (s: string) => s.replace(/\s+/g, " ").trim();

/** Corpul unei functii din schema de referinta, de la `CREATE` pana la `$function$` de inchidere. */
function dinSchemaDeReferinta(nume: string): string {
  const baza = sursa("migrations/000-schema-baseline.sql");
  const start = baza.indexOf(`CREATE OR REPLACE FUNCTION public.${nume}(`);
  assert.ok(start >= 0, `${nume} lipseste din schema de referinta`);
  const deschidere = baza.indexOf("$function$", start);
  return baza.slice(start, baza.indexOf("$function$", deschidere + 10));
}

const MIGRATIE = "migrations/2027-02-22-fatetele-paginii.sql";

test("⚠ catalog_fatete numara pe EXACT conditiile lui catalog_pagina", () => {
  /*
   * O bara care numara dupa alta regula decat grila e chiar defectul reparat aici. SQL-ul nu se
   * poate rula in probe, deci se compara textul: fiecare conditie de vizibilitate si de filtrare a
   * lui `catalog_pagina`, rescrisa cu numele din `catalog_fatete`, trebuie sa fie in ea, si invers.
   */
  const pagina = dinSchemaDeReferinta("catalog_pagina");
  const fatete = dinSchemaDeReferinta("catalog_fatete");

  // Conditiile lui `catalog_pagina`, de la `vizibile` pana la grupurile de fatete.
  const dePeRanduri = (text: string) => text.split("\n").map((l) => l.trim()).filter((l) => /^(where|and) /.test(l))
    .map((l) => faraSpatii(l.replace(/^(where|and) /, "")));
  const alePaginii = dePeRanduri(pagina.slice(pagina.indexOf("with vizibile as"), pagina.indexOf("jsonb_array_length(v_grupuri) = 0")))
    // `where c.business_id = p_business` si `and (` care deschide conditia grupurilor nu sunt filtre.
    .filter((c) => c !== "c.business_id = p_business" && c !== "(")
    .map((c) => c.replace(/\bv_fara_img\b/g, "f.fara_img").replace(/\bv_fara_stoc\b/g, "f.fara_stoc")
      .replace(/\bv_(ascunse|categorii|pmin|pmax|reduceri|stoc)\b/g, "f.$1").replace(/\bv\./g, "c."));
  assert.equal(alePaginii.length, 8, `catalog_pagina are alt numar de conditii decat cele cunoscute: ${alePaginii.join(" | ")}`);

  const cteBaza = fatete.slice(fatete.indexOf("baza as materialized"), fatete.indexOf("cu_prefix as materialized"));
  const aleFatetelor = dePeRanduri(cteBaza)
    // Magazinul si regula grupurilor picate sunt ale ei; restul trebuie sa fie ale paginii.
    .filter((c) => c !== "c.business_id = p_business" && !c.startsWith("(p.picate is null"));
  assert.deepEqual([...aleFatetelor].sort(), [...alePaginii].sort());

  // Aceeasi citire a obiectului de filtre: aceleasi chei, aceleasi conversii.
  for (const citire of [
    "jsonb_typeof(p_filtre->'categorii') = 'array'",
    "(select array_agg(x #>> '{}') from jsonb_array_elements(p_filtre->'categorii') x)",
    "public.categorii_ascunse(p_business)",
    "nullif(p_filtre->>'pretMin', '')::numeric",
    "nullif(p_filtre->>'pretMax', '')::numeric",
    "coalesce((p_filtre->>'reduceri')::boolean, false)",
    "coalesce((p_filtre->>'stoc')::boolean, false)",
    "coalesce((p_filtre->>'faraImagini')::boolean, false)",
    "coalesce((p_filtre->>'faraStocAscuns')::boolean, false)",
    "jsonb_typeof(p_filtre->'fatete') = 'array'",
  ]) {
    assert.ok(faraSpatii(pagina).includes(citire), `catalog_pagina nu mai citeste: ${citire}`);
    assert.ok(faraSpatii(fatete).includes(citire), `catalog_fatete nu citeste: ${citire}`);
  }
});

test("⚠ catalog_fatete: o fateta nu-si numara bifele, vocabularul vine din rezumat, perechea dubla se numara o data", () => {
  const f = faraSpatii(dinSchemaDeReferinta("catalog_fatete"));
  // Grupurile pe care produsul NU le are; cu doua sau mai multe, produsul iese.
  assert.ok(f.includes("select array_agg(g.idx) as picate from grupuri g where not (c.fatete && g.jetoane)"));
  assert.ok(f.includes("(p.picate is null or cardinality(p.picate) = 1)"));
  // Cu unul singur, conteaza numai la jetoanele cheii acelui grup (cheia = pana la separator).
  assert.ok(f.includes("split_part(g.jetoane[1], chr(1), 1) || chr(1)"));
  assert.ok(f.includes("(b.prefix is null or starts_with(t.j, b.prefix))"));
  // Un grup gol nu e un grup, ca in `grupuriDinJetoane`.
  assert.ok(f.includes("jsonb_typeof(g.val) = 'array' and jsonb_array_length(g.val) > 0"));
  // Vocabularul: jetoanele rezumatului, pe ACELEASI comutatoare.
  assert.ok(f.includes("r.fatete->'jetoane'"));
  assert.ok(f.includes("r.business_id = p_business and r.fara_imagini = f.fara_img and r.fara_stoc_ascuns = f.fara_stoc"));
  assert.ok(f.includes("jsonb_exists((select v.o from vocabular v), t.j)"));
  // Pe produs, o pereche se numara o data (ca `new Set` din `numaraJetoaneInContext`).
  assert.ok(f.includes("select distinct b.product_id, t.j"));
});

test("⚠ catalog_fatete e numai a serverului, iar schema de referinta o are ca in migratie", () => {
  const m = sursa(MIGRATIE);
  assert.match(m, /revoke all on function public\.catalog_fatete\(uuid, jsonb\) from public, anon, authenticated;/);
  assert.match(m, /grant execute on function public\.catalog_fatete\(uuid, jsonb\) to service_role;/);
  const dinMigratie = m.slice(m.indexOf("create or replace function public.catalog_fatete"));
  assert.doesNotMatch(dinMigratie, /security\s+definer/i);
  assert.match(dinMigratie, /set search_path to ''/);

  // Corpul din schema de referinta e cel din migratie, litera cu litera.
  const corpMigratie = dinMigratie.slice(dinMigratie.indexOf("$$") + 2, dinMigratie.lastIndexOf("$$;"));
  const referinta = dinSchemaDeReferinta("catalog_fatete");
  assert.equal(referinta.slice(referinta.indexOf("$function$") + 10), corpMigratie);
  assert.doesNotMatch(referinta, /SECURITY DEFINER/);

  // Drepturile din schema de referinta: doar `service_role`.
  const baza = sursa("migrations/000-schema-baseline.sql");
  const drepturi = baza.split("\n").filter((l) => l.includes("function public.catalog_fatete("));
  assert.deepEqual(drepturi.map((l) => l.replace(/\(p_business uuid, p_filtre jsonb\)/, "()")).sort(), [
    "grant execute on function public.catalog_fatete() to service_role;",
    "revoke execute on function public.catalog_fatete() from public;",
  ]);
});

test("⚠ pagina de catalog isi numara bara pe ACELASI obiect de filtre ca grila", () => {
  const p = sursa("src/lib/storefront/catalog/pagina-magazin.tsx");
  // Adresa se valideaza cu vocabularul intreg, nu doar cu lista aratata pe tot magazinul.
  assert.match(p, /filtre = citesteFiltreDinAdresa\(sp, fateteMagazin, vocabular\);/);
  assert.match(p, /filtre = citesteFiltreDinAdresa\(sp, fateteDePagina, jetoaneDePagina\);/);
  // Numaratoarea primeste chiar `filtreRpc`, si pleaca odata cu pagina.
  assert.match(p, /fatete: fateteMagazin, vocabular, selectie: filtre\.fatete, filtre: filtreRpc,/);
  assert.match(p, /await Promise\.all\(\[\s*proiectieDb\(\)\.rpc\("catalog_pagina", \{[\s\S]{0,260}?\}\),\s*fatetelePaginii\(cerereFatete\),\s*\]\)/);
  // La cautare: produsele gasite, si a doua intrebare fara bife.
  assert.match(p, /cautareaFaraBife\(\{ businessId: business\.id, slug: business\.slug, q: filtre\.cautare, filtre: filtreRpc \}\)/);
  assert.match(p, /gasite: gasita\.jetoaneGasite,\s*gasiteFaraBife: faraBife\?\.jetoaneGasite \?\? null,/);
  // Ce ajunge in bara e numaratoarea paginii, numai cand palierul server chiar a raspuns.
  assert.match(p, /reusitPeServer = true;\s*fateteDePagina = fateteInContextulPaginii;/);
  // Pe palierul server nu mai pleaca in browser nici dictionarul, nici indicii produselor.
  assert.match(p, /products = \(pag\?\.randuri \?\? \[\]\)\.map\(dinProiectie\);/);
  assert.match(p, /jetoaneDePagina = \[\];\s*(\/\/[^\n]*\n\s*)*cheiFateteMagazin = fateteMagazin\.map\(\(f\) => f\.cheie\);/);

  const c = sursa("src/lib/storefront/catalog/fatete-context.ts");
  // Aceeasi functie, acelasi obiect, nimic adaugat pe drum.
  assert.match(c, /rpc\("catalog_fatete", \{\s*p_business: c\.businessId,\s*p_filtre: c\.filtre,\s*\}\)/);
  // A doua intrebare a cautarii scoate DOAR grupurile de fatete.
  assert.match(c, /filtre: \{ \.\.\.c\.filtre, fatete: \[\] \},/);
});

test("⚠ browserul arata bara paginii, iar rezumatul scrie vocabularul intreg", () => {
  const r = sursa("src/components/ministore/MiniStoreRenderer.tsx");
  assert.match(r, /facets: facetsAratate,\s*fatete: fateteAratate,/);
  // Bara se numara pe contextul din care se taie si grila, cu aceeasi regula a pastilelor.
  assert.match(r, /const list = produseInContext\.filter\(\s*\(p\) => treceOptiunile\(p, activeOpts\) && trecefiltrele\(p\.f, selectieIndici\),\s*\);/);
  assert.match(r, /produseInContext\.filter\(\(p\) => treceOptiunile\(p, activeOpts\)\)/);
  assert.match(r, /if \(peServer \|\| fatete\.length === 0\) return fatete;/);
  // Cheile catalogului din adresa raman ale magazinului, nu ale paginii.
  assert.match(r, /new Set\(cheiFatete \?\? fatete\.map\(\(f\) => f\.cheie\)\)/);

  const z = sursa("src/lib/storefront/catalog/rezumat.ts");
  assert.match(z, /fatete: \{ jetoane: index\.jetoane, fatete: index\.fatete \},/);
});
