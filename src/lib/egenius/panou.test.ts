import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { MONEDA_EGENIUS } from "./config";
import {
  BUTON_RAMBURSEAZA_EGENIUS, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS, BUTON_VERIFICA_EGENIUS, CUM_SE_INTORC_BANII_EGENIUS, PORTAL_EGENIUS,
} from "./cuvinte";
import {
  ETICHETA_MOTIV_EGENIUS, avertismenteEgenius, dialogRambursareEgenius, mesajDupaVerificareEgenius, plataPentruPanou, textIntrareEgenius,
  type PiedicaIntrebareEgenius, type PlataEgeniusPanou, type RandPentruPanou, type RaspunsIntrebareEgenius,
} from "./panou";
import { intoarsaToata, rambursariNeincheiate } from "./server";
import { hotarasteBaniiEgenius, type ComandaPentruBani, type StarePlataEgenius } from "./stari";

/*
 * CASETA PLATII UNICREDIT EGENIUS din pagina comenzii: ce arata pentru fiecare plata. Regula e pura
 * (`plataPentruPanou`), deci se masoara direct: eticheta, tonul, ce are omul de facut si cand apar butoanele.
 *
 * ⚠ CE PAZESC PROBELE ASTEA, INAINTE DE ORICE:
 *   - caseta nu-i spune omului sa intoarca o plata decat cand STIE ca e in plus (o indrumare gresita e o plata buna
 *     intoarsa);
 *   - butonul de rambursare apare numai unde are sens si se poate, iar niciun text nu pomeneste un buton care nu e pe
 *     ecran;
 *   - steagurile casetei urmeaza ACEEASI regula a banilor ca serverul (`hotarasteBaniiEgenius`, `intoarsaToata`).
 */

const ACUM = "2026-12-07T10:00:00.000Z";
/** Id-ul platii = „Order ID” la banca. */
const ID = "00000000-0000-4000-8000-000000000001";
const ALT_ID = "11111111-2222-4333-8444-555555555555";
const VERIFICA = `„${BUTON_VERIFICA_EGENIUS}”`;
const RAMBURSEAZA = `„${BUTON_RAMBURSEAZA_EGENIUS}”`;
const RAMBURSEAZA_IN_PLUS = `„${BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS}”`;
const CU_BUTONUL = `cu ${RAMBURSEAZA}, mai jos, ori din Merchant Administration`;
const CU_BUTONUL_IN_PLUS = `cu ${RAMBURSEAZA_IN_PLUS}, mai jos, ori din Merchant Administration`;
const DIN_PORTAL = "din Merchant Administration, după Order ID";

function rand(peste: Partial<RandPentruPanou> = {}): RandPentruPanou {
  return {
    id: ID, stare: "trimisa", suma_bani: 2413, mediu: "live", sesiune_id: "SESSION0002776555630000000000001", created_at: ACUM,
    incasat_bani: null, autorizat_bani: null, intors_bani: 0, contestata: false, cod_refuz: null, motiv: null, semnal: null, istoric: [],
    ...peste,
  };
}
const platita = (peste: Partial<RandPentruPanou> = {}) => rand({ stare: "platita", incasat_bani: 2413, autorizat_bani: 2413, ...peste });
const blocata = (peste: Partial<RandPentruPanou> = {}) => rand({ stare: "preautorizata", autorizat_bani: 2413, ...peste });

function comanda(peste: Partial<NonNullable<ComandaPentruBani>> = {}): NonNullable<ComandaPentruBani> {
  return { status: "pending", payment_status: "unpaid", payment_method: "egenius", total: 24.13, egenius_order_id: null, ...peste };
}
const PLATITA_PRIN_EA = comanda({ status: "confirmed", payment_status: "paid", egenius_order_id: ID });
const PLATITA_PRIN_ALTA = comanda({ status: "confirmed", payment_status: "paid", egenius_order_id: ALT_ID });
const MARCATA_DE_MANA = comanda({ status: "confirmed", payment_status: "paid", egenius_order_id: null });
const ANULATA = comanda({ status: "cancelled" });

const arata = (p: RandPentruPanou, c: ComandaPentruBani = comanda(), piedica: PiedicaIntrebareEgenius = null, faraRaspuns = 0) =>
  plataPentruPanou(p, c, piedica, faraRaspuns);
const steaguri = (p: PlataEgeniusPanou) =>
  [p.aComenzii && "aComenzii", p.blocata && "blocata", p.deIncasat && "deIncasat", p.inPlus && "inPlus", p.marcataAltfel && "marcataAltfel",
    p.nelegata && "nelegata", p.inVerificare && "inVerificare", p.intoarsaIntegral && "intoarsaIntegral", p.contestata && "contestata",
    p.succesFaraBani && "succesFaraBani"].filter(Boolean);

const PIEDICI: Exclude<PiedicaIntrebareEgenius, null>[] = ["deconectat", "alte_date", "acces_refuzat", "parola_necitita"];
const TOATE_STARILE: StarePlataEgenius[] = ["creata", "trimisa", "in_curs", "preautorizata", "platita", "respinsa", "expirata", "eroare"];

describe("plata fara bani", () => {
  test("in drum: eticheta starii, niciun steag, banca se poate intreba, nimic de rambursat", () => {
    for (const [stare, eticheta] of [["trimisa", "Clientul are pagina de plată"], ["in_curs", "În curs la bancă"]] as const) {
      const p = arata(rand({ stare }));
      assert.equal(p.eticheta, eticheta);
      assert.equal(p.ton, "asteptare");
      assert.deepEqual(steaguri(p), []);
      assert.equal(p.indrumare, null);
      assert.equal(p.detaliu, null);
      assert.equal(p.motiv, null);
      assert.equal(p.poateVerifica, true);
      assert.equal(p.poateRambursa, false);
      assert.equal(p.deRambursatBani, 0);
      assert.equal(p.intorsBani, 0);
    }
  });

  test("inca nepornita ori nepornita: fara buton (n-a ajuns la client)", () => {
    const creata = arata(rand({ stare: "creata", sesiune_id: null }));
    assert.deepEqual([creata.eticheta, creata.ton, creata.poateVerifica], ["Se pornește la bancă", "asteptare", false]);
    /* Nici cu o sesiune scrisa: plata nu a fost data clientului. */
    assert.equal(arata(rand({ stare: "creata" })).poateVerifica, false);
    const eroare = arata(rand({ stare: "eroare", sesiune_id: null, motiv: "Banca a refuzat pornirea plății (INVALID_REQUEST)." }));
    assert.deepEqual([eroare.eticheta, eroare.ton, eroare.poateVerifica], ["Nepornită", "rau", false]);
    assert.equal(eroare.detaliu, "Banca a refuzat pornirea plății (INVALID_REQUEST).");
    /* Fara sesiune banca nu are ce spune, oricare ar fi starea. */
    for (const stare of TOATE_STARILE) assert.equal(arata(rand({ stare, sesiune_id: null })).poateVerifica, false, stare);
  });

  test("⚠ cu o piedica, plata in drum nu are buton, iar omul afla de ce si unde o cauta", () => {
    const asteptat: Record<Exclude<PiedicaIntrebareEgenius, null>, string> = {
      alte_date: "Edinio nu mai poate verifica plata: plata a pornit cu alt ID de comerciant decât cel salvat acum. "
        + "Caut-o în Merchant Administration, la contul cu care a pornit, după Order ID; dacă e încasată, marchează comanda plătită de mână.",
      deconectat: "Edinio nu mai poate verifica plata: UniCredit eGenius nu mai e conectat la magazin. Ca verificarea să se reia, "
        + "reconectează contul cu care a pornit plata, din Integrări > UniCredit eGenius; până atunci, caut-o în Merchant Administration, după Order ID; "
        + "dacă e încasată, marchează comanda plătită de mână.",
      acces_refuzat: "Edinio nu mai poate verifica plata: UniCredit eGenius a refuzat datele de acces salvate. Ca verificarea să se reia, "
        + "scrie din nou parola API în Integrări > UniCredit eGenius; până atunci, caut-o în Merchant Administration, după Order ID; "
        + "dacă e încasată, marchează comanda plătită de mână.",
      parola_necitita: "Edinio nu mai poate verifica plata: parola API salvată nu se mai poate citi. Ca verificarea să se reia, "
        + "scrie din nou parola API în Integrări > UniCredit eGenius; până atunci, caut-o în Merchant Administration, după Order ID; "
        + "dacă e încasată, marchează comanda plătită de mână.",
    };
    for (const piedica of PIEDICI) {
      for (const stare of ["trimisa", "in_curs"] as const) {
        const p = arata(rand({ stare }), comanda(), piedica);
        assert.equal(p.indrumare, asteptat[piedica], `${piedica} · ${stare}`);
        assert.equal(p.poateVerifica, false);
      }
      /* O plata incheiata fara bani nu cere nimic, nici cu piedica. */
      for (const stare of ["respinsa", "expirata", "eroare", "creata"] as const) {
        assert.equal(arata(rand({ stare }), comanda(), piedica).indrumare, null, `${piedica} · ${stare}`);
      }
    }
  });

  test("respinsa: motivul bancii in cuvinte, cu codul ei; fara cod nu se inventeaza unul", () => {
    const p = arata(rand({ stare: "respinsa", cod_refuz: "INSUFFICIENT_FUNDS" }));
    assert.deepEqual([p.eticheta, p.ton, p.detaliu], ["Respinsă", "rau", "fonduri insuficiente (INSUFFICIENT_FUNDS)"]);
    assert.equal(p.poateVerifica, true, "o plata respinsa se poate reintreba (clientul poate reincerca pe aceeasi pagina)");
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: null })).detaliu, null);
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "ANULATA_LA_BANCA" })).detaliu, "plata a fost anulată la bancă");
    /*
     * Anulata la banca (pre-autorizare eliberata din portal) NU e un refuz: alta eticheta, acelasi ton (fara bani).
     * Gasit in proba din Chrome (07.12.2026): #PEGN15, eliberata din consola, aparea „Respinsă”. Codul se citeste ca
     * pentru detaliu (curatat de spatii), iar eticheta tine numai de o plata respinsa.
     */
    const anulata = arata(rand({ stare: "respinsa", cod_refuz: " ANULATA_LA_BANCA " }));
    assert.deepEqual([anulata.eticheta, anulata.ton, anulata.detaliu], ["Anulată la bancă", "rau", "plata a fost anulată la bancă"]);
    assert.equal(arata(rand({ stare: "expirata", cod_refuz: "ANULATA_LA_BANCA" })).eticheta, "Neterminată");
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "DECLINED" })).eticheta, "Respinsă");
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "  DECLINED " })).detaliu, "refuzată de banca clientului (DECLINED)");
    assert.equal(arata(rand({ stare: "respinsa", cod_refuz: "COD_NOU" })).detaliu, "respinsă (COD_NOU)");
    /* Codul de refuz al unei plati care nu e respinsa nu se arata. */
    assert.equal(arata(platita({ cod_refuz: "DECLINED" }), PLATITA_PRIN_EA).detaliu, null);
  });

  test("neterminata si nepornita: motivul scris la inchidere, taiat la 300 de semne", () => {
    const p = arata(rand({ stare: "expirata", motiv: "  Clientul nu a terminat plata.  " }));
    assert.deepEqual([p.eticheta, p.ton, p.detaliu], ["Neterminată", "neutru", "Clientul nu a terminat plata."]);
    assert.equal(arata(rand({ stare: "expirata", motiv: null })).detaliu, null);
    assert.equal(arata(rand({ stare: "expirata", motiv: "x".repeat(400) })).detaliu, "x".repeat(300));
    /* Motivul de inchidere al unei plati incasate nu e un detaliu al ei. */
    assert.equal(arata(platita({ motiv: "ceva" }), PLATITA_PRIN_EA).detaliu, null);
  });

  test("⚠ pagina bancii a spus „reusit”, iar banca nu arata bani: omul afla INAINTE sa ceara clientului sa plateasca din nou", () => {
    for (const stare of ["trimisa", "in_curs", "respinsa", "expirata"] as const) {
      const p = arata(rand({ stare, semnal: "succes_fara_bani" }));
      assert.equal(p.succesFaraBani, true, stare);
      assert.equal(p.ton, "rau", stare);
      assert.equal(p.indrumare, "Pagina băncii i-a spus clientului că plata a reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ea. "
        + `Verific-o în Merchant Administration, după Order ID, înainte să-i ceri clientului să plătească din nou; dacă e încasată, apasă ${VERIFICA}.`, stare);
    }
    /* Fara acces la banca, nu i se spune sa apese un buton care nu e pe ecran (vestea asta bate si textul piedicii). */
    const fara = arata(rand({ semnal: "succes_fara_bani" }), comanda(), "acces_refuzat");
    assert.match(fara.indrumare ?? "", /înainte să-i ceri clientului să plătească din nou; dacă e încasată, marchează comanda plătită de mână\.$/);
    assert.equal(fara.poateVerifica, false);
    /* Un semnal ramas dintr-o veste veche nu se arata pe o plata cu bani. */
    assert.equal(arata(platita({ semnal: "succes_fara_bani" }), PLATITA_PRIN_EA).succesFaraBani, false);
    assert.equal(arata(blocata({ semnal: "succes_fara_bani" })).succesFaraBani, false);
  });

  test("mediul platii: o plata de test se arata „test” (de aici eticheta „Mod test”), una reala „live”", () => {
    assert.equal(arata(rand({ mediu: "test" })).mediu, "test");
    assert.equal(arata(rand({ mediu: "live" })).mediu, "live");
  });

  test("o stare pe care nu o stim se arata asa cum e, fara steaguri si fara butoane", () => {
    const p = arata(rand({ stare: "ciudata" }));
    assert.deepEqual([p.eticheta, p.ton, p.indrumare, p.detaliu], ["ciudata", "neutru", null, null]);
    assert.deepEqual(steaguri(p), []);
    assert.deepEqual([p.poateVerifica, p.poateRambursa], [false, false]);
  });
});

