# Ce permisiune cere fiecare functie

Document GENERAT din cod (`npm run permisiuni-functii -- --scrie`). Nu se scrie de mana: se schimba permisiunea in
cod, la chemarea portii, apoi se regenereaza. Lista intreaga, de comparat, e in `src/lib/acces/permisiuni-pe-functii.json`.

Etapa E7 din `PLAN.md`: fiecare actiune de server, fiecare ruta si fiecare pagina a panoului isi declara permisiunea
chemand poarta (`src/lib/acces/magazin.ts`). Proprietarul trece de orice. Un membru trece daca rolul lui are
permisiunea ceruta. „`a` sau `b`” trece cu oricare dintre ele. „`a` **si** `b`” = functia cheama poarta de mai multe ori
si, pe macar un drum, le cere pe toate.

## Pe scurt

- trec prin poarta: **826 actiuni**, **38 rute** si **102 pagini** (966 in total);
- nu trec prin poarta, cu motivul scris in `src/lib/acces/exceptii-poarta.ts`: 89 actiuni, 215 rute, 6 pagini
  (vitrina, contul omului, panoul platformei, cronuri, webhookuri, contul cumparatorului).

## Pe roluri: la cate functii are voie fiecare

| Rol | Are voie | Refuzat | Depinde de ce cere |
|---|---:|---:|---:|
| Proprietar | 966 | 0 | 0 |
| Administrator | 962 | 3 | 1 |
| Manager | 642 | 321 | 3 |
| Agent de vanzari | 318 | 645 | 3 |
| Responsabil produse | 181 | 782 | 3 |
| Operator comenzi | 290 | 674 | 2 |

„Depinde” = functiile cu cerinta socotita la rulare (jos): omul are voie la o parte din ce face functia.

## Pe module: cate functii cer fiecare permisiune

| Modul | Permisiune | Actiuni | Rute | Pagini |
|---|---|---:|---:|---:|
| comenzi | `comenzi.facturi` sau `comenzi.editeaza` sau `comenzi.anuleaza` sau `comenzi.awb` (`ORICE_FAPTA_PE_COMENZI`) | 6 |  |  |
| comenzi | `comenzi.anuleaza` | 16 |  |  |
| comenzi | `comenzi.awb` | 88 |  |  |
| comenzi | `comenzi.awb` sau `comenzi.facturi` | 1 |  |  |
| comenzi | `comenzi.awb` sau `comenzi.facturi` sau `integrari.administreaza` | 2 |  |  |
| comenzi | `comenzi.awb` sau `integrari.administreaza` | 1 |  |  |
| comenzi | `comenzi.awb` sau `integrari.vede` | 1 |  |  |
| comenzi | `comenzi.editeaza` | 16 |  |  |
| comenzi | `comenzi.editeaza` sau `integrari.administreaza` | 1 |  |  |
| comenzi | `comenzi.exporta` | 1 |  |  |
| comenzi | `comenzi.facturi` | 26 |  |  |
| comenzi | `comenzi.vede` | 18 | 15 | 2 |
| retururi | `retururi.gestioneaza` | 11 |  |  |
| retururi | `retururi.vede` | 1 |  | 1 |
| decontari | `decontari.vede` |  |  | 1 |
| decontari | `decontari.vede` sau `integrari.vede` | 2 |  |  |
| clienti | `clienti.editeaza` | 13 |  |  |
| clienti | `clienti.exporta` | 1 |  |  |
| clienti | `clienti.sterge` | 3 |  |  |
| clienti | `clienti.vede` | 2 |  | 2 |
| produse | `produse.editeaza` | 15 |  | 2 |
| produse | `produse.import` | 6 | 1 |  |
| produse | `produse.import` sau `produse.stoc` |  |  | 1 |
| produse | `produse.sterge` | 3 |  |  |
| produse | `produse.stoc` | 12 |  |  |
| produse | `produse.vede` | 5 | 1 | 6 |
| discounturi | `discounturi.editeaza` | 4 |  |  |
| discounturi | `discounturi.vede` | 1 |  | 1 |
| oferte | `oferte.editeaza` | 4 |  |  |
| oferte | `oferte.editeaza` **si** `oferte.vede` |  |  | 1 |
| oferte | `oferte.vede` | 2 |  | 2 |
| statistici | `statistici.vede` |  |  | 1 |
| cosuri | `cosuri.recupereaza` | 8 |  |  |
| cosuri | `cosuri.vede` | 2 |  | 1 |
| sms | `sms.trimite` | 7 |  |  |
| sms | `sms.vede` | 5 | 1 | 1 |
| sms | `sms.vede` sau `integrari.vede` | 3 |  |  |
| integrari | `integrari.administreaza` sau `produse.editeaza` (`SCHIMBA_LISTARI`) | 57 |  |  |
| integrari | `integrari.vede` sau `comenzi.vede` (`VEDE_COMENZI_DIN_AFARA`) | 24 | 2 |  |
| integrari | `integrari.vede` sau `produse.vede` (`VEDE_LISTARI`) | 41 |  |  |
| integrari | `integrari.administreaza` | 264 | 7 | 1 |
| integrari | `integrari.administreaza` sau `comenzi.editeaza` | 4 |  |  |
| integrari | `integrari.administreaza` sau `mesaje.raspunde` | 2 |  |  |
| integrari | `integrari.administreaza` sau `sms.trimite` |  | 1 |  |
| integrari | `integrari.vede` | 70 |  | 67 |
| integrari | `integrari.vede` sau `mesaje.vede` | 3 |  |  |
| integrari | `integrari.vede` sau `statistici.vede` | 2 |  |  |
| design | `design.editeaza` sau `pagini.editeaza` (`EDITEAZA_VITRINA`) | 3 |  | 1 |
| design | `design.editeaza` | 6 |  | 1 |
| design | `design.editeaza` **si** `produse.editeaza` **si** `produse.sterge` | 3 |  |  |
| media | `media.incarca` sau `produse.editeaza` sau `design.editeaza` sau `pagini.editeaza` sau `formulare.editeaza` sau `setari.magazin.editeaza` (`INCARCA_FISIERE`) | 1 |  |  |
| media | `media.incarca` | 2 |  |  |
| media | `media.sterge` | 1 |  |  |
| media | `media.vede` | 3 |  | 1 |
| pagini | `pagini.editeaza` | 6 |  | 1 |
| formulare | `formulare.editeaza` | 4 |  | 2 |
| mesaje | `mesaje.raspunde` | 3 |  |  |
| mesaje | `mesaje.vede` |  |  | 1 |
| setari.magazin | `setari.magazin.editeaza` | 3 | 3 |  |
| setari.magazin | `setari.magazin.vede` |  | 1 |  |
| setari.vanzare | `setari.vanzare.editeaza` | 6 |  |  |
| setari.clienti | `setari.clienti.editeaza` | 1 |  |  |
| setari.clienti | `setari.clienti.vede` | 1 |  |  |
| setari.legal | `setari.legal.editeaza` | 3 |  |  |
| setari.legal | `setari.legal.vede` | 1 |  |  |
| abonament | `abonament.administreaza` |  | 3 |  |
| abonament | `abonament.vede` |  | 1 |  |
| echipa | `echipa.administreaza` | 9 |  |  |
| jurnal | `jurnal.vede` | 1 |  |  |
| suport | `suport.scrie` |  | 1 |  |
| (orice om din echipa) | orice om din echipa | 7 |  | 5 |
| (doar proprietarul) | doar proprietarul | 3 |  |  |
| (doar proprietarul) | doar proprietarul **si** `abonament.administreaza` |  | 1 |  |
| (socotita la rulare) | socotita la rulare | 5 |  |  |

