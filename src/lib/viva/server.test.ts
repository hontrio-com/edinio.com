import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { uitaTokenurileViva } from "./client";
import { citesteConfigViva, sursaPentru } from "./config";
import {
  aplicaStareaViva, inchidePlataDeschisaViva, pornestePlataViva, ramburseazaPlataViva, verificaRambursarileViva, MOTIV_PORNIRE_NEINCHEIATA,
  type RandPlata,
} from "./server";
import { citesteComandaViva, jsonVivaSigur, type ComandaViva } from "./stari";

/*
 * ═══ REGULA DESPRE BANI A VIVA, CAP-COADA, PE O BAZA IN MEMORIE ═══
 *
 * Functiile ADEVARATE din `server.ts`, cu baza de proba a proiectului (scrierile chiar se intampla, filtrele chiar aleg
 * randuri) si cu Viva inlocuit la nivel de `fetch`, cu raspunsurile MASURATE pe contul demo (05.12.2026). Se masoara
 * STAREA de dupa: comanda, plata, notificarile catre comerciant, apelurile catre Viva.
 *
 * ⚠ Fara chei Supabase in mediu: `logError` si `consumaLimita` isi fac singure clientul si cad tacut.
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000000c1";
const MERCHANT = "18a8c8bd-2c25-41b2-bb67-34f59b21b6f8";
const BAZA_CFG = { enabled: true, sandbox: true, merchant_id: MERCHANT, api_key: "(^&%a5", client_id: "abc.apps.vivapayments.com", client_secret: "secretsecret", title: "Card online (Viva)", cod_sursa: "5277", domeniu_sursa: "www.edinio.com" };
const CFG_BRUT = { ...BAZA_CFG, sursa_pentru: sursaPentru(citesteConfigViva(BAZA_CFG)) };
const CFG = citesteConfigViva(CFG_BRUT);
const COD = "6907067782745478";
const TRANZACTIE = "055cfa1c-a628-4c0f-82b6-c9e850b442e6";

let baza: BazaInMemorie;
let operatii: Map<string, Rand>;
type ApelViva = { metoda: string; cale: string; q: URLSearchParams; corp: unknown };
let apeluri: ApelViva[];
let peViva: (a: ApelViva) => Response;
const fetchOriginal = globalThis.fetch;
const text = (corp: string, status = 200) => new Response(corp, { status, headers: { "content-type": "application/json" } });
const json = (corp: unknown, status = 200) => text(JSON.stringify(corp), status);

/* Raspunsurile masurate (corpuri reale, prescurtate la campurile citite). */
const viaPlatita = (suma = 76.95) => `{"orderCode":${COD},"stateId":3,"transactions":[{"amount":${suma},"orderCode":${COD},"statusId":"F","transactionId":"${TRANZACTIE}","sourceCode":"5277","currencyCode":"946","transactionTypeId":5,"eventId":null}]}`;
const viaAnulataIntegral = `{"orderCode":${COD},"stateId":3,"transactions":[{"amount":-76.95,"statusId":"F","transactionId":"355bf4f1-1e32-48d7-bc92-3dece036afec","currencyCode":"946","transactionTypeId":7},{"amount":76.95,"statusId":"X","transactionId":"${TRANZACTIE}","currencyCode":"946","transactionTypeId":5}]}`;
const viaRambursataPartial = `{"orderCode":${COD},"stateId":3,"transactions":[{"amount":-20,"statusId":"F","transactionId":"r1","currencyCode":"946","transactionTypeId":4},{"amount":76.95,"statusId":"R","transactionId":"${TRANZACTIE}","currencyCode":"946","transactionTypeId":5}]}`;
const viaDeschisa = `{"orderCode":${COD},"stateId":0,"transactions":[]}`;
const viaExpirata = `{"orderCode":${COD},"stateId":1,"transactions":[]}`;
const refuz452 = { Success: false, StatusId: "E", ErrorCode: 452, ErrorText: "PaymentsInsufficientFundsForReversal", EventId: 2050, TransactionId: null };
const anulareReusita = { Success: true, StatusId: "F", ErrorCode: 0, TransactionId: "355bf4f1-1e32-48d7-bc92-3dece036afec", Amount: 76.95, TransactionTypeId: 7 };

