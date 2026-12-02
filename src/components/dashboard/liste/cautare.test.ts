import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deTrimis, laRaspuns, stareaDeInceput, type StareCautare } from "./cautare";

/*
  Campul de cautare al listelor din panou (Comenzi, Retururi, Decontări, Produse), intre ce scrie
  omul si ce raspunde adresa.

  Ce pazesc probele: spatiul scris intre doua cuvinte. Pana pe 02.12.2026, cine scria „veioza”,
  apoi un spatiu, si facea o pauza de jumatate de secunda ramanea cu „veiozaopal” dupa al doilea
  cuvant. Vazut in browser, la pagina de Produse; defectul era in piesa comuna, deci si la Comenzi.
*/

/** Ce face carligul intr-o trecere: adresa aduce `q`, apoi se hotaraste ce pleaca. */
function pas(stare: StareCautare, q: string): { stare: StareCautare; pleaca: string | null } {
  const dupa = laRaspuns(stare, q);
  return { stare: dupa, pleaca: deTrimis(dupa.text, q) };
}

/** Omul scrie in camp. */
const scrie = (stare: StareCautare, text: string): StareCautare => ({ ...stare, text });
/** Trec cele 400 ms: textul pleaca spre adresa. */
const trimite = (stare: StareCautare, text: string): StareCautare => ({ ...stare, trimis: text });

test("⚠ spatiul scris dupa un cuvant nu se pierde cand raspunde serverul", () => {
  let s = stareaDeInceput("");
  /* „veioza ” (cu spatiu), apoi o pauza: pleaca fara spatiu. */
  s = scrie(s, "veioza ");
  let p = pas(s, "");
  assert.equal(p.pleaca, "veioza");
  s = trimite(p.stare, "veioza");
  /* Serverul raspunde cu ce a primit: campul NU se atinge, spatiul e tot acolo. */
  p = pas(s, "veioza");
  assert.equal(p.stare.text, "veioza ");
  assert.equal(p.pleaca, null, "un spatiu la capat nu e o cautare noua");
  /* Al doilea cuvant se scrie dupa spatiu, nu lipit de primul. */
  s = scrie(p.stare, "veioza opal");
  p = pas(s, "veioza");
  assert.equal(p.pleaca, "veioza opal");
});

test("un spatiu scris la capat nu porneste nicio cerere", () => {
  const s = scrie(stareaDeInceput("ana"), "ana ");
  assert.equal(pas(s, "ana").pleaca, null);
  assert.equal(deTrimis("  ana  ", "ana"), null);
  assert.equal(deTrimis("ana pop", "ana"), "ana pop");
});

test("⚠ o litera scrisa cat se astepta raspunsul nu e stearsa de el", () => {
  let s = scrie(stareaDeInceput(""), "lum");
  s = trimite(s, "lum");
  /* Intre timp omul a mai scris: raspunsul la „lum” gaseste „luman” in camp. */
  s = scrie(s, "luman");
  const p = pas(s, "lum");
  assert.equal(p.stare.text, "luman");
  assert.equal(p.pleaca, "luman");
});

test("adresa schimbata din alta parte (Inapoi, „Șterge filtrele”) e urmata de camp", () => {
  let s = scrie(stareaDeInceput(""), "ana");
  s = trimite(s, "ana");
  s = pas(s, "ana").stare;
  /* „Șterge filtrele”: adresa ramane fara cautare, campul se goleste. */
  let p = pas(s, "");
  assert.deepEqual(p.stare, { text: "", vazut: "", trimis: "" });
  assert.equal(p.pleaca, null);
  /* Inapoi din browser, la o cautare mai veche: campul o arata. */
  p = pas(p.stare, "pop");
  assert.equal(p.stare.text, "pop");
  assert.equal(p.pleaca, null);
});

test("golirea campului scoate cautarea din adresa", () => {
  const s = scrie(stareaDeInceput("ana"), "");
  assert.equal(pas(s, "ana").pleaca, "");
});

test("textul scurtat de server ajunge in camp, si nu se mai trimite la nesfarsit", () => {
  const lung = "x".repeat(100);
  let s = scrie(stareaDeInceput(""), lung);
  s = trimite(s, lung);
  /* Serverul tine doar primele 80 de semne: adresa intoarce altceva decat s-a trimis. */
  const scurt = lung.slice(0, 80);
  const p = pas(s, scurt);
  assert.equal(p.stare.text, scurt);
  assert.equal(p.pleaca, null);
});

test("aceeasi adresa, vazuta a doua oara, nu schimba nimic", () => {
  const s = scrie(stareaDeInceput("ana"), "ana p");
  assert.equal(laRaspuns(s, "ana"), s, "starea neschimbata trebuie sa fie acelasi obiect: altfel carligul ar redesena la nesfarsit");
});

test("carligul listelor foloseste regulile de aici, nu o a doua copie", () => {
  const navigare = readFileSync("src/components/dashboard/liste/navigare.tsx", "utf8").replace(/\r\n/g, "\n");
  assert.ok(navigare.includes('import { deTrimis, laRaspuns, stareaDeInceput } from "./cautare";'));
  assert.ok(navigare.includes("const dupaAdresa = laRaspuns(stare, filtre.q);"));
  assert.ok(navigare.includes("const deDus = deTrimis(dupaAdresa.text, filtre.q);"));
  assert.ok(navigare.includes("mergiLa({ q: deDus, page: 1 }, { inlocuieste: true });"));
  /* Forma veche trimitea textul cum era, cu spatiul de la capat. */
  assert.equal(navigare.includes("mergiLa({ q: text, page: 1 }"), false);
});
