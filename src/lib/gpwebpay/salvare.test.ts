import { strict as assert } from "node:assert";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Rand } from "@/lib/probe/baza-in-memorie";
import { PRIMUL_NUMAR_GP } from "./cerere";
import { certificatDeProba, parolaCareTreceDeUmplutura, perecheDeProba, type PerecheDeProba } from "./chei-de-proba";
import { citesteConfigGpwebpay } from "./config";
import {
  CERTIFICAT_GPE, CFG_BRUT, CHEIE_MAGAZIN, MAGAZIN, MERCHANT, PAROLA_CHEII, STRAINA,
  cfgInBaza, cuInterogarea, eroareInternaLaGpe, eroareLaGpe, inchideLumea, lume, lumeNoua, notificari, plati, plataTrimisa, seminte,
  stareLaGpe, taceGpe, titluri, urme,
  type ApelGp,
} from "./lumea-de-proba";
import {
  VERIFICARI_GPWEBPAY_PE_ORA, planulSalvariiGp, salveazaGp, verificaLegaturaSalvataGp,
  type RezultatSalvareGp,
} from "./salvare";

/*
 * ═══ SALVAREA CONFIGURARII BCR GP WEBPAY SI „VERIFICA LEGATURA”, CAP-COADA ═══
 *
 * `salveazaGp` si `verificaLegaturaSalvataGp` ADEVARATE, pe baza de proba (cu `jsonb_merge_config` si functiile datelor
 * de semnare copiate din migratie) si cu serviciul web GPE inlocuit la nivel de `fetch` (`lumea-de-proba.ts`). Se vede
 * ce se TRIMITE (o singura intrebare, semnata cu cheia scrisa), ce se SCRIE si ce afla omul.
 *
 * Cheile sunt facute la rulare (`chei-de-proba.ts`); niciuna nu e a GPE ori a unui magazin.
 */

const PAROLA_NOUA = "Parola-noua-a-cheii_2x";
/** O cheie noua a magazinului, criptata cu alta parola (ca una facuta din nou in portal). */
const NOUA = perecheDeProba({ parola: PAROLA_NOUA });
/** Aceeasi forma ca a unor chei mai vechi: PKCS#1 („traditional”), criptata cu 3DES. */
const NOUA_PKCS1 = perecheDeProba({ forma: "pkcs1", parola: PAROLA_NOUA });
const MICA = perecheDeProba({ biti: 1024, parola: PAROLA_NOUA });
const CHEIE_EC = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey
  .export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: PAROLA_NOUA }).toString();
/** Cheia PUBLICA a magazinului (fisierul lui `gpwebpay-pub.pem`), pusa din greseala in locul certificatului GPE. */
const PUBLICA_MAGAZINULUI = NOUA.publica.export({ type: "spki", format: "pem" }).toString();
/** Un certificat care nu e al GPE de proba (ca al celuilalt mediu): raspunsurile GPE nu se verifica cu el. */
const ALT_CERTIFICAT = certificatDeProba(STRAINA.privata, STRAINA.publica, { cn: "GPE de proba, alt mediu" });

const ODATA = "2026-12-07T08:00:00.000Z";
const VERSIUNE_NOUA = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHEIA_PLAFONULUI = `gpwebpay-verificare:${MAGAZIN}`;
const GAZDA_TEST = "https://test.3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";
const GAZDA_REALA = "https://3dsecure.gpwebpay.com/pay-ws/v1/PaymentService";
const OPRITE = "BCR GP webpay: plățile sunt oprite până scrii din nou cheile";

const NECITITA = "Nu am putut citi configurarea salvată. Reîncearcă.";
const PREA_DES = "Ai cerut prea multe verificări la BCR GP webpay într-o oră. Așteaptă puțin, apoi încearcă din nou.";
const NESCRISA = "Configurarea nu s-a putut salva. Reîncarcă pagina și încearcă din nou.";
const PAROLA_ORI_FISIERUL = "Cheia privată nu se deschide: ori nu e lipit tot fișierul gpwebpay-pvk.key (de la „-----BEGIN” până la „-----END ...-----”), ori parola nu e a ei. Verifică-le pe amândouă.";
const FARA_NUMAR = "Nu am putut pregăti verificarea la GP webpay (baza de date nu a răspuns), deci nu am trimis nimic. Încearcă din nou peste un minut.";
const OPRITE_SALVATE = "GP webpay a respins cheile salvate, deci nu le mai trimitem. Lipește din nou cheia privată și parola ei (ori cele noi, "
  + "dacă ai făcut altă cheie în portalul GP webpay) și salvează: le verificăm atunci.";
const CERTIFICAT_GRESIT = "Răspunsul GP webpay nu se verifică cu certificatul lipit. Pentru mediul real pune certificatul gpe.signing_prod, pentru "
  + "mediul de test gpe.signing_test (amândouă se descarcă din portalul GP webpay).";
const REFUZ_31 = "GP webpay a respins semnătura (PRCODE 31): cheia privată nu e cea a cărei parte publică o are banca pentru acest număr de "
  + "comerciant, în mediul ales. Verifică dacă ai lipit cheia făcută în portalul GP webpay pentru acest număr și dacă ai ales mediul potrivit.";
const FARA_SERVICIU_URMARE = "Plățile merg, dar starea lor o aflăm numai când clientul se întoarce din pagina băncii, iar rambursările le faci din "
  + "portalul GP webpay. Cere băncii să pornească serviciul web GP webpay pentru contul tău, apoi apasă „Verifică legătura”.";

/** Ce trimite formularul panoului cand omul nu schimba nimic: pornita, test, acelasi numar, fara cheie si parola. */
const FORMULAR = { enabled: true, sandbox: true, merchant_number: MERCHANT, cheie_privata: "", parola_cheii: "", cheie_publica_gpe: CERTIFICAT_GPE };
const cheiaNoua = (p: PerecheDeProba = NOUA, parola = PAROLA_NOUA) => ({ cheie_privata: p.pemCriptat, parola_cheii: parola });

