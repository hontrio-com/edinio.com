import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/*
 * RANDURILE UNUI MAGAZIN NU PLEACA ODATA CU OMUL CARE LE-A SCRIS (01.12.2026).
 *
 * Gasit la prima mutare de proprietate din productie. Biblioteca media, istoricul importurilor si sursele de stoc
 * tineau randurile magazinului si pe numele omului care le-a scris, cu `on delete cascade` spre `auth.users`. Cat timp
 * un magazin avea un singur om, stergerea contului lui stergea oricum magazinul. De la lansarea lucrarii „magazine si
 * roluri” omul acela poate fi fostul proprietar (dupa o mutare) ori un membru al echipei, iar contul lui sters ar fi
 * luat din magazin fisierele, importurile si sursele de stoc. Migratia
 * `2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql` le-a facut `on delete set null`.
 *
 * Proba de aici citeste SCHEMA DE REFERINTA (cea a productiei) si tine regula pentru orice tabel, de acum inainte:
 * un tabel al magazinului (are `business_id`) nu are voie sa piarda randuri la stergerea unui om, in afara celor
 * numite mai jos, fiecare cu motivul lui. Un tabel nou care leaga autorul cu `on delete cascade` cade aici.
 *
 * ⚠ Pana cand migratia e aplicata in productie si schema de referinta e regenerata, primele doua probe CAD (schema
 * de referinta le arata inca pe cele trei cu `cascade`): asa se vede ca proba prinde ce trebuie.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const citeste = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");
const faraComentarii = (sql: string) => sql.replace(/^\s*--.*$/gm, "");

const REFERINTA = citeste("migrations/000-schema-baseline.sql");
const MIGRATIE = "migrations/2027-02-20-randurile-magazinului-nu-pleaca-cu-omul.sql";
const TABELE = ["media_library", "product_imports", "stock_feed_sources"] as const;

/** Corpul unui `create table` din schema de referinta (ultima coloana poarta si paranteza de inchidere). */
function tabelul(nume: string): string {
  const m = new RegExp(`^create table if not exists public\\.${nume} \\(\\n([\\s\\S]*?)\\);$`, "m").exec(REFERINTA);
  assert.ok(m, `tabelul public.${nume} lipseste din schema de referinta`);
  return m[1];
}
const areMagazin = (nume: string) => /^ {2}business_id uuid\b/m.test(tabelul(nume));

/** Legaturile spre om (`auth.users`) din schema de referinta, cu ce se intampla cu randul cand omul dispare. */
const SPRE_OM = [...REFERINTA.matchAll(
  /^alter table public\.([a-z_]+) add constraint ([a-z_]+) FOREIGN KEY \(([a-z_]+)\) REFERENCES auth\.users\(id\)(?: ON DELETE (CASCADE|SET NULL|RESTRICT|NO ACTION|SET DEFAULT))?;$/gm,
)].map((m) => ({ tabel: m[1], legatura: m[2], coloana: m[3], laStergere: m[4] ?? "NO ACTION" }));

/*
 * Randurile care AU VOIE sa plece odata cu omul, desi poarta si un magazin. Doua feluri:
 *   - „ale omului”: ii sunt adresate lui ori il descriu pe el in magazin, nu magazinul;
 *   - „pe numele proprietarului”: codul le scrie pe numele proprietarului de ACUM al magazinului (regula
 *     `omulEvenimentului`, tinuta de `omul-evenimentului.test.ts`), nu al celui care a facut plata, deci nu ajung pe
 *     numele unui membru al echipei. Contul proprietarului nu se poate sterge cat timp magazinul are echipa, iar fara
 *     echipa magazinul pleaca oricum cu el.
 */
const PLEACA_CU_OMUL: Record<string, "ale omului" | "pe numele proprietarului"> = {
  "abonamente_magazin.cont_in_asteptare": "ale omului", // plata care inca isi asteapta magazinul
  "email_automations.user_id": "ale omului", // urma unui e-mail pe care l-a primit el
  "membri_magazin.user_id": "ale omului", // locul lui in echipa
  "notifications.user_id": "ale omului", // instiintarile care ii sunt adresate
  "stare_membru.user_id": "ale omului", // ce a vazut el in magazin
  "support_tickets.user_id": "ale omului", // discutia lui cu suportul platformei
  "domain_orders.user_id": "pe numele proprietarului",
  "domains.user_id": "pe numele proprietarului",
  "invoices.user_id": "pe numele proprietarului",
};

