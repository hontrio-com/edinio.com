import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { bazaAbonamente, client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import { magazinulNumit } from "./magazin";
import { ORICE_MEMBRU } from "./cerinte";

/*
 * ACTIUNILE SI RUTELE ISI PRIMESC MAGAZINUL DE LA PAGINA (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Magazinul „curent” sta intr-un cookie: spune ce a ales omul ULTIMA oara in browserul lui. O PAGINA il poate citi,
 * fiindca se deseneaza chiar atunci. O actiune de server sau o ruta de API nu: e chemata dintr-o fila deschisa candva,
 * care poate arata alt magazin decat cel ales intre timp in alta fila. Pana la E5, zece fisiere de actiuni (40 de
 * actiuni: categorii, importuri, feeduri de stoc, biblioteca media, Compari, catalogul Facebook, Hontrio) si sase rute
 * isi luau magazinul din cookie, deci cu doua file pe doua magazine ar fi scris in magazinul celalalt, fara eroare.
 */

const RADACINA = process.cwd();

function fisiere(dosar: string, adunate: string[] = []): string[] {
  for (const e of readdirSync(dosar, { withFileTypes: true })) {
    const cale = path.join(dosar, e.name);
    if (e.isDirectory()) fisiere(cale, adunate);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) adunate.push(cale);
  }
  return adunate;
}

const SURSE = fisiere(path.join(RADACINA, "src")).map((cale) => ({
  cale: path.relative(RADACINA, cale).replace(/\\/g, "/"),
  text: readFileSync(cale, "utf8"),
}));

/** Felurile in care se ajunge la magazinul din cookie. */
const CITESTE_COOKIE = /\b(magazinulCurent|magazinulCurentCu|magazinAlesInBrowser|getCachedBusinessWithSettings)\(|\bCOOKIE_MAGAZIN\b/;

const eActiune = (text: string) => /^\s*["']use server["'];?/m.test(text.split("\n").slice(0, 5).join("\n"));
const eRuta = (cale: string) => cale.startsWith("src/app/api/") || /\/route\.ts$/.test(cale);

test("⚠⚠ nicio actiune de server si nicio ruta nu-si ia magazinul din cookie", () => {
  /*
   * Singurele care au voie sa atinga cookie-ul sunt cele care il SCRIU: comutatorul de magazin. Cine adauga aici un
   * fisier trebuie sa poata spune de ce fapta lui nu poate ajunge in magazinul gresit.
   */
  const PERMISE = new Set<string>([
    "src/lib/actions/magazin-curent.actions.ts",
  ]);
  const vinovate = SURSE
    .filter(({ cale, text }) => (eActiune(text) || eRuta(cale)) && CITESTE_COOKIE.test(text) && !PERMISE.has(cale))
    .map(({ cale }) => cale)
    .sort();
  assert.deepEqual(vinovate, [], "actiuni sau rute care isi iau magazinul din cookie");

  /* Proba vede codul: exista actiuni si rute, iar cititorul de cookie e folosit undeva (de pagini). */
  assert.ok(SURSE.filter(({ text }) => eActiune(text)).length > 80, "proba nu mai gaseste fisierele de actiuni");
  assert.ok(SURSE.filter(({ cale }) => eRuta(cale)).length > 150, "proba nu mai gaseste rutele");
  assert.ok(SURSE.filter(({ text }) => /\bmagazinulCurent\(/.test(text)).length > 30, "proba nu mai gaseste paginile care citesc magazinul curent");
});

test("⚠ si ajutatoarele chemate de actiuni: niciun modul din `src/lib` care citeste cookie-ul nu e importat de o actiune sau de o ruta", () => {
  const cititoare = SURSE
    .filter(({ cale, text }) => cale.startsWith("src/lib/") && CITESTE_COOKIE.test(text) && cale !== "src/lib/acces/magazin-curent.ts")
    .map(({ cale }) => cale);
  /* Azi e unul singur, al paginilor de integrari: `getCachedBusinessWithSettings`. */
  assert.deepEqual(cititoare.filter((c) => !eActiune(SURSE.find((s) => s.cale === c)!.text)), ["src/lib/supabase/cached-queries.ts"]);
});

test("⚠ incarcarile de fisiere isi numesc magazinul: ruta il ia din formular, nu din cookie", () => {
  const ruta = readFileSync(path.join(RADACINA, "src/app/api/upload/route.ts"), "utf8");
  assert.match(ruta, /const magazin = formData\.get\("magazin"\);/);
  assert.match(ruta, /if \(typeof magazin === "string" && magazin\) \{\s*await registerMedia\(magazin, \{/);

  const ajutator = readFileSync(path.join(RADACINA, "src/lib/upload.ts"), "utf8");
  assert.match(ajutator, /magazin: string \| null;/, "destinatia unei incarcari isi spune magazinul");
  assert.match(ajutator, /if \(magazin\) formData\.append\("magazin", magazin\);/);

  /* Biblioteca media verifica magazinul primit prin poarta, la fiecare fapta. */
  const media = readFileSync(path.join(RADACINA, "src/lib/actions/media.actions.ts"), "utf8");
  assert.match(media, /async function resolveBusiness\(cerinta: Cerinta, magazinCerut: string\)/);
  assert.match(media, /await magazinulMeuSauNimic\(supabase, user\.id, magazinCerut, cerinta\)/);
  assert.match(media, /export async function registerMedia\(magazinCerut: string, input: RegisterMediaInput\)/);
});

// ───────────────────────────── `magazinulNumit`: pentru ce magazin e cererea? ─────────────────────────────

const U1 = "om-1";
const U2 = "om-2";

async function baza() {
  const b = bazaAbonamente();
  await contNou(b, U1);
  await contNou(b, U2);
  return b;
}

test("magazinul numit si al omului: gasit, cu coloanele cerute", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1, { slug: "unu" });
  const r = await magazinulNumit(client(b), U1, m1, ORICE_MEMBRU, "id, slug");
  assert.deepEqual(r, { fel: "gasit", magazin: { id: m1, slug: "unu" } });
});

test("⚠⚠ magazinul altcuiva, unul care nu exista sau un text oarecare: strain", async () => {
  const b = await baza();
  await magazinNou(b, U1);
  const alLuiU2 = await magazinNou(b, U2);
  for (const numit of [alLuiU2, "00000000-0000-4000-8000-999999999999", "nu-e-un-magazin", `${alLuiU2},user_id.neq.x`, " "]) {
    assert.deepEqual(await magazinulNumit(client(b), U1, numit, ORICE_MEMBRU), { fel: "strain" }, numit);
  }
  /* Un text care nu arata a identificator nici nu ajunge la baza. */
  const citiriInainte = b.jurnal.length;
  await magazinulNumit(client(b), U1, "nu-e-un-magazin", ORICE_MEMBRU);
  assert.equal(b.jurnal.length, citiriInainte);
});

test("⚠ ceva care nu e text (un numar, un obiect, o lista) nu e tratat ca „nenumit”: strain", async () => {
  const b = await baza();
  await magazinNou(b, U1);
  for (const numit of [5, {}, [], true]) {
    assert.deepEqual(await magazinulNumit(client(b), U1, numit, ORICE_MEMBRU), { fel: "strain" }, JSON.stringify(numit));
  }
});

test("⚠⚠ fara nume: contul cu UN magazin lucreaza in el; cel cu mai multe nu primeste unul ghicit", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1);
  for (const numit of [undefined, null, ""]) {
    assert.deepEqual(await magazinulNumit(client(b), U1, numit, ORICE_MEMBRU), { fel: "gasit", magazin: { id: m1 } }, String(numit));
  }

  await magazinNou(b, U1);
  for (const numit of [undefined, null, ""]) {
    assert.deepEqual(await magazinulNumit(client(b), U1, numit, ORICE_MEMBRU), { fel: "nenumit" }, String(numit));
  }
  /* Cu nume, acelasi cont merge: pagina stie ce magazin arata. */
  assert.deepEqual(await magazinulNumit(client(b), U1, m1, ORICE_MEMBRU), { fel: "gasit", magazin: { id: m1 } });
});

test("fara nume si fara niciun magazin: „fara-magazin” (inscrierea plateste pentru unul nou)", async () => {
  const b = await baza();
  assert.deepEqual(await magazinulNumit(client(b), U1, undefined, ORICE_MEMBRU), { fel: "fara-magazin" });
});

test("⚠ baza care nu raspunde e „nu stiu”, nu „nu ai voie” si nu „n-ai magazin”", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1);
  b.cade("businesses", "select");
  assert.deepEqual(await magazinulNumit(client(b), U1, m1, ORICE_MEMBRU), { fel: "eroare" });
  b.cade("businesses", "select");
  assert.deepEqual(await magazinulNumit(client(b), U1, undefined, ORICE_MEMBRU), { fel: "eroare" });
});

