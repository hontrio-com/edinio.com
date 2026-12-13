import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { INTEGRARI_IN_JURNAL, detaliileRandului, type IntegrareInJurnal } from "@/lib/echipa/etichete-jurnal";

/*
 * LA CE INTEGRARE S-A UMBLAT, IN JURNAL (etapa E8; docs/magazine-si-roluri/PLAN.md, capitolul 5.7: pentru cheile de
 * integrari, jurnalul scrie si detaliul).
 *
 * Randul general al portii spune „Conectează integrări și le schimbă cheile”, fara sa spuna care. Fisierul de actiuni
 * al fiecarei integrari isi ia poarta cu numele ei (`poartaIntegrarii`), deci numele ajunge in rand din COD, nu din
 * cerere. Aici se pazeste:
 *   - ca fiecare fisier din tabel isi ia poarta asa, cu numele lui, si nu mai cheama si poarta simpla;
 *   - ca un fisier NOU care cere `integrari.administreaza` nu ramane fara nume (ori intra in tabel, ori in lista
 *     exceptiilor, cu motivul scris);
 *   - ca numele ajunge pana in randul scris si in cheia care tine minte „s-a scris de curand”.
 *
 * Cum se poarta poarta etichetata (aceleasi raspunsuri, fapta cu nume) se probeaza in `poarta-roluri.test.ts`.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

const A = "src/lib/actions/";
const R = "src/app/api/";

/** Fisierul unei integrari si numele sub care apar faptele lui in jurnal. */
const FISIERELE_INTEGRARILOR: Readonly<Record<string, IntegrareInJurnal>> = {
  [`${A}aboutyou.actions.ts`]: "About You",
  [`${A}altex.actions.ts`]: "Altex",
  [`${A}baselinker.actions.ts`]: "BaseLinker",
  [`${A}brevo.actions.ts`]: "Brevo",
  [`${A}cargus.actions.ts`]: "Cargus",
  [`${A}colete.actions.ts`]: "Colete Online",
  [`${A}curiera.actions.ts`]: "Curiera",
  [`${A}dhl.actions.ts`]: "DHL Express",
  [`${A}dpd.actions.ts`]: "DPD",
  [`${A}easybill.actions.ts`]: "easybill",
  [`${A}egenius.actions.ts`]: "UniCredit eGenius",
  [`${A}easysales.actions.ts`]: "easySales",
  [`${A}ecolet.actions.ts`]: "eColet",
  [`${A}emag.actions.ts`]: "eMAG",
  [`${A}email-settings.actions.ts`]: "E-mailurile magazinului",
  [`${A}epacket.actions.ts`]: "e-packet",
  [`${A}facebook-feeds.actions.ts`]: "Catalog Facebook",
  [`${A}factureaza.actions.ts`]: "Factureaza.ro",
  [`${A}facturis.actions.ts`]: "Facturis",
  [`${A}fancourier.actions.ts`]: "FAN Courier",
  [`${A}fedex.actions.ts`]: "FedEx",
  [`${A}fgo.actions.ts`]: "fGO",
  [`${A}gls.actions.ts`]: "GLS",
  [`${A}google-analytics.actions.ts`]: "Google Analytics",
  [`${A}google-merchant.actions.ts`]: "Google Merchant",
  [`${A}gpwebpay.actions.ts`]: "BCR GP webpay",
  [`${A}hontrio.actions.ts`]: "Hontrio",
  [`${A}ingwebpay.actions.ts`]: "ING WebPay",
  [`${A}innoship.actions.ts`]: "Innoship",
  [`${A}ipay.actions.ts`]: "iPay",
  [`${A}klarna.actions.ts`]: "Klarna",
  [`${A}klaviyo.actions.ts`]: "Klaviyo",
  [`${A}librapay.actions.ts`]: "LibraPay",
  [`${A}mailchimp.actions.ts`]: "Mailchimp",
  [`${A}marketing.actions.ts`]: "Pixeli și etichete de marketing",
  [`${A}meta-capi.actions.ts`]: "Meta (Conversions API)",
  [`${A}netopia.actions.ts`]: "Netopia",
  [`${A}notice.actions.ts`]: "notice.ro",
  [`${A}oblio.actions.ts`]: "Oblio",
  [`${A}okazii.actions.ts`]: "Okazii.ro",
  [`${A}olx.actions.ts`]: "OLX",
  [`${A}olx-cont.actions.ts`]: "OLX",
  [`${A}olx-mesaje.actions.ts`]: "OLX",
  [`${A}optinmonster.actions.ts`]: "OptinMonster",
  [`${A}packeta.actions.ts`]: "Packeta",
  [`${A}pallex.actions.ts`]: "Pall-Ex",
  [`${A}payu.actions.ts`]: "PayU",
  [`${A}pepita.actions.ts`]: "Pepita",
  [`${A}posta.actions.ts`]: "Poșta Română",
  [`${A}revolut.actions.ts`]: "Revolut",
  [`${A}saga.actions.ts`]: "SAGA",
  [`${A}sameday.actions.ts`]: "Sameday",
  [`${A}shipo.actions.ts`]: "Shipo",
  [`${A}smartbill.actions.ts`]: "SmartBill",
  [`${A}smartship.actions.ts`]: "SmartShip",
  [`${A}suport.actions.ts`]: "Chat în magazin",
  [`${A}tbi.actions.ts`]: "tbi bank",
  [`${A}themarketer.actions.ts`]: "theMarketer",
  [`${A}tiktok-capi.actions.ts`]: "TikTok (Events API)",
  [`${A}trendyol.actions.ts`]: "Trendyol",
  [`${A}ups.actions.ts`]: "UPS",
  [`${A}viva.actions.ts`]: "Viva",
  [`${A}woot.actions.ts`]: "Woot",
  [`${R}google-analytics/oauth/callback/route.ts`]: "Google Analytics",
  [`${R}google-merchant/oauth/callback/route.ts`]: "Google Merchant",
  [`${R}olx/oauth/callback/route.ts`]: "OLX",
  [`${R}stripe/connect/create/route.ts`]: "Stripe",
  [`${R}stripe/connect/disconnect/route.ts`]: "Stripe",
  [`${R}stripe/connect/refresh/route.ts`]: "Stripe",
  [`${R}stripe/connect/return/route.ts`]: "Stripe",
};

