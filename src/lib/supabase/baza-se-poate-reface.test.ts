import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

/* ══════════════════════════════════════════════════════════════════════════
   BAZA TREBUIE SA SE POATA REFACE DIN BASELINE (08.09.2026)
   ══════════════════════════════════════════════════════════════════════════

   ⚠ CE S-A INTAMPLAT. Jobul de CI „schema se aplica pe o baza goala" cadea la pasul „2 functii",
   cu iesirea 3, de saptamani — si cadea la fel pe commiturile de dinaintea lucrarilor Pepita, deci
   nu era o regresie a nimanui, era un rosu pe care nu-l citise nimeni.

   Cauza: baseline-ul emite sectiunea FUNCTII INAINTEA sectiunii TABELE, iar din 166 de functii
   EXACT UNA numea un tip de tabela in semnatura:

       create or replace function public.edinio_revendica_conversii(limita integer)
       returns setof public.edinio_conversion_outbox

   Tabela nu exista inca in clipa aceea. Si nu ajuta `set check_function_bodies = off`: acolo se
   verifica CORPUL, iar aici pica TIPUL, care se rezolva oricum.

   ⚠ CE COSTA. Nu un job rosu. Procedura de refacere din `migrations/CITESTE-INTAI.md` — preludiu
   plus baseline — pur si simplu NU mergea. Adica exact lucrul pentru care baseline-ul exista.

   ⚠ DE CE O PROBA, SI NU DOAR REPARATIA. Reparatia tine pana cand cineva scrie a doua functie cu
   `returns setof <tabela>` — o forma perfect fireasca, pe care Postgres o accepta fara sa
   clipeasca si pe care nici `tsc`, nici testele, nici build-ul n-au cum s-o vada. Se vede abia
   in ziua in care chiar ai nevoie sa refaci baza, si atunci e prea tarziu.

   ⚠ CE NU ACOPERA. Proba citeste baseline-ul, deci vorbeste despre schema din Git. Ca productia
   e la fel o spune alt job („schema din Git = productie"), si ca fisierul chiar se aplica o
   spune jobul de restaurare. Astea trei impreuna sunt intrebarea intreaga; niciuna singura nu e.
*/

const baseline = readFileSync("migrations/000-schema-baseline.sql", "utf8");

/**
 * Baseline-ul taiat pe sectiuni, exact cum il taie CI-ul (`awk '/^-- ── /{n++}'`).
 *
 * ⚠ ACEEASI TAIETURA, DINADINS. O proba care si-ar inventa propria impartire ar putea trece peste
 * o schema pe care jobul de restaurare o refuza.
 */
function sectiuni(): { titlu: string; corp: string[] }[] {
  const out: { titlu: string; corp: string[] }[] = [{ titlu: "(antet)", corp: [] }];
  for (const linie of baseline.split("\n")) {
    if (linie.startsWith("-- ── ")) out.push({ titlu: linie.slice(6).split(" ─")[0].trim(), corp: [] });
    out[out.length - 1].corp.push(linie);
  }
  return out;
}

const SECTIUNI = sectiuni();
const indice = (titlu: string) => SECTIUNI.findIndex((s) => s.titlu === titlu);

test("⚠ baseline-ul are chiar sectiunile pe care le enumera CI-ul", () => {
  /*
   * Garda probei. Daca generatorul isi schimba marcajele, taietura de mai sus da o singura bucata
   * si TOATE probele de mai jos ar trece pe gol — chiar tiparul impotriva caruia exista.
   *
   * ⚠ Numarul se citeste din `.github/workflows/ci.yml` (05.12.2026), nu se mai cableaza si aici: jobul de
   * restaurare enumera fisierele pe NUMERE, deci o sectiune noua in baseline (COLATII si VALORI IMPLICITE PE
   * VEDERI, la lansarea `2027-02-27-generatorul-schemei-vederi-si-colatii.sql`) cere pasi noi acolo. Proba cade
   * aici, pe masina, inainte sa cada jobul.
   */
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const asteptate = Number(/^\s*asteptate=(\d+)\s*$/m.exec(ci)?.[1]);
  assert.ok(asteptate >= 17, "`asteptate=` nu s-a gasit in ci.yml (ori a scazut sub 17)");
  assert.equal(SECTIUNI.length, asteptate, "s-a schimbat numarul de sectiuni: actualizeaza `asteptate` si pasii din ci.yml");
  assert.ok(indice("FUNCTII") > 0, "sectiunea FUNCTII nu s-a gasit");
  assert.ok(indice("TABELE") > 0, "sectiunea TABELE nu s-a gasit");
});

