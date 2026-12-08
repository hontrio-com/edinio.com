import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { imbinaConfigIngInBaza, puneAccesulIngInBaza, refuzurileDinBaza } from "./baza-de-proba";
import { citesteConfigIngwebpay, ingwebpayGata } from "./config";
import { VERIFICARI_ING_PE_ORA, salveazaIngwebpay, verificaLegaturaSalvataIng, type OptiuniVerificareIng } from "./salvare";
import { noteazaAccesulRefuzatIng } from "./server";

/*
 * ═══ SALVAREA CONFIGURARII ING WEBPAY SI „VERIFICA LEGATURA”, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `salvare.ts`, cu baza de proba a proiectului (socoteala refuzurilor si functiile de acces
 * sunt copiile din `baza-de-proba.ts`) si cu ING inlocuit la nivel de `fetch`. Se masoara ce a plecat la banca (cate
 * cereri, cu ce date), ce a ramas scris in configurare si in socoteala, si ce i se spune omului.
 *
 * Ce apara, pe scurt: dupa TREI parole gresite la rand ING blocheaza utilizatorul (ghidul bancii), deci
 *   - nimic nu pleaca la ING fara o parola scrisa acum de om (ori fara apasarea lui pe „Verifica legatura”);
 *   - o verificare e o singura cerere;
 *   - de la doua verificari neprimite in sus, urmatoarea pleaca numai cu confirmarea omului.
 *
 * ⚠ Raspunsurile bancii au forma din ghidul ei; nimic de aici nu a fost masurat pe mediul ING. Datele de acces sunt
 * nascocite.
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const PAROLA = "Parola-de-proba_1";
const PAROLA_NOUA = "Parola-noua_2";
const SALVATA = {
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
  legatura_verificata: true, versiune_acces: "versiunea-1",
};
const OPRITA = { acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied", legatura_verificata: false };
const TITLU_OPRIRE = "ING WebPay: plățile sunt oprite până scrii din nou datele de acces";

type Apel = { adresa: string; serviciu: string; corp: URLSearchParams };
let baza: BazaInMemorie;
let apeluri: Apel[];
let peIng: (a: Apel) => Response;
let limitari: Array<[string, number, number]>;
let limitaPermite: boolean;
const fetchOriginal = globalThis.fetch;

const json = (corp: unknown, status = 200) => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
/** Ce raspunde ING la intrebarea de verificare. */
const PRIMITE = () => json({ ErrorCode: "6", ErrorMessage: "Order not found" });
const REFUZATE = () => json({ ErrorCode: "5", ErrorMessage: "Access denied" });
const INDISPONIBIL = () => new Response("<html><body><h1>Service Unavailable</h1></body></html>", { status: 503 });
const TACERE = (): never => { const e = new Error("fara raspuns"); e.name = "TimeoutError"; throw e; };
const neasteptat = (a: Apel): never => { throw new Error(`apel ING neasteptat: ${a.serviciu}`); };

function bazaNoua(): BazaInMemorie {
  const b = new BazaInMemorie();
  b.tabel("businesses").tabel("store_settings").tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) });
  puneAccesulIngInBaza(b);
  return b;
}

/** Magazinul, cu randul lui de setari. `cfg: null` = ING WebPay neconectat inca. */
function seminte(cfg: Rand | null = SALVATA): void {
  baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen" }).then(() => undefined);
  baza.from("store_settings").insert({ business_id: MAGAZIN, ingwebpay_config: cfg }).then(() => undefined);
}

const brut = () => baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.ingwebpay_config ?? null;
const cfgInBaza = () => citesteConfigIngwebpay(brut());
const notificari = () => baza.randuri("notifications");
const socoteala = (mediu: "test" | "live" = "test", utilizator = "MAGAZIN_API") => refuzurileDinBaza(baza, MAGAZIN, mediu, utilizator);
/** Pune in socoteala `n` verificari neprimite, fara nicio cerere la ING. */
async function numarate(n: number, mediu: "test" | "live" = "test", utilizator = "MAGAZIN_API"): Promise<void> {
  for (let i = 0; i < n; i++) {
    await baza.rpc("ingwebpay_noteaza_refuz", { p_business_id: MAGAZIN, p_mediu: mediu, p_utilizator: utilizator, p_versiune: "nicio-versiune", p_opreste: false, p_mesaj: "" });
  }
}

/** Ce scrie omul in formular. Parola goala = „pastreaz-o pe cea salvata”. */
const formular = (peste: Rand = {}): Rand => ({
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: "", numar_comanda: "ing", trimite_email: false, ...peste,
});
const optiuni = (peste: OptiuniVerificareIng = {}): OptiuniVerificareIng => ({
  limita: async (cheie, limita, fereastra) => { limitari.push([cheie, limita, fereastra]); return { permis: limitaPermite }; },
  ...peste,
});
const salveaza = (input: unknown, peste: OptiuniVerificareIng = {}) => salveazaIngwebpay(baza as never, MAGAZIN, input, optiuni(peste));
const verifica = (peste: OptiuniVerificareIng = {}) => verificaLegaturaSalvataIng(baza as never, MAGAZIN, optiuni(peste));

