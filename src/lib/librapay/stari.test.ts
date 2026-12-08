import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ETICHETA_MOTIV_LIBRAPAY, ETICHETA_STARE_LIBRAPAY, FEREASTRA_PROASPETIMII_MS, HOTARARI_LIBRAPAY, STARI_PLATA_LIBRAPAY,
  esteStareLibrapay, explicatieRc, felulMesajului, hotarasteBanii, inBani, intorsDupaAnulare, motivPentruClient,
  toataIntoarsa, treceLaLibrapay, type ComandaPentruBani, type DecizieBani, type StarePlataLibrapay,
} from "./stari";

const ORDIN = "1362123456789";
const MINUT = 60_000;

const COMANDA_BUNA: NonNullable<ComandaPentruBani> = {
  status: "pending", payment_status: "unpaid", payment_method: "librapay", total: 76.95, librapay_order: null,
};

type Intrare = Parameters<typeof hotarasteBanii>[0];
const cere = (peste: Partial<Intrare> = {}): DecizieBani => hotarasteBanii({
  ordin: ORDIN, sumaCerutaBani: 7695, monedaCeruta: "RON", sumaAprobataBani: 7695, monedaAprobata: "RON",
  intorsBani: 0, varstaMs: 5 * MINUT, comanda: COMANDA_BUNA, ...peste,
});
const nelegata = (motiv: string, tacut = false) => ({ fel: "nelegata", motiv, tacut });

describe("felul mesajului", () => {
  const fel = (trtype: string, action: string, rc: string) => felulMesajului({ trtype, action, rc });

  test("⚠⚠ aprobare numai cu toate trei: TRTYPE 0, ACTION 0 si RC 00", () => {
    assert.equal(fel("0", "0", "00"), "aprobare");
    assert.equal(fel(" 0 ", " 0 ", " 00 "), "aprobare");
  });

  test("⚠⚠ aprobat dupa un camp si respins dupa altul nu e nici aprobare, nici refuz", () => {
    assert.equal(fel("0", "0", "05"), "contradictoriu");
    assert.equal(fel("0", "0", ""), "contradictoriu");
    assert.equal(fel("0", "2", "00"), "contradictoriu");
    assert.equal(fel("0", "3", "00"), "contradictoriu");
    assert.equal(fel("0", "", "00"), "contradictoriu");
    /* Fara TRTYPE nu stim ce fel de operatie a fost „aprobata”. */
    assert.equal(fel("", "0", "00"), "contradictoriu");
    assert.equal(fel("", "0", "51"), "contradictoriu");
    assert.equal(fel("", "", "00"), "contradictoriu");
  });

  test("refuzul: respinsa, eroare de procesare, timp expirat (campuri goale, RC 990)", () => {
    assert.equal(fel("0", "2", "51"), "refuz");
    assert.equal(fel("0", "3", "96"), "refuz");
    assert.equal(fel("0", "2", ""), "refuz");
    assert.equal(fel("0", "", "19"), "refuz");
    assert.equal(fel("", "", "990"), "refuz");
    assert.equal(fel("", "2", "51"), "refuz");
    assert.equal(fel("0", "", ""), "refuz");
    assert.equal(fel("0", "7", "51"), "refuz");
  });

  test("ACTION 1 e un duplicat, orice ar spune RC", () => {
    assert.equal(fel("0", "1", "00"), "duplicat");
    assert.equal(fel("0", "1", "94"), "duplicat");
    assert.equal(fel("", "1", ""), "duplicat");
  });

  test("⚠⚠ o incasare ori o anulare REUSITA (ACTION 0, RC 00) nu e niciodata o aprobare de plata", () => {
    assert.equal(fel("21", "0", "00"), "incasare");
    assert.equal(fel("24", "0", "00"), "anulare_totala");
    assert.equal(fel("25", "0", "00"), "anulare_partiala");
    for (const trtype of ["21", "24", "25"]) {
      assert.equal(fel(trtype, "2", "05"), "operatie_esuata", trtype);
      assert.equal(fel(trtype, "0", "05"), "operatie_esuata", trtype);
      assert.equal(fel(trtype, "1", "00"), "operatie_esuata", trtype);
    }
  });

  test("alt TRTYPE decat cele stiute nu se aplica, nici cand „a reusit”", () => {
    for (const trtype of ["1", "00", "22", "34", "x", "-0", "0.0", "021"]) assert.equal(fel(trtype, "0", "00"), "necunoscut", trtype);
  });
});

