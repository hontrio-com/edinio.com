import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildProductSearchIndex, cuvinteScrise, grupuriLipiteScurte, normalizeSearchText, queryProductSearchIndex, tokenize,
  type SearchableProduct,
} from "@/lib/storefront/product-search";
import { coduriDeCautare } from "./doc-cautare";

/**
 * 02.12.2026, raportat de proprietarul unui magazin mare: doua produse se numesc „PW3 Jacheta de iarna” si au codurile
 * T400 si T160. Cautate dupa cod apareau; cautate dupa nume, nu. Trei cauze, masurate pe catalogul lui (3.941 de
 * produse):
 *
 *  1. SERVERUL nu le alegea drept candidati: un cuvant sub trei litere („pw”, „3”, „de”) oprea cautarea pe cuvinte, iar
 *     cum „pw3” e si inceputul a 65 de coduri (PW32, PW364...), ramaneau doar acelea. Reparat in baza, in
 *     `2027-02-21-cautarea-cu-cuvinte-scurte.sql`; aici se apara doar ce trimite Node bazei (`grupuriLipiteScurte`).
 *  2. ORDINEA: inceputul de cod valora mai mult decat orice potrivire pe cuvinte, deci sase produse cu cod PW3xx (intre
 *     ele un hanorac) treceau in fata celor doua care se numesc exact cum a scris omul: locurile 7 si 8, in afara
 *     panoului cu sase randuri.
 *  3. ZGOMOTUL: odata readuse cuvintele, „T160” ar fi adus si 30 de tricouri de 160 g („t” + „160”, fiecare oriunde).
 *     Un cuvant scris lipit isi cauta acum bucatile alaturi.
 *
 * Catalogul de mai jos e facut dupa produsele adevarate (aceleasi nume, coduri si categorie).
 */

const P = (id: string, name: string, sku: string, extra: Partial<SearchableProduct> = {}): SearchableProduct => ({
  id, name, category: "Geci si jachete", codes: coduriDeCautare(sku, null), ...extra,
});

const CATALOG: SearchableProduct[] = [
  // Asezate dinadins dupa cele cu cod PW3xx: ordinea din lista nu are voie sa conteze.
  P("pw321", "PW321 Hanorac de iarnă cu fermoar Hi-Vis", "PW321"),
  P("pw377", "PW3 Clasa 1 cu fermoar cu glugă de iarnă", "PW377"),
  P("pw382", "PW3 Jacheta Iarna Dama", "PW382", { description: "Concepută și testată de femei." }),
  P("pw362", "Jacheta de iarna PW3", "PW362"),
  P("pw369", "PW3 Jacheta Parka de Iarna Hi-Vis", "PW369"),
  P("pw364", "PW3 Jacheta de Iarna Hi-Vis Class 1", "PW364"),
  P("t162", "PW3 Jacheta Hi-Vis de Iarna pentru Femei", "T162"),
  P("t400", "PW3 Jacheta de iarna HiVis", "T400", { optionValues: ["S", "M", "L", "XL", "3XL"] }),
  P("t160", "PW3 Jachetă de Iarnă Hi-Vis", "T160"),
  P("pw32", "Ochelari Bold Pro", "PW32", { category: "Ochelari de protectie" }),
  P("tricou", "Tricou bumbac 160 g", "TS01", { category: "Tricouri", optionValues: ["36", "XL"] }),
  // Un produs adevarat din acelasi magazin are chiar codul „160”.
  P("merino", "Merino Rise LS, tricou termic", "160", { category: "Tricouri" }),
  P("s3", "Bocanci Rebel S3 SRC", "FW01", { category: "Bocanci", optionValues: ["36", "37", "38"] }),
  P("s1p", "Pantofi Steelite S1P", "FW02", { category: "Pantofi", optionValues: ["36", "39"] }),
];

function cautaIn(catalog: SearchableProduct[], q: string): string[] {
  const r = queryProductSearchIndex(buildProductSearchIndex(catalog), q)!;
  // Departajarea pe id, ca in panou si in grila: la scor egal ordinea e stabila.
  return [...r.entries()].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}