## Functiile cu cerinta socotita la rulare

- `order · updateOrder`: `comenzi.editeaza` sau `comenzi.anuleaza`. Anularea si rambursarea (starea comenzii sau a platii) cer `comenzi.anuleaza`; orice alta schimbare, `comenzi.editeaza`.
- `bulk-orders · bulkUpdateOrderStatus`: `comenzi.editeaza` sau `comenzi.anuleaza`. Ca la o singura comanda: trecerea in „Anulata” sau „Rambursata” cere `comenzi.anuleaza`.
- `product · bulkProductAction`: `produse.editeaza` sau `produse.sterge`. Stergerea in masa cere `produse.sterge`; restul schimbarilor in masa, `produse.editeaza`.
- `store · updatePageContent`: `setari.vanzare.editeaza` sau `setari.magazin.editeaza` sau `design.editeaza`. Fiecare cheie trimisa isi cere permisiunea ei (`PERMISIUNEA_CHEII`); o cheie necunoscuta cere `design.editeaza`.
- `business · updateBusiness`: `integrari.administreaza` sau `setari.magazin.editeaza` sau `design.editeaza`. Fiecare coloana trimisa isi cere permisiunea ei (`CERINTA_COLOANEI`): comutatoarele integrarilor, infatisarea si publicarea, datele magazinului.

## Lista intreaga, pe cerinte

### `comenzi.facturi` sau `comenzi.editeaza` sau `comenzi.anuleaza` sau `comenzi.awb` (`ORICE_FAPTA_PE_COMENZI`) (6)

- **easybill**: maybeAutoGenerateInvoice
- **factureaza**: maybeAutoGenerateInvoice
- **facturis**: maybeAutoGenerateInvoice
- **fgo**: maybeAutoGenerateInvoice
- **oblio**: maybeAutoGenerateInvoice
- **smartbill**: maybeAutoGenerateInvoice

### `comenzi.anuleaza` (16)

- **aboutyou**: anuleazaComandaAboutYou
- **baselinker**: anuleazaInBaseLinker
- **easysales**: anuleazaInEasySales
- **egenius**: rambourseazaPrinEgenius
- **gpwebpay**: rambourseazaPrinGpwebpay
- **ipay**: rambourseazaPrinIpay
- **klarna**: rambourseazaPrinKlarna
- **librapay**: declaraPlataLibrapayAnulata
- **netopia**: rambourseazaPrinNetopia
- **order**: deleteOrder
- **payu**: rambourseazaPrinPayu
- **revolut**: rambourseazaPrinRevolut
- **tbi**: anuleazaCerereaTbiDinPanou, ramburseazaTbiDinPanou
- **trendyol**: anuleazaComandaTrendyol
- **viva**: rambourseazaPrinViva

### `comenzi.awb` (88)

