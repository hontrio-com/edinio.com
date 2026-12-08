import { strict as assert } from "node:assert";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  COMANDA, CONFIRMARE, GPE, MAGAZIN, MERCHANT, MIN, ORA, STRAINA,
  adresaEsecului, adusDin, cfgInBaza, comanda, cuInainteDe, cuInterogarea, eroareLaGpe, inchideLumea, intoarcereSemnata, istoric, lume, lumeNoua,
  peRand, peste, plataTrimisa, plati, proaspata, schimbaCfg, seminte, stareLaGpe, taceGpe, titluri, urme,
} from "./lumea-de-proba";
import {
  MESAJ_PLATA_NEFINALIZATA, MESAJ_PLATA_NEPORNITA, MESAJ_PLATA_NEVERIFICATA, undeMergeClientulIntorsDeLaGp,
  verdictulIntoarcerii,
} from "./intoarcere";
import { codeazaCampurileGp, prinNextGp, raspunsSemnatDeGpe } from "./gpe-de-proba";
import { noteazaIntoarcereaGp, pornestePlataGp, type RandPlata } from "./server";
import { MOTIV_TEXT_STRICAT_PE_DRUM_GP } from "./stari";

/*
 * ═══ INTOARCEREA CLIENTULUI DE PE PAGINA GP WEBPAY, CAP-COADA ═══
 *
 * `undeMergeClientulIntorsDeLaGp`, pe baza de proba, cu serviciul web inlocuit la nivel de `fetch` si cu raspunsul
 * adus de client SEMNAT ca de GPE (cheia „GPE” de proba): verificarea, ce se tine minte, cand se intreaba serviciul
 * web, cand se aplica raspunsul semnat si unde ajunge omul.
 */

const intors = (p: Pick<RandPlata, "id">, text = "", prin: "adresa" | "corp" = "adresa") =>
  undeMergeClientulIntorsDeLaGp(lume.baza as never, p.id, adusDin(text, prin));
const gpe = (...r: Parameters<typeof peRand>) => { lume.peGpe = peRand(...r); };
const ESUATA_NEFINALIZATA = adresaEsecului(MESAJ_PLATA_NEFINALIZATA);
const ESUATA_NEPORNITA = adresaEsecului(MESAJ_PLATA_NEPORNITA);
const TITLU_SEMNATURA = "Răspunsurile BCR GP webpay nu trec verificarea semnăturii";
const TITLU_NEPORNITA = "BCR GP webpay a respins pornirea unei plăți";
/** Urma ultimei intoarceri a clientului, din istoricul platii. */
const ultimaIntoarcere = (p: Pick<RandPlata, "id">) => istoric(p).filter((x) => x.fel === "intoarcere" && "prin" in x).at(-1);

beforeEach(() => {
  lumeNoua();
  seminte();
});
afterEach(async () => { await inchideLumea(); });

