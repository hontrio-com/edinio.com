import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { curentulDinLista, magazinAlesInBrowser, magazineleContului, magazinulContului, magazinulCurentCu } from "./magazin-curent";

/*
 * MAGAZINUL CURENT (etapa E2 din docs/magazine-si-roluri/PLAN.md).
 *
 * Ce se pazeste aici:
 *  - magazinul ales in browser se cere MEREU impreuna cu contul logat: cookie-ul alege intre magazinele omului, nu ii
 *    da acces la altele;
 *  - cand alegerea nu e buna (magazin strain, sters, identificator stricat), se cade pe cel mai nou magazin al contului,
 *    adica pe ce arata panoul inainte;
 *  - fara alegere, intrebarea e EXACT cea de dinainte.
 */

type Pas = unknown[];
type Raspuns = { data: unknown; error: unknown };

/**
 * Un client fals. Tine minte fiecare interogare, pas cu pas, si raspunde din `raspunsuri`, in ordinea in care sunt cerute.
 * Lantul e si „de asteptat” (`then`), ca un constructor PostgREST adevarat: o lista se asteapta fara `.single()`.
 */
function clientFals(raspunsuri: Raspuns[]) {
  const interogari: Pas[][] = [];
  let urmatorul = 0;
  const db = {
    from(tabel: string) {
      const pasi: Pas[] = [["from", tabel]];
      interogari.push(pasi);
      const raspunde = () => Promise.resolve(raspunsuri[urmatorul++] ?? { data: null, error: null });
      const lant: Record<string, unknown> = new Proxy({}, {
        get: (_t, metoda: string) => {
          if (metoda === "then") return (bine: (r: Raspuns) => unknown, rau?: (e: unknown) => unknown) => raspunde().then(bine, rau);
          return (...a: unknown[]) => {
            pasi.push([metoda, ...a]);
            return metoda === "single" || metoda === "maybeSingle" ? raspunde() : lant;
          };
        },
      });
      return lant;
    },
  };
  return { db: db as unknown as Parameters<typeof magazinulCurentCu>[0], interogari };
}

const CONT = "cont-logat";
const ALES = "11111111-1111-4111-8111-111111111111";