- **aboutyou**: reincearcaExpediereaAboutYou
- **altex**: cereAwbPrinAltex, optiuniAwbAltex
- **bulk-orders**: bulkGenerateAwbs, greutateaComenziiPentruAwb
- **cargus**: createCargusAwbAction, deleteCargusAwbAction, requestCargusPickupAction
- **colete**: createCOAwb, detachCOAwb, getCOPrices
- **curiera**: createCurieraAwbAction, dezleagaCurieraAwbAction
- **dhl**: coteazaDhlAction, createDhlAwbAction, dezleagaDhlAwbAction, verificaDhlAwbAction
- **dpd**: cancelDpdShipmentAction, createDpdShipmentAction, requestDpdPickupAction
- **ecolet**: coteazaEcoletAction, createEcoletAwbAction, deleteEcoletAwbAction, finalizeazaEcoletAction
- **emag**: emiteAwbEmag, pregatireAwbEmag
- **epacket**: codPostalEpacketAction, createEpacketAwbAction, dezleagaEpacketAwbAction, leagaAwbEpacketAction, pregatesteAwbEpacketAction, tarifeEpacketAction
- **fancourier**: cancelFanCourierPickupAction, createFanCourierAwbAction, createFanCourierPickupAction, deleteFanCourierAwbAction, dezleagaFanAwbAction
- **fedex**: coteazaFedexAction, createFedexAwbAction, deleteFedexAwbAction, verificaFedexAwbAction
- **gls**: createGlsAwbAction, deleteGlsAwbAction
- **innoship**: coteazaInnoshipAction, createInnoshipAwbAction, deleteInnoshipAwbAction, verificaInnoshipAwbAction
- **okazii**: cereAwbPrinOkazii
- **packeta**: createPacketaAwbAction, dezleagaPacketaAction
- **pallex**: createPallexAwbAction, deletePallexAwbAction, valideazaBorderouAction
- **posta**: createPostaAwbAction, dezleagaPostaAwbAction
- **sameday**: createSamedayAwbAction, createSamedayReturnAwbAction, deleteSamedayAwbAction, optiuniSamedayAction
- **shipo**: coteazaShipoAction, createShipoAwbAction, deleteShipoAwbAction, getShipoPuncteAction, validesteShipoAction
- **smartship**: acceptaOfertaTransportAction, cereOfertaTransportAction, coteazaSmartshipAction, createSmartshipAwbAction, deleteSmartshipAwbAction, getOfertaTransportAction, getSmartshipPickupSlotsAction, getSmartshipSoldAction, programeazaSmartshipPickupAction, refuzaOfertaTransportAction, verificaSmartshipAwbAction
- **trendyol**: sendTrendyolTracking
- **ups**: coteazaUpsAction, createUpsAwbAction, deleteUpsAwbAction, getUpsPuncteAction, verificaUpsAwbAction
- **woot-lot**: emiteLotWoot, pregatesteLotWoot
- **woot**: cancelWootAwb, createWootAwb, getWootPrices, getWootReceiverLocations, getWootSenderLocations

### `comenzi.awb` sau `comenzi.facturi` (1)

- **operatii**: deblocheazaOperatieAction

### `comenzi.awb` sau `comenzi.facturi` sau `integrari.administreaza` (2)

- **altex**: retrimiteDocumenteleAltex
- **okazii**: retrimiteDocumenteleOkazii

### `comenzi.awb` sau `integrari.administreaza` (1)

- **epacket**: cautaLocalitatiEpacketAction

### `comenzi.awb` sau `integrari.vede` (1)

- **packeta**: getPacketaCurieriAction

### `comenzi.editeaza` (16)

- **baselinker**: preiaInEdinioBaseLinker, retrimiteInBaseLinker, trimiteInBaseLinker
- **campuri-aditionale**: salveazaCampurileAditionale
- **easysales**: preiaInEdinioEasySales, reiaTrimitereaEasySales
- **egenius**: verificaPlataEgenius
- **gpwebpay**: verificaPlataGpwebpay
- **ingwebpay**: verificaPlataIngwebpay
- **order**: getOrderEditContext, searchOrderProducts, sendCustomerNotification, sendCustomerSms, updateOrderDetails
- **shipping**: getShippingOptions
- **trendyol**: markTrendyolPicking

### `comenzi.editeaza` sau `integrari.administreaza` (1)

- **altex**: schimbaStareaComenziiAltex

### `comenzi.exporta` (1)

- **export-comenzi**: exportaComenzileAction

### `comenzi.facturi` (26)

- **bulk-orders**: bulkGenerateInvoices
- **easybill**: generateEasybillInvoice, inregistreazaStornareaEasybill, refreshEasybillDocuments
- **factureaza**: generateFactureazaInvoice, refreshFactureazaDocuments, stornoFactureazaInvoiceAction
- **facturis**: generateFacturisInvoice, refreshFacturisDocuments, stornoFacturisInvoiceAction
- **fgo**: cancelFgoInvoiceAction, generateFgoInvoice, refreshFgoInvoiceLink, stornoFgoInvoiceAction
- **oblio**: cancelOblioProforma, generateOblioInvoice, generateOblioProforma, stornoOblioInvoice
- **saga**: exportaComandaInSaga, exportaComenzileInSaga
- **smartbill**: convertEstimateToInvoice, generateOrderEstimate, generateOrderInvoice, resendSmartbillEmail, stornoOrderInvoice
- **trendyol**: markTrendyolInvoiced

### `comenzi.vede` (35)

- dashboard/orders/[orderId]
- dashboard/orders
- /api/cargus/awb GET
- /api/colete/awb GET
- /api/customization-file GET
- /api/dpd/awb GET
- /api/easybill/pdf GET
- /api/ecolet/awb GET
- /api/etichete POST
- /api/factureaza/pdf GET
- /api/facturis/pdf GET
- /api/fancourier/awb GET
- /api/gls/awb GET
- /api/pallex/document GET
- /api/sameday/awb GET
- /api/smartbill/pdf GET
- /api/woot/awb GET
- **curiera**: getCurieraEtichetaAction
- **dhl**: getDhlDovadaAction, getDhlEtichetaAction
- **epacket**: getEpacketEtichetaAction
- **fedex**: getFedexEtichetaAction
- **gls**: getGlsParcelStatusAction
- **innoship**: getInnoshipLabelAction, getInnoshipTraceAction
- **operatii**: operatiiAtarnateAction, refuzuriPeComandaAction
- **packeta**: getPacketaLabelAction, getPacketaTrackingAction
- **pallex**: stareBorderouAction
- **posta**: getPostaTraceAction
- **shipo**: getShipoEtichetaAction
- **smartship**: getSmartshipLabelAction, getSmartshipTraceAction
- **ups**: getUpsEtichetaAction

