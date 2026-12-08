import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import { BazaInMemorie, type Rand } from "@/lib/probe/baza-in-memorie";
import { puneAccesulIngInBaza, puneTabeleleIngInBaza, refuzurileDinBaza } from "./baza-de-proba";
import { citesteConfigIngwebpay } from "./config";
import {
  MOTIV_NECUNOSCUTA_LA_ING, adresaIntoarcerii, adreseleConfirmarii, aplicaStareaIngwebpay, configPotrivita, inchidePlataDeschisaIngwebpay, intoarsaToata,
  intreabaSiAplicaIngwebpay, noteazaAccesulRefuzatIng, noteazaPrimireaIng, noteazaVerificareaNeprimitaIng, pornestePlataIngwebpay,
  refuzurileContuluiIng, sesiuneaAMurit, spuneCaIngNuRaspunde, verificaBaniiIntorsiIngwebpay, type RandPlata,
} from "./server";
import type { StareIng } from "./stari";

/*
 * ═══ REGULA DESPRE BANI A ING WEBPAY, CAP-COADA, PE O BAZA IN MEMORIE ═══
 *
 * Functiile ADEVARATE din `server.ts` (pornirea, starea, banii intorsi, intrebarea), cu baza de proba a proiectului
 * (scrierile chiar se intampla, filtrele chiar aleg randuri) si cu ING inlocuit la nivel de `fetch`. Se masoara
 * STAREA de dupa: comanda, plata, notificarile catre comerciant, apelurile catre ING.
 *
 * ⚠ Raspunsurile bancii au forma din ghidul ei (capitolul 3.6); nimic de aici nu a fost masurat pe mediul ING.
 * Datele de acces sunt nascocite.
 *
 * ⚠ Fara chei Supabase in mediu: `logError` si `consumaLimita` isi fac singure clientul si cad tacut (asa sunt
 * scrise), deci proba nu poate scrie nimic intr-o baza adevarata. Baza de proba NU are functia `consuma_limita`:
 * regula comuna a banilor intorsi spune deci „e prima oara” de fiecare data, iar ce opreste aici o veste repetata e
 * numai memoria platii (`intors_bani`, `semnal`).
 */
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_APP_URL = "https://www.edinio.com";

const MAGAZIN = "00000000-0000-4000-8000-0000000000b1";
const PROPRIETAR = "00000000-0000-4000-8000-0000000000a1";
const COMANDA = "00000000-0000-4000-8000-0000000000c1";
const PAROLA = "Parola-de-proba_1";
const CFG_BRUT = {
  enabled: true, sandbox: true, username: "MAGAZIN_API", password: PAROLA, numar_comanda: "ing", trimite_email: false,
  legatura_verificata: true, versiune_acces: "versiunea-1",
};
/* ⚠ Proaspata la fiecare proba (`beforeEach`): intrerupatorul datelor de acces marcheaza configurarea PE LOC. */
let CFG = citesteConfigIngwebpay(CFG_BRUT);
const ING_ID = "86faed41-d33b-4f10-b3bf-9c2a98ba4bd7";
const pagina = (id: string) => `https://securepay-uat.ing.ro/mpi_uat/merchants/teste_eod/payment_ro.html?mdOrder=${id}`;
const CONFIRMARE = `https://www.edinio.com/casa-lumen/confirm?orderId=${COMANDA}`;

let baza: BazaInMemorie;
type Apel = { adresa: string; serviciu: string; corp: URLSearchParams };
let apeluri: Apel[];
let peIng: (a: Apel) => Response;
const fetchOriginal = globalThis.fetch;
const json = (corp: unknown, status = 200) => new Response(JSON.stringify(corp), { status, headers: { "Content-Type": "application/json" } });
const neasteptat = (a: Apel): never => { throw new Error(`apel ING neasteptat: ${a.serviciu}`); };

/** ING raspunde la intrebarea despre stare, la amandoua serviciile, cu forma din ghid. */
const stareLaIng = (ingId: string, status: number, x: { depus?: number; numar?: string; suma?: number } = {}) => (a: Apel): Response => {
  if (a.serviciu === "getOrderStatusExtended.do") {
    return json({
      errorCode: "0", errorMessage: "Success", orderNumber: x.numar ?? "107370", orderStatus: status, actionCode: 0,
      actionCodeDescription: "Request processed successfully", amount: x.suma ?? 2413, currency: "946",
      attributes: [{ name: "mdOrder", value: ingId }],
    });
  }
  if (a.serviciu === "getOrderStatus.do") {
    return json({
      ErrorCode: "0", ErrorMessage: "Success", OrderStatus: status, OrderNumber: x.numar ?? "107370", Amount: x.suma ?? 2413,
      depositAmount: x.depus ?? (status === 2 ? 2413 : 0), currency: "946",
    });
  }
  return neasteptat(a);
};

/** Baza de proba: tabelele platilor ING si functiile de acces din migratie, copiate in memorie (`baza-de-proba.ts`). */
function bazaNoua(): BazaInMemorie {
  return puneAccesulIngInBaza(puneTabeleleIngInBaza(new BazaInMemorie()));
}

function seminte(comanda: Partial<Rand> = {}, cfg: Partial<Rand> = {}): void {
  baza.from("businesses").insert({ id: MAGAZIN, user_id: PROPRIETAR, slug: "casa-lumen", business_name: "Casa Lumen SRL", store_name: "Casa Lumen" }).then(() => undefined);
  baza.from("store_settings").insert({ business_id: MAGAZIN, ingwebpay_config: { ...CFG_BRUT, ...cfg } }).then(() => undefined);
  baza.from("orders").insert({
    id: COMANDA, business_id: MAGAZIN, order_number: "#0123", total: 24.13, status: "pending", payment_status: "unpaid",
    payment_method: "ingwebpay", customer_name: "Ana Pop", customer_email: "ana@example.com", customer_phone: "0722123456",
    ingwebpay_order_id: null, updated_at: null, ...comanda,
  }).then(() => undefined);
}

const comanda = () => baza.randuri("orders").find((r) => r.id === COMANDA)!;
/** Configurarea ING a magazinului, asa cum sta acum in baza. */
const cfgInBaza = () => citesteConfigIngwebpay(baza.randuri("store_settings").find((r) => r.business_id === MAGAZIN)?.ingwebpay_config ?? null);
const plati = () => baza.randuri("ingwebpay_plati") as unknown as RandPlata[];
const notificari = () => baza.randuri("notifications");
const titluri = () => notificari().map((n) => String(n.title));
const asteaptaFundalul = () => new Promise((r) => setTimeout(r, 30));
const idIng = (n: number) => `86faed41-d33b-4f10-b3bf-${String(n).padStart(12, "0")}`;

const peste = (ms: number) => new Date(Date.now() + ms).toISOString();
const MIN = 60_000;

/** O plata pornita acum doua minute, cum o lasa `pornestePlataIngwebpay`: pagina ING mai traieste opt minute. */
async function plataPornita(extra: Partial<RandPlata> = {}): Promise<RandPlata> {
  const ing = idIng(plati().length + 1);
  const { data, error } = await baza.from("ingwebpay_plati").insert({
    business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API",
    suma_bani: 2413, stare: "trimisa", status_ing: 0, ing_order_id: ing, adresa_plata: pagina(ing),
    created_at: peste(-2 * MIN), valabila_pana: peste(8 * MIN), ...extra,
  }).select("*").single();
  assert.equal(error, null);
  return data as RandPlata;
}

/** Ce spune ING despre o plata, deja citit (forma pe care o da `intreabaStareaLaIng`). */
const citita = (p: RandPlata, status: number, extra: Partial<StareIng> = {}): StareIng => ({
  status,
  orderNumber: p.numar_trimis ?? "107370",
  ecouOrderId: p.ing_order_id ?? "",
  sumaBani: 2413,
  moneda: "946",
  depusBani: status === 2 ? 2413 : status === 4 ? 0 : null,
  rambursatBani: null,
  actionCode: status === 6 ? -2007 : 0,
  actionCodeDescription: status === 6 ? "Decline. Payment time limit" : "Request processed successfully",
  ...extra,
});
const proaspata = (p: RandPlata) => plati().find((x) => x.id === p.id)!;
const aplica = (p: RandPlata, s: StareIng, sursa: "intoarcere" | "cron" | "pornire" | "panou" = "cron") =>
  aplicaStareaIngwebpay(baza as never, p, s, sursa);

beforeEach(() => {
  baza = bazaNoua();
  CFG = citesteConfigIngwebpay(CFG_BRUT);
  apeluri = [];
  peIng = neasteptat;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const a: Apel = { adresa: String(url), serviciu: u.pathname.split("/").pop() ?? "", corp: new URLSearchParams(String(init?.body ?? "")) };
    apeluri.push(a);
    return peIng(a);
  }) as typeof fetch;
});
afterEach(async () => {
  await asteaptaFundalul();
  globalThis.fetch = fetchOriginal;
  /* Parola nu ajunge nicaieri: nici pe plata (istoric, motiv), nici in ce i se spune comerciantului. */
  const scris = JSON.stringify([baza.randuri("ingwebpay_plati"), baza.randuri("notifications")]);
  assert.ok(!scris.includes(PAROLA), "parola a ajuns in baza");
  /* Fara linia lunga in ce citeste omul. */
  assert.ok(!scris.includes(String.fromCharCode(0x2014)), "linie lunga intr-un text scris in baza");
});

// ═══════════════════════════════════════════════════════════════════════════

