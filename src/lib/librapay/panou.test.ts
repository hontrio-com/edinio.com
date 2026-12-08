import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { avertismenteLibrapay, plataPentruPanou, textIntrareLibrapay, type RandPentruPanou } from "./panou";
import { ETICHETA_MOTIV_LIBRAPAY, type MotivNelegare } from "./stari";

/*
 * CASETA PLATII LIBRAPAY din pagina comenzii: ce arata pentru fiecare stare a unei plati. Regula e pura
 * (`plataPentruPanou`), deci se masoara direct: eticheta, tonul, ce are omul de facut si cand apare butonul
 * „Am anulat plata la LibraPay”.
 */

const ACUM = "2026-12-05T10:00:00.000Z";

function rand(peste: Partial<RandPentruPanou> = {}): RandPentruPanou {
  return {
    id: "00000000-0000-4000-8000-000000000001", stare: "creata", hotarare: null, motiv: null, suma_bani: 2413, mediu: "live",
    ordin: "123000000001", rrn: null, rc: null, mesaj: null, created_at: ACUM, autorizata_la: null, formular_la: null,
    incasata_la: null, intors_la: null, intors_bani: 0, declarata_anulata_la: null, istoric: [], ...peste,
  };
}
const aprobata = (peste: Partial<RandPentruPanou> = {}) => rand({ stare: "autorizata", autorizata_la: ACUM, rrn: "124941080275", ...peste });
const NEPLATITA = { payment_status: "unpaid", status: "pending" };
const PLATITA = { payment_status: "paid", status: "confirmed" };

describe("plata neaprobata", () => {
  test("pornita: se spune daca clientul a ajuns ori nu pe pagina de plata", () => {
    const fara = plataPentruPanou(rand(), NEPLATITA);
    assert.equal(fara.eticheta, "Pornită, pagina de plată nedeschisă");
    assert.equal(fara.ton, "asteptare");
    const cu = plataPentruPanou(rand({ formular_la: ACUM }), NEPLATITA);
    assert.equal(cu.eticheta, "Clientul are pagina de plată");
    for (const p of [fara, cu]) {
      assert.equal(p.aComenzii || p.nelegata || p.inPlus || p.inVerificare || p.intoarsaIntegral || p.poateDeclara, false);
      assert.equal(p.indrumare, null);
      assert.equal(p.rrn, null);
    }
  });

  test("refuzata: codul bancii cu intelesul lui si mesajul LibraPay", () => {
    const p = plataPentruPanou(rand({ stare: "respinsa", rc: "51", mesaj: "Not sufficient funds" }), NEPLATITA);
    assert.equal(p.eticheta, "Refuzată");
    assert.equal(p.ton, "rau");
    assert.equal(p.refuz, "cod 51, fonduri insuficiente · „Not sufficient funds”");
    /* Un cod pe care nu il stim se arata gol-golut, fara un inteles inventat. */
    assert.equal(plataPentruPanou(rand({ stare: "respinsa", rc: "77" }), NEPLATITA).refuz, "cod 77");
    assert.equal(plataPentruPanou(rand({ stare: "respinsa" }), NEPLATITA).refuz, null);
  });

  test("neterminata (timpul a expirat ori nicio veste)", () => {
    const p = plataPentruPanou(rand({ stare: "expirata", rc: "990", mesaj: "Transaction timeout" }), NEPLATITA);
    assert.equal(p.eticheta, "Neterminată");
    assert.equal(p.ton, "neutru");
    assert.equal(p.refuz, "cod 990, timpul pentru plată a expirat · „Transaction timeout”");
    assert.equal(p.poateDeclara, false);
  });
});

