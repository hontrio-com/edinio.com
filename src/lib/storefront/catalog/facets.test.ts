import test from "node:test";
import assert from "node:assert/strict";
import {
  construiesteFatete,
  construiesteFateteDinJetoane,
  despartaJeton,
  fateteInContext,
  grupuriDinJetoane,
  indiciSelectati,
  jeton,
  numaraJetoaneInContext,
  numaraSelectia,
  numaratoriDinRaspuns,
  optiuniInContext,
  trecefiltrele,
  type Fateta,
  type RandPentruFatete,
} from "./facets";

/**
 * Fatetele se construiesc din liste libere, scrise de comercianti si de importul
 * CSV, deci testele lucreaza pe tipare REALE din productie, nu pe date inventate:
 * identificatorii care trebuie sa dispara si atributele care trebuie sa ramana
 * sunt exact cei din cele doua magazine mari.
 */

function produs(id: string, over: Partial<RandPentruFatete> = {}): RandPentruFatete {
  return { id, ...over };
}

const spec = (perechi: [string, string][]) => ({ specifications: perechi.map(([label, value]) => ({ label, value })) });
const varianta = (nume: string, valori: string[]) => ({
  variants: { enabled: true, options: [{ id: nume.toLowerCase(), name: nume, values: valori }] },
});

test("un cod unic per produs nu devine filtru", () => {
  // „Cod de bare": 981 de valori distincte pe 981 de produse. Fiecare valoare ar
  // fi intors exact un produs, adica un filtru care nu filtreaza.
  const randuri = Array.from({ length: 20 }, (_, i) =>
    produs(`p${i}`, { page_sections: spec([["Cod de bare", `59012345678${i}`]]) }),
  );
  const { fatete } = construiesteFatete(randuri);
  assert.deepEqual(fatete, []);
});

test("un atribut adevarat trece, cu numaratori corecte", () => {
  // „Certificari": 7 valori pe 405 de produse.
  const randuri = [
    produs("a", { page_sections: spec([["Certificari", "EN 388"]]) }),
    produs("b", { page_sections: spec([["Certificari", "EN 388"]]) }),
    produs("c", { page_sections: spec([["Certificari", "EN 374"]]) }),
    produs("d", { page_sections: spec([["Certificari", "EN 374"]]) }),
  ];
  const { fatete } = construiesteFatete(randuri);
  assert.equal(fatete.length, 1);
  assert.equal(fatete[0].cheie, "s.Certificari");
  assert.equal(fatete[0].grup, "specificatie");
  assert.deepEqual(fatete[0].valori, [
    { valoare: "EN 374", cate: 2 },
    { valoare: "EN 388", cate: 2 },
  ]);
});

test("o fateta ramasa cu o singura valoare cade", () => {
  // „Fabricat in": 6 produse, o singura valoare. Nu e o alegere.
  const randuri = ["a", "b", "c"].map((id) => produs(id, { page_sections: spec([["Fabricat in", "Romania"]]) }));
  assert.deepEqual(construiesteFatete(randuri).fatete, []);
});

test("etichetele multiple per produs nu sunt confundate cu identificatori", () => {
  /*
   * Regula pe raport valori/produse ar fi aruncat exact cazul asta: la un magazin
   * real, 81 de etichete distincte pe 44 de produse dau un raport de 1,84 fara ca
   * etichetele sa fie identificatori. Ce conteaza e cate produse are o valoare.
   */
  const randuri = [
    produs("a", { tags: ["ARDON", "Textile", "unicat-a"] }),
    produs("b", { tags: ["ARDON", "Textile", "unicat-b"] }),
    produs("c", { tags: ["ARDON", "unicat-c"] }),
  ];
  const { fatete } = construiesteFatete(randuri);
  assert.equal(fatete.length, 1);
  assert.equal(fatete[0].cheie, "tag");
  // Valorile aparute o singura data au cazut; cele comune au ramas.
  assert.deepEqual(fatete[0].valori, [
    { valoare: "ARDON", cate: 3 },
    { valoare: "Textile", cate: 2 },
  ]);
});

