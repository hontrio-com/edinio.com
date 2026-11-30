import { CALCULATA, cerinteleDinCod, type IntrareCod } from "./cerinte-din-cod";
import * as cerinte from "./cerinte";
import { DOAR_PROPRIETARUL, ORICE_MEMBRU, permisiunileCerintei, trece, type Calitate, type Cerinta } from "./cerinte";
import { CERINTE_CALCULATE } from "./exceptii-poarta";
import { MODULE, PERMISIUNI, ROLURI_DE_SISTEM, type Modul, type Permisiune } from "./permisiuni";

/*
 * LISTA „FUNCTIE → PERMISIUNE” (etapa E7 din docs/magazine-si-roluri/PLAN.md).
 *
 * Se scoate din cod (`./cerinte-din-cod`), se tine scrisa in `permisiuni-pe-functii.json` si se arata, pe scurt, in
 * `docs/magazine-si-roluri/PERMISIUNI-PE-FUNCTII.md`. Proba `permisiuni-pe-functii.test.ts` cade cand fisierul scris
 * nu mai e la zi cu codul: o permisiune schimbata la o functie se vede intr-o diferenta de un rand, nu trece nevazuta.
 *
 * ⚠ Numai pentru probe si scripturi (citeste fisierele sursa). Nu se importa din aplicatie.
 */

/** Semnul dintre cerintele unei functii care cheama poarta de mai multe ori: pe unele drumuri le cere pe toate. */
export const SI = " + ";

/** Cheia unei intrari in lista: `fisier::functie`, sau doar fisierul, la pagini. */
export function cheiaIntrarii(x: IntrareCod): string {
  return x.fel === "pagina" ? x.fisier : `${x.fisier}::${x.nume}`;
}

/** Cerinta scrisa ca text (`comenzi.vede`, `a|b`, `VEDE_LISTARI`, `ORICE_MEMBRU`), intoarsa ca valoare. `null` = socotita la rulare. */
export function cerintaDinText(text: string): Cerinta | null {
  if (text === CALCULATA) return null;
  if (text === "ORICE_MEMBRU") return ORICE_MEMBRU;
  if (text === "DOAR_PROPRIETARUL") return DOAR_PROPRIETARUL;
  if (/^[A-Z][A-Z_]+$/.test(text)) {
    const lista = (cerinte as unknown as Record<string, unknown>)[text];
    if (!Array.isArray(lista)) throw new Error(`cerinta „${text}” nu e o lista din ./cerinte`);
    return lista as Permisiune[];
  }
  const bucati = text.split("|");
  for (const p of bucati) if (!(PERMISIUNI as readonly string[]).includes(p)) throw new Error(`„${p}” nu e o permisiune`);
  return bucati.length === 1 ? (bucati[0] as Permisiune) : (bucati as Permisiune[]);
}