beforeEach(() => {
  baza = bazaNoua();
  apeluri = [];
  limitari = [];
  limitaPermite = true;
  peIng = neasteptat;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const a: Apel = { adresa: String(url), serviciu: u.pathname.split("/").pop() ?? "", corp: new URLSearchParams(String(init?.body ?? "")) };
    apeluri.push(a);
    return peIng(a);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("prima conectare (nimic salvat)", () => {
  test("ING primeste datele: se scriu intregi, verificate, cu o versiune noua; a plecat O SINGURA cerere, cu datele din formular", async () => {
    seminte(null);
    peIng = PRIMITE;
    const r = await salveaza(formular({ password: PAROLA, numar_comanda: "magazin", trimite_email: true }));
    assert.deepEqual(r, { success: true, verificata: true, oprita: false });
    const c = cfgInBaza();
    assert.deepEqual(
      [c.enabled, c.sandbox, c.username, c.password, c.numar_comanda, c.trimite_email, c.legatura_verificata, c.acces_refuzat_la, c.acces_refuzat_mesaj],
      [true, true, "MAGAZIN_API", PAROLA, "magazin", true, true, "", ""],
    );
    assert.match(c.versiune_acces, /^[0-9a-f-]{36}$/);
    assert.equal(apeluri.length, 1);
    assert.equal(apeluri[0].adresa, "https://securepay-uat.ing.ro/mpi_uat/rest/getOrderStatus.do");
    assert.deepEqual([apeluri[0].corp.get("userName"), apeluri[0].corp.get("password")], ["MAGAZIN_API", PAROLA]);
    assert.equal(socoteala(), 0);
    assert.equal(notificari().length, 0);
    assert.equal(ingwebpayGata(brut()), true, "metoda se ofera de indata la comanda");
  });

  test("mediul real: cererea pleaca la adresa reala, iar socoteala e a contului real", async () => {
    seminte(null);
    peIng = REFUZATE;
    const r = await salveaza(formular({ sandbox: false, password: PAROLA }));
    assert.equal(r.success, false);
    assert.equal(apeluri[0].adresa, "https://securepay.ing.ro/mpi/rest/getOrderStatus.do");
    assert.deepEqual([socoteala("live"), socoteala("test")], [1, 0]);
  });

  test("⚠⚠ ING refuza datele scrise: NIMIC nu se salveaza; refuzul se numara; omul vede raspunsul bancii", async () => {
    seminte(null);
    peIng = REFUZATE;
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(r.success, false);
    assert.equal(!r.success && r.fel, "refuzate");
    if (!r.success && r.fel === "refuzate") {
      assert.deepEqual([r.refuzuri, r.oprite], [1, false]);
      assert.match(r.error, /^ING WebPay a refuzat utilizatorul API și parola pentru mediul ales \(cod 5 „Access denied”\)\. Nu am salvat nimic\.$/);
    }
    assert.equal(brut(), null, "configurarea a ramas nescrisa");
    assert.equal(socoteala(), 1);
    assert.equal(apeluri.length, 1, "o parola refuzata nu se trimite a doua oara");
    assert.equal(notificari().length, 0, "nu exista date salvate de oprit, deci nici veste");
  });

  test("⚠⚠ doua refuzuri la rand, apoi a TREIA incercare cere confirmarea omului: fara ea nu pleaca nimic", async () => {
    seminte(null);
    peIng = REFUZATE;
    await salveaza(formular({ password: PAROLA }));
    const al2 = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!al2.success && al2.fel === "refuzate" && al2.refuzuri, 2);
    if (!al2.success) assert.match(al2.error, /Atenție: După trei parole greșite la rând, ING blochează utilizatorul/);
    assert.equal(apeluri.length, 2);

    peIng = neasteptat;
    const al3 = await salveaza(formular({ password: "A-treia_3" }));
    assert.equal(al3.success, false);
    assert.equal(!al3.success && al3.fel, "confirmare");
    if (!al3.success && al3.fel === "confirmare") {
      assert.equal(al3.refuzuri, 2);
      assert.match(al3.error, /nu a primit ultimele 2 încercări făcute cu utilizatorul „MAGAZIN_API” \(mediul de test\)/);
      assert.match(al3.error, /deblocarea o cere la telefon reprezentantul firmei/);
    }
    assert.equal(apeluri.length, 2, "⚠ fara confirmare, a treia parola NU a plecat la banca");
    assert.equal(socoteala(), 2);
    assert.equal(brut(), null);

    /* Cu confirmarea omului pleaca; daca banca o primeste, socoteala se sterge si datele se salveaza. */
    peIng = PRIMITE;
    const confirmata = await salveaza(formular({ password: "A-treia_3" }), { confirmat: true });
    assert.deepEqual(confirmata, { success: true, verificata: true, oprita: false });
    assert.equal(apeluri.length, 3);
    assert.equal(socoteala(), 0);
    assert.equal(cfgInBaza().password, "A-treia_3");
  });

  test("⚠ si a patra, si a cincea cer confirmare: socoteala nu se sterge decat cand banca primeste datele", async () => {
    seminte(null);
    await numarate(2);
    peIng = REFUZATE;
    const r = await salveaza(formular({ password: PAROLA }), { confirmat: true });
    assert.equal(!r.success && r.fel === "refuzate" && r.refuzuri, 3);
    assert.equal(socoteala(), 3);
    for (const confirmat of [undefined, false]) {
      const fara = await salveaza(formular({ password: PAROLA }), { confirmat });
      assert.equal(!fara.success && fara.fel === "confirmare" && fara.refuzuri, 3);
    }
    assert.equal(apeluri.length, 1);
  });

  test("socoteala e pe CONT: refuzurile altui utilizator ori ale altui mediu nu cer confirmare aici", async () => {
    seminte(null);
    await numarate(5, "test", "ALT_UTILIZATOR");
    await numarate(5, "live", "MAGAZIN_API");
    peIng = PRIMITE;
    assert.equal((await salveaza(formular({ password: PAROLA }))).success, true);
    assert.equal(apeluri.length, 1);
    assert.deepEqual([socoteala("test", "ALT_UTILIZATOR"), socoteala("live")], [5, 5], "socotelile celorlalte conturi raman");
  });

  test("fara deosebire de litere mari: „magazin_api” are socoteala lui „MAGAZIN_API”", async () => {
    seminte(null);
    await numarate(2, "test", "MAGAZIN_API");
    const r = await salveaza(formular({ username: "magazin_api", password: PAROLA }));
    assert.equal(!r.success && r.fel, "confirmare");
    assert.equal(apeluri.length, 0);
  });

  test("ING nu raspunde limpede (503), iar contul nu are refuzuri: datele se salveaza NEVERIFICATE, cu avertisment", async () => {
    seminte(null);
    peIng = INDISPONIBIL;
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(r.success, true);
    if (r.success) {
      assert.deepEqual([r.verificata, r.oprita], [false, false]);
      assert.match(r.avertisment ?? "", /^Am salvat datele, dar nu am putut verifica legătura cu ING WebPay: .*Service Unavailable\. Prima plată le va încerca/);
      assert.ok(!/[<>]/.test(r.avertisment ?? ""), "fara HTML in mesaj");
    }
    const c = cfgInBaza();
    assert.deepEqual([c.password, c.legatura_verificata, c.acces_refuzat_la], [PAROLA, false, ""]);
    assert.match(c.versiune_acces, /^[0-9a-f-]{36}$/);
    assert.equal(socoteala(), 0, "un 503 de la poarta bancii nu e o parola judecata: nu se numara");
    assert.equal(apeluri.length, 1);
  });

  test("⚠ fara NICIUN raspuns (timp depasit): se salveaza neverificate, dar incercarea se NUMARA (poate a ajuns la banca)", async () => {
    seminte(null);
    peIng = TACERE;
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(r.success && r.verificata, false);
    assert.equal(cfgInBaza().password, PAROLA);
    assert.equal(socoteala(), 1);
    assert.equal(notificari().length, 0);
    assert.equal(apeluri.length, 1);
  });

  test("⚠⚠ ING nu raspunde limpede, iar contul ARE refuzuri: nu se salveaza nimic (incercarea urmatoare nu se lasa pe seama platilor)", async () => {
    seminte(null);
    await numarate(1);
    peIng = INDISPONIBIL;
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(!r.success && r.fel, "nelamurit");
    if (!r.success) {
      assert.match(r.error, /^Nu am putut verifica datele la ING WebPay: .*Service Unavailable\. Fiindcă ING nu a primit încercările de dinainte/);
      assert.match(r.error, /nu am salvat nimic/);
    }
    assert.equal(brut(), null);
    assert.equal(socoteala(), 1, "un 503 nu se numara");

    /* Fara niciun raspuns: tot nimic salvat, iar incercarea se numara. */
    peIng = TACERE;
    const tacut = await salveaza(formular({ password: PAROLA }));
    assert.equal(!tacut.success && tacut.fel, "nelamurit");
    assert.equal(brut(), null);
    assert.equal(socoteala(), 2);
  });

  test("greselile de forma se spun INAINTE de orice cerere la ING", async () => {
    seminte(null);
    const cazuri: Array<[Rand, string, RegExp]> = [
      [formular({ username: "", password: PAROLA }), "username", /Utilizatorul API este obligatoriu/],
      [formular({ username: "cu spatiu", password: PAROLA }), "username", /cel mult 30 de caractere/],
      [formular({ username: "x".repeat(31), password: PAROLA }), "username", /cel mult 30 de caractere/],
      [formular({ password: "" }), "password", /Parola utilizatorului API este obligatorie/],
      [formular({ password: "enc.v1.abcdef" }), "password", /nu poate începe cu „enc\.v1\.”/],
      [formular({ password: "cu\nrand nou" }), "password", /rânduri noi/],
      /* Forma din ghid (8-30 de caractere, fara spatiu): o parola care sigur nu e cea buna nu consuma o incercare la banca. */
      [formular({ password: "Parola cu-spatiu_1" }), "password", /nu conțin spații.*Nu am trimis nimic la ING/],
      [formular({ password: "Parola nbsp_1" }), "password", /nu conțin spații/],
      [formular({ password: "Scurta1" }), "password", /cel puțin 8 caractere.*Nu am trimis nimic la ING/],
      [formular({ password: `P_1${"a".repeat(28)}` }), "password", /cel mult 30 de caractere.*Nu am trimis nimic la ING/],
    ];
    for (const [input, camp, text] of cazuri) {
      const r = await salveaza(input);
      assert.equal(!r.success && r.fel, "gresit", JSON.stringify(input));
      if (!r.success && r.fel === "gresit") { assert.equal(r.camp, camp); assert.match(r.error, text); }
    }
    for (const strain of [null, undefined, "text", 5, [], true]) {
      const r = await salveaza(strain);
      assert.equal(!r.success && r.fel, "gresit");
    }
    assert.equal(apeluri.length, 0);
    assert.equal(limitari.length, 0);
    assert.equal(brut(), null);
  });

  test("⚠ formularul nu poate scrie ce tine numai serverul: versiunea, „verificata” si intrerupatorul", async () => {
    seminte(null);
    peIng = INDISPONIBIL;
    const r = await salveaza(formular({ password: PAROLA, legatura_verificata: true, versiune_acces: "a-mea", acces_refuzat_la: "", acces_refuzat_mesaj: "x", altceva: 1 }));
    assert.equal(r.success, true);
    const scris = brut() as Rand;
    assert.equal(scris.legatura_verificata, false);
    assert.notEqual(scris.versiune_acces, "a-mea");
    assert.deepEqual(
      Object.keys(scris).sort(),
      ["acces_refuzat_la", "acces_refuzat_mesaj", "enabled", "legatura_verificata", "numar_comanda", "password", "sandbox", "trimite_email", "username", "versiune_acces"],
    );
  });
});

describe("cand nu se poate lucra: nimic nu pleaca la ING", () => {
  test("magazinul n-are rand de setari: parola nu se trimite la banca pentru o salvare care n-are unde se scrie", async () => {
    baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen" }).then(() => undefined);
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(!r.success && r.fel, "eroare");
    assert.equal(apeluri.length, 0);
    assert.equal(socoteala(), 0);
  });

  test("configurarea salvata nu se poate citi", async () => {
    seminte();
    baza.cade("store_settings", "select");
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(!r.success && r.fel, "eroare");
    baza.cade("store_settings", "select");
    assert.equal((await verifica()).fel, "eroare");
    assert.equal(apeluri.length, 0);
  });

  test("⚠⚠ socoteala nu se poate citi: fara ea nu stim daca trebuie confirmare, deci nu se trimite nimic", async () => {
    seminte();
    baza.cade("ingwebpay_refuzuri", "select");
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel, "eroare");
    if (!r.success) assert.match(r.error, /nu am trimis nimic/);
    baza.cade("ingwebpay_refuzuri", "select");
    const v = await verifica();
    assert.equal(v.fel, "eroare");
    assert.equal(apeluri.length, 0);
    assert.equal(cfgInBaza().password, PAROLA);
  });

  test("prea multe verificari intr-o ora: limita se consuma numai cand chiar pleaca o cerere", async () => {
    seminte();
    limitaPermite = false;
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel, "eroare");
    if (!r.success) assert.match(r.error, /prea multe verificări/);
    const v = await verifica();
    assert.equal(v.fel, "eroare");
    assert.equal(apeluri.length, 0);
    assert.deepEqual(limitari, [[`ingwebpay-verificare:${MAGAZIN}`, VERIFICARI_ING_PE_ORA, 3600], [`ingwebpay-verificare:${MAGAZIN}`, VERIFICARI_ING_PE_ORA, 3600]]);
    /* Fiecare verificare e o parola trimisa la banca, iar a treia gresita la rand blocheaza utilizatorul: plafonul e mic. */
    assert.equal(VERIFICARI_ING_PE_ORA, 6);

    /* O salvare de comutatoare, o greseala de forma si o cerere oprita de confirmare nu consuma nimic. */
    limitari = [];
    limitaPermite = true;
    await salveaza(formular({ trimite_email: true }));
    await salveaza(formular({ username: "" }));
    await numarate(2);
    await salveaza(formular({ password: PAROLA_NOUA }));
    await verifica();
    assert.deepEqual(limitari, []);
    assert.equal(apeluri.length, 0);
  });

  test("⚠ ING a primit datele, dar scrierea a cazut: omul afla ca nu s-a salvat; socoteala se sterge oricum (banca le-a primit)", async () => {
    seminte();
    await numarate(1);
    peIng = PRIMITE;
    baza.cadeFunctia("jsonb_merge_config", "baza a cazut");
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel, "eroare");
    if (!r.success) assert.match(r.error, /nu s-a putut salva/);
    assert.equal(cfgInBaza().password, PAROLA, "a ramas parola veche");
    assert.equal(cfgInBaza().versiune_acces, "versiunea-1");
    assert.equal(socoteala(), 0);
  });

  test("⚠ scrierea „reuseste”, dar recitirea arata altceva (alta salvare in aceeasi clipa): nu se spune „salvat”", async () => {
    seminte();
    peIng = PRIMITE;
    baza.functie("jsonb_merge_config", (a, x) => {
      imbinaConfigIngInBaza(a, x);
      /* Cineva scrie peste, cu o clipa mai tarziu. */
      x.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...SALVATA, username: "ALTCINEVA" } });
      return null;
    });
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel, "eroare");
  });
});

