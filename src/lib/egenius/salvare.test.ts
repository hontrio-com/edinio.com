import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import {
  MAGAZIN, MID, SECRET_NOTIFICARI,
  autorizareaAsteptata, cfgInBaza, cuInterogarea, inchideLumea, json, lume, lumeNoua, neasteptat, notificari, refuzDeAcces, seminte, taceBanca,
  titluri,
} from "./lumea-de-proba";
import { imbinaConfigEgeniusInBaza } from "./baza-de-proba";
import {
  VERIFICARI_EGENIUS_PE_ORA, salveazaEgenius, verificaLegaturaSalvataEgenius,
  type OptiuniVerificareEgenius, type RezultatSalvareEgenius,
} from "./salvare";

/*
 * ═══ SALVAREA CONFIGURARII UNICREDIT EGENIUS SI „VERIFICA LEGATURA”, CAP-COADA ═══
 *
 * `salveazaEgenius` si `verificaLegaturaSalvataEgenius` ADEVARATE, pe baza de proba a proiectului (cu imbinarea
 * `jsonb_merge_config` si functiile de acces copiate din migratie) si cu banca inlocuita la nivel de `fetch`
 * (`lumea-de-proba.ts`). Regulile planului (ce e gresit, ce pleaca la banca) au probele lor in
 * `cerere-si-config.test.ts`; aici se vede ce se TRIMITE, ce se SCRIE si ce afla omul.
 */

const PAROLA_NOUA = "Parola-noua-de-proba_2x";
const ALT_MID = "TESTEDINIO77";
const SECRET_NOU = "Secret-nou-de-notificari_2x";
const ODATA = "2026-12-07T08:00:00.000Z";
const VERSIUNE_NOUA = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHEIA_PLAFONULUI = `egenius-verificare:${MAGAZIN}`;
const OPRITE = "UniCredit eGenius: plățile sunt oprite până scrii din nou datele de acces";

const NECITITA = "Nu am putut citi configurarea salvată. Reîncearcă.";
const PREA_DES = "Ai cerut prea multe verificări la UniCredit eGenius într-o oră. Așteaptă puțin, apoi încearcă din nou.";
const NESCRISA = "Configurarea nu s-a putut salva. Reîncarcă pagina și încearcă din nou.";

/** Ce trimite formularul panoului cand omul nu schimba nimic: pornita, acelasi ID, fara parola, fara notificari. */
const FORMULAR = { enabled: true, merchant_id: MID, api_password: "", operatie: "PURCHASE", notificari: false, secret_notificari: "" };

const salveaza = (x: Record<string, unknown> = {}, admin: unknown = lume.baza, optiuni: OptiuniVerificareEgenius = {}) =>
  salveazaEgenius(admin as never, MAGAZIN, { ...FORMULAR, ...x }, optiuni);
const verifica = (admin: unknown = lume.baza, optiuni: OptiuniVerificareEgenius = {}) =>
  verificaLegaturaSalvataEgenius(admin as never, MAGAZIN, optiuni);

/** Configurarea asa cum sta in baza, nescrisa prin cititor (se vad si campurile lipsa). */
const brut = (): Rand | null =>
  (lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.egenius_config as Rand | null | undefined) ?? null;
const puneConfig = (cfg: Rand | null) => lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { egenius_config: cfg });
const fara = (camp: string): Rand => {
  const c = { ...brut() };
  delete c[camp];
  return c;
};

/** Banca primeste datele; felurile ingaduite date (din oficiu amandoua), ori `null` = nu le spune. */
const bancaPrimeste = (feluri: string[] | null = ["AUTHORIZE", "PURCHASE"]) => {
  lume.peBanca = (a) => (a.fel === "optiuni"
    ? json({
      merchant: a.comerciant, result: "SUCCESS",
      ...(feluri ? { supportedPaymentOperations: feluri.map((f) => ({ supportedPaymentOperation: f })) } : {}),
    })
    : neasteptat(a));
};
const bancaRefuza = () => {
  lume.peBanca = (a) => (a.fel === "optiuni" ? refuzDeAcces() : neasteptat(a));
};
/** Ce a plecat la banca: felul, ID-ul din cale si antetul de autentificare. */
const laBanca = () => lume.apeluri.map((a) => [a.fel, a.comerciant, a.autorizare]);
const dinSalvare = () => lume.jurnal.filter((j) => j.action === "egenius/salvare");
const cade = (mesaj: string) => () => ({ data: null, error: { message: mesaj } });

