import test from "node:test";
import assert from "node:assert/strict";
import { randDeJurnal, ruleazaImpreuna, type Membru } from "./impreuna";

/*
 * ═════════════════════════════════════════════════════════════════════════════
 * TRECERI DE CRON PORNITE DEODATA                                  (01.12.2026)
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Trei sincronizari de marketplace lucrau fiecare ~20 de secunde pe minut, in trei functii, si se platea suma lor.
 * Pornite deodata, se plateste cea mai lunga. Regula care trebuie sa tina: pornesc TOATE in acelasi moment, iar una
 * stricata nu le lasa pe celelalte fara rularea lor.
 */

function amanat<T>() {
  let rezolva!: (v: T) => void;
  let respinge!: (e: unknown) => void;
  const promisiune = new Promise<T>((a, b) => { rezolva = a; respinge = b; });
  return { promisiune, rezolva, respinge };
}

const bun = (corp: unknown = { ok: true }) => Response.json(corp);

test("⚠ toate pornesc inainte ca vreuna sa se termine: deodata, nu pe rand", async () => {
  const pornite: string[] = [];
  const a = amanat<Response>(), b = amanat<Response>(), c = amanat<Response>();
  const membri: Membru[] = [
    { nume: "a", ruleaza: () => { pornite.push("a"); return a.promisiune; } },
    { nume: "b", ruleaza: () => { pornite.push("b"); return b.promisiune; } },
    { nume: "c", ruleaza: () => { pornite.push("c"); return c.promisiune; } },
  ];

  const rularea = ruleazaImpreuna(membri);
  /* Nicio trecere nu a raspuns inca, si totusi toate trei sunt pornite. Pe rand, aici ar fi fost doar „a”. */
  assert.deepEqual(pornite, ["a", "b", "c"]);

  /* Se termina in ordine INVERSA; rezultatele raman in ordinea membrilor. */
  c.rezolva(bun({ cine: "c" }));
  b.rezolva(bun({ cine: "b" }));
  a.rezolva(bun({ cine: "a" }));
  const { toateBine, rezultate } = await rularea;

  assert.equal(toateBine, true);
  assert.deepEqual(rezultate.map((r) => r.nume), ["a", "b", "c"]);
  assert.deepEqual(rezultate.map((r) => r.stare), [200, 200, 200]);
  assert.deepEqual(rezultate.map((r) => r.raspuns), [{ cine: "a" }, { cine: "b" }, { cine: "c" }]);
});

test("⚠ o trecere care arunca nu le opreste pe celelalte, nici cand arunca pe loc", async () => {
  const terminate: string[] = [];
  const { toateBine, rezultate } = await ruleazaImpreuna([
    { nume: "pe-loc", ruleaza: () => { throw new Error("stricata inainte de primul await"); } },
    { nume: "mai-tarziu", ruleaza: async () => { await Promise.resolve(); throw new Error("stricata pe drum"); } },
    { nume: "buna", ruleaza: async () => { await Promise.resolve(); terminate.push("buna"); return bun({ processed: 3 }); } },
    { nume: "fara-eroare-cu-mesaj", ruleaza: () => Promise.reject("un text, nu o eroare") },
  ]);

  assert.equal(toateBine, false);
  assert.deepEqual(terminate, ["buna"], "trecerea buna nu a mai ajuns la capat");
  assert.deepEqual(rezultate.map((r) => r.stare), ["aruncat", "aruncat", 200, "aruncat"]);
  assert.equal(rezultate[0].eroare, "stricata inainte de primul await");
  assert.equal(rezultate[1].eroare, "stricata pe drum");
  assert.equal(rezultate[3].eroare, "un text, nu o eroare");
  assert.deepEqual(rezultate[2].raspuns, { processed: 3 });
});

test("un raspuns cu eroare (500, 401) se vede in rezultat si strica „toate bine”, fara sa arunce", async () => {
  const cu = async (stare: number) =>
    ruleazaImpreuna([
      { nume: "buna", ruleaza: () => bun() },
      { nume: "cu-eroare", ruleaza: () => Response.json({ error: "x" }, { status: stare }) },
    ]);

  for (const stare of [400, 401, 500, 504]) {
    const { toateBine, rezultate } = await cu(stare);
    assert.equal(toateBine, false, `codul ${stare} a trecut drept reusita`);
    assert.deepEqual(rezultate.map((r) => r.stare), [200, stare]);
    assert.deepEqual(rezultate[1].raspuns, { error: "x" });
  }
  /* Un 3xx nu e o cadere a trecerii. */
  const { toateBine } = await ruleazaImpreuna([{ nume: "mutata", ruleaza: () => new Response(null, { status: 304 }) }]);
  assert.equal(toateBine, true);
});

test("un raspuns care nu e JSON nu strica nimic: ramane fara corp in rezultat", async () => {
  const { toateBine, rezultate } = await ruleazaImpreuna([
    { nume: "text", ruleaza: () => new Response("nu e json", { status: 200 }) },
    { nume: "gol", ruleaza: () => new Response(null, { status: 204 }) },
  ]);
  assert.equal(toateBine, true);
  assert.equal("raspuns" in rezultate[0], false);
  assert.equal("raspuns" in rezultate[1], false);
});

test("⚠ corpul raspunsului unei treceri ramane citibil dupa: aici se citeste o COPIE", async () => {
  const raspuns = bun({ ok: true, processed: 7 });
  await ruleazaImpreuna([{ nume: "una", ruleaza: () => raspuns }]);
  assert.equal(raspuns.bodyUsed, false);
  assert.deepEqual(await raspuns.json(), { ok: true, processed: 7 });
});

test("durata fiecarei treceri se masoara pe trecerea ei, nu pe toata rularea", async () => {
  /* Un ceas pe care il misca proba: 0 la pornire, apoi 19, 22 si 24 de secunde la cele trei terminari. */
  let ceas = 0;
  const a = amanat<Response>(), b = amanat<Response>(), c = amanat<Response>();
  const rularea = ruleazaImpreuna(
    [
      { nume: "scurta", ruleaza: () => a.promisiune },
      { nume: "mijlocie", ruleaza: () => b.promisiune },
      { nume: "lunga", ruleaza: () => c.promisiune },
    ],
    () => ceas,
  );
  const trece = async (pana: number, cine: { rezolva: (r: Response) => void }) => {
    ceas = pana;
    cine.rezolva(bun());
    /* Lasa trecerea terminata sa-si citeasca ceasul inainte de a-l misca din nou. */
    await new Promise((gata) => setImmediate(gata));
  };
  await trece(19_000, a);
  await trece(22_000, b);
  await trece(24_000, c);
  const { rezultate } = await rularea;
  assert.deepEqual(rezultate.map((r) => r.ms), [19_000, 22_000, 24_000]);
});

test("fara niciun membru: nimic de rulat, nimic stricat", async () => {
  assert.deepEqual(await ruleazaImpreuna([]), { toateBine: true, rezultate: [] });
});

test("randul de jurnal: nume=cod/durata, in ordinea membrilor", () => {
  assert.equal(
    randDeJurnal([
      { nume: "emag-sync", stare: 200, ms: 24_100 },
      { nume: "gmc-sync", stare: "aruncat", ms: 12, eroare: "x" },
      { nume: "trendyol-sync", stare: 500, ms: 19_300 },
    ]),
    "emag-sync=200/24100ms gmc-sync=aruncat/12ms trendyol-sync=500/19300ms",
  );
});
