import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { GRUPE, SECTIUNI, cautaSectiuni, celeMaiBunePotriviri, esteSectiune, faraDiacritice } from "./setari-sectiuni";

/*
 * Pagina de Setari, forma aleasa de proprietar pe 26.11.2026: sectiunile stau pe zone, intr-o singura lista
 * (`setari-sectiuni.ts`), din care se deseneaza navigarea (`setari/CadruSetari.tsx`); corpul fiecarei sectiuni a
 * ramas in `SettingsClient`.
 *
 * ⚠ CE APARA PROBELE ASTEA. Lista si corpurile stau in doua fisiere care nu stiu unul de altul: o sectiune
 * adaugata numai in lista ar deschide o pagina goala, iar una adaugata numai in `SettingsClient` n-ar aparea
 * nicaieri. Si cautarea: potrivita oriunde in text, „retur” gasea „pRETURi” (Livrare, Taxe), iar Enter deschidea
 * Facturarea la „plati”.
 */

const RADACINA = process.cwd();
const sursa = (f: string) => readFileSync(path.join(RADACINA, f), "utf8").replace(/\r\n/g, "\n");
const iduri = (lista: readonly { id: string }[]) => lista.map((s) => s.id);

test("fiecare sectiune sta o singura data, intr-o zona care exista, iar lista e in ordinea zonelor", () => {
  assert.equal(SECTIUNI.length, 20);
  assert.equal(new Set(iduri(SECTIUNI)).size, SECTIUNI.length, "o sectiune apare de doua ori");
  const zone = new Set(GRUPE.map((g) => g.id));
  for (const s of SECTIUNI) assert.ok(zone.has(s.grupa), `sectiunea „${s.id}” e intr-o zona care nu exista: ${s.grupa}`);
  for (const g of GRUPE) assert.ok(SECTIUNI.some((s) => s.grupa === g.id), `zona „${g.nume}” e goala`);
  /* „Înainte” si „Urmează” merg in ordinea listei: daca lista n-ar fi pe zone, vecinele ar sari dintr-o zona in alta. */
  const peZone = GRUPE.flatMap((g) => SECTIUNI.filter((s) => s.grupa === g.id));
  assert.deepEqual(iduri(SECTIUNI), iduri(peZone));
});

test("fiecare sectiune are nume si lamurire, iar cuvintele de cautare sunt fara diacritice", () => {
  for (const s of SECTIUNI) {
    assert.ok(s.nume.trim().length > 0 && s.lamurire.trim().length > 10, `sectiunea „${s.id}” n-are nume sau lamurire`);
    assert.equal(faraDiacritice(s.cuvinte), s.cuvinte, `cuvintele sectiunii „${s.id}” au diacritice sau majuscule: nu s-ar mai gasi`);
  }
  /* Textele panoului se scriu CU diacritice (regula proprietarului); numele vechi erau „Notificari”, „Metode de plata”. */
  assert.deepEqual(
    SECTIUNI.filter((s) => ["plati", "notificari", "conturi-clienti"].includes(s.id)).map((s) => s.nume),
    ["Metode de plată", "Notificări", "Conturi clienți"],
  );
});

