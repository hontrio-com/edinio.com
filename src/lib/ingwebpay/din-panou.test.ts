import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulIngInBaza, puneTabeleleIngInBaza, refuzurileDinBaza } from "./baza-de-proba";
import { citesteConfigIngwebpay, ingwebpayGata } from "./config";
import {
  VERIFICARI_PLATA_ING_PE_ORA, intrebareaDeconectariiIng, platiInDrumIngwebpay, platileIngwebpayPentruPanou, verificaPlataIngwebpayDinPanou,
} from "./din-panou";
import type { RandPlata } from "./server";

/*
 * ═══ CASETA PLATII ING WEBPAY SI BUTONUL „VERIFICĂ LA ING”, CAP-COADA ═══
 *
 * Functiile ADEVARATE din `din-panou.ts`, cu baza de proba a proiectului si cu ING inlocuit la nivel de `fetch`. Se
 * masoara ce a plecat la banca, ce s-a schimbat pe comanda si pe plata, si ce i se spune omului.
 *
 * ⚠ Raspunsurile bancii au forma din ghidul ei; nimic de aici nu a fost masurat pe mediul ING. Datele de acces sunt
 * nascocite.
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const ALT_MAGAZIN = "00000000-0000-4000-8000-0000000000b2";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000000c1";
const ALTA_COMANDA = "00000000-0000-4000-8000-0000000000c2";
const PAROLA = "Parola-de-proba_1";
const CFG_BRUT = {
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
  legatura_verificata: true, versiune_acces: "versiunea-1",
};
const TITLU_OPRIRE = "ING WebPay: plățile sunt oprite până scrii din nou datele de acces";

type Apel = { adresa: string; serviciu: string; corp: URLSearchParams };
let baza: BazaInMemorie;
let apeluri: Apel[];
let peIng: (a: Apel) => Response;
let limitari: Array<[string, number, number]>;
let limitaPermite: boolean;
const fetchOriginal = globalThis.fetch;

const json = (corp: unknown, status = 200) => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
const neasteptat = (a: Apel): never => { throw new Error(`apel ING neasteptat: ${a.serviciu}`); };
const TACERE = (): never => { const e = new Error("fara raspuns"); e.name = "TimeoutError"; throw e; };
const REFUZ_DE_ACCES = () => json({ ErrorCode: "5", ErrorMessage: "Access denied" });
const NECUNOSCUTA = () => json({ ErrorCode: "6", ErrorMessage: "Order not found" });

/** ING raspunde la intrebarea despre stare, la amandoua serviciile, cu forma din ghid. */
const stareLaIng = (ingId: string, status: number, x: { depus?: number; suma?: number } = {}) => (a: Apel): Response => {
  if (a.serviciu === "getOrderStatusExtended.do") {
    return json({
      errorCode: "0", errorMessage: "Success", orderNumber: "107370", orderStatus: status, actionCode: 0,
      actionCodeDescription: "Request processed successfully", amount: x.suma ?? 2413, currency: "946",
      attributes: [{ name: "mdOrder", value: ingId }],
    });
  }
  if (a.serviciu === "getOrderStatus.do") {
    return json({
      ErrorCode: "0", ErrorMessage: "Success", OrderStatus: status, OrderNumber: "107370", Amount: x.suma ?? 2413,
      depositAmount: x.depus ?? (status === 2 ? 2413 : 0), currency: "946",
    });
  }
  return neasteptat(a);
};