### `retururi.gestioneaza` (11)

- **aboutyou-retururi**: repuneInStocAboutYou
- **aboutyou**: returneazaComandaAboutYou
- **emag**: emiteAwbReturEmag, schimbaReturEmag
- **retur-primit**: confirmaReturulPrimit
- **return**: deleteReturnRequest, toggleReturnRead, updateReturnStatus
- **trendyol-retururi**: hotarasteReturTrendyol, repuneInStocTrendyol, respingeReturTrendyolCuDovezi

### `retururi.vede` (2)

- dashboard/returns
- **altex**: getRetururiAltex

### `decontari.vede` (1)

- dashboard/settlements

### `decontari.vede` sau `integrari.vede` (2)

- **smartship**: getSmartshipDecontAction, getSmartshipDeconturiAction

### `clienti.editeaza` (13)

- **conturi-panou**: cautaComandaDeLegat, dezleagaComandaDeCont, leagaComandaDeCont, reactiveazaContul, scoateDePeDispozitive, suspendaContul
- **customer-import**: analyzeCustomerFile, commitCustomerImport, previewCustomerImport
- **customer-manage**: adaugaClient
- **customer-segments**: salveazaListaDeClienti, salveazaSegment, stergeSegment

### `clienti.exporta` (1)

- **customer-manage**: noteazaExportulDeClienti

### `clienti.sterge` (3)

- **conturi-panou**: stergeContulClientului
- **customer-manage**: anonimizeazaClienti, stergeContact

### `clienti.vede` (4)

- dashboard/customers/conturi/[id]
- dashboard/customers
- **customer**: getCustomerActivity, getCustomerOrders

### `produse.editeaza` (17)

- dashboard/products/bundles/new
- dashboard/products/new
- **branduri**: adaugaBrandul, redenumesteBrandul, salveazaDetaliileBrandului, unesteBrandul
- **bundle**: createBundle, updateBundle
- **category**: createCategory, descriereAutomataCategorie, moveCategory, reorderCategories, salveazaSeoCategorie, updateCategory
- **product**: createProduct, duplicateProduct, updateProduct

### `produse.import` (7)

- /api/imports/[id]/error-report GET
- **import**: cancelImport, createImportJob, getImportStatus, previewMapping, processImportChunk, startImport

### `produse.import` sau `produse.stoc` (1)

- dashboard/products/import

### `produse.sterge` (3)

- **branduri**: stergeBrandul
- **category**: deleteCategory
- **product**: deleteProduct

### `produse.stoc` (12)

- **stoc-scazut**: actualizeazaStocuri
- **stock-feed-sources**: deleteStockFeedSource, listStockFeedSources, probeStockFeedUrl, runStockFeedSourceNow, saveStockFeedSource, setStockFeedSourceEnabled
- **stock-feed**: cancelStockFeed, createStockFeedJob, previewStockFeed, processStockFeedChunk, startStockFeed

### `produse.vede` (12)

- dashboard/products/[productId]/edit
- dashboard/products/brands
- dashboard/products/bundles/[bundleId]/edit
- dashboard/products/bundles
- dashboard/products/categories
- dashboard/products
- /api/products/export GET
- **bundle**: getBundleEligibleProducts
- **product-picker**: getProductsByIds, searchProductsForPicker
- **produse-selectie**: idurileProduselorFiltrate
- **stoc-scazut**: citesteProduseSubPrag

### `discounturi.editeaza` (4)

- **discount**: createDiscount, deleteDiscount, toggleDiscount, updateDiscount

### `discounturi.vede` (2)

- dashboard/discounts
- **discount**: getDiscountOrders

### `oferte.editeaza` (4)

- **offer**: createOffer, deleteOffer, toggleOffer, updateOffer

### `oferte.editeaza` **si** `oferte.vede` (1)

- dashboard/offers/new

### `oferte.vede` (4)

- dashboard/offers/[offerId]/edit
- dashboard/offers
- **offer**: getOffer, getOfferTargets

### `statistici.vede` (1)

- dashboard/analytics

### `cosuri.recupereaza` (8)

- **abandoned-cart**: deleteAbandonedCart, ignoraCosAbandonat, inMasaCosuri, saveAbandonedCartAutomation, sendAbandonedCartEmail, sendAbandonedCartSms, setAbandonedCartEnabled, trimiteProbaAutomatizare

### `cosuri.vede` (3)

- dashboard/abandoned
- **abandoned-cart**: cereCosuriAbandonate, getAbandonedCartsData

### `sms.trimite` (7)

- **sms**: creeazaCampanie, deleteSmsTemplate, opresteCampania, reiaCampania, saveSmsTemplate, trimiteLot, trimiteTestCampanie

### `sms.vede` (7)

- dashboard/sms
- /api/sms/credit GET
- **sms**: detaliiCampanie, getSmsCampaigns, getSmsTemplates, getSmsoCredit, previewSmsRecipients

### `sms.vede` sau `integrari.vede` (3)

- **notice**: getNoticeInbox, getNoticeStats
- **sms**: getSmsDezabonati

### `integrari.administreaza` sau `produse.editeaza` (`SCHIMBA_LISTARI`) (57)

