import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { notificarileMagazinului } from "./ale-magazinului";

/*
 * NOTIFICARILE, FACTURILE SI „COMENZI VAZUTE” SUNT ALE MAGAZINULUI (etapa E4 din docs/magazine-si-roluri/PLAN.md).
 * Cu doua magazine pe un cont, ale unuia nu au ce cauta in celalalt.
 */

const RADACINA = process.cwd();
const MAGAZIN = "11111111-1111-4111-8111-111111111111";

/** Un lant fals care tine minte filtrele puse pe el. */
function lant() {
  const filtre: string[] = [];
  const q = {
    filtre,
    or(f: string) { filtre.push(`or(${f})`); return q; },
    is(c: string, v: null) { filtre.push(`is(${c}, ${v})`); return q; },
  };
  return q;
}

test("in magazin: notificarile lui, plus cele ale contului (fara magazin)", () => {
  assert.deepEqual(notificarileMagazinului(lant(), MAGAZIN).filtre, [`or(business_id.eq.${MAGAZIN},business_id.is.null)`]);
});

test("fara magazin: doar cele ale contului", () => {
  assert.deepEqual(notificarileMagazinului(lant(), null).filtre, ["is(business_id, null)"]);
  assert.deepEqual(notificarileMagazinului(lant(), undefined).filtre, ["is(business_id, null)"]);
});

test("⚠ o valoare care nu arata a identificator nu ajunge in textul filtrului", () => {
  /* Filtrul `or(...)` e un sir: o valoare cu virgule sau paranteze l-ar rescrie. Tot ce nu e UUID inseamna „fara magazin”. */
  for (const rau of ["", "1", "x,business_id.not.is.null", `${MAGAZIN},user_id.neq.x`, `${MAGAZIN})`, "null"]) {
    assert.deepEqual(notificarileMagazinului(lant(), rau).filtre, ["is(business_id, null)"], rau);
  }
});

// ───────────────────────────── proba statica: fiecare notificare isi numeste magazinul ─────────────────────────────

function fisiereSursa(dosar: string, adunate: string[] = []): string[] {
  for (const e of readdirSync(dosar, { withFileTypes: true })) {
    const cale = path.join(dosar, e.name);
    if (e.isDirectory()) fisiereSursa(cale, adunate);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && !/database\.types/.test(e.name)) adunate.push(cale);
  }
  return adunate;
}

const SURSE = fisiereSursa(path.join(RADACINA, "src")).map((cale) => ({
  cale: path.relative(RADACINA, cale).replace(/\\/g, "/"),
  text: readFileSync(cale, "utf8"),
}));

/** Obiectele (sau listele de obiecte) trimise la `from("<tabel>").insert(...)`, cu cheile lor. */
function scrierile(tabel: string): { loc: string; chei: string[] | null }[] {
  const gasite: { loc: string; chei: string[] | null }[] = [];
  for (const { cale, text } of SURSE) {
    if (!text.includes(`from("${tabel}")`)) continue;
    const sf = ts.createSourceFile(cale, text, ts.ScriptTarget.Latest, true, cale.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const mergi = (nod: ts.Node) => {
      if (ts.isCallExpression(nod) && ts.isPropertyAccessExpression(nod.expression) && nod.expression.name.text === "insert") {
        const tinta = nod.expression.expression;
        const eTabelul = ts.isCallExpression(tinta) && ts.isPropertyAccessExpression(tinta.expression) && tinta.expression.name.text === "from"
          && tinta.arguments.length === 1 && ts.isStringLiteralLike(tinta.arguments[0]) && tinta.arguments[0].text === tabel;
        if (eTabelul) {
          let valoare: ts.Expression | undefined = nod.arguments[0];
          while (valoare && (ts.isAsExpression(valoare) || ts.isParenthesizedExpression(valoare))) valoare = valoare.expression;
          const loc = `${cale}:${sf.getLineAndCharacterOfPosition(nod.getStart()).line + 1}`;
          gasite.push({
            loc,
            chei: valoare && ts.isObjectLiteralExpression(valoare)
              ? valoare.properties.map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : "..."))
              : null,
          });
        }
      }
      ts.forEachChild(nod, mergi);
    };
    mergi(sf);
  }
  return gasite;
}