describe("configurare salvata: numai comutatoarele (parola nescrisa)", () => {
  test("nu pleaca NIMIC la ING; se scriu numai cele trei comutatoare", async () => {
    seminte();
    const petice: Rand[] = [];
    baza.functie("jsonb_merge_config", (a, x) => { petice.push(a.p_patch as Rand); return imbinaConfigIngInBaza(a, x); });
    const r = await salveaza(formular({ enabled: false, numar_comanda: "magazin", trimite_email: true }));
    assert.deepEqual(r, { success: true, verificata: null, oprita: false });
    assert.deepEqual(petice, [{ enabled: false, numar_comanda: "magazin", trimite_email: true }]);
    const c = cfgInBaza();
    assert.deepEqual([c.enabled, c.numar_comanda, c.trimite_email], [false, "magazin", true]);
    assert.deepEqual([c.username, c.password, c.versiune_acces, c.legatura_verificata], ["MAGAZIN_API", PAROLA, "versiunea-1", true], "datele de acces nu se ating");
    assert.equal(apeluri.length, 0);
    assert.equal(socoteala(), 0);
  });

  test("⚠⚠ un intrerupator pus de cron INTRE citire si scriere nu se pierde: peticul nu poarta datele de acces", async () => {
    seminte();
    baza.functie("jsonb_merge_config", (a, x) => {
      /* Cronul tocmai a primit un refuz si a oprit datele. */
      x.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...SALVATA, ...OPRITA } });
      return imbinaConfigIngInBaza(a, x);
    });
    const r = await salveaza(formular({ trimite_email: true }));
    assert.equal(r.success, true);
    const c = cfgInBaza();
    assert.equal(c.acces_refuzat_la, OPRITA.acces_refuzat_la, "intrerupatorul a ramas");
    assert.equal(c.trimite_email, true);
    assert.equal(ingwebpayGata(brut()), false);
  });

  test("⚠⚠ cu datele REFUZATE, „Salveaza” fara parola nu trimite parola veche la banca; platile raman oprite si omul afla", async () => {
    seminte({ ...SALVATA, ...OPRITA });
    const r = await salveaza(formular({ enabled: true, trimite_email: true }));
    assert.equal(r.success, true);
    if (r.success) {
      assert.deepEqual([r.verificata, r.oprita], [null, true]);
      assert.match(r.avertisment ?? "", /plățile prin ING WebPay rămân oprite/);
      assert.match(r.avertisment ?? "", /Scrie din nou parola/);
    }
    assert.equal(apeluri.length, 0);
    const c = cfgInBaza();
    assert.deepEqual([c.acces_refuzat_la, c.acces_refuzat_mesaj, c.trimite_email], [OPRITA.acces_refuzat_la, "Access denied", true]);
  });

  test("⚠⚠ alt utilizator ori alt mediu fara parola lor: parola unui cont nu se trimite pentru altul", async () => {
    seminte();
    for (const input of [formular({ username: "ALT_UTILIZATOR" }), formular({ sandbox: false }), formular({ username: "magazin_api" })]) {
      const r = await salveaza(input);
      assert.equal(!r.success && r.fel, "gresit");
      if (!r.success && r.fel === "gresit") { assert.equal(r.camp, "password"); assert.match(r.error, /Ai schimbat utilizatorul API ori mediul/); }
    }
    assert.equal(apeluri.length, 0);
    assert.deepEqual([cfgInBaza().username, cfgInBaza().sandbox], ["MAGAZIN_API", true]);
  });

  test("parola salvata necitibila (a ramas cifrata): metoda nu se poate porni fara o parola scrisa din nou", async () => {
    seminte({ ...SALVATA, password: "enc.v1.abcdef" });
    const r = await salveaza(formular({ enabled: true }));
    assert.equal(!r.success && r.fel, "gresit");
    if (!r.success) assert.match(r.error, /Parola salvată nu se mai poate citi/);
    /* Oprirea metodei ramane posibila. */
    assert.equal((await salveaza(formular({ enabled: false }))).success, true);
    assert.equal(apeluri.length, 0);
  });
});