describe("plata care a platit comanda", () => {
  test("⚠ aprobarea e o pre-autorizare: caseta spune ca banii trebuie incasati din Internet Banking", () => {
    const p = plataPentruPanou(aprobata({ hotarare: "marcata" }), PLATITA);
    assert.equal(p.eticheta, "Aprobată");
    assert.equal(p.ton, "bun");
    assert.equal(p.aComenzii, true);
    assert.equal(p.rrn, "124941080275");
    assert.match(p.indrumare!, /pre-autorizare/);
    assert.match(p.indrumare!, /Internet Banking, la LibraPay/);
    assert.match(p.indrumare!, /30 de zile/);
    assert.equal(p.poateDeclara, false, "plata comenzii nu se declara anulata de aici");
    assert.equal(p.nelegata, false);
  });

  test("dupa ce LibraPay anunta incasarea, indrumarea dispare", () => {
    const p = plataPentruPanou(aprobata({ hotarare: "marcata", incasata_la: ACUM }), PLATITA);
    assert.equal(p.indrumare, null);
    assert.equal(p.incasataLa, ACUM);
    assert.equal(p.ton, "bun");
  });

  test("⚠ o anulare anuntata dupa: comanda ramane platita in Edinio, iar caseta cere o hotarare", () => {
    const totala = plataPentruPanou(aprobata({ hotarare: "marcata", intors_bani: 2413, intors_la: ACUM }), PLATITA);
    assert.equal(totala.eticheta, "Aprobată, apoi anulată la LibraPay");
    assert.equal(totala.ton, "asteptare");
    assert.equal(totala.intoarsaIntegral, true);
    assert.match(totala.indrumare!, /anulează comanda ori marcheaz-o rambursată/);
    assert.equal(totala.poateDeclara, false);

    const partiala = plataPentruPanou(aprobata({ hotarare: "marcata", intors_bani: null, intors_la: ACUM }), PLATITA);
    assert.equal(partiala.eticheta, "Aprobată");
    assert.equal(partiala.ton, "asteptare");
    assert.equal(partiala.anulareNeclara, true);
    assert.equal(partiala.intoarsaIntegral, false, "„nu stim cat s-a intors” nu e „toti banii”");
    assert.match(partiala.indrumare!, /anulare parțială/);
  });
});