describe("pornirea platii", () => {
  const porneste = () => pornestePlataIngwebpay(baza as never, { orderId: COMANDA, businessId: MAGAZIN });
  const inregistrata = (id = ING_ID) => (a: Apel): Response => (a.serviciu === "register.do" ? json({ orderId: id, formUrl: pagina(id) }) : neasteptat(a));

  test("✅ scrie plata INAINTE de apel, trimite suma in bani si adresa de intoarcere cu id-ul platii, si intoarce pagina ING", async () => {
    seminte();
    peIng = (a) => {
      /* In clipa apelului, plata exista deja („creata”): un raspuns pierdut o lasa de gasit. */
      assert.equal(plati().length, 1);
      assert.equal(plati()[0].stare, "creata");
      return inregistrata()(a);
    };
    const inainte = Date.now();
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    const p = plati()[0];
    assert.equal(p.stare, "trimisa");
    assert.equal(p.status_ing, 0);
    assert.equal(p.ing_order_id, ING_ID);
    assert.equal(p.adresa_plata, pagina(ING_ID));
    assert.equal(p.suma_bani, 2413);
    assert.equal(p.moneda, "RON");
    assert.equal(p.mediu, "test");
    assert.equal(p.utilizator, "MAGAZIN_API");
    assert.equal(p.numar_trimis, null, "numarul il da ING: nu trimitem unul");
    assert.equal(p.order_number, "#0123");
    /* Pagina ING tine zece minute. */
    const pana = Date.parse(p.valabila_pana!);
    assert.ok(pana >= inainte + 10 * 60_000 - 1000 && pana <= Date.now() + 10 * 60_000 + 1000);

    assert.equal(apeluri.length, 1);
    assert.equal(apeluri[0].adresa, "https://securepay-uat.ing.ro/mpi_uat/rest/register.do");
    const c = apeluri[0].corp;
    assert.equal(c.get("userName"), "MAGAZIN_API");
    assert.equal(c.get("password"), PAROLA);
    assert.equal(c.get("amount"), "2413");
    assert.equal(c.get("currency"), "946");
    assert.equal(c.get("returnUrl"), `https://www.edinio.com/api/ingwebpay/intoarcere/${p.id}`);
    assert.equal(c.get("description"), "Comanda 0123 - Casa Lumen");
    assert.equal(c.get("language"), "ro");
    assert.equal(c.get("orderBundle"), "{}");
    assert.equal(c.get("jsonParams"), '{"FORCE_3DS2":"true"}');
    assert.equal(c.get("orderNumber"), null);
    assert.equal(c.get("email"), null, "adresa clientului pleaca numai daca magazinul a cerut-o");
    assert.equal(notificari().length, 0);
  });

  test("magazinul da numarul: pleaca `orderNumber` al nostru (numarul comenzii + coada platii) si se tine minte", async () => {
    seminte({}, { numar_comanda: "magazin", trimite_email: true });
    peIng = inregistrata();
    const r = await porneste();
    assert.equal(r.ok, true);
    const p = plati()[0];
    const numar = apeluri[0].corp.get("orderNumber")!;
    assert.match(numar, /^0123P[0-9a-f]{8}$/);
    assert.equal(numar, `0123P${p.id.replace(/-/g, "").slice(0, 8)}`);
    assert.equal(p.numar_trimis, numar);
    assert.equal(apeluri[0].corp.get("email"), "ana@example.com");
  });

  test("mediul real: cererea pleaca la adresa de productie a bancii, iar plata se scrie „live”", async () => {
    seminte({}, { sandbox: false });
    peIng = (a) => json({ orderId: ING_ID, formUrl: `https://securepay.ing.ro/mpi/merchants/x/payment_ro.html?mdOrder=${ING_ID}` });
    const r = await porneste();
    assert.equal(r.ok, true);
    assert.equal(apeluri[0].adresa, "https://securepay.ing.ro/mpi/rest/register.do");
    assert.equal(plati()[0].mediu, "live");
  });

  test("⚠⚠ DUBLUL CLIC: o plata inca deschisa la ING, cu pagina vie, se REFOLOSESTE (nicio a doua plata)", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 0);
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: p.adresa_plata });
    assert.equal(plati().length, 1);
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do"], "o singura intrebare, nicio inregistrare noua");
    assert.equal(apeluri[0].corp.get("orderId"), p.ing_order_id);
  });

  test("⚠ clientul e in mijlocul verificarii 3-D Secure (5): tot aceeasi pagina", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 5);
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: p.adresa_plata });
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(plati().length, 1);
  });

  test("⚠ plata veche RESPINSA la ING nu se refoloseste: se porneste alta", async () => {
    seminte();
    const p = await plataPornita();
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : stareLaIng(p.ing_order_id!, 6)(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(plati().length, 2);
    assert.equal(comanda().status, "pending", "un card refuzat nu anuleaza comanda");
  });

  test("⚠ plata deja facuta (ING spune 2 la reincercare): comanda se marcheaza, clientul merge la confirmare", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 2);
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    assert.equal(plati().length, 1);
    assert.ok(!apeluri.some((a) => a.serviciu === "register.do"));
  });

  test("⚠⚠ banii sunt deja BLOCATI pe card (ING spune 1 la reincercare): clientul merge la confirmare, nu la o a doua plata", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 1);
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comanda().payment_status, "unpaid", "o pre-autorizare nu e o incasare");
    assert.equal(plati().length, 1);
    assert.ok(!apeluri.some((a) => a.serviciu === "register.do"), "s-a inregistrat a doua plata peste banii blocati");
  });

  test("⚠ ING nu raspunde la intrebarea despre plata deschisa: aceeasi pagina, nu inca o plata", async () => {
    seminte();
    const p = await plataPornita();
    peIng = () => new Response("<html>Service Unavailable</html>", { status: 503 });
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: p.adresa_plata });
    assert.equal(plati().length, 1);
    assert.equal(proaspata(p).stare, "trimisa");
  });

  test("⚠ ING nu mai stie de plata deschisa (codul 6): se porneste alta", async () => {
    seminte();
    const p = await plataPornita();
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : json({ errorCode: "6", errorMessage: "No such order" }));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(plati().length, 2);
    /* Pagina platii vechi mai traieste: pornirea nu o inchide (cronul o inchide dupa ce ii moare pagina). */
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).motiv, null);
  });

  test("⚠ ING nu mai stie de plata deschisa, iar pagina ei a murit: plata veche se inchide, apoi se porneste alta", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-17 * MIN), valabila_pana: peste(-7 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : json({ errorCode: "6", errorMessage: "No such order" }));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).motiv, MOTIV_NECUNOSCUTA_LA_ING);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ pagina ING a expirat: plata veche se INTREABA totusi; neplatita si moarta = „expirata”, apoi se porneste alta", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-17 * MIN), valabila_pana: peste(-7 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : stareLaIng(p.ing_order_id!, 0)(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do", "register.do"]);
    assert.equal(proaspata(p).stare, "expirata");
    assert.match(String(proaspata(p).motiv), /a expirat fără ca plata să fie făcută/);
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ PLATITA IN ULTIMUL MINUT, cu fereastra inchisa inainte de intoarcere: reincercarea o gaseste, nu porneste a doua plata", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-12 * MIN), valabila_pana: peste(-2 * MIN) });
    peIng = stareLaIng(p.ing_order_id!, 2);
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    assert.equal(plati().length, 1);
    assert.ok(!apeluri.some((a) => a.serviciu === "register.do"), "s-a pornit a doua plata peste una facuta");
  });

  test("⚠⚠ pagina a expirat si ING NU RASPUNDE despre plata veche: soarta ei e nestiuta, deci nu se porneste alta", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-12 * MIN), valabila_pana: peste(-2 * MIN) });
    for (const raspuns of [
      () => new Response("<html>Service Unavailable</html>", { status: 503 }),
      () => json({ errorCode: "7", errorMessage: "System error" }),
      () => json({ errorCode: "5", errorMessage: "Parametrul “OrderId” este eronat" }),
      () => json({ errorCode: "0", orderStatus: 2, amount: 2413, currency: "946", attributes: [{ name: "mdOrder", value: "86faed41-0000-4000-8000-00000000ffff" }] }),
    ]) {
      peIng = (a) => (a.serviciu === "register.do" ? neasteptat(a) : raspuns());
      const r = await porneste();
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.status, 503);
        assert.match(r.mesaj, /^[\x20-\x7E]+$/);
        assert.match(r.mesaj, /Nu am putut verifica o plata inceputa mai devreme/);
      }
    }
    assert.equal(plati().length, 1);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("o plata deschisa de peste o zi, despre care ING tot nu raspunde, nu mai opreste o plata noua", async () => {
    seminte();
    await plataPornita({ created_at: peste(-25 * 60 * MIN), valabila_pana: peste(-25 * 60 * MIN + 10 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : new Response("", { status: 503 }));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(plati().length, 2);
  });

  test("⚠⚠ verificare 3-D Secure in curs (5) pe o plata cu pagina pe sfarsite: clientul asteapta, nu primeste a doua plata", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-9 * MIN), valabila_pana: peste(1 * MIN) });
    peIng = stareLaIng(p.ing_order_id!, 5);
    const r = await porneste();
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 409);
      assert.match(r.mesaj, /in curs de verificare la banca/);
      assert.match(r.mesaj, /^[\x20-\x7E]+$/);
    }
    assert.equal(plati().length, 1);
    assert.equal(proaspata(p).stare, "in_curs");
    /* O verificare ramasa „in curs” de peste o jumatate de ora nu mai tine comanda pe loc. */
    baza.schimba("ingwebpay_plati", (x) => x.id === p.id, { created_at: peste(-40 * MIN), valabila_pana: peste(-30 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : stareLaIng(p.ing_order_id!, 5)(a));
    const r2 = await porneste();
    assert.deepEqual(r2, { ok: true, adresa: pagina(ING_ID) });
  });

  test("⚠ pagina care mai are sub doua minute nu se mai da clientului (nu ar apuca sa plateasca); neplatita, lasa loc alteia", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-8.5 * MIN), valabila_pana: peste(1.5 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : stareLaIng(p.ing_order_id!, 0)(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(plati().length, 2);
    assert.equal(proaspata(p).stare, "trimisa", "pagina veche nu e inca moarta de-a binelea: ramane pentru cron");
  });

  test("⚠ o plata deschisa pe ALTA suma (comanda editata) se intreaba, dar pagina ei nu se refoloseste; cu alt utilizator API ori alt mediu nu se poate intreba", async () => {
    seminte();
    const altaSuma = await plataPornita({ suma_bani: 3000 });
    await plataPornita({ utilizator: "ALT_UTILIZATOR" });
    await plataPornita({ mediu: "live" });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : stareLaIng(altaSuma.ing_order_id!, 0, { suma: 3000 })(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do", "register.do"]);
    assert.equal(apeluri[0].corp.get("orderId"), altaSuma.ing_order_id);
    assert.equal(apeluri[1].corp.get("amount"), "2413");
  });

  test("⚠⚠ mai multe plati deschise: se intreaba fiecare, iar una platita opreste plata noua chiar daca alta e inca neplatita", async () => {
    seminte();
    const veche = await plataPornita({ created_at: peste(-6 * MIN), valabila_pana: peste(4 * MIN) });
    const noua = await plataPornita({ created_at: peste(-1 * MIN), valabila_pana: peste(9 * MIN), suma_bani: 3000 });
    peIng = (a) => (a.corp.get("orderId") === veche.ing_order_id ? stareLaIng(veche.ing_order_id!, 2)(a) : stareLaIng(noua.ing_order_id!, 0, { suma: 3000 })(a));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: CONFIRMARE });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, veche.ing_order_id);
    assert.ok(!apeluri.some((a) => a.serviciu === "register.do"));
  });

  test("ING nu mai stie de o plata deschisa (codul 6): cu pagina moarta se inchide; se porneste alta", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-30 * MIN), valabila_pana: peste(-20 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? inregistrata()(a) : json({ errorCode: "6", errorMessage: "No such order" }));
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    assert.equal(proaspata(p).stare, "expirata");
    assert.match(String(proaspata(p).motiv), /nu mai cunoaște această plată/);
  });

  test("⚠ o plata „creata” de acum cateva secunde (dublul clic in zbor): nu se porneste a doua", async () => {
    seminte();
    await baza.from("ingwebpay_plati").insert({
      business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API", suma_bani: 2413,
      created_at: new Date().toISOString(),
    });
    const r = await porneste();
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 409);
    assert.equal(apeluri.length, 0);
    assert.equal(plati().length, 1);
  });

  test("⚠⚠ porniri sosite IN ACEEASI CLIPA: una singura ajunge la banca, celelalte cad pe indexul unic si se opresc", async () => {
    seminte();
    peIng = inregistrata();
    const raspunsuri = await Promise.all([porneste(), porneste(), porneste()]);
    const reusite = raspunsuri.filter((r) => r.ok);
    assert.equal(reusite.length, 1, JSON.stringify(raspunsuri));
    assert.deepEqual(reusite[0], { ok: true, adresa: pagina(ING_ID) });
    for (const r of raspunsuri) {
      if (r.ok) continue;
      assert.equal(r.status, 409);
      assert.equal(r.mesaj, "Plata se pregateste. Reincearca in cateva secunde.");
    }
    /* O singura inregistrare la banca si un singur rand: pornirile oprite n-au lasat nimic in urma. */
    assert.equal(apeluri.filter((a) => a.serviciu === "register.do").length, 1);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "trimisa");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ o pornire care a terminat intre citirea si scrierea mea (cat am asteptat banca): recitirea de dupa scriere o vede si ma opresc", async () => {
    seminte();
    /*
     * ⚠ CEASUL. Intr-o baza adevarata randul scris acum e cel mai nou; baza de proba isi da insa singura clipele
     * (`clipa()`), mai vechi decat „acum”. Celelalte doua randuri primesc deci clipe de dinaintea ceasului ei: asa
     * ordinea e cea adevarata (al meu, cea strecurata, cea veche), iar recitirea e pusa la incercare cinstit (cu o
     * limita prea mica l-ar vedea numai pe al meu).
     */
    const ceasulBazei = Date.parse(baza.clipa());
    const inainteCu = (ms: number) => new Date(ceasulBazei - ms).toISOString();
    /* O plata mai veche, pe alta suma: nu se refoloseste, deci pornirea intreaba banca despre ea, apoi vrea una noua. */
    const veche = await plataPornita({ suma_bani: 1999, created_at: inainteCu(30 * MIN) });
    const strecurata = idIng(77);
    let pusa = false;
    peIng = (a) => {
      if (a.serviciu === "register.do") return neasteptat(a);
      if (!pusa) {
        /* Cat astept eu raspunsul bancii, alta pornire a aceleiasi comenzi isi termina treaba: are pagina ei. */
        pusa = true;
        baza.from("ingwebpay_plati").insert({
          business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API", suma_bani: 2413,
          stare: "trimisa", status_ing: 0, ing_order_id: strecurata, adresa_plata: pagina(strecurata),
          created_at: inainteCu(1000), valabila_pana: peste(10 * MIN),
        }).then(() => undefined);
      }
      return stareLaIng(veche.ing_order_id!, 0, { suma: 1999 })(a);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: "Plata se pregateste. Reincearca in cateva secunde." });
    assert.equal(apeluri.filter((a) => a.serviciu === "register.do").length, 0, "a doua pagina de plata a ajuns la banca");
    /* Randul meu e inchis ca nepornit, cu motivul lui; al celeilalte porniri e neatins. */
    const alMeu = plati().find((x) => x.id !== veche.id && x.ing_order_id !== strecurata)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^O altă pornire a plății acestei comenzi a ajuns prima la bancă/);
    assert.equal(plati().find((x) => x.ing_order_id === strecurata)!.stare, "trimisa");
    assert.equal(plati().length, 3);
    /* Ordinea e cea dintr-o baza adevarata: randul meu e cel mai nou. */
    assert.ok(alMeu.created_at > plati().find((x) => x.ing_order_id === strecurata)!.created_at);

    /* Clientul reia: pornirea urmatoare o vede, o intreaba si ii refoloseste pagina. Tot nicio inregistrare noua. */
    peIng = (a) => (a.serviciu === "register.do" ? neasteptat(a) : stareLaIng(a.corp.get("orderId") ?? "", 0, { suma: a.corp.get("orderId") === strecurata ? 2413 : 1999 })(a));
    assert.deepEqual(await porneste(), { ok: true, adresa: pagina(strecurata) });
    assert.equal(apeluri.filter((a) => a.serviciu === "register.do").length, 0);
    assert.equal(plati().length, 3);
  });

  test("⚠ recitirea de dupa scriere cade (baza): pornirea se opreste inainte de banca, iar randul ei se inchide", async () => {
    seminte();
    const veche = await plataPornita({ suma_bani: 1999 });
    let stricata = false;
    peIng = (a) => {
      if (a.serviciu === "register.do") return neasteptat(a);
      /* Dupa raspunsul bancii despre plata veche, urmatoarea citire a platilor (recitirea) nu mai raspunde. */
      if (!stricata) { stricata = true; baza.cade("ingwebpay_plati", "select"); }
      return stareLaIng(veche.ing_order_id!, 0, { suma: 1999 })(a);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 503, mesaj: "Nu am putut pregati plata. Reincearca peste cateva momente." });
    assert.equal(apeluri.filter((a) => a.serviciu === "register.do").length, 0);
    const alMeu = plati().find((x) => x.id !== veche.id)!;
    assert.equal(alMeu.stare, "eroare");
    assert.match(String(alMeu.motiv), /^Plata nu a putut fi pregătită \(baza de date nu a răspuns\)/);
  });

  test("⚠ un rand „creata” ramas de la o pornire MOARTA (mai vechi de un minut) se inchide si nu tine comanda fara plata", async () => {
    seminte();
    const { data: moarta } = await baza.from("ingwebpay_plati").insert({
      business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API", suma_bani: 2413,
      created_at: peste(-2 * MIN),
    }).select("*").single();
    peIng = inregistrata();
    const r = await porneste();
    assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
    const veche = plati().find((x) => x.id === (moarta as RandPlata).id)!;
    assert.equal(veche.stare, "eroare");
    assert.equal(veche.motiv, "Răspunsul ING de la pornire nu a ajuns; clientul nu a primit pagina de plată.");
    assert.deepEqual(plati().map((x) => x.stare).sort(), ["eroare", "trimisa"]);
    assert.equal(apeluri.length, 1);
  });

  test("⚠ daca randul vechi „creata” nu se lasa inchis (baza cade, ori pornirea aceea tocmai a terminat), nu se merge mai departe peste el", async () => {
    seminte();
    await baza.from("ingwebpay_plati").insert({
      business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API", suma_bani: 2413,
      created_at: peste(-2 * MIN),
    });
    baza.cade("ingwebpay_plati", "update");
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: "Plata se pregateste. Reincearca in cateva secunde." });
    assert.equal(apeluri.length, 0);
    assert.equal(plati().length, 1);
    assert.equal(plati()[0].stare, "creata");
  });

  test("⚠⚠ pornirea „moarta” nu era moarta: isi termina treaba cat astept eu banca. Randul ei nu se mai lasa inchis, deci ma opresc (pagina ei exista)", async () => {
    seminte();
    const veche = await plataPornita({ suma_bani: 1999 });
    const { data: lenesa } = await baza.from("ingwebpay_plati").insert({
      business_id: MAGAZIN, order_id: COMANDA, order_number: "#0123", mediu: "test", utilizator: "MAGAZIN_API", suma_bani: 2413,
      created_at: peste(-2 * MIN),
    }).select("*").single();
    const aEi = idIng(55);
    peIng = (a) => {
      if (a.serviciu === "register.do") return neasteptat(a);
      /* Cat intreb eu banca despre plata veche, pornirea aceea primeste in sfarsit raspunsul si isi scrie pagina. */
      baza.schimba("ingwebpay_plati", (x) => x.id === (lenesa as RandPlata).id,
        { stare: "trimisa", status_ing: 0, ing_order_id: aEi, adresa_plata: pagina(aEi), valabila_pana: peste(10 * MIN) });
      return stareLaIng(veche.ing_order_id!, 0, { suma: 1999 })(a);
    };
    const r = await porneste();
    assert.deepEqual(r, { ok: false, status: 409, mesaj: "Plata se pregateste. Reincearca in cateva secunde." });
    assert.equal(apeluri.filter((a) => a.serviciu === "register.do").length, 0, "a doua pagina de plata a ajuns la banca");
    /* Niciun rand nou, iar al ei e neatins. */
    assert.equal(plati().length, 2);
    assert.equal(plati().find((x) => x.id === (lenesa as RandPlata).id)!.stare, "trimisa");
  });

  test("refuzurile de dinainte de ING: comanda lipsa, platita, anulata, cu alta metoda, ING neconfigurat, total zero", async () => {
    const cazuri: [Partial<Rand>, Partial<Rand>, number, RegExp][] = [
      [{ payment_status: "paid" }, {}, 400, /deja platita/],
      [{ payment_status: "refunded" }, {}, 400, /deja platita/],
      [{ status: "cancelled" }, {}, 400, /anulata/],
      [{ status: "refunded" }, {}, 400, /anulata/],
      [{ payment_method: "ramburs" }, {}, 400, /nu are aleasa plata prin ING WebPay/],
      [{}, { enabled: false }, 400, /nu este disponibila/],
      [{}, { username: "" }, 400, /nu este disponibila/],
      [{}, { password: "" }, 400, /nu este disponibila/],
      [{ total: 0 }, {}, 400, /nu poate fi platit online/],
      [{ total: "abc" }, {}, 400, /nu poate fi platit online/],
    ];
    for (const [c, cfg, status, mesaj] of cazuri) {
      baza = bazaNoua();
      seminte(c, cfg);
      const r = await porneste();
      assert.equal(r.ok, false, JSON.stringify(c));
      if (!r.ok) {
        assert.equal(r.status, status, JSON.stringify([c, cfg]));
        assert.match(r.mesaj, mesaj);
        assert.match(r.mesaj, /^[\x20-\x7E]+$/, "mesajul catre cumparator e fara diacritice");
      }
      assert.equal(plati().length, 0);
    }
    baza = bazaNoua();
    seminte({ id: "00000000-0000-4000-8000-0000000000c9" });
    const lipsa = await porneste();
    assert.equal(!lipsa.ok && lipsa.status, 404);
    assert.equal(apeluri.length, 0, "niciun apel la ING");
  });

  test("⚠⚠ parola ajunsa NEDECRIPTATA la server: plata nu se porneste si textul cifrat nu pleaca la banca", async () => {
    seminte({}, { password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    const r = await porneste();
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 503);
    assert.equal(apeluri.length, 0);
    assert.equal(plati().length, 0);
  });

  test("⚠⚠ ING refuza datele de acces la inregistrare: plata „eroare”, INTRERUPATORUL se pune, comerciantul afla o data", async () => {
    seminte();
    peIng = () => json({ errorCode: "5", errorMessage: "Access denied" });
    const r = await porneste();
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 502);
      assert.match(r.mesaj, /^[\x20-\x7E]+$/);
      assert.ok(!r.mesaj.includes("Access denied"), "raspunsul bancii nu ajunge la cumparator");
    }
    assert.equal(plati()[0].stare, "eroare");
    assert.match(String(plati()[0].motiv), /Access denied/);
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["register.do"]);

    const dupa = cfgInBaza();
    assert.ok(dupa.acces_refuzat_la, "refuzul e notat in configurare");
    assert.match(dupa.acces_refuzat_mesaj, /Access denied/);
    assert.equal(dupa.legatura_verificata, false);
    assert.equal(dupa.password, PAROLA, "parola salvata nu se atinge");
    assert.equal(dupa.versiune_acces, "versiunea-1");

    assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
    const veste = String(notificari()[0].message);
    assert.match(veste, /Un client a vrut să plătească comanda #0123 prin ING WebPay, dar banca a refuzat cererea făcută cu utilizatorul API și parola din configurare\./);
    assert.match(veste, /Access denied/);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "MAGAZIN_API"), 1, "refuzul se numara pe cont");
    assert.match(veste, /după trei refuzuri la rând ING blochează utilizatorul/);
    assert.match(veste, /Scrie utilizatorul API și parola corecte în Integrări > ING WebPay și salvează/);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
    assert.equal(notificari()[0].type, "plata");

    /* ⚠⚠ Urmatorul client: metoda nu mai e oferita, deci NIMIC nu mai pleaca la ING si comerciantul nu mai primeste a doua veste. */
    const r2 = await porneste();
    assert.equal(!r2.ok && r2.status, 400);
    assert.match(String(!r2.ok && r2.mesaj), /nu este disponibila la acest magazin/);
    assert.equal(apeluri.length, 1, "parola refuzata a plecat a doua oara");
    assert.equal(plati().length, 1);
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ un refuz NELAMURIT al inregistrarii (mesaj necunoscut ori lipsa) opreste si el: nu ne bizuim pe o lista de mesaje", async () => {
    for (const raspuns of [{ errorCode: "5", errorMessage: "" }, { errorCode: "5", errorMessage: "Invalid request" }, { errorCode: "9", errorMessage: "ceva nou" }, { errorCode: "4" }]) {
      baza = bazaNoua();
      apeluri = [];
      seminte();
      peIng = () => json(raspuns);
      const r = await porneste();
      assert.equal(!r.ok && r.status, 502, JSON.stringify(raspuns));
      assert.ok(cfgInBaza().acces_refuzat_la, `intrerupatorul lipseste dupa ${JSON.stringify(raspuns)}`);
      assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
      /* Vestea da raspunsul bancii si nu afirma ca parola e gresita. */
      assert.ok(!/parol[aă] (e |este )?gre[sș]it[aă]\b/i.test(String(notificari()[0].message).split("Ca să nu trimitem")[0]));
      const r2 = await porneste();
      assert.equal(!r2.ok && r2.status, 400);
      assert.equal(apeluri.length, 1, "dupa un refuz nelamurit nu mai pleaca nimic");
    }
  });

  test("un refuz despre DATELE PLATII (suma, limba, adresa de intoarcere) nu opreste nimic: nu e despre datele de acces", async () => {
    for (const mesaj of ["Parametrul “Suma” este eronat", "Parametrul “Language” este eronat", "Parametrul “returnUrl” nu este completat"]) {
      baza = bazaNoua();
      seminte();
      peIng = () => json({ errorCode: "5", errorMessage: mesaj });
      const r = await porneste();
      assert.equal(!r.ok && r.status, 502, mesaj);
      assert.equal(plati()[0].stare, "eroare");
      assert.equal(cfgInBaza().acces_refuzat_la, "", mesaj);
      assert.equal(notificari().length, 0, mesaj);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "MAGAZIN_API"), 0);
    }
  });

  test("⚠⚠ ING refuza datele de acces la intrebarea despre o plata deschisa: NICIO alta cerere (nici celelalte plati, nici inregistrarea)", async () => {
    seminte();
    /* Trei plati inca deschise ale comenzii: fara oprire, fiecare ar fi inca o parola gresita trimisa la banca. */
    const p1 = await plataPornita({ created_at: peste(-3 * MIN), valabila_pana: peste(7 * MIN) });
    await plataPornita({ created_at: peste(-5 * MIN), valabila_pana: peste(5 * MIN) });
    await plataPornita({ created_at: peste(-7 * MIN), valabila_pana: peste(3 * MIN) });
    peIng = () => json({ ErrorCode: "5", ErrorMessage: "Parametrul “password” este eronat" });
    const r = await porneste();
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 502);
      assert.match(r.mesaj, /^[\x20-\x7E]+$/);
    }
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do"], "dupa un refuz de acces nu se mai face nicio cerere");
    assert.equal(apeluri[0].corp.get("orderId"), p1.ing_order_id);
    assert.equal(plati().length, 3, "nu s-a pornit o plata noua");
    assert.ok(plati().every((x) => x.stare === "trimisa"), "nicio plata nu s-a inchis pe un refuz de acces");
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
    assert.match(String(notificari()[0].message), /Am vrut să aflăm de la ING WebPay starea plății comenzii #0123/);

    /* ⚠ Clientul nu e trimis nici pe pagina veche, desi mai traieste: o plata facuta acolo n-am mai putea-o confirma. */
    const r2 = await porneste();
    assert.equal(!r2.ok && r2.status, 400);
    assert.equal(apeluri.length, 1);
  });

  test("un cod 5 care NU e despre datele de acces (la o plata deschisa) nu pune intrerupatorul", async () => {
    seminte();
    await plataPornita({ created_at: peste(-12 * MIN), valabila_pana: peste(-2 * MIN) });
    peIng = (a) => (a.serviciu === "register.do" ? neasteptat(a) : json({ errorCode: "5", errorMessage: "Parametrul “OrderId” este eronat" }));
    const r = await porneste();
    assert.equal(!r.ok && r.status, 503);
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(notificari().length, 0);
  });

  test("⚠ utilizatorul API e pe alta moneda (codul 3): comerciantul afla ca ii trebuie cel pentru lei", async () => {
    seminte();
    peIng = () => json({ errorCode: "3", errorMessage: "Valuta gresita." });
    const r = await porneste();
    assert.equal(!r.ok && r.status, 502);
    assert.deepEqual(titluri(), ["ING WebPay: utilizatorul API nu e pentru lei"]);
  });

  test("⚠⚠ cine da numarul comenzii nu se potriveste cu ce are banca: comerciantul afla ce comutator sa schimbe", async () => {
    seminte();
    peIng = () => json({ errorCode: "4", errorMessage: "Parametrul “orderNumber” nu este completat" });
    await porneste();
    assert.deepEqual(titluri(), ["ING WebPay așteaptă numărul comenzii de la magazin"]);
    assert.match(String(notificari()[0].message), /la „Numărul comenzii pe pagina de plată”, alege „Îl dă magazinul”/);

    baza = bazaNoua();
    seminte({}, { numar_comanda: "magazin" });
    peIng = () => json({ errorCode: "5", errorMessage: "Parametrul “orderNumber” este eronat" });
    await porneste();
    assert.deepEqual(titluri(), ["ING WebPay nu primește numărul comenzii trimis de magazin"]);
    assert.match(String(notificari()[0].message), /la „Numărul comenzii pe pagina de plată”, alege „Îl dă ING”/);
  });

  test("un numar de comanda deja folosit la ING (codul 1) ori alte date respinse: plata „eroare”, fara alarma la comerciant", async () => {
    seminte({}, { numar_comanda: "magazin" });
    peIng = () => json({ errorCode: "1", errorMessage: "O comanda cu acelasi numar a fost deja procesata." });
    const r = await porneste();
    assert.equal(!r.ok && r.status, 502);
    assert.equal(plati()[0].stare, "eroare");
    assert.equal(notificari().length, 0);
    /* Clientul poate relua pe loc: plata noua are alta coada, deci alt numar. */
    peIng = inregistrata();
    const r2 = await porneste();
    assert.equal(r2.ok, true);
    assert.notEqual(plati()[1].numar_trimis, plati()[0].numar_trimis);
  });

  test("⚠⚠ raspunsul ING nu se poate scrie: clientul NU e trimis la plata (ar plati ceva ce nu mai putem intreba)", async () => {
    seminte();
    peIng = (a) => {
      baza.cade("ingwebpay_plati", "update", "baza a cazut");
      return inregistrata()(a);
    };
    const r = await porneste();
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 503);
    assert.equal(plati()[0].ing_order_id, null);
  });

  test("⚠ ING nu raspunde (5xx): nu stim, deci nicio pagina pentru client; fara alarma la comerciant", async () => {
    seminte();
    peIng = () => new Response("<html>Service Unavailable</html>", { status: 503 });
    const r = await porneste();
    assert.equal(!r.ok && r.status, 502);
    assert.equal(plati()[0].stare, "eroare");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ pagina de plata primita NU e a bancii: clientul nu e trimis acolo", async () => {
    seminte();
    peIng = () => json({ orderId: ING_ID, formUrl: `https://securepay-uat.ing.ro.exemplu.com/payment.html?mdOrder=${ING_ID}` });
    const r = await porneste();
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 502);
    assert.equal(plati()[0].stare, "eroare");
    assert.equal(plati()[0].adresa_plata, null);
    /* Plata EXISTA la banca: id-ul ei ramane pe rand (cu el o gaseste comerciantul in consola ING), alaturi de motiv. */
    assert.equal(plati()[0].ing_order_id, ING_ID);
    assert.ok(String(plati()[0].motiv ?? "").length > 0, "randul nu spune de ce a ramas plata fara pagina");
    assert.deepEqual((plati()[0].istoric as { fel: string }[]).map((x) => x.fel), ["fara_pagina"]);
  });

  test("baza nu raspunde la citire: 503, niciun apel la ING", async () => {
    seminte();
    baza.cade("orders", "select", "baza a cazut");
    const r = await porneste();
    assert.equal(!r.ok && r.status, 503);
    baza.cade("ingwebpay_plati", "select", "baza a cazut");
    const r2 = await porneste();
    assert.equal(!r2.ok && r2.status, 503);
    baza.cade("ingwebpay_plati", "insert", "baza a cazut");
    const r3 = await porneste();
    assert.equal(!r3.ok && r3.status, 503);
    assert.equal(apeluri.length, 0);
  });

  test("⚠⚠ adresa platformei nu e https (variabila de mediu gresita): 503, nimic scris, niciun apel; masina proprie trece numai in dezvoltare", async () => {
    seminte();
    const mediu = process.env as Record<string, string | undefined>;
    const adresaBuna = mediu.NEXT_PUBLIC_APP_URL;
    const felBun = mediu.NODE_ENV;
    try {
      /* Productie, previzualizare, probe: orice altceva decat https opreste pornirea, cu un text care nu vorbeste de total. */
      for (const fel of [undefined, "production", "test"]) {
        if (fel === undefined) delete mediu.NODE_ENV; else mediu.NODE_ENV = fel;
        for (const rea of ["http://www.edinio.com", "http://localhost:3010", "http://127.0.0.1:3010", "ftp://www.edinio.com", "www.edinio.com"]) {
          mediu.NEXT_PUBLIC_APP_URL = rea;
          const r = await porneste();
          assert.deepEqual([r.ok, !r.ok && r.status], [false, 503], `${fel} ${rea}`);
          assert.match(!r.ok ? r.mesaj : "", /nu poate fi pornita acum/, rea);
        }
      }
      assert.equal(plati().length, 0);
      assert.equal(apeluri.length, 0);

      /* In dezvoltare (`next dev`): alta gazda pe http ramane oprita, masina proprie trece. */
      mediu.NODE_ENV = "development";
      mediu.NEXT_PUBLIC_APP_URL = "http://www.edinio.com";
      const straina = await porneste();
      assert.deepEqual([straina.ok, !straina.ok && straina.status], [false, 503]);
      assert.equal(plati().length, 0);
      assert.equal(apeluri.length, 0);

      mediu.NEXT_PUBLIC_APP_URL = "http://localhost:3010";
      peIng = inregistrata();
      const locala = await porneste();
      assert.deepEqual(locala, { ok: true, adresa: pagina(ING_ID) });
      assert.equal(apeluri.length, 1);
      assert.equal(apeluri[0].corp.get("returnUrl"), `http://localhost:3010/api/ingwebpay/intoarcere/${plati()[0].id}`);
    } finally {
      mediu.NEXT_PUBLIC_APP_URL = adresaBuna;
      if (felBun === undefined) delete mediu.NODE_ENV; else mediu.NODE_ENV = felBun;
    }
  });

  describe("⚠ plata noua dupa una intoarsa TOATA", () => {
    test("⚠⚠ plata incasata si intoarsa toata: clientul primeste o pagina noua", async () => {
      seminte();
      await plataPornita({ stare: "platita", status_ing: 4, intors_bani: 2413 });
      peIng = inregistrata();
      const r = await porneste();
      assert.deepEqual(r, { ok: true, adresa: pagina(ING_ID) });
      assert.equal(plati().length, 2);
    });

    test("⚠⚠ plata incasata si intoarsa DOAR IN PARTE, cu suma NESTIUTA ori deloc, ori doar pre-autorizata, opreste a doua plata", async () => {
      for (const extra of [
        { stare: "platita", status_ing: 2, intors_bani: 0 },
        { stare: "platita", status_ing: 7, intors_bani: 1000 },
        { stare: "platita", status_ing: 4, intors_bani: null },
        { stare: "preautorizata", status_ing: 1 },
      ] as Partial<RandPlata>[]) {
        baza = bazaNoua();
        seminte();
        await plataPornita(extra);
        const r = await porneste();
        assert.deepEqual(r, { ok: true, adresa: CONFIRMARE }, JSON.stringify(extra));
        assert.equal(plati().length, 1);
      }
      assert.equal(apeluri.length, 0);
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("starea platii (intoarcerea clientului, cronul, butonul din panou)", () => {
  test("✅ autorizata (2) pe o comanda buna: platita si confirmata, cu id-ul ING pe comanda; o singura data", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2), "intoarcere");
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "marcheaza_platita", intors: 0, intorsSchimbat: false });
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().status, "confirmed");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    const dupa = proaspata(p);
    assert.equal(dupa.stare, "platita");
    assert.equal(dupa.status_ing, 2);
    assert.equal(dupa.depus_bani, 2413);
    assert.equal(dupa.numar_ing, "107370");
    assert.equal(dupa.action_code, 0);
    assert.equal(dupa.intors_bani, 0);
    /* Aceeasi stare citita din nou (cronul, clientul care reincarca pagina): nimic nou. */
    const r2 = await aplica(proaspata(p), citita(p, 2), "cron");
    assert.equal(r2.fel === "aplicata" && r2.decizie, "deja_platita");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ o citire INTARZIATA (0, 5 ori 6 sosite dupa 2) nu da plata inapoi", async () => {
    seminte();
    const p = await plataPornita();
    await aplica(p, citita(p, 2));
    for (const status of [0, 5, 6]) {
      const r = await aplica(proaspata(p), citita(p, status));
      assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "nimic", intors: 0, intorsSchimbat: false });
    }
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).status_ing, 2, "statusul brut urmeaza starea");
    assert.equal(proaspata(p).action_code, 0, "codul unei citiri intarziate nu se scrie");
    assert.equal(comanda().payment_status, "paid");
  });

  test("starile fara bani: 0 ramane deschisa, 5 e in curs, 6 e respinsa cu motivul bancii; comanda nu se atinge", async () => {
    seminte();
    const p = await plataPornita();
    assert.deepEqual(await aplica(p, citita(p, 0)), { fel: "aplicata", stare: "trimisa", decizie: "nimic", intors: 0, intorsSchimbat: false });
    assert.equal((await aplica(proaspata(p), citita(p, 5))).fel, "aplicata");
    assert.equal(proaspata(p).stare, "in_curs");
    /* Un „0” citit dupa „5” nu da starea inapoi. */
    await aplica(proaspata(p), citita(p, 0));
    assert.equal(proaspata(p).stare, "in_curs");
    await aplica(proaspata(p), citita(p, 6));
    const dupa = proaspata(p);
    assert.equal(dupa.stare, "respinsa");
    assert.equal(dupa.action_code, -2007);
    assert.equal(dupa.action_code_descriere, "Decline. Payment time limit");
    /* Respinsa e finala fata de starile deschise. */
    await aplica(proaspata(p), citita(p, 0));
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(comanda().status, "pending", "un card refuzat nu anuleaza comanda");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 0);
  });

  test("⚠ neplatita (0) dupa ce pagina de plata a murit: „expirata”, cu motivul scris; iar 2 de mai tarziu o face totusi platita", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-14 * MIN), valabila_pana: peste(-4 * MIN) });
    /* La patru minute dupa ora paginii inca nu o socotim moarta (marja de cinci). */
    assert.equal(sesiuneaAMurit(p), false);
    assert.deepEqual(await aplica(p, citita(p, 0)), { fel: "aplicata", stare: "trimisa", decizie: "nimic", intors: 0, intorsSchimbat: false });
    baza.schimba("ingwebpay_plati", (x) => x.id === p.id, { valabila_pana: peste(-6 * MIN) });
    assert.equal(sesiuneaAMurit(proaspata(p)), true);
    const r = await aplica(proaspata(p), citita(p, 0));
    assert.deepEqual(r, { fel: "aplicata", stare: "expirata", decizie: "nimic", intors: 0, intorsSchimbat: false });
    assert.match(String(proaspata(p).motiv), /a expirat fără ca plata să fie făcută/);
    assert.equal(comanda().status, "pending", "o plata expirata nu anuleaza comanda");
    /* Citita din nou: ramane expirata, fara intrari noi in istoric. */
    const lungime = (proaspata(p).istoric as unknown[]).length;
    await aplica(proaspata(p), citita(p, 0));
    await aplica(proaspata(p), citita(p, 5));
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal((proaspata(p).istoric as unknown[]).length, lungime);
    /* Durata paginii e din ghid, nu masurata: daca banca spune totusi ca banii au intrat, plata redevine platita. */
    const r2 = await aplica(proaspata(p), citita(p, 2));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 0);
  });

  test("⚠ motivul expirarii nu ramane pe o plata care iese din „expirata” (platita in ultimul minut, respinsa de banca)", async () => {
    seminte();
    const p = await plataPornita({ created_at: peste(-40 * MIN), valabila_pana: peste(-30 * MIN) });
    await aplica(p, citita(p, 0));
    assert.equal(proaspata(p).stare, "expirata");
    assert.match(String(proaspata(p).motiv), /a expirat/);
    /* O intrebare care afla tot „neplatita” nu atinge motivul. */
    await aplica(proaspata(p), citita(p, 0));
    assert.match(String(proaspata(p).motiv), /a expirat/);
    /* Banca spune mai tarziu ca banii au intrat: plata e platita si nu mai spune ca a expirat. */
    await aplica(proaspata(p), citita(p, 2));
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(proaspata(p).motiv, null);
    assert.equal(comanda().payment_status, "paid");

    /* La fel cand banca o respinge dupa expirare: motivul e de acum al bancii (`action_code_descriere`). */
    const q = await plataPornita({ created_at: peste(-40 * MIN), valabila_pana: peste(-30 * MIN) });
    await aplica(q, citita(q, 0));
    assert.match(String(proaspata(q).motiv), /a expirat/);
    await aplica(proaspata(q), citita(q, 6));
    assert.equal(proaspata(q).stare, "respinsa");
    assert.equal(proaspata(q).motiv, null);
    assert.equal(proaspata(q).action_code_descriere, "Decline. Payment time limit");
  });

  test("o plata fara ora de expirare scrisa: pagina se socoteste dupa clipa pornirii (zece minute plus marja)", () => {
    const acum = Date.parse("2026-12-06T12:00:00Z");
    assert.equal(sesiuneaAMurit({ valabila_pana: null, created_at: "2026-12-06T11:46:00Z" }, acum), false);
    assert.equal(sesiuneaAMurit({ valabila_pana: null, created_at: "2026-12-06T11:44:00Z" }, acum), true);
    assert.equal(sesiuneaAMurit({ valabila_pana: "2026-12-06T11:56:00Z", created_at: "2026-12-06T11:00:00Z" }, acum), false);
    assert.equal(sesiuneaAMurit({ valabila_pana: "2026-12-06T11:54:00Z", created_at: "2026-12-06T11:59:00Z" }, acum), true);
    assert.equal(sesiuneaAMurit({ valabila_pana: "nu e o data", created_at: "2026-12-06T11:00:00Z" }, acum), false, "o data necitibila nu inchide o plata");
  });

  test("istoricul tine SCHIMBARILE: o intrebare care afla acelasi lucru nu-l lungeste", async () => {
    seminte();
    const p = await plataPornita();
    for (let i = 0; i < 4; i++) await aplica(proaspata(p), citita(p, 0));
    assert.equal((proaspata(p).istoric as unknown[]).length, 0);
    await aplica(proaspata(p), citita(p, 5), "intoarcere");
    await aplica(proaspata(p), citita(p, 5));
    await aplica(proaspata(p), citita(p, 2));
    for (let i = 0; i < 4; i++) await aplica(proaspata(p), citita(p, 2));
    const istoric = proaspata(p).istoric as Rand[];
    assert.deepEqual(istoric.map((x) => [x.fel, x.status, x.stare]), [["intoarcere", 5, "in_curs"], ["cron", 2, "platita"]]);
    assert.equal(istoric[1].incasat, 2413);
  });

  test("⚠⚠ ING spune alta suma ori alta moneda decat am cerut: comanda NU se marcheaza, comerciantul afla o data", async () => {
    for (const extra of [{ sumaBani: 9999 }, { sumaBani: null }, { moneda: "978" }, { moneda: "" }] as Partial<StareIng>[]) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const r = await aplica(p, citita(p, 2, extra));
      assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza", JSON.stringify(extra));
      await aplica(proaspata(p), citita(p, 2, extra));
      await aplica(proaspata(p), citita(p, 2, extra));
      assert.equal(comanda().payment_status, "unpaid");
      assert.deepEqual(titluri(), ["ING WebPay raportează altă sumă pentru comanda #0123"]);
      assert.equal(proaspata(p).semnal, "suma_ing_diferita");
    }
  });

  test("⚠⚠ COMANDA ANULATA intre timp: nu se marcheaza platita; comerciantul afla O SINGURA DATA, oricate intrebari urmeaza", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2), "intoarcere");
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    for (let i = 0; i < 5; i++) await aplica(proaspata(p), citita(p, 2), "cron");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(comanda().status, "cancelled");
    assert.deepEqual(titluri(), ["Plată ING WebPay primită pentru o comandă anulată (#0123)"]);
    const mesaj = String(notificari()[0].message);
    assert.match(mesaj, /a încasat 24,13 lei pentru comanda #0123, care e anulată/);
    assert.match(mesaj, new RegExp(p.ing_order_id!), "comerciantul gaseste plata in consola dupa id");
    assert.match(mesaj, /numărul 107370 la ING/);
    assert.match(mesaj, /consola ING WebPay/);
  });

  test("⚠⚠ doua citiri DEODATA peste aceeasi plata (intoarcerea si cronul): comerciantul afla o singura data", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    const [a, b] = await Promise.all([aplica(p, citita(p, 2), "intoarcere"), aplica(p, citita(p, 2), "cron")]);
    assert.ok(a.fel === "aplicata" || a.fel === "reincearca");
    assert.ok(b.fel === "aplicata" || b.fel === "reincearca");
    assert.equal(notificari().length, 1);
    assert.equal(proaspata(p).stare, "platita");
  });

  test("⚠⚠ doua citiri DEODATA pe o comanda buna: comanda se marcheaza o data, fara nicio alarma", async () => {
    seminte();
    const p = await plataPornita();
    const r = await Promise.all([aplica(p, citita(p, 2), "intoarcere"), aplica(p, citita(p, 2), "cron"), aplica(p, citita(p, 2), "panou")]);
    const decizii = r.map((x) => (x.fel === "aplicata" ? x.decizie : x.fel)).sort();
    assert.ok(decizii.includes("marcheaza_platita") || decizii.includes("deja_platita"), decizii.join());
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ PLATA DUBLA incasata: comanda nu se atinge, comerciantul afla, cu id-ul platii de intors", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "ING-PRIMA-PLATA" });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(comanda().ingwebpay_order_id, "ING-PRIMA-PLATA");
    assert.deepEqual(titluri(), ["Comanda #0123 a fost plătită de două ori prin ING WebPay"]);
    assert.match(String(notificari()[0].message), new RegExp(p.ing_order_id!));
    assert.match(String(notificari()[0].message), /Reverse.*Refund/);
    await aplica(proaspata(p), citita(p, 2));
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ comanda MARCATA PLATITA DE MANA si plata ING aflata dupa: NU i se spune „platita de doua ori, intoarce plata”", async () => {
    /*
     * Drumul obisnuit cand banca tace: omul primeste „cauta plata in consola ING; daca e incasata, marcheaza comanda
     * platita”. O marcheaza. Apoi ING raspunde. Plata lui e singura plata a comenzii: vestea nu are voie sa-l trimita
     * s-o intoarca.
     */
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: null });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(proaspata(p).semnal, "platita_altfel");
    assert.equal(comanda().ingwebpay_order_id, null);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Plată ING WebPay primită pentru comanda #0123, deja marcată plătită"]);
    const mesaj = String(notificari()[0].message);
    assert.doesNotMatch(mesaj, /de două ori/);
    assert.match(mesaj, /Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut/);
    assert.match(mesaj, /Dacă clientul a plătit și altfel, plata ING WebPay e în plus/);
    assert.match(mesaj, new RegExp(p.ing_order_id!));
    await aplica(proaspata(p), citita(p, 2));
    assert.equal(notificari().length, 1, "acelasi motiv nu se spune de doua ori");
  });

  test("⚠ banii intorsi ai unei plati nelegate de o comanda marcata de mana: nu „plata in plus”, iar omul afla ca starea comenzii e a lui de schimbat", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: null });
    const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, semnal: "platita_altfel" });
    const r = await aplica(p, citita(p, 4));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi", intors: 2413, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "paid", "comanda nu e a platii asteia: nu se muta singura");
    assert.deepEqual(titluri(), ["Plata nelegată de comanda #0123 a fost întoarsă"]);
    assert.match(String(notificari()[0].message), /marcată plătită fără legătură cu plata aceasta/);
    assert.match(String(notificari()[0].message), /schimbă tu starea plății în „Rambursată”/);
    assert.doesNotMatch(String(notificari()[0].message), /în plus/);
  });

  test("pre-autorizare pe o comanda marcata platita de mana: omul afla ca o incaseaza ori o elibereaza", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: null });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 1));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(proaspata(p).semnal, "platita_altfel");
    assert.match(String(notificari()[0].message), /Dacă e plata comenzii, încaseaz-o .* cu „Complete”/);
    assert.match(String(notificari()[0].message), /Dacă e în plus, eliberează banii cu „Reverse”/);
  });

  test("✅ PRE-AUTORIZATA (1) pe o comanda buna: comanda nu se marcheaza, comerciantul afla o data ce are de facut; 2 de dupa o marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 1), "intoarcere");
    assert.deepEqual(r, { fel: "aplicata", stare: "preautorizata", decizie: "asteapta_incasarea", intors: 0, intorsSchimbat: false });
    await aplica(proaspata(p), citita(p, 1));
    await aplica(proaspata(p), citita(p, 1));
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata ING WebPay a comenzii #0123 e pre-autorizată: încaseaz-o din consola ING"]);
    assert.match(String(notificari()[0].message), /Complete/);
    assert.match(String(notificari()[0].message), /14 zile/);
    /* O citire intarziata (0) nu scoate plata din pre-autorizare. */
    await aplica(proaspata(p), citita(p, 0));
    assert.equal(proaspata(p).stare, "preautorizata");
    /* Comerciantul a incasat-o din consola: intrebarea urmatoare o gaseste autorizata. */
    const r2 = await aplica(proaspata(p), citita(p, 2));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 1);
  });

  test("⚠ pre-autorizarea ELIBERATA din consola (3): nimic incasat, comanda ramane neplatita, clientul poate plati din nou", async () => {
    seminte();
    const p = await plataPornita();
    await aplica(p, citita(p, 1));
    const r = await aplica(proaspata(p), citita(p, 3));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi", intors: 2413, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(intoarsaToata(proaspata(p)), true);
    assert.match(titluri()[1], /nelegată de comanda #0123 a fost întoarsă/);
    assert.match(String(notificari()[1].message), /Autorizarea plății .* a fost anulată/);
  });

  test("⚠ pre-autorizarea RESPINSA (6): plata iese din pre-autorizare", async () => {
    seminte();
    const p = await plataPornita();
    await aplica(p, citita(p, 1));
    await aplica(proaspata(p), citita(p, 6));
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠⚠ PLATA DUBLA doar pre-autorizata: comerciantul afla ca banii sunt doar blocati si ca ii elibereaza cu „Reverse”", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "ING-PRIMA-PLATA" });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 1));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.match(String(notificari()[0].message), /a blocat pe card/);
    assert.match(String(notificari()[0].message), /Eliberează banii/);
  });

  test("⚠⚠ COMANDA EDITATA dupa pornirea platii: nu se marcheaza; comerciantul afla, cu sumele ca in panou", async () => {
    seminte({ total: 30 });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].message), /24,13 lei pentru comanda #0123, dar totalul comenzii este acum 30 lei/);
  });

  test("⚠ metoda de plata schimbata intre timp, ori comanda stearsa: nu se marcheaza; se spune o data", async () => {
    seminte({ payment_method: "ramburs" });
    const p = await plataPornita();
    await aplica(p, citita(p, 2));
    await aplica(proaspata(p), citita(p, 2));
    assert.deepEqual(titluri(), ["Plată ING WebPay primită, dar comanda #0123 are altă metodă de plată"]);
    assert.equal(comanda().payment_status, "unpaid");

    baza = bazaNoua();
    seminte();
    const q = await plataPornita({ order_id: null });
    const r = await aplica(q, citita(q, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "semnaleaza");
    await aplica(proaspata(q), citita(q, 2));
    assert.deepEqual(titluri(), ["Plată ING WebPay primită pentru o comandă ștearsă (#0123)"]);
    assert.equal(comanda().payment_status, "unpaid", "o alta comanda a magazinului nu se atinge");
  });

  test("⚠⚠ autorizata (2), dar suma incasata NU s-a putut citi: nu se marcheaza pe nevazute; comerciantul afla o data", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2, { depusBani: null }));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "semnaleaza", intors: 0, intorsSchimbat: false });
    await aplica(proaspata(p), citita(p, 2, { depusBani: null }));
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata ING WebPay a comenzii #0123 trebuie verificată de tine"]);
    /* Cand banca spune si suma incasata, comanda se marcheaza singura. */
    const r2 = await aplica(proaspata(p), citita(p, 2));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ MOTIVUL SE SCHIMBA: anulata (spus), reactivata cu alt total (spus), total readus: plata se leaga singura", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplica(p, citita(p, 2));
    assert.equal(proaspata(p).semnal, "comanda_anulata");
    baza.schimba("orders", (r) => r.id === COMANDA, { status: "pending", total: 30 });
    await aplica(proaspata(p), citita(p, 2));
    await aplica(proaspata(p), citita(p, 2));
    assert.equal(proaspata(p).semnal, "suma_diferita");
    assert.equal(notificari().length, 2);
    baza.schimba("orders", (r) => r.id === COMANDA, { total: 24.13 });
    const r = await aplica(proaspata(p), citita(p, 2), "panou");
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    assert.equal(notificari().length, 2);
  });

  test("⚠⚠ marcarea platii pica (baza cazuta): raspunsul cere reluarea; intrebarea urmatoare o duce la capat", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("orders", "update", "baza a cazut");
    const r = await aplica(p, citita(p, 2), "intoarcere");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    const r2 = await aplica(proaspata(p), citita(p, 2), "cron");
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(notificari().length, 0);
  });

  test("⚠ baza cade la scrierea starii ori la citirea comenzii: se reia, nimic nu se marcheaza", async () => {
    seminte();
    const p = await plataPornita();
    baza.cade("ingwebpay_plati", "update", "baza a cazut");
    assert.equal((await aplica(p, citita(p, 2))).fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
    baza.cade("orders", "select", "baza a cazut");
    assert.equal((await aplica(proaspata(p), citita(p, 2))).fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal((await aplica(proaspata(p), citita(p, 2))).fel, "aplicata");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ un raspuns despre ALTA plata ING (alt id, alt numar de comanda) nu se aplica pe plata asta", async () => {
    seminte();
    const p = await plataPornita({ numar_trimis: "0123Pabcdef12" });
    for (const extra of [{ ecouOrderId: "86faed41-0000-4000-8000-00000000ffff" }, { orderNumber: "0124Pabcdef12" }] as Partial<StareIng>[]) {
      const r = await aplica(proaspata(p), citita(p, 2, extra));
      assert.equal(r.fel, "straina", JSON.stringify(extra));
    }
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
    /* Numarul dat de ING, odata aflat, trebuie sa ramana acelasi. */
    const q = await plataPornita();
    await aplica(q, citita(q, 0, { orderNumber: "107370" }));
    assert.equal(proaspata(q).numar_ing, "107370");
    const r = await aplica(proaspata(q), citita(q, 2, { orderNumber: "107371" }));
    assert.equal(r.fel, "straina");
    assert.equal(comanda().payment_status, "unpaid");
    /* Un raspuns fara ecou (ING nu l-a trimis) nu e „strain”. */
    const r2 = await aplica(proaspata(q), citita(q, 2, { ecouOrderId: "", orderNumber: "" }));
    assert.equal(r2.fel === "aplicata" && r2.decizie, "marcheaza_platita");
  });

  test("un status necunoscut nu misca nimic", async () => {
    seminte();
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 9));
    assert.deepEqual(r, { fel: "aplicata", stare: "trimisa", decizie: "nimic", intors: 0, intorsSchimbat: false });
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).status_ing, 0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ banii care s-au intors", () => {
  async function platitaPrinPlata(): Promise<RandPlata> {
    seminte({ payment_status: "paid", status: "shipped" });
    const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370" });
    baza.schimba("orders", (r) => r.id === COMANDA, { ingwebpay_order_id: p.ing_order_id });
    return p;
  }

  test("✅ rambursare INTEGRALA (4, nimic ramas incasat): plata comenzii devine „rambursata” (statusul comenzii ramane), o singura data", async () => {
    const p = await platitaPrinPlata();
    const r = await aplica(p, citita(p, 4));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 2413, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(comanda().status, "shipped");
    assert.equal(notificari().length, 1);
    assert.equal(proaspata(p).intors_bani, 2413);
    assert.equal(proaspata(p).status_ing, 4);
    assert.equal(proaspata(p).depus_bani, 0);
    for (let i = 0; i < 4; i++) {
      const r2 = await aplica(proaspata(p), citita(p, 4));
      assert.equal(r2.fel === "aplicata" && r2.intorsSchimbat, false);
    }
    assert.equal(notificari().length, 1);
  });

  test("✅ autorizarea ANULATA in aceeasi zi (3): toti banii se intorc, comanda devine „rambursata”", async () => {
    const p = await platitaPrinPlata();
    const r = await aplica(p, citita(p, 3));
    assert.equal(r.fel === "aplicata" && r.intors, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ rambursare PARTIALA: se spune O DATA, nu la fiecare rulare a cronului; a doua rambursare e o veste noua", async () => {
    for (const status of [2, 7, 4]) {
      baza = bazaNoua();
      const p = await platitaPrinPlata();
      const r = await aplica(p, citita(p, status, { depusBani: 1413 }));
      assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 1000, intorsSchimbat: true }, `status ${status}`);
      await aplica(proaspata(p), citita(p, status, { depusBani: 1413 }));
      await aplica(proaspata(p), citita(p, status, { depusBani: 1413 }));
      assert.equal(comanda().payment_status, "paid", "o rambursare partiala nu face comanda rambursata");
      assert.equal(notificari().length, 1);
      /* Titlul e al regulii comune (`baniiSAuIntors`), scris fara diacritice. */
      assert.match(titluri()[0], /partiala/i);
      /* Inca o rambursare partiala: se spune. */
      await aplica(proaspata(p), citita(p, status, { depusBani: 1000 }));
      assert.equal(notificari().length, 2);
      assert.equal(proaspata(p).intors_bani, 1413);
      /* Restul: toti banii intorsi, comanda devine rambursata. */
      await aplica(proaspata(p), citita(p, 4, { depusBani: 0 }));
      assert.equal(comanda().payment_status, "refunded");
      assert.equal(proaspata(p).intors_bani, 2413);
    }
  });

  test("⚠ suma intoarsa nu scade niciodata: o citire care spune mai putin (ori nimic) nu sterge ce stiam", async () => {
    const p = await platitaPrinPlata();
    await aplica(p, citita(p, 2, { depusBani: 1413 }));
    const r = await aplica(proaspata(p), citita(p, 2, { depusBani: 2413 }));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: 1000, intorsSchimbat: false });
    await aplica(proaspata(p), citita(p, 2, { depusBani: 2000 }));
    assert.equal(proaspata(p).intors_bani, 1000);
    /* „Nu stim cat” nu sterge o suma stiuta. */
    await aplica(proaspata(p), citita(p, 4, { depusBani: null }));
    assert.equal(proaspata(p).intors_bani, 1000);
    assert.equal(notificari().length, 1);
  });

  test("⚠⚠ rambursata, dar NU STIM CAT: comanda nu se atinge, comerciantul afla o data; suma aflata mai tarziu se aplica", async () => {
    const p = await platitaPrinPlata();
    const r = await aplica(p, citita(p, 4, { depusBani: null }));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "deja_platita", intors: null, intorsSchimbat: true });
    assert.equal(proaspata(p).intors_bani, null);
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Din plata ING WebPay a comenzii #0123 s-au întors bani"]);
    assert.match(String(notificari()[0].message), /nu am putut afla câți/);
    assert.match(String(notificari()[0].message), /schimbă tu starea plății/);
    await aplica(proaspata(p), citita(p, 4, { depusBani: null }));
    await aplica(proaspata(p), citita(p, 4, { depusBani: null }));
    assert.equal(notificari().length, 1);
    assert.equal(intoarsaToata(proaspata(p)), false, "„nu stim cat” nu e „toti”");
    /* Banca spune in sfarsit suma. */
    const r2 = await aplica(proaspata(p), citita(p, 4, { depusBani: 0 }));
    assert.equal(r2.fel === "aplicata" && r2.intors, 2413);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(notificari().length, 2);
  });

  test("⚠ un raspuns care se CONTRAZICE (rambursata, dar toti banii incasati; incasat peste suma) nu se ghiceste: „nu stim cat”", async () => {
    for (const extra of [{ depusBani: 2413 }, { depusBani: 5000 }, { depusBani: 1413, rambursatBani: 400 }] as Partial<StareIng>[]) {
      baza = bazaNoua();
      const p = await platitaPrinPlata();
      const r = await aplica(p, citita(p, 4, extra));
      assert.equal(r.fel === "aplicata" && r.intors, null, JSON.stringify(extra));
      assert.equal(comanda().payment_status, "paid");
    }
  });

  test("suma intoarsa spusa numai de lista de rambursari (fara suma incasata): se foloseste", async () => {
    const p = await platitaPrinPlata();
    const r = await aplica(p, citita(p, 7, { depusBani: null, rambursatBani: 500 }));
    assert.equal(r.fel === "aplicata" && r.intors, 500);
    assert.equal(comanda().payment_status, "paid");
    assert.match(titluri()[0], /partiala/i);
  });

  test("⚠⚠ banii intorsi ai unei PLATI IN PLUS nu fac comanda „rambursata”", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "ING-PRIMA-PLATA" });
    const dubla = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, semnal: "plata_dubla" });
    const r = await aplica(dubla, citita(dubla, 4));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi", intors: 2413, intorsSchimbat: true });
    assert.equal(comanda().payment_status, "paid");
    assert.deepEqual(titluri(), ["Plata în plus a comenzii #0123 a fost întoarsă"]);
    assert.match(String(notificari()[0].message), /a întors 24,13 lei/);
    assert.match(String(notificari()[0].message), /starea comenzii nu s-a schimbat/);
    await aplica(proaspata(dubla), citita(dubla, 4));
    assert.equal(notificari().length, 1);
  });

  test("⚠ plata in plus intoarsa DOAR IN PARTE: comerciantul afla cat s-a intors (mai are de intors restul)", async () => {
    seminte({ payment_status: "paid", status: "confirmed", ingwebpay_order_id: "ING-PRIMA-PLATA" });
    const dubla = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, semnal: "plata_dubla" });
    const r = await aplica(dubla, citita(dubla, 2, { depusBani: 1413 }));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "semnaleaza", intors: 1000, intorsSchimbat: true });
    assert.deepEqual(titluri(), ["Plata în plus a comenzii #0123 a fost întoarsă"]);
    assert.match(String(notificari()[0].message), /a întors 10 lei/);
  });

  test("⚠ regula cade (baza): cresterea se da inapoi, intrebarea urmatoare o reia", async () => {
    const p = await platitaPrinPlata();
    baza.cadeFunctia("aplica_tranzitia_comenzii");
    const r = await aplica(p, citita(p, 4));
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, 0);
    assert.equal(comanda().payment_status, "paid");
    const r2 = await aplica(proaspata(p), citita(p, 4));
    assert.equal(r2.fel === "aplicata" && r2.intorsSchimbat, true);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(notificari().length, 1);
  });

  test("⚠ comanda nu se poate citi cand aflam de banii intorsi: cresterea se da inapoi, nimic nu se pierde", async () => {
    const p = await platitaPrinPlata();
    baza.cade("orders", "select", "baza a cazut");
    const r = await aplica(p, citita(p, 4));
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).intors_bani, 0);
    await aplica(proaspata(p), citita(p, 4));
    assert.equal(comanda().payment_status, "refunded");
  });

  test("⚠⚠ doua citiri DEODATA care afla aceeasi rambursare: comerciantul afla o singura data", async () => {
    const p = await platitaPrinPlata();
    await Promise.all([aplica(p, citita(p, 4)), aplica(p, citita(p, 4)), aplica(p, citita(p, 4))]);
    assert.equal(comanda().payment_status, "refunded");
    assert.equal(notificari().length, 1);
    assert.equal(proaspata(p).intors_bani, 2413);
  });
});