- **aboutyou**: applyAboutYouCategoryMap, publishAboutYouProduct, publishAllAboutYou, removeAboutYouListing, saveAboutYouCategoryMapEntry, saveAboutYouListing, syncAboutYouProduct, syncAllAboutYou, unpublishAboutYouProduct
- **altex**: publicaDinNouAltex, salveazaFisaProdusuluiAltex, setareProduseAltex
- **baselinker**: dezleagaBaseLinker, legaDeManaBaseLinker, legaProduseleBaseLinker
- **easysales**: excludeArticolulEasySales, retrimiteArticolulEasySales
- **emag**: comutaSincronizareaOfertei, propuneInCampanieEmag, publicaCategoriaPeEmag, publicaProduseleEmag, publicaSelectiaPeEmag, reiaAbandonateleEmag, retrageDePeEmag, salveazaMapareCategorieEmag, salveazaMarcaEmag, sincronizeazaFelieEmag, stergeMapareCategorieEmag, trimiteAcumPeEmag, trimiteSelectiaEmag
- **google-merchant**: queueSyncAll
- **okazii**: setareProduseOkazii
- **olx-cont**: puneOlxLogoAnunt, stergeOlxLogoAnunt
- **olx-import**: conecteazaAnuntOlx, ignoraAnuntOlx, scaneazaAnunturileOlx
- **olx**: activateOlxProduct, deactivateOlxProduct, deleteOlxAdvert, finishOlxAdvert, publishAllOlx, publishOlxProduct, publishProductsToOlx, reincearcaOlxOprite, rezolvaConflictOlx, saveOlxCategoryMapEntry
- **pepita**: includeToateProdusePepita, setareProdusePepita
- **trendyol**: applyTrendyolCategoryMap, bulkPublishTrendyol, publishTrendyolProduct, pushTrendyolInventory, removeTrendyolListing, saveTrendyolCategoryMapEntry, saveTrendyolListing, syncTrendyolProduct

### `integrari.vede` sau `comenzi.vede` (`VEDE_COMENZI_DIN_AFARA`) (26)

- /api/okazii/eticheta GET
- /api/pepita/eticheta GET
- **aboutyou-retururi**: cateRetururiAsteaptaAboutYou, retururiAboutYou
- **aboutyou**: getAboutYouOrderDocument, getAboutYouOrders
- **altex**: getComenziAltex, stareComandaAltex
- **baselinker**: comenzileBaseLinker, stareaBaseLinkerAComenzii
- **easysales**: stareaEasySalesAComenzii
- **egenius**: platileEgeniusAleComenzii
- **emag**: descarcaEtichetaAwbEmag, listaRetururiEmag
- **gpwebpay**: platileGpwebpayAleComenzii
- **ingwebpay**: platileIngwebpayAleComenzii
- **librapay**: platileLibrapayAleComenzii
- **okazii**: getComenziOkazii, stareComandaOkazii
- **payu**: platilePayuAleComenzii
- **pepita**: getComenziProblemaPepita
- **tbi**: cererileTbiAleComenzii
- **trendyol-retururi**: motiveRespingereTrendyol, retururiTrendyol
- **trendyol**: getTrendyolOrderFulfillment
- **viva**: platileVivaAleComenzii

### `integrari.vede` sau `produse.vede` (`VEDE_LISTARI`) (41)

- **aboutyou**: getAboutYouAttributeGroups, getAboutYouBrands, getAboutYouCategoryChildren, getAboutYouListingEditor, getAboutYouListings, getAboutYouProductPage, searchAboutYouCategories, suggestAboutYouCategoryMap, validateAboutYouListing
- **altex**: fisaProdusuluiAltex, listaProduseAltex
- **baselinker**: legaturileBaseLinker
- **easysales**: stareaEasySalesAProdusului
- **emag**: categoriileMagazinuluiEmag, cautaCategorieEmag, detaliiCategorieEmag, listaOferteEmag, pretSmartDealsEmag, produseDePublicatEmag, sugereazaCategoriiEmag
- **google-merchant**: getMerchantProducts
- **okazii**: listaProduseOkazii, verificaProduseleOkazii
- **olx-cont**: getOlxLogosAnunt
- **olx**: getOlxAdverts, getOlxAnunturiVii, getOlxCategoryAttributes, getOlxCategoryChildren, suggestOlxCategory
- **pepita**: listaProdusePepita, verificaProdusePepita
- **trendyol**: getTrendyolAttributeValues, getTrendyolCategoryAttributes, getTrendyolListingEditor, getTrendyolListings, getTrendyolProductIds, getTrendyolProductPage, searchTrendyolBrands, searchTrendyolCategories, suggestTrendyolAttributes, suggestTrendyolCategoryMap

### `integrari.administreaza` (272)

