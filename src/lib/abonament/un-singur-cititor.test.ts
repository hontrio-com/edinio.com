import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/*
 * UN SINGUR CITITOR SI UN SINGUR SCRIITOR AL ABONAMENTULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md).
 *
 * Pana la E3 planul statea pe cont si il citeau 39 de fisiere, fiecare cu interogarea lui; il scriau patru. Mutat pe
 * magazin, oricare dintre ele ramas pe forma veche ar fi aratat mai departe planul CONTULUI, fara nicio eroare: un
 * magazin neplatit ar fi lucrat pe planul celuilalt, ori unul platit ar fi fost inchis. Probele de aici nu lasa sa
 * apara un asemenea loc: tot ce inseamna abonament trece prin `src/lib/abonament/`.
 */

const RADACINA = process.cwd();
const MODUL = "src/lib/abonament/";

/** Coloanele de abonament de pe `users_profile`. `suspended_until` de acolo e suspendarea CONTULUI si ramane pe cont. */
const COLOANE = ["plan", "plan_interval", "plan_expires_at", "payment_failed_at", "stripe_customer_id"];

/*
 * Scrieri pe `users_profile` al caror obiect nu e scris pe loc (o variabila), deci proba nu-i poate citi cheile.
 * Fiecare a fost citita cu ochiul: niciuna nu poarta coloane de abonament. Numarul e exact, ca una noua sa pice proba.
 *  - `admin/users/[id]/suspend`: `{ suspended_until?, admin_notes? }`, suspendarea contului de catre platforma;
 *  - `auth/flux-mfa.ts`: campurile celui de-al doilea factor.
 */
const SCRIERI_CU_VARIABILA: Record<string, number> = {
  "src/app/api/admin/users/[id]/suspend/route.ts": 1,
  "src/lib/auth/flux-mfa.ts": 1,
};

function fisiereSursa(dosar: string, adunate: string[] = []): string[] {
  for (const e of readdirSync(dosar, { withFileTypes: true })) {
    const cale = path.join(dosar, e.name);
    if (e.isDirectory()) fisiereSursa(cale, adunate);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && !/database\.types/.test(e.name)) adunate.push(cale);
  }
  return adunate;
}

const relativ = (cale: string) => path.relative(RADACINA, cale).replace(/\\/g, "/");
const SURSE = fisiereSursa(path.join(RADACINA, "src")).map((cale) => ({ cale: relativ(cale), text: readFileSync(cale, "utf8") }));

interface Lant {
  fisier: string;
  rand: number;
  metode: { nume: string; args: ts.NodeArray<ts.Expression> }[];
}

