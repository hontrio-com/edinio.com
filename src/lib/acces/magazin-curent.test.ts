import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { curentulDinLista, magazinAlesInBrowser, magazineleContului, magazineleInCareLucrez, magazinulContului, magazinulCurentCu } from "./magazin-curent";
import { ORICE_MEMBRU } from "./cerinte";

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
  const r = await magazinulCurentCu(db, CONT, ALES, ORICE_MEMBRU);
  assert.deepEqual(r.data, { id: ALES });
  assert.equal(interogari.length, 1, "o singura citire cand alegerea e buna");
  assert.deepEqual(interogari[0], [
    ["from", "businesses"], ["select", "id"], ["eq", "id", ALES], ["eq", "user_id", CONT], ["maybeSingle"],
  ]);
});

test("⚠⚠ un magazin STRAIN ales in cookie nu gaseste nimic si se cade pe cel mai nou magazin al contului", async () => {
  /*
   * Patru citiri: magazinul ales ca proprietar (nimic); calitatea de membru in el (nimic) si magazinul insusi, citite
   * deodata (magazinul EXISTA, dar e al altcuiva); apoi cel mai nou magazin al contului.
   */
  const { db, interogari } = clientFals([
    { data: null, error: null },
    { data: null, error: null },
    { data: { id: ALES, slug: "al-altcuiva" }, error: null },
    { data: { id: "al-meu" }, error: null },
  ]);
  const r = await magazinulCurentCu(db, CONT, ALES, "comenzi.vede", "id, slug");
  assert.deepEqual(r.data, { id: "al-meu" }, "raspunsul e magazinul contului, nu cel cerut de cookie");
  assert.equal(interogari.length, 4);
  /* ⚠ Si prima citire poarta contul: fara el, un identificator strain ar fi gasit magazinul altcuiva. */
  assert.deepEqual(interogari[0].slice(2, 4), [["eq", "id", ALES], ["eq", "user_id", CONT]]);
  /* ⚠ Calitatea de membru se cere tot cu contul logat: randul altui om din acelasi magazin nu deschide nimic. */
  assert.deepEqual(interogari[1].slice(0, 1), [["from", "membri_magazin"]]);
  assert.deepEqual(interogari[1].slice(2, 4), [["eq", "business_id", ALES], ["eq", "user_id", CONT]]);
  assert.deepEqual(interogari[3], [
    ["from", "businesses"], ["select", "id, slug"], ["eq", "user_id", CONT],
    ["order", "created_at", { ascending: false }], ["limit", 1], ["maybeSingle"],
  ]);
});

