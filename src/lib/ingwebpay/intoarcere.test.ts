import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulIngInBaza, puneTabeleleIngInBaza } from "./baza-de-proba";
import { citesteConfigIngwebpay } from "./config";
import { MESAJ_PLATA_NEFINALIZATA, MESAJ_PLATA_NEVERIFICATA, undeMergeClientulIntorsDeLaIng } from "./intoarcere";
import type { RandPlata } from "./server";

/*
 * ═══ INTOARCEREA CLIENTULUI DE LA ING WEBPAY, RULATA CAP-COADA PE O BAZA IN MEMORIE ═══
 *
 * Functia ADEVARATA din spatele rutei de intoarcere (`undeMergeClientulIntorsDeLaIng`), cu citirile ei adevarate, pe
 * baza de proba a proiectului si cu ING inlocuit la nivel de `fetch`. Se masoara UNDE e trimis omul, ce cereri au
 * plecat la banca si STAREA de dupa (plata, comanda, vestile catre comerciant).
 *
 * ⚠ DE CE E RULATA, nu doar recenzata: ING nu trimite notificari, deci intoarcerea e, alaturi de cron, drumul pe care o
 * plata facuta ajunge pe comanda. Doua greseli de aici nu ar suna nicaieri: un om care tocmai a platit trimis pe pagina
 * cu „Incearca din nou”, si un om trimis AFARA din site (fara slug, `//confirm` e o adresa a altei gazde). La proba
 * mutatiilor din 06.12.2026, cu hotararea inca in ruta si pazita numai de recensamantul textului, amandoua scapau.
 *
 * ⚠ Raspunsurile bancii au forma din ghidul ei (capitolul 3.6); nimic de aici nu a fost masurat pe mediul ING. Datele
 * de acces sunt nascocite. Fara chei Supabase in mediu: `logError` si `consumaLimita` cad tacut (asa sunt scrise).
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MIN = 60_000;
const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000c0001";
const PAROLA = "Parola-de-proba_1";
const CFG = {
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
  legatura_verificata: true, versiune_acces: "versiunea-1",
};
const GAZDA_TEST = "securepay-uat.ing.ro";
const VESTE_OPRITE = "ING WebPay: plățile sunt oprite până scrii din nou datele de acces";

const REUSITA = `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`;
const esuata = (motiv: string) => `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=${encodeURIComponent(motiv)}&orderId=${COMANDA}`;

let baza: BazaInMemorie;
type Apel = { gazda: string; serviciu: string; ingId: string };
let apeluri: Apel[];
/** Ce raspunde banca despre fiecare plata (dupa id-ul ei de la ING). O plata fara raspuns pregatit nu are voie sa fie intrebata. */
let banca: Map<string, (a: Apel) => Response>;
let neasteptate: string[];
let nrPlati: number;
const fetchOriginal = globalThis.fetch;

const json = (corp: unknown, status = 200) => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
/** Banca raspunde cu starea platii, la amandoua serviciile, cu forma din ghid. */
const cuStarea = (status: number) => (a: Apel): Response => {
  if (a.serviciu === "getOrderStatusExtended.do") {
    return json({
      errorCode: "0", errorMessage: "Success", orderNumber: "107370", orderStatus: status, actionCode: status === 6 ? 116 : 0,
      actionCodeDescription: status === 6 ? "Not sufficient funds" : "Request processed successfully", amount: 2413, currency: "946",
      attributes: [{ name: "mdOrder", value: a.ingId }],
    });
  }
  return json({
    ErrorCode: "0", ErrorMessage: "Success", OrderStatus: status, OrderNumber: "107370", Amount: 2413,
    depositAmount: status === 2 ? 2413 : 0, currency: "946",
  });
};
const tace = (): Response => new Response("<html>Service Unavailable</html>", { status: 503 });
const necunoscuta = (): Response => json({ errorCode: "6", errorMessage: "No such order" });
const accesRefuzat = (): Response => json({ errorCode: "5", errorMessage: "Access denied" });

const inUrma = (ms: number) => new Date(Date.now() - ms).toISOString();
const idIng = (n: number) => `86faed41-d33b-4f10-b3bf-${String(n).padStart(12, "0")}`;
const pagina = (id: string) => `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_ro.html?mdOrder=${id}`;

async function comanda(x: Partial<Rand> = {}): Promise<Rand> {
  const { data, error } = await baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#1001", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "ingwebpay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    ingwebpay_order_id: null, updated_at: null, ...x,
  }).select("*").single();
  assert.equal(error, null);
  return data as Rand;
}

