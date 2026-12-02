import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FILTRE_PRODUSE_GOALE } from "@/lib/dashboard/produse-filtre";
import {
  aplicaSchimbarea, COLOANE_PRODUS, FILE_PRODUSE, produsDinRand, STARI_PRODUS, stareaLimitei, stoculDinRand,
  type ProdusLista, type StareLista,
} from "./date";

/*
  Pagina de Produse in asezarea „Registru” (02.12.2026): forma unui produs, ce se intampla cu
  lista cand omul schimba ceva pe produsele alese, in clipa dintre apasare si raspunsul serverului,
  si legaturile paginii cu baza.

  Ce pazesc probele: numarul de pe o fila e numarul produselor din lista ei, si atunci cand lista
  abia s-a schimbat pe ecran (proprietarul a prins exact asta la prototipul Comenzilor: „De ce in
  dreptul la Rambursate apare 14 dar daca dau pe el apare Nicio comanda?").
*/

/* ── Forma unui produs ────────────────────────────────────────────────────── */

const RAND = {
  id: "p1", name: " Veioză Opal ", sku: "CL-VEI-060", price: "279.00", compare_at_price: 329, images: ["", "https://poze.exemplu.ro/veioza.jpg"],
  category: "Veioze și lampadare", is_active: true, is_featured: true, track_inventory: true, stock_quantity: 15, brand: "Casa Lumen",
};

test("un rand din baza ajunge produs: prima poza folosibila, pretul vechi doar cand e mai mare, stocul in cuvinte", () => {
  assert.deepEqual(produsDinRand(RAND), {
    id: "p1", nume: "Veioză Opal", sku: "CL-VEI-060", brand: "Casa Lumen", categorie: "Veioze și lampadare",
    poza: "https://poze.exemplu.ro/veioza.jpg", pret: 279, pretVechi: 329, activ: true, recomandat: true, stoc: { fel: "in", bucati: 15 },
  });
  /* Un pret „vechi” sub cel de acum, ori egal cu el, nu se taie: ar arata o scumpire drept reducere. */
  assert.equal(produsDinRand({ ...RAND, compare_at_price: 279 }).pretVechi, null);
  assert.equal(produsDinRand({ ...RAND, compare_at_price: 199 }).pretVechi, null);
});

test("lipsurile nu strica nimic: fara nume, fara poze, fara SKU, fara brand, fara categorie", () => {
  const p = produsDinRand({ id: "p2", name: "  ", price: null, images: "nu e o lista", is_active: null, is_featured: null });
  assert.deepEqual(p, {
    id: "p2", nume: "Produs fără nume", sku: null, brand: null, categorie: null, poza: null, pret: 0, pretVechi: null,
    activ: false, recomandat: false, stoc: { fel: "nelimitat", bucati: null },
  });
  /* Sirul gol nu e o valoare: un import vechi putea scrie `""` in loc de nimic. */
  assert.equal(produsDinRand({ ...RAND, category: "", brand: " ", sku: "" }).categorie, null);
  assert.equal(produsDinRand({ ...RAND, brand: " " }).brand, null);
});

test("⚠ „epuizat” inseamna la rand exact ce inseamna la filtrul din SQL", () => {
  /* Tine socoteala stocului SI a ajuns la zero; `stock_quantity` gol inseamna zero. */
  assert.deepEqual(stoculDinRand({ track_inventory: true, stock_quantity: 0 }), { fel: "epuizat", bucati: 0 });
  assert.deepEqual(stoculDinRand({ track_inventory: true, stock_quantity: null }), { fel: "epuizat", bucati: 0 });
  assert.deepEqual(stoculDinRand({ track_inventory: true, stock_quantity: -2 }), { fel: "epuizat", bucati: -2 });
  assert.deepEqual(stoculDinRand({ track_inventory: true, stock_quantity: 3 }), { fel: "in", bucati: 3 });
  /* Un produs care nu tine socoteala stocului nu e niciodata epuizat, oricat de gol ar fi. */
  assert.deepEqual(stoculDinRand({ track_inventory: false, stock_quantity: 0 }), { fel: "nelimitat", bucati: null });
  assert.deepEqual(stoculDinRand({ track_inventory: null, stock_quantity: 0 }), { fel: "nelimitat", bucati: null });

  /* Aceeasi regula scrisa in SQL, in doua locuri care trebuie sa spuna acelasi lucru: filtrul si numarul din antet. */
  const regula = '.eq("track_inventory", true).or("stock_quantity.lte.0,stock_quantity.is.null")';
  assert.ok(FILTRE.includes(regula), "filtrul „Epuizate” si-a schimbat regula");
  assert.ok(PAGINA.includes(regula), "numarul de produse epuizate nu mai foloseste regula filtrului");
});