describe("⚠⚠ o plata din care s-au intors bani nu mai marcheaza SINGURA comanda platita", () => {
  test("⚠⚠ comanda ANULATA, platita, rambursata, apoi REACTIVATA: ramane neplatita", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    await aplica(p, citita(p, 2), "intoarcere");
    assert.equal(notificari().length, 1, "plata pe o comanda anulata");
    /* Comerciantul intoarce banii din consola ING. */
    const r = await aplica(proaspata(p), citita(p, 4));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "bani_intorsi", intors: 2413, intorsSchimbat: true });
    assert.match(titluri()[1], /nelegată de comanda #0123 a fost întoarsă/);
    assert.match(String(notificari()[1].message), /comanda n-a fost marcată plătită/);
    /* Comanda e reactivata: redevine „potrivita” (aceeasi metoda, acelasi total). */
    baza.schimba("orders", (x) => x.id === COMANDA, { status: "pending" });
    for (const sursa of ["cron", "panou", "intoarcere"] as const) {
      const r2 = await aplica(proaspata(p), citita(p, 4), sursa);
      assert.equal(r2.fel === "aplicata" && r2.decizie, "bani_intorsi");
    }
    assert.equal(comanda().payment_status, "unpaid");
    assert.equal(comanda().ingwebpay_order_id, null);
    assert.equal(notificari().length, 2);
  });

  test("⚠⚠ intoarsa DOAR IN PARTE, ori cu suma NESTIUTA: tot nu marcheaza", async () => {
    for (const extra of [{ depusBani: 1413 }, { depusBani: null }] as Partial<StareIng>[]) {
      baza = bazaNoua();
      seminte({ status: "cancelled" });
      const p = await plataPornita();
      await aplica(p, citita(p, 2));
      await aplica(proaspata(p), citita(p, 4, extra));
      baza.schimba("orders", (x) => x.id === COMANDA, { status: "pending" });
      const r = await aplica(proaspata(p), citita(p, 4, extra));
      assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi", JSON.stringify(extra));
      assert.equal(comanda().payment_status, "unpaid");
    }
  });

  test("⚠⚠ PRIMA citire sosita TARZIU, cu banii deja intorsi din consola ING: NU marcheaza", async () => {
    for (const [status, extra] of [[4, {}], [3, {}], [2, { depusBani: 1413 }], [7, { depusBani: 2000 }], [4, { depusBani: null }]] as [number, Partial<StareIng>][]) {
      baza = bazaNoua();
      seminte();
      const p = await plataPornita();
      const r = await aplica(p, citita(p, status, extra), "cron");
      assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi", `status ${status} ${JSON.stringify(extra)}`);
      assert.equal(comanda().payment_status, "unpaid");
      assert.equal(comanda().ingwebpay_order_id, null);
      assert.equal(notificari().length, 1, "comerciantul afla ca plata a fost intoarsa");
    }
  });

  test("⚠ banii intorsi stiuti dinainte (plata nelegata, rambursarea vazuta): comanda redevenita buna nu se marcheaza", async () => {
    seminte();
    const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, intors_bani: 500 });
    /* Chiar daca citirea de acum spune ca toti banii sunt incasati, ce stiam ramane. */
    const r = await aplica(p, citita(p, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "bani_intorsi");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("✅ plata dubla ori comanda anulata, intoarsa DOAR IN PARTE: comerciantul tot afla (mai are de intors)", async () => {
    seminte({ status: "cancelled" });
    const p = await plataPornita();
    const r = await aplica(p, citita(p, 2, { depusBani: 1413 }));
    assert.deepEqual(r, { fel: "aplicata", stare: "platita", decizie: "semnaleaza", intors: 1000, intorsSchimbat: true });
    assert.equal(notificari().length, 2);
    assert.match(titluri()[0], /nelegată de comanda #0123 a fost întoarsă/);
    assert.match(titluri()[1], /comandă anulată/);
  });

  test("✅ comanda incasata chiar prin plata asta, apoi rambursata: citirile urmatoare raman „deja platita”", async () => {
    seminte();
    const p = await plataPornita();
    await aplica(p, citita(p, 2));
    await aplica(proaspata(p), citita(p, 4));
    assert.equal(comanda().payment_status, "refunded");
    const r = await aplica(proaspata(p), citita(p, 4));
    assert.equal(r.fel === "aplicata" && r.decizie, "deja_platita");
    assert.equal(notificari().length, 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("intrebarea la ING (singurul drum pe care aflam ceva)", () => {
  test("✅ intreaba serviciul simplu (starea, suma incasata), apoi pe cel extins (ecoul id-ului), si aplica raspunsul", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng(p.ing_order_id!, 2);
    const r = await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "intoarcere");
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do", "getOrderStatusExtended.do"]);
    for (const a of apeluri) {
      assert.match(a.adresa, /^https:\/\/securepay-uat\.ing\.ro\/mpi_uat\/rest\//);
      assert.equal(a.corp.get("orderId"), p.ing_order_id);
      assert.equal(a.corp.get("userName"), "MAGAZIN_API");
    }
    assert.equal(comanda().payment_status, "paid");
    assert.equal(proaspata(p).depus_bani, 2413);
  });

  test("⚠⚠ cele doua servicii se contrazic (unul spune autorizata, altul rambursata): nu stim, nimic nu se misca", async () => {
    seminte();
    const p = await plataPornita();
    peIng = (a) => (a.serviciu === "getOrderStatusExtended.do" ? stareLaIng(p.ing_order_id!, 2)(a) : stareLaIng(p.ing_order_id!, 4)(a));
    const r = await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
  });

  test("⚠ configurarea s-a schimbat de la plata asta (alt utilizator, alt mediu, parola nedecriptata): se sare, fara niciun apel", async () => {
    seminte();
    const p = await plataPornita();
    for (const cfg of [
      { ...CFG, username: "ALTUL" },
      { ...CFG, sandbox: false },
      { ...CFG, password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
      { ...CFG, password: "" },
    ]) {
      const r = await intreabaSiAplicaIngwebpay(baza as never, cfg, p, "cron");
      assert.equal(r.fel, "sarita");
    }
    const faraId = await plataPornita({ ing_order_id: null, stare: "creata" });
    assert.equal((await intreabaSiAplicaIngwebpay(baza as never, CFG, faraId, "cron")).fel, "sarita");
    assert.equal(apeluri.length, 0);
  });

  test("o plata facuta in mediul real se intreaba la adresa de productie", async () => {
    seminte();
    const p = await plataPornita({ mediu: "live" });
    peIng = stareLaIng(p.ing_order_id!, 0);
    const r = await intreabaSiAplicaIngwebpay(baza as never, { ...CFG, sandbox: false }, p, "cron");
    assert.equal(r.fel, "aplicata");
    assert.equal(apeluri[0].adresa, "https://securepay.ing.ro/mpi/rest/getOrderStatus.do");
  });

  test("⚠ ING refuza intrebarea, nu stie de plata ori nu raspunde: nimic nu se scrie si nu se trage nicio concluzie", async () => {
    seminte();
    const p = await plataPornita();
    peIng = () => json({ errorCode: "5", errorMessage: "Parametrul “OrderId” este eronat" });
    assert.deepEqual(await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron").then((r) => [r.fel, r.fel === "refuz" && r.deAcces]), ["refuz", false]);
    peIng = () => json({ errorCode: "6", errorMessage: "No such order" });
    assert.equal((await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron")).fel, "negasita");
    peIng = () => new Response("<html>Service Unavailable</html>", { status: 503 });
    assert.equal((await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron")).fel, "reincearca");
    peIng = () => { throw new Error("fara retea"); };
    assert.equal((await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron")).fel, "reincearca");
    const dupa = proaspata(p);
    assert.equal(dupa.stare, "trimisa");
    assert.equal(dupa.updated_at, p.updated_at, "randul nu a fost atins");
    assert.equal(cfgInBaza().acces_refuzat_la, "", "niciunul dintre raspunsurile astea nu e un refuz al datelor de acces");
    assert.equal(notificari().length, 0);
  });

  test("⚠⚠ ING refuza datele de acces la o intrebare: intrerupatorul se pune pe loc, iar urmatoarea intrebare NU mai pleaca", async () => {
    seminte();
    const p = await plataPornita();
    const alta = await plataPornita();
    peIng = () => json({ ErrorCode: "5", ErrorMessage: "Access denied" });
    const r = await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron");
    assert.deepEqual([r.fel, r.fel === "refuz" && r.deAcces], ["refuz", true]);
    assert.deepEqual(apeluri.map((a) => a.serviciu), ["getOrderStatus.do"], "o parola refuzata nu se trimite si la al doilea serviciu");
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).updated_at, p.updated_at, "randul platii nu a fost atins");

    /* ⚠ ACEEASI configurare in mana (cronul o tine pentru tot runul): e marcata pe loc, deci nu mai trece de poarta. */
    assert.ok(CFG.acces_refuzat_la);
    assert.equal(configPotrivita(CFG, alta), false);
    const r2 = await intreabaSiAplicaIngwebpay(baza as never, CFG, alta, "cron");
    assert.equal(r2.fel, "sarita");
    assert.match(String(r2.fel === "sarita" && r2.mesaj), /a refuzat datele de acces/);
    const paza = await verificaBaniiIntorsiIngwebpay(baza as never, CFG, alta, "cron");
    assert.equal(paza.fel, "sarita");
    assert.equal(apeluri.length, 1, "parola refuzata a plecat a doua oara");

    /* O configurare citita DIN NOU din baza (rularea urmatoare a cronului, intoarcerea altui client) e si ea oprita. */
    const recitita = cfgInBaza();
    assert.ok(recitita.acces_refuzat_la);
    assert.equal((await intreabaSiAplicaIngwebpay(baza as never, recitita, alta, "intoarcere")).fel, "sarita");
    assert.equal(apeluri.length, 1);

    assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
    assert.match(String(notificari()[0].message), /starea plății comenzii #0123/);
    assert.match(String(notificari()[0].message), /am oprit plățile prin ING WebPay și verificarea plăților începute/);
  });

  test("⚠⚠ ING raspunde despre ALTA plata decat cea intrebata: se reia, nimic nu se aplica", async () => {
    seminte();
    const p = await plataPornita();
    peIng = stareLaIng("86faed41-0000-4000-8000-00000000ffff", 2);
    const r = await intreabaSiAplicaIngwebpay(baza as never, CFG, p, "cron");
    assert.equal(r.fel, "reincearca");
    assert.equal(comanda().payment_status, "unpaid");
  });

  describe("paza banilor intorsi (`verificaBaniiIntorsiIngwebpay`)", () => {
    async function platita(): Promise<RandPlata> {
      seminte({ payment_status: "paid", status: "shipped" });
      const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370" });
      baza.schimba("orders", (r) => r.id === COMANDA, { ingwebpay_order_id: p.ing_order_id });
      return p;
    }

    test("✅ nimic intors: „ok”, fara schimbare; rambursata toata: comanda „rambursata”, o singura data", async () => {
      const p = await platita();
      peIng = stareLaIng(p.ing_order_id!, 2);
      assert.deepEqual(await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron"), { fel: "ok", intors: 0, schimbat: false });
      peIng = stareLaIng(p.ing_order_id!, 4);
      assert.deepEqual(await verificaBaniiIntorsiIngwebpay(baza as never, CFG, proaspata(p), "cron"), { fel: "ok", intors: 2413, schimbat: true });
      assert.equal(comanda().payment_status, "refunded");
      assert.deepEqual(await verificaBaniiIntorsiIngwebpay(baza as never, CFG, proaspata(p), "cron"), { fel: "ok", intors: 2413, schimbat: false });
      assert.equal(notificari().length, 1);
    });

    test("✅ rambursare partiala vazuta prin suma ramasa incasata (starea ramane 2)", async () => {
      const p = await platita();
      peIng = stareLaIng(p.ing_order_id!, 2, { depus: 1413 });
      assert.deepEqual(await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron"), { fel: "ok", intors: 1000, schimbat: true });
      assert.equal(comanda().payment_status, "paid");
      assert.equal(notificari().length, 1);
    });

    test("⚠ ING nu raspunde: „nu stim”, nu „nimic intors” (nimic nu se scrie)", async () => {
      const p = await platita();
      peIng = () => new Response("", { status: 500 });
      const r = await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron");
      assert.deepEqual([r.fel, r.fel === "reincearca" && [r.deAcces, r.tacere]], ["reincearca", [false, true]]);
      assert.equal(proaspata(p).intors_bani, 0);
      assert.equal(proaspata(p).updated_at, p.updated_at);
      /* „Nu stiu de plata asta” si „nu primesc datele de acces” sunt raspunsuri ale bancii, nu tacere. */
      peIng = () => json({ errorCode: "6", errorMessage: "No such order" });
      const negasita = await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron");
      assert.deepEqual([negasita.fel, negasita.fel === "reincearca" && [negasita.deAcces, negasita.tacere]], ["reincearca", [false, false]]);
      peIng = () => json({ errorCode: "5", errorMessage: "Access denied" });
      const acces = await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron");
      assert.deepEqual([acces.fel, acces.fel === "reincearca" && [acces.deAcces, acces.tacere]], ["reincearca", [true, false]]);
      assert.equal(comanda().payment_status, "paid");
      /* Refuzul de acces a pus intrerupatorul: paza nu mai intreaba pana nu scrie comerciantul datele din nou. */
      assert.ok(cfgInBaza().acces_refuzat_la);
      const inca = apeluri.length;
      assert.equal((await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron")).fel, "sarita");
      assert.equal(apeluri.length, inca);
    });

    test("⚠ magazin trecut pe alt utilizator API: plata veche nu se poate intreba, se sare", async () => {
      const p = await platita();
      const r = await verificaBaniiIntorsiIngwebpay(baza as never, { ...CFG, username: "ALTUL" }, p, "cron");
      assert.equal(r.fel, "sarita");
      assert.equal(apeluri.length, 0);
    });

    test("✅ o plata intrata a carei comanda a ramas nemarcata se leaga la intrebarea de paza", async () => {
      seminte();
      const p = await plataPornita({ stare: "platita", status_ing: 2, depus_bani: 2413, numar_ing: "107370" });
      peIng = stareLaIng(p.ing_order_id!, 2);
      const r = await verificaBaniiIntorsiIngwebpay(baza as never, CFG, p, "cron");
      assert.deepEqual(r, { fel: "ok", intors: 0, schimbat: false });
      assert.equal(comanda().payment_status, "paid");
      assert.equal(comanda().ingwebpay_order_id, p.ing_order_id);
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("ce mai face cronul", () => {
  test("inchiderea unei plati ramase deschise e conditionata pe starea citita: o plata intre timp platita nu se atinge", async () => {
    seminte();
    const p = await plataPornita();
    assert.equal(await inchidePlataDeschisaIngwebpay(baza as never, p, "expirata", "Pagina de plată a expirat fără ca plata să fie făcută."), true);
    assert.equal(proaspata(p).stare, "expirata");
    assert.match(String(proaspata(p).motiv), /a expirat/);
    const q = await plataPornita();
    await aplica(q, citita(q, 2));
    /* Cronul are in mana randul vechi („trimisa”); intre timp plata s-a platit. */
    assert.equal(await inchidePlataDeschisaIngwebpay(baza as never, q, "expirata", "x"), false);
    assert.equal(proaspata(q).stare, "platita");
    const uitata = await plataPornita({ stare: "creata", ing_order_id: null, adresa_plata: null });
    assert.equal(await inchidePlataDeschisaIngwebpay(baza as never, uitata, "eroare", "Răspunsul ING de la pornire nu a ajuns."), true);
    assert.equal(proaspata(uitata).stare, "eroare");
  });

  test("⚠ o plata expirata la noi, dar platita totusi la ING, redevine platita la intrebarea urmatoare", async () => {
    seminte();
    const p = await plataPornita();
    await inchidePlataDeschisaIngwebpay(baza as never, p, "expirata", "x");
    const r = await aplica(proaspata(p), citita(p, 2));
    assert.equal(r.fel === "aplicata" && r.decizie, "marcheaza_platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("comerciantul afla cand despre platile lui deschise nu am putut afla nimic de ore bune", async () => {
    seminte();
    await spuneCaIngNuRaspunde(baza as never, MAGAZIN, [], "ingwebpay-reconciliere");
    assert.equal(notificari().length, 0, "fara plati in asteptare nu se spune nimic");
    await spuneCaIngNuRaspunde(baza as never, MAGAZIN, ["#0123"], "ingwebpay-reconciliere");
    await spuneCaIngNuRaspunde(baza as never, MAGAZIN, ["#0123", "#0124", "#0124", "#0125", "#0126", "#0127", "#0128", "#0129"], "ingwebpay-reconciliere");
    assert.match(String(notificari()[0].message), /plata pornită pentru comanda #0123,/);
    assert.match(String(notificari()[0].message), /sunt refuzate ori s-au schimbat de atunci/);
    assert.match(String(notificari()[1].message), /plățile pornite pentru comenzile #0123, #0124, #0125, #0126, #0127 și încă 2,/);
    assert.equal(titluri()[0], "ING WebPay: plăți pe care nu le-am putut verifica");
    assert.equal(notificari()[0].user_id, PROPRIETAR);
  });
});

// ═══════════════════════════════════════════════════════════════════════════

describe("⚠⚠ intrerupatorul datelor de acces (o parola refuzata nu se trimite de doua ori)", () => {
  const refuz = "ING WebPay a refuzat întrebarea despre plată (cod 5 „Access denied”).";

  test("noteaza refuzul in configurare, pe versiunea ei, si marcheaza PE LOC configurarea din mana", async () => {
    seminte();
    const p = await plataPornita();
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    assert.ok(CFG.acces_refuzat_la);
    assert.equal(CFG.acces_refuzat_mesaj, refuz);
    assert.equal(CFG.legatura_verificata, false);
    const c = cfgInBaza();
    assert.ok(Number.isFinite(Date.parse(c.acces_refuzat_la)));
    assert.equal(c.acces_refuzat_mesaj, refuz);
    assert.equal(c.legatura_verificata, false);
    assert.deepEqual([c.enabled, c.sandbox, c.username, c.password, c.numar_comanda, c.versiune_acces], [true, true, "MAGAZIN_API", PAROLA, "ing", "versiunea-1"]);
    assert.equal(notificari().length, 1);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 1);
    assert.equal(await refuzurileContuluiIng(baza as never, MAGAZIN, { sandbox: true, username: "MAGAZIN_API" }), 1);
    assert.equal(await refuzurileContuluiIng(baza as never, MAGAZIN, { sandbox: false, username: "MAGAZIN_API" }), 0, "mediul real e alt cont");
    assert.equal(notificari()[0].business_id, MAGAZIN);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
  });

  test("⚠ o singura veste: al doilea refuz (alta cerere aflata in zbor in aceeasi clipa) nu ii mai scrie comerciantului", async () => {
    seminte();
    const p = await plataPornita();
    const altaCitire = citesteConfigIngwebpay(CFG_BRUT);
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay/start", deUnde: "pornire", plata: p });
    const prima = cfgInBaza().acces_refuzat_la;
    await new Promise((r) => setTimeout(r, 5));
    await noteazaAccesulRefuzatIng(baza as never, altaCitire, { businessId: MAGAZIN, raspuns: "alt raspuns", actiune: "ingwebpay/intoarcere", deUnde: "intrebare", plata: p });
    assert.equal(notificari().length, 1);
    assert.equal(cfgInBaza().acces_refuzat_la, prima, "clipa primului refuz ramane");
    assert.equal(cfgInBaza().acces_refuzat_mesaj, refuz);
    assert.ok(altaCitire.acces_refuzat_la, "si a doua configurare din mana e marcata");
    /* ⚠ Dar AMANDOUA se numara: fiecare a fost o cerere refuzata ajunsa la banca. */
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 2);
  });

  test("⚠⚠ un refuz sosit TARZIU, pentru date pe care comerciantul tocmai le-a inlocuit, nu opreste datele noi", async () => {
    seminte();
    const p = await plataPornita();
    /* Comerciantul a salvat intre timp alte date de acces: alta versiune. */
    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...CFG_BRUT, password: "Parola-noua_2", versiune_acces: "versiunea-2" } });
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    const c = cfgInBaza();
    assert.equal(c.acces_refuzat_la, "", "datele noi nu sunt oprite de refuzul celor vechi");
    assert.equal(c.legatura_verificata, true);
    assert.equal(c.password, "Parola-noua_2");
    assert.equal(notificari().length, 0, "nici veste: comerciantul a schimbat deja datele");
    assert.ok(CFG.acces_refuzat_la, "configurarea VECHE din mana ramane oprita");
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 1, "refuzul s-a intamplat la banca, deci se numara");
  });

  test("⚠⚠ acelasi magazin, ALT utilizator salvat intre timp: refuzul celui vechi nu il opreste pe cel nou", async () => {
    seminte();
    const p = await plataPornita();
    /* Aceeasi versiune (o baza veche, fara versiuni), dar alt utilizator: contul se compara si el. */
    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...CFG_BRUT, username: "ALT_UTILIZATOR" } });
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(notificari().length, 0);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 1);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "alt_utilizator"), 0);
  });

  test("⚠ aceeasi parola, alt MEDIU salvat intre timp: refuzul din test nu opreste datele reale", async () => {
    seminte();
    const p = await plataPornita();
    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: { ...CFG_BRUT, sandbox: false } });
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 1);
    assert.equal(refuzurileDinBaza(baza, MAGAZIN, "live", "magazin_api"), 0);
  });

  test("magazin deconectat intre timp (fara configurare): nimic de notat, nimic de spus", async () => {
    seminte();
    const p = await plataPornita();
    baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: null });
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    assert.equal(notificari().length, 0);
  });

  test("⚠ baza nu poate nota refuzul: configurarea din mana e totusi oprita, iar comerciantul afla oricum", async () => {
    seminte();
    const p = await plataPornita();
    baza.cadeFunctia("ingwebpay_noteaza_refuz", "baza a cazut");
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay-reconciliere", deUnde: "intrebare", plata: p });
    assert.ok(CFG.acces_refuzat_la, "macar cererile din rularea asta se opresc");
    assert.equal(cfgInBaza().acces_refuzat_la, "");
    assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
  });

  test("fara plata (butonul „Verifica legatura”): vestea se scrie pe magazin", async () => {
    seminte();
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay/panou", deUnde: "verificare" });
    assert.ok(cfgInBaza().acces_refuzat_la);
    assert.equal(notificari().length, 1);
    assert.match(String(notificari()[0].message), /^La verificarea legăturii, ING WebPay a refuzat cererea făcută cu utilizatorul API și parola din configurare\./);
    assert.equal(notificari()[0].user_id, PROPRIETAR);
  });

  describe("o parola SCRISA in formular si neprimita de ING (salvarea din panou)", () => {
    const scrisa = (peste: Record<string, unknown> = {}) => ({
      businessId: MAGAZIN, cont: { sandbox: true, username: "MAGAZIN_API" }, versiuneSalvata: "versiunea-1",
      dovedit: true, raspuns: refuz, actiune: "ingwebpay/salvare", ...peste,
    });

    test("⚠⚠ pentru ACELASI utilizator ca datele salvate: se opresc si datele salvate (doua in formular si una de la o plata ar fi trei)", async () => {
      seminte();
      const s1 = await noteazaVerificareaNeprimitaIng(baza as never, scrisa());
      assert.deepEqual(s1, { scris: true, refuzuri: 1, opritAcum: true });
      const c = cfgInBaza();
      assert.ok(c.acces_refuzat_la);
      assert.equal(c.password, PAROLA, "parola salvata ramane; numai nu se mai trimite");
      assert.deepEqual(titluri(), ["ING WebPay: plățile sunt oprite până scrii din nou datele de acces"]);
      assert.match(String(notificari()[0].message), /^La salvarea configurării, ING WebPay a refuzat parola scrisă în formular\. E pentru același utilizator API ca parola salvată/);
      assert.equal(notificari()[0].user_id, PROPRIETAR);

      /* A doua parola gresita: se numara, dar comerciantul nu mai primeste a doua veste. */
      const s2 = await noteazaVerificareaNeprimitaIng(baza as never, scrisa());
      assert.deepEqual(s2, { scris: true, refuzuri: 2, opritAcum: false });
      assert.equal(notificari().length, 1);
    });

    test("fara deosebire de litere mari: „magazin_api” e acelasi utilizator", async () => {
      seminte();
      const r = await noteazaVerificareaNeprimitaIng(baza as never, scrisa({ cont: { sandbox: true, username: "magazin_api" } }));
      assert.equal(r.opritAcum, true);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "MAGAZIN_API"), 1);
    });

    test("pentru ALT utilizator ori alt mediu: datele salvate nu se ating; se tine numai socoteala contului incercat", async () => {
      seminte();
      for (const cont of [{ sandbox: true, username: "ALT_UTILIZATOR" }, { sandbox: false, username: "MAGAZIN_API" }]) {
        const r = await noteazaVerificareaNeprimitaIng(baza as never, scrisa({ cont }));
        assert.deepEqual(r, { scris: true, refuzuri: 1, opritAcum: false });
      }
      assert.equal(cfgInBaza().acces_refuzat_la, "");
      assert.equal(notificari().length, 0);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "alt_utilizator"), 1);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "live", "magazin_api"), 1);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 0);
    });

    test("prima conectare (nimic salvat): socoteala se tine oricum, pe contul incercat", async () => {
      seminte();
      baza.schimba("store_settings", (r) => r.business_id === MAGAZIN, { ingwebpay_config: null });
      for (const asteptat of [1, 2, 3]) {
        const r = await noteazaVerificareaNeprimitaIng(baza as never, scrisa({ versiuneSalvata: "" }));
        assert.deepEqual(r, { scris: true, refuzuri: asteptat, opritAcum: false });
      }
      assert.equal(notificari().length, 0);
      assert.equal(await refuzurileContuluiIng(baza as never, MAGAZIN, { sandbox: true, username: "Magazin_API" }), 3);
    });

    test("⚠ fara niciun raspuns de la ING (`dovedit: false`): se numara, dar nu opreste nimic", async () => {
      seminte();
      const r = await noteazaVerificareaNeprimitaIng(baza as never, scrisa({ dovedit: false, raspuns: "ING WebPay nu a răspuns la timp." }));
      assert.deepEqual(r, { scris: true, refuzuri: 1, opritAcum: false });
      assert.equal(cfgInBaza().acces_refuzat_la, "");
      assert.equal(notificari().length, 0);
    });

    test("datele salvate au fost inlocuite intre timp (alta versiune): refuzul parolei scrise nu le opreste pe cele noi", async () => {
      seminte();
      const r = await noteazaVerificareaNeprimitaIng(baza as never, scrisa({ versiuneSalvata: "versiunea-0" }));
      assert.deepEqual(r, { scris: true, refuzuri: 1, opritAcum: false });
      assert.equal(cfgInBaza().acces_refuzat_la, "");
    });

    test("baza nu poate nota: se spune (`scris: false`), fara sa arunce", async () => {
      seminte();
      baza.cadeFunctia("ingwebpay_noteaza_refuz", "baza a cazut");
      assert.deepEqual(await noteazaVerificareaNeprimitaIng(baza as never, scrisa()), { scris: false, refuzuri: null, opritAcum: false });
    });
  });

  describe("ING a primit datele (`noteazaPrimireaIng`)", () => {
    const primire = (peste: Record<string, unknown> = {}) => ({
      businessId: MAGAZIN, cont: { sandbox: true, username: "MAGAZIN_API" }, versiune: "versiunea-1", actiune: "ingwebpay/verificare", ...peste,
    });

    test("socoteala contului se sterge; a altui cont ramane", async () => {
      seminte();
      await noteazaVerificareaNeprimitaIng(baza as never, { businessId: MAGAZIN, cont: { sandbox: true, username: "ALT_UTILIZATOR" }, versiuneSalvata: "versiunea-1", dovedit: true, raspuns: refuz, actiune: "x" });
      await noteazaVerificareaNeprimitaIng(baza as never, { businessId: MAGAZIN, cont: { sandbox: true, username: "MAGAZIN_API" }, versiuneSalvata: "versiunea-0", dovedit: true, raspuns: refuz, actiune: "x" });
      await noteazaPrimireaIng(baza as never, primire());
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "magazin_api"), 0);
      assert.equal(refuzurileDinBaza(baza, MAGAZIN, "test", "alt_utilizator"), 1);
    });

    test("legatura se bifeaza verificata pe datele salvate ale aceluiasi cont, cu aceeasi versiune", async () => {
      seminte({}, { legatura_verificata: false });
      await noteazaPrimireaIng(baza as never, primire());
      assert.equal(cfgInBaza().legatura_verificata, true);
    });

    test("⚠⚠ NU ridica intrerupatorul: pe acela il ridica numai salvarea unei parole primite de ING", async () => {
      seminte({}, { acces_refuzat_la: "2026-12-06T10:00:00.000Z", acces_refuzat_mesaj: "Access denied", legatura_verificata: false });
      await noteazaPrimireaIng(baza as never, primire());
      const c = cfgInBaza();
      assert.equal(c.acces_refuzat_la, "2026-12-06T10:00:00.000Z");
      assert.equal(c.legatura_verificata, false);
    });

    test("alta versiune ori alt cont salvat: nu se bifeaza nimic", async () => {
      seminte({}, { legatura_verificata: false });
      await noteazaPrimireaIng(baza as never, primire({ versiune: "versiunea-9" }));
      await noteazaPrimireaIng(baza as never, primire({ cont: { sandbox: false, username: "MAGAZIN_API" } }));
      await noteazaPrimireaIng(baza as never, primire({ cont: { sandbox: true, username: "ALT_UTILIZATOR" } }));
      assert.equal(cfgInBaza().legatura_verificata, false);
    });

    test("baza cade: nu arunca", async () => {
      seminte();
      baza.cadeFunctia("ingwebpay_noteaza_primire", "baza a cazut");
      await noteazaPrimireaIng(baza as never, primire());
    });
  });

  test("socoteala nu se poate citi (baza cade): `null`, nu zero", async () => {
    seminte();
    baza.cade("ingwebpay_refuzuri", "select", "baza a cazut");
    assert.equal(await refuzurileContuluiIng(baza as never, MAGAZIN, { sandbox: true, username: "MAGAZIN_API" }), null);
    assert.equal(await refuzurileContuluiIng(baza as never, MAGAZIN, { sandbox: true, username: "" }), 0, "fara utilizator nu e ce numara");
  });

  test("⚠ vestea nu poarta parola si spune ce are de facut comerciantul", async () => {
    seminte();
    const p = await plataPornita();
    await noteazaAccesulRefuzatIng(baza as never, CFG, { businessId: MAGAZIN, raspuns: refuz, actiune: "ingwebpay/start", deUnde: "pornire", plata: p });
    const veste = String(notificari()[0].message);
    assert.ok(!veste.includes(PAROLA));
    assert.match(veste, /Dacă ai schimbat de curând parola în consola ING, scrie-o pe cea nouă\.$/);
    assert.ok(veste.length < 900, `vestea e prea lunga: ${veste.length}`);
  });
});

