"use server";

import { MESAJ_PROCESATA_IN_BASELINKER, MESAJ_PROCESATA_IN_EASYSALES, procesataInBaseLinker, procesataInEasySales } from "@/lib/orders/origin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ziuaCalendaristica, ziuaPlus } from "@/lib/billing/ziua-facturii";
import { sagaPermiteReemiterea } from "@/lib/saga/server";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { secretDinConfig } from "@/lib/integrari/secret-server";
import { clientFacturare, eSistem, type SistemClient } from "@/lib/invoicing-context";
import { autoInvoiceTriggerMatches } from "@/lib/invoicing";
import { logError } from "@/lib/error-logger";
import { verificaLegaturaDocumentului } from "@/lib/invoicing-legatura";
import { cheieOperatie, cuRegistru, marcheazaAnulata } from "@/lib/operatii/registru";
import { verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { codSiNatura } from "@/lib/billing/invoice-lines";
import { fetchSkuMap, type SursaCoduri } from "@/lib/billing/sku-map";
import { pastreazaGestiunea } from "@/lib/oblio-stare";
import { liniiOblio, mesajRefuz, pretDeDocument, reconciliazaComanda } from "@/lib/billing/reconcile";

import { invoiceParty } from "@/lib/billing/invoice-party";
import { baniiAuIntrat, tipIncasareOblio } from "@/lib/billing/incasare";
import {
  cheieDocument,
  mentiuneRefacturare,
  slotFacturare,
  type SlotFacturare,
} from "@/lib/billing/refacturare";
import { cereNumeleCotei, invoiceVat, numeCota, numePeCote, type RegimTva } from "@/lib/billing/invoice-vat";
import { coteleLiniilor, planulCotelor } from "@/lib/billing/cote-pe-linii";
import {
  getOblioToken,
  getCompanies,
  getSeries,
  getVatRates,
  getManagement,
  createOblioDoc,
  cancelOblioDoc,
  type OblioConfig,
  type OblioProduct,
  type OblioInvoiceData,
} from "@/lib/oblio";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { ORICE_FAPTA_PE_COMENZI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("Oblio");

// ─── Helpers ──────────────────────────────────────────────────────────────────

type OrderItem = { name: string; price: number; quantity: number; product_id?: string };
type ShippingAddress = { county?: string; city?: string; address?: string };

async function getConfigAndOrder(cerinta: Cerinta, businessId: string, orderId: string, sistem?: SistemClient) {
  const supabase = await clientFacturare(sistem);
  // Apelul de sistem sare peste verificarea de proprietar fiindca apelantul e
  // server-ul insusi, dupa ce a confirmat plata la furnizor. Vezi
  // `invoicing-context.ts` pentru ce face argumentul asta nefalsificabil.
  if (!eSistem(sistem)) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { error: "Neautorizat" as const };

    const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
    if (!biz) return { error: "Acces interzis" as const };
  }

  // `oblio_config` se citeste separat, cu SERVICE ROLE. Pe calea manuala
  // `clientFacturare` intoarce clientul utilizatorului, iar pentru `authenticated`
  // vederea store_settings nu mai decripteaza: `client_secret` ar fi ajuns
  // `enc.v1.…` si `getOblioToken` ar fi primit „credentiale invalide". Cotele de
  // TVA si comanda NU sunt secrete, deci raman pe clientul de mai sus, unde RLS
  // decide. Proprietarul e verificat mai sus (manual) sau e serverul insusi.
  const admin = createAdminClient();
  const [{ data: settings, error: eSetari }, { data: secrete }, { data: order }] = await Promise.all([
    supabase.from("store_settings")
      .select("prices_include_vat, vat_enabled, vat_rate")
      .eq("business_id", businessId).single(),
    admin.from("store_settings").select("oblio_config").eq("business_id", businessId).single(),
    supabase.from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single(),
  ]);

  if (!order) return { error: "Comanda negasita" as const };
  /* ⚠ TVA-ul magazinului NECITIT nu e „fara TVA”: cazut pe `vat_enabled: false`, liniile ar fi
     plecat cu 0%, iar reconcilierea pe brut tot ar fi trecut. Un document fiscal gresit nu se
     retrage, se storneaza; deci se opreste aici. */
  if (eSetari || !settings) return { error: "Setările de TVA ale magazinului nu s-au putut citi. Încearcă din nou." as const };

  const config = secrete?.oblio_config as OblioConfig | null;
  if (!config?.enabled || !config.client_id || !config.client_secret || !config.cif) {
    return { error: "Oblio nu este configurat complet" as const };
  }

  return {
    supabase, config, order,
    pricesIncludeVat: settings?.prices_include_vat ?? false,
    vatEnabled: settings?.vat_enabled ?? false,
    vatRate: settings?.vat_rate ?? 0,
  };
}

/**
 * Regimul de TVA al facturii si numele cotei, intr-un singur loc.
 *
 * Numele si procentul se aleg impreuna, ca pereche, din nomenclatorul contului
 * Oblio. Cand cota facturii nu mai e cea aleasa atunci — o comanda veche la alta
 * cota, sau magazinul trecut intre timp pe alta — numele configurat descrie alt
 * procent decat cel trimis, si factura ar pleca cu „Normala 21%" scris peste 19.
 * Nomenclatorul se reciteste DOAR atunci, ca sa nu adaugam un apel de retea (si un
 * mod de esec) pe un drum care azi merge fara el.
 */
async function regimSiNume(
  token: string,
  config: OblioConfig,
  order: { vat_rate?: unknown },
  magazin: { vatEnabled: boolean; vatRate: unknown; pricesIncludeVat: boolean },
  /** Cotele care chiar apar pe linii. Gol inseamna „doar cota documentului". */
  coteDistincte: number[] = [],
): Promise<{ vat: RegimTva; vatName: string; numePeCota: Map<number, string>; fiaraFaraNume: number[] }> {
  const vat = invoiceVat(
    order,
    { vat_enabled: magazin.vatEnabled, vat_rate: magazin.vatRate, prices_include_vat: magazin.pricesIncludeVat },
    !!config.vat_name,
  );
  const configurat = { name: config.vat_name, percentage: Number(config.vat_percentage) || 0 };

  /*
   * ═══ ⚠ UN NUME PENTRU FIECARE COTA DISTINCTA (09.09.2026) ═══
   *
   * Oblio nu primeste un procent, primeste un NUME din nomenclatorul contului, iar numele e cel
   * care selecteaza cota. Cu cote pe linii, acelasi nume pus peste doua procente diferite ar scrie
   * pe hartie alta cota decat cea trimisa — sau ar face documentul sa fie refuzat cu totul.
   *
   * `fiaraFaraNume` aduna cotele pentru care contul comerciantului n-are nicio intrare. La o
   * singura cota purtarea ramane cea de pana acum (se trimite numele configurat si se scrie in
   * jurnal); la cote amestecate apelantul REFUZA, fiindca acolo greseala nu mai e aproximativa.
   */
  /*
   * ⚠ NEPLATITOR (sau platitor fara cota): nicio cota n-are nume, si nici nu trebuie sa aiba.
   * Pana pe 09.09.2026 scurtatura de mai jos acoperea si cazul asta, fiindca `cereNumeleCotei`
   * cere `rate > 0`; de cand ea cere si „o singura cota", o comanda de marketplace cu doua cote
   * la un NEPLATITOR ar fi ajuns sa ceara nomenclatorul degeaba.
   */
  if (vat.rate <= 0) {
    return { vat, vatName: configurat.name, numePeCota: new Map(), fiaraFaraNume: [] };
  }

  const cotele = [...new Set([vat.rate, ...coteDistincte])];

  /*
   * ⚠ SCURTATURA RAMANE, dar numai cand chiar e o singura cota si perechea configurata o descrie.
   * Atunci nomenclatorul n-are ce adauga, si nu se mai plateste o cerere de retea pe fiecare
   * factura — exact purtarea de pana acum.
   */
  if (!cereNumeleCotei(vat.rate, configurat.percentage) && cotele.length === 1) {
    return {
      vat, vatName: configurat.name,
      numePeCota: new Map([[vat.rate, configurat.name]]), fiaraFaraNume: [],
    };
  }

  // De aici incolo numele configurat NU mai descrie cota trimisa. Orice iesire pe
  // numele vechi pleaca deci cu o pereche nepotrivita, iar la Oblio numele chiar
  // selecteaza cota din nomenclatorul contului: daca documentul e refuzat, calea
  // automata inghite esecul si comanda ramane nefacturata fara sa afle nimeni.
  // De aceea se scrie in jurnal, chiar daca factura pleaca oricum.
  let nomenclator: { name: string; percentage: number }[] | undefined;
  try {
    nomenclator = (await getVatRates(token, config.cif)).map((c) => ({ name: c.name, percentage: c.percent }));
  } catch {
    /* Nomenclatorul necitit nu are voie sa opreasca factura CU O SINGURA COTA: ramane numele
       configurat. La cote amestecate, `numePeCote` le trece pe toate in `faraNume`. */
    nomenclator = undefined;
  }

  const { nume: numePeCota, faraNume: fiaraFaraNume } = numePeCote(cotele, configurat, nomenclator);

  for (const cota of fiaraFaraNume) {
    logError({
      action: "oblio.numeCota", message: "Numele cotei configurate nu descrie cota facturii",
      details: {
        motiv: nomenclator ? "cota lipseste din contul Oblio" : "nomenclatorul de cote nu s-a putut citi",
        cotaFacturii: cota, cotaConfigurata: configurat.percentage,
        numeConfigurat: configurat.name, cif: config.cif,
      },
      severity: "warning",
    });
  }

  return { vat, vatName: numePeCota.get(vat.rate) ?? configurat.name, numePeCota, fiaraFaraNume };
}

async function buildProducts(
  sursa: SursaCoduri,
  order: {
    items: unknown;
    shipping_cost: unknown;
    discount_amount: unknown;
    discount_code: string | null;
    card_discount_amount?: unknown;
    cod_discount_amount?: unknown;
    cod_fee_amount?: unknown;
    total?: unknown;
    vat_amount?: unknown;
    order_number?: string | number;
    payment_status?: string | null;
  },
  config: OblioConfig,
  vat: RegimTva,
  vatName: string,
  /** Numele cotei, pentru fiecare cota distincta. Vezi `regimSiNume`. */
  numePeCota: Map<number, string> = new Map(),
  /** Cotele pentru care contul Oblio n-are nicio intrare in nomenclator. Vezi `regimSiNume`. */
  fiaraFaraNume: number[] = [],
): Promise<OblioProduct[] | { error: string }> {
  const items = (order.items as OrderItem[]) ?? [];
  const skus = await fetchSkuMap(sursa.supabase, sursa.businessId, items, (m) =>
    logError({ action: "billing.skuMap", message: m.message, details: { ...m.details, casa: "oblio" }, severity: "warning" }));
  /*
   * Cota si regimul vin din regula COMUNA celor trei case de facturare.
   *
   * Pana acum Oblio isi lua cota exclusiv din propria configurare — un numar ales
   * odata, in ecranul lui — si nu se uita niciodata nici la comanda, nici la
   * setarile magazinului. Nimic nu-l tinea sincronizat: cu 19 in configurare si 21
   * in magazin, factura declara mai putin TVA decat s-a incasat.
   *
   * Numele cotei ramane din configurare, dar numai cat timp descrie chiar cota
   * trimisa: numele si procentul se aleg impreuna, ca pereche, din nomenclatorul
   * contului Oblio, deci un nume vechi langa alt procent ar fi o minciuna.
   */
  const vatIncluded: 0 | 1 = vat.taxIncluded ? 1 : 0;
  /*
   * Neplatitor: vatName gol + 0% (Oblio aplica profilul firmei) — ca modulul oficial, NU "SFDD"
   * (nume incert in Oblio).
   *
   * ⚠ ACUM E O FUNCTIE DE COTA, nu un obiect. Oblio primeste un NUME, iar numele selecteaza cota
   * din nomenclatorul contului: acelasi nume pus peste doua procente ar scrie pe hartie alta cota
   * decat cea trimisa. Fiecare linie isi cere numele ei.
   *
   * ⚠ La o singura cota, `numePeCota` are o singura intrare si totul iese exact ca pana acum.
   */
  const faraTva = { vatName: "", vatPercentage: 0, vatIncluded: 0 as const };
  const platitor = vat.rate > 0 && !!vatName;
  const campuriTva = (cota: number) => {
    /*
     * ⚠ NEPLATITORUL RAMANE NEPLATITOR, oricat TVA ar fi scris pe liniile marketplace-ului. Fara
     * randul asta, `cotaLiniei` ar fi fost oricum 0 (vezi `planulCotelor`), dar regula se scrie si
     * aici: campurile de TVA pleaca spre Oblio, si nu se cade sa atarne de un singur loc.
     */
    if (!platitor) return faraTva;
    const nume = numePeCota.get(cota) ?? vatName;
    /*
     * ⚠ COTA ZERO CU NUME E ALTCEVA DECAT LIPSA DE TVA. Un produs scutit, pe factura unui
     * PLATITOR, pleaca cu numele lui („Scutit") si 0% — nu cu campurile goale, care la Oblio
     * inseamna „aplica profilul firmei", adica tocmai cota obisnuita.
     */
    return nume ? { vatName: nume, vatPercentage: cota, vatIncluded } : faraTva;
  };
  const vatFields = campuriTva(vat.rate);

  /*
   * Grupele de cota ale comenzii. Sumele care n-au cota proprie in baza — transport, reduceri de
   * plata, taxa de ramburs — se impart intre ele, proportional cu valoarea marfii.
   *
   * ⚠ REDUCEREA PROMO NU E AICI, dinadins: la Oblio ea pleaca cu `discountAllAbove: 1` si FARA
   * campuri de TVA, adica o imparte chiar Oblio peste liniile de deasupra, fiecare cu cota ei.
   * Impartita si de noi, s-ar fi scazut de doua ori.
   */
  const { grupe, amestecate, peGrupe, numeCuCota, cotaLiniei } = planulCotelor(
    order.items, platitor ? vat.rate : 0,
  );

  /*
   * ⚠ O COTA FARA NUME OPRESTE DOCUMENTUL, dar numai cand cotele difera.
   *
   * Oblio nu primeste un procent, primeste un NUME, iar numele selecteaza cota din nomenclatorul
   * contului. Pe drumul cu o singura cota, un nume aproximativ e de ani de zile mai bun decat o
   * factura neemisa, si asa ramane. Cu doua cote pe acelasi document, acelasi nume ar pleca langa
   * amandoua — adica documentul ar iesi cu o cota scrisa peste alta.
   */
  const faraNume = amestecate ? grupe.map(g => g.cota).filter(c => fiaraFaraNume.includes(c)) : [];
  if (faraNume.length > 0) {
    return { error: `Comanda are cote de TVA diferite (${grupe.map(g => `${g.cota}%`).join(", ")}), `
      + `dar contul tau Oblio nu are nicio cota definita pentru ${faraNume.map(c => `${c}%`).join(", ")}. `
      + "Adauga cotele lipsa in Oblio si incearca din nou." };
  }

  const itemType = config.product_type?.trim() || "Marfa";

  /*
    ═══ ⚠ GESTIUNEA, PENTRU CONTURILE OBLIO CU STOCURI ═══

    Un cont cu stocuri pornite refuza documentul intreg daca o linie stocabila
    n-are `management`. Mesajul lor: „Produsul X nu are Gestiune (parametrul
    `management`)".

    ⚠ CE A COSTAT LIPSA EI: pe VetDepo, patru facturi intre 11.08 si 01.09.2026,
    toate patru refuzate, zero emise. Si nu se vedea de nicaieri ca integrarea e
    stricata — acreditarile treceau, compania se citea, seria se citea. Doar
    documentul cadea.

    ⚠ DAR NU DE FIECARE DATA DIN ACELASI MOTIV, cum scria aici inainte: doua au
    cazut pe gestiune, doua pe „nu are stoc suficient". Campul asta le repara pe
    primele doua. Vezi tabelul cu mesajele brute la `OblioConfig.management`.

    ⚠ DOAR PE MARFA. Pe „Serviciu" Oblio il ignora, iar transportul, extraoptiunile
    si ajustarea de rotunjire chiar NU sunt marfa din gestiune. Trimis acolo, ar fi
    o afirmatie falsa despre ce e linia — chiar daca n-ar strica nimic.

    ⚠ GOL INSEAMNA „CONTUL N-ARE STOCURI". Atunci campul nu se trimite deloc si
    totul se poarta exact ca inainte.

    ⚠ SI NU SPUNE NIMENI CA „ASA MERG CELELALTE DOUA MAGAZINE" — asa scria aici,
    si e o afirmatie pe care n-o sustine nimic. Celelalte doua conturi cu Oblio
    (teoshop, ciprian-piese-auto-brasov) au ZERO facturi emise si ZERO randuri in
    registrul de operatii: n-au incercat niciodata. Nu sunt dovada ca merge ceva.
  */
  const gestiune = config.management?.trim();

  const products: OblioProduct[] = items.map(item => {
    const { code, esteServiciu } = codSiNatura(item, skus);
    return {
      name: item.name,
      ...(code ? { code } : {}),
      price: pretDeDocument(item.price),
      measuringUnit: "buc",
      quantity: item.quantity,
      // Extraoptiunea nu e marfa din catalog: pleaca drept serviciu, ca Transportul.
      productType: esteServiciu ? "Serviciu" : itemType,
      ...(gestiune && !esteServiciu ? { management: gestiune } : {}),
      save: 0,
      ...campuriTva(cotaLiniei(item)),
    };
  });

  if (Number(order.shipping_cost) > 0) {
    /* ⚠ Transportul n-are cota proprie nicaieri in baza; cu cote amestecate urmeaza marfa pe care
       o duce, proportional. La o singura cota e o singura linie, ca inainte. */
    for (const [cota, valoare] of peGrupe(Number(order.shipping_cost))) {
      products.push({
        name: numeCuCota("Transport", cota),
        price: valoare,
        measuringUnit: "buc",
        quantity: 1,
        productType: "Serviciu",
        save: 0,
        ...campuriTva(cota),
      });
    }
  }

  if (Number(order.discount_amount) > 0) {
    products.push({
      name: order.discount_code ? `Discount (${order.discount_code})` : "Discount",
      discount: Number(order.discount_amount),
      discountType: "valoric",
      discountAllAbove: 1,
    });
  }

  /*
   * Reducerea la plata online e deja scazuta din orders.total la plasare; fara linia asta factura
   * ar iesi mai mare decat totalul comenzii (si mai mare decat incasarea). O adaugam ca linie cu
   * valoare negativa, dupa discountul promo, ca sa nu interfereze cu `discountAllAbove`.
   *
   * ⚠ SI EA SE IMPARTE PE COTE, spre deosebire de cea promo de deasupra: aceea pleaca FARA campuri
   * de TVA si o imparte chiar Oblio peste liniile de deasupra, fiecare cu cota ei. Asta e o linie
   * obisnuita, cu cota scrisa pe ea, deci daca ar ramane pe cota documentului ar scadea TVA la
   * 21% dintr-o baza care are si 11%.
   */
  if (Number(order.card_discount_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.card_discount_amount)))) {
      products.push({
        name: numeCuCota("Reducere plata online", cota),
        price: -valoare,
        measuringUnit: "buc",
        quantity: 1,
        productType: "Serviciu",
        save: 0,
        ...campuriTva(cota),
      });
    }
  }
  // Reducerea la plata ramburs — aceeasi logica, linie negativa separata.
  if (Number(order.cod_discount_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.cod_discount_amount)))) {
      products.push({
        name: numeCuCota("Reducere plata ramburs", cota),
        price: -valoare,
        measuringUnit: "buc",
        quantity: 1,
        productType: "Serviciu",
        save: 0,
        ...campuriTva(cota),
      });
    }
  }
  // Taxa de ramburs e adunata in total: linie de serviciu cu pret POZITIV.
  if (Number(order.cod_fee_amount) > 0) {
    for (const [cota, valoare] of peGrupe(Math.abs(Number(order.cod_fee_amount)))) {
      products.push({
        name: numeCuCota("Taxa plata ramburs", cota),
        price: valoare,
        measuringUnit: "buc",
        quantity: 1,
        productType: "Serviciu",
        save: 0,
        ...campuriTva(cota),
      });
    }
  }

  // Suma liniilor trebuie sa dea chiar `orders.total`. Rotunjirea documentului se
  // absoarbe; ce nu se poate explica prin ea opreste emiterea. Vezi `reconcile.ts`.
  const rec = reconciliazaComanda(liniiOblio(products), order, vat);
  if (rec.fel === "refuz") {
    return { error: mesajRefuz(rec, order.order_number ?? "", order.payment_status === "paid") };
  }
  if (rec.fel === "ajustare") {
    /*
     * ⚠ AJUSTAREA NU SE IMPARTE PE GRUPE, si asta e o hotarare. E de ordinul banilor — chiar asta
     * o face o ajustare de rotunjire — iar impartita ar fi dat doua linii de cate un ban, cu nume
     * diferite, pe o factura pe care comerciantul o citeste. Pusa pe cota documentului (adica pe
     * cota DOMINANTA a comenzii), eroarea de TVA pe care o introduce e sub o miime de leu.
     */
    products.push({
      name: "Ajustare rotunjire",
      price: rec.delta,
      measuringUnit: "buc",
      quantity: 1,
      // Serviciu, ca Transportul: nu e marfa si nu intra in gestiune.
      productType: "Serviciu",
      save: 0,
      ...vatFields,
    });
  }

  return products;
}