test("fara alegere, intrebarea e cea de dinainte: cel mai nou magazin al contului, o singura citire", async () => {
  const { db, interogari } = clientFals([{ data: { id: "singurul" }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, null, ORICE_MEMBRU);
  assert.deepEqual(r.data, { id: "singurul" });
  assert.equal(interogari.length, 1);
  assert.deepEqual(interogari[0], [
    ["from", "businesses"], ["select", "id"], ["eq", "user_id", CONT],
    ["order", "created_at", { ascending: false }], ["limit", 1], ["maybeSingle"],
  ]);
});

test("un cont fara niciun magazin (nici al lui, nici ca membru) primeste `data: null`, fara eroare", async () => {
  const { db, interogari } = clientFals([{ data: null, error: null }, { data: null, error: null }]);
  const r = await magazinulCurentCu(db, CONT, null, ORICE_MEMBRU);
  assert.equal(r.data, null);
  assert.equal(r.error, null);
  /* A doua citire: primul magazin in care omul e membru ACTIV, cerut cu contul lui. */
  assert.deepEqual(interogari[1], [
    ["from", "membri_magazin"], ["select", "business_id"], ["eq", "user_id", CONT], ["eq", "stare", "activ"],
    ["order", "created_at", { ascending: true }], ["limit", 1], ["maybeSingle"],
  ]);
});

// ───────────────────────────── membrii (etapa E7) ─────────────────────────────

const ROL = (permisiuni: string[]) => ({ stare: "activ", rol: { id: "rol-1", cheie: "operator-comenzi", nume: "Operator comenzi", permisiuni, business_id: null } });

test("⚠⚠ un MEMBRU cu permisiunea paginii lucreaza in magazinul ales, desi nu e al lui", async () => {
  const { db, interogari } = clientFals([
    { data: null, error: null },
    { data: ROL(["comenzi.vede"]), error: null },
    { data: { id: ALES, slug: "magazinul-echipei" }, error: null },
  ]);
  const r = await magazinulCurentCu(db, CONT, ALES, "comenzi.vede", "id, slug");
  assert.deepEqual(r.data, { id: ALES, slug: "magazinul-echipei" });
  assert.equal(interogari.length, 3, "proprietar? nu; apoi randul de membru si magazinul, deodata");
  /* Magazinul unui membru se cere doar dupa identificator: filtrul pe cont l-ar ascunde. */
  assert.deepEqual(interogari[2], [["from", "businesses"], ["select", "id, slug"], ["eq", "id", ALES], ["maybeSingle"]]);
});

test("⚠⚠ un membru FARA permisiunea paginii primeste „nimic”, nu alt magazin: cadrul si pagina raman in acelasi magazin", async () => {
  const { db, interogari } = clientFals([
    { data: null, error: null },
    { data: ROL(["produse.vede"]), error: null },
    { data: { id: ALES }, error: null },
    { data: { id: "al-meu" }, error: null },
  ]);
  const r = await magazinulCurentCu(db, CONT, ALES, "comenzi.vede");
  assert.equal(r.data, null);
  assert.equal(r.error, null);
  assert.equal(interogari.length, 3, "nu se mai cauta alt magazin: omul lucreaza in cel ales, doar ca n-are voie la pagina asta");
});

test("⚠ daca baza nu poate spune daca omul e membru, nu e mutat in alt magazin", async () => {
  const { db, interogari } = clientFals([
    { data: null, error: null },
    { data: null, error: { message: "baza a cazut" } },
    { data: { id: ALES }, error: null },
    { data: { id: "al-meu" }, error: null },
  ]);
  const r = await magazinulCurentCu(db, CONT, ALES, ORICE_MEMBRU);
  assert.equal(r.data, null);
  assert.equal(interogari.length, 3);
});

test("⚠⚠ un cont care e DOAR membru, fara alegere in browser, lucreaza in primul magazin in care a fost primit", async () => {
  const { db, interogari } = clientFals([
    { data: null, error: null },                                   // niciun magazin al lui
    { data: { business_id: ALES }, error: null },                  // primul in care e membru activ
    { data: null, error: null },                                   // poarta: proprietar? nu
    { data: ROL(["comenzi.vede"]), error: null },                  // randul lui de membru
    { data: { id: ALES }, error: null },                           // magazinul
  ]);
  const r = await magazinulCurentCu(db, CONT, null, "comenzi.vede");
  assert.deepEqual(r.data, { id: ALES });
  assert.equal(interogari.length, 5);
});

test("magazinele in care LUCREAZA omul: ale lui intai, apoi cele in care e membru, fiecare cu calitatea lui", async () => {
  const rolBun = { id: "r1", cheie: "manager", nume: "Manager", permisiuni: ["comenzi.vede"], business_id: null };
  const rolStrain = { id: "r2", cheie: null, nume: "Al altui magazin", permisiuni: ["comenzi.vede"], business_id: "alt-magazin" };
  const { db, interogari } = clientFals([
    { data: [{ id: "al-meu", slug: "eu" }], error: null },
    { data: [
      { business_id: "m-echipa", created_at: "2026-01-01", rol: rolBun },
      { business_id: "m-rol-strain", created_at: "2026-01-02", rol: rolStrain },
      { business_id: "m-fara-rol", created_at: "2026-01-03", rol: null },
    ], error: null },
    { data: [{ id: "m-echipa", slug: "echipa" }], error: null },
  ]);
  const { magazine, eroare } = await magazineleInCareLucrez(db, CONT, "id, slug");
  assert.equal(eroare, false);
  assert.deepEqual(magazine, [
    { magazin: { id: "al-meu", slug: "eu" }, calitate: { fel: "proprietar" } },
    { magazin: { id: "m-echipa", slug: "echipa" }, calitate: { fel: "membru", rol: { id: "r1", cheie: "manager", nume: "Manager" }, permisiuni: ["comenzi.vede"] } },
  ]);
  /* ⚠ Randurile de membru se cer cu contul logat si doar cele active; un rol al ALTUI magazin nu deschide nimic. */
  assert.deepEqual(interogari[1].slice(0, 1), [["from", "membri_magazin"]]);
  assert.deepEqual(interogari[1].slice(2, 4), [["eq", "user_id", CONT], ["eq", "stare", "activ"]]);
  assert.deepEqual(interogari[2], [["from", "businesses"], ["select", "id, slug"], ["in", "id", ["m-echipa"]]]);
});

test("⚠ o eroare adevarata a bazei la magazinul ales se da mai departe, nu se ascunde sub alt magazin", async () => {
  const eroare = { message: "baza a cazut" };
  const { db, interogari } = clientFals([{ data: null, error: eroare }, { data: { id: "altul" }, error: null }]);
  const r = await magazinulCurentCu(db, CONT, ALES, ORICE_MEMBRU);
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
    "magazineleInCareLucrez: Promise<ListaDeLucru<C>>",
    "curentulDinLista: T | null",
  ]);
});
