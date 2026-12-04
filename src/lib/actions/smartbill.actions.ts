"use server";

import { MESAJ_PROCESATA_IN_BASELINKER, MESAJ_PROCESATA_IN_EASYSALES, procesataInBaseLinker, procesataInEasySales } from "@/lib/orders/origin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ziuaCalendaristica, ziuaPlus } from "@/lib/billing/ziua-facturii";
import { sagaPermiteReemiterea } from "@/lib/saga/server";
import { clientFacturare, eSistem, type SistemClient } from "@/lib/invoicing-context";
import { autoInvoiceTriggerMatches } from "@/lib/invoicing";
import { logError } from "@/lib/error-logger";
import { verificaLegaturaDocumentului } from "@/lib/invoicing-legatura";
import { invoiceParty } from "@/lib/billing/invoice-party";
import { baniiAuIntrat } from "@/lib/billing/incasare";
import { cheieDocument, mentiuneRefacturare, slotFacturare, type SlotFacturare } from "@/lib/billing/refacturare";
import { cheieOperatie, cuRegistru, type Verdict } from "@/lib/operatii/registru";
import { invoiceVat, numeCota, numePeCote } from "@/lib/billing/invoice-vat";
import { coteleLiniilor, planulCotelor } from "@/lib/billing/cote-pe-linii";
import { codSiNatura } from "@/lib/billing/invoice-lines";
import { fetchSkuMap, type SursaCoduri } from "@/lib/billing/sku-map";
import { liniiSmartbill, mesajRefuz, pretDeDocument, reconciliazaComanda } from "@/lib/billing/reconcile";
import { isCardPaymentMethod, PAYMENT_METHOD_DEFAULT_LABELS, type PaymentMethodType } from "@/lib/payment-methods";
import {
  getMerchantSeries,
  getMerchantTaxes,
  createMerchantInvoice,
  createMerchantEstimate,
  reverseMerchantInvoice,
  getEstimateInvoices,
  sendMerchantDocumentEmail,
  type SmartbillConfig,
  type MerchantInvoiceProduct,
  type MerchantInvoiceParams,
  type DocumentCreat,
} from "@/lib/smartbill";
import { secretDinConfig } from "@/lib/integrari/secret-server";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, ORICE_FAPTA_PE_COMENZI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("SmartBill");

// ─── Shared helpers ────────────────────────────────────────────────────────

async function getConfigForBiz(cerinta: Cerinta, businessId: string): Promise<SmartbillConfig | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
  if (!biz) return { error: "Acces interzis" };

  // Tokenul se citeste cu SERVICE ROLE: pentru `authenticated`, vederea
  // store_settings nu mai decripteaza, deci pe clientul utilizatorului am fi
  // trimis catre SmartBill sirul `enc.v1.…` in loc de token. Proprietatea e deja
  // verificata mai sus, deci ocolirea RLS de aici nu deschide alt magazin.
  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("store_settings").select("smartbill_config").eq("business_id", businessId).single();

  const config = settings?.smartbill_config as SmartbillConfig | null;
  if (!config?.enabled || !config.email || !config.token || !config.company_vat_code) {
    return { error: "SmartBill nu este configurat complet." };
  }
  return config;
}

type OrderItem = { name: string; price: number; quantity: number; product_id?: string };
type ShippingAddress = { county?: string; city?: string; address?: string; country?: string };

// Numele complet al tarii pentru factura (shipping_address.country e cod ISO-2,
// setat doar la comenzile internationale; lipsa = Romania).
function countryNameFor(code: string | null | undefined): string {
  if (!code?.trim()) return "Romania";
  const c = code.trim();
  if (c.length !== 2) return c;
  try {
    return new Intl.DisplayNames(["ro"], { type: "region" }).of(c.toUpperCase()) ?? c;
  } catch {
    return c;
  }
}

