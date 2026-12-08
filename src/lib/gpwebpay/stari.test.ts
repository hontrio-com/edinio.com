import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  citireaStariiGp, codIntoarcereGp, codRefuzWsGp, esteStareGp, ETICHETA_STARE_GP, hotarasteBaniiGp, inBani, intoarsaToata,
  intorsDupaCitireGp, motivGpInCuvinte,
  MOTIV_ANULATA_LA_BANCA_GP, sensulEroriiLaIntrebareGp, sensulEroriiLaRambursareGp, sensulIntoarceriiGp, socotealaTacerilorGp,
  statusGpInCuvinte, statusIntregGp, STARI_PLATA_GP, treceLaGp, type ComandaPentruBaniGp, type InchidereGp, type StarePlataGp,
} from "./stari";

describe("raspunsul adus de browser: PRCODE / SRCODE", () => {
  it("0/0 e plata reusita; 0 cu alt SRCODE nu e", () => {
    assert.deepEqual(sensulIntoarceriiGp(0, 0), { fel: "platita" });
    assert.deepEqual(sensulIntoarceriiGp(0, 1), { fel: "nestiut", motiv: "GP_0_1" });
  });

  it("refuzurile bancii clientului si ale lui 3-D Secure: respinsa, cu codul", () => {
    for (const pr of [28, 30, 32, 37, 38, 39, 40, 46, 83, 85, 300]) {
      assert.deepEqual(sensulIntoarceriiGp(pr, 3000), { fel: "respinsa", motiv: codIntoarcereGp(pr, 3000) }, String(pr));
    }
  });

  it("clientul a renuntat (50) ori i-a expirat sesiunea (35): expirata", () => {
    assert.deepEqual(sensulIntoarceriiGp(50, 0), { fel: "expirata", motiv: "GP_50_0" });
    assert.deepEqual(sensulIntoarceriiGp(35, 0), { fel: "expirata", motiv: "GP_35_0" });
  });

  it("formularul respins de banca: nepornita; 11 si 31 pun intrerupatorul", () => {
    for (const pr of [1, 2, 3, 4, 5, 6, 25, 27, 82]) {
      assert.deepEqual(sensulIntoarceriiGp(pr, 34), { fel: "nepornita", motiv: codIntoarcereGp(pr, 34), refuzChei: false }, String(pr));
    }
    assert.deepEqual(sensulIntoarceriiGp(31, 0), { fel: "nepornita", motiv: "GP_31_0", refuzChei: true });
    assert.deepEqual(sensulIntoarceriiGp(11, 0), { fel: "nepornita", motiv: "GP_11_0", refuzChei: true });
  });

  it("⚠ 14 (numar folosit), 20 (plata exista deja), 26 si 1000 (tehnic) si orice cod necunoscut: nestiut", () => {
    for (const pr of [14, 15, 16, 17, 18, 20, 26, 33, 34, 80, 84, 200, 1000, 999]) {
      assert.equal(sensulIntoarceriiGp(pr, 0).fel, "nestiut", String(pr));
    }
  });
});

