import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { bazaAbonamente, client, contNou, magazinNou, membruNou, rolNou } from "@/lib/abonament/baza-de-proba";
import { magazinulMeu, magazinulMeuSauNimic, poartaIntegrarii, puneScriitorulDeJurnal, type FaptaDeJurnal } from "./magazin";
import {
  DOAR_PROPRIETARUL, EDITEAZA_VITRINA, ORICE_MEMBRU, citire, eCitire, eFapta, permisiuneaFolosita, permisiunileCerintei,
  trece, type Calitate,
} from "./cerinte";
import { cerinteleDinCod } from "./cerinte-din-cod";
import { cerintaDinText } from "./lista-functii";

/*
 * CITIRILE NU LASA URMA IN JURNAL (docs/magazine-si-roluri/PLAN.md, capitolul 5.7: jurnalul scrie ce SCHIMBA ceva).
 *
 * Gasit in browser, la proba cap-coada din 01.12.2026: simpla deschidere a paginii de teme scria in jurnalul
 * magazinului „Editează designul și temele”, iar a paginilor SMSO si Oblio, „Conectează integrări și le schimbă
 * cheile”. Pricina: poarta scrie orice trecere cu o permisiune de fapta, iar unele CITIRI cer tocmai o permisiune de
 * fapta (istoricul designului il vede cine editeaza designul; preturile curierilor le cere cine emite AWB-uri; cheia
 * salvata a unei integrari o foloseste cine o administreaza).
 *
 * Indreptarea: citirea isi inveleste cerinta in `citire(...)` (`./cerinte`). Poarta verifica la fel, urma lipseste.
 *
 * Ce se pazeste aici:
 *   1. `citire` nu schimba cine trece, doar scoate urma (pe poarta adevarata, cu o baza in memorie);
 *   2. LISTA citirilor: fiecare functie de pe ea trece prin poarta doar ca citire, iar orice functie care ajunge sa
 *      treaca doar ca citire e pe lista. O fapta adevarata nu se poate ascunde sub `citire` fara sa fie scrisa aici;
 *   3. o functie NOUA al carei nume arata a citire si care lasa urma trebuie hotarata: ori `citire(...)`, ori in lista
 *      celor care arata a citire, dar schimba ceva.
 */

const RADACINA = path.resolve(import.meta.dirname, "../../..");
const sursa = (rel: string) => readFileSync(path.join(RADACINA, rel), "utf8").replace(/\r\n/g, "\n");

// ───────────────────────────── 1. semnul de citire ─────────────────────────────

test("`citire` pastreaza cerinta: aceleasi permisiuni, aceeasi trecere; doar nu mai e fapta", () => {
  const manager: Calitate = { fel: "membru", rol: { id: "r", cheie: "manager", nume: "Manager" }, permisiuni: ["produse.editeaza"] };
  const proprietar: Calitate = { fel: "proprietar" };

  const una = citire("produse.editeaza");
  assert.deepEqual([...permisiunileCerintei(una)], ["produse.editeaza"]);
  assert.equal(eFapta("produse.editeaza"), true);
  assert.equal(eFapta(una), false, "o citire nu e fapta");
  assert.equal(eCitire(una), true);
  assert.equal(eCitire("produse.editeaza"), false);
  assert.equal(trece(manager, una), true);
  assert.equal(trece(manager, citire("design.editeaza")), false, "citirea cere aceeasi permisiune ca fapta");
  assert.equal(trece(proprietar, una), true);
  assert.equal(permisiuneaFolosita(manager, una), "produse.editeaza");

  /* O lista: oricare dintre ele, ca inainte. */
  const lista = citire(["design.editeaza", "produse.editeaza"]);
  assert.deepEqual([...permisiunileCerintei(lista)], ["design.editeaza", "produse.editeaza"]);
  assert.equal(trece(manager, lista), true);
  assert.equal(eFapta(lista), false);
  assert.equal(eFapta(citire(EDITEAZA_VITRINA)), false);
  assert.equal(eFapta(EDITEAZA_VITRINA), true, "lista de la care s-a pornit ramane neatinsa");

  /* Cele doua cerinte fara permisiuni raman ce erau: oricum nu se scriu in jurnal. */
  assert.equal(citire(DOAR_PROPRIETARUL), DOAR_PROPRIETARUL);
  assert.equal(citire(ORICE_MEMBRU), ORICE_MEMBRU);

  /* Insemnata de doua ori e tot o citire; o COPIE a listei pierde semnul, deci urma se scrie (partea sigura). */
  assert.equal(eCitire(citire(una)), true);
  assert.equal(eCitire([...permisiunileCerintei(una)]), false);
  assert.throws(() => { (una as string[]).push("comenzi.vede"); }, "lista insemnata nu se poate schimba");
});

