#!/usr/bin/env node
/**
 * Deriva dintre `src/types/database.types.ts` si schema din Git.
 *
 *     node scripts/verifica-tipuri-db.mjs           # raporteaza si rescrie pragul
 *     node scripts/verifica-tipuri-db.mjs --check   # iese 1 daca deriva a CRESCUT
 *
 * ═══ DE CE EXISTA ═══
 *
 * Tipurile generate ramasesera in urma schemei, iar codul a compensat cu
 * `as never`: locuri in care TypeScript nu mai verifica nici numele tabelei, nici
 * al coloanei, nici argumentele unui RPC. Probat o data, deliberat: cu clientul
 * netipat, un nume de functie inexistent, un parametru scris gresit si un tip
 * gresit de argument au trecut TOATE TREI nevazute.
 *
 * Auditul extern cerea „regenereaza tipurile din productie". Ar fi gresit de doua
 * ori: `public.store_settings` e o VEDERE, iar generatorul nu poate deduce NOT NULL
 * pe coloanele unei vederi — toate ar deveni nullable, in sute de folosiri; si
 * productia e sursa gresita, fiindca baseline-ul din Git exista tocmai ca sa nu mai
 * luam de bun ce s-a nimerit sa fie in baza.
 *
 * Raspunsul e altul: **driftul nu se repara o data, se face vizibil.** `--check` nu
 * cere zero, cere doar sa nu creasca — asa poarta se poate trece, deci nu se ignora.
 */
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RADACINA = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const BASELINE = path.join(RADACINA, "migrations", "000-schema-baseline.sql");
const TIPURI = path.join(RADACINA, "src", "types", "database.types.ts");
const PRAG = path.join(RADACINA, "scripts", "tipuri-db-prag.json");

/*
 * Terminatiile de linie se normalizeaza, la AMBELE fisiere.
 *
 * Pe Windows git le converteste la checkout, iar potrivirile pe linie intreaga
 * pica tacut din cauza caracterului de retur ramas la capat. S-a si intamplat:
 * dupa un `git stash`, verificatorul a citit ZERO tabele din tipuri. Nu a raportat
 * insa „zero deriva" — a PICAT, fiindca are garda pe numarul citit. O proba care
 * nu poate esua nu apara nimic.
 */
const CR = String.fromCharCode(13);
const normalizeaza = (t) => t.split(CR).join("");

// Tabelele de lucru si copiile de siguranta nu au ce cauta in tipuri.
const IGNORATE = /^(zz_|_)/;

/*
 * ═══ MIGRATIILE IN ASTEPTARE ═══
 *
 * O migratie scrisa, dar tinuta ANUME in afara productiei, sta in afara lui `migrations/` (acolo
 * intra numai ce e aplicat). Tipurile ii au deja coloanele, ca TypeScript sa verifice codul care le
 * foloseste; codul acela e oprit de un comutator, iar o proba cere ca, oprit, sa nu le atinga.
 *
 * ⚠ NU e un prag ridicat: se scad din fantome NUMAI coloanele adaugate de fisierele de aici, si se
 * scriu pe nume. Orice alta fantoma pica in continuare. Un fisier negasit PICA scriptul: cand
 * migratia intra in productie (si se muta in `migrations/`), intrarea de aici trebuie scoasa, ca
 * exceptia sa nu-si supravietuiasca motivul.
 */
