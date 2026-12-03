import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
 * 02.12.2026, raportat de el pe un magazin real, cu captura: „Bara de cautare e buguita sub meniu ( la mai multe magazine,
 * nu doar la asta, verifica toate temele )”. Panoul cu produsele gasite, care coboara din caseta de cautare, intra SUB
 * bara de navigare: se vedeau capul panoului si randurile de sub bara, iar primul rand lipsea.
 *
 * Cauza: in antetul „hipermarket” antetul si bara de navigare sunt FRATI (bara ramane lipita sus dupa ce antetul pleaca),
 * deci fiecare e stratul lui. Antetul statea pe 30, bara pe 40: orice coboara din antet trecea pe sub bara, oricat de
 * mare era `z-index`-ul panoului (el se numara INAUNTRUL antetului). Zece teme din treizeci au antetul asta.
 *
 * Verificat in Chrome pe toate cele 30 de teme demo, la ecran lat si pe telefon: doar antetul „hipermarket” avea defectul;
 * la celelalte opt bara de sub cautare sta INAUNTRUL antetului, deci panoul (50) e deasupra ei prin constructie.
 * Proiectul n-are jsdom, deci aici se apara regula pe sursa, ca in restul probelor de vitrina.
 */

const cod = (cale: string) => readFileSync(cale, "utf8").replace(/\r\n/g, "\n")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Stratul scris intr-o clasa Tailwind: `z-30` ori `z-[36]`. */
const strat = (clasa: string | undefined): number => {
  const m = /^z-(?:\[(\d+)\]|(\d+))$/.exec(clasa ?? "");
  assert.ok(m, `nu e o clasa de strat: ${clasa}`);
  return Number(m[1] ?? m[2]);
};

const ANTETE = "src/components/storefront/sections/chrome";

test("antetul „hipermarket”: antetul sta PESTE bara de navigare, sub banda de anunt, iar cu meniul deschis sub fundalul lui", () => {
  const a = cod(`${ANTETE}/HeaderHipermarket.tsx`);

  const antet = /<header className=\{`relative \$\{meniuDeschis \? "(z-[^"]+)" : "(z-[^"]+)"\} /.exec(a);
  assert.ok(antet, "stratul antetului depinde de meniul de categorii");
  const antetCuMeniu = strat(antet[1]);
  const antetLaRepaus = strat(antet[2]);

  const bara = strat(/className=\{`hidden lg:block sticky \$\{lipit\} (z-\S+) /.exec(a)?.[1]);
  const fundal = strat(/className="hidden lg:block fixed inset-0 (z-\S+) bg-black\/45"/.exec(a)?.[1]);
  const anunt = strat(/sticky top-0 (z-\S+)"/.exec(cod(`${ANTETE}/AnnouncementMarquee.tsx`))?.[1]);

  assert.ok(antetLaRepaus > bara, `panoul cautarii coboara din antet peste bara: antetul (${antetLaRepaus}) trebuie sa fie peste ea (${bara})`);
  assert.ok(anunt > antetLaRepaus, `antetul (${antetLaRepaus}) trece pe sub banda de anunt (${anunt}) la derulare`);
  assert.ok(bara > fundal, `bara (${bara}) ramane peste fundalul meniului de categorii (${fundal})`);
  assert.ok(antetCuMeniu <= fundal, `cu meniul deschis, fundalul (${fundal}) acopera antetul (${antetCuMeniu}); e mai jos in pagina, deci la egalitate castiga`);
  assert.ok(a.indexOf("fixed inset-0") > a.indexOf("</header>"), "fundalul vine dupa antet in pagina");

  // Panoul sta in formularul cautarii, iar formularul in antet: de aceea conteaza stratul antetului.
  assert.equal(a.split("{rezultate}").length - 1, 2, "amandoua formele casetei (pastila si dreptunghi) isi arata rezultatele");
  assert.ok(a.indexOf("<CautareJupiter dreptunghi={dreptunghi} />") < a.indexOf("</header>"), "cautarea e in antet");
  assert.ok(a.indexOf("hidden lg:block sticky") > a.indexOf("</header>"), "bara de navigare e frate cu antetul, dupa el");
});

test("celelalte antete: bara de sub cautare e INAUNTRUL antetului, care e un singur strat", () => {
  for (const f of ["HeaderCentered", "HeaderEditorial", "HeaderMarket", "HeaderPills", "HeaderSearch", "HeaderWedge"]) {
    const a = cod(`${ANTETE}/${f}.tsx`);
    assert.equal(a.split("<header").length - 1, 1, `${f}: un singur antet`);
    const inceput = a.indexOf("<header");
    const deschidere = a.slice(inceput, a.indexOf(">", inceput));
    assert.match(deschidere, /className=\{?[`"]sticky /, `${f}: antetul e lipit`);
    assert.equal(strat(/(?:^|[\s`"])(z-(?:\[\d+\]|\d+))(?=[\s`"])/.exec(deschidere)?.[1]), 30, `${f}: antetul e stratul lui`);
    const sfarsit = a.indexOf("</header>");
    // Nimic lipit ori fix in afara antetului (cum e bara de navigare la „hipermarket”) care sa-i treaca peste panou.
    assert.doesNotMatch(a.slice(sfarsit, a.indexOf("\nfunction ", sfarsit) >>> 0), /\b(sticky|fixed)\b/, `${f}: nimic lipit dupa antet`);
    // Si nimic inauntru la fel de sus ca panoul, in afara panourilor care se deschid ele insele (categorii, cautare).
    for (const m of a.matchAll(/\bz-(?:\[(\d+)\]|(\d+))\b/g)) {
      assert.ok(Number(m[1] ?? m[2]) <= 50, `${f}: ${m[0]} ar trece peste panoul cautarii`);
    }
  }
});

test("panoul cu produsele gasite: asezat absolut sub caseta, pe stratul 50 din antetul lui", () => {
  const p = cod("src/components/storefront/sections/_shared/RezultateCautare.tsx");
  assert.match(p, /"absolute left-0 right-0 top-full mt-1\.5 z-50 /);
});
