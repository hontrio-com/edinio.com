// REPETITIA MIGRATIILOR PE O BAZA GOALA (etapa E9 din docs/magazine-si-roluri/PLAN.md, capitolul 8.8: „toate migratiile
// aplicate, in ordine, pe o baza goala refacuta din baseline, cu drumul de intoarcere probat pentru fiecare”).
//
// Ridica un Postgres in memoria procesului (PGlite), ii pune preludiul si schema de referinta din depozit, pe sectiuni,
// ca jobul din `.github/workflows/ci.yml`, apoi:
//   1. ruleaza cele patru migratii ale lucrarii, in ordine, exact cum sunt scrise in fisiere, fiecare de DOUA ori
//      (a doua rulare nu are voie sa schimbe nimic);
//   2. compara amprentele rolurilor din baza cu cele din cod (aceeasi interogare care se ruleaza pe productie la lansare);
//   3. ruleaza `scoaterea-migratiilor.sql`, sectiune cu sectiune: dupa fiecare, inventarul bazei trebuie sa fie IDENTIC
//      cu cel de dinaintea migratiei scoase, iar dupa ultima, cu schema de referinta;
//   4. ruleaza migratiile din nou, dupa intoarcere: acelasi inventar ca prima oara.
// Iese cu 0 numai daca toate au trecut. NU atinge nicio baza adevarata.
//
// CUM SE RULEAZA. PGlite nu e o dependinta a proiectului, deci scriptul se ruleaza dintr-un dosar temporar:
//
//     mkdir <dosar temporar> && cd <dosar temporar>
//     npm init -y && npm install @electric-sql/pglite@0.6.1
//     cp <depozit>/docs/magazine-si-roluri/intoarcere/repetitie-pe-baza-goala.mjs .
//     (in depozit)  npm run -s roluri-amprente > <dosar temporar>/amprente.txt
//     node repetitie-pe-baza-goala.mjs <radacina depozitului> amprente.txt
//
// ⚠ PGlite 0.6.1 e Postgres 19; productia e 17.6. Migratiile au rulat toate si pe baza demo (17.6), bucata cu bucata.
// Ce aduce in plus repetitia: fisierele INTREGI (cu randurile `drop ... if exists`, pe care demo nu le-a rulat: acolo
// conectorul cere confirmarea omului pentru ele), in ORDINE, peste functiile din productie, nu peste cele de pe demo
// (migratia rolurilor schimba un rand in patru functii existente si se opreste daca nu-l gaseste).
// ⚠ Postgres 18+ tine NOT NULL ca rand in catalogul de constrangeri; la o comparatie cu o baza pe 17 randurile acelea
// (`..._not_null`) apar „doar aici”. Nulitatea fiecarei coloane e deja in amprenta coloanei.
//
// DE RULAT DIN NOU inaintea lansarii, daca `migrations/000-schema-baseline.sql` s-a regenerat intre timp.
//
// ⚠ DUPA LANSARE (01.12.2026): migratiile sunt aplicate in productie si stau in `migrations/`, iar schema de referinta
// le cuprinde deja. Rulata peste schema de azi, repetitia nu mai pleaca de la „baza dinaintea lucrarii”: pasul 1 nu
// mai are ce adauga, iar pasul 3 compara cu o schema care are deja lucrarea in ea. Ca sa repeti drumul de intoarcere,
// porneste de la schema de referinta dinaintea lansarii (`git show ffe46b32:migrations/000-schema-baseline.sql`).
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { fuzzystrmatch } from "@electric-sql/pglite/contrib/fuzzystrmatch";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

const [radacina, fisierAmprente] = process.argv.slice(2);
if (!radacina || !fisierAmprente) {
  console.error("folosire: node repetitie-pe-baza-goala.mjs <radacina depozitului> <iesirea lui `npm run -s roluri-amprente`>");
  process.exit(2);
}
const citeste = (rel) => fs.readFileSync(path.join(radacina, rel), "utf8").replace(/\r\n/g, "\n");