test("optiunile de varianta si specificatiile cu acelasi nume nu se amesteca", () => {
  const randuri = [
    produs("a", { page_sections: { ...varianta("Material", ["Bumbac"]), ...spec([["Material", "Piele"]]) } }),
    produs("b", { page_sections: { ...varianta("Material", ["Bumbac"]), ...spec([["Material", "Piele"]]) } }),
    produs("c", { page_sections: { ...varianta("Material", ["Poliester"]), ...spec([["Material", "Cauciuc"]]) } }),
    produs("d", { page_sections: { ...varianta("Material", ["Poliester"]), ...spec([["Material", "Cauciuc"]]) } }),
  ];
  const { fatete } = construiesteFatete(randuri);
  const chei = fatete.map((f) => f.cheie).sort();
  assert.deepEqual(chei, ["a.Material", "s.Material"]);
});

test("variantele stinse nu produc fatete", () => {
  // Acelasi test ca la filtrele de azi: `enabled` false inseamna produs simplu.
  const randuri = ["a", "b"].map((id) =>
    produs(id, { page_sections: { variants: { enabled: false, options: [{ id: "m", name: "Marime", values: ["M"] }] } } }),
  );
  assert.deepEqual(construiesteFatete(randuri).fatete, []);
});

test("valorile prea lungi sunt sarite, dar produsul ramane in catalog", () => {
  // „Norme" are in productie valori de pana la 149 de caractere: insiruiri de
  // standarde, nu valori de bifat.
  const lunga = "EN ISO 20345:2011 S3 SRC HRO HI CI WR M AN, EN ISO 20347:2012 OB, plus altele";
  const randuri = [
    produs("a", { page_sections: spec([["Norme", lunga], ["Gramaj", "260 g"]]) }),
    produs("b", { page_sections: spec([["Norme", lunga], ["Gramaj", "260 g"]]) }),
    produs("c", { page_sections: spec([["Gramaj", "300 g"]]) }),
    produs("d", { page_sections: spec([["Gramaj", "300 g"]]) }),
  ];
  const { fatete, perProdus } = construiesteFatete(randuri);
  assert.deepEqual(fatete.map((f) => f.cheie), ["s.Gramaj"]);
  assert.ok(perProdus.has("a"));
});

test("brandul devine o fateta proprie", () => {
  const randuri = [
    produs("a", { page_sections: { google: { brand: "ARDON" } } }),
    produs("b", { page_sections: { google: { brand: "ARDON" } } }),
    produs("c", { page_sections: { google: { brand: "3M" } } }),
    produs("d", { page_sections: { google: { brand: "3M" } } }),
  ];
  const { fatete } = construiesteFatete(randuri);
  assert.equal(fatete.length, 1);
  assert.equal(fatete[0].cheie, "brand");
  assert.equal(fatete[0].eticheta, "Brand");
});

test("aceeasi valoare scrisa de doua ori la acelasi produs se numara o data", () => {
  const randuri = [
    produs("a", { page_sections: spec([["Culoare", "Rosu"], ["Culoare", " Rosu "]]) }),
    produs("b", { page_sections: spec([["Culoare", "Rosu"]]) }),
    produs("c", { page_sections: spec([["Culoare", "Albastru"]]) }),
    produs("d", { page_sections: spec([["Culoare", "Albastru"]]) }),
  ];
  const { fatete } = construiesteFatete(randuri);
  const culoare = fatete.find((f) => f.cheie === "s.Culoare");
  assert.equal(culoare?.valori.find((v) => v.valoare === "Rosu")?.cate, 2);
});

test("dictionarul contine doar jetoanele care au supravietuit", () => {
  // Jetoanele cazute n-ar fi cerute niciodata, iar fiecare in plus se inmulteste
  // cu numarul de produse care il poarta.
  const randuri = [
    produs("a", { tags: ["comun", "unicat-a"] }),
    produs("b", { tags: ["comun", "unicat-b"] }),
    produs("c", { tags: ["comun", "alt-comun"] }),
    produs("d", { tags: ["alt-comun"] }),
  ];
  const { jetoane, perProdus } = construiesteFatete(randuri);
  assert.equal(jetoane.length, 2);
  // Produsul „a" poarta doar jetonul comun; „unicat-a" a cazut.
  assert.equal(perProdus.get("a")?.length, 1);
});