/** Lanturile `X.from("<tabel>")...` dintr-un fisier, cu metodele chemate dupa `from`, in ordine. */
function lanturile(fisier: string, text: string, tabel: string): Lant[] {
  if (!text.includes(`from("${tabel}")`)) return [];
  const sf = ts.createSourceFile(fisier, text, ts.ScriptTarget.Latest, true, fisier.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const gasite: Lant[] = [];
  const mergi = (nod: ts.Node) => {
    if (ts.isCallExpression(nod) && ts.isPropertyAccessExpression(nod.expression) && nod.expression.name.text === "from"
      && nod.arguments.length === 1 && ts.isStringLiteralLike(nod.arguments[0]) && nod.arguments[0].text === tabel) {
      const metode: Lant["metode"] = [];
      let varf: ts.Node = nod;
      while (ts.isPropertyAccessExpression(varf.parent) && varf.parent.expression === varf
        && ts.isCallExpression(varf.parent.parent) && varf.parent.parent.expression === varf.parent) {
        metode.push({ nume: varf.parent.name.text, args: varf.parent.parent.arguments });
        varf = varf.parent.parent;
      }
      gasite.push({ fisier, rand: sf.getLineAndCharacterOfPosition(nod.getStart()).line + 1, metode });
    }
    ts.forEachChild(nod, mergi);
  };
  mergi(sf);
  return gasite;
}

const pomeneste = (text: string, coloana: string) => new RegExp(`(^|[^a-z_])${coloana}([^a-z_]|$)`).test(text);

test("⚠⚠ nimeni in afara modulului nu CITESTE planul de pe cont", () => {
  const vinovati: string[] = [];
  for (const { cale, text } of SURSE) {
    if (cale.startsWith(MODUL)) continue;
    for (const lant of lanturile(cale, text, "users_profile")) {
      if (lant.metode.some((m) => ["update", "insert", "upsert", "delete"].includes(m.nume))) continue;
      const select = lant.metode.find((m) => m.nume === "select");
      /* `"a, b" as "a"` (un sir turnat la alt tip) e tot un sir scris pe loc: se citeste cel adevarat, dinauntru. */
      let cerute: ts.Expression | undefined = select?.args[0];
      while (cerute && (ts.isAsExpression(cerute) || ts.isParenthesizedExpression(cerute))) cerute = cerute.expression;
      const doarNumara = select?.args[1]?.getText().includes("head: true") ?? false;
      /* `select()` fara argumente sau cu `*` aduce tot randul, deci si planul; numaratoarea (`head`) nu aduce nimic. */
      if (!cerute || !ts.isStringLiteralLike(cerute)) {
        if (select && !doarNumara) vinovati.push(`${cale}:${lant.rand} cere coloane pe care proba nu le poate citi (${cerute?.getText() ?? "toate"})`);
        continue;
      }
      if (cerute.text.trim() === "*" && !doarNumara) vinovati.push(`${cale}:${lant.rand} cere tot randul (\`*\`), deci si planul`);
      for (const c of COLOANE) if (pomeneste(cerute.text, c)) vinovati.push(`${cale}:${lant.rand} citeste \`${c}\` de pe cont`);
      /* Si filtrele: `.eq("plan", ...)`, `.in("plan", ...)`, `.lt("plan_expires_at", ...)`. */
      for (const m of lant.metode) {
        const coloana = m.args[0];
        if (m.nume !== "select" && coloana && ts.isStringLiteralLike(coloana) && COLOANE.includes(coloana.text)) {
          vinovati.push(`${cale}:${lant.rand} filtreaza dupa \`${coloana.text}\` de pe cont`);
        }
      }
    }
  }
  assert.deepEqual(vinovati, [], "abonamentul se citeste cu `abonamentulMagazinului` si rudele lui din `lib/abonament/magazin.ts`");
});

test("⚠⚠ nimeni in afara modulului nu SCRIE planul pe cont", () => {
  const vinovati: string[] = [];
  const cuVariabila: Record<string, number> = {};
  for (const { cale, text } of SURSE) {
    if (cale.startsWith(MODUL)) continue;
    for (const lant of lanturile(cale, text, "users_profile")) {
      const scriere = lant.metode.find((m) => ["update", "insert", "upsert"].includes(m.nume));
      if (!scriere) continue;
      /* `{ ... } as never` e tot un obiect scris pe loc. */
      let valoare: ts.Expression | undefined = scriere.args[0];
      while (valoare && (ts.isAsExpression(valoare) || ts.isParenthesizedExpression(valoare))) valoare = valoare.expression;
      if (!valoare || !ts.isObjectLiteralExpression(valoare)) {
        cuVariabila[cale] = (cuVariabila[cale] ?? 0) + 1;
        continue;
      }
      for (const p of valoare.properties) {
        if (ts.isSpreadAssignment(p)) { vinovati.push(`${cale}:${lant.rand} raspandeste un obiect in scriere (\`...\`): cheile nu se pot citi`); continue; }
        const cheie = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : null;
        if (cheie && COLOANE.includes(cheie)) vinovati.push(`${cale}:${lant.rand} scrie \`${cheie}\` pe cont`);
      }
    }
  }
  assert.deepEqual(vinovati, [], "abonamentul se scrie cu `scrieAbonament` + `oglindestePeCont` din `lib/abonament/scriere.ts`");
  assert.deepEqual(cuVariabila, SCRIERI_CU_VARIABILA,
    "o scriere pe `users_profile` cu un obiect dintr-o variabila: citeste-o si, daca nu poarta coloane de abonament, trece-o in lista de sus");
});

test("⚠⚠ nici printr-un lant tinut intr-o VARIABILA: `query = query.eq(\"plan\", ...)`", () => {
  /*
   * Proba de mai sus urmareste lantul scris dintr-o bucata, de la `from("users_profile")`. Un filtru adaugat mai
   * tarziu pe o variabila (`let q = db.from("users_profile").select("id"); if (...) q = q.eq("plan", x)`) nu e in
   * acelasi lant, deci ii scapa. Asa a scapat prima oara filtrul din `api/admin/broadcast`, gasit cu ochiul.
   *
   * Aici se cauta ORICE filtru cu numele unei coloane de abonament al carui lant porneste de la o variabila, in
   * fisierele care citesc `users_profile`. Un filtru pe alt tabel, scris dintr-o bucata (`from("invoices")...
   * .neq("plan", "domain")`), porneste de la `from(...)` si nu e atins.
   */
  const FILTRE = ["eq", "neq", "in", "is", "not", "lt", "lte", "gt", "gte", "order", "filter", "or"];
  const vinovati: string[] = [];
  for (const { cale, text } of SURSE) {
    if (cale.startsWith(MODUL) || !text.includes('from("users_profile")')) continue;
    const sf = ts.createSourceFile(cale, text, ts.ScriptTarget.Latest, true, cale.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const mergi = (nod: ts.Node) => {
      if (ts.isCallExpression(nod) && ts.isPropertyAccessExpression(nod.expression) && FILTRE.includes(nod.expression.name.text)) {
        const coloana = nod.arguments[0];
        if (coloana && ts.isStringLiteralLike(coloana) && COLOANE.includes(coloana.text)) {
          /* Coboara pe lant pana la radacina lui: `from("...")` sau o variabila. */
          let radacina: ts.Expression = nod.expression.expression;
          while (ts.isCallExpression(radacina) && ts.isPropertyAccessExpression(radacina.expression)
            && radacina.expression.name.text !== "from") radacina = radacina.expression.expression;
          const dinFrom = ts.isCallExpression(radacina) && ts.isPropertyAccessExpression(radacina.expression) && radacina.expression.name.text === "from";
          if (!dinFrom) {
            vinovati.push(`${cale}:${sf.getLineAndCharacterOfPosition(nod.getStart()).line + 1} filtreaza dupa \`${coloana.text}\` pe un lant tinut intr-o variabila`);
          }
        }
      }
      ts.forEachChild(nod, mergi);
    };
    mergi(sf);
  }
  assert.deepEqual(vinovati, []);

  /* Martor: forma care a scapat e vazuta. */
  const martor = ts.createSourceFile("m.ts", 'let q = db.from("users_profile").select("id"); q = q.eq("plan", x); const f = db.from("invoices").neq("plan", "domain");', ts.ScriptTarget.Latest, true);
  const gasite: string[] = [];
  const cauta = (nod: ts.Node) => {
    if (ts.isCallExpression(nod) && ts.isPropertyAccessExpression(nod.expression) && FILTRE.includes(nod.expression.name.text)
      && nod.arguments[0] && ts.isStringLiteralLike(nod.arguments[0]) && COLOANE.includes(nod.arguments[0].text)) {
      let radacina: ts.Expression = nod.expression.expression;
      while (ts.isCallExpression(radacina) && ts.isPropertyAccessExpression(radacina.expression)
        && radacina.expression.name.text !== "from") radacina = radacina.expression.expression;
      gasite.push(ts.isCallExpression(radacina) ? "din from" : "din variabila");
    }
    ts.forEachChild(nod, cauta);
  };
  cauta(martor);
  assert.deepEqual(gasite, ["din variabila", "din from"]);
});

test("⚠ tabelul `abonamente_magazin` e atins numai din modul", () => {
  const vinovati = SURSE
    .filter(({ cale }) => !cale.startsWith(MODUL))
    .flatMap(({ cale, text }) => lanturile(cale, text, "abonamente_magazin").map((l) => `${cale}:${l.rand}`));
  assert.deepEqual(vinovati, []);
});

test("martor: proba chiar vede o citire si o scriere de plan cand exista", () => {
  /* Fara martor, o proba care nu mai gaseste nimic (un nume schimbat, o forma noua de lant) ar trece pe veci. */
  const cod = `
    async function f(db: any, id: string) {
      await db.from("users_profile").select("full_name, plan").eq("id", id).single();
      await db.from("users_profile").update({ plan_expires_at: null } as never).eq("id", id);
      await db.from("users_profile").select("id").in("plan", ["basic"]);
    }`;
  const lanturi = lanturile("martor.ts", cod, "users_profile");
  assert.equal(lanturi.length, 3);
  const select = lanturi[0].metode.find((m) => m.nume === "select");
  assert.ok(select && ts.isStringLiteralLike(select.args[0]) && pomeneste(select.args[0].text, "plan"));
  assert.equal(pomeneste("full_name, plan_expires_at", "plan"), false, "`plan` nu se potriveste in mijlocul altui nume");
  assert.equal(lanturi[1].metode[0].nume, "update");
  assert.equal(lanturi[2].metode.find((m) => m.nume === "in")?.args[0].getText(), '"plan"');

  /* Si modulul chiar citeste de pe cont, pentru starea „de pe cont”: daca n-ar gasi nimic nici acolo, proba ar fi oarba. */
  const inModul = SURSE.filter(({ cale }) => cale.startsWith(MODUL)).flatMap(({ cale, text }) => lanturile(cale, text, "users_profile"));
  assert.ok(inModul.length >= 3, `modulul are ${inModul.length} lanturi pe users_profile`);
});

test("⚠ clientul de serviciu de proba nu se pune din niciun fisier al aplicatiei", () => {
  const cine = SURSE.filter(({ cale, text }) => cale !== `${MODUL}serviciu.ts` && text.includes("puneClientulDeServiciuDeProba")).map(({ cale }) => cale);
  assert.deepEqual(cine, [], "e o usa pentru probe: chemata din aplicatie, ar inlocui clientul de serviciu al tuturor citirilor de abonament");
});

test("webhookul Stripe isi scrie abonamentul numai prin cele patru functii ale modulului", () => {
  const ruta = readFileSync(path.join(RADACINA, "src/app/api/stripe/webhook/route.ts"), "utf8");
  for (const [functie, eveniment] of [
    ["laAbonamentNou", "checkout.session.completed"],
    ["laFacturaPlatita", "invoice.payment_succeeded"],
    ["laPlataEsuata", "invoice.payment_failed"],
    ["laAbonamentAnulat", "customer.subscription.deleted"],
  ]) {
    assert.equal(ruta.split(`await ${functie}(admin, `).length - 1, 1, `${functie} se cheama o data, in ramura ${eveniment}`);
    const ramura = ruta.indexOf(`event.type === "${eveniment}"`);
    assert.ok(ramura > 0 && ruta.indexOf(`await ${functie}(admin, `) > ramura, `${functie} sta in ramura ${eveniment}`);
  }
  /* Scrierile de dinainte de E3: pe cont, si suspendarea pe TOATE magazinele contului. */
  assert.doesNotMatch(ruta, /from\("users_profile"\)\.update/);
  assert.doesNotMatch(ruta, /suspended_until[^\n]*\n?[^\n]*\.eq\("user_id"/);
  assert.doesNotMatch(ruta, /from\("businesses"\)\s*\.update/);
  /* O eroare a bazei cere reluarea evenimentului: fiecare ramura intoarce 500 la `eroare`. */
  assert.equal(ruta.split('urmare.fel === "eroare"').length - 1, 4);
});

test("ruta de plata trimite magazinul la Stripe, pe sesiune SI pe abonament", () => {
  const ruta = readFileSync(path.join(RADACINA, "src/app/api/stripe/checkout/route.ts"), "utf8");
  assert.equal(ruta.split("...metadateleMagazinului(magazin)").length - 1, 2, "reinnoirile citesc metadatele abonamentului, nu ale sesiunii");
  assert.match(ruta, /const existingCustomerId = await clientulStripeAlPlatii\(supabase, user\.id, magazin\?\.id \?\? null\);/);
  /* Magazinul numit de pagina trece prin poarta: un magazin strain raspunde „negasit”, nu cade pe altul. */
  assert.match(ruta, /const numit = await magazinulNumit\(supabase, user\.id, business_id, "abonament\.administreaza", COLOANE_MAGAZIN\);/);
  assert.match(ruta, /if \(numit\.fel === "strain"\) return NextResponse\.json\(\{ error: "Magazin negasit\." \}, \{ status: 404 \}\);/);
  /* Din etapa E5 ruta nu mai cade pe magazinul din cookie: fara magazin numit, un cont cu mai multe e refuzat. */
  assert.match(ruta, /if \(numit\.fel === "nenumit"\) return NextResponse\.json\(/);
  assert.doesNotMatch(ruta, /magazinulCurent/);
});