describe("plata care a platit comanda", () => {
  test("platita: verde, nimic de facut; fara buton de rambursare aici (il are caseta „Plată”)", () => {
    const p = arata(platita(), PLATITA_PRIN_EA);
    assert.deepEqual(steaguri(p), ["aComenzii"]);
    assert.deepEqual([p.eticheta, p.ton, p.indrumare, p.motiv], ["Plătită", "bun", null, null]);
    assert.deepEqual([p.poateVerifica, p.poateRambursa, p.deRambursatBani], [true, false, 2413]);
    /* Fara total luat tinut minte (rand vechi), se socoteste suma platii. */
    assert.equal(arata(platita({ incasat_bani: null }), PLATITA_PRIN_EA).deRambursatBani, 2413);
  });

  test("din ea s-a intors o parte: se spune cat, comanda ramane platita", () => {
    const p = arata(platita({ intors_bani: 1000 }), PLATITA_PRIN_EA);
    assert.deepEqual([p.eticheta, p.ton], ["Plătită, întoarsă în parte", "asteptare"]);
    assert.equal(p.indrumare, "Din plată s-au întors 10 lei din 24,13 lei. Comanda rămâne plătită.");
    assert.deepEqual([p.intorsBani, p.deRambursatBani, p.poateRambursa], [1000, 1413, false]);
    /* Si un singur ban intors se spune. */
    const unBan = arata(platita({ intors_bani: 1 }), PLATITA_PRIN_EA);
    assert.deepEqual([unBan.eticheta, unBan.indrumare], ["Plătită, întoarsă în parte", "Din plată s-au întors 0,01 lei din 24,13 lei. Comanda rămâne plătită."]);
  });

  test("s-au intors bani si nu stim cati: Edinio intreaba singur; fara acces, omul se uita in portal", () => {
    const p = arata(platita({ intors_bani: null }), PLATITA_PRIN_EA);
    assert.deepEqual([p.eticheta, p.intorsBani, p.deRambursatBani], ["Plătită, cu bani întorși", null, 0]);
    assert.equal(p.indrumare, "Din plată s-au întors bani, dar banca nu ne-a spus încă câți. Edinio întreabă banca din nou, singur; "
      + `cu ${VERIFICA} afli pe loc. Când s-au întors toți, comanda trece singură la „Rambursată”.`);
    const fara = arata(platita({ intors_bani: null }), PLATITA_PRIN_EA, "alte_date");
    assert.equal(fara.indrumare, "Din plată s-au întors bani, dar banca nu ne-a spus încă câți, iar Edinio nu mai poate întreba banca "
      + "(plata a pornit cu alt ID de comerciant decât cel salvat acum). Verifică plata în Merchant Administration, după Order ID: "
      + "dacă s-au întors toți, schimbă tu starea plății comenzii în „Rambursată”.");
  });

  test("intoarsa toata: nu mai cere nimic; se spune daca starea comenzii a urmat", () => {
    const urmata = arata(platita({ intors_bani: 2413 }), comanda({ status: "refunded", payment_status: "refunded", egenius_order_id: ID }));
    assert.deepEqual(steaguri(urmata), ["aComenzii", "intoarsaIntegral"]);
    assert.deepEqual([urmata.eticheta, urmata.ton], ["Plătită, apoi întoarsă integral", "neutru"]);
    assert.equal(urmata.indrumare, "Toți banii plății s-au întors la client, iar comanda e trecută la „Rambursată”.");
    assert.deepEqual([urmata.poateVerifica, urmata.poateRambursa], [false, false]);
    const neurmata = arata(platita({ intors_bani: 2413 }), PLATITA_PRIN_EA);
    assert.equal(neurmata.indrumare, "Toți banii plății s-au întors la client, dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei.");
    /* Intors peste cat s-a luat (EXCESSIVELY_REFUNDED) e tot „toata”, iar de rambursat nu ramane nimic: niciodata sub zero. */
    const peste = arata(platita({ intors_bani: 3000 }), PLATITA_PRIN_EA);
    assert.deepEqual([peste.intoarsaIntegral, peste.deRambursatBani], [true, 0]);
    const nelegataPeste = arata(platita({ intors_bani: 3000 }), ANULATA);
    assert.deepEqual([nelegataPeste.deRambursatBani, nelegataPeste.poateRambursa], [0, false]);
  });

  test("contestata de client: banii sunt retinuti de banca, iar Edinio nu trimite nicio rambursare", () => {
    const p = arata(platita({ contestata: true }), PLATITA_PRIN_EA);
    assert.deepEqual(steaguri(p), ["aComenzii", "contestata"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateRambursa], ["Plătită, contestată de client", "rau", false]);
    assert.equal(p.indrumare, "Clientul a contestat plata la banca lui. Banii contestați sunt reținuți de bancă până se lămurește contestația: "
      + "urmărește-o în Merchant Administration, după Order ID. Cât e contestată, Edinio nu trimite nicio rambursare pentru ea.");
    assert.match(arata(platita({ contestata: true, intors_bani: 1000 }), PLATITA_PRIN_EA).indrumare ?? "",
      /^Din plată s-au întors 10 lei din 24,13 lei\. Clientul a contestat plata/);
  });

  test("⚠⚠ banca arata luat MAI MULT decat suma: ramane plata comenzii, iar diferenta se intoarce din portal", () => {
    /* Regula se opreste la suma (regula 1) inaintea comenzii: fara garda, plata comenzii ar parea „nelegata”, cu buton. */
    const d = hotarasteBaniiEgenius({
      stare: "platita", idPlata: ID, sumaBancaBani: 2413, monedaBanca: MONEDA_EGENIUS, sumaCerutaBani: 2413, confirmatBani: 3000,
      intorsBani: 0, contestata: false, comanda: PLATITA_PRIN_EA,
    });
    assert.deepEqual(d, { fel: "semnaleaza", motiv: "suma_banca_diferita" });
    const p = arata(platita({ incasat_bani: 3000 }), PLATITA_PRIN_EA);
    assert.deepEqual(steaguri(p), ["aComenzii"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv, p.poateRambursa], ["Plătită, luat mai mult la bancă", "rau", null, false]);
    assert.equal(p.indrumare, "UniCredit eGenius arată încasați 30 lei pentru plata aceasta, mai mult decât suma ei (24,13 lei). "
      + "Verific-o în Merchant Administration, după Order ID și întoarce diferența de acolo: rambursarea din Edinio întoarce toată plata, nu numai diferența.");
    assert.deepEqual(avertismenteEgenius([p]), []);
  });
});

