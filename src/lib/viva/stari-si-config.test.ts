import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  citesteConfigViva, greseliConfigViva, legaturaVerificataDupaSalvare, paginaDePlataViva, sursaPentru, vivaGata, VIVA_TITLU_IMPLICIT,
} from "./config";
import { corpulComenziiViva, telefonPentruViva } from "./cerere";
import {
  baniDinViva, citesteComandaViva, citesteNotificareaViva, codComandaViva, contestatiaViva, hotarasteBaniiViva, incasareaViva,
  jsonVivaSigur, mesajRefuzViva, stareaDinComandaViva, sumaIntoarsaViva, treceLaViva, ultimulRefuzViva,
} from "./stari";

/*
 * Corpurile de mai jos sunt cele MASURATE pe contul demo al proprietarului (05.12.2026), nu inventate:
 * plata cu cardul de test (76,95 lei), anularea ei integrala din aceeasi zi, cardul refuzat (99,06 lei, 10006).
 */
const PLATITA = `{"orderCode":6907067782745478,"stateId":3,"transactions":[{"email":"proba@edinio-demo.test","bankId":"NET_VISA","amount":76.95,"orderCode":6907067782745478,"statusId":"F","transactionId":"055cfa1c-a628-4c0f-82b6-c9e850b442e6","sourceCode":"5277","currencyCode":"946","transactionTypeId":5,"eventId":null}]}`;
const ANULATA_INTEGRAL = `{"orderCode":6907067782745478,"stateId":3,"transactions":[{"amount":-76.95,"statusId":"F","transactionId":"355bf4f1-1e32-48d7-bc92-3dece036afec","currencyCode":"946","transactionTypeId":7},{"amount":76.95,"statusId":"X","transactionId":"055cfa1c-a628-4c0f-82b6-c9e850b442e6","currencyCode":"946","transactionTypeId":5}]}`;
const REFUZATA = `{"orderCode":3907077559980202,"stateId":0,"transactions":[{"amount":99.06,"statusId":"E","transactionId":"8a12dcba-0f42-4333-abb4-c6aa6f0f86b0","currencyCode":"946","transactionTypeId":5,"eventId":10006}]}`;
const DESCHISA = `{"orderCode":2707049885171471,"stateId":0,"transactions":[]}`;

const citeste = (s: string) => {
  const c = citesteComandaViva(jsonVivaSigur(s));
  assert.ok(c, "forma nu s-a citit");
  return c!;
};

describe("codul comenzii (16 cifre) nu-si pierde cifrele", () => {
  test("⚠ un cod peste Number.MAX_SAFE_INTEGER ramane exact (se pune intre ghilimele inainte de JSON.parse)", () => {
    /* Impar si peste 2^53: in virgula mobila nu exista, deci `JSON.parse` obisnuit il rotunjeste. */
    const j = jsonVivaSigur('{"orderCode":9907067782745479,"stateId":0,"transactions":[]}') as { orderCode: unknown };
    assert.equal(j.orderCode, "9907067782745479");
    assert.notEqual(String(JSON.parse('{"o":9907067782745479}').o), "9907067782745479", "martor: JSON.parse obisnuit chiar strica cifrele");
    assert.equal(codComandaViva(Number("9907067782745479")), "", "un numar nesigur nu se accepta ca atare");
    assert.equal(codComandaViva("6907067782745478"), "6907067782745478");
    assert.equal(codComandaViva("abc"), "");
  });
  test("sumele lor (lei cu zecimale, cu semn) ajung in bani", () => {
    assert.equal(baniDinViva(76.95), 7695);
    assert.equal(baniDinViva(-76.95), -7695);
    assert.equal(baniDinViva("30"), 3000);
    assert.equal(baniDinViva(null), null);
  });
});