describe("starea", () => {
  test("autorizata e finala si bate orice", () => {
    for (const s of STARI_PLATA_LIBRAPAY) {
      assert.equal(treceLaLibrapay("autorizata", s), "autorizata", s);
      assert.equal(treceLaLibrapay(s, "autorizata"), "autorizata", s);
    }
  });

  test("⚠ un refuz nu e final: aprobarea de dupa il inlocuieste; expirarea nu-l sterge", () => {
    assert.equal(treceLaLibrapay("respinsa", "autorizata"), "autorizata");
    assert.equal(treceLaLibrapay("respinsa", "expirata"), "respinsa");
    assert.equal(treceLaLibrapay("respinsa", "respinsa"), "respinsa");
  });

  test("expirata e a noastra: o veste adevarata o inlocuieste", () => {
    assert.equal(treceLaLibrapay("creata", "expirata"), "expirata");
    assert.equal(treceLaLibrapay("expirata", "respinsa"), "respinsa");
    assert.equal(treceLaLibrapay("expirata", "autorizata"), "autorizata");
    assert.equal(treceLaLibrapay("expirata", "expirata"), "expirata");
  });

  test("nimic nu se intoarce la „creata”", () => {
    for (const s of STARI_PLATA_LIBRAPAY) assert.equal(treceLaLibrapay(s, "creata"), s, s);
  });

  test("starile si hotararile sunt cele din migratie", () => {
    assert.deepEqual([...STARI_PLATA_LIBRAPAY], ["creata", "autorizata", "respinsa", "expirata"]);
    assert.deepEqual([...HOTARARI_LIBRAPAY], ["in_lucru", "marcata", "de_marcat", "nelegata"]);
    assert.equal(esteStareLibrapay("autorizata"), true);
    assert.equal(esteStareLibrapay("platita"), false);
    assert.equal(esteStareLibrapay(null), false);
    for (const s of STARI_PLATA_LIBRAPAY) assert.ok(ETICHETA_STARE_LIBRAPAY[s as StarePlataLibrapay]);
  });
});