test("⚠⚠ magazinul ales se cere impreuna cu contul logat; gasit, e raspunsul", async () => {
  const { db, interogari } = clientFals([{ data: { id: ALES }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, ALES);
  assert.deepEqual(r.data, { id: ALES });
  assert.equal(interogari.length, 1, "o singura citire cand alegerea e buna");
  assert.deepEqual(interogari[0], [
    ["from", "businesses"], ["select", "id"], ["eq", "id", ALES], ["eq", "user_id", CONT], ["maybeSingle"],
  ]);
});

test("⚠⚠ un magazin STRAIN ales in cookie nu gaseste nimic si se cade pe cel mai nou magazin al contului", async () => {
  const { db, interogari } = clientFals([{ data: null, error: null }, { data: { id: "al-meu" }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, ALES, "id, slug");
  assert.deepEqual(r.data, { id: "al-meu" }, "raspunsul e magazinul contului, nu cel cerut de cookie");
  assert.equal(interogari.length, 2);
  /* ⚠ Si prima citire poarta contul: fara el, un identificator strain ar fi gasit magazinul altcuiva. */
  assert.deepEqual(interogari[0].slice(2, 4), [["eq", "id", ALES], ["eq", "user_id", CONT]]);
  assert.deepEqual(interogari[1], [
    ["from", "businesses"], ["select", "id, slug"], ["eq", "user_id", CONT],
    ["order", "created_at", { ascending: false }], ["limit", 1], ["maybeSingle"],
  ]);
});

test("fara alegere, intrebarea e cea de dinainte: cel mai nou magazin al contului, o singura citire", async () => {
  const { db, interogari } = clientFals([{ data: { id: "singurul" }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, null);
  assert.deepEqual(r.data, { id: "singurul" });
  assert.equal(interogari.length, 1);
  assert.deepEqual(interogari[0], [
    ["from", "businesses"], ["select", "id"], ["eq", "user_id", CONT],
    ["order", "created_at", { ascending: false }], ["limit", 1], ["maybeSingle"],
  ]);
});

test("un cont fara niciun magazin primeste `data: null`, fara eroare", async () => {
  const { db } = clientFals([{ data: null, error: null }]);
  const r = await magazinulCurentCu(db, CONT, null);
  assert.equal(r.data, null);
  assert.equal(r.error, null);
});

test("⚠ o eroare adevarata a bazei la magazinul ales se da mai departe, nu se ascunde sub alt magazin", async () => {
  const eroare = { message: "baza a cazut" };
  const { db, interogari } = clientFals([{ data: null, error: eroare }, { data: { id: "altul" }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, ALES);
  assert.equal(r.error, eroare);
  assert.equal(interogari.length, 1, "dupa o eroare nu se mai incearca alt magazin: omul ar lucra in magazinul gresit fara sa stie");
});

test("`magazinulContului` nu se uita la niciun cookie: e pentru cine intreaba despre ALT cont (webhook, Admin)", async () => {
  const { db, interogari } = clientFals([{ data: { cui: "RO1" }, error: null }]);
  await magazinulContului(db, "alt-cont", "business_name, cui");
  assert.deepEqual(interogari, [[
    ["from", "businesses"], ["select", "business_name, cui"], ["eq", "user_id", "alt-cont"],
    ["order", "created_at", { ascending: false }], ["limit", 1], ["maybeSingle"],
  ]]);
  const s = readFileSync(path.join(process.cwd(), "src/lib/acces/magazin-curent.ts"), "utf8");
  const corp = s.slice(s.indexOf("export function magazinulContului"), s.indexOf("export function magazineleContului"));
  assert.doesNotMatch(corp, /magazinAlesInBrowser|cookies\(/, "cookie-ul celui care intreaba nu are ce cauta la contul altcuiva");
});

test("`magazineleContului`: toate magazinele contului, cel mai nou primul", async () => {
  const { db, interogari } = clientFals([{ data: [{ id: "b" }, { id: "a" }], error: null }]);
  const r = await magazineleContului(db, CONT, "id");
  assert.deepEqual(r.data, [{ id: "b" }, { id: "a" }]);
  assert.deepEqual(interogari[0], [["from", "businesses"], ["select", "id"], ["eq", "user_id", CONT], ["order", "created_at", { ascending: false }]]);
});

test("`curentulDinLista`: cel ales daca e in lista, altfel primul; nimic dintr-o lista goala", () => {
  const lista = [{ id: "nou" }, { id: "mijloc" }, { id: "vechi" }];
  assert.equal(curentulDinLista(lista, "mijloc")?.id, "mijloc");
  assert.equal(curentulDinLista(lista, null)?.id, "nou", "fara alegere: cel mai nou, ca pana acum");
  assert.equal(curentulDinLista(lista, "strain")?.id, "nou", "un magazin care nu e al contului nu poate fi ales");
  assert.equal(curentulDinLista([], "mijloc"), null);
});

test("in afara unei cereri (cron, proba) nu exista cookie: alegerea e `null`, nu o eroare", async () => {
  assert.equal(await magazinAlesInBrowser(), null);
});

test("⚠ doar un identificator intreg trece drept alegere; orice altceva din cookie e ignorat", () => {
  const s = readFileSync(path.join(process.cwd(), "src/lib/acces/magazin-curent.ts"), "utf8");
  assert.match(s, /return valoare && ARATA_A_ID\.test\(valoare\) \? valoare : null;/);
  const m = /const ARATA_A_ID = (\/.+\/i);/.exec(s);
  assert.ok(m, "nu mai gasesc forma identificatorului");
  const forma = new RegExp(m[1].slice(1, -2), "i");
  assert.ok(forma.test(ALES));
  for (const rau of ["", "1", "de000000-0002-4000-8000", `${ALES}' or '1'='1`, `${ALES},${ALES}`, "../../etc"]) {
    assert.ok(!forma.test(rau), `„${rau}” nu e identificator`);
  }
});

test("⚠⚠ tipurile intoarse sunt scrise de mana (altfel `tsc` ramane fara memorie)", () => {
  const s = readFileSync(path.join(process.cwd(), "src/lib/acces/magazin-curent.ts"), "utf8");
  /* Semnatura tine de la `export function` pana la primul rand care se incheie cu `): <tip> {`. */
  const exportate = [...s.matchAll(/^export (?:async )?function (\w+)[\s\S]*?\): ([^\n{]+) \{$/gm)].map((x) => `${x[1]}: ${x[2]}`);
  assert.deepEqual(exportate, [
    "magazinAlesInBrowser: Promise<string | null>",
    "magazinulCurentCu: Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>>",
    "magazinulCurent: Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>>",
    "magazinulContului: PromiseLike<PostgrestMaybeSingleResponse<RandMagazin<C>>>",
    "magazineleContului: PromiseLike<PostgrestResponse<RandMagazin<C>>>",
    "curentulDinLista: T | null",
  ]);
});
