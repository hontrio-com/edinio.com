import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { magazinulMeu, magazinulMeuSauNimic } from "./magazin";
import { ORICE_MEMBRU } from "./cerinte";
import { DOVADA_MAGAZIN, pozitiaDovezii } from "./dovada-in-sursa";

/*
 * POARTA UNICA: „am voie in magazinul acesta?” se intreaba intr-un singur loc, `./magazin`, iar „in ce magazin
 * lucrez acum?” in `./magazin-curent`.
 *
 * Lucrarea „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md) schimba raspunsul la
 * intrebare: azi „magazinul e al contului”, la roluri „e al contului SAU contul e membru cu permisiunea ceruta”. Un
 * raspuns scris in zeci de locuri nu se poate schimba fara sa ramana o copie veche, iar copia veche nu da eroare: lasa
 * un om fara drept sa treaca, ori il tine afara pe unul care are. Probele de aici pazesc sa nu apara copii noi.
 */

const RADACINA = process.cwd();

/* ── Ce a mai ramas scris de mana, si pana cand ───────────────────────────────────────────────────────────────────── */

/*
 * „Magazinul contului”: `.from("businesses") ... .eq("user_id", ...)` FARA `.eq("id", ...)`, un singur rand. Presupunea
 * ca un cont are un singur magazin. GOLITA in etapa E2: toate cele 56 au trecut pe `magazinulCurent` (contul logat)
 * sau pe `magazinulContului` (webhook, Admin). Sa ramana goala.
 */
const MAGAZINUL_CONTULUI: Record<string, number> = {};

/*
 * Liste si numaratori ale magazinelor unui cont, ramase de mana:
 *  - `middleware.ts`: „are contul vreun magazin?”, pentru pasii de inscriere. A ramas si dupa etapa E8: un om primit
 *    intr-o echipa are pasii de deschidere socotiti incheiati din clipa acceptarii (ii pune baza), deci intrebarea
 *    aceasta nu i se mai pune.
 * Celelalte liste folosesc `magazineleContului`. Numaratoarea de produse pe cont din `plan-limits.ts` a plecat in
 * etapa E3: planul e al magazinului, deci si limita se numara pe magazin (`lib/abonament/magazin.ts`).
 */
const LISTE: Record<string, number> = {
  "src/lib/supabase/middleware.ts": 1,
};

/*
 * Scrieri pe `businesses` in care filtrul `user_id` E autorizarea. A ramas una singura: culoarea pusa de
 * `createBusiness` pe magazinul abia creat de omul logat (acolo el e, prin constructie, proprietarul).
 *
 * Celelalte patru (`updateBusiness`, „Publică” din editor, legarea si dezlegarea domeniului) au trecut prin poarta in
 * etapa E7: magazinul se dovedeste cu `magazinulMeu` si cerinta lui, iar scrierea se face apoi cu cheia de serviciu,
 * dupa identificatorul magazinului. Cu filtrul `user_id`, scrierea unui membru cu voie la setari n-ar fi schimbat
 * niciun rand si n-ar fi spus nimic.
 *
 * Cele patru scrieri pe TOATE magazinele unui cont, la plata si la neplata (`stripe/webhook`,
 * `reconcile-subscriptions`), au plecat in etapa E3: suspendarea se pune si se ridica pe magazinele ABONAMENTULUI,
 * numite dupa identificator (`lib/abonament/evenimente-stripe.ts`).
 */
const SCRIERI: Record<string, number> = {
  "src/lib/actions/business.actions.ts": 1,
};

/*
 * Scrieri pe `businesses` care trec INTAI prin poarta si poarta, pe deasupra, proprietarul in filtru. Aici filtrul NU e
 * autorizarea: e garda ca magazinul n-a schimbat proprietarul intre poarta si scriere (compara-si-scrie).
 *  - `lib/magazin/stergere.ts`: stergerea unui magazin (etapa E8). Poarta e in `proprietate.actions.ts`, cu cerinta
 *    „doar proprietarul”; intre ea si stergere se anuleaza abonamentul si se scoate domeniul, deci trec secunde.
 * Proba de mai jos tine legatura: fisierul de aici e chemat doar de actiunea care a trecut prin poarta.
 */