function seminte(comanda: Partial<Rand> = {}, cfg: Partial<Rand> | null = {}): void {
  baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" }).then(() => undefined);
  baza.from("store_settings").insert({ business_id: MAGAZIN, ingwebpay_config: cfg === null ? null : { ...CFG_BRUT, ...cfg } }).then(() => undefined);
  baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "ingwebpay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    ingwebpay_order_id: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

const comanda = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
const brut = () => baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.ingwebpay_config ?? null;
const cfgInBaza = () => citesteConfigIngwebpay(brut());
const plati = () => baza.randuri("ingwebpay_plati") as unknown as RandPlata[];
const notificari = () => baza.randuri("notifications");
const idIng = (n: number) => `86faed41-d33b-4f10-b3bf-${String(n).padStart(12, "0")}`;
const peste = (ms: number) => new Date(Date.now() + ms).toISOString();
const MIN = 60_000;
const ZI = 86_400_000;

async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const ing = idIng(plati().length + 1);
  const { data, error } = await baza.from("ingwebpay_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API",
    suma_bani: 2413, stare: "trimisa", status_ing: 0, ing_order_id: ing,
    adresa_plata: `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_ro.html?mdOrder=${ing}`,
    created_at: peste(-2 * MIN), valabila_pana: peste(8 * MIN), ...extra,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}
const proaspata = (p: RandPlata) => plati().find((x) => x.id === p.id)!;

const verifica = (idPlata: string, peste: { businessId?: string; orderId?: string } = {}) =>
  verificaPlataIngwebpayDinPanou(baza as never, { businessId: peste.businessId ?? MAGAZIN, orderId: peste.orderId ?? COMANDA, idPlata }, {
    limita: async (cheie, limita, fereastra) => { limitari.push([cheie, limita, fereastra]); return { permis: limitaPermite }; },
  });
const caseta = async (magazin = MAGAZIN, comandaId = COMANDA) => {
  const r = await platileIngwebpayPentruPanou(baza as never, magazin, comandaId);
  if ("error" in r) throw new Error(r.error);
  return r.plati;
};

beforeEach(() => {
  baza = puneAccesulIngInBaza(puneTabeleleIngInBaza(new BazaInMemorie()));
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

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 30));
  globalThis.fetch = fetchOriginal;
  const scris = JSON.stringify([baza.randuri("ingwebpay_plati"), baza.randuri("notifications")]);
  assert.ok(!scris.includes(PAROLA), "parola a ajuns in baza");
  assert.ok(!scris.includes(String.fromCharCode(0x2014)), "linie lunga intr-un text scris in baza");
});

describe("„Verifică la ING”: intrebarea si urmarile ei", () => {
  test("✅ plata incasata pe o comanda in regula: comanda se marcheaza platita, cu id-ul platii, iar omul afla", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 2);
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: "ING WebPay: plata e încasată. Comanda a fost marcată plătită.", accesOprit: false });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    assert.equal(proaspata(p).stare, "platita");
    /* Intrebarea a plecat cu datele salvate, in mediul platii. */
    assert.ok(apeluri.length >= 1);
    assert.ok(apeluri.every((a) => a.adresa.startsWith("https://securepay-uat.ing.ro/mpi_uat/rest/")));
    assert.deepEqual([apeluri[0].corp.get("userName"), apeluri[0].corp.get("password"), apeluri[0].corp.get("orderId")], ["MAGAZIN_API", PAROLA, p.ing_order_id]);
    assert.deepEqual(limitari, [[`ingwebpay-panou:${MAGAZIN}`, VERIFICARI_PLATA_ING_PE_ORA, 3600]]);
  });

  test("a doua apasare pe aceeasi plata nu mai spune „a fost marcata”: e deja plata comenzii", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 2);
    await verifica(p.id);
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: "ING WebPay: plata e încasată și e plata acestei comenzi.", accesOprit: false });
    assert.equal(comanda().payment_status, "paid");
  });

  test("plata inca nefacuta: comanda nu se atinge, iar omul afla ca nu s-au luat bani", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 0);
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: "ING WebPay: plata nu a fost făcută încă.", accesOprit: false });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("plata respinsa: comanda ramane neplatita si NU se anuleaza", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 6);
    const r = await verifica(p.id);
    assert.equal(r.success, true);
    assert.equal(r.mesaj, "ING WebPay: plata a fost respinsă. Nu s-au luat bani.");
    assert.deepEqual([comanda().payment_status, comanda().status], ["unpaid", "pending"]);
    assert.equal(proaspata(p).stare, "respinsa");
  });

  test("⚠⚠ comanda ANULATA cu plata incasata: nu se marcheaza platita; omul e trimis la caseta", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 2);
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: "ING WebPay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.", accesOprit: false });
    assert.deepEqual([comanda().payment_status, comanda().status, comanda().ingwebpay_order_id], ["unpaid", "cancelled", null]);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(notificari().length, 1, "comerciantul afla si in clopotel");
    /* Caseta, recitita, spune de ce si ce are de facut. */
    const [c] = await caseta();
    assert.equal(c.nelegata, true);
    assert.match(c.indrumare ?? "", /Comanda e anulată, deci nu a fost marcată plătită/);
  });

  test("⚠⚠ banii intorsi din consola ING se afla la apasare: comanda platita prin plata asta trece la „rambursata”", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: idIng(1) });
    const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413 });
    assert.equal(p.ing_order_id, idIng(1));
    peIng = stareLaIng(p.ing_order_id!, 4, { depus: 0 });
    const r = await verifica(p.id);
    assert.deepEqual(r, { success: true, mesaj: "ING WebPay: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut.", accesOprit: false });
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(comanda().payment_status, "refunded");
    /* A doua apasare nu mai e o veste. */
    const iar = await verifica(p.id);
    assert.equal(iar.mesaj, "ING WebPay: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.");
  });

  test("⚠ ING nu raspunde: nimic nu se schimba si nimic nu se trage ca o concluzie", async () => {
    seminte();
    const p = await plataPornita();
    peIng = TACERE;
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.equal(r.accesOprit, false);
    assert.match(r.error ?? "", /Nu am schimbat nimic; încearcă din nou peste câteva minute/);
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(notificari().length, 0);
    assert.equal(apeluri.length, 1, "o tacere nu se incearca a doua oara in aceeasi apasare");
  });

  test("ING nu cunoaste plata: nu se inchide de aici (o inchide cronul, cand ii moare pagina)", async () => {
    seminte();
    const p = await plataPornita();
    peIng = NECUNOSCUTA;
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.match(r.error ?? "", /nu cunoaște plata aceasta\. Nu am schimbat nimic/);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠⚠ REFUZ DE ACCES la apasare: platile magazinului se opresc, comerciantul afla o data, iar a doua apasare nu mai trimite nimic", async () => {
    seminte();
    const p = await plataPornita();
    peIng = REFUZ_DE_ACCES;
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.equal(r.accesOprit, true, "actiunea reimprospateaza si paginile integrarii");
    assert.match(r.error ?? "", /^ING WebPay a refuzat datele de acces salvate\./);
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.equal(ingwebpayGata(brut()), false);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "MAGAZIN_API"), 1);
    assert.deepEqual(notificari().map((n) => n.title), [TITLU_OPRIRE]);
    assert.equal(apeluri.length, 1);

    peIng = neasteptat;
    const iar = await verifica(p.id);
    assert.equal(iar.success, false);
    assert.equal(iar.accesOprit, false);
    assert.match(iar.error ?? "", /a refuzat datele de acces salvate, deci nu mai trimitem nimic până nu le scrii din nou/);
    assert.equal(apeluri.length, 1, "parola refuzata nu a mai plecat");
    assert.equal(notificari().length, 1);
    assert.equal(limitari.length, 1, "o cerere oprita nu consuma din limita");
    /* Caseta nu mai arata butonul si spune de ce. */
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
    assert.match(c.indrumare ?? "", /ING WebPay a refuzat datele de acces salvate/);
  });
});