- dashboard/features/hontrio/autorizare
- /api/google-analytics/oauth/callback GET
- /api/google-merchant/oauth/callback GET
- /api/olx/oauth/callback GET
- /api/stripe/connect/create POST
- /api/stripe/connect/disconnect POST
- /api/stripe/connect/refresh GET
- /api/stripe/connect/return GET
- **aboutyou**: connectAboutYou, disconnectAboutYou, saveAboutYouCarrierMap, saveAboutYouReturBidirectional, saveAboutYouSettings, subscribeAboutYouWebhook, unsubscribeAboutYouWebhook
- **altex**: conecteazaAltex, deconecteazaAltex, dezvaluieAdresaAprobarilorAltex, opresteToateOferteleAltex, reaprindeCoadaAltex, rotesteCheiaAprobarilorAltex, salveazaHartaCategoriilorAltex, salveazaSetariAltex
- **baselinker**: conecteazaBaseLinker, confirmaStoculBaseLinker, deconecteazaBaseLinker, optiuniBaseLinker, salveazaSetarileBaseLinker, sincronizeazaBaseLinker, trimiteComenzileDeschiseBaseLinker
- **brevo**: connectBrevo, disconnectBrevo, saveBrevoSettings, syncBrevoCatalog, syncExistingCustomers
- **cargus**: disconnectCargus, loadCargusAccountAction, saveCargusConfig
- **colete**: disconnectCO, saveCOConfig, testCOConnection
- **curiera**: disconnectCuriera, saveCurieraConfig, testCurieraConnectionAction
- **dhl**: disconnectDhl, saveDhlConfig, testDhlConnectionAction
- **dpd**: disconnectDpd, loadDpdAccountAction, saveDpdConfig, verificaSediuDpdAction
- **easybill**: disconnectEasybill, saveEasybillConfig, testEasybillConfig
- **easysales**: conecteazaEasySales, confirmaPreturileEasySales, confirmaStoculEasySales, consumaComenzileDinUmbraEasySales, deconecteazaEasySales, opresteBuclaEasySales, opresteCatalogulEasySales, pauzaEasySales, pornesteBuclaEasySales, pornesteCatalogulEasySales, reiaCatalogulEasySales, retrimiteCatalogulEasySales, salveazaSetarileCataloguluiEasySales, salveazaSetarileEasySales, seteazaComenzileEasySales, testeazaConexiuneaEasySales, trimiteComenzileDeschiseEasySales, trimiteEvenimentDeProbaEasySales, verificaDateleEasySales
- **ecolet**: disconnectEcolet, saveEcoletConfig, testEcoletConnectionAction
- **egenius**: deconecteazaEgenius, salveazaConfigEgenius, verificaLegaturaEgenius
- **emag**: connectEmag, continuaImportEmag, disconnectEmag, importaDinEmag, importaIstoricEmag, leagaOferteImportateEmag, pornesteSincronizareaTuturor, potrivesteTimpPregatire, salveazaSetariEmag
- **email-settings**: sendTestEmail, updateEmailBranding, updateEmailTemplate, updateSmtpConfig
- **epacket**: codPostalRidicareEpacketAction, disconnectEpacket, saveEpacketConfig, testEpacketConnectionAction
- **facebook-feeds**: salveazaFeeduriFacebook
- **factureaza**: disconnectFactureaza, saveFactureazaConfig, testFactureazaConfig
- **facturis**: disconnectFacturis, saveFacturisConfig, testFacturisConfig
- **fancourier**: disconnectFanCourier, loadFanCourierAccountAction, saveFanCourierConfig
- **fedex**: disconnectFedex, saveFedexConfig, testFedexConnectionAction
- **fgo**: disconnectFgo, saveFgoConfig, testFgoConfig
- **gls**: disconnectGls, saveGlsConfig, testGlsConnectionAction
- **google-analytics**: connectGaManual, disconnectGoogleAnalytics, listGaProperties, selectGaProperty, setGaApiSecret, setGaTracking, startGoogleAnalyticsOAuth, verificaGaApiSecret
- **google-merchant**: disconnectMerchant, enableMerchantFreeListings, listMerchantAccounts, selectMerchantAccount, setCategoryMap, setMerchantSettings, startGoogleMerchantOAuth
- **gpwebpay**: deconecteazaGpwebpay, salveazaConfigGpwebpay, verificaLegaturaGpwebpay
- **hontrio**: aprobaHontrio, deconecteazaHontrio
- **ingwebpay**: deconecteazaIngwebpay, salveazaConfigIngwebpay, verificaLegaturaIngwebpay
- **innoship**: diagnosticInnoshipAction, disconnectInnoship, saveInnoshipConfig, testInnoshipConnectionAction
- **ipay**: disconnectIpay, saveIpayConfig
- **klarna**: disconnectKlarna, saveKlarnaConfig
- **klaviyo**: connectKlaviyo, disconnectKlaviyo, saveKlaviyoSettings, syncExistingCustomers, syncKlaviyoCatalog
- **librapay**: deconecteazaLibrapay, salveazaConfigLibrapay
- **mailchimp**: connectMailchimp, disconnectMailchimp, saveMailchimpSettings, syncExistingCustomers, syncMailchimpCatalog
- **marketing**: saveMarketingConfig
- **meta-capi**: removeMetaCapi, saveMetaCapi, trimiteEvenimentDeTestMeta
- **netopia**: disconnectNetopia, saveNetopiaConfig
- **notice**: checkNoticeWhatsappStatus, connectNoticeWhatsapp, disconnectNoticeWhatsapp, refreshNoticeWhatsappQr, requestNoticeWhatsappPairing, sendNoticeTestSms, sendNoticeTestVoice, sendNoticeTestWhatsapp, testNoticeConnection, updateNoticeConfig
- **oblio**: disconnectOblio, loadOblioAccountData, loadOblioSeriesForCif, saveOblioConfig
- **okazii**: conecteazaOkazii, deconecteazaOkazii, dezvaluieAdresaFeeduluiOkazii, pornesteFeedulOkazii, rotesteCheiaFeeduluiOkazii, salveazaAdresaRidicareOkazii, salveazaSetariOkazii
- **olx-cont**: inlocuiesteOlxImagineFirma, puneOlxBannerFirma, puneOlxLogoFirma, salveazaOlxProfilFirma, stergeOlxImagineFirma
- **olx**: buyOlxAdvertPacket, buyOlxCategoryPacket, buyOlxPaidFeature, disconnectOlx, lamuresteOlxPlata, renuntaLaOlxPlata, saveOlxSettings, startOlxOAuth
- **optinmonster**: adresaWebhookOptinMonster, deconecteazaOptinMonster, salveazaOptinMonster, schimbaAdresaOptinMonster
- **packeta**: disconnectPacketa, savePacketaConfig, testPacketaConnectionAction
- **pallex**: disconnectPallex, savePallexConfig, testPallexConnectionAction
- **payu**: deconecteazaPayu, salveazaConfigPayu, verificaLegaturaPayu
- **pepita**: activeazaPepita, deconecteazaPepita, dezvaluieAdresele, marcheazaTrimis, rotestePepita, salveazaPiataPepita, salveazaSetariPepita
- **posta**: diagnosticPostaAction, disconnectPosta, savePostaConfig, savePostaPlajaAction, testPostaConnectionAction
- **revolut**: disconnectRevolut, saveRevolutConfig
- **saga**: disconnectSaga, saveSagaConfig, testSagaConfig
- **sameday**: disconnectSameday, loadSamedayAccountAction, saveSamedayConfig
- **shipo**: disconnectShipo, saveShipoConfig, testShipoConnectionAction
- **smartbill**: testSmartbillConnection
- **smartship**: diagnosticSmartshipAction, disconnectSmartship, saveSmartshipConfig, testSmartshipConnectionAction
- **sms**: getSmsoWebhookUrl
- **store**: updateSmartbillConfig, updateSmsoConfig
- **suport**: deconecteazaSuport, salveazaSuport, verificaSuport
- **tbi**: deconecteazaTbi, salveazaConfigTbi, verificaLegaturaTbi
- **themarketer**: ascundeRecenziaTheMarketer, conecteazaTheMarketer, deconecteazaTheMarketer, rotesteCheiaTheMarketer, salveazaModuleleTheMarketer, testeazaTheMarketer
- **tiktok-capi**: removeTikTokCapi, saveTikTokCapi
- **trendyol**: connectTrendyol, disconnectTrendyol, leagaProduseleExistente, pornesteSincronizareaAdoptatelor, saveTrendyolSettings, subscribeTrendyolWebhook, unsubscribeTrendyolWebhook
- **ups**: disconnectUps, saveUpsConfig, testUpsConnectionAction
- **viva**: deconecteazaViva, salveazaConfigViva, verificaLegaturaViva
- **woot**: disconnectWoot, saveWootConfig, testWootConnection

