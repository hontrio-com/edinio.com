#!/usr/bin/env node
/*
  PARTEA DE BAZA DE DATE A ROLURILOR, GENERATA DIN COD (etapa E6 din docs/magazine-si-roluri/PLAN.md).

  Permisiunile, rolurile de sistem si ce deschide baza unui membru stau intr-un singur loc:
  `src/lib/acces/permisiuni.ts` si `src/lib/acces/permisiuni-baza.ts`. De acolo se genereaza bucata dintre marcajele
  „GENERAT” din migratia rolurilor (rolurile de sistem, regulile de acces pentru membri, harta coloanelor din setari).
  Asa, regula din baza nu poate spune altceva decat matricea din cod.

      npm run roluri-baza               verifica (iesire 1 daca migratia a ramas in urma codului)
      npm run roluri-baza -- --scrie    rescrie bucata generata din migratie
      npm run roluri-baza -- --sql      tipareste doar bucata generata (de rulat pe baza dupa o schimbare a matricei)

  Dupa o schimbare a matricei, cu migratia deja aplicata: bucata tiparita cu `--sql` se ruleaza pe baza ca atare
  (se poate repeta: rolurile si regulile se aduc la zi, nu se dubleaza).

  Se ruleaza cu incarcatorul probelor, fiindca citeste surse TypeScript:
      node --import ./scripts/tests/register.mjs scripts/roluri-in-baza.mjs
*/
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MIGRATIE = path.join(RAD, "docs/magazine-si-roluri/migratii/2027-02-17-roluri-in-baza.sql");

const { puneGeneratul, sqlGenerat } = await import("../src/lib/acces/roluri-sql.ts");

const argumente = new Set(process.argv.slice(2));

if (argumente.has("--sql")) {
  process.stdout.write(`${sqlGenerat()}\n`);
  process.exit(0);
}

const brut = readFileSync(MIGRATIE, "utf8");
const crlf = brut.includes("\r\n");
const acum = brut.replace(/\r\n/g, "\n");
const nou = puneGeneratul(acum);

if (argumente.has("--scrie")) {
  if (nou === acum) {
    console.log("Migratia rolurilor e la zi.");
  } else {
    writeFileSync(MIGRATIE, crlf ? nou.replace(/\n/g, "\r\n") : nou);
    console.log("Migratia rolurilor a fost adusa la zi cu sursele.");
  }
  process.exit(0);
}

if (nou !== acum) {
  console.error("Migratia rolurilor a ramas in urma surselor. Ruleaza: npm run roluri-baza -- --scrie");
  process.exit(1);
}
console.log("Migratia rolurilor e la zi.");