function bazaNoua(): BazaInMemorie {
  const b = new BazaInMemorie();
  operatii = new Map();
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("viva_plati", {
      implicite: (x) => ({
        id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
        stare: "creata", moneda: "RON", rambursat_bani: 0, istoric: [],
        order_code: null, transaction_id: null, stare_viva: null, adresa_plata: null, valabila_pana: null, motiv: null,
        ultima_notificare_la: null, interogata_la: null, anulare_ceruta_la: null,
        created_at: x.clipa(), updated_at: x.clipa(),
      }),
      unice: [
        { nume: "viva_plati_order_code_idx", coloane: ["order_code"] },
        { nume: "viva_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },
      ],
      verifica: (r) => (["creata", "trimisa", "in_curs", "platita", "anulata", "eroare"].includes(String(r.stare)) ? null : "viva_plati_stare_check"),
      inainteDeScriere: (nou, vechi) => { if (vechi) nou.updated_at = new Date(Date.parse(String(vechi.updated_at)) + 1000 + Math.floor(Math.random() * 1000)).toISOString(); },
    });
  b.functie("aplica_tranzitia_comenzii", (a, x) => {
    x.schimba("orders", (r) => r.id === a.p_order_id, { payment_status: a.p_payment_status, status: a.p_status });
    return { gasit: x.randuri("orders").some((r) => r.id === a.p_order_id) };
  });
  b.functie("rezerva_operatie_externa", (a) => {
    const vechi = operatii.get(String(a.p_cheie));
    if (vechi && ["in_curs", "reusit", "necunoscut"].includes(String(vechi.stare))) {
      return vechi.stare === "reusit"
        ? { rezervat: false, motiv: "reusit", referinta_externa: vechi.referinta_externa, detalii: vechi.detalii }
        : { rezervat: false, motiv: "in_curs", id: vechi.id, incercari: 1, creat_la: new Date().toISOString(), stare: vechi.stare };
    }
    const id = `op-${operatii.size + 1}`;
    operatii.set(String(a.p_cheie), { id, stare: "in_curs", furnizor: a.p_furnizor, fel: a.p_fel, order_id: a.p_order_id });
    return { rezervat: true, id };
  });
  b.functie("incheie_operatie_externa", (a) => {
    for (const r of operatii.values()) if (r.id === a.p_id) { Object.assign(r, { stare: a.p_stare, referinta_externa: a.p_referinta_externa, detalii: a.p_detalii, eroare: a.p_eroare }); return { gasit: true }; }
    return { gasit: false };
  });
  b.functie("marcheaza_operatie_anulata", () => ({ gasit: false }));
  return b;
}

async function seminte(comanda: Partial<Rand> = {}, cfg: Record<string, unknown> = CFG_BRUT): Promise<void> {
  await baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" });
  await baza.from("store_settings").insert({ business_id: MAGAZIN, viva_config: cfg });
  await baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#1368", total: 76.95, status: "pending", payment_status: "unpaid",
    payment_method: "viva", customer_name: "Ion Proba", customer_email: "proba@edinio-demo.test", customer_phone: "0722000111",
    viva_order_code: null, updated_at: null, ...comanda,
  });
}

const comanda = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
const plati = () => baza.randuri("viva_plati") as unknown as RandPlata[];
const notificari = () => baza.randuri("notifications");
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));
const proaspata = (p: RandPlata) => plati().find((x) => x.id === p.id)!;
const viva = (s: string): ComandaViva => citesteComandaViva(jsonVivaSigur(s))!;

/** O plata deja pornita, cum o lasa `pornestePlataViva`. */
async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const { data } = await baza.from("viva_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#1368", mediu: "test", merchant_id: MERCHANT, cod_sursa: "5277",
    suma_bani: 7695, stare: "trimisa", stare_viva: "0", order_code: COD,
    adresa_plata: `https://demo.vivapayments.com/web/checkout?ref=${COD}`,
    valabila_pana: new Date(Date.now() + 25 * 60_000).toISOString(), ...extra,
  }).select("*").single();
  return data as RandPlata;
}

beforeEach(() => {
  baza = bazaNoua();
  apeluri = [];
  peViva = (a) => { throw new Error(`apel Viva neasteptat: ${a.metoda} ${a.cale}`); };
  uitaTokenurileViva();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.pathname === "/connect/token") return json({ access_token: "tok", token_type: "Bearer", expires_in: 3600 });
    const a: ApelViva = { metoda: init?.method ?? "GET", cale: u.pathname, q: u.searchParams, corp: init?.body ? JSON.parse(String(init.body)) : undefined };
    apeluri.push(a);
    return peViva(a);
  }) as typeof fetch;
});
afterEach(async () => {
  await asteaptaFundalul();
  globalThis.fetch = fetchOriginal;
});