describe("starea de la serviciul web: state + status", () => {
  const citeste = (state: string, status: string | null, inchide: InchidereGp = "nu", inainte: StarePlataGp = "trimisa") =>
    citireaStariiGp({ state, status }, { inchide, inainte });
  const stare = (r: ReturnType<typeof citeste>) => (r.fel === "citita" ? r.citire.stare : "nelamurit");

  it("CAPTURED 7/8: platita, nimic intors; alt state: nelamurit", () => {
    for (const st of ["7", "8"]) assert.deepEqual(citeste(st, "CAPTURED"), { fel: "citita", citire: { stare: "platita", intors: "nimic", partiala: false, motiv: "CAPTURED" } });
    for (const st of ["1", "4", "9", "11", "12", "211"]) assert.equal(stare(citeste(st, "CAPTURED")), "nelamurit", st);
  });

  it("prescurtarile din anexa 3 se citesc ca numele intregi", () => {
    assert.equal(stare(citeste("8", "CA")), "platita");
    assert.equal(stare(citeste("4", "PC")), "preautorizata");
    assert.equal(stare(citeste("13", "UP")), "respinsa");
    assert.equal(stare(citeste("1", "PA")), "trimisa");
    assert.equal(statusIntregGp("RF"), "REFUNDED");
    assert.equal(statusIntregGp(null), "");
  });

  it("toate cele opt prescurtari, cu spatii ori rand nou in jur, se citesc ca numele intregi", () => {
    /* Gasite la proba mutatiilor (07.12.2026): numai patru prescurtari erau probate, iar curatarea spatiilor deloc. */
    const TOATE: [string, string][] = [
      ["PA", "PENDING_AUTHORIZATION"], ["UP", "UNPAID"], ["PC", "PENDING_CAPTURE"], ["RE", "REVERSED"],
      ["CA", "CAPTURED"], ["PJ", "PENDING_ADJUSTMENT"], ["PP", "PARTIAL_PAYMENT"], ["RF", "REFUNDED"],
    ];
    for (const [scurt, intreg] of TOATE) {
      assert.equal(statusIntregGp(scurt), intreg, scurt);
      assert.equal(statusIntregGp(` ${scurt}\n`), intreg, scurt);
      assert.equal(statusIntregGp(intreg), intreg, intreg);
    }
    assert.equal(stare(citeste("5", "RE")), "respinsa");
  });

  it("PARTIAL_PAYMENT: platita, in parte, nu stim cat s-a intors; REFUNDED 11/12: intoarsa toata", () => {
    for (const st of ["7", "8", "11", "12"]) {
      assert.deepEqual(citeste(st, "PARTIAL_PAYMENT"), { fel: "citita", citire: { stare: "platita", intors: "nestiut", partiala: true, motiv: "PARTIAL_PAYMENT" } });
    }
    for (const st of ["11", "12"]) assert.deepEqual(citeste(st, "REFUNDED", "nu", "platita"), { fel: "citita", citire: { stare: "platita", intors: "tot", partiala: false, motiv: "REFUNDED" } });
    assert.equal(stare(citeste("8", "REFUNDED")), "nelamurit");
    assert.equal(stare(citeste("4", "PARTIAL_PAYMENT")), "nelamurit");
  });

  it("PENDING_CAPTURE 4: preautorizata; pe un rand vazut platit: nelamurit", () => {
    assert.equal(stare(citeste("4", "PENDING_CAPTURE")), "preautorizata");
    assert.equal(stare(citeste("4", "PENDING_CAPTURE", "nu", "platita")), "nelamurit");
    assert.equal(stare(citeste("7", "PENDING_CAPTURE")), "nelamurit");
  });

  it("REVERSED 5/21: blocarea anulata (respinsa, „anulata la banca”); pe un rand vazut platit: intoarsa toata", () => {
    for (const st of ["5", "21"]) {
      assert.deepEqual(citeste(st, "REVERSED", "nu", "preautorizata"), { fel: "citita", citire: { stare: "respinsa", intors: "nimic", partiala: false, motiv: MOTIV_ANULATA_LA_BANCA_GP } });
      assert.deepEqual(citeste(st, "REVERSED", "nu", "platita"), { fel: "citita", citire: { stare: "platita", intors: "tot", partiala: false, motiv: "REVERSED" } });
    }
    assert.equal(stare(citeste("7", "REVERSED")), "nelamurit");
  });

  it("PENDING_AUTHORIZATION / UNPAID cu state 1: trimisa cat pagina e a clientului, altfel expirata", () => {
    for (const status of ["PENDING_AUTHORIZATION", "UNPAID"]) {
      assert.equal(stare(citeste("1", status, "nu")), "trimisa");
      assert.equal(stare(citeste("1", status, "intoarcere")), "expirata");
      assert.equal(stare(citeste("1", status, "timp")), "expirata");
    }
  });

  it("state 2 (3-D Secure): in_curs pana trece timpul; state 3 (autorizarea plecata): in_curs oricat ar fi trecut", () => {
    for (const status of ["PENDING_AUTHORIZATION", "UNPAID"]) {
      assert.equal(stare(citeste("2", status, "nu")), "in_curs");
      assert.equal(stare(citeste("2", status, "intoarcere")), "in_curs");
      assert.equal(stare(citeste("2", status, "timp")), "expirata");
      for (const inchide of ["nu", "intoarcere", "timp"] as const) assert.equal(stare(citeste("3", status, inchide)), "in_curs");
    }
  });

  it("UNPAID 6/13/14: respinsa; 20/21: expirata; aceleasi stari cu PENDING_AUTHORIZATION: nelamurit", () => {
    for (const st of ["6", "13", "14"]) {
      assert.deepEqual(citeste(st, "UNPAID"), { fel: "citita", citire: { stare: "respinsa", intors: "nimic", partiala: false, motiv: `UNPAID_${st}` } }, st);
    }
    for (const st of ["20", "21"]) {
      assert.deepEqual(citeste(st, "UNPAID"), { fel: "citita", citire: { stare: "expirata", intors: "nimic", partiala: false, motiv: `UNPAID_${st}` } }, st);
    }
    /* Prescurtarea din tabel da acelasi cod (cu numele intreg). */
    assert.deepEqual(citeste("13", "UP"), { fel: "citita", citire: { stare: "respinsa", intors: "nimic", partiala: false, motiv: "UNPAID_13" } });
    /* Starile 1-3 nu sunt inchideri: motivul ramane cuvantul bancii. */
    assert.equal((citeste("2", "UNPAID") as { citire: { motiv: string } }).citire.motiv, "UNPAID");
    for (const st of ["6", "13", "14", "20", "21", "4", "7"]) assert.equal(stare(citeste(st, "PENDING_AUTHORIZATION")), "nelamurit", st);
    for (const st of ["4", "5", "7", "8", "9", "10", "11", "12", "1000"]) assert.equal(stare(citeste(st, "UNPAID")), "nelamurit", st);
  });

  it("⚠ o citire fara bani pe un rand vazut platit ori blocat (fara anulare): nelamurit, nu „neplatita”", () => {
    for (const inainte of ["platita", "preautorizata"] as const) {
      assert.equal(stare(citeste("1", "UNPAID", "timp", inainte)), "nelamurit");
      assert.equal(stare(citeste("13", "UNPAID", "timp", inainte)), "nelamurit");
      assert.equal(stare(citeste("3", "PENDING_AUTHORIZATION", "timp", inainte)), "nelamurit");
    }
  });

  it("status lipsa, necunoscut ori PENDING_ADJUSTMENT, state nenumeric: nelamurit", () => {
    assert.equal(stare(citeste("8", null)), "nelamurit");
    assert.equal(stare(citeste("8", "")), "nelamurit");
    assert.equal(stare(citeste("8", "DISBURSED")), "nelamurit");
    assert.equal(stare(citeste("8", "PENDING_ADJUSTMENT")), "nelamurit");
    assert.equal(stare(citeste("x", "CAPTURED")), "nelamurit");
    assert.equal(stare(citeste("", "CAPTURED")), "nelamurit");
  });

  it("motivul nelamuririi spune ce lipseste; un state care nu e scris numai din cifre nu se citeste ca numar", () => {
    /* Gasite la proba mutatiilor (07.12.2026): `Number(" 7")` e 7, deci un state cu spatii ori „7.0” ar fi trecut drept 7. */
    const mesaj = (r: ReturnType<typeof citeste>) => (r.fel === "nelamurit" ? r.mesaj : "");
    assert.equal(mesaj(citeste("8", null)), "banca n-a spus status-ul platii");
    assert.equal(mesaj(citeste("8", "  ")), "banca n-a spus status-ul platii");
    for (const state of ["x", "", " 7", "7.0", "0x7", "1e1", "12345"]) {
      assert.equal(mesaj(citeste(state, "CAPTURED")), "state nu e un numar", JSON.stringify(state));
    }
  });
});