test("⚠⚠ `SettingsClient` are un corp pentru FIECARE sectiune din lista si niciunul in plus", () => {
  const client = sursa("src/components/dashboard/SettingsClient.tsx");
  const inceput = client.indexOf("const corpulSectiunii = (sectiune: SectionId) => (");
  assert.ok(inceput > 0, "nu gasesc `corpulSectiunii` in SettingsClient");
  const corpuri = new Set([...client.slice(inceput).matchAll(/\{sectiune === "([a-z-]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...corpuri].sort(), [...iduri(SECTIUNI)].sort());
});

test("⚠ pagina are o singura navigare: cadrul; forma veche (coloana cu file, pastilele de telefon) nu s-a intors", () => {
  const client = sursa("src/components/dashboard/SettingsClient.tsx");
  assert.match(client, /<CadruSetari activa=\{activeSection\} alege=\{setActiveSection\} corp=\{corpulCuDrepturi\} rezumate=\{rezumate\} sectiuni=\{sectiuni\} \/>/);
  /* Corpul se cere numai prin cadru: singura chemare directa e a invelisului care il blocheaza pentru cine doar vede (E8). */
  assert.equal((client.match(/corpulSectiunii\(/g) ?? []).length, 1, "corpul se cere numai prin invelisul cu drepturi");
  /* Zona blocata, nu un `fieldset` gol: comutatoarele si editorul de text nu sunt campuri ale browserului (`ui/zona-blocata`). */
  assert.match(client, /<ZonaBlocata blocata=\{!poate\}>\{corpulSectiunii\(sectiune\)\}<\/ZonaBlocata>/);
  assert.doesNotMatch(client, /NAV_SECTIONS|overflow-x-auto">\s*\{NAV/);
  /* Corpul sectiunii se deseneaza O SINGURA DATA in cadru: doua copii ar dubla formularele si `id`-urile lor. */
  const cadru = sursa("src/components/dashboard/setari/CadruSetari.tsx");
  assert.equal((cadru.match(/\{corp\(/g) ?? []).length, 1);
  /* Pagina ii da cadrului starea salvata a sectiunilor, socotita pe server. */
  const pagina = sursa("src/app/(dashboard)/dashboard/settings/page.tsx");
  assert.match(pagina, /const rezumate = rezumateSetari\(\{/);
  assert.match(pagina, /<SettingsClient\s+sectiuneCeruta=\{sectiuneCeruta\}\s+rezumate=\{rezumate\}/);
});

test("o sectiune ceruta din afara se verifica fata de lista: nimic altceva nu trece", () => {
  for (const s of SECTIUNI) assert.ok(esteSectiune(s.id));
  for (const rau of ["orice", "", "catalog", "formular-comanda", "General", "constructor", "toString", "__proto__", "hasOwnProperty", null, undefined]) {
    assert.equal(esteSectiune(rau), false, `„${String(rau)}” a trecut drept sectiune`);
  }
});

test("cautarea goala intoarce toate sectiunile, in ordinea paginii", () => {
  assert.deepEqual(iduri(cautaSectiuni("")), iduri(SECTIUNI));
  assert.deepEqual(iduri(cautaSectiuni("   ")), iduri(SECTIUNI));
  assert.deepEqual(iduri(celeMaiBunePotriviri("")), iduri(SECTIUNI));
});

test("⚠ cautarea se potriveste pe inceput de cuvant, nu oriunde in text", () => {
  /* „prețuri” contine „retur” in mijloc: cautat oriunde, „retur” gasea Livrarea si Taxele. */
  assert.deepEqual(iduri(cautaSectiuni("retur")), ["politici"]);
  assert.deepEqual(iduri(cautaSectiuni("tva")), ["taxe"]);
  assert.deepEqual(iduri(cautaSectiuni("parola")), ["securitate"]);
  assert.deepEqual(iduri(cautaSectiuni("transport gratuit")), ["livrare"]);
  assert.deepEqual(iduri(cautaSectiuni("zzz")), []);
  /* Numele zonei gaseste sectiunile ei. */
  assert.deepEqual(iduri(cautaSectiuni("legal")), ["politici", "cookies"]);
});

test("cautarea nu tine seama de diacritice si de majuscule, nici de coada cuvantului", () => {
  assert.deepEqual(iduri(cautaSectiuni("Plăți")), iduri(cautaSectiuni("plati")));
  assert.deepEqual(iduri(cautaSectiuni("NOTIFICĂRI")), iduri(cautaSectiuni("notificari")));
  /* „plati” gaseste si „plata” (Metode de plată) si „platile” (Facturare). */
  assert.ok(iduri(cautaSectiuni("plati")).includes("plati"));
  assert.ok(iduri(cautaSectiuni("plati")).includes("facturare"));
});

test("⚠ Enter deschide cea mai buna potrivire: numele sectiunii bate cuvintele-cheie si lamurirea", () => {
  /* In ordinea paginii, Facturarea vine inaintea Metodelor de plată; dupa nota, „plati” e despre plăți. */
  assert.equal(celeMaiBunePotriviri("plati")[0]?.id, "plati");
  assert.equal(celeMaiBunePotriviri("domeniu")[0]?.id, "domeniu");
  assert.equal(celeMaiBunePotriviri("cookie")[0]?.id, "cookies");
  assert.equal(celeMaiBunePotriviri("zzz")[0], undefined);
  /* Aceleasi sectiuni ca in lista filtrata, doar in alta ordine. */
  assert.deepEqual([...iduri(celeMaiBunePotriviri("plati"))].sort(), [...iduri(cautaSectiuni("plati"))].sort());
});
