import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  adresaProduselor, aplicaFiltreProduse, areFiltreProduse, citesteFiltreProduse, coadaFiltrelorProduse, FARA_BRAND, FARA_CATEGORIE,
  FILTRE_PRODUSE_GOALE, subarboreUnNivel,
} from "./produse-filtre";

/*
 * Un filtru care intoarce alta multime decat scrie pe el nu da nicio eroare:
 * lista arata plauzibil si comerciantul o crede. De aia se probeaza CE se cere
 * de la baza, nu doar ca functia intoarce ceva.
 */

/** Interogare falsa: retine apelurile in loc sa vorbeasca cu baza. */
function interogareFalsa() {
  const apeluri: { metoda: string; args: unknown[] }[] = [];
  const q: Record<string, unknown> = {};
  for (const m of ["eq", "or", "in", "ilike", "lte", "gte", "not", "is"]) {
    q[m] = (...args: unknown[]) => { apeluri.push({ metoda: m, args }); return q; };
  }
  return { q, apeluri };
}

const FILTRE_GOALE = FILTRE_PRODUSE_GOALE;

const CATEGORII = [
  { id: "c1", name: "Scule", parent_id: null },
  { id: "c2", name: "Bormasini", parent_id: "c1" },
  { id: "c3", name: "Gradina", parent_id: null },
];

test("⚠⚠ „Produse fara categorie\" cere si NULL, si sirul gol", () => {
  /*
   * Masurat pe productie: 584 de produse fara categorie, toate cu `NULL`. Dar un
   * import care scrie `""` in loc de nimic le-ar fi lasat pe dinafara exact la
   * filtrul facut ca sa le gaseasca — in SQL, `category = ''` si
   * `category IS NULL` sunt lucruri diferite, iar `is.null` singur nu le prinde
   * pe amandoua.
   */
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, { ...FILTRE_GOALE, categorie: FARA_CATEGORIE }, CATEGORII);

  const or = apeluri.find((a) => a.metoda === "or");
  assert.ok(or, "trebuie sa se ceara un OR pe categorie");
  assert.equal(or.args[0], "category.is.null,category.eq.");

  /* Si NU se cere `in(category, ...)`: semnul nu e un nume de categorie. */
  assert.equal(apeluri.some((a) => a.metoda === "in"), false);
});

test("o categorie obisnuita cere categoria plus copiii ei directi", () => {
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, { ...FILTRE_GOALE, categorie: "Scule" }, CATEGORII);
  const inn = apeluri.find((a) => a.metoda === "in");
  assert.ok(inn);
  assert.equal(inn.args[0], "category");
  assert.deepEqual(inn.args[1], ["Scule", "Bormasini"]);
});

test("fara filtru de categorie nu se ingusteaza nimic pe categorie", () => {
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, FILTRE_GOALE, CATEGORII);
  assert.equal(apeluri.some((a) => a.metoda === "in"), false);
  assert.equal(apeluri.some((a) => a.metoda === "or"), false);
});

test("⚠ semnul nu se confunda cu o categorie chiar daca cineva ar numi-o asa", () => {
  /*
   * Ramura semnului se verifica INAINTEA celei obisnuite, deci un magazin care
   * si-ar numi o categorie exact asa tot ar primi produsele fara categorie —
   * ceea ce e purtarea scrisa pe eticheta optiunii. Proba fixeaza ordinea.
   */
  const cuNumeCiudat = [...CATEGORII, { id: "c9", name: FARA_CATEGORIE, parent_id: null }];
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, { ...FILTRE_GOALE, categorie: FARA_CATEGORIE }, cuNumeCiudat);
  assert.equal(apeluri.some((a) => a.metoda === "in"), false);
  assert.ok(apeluri.some((a) => a.metoda === "or" && a.args[0] === "category.is.null,category.eq."));
});

test("subarboreUnNivel ramane la UN nivel, nu recursiv", () => {
  /* Catalogul public foloseste alt ajutator, recursiv. Adus aici, filtrul din
     panou ar fi inceput sa arate alte produse decat pana acum. */
  const adanc = [...CATEGORII, { id: "c4", name: "Percutie", parent_id: "c2" }];
  assert.deepEqual(subarboreUnNivel(adanc, "Scule"), ["Scule", "Bormasini"]);
});