test("⚠⚠ fiecare notificare scrisa isi NUMESTE magazinul (sau spune pe fata ca e a contului)", () => {
  /*
   * Cine adauga maine o notificare si uita `business_id` o scrie fara magazin: ar aparea in TOATE magazinele omului,
   * iar cu roluri (etapele E6-E8) ar vedea-o si cine nu are voie in magazinul despre care e. Proba cere ca fiecare
   * scriere sa spuna al cui e randul.
   */
  const toate = scrierile("notifications");
  assert.ok(toate.length >= 20, `am gasit doar ${toate.length} scrieri de notificari: proba nu mai vede codul`);

  /* Scrieri al caror obiect nu e scris pe loc, citite cu ochiul: lista de randuri a mesajelor platformei. */
  const cuVariabila = toate.filter((s) => s.chei === null).map((s) => s.loc.replace(/:\d+$/, ""));
  assert.deepEqual(cuVariabila, ["src/app/api/admin/broadcast/route.ts"]);
  assert.match(readFileSync(path.join(RADACINA, "src/app/api/admin/broadcast/route.ts"), "utf8"),
    /user_id: u\.id,\s*\/\*[^*]*\*\/\s*business_id: null,/, "mesajele platformei isi spun pe fata ca sunt ale contului");

  const faraMagazin = toate.filter((s) => s.chei !== null && !s.chei.includes("business_id")).map((s) => s.loc);
  assert.deepEqual(faraMagazin, [], "notificari scrise fara `business_id`");
});

test("⚠ facturile platformei isi poarta si ele magazinul", () => {
  const toate = scrierile("invoices");
  assert.equal(toate.length, 3, "abonamentul, domeniul si reemiterea din admin (care copiaza magazinul facturii de la care porneste)");
  for (const s of toate) assert.ok(s.chei?.includes("business_id"), `${s.loc} scrie o factura fara magazin`);
});

test("clopotelul, lista de facturi si webhookul folosesc ACEEASI regula", () => {
  const cadru = readFileSync(path.join(RADACINA, "src/app/(dashboard)/layout.tsx"), "utf8");
  assert.match(cadru, /notificarileMagazinului\(\s*supabase\.from\("notifications"\)\.select\([^)]*\)\.eq\("user_id", user\.id\),\s*currentBusiness\?\.id \?\? null,\s*\)/);
  /*
   * Un MEMBRU al echipei vede notificarile magazinului (randurile sunt ale proprietarului, deci fara `user_id`), nu si
   * pe cele ale contului proprietarului; „citita” e, pentru el, tot ce e mai vechi decat semnul lui din `stare_membru`.
   */
  assert.match(cadru, /eMembru && currentBusiness\s*\? supabase\.from\("notifications"\)\.select\([^)]*\)\.eq\("business_id", currentBusiness\.id\)/);
  assert.match(cadru, /eMembru \? \{ \.\.\.n, is_read: notificariVazuteLa !== null && n\.created_at <= notificariVazuteLa \} : n/);
  const actiune = readFileSync(path.join(RADACINA, "src/lib/actions/notification.actions.ts"), "utf8");
  const citite = actiune.slice(actiune.indexOf("export async function markNotificationsRead("), actiune.indexOf("export async function markOrderNotificationsSeen("));
  /* Membrul isi scrie semnul lui (cu cheia de serviciu, dupa poarta); randurile proprietarului nu le atinge. */
  assert.match(citite, /if \(calitate !== null && calitate\.fel === "membru"\) \{[\s\S]*?\.from\("stare_membru"\)\s*\.upsert\(\{ user_id: user\.id, business_id: businessId, notificari_vazute_la: /);
  assert.ok(citite.indexOf('.from("stare_membru")') < citite.indexOf('.from("notifications")'), "membrul iese inainte de scrierea pe randurile de notificare");
  assert.match(citite, /\.update\(\{ is_read: true \}\)\s*\.in\("id", ids\)\s*\.eq\("user_id", user\.id\);/, "proprietarul isi marcheaza doar randurile lui");

  const facturi = readFileSync(path.join(RADACINA, "src/components/dashboard/BillingSection.tsx"), "utf8");
  assert.match(facturi, /notificarileMagazinului\(supabase\.from\("invoices"\)\.select\("\*"\), businessId\)/);
  assert.match(facturi, /\}, \[businessId\]\);/, "la schimbarea magazinului lista de facturi se reciteste");

  const webhook = readFileSync(path.join(RADACINA, "src/app/api/stripe/webhook/route.ts"), "utf8");
  assert.equal(webhook.split("notificarileMagazinului(").length - 1, 3, "cautarea notificarii de plata (de doua ori) si stingerea ei");
  assert.match(webhook, /business_id: magazinRestant,/);
});

