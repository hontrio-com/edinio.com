import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { amestecHex, culoareaLegaturilor, esteInchisa, paletaFormularuluiInchis, raportContrast, styleToCssVars } from "./css-vars";
import { resolveStyle } from "./defaults";
import { fondulFormularului, variabileleFormularului } from "@/lib/pages/fond-formular";
import type { DesignContext } from "./types";

/*
  Cele doua defecte de platforma gasite pe print247 (17.12.2026, tema Saturn), reparate pe 18.12.2026:
    1. legaturile din text luau culoarea magazinului fara reglaj: magenta pe fond inchis, sub 4,5:1;
    2. formularul de contact era facut numai pentru fond deschis.
  Regula pentru amandoua: pe magazinele de azi (teme deschise, fara culori in design) NU SE SCHIMBA NIMIC.
*/

const cod = (cale: string) => readFileSync(new URL(`../../../../${cale}`, import.meta.url), "utf8");

const ctx: DesignContext = { primaryColor: "#07c527", pageContent: {}, features: {}, coverUrl: null, tagline: null };

/* ═══ Legaturile ═══ */

test("print247 (Saturn, magenta #E6007E): legaturile ies #EB2E95, peste prag pe fundal si pe suprafata", () => {
  const v = culoareaLegaturilor("#E6007E", "#0E0E10", "#17171A");
  assert.equal(v["--st-link"], "#EB2E95");
  assert.ok(raportContrast("#EB2E95", "#0E0E10")! >= 4.5);
  assert.ok(raportContrast("#EB2E95", "#17171A")! >= 4.5);
  // Si ajunge in variabilele magazinului.
  const vars = styleToCssVars(resolveStyle(
    { colors: { background: "#0E0E10", surface: "#17171A", text: "#F2F2F2" } },
    { ...ctx, primaryColor: "#E6007E" },
  ));
  assert.equal(vars["--st-link"], "#EB2E95");
});

test("⚠ cele patru teme inchise din `src/lib/teme` (publicate ca tema-*, masurate si pe productie 18.12.2026) nu se schimba", () => {
  for (const [nume, primara, fundal, suprafata] of [
    ["Aldebaran", "#C8A15A", "#0E0C0A", "#17140F"],
    ["Canopus", "#C6F432", "#0A0A0A", "#151515"],
    ["Marte", "#C8A27A", "#121212", "#1A1A1A"],
    ["Saturn", "#FF6A13", "#0E0E10", "#17171A"],
  ] as const) {
    assert.deepEqual(culoareaLegaturilor(primara, fundal, suprafata), {}, nume);
  }
});

test("⚠ temele DESCHISE nu se ating, nici cand culoarea pica pe alb (alegerea comerciantului)", () => {
  assert.deepEqual(culoareaLegaturilor("#fe862b", "#F5F5F5", "#FFFFFF"), {});
  assert.deepEqual(culoareaLegaturilor("#07c527", "#FFFFFF", "#FFFFFF"), {});
  // Magazinul fara culori in design: suprafata e un `var(...)`, deci nu se emite nimic.
  assert.equal(styleToCssVars(resolveStyle({}, ctx))["--st-link"], undefined);
  // Fundal inchis ales doar din „Stil” (suprafata implicita): ramane cum e, ca tokenii aplicatiei.
  assert.equal(styleToCssVars(resolveStyle({}, { ...ctx, pageContent: { store_bg_color: "#5b2067" } }))["--st-link"], undefined);
});

test("orice culoare pe orice suprafata inchisa da legaturi peste prag", () => {
  const culori = ["#E6007E", "#6D28D9", "#1E3A8A", "#B5121B", "#0B3D7A", "#000000", "#808080", "#07c527", "#C00033", "#333E48"];
  const fonduri = [["#0E0E10", "#17171A"], ["#121212", "#1A1A1A"], ["#0A0A0A", "#151515"], ["#000000", "#2A2A2A"]];
  for (const c of culori) {
    for (const [fundal, suprafata] of fonduri) {
      const v = culoareaLegaturilor(c, fundal, suprafata);
      const leg = v["--st-link"] ?? c;
      assert.ok(raportContrast(leg, fundal)! >= 4.5, `${c} pe ${fundal}: ${leg}`);
      assert.ok(raportContrast(leg, suprafata)! >= 4.5, `${c} pe ${suprafata}: ${leg}`);
    }
  }
});

test("regula legaturilor citeste `--st-link` si cade pe culoarea magazinului", () => {
  assert.match(cod("src/app/stil-comun.css"), /\.policy-content a\s*\{ color: var\(--st-link, var\(--st-primary, var\(--primary\)\)\); text-decoration: underline; \}/);
});

/* ═══ Formularul de contact ═══ */

