import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY, BUTON_VERIFICA_GPWEBPAY, CUM_SE_INCASEAZA_GPWEBPAY,
  MOTIV_FARA_INTOARCERE,
} from "./cuvinte";
import {
  ETICHETA_MOTIV_GP, avertismenteGp, dialogRambursareGp, mesajDupaVerificareGp, plataGpPentruPanou, textIntrareGp,
  type PiedicaIntrebareGp, type PlataGpPanou, type RandPentruPanouGp, type RaspunsIntrebareGp,
} from "./panou";
import { intoarsaToata as intoarsaToataServer, intorsDin as intorsDinServer, rambursariNeincheiateGp } from "./server";
import { MOTIV_TEXT_STRICAT_PE_DRUM_GP, hotarasteBaniiGp, statusIntregGp, type ComandaPentruBaniGp, type StarePlataGp } from "./stari";

/*
 * CASETA PLATII BCR GP WEBPAY din pagina comenzii: ce arata pentru fiecare plata. Regula e pura
 * (`plataGpPentruPanou`), deci se masoara direct: eticheta, tonul, ce are omul de facut si cand apar butoanele.
 *
 * ⚠ CE PAZESC PROBELE ASTEA, INAINTE DE ORICE:
 *   - caseta nu-i spune omului sa intoarca o plata decat cand STIE ca e in plus (o indrumare gresita e o plata buna
 *     intoarsa); iar pentru o plata cu numarul contestat nu-i spune NICIODATA sa intoarca ori sa elibereze ceva
 *     (banii pot fi ai altei vanzari);
 *   - butonul de rambursare apare numai unde serverul chiar ar trimite rambursarea, iar niciun text nu pomeneste un
 *     buton care nu e pe ecran;
 *   - steagurile casetei urmeaza ACEEASI regula a banilor ca serverul (`hotarasteBaniiGp`, `intoarsaToata`).
 */

const ACUM = "2026-12-07T10:00:00.000Z";
const ID = "00000000-0000-4000-8000-000000000001";
const ALT_ID = "11111111-2222-4333-8444-555555555555";
const NUMAR = 500000000000007;
const UNDE = `în portalul GP webpay, după Order number ${NUMAR}`;
const VERIFICA = `„${BUTON_VERIFICA_GPWEBPAY}”`;
const RAMBURSEAZA = `„${BUTON_RAMBURSEAZA_GPWEBPAY}”`;
const RAMBURSEAZA_IN_PLUS = `„${BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY}”`;
const MANA = "marchează comanda plătită de mână";

function rand(peste: Partial<RandPentruPanouGp> = {}): RandPentruPanouGp {
  return {
    id: ID, stare: "trimisa", suma_bani: 2413, mediu: "live", numar: NUMAR, trimisa_la: ACUM, created_at: ACUM, intors_bani: 0,
    numar_contestat: false, status_banca: null, cod_refuz: null, motiv: null, semnal: null, succes_semnat_la: null, istoric: [],
    ...peste,
  };
}
const platita = (peste: Partial<RandPentruPanouGp> = {}) => rand({ stare: "platita", status_banca: "CAPTURED", ...peste });
const inParte = (peste: Partial<RandPentruPanouGp> = {}) => platita({ status_banca: "PARTIAL_PAYMENT", intors_bani: null, ...peste });
const intoarsa = (peste: Partial<RandPentruPanouGp> = {}) => platita({ status_banca: "REFUNDED", intors_bani: 2413, ...peste });
const blocata = (peste: Partial<RandPentruPanouGp> = {}) => rand({ stare: "preautorizata", status_banca: "PENDING_CAPTURE", ...peste });

function comanda(peste: Partial<NonNullable<ComandaPentruBaniGp>> = {}): NonNullable<ComandaPentruBaniGp> {
  return { status: "pending", payment_status: "unpaid", payment_method: "gpwebpay", total: 24.13, gpwebpay_order_id: null, ...peste };
}
const PLATITA_PRIN_EA = comanda({ status: "confirmed", payment_status: "paid", gpwebpay_order_id: ID });
const RAMBURSATA_PRIN_EA = comanda({ status: "confirmed", payment_status: "refunded", gpwebpay_order_id: ID });
const PLATITA_PRIN_ALTA = comanda({ status: "confirmed", payment_status: "paid", gpwebpay_order_id: ALT_ID });
const MARCATA_DE_MANA = comanda({ status: "confirmed", payment_status: "paid", gpwebpay_order_id: null });
const ANULATA = comanda({ status: "cancelled" });

const arata = (p: RandPentruPanouGp, c: ComandaPentruBaniGp = comanda(), piedica: PiedicaIntrebareGp = null, faraRaspuns = 0) =>
  plataGpPentruPanou(p, c, piedica, faraRaspuns);
const steaguri = (p: PlataGpPanou) =>
  [p.aComenzii && "aComenzii", p.blocata && "blocata", p.deIncasat && "deIncasat", p.inPlus && "inPlus", p.marcataAltfel && "marcataAltfel",
    p.nelegata && "nelegata", p.inVerificare && "inVerificare", p.intoarsaIntegral && "intoarsaIntegral", p.partiala && "partiala",
    p.numarContestat && "numarContestat", p.succesFaraBani && "succesFaraBani", p.incasareNeconfirmata && "incasareNeconfirmata",
    p.faraIntoarcere && "faraIntoarcere"].filter(Boolean);

const PIEDICI: Exclude<PiedicaIntrebareGp, null>[] = ["deconectat", "alte_date", "chei_refuzate", "fara_serviciu", "cheie_necitita"];
const TOATE_STARILE: StarePlataGp[] = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];