describe("configurare salvata: o parola scrisa acum", () => {
  test("ING o primeste: datele noi se scriu cu ALTA versiune, verificate; socoteala se sterge", async () => {
    seminte();
    await numarate(1);
    peIng = PRIMITE;
    const r = await salveaza(formular({ password: PAROLA_NOUA, enabled: false }));
    assert.deepEqual(r, { success: true, verificata: true, oprita: false });
    const c = cfgInBaza();
    assert.deepEqual([c.password, c.enabled, c.legatura_verificata], [PAROLA_NOUA, false, true]);
    assert.notEqual(c.versiune_acces, "versiunea-1");
    assert.equal(socoteala(), 0);
    assert.equal(apeluri[0].corp.get("password"), PAROLA_NOUA, "se verifica parola scrisa, nu cea salvata");
  });

  test("⚠⚠ intrerupatorul se RIDICA numai asa: o parola scrisa de om si primita de ING", async () => {
    seminte({ ...SALVATA, ...OPRITA });
    await numarate(1);
    assert.equal(ingwebpayGata(brut()), false);
    peIng = PRIMITE;
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.deepEqual(r, { success: true, verificata: true, oprita: false });
    const c = cfgInBaza();
    assert.deepEqual([c.acces_refuzat_la, c.acces_refuzat_mesaj, c.legatura_verificata, c.password], ["", "", true, PAROLA_NOUA]);
    assert.equal(ingwebpayGata(brut()), true, "platile repornesc");
    assert.equal(socoteala(), 0);
  });

  test("aceeasi parola ca cea refuzata, scrisa din nou de om (ING a deblocat utilizatorul): pleaca si, primita, ridica intrerupatorul", async () => {
    seminte({ ...SALVATA, ...OPRITA });
    await numarate(1);
    peIng = PRIMITE;
    const r = await salveaza(formular({ password: PAROLA }));
    assert.equal(r.success, true);
    assert.equal(apeluri.length, 1);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.notEqual(cfgInBaza().versiune_acces, "versiunea-1");
  });

  test("⚠⚠ ING REFUZA parola scrisa pentru ACELASI utilizator: nimic din formular nu se scrie, dar datele salvate se OPRESC si comerciantul afla", async () => {
    seminte();
    peIng = REFUZATE;
    const r = await salveaza(formular({ password: PAROLA_NOUA, enabled: false, numar_comanda: "magazin", trimite_email: true }));
    assert.equal(!r.success && r.fel, "refuzate");
    if (!r.success && r.fel === "refuzate") {
      assert.deepEqual([r.refuzuri, r.oprite], [1, true]);
      assert.match(r.error, /Nu am salvat nimic\. Fiindcă parola era pentru același utilizator API ca cea salvată, am oprit plățile prin ING WebPay/);
    }
    const c = cfgInBaza();
    assert.deepEqual([c.password, c.enabled, c.numar_comanda, c.trimite_email, c.versiune_acces], [PAROLA, true, "ing", false, "versiunea-1"], "nimic din formular");
    assert.ok(c.acces_refuzat_la, "datele salvate sunt oprite");
    assert.equal(c.legatura_verificata, false);
    assert.equal(ingwebpayGata(brut()), false, "metoda nu se mai ofera la comanda");
    assert.equal(socoteala(), 1);
    assert.equal(notificari().length, 1);
    assert.equal(notificari()[0].title, TITLU_OPRIRE);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
    assert.match(String(notificari()[0].message), /^La salvarea configurării, ING WebPay a refuzat parola scrisă în formular\./);

    /* A doua parola gresita: se numara, fara a doua veste; a treia cere confirmare. */
    const al2 = await salveaza(formular({ password: "Alta-parola_3" }));
    assert.equal(!al2.success && al2.fel === "refuzate" && al2.refuzuri, 2);
    if (!al2.success && al2.fel === "refuzate") {
      assert.equal(al2.oprite, true);
      assert.match(al2.error, /Plățile prin ING WebPay rămân oprite/);
    }
    assert.equal(notificari().length, 1);
    const al3 = await salveaza(formular({ password: "A-patra_4" }));
    assert.equal(!al3.success && al3.fel, "confirmare");
    assert.equal(apeluri.length, 2);
  });

  test("ING refuza o parola scrisa pentru ALT utilizator ori alt mediu: datele salvate nu se ating", async () => {
    seminte();
    peIng = REFUZATE;
    for (const input of [formular({ username: "ALT_UTILIZATOR", password: PAROLA_NOUA }), formular({ sandbox: false, password: PAROLA_NOUA })]) {
      const r = await salveaza(input);
      assert.equal(!r.success && r.fel === "refuzate" && r.oprite, false);
    }
    const c = cfgInBaza();
    assert.deepEqual([c.acces_refuzat_la, c.username, c.sandbox, c.password, c.legatura_verificata], ["", "MAGAZIN_API", true, PAROLA, true]);
    assert.equal(notificari().length, 0);
    assert.deepEqual([socoteala("test", "ALT_UTILIZATOR"), socoteala("live"), socoteala()], [1, 1, 0]);
    assert.equal(ingwebpayGata(brut()), true, "platile merg mai departe cu datele salvate");
  });

  test("⚠⚠ intrerupatorul e el insusi un refuz tinut minte: cu datele oprite, un raspuns nelamurit nu salveaza nimic, chiar fara rand in socoteala", async () => {
    seminte({ ...SALVATA, ...OPRITA });
    assert.equal(socoteala(), 0);
    peIng = INDISPONIBIL;
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel, "nelamurit");
    const c = cfgInBaza();
    assert.deepEqual([c.password, c.acces_refuzat_la], [PAROLA, OPRITA.acces_refuzat_la]);
    /* Pentru ALT cont, aceeasi tacere a bancii salveaza neverificat (contul acela nu are refuzuri). */
    const alt = await salveaza(formular({ username: "ALT_UTILIZATOR", password: PAROLA_NOUA }));
    assert.equal(alt.success && alt.verificata, false);
    assert.deepEqual([cfgInBaza().username, cfgInBaza().acces_refuzat_la], ["ALT_UTILIZATOR", ""]);
  });

  test("⚠⚠ intrerupatorul si un refuz numarat fac doua: cu datele oprite si o parola gresita in formular, urmatoarea cere confirmare", async () => {
    seminte();
    /* Cronul primeste un refuz: intrerupator, o veste, socoteala 1. */
    const cfg = cfgInBaza();
    await noteazaAccesulRefuzatIng(baza as never, cfg, { businessId: MAGAZIN, raspuns: "ING WebPay a refuzat întrebarea despre plată (cod 5 „Access denied”).", actiune: "ingwebpay-reconciliere", deUnde: "intrebare" });
    assert.equal(socoteala(), 1);
    assert.ok(cfgInBaza().acces_refuzat_la);
    /* Omul scrie o parola gresita: 2. */
    peIng = REFUZATE;
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel === "refuzate" && r.refuzuri, 2);
    assert.equal(notificari().length, 1, "tot o singura veste");
    /* A treia nu pleaca fara confirmare. */
    peIng = neasteptat;
    const al3 = await salveaza(formular({ password: "A-treia_3" }));
    assert.equal(!al3.success && al3.fel, "confirmare");
    assert.equal(apeluri.length, 1, "la banca au ajuns: una de la cron (in afara probei) si una din formular");
  });

  test("⚠ niciun rezultat nu poarta parola scrisa ori pe cea salvata", async () => {
    const raspunsuri: Array<() => Response> = [PRIMITE, REFUZATE, INDISPONIBIL, TACERE];
    for (const raspuns of raspunsuri) {
      for (const inainte of [0, 1, 2]) {
        baza = bazaNoua();
        seminte();
        await numarate(inainte);
        peIng = raspuns;
        for (const confirmat of [false, true]) {
          const text = JSON.stringify(await salveaza(formular({ password: PAROLA_NOUA }), { confirmat }));
          assert.ok(!text.includes(PAROLA_NOUA) && !text.includes(PAROLA), text);
        }
        for (const n of notificari()) assert.ok(!JSON.stringify(n).includes(PAROLA_NOUA) && !JSON.stringify(n).includes(PAROLA));
      }
    }
  });
});