test("filtrarea e SAU in interiorul fatetei si SI intre fatete", () => {
  const randuri = [
    produs("a", { page_sections: { ...varianta("Marime", ["M"]), google: { brand: "ARDON" } } }),
    produs("b", { page_sections: { ...varianta("Marime", ["L"]), google: { brand: "ARDON" } } }),
    produs("c", { page_sections: { ...varianta("Marime", ["M"]), google: { brand: "3M" } } }),
    produs("d", { page_sections: { ...varianta("Marime", ["L"]), google: { brand: "3M" } } }),
  ];
  const { jetoane, perProdus } = construiesteFatete(randuri);

  const doarMarimi = indiciSelectati({ "a.Marime": ["M", "L"] }, jetoane);
  assert.ok(["a", "b", "c", "d"].every((id) => trecefiltrele(perProdus.get(id), doarMarimi)));

  const marimeSiBrand = indiciSelectati({ "a.Marime": ["M"], brand: ["ARDON"] }, jetoane);
  assert.equal(trecefiltrele(perProdus.get("a"), marimeSiBrand), true);
  assert.equal(trecefiltrele(perProdus.get("b"), marimeSiBrand), false);
  assert.equal(trecefiltrele(perProdus.get("c"), marimeSiBrand), false);
});

test("fara nicio bifa trec toate produsele, inclusiv cele fara atribute", () => {
  const gol = indiciSelectati({}, []);
  assert.equal(trecefiltrele(undefined, gol), true);
  assert.equal(numaraSelectia({}), 0);
});

test("un filtru dintr-un link vechi, disparut din catalog, se ignora", () => {
  /*
   * Altfel un link partajat acum o luna ar intoarce zero produse dupa ce
   * comerciantul a redenumit un atribut: cheia n-ar mai avea niciun jeton, deci
   * niciun produs n-ar trece de ea.
   */
  const randuri = [
    produs("a", { tags: ["comun"] }),
    produs("b", { tags: ["comun"] }),
    produs("c", { tags: ["altul"] }),
    produs("d", { tags: ["altul"] }),
  ];
  const { jetoane, perProdus } = construiesteFatete(randuri);
  const selectie = indiciSelectati({ "s.Disparut": ["orice"] }, jetoane);
  assert.equal(selectie.size, 0);
  assert.equal(trecefiltrele(perProdus.get("a"), selectie), true);
});

test("produsele fara niciun atribut cad cand exista o bifa", () => {
  const randuri = [
    produs("a", { tags: ["comun"] }),
    produs("b", { tags: ["comun"] }),
    produs("c", { tags: ["altul"] }),
    produs("d", { tags: ["altul"] }),
    produs("fara"),
  ];
  const { jetoane, perProdus } = construiesteFatete(randuri);
  const selectie = indiciSelectati({ tag: ["comun"] }, jetoane);
  assert.equal(trecefiltrele(perProdus.get("fara"), selectie), false);
});

test("numaratoarea de filtre bifate aduna toate fatetele", () => {
  assert.equal(numaraSelectia({ "a.Marime": ["M", "L"], brand: ["ARDON"] }), 3);
});

test("brandul scris si ca atribut de marketplace si ca specificatie apare o data", () => {
  /*
   * Cazul e REAL, nu teoretic: un magazin din productie are `google.brand` si
   * specificatia „Brand" cu exact aceleasi 13 valori pe aceleasi 813 produse,
   * fiindca importul CSV le-a scris in ambele locuri. Doua filtre identice unul
   * sub altul, si niciun mod de a sterge unul.
   */
  const cu = (brand: string) => ({ google: { brand }, ...spec([["Brand", brand]]) });
  const randuri = [
    produs("a", { page_sections: cu("ARDON") }),
    produs("b", { page_sections: cu("ARDON") }),
    produs("c", { page_sections: cu("3M") }),
    produs("d", { page_sections: cu("3M") }),
  ];
  const { fatete } = construiesteFatete(randuri);
  assert.equal(fatete.length, 1);
  // Castiga sursa dedicata, nu specificatia scrisa liber.
  assert.equal(fatete[0].cheie, "brand");
});