test("filele sunt „Toate” si cele doua stari, fiecare cu nume", () => {
  assert.deepEqual(FILE_PRODUSE.map((f) => f.cheie), ["all", "active", "inactive"]);
  assert.equal(STARI_PRODUS.active.eticheta, "Activ");
  assert.equal(STARI_PRODUS.inactive.eticheta, "Inactiv");
  /* Lista citeste exact coloanele pe care le aduce pagina; brandul vine singur din `page_sections`. */
  for (const coloana of ["id", "name", "sku", "price", "compare_at_price", "images", "category", "is_active", "is_featured", "track_inventory", "stock_quantity"]) {
    assert.ok(COLOANE_PRODUS.split(", ").includes(coloana), coloana);
  }
  assert.ok(COLOANE_PRODUS.includes("brand:page_sections->google->>brand"));
  assert.equal(/(^|, )page_sections(,|$)/.test(COLOANE_PRODUS), false, "`page_sections` intreg are zeci de kB pe rand");
});

/* ── Lista, intre apasare si raspunsul serverului ─────────────────────────── */

const produs = (id: string, schimbari: Partial<ProdusLista> = {}): ProdusLista => ({
  id, nume: `Produs ${id}`, sku: null, brand: null, categorie: null, poza: null, pret: 10, pretVechi: null,
  activ: true, recomandat: false, stoc: { fel: "nelimitat", bucati: null }, ...schimbari,
});

const LISTA: StareLista = {
  produse: [produs("a"), produs("b"), produs("c", { activ: false })],
  numarari: { active: 78, inactive: 4, epuizate: 3 },
  total: 82,
  totalFiltru: 82,
};

test("⚠ dezactivate din „Toate”: randurile isi schimba starea si se muta numerele de pe file", () => {
  const dupa = aplicaSchimbarea(LISTA, { fel: "activ", iduri: ["a", "b"], valoare: false }, "all");
  assert.deepEqual(dupa.produse.map((p) => [p.id, p.activ]), [["a", false], ["b", false], ["c", false]]);
  assert.deepEqual(dupa.numarari, { active: 76, inactive: 6, epuizate: 3 });
  assert.equal(dupa.total, 82);
  assert.equal(dupa.totalFiltru, 82);
});

test("⚠ dezactivate din fila „Active”: produsele pleaca din lista, iar fila scade odata cu ele", () => {
  const peFila = { ...LISTA, produse: [produs("a"), produs("b")], totalFiltru: 78 };
  const dupa = aplicaSchimbarea(peFila, { fel: "activ", iduri: ["a"], valoare: false }, "active");
  assert.deepEqual(dupa.produse.map((p) => p.id), ["b"]);
  assert.deepEqual(dupa.numarari, { active: 77, inactive: 5, epuizate: 3 });
  assert.equal(dupa.totalFiltru, 77);
  /* La fel in oglinda: activat din fila „Inactive”. */
  const inactive = { ...LISTA, produse: [produs("c", { activ: false })], totalFiltru: 4 };
  const activat = aplicaSchimbarea(inactive, { fel: "activ", iduri: ["c"], valoare: true }, "inactive");
  assert.deepEqual(activat.produse, []);
  assert.deepEqual(activat.numarari, { active: 79, inactive: 3, epuizate: 3 });
  assert.equal(activat.totalFiltru, 3);
});

test("⚠ un produs deja in starea ceruta nu misca niciun numar", () => {
  /* Trei alese, dintre care unul e deja inactiv: se muta doua, nu trei. */
  const dupa = aplicaSchimbarea(LISTA, { fel: "activ", iduri: ["a", "b", "c"], valoare: false }, "all");
  assert.deepEqual(dupa.numarari, { active: 76, inactive: 6, epuizate: 3 });
  /* Toate deja in starea ceruta: lista ramane CHIAR aceeasi. */
  assert.equal(aplicaSchimbarea(LISTA, { fel: "activ", iduri: ["c"], valoare: false }, "all"), LISTA);
});

test("un produs care nu e pe pagina nu schimba nimic, iar numerele nu coboara sub zero", () => {
  assert.equal(aplicaSchimbarea(LISTA, { fel: "activ", iduri: ["nu-e-aici"], valoare: false }, "all"), LISTA);
  const stramt = { ...LISTA, numarari: { active: 1, inactive: 0, epuizate: 0 }, totalFiltru: 1 };
  const dupa = aplicaSchimbarea(stramt, { fel: "activ", iduri: ["a", "b"], valoare: false }, "active");
  assert.deepEqual(dupa.numarari, { active: 0, inactive: 2, epuizate: 0 });
  assert.equal(dupa.totalFiltru, 0);
});

