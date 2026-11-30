import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { PLAN_PRICES } from "@/lib/plans";
import { PLANURI_DE_ALES, PUNCTE_COMUNE, ePlanDeAles } from "./planuri";
import {
  CHEIE_CIORNA_MAGAZIN_NOU, ciornaMagazinNouCompleta, citesteCiornaMagazinNou, scrieCiornaMagazinNou, stergeCiornaMagazinNou,
} from "./ciorna";

/*
 * „ADAUGĂ UN MAGAZIN” (etapa E5 din docs/magazine-si-roluri/PLAN.md): planurile, ciorna din browser si portile de pe
 * server. Drumul intreg (datele, plata, crearea, saltul) e probat in browser, pe baza demo; aici stau regulile lui.
 */

const RADACINA = process.cwd();
const citeste = (cale: string) => readFileSync(path.join(RADACINA, cale), "utf8");

// ───────────────────────────── planurile ─────────────────────────────

test("al doilea magazin plateste un abonament intreg: aceleasi planuri si preturi ca la inscriere", () => {
  assert.deepEqual(PLANURI_DE_ALES.map((p) => p.id), ["basic", "premium", "ultra"]);
  for (const p of PLANURI_DE_ALES) assert.equal(p.price, PLAN_PRICES[p.id], `${p.id}: pretul aratat nu e cel din PLAN_PRICES`);

  /* Pagina de inscriere isi are lista scrisa in ea: cele doua trebuie sa spuna acelasi lucru. */
  const inscriere = citeste("src/app/(onboarding)/onboarding/plan/page.tsx");
  for (const p of PLANURI_DE_ALES) {
    const puncte = p.puncte.map((x) => `"${x}"`).join(", ");
    assert.ok(
      inscriere.includes(`{ id: "${p.id}", name: "${p.name}", price: ${p.price}, pentru: "${p.pentru}", puncte: [${puncte}] }`),
      `planul ${p.id} de la „Adaugă un magazin” nu mai e cel de la inscriere`,
    );
  }
  for (const punct of PUNCTE_COMUNE) assert.ok(inscriere.includes(`"${punct}"`), punct);

  assert.equal(ePlanDeAles("premium"), true);
  for (const rau of ["free", "trial", "", null, undefined, 5, "Premium"]) assert.equal(ePlanDeAles(rau), false, String(rau));
});

// ───────────────────────────── ciorna din browser ─────────────────────────────

function depozit(initial: Record<string, string> = {}) {
  const date = new Map(Object.entries(initial));
  return {
    date,
    getItem: (k: string) => date.get(k) ?? null,
    setItem: (k: string, v: string) => { date.set(k, v); },
    removeItem: (k: string) => { date.delete(k); },
  };
}

const EU = "cont-eu";
const ALTUL = "cont-altul";

test("ciorna se scrie in ambele depozite si se citeste din primul care o are", () => {
  const fila = depozit();
  const browser = depozit();
  scrieCiornaMagazinNou(EU, { nume: "Florăria Mirei", adresa: "floraria-mirei" }, [fila, browser]);
  scrieCiornaMagazinNou(EU, { telefon: "0722123456" }, [fila, browser]);

  const asteptata = { cont: EU, nume: "Florăria Mirei", adresa: "floraria-mirei", telefon: "0722123456" };
  assert.deepEqual(JSON.parse(fila.date.get(CHEIE_CIORNA_MAGAZIN_NOU)!), asteptata);
  assert.deepEqual(JSON.parse(browser.date.get(CHEIE_CIORNA_MAGAZIN_NOU)!), asteptata);
  assert.deepEqual(citesteCiornaMagazinNou(EU, [fila, browser]), asteptata);
  /* O fila noua (depozitul filei e gol): ciorna vine din cel al browserului. */
  assert.deepEqual(citesteCiornaMagazinNou(EU, [depozit(), browser]), asteptata);
  assert.equal(ciornaMagazinNouCompleta(citesteCiornaMagazinNou(EU, [fila, browser])), true);

  stergeCiornaMagazinNou([fila, browser]);
  assert.equal(citesteCiornaMagazinNou(EU, [fila, browser]), null);
});

test("⚠⚠ ciorna e a UNUI cont: scrisa de altul, nu se citeste si nu se completeaza, se inlocuieste", () => {
  const browser = depozit();
  scrieCiornaMagazinNou(ALTUL, { nume: "Magazinul altcuiva", adresa: "al-altcuiva", telefon: "0700000000" }, [browser]);

  assert.equal(citesteCiornaMagazinNou(EU, [browser]), null, "magazinul meu ar fi pornit cu numele scris de alt om");
  scrieCiornaMagazinNou(EU, { nume: "Al meu" }, [browser]);
  assert.deepEqual(citesteCiornaMagazinNou(EU, [browser]), { cont: EU, nume: "Al meu" }, "adresa si telefonul celuilalt nu se mostenesc");
  assert.equal(citesteCiornaMagazinNou(ALTUL, [browser]), null);
});

