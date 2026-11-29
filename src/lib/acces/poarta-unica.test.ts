import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { magazinulMeu, magazinulMeuSauNimic } from "./magazin";
import { DOVADA_MAGAZIN, pozitiaDovezii } from "./dovada-in-sursa";

/*
 * POARTA UNICA: „am voie in magazinul acesta?” se intreaba intr-un singur loc, `./magazin`.
 *
 * Lucrarea „un cont, mai multe magazine + echipa si roluri” (docs/magazine-si-roluri/PLAN.md) schimba raspunsul la
 * intrebare: azi „magazinul e al contului”, la roluri „e al contului SAU contul e membru cu permisiunea ceruta”. Un
 * raspuns scris in zeci de locuri nu se poate schimba fara sa ramana o copie veche, iar copia veche nu da eroare: lasa
 * un om fara drept sa treaca, ori il tine afara pe unul care are. Probele de aici pazesc sa nu apara copii noi.
 */

const RADACINA = process.cwd();

/* ── Ce a mai ramas scris de mana, si pana cand ───────────────────────────────────────────────────────────────────── */

/*
 * „Magazinul contului”: `.from("businesses") ... .eq("user_id", ...)` FARA `.eq("id", ...)`. Presupun ca un cont
 * are un singur magazin. Trec pe „magazinul curent” in etapa E2. Cand muti unul, scade-l de aici.
 */
const MAGAZINUL_CONTULUI: Record<string, number> = {
  "src/app/(dashboard)/dashboard/abandoned/page.tsx": 1,
  "src/app/(dashboard)/dashboard/analytics/page.tsx": 1,
  "src/app/(dashboard)/dashboard/customers/conturi/[id]/page.tsx": 1,
  "src/app/(dashboard)/dashboard/customers/page.tsx": 1,
  "src/app/(dashboard)/dashboard/discounts/page.tsx": 1,
  "src/app/(dashboard)/dashboard/editor/page.tsx": 1,
  "src/app/(dashboard)/dashboard/editor/teme/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/aboutyou/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/compari/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/easysales/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/emag/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/facebook-catalog/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/google-analytics/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/google-merchant/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/hontrio/autorizare/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/hontrio/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/olx/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/pepita/page.tsx": 1,
  "src/app/(dashboard)/dashboard/features/trendyol/page.tsx": 1,
  "src/app/(dashboard)/dashboard/offers/[offerId]/edit/page.tsx": 1,
  "src/app/(dashboard)/dashboard/offers/new/page.tsx": 1,
  "src/app/(dashboard)/dashboard/offers/page.tsx": 1,
  "src/app/(dashboard)/dashboard/orders/page.tsx": 1,
  "src/app/(dashboard)/dashboard/page.tsx": 1,
  "src/app/(dashboard)/dashboard/pages/forms/page.tsx": 1,
  "src/app/(dashboard)/dashboard/pages/messages/page.tsx": 1,
  "src/app/(dashboard)/dashboard/pages/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/[productId]/edit/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/brands/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/bundles/[bundleId]/edit/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/bundles/new/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/bundles/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/categories/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/import/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/new/page.tsx": 1,
  "src/app/(dashboard)/dashboard/products/page.tsx": 1,
  "src/app/(dashboard)/dashboard/returns/page.tsx": 1,
  "src/app/(dashboard)/dashboard/settings/page.tsx": 1,
  "src/app/(dashboard)/dashboard/settlements/page.tsx": 1,
  "src/app/(dashboard)/dashboard/sms/page.tsx": 1,
  "src/app/api/admin/invoices/[id]/route.ts": 1,
  "src/app/api/products/export/route.ts": 1,
  "src/app/api/stripe/checkout/route.ts": 1,
  "src/app/api/stripe/connect/disconnect/route.ts": 1,
  "src/app/api/stripe/webhook/route.ts": 1,
  "src/lib/actions/business.actions.ts": 1,
  "src/lib/actions/category.actions.ts": 1,
  "src/lib/actions/compari.actions.ts": 1,
  "src/lib/actions/customer-import.actions.ts": 1,
  "src/lib/actions/facebook-feeds.actions.ts": 1,
  "src/lib/actions/hontrio.actions.ts": 1,
  "src/lib/actions/import.actions.ts": 1,
  "src/lib/actions/media.actions.ts": 1,
  "src/lib/actions/stock-feed-sources.actions.ts": 1,
  "src/lib/actions/stock-feed.actions.ts": 1,
  "src/lib/supabase/cached-queries.ts": 1,
};

/* Lista magazinelor unui cont (fara „un singur rand”). Tot in E2: din ele se face comutatorul de magazin. */
const LISTE: Record<string, number> = {
  "src/app/(admin)/admin/utilizatori/[id]/page.tsx": 1,
  "src/app/(dashboard)/dashboard/suport/page.tsx": 1,
  "src/app/(dashboard)/layout.tsx": 1,
  "src/app/api/stripe/connect/create/route.ts": 1,
  "src/app/reactivare/page.tsx": 1,
  "src/lib/plan-limits.ts": 1,
  "src/lib/supabase/middleware.ts": 1,
};

/*
 * Scrieri pe `businesses` pazite de filtrul `user_id`: aici filtrul E autorizarea, pe o modificare. Trec prin poarta
 * in etapa E7, cand un membru cu drept pe setari trebuie sa le poata face si el.
 */
