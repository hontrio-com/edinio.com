// REPETITIA MIGRATIEI „RANDURILE MAGAZINULUI NU PLEACA CU OMUL” (`2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql`)
// PE O BAZA GOALA, cu drumul ei de intoarcere (sectiunea A6 din `scoaterea-migratiilor.sql`).
//
// Ridica un Postgres in memorie (PGlite) din preludiul si schema de referinta ale depozitului, apoi:
//   1. PROBA DE CONTROL, inaintea migratiei: omul care a scris randurile unui magazin (un membru al echipei, ori fostul
//      proprietar dupa o mutare) isi sterge contul, iar randurile DISPAR din magazin. Daca nu dispar, proba de la pasul
//      4 n-ar dovedi nimic;
//   2. ruleaza fisierul INTREG, intr-o tranzactie, de doua ori;
//   3. cere ca inventarul bazei sa difere de cel de dinainte prin EXACT trei legaturi si trei coloane, nimic altceva;
//   4. aceeasi poveste ca la pasul 1: randurile RAMAN in magazin, fara autor, cu tot cu randurile importului; iar cand
//      dispare proprietarul, magazinul si randurile lui pleaca impreuna, ca inainte;
//   5. ruleaza sectiunea A6 a fisierului de intoarcere, cu un rand fara autor in baza: randul il primeste pe
//      proprietarul magazinului, iar inventarul revine IDENTIC cu cel de dinaintea migratiei; apoi migratia se pune la
//      loc, cu acelasi rezultat ca prima oara.
// Iese cu 0 numai daca toate au trecut. NU atinge nicio baza adevarata.
//
// CUM SE RULEAZA: ca `repetitie-pe-baza-goala.mjs`, de langa el (PGlite nu e o dependinta a proiectului):
//
//     mkdir <dosar temporar> && cd <dosar temporar>
//     npm init -y && npm install @electric-sql/pglite@0.6.1
//     cp <depozit>/docs/magazine-si-roluri/intoarcere/repetitie-randurile-magazinului.mjs .
//     node repetitie-randurile-magazinului.mjs <radacina depozitului> [schema de referinta de pornire]
//
// RULATA pe 01.12.2026, INAINTEA aplicarii in productie, peste schema de referinta de atunci (legaturile erau
// `on delete cascade`, coloanele obligatorii): toate verificarile au trecut. ⚠ Dupa ce migratia intra in productie si
// schema de referinta se regenereaza, baza ridicata din ea o are deja, iar scriptul se opreste la prima verificare.
// Ca sa repeti intocmai, da-i ca al doilea argument schema de referinta de dinaintea ei, scoasa din istoric:
//     git show 2f0bbabb:migrations/000-schema-baseline.sql > <dosar temporar>/referinta-de-dinainte.sql
//
// Ce NU face: nu probeaza functia de mutare a proprietatii (aici proprietarul se schimba direct pe randul magazinului).
// Aceea se probeaza pe baza de proba, cu datele ei: `scripts/tests/proba-echipa.sql`, blocurile 1-4.
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { fuzzystrmatch } from "@electric-sql/pglite/contrib/fuzzystrmatch";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";

const [radacina, referintaDePornire] = process.argv.slice(2);
if (!radacina) { console.error("folosire: node repetitie-randurile-magazinului.mjs <radacina depozitului> [schema de referinta de pornire]"); process.exit(2); }
const citeste = (rel) => fs.readFileSync(path.join(radacina, rel), "utf8").replace(/\r\n/g, "\n");

const A6 = "migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql";
const INTOARCERE = "docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql";
const TABELE = ["media_library", "product_imports", "stock_feed_sources"];
const ASTEPTATE = [
  ...TABELE.map((t) => `coloana public.${t}.user_id`),
  ...TABELE.map((t) => `constrangere public.${t}.${t}_user_id_fkey`),
].sort();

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
/** Ce face baza cu randul cand dispare omul, pentru fiecare dintre cele trei legaturi, si daca e obligatorie coloana. */
const legaturi = async (db) => Object.fromEntries((await db.query(
  `select c.conrelid::regclass::text as tabel, pg_get_constraintdef(c.oid) as definitie,
          (select a.attnotnull from pg_attribute a where a.attrelid = c.conrelid and a.attname = 'user_id') as obligatorie
     from pg_constraint c
    where c.conname in ('${TABELE.map((t) => `${t}_user_id_fkey`).join("','")}')`)).rows.map((r) => [r.tabel, `${r.definitie} | obligatorie: ${r.obligatorie}`]));

