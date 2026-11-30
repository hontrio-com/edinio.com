import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { client } from "@/lib/abonament/baza-de-proba";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import { scenaEchipei, type Scena } from "./baza-de-proba";
import { ZILE_INVITATIE, amprentaJetonului, eJeton, expirareaInvitatiei, jetonNou } from "./jeton";
import {
  COOKIE_INVITATIE, OPTIUNI_COOKIE_INVITATIE, caleaInvitatiei, caleaInvitatieiInAsteptare, jetonulDinCale,
} from "./invitatie-in-asteptare";
import { acceptaInvitatia, citesteInvitatia, mesajulRefuzului } from "./invitatie";

/*
 * INVITATIA: jetonul, citirea ei si acceptarea (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.6 si lista
 * de atac 8.7: „invitatie folosita a doua oara, expirata, sau cu alta adresa”).
 *
 * Acceptarea insasi (verificarile, folosirea unica, randul de membru) o face baza, intr-o tranzactie, si se probeaza
 * pe baza adevarata: `scripts/tests/proba-echipa.sql`. Aici: ce pleaca spre baza si cum se citeste raspunsul ei.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8");
const ACUM = new Date("2026-12-01T10:00:00.000Z");

test("jetonul: 256 de biti, alt jeton de fiecare data, amprenta sha256", () => {
  const a = jetonNou();
  const b = jetonNou();
  assert.ok(eJeton(a) && eJeton(b));
  assert.equal(a.length, 43, "32 de octeti scrisi cu alfabetul sigur pentru adrese");
  assert.notEqual(a, b);
  assert.match(amprentaJetonului(a), /^[0-9a-f]{64}$/);
  assert.equal(amprentaJetonului(a), amprentaJetonului(a));
  assert.notEqual(amprentaJetonului(a), amprentaJetonului(b));
  assert.equal(amprentaJetonului("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "chiar sha256");
  assert.equal(ZILE_INVITATIE, 7);
  assert.equal(expirareaInvitatiei(ACUM).toISOString(), "2026-12-08T10:00:00.000Z");
});

test("forma unui jeton: tot ce nu arata a jeton e respins", () => {
  for (const stricat of ["", "abc", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}/`, `${"a".repeat(42)}.`, `${"a".repeat(42)} `, null, undefined, 7, {}, ["a".repeat(43)]]) {
    assert.equal(eJeton(stricat), false, String(stricat));
  }
  assert.equal(eJeton("A-b_9".repeat(8) + "abc"), true);
});

test("adresa de intoarcere se face doar dintr-un jeton: nu poate trimite omul in alta parte", () => {
  const jeton = jetonNou();
  assert.equal(caleaInvitatiei(jeton), `/invitatie/${jeton}`);
  assert.equal(caleaInvitatieiInAsteptare(jeton), `/invitatie/${jeton}`);
  for (const rau of [undefined, null, "", "//rau.exemplu", "https://rau.exemplu", "/dashboard", "../admin", `${jeton}/../../admin`, `${jeton}?x=1`, `${jeton}#x`, ` ${jeton}`]) {
    assert.equal(caleaInvitatieiInAsteptare(rau), null, String(rau));
  }
  assert.equal(jetonulDinCale(`/invitatie/${jeton}`), jeton);
  assert.equal(jetonulDinCale(`/invitatie/${jeton}/`), jeton);
  for (const cale of ["/invitatie", "/invitatie/", "/invitatie/scurt", `/invitatie/${jeton}/altceva`, `/dashboard/invitatie/${jeton}`, `/invitatii/${jeton}`, "/"]) {
    assert.equal(jetonulDinCale(cale), null, cale);
  }
  assert.equal(COOKIE_INVITATIE, "edinio_invitatie");
  assert.deepEqual(
    { httpOnly: OPTIUNI_COOKIE_INVITATIE.httpOnly, sameSite: OPTIUNI_COOKIE_INVITATIE.sameSite, path: OPTIUNI_COOKIE_INVITATIE.path, maxAge: OPTIUNI_COOKIE_INVITATIE.maxAge },
    { httpOnly: true, sameSite: "lax", path: "/", maxAge: 3600 },
  );
});

/** O invitatie in magazinul scenei, cu jetonul ei. */
async function invitatie(s: Scena, campuri: Rand = {}): Promise<string> {
  const jeton = jetonNou();
  await s.baza.from("invitatii_magazin").insert({
    business_id: s.magazin, email: "invitat@exemplu.ro", rol_id: s.rol.manager, amprenta_jeton: amprentaJetonului(jeton),
    invitat_de: s.proprietar, expira_la: new Date(ACUM.getTime() + 3600_000).toISOString(), ...campuri,
  });
  return jeton;
}