describe("⚠⚠ plata incasata care NU a platit comanda", () => {
  test("comanda platita prin ALTA plata eGenius: in plus, cu butonul ei", () => {
    const p = arata(platita(), PLATITA_PRIN_ALTA);
    assert.deepEqual(steaguri(p), ["inPlus"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv], ["Plată în plus", "rau", "comanda era deja plătită prin altă plată UniCredit eGenius"]);
    assert.equal(p.indrumare, `Comanda e plătită prin altă plată UniCredit eGenius, deci banii acestei plăți sunt în plus: întoarce-i ${CU_BUTONUL_IN_PLUS}.`);
    assert.deepEqual([p.poateRambursa, p.deRambursatBani], [true, 2413]);
    /* Fara acces la banca, butonul nu e, iar textul nu-l pomeneste. */
    for (const piedica of PIEDICI) {
      const fara = arata(platita(), PLATITA_PRIN_ALTA, piedica);
      assert.equal(fara.poateRambursa, false, piedica);
      assert.equal(fara.indrumare, `Comanda e plătită prin altă plată UniCredit eGenius, deci banii acestei plăți sunt în plus: întoarce-i ${DIN_PORTAL}.`, piedica);
    }
  });

  test("plata in plus intoarsa in parte, apoi toata, ori nu stim cat", () => {
    const parte = arata(platita({ intors_bani: 1000 }), PLATITA_PRIN_ALTA);
    assert.equal(parte.inPlus, true);
    assert.equal(parte.indrumare, "Din plată s-au întors 10 lei din 24,13 lei. Plata e în plus (comanda e plătită prin altă plată UniCredit eGenius): "
      + `întoarce și restul ${CU_BUTONUL_IN_PLUS}.`);
    assert.deepEqual([parte.poateRambursa, parte.deRambursatBani], [true, 1413]);
    const toata = arata(platita({ intors_bani: 2413 }), PLATITA_PRIN_ALTA);
    assert.deepEqual(steaguri(toata), ["intoarsaIntegral"]);
    assert.deepEqual([toata.eticheta, toata.motiv, toata.poateRambursa], ["Întoarsă integral", null, false]);
    assert.equal(toata.indrumare, "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.");
    const necunoscut = arata(platita({ intors_bani: null }), PLATITA_PRIN_ALTA);
    assert.deepEqual([necunoscut.inPlus, necunoscut.poateRambursa, necunoscut.deRambursatBani], [true, false, 0]);
    assert.equal(necunoscut.indrumare, "Din plată s-au întors bani, dar banca nu ne-a spus încă câți. Plata e în plus (comanda e plătită prin altă plată "
      + "UniCredit eGenius): verifică în Merchant Administration, după Order ID că s-a întors toată.");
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
      ["platita", comanda({ status: "confirmed", payment_status: "paid", egenius_order_id: ALT_ID })],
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

  test("⚠⚠ comanda MARCATA DE MANA: plata NU e numita „in plus”, iar omul NU e trimis s-o intoarca fara conditie", () => {
    const p = arata(platita(), MARCATA_DE_MANA);
    assert.deepEqual(steaguri(p), ["marcataAltfel"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv], ["Plătită, comandă marcată fără ea", "info", "comanda era deja marcată plătită, fără legătură cu plata aceasta"]);
    assert.equal(p.indrumare, "Comanda e marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). Dacă ai marcat-o plătită chiar "
      + `pentru plata aceasta, nu mai e nimic de făcut; dacă clientul a plătit și altfel, plata e în plus: întoarce-o ${CU_BUTONUL}.`);
    assert.equal(p.poateRambursa, true);
    assert.match(dialogRambursareEgenius(p).text, /Starea comenzii nu se schimbă: dacă ai marcat-o plătită chiar pentru plata aceasta, schimb-o tu după rambursare\.$/);
  });

  test("comanda anulata: nelegata, cu cele doua drumuri (intoarce-o ori reactiveaz-o si verifica)", () => {
    const p = arata(platita(), ANULATA);
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv], ["Plătită, nelegată de comandă", "asteptare", "comanda e anulată"]);
    assert.equal(p.indrumare, `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${CU_BUTONUL}. `
      + `Dacă totuși trimiți comanda, reactiveaz-o și apasă ${VERIFICA}, ca plata să se lege de ea.`);
    const fara = arata(platita(), ANULATA, "alte_date");
    assert.equal(fara.indrumare, `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${DIN_PORTAL}. `
      + "Dacă totuși trimiți comanda, reactiveaz-o și marchează comanda plătită de mână.");
    /* O comanda rambursata e si ea inchisa. */
    assert.equal(arata(platita(), comanda({ status: "refunded" })).motiv, "comanda e anulată");
  });

  test("alta metoda de plata pe comanda, total schimbat, comanda stearsa", () => {
    const metoda = arata(platita(), comanda({ payment_method: "cash_on_delivery" }));
    assert.equal(metoda.motiv, "comanda are acum altă metodă de plată");
    assert.equal(metoda.indrumare, "Metoda de plată a comenzii a fost schimbată după pornirea plății. Lămurește cu clientul cum plătește: dacă rămâne "
      + `la plata aceasta, marchează comanda plătită de mână; dacă e în plus, întoarce-o ${CU_BUTONUL}.`);
    const total = arata(platita(), comanda({ total: 30 }));
    assert.equal(total.motiv, "totalul comenzii s-a schimbat după pornirea plății");
    assert.equal(total.indrumare, "Plata e de 24,13 lei, iar comanda are acum 30 lei (a fost modificată după pornirea plății). Lămurește diferența cu "
      + `clientul: dacă păstrezi plata, marchează comanda plătită de mână; altfel întoarce-o ${CU_BUTONUL}.`);
    assert.match(arata(platita(), comanda({ total: "nu e numar" })).indrumare ?? "", /iar comanda are acum alt total \(/);
    const stearsa = arata(platita(), null);
    assert.deepEqual([stearsa.motiv, stearsa.nelegata, stearsa.poateRambursa], ["comanda a fost ștearsă", true, true]);
    assert.equal(stearsa.indrumare, `Comanda a fost ștearsă din Edinio. Întoarce plata ${CU_BUTONUL}.`);
  });

  test("nelegata din care s-a intors deja o parte: se spune intai ce s-a intors, iar butonul intoarce restul", () => {
    const p = arata(platita({ intors_bani: 1000 }), ANULATA);
    assert.match(p.indrumare ?? "", /^Din plată s-au întors 10 lei din 24,13 lei\. Comanda e anulată, deci nu a fost marcată plătită\./);
    assert.deepEqual([p.deRambursatBani, p.poateRambursa], [1413, true]);
    assert.match(dialogRambursareEgenius(p).text, /banii plății care nu s-au întors încă: 14,13 lei\./);
  });

  test("ce nu se vede pe rand vine din motivul tinut minte: alta suma ori alta moneda la banca", () => {
    const p = arata(platita({ semnal: "suma_banca_diferita" }), comanda());
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.equal(p.motiv, "UniCredit eGenius a raportat altă sumă ori altă monedă decât am cerut");
    assert.equal(p.indrumare, "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut. Verific-o în Merchant "
      + "Administration, după Order ID, apoi hotărăște: dacă o păstrezi ca plată a comenzii, marchează comanda plătită de mână; "
      + `altfel întoarce-o ${CU_BUTONUL}.`);
    /* Luat peste suma, pe o comanda platita prin alta plata: comanda nu e „nemarcata”, iar plata e probabil in plus. */
    const peste = arata(platita({ incasat_bani: 3000 }), PLATITA_PRIN_ALTA);
    assert.deepEqual([peste.nelegata, peste.inPlus, peste.deRambursatBani], [true, false, 3000]);
    assert.equal(peste.indrumare, "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut, iar comanda e deja marcată "
      + `plătită. Verific-o în Merchant Administration, după Order ID; dacă e în plus, întoarce-o ${CU_BUTONUL}.`);
    /* Regula se opreste la suma inaintea comenzii: textul spune si cum sta comanda (stearsa, anulata). */
    assert.equal(arata(platita({ incasat_bani: 3000 }), null).indrumare, "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât "
      + `am cerut, iar comanda a fost ștearsă din Edinio. Verific-o în Merchant Administration, după Order ID, apoi întoarce-o ${CU_BUTONUL}.`);
    assert.equal(arata(platita({ incasat_bani: 3000 }), ANULATA).indrumare, "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât "
      + `am cerut, iar comanda e anulată. Verific-o în Merchant Administration, după Order ID, apoi întoarce-o ${CU_BUTONUL}. Dacă totuși trimiți comanda, `
      + "reactiveaz-o și marchează comanda plătită de mână.");
    /* O comanda „Rambursată” e socotita tot anulata (ca in regula): omului nu i se spune s-o marcheze platita. */
    assert.equal(arata(platita({ incasat_bani: 3000 }), comanda({ status: "refunded" })).indrumare,
      arata(platita({ incasat_bani: 3000 }), ANULATA).indrumare);
    /* Un semnal vechi al altui motiv nu tine nelegata o plata pe care regula o leaga acum. */
    assert.equal(arata(platita({ semnal: "comanda_anulata" }), comanda()).inVerificare, true);
  });

  test("banca a incasat mai putin decat suma: nelegata; butonul intoarce cat s-a luat", () => {
    const p = arata(platita({ incasat_bani: 1000 }), comanda());
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.equal(p.motiv, "banca a încasat mai puțin decât suma plății");
    assert.equal(p.indrumare, "Banca a încasat din plată 10 lei, mai puțin decât suma ei (24,13 lei), deci comanda nu a fost marcată plătită. "
      + `Lămurește cu clientul: dacă păstrezi suma încasată ca plată a comenzii, marchează comanda plătită de mână; altfel întoarce-o ${CU_BUTONUL}.`);
    assert.deepEqual([p.deRambursatBani, p.poateRambursa], [1000, true]);
    /* Ce s-a intors se spune din cat a LUAT banca, nu din suma platii. */
    const intoarsa = arata(platita({ incasat_bani: 1000, intors_bani: 400 }), comanda());
    assert.match(intoarsa.indrumare ?? "", /^Din plată s-au întors 4 lei din 10 lei, deci Edinio nu o mai leagă singur de comandă\./);
    assert.deepEqual([intoarsa.deRambursatBani, intoarsa.poateRambursa], [600, true]);
  });

  test("⚠ potrivita cu comanda, dar comanda nemarcata: se leaga (ori se reia singura); fara buton de rambursare", () => {
    const p = arata(platita(), comanda());
    assert.deepEqual(steaguri(p), ["inVerificare"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv, p.poateRambursa], ["Plătită, se leagă de comandă", "lucru", null, false]);
    assert.equal(p.indrumare, "UniCredit eGenius a încasat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva "
      + `minute; o poți porni și tu, cu ${VERIFICA}.`);
    const refuzat = arata(platita(), comanda(), "acces_refuzat");
    assert.equal(refuzat.indrumare, "UniCredit eGenius a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca: "
      + "UniCredit eGenius a refuzat datele de acces salvate. Scrie din nou parola API în Integrări > UniCredit eGenius (legarea se reia apoi "
      + "singură), ori verifică plata în Merchant Administration, după Order ID și marchează comanda plătită de mână.");
    const alteDate = arata(platita(), comanda(), "alte_date");
    assert.equal(alteDate.indrumare, "UniCredit eGenius a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca: "
      + "plata a pornit cu alt ID de comerciant decât cel salvat acum. Verifică plata în Merchant Administration, după Order ID și marchează comanda plătită de mână.");
  });

  test("⚠ comanda poarta plata, dar starea ei de plata a fost trecuta de mana pe „neplatita”: plata nu se arata „a comenzii”", () => {
    /* `egenius_order_id` ramane scris; caseta nu spune „A plătit comanda” unei comenzi neplatite. Hotaraste regula: se leaga din nou. */
    const p = arata(platita(), comanda({ egenius_order_id: ID }));
    assert.deepEqual(steaguri(p), ["inVerificare"]);
    assert.deepEqual([p.eticheta, p.aComenzii, p.poateRambursa], ["Plătită, se leagă de comandă", false, false]);
  });

  test("⚠⚠ din plata s-au intors bani si comanda e neplatita: nu se mai leaga singura, iar omul afla de ce", () => {
    const p = arata(platita({ intors_bani: 1000 }), comanda());
    assert.deepEqual(steaguri(p), ["nelegata"]);
    assert.deepEqual([p.eticheta, p.motiv], ["Plătită, cu bani întorși", "din ea s-au întors bani"]);
    assert.equal(p.indrumare, "Din plată s-au întors 10 lei din 24,13 lei, deci Edinio nu o mai leagă singur de comandă. Dacă păstrezi restul ca "
      + `plată a comenzii, marchează comanda plătită de mână; altfel întoarce și restul ${CU_BUTONUL}.`);
    assert.deepEqual([p.poateRambursa, p.deRambursatBani], [true, 1413]);
    const necunoscut = arata(platita({ intors_bani: null }), comanda());
    assert.deepEqual([necunoscut.nelegata, necunoscut.poateRambursa], [true, false]);
    assert.equal(necunoscut.indrumare, "Din plată s-au întors bani, dar banca nu ne-a spus încă câți, deci Edinio nu o mai leagă singur de comandă. "
      + "Verific-o în Merchant Administration, după Order ID: dacă a rămas încasată și o păstrezi, marchează comanda plătită de mână.");
  });

  test("⚠⚠ contestata, nelegata ori in plus: nimic de intors de aici si niciun „intoarce-o”", () => {
    const p = arata(platita({ contestata: true }), comanda());
    assert.deepEqual(steaguri(p), ["contestata"]);
    assert.deepEqual([p.eticheta, p.ton, p.motiv, p.poateRambursa], ["Contestată de client", "rau", "clientul a contestat-o la banca lui", false]);
    assert.equal(p.indrumare, "Clientul a contestat plata la banca lui. Banii contestați sunt reținuți de bancă până se lămurește contestația: "
      + "urmărește-o în Merchant Administration, după Order ID. Cât e contestată, Edinio nu trimite nicio rambursare pentru ea și nu o leagă singur de comandă.");
    const inPlus = arata(platita({ contestata: true }), PLATITA_PRIN_ALTA);
    assert.deepEqual(steaguri(inPlus), ["contestata"]);
    assert.equal(inPlus.motiv, "comanda era deja plătită prin altă plată UniCredit eGenius");
    assert.match(inPlus.indrumare ?? "", /^Clientul a contestat plata la banca lui \(plata era în plus: comanda e plătită prin altă plată UniCredit eGenius\)\. /);
    /* Contestata si cu bani intorsi: motivul e banii intorsi. */
    assert.equal(arata(platita({ contestata: true, intors_bani: 1000 }), comanda()).motiv, "din ea s-au întors bani");
    for (const x of [p, inPlus]) assert.doesNotMatch(x.indrumare ?? "", /[Îî]ntoarce-[oi]|Întoarce plata|Rambursează/);
  });
});

describe("pre-autorizarea: banii sunt blocati, nu incasati", () => {
  test("pe o comanda in regula: de incasat din portal, cu termenul bancii spus ca atare", () => {
    const p = arata(blocata());
    assert.deepEqual(steaguri(p), ["blocata", "deIncasat"]);
    assert.deepEqual([p.eticheta, p.ton, p.poateVerifica, p.poateRambursa], ["Pre-autorizată, de încasat", "asteptare", true, false]);
    assert.equal(p.indrumare, "Banii sunt blocați pe cardul clientului, nu încasați (pre-autorizare). Ca să-i primești, încaseaz-o din Merchant "
      + "Administration (operația Capture), cât timp banca clientului mai ține banii blocați (în general 5-8 zile); altfel eliberează-i din Merchant "
      + `Administration (operația Void). După încasare, comanda se marchează plătită singură; cu ${VERIFICA} afli pe loc.`);
    assert.equal(arata(blocata({ autorizat_bani: null })).deIncasat, true, "fara suma autorizata tinuta minte, se socoteste suma platii");
  });

  test("fara acces la banca: dupa incasare comanda se marcheaza de mana, iar omul afla de ce", () => {
    assert.match(arata(blocata(), comanda(), "deconectat").indrumare ?? "",
      /După încasare, marchează comanda plătită de mână: Edinio nu mai poate întreba banca \(UniCredit eGenius nu mai e conectat la magazin\)\. Ca să poată, reconectează contul cu care a pornit plata, din Integrări > UniCredit eGenius\.$/);
    assert.match(arata(blocata(), comanda(), "alte_date").indrumare ?? "",
      /După încasare, marchează comanda plătită de mână: Edinio nu mai poate întreba banca \(plata a pornit cu alt ID de comerciant decât cel salvat acum\)\.$/);
  });

  test("pe o comanda anulata, platita prin alta plata, marcata de mana ori stearsa: ce e de facut cu banii blocati", () => {
    const anulata = arata(blocata(), ANULATA);
    assert.deepEqual([anulata.eticheta, anulata.nelegata, anulata.motiv], ["Pre-autorizată, nelegată de comandă", true, "comanda e anulată"]);
    assert.equal(anulata.indrumare, "Comanda e anulată, iar plata ține bani blocați pe cardul clientului: eliberează-i din Merchant Administration "
      + "(operația Void). Dacă totuși trimiți comanda, reactiveaz-o și încasează plata din Merchant Administration (operația Capture), cât timp banca "
      + "clientului mai ține banii blocați (în general 5-8 zile).");
    const inPlus = arata(blocata(), PLATITA_PRIN_ALTA);
    assert.deepEqual([inPlus.eticheta, inPlus.ton, inPlus.inPlus], ["Pre-autorizare în plus", "rau", true]);
    assert.equal(inPlus.indrumare, "Comanda e plătită prin altă plată UniCredit eGenius, iar plata aceasta ține bani blocați pe cardul clientului: "
      + "eliberează-i din Merchant Administration (operația Void).");
    const marcata = arata(blocata(), MARCATA_DE_MANA);
    assert.deepEqual([marcata.eticheta, marcata.ton, marcata.marcataAltfel, marcata.inPlus], ["Pre-autorizată, comandă marcată fără ea", "info", true, false]);
    assert.match(marcata.indrumare ?? "", /^Comanda e marcată plătită fără legătură cu plata aceasta, care ține bani blocați pe cardul clientului\. Dacă e plata comenzii, încaseaz-o /);
    assert.equal(arata(blocata(), null).indrumare, "Comanda a fost ștearsă, iar plata ține bani blocați pe cardul clientului: eliberează-i din "
      + "Merchant Administration (operația Void).");
  });

  test("alt total ori alta metoda: lamureste, apoi incaseaza ori elibereaza; alta suma la banca: verifica inainte", () => {
    assert.equal(arata(blocata(), comanda({ total: 30 })).indrumare, "Lămurește cu clientul (totalul comenzii s-a schimbat după pornirea plății). "
      + "Dacă păstrezi plata, încaseaz-o din Merchant Administration (operația Capture), cât timp banca clientului mai ține banii blocați (în general "
      + "5-8 zile) și marchează comanda plătită de mână; altfel eliberează banii din Merchant Administration (operația Void).");
    assert.match(arata(blocata(), comanda({ payment_method: "card" })).indrumare ?? "", /^Lămurește cu clientul \(comanda are acum altă metodă de plată\)\. /);
    for (const p of [arata(blocata({ autorizat_bani: 1000 })), arata(blocata({ semnal: "suma_banca_diferita" }))]) {
      assert.deepEqual([p.eticheta, p.nelegata, p.deIncasat], ["Pre-autorizată, nelegată de comandă", true, false]);
      assert.equal(p.indrumare, "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut. Verific-o în Merchant "
        + "Administration, după Order ID, înainte să o încasezi.");
    }
    /* Alta suma pe o comanda stearsa, anulata ori deja platita: nimic de incasat, banii blocati se elibereaza. */
    const altfel = "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut";
    assert.equal(arata(blocata({ autorizat_bani: 1000 }), null).indrumare, `${altfel}, iar comanda a fost ștearsă: eliberează banii din Merchant Administration (operația Void).`);
    assert.equal(arata(blocata({ autorizat_bani: 1000 }), ANULATA).indrumare, `${altfel}, iar comanda e anulată: eliberează banii din Merchant Administration (operația Void).`);
    assert.equal(arata(blocata({ autorizat_bani: 1000 }), PLATITA_PRIN_ALTA).indrumare, `${altfel}, iar comanda e deja marcată plătită. Verific-o în Merchant `
      + "Administration, după Order ID; dacă e în plus, eliberează banii din Merchant Administration (operația Void).");
  });

  test("⚠ o pre-autorizare nu are bani intorsi, nici contestatie, nici buton de rambursare, orice ar scrie pe rand", () => {
    const p = arata(blocata({ intors_bani: 1000, contestata: true }), comanda(), null, 2);
    assert.deepEqual([p.intorsBani, p.contestata, p.poateRambursa, p.deRambursatBani, p.rambursariFaraRaspuns], [0, false, false, 0, 0]);
    assert.equal(p.deIncasat, true);
  });
});

describe("⚠⚠ rambursarea din caseta", () => {
  test("o rambursare ramasa fara raspuns: butonul dispare, iar omul afla intai asta", () => {
    const una = arata(platita(), ANULATA, null, 1);
    assert.deepEqual([una.poateRambursa, una.rambursariFaraRaspuns], [false, 1]);
    assert.equal(una.indrumare, "O rambursare pornită din Edinio a rămas fără răspuns de la bancă: nu știm încă dacă banii au plecat. Edinio o lămurește "
      + `singur, întrebând banca; până atunci nu porni alta. Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${DIN_PORTAL}. `
      + `Dacă totuși trimiți comanda, reactiveaz-o și apasă ${VERIFICA}, ca plata să se lege de ea.`);
    const doua = arata(platita(), ANULATA, null, 2);
    assert.match(doua.indrumare ?? "", /^2 rambursări pornite din Edinio au rămas fără răspuns de la bancă: nu știm încă dacă banii au plecat\. Edinio le lămurește singur/);
    /* Fara acces la banca, Edinio nu le mai poate lamuri: omul verifica in portal. */
    assert.match(arata(platita(), ANULATA, "acces_refuzat", 1).indrumare ?? "",
      /^O rambursare pornită din Edinio a rămas fără răspuns de la bancă: nu știm încă dacă banii au plecat\. Verifică plata în Merchant Administration, după Order ID, înainte să încerci din nou\. /);
    /* Si pe plata comenzii (care nu are alta indrumare) se spune. */
    assert.equal(arata(platita(), PLATITA_PRIN_EA, null, 1).indrumare, "O rambursare pornită din Edinio a rămas fără răspuns de la bancă: nu știm încă "
      + "dacă banii au plecat. Edinio o lămurește singur, întrebând banca; până atunci nu porni alta.");
    /* O plata fara bani nu are rambursari. */
    const faraBani = arata(rand(), comanda(), null, 1);
    assert.deepEqual([faraBani.rambursariFaraRaspuns, faraBani.indrumare], [0, null]);
  });

  test("dialogul spune suma stiuta acum, ca serverul intreaba intai banca, si ce se intampla cu comanda", () => {
    assert.deepEqual(dialogRambursareEgenius({ inPlus: true, marcataAltfel: false, deRambursatBani: 2413 }), {
      titlu: "Rambursezi plata în plus prin UniCredit eGenius?",
      text: "Se întorc cumpărătorului, prin UniCredit eGenius, banii plății care nu s-au întors încă: 24,13 lei. Edinio întreabă întâi banca, deci nu "
        + "trimite mai mult decât a rămas de întors acolo. Banii pleacă acum și nu pot fi rechemați. Comanda rămâne plătită, prin cealaltă plată.",
    });
    const simplu = dialogRambursareEgenius({ inPlus: false, marcataAltfel: false, deRambursatBani: 1413 });
    assert.equal(simplu.titlu, "Rambursezi plata prin UniCredit eGenius?");
    assert.match(simplu.text, /: 14,13 lei\. .* Starea comenzii nu se schimbă\.$/);
  });

  test("butonul cere TOATE conditiile: incasata, nu a comenzii, nu se leaga acum, ramas de intors, stiut cat, necontestata, banca de intrebat, fara rambursare atarnata", () => {
    const bun = () => platita();
    assert.equal(arata(bun(), ANULATA).poateRambursa, true);
    assert.equal(arata(bun(), PLATITA_PRIN_EA).poateRambursa, false, "a comenzii");
    assert.equal(arata(bun(), comanda()).poateRambursa, false, "se leaga acum de comanda");
    assert.equal(arata(platita({ intors_bani: 2413 }), ANULATA).poateRambursa, false, "nimic ramas");
    assert.equal(arata(platita({ intors_bani: null }), ANULATA).poateRambursa, false, "nu stim cat s-a intors");
    assert.equal(arata(platita({ contestata: true }), ANULATA).poateRambursa, false, "contestata");
    for (const piedica of PIEDICI) assert.equal(arata(bun(), ANULATA, piedica).poateRambursa, false, piedica);
    assert.equal(arata(bun(), ANULATA, null, 1).poateRambursa, false, "o rambursare atarnata");
    assert.equal(arata(platita({ sesiune_id: null }), ANULATA).poateRambursa, false, "fara sesiune (serverul o refuza oricum)");
    assert.equal(arata(blocata(), ANULATA).poateRambursa, false, "pre-autorizata");
    for (const stare of TOATE_STARILE.filter((s) => s !== "platita")) assert.equal(arata(rand({ stare }), ANULATA).poateRambursa, false, stare);
  });
});

describe("⚠⚠ caseta spune ce face regula", () => {
  const STARI: StarePlataEgenius[] = ["platita", "preautorizata"];
  const COMENZI: ComandaPentruBani[] = [
    comanda(), PLATITA_PRIN_EA, PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, comanda({ status: "refunded" }),
    comanda({ payment_method: "cash_on_delivery" }), comanda({ total: 1 }), comanda({ payment_status: "refunded", egenius_order_id: ID }),
    comanda({ payment_status: "refunded", egenius_order_id: ALT_ID }), comanda({ status: "cancelled", payment_status: "paid", egenius_order_id: ALT_ID }), null,
  ];
  const INTORS: (number | null)[] = [0, 500, 2413, null];
  /* Cat a luat banca (la `platita`) ori cat a blocat (la `preautorizata`): neretinut, suma, mai putin, mai mult. */
  const LUAT: (number | null)[] = [null, 2413, 1000, 3000];

  test("fiecare combinatie de plata si comanda: steagurile si butoanele urmeaza hotararea regulii", () => {
    let combinatii = 0;
    for (const stare of STARI) for (const c of COMENZI) for (const intors_bani of INTORS) for (const luat of LUAT) for (const contestata of [false, true]) {
      combinatii++;
      const intrata = stare === "platita";
      const p = arata(intrata ? platita({ intors_bani, incasat_bani: luat, contestata }) : blocata({ intors_bani, autorizat_bani: luat, contestata }), c);
      const intors = intrata ? intors_bani : 0;
      const contest = intrata && contestata;
      const d = hotarasteBaniiEgenius({
        stare, idPlata: ID, sumaBancaBani: 2413, monedaBanca: MONEDA_EGENIUS, sumaCerutaBani: 2413, confirmatBani: luat ?? 2413,
        intorsBani: intors, contestata: contest, comanda: c,
      });
      const unde = `${stare}, luat ${luat}, intors ${intors_bani}, contestata ${contestata}, comanda ${JSON.stringify(c)} -> ${JSON.stringify(d)}`;
      const toata = intrata && intors !== null && intors > 0 && intors >= (luat ?? 2413);
      const purtata = intrata && !!c && (c.payment_status === "paid" || c.payment_status === "refunded") && c.egenius_order_id === ID;
      const deHotarat = !p.aComenzii && !toata && !contest;

      assert.equal(p.aComenzii, d.fel === "deja_platita" || purtata, unde);
      assert.equal(p.inVerificare, d.fel === "marcheaza_platita", unde);
      assert.equal(p.deIncasat, d.fel === "asteapta_incasarea", unde);
      assert.equal(p.inPlus, d.fel === "semnaleaza" && d.motiv === "plata_dubla" && deHotarat, unde);
      assert.equal(p.marcataAltfel, d.fel === "semnaleaza" && d.motiv === "platita_altfel" && deHotarat, unde);
      assert.equal(p.nelegata, deHotarat && (d.fel === "bani_intorsi" || (d.fel === "semnaleaza" && d.motiv !== "plata_dubla" && d.motiv !== "platita_altfel")), unde);
      assert.equal(p.intoarsaIntegral, toata, unde);
      assert.equal(p.blocata, !intrata, unde);
      assert.equal(p.contestata, contest, unde);

      const poate = intrata && !p.aComenzii && !p.inVerificare && !toata && !contest && intors !== null && (luat ?? 2413) - intors > 0;
      assert.equal(p.poateRambursa, poate, unde);
      if (p.poateRambursa) assert.equal(p.deRambursatBani, (luat ?? 2413) - (intors ?? 0), unde);
      assert.equal(p.poateVerifica, !toata, unde);

      const indrumare = p.indrumare ?? "";
      /* O plata care cere ceva omului are si o indrumare. */
      if (p.inPlus || p.marcataAltfel || p.nelegata || p.deIncasat || p.inVerificare || p.contestata) assert.ok(indrumare.length > 40, unde);
      if (toata) assert.equal(p.inPlus || p.marcataAltfel || p.nelegata || p.poateVerifica || p.poateRambursa, false, unde);
      /* „Intoarce plata” fara nicio conditie inainte numai cand comanda nu mai are cum s-o primeasca (anulata ori stearsa). */
      const inainte = indrumare.split("Întoarce plata")[0];
      if (indrumare.includes("Întoarce plata") && !/[Dd]acă /.test(inainte)) {
        assert.ok(p.nelegata && (c === null || c.status === "cancelled" || c.status === "refunded"), unde);
      }
      /* ⚠ Un buton se pomeneste numai cand e pe ecran, si numai cel care e. */
      if (indrumare.includes(RAMBURSEAZA_IN_PLUS)) assert.ok(p.poateRambursa && p.inPlus, unde);
      if (indrumare.includes(RAMBURSEAZA)) assert.ok(p.poateRambursa && !p.inPlus, unde);
      if (p.poateRambursa) assert.ok(indrumare.includes(p.inPlus ? RAMBURSEAZA_IN_PLUS : RAMBURSEAZA), `butonul nu e pomenit: ${unde}`);
      if (indrumare.includes(VERIFICA)) assert.ok(p.poateVerifica, unde);
    }
    assert.equal(combinatii, STARI.length * COMENZI.length * INTORS.length * LUAT.length * 2);
  });

  test("⚠ fara acces la banca ori cu o rambursare atarnata, niciun text nu pomeneste un buton care nu e pe ecran", () => {
    for (const piedica of [null, ...PIEDICI]) for (const faraRaspuns of [0, 1, 3]) for (const stare of TOATE_STARILE) {
      for (const c of [comanda(), PLATITA_PRIN_EA, PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, null]) {
        for (const intors_bani of [0, 500, null]) for (const semnal of [null, "succes_fara_bani", "suma_banca_diferita"]) {
          const p = arata(rand({ stare, intors_bani, semnal, incasat_bani: stare === "platita" ? 2413 : null }), c, piedica, faraRaspuns);
          const unde = `${piedica} · ${faraRaspuns} · ${stare} · ${intors_bani} · ${semnal} · ${JSON.stringify(c)}`;
          const indrumare = p.indrumare ?? "";
          if (piedica) assert.deepEqual([p.poateVerifica, p.poateRambursa], [false, false], unde);
          if (faraRaspuns > 0) assert.equal(p.poateRambursa, false, unde);
          if (!p.poateVerifica) assert.ok(!indrumare.includes(VERIFICA), unde);
          if (!p.poateRambursa) assert.ok(!indrumare.includes(RAMBURSEAZA) && !indrumare.includes(RAMBURSEAZA_IN_PLUS), unde);
        }
      }
    }
  });

  test("pe o comanda marcata de mana, nicio plata nu e „in plus” si nicio eticheta nu o spune", () => {
    for (const stare of STARI) for (const intors_bani of INTORS) for (const luat of LUAT) {
      const p = arata(stare === "platita" ? platita({ intors_bani, incasat_bani: luat }) : blocata({ intors_bani, autorizat_bani: luat }), MARCATA_DE_MANA);
      assert.equal(p.inPlus, false);
      assert.doesNotMatch(p.eticheta, /în plus/i);
    }
  });

  test("⚠⚠ „intoarsa integral” din caseta e ACEEASI socoteala ca `intoarsaToata` de pe server", () => {
    let combinatii = 0;
    for (const stare of [...TOATE_STARILE, "altceva"]) {
      for (const incasat_bani of [null, 0, 1000, 2413, 3000]) for (const intors_bani of [null, 0, 1, 1000, 2412, 2413, 3000]) {
        combinatii++;
        const r = rand({ stare, incasat_bani, intors_bani });
        assert.equal(arata(r).intoarsaIntegral, intoarsaToata(r), `${stare} · ${incasat_bani} · ${intors_bani}`);
      }
    }
    assert.equal(combinatii, 9 * 5 * 7);
  });
});

describe("istoricul, in cuvinte", () => {
  test("pornirea", () => {
    assert.equal(textIntrareEgenius({ fel: "inregistrata", stare: "trimisa" }), "Plata a pornit; clientul a primit pagina de plată a băncii");
    assert.equal(textIntrareEgenius({ fel: "refuz", status: 400, cod: "INVALID_REQUEST" }), "Banca a refuzat pornirea plății (INVALID_REQUEST)");
    assert.equal(textIntrareEgenius({ fel: "refuz" }), "Banca a refuzat pornirea plății");
    /* Codul vine din baza: in caseta ajung numai forme cunoscute. */
    assert.equal(textIntrareEgenius({ fel: "refuz", cod: "<b>x</b>" }), "Banca a refuzat pornirea plății");
    /* Si un cod cu inceput bun si coada straina, ori mai lung de 40 de semne. */
    assert.equal(textIntrareEgenius({ fel: "refuz", cod: "DECLINED<b>x</b>" }), "Banca a refuzat pornirea plății");
    assert.equal(textIntrareEgenius({ fel: "refuz", cod: "A".repeat(41) }), "Banca a refuzat pornirea plății");
    assert.equal(textIntrareEgenius({ fel: "necunoscut", status: 503 }), "Banca nu a dat un răspuns de folosit la pornirea plății (HTTP 503)");
    assert.equal(textIntrareEgenius({ fel: "necunoscut", status: 0 }), "Banca nu a dat un răspuns de folosit la pornirea plății");
  });

  test("raspunsurile bancii, cu drumul pe care au venit", () => {
    assert.equal(textIntrareEgenius({ fel: "intoarcere", stare: "platita", status: "CAPTURED", incasat: 2413, intors: 0 }),
      "La întoarcerea clientului în magazin: banca spune „bani încasați (CAPTURED)”, încasat 24,13 lei, nimic întors");
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "respinsa", status: "FAILED", cod: "DECLINED" }),
      "La verificarea automată: banca spune „plată nereușită (FAILED)”, motivul: refuzată de banca clientului (DECLINED)");
    assert.equal(textIntrareEgenius({ fel: "pornire", stare: "in_curs", status: "AUTHENTICATION_INITIATED" }),
      "La o nouă încercare de plată: banca spune „autentificare 3-D Secure pornită (AUTHENTICATION_INITIATED)”");
    assert.equal(textIntrareEgenius({ fel: "panou", stare: "platita", status: "PARTIALLY_REFUNDED", incasat: 2413, intors: 1000 }),
      "La verificarea cerută din panou: banca spune „rambursată în parte (PARTIALLY_REFUNDED)”, încasat 24,13 lei, întors 10 lei");
    assert.equal(textIntrareEgenius({ fel: "notificare", stare: "platita", status: "CAPTURED", intors: "necunoscut" }),
      "La notificarea băncii: banca spune „bani încasați (CAPTURED)”, s-au întors bani, nu știm câți");
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "platita", status: "DISPUTED", incasat: 2413, intors: 0, contestatie: true }),
      "La verificarea automată: banca spune „plată contestată (DISPUTED)”, încasat 24,13 lei, nimic întors, clientul a contestat plata la banca lui");
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "expirata", status: "AUTHENTICATION_UNSUCCESSFUL" }),
      "La verificarea automată: banca spune „autentificare 3-D Secure nereușită (AUTHENTICATION_UNSUCCESSFUL)”, plata a fost socotită neterminată");
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "trimisa" }), "La verificarea automată: banca spune „stare nespusă de bancă”");
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "trimisa", status: 7 }), "La verificarea automată: banca spune „stare nespusă de bancă”");
    /* Codul bancii se arata numai la refuz: la o plata reusita e zgomot; unul cu forma necunoscuta nu se arata deloc. */
    assert.doesNotMatch(textIntrareEgenius({ fel: "cron", stare: "platita", status: "CAPTURED", cod: "APPROVED" }), /APPROVED|motivul/);
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "respinsa", status: "FAILED", cod: "rau<" }), "La verificarea automată: banca spune „plată nereușită (FAILED)”");
    /* O suma care nu e numar nu se scrie. */
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "platita", status: "CAPTURED", incasat: "2413", intors: Number.NaN }),
      "La verificarea automată: banca spune „bani încasați (CAPTURED)”");
  });

  test("banca nu cunoaste comanda: se spune asa, nu „neplatita”", () => {
    assert.equal(textIntrareEgenius({ fel: "cron", stare: "expirata", banca: "necunoscuta" }),
      "La verificarea automată: banca nu are nicio încercare de plată pentru ea, deci a fost socotită neterminată");
    assert.equal(textIntrareEgenius({ fel: "intoarcere", stare: "trimisa", banca: "necunoscuta" }),
      "La întoarcerea clientului în magazin: banca nu are nicio încercare de plată pentru ea");
  });

  test("notificarea bancii: un semn ca s-a schimbat ceva, nu o stare", () => {
    assert.equal(textIntrareEgenius({ fel: "notificare", id: "n-1" }), "Banca a trimis o notificare; Edinio întreabă banca ce s-a schimbat");
    assert.equal(textIntrareEgenius({ fel: "notificare", incercare: 3 }), "Banca a trimis o notificare (a 3-a încercare); Edinio întreabă banca ce s-a schimbat");
    for (const incercare of [1, 0, 2.5, "4", -2]) {
      assert.equal(textIntrareEgenius({ fel: "notificare", incercare }), "Banca a trimis o notificare; Edinio întreabă banca ce s-a schimbat", String(incercare));
    }
  });

  test("ce a spus pagina bancii (semnal din adresa, nu raspuns al bancii)", () => {
    assert.equal(textIntrareEgenius({ fel: "pagina", semnal: "reusit" }), "Pagina băncii i-a spus clientului că plata a reușit; se așteaptă confirmarea băncii");
    assert.equal(textIntrareEgenius({ fel: "pagina", semnal: "eroare", cauza: "DECLINED" }), "Pagina de plată a raportat o eroare (DECLINED); clientul s-a întors în magazin");
    assert.equal(textIntrareEgenius({ fel: "pagina", semnal: "eroare", cauza: "<script>" }), "Pagina de plată a raportat o eroare; clientul s-a întors în magazin");
    assert.equal(textIntrareEgenius({ fel: "pagina", semnal: "renuntare" }), "Pagina de plată a raportat că clientul a renunțat");
    assert.equal(textIntrareEgenius({ fel: "pagina", semnal: "timp" }), "Pagina de plată a raportat că timpul clientului a expirat");
    assert.equal(textIntrareEgenius({ fel: "pagina" }), "Clientul s-a întors de pe pagina de plată");
  });

  test("rambursarile pornite din Edinio, cu id-ul tranzactiei dupa care se gasesc in portal", () => {
    assert.equal(textIntrareEgenius({ fel: "rambursare_ceruta", id: "edn-r-1", suma_bani: 2413 }), "Rambursare cerută din Edinio: 24,13 lei (tranzacția edn-r-1)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_ceruta", id: "altceva", suma_bani: 0 }), "Rambursare cerută din Edinio");
    assert.equal(textIntrareEgenius({ fel: "rambursare", id: "edn-r-2", cod: "SUCCESS" }), "Rambursarea a ajuns la bancă (rezultat SUCCESS) (tranzacția edn-r-2)");
    assert.equal(textIntrareEgenius({ fel: "rambursare", id: "edn-r-2" }), "Rambursarea a ajuns la bancă (rezultat nespus) (tranzacția edn-r-2)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_refuzata", id: "edn-r-3", cod: "INVALID_REQUEST" }),
      "Banca a refuzat rambursarea (INVALID_REQUEST); banii nu au plecat (tranzacția edn-r-3)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_nesigura", id: "edn-r-4", cod: "RETEA" }),
      "Răspunsul băncii la rambursare nu a ajuns; nu știm încă dacă banii au plecat (tranzacția edn-r-4)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_oprita", id: "edn-r-5", cod: "deja_trimisa" }), "Rambursarea nu a mai plecat: fusese deja trimisă la bancă (tranzacția edn-r-5)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_oprita", id: "edn-r-5", cod: "registru_blocat" }),
      "Rambursarea nu a plecat: altă operație a plății e în lucru ori a rămas fără răspuns (tranzacția edn-r-5)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_oprita", id: "edn-r-5", cod: "registru_cazut" }), "Rambursarea nu a plecat: registrul operațiilor nu a răspuns (tranzacția edn-r-5)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_lamurita", id: "edn-r-6", rezultat: "SUCCESS", cod: "APPROVED" }),
      "Rambursarea rămasă fără răspuns a ajuns la bancă și a reușit (tranzacția edn-r-6)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_lamurita", id: "edn-r-6", rezultat: "FAILURE", cod: "DECLINED" }),
      "Rambursarea rămasă fără răspuns a fost respinsă la bancă (DECLINED); banii nu au plecat (tranzacția edn-r-6)");
    assert.equal(textIntrareEgenius({ fel: "rambursare_viitoare", id: "edn-r-7" }), "rambursare_viitoare");
  });

  test("⚠ id-ul unei rambursari se arata dupa ACEEASI forma dupa care serverul o socoteste fara raspuns", () => {
    for (const id of ["edn-r-1", "edn-r-12", "edn-r-9999", "edn-r-10000", "edn-r-0", "edn-r-01", "EDN-R-1", " edn-r-1", "edn-r-1 ", "edn-r-", "x", ""]) {
      const arataId = textIntrareEgenius({ fel: "rambursare_ceruta", id, suma_bani: 100 }).includes(`(tranzacția ${id})`);
      const socotita = rambursariNeincheiate([{ la: ACUM, fel: "rambursare_ceruta", id, suma_bani: 100 }]).length === 1;
      assert.equal(arataId, socotita, JSON.stringify(id));
    }
  });

  test("inchiderile facute de Edinio si intrarile necunoscute", () => {
    assert.equal(textIntrareEgenius({ fel: "inchisa", stare: "expirata" }), "Închisă de Edinio ca neterminată");
    assert.equal(textIntrareEgenius({ fel: "inchisa", stare: "eroare" }), "Închisă de Edinio ca nepornită");
    assert.equal(textIntrareEgenius({ fel: "ceva_nou" }), "ceva_nou");
    assert.equal(textIntrareEgenius({}), "Eveniment");
  });

  test("caseta arata cele mai noi 12 intrari, cele mai noi intai, si sare peste ce nu e intrare", () => {
    const istoric = [
      "gunoi", null, { fara: "data" }, [1, 2], { la: 5, fel: "cron" },
      ...Array.from({ length: 14 }, (_, i) => ({ la: `2026-12-07T10:${String(i).padStart(2, "0")}:00.000Z`, fel: "cron", status: "CAPTURED", stare: "platita" })),
    ];
    const p = arata(rand({ istoric: istoric as never }));
    assert.equal(p.istoric.length, 12);
    assert.equal(p.istoric[0].la, "2026-12-07T10:13:00.000Z");
    assert.equal(p.istoric[11].la, "2026-12-07T10:02:00.000Z");
    assert.equal(p.istoric[0].text, "La verificarea automată: banca spune „bani încasați (CAPTURED)”");
    assert.deepEqual(arata(rand({ istoric: "nu e lista" as never })).istoric, []);
    /* Ce nu e intrare nu ia locul uneia nici cand e printre cele mai noi (acolo taietura la 12 nu o mai ascunde). */
    const cuGunoiLaCapat = [{ la: "2026-12-07T10:00:00.000Z", fel: "cron", stare: "platita" }, { fara: "data" }, { la: 5, fel: "cron" }, null];
    assert.deepEqual(arata(rand({ istoric: cuGunoiLaCapat as never })).istoric.map((i) => i.la), ["2026-12-07T10:00:00.000Z"]);
  });
});