test("doua fatete cu acelasi nume dar valori diferite raman amandoua", () => {
  // Optiunea de varianta „Material" si specificatia „Material" sunt lucruri
  // diferite; dublura se sterge doar cand SI numele SI valorile coincid.
  const randuri = [
    produs("a", { page_sections: { ...varianta("Material", ["Bumbac"]), ...spec([["Material", "Piele"]]) } }),
    produs("b", { page_sections: { ...varianta("Material", ["Bumbac"]), ...spec([["Material", "Piele"]]) } }),
    produs("c", { page_sections: { ...varianta("Material", ["Poliester"]), ...spec([["Material", "Cauciuc"]]) } }),
    produs("d", { page_sections: { ...varianta("Material", ["Poliester"]), ...spec([["Material", "Cauciuc"]]) } }),
  ];
  assert.equal(construiesteFatete(randuri).fatete.length, 2);
});

test("jetoanele fatetei sterse nu raman in dictionar", () => {
  // Altfel produsele ar purta indici catre valori pe care nimeni nu le poate bifa.
  const cu = (brand: string) => ({ google: { brand }, ...spec([["Brand", brand]]) });
  const randuri = [
    produs("a", { page_sections: cu("ARDON") }),
    produs("b", { page_sections: cu("ARDON") }),
    produs("c", { page_sections: cu("3M") }),
    produs("d", { page_sections: cu("3M") }),
  ];
  const { jetoane, perProdus } = construiesteFatete(randuri);
  assert.equal(jetoane.length, 2);
  assert.equal(perProdus.get("a")?.length, 1);
});

// ---------------------------------------------------------------------------
// Vocabularul: ce e filtru, dincolo de ce se arata pe tot magazinul
// ---------------------------------------------------------------------------

/** Un catalog in care fateta „Culoare” are `n` valori; valoarea `i` e purtata de `n - i + 1` produse. */
function catalogCuCulori(n: number): { id: string; fatete: string[] }[] {
  const randuri: { id: string; fatete: string[] }[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n - i + 1; k++) randuri.push({ id: `c${i}-${k}`, fatete: [jeton("a.Culoare", `Culoare ${i}`)] });
  }
  return randuri;
}

test("⚠ vocabularul poarta si valorile de dincolo de cele patruzeci aratate", () => {
  /*
   * Masurat pe magazinul cel mai mare, 04.12.2026: 265 de culori cu cel putin doua produse, 40
   * oferite. Cele 225 ramase nu se puteau bifa pe nicio pagina, nici pe categoria in care erau
   * singurele culori. Plafonul de patruzeci taie acum doar ce se ARATA pe tot magazinul.
   */
  const randuri = [...catalogCuCulori(45), { id: "unicat", fatete: [jeton("a.Culoare", "O singura data")] }];
  const { fatete, jetoane, perProdus } = construiesteFateteDinJetoane(randuri);
  assert.equal(fatete.length, 1);
  assert.equal(fatete[0].valori.length, 40, "pe tot magazinul se arata tot patruzeci");
  assert.equal(jetoane.length, 45, "vocabularul le are pe toate cele cu cel putin doua produse");
  // Intai cele aratate, in ordinea lor, apoi restul.
  assert.deepEqual(jetoane.slice(0, 40), fatete[0].valori.map((v) => jeton("a.Culoare", v.valoare)));
  assert.deepEqual(jetoane.slice(40).map((j) => despartaJeton(j).valoare),
    ["Culoare 40", "Culoare 41", "Culoare 42", "Culoare 43", "Culoare 44"]);
  // Un produs cu o culoare din afara celor patruzeci isi poarta acum indicele, deci se poate filtra.
  assert.deepEqual(perProdus.get("c44-0"), [44]);
  // Valoarea unui singur produs ramane identificator, nu filtru.
  assert.equal(jetoane.includes(jeton("a.Culoare", "O singura data")), false);
  assert.equal(perProdus.has("unicat"), false);
});

test("⚠ vocabularul are plafonul lui: 400 de valori pe fateta", () => {
  // Vocabularul calatoreste (rezumat, browser), deci nu creste oricat. Raman cele mai frecvente.
  const { fatete, jetoane } = construiesteFateteDinJetoane(catalogCuCulori(405));
  assert.equal(fatete[0].valori.length, 40);
  assert.equal(jetoane.length, 400);
  assert.equal(jetoane.includes(jeton("a.Culoare", "Culoare 399")), true);
  assert.equal(jetoane.includes(jeton("a.Culoare", "Culoare 400")), false);
});