const MIGRATII = [
  ["A1", "migrations/2027-02-15-abonament-pe-magazin.sql"],
  ["A2", "migrations/2027-02-16-date-pe-magazin.sql"],
  ["A3", "migrations/2027-02-17-roluri-in-baza.sql"],
  ["A4", "migrations/2027-02-18-echipa-in-interfata.sql"],
];
const INTOARCERE = "docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql";

/*
 * INVENTARUL: fiecare obiect din `public` si `privat`, cu o amprenta a definitiei lui. Prima parte (pana la
 * „drept-pe-tabel”) merge neschimbata si pe o baza adevarata, pentru comparatie (pe demo si pe productie s-a rulat
 * cu `string_agg`, ca rezultatul sa fie un singur text).
 */
const INVENTAR = `
select fel, nume, amprenta from (
  select 'coloana' as fel, c.table_schema || '.' || c.table_name || '.' || c.column_name as nume,
         md5(coalesce(c.udt_name, '') || '|' || c.is_nullable || '|' || coalesce(c.column_default, '')) as amprenta
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = (select oid from pg_namespace where nspname = c.table_schema) and k.relkind = 'r'
   where c.table_schema in ('public', 'privat')
  union all
  select 'functie', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         md5(p.prosrc || '|' || p.prosecdef::text || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' || pg_get_function_result(p.oid)
             || '|' || has_function_privilege('anon', p.oid, 'execute')::text || has_function_privilege('authenticated', p.oid, 'execute')::text
             || has_function_privilege('service_role', p.oid, 'execute')::text)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'privat') and p.prokind = 'f'
  union all
  select 'declansator', n.nspname || '.' || c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid))
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not t.tgisinternal and n.nspname in ('public', 'privat')
  union all
  select 'index', schemaname || '.' || indexname, md5(indexdef) from pg_indexes where schemaname in ('public', 'privat')
  union all
  select 'constrangere', n.nspname || '.' || c.relname || '.' || k.conname, md5(k.contype::text || '|' || pg_get_constraintdef(k.oid))
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'privat')
  union all
  select 'regula', schemaname || '.' || tablename || '.' || policyname, md5(cmd || '|' || array_to_string(roles, ',') || '|' || permissive)
    from pg_policies where schemaname in ('public', 'privat')
  union all
  select 'drept-pe-tabel', n.nspname || '.' || c.relname,
         md5(c.relrowsecurity::text || '|' ||
             (select coalesce(string_agg(r || ':' || p || ':' || has_table_privilege(r, c.oid, p)::text, ',' order by r, p), '')
                from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p))
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'privat') and c.relkind = 'r'
  union all
  select 'secventa', n.nspname || '.' || c.relname, md5('s') from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'S' and n.nspname in ('public', 'privat')
  union all
  select 'vedere', schemaname || '.' || viewname, md5(definition) from pg_views where schemaname in ('public', 'privat')
  union all
  select 'drept-pe-coloana', table_schema || '.' || table_name || '.' || column_name || ':' || grantee || ':' || privilege_type, md5('c')
    from information_schema.column_privileges
   where table_schema in ('public', 'privat') and grantee in ('anon', 'authenticated')
     and table_name in ('notifications', 'invoices', 'email_automations', 'businesses')
) x`;

const unu = async (db, sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0];
const poza = async (db) => new Map((await db.query(INVENTAR)).rows.map((r) => [`${r.fel} ${r.nume}`, r.amprenta]));
const peFel = (chei) => Object.entries(chei.reduce((a, k) => { const f = k.split(" ")[0]; a[f] = (a[f] ?? 0) + 1; return a; }, {})).map(([f, n]) => `${f} ${n}`).join(", ");

function difera(asteptata, acum) {
  const d = [];
  for (const [k, v] of asteptata) { if (!acum.has(k)) d.push(`lipseste acum: ${k}`); else if (acum.get(k) !== v) d.push(`altfel acum:   ${k}`); }
  for (const k of acum.keys()) if (!asteptata.has(k)) d.push(`a ramas:       ${k}`);
  return d;
}

let rau = 0;
function trebuie(ce, bine, detalii = []) {
  console.log(`${bine ? "bine" : "RAU "}  ${ce}`);
  for (const l of detalii.slice(0, 25)) console.log("        ", l);
  if (!bine) rau++;
}
const laFel = (ce, asteptata, acum) => { const d = difera(asteptata, acum); trebuie(ce, d.length === 0, d); };