const cauta = (q: string) => cautaIn(CATALOG, q);
const scor = (q: string, id: string) => queryProductSearchIndex(buildProductSearchIndex(CATALOG), q)!.get(id);

test("cazul raportat: „PW3 Jacheta de iarna” pune primele produsele care se numesc asa, cu orice cod", () => {
  const r = cauta("PW3 Jacheta de iarna");
  assert.deepEqual(new Set(r.slice(0, 3)), new Set(["t400", "t160", "pw364"]),
    "cele trei al caror nume incepe cu ce s-a scris; T400 si T160 erau pe locurile 7 si 8");
  assert.deepEqual(new Set(r.slice(3, 6)), new Set(["pw369", "pw362", "t162"]),
    "apoi jachetele cu toate cuvintele in nume, tot cu orice cod");
  assert.ok(r.indexOf("t162") < r.indexOf("pw321"), "hanoracul cu codul PW321 nu mai trece in fata unei jachete");
  assert.ok(r.indexOf("t162") < r.indexOf("pw377"));
  assert.ok(!r.includes("pw32") && !r.includes("tricou"), "ochelarii cu codul PW32 nu sunt jachete");

  // In panoul de sub caseta incap sase: amandoua produsele raportate trebuie sa fie acolo, la fiecare litera.
  for (const q of ["PW3 Jach", "PW3 Jacheta", "PW3 Jacheta de", "PW3 Jacheta de i", "pw3 jacheta de iarna ", "PW3 jachetă de iarnă"]) {
    const sus = cauta(q).slice(0, 6);
    assert.ok(sus.includes("t400") && sus.includes("t160"), `„${q}”: ${sus.join(", ")}`);
  }
});

test("treptele: codul intreg, numele incepe cu ce s-a scris, inceputul de cod, numele contine ce s-a scris", () => {
  const catalog = [
    P("contine", "Produs AB12 bun", "ZZ01"),
    P("inceput", "Altceva", "AB123X"),
    P("incepe", "AB12 ceva", "ZZ02"),
    P("intreg", "Produs unu", "AB12"),
  ];
  assert.deepEqual(cautaIn(catalog, "AB12"), ["intreg", "incepe", "inceput", "contine"]);

  // Marginile treptelor, pe cazurile cele mai stranse.
  // (a) Numele incepe cu un singur cuvant scris abia pe sfert, fata de inceputul de cod cel mai lung posibil.
  const strans = [P("nume", "5941234567890 Model", "ZZ03"), P("cod", "Altul", "5947")];
  assert.deepEqual(cautaIn(strans, "594"), ["nume", "cod"]);
  // (b) Inceputul de cod cel mai scurt, fata de numele care contine tot ce s-a scris, cuvant cu cuvant.
  const strans2 = [P("nume", "Vesta C494 reflectorizanta", "ZZ04"), P("cod", "Vesta Half Mesh", "C494ORRSMXXXXXXXXXXXXXXXXXXXXXX")];
  assert.deepEqual(cautaIn(strans2, "C494"), ["cod", "nume"], "regula din 05.11: produsul cu codul, inaintea celui care il are doar in nume");
});

test("„PW3” singur: intai produsele al caror nume incepe asa, apoi cele cu codul care incepe asa", () => {
  const r = cauta("PW3");
  const incepAsa = ["t400", "t160", "pw364", "pw369", "t162", "pw377", "pw382", "pw321"];
  assert.deepEqual(new Set(r.slice(0, incepAsa.length)), new Set(incepAsa));
  assert.deepEqual(r.slice(incepAsa.length), ["pw32", "pw362"], "ochelarii (cod PW32), apoi „Jacheta de iarna PW3” (cod PW362)");
  assert.ok(!r.includes("tricou") && !r.includes("s3"));
});

