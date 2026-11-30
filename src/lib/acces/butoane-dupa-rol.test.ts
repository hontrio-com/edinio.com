import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import * as cerinte from "./cerinte";
import { DOAR_PROPRIETARUL, ORICE_MEMBRU, eFapta, permisiunileCerintei, trece, type Calitate, type Cerinta } from "./cerinte";
import { CERINTE_CALCULATE } from "./exceptii-poarta";
import { SI, cerintaDinText } from "./lista-functii";
import { CHEIE_ADMINISTRATOR, PERMISIUNI, ROLURI_DE_SISTEM } from "./permisiuni";
import { CE_CERE_DE_FAPT, FAPTE_LASATE_LA_VEDERE, IN_AFARA_ROLURILOR, PAZNICI } from "./butoane-dupa-rol";

/*
 * BUTOANELE DUPA ROL (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 6.3: „butoanele de fapte pe care nu
 * le poti face nu apar”).
 *
 * Proba citeste TOATE componentele panoului si, pentru fiecare fapta de server pe care o importa una (o actiune a
 * carei cerinta nu e o simpla vedere), cere ca ea sa fie ACOPERITA: omul fara permisiune sa nu primeasca butonul
 * viu. O fapta dintr-un fisier e acoperita daca:
 *
 *  1. fisierul isi intreaba singur rolul: `useAreVoie(...)`, `areVoie(calitate, ...)`, `<DoarCu cerinta=...>` sau
 *     `<DoarCitireFara cerinta=...>`, cu o cerinta care NU e mai larga decat a faptei (cine vede butonul trece si
 *     de poarta);
 *  2. fisierul sta in scheletul comun al paginilor de integrari (`PaginaIntegrare`), care blocheaza tot corpul
 *     pentru cine nu administreaza integrarile;
 *  3. fisierul e un PAZNIC: isi ascunde faptele printr-un mecanism al lui, cu proba lui (sectiunile din Setari), iar
 *     dovada mecanismului se regaseste in el;
 *  4. fisierul e o pagina care cere chiar fapta ca sa se deschida (pagina „Pagini” cere `pagini.editeaza`);
 *  5. TOTI cei care il importa sunt, la randul lor, acoperiti pentru fapta aceea: orice drum de la o pagina pana
 *     la el trece printr-o intrebare despre rol. Asa, o fereastra de AWB e acoperita de pagina comenzii, care nu-i
 *     mai arata butonul celui fara `comenzi.awb`.
 *
 * Ce ramane se trece pe una din doua liste scurte, cu motiv (`./butoane-dupa-rol`): fapte care nu tin de rolul
 * din magazin si fapte lasate la vedere dinadins. ⚠ Pe a doua nu poate sta nimic la care ajunge un rol de SISTEM.
 *
 * Se citesc numai fisierele la care ajunge, prin importuri, macar o pagina a panoului: o componenta a vitrinei
 * care cheama o actiune publica nu are ce ascunde.
 *
 * ⚠ E o proba de ACOPERIRE, nu de purtare: spune ca pe fiecare drum s-a luat o hotarare, nu ca butonul potrivit e
 * cel ascuns. Purtarea se vede in browser, rol cu rol (REGISTRU, jurnalul E8). Adevarul ramane la poarta de pe
 * server, pazita de `permisiuni-pe-functii.test.ts`: un buton scapat la vedere e refuzat cand e apasat.
 */

const RADACINA = process.cwd();
const citeste = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");
const LISTA = (JSON.parse(citeste("src/lib/acces/permisiuni-pe-functii.json")) as { functii: Record<string, string> }).functii;

// ───────────────────────────── cerintele, ca multimi ─────────────────────────────

/** O fapta, ca multimea permisiunilor cu care se trece („oricare”), sau „doar proprietarul”. */
type Fapta = { cheie: string; permisiuni: readonly string[]; proprietar: boolean };

