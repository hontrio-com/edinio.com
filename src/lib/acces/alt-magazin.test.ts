import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { CALE_ALT_MAGAZIN, adresaTrecerii, caleaDeIntoarcere, magazinulTrecerii } from "./alt-magazin";

/*
 * „Lucrul acesta e din alt magazin al tau” (etapa E5 din docs/magazine-si-roluri/PLAN.md): trecerea in magazinul unei
 * comenzi deschise dupa identificator, cu intoarcere la ea.
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");
const MAGAZIN = "de000000-0002-4000-8000-000000000001";

test("calea de intoarcere: o pagina din panou se pastreaza intreaga, cu tot cu parametri", () => {
  for (const buna of [
    "/dashboard",
    "/dashboard/orders/4c10740f-df21-4c1d-b111-746d1b0f68d5",
    "/dashboard/orders/4c10740f-df21-4c1d-b111-746d1b0f68d5?lista=pagina%3D2",
    "/dashboard/pages/forms/abc#campuri",
    "/dashboard?tur=actualizare",
  ]) assert.equal(caleaDeIntoarcere(buna), buna, buna);
  assert.equal(caleaDeIntoarcere("  /dashboard/orders  "), "/dashboard/orders", "spatiile de la capete se taie");
});

test("⚠⚠ calea de intoarcere nu scoate omul de pe site si nici din panou: orice altceva devine `/dashboard`", () => {
  for (const rea of [
    undefined, null, 5, {}, [], "",
    "https://alt-site.ro/dashboard",          // alta gazda
    "//alt-site.ro/dashboard",                // gazda fara protocol
    "/dashboard//alt-site.ro",                // doua bare in interior
    "/dashboard\\alt-site.ro",                // bara inversa, citita de browsere ca `/`
    "/\\alt-site.ro",
    "javascript:alert(1)",
    "/login",                                 // de pe site, dar din afara panoului
    "/admin",
    "/dashboardul-altcuiva",                  // doar incepe la fel
    "dashboard/orders",                       // relativa
    "/dashboard/\tx",                         // caracter de control
    "/dashboard/\nx",
    `/dashboard/${"a".repeat(600)}`,          // prea lunga
    CALE_ALT_MAGAZIN,                         // trecerea insasi: o bucla
    `${CALE_ALT_MAGAZIN}?magazin=${MAGAZIN}`,
    `${CALE_ALT_MAGAZIN}/x`,
  ]) assert.equal(caleaDeIntoarcere(rea), "/dashboard", JSON.stringify(rea));
});

test("adresa trecerii poarta magazinul si calea, amandoua codate; o cale rea pleaca drept `/dashboard`", () => {
  assert.equal(
    adresaTrecerii(MAGAZIN, "/dashboard/orders/x?lista=a%3D1"),
    `/dashboard/alt-magazin?magazin=${MAGAZIN}&inapoi=${encodeURIComponent("/dashboard/orders/x?lista=a%3D1")}`,
  );
  assert.equal(adresaTrecerii(MAGAZIN, "//alt-site.ro"), `/dashboard/alt-magazin?magazin=${MAGAZIN}&inapoi=%2Fdashboard`);
  /* Dus-intors prin adresa: ce pleaca e ce ajunge. */
  const u = new URL(adresaTrecerii(MAGAZIN, "/dashboard/orders/x?lista=a%3D1&q=ă"), "https://www.edinio.com");
  assert.equal(u.searchParams.get("magazin"), MAGAZIN);
  assert.equal(caleaDeIntoarcere(u.searchParams.get("inapoi")), "/dashboard/orders/x?lista=a%3D1&q=ă");
});

test("magazinul trecerii: doar un identificator intreg", () => {
  assert.equal(magazinulTrecerii(MAGAZIN), MAGAZIN);
  for (const rau of [undefined, null, "", "x", `${MAGAZIN} `, `${MAGAZIN},y`, 5, [MAGAZIN]]) assert.equal(magazinulTrecerii(rau), null, JSON.stringify(rau));
});

// ───────────────────────────── paginile ─────────────────────────────