describe("„Verifica legatura” (cu datele salvate)", () => {
  test("ING le primeste: legatura se bifeaza verificata, socoteala se sterge; a plecat o cerere cu datele SALVATE", async () => {
    seminte({ ...SALVATA, legatura_verificata: false });
    await numarate(1);
    peIng = PRIMITE;
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.equal(cfgInBaza().legatura_verificata, true);
    assert.equal(cfgInBaza().versiune_acces, "versiunea-1", "versiunea nu se schimba: datele sunt aceleasi");
    assert.equal(socoteala(), 0);
    assert.equal(apeluri.length, 1);
    assert.equal(apeluri[0].serviciu, "getOrderStatus.do");
    assert.deepEqual([apeluri[0].corp.get("userName"), apeluri[0].corp.get("password")], ["MAGAZIN_API", PAROLA]);
  });

  test("merge si cu metoda oprita de comerciant (`enabled: false`): verifica datele, nu porneste nimic", async () => {
    seminte({ ...SALVATA, enabled: false, legatura_verificata: false });
    peIng = PRIMITE;
    assert.deepEqual(await verifica(), { fel: "buna" });
    assert.deepEqual([cfgInBaza().enabled, cfgInBaza().legatura_verificata], [false, true]);
  });

  test("⚠⚠ ING le refuza: intrerupatorul se pune, comerciantul afla o data, iar a doua apasare NU mai trimite nimic", async () => {
    seminte();
    peIng = REFUZATE;
    const r = await verifica();
    assert.equal(r.fel, "credentiale");
    if (r.fel === "credentiale") {
      assert.match(r.mesaj, /^ING WebPay a refuzat utilizatorul API și parola pentru mediul ales \(cod 5 „Access denied”\)\. Am oprit plățile prin ING WebPay/);
    }
    const c = cfgInBaza();
    assert.ok(c.acces_refuzat_la);
    assert.equal(c.legatura_verificata, false);
    assert.equal(c.password, PAROLA, "parola ramane salvata; numai nu se mai trimite");
    assert.equal(socoteala(), 1);
    assert.deepEqual(notificari().map((n) => n.title), [TITLU_OPRIRE]);
    assert.match(String(notificari()[0].message), /^La verificarea legăturii, ING WebPay a refuzat cererea făcută cu utilizatorul API și parola din configurare\./);

    peIng = neasteptat;
    const a2 = await verifica();
    assert.equal(a2.fel, "oprita");
    if (a2.fel === "oprita") assert.match(a2.mesaj, /nu le mai trimitem/);
    assert.equal(apeluri.length, 1);
    assert.equal(notificari().length, 1);
    assert.equal(socoteala(), 1);
  });

  test("⚠⚠ cu datele deja refuzate butonul nu trimite nimic, nici cu „confirmat”: nu e o cale de a mai incerca aceeasi parola", async () => {
    seminte({ ...SALVATA, ...OPRITA });
    for (const confirmat of [false, true]) assert.equal((await verifica({ confirmat })).fel, "oprita");
    assert.equal(apeluri.length, 0);
    assert.equal(limitari.length, 0);
  });

  test("fara date salvate ori cu parola necitibila: nimic de trimis", async () => {
    seminte(null);
    assert.equal((await verifica()).fel, "eroare");
    baza = bazaNoua();
    seminte({ ...SALVATA, password: "" });
    assert.equal((await verifica()).fel, "eroare");
    baza = bazaNoua();
    seminte({ ...SALVATA, password: "enc.v1.abcdef" });
    const r = await verifica();
    assert.equal(r.fel, "eroare");
    if (r.fel === "eroare") assert.match(r.mesaj, /nu se mai poate citi/);
    assert.equal(apeluri.length, 0);
  });

  test("⚠ doua verificari neprimite in socoteala: butonul cere confirmare inainte sa trimita", async () => {
    seminte();
    await numarate(2);
    const r = await verifica();
    assert.equal(r.fel, "confirmare");
    if (r.fel === "confirmare") assert.equal(r.refuzuri, 2);
    assert.equal(apeluri.length, 0);
    peIng = PRIMITE;
    assert.deepEqual(await verifica({ confirmat: true }), { fel: "buna" });
    assert.equal(socoteala(), 0);
  });

  test("ING nu raspunde limpede (503 ori tacere): nu se schimba nimic si NU se numara (datele salvate nu sunt o parola noua)", async () => {
    seminte();
    for (const raspuns of [INDISPONIBIL, TACERE]) {
      peIng = raspuns;
      const r = await verifica();
      assert.equal(r.fel, "necunoscut");
      if (r.fel === "necunoscut") { assert.match(r.mesaj, /^Nu am putut verifica legătura cu ING WebPay: /); assert.match(r.mesaj, /Nu am schimbat nimic/); assert.ok(!/[<>]/.test(r.mesaj)); }
    }
    assert.deepEqual(brut(), SALVATA);
    assert.equal(socoteala(), 0);
    assert.equal(notificari().length, 0);
    assert.equal(apeluri.length, 2);
  });

  test("⚠ niciun rezultat nu poarta parola", async () => {
    for (const raspuns of [PRIMITE, REFUZATE, INDISPONIBIL, TACERE]) {
      baza = bazaNoua();
      seminte();
      peIng = raspuns;
      assert.ok(!JSON.stringify(await verifica()).includes(PAROLA));
      for (const n of notificari()) assert.ok(!JSON.stringify(n).includes(PAROLA));
    }
  });
});

