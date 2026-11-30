#!/usr/bin/env node
/*
  LISTA „FUNCTIE → PERMISIUNE”, SCOASA DIN COD (etapa E7 din docs/magazine-si-roluri/PLAN.md).

  Fiecare actiune de server, fiecare ruta si fiecare pagina a panoului isi declara permisiunea chemand poarta
  (`src/lib/acces/magazin.ts`). De aici se citeste, din arborele de sintaxa, ce cerinta ajunge la poarta din fiecare
  functie, si se scrie in doua locuri:
    - `src/lib/acces/permisiuni-pe-functii.json`: lista intreaga, tinuta in depozit; proba
      `permisiuni-pe-functii.test.ts` cade cand ramane in urma codului, deci o permisiune schimbata se vede in diferenta;
    - `docs/magazine-si-roluri/PERMISIUNI-PE-FUNCTII.md`: rezumatul de citit (pe module si pe roluri) si lista pe cerinte.

      npm run permisiuni-functii               verifica (iesire 1 daca fisierele au ramas in urma codului)
      npm run permisiuni-functii -- --scrie    le rescrie

  Se ruleaza cu incarcatorul probelor, fiindca citeste surse TypeScript:
      node --import ./scripts/tests/register.mjs scripts/permisiuni-pe-functii.mjs
*/
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LISTA = path.join(RAD, "src/lib/acces/permisiuni-pe-functii.json");
const REZUMAT = path.join(RAD, "docs/magazine-si-roluri/PERMISIUNI-PE-FUNCTII.md");

const { cerinteleDinCod } = await import("../src/lib/acces/cerinte-din-cod.ts");
const { listaFunctiilor, numaratoareaPeRoluri, rezumatulListei, textulListei } = await import("../src/lib/acces/lista-functii.ts");

const intrari = cerinteleDinCod(RAD);
const functii = listaFunctiilor(intrari);
const lista = { functii, roluri: numaratoareaPeRoluri(functii) };
const faraPoarta = intrari.filter((x) => x.cerinte.length === 0);
const exceptate = {
  actiuni: faraPoarta.filter((x) => x.fel === "actiune").length,
  rute: faraPoarta.filter((x) => x.fel === "ruta").length,
  pagini: faraPoarta.filter((x) => x.fel === "pagina").length,
};

const noi = [
  [LISTA, textulListei(lista)],
  [REZUMAT, rezumatulListei(lista, exceptate)],
];

/** Textul de pe disc, cu sfarsiturile de rand aduse la `\n`, si daca fisierul le tinea ca `\r\n`. */
function deja(cale) {
  if (!existsSync(cale)) return { text: null, crlf: false };
  const brut = readFileSync(cale, "utf8");
  return { text: brut.replace(/\r\n/g, "\n"), crlf: brut.includes("\r\n") };
}

const scrie = process.argv.includes("--scrie");
let inUrma = 0;
for (const [cale, text] of noi) {
  const acum = deja(cale);
  if (acum.text === text) continue;
  inUrma++;
  if (scrie) writeFileSync(cale, acum.crlf ? text.replace(/\n/g, "\r\n") : text);
}

const cate = `${Object.keys(functii).length} functii, rute si pagini prin poarta`;
if (inUrma === 0) console.log(`Lista permisiunilor pe functii e la zi (${cate}).`);
else if (scrie) console.log(`Lista permisiunilor pe functii a fost adusa la zi cu codul (${cate}).`);
else {
  console.error("Lista permisiunilor pe functii a ramas in urma codului. Ruleaza: npm run permisiuni-functii -- --scrie");
  process.exit(1);
}
