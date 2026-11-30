import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import type { BazaInMemorie } from "@/lib/probe/baza-in-memorie";
import { bazaAbonamente, client, contNou, magazinNou } from "@/lib/abonament/baza-de-proba";
import { poateAdaugaMagazine } from "@/lib/magazine-multiple/comutator-functie";
import { magazinulDeTinutMinte, noteazaFolosirea } from "./alegere";

/*
 * ALEGEREA MAGAZINULUI (etapa E5 din docs/magazine-si-roluri/PLAN.md): ce se tine minte cand omul trece dintr-un
 * magazin in altul, si pe ce magazin se asaza un browser care n-are inca o alegere.
 */

const RADACINA = process.cwd();
const U1 = "om-1";
const U2 = "om-2";
const ZIUA = (n: number) => new Date(Date.UTC(2026, 10, n, 9, 0, 0));

async function baza(): Promise<BazaInMemorie> {
  const b = bazaAbonamente();
  /* `stare_membru`: un rand pe (om, magazin). */
  b.tabel("stare_membru", {
    implicite: () => ({ comenzi_vazute_la: null, folosit_la: null }),
    unice: [{ nume: "stare_membru_pkey", coloane: ["user_id", "business_id"] }],
  });
  await contNou(b, U1);
  await contNou(b, U2);
  return b;
}

test("trecerea intr-un magazin se tine minte pe (om, magazin), fara sa strice „comenzi vazute”", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1);
  await b.from("stare_membru").insert({ user_id: U1, business_id: m1, comenzi_vazute_la: "2026-11-01T00:00:00.000Z" });

  assert.equal(await noteazaFolosirea(client(b), U1, m1, ZIUA(20)), true);
  assert.deepEqual(b.randuri("stare_membru"), [
    { comenzi_vazute_la: "2026-11-01T00:00:00.000Z", folosit_la: ZIUA(20).toISOString(), user_id: U1, business_id: m1 },
  ], "randul existent isi pastreaza semnul de comenzi vazute");

  /* Un magazin in care n-a mai lucrat: rand nou. */
  const m2 = await magazinNou(b, U1);
  await noteazaFolosirea(client(b), U1, m2, ZIUA(21));
  assert.equal(b.randuri("stare_membru").length, 2);
});

test("o scriere cazuta se spune, nu se arunca: trecerea in magazin nu atarna de tinerea de minte", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1);
  b.cade("stare_membru", "upsert");
  assert.equal(await noteazaFolosirea(client(b), U1, m1, ZIUA(20)), false);
});

test("⚠⚠ un browser fara alegere se asaza pe magazinul folosit ULTIMA oara, nu pe cel mai nou creat", async () => {
  const b = await baza();
  const vechi = await magazinNou(b, U1);
  const nou = await magazinNou(b, U1);
  await noteazaFolosirea(client(b), U1, nou, ZIUA(10));
  await noteazaFolosirea(client(b), U1, vechi, ZIUA(20));

  /* Pe ecran e cel mai nou (asa cade panoul fara cookie); de tinut minte e cel in care a lucrat ultima oara. */
  assert.equal(await magazinulDeTinutMinte(client(b), U1, nou), vechi);
});

test("fara nicio folosire tinuta minte: magazinul aratat pe ecran, daca e al omului", async () => {
  const b = await baza();
  const m1 = await magazinNou(b, U1);
  await magazinNou(b, U1);
  assert.equal(await magazinulDeTinutMinte(client(b), U1, m1), m1);
  /* Un rand care doar tine „comenzi vazute” (fara folosire) nu hotaraste nimic. */
  const m3 = await magazinNou(b, U1);
  await b.from("stare_membru").insert({ user_id: U1, business_id: m3, comenzi_vazute_la: "2026-11-01T00:00:00.000Z" });
  assert.equal(await magazinulDeTinutMinte(client(b), U1, m1), m1);
});

test("⚠⚠ un magazin care nu mai e al omului (sters sau dat altcuiva) nu se tine minte: se trece la urmatorul folosit", async () => {
  const b = await baza();
  const ramas = await magazinNou(b, U1);
  const dat = await magazinNou(b, U1);
  const sters = await magazinNou(b, U1);
  await noteazaFolosirea(client(b), U1, ramas, ZIUA(5));
  await noteazaFolosirea(client(b), U1, dat, ZIUA(10));
  await noteazaFolosirea(client(b), U1, sters, ZIUA(20));

  /* Cel mai recent e sters; al doilea a trecut la alt om. */
  b.sterge("businesses", (r) => r.id === sters);
  b.schimba("businesses", (r) => r.id === dat, { user_id: U2 });

  assert.equal(await magazinulDeTinutMinte(client(b), U1, ramas), ramas);
  assert.equal(await magazinulDeTinutMinte(client(b), U1, dat), ramas, "nici magazinul aratat nu trece daca nu mai e al lui");
});

test("⚠ magazinul altcuiva, dat drept „cel de pe ecran”, nu se tine minte", async () => {
  const b = await baza();
  const alLuiU2 = await magazinNou(b, U2);
  assert.equal(await magazinulDeTinutMinte(client(b), U1, alLuiU2), null);
  assert.equal(await magazinulDeTinutMinte(client(b), U1, null), null);
  assert.equal(await magazinulDeTinutMinte(client(b), U1, "nu-e-un-magazin"), null);
});

