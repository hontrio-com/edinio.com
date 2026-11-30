import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { CAUTARE_DE_LA, adresaMagazinului, filtreazaMagazine, magazinePentruComutator, numeleMagazinului, type MagazinBrut } from "./lista";

/*
 * Lista din comutatorul de magazin (etapa E5 din docs/magazine-si-roluri/PLAN.md) si felul in care e legata in panou.
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");

function magazin(id: string, campuri: Partial<MagazinBrut> = {}): MagazinBrut {
  return {
    id, store_name: null, business_name: `Firma ${id} SRL`, slug: `magazin-${id}`, logo_url: null, primary_color: null,
    is_published: true, custom_domain: null, custom_domain_healthy: null,
    ...campuri,
  };
}

test("numele e cel afisat in magazin, altfel al firmei; adresa e domeniul propriu, altfel cea de pe platforma", () => {
  assert.equal(numeleMagazinului({ store_name: "Casa Lumen", business_name: "CASA LUMEN SRL" }), "Casa Lumen");
  assert.equal(numeleMagazinului({ store_name: "  ", business_name: "CASA LUMEN SRL" }), "CASA LUMEN SRL");
  assert.equal(numeleMagazinului({ store_name: null, business_name: "" }), "Magazinul tău");
  assert.equal(adresaMagazinului({ custom_domain: "casalumen.ro", slug: "casa-lumen" }), "casalumen.ro");
  assert.equal(adresaMagazinului({ custom_domain: null, slug: "casa-lumen" }), "edinio.com/casa-lumen");
  assert.equal(adresaMagazinului({ custom_domain: null, slug: null }), null);
});

test("magazinul curent sta primul; restul isi pastreaza ordinea (cel mai nou primul)", () => {
  const brute = [magazin("c"), magazin("b"), magazin("a")];
  const fara = () => null;
  assert.deepEqual(magazinePentruComutator(brute, "a", fara).map((m) => m.id), ["a", "c", "b"]);
  assert.deepEqual(magazinePentruComutator(brute, "c", fara).map((m) => m.id), ["c", "b", "a"], "cel curent era deja primul");
  assert.deepEqual(magazinePentruComutator(brute, null, fara).map((m) => m.id), ["c", "b", "a"]);
  assert.deepEqual(magazinePentruComutator(brute, "nu-e-in-lista", fara).map((m) => m.id), ["c", "b", "a"]);
  /* Lista primita nu e atinsa. */
  assert.deepEqual(brute.map((m) => m.id), ["c", "b", "a"]);
});

test("fiecare rand poarta doar ce se arata: nume, adresa, sigla, culoare, bulina si semnul abonamentului", () => {
  const [m] = magazinePentruComutator(
    [magazin("a", { store_name: "Casa Lumen", custom_domain: "casalumen.ro", custom_domain_healthy: false, logo_url: "https://cdn/x.png", primary_color: "#112233" })],
    "a",
    (id) => (id === "a" ? "restant" : null),
  );
  assert.deepEqual(m, {
    id: "a", nume: "Casa Lumen", adresa: "casalumen.ro", sigla: "https://cdn/x.png", culoare: "#112233",
    stare: { culoare: "bg-destructive", text: "Domeniul nu raspunde" },
    abonament: "restant",
  });
  /* Fara culoare proprie: verdele platformei, nu un patrat fara fond. */
  assert.equal(magazinePentruComutator([magazin("b")], "b", () => null)[0].culoare, "#07c527");
  assert.equal(magazinePentruComutator([magazin("b", { is_published: false })], "b", () => "inchis")[0].stare.text, "Magazin nepublicat");
});

test("cautarea din lista: dupa nume sau adresa, fara sa conteze literele mari si diacriticele", () => {
  const lista = magazinePentruComutator([
    magazin("a", { store_name: "Țesături Ștefan", slug: "tesaturi-stefan" }),
    magazin("b", { store_name: "Casa Lumen", custom_domain: "casalumen.ro" }),
    magazin("c", { store_name: "Jupiter Bricolaj", slug: "tema-jupiter" }),
  ], null, () => null);
  const gasite = (q: string) => filtreazaMagazine(lista, q).map((m) => m.id);
  assert.deepEqual(gasite(""), ["a", "b", "c"]);
  assert.deepEqual(gasite("   "), ["a", "b", "c"]);
  assert.deepEqual(gasite("tesaturi"), ["a"]);
  assert.deepEqual(gasite("ȘTEFAN"), ["a"]);
  assert.deepEqual(gasite("casalumen.ro"), ["b"]);
  assert.deepEqual(gasite("tema-"), ["c"]);
  assert.deepEqual(gasite("nu exista"), []);
  assert.equal(CAUTARE_DE_LA, 8, "campul de cautare apare de la opt magazine in sus");
});