/** Ruleaza un text SQL intr-o singura tranzactie, cum ruleaza unealta de migratii un fisier. */
async function ruleaza(db, nume, sql) {
  try {
    await db.exec("begin");
    await db.exec(sql);
    await db.exec("commit");
  } catch (e) {
    await db.exec("rollback").catch(() => {});
    console.error(`CADE ${nume}: ${e.message}`);
    if (e.position) console.error("  langa:", sql.slice(Math.max(0, Number(e.position) - 300), Number(e.position) + 160));
    throw e;
  }
}

// ───────────────────────────── baza goala, din schema de referinta ─────────────────────────────
const db = new PGlite({ extensions: { fuzzystrmatch, pg_trgm, pgcrypto, unaccent, uuid_ossp } });
await db.waitReady;
console.log(String(await unu(db, "select version()")).slice(0, 44));
await db.exec(citeste("migrations/000-prelude-platforma.sql"));

// Trei extensii ale platformei nu exista pe un Postgres obisnuit; jobul din CI le scoate la fel.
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
  try { await db.exec(sql); }
  catch (e) { console.error(`CADE schema de referinta, sectiunea ${i}: ${e.message}`); throw e; }
}
// Migratiile se ruleaza cu verificarea corpurilor pornita, ca in unealta de migratii.
await db.exec("set check_function_bodies = on");

const poze = { referinta: await poza(db) };
console.log(`schema de referinta: ${sectiuni.length} sectiuni, ${poze.referinta.size} obiecte (${peFel([...poze.referinta.keys()])})`);
trebuie("schema de referinta chiar s-a construit (peste 150 de tabele, peste 100 de reguli)",
  Number(await unu(db, "select count(*) from pg_tables where schemaname in ('public','privat')")) > 150
  && Number(await unu(db, "select count(*) from pg_policies where schemaname in ('public','privat')")) > 100);

// ───────────────────────────── 1. migratiile, in ordine, fiecare de doua ori ─────────────────────────────
let inainte = poze.referinta;
for (const [eticheta, rel] of MIGRATII) {
  await ruleaza(db, `migratia ${eticheta}`, citeste(rel));
  const dupa = await poza(db);
  const adaugate = [...dupa.keys()].filter((k) => !inainte.has(k));
  const schimbate = [...dupa].filter(([k, v]) => inainte.has(k) && inainte.get(k) !== v).map(([k]) => k);
  const disparute = [...inainte.keys()].filter((k) => !dupa.has(k));
  console.log(`${eticheta}: adauga ${adaugate.length} (${peFel(adaugate)}); schimba ${schimbate.length}${schimbate.length ? `: ${schimbate.map((k) => k.split(" ")[1]).join(", ")}` : ""}`);
  if (eticheta === "A2") {
    /*
     * Singura STRANGERE din toata lucrarea: din browser, pe `notifications` se mai poate scrie doar `is_read` (pana la
     * A2, omul isi putea rescrie orice coloana a propriilor notificari). Dispar exact drepturile acelea, nimic altceva.
     */
    const deScos = /^drept-pe-coloana public\.notifications\.[a-z_]+:(anon|authenticated):UPDATE$/;
    trebuie("A2 scoate doar dreptul de a rescrie din browser coloanele notificarilor",
      disparute.length > 0 && disparute.every((k) => deScos.test(k)), disparute.filter((k) => !deScos.test(k)));
    trebuie("...iar `is_read` ramane de scris pentru omul logat, nu si pentru vizitator",
      dupa.has("drept-pe-coloana public.notifications.is_read:authenticated:UPDATE")
      && !dupa.has("drept-pe-coloana public.notifications.is_read:anon:UPDATE")
      && ![...dupa.keys()].some((k) => deScos.test(k) && !k.includes(".is_read:authenticated:")));
  } else {
    trebuie(`${eticheta} nu scoate nimic din ce exista`, disparute.length === 0, disparute);
  }
  await ruleaza(db, `migratia ${eticheta}, a doua oara`, citeste(rel));
  laFel(`${eticheta} rulata a doua oara nu schimba nimic`, dupa, await poza(db));
  poze[eticheta] = dupa;
  inainte = dupa;
}