test("⚠⚠ pagina trecerii: magazinul trece prin poarta, calea prin regula ei, si nu se scrie nimic la incarcare", () => {
  const pagina = citeste("src/app/(dashboard)/dashboard/alt-magazin/page.tsx");
  assert.match(pagina, /const cale = caleaDeIntoarcere\(inapoi\);/);
  assert.match(pagina, /const id = magazinulTrecerii\(cerut\);\s*if \(!id\) redirect\("\/dashboard"\);/);
  assert.match(pagina, /magazinulMeuSauNimic\(supabase, user\.id, id, ORICE_MEMBRU, "id, store_name, business_name"\)/);
  assert.match(pagina, /if \(!magazin\) redirect\("\/dashboard"\);/, "un magazin strain nu primeste trecerea");
  /* Browserul e deja in magazin: direct la pagina, fara inca o trecere (altfel adresa redeschisa ar invarti rotita). */
  assert.match(pagina, /if \(curent\?\.id === magazin\.id\) redirect\(cale\);/);
  /* Pagina de server nu scrie cookie-ul; componenta primeste magazinul VERIFICAT si calea curatata. */
  assert.doesNotMatch(pagina, /cookies\(\)|\.set\(/);
  assert.match(pagina, /<TreceInMagazin magazin=\{magazin\.id\} nume=\{numeleMagazinului\(magazin\)\} inapoi=\{cale\} \/>/);

  const trecere = citeste("src/components/dashboard/TreceInMagazin.tsx");
  assert.match(trecere, /alegeMagazinul\(magazin\)\s*\.then\(\(r\) => \{\s*if \("error" in r\) \{ setEroare\(r\.error\); return; \}/, "un refuz al serverului lasa un mesaj, nu o rotita");
  assert.match(trecere, /window\.location\.assign\(new URL\(inapoi, window\.location\.origin\)\);/);
});

test("⚠ comanda si formularul, deschise dupa identificator, se arata doar in cadrul magazinului lor", () => {
  const comanda = citeste("src/app/(dashboard)/dashboard/orders/[orderId]/page.tsx");
  /* Intai dovada pe server ca magazinul comenzii e al omului, apoi paza de asezare. */
  const iDovada = comanda.indexOf("magazinulMeu(supabase, user.id, order.business_id,");
  const iNegasit = comanda.indexOf("if (!biz) notFound();");
  const iPaza = comanda.indexOf("<DoarInMagazinul magazin={biz.id} cale={`/dashboard/orders/${orderId}`}>");
  assert.ok(iDovada > 0 && iNegasit > iDovada && iPaza > iNegasit);

  const formular = citeste("src/app/(dashboard)/dashboard/pages/forms/[formId]/page.tsx");
  assert.match(formular, /<DoarInMagazinul magazin=\{business\.id\} cale=\{`\/dashboard\/pages\/forms\/\$\{formId\}`\}>/);

  const paza = citeste("src/components/dashboard/DoarInMagazinul.tsx");
  /* Se compara cu magazinul CADRULUI; in afara cadrului (fara magazin) pagina se arata. */
  assert.match(paza, /const alCadrului = useMagazinCurent\(\);\s*const inAltMagazin = alCadrului !== null && alCadrului !== magazin;/);
  assert.match(paza, /if \(!inAltMagazin\) return <>\{children\}<\/>;/);
  /* In alt magazin, copiii NU se deseneaza (nici pe server): comanda nu clipeste sub numele celuilalt magazin. */
  const iAsteptare = paza.indexOf('<p className="text-sm text-muted-foreground">Pagina e din alt magazin al tău.');
  assert.ok(iAsteptare > paza.indexOf("if (!inAltMagazin) return <>{children}</>;"));
  assert.match(paza, /window\.location\.replace\(new URL\(adresaTrecerii\(magazin, cale\), window\.location\.origin\)\);/);
});

test("recensamant: paginile din panou care deschid un lucru din ORICE magazin al omului sunt cele doua pazite", () => {
  /*
   * Celelalte pagini cu identificator in adresa (produs, pachet, oferta, fisa de client) cauta lucrul in magazinul
   * CURENT, deci unul din alt magazin raspunde „negasit”. O pagina noua care isi ia magazinul din lucru
   * (`magazinulMeu(..., x.business_id)`) trebuie sa primeasca si paza.
   */
  const gasite: string[] = [];
  const cauta = (dosar: string) => {
    for (const e of readdirSync(dosar, { withFileTypes: true })) {
      const cale = path.join(dosar, e.name);
      if (e.isDirectory()) cauta(cale);
      else if (e.name === "page.tsx") {
        const text = readFileSync(cale, "utf8");
        if (/magazinulMeu(?:SauNimic)?\(supabase, user\.id, \w+\.business_id\b/.test(text)) {
          const relativ = path.relative(RADACINA, cale).replace(/\\/g, "/");
          gasite.push(`${relativ}${text.includes("<DoarInMagazinul ") ? "" : " (FARA PAZA)"}`);
        }
      }
    }
  };
  cauta(path.join(RADACINA, "src/app/(dashboard)"));
  assert.deepEqual(gasite.sort(), [
    "src/app/(dashboard)/dashboard/orders/[orderId]/page.tsx",
    "src/app/(dashboard)/dashboard/pages/forms/[formId]/page.tsx",
  ]);
});