describe("plata fara bani", () => {
  test("in drum: eticheta starii, niciun steag, banca se poate intreba, nimic de rambursat", () => {
    for (const [stare, eticheta] of [["trimisa", "Clientul are pagina de plată"], ["in_curs", "În curs la bancă"]] as const) {
      const p = arata(rand({ stare }));
      assert.deepEqual([p.eticheta, p.ton, p.indrumare, p.detaliu, p.motiv], [eticheta, "asteptare", null, null, null]);
      assert.deepEqual(steaguri(p), []);
      assert.deepEqual([p.poateVerifica, p.poateRambursa, p.deRambursatBani, p.intorsBani], [true, false, 0, 0]);
      assert.deepEqual([p.numar, p.mediu, p.sumaBani], [String(NUMAR), "live", 2413]);
    }
    assert.equal(arata(rand({ mediu: "test" })).mediu, "test");
  });

  test("inca nepornita ori nepornita: fara buton (n-a ajuns la GP webpay)", () => {
    const creata = arata(rand({ stare: "creata", trimisa_la: null }));
    assert.deepEqual([creata.eticheta, creata.ton, creata.poateVerifica], ["Se pregătește", "asteptare", false]);
    /* Nici cu formularul dat: o plata `creata` n-a plecat spre banca. */
    assert.equal(arata(rand({ stare: "creata" })).poateVerifica, false);
    const motiv = "GP webpay a respins formularul plății: semnătură greșită (PRCODE 31, SRCODE 0).";
    const eroare = arata(rand({ stare: "eroare", motiv, cod_refuz: "GP_31_0" }));
    assert.deepEqual([eroare.eticheta, eroare.ton, eroare.poateVerifica, eroare.detaliu], ["Nepornită", "rau", false, motiv]);
    /* Fara formular dat, GP webpay n-are ce spune, oricare ar fi starea. */
    for (const stare of TOATE_STARILE) assert.equal(arata(rand({ stare, trimisa_la: null })).poateVerifica, false, stare);
  });

  test("⚠ cu o piedica, plata in drum nu are buton, iar omul afla de ce si unde o cauta", () => {
    const pana = `până atunci, caut-o ${UNDE}; dacă e încasată, ${MANA}.`;
    const asteptat: Record<Exclude<PiedicaIntrebareGp, null>, string> = {
      alte_date: "Edinio nu mai poate verifica plata: plata a pornit cu alt număr de comerciant ori în alt mediu (test ori real) decât cele salvate acum. "
        + `Caut-o în portalul GP webpay, la contul cu care a pornit, după Order number ${NUMAR}; dacă e încasată, ${MANA}.`,
      deconectat: "Edinio nu mai poate verifica plata: BCR GP webpay nu mai e conectat la magazin. Ca verificarea să se reia, "
        + `reconectează contul cu care a pornit plata, din Integrări > BCR GP webpay; ${pana}`,
      chei_refuzate: "Edinio nu mai poate verifica plata: GP webpay a respins cheile salvate. Ca verificarea să se reia, "
        + `scrie din nou cheia privată și parola ei în Integrări > BCR GP webpay; ${pana}`,
      cheie_necitita: "Edinio nu mai poate verifica plata: cheia privată salvată nu se mai poate citi. Ca verificarea să se reia, "
        + `scrie din nou cheia privată și parola ei în Integrări > BCR GP webpay; ${pana}`,
      fara_serviciu: "Serviciul web GP webpay nu e pornit pentru contul tău, deci aflăm ce s-a ales de plată numai dacă clientul se întoarce în magazin. "
        + `Dacă nu se întoarce, caut-o ${UNDE}; dacă e încasată, ${MANA}.`,
    };
    for (const piedica of PIEDICI) {
      for (const stare of ["trimisa", "in_curs"] as const) {
        const p = arata(rand({ stare }), comanda(), piedica);
        assert.equal(p.poateVerifica, false, piedica);
        assert.equal(p.indrumare, asteptat[piedica], `${piedica} ${stare}`);
      }
    }
  });

  test("respinsa: motivul bancii, in cuvinte; o blocare anulata la banca nu e un refuz", () => {
    const r = arata(rand({ stare: "respinsa", cod_refuz: "UNPAID_13", status_banca: "UNPAID" }));
    assert.deepEqual([r.eticheta, r.ton, r.detaliu], ["Respinsă", "rau", "refuzată (autentificarea ori autorizarea nu a reușit) (UNPAID, state 13)"]);
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "GP_30_1" })).detaliu, "refuzată de banca clientului (PRCODE 30, SRCODE 1)");
    const anulata = arata(rand({ stare: "respinsa", cod_refuz: "ANULATA_LA_BANCA" }));
    assert.deepEqual([anulata.eticheta, anulata.detaliu], ["Anulată la bancă", "blocarea a fost anulată la bancă"]);
    /* Un cod de alta forma (scris de mana in baza) nu ajunge in caseta. */
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "<b>x</b>" })).detaliu, null);
  });

  test("neterminata: motivul nostru", () => {
    const e = arata(rand({ stare: "expirata", motiv: "Pagina de plată a expirat fără ca plata să fie făcută." }));
    assert.deepEqual([e.eticheta, e.ton, e.detaliu, e.indrumare], ["Neterminată", "neutru", "Pagina de plată a expirat fără ca plata să fie făcută.", null]);
    assert.equal(e.faraIntoarcere, false);
  });

  test("⚠⚠ fara serviciu web, clientul neintors: NU „neterminata”, ci nelamurita, cu locul unde se cauta", () => {
    const r = rand({ stare: "expirata", motiv: MOTIV_FARA_INTOARCERE });
    const p = arata(r, comanda(), "fara_serviciu");
    assert.deepEqual([p.eticheta, p.ton, p.detaliu, p.faraIntoarcere, p.poateVerifica], ["Nelămurită: clientul nu s-a întors", "asteptare", null, true, false]);
    assert.equal(p.indrumare, "Clientul a primit pagina de plată, dar nu s-a întors în magazin, iar Edinio nu poate întreba banca "
      + `(serviciul web GP webpay nu e pornit pentru contul tău), deci nu știm dacă a plătit. Caut-o ${UNDE}: dacă e încasată, ${MANA}.`);
    /* Serviciul web pornit intre timp: butonul o lamureste. */
    const acum = arata(r);
    assert.equal(acum.poateVerifica, true);
    assert.equal(acum.indrumare, `Clientul a primit pagina de plată, dar nu s-a întors în magazin. Serviciul web GP webpay e acum pornit: apasă ${VERIFICA} ca să afli ce s-a ales de ea.`);
  });

  test("clientul s-a intors cu „reusit” semnat, banii nu se vad inca: se confirma; dupa un sfert de ora, alarma", () => {
    const p = arata(rand({ succes_semnat_la: ACUM }));
    assert.deepEqual([p.eticheta, p.ton], ["Reușită, se confirmă la bancă", "lucru"]);
    assert.equal(p.indrumare, "GP webpay i-a trimis clientului un răspuns semnat că plata a reușit. Edinio așteaptă ca banca să arate banii, "
      + `apoi marchează comanda plătită singur. Cu ${VERIFICA} afli pe loc.`);
    assert.equal(arata(rand({ succes_semnat_la: ACUM }), comanda(), "fara_serviciu").indrumare?.includes(VERIFICA), false);

    const alarma = arata(rand({ succes_semnat_la: ACUM, semnal: "succes_fara_bani" }));
    assert.deepEqual([alarma.eticheta, alarma.ton, alarma.succesFaraBani], ["Clientul are pagina de plată", "rau", true]);
    assert.equal(alarma.indrumare, "GP webpay i-a trimis clientului un răspuns semnat că plata a reușit, dar serviciul web nu arată niciun ban luat pentru ea. "
      + `Verific-o ${UNDE}, înainte să-i ceri clientului să plătească din nou; dacă e încasată, apasă ${VERIFICA}.`);
    /* Si pe o plata inchisa fara bani (un „reusit” contrazis de banca). */
    const contrazisa = arata(rand({ stare: "expirata", semnal: "succes_fara_bani", motiv: "x" }), comanda(), "chei_refuzate");
    assert.equal(contrazisa.indrumare?.endsWith(`dacă e încasată, ${MANA}.`), true);
  });
});

describe("pre-autorizata: banii sunt doar blocati", () => {
  test("pe o comanda in regula: de incasat din portal; comanda se marcheaza singura dupa", () => {
    const p = arata(blocata());
    assert.deepEqual(steaguri(p), ["blocata", "deIncasat"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa, p.deRambursatBani, p.motiv], ["Pre-autorizată, de încasat", "asteptare", false, 0, null]);
    assert.match(p.indrumare ?? "", /^Banii sunt blocați pe cardul clientului, nu încasați \(pre-autorizare\)\. Ca să-i primești, încaseaz-o din portalul GP webpay/);
    assert.match(p.indrumare ?? "", /cu „Verifică la bancă” afli pe loc\.$/);
    const fara = arata(blocata(), comanda(), "fara_serviciu");
    assert.match(fara.indrumare ?? "", /După încasare, marchează comanda plătită de mână: Edinio nu poate întreba banca \(serviciul web GP webpay nu e pornit pentru contul tău\)\. Ca să poată, cere băncii/);
  });

  test("in plus, pe comanda marcata altfel, pe comanda anulata ori stearsa", () => {
    const inPlus = arata(blocata(), PLATITA_PRIN_ALTA);
    assert.deepEqual([inPlus.eticheta, inPlus.ton], ["Pre-autorizare în plus", "rau"]);
    assert.match(inPlus.indrumare ?? "", /eliberează-i din portalul GP webpay \(anularea autorizării\)\.$/);
    assert.equal(arata(blocata(), MARCATA_DE_MANA).eticheta, "Pre-autorizată, comandă marcată fără ea");
    const anulata = arata(blocata(), ANULATA);
    assert.deepEqual([anulata.eticheta, anulata.motiv], ["Pre-autorizată, nelegată de comandă", "comanda e anulată"]);
    assert.match(anulata.indrumare ?? "", /^Comanda e anulată, iar plata ține bani blocați/);
    assert.match(arata(blocata(), null).indrumare ?? "", /^Comanda a fost ștearsă, iar plata ține bani blocați/);
    const suma = arata(blocata(), comanda({ total: 30 }));
    assert.match(suma.indrumare ?? "", /^Lămurește cu clientul \(totalul comenzii s-a schimbat după pornirea plății\)\./);
  });

  test("⚠⚠ cu numarul contestat: de verificat, niciodata „elibereaza”", () => {
    for (const c of [comanda(), PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, null]) {
      const p = arata(blocata({ numar_contestat: true }), c);
      assert.deepEqual([p.eticheta, p.ton, p.numarContestat, p.deIncasat], ["Pre-autorizată, de verificat", "rau", true, false]);
      assert.doesNotMatch(p.indrumare ?? "", /eliberea|elibereaz|întoarce/i);
      assert.match(p.indrumare ?? "", /dacă e a altei vânzări, n-o atinge\.$/);
      assert.equal(p.motiv, ETICHETA_MOTIV_GP.numar_contestat);
    }
  });
});

