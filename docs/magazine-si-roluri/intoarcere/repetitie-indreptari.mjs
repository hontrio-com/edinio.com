// REPETITIA MIGRATIEI DE INDREPTARI (`2027-02-19-mutarea-proprietatii-pana-la-capat.sql`) PE O BAZA GOALA.
//
// Ridica un Postgres in memorie (PGlite) din preludiul si schema de referinta ale depozitului (adica din schema
// productiei de azi, cu lucrarea „magazine si roluri” in ea), apoi:
//   1. ruleaza fisierul INTREG, intr-o tranzactie, cu verificarea corpurilor pornita, de doua ori;
//   2. cere ca inventarul bazei sa difere de cel de dinainte prin EXACT cele doua functii inlocuite, nimic altceva;
//   3. cere ca amprenta corpurilor din baza sa fie cea a textului din fisier (aceeasi cu demo si, apoi, cu productia);
//   4. ruleaza din nou migratia `2027-02-18-echipa-in-interfata.sql` (drumul de intoarcere al indreptarilor): functiile
//      revin la schema de dinainte; apoi indreptarile se pun la loc.
// Iese cu 0 numai daca toate au trecut. NU atinge nicio baza adevarata.
//
// CUM SE RULEAZA: ca `repetitie-pe-baza-goala.mjs`, de langa el (PGlite nu e o dependinta a proiectului):
//
//     mkdir <dosar temporar> && cd <dosar temporar>
//     npm init -y && npm install @electric-sql/pglite@0.6.1
//     cp <depozit>/docs/magazine-si-roluri/intoarcere/repetitie-indreptari.mjs .
//     node repetitie-indreptari.mjs <radacina depozitului>
//
// RULATA pe 01.12.2026, INAINTEA aplicarii in productie, peste schema de referinta de atunci (care avea functiile in
// forma migratiei echipei): toate verificarile au trecut. ⚠ Dupa ce indreptarile intra in productie si schema de
// referinta se regenereaza, baza ridicata din ea le are deja: pasul 2 nu mai gaseste nimic schimbat, iar verificarea
// „corpul de dinainte era cel al migratiei echipei” cade. Ca sa repeti intocmai, porneste de la schema de referinta
// de dinaintea lor (`git show 2f0bbabb:migrations/000-schema-baseline.sql`).
//
// Ce NU face: nu probeaza PURTAREA functiilor (ce randuri muta). Aceea se probeaza pe baza de proba, cu datele ei:
// `scripts/tests/proba-echipa.sql`, blocurile 2 si 3.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { fuzzystrmatch } from "@electric-sql/pglite/contrib/fuzzystrmatch";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

const [radacina] = process.argv.slice(2);
if (!radacina) { console.error("folosire: node repetitie-indreptari.mjs <radacina depozitului>"); process.exit(2); }
const citeste = (rel) => fs.readFileSync(path.join(radacina, rel), "utf8").replace(/\r\n/g, "\n");

const A4 = "migrations/2027-02-18-echipa-in-interfata.sql";
const A5 = "migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql";
const FUNCTII = ["aduce_planul_contului_la_zi", "muta_proprietatea_magazinului"];

// Inventarul e cel din `docs/magazine-si-roluri/intoarcere/repetitie-pe-baza-goala.mjs`, luat de acolo ca text.
const repetitie = citeste("docs/magazine-si-roluri/intoarcere/repetitie-pe-baza-goala.mjs");
const INVENTAR = repetitie.slice(repetitie.indexOf("const INVENTAR = `") + "const INVENTAR = `".length, repetitie.indexOf(") x`;") + ") x".length);

const unu = async (db, sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0];
const poza = async (db) => new Map((await db.query(INVENTAR)).rows.map((r) => [`${r.fel} ${r.nume}`, r.amprenta]));
let rau = 0;
function trebuie(ce, bine, detalii = []) {
  console.log(`${bine ? "bine" : "RAU "}  ${ce}`);
  for (const l of detalii.slice(0, 25)) console.log("        ", l);
  if (!bine) rau++;
}
async function ruleaza(db, nume, sql) {
  try { await db.exec("begin"); await db.exec(sql); await db.exec("commit"); }
  catch (e) { await db.exec("rollback").catch(() => {}); console.error(`CADE ${nume}: ${e.message}`); throw e; }
}
/** Amprenta corpului unei functii, asa cum e in fisier: textul dintre `as $function$` si `$function$;`. */
function amprentaDinFisier(sql, nume) {
  const f = sql.indexOf(`create or replace function public.${nume}(`);
  const a = sql.indexOf("as $function$", f) + "as $function$".length;
  return crypto.createHash("md5").update(sql.slice(a, sql.indexOf("$function$;", a)), "utf8").digest("hex");
}
const amprenteDinBaza = async (db) => Object.fromEntries((await db.query(
  `select p.proname, md5(p.prosrc) as a from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('${FUNCTII.join("','")}')`)).rows.map((r) => [r.proname, r.a]));

