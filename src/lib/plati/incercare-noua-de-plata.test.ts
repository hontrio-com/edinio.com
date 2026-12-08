import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { incercareNouaIpay, IPAY_PAGINA_VECHE_MS, type IPayStatus } from "@/lib/ipay";
import { incercareNouaRevolut, type RevolutOrder, type RevolutResult } from "@/lib/revolut";

/*
 * ═══ ⚠⚠ O INCERCARE NOUA DE PLATA NUMAI DUPA CE CEA VECHE NU MAI POATE ADUCE BANI (05.12.2026) ═══
 *
 * De azi pagina de esec are „Incearca din nou”, care cheama ruta de pornire pentru ACEEASI comanda. La iPay si
 * Revolut fiecare incercare suprascrie referinta pe care intoarcerea si cronul o urmaresc, deci o incercare
 * veche inca platibila ar fi putut incasa bani pe care nu-i mai cauta nimeni (ori a doua plata). Probele trec
 * prin fiecare stare documentata si prin fiecare „nu stim”.
 */

const ACUM = Date.parse("2026-12-05T12:00:00Z");
const ipay = (orderStatus: number | undefined, extra: Partial<IPayStatus> = {}, raw: Record<string, unknown> = {}): IPayStatus =>
  ({ errorCode: "0", orderStatus, raw, ...extra });

describe("iPay: cand se poate porni o incercare noua", () => {
  test("refuzata (6) si anulata (3): da, deznodamant fara bani", () => {
    assert.deepEqual(incercareNouaIpay(ipay(6), ACUM), { ok: true });
    assert.deepEqual(incercareNouaIpay(ipay(3), ACUM), { ok: true });
  });

  test("⚠⚠ platita (2): NU, si omul afla ca plata e facuta", () => {
    const v = incercareNouaIpay(ipay(2), ACUM);
    assert.equal(v.ok, false);
    assert.match(!v.ok ? v.mesaj : "", /deja facuta/);
  });

  test("⚠ bani blocati (1) si 3DS in curs (5): NU, plata e pe drum", () => {
    for (const s of [1, 5]) {
      const v = incercareNouaIpay(ipay(s), ACUM);
      assert.equal(v.ok, false, `starea ${s}`);
      assert.match(!v.ok ? v.mesaj : "", /in curs/);
    }
  });

  test("rambursata (4, 7): NU, e treaba magazinului", () => {
    for (const s of [4, 7]) assert.equal(incercareNouaIpay(ipay(s), ACUM).ok, false, `starea ${s}`);
  });

  test("⚠⚠ inregistrata si neplatita (0): NU cat timp pagina veche poate fi platita, DA dupa ce a expirat", () => {
    const proaspata = incercareNouaIpay(ipay(0, {}, { date: ACUM - 5 * 60_000 }), ACUM);
    assert.equal(proaspata.ok, false);
    assert.match(!proaspata.ok ? proaspata.mesaj : "", /inca activa/);
    assert.equal(incercareNouaIpay(ipay(0, {}, { date: ACUM - IPAY_PAGINA_VECHE_MS + 1000 }), ACUM).ok, false);
    assert.deepEqual(incercareNouaIpay(ipay(0, {}, { date: ACUM - IPAY_PAGINA_VECHE_MS - 1000 }), ACUM), { ok: true });
    /* `date` poate veni si ca sir. */
    assert.deepEqual(incercareNouaIpay(ipay(0, {}, { date: String(ACUM - 2 * IPAY_PAGINA_VECHE_MS) }), ACUM), { ok: true });
  });

  test("⚠ inregistrata (0) FARA clipa inregistrarii: NU (nu stim cand expira)", () => {
    assert.equal(incercareNouaIpay(ipay(0), ACUM).ok, false);
    assert.equal(incercareNouaIpay(ipay(0, {}, { date: "nu-e-numar" }), ACUM).ok, false);
  });

  test("⚠⚠ „nu stim” (retea cazuta, raspuns stricat, eroare de la banca): NU, 503 de reluat", () => {
    for (const s of [
      ipay(undefined, { errorCode: "network" }),
      ipay(undefined, { errorCode: "parse" }),
      ipay(2, { errorCode: "5" }),
      ipay(undefined, { errorCode: "" }),
    ]) {
      const v = incercareNouaIpay(s, ACUM);
      assert.equal(v.ok, false);
      assert.equal(!v.ok ? v.status : 0, 503);
    }
  });

  test("raspuns fara `errorCode` (unele versiuni il omit la succes) se citeste ca succes", () => {
    assert.deepEqual(incercareNouaIpay(ipay(6, { errorCode: "" }), ACUM), { ok: true });
  });

  test("stare necunoscuta: NU", () => {
    assert.equal(incercareNouaIpay(ipay(42), ACUM).ok, false);
  });
});