/** Ce trece la noul proprietar la mutarea proprietatii: tot ce e „pe numele proprietarului”, plus ce i s-a adresat ca proprietar. */
const TREC_LA_MUTARE = ["domain_orders", "domains", "email_automations", "invoices", "notifications"];

test("⚠ niciun tabel al magazinului nu pierde randuri la stergerea unui om, in afara celor numite", () => {
  assert.ok(SPRE_OM.length >= 20, `am citit doar ${SPRE_OM.length} legaturi spre om: forma schemei de referinta s-a schimbat?`);
  const pleaca = SPRE_OM
    .filter((l) => l.laStergere === "CASCADE" && areMagazin(l.tabel))
    .map((l) => `${l.tabel}.${l.coloana}`)
    .sort();
  assert.deepEqual(pleaca, Object.keys(PLEACA_CU_OMUL).sort(),
    "Un tabel al magazinului isi leaga randurile de un om cu `on delete cascade`: cand omul acela (un membru al echipei, "
    + "ori fostul proprietar dupa o mutare) isi sterge contul, randurile dispar din magazin. Leaga autorul cu "
    + "`on delete set null`, ori trece tabelul in lista de mai sus cu motivul lui.");
});

test("cele trei tabele: autorul e optional si legatura lui e `on delete set null`", () => {
  for (const tabel of TABELE) {
    const legatura = SPRE_OM.find((l) => l.tabel === tabel && l.coloana === "user_id");
    assert.ok(legatura, `${tabel}: legatura spre om lipseste`);
    assert.equal(legatura.legatura, `${tabel}_user_id_fkey`);
    assert.equal(legatura.laStergere, "SET NULL", `${tabel}: randul inca pleaca odata cu omul`);
    assert.match(tabelul(tabel), /^ {2}user_id uuid,$/m, `${tabel}: coloana autorului e inca obligatorie`);
    /* Randul ramane al magazinului si pleaca numai odata cu el. */
    assert.match(REFERINTA, new RegExp(`^alter table public\\.${tabel} add constraint ${tabel}_business_id_fkey FOREIGN KEY \\(business_id\\) REFERENCES businesses\\(id\\) ON DELETE CASCADE;$`, "m"));
    assert.match(tabelul(tabel), /^ {2}business_id uuid not null,$/m);
  }
  /* Randurile unui import pleaca odata cu importul, deci raman si ele cat ramane el. */
  assert.match(REFERINTA, /^alter table public\.product_import_rows add constraint product_import_rows_import_id_fkey FOREIGN KEY \(import_id\) REFERENCES product_imports\(id\) ON DELETE CASCADE;$/m);
});

test("ce e „pe numele proprietarului” chiar se muta odata cu proprietatea", () => {
  const mutare = faraComentarii(citeste("migrations/2027-02-19-mutarea-proprietatii-pana-la-capat.sql"));
  const corp = mutare.slice(mutare.indexOf("create or replace function public.muta_proprietatea_magazinului("));
  const aleProprietarului = Object.entries(PLEACA_CU_OMUL).filter(([, fel]) => fel === "pe numele proprietarului").map(([cheie]) => cheie.split(".")[0]);
  for (const tabel of aleProprietarului) assert.ok(TREC_LA_MUTARE.includes(tabel), `${tabel} e pe numele proprietarului, dar nu e in lista celor care trec la mutare`);
  for (const tabel of TREC_LA_MUTARE) {
    assert.match(corp, new RegExp(`update public\\.${tabel} [a-z]\\s+set user_id = p_catre`),
      `${tabel}: mutarea proprietatii nu trece randurile la noul proprietar, deci ar ramane pe numele celui vechi`);
  }
  /* Cele trei tabele cu autor NU se muta: randul ramane al magazinului, cu numele celui care l-a scris. */
  for (const tabel of TABELE) assert.doesNotMatch(corp, new RegExp(`update public\\.${tabel}\\b`), tabel);
});