test("pachetele nu apar niciodata in lista de produse", () => {
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, FILTRE_GOALE, CATEGORII);
  assert.ok(apeluri.some((a) => a.metoda === "eq" && a.args[0] === "is_bundle" && a.args[1] === false));
});

/* ── Filtrele din adresa                                          (02.12.2026) ── */

test("filtrele se citesc din adresa, iar o valoare necunoscuta cade pe implicit", () => {
  assert.deepEqual(citesteFiltreProduse({}), FILTRE_PRODUSE_GOALE);
  assert.deepEqual(
    citesteFiltreProduse({ search: " veioza opal ", cat: "Iluminat", stare: "inactive", stoc: "out", brand: "Hellwerk", page: "3" }),
    { q: "veioza opal", categorie: "Iluminat", stare: "inactive", stoc: "out", brand: "Hellwerk", page: 3 },
  );
  for (const rau of ["Active", "sterse", "all;drop", ""]) assert.equal(citesteFiltreProduse({ stare: rau }).stare, "all", rau);
  for (const rau of ["In", "epuizat", ""]) assert.equal(citesteFiltreProduse({ stoc: rau }).stoc, "all", rau);
  for (const rau of ["0", "-2", "abc", ""]) assert.equal(citesteFiltreProduse({ page: rau }).page, 1, rau);
  /* O cheie data de doua ori in adresa vine ca lista: se ia prima. */
  assert.equal(citesteFiltreProduse({ cat: ["Scule", "Gradina"] }).categorie, "Scule");
});

test("⚠ adresa unei stari a filtrelor se citeste inapoi la fel, cu BRAND cu tot, iar implicitul nu se scrie", () => {
  /*
   * Erau doua copii ale scrierii in adresa (navigarea si legatura de editare), iar a doua uitase
   * brandul: cine filtrase dupa brand se intorcea din editare intr-o lista nefiltrata.
   */
  assert.equal(adresaProduselor("/dashboard/products", FILTRE_PRODUSE_GOALE), "/dashboard/products");
  const f = { q: "veioza opal", categorie: "Iluminat", stare: "active" as const, stoc: "in" as const, brand: "Casa Lumen", page: 2 };
  const adresa = adresaProduselor("/dashboard/products", f);
  assert.equal(adresa, "/dashboard/products?search=veioza+opal&cat=Iluminat&stare=active&stoc=in&brand=Casa+Lumen&page=2");
  assert.deepEqual(citesteFiltreProduse(Object.fromEntries(new URLSearchParams(adresa.split("?")[1]))), f);
  /* Semnele „fara categorie” si „fara brand” trec si ele prin adresa neschimbate. */
  const semne = { ...FILTRE_PRODUSE_GOALE, categorie: FARA_CATEGORIE, brand: FARA_BRAND };
  assert.deepEqual(citesteFiltreProduse(Object.fromEntries(new URLSearchParams(coadaFiltrelorProduse(semne)))), semne);
});

test("pagina nu e filtru: singura, nu aprinde „Șterge filtrele”", () => {
  assert.equal(areFiltreProduse(FILTRE_PRODUSE_GOALE), false);
  assert.equal(areFiltreProduse({ ...FILTRE_PRODUSE_GOALE, page: 4 }), false);
  assert.equal(areFiltreProduse({ ...FILTRE_PRODUSE_GOALE, q: "   " }), false);
  for (const unul of [{ q: "a" }, { categorie: "Scule" }, { brand: "Armaf" }, { stare: "inactive" as const }, { stoc: "out" as const }]) {
    assert.equal(areFiltreProduse({ ...FILTRE_PRODUSE_GOALE, ...unul }), true, JSON.stringify(unul));
  }
});

test("cautarea ajunge in interogare pe nume, categorie si SKU, cu semnele de filtru scoase", () => {
  const { q, apeluri } = interogareFalsa();
  aplicaFiltreProduse(q as never, { ...FILTRE_GOALE, q: "ve(i)oza, 50%" }, CATEGORII);
  const or = apeluri.find((a) => a.metoda === "or");
  assert.ok(or, "cautarea nu a ajuns in interogare");
  /* Virgula si parantezele ar rupe filtrul `or` al PostgREST; procentul scris de om se cauta ca procent. */
  assert.equal(or.args[0], String.raw`name.ilike.%ve i oza  50\%%,category.ilike.%ve i oza  50\%%,sku.ilike.%ve i oza  50\%%`);
});