const SCRIERI: Record<string, number> = {
  "src/app/api/cron/reconcile-subscriptions/route.ts": 1,
  "src/app/api/domains/connect/route.ts": 2,
  "src/app/api/stripe/webhook/route.ts": 3,
  "src/lib/actions/business.actions.ts": 2,
  "src/lib/actions/store-design.actions.ts": 1,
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
    const r = await magazinulMeu(db, "cont", "magazin");
    assert.deepEqual(pasi, [["from", "businesses"], ["select", "id"], ["eq", "id", "magazin"], ["eq", "user_id", "cont"], ["single"]]);
    assert.deepEqual(r, { data: { id: "magazin" }, error: null }, "raspunsul bazei se intoarce neatins");
  }
  {
    const { db, pasi } = clientFals();
    await magazinulMeu(db, "cont", "magazin", "id, slug");
    assert.deepEqual(pasi[1], ["select", "id, slug"], "coloanele cerute ajung la baza asa cum au fost date");
    assert.deepEqual(pasi[pasi.length - 1], ["single"]);
  }
  {
    const { db, pasi } = clientFals();
    await magazinulMeuSauNimic(db, "cont", "magazin");
    assert.deepEqual(pasi, [["from", "businesses"], ["select", "id"], ["eq", "id", "magazin"], ["eq", "user_id", "cont"], ["maybeSingle"]]);
  }
  /* ⚠ Ordinea argumentelor: intai CONTUL, apoi MAGAZINUL. Inversate, intrebarea ar deveni „e contul X al magazinului Y”. */
  {
    const { db, pasi } = clientFals();
    await magazinulMeuSauNimic(db, "AL-CUI", "CE-MAGAZIN", "*");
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
  for (const grup of [MAGAZINUL_CONTULUI, LISTE, SCRIERI]) {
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

test("numaratoarea de pornire a etapei E1: 56 + 7 + 9 locuri ramase", () => {
  const suma = (o: Record<string, number>) => Object.values(o).reduce((a, n) => a + n, 0);
  /* Cifrele pot doar sa SCADA. Daca le schimbi in sus, citeste intai mesajul probei de mai sus. */
  assert.ok(suma(MAGAZINUL_CONTULUI) <= 56, "au aparut citiri noi „magazinul contului”");
  assert.ok(suma(LISTE) <= 7, "au aparut liste noi");
  assert.ok(suma(SCRIERI) <= 9, "au aparut scrieri noi pazite doar de filtru");
});

test("⚠ poarta e singurul loc din `src/lib/acces` care intreaba baza, si intreaba in forma stiuta", () => {
  const s = readFileSync(path.join(RADACINA, "src/lib/acces/magazin.ts"), "utf8");
  assert.equal(lanturiDeMana(s, "magazin.ts"), 2, "poarta are exact doua lanturi: cu un rand obligatoriu si cu „sau nimic”");
  assert.equal((s.match(/\.eq\("id", magazinId\)\s*\.eq\("user_id", contId\)/g) ?? []).length, 2);
});

test("⚠⚠ tipul intors de poarta e scris de mana (altfel `tsc` ramane fara memorie)", () => {
  /*
   * Masurat pe 29.11.2026: cu tipul lasat pe seama compilatorului, `tsc --noEmit` (incremental, cum ruleaza si in CI)
   * a cazut cu „heap out of memory” la 4 si la 8 GB. Tipul dedus al unei functii EXPORTATE care intoarce un constructor
   * de interogari trage dupa el toata schema, iar compilatorul trebuie sa-l scrie in semnatura modulului. Scris de
   * mana, semnatura e un rand si verificarea intregului proiect foloseste mai putina memorie decat inainte de poarta.
   */
  const s = readFileSync(path.join(RADACINA, "src/lib/acces/magazin.ts"), "utf8");
  assert.match(s, /\): PromiseLike<PostgrestSingleResponse<RandMagazin<C>>> \{/);
  assert.match(s, /\): PromiseLike<PostgrestMaybeSingleResponse<RandMagazin<C>>> \{/);
  const exportate = [...s.matchAll(/^export function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(exportate, ["magazinulMeu", "magazinulMeuSauNimic"], "o functie noua exportata de aici isi scrie si ea tipul intors");
});

test("dovada din sursa: se potriveste pe chemarea portii cu clientul de sesiune, nu pe import si nu pe alt client", () => {
  for (const bun of [
    "const { data: biz } = await magazinulMeu(supabase, user.id, businessId);",
    'const { data } = await magazinulMeuSauNimic(supabase, userId, page.business_id, "id, slug");',
    "const { data: biz } = await magazinulVerificat(supabase, user.id, businessId);",
  ]) assert.match(bun, DOVADA_MAGAZIN, bun);

  for (const rau of [
    'import { magazinulMeu } from "@/lib/acces/magazin";',
    "const { data } = await magazinulMeu(admin, user.id, businessId);",
    "const { data } = await magazinulMeu(createAdminClient(), user.id, businessId);",
    "const { data } = await magazinulMeu(supabase, businessId, user.id);",
  ]) assert.doesNotMatch(rau, DOVADA_MAGAZIN, rau);

  const text = 'import { magazinulMeu } from "@/lib/acces/magazin";\n\nawait citeste();\nawait magazinulMeu(supabase, user.id, id);';
  assert.equal(pozitiaDovezii(text), text.indexOf("magazinulMeu(supabase"), "pozitia e a chemarii, nu a importului");
  assert.equal(pozitiaDovezii("nimic aici"), -1);
});