test("inceputul de cod langa alte cuvinte doar GASESTE produsul: nu-l mai urca peste cele care au cuvintele in nume", () => {
  // „pw3” acopera doua cuvinte din cinci; restul isi aduc scorul lor.
  const hanorac = scor("PW3 Jacheta de iarna", "pw321")!;
  const jacheta = scor("PW3 Jacheta de iarna", "t162")!;
  assert.ok(hanorac < jacheta && hanorac < 1, `hanorac ${hanorac}, jacheta ${jacheta}`);
  // Si un produs gasit DOAR prin cod ramane gasit: „pw36” nu e in niciun nume.
  assert.deepEqual(new Set(cauta("PW36 jacheta")), new Set(["pw364", "pw369", "pw362"]));
  // Codul intreg hotaraste in continuare singur, si langa alte cuvinte.
  assert.equal(cauta("jacheta T400")[0], "t400");
  assert.equal(scor("jacheta T400", "t400"), 4);
});

test("un cuvant scris lipit isi cauta bucatile ALATURI: „T160” nu mai aduce tricourile de 160 g", () => {
  assert.deepEqual(cauta("T160"), ["t160"]);
  assert.deepEqual(cauta("t160"), ["t160"]);
  assert.deepEqual(new Set(cauta("T16")), new Set(["t160", "t162"]), "inceputul de cod, cat se scrie");
  // Scris cu spatiu sunt doua cuvinte, ca pana acum: fiecare se cauta oriunde, iar „160” e si un cod intreg.
  assert.deepEqual(new Set(cauta("t 160")), new Set(["t160", "merino", "tricou"]));
  assert.equal(cauta("t 160").at(-1), "tricou", "cele doua gasite dupa cod, inaintea celui gasit pe cuvinte");

  assert.deepEqual(cauta("S3"), ["s3"], "nu orice produs cu un cuvant in s si un numar in 3 (masura 36, „si”)");
  assert.deepEqual(cauta("s3 src"), ["s3"]);
  assert.deepEqual(cauta("bocanci s3"), ["s3"]);
  assert.deepEqual(cauta("S1P"), ["s1p"]);
  assert.deepEqual(cauta("s1"), ["s1p"], "ultima bucata se poate scrie pe jumatate");
  assert.deepEqual(cauta("3XL"), ["t400"], "valoarea de varianta „3XL”, nu „36” langa „XL”");

  // Doua bucati scurte, niciuna de un singur caracter: tot alaturi.
  const scurte: SearchableProduct[] = [
    { id: "da", name: "Salopeta PW 36 clasica" },
    { id: "nu", name: "Salopeta PW clasica", optionValues: ["36", "38"] },
  ];
  assert.deepEqual(cautaIn(scurte, "pw36"), ["da"]);
  // O bucata din mijloc e un cuvant INTREG al produsului, nu inceputul unuia: „t” nu e „tricou”.
  const mijloc: SearchableProduct[] = [{ id: "nu", name: "Tricou 160 g alb" }, { id: "da", name: "Model T 160 alb" }];
  assert.deepEqual(cautaIn(mijloc, "t160"), ["da"]);
});

test("lipit, cu separator ori cu spatiu in textul produsului e acelasi lucru; ordinea bucatilor conteaza", () => {
  const catalog: SearchableProduct[] = [
    { id: "lipit", name: "Ulei motor 5W30 Castrol" },
    { id: "liniuta", name: "Ulei motor 5W-30 Mobil" },
    { id: "spatiu", name: "Ulei motor 5 W 30 Shell" },
    { id: "altul", name: "Ulei motor 10W30 Shell, bidon de 5 litri" },
    { id: "risipit", name: "Set 30 de chei W, 5 bucati" },
  ];
  assert.deepEqual(new Set(cautaIn(catalog, "5w30")), new Set(["lipit", "liniuta", "spatiu"]));
  assert.deepEqual(new Set(cautaIn(catalog, "5W-30")), new Set(["lipit", "liniuta", "spatiu"]),
    "„5w” e tot un cuvant lipit: „5” si „w” raman alaturi, „30” se cauta oriunde");
  assert.deepEqual(new Set(cautaIn(catalog, "5 w 30")), new Set(["lipit", "liniuta", "spatiu", "altul", "risipit"]),
    "scrise cu spatii sunt trei cuvinte, deci regula de pana acum: fiecare oriunde");

  const telefoane: SearchableProduct[] = [
    { id: "da", name: "Husa iPhone 8 Plus" },
    { id: "plural", name: "Husa iPhones 8" },
    { id: "nu", name: "Husa iPhone 14 in 8 culori" },
  ];
  assert.deepEqual(new Set(cautaIn(telefoane, "iphone8")), new Set(["da", "plural"]), "o greseala de tastare in bucata lunga se iarta");
  assert.deepEqual(new Set(cautaIn(telefoane, "iphone 8")), new Set(["da", "plural", "nu"]));
});