type Esec = Extract<RezultatSalvareEgenius, { success: false }>;
const esec = (r: RezultatSalvareEgenius): Esec => {
  assert.equal(r.success, false, JSON.stringify(r));
  return r as Esec;
};

beforeEach(() => {
  lumeNoua();
  seminte({}, { secret_notificari: SECRET_NOTIFICARI });
});
afterEach(async () => {
  /* Valorile scrise ACUM in formular: nici ele nu ajung in jurnal, in vesti ori in corpul cererilor catre banca. */
  const scris = JSON.stringify([lume.jurnal, lume.baza.randuri("notifications")]);
  for (const s of [PAROLA_NOUA, SECRET_NOU]) assert.ok(!scris.includes(s), "un secret scris in formular a ajuns intr-un text scris");
  assert.ok(!JSON.stringify(lume.apeluri.map((a) => [a.adresa, a.corp])).includes(PAROLA_NOUA), "parola scrisa a plecat in afara antetului");
  await inchideLumea();
});

// ═════════════════════════════════════════════════════════════════════════════

describe("salvarea fara parola scrisa: numai comutatoarele, nimic la banca", () => {
  test("oprirea metodei: se scrie numai ce e in formular; ID-ul, parola, versiunea si bifa raman; nicio cerere, niciun plafon", async () => {
    const inainte = brut();
    assert.deepEqual(await salveaza({ enabled: false }), { success: true, verificata: null, oprita: false });
    assert.deepEqual(brut(), { ...inainte, enabled: false, operatie: "PURCHASE", notificari: false });
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
    assert.deepEqual(dinSalvare(), []);
  });

  test("cu datele refuzate: comutatoarele se salveaza, dar raspunsul spune ca platile raman oprite; intrerupatorul ramane", async () => {
    puneConfig({ ...brut(), acces_refuzat_la: ODATA, acces_refuzat_mesaj: "refuz", legatura_verificata: false });
    const r = await salveaza({ operatie: "AUTHORIZE" });
    assert.deepEqual(r, {
      success: true, verificata: null, oprita: true,
      avertisment: "Am salvat, dar plățile prin UniCredit eGenius rămân oprite: banca a refuzat datele de acces salvate. Scrie din nou parola API și salvează.",
    });
    assert.equal(cfgInBaza().acces_refuzat_la, ODATA);
    assert.equal(cfgInBaza().operatie, "AUTHORIZE");
    assert.deepEqual(lume.apeluri, []);
  });

  test("⚠ un intrerupator pus de cron chiar inaintea imbinarii nu e sters de salvarea comutatoarelor", async () => {
    lume.baza.functie("jsonb_merge_config", (a, x) => {
      puneConfig({ ...brut(), acces_refuzat_la: ODATA, legatura_verificata: false });
      return imbinaConfigEgeniusInBaza(a, x);
    });
    assert.equal((await salveaza({ enabled: false })).success, true);
    assert.equal(cfgInBaza().acces_refuzat_la, ODATA);
    assert.equal(cfgInBaza().legatura_verificata, false);
    assert.equal(cfgInBaza().enabled, false);
  });

  test("secretul notificarilor scris acum, pe acelasi cont: se salveaza fara nicio cerere la banca, iar notificarile pornesc", async () => {
    puneConfig(fara("secret_notificari"));
    assert.deepEqual(await salveaza({ notificari: true, secret_notificari: SECRET_NOU }), { success: true, verificata: null, oprita: false });
    assert.equal(cfgInBaza().notificari, true);
    assert.equal(cfgInBaza().secret_notificari, SECRET_NOU);
    assert.deepEqual(lume.apeluri, []);
  });

  test("cu secretul deja salvat, notificarile pornesc fara sa fie scris din nou; secretul ramane", async () => {
    assert.equal((await salveaza({ notificari: true })).success, true);
    assert.equal(cfgInBaza().notificari, true);
    assert.equal(cfgInBaza().secret_notificari, SECRET_NOTIFICARI);
  });

  test("greselile din formular: nimic scris, nimic trimis, niciun plafon; campul greselii merge mai departe", async () => {
    puneConfig(fara("secret_notificari"));
    const inainte = brut();
    const cazuri: Array<[Record<string, unknown>, string]> = [
      [{ merchant_id: "" }, "merchant_id"],
      [{ merchant_id: "ID CU SPATII" }, "merchant_id"],
      [{ operatie: "ALTCEVA" }, "operatie"],
      [{ api_password: "are un spatiu" }, "api_password"],
      [{ api_password: "enc.v1.abcdefghij" }, "api_password"],
      [{ merchant_id: ALT_MID }, "api_password"],
      [{ secret_notificari: "scurt" }, "secret_notificari"],
      [{ notificari: true }, "secret_notificari"],
    ];
    for (const [x, camp] of cazuri) {
      const r = esec(await salveaza(x));
      assert.equal(r.fel, "gresit", JSON.stringify(x));
      assert.equal("camp" in r ? r.camp : undefined, camp, JSON.stringify(x));
      assert.ok(r.error.length > 10);
    }
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
  });

  test("⚠ formularul nu poate scrie campurile pazite: intrerupatorul, bifa, versiunea, felurile ingaduite", async () => {
    puneConfig({ ...brut(), acces_refuzat_la: ODATA, acces_refuzat_mesaj: "refuz", legatura_verificata: false, operatii_ingaduite: ["PURCHASE"] });
    const inainte = brut()!;
    const r = await salveaza({
      acces_refuzat_la: "", acces_refuzat_mesaj: "", legatura_verificata: true, versiune_acces: "alta", operatii_ingaduite: ["AUTHORIZE", "PURCHASE"],
    });
    assert.equal(r.success, true);
    const dupa = brut()!;
    for (const camp of ["acces_refuzat_la", "acces_refuzat_mesaj", "legatura_verificata", "versiune_acces", "operatii_ingaduite", "api_password", "merchant_id"]) {
      assert.deepEqual(dupa[camp], inainte[camp], camp);
    }
  });

  test("un fel de plata pe care banca l-a spus neingaduit (la ultima verificare) nu se salveaza din comutatoare", async () => {
    puneConfig({ ...brut(), operatii_ingaduite: ["AUTHORIZE"], operatie: "AUTHORIZE" });
    const inainte = brut();
    const r = esec(await salveaza({ operatie: "PURCHASE" }));
    assert.equal(r.fel, "gresit");
    assert.equal("camp" in r ? r.camp : undefined, "operatie");
    assert.match(r.error, /îngăduie numai: pre-autorizare/);
    assert.deepEqual(brut(), inainte);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("salvarea cu parola scrisa: o singura verificare la banca, apoi scrierea", () => {
  test("banca primeste: date noi, verificate, versiune noua, intrerupator sters, felurile ingaduite; o cerere, parola numai in antet", async () => {
    puneConfig({ ...brut(), acces_refuzat_la: ODATA, acces_refuzat_mesaj: "refuz", legatura_verificata: false });
    bancaPrimeste(["PURCHASE"]);
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA }), { success: true, verificata: true, oprita: false });
    assert.deepEqual(laBanca(), [["optiuni", MID, autorizareaAsteptata(MID, PAROLA_NOUA)]]);
    const c = cfgInBaza();
    assert.equal(c.api_password, PAROLA_NOUA);
    assert.equal(c.legatura_verificata, true);
    assert.match(c.versiune_acces, VERSIUNE_NOUA);
    assert.equal(c.acces_refuzat_la, "");
    assert.equal(c.acces_refuzat_mesaj, "");
    assert.deepEqual(c.operatii_ingaduite, ["PURCHASE"]);
    /* Acelasi cont: secretul notificarilor ramane. */
    assert.equal(c.secret_notificari, SECRET_NOTIFICARI);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), 1);
    assert.equal(lume.ferestre.get(CHEIA_PLAFONULUI), 3600);
    assert.deepEqual(dinSalvare(), []);
  });

  test("fiecare parola primita da o versiune noua a datelor (cronul si platile o recunosc dupa ea)", async () => {
    bancaPrimeste();
    await salveaza({ api_password: PAROLA_NOUA });
    const prima = cfgInBaza().versiune_acces;
    await salveaza({ api_password: PAROLA_NOUA });
    const aDoua = cfgInBaza().versiune_acces;
    assert.match(prima, VERSIUNE_NOUA);
    assert.match(aDoua, VERSIUNE_NOUA);
    assert.notEqual(prima, aDoua);
  });

  test("⚠ banca refuza parola scrisa: nimic scris, datele salvate raman pornite; o singura cerere; nicio veste", async () => {
    bancaRefuza();
    const inainte = brut();
    const r = esec(await salveaza({ api_password: PAROLA_NOUA }));
    assert.equal(r.fel, "refuzate");
    assert.equal("oprite" in r ? r.oprite : undefined, false);
    assert.equal(
      r.error,
      "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401). Verifică-le în Merchant Administration. Nu am salvat nimic. "
        + "Datele de acces salvate înainte au rămas neschimbate.",
    );
    assert.deepEqual(brut(), inainte);
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(titluri(), []);
  });

  test("banca refuza, iar datele salvate erau deja oprite: raspunsul spune ca platile raman oprite", async () => {
    puneConfig({ ...brut(), acces_refuzat_la: ODATA, legatura_verificata: false });
    bancaRefuza();
    const r = esec(await salveaza({ api_password: PAROLA_NOUA }));
    assert.equal("oprite" in r ? r.oprite : undefined, true);
    assert.match(r.error, /Nu am salvat nimic\. Plățile prin UniCredit eGenius rămân oprite până când banca primește o parolă scrisă de tine\.$/);
    assert.equal(cfgInBaza().acces_refuzat_la, ODATA);
  });

  test("banca refuza pe un magazin fara date salvate: fara fraza despre datele de dinainte", async () => {
    puneConfig(null);
    bancaRefuza();
    const r = esec(await salveaza({ api_password: PAROLA_NOUA }));
    assert.equal(r.fel, "refuzate");
    assert.match(r.error, /Nu am salvat nimic\.$/);
    assert.equal(brut(), null);
  });

  test("banca nu raspunde: datele se scriu NEverificate (versiune noua, felurile necunoscute, intrerupator sters); o singura cerere", async () => {
    puneConfig({ ...brut(), operatii_ingaduite: ["PURCHASE"], acces_refuzat_la: ODATA, legatura_verificata: false });
    lume.peBanca = taceBanca;
    const r = await salveaza({ api_password: PAROLA_NOUA });
    assert.equal(r.success, true);
    assert.deepEqual({ ...r, avertisment: "" }, { success: true, verificata: false, oprita: false, avertisment: "" });
    const avertisment = "avertisment" in r ? String(r.avertisment) : "";
    assert.match(avertisment, /^Am salvat datele, dar nu am putut verifica legătura cu UniCredit eGenius: .+\. Prima plată le va încerca/);
    const c = cfgInBaza();
    assert.equal(c.api_password, PAROLA_NOUA);
    assert.equal(c.legatura_verificata, false);
    assert.equal(c.operatii_ingaduite, null);
    assert.equal(c.acces_refuzat_la, "");
    assert.match(c.versiune_acces, VERSIUNE_NOUA);
    assert.equal(lume.apeluri.length, 1);
  });

  test("⚠ raspunsul neasteptat al bancii se termina fara punct (HTTP 500, corp gol): avertismentul tot pune punctul inainte de fraza urmatoare", async () => {
    lume.peBanca = (a) => (a.fel === "optiuni" ? new Response("", { status: 500 }) : neasteptat(a));
    const r = await salveaza({ api_password: PAROLA_NOUA });
    assert.equal(r.success, true);
    const avertisment = "avertisment" in r ? String(r.avertisment) : "";
    assert.equal(
      avertisment,
      "Am salvat datele, dar nu am putut verifica legătura cu UniCredit eGenius: UniCredit eGenius a răspuns neașteptat la verificarea legăturii: HTTP 500. "
        + "Prima plată le va încerca: dacă banca le refuză, oprim plățile și te anunțăm. Poți apăsa „Verifică legătura” când banca răspunde din nou.",
    );
    assert.equal(lume.apeluri.length, 1);
  });

  test("banca primeste, dar felul ales nu e ingaduit contului: nimic scris; greseala pe felul platii", async () => {
    bancaPrimeste(["AUTHORIZE"]);
    const inainte = brut();
    const r = esec(await salveaza({ api_password: PAROLA_NOUA, operatie: "PURCHASE" }));
    assert.equal(r.fel, "gresit");
    assert.equal("camp" in r ? r.camp : undefined, "operatie");
    assert.match(r.error, /^Banca spune că acest cont îngăduie numai: pre-autorizare\. Ai ales încasare directă\..* Nu am salvat nimic\.$/);
    assert.deepEqual(brut(), inainte);
    assert.equal(lume.apeluri.length, 1);
  });

  test("banca primeste fara sa spuna felurile: datele se scriu verificate, cu felurile necunoscute", async () => {
    puneConfig({ ...brut(), operatii_ingaduite: ["PURCHASE"] });
    bancaPrimeste(null);
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA }), { success: true, verificata: true, oprita: false });
    assert.equal(cfgInBaza().operatii_ingaduite, null);
  });

  test("felurile spuse de banca in alta ordine se scriu si se recitesc la fel (recitirea nu le socoteste nescrise)", async () => {
    bancaPrimeste(["PURCHASE", "AUTHORIZE"]);
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA, operatie: "AUTHORIZE" }), { success: true, verificata: true, oprita: false });
    assert.deepEqual([...(cfgInBaza().operatii_ingaduite ?? [])].sort(), ["AUTHORIZE", "PURCHASE"]);
  });

  test("⚠ alt ID de comerciant: secretul notificarilor al contului vechi se sterge; cererea pleaca pe calea ID-ului nou", async () => {
    bancaPrimeste();
    assert.deepEqual(await salveaza({ merchant_id: ALT_MID, api_password: PAROLA_NOUA }), { success: true, verificata: true, oprita: false });
    assert.deepEqual(laBanca(), [["optiuni", ALT_MID, autorizareaAsteptata(ALT_MID, PAROLA_NOUA)]]);
    assert.equal(cfgInBaza().merchant_id, ALT_MID);
    assert.equal(cfgInBaza().secret_notificari, "");
    assert.ok(!("secret_notificari" in brut()!), "secretul contului vechi a ramas in configurare");
  });

  test("alt ID cu notificarile pornite si fara secret nou: greseala INAINTE de banca", async () => {
    const r = esec(await salveaza({ merchant_id: ALT_MID, api_password: PAROLA_NOUA, notificari: true }));
    assert.equal("camp" in r ? r.camp : undefined, "secret_notificari");
    assert.deepEqual(lume.apeluri, []);
  });

  test("alt ID cu secret nou: secretul nou se salveaza", async () => {
    bancaPrimeste();
    const r = await salveaza({ merchant_id: ALT_MID, api_password: PAROLA_NOUA, notificari: true, secret_notificari: SECRET_NOU });
    assert.deepEqual(r, { success: true, verificata: true, oprita: false });
    assert.equal(cfgInBaza().secret_notificari, SECRET_NOU);
    assert.equal(cfgInBaza().notificari, true);
  });

  test("acelasi ID, parola noua, fara secret scris: secretul salvat ramane", async () => {
    bancaPrimeste();
    await salveaza({ api_password: PAROLA_NOUA, notificari: true });
    assert.equal(cfgInBaza().secret_notificari, SECRET_NOTIFICARI);
    assert.equal(cfgInBaza().notificari, true);
  });

  test("⚠ plafonul: sase verificari pe ora pe magazin, la salvare si la buton laolalta; a saptea nu mai pleaca", async () => {
    bancaPrimeste();
    for (let i = 0; i < 3; i++) assert.equal((await salveaza({ api_password: PAROLA_NOUA })).success, true, `salvarea ${i + 1}`);
    for (let i = 0; i < 3; i++) assert.equal((await verifica()).fel, "buna", `verificarea ${i + 1}`);
    assert.equal(lume.apeluri.length, 6);
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA }), { success: false, fel: "eroare", error: PREA_DES });
    assert.deepEqual(await verifica(), { fel: "eroare", mesaj: PREA_DES });
    assert.equal(lume.apeluri.length, 6);
    assert.equal(VERIFICARI_EGENIUS_PE_ORA, 6);
  });

  test("limitatorul dat de apelant e cel folosit: cheia magazinului, sase, o ora", async () => {
    const cerute: unknown[] = [];
    const limita = async (cheie: string, n: number, fereastra: number) => {
      cerute.push([cheie, n, fereastra]);
      return { permis: true };
    };
    bancaPrimeste();
    await salveaza({ api_password: PAROLA_NOUA }, lume.baza, { limita });
    await verifica(lume.baza, { limita });
    assert.deepEqual(cerute, [[CHEIA_PLAFONULUI, 6, 3600], [CHEIA_PLAFONULUI, 6, 3600]]);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("salvarea cand baza nu ajuta: nimic nu se pierde pe tacute", () => {
  test("magazinul fara rand de setari: nimic nu pleaca la banca; eroare si o urma", async () => {
    lume.baza.sterge("store_settings", (r) => r.business_id === MAGAZIN);
    bancaPrimeste();
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA }), { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(lume.apeluri, []);
    assert.deepEqual(dinSalvare().map((u) => [u.severity, u.message, u.business_id]), [
      ["error", "magazinul nu are rand in store_settings: configurarea UniCredit eGenius nu are unde se scrie", MAGAZIN],
    ]);
  });

  test("setarile nu se pot citi: eroare, nimic trimis", async () => {
    bancaPrimeste();
    const r = await salveaza({ api_password: PAROLA_NOUA }, cuInterogarea(1, cade("baza a cazut"), "store_settings"));
    assert.deepEqual(r, { success: false, fel: "eroare", error: NECITITA });
    assert.deepEqual(lume.apeluri, []);
  });

  test("imbinarea cade dupa ce banca a primit parola: eroare; urma numeste campurile, fara valori; o singura cerere", async () => {
    bancaPrimeste();
    lume.baza.cadeFunctia("jsonb_merge_config", "imbinarea a cazut");
    const inainte = brut();
    assert.deepEqual(await salveaza({ api_password: PAROLA_NOUA }), { success: false, fel: "eroare", error: NESCRISA });
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(brut(), inainte);
    const u = dinSalvare();
    assert.deepEqual(u.map((x) => [x.severity, x.message]), [["error", "configurarea UniCredit eGenius nu s-a scris: imbinarea a cazut"]]);
    assert.deepEqual([...(u[0].details.campuri as string[])].sort(), [
      "acces_refuzat_la", "acces_refuzat_mesaj", "api_password", "enabled", "legatura_verificata", "merchant_id", "notificari", "operatie",
      "operatii_ingaduite", "versiune_acces",
    ]);
  });

  test("recitirea dupa scriere cade: eroare si o urma", async () => {
    const r = await salveaza({ enabled: false }, cuInterogarea(2, cade("recitirea a cazut"), "store_settings"));
    assert.deepEqual(r, { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(dinSalvare().map((u) => u.message), ["configurarea UniCredit eGenius s-a trimis la scriere, dar nu s-a putut reciti"]);
  });

  test("imbinarea iese fara sa scrie: recitirea o prinde si numeste ce lipseste", async () => {
    lume.baza.functie("jsonb_merge_config", () => null);
    assert.deepEqual(await salveaza({ enabled: false }), { success: false, fel: "eroare", error: NESCRISA });
    const u = dinSalvare();
    assert.deepEqual(u.map((x) => x.message), ["configurarea UniCredit eGenius nu s-a scris intreaga (recitita, difera de petic)"]);
    assert.deepEqual(u[0].details.campuri, ["enabled"]);
  });

  test("o alta salvare scrie peste in aceeasi clipa: recitirea vede diferenta si raspunsul nu spune „salvat”", async () => {
    lume.baza.functie("jsonb_merge_config", (a, x) => {
      imbinaConfigEgeniusInBaza(a, x);
      puneConfig({ ...brut(), operatie: "AUTHORIZE" });
      return null;
    });
    assert.deepEqual(await salveaza({ enabled: false }), { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(dinSalvare()[0].details.campuri, ["operatie"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("„Verifica legatura”: o intrebare cu datele SALVATE", () => {
  test("banca primeste: legatura se bifeaza, nimic altceva nu se schimba; o cerere, cu parola salvata in antet", async () => {
    puneConfig({ ...brut(), legatura_verificata: false });
    const inainte = brut();
    bancaPrimeste();
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.deepEqual(brut(), { ...inainte, legatura_verificata: true });
    assert.deepEqual(laBanca(), [["optiuni", MID, autorizareaAsteptata()]]);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), 1);
    assert.deepEqual(titluri(), []);
  });

  test("banca primeste, dar felul ales nu e ingaduit: omul afla ce sa schimbe; se schimba numai bifa", async () => {
    puneConfig({ ...brut(), legatura_verificata: false });
    const inainte = brut();
    bancaPrimeste(["AUTHORIZE"]);
    assert.deepEqual(await verifica(), {
      fel: "neingaduita",
      mesaj: "Legătura merge, dar banca spune că acest cont îngăduie numai: pre-autorizare. Ai ales încasare directă, deci plățile ar fi respinse. "
        + "Alege felul îngăduit și salvează, ori cere băncii să-l deschidă pe celălalt.",
    });
    assert.deepEqual(brut(), { ...inainte, legatura_verificata: true });
  });

  test("banca primeste fara sa spuna felurile: legatura e buna", async () => {
    bancaPrimeste(null);
    assert.deepEqual(await verifica(), { fel: "buna" });
  });

  test("⚠ banca refuza datele salvate: intrerupatorul se pune si comerciantul afla o data; a doua apasare nu mai trimite nimic", async () => {
    bancaRefuza();
    const r = await verifica();
    assert.deepEqual(r, {
      fel: "credentiale",
      mesaj: "UniCredit eGenius a refuzat ID-ul de comerciant și parola API (HTTP 401). Verifică-le în Merchant Administration. "
        + "Am oprit plățile prin UniCredit eGenius până când banca primește o parolă scrisă de tine: scrie parola API corectă și salvează.",
    });
    const c = cfgInBaza();
    assert.ok(c.acces_refuzat_la, "intrerupatorul nu s-a pus");
    assert.equal(c.legatura_verificata, false);
    assert.deepEqual(titluri(), [OPRITE]);
    assert.match(String(notificari()[0].message), /^La verificarea legăturii, banca a refuzat cererea făcută cu ID-ul de comerciant/);
    /* Oglinda vestii, in jurnal, sub actiunea butonului. */
    assert.deepEqual(lume.jurnal.map((j) => [j.action, j.severity]), [["egenius/verificare", "warning"]]);
    assert.equal((await verifica()).fel, "oprita");
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(titluri(), [OPRITE]);
  });

  test("⚠ un refuz sosit pentru date inlocuite intre timp nu opreste datele noi, iar raspunsul nu spune „am oprit”", async () => {
    lume.peBanca = (a) => {
      if (a.fel !== "optiuni") return neasteptat(a);
      puneConfig({ ...brut(), api_password: PAROLA_NOUA, versiune_acces: "versiunea-2" });
      return refuzDeAcces();
    };
    const r = await verifica();
    assert.equal(r.fel, "credentiale");
    assert.match("mesaj" in r ? r.mesaj : "", /\(HTTP 401\)\. Verifică-le în Merchant Administration\. Scrie parola API corectă și salvează\.$/);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(cfgInBaza().versiune_acces, "versiunea-2");
    assert.deepEqual(titluri(), []);
  });

  test("o primire sosita pentru date inlocuite intre timp nu bifeaza datele noi", async () => {
    puneConfig({ ...brut(), legatura_verificata: false });
    lume.peBanca = (a) => {
      if (a.fel !== "optiuni") return neasteptat(a);
      puneConfig({ ...brut(), api_password: PAROLA_NOUA, versiune_acces: "versiunea-2" });
      return json({ merchant: MID, result: "SUCCESS" });
    };
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.equal(cfgInBaza().legatura_verificata, false);
  });

  test("datele deja refuzate: nimic nu pleaca, niciun plafon consumat", async () => {
    puneConfig({ ...brut(), acces_refuzat_la: ODATA, legatura_verificata: false });
    assert.deepEqual(await verifica(), {
      fel: "oprita",
      mesaj: "UniCredit eGenius a refuzat datele de acces salvate, deci nu le mai trimitem. Scrie din nou parola API și salvează: o verificăm atunci.",
    });
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
  });

  test("fara date salvate ori cu parola necitibila: nimic nu pleaca", async () => {
    const lipsa = "Nu există date de acces salvate. Scrie ID-ul de comerciant și parola API, apoi salvează: le verificăm atunci.";
    const cazuri: Array<[Rand | null, string]> = [
      [null, lipsa],
      [{ ...brut(), api_password: "" }, lipsa],
      [{ ...brut(), merchant_id: "" }, lipsa],
      [{ ...brut(), api_password: "enc.v1.abcdefghij" }, "Parola salvată nu se mai poate citi. Scrie din nou parola API și salvează."],
    ];
    for (const [cfg, mesaj] of cazuri) {
      puneConfig(cfg);
      assert.deepEqual(await verifica(), { fel: "eroare", mesaj }, JSON.stringify(cfg));
    }
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
  });

  test("banca nu raspunde: nimic nu se schimba", async () => {
    const inainte = brut();
    lume.peBanca = taceBanca;
    const r = await verifica();
    assert.equal(r.fel, "necunoscut");
    assert.match("mesaj" in r ? r.mesaj : "", /^Nu am putut verifica legătura cu UniCredit eGenius: .+\. Nu am schimbat nimic\. Încearcă din nou peste câteva minute\.$/);
    assert.deepEqual(brut(), inainte);
    assert.equal(lume.apeluri.length, 1);
  });

  test("⚠ raspunsul neasteptat al bancii se termina fara punct (HTTP 500, corp gol): mesajul butonului tot pune punctul", async () => {
    const inainte = brut();
    lume.peBanca = (a) => (a.fel === "optiuni" ? new Response("", { status: 500 }) : neasteptat(a));
    assert.deepEqual(await verifica(), {
      fel: "necunoscut",
      mesaj: "Nu am putut verifica legătura cu UniCredit eGenius: UniCredit eGenius a răspuns neașteptat la verificarea legăturii: HTTP 500. "
        + "Nu am schimbat nimic. Încearcă din nou peste câteva minute.",
    });
    assert.deepEqual(brut(), inainte);
    assert.equal(lume.apeluri.length, 1);
  });

  test("setarile nu se pot citi: nimic nu pleaca", async () => {
    assert.deepEqual(await verifica(cuInterogarea(1, cade("baza a cazut"), "store_settings")), { fel: "eroare", mesaj: NECITITA });
    assert.deepEqual(lume.apeluri, []);
  });

  test("plafonul refuza: nimic nu pleaca", async () => {
    assert.deepEqual(await verifica(lume.baza, { limita: async () => ({ permis: false }) }), { fel: "eroare", mesaj: PREA_DES });
    assert.deepEqual(lume.apeluri, []);
  });
});