// ── Datele probei ────────────────────────────────────────────────────────────
// Coloanele obligatorii fara valoare implicita se completeaza dupa tip; cele cu reguli proprii se dau pe nume.
const DUPA_TIP = { uuid: "gen_random_uuid()", text: "'proba'", int4: "1", int8: "1", numeric: "1", bool: "false", jsonb: "'{}'::jsonb", timestamptz: "now()", date: "current_date", _text: "'{}'::text[]" };
async function insereaza(db, tabel, valori) {
  const cerute = (await db.query(
    `select column_name, udt_name from information_schema.columns
      where table_schema = 'public' and table_name = '${tabel}' and is_nullable = 'NO' and column_default is null and is_generated = 'NEVER'`)).rows;
  const toate = { ...valori };
  for (const c of cerute) {
    if (c.column_name in toate) continue;
    if (!(c.udt_name in DUPA_TIP)) throw new Error(`${tabel}.${c.column_name}: nu stiu ce valoare sa pun pentru tipul ${c.udt_name}`);
    toate[c.column_name] = { sql: DUPA_TIP[c.udt_name] };
  }
  const coloane = Object.keys(toate);
  const expresii = coloane.map((k) => (toate[k] !== null && typeof toate[k] === "object" ? toate[k].sql : toate[k] === null ? "null" : `'${String(toate[k]).replace(/'/g, "''")}'`));
  await db.exec(`insert into public.${tabel} (${coloane.join(", ")}) values (${expresii.join(", ")})`);
}
const ID = {
  proprietar: "a0000000-0000-4000-8000-000000000001",
  membru: "a0000000-0000-4000-8000-000000000002",
  fost: "a0000000-0000-4000-8000-000000000003",
  magazin: "b0000000-0000-4000-8000-000000000001",
  mutat: "b0000000-0000-4000-8000-000000000002",
  import: "c0000000-0000-4000-8000-000000000001",
  importMutat: "c0000000-0000-4000-8000-000000000002",
};
/**
 * Doua magazine ale proprietarului. In primul, randurile le-a scris un MEMBRU al echipei. Al doilea a fost al altui om
 * (`fost`), care a scris randurile si apoi a predat magazinul: proprietarul se schimba direct pe randul magazinului.
 */
async function pregateste(db) {
  for (const [nume, id] of [["proprietar", ID.proprietar], ["membru", ID.membru], ["fost", ID.fost]]) {
    await db.exec(`insert into auth.users (id, email) values ('${id}', '${nume}@proba.invalid') on conflict (id) do nothing`);
  }
  await insereaza(db, "businesses", { id: ID.magazin, user_id: ID.proprietar, slug: "magazin-de-proba", business_name: "Magazin de proba" });
  await insereaza(db, "businesses", { id: ID.mutat, user_id: ID.fost, slug: "magazin-mutat", business_name: "Magazin mutat" });
  for (const [magazin, autor, imp] of [[ID.magazin, ID.membru, ID.import], [ID.mutat, ID.fost, ID.importMutat]]) {
    await insereaza(db, "media_library", { business_id: magazin, user_id: autor, url: `https://proba.invalid/${magazin}.jpg`, r2_key: `products/${magazin}/poza.jpg` });
    await insereaza(db, "product_imports", { id: imp, business_id: magazin, user_id: autor });
    await insereaza(db, "product_import_rows", { import_id: imp, business_id: magazin });
    await insereaza(db, "stock_feed_sources", { business_id: magazin, user_id: autor, url: "https://proba.invalid/stoc.csv" });
  }
  await db.exec(`update public.businesses set user_id = '${ID.proprietar}' where id = '${ID.mutat}'`);
}
/** Cate randuri are fiecare magazin de proba in cele trei tabele (si randurile importului), si cate au ramas fara autor. */
async function numara(db) {
  const r = (await db.query(
    `select (select count(*) from public.businesses where id in ('${ID.magazin}', '${ID.mutat}'))::int as magazine,
            (select count(*) from public.media_library where business_id in ('${ID.magazin}', '${ID.mutat}'))::int as media,
            (select count(*) from public.product_imports where business_id in ('${ID.magazin}', '${ID.mutat}'))::int as importuri,
            (select count(*) from public.product_import_rows where import_id in ('${ID.import}', '${ID.importMutat}'))::int as randuri_de_import,
            (select count(*) from public.stock_feed_sources where business_id in ('${ID.magazin}', '${ID.mutat}'))::int as surse,
            (select count(*) from public.media_library where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id is null)::int
              + (select count(*) from public.product_imports where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id is null)::int
              + (select count(*) from public.stock_feed_sources where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id is null)::int as fara_autor`)).rows[0];
  return `magazine ${r.magazine}, media ${r.media}, importuri ${r.importuri}, randuri de import ${r.randuri_de_import}, surse ${r.surse}, fara autor ${r.fara_autor}`;
}
const PLIN = "magazine 2, media 2, importuri 2, randuri de import 2, surse 2, fara autor 0";
/** Povestea: cei doi autori isi sterg conturile, apoi (daca se cere) si proprietarul. Totul intr-o tranzactie care se anuleaza. */
async function poveste(db, pasi) {
  await db.exec("begin");
  try {
    await pregateste(db);
    const laInceput = await numara(db);
    await db.exec(`delete from auth.users where id in ('${ID.membru}', '${ID.fost}')`);
    const dupaAutori = await numara(db);
    let dupaProprietar = null;
    if (pasi.siProprietarul) {
      await db.exec(`delete from auth.users where id = '${ID.proprietar}'`);
      dupaProprietar = await numara(db);
    }
    return { laInceput, dupaAutori, dupaProprietar };
  } finally {
    await db.exec("rollback");
  }
}