function faptaDin(c: Cerinta): Fapta | null {
  if (c === ORICE_MEMBRU) return null;
  if (c === DOAR_PROPRIETARUL) return { cheie: "DOAR_PROPRIETARUL", permisiuni: [], proprietar: true };
  if (!eFapta(c)) return null;
  const permisiuni = [...permisiunileCerintei(c)].sort();
  return { cheie: permisiuni.join("|"), permisiuni, proprietar: false };
}

/**
 * Faptele pe care le poate cere actiunea `nume` chemata din fisierul `rel`. O actiune cu cerinta socotita la rulare
 * le cere, in general, pe toate cele posibile; daca fisierul are un rand in `CE_CERE_DE_FAPT` si TOATE chemarile lui
 * sunt cea dovedita acolo, i se cer doar cele scrise in rand.
 */
function fapteleChemarii(rel: string, text: string, cheieActiune: string, nume: string): Fapta[] {
  const restrans = CE_CERE_DE_FAPT[rel]?.[nume];
  if (restrans) {
    const chemari = (text.match(new RegExp(`\\b${nume}\\(`, "g")) ?? []).length;
    const dovedite = (text.match(new RegExp(restrans.dovada.source, "g")) ?? []).length;
    if (dovedite > 0 && dovedite === chemari) return restrans.cerinte.map(faptaDin).filter((f): f is Fapta => f !== null);
  }
  return fapteleIntrarii(cheieActiune);
}

/** Faptele cerute de o intrare a listei (`a + b` le cere pe toate; cea socotita la rulare, pe fiecare posibila). */
function fapteleIntrarii(cheie: string): Fapta[] {
  const text = LISTA[cheie];
  if (!text) return [];
  const gasite: Fapta[] = [];
  for (const bucata of text.split(SI)) {
    const c = cerintaDinText(bucata);
    const deSocotit: Cerinta[] = c !== null ? [c] : (CERINTE_CALCULATE[cheie]?.pot ?? []).map((p) => p as Cerinta);
    for (const una of deSocotit) {
      const f = faptaDin(una);
      if (f) gasite.push(f);
    }
  }
  return gasite;
}

// ───────────────────────────── fisierele si importurile lor ─────────────────────────────

function toate(dosar: string, adunate: string[] = []): string[] {
  for (const e of readdirSync(path.join(RADACINA, dosar), { withFileTypes: true })) {
    const rel = `${dosar}/${e.name}`;
    if (e.isDirectory()) toate(rel, adunate);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) adunate.push(rel);
  }
  return adunate;
}

function rezolva(deLa: string, spec: string): string | null {
  let baza: string;
  if (spec.startsWith("@/")) baza = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) baza = path.posix.normalize(`${path.posix.dirname(deLa)}/${spec}`);
  else return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const f = baza + ext;
    const plin = path.join(RADACINA, f);
    if (existsSync(plin) && statSync(plin).isFile()) return f;
  }
  return null;
}

interface Fisier {
  rel: string;
  text: string;
  /** Componentele si paginile pe care le importa ca sa le deseneze ori sa le cheme (nu doar pentru un tip). */
  copii: string[];
  /** Faptele de server importate, cu numele actiunilor. */
  fapte: Map<string, { fapta: Fapta; actiuni: string[] }>;
}

const eAlPanoului = (f: string) => f.startsWith("src/components/") || f.startsWith("src/app/");