describe("plata aprobata si nelegata de comanda", () => {
  const MOTIVE = Object.keys(ETICHETA_MOTIV_LIBRAPAY) as MotivNelegare[];

  test("fiecare motiv isi spune pricina si ce e de facut; butonul de declarat apare", () => {
    assert.equal(MOTIVE.length, 8);
    for (const motiv of MOTIVE) {
      const p = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv }), NEPLATITA);
      assert.equal(p.nelegata, true, motiv);
      assert.equal(p.poateDeclara, true, motiv);
      assert.equal(p.aComenzii, false, motiv);
      assert.equal(p.motiv, ETICHETA_MOTIV_LIBRAPAY[motiv], motiv);
      assert.ok(p.indrumare && p.indrumare.includes("Internet Banking, la LibraPay"), motiv);
      assert.equal(p.inPlus, motiv === "plata_in_plus", motiv);
      assert.equal(p.eticheta, motiv === "plata_in_plus" ? "Plată în plus" : "Aprobată, nelegată de comandă", motiv);
      assert.equal(p.ton, motiv === "plata_in_plus" ? "rau" : "asteptare", motiv);
    }
  });

  /* Gasit la proba din 06.12.2026: „daca pastrezi banii, marcheaza comanda de mana”, fara un cuvant despre incasare. */
  test("⚠⚠ PRE-AUTORIZARE: orice indrumare care trimite la marcarea de mana spune si INCASAREA banilor", () => {
    let cuMarcare = 0;
    for (const motiv of MOTIVE) {
      const p = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv }), motiv === "plata_in_plus" ? PLATITA : NEPLATITA);
      if (!/plătită de mână/.test(p.indrumare!)) continue;
      cuMarcare++;
      assert.match(p.indrumare!, /încasează/, motiv);
      assert.equal(p.marcataDeMana, false, motiv);
    }
    assert.equal(cuMarcare, 6, "alta_suma, comanda_anulata, alta_metoda, total_schimbat, bani_intorsi, veste_tarzie");
  });

  test("⚠ „in plus” e un FAPT, nu o banuiala: hotarat la aprobare, ori comanda platita apoi prin ALTA plata LibraPay", () => {
    /* Singura plata a unei comenzi editate (alt total), marcata apoi platita de mana: NU e „clientul a platit de doua ori”. */
    const p = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "total_schimbat" }), PLATITA);
    assert.equal(p.inPlus, false);
    assert.equal(p.eticheta, "Aprobată, comandă marcată de mână");
    assert.equal(p.ton, "info");
    assert.equal(p.marcataDeMana, true);
    /* ⚠ Marcata de mana nu inseamna incasata: pana nu anunta LibraPay incasarea, omului i se spune s-o faca. */
    assert.match(p.indrumare!, /încasează banii în Internet Banking, la LibraPay, la „Tranzacții spre aprobare”/);
    assert.match(p.indrumare!, /30 de zile/);
    assert.doesNotMatch(p.indrumare!, /nu mai e nimic de făcut/);
    const incasata = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "total_schimbat", incasata_la: ACUM }), PLATITA);
    assert.match(incasata.indrumare!, /a anunțat încasarea banilor ei/);
    assert.match(incasata.indrumare!, /nu mai e nimic de făcut/);
    assert.equal(p.poateDeclara, true, "daca a anulat-o in Internet Banking, tot o poate declara");
    /* Iar plata in plus ramane in plus si cand comanda e (cum era) platita. */
    const plus = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "plata_in_plus" }), PLATITA);
    assert.equal(plus.inPlus, true);
    assert.equal(plus.eticheta, "Plată în plus");
  });

  test("⚠⚠ comanda platita intre timp prin ALTA plata LibraPay: plata nelegata e IN PLUS, oricare i-a fost motivul", () => {
    /* Doua file de plata: una aprobata tarziu (ori cu alt total...), nelegata; cealalta a platit apoi comanda. Fara
       regula asta caseta spunea „comanda marcata de mana, nu mai e nimic de facut”, cu banii blocati de doua ori. */
    const PRIN_ALTA = { ...PLATITA, librapay_order: "123000000002" };
    for (const motiv of ["total_schimbat", "veste_tarzie", "alta_suma", "alta_metoda", "comanda_anulata", "bani_intorsi"] as const) {
      const r = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv, ...(motiv === "bani_intorsi" ? { intors_bani: null } : {}) }), PRIN_ALTA);
      assert.equal(r.inPlus, true, motiv);
      assert.equal(r.eticheta, "Plată în plus", motiv);
      assert.equal(r.ton, "rau", motiv);
      assert.match(r.indrumare!, /plătită între timp prin altă plată LibraPay, deci banii acestei plăți sunt în plus/, motiv);
      assert.match(r.indrumare!, /apoi apasă „Am anulat plata la LibraPay”/, motiv);
      assert.equal(r.poateDeclara, true, motiv);
    }
    /* Plata hotarata „in plus” inca de la aprobare isi pastreaza indrumarea ei. */
    assert.match(plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "plata_in_plus" }), PRIN_ALTA).indrumare!, /^Anulează plata în plus/);
    /* Cu banii intorsi toti nu mai e in plus si nu mai cere nimic. */
    const intoarsa = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "veste_tarzie", intors_bani: 2413, intors_la: ACUM }), PRIN_ALTA);
    assert.equal(intoarsa.inPlus, false);
    assert.equal(intoarsa.poateDeclara, false);
    /* Comanda NEPLATITA (un `librapay_order` ramas nu ajunge) si comanda platita prin CHIAR plata asta: nu e „in plus”. */
    assert.equal(plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "veste_tarzie" }), { ...NEPLATITA, librapay_order: "123000000002" }).inPlus, false);
    assert.equal(plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "veste_tarzie" }), { ...PLATITA, librapay_order: "123000000001" }).inPlus, false);
    /* Platita de mana ori prin alta metoda (fara `librapay_order`): ramane „marcata de mana”. */
    assert.equal(plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "veste_tarzie" }), { ...PLATITA, librapay_order: null }).eticheta, "Aprobată, comandă marcată de mână");
  });

  test("⚠ INTOARSA INTEGRAL NU MAI CERE NIMIC: fara alarma, fara motiv, fara buton", () => {
    const anuntata = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "plata_in_plus", intors_bani: 2413, intors_la: ACUM }), PLATITA);
    assert.equal(anuntata.eticheta, "Anulată la LibraPay");
    const declarata = plataPentruPanou(aprobata({
      hotarare: "nelegata", motiv: "comanda_anulata", intors_bani: 2413, intors_la: ACUM, declarata_anulata_la: ACUM,
    }), NEPLATITA);
    assert.equal(declarata.eticheta, "Declarată anulată");
    for (const p of [anuntata, declarata]) {
      assert.equal(p.ton, "neutru");
      assert.equal(p.intoarsaIntegral, true);
      assert.equal(p.nelegata, false);
      assert.equal(p.inPlus, false);
      assert.equal(p.poateDeclara, false);
      assert.equal(p.motiv, null);
      assert.equal(p.indrumare, null);
    }
  });

  test("o anulare partiala (suma nestiuta) NU inchide plata: ramane nelegata, cu buton", () => {
    const p = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "bani_intorsi", intors_bani: null, intors_la: ACUM }), NEPLATITA);
    assert.equal(p.nelegata, true);
    assert.equal(p.anulareNeclara, true);
    assert.equal(p.poateDeclara, true);
    assert.match(p.indrumare!, /a venit și o anulare/);
  });

  test("un motiv necunoscut (scris de o versiune viitoare) nu rupe caseta", () => {
    const p = plataPentruPanou(aprobata({ hotarare: "nelegata", motiv: "ceva_nou" }), NEPLATITA);
    assert.equal(p.nelegata, true);
    assert.equal(p.motiv, null);
    assert.equal(p.indrumare, "Verifică plata în Internet Banking, la LibraPay.");
  });
});

