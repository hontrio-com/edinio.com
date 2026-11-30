import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { MODULE, PERMISIUNI, ROLURI_DE_SISTEM, rolulDeSistem, type Modul } from "@/lib/acces/permisiuni";
import { DOAR_PROPRIETARUL, ORICE_MEMBRU, type Calitate } from "@/lib/acces/cerinte";
import { SECTIUNE, SECTIUNI, cautaSectiuni, celeMaiBunePotriviri, poateEditaSectiunea, sectiunilePentru } from "@/lib/dashboard/setari-sectiuni";
import { rezumateSetari, type DatePentruRezumate } from "@/lib/dashboard/setari-rezumate";
import {
  FAPTE_CU_DETALIU, detaliileRandului, modululRandului, numeleModulului, rolulDinRand, textulRandului,
} from "./etichete-jurnal";

/*
 * ECHIPA, LEGATA IN APLICATIE (etapa E8 din docs/magazine-si-roluri/PLAN.md): sectiunile din Setari dupa rol,
 * jurnalul scris de fiecare fapta, ecranul omului fara magazin.
 *
 * Ce se pazeste aici e ce nu se vede intr-o proba de functie: ca interfata si serverul spun ACELASI lucru (o sectiune
 * care pare ca se poate salva chiar se poate), ca nicio fapta a echipei nu ramane fara urma in jurnal si ca piesele
 * sunt puse unde trebuie.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

function membru(cheie: string): Calitate {
  const r = rolulDeSistem(cheie);
  assert.ok(r, cheie);
  return { fel: "membru", rol: { id: cheie, cheie, nume: r.nume }, permisiuni: r.permisiuni };
}
const cuPermisiuni = (...permisiuni: string[]): Calitate => ({ fel: "membru", rol: { id: "x", cheie: null, nume: "Rol propriu" }, permisiuni });
const PROPRIETAR: Calitate = { fel: "proprietar" };
const iduri = (lista: readonly { id: string }[]) => lista.map((s) => s.id);

// ───────────────────────────── Setari: sectiunile dupa rol ─────────────────────────────

test("sectiunile din Setari: fiecare rol are in lista exact ce tine de el", () => {
  assert.deepEqual(iduri(sectiunilePentru(PROPRIETAR)), iduri(SECTIUNI), "proprietarul le are pe toate");
  assert.deepEqual(
    iduri(sectiunilePentru(membru("administrator"))),
    iduri(SECTIUNI).filter((id) => id !== "proprietate"),
    "administratorul: toate, mai putin mutarea si stergerea magazinului",
  );
  assert.deepEqual(iduri(sectiunilePentru(membru("manager"))), ["general", "securitate", "livrare", "taxe", "plati", "email"]);
  for (const cheie of ["agent-vanzari", "responsabil-produse", "operator-comenzi"]) {
    assert.deepEqual(iduri(sectiunilePentru(membru(cheie))), ["general", "securitate"], `${cheie}: doar contul lui`);
  }
  /* Roluri proprii: fiecare vedere deschide sectiunile ei si nimic altceva. */
  assert.deepEqual(iduri(sectiunilePentru(cuPermisiuni("echipa.vede"))), ["general", "securitate", "echipa", "roluri"]);
  assert.deepEqual(iduri(sectiunilePentru(cuPermisiuni("jurnal.vede"))), ["general", "securitate", "jurnal"]);
  assert.deepEqual(iduri(sectiunilePentru(cuPermisiuni("abonament.vede"))), ["general", "plan", "facturare", "securitate"]);
  assert.deepEqual(iduri(sectiunilePentru(cuPermisiuni("setari.legal.vede"))), ["general", "securitate", "politici", "cookies"]);
  /* Fara nicio calitate (cont fara magazin): doar ce e al contului. */
  assert.deepEqual(iduri(sectiunilePentru(null)), ["general", "securitate"]);
  /* „Proprietate” nu se deschide cu nicio permisiune, nici cu toate. */
  assert.equal(SECTIUNE.proprietate.vede, DOAR_PROPRIETARUL);
  assert.ok(!iduri(sectiunilePentru(cuPermisiuni(...PERMISIUNI))).includes("proprietate"));
});