const FISIERE = new Map<string, Fisier>();
for (const rel of [...toate("src/components"), ...toate("src/app")]) {
  const text = citeste(rel);
  const copii: string[] = [];
  const fapte = new Map<string, { fapta: Fapta; actiuni: string[] }>();
  for (const m of text.matchAll(/import\s+(type\s+)?(?:[A-Za-z0-9_$]+\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*"([^"]+)"/g)) {
    const doarTip = !!m[1];
    const spec = m[3];
    if (spec.startsWith("@/lib/actions/")) {
      if (doarTip) continue;
      const fisierActiuni = `src/lib/actions/${spec.slice("@/lib/actions/".length)}.ts`;
      for (const bucata of (m[2] ?? "").split(",")) {
        const curat = bucata.trim();
        if (!curat || curat.startsWith("type ")) continue;
        const nume = curat.split(/\s+as\s+/)[0];
        for (const fapta of fapteleChemarii(rel, text, `${fisierActiuni}::${nume}`, nume)) {
          const stiuta = fapte.get(fapta.cheie) ?? { fapta, actiuni: [] };
          stiuta.actiuni.push(nume);
          fapte.set(fapta.cheie, stiuta);
        }
      }
      continue;
    }
    /* Un import facut doar pentru un tip nu deseneaza nimic: nu e un drum catre componenta. */
    if (doarTip) continue;
    const numite = (m[2] ?? "").split(",").map((b) => b.trim()).filter(Boolean);
    if (!m[0].includes("{") || numite.some((b) => !b.startsWith("type ")) || /import\s+[A-Za-z0-9_$]+/.test(m[0])) {
      const tinta = rezolva(rel, spec);
      if (tinta && eAlPanoului(tinta)) copii.push(tinta);
    }
  }
  for (const m of text.matchAll(/import\(\s*"([^"]+)"\s*\)/g)) {
    const tinta = rezolva(rel, m[1]);
    if (tinta && eAlPanoului(tinta)) copii.push(tinta);
  }
  FISIERE.set(rel, { rel, text, copii, fapte });
}

/** Paginile si cadrele panoului, cu cerinta fiecareia, si fisierele la care ajunge fiecare prin importuri. */
const PAGINI = Object.keys(LISTA).filter((k) => /^src\/app\/\(dashboard\)\/.*\/(page|layout)\.tsx$/.test(k));
const PAGINILE_FISIERULUI = new Map<string, string[]>();
for (const pagina of PAGINI) {
  const vazute = new Set<string>([pagina]);
  const coada = [pagina];
  while (coada.length) {
    const f = FISIERE.get(coada.shift()!);
    if (!f) continue;
    for (const c of f.copii) if (!vazute.has(c)) { vazute.add(c); coada.push(c); }
  }
  for (const f of vazute) PAGINILE_FISIERULUI.set(f, [...(PAGINILE_FISIERULUI.get(f) ?? []), pagina]);
}

/** Cine importa fiecare fisier, dintre fisierele panoului. */
const IMPORTATORI = new Map<string, string[]>();
for (const f of FISIERE.values()) {
  if (!PAGINILE_FISIERULUI.has(f.rel)) continue;
  for (const c of new Set(f.copii)) IMPORTATORI.set(c, [...(IMPORTATORI.get(c) ?? []), f.rel]);
}

// ───────────────────────────── cum isi intreaba o componenta rolul ─────────────────────────────

const LISTE_NUMITE = new Map<string, readonly string[]>(
  Object.entries(cerinte).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v as readonly string[]]),
);

/** Cerintele cu care un fisier isi intreaba rolul: fiecare ca multime de permisiuni, sau „proprietar”. */
function intrebarileFisierului(text: string): { permisiuni: string[]; proprietar: boolean }[] {
  const bucati = [
    ...[...text.matchAll(/useAreVoie\(([^)]*)\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/areVoie\(\s*[A-Za-z0-9_.]+\s*,([^)]*)\)/g)].map((m) => m[1]),
    ...[...text.matchAll(/cerinta=(\{[^}]*\}|"[^"]*")/g)].map((m) => m[1]),
  ];
  return bucati.map((b) => {
    const permisiuni = new Set<string>();
    for (const m of b.matchAll(/"([a-z.]+)"/g)) if ((PERMISIUNI as readonly string[]).includes(m[1])) permisiuni.add(m[1]);
    for (const m of b.matchAll(/\b([A-Z][A-Z_]+)\b/g)) for (const p of LISTE_NUMITE.get(m[1]) ?? []) permisiuni.add(p);
    return { permisiuni: [...permisiuni], proprietar: /DOAR_PROPRIETARUL|"proprietar"/.test(b) };
  }).filter((x) => x.permisiuni.length > 0 || x.proprietar);
}

