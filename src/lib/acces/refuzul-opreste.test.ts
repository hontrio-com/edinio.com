import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
 * REFUZUL PORTII CHIAR OPRESTE (etapa E9 din docs/magazine-si-roluri/PLAN.md, capitolul 8.3: „fiecare functie, chemata
 * de o persoana fara permisiune, refuza”).
 *
 * Celelalte probe arata ca fiecare functie CHEAMA poarta, cu permisiunea potrivita (`permisiuni-pe-functii.test.ts`),
 * si ca poarta raspunde corect pentru fiecare rol (`poarta-roluri.test.ts`). Ramanea o gaura posibila intre ele: o
 * functie care cheama poarta si nu se uita la raspuns. Poarta nu arunca la refuz, intoarce „nimic”: chemata si
 * neascultata, ar lasa pe oricine sa treaca, iar lista „functie -> permisiune” ar arata totusi bine.
 *
 * Aici se citeste arborele de sintaxa al fiecarui fisier care isi ia poarta si se cere, pentru FIECARE chemare:
 *   - raspunsul nu e aruncat (chemarea nu e o instructiune de sine statatoare);
 *   - daca e pus intr-o variabila, variabila aceea e citita mai departe in aceeasi functie.
 * Un raspuns intors mai departe, dat altei functii ori pus intr-o lista (`Promise.all`) merge: il asculta altcineva.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const MODULE_POARTA = new Set(["@/lib/acces/magazin", "@/lib/acces/magazin-curent", "./magazin", "./magazin-curent"]);
const FUNCTII_POARTA = new Set([
  "magazinulMeu", "magazinulMeuSauNimic", "magazinulCuCalitate", "magazinulNumit", "magazinulCurent", "magazinulCurentCu",
]);

function fisiere(dosar: string, adunate: string[] = []): string[] {
  for (const nume of readdirSync(dosar)) {
    const cale = path.join(dosar, nume);
    if (statSync(cale).isDirectory()) fisiere(cale, adunate);
    else if (/\.tsx?$/.test(nume) && !/\.test\.tsx?$/.test(nume)) adunate.push(cale);
  }
  return adunate;
}

interface Chemare { fisier: string; linie: number; functie: string; fel: "aruncat" | "nefolosit" | "bun" }

function chemarilePortii(rel: string, text: string): Chemare[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  /* Numele locale ale portii: importate direct, ori luate din poarta unei integrari (`poartaIntegrarii`). */
  const poarta = new Set<string>();
  const fabrici = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !MODULE_POARTA.has(st.moduleSpecifier.text)) continue;
    const numite = st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings) ? st.importClause.namedBindings.elements : [];
    for (const el of numite) {
      const original = (el.propertyName ?? el.name).text;
      if (FUNCTII_POARTA.has(original)) poarta.add(el.name.text);
      if (original === "poartaIntegrarii") fabrici.add(el.name.text);
    }
  }
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (!ts.isObjectBindingPattern(d.name) || !d.initializer || !ts.isCallExpression(d.initializer)) continue;
      if (!ts.isIdentifier(d.initializer.expression) || !fabrici.has(d.initializer.expression.text)) continue;
      for (const el of d.name.elements) if (ts.isIdentifier(el.name)) poarta.add(el.name.text);
    }
  }
  if (poarta.size === 0) return [];

  const functiaCareCuprinde = (n: ts.Node): ts.Node => {
    let p: ts.Node = n;
    while (p.parent && !ts.isFunctionLike(p)) p = p.parent;
    return p;
  };
  const numeleLegate = (nume: ts.BindingName, adunate: string[] = []): string[] => {
    if (ts.isIdentifier(nume)) adunate.push(nume.text);
    else for (const el of nume.elements) if (!ts.isOmittedExpression(el)) numeleLegate(el.name, adunate);
    return adunate;
  };

  const gasite: Chemare[] = [];
  const viziteaza = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && poarta.has(n.expression.text)) {
      /* Urca peste `await`, paranteze si conversii de tip: ele nu asculta raspunsul. */
      let sus: ts.Node = n;
      while (sus.parent && (ts.isAwaitExpression(sus.parent) || ts.isParenthesizedExpression(sus.parent) || ts.isAsExpression(sus.parent) || ts.isNonNullExpression(sus.parent))) {
        sus = sus.parent;
      }
      const parinte = sus.parent;
      const linie = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      let fel: Chemare["fel"] = "bun";
      if (ts.isExpressionStatement(parinte) || ts.isVoidExpression(parinte)) fel = "aruncat";
      else if (ts.isVariableDeclaration(parinte)) {
        const nume = numeleLegate(parinte.name);
        const functie = functiaCareCuprinde(parinte);
        let citiri = 0;
        const numara = (x: ts.Node): void => {
          if (ts.isIdentifier(x) && nume.includes(x.text) && !(x.pos >= parinte.name.pos && x.end <= parinte.name.end)) citiri++;
          ts.forEachChild(x, numara);
        };
        numara(functie);
        if (citiri === 0) fel = "nefolosit";
      }
      gasite.push({ fisier: rel, linie, functie: n.expression.text, fel });
    }
    ts.forEachChild(n, viziteaza);
  };
  viziteaza(sf);
  return gasite;
}