describe("pornirea platii", () => {
  test("✅ scrie plata INAINTE de apel, cere lei pe sursa noastra si intoarce pagina Viva; codul ramane TEXT", async () => {
    await seminte();
    peViva = (a) => (a.cale === "/checkout/v2/orders" ? text(`{"orderCode":${COD}}`) : json({}, 500));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: `https://demo.vivapayments.com/web/checkout?ref=${COD}` });
    const [p] = plati();
    assert.equal(p.stare, "trimisa");
    assert.equal(p.order_code, COD);
    assert.equal(p.suma_bani, 7695);
    assert.ok(Date.parse(p.valabila_pana!) > Date.now() + 25 * 60_000, "pagina traieste 30 de minute");
    const corp = apeluri[0].corp as Record<string, unknown>;
    assert.equal(corp.amount, 7695);
    assert.equal(corp.currencyCode, "946");
    assert.equal(corp.sourceCode, "5277");
  });

  test("⚠⚠ DUBLUL CLIC / „Incearca din nou”: pagina inca deschisa la Viva se REFOLOSESTE (nicio a doua plata)", async () => {
    await seminte();
    const veche = await plataPornita();
    peViva = (a) => (a.cale === "/checkout/v2/transactions" ? text(viaDeschisa) : json({}, 500));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: veche.adresa_plata });
    assert.equal(plati().length, 1);
    assert.ok(!apeluri.some((a) => a.cale === "/checkout/v2/orders"), "s-a creat a doua comanda de plata");
  });

  test("⚠ dupa un card refuzat comanda Viva ramane deschisa: aceeasi pagina, clientul reincearca acolo", async () => {
    await seminte();
    const veche = await plataPornita();
    peViva = () => text(`{"orderCode":${COD},"stateId":0,"transactions":[{"amount":76.95,"statusId":"E","transactionId":"8a12","currencyCode":"946","transactionTypeId":5,"eventId":10006}]}`);
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: veche.adresa_plata });
  });

  test("⚠ pagina veche EXPIRATA la Viva nu se refoloseste: se porneste alta", async () => {
    await seminte();
    await plataPornita();
    peViva = (a) => (a.cale === "/checkout/v2/transactions" ? text(viaExpirata) : a.cale === "/checkout/v2/orders" ? text('{"orderCode":1111222233334444}') : json({}, 500));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.ok(r.ok && r.adresa.endsWith("ref=1111222233334444"));
    assert.equal(plati().length, 2);
    assert.equal(plati()[0].stare, "anulata");
  });

  test("⚠⚠ pagina veche pe ALTA suma (comanda editata) nu se refoloseste, si se INCHIDE la Viva (n-o mai poate plati in alta fila)", async () => {
    await seminte({ total: 80 });
    const veche = await plataPornita();
    peViva = (a) => (a.cale === "/checkout/v2/orders" ? text('{"orderCode":1111222233334444}')
      : a.metoda === "DELETE" && a.cale === `/api/orders/${COD}` ? json({ Success: true, ErrorCode: 0 }) : json({}, 500));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.ok(r.ok && r.adresa.endsWith("ref=1111222233334444"));
    assert.equal((apeluri.find((a) => a.cale === "/checkout/v2/orders")!.corp as { amount: number }).amount, 8000);
    const del = apeluri.filter((a) => a.metoda === "DELETE");
    assert.equal(del.length, 1, "pagina veche n-a fost inchisa");
    assert.ok(apeluri.indexOf(del[0]) > apeluri.findIndex((a) => a.cale === "/checkout/v2/orders"), "s-a inchis pagina veche inainte sa existe cea noua");
    assert.ok(proaspata(veche).anulare_ceruta_la);
    assert.ok((proaspata(veche).istoric as Rand[]).some((i) => i.fel === "anulare" && i.motiv === "inlocuita"));
  });

  test("⚠ inchiderea paginii vechi picata nu strica plata noua (clientul primeste pagina noua)", async () => {
    await seminte({ total: 80 });
    await plataPornita();
    peViva = (a) => (a.cale === "/checkout/v2/orders" ? text('{"orderCode":1111222233334444}') : json({}, 502));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.ok(r.ok && r.adresa.endsWith("ref=1111222233334444"));
  });

  test("⚠⚠ plata deja incasata (si nemarcata): nicio a doua plata, clientul merge la confirmare", async () => {
    await seminte();
    await plataPornita({ stare: "platita" });
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}` });
    assert.equal(apeluri.length, 0);
  });

  // ─── Porniri deodata (08.12.2026, reteta de la ING WebPay) ──────────────────
  const MIN = 60_000;
  const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
  const porneste = () => pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
  const pagina = (cod: string) => `https://demo.vivapayments.com/web/checkout?ref=${cod}`;
  /* Crearea unei comenzi de plata la Viva, numarata: o a doua ar insemna doua pagini de plata pe aceeasi comanda. */
  const creari = () => apeluri.filter((a) => a.metoda === "POST" && a.cale === "/checkout/v2/orders").length;
  const laViva = (cod: string, stateId: number) => text(`{"orderCode":${cod},"stateId":${stateId},"transactions":[]}`);

  test("⚠ o plata „creata” de acum cateva secunde (dublul clic in zbor): nu se porneste a doua, iar randul ei ramane neatins", async () => {
    /*
     * Gasit de proba mutatiilor din 08.12.2026: la Viva lipsea (PayU o avea). Fara regula, randul pornirii in zbor ar fi
     * fost inchis ca „mort”, iar pornirea aceasta ar fi deschis o a doua comanda de plata la Viva.
     */
    await seminte();
    const inZbor = await plataPornita({ stare: "creata", stare_viva: null, order_code: null, adresa_plata: null, created_at: new Date(Date.now() - 5_000).toISOString() });
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(apeluri.length, 0);
    assert.equal(proaspata(inZbor).stare, "creata");
    assert.equal(proaspata(inZbor).motiv ?? null, null);
  });

  test("⚠⚠ porniri sosite IN ACEEASI CLIPA: una singura ajunge la Viva, celelalte cad pe indexul unic si se opresc", async () => {
    await seminte();
    let numar = 0;
    peViva = (a) => (a.cale === "/checkout/v2/orders" ? text(`{"orderCode":111122223333000${++numar}}`) : json({}, 500));
    const raspunsuri = await Promise.all([porneste(), porneste(), porneste()]);
    const reusite = raspunsuri.filter((r) => r.ok);
    assert.equal(reusite.length, 1, JSON.stringify(raspunsuri));
    assert.deepEqual(reusite[0], { ok: true, adresa: pagina("1111222233330001") });
    for (const r of raspunsuri) {
      if (r.ok) continue;
      assert.equal(r.status, 409);
      assert.equal(r.mesaj, SE_PREGATESTE);
    }
    /* O singura comanda de plata la Viva si un singur rand: pornirile oprite n-au lasat nimic in urma. */
    assert.equal(creari(), 1);
    assert.equal(apeluri.length, 1);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "trimisa");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ o pornire care a terminat intre citirea si scrierea mea (cat am intrebat Viva de plata veche): recitirea de dupa scriere o vede si ma opresc", async () => {
    await seminte();
    /*
     * ⚠ CEASUL. Intr-o baza adevarata randul scris acum e cel mai nou; baza de proba isi da insa singura clipele
     * (`clipa()`), mai vechi decat „acum”. Celelalte doua randuri primesc deci clipe de dinaintea ceasului ei: asa
     * ordinea e cea adevarata (al meu, cea strecurata, cea veche), iar recitirea e pusa la incercare cinstit (cu o
     * limita prea mica l-ar vedea numai pe al meu).
     */
    const ceasulBazei = Date.parse(baza.clipa());
    const inainteCu = (ms: number) => new Date(ceasulBazei - ms).toISOString();
    /* O plata veche pe aceeasi suma: pornirea o intreaba la Viva (refolosirea), afla ca a expirat si vrea una noua. */
    const veche = await plataPornita({ created_at: inainteCu(30 * MIN) });
    const STRECURATA = "2222333344445555";
    let pusa = false;
    peViva = (a) => {
      if (a.cale === "/checkout/v2/orders") return text('{"orderCode":9999888877776666}');
      if (a.cale !== "/checkout/v2/transactions") return json({}, 500);
      if (!pusa) {
        /* Cat astept eu raspunsul Viva, alta pornire a aceleiasi comenzi isi termina treaba: are pagina ei. */
        pusa = true;
        baza.from("viva_plati").insert({
          business_id: MAGAZIN, order_id: COMANDA, order_number: "#1368", mediu: "test", merchant_id: MERCHANT, cod_sursa: "5277",
          suma_bani: 7695, stare: "trimisa", stare_viva: "0", order_code: STRECURATA, adresa_plata: pagina(STRECURATA),
          valabila_pana: new Date(Date.now() + 25 * MIN).toISOString(), created_at: inainteCu(1000),
        }).then(() => undefined);
      }
      return text(viaExpirata);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(creari(), 0, "a doua pagina de plata a ajuns la Viva");
    /* Randul meu e inchis ca nepornit, cu motivul lui; al celeilalte porniri e neatins. */
    const strecurata = plati().find((x) => x.order_code === STRECURATA)!;
    const alMeu = plati().find((x) => x.id !== veche.id && x.id !== strecurata.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^O altă pornire a plății acestei comenzi a ajuns prima la Viva/);
    assert.equal(strecurata.stare, "trimisa");
    assert.equal(proaspata(veche).stare, "anulata");
    assert.equal(plati().length, 3);
    /* Ordinea e cea dintr-o baza adevarata: randul meu e cel mai nou. */
    assert.ok(alMeu.created_at > strecurata.created_at);

    /* Clientul reia: pornirea urmatoare o vede, o intreaba si ii refoloseste pagina. Tot nicio comanda noua la Viva. */
    peViva = (a) => {
      if (a.cale === "/checkout/v2/orders") return text('{"orderCode":9999888877776666}');
      return a.cale === "/checkout/v2/transactions" ? laViva(STRECURATA, 0) : json({}, 500);
    };
    assert.deepEqual(await porneste(), { ok: true, adresa: pagina(STRECURATA) });
    assert.equal(creari(), 0);
    assert.equal(plati().length, 3);
  });

  test("⚠ recitirea de dupa scriere cade (baza): pornirea se opreste inainte de Viva, iar randul ei se inchide", async () => {
    await seminte();
    const veche = await plataPornita();
    let stricata = false;
    peViva = (a) => {
      if (a.cale === "/checkout/v2/orders") return text('{"orderCode":9999888877776666}');
      if (a.cale !== "/checkout/v2/transactions") return json({}, 500);
      /* Dupa raspunsul Viva despre plata veche, urmatoarea citire a platilor (recitirea) nu mai raspunde. */
      if (!stricata) { stricata = true; baza.cade("viva_plati", "select"); }
      return text(viaExpirata);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 503, mesaj: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.equal(creari(), 0);
    const alMeu = plati().find((x) => x.id !== veche.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^Plata nu a putut fi pregătită \(baza de date nu a răspuns\)/);
  });

  test("⚠ un rand „creata” ramas de la o pornire MOARTA (mai vechi de un minut) se inchide si nu tine comanda fara plata", async () => {
    await seminte();
    const moarta = await plataPornita({ stare: "creata", stare_viva: null, order_code: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    peViva = (a) => (a.cale === "/checkout/v2/orders" ? text('{"orderCode":1111222233334444}') : json({}, 500));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina("1111222233334444") });
    assert.equal(proaspata(moarta).stare, "eroare");
    assert.equal(proaspata(moarta).motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.deepEqual(plati().map((x) => x.stare).sort(), ["eroare", "trimisa"]);
    assert.equal(creari(), 1);
  });

  test("⚠ daca randul vechi „creata” nu se lasa inchis (baza cade, ori pornirea aceea tocmai a terminat), nu se merge mai departe peste el", async () => {
    await seminte();
    await plataPornita({ stare: "creata", stare_viva: null, order_code: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    baza.cade("viva_plati", "update");
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(apeluri.length, 0);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "creata");
  });

  test("⚠⚠ pornirea „moarta” nu era moarta: isi termina treaba cat intreb eu Viva. Randul ei nu se mai lasa inchis, deci ma opresc (pagina ei exista)", async () => {
    await seminte();
    /* O plata veche pe aceeasi suma (o intreb la Viva) si una „creata” de acum doua minute, care pare moarta. */
    const veche = await plataPornita();
    const lenesa = await plataPornita({ stare: "creata", stare_viva: null, order_code: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    peViva = (a) => {
      if (a.cale === "/checkout/v2/orders") return text('{"orderCode":9999888877776666}');
      if (a.cale !== "/checkout/v2/transactions") return json({}, 500);
      /* Cat astept eu raspunsul Viva, pornirea „moarta” primeste raspunsul ei si isi scrie pagina. */
      baza.schimba("viva_plati", (x) => x.id === lenesa.id, { stare: "trimisa", stare_viva: "0", order_code: "3333444455556666", adresa_plata: pagina("3333444455556666") });
      return text(viaExpirata);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(creari(), 0);
    assert.equal(plati().length, 2);
    assert.equal(proaspata(lenesa).stare, "trimisa");
    assert.equal(proaspata(veche).stare, "anulata");
  });

  test("refuzurile de dinainte de Viva: comanda platita, anulata, alta metoda, Viva negata, sursa lipsa, suma sub minim", async () => {
    for (const [c, cfg] of [
      [{ payment_status: "paid" }, CFG_BRUT],
      [{ status: "cancelled" }, CFG_BRUT],
      [{ payment_method: "payu" }, CFG_BRUT],
      [{}, { ...CFG_BRUT, enabled: false }],
      [{}, { ...CFG_BRUT, cod_sursa: "" }],
      [{ total: 0.2 }, CFG_BRUT],
    ] as [Partial<Rand>, Record<string, unknown>][]) {
      baza = bazaNoua();
      await seminte(c, cfg);
      const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
      assert.equal(r.ok, false, JSON.stringify(c));
      assert.ok(!r.ok && !/[ăâîșț]/i.test(r.mesaj), "mesajul pentru client are diacritice");
    }
    assert.equal(apeluri.length, 0, "s-a ajuns la Viva");
  });

  test("⚠⚠ Viva refuza datele de acces: plata „eroare”, clientul primeste un mesaj fara diacritice, comerciantul afla", async () => {
    await seminte();
    peViva = () => json({ message: "forbidden" }, 403);
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, false);
    assert.ok(!r.ok && !/[ăâîșț]/i.test(r.mesaj));
    assert.equal(plati()[0].stare, "eroare");
    assert.match(String(notificari()[0]?.title), /Viva refuză datele de acces/);
  });

  test("⚠ Viva nu raspunde (5xx): plata „eroare”, nimic dat clientului", async () => {
    await seminte();
    peViva = () => json({}, 503);
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, false);
    assert.equal(plati()[0].stare, "eroare");
  });
});

describe("starea platii (intoarcerea, notificarea, cronul)", () => {
  test("✅ incasata pe o comanda buna: platita, cu codul Viva pe comanda si tranzactia pe plata", async () => {
    await seminte();
    const p = await plataPornita();
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "intoarcere");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().viva_order_code, COD);
    assert.equal(proaspata(p).transaction_id, TRANZACTIE);
    assert.equal(proaspata(p).stare_viva, "3/F");
    assert.equal(notificari().length, 0);
  });

  test("⚠ a doua veste (notificarea dupa intoarcere): nimic nou", async () => {
    await seminte();
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "intoarcere");
    const a = await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaPlatita()), "notificare");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "deja_platita" });
  });

  test("⚠⚠ Viva spune alta suma decat am cerut: comanda NU se marcheaza, comerciantul afla o data", async () => {
    await seminte();
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita(70)), "intoarcere");
    await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaPlatita(70)), "cron");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /altă sumă/);
  });

  test("⚠⚠ PLATA DUBLA: comanda platita prin alta plata Viva; nu se atinge, comerciantul afla cu codul de rambursat", async () => {
    await seminte({ payment_status: "paid", viva_order_code: "1111222233334444" });
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "notificare");
    assert.equal(comanda().viva_order_code, "1111222233334444");
    assert.match(String(notificari()[0].title), /de două ori/);
    assert.match(String(notificari()[0].message), new RegExp(COD));
  });

  test("⚠⚠ COMANDA ANULATA ori EDITATA intre timp: nu se marcheaza platita; comerciantul afla", async () => {
    await seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "cron");
    assert.equal(comanda().payment_status, "unpaid");
    assert.match(String(notificari()[0].title), /anulată/);

    baza = bazaNoua();
    await seminte({ total: 80 });
    const p2 = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p2, viva(viaPlatita()), "cron");
    assert.equal(comanda().payment_status, "unpaid");
    assert.match(String(notificari()[0].title), /diferă/);
  });

  test("⚠ o comanda Viva straina (alt cod) nu se aplica pe plata asta", async () => {
    await seminte();
    const p = await plataPornita();
    const a = await aplicaStareaViva(baza as never, CFG, p, { ...viva(viaPlatita()), orderCode: "1111222233334444" }, "notificare");
    assert.equal(a.fel, "straina");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("deschisa ramane trimisa; expirata devine anulata si nu se mai redeschide", async () => {
    await seminte();
    const p = await plataPornita();
    assert.equal((await aplicaStareaViva(baza as never, CFG, p, viva(viaDeschisa), "cron") as { stare: string }).stare, "trimisa");
    assert.equal((await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaExpirata), "cron") as { stare: string }).stare, "anulata");
    assert.equal((await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaDeschisa), "cron") as { stare: string }).stare, "anulata");
  });
});