test("recomandarea, categoria si brandul se vad pe rand, fara sa miste vreun numar", () => {
  const recomandat = aplicaSchimbarea(LISTA, { fel: "recomandat", iduri: ["b"], valoare: true }, "all");
  assert.deepEqual(recomandat.produse.map((p) => p.recomandat), [false, true, false]);
  const mutat = aplicaSchimbarea(LISTA, { fel: "categorie", iduri: ["a", "c"], valoare: "Iluminat" }, "active");
  assert.deepEqual(mutat.produse.map((p) => p.categorie), ["Iluminat", null, "Iluminat"]);
  const faraBrand = aplicaSchimbarea({ ...LISTA, produse: [produs("a", { brand: "Armaf" })] }, { fel: "brand", iduri: ["a"], valoare: null }, "all");
  assert.equal(faraBrand.produse[0].brand, null);
  for (const dupa of [recomandat, mutat, faraBrand]) {
    assert.deepEqual(dupa.numarari, LISTA.numarari);
    assert.equal(dupa.totalFiltru, LISTA.totalFiltru);
  }
});

test("lista primita nu e schimbata: React o tine drept starea de la server", () => {
  const copie = JSON.parse(JSON.stringify(LISTA));
  aplicaSchimbarea(LISTA, { fel: "activ", iduri: ["a", "b"], valoare: false }, "active");
  aplicaSchimbarea(LISTA, { fel: "brand", iduri: ["a"], valoare: "X" }, "all");
  assert.deepEqual(JSON.parse(JSON.stringify(LISTA)), copie);
});

/* ── Limita planului ──────────────────────────────────────────────────────── */

test("limita planului: departe, aproape de la 90%, atinsa; fara limita, mereu departe", () => {
  const basic = { limita: 500, plan: "Basic" };
  assert.equal(stareaLimitei(449, basic), "departe");
  assert.equal(stareaLimitei(450, basic), "aproape");
  assert.equal(stareaLimitei(499, basic), "aproape");
  assert.equal(stareaLimitei(500, basic), "atinsa");
  assert.equal(stareaLimitei(612, basic), "atinsa");
  assert.equal(stareaLimitei(100000, null), "departe");
  /* Fara abonament: zece produse. De la al noualea se spune, la al zecelea se opreste. */
  assert.equal(stareaLimitei(8, { limita: 10, plan: null }), "departe");
  assert.equal(stareaLimitei(9, { limita: 10, plan: null }), "aproape");
  assert.equal(stareaLimitei(10, { limita: 10, plan: null }), "atinsa");
});

/* ── Sursa paginii si a listei ────────────────────────────────────────────── */

const citeste = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n");
const PAGINA = citeste("src/app/(dashboard)/dashboard/products/page.tsx");
const FILTRE = citeste("src/lib/dashboard/produse-filtre.ts");
const LISTA_SURSA = citeste("src/components/dashboard/produse/ListaProduse.tsx");
const PIESE = citeste("src/components/dashboard/produse/piese.tsx");
const LOT = citeste("src/components/dashboard/produse/lot.tsx");

test("⚠ numaratoarea si pagina primesc ACELEASI filtre, iar pagina se strange la cate exista", () => {
  /* Aceeasi functie de filtre pentru numar si pentru randuri: numarul de sub lista e al listei. */
  assert.ok(PAGINA.includes("aplicaFiltreProduse(produseleMagazinului(), filtre, categoriiBrute),"));
  assert.ok(PAGINA.includes('ordoneazaProduse(aplicaFiltreProduse(supabase.from("products").select(COLOANE_PRODUS).eq("business_id", idMagazin), filtre, categoriiBrute))'));
  /* Un `?page=` dincolo de capat ar primi 416 de la PostgREST si o lista goala, fara drum inapoi. */
  assert.ok(PAGINA.includes("const fereastra = fereastraPaginii(filtre.page, totalFiltru, PRODUSE_PE_PAGINA);"));
  assert.ok(PAGINA.includes(": ((await paginaDeLa(fereastra.deLa)).data ?? []);"));
  assert.ok(PAGINA.includes("filtre={{ ...filtre, page: fereastra.pagina }}"), "lista trebuie sa stie pagina care chiar s-a adus");
});