test("⚠ „comenzi vazute” se scrie pe (om, magazin), dupa ce magazinul a trecut prin poarta", () => {
  const actiune = readFileSync(path.join(RADACINA, "src/lib/actions/notification.actions.ts"), "utf8");
  const corp = actiune.slice(actiune.indexOf("export async function markOrderNotificationsSeen("));
  const poarta = corp.indexOf("await magazinulMeuSauNimic(supabase, user.id, businessId, ORICE_MEMBRU)");
  const scriere = corp.indexOf('.from("stare_membru")');
  assert.ok(poarta > 0 && scriere > poarta, "magazinul primit de la pagina se verifica INAINTE de scriere");
  assert.match(corp, /if \(!magazin\) return;/, "un magazin strain nu primeste nimic");
  assert.match(corp, /\.upsert\(\{ user_id: user\.id, business_id: magazin\.id, comenzi_vazute_la: [^}]+\}, \{ onConflict: "user_id,business_id" \}\)/);
  assert.doesNotMatch(corp, /orders_seen_at/, "s-a intors semnul unic de pe cont");

  /* Cadrul citeste semnul magazinului curent si cade pe cel vechi, de pe cont, doar cand randul lipseste. */
  const cadru = readFileSync(path.join(RADACINA, "src/app/(dashboard)/layout.tsx"), "utf8");
  assert.match(cadru, /from\("stare_membru"\)\.select\("comenzi_vazute_la, notificari_vazute_la"\)\.eq\("user_id", user\.id\)\.eq\("business_id", currentBusiness\.id\)\.maybeSingle\(\)/);
  /* Semnul vechi de pe cont e al PROPRIETARULUI: un membru al echipei nu cade pe el (ar fi al altui om). */
  assert.match(cadru, /const comenziVazuteLa = stareResult\.data\?\.comenzi_vazute_la \?\? \(eMembru \? null : profile\.orders_seen_at\);/);

  const bara = readFileSync(path.join(RADACINA, "src/components/dashboard/DashboardTopbar.tsx"), "utf8");
  assert.match(bara, /if \(currentBusiness\) await markOrderNotificationsSeen\(currentBusiness\.id\);/);
});

test("⚠ din browser, pe o notificare se scrie DOAR `is_read`: asa cere codul si atat lasa baza", () => {
  /*
   * Regula de randuri a tabelului il lasa pe om sa-si schimbe propriile notificari. Cu `business_id` pe rand, un om
   * si-ar fi putut muta o notificare (cu titlul si mesajul scrise de el) in magazinul altcuiva. Migratia etapei E4
   * strange dreptul de scriere la `is_read`; daca cineva scrie maine alta coloana din browser, baza il refuza (42501)
   * si proba asta ii spune de ce. Paza adevarata se probeaza pe baza: `scripts/tests/proba-date-pe-magazin.sql`, 4a-4i.
   */
  const actiune = readFileSync(path.join(RADACINA, "src/lib/actions/notification.actions.ts"), "utf8");
  const corp = actiune.slice(
    actiune.indexOf("export async function markNotificationsRead("),
    actiune.indexOf("export async function markOrderNotificationsSeen("),
  );
  assert.match(corp, /\.from\("notifications"\)\s*\.update\(\{ is_read: true \}\)\s*\.in\("id", ids\)\s*\.eq\("user_id", user\.id\)/);

  /* Singurele scrieri de notificari cu clientul omului: marcarea de mai sus. Restul sunt ale serverului. */
  const scrieriDinBrowser = SURSE
    .filter(({ text }) => /from\("notifications"\)\s*\.update\(/.test(text))
    .map(({ cale }) => cale)
    .sort();
  assert.deepEqual(scrieriDinBrowser, ["src/app/api/stripe/webhook/route.ts", "src/lib/actions/notification.actions.ts"]);

  const migratie = readFileSync(path.join(RADACINA, "docs/magazine-si-roluri/migratii/2027-02-16-date-pe-magazin.sql"), "utf8");
  assert.match(
    migratie,
    /revoke update on table public\.notifications from anon;\s*revoke update on table public\.notifications from authenticated;\s*grant update \(is_read\) on table public\.notifications to authenticated;/,
  );
});