describe("„Verifică la ING”: cand nu pleaca nimic la banca", () => {
  test("⚠⚠ id-ul platii vine din browser: plata ALTEI comenzi ori a ALTUI magazin nu se intreaba si nu se atinge", async () => {
    seminte();
    baza.from("orders").insert({
      id: ALTA_COMANDA, business_id: MAGAZIN, order_number: "#0124", total: 24.13, status: "pending", payment_status: "unpaid",
      payment_method: "ingwebpay", ingwebpay_order_id: null,
    }).then(() => undefined);
    const aAlteia = await plataPornita({ order_id: ALTA_COMANDA, order_number: "#0124" });
    const aAltuia = await plataPornita({ business_id: ALT_MAGAZIN });
    peIng = neasteptat;

    for (const [id, peste] of [
      [aAlteia.id, {}],
      [aAltuia.id, {}],
      [aAltuia.id, { businessId: ALT_MAGAZIN }],
      ["00000000-0000-4000-8000-00000000ffff", {}],
      ["", {}],
    ] as const) {
      const r = await verifica(id, peste);
      assert.equal(r.success, false, `${id} ${JSON.stringify(peste)}`);
    }
    assert.equal((await verifica(aAlteia.id)).error, "Plata nu a fost găsită la această comandă.");
    assert.equal(apeluri.length, 0);
    assert.equal(limitari.length, 0);
    assert.deepEqual(baza.randuri("orders").map((o) => o.payment_status), ["unpaid", "unpaid"]);
  });

  test("plata care n-a ajuns la ING (fara id): banca n-are ce spune", async () => {
    seminte();
    const p = await plataPornita({ stare: "creata", ing_order_id: null, status_ing: null });
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.match(r.error ?? "", /nu a ajuns la ING WebPay/);
    assert.equal(apeluri.length, 0);
  });

  test("⚠ plata pornita cu ALT utilizator ori in ALT mediu, ori magazin deconectat: nu se trimit datele unui cont pentru altul", async () => {
    seminte();
    const altUtilizator = await plataPornita({ utilizator: "ALT_UTILIZATOR" });
    const altMediu = await plataPornita({ mediu: "live" });
    for (const p of [altUtilizator, altMediu]) {
      const r = await verifica(p.id);
      assert.equal(r.success, false);
      assert.match(r.error ?? "", /alte date de acces ING WebPay decât cele salvate acum/);
    }
    /* Magazin deconectat: omului i se spune sa reconecteze contul, nu ca „datele salvate acum” ar fi altele. */
    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: null });
    const p = await plataPornita();
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.match(r.error ?? "", /^ING WebPay nu mai e conectat la magazin, deci nu putem verifica plata\. Reconectează contul cu care a pornit, din Integrări > ING WebPay/);
    assert.ok(!/alte date de acces/.test(r.error ?? ""));
    assert.equal(apeluri.length, 0);
    assert.equal(limitari.length, 0);
  });

  test("⚠ parola salvata necitibila: nu pleaca nimic, iar omul afla ce are de facut", async () => {
    seminte({}, { password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    const p = await plataPornita();
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.match(r.error ?? "", /Parola ING WebPay salvată nu se mai poate citi/);
    assert.equal(apeluri.length, 0);
    const [c] = await caseta();
    assert.equal(c.poateVerifica, false);
  });

  test("baza nu raspunde (plata ori configurarea): nu pleaca nimic", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("ingwebpay_plati", "select");
    assert.match((await verifica(p.id)).error ?? "", /Plata nu s-a putut citi/);
    baza.cade("store_settings", "select");
    assert.match((await verifica(p.id)).error ?? "", /Nu am putut citi configurarea ING WebPay/);
    assert.equal(apeluri.length, 0);
  });

  test("prea multe verificari intr-o ora: nu pleaca nimic, iar omul afla ca platile se verifica oricum singure", async () => {
    seminte();
    const p = await plataPornita();
    limitaPermite = false;
    const r = await verifica(p.id);
    assert.equal(r.success, false);
    assert.match(r.error ?? "", /prea multe verificări .* Plățile se verifică oricum singure/);
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(p).stare, "trimisa");
  });
});