const GARZI: Record<string, number> = {
  "src/lib/magazin/stergere.ts": 1,
};

/* ── Unelte ────────────────────────────────────────────────────────────────────────────────────────────────────── */

function fisiereSursa(dosar: string, adunate: string[] = []): string[] {
  for (const e of readdirSync(dosar, { withFileTypes: true })) {
    const p = path.join(dosar, e.name);
    if (e.isDirectory()) fisiereSursa(p, adunate);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && !/database\.types/.test(e.name)) adunate.push(p);
  }
  return adunate;
}

/** Cate lanturi `X.from("businesses") ... .eq("user_id", ...)` are un fisier. Citit ca arbore de sintaxa, nu ca text. */
function lanturiDeMana(text: string, nume: string): number {
  const sf = ts.createSourceFile(nume, text, ts.ScriptTarget.Latest, true, nume.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let cate = 0;
  const mergi = (nod: ts.Node): void => {
    if (
      ts.isCallExpression(nod) && ts.isPropertyAccessExpression(nod.expression) && nod.expression.name.text === "from"
      && nod.arguments.length === 1 && ts.isStringLiteral(nod.arguments[0]) && nod.arguments[0].text === "businesses"
    ) {
      /* Urca pe lant si cauta `.eq("user_id", ...)`. */
      let varf: ts.Node = nod;
      let areUser = false;
      for (;;) {
        const p = varf.parent;
        if (p && ts.isPropertyAccessExpression(p) && p.expression === varf && p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p) {
          const a = p.parent.arguments;
          if (p.name.text === "eq" && a.length === 2 && ts.isStringLiteral(a[0]) && a[0].text === "user_id") areUser = true;
          varf = p.parent;
          continue;
        }
        break;
      }
      if (areUser) cate++;
    }
    ts.forEachChild(nod, mergi);
  };
  mergi(sf);
  return cate;
}

/** Un client fals care tine minte ce i s-a cerut, pas cu pas. */
function clientFals() {
  const pasi: unknown[][] = [];
  const raspuns = Promise.resolve({ data: { id: "magazin" }, error: null });
  const lant: Record<string, (...a: unknown[]) => unknown> = new Proxy({}, {
    get: (_t, metoda: string) => (...a: unknown[]) => {
      pasi.push([metoda, ...a]);
      return metoda === "single" || metoda === "maybeSingle" ? raspuns : lant;
    },
  });
  const db = { from: (tabel: string) => { pasi.push(["from", tabel]); return lant; } };
  return { db: db as unknown as Parameters<typeof magazinulMeu>[0], pasi };
}

/* ── Probele ───────────────────────────────────────────────────────────────────────────────────────────────────── */

test("⚠⚠ poarta intreaba exact ce intreba lantul scris de mana: magazinul DAT si contul DAT", async () => {
  {
    const { db, pasi } = clientFals();
    const r = await magazinulMeu(db, "cont", "magazin", ORICE_MEMBRU);
    assert.deepEqual(pasi, [["from", "businesses"], ["select", "id"], ["eq", "id", "magazin"], ["eq", "user_id", "cont"], ["single"]]);
    assert.deepEqual(r, { data: { id: "magazin" }, error: null }, "raspunsul bazei se intoarce neatins");
  }
  {
    const { db, pasi } = clientFals();
    await magazinulMeu(db, "cont", "magazin", "comenzi.vede", "id, slug");
    assert.deepEqual(pasi[1], ["select", "id, slug"], "coloanele cerute ajung la baza asa cum au fost date");
    assert.deepEqual(pasi[pasi.length - 1], ["single"]);
  }
  {
    const { db, pasi } = clientFals();
    await magazinulMeuSauNimic(db, "cont", "magazin", ORICE_MEMBRU);
    assert.deepEqual(pasi, [["from", "businesses"], ["select", "id"], ["eq", "id", "magazin"], ["eq", "user_id", "cont"], ["maybeSingle"]]);
  }
  /* ⚠ Ordinea argumentelor: intai CONTUL, apoi MAGAZINUL. Inversate, intrebarea ar deveni „e contul X al magazinului Y”. */
  {
    const { db, pasi } = clientFals();
    await magazinulMeuSauNimic(db, "AL-CUI", "CE-MAGAZIN", "produse.vede", "*");
    assert.deepEqual(pasi.slice(2, 4), [["eq", "id", "CE-MAGAZIN"], ["eq", "user_id", "AL-CUI"]]);
  }
});

test("⚠⚠ nicio verificare de proprietate scrisa de mana in afara portii (doar cele numarate mai sus)", () => {
  const gasite: Record<string, number> = {};
  for (const f of fisiereSursa(path.join(RADACINA, "src"))) {
    const scurt = path.relative(RADACINA, f).split(path.sep).join("/");
    if (scurt.startsWith("src/lib/acces/")) continue;
    const text = readFileSync(f, "utf8");
    if (!text.includes('from("businesses")')) continue;
    const n = lanturiDeMana(text, scurt);
    if (n > 0) gasite[scurt] = n;
  }

  const ingaduite: Record<string, number> = {};
  for (const grup of [MAGAZINUL_CONTULUI, LISTE, SCRIERI, GARZI]) {
    for (const [f, n] of Object.entries(grup)) ingaduite[f] = (ingaduite[f] ?? 0) + n;
  }

  const noi = Object.entries(gasite).filter(([f, n]) => n > (ingaduite[f] ?? 0)).map(([f, n]) => `${f}: ${n} (ingaduite ${ingaduite[f] ?? 0})`);
  assert.deepEqual(
    noi,
    [],
    "A aparut o verificare „magazinul e al contului” scrisa de mana. Foloseste `magazinulMeu` / `magazinulMeuSauNimic` "
    + "din `@/lib/acces/magazin`: la roluri, o copie scrisa de mana ramane pe regula veche fara nicio eroare.",
  );

  const disparute = Object.entries(ingaduite).filter(([f, n]) => (gasite[f] ?? 0) < n).map(([f, n]) => `${f}: ${gasite[f] ?? 0} (in lista ${n})`);
  assert.deepEqual(
    disparute,
    [],
    "Ai mutat un loc pe poarta (bine). Scade-l si din lista de la inceputul acestei probe, ca numaratoarea sa ramana exacta.",
  );
});

test("numaratoarea: 0 citiri „magazinul contului”, o lista si o scriere ramase de mana (pot doar sa scada)", () => {
  const suma = (o: Record<string, number>) => Object.values(o).reduce((a, n) => a + n, 0);
  /* Dupa E1 erau 56 + 7 + 9. Dupa E2: 0 + 2 + 9. Dupa E7: 0 + 1 + 1. Daca le schimbi in sus, citeste intai mesajul probei de mai sus. */
  assert.equal(suma(MAGAZINUL_CONTULUI), 0, "o citire „magazinul contului” scrisa de mana alege tacut un magazin oarecare");
  assert.ok(suma(LISTE) <= 1, "au aparut liste noi scrise de mana");
  assert.ok(suma(SCRIERI) <= 1, "au aparut scrieri noi pazite doar de filtru");
  assert.equal(suma(GARZI), 1, "o garda noua se adauga impreuna cu proba ca scrierea ei trece intai prin poarta");
});

test("⚠ stergerea unui magazin: filtrul cu proprietarul e o garda, poarta e inaintea ei", () => {
  /* Fapta primeste magazinul DEJA trecut prin poarta: nu-l mai citeste dupa cont. */
  const fapta = readFileSync(path.join(RADACINA, "src/lib/magazin/stergere.ts"), "utf8");
  assert.equal(lanturiDeMana(fapta, "stergere.ts"), 1, "un singur lant cu proprietarul: stergerea insasi");
  assert.match(fapta, /\.from\("businesses"\)\.delete\(\)\.eq\("id", magazin\.id\)\.eq\("user_id", proprietarId\)\.select\("id"\)/);
  assert.match(fapta, /magazin: \{ id: string; custom_domain: string \| null \},\s*proprietarId: string,/);

  /* O cheama o singura actiune, care a trecut intai prin poarta cu „doar proprietarul” si a confirmat omul. */
  const cheama: string[] = [];
  for (const f of fisiereSursa(path.join(RADACINA, "src"))) {
    const scurt = path.relative(RADACINA, f).split(path.sep).join("/");
    if (scurt === "src/lib/magazin/stergere.ts") continue;
    if (/\bstergeMagazinul\(/.test(readFileSync(f, "utf8"))) cheama.push(scurt);
  }
  assert.deepEqual(cheama, ["src/lib/actions/proprietate.actions.ts"]);
  const actiuni = readFileSync(path.join(RADACINA, "src/lib/actions/proprietate.actions.ts"), "utf8");
  const corp = actiuni.slice(actiuni.indexOf("export async function stergeMagazinulMeu("));
  const iPoarta = corp.indexOf("await intrare(DOAR_PROPRIETARUL, businessId)");
  const iConfirmare = corp.indexOf("await confirmaOmul(");
  const iFapta = corp.indexOf("await stergeMagazinul(");
  assert.ok(iPoarta > 0 && iConfirmare > iPoarta && iFapta > iConfirmare, "poarta, apoi confirmarea omului, apoi stergerea");
  assert.match(corp, /\{ id: intrat\.magazin\.id, custom_domain: intrat\.magazin\.custom_domain \},\s*intrat\.user\.id,/, "magazinul si proprietarul vin de la poarta");
  /* Poarta actiunii e chiar poarta magazinului, cu cerinta primita. */
  assert.match(actiuni, /const \{ data: magazin \} = await magazinulMeuSauNimic\(supabase, user\.id, businessId, cerinta, COLOANE\);/);
});

test("⚠ poarta e singurul loc din `src/lib/acces` care intreaba baza, si intreaba in forma stiuta", () => {
  const s = readFileSync(path.join(RADACINA, "src/lib/acces/magazin.ts"), "utf8");
  /*
   * Trei lanturi „magazinul e al contului”: magazinul dat cu un rand obligatoriu, magazinul dat „sau nimic” (cu
   * calitatea omului, `magazinulCuCalitate`) si (din etapa E5) lista de cel mult doua magazine ale contului, din
   * `magazinulNumit`: destul ca sa stii daca omul are unul singur, cand cererea n-a numit magazinul.
   */
  assert.equal(lanturiDeMana(s, "magazin.ts"), 3, "poarta are exact trei lanturi de proprietar");
  assert.equal((s.match(/\.eq\("id", magazinId\)\.eq\("user_id", contId\)/g) ?? []).length, 2);
  /*
   * Si un singur drum de MEMBRU (etapa E7): randul omului din `membri_magazin`, cerut cu magazinul SI cu contul lui,
   * citit deodata cu magazinul. Un al doilea loc care ar citi calitatea de membru ar putea uita starea „suspendat”.
   */
  assert.equal((s.match(/\.from\("membri_magazin"\)/g) ?? []).length, 1, "calitatea de membru se citeste intr-un singur loc");
  assert.match(s, /\.from\("membri_magazin"\)\s*\.select\("stare, rol:roluri_magazin\(id, cheie, nume, permisiuni, business_id\)"\)\s*\.eq\("business_id", magazinId\)\s*\.eq\("user_id", contId\)/);
  assert.match(s, /rand\.stare !== "activ"/, "un membru suspendat nu trece");
  assert.match(s, /rand\.rol\.business_id !== null && rand\.rol\.business_id !== magazinId/, "un rol al altui magazin nu deschide nimic");
  assert.equal((s.match(/\.eq\("user_id", contId\)\s*\.order\("created_at", \{ ascending: false \}\)\s*\.limit\(2\)/g) ?? []).length, 1);
});

test("⚠⚠ tipul intors de poarta e scris de mana (altfel `tsc` ramane fara memorie)", () => {
  /*
   * Masurat pe 29.11.2026: cu tipul lasat pe seama compilatorului, `tsc --noEmit` (incremental, cum ruleaza si in CI)
   * a cazut cu „heap out of memory” la 4 si la 8 GB. Tipul dedus al unei functii EXPORTATE care intoarce un constructor
   * de interogari trage dupa el toata schema, iar compilatorul trebuie sa-l scrie in semnatura modulului. Scris de
   * mana, semnatura e un rand si verificarea intregului proiect foloseste mai putina memorie decat inainte de poarta.
   */
  const s = readFileSync(path.join(RADACINA, "src/lib/acces/magazin.ts"), "utf8");
  assert.match(s, /\): Promise<PostgrestSingleResponse<RandMagazin<C>>> \{/);
  assert.match(s, /\): Promise<PostgrestMaybeSingleResponse<RandMagazin<C>>> \{/);
  const exportate = [...s.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(
    exportate,
    ["puneScriitorulDeJurnal", "calitateaDeMembru", "magazinulMeu", "magazinulCuCalitate", "magazinulMeuSauNimic", "magazinulNumit", "poartaIntegrarii"],
    "o functie noua exportata de aici isi scrie si ea tipul intors",
  );
  /* Fiecare functie exportata are tipul intors scris: nicio semnatura lasata pe seama compilatorului. */
  for (const m of s.matchAll(/^export (?:async )?function \w+[^{]*?\)(: [^{]+)? \{$/gm)) assert.ok(m[1], m[0]);
  /* `magazinulNumit` nu intoarce un lant, ci un raspuns cu forma lui, tot scrisa de mana. */
  assert.match(s, /\): Promise<MagazinNumit<C>> \{/);
});

test("dovada din sursa: se potriveste pe chemarea portii cu clientul de sesiune, nu pe import si nu pe alt client", () => {
  for (const bun of [
    'const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "comenzi.editeaza");',
    'const { data } = await magazinulMeuSauNimic(supabase, userId, page.business_id, EDITEAZA_VITRINA, "id, slug");',
    "const { data: biz } = await magazinulVerificat(supabase, user.id, businessId, cerinta);",
    "const { data: business } = await magazinulCurent(supabase, user.id, ORICE_MEMBRU);",
    'const { data } = await magazinulCurent(supabase, userId, "produse.vede", "id, slug");',
    'const numit = await magazinulNumit(supabase, user.id, cerut, "abonament.administreaza");',
    'const numit = await magazinulNumit(supabase, user.id, business_id, "produse.vede", COLOANE_MAGAZIN);',
  ]) assert.match(bun, DOVADA_MAGAZIN, bun);

  for (const rau of [
    'import { magazinulMeu } from "@/lib/acces/magazin";',
    'const { data } = await magazinulMeu(admin, user.id, businessId, "comenzi.vede");',
    'const { data } = await magazinulMeu(createAdminClient(), user.id, businessId, "comenzi.vede");',
    'const { data } = await magazinulMeu(supabase, businessId, user.id, "comenzi.vede");',
    "const { data } = await magazinulCurent(admin, user.id, ORICE_MEMBRU);",
    "const { data } = await magazinulContului(admin, userId);",
    'const numit = await magazinulNumit(admin, user.id, cerut, "produse.vede");',
  ]) assert.doesNotMatch(rau, DOVADA_MAGAZIN, rau);

  const text = 'import { magazinulMeu } from "@/lib/acces/magazin";\n\nawait citeste();\nawait magazinulMeu(supabase, user.id, id, "comenzi.vede");';
  assert.equal(pozitiaDovezii(text), text.indexOf("magazinulMeu(supabase"), "pozitia e a chemarii, nu a importului");
  assert.equal(pozitiaDovezii("nimic aici"), -1);
});