test("⚠ fiecare citire e legata de magazin: produsele, numerele lor, categoriile si brandurile", () => {
  assert.ok(PAGINA.includes('const produseleMagazinului = () => supabase.from("products").select("id", { count: "exact", head: true }).eq("business_id", idMagazin);'));
  const citiriDeProduse = PAGINA.split('supabase.from("products").select(').slice(1);
  assert.equal(citiriDeProduse.length, 2);
  assert.equal(citiriDeProduse.filter((b) => !b.slice(0, 90).includes('.eq("business_id", idMagazin)')).length, 0);
  assert.ok(/\.from\("categories"\)\s+\.select\("id, name, parent_id, sort_order"\)\s+\.eq\("business_id", idMagazin\)/.test(PAGINA));
  assert.ok(PAGINA.includes('supabase.rpc("produse_branduri", { p_business: idMagazin })'));
  /* Numerele magazinului se numara fara pachete, ca lista: altfel „Toate 82” ar arata 80 de produse. */
  assert.equal(PAGINA.split('produseleMagazinului().eq("is_bundle", false)').length - 1, 3);
});

test("⚠ scrierile trec prin actiunile de server, cu apelul singur in `try`", () => {
  for (const actiune of [
    "duplicateProduct(p.id, idMagazin)",
    "deleteProduct(p.id, idMagazin)",
    'bulkProductAction(idMagazin, [p.id], { kind: "active", value: valoare })',
    "bulkProductAction(idMagazin, iduri, actiune)",
  ]) {
    assert.ok(LISTA_SURSA.includes(`try {\n        res = await ${actiune};\n      } catch {`), actiune);
  }
  for (const actiune of ["bulkPublishTrendyol", "publicaSelectiaPeEmag", "publishProductsToOlx"]) {
    assert.ok(LISTA_SURSA.includes(`try {\n          res = await ${actiune}(idMagazin, iduri);\n        } catch {`), actiune);
  }
  /* Numele tranzitiei incepe cu `start`: asa o vede si proba generala a tranzitiilor. */
  assert.ok(LISTA_SURSA.includes("const [ocupat, startScriere] = useTransition();"));
  /* Piesele si bara doar CER: nicio actiune de server nu e chemata din ele. */
  for (const [nume, sursa] of [["piese", PIESE], ["lot", LOT]] as const) {
    assert.equal(sursa.includes("@/lib/actions/"), false, `${nume} cheama singur o actiune de server`);
  }
});

test("⚠ pe loc se arata doar ce se stie: nu pretul, nu stergerea, nu o selectie de pe toate paginile", () => {
  assert.ok(LISTA_SURSA.includes("if (peLoc && !toatePaginile) aplicaPeLoc(peLoc(iduri));"));
  assert.ok(LISTA_SURSA.includes('pret: (mod: ModPret, suma) => peProduseleAlese({ kind: "price", mode: mod, amount: suma }, (n) => `Preț schimbat la ${pluralRo(n, "produs", "produse")}`),'));
  assert.ok(LISTA_SURSA.includes('sterge: () => peProduseleAlese({ kind: "delete" }, (n) => pluralRo(n, "produs șters", "produse șterse")),'));
});

test("⚠ ferestrele panoului, nu casuta browserului, si nimic de prototip", () => {
  for (const [nume, sursa] of [["pagina", PAGINA], ["lista", LISTA_SURSA], ["piese", PIESE], ["lot", LOT]] as const) {
    assert.equal(/\bconfirm\(|\balert\(|\bprompt\(/.test(sursa), false, nume);
    assert.equal(/prototip|variante-/i.test(sursa), false, nume);
  }
  /* Stergerea produselor alese se confirma intr-o fereastra, cu butonul rosu care spune ce face. */
  assert.ok(LOT.includes('titlu={lot.cate === 1 ? "Ștergi produsul ales?" : `Ștergi ${pluralRo(lot.cate, "produs", "produse")}?`}'));
  assert.ok(LOT.includes("laTrimitere={() => { laInchidere(); lot.sterge(); }}"));
});

test("filtrele paginii se golesc dintr-un singur loc, iar „epuizate” din antet duce la lista lor", () => {
  assert.deepEqual(FILTRE_PRODUSE_GOALE, { q: "", categorie: "", stare: "all", stoc: "all", brand: "", page: 1 });
  assert.ok(LISTA_SURSA.includes('laEpuizate={() => mergi({ ...FILTRE_PRODUSE_GOALE, stoc: "out" })}'));
  assert.equal(LISTA_SURSA.split("mergi(FILTRE_PRODUSE_GOALE)").length - 1, 2);
});