test("esteInchisa: hex inchis / deschis; orice altceva nu se stie", () => {
  assert.equal(esteInchisa("#17171A"), true);
  assert.equal(esteInchisa("#000"), true);
  assert.equal(esteInchisa("#FFFFFF"), false);
  assert.equal(esteInchisa("#fff"), false);
  assert.equal(esteInchisa("#F4F5F7"), false);
  assert.equal(esteInchisa("var(--color-surface)"), null);
  assert.equal(esteInchisa("rgb(0,0,0)"), null);
  assert.equal(esteInchisa(undefined), null);
});

test("fondul formularului: cardul, apoi cutia, apoi sectiunea; fara culoare hex, al temei", () => {
  // print247: card alb pe tema inchisa.
  assert.deepEqual(fondulFormularului({ card: true, cardBg: "#FFFFFF" }), { fel: "deschis", culoare: "#FFFFFF" });
  assert.deepEqual(fondulFormularului({ card: true, cardBg: "#111111" }), { fel: "inchis", culoare: "#111111" });
  // Cardul fara culoare are suprafata temei, oricare ar fi sectiunea.
  assert.deepEqual(fondulFormularului({ card: true, style: { bg: "#000000" } }), { fel: "tema" });
  assert.deepEqual(fondulFormularului({ style: { boxed: true, boxBg: "#0A0A0A", bg: "#FFFFFF" } }), { fel: "inchis", culoare: "#0A0A0A" });
  assert.deepEqual(fondulFormularului({ style: { boxed: true } }), { fel: "tema" });
  assert.deepEqual(fondulFormularului({ style: { bg: "#0E0E10" } }), { fel: "inchis", culoare: "#0E0E10" });
  // Poza sau degradeul acopera culoarea sectiunii: nu se stie cat de inchis e.
  assert.deepEqual(fondulFormularului({ style: { bg: "#FFFFFF", bgImage: "https://x/y.jpg" } }), { fel: "tema" });
  assert.deepEqual(fondulFormularului({ style: { bg: "#FFFFFF", bgGradient: { from: "#000000", to: "#111111" } } }), { fel: "tema" });
  assert.deepEqual(fondulFormularului({ card: true, cardBg: "rgb(0, 0, 0)" }), { fel: "tema" });
  assert.deepEqual(fondulFormularului({}), { fel: "tema" });
});

/** Cele patru teme inchise, din `src/lib/teme/lotul-*.ts`: text, suprafata, fundal. */
const TEME_INCHISE = [
  ["Aldebaran", "#F1EBDD", "#17140F", "#0E0C0A"],
  ["Canopus", "#F2F2F2", "#151515", "#0A0A0A"],
  ["Marte", "#EDEAE4", "#1A1A1A", "#121212"],
  ["Saturn", "#F2F2F2", "#17171A", "#0E0E10"],
] as const;

/** Culorile alese de om pentru un card inchis: aproape negre, dar si colorate si de mijloc, unde procentele fixe picau. */
const CARDURI_INCHISE = ["#000000", "#111111", "#17171A", "#1E3A8A", "#7F1D1D", "#B5121B", "#14532D", "#4C1D95", "#0B6E4F", "#595959", "#6B6B6B", "#757575", "#2563EB", "#C2410C"];