describe("hotararea neincheiata", () => {
  test("in lucru ori de reluat: caseta spune ca legarea se face singura", () => {
    for (const hotarare of ["in_lucru", "de_marcat"]) {
      const p = plataPentruPanou(aprobata({ hotarare }), NEPLATITA);
      assert.equal(p.inVerificare, true, hotarare);
      assert.equal(p.eticheta, "Aprobată, se leagă de comandă");
      assert.equal(p.ton, "lucru");
      assert.equal(p.poateDeclara, false, "cat se hotaraste, nu se declara nimic");
      assert.match(p.indrumare!, /se reia singură/);
    }
  });
});

describe("butonul „Am anulat plata la LibraPay” apare exact cand il primeste si serverul", () => {
  test("stare x hotarare x bani intorsi", () => {
    for (const stare of ["creata", "autorizata", "respinsa", "expirata"]) {
      for (const hotarare of [null, "in_lucru", "marcata", "de_marcat", "nelegata"]) {
        /* Verificarea tabelului: o hotarare exista numai la o plata aprobata, si orice plata aprobata are una. */
        if ((hotarare !== null) !== (stare === "autorizata")) continue;
        for (const intors of [0, null, 1000, 2413, 5000]) {
          const p = plataPentruPanou(rand({ stare, hotarare, motiv: hotarare === "nelegata" ? "veste_tarzie" : null, intors_bani: intors }), NEPLATITA);
          const toata = intors !== null && intors >= 2413;
          /* Aceeasi regula ca `declaraPlataAnulataLibrapay`: aprobata, nelegata, cu bani inca neintorsi. */
          assert.equal(p.poateDeclara, stare === "autorizata" && hotarare === "nelegata" && !toata, `${stare}/${hotarare}/${intors}`);
        }
      }
    }
  });

  test("regula serverului e cea masurata aici", () => {
    const server = readFileSync(path.resolve(import.meta.dirname, "server.ts"), "utf8").replace(/\r\n/g, "\n");
    assert.ok(server.includes('const poate = (r: RandPlata) => r.stare === "autorizata" && r.hotarare === "nelegata";'));
    assert.ok(server.includes("if (intoarsa(plata)) return DEJA;"));
  });
});