/** Isi intreaba fisierul rolul pentru fapta asta, cu o cerinta care nu e mai larga decat ea? */
function intreabaDe(text: string, fapta: Fapta): boolean {
  if (fapta.proprietar) return /DOAR_PROPRIETARUL|fel === "proprietar"|suntProprietar|eProprietar/.test(text);
  return intrebarileFisierului(text).some((x) => !x.proprietar && x.permisiuni.every((p) => fapta.permisiuni.includes(p)));
}

/** Sta fisierul in scheletul paginilor de integrari, care blocheaza tot corpul pentru cine nu le administreaza? */
function eInSchelet(text: string): boolean {
  return /<PaginaIntegrare\b/.test(text);
}

/** Cere pagina insasi fapta? (oricine o poate deschide o poate si face) */
function paginaCere(pagina: string, fapta: Fapta): boolean {
  return (LISTA[pagina] ?? "").split(SI).some((bucata) => {
    const c = cerintaDinText(bucata);
    if (c === null || c === ORICE_MEMBRU) return false;
    if (c === DOAR_PROPRIETARUL) return true;
    return !fapta.proprietar && permisiunileCerintei(c).every((p) => fapta.permisiuni.includes(p));
  });
}

/** E fisierul un paznic, cu dovada mecanismului inca in el? */
function ePaznic(f: Fisier): boolean {
  const paznic = PAZNICI[f.rel];
  return !!paznic && paznic.dovada.test(f.text);
}

/** Hotaraste fisierul SINGUR pentru fapta: isi intreaba rolul, e in schelet, e paznic ori e o pagina care o cere? */
function hotarasteSingur(f: Fisier, fapta: Fapta): boolean {
  return intreabaDe(f.text, fapta)
    || (eInSchelet(f.text) && fapta.permisiuni.includes("integrari.administreaza"))
    || ePaznic(f)
    || (PAGINI.includes(f.rel) && paginaCere(f.rel, fapta));
}

/**
 * E fapta acoperita pe ORICE drum de la o pagina pana la fisier? Fisierul hotaraste singur, ori toti cei care il
 * importa sunt acoperiti. Un fisier pe care nu-l importa nimeni (o pagina care nu cere fapta) nu e acoperit; un
 * cerc de importuri, nici el.
 */
function acoperit(rel: string, fapta: Fapta, peDrum: ReadonlySet<string> = new Set()): boolean {
  const f = FISIERE.get(rel);
  if (!f) return false;
  if (hotarasteSingur(f, fapta)) return true;
  if (peDrum.has(rel)) return false;
  const cine = IMPORTATORI.get(rel) ?? [];
  if (cine.length === 0) return false;
  const maiDeparte = new Set([...peDrum, rel]);
  return cine.every((p) => acoperit(p, fapta, maiDeparte));
}

type Acoperire = "acoperita" | "in-afara" | "lasata" | null;

function acoperirea(f: Fisier, fapta: Fapta): Acoperire {
  if (acoperit(f.rel, fapta)) return "acoperita";
  if (IN_AFARA_ROLURILOR[f.rel]) return "in-afara";
  if (FAPTE_LASATE_LA_VEDERE.some((x) => x.fisier === f.rel && (x.fapta === "*" || x.fapta === fapta.cheie))) return "lasata";
  return null;
}

/* Doar componentele panoului: cele la care ajunge, prin importuri, macar o pagina a lui. */
const CU_FAPTE = [...FISIERE.values()].filter((f) => f.fapte.size > 0 && PAGINILE_FISIERULUI.has(f.rel));

/**
 * Rolurile de SISTEM care pot deschide o pagina ce deseneaza fisierul, dar nu pot face fapta: cele carora un buton
 * scapat la vedere le-ar aparea degeaba. Administratorul le are pe toate, deci nu apare niciodata.
 */