test("poarta: o citire trece si e refuzata exact ca fapta ei, dar nu ajunge la jurnal", async () => {
  const fapte: FaptaDeJurnal[] = [];
  puneScriitorulDeJurnal((f) => { fapte.push(f); });
  /* Ce a ajuns la jurnal, pe scurt: cine, cu ce permisiune, la ce integrare. */
  const urme = (): string[] => fapte.map((f) => [f.contId, f.permisiune, f.despre].filter(Boolean).join(":"));
  try {
    const b = bazaAbonamente();
    for (const om of ["proprietar", "editor", "privitor", "strain"]) await contNou(b, om);
    const magazin = await magazinNou(b, "proprietar", { slug: "cu-echipa" });
    const rolEditor = await rolNou(b, { business_id: magazin, nume: "Editor", permisiuni: ["panou.vede", "design.editeaza", "integrari.administreaza"] });
    const rolPrivitor = await rolNou(b, { business_id: magazin, nume: "Privitor", permisiuni: ["panou.vede", "integrari.vede"] });
    await membruNou(b, magazin, "editor", rolEditor);
    await membruNou(b, magazin, "privitor", rolPrivitor);
    const db = client(b);

    /* Fapta: trece si se scrie. */
    assert.ok((await magazinulMeu(db, "editor", magazin, "design.editeaza")).data);
    assert.deepEqual(urme(), ["editor:design.editeaza"]);

    /* Aceeasi cerinta, ca citire: trece, nu se scrie nimic. La fel pentru proprietar. */
    fapte.length = 0;
    assert.ok((await magazinulMeu(db, "editor", magazin, citire("design.editeaza"))).data);
    assert.ok((await magazinulMeu(db, "proprietar", magazin, citire("design.editeaza"))).data);
    assert.ok((await magazinulMeuSauNimic(db, "editor", magazin, citire(EDITEAZA_VITRINA))).data);
    assert.deepEqual(urme(), [], "o citire nu lasa urma");

    /* Refuzul e acelasi: cine n-are permisiunea de fapta nu trece nici cu citirea ei; strainul, nici atat. */
    assert.equal((await magazinulMeuSauNimic(db, "privitor", magazin, citire("design.editeaza"))).data, null);
    assert.equal((await magazinulMeuSauNimic(db, "privitor", magazin, "design.editeaza")).data, null);
    assert.equal((await magazinulMeuSauNimic(db, "strain", magazin, citire("design.editeaza"))).data, null);
    assert.deepEqual(urme(), []);

    /* Poarta cu numele unei integrari: citirea nu scrie, fapta scrie cu numele. */
    const { magazinulMeu: poartaOblio } = poartaIntegrarii("Oblio");
    assert.ok((await poartaOblio(db, "editor", magazin, citire("integrari.administreaza"))).data);
    assert.deepEqual(urme(), []);
    assert.ok((await poartaOblio(db, "editor", magazin, "integrari.administreaza")).data);
    assert.deepEqual(urme(), ["editor:integrari.administreaza:Oblio"]);
  } finally {
    puneScriitorulDeJurnal(null);
  }
});

// ───────────────────────────── 2. lista citirilor ─────────────────────────────

/**
 * Functiile care trec prin poarta cu o permisiune de fapta fara sa schimbe nimic. Fiecare e o intrebare: o lista,
 * o previzualizare, o cautare, un pret, un test. Trimiterile de proba care costa ori ajung la un om (SMS, e-mail,
 * apel) NU sunt aici: acelea sunt fapte.
 */
