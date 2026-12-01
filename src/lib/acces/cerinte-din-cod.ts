import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
 * CE PERMISIUNE CERE FIECARE FUNCTIE, CITIT DIN COD (etapa E7 din docs/magazine-si-roluri/PLAN.md).
 *
 * Fiecare actiune de server, fiecare metoda de ruta si fiecare pagina a panoului isi declara permisiunea chemand
 * poarta (`./magazin`) cu o `cerinta`. Aici se citeste, din arborele de sintaxa, ce cerinta ajunge la poarta din
 * fiecare functie: direct, printr-un ajutator din acelasi fisier (care o primeste ca prim parametru, `cerinta`), sau
 * printr-un ajutator cunoscut din alt fisier (`AJUTATOARE_CU_POARTA`).
 *
 * Tot aici se citesc scrierile facute cu drepturile OMULUI logat: pentru un membru, ele trec doar daca si baza le
 * deschide (`./permisiuni-baza`), altfel nu scriu nimic si nu spun nimic.
 *
 * ⚠ Numai pentru probe si scripturi (citeste fisierele sursa si foloseste compilatorul). Nu se importa din aplicatie.
 */

/** Functiile portii si locul cerintei intre argumente. */
const POARTA: Readonly<Record<string, number>> = {
  magazinulMeu: 3, magazinulMeuSauNimic: 3, magazinulCuCalitate: 3, magazinulNumit: 3, magazinulCurent: 2, magazinulCurentCu: 3,
};
const MODULE_POARTA: ReadonlySet<string> = new Set(["@/lib/acces/magazin", "@/lib/acces/magazin-curent"]);
/** De aici isi ia poarta fisierul unei integrari: `const { magazinulMeu } = poartaIntegrarii("Netopia")`. */
const FABRICA_PORTII = "poartaIntegrarii";

/** De unde isi ia cerinta un ajutator: fixa (un text), sau de la cel care cheama (argumentul `index`; lipsa lui = `implicit`). */
type CerintaAjutatorului = string | { index: number; implicit?: string };

/**
 * Ajutatoare din ALTE fisiere care cheama ele poarta. Proba `permisiuni-pe-functii.test.ts` verifica fiecare rand cu
 * sursa ajutatorului.
 */
export const AJUTATOARE_CU_POARTA: Readonly<Record<string, {
  modul: string;
  fisier: string;
  cerinta: CerintaAjutatorului;
  /** Ce trebuie sa se gaseasca in ajutator ca randul sa fie adevarat, cand cerinta nu apare scrisa in el. */
  dovada?: RegExp;
  /** Ajutatorul trece prin poarta ca CITIRE (`citire(...)`): nu lasa urma in jurnal, orice cerinta i s-ar da. */
  citire?: boolean;
}>> = {
  /* Citeste cheia salvata ca s-o FOLOSEASCA (un test, incarcarea datelor unui cont): nu schimba nimic. */
  secretDinConfig: {
    modul: "@/lib/integrari/secret-server", fisier: "src/lib/integrari/secret-server.ts",
    cerinta: { index: 4, implicit: "integrari.administreaza" }, citire: true,
  },
  getCachedBusinessWithSettings: { modul: "@/lib/supabase/cached-queries", fisier: "src/lib/supabase/cached-queries.ts", cerinta: { index: 1 } },
  produsePentruOferte: { modul: "@/lib/offers/produse-pentru-formular", fisier: "src/lib/offers/produse-pentru-formular.ts", cerinta: "oferte.vede" },
  /* Datele pe care le arata editorul cand se deschide o pagina ori se trece la alta: citiri. */
  dateEditorPagina: { modul: "@/lib/pages/date-editor-pagina", fisier: "src/lib/pages/date-editor-pagina.ts", cerinta: "EDITEAZA_VITRINA", citire: true },
  dateBlocuriMagazin: { modul: "@/lib/pages/date-editor-pagina", fisier: "src/lib/pages/date-editor-pagina.ts", cerinta: "EDITEAZA_VITRINA", citire: true },
  magazinulDeTinutMinte: { modul: "@/lib/acces/alegere", fisier: "src/lib/acces/alegere.ts", cerinta: "ORICE_MEMBRU" },
  /* Cadrul panoului: magazinele in care lucreaza omul, cu orice rol. Citeste randurile lui de membru, nu trece prin `magazinulMeu`. */
  magazineleInCareLucrez: {
    modul: "@/lib/acces/magazin-curent", fisier: "src/lib/acces/magazin-curent.ts", cerinta: "ORICE_MEMBRU",
    /* Magazinele LUI si randurile LUI de membru, doar cele active: amandoua citirile poarta contul logat. */
    dovada: /\.eq\("user_id", contId\)[\s\S]*\.from\("membri_magazin"\)[\s\S]*\.eq\("user_id", contId\)\s*\.eq\("stare", "activ"\)/,
  },
  PaginaSuport: { modul: "@/components/dashboard/suport/PaginaSuport", fisier: "src/components/dashboard/suport/PaginaSuport.tsx", cerinta: "integrari.vede" },
};