test("o bucata de cod nu taie un cuvant scris lipit: „T160” nu cere si codul „160”", () => {
  // Masurat pe catalogul adevarat: produsul cu codul „160” iesea la egalitate cu cel cautat, ba chiar inaintea lui.
  assert.ok(!cauta("T160").includes("merino"));
  assert.ok(!cauta("pw3 t160").includes("merino"));
  // Scris ca un cuvant de sine statator, „160” ramane un cod intreg si isi gaseste produsul.
  assert.equal(cauta("tricou 160")[0], "merino");
  assert.equal(scor("tricou 160", "merino"), 4);
  assert.deepEqual(cauta("160"), ["merino", "tricou"]);
  // Un cod scris cu separatori ramane un cod: bucatile se lipesc intre cuvinte INTREGI.
  const catalog = [P("vesta", "Vesta Half Mesh Hi-Vis", "C494-ORR S/M"), P("alta", "Vesta simpla", "494")];
  assert.deepEqual(cautaIn(catalog, "c494-orr s/m"), ["vesta"]);
  assert.deepEqual(cautaIn(catalog, "C494 ORR"), ["vesta"]);
  assert.deepEqual(cautaIn(catalog, "c494"), ["vesta"], "nu si produsul cu codul „494”");
  assert.deepEqual(cautaIn(catalog, "vesta 494"), ["alta"]);

  // La fel la un cuvant lipit care NU se ancoreaza (doua litere si un numar lung): „20471” din „en20471” nu e un cod cerut.
  const standard = [P("cod", "Vesta EN simpla", "20471")];
  assert.deepEqual(cautaIn(standard, "en20471"), []);
  assert.deepEqual(cautaIn(standard, "en 20471"), ["cod"], "scris separat, „20471” e un cuvant intreg, deci si un cod intreg");

  // Un cuvant lipit de LANGA un cod isi tine si el bucatile alaturi, ca la cautarea pe cuvinte.
  const bocanci = [P("s1p", "Bocanci Rebel S1P", "FW09", { category: "Bocanci", optionValues: ["36", "37"] })];
  assert.deepEqual(cautaIn(bocanci, "fw09 s1p"), ["s1p"]);
  assert.deepEqual(cautaIn(bocanci, "fw09 s3"), [], "„s” si „36” exista in produs, dar nu alaturi: nu e un S3");
});

test("doua litere langa un numar lung NU se ancoreaza: „en20471” gaseste si „EN ISO 20471”", () => {
  const catalog: SearchableProduct[] = [
    { id: "iso", name: "Vesta reflectorizanta EN ISO 20471 clasa 2" },
    { id: "lipit", name: "Vesta reflectorizanta EN20471" },
    { id: "alta", name: "Vesta simpla EN 471" },
  ];
  assert.deepEqual(new Set(cautaIn(catalog, "en20471")), new Set(["iso", "lipit"]));
  // Cu o bucata de un singur caracter se ancoreaza, oricat de lunga e cealalta.
  assert.deepEqual(cautaIn(catalog, "clasa2"), ["iso"]);
  assert.deepEqual(cautaIn([{ id: "a", name: "Masca FFP3, set de 2 bucati" }, { id: "b", name: "Masca FFP2" }], "ffp2"), ["b"]);
});