/**
 * Incasarea inregistrata pe factura la emitere.
 *
 * Conditia de dinainte era `status !== "paid" && metoda !== "cash_on_delivery"`,
 * adica metoda de plata raspundea in locul starii platii: orice comanda cu ramburs
 * NEPLATIT trecea. Si cum documentul pleaca fara camp `value`, Oblio incaseaza
 * automat TOTALUL facturii — deci o comanda refuzata la livrare ramanea cu factura
 * incasata integral. Regula e acum cea comuna, din `billing/incasare.ts`.
 */
function buildCollect(order: {
  payment_method: string;
  payment_status: string;
  order_number: string;
}): OblioInvoiceData["collect"] | undefined {
  if (!baniiAuIntrat(order)) return undefined;
  // Fara `value`: Oblio incaseaza automat totalul facturii. Trimiterea unei valori
  // explicite ar risca nepotriviri (factura partial platita) daca totalul difera.
  return { type: tipIncasareOblio(order.payment_method), documentNumber: `#${order.order_number}` };
}

async function buildInvoiceData(
  config: OblioConfig,
  order: {
    customer_name: string;
    customer_email: string | null;
    customer_phone: string;
    shipping_address: unknown;
    items: unknown;
    shipping_cost: unknown;
    discount_amount: unknown;
    discount_code: string | null;
    card_discount_amount?: unknown;
    cod_discount_amount?: unknown;
    cod_fee_amount?: unknown;
    payment_method: string;
    payment_status: string;
    total: unknown;
    order_number: string;
  },
  seriesName: string,
  vat: RegimTva,
  vatName: string,
  /** Numele cotei pentru fiecare cota distincta; gol pastreaza purtarea cu o singura cota. */
  numePeCota: Map<number, string>,
  /** Cotele fara nume in contul Oblio. Opresc documentul doar cand cotele chiar difera. */
  fiaraFaraNume: number[],
  sursa: SursaCoduri,
  /** Ce document desfiintat inlocuieste acesta. Vezi `billing/refacturare.ts`. */
  slot: SlotFacturare,
  extra?: Partial<OblioInvoiceData>,
): Promise<OblioInvoiceData | { error: string }> {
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

  const addr = order.shipping_address as ShippingAddress | null;
  /* Ziua din Romania, nu cea UTC: vezi `ziua-facturii.ts`. */
  const today = ziuaCalendaristica();
  const products = await buildProducts(sursa, order, config, vat, vatName, numePeCota, fiaraFaraNume);
  if ("error" in products) return products;
  const parte = invoiceParty(order, addr);
  const collect = buildCollect(order);

  const dueDays = Math.floor(Number(config.due_days) || 0);
  const dueDate = dueDays > 0
    ? ziuaPlus(today, dueDays)
    : undefined;

  return {
    cif: config.cif,
    client: {
      // `cif` de aici e al CLIENTULUI; `cif`-ul de la nivelul de sus, din
      // `OblioInvoiceData`, e al firmei care emite. Doua campuri cu acelasi nume
      // in acelasi obiect — usor de incurcat, imposibil de reparat dupa.
      name: parte.name,
      ...(parte.vatCode ? { cif: parte.vatCode } : {}),
      ...(parte.regCom ? { rc: parte.regCom } : {}),
      address: parte.address ?? undefined,
      state: parte.county ?? undefined,
      city: parte.city ?? undefined,
      email: order.customer_email ?? undefined,
      phone: order.customer_phone,
      vatPayer: parte.vatPayer,
      save: 0,
    },
    issueDate: today,
    ...(dueDate ? { dueDate } : {}),
    seriesName,
    language: "RO",
    precision: 2,
    currency: "RON",
    products,
    ...(collect ? { collect } : {}),
    // mentions apare PE factura (leaga documentul de comanda vizibil), internalNote
    // doar in interfata Oblio. La reemiterea dupa storno, mentiunea e si singura
    // urma pe hartie a documentului desfiintat: randul comenzii pastreaza doar
    // documentul viu.
    mentions: mentiuneRefacturare(`Comanda ${order.order_number}`, slot),
    internalNote: mentiuneRefacturare(`Comanda ${order.order_number}`, slot),
    ...(config.send_to_spv ? { spvExtern: 1 as const } : {}),
    /*
     * ⚠ Emailul catre cumparator: DOAR cand comerciantul l-a cerut, si DOAR cand avem unde.
     *
     * Fara adresa, `sendEmail: 1` i-ar cere lui Oblio sa trimita in gol. Iar absenta campului
     * inseamna la ei „nu trimite", adica exact purtarea de pana acum, deci magazinele care n-au
     * bifat nimic nu simt nicio schimbare.
     *
     * ⚠ Nu se poate sti daca a plecat: spre deosebire de `/document/send` de la SmartBill, aici
     * nu vine niciun raspuns despre email. Daca sablonul din contul lor nu e configurat, nu se
     * trimite nimic SI NOI NU AFLAM. De aia scrie si in interfata.
     */
    ...(config.send_email && order.customer_email ? { sendEmail: 1 as const } : {}),
    /* ⚠ Se trimite DOAR cand comerciantul a cerut-o. Absenta lui inseamna
       implicitul lor, adica exact ce se intampla azi. Vezi `OblioConfig.no_stock`. */
    ...(config.no_stock ? { useStock: 0 as const } : {}),
    // Cheia primei emiteri ramane cea de dinainte; reemiterea o discrimineaza prin
    // numarul notei de credit. Fara asta, Oblio ar fi intors CHIAR factura stornata.
    idempotencyKey: cheieDocument(`${config.cif}-${seriesName}-${order.order_number}`, slot),
    ...extra,
  };
}