const CITIRI: readonly string[] = [
  // citiri chemate la deschiderea unei pagini (gasite in browser)
  "src/lib/actions/store-design.actions.ts::areDesignDeDinainteDeTema",
  "src/lib/actions/sms.actions.ts::getSmsoWebhookUrl",
  /* OptinMonster (14.12.2026): adresa webhookului, data numai cui administreaza integrarile. Nu schimba nimic. */
  "src/lib/actions/optinmonster.actions.ts::adresaWebhookOptinMonster",
  // editorul: istoricul si datele unei pagini
  "src/lib/actions/store-design.actions.ts::getDesignVersion",
  "src/lib/actions/store-design.actions.ts::listDesignVersions",
  "src/lib/actions/editor-sabloane.actions.ts::produsPentruSablon",
  "src/lib/actions/editor-pagini.actions.ts::datePaginaInEditor",
  "src/lib/actions/editor-pagini.actions.ts::dateBlocuriInEditor",
  // previzualizari, liste, cautari
  "src/lib/actions/stock-feed-sources.actions.ts::listStockFeedSources",
  "src/lib/actions/stock-feed-sources.actions.ts::probeStockFeedUrl",
  "src/lib/actions/stock-feed.actions.ts::previewStockFeed",
  "src/lib/actions/import.actions.ts::getImportStatus",
  "src/lib/actions/import.actions.ts::previewMapping",
  "src/lib/actions/customer-import.actions.ts::analyzeCustomerFile",
  "src/lib/actions/customer-import.actions.ts::previewCustomerImport",
  "src/lib/actions/category.actions.ts::descriereAutomataCategorie",
  "src/lib/actions/order.actions.ts::getOrderEditContext",
  "src/lib/actions/order.actions.ts::searchOrderProducts",
  "src/lib/actions/shipping.actions.ts::getShippingOptions",
  "src/lib/actions/conturi-panou.actions.ts::cautaComandaDeLegat",
  "src/lib/actions/emag.actions.ts::potrivesteTimpPregatire",
  "src/app/api/imports/[id]/error-report/route.ts::GET",
  // fereastra de AWB: preturi, puncte, optiuni, validari fara urmari
  "src/lib/actions/bulk-orders.actions.ts::greutateaComenziiPentruAwb",
  "src/lib/actions/woot.actions.ts::getWootPrices",
  "src/lib/actions/woot.actions.ts::getWootReceiverLocations",
  "src/lib/actions/woot.actions.ts::getWootSenderLocations",
  "src/lib/actions/woot-lot.actions.ts::pregatesteLotWoot",
  "src/lib/actions/ups.actions.ts::getUpsPuncteAction",
  "src/lib/actions/ups.actions.ts::coteazaUpsAction",
  "src/lib/actions/shipo.actions.ts::getShipoPuncteAction",
  "src/lib/actions/shipo.actions.ts::coteazaShipoAction",
  "src/lib/actions/shipo.actions.ts::validesteShipoAction",
  "src/lib/actions/smartship.actions.ts::getSmartshipPickupSlotsAction",
  "src/lib/actions/smartship.actions.ts::getSmartshipSoldAction",
  "src/lib/actions/smartship.actions.ts::coteazaSmartshipAction",
  "src/lib/actions/colete.actions.ts::getCOPrices",
  "src/lib/actions/dhl.actions.ts::coteazaDhlAction",
  "src/lib/actions/ecolet.actions.ts::coteazaEcoletAction",
  "src/lib/actions/epacket.actions.ts::pregatesteAwbEpacketAction",
  "src/lib/actions/epacket.actions.ts::cautaLocalitatiEpacketAction",
  "src/lib/actions/epacket.actions.ts::codPostalEpacketAction",
  "src/lib/actions/epacket.actions.ts::codPostalRidicareEpacketAction",
  "src/lib/actions/epacket.actions.ts::tarifeEpacketAction",
  "src/lib/actions/fedex.actions.ts::coteazaFedexAction",
  "src/lib/actions/innoship.actions.ts::coteazaInnoshipAction",
  "src/lib/actions/sameday.actions.ts::optiuniSamedayAction",
  /* Altex (04.12.2026): curierii si locatiile lor, pentru fereastra AWB-ului prin Altex. Nu emite nimic. */
  "src/lib/actions/altex.actions.ts::optiuniAwbAltex",
  /* BaseLinker (04.12.2026): cataloagele, depozitele si starile din contul lor, pentru setari. Nu schimba nimic. */
  "src/lib/actions/baselinker.actions.ts::optiuniBaseLinker",
  "src/lib/actions/emag.actions.ts::pregatireAwbEmag",
  // incarcarea datelor unui cont de la furnizor (liste, sedii, serii): se intreaba, nu se schimba nimic
  "src/lib/actions/cargus.actions.ts::loadCargusAccountAction",
  "src/lib/actions/dpd.actions.ts::loadDpdAccountAction",
  "src/lib/actions/dpd.actions.ts::verificaSediuDpdAction",
  "src/lib/actions/fancourier.actions.ts::loadFanCourierAccountAction",
  "src/lib/actions/sameday.actions.ts::loadSamedayAccountAction",
  "src/lib/actions/google-analytics.actions.ts::listGaProperties",
  "src/lib/actions/google-merchant.actions.ts::listMerchantAccounts",
  "src/lib/actions/suport.actions.ts::verificaSuport",
  "src/lib/actions/tbi.actions.ts::verificaLegaturaTbi",
  /* PayU: cere un token cu datele din formular; nu salveaza nimic si nu atinge nimic la PayU. */
  "src/lib/actions/payu.actions.ts::verificaLegaturaPayu",
  /* Viva: cere un token si cheia notificarilor cu datele din formular; nu salveaza nimic si nu creeaza nimic la Viva. */
  "src/lib/actions/viva.actions.ts::verificaLegaturaViva",
  "src/lib/actions/oblio.actions.ts::loadOblioAccountData",
  "src/lib/actions/oblio.actions.ts::loadOblioSeriesForCif",
  // „testeaza conexiunea” si diagnosticele: folosesc cheile, nu le schimba
  "src/lib/actions/colete.actions.ts::testCOConnection",
  "src/lib/actions/curiera.actions.ts::testCurieraConnectionAction",
  "src/lib/actions/dhl.actions.ts::testDhlConnectionAction",
  "src/lib/actions/easybill.actions.ts::testEasybillConfig",
  "src/lib/actions/easysales.actions.ts::testeazaConexiuneaEasySales",
  "src/lib/actions/ecolet.actions.ts::testEcoletConnectionAction",
  "src/lib/actions/epacket.actions.ts::testEpacketConnectionAction",
  "src/lib/actions/factureaza.actions.ts::testFactureazaConfig",
  "src/lib/actions/facturis.actions.ts::testFacturisConfig",
  "src/lib/actions/fedex.actions.ts::testFedexConnectionAction",
  "src/lib/actions/fgo.actions.ts::testFgoConfig",
  "src/lib/actions/gls.actions.ts::testGlsConnectionAction",
  "src/lib/actions/innoship.actions.ts::diagnosticInnoshipAction",
  "src/lib/actions/innoship.actions.ts::testInnoshipConnectionAction",
  "src/lib/actions/meta-capi.actions.ts::trimiteEvenimentDeTestMeta",
  "src/lib/actions/notice.actions.ts::testNoticeConnection",
  "src/lib/actions/packeta.actions.ts::testPacketaConnectionAction",
  "src/lib/actions/pallex.actions.ts::testPallexConnectionAction",
  "src/lib/actions/posta.actions.ts::diagnosticPostaAction",
  "src/lib/actions/posta.actions.ts::testPostaConnectionAction",
  "src/lib/actions/saga.actions.ts::testSagaConfig",
  "src/lib/actions/shipo.actions.ts::testShipoConnectionAction",
  "src/lib/actions/smartbill.actions.ts::testSmartbillConnection",
  "src/lib/actions/smartship.actions.ts::diagnosticSmartshipAction",
  "src/lib/actions/smartship.actions.ts::testSmartshipConnectionAction",
  "src/lib/actions/themarketer.actions.ts::testeazaTheMarketer",
  "src/lib/actions/ups.actions.ts::testUpsConnectionAction",
  "src/lib/actions/woot.actions.ts::testWootConnection",
];