describe("platita, a comenzii", () => {
  test("a platit comanda: „Plătită”, fara buton de rambursare in caseta (il are caseta „Plată”)", () => {
    const p = arata(platita(), PLATITA_PRIN_EA);
    assert.deepEqual(steaguri(p), ["aComenzii"]);
    assert.deepEqual([p.eticheta, p.ton, p.indrumare, p.poateRambursa, p.poateVerifica, p.motiv], ["Plătită", "bun", null, false, true, null]);
  });

  test("intoarsa toata: dupa cum e trecuta comanda", () => {
    const r = arata(intoarsa(), RAMBURSATA_PRIN_EA);
    assert.deepEqual([r.eticheta, r.ton, r.intoarsaIntegral, r.poateVerifica, r.intorsBani], ["Plătită, apoi întoarsă integral", "neutru", true, false, 2413]);
    assert.equal(r.indrumare, "Toți banii plății s-au întors la client, iar comanda e trecută la „Rambursată”.");
    assert.equal(arata(intoarsa(), PLATITA_PRIN_EA).indrumare,
      "Toți banii plății s-au întors la client, dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei.");
  });

  test("⚠ in parte (PARTIAL_PAYMENT): comanda ramane platita; nu stim cat s-a intors", () => {
    const p = arata(inParte(), PLATITA_PRIN_EA);
    assert.deepEqual([p.eticheta, p.ton, p.partiala, p.intorsBani, p.poateRambursa], ["Plătită, încasată ori întoarsă în parte", "asteptare", true, null, false]);
    assert.equal(p.indrumare, "GP webpay arată plata încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât. Comanda rămâne plătită. "
      + `Edinio întreabă banca din nou, singur; când s-au întors toți banii, comanda trece singură la „Rambursată”. Dacă vrei să întorci și restul, întoarce-l ${UNDE}.`);
    const fara = arata(inParte(), PLATITA_PRIN_EA, "fara_serviciu");
    assert.match(fara.indrumare ?? "", /Verifică plata în portalul GP webpay, după Order number \d+: dacă s-au întors toți banii, schimbă tu starea plății comenzii în „Rambursată”\.$/);
  });

  test("⚠⚠ banca a aratat-o apoi neincasata (#PGP28): „Plătită, neconfirmată la bancă”, de verificat inainte de trimitere", () => {
    const p = arata(platita({ status_banca: null, semnal: "incasare_neconfirmata" }), PLATITA_PRIN_EA);
    assert.deepEqual(steaguri(p), ["aComenzii", "incasareNeconfirmata"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa, p.poateVerifica], ["Plătită, neconfirmată la bancă", "rau", false, true]);
    assert.equal(p.indrumare, "Comanda e marcată plătită prin plata aceasta, dar la ultima verificare banca nu o arăta încasată: banii sunt doar blocați "
      + `pe cardul clientului (pre-autorizare) ori nu au fost luați. Verific-o ${UNDE}, înainte să trimiți comanda. `
      + `Dacă e pre-autorizată, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}; dacă nu e încasată deloc, schimbă starea plății comenzii în „Neplătită”.`
      + ` După încasare, cu ${VERIFICA} afli pe loc.`);
    /* Fara serviciu web: butonul nu e pe ecran, deci nu se pomeneste. */
    assert.equal(arata(platita({ semnal: "incasare_neconfirmata" }), PLATITA_PRIN_EA, "fara_serviciu").indrumare?.includes(VERIFICA), false);
    /* Blocarea eliberata (intoarsa toata): avertismentul nu mai e al ei. */
    assert.equal(arata(intoarsa({ semnal: "incasare_neconfirmata" }), RAMBURSATA_PRIN_EA).incasareNeconfirmata, false);
    /* Pe o plata fara bani, semnalul nu inseamna nimic. */
    assert.equal(arata(rand({ semnal: "incasare_neconfirmata" })).incasareNeconfirmata, false);
  });
});

