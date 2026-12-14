import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  CHEIE_ADMINISTRATOR, LIMITA_MEMBRI, MODULE, PERMISIUNI, ROLURI_DE_SISTEM, areVreuna, ePermisiune, limitaDeMembri,
  permisiuniCurate, rolulDeSistem, type Permisiune,
} from "./permisiuni";
import {
  COLOANE_SETARI, COLOANE_SETARI_DE_SISTEM, COLOANE_SETARI_DOAR_PROPRIETAR, PERMISIUNI_SCRIERE_SETARI,
  TABELE_ALE_CONTULUI_VAZUTE_DE_MEMBRI, TABELE_ALE_MAGAZINULUI, TABELE_DE_CADRU,
} from "./permisiuni-baza";
import {
  INCEPUT_GENERAT, SFARSIT_GENERAT, asteptariAcces, puneGeneratul, reguliMembri, sqlGenerat,
} from "./roluri-sql";
import { INTEROGARE_AMPRENTE, amprenteRoluri } from "./roluri-amprente";

/*
 * PERMISIUNILE, ROLURILE SI CE DESCHIDE BAZA UNUI MEMBRU (etapa E6 din docs/magazine-si-roluri/PLAN.md).
 *
 * Trei lucruri se tin aici:
 *  1. matricea de roluri e cea din plan (capitolul 5.4), scrisa a doua oara, rand cu rand, ca o schimbare din greseala
 *     in sursa sa nu treaca nevazuta;
 *  2. fiecare tabel al magazinului are permisiunile lui, iar membrii nu primesc in baza nimic ce proprietarul nu are;
 *  3. migratia rolurilor spune exact ce spune codul (bucata ei generata e la zi).
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8").replace(/\r\n/g, "\n");
const BASELINE = "migrations/000-schema-baseline.sql";
const MIGRATIE = "migrations/2027-02-17-roluri-in-baza.sql";

// ───────────────────────────── permisiunile ─────────────────────────────

test("permisiunile: 25 de module, 54 de chei `modul.fapta`, fara dubluri", () => {
  assert.equal(Object.keys(MODULE).length, 25);
  assert.equal(PERMISIUNI.length, 54);
  assert.equal(new Set(PERMISIUNI).size, PERMISIUNI.length);
  for (const p of PERMISIUNI) assert.match(p, /^[a-z]+(?:\.[a-z]+)?\.[a-z]+$/, p);
  for (const [modul, m] of Object.entries(MODULE)) {
    assert.ok(Object.keys(m.fapte).length > 0, modul);
    assert.ok(m.nume.trim().length > 0, modul);
  }
  assert.equal(ePermisiune("comenzi.vede"), true);
  assert.equal(ePermisiune("setari.vanzare.editeaza"), true);
  for (const rea of ["comenzi", "comenzi.sterge", "setari.vede", "", null, 5, "Comenzi.vede"]) assert.equal(ePermisiune(rea), false, String(rea));
});

test("⚠ o permisiune inventata sau scoasa din lista nu ajunge intr-un rol propriu", () => {
  assert.deepEqual(
    permisiuniCurate(["produse.vede", "comenzi.vede", "produse.vede", "magazin.sterge", "", null, 7, "echipa.proprietar"]),
    ["comenzi.vede", "produse.vede"],
    "doar cheile cunoscute, o data fiecare, in ordinea listei",
  );
  assert.deepEqual(permisiuniCurate([]), []);
  assert.equal(areVreuna(["comenzi.vede"], ["comenzi.editeaza", "comenzi.vede"]), true);
  assert.equal(areVreuna(new Set(["produse.vede"]), ["comenzi.vede"]), false);
  assert.equal(areVreuna([], []), false);
});

// ───────────────────────────── matricea de roluri (PLAN.md 5.4) ─────────────────────────────

/** Matricea din plan, scrisa de mana a doua oara. „e” = toate faptele modulului. */
const E = (modul: keyof typeof MODULE): string[] => Object.keys(MODULE[modul].fapte).map((f) => `${modul}.${f}`);
const MATRICE: Record<string, string[]> = {
  manager: [
    "panou.vede",
    ...E("comenzi"), ...E("retururi"), "decontari.vede",
    "clienti.vede", "clienti.editeaza", "clienti.exporta",
    ...E("produse"), ...E("discounturi"), ...E("oferte"),
    "statistici.vede", ...E("cosuri"), ...E("sms"),
    "integrari.vede",
    ...E("media"), ...E("pagini"), ...E("formulare"), ...E("mesaje"),
    "setari.vanzare.vede",
    ...E("suport"),
  ],
  "agent-vanzari": [
    "panou.vede",
    "comenzi.vede", "comenzi.creeaza", "comenzi.editeaza", "comenzi.awb", "comenzi.facturi",
    "retururi.vede",
    "clienti.vede", "clienti.editeaza",
    "produse.vede", "discounturi.vede", "oferte.vede",
    ...E("cosuri"), ...E("mesaje"), ...E("suport"),
  ],
  "responsabil-produse": ["panou.vede", ...E("produse"), ...E("oferte"), ...E("media"), ...E("suport")],
  "operator-comenzi": [
    "panou.vede",
    "comenzi.vede", "comenzi.editeaza", "comenzi.awb", "comenzi.facturi",
    ...E("retururi"),
    "clienti.vede", "produse.vede",
    ...E("suport"),
  ],
};

