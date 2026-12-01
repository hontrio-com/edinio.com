import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/*
 * DRUMUL DE INTOARCERE AL MIGRATIILOR (etapa E9 din docs/magazine-si-roluri/PLAN.md, capitolele 8.8 si 10).
 *
 * `docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql` scoate din baza tot ce au adaugat cele patru migratii
 * ale lucrarii. A fost PROBAT pe o baza ridicata din schema de referinta (`repetitie-pe-baza-goala.mjs`, langa el):
 * dupa fiecare sectiune, inventarul bazei e identic cu cel de dinaintea migratiei scoase.
 *
 * Repetitia aceea cere un Postgres si nu ruleaza in suita. Proba de aici e plasa ei ieftina: citeste fisierele si cade
 * daca o migratie adauga un tabel, o functie, un declansator ori o coloana pe care fisierul de intoarcere nu le scoate.
 * Cine schimba o migratie afla astfel ca are de adus la zi si drumul inapoi (si de rulat din nou repetitia).
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const citeste = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");
const faraComentarii = (sql: string) => sql.replace(/^\s*--.*$/gm, "");

/*
 * Din 01.12.2026 (lansarea lucrarii) migratiile sunt aplicate in productie si stau in `migrations/`, langa toate
 * celelalte. Pana atunci au stat singure in `docs/magazine-si-roluri/migratii/` si se numarau din dosar; acum se
 * numesc pe nume.
 */
const DOSAR = "migrations";
const MIGRATII = [
  "2027-02-15-abonament-pe-magazin.sql",
  "2027-02-16-date-pe-magazin.sql",
  "2027-02-17-roluri-in-baza.sql",
  "2027-02-18-echipa-in-interfata.sql",
];
const INTOARCERE_BRUT = citeste("docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql");
const INTOARCERE = faraComentarii(INTOARCERE_BRUT);

test("cele patru migratii ale lucrarii stau in `migrations/`, in ordinea in care s-au rulat", () => {
  const dinDosar = readdirSync(path.join(RADACINA, DOSAR)).filter((f) => MIGRATII.includes(f)).sort();
  assert.deepEqual(dinDosar, MIGRATII, "o migratie a lucrarii lipseste din `migrations/`");
});

test("fisierul de intoarcere: cate o sectiune de migratie, in ordine inversa (A6 e a indreptarilor de dupa lansare)", () => {
  const sectiuni = [...INTOARCERE_BRUT.matchAll(/^-- ═══ SCOATEREA (A\d) /gm)].map((m) => m[1]);
  assert.deepEqual(sectiuni, ["A6", "A4", "A3", "A2", "A1"]);
  /* Spune limpede ca nu e un pas al lansarii si ce se pierde. */
  assert.match(INTOARCERE_BRUT, /NU SE RULEAZA LA LANSARE/);
  assert.match(INTOARCERE_BRUT, /CE SE PIERDE/);
  /* Fiecare scoatere se poate repeta: nimic nu cade pe un obiect deja scos. */
  for (const linie of INTOARCERE.split("\n").filter((l) => /^\s*drop (table|function|trigger)\b/.test(l))) {
    assert.match(linie, /^\s*drop (table|function|trigger) if exists /, linie);
  }
});