const db = new PGlite({ extensions: { fuzzystrmatch, pg_trgm, pgcrypto, unaccent, uuid_ossp } });
await db.waitReady;
console.log(String(await unu(db, "select version()")).slice(0, 44));
await db.exec(citeste("migrations/000-prelude-platforma.sql"));
const textReferinta = referintaDePornire ? fs.readFileSync(referintaDePornire, "utf8").replace(/\r\n/g, "\n") : citeste("migrations/000-schema-baseline.sql");
const referinta = textReferinta.split("\n")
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
console.log(`schema de referinta${referintaDePornire ? " (data ca argument)" : ""}: ${inainte.size} obiecte`);
const legaturiInainte = await legaturi(db);
const eDeDinainte = TABELE.every((t) => /ON DELETE CASCADE \| obligatorie: true$/.test(legaturiInainte[t] ?? ""));
trebuie("schema de pornire e cea de DINAINTEA migratiei (trei legaturi `on delete cascade`, coloane obligatorii)", eDeDinainte,
  Object.entries(legaturiInainte).map(([t, d]) => `${t}: ${d}`));
if (!eDeDinainte) {
  console.log("\nSchema de pornire are deja migratia. Da-i ca al doilea argument schema de referinta de dinaintea ei (vezi antetul).");
  process.exit(1);
}

// 1. Proba de control: inaintea migratiei, randurile pleaca odata cu omul care le-a scris.
const control = await poveste(db, { siProprietarul: false });
trebuie("datele probei: doua magazine, fiecare cu un fisier, un import cu un rand si o sursa de stoc", control.laInceput === PLIN, [control.laInceput]);
trebuie("CONTROL, inaintea migratiei: cand autorii isi sterg conturile, randurile DISPAR din magazine",
  control.dupaAutori === "magazine 2, media 0, importuri 0, randuri de import 0, surse 0, fara autor 0", [control.dupaAutori]);

// 2 si 3. Migratia, si ce schimba in inventar.
const sqlA6 = citeste(A6);
await ruleaza(db, "migratia", sqlA6);
const dupa = await poza(db);
const adaugate = [...dupa.keys()].filter((k) => !inainte.has(k));
const disparute = [...inainte.keys()].filter((k) => !dupa.has(k));
const schimbate = [...dupa].filter(([k, v]) => inainte.has(k) && inainte.get(k) !== v).map(([k]) => k).sort();
/*
 * De la PostgreSQL 18 obligativitatea unei coloane e tinuta si ca o constrangere cu nume (`<tabel>_user_id_not_null`),
 * iar PGlite ruleaza o versiune mai noua decat productia (17, unde nu exista asemenea randuri). Pe o baza noua
 * `drop not null` scoate deci si cele trei constrangeri de acest fel; orice alta disparitie e o greseala.
 */
const obligativitati = TABELE.map((t) => `constrangere public.${t}.${t}_user_id_not_null`).sort();
const doarObligativitati = disparute.length === 0 || JSON.stringify([...disparute].sort()) === JSON.stringify(obligativitati);
trebuie("migratia nu adauga nimic si nu scoate nimic in afara obligativitatii celor trei coloane",
  adaugate.length === 0 && doarObligativitati, [...adaugate.map((k) => `adaugat: ${k}`), ...disparute.map((k) => `scos: ${k}`)]);