test("ciorna intreaga inseamna: cont, nume de cel putin doua litere, adresa de cel putin trei, telefon", () => {
  const buna = { cont: EU, nume: "Ab", adresa: "abc", telefon: "0722123456" };
  assert.equal(ciornaMagazinNouCompleta(buna), true);
  for (const lipsa of [
    null, {}, { ...buna, cont: "" }, { ...buna, nume: " A " }, { ...buna, adresa: "ab" }, { ...buna, telefon: "" },
    { ...buna, nume: undefined }, { ...buna, adresa: 5 as never },
  ]) assert.equal(ciornaMagazinNouCompleta(lipsa as never), false, JSON.stringify(lipsa));
});

test("un depozit stricat sau interzis nu opreste nimic: se citeste si se scrie in celalalt", () => {
  const stricat = depozit({ [CHEIE_CIORNA_MAGAZIN_NOU]: "{nu e json" });
  const lista = depozit({ [CHEIE_CIORNA_MAGAZIN_NOU]: "[1,2]" });
  const bun = depozit();
  const interzis = {
    getItem: () => { throw new Error("interzis"); },
    setItem: () => { throw new Error("plin"); },
    removeItem: () => { throw new Error("interzis"); },
  };
  assert.equal(citesteCiornaMagazinNou(EU, [stricat, lista, interzis]), null);
  scrieCiornaMagazinNou(EU, { nume: "Al meu" }, [interzis, bun]);
  assert.deepEqual(citesteCiornaMagazinNou(EU, [interzis, bun]), { cont: EU, nume: "Al meu" });
  assert.doesNotThrow(() => stergeCiornaMagazinNou([interzis, bun]));
  assert.equal(bun.date.size, 0);
  /* Alta cheie decat a inscrierii: cele doua drumuri nu se calca. */
  assert.notEqual(CHEIE_CIORNA_MAGAZIN_NOU, "onboarding_details");
});

// ───────────────────────────── portile de pe server ─────────────────────────────

test("⚠⚠ pagina „Adaugă un magazin” se deschide doar conturilor numite, si niciodata in impersonare", () => {
  const pagina = citeste("src/app/(dashboard)/dashboard/magazin-nou/page.tsx");
  const iOm = pagina.indexOf('if (!user) redirect("/login");');
  const iImpersonare = pagina.indexOf('if ((await cookies()).get(COOKIE_IMPERSONARE)?.value != null) redirect("/dashboard");');
  const iFunctie = pagina.indexOf("if (!poateAdaugaMagazine(user.id)) {");
  const iCitire = pagina.indexOf("await abonamentulInAsteptare(");
  assert.ok(iOm > 0 && iImpersonare > iOm && iFunctie > iImpersonare && iCitire > iFunctie, "portile stau inaintea oricarei citiri");
  /*
   * Din etapa E8: un cont NENUMIT trece doar daca n-are inca niciun magazin al lui (un om care e doar membru intr-o
   * echipa isi deschide PRIMUL magazin). „Nu stiu cate are” inchide pagina.
   */
  const ramura = pagina.slice(iFunctie, iCitire);
  assert.match(ramura, /const \{ data: aleLui, error \} = await magazineleContului\(supabase, user\.id, "id"\);/);
  assert.match(ramura, /if \(error \|\| \(aleLui \?\? \[\]\)\.length > 0\) redirect\("\/dashboard"\);/);
  /* Un abonament care asteapta conteaza doar daca e platit si neexpirat. */
  assert.match(pagina, /const platitDeja = asteapta && eAbonamentPlatitActiv\(asteapta\) \? asteapta\.plan : null;/);
  /* Intoarcerea de la plata cere si identificatorul sesiunii: fara el, serverul n-are ce intreba la Stripe. */
  assert.match(pagina, /success === "1" && typeof sid === "string" && sid/);
});