test("citirea unei invitatii: magazinul, rolul, cine a invitat si starea ei", async () => {
  const s = await scenaEchipei();
  const admin = client(s.baza);
  const jeton = await invitatie(s);
  assert.deepEqual(await citesteInvitatia(admin, jeton, ACUM), {
    stare: "deschisa", email: "invitat@exemplu.ro", magazinId: s.magazin, magazin: "Casa Probei", rol: "Manager",
    invitatDe: "Ana Proprietar", acceptataDe: null,
  });

  const expirata = await invitatie(s, { email: "a@x.ro", expira_la: new Date(ACUM.getTime() - 1).toISOString() });
  assert.equal((await citesteInvitatia(admin, expirata, ACUM))?.stare, "expirata");
  const laLimita = await invitatie(s, { email: "b@x.ro", expira_la: ACUM.toISOString() });
  assert.equal((await citesteInvitatia(admin, laLimita, ACUM))?.stare, "expirata", "clipa expirarii e deja expirata, ca in baza");
  const revocata = await invitatie(s, { email: "c@x.ro", revocata_la: ACUM.toISOString() });
  assert.equal((await citesteInvitatia(admin, revocata, ACUM))?.stare, "revocata");
  const folosita = await invitatie(s, { email: "d@x.ro", acceptata_la: ACUM.toISOString(), acceptata_de: s.om.manager });
  assert.deepEqual([(await citesteInvitatia(admin, folosita, ACUM))?.stare, (await citesteInvitatia(admin, folosita, ACUM))?.acceptataDe], ["folosita", s.om.manager]);
  /* Retrasa bate expirata: omului i se spune ca a fost retrasa, nu ca a intarziat. */
  const amandoua = await invitatie(s, { email: "e@x.ro", revocata_la: ACUM.toISOString(), expira_la: new Date(ACUM.getTime() - 1).toISOString() });
  assert.equal((await citesteInvitatia(admin, amandoua, ACUM))?.stare, "revocata");
  /* Cel care a invitat nu mai are cont: invitatia se citeste, fara nume. */
  const faraInvitator = await invitatie(s, { email: "f@x.ro", invitat_de: null });
  assert.equal((await citesteInvitatia(admin, faraInvitator, ACUM))?.invitatDe, "");
});

test("un jeton necunoscut nu gaseste nimic, iar unul care nu arata a jeton nici nu ajunge la baza", async () => {
  const s = await scenaEchipei();
  const admin = client(s.baza);
  await invitatie(s);
  assert.equal(await citesteInvitatia(admin, jetonNou(), ACUM), null);
  const inainte = s.baza.jurnal.length;
  for (const stricat of ["", "abc", null, undefined, {}, "' or 1=1 --"]) assert.equal(await citesteInvitatia(admin, stricat, ACUM), null);
  assert.equal(s.baza.jurnal.length, inainte, "nicio interogare n-a plecat");
});

