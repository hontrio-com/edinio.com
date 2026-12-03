import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ultimele30Zile } from "./statistici-formulare";
import { coboaraH1, prepareBlocksForPublic } from "./prepare-blocks";

/*
  Auditul final al paginilor (26.09.2026): regulile gasite atunci, fiecare cu proba ei.
*/

test("statisticile: 30 de zile calendaristice distincte, si peste schimbarea orei din octombrie", () => {
  const zile = ultimele30Zile(Date.parse("2026-10-30T10:00:00Z"));
  assert.equal(zile.length, 30);
  assert.equal(new Set(zile).size, 30, "o zi numarata de doua ori");
  assert.equal(zile[0], "2026-10-01");
  assert.equal(zile[29], "2026-10-30");
  // Seara tarziu in Romania, dimineata in UTC: „azi” e ziua Romaniei.
  assert.equal(ultimele30Zile(Date.parse("2026-09-26T22:30:00Z"))[29], "2026-09-27");
  const src = readFileSync(new URL("./statistici-formulare.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.limit\(5000\)/, "PostgREST taie tacut la 1000");
  assert.match(src, /ultimele30: peZile\.reduce/, "cifra si barele numara aceleasi zile");
});

test("„Titlu mare” dintr-un text nu mai face un al doilea H1 pe pagina publica", () => {
  assert.equal(coboaraH1("<h1>A</h1><h1 class=\"x\">B</h1><h10>"), "<h2 data-h1=\"\">A</h2><h2 data-h1=\"\" class=\"x\">B</h2><h10>");
  const [t] = prepareBlocksForPublic([{ id: "t", type: "text", html: "<h1>Titlu</h1><p>x</p>" }] as never) as never as [{ html: string }];
  assert.ok(!/<h1/i.test(t.html), t.html);
});

test("editorul si pagina aseaza coloanele cu aceeasi functie", () => {
  // Din etapa 5 previzualizarea editorului e chiar pagina (`PaginaVie` -> `BlockRenderer`); arborele
  // numara coloanele cu aceeasi functie, deci arata atatea coloane cate are pagina.
  const pagina = readFileSync(new URL("../../components/pages/blocks/StaticBlocks.tsx", import.meta.url), "utf8");
  assert.match(pagina, /const a = asezareColoane\(block\)/);
  const vie = readFileSync(new URL("../../components/pages/PaginaVie.tsx", import.meta.url), "utf8");
  assert.match(vie, /<BlockRenderer\s+blocks=\{viu\.blocks\}/);
  // Lista blocurilor sta din etapa 9 in `ListaBlocuri` (aceeasi la paginile proprii si la „Conținut liber”).
  const arbore = readFileSync(new URL("../../components/editor-magazin/ListaBlocuri.tsx", import.meta.url), "utf8");
  assert.match(arbore, /asezareColoane\(b\)\.count/);
});

test("adresa schimbata a unei pagini muta si intrarea din meniu; publicarea ii pune sau ii scoate steagul de ciorna", () => {
  const act = readFileSync(new URL("../actions/page.actions.ts", import.meta.url), "utf8");
  // Din 03.12.2026 meniul urmeaza si publicarea, nu doar adresa: intrarea unei ciorne nu se vede in magazin.
  assert.match(act, /const meniuSchimbat = nextSlug !== page\.slug \|\| patch\.is_published !== undefined\s*\? await potrivesteMeniulCuPagina\(supabase, page\.business_id, \{\s*vechi: page\.slug, nou: nextSlug,\s*ciorna: patch\.is_published === undefined \? undefined : !patch\.is_published,/);
  assert.doesNotMatch(act, /export async function potrivesteMeniulCuPagina/, "\"use server\": un export ar fi un capat public");
  // Meniul sta pe toate paginile magazinului: cand s-a schimbat, se reimprospateaza toate.
  assert.match(act, /if \(meniuSchimbat && ctx\.slug\) revalidatePath\(`\/\$\{ctx\.slug\}`, "layout"\);/);
  // O citire cazuta nu rescrie `page_content` (ar fi ramas doar meniul in el).
  const f = act.slice(act.indexOf("async function potrivesteMeniulCuPagina"), act.indexOf("export async function deletePage"));
  assert.match(f, /if \(eroareCitire \|\| !data\) return false;/);
  assert.match(f, /const nouMeniu = meniuDupaPagina\(meniu, p\);\s*if \(nouMeniu === meniu\) return false;/, "fara nimic de schimbat, nu se scrie nimic");
});

test("⚠⚠ steagul de ciorna din meniu il pune serverul, din randurile paginilor, nu ecranul", () => {
  const act = readFileSync(new URL("../actions/page.actions.ts", import.meta.url), "utf8");
  const meniu = act.slice(act.indexOf("export async function updateStoreMenu"), act.indexOf("/* ─── Public form submission"));
  // Ce trimite ecranul trece printr-o mapare care lasa `ciorna` pe dinafara.
  assert.match(meniu, /\.map\(\(i\) => \(\{ id: i\.id, type: i\.type, label: i\.label\.trim\(\), target: i\.target\?\.trim\(\) \|\| undefined \}\)\);/);
  assert.match(meniu, /\.from\("custom_pages"\)\.select\("slug"\)\.eq\("business_id", businessId\)\.eq\("is_published", false\)/);
  assert.match(meniu, /const clean = cuSteagulCiornei\(curate, new Set\(\(ciorne \?\? \[\]\)\.map\(\(p\) => p\.slug\)\)\);/);
  // Fara lista ciornelor nu se salveaza nimic: steaguri gresite ar ascunde pagini publicate.
  assert.match(meniu, /if \(eroareCiorne\) \{[\s\S]*?return \{ error: "Eroare la salvarea meniului\." \};\s*\}\s*const clean =/);
  // La creare: pagina pusa in meniu fara „Publică imediat” intra cu steagul.
  assert.match(act, /adaugaInMeniu\(supabase, input\.businessId, \{ label: title, target: data\.slug, ciorna: input\.publicata !== true \}\)/);
});

test("un formular nu poate trimite de pe o pagina nepublicata sau a altui magazin", () => {
  const act = readFileSync(new URL("../actions/page.actions.ts", import.meta.url), "utf8");
  const f = act.slice(act.indexOf("export async function submitPageForm"), act.indexOf("export async function aboneazaNewsletter"));
  assert.match(f, /\.eq\("id", input\.pageId\)\.eq\("business_id", biz\.id\)\.maybeSingle\(\)/);
  assert.match(f, /if \(!data \|\| !data\.is_published\) return \{ error:/);
});

test("incarcarea de imagini verifica destinatia la rulare si are limita", () => {
  const src = readFileSync(new URL("../actions/upload.actions.ts", import.meta.url), "utf8");
  const f = src.slice(src.indexOf("export async function uploadImage"), src.indexOf("export async function createVideoUpload"));
  assert.match(f, /GALETI as readonly string\[\]\)\.includes\(bucket\)/);
  assert.match(f, /rateLimit\(`imagine:\$\{user\.id\}`/);
  assert.match(f, /consumaLimita\(`imagine:\$\{user\.id\}`/);
});