test("doua bucati LUNGI scrise lipit raman cum erau: fiecare se cauta oriunde", () => {
  const catalog: SearchableProduct[] = [
    { id: "a", name: "Tricou Nike, colectia 2024" },
    { id: "b", name: "Tricou 2024 Adidas" },
  ];
  assert.deepEqual(new Set(cautaIn(catalog, "tricou2024")), new Set(["a", "b"]));
});

test("cuvintele scrise, puse cap la cap, sunt exact cuvintele cautarii", () => {
  for (const q of ["PW3 Jacheta de iarna", "t160", "5W-30 ulei", "C494-ORR S/M", "ȘA-12 a/B", "iphone15pro max", "  3xl  ", "a1b2c3", "!!!", ""]) {
    assert.deepEqual(cuvinteScrise(q).flat(), tokenize(q), q);
  }
  assert.deepEqual(cuvinteScrise("PW3 Jachetă t160"), [["pw", "3"], ["jacheta"], ["t", "160"]]);
});

test("ce pleaca spre baza: doar cuvintele lipite facute NUMAI din bucati scurte", () => {
  assert.deepEqual(grupuriLipiteScurte("S3 bocanci pw3 t160 5w30 xl s1p en20471"), [["s", "3"], ["pw", "3"], ["5", "w", "30"], ["s", "1", "p"]],
    "„t160” si „en20471” au o bucata lunga (candidatii lor vin din vocabular), „xl” si „bocanci” nu sunt lipite");
  assert.deepEqual(grupuriLipiteScurte("jacheta de iarna"), []);
  assert.deepEqual(grupuriLipiteScurte(""), []);

  // Si chiar pleaca: fara cheia `lipite`, „S3” ar cere bazei 1.884 de candidati pe magazinul masurat, peste plafonul
  // ei pentru cautarile numai din cuvinte scurte, deci ar ramane pe calea veche. Proiectul n-are un client de baza
  // fals pentru drumul asta, deci se apara pe sursa.
  const server = readFileSync(path.resolve(process.cwd(), "src/lib/storefront/catalog/cauta-server.ts"), "utf8").replace(/\r\n/g, "\n");
  assert.match(server, /const lipite = grupuriLipiteScurte\(args\.q\);/);
  assert.match(server, /p_filtre: lipite\.length > 0 \? \{ \.\.\.args\.filtre, lipite \} : args\.filtre,/);
});

/*
 * ═══ BAZA SI MOTORUL SPUN ACELASI LUCRU DESPRE CUVINTELE SCURTE ═══
 *
 * Pe palierul server, baza alege candidatii, iar motorul de aici le da scorul: daca baza cere mai MULT decat motorul,
 * produsele se pierd tacut (chiar defectul reparat acum). Tiparele se citesc din fisierul de migratie, nu se rescriu
 * aici, si se incearca pe texte la intamplare contra motorului adevarat.
 */
const MIGRATIE = readFileSync(path.resolve(process.cwd(), "migrations/2027-02-21-cautarea-cu-cuvinte-scurte.sql"), "utf8").replace(/\r\n/g, "\n");

/** Tiparul din SQL al unui cuvant scurt si al unui cuvant lipit, cu bucatile de tipar luate din migratie. */
function tipareDinSql() {
  const litere = /when d\.w ~ '\^\[a-z\]\{1,2\}\$' then '([^']+)' \|\| d\.w/.exec(MIGRATIE)?.[1];
  const cifre = /when d\.w ~ '\^\[0-9\]\{1,2\}\$' then '([^']+)' \|\| d\.w/.exec(MIGRATIE)?.[1];
  const intre = /string_agg\(p\.x, '([^']+)' order by p\.n\)/.exec(MIGRATIE)?.[1];
  assert.ok(litere && cifre && intre, "tiparele nu se mai gasesc in migratie");
  const inceput = (w: string) => (/^[0-9]/.test(w) ? cifre : litere);
  return {
    cuvant: (w: string) => new RegExp(inceput(w) + w),
    grup: (piese: string[]) => new RegExp(inceput(piese[0]) + piese.join(intre)),
  };
}