describe("istoricul, in cuvintele comerciantului", () => {
  test("fiecare fel de intrare are textul lui", () => {
    const cazuri: [Record<string, unknown>, string][] = [
      [{ fel: "pornita" }, "Plata a pornit din magazin"],
      [{ fel: "formular" }, "Clientul a fost trimis pe pagina de plată LibraPay"],
      [{ fel: "aprobare", sursa: "intoarcere", rrn: "124941080275", suma: "24.13" }, "LibraPay a aprobat plata de 24,13 lei, RRN 124941080275 (la întoarcerea clientului în magazin)"],
      [{ fel: "aprobare", sursa: "notificare" }, "LibraPay a aprobat plata (prin notificarea LibraPay)"],
      [{ fel: "aprobare_repetata", sursa: "notificare" }, "Aprobarea a sosit din nou (prin notificarea LibraPay)"],
      [{ fel: "aprobare_alt_rrn", sursa: "notificare", rrn: "999" }, "A doua aprobare, cu altă referință a băncii (RRN 999) (prin notificarea LibraPay)"],
      [{ fel: "refuz", sursa: "intoarcere", rc: "51", mesaj: "Not sufficient funds" }, "LibraPay a refuzat plata: cod 51, fonduri insuficiente · „Not sufficient funds” (la întoarcerea clientului în magazin)"],
      [{ fel: "refuz", sursa: "notificare" }, "LibraPay a refuzat plata (prin notificarea LibraPay)"],
      [{ fel: "duplicat", sursa: "intoarcere" }, "LibraPay a răspuns „tranzacție duplicată”: cererea de plată a mai fost trimisă o dată (la întoarcerea clientului în magazin)"],
      [{ fel: "contradictoriu", sursa: "notificare", action: "0", rc: "05" }, "Răspuns neclar de la LibraPay (ACTION 0, RC 05): comanda nu a fost atinsă (prin notificarea LibraPay)"],
      [{ fel: "incasare", sursa: "notificare", suma: "24.13" }, "LibraPay a anunțat încasarea: 24,13 lei (prin notificarea LibraPay)"],
      [{ fel: "anulare_totala", sursa: "notificare" }, "LibraPay a anunțat anularea plății (prin notificarea LibraPay)"],
      [{ fel: "anulare_partiala", sursa: "notificare" }, "LibraPay a anunțat o anulare parțială (prin notificarea LibraPay)"],
      [{ fel: "operatie_esuata", sursa: "notificare", trtype: "21", rc: "05" }, "LibraPay a anunțat o operație nereușită (tip 21, RC 05) (prin notificarea LibraPay)"],
      [{ fel: "necunoscut", sursa: "notificare", trtype: "34" }, "Mesaj LibraPay de un tip necunoscut (34): ținut minte, neaplicat (prin notificarea LibraPay)"],
      [{ fel: "declarata_anulata" }, "Declarată anulată la LibraPay, din Edinio"],
      [{ fel: "altceva" }, "altceva"],
      [{}, "Eveniment"],
    ];
    for (const [intrare, textul] of cazuri) assert.equal(textIntrareLibrapay(intrare), textul, JSON.stringify(intrare));
  });

  test("o suma care nu arata ca una LibraPay nu ajunge in text", () => {
    for (const suma of ["abc", "24,13", "<b>1</b>", "", 5, null]) {
      assert.equal(textIntrareLibrapay({ fel: "incasare", suma }), "LibraPay a anunțat încasarea", String(suma));
    }
  });

  test("cele mai noi intai, cel mult 12, iar intrarile stricate se sar", () => {
    const multe = Array.from({ length: 20 }, (_, i) => ({ la: `2026-12-05T10:${String(i).padStart(2, "0")}:00.000Z`, fel: i === 0 ? "pornita" : "aprobare_repetata", sursa: "notificare" }));
    const p = plataPentruPanou(aprobata({ hotarare: "marcata", istoric: [null, "x", { fel: "fara_clipa" }, [1], ...multe] as never }), PLATITA);
    assert.equal(p.istoric.length, 12);
    assert.equal(p.istoric[0].la, "2026-12-05T10:19:00.000Z");
    assert.equal(p.istoric[11].la, "2026-12-05T10:08:00.000Z");
    assert.equal(plataPentruPanou(rand({ istoric: "nu e lista" as never }), NEPLATITA).istoric.length, 0);
  });
});

describe("textele", () => {
  test("pentru comerciant: cu diacritice, fara linie lunga", () => {
    const sursa = readFileSync(path.resolve(import.meta.dirname, "panou.ts"), "utf8");
    assert.ok(!sursa.includes(String.fromCharCode(0x2014)), "linie lunga in textele casetei");
    assert.ok(sursa.includes("Aprobată, nelegată de comandă"));
    assert.ok(sursa.includes("„Am anulat plata la LibraPay”"));
  });

  test("mediul: orice altceva decat „test” e real", () => {
    assert.equal(plataPentruPanou(rand({ mediu: "test" }), NEPLATITA).mediu, "test");
    assert.equal(plataPentruPanou(rand({ mediu: "live" }), NEPLATITA).mediu, "live");
  });
});

/*
 * AVERTISMENTELE DE DEASUPRA CASETEI. Gasite la proba din 06.12.2026: cu doua plati aprobate si nelegate caseta spunea
 * „o plata”, iar pe o comanda marcata platita de mana spunea „comanda nu a fost marcata platita”.
 */