async function buildInvoiceProducts(
  sursa: SursaCoduri,
  config: SmartbillConfig,
  order: {
    items: unknown;
    shipping_cost: unknown;
    discount_amount: unknown;
    discount_code: string | null;
    card_discount_amount?: unknown;
    cod_discount_amount?: unknown;
    cod_fee_amount?: unknown;
    vat_rate: unknown;
    total?: unknown;
    vat_amount?: unknown;
    order_number?: string | number;
    payment_status?: string | null;
  },
  pricesIncludeVat: boolean,
  vatEnabled: boolean,
  storeVatRate: number
): Promise<MerchantInvoiceProduct[] | { error: string }> {
  const items = (order.items as unknown as OrderItem[]) ?? [];
  const skus = await fetchSkuMap(sursa.supabase, sursa.businessId, items, (m) =>
    logError({ action: "billing.skuMap", message: m.message, details: { ...m.details, casa: "smartbill" }, severity: "warning" }));

  // Cota si regimul vin din regula COMUNA celor trei case de facturare, ca sa nu
  // mai raspunda fiecare altfel la aceeasi intrebare. Numele gol al cotei inseamna
  // „nu sunt platitor de TVA" si opreste taxarea, ca pana acum.
  const regim = invoiceVat(
    order,
    { vat_enabled: vatEnabled, vat_rate: storeVatRate, prices_include_vat: pricesIncludeVat },
    !!config.tax_name,
  );
  const { rate: effectiveVat, taxIncluded } = regim;

  // SmartBill cere NUMELE cotei, nu procentul, iar in configuratie sta doar numele:
  // procentul lui se afla abia din nomenclatorul contului. Numele se pastreaza cat
  // timp descrie chiar cota trimisa, altfel se cauta dupa procent. Pana acum numele
  // configurat castiga INTOTDEAUNA, deci pe o comanda veche la alta cota factura ar
  // fi plecat cu „Normala" scris langa procentul altei cote. Retea, best-effort.
  let taxName = config.tax_name;
  /*
   * ═══ ⚠ UN NUME PENTRU FIECARE COTA CARE CHIAR APARE PE LINII (09.09.2026) ═══
   *
   * SmartBill primeste PERECHEA nume+procent, iar in nomenclatorul contului numele e cel legat de
   * procent. Cu cote pe linii, acelasi nume pus peste doua procente ar trimite „Normala 21%" scris
   * langa 11 — adica exact defectul pe care despartirea de mai jos il repara.
   *
   * `fiaraFaraNume` aduna cotele pentru care contul comerciantului n-are nicio intrare. La o
   * singura cota purtarea ramane cea de pana acum (se trimite numele configurat, aproximativ dar
   * emitand); la cote amestecate se REFUZA, fiindca acolo perechea gresita nu mai e o aproximatie.
   */
  let numePeCota = new Map<number, string>();
  let fiaraFaraNume: number[] = [];

  if (effectiveVat > 0) {
    const taxList = await getMerchantTaxes(config);
    const nomenclator = !("error" in taxList) && taxList.length > 0 ? taxList : undefined;
    const configurat = nomenclator?.find(t => t.name === config.tax_name);
    // Un nume care nu e in cont n-are procent cunoscut, deci nu poate pretinde ca
    // se potriveste: -1 il trimite direct la cautarea dupa procent.
    const baza = { name: config.tax_name, percentage: configurat?.percentage ?? -1 };
    const r = numePeCote([effectiveVat, ...coteleLiniilor(order.items).cote], baza, nomenclator);
    numePeCota = r.nume;
    fiaraFaraNume = r.faraNume;
    taxName = numeCota(effectiveVat, baza, nomenclator);
  }

  const hasTax = effectiveVat > 0 && !!taxName;

  /*
   * ⚠ ACUM E O FUNCTIE DE COTA, nu un obiect. La o singura cota intoarce exact obiectul de pana
   * acum, bit cu bit — `numePeCota` are o singura intrare, si aceea e chiar `taxName`.
   */
  const campuriTva = (cota: number) => {
    if (!hasTax) return {};
    const nume = numePeCota.get(cota) ?? taxName;
    return nume ? { taxName: nume, taxPercentage: cota } : {};
  };
  const taxFields = campuriTva(effectiveVat);

  /*
   * Grupele de cota ale comenzii, si impartirea sumelor care n-au cota proprie nicaieri in baza:
   * transportul, reducerile, taxa de ramburs. Ele micsoreaza (sau maresc) baza FIECAREI grupe,
   * deci se impart proportional cu valoarea marfii — pusa intreaga pe o cota, o reducere scrie
   * TVA gresit, cu semn OPUS fata de eroarea de pe linii, si totalul pare in continuare corect.
   *
   * ⚠ CAND COTA E UNA SINGURA, `peGrupe` intoarce chiar suma intreaga, pe chiar cota documentului:
   * o singura linie, cu acelasi nume si acelasi cod ca pana acum. Drumul vechi ramane neatins.
   */
  const { grupe, amestecate, peGrupe, numeCuCota, codCuCota, cotaLiniei } = planulCotelor(
    order.items, hasTax ? effectiveVat : 0,
  );

  /*
   * ⚠ O COTA FARA NUME OPRESTE DOCUMENTUL, dar numai cand cotele chiar difera.
   *
   * Pe drumul cu o singura cota, un nume aproximativ e de ani de zile mai bun decat o factura
   * neemisa, si asa ramane — procentul trimis e oricum cel bun. Cu doua cote pe acelasi document,
   * acelasi nume ar pleca langa amandoua, adica documentul ar iesi cu o cota scrisa peste alta.
   *
   * ⚠ SI NOMENCLATORUL NECITIT AJUNGE TOT AICI: fara lista, singura pereche cunoscuta e cea
   * configurata, deci celelalte cote sunt in `fiaraFaraNume`. „Nu stiu" se opreste, nu ghiceste.
   */
  const faraNume = amestecate ? grupe.map(g => g.cota).filter(c => fiaraFaraNume.includes(c)) : [];
  if (faraNume.length > 0) {
    return { error: `Comanda are cote de TVA diferite (${grupe.map(g => `${g.cota}%`).join(", ")}), `
      + `dar contul tau SmartBill n-are nicio cota pe care sa o putem folosi pentru `
      + `${faraNume.map(c => `${c}%`).join(", ")}. Adauga cotele lipsa in SmartBill si incearca din nou.` };
  }

  const products: MerchantInvoiceProduct[] = items.map(item => {
    // Extraoptiunile primesc cod si pleaca ca SERVICIU: ca linie de marfa fara cod
    // ele sunt chiar randul care nu exista in gestiune si blocheaza emiterea.
    const { code, esteServiciu } = codSiNatura(item, skus);
    return {
      name: item.name,
      ...(code ? { code } : {}),
      ...(esteServiciu ? { isService: true } : {}),
      measuringUnitName: "buc",
      currency: "RON",
      quantity: item.quantity,
      price: pretDeDocument(item.price),
      isTaxIncluded: taxIncluded,
      ...campuriTva(cotaLiniei(item)),
    };
  });

  if (Number(order.shipping_cost) > 0) {
    for (const [cota, valoare] of peGrupe(Number(order.shipping_cost))) {
      products.push({
        name: numeCuCota("Transport", cota),
        code: codCuCota("transport", cota),
        measuringUnitName: "buc",
        currency: "RON",
        quantity: 1,
        price: valoare,
        isTaxIncluded: taxIncluded,
        isService: true,
        ...campuriTva(cota),
      });
    }
  }

  // Liniile de discount poarta aceleasi campuri de TVA ca produsele — altfel, la
  // platitorii de TVA cu preturi cu TVA inclus, SmartBill ar trata valoarea ca
  // neta (isTaxIncluded default false) si totalul facturii n-ar mai bate.
  if (Number(order.discount_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.discount_amount)))) {
      products.push({
        isDiscount: true,
        name: numeCuCota(`Discount${order.discount_code ? ` (${order.discount_code})` : ""}`, cota),
        measuringUnitName: "buc",
        currency: "RON",
        quantity: 1,
        price: 0,
        /*
         * ⚠ `numberOfItems` ramane „tot ce e deasupra mea", si creste cu fiecare linie pusa — exact
         * tiparul pe care fisierul asta il foloseste de la inceput pentru cele trei reduceri una
         * dupa alta. Suma nu atarna de el: `discountValue` e explicit, si cota la fel.
         */
        numberOfItems: products.length,
        discountType: 1,
        discountValue: -valoare,
        isTaxIncluded: taxIncluded,
        ...campuriTva(cota),
      });
    }
  }

  // Reducerea la plata online e scazuta din orders.total la plasarea comenzii —
  // fara linia asta factura ar iesi mai mare decat suma platita de client.
  if (Number(order.card_discount_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.card_discount_amount)))) {
      products.push({
        isDiscount: true,
        name: numeCuCota("Reducere plata online", cota),
        measuringUnitName: "buc",
        currency: "RON",
        quantity: 1,
        price: 0,
        /* Vezi nota de la prima reducere: „tot ce e deasupra mea". */
        numberOfItems: products.length,
        discountType: 1,
        discountValue: -valoare,
        isTaxIncluded: taxIncluded,
        ...campuriTva(cota),
      });
    }
  }
  // Reducerea la plata ramburs — aceeasi logica, linie de discount separata.
  if (Number(order.cod_discount_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.cod_discount_amount)))) {
      products.push({
        isDiscount: true,
        name: numeCuCota("Reducere plata ramburs", cota),
        measuringUnitName: "buc",
        currency: "RON",
        quantity: 1,
        price: 0,
        /* Vezi nota de la prima reducere: „tot ce e deasupra mea". */
        numberOfItems: products.length,
        discountType: 1,
        discountValue: -valoare,
        isTaxIncluded: taxIncluded,
        ...campuriTva(cota),
      });
    }
  }
  // Taxa de ramburs e ADUNATA in orders.total, deci pe factura e o linie de
  // serviciu obisnuita, cu pret pozitiv — nu un discount. Trecuta ca discount cu
  // valoare negativa, ar fi aparut pe factura drept reducere de suma negativa.
  if (Number(order.cod_fee_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.cod_fee_amount)))) {
      products.push({
        name: numeCuCota("Taxa plata ramburs", cota),
        // `code` si `isService` copiaza linia de Transport de mai sus, si nu din
        // simetrie: pe conturile SmartBill cu gestiune si „Foloseste cod produs"
        // activ, un rand de MARFA fara cod produs nu exista in gestiune si emiterea
        // esueaza. Pe calea automata esecul e mut (`maybeAutoGenerateInvoice`
        // intoarce false), deci comenzile cu taxa ar fi ramas tacut nefacturate.
        code: codCuCota("taxa-ramburs", cota),
        measuringUnitName: "buc",
        currency: "RON",
        quantity: 1,
        price: valoare,
        isTaxIncluded: taxIncluded,
        isService: true,
        ...campuriTva(cota),
      });
    }
  }

  /*
   * Suma liniilor trebuie sa dea chiar `orders.total`.
   *
   * Nimeni nu punea intrebarea asta, iar `paymentAtIssue` trimite totalul comenzii
   * ca INCASARE: pe o comanda stricata, factura pleca cu o suma si incasarea cu
   * alta. Rotunjirea de pe document se ABSOARBE printr-o linie de ajustare; ce nu
   * se poate explica prin rotunjire opreste emiterea.
   */
  const rec = reconciliazaComanda(liniiSmartbill(products), order, regim);
  if (rec.fel === "refuz") {
    return { error: mesajRefuz(rec, order.order_number ?? "", order.payment_status === "paid") };
  }
  if (rec.fel === "ajustare") {
    /*
     * ⚠ AJUSTAREA NU SE IMPARTE PE GRUPE, si asta e o hotarare, nu o scapare. Ea e de ordinul
     * banilor — chiar asta o face o ajustare de rotunjire si nu altceva — iar impartita ar fi dat
     * doua linii de cate un ban, cu nume diferite, pe o factura pe care comerciantul o citeste.
     * Pusa intreaga pe cota documentului (adica pe cota DOMINANTA a comenzii, vezi `invoiceVat` si
     * `cotaDominanta`), eroarea de TVA pe care o introduce e sub o miime de leu.
     */
    products.push(rec.delta < 0 ? {
      // In MINUS, ajustarea merge pe acelasi tipar ca toate celelalte scaderi din
      // fisierul asta: `isDiscount` + `discountValue`. Un rand de marfa cu pret
      // negativ ar fi fost singurul din tot payload-ul, adica exact calea despre
      // care nimeni nu stie daca SmartBill o accepta — si e calea pe care cade
      // aproape orice comanda cu pachete.
      isDiscount: true,
      name: "Ajustare rotunjire",
      measuringUnitName: "buc",
      currency: "RON",
      quantity: 1,
      price: 0,
      numberOfItems: products.length,
      discountType: 1,
      discountValue: rec.delta,
      isTaxIncluded: taxIncluded,
      ...taxFields,
    } : {
      name: "Ajustare rotunjire",
      // Cod si `isService`, ca Transportul: pe conturile cu „Foloseste cod produs"
      // activ, un rand de marfa fara cod nu exista in gestiune si emiterea esueaza.
      code: "ajustare",
      measuringUnitName: "buc",
      currency: "RON",
      quantity: 1,
      price: rec.delta,
      isTaxIncluded: taxIncluded,
      isService: true,
      ...taxFields,
    });
  }

  return products;
}