function roluriExpuse(f: Fisier, fapta: Fapta): string[] {
  const pagini = PAGINILE_FISIERULUI.get(f.rel) ?? [];
  return ROLURI_DE_SISTEM.filter((r) => r.cheie !== CHEIE_ADMINISTRATOR).filter((r) => {
    const calitate: Calitate = { fel: "membru", rol: { id: r.cheie, cheie: r.cheie, nume: r.nume }, permisiuni: r.permisiuni };
    const poateFapta = !fapta.proprietar && fapta.permisiuni.some((p) => (r.permisiuni as readonly string[]).includes(p));
    if (poateFapta) return false;
    return pagini.some((pagina) => (LISTA[pagina] ?? "").split(SI).every((bucata) => {
      const c = cerintaDinText(bucata);
      return c !== null && trece(calitate, c);
    }));
  }).map((r) => r.cheie);
}

// ───────────────────────────── probele ─────────────────────────────

test("recensamant: cate componente ale panoului cheama fapte de server", () => {
  assert.ok(FISIERE.size > 900, `am citit doar ${FISIERE.size} fisiere: cititorul nu mai gaseste componentele`);
  assert.ok(PAGINI.length >= 90, `pagini si cadre ale panoului: ${PAGINI.length}`);
  assert.ok(CU_FAPTE.length >= 140, `componente care cheama fapte: ${CU_FAPTE.length}`);
  /* Cititorul chiar vede importurile: scheletul integrarilor e ajuns din zeci de pagini. */
  assert.ok((PAGINILE_FISIERULUI.get("src/components/dashboard/integrare/PaginaIntegrare.tsx") ?? []).length >= 40);
  /* Si drumurile inapoi: fereastra de AWB a unui curier o deseneaza pagina comenzii si lista de comenzi. */
  assert.deepEqual(
    [...(IMPORTATORI.get("src/components/dashboard/FanCourierAwbModal.tsx") ?? [])].sort(),
    ["src/components/dashboard/OrderDetailClient.tsx", "src/components/dashboard/OrdersClient.tsx"],
  );
});

test("⚠ fiecare fapta chemata dintr-o componenta e ascunsa, blocata sau lasata la vedere cu motiv", () => {
  const descoperite: string[] = [];
  for (const f of CU_FAPTE) {
    for (const { fapta, actiuni } of f.fapte.values()) {
      if (acoperirea(f, fapta) === null) descoperite.push(`${f.rel}  [${fapta.cheie}]  {${roluriExpuse(f, fapta).join(",")}}  ${actiuni.join(", ")}`);
    }
  }
  assert.deepEqual(descoperite.sort(), [], `${descoperite.length} fapte fara acoperire`);
});

