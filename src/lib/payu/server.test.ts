import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { uitaTokenurilePayu } from "./client";
import { citesteConfigPayu } from "./config";
import {
  aplicaStareaPayu, confirmaVesteaLaPayu, inchidePlataDeschisaPayu, pornestePlataPayu, ramburseazaPlataPayu,
  verificaRambursarilePayu, MOTIV_PORNIRE_NEINCHEIATA, PREFIX_RAMBURSARE, type RandPlata,
} from "./server";
import type { ComandaPayu } from "./stari";

/*
 * ═══ REGULA DESPRE BANI A PAYU, CAP-COADA, PE O BAZA IN MEMORIE ═══
 *
 * Functiile ADEVARATE din `server.ts` (pornirea, starea, captura, anularea, rambursarile), cu baza de proba a
 * proiectului (scrierile chiar se intampla, filtrele chiar aleg randuri) si cu PayU inlocuit la nivel de `fetch`.
 * Se masoara STAREA de dupa: comanda, plata, notificarile catre comerciant, apelurile catre PayU.
 *
 * ⚠ Fara chei Supabase in mediu: `logError` si `consumaLimita` isi fac singure clientul si cad tacut (asa sunt
 * scrise), deci proba nu poate scrie nimic intr-o baza adevarata.
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000000c1";
const CFG_BRUT = { enabled: true, sandbox: true, pos_id: "300746", client_id: "", client_secret: "2ee86a66e5d97e3fadc400c9f19b065d", second_key: "b6ca15b0d1020e8094d9b5f8d163db54", title: "Card online (PayU)" };
const CFG = citesteConfigPayu(CFG_BRUT);

let baza: BazaInMemorie;
let operatii: Map<string, Rand>;
type ApelPayu = { metoda: string; cale: string; corp: unknown };
let apeluri: ApelPayu[];
let pePayu: (a: ApelPayu) => Response;
const fetchOriginal = globalThis.fetch;
const json = (corp: unknown, status = 200, antete: Record<string, string> = {}) =>
  new Response(JSON.stringify(corp), { status, headers: { "content-type": "application/json", ...antete } });

function bazaNoua(): BazaInMemorie {
  const b = new BazaInMemorie();
  operatii = new Map();
  b.tabel("businesses")
    .tabel("store_settings")
    .tabel("notifications", { implicite: (x) => ({ id: `n${x.numar()}`, created_at: x.clipa() }) })
    .tabel("orders")
    .tabel("payu_plati", {
      implicite: (x) => ({
        id: `00000000-0000-4000-8000-${String(x.numar()).padStart(12, "0")}`,
        stare: "creata", moneda: "RON", rambursat_bani: 0, istoric: [],
        payu_order_id: null, status_payu: null, adresa_plata: null, valabila_pana: null, motiv: null,
        ultima_notificare_la: null, interogata_la: null, captura_ceruta_la: null, anulare_ceruta_la: null,
        created_at: x.clipa(), updated_at: x.clipa(),
      }),
      unice: [
        { nume: "payu_plati_ext_unic", coloane: ["ext_order_id"] },
        { nume: "payu_plati_payu_order_idx", coloane: ["payu_order_id"] },
        { nume: "payu_plati_in_pregatire_idx", coloane: ["order_id"], unde: (r) => r.stare === "creata" },
      ],
      verifica: (r) => (["creata", "trimisa", "in_curs", "asteapta_confirmare", "platita", "anulata", "eroare"].includes(String(r.stare)) ? null : "payu_plati_stare_check"),
      /* Declansatorul `set_updated_at`: fiecare scriere muta `updated_at` (pe el sta lacatul optimist). */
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
  b.functie("marcheaza_operatie_anulata", (a) => {
    const r = operatii.get(String(a.p_cheie));
    if (!r || r.stare !== "reusit") return { gasit: false };
    r.stare = "anulat";
    return { gasit: true };
  });
  return b;
}

function seminte(comanda: Partial<Rand> = {}): void {
  baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" }).then(() => undefined);
  baza.from("store_settings").insert({ business_id: MAGAZIN, payu_config: CFG_BRUT }).then(() => undefined);
  baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "payu", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    payu_order_id: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

const comanda = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
const plati = () => baza.randuri("payu_plati") as unknown as RandPlata[];
const notificari = () => baza.randuri("notifications");
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));

/** O plata deja pornita, cum o lasa `pornestePlataPayu`. */
async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const { data } = await baza.from("payu_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", pos_id: "300746",
    ext_order_id: `0123-${String(plati().length + 1).padStart(8, "a")}`, suma_bani: 2413, stare: "trimisa", status_payu: "NEW",
    payu_order_id: `PAYU${plati().length + 1}`, adresa_plata: "https://merch-prod.snd.payu.com/pay/?orderId=x",
    valabila_pana: new Date(Date.now() + 20 * 3600_000).toISOString(), ...extra,
  }).select("*").single();
  return data as RandPlata;
}

const veste = (p: RandPlata, status: string, extra: Partial<ComandaPayu> = {}): ComandaPayu => ({
  orderId: p.payu_order_id!, extOrderId: p.ext_order_id, status, totalAmount: 2413, currencyCode: "RON", payMethodType: "CARD_TOKEN", ...extra,
});
const proaspata = (p: RandPlata) => plati().find((x) => x.id === p.id)!;