describe("caseta platii: ce coboara in pagina", () => {
  test("platile comenzii, cele mai noi intai; fara adresa paginii de plata si fara nimic din configurare", async () => {
    seminte();
    const veche = await plataPornita({ created_at: peste(-60 * MIN), stare: "expirata" });
    const noua = await plataPornita({ created_at: peste(-2 * MIN) });
    const r = await platileIngwebpayPentruPanou(baza as never, MAGAZIN, COMANDA);
    assert.ok("plati" in r);
    if (!("plati" in r)) return;
    assert.deepEqual(r.plati.map((p) => p.id), [noua.id, veche.id]);
    const text = JSON.stringify(r);
    assert.ok(!text.includes("securepay"), "adresa paginii de plata e a clientului");
    assert.ok(!text.includes(PAROLA) && !text.includes("MAGAZIN_API") && !text.includes("versiunea-1"), "nimic din configurare");
    assert.equal(r.plati[0].poateVerifica, true);
    assert.equal(apeluri.length, 0, "caseta nu intreaba banca");
  });

  test("⚠ numai platile ACESTEI comenzi a ACESTUI magazin", async () => {
    seminte();
    const aMea = await plataPornita();
    await plataPornita({ order_id: ALTA_COMANDA });
    await plataPornita({ business_id: ALT_MAGAZIN });
    assert.deepEqual((await caseta()).map((p) => p.id), [aMea.id]);
    assert.deepEqual(await caseta(ALT_MAGAZIN, ALTA_COMANDA), []);
  });

  test("⚠ butonul apare numai cand banca se poate intreba: alt cont, date refuzate ori magazin deconectat il ascund", async () => {
    seminte();
    const buna = await plataPornita();
    const altCont = await plataPornita({ utilizator: "ALT_UTILIZATOR" });
    const pe = async () => Object.fromEntries((await caseta()).map((p) => [p.id, p.poateVerifica]));
    assert.deepEqual(await pe(), { [buna.id]: true, [altCont.id]: false });

    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...CFG_BRUT, acces_refuzat_la: "2026-12-06T10:00:00.000Z" } });
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    const refuzata = (await caseta()).find((p) => p.id === buna.id)!;
    assert.match(refuzata.indrumare ?? "", /ING WebPay a refuzat datele de acces salvate/);
    const aAltuiCont = (await caseta()).find((p) => p.id === altCont.id)!;
    assert.match(aAltuiCont.indrumare ?? "", /alte date de acces ING WebPay decât cele salvate acum/);

    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: null });
    assert.deepEqual(await pe(), { [buna.id]: false, [altCont.id]: false });
    /* Deconectat: amandoua platile spun acelasi lucru, „nu mai e conectat”, nu „alte date decat cele salvate acum”. */
    for (const plata of await caseta()) {
      assert.match(plata.indrumare ?? "", /^ING WebPay nu mai e conectat la magazin, deci Edinio nu mai poate verifica plata\./, plata.id);
      assert.ok(!/alte date de acces|a refuzat/.test(plata.indrumare ?? ""), plata.id);
    }
  });

  test("comanda stearsa ori baza cazuta: caseta spune ca nu a putut citi, nu arata o lista goala", async () => {
    seminte();
    await plataPornita();
    for (const tabel of ["ingwebpay_plati", "orders", "store_settings"]) {
      baza.cade(tabel, "select");
      assert.deepEqual(await platileIngwebpayPentruPanou(baza as never, MAGAZIN, COMANDA), { error: "Nu am putut citi plățile ING WebPay." }, tabel);
    }
  });

  test("starea comenzii intra in regula casetei: pe o comanda platita prin ALTA plata, plata incasata e „in plus”", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "alta-plata-ing" });
    const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413 });
    const [c] = await caseta();
    assert.equal(c.id, p.id);
    assert.equal(c.inPlus, true);
    assert.equal(c.eticheta, "Plată în plus");
  });
});