test("migratia: schimba numai cele trei legaturi si cele trei coloane, si se poate rula de mai multe ori", () => {
  const brut = citeste(MIGRATIE);
  const sql = faraComentarii(brut);
  /* Trece prin conector, unde barele inverse se pierd pe drum. */
  assert.equal(brut.includes(String.fromCharCode(92)), false, "migratia are o bara inversa");

  assert.doesNotMatch(sql, /\bcreate (table|trigger|policy|index|unique index|type|view|or replace function|function)\b|\badd column\b|\bdrop (table|column|function|policy|trigger|index)\b|\bgrant\b|\brevoke\b/,
    "migratia nu adauga si nu scoate obiecte: schimba doar legaturi si obligativitatea unei coloane");
  const atinse = [...new Set([...sql.matchAll(/alter table public\.([a-z_]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(atinse, [...TABELE].sort());

  for (const tabel of TABELE) {
    const legatura = `${tabel}_user_id_fkey`;
    assert.ok(sql.includes(`alter table public.${tabel} alter column user_id drop not null;`), `${tabel}: coloana nu devine optionala`);
    /* Legatura veche se scoate NUMAI daca nu e deja cea noua, iar cea noua se pune numai daca lipseste. */
    assert.match(sql, new RegExp(
      `if exists \\(select 1 from pg_constraint where conname = '${legatura}'\\s+and conrelid = 'public\\.${tabel}'::regclass and confdeltype <> 'n'\\) then\\s+`
      + `alter table public\\.${tabel} drop constraint ${legatura};\\s+end if;\\s+`
      + `if not exists \\(select 1 from pg_constraint where conname = '${legatura}'\\s+and conrelid = 'public\\.${tabel}'::regclass\\) then\\s+`
      + `alter table public\\.${tabel} add constraint ${legatura}\\s+foreign key \\(user_id\\) references auth\\.users\\(id\\) on delete set null;\\s+end if;`));
  }
  assert.equal(sql.split("on delete set null").length - 1, 3);
  assert.doesNotMatch(sql, /on delete cascade/);
  /* Nu sta la coada dupa un zavor: renunta si se ruleaza din nou. */
  assert.match(sql, /^set local lock_timeout = '5s';$/m);
  assert.match(sql, /notify pgrst, 'reload schema';\s*$/);
});

test("tipurile bazei spun ca autorul poate lipsi, iar codul il scrie in continuare", () => {
  const tipuri = citeste("src/types/database.types.ts");
  for (const tabel of TABELE) {
    const i = tipuri.indexOf(`\n      ${tabel}: {\n`);
    assert.notEqual(i, -1, tabel);
    const bloc = tipuri.slice(i, tipuri.indexOf("\n        Relationships: [", i));
    assert.equal(bloc.split("\n          user_id: string | null\n").length - 1, 1, `${tabel}: Row`);
    assert.equal(bloc.split("\n          user_id?: string | null\n").length - 1, 2, `${tabel}: Insert si Update`);
    assert.doesNotMatch(bloc, /\n {10}user_id\??: string\n/, `${tabel}: a ramas o forma obligatorie`);
  }
  /* Cine scrie un rand isi pune numele pe el: coloana e optionala pentru ca omul poate disparea, nu ca sa ramana goala. */
  assert.match(citeste("src/lib/actions/media.actions.ts"), /const row = \{\s*business_id: ctx\.businessId,\s*user_id: ctx\.userId,/);
  assert.match(citeste("src/lib/actions/import.actions.ts"), /\.from\("product_imports"\)\s*\.insert\(\{\s*business_id: businessId,\s*user_id: user\.id,/);
  assert.match(citeste("src/lib/actions/stock-feed-sources.actions.ts"), /await insertSource\(owner\.admin, \{\s*business_id: owner\.businessId,\s*user_id: owner\.userId,/);
});