const salveaza = (x: Record<string, unknown> = {}, admin: unknown = lume.baza) => salveazaGp(admin as never, MAGAZIN, { ...FORMULAR, ...x });
const verifica = (admin: unknown = lume.baza) => verificaLegaturaSalvataGp(admin as never, MAGAZIN);

/** Configurarea asa cum sta in baza, nescrisa prin cititor. */
const brut = (): Rand | null =>
  (lume.baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.gpwebpay_config as Rand | null | undefined) ?? null;
const puneConfig = (cfg: Rand | null) => lume.baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { gpwebpay_config: cfg });
const refuzate = () => puneConfig({ ...brut(), chei_refuzate_la: ODATA, chei_refuzate_mesaj: "GP webpay a respins semnătura (PRCODE 31).", legatura_verificata: false });

/** Ce raspunde GPE la intrebarea de verificare; orice alta cerere e o greseala a probei. */
const gpeRaspunde = (cum: (a: ApelGp) => Response | Promise<Response>) => {
  lume.peGpe = (a) => {
    assert.equal(a.operatie, "getPaymentStatus", "verificarea a trimis altceva decat o intrebare despre stare");
    return cum(a);
  };
};
/**
 * Cererea de verificare trebuie sa plece semnata cu cheia `p` (cea scrisa acum in formular). Ce raspunde GPE (primita
 * ori respinsa) hotaraste fiecare proba, cu `gpeRaspunde`.
 */
const semnataCu = (p: PerecheDeProba) => { lume.cheiaMagazinului = p.publica; };
const negasita = eroareLaGpe(15, 0, "Object not found");
const PRIMUL = String(PRIMUL_NUMAR_GP);

const laGpe = () => lume.apeluri.map((a) => [a.adresa, a.merchantNumber, a.numar]);
/* Urmele de eroare ale salvarii si ale verificarii (o veste catre comerciant lasa si ea o urma „warning”, cu textul ei). */
const alarma = (j: { severity: string }) => j.severity === "error" || j.severity === "critical";
const dinSalvare = () => lume.jurnal.filter((j) => j.action === "gpwebpay/salvare" && alarma(j));
const dinVerificare = () => lume.jurnal.filter((j) => j.action === "gpwebpay/verificare" && alarma(j));
const cade = (mesaj: string) => () => ({ data: null, error: { message: mesaj } });

type Esec = Extract<RezultatSalvareGp, { success: false }>;
const esec = (r: RezultatSalvareGp): Esec => {
  assert.equal(r.success, false, JSON.stringify(r));
  return r as Esec;
};

/** Ce se scrie dupa o verificare: toate datele de semnare, versiune noua, intrerupatorul sters. */
function scrisaDupaVerificare(inainte: Rand | null, date: Partial<Record<string, unknown>>, ceAAratat: Rand): Rand {
  const c = brut()!;
  assert.match(String(c.versiune_chei), VERSIUNE_NOUA);
  assert.notEqual(c.versiune_chei, inainte?.versiune_chei);
  return {
    ...(inainte ?? {}),
    enabled: true, sandbox: true, merchant_number: MERCHANT, cheie_privata: CHEIE_MAGAZIN.pemCriptat.trim(), parola_cheii: PAROLA_CHEII,
    cheie_publica_gpe: CERTIFICAT_GPE.trim(), ...date, ...ceAAratat,
    versiune_chei: c.versiune_chei, chei_refuzate_la: "", chei_refuzate_mesaj: "",
  };
}

beforeEach(() => {
  lumeNoua();
  seminte();
});
afterEach(async () => {
  /* Cheile si parola scrise ACUM in formular: nu ajung in jurnal, in vesti ori in vreo cerere catre GPE. */
  const scris = JSON.stringify([lume.jurnal, lume.baza.randuri("notifications")]);
  const trimis = JSON.stringify(lume.apeluri.map((a) => [a.adresa, a.corp]));
  const corp = (pem: string) => pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "").slice(0, 120);
  for (const s of [PAROLA_NOUA, corp(NOUA.pemCriptat), corp(NOUA.pemClar), corp(NOUA_PKCS1.pemCriptat)]) {
    assert.ok(!scris.includes(s), "o cheie ori o parola scrisa in formular a ajuns intr-un text scris");
    assert.ok(!trimis.includes(s), "o cheie ori o parola scrisa in formular a plecat la GPE");
  }
  await inchideLumea();
});

// ═════════════════════════════════════════════════════════════════════════════