### `integrari.administreaza` sau `comenzi.editeaza` (4)

- **altex**: reiaComandaAltex
- **emag**: aduComenzileAcumEmag
- **okazii**: reiaComandaOkazii
- **pepita**: reproceseazaComandaPepita

### `integrari.administreaza` sau `mesaje.raspunde` (2)

- **olx-mesaje**: setOlxThreadFavorit
- **olx**: replyOlxThread

### `integrari.administreaza` sau `sms.trimite` (1)

- /api/sms/test POST

### `integrari.vede` (137)

- dashboard/features/aboutyou
- dashboard/features/altex
- dashboard/features/baselinker
- dashboard/features/brevo
- dashboard/features/cargus
- dashboard/features/colete
- dashboard/features/compari
- dashboard/features/curiera
- dashboard/features/dhl
- dashboard/features/dpd
- dashboard/features/easybill
- dashboard/features/easysales
- dashboard/features/ecolet
- dashboard/features/egenius
- dashboard/features/emag
- dashboard/features/epacket
- dashboard/features/facebook-catalog
- dashboard/features/facebook-pixel
- dashboard/features/factureaza
- dashboard/features/facturis
- dashboard/features/fan-courier
- dashboard/features/fedex
- dashboard/features/fgo
- dashboard/features/gls
- dashboard/features/google-ads
- dashboard/features/google-analytics
- dashboard/features/google-merchant
- dashboard/features/gpwebpay
- dashboard/features/hontrio
- dashboard/features/ingwebpay
- dashboard/features/innoship
- dashboard/features/intercom
- dashboard/features/ipay
- dashboard/features/klarna
- dashboard/features/klaviyo
- dashboard/features/librapay
- dashboard/features/mailchimp
- dashboard/features/netopia
- dashboard/features/notice
- dashboard/features/oblio
- dashboard/features/okazii
- dashboard/features/olx
- dashboard/features/optinmonster
- dashboard/features/packeta
- dashboard/features
- dashboard/features/pallex
- dashboard/features/payu
- dashboard/features/pepita
- dashboard/features/posta
- dashboard/features/revolut
- dashboard/features/saga
- dashboard/features/sameday
- dashboard/features/shipo
- dashboard/features/smartbill
- dashboard/features/smartship
- dashboard/features/smso
- dashboard/features/stripe
- dashboard/features/tawkto
- dashboard/features/tbi
- dashboard/features/themarketer
- dashboard/features/tidio
- dashboard/features/tiktok-pixel
- dashboard/features/trendyol
- dashboard/features/ups
- dashboard/features/viva
- dashboard/features/woot
- dashboard/features/zendesk
- **aboutyou**: getAboutYouCarriers, getAboutYouCountries, getAboutYouPreVerificare, getAboutYouStatus, getAboutYouWebhookDiagnoza
- **altex**: atributeleSetuluiAltex, categoriileAltex, getStareAltex
- **baselinker**: getStareBaseLinker, numaraComenzileDeschiseBaseLinker
- **brevo**: getBrevoLists, getBrevoTemplates
- **compari**: rezumatulFeeduluiCompariAlMeu
- **dhl**: getDhlProduseAction
- **easysales**: aSositLivrareaEasySales, getEasySalesStatus, numaraComenzileDeschiseEasySales, raportulCataloguluiEasySales, stareaBucleiEasySales, stareaCataloguluiEasySales
- **emag**: centrulProblemelorEmag, facturileEmag, getEmagAdrese, getEmagConturiCurier, getEmagCoteTva, getEmagStatus, getEmagTimpiPregatire, jurnalCereriEmag
- **facebook-feeds**: cautaProduseFeed, numaraProduseFeed, produseleLasateAfaraDinCatalog
- **fedex**: getFedexServiciiAction
- **google-analytics**: getGaStatus
- **google-merchant**: getMerchantAccountIssues, getMerchantPrograms, getMerchantStatus
- **klaviyo**: getKlaviyoLists
- **mailchimp**: getMailchimpAudiences
- **meta-capi**: getMetaCapiStare
- **notice**: getNoticeConfig, listNoticeTemplates
- **okazii**: citesteAdresaRidicareOkazii, getStareOkazii
- **olx-cont**: getOlxFacturare, getOlxImaginiFirma, getOlxProfilFirma, getOlxPromovariAnunt
- **olx**: getCityDistricts, getOlxAccountInfo, getOlxConflicts, getOlxPackets, getOlxPaidFeatures, getOlxPlatiNelamurite, getOlxSanatate, getOlxStatus, searchCities, suggestOlxCityFromShop, suggestOlxLocationByCoords
- **pepita**: getStarePepita
- **posta**: getPostaPlajaAction
- **shipo**: getShipoAdreseAction, getShipoServiciiAction
- **smartbill**: getSmartbillTaxes
- **smartship**: getSmartshipCurieriAction, getSmartshipFacturiAction
- **tbi**: produseleTbiAleMagazinului
- **tiktok-capi**: getTikTokCapiStare
- **trendyol**: getTrendyolAddresses, getTrendyolStatus
- **ups**: getUpsServiciiAction

