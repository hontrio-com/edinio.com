import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  CUM_SE_INTORC_BANII_ING, ETICHETA_MOTIV_INGWEBPAY, avertismenteIngwebpay, mesajDupaVerificareIng, plataPentruPanou, textIntrareIngwebpay,
  type PiedicaIntrebareIng, type PlataIngwebpayPanou, type RandPentruPanou, type RaspunsIntrebareIng,
} from "./panou";
import { COD_MONEDA_INGWEBPAY } from "./config";
import { hotarasteBanii, type ComandaPentruBani, type StarePlataIngwebpay } from "./stari";

/*
 * CASETA PLATII ING WEBPAY din pagina comenzii: ce arata pentru fiecare stare a unei plati. Regula e pura
 * (`plataPentruPanou`), deci se masoara direct: eticheta, tonul, ce are omul de facut si cand apare „Verifică la ING”.
 *
 * ⚠ CE PAZESC PROBELE ASTEA, INAINTE DE ORICE: caseta nu-i spune omului sa intoarca o plata decat cand STIE ca e in
 * plus. La ING banii se intorc de mana, din consola: o indrumare gresita aici e o plata buna intoarsa.
 */

const ACUM = "2026-12-06T10:00:00.000Z";
const ING_ID = "70906e55-7114-41d6-8332-4609dc6590f4";
const ALT_ID = "11111111-2222-4333-8444-555555555555";

function rand(peste: Partial<RandPentruPanou> = {}): RandPentruPanou {
  return {
    id: "00000000-0000-4000-8000-000000000001", stare: "trimisa", suma_bani: 2413, mediu: "live", ing_order_id: ING_ID,
    numar_ing: "20261206001", numar_trimis: null, created_at: ACUM, intors_bani: 0, status_ing: 0, action_code: null,
    action_code_descriere: null, motiv: null, semnal: null, istoric: [], ...peste,
  };
}
const platita = (peste: Partial<RandPentruPanou> = {}) => rand({ stare: "platita", status_ing: 2, ...peste });
const blocata = (peste: Partial<RandPentruPanou> = {}) => rand({ stare: "preautorizata", status_ing: 1, ...peste });

function comanda(peste: Partial<NonNullable<ComandaPentruBani>> = {}): NonNullable<ComandaPentruBani> {
  return { status: "pending", payment_status: "unpaid", payment_method: "ingwebpay", total: 24.13, ingwebpay_order_id: null, ...peste };
}
const PLATITA_PRIN_EA = comanda({ status: "confirmed", payment_status: "paid", ingwebpay_order_id: ING_ID });
const PLATITA_PRIN_ALTA = comanda({ status: "confirmed", payment_status: "paid", ingwebpay_order_id: ALT_ID });
const MARCATA_DE_MANA = comanda({ status: "confirmed", payment_status: "paid", ingwebpay_order_id: null });

const arata = (p: RandPentruPanou, c: ComandaPentruBani = comanda(), piedica: PiedicaIntrebareIng = null) => plataPentruPanou(p, c, piedica);
const steaguri = (p: PlataIngwebpayPanou) =>
  [p.aComenzii && "aComenzii", p.blocata && "blocata", p.deIncasat && "deIncasat", p.inPlus && "inPlus", p.marcataAltfel && "marcataAltfel",
    p.nelegata && "nelegata", p.inVerificare && "inVerificare", p.intoarsaIntegral && "intoarsaIntegral"].filter(Boolean);