describe("numai comutatorul: nimic nu pleaca la GPE", () => {
  test("oprirea metodei: se scrie numai comutatorul; numarul, cheile, versiunea si bifele raman; nicio cerere, niciun plafon", async () => {
    const inainte = brut();
    assert.deepEqual(await salveaza({ enabled: false }), { success: true, verificata: null, oprita: false });
    assert.deepEqual(brut(), { ...inainte, enabled: false });
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
    assert.deepEqual(dinSalvare(), []);
  });

  test("repornirea, fara nimic schimbat: tot nimic la GPE", async () => {
    puneConfig({ ...brut(), enabled: false });
    assert.deepEqual(await salveaza(), { success: true, verificata: null, oprita: false });
    assert.equal(brut()!.enabled, true);
    assert.deepEqual(lume.apeluri, []);
  });

  test("⚠ cu datele refuzate: comutatorul se salveaza, raspunsul spune ca platile raman oprite, intrerupatorul ramane", async () => {
    refuzate();
    assert.deepEqual(await salveaza(), {
      success: true, verificata: null, oprita: true,
      avertisment: `Am salvat, dar plățile prin BCR GP webpay rămân oprite: ${OPRITE_SALVATE}`,
    });
    assert.equal(cfgInBaza().chei_refuzate_la, ODATA);
    assert.deepEqual(lume.apeluri, []);
  });

  test("cu datele refuzate, oprirea metodei nu mai avertizeaza (oricum nu se ofera)", async () => {
    refuzate();
    assert.deepEqual(await salveaza({ enabled: false }), { success: true, verificata: null, oprita: true });
  });

  test("⚠ pornirea cere o cheie salvata care se deschide; OPRIREA merge oricum (cheia nedecriptata ori parola stricata)", async () => {
    puneConfig({ ...brut(), parola_cheii: "enc.v1.AAAA" });
    assert.deepEqual(esec(await salveaza()), {
      success: false, fel: "gresit", camp: "cheie_privata",
      error: "Cheia salvată nu se mai deschide cu parola salvată. Lipește din nou cheia privată și parola ei.",
    });
    puneConfig({ ...brut(), cheie_privata: "enc.v1.BBBB" });
    assert.deepEqual(esec(await salveaza()), {
      success: false, fel: "gresit", camp: "cheie_privata",
      error: "Cheia privată salvată nu se mai poate citi. Lipește din nou cheia privată și parola ei.",
    });
    assert.deepEqual(await salveaza({ enabled: false }), { success: true, verificata: null, oprita: false });
    assert.equal(brut()!.enabled, false);
    assert.deepEqual(lume.apeluri, []);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠ un comutator stricat din formular inseamna metoda OPRITA (ca mediul stricat, care inseamna TEST)", async () => {
    for (const enabled of ["true", "false", 1, "on"]) {
      puneConfig({ ...brut(), enabled: true });
      assert.deepEqual(await salveaza({ enabled }), { success: true, verificata: null, oprita: false }, JSON.stringify(enabled));
      assert.equal(brut()!.enabled, false, JSON.stringify(enabled));
    }
    assert.deepEqual(lume.apeluri, []);
  });

  test("campurile pe care nu le scrie formularul nu se pot scrie din browser (versiunea, bifele, intrerupatorul)", async () => {
    refuzate();
    const inainte = brut();
    await salveaza({ legatura_verificata: true, serviciu_web: "da", versiune_chei: "a-mea", chei_refuzate_la: "", chei_refuzate_mesaj: "" });
    assert.deepEqual(brut(), inainte);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("date noi: O SINGURA intrebare la GPE, apoi scrierea", () => {
  test("✅ cheie si parola noi, GPE raspunde semnat „plata negasita” (15): verificate, serviciul web pornit, versiune noua", async () => {
    semnataCu(NOUA);
    gpeRaspunde(negasita);
    const inainte = brut();
    assert.deepEqual(await salveaza(cheiaNoua()), { success: true, verificata: true, oprita: false });
    assert.deepEqual(laGpe(), [[GAZDA_TEST, MERCHANT, PRIMUL]]);
    assert.deepEqual(brut(), scrisaDupaVerificare(inainte, { cheie_privata: NOUA.pemCriptat.trim(), parola_cheii: PAROLA_NOUA }, {
      legatura_verificata: true, serviciu_web: "da",
    }));
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), 1);
    assert.equal(lume.ferestre.get(CHEIA_PLAFONULUI), 3600);
    assert.deepEqual(notificari(), []);
  });

  test("⚠ numarul verificarii vine din sirul platilor si nu se mai da niciunei plati", async () => {
    semnataCu(NOUA);
    gpeRaspunde(negasita);
    await salveaza(cheiaNoua());
    const p = await plataTrimisa();
    assert.equal(String(p.numar), String(PRIMUL_NUMAR_GP + 1));
    assert.deepEqual(plati().map((x) => String(x.numar)), [String(PRIMUL_NUMAR_GP + 1)]);
  });

  test("✅ datele noi sterg intrerupatorul pus pe cele vechi", async () => {
    refuzate();
    semnataCu(NOUA);
    gpeRaspunde(negasita);
    assert.deepEqual(await salveaza(cheiaNoua()), { success: true, verificata: true, oprita: false });
    assert.equal(cfgInBaza().chei_refuzate_la, "");
    assert.equal(cfgInBaza().chei_refuzate_mesaj, "");
    assert.equal(cfgInBaza().legatura_verificata, true);
  });

  test("mediul real: intrebarea pleaca la gazda reala, iar mediul se scrie", async () => {
    gpeRaspunde(negasita);
    assert.equal((await salveaza({ sandbox: false })).success, true);
    assert.deepEqual(laGpe(), [[GAZDA_REALA, MERCHANT, PRIMUL]]);
    assert.equal(cfgInBaza().sandbox, false);
  });

  test("⚠ un mediu lipsa ori stricat din formular inseamna mediul de TEST, nu bani adevarati", () => {
    const vechea = citesteConfigGpwebpay(null);
    for (const sandbox of [undefined, "false", 0, null]) {
      const plan = planulSalvariiGp(vechea, { ...FORMULAR, ...cheiaNoua(CHEIE_MAGAZIN, PAROLA_CHEII), sandbox });
      assert.equal(plan.fel, "verifica");
      assert.equal(plan.fel === "verifica" && plan.date.sandbox, true, `sandbox ${String(sandbox)}`);
    }
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("numarul de comerciant se curata de spatii; PAROLA NU (spatiile pot fi ale ei: cheia se deschide numai cu ele)", () => {
    const cuSpatii = " Parola cu spatii_4x ";
    const cheie = perecheDeProba({ parola: cuSpatii });
    const plan = planulSalvariiGp(citesteConfigGpwebpay(null), { ...FORMULAR, merchant_number: ` ${MERCHANT} `, ...cheiaNoua(cheie, cuSpatii) });
    assert.equal(plan.fel, "verifica", JSON.stringify(plan));
    assert.equal(plan.fel === "verifica" && plan.date.merchant_number, MERCHANT);
    assert.equal(plan.fel === "verifica" && plan.date.parola_cheii, cuSpatii);
  });

  test("numai alt numar de comerciant: se verifica cu cheile salvate, pe numarul nou", async () => {
    gpeRaspunde(negasita);
    assert.equal((await salveaza({ merchant_number: "1234567890" })).success, true);
    assert.deepEqual(laGpe(), [[GAZDA_TEST, "1234567890", PRIMUL]]);
    assert.equal(cfgInBaza().merchant_number, "1234567890");
    assert.equal(cfgInBaza().cheie_privata, CHEIE_MAGAZIN.pemCriptat.trim());
  });

  test("numai alt certificat GPE: se verifica (raspunsul trebuie sa treaca de certificatul NOU)", async () => {
    const inainte = brut();
    puneConfig({ ...inainte, cheie_publica_gpe: ALT_CERTIFICAT });
    gpeRaspunde(negasita);
    assert.equal((await salveaza({ cheie_publica_gpe: CERTIFICAT_GPE })).success, true);
    assert.equal(lume.apeluri.length, 1);
    assert.equal(cfgInBaza().cheie_publica_gpe, CERTIFICAT_GPE.trim());
  });

  test("⚠ aceeasi parola scrisa din nou e o verificare ceruta de om: pleaca", async () => {
    gpeRaspunde(negasita);
    assert.deepEqual(await salveaza({ parola_cheii: PAROLA_CHEII }), { success: true, verificata: true, oprita: false });
    assert.equal(lume.apeluri.length, 1);
  });

  test("o cheie PKCS#1 criptata cu 3DES se primeste la fel", async () => {
    semnataCu(NOUA_PKCS1);
    gpeRaspunde(negasita);
    assert.deepEqual(await salveaza(cheiaNoua(NOUA_PKCS1)), { success: true, verificata: true, oprita: false });
  });

  test("o cheie necriptata se primeste (parola ei nu conteaza), dar parola ramane ceruta", async () => {
    semnataCu(NOUA);
    gpeRaspunde(negasita);
    assert.deepEqual(await salveaza({ cheie_privata: NOUA.pemClar, parola_cheii: "orice-parola" }), { success: true, verificata: true, oprita: false });
  });

  test("⚠ GPE cunoaste deja numarul nou (alt program pe acelasi cont): salvate si verificate, dar omul afla, iar noi avem urma", async () => {
    semnataCu(NOUA);
    gpeRaspunde(stareLaGpe("8", "CAPTURED"));
    assert.deepEqual(await salveaza(cheiaNoua()), {
      success: true, verificata: true, oprita: false,
      avertisment: `Am salvat și legătura merge. Atenție: GP webpay cunoaște deja numărul de plată nou cu care am verificat legătura (${PRIMUL}): `
        + "pare că alt program trimite plăți pe același număr de comerciant, cu numere din șirul folosit de Edinio. Plățile pot fi respinse ori "
        + "încurcate cu ale lui. Caută numărul în portalul GP webpay înainte să primești plăți prin Edinio.",
    });
    assert.equal(cfgInBaza().legatura_verificata, true);
    assert.deepEqual(dinSalvare().map((j) => j.severity), ["error"]);
  });

  test("⚠ serviciul web nu e ingaduit contului (25): salvate NEverificate, serviciul web notat oprit, omul afla ce inseamna", async () => {
    semnataCu(NOUA);
    gpeRaspunde(eroareLaGpe(25, 0, "Operation not allowed"));
    const inainte = brut();
    assert.deepEqual(await salveaza(cheiaNoua()), {
      success: true, verificata: false, oprita: false,
      avertisment: "Am salvat, dar GP webpay spune că serviciul web nu e îngăduit contului tău (PRCODE 25). Cheile se verifică abia la prima plată. "
        + FARA_SERVICIU_URMARE,
    });
    assert.deepEqual(brut(), scrisaDupaVerificare(inainte, { cheie_privata: NOUA.pemCriptat.trim(), parola_cheii: PAROLA_NOUA }, {
      legatura_verificata: false, serviciu_web: "nu",
    }));
  });

  for (const [nume, cum, despre] of [
    ["tacere", taceGpe(), "GP webpay nu a răspuns la timp."],
    ["eroare generala nesemnata", eroareInternaLaGpe(), "GP webpay a răspuns cu o eroare generală"],
    ["eroare tehnica semnata (1000)", eroareLaGpe(1000, 0, "Technical problem"), "GP webpay a răspuns cu PRCODE 1000, SRCODE 0"],
  ] as const) {
    test(`nelamurit (${nume}): salvate NEverificate, cu serviciul web nestiut; prima plata le incearca`, async () => {
      semnataCu(NOUA);
      gpeRaspunde(cum);
      puneConfig({ ...brut(), serviciu_web: "nu" });
      const inainte = brut();
      const r = await salveaza(cheiaNoua());
      assert.equal(r.success && r.verificata, false);
      assert.equal(r.success && r.oprita, false);
      assert.ok(r.success && r.avertisment!.startsWith(`Am salvat datele, dar nu am putut verifica legătura cu GP webpay: ${despre}`), JSON.stringify(r));
      assert.ok(r.success && r.avertisment!.endsWith("Prima plată le va încerca: dacă banca le refuză, oprim plățile și te anunțăm. "
        + "Poți apăsa „Verifică legătura” când banca răspunde din nou."));
      assert.deepEqual(brut(), scrisaDupaVerificare(inainte, { cheie_privata: NOUA.pemCriptat.trim(), parola_cheii: PAROLA_NOUA }, {
        legatura_verificata: false, serviciu_web: "",
      }));
      assert.equal(lume.apeluri.length, 1, "salvarea a trimis datele a doua oara");
    });
  }
});

// ═════════════════════════════════════════════════════════════════════════════

describe("GPE refuza datele scrise: NIMIC nu se scrie", () => {
  test("⚠ semnatura respinsa (31): nimic scris, nicio veste, niciun intrerupator; datele vechi raman", async () => {
    semnataCu(NOUA);
    gpeRaspunde(eroareLaGpe(31, 0, "Wrong digest"));
    const inainte = brut();
    assert.deepEqual(esec(await salveaza(cheiaNoua())), {
      success: false, fel: "refuzate", oprite: false,
      error: `${REFUZ_31} Nu am salvat nimic. Datele salvate înainte au rămas neschimbate.`,
    });
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(notificari(), []);
    assert.equal(lume.apeluri.length, 1);
  });

  test("numarul de comerciant necunoscut (11): textul lui", async () => {
    gpeRaspunde(eroareLaGpe(11, 0, "Unknown merchant"));
    assert.deepEqual(esec(await salveaza({ merchant_number: "1234567890" })), {
      success: false, fel: "refuzate", oprite: false,
      error: "GP webpay nu cunoaște numărul de comerciant (PRCODE 11) în mediul ales. Verifică numărul de comerciant și mediul ales (Test ori "
        + "Real). Nu am salvat nimic. Datele salvate înainte au rămas neschimbate.",
    });
  });

  test("cu datele salvate deja refuzate: raspunsul spune ca platile raman oprite", async () => {
    refuzate();
    semnataCu(NOUA);
    gpeRaspunde(eroareLaGpe(31));
    assert.deepEqual(esec(await salveaza(cheiaNoua())), {
      success: false, fel: "refuzate", oprite: true,
      error: `${REFUZ_31} Nu am salvat nimic. Plățile prin BCR GP webpay rămân oprite până când GP webpay primește cheile scrise de tine.`,
    });
    assert.equal(cfgInBaza().chei_refuzate_la, ODATA);
  });

  test("la prima salvare (nimic salvat inainte), fara fraza despre datele vechi", async () => {
    puneConfig(null);
    gpeRaspunde(eroareLaGpe(31));
    assert.deepEqual(esec(await salveaza(cheiaNoua(CHEIE_MAGAZIN, PAROLA_CHEII))), {
      success: false, fel: "refuzate", oprite: false, error: `${REFUZ_31} Nu am salvat nimic.`,
    });
    assert.equal(brut(), null);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("⚠⚠ raspunsul GPE nu se verifica cu certificatul dat: NIMIC nu se scrie", () => {
  test("certificatul lipit e al altui mediu: greseala pe campul lui, nimic scris, urma pentru noi", async () => {
    gpeRaspunde(negasita);
    const inainte = brut();
    assert.deepEqual(esec(await salveaza({ cheie_publica_gpe: ALT_CERTIFICAT })), {
      success: false, fel: "gresit", camp: "cheie_publica_gpe", error: `${CERTIFICAT_GRESIT} Nu am salvat nimic.`,
    });
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(dinSalvare().map((j) => j.severity), ["error"]);
  });

  test("un raspuns semnat de altcineva decat GPE, la fel", async () => {
    semnataCu(NOUA);
    gpeRaspunde(eroareLaGpe(15, 0, undefined, { gpe: STRAINA.privata }));
    const inainte = brut();
    assert.equal(esec(await salveaza(cheiaNoua())).fel, "gresit");
    assert.deepEqual(brut(), inainte);
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("greseli prinse INAINTEA oricarei cereri (nimic la GPE, niciun plafon)", () => {
  const faraCerere = async (x: Record<string, unknown>, camp: string, error: string) => {
    const inainte = brut();
    assert.deepEqual(esec(await salveaza(x)), { success: false, fel: "gresit", camp, error });
    assert.deepEqual(lume.apeluri, []);
    assert.equal(lume.limite.get(CHEIA_PLAFONULUI), undefined);
    assert.deepEqual(brut(), inainte);
  };

  test("numarul de comerciant: lipsa ori cu alte semne", async () => {
    await faraCerere({ merchant_number: "" }, "merchant_number", "Numărul de comerciant este obligatoriu.");
    await faraCerere({ merchant_number: "98765|4321" }, "merchant_number",
      "Numărul de comerciant are cel mult 10 caractere, numai litere și cifre. Copiază-l exact din contractul ori din e-mailul primit de la bancă.");
  });

  test("in campul cheii private: un certificat ori o cheie publica", async () => {
    await faraCerere({ cheie_privata: CERTIFICAT_GPE }, "cheie_privata",
      "Ai lipit o cheie publică ori un certificat. Aici intră cheia PRIVATĂ a magazinului (fișierul gpwebpay-pvk.key).");
    await faraCerere({ cheie_privata: PUBLICA_MAGAZINULUI }, "cheie_privata",
      "Ai lipit o cheie publică ori un certificat. Aici intră cheia PRIVATĂ a magazinului (fișierul gpwebpay-pvk.key).");
  });

  test("⚠ parola scrisa nu deschide cheia salvata", async () => {
    await faraCerere({ parola_cheii: "alta-parola" }, "parola_cheii",
      "Parola nu deschide cheia privată. Scrie parola aleasă când ai făcut cheia în portalul GP webpay.");
  });

  test("⚠ cheia noua nu se deschide cu parola salvata: se cere si parola ei", async () => {
    await faraCerere({ cheie_privata: NOUA.pemCriptat }, "parola_cheii",
      "Cheia nouă nu se deschide cu parola salvată: scrie și parola ei (aleasă când ai făcut cheia în portalul GP webpay).");
  });

  test("cheie noua cu parola gresita", async () => {
    await faraCerere({ cheie_privata: NOUA.pemCriptat, parola_cheii: PAROLA_CHEII }, "parola_cheii",
      "Parola nu deschide cheia privată. Scrie parola aleasă când ai făcut cheia în portalul GP webpay.");
  });

  test("o cheie care nu e RSA ori e prea mica", async () => {
    const text = "Cheia privată nu e o cheie RSA de 2048 până la 4096 de biți, ca cele făcute de portalul GP webpay.";
    await faraCerere(cheiaNoua({ ...NOUA, pemCriptat: CHEIE_EC }), "cheie_privata", text);
    await faraCerere(cheiaNoua(MICA), "cheie_privata", text);
  });

  test("o cheie stricata (antetul bun, continutul nu): necriptata, „nu recunosc”; criptata, fisierul ori parola", async () => {
    const strica = (pem: string) => pem.replace(/\n[A-Za-z0-9+/]{20}/, "\n!!!!!!!!!!!!!!!!!!!!");
    await faraCerere(cheiaNoua({ ...NOUA, pemCriptat: strica(NOUA.pemClar) }), "cheie_privata",
      "Nu recunosc cheia privată. Lipește tot conținutul fișierului gpwebpay-pvk.key, de la „-----BEGIN” până la „-----END ...-----”.");
    await faraCerere(cheiaNoua({ ...NOUA, pemCriptat: strica(NOUA.pemCriptat) }), "cheie_privata", PAROLA_ORI_FISIERUL);
  });

  /* Gasite masurand, la proba mutatiilor (08.12.2026): o parola gresita trece uneori de umplutura (cam una din 250). */
  test("⚠ cheie noua cu o parola gresita care trece de umplutura: se spun amandoua, fisierul si parola", async () => {
    await faraCerere({ cheie_privata: NOUA.pemCriptat, parola_cheii: parolaCareTreceDeUmplutura(NOUA.pemCriptat) }, "cheie_privata",
      PAROLA_ORI_FISIERUL);
  });

  test("⚠ parola scrisa trece de umplutura pe cheia salvata: e parola (cheia s-a deschis cand a fost salvata)", async () => {
    await faraCerere({ parola_cheii: parolaCareTreceDeUmplutura(CHEIE_MAGAZIN.pemCriptat) }, "parola_cheii",
      "Parola nu deschide cheia privată. Scrie parola aleasă când ai făcut cheia în portalul GP webpay.");
  });

  test("⚠ cheia publica a magazinului pusa in locul certificatului GPE", async () => {
    await faraCerere({ ...cheiaNoua(), cheie_publica_gpe: PUBLICA_MAGAZINULUI }, "cheie_publica_gpe",
      "Ai pus cheia publică a magazinului (perechea cheii private) în locul certificatului GP webpay. Aici intră gpe.signing_test (test) ori "
      + "gpe.signing_prod (real), din portalul GP webpay.");
  });

  test("certificatul GPE: lipsa, o cheie privata, text de nerecunoscut", async () => {
    await faraCerere({ cheie_publica_gpe: "" }, "cheie_publica_gpe",
      "Cheia publică a GP webpay este obligatorie: certificatul gpe.signing_test (pentru test) ori gpe.signing_prod (real), din portalul GP webpay.");
    await faraCerere({ cheie_publica_gpe: NOUA.pemCriptat }, "cheie_publica_gpe",
      "Ai lipit o cheie PRIVATĂ în locul certificatului GP webpay. Cheia privată nu se pune aici; certificatul GP webpay e public.");
    await faraCerere({ cheie_publica_gpe: "nu e un certificat" }, "cheie_publica_gpe",
      "Nu recunosc certificatul GP webpay. Lipește conținutul fișierului gpe.signing_test.pem ori gpe.signing_prod.pem (ori al fișierului .cer).");
  });

  test("⚠ certificatul GPE cu forma buna, dar cheia din el nu e una a GPE: se afla pe server, la salvare, fara nicio cerere", async () => {
    /* Forma o citeste si browserul (`formaCheiiGpe`); cheia din certificat se citeste numai aici. */
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString();
    await faraCerere({ ...cheiaNoua(), cheie_publica_gpe: ec }, "cheie_publica_gpe", "Certificatul lipit nu poartă o cheie RSA, ca cel al GP webpay.");
    const mica = MICA.publica.export({ type: "spki", format: "pem" }).toString();
    await faraCerere({ ...cheiaNoua(), cheie_publica_gpe: mica }, "cheie_publica_gpe",
      "Certificatul lipit poartă o cheie de altă mărime decât cea a GP webpay (2048 de biți).");
    const FORMAT = "Nu recunosc certificatul GP webpay. Lipește conținutul fișierului gpe.signing_test.pem ori gpe.signing_prod.pem (ori al fișierului .cer).";
    /* Antetul si capatul bune, continutul nu: forma trece in browser, certificatul nu se citeste. */
    await faraCerere({ ...cheiaNoua(), cheie_publica_gpe: `-----BEGIN CERTIFICATE-----\n${"QUJD".repeat(200)}\n-----END CERTIFICATE-----` },
      "cheie_publica_gpe", FORMAT);
    /* Base64 curat, destul de lung, dar nu un certificat. */
    await faraCerere({ ...cheiaNoua(), cheie_publica_gpe: "QUJD".repeat(200) }, "cheie_publica_gpe", FORMAT);
  });

  test("prima salvare: fara cheie, ori cu cheie dar fara parola", async () => {
    puneConfig(null);
    await faraCerere({}, "cheie_privata", "Cheia privată este obligatorie: lipește conținutul fișierului gpwebpay-pvk.key din portalul GP webpay.");
    await faraCerere({ cheie_privata: NOUA.pemCriptat }, "parola_cheii",
      "Parola cheii este obligatorie: e parola aleasă când ai făcut cheia în portalul GP webpay.");
  });

  test("⚠⚠ cu datele refuzate, NUMAI certificatul schimbat nu retrimite cheia refuzata", async () => {
    refuzate();
    puneConfig({ ...brut(), cheie_publica_gpe: ALT_CERTIFICAT });
    await faraCerere({ cheie_publica_gpe: CERTIFICAT_GPE }, "cheie_privata", OPRITE_SALVATE);
  });

  test("cu datele refuzate, alt numar de comerciant ori alt mediu pleaca (alta pereche decat cea refuzata)", async () => {
    refuzate();
    gpeRaspunde(negasita);
    assert.equal((await salveaza({ merchant_number: "1234567890" })).success, true);
    assert.equal(cfgInBaza().chei_refuzate_la, "");
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("plafonul si baza de date", () => {
  test(`⚠ cel mult ${VERIFICARI_GPWEBPAY_PE_ORA} verificari pe ora (salvari si „Verifică legătura” impreuna); apoi nimic nu pleaca`, async () => {
    gpeRaspunde(negasita);
    for (let i = 0; i < VERIFICARI_GPWEBPAY_PE_ORA - 1; i++) assert.equal((await salveaza({ parola_cheii: PAROLA_CHEII })).success, true);
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.deepEqual(esec(await salveaza({ parola_cheii: PAROLA_CHEII })), { success: false, fel: "eroare", error: PREA_DES });
    assert.deepEqual(await verifica(), { fel: "eroare", mesaj: PREA_DES });
    assert.equal(lume.apeluri.length, VERIFICARI_GPWEBPAY_PE_ORA);
  });

  test("plafonul cazut lasa verificarea sa treaca (ca in tot proiectul)", async () => {
    lume.limiteleCad = true;
    gpeRaspunde(negasita);
    assert.equal((await salveaza({ parola_cheii: PAROLA_CHEII })).success, true);
  });

  test("setarile nu se pot citi: nimic la GPE", async () => {
    assert.deepEqual(esec(await salveaza(cheiaNoua(), cuInterogarea(1, cade("baza a cazut"), "store_settings"))),
      { success: false, fel: "eroare", error: NECITITA });
    assert.deepEqual(await verifica(cuInterogarea(1, cade("baza a cazut"), "store_settings")), { fel: "eroare", mesaj: NECITITA });
    assert.deepEqual(lume.apeluri, []);
  });

  test("⚠ magazinul fara rand de setari: se afla INAINTE de a trimite ceva la GPE", async () => {
    lume.baza.sterge("store_settings", () => true);
    assert.deepEqual(esec(await salveaza(cheiaNoua())), { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(lume.apeluri, []);
    assert.deepEqual(dinSalvare().map((j) => j.severity), ["error"]);
  });

  test("numarul nou nu se poate lua: nimic la GPE", async () => {
    lume.baza.cadeFunctia("gpwebpay_numar_nou");
    assert.deepEqual(esec(await salveaza({ parola_cheii: PAROLA_CHEII })), { success: false, fel: "eroare", error: FARA_NUMAR });
    lume.baza.cadeFunctia("gpwebpay_numar_nou");
    assert.deepEqual(await verifica(), { fel: "eroare", mesaj: FARA_NUMAR });
    assert.deepEqual(lume.apeluri, []);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("un numar nou dat de baza gol, cu zero in fata ori mai lung de 15 cifre: tot nimic la GPE", async () => {
    for (const dat of [null, "0", "0123", "1234567890123456"]) {
      /* Fiecare valoare cu plafonul de la zero (6 verificari pe ora, iar aici sunt opt). */
      lume.limite.delete(CHEIA_PLAFONULUI);
      lume.baza.functie("gpwebpay_numar_nou", () => dat);
      assert.deepEqual(esec(await salveaza({ parola_cheii: PAROLA_CHEII })), { success: false, fel: "eroare", error: FARA_NUMAR }, String(dat));
      assert.deepEqual(await verifica(), { fel: "eroare", mesaj: FARA_NUMAR }, String(dat));
    }
    assert.deepEqual(lume.apeluri, []);
  });

  test("scrierea cade dupa ce GPE a primit datele: omul afla ca nu s-a salvat, noi avem urma", async () => {
    gpeRaspunde(negasita);
    lume.baza.cadeFunctia("jsonb_merge_config");
    const inainte = brut();
    assert.deepEqual(esec(await salveaza({ parola_cheii: PAROLA_CHEII })), { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(dinSalvare().map((j) => [j.severity, j.message]), [["error", "configurarea BCR GP webpay nu s-a scris: functia a cazut"]]);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠ o scriere „reusita” care nu se regaseste la recitire (alta salvare deodata, ori baza n-a scris): NESALVATA, cu urma", async () => {
    gpeRaspunde(negasita);
    lume.baza.functie("jsonb_merge_config", () => null);
    const inainte = brut();
    assert.deepEqual(esec(await salveaza({ parola_cheii: PAROLA_CHEII })), { success: false, fel: "eroare", error: NESCRISA });
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(dinSalvare().map((j) => [j.severity, j.message]), [["error", "configurarea BCR GP webpay nu s-a scris intreaga (recitita, difera de petic)"]]);
  });

  test("scrierea de numai comutator cade: la fel", async () => {
    lume.baza.cadeFunctia("jsonb_merge_config");
    assert.deepEqual(esec(await salveaza({ enabled: false })), { success: false, fel: "eroare", error: NESCRISA });
  });
});

// ═════════════════════════════════════════════════════════════════════════════

describe("„Verifică legătura”: o intrebare cu datele SALVATE", () => {
  test("✅ GPE primeste cheia si serviciul web raspunde: legatura bifata, serviciul web notat pornit", async () => {
    puneConfig({ ...brut(), legatura_verificata: false, serviciu_web: "" });
    gpeRaspunde(negasita);
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.deepEqual(laGpe(), [[GAZDA_TEST, MERCHANT, PRIMUL]]);
    assert.equal(cfgInBaza().legatura_verificata, true);
    assert.equal(cfgInBaza().serviciu_web, "da");
    assert.equal(cfgInBaza().versiune_chei, "versiunea-1");
  });

  test("⚠ cu serviciul web stiut oprit SE TRIMITE (asa afla Edinio ca banca l-a pornit) si se noteaza pornit", async () => {
    puneConfig({ ...brut(), serviciu_web: "nu" });
    gpeRaspunde(negasita);
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.equal(cfgInBaza().serviciu_web, "da");
  });

  test("serviciul web oprit (25): notat, omul afla ce inseamna", async () => {
    gpeRaspunde(eroareLaGpe(25));
    assert.deepEqual(await verifica(), {
      fel: "fara_serviciu",
      mesaj: `GP webpay spune că serviciul web nu e îngăduit contului tău (PRCODE 25). ${FARA_SERVICIU_URMARE}`,
    });
    assert.equal(cfgInBaza().serviciu_web, "nu");
    assert.equal(cfgInBaza().legatura_verificata, true, "25 nu sterge o legatura verificata inainte");
  });

  test("⚠⚠ GPE respinge cheia salvata (31): intrerupatorul se pune, comerciantul afla o data, noi avem urma critica", async () => {
    gpeRaspunde(eroareLaGpe(31));
    assert.deepEqual(await verifica(), {
      fel: "credentiale",
      mesaj: "GP webpay a respins semnătura (PRCODE 31): cheia privată salvată nu e cea a cărei parte publică o are banca pentru numărul de "
        + "comerciant. Am oprit plățile prin BCR GP webpay până când salvezi cheile corecte: lipește cheia privată și parola ei și salvează.",
    });
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.equal(cfgInBaza().legatura_verificata, false);
    assert.deepEqual(titluri(), [OPRITE]);
    assert.match(String(notificari()[0].message), /^La verificarea legăturii, GP webpay a respins semnătura ori numărul de comerciant din configurare\./);
    assert.deepEqual(dinVerificare().map((j) => j.severity), ["critical"]);
    /* A doua apasare nu mai trimite nimic. */
    assert.deepEqual(await verifica(), { fel: "oprita", mesaj: OPRITE_SALVATE });
    assert.equal(lume.apeluri.length, 1);
  });

  test("⚠ refuzul unor date inlocuite intre timp (o salvare in aceeasi clipa) nu opreste datele noi si nu spune „am oprit”", async () => {
    gpeRaspunde((a) => {
      puneConfig({ ...brut(), versiune_chei: "versiunea-2" });
      return eroareLaGpe(31)(a);
    });
    const r = await verifica();
    assert.equal(r.fel, "credentiale");
    assert.ok(r.fel === "credentiale" && r.mesaj.endsWith("Lipește cheia privată corectă și parola ei, apoi salvează."));
    assert.equal(cfgInBaza().chei_refuzate_la, "");
    assert.deepEqual(titluri(), []);
  });

  test("⚠ refuzul pe care baza nu-l poate nota: omul afla oricum, dar raspunsul nu spune „am oprit”", async () => {
    gpeRaspunde(eroareLaGpe(31));
    lume.baza.cadeFunctia("gpwebpay_noteaza_refuz");
    const r = await verifica();
    assert.ok(r.fel === "credentiale" && r.mesaj.endsWith("Lipește cheia privată corectă și parola ei, apoi salvează."));
    assert.deepEqual(titluri(), [OPRITE]);
    assert.deepEqual(urme("critical").length, 2);
  });

  test("nicio data salvata ori cheia nedecriptata: nimic la GPE", async () => {
    puneConfig(null);
    assert.deepEqual(await verifica(), {
      fel: "eroare",
      mesaj: "Nu există date salvate. Scrie numărul de comerciant, cheia privată, parola ei și certificatul GP webpay, apoi salvează: le verificăm atunci.",
    });
    puneConfig({ ...CFG_BRUT, cheie_privata: "enc.v1.AAAA" });
    assert.deepEqual(await verifica(), {
      fel: "eroare", mesaj: "Cheia salvată nu se mai poate citi. Lipește din nou cheia privată și parola ei, apoi salvează.",
    });
    puneConfig({ ...brut(), cheie_privata: CHEIE_MAGAZIN.pemCriptat, parola_cheii: "alta-parola" });
    assert.deepEqual(await verifica(), {
      fel: "eroare",
      mesaj: "Cheile salvate nu se mai pot folosi (cheia nu se deschide cu parola ei ori certificatul nu se citește). Scrie-le din nou și salvează.",
    });
    assert.deepEqual(lume.apeluri, []);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("numarul salvat, dar fara cheie: tot „Nu există date salvate”, nimic la GPE", async () => {
    puneConfig({ ...brut(), cheie_privata: "" });
    assert.deepEqual(await verifica(), {
      fel: "eroare",
      mesaj: "Nu există date salvate. Scrie numărul de comerciant, cheia privată, parola ei și certificatul GP webpay, apoi salvează: le verificăm atunci.",
    });
    assert.deepEqual(lume.apeluri, []);
  });

  test("nelamurit (tacere): nimic schimbat", async () => {
    puneConfig({ ...brut(), legatura_verificata: false });
    const inainte = brut();
    gpeRaspunde(taceGpe());
    assert.deepEqual(await verifica(), {
      fel: "necunoscut",
      mesaj: "Nu am putut verifica legătura cu GP webpay: GP webpay nu a răspuns la timp. Nu am schimbat nimic. Încearcă din nou peste câteva minute.",
    });
    assert.deepEqual(brut(), inainte);
  });

  test("⚠ raspunsul nu se verifica cu certificatul salvat: nimic schimbat, omul afla ce certificat sa puna, noi avem urma", async () => {
    gpeRaspunde(eroareLaGpe(15, 0, undefined, { gpe: STRAINA.privata }));
    const inainte = brut();
    assert.deepEqual(await verifica(), { fel: "necunoscut", mesaj: `${CERTIFICAT_GRESIT} Pune certificatul potrivit și salvează. Nu am schimbat nimic.` });
    assert.deepEqual(brut(), inainte);
    assert.deepEqual(dinVerificare().map((j) => j.severity), ["error"]);
  });

  test("⚠ GPE cunoaste deja numarul nou: legatura e buna, dar omul afla", async () => {
    gpeRaspunde(stareLaGpe("8", "CAPTURED"));
    const r = await verifica();
    assert.equal(r.fel, "buna");
    assert.ok(r.fel === "buna" && r.mesaj?.startsWith(`Legătura merge. Atenție: GP webpay cunoaște deja numărul de plată nou cu care am verificat legătura (${PRIMUL})`));
    assert.deepEqual(dinVerificare().map((j) => j.severity), ["error"]);
  });

  test("mediul real: la gazda reala", async () => {
    puneConfig({ ...brut(), sandbox: false });
    gpeRaspunde(negasita);
    await verifica();
    assert.deepEqual(laGpe(), [[GAZDA_REALA, MERCHANT, PRIMUL]]);
  });
});
