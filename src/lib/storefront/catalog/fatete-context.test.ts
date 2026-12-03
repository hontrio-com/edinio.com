import { strict as assert } from "node:assert";
import { test, before, after } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { despartaJeton, jeton, type Fateta } from "./facets";
import type { RandProiectie } from "./din-proiectie";

/*
 * ═══ BARA DE FILTRE A PAGINII, CU O BAZA DE PROBA ═══
 *
 * `fatete-context.ts` ruleaza CHIAR el, cu clientul Supabase adevarat. Singurul lucru inlocuit e
 * baza: un server HTTP local care raspunde la `rpc/catalog_fatete` si la `rpc/catalog_cauta`.
 *
 * ⚠ `catalog_fatete` de aici NU e functia din baza (SQL-ul nu se poate rula in probe): numara
 * naiv, peste un catalog mic, dupa aceeasi regula. Ce se probeaza e ce face Node cu raspunsul si
 * mai ales ce face cand raspunsul NU vine.
 *
 * ⚠ Env-ul se pune INAINTE de primul apel: clientul se face la fiecare citire din `process.env`.
 */

const B = "b0000000-0000-4000-8000-0000000000f1";
const CAZUT = "b0000000-0000-4000-8000-0000000000f2";
const STRAMB = "b0000000-0000-4000-8000-0000000000f3";

type Produs = { nume: string; categorie: string; fatete: string[] };
const J = jeton;
const PRODUSE: Produs[] = [
  { nume: "Franghie statica alba", categorie: "Lucru la inaltime", fatete: [J("a.Varianta", "1.5 m"), J("brand", "Portwest")] },
  { nume: "Franghie statica rosie", categorie: "Lucru la inaltime", fatete: [J("a.Varianta", "1.5 m"), J("brand", "Portwest")] },
  { nume: "Franghie dinamica", categorie: "Lucru la inaltime", fatete: [J("a.Varianta", "2 m"), J("brand", "Renania")] },
  { nume: "Franghie de pozitionare", categorie: "Lucru la inaltime", fatete: [J("a.Varianta", "2 m"), J("brand", "Renania")] },
  { nume: "Detector de gaz", categorie: "Echipamente tehnice", fatete: [J("brand", "Draeger"), J("a.Culoare", "Galben")] },
  { nume: "Con de semnalizare", categorie: "Echipamente tehnice", fatete: [J("brand", "Renania"), J("a.Culoare", "Rosu")] },
  { nume: "Banda de semnalizare", categorie: "Echipamente tehnice", fatete: [J("brand", "Renania"), J("a.Culoare", "Rosu")] },
  { nume: "Lanterna de casca", categorie: "Echipamente tehnice", fatete: [J("brand", "Portwest"), J("a.Culoare", "Galben")] },
];

const fateta = (cheie: string, eticheta: string, grup: Fateta["grup"], valori: [string, number][]): Fateta =>
  ({ cheie, eticheta, grup, valori: valori.map(([valoare, cate]) => ({ valoare, cate })) });
/** Fatetele magazinului intreg, cum le-ar scrie rezumatul. */
const FATETE: Fateta[] = [
  fateta("a.Varianta", "Varianta", "atribut", [["1.5 m", 2], ["2 m", 2]]),
  fateta("a.Culoare", "Culoare", "atribut", [["Galben", 2], ["Rosu", 2]]),
  fateta("brand", "Brand", "brand", [["Renania", 4], ["Portwest", 3]]),
];
// „Draeger” are un singur produs in magazin: nu e in vocabular, deci nu e filtru nicaieri.
const VOCABULAR = FATETE.flatMap((f) => f.valori.map((v) => J(f.cheie, v.valoare)));

type Rand = Record<string, unknown>;
const cheia = (j: string) => despartaJeton(j).cheie;

/** Numaratoarea naiva a bazei de proba: aceeasi regula ca `catalog_fatete`, scrisa altfel. */
function numaraNaiv(f: Rand): Record<string, number> {
  const categorii = Array.isArray(f.categorii) && f.categorii.length > 0 ? (f.categorii as string[]) : null;
  const grupuri = (Array.isArray(f.fatete) ? (f.fatete as string[][]) : []).filter((g) => g.length > 0);
  const context = PRODUSE.filter((p) => !categorii || categorii.includes(p.categorie));
  const out: Record<string, number> = {};
  for (const j of VOCABULAR) {
    const n = context.filter((p) => p.fatete.includes(j)
      && grupuri.every((g) => cheia(g[0]) === cheia(j) || g.some((x) => p.fatete.includes(x)))).length;
    if (n > 0) out[j] = n;
  }
  return out;
}