describe("regula despre bani", () => {
  test("aprobare proaspata, pe comanda neschimbata: se marcheaza platita", () => {
    assert.deepEqual(cere(), { fel: "marcheaza_platita" });
  });

  test("⚠ suma aprobata difera de cea ceruta, e in alta moneda ori nu se poate citi: nu se marcheaza", () => {
    assert.deepEqual(cere({ sumaAprobataBani: 7694 }), nelegata("alta_suma"));
    assert.deepEqual(cere({ sumaAprobataBani: 76950 }), nelegata("alta_suma"));
    assert.deepEqual(cere({ sumaAprobataBani: null }), nelegata("alta_suma"));
    assert.deepEqual(cere({ monedaAprobata: "EUR" }), nelegata("alta_suma"));
    assert.deepEqual(cere({ monedaAprobata: "" }), nelegata("alta_suma"));
    assert.deepEqual(cere({ monedaAprobata: "ron" }), { fel: "marcheaza_platita" });
  });

  test("comanda stearsa: nu avem ce marca", () => {
    assert.deepEqual(cere({ comanda: null }), nelegata("comanda_stearsa"));
  });

  test("⚠ comanda deja platita prin altceva: plata in plus; platita chiar prin plata asta: nimic", () => {
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_status: "paid", librapay_order: "999123456789" } }), nelegata("plata_in_plus"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_status: "paid", librapay_order: null } }), nelegata("plata_in_plus"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_status: "refunded", librapay_order: null } }), nelegata("plata_in_plus"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_status: "paid", librapay_order: ORDIN } }), { fel: "deja_platita" });
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_status: "refunded", librapay_order: ORDIN } }), { fel: "deja_platita" });
  });

  test("⚠ comanda anulata ori rambursata nu se marcheaza platita", () => {
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, status: "cancelled" } }), nelegata("comanda_anulata"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, status: "refunded" } }), nelegata("comanda_anulata"));
  });

  test("comanda cu alta metoda de plata intre timp nu se marcheaza", () => {
    for (const metoda of ["ramburs", "payu", "netopia", null, ""]) {
      assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, payment_method: metoda } }), nelegata("alta_metoda"), String(metoda));
    }
  });

  test("⚠ totalul comenzii s-a schimbat dupa pornirea platii: nu se marcheaza", () => {
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, total: 80 } }), nelegata("total_schimbat"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, total: "76.94" } }), nelegata("total_schimbat"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, total: null } }), nelegata("total_schimbat"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, total: "abc" } }), nelegata("total_schimbat"));
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, total: "76.95" } }), { fel: "marcheaza_platita" });
  });

  test("⚠⚠ orice ban intors opreste marcarea: o parte, toti, ori „nu stim cat”", () => {
    assert.deepEqual(cere({ intorsBani: 1 }), nelegata("bani_intorsi"));
    assert.deepEqual(cere({ intorsBani: null }), nelegata("bani_intorsi"));
    assert.deepEqual(cere({ intorsBani: NaN }), nelegata("bani_intorsi"));
    assert.deepEqual(cere({ intorsBani: -1 }), nelegata("bani_intorsi"));
    /* Intorsi TOTI: plata nu mai are ce cere, deci nici nu mai striga. */
    assert.deepEqual(cere({ intorsBani: 7695 }), nelegata("bani_intorsi", true));
    assert.deepEqual(cere({ intorsBani: 9000 }), nelegata("bani_intorsi", true));
  });

  test("banii intorsi toti: nici plata in plus, nici comanda stearsa ori anulata nu se mai semnaleaza", () => {
    assert.deepEqual(cere({ intorsBani: 7695, comanda: null }), nelegata("bani_intorsi", true));
    assert.deepEqual(cere({ intorsBani: 7695, comanda: { ...COMANDA_BUNA, payment_status: "paid", librapay_order: "999123456789" } }), nelegata("bani_intorsi", true));
    assert.deepEqual(cere({ intorsBani: 7695, comanda: { ...COMANDA_BUNA, status: "cancelled" } }), nelegata("bani_intorsi", true));
    /* Platita chiar prin plata asta ramane „deja platita”: ce se intampla cu comanda dupa o anulare hotaraste omul. */
    assert.deepEqual(cere({ intorsBani: 7695, comanda: { ...COMANDA_BUNA, payment_status: "paid", librapay_order: ORDIN } }), { fel: "deja_platita" });
  });

  test("⚠⚠ vestea tarzie nu marcheaza: peste fereastra, cu varsta negativa ori necitibila", () => {
    assert.deepEqual(cere({ varstaMs: FEREASTRA_PROASPETIMII_MS }), { fel: "marcheaza_platita" });
    assert.deepEqual(cere({ varstaMs: 0 }), { fel: "marcheaza_platita" });
    assert.deepEqual(cere({ varstaMs: FEREASTRA_PROASPETIMII_MS + 1 }), nelegata("veste_tarzie"));
    assert.deepEqual(cere({ varstaMs: 30 * 24 * 3600_000 }), nelegata("veste_tarzie"));
    assert.deepEqual(cere({ varstaMs: NaN }), nelegata("veste_tarzie"));
    assert.deepEqual(cere({ varstaMs: -1 }), nelegata("veste_tarzie"));
    assert.deepEqual(cere({ varstaMs: Infinity }), nelegata("veste_tarzie"));
  });

  test("fereastra e de trei ore (drumul cinstit cel mai lung incape; o zi, nu)", () => {
    assert.equal(FEREASTRA_PROASPETIMII_MS, 3 * 3600_000);
  });

  test("ordinea garzilor: motivul spus e cel mai aproape de ce are omul de facut", () => {
    /* Suma inaintea oricarei alte judecati. */
    assert.deepEqual(cere({ sumaAprobataBani: 1, comanda: null, varstaMs: 1e12 }), nelegata("alta_suma"));
    /* Comanda anulata se spune inaintea vestii tarzii. */
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, status: "cancelled" }, varstaMs: 1e12 }), nelegata("comanda_anulata"));
    /* Plata in plus inaintea comenzii anulate. */
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, status: "cancelled", payment_status: "paid" } }), nelegata("plata_in_plus"));
    /* Banii intorsi in parte se spun inaintea vestii tarzii. */
    assert.deepEqual(cere({ intorsBani: 100, varstaMs: 1e12 }), nelegata("bani_intorsi"));
  });

  test("fiecare motiv are cuvintele lui pentru caseta platii", () => {
    for (const motiv of ["alta_suma", "comanda_stearsa", "plata_in_plus", "comanda_anulata", "alta_metoda", "total_schimbat", "bani_intorsi", "veste_tarzie"] as const) {
      assert.ok(ETICHETA_MOTIV_LIBRAPAY[motiv].length > 5, motiv);
    }
  });
});