describe("ajutoarele", () => {
  test("configurarea se potriveste cu plata numai cu acelasi utilizator, acelasi mediu, parola in clar si date de acces nerefuzate", () => {
    const plata = { mediu: "test", utilizator: "MAGAZIN_API" };
    assert.equal(configPotrivita(CFG, plata), true);
    assert.equal(configPotrivita(CFG, { ...plata, mediu: "live" }), false);
    assert.equal(configPotrivita({ ...CFG, sandbox: false }, { ...plata, mediu: "live" }), true);
    assert.equal(configPotrivita(CFG, { ...plata, utilizator: "magazin_api" }), false);
    assert.equal(configPotrivita({ ...CFG, password: "enc.v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }, plata), false);
    assert.equal(configPotrivita({ ...CFG, username: "" }, { ...plata, utilizator: "" }), false);
    /* ⚠ Datele de acces refuzate de ING: nimic nu mai trece, pana nu sunt scrise din nou. */
    assert.equal(configPotrivita({ ...CFG, acces_refuzat_la: "2026-12-06T10:00:00.000Z" }, plata), false);
    assert.equal(configPotrivita({ ...CFG, acces_refuzat_la: "orice" }, plata), false);
  });

  test("„intoarsa toata” cere o plata intrata si o suma STIUTA cat toata plata", () => {
    const p = { stare: "platita", suma_bani: 2413, intors_bani: 2413 };
    assert.equal(intoarsaToata(p), true);
    assert.equal(intoarsaToata({ ...p, intors_bani: 2412 }), false);
    assert.equal(intoarsaToata({ ...p, intors_bani: null }), false);
    assert.equal(intoarsaToata({ ...p, intors_bani: 0 }), false);
    assert.equal(intoarsaToata({ ...p, stare: "preautorizata" }), false);
    assert.equal(intoarsaToata({ ...p, stare: "respinsa" }), false);
  });

  test("adresele: intoarcerea poarta id-ul platii, confirmarea doar id-ul comenzii", () => {
    assert.equal(adresaIntoarcerii("11111111-2222-4333-8444-555555555555"), "https://www.edinio.com/api/ingwebpay/intoarcere/11111111-2222-4333-8444-555555555555");
    const a = adreseleConfirmarii("casa-lumen", COMANDA);
    assert.equal(a.reusita, CONFIRMARE);
    assert.equal(a.esuata("Plata nu a fost finalizata."), `https://www.edinio.com/casa-lumen/confirm?status=esuat&motiv=Plata%20nu%20a%20fost%20finalizata.&orderId=${COMANDA}`);
  });
});