describe("platita, nu a comenzii", () => {
  test("⚠ in plus (comanda platita prin alta plata GP): de intors, cu butonul", () => {
    const p = arata(platita(), PLATITA_PRIN_ALTA);
    assert.deepEqual(steaguri(p), ["inPlus"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa, p.deRambursatBani, p.motiv], ["Plată în plus", "rau", true, 2413, ETICHETA_MOTIV_GP.plata_dubla]);
    assert.equal(p.indrumare, `Comanda e plătită prin altă plată BCR GP webpay, deci banii acestei plăți sunt în plus: întoarce-i cu ${RAMBURSEAZA_IN_PLUS}, mai jos, ori din portalul GP webpay.`);
    /* Fara serviciu web: din portal, dupa numar. */
    assert.equal(arata(platita(), PLATITA_PRIN_ALTA, "fara_serviciu").indrumare,
      `Comanda e plătită prin altă plată BCR GP webpay, deci banii acestei plăți sunt în plus: întoarce-i ${UNDE}.`);
    /* In parte: restul, din portal. */
    const parte = arata(inParte(), PLATITA_PRIN_ALTA);
    assert.equal(parte.poateRambursa, false);
    assert.equal(parte.indrumare, "GP webpay arată plata încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât. "
      + `Plata e în plus (comanda e plătită prin altă plată BCR GP webpay): întoarce ce a rămas ${UNDE}.`);
  });

  test("comanda marcata platita fara ea: poate fi a ei, ori in plus", () => {
    const p = arata(platita(), MARCATA_DE_MANA);
    assert.deepEqual(steaguri(p), ["marcataAltfel"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa], ["Plătită, comandă marcată fără ea", "info", true]);
    assert.equal(p.indrumare, "Comanda e marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). Dacă ai marcat-o plătită chiar pentru plata aceasta, "
      + `nu mai e nimic de făcut; dacă clientul a plătit și altfel, plata e în plus: întoarce-o cu ${RAMBURSEAZA}, mai jos, ori din portalul GP webpay.`);
  });

  test("se leaga de comanda: fara rambursare; cu serviciul web oprit, omul afla ce poate face", () => {
    const p = arata(platita());
    assert.deepEqual(steaguri(p), ["inVerificare"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa, p.motiv], ["Plătită, se leagă de comandă", "lucru", false, null]);
    assert.equal(p.indrumare, `GP webpay a încasat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva minute; o poți porni și tu, cu ${VERIFICA}.`);
    assert.equal(arata(platita(), comanda(), "fara_serviciu").indrumare,
      "GP webpay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu poate întreba banca: serviciul web GP webpay nu e pornit pentru contul tău. "
      + `Cere băncii să-l pornească, apoi apasă „Verifică legătura” în Integrări > BCR GP webpay (legarea se reia apoi singură), ori verifică plata ${UNDE} și ${MANA}.`);
    assert.equal(arata(platita(), comanda(), "alte_date").indrumare,
      "GP webpay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu poate întreba banca: plata a pornit cu alt număr de comerciant ori în alt mediu "
      + `(test ori real) decât cele salvate acum. Verifică plata ${UNDE} și ${MANA}.`);
  });

  test("nelegata, pe motive: ce e de facut", () => {
    const anulata = arata(platita(), ANULATA);
    assert.deepEqual([anulata.eticheta, anulata.motiv, anulata.poateRambursa], ["Plătită, nelegată de comandă", "comanda e anulată", true]);
    assert.equal(anulata.indrumare, `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata cu ${RAMBURSEAZA}, mai jos, ori din portalul GP webpay. `
      + `Dacă totuși trimiți comanda, reactiveaz-o și apasă ${VERIFICA}, ca plata să se lege de ea.`);
    assert.equal(arata(platita(), ANULATA, "fara_serviciu").indrumare,
      `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${UNDE}. Dacă totuși trimiți comanda, reactiveaz-o și ${MANA}.`);
    assert.equal(arata(platita(), null).indrumare, `Comanda a fost ștearsă din Edinio. Întoarce plata cu ${RAMBURSEAZA}, mai jos, ori din portalul GP webpay.`);
    assert.match(arata(platita(), comanda({ payment_method: "cash_on_delivery" })).indrumare ?? "", /^Metoda de plată a comenzii a fost schimbată după pornirea plății\./);
    assert.equal(arata(platita(), comanda({ total: 30 })).indrumare,
      "Plata e de 24,13 lei, iar comanda are acum 30 lei (a fost modificată după pornirea plății). Lămurește diferența cu clientul: dacă păstrezi plata, "
      + `${MANA}; altfel întoarce-o cu ${RAMBURSEAZA}, mai jos, ori din portalul GP webpay.`);
  });

  test("⚠ in parte, nelegata: verificare in portal, fara buton", () => {
    const p = arata(inParte());
    assert.deepEqual(steaguri(p), ["nelegata", "partiala"]);
    assert.deepEqual([p.motiv, p.poateRambursa, p.intorsBani], [ETICHETA_MOTIV_GP.plata_partiala, false, null]);
    assert.equal(p.indrumare, "GP webpay arată plata încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât, deci comanda nu a fost marcată plătită. "
      + `Verific-o ${UNDE}: dacă suma încasată e cea bună, ${MANA}; altfel lămurește diferența cu clientul și întoarce restul din portalul GP webpay.`);
  });

  test("⚠⚠ numarul contestat: de verificat, fara rambursare, niciodata „intoarce-o”", () => {
    for (const c of [comanda(), PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, null, comanda({ total: 30 })]) {
      const p = arata(platita({ numar_contestat: true }), c);
      assert.deepEqual([p.eticheta, p.ton, p.numarContestat, p.poateRambursa, p.inPlus], ["Plătită, de verificat", "rau", true, false, false]);
      assert.doesNotMatch(p.indrumare ?? "", /întoarce|elibereaz/i);
      assert.match(p.indrumare ?? "", /^La pornire, GP webpay a spus că numărul acestei plăți fusese deja folosit \(PRCODE 14\)/);
      assert.match(p.indrumare ?? "", /Edinio nu o leagă de comandă și nu o rambursează\./);
    }
    /* Comanda marcata chiar prin ea (marcata inainte sa aflam de numar): e a comenzii. */
    assert.equal(arata(platita({ numar_contestat: true }), PLATITA_PRIN_EA).eticheta, "Plătită");
  });

  test("intoarsa toata: nimic de facut; clientul poate plati din nou numai cand pornirea l-ar primi", () => {
    const p = arata(intoarsa());
    assert.deepEqual(steaguri(p), ["intoarsaIntegral"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa, p.poateVerifica, p.motiv], ["Întoarsă integral", "neutru", false, false, null]);
    assert.equal(p.indrumare, "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea; clientul poate plăti comanda din nou.");
    for (const c of [PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, null, comanda({ payment_method: "cash_on_delivery" })]) {
      assert.equal(arata(intoarsa(), c).indrumare, "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.");
    }
  });

  test("bani intorsi fara sa stim cati (nu „in parte”): nu se mai leaga singura", () => {
    for (const r of [platita({ intors_bani: null }), platita({ intors_bani: 1000 })]) {
      const p = arata(r);
      assert.deepEqual([p.eticheta, p.intorsBani, p.poateRambursa, p.motiv], ["Plătită, cu bani întorși", null, false, ETICHETA_MOTIV_GP.bani_intorsi]);
      assert.match(p.indrumare ?? "", /^Din plată s-au întors bani, dar banca nu ne-a spus câți, deci Edinio nu o mai leagă singur de comandă\./);
    }
  });

  test("o rambursare ramasa fara raspuns: spusa intai, fara buton pana se lamureste", () => {
    const p = arata(platita(), PLATITA_PRIN_ALTA, null, 1);
    assert.deepEqual([p.poateRambursa, p.rambursariFaraRaspuns], [false, 1]);
    assert.equal(p.indrumare, "O rambursare pornită din Edinio a rămas fără răspuns de la bancă: nu știm încă dacă banii au plecat. "
      + "Edinio o lămurește singur, întrebând banca; până atunci nu porni alta. "
      + `Comanda e plătită prin altă plată BCR GP webpay, deci banii acestei plăți sunt în plus: întoarce-i ${UNDE}.`);
    const doua = arata(platita(), PLATITA_PRIN_ALTA, "fara_serviciu", 2);
    assert.match(doua.indrumare ?? "", /^2 rambursări pornite din Edinio au rămas fără răspuns de la bancă: nu știm încă dacă banii au plecat\. Verifică plata în portalul GP webpay, după Order number \d+, înainte să încerci din nou\./);
    /* Pe o plata neincasata nu se numara (n-are ce rambursari sa aiba). */
    assert.equal(arata(rand(), comanda(), null, 3).rambursariFaraRaspuns, 0);
  });
});

describe("⚠⚠ butonul de rambursare: exact cand serverul ar trimite rambursarea", () => {
  test("toate conditiile, una cate una", () => {
    const baza = () => arata(platita(), PLATITA_PRIN_ALTA);
    assert.equal(baza().poateRambursa, true);
    const nu: [string, PlataGpPanou][] = [
      ["a comenzii", arata(platita(), PLATITA_PRIN_EA)],
      ["se leaga", arata(platita(), comanda())],
      ["intoarsa toata", arata(intoarsa(), PLATITA_PRIN_ALTA)],
      ["numar contestat", arata(platita({ numar_contestat: true }), PLATITA_PRIN_ALTA)],
      ["in parte", arata(inParte(), PLATITA_PRIN_ALTA)],
      ["bani intorsi, nu stim cati", arata(platita({ intors_bani: 1000 }), PLATITA_PRIN_ALTA)],
      ["fara formular dat", arata(platita({ trimisa_la: null }), PLATITA_PRIN_ALTA)],
      ["o rambursare fara raspuns", arata(platita(), PLATITA_PRIN_ALTA, null, 1)],
      ["pre-autorizata", arata(blocata(), PLATITA_PRIN_ALTA)],
      ["respinsa", arata(rand({ stare: "respinsa" }), PLATITA_PRIN_ALTA)],
      ...PIEDICI.map((piedica) => [`piedica ${piedica}`, arata(platita(), PLATITA_PRIN_ALTA, piedica)] as [string, PlataGpPanou]),
    ];
    for (const [cine, p] of nu) assert.equal(p.poateRambursa, false, cine);
  });
});

/* ─── Matricea: aceeasi regula ca serverul, niciun buton pomenit fara sa fie pe ecran ──────────────────────────── */

