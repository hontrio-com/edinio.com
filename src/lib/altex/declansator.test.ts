import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
 * DECLANSATORUL ALTEX DE PE `products` (migratia Okazii/Altex, §7).
 *
 * ⚠⚠ LA STERGERE SE INTOARCE MEREU `old`. Declansatorul de stergere e `before`, iar acolo un `null` intors ANULEAZA
 * stergerea, fara nicio eroare: produsul ar ramane in catalog desi omul a apasat „Sterge”. Comentariul din functie
 * trimite aici; proba citeste chiar corpul din migratie.
 */

const cale = "migrations/2027-02-23-okazii-si-altex.sql";

function corpulFunctiei(): string {
  const s = readFileSync(cale, "utf8").replace(/\r\n/g, "\n");
  const inceput = s.indexOf("create or replace function public.altex_marcheaza_produsul()");
  assert.ok(inceput >= 0, "functia declansatorului lipseste din migratie");
  const capat = s.indexOf("$function$;", inceput);
  return s.slice(inceput, capat);
}

test("⚠⚠ ramura de stergere e PRIMA si intoarce `old` (un `null` ar fi anulat stergerea produsului)", () => {
  const corp = corpulFunctiei();
  const ramura = corp.indexOf("if tg_op = 'DELETE' then\n    begin");
  const intoarceOld = corp.indexOf("return old;");
  const primulNull = corp.indexOf("return null;");
  assert.ok(ramura > 0, "ramura de stergere a disparut");
  assert.ok(intoarceOld > ramura, "stergerea nu mai intoarce `old`");
  assert.ok(primulNull > intoarceOld, "un `return null` vine inaintea ramurii de stergere");
  /* Si eroarea din ramura de stergere nu iese din ea (se spune ca avertisment, stergerea merge mai departe). */
  assert.match(corp.slice(ramura, intoarceOld), /exception when others then\s+raise warning/);
});

test("produsul care nu e ales pentru Altex iese pe index, inaintea oricarei alte citiri", () => {
  const corp = corpulFunctiei();
  const iesire = corp.indexOf("if not exists (select 1 from public.altex_produse ap where ap.product_id = v_id and ap.business_id = v_b) then\n    return null;");
  const setari = corp.indexOf("from privat.store_settings");
  assert.ok(iesire > 0 && setari > iesire, "iesirea ieftina nu mai e inaintea citirii setarilor");
});

test("doi declansatori: `before delete` (retragerea) si `after update` pe coloanele care pleaca la Altex", () => {
  const s = readFileSync(cale, "utf8").replace(/\r\n/g, "\n");
  assert.match(s, /create trigger altex_retrage_la_stergere\n {2}before delete on public\.products for each row execute function public\.altex_marcheaza_produsul\(\);/);
  assert.match(s, /create trigger altex_marcheaza_produsul\n {2}after update of name, description, price, compare_at_price, images, page_sections, is_active, track_inventory, stock_quantity\n {2}on public\.products/);
});