test("vocabularul nu readuce fatetele cazute si nici dublurile sterse", () => {
  const cu = (brand: string, culoare: string) => ({ google: { brand }, ...spec([["Brand", brand], ["Culoare", culoare]]) });
  const randuri = [
    produs("a", { page_sections: cu("ARDON", "Rosu") }),
    produs("b", { page_sections: cu("ARDON", "Rosu") }),
    produs("c", { page_sections: cu("3M", "Rosu") }),
    produs("d", { page_sections: cu("3M", "Rosu") }),
  ];
  const { fatete, jetoane } = construiesteFatete(randuri);
  // „Brand” ca specificatie e dublura; „Culoare” are o singura valoare, deci a cazut.
  assert.deepEqual(fatete.map((f) => f.cheie), ["brand"]);
  assert.deepEqual(jetoane, [jeton("brand", "3M"), jeton("brand", "ARDON")]);
});

// ---------------------------------------------------------------------------
// Fatetele in contextul paginii
// ---------------------------------------------------------------------------

const cheia = (j: string) => despartaJeton(j).cheie;
const J = (cheie: string, valoare: string) => jeton(cheie, valoare);
/** Numaratoarea, ca obiect usor de comparat. */
const caObiect = (m: Map<string, number>) =>
  Object.fromEntries([...m].map(([j, n]) => [j.replace("\u0001", "="), n]).sort(([a], [b]) => (a < b ? -1 : 1)));

test("⚠ o fateta nu-si numara propriile bife, doar pe ale celorlalte", () => {
  /*
   * Inauntrul unei fatete valorile se aduna (SAU): cu „Negru” bifat, „Rosu” mai poate fi bifat si
   * el, deci trebuie sa-si arate numarul. Numarate si pe bifele propriei fatete, toate celelalte
   * culori ar fi disparut la prima culoare bifata.
   */
  const produse = [
    [J("a.Culoare", "Negru"), J("a.Marime", "M")],
    [J("a.Culoare", "Negru"), J("a.Marime", "L")],
    [J("a.Culoare", "Rosu"), J("a.Marime", "M")],
    [J("a.Culoare", "Rosu"), J("a.Marime", "XL")],
    [J("a.Marime", "M")],
  ];
  const numar = numaraJetoaneInContext(produse, grupuriDinJetoane([[J("a.Culoare", "Negru")]]), cheia);
  assert.deepEqual(caObiect(numar), {
    // Culorile: peste TOATE produsele (singura bifa e in fateta lor).
    "a.Culoare=Negru": 2, "a.Culoare=Rosu": 2,
    // Marimile: numai peste produsele negre.
    "a.Marime=L": 1, "a.Marime=M": 1,
  });
});

test("⚠ produsul caruia ii lipsesc doua grupuri bifate nu conteaza nicaieri", () => {
  const produse = [
    [J("a.Culoare", "Negru"), J("a.Marime", "M"), J("brand", "ARDON")],
    // Ii lipseste doar marimea: conteaza la marimi, nu si la culori ori branduri.
    [J("a.Culoare", "Negru"), J("a.Marime", "L"), J("brand", "3M")],
    // Ii lipsesc si culoarea, si marimea: o singura bifa in plus nu l-ar aduce in grila.
    [J("a.Culoare", "Rosu"), J("a.Marime", "XL"), J("brand", "3M")],
  ];
  const numar = numaraJetoaneInContext(
    produse, grupuriDinJetoane([[J("a.Culoare", "Negru")], [J("a.Marime", "M")]]), cheia);
  assert.deepEqual(caObiect(numar), {
    "a.Culoare=Negru": 1, "a.Marime=L": 1, "a.Marime=M": 1, "brand=ARDON": 1,
  });
});