const RANDURI: [string, RandPentruPanouGp][] = [
  ["trimisa", rand()],
  ["in_curs", rand({ stare: "in_curs" })],
  ["creata", rand({ stare: "creata", trimisa_la: null })],
  ["reusit semnat", rand({ succes_semnat_la: ACUM })],
  ["reusit fara bani", rand({ succes_semnat_la: ACUM, semnal: "succes_fara_bani" })],
  ["respinsa", rand({ stare: "respinsa", cod_refuz: "UNPAID_6" })],
  ["expirata", rand({ stare: "expirata", motiv: "x" })],
  ["fara intoarcere", rand({ stare: "expirata", motiv: MOTIV_FARA_INTOARCERE })],
  ["eroare", rand({ stare: "eroare", motiv: "x" })],
  ["blocata", blocata()],
  ["blocata, contestata", blocata({ numar_contestat: true })],
  ["platita", platita()],
  ["platita, contestata", platita({ numar_contestat: true })],
  ["in parte", inParte()],
  ["in parte, contestata", inParte({ numar_contestat: true })],
  ["intoarsa", intoarsa()],
  ["intoarsa prin REVERSED", platita({ status_banca: "REVERSED", intors_bani: 2413 })],
  ["bani intorsi", platita({ intors_bani: 1000 })],
  ["platita fara formular", platita({ trimisa_la: null })],
  ["platita, neconfirmata la banca", platita({ status_banca: null, semnal: "incasare_neconfirmata" })],
];
const COMENZI: [string, ComandaPentruBaniGp][] = [
  ["neplatita", comanda()],
  ["platita prin ea", PLATITA_PRIN_EA],
  ["rambursata prin ea", RAMBURSATA_PRIN_EA],
  ["platita prin alta", PLATITA_PRIN_ALTA],
  ["marcata de mana", MARCATA_DE_MANA],
  ["anulata", ANULATA],
  ["stearsa", null],
  ["alta metoda", comanda({ payment_method: "cash_on_delivery" })],
  ["alt total", comanda({ total: 30 })],
];

describe("matricea starilor, comenzilor si piedicilor", () => {
  test("⚠ steagurile urmeaza regula serverului (`hotarasteBaniiGp`, `intoarsaToata`, `intorsDin`)", () => {
    for (const [nr, r] of RANDURI) {
      for (const [nc, c] of COMENZI) {
        for (const piedica of [null, ...PIEDICI]) {
          for (const faraRaspuns of [0, 1]) {
            const p = arata(r, c, piedica, faraRaspuns);
            const cine = `${nr} / ${nc} / ${piedica} / ${faraRaspuns}`;
            const intrata = r.stare === "platita";
            const d = intrata || r.stare === "preautorizata"
              ? hotarasteBaniiGp({
                stare: r.stare as StarePlataGp, idPlata: r.id, sumaCerutaBani: Number(r.suma_bani), intors: intrata ? intorsDinServer(r) : "nimic",
                partiala: intrata && statusIntregGp(r.status_banca) === "PARTIAL_PAYMENT", numarContestat: r.numar_contestat, comanda: c,
              })
              : { fel: "nimic" as const };
            assert.equal(p.intoarsaIntegral, intoarsaToataServer(r as never), cine);
            assert.equal(p.inVerificare, d.fel === "marcheaza_platita", cine);
            assert.equal(p.deIncasat, d.fel === "asteapta_incasarea", cine);
            if (p.inPlus) assert.deepEqual(d, { fel: "semnaleaza", motiv: "plata_dubla" }, cine);
            if (p.marcataAltfel) assert.deepEqual(d, { fel: "semnaleaza", motiv: "platita_altfel" }, cine);
            if (p.aComenzii) assert.equal(c?.payment_status === "paid" || c?.payment_status === "refunded", true, cine);
            /* Cel mult un fel de legatura. */
            assert.ok([p.aComenzii, p.inPlus, p.marcataAltfel, p.nelegata, p.inVerificare, p.deIncasat].filter(Boolean).length <= 1, cine);
            if (p.poateRambursa) {
              assert.equal(intrata && intorsDinServer(r) === "nimic" && !r.numar_contestat && statusIntregGp(r.status_banca) !== "PARTIAL_PAYMENT"
                && piedica === null && !!r.trimisa_la && faraRaspuns === 0 && !p.aComenzii && !p.inVerificare, true, cine);
              assert.equal(p.deRambursatBani, 2413, cine);
            }
          }
        }
      }
    }
  });

  test("⚠ niciun buton pomenit fara sa fie pe ecran; nicio „intoarce” pe un numar contestat; fara linie lunga", () => {
    for (const [nr, r] of RANDURI) {
      for (const [nc, c] of COMENZI) {
        for (const piedica of [null, ...PIEDICI]) {
          for (const faraRaspuns of [0, 1]) {
            const p = arata(r, c, piedica, faraRaspuns);
            const cine = `${nr} / ${nc} / ${piedica} / ${faraRaspuns}`;
            const tot = [p.eticheta, p.indrumare ?? "", p.detaliu ?? "", p.motiv ?? ""].join(" | ");
            if (!p.poateVerifica) assert.equal(tot.includes(VERIFICA), false, cine);
            if (!p.poateRambursa) {
              assert.equal(tot.includes(RAMBURSEAZA), false, cine);
              assert.equal(tot.includes(RAMBURSEAZA_IN_PLUS), false, cine);
            }
            if (p.numarContestat && !p.aComenzii) assert.doesNotMatch(p.indrumare ?? "", /întoarce|elibereaz/i, cine);
            assert.equal(tot.includes(String.fromCharCode(0x2014)), false, cine);
            /* Numarul dupa care omul cauta plata in portal sta mereu pe caseta, langa ea. */
            assert.equal(p.numar, String(NUMAR), cine);
          }
        }
      }
    }
  });
});