test("ce poate salva fiecare: managerul VEDE vanzarea si integrarile, dar nu le schimba", () => {
  const manager = membru("manager");
  for (const id of ["livrare", "taxe", "plati", "email"] as const) {
    assert.equal(poateEditaSectiunea(manager, SECTIUNE[id]), false, `managerul nu salveaza in „${id}”`);
  }
  for (const id of ["general", "securitate"] as const) assert.equal(poateEditaSectiunea(manager, SECTIUNE[id]), true);
  const admin = membru("administrator");
  for (const s of sectiunilePentru(admin)) assert.equal(poateEditaSectiunea(admin, s), true, s.id);
  for (const s of SECTIUNI) assert.equal(poateEditaSectiunea(PROPRIETAR, s), true, s.id);
  /* Fara calitate: doar sectiunile contului se pot salva. */
  assert.equal(poateEditaSectiunea(null, SECTIUNE.general), true);
  assert.equal(poateEditaSectiunea(null, SECTIUNE.livrare), false);
  /* Echipa, rolurile si jurnalul isi hotarasc singure ce arata fiecaruia: nu se blocheaza cu totul. */
  for (const id of ["echipa", "roluri", "jurnal"] as const) assert.equal(SECTIUNE[id].editeaza, null);
});

test("⚠⚠ cerinta de salvare a fiecarei sectiuni e chiar permisiunea pe care o cere SERVERUL", () => {
  const lista = JSON.parse(sursa("src/lib/acces/permisiuni-pe-functii.json")) as { functii: Record<string, string> };
  const A = "src/lib/actions/";
  /* Ce cheama fiecare sectiune la salvare. Sectiunile contului si cele ale echipei nu au o cerinta de magazin. */
  const SALVARI: Record<string, string[]> = {
    plan: ["src/app/api/stripe/portal/route.ts::POST"],
    facturare: ["src/app/api/stripe/portal/route.ts::POST", "src/app/api/stripe/retry-payment/route.ts::POST"],
    "tip-magazin": [],
    domeniu: ["src/app/api/domains/connect/route.ts::POST", "src/app/api/domains/connect/route.ts::DELETE"],
    seo: [],
    permalinkuri: [`${A}permalinkuri.actions.ts::salveazaPermalinkurile`],
    livrare: [`${A}store.actions.ts::updateShippingConfig`],
    taxe: [`${A}store.actions.ts::updateVatSettings`],
    plati: [`${A}store.actions.ts::updatePaymentMethods`, `${A}store.actions.ts::updateCardDiscount`, `${A}store.actions.ts::updateCodDiscount`, `${A}store.actions.ts::updateCodFee`],
    email: [`${A}email-settings.actions.ts::updateSmtpConfig`, `${A}email-settings.actions.ts::updateEmailTemplate`, `${A}email-settings.actions.ts::updateEmailBranding`, `${A}email-settings.actions.ts::sendTestEmail`],
    notificari: [`${A}store.actions.ts::updateNotificationsSettings`],
    "conturi-clienti": [`${A}cont-client.actions.ts::salveazaContClientConfig`],
    politici: [`${A}store.actions.ts::updateStorePolicies`],
    cookies: [`${A}store.actions.ts::updateCookieBannerConfig`],
  };
  for (const [id, functii] of Object.entries(SALVARI)) {
    const sectiune = SECTIUNE[id as keyof typeof SECTIUNE];
    assert.ok(sectiune && typeof sectiune.editeaza === "string", `sectiunea „${id}” are o cerinta de salvare`);
    for (const f of functii) {
      assert.equal(lista.functii[f], sectiune.editeaza, `${id}: ${f} cere pe server altceva decat spune sectiunea`);
    }
  }
  /* „Tip magazin” si „SEO” salveaza prin `updatePageContent`, care isi socoteste cerinta din cheile trimise. */
  const pagini = sursa("src/lib/actions/store.actions.ts");
  for (const cheie of ["seo", "store_mode", "one_product_id"]) {
    assert.match(pagini, new RegExp(`\\b${cheie}: "setari\\.magazin\\.editeaza",`), cheie);
  }
  assert.equal(SECTIUNE.seo.editeaza, "setari.magazin.editeaza");
  assert.equal(SECTIUNE["tip-magazin"].editeaza, "setari.magazin.editeaza");
  /* Fiecare sectiune cu o cerinta de magazin e in tabelul de mai sus: una noua nu trece neverificata. */
  const deMagazin = SECTIUNI.filter((s) => typeof s.editeaza === "string" && s.editeaza !== ORICE_MEMBRU && s.editeaza !== DOAR_PROPRIETARUL).map((s) => s.id);
  assert.deepEqual(deMagazin.sort(), Object.keys(SALVARI).sort());
});