beforeEach(() => {
  baza = bazaNoua();
  apeluri = [];
  /*
   * Implicit, PayU nu are nicio rambursare (inainte de orice marcare se intreaba de ele); orice ALT apel e neasteptat.
   * O proba care isi pune raspunsul ei (`pePayu = ...`) raspunde ea si la intrebarea asta.
   */
  pePayu = (a) => {
    if (a.metoda === "GET" && a.cale.endsWith("/refunds")) return json({ refunds: [] });
    throw new Error(`apel PayU neasteptat: ${a.metoda} ${a.cale}`);
  };
  uitaTokenurilePayu();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.pathname === "/pl/standard/user/oauth/authorize") return json({ access_token: "tok", token_type: "bearer", expires_in: 43199 });
    const a: ApelPayu = { metoda: init?.method ?? "GET", cale: u.pathname, corp: init?.body ? JSON.parse(String(init.body)) : undefined };
    apeluri.push(a);
    return pePayu(a);
  }) as typeof fetch;
});
afterEach(async () => {
  await asteaptaFundalul();
  globalThis.fetch = fetchOriginal;
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii", () => {
  test("✅ scrie plata INAINTE de apel, trimite suma in bani, adresele cu id-ul platii, si intoarce pagina PayU", async () => {
    seminte();
    pePayu = (a) => {
      /* In clipa apelului, plata exista deja („creata”): un raspuns pierdut o lasa de gasit. */
      assert.equal(plati().length, 1);
      assert.equal(plati()[0].stare, "creata");
      return json({ status: { statusCode: "SUCCESS" }, redirectUri: "https://merch-prod.snd.payu.com/pay/?orderId=O1&token=t", orderId: "O1", extOrderId: (a.corp as Rand).extOrderId }, 302);
    };
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: "86.120.10.20" });
    assert.deepEqual(r, { ok: true, adresa: "https://merch-prod.snd.payu.com/pay/?orderId=O1&token=t" });
    const p = plati()[0];
    assert.equal(p.stare, "trimisa");
    assert.equal(p.payu_order_id, "O1");
    assert.equal(p.suma_bani, 2413);
    assert.equal(p.mediu, "test");
    const corp = apeluri[0].corp as Rand;
    assert.equal(apeluri[0].cale, "/api/v2_1/orders");
    assert.equal(corp.totalAmount, "2413");
    assert.equal(corp.currencyCode, "RON");
    assert.equal(corp.extOrderId, p.ext_order_id);
    assert.equal(corp.notifyUrl, `https://www.edinio.com/api/payu/notificare/${p.id}`);
    assert.equal(corp.continueUrl, `https://www.edinio.com/api/payu/intoarcere/${p.id}`);
    assert.equal(corp.customerIp, "86.120.10.20");
  });

  test("⚠⚠ DUBLUL CLIC: o plata inca deschisa la PayU se REFOLOSESTE (nicio a doua plata)", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => {
      assert.equal(a.metoda, "GET");
      return json({ orders: [{ orderId: p.payu_order_id, extOrderId: p.ext_order_id, status: "NEW", totalAmount: "2413", currencyCode: "RON" }] });
    };
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: p.adresa_plata });
    assert.equal(plati().length, 1);
    assert.ok(!apeluri.some((a) => a.metoda === "POST"), "s-a creat o a doua plata la PayU");
  });

  test("⚠ plata veche ANULATA la PayU nu se refoloseste: se porneste alta", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ orders: [{ orderId: p.payu_order_id, extOrderId: p.ext_order_id, status: "CANCELED", totalAmount: "2413", currencyCode: "RON" }] })
      : json({ status: { statusCode: "SUCCESS" }, redirectUri: "https://merch-prod.snd.payu.com/pay/?orderId=O2", orderId: "O2" }, 302);
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: "https://merch-prod.snd.payu.com/pay/?orderId=O2" });
    assert.equal(proaspata(p).stare, "anulata");
    assert.equal(plati().length, 2);
  });

  test("⚠ plata deja facuta (PayU spune COMPLETED la reincercare): comanda se marcheaza, clientul merge la confirmare", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => (a.cale.endsWith("/refunds")
      ? json({ refunds: [] })
      : json({ orders: [{ orderId: p.payu_order_id, extOrderId: p.ext_order_id, status: "COMPLETED", totalAmount: "2413", currencyCode: "RON" }] }));
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}` });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().payu_order_id, p.payu_order_id);
  });

  test("⚠ o plata „creata” de acum cateva secunde (dublul clic in zbor): nu se porneste a doua", async () => {
    seminte();
    await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null, created_at: new Date().toISOString() });
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 409);
    assert.equal(apeluri.length, 0);
  });

  // ─── Porniri deodata (08.12.2026, reteta de la ING WebPay) ──────────────────
  const MIN = 60_000;
  const SE_PREGATESTE = "Plata se pregateste. Reincearca in cateva secunde.";
  const porneste = () => pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
  const pagina = (id: string) => `https://merch-prod.snd.payu.com/pay/?orderId=${id}`;
  /* Crearea unei comenzi la PayU (POST), numarata: o a doua ar insemna doua pagini de plata pe aceeasi comanda. */
  const creata = (id: string) => json({ status: { statusCode: "SUCCESS" }, redirectUri: pagina(id), orderId: id }, 302);
  const creari = () => apeluri.filter((a) => a.metoda === "POST" && a.cale === "/api/v2_1/orders").length;
  const laPayu = (orderId: string, extOrderId: string, status: string) =>
    json({ orders: [{ orderId, extOrderId, status, totalAmount: "2413", currencyCode: "RON" }] });

  test("⚠⚠ porniri sosite IN ACEEASI CLIPA: una singura ajunge la PayU, celelalte cad pe indexul unic si se opresc", async () => {
    seminte();
    let numar = 0;
    pePayu = (a) => (a.metoda === "POST" ? creata(`O${++numar}`) : json({ refunds: [] }));
    const raspunsuri = await Promise.all([porneste(), porneste(), porneste()]);
    const reusite = raspunsuri.filter((r) => r.ok);
    assert.equal(reusite.length, 1, JSON.stringify(raspunsuri));
    assert.deepEqual(reusite[0], { ok: true, adresa: pagina("O1") });
    for (const r of raspunsuri) {
      if (r.ok) continue;
      assert.equal(r.status, 409);
      assert.equal(r.mesaj, SE_PREGATESTE);
    }
    /* O singura comanda la PayU si un singur rand: pornirile oprite n-au lasat nimic in urma. */
    assert.equal(creari(), 1);
    assert.equal(apeluri.length, 1);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "trimisa");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ o pornire care a terminat intre citirea si scrierea mea (cat am intrebat PayU de plata veche): recitirea de dupa scriere o vede si ma opresc", async () => {
    seminte();
    /*
     * ⚠ CEASUL. Intr-o baza adevarata randul scris acum e cel mai nou; baza de proba isi da insa singura clipele
     * (`clipa()`), mai vechi decat „acum”. Celelalte doua randuri primesc deci clipe de dinaintea ceasului ei: asa
     * ordinea e cea adevarata (al meu, cea strecurata, cea veche), iar recitirea e pusa la incercare cinstit (cu o
     * limita prea mica l-ar vedea numai pe al meu).
     */
    const ceasulBazei = Date.parse(baza.clipa());
    const inainteCu = (ms: number) => new Date(ceasulBazei - ms).toISOString();
    /* O plata veche pe aceeasi suma: pornirea o intreaba la PayU (refolosirea), afla ca e anulata si vrea una noua. */
    const veche = await plataPornita({ created_at: inainteCu(30 * MIN) });
    let pusa = false;
    pePayu = (a) => {
      if (a.cale.endsWith("/refunds")) return json({ refunds: [] });
      if (a.metoda === "POST") return creata("DUBLA");
      if (!pusa) {
        /* Cat astept eu raspunsul PayU, alta pornire a aceleiasi comenzi isi termina treaba: are pagina ei. */
        pusa = true;
        baza.from("payu_plati").insert({
          business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", pos_id: "300746",
          ext_order_id: "0123-strecurata", suma_bani: 2413, stare: "trimisa", status_payu: "NEW",
          payu_order_id: "STRECURATA", adresa_plata: pagina("STRECURATA"),
          valabila_pana: new Date(Date.now() + 20 * 3600_000).toISOString(), created_at: inainteCu(1000),
        }).then(() => undefined);
      }
      return laPayu(veche.payu_order_id!, veche.ext_order_id, "CANCELED");
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(creari(), 0, "a doua pagina de plata a ajuns la PayU");
    /* Randul meu e inchis ca nepornit, cu motivul lui; al celeilalte porniri e neatins. */
    const strecurata = plati().find((x) => x.payu_order_id === "STRECURATA")!;
    const alMeu = plati().find((x) => x.id !== veche.id && x.id !== strecurata.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^O altă pornire a plății acestei comenzi a ajuns prima la PayU/);
    assert.equal(strecurata.stare, "trimisa");
    assert.equal(proaspata(veche).stare, "anulata");
    assert.equal(plati().length, 3);
    /* Ordinea e cea dintr-o baza adevarata: randul meu e cel mai nou. */
    assert.ok(alMeu.created_at > strecurata.created_at);

    /* Clientul reia: pornirea urmatoare o vede, o intreaba si ii refoloseste pagina. Tot nicio comanda noua la PayU. */
    pePayu = (a) => {
      if (a.cale.endsWith("/refunds")) return json({ refunds: [] });
      if (a.metoda === "POST") return creata("DUBLA");
      return laPayu("STRECURATA", "0123-strecurata", "NEW");
    };
    assert.deepEqual(await porneste(), { ok: true, adresa: pagina("STRECURATA") });
    assert.equal(creari(), 0);
    assert.equal(plati().length, 3);
  });

  test("⚠ recitirea de dupa scriere cade (baza): pornirea se opreste inainte de PayU, iar randul ei se inchide", async () => {
    seminte();
    const veche = await plataPornita();
    let stricata = false;
    pePayu = (a) => {
      if (a.cale.endsWith("/refunds")) return json({ refunds: [] });
      if (a.metoda === "POST") return creata("DUBLA");
      /* Dupa raspunsul PayU despre plata veche, urmatoarea citire a platilor (recitirea) nu mai raspunde. */
      if (!stricata) { stricata = true; baza.cade("payu_plati", "select"); }
      return laPayu(veche.payu_order_id!, veche.ext_order_id, "CANCELED");
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 503, mesaj: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.equal(creari(), 0);
    const alMeu = plati().find((x) => x.id !== veche.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^Plata nu a putut fi pregătită \(baza de date nu a răspuns\)/);
  });

  test("⚠ un rand „creata” ramas de la o pornire MOARTA (mai vechi de un minut) se inchide si nu tine comanda fara plata", async () => {
    seminte();
    const moarta = await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    pePayu = (a) => (a.metoda === "POST" ? creata("O1") : json({ refunds: [] }));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina("O1") });
    assert.equal(proaspata(moarta).stare, "eroare");
    assert.equal(proaspata(moarta).motiv, MOTIV_PORNIRE_NEINCHEIATA);
    assert.deepEqual(plati().map((x) => x.stare).sort(), ["eroare", "trimisa"]);
    assert.equal(creari(), 1);
  });

  test("⚠ daca randul vechi „creata” nu se lasa inchis (baza cade, ori pornirea aceea tocmai a terminat), nu se merge mai departe peste el", async () => {
    seminte();
    await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    baza.cade("payu_plati", "update");
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(apeluri.length, 0);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "creata");
  });

  test("⚠⚠ pornirea „moarta” nu era moarta: isi termina treaba cat intreb eu PayU. Randul ei nu se mai lasa inchis, deci ma opresc (pagina ei exista)", async () => {
    seminte();
    /* O plata veche pe aceeasi suma (o intreb la PayU) si una „creata” de acum doua minute, care pare moarta. */
    const veche = await plataPornita();
    const lenesa = await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null, created_at: new Date(Date.now() - 2 * MIN).toISOString() });
    pePayu = (a) => {
      if (a.cale.endsWith("/refunds")) return json({ refunds: [] });
      if (a.metoda === "POST") return creata("DUBLA");
      /* Cat astept eu raspunsul PayU, pornirea „moarta” primeste raspunsul ei si isi scrie pagina. */
      baza.schimba("payu_plati", (x) => x.id === lenesa.id, { stare: "trimisa", status_payu: "NEW", payu_order_id: "LENESA", adresa_plata: pagina("LENESA") });
      return laPayu(veche.payu_order_id!, veche.ext_order_id, "CANCELED");
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: SE_PREGATESTE });
    assert.equal(creari(), 0);
    assert.equal(plati().length, 2);
    assert.equal(proaspata(lenesa).stare, "trimisa");
    assert.equal(proaspata(lenesa).payu_order_id, "LENESA");
  });

  test("refuzurile de dinainte de PayU: comanda platita, anulata, cu alta metoda, PayU neconfigurat", async () => {
    for (const [extra, status] of [
      [{ payment_status: "paid" }, 400], [{ status: "cancelled" }, 400], [{ payment_method: "cash_on_delivery" }, 400],
    ] as const) {
      baza = bazaNoua();
      seminte(extra);
      const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
      assert.equal(!r.ok && r.status, status, JSON.stringify(extra));
    }
    baza = bazaNoua();
    seminte();
    baza.schimba("store_settings", () => true, { payu_config: { ...CFG_BRUT, second_key: "" } });
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(!r.ok && r.status, 400);
    assert.equal(apeluri.length, 0);
  });

  test("⚠⚠ punctul in alta moneda: plata „eroare”, clientul primeste un mesaj fara diacritice, comerciantul afla", async () => {
    seminte();
    pePayu = () => json({ status: { statusCode: "ERROR_INCONSISTENT_CURRENCIES", statusDesc: "Order and pos currencies are inconsistent" } }, 400);
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, false);
    assert.ok(!r.ok && !/[ăâîșț]/i.test(r.mesaj), "mesajul pentru client are diacritice");
    assert.equal(plati()[0].stare, "eroare");
    const n = notificari();
    assert.equal(n.length, 1);
    assert.match(String(n[0].title), /nu e în lei/);
    assert.equal(n[0].user_id, PROPRIETAR);
  });

  test("⚠⚠ raspunsul PayU nu se poate scrie: clientul NU e trimis la plata (ar plati ceva ce nu mai putem lega)", async () => {
    seminte();
    pePayu = () => json({ status: { statusCode: "SUCCESS" }, redirectUri: "https://merch-prod.snd.payu.com/pay/?x", orderId: "O1" }, 302);
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r.ok, true);
    baza = bazaNoua();
    seminte();
    baza.cade("payu_plati", "update", "baza a cazut");
    const r2 = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(r2.ok, false);
    assert.equal(!r2.ok && r2.status, 503);
  });

  test("⚠ PayU nu raspunde (5xx): nu stim, deci plata nu e data clientului; mesaj de reincercare", async () => {
    seminte();
    pePayu = () => new Response("Service Unavailable", { status: 503 });
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.equal(!r.ok && r.status, 502);
    assert.equal(plati()[0].stare, "eroare");
    assert.equal(notificari().length, 0, "o pana trecatoare la PayU nu e treaba comerciantului");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("starea platii (notificarea, intoarcerea, cronul)", () => {
  test("✅ COMPLETED pe o comanda buna: platita si confirmata, cu orderId-ul PayU pe comanda; o singura data", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().payu_order_id, p.payu_order_id);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).status_payu, "COMPLETED");
    /* Aceeasi notificare repetata (PayU reia pana la 200): nimic nou. */
    const r2 = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "notificare");
    assert.equal(r2.fel === "aplicata" && r2.decizie, "deja_platita");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ o veste INTARZIATA (PENDING sosit dupa COMPLETED) nu da plata inapoi", async () => {
    seminte();
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "PENDING"), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "CANCELED"), "notificare");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).status_payu, "COMPLETED");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ PayU spune alta suma decat am cerut: comanda NU se marcheaza, comerciantul afla o data", async () => {
    seminte();
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED", { totalAmount: 2412 }), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED", { totalAmount: 2412 }), "notificare");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /altă sumă/);
  });

  test("⚠ o veste fara suma: se intreaba PayU (autoritatea), nu se striga „alta suma” la o plata buna", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => (a.cale.endsWith("/refunds")
      ? json({ refunds: [] })
      : json({ orders: [{ orderId: p.payu_order_id, extOrderId: p.ext_order_id, status: "COMPLETED", totalAmount: "2413", currencyCode: "RON" }] }));
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED", { totalAmount: null }), "notificare");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ COMANDA ANULATA intre timp: nu se marcheaza platita; comerciantul afla O SINGURA DATA, chiar daca vestea se repeta", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "cron");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /comandă anulată/);
  });

  test("⚠⚠ doua vesti DEODATA peste aceeasi citire (notificarea si intoarcerea): comerciantul afla o singura data", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    /* Amandoua pornesc de la ACELASI rand citit (vechi): lacatul pe `updated_at` le asaza una dupa alta. */
    await Promise.all([
      aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare"),
      aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "intoarcere"),
    ]);
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ PLATA DUBLA incasata: comanda nu se atinge, comerciantul afla, cu id-ul platii de rambursat", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payu_order_id: "PAYU-PRIMA" });
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.equal(comanda().payu_order_id, "PAYU-PRIMA");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /de două ori/);
    assert.match(String(notificari()[0].message), new RegExp(String(p.payu_order_id)));
    assert.equal(apeluri.length, 0, "banii s-au trimis inapoi fara om (ori s-a cerut ceva la PayU pentru o plata care nu marcheaza)");
  });

  test("⚠⚠ PLATA DUBLA doar autorizata: se ANULEAZA la PayU (banii doar sunt blocati), o singura data", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payu_order_id: "PAYU-PRIMA" });
    const p = await plataPornita();
    pePayu = (a) => { assert.equal(a.metoda, "DELETE"); return json({ orderId: p.payu_order_id, status: { statusCode: "SUCCESS" } }); };
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "WAITING_FOR_CONFIRMATION"), "notificare");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "WAITING_FOR_CONFIRMATION"), "cron");
    assert.equal(apeluri.filter((a) => a.metoda === "DELETE").length, 1);
    assert.ok(proaspata(p).anulare_ceruta_la);
    assert.equal(comanda().payu_order_id, "PAYU-PRIMA");
    assert.equal(notificari().length, 1);
  });

  test("✅ AUTORIZATA pe o comanda buna (auto-receive oprit): se captureaza; COMPLETED de dupa o marcheaza platita", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => {
      if (a.metoda === "GET" && a.cale === `/api/v2_1/orders/${p.payu_order_id}/refunds`) return json({ refunds: [] });
      assert.equal(a.metoda, "POST");
      assert.equal(a.cale, `/api/v2_1/orders/${p.payu_order_id}/captures`);
      return json({ status: { statusCode: "SUCCESS", statusDesc: "Status was updated" } });
    };
    const r = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "WAITING_FOR_CONFIRMATION"), "notificare");
    assert.equal(r.fel === "aplicata" && r.decizie, "captureaza");
    assert.ok(proaspata(p).captura_ceruta_la);
    assert.equal(comanda().payment_status, "unpaid", "autorizarea nu e inca bani");
    await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "notificare");
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(apeluri.map((a) => a.metoda), ["POST", "GET"], "o captura, apoi o singura citire a rambursarilor");
  });

  test("⚠ captura refuzata: comerciantul afla ca o are de facut in panoul PayU; plata ramane autorizata", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => json({ status: { statusCode: "ERROR_VALUE_INVALID", statusDesc: "Order status is not WAITING_FOR_CONFIRMATION" } }, 400);
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "WAITING_FOR_CONFIRMATION"), "notificare");
    assert.equal(proaspata(p).stare, "asteapta_confirmare");
    assert.equal(proaspata(p).captura_ceruta_la, null);
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /nu s-a putut confirma/);
  });

  test("⚠⚠ COMANDA EDITATA dupa pornirea platii: nici marcata, nici capturata; comerciantul afla", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "WAITING_FOR_CONFIRMATION"), "notificare");
    assert.equal(apeluri.length, 0, "s-a capturat o suma care nu mai e a comenzii");
    assert.equal(notificari().length, 1);
    /* Sumele ca in restul panoului: „24,13 lei”, „30 lei” (nu „30.00 lei”). */
    assert.match(String(notificari()[0].message), /24,13 lei pentru comanda #0123, dar totalul comenzii este acum 30 lei/);
  });

  test("⚠⚠ marcarea platii pica (baza cazuta): raspunsul cere reluarea; vestea repetata o duce la capat", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("orders", "update", "baza a cazut");
    const r = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(apeluri.length, 1, "prima incercare a intrebat de rambursari, apoi a picat la scrierea comenzii");
    /* Si la reluare, inainte de marcare se intreaba PayU de rambursari (vezi „o plata din care s-au intors bani”). */
    pePayu = (a) => (a.metoda === "GET" && a.cale === `/api/v2_1/orders/${p.payu_order_id}/refunds` ? json({ refunds: [] }) : json({}, 500));
    const r2 = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "cron");
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(apeluri.length, 2, "reluarea cere de la PayU doar rambursarile");
  });

  test("⚠ o veste despre ALTA plata PayU nu se aplica pe plata asta", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED", { orderId: "ALTA" }), "notificare");
    assert.equal(r.fel, "straina");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ raspunsul de la pornire pierdut (plata fara orderId): vestea cu extOrderId-ul nostru o leaga", async () => {
    seminte();
    const p = await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null });
    const r = await aplicaStareaPayu(baza as never, CFG, p, { ...veste(p, "COMPLETED"), orderId: "O-NOU" }, "notificare");
    assert.equal(r.fel, "aplicata");
    assert.equal(proaspata(p).payu_order_id, "O-NOU");
    assert.equal(comanda().payu_order_id, "O-NOU");
    /* Cu alt extOrderId, aceeasi veste ar fi fost straina. */
    const q = await plataPornita({ stare: "creata", payu_order_id: null, adresa_plata: null });
    const r2 = await aplicaStareaPayu(baza as never, CFG, q, { ...veste(q, "COMPLETED"), orderId: "O-X", extOrderId: "altceva" }, "notificare");
    assert.equal(r2.fel, "straina");
  });

  test("un status necunoscut nu misca nimic", async () => {
    seminte();
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "AUTHORIZED"), "notificare");
    assert.equal(proaspata(p).stare, "trimisa");
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ notificarea care ar misca bani se confirma la API-ul PayU", () => {
  /** Ce raspunde PayU la citirea platii. */
  const laPayu = (p: RandPlata, status: string, extra: Record<string, unknown> = {}) =>
    json({ orders: [{ orderId: p.payu_order_id, extOrderId: p.ext_order_id, status, totalAmount: "2413", currencyCode: "RON", ...extra }], status: { statusCode: "SUCCESS" } });

  test("✅ COMPLETED si PayU spune COMPLETED: se aplica plata CITITA de la PayU (statusul si suma ei)", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = (a) => (a.metoda === "GET" && a.cale === `/api/v2_1/orders/${p.payu_order_id}` ? laPayu(p, "COMPLETED") : json({}, 500));
    const c = await confirmaVesteaLaPayu(CFG, p, veste(p, "COMPLETED"));
    assert.equal(c.fel, "confirmata");
    assert.equal(c.fel === "confirmata" && c.comanda.totalAmount, 2413);
    assert.equal(apeluri.length, 1);
  });

  test("⚠⚠ vestea spune COMPLETED, PayU spune NEW: banii NU se misca (vestea se reia, cronul o prinde)", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => laPayu(p, "NEW");
    const c = await confirmaVesteaLaPayu(CFG, p, veste(p, "COMPLETED"));
    assert.equal(c.fel, "nu_inca");
    /* Si autorizarea (ar cere captura) trece prin aceeasi confirmare. */
    assert.equal((await confirmaVesteaLaPayu(CFG, p, veste(p, "WAITING_FOR_CONFIRMATION"))).fel, "nu_inca");
  });

  test("⚠⚠ PayU confirma COMPLETED pentru o plata cu ALT extOrderId (plata altui client): straina, nimic nu se misca", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => laPayu(p, "COMPLETED", { extOrderId: "9999-straina1" });
    const c = await confirmaVesteaLaPayu(CFG, p, veste(p, "COMPLETED"));
    assert.equal(c.fel, "straina");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ PayU nu are plata (404): straina; PayU nu raspunde (5xx): se reia, nu se trage nicio concluzie", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => json({ status: { statusCode: "DATA_NOT_FOUND" } }, 404);
    assert.equal((await confirmaVesteaLaPayu(CFG, p, veste(p, "COMPLETED"))).fel, "straina");
    pePayu = () => json({}, 502);
    assert.equal((await confirmaVesteaLaPayu(CFG, p, veste(p, "COMPLETED"))).fel, "reincearca");
  });

  test("o veste care nu misca bani (NEW, PENDING, CANCELED) nu cere nimic de la PayU", async () => {
    seminte();
    const p = await plataPornita();
    for (const s of ["NEW", "PENDING", "CANCELED"]) {
      assert.equal((await confirmaVesteaLaPayu(CFG, p, veste(p, s))).fel, "fara_bani", s);
    }
    assert.equal(apeluri.length, 0);
  });

  test("⚠ configurarea s-a schimbat de la plata asta (alt punct): nu se poate confirma, deci nu se misca nimic", async () => {
    seminte();
    const p = await plataPornita();
    const c = await confirmaVesteaLaPayu({ ...CFG, pos_id: "145227" }, p, veste(p, "COMPLETED"));
    assert.equal(c.fel, "reincearca");
    assert.equal(apeluri.length, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ banii care s-au intors", () => {
  const lista = (...r: Rand[]) => json({ refunds: r });
  const ramb = (id: string, amount: number, status: string, extRefundId = "") => ({ refundId: id, extRefundId, amount: String(amount), currencyCode: "RON", status });

  async function platitaPrinPlata(): Promise<RandPlata> {
    seminte({ payment_status: "paid", status: "shipped" });
    const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    baza.schimba("orders", (r) => r.id === COMANDA, { payu_order_id: p.payu_order_id });
    return p;
  }

  test("✅ rambursare INTEGRALA finalizata: plata comenzii devine „rambursata” (statusul comenzii ramane), o singura data", async () => {
    const p = await platitaPrinPlata();
    pePayu = () => lista(ramb("r1", 2413, "FINALIZED"));
    const r = await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    assert.deepEqual(r, { fel: "ok", rambursat: 2413, schimbat: true });
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(comanda().status, "shipped");
    assert.equal(notificari().length, 1);
    const r2 = await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(r2.fel === "ok" && r2.schimbat, false);
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ rambursare PARTIALA: se spune O DATA, nu la fiecare rulare a cronului (defectul celorlalti procesatori)", async () => {
    const p = await platitaPrinPlata();
    pePayu = () => lista(ramb("r1", 1000, "FINALIZED"));
    await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(comanda().payment_status, "paid", "o rambursare partiala nu face comanda rambursata");
    assert.equal(notificari().length, 1);
    /* Titlul e al regulii comune (`baniiSAuIntors`), scris fara diacritice. */
    assert.match(String(notificari()[0].title), /partiala/i);
    /* A doua rambursare partiala e o schimbare noua: se spune. */
    pePayu = () => lista(ramb("r1", 1000, "FINALIZED"), ramb("r2", 413, "FINALIZED"));
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(notificari().length, 2);
  });

  test("⚠ o rambursare PENDING nu se numara (banca o poate respinge)", async () => {
    const p = await platitaPrinPlata();
    pePayu = () => lista(ramb("r1", 2413, "PENDING"));
    const r = await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    assert.equal(r.fel === "ok" && r.rambursat, 0);
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ rambursarea din Edinio ANULATA de banca: comerciantul afla o data si butonul se elibereaza", async () => {
    const p = await platitaPrinPlata();
    operatii.set(`rambursare:payu:${COMANDA}`, { id: "op-x", stare: "reusit", referinta_externa: "r1" });
    pePayu = () => lista(ramb("r1", 2413, "CANCELED", `${PREFIX_RAMBURSARE}abc-1`));
    await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(operatii.get(`rambursare:payu:${COMANDA}`)?.stare, "anulat");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].title), /nu s-a făcut/);
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ rambursarea unei PLATI IN PLUS nu face comanda „rambursata”", async () => {
    seminte({ payment_status: "paid", status: "confirmed", payu_order_id: "PAYU-PRIMA" });
    const dubla = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    pePayu = () => lista(ramb("r9", 2413, "FINALIZED"));
    const r = await verificaRambursarilePayu(baza as never, CFG, dubla, "proba");
    assert.equal(r.fel === "ok" && r.schimbat, true);
    assert.equal(comanda().payment_status, "paid");
    assert.match(String(notificari()[0].title), /în plus/);
  });

  test("⚠ regula cade (baza): revendicarea se da inapoi, rularea urmatoare o reia", async () => {
    const p = await platitaPrinPlata();
    pePayu = () => lista(ramb("r1", 2413, "FINALIZED"));
    baza.cadeFunctia("aplica_tranzitia_comenzii");
    const r = await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).rambursat_bani, 0);
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠ PayU nu raspunde: „nu stim”, nu „nimic rambursat” (nimic nu se scrie)", async () => {
    const p = await platitaPrinPlata();
    pePayu = () => new Response("x", { status: 500 });
    const r = await verificaRambursarilePayu(baza as never, CFG, p, "proba");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).rambursat_bani, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ o plata din care s-au intors bani nu mai marcheaza SINGURA comanda platita", () => {
  /*
   * 05.12.2026, gasit la recitirea cronului Viva; la PayU e la fel. Regula banilor se reia la fiecare veste COMPLETED
   * (ca sa repare o marcare picata), iar plata PayU ramane COMPLETED si dupa rambursare (rambursarea e un obiect
   * separat). Deci o plata NELEGATA de comanda (comanda anulata, alt total, alta metoda), rambursata de comerciant,
   * marca mai tarziu comanda PLATITA, de cum comanda redevenea potrivita (reactivata, total readus).
   *
   * Ce stim noi (`rambursat_bani`) ajunge fara niciun apel. In rest, INAINTE DE ORICE MARCARE se intreaba PayU de
   * rambursari: si una inca IN CURS opreste marcarea (banii sunt pe drum spre client).
   *
   * ⚠ SI LA PRIMA VESTE. Prima veste poate veni tarziu (notificarea reluata de PayU dupa o pana a noastra, cronul dupa
   * notificari pierdute, clientul care redeschide adresa de intoarcere), iar comerciantul, care vede banii in panoul
   * PayU si comanda „neplatita” la el, a putut rambursa intre timp. Prima forma a reparatiei intreba doar la reluare.
   */
  const lista = (...r: Rand[]) => json({ refunds: r });
  const ramb = (id: string, amount: number, status: string) => ({ refundId: id, extRefundId: "", amount: String(amount), currencyCode: "RON", status });
  const doarRambursari = (...r: Rand[]) => (a: ApelPayu) => (a.metoda === "GET" && a.cale.endsWith("/refunds") ? lista(...r) : json({}, 500));
  const faraApeluri = (a: ApelPayu): Response => { throw new Error(`apel PayU neasteptat: ${a.metoda} ${a.cale}`); };

  test("⚠⚠ comanda ANULATA, platita, rambursata, apoi REACTIVATA: ramane neplatita", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.match(String(notificari()[0].title), /anulată/);
    pePayu = doarRambursari(ramb("r1", 2413, "FINALIZED"));
    await verificaRambursarilePayu(baza as never, CFG, proaspata(p), "proba");
    assert.equal(proaspata(p).rambursat_bani, 2413);
    baza.schimba("orders", (r) => r.id === COMANDA, { status: "pending" });
    /* Banii intorsi sunt stiuti: nu mai e nevoie de PayU ca sa nu marcam. */
    pePayu = faraApeluri;
    const a = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid", "comanda a fost marcata platita cu bani deja intorsi");
    assert.equal(comanda().payu_order_id, null);
    assert.equal(notificari().length, 2, "anulata + rambursata; nimic in plus");
  });

  test("⚠⚠ rambursarea inca IN CURS la PayU, total readus: se intreaba PayU inainte de marcare, comanda ramane neplatita", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.match(String(notificari()[0].title), /diferă/);
    baza.schimba("orders", (r) => r.id === COMANDA, { total: 24.13 });
    pePayu = doarRambursari(ramb("r1", 2413, "PENDING"));
    const a = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(apeluri.filter((x) => x.cale.endsWith("/refunds")).length, 1);
  });

  test("⚠⚠ intoarsa DOAR IN PARTE (finalizat): tot nu marcheaza", async () => {
    seminte();
    const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    pePayu = doarRambursari(ramb("r1", 500, "FINALIZED"));
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ la reluare PayU nu raspunde despre rambursari: nu se marcheaza acum, se reia", async () => {
    seminte();
    const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    pePayu = () => json({}, 502);
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "cron");
    assert.equal(a.fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("✅ reluarea fara nicio rambursare (ori cu una ANULATA de banca) duce marcarea la capat", async () => {
    for (const r of [[], [ramb("r1", 2413, "CANCELED")]]) {
      baza = bazaNoua();
      apeluri = [];
      seminte();
      const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
      pePayu = doarRambursari(...r);
      const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "cron");
      assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
      assert.equal(comanda().payment_status, "paid");
      assert.equal(comanda().payu_order_id, p.payu_order_id);
    }
  });

  test("✅ PRIMA veste COMPLETED, fara nicio rambursare la PayU: marcheaza, cu O SINGURA intrebare in plus", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = doarRambursari();
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(apeluri.map((x) => `${x.metoda} ${x.cale}`), [`GET /api/v2_1/orders/${p.payu_order_id}/refunds`]);
    /* Vestea repetata (PayU reia pana la 200) nu mai intreaba nimic: comanda e deja a platii asteia. */
    pePayu = faraApeluri;
    const a2 = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "notificare");
    assert.equal(a2.fel === "aplicata" && a2.decizie, "deja_platita");
  });

  test("⚠⚠ PRIMA veste COMPLETED sosita TARZIU, cu banii deja intorsi din panoul PayU (in curs ori finalizat): NU marcheaza", async () => {
    for (const [sursa, r] of [
      ["notificare", ramb("r1", 2413, "PENDING")], ["cron", ramb("r1", 2413, "FINALIZED")], ["intoarcere", ramb("r1", 100, "PENDING")],
    ] as const) {
      baza = bazaNoua();
      apeluri = [];
      seminte();
      const p = await plataPornita();
      pePayu = doarRambursari(r);
      const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), sursa);
      assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" }, sursa);
      assert.equal(proaspata(p).stare, "platita", "plata e incasata la PayU, asta se tine minte");
      assert.equal(comanda().payment_status, "unpaid", `comanda a fost marcata platita cu banii pe drum inapoi (${sursa})`);
      assert.equal(comanda().status, "pending");
      assert.equal(comanda().payu_order_id, null);
      assert.equal(notificari().length, 0, "comerciantul a intors el banii: n-are ce afla");
    }
  });

  test("⚠ PRIMA veste COMPLETED si PayU nu raspunde despre rambursari: nu se marcheaza acum; vestea repetata o duce la capat", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => json({}, 502);
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.equal(a.fel, "reincearca", "notificarea trebuie sa primeasca 503, ca PayU s-o repete");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    pePayu = doarRambursari();
    const a2 = await aplicaStareaPayu(baza as never, CFG, proaspata(p), veste(p, "COMPLETED"), "notificare");
    assert.deepEqual(a2, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita" });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 0);
  });

  test("⚠ lista rambursarilor cu alta forma decat cea asteptata: „nu stim”, deci nu se marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    pePayu = () => json({ orders: [{ orderId: p.payu_order_id, status: "COMPLETED" }] });
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.equal(a.fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ banii intorsi stiuti INAINTE de prima veste COMPLETED (vestea pierduta, rambursarea vazuta): nu marcheaza, nu cere rambursare", async () => {
    seminte();
    const p = await plataPornita({ rambursat_bani: 2413 });
    pePayu = faraApeluri;
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "cron");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi" });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 0);
  });

  test("✅ plata dubla ori comanda anulata, intoarsa DOAR IN PARTE: comerciantul tot afla (mai are de rambursat)", async () => {
    seminte({ payment_status: "paid", payu_order_id: "ALTA" });
    const p = await plataPornita({ rambursat_bani: 500 });
    await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.match(String(notificari()[0].title), /de două ori/);
  });

  test("✅ comanda incasata chiar prin plata asta, apoi rambursata: vestea repetata ramane „deja platita”, fara apeluri", async () => {
    seminte({ payment_status: "refunded" });
    const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED", rambursat_bani: 2413 });
    baza.schimba("orders", (r) => r.id === COMANDA, { payu_order_id: p.payu_order_id });
    pePayu = faraApeluri;
    const a = await aplicaStareaPayu(baza as never, CFG, p, veste(p, "COMPLETED"), "notificare");
    assert.deepEqual(a, { fel: "aplicata", stare: "platita", decizie: "deja_platita" });
    assert.equal(comanda().payment_status, "refunded");
  });
});