test("acceptarea trimite bazei AMPRENTA jetonului si adresa contului, si ii citeste raspunsul", async () => {
  const s = await scenaEchipei();
  const chemari: Rand[] = [];
  let raspuns: unknown = { stare: "acceptata", magazin: s.magazin };
  s.baza.functie("accepta_invitatia_in_echipa", (argumente) => { chemari.push(argumente); return raspuns; });
  const admin = client(s.baza);
  const jeton = jetonNou();
  const cont = { id: s.om.manager, email: "Om@Exemplu.RO" };

  assert.deepEqual(await acceptaInvitatia(admin, jeton, cont), { stare: "acceptata", magazinId: s.magazin });
  assert.deepEqual(chemari, [{ p_amprenta: amprentaJetonului(jeton), p_cont: s.om.manager, p_email: "Om@Exemplu.RO" }]);
  assert.ok(!JSON.stringify(chemari).includes(jeton), "jetonul insusi nu pleaca spre baza");

  raspuns = { stare: "deja_membru", magazin: s.magazin };
  assert.deepEqual(await acceptaInvitatia(admin, jeton, cont), { stare: "deja_membru", magazinId: s.magazin });
  for (const stare of ["negasita", "revocata", "folosita", "expirata", "alta_adresa", "proprietar"] as const) {
    raspuns = { stare, magazin: s.magazin };
    assert.deepEqual(await acceptaInvitatia(admin, jeton, cont), { stare }, stare);
  }
});

test("acceptarea nu ia de bun un raspuns pe care nu-l intelege, si nu cheama baza fara jeton ori fara adresa", async () => {
  const s = await scenaEchipei();
  let chemata = 0;
  let raspuns: unknown = null;
  s.baza.functie("accepta_invitatia_in_echipa", () => { chemata++; return raspuns; });
  const admin = client(s.baza);
  const jeton = jetonNou();
  const cont = { id: s.om.manager, email: "om@exemplu.ro" };

  for (const ciudat of [null, "acceptata", [], { stare: "acceptata" }, { stare: "acceptata", magazin: 7 }, { stare: "altceva", magazin: s.magazin }, { magazin: s.magazin }]) {
    raspuns = ciudat;
    assert.deepEqual(await acceptaInvitatia(admin, jeton, cont), { stare: "eroare" }, JSON.stringify(ciudat));
  }
  s.baza.cadeFunctia("accepta_invitatia_in_echipa");
  assert.deepEqual(await acceptaInvitatia(admin, jeton, cont), { stare: "eroare" }, "baza n-a raspuns");

  const inainte = chemata;
  assert.deepEqual(await acceptaInvitatia(admin, "nu-e-jeton", cont), { stare: "negasita" });
  assert.deepEqual(await acceptaInvitatia(admin, jeton, { id: s.om.manager, email: null }), { stare: "alta_adresa" });
  assert.deepEqual(await acceptaInvitatia(admin, jeton, { id: s.om.manager, email: "" }), { stare: "alta_adresa" });
  assert.equal(chemata, inainte, "functia bazei n-a fost chemata");
});

test("fiecare refuz are un text pentru om", () => {
  const texte = (["negasita", "revocata", "folosita", "expirata", "alta_adresa", "proprietar", "eroare"] as const).map(mesajulRefuzului);
  assert.equal(new Set(texte).size, texte.length, "texte diferite");
  for (const t of texte) assert.ok(t.length > 20 && !t.includes(String.fromCharCode(0x2014)), "fara liniuta lunga");
  assert.match(mesajulRefuzului("alta_adresa"), /altă adresă de e-mail/);
});

// ───────────────────────────── cum e legata in aplicatie ─────────────────────────────

test("pagina invitatiei nu incarca niciun script strain si nu-si trimite adresa mai departe", () => {
  const invelis = sursa("src/app/invitatie/layout.tsx");
  assert.match(invelis, /referrer: "no-referrer"/);
  assert.match(invelis, /robots: \{ index: false, follow: false \}/);
  const importuri = [...invelis.matchAll(/^import .* from "([^"]+)";?$/gm)].map((m) => m[1]);
  assert.deepEqual(importuri.sort(), ["../fonturi", "next"], "doar foaia de stil, tipul si fontul");
  for (const fisier of ["src/app/invitatie/[jeton]/page.tsx", "src/app/invitatie/[jeton]/InvitatieClient.tsx"]) {
    const text = sursa(fisier);
    assert.doesNotMatch(text, /edinio-marketing|EtichetaGa4|MetaPixel|TikTokPixel|next\/script|<script/i, fisier);
  }
});