// ───────────────────────────── cum e legat in panou ─────────────────────────────

test("⚠ un singur magazin si nimic de adaugat: cardul de pana acum, fara nimic de apasat", () => {
  const comutator = citeste("src/components/dashboard/ComutatorMagazin.tsx");
  assert.match(comutator, /if \(magazine\.length < 2 && !poateAdauga\) \{\s*return \(\s*<div className=\{CARD\}/);
  /* „Adaugă un magazin” apare numai cand contul are voie. */
  assert.match(comutator, /\{poateAdauga && \(\s*<div className="border-t border-border p-1\.5">\s*<Link\s+href=\{ADRESA_MAGAZIN_NOU\}/);
});

test("⚠ trecerea in alt magazin: serverul verifica, apoi panoul se deschide DE LA CAPAT (nu o navigare de client)", () => {
  const comutator = citeste("src/components/dashboard/ComutatorMagazin.tsx");
  const trecere = comutator.slice(comutator.indexOf("async function trece("), comutator.indexOf("const aratate ="));
  assert.match(trecere, /raspuns = await alegeMagazinul\(tinta\.id\);/);
  const iEroare = trecere.indexOf('if ("error" in raspuns)');
  const iVeste = trecere.indexOf("anuntaMagazinulAles(raspuns.magazin);");
  const iIncarcare = trecere.indexOf("deschidePanoulDeLaCapat();");
  assert.ok(iEroare > 0 && iVeste > iEroare && iIncarcare > iVeste, "intai raspunsul serverului, apoi vestea catre celelalte file, apoi incarcarea");
  assert.doesNotMatch(trecere, /router\.(push|replace|refresh)/, "o navigare de client ar lasa pe ecran cadrul magazinului de dinainte");
  const canal = citeste("src/components/dashboard/canal-magazin.ts");
  assert.match(canal, /window\.location\.assign\(new URL\("\/dashboard", window\.location\.origin\)\);/);
});

test("⚠ cadrul panoului: abonamentele celorlalte magazine se citesc doar cand sunt mai multe; „Adaugă” nu apare in impersonare", () => {
  const cadru = citeste("src/app/(dashboard)/layout.tsx");
  assert.match(cadru, /const maiMulteMagazine = allBusinesses\.length > 1;/);
  assert.match(cadru, /const abonamenteleToate = maiMulteMagazine \? await abonamenteleMagazinelor\(supabase, allBusinesses\.map\(\(b\) => b\.id\)\) : null;/);
  /* O citire cazuta nu se ghiceste: lista ramane fara semne. */
  assert.match(cadru, /if \(!abonamenteleToate \|\| abonamenteleToate\.necitite\) return null;/);
  /* Un om care e doar membru (niciun magazin AL LUI) vede „Adaugă” oricum: pentru el e primul magazin, nu inca unul (E8). */
  assert.match(cadru, /const areMagazinPropriu = lucru\.magazine\.some\(\(m\) => m\.calitate\.fel === "proprietar"\);/);
  assert.match(cadru, /const poateAdaugaMagazin = !esteImpersonare && \(poateAdaugaMagazine\(user\.id\) \|\| !areMagazinPropriu\);/);
  /* Veghea filelor se monteaza doar la conturile cu mai multe magazine, cu magazinul cadrului. */
  assert.match(cadru, /\{maiMulteMagazine && currentBusiness && \(\s*<VegheMagazin\s+curent=\{currentBusiness\.id\}/);
  assert.match(cadru, /faraAlegere=\{alesInBrowser !== currentBusiness\.id\}/);
  /* Acelasi card in bara laterala si in sertarul de pe telefon. */
  assert.match(citeste("src/components/dashboard/Sidebar.tsx"), /<CardMagazin magazine=\{magazine\} curent=\{currentBusiness\?\.id \?\? null\} poateAdauga=\{poateAdaugaMagazin\} \/>/);
  assert.match(citeste("src/components/dashboard/DashboardTopbar.tsx"), /<CardMagazin magazine=\{magazine\} curent=\{currentBusiness\?\.id \?\? null\} poateAdauga=\{poateAdaugaMagazin\} \/>/);
});

test("⚠ fila care afla ca s-a schimbat magazinul cere o alegere; „Rămâi” scrie alegerea pe server inainte de orice", () => {
  const veghe = citeste("src/components/dashboard/VegheMagazin.tsx");
  /* Doua cai: vestea de la alta fila si intrebarea catre server cand fila redevine vizibila. */
  assert.match(veghe, /useEffect\(\(\) => ascultaMagazinulAles\(\(magazin\) => setAltul\(magazin === curent \? null : magazin\)\), \[curent\]\);/);
  assert.match(veghe, /document\.addEventListener\("visibilitychange", intreaba\);\s*window\.addEventListener\("pageshow", intreaba\);/);
  assert.match(veghe, /magazinulAcestuiBrowser\(\)\s*\.then\(\(r\) => \{ if \(viu && r\.magazin\) setAltul\(r\.magazin === curent \? null : r\.magazin\); \}\)/);
  /* Fereastra se inchide numai printr-o alegere. */
  assert.match(veghe, /<Dialog open onOpenChange=\{\(\) => \{ \/\* se inchide numai printr-o alegere \*\/ \}\}>\s*<DialogContent showCloseButton=\{false\}>/);
  const ramane = veghe.slice(veghe.indexOf("async function ramane()"), veghe.indexOf("return (\n    <Dialog"));
  const iServer = ramane.indexOf("raspuns = await alegeMagazinul(curent);");
  const iInchide = ramane.indexOf("setAltul(null);");
  assert.ok(iServer > 0 && iInchide > iServer, "fereastra se inchide abia dupa ce serverul a scris alegerea");
  assert.match(ramane, /if \("error" in raspuns\) \{ toast\.error\(raspuns\.error\); return; \}/, "o scriere cazuta lasa fereastra deschisa");

  /* Un singur canal pe fila: altfel fila care schimba magazinul s-ar intreba singura. */
  const canal = citeste("src/components/dashboard/canal-magazin.ts");
  assert.equal(canal.split("new BroadcastChannel(").length - 1, 1);
});

test("pagina de reactivare lasa omul sa intre in celelalte magazine ale lui", () => {
  const pagina = citeste("src/app/reactivare/page.tsx");
  /* Din etapa E7: magazinele in care omul LUCREAZA (ale lui si cele in care e membru), ca in cadrul panoului. */
  assert.match(pagina, /const \{ magazine: lucru \} = await magazineleInCareLucrez\(supabase, user\.id, "id, store_name, business_name, suspended_until"\);\s*const magazine = lucru\.map\(\(m\) => m\.magazin\);/);
  assert.match(pagina, /const magazin = curentulDinLista\(magazine, await magazinAlesInBrowser\(\)\);/, "aceeasi regula a magazinului curent ca in panou");
  /* Un membru fara voie la abonament nu primeste planurile de plata: i se spune cine poate reactiva magazinul. */
  const iFaraVoie = pagina.indexOf('if (!areVoie(calitate, "abonament.administreaza")) {');
  assert.ok(iFaraVoie > 0 && iFaraVoie < pagina.indexOf("<ReactivateClient"), "intai „are voie sa plateasca?”, apoi pagina de plata");
  assert.match(pagina, /<MagazinInactivPentruEchipa\s+numeMagazin=\{numeleMagazinului\(magazin\)\}\s+alteMagazine=\{alteMagazine\}/);
  assert.match(pagina, /\.filter\(\(m\) => m\.id !== magazin\.id\)/);
  const client = citeste("src/app/reactivare/ReactivateClient.tsx");
  assert.match(client, /<AlteMagazine numeMagazin=\{numeMagazin\} alteMagazine=\{alteMagazine\} \/>/);
  assert.match(client, /if \(alteMagazine\.length === 0\) return null;/, "cu un singur magazin, pagina arata ca pana acum");
  assert.match(client, /raspuns = await alegeMagazinul\(id\);/);
});