/** O plata a comenzii, trimisa clientului acum doua minute: pagina ei de zece minute mai traieste opt. */
async function plata(x: Partial<RandPlata> & { pornitaAcum?: number } = {}): Promise<RandPlata> {
  const { pornitaAcum = 2 * MIN, ...rest } = x;
  const ing = idIng(++nrPlati);
  const { data, error } = await baza.from("ingwebpay_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#1001", mediu: "test", utilizator: "MAGAZIN_API",
    suma_bani: 2413, stare: "trimisa", status_ing: 0, ing_order_id: ing, adresa_plata: pagina(ing),
    created_at: inUrma(pornitaAcum), updated_at: inUrma(pornitaAcum), valabila_pana: inUrma(pornitaAcum - 10 * MIN),
    ...rest,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

const proaspata = (p: RandPlata) => (baza.randuri("ingwebpay_plati") as unknown as RandPlata[]).find((x) => x.id === p.id)!;
const comandaDinBaza = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
const titluri = () => baza.randuri("notifications").map((n) => String(n.title));
const cfgInBaza = () => citesteConfigIngwebpay(baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.ingwebpay_config ?? null);
const puneConfig = (cfg: Rand | null) => baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: cfg });
const raspunde = (p: RandPlata, cum: (a: Apel) => Response) => { banca.set(p.ing_order_id!, cum); return p; };
/** De unde incep, in jurnalul bazei, interogarile facute de intoarcere (cele de dinainte sunt semintele probei). */
let reper = 0;
const intoarce = (p: Pick<RandPlata, "id">) => {
  reper = baza.jurnal.length;
  return undeMergeClientulIntorsDeLaIng(baza as never, p.id);
};
/** Interogarile duse la capat de ultima intoarcere, in ordine. */
const facute = () => baza.jurnal.slice(reper).map((j) => `${j.tabel}:${j.operatie}`);
const scrieri = () => facute().filter((x) => !x.endsWith(":select"));
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));

beforeEach(async () => {
  baza = puneAccesulIngInBaza(puneTabeleleIngInBaza(new BazaInMemorie()));
  apeluri = [];
  banca = new Map();
  neasteptate = [];
  nrPlati = 0;
  await baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" });
  await baza.from("store_settings").insert({ business_id: MAGAZIN, ingwebpay_config: { ...CFG } });
  reper = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const a: Apel = { gazda: u.host, serviciu: u.pathname.split("/").pop() ?? "", ingId: new URLSearchParams(String(init?.body ?? "")).get("orderId") ?? "" };
    apeluri.push(a);
    const cum = banca.get(a.ingId);
    if (!cum) { neasteptate.push(`${a.serviciu} ${a.ingId}`); return tace(); }
    return cum(a);
  }) as typeof fetch;
});
afterEach(async () => {
  await asteaptaFundalul();
  globalThis.fetch = fetchOriginal;
  assert.deepEqual(neasteptate, [], "banca a fost intrebata despre o plata care nu trebuia intrebata");
  /* Intoarcerea numai intreaba: nu inregistreaza plati. */
  assert.deepEqual([...new Set(apeluri.map((a) => a.serviciu))].filter((s) => s !== "getOrderStatus.do" && s !== "getOrderStatusExtended.do"), []);
  assert.ok(apeluri.every((a) => a.gazda === GAZDA_TEST), "o intrebare a plecat la alta gazda decat cea a mediului platii");
  const scris = JSON.stringify([baza.randuri("ingwebpay_plati"), baza.randuri("notifications")]);
  assert.ok(!scris.includes(PAROLA), "parola a ajuns in baza");
});

// ═══════════════════════════════════════════════════════════════════════════