/** Generator determinist: aceleasi texte la fiecare rulare. */
function zar(samanta: number) {
  let s = samanta >>> 0;
  return (n: number) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % n; };
}

test("SQL = motor: un cuvant scurt potriveste un cuvant al produsului care incepe cu el", () => {
  const { cuvant } = tipareDinSql();
  const d = zar(20261202);
  const ALFABET = ["a", "b", "s", "x", "1", "3", "0", " ", "-", ".", "/", "ș", "É"];
  let potrivite = 0;
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 2 + d(14) }, () => ALFABET[d(ALFABET.length)]).join("");
    const w = d(2) === 0
      ? Array.from({ length: 1 + d(2) }, () => ["a", "b", "s", "x"][d(4)]).join("")
      : Array.from({ length: 1 + d(2) }, () => ["1", "3", "0"][d(3)]).join("");
    const dinSql = cuvant(w).test(normalizeSearchText(text));
    const dinMotor = tokenize(text).some((t) => t.startsWith(w));
    assert.equal(dinSql, dinMotor, `„${w}” in „${text}”`);
    // Si prin motorul intreg, nu doar prin regula scrisa mai sus: un produs cu textul asta, cautat cu „w ” (cuvant incheiat).
    const gasit = queryProductSearchIndex(buildProductSearchIndex([{ id: "p", name: text }]), `${w} `)?.has("p") ?? false;
    assert.equal(gasit, dinMotor, `motorul, „${w}” in „${text}”`);
    if (dinSql) potrivite++;
  }
  assert.ok(potrivite > 400 && potrivite < 3600, `proba trebuie sa vada si potriviri, si nepotriviri: ${potrivite}`);
});

test("SQL = motor: un cuvant lipit din bucati scurte isi are bucatile alaturi, ultima ca inceput de cuvant", () => {
  const { grup } = tipareDinSql();
  const d = zar(471);
  const ALFABET = ["s", "p", "x", "1", "3", " ", "-", "/", "s", "3"];
  let potrivite = 0;
  const zgomot = () => Array.from({ length: d(8) }, () => ALFABET[d(ALFABET.length)]).join("");
  for (let i = 0; i < 4000; i++) {
    // Un cuvant lipit: bucati care alterneaza litere si cifre, fiecare de cel mult doua caractere.
    const cuLitere = d(2) === 0;
    const scris = Array.from({ length: 2 + d(2) }, (_, k) =>
      Array.from({ length: 1 + d(2) }, () => ((k % 2 === 0) === cuLitere ? ["s", "p", "x"][d(3)] : ["1", "3"][d(2)])).join("")).join("");
    const piese = grupuriLipiteScurte(scris);
    assert.equal(piese.length, 1, scris);
    // Jumatate din texte au cuvantul inauntru, cu bucatile lipite ori despartite de semne si cu orice in jur
    // (deci si lipit de alt cuvant, unde NU mai e acelasi cuvant); cealalta jumatate sunt zgomot curat.
    const text = d(2) === 0
      ? zgomot() + piese[0].map((x) => x + ["", "", " ", "-", "/", " - "][d(6)]).join("") + zgomot()
      : zgomot() + zgomot();
    const dinSql = grup(piese[0]).test(normalizeSearchText(text));
    const dinMotor = queryProductSearchIndex(buildProductSearchIndex([{ id: "p", name: text }]), `${scris} `)?.has("p") ?? false;
    assert.equal(dinSql, dinMotor, `„${scris}” in „${text}”`);
    if (dinSql) potrivite++;
  }
  assert.ok(potrivite > 100, `proba trebuie sa vada si potriviri: ${potrivite}`);
});