// ═══════════════════════════════════════════════════════════════════════════
describe("„reusit” semnat (PRCODE 0)", () => {
  test("serviciul web confirma banii: platita, comanda marcata, omul la confirmare", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    const x = proaspata(p);
    assert.equal(x.stare, "platita");
    assert.ok(x.succes_semnat_la, "„reusit”-ul semnat trebuia tinut minte");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(comanda().gpwebpay_order_id, p.id);
    assert.equal(lume.apeluri.length, 1);
  });

  test("serviciul web tace: raspunsul semnat e stirea, plata se aplica", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(urme("error").length, 1);
  });

  test("fara serviciu web (magazinul nu-l are): nicio intrebare, raspunsul semnat se aplica", async () => {
    schimbaCfg({ serviciu_web: "nu" });
    const p = await plataTrimisa();
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠⚠ serviciul web nu arata inca bani: plata ramane deschisa, omul la confirmare, si NU poate porni alta plata", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    const r = await pornestePlataGp(lume.baza as never, { orderId: COMANDA, businessId: MAGAZIN });
    assert.equal(r.ok === false ? r.status : 0, 409);
    assert.equal(plati().length, 1);
  });

  test("⚠ comanda modificata dupa pornire: plata platita, dar comanda NU se marcheaza; comerciantul afla", async () => {
    lume.baza.schimba("orders", () => true, { total: 30 });
    const p = await plataTrimisa();
    gpe(taceGpe());
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Suma plătită prin BCR GP webpay diferă de comanda #0123"]);
  });

  test("⚠⚠ o pre-autorizare NU devine platita din „reusit”-ul semnat adus din nou, cu serviciul web cazut (#PGP29)", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("4", "PENDING_CAPTURE"), taceGpe());
    const raspuns = intoarcereSemnata(p, { prcode: 0 });
    assert.equal(await intors(p, raspuns), CONFIRMARE);
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(await intors(p, raspuns), CONFIRMARE);
    assert.equal(lume.apeluri.length, 2, "a doua intoarcere a intrebat si ea serviciul web");
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comanda().payment_status, "unpaid");
    assert.ok(!istoric(p).some((i) => i.fel === "semnat"), "raspunsul semnat nu s-a aplicat peste citirea bancii");
  });

  test("PRCODE 0 cu SRCODE nenul nu e „reusit”: nu se tine minte ca succes", async () => {
    /* Gasita la proba mutatiilor (08.12.2026): un „reusit” tinut minte opreste o zi orice plata noua a comenzii. */
    const p = await plataTrimisa();
    gpe(taceGpe());
    await intors(p, intoarcereSemnata(p, { prcode: 0, srcode: 1 }));
    assert.equal(proaspata(p).succes_semnat_la, null);
    assert.equal(istoric(p).filter((x) => x.fel === "intoarcere" && "prin" in x).at(-1)?.cod, "GP_0_1");
  });

  test("⚠ „reusit”-ul semnat se tine minte si cand randul se misca intre timp, fara sa calce istoricul altuia", async () => {
    /* Gasita la proba mutatiilor (08.12.2026). */
    const p = await plataTrimisa();
    const strain = { la: peste(-MIN), fel: "cron", stare: "trimisa", state: "1" };
    const baza = cuInainteDe(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), strain] }).eq("id", p.id));
    });
    gpe(taceGpe());
    await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin(intoarcereSemnata(p, { prcode: 0 }), "adresa"));
    assert.ok(proaspata(p).succes_semnat_la, "„reusit”-ul semnat s-a pierdut");
    assert.ok(istoric(p).some((x) => x.fel === "cron" && x.state === "1"), "istoricul scris intre timp s-a pierdut");
  });

  test("⚠ numarul contestat (14, semnat) se tine minte si cand randul se misca intre timp, fara sa calce istoricul altuia", async () => {
    /* Gasita la proba mutatiilor (08.12.2026), runda 3: o proba o prindea numai la intamplare. */
    const p = await plataTrimisa();
    const strain = { la: peste(-MIN), fel: "cron", stare: "trimisa", state: "1" };
    const baza = cuInainteDe(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ istoric: [...(p.istoric as unknown[]), strain] }).eq("id", p.id));
    });
    gpe(taceGpe());
    await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin(intoarcereSemnata(p, { prcode: 14 }), "adresa"));
    assert.equal(proaspata(p).numar_contestat, true, "numarul contestat s-a pierdut");
    assert.ok(istoric(p).some((x) => x.fel === "cron" && x.state === "1"), "istoricul scris intre timp s-a pierdut");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("refuz ori renuntare semnate", () => {
  test("cardul refuzat (28) si serviciul web la fel: respinsa, omul poate incerca din nou", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("6", "UNPAID"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 28, srcode: 3000 })), ESUATA_NEFINALIZATA);
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(proaspata(p).cod_refuz, "UNPAID_6");
  });

  test("clientul a renuntat (50) si serviciul web tace: expirata din raspunsul semnat", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 50 })), ESUATA_NEFINALIZATA);
    assert.equal(proaspata(p).stare, "expirata");
    assert.equal(proaspata(p).cod_refuz, "GP_50_0");
    assert.equal(proaspata(p).motiv, "Clientul a renunțat la plată pe pagina băncii.");
  });

  test("⚠ un refuz semnat NU bate banii pe care serviciul web ii arata: platita", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 28 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ formular respins semnat (nepornita): se intreaba INTAI serviciul web", () => {
  test("GPE nu stie de plata (15): eroare, cu codul; cheile merg, platile NU se opresc", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(15));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 31 })), ESUATA_NEPORNITA);
    assert.equal(proaspata(p).stare, "eroare");
    assert.equal(proaspata(p).cod_refuz, "GP_31_0");
    assert.equal(cfgInBaza().chei_refuzate_la, "");
  });

  test("⚠⚠ formularul unei plati DEJA facute, trimis din nou modificat: serviciul web arata banii, plata ramane platita", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 31 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
    assert.equal(cfgInBaza().chei_refuzate_la, "");
  });

  test("⚠⚠ un client NU poate opri platile magazinului: un 31 adus de el nu pune intrerupatorul", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(15));
    await intors(p, intoarcereSemnata(p, { prcode: 31 }));
    assert.equal(cfgInBaza().chei_refuzate_la, "");
    assert.ok(!titluri().includes("BCR GP webpay: plățile sunt oprite până scrii din nou cheile"));
  });

  test("cheile chiar sunt respinse: serviciul web raspunde si el 31 -> intrerupatorul (de la cererea NOASTRA), plata inchisa", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(31));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 31 })), ESUATA_NEPORNITA);
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.equal(proaspata(p).stare, "eroare");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("cheile respinse si de serviciul web (31): o singura veste, cea a intrerupatorului, nu si „a respins pornirea”", async () => {
    const p = await plataTrimisa();
    gpe(eroareLaGpe(31));
    await intors(p, intoarcereSemnata(p, { prcode: 31 }));
    assert.ok(cfgInBaza().chei_refuzate_la);
    assert.ok(!titluri().includes(TITLU_NEPORNITA), "a plecat si vestea formularului respins");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("intrerupatorul deja pus (cheile respinse inainte): un 31 adus de client nu mai trimite vestea formularului respins", async () => {
    schimbaCfg({ chei_refuzate_la: "2026-12-07T08:00:00.000Z" });
    const p = await plataTrimisa();
    await intors(p, intoarcereSemnata(p, { prcode: 31 }));
    assert.equal(proaspata(p).stare, "eroare");
    assert.ok(!titluri().includes(TITLU_NEPORNITA), "a plecat vestea formularului respins");
  });

  test("fara serviciu web: raspunsul semnat se crede, plata inchisa; intrerupatorul NU se pune", async () => {
    schimbaCfg({ serviciu_web: "nu" });
    const p = await plataTrimisa();
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 31 })), ESUATA_NEPORNITA);
    assert.equal(proaspata(p).stare, "eroare");
    assert.equal(cfgInBaza().chei_refuzate_la, "");
    assert.equal(lume.apeluri.length, 0);
  });

  test("serviciul web tace: plata ramane deschisa (o lamureste cronul), omul afla ca plata n-a pornit", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 31 })), ESUATA_NEPORNITA);
    assert.equal(proaspata(p).stare, "trimisa");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("raspuns neverificat ori lipsa: nu se crede", () => {
  test("semnat cu alta cheie: nu se aplica; serviciul web hotaraste; comerciantul afla de semnatura", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0, gpe: STRAINA.privata })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).succes_semnat_la, null);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Răspunsurile BCR GP webpay nu trec verificarea semnăturii"]);
  });

  test("⚠ raspunsul semnat al ALTEI plati (alt MD): nu se aplica pe asta", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    await intors(p, intoarcereSemnata(p, { prcode: 0, md: "00000000-0000-4000-8000-00000000beef" }));
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).succes_semnat_la, null);
    /* Se tine minte ca semnat, dar nelegat de plata asta (gasita la proba mutatiilor, 08.12.2026). */
    const urma = istoric(p).filter((x) => x.fel === "intoarcere" && "prin" in x).at(-1);
    assert.deepEqual([urma?.semnat, urma?.legat], [true, false]);
  });

  test("⚠ semnat pentru alt numar de comerciant (DIGEST1): nu se aplica", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    await intors(p, intoarcereSemnata(p, { prcode: 0, merchant: "1111111111" }));
    assert.equal(proaspata(p).stare, "trimisa");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠ configurarea trecuta pe ALT MEDIU dupa pornire: raspunsul nu se crede (nu cu certificatul de acum), fara alarma", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    schimbaCfg({ sandbox: false });
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).succes_semnat_la, null);
    assert.equal(comanda().payment_status, "unpaid");
    assert.ok(!titluri().includes(TITLU_SEMNATURA));
    assert.equal(ultimaIntoarcere(p)?.motiv, "configurarea GP webpay e alta decat cea cu care a pornit plata");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠ configurarea trecuta pe ALT COMERCIANT dupa pornire: raspunsul nu se crede, fara alarma", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    schimbaCfg({ merchant_number: "1111111111" });
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(proaspata(p).succes_semnat_la, null);
    assert.equal(comanda().payment_status, "unpaid");
    assert.ok(!titluri().includes(TITLU_SEMNATURA));
    assert.equal(ultimaIntoarcere(p)?.motiv, "configurarea GP webpay e alta decat cea cu care a pornit plata");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("certificatul GPE salvat nu se poate citi: raspunsul nu se crede, iar alarma de SEMNATURA nu pleaca", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    schimbaCfg({ cheie_publica_gpe: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----" });
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "trimisa");
    assert.ok(!titluri().includes(TITLU_SEMNATURA));
    assert.equal(ultimaIntoarcere(p)?.motiv, "certificatul GP webpay salvat nu se poate citi");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("verdictul: nimic adus = „fara date” (cu setari ori fara); codurile scrise, necrezute, numai cu semne cuminti", async () => {
    const p = await plataTrimisa();
    assert.deepEqual(verdictulIntoarcerii(p, cfgInBaza(), adusDin("")), { fel: "fara_date" });
    assert.deepEqual(verdictulIntoarcerii(p, null, adusDin("")), { fel: "fara_date" });
    assert.deepEqual(verdictulIntoarcerii(p, null, adusDin("PRCODE=3%0A0%C3%A9&SRCODE=12345678901")), {
      fel: "neverificat", motiv: "setarile magazinului nu s-au putut citi", prcode: "3?0??", srcode: "1234567890", necunoscute: [],
    });
  });

  test("fara nimic adus: se intreaba serviciul web; „neinceputa” la intoarcere = expirata", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("1", "PENDING_AUTHORIZATION"));
    assert.equal(await intors(p), ESUATA_NEFINALIZATA);
    assert.equal(proaspata(p).stare, "expirata");
  });

  test("nimic aflat (fara raspuns, serviciul web tace): pagina de confirmare, nu cea de esec", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p), CONFIRMARE);
  });

  test("raspunsul venit in corpul formularului (POST) se citeste la fel", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 }), "corp"), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(istoric(p).find((x) => x.fel === "intoarcere")?.prin, "corp");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("⚠⚠ diacritice in Windows-1250 prin adresa: Next le strica pe drum (#PGP01, #PGP06 pe DEMO)", () => {
  const CAMPURI_REFUZ = (p: Pick<RandPlata, "id" | "numar">): [string, string | Buffer][] => [
    ["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", String(p.numar)], ["MD", p.id], ["PRCODE", "30"], ["SRCODE", "1002"],
    ["RESULTTEXT", Buffer.from("Zam\xedtnuto v autoriza\xe8n\xedm centru", "latin1")],
  ];
  /** Refuzul semnat de GPE (30, textul in Windows-1250), scris ca in adresa ori in corp. */
  const refuz = (p: Pick<RandPlata, "id" | "numar">) => codeazaCampurileGp(raspunsSemnatDeGpe(CAMPURI_REFUZ(p), { gpe: GPE.privata, merchantNumber: MERCHANT }));
  const urmaIntoarcerii = (p: Pick<RandPlata, "id">) => istoric(p).filter((x) => x.fel === "intoarcere" && "prin" in x).at(-1);

  test("serviciul web lamureste: respinsa, omul pe pagina de esec; FARA alarma de certificat; urma spune ce s-a stricat", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("6", "UNPAID", "DECLINED"));
    assert.equal(await intors(p, prinNextGp(refuz(p))), ESUATA_NEFINALIZATA);
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(lume.apeluri.length, 1);
    assert.deepEqual(titluri(), []);
    assert.deepEqual(urme(), []);
    const urma = urmaIntoarcerii(p);
    assert.deepEqual([urma?.semnat, urma?.motiv, urma?.prcode_scris, urma?.srcode_scris], [false, MOTIV_TEXT_STRICAT_PE_DRUM_GP, "30", "1002"]);
  });

  test("fara serviciu web: nimic aplicat (refuzul nu se poate crede), omul la confirmare cu reincercarea, fara alarma", async () => {
    schimbaCfg({ serviciu_web: "nu" });
    const p = await plataTrimisa();
    assert.equal(await intors(p, prinNextGp(refuz(p))), CONFIRMARE);
    assert.equal(lume.apeluri.length, 0);
    assert.equal(proaspata(p).stare, "trimisa");
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), []);
  });

  test("acelasi refuz prin formular (POST, octetii neatinsi), cu serviciul web tacut: verificat si aplicat", async () => {
    const p = await plataTrimisa();
    gpe(taceGpe());
    assert.equal(await intors(p, refuz(p), "corp"), ESUATA_NEFINALIZATA);
    assert.equal(proaspata(p).stare, "respinsa");
    assert.deepEqual([urmaIntoarcerii(p)?.semnat, urmaIntoarcerii(p)?.cod], [true, "GP_30_1002"]);
    assert.deepEqual(titluri(), []);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("numarul contestat (PRCODE 14 semnat)", () => {
  test("se tine minte; banii aratati apoi pentru numar NU marcheaza comanda", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intors(p, intoarcereSemnata(p, { prcode: 14 }));
    assert.equal(proaspata(p).numar_contestat, true);
    assert.equal(comanda().payment_status, "unpaid");
    assert.deepEqual(titluri(), ["Plata BCR GP webpay a comenzii #0123 trebuie verificată de tine (număr de plată contestat)"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("adresa o poate chema oricine: plafonul si istoricul", () => {
  test("peste 12 intoarceri intr-o ora: fara intrebare la GPE; un raspuns SEMNAT se aplica tot", async () => {
    const p = await plataTrimisa();
    lume.peGpe = () => stareLaGpe("1", "PENDING_AUTHORIZATION")(lume.apeluri.at(-1)!);
    for (let i = 0; i < 12; i++) await intors(p);
    const cereri = lume.apeluri.length;
    lume.baza.schimba("gpwebpay_plati", (r) => r.id === p.id, { stare: "trimisa", motiv: null });
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(lume.apeluri.length, cereri, "peste plafon nu se mai intreaba GPE");
    assert.equal(proaspata(p).stare, "platita");
  });

  test("⚠⚠ peste plafon, „reusit”-ul semnat reincarcat NU incaseaza o pre-autorizare (#PGP29)", async () => {
    const p = await plataTrimisa();
    lume.peGpe = () => stareLaGpe("4", "PENDING_CAPTURE")(lume.apeluri.at(-1)!);
    const raspuns = intoarcereSemnata(p, { prcode: 0 });
    for (let i = 0; i < 12; i++) await intors(p, raspuns);
    assert.equal(proaspata(p).stare, "preautorizata");
    const cereri = lume.apeluri.length;
    assert.equal(await intors(p, raspuns), CONFIRMARE);
    assert.equal(lume.apeluri.length, cereri, "peste plafon nu se mai intreaba GPE");
    assert.equal(proaspata(p).stare, "preautorizata");
    assert.equal(comanda().payment_status, "unpaid");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠ peste plafon: un raspuns SEMNAT se tine minte; unul care nu se verifica nu lasa urma si nu trimite alarma", async () => {
    const p = await plataTrimisa();
    lume.peGpe = taceGpe();
    for (let i = 0; i < 12; i++) await intors(p);
    const lung = istoric(p).length;
    await intors(p, intoarcereSemnata(p, { prcode: 0, gpe: STRAINA.privata }));
    assert.equal(istoric(p).length, lung);
    assert.ok(!titluri().includes(TITLU_SEMNATURA), "peste plafon, alarma de semnatura nu mai pleaca");
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(ultimaIntoarcere(p)?.semnat, true);
    assert.ok(proaspata(p).succes_semnat_la);
    assert.equal(proaspata(p).stare, "platita");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("peste plafon, fara raspuns semnat: omul vede starea din rand (respinsa = pagina de esec, cu reincercarea)", async () => {
    const p = await plataTrimisa({ stare: "respinsa", status_banca: "UNPAID", cod_refuz: "UNPAID_6" });
    lume.peGpe = taceGpe();
    for (let i = 0; i < 12; i++) await intors(p);
    assert.equal(await intors(p), ESUATA_NEFINALIZATA);
  });

  test("intoarceri neverificate la fel una dupa alta nu lungesc istoricul", async () => {
    const p = await plataTrimisa();
    lume.peGpe = taceGpe();
    const strain = intoarcereSemnata(p, { prcode: 0, gpe: STRAINA.privata });
    await intors(p, strain);
    const lung = istoric(p).length;
    await intors(p, strain);
    await intors(p, strain);
    assert.equal(istoric(p).length, lung);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("unde merge omul cand ceva lipseste", () => {
  test("plata necunoscuta: acasa", async () => {
    assert.equal(await intors({ id: "00000000-0000-4000-8000-00000000dead" }), null);
  });

  test("magazin fara pagina (fara slug): acasa, nu o adresa straina", async () => {
    const p = await plataTrimisa();
    lume.baza.schimba("businesses", () => true, { slug: "" });
    assert.equal(await intors(p), null);
  });

  test("plata al carei formular nu s-a dat: nimeni n-a putut plati pe ea", async () => {
    const p = await plataTrimisa({ stare: "creata", trimisa_la: null });
    assert.equal(await intors(p), ESUATA_NEFINALIZATA);
    assert.equal(lume.apeluri.length, 0);
  });

  test("comanda platita deja si nimic verificat adus: confirmarea, fara intrebare", async () => {
    const p = await plataTrimisa();
    lume.baza.schimba("orders", () => true, { payment_status: "paid" });
    assert.equal(await intors(p), CONFIRMARE);
    assert.equal(lume.apeluri.length, 0);
  });

  test("setarile nu se pot citi: cu „reusit” scris -> confirmarea; altfel mesajul de neverificare", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "store_settings");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin(intoarcereSemnata(p, { prcode: 0 }))), CONFIRMARE);
    const baza2 = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "store_settings");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza2 as never, p.id, adusDin("")), adresaEsecului(MESAJ_PLATA_NEVERIFICATA));
    assert.equal(urme("critical").length, 2);
  });

  test("⚠ setarile nu se pot citi, dar alta intoarcere a tinut minte intre timp un „reusit” semnat: confirmarea", async () => {
    /* Gasita la proba mutatiilor (08.12.2026), runda finala: hotararea se lua pe randul citit inainte de scriere. */
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ succes_semnat_la: peste(-MIN) }).eq("id", p.id));
      return { data: null, error: { message: "baza a cazut" } };
    }, "store_settings");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin("")), CONFIRMARE);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("plata nu se poate citi: acasa, cu urma critica", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "gpwebpay_plati");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin("")), null);
    assert.equal(urme("critical").length, 1);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("setarile nu se pot citi, iar raspunsul (necrezut) scrie un REFUZ: mesajul de neverificare, nu confirmarea", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: { message: "baza a cazut" } }), "store_settings");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin(intoarcereSemnata(p, { prcode: 30 }))),
      adresaEsecului(MESAJ_PLATA_NEVERIFICATA));
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("comanda stearsa intre timp: acasa", async () => {
    const p = await plataTrimisa();
    const baza = cuInterogarea(1, () => ({ data: null, error: null }), "orders");
    assert.equal(await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin("")), null);
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("⚠⚠ serviciul web nu mai cunoaste o plata despre care ne-a spus ceva (nelamurit): „reusit”-ul semnat NU marcheaza comanda", async () => {
    const p = await plataTrimisa({ stare: "in_curs", status_banca: "PENDING_AUTHORIZATION" });
    gpe(eroareLaGpe(15));
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "in_curs");
    assert.equal(comanda().payment_status, "unpaid");
  });

  /* Gasita la proba mutatiilor (08.12.2026). */
  test("un refuz semnat care nu se poate scrie (baza cade): omul poate incerca din nou, nu pagina de confirmare", async () => {
    schimbaCfg({ serviciu_web: "nu" });
    const p = await plataTrimisa();
    lume.baza.cade("gpwebpay_plati", "update", "baza a cazut", 20);
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 28 })), ESUATA_NEFINALIZATA);
  });

  test("o plata expirata la care clientul se intoarce tarziu cu „reusit” semnat: platita (banii sunt ai lui)", async () => {
    const p = await plataTrimisa({ stare: "expirata", created_at: peste(-3 * ORA), trimisa_la: peste(-3 * ORA) });
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "platita");
    assert.equal(comanda().payment_status, "paid");
  });

  test("⚠ o plata inchisa de serviciul web fara bani, contrazisa de un „reusit” semnat: nimic marcat, comerciantul afla dupa un sfert de ora", async () => {
    const p = await plataTrimisa({ stare: "respinsa", status_banca: "UNPAID", cod_refuz: "UNPAID_6", created_at: peste(-40 * MIN), trimisa_la: peste(-40 * MIN) });
    gpe(taceGpe());
    assert.equal(await intors(p, intoarcereSemnata(p, { prcode: 0 })), CONFIRMARE);
    assert.equal(proaspata(p).stare, "respinsa");
    assert.equal(comanda().payment_status, "unpaid");
    assert.ok(proaspata(p).succes_semnat_la);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe("ce se tine minte din intoarcere (istoricul)", () => {
  /*
   * Gasite la proba mutatiilor (08.12.2026). Notele intoarcerii (`noteazaIntoarcereaGp`) au `prin`; citirea serviciului
   * web aplicata la intoarcere scrie si ea `fel: "intoarcere"` (sursa ei), fara `prin`.
   */
  const intoarceri = (p: Pick<RandPlata, "id">) => istoric(p).filter((x) => x.fel === "intoarcere" && "prin" in x);

  test("aceeasi intoarcere semnata adusa din nou nu lungeste istoricul: se compara cu ULTIMA intoarcere", async () => {
    const p = await plataTrimisa({
      stare: "respinsa", cod_refuz: "GP_28_0",
      istoric: [
        { la: peste(-5 * MIN), fel: "pornita" }, { la: peste(-4 * MIN), fel: "formular" },
        { la: peste(-3 * MIN), fel: "intoarcere", prin: "adresa", semnat: false, motiv: "fara raspunsul bancii" },
        { la: peste(-2 * MIN), fel: "intoarcere", prin: "adresa", semnat: true, cod: "GP_28_0", text: "Declined" },
        { la: peste(-2 * MIN), fel: "semnat", stare: "respinsa", cod: "GP_28_0" },
      ],
    });
    gpe(taceGpe());
    await intors(p, intoarcereSemnata(p, { prcode: 28 }));
    assert.equal(intoarceri(p).length, 2);
  });

  test("o intoarcere fara raspuns semnat pe o plata deja platita nu se mai scrie", async () => {
    const p = await plataTrimisa();
    gpe(stareLaGpe("8", "CAPTURED"));
    await intors(p, intoarcereSemnata(p, { prcode: 0 }));
    assert.equal(proaspata(p).stare, "platita");
    const inainte = intoarceri(p).length;
    gpe(stareLaGpe("8", "CAPTURED"));
    await intors(p);
    assert.equal(intoarceri(p).length, inainte);
  });

  test("⚠ „reusit”-ul tinut minte intre timp de alta intoarcere nu se rescrie", async () => {
    const p = await plataTrimisa();
    const intai = peste(-MIN);
    const baza = cuInainteDe(2, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ succes_semnat_la: intai }).eq("id", p.id));
    });
    gpe(taceGpe());
    await undeMergeClientulIntorsDeLaGp(baza as never, p.id, adusDin(intoarcereSemnata(p, { prcode: 0 }), "adresa"));
    assert.equal(proaspata(p).succes_semnat_la, intai);
  });

  test("⚠ nota care pierde cursa cu alta scriere da mai departe randul PROASPAT, fara sa calce istoricul altuia", async () => {
    /* Gasita la proba mutatiilor (08.12.2026), runda finala: se dadea mai departe randul citit inainte. */
    const p = await plataTrimisa();
    const intai = peste(-MIN);
    const baza = cuInainteDe(1, () => {
      lume.baza.executa(lume.baza.from("gpwebpay_plati").update({ succes_semnat_la: intai }).eq("id", p.id));
    });
    const r = await noteazaIntoarcereaGp(baza as never, p, { fel: "fara_date" }, "adresa");
    assert.deepEqual([r.succes_semnat_la, r.updated_at], [intai, proaspata(p).updated_at]);
    assert.equal(intoarceri(p).length, 0, "nota s-a scris peste randul altuia");
  });

  test("un raspuns semnat in Windows-1250 si adus de browser in UTF-8 se verifica si se tine minte ca recodat", async () => {
    const p = await plataTrimisa();
    const semnat = raspunsSemnatDeGpe([
      ["OPERATION", "CREATE_ORDER"], ["ORDERNUMBER", String(p.numar)], ["MD", p.id], ["PRCODE", "28"], ["SRCODE", "0"],
      ["RESULTTEXT", Buffer.from([0x8a, 0x70, 0x61, 0x74, 0x6e, 0xe1])],
    ], { gpe: GPE.privata, merchantNumber: MERCHANT });
    const recodat = semnat.map(([n, v]) => [n, n === "RESULTTEXT" ? Buffer.from("Špatná", "utf8") : v] as const);
    gpe(stareLaGpe("6", "UNPAID"));
    await intors(p, codeazaCampurileGp(recodat));
    const urma = intoarceri(p).at(-1);
    assert.deepEqual([urma?.semnat, urma?.cod, urma?.codare], [true, "GP_28_0", "recodat"]);
  });
});