const db = new PGlite({ extensions: { fuzzystrmatch, pg_trgm, pgcrypto, unaccent, uuid_ossp } });
await db.waitReady;
console.log(String(await unu(db, "select version()")).slice(0, 44));
await db.exec(citeste("migrations/000-prelude-platforma.sql"));
const referinta = citeste("migrations/000-schema-baseline.sql").split("\n")
  .filter((l) => !/^create extension if not exists (pg_graphql|supabase_vault|pg_stat_statements) /.test(l)).join("\n");
const sectiuni = [];
let curenta = [];
for (const linie of referinta.split("\n")) {
  if (linie.startsWith("-- ── ")) { sectiuni.push(curenta.join("\n")); curenta = []; }
  curenta.push(linie);
}
sectiuni.push(curenta.join("\n"));
await db.exec("set check_function_bodies = off");
for (const [i, sql] of sectiuni.entries()) {
  try { await db.exec(sql); } catch (e) { console.error(`CADE schema de referinta, sectiunea ${i}: ${e.message}`); throw e; }
}
await db.exec("set check_function_bodies = on");

const inainte = await poza(db);
console.log(`schema de referinta: ${inainte.size} obiecte`);
trebuie("schema de referinta are deja lucrarea in ea (tabelele echipei si cele doua functii)",
  Number(await unu(db, "select count(*) from pg_tables where schemaname = 'public' and tablename in ('membri_magazin','abonamente_magazin','jurnal_magazin')")) === 3
  && Object.keys(await amprenteDinBaza(db)).length === 2);
const amprenteVechi = await amprenteDinBaza(db);

const sqlA5 = citeste(A5);
const sqlA4 = citeste(A4);
const cheie = (nume) => `functie public.${nume}(`;

await ruleaza(db, "indreptarile", sqlA5);
const dupa = await poza(db);
const adaugate = [...dupa.keys()].filter((k) => !inainte.has(k));
const disparute = [...inainte.keys()].filter((k) => !dupa.has(k));
const schimbate = [...dupa].filter(([k, v]) => inainte.has(k) && inainte.get(k) !== v).map(([k]) => k);
trebuie("indreptarile nu adauga si nu scot nimic", adaugate.length === 0 && disparute.length === 0, [...adaugate, ...disparute]);
trebuie("schimba exact cele doua functii", schimbate.length === 2 && FUNCTII.every((f) => schimbate.some((k) => k.startsWith(cheie(f)))), schimbate);

const amprenteNoi = await amprenteDinBaza(db);
for (const f of FUNCTII) {
  trebuie(`${f}: corpul din baza e cel din fisier (${amprentaDinFisier(sqlA5, f)})`, amprenteNoi[f] === amprentaDinFisier(sqlA5, f), [`baza: ${amprenteNoi[f]}`]);
  trebuie(`${f}: corpul de dinainte era cel al migratiei echipei (${amprentaDinFisier(sqlA4, f)})`, amprenteVechi[f] === amprentaDinFisier(sqlA4, f), [`baza: ${amprenteVechi[f]}`]);
}
trebuie("functiile se cheama in continuare doar de pe server",
  (await unu(db, `select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon', 'authenticated']) r
     where p.proname in ('${FUNCTII.join("','")}')`)) === false
  && (await unu(db, `select bool_and(has_function_privilege('service_role', p.oid, 'execute')) from pg_proc p where p.proname in ('${FUNCTII.join("','")}')`)) === true);

await ruleaza(db, "indreptarile, a doua oara", sqlA5);
const aDouaOara = await poza(db);
trebuie("rulate a doua oara nu schimba nimic", [...dupa].every(([k, v]) => aDouaOara.get(k) === v) && aDouaOara.size === dupa.size);

await ruleaza(db, "migratia echipei, din nou (drumul de intoarcere al indreptarilor)", sqlA4);
const intors = await poza(db);
trebuie("dupa migratia echipei rulata din nou: identic cu schema de referinta",
  intors.size === inainte.size && [...inainte].every(([k, v]) => intors.get(k) === v),
  [...inainte].filter(([k, v]) => intors.get(k) !== v).map(([k]) => k));

await ruleaza(db, "indreptarile, puse la loc", sqlA5);
const laLoc = await poza(db);
trebuie("indreptarile puse la loc: acelasi inventar ca prima oara", laLoc.size === dupa.size && [...dupa].every(([k, v]) => laLoc.get(k) === v));

await db.close();
console.log(rau === 0 ? "\nREPETITIA INDREPTARILOR: totul a trecut." : `\nREPETITIA INDREPTARILOR: ${rau} verificari cazute.`);
process.exitCode = rau === 0 ? 0 : 1;