type InvoiceableOrder = {
  // Campurile de care depinde garda de reconciliere: declarate, nu presupuse din
  // faptul ca toti apelantii de azi citesc comanda cu `select("*")`.
  total: unknown;
  vat_amount?: unknown;
  payment_status?: string | null;
  order_number: string | number;
  customer_name: string;
  customer_email: string | null;
  customer_phone?: string | null;
  payment_method?: string | null;
  shipping_address: unknown;
  items: unknown;
  shipping_cost: unknown;
  discount_amount: unknown;
  discount_code: string | null;
  card_discount_amount?: unknown;
  cod_discount_amount?: unknown;
  cod_fee_amount?: unknown;
  vat_rate: unknown;
};

async function buildInvoiceParams(
  sursa: SursaCoduri,
  config: SmartbillConfig,
  order: InvoiceableOrder,
  seriesName: string,
  pricesIncludeVat: boolean,
  vatEnabled: boolean,
  storeVatRate: number,
  /** Ce document desfiintat inlocuieste acesta. Vezi `billing/refacturare.ts`. */
  slot: SlotFacturare,
  extraParams?: Partial<MerchantInvoiceParams>
): Promise<MerchantInvoiceParams | { error: string }> {
  /*
   * ═══ COTELE AMESTECATE SE FACTUREAZA — 09.09.2026 ═══
   *
   * Aici statea o poarta care oprea documentul cand liniile aveau cote diferite, si a fost buna
   * exact cat a durat: cat timp casa punea O SINGURA cota pe toate liniile, un document cu
   * jumatate din linii la cota gresita era mai rau decat unul neemis.
   *
   * ⚠ CE S-A SCHIMBAT: fiecare linie isi poarta acum cota ei (`cotaDeFacturare`), iar sumele care
   * n-au cota proprie in baza — transport, reduceri, taxa de ramburs — se impart intre grupele de
   * cota, proportional (`planulCotelor`). Nu mai exista „cota documentului" pusa peste tot.
   *
   * ⚠ POARTA N-A DISPARUT, S-A MUTAT SI S-A INGUSTAT. Ce opreste azi documentul e o cota pentru
   * care contul comerciantului n-are nume in nomenclator — vezi `numePeCote` si refuzul din
   * constructorul de linii. Acolo greseala ar fi tot o cota scrisa peste alta.
   */

  const address = order.shipping_address as ShippingAddress | null;
  const products = await buildInvoiceProducts(sursa, config, order, pricesIncludeVat, vatEnabled, storeVatRate);
  if ("error" in products) return products;
  const parte = invoiceParty(order, address);
  /* Ziua din Romania, nu cea UTC: vezi `ziua-facturii.ts`. */
  const today = ziuaCalendaristica();

  // Scadenta optionala (zile de la emitere); fara ea SmartBill pune data emiterii.
  const dueDays = Math.floor(Number(config.due_days) || 0);
  const dueDate = dueDays > 0
    ? ziuaPlus(today, dueDays)
    : undefined;

  const payLabel = PAYMENT_METHOD_DEFAULT_LABELS[order.payment_method as PaymentMethodType]
    ?? (order.payment_method || "");

  return {
    companyVatCode: config.company_vat_code,
    client: {
      name: parte.name,
      // La firma, codul fiscal real (cu „RO" doar daca e platitor de TVA).
      // La persoana fizica raman conditiile ANAF/e-Factura: CNP valid sau sir de
      // 0 — nu colectam CNP la checkout, iar modulul oficial trimite acelasi
      // fallback. Adresa si localitatea sunt obligatorii, "-" e acceptat.
      vatCode: parte.vatCode ?? "0000000000000",
      ...(parte.regCom ? { regCom: parte.regCom } : {}),
      // Tara vine din aceeasi sursa ca restul adresei: la firma, sediul fiscal
      // (romanesc, din registrul ANAF); la persoana fizica, adresa de livrare.
      country: countryNameFor(parte.country),
      address: parte.address || "-",
      city: parte.city || "-",
      county: parte.county ?? undefined,
      email: order.customer_email ?? undefined,
      phone: order.customer_phone ?? undefined,
      isTaxPayer: parte.vatPayer,
      saveToDb: false,
    },
    seriesName,
    currency: "RON",
    issueDate: today,
    ...(dueDate ? { dueDate } : {}),
    // Leaga documentul de comanda: mentions apare pe factura, observations doar
    // in rapoartele SmartBill. La reemiterea dupa storno, mentiunea e si singura
    // urma pe hartie a documentului desfiintat: randul comenzii pastreaza doar
    // documentul viu.
    mentions: mentiuneRefacturare(`Comanda #${order.order_number}${payLabel ? ` - plata: ${payLabel}` : ""}`, slot),
    observations: mentiuneRefacturare(`Comanda #${order.order_number}`, slot),
    products,
    isDraft: false,
    // Email is sent as a separate, non-blocking step after creation (see
    // trySendDocEmail), so a missing SmartBill email server can't fail invoicing.
    sendEmail: false,
    ...extraParams,
  };
}

// Incasare la emitere: factura iese direct incasata cand comanda a fost platita
// online cu cardul (opt-in per merchant). Tipul "Card online" e cel folosit de
// modulul WooCommerce oficial. Nu se aplica proformelor.
function paymentAtIssue(
  config: SmartbillConfig,
  order: { payment_method?: string | null; payment_status: string | null | undefined; total?: unknown }
): Pick<MerchantInvoiceParams, "payment"> | Record<string, never> {
  if (!config.mark_paid_online) return {};
  // „Au intrat banii?" e regula COMUNA celor trei case (`billing/incasare.ts`).
  // Aici era scrisa corect; la Oblio, gresit — metoda de plata raspundea in locul
  // starii platii si rambursul neplatit iesea incasat.
  if (!baniiAuIntrat(order)) return {};
  // Restul e specific SmartBill si NU e aceeasi intrebare: tipul trimis e „Card
  // online", deci se limiteaza la platile cu cardul, si ramane opt-in per magazin.
  if (!isCardPaymentMethod(order.payment_method)) return {};
  const value = Number(order.total);
  if (!Number.isFinite(value) || value <= 0) return {};
  return { payment: { value, type: "Card online", isCash: false } };
}

/**
 * Stornul se sterge odata cu factura pe care o desfiintase.
 *
 * Altfel a doua stornare ar fi blocata de propria ei garda („deja stornata"), iar
 * ecranul ar arata factura NOUA drept stornata prin nota de credit a celei vechi.
 * Randul comenzii tine documentul VIU, nu arhiva; perechea desfiintata pleaca in
 * mentiunile facturii noi, in jurnal, si ramane in contul SmartBill.
 */
const campuriStornoGolite = {
  smartbill_storno_number: null,
  smartbill_storno_series: null,
} as const;

// ─── Emiterea sub registrul de operatii externe ──────────────────────────────

/**
 * A REFUZAT SmartBill, sau doar n-a raspuns?
 *
 * SmartBill e singura casa FARA cheie de idempotenta pe `/invoice` (Oblio are
 * `idempotencyKey`, fGO are `IdExtern` -> 409). Deci aici a doua apasare chiar
 * emite al doilea document fiscal, si clasificarea asta e tot ce sta intre noi si
 * o creditare dubla la ANAF. De aceea e derivata din wrapper, nu din cap.
 *
 * `createMerchantInvoice` (src/lib/smartbill.ts:286-322) are exact patru iesiri de
 * eroare, si doar UNA dovedeste ca SmartBill a refuzat:
 *
 *   1. `"Eroare de retea la crearea facturii."` — `catch` pe tot blocul, deci
 *      prinde si `fetch` picat, si `res.json()` pe un raspuns care nu e JSON (un
 *      502 cu pagina HTML arata exact asa). Documentul poate exista. NECUNOSCUT.
 *   2. `"Eroare SmartBill (<status>)"` — se compune DOAR cand nu exista nici
 *      `errorText`, nici `message`. Adica un raspuns fara explicatie de la ei:
 *      n-avem ce dovedi. NECUNOSCUT.
 *   3. `"SmartBill nu a returnat numarul documentului."` — 200 fara numar.
 *      Comentariul lor de la linia 318 arata ca nici ei nu stiu ce inseamna.
 *      NECUNOSCUT.
 *   4. orice alt text = `errorText` sau `message` VENIT DE LA EI, deci cererea a
 *      ajuns, a fost inteleasa si respinsa. Nimic nu s-a creat. ESUAT, iar
 *      reincercarea dupa corectarea datelor e libera.
 *
 * Cazul „a returnat numar dar cu avertisment" nu ajunge aici deloc: wrapperul il
 * trateaza ca SUCCES (linia 306), tocmai ca sa nu arunce un document real.
 */