describe("⚠⚠ garantia, cap-coada: cel mult DOUA cereri neprimite ajung la ING pana cand omul e intrebat", () => {
  test("butonul refuzat, apoi o parola gresita in formular, apoi confirmarea", async () => {
    seminte();
    peIng = REFUZATE;
    assert.equal((await verifica()).fel, "credentiale");
    const r = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!r.success && r.fel === "refuzate" && r.refuzuri, 2);
    peIng = neasteptat;
    assert.equal((await verifica()).fel, "oprita");
    const al3 = await salveaza(formular({ password: "A-treia_3" }));
    assert.equal(!al3.success && al3.fel, "confirmare");
    const comutatoare = await salveaza(formular({ trimite_email: true }));
    assert.equal(comutatoare.success && comutatoare.oprita, true);
    assert.equal(apeluri.length, 2, "exact doua cereri au ajuns la banca");
  });

  test("o tacere a bancii si un refuz fac doua: a treia cere confirmare", async () => {
    seminte(null);
    peIng = TACERE;
    assert.equal((await salveaza(formular({ password: PAROLA }))).success, true, "prima: salvata neverificata, numarata");
    peIng = REFUZATE;
    const al2 = await salveaza(formular({ password: PAROLA_NOUA }));
    assert.equal(!al2.success && al2.fel === "refuzate" && al2.refuzuri, 2);
    assert.ok(cfgInBaza().acces_refuzat_la, "datele salvate neverificate, ale aceluiasi utilizator, sunt oprite");
    peIng = neasteptat;
    const al3 = await salveaza(formular({ password: "A-treia_3" }));
    assert.equal(!al3.success && al3.fel, "confirmare");
    assert.equal(apeluri.length, 2);
  });

  test("dupa ce ING primeste datele, socoteala porneste de la zero: urmatoarele doua refuzuri trec iar fara confirmare", async () => {
    seminte(null);
    await numarate(2);
    peIng = PRIMITE;
    assert.equal((await salveaza(formular({ password: PAROLA }), { confirmat: true })).success, true);
    peIng = REFUZATE;
    const a = await salveaza(formular({ password: "Gresita-1_x" }));
    const b = await salveaza(formular({ password: "Gresita-2_x" }));
    assert.deepEqual([!a.success && a.fel, !b.success && b.fel], ["refuzate", "refuzate"]);
    const c = await salveaza(formular({ password: "Gresita-3_x" }));
    assert.equal(!c.success && c.fel, "confirmare");
    assert.equal(apeluri.length, 3);
  });
});

