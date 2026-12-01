import test from "node:test";
import assert from "node:assert/strict";

import { client } from "@/lib/abonament/baza-de-proba";
import { scenaEchipei, type Scena } from "./baza-de-proba";
import { dateleEchipei } from "./date";

/*
 * CE ARATA SETARI > ECHIPA > MEMBRI (etapa E8 din docs/magazine-si-roluri/PLAN.md), pe o baza in memorie.
 *
 * ⚠ Ordinea oamenilor. Vazut in browser, la proba cap-coada din 01.12.2026: dupa ce proprietarul a schimbat rolul unui
 * om si l-a pus la loc, omul a sarit la coada listei; la fel cel suspendat. Lista se cerea ordonata doar dupa clipa
 * intrarii in echipa, iar oamenii adusi deodata au aceeasi clipa: baza ii intorcea cum ii avea la indemana, adica
 * altfel dupa fiecare scriere. Ordinea se hotaraste acum in cod, cu un al doilea criteriu.
 */

const ACUM = new Date("2026-12-01T10:00:00.000Z");

async function oamenii(s: Scena): Promise<string[]> {
  const date = await dateleEchipei(client(s.baza), { id: s.magazin, user_id: s.proprietar }, "ultra", { fel: "proprietar" }, s.proprietar, {
    adrese: s.adrese, acum: ACUM,
  });
  assert.ok(date, "echipa s-a citit");
  return date.membri.map((m) => m.userId);
}

/** Scoate randul unui om si il pune la loc: in tabel ajunge ULTIMUL, cum ajunge un rand rescris intr-o baza adevarata. */
async function rescrieRandul(s: Scena, contId: string): Promise<void> {
  const rand = s.baza.randuri("membri_magazin").find((m) => m.business_id === s.magazin && m.user_id === contId);
  assert.ok(rand, "omul e in echipa scenei");
  const copie = { ...rand };
  s.baza.sterge("membri_magazin", (m) => m.business_id === s.magazin && m.user_id === contId);
  await s.baza.from("membri_magazin").insert(copie);
}

test("oamenii adusi in aceeasi clipa stau in aceeasi ordine si dupa ce randul unuia e rescris", async () => {
  const s = await scenaEchipei();
  s.baza.schimba("membri_magazin", (m) => m.business_id === s.magazin, { created_at: "2026-11-30T08:00:00.000Z" });
  const inainte = await oamenii(s);
  assert.deepEqual(inainte, [...inainte].sort(), "la aceeasi clipa, dupa cont");

  /* Primul din lista isi schimba rolul (randul lui e rescris, deci baza il intoarce ultimul): pe ecran ramane primul. */
  await rescrieRandul(s, inainte[0]);
  assert.equal(s.baza.randuri("membri_magazin").filter((m) => m.business_id === s.magazin).at(-1)?.user_id, inainte[0], "in tabel a ajuns ultimul");
  assert.deepEqual(await oamenii(s), inainte);
});

test("oamenii intrati pe rand stau in ordinea intrarii, oricum i-ar intoarce baza", async () => {
  const s = await scenaEchipei();
  const inTabel = s.baza.randuri("membri_magazin").filter((m) => m.business_id === s.magazin).map((m) => String(m.user_id));
  /* Clipele se dau invers fata de ordinea din tabel: cel pus ultimul a intrat primul. */
  inTabel.forEach((contId, i) => {
    s.baza.schimba("membri_magazin", (m) => m.business_id === s.magazin && m.user_id === contId, {
      created_at: new Date(Date.UTC(2026, 10, 30, 8, 0, inTabel.length - i)).toISOString(),
    });
  });
  const asteptat = [...inTabel].reverse();
  assert.deepEqual(await oamenii(s), asteptat);
  assert.notDeepEqual(asteptat, inTabel, "proba chiar rastoarna ordinea din tabel");
});