function verdictSmartbill(...siruriNesigure: string[]): (e: unknown) => Verdict {
  return (e) => {
    const m = e instanceof Error ? e.message : String(e);
    if (siruriNesigure.includes(m)) return "necunoscut";
    // Statusul fara explicatie de la ei: n-avem ce dovedi.
    if (/^Eroare SmartBill \(\d+\)$/.test(m)) return "necunoscut";
    return "esuat";
  };
}

const verdictEmitereSmartbill = verdictSmartbill(
  "Eroare de retea la crearea facturii.",
  "SmartBill nu a returnat numarul documentului.",
);

/**
 * Storno-ul are propriul sir de retea (`src/lib/smartbill.ts:413`) si propriul
 * pericol: o nota de credit dubla nu e „bani pierduti", e creditare dubla in
 * contabilitate si in SPV. Iar `/invoice/reverse` NU primeste nicio cheie de
 * idempotenta, deci registrul e singurul strat.
 */
const verdictStornoSmartbill = verdictSmartbill("Eroare de retea la stornarea facturii.");

/** Proforma are propriul sir de retea (src/lib/smartbill.ts:374). */
const verdictProformaSmartbill = verdictSmartbill(
  "Eroare de retea la crearea proformei.",
  "SmartBill nu a returnat numarul documentului.",
);

/**
 * `createMerchantInvoice`, dar sub registru.
 *
 * Intoarce EXACT aceeasi forma ca apelul pe care il inlocuieste, ca tot ce urmeaza
 * dupa el la apelanti sa ramana neatins — inclusiv scrierea coloanelor, jurnalul
 * de refacturare si emailul. Pe drumul fericit purtarea e bit-identica: o singura
 * rezervare in plus inainte si o incheiere dupa.
 *
 * Cheia foloseste `orderId`, nu `order_number`: e garantat unic si nenul. Slotul
 * intra prin `cheieDocument`, deci o reemitere legitima dupa storno primeste alta
 * cheie si NU e blocata de documentul desfiintat.
 */
async function emiteFacturaSubRegistru(
  businessId: string,
  orderId: string,
  slot: SlotFacturare,
  config: SmartbillConfig,
  params: MerchantInvoiceParams,
): Promise<DocumentCreat | { error: string }> {
  const r = await cuRegistru(
    createAdminClient(),
    {
      businessId,
      orderId,
      fel: "factura",
      furnizor: "smartbill",
      cheie: cheieOperatie("factura", "smartbill", cheieDocument(orderId, slot)),
    },
    async () => {
      const rezultat = await createMerchantInvoice(config, params);
      if (!("error" in rezultat)) await spuneDacaLipsesteAdresa(businessId, orderId, "factura", rezultat);
      // `createMerchantInvoice` nu arunca, intoarce `{error}`. Registrul lucreaza
      // cu exceptii, deci convertim aici — si tot aici se pastreaza textul exact
      // pe care il citeste `verdictEmitereSmartbill`.
      if ("error" in rezultat) throw new Error(rezultat.error);
      return {
        referinta: rezultat.number,
        /*
         * ⚠ `url` din registru e adresa PUBLICA (`documentViewUrl`), nu cea de editare. Registrul
         * e si sursa de rehidratare cand scrierea locala s-a pierdut, deci ce intra aici ajunge
         * pe comanda, si de acolo la marketplace, adus cu `fetch` fara acreditari.
         */
        /* `data`: ziua scrisa pe document; SAGA o ia de aici, nu din clipa randului. */
        detalii: { serie: rezultat.series, url: rezultat.documentViewUrl ?? null, data: params.issueDate ?? null },
        valoare: rezultat,
      };
    },
    verdictEmitereSmartbill,
  );

  switch (r.fel) {
    case "facut":
      return r.valoare;
    case "deja": {
      // Documentul exista deja de la o incercare anterioara care si-a pierdut
      // scrierea locala. NU se mai cheama SmartBill: se reface legatura din ce a
      // retinut registrul. Exact „reluarea RECUPEREAZA legatura in loc s-o refaca".
      const d = (r.detalii ?? {}) as { serie?: string; url?: string | null };
      return {
        number: r.referinta ?? "",
        series: d.serie ?? "",
        ...(d.url ? { documentViewUrl: d.url } : {}),
      };
    }
    case "blocat":
      return { error: r.mesaj };
    case "eroare":
      return { error: r.mesaj };
  }
}

/**
 * Adresa care se scrie pe comanda: numai cea PUBLICA.
 *
 * ═══ ⚠⚠ DE CE NU SE CADE PE `documentUrl` ═══
 *
 * Ar fi tentant, fiindca o coloana plina pare mai buna decat una goala. Nu e. Coloana asta
 * hraneste `facturaComenzii`, iar urcarea facturii la eMAG si Trendyol aduce documentul cu
 * `fetch(f.url)` FARA nicio acreditare. `documentUrl` cere autentificare, deci ar aduce pagina de
 * login, iar `uploadToR2(..., "application/pdf")` ar urca acel HTML la marketplace drept document
 * fiscal. Comerciantul ar afla cand i-l cere cineva.
 *
 * Gol e o lipsa vizibila; plin cu adresa gresita e o factura falsa care arata ca merge.
 *
 * ⚠ Si lipsa nu se ingroapa: cand SmartBill chiar a creat documentul dar n-a dat adresa
 * publica, se scrie un avertisment. Asa prima factura emisa dupa trecerea pe `/invoice/v2` spune
 * singura daca adresa vine sau nu, in loc sa ramanem cu presupunerea.
 */
function adresaPublica(d: DocumentCreat): string | null {
  return d.documentViewUrl ?? null;
}

/**
 * Documentul s-a creat, dar n-a venit adresa publica.
 *
 * ⚠ NU e o eroare si nu opreste nimic: factura exista, are numar, si comanda merge mai departe.
 * E o masuratoare. Pana la 16.09.2026 am emis prin `POST /invoice`, care nu intorcea nicio adresa
 * (masurat: NULL la toate cele 181 de emiteri din registru). Trecerea pe `/invoice/v2` ar trebui
 * s-o aduca; randul asta face ca PRIMA factura emisa de acum sa spuna singura daca vine, in loc sa
 * ramanem cu presupunerea si cu o coloana goala pe care n-o mai verifica nimeni.
 */
async function spuneDacaLipsesteAdresa(
  businessId: string,
  orderId: string,
  fel: "factura" | "proforma",
  d: DocumentCreat,
): Promise<void> {
  if (d.documentViewUrl) return;
  await logError({
    action: "smartbill.faraAdresaPublica",
    message:
      `SmartBill a creat ${fel} ${d.series}${d.number} fara \`documentViewUrl\`. Documentul e bun, `
      + "dar comanda ramane fara adresa publica: butonul SmartBill nu apare, iar factura nu se poate "
      + "urca la eMAG sau Trendyol. Daca se repeta, raspunsul lor chiar nu poarta adresa.",
    details: { orderId, fel, serie: d.series, numar: d.number, areAdresaDeEditare: !!d.documentUrl },
    businessId,
    severity: "warning",
  });
}

/** Urma locala a perechii desfiintate, cand emiterea a fost o reemitere. */
async function jurnalRefacturare(
  businessId: string,
  orderId: string,
  orderNumber: string | number,
  slot: SlotFacturare,
  emis: { series: string; number: string },
): Promise<void> {
  if (!slot.poateEmite || !slot.inlocuieste) return;
  await logError({
    action: "smartbill.refacturareDupaStorno",
    message: `Comanda #${orderNumber}: factura ${emis.series}${emis.number} inlocuieste ${slot.inlocuieste.factura ?? "?"}, stornata prin ${slot.inlocuieste.storno}`,
    details: { orderId, ...slot.inlocuieste, facturaNoua: `${emis.series}${emis.number}` },
    businessId,
    severity: "info",
  });
}

/**
 * ⚠ `null` cand setarile nu s-au putut citi: TVA-ul NECITIT nu e „fara TVA” (cazut pe `vat_enabled:
 * false`, liniile ar fi plecat cu 0%, iar reconcilierea pe brut tot ar fi trecut). Apelantii opresc.
 */
async function getStoreVatSettings(businessId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("store_settings")
    .select("prices_include_vat, vat_enabled, vat_rate")
    .eq("business_id", businessId)
    .single();
  if (error || !data) return null;
  return {
    pricesIncludeVat: data?.prices_include_vat ?? false,
    vatEnabled: data?.vat_enabled ?? false,
    vatRate: Number(data?.vat_rate ?? 0),
  };
}

