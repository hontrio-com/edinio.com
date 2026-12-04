import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { amprentaCheiiFeed, pregatesteFeedul } from "./feed";

/*
 * FEEDUL OKAZII E PUBLIC: CHEIA SE VERIFICA INAINTE DE ORICE CITIRE GREA (audit 04.12.2026).
 *
 * Pregatirea feedului citeste setarile, tot arborele de categorii si toate listarile magazinului. Inainte, cheia se
 * compara abia dupa ea: o rafala de chei inventate pentru un magazin cunoscut pornea la fiecare cerere citirile grele.
 * Proba numara tabelele atinse cu o cheie gresita (numai setarile, o data) si cu cea buna (si restul).
 */

const MAGAZIN = "0f3a2b1c-4d5e-6f70-8192-a3b4c5d6e7f8";
const CHEIA_BUNA = "a".repeat(40);

function bazaFalsa(atinse: string[]) {
  const raspuns = (tabel: string) => {
    if (tabel !== "store_settings") return { data: [], error: null };
    return { data: { activ: true, amprenta: amprentaCheiiFeed(CHEIA_BUNA), okazii_config: { feed_activ: true, feed_amprenta: amprentaCheiiFeed(CHEIA_BUNA) } }, error: null };
  };
  return {
    from(tabel: string) {
      atinse.push(tabel);
      const lant: Record<string, unknown> = {};
      for (const metoda of ["select", "eq", "order", "limit", "gt", "in", "or"]) lant[metoda] = () => lant;
      lant.maybeSingle = async () => raspuns(tabel);
      lant.then = (rezolva: (v: unknown) => unknown) => Promise.resolve(raspuns(tabel)).then(rezolva);
      return lant;
    },
  } as unknown as SupabaseClient<Database>;
}

test("⚠ o cheie gresita (dar cu forma buna) atinge numai setarile, o singura data", async () => {
  const atinse: string[] = [];
  const r = await pregatesteFeedul(bazaFalsa(atinse), MAGAZIN, "b".repeat(40));
  assert.equal(r, null);
  assert.deepEqual(atinse, ["store_settings"]);
});

test("o cheie cu forma gresita sau un magazin care nu e uuid nu ating baza deloc", async () => {
  const atinse: string[] = [];
  assert.equal(await pregatesteFeedul(bazaFalsa(atinse), MAGAZIN, "scurta"), null);
  assert.equal(await pregatesteFeedul(bazaFalsa(atinse), "nu-e-uuid", CHEIA_BUNA), null);
  assert.deepEqual(atinse, []);
});

test("cheia buna trece mai departe, la pregatirea intreaga (categoriile si listarile)", async () => {
  const atinse: string[] = [];
  const r = await pregatesteFeedul(bazaFalsa(atinse), MAGAZIN, CHEIA_BUNA);
  assert.ok(r, "cheia buna trebuia sa treaca");
  assert.ok(atinse.includes("categories") && atinse.includes("okazii_listari"), `atinse: ${atinse.join(", ")}`);
});