test("⚠⚠ rolurile de sistem sunt cele din plan, cu cheile lor, care nu se schimba", () => {
  assert.deepEqual(
    ROLURI_DE_SISTEM.map((r) => r.cheie),
    ["administrator", "manager", "agent-vanzari", "responsabil-produse", "operator-comenzi"],
  );
  assert.equal(CHEIE_ADMINISTRATOR, "administrator");
  assert.deepEqual([...rolulDeSistem("administrator")!.permisiuni].sort(), [...PERMISIUNI].sort(), "administratorul are toate permisiunile");
  for (const [cheie, asteptate] of Object.entries(MATRICE)) {
    const rol = rolulDeSistem(cheie);
    assert.ok(rol, cheie);
    assert.deepEqual([...rol.permisiuni].sort(), [...asteptate].sort(), `matricea rolului ${cheie} nu mai e cea din plan`);
    assert.equal(new Set(rol.permisiuni).size, rol.permisiuni.length, `${cheie}: permisiuni dublate`);
  }
  for (const r of ROLURI_DE_SISTEM) {
    assert.ok(r.nume.trim() && r.descriere.trim(), r.cheie);
    for (const p of r.permisiuni) assert.equal(ePermisiune(p), true, `${r.cheie}: ${p}`);
    assert.ok(r.permisiuni.includes("panou.vede"), `${r.cheie}: fara panou, omul n-ar avea unde ajunge`);
  }
  assert.equal(rolulDeSistem("proprietar"), undefined, "proprietarul nu e un rol");
});

test("⚠⚠ ce tine doar de administrator: nimeni altcineva nu atinge echipa, abonamentul, cheile, designul si setarile", () => {
  const DOAR_ADMINISTRATOR: Permisiune[] = [
    "echipa.vede", "echipa.administreaza", "abonament.vede", "abonament.administreaza", "jurnal.vede",
    "integrari.administreaza", "design.editeaza", "clienti.sterge",
    "setari.magazin.vede", "setari.magazin.editeaza", "setari.vanzare.editeaza", "setari.clienti.vede",
    "setari.clienti.editeaza", "setari.legal.vede", "setari.legal.editeaza",
  ];
  for (const r of ROLURI_DE_SISTEM) {
    if (r.cheie === CHEIE_ADMINISTRATOR) continue;
    for (const p of DOAR_ADMINISTRATOR) assert.ok(!r.permisiuni.includes(p), `${r.cheie} are ${p}`);
  }
});

test("limita de membri pe plan: Basic 1, Premium 5, Ultra fara limita, orice altceva zero", () => {
  assert.deepEqual(LIMITA_MEMBRI, { basic: 1, premium: 5, ultra: null });
  assert.equal(limitaDeMembri("basic"), 1);
  assert.equal(limitaDeMembri("premium"), 5);
  assert.equal(limitaDeMembri("ultra"), null);
  for (const fara of ["free", "trial", "", null, undefined, "Basic", "necunoscut"]) assert.equal(limitaDeMembri(fara), 0, String(fara));
});

// ───────────────────────────── ce deschide baza unui membru ─────────────────────────────

interface RegulaDinBaseline { nume: string; schema: string; tabel: string; comanda: string; corp: string }