describe("plata fara bani", () => {
  test("in drum: eticheta starii, niciun steag, banca se poate intreba", () => {
    for (const [stare, eticheta] of [["trimisa", "Clientul are pagina de plată"], ["in_curs", "Autentificare 3-D Secure în curs"]] as const) {
      const p = arata(rand({ stare }));
      assert.equal(p.eticheta, eticheta);
      assert.equal(p.ton, "asteptare");
      assert.deepEqual(steaguri(p), []);
      assert.equal(p.indrumare, null);
      assert.equal(p.poateVerifica, true);
      assert.equal(p.intorsBani, 0);
    }
  });

  test("inca nepornita la ING (fara id): nu are ce intreba", () => {
    const p = arata(rand({ stare: "creata", ing_order_id: null, numar_ing: null }));
    assert.equal(p.eticheta, "Se pornește la ING");
    assert.equal(p.poateVerifica, false);
    assert.equal(p.numarLaIng, null);
    assert.equal(p.ingOrderId, null);
  });

  test("⚠ pornita cu ALTE date de acces decat cele salvate acum: fara buton, iar omul afla unde s-o caute", () => {
    for (const stare of ["trimisa", "in_curs"] as const) {
      const p = arata(rand({ stare }), comanda(), "alte_date");
      assert.equal(p.poateVerifica, false);
      assert.match(p.indrumare ?? "", /alte date de acces ING WebPay decât cele salvate acum/);
      assert.match(p.indrumare ?? "", /în consola ING WebPay, la contul cu care a pornit/);
    }
  });

  test("⚠ magazin DECONECTAT de la ING WebPay: fara buton, iar omul afla ca are de reconectat contul (nu ca are „alte date” salvate)", () => {
    for (const stare of ["trimisa", "in_curs"] as const) {
      const p = arata(rand({ stare }), comanda(), "deconectat");
      assert.equal(p.poateVerifica, false);
      assert.match(p.indrumare ?? "", /^ING WebPay nu mai e conectat la magazin, deci Edinio nu mai poate verifica plata\. Reconectează contul cu care a pornit, din Integrări > ING WebPay \(verificarea se reia apoi singură\)/);
      assert.match(p.indrumare ?? "", /ori caut-o în consola ING WebPay; dacă e încasată, marchează comanda plătită de mână\.$/);
      assert.ok(!/alte date de acces|a refuzat|nu se mai poate citi/.test(p.indrumare ?? ""));
    }
    const incasata = arata(platita(), comanda(), "deconectat");
    assert.equal(incasata.poateVerifica, false);
    assert.match(incasata.indrumare ?? "", /nu mai poate întreba banca: ING WebPay nu mai e conectat la magazin\. Reconectează contul cu care a pornit plata, din Integrări > ING WebPay \(legarea se reia apoi singură\)/);
    const blocata = arata(rand({ stare: "preautorizata", status_ing: 1 }), comanda(), "deconectat");
    assert.match(blocata.indrumare ?? "", /După încasare, marchează comanda plătită de mână: Edinio nu mai poate întreba banca, fiindcă ING WebPay nu mai e conectat la magazin\.$/);
    /* O plata fara bani si inchisa n-are nimic de spus despre conectare. */
    assert.equal(arata(rand({ stare: "respinsa" }), comanda(), "deconectat").indrumare, arata(rand({ stare: "respinsa" })).indrumare);
  });

  test("⚠⚠ ING a REFUZAT datele de acces salvate: fara buton, iar omul afla ca are de scris datele din nou (nu ca plata e a altui cont)", () => {
    for (const stare of ["trimisa", "in_curs"] as const) {
      const p = arata(rand({ stare }), comanda(), "acces_refuzat");
      assert.equal(p.poateVerifica, false);
      assert.match(p.indrumare ?? "", /ING WebPay a refuzat datele de acces salvate/);
      assert.match(p.indrumare ?? "", /până nu le scrii din nou în Integrări > ING WebPay/);
      assert.match(p.indrumare ?? "", /dacă e încasată, marchează comanda plătită de mână/);
      assert.ok(!/alte date de acces/.test(p.indrumare ?? ""));
    }
    /* O plata fara bani si inchisa n-are nimic de spus despre acces. */
    assert.equal(arata(rand({ stare: "respinsa" }), comanda(), "acces_refuzat").indrumare, arata(rand({ stare: "respinsa" })).indrumare);
  });

  test("⚠ parola salvata NU SE MAI POATE CITI: fara buton, iar omul afla ca are de scris parola din nou (nu ca ING a refuzat-o)", () => {
    for (const stare of ["trimisa", "in_curs"] as const) {
      const p = arata(rand({ stare }), comanda(), "parola_necitita");
      assert.equal(p.poateVerifica, false);
      assert.match(p.indrumare ?? "", /^Parola ING WebPay salvată nu se mai poate citi, deci Edinio nu mai poate verifica plata până nu o scrii din nou în Integrări > ING WebPay\./);
      assert.match(p.indrumare ?? "", /dacă e încasată, marchează comanda plătită de mână/);
      assert.ok(!/a refuzat|alte date de acces/.test(p.indrumare ?? ""));
    }
    const incasata = arata(platita(), comanda(), "parola_necitita");
    assert.match(incasata.indrumare ?? "", /nu mai poate întreba banca: parola salvată nu se mai poate citi\. Scrie-o din nou în Integrări > ING WebPay \(legarea se reia apoi singură\)/);
    const blocataFaraParola = arata(blocata(), comanda(), "parola_necitita");
    assert.match(blocataFaraParola.indrumare ?? "", /până nu scrii din nou parola în Integrări > ING WebPay \(cea salvată nu se mai poate citi\)/);
  });

  test("respinsa: motivul bancii cu codul lui; fara motiv nu se inventeaza unul", () => {
    const p = arata(rand({ stare: "respinsa", status_ing: 6, action_code: 116, action_code_descriere: "Not sufficient funds" }));
    assert.equal(p.eticheta, "Respinsă");
    assert.equal(p.ton, "rau");
    assert.equal(p.detaliu, "Not sufficient funds · cod 116");
    assert.deepEqual(steaguri(p), []);
    assert.equal(p.poateVerifica, true, "se poate intreba din nou: „platita” bate „respinsa”");
    assert.equal(arata(rand({ stare: "respinsa", action_code: -2007 })).detaliu, "cod -2007");
    assert.equal(arata(rand({ stare: "respinsa" })).detaliu, null);
  });

  test("neterminata si nepornita: motivul scris la inchidere", () => {
    const e = arata(rand({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." }));
    assert.equal(e.eticheta, "Neterminată");
    assert.equal(e.ton, "neutru");
    assert.equal(e.detaliu, "Pagina de plată a expirat fără ca plata să fie făcută.");
    assert.equal(e.poateVerifica, true, "o plata socotita expirata se mai poate intreba");
    const n = arata(rand({ stare: "eroare", ing_order_id: null, motiv: "ING a refuzat datele de acces." }));
    assert.equal(n.eticheta, "Nepornită");
    assert.equal(n.ton, "rau");
    assert.equal(n.detaliu, "ING a refuzat datele de acces.");
    assert.equal(n.poateVerifica, false);
    /* Nepornita cu id (ING a inregistrat-o, dar clientul n-a primit pagina): tot fara buton. */
    assert.equal(arata(rand({ stare: "eroare" })).poateVerifica, false);
  });

  test("o stare pe care nu o stim se arata asa cum e, fara steaguri", () => {
    const p = arata(rand({ stare: "altceva" }));
    assert.equal(p.eticheta, "altceva");
    assert.equal(p.ton, "neutru");
    assert.deepEqual(steaguri(p), []);
    assert.equal(p.poateVerifica, false);
  });
});

describe("plata care a platit comanda", () => {
  test("platita: verde, nimic de facut", () => {
    const p = arata(platita(), PLATITA_PRIN_EA);
    assert.equal(p.eticheta, "Plătită");
    assert.equal(p.ton, "bun");
    assert.deepEqual(steaguri(p), ["aComenzii"]);
    assert.equal(p.indrumare, null);
    assert.equal(p.motiv, null);
    assert.equal(p.poateVerifica, true, "se intreaba din nou ca sa afle bani intorsi");
  });

  test("din ea s-a intors o parte: se spune cat, comanda ramane platita", () => {
    const p = arata(platita({ intors_bani: 1000 }), PLATITA_PRIN_EA);
    assert.equal(p.eticheta, "Plătită, întoarsă în parte");
    assert.equal(p.ton, "asteptare");
    assert.equal(p.indrumare, "Din plată s-au întors 10 lei din 24,13 lei. Comanda rămâne plătită.");
    assert.deepEqual(steaguri(p), ["aComenzii"]);
  });

  test("s-au intors bani si nu stim cati: omul se uita in consola", () => {
    const p = arata(platita({ intors_bani: null }), PLATITA_PRIN_EA);
    assert.equal(p.eticheta, "Plătită, cu bani întorși");
    assert.equal(p.intorsBani, null);
    assert.match(p.indrumare ?? "", /nu ne-a spus câți\. Verifică plata în consola ING WebPay/);
    assert.equal(p.intoarsaIntegral, false, "„nu stim cat” nu e „toti”");
  });

  test("intoarsa toata: nu mai cere nimic; se spune daca starea comenzii a urmat", () => {
    const rambursata = arata(platita({ intors_bani: 2413 }), comanda({ status: "confirmed", payment_status: "refunded", ingwebpay_order_id: ING_ID }));
    assert.equal(rambursata.eticheta, "Plătită, apoi întoarsă integral");
    assert.equal(rambursata.ton, "neutru");
    assert.deepEqual(steaguri(rambursata), ["aComenzii", "intoarsaIntegral"]);
    assert.match(rambursata.indrumare ?? "", /comanda e trecută la „Rambursată”/);
    assert.equal(rambursata.poateVerifica, false);
    const ramasa = arata(platita({ intors_bani: 2413 }), PLATITA_PRIN_EA);
    assert.match(ramasa.indrumare ?? "", /dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei/);
  });
});

describe("⚠⚠ plata incasata care NU a platit comanda", () => {
  test("comanda platita prin ALTA plata ING: in plus, de intors din consola", () => {
    const p = arata(platita(), PLATITA_PRIN_ALTA);
    assert.equal(p.eticheta, "Plată în plus");
    assert.equal(p.ton, "rau");
    assert.deepEqual(steaguri(p), ["inPlus"]);
    assert.match(p.indrumare ?? "", /plătită prin altă plată ING WebPay, deci banii acestei plăți sunt în plus: întoarce-o din consola ING WebPay/);
    assert.match(p.indrumare ?? "", /De aici nu se pot întoarce/);
    assert.equal(p.motiv, ETICHETA_MOTIV_INGWEBPAY.plata_dubla);
  });

  test("plata in plus intoarsa in parte, apoi toata", () => {
    const parte = arata(platita({ intors_bani: 1000 }), PLATITA_PRIN_ALTA);
    assert.equal(parte.eticheta, "Plată în plus");
    assert.match(parte.indrumare ?? "", /^Din plată s-au întors 10 lei din 24,13 lei\. Plata e în plus/);
    const toata = arata(platita({ intors_bani: 2413 }), PLATITA_PRIN_ALTA);
    assert.equal(toata.eticheta, "Întoarsă integral");
    assert.equal(toata.ton, "neutru");
    assert.deepEqual(steaguri(toata), ["intoarsaIntegral"]);
    assert.equal(toata.motiv, null);
    assert.equal(toata.indrumare, "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.");
  });

  test("⚠ intoarsa integral: „clientul poate plăti comanda din nou” numai cand pornirea ar primi comanda", () => {
    /* Gasit in proba din Chrome (07.12.2026): #PEGN21, anulata cat timp clientul platea, rambursata apoi din caseta. */
    const DIN_NOU = "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea; clientul poate plăti comanda din nou.";
    const GATA = "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.";
    const toata = (c: ComandaPentruBani) => arata(platita({ intors_bani: 2413 }), c);
    assert.equal(toata(comanda()).indrumare, DIN_NOU);
    assert.equal(toata(comanda({ status: "confirmed" })).indrumare, DIN_NOU);
    const nu: [string, ComandaPentruBani][] = [
      ["anulata", comanda({ status: "cancelled" })],
      ["rambursata", comanda({ status: "refunded" })],
      ["platita", comanda({ status: "confirmed", payment_status: "paid", ingwebpay_order_id: ALT_ID })],
      ["plata rambursata", comanda({ payment_status: "refunded" })],
      ["alta metoda", comanda({ payment_method: "cod" })],
      ["fara metoda", comanda({ payment_method: null })],
      ["stearsa", null],
    ];
    for (const [unde, c] of nu) {
      const p = toata(c);
      assert.equal(p.eticheta, "Întoarsă integral", unde);
      assert.equal(p.indrumare, GATA, unde);
    }
  });

  test("⚠⚠ comanda MARCATA DE MANA: plata NU e numita „in plus” si omul NU e trimis s-o intoarca fara conditie", () => {
    /*
     * Cand banca tace, omului i se spune sa se uite in consola si sa marcheze comanda de mana. Plata aflata apoi e
     * singura plata a comenzii: „in plus, intoarce-o” l-ar pune sa dea banii inapoi.
     */
    const p = arata(platita({ semnal: "platita_altfel" }), MARCATA_DE_MANA);
    assert.equal(p.eticheta, "Plătită, comandă marcată fără ea");
    assert.equal(p.ton, "info");
    assert.deepEqual(steaguri(p), ["marcataAltfel"]);
    assert.equal(p.inPlus, false);
    assert.match(p.indrumare ?? "", /Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut/);
    assert.match(p.indrumare ?? "", /dacă clientul a plătit și altfel, plata e în plus: întoarce-o din consola/);
    assert.doesNotMatch(p.eticheta, /în plus/i);
    /* La fel pe o comanda rambursata de mana, si fara semnalul tinut minte. */
    assert.deepEqual(steaguri(arata(platita(), comanda({ payment_status: "refunded" }))), ["marcataAltfel"]);
    /* Daca din ea s-au intors bani, se spune intai. */
    assert.match(arata(platita({ intors_bani: 500 }), MARCATA_DE_MANA).indrumare ?? "", /^Din plată s-au întors 5 lei din 24,13 lei\. Comanda e marcată plătită fără legătură/);
    assert.deepEqual(steaguri(arata(platita({ intors_bani: 2413 }), MARCATA_DE_MANA)), ["intoarsaIntegral"]);
  });

  test("comanda anulata: nelegata, cu cele doua drumuri (intoarce ori reactiveaza si verifica)", () => {
    const p = arata(platita({ semnal: "comanda_anulata" }), comanda({ status: "cancelled" }));
    assert.equal(p.eticheta, "Plătită, nelegată de comandă");
    assert.equal(p.ton, "asteptare");
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.equal(p.motiv, "comanda e anulată");
    assert.match(p.indrumare ?? "", /Întoarce plata din consola ING WebPay/);
    assert.match(p.indrumare ?? "", /reactiveaz-o și apasă „Verifică la ING”/);
  });

  test("alta metoda de plata pe comanda, total schimbat, comanda stearsa", () => {
    const metoda = arata(platita(), comanda({ payment_method: "cash_on_delivery" }));
    assert.equal(metoda.motiv, "comanda are acum altă metodă de plată");
    assert.match(metoda.indrumare ?? "", /dacă rămâne la plata aceasta, marchează comanda plătită de mână; dacă e în plus, întoarce-o/);
    const total = arata(platita(), comanda({ total: 30 }));
    assert.equal(total.motiv, "totalul comenzii s-a schimbat după pornirea plății");
    assert.match(total.indrumare ?? "", /^Plata e de 24,13 lei, iar comanda are acum 30 lei/);
    const stearsa = arata(platita(), null);
    assert.equal(stearsa.motiv, "comanda a fost ștearsă");
    assert.deepEqual(steaguri(stearsa), ["nelegata"]);
    for (const p of [metoda, total, stearsa]) assert.equal(p.eticheta, "Plătită, nelegată de comandă");
  });

  test("nelegata din care s-a intors deja o parte: se spune intai ce s-a intors", () => {
    const p = arata(platita({ intors_bani: 413 }), comanda({ status: "cancelled" }));
    assert.match(p.indrumare ?? "", /^Din plată s-au întors 4,13 lei din 24,13 lei\. Comanda e anulată/);
  });

  test("ce nu se vede pe rand vine din motivul tinut minte: alta suma la ING, incasare necitita", () => {
    const suma = arata(platita({ semnal: "suma_ing_diferita" }));
    assert.deepEqual(steaguri(suma), ["nelegata"]);
    assert.equal(suma.motiv, ETICHETA_MOTIV_INGWEBPAY.suma_ing_diferita);
    assert.match(suma.indrumare ?? "", /altă sumă ori altă monedă decât am cerut\. Verific-o în consola ING WebPay; dacă e în regulă, marchează comanda plătită de mână/);
    const necitita = arata(platita({ semnal: "incasare_necitita" }));
    assert.deepEqual(steaguri(necitita), ["nelegata"]);
    assert.match(necitita.indrumare ?? "", /nu ne-a spus cât este încasat acum/);
    /* Odata platita comanda prin plata asta, motivul vechi nu mai spune nimic. */
    assert.deepEqual(steaguri(arata(platita({ semnal: "incasare_necitita" }), PLATITA_PRIN_EA)), ["aComenzii"]);
    assert.deepEqual(steaguri(arata(platita({ semnal: "suma_ing_diferita" }), PLATITA_PRIN_EA)), ["aComenzii"]);
  });

  test("⚠ potrivita cu comanda, dar comanda nemarcata: se leaga (ori se reia singura); un motiv vechi nu o tine nelegata", () => {
    const p = arata(platita());
    assert.equal(p.eticheta, "Plătită, se leagă de comandă");
    assert.equal(p.ton, "lucru");
    assert.deepEqual(steaguri(p), ["inVerificare"]);
    assert.match(p.indrumare ?? "", /se reia singură la câteva minute; o poți porni și tu, cu „Verifică la ING”/);
    /* Comanda a fost reactivata dupa vestea „comanda anulata”: regula de ACUM zice „marcheaza”, deci caseta nu mai striga. */
    assert.deepEqual(steaguri(arata(platita({ semnal: "comanda_anulata" }))), ["inVerificare"]);
    /* Fara acces la banca, omul afla ca are de marcat el. */
    const fara = arata(platita(), comanda(), "alte_date");
    assert.equal(fara.poateVerifica, false);
    assert.match(fara.indrumare ?? "", /Edinio nu mai poate întreba banca .* Verific-o în consola ING WebPay și marchează comanda plătită de mână/);
    /* Datele de acces refuzate de ING: legarea se reia singura dupa ce sunt scrise din nou. */
    const refuzat = arata(platita(), comanda(), "acces_refuzat");
    assert.equal(refuzat.poateVerifica, false);
    assert.match(refuzat.indrumare ?? "", /ING a refuzat datele de acces salvate\. Scrie-le din nou în Integrări > ING WebPay \(legarea se reia apoi singură\)/);
  });

  test("⚠ fara acces la banca, nicio indrumare nu pomeneste butonul „Verifică la ING” (nu e pe ecran)", () => {
    for (const piedica of ["deconectat", "alte_date", "acces_refuzat", "parola_necitita"] as const) {
      const cazuri = [
        arata(rand({ stare: "trimisa" }), comanda(), piedica),
        arata(platita(), comanda(), piedica),
        arata(platita(), comanda({ status: "cancelled" }), piedica),
        arata(rand({ stare: "preautorizata", status_ing: 1 }), comanda(), piedica),
      ];
      for (const p of cazuri) {
        assert.equal(p.poateVerifica, false, `${piedica} · ${p.eticheta}`);
        assert.ok(!(p.indrumare ?? "").includes("Verifică la ING"), `${piedica} · ${p.eticheta}: ${p.indrumare}`);
      }
    }
    /* Cu acces, butonul e pomenit acolo unde ajuta. */
    assert.match(arata(platita(), comanda({ status: "cancelled" })).indrumare ?? "", /apasă „Verifică la ING”/);
    assert.match(arata(rand({ stare: "preautorizata", status_ing: 1 })).indrumare ?? "", /cu „Verifică la ING” afli pe loc/);
  });

  test("⚠⚠ din plata s-au intors bani si comanda e neplatita: nu se mai leaga singura, iar omul afla de ce", () => {
    const parte = arata(platita({ intors_bani: 1000 }));
    assert.equal(parte.eticheta, "Plătită, cu bani întorși");
    assert.deepEqual(steaguri(parte), ["nelegata"]);
    assert.equal(parte.motiv, "din ea s-au întors bani");
    assert.match(parte.indrumare ?? "", /Din plată s-au întors 10 lei din 24,13 lei, deci Edinio nu o mai leagă singură de comandă/);
    assert.match(parte.indrumare ?? "", /Dacă păstrezi restul ca plată a comenzii, marchează comanda plătită de mână; altfel întoarce și restul/);
    const necunoscut = arata(platita({ intors_bani: null }));
    assert.deepEqual(steaguri(necunoscut), ["nelegata"]);
    assert.match(necunoscut.indrumare ?? "", /nu ne-a spus câți, deci Edinio nu o mai leagă singură de comandă/);
    const toata = arata(platita({ intors_bani: 2413 }));
    assert.equal(toata.eticheta, "Întoarsă integral");
    assert.deepEqual(steaguri(toata), ["intoarsaIntegral"]);
    assert.match(toata.indrumare ?? "", /clientul poate plăti comanda din nou/);
  });
});

describe("pre-autorizarea: banii sunt blocati, nu incasati", () => {
  test("pe o comanda in regula: de incasat din consola, cu termenul", () => {
    const p = arata(blocata({ semnal: "asteapta_incasarea" }));
    assert.equal(p.eticheta, "Pre-autorizată, de încasat");
    assert.equal(p.ton, "asteptare");
    assert.deepEqual(steaguri(p), ["blocata", "deIncasat"]);
    assert.match(p.indrumare ?? "", /nu încasați \(pre-autorizare\)/);
    assert.match(p.indrumare ?? "", /cu „Complete”, în cel mult 14 zile de la plată \(7 la cardurile Maestro\)/);
    assert.match(p.indrumare ?? "", /altfel eliberează banii din consola ING WebPay, cu „Reverse”/);
    assert.equal(p.poateVerifica, true);
    assert.equal(p.intorsBani, 0);
  });

  test("pe o comanda anulata, platita prin alta plata ori marcata de mana: ce e de facut cu banii blocati", () => {
    const anulata = arata(blocata(), comanda({ status: "cancelled" }));
    assert.equal(anulata.eticheta, "Pre-autorizată, nelegată de comandă");
    assert.deepEqual(steaguri(anulata), ["blocata", "nelegata"]);
    assert.match(anulata.indrumare ?? "", /Comanda e anulată, iar plata ține bani blocați pe cardul clientului: eliberează banii/);
    const dubla = arata(blocata(), PLATITA_PRIN_ALTA);
    assert.equal(dubla.eticheta, "Pre-autorizare în plus");
    assert.equal(dubla.ton, "rau");
    assert.deepEqual(steaguri(dubla), ["blocata", "inPlus"]);
    const deMana = arata(blocata(), MARCATA_DE_MANA);
    assert.equal(deMana.eticheta, "Pre-autorizată, comandă marcată fără ea");
    assert.deepEqual(steaguri(deMana), ["blocata", "marcataAltfel"]);
    assert.match(deMana.indrumare ?? "", /Dacă e plata comenzii, încaseaz-o .*; dacă e în plus, eliberează banii/);
  });

  test("alt total ori alta metoda: lamureste, apoi incaseaza ori elibereaza; alta suma la ING: verifica inainte", () => {
    const total = arata(blocata(), comanda({ total: 99 }));
    assert.match(total.indrumare ?? "", /Lămurește cu clientul \(totalul comenzii s-a schimbat după pornirea plății\)\. Dacă păstrezi plata, încaseaz-o .* și marchează comanda plătită de mână; altfel eliberează banii/);
    const suma = arata(blocata({ semnal: "suma_ing_diferita" }));
    assert.deepEqual(steaguri(suma), ["blocata", "nelegata"]);
    assert.match(suma.indrumare ?? "", /Verific-o în consola ING WebPay înainte să o încasezi/);
  });

  test("⚠ o pre-autorizare nu are bani intorsi, orice ar scrie pe rand", () => {
    const p = arata(blocata({ intors_bani: 2413 }));
    assert.equal(p.intorsBani, 0);
    assert.equal(p.intoarsaIntegral, false);
    assert.deepEqual(steaguri(p), ["blocata", "deIncasat"]);
  });
});

describe("⚠⚠ caseta spune ce face regula", () => {
  const STARI: StarePlataIngwebpay[] = ["platita", "preautorizata"];
  const COMENZI: ComandaPentruBani[] = [
    comanda(), PLATITA_PRIN_EA, PLATITA_PRIN_ALTA, MARCATA_DE_MANA, comanda({ status: "cancelled" }), comanda({ status: "refunded" }),
    comanda({ payment_method: "cash_on_delivery" }), comanda({ total: 1 }), comanda({ payment_status: "refunded", ingwebpay_order_id: ING_ID }),
    comanda({ payment_status: "refunded", ingwebpay_order_id: ALT_ID }), comanda({ status: "cancelled", payment_status: "paid", ingwebpay_order_id: ALT_ID }), null,
  ];
  const INTORS: (number | null)[] = [0, 500, 2413, null];

  test("fiecare combinatie de plata si comanda: steagurile casetei urmeaza hotararea regulii", () => {
    let combinatii = 0;
    for (const stare of STARI) for (const c of COMENZI) for (const intors_bani of INTORS) {
      combinatii++;
      const p = arata(rand({ stare, intors_bani }), c);
      const intors = stare === "platita" ? intors_bani : 0;
      const d = hotarasteBanii({
        stare, ingOrderId: ING_ID, sumaIngBani: 2413, monedaIng: COD_MONEDA_INGWEBPAY, sumaCerutaBani: 2413, monedaCeruta: COD_MONEDA_INGWEBPAY,
        intorsBani: intors, incasareNecitita: false, comanda: c,
      });
      const unde = `${stare}, intors ${intors_bani}, comanda ${JSON.stringify(c)} -> ${JSON.stringify(d)}`;
      const toata = stare === "platita" && intors !== null && intors >= 2413;
      assert.equal(p.aComenzii, d.fel === "deja_platita", unde);
      assert.equal(p.inVerificare, d.fel === "marcheaza_platita", unde);
      assert.equal(p.deIncasat, d.fel === "asteapta_incasarea", unde);
      assert.equal(p.inPlus, d.fel === "semnaleaza" && d.motiv === "plata_dubla" && !toata, unde);
      assert.equal(p.marcataAltfel, d.fel === "semnaleaza" && d.motiv === "platita_altfel" && !toata, unde);
      assert.equal(p.intoarsaIntegral, toata, unde);
      assert.equal(p.blocata, stare === "preautorizata", unde);
      /* O plata care cere ceva omului are si o indrumare; una care nu cere nimic nu striga. */
      const cere = p.inPlus || p.marcataAltfel || p.nelegata || p.deIncasat || p.inVerificare;
      if (cere) assert.ok(p.indrumare && p.indrumare.length > 40, unde);
      if (toata) assert.equal(p.inPlus || p.marcataAltfel || p.nelegata || p.poateVerifica, false, unde);
      /* „Intoarce plata” fara nicio conditie inainte numai cand comanda nu mai are cum s-o primeasca (anulata ori stearsa). */
      const inainte = (p.indrumare ?? "").split("Întoarce plata")[0];
      if ((p.indrumare ?? "").includes("Întoarce plata") && !/[Dd]acă /.test(inainte)) {
        assert.ok(p.nelegata && (c === null || c.status === "cancelled" || c.status === "refunded"), unde);
      }
    }
    assert.equal(combinatii, STARI.length * COMENZI.length * INTORS.length);
  });

  test("pe o comanda marcata de mana, nicio plata nu e „in plus” si nicio eticheta nu o spune", () => {
    for (const stare of STARI) for (const intors_bani of INTORS) {
      const p = arata(rand({ stare, intors_bani }), MARCATA_DE_MANA);
      assert.equal(p.inPlus, false);
      assert.doesNotMatch(p.eticheta, /în plus/i);
    }
  });
});

describe("istoricul, in cuvinte", () => {
  test("pornirea", () => {
    assert.equal(textIntrareIngwebpay({ fel: "inregistrata", stare: "trimisa" }), "Plata a pornit; clientul a primit pagina de plată ING");
    assert.match(textIntrareIngwebpay({ fel: "fara_pagina" }), /nu a trimis o pagină de plată bună; clientul nu a fost trimis la plată/);
    assert.equal(textIntrareIngwebpay({ fel: "refuz", status: 200, cod: "5" }), "ING a refuzat pornirea plății (cod 5)");
    assert.equal(textIntrareIngwebpay({ fel: "refuz" }), "ING a refuzat pornirea plății");
    assert.equal(textIntrareIngwebpay({ fel: "necunoscut", status: 503 }), "ING nu a dat un răspuns de folosit la pornirea plății (HTTP 503)");
    assert.equal(textIntrareIngwebpay({ fel: "necunoscut", status: 0 }), "ING nu a dat un răspuns de folosit la pornirea plății");
  });

  test("raspunsurile bancii, cu drumul pe care au venit", () => {
    assert.equal(textIntrareIngwebpay({ fel: "intoarcere", status: 2, stare: "platita", cod: 0, incasat: 2413 }),
      "La întoarcerea clientului în magazin: ING spune „autorizată, bani încasați (Deposited)”, încasat 24,13 lei");
    assert.equal(textIntrareIngwebpay({ fel: "cron", status: 0, stare: "expirata" }),
      "La verificarea automată: ING spune „înregistrată, neplătită (Created)”, iar pagina de plată a expirat");
    assert.equal(textIntrareIngwebpay({ fel: "cron", status: 0, stare: "trimisa" }), "La verificarea automată: ING spune „înregistrată, neplătită (Created)”");
    assert.equal(textIntrareIngwebpay({ fel: "pornire", status: 6, stare: "respinsa", cod: 116, descriere: "Not sufficient funds" }),
      "La o nouă încercare de plată: ING spune „respinsă (Declined)”, motivul băncii: Not sufficient funds (cod 116)");
    assert.equal(textIntrareIngwebpay({ fel: "panou", status: 4, stare: "platita", incasat: 1413, intors: 1000 }),
      "La verificarea cerută din panou: ING spune „rambursată (Refunded)”, încasat 14,13 lei, întors 10 lei");
    assert.equal(textIntrareIngwebpay({ fel: "cron", status: 4, stare: "platita", intors: "necunoscut" }),
      "La verificarea automată: ING spune „rambursată (Refunded)”, s-au întors bani, nu știm câți");
    assert.equal(textIntrareIngwebpay({ fel: "cron", status: 1, stare: "preautorizata" }), "La verificarea automată: ING spune „pre-autorizată (Approved)”");
    /* Codul bancii se arata numai la refuz: la o plata reusita e zgomot. */
    assert.doesNotMatch(textIntrareIngwebpay({ fel: "cron", status: 2, stare: "platita", cod: 0, descriere: "Request processed successfully" }), /cod|Request/);
  });

  test("inchiderile facute de Edinio si intrarile necunoscute", () => {
    assert.equal(textIntrareIngwebpay({ fel: "inchisa", stare: "expirata" }), "Închisă de Edinio ca neterminată");
    assert.equal(textIntrareIngwebpay({ fel: "inchisa", stare: "eroare" }), "Închisă de Edinio ca nepornită");
    assert.equal(textIntrareIngwebpay({ fel: "ceva_nou" }), "ceva_nou");
    assert.equal(textIntrareIngwebpay({}), "Eveniment");
  });

  test("caseta arata cele mai noi 12 intrari, cele mai noi intai, si sare peste ce nu e intrare", () => {
    const istoric = [
      "gunoi", null, { fara: "data" },
      ...Array.from({ length: 14 }, (_, i) => ({ la: `2026-12-06T10:${String(i).padStart(2, "0")}:00.000Z`, fel: "cron", status: 0, stare: "trimisa" })),
    ];
    const p = arata(rand({ istoric: istoric as never }));
    assert.equal(p.istoric.length, 12);
    assert.equal(p.istoric[0].la, "2026-12-06T10:13:00.000Z");
    assert.equal(p.istoric[11].la, "2026-12-06T10:02:00.000Z");
    assert.deepEqual(arata(rand({ istoric: "nu e lista" as never })).istoric, []);
  });
});

describe("avertismentele de deasupra casetei", () => {
  const titluri = (plati: PlataIngwebpayPanou[]) => avertismenteIngwebpay(plati).map((a) => a.titlu);

  test("o comanda platita cum trebuie nu striga nimic", () => {
    assert.deepEqual(titluri([arata(platita(), PLATITA_PRIN_EA), arata(rand({ stare: "respinsa" }), PLATITA_PRIN_EA), arata(rand({ stare: "expirata" }), PLATITA_PRIN_EA)]), []);
    assert.deepEqual(titluri([]), []);
    assert.deepEqual(titluri([arata(rand())]), []);
  });

  test("plata in plus: se spune ca de aici nu se poate intoarce", () => {
    const a = avertismenteIngwebpay([arata(platita(), PLATITA_PRIN_ALTA)]);
    assert.deepEqual(a.map((x) => x.titlu), ["Clientul a plătit de mai multe ori"]);
    assert.match(a[0].text, /^O plată e în plus față de plata care a plătit comanda\. Întoarce-o din consola ING WebPay/);
    assert.match(a[0].text, /ING WebPay nu oferă magazinelor un apel de rambursare/);
    const doua = avertismenteIngwebpay([arata(platita(), PLATITA_PRIN_ALTA), arata(platita({ id: "2" }), PLATITA_PRIN_ALTA)]);
    assert.match(doua[0].text, /^2 plăți sunt în plus .* Întoarce-le din consola/);
  });

  test("⚠ numarul platilor nelegate e spus cum e: una, ori „clientul a platit de N ori”", () => {
    const una = avertismenteIngwebpay([arata(platita(), comanda({ status: "cancelled" }))]);
    assert.deepEqual(una.map((x) => x.titlu), ["ING WebPay a încasat o plată nelegată de comandă"]);
    assert.match(una[0].text, /comanda nu a fost marcată plătită/);
    const doua = avertismenteIngwebpay([arata(platita(), comanda({ total: 1 })), arata(platita({ id: "2" }), comanda({ total: 1 }))]);
    assert.deepEqual(doua.map((x) => x.titlu), ["ING WebPay a încasat 2 plăți nelegate de comandă"]);
    assert.match(doua[0].text, /Clientul a plătit de 2 ori, .* Cel mult una poate fi a comenzii; pe celelalte întoarce-le din consola/);
  });

  test("⚠⚠ pe o comanda marcata de mana nu se spune „comanda nu a fost marcata platita”; o plata nu striga, doua da", () => {
    assert.deepEqual(titluri([arata(platita(), MARCATA_DE_MANA)]), []);
    const doua = avertismenteIngwebpay([arata(platita(), MARCATA_DE_MANA), arata(platita({ id: "2" }), MARCATA_DE_MANA)]);
    assert.deepEqual(doua.map((x) => x.titlu), ["Comanda are mai multe plăți ING WebPay încasate"]);
    assert.doesNotMatch(doua[0].text, /nu a fost marcată plătită/);
    assert.match(doua[0].text, /Comanda e marcată plătită, dar 2 plăți ING WebPay încasate au rămas nelegate de ea/);
  });

  test("pre-autorizarile: de incasat, ori cu bani blocati degeaba", () => {
    const una = avertismenteIngwebpay([arata(blocata())]);
    assert.deepEqual(una.map((x) => x.titlu), ["O plată e pre-autorizată: banii nu sunt încă încasați"]);
    assert.match(una[0].text, /Încaseaz-o din consola ING WebPay, cu „Complete”, în cel mult 14 zile de la plată \(7 la cardurile Maestro\); neîncasați, banii se deblochează, iar comanda rămâne neplătită\.$/);
    const doua = avertismenteIngwebpay([arata(blocata()), arata(blocata({ id: "2" }))]);
    assert.deepEqual(doua.map((x) => x.titlu), ["2 plăți sunt pre-autorizate: banii nu sunt încă încasați"]);
    assert.match(doua[0].text, /Încasează una .* Pe celelalte eliberează-le cu „Reverse”\.$/);
    assert.deepEqual(titluri([arata(blocata(), comanda({ status: "cancelled" }))]), ["O pre-autorizare nelegată de comandă ține bani blocați"]);
    assert.deepEqual(titluri([arata(blocata(), PLATITA_PRIN_ALTA), arata(blocata({ id: "2" }), MARCATA_DE_MANA)]), ["2 pre-autorizări nelegate de comandă țin bani blocați"]);
  });

  test("o plata intoarsa toata nu mai striga nicaieri", () => {
    for (const c of [PLATITA_PRIN_ALTA, MARCATA_DE_MANA, comanda({ status: "cancelled" }), comanda(), null]) {
      assert.deepEqual(titluri([arata(platita({ intors_bani: 2413 }), c)]), []);
    }
  });

  test("ordinea: intai ce e sigur de intors, apoi ce e de hotarat, apoi banii blocati", () => {
    const amestec = [
      arata(blocata({ id: "4" })),
      arata(blocata({ id: "5" }), comanda({ status: "cancelled" })),
      arata(platita({ id: "3" }), comanda({ total: 1 })),
      arata(platita({ id: "2" }), PLATITA_PRIN_ALTA),
    ];
    assert.deepEqual(titluri(amestec), [
      "Clientul a plătit de mai multe ori",
      "ING WebPay a încasat o plată nelegată de comandă",
      "O plată e pre-autorizată: banii nu sunt încă încasați",
      "O pre-autorizare nelegată de comandă ține bani blocați",
    ]);
  });
});

describe("ce i se spune omului dupa „Verifică la ING”", () => {
  const aplicata = (peste: Partial<Extract<RaspunsIntrebareIng, { fel: "aplicata" }>> = {}): RaspunsIntrebareIng =>
    ({ fel: "aplicata", stare: "platita", decizie: "marcheaza_platita", intors: 0, intorsSchimbat: false, ...peste });
  const spune = (r: RaspunsIntrebareIng) => mesajDupaVerificareIng(r);

  test("⚠⚠ „comanda a fost marcata platita” se spune NUMAI cand marcarea s-a facut la intrebarea asta", () => {
    assert.deepEqual(spune(aplicata()), { lamurit: true, mesaj: "ING WebPay: plata e încasată. Comanda a fost marcată plătită." });
    const decizii = ["deja_platita", "asteapta_incasarea", "semnaleaza", "bani_intorsi", "nimic"] as const;
    for (const decizie of decizii) {
      for (const stare of ["platita", "preautorizata", "trimisa", "in_curs", "respinsa", "expirata", "eroare", "creata", "altceva"]) {
        for (const intors of [0, 500, null]) {
          const r = spune(aplicata({ stare, decizie, intors }));
          assert.ok(!/a fost marcată plătită/.test(r.mesaj), `${stare} · ${decizie} · ${intors}: ${r.mesaj}`);
          assert.equal(r.lamurit, true);
        }
      }
    }
    /* Nici cand `marcheaza_platita` ar veni, din greseala, cu alta stare decat „platita”. */
    for (const stare of ["preautorizata", "trimisa", "respinsa"]) {
      assert.ok(!/marcată plătită/.test(spune(aplicata({ stare })).mesaj));
    }
  });

  test("plata incasata: a comenzii, nelegata, ori fara nimic de spus", () => {
    assert.equal(spune(aplicata({ decizie: "deja_platita" })).mesaj, "ING WebPay: plata e încasată și e plata acestei comenzi.");
    assert.equal(spune(aplicata({ decizie: "semnaleaza" })).mesaj, "ING WebPay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.");
    assert.equal(spune(aplicata({ decizie: "nimic" })).mesaj, "ING WebPay: plata e încasată.");
  });

  test("⚠⚠ banii intorsi bat orice alta veste: nicio plata cu bani intorsi nu e numita simplu „incasata”", () => {
    for (const decizie of ["deja_platita", "semnaleaza", "bani_intorsi", "nimic"] as const) {
      for (const intors of [1, 2413, null]) {
        const nou = spune(aplicata({ decizie, intors, intorsSchimbat: true })).mesaj;
        assert.equal(nou, "ING WebPay: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut.");
        const stiut = spune(aplicata({ decizie, intors, intorsSchimbat: false })).mesaj;
        assert.equal(stiut, "ING WebPay: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.");
        assert.ok(!/e încasată/.test(nou) && !/e încasată/.test(stiut));
      }
    }
  });

  test("plata fara bani luati: se spune limpede ca nu s-au luat", () => {
    assert.equal(spune(aplicata({ stare: "preautorizata", decizie: "asteapta_incasarea" })).mesaj, "ING WebPay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.");
    assert.equal(spune(aplicata({ stare: "preautorizata", decizie: "nimic" })).mesaj, "ING WebPay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.");
    assert.match(spune(aplicata({ stare: "preautorizata", decizie: "semnaleaza" })).mesaj, /pre-autorizare\), dar plata nu se potrivește cu comanda/);
    assert.equal(spune(aplicata({ stare: "trimisa", decizie: "nimic" })).mesaj, "ING WebPay: plata nu a fost făcută încă.");
    assert.match(spune(aplicata({ stare: "in_curs", decizie: "nimic" })).mesaj, /3-D Secure; plata nu e încheiată/);
    assert.equal(spune(aplicata({ stare: "respinsa", decizie: "nimic" })).mesaj, "ING WebPay: plata a fost respinsă. Nu s-au luat bani.");
    assert.equal(spune(aplicata({ stare: "expirata", decizie: "nimic" })).mesaj, "ING WebPay: plata nu a fost terminată. Nu s-au luat bani.");
    assert.equal(spune(aplicata({ stare: "altceva", decizie: "nimic" })).mesaj, "ING WebPay a răspuns; starea plății e cea de mai jos.");
  });

  test("⚠ cand intrebarea n-a lamurit nimic, se spune ca NU S-A SCHIMBAT NIMIC (nu „plata nu e facuta”)", () => {
    const negasita = spune({ fel: "negasita" });
    assert.deepEqual([negasita.lamurit, /nu cunoaște plata aceasta\. Nu am schimbat nimic/.test(negasita.mesaj)], [false, true]);
    const tacere = spune({ fel: "reincearca" });
    assert.deepEqual([tacere.lamurit, /Nu am schimbat nimic; încearcă din nou peste câteva minute/.test(tacere.mesaj)], [false, true]);
    const refuz = spune({ fel: "refuz", deAcces: false });
    assert.deepEqual([refuz.lamurit, /a refuzat întrebarea despre plata aceasta\. Nu am schimbat nimic/.test(refuz.mesaj)], [false, true]);
    const sarita = spune({ fel: "sarita" });
    assert.deepEqual([sarita.lamurit, /nu se poate verifica acum cu datele de acces salvate/.test(sarita.mesaj)], [false, true]);
    for (const r of [negasita, tacere, refuz, sarita]) assert.ok(!/nu a fost făcută|respinsă|Nu s-au luat bani/.test(r.mesaj), r.mesaj);
  });

  test("⚠⚠ un refuz de acces spune ca platile au fost OPRITE si unde se scriu datele din nou", () => {
    const r = spune({ fel: "refuz", deAcces: true });
    assert.equal(r.lamurit, false);
    assert.match(r.mesaj, /^ING WebPay a refuzat datele de acces salvate\./);
    assert.match(r.mesaj, /am oprit plățile prin ING WebPay până le scrii din nou în Integrări > ING WebPay\.$/);
  });
});

describe("textele casetei", () => {
  const sursa = readFileSync(path.join(process.cwd(), "src/lib/ingwebpay/panou.ts"), "utf8");

  test("fara linie lunga si cu diacritice (sunt pentru comerciant)", () => {
    assert.equal(sursa.includes(String.fromCharCode(0x2014)), false);
    assert.equal(CUM_SE_INTORC_BANII_ING, "din consola ING WebPay („Reverse” în aceeași zi, până la ora 22:00; „Refund” după aceea)");
    /* Ghidul bancii nu da un termen pentru „Refund”: cele 120 de zile din el sunt termenul de DISPUTA. Nu se promit. */
    assert.doesNotMatch(sursa.replace(/\/\*[\s\S]*?\*\//g, ""), /120 de zile/);
    for (const eticheta of Object.values(ETICHETA_MOTIV_INGWEBPAY)) assert.doesNotMatch(eticheta, /\.$/);
  });

  test("notificarile si caseta spun la fel cum se intorc banii (aceeasi constanta)", () => {
    const server = readFileSync(path.join(process.cwd(), "src/lib/ingwebpay/server.ts"), "utf8");
    assert.match(server, /import \{ CUM_SE_INTORC_BANII_ING \} from "\.\/panou";/);
    assert.match(server, /const CUM_SE_INTORC = CUM_SE_INTORC_BANII_ING;/);
  });

  test("caseta nu promite ca Edinio intoarce bani", () => {
    assert.doesNotMatch(sursa, /Rambursează din Edinio|rambursăm|întoarcem banii/);
  });
});