describe("⚠⚠ banii care s-au intors", () => {
  async function platita(): Promise<RandPlata> {
    await seminte({ payment_status: "paid", viva_order_code: COD });
    return plataPornita({ stare: "platita", transaction_id: TRANZACTIE });
  }

  test("✅ anulare INTEGRALA: comanda devine „rambursata”, o singura data", async () => {
    const p = await platita();
    peViva = () => text(viaAnulataIntegral);
    const r = await verificaRambursarileViva(baza as never, CFG, p, "viva-reconciliere");
    assert.deepEqual(r, { fel: "ok", rambursat: 7695, schimbat: true });
    assert.equal(comanda().payment_status, "refunded");
    const din = await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere");
    assert.deepEqual(din, { fel: "ok", rambursat: 7695, schimbat: false });
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ rambursare PARTIALA: se spune O DATA, nu la fiecare rulare; comanda ramane platita", async () => {
    const p = await platita();
    peViva = () => text(viaRambursataPartial);
    await verificaRambursarileViva(baza as never, CFG, p, "viva-reconciliere");
    await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).rambursat_bani, 2000);
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /Rambursare partiala/);
  });

  test("⚠ Viva nu raspunde: „nu stim”, nu „nimic rambursat” (nimic nu se scrie)", async () => {
    const p = await platita();
    peViva = () => json({}, 502);
    const r = await verificaRambursarileViva(baza as never, CFG, p, "viva-reconciliere");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).rambursat_bani, 0);
  });

  test("⚠⚠ banii intorsi ai unei PLATI IN PLUS nu fac comanda „rambursata”", async () => {
    await seminte({ payment_status: "paid", viva_order_code: "1111222233334444" });
    const p = await plataPornita({ stare: "platita", transaction_id: TRANZACTIE });
    peViva = () => text(viaAnulataIntegral);
    await verificaRambursarileViva(baza as never, CFG, p, "viva-reconciliere");
    assert.equal(comanda().payment_status, "paid");
    assert.match(String(notificari()[0].title), /Plata în plus/);
  });
});