/** O cerinta care nu e scrisa pe loc, ci socotita din ce se cere (anulare, stergere in masa, cheile continutului). */
export const CALCULATA = "(calculata)";

/**
 * Semnul unei cerinte invelite in `citire(...)`, cat timp e purtata prin fisier ca text. La capat se desparte:
 * `cerinte` ramane ce cere functia (fara semn), iar `citiri` si `neinsemnate` spun care treceri lasa urma in jurnal.
 */
const SEMN_CITIRE = "citire:";
const insemneaza = (text: string): string => (text.startsWith(SEMN_CITIRE) ? text : SEMN_CITIRE + text);
const faraSemn = (text: string): string => (text.startsWith(SEMN_CITIRE) ? text.slice(SEMN_CITIRE.length) : text);

export type FelIntrare = "actiune" | "ruta" | "pagina";

export interface ScriereOm {
  tabel: string;
  comanda: "insert" | "update" | "delete" | "upsert";
  /** Coloanele scrise, cand argumentul e un obiect scris pe loc; `null` = nu se pot citi din sursa. */
  coloane: string[] | null;
  linie: number;
}

export interface IntrareCod {
  fisier: string;
  fel: FelIntrare;
  /** Numele functiei exportate, metoda rutei (`GET`, `POST` ...) sau `pagina`. */
  nume: string;
  linie: number;
  /** Cerintele care ajung la poarta din functia asta. Gol = nu trece prin poarta. */
  cerinte: string[];
  /** Dintre ele, cele care ajung la poarta ca CITIRI (`citire(...)`): trecerea nu lasa urma in jurnal. */
  citiri: string[];
  /** Dintre ele, cele care ajung la poarta NEINSEMNATE: daca sunt de fapta, trecerea se scrie in jurnal. */
  neinsemnate: string[];
  /** Scrierile facute cu clientul omului logat, in functie si in ajutatoarele ei din fisier. */
  scrieri: ScriereOm[];
  /** Textul functiei (al fisierului, la pagini): pentru probele care cauta in el o paza anume. */
  corp: string;
}

function toateFisierele(dosar: string, adunate: string[] = []): string[] {
  for (const e of fs.readdirSync(dosar, { withFileTypes: true })) {
    const cale = path.join(dosar, e.name);
    if (e.isDirectory()) toateFisierele(cale, adunate);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && !/\.d\.ts$/.test(e.name)) adunate.push(cale);
  }
  return adunate;
}

function eUseServer(sf: ts.SourceFile): boolean {
  const prima = sf.statements[0];
  return !!prima && ts.isExpressionStatement(prima) && ts.isStringLiteral(prima.expression) && prima.expression.text === "use server";
}