const rev = (r: Partial<RevolutResult<RevolutOrder>>): RevolutResult<RevolutOrder> =>
  ({ ok: true, status: 200, data: null, ...r });

describe("Revolut: ce se face cu incercarea veche", () => {
  test("⚠⚠ pagina veche neplatita (pending), pe aceeasi suma: se REFOLOSESTE, nu se naste a doua", () => {
    const v = incercareNouaRevolut(rev({ data: { state: "pending", amount: 50401, checkout_url: "https://checkout.revolut.com/pay/x" } }), 50401);
    assert.deepEqual(v, { fel: "refoloseste", url: "https://checkout.revolut.com/pay/x" });
  });

  test("⚠ pending pe ALTA suma (comanda editata) ori fara pagina: refuz, nu o a doua comanda langa una platibila", () => {
    assert.equal(incercareNouaRevolut(rev({ data: { state: "pending", amount: 40000, checkout_url: "https://x" } }), 50401).fel, "refuz");
    assert.equal(incercareNouaRevolut(rev({ data: { state: "pending", amount: 50401 } }), 50401).fel, "refuz");
  });

  test("anulata ori esuata: se porneste una noua", () => {
    assert.deepEqual(incercareNouaRevolut(rev({ data: { state: "cancelled" } }), 50401), { fel: "noua" });
    assert.deepEqual(incercareNouaRevolut(rev({ data: { state: "FAILED" } }), 50401), { fel: "noua" });
  });

  test("⚠⚠ bani pe drum ori incasati (processing, authorised, completed): refuz", () => {
    for (const state of ["processing", "authorised", "completed"]) {
      const v = incercareNouaRevolut(rev({ data: { state } }), 50401);
      assert.equal(v.fel, "refuz", state);
    }
    const gata = incercareNouaRevolut(rev({ data: { state: "completed" } }), 50401);
    assert.match(gata.fel === "refuz" ? gata.mesaj : "", /deja facuta/);
  });

  test("comanda veche DOVEDIT disparuta (404): una noua; orice alt esec de citire: 503", () => {
    assert.deepEqual(incercareNouaRevolut(rev({ ok: false, status: 404 }), 50401), { fel: "noua" });
    for (const status of [0, 401, 429, 500, 503]) {
      const v = incercareNouaRevolut(rev({ ok: false, status }), 50401);
      assert.equal(v.fel, "refuz", `HTTP ${status}`);
      assert.equal(v.fel === "refuz" ? v.status : 0, 503);
    }
  });

  test("stare necunoscuta ori lipsa: refuz", () => {
    assert.equal(incercareNouaRevolut(rev({ data: { state: "ceva-nou" } }), 50401).fel, "refuz");
    assert.equal(incercareNouaRevolut(rev({ data: {} }), 50401).fel, "refuz");
  });
});

/*
 * Legatura: gardele chiar se cheama din rutele de pornire, INAINTEA crearii unei plati noi. O garda scrisa si
 * nechemata e exact clasa „integrarea care n-a rulat niciodata”.
 */
