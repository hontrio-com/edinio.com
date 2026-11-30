import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { BARA_DE_JOS, DE_ADAUGAT, INLOCUIESTE_BARA_DE_JOS, baraDeJosPentru, deAdaugatPentru } from "../../lib/navigatie-panou";

/**
 * Bara de jos de pe telefon, forma din 25.11.2026: plutitoare, cu butonul rotund „Adaugă” in mijloc.
 *
 * ⚠ CE APARA PROBELE ASTEA. Bara e legata de alte cinci locuri care nu stiu unele de altele: butonul „Adaugă”
 * din bara de sus (aceeasi lista), locul lasat sub pagina, cele doua bare lipite jos care ii iau locul, mesajele
 * scurte si desenul cocoasei. Fiecare se poate strica singur fara ca bara sa arate altfel in fisierul ei:
 * o bara de selectie care nu mai poarta clasa lasa din nou „putin din Bottom bar” la vedere (plangerea
 * proprietarului din 24.11.2026), iar un numar schimbat din ochi in desen rupe racordarea cocoasei.
 */

const RADACINA = process.cwd();
const sursa = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8").replace(/\r\n/g, "\n");

const BARA = sursa("src/components/dashboard/BottomNav.tsx");

test("ordinea ceruta de proprietar (20.09.2026) ramane: Acasa, Comenzi, Produse, Statistici", () => {
  assert.deepEqual(BARA_DE_JOS.map((i) => i.href), ["/dashboard", "/dashboard/orders", "/dashboard/products", "/dashboard/analytics"]);
  /* Texte de panou: cu diacritice. */
  assert.deepEqual(BARA_DE_JOS.map((i) => i.label), ["Acasă", "Comenzi", "Produse", "Statistici"]);
  /* Doua in stanga butonului rotund, doua in dreapta, in ordinea listei. */
  /* Forma cu buton rotund (a proprietarului) e a doua intoarcere a componentei: bara dreapta, a rolurilor inguste, e prima. */
  const cuButonRotund = BARA.slice(BARA.lastIndexOf("  return (\n    <>\n      <nav"));
  const ordine = [...cuButonRotund.matchAll(/<Fila intrare=\{bara\[(\d)\]\} deschisa=\{deschisa === (\d)\} \/>|aria-haspopup="dialog"/g)]
    .map((m) => (m[1] === undefined ? "adauga" : m[1] === m[2] ? m[1] : "nepotrivit"));
  assert.deepEqual(ordine, ["0", "1", "adauga", "2", "3"]);
  /* Pentru proprietar, `bara` e chiar lista aleasa de el. */
  assert.equal(baraDeJosPentru({ fel: "proprietar" }), BARA_DE_JOS);
  assert.equal(baraDeJosPentru(null), BARA_DE_JOS);
});