describe("avertismentele casetei", () => {
  const PRIN = (ordin: string) => ({ payment_status: "paid", status: "confirmed", librapay_order: ordin });
  const nelegata = (motiv: MotivNelegare, peste: Partial<RandPentruPanou> = {}) => aprobata({ hotarare: "nelegata", motiv, ...peste });
  const pe = (comanda: Parameters<typeof plataPentruPanou>[1], ...randuri: RandPentruPanou[]) =>
    avertismenteLibrapay(randuri.map((r) => plataPentruPanou(r, comanda)));
  const titluri = (a: { titlu: string }[]) => a.map((x) => x.titlu);

  test("nimic de strigat: fara plati, plati neterminate, plata care a platit comanda, plata intoarsa toata", () => {
    assert.deepEqual(avertismenteLibrapay([]), []);
    assert.deepEqual(pe(NEPLATITA, rand(), rand({ stare: "respinsa" }), rand({ stare: "expirata" })), []);
    assert.deepEqual(pe(PRIN("123000000001"), aprobata({ hotarare: "marcata" })), []);
    assert.deepEqual(pe(NEPLATITA, aprobata({ hotarare: "in_lucru" }), aprobata({ hotarare: "de_marcat" })), []);
    assert.deepEqual(pe(NEPLATITA, nelegata("total_schimbat", { intors_bani: 2413, declarata_anulata_la: ACUM })), []);
  });

  test("o plata nelegata pe o comanda neplatita: un avertisment, la singular", () => {
    const a = pe(NEPLATITA, nelegata("total_schimbat"));
    assert.deepEqual(titluri(a), ["LibraPay a aprobat o plată nelegată de comandă"]);
    assert.match(a[0].text, /comanda nu a fost marcată plătită/);
    assert.doesNotMatch(a[0].text, /Clientul a plătit de/);
  });

  test("⚠⚠ DOUA plati nelegate pe o comanda neplatita: clientul a platit de doua ori, cel mult una e a comenzii", () => {
    const a = pe(NEPLATITA, nelegata("total_schimbat"), nelegata("veste_tarzie", { id: "00000000-0000-4000-8000-000000000002", ordin: "123000000002" }));
    assert.deepEqual(titluri(a), ["LibraPay a aprobat 2 plăți nelegate de comandă"]);
    assert.match(a[0].text, /Clientul a plătit de 2 ori/);
    assert.match(a[0].text, /Cel mult una poate fi a comenzii; pe celelalte anulează-le în Internet Banking, la LibraPay, apoi apasă „Am anulat plata la LibraPay”/);
    /* Una declarata anulata intre timp nu se mai numara: ramane un singur avertisment, la singular. */
    const dupa = pe(NEPLATITA, nelegata("total_schimbat"), nelegata("veste_tarzie", { intors_bani: 2413, declarata_anulata_la: ACUM }));
    assert.deepEqual(titluri(dupa), ["LibraPay a aprobat o plată nelegată de comandă"]);
  });

  test("⚠ comanda marcata platita DE MANA: o singura plata nelegata nu mai striga; mai multe striga altceva, nu „comanda nu a fost marcata”", () => {
    assert.deepEqual(pe(PLATITA, nelegata("total_schimbat")), []);
    const a = pe(PLATITA, nelegata("total_schimbat"), nelegata("veste_tarzie"), nelegata("alta_suma"));
    assert.deepEqual(titluri(a), ["Comanda are mai multe plăți LibraPay aprobate"]);
    assert.match(a[0].text, /marcată plătită de mână, dar 3 plăți LibraPay aprobate au rămas nelegate/);
    assert.match(a[0].text, /Cel mult una poate fi a comenzii/);
    assert.doesNotMatch(a[0].text, /nu a fost marcată plătită/);
  });

  test("platile in plus: numarate, strigate primele, alaturi de celelalte", () => {
    const una = pe(PRIN("123000000009"), aprobata({ hotarare: "marcata", ordin: "123000000009" }), nelegata("veste_tarzie"));
    assert.deepEqual(titluri(una), ["Clientul a plătit de mai multe ori"]);
    assert.match(una[0].text, /^O plată e în plus față de plata care a plătit comanda, iar banii ei sunt blocați/);
    assert.match(una[0].text, /Anuleaz-o în Internet Banking, la LibraPay, apoi apasă „Am anulat plata la LibraPay”. De aici nu se poate anula.$/);
    const trei = pe(PRIN("123000000009"), nelegata("veste_tarzie"), nelegata("total_schimbat"), nelegata("plata_in_plus"));
    assert.match(trei[0].text, /^3 plăți sunt în plus .* banii lor sunt blocați .* Anulează-le în Internet Banking/);
    /* Comanda marcata de mana, apoi inca o aprobare: una in plus (sigur), una care poate fi a comenzii (nu striga singura). */
    const amestec = pe(PLATITA, nelegata("plata_in_plus"), nelegata("total_schimbat"));
    assert.deepEqual(titluri(amestec), ["Clientul a plătit de mai multe ori"]);
  });
});