const CHEMARI = fisiere(path.join(RADACINA, "src"))
  .map((cale) => ({ rel: path.relative(RADACINA, cale).replace(/\\/g, "/"), text: readFileSync(cale, "utf8") }))
  /* Poarta insasi isi cheama functiile intre ele; acolo raspunsul e dat mai departe prin constructie. */
  .filter(({ rel, text }) => !rel.startsWith("src/lib/acces/") && /acces\/magazin(-curent)?"/.test(text))
  .flatMap(({ rel, text }) => chemarilePortii(rel, text));

test("recensamant: proba chiar gaseste chemarile portii", () => {
  /*
   * O cautare care nu gaseste nimic ar trece pe tacute. Masurat la 30.11.2026: 276 de chemari (cele 860 de functii
   * trec prin mai putine chemari, fiindca multe fisiere isi tin poarta intr-un ajutator al lor).
   */
  const fisiereCuPoarta = new Set(CHEMARI.map((c) => c.fisier)).size;
  assert.ok(CHEMARI.length >= 250, `doar ${CHEMARI.length} chemari gasite`);
  assert.ok(fisiereCuPoarta >= 150, `doar ${fisiereCuPoarta} fisiere`);
  for (const functie of ["magazinulMeu", "magazinulMeuSauNimic", "magazinulCurent", "magazinulNumit", "magazinulCuCalitate"]) {
    assert.ok(CHEMARI.some((c) => c.functie === functie), functie);
  }
});

test("⚠⚠ nicio chemare a portii nu-si arunca raspunsul", () => {
  const aruncate = CHEMARI.filter((c) => c.fel === "aruncat").map((c) => `${c.fisier}:${c.linie} ${c.functie}(...)`);
  assert.deepEqual(aruncate, [],
    "Poarta e chemata, dar raspunsul ei nu e ascultat: la refuz ea intoarce „nimic”, nu arunca, deci functia merge mai "
    + "departe pentru oricine. Pune raspunsul intr-o variabila si opreste functia cand lipseste (`if (!biz) return ...`).");
});

test("⚠⚠ un raspuns al portii pus intr-o variabila e citit mai departe", () => {
  const nefolosite = CHEMARI.filter((c) => c.fel === "nefolosit").map((c) => `${c.fisier}:${c.linie} ${c.functie}(...)`);
  assert.deepEqual(nefolosite, [],
    "Raspunsul portii e pus intr-o variabila pe care functia n-o mai citeste: refuzul nu opreste nimic.");
});

test("proba prinde ce trebuie: o chemare aruncata si una nefolosita, pe un fisier de proba", () => {
  const sursa = [
    'import { magazinulMeu, poartaIntegrarii } from "@/lib/acces/magazin";',
    'const { magazinulMeuSauNimic } = poartaIntegrarii("Netopia");',
    "export async function aruncata(supabase: never, user: { id: string }, id: string) {",
    '  await magazinulMeu(supabase, user.id, id, "comenzi.editeaza");',
    "  return { ok: true };",
    "}",
    "export async function nefolosita(supabase: never, user: { id: string }, id: string) {",
    '  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, id, "integrari.administreaza");',
    "  return { ok: true };",
    "}",
    "export async function buna(supabase: never, user: { id: string }, id: string) {",
    '  const { data: biz } = await magazinulMeu(supabase, user.id, id, "comenzi.editeaza");',
    '  if (!biz) return { error: "Acces interzis" };',
    "  return { ok: true };",
    "}",
    "export async function intoarsa(supabase: never, user: { id: string }, id: string) {",
    '  return (await magazinulMeuSauNimic(supabase, user.id, id, "comenzi.vede")).data;',
    "}",
  ].join("\n");
  assert.deepEqual(chemarilePortii("proba.ts", sursa).map((c) => [c.linie, c.functie, c.fel]), [
    [4, "magazinulMeu", "aruncat"],
    [8, "magazinulMeuSauNimic", "nefolosit"],
    [12, "magazinulMeu", "bun"],
    [17, "magazinulMeuSauNimic", "bun"],
  ]);
});