describe("istoricul, in cuvinte", () => {
  const MID = `ednR1x${"a".repeat(32)}`;
  test("fiecare fel de intrare", () => {
    const cazuri: [Record<string, unknown>, string][] = [
      [{ fel: "pornita" }, "Plata a pornit; Edinio a pregătit formularul semnat"],
      [{ fel: "formular" }, "Clientul a primit formularul semnat și a plecat spre pagina de plată GP webpay"],
      [{ fel: "intoarcere", prin: "adresa", semnat: false, motiv: "fara raspunsul bancii" }, "Clientul s-a întors în magazin fără răspunsul băncii"],
      [{ fel: "intoarcere", prin: "corp", semnat: false, motiv: "semnatura nu se verifica" }, "Clientul s-a întors cu un răspuns care nu se verifică cu certificatul GP webpay; nu l-am folosit"],
      [{ fel: "intoarcere", prin: "adresa", semnat: false, motiv: MOTIV_TEXT_STRICAT_PE_DRUM_GP },
        "Clientul s-a întors cu răspunsul băncii, dar textul lui are diacritice care nu ajung întregi prin adresă, deci nu se poate verifica; nu l-am folosit"],
      [{ fel: "intoarcere", prin: "adresa", semnat: true, legat: false, motiv: "alt MD" }, "Clientul s-a întors cu un răspuns semnat de GP webpay, dar pentru altă plată; nu l-am folosit"],
      [{ fel: "intoarcere", prin: "adresa", semnat: true, cod: "GP_0_0" }, "Clientul s-a întors cu răspunsul semnat al GP webpay: plata a reușit"],
      [{ fel: "intoarcere", prin: "adresa", semnat: true, cod: "GP_50_0" }, "Clientul s-a întors cu răspunsul semnat al GP webpay: clientul a renunțat (PRCODE 50, SRCODE 0)"],
      [{ fel: "intoarcere", stare: "platita", state: "7", status: "CAPTURED" }, "La întoarcerea clientului în magazin: banca spune „bani încasați (CAPTURED)”"],
      [{ fel: "cron", stare: "platita", state: "11", status: "REFUNDED", intors: "tot" }, "La verificarea automată: banca spune „rambursată integral (REFUNDED)”, întoarsă toată"],
      [{ fel: "panou", stare: "platita", state: "7", status: "PARTIAL_PAYMENT", intors: "nestiut" },
        "La verificarea cerută din panou: banca spune „încasată ori rambursată în parte (PARTIAL_PAYMENT)”, încasată ori întoarsă în parte, nu știm cât"],
      [{ fel: "pornire", stare: "respinsa", state: "13", status: "UNPAID", cod: "UNPAID_13" },
        "La o nouă încercare de plată: banca spune „neplătită (UNPAID)”, motivul: refuzată (autentificarea ori autorizarea nu a reușit) (UNPAID, state 13)"],
      [{ fel: "cron", stare: "expirata", state: "1", status: "PENDING_AUTHORIZATION" },
        "La verificarea automată: banca spune „plată pornită, încă neautorizată (PENDING_AUTHORIZATION)”, plata a fost socotită neterminată"],
      [{ fel: "cron", stare: "expirata", banca: "necunoscuta" }, "La verificarea automată: GP webpay nu cunoaște plata, deci a fost socotită neterminată"],
      [{ fel: "semnat", stare: "platita" }, "Răspunsul semnat al GP webpay, adus de client: plata a reușit"],
      [{ fel: "semnat", stare: "platita", din: "cron" }, "Răspunsul semnat al GP webpay (adus de client, aplicat la verificarea automată): plata a reușit"],
      [{ fel: "semnat", stare: "respinsa", cod: "GP_30_1" }, "Răspunsul semnat al GP webpay, adus de client: plata a fost refuzată: refuzată de banca clientului (PRCODE 30, SRCODE 1)"],
      [{ fel: "semnat", stare: "expirata", cod: "GP_35_0" }, "Răspunsul semnat al GP webpay, adus de client: plata nu a fost terminată: sesiunea de plată a expirat (PRCODE 35, SRCODE 0)"],
      [{ fel: "inchisa", stare: "eroare", cod: "GP_31_0" }, "Închisă ca nepornită: semnătură greșită (PRCODE 31, SRCODE 0)"],
      [{ fel: "inchisa", stare: "eroare" }, "Închisă de Edinio ca nepornită"],
      [{ fel: "inchisa", stare: "expirata" }, "Închisă de Edinio ca neterminată"],
      [{ fel: "inchisa", stare: "expirata", motiv: "fara_intoarcere" }, "Închisă fără răspuns: clientul nu s-a întors, iar serviciul web GP webpay nu e pornit (nu știm dacă a plătit)"],
      [{ fel: "rambursare_ceruta", id: MID, suma_bani: 2413 }, "Rambursare cerută din Edinio: 24,13 lei (cererea 1)"],
      [{ fel: "rambursare", id: MID, cod: "REFUNDED" }, "GP webpay a primit rambursarea (rambursată integral (REFUNDED)) (cererea 1)"],
      [{ fel: "rambursare", id: MID, cod: "11" }, "GP webpay a primit rambursarea (state 11) (cererea 1)"],
      [{ fel: "rambursare_refuzata", id: MID, cod: "GP_18_0" }, "GP webpay a refuzat rambursarea: rambursările ar depăși suma încasată (PRCODE 18, SRCODE 0); banii nu au plecat (cererea 1)"],
      [{ fel: "rambursare_nesigura", id: MID, cod: "RETEA" }, "Răspunsul la rambursare nu a ajuns ori nu spune nimic sigur; nu știm încă dacă banii au plecat (cererea 1)"],
      [{ fel: "rambursare_nesigura", id: MID, cod: "GP_80_0" }, "Răspunsul la rambursare nu a ajuns ori nu spune nimic sigur (messageId deja folosit (PRCODE 80, SRCODE 0)); nu știm încă dacă banii au plecat (cererea 1)"],
      [{ fel: "rambursare_oprita", id: MID, cod: "deja_trimisa" }, "Rambursarea nu a mai plecat: fusese deja trimisă la bancă (cererea 1)"],
      [{ fel: "rambursare_oprita", id: MID, cod: "registru_blocat" }, "Rambursarea nu a plecat: altă operație a plății e în lucru ori a rămas fără răspuns (cererea 1)"],
      [{ fel: "rambursare_oprita", id: MID, cod: "registru_cazut" }, "Rambursarea nu a plecat: registrul operațiilor nu a răspuns (cererea 1)"],
      [{ fel: "rambursare_lamurita", id: MID }, "Rambursarea rămasă fără răspuns apare făcută la bancă (plata e întoarsă toată) (cererea 1)"],
      [{ fel: "altceva" }, "altceva"],
      [{}, "Eveniment"],
    ];
    for (const [i, t] of cazuri) assert.equal(textIntrareGp(i), t, JSON.stringify(i));
  });

  test("un id de rambursare de alta forma nu ajunge in caseta; nici un status ciudat", () => {
    assert.equal(textIntrareGp({ fel: "rambursare_ceruta", id: "<script>", suma_bani: 1 }), "Rambursare cerută din Edinio: 0,01 lei");
    assert.equal(textIntrareGp({ fel: "rambursare", id: MID, cod: "<b>" }), "GP webpay a primit rambursarea (cererea 1)");
  });

  test("cele mai noi intai, cel mult 12; intrarile fara data nu se arata", () => {
    const istoric = [
      ...Array.from({ length: 20 }, (_, n) => ({ la: `2026-12-07T10:${String(n).padStart(2, "0")}:00.000Z`, fel: "cron", stare: "trimisa", state: "1", status: "PENDING_AUTHORIZATION" })),
      { fel: "pornita" },
      "text",
      null,
    ];
    const p = arata(rand({ istoric }));
    assert.equal(p.istoric.length, 12);
    assert.equal(p.istoric[0].la, "2026-12-07T10:19:00.000Z");
    assert.equal(p.istoric[11].la, "2026-12-07T10:08:00.000Z");
    assert.deepEqual(arata(rand({ istoric: "nu e lista" })).istoric, []);
  });

  test("rambursarile fara soarta le numara serverul (`rambursariNeincheiateGp`), cu aceleasi urme ca istoricul", () => {
    const istoric = [
      { la: ACUM, fel: "rambursare_ceruta", id: MID, suma_bani: 2413 },
      { la: ACUM, fel: "rambursare_nesigura", id: MID, cod: "RETEA" },
    ];
    assert.deepEqual(rambursariNeincheiateGp(istoric), [MID]);
    assert.deepEqual(rambursariNeincheiateGp([...istoric, { la: ACUM, fel: "rambursare_lamurita", id: MID }]), []);
  });
});