/**
 * Functii care citesc cheia salvata (o citire, prin `secretDinConfig`), dar a caror trecere proprie e o fapta si se
 * scrie: rambursarile. Sunt aici ca sa se vada ca amestecul e stiut, nu scapat.
 */
const FAPTE_CARE_CITESC_SI_CHEIA: readonly string[] = [
  "src/lib/actions/ipay.actions.ts::rambourseazaPrinIpay",
  "src/lib/actions/klarna.actions.ts::rambourseazaPrinKlarna",
  "src/lib/actions/netopia.actions.ts::rambourseazaPrinNetopia",
  "src/lib/actions/revolut.actions.ts::rambourseazaPrinRevolut",
];

/** E fapta cerinta scrisa ca text in lista din cod? O cerinta care nu se poate citi (calculata) se socoteste fapta. */
function eFaptaText(text: string): boolean {
  const cerinta = cerintaDinText(text);
  return cerinta === null ? true : eFapta(cerinta);
}

const INTRARI = cerinteleDinCod(RADACINA);
const cheia = (i: { fisier: string; nume: string }) => `${i.fisier}::${i.nume}`;

test("lista citirilor: fiecare functie de pe ea trece prin poarta doar ca citire", () => {
  assert.equal(new Set(CITIRI).size, CITIRI.length, "o functie scrisa de doua ori");
  const dupaCheie = new Map(INTRARI.map((i) => [cheia(i), i]));
  for (const c of CITIRI) {
    const i = dupaCheie.get(c);
    assert.ok(i, `${c}: nu mai exista (redenumita ori mutata?); scoate-o din lista sau pune-i numele nou`);
    assert.ok(i.citiri.some(eFaptaText), `${c}: nu mai trece prin poarta ca citire a unei fapte`);
    assert.deepEqual(i.neinsemnate.filter(eFaptaText), [], `${c}: mai are o trecere de fapta NEINSEMNATA, deci tot lasa urma`);
  }
});