describe("⚠ plata noua dupa una intoarsa TOATA", () => {
  /* Poarta „o plata deja facuta nu se porneste a doua oara” oprea si clientul caruia comerciantul ii intorsese banii. */
  test("⚠⚠ plata incasata si intoarsa toata: clientul primeste o pagina noua", async () => {
    seminte();
    await plataPornita({ stare: "platita", status_payu: "COMPLETED", rambursat_bani: 2413 });
    pePayu = (a) => (a.metoda === "POST" && a.cale === "/api/v2_1/orders"
      ? json({ status: { statusCode: "SUCCESS" }, redirectUri: "https://merch-prod.snd.payu.com/pay/?orderId=O2&token=t", orderId: "O2", extOrderId: (a.corp as Rand).extOrderId }, 302)
      : json({}, 500));
    const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
    assert.deepEqual(r, { ok: true, adresa: "https://merch-prod.snd.payu.com/pay/?orderId=O2&token=t" });
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ plata incasata si intoarsa DOAR IN PARTE (ori deloc), ori doar autorizata, opreste in continuare a doua plata", async () => {
    for (const extra of [{ stare: "platita", rambursat_bani: 0 }, { stare: "platita", rambursat_bani: 500 }, { stare: "asteapta_confirmare", rambursat_bani: 0 }]) {
      baza = bazaNoua();
      apeluri = [];
      seminte();
      await plataPornita(extra as Partial<RandPlata>);
      const r = await pornestePlataPayu(baza as never, { orderId: COMANDA, businessId: MAGAZIN, ip: null });
      assert.deepEqual(r, { ok: true, adresa: `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}` }, JSON.stringify(extra));
      assert.equal(apeluri.length, 0, "s-a pornit o a doua plata");
      assert.equal(plati().length, 1);
    }
  });
});