// ─── Config actions ───────────────────────────────────────────────────────────

export async function saveOblioConfig(
  businessId: string,
  config: OblioConfig,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza");
  if (!biz) return { error: "Business negasit" };

  // Campurile secrete venite GOALE isi pastreaza valoarea salvata: formularul le
  // primeste mascate (vezi lib/integrari/secrete.ts), deci o salvare obisnuita
  // nu trebuie sa le stearga. Fara asta, mascarea ar distruge integrarea.
  // Configul vechi se citeste cu SERVICE ROLE: pe clientul comerciantului campurile
  // secrete sosesc ca siruri `enc.v1.…`, iar `pastreazaSecretele` le-ar „pastra" asa.
  // Proprietatea magazinului e dovedita mai sus. Vezi src/lib/integrari/secrete.ts.
  const { data: vechi } = await createAdminClient()
    .from("store_settings").select("oblio_config").eq("business_id", businessId).maybeSingle();
  const configSecrete = pastreazaSecretele("oblio_config", config, vechi?.oblio_config);

  /*
    ⚠ GESTIUNEA ABSENTA SE PASTREAZA, NU SE STERGE. Fara randul asta, o resalvare
    obisnuita o rade — si asta chiar s-a intamplat, in productie, dupa ce campul
    era deja desfasurat:

      formularul arata campul doar daca a citit nomenclatorul, iar nomenclatorul
      se citea doar la apasarea butonului „Testeaza si incarca date". Cine
      deschidea pagina si apasa direct „Salveaza" trimitea un config FARA
      `management`, si gestiunea salvata inainte disparea. Masurat pe VetDepo:
      salvare la 10:19:40 UTC, dupa desfasurare, tot fara cheie.

    Pagina cere acum nomenclatorul si singura, la deschidere (vezi `useEffect`-ul
    din OblioConfigClient) — dar aia e o reparatie in browser, si browserul poate
    esua. Asta e plasa de pe server, unde nu poate fi ocolita.

    ⚠ NU BLOCHEAZA STERGEREA INTENTIONATA: `disconnectOblio` sterge tot configul,
    nu trece pe aici. Iar un cont fara stocuri n-are gestiune de pierdut.
  */
  const configFinal = pastreazaGestiunea(configSecrete, vechi?.oblio_config as OblioConfig | null);

  const { error } = await supabase.from("store_settings").update({
    oblio_config: configFinal as unknown as import("@/types/database.types").Json,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

export async function disconnectOblio(businessId: string): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza");
  if (!biz) return { error: "Business negasit" };

  const { error } = await supabase.from("store_settings").update({
    oblio_config: null,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

export async function loadOblioAccountData(
  businessId: string,
  clientId: string,
  clientSecret: string,
): Promise<{
  companies: { cif: string; name: string }[];
  series: { type: string; name: string; default: boolean }[];
  vatRates: { name: string; percent: number; default: boolean }[];
  /* ⚠ TREI INTELESURI: `null` = n-am putut intreba, `[]` = contul n-are stocuri,
     lista = are. Vezi `ListaGestiuni` in src/lib/oblio-stare.ts. */
  management: { name: string; tip: string }[] | null;
  firstCif: string;
} | { error: string }> {
  try {
    const secret = await secretDinConfig(businessId, "oblio_config", "client_secret", clientSecret);
    if (!secret) return { error: "Completeaza tokenul secret Oblio." };
    const token = await getOblioToken(clientId, secret);
    const companies = await getCompanies(token);
    if (!companies.length) return { error: "Nicio firma gasita in contul Oblio" };

    const firstCif = companies[0].cif;
    const [series, vatRates, management] = await Promise.all([
      getSeries(token, firstCif),
      getVatRates(token, firstCif),
      /* Nu are voie sa pice tot pasul de conectare. Vezi geamana ei din
         `loadOblioSeriesForCif`. */
      getManagement(token, firstCif).catch(() => null),
    ]);

    return {
      companies: companies.map(c => ({ cif: c.cif, name: c.company })),
      series: series.map(s => ({ type: s.type, name: s.name, default: s.default })),
      vatRates: vatRates.map(v => ({ name: v.name, percent: v.percent, default: v.default })),
      management: management ? management.map(m => ({ name: m.management, tip: m.managementType })) : null,
      firstCif,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function loadOblioSeriesForCif(
  businessId: string,
  clientId: string,
  clientSecret: string,
  cif: string,
): Promise<{
  series: { type: string; name: string; default: boolean }[];
  vatRates: { name: string; percent: number; default: boolean }[];
  /*
    ⚠ GESTIUNILE VIN IN ACELASI APEL, dinadins. Formularul le cere in aceeasi
    clipa in care afla seriile — cand omul alege firma — deci un al doilea drum
    dus-intors n-ar cumpara nimic si ar mai adauga o cale care poate cadea singura.

    ⚠ LISTA GOALA E UN RASPUNS, NU O EROARE: inseamna „contul n-are stocuri", iar
    formularul nu arata deloc campul. Vezi nota de la `OblioConfig.management`.

    ⚠ SI `null` E AL TREILEA INTELES: „n-am putut intreba". Pana acum un refuz al
    nomenclatorului se intorcea ca lista goala, adica exact ca „n-are stocuri" —
    si atunci formularul stergea tacut gestiunea aleasa si salva fara ea. Vezi
    `ListaGestiuni` in src/lib/oblio-stare.ts.
  */
  management: { name: string; tip: string }[] | null;
} | { error: string }> {
  try {
    const secret = await secretDinConfig(businessId, "oblio_config", "client_secret", clientSecret);
    if (!secret) return { error: "Completeaza tokenul secret Oblio." };
    const token = await getOblioToken(clientId, secret);
    const [series, vatRates, management] = await Promise.all([
      getSeries(token, cif),
      getVatRates(token, cif),
      /*
        ⚠ Nomenclatorul de gestiuni NU are voie sa pice tot pasul. Conturile fara
        stocuri raspund gol, dar unele planuri il pot refuza cu totul — iar atunci
        omul ar ramane fara serii si fara cote, adica fara sa poata configura
        nimic, din cauza unui camp care poate sa nici nu i se aplice.
      */
      getManagement(token, cif).catch(() => null),
    ]);
    return {
      series: series.map(s => ({ type: s.type, name: s.name, default: s.default })),
      vatRates: vatRates.map(v => ({ name: v.name, percent: v.percent, default: v.default })),
      management: management ? management.map(m => ({ name: m.management, tip: m.managementType })) : null,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ─── Document actions ─────────────────────────────────────────────────────────

export async function generateOblioInvoice(
  businessId: string,
  orderId: string,
  sistem?: SistemClient,
): Promise<{ number: string; series: string } | { error: string }> {
  return emiteFacturaOblio("comenzi.facturi", businessId, orderId, sistem);
}

/*
 * Emiterea propriu-zisa. `cerinta` vine de la cel care cheama: butonul din panou cere `comenzi.facturi`, iar
 * facturarea automata trece cu orice fapta pe comanda (`ORICE_FAPTA_PE_COMENZI`): e automatizarea magazinului,
 * nu hotararea omului care a schimbat starea comenzii. Nu e exportata, deci nu se poate chema din browser cu o
 * cerinta mai slaba.
 */
async function emiteFacturaOblio(
  cerinta: Cerinta,
  businessId: string,
  orderId: string,
  sistem?: SistemClient,
): Promise<{ number: string; series: string } | { error: string }> {
  const ctx = await getConfigAndOrder(cerinta, businessId, orderId, sistem);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order, pricesIncludeVat, vatEnabled, vatRate } = ctx;
  /* ⚠ easySales: comanda stampilata „procesata in easySales" isi primeste factura ACOLO; a doua,
     emisa aici, ar fi doua documente fiscale pentru aceeasi vanzare. */
  if (procesataInEasySales((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_EASYSALES };
  if (procesataInBaseLinker((order as { order_source?: unknown }).order_source)) return { error: MESAJ_PROCESATA_IN_BASELINKER };


  /*
   * ⚠ Poarta cotelor amestecate a fost RIDICATA pe 09.09.2026: liniile isi poarta cotele lor.
   * Vezi `planulCotelor` si nota din constructorul de linii. Ce mai poate opri documentul e o
   * cota fara nume in contul de facturare, si acolo se opreste — nu aici.
   */

  const orderData = order as typeof order & {
    oblio_invoice_number?: string | null;
    oblio_storno_number?: string | null;
  };
  // Slotul e ocupat doar cat timp exista o factura FARA storno. Dupa storno,
  // factura e desfiintata fiscal si comanda e din nou facturabila. Vezi
  // `billing/refacturare.ts` pentru cele 7 comenzi blocate definitiv din productie.
  const slot = slotFacturare({
    casa: "Oblio",
    factura: orderData.oblio_invoice_number,
    storno: orderData.oblio_storno_number,
  });
  if (!slot.poateEmite) return { error: slot.mesaj };
  /* SAGA: refacturarea dupa storno asteapta pana pleaca in contabilitate si stornarea facturii
     inlocuite (`sagaPermiteReemiterea`); altfel acolo ar ramane factura veche, neanulata. */
  if (slot.inlocuieste) {
    const saga = await sagaPermiteReemiterea(createAdminClient(), businessId, orderId);
    if (!saga.ok) return { error: saga.mesaj };
  }

  try {
    const token = await getOblioToken(config.client_id, config.client_secret);
    /* ⚠ Cotele DISTINCTE ale liniilor, ca sa se rezolve cate un nume pentru fiecare. La o
       singura cota lista are un element si totul iese ca pana acum. */
    const { vat, vatName, numePeCota, fiaraFaraNume } = await regimSiNume(
      token, config, order, { vatEnabled, vatRate, pricesIncludeVat },
      coteleLiniilor((order as { items?: unknown }).items).cote,
    );
    const data = await buildInvoiceData(config, order, config.series_invoice, vat, vatName, numePeCota, fiaraFaraNume, { supabase, businessId }, slot);
    // Comanda care nu se reconciliaza NU se factureaza. Vezi `reconcile.ts`.
    if ("error" in data) return { error: data.error };
    /*
     * Oblio ARE deja `idempotencyKey` la emitere (buildInvoiceData), deci a doua
     * apasare intoarce ACELASI document si duplicatul e imposibil. Registrul adauga
     * altceva: opreste al doilea apel inainte sa plece si, cand scrierea locala s-a
     * pierdut, reface legatura din ce a retinut el — fara sa mai atinga furnizorul.
     * Aceeasi cheie (cu slot) ca la SmartBill, ca reemiterea dupa storno sa treaca.
     */
    const r = await cuRegistru(
      createAdminClient(),
      {
        businessId, orderId, fel: "factura", furnizor: "oblio",
        cheie: cheieOperatie("factura", "oblio", cheieDocument(orderId, slot)),
      },
      async () => {
        const rezultat = await createOblioDoc(token, "invoice", data);
        return {
          referinta: rezultat.number,
          /* `data`: ziua scrisa pe document; SAGA o ia de aici, nu din clipa randului. */
          detalii: { serie: rezultat.seriesName, link: rezultat.link ?? null, data: data.issueDate ?? null },
          valoare: rezultat,
        };
      },
      verdictFurnizor,
    );

    if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };
    const dOb = r.fel === "deja" ? (r.detalii as { serie?: string; link?: string | null } | null) : null;
    const result = r.fel === "facut"
      ? r.valoare
      : { number: r.referinta ?? "", seriesName: dOb?.serie ?? "", link: dOb?.link ?? null };

    const { data: randuriFactura, error: eFactura } = await supabase.from("orders").update({
      oblio_invoice_number: result.number,
      oblio_invoice_series: result.seriesName,
      oblio_invoice_link: result.link ?? null,
      // Stornul se sterge odata cu factura pe care o desfiintase: altfel a doua
      // stornare ar fi blocata de propria garda, iar ecranul ar arata factura NOUA
      // drept stornata prin nota de credit a celei vechi.
      oblio_storno_number: null,
      oblio_storno_series: null,
      oblio_storno_link: null,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    await verificaLegaturaDocumentului({
      actiune: "oblio.factura", document: `${result.seriesName} ${result.number}`,
      orderId, businessId, eroare: eFactura, randuri: randuriFactura,
    });

    if (slot.inlocuieste) {
      // Urma locala a perechii desfiintate. Randul comenzii tine doar documentul viu,
      // iar evidenta fiscala reala e oricum in contul Oblio.
      await logError({
        action: "oblio.refacturareDupaStorno",
        message: `Comanda ${order.order_number}: factura ${result.seriesName}${result.number} inlocuieste ${slot.inlocuieste.factura ?? "?"}, stornata prin ${slot.inlocuieste.storno}`,
        details: { orderId, ...slot.inlocuieste, facturaNoua: `${result.seriesName}${result.number}` },
        businessId,
        severity: "info",
      });
    }

    return { number: result.number, series: result.seriesName };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * Auto-invoicing entry point (called by the central dispatcher). Returns true only
 * if it actually issued an invoice this call, so the dispatcher can stop and avoid
 * a second provider issuing for the same order. Never throws.
 */
export async function maybeAutoGenerateInvoice(
  businessId: string,
  orderId: string,
  newStatus: string,
  newPaymentStatus: string,
  sistem?: SistemClient,
): Promise<boolean> {
  try {
    const supabase = await clientFacturare(sistem);
    const { data: settings } = await supabase
      .from("store_settings").select("oblio_config").eq("business_id", businessId).single();
    const config = settings?.oblio_config as OblioConfig | null;
    if (!config?.enabled || !config.auto_invoice) return false;
    if (!autoInvoiceTriggerMatches(config.auto_invoice_trigger, newStatus, newPaymentStatus)) return false;

    const result = await emiteFacturaOblio(ORICE_FAPTA_PE_COMENZI, businessId, orderId, sistem);
    /*
     * Pe calea automata esecul e MUT (dispecerul inghite `false`), deci o comanda
     * pe care garda de reconciliere o refuza ar ramane tacit nefacturata.
     *
     * Se scrie prin `logError`, nu cu un insert propriu — vezi explicatia din
     * fgo.actions.ts: motivul invocat inainte („logError merge pe clientul de
     * cerere") nu mai e adevarat, iar insertul direct era ultimul care avea nevoie
     * de politica INSERT deschisa pe error_logs.
     */
    if ("error" in result) {
      await logError({
        action: "oblio.autoInvoiceEsuat",
        message: result.error,
        details: { orderId },
        businessId,
        severity: "critical",
      });
      return false;
    }
    return true;
  } catch (e) {
    /*
     * ⚠ Fire-and-forget ramane: nu se arunca niciodata, ca actualizarea comenzii sa nu cada din
     * cauza facturarii. Dar `catch {}` gol inghitea si defectele NOASTRE (o coloana lipsa, un tip
     * gresit), iar simptomul era acelasi ca la un magazin fara facturare automata: nimic.
     *
     * ⚠ Acelasi defect era in TOATE TREI casele. La SmartBill s-a reparat in aceeasi zi; proba
     * comuna `facturarea-automata-nu-inghite-defecte.test.ts` le apara pe toate si cade daca apare
     * a patra casa scrisa la fel.
     */
    await logError({
      action: "oblio.autoInvoiceCazut",
      message: `Facturarea automata a picat pentru comanda ${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      details: { orderId },
      businessId,
      severity: "critical",
    }).catch(() => {});
    return false;
  }
}

export async function generateOblioProforma(
  businessId: string,
  orderId: string,
): Promise<{ number: string; series: string } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order, pricesIncludeVat, vatEnabled, vatRate } = ctx;

  if (!config.series_proforma?.trim()) return { error: "Seria pentru proforma nu este configurata in Oblio" };

  const orderData = order as typeof order & { oblio_proforma_number?: string | null };
  if (orderData.oblio_proforma_number) return { error: "Proforma Oblio a fost deja generata" };

  try {
    const token = await getOblioToken(config.client_id, config.client_secret);
    /* ⚠ Cotele DISTINCTE ale liniilor, ca sa se rezolve cate un nume pentru fiecare. La o
       singura cota lista are un element si totul iese ca pana acum. */
    const { vat, vatName, numePeCota, fiaraFaraNume } = await regimSiNume(
      token, config, order, { vatEnabled, vatRate, pricesIncludeVat },
      coteleLiniilor((order as { items?: unknown }).items).cote,
    );
    // Proforma nu se storneaza niciodata (se anuleaza, prin `cancelOblioProforma`,
    // care ii goleste numarul), deci slotul ei nu inlocuieste vreun document.
    const data = await buildInvoiceData(config, order, config.series_proforma, vat, vatName, numePeCota, fiaraFaraNume, { supabase, businessId }, { poateEmite: true });
    // O proforma gresita e sursa unei facturi gresite, deci trece prin aceeasi garda.
    if ("error" in data) return { error: data.error };
    // Proforma nu are incasare si nu se trimite in SPV (nu e document fiscal).
    /* ⚠ Si `sendEmail` se scoate, ca si `spvExtern`: butonul din configurare spune „factura pe
       email", iar o proforma trimisa in locul ei ar fi alt lucru decat a cerut omul. */
    const { collect: _collect, spvExtern: _spv, sendEmail: _mail, ...proformaData } = data;
    // `idempotencyKey` din `buildInvoiceData` contine seria proformei, deci nu se
    // ciocneste cu factura. Registrul adauga oprirea inainte de apel si adoptarea.
    const r = await cuRegistru(
      createAdminClient(),
      { businessId, orderId, fel: "proforma", furnizor: "oblio", cheie: cheieOperatie("proforma", "oblio", orderId) },
      async () => {
        const rezultat = await createOblioDoc(token, "proforma", proformaData as OblioInvoiceData);
        return {
          referinta: rezultat.number,
          detalii: { serie: rezultat.seriesName, link: rezultat.link ?? null },
          valoare: rezultat,
        };
      },
      verdictFurnizor,
    );

    if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };
    const dPr = r.fel === "deja" ? (r.detalii as { serie?: string; link?: string | null } | null) : null;
    const result = r.fel === "facut"
      ? r.valoare
      : { number: r.referinta ?? "", seriesName: dPr?.serie ?? "", link: dPr?.link ?? null };

    const { data: randuriProforma, error: eProforma } = await supabase.from("orders").update({
      oblio_proforma_number: result.number,
      oblio_proforma_series: result.seriesName,
      oblio_proforma_link: result.link ?? null,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    // Proforma orfana la furnizor = conversia in factura n-o mai gaseste.
    await verificaLegaturaDocumentului({
      actiune: "oblio.proforma", document: `${result.seriesName} ${result.number}`,
      orderId, businessId, eroare: eProforma, randuri: randuriProforma,
    });

    return { number: result.number, series: result.seriesName };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function stornoOblioInvoice(
  businessId: string,
  orderId: string,
): Promise<{ number: string; series: string } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & {
    oblio_invoice_number?: string | null;
    oblio_invoice_series?: string | null;
    oblio_storno_number?: string | null;
  };

  if (!orderData.oblio_invoice_number || !orderData.oblio_invoice_series) {
    return { error: "Nu exista factura Oblio pentru aceasta comanda" };
  }
  if (orderData.oblio_storno_number) return { error: "Factura a fost deja stornata" };

  try {
    const token = await getOblioToken(config.client_id, config.client_secret);

    // Create storno invoice via referenceDocument
    const today = ziuaCalendaristica();
    // Stornul trebuie sa poarte ACELASI titular ca factura pe care o anuleaza.
    // Cu `order.customer_name`, o factura emisa pe „SC Exemplu SRL" primea o nota
    // de credit pe „Ion Popescu", persoana de contact — doua documente care nu se
    // inchid unul pe altul in contabilitate si nici in SPV.
    const parteStorno = invoiceParty(order, order.shipping_address as ShippingAddress | null);
    const stornoData: OblioInvoiceData = {
      cif: config.cif,
      client: {
        name: parteStorno.name,
        ...(parteStorno.vatCode ? { cif: parteStorno.vatCode } : {}),
        ...(parteStorno.regCom ? { rc: parteStorno.regCom } : {}),
        vatPayer: parteStorno.vatPayer,
        save: 0,
      },
      issueDate: today,
      seriesName: config.series_invoice,
      language: "RO",
      precision: 2,
      currency: "RON",
      products: [],
      referenceDocument: {
        type: "Factura",
        refund: 1,
        seriesName: orderData.oblio_invoice_series,
        number: orderData.oblio_invoice_number,
      },
      mentions: `Storno comanda ${order.order_number}`,
      internalNote: `Storno comanda ${order.order_number}`,
      /*
       * ⚠ CHEIA DE IDEMPOTENTA LIPSEA CHIAR AICI.
       *
       * Emiterea obisnuita o primeste din `buildInvoiceData` (linia 369), dar
       * `stornoData` e construit de mana si o omitea — deci storno-ul era singurul
       * document Oblio fara plasa la furnizor, la o casa care ALTFEL o are peste
       * tot. Iar o nota de credit dubla nu inseamna „bani pierduti": inseamna
       * creditare dubla in contabilitate si in SPV.
       *
       * Cheia se leaga de FACTURA anulata, nu de comanda: dupa o reemitere
       * legitima, factura noua are alt numar, deci si stornoul ei alta cheie.
       */
      idempotencyKey: `${config.cif}-storno-${orderData.oblio_invoice_series}-${orderData.oblio_invoice_number}`,
      // Stornul urmeaza factura in SPV: daca originala a fost trimisa, si creditul
      // trebuie trimis (e-Factura).
      ...(config.send_to_spv ? { spvExtern: 1 as const } : {}),
      /* Stornul urmeaza si aici factura: daca ea n-a descarcat stocul, nici
         creditul ei n-are ce sa puna la loc. */
      ...(config.no_stock ? { useStock: 0 as const } : {}),
    };

    const r = await cuRegistru(
      createAdminClient(),
      {
        businessId,
        orderId,
        fel: "storno",
        furnizor: "oblio",
        cheie: cheieOperatie("storno", "oblio",
          `${orderData.oblio_invoice_series}-${orderData.oblio_invoice_number}`),
      },
      async () => {
        const rezultat = await createOblioDoc(token, "invoice", stornoData);
        return {
          referinta: rezultat.number,
          detalii: { serie: rezultat.seriesName, link: rezultat.link ?? null, data: stornoData.issueDate ?? null },
          valoare: rezultat,
        };
      },
      // `oblioReq` marcheaza singur refuzul (status 4xx in CORP, nu in HTTP).
      verdictFurnizor,
    );

    if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };

    const d = r.fel === "deja"
      ? (r.detalii as { serie?: string; link?: string | null } | null)
      : null;
    const numar = r.fel === "facut" ? r.valoare.number : (r.referinta ?? "");
    const serie = r.fel === "facut" ? r.valoare.seriesName : (d?.serie ?? "");
    const link = r.fel === "facut" ? (r.valoare.link ?? null) : (d?.link ?? null);

    const { error: eScriere, data: randuri } = await supabase.from("orders").update({
      oblio_storno_number: numar,
      oblio_storno_series: serie,
      oblio_storno_link: link,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).select("id");

    // Nota de credit exista la Oblio. O eroare acum l-ar trimite pe om sa apese
    // din nou; registrul a inregistrat deja operatia, deci a doua apasare o adopta.
    if (eScriere || !randuri || randuri.length === 0) {
      await logError({
        action: "oblio.storno",
        message: `Storno Oblio emis (${serie} ${numar}), dar comanda NU s-a actualizat: ${eScriere?.message ?? "niciun rand modificat"}`,
        details: { orderId, businessId, factura: orderData.oblio_invoice_number, code: eScriere?.code },
        businessId,
        severity: "critical",
      });
    }

    return { number: numar, series: serie };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function cancelOblioProforma(
  businessId: string,
  orderId: string,
): Promise<{ success: true } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & {
    oblio_proforma_number?: string | null;
    oblio_proforma_series?: string | null;
    oblio_invoice_number?: string | null;
  };

  if (!orderData.oblio_proforma_number || !orderData.oblio_proforma_series) {
    return { error: "Nu exista proforma Oblio pentru aceasta comanda" };
  }
  if (orderData.oblio_invoice_number) {
    return { error: "Nu se poate anula proforma dupa ce a fost emisa factura" };
  }

  try {
    const token = await getOblioToken(config.client_id, config.client_secret);
    await cancelOblioDoc(token, "proforma", config.cif, orderData.oblio_proforma_series, orderData.oblio_proforma_number);

    const { data: randuriAnulareProforma, error: eAnulareProforma } = await supabase.from("orders").update({
      oblio_proforma_number: null,
      oblio_proforma_series: null,
      // `oblio_proforma_link` ramanea pe loc, deci randul pastra un link catre un
      // document ANULAT. Se goleste odata cu numarul.
      oblio_proforma_link: null,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    /*
     * Scrierea se verifica, dar eliberarea slotului de mai jos ramane
     * NECONDITIONATA — si e important in ce ordine se citeste asta.
     *
     * Daca eliberarea ar depinde de reusita scrierii, randul ar ramane `reusit` cu
     * un document MORT, iar `legaturaVie` nu l-ar prinde: ea intreaba „mai poarta
     * comanda referinta?", si raspunsul e DA tocmai fiindca scrierea a picat. Prima
     * emitere de dupa ar intra pe „adopta" si ar scrie inapoi documentul ANULAT.
     * Deci se elibereaza oricum, iar despre coloanele ramase se STRIGA.
     */
    if (eAnulareProforma || !randuriAnulareProforma || randuriAnulareProforma.length === 0) {
      await logError({
        action: "oblio.anulareProforma",
        message: `Proforma Oblio a fost anulata la furnizor, dar coloanele comenzii NU s-au golit: ${eAnulareProforma?.message ?? "niciun rand modificat"}`,
        details: { orderId, businessId, code: eAnulareProforma?.code },
        businessId, severity: "critical",
      });
    }

    // Fara eliberare, o proforma noua ar fi „adoptat" chiar pe cea anulata.
    const eliberat = await marcheazaAnulata(
      createAdminClient(), businessId, cheieOperatie("proforma", "oblio", orderId));
    if (!eliberat) {
      await logError({
        action: "oblio.cancelProforma",
        message: "Proforma Oblio anulata, dar slotul din registru NU s-a eliberat. Urmatoarea proforma pe aceasta comanda va fi refuzata.",
        details: { orderId, businessId, proforma: orderData.oblio_proforma_number },
        businessId,
        severity: "critical",
      });
    }

    return { success: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