describe("avertismentele de deasupra casetei", () => {
  const titluri = (plati: PlataEgeniusPanou[]) => avertismenteEgenius(plati).map((a) => a.titlu);

  test("o comanda platita cum trebuie nu striga nimic", () => {
    assert.deepEqual(titluri([arata(platita(), PLATITA_PRIN_EA), arata(rand({ stare: "respinsa" }), PLATITA_PRIN_EA), arata(rand({ stare: "expirata" }), PLATITA_PRIN_EA)]), []);
    assert.deepEqual(titluri([]), []);
    assert.deepEqual(titluri([arata(rand())]), []);
    assert.deepEqual(titluri([arata(platita(), comanda())]), [], "o plata care se leaga acum nu striga");
  });

  test("plata in plus: cu butonul, cand il au toate; altfel din portal", () => {
    const a = avertismenteEgenius([arata(platita(), PLATITA_PRIN_ALTA)]);
    assert.deepEqual(a, [{
      titlu: "Clientul a plătit de mai multe ori",
      text: `O plată e în plus față de plata care a plătit comanda. Întoarce-o ${CU_BUTONUL_IN_PLUS}.`,
    }]);
    const doua = avertismenteEgenius([arata(platita(), PLATITA_PRIN_ALTA), arata(platita({ id: "2" }), PLATITA_PRIN_ALTA)]);
    assert.equal(doua[0].text, `2 plăți sunt în plus față de plata care a plătit comanda. Întoarce-le ${CU_BUTONUL_IN_PLUS}.`);
    /* Una din ele fara buton (nu stim cat s-a intors din ea): avertismentul nu promite butonul. */
    const amestec = avertismenteEgenius([arata(platita(), PLATITA_PRIN_ALTA), arata(platita({ id: "2", intors_bani: null }), PLATITA_PRIN_ALTA)]);
    assert.equal(amestec[0].text, `2 plăți sunt în plus față de plata care a plătit comanda. Întoarce-le ${DIN_PORTAL}.`);
    assert.equal(avertismenteEgenius([arata(platita(), PLATITA_PRIN_ALTA, "acces_refuzat")])[0].text,
      `O plată e în plus față de plata care a plătit comanda. Întoarce-o ${DIN_PORTAL}.`);
  });

  test("⚠ numarul platilor nelegate e spus cum e: una, ori „clientul a platit de N ori”; fara sa spuna ca comanda e neplatita", () => {
    const una = avertismenteEgenius([arata(platita(), ANULATA)]);
    assert.deepEqual(una, [{
      titlu: "UniCredit eGenius a încasat o plată nelegată de comandă",
      text: "Banii au intrat, dar Edinio nu a legat plata de comandă. Motivul și ce e de făcut sunt scrise mai jos, la plată, și în notificarea primită.",
    }]);
    const doua = avertismenteEgenius([arata(platita(), comanda({ total: 1 })), arata(platita({ id: "2" }), comanda({ total: 1 }))]);
    assert.deepEqual(doua.map((x) => x.titlu), ["UniCredit eGenius a încasat 2 plăți nelegate de comandă"]);
    assert.equal(doua[0].text, `Clientul a plătit de 2 ori, iar Edinio nu a legat plățile de comandă. Cel mult una poate fi a comenzii; pe celelalte întoarce-le ${CU_BUTONUL}. `
      + "Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.");
    /* Nelegata pe o comanda PLATITA (banca a luat peste suma): nicio fraza despre comanda „nemarcata”. */
    const pePlatita = avertismenteEgenius([arata(platita({ incasat_bani: 3000 }), PLATITA_PRIN_ALTA)]);
    assert.deepEqual(pePlatita.map((x) => x.titlu), ["UniCredit eGenius a încasat o plată nelegată de comandă"]);
    for (const x of [...una, ...doua, ...pePlatita]) assert.doesNotMatch(x.text, /nu a fost marcată plătită/);
  });

  test("⚠⚠ pe o comanda marcata de mana: o plata nu striga, doua da, fara „comanda nu a fost marcata platita”", () => {
    assert.deepEqual(titluri([arata(platita(), MARCATA_DE_MANA)]), []);
    const doua = avertismenteEgenius([arata(platita(), MARCATA_DE_MANA), arata(platita({ id: "2" }), MARCATA_DE_MANA)]);
    assert.deepEqual(doua, [{
      titlu: "Comanda are mai multe plăți UniCredit eGenius încasate",
      text: `Comanda e marcată plătită, dar 2 plăți UniCredit eGenius încasate au rămas nelegate de ea. Cel mult una poate fi a comenzii; pe celelalte întoarce-le ${CU_BUTONUL}.`,
    }]);
    const faraAcces = avertismenteEgenius([arata(platita(), MARCATA_DE_MANA, "deconectat"), arata(platita({ id: "2" }), MARCATA_DE_MANA, "deconectat")]);
    assert.match(faraAcces[0].text, new RegExp(`pe celelalte întoarce-le ${DIN_PORTAL}\\.$`));
  });

  test("contestatiile, rambursarile fara raspuns si „reusit” fara bani: cate sunt, acordat", () => {
    assert.deepEqual(avertismenteEgenius([arata(platita({ contestata: true }), PLATITA_PRIN_EA)]), [{
      titlu: "Clientul a contestat o plată",
      text: "Banca clientului a deschis o contestație (chargeback). Banii contestați sunt reținuți de bancă până se lămurește: urmărește contestația în "
        + "Merchant Administration. Cât durează, Edinio nu trimite rambursări pentru ea.",
    }]);
    const doua = avertismenteEgenius([arata(platita({ contestata: true }), PLATITA_PRIN_EA), arata(platita({ id: "2", contestata: true }), PLATITA_PRIN_EA)]);
    assert.deepEqual(doua, [{
      titlu: "Clientul a contestat 2 plăți",
      text: "Banca clientului a deschis contestații (chargeback). Banii contestați sunt reținuți de bancă până se lămuresc: urmărește contestațiile în "
        + "Merchant Administration. Cât durează, Edinio nu trimite rambursări pentru ele.",
    }]);
    assert.deepEqual(avertismenteEgenius([arata(platita(), PLATITA_PRIN_EA, null, 1)]), [{
      titlu: "O rambursare a rămas fără răspuns de la bancă",
      text: "Nu știm încă dacă banii au plecat. Verifică în Merchant Administration, după Order ID, înainte să pornești altă rambursare; Edinio o lămurește "
        + "și singur, cât poate întreba banca.",
    }]);
    const trei = avertismenteEgenius([arata(platita(), PLATITA_PRIN_EA, null, 2), arata(platita({ id: "2" }), ANULATA, null, 1)]);
    assert.equal(trei.find((x) => x.titlu.includes("fără răspuns"))?.titlu, "3 rambursări au rămas fără răspuns de la bancă");
    assert.match(trei.find((x) => x.titlu.includes("fără răspuns"))?.text ?? "", /Edinio le lămurește și singur/);
    assert.deepEqual(avertismenteEgenius([arata(rand({ stare: "expirata", semnal: "succes_fara_bani" }))]), [{
      titlu: "Pagina băncii a spus „reușit”, dar banca nu arată bani",
      text: "Clientul a văzut că plata a reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ea. Verifică în Merchant Administration, după "
        + "Order ID, înainte să-i ceri clientului să plătească din nou.",
    }]);
    const douaReusite = avertismenteEgenius([arata(rand({ stare: "expirata", semnal: "succes_fara_bani" })), arata(rand({ id: "2", stare: "trimisa", semnal: "succes_fara_bani" }))]);
    assert.match(douaReusite[0].text, /^Clientul a văzut că 2 plăți au reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ele\. /);
  });

  test("pre-autorizarile: de incasat, ori cu bani blocati degeaba", () => {
    assert.deepEqual(avertismenteEgenius([arata(blocata())]), [{
      titlu: "O plată e pre-autorizată: banii nu sunt încă încasați",
      text: "UniCredit eGenius a blocat banii pe cardul clientului, dar nu i-a încasat. Încaseaz-o din Merchant Administration (operația Capture), cât timp "
        + "banca clientului mai ține banii blocați (în general 5-8 zile); neîncasați, banii se deblochează, iar comanda rămâne neplătită.",
    }]);
    const doua = avertismenteEgenius([arata(blocata()), arata(blocata({ id: "2" }))]);
    assert.deepEqual(doua.map((x) => x.titlu), ["2 plăți sunt pre-autorizate: banii nu sunt încă încasați"]);
    assert.match(doua[0].text, /Încasează una din .* Pe celelalte eliberează-le din Merchant Administration \(operația Void\)\.$/);
    assert.deepEqual(avertismenteEgenius([arata(blocata(), ANULATA)]), [{
      titlu: "O pre-autorizare nelegată de comandă ține bani blocați",
      text: "Banii sunt blocați pe cardul clientului pentru o plată pe care Edinio nu a legat-o de comandă. Ce e de făcut e scris mai jos, la plată: de cele "
        + "mai multe ori, eliberarea banilor din Merchant Administration (operația Void).",
    }]);
    assert.deepEqual(titluri([arata(blocata(), PLATITA_PRIN_ALTA), arata(blocata({ id: "2" }), MARCATA_DE_MANA)]), ["2 pre-autorizări nelegate de comandă țin bani blocați"]);
  });

  test("o plata intoarsa toata nu mai striga nicaieri", () => {
    for (const c of [PLATITA_PRIN_ALTA, MARCATA_DE_MANA, ANULATA, comanda(), null]) {
      assert.deepEqual(titluri([arata(platita({ intors_bani: 2413 }), c)]), [], JSON.stringify(c));
    }
  });

  test("ordinea: intai ce e de intors, apoi ce e de hotarat, apoi ce nu se stie despre bani, apoi banii blocati", () => {
    const amestec = [
      arata(blocata({ id: "6" })),
      arata(blocata({ id: "7" }), ANULATA),
      arata(rand({ id: "5", stare: "expirata", semnal: "succes_fara_bani" })),
      arata(platita({ id: "4", contestata: true }), PLATITA_PRIN_EA, null, 1),
      arata(platita({ id: "3" }), comanda({ total: 1 })),
      arata(platita({ id: "2" }), PLATITA_PRIN_ALTA),
    ];
    assert.deepEqual(titluri(amestec), [
      "Clientul a plătit de mai multe ori",
      "UniCredit eGenius a încasat o plată nelegată de comandă",
      "Clientul a contestat o plată",
      "O rambursare a rămas fără răspuns de la bancă",
      "Pagina băncii a spus „reușit”, dar banca nu arată bani",
      "O plată e pre-autorizată: banii nu sunt încă încasați",
      "O pre-autorizare nelegată de comandă ține bani blocați",
    ]);
  });
});