describe("dupa „Verifică la bancă”", () => {
  const m = (r: RaspunsIntrebareGp) => mesajDupaVerificareGp(r, NUMAR);
  const ap = (stare: string, decizie: Extract<RaspunsIntrebareGp, { fel: "aplicata" }>["decizie"], intors: "nimic" | "tot" | "nestiut" = "nimic", intorsSchimbat = false) =>
    m({ fel: "aplicata", stare, decizie, intors, intorsSchimbat });

  test("ce nu a lamurit nimic", () => {
    assert.deepEqual(m({ fel: "nelamurita" }), { lamurit: false, mesaj: `Răspunsul GP webpay despre plată nu ajunge pentru o hotărâre. Nu am schimbat nimic; verifică plata ${UNDE}.` });
    assert.deepEqual(m({ fel: "refuz", deChei: true }), {
      lamurit: false,
      mesaj: "GP webpay a respins cheile salvate. Ca să nu mai trimitem cereri semnate cu ele, plățile prin BCR GP webpay se opresc până scrii din nou cheia privată și parola ei în Integrări > BCR GP webpay.",
    });
    assert.equal(m({ fel: "refuz", deChei: false }).mesaj, `GP webpay a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o ${UNDE}.`);
    assert.deepEqual(m({ fel: "reincearca" }), {
      lamurit: false, mesaj: "GP webpay nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute.",
    });
    /* GPE a raspuns, semnat, cu o eroare: nu se spune „nu a raspuns”. */
    assert.deepEqual(m({ fel: "reincearca", cod: "GP_1000_0" }), {
      lamurit: false, mesaj: "GP webpay a răspuns cu o eroare: problemă tehnică (PRCODE 1000, SRCODE 0). Nu am schimbat nimic; încearcă din nou peste câteva minute.",
    });
    assert.equal(m({ fel: "reincearca", cod: "GP_99_1" }).mesaj.startsWith("GP webpay a răspuns cu o eroare: PRCODE 99, SRCODE 1. "), true);
    assert.equal(m({ fel: "reincearca", cod: "<b>x</b>" }).mesaj.startsWith("GP webpay nu a răspuns"), true);
    /* Piedicile casetei le opreste apelantul inainte; aici ajung numai cheile care nu se pot deschide. */
    assert.deepEqual(m({ fel: "sarita" }), {
      lamurit: false,
      mesaj: "Cheia privată salvată nu se poate deschide cu parola ei, ori certificatul GP webpay salvat nu se poate citi, deci nu putem întreba banca. "
        + "Scrie din nou cheia privată, parola ei și certificatul în Integrări > BCR GP webpay, apoi salvează.",
    });
  });

  test("ce a aflat, pe stari", () => {
    assert.deepEqual(ap("platita", "marcheaza_platita"), { lamurit: true, mesaj: "GP webpay: plata e încasată. Comanda a fost marcată plătită." });
    assert.equal(ap("platita", "bani_intorsi", "tot", true).mesaj, "GP webpay: toți banii plății s-au întors la client (am aflat acum). Vezi mai jos ce urmează.");
    assert.equal(ap("platita", "deja_platita", "tot").mesaj, "GP webpay: nimic nou. Toți banii plății s-au întors la client, cum știam deja.");
    assert.equal(ap("platita", "semnaleaza", "nestiut", true).mesaj, "GP webpay: plata e încasată ori rambursată doar în parte (am aflat acum). Vezi mai jos ce ai de făcut.");
    assert.equal(ap("platita", "deja_platita", "nestiut").mesaj, "GP webpay: nimic nou. Plata e încasată ori rambursată doar în parte, cum știam deja; vezi mai jos.");
    assert.equal(ap("platita", "deja_platita", "nimic", true).mesaj, "GP webpay arată acum plata încasată întreagă, fără bani întorși.");
    assert.equal(ap("platita", "deja_platita").mesaj, "GP webpay: plata e încasată și e plata acestei comenzi.");
    assert.equal(ap("platita", "semnaleaza").mesaj, "GP webpay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.");
    assert.equal(ap("platita", "nimic").mesaj, "GP webpay: plata e încasată.");
    assert.match(ap("preautorizata", "semnaleaza").mesaj, /nu se potrivește cu comanda/);
    assert.equal(ap("preautorizata", "asteapta_incasarea").mesaj, "GP webpay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.");
    assert.equal(ap("trimisa", "nimic").mesaj, "GP webpay: clientul nu a plătit încă.");
    assert.match(ap("in_curs", "nimic").mesaj, /3-D Secure/);
    assert.match(ap("respinsa", "nimic").mesaj, /^GP webpay: plata e închisă fără bani luați/);
    assert.equal(ap("expirata", "nimic").mesaj, "GP webpay: plata nu a fost terminată. Nu s-au luat bani.");
    assert.equal(ap("eroare", "nimic").mesaj, "GP webpay a răspuns; starea plății e cea de mai jos.");
  });
});

describe("avertismentele de deasupra casetei", () => {
  const titluri = (plati: PlataGpPanou[]) => avertismenteGp(plati).map((a) => a.titlu);

  test("nimic de spus pentru o comanda platita curat", () => {
    assert.deepEqual(avertismenteGp([arata(platita(), PLATITA_PRIN_EA), arata(rand({ stare: "expirata", motiv: "x" }), PLATITA_PRIN_EA)]), []);
  });

  test("platile in plus: cu butonul numai cand il are fiecare", () => {
    const cuButon = avertismenteGp([arata(platita(), PLATITA_PRIN_ALTA)]);
    assert.deepEqual(cuButon, [{
      titlu: "Clientul a plătit de mai multe ori",
      text: `O plată e în plus față de plata care a plătit comanda. Întoarce-o cu ${RAMBURSEAZA_IN_PLUS}, mai jos, ori din portalul GP webpay.`,
    }]);
    const amestec = avertismenteGp([arata(platita(), PLATITA_PRIN_ALTA), arata(platita({ id: ALT_ID.replace("1111", "2222") }), PLATITA_PRIN_ALTA, null, 1)]);
    assert.match(amestec[0].text, /^2 plăți sunt în plus/);
    assert.equal(amestec[0].text.includes(RAMBURSEAZA_IN_PLUS), false);
  });

  test("⚠⚠ o plata cu numarul contestat NU se numara printre ale clientului: are avertismentul ei", () => {
    const plati = [arata(platita(), ANULATA), arata(platita({ numar_contestat: true }), ANULATA)];
    const a = avertismenteGp(plati);
    assert.deepEqual(a.map((x) => x.titlu), ["BCR GP webpay a încasat o plată nelegată de comandă", "O plată trebuie verificată în portal"]);
    assert.doesNotMatch(a.map((x) => x.text).join(" "), /de 2 ori|întoarce-le/);
    assert.match(a[1].text, /înainte să marchezi comanda plătită ori să întorci ceva\.$/);
    /* Si o pre-autorizare cu numarul contestat: nu „elibereaza”. */
    const b = avertismenteGp([arata(blocata({ numar_contestat: true }))]);
    assert.deepEqual(b.map((x) => x.titlu), ["O plată trebuie verificată în portal"]);
  });

  test("doua plati nelegate: cel mult una e a comenzii", () => {
    const a = avertismenteGp([arata(platita(), ANULATA), arata(platita({ id: ALT_ID }), ANULATA)]);
    assert.equal(a[0].titlu, "BCR GP webpay a încasat 2 plăți nelegate de comandă");
    assert.equal(a[0].text, `Clientul a plătit de 2 ori, iar Edinio nu a legat plățile de comandă. Cel mult una poate fi a comenzii; pe celelalte întoarce-le cu ${RAMBURSEAZA}, `
      + "mai jos, ori din portalul GP webpay. Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.");
  });

  test("ce nu se stie: rambursari fara raspuns, „reusit” fara bani, clientul neintors; apoi banii blocati", () => {
    assert.deepEqual(titluri([
      arata(platita(), PLATITA_PRIN_EA, null, 1),
      arata(rand({ semnal: "succes_fara_bani", succes_semnat_la: ACUM })),
      arata(platita({ id: ALT_ID, semnal: "incasare_neconfirmata" }), comanda({ status: "confirmed", payment_status: "paid", gpwebpay_order_id: ALT_ID })),
      arata(rand({ stare: "expirata", motiv: MOTIV_FARA_INTOARCERE }), comanda(), "fara_serviciu"),
      arata(blocata()),
      arata(blocata(), ANULATA),
    ]), [
      "O rambursare a rămas fără răspuns de la bancă",
      "GP webpay a semnat „reușit”, dar banca nu arată bani",
      "Comanda e marcată plătită, dar banca nu arată banii încasați",
      "Nu știm dacă o plată a fost făcută",
      "O plată e pre-autorizată: banii nu sunt încă încasați",
      "O pre-autorizare nelegată de comandă ține bani blocați",
    ]);
  });
});

describe("dialogul rambursarii", () => {
  test("in plus, pe comanda marcata altfel, nelegata", () => {
    assert.deepEqual(dialogRambursareGp({ inPlus: true, marcataAltfel: false, deRambursatBani: 2413 }), {
      titlu: "Rambursezi plata în plus prin BCR GP webpay?",
      text: "Se întorc cumpărătorului, prin BCR GP webpay, toți banii plății: 24,13 lei. Edinio întreabă întâi banca și trimite rambursarea numai dacă plata e "
        + "încasată întreagă, fără bani întorși. Banii pleacă acum și nu pot fi rechemați. Comanda rămâne plătită, prin cealaltă plată.",
    });
    assert.match(dialogRambursareGp({ inPlus: false, marcataAltfel: true, deRambursatBani: 2413 }).text, /schimb-o tu după rambursare\.$/);
    const d = dialogRambursareGp({ inPlus: false, marcataAltfel: false, deRambursatBani: 100 });
    assert.equal(d.titlu, "Rambursezi plata prin BCR GP webpay?");
    assert.match(d.text, /1 lei\. .*Starea comenzii nu se schimbă\.$/);
  });
});