const IN_ASTEPTARE = [
  // Facturis (2027-02-05), Factureaza.ro/easybill/SAGA (2027-02-06), theMarketer (2027-02-07) si
  // Netopia, ultima stare a platii (2027-02-08, tabela `netopia_stari`) au intrat in productie pe
  // 18.11.2026, s-au mutat in `migrations/`, iar baseline-ul le contine.
  // Chatul de suport (2027-02-10) a intrat in productie pe 24.11.2026, la fel: mutat in `migrations/`,
  // cuprins de baseline.
  //
  //
  // „Un cont, mai multe magazine + echipa si roluri” (2027-02-15 ... 2027-02-18, cu `business_id` pe `notifications`,
  // `invoices` si `email_automations`) a intrat in productie pe 01.12.2026, la lansarea lucrarii: mutate in
  // `migrations/`, cuprinse de baseline.
  //
  // PayU (`orders.payu_order_id`, `payu_config` pe setari, tabelul `payu_plati`) si Viva (`orders.viva_order_code`,
  // `viva_config` pe setari, tabelul `viva_plati`) au intrat in productie pe 05.12.2026, la lansarea lor: mutate in
  // `migrations/`, cuprinse de baseline.
  //
  // LibraPay (`orders.librapay_order`, `librapay_config`, `librapay_plati`), ING WebPay (`orders.ingwebpay_order_id`,
  // `ingwebpay_config`, `ingwebpay_plati`, `ingwebpay_refuzuri`), UniCredit eGenius (`orders.egenius_order_id`,
  // `egenius_config`, `egenius_plati`), BCR GP webpay (`orders.gpwebpay_order_id`, `gpwebpay_config`,
  // `gpwebpay_plati`), indexurile pornirilor deodata (PayU si Viva) si testarea gratuita
  // (`users_profile.testarea_folosita_la`, `porneste_testarea`) au intrat in productie pe 08.12.2026, la lansarea
  // unica: mutate in `migrations/`, cuprinse de baseline.
  //
  // OptinMonster (`optinmonster_config` pe setari, 13.12.2026): scrisa, NEAPLICATA in productie. Se aplica INAINTEA
  // codului (coloana intra in selectul antetului vitrinei), apoi se muta in `migrations/` si iese de aici.
  "docs/marketing/2027-03-08-optinmonster.sql",
];

/** `tabela.coloana` pentru fiecare `alter table ... add column` din migratiile in asteptare. */
function coloaneInAsteptare() {
  const out = new Set();
  for (const rel of IN_ASTEPTARE) {
    const cale = path.join(RADACINA, rel);
    if (!existsSync(cale)) {
      console.error(`Migratia in asteptare ${rel} nu mai exista. Daca a intrat in productie, scoate-o din IN_ASTEPTARE.`);
      process.exit(2);
    }
    const sql = normalizeaza(readFileSync(cale, "utf8")).replace(/--.*$/gm, "");
    for (const instr of sql.split(";")) {
      const t = instr.match(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?([a-z0-9_]+)/i);
      if (!t) continue;
      for (const c of instr.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+)/gi)) out.add(`${t[1]}.${c[1]}`);
    }
  }
  return out;
}

/** Tabelele din `public`, cu coloanele lor, citite din baseline. */
function dinBaseline() {
  const sql = normalizeaza(readFileSync(BASELINE, "utf8"));
  const tabele = new Map();
  /*
   * ⚠ Ultima coloana se termina cu `);` pe ACEEASI linie, nu pe una separata.
   * Prima forma cerea paranteza pe linie proprie si nu potrivea NIMIC — proba
   * raporta „zero deriva" fiindca nu citise nimic. De aia exista garda de mai jos.
   */
  const re = /^create table if not exists public\.([a-z0-9_]+) \(([\s\S]*?)\);$/gm;
  let m;
  while ((m = re.exec(sql)) !== null) {
    const nume = m[1];
    if (IGNORATE.test(nume)) continue;
    const coloane = new Set();
    for (const linie of m[2].split("\n")) {
      const l = linie.trim();
      if (!l || l.startsWith("--")) continue;
      // Constrangerile la nivel de tabel nu sunt coloane.
      if (/^(primary key|unique|foreign key|constraint|check|exclude)\b/i.test(l)) continue;
      const c = l.match(/^([a-z0-9_]+)\s/);
      if (c) coloane.add(c[1]);
    }
    tabele.set(nume, coloane);
  }
  return tabele;
}

/** Numele tabelelor din tipuri, in ORDINEA in care apar in fisier. */
const ordineaDinTipuri = [];