let nr = 0;
function rand(p: Produs): RandProiectie {
  nr += 1;
  return {
    product_id: `00000000-0000-4000-8000-${String(nr).padStart(12, "0")}`,
    name: p.nume, slug: null, category: p.categorie, prima_imagine: null, price: 100, compare_at_price: null,
    is_featured: false, is_bundle: false, track_inventory: false, stock_quantity: null, sort_order: 0,
    creat: "2026-01-01T00:00:00.000Z", fara_stoc: false, price_min: 100, price_max: 100, has_range: false,
    fara_oferta: false, optiuni: null, descriere_scurta: "", fatete: p.fatete, coduri: null,
  };
}
const RANDURI = PRODUSE.map(rand);

/** Candidatii cautarii: produsele care trec de grupurile cerute. Motorul din Node alege dintre ei. */
function candidati(f: Rand): RandProiectie[] {
  const grupuri = (Array.isArray(f.fatete) ? (f.fatete as string[][]) : []).filter((g) => g.length > 0);
  return RANDURI.filter((r) => grupuri.every((g) => g.some((x) => (r.fatete ?? []).includes(x))));
}

/** Fiecare cerere primita de baza de proba. */
const apeluri: { functie: string; business: string; filtre: Rand }[] = [];
/** Cand e pornit, a doua intrebare a cautarii (cea fara grupuri) raspunde „prea multi candidati”. */
let largulEPreaLarg = false;

const baza = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://baza");
  const json = (cod: number, corp: unknown) => {
    res.writeHead(cod, { "content-type": "application/json" });
    res.end(JSON.stringify(corp));
  };
  let corp = "";
  req.on("data", (bucata) => (corp += bucata));
  req.on("end", () => {
    const a = JSON.parse(corp || "{}") as Rand;
    const filtre = (a.p_filtre ?? {}) as Rand;
    if (req.method === "POST" && url.pathname === "/rest/v1/rpc/catalog_fatete") {
      apeluri.push({ functie: "catalog_fatete", business: String(a.p_business), filtre });
      if (a.p_business === CAZUT) return json(404, { code: "PGRST202", message: "Could not find the function public.catalog_fatete" });
      // Un raspuns care nu e obiect: nu are voie sa fie luat drept „niciun produs nicaieri”.
      if (a.p_business === STRAMB) return json(200, []);
      return json(200, numaraNaiv(filtre));
    }
    if (req.method === "POST" && url.pathname === "/rest/v1/rpc/catalog_cauta") {
      apeluri.push({ functie: "catalog_cauta", business: String(a.p_business), filtre });
      const faraGrupuri = Array.isArray(filtre.fatete) && filtre.fatete.length === 0;
      if (largulEPreaLarg && faraGrupuri) return json(200, { randuri: [], vocabular: 10, prea_larg: true, cuvant_scurt: false });
      return json(200, { randuri: candidati(filtre), vocabular: 10, prea_larg: false, cuvant_scurt: false });
    }
    json(404, { message: "ruta de proba necunoscuta" });
  });
});

let M: typeof import("./fatete-context");
let cautaPeServer: (typeof import("./cauta-server"))["cautaPeServer"];

before(async () => {
  await new Promise<void>((r) => baza.listen(0, "127.0.0.1", () => r()));
  const { port } = baza.address() as AddressInfo;
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-de-serviciu-de-proba";
  M = await import("./fatete-context");
  ({ cautaPeServer } = await import("./cauta-server"));
});

after(async () => {
  await new Promise<void>((r) => baza.close(() => r()));
});

const filtre = (peste: Partial<import("./fatete-context").FiltreCatalog> = {}): import("./fatete-context").FiltreCatalog => ({
  categorii: null, pretMin: "", pretMax: "", reduceri: false, stoc: false, faraImagini: false, faraStocAscuns: false,
  fatete: [], ...peste,
});
const cerere = (f: import("./fatete-context").FiltreCatalog, business = B, selectie = {}) =>
  ({ businessId: business, slug: "magazin-de-proba", fatete: FATETE, vocabular: VOCABULAR, selectie, filtre: f });
const pe = (fatete: Fateta[]) => Object.fromEntries(fatete.map((f) => [f.cheie, f.valori.map((v) => `${v.valoare} (${v.cate})`)]));

/** Ruleaza `fn` si intoarce si ce s-a scris cu `console.error` / `console.warn` intre timp. */
async function cuJurnal<T>(fn: () => Promise<T>): Promise<{ rezultat: T; erori: string[]; avertismente: string[] }> {
  const erori: string[] = [];
  const avertismente: string[] = [];
  const e = console.error, w = console.warn;
  console.error = (...a: unknown[]) => { erori.push(a.map(String).join(" ")); };
  console.warn = (...a: unknown[]) => { avertismente.push(a.map(String).join(" ")); };
  try {
    return { rezultat: await fn(), erori, avertismente };
  } finally {
    console.error = e;
    console.warn = w;
  }
}