test("numaratoarea: perechea scrisa de doua ori se numara o data; produsele fara jetoane nu strica nimic", () => {
  const produse = [[J("tag", "nou"), J("tag", "nou")], null, undefined, [], [J("tag", "nou")]];
  assert.deepEqual(caObiect(numaraJetoaneInContext(produse, [], cheia)), { "tag=nou": 2 });
  // Cu o bifa, produsele fara niciun jeton raman pe dinafara (nu pot trece de ea).
  assert.deepEqual(caObiect(numaraJetoaneInContext(produse, grupuriDinJetoane([[J("brand", "X")]]), cheia)), {});
});

test("grupurile trimise bazei: cheia e a primului jeton, iar un grup gol nu e un grup", () => {
  const g = grupuriDinJetoane([[J("a.Marime", "M"), J("a.Marime", "L")], [], [J("brand", "ARDON")]]);
  assert.deepEqual(g.map((x) => [x.cheie, [...x.jetoane].map((j) => despartaJeton(j).valoare)]),
    [["a.Marime", ["M", "L"]], ["brand", ["ARDON"]]]);
});

const fatetaDe = (cheie: string, eticheta: string, valori: [string, number][]): Fateta => ({
  cheie, eticheta, grup: cheie === "brand" ? "brand" : "atribut", valori: valori.map(([valoare, cate]) => ({ valoare, cate })),
});
/** Numaratoare data ca obiect `cheie=valoare -> cate`. */
const cateDin = (o: Record<string, number>) => (j: string) => o[j.replace("\u0001", "=")] ?? 0;

test("⚠ fatetele paginii: pleaca valorile fara produse aici si fatetele ramase cu o singura valoare", () => {
  const fatete = [
    fatetaDe("a.Varianta", "Varianta", [["1.5 m", 2], ["2 m", 2]]),
    fatetaDe("a.Marime", "Marime", [["XL", 1490], ["L", 1300], ["M", 900]]),
    fatetaDe("brand", "Brand", [["Portwest", 1742], ["ARDON", 300]]),
  ];
  const vocabular = fatete.flatMap((f) => f.valori.map((v) => J(f.cheie, v.valoare)));
  // Categoria: niciun produs cu „Varianta”, doua marimi, un singur brand.
  const aratate = fateteInContext(fatete, vocabular, cateDin({ "a.Marime=XL": 3, "a.Marime=M": 9, "brand=Portwest": 17 }), {});
  assert.deepEqual(aratate.map((f) => [f.cheie, f.valori]), [
    // Ordinea valorilor e cea de pe PAGINA: M (9) inaintea lui XL (3).
    ["a.Marime", [{ valoare: "M", cate: 9 }, { valoare: "XL", cate: 3 }]],
  ]);
  // Eticheta si grupul raman ale fatetei din magazin.
  assert.equal(aratate[0].eticheta, "Marime");
  assert.equal(aratate[0].grup, "atribut");
});

test("⚠ fatetele paginii: valoarea bifata ramane, chiar fara produse, si isi tine fateta", () => {
  // Fara ea, omul venit dintr-un link cu un filtru care aici n-are produse n-ar avea de unde sa-l scoata.
  const fatete = [fatetaDe("a.Varianta", "Varianta", [["1.5 m", 2], ["2 m", 2]]), fatetaDe("brand", "Brand", [["A", 5], ["B", 4]])];
  const vocabular = fatete.flatMap((f) => f.valori.map((v) => J(f.cheie, v.valoare)));
  const aratate = fateteInContext(fatete, vocabular, cateDin({ "brand=A": 3 }), { "a.Varianta": ["1.5 m"], brand: ["A"] });
  assert.deepEqual(aratate.map((f) => [f.cheie, f.valori]), [
    ["a.Varianta", [{ valoare: "1.5 m", cate: 0 }]],
    ["brand", [{ valoare: "A", cate: 3 }]],
  ]);
});