describe("ce i se spune omului dupa „Verifică la bancă”", () => {
  const aplicata = (peste: Partial<Extract<RaspunsIntrebareEgenius, { fel: "aplicata" }>> = {}): RaspunsIntrebareEgenius =>
    ({ fel: "aplicata", stare: "platita", decizie: "marcheaza_platita", intors: 0, intorsSchimbat: false, ...peste });
  const spune = (r: RaspunsIntrebareEgenius) => mesajDupaVerificareEgenius(r);

  test("⚠⚠ „comanda a fost marcata platita” se spune NUMAI cand marcarea s-a facut la intrebarea asta", () => {
    assert.deepEqual(spune(aplicata()), { lamurit: true, mesaj: "UniCredit eGenius: plata e încasată. Comanda a fost marcată plătită." });
    const decizii = ["deja_platita", "asteapta_incasarea", "semnaleaza", "bani_intorsi", "nimic"] as const;
    for (const decizie of decizii) {
      for (const stare of [...TOATE_STARILE, "altceva"]) {
        for (const intors of [0, 500, null]) {
          const r = spune(aplicata({ stare, decizie, intors }));
          assert.ok(!/marcată plătită/.test(r.mesaj), `${stare} · ${decizie} · ${intors}: ${r.mesaj}`);
          assert.equal(r.lamurit, true);
        }
      }
    }
    for (const stare of ["preautorizata", "trimisa", "respinsa"]) assert.ok(!/marcată plătită/.test(spune(aplicata({ stare })).mesaj), stare);
  });

  test("plata incasata: a comenzii, nelegata, contestata, ori fara nimic de spus", () => {
    assert.equal(spune(aplicata({ decizie: "deja_platita" })).mesaj, "UniCredit eGenius: plata e încasată și e plata acestei comenzi.");
    assert.equal(spune(aplicata({ decizie: "semnaleaza" })).mesaj, "UniCredit eGenius: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.");
    assert.equal(spune(aplicata({ decizie: "bani_intorsi" })).mesaj, "UniCredit eGenius: plata e încasată, dar e contestată de client. Vezi mai jos.");
    assert.equal(spune(aplicata({ decizie: "nimic" })).mesaj, "UniCredit eGenius: plata e încasată.");
  });

  test("⚠⚠ banii intorsi bat orice alta veste: nicio plata cu bani intorsi nu e numita simplu „incasata”", () => {
    for (const decizie of ["deja_platita", "semnaleaza", "bani_intorsi", "nimic"] as const) {
      for (const intors of [1, 2413, null]) {
        const nou = spune(aplicata({ decizie, intors, intorsSchimbat: true })).mesaj;
        assert.equal(nou, "UniCredit eGenius: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut.");
        const stiut = spune(aplicata({ decizie, intors, intorsSchimbat: false })).mesaj;
        assert.equal(stiut, "UniCredit eGenius: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.");
        assert.ok(!/e încasată/.test(nou) && !/e încasată/.test(stiut));
      }
    }
  });

  test("⚠ nimic intors dupa „nu stim cat” (rambursare ori anulare cazuta): se spune, nu doar „incasata”", () => {
    /*
     * Gasit in proba din Chrome (07.12.2026): #PEGN04, o rambursare din panou ramasa PENDING si respinsa apoi de
     * banca; „Verifică la bancă” spunea doar „plata e încasată și e plata acestei comenzi”.
     */
    const CAZUTA = "UniCredit eGenius: nu s-a întors niciun ban din plată (o rambursare ori o anulare începută nu s-a făcut), deci banii sunt tot la tine. Dacă voiai să-i întorci, încearcă din nou.";
    for (const decizie of ["deja_platita", "semnaleaza", "nimic"] as const) {
      assert.equal(spune(aplicata({ decizie, intors: 0, intorsSchimbat: true })).mesaj, CAZUTA, decizie);
      assert.notEqual(spune(aplicata({ decizie, intors: 0, intorsSchimbat: false })).mesaj, CAZUTA, decizie);
    }
    /* Contestatia bate: banii contestati sunt retinuti de banca, deci NU sunt „tot la tine”. */
    assert.equal(spune(aplicata({ decizie: "bani_intorsi", intors: 0, intorsSchimbat: true })).mesaj,
      "UniCredit eGenius: plata e încasată, dar e contestată de client. Vezi mai jos.");
    /* Marcarea facuta acum se spune intai. */
    assert.equal(spune(aplicata({ intors: 0, intorsSchimbat: true })).mesaj, "UniCredit eGenius: plata e încasată. Comanda a fost marcată plătită.");
    /* O plata neincasata nu primeste vestea (nu avea bani de intors). */
    assert.equal(spune(aplicata({ stare: "trimisa", decizie: "nimic", intors: 0, intorsSchimbat: true })).mesaj, "UniCredit eGenius: clientul nu a plătit încă.");
  });

  test("plata fara bani luati: se spune limpede ca nu s-au luat", () => {
    assert.equal(spune(aplicata({ stare: "preautorizata", decizie: "asteapta_incasarea" })).mesaj, "UniCredit eGenius: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.");
    assert.match(spune(aplicata({ stare: "preautorizata", decizie: "semnaleaza" })).mesaj, /pre-autorizare\), dar plata nu se potrivește cu comanda\. Vezi mai jos de ce\.$/);
    assert.equal(spune(aplicata({ stare: "trimisa", decizie: "nimic" })).mesaj, "UniCredit eGenius: clientul nu a plătit încă.");
    assert.match(spune(aplicata({ stare: "in_curs", decizie: "nimic" })).mesaj, /3-D Secure\); plata nu e încheiată\.$/);
    assert.equal(spune(aplicata({ stare: "respinsa", decizie: "nimic" })).mesaj,
      "UniCredit eGenius: plata e închisă fără bani luați (respinsă ori anulată la bancă); motivul e mai jos.");
    assert.equal(spune(aplicata({ stare: "expirata", decizie: "nimic" })).mesaj, "UniCredit eGenius: plata nu a fost terminată. Nu s-au luat bani.");
    for (const stare of ["creata", "eroare", "altceva"]) {
      assert.equal(spune(aplicata({ stare, decizie: "nimic" })).mesaj, "UniCredit eGenius a răspuns; starea plății e cea de mai jos.", stare);
    }
  });

  test("⚠ cand intrebarea n-a lamurit nimic, se spune ca NU S-A SCHIMBAT NIMIC (nu „plata nu e facuta”)", () => {
    const nelamurita = spune({ fel: "nelamurita" });
    assert.deepEqual(nelamurita, {
      lamurit: false,
      mesaj: "Răspunsul UniCredit eGenius despre plată nu ajunge pentru o hotărâre (se contrazice ori îi lipsesc sumele). Nu am schimbat nimic; verifică "
        + "plata în Merchant Administration, după Order ID.",
    });
    const tacere = spune({ fel: "reincearca" });
    assert.deepEqual(tacere, { lamurit: false, mesaj: "UniCredit eGenius nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute." });
    const refuz = spune({ fel: "refuz", deAcces: false });
    assert.deepEqual(refuz, { lamurit: false, mesaj: "UniCredit eGenius a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o în Merchant Administration, după Order ID." });
    const sarita = spune({ fel: "sarita" });
    assert.deepEqual(sarita, { lamurit: false, mesaj: "Plata nu se poate verifica acum cu datele de acces salvate. Vezi mai jos de ce." });
    for (const r of [nelamurita, tacere, refuz, sarita]) assert.ok(!/nu a plătit|respinsă|Nu s-au luat bani/.test(r.mesaj), r.mesaj);
  });

  test("⚠⚠ un refuz de acces spune ca platile au fost OPRITE si unde se scrie parola din nou", () => {
    assert.deepEqual(spune({ fel: "refuz", deAcces: true }), {
      lamurit: false,
      mesaj: "UniCredit eGenius a refuzat datele de acces salvate. Ca să nu trimitem din nou date greșite, plățile prin UniCredit eGenius se opresc până "
        + "scrii din nou parola API în Integrări > UniCredit eGenius.",
    });
  });
});