test("vederea unei sectiuni tine de acelasi modul ca salvarea ei", () => {
  for (const s of SECTIUNI) {
    if (typeof s.vede !== "string" || typeof s.editeaza !== "string") continue;
    if (s.vede === ORICE_MEMBRU || s.vede === DOAR_PROPRIETARUL) { assert.equal(s.editeaza, s.vede, s.id); continue; }
    const modul = (p: string) => p.slice(0, p.lastIndexOf("."));
    assert.equal(modul(s.vede), modul(s.editeaza), `${s.id}: vede si salveaza din module diferite`);
    assert.ok(s.vede.endsWith(".vede"), `${s.id}: sectiunea se deschide cu o vedere`);
  }
});

test("cautarea din Setari nu scoate la iveala o sectiune pe care omul n-o are", () => {
  const aleOperatorului = sectiunilePentru(membru("operator-comenzi"));
  assert.deepEqual(iduri(cautaSectiuni("echipa", aleOperatorului)), []);
  assert.deepEqual(iduri(cautaSectiuni("plati", aleOperatorului)), []);
  assert.deepEqual(iduri(cautaSectiuni("parola", aleOperatorului)), ["securitate"]);
  assert.deepEqual(iduri(cautaSectiuni("", aleOperatorului)), ["general", "securitate"]);
  assert.deepEqual(iduri(celeMaiBunePotriviri("rol", aleOperatorului)), []);
  /* Proprietarul gaseste sectiunile noi dupa cuvintele omului. */
  assert.equal(celeMaiBunePotriviri("invita")[0]?.id, "echipa");
  assert.equal(celeMaiBunePotriviri("permisiuni")[0]?.id, "roluri");
  assert.equal(celeMaiBunePotriviri("activitate")[0]?.id, "jurnal");
  /* „istoric” e si al facturilor, si al jurnalului: le gaseste pe amandoua. */
  assert.deepEqual(iduri(cautaSectiuni("istoric")), ["facturare", "jurnal"]);
  assert.equal(celeMaiBunePotriviri("sterge magazin")[0]?.id, "proprietate");
  assert.equal(celeMaiBunePotriviri("muta")[0]?.id, "proprietate");

  /* Cadrul cauta, arata si trece la vecine doar printre sectiunile omului. */
  const cadru = sursa("src/components/dashboard/setari/CadruSetari.tsx");
  assert.match(cadru, /const gasite = cautaSectiuni\(cautare, sectiuni\);/);
  assert.match(cadru, /const s = sectiuni\.find\(\(x\) => x\.id === deschisa\) \?\? SECTIUNE\.general;/);
  assert.match(cadru, /celeMaiBunePotriviri\(cautare, sectiuni\)\[0\]/);
  assert.doesNotMatch(cadru, /\bSECTIUNI\b/, "cadrul nu mai umbla prin lista intreaga");
});

test("o sectiune ceruta in adresa pe care omul n-o are nu se deschide", () => {
  const client = sursa("src/components/dashboard/SettingsClient.tsx");
  assert.match(client, /const calitate = useCalitate\(\);\s*const sectiuni = sectiunilePentru\(calitate\);/);
  assert.match(client, /const cerutaValida = esteSectiune\(sectiuneCeruta\) && oAre\(sectiuneCeruta\) \? sectiuneCeruta : null;/);
  assert.match(client, /planSuccess && oAre\("plan"\) \? "plan" : domainSuccess && oAre\("domeniu"\) \? "domeniu" : "general"/);
  assert.match(client, /if \(mapped && sectiunilePentru\(calitate\)\.some\(\(x\) => x\.id === mapped\)\) setActiveSection\(mapped\);/);
});