describe("rambursarea pornita din panou", () => {
  async function platita(): Promise<RandPlata> {
    seminte({ payment_status: "paid", status: "delivered" });
    const p = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    baza.schimba("orders", (r) => r.id === COMANDA, { payu_order_id: p.payu_order_id });
    return p;
  }

  test("✅ trimite TOT ce n-a fost intors, cu extRefundId al nostru, sub registru; starea comenzii NU se scrie de aici", async () => {
    const p = await platita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [] })
      : json({ orderId: p.payu_order_id, refund: { refundId: "5000009987", extRefundId: (a.corp as { refund: Rand }).refund.extRefundId, amount: "2413", currencyCode: "RON", status: "PENDING" }, status: { statusCode: "SUCCESS" } });
    const r = await ramburseazaPlataPayu(baza as never, CFG, p, true);
    assert.equal(r.ok && r.sumaBani, 2413);
    const post = apeluri.find((a) => a.metoda === "POST")!;
    assert.equal(post.cale, `/api/v2_1/orders/${p.payu_order_id}/refunds`);
    const ramb = (post.corp as { refund: Rand }).refund;
    assert.equal(ramb.amount, "2413");
    assert.match(String(ramb.extRefundId), new RegExp(`^${PREFIX_RAMBURSARE}`));
    assert.equal(operatii.get(`rambursare:payu:${COMANDA}`)?.stare, "reusit");
    assert.equal(comanda().payment_status, "paid", "comanda trece pe rambursata abia la FINALIZED");
  });

  test("⚠ mesajul spune ce se intampla cu COMANDA: rambursata doar prin plata ei; o plata in plus n-o schimba", async () => {
    const p = await platita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [] })
      : json({ refund: { refundId: "7", amount: "2413", currencyCode: "RON", status: "PENDING" }, status: { statusCode: "SUCCESS" } });
    const aComenzii = await ramburseazaPlataPayu(baza as never, CFG, p, true);
    assert.match(aComenzii.ok ? String(aComenzii.mesaj) : "", /Comanda se marchează rambursată când PayU confirmă/);
    /* Plata in plus (prins la proba cu punctul de test, 05.12: toastul promitea „rambursată” si aici). */
    const dubla = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    const inPlus = await ramburseazaPlataPayu(baza as never, CFG, dubla, false);
    assert.match(inPlus.ok ? String(inPlus.mesaj) : "", /Starea comenzii nu se schimbă/);
    assert.doesNotMatch(inPlus.ok ? String(inPlus.mesaj) : "", /se marchează rambursată/);
    /* La fel cand rambursarea ei e deja in curs. */
    pePayu = () => json({ refunds: [{ refundId: "8", extRefundId: "", amount: "2413", currencyCode: "RON", status: "PENDING" }] });
    const deja = await ramburseazaPlataPayu(baza as never, CFG, proaspata(dubla), false);
    assert.match(deja.ok ? String(deja.mesaj) : "", /deja în curs la PayU\. Starea comenzii nu se schimbă/);
  });

  test("⚠⚠ al doilea clic: registrul opreste a doua rambursare", async () => {
    const p = await platita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [] })
      : json({ refund: { refundId: "1", amount: "2413", currencyCode: "RON", status: "PENDING" }, status: { statusCode: "SUCCESS" } });
    await ramburseazaPlataPayu(baza as never, CFG, p, true);
    const r = await ramburseazaPlataPayu(baza as never, CFG, proaspata(p), true);
    assert.equal(r.ok && r.deja, true);
    assert.equal(apeluri.filter((a) => a.metoda === "POST").length, 1);
  });

  test("⚠⚠ rambursare deja in curs la PayU (raspuns pierdut, sau facuta din panoul lor): nu se trimite nimic", async () => {
    const p = await platita();
    pePayu = () => json({ refunds: [{ refundId: "1", extRefundId: "", amount: "2413", currencyCode: "RON", status: "PENDING" }] });
    const r = await ramburseazaPlataPayu(baza as never, CFG, p, true);
    assert.equal(r.ok && r.deja, true);
    assert.ok(!apeluri.some((a) => a.metoda === "POST"));
  });

  test("⚠ o parte deja intoarsa din panoul PayU: se trimite doar restul", async () => {
    const p = await platita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [{ refundId: "1", amount: "1000", currencyCode: "RON", status: "FINALIZED" }, { refundId: "2", amount: "500", currencyCode: "RON", status: "CANCELED" }] })
      : json({ refund: { refundId: "3", amount: "1413", currencyCode: "RON", status: "PENDING" }, status: { statusCode: "SUCCESS" } });
    const r = await ramburseazaPlataPayu(baza as never, CFG, p, true);
    assert.equal(r.ok && r.sumaBani, 1413);
    assert.equal((apeluri.find((a) => a.metoda === "POST")!.corp as { refund: Rand }).refund.amount, "1413");
  });

  test("⚠ PayU refuza (fara fonduri): eroare spusa, registrul ramane liber pentru o noua incercare", async () => {
    const p = await platita();
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [] })
      : json({ status: { statusCode: "OPENPAYU_BUSINESS_ERROR", codeLiteral: "NO_BALANCE", statusDesc: "Lack of funds in account." } }, 400);
    const r = await ramburseazaPlataPayu(baza as never, CFG, p, true);
    assert.equal(r.ok, false);
    assert.equal(operatii.get(`rambursare:payu:${COMANDA}`)?.stare, "esuat");
  });

  test("⚠ plata facuta pe ALT punct de vanzare decat cel configurat acum: nu se trimite nimic", async () => {
    const p = await platita();
    const r = await ramburseazaPlataPayu(baza as never, { ...CFG, pos_id: "999999" }, p, true);
    assert.equal(r.ok, false);
    assert.equal(apeluri.length, 0);
  });

  test("⚠ plata IN PLUS are cheia ei de registru: nu blocheaza si nu e blocata de rambursarea comenzii", async () => {
    const p = await platita();
    const dubla = await plataPornita({ stare: "platita", status_payu: "COMPLETED" });
    pePayu = (a) => a.metoda === "GET"
      ? json({ refunds: [] })
      : json({ refund: { refundId: "x", amount: "2413", currencyCode: "RON", status: "PENDING" }, status: { statusCode: "SUCCESS" } });
    await ramburseazaPlataPayu(baza as never, CFG, p, true);
    const r = await ramburseazaPlataPayu(baza as never, CFG, dubla, false);
    assert.equal(r.ok && r.deja, false);
    assert.ok(operatii.has(`rambursare:payu:${COMANDA}:${dubla.id}`));
  });
});

describe("plata deschisa a unei comenzi anulate", () => {
  test("⚠ se anuleaza la PayU O SINGURA DATA", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    pePayu = (a) => { assert.equal(a.metoda, "DELETE"); return json({ status: { statusCode: "SUCCESS" } }); };
    assert.deepEqual(await inchidePlataDeschisaPayu(baza as never, CFG, p), { ok: true });
    assert.deepEqual(await inchidePlataDeschisaPayu(baza as never, CFG, proaspata(p)), { ok: true });
    assert.equal(apeluri.length, 1);
    assert.ok(proaspata(p).anulare_ceruta_la);
  });
});
