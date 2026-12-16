import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

/*
 * Insigna ANPC SAL e ceruta de lege in subsolul oricarui magazin si in cel al site-ului. Fisierele sunt
 * AVIF, iar AVIF lipseste din Edge pana la versiunea 121 si din WebKit-ul fara codec: acolo insigna aparea rupta.
 *
 * Subsolul magazinelor a primit rezerva WebP pe 19.11.2026 (auditul temelor). Subsolul site-ului de prezentare a ramas
 * atunci doar cu AVIF, fiindca era alt fisier: a doua copie a aceluiasi lucru. Proba tine REGULA pe toate copiile, cele
 * de azi si cele viitoare: oriunde se cere o insigna ANPC in AVIF, langa ea sta rezerva.
 */

function surse(dosar: string, iesire: string[] = []): string[] {
  for (const e of readdirSync(dosar, { withFileTypes: true })) {
    const cale = `${dosar}/${e.name}`;
    if (e.isDirectory()) surse(cale, iesire);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.ts$/.test(e.name)) iesire.push(cale);
  }
  return iesire;
}

test("⚠ orice loc care arata insignele ANPC ofera AVIF cu rezerva WebP, nu doar AVIF", () => {
  const locuri = surse("src").filter((f) => /anpc-s(?:al|ol)/.test(readFileSync(f, "utf8")));
  // Martorul: cele doua subsoluri stiute. Un al treilea loc intra singur sub regula de mai jos.
  for (const stiut of ["src/components/storefront/sections/_shared/FooterLegal.tsx", "src/components/website/Footer.tsx"]) {
    assert.ok(locuri.includes(stiut), `${stiut} nu mai arata insignele ANPC?`);
  }
  for (const f of locuri) {
    const s = readFileSync(f, "utf8").replace(/\r\n/g, "\n");
    // Insigna nu se cere direct ca AVIF dintr-un `src`: browserul fara AVIF n-ar avea ce arata.
    assert.doesNotMatch(s, /src=(?:"|\{`)\/?[^"`]*anpc-s(?:al|ol)\.avif/, `${f}: insigna ANPC e ceruta doar in AVIF`);
    assert.doesNotMatch(s, /src=\{`\/\$\{fisier\}\.avif`\}/, `${f}: insigna ANPC e ceruta doar in AVIF`);
    // Forma cu rezerva: `<source>` AVIF, apoi `<img>` WebP, in acelasi `<picture>`.
    assert.match(s, /<picture>\s*<source srcSet=\{`\/\$\{fisier\}\.avif`\} type="image\/avif" \/>\s*<img src=\{`\/\$\{fisier\}\.webp`\}/, `${f}: insigna ANPC n-are forma <picture> cu rezerva WebP`);
    assert.match(s, /fisier: "anpc-sal";/, `${f}: insigna trebuie sa fie cea SAL, singura ramasa`);
  }
  // Ambele formate chiar exista pe disc.
  for (const ext of ["avif", "webp"]) assert.ok(existsSync(`public/anpc-sal.${ext}`), `lipseste public/anpc-sal.${ext}`);
});

/*
 * ═══ ⚠ LEGATURILE ANPC, DUPA ORDINUL 270/2026 (16.12.2026) ═══
 *
 * Un comerciant (Caian Textile) a semnalat ca insigna SAL ducea la anpc.ro/ce-este-sal, care da 404, si ca insigna SOL
 * ducea la platforma ODR, inchisa la 20.07.2025 (Regulamentul UE 2024/3228). Amandoua adevarate, in fiecare magazin.
 *
 * Art. 2 alin. (2) din Ordinul ANPC 449/2022, in forma modificata prin Ordinul ANPC 270/2026, numeste chiar adresa:
 * pictograma SAL are legatura catre platforma SAL, https://reclamatiisal.anpc.ro. SOL a iesit din anexa. Sablonul de
 * Termeni trimitea si la reclamatii.anpc.ro, care nu mai raspunde.
 */
test("⚠ insigna SAL duce la platforma SAL, iar SOL si adresele moarte nu mai apar nicaieri", () => {
  const subsoluri = ["src/components/storefront/sections/_shared/FooterLegal.tsx", "src/components/website/Footer.tsx"];
  for (const f of subsoluri) {
    const s = readFileSync(f, "utf8");
    assert.match(s, /<a href="https:\/\/reclamatiisal\.anpc\.ro"/, `${f}: insigna SAL nu duce la platforma SAL`);
  }
  // Adresele, nu cuvintele: comentariile care povestesc de ce s-a schimbat legatura le pot numi fara `https://`.
  const moarte = [
    /https?:\/\/(?:www\.)?anpc\.ro\/ce-este-sal/,
    /https?:\/\/ec\.europa\.eu\/consumers\/odr/,
    /https?:\/\/reclamatii\.anpc\.ro/,
    /anpc-sol\.(?:avif|webp)|"anpc-sol"/,
  ];
  for (const f of surse("src")) {
    const s = readFileSync(f, "utf8");
    for (const m of moarte) assert.doesNotMatch(s, m, `${f}: mai trimite la ${m}`);
  }
  assert.match(readFileSync("src/lib/policy-templates.ts", "utf8"), /reclamatiisal\.anpc\.ro/, "sablonul de Termeni nu mai numeste platforma SAL");
  for (const ext of ["avif", "webp"]) assert.ok(!existsSync(`public/anpc-sol.${ext}`), `public/anpc-sol.${ext} a ramas fara niciun folositor`);
});