test("rezumatele sectiunilor echipei: doar pentru cine o vede", () => {
  const baza: DatePentruRezumate = {
    numeCont: "Ana", plan: "premium", planAnual: false, urmatoareaPlata: null, plataRestanta: false, verificareInDoiPasi: false,
    produsUnic: null, unSingurProdus: false, domeniu: null, seo: {}, permalinkuri: { produs: "p", magazin: "m", brand: "b" },
    livrare: { pornita: false, gratuitDeLa: null }, tva: { platitor: false, cota: 21, inclus: true }, plati: [],
    smtp: { pornit: false, dePe: "" }, notificari: { comenziNoi: true, adresa: "" }, politici: {},
    banner: { enabled: false, position: "bottom-bar" } as DatePentruRezumate["banner"], conturi: null,
  };
  const fara = rezumateSetari(baza);
  assert.equal(fara.echipa, undefined);
  assert.equal(fara.roluri, undefined);
  assert.deepEqual(
    [rezumateSetari({ ...baza, echipa: { oameni: 0, invitatii: 0, roluriProprii: 0 } }).echipa, rezumateSetari({ ...baza, echipa: { oameni: 0, invitatii: 0, roluriProprii: 0 } }).roluri],
    ["Lucrezi singur", "Rolurile Edinio"],
  );
  assert.equal(rezumateSetari({ ...baza, echipa: { oameni: 1, invitatii: 1, roluriProprii: 1 } }).echipa, "Un om în echipă, o invitație așteaptă");
  assert.equal(rezumateSetari({ ...baza, echipa: { oameni: 4, invitatii: 2, roluriProprii: 3 } }).echipa, "4 oameni în echipă, 2 invitații așteaptă");
  assert.equal(rezumateSetari({ ...baza, echipa: { oameni: 4, invitatii: 0, roluriProprii: 3 } }).roluri, "3 roluri proprii");
});