test("orice functie care trece doar ca citire e pe lista: o fapta nu se ascunde sub `citire`", () => {
  const peLista = new Set(CITIRI);
  const amestecate = new Set(FAPTE_CARE_CITESC_SI_CHEIA);
  const nestiute: string[] = [];
  for (const i of INTRARI) {
    if (i.fel === "pagina" || !i.citiri.some(eFaptaText)) continue;
    const areSiFapta = i.neinsemnate.some(eFaptaText);
    if (areSiFapta) {
      if (!amestecate.has(cheia(i))) nestiute.push(`${cheia(i)}: citeste cu \`citire\`, dar are si o fapta; trece-o in FAPTE_CARE_CITESC_SI_CHEIA daca asa trebuie`);
    } else if (!peLista.has(cheia(i))) {
      nestiute.push(`${cheia(i)}: trece doar ca citire si nu e pe lista CITIRI`);
    }
  }
  assert.deepEqual(nestiute, []);
  for (const c of FAPTE_CARE_CITESC_SI_CHEIA) {
    const i = INTRARI.find((x) => cheia(x) === c);
    assert.ok(i && i.neinsemnate.some(eFaptaText), `${c}: nu mai are trecerea ei de fapta`);
  }
});

test("ajutatoarele care trec ca citire chiar isi invelesc cerinta", () => {
  /* Cheia salvata a unei integrari, luata ca s-o foloseasca cel care a chemat. */
  assert.match(sursa("src/lib/integrari/secret-server.ts"), /magazinulMeu\(supabase, user\.id, businessId, citire\(cerinta\)\)/);
  /* Datele pe care le arata editorul cand deschide o pagina. Amandoua chemarile, nicio trecere neinvelita. */
  const editor = sursa("src/lib/pages/date-editor-pagina.ts");
  assert.equal(editor.match(/magazinulMeuSauNimic\([^)]*citire\(EDITEAZA_VITRINA\)/g)?.length, 2);
  assert.doesNotMatch(editor, /magazinulMeuSauNimic\([^)]*, EDITEAZA_VITRINA,/);
});

// ───────────────────────────── 3. functiile viitoare ─────────────────────────────

/** Nume care arata a citire: o intrebare pusa bazei ori furnizorului. */
const ARATA_A_CITIRE = /^(get|list|load|search|preview|cauta|are[A-Z]|citeste|numara|fetch|descarca|check|verifica|test|testeaza|diagnostic|coteaza|optiuni|pregat|tarife|codPostal|greutatea|descriere|probe|analyze|potriveste|stare|vezi|GET$)/;