test("pagina intregului magazin nu intreaba baza: rezumatul e chiar raspunsul", async () => {
  const de = apeluri.length;
  assert.equal(await M.fatetelePaginii(cerere(filtre())), FATETE);
  // Comutatoarele de vizibilitate nu ingusteaza nimic: rezumatul e deja al combinatiei lor.
  assert.equal(await M.fatetelePaginii(cerere(filtre({ faraImagini: true, faraStocAscuns: true }))), FATETE);
  // O lista de categorii goala si un grup gol inseamna „orice”, cum le citeste si baza.
  assert.equal(await M.fatetelePaginii(cerere(filtre({ categorii: [], fatete: [[]] }))), FATETE);
  assert.equal(apeluri.length, de, "nu trebuia sa plece nicio cerere");
});

test("fiecare filtru care ingusteaza catalogul trimite numaratoarea la baza", () => {
  assert.equal(M.eTotMagazinul(filtre()), true);
  for (const peste of [
    { categorii: ["Bocanci"] }, { pretMin: "0" }, { pretMax: "50" }, { reduceri: true }, { stoc: true },
    { fatete: [[J("brand", "Renania")]] },
  ]) {
    assert.equal(M.eTotMagazinul(filtre(peste)), false, JSON.stringify(peste));
  }
});

test("⚠ cazul raportat: pe pagina categoriei, bara arata numai ce au produsele ei", async () => {
  const de = apeluri.length;
  const f = filtre({ categorii: ["Echipamente tehnice"] });
  const aratate = await M.fatetelePaginii(cerere(f));
  // „Varianta: 1.5 m (2)” era a altei categorii: nu se mai ofera. Numerele sunt ale paginii.
  assert.deepEqual(pe(aratate), {
    "a.Culoare": ["Galben (2)", "Rosu (2)"],
    brand: ["Renania (2)", "Portwest (1)"],
  });
  // O singura cerere, cu EXACT obiectul de filtre al paginii.
  assert.deepEqual(apeluri.slice(de), [{ functie: "catalog_fatete", business: B, filtre: f }]);
});

test("⚠ cu o bifa, celelalte fatete se numara pe ea, iar fateta ei isi pastreaza valorile", async () => {
  const f = filtre({ categorii: ["Echipamente tehnice"], fatete: [[J("a.Culoare", "Rosu")]] });
  const aratate = await M.fatetelePaginii(cerere(f, B, { "a.Culoare": ["Rosu"] }));
  assert.deepEqual(pe(aratate), {
    // Culorile nu-si numara propria bifa: „Galben” se mai poate adauga.
    "a.Culoare": ["Galben (2)", "Rosu (2)"],
    // Brandurile: numai ale produselor rosii, deci a ramas unul singur; fateta cu o valoare cade.
  });
});

test("⚠ un filtru venit din adresa care n-are produse aici ramane in bara, sa poata fi scos", async () => {
  // Linkul vechi `…/echipamente-tehnice?a.Varianta=1.5 m`: grila e goala, dar bifa nu dispare.
  const f = filtre({ categorii: ["Echipamente tehnice"], fatete: [[J("a.Varianta", "1.5 m")]] });
  const aratate = await M.fatetelePaginii(cerere(f, B, { "a.Varianta": ["1.5 m"] }));
  assert.deepEqual(pe(aratate), {
    "a.Varianta": ["1.5 m (0)"],
    // Celelalte fatete se numara pe bifa: niciun produs al categoriei n-o are, deci nu ofera nimic.
  });
});

test("⚠ functia lipsa ori cazuta: raman fatetele magazinului si eroarea se scrie in jurnal", async () => {
  const { rezultat, erori } = await cuJurnal(() => M.fatetelePaginii(cerere(filtre({ categorii: ["Echipamente tehnice"] }), CAZUT)));
  assert.equal(rezultat, FATETE);
  assert.equal(erori.length, 1);
  assert.match(erori[0], /\[catalog\] catalog_fatete a esuat pentru magazin-de-proba: .*Could not find the function/);
});

test("⚠ un raspuns care nu e o numaratoare nu goleste bara", async () => {
  const { rezultat, erori } = await cuJurnal(() => M.fatetelePaginii(cerere(filtre({ categorii: ["Echipamente tehnice"] }), STRAMB)));
  assert.equal(rezultat, FATETE);
  assert.match(erori[0], /raspuns neasteptat/);
});

test("un magazin fara fatete nu intreaba nimic", async () => {
  const de = apeluri.length;
  assert.deepEqual(await M.fatetelePaginii({ ...cerere(filtre({ categorii: ["Echipamente tehnice"] })), fatete: [] }), []);
  assert.equal(apeluri.length, de);
});

// ---------------------------------------------------------------------------
// Cautarea
// ---------------------------------------------------------------------------