test("pagina invitatiei doar ARATA: acceptarea e o apasare a omului, nu o deschidere de legatura", () => {
  const pagina = sursa("src/app/invitatie/[jeton]/page.tsx");
  assert.match(pagina, /citesteInvitatia\(createAdminClient\(\), jeton\)/);
  assert.doesNotMatch(pagina, /acceptaInvitatia|\.rpc\(|\.insert\(|\.update\(|\.delete\(/, "pagina nu scrie nimic");
  assert.match(pagina, /if \(user && \(await sesiuneCurentaNeconfirmata\(user\.id\)\)\) redirect\("\/login\/mfa"\);/);
  /* Adresa contului se compara cu a invitatiei fara sa conteze literele mari; adevarul il spune apoi baza. */
  assert.match(pagina, /\(user\.email \?\? ""\)\.trim\(\)\.toLowerCase\(\) === invitatie\.email/);

  const actiuni = sursa("src/lib/actions/invitatie.actions.ts");
  /* Adresa contului care accepta vine din SESIUNE; a contului nou, din INVITATIE. Niciuna din formular. */
  assert.match(actiuni, /acceptaInvitatia\(createAdminClient\(\), jeton, \{ id: user\.id, email: user\.email \}\)/);
  assert.match(actiuni, /signUp\(\{\s*email: invitatie\.email,/);
  assert.match(actiuni, /acceptaInvitatia\(admin, jeton, \{ id: cont\.user\.id, email: invitatie\.email \}\)/);
  assert.doesNotMatch(actiuni, /date\.email|email: date/, "formularul nu poate alege adresa contului");
  /* Cookie-ul magazinului il scrie doar comutatorul: aici se intoarce identificatorul. */
  assert.doesNotMatch(actiuni, /COOKIE_MAGAZIN/);
});

test("dupa intrarea in cont, omul cu o invitatie deschisa in browser se intoarce la ea (parola, cod, Google, inregistrare)", () => {
  const strat = sursa("src/lib/supabase/middleware.ts");
  assert.match(strat, /const jetonInvitatie = request\.method === "GET" \? jetonulDinCale\(pathname\) : null;/);
  assert.match(strat, /if \(jetonInvitatie\) supabaseResponse\.cookies\.set\(COOKIE_INVITATIE, jetonInvitatie, OPTIUNI_COOKIE_INVITATIE\);/);

  const intrare = sursa("src/lib/actions/auth.actions.ts");
  const login = intrare.slice(intrare.indexOf("export async function login("), intrare.indexOf("export async function sendMfaOtp("));
  const iInvitatie = login.indexOf("const invitatie = caleaInvitatieiInAsteptare(cookieStore.get(COOKIE_INVITATIE)?.value);");
  assert.ok(iInvitatie > login.indexOf("scrieSesiunea();\n\n"), "dupa ce sesiunea e scrisa");
  assert.ok(iInvitatie < login.indexOf('return { mergiLa: "/onboarding/details" };'), "inaintea pasilor de deschidere a unui magazin");
  assert.match(login, /if \(invitatie\) return \{ mergiLa: invitatie \};/);
  assert.match(intrare, /redirect\(caleaInvitatieiInAsteptare\(cookieStore\.get\(COOKIE_INVITATIE\)\?\.value\) \?\? "\/onboarding\/details"\);/);

  const cod = sursa("src/app/api/auth/mfa/verifica/route.ts");
  assert.equal([...cod.matchAll(/catre: invitatie \?\? \(rezultat\.onboardingFinalizat \? "\/dashboard" : "\/onboarding\/details"\),/g)].length, 2, "pe amandoua drumurile");
  assert.match(cod, /const invitatie = caleaInvitatieiInAsteptare\(cookieStore\.get\(COOKIE_INVITATIE\)\?\.value\);/);

  const intoarcere = sursa("src/app/auth/callback/route.ts");
  assert.match(intoarcere, /const invitatie = caleaInvitatieiInAsteptare\(request\.cookies\.get\(COOKIE_INVITATIE\)\?\.value\);\s*if \(user && invitatie\) return NextResponse\.redirect\(`\$\{origin\}\$\{invitatie\}`\);/);
  assert.ok(intoarcere.indexOf('if (next === "/reset-password")') < intoarcere.indexOf("caleaInvitatieiInAsteptare(request"), "resetarea parolei ramane prima");
});