test("listele de mana nu au ramas in urma codului", () => {
  for (const [fisier, paznic] of Object.entries(PAZNICI)) {
    const f = FISIERE.get(fisier);
    assert.ok(f, `${fisier}: nu mai exista`);
    assert.ok(paznic.cum.length > 30, `${fisier}: mecanismul nu e descris`);
    assert.match(f.text, paznic.dovada, `${fisier}: dovada mecanismului nu mai e in fisier`);
  }
  for (const [fisier, actiuni] of Object.entries(CE_CERE_DE_FAPT)) {
    const f = FISIERE.get(fisier);
    assert.ok(f, `${fisier}: nu mai exista`);
    for (const [nume, rand] of Object.entries(actiuni)) {
      const cheie = Object.keys(CERINTE_CALCULATE).find((k) => k.endsWith(`::${nume}`));
      assert.ok(cheie, `${fisier}: ${nume} nu are cerinta socotita la rulare`);
      assert.match(f.text, rand.dovada, `${fisier}: chemarea dovedita a lui ${nume} nu mai e in fisier`);
      /* Ce i se cere chematorului e dintre cerintele posibile ale actiunii, nu altceva. */
      const posibile = new Set<string>(CERINTE_CALCULATE[cheie].pot);
      for (const c of rand.cerinte) for (const p of permisiunileCerintei(c)) assert.ok(posibile.has(p), `${fisier}: ${nume} nu poate cere ${p}`);
    }
  }
  for (const [fisier, motiv] of Object.entries(IN_AFARA_ROLURILOR)) {
    const f = FISIERE.get(fisier);
    assert.ok(f, `${fisier}: nu mai exista`);
    assert.ok(f.fapte.size > 0, `${fisier}: nu mai cheama nicio fapta`);
    assert.ok(motiv.length > 30, `${fisier}: motivul e prea scurt ca sa spuna ceva`);
    assert.ok([...f.fapte.values()].some(({ fapta }) => !acoperit(f.rel, fapta)), `${fisier}: e acoperit acum, se scoate din IN_AFARA_ROLURILOR`);
  }
  for (const x of FAPTE_LASATE_LA_VEDERE) {
    const f = FISIERE.get(x.fisier);
    assert.ok(f, `${x.fisier}: nu mai exista`);
    assert.ok(x.motiv.length > 30, `${x.fisier}: motivul e prea scurt ca sa spuna ceva`);
    const aleEi = [...f.fapte.values()].filter(({ fapta }) => x.fapta === "*" || x.fapta === fapta.cheie);
    assert.ok(aleEi.length > 0, `${x.fisier}: nu mai cheama fapta ${x.fapta}`);
    /* O fapta lasata la vedere care intre timp a primit acoperire iese de pe lista. */
    assert.ok(aleEi.some(({ fapta }) => !acoperit(f.rel, fapta)), `${x.fisier} [${x.fapta}]: e acoperita acum, se scoate din FAPTE_LASATE_LA_VEDERE`);
    /*
     * ⚠ CE SE LASA LA VEDERE NU ATINGE ROLURILE DE SISTEM: o fapta lasata e una la care ajunge doar un rol propriu,
     * facut de proprietar dintr-o combinatie rara de permisiuni. Daca un rol de sistem ar vedea butonul fara sa-l
     * poata folosi, fapta nu se lasa: se acopera.
     */
    for (const { fapta } of aleEi) {
      assert.deepEqual(roluriExpuse(f, fapta), [], `${x.fisier} [${fapta.cheie}]: un rol de sistem ar vedea butonul fara sa-l poata folosi`);
    }
  }
});

test("cititorul de intrebari recunoaste formele folosite in cod", () => {
  const una = (text: string) => intrebarileFisierului(text).map((x) => (x.proprietar ? "proprietar" : x.permisiuni.join("|")));
  assert.deepEqual(una('const poate = useAreVoie("produse.editeaza");'), ["produse.editeaza"]);
  assert.deepEqual(una("const poate = useAreVoie(SCHIMBA_LISTARI);"), ["integrari.administreaza|produse.editeaza"]);
  assert.deepEqual(una('{areVoie(calitate, ["setari.magazin.editeaza", "design.editeaza"]) && <Buton />}'), ["setari.magazin.editeaza|design.editeaza"]);
  assert.deepEqual(una('<DoarCitireFara cerinta="comenzi.awb">'), ["comenzi.awb"]);
  assert.deepEqual(una("<DoarCu cerinta={SCRIE_COMENZI}>").length, 1);
  assert.deepEqual(una('useAreVoie("nu.exista")'), []);
  /* O intrebare mai larga decat fapta nu o acopera: cine are doar vederea ar primi butonul. */
  const sterge: Fapta = { cheie: "produse.sterge", permisiuni: ["produse.sterge"], proprietar: false };
  assert.equal(intreabaDe('useAreVoie(["produse.sterge", "produse.vede"])', sterge), false);
  assert.equal(intreabaDe('useAreVoie("produse.sterge")', sterge), true);
  const listare: Fapta = { cheie: "integrari.administreaza|produse.editeaza", permisiuni: ["integrari.administreaza", "produse.editeaza"], proprietar: false };
  assert.equal(intreabaDe('useAreVoie("integrari.administreaza")', listare), true, "mai stransa decat fapta: e in regula");
  assert.equal(intreabaDe("useAreVoie(SCHIMBA_LISTARI)", listare), true);
});