describe("⚠⚠ parola nu ajunge in jurnalul de erori", () => {
  /*
   * `logError` isi face singur clientul de sistem, deci urma lui nu trece prin baza de proba. Aici mediul primeste o
   * adresa de baza NASCOCITA (un domeniu `.invalid`, care nu exista), iar `fetch` e cel al probei: urma care ar pleca
   * spre `error_logs` e prinsa si citita, nu trimisa nicaieri.
   */
  const GAZDA_BAZEI = "baza-de-proba.invalid";
  let urme: Rand[];
  /** Tot ce a plecat spre baza nascocita: felul cererii si corpul ei, asa cum a fost trimis. */
  let spreBaza: Array<{ cerere: string; corp: string }>;

  beforeEach(() => {
    urme = [];
    spreBaza = [];
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${GAZDA_BAZEI}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "cheie-de-proba-nascocita";
    const fetchulProbei = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.host !== GAZDA_BAZEI) return fetchulProbei(url, init);
      const cerere = `${init?.method} ${u.pathname}`;
      const corp = String(init?.body ?? "");
      spreBaza.push({ cerere, corp });
      if (cerere === "POST /rest/v1/error_logs") urme.push(JSON.parse(corp) as Rand);
      return new Response(null, { status: 201 });
    }) as typeof fetch;
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    /* Cu chei in mediu, orice si-ar face singur un client de sistem ar ajunge aici: nu are voie sa plece decat urma. */
    assert.deepEqual([...new Set(spreBaza.map((x) => x.cerere))].filter((x) => x !== "POST /rest/v1/error_logs"), [], "spre baza a plecat altceva decat o urma de eroare");
  });

  const faraParole = () => {
    assert.ok(spreBaza.length > 0, "nu a plecat nicio urma");
    for (const { cerere, corp } of spreBaza) {
      assert.ok(!corp.includes(PAROLA_NOUA) && !corp.includes(PAROLA), `parola a plecat spre baza (${cerere})`);
    }
  };

  test("scrierea configurarii pica: urma numeste campurile schimbate (fara cel al parolei), nu valorile lor", async () => {
    seminte();
    peIng = PRIMITE;
    baza.cadeFunctia("jsonb_merge_config", "scrierea a cazut");
    const r = await salveaza(formular({ password: PAROLA_NOUA, numar_comanda: "magazin" }), { userId: PROPRIETAR });
    assert.equal(!r.success && r.fel, "eroare");
    assert.equal(cfgInBaza().password, PAROLA, "configurarea veche a ramas neatinsa");
    assert.equal(urme.length, 1);
    assert.match(String(urme[0].message), /configurarea ING WebPay nu s-a scris: scrierea a cazut/);
    assert.equal(urme[0].business_id, MAGAZIN);
    assert.equal(urme[0].user_id, PROPRIETAR);
    const detalii = urme[0].details as { campuri: string[] };
    assert.deepEqual(Object.keys(detalii), ["campuri"], "urma poarta altceva decat numele campurilor");
    assert.ok(detalii.campuri.includes("username") && detalii.campuri.includes("numar_comanda"));
    assert.ok(!detalii.campuri.includes("password"));
    faraParole();
  });

  test("configurarea recitita difera de ce s-a scris: urma numeste campurile ramase nescrise, fara valori", async () => {
    seminte();
    peIng = PRIMITE;
    /* Imbinarea „reuseste” fara sa scrie nimic (ca `jsonb_merge_config` pe un magazin fara rand de setari). */
    baza.functie("jsonb_merge_config", () => null);
    const r = await salveaza(formular({ password: PAROLA_NOUA, numar_comanda: "magazin" }), { userId: PROPRIETAR });
    assert.equal(!r.success && r.fel, "eroare");
    assert.equal(urme.length, 1);
    assert.match(String(urme[0].message), /nu s-a scris intreaga/);
    const detalii = urme[0].details as { campuri: string[] };
    assert.deepEqual(Object.keys(detalii), ["campuri"]);
    assert.ok(detalii.campuri.includes("numar_comanda"), "urma nu numeste campul ramas nescris");
    assert.ok(detalii.campuri.every((c) => /^[a-z_]+$/.test(c)), "printre nume s-a strecurat o valoare");
    faraParole();
  });

  test("magazin fara rand de setari: urma se scrie, nimic nu pleaca la ING", async () => {
    await baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen" });
    const r = await salveaza(formular({ password: PAROLA_NOUA }), { userId: PROPRIETAR });
    assert.equal(!r.success && r.fel, "eroare");
    assert.equal(apeluri.length, 0);
    assert.equal(urme.length, 1);
    assert.match(String(urme[0].message), /nu are rand in store_settings/);
    faraParole();
  });
});