test("migratia: cuvintele lungi aleg candidatii si langa cele scurte; cele numai scurte au plafonul lor", () => {
  const candidati = MIGRATIE.slice(MIGRATIE.indexOf("function public.catalog_candidati"), MIGRATIE.indexOf("function public.catalog_cauta"));
  const cauta = MIGRATIE.slice(MIGRATIE.indexOf("function public.catalog_cauta"));

  // Defectul: cu un cuvant scurt in cautare, ramura pe cuvinte nu mai rula deloc.
  assert.doesNotMatch(candidati, /where length\(z\) < 3/);
  assert.match(candidati, /select distinct w from unnest\(coalesce\(p_cuvinte, '\{\}'::text\[\]\)\) w where length\(w\) >= 3/,
    "vocabularul incepe de la trei litere, ca in `catalog_reface_cuvinte`");
  assert.match(candidati, /having count\(\*\) = \(select count\(\*\) from cerute\)/);
  // Numai cuvinte scurte: se citeste textul, doar cand nu exista niciun cuvant lung.
  assert.match(candidati, /and not exists \(select 1 from cerute\)\s+and exists \(select 1 from scurte\)\s+and not exists \(select 1 from scurte s where s\.tipar is null or c\.cauta_norm !~ s\.tipar\)\s+and not exists \(select 1 from lipite l where c\.cauta_norm !~ l\.tipar\)/);
  assert.match(candidati, /jsonb_typeof\(p_filtre->'lipite'\) = 'array'/, "indiciul vine in filtre, deci semnatura functiei ramane");
  // Codurile raman cum erau (regula din 2027-01-31).
  assert.equal((candidati.match(/c\.coduri && bucati\.b/g) ?? []).length, 1);
  assert.equal((candidati.match(/where p ~ '\[0-9\]' and k like p \|\| '%'/g) ?? []).length, 1);

  assert.match(cauta, /if not exists \(select 1 from unnest\(coalesce\(p_cuvinte, '\{\}'::text\[\]\)\) w where length\(w\) >= 3\) then\s+v_plafon := least\(v_plafon, 600\);/);
  assert.doesNotMatch(cauta, /'cuvant_scurt', true/, "baza nu mai renunta la un cuvant scurt");
  assert.equal((cauta.match(/'cuvant_scurt', false/g) ?? []).length, 4, "campul ramane in toate raspunsurile: il citeste si codul vechi");
  assert.match(cauta, /b\.id in \(select privat\.magazinele_in_care_sunt_membru\(\)\)/, "poarta magazinului nepublicat, cu membrii echipei, ramane");
});

test("schema de referinta are aceleasi doua functii ca migratiile", () => {
  // Tiparele de mai sus se citesc din migratie; ce ruleaza in productie e ce spune schema de referinta (CI o compara cu baza).
  const referinta = readFileSync(path.resolve(process.cwd(), "migrations/000-schema-baseline.sql"), "utf8").replace(/\r\n/g, "\n");
  /*
   * `catalog_candidati` s-a mai schimbat o data dupa 2027-02-21, intr-un singur rand: produsele ascunse pentru stoc
   * se gasesc dupa codul exact (2027-03-07, eSAFE 10.12.2026). Restul corpului e acelasi, deci tiparele de mai sus,
   * citite din 2027-02-21, raman valabile; proba din `cautarea-ascunse-pentru-stoc.test.ts` o verifica rand cu rand.
   */
  const ultima = readFileSync(path.resolve(process.cwd(), "migrations/2027-03-07-cautarea-dupa-cod-si-fara-stoc.sql"), "utf8").replace(/\r\n/g, "\n");
  const corp = (sql: string, nume: string) => {
    const i = sql.search(new RegExp(`function public\\.${nume}\\(`, "i"));
    assert.ok(i >= 0, nume);
    const inceput = sql.indexOf("$function$", i);
    return sql.slice(inceput, sql.indexOf("$function$", inceput + 10));
  };
  assert.equal(corp(referinta, "catalog_candidati"), corp(ultima, "catalog_candidati"),
    "catalog_candidati: schema de referinta nu e cea din 2027-03-07");
  assert.equal(corp(referinta, "catalog_cauta"), corp(MIGRATIE, "catalog_cauta"),
    "catalog_cauta: schema de referinta nu e cea din 2027-02-21");
});