/** Arata a citire dupa nume, dar SCHIMBA ceva: raman fapte, cu urma in jurnal. */
const ARATA_A_CITIRE_DAR_SCHIMBA: Readonly<Record<string, string>> = {
  "src/app/api/google-analytics/oauth/callback/route.ts::GET": "capatul conectarii: scrie legatura cu contul Google",
  "src/app/api/google-merchant/oauth/callback/route.ts::GET": "capatul conectarii: scrie legatura cu contul Google",
  "src/app/api/olx/oauth/callback/route.ts::GET": "capatul conectarii: scrie legatura cu contul OLX",
  "src/app/api/stripe/connect/refresh/route.ts::GET": "reia inrolarea la Stripe: cere o legatura noua pentru cont",
  "src/app/api/stripe/connect/return/route.ts::GET": "capatul inrolarii la Stripe: scrie starea contului",
  "src/lib/actions/dhl.actions.ts::verificaDhlAwbAction": "rescrie starea AWB-ului pe comanda",
  "src/lib/actions/fedex.actions.ts::verificaFedexAwbAction": "rescrie starea AWB-ului pe comanda",
  "src/lib/actions/innoship.actions.ts::verificaInnoshipAwbAction": "rescrie starea AWB-ului pe comanda",
  "src/lib/actions/smartship.actions.ts::verificaSmartshipAwbAction": "rescrie starea AWB-ului pe comanda",
  "src/lib/actions/ups.actions.ts::verificaUpsAwbAction": "rescrie starea AWB-ului pe comanda",
  "src/lib/actions/smartship.actions.ts::getOfertaTransportAction": "scrie pe comanda starea ofertei de transport",
  "src/lib/actions/easysales.actions.ts::verificaDateleEasySales": "rescrie starea legaturii cu easySales",
  "src/lib/actions/google-analytics.actions.ts::verificaGaApiSecret": "rescrie starea cheii de masurare",
  "src/lib/actions/notice.actions.ts::checkNoticeWhatsappStatus": "rescrie starea legaturii WhatsApp",
  "src/lib/actions/ingwebpay.actions.ts::verificaLegaturaIngwebpay": "bifeaza legatura verificata ori, la refuzul bancii, opreste platile si anunta comerciantul",
  "src/lib/actions/ingwebpay.actions.ts::verificaPlataIngwebpay": "aplica raspunsul bancii pe plata: poate marca o comanda platita ori rambursata",
  "src/lib/actions/egenius.actions.ts::verificaLegaturaEgenius": "bifeaza legatura verificata ori, la refuzul bancii, opreste platile si anunta comerciantul",
  "src/lib/actions/egenius.actions.ts::verificaPlataEgenius": "aplica raspunsul bancii pe plata: poate marca o comanda platita ori rambursata",
  "src/lib/actions/gpwebpay.actions.ts::verificaLegaturaGpwebpay": "bifeaza legatura verificata si serviciul web ori, la refuzul bancii, opreste platile si anunta comerciantul",
  "src/lib/actions/gpwebpay.actions.ts::verificaPlataGpwebpay": "aplica raspunsul bancii pe plata: poate marca o comanda platita ori rambursata",
};

test("o functie cu nume de citire care lasa urma in jurnal e hotarata: `citire(...)` sau scrisa ca fapta", () => {
  const nehotarate: string[] = [];
  for (const i of INTRARI) {
    if (i.fel === "pagina" || !ARATA_A_CITIRE.test(i.nume)) continue;
    if (!i.neinsemnate.some(eFaptaText)) continue;
    if (!(cheia(i) in ARATA_A_CITIRE_DAR_SCHIMBA)) nehotarate.push(cheia(i));
  }
  assert.deepEqual(nehotarate, [], "daca doar intreaba, inveleste-i cerinta in `citire(...)` si pune-o in CITIRI; daca schimba ceva, scrie-o in ARATA_A_CITIRE_DAR_SCHIMBA");
  for (const c of Object.keys(ARATA_A_CITIRE_DAR_SCHIMBA)) {
    const i = INTRARI.find((x) => cheia(x) === c);
    assert.ok(i && i.neinsemnate.some(eFaptaText), `${c}: nu mai e o fapta neinsemnata; scoate-o de aici`);
  }
});