function reguliDinBaseline(): RegulaDinBaseline[] {
  const text = citeste(BASELINE);
  const reguli: RegulaDinBaseline[] = [];
  for (const m of text.matchAll(/^create policy ("[^"]+"|\S+) on (\w+)\.(\w+) as PERMISSIVE for (\w+) to [^\n]*?(using|with check)([\s\S]*?);\n/gm)) {
    reguli.push({ nume: m[1], schema: m[2], tabel: m[3], comanda: m[4].toLowerCase(), corp: m[5] + m[6] });
  }
  return reguli;
}

/** Regulile „randul e al unui magazin al meu”: pomenesc `businesses` si pe cel care intreaba. */
const deProprietar = (r: RegulaDinBaseline) => /\bbusinesses\b/.test(r.corp) && /auth\.uid\(\)/.test(r.corp);

/*
 * Din 01.12.2026 (lansarea lucrarii) schema de referinta cuprinde si ce a adus lucrarea: cele sase tabele ale ei si
 * regulile `membri_*` puse pe tabelele de dinainte. Probele de mai jos vorbesc despre regulile PROPRIETARULUI, cele
 * de dinaintea lucrarii, deci le citesc fara acestea. Regulile membrilor au proba lor, mai jos.
 */
const TABELE_ALE_LUCRARII = new Set([
  "abonamente_magazin", "stare_membru", "roluri_magazin", "membri_magazin", "invitatii_magazin", "jurnal_magazin",
]);
const REGULI_ALE_MEMBRILOR = new Set(["membri_citesc", "membri_adauga", "membri_modifica", "membri_sterg"]);
const eALucrarii = (r: RegulaDinBaseline) =>
  (r.schema === "public" && TABELE_ALE_LUCRARII.has(r.tabel)) || REGULI_ALE_MEMBRILOR.has(r.nume.replace(/"/g, ""));
const reguliDeDinainte = () => reguliDinBaseline().filter((r) => !eALucrarii(r));

test("⚠⚠ fiecare tabel cu regula de proprietar are permisiunile lui pentru membri (si niciun tabel inventat)", () => {
  const reguli = reguliDeDinainte();
  assert.ok(reguli.length >= 128, `am citit doar ${reguli.length} reguli din schema de referinta`);
  const cuProprietar = new Set(reguli.filter(deProprietar).map((r) => `${r.schema}.${r.tabel}`));
  assert.equal(cuProprietar.size, 98, "tabele cu regula de proprietar in schema de referinta");

  const puse = new Set(Object.keys(TABELE_ALE_MAGAZINULUI).map((t) => `public.${t}`));
  /* `privat.store_settings` e tabel de cadru: il citeste orice membru, iar scrierea o tine declansatorul pe coloane. */
  const lipsa = [...cuProprietar].filter((t) => !puse.has(t) && t !== "privat.store_settings").sort();
  assert.deepEqual(lipsa, [], "tabel cu regula de proprietar, fara rand in `TABELE_ALE_MAGAZINULUI`: membrii n-ar vedea nimic din el");
  const inventate = [...puse].filter((t) => !cuProprietar.has(t)).sort();
  assert.deepEqual(inventate, [], "rand in `TABELE_ALE_MAGAZINULUI` pentru un tabel fara regula de proprietar");
  assert.equal(puse.size, 97);

  assert.deepEqual([...TABELE_DE_CADRU], ["businesses", "privat.store_settings", "abonamente_magazin"]);
  assert.deepEqual(TABELE_ALE_CONTULUI_VAZUTE_DE_MEMBRI, { notifications: ["panou.vede"], invoices: ["abonament.vede"] });
});

test("⚠⚠ un membru nu primeste in baza nicio scriere pe care proprietarul nu o are", () => {
  /* Regula de proprietar a fiecarui tabel, pe comenzi: `all` le cuprinde pe toate. */
  const aleProprietarului = new Map<string, Set<string>>();
  for (const r of reguliDinBaseline().filter(deProprietar)) {
    const cheie = `${r.schema}.${r.tabel}`;
    const multime = aleProprietarului.get(cheie) ?? new Set<string>();
    for (const c of r.comanda === "all" ? ["select", "insert", "update", "delete"] : [r.comanda]) multime.add(c);
    aleProprietarului.set(cheie, multime);
  }
  for (const [tabel, acces] of Object.entries(TABELE_ALE_MAGAZINULUI)) {
    const proprietar = aleProprietarului.get(`public.${tabel}`)!;
    assert.ok(proprietar.has("select"), `${tabel}: proprietarul nu citeste`);
    assert.ok(acces.citeste.length > 0, `${tabel}: fara permisiune de citire`);
    for (const [comanda, permisiuni] of [["insert", acces.adauga], ["update", acces.modifica], ["delete", acces.sterge]] as const) {
      if (!permisiuni) continue;
      assert.ok(permisiuni.length > 0, `${tabel}.${comanda}: lista goala`);
      assert.ok(proprietar.has(comanda), `${tabel}: membrii ar primi ${comanda}, pe care proprietarul nu il are in baza`);
      /* O permisiune de vedere nu deschide nicio scriere. */
      for (const p of permisiuni) assert.doesNotMatch(p, /\.vede$/, `${tabel}.${comanda} se deschide cu ${p}`);
    }
    for (const p of [...acces.citeste, ...(acces.adauga ?? []), ...(acces.modifica ?? []), ...(acces.sterge ?? [])]) {
      assert.equal(ePermisiune(p), true, `${tabel}: ${p}`);
    }
    if (acces.prin) assert.ok(TABELE_ALE_MAGAZINULUI[acces.prin.tabel], `${tabel}: ajunge la magazin prin ${acces.prin.tabel}, care nu e in lista`);
  }
  /* Scrierile deschise membrilor: doar pe cele 15 tabele in care codul scrie azi cu drepturile omului logat. */
  const cuScriere = Object.entries(TABELE_ALE_MAGAZINULUI).filter(([, a]) => a.adauga || a.modifica || a.sterge).map(([t]) => t).sort();
  assert.deepEqual(cuScriere, [
    "abandoned_carts", "brands", "categories", "custom_pages", "customer_segment_members", "customer_segments",
    "discounts", "forms", "media_library", "offers", "orders", "page_form_submissions", "products", "return_requests",
    "sms_templates",
  ]);
  /* Comenzile si clientii nu se adauga si nu se sterg din browser de catre un membru: trec prin server. */
  assert.deepEqual(Object.keys(TABELE_ALE_MAGAZINULUI.orders).sort(), ["citeste", "modifica"]);
  assert.deepEqual(Object.keys(TABELE_ALE_MAGAZINULUI.customers), ["citeste"]);
});

test("⚠⚠ setarile magazinului: fiecare coloana e impartita, iar cheile integrarilor cer `integrari.administreaza`", () => {
  const text = citeste(BASELINE);
  const inceput = text.indexOf("create table if not exists privat.store_settings (");
  /* Tabelul se incheie pe randul ultimei coloane (din 14.12.2026: `  optinmonster_config jsonb);`). */
  const bloc = text.slice(inceput, text.indexOf(");\n", inceput));
  const coloane = [...bloc.matchAll(/^  ([a-z_0-9]+) /gm)].map((m) => m[1]).filter((c) => c !== "constraint");
  assert.equal(coloane.length, 97, "coloanele tabelului de setari din schema de referinta");

  const impartite = new Set([...Object.keys(COLOANE_SETARI), ...COLOANE_SETARI_DE_SISTEM, ...COLOANE_SETARI_DOAR_PROPRIETAR]);
  assert.deepEqual(coloane.filter((c) => !impartite.has(c)), [], "coloana noua in setari, neimpartita: o poate schimba doar proprietarul pana e pusa in `COLOANE_SETARI`");
  assert.deepEqual([...impartite].filter((c) => !coloane.includes(c)).sort(), [], "coloana impartita care nu mai exista in tabel");
  for (const c of [...COLOANE_SETARI_DE_SISTEM, ...COLOANE_SETARI_DOAR_PROPRIETAR]) assert.ok(!(c in COLOANE_SETARI), c);

  /* Orice coloana `*_config` a unei integrari (curier, facturare, plata, marketplace, marketing) cere cheia integrarilor. */
  const ALE_SETARILOR = new Set(["notifications_config", "card_discount_config", "cod_discount_config", "cod_fee_config", "returns_config", "cookie_banner_config", "gpsr_config", "cont_client_config"]);
  for (const [coloana, permisiuni] of Object.entries(COLOANE_SETARI)) {
    assert.ok(permisiuni.length > 0, coloana);
    for (const p of permisiuni) {
      assert.equal(ePermisiune(p), true, `${coloana}: ${p}`);
      assert.doesNotMatch(p, /\.vede$/, `${coloana} se schimba cu o permisiune de vedere`);
    }
    if (coloana.endsWith("_config") && !ALE_SETARILOR.has(coloana)) {
      assert.deepEqual([...permisiuni], ["integrari.administreaza"], `${coloana}: o cheie de integrare se schimba doar cu integrari.administreaza`);
    }
  }
  assert.deepEqual([...COLOANE_SETARI.stripe_config], ["integrari.administreaza"]);
  assert.deepEqual([...COLOANE_SETARI.smartbill_config], ["integrari.administreaza"]);
  assert.deepEqual([...COLOANE_SETARI.storefront_design], ["design.editeaza"]);
  assert.deepEqual([...COLOANE_SETARI.vat_rate], ["setari.vanzare.editeaza"]);
  assert.ok(COLOANE_SETARI.page_content.includes("pagini.editeaza") && !COLOANE_SETARI.smartbill_config.includes("pagini.editeaza" as never));
  assert.deepEqual([...PERMISIUNI_SCRIERE_SETARI], [...new Set(Object.values(COLOANE_SETARI).flat())].sort());
});

// ───────────────────────────── bucata generata din migratie ─────────────────────────────

test("⚠⚠ migratia rolurilor spune exact ce spune codul: bucata generata e la zi", () => {
  const migratie = citeste(MIGRATIE);
  assert.equal(puneGeneratul(migratie), migratie, "migratia a ramas in urma surselor: `npm run roluri-baza -- --scrie`");
  assert.equal(migratie.split(INCEPUT_GENERAT).length - 1, 1);
  assert.equal(migratie.split(SFARSIT_GENERAT).length - 1, 1);

  const generat = sqlGenerat();
  /* Cele cinci roluri, cu toate permisiunile lor, si lista permisiunilor cunoscute. */
  for (const r of ROLURI_DE_SISTEM) {
    assert.ok(generat.includes(`('${r.cheie}', '${r.nume}', '${r.descriere}',\n   array[${r.permisiuni.map((p) => `'${p}'`).join(", ")}])`), r.cheie);
  }
  assert.ok(generat.includes(`select array[${PERMISIUNI.map((p) => `'${p}'`).join(", ")}]::text[]`));
  assert.match(generat, /on conflict \(cheie\) where business_id is null\ndo update set nume = excluded\.nume, descriere = excluded\.descriere, permisiuni = excluded\.permisiuni;/);
  /* Harta coloanelor din setari: fiecare coloana cu permisiunile ei, restul inchise. */
  for (const [coloana, permisiuni] of Object.entries(COLOANE_SETARI)) {
    assert.ok(generat.includes(`    when '${coloana}' then array[${permisiuni.map((p) => `'${p}'`).join(", ")}]\n`), coloana);
  }
  assert.ok(generat.includes("    when 'updated_at' then null::text[]\n"));
  assert.ok(generat.includes("    else '{}'::text[]\n"), "o coloana necunoscuta se inchide, nu se deschide");
});

test("regulile pentru membri: una pe tabel si comanda, toate prin functia de membru, niciuna a proprietarului", () => {
  const reguli = reguliMembri();
  assert.equal(new Set(reguli.map((r) => `${r.tabel}|${r.comanda}`)).size, reguli.length, "doua reguli pe acelasi tabel si aceeasi comanda");
  const pe = (c: string) => reguli.filter((r) => r.comanda === c).length;
  assert.deepEqual({ select: pe("select"), insert: pe("insert"), update: pe("update"), delete: pe("delete") }, { select: 102, insert: 11, update: 12, delete: 11 });

  for (const r of reguli) {
    assert.match(r.expresie, /privat\.magazinele_(membrului\(array\['|in_care_sunt_membru\(\))/, `${r.tabel}: ${r.expresie}`);
    assert.doesNotMatch(r.expresie, /user_id|auth\.uid|magazinele_mele/, `${r.tabel}: regula membrilor nu vorbeste despre proprietar`);
  }
  /* Cadrul: orice membru activ. */
  const cadru = reguli.filter((r) => r.permisiuni === null).map((r) => `${r.tabel}|${r.comanda}|${r.expresie}`);
  assert.deepEqual(cadru, [
    "public.businesses|select|id in (select privat.magazinele_in_care_sunt_membru())",
    "privat.store_settings|select|business_id in (select privat.magazinele_in_care_sunt_membru())",
    "public.abonamente_magazin|select|business_id in (select privat.magazinele_in_care_sunt_membru())",
  ]);
  /* Magazinul insusi nu se modifica din browser de catre un membru. */
  assert.equal(reguli.some((r) => r.tabel === "public.businesses" && r.comanda !== "select"), false);
  assert.equal(reguli.some((r) => r.tabel === "public.abonamente_magazin" && r.comanda !== "select"), false);
  /* Membrii unui segment ajung la magazin prin segment. */
  assert.equal(
    reguli.find((r) => r.tabel === "public.customer_segment_members" && r.comanda === "select")!.expresie,
    "segment_id in (select p.id from public.customer_segments p where p.business_id in (select privat.magazinele_membrului(array['clienti.vede'])))",
  );
});

test("⚠ asteptarile pentru probele de pe baza: ce are voie fiecare rol, tabel cu tabel", () => {
  const pe = (cheie: string, activ = true) => {
    const a = asteptariAcces(rolulDeSistem(cheie)!.permisiuni, activ);
    return (tabel: string) => {
      const r = a.find((x) => x.tabel === tabel)!;
      return `${r.citeste ? "c" : "-"}${r.adauga ? "a" : "-"}${r.modifica ? "m" : "-"}${r.sterge ? "s" : "-"}`;
    };
  };
  const operator = pe("operator-comenzi");
  assert.equal(operator("public.orders"), "c-m-", "vede si modifica comenzile; nu le adauga si nu le sterge din browser");
  assert.equal(operator("public.products"), "c---");
  assert.equal(operator("public.return_requests"), "c-ms");
  assert.equal(operator("public.discounts"), "----");
  assert.equal(operator("public.businesses"), "c---");
  assert.equal(operator("privat.store_settings"), "c-m-", "regula pe rand il lasa (are comenzi.editeaza), coloanele le tine declansatorul");
  assert.equal(operator("public.site_analytics"), "----");

  const produse = pe("responsabil-produse");
  assert.equal(produse("public.orders"), "----");
  assert.equal(produse("public.products"), "cams");
  assert.equal(produse("public.media_library"), "cams");
  assert.equal(produse("privat.store_settings"), "c---", "nu are nicio permisiune care scrie in setari");

  const agent = pe("agent-vanzari");
  assert.equal(agent("public.orders"), "c-m-");
  assert.equal(agent("public.abandoned_carts"), "c-ms");
  assert.equal(agent("public.page_form_submissions"), "c-m-");
  assert.equal(agent("public.forms"), "c---", "vede formularele (are mesaje.vede), nu le editeaza");
  assert.equal(agent("public.invoices"), "----");

  const manager = pe("manager");
  assert.equal(manager("public.customers"), "c---");
  assert.equal(manager("public.notifications"), "c---");
  assert.equal(manager("public.invoices"), "----", "facturile abonamentului le vede doar cine are abonament.vede");
  assert.equal(manager("public.emag_offers"), "c---");

  const administrator = pe("administrator");
  for (const a of asteptariAcces(rolulDeSistem("administrator")!.permisiuni)) assert.equal(a.citeste, true, a.tabel);
  assert.equal(administrator("public.invoices"), "c---");

  /* Un membru suspendat: nimic, nici macar cadrul. */
  for (const a of asteptariAcces(rolulDeSistem("administrator")!.permisiuni, false)) {
    assert.deepEqual([a.citeste, a.adauga, a.modifica, a.sterge], [false, false, false, false], a.tabel);
  }
});

test("⚠⚠ amprentele rolurilor sunt cele ale bazei pe care s-a aplicat migratia", () => {
  /*
   * Cele patru amprente socotite pe baza DEMO dupa aplicarea bucatii generate (30.11.2026), egale cu cele din cod.
   * 04.12.2026, dupa lansarea Okazii, Altex si BaseLinker (zece tabele si trei coloane de setari noi), socotite pe
   * productie si pe demo, la fel amandoua.
   * 05.12.2026, dupa lansarea PayU si Viva (doua tabele de plati si doua coloane de setari noi, deschise chiar de
   * migratiile lor), socotite pe productie si pe demo, la fel amandoua.
   * 08.12.2026, dupa lansarea unica (LibraPay, ING WebPay, UniCredit eGenius, BCR GP webpay: patru tabele
   * de plati si patru coloane de setari noi, deschise chiar de migratiile lor), socotite pe productie si pe demo, la
   * fel amandoua.
   * Ultima data: 14.12.2026, dupa lansarea OptinMonster (o coloana de setari noua, `optinmonster_config`, deschisa
   * chiar de migratia ei; s-a schimbat numai amprenta coloanelor), socotite pe productie si pe demo, la fel amandoua.
   * Cand proba cade, matricea de roluri (sau harta tabelelor ori a coloanelor din setari) s-a schimbat. Atunci:
   *   1. `npm run roluri-baza -- --scrie`, apoi bucata tiparita de `npm run roluri-baza -- --sql` se ruleaza pe baza
   *      (se poate repeta: rolurile si regulile se aduc la zi, nu se dubleaza);
   *   2. `npm run roluri-amprente`: se ruleaza pe baza interogarea tiparita si se compara cu amprentele tiparite;
   *   3. se scriu aici amprentele noi. Fara pasii 1 si 2, codul ar spune una, iar baza alta.
   */
  assert.deepEqual(amprenteRoluri(), {
    permisiuni: "f4ccf13b1b9f1a08a89013e89c239e02",
    roluri: "1c7f07d0db843afeb9d9ee9a469bc9eb",
    reguli: "9532976f1d6773b39a5b33b1d77cd149",
    coloane: "8145ab932f80671abe7a006278d287a2",
  });
  /* Interogarea citeste regulile dupa numele lor si doar pe cele ale omului logat. */
  assert.match(INTEROGARE_AMPRENTE, /when 'select' then 'membri_citesc' when 'insert' then 'membri_adauga' when 'update' then 'membri_modifica' when 'delete' then 'membri_sterg'/);
  assert.match(INTEROGARE_AMPRENTE, /roles::text = '\{authenticated\}'/);
});

// ───────────────────────────── migratia ─────────────────────────────

test("⚠⚠ migratia e aditiva: nu scoate si nu schimba nicio regula a proprietarului", () => {
  const migratie = citeste(MIGRATIE);
  const faraComentarii = migratie.replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(faraComentarii, /\bdrop\s+(policy|table|trigger|function|index|column)\b/i, "migratia nu scoate nimic");
  /* Singurul `alter policy` e in unealta, care atinge doar regula cu numele primit: cele noi. */
  assert.equal((faraComentarii.match(/alter policy/gi) ?? []).length, 1);
  assert.equal((faraComentarii.match(/create policy/gi) ?? []).length, 1);
  assert.match(faraComentarii, /execute format\('create policy %I on %s as permissive for %s to authenticated %s', p_nume, p_tabel, v_comanda, v_conditii\);/, "regulile noi sunt doar pentru omul logat");
  /* Numele regulilor puse: cele patru ale membrilor si cele patru ale tabelelor noi. Niciun nume de regula veche. */
  const nume = new Set([...faraComentarii.matchAll(/privat\.pune_regula\('[a-z_.]+', '([a-z_]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...nume].sort(), ["echipa_se_citeste", "invitatiile_se_citesc", "jurnalul_se_citeste", "rolurile_se_citesc"]);
  /*
   * „Vechi” = regulile de dinaintea lucrarii. Din 01.12.2026 schema de referinta le are si pe ale lucrarii, deci ele
   * se dau la o parte inainte de comparatie: altfel fiecare nume s-ar gasi pe sine.
   */
  const vechi = new Set(reguliDeDinainte().map((r) => r.nume.replace(/"/g, "")));
  for (const n of [...nume, "membri_citesc", "membri_adauga", "membri_modifica", "membri_sterg"]) assert.ok(!vechi.has(n), `${n} e numele unei reguli care exista deja`);
  /* Iar pe tabelele de dinainte, lucrarea a pus NUMAI reguli cu cele patru nume ale membrilor. */
  const aleLucrariiPeTabeleVechi = reguliDinBaseline()
    .filter((r) => eALucrarii(r) && !(r.schema === "public" && TABELE_ALE_LUCRARII.has(r.tabel)))
    .map((r) => r.nume);
  assert.deepEqual([...new Set(aleLucrariiPeTabeleVechi)].sort(), ["membri_adauga", "membri_citesc", "membri_modifica", "membri_sterg"]);
});

test("⚠⚠ schema de referinta (adica productia) poarta regulile membrilor exact cum le scrie codul", () => {
  /*
   * Din 01.12.2026 regulile membrilor sunt in productie, iar schema de referinta E productia (o tine la zi jobul
   * „schema din Git = productie”). Aici se citesc din ea in forma canonica a amprentei: tabel, comanda si permisiunile
   * din expresie (`*` = orice membru activ). O regula schimbata de mana in productie, ori matricea schimbata in cod
   * fara migratia ei, face proba sa cada cu randul in fata.
   */
  const text = citeste(BASELINE);
  const numeDupaComanda: Record<string, string> = {
    select: "membri_citesc", insert: "membri_adauga", update: "membri_modifica", delete: "membri_sterg",
  };
  const dinSchema: string[] = [];
  for (const m of text.matchAll(/^create policy (membri_[a-z]+) on (\w+)\.(\w+) as PERMISSIVE for (\w+) to ([^\n]*?) (?:using|with check) ([\s\S]*?);\n/gm)) {
    const [, nume, schema, tabel, comandaBrut, roluri, corp] = m;
    const comanda = comandaBrut.toLowerCase();
    assert.equal(nume, numeDupaComanda[comanda], `${schema}.${tabel}: ${nume} pe ${comanda}`);
    assert.equal(roluri, "authenticated", `${schema}.${tabel}.${nume}: regula membrilor e doar pentru omul logat`);
    if (comanda === "update") {
      const [citire, scriere] = corp.split(" with check ");
      assert.equal(citire, scriere, `${schema}.${tabel}.${nume}: randul schimbat trebuie sa ramana sub aceeasi conditie`);
    }
    const permisiuni = [...new Set([...corp.matchAll(/'([a-z.]+)'::text/g)].map((p) => p[1]))].sort();
    dinSchema.push(`${schema}.${tabel}|${comanda}|${corp.includes("magazinele_in_care_sunt_membru") ? "*" : permisiuni.join(",")}`);
  }
  const dinCod = reguliMembri()
    .map((r) => `${r.tabel}|${r.comanda}|${r.permisiuni === null ? "*" : [...r.permisiuni].sort().join(",")}`);
  assert.equal(dinSchema.length, 136, "regulile membrilor din schema de referinta");
  assert.deepEqual(dinSchema.sort(), dinCod.sort());
});

test("⚠⚠ nicio functie cu drepturi depline din migratie nu ramane deschisa tuturor", () => {
  const migratie = citeste(MIGRATIE);
  const definer = [...migratie.matchAll(/create or replace function (privat\.[a-z_]+)\(([^)]*)\)[\s\S]*?\$function\$/g)]
    .filter((m) => /security definer/.test(m[0]))
    .map((m) => m[1]);
  assert.deepEqual(definer.sort(), ["privat.magazinele_in_care_sunt_membru", "privat.magazinele_mele", "privat.magazinele_membrului"]);
  for (const f of definer) {
    assert.match(migratie, new RegExp(`revoke execute on function ${f.replace(".", "\\.")}\\([^)]*\\) from public;`), `${f}: fara revocare de la public`);
    assert.match(migratie, new RegExp(`revoke execute on function ${f.replace(".", "\\.")}\\([^)]*\\) from anon;`), `${f}: fara revocare de la anon`);
  }
  /* Functiile de membru raspund doar despre cel care intreaba. */
  assert.equal((migratie.match(/m\.user_id = \(select auth\.uid\(\)\)/g) ?? []).length, 2);
  /* Un rand suspendat nu deschide nimic, iar rolul trebuie sa fie de sistem sau al aceluiasi magazin. */
  assert.match(migratie, /and m\.stare = 'activ'\s+and \(r\.business_id is null or r\.business_id = m\.business_id\)\s+and r\.permisiuni && p_permisiuni/);
  /* Tabelele noi nu se scriu din browser. */
  for (const t of ["roluri_magazin", "membri_magazin", "invitatii_magazin", "jurnal_magazin"]) {
    assert.match(migratie, new RegExp(`revoke all on table public\\.${t} from authenticated;\\ngrant select on table public\\.${t} to authenticated;`), t);
    assert.match(migratie, new RegExp(`alter table public\\.${t} enable row level security;`), t);
  }
});