describe("gasite la proba mutatiilor (08.12.2026)", () => {
  test("o stare necunoscuta (ori stricata) se arata asa cum e: fara butoane, fara indrumare", () => {
    const p = arata(rand({ stare: "ciudata" }));
    assert.deepEqual([p.eticheta, p.ton, p.poateVerifica, p.poateRambursa, p.indrumare], ["ciudata", "neutru", false, false, null]);
  });

  test("numai o plata INTRATA are bani intorsi: la una fara bani ori doar blocata, caseta spune 0", () => {
    for (const p of [blocata({ intors_bani: null }), blocata({ intors_bani: 2413 }), rand({ stare: "respinsa", intors_bani: null }),
      rand({ stare: "expirata", intors_bani: 2413 })]) {
      assert.equal(arata(p).intorsBani, 0, `${p.stare} ${String(p.intors_bani)}`);
    }
  });

  test("⚠ o comanda RAMBURSATA nu se mai plateste: plata ei ramane a ei, iar la alta plata intoarsa nu se spune „poate plati din nou”", () => {
    /* Plata comenzii, cu numarul contestat (regula se opreste la el): tot a comenzii. */
    assert.equal(arata(platita({ numar_contestat: true }), RAMBURSATA_PRIN_EA).aComenzii, true);
    assert.equal(arata(intoarsa({ id: ALT_ID }), RAMBURSATA_PRIN_EA).indrumare,
      "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.");
  });

  test("banii intorsi (nu stim cat) pe o plata nelegata: steagul „nelegata” si avertismentul de deasupra casetei", () => {
    const p = arata(platita({ intors_bani: 1000 }));
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.deepEqual(avertismenteGp([p]).map((a) => a.titlu), ["BCR GP webpay a încasat o plată nelegată de comandă"]);
  });

  test("„reusit fara bani” si „clientul nu s-a intors” numai la platile fara bani: nu la una incasata ori blocata", () => {
    for (const p of [platita({ semnal: "succes_fara_bani" }), blocata({ semnal: "succes_fara_bani" }),
      platita({ motiv: MOTIV_FARA_INTOARCERE }), blocata({ motiv: MOTIV_FARA_INTOARCERE })]) {
      const x = arata(p, PLATITA_PRIN_EA);
      assert.deepEqual([x.succesFaraBani, x.faraIntoarcere], [false, false], `${p.stare} ${String(p.semnal)} ${String(p.motiv)}`);
    }
    /* Nici avertismentele de deasupra casetei. */
    assert.deepEqual(avertismenteGp([arata(platita({ semnal: "succes_fara_bani", motiv: MOTIV_FARA_INTOARCERE }), PLATITA_PRIN_EA)]), []);
  });

  test("„Anulată la bancă” numai la o plata respinsa: acelasi cod pe alta stare nu schimba eticheta", () => {
    for (const stare of ["creata", "trimisa", "in_curs", "expirata", "eroare"] as const) {
      assert.equal(arata(rand({ stare, cod_refuz: "ANULATA_LA_BANCA" })).eticheta, arata(rand({ stare })).eticheta, stare);
    }
  });

  test("⚠⚠ butonul de rambursare NU apare la o plata incasata doar in parte, oricat ar scrie la „intors”", () => {
    assert.equal(arata(inParte({ intors_bani: 0 })).poateRambursa, false);
    assert.equal(arata(inParte({ intors_bani: 0 }), PLATITA_PRIN_ALTA).poateRambursa, false);
  });

  test("banii deja intorsi se spun si la o plata nelegata (comanda anulata): omul are de intors doar restul", () => {
    assert.match(arata(platita({ intors_bani: 1000 }), ANULATA).indrumare ?? "",
      /^Din plată s-au întors bani, dar banca nu ne-a spus câți\. Comanda e anulată, /);
  });

  test("plata comenzii, cu numarul contestat: fara motiv de „nelegata”", () => {
    assert.equal(arata(platita({ numar_contestat: true }), PLATITA_PRIN_EA).motiv, null);
  });

  test("numarul contestat se spune numai la o plata cu bani (incasata ori blocata): nu la una in drum, neterminata ori refuzata", () => {
    for (const stare of ["trimisa", "expirata", "respinsa"] as const) {
      const p = arata(rand({ stare, numar_contestat: true }));
      assert.equal(p.numarContestat, false, stare);
      assert.deepEqual(avertismenteGp([p]), [], stare);
    }
  });

  test("in istoric ajung numai coduri cunoscute, intregi: un cod cu ceva in jur nu se arata", () => {
    for (const cod of ["x GP_30_1", "GP_30_1 x", "UNPAID_13\n", " ANULATA_LA_BANCA"]) {
      assert.equal(textIntrareGp({ fel: "intoarcere", prin: "get", semnat: true, cod }), "Clientul s-a întors cu răspunsul semnat al GP webpay", cod);
      assert.equal(textIntrareGp({ fel: "inchisa", stare: "eroare", cod }), "Închisă de Edinio ca nepornită", cod);
    }
  });

  test("numarul cererii de rambursare se arata numai in forma lui (1..99): altfel deloc", () => {
    const hex = "0123456789abcdef".repeat(2);
    assert.equal(textIntrareGp({ fel: "rambursare_ceruta", id: `ednR7x${hex}`, suma_bani: 100 }), "Rambursare cerută din Edinio: 1 lei (cererea 7)");
    for (const id of [`ednR0x${hex}`, `ednR100x${hex}`, `ednR07x${hex}`]) {
      assert.equal(textIntrareGp({ fel: "rambursare_ceruta", id, suma_bani: 100 }), "Rambursare cerută din Edinio: 1 lei", id);
    }
  });

  test("dupa „Verifică la bancă”, un cod de eroare cu ceva in jur nu ajunge in mesaj", () => {
    for (const cod of ["x GP_30_1", "GP_30_1 x", "GP_30_1\n"]) {
      assert.equal(mesajDupaVerificareGp({ fel: "reincearca", cod }, NUMAR).mesaj,
        "GP webpay nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute.", cod);
    }
  });

  test("avertismentele numara numai ce trebuie: contestata a comenzii ori intoarsa toata, neconfirmata nelegata, una pe comanda marcata", () => {
    const titluriDin = (plati: PlataGpPanou[]) => avertismenteGp(plati).map((a) => a.titlu);
    assert.deepEqual(titluriDin([arata(platita({ numar_contestat: true }), PLATITA_PRIN_EA)]), []);
    assert.deepEqual(titluriDin([arata(intoarsa({ numar_contestat: true }))]), []);
    assert.deepEqual(titluriDin([arata(platita({ semnal: "incasare_neconfirmata" }))]), []);
    assert.deepEqual(titluriDin([arata(platita(), MARCATA_DE_MANA)]), []);
  });

  test("pre-autorizarile: una in plus tine bani blocati (avertisment), iar la mai multe de incasat se spune ce faci cu celelalte", () => {
    assert.deepEqual(avertismenteGp([arata(blocata(), PLATITA_PRIN_ALTA)]).map((a) => a.titlu), ["O pre-autorizare nelegată de comandă ține bani blocați"]);
    const doua = avertismenteGp([arata(blocata()), arata(blocata({ id: ALT_ID }))]);
    assert.deepEqual(doua.map((a) => a.titlu), ["2 plăți sunt pre-autorizate: banii nu sunt încă încasați"]);
    assert.match(doua[0].text, / Pe celelalte eliberează-le /);
  });
});

describe("⚠ caseta e citita si din browser", () => {
  test("panou.ts, stari.ts, cuvinte.ts si config.ts nu importa nimic de pe server ori din `node:`", () => {
    const PERMISE: Record<string, string[]> = {
      "panou.ts": ["@/types/database.types", "@/lib/utils/format", "./config", "./cuvinte", "./stari"],
      "stari.ts": ["./config"],
      "cuvinte.ts": [],
      "config.ts": [],
    };
    for (const [fisier, permise] of Object.entries(PERMISE)) {
      const sursa = readFileSync(new URL(`./${fisier}`, import.meta.url), "utf8");
      const importuri = [...sursa.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm)].map((x) => x[1]);
      assert.deepEqual(importuri.filter((i) => !permise.includes(i)), [], fisier);
      assert.equal(/require\(|import\(/.test(sursa), false, fisier);
    }
  });
});
