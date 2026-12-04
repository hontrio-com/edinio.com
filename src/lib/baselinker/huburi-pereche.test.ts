import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/*
 * DOUA HUBURI, ACELEASI PORTI (04.12.2026).
 *
 * O comanda a vitrinei procesata in easySales sau in BaseLinker are factura si AWB-ul ACOLO. Fiecare loc din Edinio
 * care ar emite a doua oara (casele de facturare, facturarea automata, AWB-ul propriu, loturile, returul curierului,
 * starea din panou) intreaba de amandoua. Paza de aici: oriunde codul intreaba de easySales, intreaba si de
 * BaseLinker, de tot atatea ori. Un loc nou care uita al doilea hub cade aici, nu la prima factura dubla.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const citeste = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

function fisiere(dir: string): string[] {
  const out: string[] = [];
  for (const nume of readdirSync(path.join(RADACINA, dir))) {
    const rel = `${dir}/${nume}`;
    if (statSync(path.join(RADACINA, rel)).isDirectory()) out.push(...fisiere(rel));
    else if (/\.(ts|tsx)$/.test(nume) && !/\.test\.tsx?$/.test(nume)) out.push(rel);
  }
  return out;
}

/* Definitiile, nu folosirile: aici se scrie regula, nu se intreaba. Si cererea de anulare din contul
   cumparatorului, care doar ALEGE anuntul (BaseLinker, altfel easySales): motivul `procesata-extern` l-a dat deja
   baza, pentru amandoua. */
const DEFINITII = new Set([
  "src/lib/orders/origin.ts", "src/lib/easysales/paza.ts", "src/lib/baselinker/paza.ts", "src/lib/cont/anulare.ts",
]);
const PERECHI: [string, string][] = [
  ["procesataInEasySales(", "procesataInBaseLinker("],
  ["refuzaStareaEasySales(", "refuzaStareaBaseLinker("],
  ["refuzaModificareaEasySales(", "refuzaModificareaBaseLinker("],
];

test("oriunde se intreaba de easySales, se intreaba si de BaseLinker, de tot atatea ori", () => {
  const nepereche: string[] = [];
  let locuri = 0;
  for (const f of fisiere("src")) {
    if (DEFINITII.has(f) || f.startsWith("src/lib/easysales/") || f.startsWith("src/lib/baselinker/")) continue;
    const s = citeste(f);
    for (const [es, bl] of PERECHI) {
      const a = s.split(es).length - 1;
      const b = s.split(bl).length - 1;
      locuri += a;
      if (a !== b) nepereche.push(`${f}: ${es} de ${a} ori, ${bl} de ${b} ori`);
    }
  }
  assert.deepEqual(nepereche, []);
  assert.ok(locuri >= 18, `prea putine locuri gasite (${locuri}); s-a mutat regula?`);
});

test("stampila BaseLinker se pune DUPA cea easySales (declansatorii pornesc in ordinea numelui)", () => {
  const m = citeste("docs/marketplace/migratii/2027-02-24-baselinker.sql");
  assert.match(m, /create trigger hub_baselinker_stampileaza before insert on public\.orders/);
  assert.ok("hub_baselinker_stampileaza" > "easysales_stampileaza_comanda");
  /* Si nu se stampileaza o comanda deja a easySales, nici una de marketplace. */
  assert.match(m, /if p_order_source \? 'easysales' then\s+return false;/);
  assert.match(m, /p_order_source -> 'marketplace'/);
});

test("trimiterea: un raspuns nesigur se CAUTA la ei inainte de orice retrimitere", () => {
  const s = citeste("src/lib/baselinker/sync.ts");
  const cauta = s.indexOf("const g = await cautaComandaLaEi(");
  const inapoi = s.indexOf('{ stare: "de_trimis", cautari: 0, in_curs_la: null, incercari: n.incercari + 1');
  assert.ok(cauta > 0 && inapoi > cauta, "intoarcerea la `de_trimis` nu mai e dupa cautare");
  /* Tokenul refuzat si socoteala noastra: cererea n-a ajuns, deci comanda se elibereaza; orice alt nesigur ramane `in_curs`. */
  assert.match(s, /if \(r\.verdict === "chei" \|\| r\.cod === "LIMITA_LOCALA"\) \{/);
});

test("cumparatorul nu-si anuleaza din cont o comanda BaseLinker: e `procesata-extern`, iar comerciantul afla", () => {
  const m = citeste("docs/marketplace/migratii/2027-02-24-baselinker.sql");
  assert.match(m, /coalesce\(\(o\.order_source -> ''baselinker'' ->> ''stapan''\) = ''baselinker'', false\)\) as es/);
  assert.match(citeste("src/lib/cont/anulare.ts"), /procesataInBaseLinker\(o\.order_source\)[\s\S]*anuntaBaseLinker\(/);
});