### `integrari.vede` sau `mesaje.vede` (3)

- **olx-mesaje**: deschideOlxConversatia, getOlxAtasamente, getOlxThreadsPage

### `integrari.vede` sau `statistici.vede` (2)

- **google-analytics**: getGaDashboard, getGaRealtime

### `design.editeaza` sau `pagini.editeaza` (`EDITEAZA_VITRINA`) (4)

- dashboard/editor
- **editor-pagini**: dateBlocuriInEditor, datePaginaInEditor
- **editor-sabloane**: produsPentruSablon

### `design.editeaza` (7)

- dashboard/editor/teme
- **store-design**: areDesignDeDinainteDeTema, discardDesignDraft, getDesignVersion, listDesignVersions, publishDesign, saveDesignDraft

### `design.editeaza` **si** `produse.editeaza` **si** `produse.sterge` (3)

- **store-design**: aplicaTema, puneLaLocDesignulDeDinainte, stergeDateleDemo

### `media.incarca` sau `produse.editeaza` sau `design.editeaza` sau `pagini.editeaza` sau `formulare.editeaza` sau `setari.magazin.editeaza` (`INCARCA_FISIERE`) (1)

- **media**: registerMedia

### `media.incarca` (2)

- **media**: backfillMediaLibrary, updateMediaMeta

### `media.sterge` (1)

- **media**: deleteMedia

### `media.vede` (4)

- dashboard/editor/media
- **media**: getMediaPageData, getMediaUsage, listMedia

### `pagini.editeaza` (7)

- dashboard/pages
- **page**: createPage, deletePage, duplicatePage, seteazaPaginaAcasa, updatePage, updateStoreMenu

### `formulare.editeaza` (6)

- dashboard/pages/forms/[formId]
- dashboard/pages/forms
- **form**: createForm, deleteForm, duplicateForm, updateForm

### `mesaje.raspunde` (3)

- **form**: deleteSubmission, toggleSubmissionRead, updateSubmission

### `mesaje.vede` (1)

- dashboard/pages/messages

### `setari.magazin.editeaza` (6)

- /api/domains/connect DELETE
- /api/domains/connect POST
- /api/domains/status POST
- **permalinkuri**: salveazaPermalinkurile
- **store**: updateGeneralSettings, updateNotificationsSettings

### `setari.magazin.vede` (1)

- /api/domains/status GET

### `setari.vanzare.editeaza` (6)

- **store**: updateCardDiscount, updateCodDiscount, updateCodFee, updatePaymentMethods, updateShippingConfig, updateVatSettings

### `setari.clienti.editeaza` (1)

- **cont-client**: salveazaContClientConfig

### `setari.clienti.vede` (1)

- **cont-client**: incarcaStareaConturilor

### `setari.legal.editeaza` (3)

- **gpsr**: saveGpsrConfig
- **store**: updateCookieBannerConfig, updateStorePolicies

### `setari.legal.vede` (1)

- **gpsr**: loadGpsrConfig

### `abonament.administreaza` (3)

- /api/stripe/domain-checkout POST
- /api/stripe/portal POST
- /api/stripe/retry-payment POST

### `abonament.vede` (1)

- /api/invoice/[id]/pdf GET

### `echipa.administreaza` (9)

- **echipa**: invitaInEchipa, reactiveazaMembrul, retrimiteInvitatia, revocaInvitatia, salveazaRolul, schimbaRolulMembrului, scoateMembrul, stergeRolul, suspendaMembrul

### `jurnal.vede` (1)

- **echipa**: incarcaJurnalul

### `suport.scrie` (1)

- /api/support/tickets POST

### orice om din echipa (12)

- dashboard/alt-magazin
- dashboard
- dashboard/settings
- dashboard/suport
- cadrul panoului
- **cautare-globala**: cautaInPanou
- **echipa**: parasesteMagazinul
- **magazin-curent**: alegeMagazinul, magazinulAcestuiBrowser, tineMinteMagazinul
- **notification**: markNotificationsRead, markOrderNotificationsSeen

### doar proprietarul (3)

- **business**: createBusiness
- **proprietate**: mutaProprietateaMagazinului, stergeMagazinulMeu

### doar proprietarul **si** `abonament.administreaza` (1)

- /api/stripe/checkout POST

### socotita la rulare (5)

- **bulk-orders**: bulkUpdateOrderStatus
- **business**: updateBusiness
- **order**: updateOrder
- **product**: bulkProductAction
- **store**: updatePageContent