/** Functiile, rutele si paginile care trec prin poarta, fiecare cu cerinta ei, in ordinea cheilor. */
export function listaFunctiilor(intrari: readonly IntrareCod[]): Record<string, string> {
  const lista: Record<string, string> = {};
  for (const x of intrari) if (x.cerinte.length > 0) lista[cheiaIntrarii(x)] = x.cerinte.join(SI);
  return Object.fromEntries(Object.entries(lista).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export type Hotarare = "are" | "refuzat" | "depinde";

/**
 * Ce se intampla cand omul cu calitatea data cheama functia: are voie, e refuzat, sau depinde de ce cere (functiile
 * cu cerinta socotita la rulare: anuleaza sau doar editeaza, sterge sau doar schimba).
 *
 * O functie cu mai multe cerinte (`a + b`) le cere pe toate pe macar un drum: aici „are voie” inseamna ca trece de
 * toate, deci ca poate face tot ce face functia.
 */
export function hotarareaPentru(calitate: Calitate, cheie: string, cerinta: string): Hotarare {
  const bucati = cerinta.split(SI);
  let trecute = 0;
  let toate = 0;
  for (const text of bucati) {
    const c = cerintaDinText(text);
    const deIncercat: Cerinta[] = c !== null ? [c] : (CERINTE_CALCULATE[cheie]?.pot ?? []).map((p) => p as Cerinta);
    if (c === null && deIncercat.length === 0) throw new Error(`${cheie}: cerinta e socotita la rulare, dar nu e in CERINTE_CALCULATE`);
    for (const una of deIncercat) {
      toate++;
      if (trece(calitate, una)) trecute++;
    }
  }
  return trecute === toate ? "are" : trecute === 0 ? "refuzat" : "depinde";
}

/** Calitatea de membru a unui rol de sistem, pentru socoteli. */
export function calitateaRolului(cheie: string): Calitate {
  const rol = ROLURI_DE_SISTEM.find((r) => r.cheie === cheie);
  if (!rol) throw new Error(`nu exista rolul „${cheie}”`);
  return { fel: "membru", rol: { id: cheie, cheie, nume: rol.nume }, permisiuni: rol.permisiuni };
}

export interface NumarPeRol { are: number; refuzat: number; depinde: number }

/** Pentru fiecare rol de sistem: la cate functii are voie, la cate e refuzat, la cate depinde de ce cere. */
export function numaratoareaPeRoluri(lista: Readonly<Record<string, string>>): Record<string, NumarPeRol> {
  const iesire: Record<string, NumarPeRol> = {};
  for (const rol of ROLURI_DE_SISTEM) {
    const n: NumarPeRol = { are: 0, refuzat: 0, depinde: 0 };
    const calitate = calitateaRolului(rol.cheie);
    for (const [cheie, cerinta] of Object.entries(lista)) n[hotarareaPentru(calitate, cheie, cerinta)]++;
    iesire[rol.cheie] = n;
  }
  return iesire;
}

/** Ce se tine scris in `permisiuni-pe-functii.json`. */
export interface ListaScrisa {
  functii: Record<string, string>;
  roluri: Record<string, NumarPeRol>;
}

export function listaDinCod(radacina: string): ListaScrisa {
  const functii = listaFunctiilor(cerinteleDinCod(radacina));
  return { functii, roluri: numaratoareaPeRoluri(functii) };
}

export function textulListei(lista: ListaScrisa): string {
  return `${JSON.stringify(lista, null, 2)}\n`;
}

// ───────────────────────────── rezumatul de citit ─────────────────────────────

const scurt = (cheie: string): string => cheie
  .replace(/^src\/lib\/actions\//, "").replace(/\.actions\.ts::/, " · ")
  .replace(/^src\/app\/api\//, "/api/").replace(/\/route\.ts::/, " ")
  .replace(/^src\/app\/\(dashboard\)\//, "").replace(/\/page\.tsx$/, "").replace(/^layout\.tsx$/, "cadrul panoului");

const felulCheii = (cheie: string): "actiuni" | "rute" | "pagini" =>
  cheie.startsWith("src/app/api/") ? "rute" : cheie.includes("::") ? "actiuni" : "pagini";

/** Modulul de care tine o cerinta scrisa ca text (al primei permisiuni), sau un nume pentru cele fara permisiune. */
function modululCerintei(text: string): string {
  const c = cerintaDinText(text.split(SI)[0]);
  if (c === null) return "(socotita la rulare)";
  if (c === ORICE_MEMBRU) return "(orice om din echipa)";
  if (c === DOAR_PROPRIETARUL) return "(doar proprietarul)";
  const prima = permisiunileCerintei(c)[0];
  return prima.slice(0, prima.lastIndexOf("."));
}

/** O cerinta, scrisa de citit intr-un tabel: `a` sau `b`, cu listele numite desfacute. Fara bara verticala (ar rupe tabelul). */
function deCitit(cerinta: string): string {
  return cerinta.split(SI).map((text) => {
    if (text === CALCULATA) return "socotita la rulare";
    if (text === "ORICE_MEMBRU") return "orice om din echipa";
    if (text === "DOAR_PROPRIETARUL") return "doar proprietarul";
    const c = cerintaDinText(text);
    const lista = c === null ? [] : permisiunileCerintei(c).map((p) => `\`${p}\``).join(" sau ");
    return /^[A-Z][A-Z_]+$/.test(text) ? `${lista} (\`${text}\`)` : lista;
  }).join(" **si** ");
}

/** Documentul de citit: rezumatul pe module si pe roluri, apoi lista intreaga, pe cerinte. Fara diacritice (document din depozit). */
export function rezumatulListei(lista: ListaScrisa, exceptate: { actiuni: number; rute: number; pagini: number }): string {
  const intrari = Object.entries(lista.functii);
  const cate = { actiuni: 0, rute: 0, pagini: 0 };
  for (const [cheie] of intrari) cate[felulCheii(cheie)]++;

  const r: string[] = [];
  r.push("# Ce permisiune cere fiecare functie");
  r.push("");
  r.push("Document GENERAT din cod (`npm run permisiuni-functii -- --scrie`). Nu se scrie de mana: se schimba permisiunea in");
  r.push("cod, la chemarea portii, apoi se regenereaza. Lista intreaga, de comparat, e in `src/lib/acces/permisiuni-pe-functii.json`.");
  r.push("");
  r.push("Etapa E7 din `PLAN.md`: fiecare actiune de server, fiecare ruta si fiecare pagina a panoului isi declara permisiunea");
  r.push("chemand poarta (`src/lib/acces/magazin.ts`). Proprietarul trece de orice. Un membru trece daca rolul lui are");
  r.push("permisiunea ceruta. „`a` sau `b`” trece cu oricare dintre ele. „`a` **si** `b`” = functia cheama poarta de mai multe ori");
  r.push("si, pe macar un drum, le cere pe toate.");
  r.push("");
  r.push("## Pe scurt");
  r.push("");
  r.push(`- trec prin poarta: **${cate.actiuni} actiuni**, **${cate.rute} rute** si **${cate.pagini} pagini** (${intrari.length} in total);`);
  r.push(`- nu trec prin poarta, cu motivul scris in \`src/lib/acces/exceptii-poarta.ts\`: ${exceptate.actiuni} actiuni, ${exceptate.rute} rute, ${exceptate.pagini} pagini`);
  r.push("  (vitrina, contul omului, panoul platformei, cronuri, webhookuri, contul cumparatorului).");
  r.push("");
  r.push("## Pe roluri: la cate functii are voie fiecare");
  r.push("");
  r.push("| Rol | Are voie | Refuzat | Depinde de ce cere |");
  r.push("|---|---:|---:|---:|");
  r.push(`| Proprietar | ${intrari.length} | 0 | 0 |`);
  for (const rol of ROLURI_DE_SISTEM) {
    const n = lista.roluri[rol.cheie];
    r.push(`| ${rol.nume.normalize("NFD").replace(/[̀-ͯ]/g, "")} | ${n.are} | ${n.refuzat} | ${n.depinde} |`);
  }
  r.push("");
  r.push("„Depinde” = functiile cu cerinta socotita la rulare (jos): omul are voie la o parte din ce face functia.");
  r.push("");
  r.push("## Pe module: cate functii cer fiecare permisiune");
  r.push("");
  r.push("| Modul | Permisiune | Actiuni | Rute | Pagini |");
  r.push("|---|---|---:|---:|---:|");
  const peCerinta = new Map<string, { actiuni: number; rute: number; pagini: number }>();
  for (const [cheie, cerinta] of intrari) {
    const n = peCerinta.get(cerinta) ?? { actiuni: 0, rute: 0, pagini: 0 };
    n[felulCheii(cheie)]++;
    peCerinta.set(cerinta, n);
  }
  const ordineModule = [...(Object.keys(MODULE) as Modul[]), "(orice om din echipa)", "(doar proprietarul)", "(socotita la rulare)"];
  const randuri = [...peCerinta.entries()].sort(([a], [b]) => {
    const ma = ordineModule.indexOf(modululCerintei(a) as Modul);
    const mb = ordineModule.indexOf(modululCerintei(b) as Modul);
    return ma !== mb ? ma - mb : a < b ? -1 : 1;
  });
  for (const [cerinta, n] of randuri) {
    r.push(`| ${modululCerintei(cerinta)} | ${deCitit(cerinta)} | ${n.actiuni || ""} | ${n.rute || ""} | ${n.pagini || ""} |`);
  }
  r.push("");
  r.push("## Functiile cu cerinta socotita la rulare");
  r.push("");
  for (const [cheie, c] of Object.entries(CERINTE_CALCULATE)) {
    r.push(`- \`${scurt(cheie)}\`: ${c.pot.map((p) => `\`${p}\``).join(" sau ")}. ${c.cum.charAt(0).toUpperCase()}${c.cum.slice(1)}.`);
  }
  r.push("");
  r.push("## Lista intreaga, pe cerinte");
  r.push("");
  for (const [cerinta] of randuri) {
    const ale = intrari.filter(([, c]) => c === cerinta).map(([cheie]) => scurt(cheie));
    r.push(`### ${deCitit(cerinta)} (${ale.length})`);
    r.push("");
    /* Pe fisiere, ca sa se poata citi: „emag · a, b, c”. */
    const peFisier = new Map<string, string[]>();
    for (const nume of ale) {
      const [fisier, functie] = nume.includes(" · ") ? nume.split(" · ") : [nume, ""];
      peFisier.set(fisier, [...(peFisier.get(fisier) ?? []), functie]);
    }
    for (const [fisier, functii] of peFisier) r.push(functii[0] === "" ? `- ${fisier}` : `- **${fisier}**: ${functii.join(", ")}`);
    r.push("");
  }
  return `${r.join("\n").trimEnd()}\n`;
}