trebuie("schimba exact trei legaturi si trei coloane", JSON.stringify(schimbate) === JSON.stringify(ASTEPTATE), schimbate);
const legaturiDupa = await legaturi(db);
trebuie("cele trei legaturi sunt acum `on delete set null`, iar coloanele optionale",
  TABELE.every((t) => legaturiDupa[t] === "FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL | obligatorie: false"),
  Object.entries(legaturiDupa).map(([t, d]) => `${t}: ${d}`));
trebuie("legaturile sunt validate (nu au ramas `not valid`)",
  Number(await unu(db, `select count(*) from pg_constraint where conname in ('${TABELE.map((t) => `${t}_user_id_fkey`).join("','")}') and convalidated`)) === 3);

await ruleaza(db, "migratia, a doua oara", sqlA6);
const aDouaOara = await poza(db);
trebuie("rulata a doua oara nu schimba nimic", aDouaOara.size === dupa.size && [...dupa].every(([k, v]) => aDouaOara.get(k) === v));

// 4. Aceeasi poveste, dupa migratie.
const acum = await poveste(db, { siProprietarul: true });
trebuie("DUPA migratie: cand autorii isi sterg conturile, randurile RAMAN in magazine, fara autor, cu randurile importului",
  acum.dupaAutori === "magazine 2, media 2, importuri 2, randuri de import 2, surse 2, fara autor 6", [acum.dupaAutori]);
trebuie("cand dispare proprietarul, magazinele si randurile lor pleaca impreuna, ca inainte",
  acum.dupaProprietar === "magazine 0, media 0, importuri 0, randuri de import 0, surse 0, fara autor 0", [acum.dupaProprietar ?? ""]);

// 5. Drumul de intoarcere, cu randuri fara autor in baza.
const intoarcere = citeste(INTOARCERE);
const deLa = intoarcere.indexOf("-- ═══ SCOATEREA A6 ");
const panaLa = intoarcere.indexOf("-- ═══ SCOATEREA A4 ");
trebuie("fisierul de intoarcere are sectiunea A6 inaintea sectiunii A4", deLa !== -1 && panaLa > deLa);
const sectiuneA6 = intoarcere.slice(deLa, panaLa);

await db.exec("begin");
await pregateste(db);
await db.exec(`delete from auth.users where id in ('${ID.membru}', '${ID.fost}')`);
await db.exec("commit");
trebuie("inaintea intoarcerii sunt in baza sase randuri fara autor", (await numara(db)).endsWith("fara autor 6"), [await numara(db)]);
await ruleaza(db, "sectiunea A6 a fisierului de intoarcere", sectiuneA6);
trebuie("intoarcerea: randurile fara autor l-au primit pe proprietarul de ACUM al magazinului, niciunul nu s-a sters",
  (await numara(db)) === PLIN
  && Number(await unu(db, `select count(*) from public.media_library where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id = '${ID.proprietar}'`)) === 2
  && Number(await unu(db, `select count(*) from public.product_imports where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id = '${ID.proprietar}'`)) === 2
  && Number(await unu(db, `select count(*) from public.stock_feed_sources where business_id in ('${ID.magazin}', '${ID.mutat}') and user_id = '${ID.proprietar}'`)) === 2,
  [await numara(db)]);
const intors = await poza(db);
trebuie("dupa sectiunea A6: inventarul e identic cu cel de dinaintea migratiei",
  intors.size === inainte.size && [...inainte].every(([k, v]) => intors.get(k) === v),
  [...inainte].filter(([k, v]) => intors.get(k) !== v).map(([k]) => k));
await ruleaza(db, "sectiunea A6, a doua oara", sectiuneA6);
const intorsDinNou = await poza(db);
trebuie("sectiunea A6 rulata a doua oara nu schimba nimic", intorsDinNou.size === intors.size && [...intors].every(([k, v]) => intorsDinNou.get(k) === v));

await ruleaza(db, "migratia, pusa la loc", sqlA6);
const laLoc = await poza(db);
trebuie("migratia pusa la loc: acelasi inventar ca prima oara", laLoc.size === dupa.size && [...dupa].every(([k, v]) => laLoc.get(k) === v));
await db.exec(`delete from auth.users where id = '${ID.proprietar}'`);
trebuie("curatenie: datele probei au plecat odata cu proprietarul", (await numara(db)) === "magazine 0, media 0, importuri 0, randuri de import 0, surse 0, fara autor 0", [await numara(db)]);

await db.close();
console.log(rau === 0 ? "\nREPETITIA „RANDURILE MAGAZINULUI”: totul a trecut." : `\nREPETITIA „RANDURILE MAGAZINULUI”: ${rau} verificari cazute.`);
process.exitCode = rau === 0 ? 0 : 1;
