import { PERMISIUNI, ROLURI_DE_SISTEM } from "./permisiuni";
import {
  COLOANE_SETARI, COLOANE_SETARI_DE_SISTEM, PERMISIUNI_SCRIERE_SETARI, TABELE_ALE_CONTULUI_VAZUTE_DE_MEMBRI,
  TABELE_ALE_MAGAZINULUI, TABELE_DE_CADRU, type AccesTabel,
} from "./permisiuni-baza";

/*
 * PARTEA DE BAZA DE DATE A ROLURILOR, GENERATA din sursa unica (`permisiuni.ts`, `permisiuni-baza.ts`).
 *
 * `scripts/roluri-in-baza.mjs --scrie` pune ce iese de aici intre cele doua marcaje din migratia rolurilor, iar proba
 * `roluri-sql.test.ts` cade cand migratia a ramas in urma surselor. Asa, regula din baza nu poate spune altceva decat
 * matricea din cod.
 *
 * Tot de aici isi iau asteptarile si probele de pe baza (`asteptariAcces`): ce are voie un rol pe fiecare tabel.
 *
 * Modul PUR: doar siruri.
 */

export const INCEPUT_GENERAT =
  "-- >>> GENERAT din src/lib/acces/permisiuni.ts si permisiuni-baza.ts (`npm run roluri-baza -- --scrie`). NU se editeaza de mana.";
export const SFARSIT_GENERAT = "-- <<< GENERAT";

export type Comanda = "select" | "insert" | "update" | "delete";

const sir = (s: string) => `'${s.replace(/'/g, "''")}'`;
const vector = (valori: readonly string[]) => `array[${valori.map(sir).join(", ")}]`;

/** „Randul e al unui magazin in care sunt membru activ cu una dintre aceste permisiuni.” */
function cuPermisiuni(permisiuni: readonly string[], prin?: AccesTabel["prin"]): string {
  const magazine = `select privat.magazinele_membrului(${vector(permisiuni)})`;
  if (!prin) return `business_id in (${magazine})`;
  return `${prin.coloana} in (select p.id from public.${prin.tabel} p where p.business_id in (${magazine}))`;
}

/** „Randul e al unui magazin in care sunt membru activ”, cu orice rol. */
function caMembru(coloana: string): string {
  return `${coloana} in (select privat.magazinele_in_care_sunt_membru())`;
}

export interface RegulaMembri {
  /** Cu schema: `public.orders`, `privat.store_settings`. */
  tabel: string;
  comanda: Comanda;
  expresie: string;
  /** Permisiunile care deschid regula; `null` = orice membru activ (tabelele de cadru). */
  permisiuni: readonly string[] | null;
}

/** Toate regulile pentru membri, in ordinea in care se scriu in migratie. */
export function reguliMembri(): RegulaMembri[] {
  const reguli: RegulaMembri[] = [];

  /* Cadrul panoului: orice membru activ citeste magazinul, setarile si abonamentul lui. */
  for (const tabel of TABELE_DE_CADRU) {
    const [schema, nume] = tabel.includes(".") ? tabel.split(".") : ["public", tabel];
    reguli.push({
      tabel: `${schema}.${nume}`,
      comanda: "select",
      expresie: caMembru(nume === "businesses" ? "id" : "business_id"),
      permisiuni: null,
    });
  }
  /* Setarile: ce coloana are voie sa schimbe fiecare o tine declansatorul `paza_coloanelor_membri`. */
  reguli.push({
    tabel: "privat.store_settings",
    comanda: "update",
    expresie: cuPermisiuni(PERMISIUNI_SCRIERE_SETARI),
    permisiuni: PERMISIUNI_SCRIERE_SETARI,
  });

  for (const [tabel, permisiuni] of Object.entries(TABELE_ALE_CONTULUI_VAZUTE_DE_MEMBRI)) {
    reguli.push({ tabel: `public.${tabel}`, comanda: "select", expresie: cuPermisiuni(permisiuni), permisiuni });
  }

  for (const [tabel, acces] of Object.entries(TABELE_ALE_MAGAZINULUI)) {
    const pe = (comanda: Comanda, permisiuni: readonly string[] | undefined) => {
      if (!permisiuni || permisiuni.length === 0) return;
      reguli.push({ tabel: `public.${tabel}`, comanda, expresie: cuPermisiuni(permisiuni, acces.prin), permisiuni });
    };
    pe("select", acces.citeste);
    pe("insert", acces.adauga);
    pe("update", acces.modifica);
    pe("delete", acces.sterge);
  }
  return reguli;
}