describe("⚠⚠ „anulata -> platita -> banii intorsi -> reactivata”: plata veche nu mai incaseaza comanda", () => {
  /*
   * Povestea, pe zile:
   *   1. comanda e anulata, iar clientul apuca totusi sa plateasca (pagina LibraPay era deschisa);
   *   2. aprobarea soseste la timp: comanda fiind anulata, NU se marcheaza; plata ramane nelegata;
   *   3. comerciantul anuleaza plata in Internet Banking (banii se intorc la client);
   *   4. mai tarziu, comanda e reactivata (clientul a revenit, plateste altfel).
   * Aprobarea aceea, re-trimisa ori re-deschisa oricand dupa, nu are voie sa marcheze comanda platita.
   *
   * Paza are trei straturi; aici se probeaza cele doua care tin de regula. Al treilea (o plata nelegata nu se mai
   * judeca deloc) e al serverului si se probeaza acolo.
   */
  const reactivata: NonNullable<ComandaPentruBani> = { ...COMANDA_BUNA, status: "pending" };

  test("pasul 2: la aprobare, comanda anulata nu se marcheaza", () => {
    assert.deepEqual(cere({ comanda: { ...COMANDA_BUNA, status: "cancelled" } }), nelegata("comanda_anulata"));
  });

  test("stratul 1: daca LibraPay a anuntat anularea, banii intorsi opresc marcarea, oricat de proaspata ar fi vestea", () => {
    const dupaAnulare = intorsDupaAnulare({ sumaBani: 7695, intorsBani: 0, totala: true });
    assert.equal(dupaAnulare, 7695);
    assert.deepEqual(cere({ comanda: reactivata, intorsBani: dupaAnulare, varstaMs: 10 * MINUT }), nelegata("bani_intorsi", true));
    /* Si la o anulare partiala, a carei suma nu o stim. */
    const dupaPartiala = intorsDupaAnulare({ sumaBani: 7695, intorsBani: 0, totala: false });
    assert.equal(dupaPartiala, null);
    assert.deepEqual(cere({ comanda: reactivata, intorsBani: dupaPartiala, varstaMs: 10 * MINUT }), nelegata("bani_intorsi"));
  });

  test("stratul 2: daca LibraPay NU a anuntat anularea (nu stim ca s-a intors ceva), vestea veche tot nu marcheaza", () => {
    assert.deepEqual(cere({ comanda: reactivata, intorsBani: 0, varstaMs: 26 * 3600_000 }), nelegata("veste_tarzie"));
    assert.deepEqual(cere({ comanda: reactivata, intorsBani: 0, varstaMs: FEREASTRA_PROASPETIMII_MS + MINUT }), nelegata("veste_tarzie"));
  });

  test("⚠ de ce e nevoie si de al treilea strat: in fereastra, fara anulare anuntata, regula singura AR marca", () => {
    /* Comanda anulata si reactivata in aceeasi ora, cu plata anulata in banca fara nicio veste: regula nu are de unde sti. */
    assert.deepEqual(cere({ comanda: reactivata, intorsBani: 0, varstaMs: 40 * MINUT }), { fel: "marcheaza_platita" });
  });
});