test("⚠ tot ce ADAUGA migratiile are scoaterea scrisa", () => {
  const tabeleNoi = new Set<string>();
  const nescoase: string[] = [];
  const toate = MIGRATII.map((f) => ({ f, sql: faraComentarii(citeste(`${DOSAR}/${f}`)) }));

  for (const { sql } of toate) for (const m of sql.matchAll(/create table if not exists ([a-z_.]+)/g)) tabeleNoi.add(m[1]);
  assert.deepEqual([...tabeleNoi].sort(), [
    "public.abonamente_magazin", "public.invitatii_magazin", "public.jurnal_magazin", "public.membri_magazin",
    "public.roluri_magazin", "public.stare_membru",
  ]);
  for (const tabel of tabeleNoi) if (!INTOARCERE.includes(`drop table if exists ${tabel};`)) nescoase.push(`tabelul ${tabel}`);

  const functii = new Set<string>();
  for (const { sql } of toate) for (const m of sql.matchAll(/create (?:or replace )?function ([a-z_]+\.[a-z_]+)\s*\(/g)) functii.add(m[1]);
  assert.equal(functii.size, 18, `functiile create de migratii: ${[...functii].sort().join(", ")}`);
  for (const functie of functii) if (!INTOARCERE.includes(`drop function if exists ${functie}(`)) nescoase.push(`functia ${functie}`);

  /* Declansatoarele puse pe tabele care existau dinainte (cele de pe tabelele noi pleaca odata cu tabelul). */
  let peTabeleVechi = 0;
  for (const { sql } of toate) {
    for (const m of sql.matchAll(/create trigger ([a-z_]+)[^;]*? on ([a-z_.]+)/g)) {
      if (tabeleNoi.has(m[2])) continue;
      peTabeleVechi++;
      if (!INTOARCERE.includes(`drop trigger if exists ${m[1]} on ${m[2]};`)) nescoase.push(`declansatorul ${m[1]} de pe ${m[2]}`);
    }
  }
  assert.equal(peTabeleVechi, 2, "revendicarea abonamentului (pe `businesses`) si paza coloanelor (pe setari)");

  /* Coloanele adaugate pe tabele care existau dinainte ori pe un tabel al altei migratii. */
  let coloane = 0;
  for (const { f, sql } of toate) {
    const aleFisierului = new Set([...sql.matchAll(/create table if not exists ([a-z_.]+)/g)].map((m) => m[1]));
    for (const m of sql.matchAll(/alter table ([a-z_.]+) add column if not exists ([a-z_]+)/g)) {
      if (aleFisierului.has(m[1])) continue;
      coloane++;
      const scoasa = new RegExp(`alter table (?:if exists )?${m[1].replace(".", "\\.")} drop column if exists ${m[2]};`);
      if (!scoasa.test(INTOARCERE)) nescoase.push(`coloana ${m[1]}.${m[2]} (din ${f})`);
    }
  }
  assert.equal(coloane, 4, "`business_id` pe notificari, facturi si e-mailuri automate; `notificari_vazute_la` pe starea membrului");

  assert.deepEqual(nescoase, [],
    "O migratie adauga ceva ce `docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql` nu scoate. Adauga scoaterea "
    + "in sectiunea migratiei si ruleaza din nou `repetitie-pe-baza-goala.mjs` (cum se ruleaza scrie in antetul lui).");
});

test("⚠ cele patru functii schimbate de migratia rolurilor sunt aceleasi pe care le aduce inapoi intoarcerea", () => {
  const roluri = citeste(`${DOSAR}/2027-02-17-roluri-in-baza.sql`);
  const schimbate = (sql: string) => [...sql.matchAll(/\('(public\.[a-z_]+\([a-z_,[\] ]+\))',/g)].map((m) => m[1]).sort();
  const inMigratie = schimbate(roluri);
  assert.deepEqual(inMigratie, [
    "public.catalog_cauta(uuid, text[], jsonb, integer)",
    "public.catalog_pagina(uuid, jsonb, integer, integer)",
    "public.catalog_randuri(uuid, jsonb)",
    "public.cont_rupe_legaturile(uuid, text[])",
  ]);
  assert.deepEqual(schimbate(INTOARCERE_BRUT), inMigratie);
  /* Amandoua se opresc daca randul nu apare exact o data: o functie schimbata intre timp nu e calcata. */
  assert.match(roluri, /raise exception 'randul de verificare nu apare o singura data in %', f\.functie;/);
  assert.match(INTOARCERE_BRUT, /raise exception 'randul membrilor nu apare o singura data in %', f\.functie;/);
  /* Regulile membrilor se scot dupa nume, de pe orice tabel le poarta; ale proprietarului au alte nume. */
  assert.match(INTOARCERE_BRUT, /where policyname in \('membri_citesc', 'membri_adauga', 'membri_modifica', 'membri_sterg'\)/);
});

test("singura strangere a lucrarii (notificarile) se desface in sectiunea ei", () => {
  const date = faraComentarii(citeste(`${DOSAR}/2027-02-16-date-pe-magazin.sql`));
  assert.match(date, /revoke update on table public\.notifications from anon;\s*revoke update on table public\.notifications from authenticated;\s*grant update \(is_read\) on table public\.notifications to authenticated;/);
  const sectiune = INTOARCERE_BRUT.slice(INTOARCERE_BRUT.indexOf("SCOATEREA A2"), INTOARCERE_BRUT.indexOf("SCOATEREA A1"));
  assert.match(sectiune, /revoke update \(is_read\) on table public\.notifications from authenticated;\s*grant update on table public\.notifications to anon;\s*grant update on table public\.notifications to authenticated;/);
  /* Dupa A2 se ruleaza din nou A1, ca functia inlocuita de A2 sa revina la versiunea ei. */
  assert.match(sectiune, /se ruleaza din nou fisierul migratiei A1/);
});

/*
 * INDREPTARILE DE DUPA LANSARE (01.12.2026, dupa prima mutare de proprietate din productie): o migratie care nu adauga
 * nimic, doar inlocuieste corpul a doua functii ale migratiei echipei. De aceea nu e in `MIGRATII` si nu are o sectiune
 * a ei in fisierul de intoarcere: drumul ei inapoi e chiar fisierul migratiei echipei, rulat din nou.
 */
const INDREPTARI = "2027-02-19-mutarea-proprietatii-pana-la-capat.sql";

test("⚠ indreptarile de dupa lansare nu adauga nimic: inlocuiesc functii pe care intoarcerea le scoate deja", () => {
  const sql = faraComentarii(citeste(`${DOSAR}/${INDREPTARI}`));
  assert.doesNotMatch(sql, /\b(create (table|trigger|policy|index|unique index|type|view)|alter table|drop|grant|revoke)\b/,
    "indreptarile ating numai corpul functiilor: orice altceva cere o sectiune de scoatere si repetitia intreaga");
  const inlocuite = [...sql.matchAll(/create or replace function ([a-z_]+\.[a-z_]+)\s*\(/g)].map((m) => m[1]).sort();
  assert.deepEqual(inlocuite, ["public.aduce_planul_contului_la_zi", "public.muta_proprietatea_magazinului"]);

  const echipa = faraComentarii(citeste(`${DOSAR}/2027-02-18-echipa-in-interfata.sql`));
  /* Antetul unei functii: nume, argumente, ce intoarce, limbajul, drepturile si calea de cautare. */
  const antet = (text: string, functie: string) => {
    const i = text.indexOf(`create or replace function ${functie}(`);
    assert.notEqual(i, -1, `${functie} lipseste`);
    return text.slice(i, text.indexOf("as $function$", i)).replace(/\s+/g, " ").trim();
  };
  for (const functie of inlocuite) {
    /* `create or replace` nu poate schimba ce intoarce o functie si pastreaza drepturile numai cu aceleasi argumente. */
    assert.equal(antet(sql, functie), antet(echipa, functie), `${functie} are alt antet decat in migratia echipei`);
    assert.ok(INTOARCERE.includes(`drop function if exists ${functie}(`), `${functie} nu e scoasa de fisierul de intoarcere`);
  }

  /* Fisierul de intoarcere spune cum se revine doar la versiunile de dinainte, iar repetitia lor sta langa el. */
  assert.match(INTOARCERE_BRUT, /INDREPTARILE DE DUPA LANSARE \(`migrations\/2027-02-19-mutarea-proprietatii-pana-la-capat\.sql`/);
  assert.match(INTOARCERE_BRUT, /rulezi din nou fisierul migratiei A4/);
  const repetitie = citeste("docs/magazine-si-roluri/intoarcere/repetitie-indreptari.mjs");
  assert.ok(repetitie.includes(`const A5 = "${DOSAR}/${INDREPTARI}";`));
  assert.ok(repetitie.includes(`const A4 = "${DOSAR}/2027-02-18-echipa-in-interfata.sql";`));
  assert.match(repetitie, /npm install @electric-sql\/pglite@0\.6\.1/);
  assert.match(repetitie, /NU atinge nicio baza adevarata/);
});

/*
 * A DOUA MIGRATIE DE INDREPTARI (01.12.2026): randurile magazinului nu pleaca odata cu omul care le-a scris. Nu adauga
 * nimic, dar schimba trei legaturi si trei coloane pe tabele care existau dinainte, deci intoarcerea ei nu vine de la
 * sine odata cu celelalte: are sectiunea ei (A6) si repetitia ei.
 */
const RANDURILE = "2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql";

test("⚠ a doua migratie de indreptari: sectiunea A6 desface exact ce schimba ea, fara sa stearga nimic", () => {
  const TABELE = ["media_library", "product_imports", "stock_feed_sources"];
  const migratie = faraComentarii(citeste(`${DOSAR}/${RANDURILE}`));
  const sectiuneBruta = INTOARCERE_BRUT.slice(INTOARCERE_BRUT.indexOf("-- ═══ SCOATEREA A6 "), INTOARCERE_BRUT.indexOf("-- ═══ SCOATEREA A4 "));
  const sectiune = faraComentarii(sectiuneBruta);
  assert.ok(sectiune.length > 500, "sectiunea A6 lipseste ori e goala");

  for (const tabel of TABELE) {
    const legatura = `${tabel}_user_id_fkey`;
    /* Ce face migratia... */
    assert.ok(migratie.includes(`alter table public.${tabel} alter column user_id drop not null;`), tabel);
    assert.match(migratie, new RegExp(`alter table public\\.${tabel} add constraint ${legatura}\\s+foreign key \\(user_id\\) references auth\\.users\\(id\\) on delete set null;`));
    /* ...desface sectiunea: legatura veche, apoi coloana obligatorie. */
    assert.match(sectiune, new RegExp(`alter table public\\.${tabel} add constraint ${legatura}\\s+foreign key \\(user_id\\) references auth\\.users\\(id\\) on delete cascade;`));
    assert.match(sectiune, new RegExp(`confdeltype <> 'c'\\) then\\s+alter table public\\.${tabel} drop constraint ${legatura};`),
      `${tabel}: legatura se scoate numai daca nu e deja cea veche (sectiunea se poate repeta)`);
    assert.ok(sectiune.includes(`alter table public.${tabel} alter column user_id set not null;`), tabel);
    /* Un rand ramas fara autor il primeste pe proprietarul magazinului INAINTE ca coloana sa redevina obligatorie. */
    const predare = new RegExp(`update public\\.${tabel} [a-z] set user_id = b\\.user_id from public\\.businesses b where b\\.id = [a-z]\\.business_id and [a-z]\\.user_id is null;`);
    assert.match(sectiune, predare, `${tabel}: randurile fara autor nu primesc proprietarul`);
    assert.ok(sectiune.search(predare) < sectiune.indexOf(`alter table public.${tabel} alter column user_id set not null;`));
  }
  assert.doesNotMatch(sectiune, /\b(delete from|drop table|drop column|truncate)\b/, "intoarcerea nu sterge nimic");
  assert.doesNotMatch(sectiune, /on delete set null/);

  /* Antetul spune ca e singura sectiune care se poate rula si singura, si ce aduce inapoi. */
  assert.match(INTOARCERE_BRUT, /A DOUA MIGRATIE DE INDREPTARI \(`migrations\/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul\.sql`/);
  assert.match(INTOARCERE_BRUT, /E SINGURA sectiune care se poate rula\s+-- si singura/);
  assert.match(INTOARCERE_BRUT, /stergerea contului unui om sterge din\s+-- nou din magazin/);

  const repetitie = citeste("docs/magazine-si-roluri/intoarcere/repetitie-randurile-magazinului.mjs");
  assert.ok(repetitie.includes(`const A6 = "${DOSAR}/${RANDURILE}";`));
  assert.ok(repetitie.includes('const INTOARCERE = "docs/magazine-si-roluri/intoarcere/scoaterea-migratiilor.sql";'));
  assert.match(repetitie, /npm install @electric-sql\/pglite@0\.6\.1/);
  assert.match(repetitie, /NU atinge nicio baza adevarata/);
  /* Proba de control ramane: fara ea, „randurile raman” n-ar dovedi nimic. */
  assert.match(repetitie, /CONTROL, inaintea migratiei: cand autorii isi sterg conturile, randurile DISPAR din magazine/);
});

test("repetitia pe baza goala sta langa fisier si spune cum se ruleaza", () => {
  const repetitie = citeste("docs/magazine-si-roluri/intoarcere/repetitie-pe-baza-goala.mjs");
  for (const f of MIGRATII) assert.ok(repetitie.includes(`${DOSAR}/${f}`), f);
  assert.match(repetitie, /npm install @electric-sql\/pglite@0\.6\.1/);
  assert.match(repetitie, /NU atinge nicio baza adevarata/);
  assert.match(repetitie, /const INTOARCERE = "docs\/magazine-si-roluri\/intoarcere\/scoaterea-migratiilor\.sql";/);
});