/** Tabelele declarate in `database.types.ts`, cu coloanele din blocul `Row`. */
function dinTipuri() {
  const linii = normalizeaza(readFileSync(TIPURI, "utf8")).split("\n");
  const tabele = new Map();
  let i = 0;
  while (i < linii.length && !/^ {4}Tables: \{$/.test(linii[i])) i++;
  for (; i < linii.length; i++) {
    if (/^ {4}\}$/.test(linii[i])) break; // gata sectiunea Tables
    const m = linii[i].match(/^ {6}([a-z0-9_]+): \{$/);
    if (!m) continue;
    const coloane = new Set();
    let j = i + 1;
    while (j < linii.length && !/^ {8}Row: \{$/.test(linii[j])) {
      if (/^ {6}[a-z0-9_]+: \{$/.test(linii[j])) break;
      j++;
    }
    for (j = j + 1; j < linii.length; j++) {
      if (/^ {8}\}$/.test(linii[j])) break;
      const c = linii[j].match(/^ {10}([a-z0-9_]+)\??:/);
      if (c) coloane.add(c[1]);
    }
    ordineaDinTipuri.push(m[1]);
    tabele.set(m[1], coloane);
  }
  return tabele;
}

const baza = dinBaseline();
const tip = dinTipuri();

if (baza.size === 0 || tip.size === 0) {
  console.error(`Nu am putut citi schema (baseline: ${baza.size} tabele, tipuri: ${tip.size}).`);
  console.error("Formatul unuia dintre fisiere s-a schimbat. NU inseamna zero deriva.");
  process.exit(2);
}

const tabeleLipsa = [...baza.keys()].filter((t) => !tip.has(t)).sort();
const coloaneLipsa = [];
for (const [nume, coloane] of baza) {
  const inTip = tip.get(nume);
  if (!inTip) continue;
  for (const c of coloane) if (!inTip.has(c)) coloaneLipsa.push(`${nume}.${c}`);
}
const asteptate = coloaneInAsteptare();
const fantome = [];
const inAsteptare = [];
for (const [nume, coloane] of tip) {
  const inBaza = baza.get(nume);
  if (!inBaza) continue;
  for (const c of coloane) {
    if (inBaza.has(c)) continue;
    (asteptate.has(`${nume}.${c}`) ? inAsteptare : fantome).push(`${nume}.${c}`);
  }
}
coloaneLipsa.sort();
fantome.sort();
inAsteptare.sort();

console.log(`Tabele in schema: ${baza.size} · in tipuri: ${tip.size}`);
console.log(`Tabele LIPSA din tipuri: ${tabeleLipsa.length}`);
for (const t of tabeleLipsa) console.log(`  - ${t}`);
console.log(`Coloane LIPSA din tipuri: ${coloaneLipsa.length}`);
for (const c of coloaneLipsa) console.log(`  - ${c}`);
console.log(`Coloane FANTOMA (in tipuri, nu in schema): ${fantome.length}`);
for (const c of fantome) console.log(`  - ${c}`);
console.log(`Coloane IN ASTEPTARE (migratii neaplicate inca, nenumarate ca fantome): ${inAsteptare.length}`);
for (const c of inAsteptare) console.log(`  - ${c}`);

/*
 * Ordinea alfabetica nu e cosmetica: fisierul se intretine DE MANA, aditiv, iar
 * ordinea e singurul lucru care face o intrare adaugata de doua ori vizibila cu
 * ochiul liber. O tabela pusa in alta parte a si scapat o data.
 */
const dezordonate = [];
for (let i = 1; i < ordineaDinTipuri.length; i++) {
  if (ordineaDinTipuri[i] < ordineaDinTipuri[i - 1]) {
    dezordonate.push(`${ordineaDinTipuri[i - 1]} -> ${ordineaDinTipuri[i]}`);
  }
}
console.log(`Perechi in afara ordinii alfabetice: ${dezordonate.length}`);
for (const d of dezordonate) console.log(`  - ${d}`);

const acum = {
  tabele: tabeleLipsa.length,
  coloane: coloaneLipsa.length,
  fantome: fantome.length,
  dezordonate: dezordonate.length,
};

if (!process.argv.includes("--check")) {
  writeFileSync(PRAG, JSON.stringify(acum, null, 2) + "\n");
  console.log(`\nPrag scris in ${path.relative(RADACINA, PRAG)}.`);
  process.exit(0);
}

if (!existsSync(PRAG)) {
  console.error("Lipseste pragul. Ruleaza scriptul fara --check o data si comite fisierul.");
  process.exit(2);
}
const prag = JSON.parse(readFileSync(PRAG, "utf8"));
let rau = false;
for (const cheie of ["tabele", "coloane", "fantome", "dezordonate"]) {
  if (acum[cheie] > (prag[cheie] ?? 0)) {
    console.error(`PICAT: ${cheie} a crescut de la ${prag[cheie] ?? 0} la ${acum[cheie]}.`);
    rau = true;
  }
}
if (rau) {
  console.error("\nAdauga intrarile in src/types/database.types.ts, ADITIV, in stilul existent.");
  console.error("Regenerarea completa din productie NU e raspunsul — vezi antetul acestui script.");
  process.exit(1);
}
if (["tabele", "coloane", "fantome", "dezordonate"].some((k) => acum[k] < (prag[k] ?? 0))) {
  console.log("\nDeriva a SCAZUT. Ruleaza scriptul fara --check si comite pragul nou.");
}
console.log("\nDeriva nu a crescut.");