// ───────────────────────────── 2. amprentele rolurilor ─────────────────────────────
const text = fs.readFileSync(fisierAmprente, "utf8").replace(/\r\n/g, "\n");
const amprenteCod = JSON.parse(text.slice(text.indexOf("{"), text.indexOf("}") + 1));
const dinBaza = (await db.query(text.slice(text.indexOf("\nselect") + 1))).rows[0];
trebuie("amprentele rolurilor din baza sunt cele din cod (permisiuni, roluri, reguli, coloane)",
  Object.keys(amprenteCod).length === 4 && Object.keys(amprenteCod).every((k) => amprenteCod[k] === dinBaza[k]),
  [`cod:  ${JSON.stringify(amprenteCod)}`, `baza: ${JSON.stringify(dinBaza)}`]);
trebuie("120 de reguli pentru membri si 5 roluri de sistem",
  Number(await unu(db, "select count(*) from pg_policies where policyname in ('membri_citesc','membri_adauga','membri_modifica','membri_sterg')")) === 120
  && Number(await unu(db, "select count(*) from public.roluri_magazin where business_id is null")) === 5);
trebuie("functiile echipei nu se pot chema din browser",
  (await unu(db, `select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon', 'authenticated']) r
     where p.proname in ('accepta_invitatia_in_echipa', 'muta_proprietatea_magazinului', 'aduce_planul_contului_la_zi',
                         'copiaza_abonamentele_de_pe_cont', 'compara_abonamentele', 'pune_magazinul_pe_datele_contului')`)) === false);

// ───────────────────────────── 3. drumul de intoarcere ─────────────────────────────
const bucati = citeste(INTOARCERE).split(/^-- ═══ SCOATEREA (A\d) .*$/m);
const scoatere = {};
for (let i = 1; i < bucati.length; i += 2) scoatere[bucati[i]] = bucati[i + 1];
trebuie("fisierul de intoarcere are cele patru sectiuni, in ordinea rularii", Object.keys(scoatere).join(",") === "A4,A3,A2,A1");

for (const [eticheta, asteptata, numeStare] of [
  ["A4", poze.A3, "starea de dupa A3"],
  ["A3", poze.A2, "starea de dupa A2"],
  ["A2", poze.A1, "starea de dupa A1"],
  ["A1", poze.referinta, "SCHEMA DE REFERINTA"],
]) {
  for (const a_cata of ["", ", a doua oara"]) {
    await ruleaza(db, `scoaterea ${eticheta}${a_cata}`, scoatere[eticheta]);
    // Dupa A2: fisierul A1 se ruleaza din nou, ca functia inlocuita de A2 sa revina la versiunea lui (vezi fisierul).
    if (eticheta === "A2") await ruleaza(db, "migratia A1, din nou", citeste(MIGRATII[0][1]));
    laFel(`dupa scoaterea ${eticheta}${a_cata}: identic cu ${numeStare}`, asteptata, await poza(db));
  }
}

// ───────────────────────────── 4. si inainte, din nou ─────────────────────────────
for (const [eticheta, rel] of MIGRATII) await ruleaza(db, `migratia ${eticheta}, dupa intoarcere`, citeste(rel));
laFel("migratiile rulate din nou dupa intoarcere: acelasi inventar ca prima oara", poze.A4, await poza(db));

// O intoarcere oprita la jumatate (doar A4 si A3), apoi puse la loc.
await ruleaza(db, "scoaterea A4", scoatere.A4);
await ruleaza(db, "scoaterea A3", scoatere.A3);
await ruleaza(db, "migratia A3, pusa la loc", citeste(MIGRATII[2][1]));
await ruleaza(db, "migratia A4, pusa la loc", citeste(MIGRATII[3][1]));
laFel("A4 si A3 scoase si puse la loc: acelasi inventar ca prima oara", poze.A4, await poza(db));

await db.close();
console.log(rau === 0 ? "\nREPETITIA: totul a trecut." : `\nREPETITIA: ${rau} verificari cazute.`);
process.exitCode = rau === 0 ? 0 : 1;