test("⚠ fatetele paginii: se arata cele mai frecvente patruzeci DE AICI, din tot vocabularul", () => {
  // 45 de culori in magazin; pe pagina asta au produse tocmai ultimele sapte (cele rare in magazin).
  const { fatete, jetoane } = construiesteFateteDinJetoane(catalogCuCulori(45));
  const aici: Record<string, number> = {};
  for (let i = 38; i < 45; i++) aici[`a.Culoare=Culoare ${i}`] = i;
  const aratate = fateteInContext(fatete, jetoane, cateDin(aici), {});
  assert.deepEqual(aratate[0].valori.map((v) => v.valoare),
    ["Culoare 44", "Culoare 43", "Culoare 42", "Culoare 41", "Culoare 40", "Culoare 39", "Culoare 38"]);

  // Cand toate au produse, raman patruzeci, cele mai frecvente de pe pagina; cea bifata nu se pierde.
  const toate: Record<string, number> = {};
  for (let i = 0; i < 45; i++) toate[`a.Culoare=Culoare ${i}`] = i + 1;
  const pline = fateteInContext(fatete, jetoane, cateDin(toate), { "a.Culoare": ["Culoare 0"] });
  assert.equal(pline[0].valori.length, 41);
  assert.deepEqual(pline[0].valori.slice(0, 2).map((v) => v.valoare), ["Culoare 44", "Culoare 43"]);
  assert.deepEqual(pline[0].valori[40], { valoare: "Culoare 0", cate: 1 });
});

test("fatetele paginii: ordinea fatetelor ramane a magazinului; vocabularul nu readuce o fateta scoasa", () => {
  const marime = fatetaDe("a.Marime", "Marime", [["M", 9], ["L", 8]]);
  const culoare = fatetaDe("a.Culoare", "Culoare", [["Rosu", 7], ["Negru", 6]]);
  // Pe pagina unui brand, fateta „Brand” lipseste din lista, dar jetoanele ei sunt in vocabular.
  const vocabular = [J("a.Marime", "M"), J("a.Marime", "L"), J("a.Culoare", "Rosu"), J("a.Culoare", "Negru"), J("brand", "A"), J("brand", "B")];
  const cate = cateDin({ "a.Marime=M": 1, "a.Marime=L": 1, "a.Culoare=Rosu": 50, "a.Culoare=Negru": 40, "brand=A": 9, "brand=B": 9 });
  assert.deepEqual(fateteInContext([marime, culoare], vocabular, cate, {}).map((f) => f.cheie), ["a.Marime", "a.Culoare"]);
  // La egalitate de produse, dupa nume, ca pe tot magazinul.
  assert.deepEqual(fateteInContext([marime], vocabular, cate, {})[0].valori.map((v) => v.valoare), ["L", "M"]);
});

test("⚠ fatetele paginii: doua fatete ajunse la aceleasi valori se arata o data", () => {
  /*
   * Vazut pe magazinul cel mai mare: brandul de marketplace are 36 de valori, specificatia „Brand” 35,
   * deci in magazinul intreg raman amandoua. Pe pagina unei categorii aveau exact aceleasi trei
   * valori, cu aceleasi numere: doua filtre identice, unul sub altul.
   */
  const brand = fatetaDe("brand", "Brand", [["Renania", 400], ["Portwest", 300], ["Draeger", 9], ["Doar aici", 2]]);
  const specificatie: Fateta = { ...fatetaDe("s.Brand", "Brand", [["Renania", 400], ["Portwest", 300], ["Draeger", 9]]), grup: "specificatie" };
  const altaFateta = fatetaDe("a.Marime", "Marime", [["Renania", 5], ["Portwest", 4], ["Draeger", 3]]);
  const fatete = [brand, altaFateta, specificatie];
  const vocabular = fatete.flatMap((f) => f.valori.map((v) => J(f.cheie, v.valoare)));
  const peToate = (n: number) => (j: string) => (despartaJeton(j).valoare === "Doar aici" ? 0 : n);

  // Aceleasi valori sub acelasi nume: ramane prima (sursa dedicata). Acelasi set sub ALT nume ramane.
  assert.deepEqual(fateteInContext(fatete, vocabular, peToate(3), {}).map((f) => f.cheie), ["brand", "a.Marime"]);
  // O bifa in a doua o tine in viata: altfel n-ar mai avea de unde fi scoasa.
  assert.deepEqual(fateteInContext(fatete, vocabular, peToate(3), { "s.Brand": ["Renania"] }).map((f) => f.cheie),
    ["brand", "a.Marime", "s.Brand"]);
  // Cand valorile difera (aici „Doar aici” are produse), raman amandoua, ca in magazinul intreg.
  assert.deepEqual(fateteInContext(fatete, vocabular, () => 3, {}).map((f) => f.cheie), ["brand", "a.Marime", "s.Brand"]);
});