test("⚠⚠ `createBusiness`: un cont care are deja un magazin mai deschide unul doar cu functia pornita, si se intreaba INAINTE de plata", () => {
  const actiune = citeste("src/lib/actions/business.actions.ts");
  const corp = actiune.slice(actiune.indexOf("export async function createBusiness("), actiune.indexOf("export async function updateBusiness("));
  const iPoarta = corp.indexOf("const areMagazin = await magazinulNumit(supabase, user.id, undefined, DOAR_PROPRIETARUL);");
  const iPlata = corp.indexOf("await aduSiVerificaPlata(data.sesiuneStripe, user.id)");
  const iScriere = corp.indexOf('.from("businesses")\n    .insert({');
  assert.ok(iPoarta > 0 && iPlata > iPoarta && iScriere > iPlata, "poarta, apoi plata, apoi scrierea");
  assert.match(corp, /if \(areMagazin\.fel !== "fara-magazin" && !poateAdaugaMagazine\(user\.id\)\) \{\s*return \{ error: "Contul tău are deja un magazin\." \};/);
  /* „Nu stiu” nu e „n-are magazin”: o citire cazuta nu deschide un al doilea magazin pe usa din dos. */
  assert.match(corp, /if \(areMagazin\.fel === "eroare"\) return \{ error: /);
});

test("⚠⚠ ruta de plata: poarta functiei sta inaintea pretului, iar intoarcerea duce inapoi la pagina, cu sesiunea", () => {
  const ruta = citeste("src/app/api/stripe/checkout/route.ts");
  const iPoarta = ruta.indexOf("if (magazin_nou === true) {\n    const areMagazin = await magazinulNumit(supabase, user.id, undefined, DOAR_PROPRIETARUL);");
  const iPret = ruta.indexOf("const priceId = getPriceId(plan, interval);");
  assert.ok(iPoarta > 0 && iPret > iPoarta, "intai „are voie contul?”, apoi „e bun planul?”");
  assert.match(ruta, /if \(areMagazin\.fel !== "fara-magazin" && !poateAdaugaMagazine\(user\.id\)\) \{\s*return NextResponse\.json\(\{ error: "Contul tau are deja un magazin\." \}, \{ status: 403 \}\);/);
  assert.match(ruta, /return_to === "magazin-nou" \? `\$\{siteUrl\}\/dashboard\/magazin-nou\?success=1&sid=\{CHECKOUT_SESSION_ID\}`/);
  assert.match(ruta, /return_to === "magazin-nou" \? `\$\{siteUrl\}\/dashboard\/magazin-nou\?cancelled=1`/);
});

// ───────────────────────────── pagina din panou ─────────────────────────────

test("plata pleaca pentru un magazin NOU si se intoarce la pagina; crearea trece prin server, apoi browserul sare in magazin", () => {
  const pagina = citeste("src/components/dashboard/AdaugaMagazin.tsx");
  assert.match(pagina, /plata\.asteapta\(\{ plan, interval, return_to: "magazin-nou", magazin_nou: true \}\)/);
  /* Adresa de plata e a lui Stripe: se deschide cu o incarcare, nu se scrie nicio stare dupa. */
  assert.match(pagina, /window\.location\.assign\(pornita\.url\);/);

  const creare = pagina.slice(pagina.indexOf("async function creeazaMagazinul("), pagina.indexOf("interface Proprietati"));
  const iCreare = creare.indexOf("createBusiness({");
  const iCiorna = creare.indexOf("stergeCiornaMagazinNou();");
  const iAlegere = creare.indexOf("await alegeMagazinul(magazinNou)");
  assert.ok(iCreare > 0 && iCiorna > iCreare && iAlegere > iCiorna, "magazinul se creeaza, ciorna se sterge, apoi se alege magazinul nou");
  /* Sesiunea e doar un identificator dus la server; planul nu se trimite niciodata din browser. */
  assert.match(creare, /sesiuneStripe: sesiune \?\? undefined,/);
  assert.doesNotMatch(creare, /\bplan:/);
  /* Cand Stripe nu raspunde, se reia crearea; omul nu e trimis iar la plata. */
  assert.match(creare, /for \(const pauza of PAUZE_CONFIRMARE\) \{\s*if \(!\("plataNeconfirmata" in raspuns && raspuns\.plataNeconfirmata\)\) break;/);
  assert.match(creare, /if \("plataNeconfirmata" in raspuns && raspuns\.plataNeconfirmata\) return \{ fel: "neconfirmat" \};/);
});

test("⚠ cu plata facuta (intoarcere sau abonament care asteapta), formularul creeaza direct: nu mai arata planurile", () => {
  const pagina = citeste("src/components/dashboard/AdaugaMagazin.tsx");
  assert.match(pagina, /const platit = sesiune !== null \|\| platitDeja !== null;/);
  assert.match(pagina, /if \(platit\) \{ pornesteCrearea\(\); return; \}\s*setPas\("plan"\);/);
  /* Dupa plata, fara ciorna in browser (alt calculator): se cer datele, nu o plata noua. */
  assert.match(pagina, /sesiune && ciornaIntreaga \? "creare" : intoarcere\?\.fel === "anulat" && ciornaIntreaga \? "plan" : "date"/);
});

test("⚠ in panou nu se masoara nimic: pagina nu atinge masuratoarea de la inscriere", () => {
  const pagina = citeste("src/components/dashboard/AdaugaMagazin.tsx");
  const cod = pagina.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const interzis of ["edinio-marketing", "urmareste(", "UrmaPasOnboarding", "trackOnboardingStep", "onboarding_details"]) {
    assert.ok(!cod.includes(interzis), `pagina foloseste „${interzis}”`);
  }
});