describe("cat s-a intors", () => {
  test("anularea totala intoarce toata suma; cea partiala, „nu stim cat”", () => {
    assert.equal(intorsDupaAnulare({ sumaBani: 7695, intorsBani: 0, totala: true }), 7695);
    assert.equal(intorsDupaAnulare({ sumaBani: 7695, intorsBani: null, totala: true }), 7695);
    assert.equal(intorsDupaAnulare({ sumaBani: 7695, intorsBani: 0, totala: false }), null);
    assert.equal(intorsDupaAnulare({ sumaBani: 7695, intorsBani: null, totala: false }), null);
  });

  test("dupa o anulare totala, una partiala sosita apoi nu mai face suma „nestiuta”", () => {
    assert.equal(intorsDupaAnulare({ sumaBani: 7695, intorsBani: 7695, totala: false }), 7695);
  });

  test("⚠ „toti banii” numai cand stim suma si ea acopera plata", () => {
    assert.equal(toataIntoarsa({ sumaBani: 7695, intorsBani: 7695 }), true);
    assert.equal(toataIntoarsa({ sumaBani: 7695, intorsBani: 8000 }), true);
    assert.equal(toataIntoarsa({ sumaBani: 7695, intorsBani: 7694 }), false);
    assert.equal(toataIntoarsa({ sumaBani: 7695, intorsBani: 0 }), false);
    assert.equal(toataIntoarsa({ sumaBani: 7695, intorsBani: null }), false);
    assert.equal(toataIntoarsa({ sumaBani: 0, intorsBani: 0 }), false);
  });
});

describe("cuvintele", () => {
  test("lei in bani, cu rotunjire; ce nu e numar e NaN", () => {
    assert.equal(inBani(76.95), 7695);
    assert.equal(inBani("24.13"), 2413);
    assert.equal(inBani(0.1 + 0.2), 30);
    assert.ok(Number.isNaN(inBani("abc")));
    assert.ok(Number.isNaN(inBani(undefined)));
  });

  test("codurile bancii: cele din manual si cele obisnuite; necunoscutele nu se inventeaza", () => {
    assert.equal(explicatieRc("51"), "fonduri insuficiente");
    assert.equal(explicatieRc("19"), "autentificare eșuată");
    assert.equal(explicatieRc(" 54 "), "card expirat");
    assert.equal(explicatieRc("77"), null);
    assert.equal(explicatieRc(""), null);
    assert.equal(explicatieRc(null), null);
  });

  test("⚠ textele pentru cumparator sunt fara diacritice si spun ce poate face el", () => {
    for (const rc of ["51", "54", "990", "05", "", null, "xx"]) {
      const t = motivPentruClient(rc);
      assert.match(t, /^[ -~]+$/, String(rc));
      assert.ok(t.includes("alta metoda de plata"), t);
    }
    assert.ok(motivPentruClient("51").includes("fonduri insuficiente"));
    assert.ok(motivPentruClient("54").includes("expirat"));
  });
});