describe("starile, pe raspunsurile masurate", () => {
  test("platita: stare 3 si tranzactia F -> platita, cu suma si moneda incasarii", () => {
    const c = citeste(PLATITA);
    assert.equal(stareaDinComandaViva(c), "platita");
    assert.deepEqual(incasareaViva(c), { transactionId: "055cfa1c-a628-4c0f-82b6-c9e850b442e6", sumaBani: 7695, codMoneda: "946", statusId: "F", numar: 1 });
    assert.equal(sumaIntoarsaViva(c), 0);
  });
  test("⚠ dupa anularea integrala: plata ramane INCASATA (X), iar intoarcerea se vede din tranzactia negativa", () => {
    const c = citeste(ANULATA_INTEGRAL);
    assert.equal(stareaDinComandaViva(c), "platita", "banii au intrat; intoarcerea lor e alta veste");
    assert.equal(incasareaViva(c)?.transactionId, "055cfa1c-a628-4c0f-82b6-c9e850b442e6");
    assert.equal(sumaIntoarsaViva(c), 7695);
  });
  test("refuzata: comanda ramane deschisa (clientul reincearca pe aceeasi pagina), refuzul se citeste", () => {
    const c = citeste(REFUZATA);
    assert.equal(stareaDinComandaViva(c), "trimisa");
    assert.equal(incasareaViva(c), null);
    assert.equal(ultimulRefuzViva(c), 10006);
  });
  test("deschisa, expirata, anulata, in curs, necunoscuta", () => {
    assert.equal(stareaDinComandaViva(citeste(DESCHISA)), "trimisa");
    assert.equal(stareaDinComandaViva({ orderCode: "1234567", stateId: 1, tranzactii: [] }), "anulata");
    assert.equal(stareaDinComandaViva({ orderCode: "1234567", stateId: 2, tranzactii: [] }), "anulata");
    assert.equal(stareaDinComandaViva({ orderCode: "1234567", stateId: 0, tranzactii: [{ transactionId: "t", statusId: "A", sumaBani: 100, codMoneda: "946", tip: 5, eventId: null }] }), "in_curs");
    assert.equal(stareaDinComandaViva({ orderCode: "1234567", stateId: 9, tranzactii: [] }), null);
  });
  test("contestatia: deschisa (M, MA, MI, MS), pierduta (ML), castigata (MW) = nimic", () => {
    const cu = (statusId: string) => ({ orderCode: "1234567", stateId: 3, tranzactii: [{ transactionId: "t", statusId, sumaBani: 100, codMoneda: "946", tip: 5, eventId: null }] });
    for (const s of ["M", "MA", "MI", "MS"]) assert.equal(contestatiaViva(cu(s)), "deschisa", s);
    assert.equal(contestatiaViva(cu("ML")), "pierduta");
    assert.equal(contestatiaViva(cu("MW")), null);
  });
  test("o veste intarziata nu da inapoi: platita bate orice, anulata nu se redeschide", () => {
    assert.equal(treceLaViva("platita", "trimisa"), "platita");
    assert.equal(treceLaViva("trimisa", "platita"), "platita");
    assert.equal(treceLaViva("anulata", "in_curs"), "anulata");
    assert.equal(treceLaViva("in_curs", "trimisa"), "in_curs");
  });
  test("o forma straina nu se citeste ca „nimic platit”", () => {
    assert.equal(citesteComandaViva({ stateId: 3 }), null);
    assert.equal(citesteComandaViva({ orderCode: "6907067782745478" }), null);
    assert.equal(citesteComandaViva("text"), null);
  });
});