/** Verifica fiecare text al paletei pe fiecare fond, si textul din camp pe fiecare fond de camp (plin, obisnuit, slab). */
function verificaPaleta(v: Record<string, string>, fonduri: string[], unde: string) {
  const campuri = [v["--pgf-camp"], v["--pgf-camp-plin"], v["--pgf-camp-slab"]];
  for (const k of ["--pgf-camp", "--pgf-camp-plin", "--pgf-camp-slab", "--pgf-contur-fin", "--pgf-contur", "--pgf-contur-focus"]) {
    assert.match(v[k] ?? "", /^#[0-9A-F]{6}$/, `${unde}: ${k} trebuie sa fie o culoare plina`);
  }
  for (const f of fonduri) {
    for (const rol of ["--pgf-text", "--pgf-eticheta", "--pgf-ajutor", "--pgf-loc", "--pgf-gres"]) {
      assert.ok(raportContrast(v[rol], f)! >= 4.5, `${unde}: ${rol} ${v[rol]} pe ${f} = ${raportContrast(v[rol], f)!.toFixed(2)}`);
    }
  }
  for (const c of campuri) {
    for (const rol of ["--pgf-text", "--pgf-loc"]) {
      assert.ok(raportContrast(v[rol], c)! >= 4.5, `${unde}: ${rol} ${v[rol]} in campul ${c} = ${raportContrast(v[rol], c)!.toFixed(2)}`);
    }
  }
}

test("paleta formularului pe cele patru teme inchise: fiecare text peste 4,5:1, pe suprafata, pe fundal si in camp", () => {
  for (const [nume, text, suprafata, fundal] of TEME_INCHISE) {
    const v = paletaFormularuluiInchis(text, [suprafata, fundal]);
    verificaPaleta(v, [suprafata, fundal], nume);
    // Pe temele foarte inchise, campurile sunt mai deschise decat fondul (tenta spre text), ca in proiect.
    assert.equal(v["--pgf-camp-plin"], amestecHex(text, suprafata, 0.09).toUpperCase(), nume);
    assert.equal(v["--pgf-fond"], suprafata, nume);
  }
});

test("pe Saturn (print247) culorile raman cele din proiect: eticheta 88%, nota 68%, nimic urcat", () => {
  const v = paletaFormularuluiInchis("#F2F2F2", ["#17171A", "#0E0E10"]);
  assert.equal(v["--pgf-eticheta"], amestecHex("#F2F2F2", "#17171A", 0.88).toUpperCase());
  assert.equal(v["--pgf-ajutor"], amestecHex("#F2F2F2", "#17171A", 0.68).toUpperCase());
  assert.equal(v["--pgf-gres"], "#F87171");
  assert.ok(raportContrast(v["--pgf-eticheta"], "#17171A")! > 12);
});

test("⚠ pe orice card inchis ales de om, fiecare text trece pragul (pe cele colorate, procentele fixe lasau nota la 3,7:1)", () => {
  for (const card of CARDURI_INCHISE) {
    assert.equal(esteInchisa(card), true, card);
    const v = variabileleFormularului(fondulFormularului({ card: true, cardBg: card }));
    verificaPaleta(v, [card], card);
    assert.equal(v["--pgf-text"], "#FFFFFF", card);
  }
  // Cazul care a cerut calculul: nota la 68% alb pe rosu inchis dadea 3,7:1.
  assert.ok(raportContrast(amestecHex("#FFFFFF", "#B5121B", 0.68), "#B5121B")! < 4.5);
});

test("pe fondurile de mijloc, campurile se inchid (spre negru), ca textul din ele sa nu coboare sub prag", () => {
  assert.equal(paletaFormularuluiInchis("#FFFFFF", ["#757575"])["--pgf-camp-plin"], amestecHex("#000000", "#757575", 0.09).toUpperCase());
  assert.equal(paletaFormularuluiInchis("#FFFFFF", ["#111111"])["--pgf-camp-plin"], amestecHex("#FFFFFF", "#111111", 0.09).toUpperCase());
});

test("fara niciun fond inchis, paleta lipseste; un fundal deschis sub suprafata inchisa se lasa deoparte", () => {
  assert.deepEqual(paletaFormularuluiInchis("#111827", ["#FFFFFF"]), {});
  assert.deepEqual(paletaFormularuluiInchis("#F2F2F2", ["var(--color-surface)"]), {});
  assert.equal(paletaFormularuluiInchis("#F2F2F2", ["#17171A", "#FFFFFF"])["--pgf-fond"], "#17171A");
  // Textul temei care nu e hex: se socoteste pe alb.
  assert.equal(paletaFormularuluiInchis("var(--x)", ["#17171A"])["--pgf-text"], "#FFFFFF");
});

test("variabilele formularului: tema, nimic; card deschis, doar titlul si subtitlul, socotite pe el", () => {
  assert.deepEqual(variabileleFormularului({ fel: "tema" }), {});
  for (const card of ["#FFFFFF", "#F4F5F7", "#E6007E", "#FFD23F", "#7A7A7A"]) {
    const v = variabileleFormularului(fondulFormularului({ card: true, cardBg: card }));
    assert.deepEqual(Object.keys(v).sort(), ["--pgf-ajutor", "--pgf-text"], card);
    assert.ok(raportContrast(v["--pgf-text"], card)! >= 4.5, card);
    assert.ok(raportContrast(v["--pgf-ajutor"], card)! >= 4.5, card);
  }
  // print247: card alb pe Saturn, titlul inchis.
  assert.equal(variabileleFormularului({ fel: "deschis", culoare: "#FFFFFF" })["--pgf-text"], "#111827");
});

test("radacina temei inchise primeste paleta formularului; tema deschisa si magazinul fara design, nu", () => {
  const inchisa = styleToCssVars(resolveStyle(
    { colors: { background: "#0E0E10", surface: "#17171A", text: "#F2F2F2" } },
    { ...ctx, primaryColor: "#FF6A13" },
  ));
  assert.deepEqual(
    Object.fromEntries(Object.entries(inchisa).filter(([k]) => k.startsWith("--pgf-"))),
    paletaFormularuluiInchis("#F2F2F2", ["#17171A", "#0E0E10"]),
  );
  const deschisa = styleToCssVars(resolveStyle({ colors: { surface: "#FFFFFF", text: "#14213D" } }, ctx));
  assert.equal(Object.keys(deschisa).filter((k) => k.startsWith("--pgf-")).length, 0);
  assert.equal(Object.keys(styleToCssVars(resolveStyle({}, ctx))).filter((k) => k.startsWith("--pgf-")).length, 0);
});

/** Regulile CSS care ating formularul, cu selectorii lor (fara comentarii). */
function reguliFormular(): { selector: string; corp: string }[] {
  const css = cod("src/app/stil-comun.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const reguli: { selector: string; corp: string }[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    if (/pgf-|data-pg-formular/.test(selector)) reguli.push({ selector, corp: m[2] });
  }
  return reguli;
}

test("⚠ nicio regula a formularului nu se potriveste pe o tema deschisa fara culoare inchisa aleasa", () => {
  const reguli = reguliFormular();
  assert.ok(reguli.length >= 12, `prea putine reguli gasite: ${reguli.length}`);
  for (const { selector } of reguli) {
    // Fiecare ramura a selectorului cere tema inchisa sau fondul inchis ales de om.
    const ramuri = selector.startsWith(":is(")
      ? selector.slice(4, selector.indexOf(")")).split(",")
      : selector.split(",");
    for (const r of ramuri) {
      assert.ok(/\[data-tema-inchisa\]|\[data-fond="inchis"\]/.test(r), `regula care s-ar aplica si pe fond deschis: ${selector}`);
    }
  }
});

test("regulile formularului nu scriu nicio culoare: toate vin din paleta socotita (`--pgf-*`)", () => {
  for (const { selector, corp } of reguliFormular()) {
    assert.doesNotMatch(corp, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/i, `culoare scrisa de mana in ${selector}`);
    // Fara `color-mix`: pentru browserele fara el, Tailwind ar fi pus culoarea plina (fondul campului = textul).
    assert.doesNotMatch(corp, /color-mix/, `color-mix in ${selector}`);
  }
});

test("⚠ regulile formularului nu stau intr-un strat: altfel utilitarele Tailwind le-ar fi batut", () => {
  const css = cod("src/app/stil-comun.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const inceput = css.indexOf("[data-tema-inchisa] [data-pg-formular]");
  assert.ok(inceput > 0);
  const inainte = css.slice(0, inceput);
  const deschise = (inainte.match(/\{/g) ?? []).length - (inainte.match(/\}/g) ?? []).length;
  assert.equal(deschise, 0, "regulile formularului stau intr-un bloc (@layer / @media)");
  // Si focusul are regula lui, fiindca regula de baza acopera `focus:border-*` din componenta.
  assert.ok(reguliFormular().some((r) => r.selector.endsWith(" .pgf-camp:focus") && /border-color: var\(--pgf-contur-focus\)/.test(r.corp)));
});

test("componenta: marcajele si clasele; culorile fondului deschis raman cele de pana acum", () => {
  const c = cod("src/components/pages/blocks/ContactFormBlock.tsx");
  assert.match(c, /data-pg-formular="" data-fond=\{fond\.fel\}/);
  assert.match(c, /const fond = fondulFormularului\(block\);/);
  assert.match(c, /const inputCls = `pgf-camp pgf-\$\{variant\} w-full px-3\.5 text-gray-800 placeholder:text-gray-400 /);
  assert.equal((c.match(/className="pgf-eticheta /g) ?? []).length + (c.match(/"pgf-eticheta mb-1\.5 /g) ?? []).length, 4);
  assert.match(c, /className="pgf-ajutor mt-1 text-xs text-gray-500"/);
  // Variantele de camp, neschimbate.
  assert.match(c, /classic: "rounded-lg border border-gray-200 bg-white focus:border-gray-400",/);
  assert.match(c, /filled: "rounded-lg border border-transparent bg-gray-100 focus:bg-white focus:border-gray-300",/);
  assert.match(c, /\.\.\.variabileleFormularului\(fond\),/);
  // Greselile: steluta, nota de sub camp si greseala serverului.
  assert.equal((c.match(/pgf-gres /g) ?? []).length, 3);
  // Fara stil gol pe un formular fara card.
  assert.match(c, /style=\{Object\.keys\(stilCutie\)\.length \? \(stilCutie as CSSProperties\) : undefined\}/);
});

test("radacina vitrinei poarta marcajul temei inchise dupa suprafata, ca tokenii aplicatiei", () => {
  const s = cod("src/components/storefront/StorefrontThemeScope.tsx");
  assert.match(s, /const temaInchisa = esteInchisa\(style\.colors\.surface\) === true;/);
  assert.match(s, /data-tema-inchisa=\{temaInchisa \? "" : undefined\}/);
  // Acelasi prag ca tokenii aplicatiei pe suprafata inchisa.
  assert.match(cod("src/lib/storefront/design/css-vars.ts"), /const inchisa = esteInchisa\(suprafata\);\n {2}if \(inchisa === null\) return \{\};/);
});
