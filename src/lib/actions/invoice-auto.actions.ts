"use server";

import { clientFacturare, type SistemClient } from "@/lib/invoicing-context";
import { logError } from "@/lib/error-logger";
import { coteleLiniilor } from "@/lib/billing/cote-pe-linii";
import { procesataInBaseLinker, procesataInEasySales } from "@/lib/orders/origin";
import { areFacturaEmisa } from "@/lib/billing/factura-pe-comanda";
import { casaResponsabila, COLOANE_CONFIG_AUTOMATE, type CasaAutomata } from "@/lib/billing/casa-automata";

/* Modulul fiecarei case, incarcat LENES: numai casa raspunzatoare se incarca (cai literale, ca
   bundlerul sa le gaseasca). Nu se exporta: intr-un modul „use server” fiecare export e un capat. */
const MODUL_AUTOMAT: Record<CasaAutomata, () => Promise<{
  maybeAutoGenerateInvoice: (businessId: string, orderId: string, newStatus: string, newPaymentStatus: string, sistem?: SistemClient) => Promise<boolean>;
}>> = {
  smartbill: () => import("@/lib/actions/smartbill.actions"),
  oblio: () => import("@/lib/actions/oblio.actions"),
  fgo: () => import("@/lib/actions/fgo.actions"),
  facturis: () => import("@/lib/actions/facturis.actions"),
  factureaza: () => import("@/lib/actions/factureaza.actions"),
  easybill: () => import("@/lib/actions/easybill.actions"),
};

/**
 * Central auto-invoicing dispatcher. On an order status/payment change it issues
 * exactly ONE automatic invoice, with the highest-priority provider that has
 * auto-invoicing enabled and whose trigger matches the change.
 *
 * Priority: SmartBill → Oblio → fGO → Facturis. A merchant normally enables auto on just one
 * provider, so priority only decides the rare case where several are enabled. If
 * the order already has an invoice from ANY provider (auto OR manual), nothing
 * happens — we never double-invoice. Fire-and-forget: never throws, never blocks
 * the order update.
 */
