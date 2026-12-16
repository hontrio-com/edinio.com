import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { schemaBlocurilor } from "./blocuri";
import { buildClassicDesign } from "./defaults";
import { parseStoreDesign } from "./parse";
import { SECTION_REGISTRY } from "./registry";
import type { DesignContext } from "./types";

/**
 * „Logo-ul pe placă albă” pe antetul inchis („wedge”) si in coloana de identitate a subsolului.
 *
 * Cererea (16.12.2026, print247): sigla magazinului e desenata pe alb, iar pe banda neagra a antetului iesea un
 * dreptunghi alb lipit, cu colturi drepte. Subsolul temei Jupiter avea deja placa (`placaSigla`), dar numai acolo.
 *
 * ⚠ Setarile designului se curata dupa lista de campuri (`sanitizeSettings`): o cheie pe care registrul nu o declara
 * se arunca la citire, tacut. De aceea proba citeste designul prin parser, nu doar cauta campul.
 */

const RAD = process.cwd();
const sursa = (relativ: string): string => readFileSync(path.join(RAD, relativ), "utf8").replace(/\r\n/g, "\n");
const ctx: DesignContext = { primaryColor: "#E6007E", pageContent: {}, features: {} };

test("campul exista unde se vede sigla pe fond inchis: antetul „wedge” si coloana de identitate", () => {
  const antet = SECTION_REGISTRY.header?.variants.wedge?.fields?.find((f) => f.key === "placaSigla");
  assert.equal(antet?.type, "toggle");
  const coloana = schemaBlocurilor("footer", "dark")?.tipuri.identitate?.coloana?.campuri.find((f) => f.key === "placaSigla");
  assert.equal(coloana?.type, "toggle");
});

test("⚠ valoarea trece prin cititorul designului, si in antet si in subsol", () => {
  const design = JSON.parse(JSON.stringify(buildClassicDesign(ctx)));
  design.chrome.header = { ...design.chrome.header, variant: "wedge", variantOverride: "wedge", settings: { placaSigla: true } };
  design.chrome.footer = {
    ...design.chrome.footer,
    variant: "dark",
    variantOverride: "dark",
    blocks: [{ id: "identitate", type: "identitate", enabled: true, settings: { arataLogo: true, placaSigla: true } }],
  };

  const citit = parseStoreDesign(design, ctx);
  assert.equal(citit.chrome.header.settings.placaSigla, true, "antetul a pierdut placa la citire");
  const identitate = citit.chrome.footer.blocks?.find((b) => b.type === "identitate");
  assert.equal(identitate?.settings.placaSigla, true, "subsolul a pierdut placa la citire");

  /* Fara ea, nimic nu se schimba: un magazin care n-a atins-o arata ca inainte. */
  const fara = parseStoreDesign(JSON.parse(JSON.stringify(buildClassicDesign(ctx))), ctx);
  assert.notEqual(fara.chrome.header.settings.placaSigla, true);
});

test("randarea citeste campul: antetul, meniul de pe telefon si subsolul", () => {
  const antet = sursa("src/components/storefront/sections/chrome/HeaderWedge.tsx");
  assert.ok(antet.includes("settings.placaSigla === true"), "antetul nu citeste campul");
  assert.ok(antet.includes("placaSigla={placaSigla}"), "meniul de pe telefon nu primeste placa");
  /*
   * Fondul sta pe imagine, ca inaltimea aleasa sa ramana inaltimea placii (randul de 56 px de pe telefon e taiat).
   * Prin atribut, nu prin clase: `sigla-se-stramta.test.ts` cere ca imaginea siglei sa aiba clasele scrise ca sir.
   */
  assert.ok(antet.includes('data-placa-sigla={placaSigla ? "" : undefined}'), "antetul nu pune atributul placii pe sigla");
  const foaie = sursa("src/app/stil-comun.css");
  const regula = foaie.match(/\[data-placa-sigla\] \{([^}]*)\}/)?.[1] ?? "";
  assert.match(regula, /box-sizing: border-box;/, "fara border-box, placa ar creste randul antetului");
  assert.match(regula, /background: #fff;/);

  const meniu = sursa("src/components/ministore/StoreNav.tsx");
  assert.match(meniu, /placaSigla\s*\?\s*"h-10[^"]*bg-white/);

  const subsol = sursa("src/components/storefront/sections/chrome/FooterColumns.tsx");
  assert.ok(subsol.includes("const placa = stil.placaSigla || s.placaSigla === true;"), "subsolul nu citeste campul coloanei");
});