// Best-effort document email. SmartBill sends the PDF using the merchant's OWN
// email server; if that's not configured it fails — but the document is already
// created, so we never block on it. Returns a warning string the UI can surface.
async function trySendDocEmail(
  config: SmartbillConfig,
  customerEmail: string | null,
  type: "invoice" | "estimate",
  seriesName: string,
  number: string,
): Promise<string | null> {
  if (!config.send_email || !customerEmail) return null;
  const label = type === "invoice" ? "Factura" : "Proforma";
  try {
    const res = await sendMerchantDocumentEmail(config, {
      companyVatCode: config.company_vat_code,
      type, seriesName, number, to: customerEmail,
    });
    if ("error" in res) {
      return `${label} a fost generata, dar emailul catre client nu a putut fi trimis: ${res.error}. Configureaza serverul de email in SmartBill sau opreste trimiterea pe email din integrare.`;
    }
    return null;
  } catch {
    return `${label} a fost generata, dar emailul catre client nu a putut fi trimis.`;
  }
}

// ─── Public actions ────────────────────────────────────────────────────────

/**
 * Configul venit din FORMULAR, cu tokenul mascat rezolvat pe server.
 *
 * ⚠ EXISTA CA PROBA SA NU MAI CEARA O SALVARE INAINTE. Vezi nota din
 * `testSmartbillConnection`.
 *
 * ⚠ NU cere `enabled`, spre deosebire de `getConfigForBiz`. Acolo e corect: acela
 * alimenteaza emiterea de facturi, si o integrare stinsa nu are ce emite. Aici e pe dos:
 * omul testeaza tocmai ca sa afle daca poate porni integrarea, deci un `enabled` cerut ar
 * face butonul de verificare inutil exact la prima configurare.
 *
 * Proprietatea magazinului se dovedeste inauntrul lui `secretDinConfig`, cu clientul
 * utilizatorului, inainte de orice citire cu service role.
 */
async function configDinFormular(
  businessId: string,
  config: SmartbillConfig,
): Promise<SmartbillConfig | { error: string }> {
  const token = await secretDinConfig(businessId, "smartbill_config", "token", config.token);
  if (!token || !config.email?.trim() || !config.company_vat_code?.trim()) {
    return { error: "Completeaza email-ul, tokenul si CUI-ul inainte de a testa." };
  }
  return { ...config, token };
}

/**
 * Proba de conexiune SmartBill.
 *
 * ═══ ⚠ NU MAI CERE O SALVARE INAINTE (14.09.2026) ═══
 *
 * Pana azi functia citea configul DIN BAZA, deci formularul era silit sa salveze intai
 * („Save first so the server action can read the config"). Asta facea proba DISTRUCTIVA:
 * `pastreazaSecretele` pastreaza doar campurile venite GOALE, deci un token tastat gresit
 * il suprascria pe cel care mergea. Omul apasa „Testeaza" ca sa afle daca e bun, si cu
 * asta il pierdea pe cel bun, iar facturarea se oprea.
 *
 * ⚠ MASURAT pe 14.09.2026: 7 magazine au token SmartBill, toate 7 cu integrarea pornita.
 * E mai mult decat la Woot (3), unde am gasit intai acelasi defect.
 *
 * ⚠ SI NU ERA O CIUDATENIE A LUI WOOT. Proba `proba-conexiune-nu-scrie.test.ts` se uita la
 * TOATE panourile de integrare tocmai fiindca regula e despre tipar; ea a gasit SmartBill,
 * pe care niciunul din cele doua audituri nu-l numeste.
 */
export async function testSmartbillConnection(
  businessId: string,
  dinFormular?: SmartbillConfig,
): Promise<{ series: { name: string; type: string; nextNumber?: string }[]; taxes: string[] } | { error: string }> {
  const config = dinFormular
    ? await configDinFormular(businessId, dinFormular)
    : await getConfigForBiz(citire("integrari.administreaza"), businessId);
  if ("error" in config) return config;

  const [seriesResult, taxResult] = await Promise.all([
    getMerchantSeries(config),
    getMerchantTaxes(config),
  ]);

  if ("error" in seriesResult) return seriesResult;

  return {
    series: seriesResult,
    taxes: "error" in taxResult ? [] : taxResult.map(t => `${t.name} (${t.percentage}%)`),
  };
}

// Fetch the VAT rates defined in the merchant's SmartBill account, so the config
// UI can offer them as a dropdown (the taxName sent to SmartBill must match one of
// these names exactly). Works while still configuring (no `enabled` gate).
export async function getSmartbillTaxes(
  businessId: string
): Promise<{ taxes: { name: string; percentage: number }[] } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.vede");
  if (!biz) return { error: "Acces interzis" };

  // Tokenul se citeste cu service role (vezi `getConfigForBiz`): clientul
  // utilizatorului primeste `enc.v1.…`, iar nomenclatorul de cote s-ar fi intors
  // gol cu „credentiale invalide". Proprietarul e verificat mai sus.
  const admin = createAdminClient();
  const { data: settings } = await admin
    .from("store_settings").select("smartbill_config").eq("business_id", businessId).single();
  const config = settings?.smartbill_config as SmartbillConfig | null;
  if (!config?.email || !config.token || !config.company_vat_code) {
    return { error: "Completeaza email, token si CUI, apoi salveaza." };
  }

  const res = await getMerchantTaxes(config);
  if ("error" in res) return res;
  return { taxes: res };
}