export async function maybeAutoInvoice(
  businessId: string,
  orderId: string,
  newStatus: string,
  newPaymentStatus: string,
  sistem?: SistemClient,
): Promise<void> {
  try {
    const supabase = await clientFacturare(sistem);
    const { data: order } = await supabase
      .from("orders")
      /* ⚠ `items` E CERUT ANUME: de el atarna verificarea cotelor de mai jos. Necerut, ar fi
         venit `undefined`, `coteleLiniilor` ar fi raspuns „uniforma" pe o lista goala, si
         poarta ar fi tacut exact pe comenzile pentru care exista. Aceeasi lectie ca la
         coloanele de AWB din generarea in masa. */
      /* ⚠ La Facturis, Factureaza.ro si easybill se intreaba CHEIA, nu numarul: emiterea intoarce doar
         id-ul documentului, iar numarul se citeste dupa. O factura cu cheie si fara numar EXISTA, si nu
         are voie sa primeasca o a doua de la alta casa. Coloanele: `COLOANE_FACTURA_EMISA`. */
      .select("smartbill_invoice_number, oblio_invoice_number, fgo_invoice_number, facturis_invoice_key, factureaza_invoice_key, easybill_invoice_key, payment_method, order_source, items")
      .eq("id", orderId)
      .eq("business_id", businessId)
      .single();
    if (!order) return;

    const o = order as Record<string, unknown>;
    /*
     * Unele marketplace-uri incaseaza si factureaza ELE clientul final, iar comerciantul le
     * factureaza lor B2B. Acolo nu emitem nimic catre client.
     *
     * ⚠ NU E ADEVARAT LA TOATE, si presupunerea asta a tinut comenzile Trendyol nefacturate.
     * Vezi nota de mai jos: eMAG si Trendyol cer AMANDOUA ca vanzatorul sa factureze clientul
     * final. About You ramane sub regula de sus.
     *
     * ═══ ⚠ eMAG E EXCEPTIA, SI E O DEOSEBIRE FISCALA, NU TEHNICA ═══
     *
     * La eMAG, comerciantul factureaza CLIENTUL FINAL si TREBUIE sa incarce factura
     * inapoi la ei — documentatia lor, `/order/attachments/save`: „For invoices: use
     * type = 1". Nu e o optiune si nu e ceva ce face eMAG in locul lui.
     *
     * Lasata sub regula de mai sus, fiecare comanda eMAG ar fi ramas fara factura:
     * si la ei, si la client. Iar lipsa nu s-ar fi vazut nicaieri in Edinio, fiindca
     * „nu facturam comenzile de marketplace" arata ca o hotarare, nu ca o scapare.
     *
     * Urcarea propriu-zisa nu se face de aici (ar trage modulele eMAG in fiecare
     * schimbare de status). Se face din cronul `emag-sync`, care ia comenzile cu
     * factura si fara `invoice_uploaded_at`.
     */
    const src = o.order_source as { marketplace?: string } | null;
    /*
     * ⚠ easySales: comanda vitrinei stampilata „procesata in easySales" isi primeste factura
     * ACOLO. Una si aici ar fi a doua factura fiscala pentru aceeasi vanzare. Stampila o pune
     * declansatorul la inserare, deci exista inaintea oricarei facturari la plata.
     */
    if (procesataInEasySales(o.order_source)) return;
    /* BaseLinker: la fel, factura se face acolo (stampila `hub_baselinker_stampileaza`). */
    if (procesataInBaseLinker(o.order_source)) return;
    const eEmag = src?.marketplace === "emag" || o.payment_method === "emag";

    /*
     * ═══ ⚠ SI TRENDYOL FACTUREAZA CLIENTUL FINAL (26.08.2026) ═══
     *
     * Nota de mai sus spunea „marketplace-urile incaseaza si factureaza ele clientul, deci nu
     * le facturam comenzile". E adevarat la About You. La Trendyol e GRESIT, si s-a masurat
     * direct pe API-ul lor, pe comenzile reale ale contului:
     *
     *   invoiceAddress = numele si adresa CLIENTULUI (nu ale Trendyol)
     *   invoiceStatus  = "NotInvoiced"   pe toate cele opt comenzi
     *   invoiceNumber  = ""              pe toate cele opt comenzi
     *
     * `invoiceStatus` si `invoiceNumber` sunt campuri pe care doar VANZATORUL le poate misca.
     * Daca Trendyol ar factura clientul, n-ar exista un loc gol care asteapta numarul nostru.
     *
     * ⚠ CE A COSTAT: niciuna dintre comenzile Trendyol ale comerciantului n-a fost vreodata
     * facturata. Nici la client, nici la ei. Iar lipsa nu se vedea nicaieri in Edinio, fiindca
     * „nu facturam comenzile de marketplace" arata ca o hotarare, nu ca o scapare.
     *
     * ⚠ INCARCAREA NU SE FACE DE AICI (ar trage modulele Trendyol in fiecare schimbare de
     * status). Se face din cronul `trendyol-sync`, care ia comenzile cu factura si fara
     * `invoice_uploaded_at` — exact tiparul eMAG.
     */
    /*
     * ⚠ SI TOTUSI NU PORNESTE SINGURA. Doua lucruri masurate azi schimba socoteala:
     *
     *   - `invoiceNumber` la ei are format fix (3 alfanumerice + 13 cifre, 16 semne). O serie
     *     romaneasca obisnuita, „EDN1234", NU incape. Iar un numar potrivit de noi ar fi ALT
     *     numar decat cel de pe documentul fiscal — asa ceva nu se face niciodata.
     *   - nu au niciun capat de CORECTIE sau STERGERE a unei facturi trimise, iar duplicatele
     *     dau 409. Deci fiecare trimitere e cu un singur foc si pe veci.
     *
     * Peste asta, comerciantul poate emite deja facturile astea de mana, in alta parte —
     * pornite si de aici, ar iesi doua documente fiscale pentru aceeasi marfa.
     *
     * ⚠ DECI E UN COMUTATOR, STINS DIN START. Codul e gata; hotararea e a comerciantului,
     * fiindca a lui e raspunderea fiscala.
     */
    const eTrendyol = src?.marketplace === "trendyol" || o.payment_method === "trendyol";

    /*
     * ═══ ⚠ NU SE FACTUREAZA IN LEI O COMANDA CARE N-A FOST IN LEI (26.08.2026) ═══
     *
     * `orders.total` e citit peste tot ca lei, iar furnizorii de facturare primesc `currency: "RON"`
     * scris fix. Sub Cross-Country insa, o comanda greceasca vine in EUR — deci 89,90 EUR ar fi
     * iesit ca o factura de 89,90 LEI.
     *
     * ⚠ SI GRESEALA E IREVERSIBILA DE DOUA ORI: un document fiscal gresit nu se retrage, se
     * STORNEAZA; iar urcat la Trendyol, nici de-acolo nu se mai scoate — 409 la a doua trimitere
     * si niciun capat de corectie.
     *
     * ⚠ SE OPRESTE, NU SE GHICESTE. A converti noi in lei ar cere un curs, o data de referinta si
     * un tratament de TVA intracomunitar — trei hotarari fiscale pe care nu le luam in locul
     * comerciantului. Se scrie in jurnal si se lasa pe seama lui.
     */
    /*
     * ═══ COTELE AMESTECATE SE FACTUREAZA SI AUTOMAT — 09.09.2026 ═══
     *
     * Aici statea o oprire: comanda cu cote diferite pe linii nu se factura deloc, fiindca cele
     * trei case puneau o singura cota pe toate liniile. De cand fiecare linie isi poarta cota ei
     * (`cotaDeFacturare`) si sumele fara cota proprie se impart intre grupe (`planulCotelor`),
     * documentul iese corect si calea automata n-are de ce sa mai stea deoparte.
     *
     * ⚠ SE PASTREAZA O URMA IN JURNAL, la nivel de informare. Prima comanda cu doua cote emisa
     * automat e un lucru pe care vrem sa-l putem gasi, nu unul pe care sa-l aflam de la client.
     */
    const cotele = coteleLiniilor(o.items);
    if (!cotele.uniforma) {
      await logError({
        action: "invoice-auto",
        message: "comanda are cote de TVA diferite pe linii; factura pleaca cu cota fiecarei linii",
        details: { orderId, cote: cotele.cote, marketplace: src?.marketplace ?? null },
        businessId, severity: "info",
      });
    }

    /*
     * ⚠ SI CAND NU STIM IN CE MONEDA E. Steagul e pus la ingest cand codul trimis de marketplace
     * n-a putut fi citit: `currency` ramane cea mai buna presupunere, dar o factura fiscala
     * emisa pe o presupunere despre bani nu se retrage, se storneaza.
     */
    if ((src as { moneda_necitita?: unknown } | null)?.moneda_necitita === true) {
      await logError({
        action: "invoice-auto",
        message: "moneda comenzii n-a putut fi citita, iar facturarea automata emite in lei: nu s-a emis nimic",
        details: { orderId, marketplace: src?.marketplace ?? null },
        businessId, severity: "warning",
      });
      return;
    }

    const monedaComenzii = (src as { currency?: string } | null)?.currency;
    if (monedaComenzii && monedaComenzii.toUpperCase() !== "RON") {
      await logError({
        action: "invoice-auto",
        message: `comanda e in ${monedaComenzii.toUpperCase()}, iar facturarea automata emite in lei: nu s-a emis nimic`,
        details: { orderId, moneda: monedaComenzii, marketplace: src?.marketplace ?? null },
        businessId, severity: "warning",
      });
      return;
    }

    /*
     * ═══ ⚠ PEPITA: COMUTATOR, STINS DIN START ═══
     *
     * ⚠ CINE FACTUREAZA E LIMPEDE, SI TEXTUL DE AICI SPUNEA PE DOS. Statea scris ca
     * „documentatia publica Pepita nu spune cine emite factura". Nu e asa: factura catre
     * clientul final o emite PARTENERUL, adica magazinul, si tot pe baza facturii lui se face
     * decontarea. Ridicat de auditul extern din 08.09.2026, si primit: copiile pe care le tinem
     * in `docs/pepita/` acopera doar impingerea comenzilor si formatul XML, deci intrebarea nu
     * se putea lamuri din ele — dar asta nu inseamna ca raspunsul nu exista.
     *
     * ⚠ SI ATUNCI COMUTATORUL NU MAI E DESPRE RESPONSABILITATE, CI DESPRE AUTOMATIZARE.
     * Comerciantul factureaza oricum; aici alege doar daca s-o faca Edinio in locul lui, prin
     * integrarea lui de facturare, sau el din SmartBill, din contabilitate, din alt ERP.
     *
     * ⚠ IMPLICITUL RAMANE „NU", si nu din nesiguranta. O factura fiscala emisa degeaba nu se
     * retrage, se STORNEAZA, iar doua documente pentru aceeasi marfa sunt mai greu de reparat
     * decat unul lipsa — si nu avem cum sa aflam de la Pepita ce document a mai iesit in alta
     * parte. Aceeasi socoteala ca la Trendyol, si acolo scrie de ce.
     */
    const ePepita = src?.marketplace === "pepita";
    if (ePepita) {
      const { data: st, error: eSt } = await supabase
        .from("store_settings").select("pepita_config").eq("business_id", businessId).maybeSingle();
      /* ⚠ O citire picata NU porneste facturarea: o trecere sarita se reia, o factura gresita
         se storneaza. */
      if (eSt) return;
      const cfg = (st?.pepita_config ?? {}) as { factureaza_clientul?: boolean };
      if (cfg.factureaza_clientul !== true) return;
    }

    if (eTrendyol) {
      const { data: st, error: eSt } = await supabase
        .from("store_settings").select("trendyol_config").eq("business_id", businessId).maybeSingle();
      /* ⚠ O citire picata NU porneste facturarea: aceeasi asimetrie ca la eMAG mai jos — o
         trecere sarita se reia, o factura fiscala gresita se storneaza. */
      if (eSt) return;
      const cfg = (st?.trendyol_config ?? {}) as { factureaza_clientul?: boolean };
      if (cfg.factureaza_clientul !== true) return;
    }
    /*
     * ⚠ OKAZII SI ALTEX: comerciantul factureaza CLIENTUL FINAL si urca factura la ei (Okazii: `POST
     * /export_order_invoices`; Altex: `POST /sales/order/{id}/invoice/`). Ca la Pepita, emiterea AUTOMATA e un
     * comutator stins din start: o factura fiscala emisa de doua ori (aici si in alt program) nu se retrage, se
     * storneaza. Urcarea la ei o face cronul fiecaruia, pentru orice factura emisa pe comanda, automat sau de mana.
     */
    const eOkazii = src?.marketplace === "okazii";
    const eAltex = src?.marketplace === "altex";
    if (eOkazii || eAltex) {
      const coloana = eOkazii ? "okazii_config" : "altex_config";
      const { data: st, error: eSt } = await supabase
        .from("store_settings").select(coloana).eq("business_id", businessId).maybeSingle();
      /* ⚠ O citire picata NU porneste facturarea: o trecere sarita se reia, o factura gresita se storneaza. */
      if (eSt) return;
      const cfg = ((st as Record<string, unknown> | null)?.[coloana] ?? {}) as { factureaza_clientul?: boolean };
      if (cfg.factureaza_clientul !== true) return;
    }
    if (!eEmag && !eTrendyol && !ePepita && !eOkazii && !eAltex && (src?.marketplace || o.payment_method === "aboutyou")) return;

    /*
     * ═══ ⚠ O COMANDĂ eMAG INCOMPLETĂ NU SE FACTUREAZĂ ═══
     *
     * `is_complete: 0` înseamnă, în cuvintele lor, „incomplete order": liniile ei se
     * mai pot schimba. Facturată așa, documentul pleacă pe cantități care apoi se
     * modifică — iar o factură fiscală greșită nu se retrage, se stornează.
     *
     * ⚠ GARDA STĂ AICI, NU ÎN CALEA DE INGEST eMAG. `maybeAutoInvoice` e chemată din
     * douăsprezece cronuri de urmărire a coletelor (GLS, DHL, FedEx, UPS, Poșta,
     * Pallex, Ecolet, Packeta, Shipo, Smartship…), din acțiunile în masă și din
     * schimbarea manuală de status. Iar comenzile eMAG pot fi expediate cu curierul
     * propriu al comerciantului — deci drumul cel mai probabil către facturare NU
     * trece prin codul eMAG deloc.
     *
     * Pusă doar în ingest, o comandă incompletă expediată cu GLS ar fi fost trecută
     * „livrată" de cronul GLS și facturată pe loc.
     *
     * ⚠ Se citește din `emag_orders`, nu din `order_source`: acolo valoarea se
     * ÎMPROSPĂTEAZĂ la fiecare re-citire a comenzii. Copiată o dată în `order_source`,
     * ar fi rămas „incompletă" pe veci, iar comanda n-ar mai fi primit factură
     * niciodată.
     */
    if (eEmag) {
      const { data: randEmag, error: eRandEmag } = await supabase
        .from("emag_orders")
        .select("is_complete")
        .eq("business_id", businessId)
        .eq("order_id", orderId)
        .maybeSingle();

      /*
       * ═══ ⚠ „BAZA N-A RĂSPUNS” NU E „NU NE-AU SPUS” (25.08.2026) ═══
       *
       * Forma dinainte destructura numai `data`. PostgREST nu aruncă la un refuz — întoarce
       * `{ data: null, error }` — iar tot corpul stă într-un `try/catch` care înghite. Deci
       * o citire picată dădea `randEmag === null`, `complet === undefined`, garda de mai jos
       * NU se declanșa, și o comandă eMAG **incompletă pleca la facturare**.
       *
       * ⚠ AICI SE STĂ PE LOC, nu se merge mai departe, și e singurul loc din funcție unde
       * o necunoscută blochează. Motivul e asimetria costului, scrisă chiar mai sus: o
       * trecere sărită se reia — `maybeAutoInvoice` e chemată din douăsprezece cronuri de
       * curier — dar o factură fiscală greșită nu se retrage, se stornează.
       *
       * ⚠ Se deosebește de `randEmag === null`, care rămâne dinadins „mergi mai departe":
       * acela înseamnă că n-avem rând pentru comanda asta, nu că n-am putut întreba.
       */
      if (eRandEmag) return;

      const complet = (randEmag as { is_complete: number | null } | null)?.is_complete;
      /* ⚠ `null` = nu ne-au spus. Nu se blochează pe o necunoscută: o comandă fără
         steag ar fi rămas fără factură fără ca nimeni să afle de ce. */
      if (complet === 0) return;
    }
    /* O factura la ORICARE casa opreste dispecerul: vezi `areFacturaEmisa`, regula unica. */
    if (areFacturaEmisa(o)) return;

    /*
     * ⚠ O SINGURA CASA raspunde de factura automata (`casaResponsabila`): prima, in ordine, cu
     * automatul pornit, configurarea gata si declansatorul potrivit. Se cheama numai ea, si
     * dispecerul se opreste acolo, ORICARE ar fi rezultatul: inainte, o casa a carei emitere cadea
     * intorcea `false`, iar dispecerul trecea la urmatoarea, care emitea si ea (doua facturi fiscale
     * dupa un raspuns pierdut). O emitere cazuta ramane pentru calea manuala, cu motivul in jurnal.
     *
     * ⚠ O citire picata a configurarilor nu alege nimic: trecerea se reia la urmatoarea schimbare
     * (dispecerul e chemat din cronurile curierilor si din fiecare schimbare de stare).
     */
    const { data: setari, error: eSetari } = await supabase
      .from("store_settings")
      .select(COLOANE_CONFIG_AUTOMATE)
      .eq("business_id", businessId)
      .maybeSingle();
    if (eSetari) return;
    const casa = casaResponsabila(setari as Record<string, unknown> | null, newStatus, newPaymentStatus);
    if (!casa) return;
    const modul = await MODUL_AUTOMAT[casa]();
    await modul.maybeAutoGenerateInvoice(businessId, orderId, newStatus, newPaymentStatus, sistem);
  } catch {
    // best-effort; auto-invoicing must never block an order update
  }
}