describe("trecerea intre stari", () => {
  it("platita bate orice si ramane; preautorizata iese numai spre platita ori respinsa; respinsa si expirata nu se redeschid", () => {
    for (const a of STARI_PLATA_GP) {
      assert.equal(treceLaGp(a, "platita"), "platita");
      assert.equal(treceLaGp("platita", a), "platita");
      assert.equal(treceLaGp(a, "preautorizata"), a === "platita" ? "platita" : "preautorizata");
    }
    assert.equal(treceLaGp("preautorizata", "respinsa"), "respinsa");
    assert.equal(treceLaGp("preautorizata", "expirata"), "preautorizata");
    assert.equal(treceLaGp("preautorizata", "trimisa"), "preautorizata");
    assert.equal(treceLaGp("respinsa", "trimisa"), "respinsa");
    assert.equal(treceLaGp("respinsa", "expirata"), "respinsa");
    assert.equal(treceLaGp("expirata", "in_curs"), "expirata");
    assert.equal(treceLaGp("expirata", "respinsa"), "respinsa");
    assert.equal(treceLaGp("trimisa", "in_curs"), "in_curs");
    assert.equal(treceLaGp("in_curs", "trimisa"), "in_curs");
    assert.equal(treceLaGp("creata", "eroare"), "eroare");
    assert.equal(treceLaGp("eroare", "trimisa"), "trimisa");
  });

  it("trimisa ori in curs trec la respinsa ori expirata (3-D Secure refuzat ori parasit)", () => {
    /* Gasite la proba mutatiilor (07.12.2026): rangul starilor inchise nu era probat peste in_curs. */
    for (const de of ["trimisa", "in_curs"] as const) {
      assert.equal(treceLaGp(de, "respinsa"), "respinsa", de);
      assert.equal(treceLaGp(de, "expirata"), "expirata", de);
    }
  });
});