test("pagina de Setari: se deschide oricui din echipa, iar echipa se citeste doar pentru cine o vede", () => {
  const pagina = sursa("src/app/(dashboard)/dashboard/settings/page.tsx");
  assert.match(pagina, /await magazinulCurent\(supabase, userId, ORICE_MEMBRU, "id, user_id, business_name,/);
  /* Calitatea omului: proprietar dupa randul magazinului, altfel randul lui de membru. */
  assert.match(pagina, /if \(bizRow\.user_id === userId\) calitate = \{ fel: "proprietar" \};/);
  assert.match(pagina, /const membru = await calitateaDeMembru\(supabase, userId, bizRow\.id\);\s*calitate = membru\.fel === "membru" \? membru : null;/);
  /* Echipa, cu cheia de serviciu, DOAR dupa ce omul s-a dovedit cu `echipa.vede`. */
  assert.match(pagina, /const echipa = bizRow && calitate && areVoie\(calitate, "echipa\.vede"\)\s*\? await dateleEchipei\(createAdminClient\(\), \{ id: bizRow\.id, user_id: bizRow\.user_id \},/);
});

// ───────────────────────────── jurnalul ─────────────────────────────

test("fiecare fapta cu detaliu are un text, tine de un modul care exista si nu se confunda cu o permisiune", () => {
  const permisiuni = new Set<string>(PERMISIUNI);
  for (const [cheie, f] of Object.entries(FAPTE_CU_DETALIU)) {
    assert.ok(!permisiuni.has(cheie), `${cheie} e si permisiune: randul portii si cel cu detaliu nu s-ar mai deosebi`);
    assert.ok(f.modul in MODULE, `${cheie}: modulul „${f.modul}” nu exista`);
    assert.ok(f.text.length > 8 && /^[A-ZȘȚĂÎÂ]/.test(f.text), `${cheie}: textul incepe cu litera mare`);
    assert.equal(textulRandului(cheie), f.text);
    assert.equal(modululRandului(cheie), f.modul);
  }
  /* Randurile portii: textul e chiar numele permisiunii din editorul de roluri. */
  assert.equal(textulRandului("comenzi.editeaza"), "Editează comenzi");
  assert.equal(modululRandului("setari.vanzare.editeaza"), "setari.vanzare");
  assert.equal(textulRandului("setari.vanzare.editeaza"), "Schimbă plățile, livrarea și TVA-ul");
  for (const p of PERMISIUNI) assert.ok(textulRandului(p) !== p, `${p} are un text`);
  /* O cheie necunoscuta (scrisa de o versiune mai noua) se arata ca atare, nu rupe pagina. */
  assert.equal(textulRandului("ceva.necunoscut"), "ceva.necunoscut");
  assert.equal(modululRandului("ceva.necunoscut"), null);
  assert.equal(numeleModulului("echipa" as Modul), "Echipă");
});

test("detaliile unui rand se citesc pe scurt si nu se bazeaza pe forma lor", () => {
  assert.equal(detaliileRandului({ email: "ana@x.ro", rol_nou: "Manager", rol: "proprietar" }), "ana@x.ro, ca Manager");
  assert.equal(detaliileRandului({ nume: "Radu", rol_vechi: "Agent de vânzări", rol_nou: "Manager" }), "Radu, din Agent de vânzări în Manager");
  assert.equal(detaliileRandului({ nume: "Casier", ce: "3 permisiuni" }), "Casier, 3 permisiuni");
  assert.equal(detaliileRandului({ catre: "Andrei", rol: "proprietar" }), "Andrei");
  assert.equal(detaliileRandului({ rol: "manager" }), "", "rolul celui care a facut fapta se arata separat");
  for (const ciudat of [null, undefined, "text", 5, [], { nume: 7, email: {} }, { nume: "   " }]) assert.equal(detaliileRandului(ciudat), "");
  assert.equal(rolulDinRand({ rol: "operator-comenzi" }), "operator-comenzi");
  assert.equal(rolulDinRand({ rol: 5 }), null);
  assert.equal(rolulDinRand(null), null);
  /* Rolurile de sistem scrise in jurnal dupa cheie au toate un nume de aratat. */
  for (const r of ROLURI_DE_SISTEM) assert.ok(r.nume.length > 0);
});

test("⚠⚠ fiecare fapta a echipei trece prin poarta cu `echipa.administreaza` si isi scrie randul in jurnal", () => {
  const actiuni = sursa("src/lib/actions/echipa.actions.ts");
  const functii = [...actiuni.matchAll(/^export async function (\w+)\(/gm)].map((m) => m[1]);
  assert.deepEqual(functii, [
    "invitaInEchipa", "retrimiteInvitatia", "revocaInvitatia", "schimbaRolulMembrului", "suspendaMembrul", "reactiveazaMembrul",
    "scoateMembrul", "parasesteMagazinul", "salveazaRolul", "stergeRolul", "incarcaJurnalul",
  ]);
  const corp = (nume: string) => {
    const i = actiuni.indexOf(`export async function ${nume}(`);
    const urmatoarea = actiuni.indexOf("\nexport ", i + 10);
    return actiuni.slice(i, urmatoarea < 0 ? undefined : urmatoarea);
  };
  for (const nume of functii) {
    const c = corp(nume);
    if (nume === "incarcaJurnalul") { assert.match(c, /await intrare\("jurnal\.vede", businessId\)/); continue; }
    if (nume === "parasesteMagazinul") {
      /* Oricine din echipa poate pleca: nu cere voie la echipa. Fapta il refuza pe proprietar. */
      assert.match(c, /await intrare\(ORICE_MEMBRU, businessId\)/);
      assert.match(c, /await noteazaInJurnal\(\{ magazinId: intrat\.magazin\.id, contId: intrat\.contId, calitate: intrat\.calitate, \.\.\.rezultat\.jurnal \}\)/);
      continue;
    }
    assert.match(c, /const intrat = await intrare\("echipa\.administreaza", businessId\);\s*if \(!intrat\) return FARA_VOIE;/, nume);
    assert.match(c, /incheie\(\s*intrat,/, `${nume}: randul de jurnal il scrie „incheie”`);
  }
  /* „incheie” scrie in jurnal DOAR o fapta reusita, cu permisiunea cu care a trecut omul. */
  const incheie = actiuni.slice(actiuni.indexOf("async function incheie("), actiuni.indexOf("/** Trimiterea e-mailului"));
  assert.ok(incheie.indexOf('if (!rezultat.ok) return { error: rezultat.mesaj };') < incheie.indexOf("await noteazaInJurnal({"));
  assert.match(incheie, /permisiune,\s*\.\.\.rezultat\.jurnal,/);
  /* Poarta actiunilor e poarta magazinului, cu calitatea omului: din ea se judeca regulile dintre oameni. */
  assert.match(actiuni, /await magazinulCuCalitate\(supabase, user\.id, businessId, cerinta, "id, user_id, store_name, business_name"\)/);
  assert.match(actiuni, /if \(!raspuns\.data \|\| !calitate \|\| calitate === "eroare"\) return null;/);
  /* Tabelele echipei se scriu numai in fapte, cu cheia de serviciu: actiunile nu scriu singure. */
  assert.doesNotMatch(actiuni, /\.(insert|update|delete|upsert)\(/);
});

test("un rand cu detaliu ia locul randului general al portii pentru aceeasi apasare", () => {
  const jurnal = sursa("src/lib/acces/jurnal.ts");
  const noteaza = jurnal.slice(jurnal.indexOf("export async function noteazaInJurnal("), jurnal.indexOf("/** Da fapta jurnalului"));
  /* Aceeasi cheie pe care o foloseste randul portii: gasind-o tinuta minte, el nu se mai scrie. */
  assert.match(noteaza, /if \(fapta\.permisiune\) acoperaCuDetaliu\(cheiaFaptei\(fapta\.magazinId, fapta\.contId, fapta\.permisiune, cerere\.caSuport\), Date\.now\(\)\);/);
  assert.match(jurnal, /const cheie = cheiaFaptei\(fapta\.magazinId, fapta\.contId, fapta\.permisiune, cerere\.caSuport\);\s*\/\*[^*]*\*\/\s*if \(acoperitaDeDetaliu\(cheie, acum\)\) return;/);
  assert.match(jurnal, /return `\$\{magazinId\}:\$\{contId\}:\$\{permisiune\}:\$\{caSuport \? 1 : 0\}`;/);
  /* Randul cu detaliu se scrie mereu, cu rolul celui care a facut fapta si cu semnul suportului. */
  assert.match(jurnal, /ca_suport: cerere\.caSuport,\s*adresa_ip: cerere\.adresaIp,\s*tinta_tip: fapta\.tintaTip \?\? null,/);
  assert.match(jurnal, /rol: fapta\.calitate\.fel === "membru" \? fapta\.calitate\.rol\.cheie \?\? fapta\.calitate\.rol\.nume : "proprietar",/);
});

// ───────────────────────────── proprietatea ─────────────────────────────

test("⚠⚠ mutarea proprietatii si stergerea magazinului: doar proprietarul, confirmat, niciodata din contul preluat de suport", () => {
  const actiuni = sursa("src/lib/actions/proprietate.actions.ts");
  for (const nume of ["mutaProprietateaMagazinului", "stergeMagazinulMeu"]) {
    const i = actiuni.indexOf(`export async function ${nume}(`);
    const c = actiuni.slice(i, actiuni.indexOf("\n}\n", i));
    const iPoarta = c.indexOf("await intrare(DOAR_PROPRIETARUL, businessId)");
    const iConfirmare = c.indexOf("await confirmaOmul(intrat.user,");
    const iFapta = c.search(/await (mutaProprietatea|stergeMagazinul)\(/);
    assert.ok(iPoarta > 0 && iConfirmare > iPoarta && iFapta > iConfirmare, `${nume}: poarta, confirmarea, apoi fapta`);
  }
  const confirma = actiuni.slice(actiuni.indexOf("async function confirmaOmul("), actiuni.indexOf("export async function mutaProprietateaMagazinului("));
  const ordinea = [
    "get(COOKIE_IMPERSONARE)?.value != null",
    "await consumaLimita(`proprietate:${user.id}`, 5, 900, 900)",
    "await sesiuneCurentaNeconfirmata(user.id)",
    "scris !== numeMagazin.trim().toLocaleLowerCase(\"ro\")",
    "verificator.auth.signInWithPassword({ email: user.email, password: date.parola })",
    "await reseteazaLimita(`proprietate:${user.id}`)",
  ].map((bucata) => confirma.indexOf(bucata));
  assert.ok(ordinea.every((i) => i > 0), `lipseste o confirmare: ${ordinea.join(", ")}`);
  assert.deepEqual(ordinea, [...ordinea].sort((a, b) => a - b), "suportul, limita, al doilea factor, numele, parola, abia apoi limita se reseteaza");
  /* Noul proprietar vine ca identificator, verificat de baza: e un om ACTIV din echipa, altfel nimic. */
  assert.match(actiuni, /await mutaProprietatea\(createAdminClient\(\), intrat\.magazin\.id, intrat\.user\.id, date\.catre\)/);
  /* Sectiunea se arata doar proprietarului, iar componenta cere numele si parola inainte sa lase butonul apasat. */
  const sectiune = sursa("src/components/dashboard/setari/ProprietateSetari.tsx");
  assert.match(sectiune, /const potSterge = acelasiNume\(numeStergere\) && \(!areParola \|\| parolaStergere !== ""\);/);
  assert.match(sectiune, /const potMuta = !!ales && acelasiNume\(numeMutare\) && \(!areParola \|\| parolaMutare !== ""\);/);
});

// ───────────────────────────── omul fara magazin ─────────────────────────────

test("⚠ omul care nu lucreaza in niciun magazin vede un ecran al lui, nu o bucla intre panou si pasii de deschidere", () => {
  const cadru = sursa("src/app/(dashboard)/layout.tsx");
  const iFara = cadru.indexOf("if (!currentBusiness) {");
  assert.ok(iFara > cadru.indexOf("const currentBusiness = curentulDinLista(allBusinesses, alesInBrowser);"));
  const ramura = cadru.slice(iFara, cadru.indexOf("/* In ce calitate lucreaza aici"));
  /* „N-am putut citi” nu e „n-are”. */
  assert.match(ramura, /if \(lucru\.eroare\) throw new Error\(/);
  assert.match(ramura, /<FaraMagazin\s+email=\{user\.email \?\? ""\}/);
  /* Magazinele suspendate se cauta dupa randurile OMULUI, apoi doar numele lor se citesc cu cheia de serviciu. */
  assert.match(ramura, /\.from\("membri_magazin"\)\.select\("business_id"\)\.eq\("user_id", user\.id\)\.eq\("stare", "suspendat"\)/);
  assert.match(ramura, /createAdminClient\(\)\.from\("businesses"\)\.select\("store_name, business_name"\)\.in\("id", idSuspendate\)/);
  /* Calitatea omului ajunge la componentele panoului. */
  assert.match(cadru, /<CalitateProvider calitate=\{calitateMeniu\}>/);

  const actiune = sursa("src/lib/actions/cont-fara-magazin.actions.ts");
  /* Pasii de deschidere se redeschid doar unui cont fara magazin al lui si fara echipa in care sa lucreze acum. */
  const iMagazine = actiune.indexOf('if ((aleLui ?? []).length > 0) return { mergiLa: "/dashboard" };');
  const iEchipa = actiune.indexOf('if ((undeLucreaza ?? 0) > 0) return { mergiLa: "/dashboard/magazin-nou" };');
  const iScriere = actiune.indexOf(".update({ onboarding_completed: false }).eq(\"id\", user.id)");
  assert.ok(iMagazine > 0 && iEchipa > iMagazine && iScriere > iEchipa, "intai cele doua intrebari, apoi scrierea");
  assert.match(actiune, /\(await cookies\(\)\)\.delete\("onboarding_done"\);/);
});