/**
 * Fisiere care cer `integrari.administreaza` si NU isi iau poarta cu un singur nume. Fiecare cu motivul lui: un fisier
 * nou ajunge aici numai daca are unul la fel de bun.
 */
const FARA_POARTA_CU_NUME: Readonly<Record<string, string>> = {
  /* Tine setarile magazinului si, printre ele, doua integrari: numele se da la chemare (vezi proba de mai jos). */
  [`${A}store.actions.ts`]: "numele la chemare",
  /* Campaniile SMS: singura functie cu cerinta asta doar citeste adresa de webhook, nu schimba nimic. */
  [`${A}sms.actions.ts`]: "doar o citire",
  /* Un SMS de proba: trimite un mesaj, nu atinge chei. */
  [`${R}sms/test/route.ts`]: "trimite un mesaj de proba",
  /* O pagina: deschiderea ei nu e o fapta si nu se scrie in jurnal. */
  "src/app/(dashboard)/dashboard/features/hontrio/autorizare/page.tsx": "deschiderea unei pagini",
};

function toateFisierele(dosar: string, adunate: string[] = []): string[] {
  for (const nume of readdirSync(dosar)) {
    const cale = path.join(dosar, nume);
    if (statSync(cale).isDirectory()) toateFisierele(cale, adunate);
    else if (/\.tsx?$/.test(nume) && !/\.test\.tsx?$/.test(nume)) adunate.push(path.relative(RADACINA, cale).replace(/\\/g, "/"));
  }
  return adunate;
}