/** Functia din baza care spune ce permisiuni cere schimbarea unei coloane din setari de catre un membru. */
function sqlColoaneSetari(): string {
  const randuri = Object.entries(COLOANE_SETARI)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([coloana, permisiuni]) => `    when ${sir(coloana)} then ${vector(permisiuni)}`);
  const sistem = COLOANE_SETARI_DE_SISTEM.map((c) => `    when ${sir(c)} then null::text[]`);
  return [
    "-- Ce permisiuni lasa un MEMBRU sa schimbe o coloana din setarile magazinului (oricare dintre ele).",
    "-- `null` = coloana se schimba singura, nu cere nimic. Vector gol = doar proprietarul (asa porneste orice coloana noua).",
    "create or replace function privat.setari_permisiunile_coloanei(p_coloana text)",
    "returns text[]",
    "language sql",
    "immutable",
    "set search_path = ''",
    "as $g$",
    "  select case p_coloana",
    ...sistem,
    ...randuri,
    "    else '{}'::text[]",
    "  end",
    "$g$;",
  ].join("\n");
}

function sqlPermisiuniCunoscute(): string {
  return [
    "-- Toate permisiunile care exista. Un rol nu poate purta alta cheie (declansatorul `rol_cu_permisiuni_cunoscute`).",
    "create or replace function privat.permisiuni_cunoscute()",
    "returns text[]",
    "language sql",
    "immutable",
    "set search_path = ''",
    "as $g$",
    `  select ${vector(PERMISIUNI)}::text[]`,
    "$g$;",
  ].join("\n");
}

function sqlRoluriDeSistem(): string {
  const valori = ROLURI_DE_SISTEM.map(
    (r) => `  (${sir(r.cheie)}, ${sir(r.nume)}, ${sir(r.descriere)},\n   ${vector(r.permisiuni)})`,
  );
  return [
    "-- Rolurile de sistem, comune tuturor magazinelor (fara magazin, cu cheie). Rularea repetata le aduce la zi.",
    "insert into public.roluri_magazin (cheie, nume, descriere, permisiuni) values",
    valori.join(",\n"),
    "on conflict (cheie) where business_id is null",
    "do update set nume = excluded.nume, descriere = excluded.descriere, permisiuni = excluded.permisiuni;",
  ].join("\n");
}

function sqlReguli(): string {
  const randuri = reguliMembri().map(
    (r) => `select privat.pune_regula_membri(${sir(r.tabel)}, ${sir(r.comanda)}, $r$${r.expresie}$r$);`,
  );
  return [
    "-- Regulile pentru MEMBRI, alaturi de cele ale proprietarului (care nu se ating). Rularea repetata le aduce la zi.",
    ...randuri,
  ].join("\n");
}

/** Tot ce se genereaza, cu marcajele lui, gata de pus in migratie. */
export function sqlGenerat(): string {
  return [
    INCEPUT_GENERAT,
    "",
    sqlPermisiuniCunoscute(),
    "",
    sqlColoaneSetari(),
    "",
    sqlRoluriDeSistem(),
    "",
    sqlReguli(),
    "",
    SFARSIT_GENERAT,
  ].join("\n");
}

/** Inlocuieste bucata dintre marcaje dintr-o migratie cu cea generata acum. Arunca daca marcajele lipsesc. */
export function puneGeneratul(migratie: string): string {
  const inceput = migratie.indexOf(INCEPUT_GENERAT);
  const sfarsit = migratie.indexOf(SFARSIT_GENERAT);
  if (inceput < 0 || sfarsit < inceput) throw new Error("migratia rolurilor nu are marcajele bucatii generate");
  return migratie.slice(0, inceput) + sqlGenerat() + migratie.slice(sfarsit + SFARSIT_GENERAT.length);
}

/*
 * CE ARE VOIE UN ROL PE FIECARE TABEL, pentru probele de pe baza (PLAN.md, capitolul 8.2).
 *
 * Pentru o multime de permisiuni, spune pe fiecare tabel cu regula pentru membri ce comenzi ii sunt deschise. Proba
 * de pe baza masoara ce poate cu adevarat fiecare persoana si compara: unde are voie, trebuie sa vada si sa poata
 * exact cat proprietarul; unde nu, exact cat un strain.
 */
export interface AccesAsteptat {
  tabel: string;
  citeste: boolean;
  adauga: boolean;
  modifica: boolean;
  sterge: boolean;
}

export function asteptariAcces(permisiuniRol: readonly string[], membruActiv = true): AccesAsteptat[] {
  const are = new Set(membruActiv ? permisiuniRol : []);
  const pe = new Map<string, AccesAsteptat>();
  for (const r of reguliMembri()) {
    const rand = pe.get(r.tabel) ?? { tabel: r.tabel, citeste: false, adauga: false, modifica: false, sterge: false };
    const deschisa = membruActiv && (r.permisiuni === null || r.permisiuni.some((p) => are.has(p)));
    if (r.comanda === "select") rand.citeste = deschisa;
    if (r.comanda === "insert") rand.adauga = deschisa;
    if (r.comanda === "update") rand.modifica = deschisa;
    if (r.comanda === "delete") rand.sterge = deschisa;
    pe.set(r.tabel, rand);
  }
  return [...pe.values()].sort((a, b) => a.tabel.localeCompare(b.tabel));
}