describe("ce raspunde banca hotaraste unde merge omul", () => {
  test("✅ a platit: comanda devine platita si omul ajunge pe pagina de confirmare", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(2));
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comandaDinBaza().payment_status, "paid");
    assert.equal(comandaDinBaza().ingwebpay_order_id, p.ing_order_id);
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do", "getOrderStatusExtended.do"]);
  });

  test("banii sunt blocati (pre-autorizare): pagina de confirmare, comanda ramane neplatita", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(1));
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
  });

  test("inca la 3-D Secure: pagina de confirmare (cronul afla sfarsitul), comanda ramane neplatita", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(5));
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
  });

  test("respinsa de banca: pagina de esec, cu indemnul de a incerca din nou; nu s-a marcat nimic", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(6));
    assert.equal(await intoarce(p), esuata(MESAJ_PLATA_NEFINALIZATA));
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
  });

  test("omul a renuntat pe pagina bancii: pagina de esec; plata ramane deschisa cat ii traieste pagina, apoi expira", async () => {
    await comanda();
    const vie = raspunde(await plata(), cuStarea(0));
    assert.equal(await intoarce(vie), esuata(MESAJ_PLATA_NEFINALIZATA));
    assert.equal(proaspata(vie).stare, "trimisa", "o plata a carei pagina mai traieste nu se inchide");
    /* Intors dupa ce pagina de zece minute (si marja de cinci) a murit. */
    const moarta = raspunde(await plata({ pornitaAcum: 16 * MIN }), cuStarea(0));
    assert.equal(await intoarce(moarta), esuata(MESAJ_PLATA_NEFINALIZATA));
    assert.equal(proaspata(moarta).stare, "expirata");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
  });

  test("⚠ plata e gasita dupa id-ul NOSTRU: intoarcerea unei plati nu intreaba banca despre alta plata a comenzii", async () => {
    await comanda();
    const veche = await plata({ pornitaAcum: 5 * MIN });
    const noua = raspunde(await plata(), cuStarea(2));
    assert.equal(await intoarce(noua), REUSITA);
    assert.ok(apeluri.every((a) => a.ingId === noua.ing_order_id));
    assert.equal(proaspata(veche).stare, "trimisa");
    assert.equal(comandaDinBaza().ingwebpay_order_id, noua.ing_order_id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ cand nu se poate afla nimic, omul NU e trimis pe pagina cu „Incearca din nou”", () => {
  test("banca nu raspunde: pagina de confirmare; plata ramane deschisa pentru cron, comanda neatinsa", async () => {
    await comanda();
    const p = raspunde(await plata(), tace);
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(comandaDinBaza().payment_status, "unpaid");
    assert.equal(apeluri.length, 1, "dupa o tacere nu se mai pune si intrebarea extinsa");
  });

  test("banca spune ca nu cunoaste plata: pagina de confirmare, iar plata NU se inchide de aici", async () => {
    await comanda();
    const p = raspunde(await plata(), necunoscuta);
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
  });

  test("⚠⚠ banca refuza datele de acces: pagina de confirmare, intrerupatorul se pune si comerciantul afla", async () => {
    await comanda();
    const p = raspunde(await plata(), accesRefuzat);
    assert.equal(await intoarce(p), REUSITA);
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do"], "o parola refuzata nu se trimite si la al doilea serviciu");
    assert.ok(cfgInBaza().acces_refuzat_la, "intrerupatorul nu s-a pus pe configurarea salvata");
    assert.deepEqual(titluri(), [VESTE_OPRITE]);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comandaDinBaza().payment_status, "unpaid");
    /* Omul apasa din nou pe adresa de intoarcere: parola refuzata nu mai pleaca. */
    apeluri.length = 0;
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(apeluri.length, 0, "o parola refuzata a plecat a doua oara");
  });

  for (const [nume, cfg] of [
    ["deconectat", null],
    ["trecut pe alt utilizator API", { ...CFG, username: "ALTUL_API" }],
    ["trecut pe mediul real", { ...CFG, sandbox: false }],
    ["cu datele de acces deja refuzate de banca", { ...CFG, acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied", legatura_verificata: false }],
  ] as const) {
    test(`magazin ${nume}: nicio cerere nu pleaca la banca, omul ajunge pe pagina de confirmare`, async () => {
      await comanda();
      puneConfig(cfg === null ? null : { ...cfg });
      const p = await plata();
      assert.equal(await intoarce(p), REUSITA);
      assert.equal(apeluri.length, 0);
      assert.equal(proaspata(p).stare, "trimisa");
      assert.equal(comandaDinBaza().payment_status, "unpaid");
    });
  }

  for (const tabel of ["orders", "store_settings"] as const) {
    test(`⚠ citirea din „${tabel}” pica inainte de verificare: omului i se spune ca nu am putut verifica; nimic nu pleaca la banca`, async () => {
      await comanda();
      const p = await plata();
      baza.cade(tabel, "select");
      assert.equal(await intoarce(p), esuata(MESAJ_PLATA_NEVERIFICATA));
      assert.equal(apeluri.length, 0);
      assert.deepEqual(scrieri(), []);
      assert.equal(proaspata(p).stare, "trimisa");
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════

describe("fara nicio cerere la banca", () => {
  test("✅ comanda e deja platita (cronul a aflat primul, ori omul reincarca adresa): pagina de confirmare, nimic intrebat si nimic scris", async () => {
    await comanda({ payment_status: "paid", status: "confirmed" });
    const p = await plata({ stare: "platita", status_ing: 2, depus_bani: 2413 });
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(apeluri.length, 0, "o comanda platita nu mai cere o intrebare la banca");
    assert.deepEqual(facute(), ["ingwebpay_plati:select", "businesses:select", "orders:select", "store_settings:select"]);
  });

  test("✅ comanda platita prin ALTA plata: omul ajunge tot pe pagina de confirmare, iar plata lui ramane pentru cron", async () => {
    await comanda({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "alta-plata" });
    const p = await plata();
    assert.equal(await intoarce(p), REUSITA);
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("plata necunoscuta (id strain): acasa, dupa o singura citire", async () => {
    await comanda();
    await plata();
    assert.equal(await intoarce({ id: "00000000-0000-4000-8000-00000000dead" }), null);
    assert.deepEqual(facute(), ["ingwebpay_plati:select"], "dupa o plata negasita nu se mai citeste nimic");
    assert.equal(apeluri.length, 0);
  });

  test("plata nu se poate citi (baza a cazut): acasa, fara nicio cerere", async () => {
    await comanda();
    const p = await plata();
    baza.cade("ingwebpay_plati", "select");
    assert.equal(await intoarce(p), null);
    assert.equal(apeluri.length, 0);
    assert.deepEqual(facute(), [], "dupa o citire picata a platii nu se mai face nimic");
  });

  test("⚠⚠ magazin fara slug: acasa, NICIODATA o adresa `//confirm` (ar fi o gazda straina)", async () => {
    await comanda();
    const p = await plata();
    for (const slug of [null, ""]) {
      baza.schimba("businesses", (r) => r.id === MAGAZIN, { slug });
      assert.equal(await intoarce(p), null, `slug ${JSON.stringify(slug)}`);
    }
    assert.equal(apeluri.length, 0, "fara pagina de confirmare nu se intreaba banca");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("magazinul nu se poate citi, ori a fost sters: acasa", async () => {
    await comanda();
    const p = await plata();
    baza.cade("businesses", "select");
    assert.equal(await intoarce(p), null);
    await baza.from("businesses").delete().eq("id", MAGAZIN);
    assert.equal(await intoarce(p), null);
    assert.equal(apeluri.length, 0);
  });

  test("comanda a fost stearsa (plata a ramas fara ea): acasa", async () => {
    const faraComanda = await plata({ order_id: null });
    assert.equal(await intoarce(faraComanda), null);
    /* Randul comenzii lipseste, desi plata il mai numeste. */
    const cuComandaLipsa = await plata();
    assert.equal(await intoarce(cuComandaLipsa), null);
    assert.equal(apeluri.length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("adresele si textele", () => {
  test("⚠ slugul intra CODAT in adresa: orice ar contine, omul ramane pe gazda noastra", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(2));
    baza.schimba("businesses", (r) => r.id === MAGAZIN, { slug: "//rau.example/x?y=1#z" });
    const adresa = await intoarce(p);
    assert.ok(adresa);
    const u = new URL(adresa!);
    assert.equal(u.host, "www.edinio.com");
    assert.equal(u.pathname, "/%2F%2Frau.example%2Fx%3Fy%3D1%23z/confirm");
    assert.equal(u.searchParams.get("orderId"), COMANDA);
  });

  test("in adresa pleaca numai id-ul comenzii si, la esec, motivul: nimic despre client ori despre plata de la banca", async () => {
    await comanda();
    const p = raspunde(await plata(), cuStarea(6));
    const u = new URL((await intoarce(p))!);
    assert.deepEqual([...u.searchParams.keys()].sort(), ["motiv", "orderId", "status"]);
    assert.equal(u.searchParams.get("status"), "esuat");
    assert.equal(u.searchParams.get("motiv"), MESAJ_PLATA_NEFINALIZATA);
    assert.ok(!u.href.includes(p.ing_order_id!) && !u.href.includes(p.id));
  });

  test("ce citeste cumparatorul e fara diacritice", () => {
    for (const m of [MESAJ_PLATA_NEFINALIZATA, MESAJ_PLATA_NEVERIFICATA]) {
      assert.ok(m.length > 20 && !/[ăâîșțĂÂÎȘȚ]/.test(m), m);
    }
  });
});