describe("textele casetei", () => {
  const sursa = readFileSync(path.join(process.cwd(), "src/lib/egenius/panou.ts"), "utf8");
  const faraComentarii = sursa.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  test("fara linie lunga; etichetele motivelor fara punct (stau in mijlocul frazei)", () => {
    assert.equal(sursa.includes(String.fromCharCode(0x2014)), false);
    for (const eticheta of Object.values(ETICHETA_MOTIV_EGENIUS)) assert.doesNotMatch(eticheta, /\.$/);
  });

  test("⚠ numele butoanelor si al portalului vin din `cuvinte.ts` (aceleasi ca in caseta si in vesti), nu scrise de mana", () => {
    assert.doesNotMatch(faraComentarii, /„Rambursează|„Verifică la bancă|Merchant Administration/);
    assert.equal(PORTAL_EGENIUS, "Merchant Administration");
    assert.ok(CUM_SE_INTORC_BANII_EGENIUS.includes("pagina comenzii") && CUM_SE_INTORC_BANII_EGENIUS.includes(PORTAL_EGENIUS));
    /* Vestea nu numeste un singur buton: plata comenzii se rambureaza din caseta „Plată”, celelalte din caseta platilor. */
    assert.doesNotMatch(CUM_SE_INTORC_BANII_EGENIUS, /„/);
  });

  test("caseta nu promite ca banii se intorc singuri", () => {
    assert.doesNotMatch(faraComentarii, /rambursăm|întoarcem banii|se întorc singuri|Edinio (le |îi |o )?întoarce (singur|automat)/);
  });
});