describe("⚠⚠ o plata din care s-au intors bani nu mai marcheaza SINGURA comanda platita", () => {
  /*
   * 05.12.2026, gasit la recitirea cronului. Regula banilor se reia la fiecare citire „platita” (ca sa repare o
   * marcare picata), iar la Viva plata ramane „incasata” si dupa ce banii s-au intors (tranzactia trece pe X ori R,
   * rambursarea e o tranzactie separata, negativa). Deci o plata NELEGATA de comanda (comanda anulata, alt total,
   * alta metoda), rambursata de comerciant, marca mai tarziu comanda PLATITA, de cum comanda redevenea potrivita
   * (reactivata, total readus, metoda readusa): o vanzare aratata ca incasata, cu banii deja la client.
   */
  const viaMarcata = (statusId: string) => `{"orderCode":${COD},"stateId":3,"transactions":[{"amount":76.95,"statusId":"${statusId}","transactionId":"${TRANZACTIE}","currencyCode":"946","transactionTypeId":5}]}`;

  test("⚠⚠ comanda ANULATA, platita, rambursata, apoi REACTIVATA: ramane neplatita", async () => {
    await seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "cron");
    assert.match(String(notificari()[0].title), /anulată/);
    /* Comerciantul intoarce banii (din caseta ori din contul Viva), paza ii vede. */
    await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere", viva(viaAnulataIntegral));
    assert.equal(proaspata(p).rambursat_bani, 7695);
    /* Apoi reactiveaza comanda. Trecerea 3 a cronului reia regula pe plata „platita”. */
    await baza.from("orders").update({ status: "pending" }).eq("id", COMANDA);
    const a = await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaAnulataIntegral), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid", "comanda a fost marcata platita cu bani deja intorsi");
    assert.equal(comanda().viva_order_code, null);
    assert.equal(notificari().length, 2, "anulata + rambursata; nimic in plus");
  });

  test("⚠⚠ total schimbat, plata rambursata, total READUS: ramane neplatita", async () => {
    await seminte({ total: 80 });
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "intoarcere");
    await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere", viva(viaAnulataIntegral));
    await baza.from("orders").update({ total: 76.95 }).eq("id", COMANDA);
    await aplicaStareaViva(baza as never, CFG, proaspata(p), viva(viaAnulataIntegral), "cron");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ vazuta PRIMA data gata anulata (clientul n-a revenit, comerciantul a anulat-o din contul Viva): nu marcheaza; comerciantul afla o data", async () => {
    await seminte();
    const p = await plataPornita();
    const cv = viva(viaAnulataIntegral);
    const a = await aplicaStareaViva(baza as never, CFG, p, cv, "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 0, "regula banilor nu cere rambursarea unei plati deja intoarse");
    /* Cronul si notificarea verifica banii intorsi imediat dupa: de acolo afla comerciantul. */
    await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere", cv);
    await verificaRambursarileViva(baza as never, CFG, proaspata(p), "viva-reconciliere", cv);
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /Plata nelegată de comanda #1368 a fost rambursată/);
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ intoarsa DOAR IN PARTE: tot nu marcheaza (suma ramasa nu mai e totalul comenzii)", async () => {
    await seminte();
    const p = await plataPornita();
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaRambursataPartial), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ banii intorsi STIUTI de noi (`rambursat_bani`) ajung, chiar daca citirea de acum nu-i arata", async () => {
    await seminte();
    const p = await plataPornita({ stare: "platita", transaction_id: TRANZACTIE, rambursat_bani: 7695 });
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ CONTESTATIA: deschisa (M, MA, MI, MS) ori pierduta (ML) nu marcheaza; castigata (MW) da", async () => {
    for (const s of ["M", "MA", "MI", "MS", "ML"]) {
      baza = bazaNoua();
      await seminte();
      const p = await plataPornita();
      const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaMarcata(s)), "cron");
      assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" }, s);
      assert.equal(comanda().payment_status, "unpaid", s);
    }
    baza = bazaNoua();
    await seminte();
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaMarcata("MW")), "cron");
    assert.equal(comanda().payment_status, "paid");
  });

  test("✅ plata dubla ori comanda anulata, intoarsa DOAR IN PARTE: comerciantul tot afla (mai are de rambursat)", async () => {
    await seminte({ payment_status: "paid", viva_order_code: "1111222233334444" });
    const p = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p, viva(viaRambursataPartial), "cron");
    assert.match(String(notificari()[0].title), /de două ori/);

    baza = bazaNoua();
    await seminte({ status: "cancelled" });
    const p2 = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p2, viva(viaRambursataPartial), "cron");
    assert.match(String(notificari()[0].title), /anulată/);
  });

  test("⚠ plata dubla, comanda anulata ori stearsa, vazuta gata intoarsa TOATA: nimic de cerut comerciantului", async () => {
    await seminte({ payment_status: "paid", viva_order_code: "1111222233334444" });
    const p = await plataPornita();
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaAnulataIntegral), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(notificari().length, 0);
    assert.equal(comanda().viva_order_code, "1111222233334444");

    baza = bazaNoua();
    await seminte({ status: "cancelled" });
    const p2 = await plataPornita();
    await aplicaStareaViva(baza as never, CFG, p2, viva(viaAnulataIntegral), "cron");
    assert.equal(notificari().length, 0);
    assert.equal(comanda().payment_status, "unpaid");

    baza = bazaNoua();
    await seminte();
    const p3 = await plataPornita({ order_id: null });
    await aplicaStareaViva(baza as never, CFG, p3, viva(viaAnulataIntegral), "cron");
    assert.equal(notificari().length, 0);
  });

  test("✅ comanda incasata chiar prin plata asta, apoi rambursata: vestea repetata ramane „deja platita”", async () => {
    await seminte({ payment_status: "refunded", viva_order_code: COD });
    const p = await plataPornita({ stare: "platita", transaction_id: TRANZACTIE, rambursat_bani: 7695 });
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaAnulataIntegral), "notificare");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "deja_platita" });
    assert.equal(comanda().payment_status, "refunded");
  });

  test("✅ marcarea picata se reia in continuare cand NU s-a intors nimic (plata platita, comanda ramasa nemarcata)", async () => {
    await seminte();
    const p = await plataPornita({ stare: "platita", transaction_id: TRANZACTIE, stare_viva: "3/F" });
    const a = await aplicaStareaViva(baza as never, CFG, p, viva(viaPlatita()), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().viva_order_code, COD);
    assert.equal(notificari().length, 0);
  });
});