/** Pagina de cautare, cum o cere `pagina-magazin.tsx`. */
async function paginaCautata(q: string, f: import("./fatete-context").FiltreCatalog, selectie = {}) {
  const [gasita, faraBife] = await Promise.all([
    cautaPeServer({ businessId: B, q, filtre: f, sortare: "relevance", limit: 2, offset: 0, slug: "magazin-de-proba" }),
    M.cautareaFaraBife({ businessId: B, slug: "magazin-de-proba", q, filtre: f }),
  ]);
  assert.ok(gasita, "cautarea trebuia sa raspunda");
  return {
    gasita, faraBife,
    aratate: M.fateteleCautarii({
      fatete: FATETE, vocabular: VOCABULAR, selectie, grupuri: f.fatete,
      gasite: gasita.jetoaneGasite, gasiteFaraBife: faraBife?.jetoaneGasite ?? null,
    }),
  };
}

test("⚠ la cautare, bara numara TOATE produsele gasite, nu felia paginii si nu magazinul", async () => {
  const de = apeluri.length;
  const { gasita, faraBife, aratate } = await paginaCautata("franghie", filtre());
  assert.equal(gasita.total, 4);
  assert.equal(gasita.randuri.length, 2, "pagina cere doua produse");
  assert.equal(gasita.jetoaneGasite.length, 4, "jetoanele sunt ale tuturor celor patru gasite");
  assert.deepEqual(pe(aratate), {
    "a.Varianta": ["1.5 m (2)", "2 m (2)"],
    brand: ["Portwest (2)", "Renania (2)"],
  });
  // Fara bife, a doua intrebare nici nu pleaca.
  assert.equal(faraBife, null);
  assert.deepEqual(apeluri.slice(de).map((a) => a.functie), ["catalog_cauta"]);
});

test("⚠ cautare cu bife: a doua intrebare pleaca FARA grupuri, iar fateta bifata isi pastreaza valorile", async () => {
  const de = apeluri.length;
  const f = filtre({ fatete: [[J("a.Varianta", "1.5 m")]] });
  const { gasita, faraBife, aratate } = await paginaCautata("franghie", f, { "a.Varianta": ["1.5 m"] });
  assert.equal(gasita.total, 2, "grila: numai franghiile de 1.5 m");
  assert.equal(faraBife?.total, 4);
  assert.deepEqual(faraBife?.randuri, [], "a doua intrebare doar numara: nu cere nicio felie");
  assert.deepEqual(pe(aratate), {
    // „2 m” ramane de bifat, cu numarul lui de printre cele gasite.
    "a.Varianta": ["1.5 m (2)", "2 m (2)"],
    // Brandurile se numara pe franghiile de 1.5 m: un singur brand, deci fateta cade.
  });
  const cereri = apeluri.slice(de).filter((a) => a.functie === "catalog_cauta");
  assert.equal(cereri.length, 2);
  // Una cu grupul bifat, una fara; restul filtrelor sunt aceleasi.
  assert.deepEqual(cereri.map((c) => (c.filtre.fatete as string[][]).length).sort(), [0, 1]);
  for (const c of cereri) assert.deepEqual({ ...c.filtre, fatete: [] }, { ...f, fatete: [] });
});

test("⚠ cand a doua intrebare nu poate raspunde, bara se numara pe grila si nu promite nimic fals", async () => {
  largulEPreaLarg = true;
  try {
    const f = filtre({ fatete: [[J("brand", "Renania")]] });
    const { rezultat, avertismente } = await cuJurnal(() => paginaCautata("franghie", f, { brand: ["Renania"] }));
    assert.equal(rezultat.gasita.total, 2);
    assert.equal(rezultat.faraBife, null);
    assert.deepEqual(pe(rezultat.aratate), {
      // Numai ce au cele doua produse din grila; brandul bifat ramane, sa poata fi scos.
      brand: ["Renania (2)"],
    });
    // Jurnalul spune ce se intampla cu filtrele, nu ca pagina cade pe calea veche.
    assert.equal(avertismente.length, 1);
    assert.match(avertismente[0], /prea multi candidati .*filtrele se numara pe produsele gasite/);
  } finally {
    largulEPreaLarg = false;
  }
});

test("fara cautare bifata nu se intreaba nimic in plus; fara fatete in magazin, nimic de numarat", async () => {
  const de = apeluri.length;
  assert.equal(await M.cautareaFaraBife({ businessId: B, slug: "x", q: "franghie", filtre: filtre({ fatete: [[]] }) }), null);
  assert.equal(apeluri.length, de);
  assert.deepEqual(M.fateteleCautarii({ fatete: [], vocabular: VOCABULAR, selectie: {}, grupuri: [], gasite: [[J("brand", "Renania")]], gasiteFaraBife: null }), []);
});