test("⚠ „Adaugă” e o singura lista, pentru butonul de sus si pentru cel de jos", () => {
  const sus = sursa("src/components/dashboard/ButonAdauga.tsx");
  /* Amandoua iau lista din acelasi loc, trecuta prin rolul omului (`deAdaugatPentru`). */
  assert.match(sus, /import \{ deAdaugatPentru \} from "@\/lib\/navigatie-panou";/);
  assert.doesNotMatch(sus, /href:\s*"\/dashboard/, "butonul de sus si-a facut din nou lista lui");
  assert.match(sus, /const deAdaugat = deAdaugatPentru\(useCalitate\(\)\);\s*if \(deAdaugat\.length === 0\) return null;/);
  assert.match(sus, /\{deAdaugat\.map\(/);
  assert.match(BARA, /const deAdaugat = deAdaugatPentru\(calitate\);/);
  assert.equal((BARA.match(/\{deAdaugat\.map\(/g) ?? []).length, 1, "foaia „Adaugă” e una singura, pentru amandoua formele barei");
  assert.equal(deAdaugatPentru({ fel: "proprietar" }).length, 3);
  assert.equal(deAdaugatPentru(null), DE_ADAUGAT);
  /* Cele trei cerute de proprietar: produs, discount, oferta. */
  assert.deepEqual(DE_ADAUGAT.map((a) => a.titlu), ["Produs", "Discount", "Ofertă"]);
});

test("⚠ fiecare lucru de adaugat duce la o pagina care exista", () => {
  for (const { href, titlu } of DE_ADAUGAT) {
    const [cale] = href.split("?");
    assert.match(cale, /^\/dashboard\//, `${titlu}: nu duce in panou`);
    const pagina = path.join(RADACINA, "src/app/(dashboard)", cale, "page.tsx");
    assert.ok(existsSync(pagina), `${titlu}: pagina ${cale} nu exista`);
  }
  /* Discountul n-are pagina de formular: `?nou=1` il deschide din lista, la prima randare. */
  assert.equal(DE_ADAUGAT.find((a) => a.titlu === "Discount")?.href, "/dashboard/discounts?nou=1");
  assert.match(sursa("src/components/dashboard/DiscountsClient.tsx"), /useState\(\(\) => parametri\.get\("nou"\) !== null\)/);
});

test("⚠ niciodata doua butoane „Adaugă” pe acelasi ecran, si niciodata niciunul", () => {
  /* Bara de jos se vede sub `lg`; butonul de sus, de la `lg` in sus. */
  assert.match(BARA, /className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-3 lg:hidden /);
  const sus = sursa("src/components/dashboard/ButonAdauga.tsx");
  const clase = /<DropdownMenuTrigger aria-label="Adaugă" className="([^"]+)"/.exec(sus)?.[1].split(" ") ?? [];
  assert.ok(clase.includes("hidden") && clase.includes("lg:inline-flex"), "butonul de sus nu se mai ascunde pe telefon");
  assert.equal(clase.includes("inline-flex"), false, "butonul de sus se vede si pe telefon, langa cel din bara de jos");
});

test("⚠⚠ o singura bara jos: bara care ii ia locul o ascunde pe cea de navigare", () => {
  /* Clasa e scrisa literal in bara de navigare (Tailwind nu vede o clasa lipita din bucati) si e aceeasi cu constanta. */
  assert.equal(INLOCUIESTE_BARA_DE_JOS, "inlocuieste-bara-de-jos");
  assert.ok(BARA.includes(`[body:has(.${INLOCUIESTE_BARA_DE_JOS})_&]:hidden`), "bara de navigare nu se mai ascunde cand alta bara ii ia locul");

  /* Selectia de comenzi, pe telefon. */
  const selectie = sursa("src/components/dashboard/comenzi/comune.tsx");
  assert.match(selectie, /className=\{cn\("fixed inset-x-0 bottom-0 z-40 bg-foreground text-background lg:hidden", INLOCUIESTE_BARA_DE_JOS\)\}/);

  /* Pasul urmator al unei comenzi: lipit de marginea de jos, nu la 64 de puncte deasupra ei, cum statea peste bara veche. */
  const comanda = sursa("src/components/dashboard/OrderDetailClient.tsx");
  assert.match(comanda, /<div className=\{cn\("fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background px-4 pt-3 pb-\[calc\(0\.75rem\+env\(safe-area-inset-bottom\)\)\] lg:hidden", INLOCUIESTE_BARA_DE_JOS\)\}>/);
  assert.equal(comanda.includes("bottom-16"), false, "o bara din pagina comenzii sta din nou deasupra barei de navigare");

  /* Formularul de produs isi are bara lui de salvare: acolo bara de navigare nu se deseneaza deloc. */
  assert.match(BARA, /pathname === "\/dashboard\/products\/new" \|\|\s+\/\^\\\/dashboard\\\/products\\\/\[\^\/\]\+\\\/edit\$\/\.test\(pathname\);\s+if \(eFormularDeProdus\) return null;/);
});

test("locul de sub pagina si mesajele scurte tin cont de bara plutitoare", () => {
  /* 104 de puncte plus zona sigura: bara (64) la 10 de margine, cu butonul care iese 22 deasupra ei. */
  assert.match(sursa("src/components/dashboard/CadruPanou.tsx"), /<main className="min-h-screen pb-\[calc\(6\.5rem\+env\(safe-area-inset-bottom\)\)\] lg:pb-0">/);
  /* Zona sigura a telefonului: bara sta deasupra liniei de acasa. */
  assert.ok(BARA.includes('style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}'));
  /* Mesajele apar deasupra barei, numai in panou. */
  assert.ok(sursa("src/app/(dashboard)/layout.tsx").includes("<NotificariToast pesteBaraDeJos />"));
  const mesaje = sursa("src/components/ui/NotificariToast.tsx");
  assert.ok(mesaje.includes('mobileOffset={pesteBaraDeJos ? { bottom: "calc(6.75rem + env(safe-area-inset-bottom))" } : undefined}'));
  for (const alt of ["src/app/(admin)/layout.tsx", "src/app/(auth)/layout.tsx", "src/app/(onboarding)/layout.tsx"]) {
    assert.equal(sursa(alt).includes("pesteBaraDeJos"), false, `${alt}: n-are bara de jos, deci nici mesaje ridicate`);
  }
});

test("⚠ cocoasa e socotita, nu potrivita din ochi: racordarile sunt tangente la bara si la cerc", () => {
  const drum = /const COCOASA = "([^"]+)";/.exec(BARA)?.[1] ?? "";
  const m = /^M0 ([\d.]+)H([\d.]+)A([\d.]+) \3 0 0 0 ([\d.]+) ([\d.]+)A([\d.]+) \6 0 0 1 ([\d.]+) \5A\3 \3 0 0 0 ([\d.]+) \1H([\d.]+)V([\d.]+)H0Z$/.exec(drum);
  assert.ok(m, `desenul cocoasei nu mai are forma asteptata: ${drum}`);
  const [margine, xRacord, rRacord, xTangenta, yTangenta, rCocoasa, xTangentaDr, xRacordDr, latime, inaltime] = m.slice(1).map(Number);
  const aproape = (a: number, b: number, ce: string) => assert.ok(Math.abs(a - b) < 0.06, `${ce}: ${a.toFixed(2)} fata de ${b.toFixed(2)}`);

  /* Simetric fata de mijloc. */
  aproape(xTangenta + xTangentaDr, latime, "punctele de tangenta nu sunt simetrice");
  aproape(xRacord + xRacordDr, latime, "racordarile nu sunt simetrice");
  /* Butonul rotund: 56 de puncte, cu centrul la 6 sub marginea barei; cocoasa il inconjoara la 6 puncte. */
  const centru = { x: latime / 2, y: margine + 6 };
  assert.equal(rCocoasa, 56 / 2 + 6);
  /* Racordarea: cerc deasupra marginii, tangent la ea in (xRacord, margine). */
  const racord = { x: xRacord, y: margine - rRacord };
  /* Punctul comun e pe amandoua cercurile... */
  aproape(Math.hypot(xTangenta - centru.x, yTangenta - centru.y), rCocoasa, "punctul de tangenta nu e pe cocoasa");
  aproape(Math.hypot(xTangenta - racord.x, yTangenta - racord.y), rRacord, "punctul de tangenta nu e pe racordare");
  /* ...iar cercurile se ating intr-un singur punct: distanta dintre centre e suma razelor. */
  aproape(Math.hypot(centru.x - racord.x, centru.y - racord.y), rCocoasa + rRacord, "racordarea nu e tangenta la cocoasa");
  /* Varful cocoasei atinge marginea de sus a desenului. */
  aproape(centru.y - rCocoasa, 0, "cocoasa e taiata sau nu ajunge sus");

  /* Desenul si bara se potrivesc: 28 deasupra marginii (`pt-7`, `mt-7`), 64 bara (`h-16`), butonul la 22 deasupra (`-top-[22px]`). */
  assert.equal(margine, 28);
  assert.equal(inaltime, 28 + 64);
  assert.ok(BARA.includes(`<svg width="${latime}" height="${inaltime}" viewBox="0 0 ${latime} ${inaltime}"`));
  assert.ok(BARA.includes('className="relative mx-auto max-w-md pt-7"'));
  assert.equal(BARA.split('className="mt-7 flex-1 rounded-').length - 1, 2, "cele doua bucati din laturi nu mai incep la marginea barei");
  assert.ok(BARA.includes('className="pointer-events-auto relative grid h-16 grid-cols-5"'));
  assert.ok(BARA.includes('"absolute -top-[22px] left-1/2 grid h-14 w-14 -translate-x-1/2 place-items-center rounded-full bg-primary text-primary-foreground"'));
});

test("bara se foloseste si fara ochi, si fara miscare", () => {
  assert.ok(BARA.includes('aria-label="Navigare principală"'));
  assert.ok(BARA.includes('aria-current={deschisa ? "page" : undefined}'), "fila deschisa nu mai e anuntata");
  /* Butonul rotund deschide o fereastra si spune daca e deschisa; cuvantul de sub el ii e numele. */
  assert.match(BARA, /aria-haspopup="dialog"\s+aria-expanded=\{adaugaDeschis\}/);
  assert.ok(BARA.includes('<span className="text-[11px] leading-3 font-medium tracking-[0.01em]">Adaugă</span>'));
  assert.ok(BARA.includes('aria-label="Închide"'));
  /* Pastila care aluneca si apasarile nu se misca pentru cine a cerut fara miscare. */
  assert.ok((BARA.match(/motion-reduce:transition-none/g) ?? []).length >= 3);
  /* Suprafata plina, nu sticla: fondurile translucide au fost respinse de proprietar (15.11.2026). */
  assert.equal(/backdrop-blur|bg-background\/\d|bg-card\/\d/.test(BARA), false, "bara e din nou translucida");
});