test("⚠ FUNCTIILE se emit INAINTEA tabelelor, deci nu pot numi nicio tabela", () => {
  /* Asta e chiar ipoteza de care atarna proba urmatoare. Scrisa, ca sa nu se piarda. */
  assert.ok(indice("FUNCTII") < indice("TABELE"));
});

/** Numele tabelelor si vederilor din baseline, oricare ar fi schema. */
function tabeleSiVederi(): Set<string> {
  const nume = new Set<string>();
  for (const linie of baseline.split("\n")) {
    const t = linie.match(/^create table if not exists [a-z_]+\.([a-z0-9_]+) \(/);
    if (t) nume.add(t[1]);
    const v = linie.match(/^create or replace view [a-z_]+\.([a-z0-9_]+)/);
    if (v) nume.add(v[1]);
  }
  return nume;
}

/** Bucatile despartite de virgule de la nivelul de sus (`numeric(10,2)` ramane intreg). */
function imparteLaVirgule(s: string): string[] {
  const out: string[] = [];
  let adanc = 0;
  let curent = "";
  for (const c of s) {
    if (c === "(") adanc++;
    if (c === ")") adanc--;
    if (c === "," && adanc === 0) { out.push(curent); curent = ""; continue; }
    curent += c;
  }
  if (curent.trim()) out.push(curent);
  return out;
}

/**
 * Din `p_business_id uuid` ramane `uuid`; din `limita integer` ramane `integer`.
 *
 * ⚠ SE ARUNCA PRIMUL CUVANT, si nu din comoditate: el e NUMELE argumentului (sau al coloanei, in
 * `returns table(...)`), iar un argument are voie sa se cheme ca o tabela. Fara aruncarea asta,
 * un `orders jsonb` ar fi fost raportat drept „functia numeste tabela orders".
 */
function tipulDin(bucata: string): string {
  const cuvinte = bucata.trim().split(/\s+/).filter(Boolean);
  return cuvinte.length > 1 ? cuvinte.slice(1).join(" ") : bucata.trim();
}

test("⚠ nicio functie nu numeste un tip de TABELA in semnatura", () => {
  const tabele = tabeleSiVederi();
  assert.ok(tabele.size > 60, `citite doar ${tabele.size} tabele: proba n-are pe cine cadea`);

  const linii = SECTIUNI[indice("FUNCTII")].corp;
  const vinovate: string[] = [];
  let vazute = 0;

  for (let i = 0; i < linii.length; i++) {
    const antet = linii[i].match(/^CREATE OR REPLACE FUNCTION [a-z_]+\.([a-z0-9_]+)\((.*)\)$/);
    if (!antet) continue;
    vazute++;

    const retur = (linii[i + 1] ?? "").trim();
    assert.match(retur, /^RETURNS /, `functia ${antet[1]} n-are RETURNS pe linia urmatoare`);

    const bucati = imparteLaVirgule(antet[2]).map(tipulDin);
    const r = retur.replace(/^RETURNS\s+/, "").replace(/^SETOF\s+/, "");
    if (r.toUpperCase().startsWith("TABLE(")) {
      bucati.push(...imparteLaVirgule(r.slice("TABLE(".length, -1)).map(tipulDin));
    } else {
      bucati.push(r);
    }

    for (const bucata of bucati) {
      for (const cuvant of bucata.match(/[a-z_][a-z0-9_]*/g) ?? []) {
        if (tabele.has(cuvant)) vinovate.push(`${antet[1]} → ${bucata.trim()}`);
      }
    }
  }

  assert.ok(vazute > 100, `citite doar ${vazute} functii: proba n-are pe cine cadea`);
  assert.deepEqual(vinovate, [],
    "semnatura numeste o tabela care inca nu exista cand se aplica sectiunea FUNCTII; "
    + "scrie coloanele cu `returns table (...)`, ca in 2026-12-30-conversiile-isi-scriu-coloanele.sql");
});

/* ══════════════════════════════════════════════════════════════════════════
   COLATIILE SI VALORILE IMPLICITE ALE VEDERILOR (05.12.2026)
   ══════════════════════════════════════════════════════════════════════════

   Doua lucruri din productie nu intrau in baseline, fiindca generatorul nu le citea: colatia
   `public.ro_numeric` (numita de `catalog_pagina`, care pe o baza refacuta cadea la PRIMA cerere) si cele 40
   de valori implicite ale vederii `public.store_settings` (fara ele, un insert prin vedere trimite NULL
   declansatorului). Reparatia e in generator, deci intra in baseline abia dupa ce migratia ajunge in
   productie si baseline-ul se regenereaza.

   ⚠ PROBA SE COMUTA SINGURA, dupa locul migratiei, si nu e un prag ridicat: inainte de lansare cere ca golul
   sa fie EXACT cel stiut (o colatie noua nefacuta, ori o vedere noua cu valori implicite, tot cade) si ca
   migratia sa astepte in `docs/schema/`. Dupa lansare (fisierul mutat in `migrations/`) cere golul zero.
*/
const MIGRATIA = "2027-02-27-generatorul-schemei-vederi-si-colatii.sql";
const LANSATA = existsSync(`migrations/${MIGRATIA}`);

/** `schema.colatie` pentru fiecare `collate schema.nume` scris in baseline (cele de sistem, ca `"C"`, nu intra). */
function colatiiNumite(): Set<string> {
  const out = new Set<string>();
  for (const m of baseline.matchAll(/\bcollate\s+(public|privat)\.([a-z0-9_]+)/gi)) out.add(`${m[1].toLowerCase()}.${m[2].toLowerCase()}`);
  return out;
}

test("⚠⚠ orice colatie numita in baseline e si CREATA de el", () => {
  const numite = colatiiNumite();
  assert.ok(numite.has("public.ro_numeric"), "`collate public.ro_numeric` nu mai apare: proba n-are pe cine cadea");
  const lipsa = [...numite].filter((c) => !baseline.includes(`create collation if not exists ${c} `)).sort();
  if (LANSATA) {
    assert.deepEqual(lipsa, [], "baseline-ul numeste colatii pe care nu le creeaza; regenereaza-l dupa migratie");
  } else {
    assert.deepEqual(lipsa, ["public.ro_numeric"], "golul nu mai e cel stiut: o colatie NOUA lipseste din baseline");
    assert.ok(existsSync(`docs/schema/${MIGRATIA}`), `migratia ${MIGRATIA} trebuie sa astepte in docs/schema/`);
  }
});

test("⚠⚠ vederea `public.store_settings` isi pastreaza in baseline valorile implicite ale tabelului", () => {
  /* Coloanele cu `default` ale tabelului din spatele vederii, citite din chiar `create table`-ul lui. */
  const tabel = /create table if not exists privat\.store_settings \(\n([\s\S]*?)\);\n/.exec(baseline);
  assert.ok(tabel, "`create table if not exists privat.store_settings` nu s-a gasit");
  const cuDefault = tabel![1].split(",\n").map((l) => l.trim())
    .filter((l) => / default /.test(l) && !/ generated /.test(l))
    .map((l) => l.split(" ")[0].replace(/"/g, ""));
  assert.ok(cuDefault.length >= 30, `citite doar ${cuDefault.length} coloane cu valoare implicita`);

  const puse = new Set([...baseline.matchAll(/^alter view public\.store_settings alter column ([a-z0-9_]+) set default /gm)].map((m) => m[1]));
  const lipsa = cuDefault.filter((c) => !puse.has(c));
  if (LANSATA) {
    assert.deepEqual(lipsa, [], "vederea din baseline pierde valori implicite: un insert prin ea ar trimite NULL");
  } else {
    assert.equal(puse.size, 0, `baseline-ul are deja ${puse.size} valori implicite pe vedere: muta migratia in migrations/`);
    assert.ok(existsSync(`docs/schema/${MIGRATIA}`), `migratia ${MIGRATIA} trebuie sa astepte in docs/schema/`);
  }
});