function eExportata(st: ts.Node): boolean {
  return ts.canHaveModifiers(st) && (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

type Functie = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** Textul unei cerinte scrise pe loc; `CALCULATA` pentru orice altceva decat un sir, o lista de siruri sau un nume. */
function textulCerintei(e: ts.Expression): string {
  /* `citire(<cerinta>)`: aceeasi cerinta, insemnata. O cerinta calculata ramane calculata. */
  if (ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "citire" && e.arguments.length === 1) {
    const dinauntru = textulCerintei(e.arguments[0]);
    return dinauntru === CALCULATA ? CALCULATA : insemneaza(dinauntru);
  }
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  if (ts.isArrayLiteralExpression(e) && e.elements.every((x) => ts.isStringLiteral(x))) {
    return e.elements.map((x) => (x as ts.StringLiteral).text).join("|");
  }
  if (ts.isIdentifier(e) && /^[A-Z][A-Z_]+$/.test(e.text)) return e.text;
  return CALCULATA;
}

/** Cerintele dintr-un fisier, pe functii de intrare. `rel` e drumul fata de radacina proiectului. */
export function cerinteleFisierului(rel: string, text: string): IntrareCod[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const eRuta = /^src\/app\/api\/.*\/route\.ts$/.test(rel);
  const ePagina = /^src\/app\/\(dashboard\)\/.*\/(page|layout)\.tsx$/.test(rel) || rel === "src/app/(dashboard)/layout.tsx";
  const eActiune = eUseServer(sf);
  if (!eRuta && !ePagina && !eActiune) return [];

  // numele locale: functiile portii, ajutatoarele din afara, clientii bazei
  const poarta = new Map<string, number>();
  const dinAfara = new Map<string, { cerinta: CerintaAjutatorului; citire: boolean }>();
  const fabrici = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const modul = st.moduleSpecifier.text;
    const numite = st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings) ? st.importClause.namedBindings.elements : [];
    for (const el of numite) {
      const original = (el.propertyName ?? el.name).text;
      if (MODULE_POARTA.has(modul) && original in POARTA) poarta.set(el.name.text, POARTA[original]);
      if (MODULE_POARTA.has(modul) && original === FABRICA_PORTII) fabrici.add(el.name.text);
      const ajutator = AJUTATOARE_CU_POARTA[original];
      if (ajutator && ajutator.modul === modul) dinAfara.set(el.name.text, { cerinta: ajutator.cerinta, citire: ajutator.citire === true });
    }
  }
  /*
   * Poarta ETICHETATA a unei integrari: `const { magazinulMeu } = poartaIntegrarii("Netopia")`. Aceleasi functii, cu
   * cerinta in acelasi loc; numai numele integrarii ajunge in plus in jurnal.
   */
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (!ts.isObjectBindingPattern(d.name) || !d.initializer || !ts.isCallExpression(d.initializer)) continue;
      const chemata = d.initializer.expression;
      if (!ts.isIdentifier(chemata) || !fabrici.has(chemata.text)) continue;
      for (const el of d.name.elements) {
        const original = (el.propertyName ?? el.name).getText(sf);
        if (ts.isIdentifier(el.name) && original in POARTA) poarta.set(el.name.text, POARTA[original]);
      }
    }
  }

  // unitatile de la nivelul fisierului
  const unitati = new Map<string, { functie: Functie; exportata: boolean; linie: number }>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.body) {
      const implicit = (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      unitati.set(st.name && !implicit ? st.name.text : "default", {
        functie: st, exportata: eExportata(st), linie: sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1,
      });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
          unitati.set(d.name.text, {
            functie: d.initializer, exportata: eExportata(st), linie: sf.getLineAndCharacterOfPosition(d.getStart(sf)).line + 1,
          });
        }
      }
    }
  }

  /*
   * Care receptor al unui `.from(...)` e clientul OMULUI logat:
   *  - o variabila facuta cu `createClient()`;
   *  - `supabase` (numele casei pentru clientul omului), primit ca parametru sau scos dintr-un ajutator
   *    (`const { supabase } = ...`, `ctx.supabase`), daca functia nu l-a facut ea cu cheia de serviciu.
   */
  const clientulOmului = (functie: Functie): ((receptor: ts.Expression) => boolean) => {
    const aiOmului = new Set<string>();
    const deServiciu = new Set<string>();
    const viziteaza = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        let init: ts.Expression = n.initializer;
        if (ts.isAwaitExpression(init)) init = init.expression;
        if (ts.isCallExpression(init) && ts.isIdentifier(init.expression)) {
          /* `createClient()` fara argumente e clientul sesiunii; cu adresa si cheie (cronuri, webhookuri) e cel de serviciu. */
          if (init.expression.text === "createClient" && init.arguments.length === 0) aiOmului.add(n.name.text);
          else if (init.expression.text === "createAdminClient" || init.expression.text === "createClient") deServiciu.add(n.name.text);
        }
      }
      ts.forEachChild(n, viziteaza);
    };
    viziteaza(functie);
    return (receptor) => {
      if (ts.isIdentifier(receptor)) return aiOmului.has(receptor.text) || (receptor.text === "supabase" && !deServiciu.has("supabase"));
      return ts.isPropertyAccessExpression(receptor) && receptor.name.text === "supabase";
    };
  };

  interface CerintaCitita { text: string; dinParametru: boolean }
  interface Urma { cerinte: CerintaCitita[]; chemari: Array<{ nume: string; primul: CerintaCitita }>; scrieri: ScriereOm[] }
  const urme = new Map<string, Urma>();
  for (const [nume, u] of unitati) {
    const urma: Urma = { cerinte: [], chemari: [], scrieri: [] };
    const areParametru = u.functie.parameters[0]?.name.getText(sf) === "cerinta";
    const eAlOmului = clientulOmului(u.functie);
    /* Constantele functiei cu o cerinta scrisa pe loc (`const cerinta: Cerinta = [...]`): se citesc ca si cum ar fi scrise la chemare. */
    const constante = new Map<string, string>();
    const aduna = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer
        && ts.isVariableDeclarationList(n.parent) && (n.parent.flags & ts.NodeFlags.Const) !== 0) {
        const text = textulCerintei(n.initializer);
        if (text !== CALCULATA) constante.set(n.name.text, text);
      }
      ts.forEachChild(n, aduna);
    };
    aduna(u.functie);
    const cerintaDin = (e: ts.Expression | undefined): CerintaCitita => {
      if (!e) return { text: "(lipsa)", dinParametru: false };
      if (areParametru && ts.isIdentifier(e) && e.text === "cerinta") return { text: "cerinta", dinParametru: true };
      if (ts.isIdentifier(e) && constante.has(e.text)) return { text: constante.get(e.text) ?? CALCULATA, dinParametru: false };
      return { text: textulCerintei(e), dinParametru: false };
    };
    const viziteaza = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const chemat = n.expression.text;
        if (poarta.has(chemat)) urma.cerinte.push(cerintaDin(n.arguments[poarta.get(chemat) ?? 0]));
        else if (dinAfara.has(chemat)) {
          const ajutator = dinAfara.get(chemat);
          const c = ajutator?.cerinta;
          /* Un ajutator care trece prin poarta ca citire insemneaza orice cerinta ar primi. */
          const cuSemn = (citita: CerintaCitita): CerintaCitita =>
            (ajutator?.citire && !citita.dinParametru ? { ...citita, text: insemneaza(citita.text) } : citita);
          if (typeof c === "string") urma.cerinte.push(cuSemn({ text: c, dinParametru: false }));
          else if (c) {
            const dat = n.arguments[c.index];
            /* Un argument lipsa (sau `undefined` scris) lasa ajutatorul pe cerinta lui implicita. */
            const lipseste = !dat || (ts.isIdentifier(dat) && dat.text === "undefined");
            urma.cerinte.push(cuSemn(lipseste && c.implicit ? { text: c.implicit, dinParametru: false } : cerintaDin(dat)));
          }
        } else if (unitati.has(chemat) && chemat !== nume) urma.chemari.push({ nume: chemat, primul: cerintaDin(n.arguments[0]) });
      }
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && ts.isIdentifier(n.tagName) && dinAfara.has(n.tagName.text)) {
        const c = dinAfara.get(n.tagName.text)?.cerinta;
        if (typeof c === "string") urma.cerinte.push({ text: c, dinParametru: false });
      }
      // scrierile cu clientul omului: <client>.from("tabel").<comanda>(...)
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const comanda = n.expression.name.text;
        const tinta = n.expression.expression;
        if ((comanda === "insert" || comanda === "update" || comanda === "delete" || comanda === "upsert")
          && ts.isCallExpression(tinta) && ts.isPropertyAccessExpression(tinta.expression) && tinta.expression.name.text === "from"
          && eAlOmului(tinta.expression.expression)
          && tinta.arguments[0] && ts.isStringLiteral(tinta.arguments[0])) {
          const arg = n.arguments[0];
          const coloane = arg && ts.isObjectLiteralExpression(arg)
            && arg.properties.every((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)))
            ? arg.properties.map((p) => (p.name as ts.Identifier | ts.StringLiteral).text)
            : null;
          /* `upsert` cu `ignoreDuplicates` e un INSERT care sare peste randurile existente: nu modifica nimic. */
          const optiuni = n.arguments[1];
          const doarAdauga = comanda === "upsert" && !!optiuni && ts.isObjectLiteralExpression(optiuni)
            && optiuni.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === "ignoreDuplicates" && p.initializer.kind === ts.SyntaxKind.TrueKeyword);
          urma.scrieri.push({
            tabel: tinta.arguments[0].text, comanda: doarAdauga ? "insert" : comanda, coloane: comanda === "delete" ? [] : coloane,
            linie: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          });
        }
      }
      ts.forEachChild(n, viziteaza);
    };
    viziteaza(u.functie);
    urme.set(nume, urma);
  }

  /** Cerintele care ajung la poarta dintr-o unitate, cu parametrul `cerinta` inlocuit de ce i-a dat cel care cheama. */
  const cerinteleUnitatii = (nume: string, data: string | null, vazute: Set<string>): string[] => {
    if (vazute.has(nume)) return [];
    const urma = urme.get(nume);
    if (!urma) return [];
    const urmatoarele = new Set(vazute).add(nume);
    const adunate: string[] = [];
    for (const c of urma.cerinte) adunate.push(c.dinParametru ? data ?? "(cerinta nedata)" : c.text);
    for (const ch of urma.chemari) {
      const chemata = unitati.get(ch.nume);
      const primeste = chemata?.functie.parameters[0]?.name.getText(sf) === "cerinta";
      /* Ajutatorul care primeste `cerinta` o ia de la cel care il cheama: scrisa pe loc, sau data mai departe. */
      const dat = primeste ? (ch.primul.dinParametru ? data : ch.primul.text) : null;
      adunate.push(...cerinteleUnitatii(ch.nume, dat, urmatoarele));
    }
    return adunate;
  };
  const scrierileUnitatii = (nume: string, vazute: Set<string>): ScriereOm[] => {
    if (vazute.has(nume)) return [];
    const urma = urme.get(nume);
    if (!urma) return [];
    vazute.add(nume);
    return [...urma.scrieri, ...urma.chemari.flatMap((ch) => scrierileUnitatii(ch.nume, vazute))];
  };
  const unice = (l: string[]): string[] => [...new Set(l)].sort();
  /** Cerintele adunate, despartite dupa semnul de citire. */
  const desparte = (brute: string[]): Pick<IntrareCod, "cerinte" | "citiri" | "neinsemnate"> => ({
    cerinte: unice(brute.map(faraSemn)),
    citiri: unice(brute.filter((t) => t.startsWith(SEMN_CITIRE)).map(faraSemn)),
    neinsemnate: unice(brute.filter((t) => !t.startsWith(SEMN_CITIRE))),
  });

  if (ePagina) {
    const toate = [...unitati.keys()];
    const vazute = new Set<string>();
    return [{
      fisier: rel, fel: "pagina", nume: "pagina", linie: 1, ...desparte(toate.flatMap((n) => cerinteleUnitatii(n, null, new Set()))),
      scrieri: toate.flatMap((n) => scrierileUnitatii(n, vazute)), corp: text,
    }];
  }
  const intrari: IntrareCod[] = [];
  for (const [nume, u] of unitati) {
    if (!u.exportata) continue;
    if (eRuta && !/^(GET|POST|PUT|PATCH|DELETE)$/.test(nume)) continue;
    intrari.push({
      fisier: rel, fel: eRuta ? "ruta" : "actiune", nume, linie: u.linie,
      ...desparte(cerinteleUnitatii(nume, null, new Set())),
      scrieri: scrierileUnitatii(nume, new Set()),
      corp: u.functie.getText(sf),
    });
  }
  return intrari;
}

/** Toate functiile de intrare din proiect (actiuni, rute, paginile panoului), cu cerintele lor. */
export function cerinteleDinCod(radacina: string): IntrareCod[] {
  const toate: IntrareCod[] = [];
  for (const cale of toateFisierele(path.join(radacina, "src"))) {
    const rel = path.relative(radacina, cale).replace(/\\/g, "/");
    const text = fs.readFileSync(cale, "utf8");
    /* Se citesc doar fisierele care pot avea capete: rutele, paginile panoului si orice fisier „use server”. */
    if (!/\/(route\.ts|page\.tsx|layout\.tsx)$/.test(rel) && !text.includes('"use server"')) continue;
    toate.push(...cerinteleFisierului(rel, text));
  }
  return toate.sort((a, b) => (a.fisier === b.fisier ? a.linie - b.linie : a.fisier < b.fisier ? -1 : 1));
}