test("rutele raspund la fiecare fel: strain 404 sau 400, nenumit 400, eroare 500", () => {
  const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");
  for (const cale of [
    "src/app/api/products/export/route.ts",
    "src/app/api/stripe/portal/route.ts",
    "src/app/api/stripe/retry-payment/route.ts",
    "src/app/api/stripe/checkout/route.ts",
  ]) {
    const text = citeste(cale);
    assert.match(text, /await magazinulNumit\(supabase, user\.id, /, cale);
    assert.match(text, /numit\.fel === "eroare"\) return NextResponse\.json\([^)]*\{ status: 500 \}/, `${cale}: eroarea bazei nu e raportata ca atare`);
    assert.match(text, /numit\.fel === "nenumit"\) return NextResponse\.json\([^)]*\{ status: 400 \}/, `${cale}: un cont cu mai multe magazine primea unul ghicit`);
  }
  for (const cale of ["src/app/api/stripe/connect/create/route.ts", "src/app/api/stripe/connect/disconnect/route.ts"]) {
    const text = citeste(cale);
    assert.match(text, /const numit = await magazinulNumit\(supabase, user\.id, cerut, "integrari\.administreaza"\);\s*if \(numit\.fel !== "gasit"\) return NextResponse\.json\(\{ error: "No business found" \}, \{ status: 400 \}\);/, cale);
  }
});

test("paginile isi trimit magazinul catre rute", () => {
  const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");
  assert.match(citeste("src/components/dashboard/produse/ListaProduse.tsx"), /fetch\(`\/api\/products\/export\?magazin=\$\{encodeURIComponent\(idMagazin\)\}`\)/);
  const facturare = citeste("src/components/dashboard/BillingSection.tsx");
  assert.equal(facturare.split("body: JSON.stringify({ business_id: businessId })").length - 1, 2, "portalul si reluarea platii");
  assert.match(citeste("src/components/dashboard/PaymentPastDueBanner.tsx"), /body: JSON\.stringify\(\{ business_id: businessId \}\)/);
  const stripe = citeste("src/components/dashboard/StripeConnectClient.tsx");
  assert.equal(stripe.split("body: JSON.stringify({ businessId })").length - 1, 2, "conectarea si deconectarea");
});