describe("platile in drum, numarate inaintea deconectarii", () => {
  test("se numara starile deschise ale magazinului, din fereastra in care cronul le mai intreaba", async () => {
    seminte();
    assert.equal(await platiInDrumIngwebpay(baza as never, MAGAZIN), 0);
    await plataPornita({ stare: "trimisa" });
    await plataPornita({ stare: "in_curs" });
    await plataPornita({ stare: "preautorizata", created_at: peste(-10 * ZI) });
    await plataPornita({ stare: "creata", ing_order_id: null });
    /* Nu se numara: inchise, incasate, prea vechi, ale altui magazin. */
    await plataPornita({ stare: "platita" });
    await plataPornita({ stare: "respinsa" });
    await plataPornita({ stare: "expirata" });
    await plataPornita({ stare: "eroare", ing_order_id: null });
    await plataPornita({ stare: "preautorizata", created_at: peste(-16 * ZI) });
    await plataPornita({ stare: "trimisa", business_id: ALT_MAGAZIN });
    assert.equal(await platiInDrumIngwebpay(baza as never, MAGAZIN), 4);
    assert.equal(await platiInDrumIngwebpay(baza as never, ALT_MAGAZIN), 1);
  });

  test("⚠ daca nu se pot numara, raspunsul e „nu stiu” (`null`), nu zero", async () => {
    seminte();
    await plataPornita();
    baza.cade("ingwebpay_plati", "select");
    assert.equal(await platiInDrumIngwebpay(baza as never, MAGAZIN), null);
  });

  test("intrebarea de dinaintea deconectarii spune cate plati sunt si ce pierde omul", () => {
    const una = intrebareaDeconectariiIng(1);
    assert.match(una, /^O plată ING WebPay e încă în drum /);
    assert.match(una, /Edinio nu mai află dacă plata a fost făcută/);
    const trei = intrebareaDeconectariiIng(3);
    assert.match(trei, /^3 plăți ING WebPay sunt încă în drum /);
    assert.match(trei, /Edinio nu mai află dacă plățile au fost făcute/);
    /* Numarul se acorda pana la capat: o plata se verifica („verific-o”), mai multe se verifica („verifică-le”). */
    assert.match(una, /: verific-o în consola ING WebPay și, dacă e făcută, marchează comanda plătită de mână\.$/);
    assert.ok(!una.includes("verifică-le") && !una.includes("comenzile"));
    assert.match(trei, /: verifică-le în consola ING WebPay și marchează de mână comenzile plătite\.$/);
    for (const t of [una, trei]) {
      assert.match(t, /ING nu ne anunță când o plată se încheie/);
      assert.ok(!t.includes(String.fromCharCode(0x2014)));
    }
  });
});