test("fatetele paginii: locul din vocabular ajunge la numaratoare, iar un numar stricat e zero", () => {
  const fatete = [fatetaDe("a.Marime", "Marime", [["M", 9], ["L", 8], ["S", 2]])];
  const vocabular = [J("a.Marime", "M"), J("a.Marime", "L"), J("a.Marime", "S")];
  const peLoc = [4, Number.NaN, -3];
  const aratate = fateteInContext(fatete, vocabular, (_j, loc) => peLoc[loc], { "a.Marime": ["S"] });
  assert.deepEqual(aratate[0].valori, [{ valoare: "M", cate: 4 }, { valoare: "S", cate: 0 }]);
});

test("raspunsul bazei: un obiect jeton -> cate; orice altceva nu e o numaratoare", () => {
  const cate = numaratoriDinRaspuns({ [J("a.Marime", "M")]: 3, [J("a.Marime", "L")]: "2", [J("a.Marime", "S")]: "abc" });
  assert.ok(cate);
  assert.equal(cate(J("a.Marime", "M")), 3);
  assert.equal(cate(J("a.Marime", "L")), 2);
  assert.equal(cate(J("a.Marime", "S")), 0);
  assert.equal(cate(J("a.Marime", "XXL")), 0);
  // O cheie mostenita de orice obiect nu e o numaratoare.
  assert.equal(cate("constructor"), 0);
  for (const stricat of [null, undefined, [], "text", 7]) assert.equal(numaratoriDinRaspuns(stricat), null);
});

test("⚠ pastilele paginii principale: raman doar valorile cu produse in context", () => {
  const optiuni = [{ name: "Lungime", values: ["1.5 m", "2 m", "5 m"] }, { name: "Culoare", values: ["Negru", "Rosu"] }];
  const o = (lungime: unknown[], culoare: string[]) => [{ name: "Lungime", values: lungime }, { name: "Culoare", values: culoare }];
  // Categoria aleasa are trei produse; niciunul de 1.5 m, iar cel de 5 m e numai negru.
  const produse = [o(["2 m"], ["Negru"]), o(["5 m"], ["Negru"]), o(["2 m"], ["Rosu"]), null];
  assert.deepEqual(optiuniInContext(optiuni, produse, {}), [
    { name: "Lungime", values: ["2 m", "5 m"] },
    { name: "Culoare", values: ["Negru", "Rosu"] },
  ]);

  // Cu „Rosu” apasat: lungimile se numara pe produsele rosii (5 m pleaca), culorile raman amandoua
  // (SAU inauntrul optiunii: „Negru” se mai poate adauga).
  assert.deepEqual(optiuniInContext(optiuni, produse, { Culoare: ["Rosu"] }), [
    { name: "Lungime", values: ["2 m"] },
    { name: "Culoare", values: ["Negru", "Rosu"] },
  ]);
  // Cu doua optiuni apasate, fiecare se numara pe cealalta: cu „Negru” apasat, lungimile sunt ale
  // produselor negre; cu „5 m” apasat, culorile sunt ale celor de 5 m (numai negru).
  assert.deepEqual(optiuniInContext([...optiuni, { name: "Finisaj", values: ["Mat"] }], produse, { Culoare: ["Negru"], Lungime: ["5 m"] }), [
    { name: "Lungime", values: ["2 m", "5 m"] },
    { name: "Culoare", values: ["Negru"] },
  ]);
  // O valoare apasata ramane, chiar fara produse; o optiune ramasa fara nimic cade.
  assert.deepEqual(optiuniInContext(optiuni, [o([], ["Negru"])], { Lungime: ["5 m"] }), [
    { name: "Lungime", values: ["5 m"] },
  ]);
  assert.deepEqual(optiuniInContext(optiuni, [], {}), []);
});

test("pastilele: valorile numerice ale produsului se compara ca text, ca la filtrarea grilei", () => {
  const optiuni = [{ name: "Marime", values: ["42", "43"] }];
  assert.deepEqual(optiuniInContext(optiuni, [[{ name: "Marime", values: [42] }]], {}), [{ name: "Marime", values: ["42"] }]);
});