describe("⚠ plata noua dupa una intoarsa TOATA", () => {
  /*
   * Poarta „o plata deja incasata nu se porneste a doua oara” oprea si clientul caruia comerciantul ii intorsese
   * banii (plata nelegata, rambursata): „Incearca din nou” il plimba intre confirmare si pornire, fara pagina de
   * plata. O plata din care s-au intors TOTI banii nu mai tine comanda.
   */
  test("⚠⚠ plata incasata si intoarsa toata: clientul primeste o pagina noua", async () => {
    await seminte();
    await plataPornita({ stare: "platita", transaction_id: TRANZACTIE, rambursat_bani: 7695 });
    peViva = (a) => (a.metoda === "POST" && a.cale === "/checkout/v2/orders" ? text(`{"orderCode":1111222233334445}`) : json({}, 500));
    const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, true);
    assert.match((r as { adresa: string }).adresa, /checkout\?ref=1111222233334445$/);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ plata incasata si intoarsa DOAR IN PARTE (ori deloc) opreste in continuare a doua plata", async () => {
    for (const rambursat of [0, 2000]) {
      baza = bazaNoua();
      await seminte();
      await plataPornita({ stare: "platita", transaction_id: TRANZACTIE, rambursat_bani: rambursat });
      const r = await pornestePlataViva(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
      assert.equal(r.ok, true);
      assert.match((r as { adresa: string }).adresa, /\/casa-lumen\/confirm\?orderId=/, `rambursat ${rambursat}`);
      assert.equal(apeluri.length, 0, "s-a pornit o a doua plata");
      assert.equal(plati().length, 1);
    }
  });
});