test("folosirile altui om nu se amesteca: fiecare isi are ultimul magazin", async () => {
  const b = await baza();
  const a1 = await magazinNou(b, U1);
  const a2 = await magazinNou(b, U1);
  const b1 = await magazinNou(b, U2);
  await noteazaFolosirea(client(b), U1, a1, ZIUA(10));
  await noteazaFolosirea(client(b), U2, b1, ZIUA(25));
  assert.equal(await magazinulDeTinutMinte(client(b), U1, a2), a1);
  assert.equal(await magazinulDeTinutMinte(client(b), U2, b1), b1);
});

// ───────────────────────────── comutatorul de functie „Adauga un magazin” ─────────────────────────────

test("„Adauga un magazin”: lipsa sau goala = nimeni; `toti` = toata lumea; altfel doar conturile numite", () => {
  const eu = "de000000-0001-4000-8000-000000000001";
  const altul = "de000000-0001-4000-8000-000000000004";
  for (const stins of [undefined, "", "   ", ",", " , "]) assert.equal(poateAdaugaMagazine(eu, stins), false, JSON.stringify(stins));
  for (const pornit of ["toti", "TOTI", " toti "]) assert.equal(poateAdaugaMagazine(altul, pornit), true, pornit);

  assert.equal(poateAdaugaMagazine(eu, eu), true);
  assert.equal(poateAdaugaMagazine(altul, eu), false);
  assert.equal(poateAdaugaMagazine(altul, `${eu}, ${altul}`), true);
  assert.equal(poateAdaugaMagazine(eu.toUpperCase(), ` ${eu} ,`), true, "fara sa conteze literele mari si spatiile");
  /* O bucata de identificator nu e un identificator. */
  assert.equal(poateAdaugaMagazine("de000000", eu), false);
  /* „toti” e un cuvant intreg, nu o bucata dintr-o lista. */
  assert.equal(poateAdaugaMagazine(altul, `toti,${eu}`), false);
});

// ───────────────────────────── actiunile comutatorului de magazin ─────────────────────────────

test("⚠⚠ cookie-ul magazinului ales se scrie doar dupa poarta, si JavaScript nu il poate citi", () => {
  const actiuni = readFileSync(path.join(RADACINA, "src/lib/actions/magazin-curent.actions.ts"), "utf8");
  const alegere = actiuni.slice(actiuni.indexOf("export async function alegeMagazinul("), actiuni.indexOf("export async function magazinulAcestuiBrowser("));
  const poarta = alegere.indexOf("await magazinulMeuSauNimic(supabase, user.id, magazinCerut, ORICE_MEMBRU)");
  const scriere = alegere.indexOf("await scrieAlegerea(magazin.id)");
  assert.ok(poarta > 0 && scriere > poarta, "magazinul cerut se verifica INAINTE de scrierea cookie-ului");
  assert.match(alegere, /if \(!magazin\) return \{ error: "Magazinul nu a fost găsit\." \};/, "un magazin strain nu se alege");
  /* In cookie ajunge identificatorul VERIFICAT, nu textul primit. */
  assert.doesNotMatch(alegere, /scrieAlegerea\(magazinCerut\)/);
  /* Un administrator care lucreaza in contul altcuiva nu-i schimba „ultimul magazin folosit”. */
  assert.match(alegere, /if \(!\(await esteImpersonare\(\)\)\) \{[\s\S]{0,200}await noteazaFolosirea\(createAdminClient\(\), user\.id, magazin\.id, new Date\(\)\);/);

  /* Un singur loc scrie cookie-ul, cu optiunile din `magazin-curent`. */
  assert.equal(actiuni.split(".set(COOKIE_MAGAZIN").length - 1, 1);
  assert.match(actiuni, /\(await cookies\(\)\)\.set\(COOKIE_MAGAZIN, magazin, OPTIUNI_COOKIE_MAGAZIN\);/);
  const optiuni = readFileSync(path.join(RADACINA, "src/lib/acces/magazin-curent.ts"), "utf8");
  const bloc = optiuni.slice(optiuni.indexOf("export const OPTIUNI_COOKIE_MAGAZIN"));
  assert.match(bloc, /httpOnly: true,\s*sameSite: "lax" as const,\s*secure: process\.env\.NODE_ENV === "production",\s*path: "\/",\s*maxAge: 60 \* 60 \* 24 \* 365,/);

  /* Tinerea de minte trece si ea prin poarta (`magazinulDeTinutMinte`), nu scrie magazinul primit de la pagina. */
  const tinere = actiuni.slice(actiuni.indexOf("export async function tineMinteMagazinul("));
  assert.match(tinere, /const magazin = await magazinulDeTinutMinte\(supabase, user\.id, magazinAfisat\);\s*if \(!magazin\) return \{ magazin: null \};\s*await scrieAlegerea\(magazin\);/);
});

test("⚠ nimeni altcineva din cod nu scrie cookie-ul magazinului ales", () => {
  const vinovate: string[] = [];
  const cauta = (dosar: string) => {
    for (const e of readdirSync(dosar, { withFileTypes: true })) {
      const cale = path.join(dosar, e.name);
      if (e.isDirectory()) cauta(cale);
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) {
        const text = readFileSync(cale, "utf8");
        const relativ = path.relative(RADACINA, cale).replace(/\\/g, "/");
        if (relativ === "src/lib/actions/magazin-curent.actions.ts") continue;
        /* O scriere a cookie-ului: `.set(COOKIE_MAGAZIN`, `.set("edinio_magazin"` sau un `document.cookie` cu numele lui. */
        if (/\.set\(\s*(COOKIE_MAGAZIN|["']edinio_magazin["'])/.test(text) || /document\.cookie[^\n]*edinio_magazin/.test(text)) vinovate.push(relativ);
      }
    }
  };
  cauta(path.join(RADACINA, "src"));
  assert.deepEqual(vinovate, []);
});