export async function generateOrderInvoice(
  businessId: string,
  orderId: string
): Promise<{ number: string; series: string; emailWarning?: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const config = await getConfigForBiz("comenzi.facturi", businessId);
  if ("error" in config) return config;

  const { data: order } = await supabase
    .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
  if (!order) return { error: "Comanda nu a fost gasita." };
  /* ⚠ easySales: comanda stampilata „procesata in easySales" isi primeste factura ACOLO; a doua,
     emisa aici, ar fi doua documente fiscale pentru aceeasi vanzare. */
  if (procesataInEasySales((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_EASYSALES };
  if (procesataInBaseLinker((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_BASELINKER };

  /*
   * ⚠ Poarta cotelor amestecate a fost RIDICATA pe 09.09.2026: liniile isi poarta cotele lor.
   * Vezi `planulCotelor` si nota din constructorul de linii. Ce mai poate opri documentul e o
   * cota fara nume in contul de facturare, si acolo se opreste — nu aici.
   */

  // Slotul e ocupat doar cat timp exista o factura FARA storno. Dupa storno,
  // factura e desfiintata fiscal si comanda e din nou facturabila. Vezi
  // `billing/refacturare.ts` pentru cele 7 comenzi blocate definitiv din productie.
  const slot = slotFacturare({
    casa: "SmartBill",
    factura: order.smartbill_invoice_number,
    storno: order.smartbill_storno_number,
  });
  if (!slot.poateEmite) return { error: slot.mesaj };
  /* SAGA: refacturarea dupa storno asteapta pana pleaca in contabilitate si stornarea facturii
     inlocuite (`sagaPermiteReemiterea`); altfel acolo ar ramane factura veche, neanulata. */
  if (slot.inlocuieste) {
    const saga = await sagaPermiteReemiterea(createAdminClient(), businessId, orderId);
    if (!saga.ok) return { error: saga.mesaj };
  }

  const tva = await getStoreVatSettings(businessId);
  if (!tva) return { error: "Setările de TVA ale magazinului nu s-au putut citi. Încearcă din nou." };
  const { pricesIncludeVat, vatEnabled, vatRate } = tva;
  const params = await buildInvoiceParams(
    { supabase, businessId }, config, order, config.series_name, pricesIncludeVat, vatEnabled, vatRate,
    slot, paymentAtIssue(config, order),
  );
  // Comanda care nu se reconciliaza NU se factureaza: mesajul spune numerele si
  // pasul urmator, si ajunge in interfata.
  if ("error" in params) return params;
  const result = await emiteFacturaSubRegistru(businessId, orderId, slot, config, params);
  if ("error" in result) return result;

  {
    const { data: randuri, error: eScriere } = await supabase.from("orders").update({
      smartbill_invoice_number: result.number,
      smartbill_invoice_series: result.series,
      smartbill_invoice_url: adresaPublica(result),
      ...campuriStornoGolite,
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    await verificaLegaturaDocumentului({
      actiune: "smartbill.factura", document: `${result.series}${result.number}`,
      orderId, businessId, eroare: eScriere, randuri,
    });
  }

  await jurnalRefacturare(businessId, orderId, order.order_number, slot, result);
  const emailWarning = await trySendDocEmail(config, order.customer_email, "invoice", result.series, result.number);
  return { number: result.number, series: result.series, ...(emailWarning ? { emailWarning } : {}) };
}

export async function generateOrderEstimate(
  businessId: string,
  orderId: string
): Promise<{ number: string; series: string; emailWarning?: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const config = await getConfigForBiz("comenzi.facturi", businessId);
  if ("error" in config) return config;
  if (!config.estimate_series_name?.trim()) {
    return { error: "Seria pentru proforma nu este configurata. Adaug-o in setarile SmartBill." };
  }

  const { data: order } = await supabase
    .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
  if (!order) return { error: "Comanda nu a fost gasita." };
  if (order.smartbill_estimate_number) return { error: "Proforma a fost deja generata pentru aceasta comanda." };

  const tva = await getStoreVatSettings(businessId);
  if (!tva) return { error: "Setările de TVA ale magazinului nu s-au putut citi. Încearcă din nou." };
  const { pricesIncludeVat, vatEnabled, vatRate } = tva;
  // Proforma nu se storneaza, deci nu inlocuieste vreun document desfiintat.
  const params = await buildInvoiceParams({ supabase, businessId }, config, order, config.estimate_series_name, pricesIncludeVat, vatEnabled, vatRate, { poateEmite: true });
  if ("error" in params) return params;
  /*
   * Proforma NU e document fiscal, deci un duplicat nu ajunge la ANAF — dar lasa un
   * orfan in contul SmartBill, iar `convertEstimateToInvoice` nu-l mai gaseste:
   * randul comenzii nu-i stie numarul. Cheia n-are slot, fiindca proforma nu se
   * storneaza (vezi comentariul de mai sus).
   */
  const r = await cuRegistru(
    createAdminClient(),
    { businessId, orderId, fel: "proforma", furnizor: "smartbill", cheie: cheieOperatie("proforma", "smartbill", orderId) },
    async () => {
      const rezultat = await createMerchantEstimate(config, params);
      if (!("error" in rezultat)) await spuneDacaLipsesteAdresa(businessId, orderId, "proforma", rezultat);
      if ("error" in rezultat) throw new Error(rezultat.error);
      return {
        referinta: rezultat.number,
        /*
         * ⚠ `url` din registru e adresa PUBLICA (`documentViewUrl`), nu cea de editare. Registrul
         * e si sursa de rehidratare cand scrierea locala s-a pierdut, deci ce intra aici ajunge
         * pe comanda, si de acolo la marketplace, adus cu `fetch` fara acreditari.
         */
        detalii: { serie: rezultat.series, url: rezultat.documentViewUrl ?? null },
        valoare: rezultat,
      };
    },
    verdictProformaSmartbill,
  );

  if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };
  const dP = r.fel === "deja" ? (r.detalii as { serie?: string; url?: string | null } | null) : null;
  const result = r.fel === "facut"
    ? r.valoare
    : { number: r.referinta ?? "", series: dP?.serie ?? "", documentViewUrl: dP?.url ?? undefined };

  {
    const { data: randuri, error: eScriere } = await supabase.from("orders").update({
      smartbill_estimate_number: result.number,
      smartbill_estimate_series: result.series,
      smartbill_estimate_url: adresaPublica(result),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    /*
     * Aici consecinta e scrisa chiar in fisier, mai sus: proforma emisa ramane
     * ORFANA in contul SmartBill, iar `convertEstimateToInvoice` n-o mai gaseste,
     * fiindca randul comenzii nu-i stie numarul.
     */
    await verificaLegaturaDocumentului({
      actiune: "smartbill.proforma", document: `${result.series}${result.number}`,
      orderId, businessId, eroare: eScriere, randuri,
    });
  }

  const emailWarning = await trySendDocEmail(config, order.customer_email, "estimate", result.series, result.number);
  return { number: result.number, series: result.series, ...(emailWarning ? { emailWarning } : {}) };
}

export async function convertEstimateToInvoice(
  businessId: string,
  orderId: string
): Promise<{ number: string; series: string; emailWarning?: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const config = await getConfigForBiz("comenzi.facturi", businessId);
  if ("error" in config) return config;

  const { data: order } = await supabase
    .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
  if (!order) return { error: "Comanda nu a fost gasita." };
  /* ⚠ easySales: comanda stampilata „procesata in easySales" isi primeste factura ACOLO; a doua,
     emisa aici, ar fi doua documente fiscale pentru aceeasi vanzare. */
  if (procesataInEasySales((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_EASYSALES };
  if (procesataInBaseLinker((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_BASELINKER };
  if (!order.smartbill_estimate_number || !order.smartbill_estimate_series) {
    return { error: "Nu exista proforma pentru aceasta comanda." };
  }
  // Aceeasi regula ca la emiterea directa: stornata inseamna slot liber.
  const slot = slotFacturare({
    casa: "SmartBill",
    factura: order.smartbill_invoice_number,
    storno: order.smartbill_storno_number,
  });
  if (!slot.poateEmite) return { error: slot.mesaj };
  /* SAGA: refacturarea dupa storno asteapta pana pleaca in contabilitate si stornarea facturii
     inlocuite (`sagaPermiteReemiterea`); altfel acolo ar ramane factura veche, neanulata. */
  if (slot.inlocuieste) {
    const saga = await sagaPermiteReemiterea(createAdminClient(), businessId, orderId);
    if (!saga.ok) return { error: saga.mesaj };
  }

  const estimateRef = {
    seriesName: order.smartbill_estimate_series as string,
    number: order.smartbill_estimate_number as string,
  };

  // Proforma poate fi facturata si manual, din SmartBill Cloud — daca s-a
  // intamplat, adoptam factura existenta in loc sa emitem una dubla.
  const status = await getEstimateInvoices(config, {
    cif: config.company_vat_code,
    seriesName: estimateRef.seriesName,
    number: estimateRef.number,
  });
  if (!("error" in status) && status.invoiced) {
    // Dupa un storno, SmartBill raporteaza in continuare proforma ca facturata — cu
    // chiar factura desfiintata. Adoptata orbeste, ea ar reinvia numarul mort pe
    // rand si comanda ar ramane blocata a doua oara. Se adopta doar un document
    // DIFERIT de cel inlocuit, adica unul pe care l-a emis intre timp comerciantul.
    const inlocuita = slot.inlocuieste?.factura ?? null;
    const existing = status.invoices.find((i) => i.number !== inlocuita);
    if (!existing) {
      return inlocuita
        ? { error: `Proforma e legata in SmartBill de factura ${inlocuita}, cea pe care ai stornat-o. Emite factura direct din comanda (butonul Factura), nu din proforma.` }
        : { error: "Proforma a fost deja facturata in SmartBill (factura e inca ciorna). Finalizeaz-o din contul SmartBill." };
    }
    const { data: randuriAdoptare, error: eAdoptare } = await supabase.from("orders").update({
      smartbill_invoice_number: existing.number,
      smartbill_invoice_series: existing.series,
      // Linkul se GOLESTE, nu se pastreaza. Pana acum ramura asta era accesibila
      // doar cand nu exista factura, deci nici link; de cand e accesibila si dupa
      // un storno, `smartbill_invoice_url` tine adresa facturii DESFIINTATE —
      // ecranul ar scrie numarul cel nou langa un buton care deschide stornoul.
      // `getEstimateInvoices` nu intoarce adresa, deci null e valoarea onesta.
      smartbill_invoice_url: null,
      ...campuriStornoGolite,
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    /*
     * ⚠ Ramura asta NU are cheie de registru: adopta o factura emisa de mana din
     * contul SmartBill. Deci nici a doua apasare nu repara singura legatura —
     * logul e tot ce ramane intre document si comanda.
     */
    await verificaLegaturaDocumentului({
      actiune: "smartbill.adoptareFactura", document: `${existing.series}${existing.number}`,
      orderId, businessId, eroare: eAdoptare, randuri: randuriAdoptare,
    });
    await jurnalRefacturare(businessId, orderId, order.order_number, slot, existing);
    return { number: existing.number, series: existing.series };
  }

  // La emiterea pe baza de proforma, exemplul oficial trimite DOAR referinta
  // proformei — clientul si produsele se preiau din ea; nu le retrimitem.
  const params: MerchantInvoiceParams = {
    companyVatCode: config.company_vat_code,
    seriesName: config.series_name,
    issueDate: ziuaCalendaristica(),
    isDraft: false,
    sendEmail: false,
    useEstimateDetails: true,
    estimate: estimateRef,
    // Doar la reemitere: pe drumul obisnuit mentiunile se preiau din proforma, si
    // n-are rost sa le suprascriem cu acelasi text.
    ...(slot.inlocuieste ? { mentions: mentiuneRefacturare(`Comanda #${order.order_number}`, slot) } : {}),
    ...paymentAtIssue(config, order),
  };

  // Aceeasi cheie ca la emiterea directa, si asta e intentionat: cele doua drumuri
  // produc ACELASI document fiscal pe aceeasi comanda. Daca unul e in curs, celalalt
  // trebuie sa se opreasca — altfel „Factura" si „Factureaza proforma" apasate
  // aproape simultan emit doua documente.
  const result = await emiteFacturaSubRegistru(businessId, orderId, slot, config, params);
  if ("error" in result) return result;

  {
    const { data: randuri, error: eScriere } = await supabase.from("orders").update({
      smartbill_invoice_number: result.number,
      smartbill_invoice_series: result.series,
      smartbill_invoice_url: adresaPublica(result),
      ...campuriStornoGolite,
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    await verificaLegaturaDocumentului({
      actiune: "smartbill.factura", document: `${result.series}${result.number}`,
      orderId, businessId, eroare: eScriere, randuri,
    });
  }

  await jurnalRefacturare(businessId, orderId, order.order_number, slot, result);
  const emailWarning = await trySendDocEmail(config, order.customer_email, "invoice", result.series, result.number);
  return { number: result.number, series: result.series, ...(emailWarning ? { emailWarning } : {}) };
}

export async function stornoOrderInvoice(
  businessId: string,
  orderId: string
): Promise<{ stornoNumber?: string; stornoSeries?: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const config = await getConfigForBiz("comenzi.facturi", businessId);
  if ("error" in config) return config;

  const { data: order } = await supabase
    .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
  if (!order) return { error: "Comanda nu a fost gasita." };
  if (!order.smartbill_invoice_number || !order.smartbill_invoice_series) {
    return { error: "Nu exista factura pentru aceasta comanda." };
  }
  if (order.smartbill_storno_number) return { error: "Factura a fost deja stornata." };

  // Stornare reala (POST /invoice/reverse) — nu anulare. Daca SmartBill nu
  // returneaza numarul stornoului (exemplul oficial il are gol), pastram
  // referinta facturii originale ca marcaj "stornata".
  //
  // Cheia leaga stornoul de FACTURA anulata, nu de comanda: dupa o reemitere
  // legitima, factura noua are alt numar, deci si stornoul ei alta cheie. Fara
  // asta, a doua stornare de pe aceeasi comanda ar fi blocata pe vecie de prima.
  /* Ziua stornarii, aceeasi pe document si pe randul de registru (SAGA o ia de acolo). */
  const ziuaStornarii = ziuaCalendaristica();
  const r = await cuRegistru(
    createAdminClient(),
    {
      businessId,
      orderId,
      fel: "storno",
      furnizor: "smartbill",
      cheie: cheieOperatie("storno", "smartbill",
        `${order.smartbill_invoice_series}-${order.smartbill_invoice_number}`),
    },
    async () => {
      const rezultat = await reverseMerchantInvoice(config, {
        cif: config.company_vat_code,
        seriesName: order.smartbill_invoice_series as string,
        number: order.smartbill_invoice_number as string,
        issueDate: ziuaStornarii,
      });
      if ("error" in rezultat) throw new Error(rezultat.error);
      return {
        // Cand SmartBill nu intoarce numarul notei de credit, referinta ramane
        // factura stornata — acelasi marcaj pe care il scrie si randul comenzii.
        referinta: rezultat.stornoNumber ?? String(order.smartbill_invoice_number),
        detalii: { serie: rezultat.stornoSeries ?? null, numar: rezultat.stornoNumber ?? null, data: ziuaStornarii },
        valoare: rezultat,
      };
    },
    verdictStornoSmartbill,
  );

  if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };

  const d = r.fel === "deja"
    ? (r.detalii as { serie?: string | null; numar?: string | null } | null)
    : null;
  const stornoNumber = r.fel === "facut" ? r.valoare.stornoNumber : (d?.numar ?? undefined);
  const stornoSeries = r.fel === "facut" ? r.valoare.stornoSeries : (d?.serie ?? undefined);

  /*
   * ⚠⚠ REZERVA SCRIE NUMARUL FACTURII STORNATE, SI ASTA TREBUIE SA SE VADA (16.09.2026).
   *
   * Fara niciun numar, comanda n-ar arata nicio stornare si omul ar storna a doua oara o factura
   * deja desfiintata. Deci rezerva ramane. Dar ce scrie ea e numarul documentului VECHI pus in
   * dreptul notei de credit: ecranul spune „stornata cu EDN123", iar EDN123 e chiar factura
   * stornata, si butonul de PDF aduce originalul.
   *
   * ⚠ Masurat pe 16.09.2026: toate cele 21 de stornouri din productie au numar PROPRIU, deci
   * rezerva n-a fost folosita niciodata, iar specificatia lor declara acum `number` pe raspuns.
   * Daca totusi se aprinde, se afla din jurnal, nu peste luni, de la un contabil.
   */
  if (!stornoNumber) {
    await logError({
      action: "smartbill.stornoFaraNumar",
      message:
        `SmartBill a stornat factura ${order.smartbill_invoice_series}${order.smartbill_invoice_number} `
        + "dar n-a intors numarul notei de credit. Pe comanda s-a scris numarul facturii STORNATE, "
        + "ca sa nu se storneze a doua oara; numarul adevarat al stornoului se ia din contul SmartBill.",
      details: { orderId, factura: `${order.smartbill_invoice_series}${order.smartbill_invoice_number}` },
      businessId,
      severity: "warning",
    });
  }

  /*
   * ⚠ SI MAGAZINUL IN FILTRU, ca la celelalte cinci scrieri din fisier (16.09.2026).
   *
   * Randul asta era singurul din sase care filtra doar pe `id`. Nu era o gaura: `orderId` fusese
   * deja legat de magazin la citirea de mai sus, iar clientul e cel al utilizatorului, deci RLS
   * statea oricum in fata. Dar filtrele de aici sunt AUTORIZARE, nu cautare, iar o singura
   * scriere care se bizuie pe altceva e cea care supravietuieste unui refactor.
   */
  const { error: eScriere, data: randuri } = await supabase.from("orders").update({
    smartbill_storno_number: stornoNumber ?? order.smartbill_invoice_number,
    smartbill_storno_series: stornoSeries ?? order.smartbill_invoice_series,
  }).eq("id", orderId).eq("business_id", businessId).select("id");

  // Nota de credit EXISTA la SmartBill. O eroare intoarsa acum l-ar trimite pe om
  // sa apese din nou, iar registrul tocmai a inregistrat operatia, deci a doua
  // apasare o adopta si reface scrierea.
  if (eScriere || !randuri || randuri.length === 0) {
    await logError({
      action: "smartbill.storno",
      message: `Storno SmartBill emis (${stornoNumber ?? order.smartbill_invoice_number}), dar comanda NU s-a actualizat: ${eScriere?.message ?? "niciun rand modificat"}`,
      details: { orderId, businessId, factura: order.smartbill_invoice_number, code: eScriere?.code },
      businessId,
      severity: "critical",
    });
  }

  return { stornoNumber, stornoSeries };
}

export async function resendSmartbillEmail(
  businessId: string,
  orderId: string,
  toEmail: string,
  docType: "invoice" | "estimate"
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const config = await getConfigForBiz("comenzi.facturi", businessId);
  if ("error" in config) return config;

  const { data: order } = await supabase
    .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
  if (!order) return { error: "Comanda nu a fost gasita." };

  let seriesName: string;
  let number: string;

  if (docType === "invoice") {
    if (!order.smartbill_invoice_number || !order.smartbill_invoice_series) {
      return { error: "Nu exista factura pentru aceasta comanda." };
    }
    seriesName = order.smartbill_invoice_series as string;
    number = order.smartbill_invoice_number as string;
  } else {
    if (!order.smartbill_estimate_number || !order.smartbill_estimate_series) {
      return { error: "Nu exista proforma pentru aceasta comanda." };
    }
    seriesName = order.smartbill_estimate_series as string;
    number = order.smartbill_estimate_number as string;
  }

  return sendMerchantDocumentEmail(config, {
    companyVatCode: config.company_vat_code,
    type: docType,
    seriesName,
    number,
    to: toEmail.trim(),
  });
}

// ─── Auto-invoice (called internally from order.actions.ts) ────────────────

export async function maybeAutoGenerateInvoice(
  businessId: string,
  orderId: string,
  newStatus: string,
  newPaymentStatus: string,
  sistem?: SistemClient,
): Promise<boolean> {
  try {
    // Cu `sistem` dat de un apelant server (confirmare de plata), citirile trec
    // peste RLS; fara el ramane clientul cu sesiune, ca pana acum. Vezi
    // `invoicing-context.ts`.
    const supabase = await clientFacturare(sistem);
    /*
     * Pe calea manuala, proprietarul se verifica AICI — nu „la apelant".
     *
     * Functia e exportata dintr-un modul „use server", deci e ea insasi o actiune
     * apelabila din browser, cu orice `businessId`. Cat timp configuratia se citea
     * cu clientul utilizatorului, RLS raspundea in locul nostru; de cand citirea de
     * mai jos ocoleste RLS, un apel direct ar incarca tokenul ALTUI comerciant in
     * memoria serverului. Azi nu pleaca nicaieri (comanda se citeste tot pe clientul
     * cu sesiune si iese `false`), dar garantia nu are voie sa atarne de ordinea
     * randurilor de mai jos. Acelasi tipar ca in oblio.actions.ts / fgo.actions.ts.
     */
    if (!eSistem(sistem)) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return false;
      const { data: biz } = await magazinulMeu(supabase, user.id, businessId, ORICE_FAPTA_PE_COMENZI);
      if (!biz) return false;
    }
    // Configuratia se citeste cu SERVICE ROLE pe AMANDOUA caile: pe cea manuala
    // `clientFacturare` intoarce clientul utilizatorului, iar acela nu mai
    // primeste tokenul decriptat, ci `enc.v1.…` — factura ar pleca spre SmartBill
    // cu o parola care nu e parola. Proprietarul e verificat chiar mai sus (calea
    // manuala) sau e serverul insusi (calea automata).
    const admin = createAdminClient();
    const { data: settings } = await admin
      .from("store_settings").select("smartbill_config").eq("business_id", businessId).single();

    const config = settings?.smartbill_config as SmartbillConfig | null;
    if (!config?.enabled || !config.auto_invoice) return false;
    if (!config.email || !config.token || !config.company_vat_code || !config.series_name) return false;

    if (!autoInvoiceTriggerMatches(config.auto_invoice_trigger, newStatus, newPaymentStatus)) return false;

    // Check order doesn't already have invoice
    const { data: order } = await supabase
      .from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single();
    if (!order) return false;
    /*
     * Aceeasi regula ca pe calea manuala, ca sa nu existe doua raspunsuri la „se
     * poate emite?". In practica azi nu se ajunge aici cu o comanda stornata:
     * dispecerul (`invoice-auto.actions.ts`) iese mai devreme la orice numar de
     * factura setat, indiferent de storno. Reemiterea ramane deci o actiune
     * DELIBERATA, din buton — ce si vrem: o comanda stornata nu are voie sa-si
     * refaca singura factura la urmatoarea schimbare de stare.
     */
    const slot = slotFacturare({
      casa: "SmartBill",
      factura: order.smartbill_invoice_number,
      storno: order.smartbill_storno_number,
    });
    if (!slot.poateEmite) return false;

    const { data: storeSettings, error: eSetari } = await supabase
      .from("store_settings").select("prices_include_vat, vat_enabled, vat_rate").eq("business_id", businessId).single();
    /* ⚠ TVA-ul necitit nu e „fara TVA”: pe calea automata nu se emite nimic, iar omul afla. */
    if (eSetari || !storeSettings) {
      await logError({
        action: "smartbill.autoInvoiceTvaNecitit",
        message: `Facturarea automata s-a oprit pentru comanda ${orderId}: setarile de TVA nu s-au putut citi.`,
        details: { orderId },
        businessId,
        severity: "critical",
      });
      return false;
    }

    const pricesIncludeVat = storeSettings?.prices_include_vat ?? false;
    const vatEnabled = storeSettings?.vat_enabled ?? false;
    const vatRate = Number(storeSettings?.vat_rate ?? 0);

    const params = await buildInvoiceParams(
      { supabase, businessId }, config, order, config.series_name, pricesIncludeVat, vatEnabled, vatRate,
      slot, paymentAtIssue(config, order),
    );
    /*
     * Pe calea automata esecul e MUT (`return false`, iar dispecerul inghite), deci
     * o comanda care nu se reconciliaza ar ramane tacit nefacturata.
     *
     * Se scrie prin `logError`, nu cu un insert propriu — vezi explicatia din
     * fgo.actions.ts: motivul invocat inainte („logError merge pe clientul de
     * cerere, deci RLS l-ar taia") nu mai e adevarat, iar insertul direct era
     * ultimul care avea nevoie de politica INSERT deschisa pe error_logs.
     */
    if ("error" in params) {
      await logError({
        action: "smartbill.reconcileRefuzat",
        message: params.error,
        details: { orderId },
        businessId,
        severity: "critical",
      });
      return false;
    }
    const result = await emiteFacturaSubRegistru(businessId, orderId, slot, config, params);
    /*
     * ═══ ⚠⚠ REFUZUL LOR NU MAI IESE TACUT (16.09.2026) ═══
     *
     * `return false` ramane, si e corect: dispecerul nu are voie sa rupa actualizarea comenzii
     * fiindca nu s-a putut emite o factura. Dar pana acum ATAT se intampla, iar calea asta n-are
     * niciun om in fata: comenzile intrau, starile se mutau, si facturile pur si simplu incetau
     * sa mai apara.
     *
     * ⚠ Masurat pe 16.09.2026: 240 de facturi emise, un esec inregistrat in registru pe 15.09
     * („Autentificare esuata"), si ZERO randuri in `error_logs` de la oricare dintre cele trei case
     * de facturare. Adica exact situatia de mai sus s-a si petrecut, si nimeni n-a aflat.
     *
     * Eroarea din `params` era deja strigata mai sus; ce lipsea era tocmai refuzul VENIT DE LA EI,
     * adica cel pe care comerciantul chiar il poate repara (token, serie, plafon de abonament).
     */
    if ("error" in result) {
      await logError({
        action: "smartbill.facturaAutomataRefuzata",
        message:
          `Factura automata nu s-a emis pentru comanda ${order.order_number ?? orderId}: ${result.error}. `
          + "Comanda a mers mai departe. Emite factura din pagina comenzii dupa ce repari cauza.",
        details: { orderId, serie: config.series_name },
        businessId,
        severity: "critical",
      });
      return false;
    }

    const { data: randuriAuto, error: eAuto } = await supabase.from("orders").update({
      smartbill_invoice_number: result.number,
      smartbill_invoice_series: result.series,
      smartbill_invoice_url: adresaPublica(result),
      ...campuriStornoGolite,
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    /*
     * ⚠ Calea ASTA nu are niciun om in fata. Pe celelalte, o a doua apasare
     * adopta documentul din registru si repara legatura; aici, fara semnal,
     * factura ramane nelegata la nesfarsit.
     */
    await verificaLegaturaDocumentului({
      actiune: "smartbill.facturaAutomata", document: `${result.series}${result.number}`,
      orderId, businessId, eroare: eAuto, randuri: randuriAuto,
    });
    await jurnalRefacturare(businessId, orderId, order.order_number, slot, result);
    /*
     * ⚠ Emailul ramane best-effort si nu atinge factura deja creata. Dar pe calea MANUALA
     * avertismentul ajunge in interfata, iar aici era pur si simplu aruncat: cu `send_email`
     * pornit, un server de email neconfigurat la ei insemna ca niciun cumparator nu primea
     * factura, si nimeni nu afla niciodata.
     */
    const avertismentEmail = await trySendDocEmail(config, order.customer_email, "invoice", result.series, result.number);
    if (avertismentEmail) {
      await logError({
        action: "smartbill.emailAutomatNetrimis",
        message: avertismentEmail,
        details: { orderId, document: `${result.series}${result.number}` },
        businessId,
        severity: "warning",
      });
    }
    return true;
  } catch (e) {
    /*
     * ⚠ Fire-and-forget ramane: nu se arunca niciodata, ca actualizarea comenzii sa nu cada din
     * cauza facturarii. Dar `catch {}` gol inghitea si defectele NOASTRE (o coloana lipsa, un tip
     * gresit), iar simptomul era acelasi ca la un magazin fara facturare automata: nimic.
     */
    await logError({
      action: "smartbill.facturaAutomataCazuta",
      message: `Facturarea automata a picat pentru comanda ${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      details: { orderId },
      businessId,
      severity: "critical",
    }).catch(() => {});
    return false;
  }
}