describe("rambursarea pornita din panou", () => {
  async function platita(): Promise<RandPlata> {
    await seminte({ payment_status: "paid", viva_order_code: COD });
    return plataPornita({ stare: "platita", transaction_id: TRANZACTIE });
  }

  test("✅ intreaba Viva INTAI, trimite TOT ce a ramas, cu cheie de idempotenta rezervata, sub registru; comanda devine rambursata", async () => {
    const p = await platita();
    let anulata = false;
    peViva = (a) => {
      if (a.cale === "/checkout/v2/transactions") return text(anulata ? viaAnulataIntegral : viaPlatita());
      if (a.metoda === "DELETE" && a.cale === `/api/transactions/${TRANZACTIE}`) { anulata = true; return json(anulareReusita); }
      return json({}, 500);
    };
    const r = await ramburseazaPlataViva(baza as never, CFG, p, true);
    assert.ok(r.ok && !r.deja && r.sumaBani === 7695, JSON.stringify(r));
    const del = apeluri.find((a) => a.metoda === "DELETE")!;
    assert.equal(del.q.get("amount"), "7695");
    assert.equal(del.q.get("sourceCode"), "5277");
    assert.match(del.q.get("idempotencyKey") ?? "", /^edn-[0-9a-f]{12}-1$/);
    assert.ok(apeluri.indexOf(del) > 0 && apeluri[0].cale === "/checkout/v2/transactions", "nu s-a intrebat Viva inainte");
    assert.equal(comanda().payment_status, "refunded");
    assert.equal([...operatii.values()][0]?.furnizor, "viva");
  });

  test("⚠⚠ Viva refuza (sold insuficient, 452, cu HTTP 200): mesaj clar; a doua incercare pleaca cu ALTA cheie", async () => {
    const p = await platita();
    let raspuns: Record<string, unknown> = refuz452;
    let anulata = false;
    peViva = (a) => {
      if (a.cale === "/checkout/v2/transactions") return text(anulata ? viaAnulataIntegral : viaPlatita());
      if (a.metoda === "DELETE") { anulata = raspuns.Success === true; return json(raspuns); }
      return json({}, 500);
    };
    const r1 = await ramburseazaPlataViva(baza as never, CFG, p, true);
    assert.ok(!r1.ok && /sold/.test(r1.mesaj), JSON.stringify(r1));
    assert.equal(comanda().payment_status, "paid");
    assert.ok((proaspata(p).istoric as Rand[]).some((i) => i.fel === "rambursare_refuzata" && i.cod === "452"));

    raspuns = anulareReusita;
    const r2 = await ramburseazaPlataViva(baza as never, CFG, proaspata(p), true);
    assert.ok(r2.ok, JSON.stringify(r2));
    const chei = apeluri.filter((a) => a.metoda === "DELETE").map((a) => a.q.get("idempotencyKey"));
    assert.equal(chei.length, 2);
    assert.notEqual(chei[0], chei[1], "Viva ar fi redat refuzul pe aceeasi cheie");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠⚠ banii deja intorsi (din contul Viva, ori un raspuns pierdut): nu se trimite nimic", async () => {
    const p = await platita();
    peViva = (a) => (a.cale === "/checkout/v2/transactions" ? text(viaAnulataIntegral) : json({}, 500));
    const r = await ramburseazaPlataViva(baza as never, CFG, p, true);
    assert.ok(r.ok && r.deja);
    assert.ok(!apeluri.some((a) => a.metoda === "DELETE"));
  });

  test("⚠ o parte deja intoarsa: se trimite doar restul", async () => {
    const p = await platita();
    peViva = (a) => (a.cale === "/checkout/v2/transactions" ? text(viaRambursataPartial) : a.metoda === "DELETE" ? json({ ...anulareReusita, Amount: 56.95, TransactionTypeId: 4 }) : json({}, 500));
    const r = await ramburseazaPlataViva(baza as never, CFG, p, true);
    assert.ok(r.ok && r.sumaBani === 5695, JSON.stringify(r));
    assert.equal(apeluri.find((a) => a.metoda === "DELETE")!.q.get("amount"), "5695");
  });

  test("⚠⚠ al doilea clic: registrul opreste a doua rambursare", async () => {
    const p = await platita();
    let anulata = false;
    peViva = (a) => {
      if (a.cale === "/checkout/v2/transactions") return text(anulata ? viaAnulataIntegral : viaPlatita());
      if (a.metoda === "DELETE") { anulata = true; return json(anulareReusita); }
      return json({}, 500);
    };
    await ramburseazaPlataViva(baza as never, CFG, p, true);
    anulata = false; /* chiar daca Viva ar arata inca banii neintorsi, registrul nu mai lasa */
    const r2 = await ramburseazaPlataViva(baza as never, CFG, proaspata(p), true);
    assert.ok(r2.ok && r2.deja);
    assert.equal(apeluri.filter((a) => a.metoda === "DELETE").length, 1);
  });

  test("⚠ plata facuta in ALT cont Viva decat cel configurat acum: nu se trimite nimic", async () => {
    const p = await platita();
    const r = await ramburseazaPlataViva(baza as never, { ...CFG, merchant_id: "00000000-0000-4000-8000-000000000000" }, p, true);
    assert.equal(r.ok, false);
    assert.equal(apeluri.length, 0);
  });
});

describe("plata deschisa a unei comenzi anulate", () => {
  test("⚠ se inchide la Viva O SINGURA DATA", async () => {
    await seminte({ status: "cancelled" });
    const p = await plataPornita();
    peViva = (a) => (a.metoda === "DELETE" && a.cale === `/api/orders/${COD}` ? json({ Success: true, ErrorCode: 0 }) : json({}, 500));
    assert.deepEqual(await inchidePlataDeschisaViva(baza as never, CFG, p), { ok: true });
    assert.deepEqual(await inchidePlataDeschisaViva(baza as never, CFG, proaspata(p)), { ok: true });
    assert.equal(apeluri.length, 1);
    assert.ok(proaspata(p).anulare_ceruta_la);
  });
});