describe("⚠⚠ regula despre bani", () => {
  const baza = { stare: "platita" as const, orderCode: "6907067782745478", sumaVivaBani: 7695, codMonedaViva: "946", sumaCerutaBani: 7695, intorsBani: 0, contestata: false };
  const comanda = { status: "pending", payment_status: "unpaid", payment_method: "viva", total: 76.95, viva_order_code: null };
  test("plata buna pe comanda buna: se marcheaza platita", () => {
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda }), { fel: "marcheaza_platita" });
  });
  test("veste repetata (comanda deja platita CHIAR prin plata asta): nimic", () => {
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: { ...comanda, payment_status: "paid", viva_order_code: baza.orderCode } }), { fel: "deja_platita" });
  });
  test("⚠ plata dubla, comanda anulata, stearsa, alta metoda, total schimbat, alta suma ori alta moneda la Viva: SE SPUNE, nu se marcheaza", () => {
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: { ...comanda, payment_status: "paid", viva_order_code: "1111111111111111" } }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: { ...comanda, status: "cancelled" } }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: { ...comanda, payment_method: "cash_on_delivery" } }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, comanda: { ...comanda, total: 80 } }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, sumaVivaBani: 7600, comanda }), { fel: "semnaleaza", motiv: "suma_viva_diferita" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, sumaVivaBani: null, comanda }), { fel: "semnaleaza", motiv: "suma_viva_diferita" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, codMonedaViva: "978", comanda }), { fel: "semnaleaza", motiv: "suma_viva_diferita" });
  });
  test("⚠⚠ BANII INTORSI nu mai incaseaza o comanda: orice ban intors ori o contestatie opresc marcarea", () => {
    assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani: 7695, comanda }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani: 1, comanda }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, contestata: true, comanda }), { fel: "bani_intorsi" });
    /* „Nu stiu cat s-a intors” nu inseamna „nimic intors”. */
    assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani: Number.NaN, comanda }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani: undefined as unknown as number, comanda }), { fel: "bani_intorsi" });
  });
  test("⚠ intoarsa TOATA: nu mai e nimic de cerut (plata dubla, comanda anulata, stearsa, alta metoda, alt total)", () => {
    const toata = { ...baza, intorsBani: 7695 };
    assert.deepEqual(hotarasteBaniiViva({ ...toata, comanda: { ...comanda, payment_status: "paid", viva_order_code: "1111111111111111" } }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...toata, comanda: { ...comanda, status: "cancelled" } }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...toata, comanda: null }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...toata, comanda: { ...comanda, payment_method: "cash_on_delivery" } }), { fel: "bani_intorsi" });
    assert.deepEqual(hotarasteBaniiViva({ ...toata, comanda: { ...comanda, total: 80 } }), { fel: "bani_intorsi" });
    /* Mai mult decat suma (n-ar trebui sa existe) tot „toata” e. */
    assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani: 9000, comanda: { ...comanda, status: "cancelled" } }), { fel: "bani_intorsi" });
  });
  test("⚠ intoarsa DOAR IN PARTE: ce nu se potriveste se spune ca inainte (mai e de rambursat)", () => {
    const parte = { ...baza, intorsBani: 2000 };
    assert.deepEqual(hotarasteBaniiViva({ ...parte, comanda: { ...comanda, payment_status: "paid", viva_order_code: "1111111111111111" } }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(hotarasteBaniiViva({ ...parte, comanda: { ...comanda, status: "cancelled" } }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(hotarasteBaniiViva({ ...parte, comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(hotarasteBaniiViva({ ...parte, comanda: { ...comanda, payment_method: "cash_on_delivery" } }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(hotarasteBaniiViva({ ...parte, comanda: { ...comanda, total: 80 } }), { fel: "semnaleaza", motiv: "suma_diferita" });
  });
  test("✅ comanda incasata chiar prin plata asta ramane „deja platita”, oricat s-a intors apoi", () => {
    for (const intorsBani of [0, 2000, 7695]) {
      for (const payment_status of ["paid", "refunded"]) {
        assert.deepEqual(hotarasteBaniiViva({ ...baza, intorsBani, comanda: { ...comanda, payment_status, viva_order_code: baza.orderCode } }), { fel: "deja_platita" });
      }
    }
  });
  test("⚠ alta suma la Viva se spune inaintea oricarei alte hotarari, si cu bani intorsi", () => {
    assert.deepEqual(hotarasteBaniiViva({ ...baza, sumaVivaBani: 7600, intorsBani: 7695, comanda }), { fel: "semnaleaza", motiv: "suma_viva_diferita" });
  });
  test("starile fara bani nu hotarasc nimic", () => {
    for (const stare of ["trimisa", "in_curs", "anulata", "eroare", "creata"] as const) {
      assert.deepEqual(hotarasteBaniiViva({ ...baza, stare, comanda }), { fel: "nimic" });
    }
  });
});

describe("notificarea: se citeste doar CE sa intrebam", () => {
  test("corpul documentat (1796): codul comenzii (si peste 2^53), tranzactia si contul", () => {
    const n = citesteNotificareaViva(`{"EventData":{"OrderCode":9271655739472609,"TransactionId":"997AB1E3-E6CE-45C9-970D-4D902F27CE71","MerchantId":"BDF4C6B3-C26D-4046-B5DF-5C443EC39D09","StatusId":"F","Amount":10},"EventTypeId":1796}`);
    assert.deepEqual(n, { eventTypeId: 1796, orderCode: "9271655739472609", transactionId: "997ab1e3-e6ce-45c9-970d-4d902f27ce71", merchantId: "bdf4c6b3-c26d-4046-b5df-5c443ec39d09" });
  });
  test("forme stricate se spun, nu se ghicesc", () => {
    assert.ok("eroare" in citesteNotificareaViva("nu e json"));
    assert.ok("eroare" in citesteNotificareaViva('{"EventTypeId":1796}'));
    assert.ok("eroare" in citesteNotificareaViva('{"EventData":{"OrderCode":1},"EventTypeId":"x"}'));
    assert.ok("eroare" in citesteNotificareaViva('{"EventData":{},"EventTypeId":1796}'));
  });
});

describe("configurarea", () => {
  const plin = { enabled: true, sandbox: true, merchant_id: "18A8C8BD-2C25-41B2-BB67-34F59B21B6F8", api_key: "(^&%a5", client_id: "abc.apps.vivapayments.com", client_secret: "secretsecret", cod_sursa: "5277" };
  test("se citeste curat (Merchant ID cu litere mici) si cu titlul implicit", () => {
    const c = citesteConfigViva(plin);
    assert.equal(c.merchant_id, "18a8c8bd-2c25-41b2-bb67-34f59b21b6f8");
    assert.equal(c.title, VIVA_TITLU_IMPLICIT);
    assert.equal(citesteConfigViva(null).enabled, false);
  });
  test("⚠ API Key-ul Viva are semne si e scurt (cel de proba: 6 caractere): forma lui nu se refuza", () => {
    assert.equal(greseliConfigViva(citesteConfigViva(plin)), null);
    assert.match(greseliConfigViva({ ...citesteConfigViva(plin), api_key: "a b" }) ?? "", /spații/);
    assert.match(greseliConfigViva({ ...citesteConfigViva(plin), merchant_id: "123" }) ?? "", /Merchant ID/);
    assert.match(greseliConfigViva({ ...citesteConfigViva(plin), client_id: "" }) ?? "", /Client ID/);
  });
  test("⚠ un secret care incepe cu marcajul `enc.v1.` nu se primeste la salvare: in baza ar ramane necifrat si s-ar citi gol", () => {
    const c = citesteConfigViva(plin);
    const api = greseliConfigViva({ ...c, api_key: "enc.v1.ww0EBwMCx2" });
    const secret = greseliConfigViva({ ...c, client_secret: "enc.v1.ww0EBwMCx2qz" });
    /* Textul incepe cu numele campului: actiunea de salvare il leaga de campul bun dupa inceput. */
    assert.match(api ?? "", /^API Key nu poate începe cu „enc\.v1\.”/);
    assert.match(secret ?? "", /^Client Secret nu poate începe cu „enc\.v1\.”/);
    /* Numai marcajul din fata: aceleasi litere in alta parte a cheii sunt o cheie ca oricare alta. */
    assert.equal(greseliConfigViva({ ...c, api_key: "xenc.v1.ab", client_secret: "secretenc.v1." }), null);
    /* Golul inseamna in continuare „pastreaza-le pe cele salvate”. */
    assert.equal(greseliConfigViva({ ...c, api_key: "", client_secret: "" }), null);
  });
  test("gata doar cu sursa facuta pentru acelasi cont si mediu", () => {
    const c = citesteConfigViva(plin);
    assert.equal(vivaGata({ ...plin, sursa_pentru: sursaPentru(c) }), true);
    assert.equal(vivaGata({ ...plin, sursa_pentru: "live:18a8c8bd-2c25-41b2-bb67-34f59b21b6f8" }), false);
    assert.equal(vivaGata({ ...plin, sursa_pentru: sursaPentru(c), enabled: false }), false);
  });
  test("legatura verificata: dovada, ori ce era cand nu s-a schimbat nimic la Viva", () => {
    assert.equal(legaturaVerificataDupaSalvare(false, true, "buna"), true);
    assert.equal(legaturaVerificataDupaSalvare(true, true, "necunoscut"), false);
    assert.equal(legaturaVerificataDupaSalvare(true, false, null), true);
  });
  test("pagina de plata pe mediul potrivit", () => {
    assert.equal(paginaDePlataViva(true, "6907067782745478"), "https://demo.vivapayments.com/web/checkout?ref=6907067782745478");
    assert.equal(paginaDePlataViva(false, "6907067782745478"), "https://www.vivapayments.com/web/checkout?ref=6907067782745478");
  });
});

describe("corpul comenzii de plata", () => {
  const d = { sumaBani: 7695, numarComanda: "#1368", numeMagazin: "Casa Lumen", codSursa: "5277", idPlata: "9b2c1d3e-0000-4000-8000-000000000000", timpSecunde: 1800, client: { email: "proba@edinio-demo.test", telefon: "0722 000 111", nume: "Ion Proba" } };
  test("lei (946), sursa noastra, descrierea pentru client, limba romana, fara pre-autorizare", () => {
    const c = corpulComenziiViva(d);
    assert.equal(c.amount, 7695);
    assert.equal(c.currencyCode, "946");
    assert.equal(c.sourceCode, "5277");
    assert.equal(c.preauth, false);
    assert.equal(c.allowRecurring, false);
    assert.equal(c.customerTrns, "Comanda 1368 - Casa Lumen");
    assert.match(String(c.merchantTrns), /Comanda 1368 \(Edinio 9b2c1d3e\)/);
    assert.deepEqual(c.customer, { countryCode: "RO", requestLang: "ro-RO", email: "proba@edinio-demo.test", fullName: "Ion Proba", phone: "+40722000111" });
  });
  test("⚠ suma sub minimul Viva (0,30 lei) ori fara sursa: nu pleaca nimic", () => {
    assert.throws(() => corpulComenziiViva({ ...d, sumaBani: 29 }));
    assert.throws(() => corpulComenziiViva({ ...d, sumaBani: 76.95 }));
    assert.throws(() => corpulComenziiViva({ ...d, codSursa: "" }));
  });
  test("datele clientului proaste nu opresc plata (se lasa pe dinafara)", () => {
    const c = corpulComenziiViva({ ...d, client: { email: "nu-e-email", telefon: "abc", nume: "I" } });
    assert.deepEqual(c.customer, { countryCode: "RO", requestLang: "ro-RO" });
    assert.equal(telefonPentruViva("+40722000111"), "+40722000111");
  });
});

describe("mesajul cumparatorului dupa un refuz (fara diacritice)", () => {
  test("motivul cunoscut, altfel unul general", () => {
    assert.match(mesajRefuzViva(10051), /fonduri/);
    assert.match(mesajRefuzViva(10006), /refuzat/);
    assert.match(mesajRefuzViva(null), /refuzat/);
    for (const ev of [10051, 10054, 2061, 2062, 10006]) assert.ok(!/[ăâîșț]/i.test(mesajRefuzViva(ev)));
  });
});