test("⚠⚠ fiecare fisier al unei integrari isi ia poarta cu numele ei, si numai asa", () => {
  for (const [fisier, nume] of Object.entries(FISIERELE_INTEGRARILOR)) {
    const cod = sursa(fisier);
    const luari = [...cod.matchAll(/^const \{ ([^}]+) \} = poartaIntegrarii\(("[^"]+")\);$/gm)];
    assert.equal(luari.length, 1, `${fisier}: poarta se ia o singura data, sus`);
    assert.equal(luari[0][2], JSON.stringify(nume), `${fisier}: numele din jurnal`);
    /* Din modulul portii vine doar fabrica: o functie a portii importata direct ar scrie in jurnal fara nume. */
    const importuri = [...cod.matchAll(/^import \{ ([^}]+) \} from "@\/lib\/acces\/magazin";$/gm)];
    assert.equal(importuri.length, 1, `${fisier}: un singur import al portii`);
    const numite = importuri[0][1].split(",").map((n) => n.trim());
    assert.ok(numite.includes("poartaIntegrarii"), fisier);
    for (const n of numite) assert.doesNotMatch(n, /^magazinul(Meu|MeuSauNimic|CuCalitate|Numit)\b/, `${fisier}: ${n} se ia prin poartaIntegrarii`);
    /* Ce s-a luat din fabrica sunt chiar functiile portii. */
    for (const n of luari[0][1].split(",").map((x) => x.trim().split(":")[0].trim())) {
      assert.match(n, /^magazinul(Meu|MeuSauNimic|CuCalitate|Numit)$/, `${fisier}: ${n}`);
    }
  }
});

test("⚠ un fisier NOU care cere `integrari.administreaza` nu ramane fara nume in jurnal", () => {
  const functii = (JSON.parse(sursa("src/lib/acces/permisiuni-pe-functii.json")) as { functii: Record<string, unknown> }).functii;
  const cuCerinta = new Set<string>();
  for (const [cheie, valoare] of Object.entries(functii)) {
    if (JSON.stringify(valoare).includes("integrari.administreaza")) cuCerinta.add(cheie.split("::")[0]);
  }
  assert.ok(cuCerinta.size > 50, `lista permisiunilor s-a citit: ${cuCerinta.size} fisiere`);
  const nestiute = [...cuCerinta].filter((f) => !(f in FISIERELE_INTEGRARILOR) && !(f in FARA_POARTA_CU_NUME)).sort();
  assert.deepEqual(nestiute, [],
    "Un fisier cere `integrari.administreaza` si nu e nici in FISIERELE_INTEGRARILOR, nici in FARA_POARTA_CU_NUME. "
    + "Daca e fisierul unei integrari, ia-i poarta cu `poartaIntegrarii(\"Numele\")` si adauga-l in tabel (si numele in "
    + "INTEGRARI_IN_JURNAL): altfel jurnalul nu spune la ce integrare s-a umblat.");
  /* Listele nu tin fisiere care nu mai exista ori care nu mai cer nimic. */
  for (const f of [...Object.keys(FISIERELE_INTEGRARILOR), ...Object.keys(FARA_POARTA_CU_NUME)]) {
    assert.ok(cuCerinta.has(f), `${f}: nu mai cere integrari.administreaza (ori nu mai exista); scoate-l din lista`);
  }
  /* Fabrica nu e chemata din alte locuri decat cele din tabel. */
  const cuFabrica = toateFisierele(path.join(RADACINA, "src"))
    .filter((f) => !f.startsWith("src/lib/acces/") && sursa(f).includes("poartaIntegrarii("));
  assert.deepEqual(cuFabrica.sort(), Object.keys(FISIERELE_INTEGRARILOR).sort());
});

test("numele din jurnal: fiecare e in lista, iar lista nu tine nume nefolosite", () => {
  const folosite = new Set<string>(Object.values(FISIERELE_INTEGRARILOR));
  /* Fisierul de setari tine doua integrari si isi da numele la chemare, cu aceeasi cerinta ca inainte. */
  const setari = sursa(`${A}store.actions.ts`);
  for (const [functie, nume] of [["updateSmsoConfig", "SMSO"], ["updateSmartbillConfig", "SmartBill"]] as const) {
    const corp = setari.slice(setari.indexOf(`export async function ${functie}(`));
    assert.ok(
      corp.slice(0, 900).includes(`await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza", undefined, { despre: "${nume}" });`),
      functie,
    );
    folosite.add(nume);
  }
  assert.deepEqual([...folosite].sort(), [...INTEGRARI_IN_JURNAL].sort());
  assert.equal(new Set(INTEGRARI_IN_JURNAL).size, INTEGRARI_IN_JURNAL.length, "niciun nume de doua ori");
});

test("⚠ numele ajunge in randul scris si in cheia care tine minte ca s-a scris de curand", () => {
  const poarta = sursa("src/lib/acces/magazin.ts");
  /* Toate drumurile portii dau numele mai departe; `deschidere` ramane mai tare decat el. */
  assert.equal((poarta.match(/if \(!optiuni\?\.deschidere\) noteazaFapta\([A-Za-z]+, magazinId, contId, cerinta, optiuni\?\.despre\);/g) ?? []).length, 3);
  assert.doesNotMatch(poarta, /noteazaFapta\([A-Za-z]+, magazinId, contId, cerinta\);/);
  assert.match(poarta, /const cu = \(optiuni\?: OptiuniPoarta\): OptiuniPoarta => \(\{ \.\.\.optiuni, despre \}\);/);
  assert.match(poarta, /await magazinulMeuSauNimic\(db, contId, numit, cerinta, coloane, optiuni\);/, "si magazinul numit de o cerere");

  const jurnal = sursa("src/lib/acces/jurnal.ts");
  assert.match(jurnal, /if \(scrisaDeCurand\(fapta\.despre \? `\$\{cheie\}:\$\{fapta\.despre\}` : cheie, acum\)\) return;/);
  assert.match(jurnal, /detalii: \{ rol: fapta\.rol \? fapta\.rol\.cheie \?\? fapta\.rol\.nume : "proprietar", \.\.\.\(fapta\.despre \? \{ nume: fapta\.despre \} : null\) \},/);
  /* Un rand cu detaliu acopera randul general cu sau fara nume: cheia lui nu poarta integrarea. */
  const iAcoperit = jurnal.indexOf("if (acoperitaDeDetaliu(cheie, acum)) return;");
  const iScris = jurnal.indexOf("if (scrisaDeCurand(fapta.despre ?");
  assert.ok(iAcoperit > 0 && iScris > iAcoperit);

  /* Pagina jurnalului il arata langa fapta. */
  assert.equal(detaliileRandului({ rol: "administrator", nume: "Netopia" }), "Netopia");
});