const sursa = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("gardele sunt legate in rutele de pornire, inainte de crearea platii", () => {
  test("iPay: `incercareNouaIpay` inainte de `ipayRegister`", () => {
    const s = sursa("src/app/api/ipay/start/route.ts");
    const garda = s.indexOf("incercareNouaIpay(");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("ipayRegister(cfg"), "garda trebuie sa stea inaintea inregistrarii la banca");
  });

  test("Revolut: `incercareNouaRevolut` inainte de `createOrder`", () => {
    const s = sursa("src/app/api/revolut/start/route.ts");
    const garda = s.indexOf("incercareNouaRevolut(");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("createOrder(cfg"));
  });

  test("Klarna: comanda plasata (`klarna_order_id`) opreste inainte de `createSession`", () => {
    const s = sursa("src/app/api/klarna/start/route.ts");
    const garda = s.indexOf("if (order.klarna_order_id)");
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("createSession(cfg"));
  });

  test("Stripe: sesiunea incheiata (`complete`) opreste inainte de `sessions.create`", () => {
    const s = sursa("src/app/api/stripe/order-checkout/route.ts");
    const garda = s.indexOf('veche.status === "complete"');
    assert.ok(garda > 0);
    assert.ok(garda < s.indexOf("stripe.checkout.sessions.create("));
  });

  test("Viva: plata incasata duce la confirmare, iar pagina inca deschisa la Viva se refoloseste, inainte de `creeazaComandaViva`", () => {
    const s = sursa("src/lib/viva/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataViva"));
    const creare = corp.indexOf("creeazaComandaViva(");
    assert.ok(creare > 0);
    assert.ok(corp.indexOf('x.stare === "platita"') > 0 && corp.indexOf('x.stare === "platita"') < creare, "o plata incasata poate porni a doua plata");
    assert.ok(corp.indexOf("deRefolosit") > 0 && corp.indexOf("deRefolosit") < creare, "o reincercare nu mai intreaba de pagina deschisa");
    /* Starea paginii vechi se CITESTE la Viva inainte de a o refolosi (un card refuzat o lasa deschisa, una expirata nu). */
    assert.ok(corp.indexOf("citesteComandaLaViva(") > 0 && corp.indexOf("citesteComandaLaViva(") < creare);
  });

  test("LibraPay: plata aprobata duce la confirmare, iar cea abia pornita se refoloseste, inainte de scrierea unei plati noi", () => {
    /*
     * LibraPay nu are un API de intrebat, deci aici nu exista „citeste starea paginii vechi”. Ce se poate sti se
     * stie din randurile noastre: o plata APROBATA si neintoarsa opreste alta (banii sunt blocati pe card), iar una
     * pornita in ultimul minut, fara nicio veste, se refoloseste (dublul clic). O pagina LibraPay lasata deschisa
     * ramane o limita declarata: a doua plata a aceleiasi comenzi devine `plata_in_plus`, cu alarma la comerciant.
     */
    const s = sursa("src/lib/librapay/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataLibrapay"), s.indexOf("export type RezultatFormular"));
    const scriere = corp.indexOf(".insert({");
    assert.ok(scriere > 0);
    const aprobata = corp.indexOf('x.stare === "autorizata" && !toataIntoarsa(');
    assert.ok(aprobata > 0 && aprobata < scriere, "o plata aprobata si neintoarsa poate porni a doua plata");
    const refolosita = corp.indexOf("if (deRefolosit) return");
    assert.ok(refolosita > 0 && refolosita < scriere, "dublul clic face doua plati");
    /*
     * Refolosirea cere aceeasi suma, acelasi terminal, acelasi mediu, o plata pornita in ultimul minut si NEDESCHISA
     * (fara formular dat, fara intoarcere, fara notificare). Din 08.12.2026 conditia sta in `deDat`, iar „nedeschisa”
     * in functia ei, cu aceleasi patru conditii ca indexul unic din migratie: o folosesc si pornirile sosite deodata.
     */
    const conditie = corp.slice(corp.indexOf("const deDat = "), refolosita);
    for (const bucata of ["nedeschisa(x)", "x.mediu === mediu", "x.terminal === cfg.terminal", "Number(x.suma_bani) === sumaBani", "REFOLOSIRE_MS", "const deRefolosit = lista.find(deDat);"]) {
      assert.ok(conditie.includes(bucata), `refolosirea nu mai cere: ${bucata}`);
    }
    const nedeschisa = s.slice(s.indexOf("function nedeschisa("), s.indexOf("export async function pornestePlataLibrapay"));
    for (const bucata of ['x.stare === "creata"', "!x.formular_la", "!x.intoarcere_la", "!x.ultima_notificare_la"]) {
      assert.ok(nedeschisa.includes(bucata), `o plata „nedeschisa” nu mai cere: ${bucata}`);
    }
  });

  test("ING WebPay: platile deschise se INTREABA la banca inaintea unei plati noi, iar un refuz de acces opreste tot", () => {
    /*
     * ING are un apel de intrebat, deci pornirea chiar afla ce s-a intamplat cu incercarile vechi ale comenzii. O plata
     * incasata (si neintoarsa toata) ori pre-autorizata duce la confirmare; una inca neplatita, cu pagina vie si aceeasi
     * suma, se refoloseste; un „nu stim” proaspat opreste (503). Dupa un refuz al datelor de acces nu mai pleaca NICIO
     * cerere: fiecare ar fi inca o parola gresita trimisa la banca, care blocheaza utilizatorul dupa trei.
     */
    const s = sursa("src/lib/ingwebpay/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataIngwebpay"), s.indexOf("function vesteaDeConfigurare"));
    const scriere = corp.indexOf(".insert({");
    assert.ok(scriere > 0);
    const i = (bucata: string) => {
      const k = corp.indexOf(bucata);
      assert.ok(k > 0, `pornirea nu mai are: ${bucata}`);
      return k;
    };
    const facuta = i('if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();');
    const intrebare = i("const r = await intreabaStareaLaIng(credentiale, x.ing_order_id!);");
    const refuz = i('if (r.fel === "refuz" && r.deAcces) {');
    const oprire = i("return { ok: false, status: 502, mesaj: NEPORNITA };");
    const refolosire = i("if (refolosibila) return { ok: true, adresa: x.adresa_plata! };");
    const nestiuta = i("if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };");
    assert.ok(facuta < intrebare && intrebare < scriere, "o plata incasata ori pre-autorizata poate porni a doua plata");
    assert.ok(intrebare < refuz && refuz < oprire && oprire < scriere, "dupa un refuz de acces pornirea mai trimite cereri");
    /* Intre refuz si iesire nu mai e nicio cerere la banca: nici alta intrebare, nici o inregistrare. */
    assert.ok(!/intreabaStareaLaIng\(|inregistreazaPlataIng\(/.test(corp.slice(refuz, oprire)), "dupa refuzul de acces mai pleaca o cerere");
    assert.ok(refolosire < scriere && nestiuta < scriere, "o plata despre care nu stim nimic lasa loc uneia noi");
    /* Se intreaba numai platile pornite cu datele de acces de acum (ale altui cont nu se pot intreba). */
    assert.ok(i("&& !!x.ing_order_id && configPotrivita(cfg, x));") < intrebare);
    /* Refolosirea cere aceeasi suma si o pagina care mai traieste, cu marja. */
    const conditie = corp.slice(i("const refolosibila ="), intrebare);
    for (const bucata of ["Number(x.suma_bani) === sumaBani", "!!x.adresa_plata", "Date.parse(x.valabila_pana) - MARJA_REFOLOSIRE_MS > Date.now()"]) {
      assert.ok(conditie.includes(bucata), `refolosirea nu mai cere: ${bucata}`);
    }
  });

  test("UniCredit eGenius: platile deschise se INTREABA la banca inaintea unei plati noi; „reusit” fara bani vazuti si un refuz de acces opresc tot", () => {
    /*
     * Ca la ING: pornirea afla de la banca ce s-a intamplat cu incercarile vechi ale comenzii. O plata incasata (si
     * neintoarsa toata) ori pre-autorizata duce la confirmare; una inca neplatita, cu pagina vie, aceeasi suma si
     * acelasi fel de tranzactie, se refoloseste prin pagina-punte; un „nu stim” proaspat opreste (503). In plus fata de
     * ING: cat pagina bancii i-a spus clientului „reusit” si banii nu se vad, nu porneste nimic (409). Dupa un refuz al
     * datelor de acces nu mai pleaca NICIO cerere.
     */
    const s = sursa("src/lib/egenius/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataEgenius"), s.indexOf("function vesteaDeConfigurare"));
    const scriere = corp.indexOf(".insert({");
    assert.ok(scriere > 0);
    const i = (bucata: string, dupa = 0) => {
      const k = corp.indexOf(bucata, dupa);
      assert.ok(k > 0, `pornirea nu mai are: ${bucata}`);
      return k;
    };
    const facuta = i('if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();');
    const inZbor = i('if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {');
    const reusitaNeintrebata = i("if (deJudecat.some((x) => succesulPaginiiTine(x) && !deIntrebat.includes(x))) {");
    const intrebare = i('const r = await intreabaSiAplicaEgenius(admin, cfg, x, "pornire");');
    const refuz = i('if (r.fel === "refuz" && r.deAcces) {', intrebare);
    const oprire = i("return { ok: false, status: 502, mesaj: NEPORNITA };", refuz);
    const refolosire = i("if (refolosibila) return { ok: true, adresa: adresaPuntii(x.id) };", intrebare);
    const nestiuta = i("if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };", intrebare);
    assert.ok(facuta < intrebare && inZbor < intrebare && reusitaNeintrebata < intrebare && intrebare < scriere,
      "o plata incasata, pre-autorizata, in pregatire ori „reusita” poate porni a doua plata");
    assert.ok(intrebare < refuz && refuz < oprire && oprire < scriere, "dupa un refuz de acces pornirea mai trimite cereri");
    /* Intre refuz si iesire nu mai e nicio cerere la banca: nici alta intrebare, nici o pornire. */
    assert.ok(!/intreabaSiAplicaEgenius\(|initiazaPlataEgenius\(/.test(corp.slice(refuz, oprire)), "dupa refuzul de acces mai pleaca o cerere");
    assert.ok(refolosire < scriere && nestiuta < scriere, "o plata despre care nu stim nimic lasa loc uneia noi");
    /* „Reusit” pe pagina bancii fara bani vazuti opreste si dupa o intrebare fara raspuns, si dupa una fara bani. */
    assert.ok(corp.slice(intrebare, scriere).split("if (succesulPaginiiTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };").length - 1 === 2);
    /* Se intreaba numai platile pornite cu ID-ul de comerciant de acum (ale altui cont nu se pot intreba). */
    assert.ok(i("const deIntrebat = deJudecat.filter((x) => configPotrivita(cfg, x))") < intrebare);
    /* Refolosirea cere aceeasi suma, acelasi fel de tranzactie si o pagina pe care puntea o mai deschide. */
    const conditie = corp.slice(i("const refolosibila ="), intrebare);
    for (const bucata of ["deschisa(x)", "Number(x.suma_bani) === sumaBani", "x.operatie === cfg.operatie", "paginaBanciiSePoateDeschide(x)"]) {
      assert.ok(conditie.includes(bucata), `refolosirea nu mai cere: ${bucata}`);
    }
  });

  test("BCR GP webpay: platile deschise se INTREABA la serviciul web inaintea unei plati noi; „reusit” semnat fara bani si un refuz al cheilor opresc tot", () => {
    /*
     * Ca la eGenius, fara pagina-punte refolosita: pornirea afla de la serviciul web ce s-a intamplat cu incercarile
     * vechi ale comenzii. O plata incasata (si neintoarsa toata) ori pre-autorizata duce la confirmare; o autorizare in
     * curs opreste (409); un „nu stim” proaspat opreste (503). Cat GP webpay a semnat „reusit” si banii nu se vad, nu
     * porneste nimic (409). Dupa un refuz al cheilor nu mai pleaca NICIO cerere semnata.
     */
    const s = sursa("src/lib/gpwebpay/server.ts");
    const corp = s.slice(s.indexOf("export async function pornestePlataGp"), s.indexOf("export async function formularulPlatiiGp"));
    const scriere = corp.indexOf(".insert({");
    assert.ok(scriere > 0);
    const i = (bucata: string, dupa = 0) => {
      const k = corp.indexOf(bucata, dupa);
      assert.ok(k > 0, `pornirea nu mai are: ${bucata}`);
      return k;
    };
    const facuta = i('if (lista.some((x) => (x.stare === "platita" && !intoarsaToata(x)) || x.stare === "preautorizata")) return laConfirmare();');
    const inZbor = i('if (lista.some((x) => x.stare === "creata" && Date.now() - Date.parse(x.created_at) < IN_ZBOR_MS)) {');
    const reusitaNeintrebata = i("if (deJudecat.some((x) => succesulSemnatTine(x) && !deIntrebat.includes(x))) {");
    const intrebare = i('const r = await intreabaSiAplicaGp(admin, cfg, x, "pornire");');
    const refuz = i('if (r.fel === "refuz" && r.deChei) {', intrebare);
    const oprire = i("return { ok: false, status: 502, mesaj: NEPORNITA };", refuz);
    const nestiuta = i("if (varsta < NESTIUTA_OPRESTE_MS) return { ok: false, status: 503, mesaj: NEVERIFICATA };", intrebare);
    const inCurs = i('if (r.stare === "in_curs" && varsta < IN_CURS_OPRESTE_MS) return { ok: false, status: 409, mesaj: IN_VERIFICARE };', intrebare);
    assert.ok(facuta < intrebare && inZbor < intrebare && reusitaNeintrebata < intrebare && intrebare < scriere,
      "o plata incasata, pre-autorizata, in pregatire ori „reusita” poate porni a doua plata");
    assert.ok(intrebare < refuz && refuz < oprire && oprire < scriere, "dupa un refuz al cheilor pornirea mai trimite cereri");
    /* Intre refuz si iesire nu mai e nicio cerere la banca: nici alta intrebare, nici un formular semnat. */
    assert.ok(!/intreabaSiAplicaGp\(|semneazaGp\(/.test(corp.slice(refuz, oprire)), "dupa refuzul cheilor mai pleaca o cerere");
    assert.ok(nestiuta < scriere && inCurs < scriere, "o plata despre care nu stim nimic ori in curs lasa loc uneia noi");
    /* „Reusit” semnat fara bani vazuti opreste si dupa o intrebare fara raspuns, si dupa una fara bani. */
    assert.equal(corp.slice(intrebare, scriere).split("if (succesulSemnatTine(x)) return { ok: false, status: 409, mesaj: REUSITA_IN_VERIFICARE };").length - 1, 2);
    /* Se intreaba numai platile pornite cu numarul de comerciant si mediul de acum (ale altui cont nu se pot intreba). */
    assert.ok(i("const deIntrebat = deJudecat.filter((x) => configPotrivita(cfg, x))") < intrebare);
  });

  test("pagina de esec: butonul numai la procesatorii aparati, si nu la tbi ori Netopia", () => {
    const s = sursa("src/app/(public)/[slug]/confirm/page.tsx");
    const m = /PROCESATORI_CU_REINCERCARE[^=]*=\s*new Set<PaymentProcessorType>\(\[([^\]]*)\]\)/.exec(s);
    assert.ok(m, "lista procesatorilor cu reincercare lipseste");
    const lista = m![1].split(",").map((x) => x.trim().replace(/"/g, "")).filter(Boolean).sort();
    assert.deepEqual(lista, ["egenius", "gpwebpay", "ingwebpay", "ipay", "klarna", "librapay", "payu", "revolut", "stripe", "viva"]);
    /* Starea vine din baza: o comanda platita nu mai arata pagina de esec. */
    assert.match(s, /status === "esuat" && !vanzareConfirmata\)/);
  });
});