describe("erorile semnate ale serviciului web", () => {
  it("la intrebare: 15 negasita, 11/31 date respinse, 25 fara serviciu, restul nestiut", () => {
    assert.equal(sensulEroriiLaIntrebareGp(15), "negasita");
    assert.equal(sensulEroriiLaIntrebareGp(11), "chei_refuzate");
    assert.equal(sensulEroriiLaIntrebareGp(31), "chei_refuzate");
    assert.equal(sensulEroriiLaIntrebareGp(25), "fara_serviciu");
    for (const pr of [1, 3, 14, 20, 26, 80, 1000]) assert.equal(sensulEroriiLaIntrebareGp(pr), "nestiut", String(pr));
  });

  it("la rambursare: refuz dovedit numai pentru codurile care spun ca nu s-a facut nimic; 80 si tehnicele: nestiut", () => {
    for (const pr of [1, 2, 3, 4, 5, 6, 11, 15, 18, 20, 25, 31]) assert.equal(sensulEroriiLaRambursareGp(pr), "refuz", String(pr));
    for (const pr of [0, 14, 17, 26, 80, 1000, 7]) assert.equal(sensulEroriiLaRambursareGp(pr), "nestiut", String(pr));
  });
});

describe("regula despre bani", () => {
  const ID = "3f2b8c1e-5d4a-4e7b-9c2d-1a2b3c4d5e6f";
  const comanda = (o: Partial<NonNullable<ComandaPentruBaniGp>> = {}): ComandaPentruBaniGp => ({
    status: "pending", payment_status: "pending", payment_method: "gpwebpay", total: "24.13", gpwebpay_order_id: null, ...o,
  });
  const decide = (o: Partial<Parameters<typeof hotarasteBaniiGp>[0]> = {}) => hotarasteBaniiGp({
    stare: "platita", idPlata: ID, sumaCerutaBani: 2413, intors: "nimic", partiala: false, numarContestat: false, comanda: comanda(), ...o,
  });

  it("incasata intreaga, pe comanda in regula: se marcheaza platita", () => {
    assert.deepEqual(decide(), { fel: "marcheaza_platita" });
  });

  it("starile fara bani: nimic", () => {
    for (const stare of ["creata", "trimisa", "in_curs", "respinsa", "expirata", "eroare"] as const) assert.deepEqual(decide({ stare }), { fel: "nimic" });
  });

  it("deja platita prin plata asta: deja_platita; prin alta plata GP: plata_dubla; altfel: platita_altfel", () => {
    assert.deepEqual(decide({ comanda: comanda({ payment_status: "paid", gpwebpay_order_id: ID }) }), { fel: "deja_platita" });
    assert.deepEqual(decide({ stare: "preautorizata", comanda: comanda({ payment_status: "paid", gpwebpay_order_id: ID }) }), { fel: "nimic" });
    assert.deepEqual(decide({ comanda: comanda({ payment_status: "paid", gpwebpay_order_id: "alta" }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
    assert.deepEqual(decide({ comanda: comanda({ payment_status: "paid" }) }), { fel: "semnaleaza", motiv: "platita_altfel" });
    assert.deepEqual(decide({ comanda: comanda({ payment_status: "refunded", gpwebpay_order_id: "alta" }) }), { fel: "semnaleaza", motiv: "plata_dubla" });
  });

  it("comanda anulata, stearsa, cu alta metoda ori alt total: nu se marcheaza, se spune", () => {
    assert.deepEqual(decide({ comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    /* Gasita la proba mutatiilor (07.12.2026): o comanda trecuta la „Rambursata” e tot o comanda inchisa. */
    assert.deepEqual(decide({ comanda: comanda({ status: "refunded" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    assert.deepEqual(decide({ comanda: null }), { fel: "semnaleaza", motiv: "comanda_stearsa" });
    assert.deepEqual(decide({ comanda: comanda({ payment_method: "card" }) }), { fel: "semnaleaza", motiv: "alta_metoda" });
    assert.deepEqual(decide({ comanda: comanda({ total: "24.14" }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
    assert.deepEqual(decide({ comanda: comanda({ total: null }) }), { fel: "semnaleaza", motiv: "suma_diferita" });
  });

  it("⚠⚠ banii intorsi (ori nu stim cati) nu mai incaseaza comanda; intoarsa toata nu mai cere nimic", () => {
    assert.deepEqual(decide({ intors: "nestiut" }), { fel: "bani_intorsi" });
    assert.deepEqual(decide({ intors: "tot" }), { fel: "bani_intorsi" });
    assert.deepEqual(decide({ intors: "tot", comanda: null }), { fel: "bani_intorsi" });
    assert.deepEqual(decide({ intors: "tot", comanda: comanda({ status: "cancelled" }) }), { fel: "bani_intorsi" });
    assert.deepEqual(decide({ intors: "tot", comanda: comanda({ payment_status: "paid", gpwebpay_order_id: "alta" }) }), { fel: "bani_intorsi" });
    /* Intoarsa toata, dar comanda e platita chiar prin plata asta: ramane „deja platita” (caseta arata banii intorsi). */
    assert.deepEqual(decide({ intors: "tot", comanda: comanda({ payment_status: "paid", gpwebpay_order_id: ID }) }), { fel: "deja_platita" });
  });

  it("⚠ plata partiala nu inchide comanda: se spune", () => {
    assert.deepEqual(decide({ partiala: true, intors: "nestiut" }), { fel: "semnaleaza", motiv: "plata_partiala" });
  });

  it("⚠ numarul contestat (PRCODE 14 la pornire): banii nu marcheaza singuri comanda, oricare ar fi ea", () => {
    assert.deepEqual(decide({ numarContestat: true }), { fel: "semnaleaza", motiv: "numar_contestat" });
    assert.deepEqual(decide({ numarContestat: true, stare: "preautorizata" }), { fel: "semnaleaza", motiv: "numar_contestat" });
    assert.deepEqual(decide({ numarContestat: true, stare: "expirata" }), { fel: "nimic" });
  });

  it("pre-autorizata pe comanda in regula: asteapta incasarea; pe comanda cu probleme: se spune", () => {
    assert.deepEqual(decide({ stare: "preautorizata" }), { fel: "asteapta_incasarea" });
    assert.deepEqual(decide({ stare: "preautorizata", comanda: comanda({ status: "cancelled" }) }), { fel: "semnaleaza", motiv: "comanda_anulata" });
    /* Blocarea nu are bani intorsi: „tot” pe o pre-autorizare nu inseamna nimic. */
    assert.deepEqual(decide({ stare: "preautorizata", intors: "tot" }), { fel: "asteapta_incasarea" });
  });

  it("intors dupa o citire noua: „tot” ramane; „nimic” vindeca „nestiut”", () => {
    assert.equal(intorsDupaCitireGp("tot", "nimic"), "tot");
    assert.equal(intorsDupaCitireGp("tot", "nestiut"), "tot");
    assert.equal(intorsDupaCitireGp("nestiut", "nimic"), "nimic");
    assert.equal(intorsDupaCitireGp("nimic", "nestiut"), "nestiut");
    assert.equal(intorsDupaCitireGp("nimic", "tot"), "tot");
  });

  it("intoarsa toata e numai o plata incasata din care s-au intors toti banii", () => {
    /* Gasita la proba mutatiilor (07.12.2026). */
    assert.equal(intoarsaToata({ stare: "platita", intors_bani: 2413, suma_bani: 2413 }), true);
    assert.equal(intoarsaToata({ stare: "respinsa", intors_bani: 2413, suma_bani: 2413 }), false);
    assert.equal(intoarsaToata({ stare: "preautorizata", intors_bani: "2413", suma_bani: "2413" }), false);
    assert.equal(intoarsaToata({ stare: "platita", intors_bani: 100, suma_bani: 2413 }), false);
    assert.equal(intoarsaToata({ stare: "platita", intors_bani: null, suma_bani: 2413 }), false);
  });

  it("lei in bani, cu rotunjire", () => {
    assert.equal(inBani("24.13"), 2413);
    assert.equal(inBani(0.1 + 0.2), 30);
    /* Gasita la proba mutatiilor (07.12.2026): rotunjirea in jos ar fi taiat un ban din sumele scrise inexact in binar. */
    for (const [lei, bani] of [[19.99, 1999], ["0.29", 29], [0.57, 57], [1.15, 115], ["4.35", 435]] as const) {
      assert.equal(inBani(lei), bani, String(lei));
    }
    assert.equal(Number.isNaN(inBani("x")), true);
  });
});

describe("socoteala tacerilor si cuvintele", () => {
  it("trei taceri la rand opresc rularea; un raspuns rupe sirul", () => {
    const s = socotealaTacerilorGp();
    s.tace(); s.tace(); s.raspunde(); s.tace(); s.tace();
    assert.equal(s.oprit(), false);
    s.tace();
    assert.equal(s.oprit(), true);
  });

  it("fiecare stare are eticheta; codurile si status-urile au cuvinte, cu codul in paranteza", () => {
    for (const s of STARI_PLATA_GP) assert.ok(ETICHETA_STARE_GP[s]);
    assert.equal(motivGpInCuvinte("GP_50_0"), "clientul a renunțat (PRCODE 50, SRCODE 0)");
    assert.equal(motivGpInCuvinte("GP_30_3000"), "refuzată de banca clientului (PRCODE 30, SRCODE 3000)");
    assert.equal(motivGpInCuvinte("GP_9999_1"), "PRCODE 9999, SRCODE 1");
    assert.equal(motivGpInCuvinte(MOTIV_ANULATA_LA_BANCA_GP), "blocarea a fost anulată la bancă");
    assert.equal(motivGpInCuvinte("CAPTURED"), "bani încasați (CAPTURED)");
    assert.equal(motivGpInCuvinte("UNPAID_13"), "refuzată (autentificarea ori autorizarea nu a reușit) (UNPAID, state 13)");
    assert.equal(motivGpInCuvinte("UNPAID_20"), "clientul a renunțat pe pagina băncii (UNPAID, state 20)");
    assert.equal(motivGpInCuvinte("UNPAID_99"), "neplătită (UNPAID, state 99)");
    assert.equal(motivGpInCuvinte(""), "");
    assert.equal(statusGpInCuvinte("XYZ"), "stare necunoscută (XYZ)");
  });

  it("o stare e numai una din lista, scrisa exact", () => {
    /* Gasita la proba mutatiilor (07.12.2026): caseta platii se sprijina pe ea ca sa nu ia un text oarecare drept stare. */
    for (const s of STARI_PLATA_GP) assert.equal(esteStareGp(s), true, s);
    for (const v of ["", "PLATITA", "platita ", null, 3, undefined]) assert.equal(esteStareGp(v), false, String(v));
  });

  it("fiecare status al bancii are cuvintele lui; prescurtarea se spune ca numele intreg", () => {
    /* Gasita la proba mutatiilor (07.12.2026): o pre-autorizare spusa „bani incasati” ar fi trimis comanda fara bani. */
    assert.equal(statusGpInCuvinte("PENDING_AUTHORIZATION"), "plată pornită, încă neautorizată (PENDING_AUTHORIZATION)");
    assert.equal(statusGpInCuvinte("UNPAID"), "neplătită (UNPAID)");
    assert.equal(statusGpInCuvinte("PENDING_CAPTURE"), "pre-autorizată, bani blocați (PENDING_CAPTURE)");
    assert.equal(statusGpInCuvinte("CAPTURED"), "bani încasați (CAPTURED)");
    assert.equal(statusGpInCuvinte("PARTIAL_PAYMENT"), "încasată ori rambursată în parte (PARTIAL_PAYMENT)");
    assert.equal(statusGpInCuvinte("REFUNDED"), "rambursată integral (REFUNDED)");
    assert.equal(statusGpInCuvinte("REVERSED"), "blocare anulată (REVERSED)");
    assert.equal(statusGpInCuvinte("PENDING_ADJUSTMENT"), "în așteptarea sumei finale (PENDING_ADJUSTMENT)");
    assert.equal(statusGpInCuvinte("PC"), statusGpInCuvinte("PENDING_CAPTURE"));
    assert.equal(statusGpInCuvinte(null), "stare nespusă de bancă");
  });

  it("codul refuzului citit de la serviciul web poarta numele intreg al status-ului", () => {
    /* Gasita la proba mutatiilor (07.12.2026): cu prescurtarea bancii, „UP_20” nu mai avea cuvinte in panou. */
    assert.equal(codRefuzWsGp("UP", "13"), "UNPAID_13");
    assert.equal(codRefuzWsGp("UNPAID", "6"), "UNPAID_6");
    assert.equal(motivGpInCuvinte(codRefuzWsGp("UP", "20")), "clientul a renunțat pe pagina băncii (UNPAID, state 20)");
  });

  it("etichetele starilor sunt toate diferite; pre-autorizata spune ca banii sunt de incasat", () => {
    /* Gasita la proba mutatiilor (07.12.2026). */
    assert.equal(new Set(Object.values(ETICHETA_STARE_GP)).size, STARI_PLATA_GP.length);
    assert.match(ETICHETA_STARE_GP.preautorizata, /de încasat/);
  });
});
