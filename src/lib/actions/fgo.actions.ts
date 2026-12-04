"use server";

import { MESAJ_PROCESATA_IN_BASELINKER, MESAJ_PROCESATA_IN_EASYSALES, procesataInBaseLinker, procesataInEasySales } from "@/lib/orders/origin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ziuaCalendaristica, ziuaPlus } from "@/lib/billing/ziua-facturii";
import { sagaPermiteReemiterea } from "@/lib/saga/server";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { secretDinConfig } from "@/lib/integrari/secret-server";
import { clientFacturare, eSistem, type SistemClient } from "@/lib/invoicing-context";
import { logError } from "@/lib/error-logger";
import { verificaLegaturaDocumentului } from "@/lib/invoicing-legatura";
import { cheieOperatie, cuRegistru, marcheazaAnulata } from "@/lib/operatii/registru";
import { verdictFurnizor } from "@/lib/operatii/eroare-furnizor";
import { invoiceParty } from "@/lib/billing/invoice-party";
import { cheieDocument, slotFacturare } from "@/lib/billing/refacturare";
import { invoiceVat } from "@/lib/billing/invoice-vat";
import { planulCotelor } from "@/lib/billing/cote-pe-linii";
import { codSiNatura } from "@/lib/billing/invoice-lines";
import { fetchSkuMap, type SursaCoduri } from "@/lib/billing/sku-map";
import { liniiFgo, mesajRefuz, pretDeDocument, reconciliazaComanda } from "@/lib/billing/reconcile";

import { autoInvoiceTriggerMatches } from "@/lib/invoicing";
import { liniaAdresei } from "@/lib/orders/adresa";
import {
  createFgoInvoice,
  stornoFgoInvoice,
  cancelFgoInvoice,
  printFgoInvoice,
  testFgoConnection,
  type FgoConfig,
  type FgoLineItem,
} from "@/lib/fgo";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { ORICE_FAPTA_PE_COMENZI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("fGO");

// ─── Helpers ──────────────────────────────────────────────────────────────────

type OrderItem = { name: string; price: number; quantity: number; product_id?: string };
type ShippingAddress = {
  county?: string;
  city?: string;
  address?: string;
  street?: string;
};

/** Vezi `getConfigAndOrder` din oblio.actions.ts pentru rolul lui `sistem`. */
async function getConfigAndOrder(cerinta: Cerinta, businessId: string, orderId: string, sistem?: SistemClient) {
  const supabase = await clientFacturare(sistem);
  if (!eSistem(sistem)) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { error: "Neautorizat" as const };

    const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
    if (!biz) return { error: "Acces interzis" as const };
  }

  // `fgo_config` se citeste separat, cu SERVICE ROLE. Pe calea manuala
  // `clientFacturare` intoarce clientul utilizatorului, iar pentru `authenticated`
  // vederea store_settings nu mai decripteaza: `private_key` ar fi ajuns
  // `enc.v1.…`, adica hash-ul de autentificare fGO calculat pe o cheie gresita.
  // Cotele de TVA si comanda NU sunt secrete si raman pe clientul de mai sus.
  // Proprietarul e verificat mai sus (manual) sau e serverul insusi.
  const admin = createAdminClient();
  const [{ data: settings, error: eSetari }, { data: secrete }, { data: order }] = await Promise.all([
    supabase.from("store_settings")
      .select("vat_enabled, vat_rate, prices_include_vat")
      .eq("business_id", businessId).single(),
    admin.from("store_settings").select("fgo_config").eq("business_id", businessId).single(),
    supabase.from("orders").select("*").eq("id", orderId).eq("business_id", businessId).single(),
  ]);

  if (!order) return { error: "Comanda negasita" as const };
  /* ⚠ TVA-ul magazinului NECITIT nu e „fara TVA”: cazut pe `vat_enabled: false`, liniile ar fi
     plecat cu 0%, iar reconcilierea pe brut tot ar fi trecut. Un document fiscal gresit nu se
     retrage, se storneaza; deci se opreste aici. */
  if (eSetari || !settings) return { error: "Setările de TVA ale magazinului nu s-au putut citi. Încearcă din nou." as const };

  const config = secrete?.fgo_config as FgoConfig | null;
  if (!config?.enabled || !config.cod_unic || !config.private_key || !config.serie) {
    return { error: "fGO nu este configurat complet" as const };
  }

  return {
    supabase,
    config,
    order,
    vatEnabled: settings?.vat_enabled ?? false,
    vatRate: settings?.vat_rate ?? 19,
    pricesIncludeVat: settings?.prices_include_vat ?? false,
  };
}

async function buildItems(
  sursa: SursaCoduri,
  order: {
    items: unknown;
    shipping_cost: unknown;
    discount_amount: unknown;
    discount_code: string | null;
    card_discount_amount?: unknown;
    cod_discount_amount?: unknown;
    cod_fee_amount?: unknown;
    total: unknown;
    subtotal: unknown;
    /** Cota INGHETATA la vanzare. Are prioritate fata de cea din setarile de azi. */
    vat_rate?: unknown;
    vat_amount?: unknown;
    order_number?: string | number;
    payment_status?: string | null;
  },
  vatEnabled: boolean,
  vatRate: number,
  pricesIncludeVat: boolean,
): Promise<FgoLineItem[] | { error: string }> {
  const items = (order.items as OrderItem[]) ?? [];
  const skus = await fetchSkuMap(sursa.supabase, sursa.businessId, items, (m) =>
    logError({ action: "billing.skuMap", message: m.message, details: { ...m.details, casa: "fgo" }, severity: "warning" }));
  // Cota si regimul vin din regula COMUNA celor trei case de facturare. Pana acum
  // fGO lua cota din setarile magazinului CITITE AZI si nu se uita niciodata la
  // `orders.vat_rate`: o comanda veche facturata dupa o schimbare de cota iesea cu
  // cota noua, adica pe alte cifre decat cele incasate de la client.
  const vat = invoiceVat(order, { vat_enabled: vatEnabled, vat_rate: vatRate, prices_include_vat: pricesIncludeVat });
  const effectiveVat = vat.rate;

  /*
   * fGO cere PretUnitar FARA TVA; daca sumele comenzii contin deja TVA, se extrage netul.
   * `pretDeDocument`: fGO taie oricum la doi bani la serializare (`fgo.ts`), dar taiat aici, garda
   * de reconciliere compara chiar numarul care pleaca.
   *
   * ═══ ⚠ SI SE IMPARTE LA COTA LINIEI, NU LA CEA A DOCUMENTULUI (09.09.2026) ═══
   *
   * Aici era `vat.rate`, unul singur. Pe o comanda cu 11% si 21% asta insemna ca liniile de 11%
   * plecau cu netul calculat la 21%: pretul scade cu vreo noua procente, TACUT, iar garda de
   * reconciliere le certifica fiindca lucreaza tot pe baza neta. Adica exact tiparul de care ne
   * temem cel mai mult: un document fiscal gresit pe care nimic nu-l contrazice.
   */
  const toNet = (gross: number, cota: number) =>
    pretDeDocument(vat.taxIncluded && cota > 0 ? gross / (1 + cota / 100) : gross);

  /*
   * Grupele de cota ale comenzii, si impartirea sumelor care n-au cota proprie in baza. La o
   * singura cota (adica la orice comanda din magazin) totul de mai jos se comporta EXACT ca pana
   * acum: `peGrupe` intoarce suma intreaga, pe chiar cota documentului, iar `toNet` primeste
   * chiar `effectiveVat`. Vezi `planulCotelor`, unde socoteala e si probata pe valori.
   */
  const { grupe, amestecate, peGrupe, numeCuCota, tvaDinTotal, cotaLiniei } = planulCotelor(order.items, effectiveVat);
  /** Cota liniei de ajustare: cea cu valoarea cea mai mare, ca sa mustre cel mai putin. */
  const cotaAjustarii = grupe.reduce((a, g) => (g.valoare > a.valoare ? g : a), grupe[0] ?? { cota: effectiveVat, valoare: 0 }).cota;
  /** TVA-ul continut in `orders.total`, socotit pe grupe, cu tot cu sumele care se impart. */
  const tvaContinutulComenzii = () => tvaDinTotal({
    transport: order.shipping_cost,
    taxaRamburs: order.cod_fee_amount,
    reduceri: [order.discount_amount, order.card_discount_amount, order.cod_discount_amount],
  });

  const lineItems: FgoLineItem[] = items.map(item => {
    // fGO n-are natura de linie in model (`FgoLineItem` nu are camp de tip, iar
    // `Tip` se pune doar la „Discount"), deci de aici se foloseste doar codul.
    const { code } = codSiNatura(item, skus);
    const cota = cotaLiniei(item);
    return {
      name: item.name,
      quantity: item.quantity,
      unitPrice: toNet(item.price, cota),
      vatRate: cota,
      unit: "BUC",
      ...(code ? { code } : {}),
    };
  });

  const shippingCost = Number(order.shipping_cost);
  if (shippingCost > 0) {
    /*
     * ⚠ TRANSPORTUL NU ARE COTA PROPRIE nicaieri in baza: `orders` are doar `vat_rate` si
     * `vat_amount`. Cu cote amestecate se imparte proportional cu marfa pe care o duce — asta e si
     * practica: transportul urmeaza regimul bunurilor livrate.
     */
    for (const [cota, valoare] of peGrupe(shippingCost)) {
      lineItems.push({
        name: numeCuCota("Transport", cota),
        quantity: 1,
        unitPrice: toNet(valoare, cota),
        vatRate: cota,
        unit: "BUC",
      });
    }
  }

  // Reducerile = linii Tip "Discount" (mecanismul documentat fGO), cu valoarea
  // neta pozitiva; fGO le scade (baza + TVA) din total.
  const discountAmount = Number(order.discount_amount);
  if (discountAmount > 0) {
    /*
     * ⚠ REDUCEREA SE SPARGE PE COTE, si asta e locul in care socoteala se poate rupe TACUT. O
     * reducere de 100 de lei peste linii de 11% si 21% nu are o cota a ei: ea micsoreaza baza
     * fiecarei grupe. Pusa intreaga pe una singura, TVA-ul reducerii iese gresit — si cu semn OPUS
     * fata de eroarea de pe linii, deci totalul poate parea corect in timp ce defalcarea de TVA e
     * gresita. Nici comerciantul, nici garda de reconciliere n-o vad.
     */
    for (const [cota, valoare] of peGrupe(discountAmount)) {
      lineItems.push({
        name: numeCuCota(`Discount${order.discount_code ? ` (${order.discount_code})` : ""}`, cota),
        quantity: 1,
        unitPrice: toNet(valoare, cota),
        vatRate: cota,
        unit: "BUC",
        isDiscount: true,
      });
    }
  }

  // Reducerea la plata online e deja scazuta din orders.total la plasare; fara
  // linia asta factura ar iesi mai mare decat totalul comenzii.
  const cardDiscount = Number(order.card_discount_amount);
  if (cardDiscount > 0) {
    for (const [cota, valoare] of peGrupe(cardDiscount)) {
      lineItems.push({
        name: numeCuCota("Reducere plata online", cota),
        quantity: 1,
        unitPrice: toNet(valoare, cota),
        vatRate: cota,
        unit: "BUC",
        isDiscount: true,
      });
    }
  }
  // Reducerea la plata ramburs — aceeasi logica, linie de discount separata.
  const codDiscount = Number(order.cod_discount_amount);
  if (codDiscount > 0) {
    for (const [cota, valoare] of peGrupe(codDiscount)) {
      lineItems.push({
        name: numeCuCota("Reducere plata ramburs", cota),
        quantity: 1,
        unitPrice: toNet(valoare, cota),
        vatRate: cota,
        unit: "BUC",
        isDiscount: true,
      });
    }
  }
  // Taxa de ramburs e adunata in total: articol obisnuit, nu discount.
  const codFee = Number(order.cod_fee_amount);
  if (codFee > 0) {
    for (const [cota, valoare] of peGrupe(codFee)) {
      lineItems.push({
        name: numeCuCota("Taxa plata ramburs", cota),
        quantity: 1,
        unitPrice: toNet(valoare, cota),
        vatRate: cota,
        unit: "BUC",
      });
    }
  }

  /*
   * Suma liniilor trebuie sa dea chiar `orders.total`. La fGO preturile sunt NETE
   * si rotunjite pe unitate, deci la cantitati mari diferenta de rotunjire urca
   * legitim (0,24 lei la 50 de bucati): garda o modeleaza si o absoarbe, in loc
   * sa refuze o comanda buna. Vezi `reconcile.ts`.
   */
  // `liniiNete`: fGO cere pretul FARA TVA si il converteste chiar el mai sus, deci
  // liniile lui nu sunt in aceeasi unitate cu `orders.total`.
  /*
   * ⚠ CU COTE AMESTECATE, TVA-UL CONTINUT SE DA SOCOTIT. Garda aduce `orders.total` in unitatea
   * liniilor impartind la o singura cota; pe 11% si 21% nu exista un asemenea numar. Pe doua linii
   * de 100 de lei, impartirea la 21% da 165,29 in loc de 172,73 — sapte lei si patruzeci si patru
   * de bani, adica un refuz al documentului CORECT. Vezi proba din `cote-pe-linii.test.ts`.
   *
   * ⚠ Se da NUMAI cand cotele difera: pe drumul de pana acum garda ramane bit cu bit ce era.
   */
  const rec = reconciliazaComanda(liniiFgo(lineItems), order, vat, {
    liniiNete: true,
    ...(amestecate && vat.taxIncluded ? { tvaContinutInTotal: tvaContinutulComenzii() } : {}),
  });
  if (rec.fel === "refuz") {
    return { error: mesajRefuz(rec, order.order_number ?? "", order.payment_status === "paid") };
  }
  /*
   * Restul de un ban care poate ramane pe BRUT, spus pe fata in loc sa fie tacut.
   *
   * fGO cere pret NET si reconstruieste el brutul inmultind inapoi. Reconstructia
   * pierde: netul se taie la doi bani INAINTE sa se aplice cota, deci vreo sasea
   * parte din totalurile brute nici nu se pot scrie pe o factura fGO — 100,00 lei
   * la 21% se desface in 82,64 + 17,35 = 99,99, si nu exista pret unitar care sa
   * dea 100,00. Nicio linie de ajustare nu ajuta: pasul ei, dus in brut, e de
   * 1,21 bani.
   *
   * Garda certifica baza NETA, deci pana acum diferenta asta pleca fara ca cineva
   * sa afle. Nu se poate repara — e o limita a formatului — dar se poate VEDEA,
   * si atunci comerciantul stie de ce factura difera de comanda cu un ban.
   */
  if (vat.taxIncluded && vat.rate > 0) {
    /*
     * ⚠ RECONSTRUCTIA SE FACE PE LINIE, cu cota EI. Cu o singura inmultire peste tot netul, o
     * comanda cu cote amestecate ar fi parut ca iese cu lei intregi pe langa, si avertismentul —
     * care exista tocmai ca sa spuna adevarul despre un ban — ar fi strigat despre o eroare
     * inventata de el insusi.
     */
    const brutReconstruit = Math.round(lineItems.reduce((s, i) => {
      const linie = pretDeDocument(Number(i.unitPrice) || 0) * (Number(i.quantity) || 0);
      return s + linie * (1 + (Number(i.vatRate) || 0) / 100) * (i.isDiscount ? -1 : 1);
    }, 0) * 100) / 100;
    const totalComanda = Math.round((Number(order.total) || 0) * 100) / 100;
    if (Math.abs(brutReconstruit - totalComanda) >= 0.01) {
      logError({
        action: "fgo.brutNereprezentabil",
        message: `Factura fGO va iesi pe ${brutReconstruit.toFixed(2)} in loc de ${totalComanda.toFixed(2)}`,
        details: { businessId: sursa.businessId, comanda: String(order.order_number ?? ""), diferenta: Math.round((brutReconstruit - totalComanda) * 100) / 100 },
        severity: "info",
      });
    }
  }

  if (rec.fel === "ajustare") {
    lineItems.push({
      name: "Ajustare rotunjire",
      quantity: 1,
      unitPrice: Math.abs(rec.delta),
      /* ⚠ Pe cota cu valoarea cea mai mare: ajustarea e de cativa bani, iar acolo mustra cel mai
         putin. Vezi `cotaDominanta` din `cote-pe-linii.ts`. */
      vatRate: cotaAjustarii,
      unit: "BUC",
      // fGO n-are linii cu valoare negativa: o ajustare in minus e „Discount".
      ...(rec.delta < 0 ? { isDiscount: true as const } : {}),
    });
  }

  return lineItems;
}

// ─── Config actions ───────────────────────────────────────────────────────────

export async function saveFgoConfig(
  businessId: string,
  config: FgoConfig,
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
    .from("store_settings").select("fgo_config").eq("business_id", businessId).maybeSingle();
  const configFinal = pastreazaSecretele("fgo_config", config, vechi?.fgo_config);

  const { error } = await supabase.from("store_settings").update({
    fgo_config: configFinal as unknown as import("@/types/database.types").Json,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

export async function disconnectFgo(
  businessId: string,
): Promise<{ success: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "integrari.administreaza");
  if (!biz) return { error: "Business negasit" };

  const { error } = await supabase.from("store_settings").update({
    fgo_config: null,
    updated_at: new Date().toISOString(),
  }).eq("business_id", businessId);

  if (error) return { error: error.message };
  return { success: true };
}

/*
 * Cheia privata vine din BAZA cand formularul o trimite goala.
 *
 * Formularul primeste `private_key` MASCAT (gol) — vezi `mascheazaConfig` — si
 * butonul „Testeaza conexiunea" e activ tocmai cand cheia e deja salvata
 * (`secretulEsteSalvat` in FgoConfigClient). Pana la 15.08.2026, configul pleca
 * de aici direct la `testFgoConnection`, deci pentru un comerciant DEJA configurat
 * care nu-si retasteaza cheia proba se facea cu cheia GOALA. Nu s-a vazut fiindca
 * proba nu era autentificata deloc si raspundea „reusit" oricum. Oblio face corect
 * acelasi lucru prin `secretDinConfig` (oblio.actions.ts).
 *
 * `secretDinConfig` da intaietate valorii din formular — asa se poate proba o cheie
 * NOUA inainte de salvare — si abia cand vine goala cade pe cea din baza, dupa ce
 * dovedeste proprietatea magazinului.
 */
export async function testFgoConfig(
  businessId: string,
  config: FgoConfig,
): Promise<{ ok: true } | { error: string }> {
  const cheie = await secretDinConfig(businessId, "fgo_config", "private_key", config.private_key);
  if (!cheie) return { error: "Completeaza cheia privata fGO." };
  if (!config.cod_unic?.trim()) return { error: "Completeaza CUI-ul firmei." };

  const result = await testFgoConnection({ ...config, private_key: cheie });
  if (!result.ok) return { error: result.error };
  return { ok: true };
}

// ─── Document actions ─────────────────────────────────────────────────────────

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
      .from("store_settings").select("fgo_config").eq("business_id", businessId).single();
    const config = settings?.fgo_config as FgoConfig | null;
    if (!config?.enabled || !config.auto_invoice) return false;
    if (!autoInvoiceTriggerMatches(config.auto_invoice_trigger, newStatus, newPaymentStatus)) return false;

    /*
     * ═══ ⚠⚠ FACTURARE AUTOMATA CU MODUL DE TESTARE PORNIT (16.09.2026) ═══
     *
     * Nu se opreste: sandbox-ul exista tocmai ca sa se poata proba si drumul automat, iar un refuz
     * de aici l-ar face de neprobat. Dar se SPUNE, si o singura data e prea putin: fiecare comanda
     * primeste un document care arata a factura si nu e una fiscala.
     *
     * ⚠ Calea asta n-are niciun om in fata. Pe cea manuala, ecranul avertizeaza la fiecare
     * apasare; aici, fara randul de mai jos, un magazin ar putea aduna luni intregi de „facturi"
     * de test fara ca nimeni sa se uite vreodata.
     *
     * ⚠ Masurat pe 16.09.2026: `itp-blk` are `sandbox: true` si trei facturi emise pe
     * `testuat.fgo.ro`, toate stornate. Acolo automatul era stins; la altul, n-ar fi.
     */
    if (config.sandbox) {
      await logError({
        action: "fgo.facturaAutomataInTestare",
        message:
          `Comanda ${orderId}: fGO factureaza automat cu MODUL DE TESTARE pornit, deci documentul `
          + "emis NU e fiscal si nu se poate trimite la marketplace. Opreste modul de testare din "
          + "configurarea fGO.",
        details: { orderId },
        businessId,
        severity: "critical",
      }).catch(() => {});
    }

    const result = await emiteFacturaFgo(ORICE_FAPTA_PE_COMENZI, businessId, orderId, sistem);
    /*
     * Pe calea automata esecul e MUT (dispecerul inghite `false`), deci o comanda
     * pe care garda de reconciliere o refuza ar ramane tacit nefacturata.
     *
     * Se scrie prin `logError`, nu cu un insert propriu. Motivul din comentariul
     * de dinainte („logError merge pe clientul de cerere, iar aici nu exista
     * sesiune") nu mai era adevarat: `logError` foloseste de mult clientul de
     * SISTEM. Insertul direct ramasese ultimul scriitor care trece prin RLS, deci
     * singurul motiv pentru care politica de INSERT `TO authenticated WITH CHECK
     * (true)` mai trebuia sa existe — iar ea lasa orice comerciant sa scrie
     * incidente CRITICE pe seama altui magazin, direct prin PostgREST.
     */
    if ("error" in result) {
      await logError({
        action: "fgo.autoInvoiceEsuat",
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
      action: "fgo.autoInvoiceCazut",
      message: `Facturarea automata a picat pentru comanda ${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      details: { orderId },
      businessId,
      severity: "critical",
    }).catch(() => {});
    return false;
  }
}

export async function generateFgoInvoice(
  businessId: string,
  orderId: string,
  sistem?: SistemClient,
): Promise<{ number: string; series: string; link: string } | { error: string }> {
  return emiteFacturaFgo("comenzi.facturi", businessId, orderId, sistem);
}

/*
 * Emiterea propriu-zisa. `cerinta` vine de la cel care cheama: butonul din panou cere `comenzi.facturi`, iar
 * facturarea automata trece cu orice fapta pe comanda (`ORICE_FAPTA_PE_COMENZI`): e automatizarea magazinului,
 * nu hotararea omului care a schimbat starea comenzii. Nu e exportata, deci nu se poate chema din browser cu o
 * cerinta mai slaba.
 */
async function emiteFacturaFgo(
  cerinta: Cerinta,
  businessId: string,
  orderId: string,
  sistem?: SistemClient,
): Promise<{ number: string; series: string; link: string } | { error: string }> {
  const ctx = await getConfigAndOrder(cerinta, businessId, orderId, sistem);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order, vatEnabled, vatRate, pricesIncludeVat } = ctx;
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
    fgo_invoice_number?: string | null;
    fgo_storno_number?: string | null;
  };
  // Slotul e ocupat doar cat timp exista o factura FARA storno. Dupa storno,
  // factura e desfiintata fiscal si comanda e din nou facturabila. Vezi
  // `billing/refacturare.ts`: doua din cele 7 comenzi blocate definitiv in
  // productie sunt chiar aici, la itp-blk, si sunt marfa vie (`pending`, `confirmed`).
  const slot = slotFacturare({
    casa: "fGO",
    factura: orderData.fgo_invoice_number,
    storno: orderData.fgo_storno_number,
  });
  if (!slot.poateEmite) return { error: slot.mesaj };
  /* SAGA: refacturarea dupa storno asteapta pana pleaca in contabilitate si stornarea facturii
     inlocuite (`sagaPermiteReemiterea`); altfel acolo ar ramane factura veche, neanulata. */
  if (slot.inlocuieste) {
    const saga = await sagaPermiteReemiterea(createAdminClient(), businessId, orderId);
    if (!saga.ok) return { error: saga.mesaj };
  }

  try {
    const addr = order.shipping_address as ShippingAddress | null;
    const items = await buildItems({ supabase, businessId }, order, vatEnabled, vatRate, pricesIncludeVat);
    // Comanda care nu se reconciliaza NU se factureaza. Vezi `reconcile.ts`.
    if ("error" in items) return { error: items.error };

    const dueDays = Math.floor(Number(config.due_days) || 0);
    const dueDate = dueDays > 0
      ? ziuaPlus(ziuaCalendaristica(), dueDays)
      : undefined;

    // fGO avea de la inceput `tip` si `codUnic` in tip; doar nu i se trimitea
    // nimic pe ele.
    const parte = invoiceParty(order, { ...addr, address: liniaAdresei(addr) || null });

    /*
     * fGO are `IdExtern` -> 409, deci duplicatul e blocat LA FURNIZOR — dar exact
     * asta produce fundatura documentata mai jos (fgo.actions.ts, `cancelFgo...`):
     * daca scrierea locala se pierde, factura exista, randul n-o stie, si orice
     * reincercare ia 409 la nesfarsit. Registrul retine numarul si reface legatura
     * fara sa mai cheme fGO. Aceeasi cheie cu slot ca la celelalte doua case.
     */
    const r = await cuRegistru(
      createAdminClient(),
      {
        businessId, orderId, fel: "factura", furnizor: "fgo",
        cheie: cheieOperatie("factura", "fgo", cheieDocument(orderId, slot)),
      },
      async () => {
        const rezultat = await createFgoInvoice(
          config,
          parte.name,
          {
            judet: parte.county ?? undefined,
            localitate: parte.city ?? undefined,
            adresa: parte.address ?? undefined,
            email: order.customer_email ?? undefined,
            telefon: order.customer_phone,
            tip: parte.isCompany ? "PJ" : "PF",
            codUnic: parte.vatCode ?? undefined,
          },
          items,
          {
            dueDate,
            // fGO refuza cu 409 un al doilea document pe acelasi `IdExtern`, iar fara
            // camp de mentiuni in model, sufixul cu numarul notei de credit e si
            // singura urma pe document a facturii pe care o inlocuieste.
            idExtern: order.order_number
              ? cheieDocument(String(order.order_number), slot)
              : undefined,
          },
        );
        return {
          referinta: rezultat.Numar,
          detalii: { serie: rezultat.Serie, link: rezultat.Link ?? null },
          valoare: rezultat,
        };
      },
      verdictFurnizor,
    );

    if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };
    const dFgo = r.fel === "deja" ? (r.detalii as { serie?: string; link?: string | null } | null) : null;
    const result = r.fel === "facut"
      ? r.valoare
      : { Numar: r.referinta ?? "", Serie: dFgo?.serie ?? "", Link: dFgo?.link ?? "" };

    const { data: randuriFactura, error: eFactura } = await supabase.from("orders").update({
      fgo_invoice_number: result.Numar,
      fgo_invoice_series: result.Serie,
      fgo_invoice_link: result.Link,
      // Stornul se sterge odata cu factura pe care o desfiintase: altfel a doua
      // stornare ar fi blocata de propria garda, iar ecranul ar arata factura NOUA
      // drept stornata prin nota de credit a celei vechi.
      fgo_storno_number: null,
      fgo_storno_series: null,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId).eq("business_id", businessId).select("id");
    await verificaLegaturaDocumentului({
      actiune: "fgo.factura", document: `${result.Serie} ${result.Numar}`,
      orderId, businessId, eroare: eFactura, randuri: randuriFactura,
    });

    if (slot.inlocuieste) {
      // Urma locala a perechii desfiintate. Randul comenzii tine doar documentul viu,
      // iar evidenta fiscala reala e oricum in contul fGO.
      await logError({
        action: "fgo.refacturareDupaStorno",
        message: `Comanda ${order.order_number}: factura ${result.Serie}${result.Numar} inlocuieste ${slot.inlocuieste.factura ?? "?"}, stornata prin ${slot.inlocuieste.storno}`,
        details: { orderId, ...slot.inlocuieste, facturaNoua: `${result.Serie}${result.Numar}` },
        businessId,
        severity: "info",
      });
    }

    return { number: result.Numar, series: result.Serie, link: result.Link };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function stornoFgoInvoiceAction(
  businessId: string,
  orderId: string,
): Promise<{ number: string; series: string } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & {
    fgo_invoice_number?: string | null;
    fgo_invoice_series?: string | null;
    fgo_storno_number?: string | null;
  };

  if (!orderData.fgo_invoice_number || !orderData.fgo_invoice_series) {
    return { error: "Nu exista factura fGO pentru aceasta comanda" };
  }
  if (orderData.fgo_storno_number) return { error: "Factura fGO a fost deja stornata" };

  /*
   * ⚠ De ce NU s-a adaugat `IdExtern` si aici.
   *
   * Emiterea are plasa la furnizor (`IdExtern` -> 409, fgo.actions.ts:417), iar
   * `/factura/stornare` (src/lib/fgo.ts:190-207) trimite doar CodUnic, Hash, Numar,
   * Serie si PlatformaUrl. Ar fi fost tentant sa-i strecor un `IdExtern` — dar nu
   * exista nicio dovada ca endpoint-ul il accepta, si un camp necunoscut trimis
   * unei integrari care merge poate fi respins cu totul. Se cere fGO in scris;
   * pana atunci registrul local e singurul strat, si e de ajuns.
   */
  const r = await cuRegistru(
    createAdminClient(),
    {
      businessId,
      orderId,
      fel: "storno",
      furnizor: "fgo",
      // Legata de FACTURA anulata: dupa o reemitere legitima, factura noua are alt
      // numar, deci si stornoul ei alta cheie.
      cheie: cheieOperatie("storno", "fgo",
        `${orderData.fgo_invoice_series}-${orderData.fgo_invoice_number}`),
    },
    async () => {
      const rezultat = await stornoFgoInvoice(
        config, orderData.fgo_invoice_number as string, orderData.fgo_invoice_series as string);
      return {
        referinta: rezultat.Numar,
        detalii: { serie: rezultat.Serie },
        valoare: rezultat,
      };
    },
    // `fgoPost` marcheaza singur: 4xx refuz, 409 si 5xx nesigur, `Success:false` refuz.
    verdictFurnizor,
  );

  if (r.fel === "blocat" || r.fel === "eroare") return { error: r.mesaj };

  const numar = r.fel === "facut" ? r.valoare.Numar : (r.referinta ?? "");
  const serie = r.fel === "facut"
    ? r.valoare.Serie
    : ((r.detalii as { serie?: string } | null)?.serie ?? "");

  const { error: eScriere, data: randuri } = await supabase.from("orders").update({
    fgo_storno_number: numar,
    fgo_storno_series: serie,
    updated_at: new Date().toISOString(),
  }).eq("id", orderId).select("id");

  if (eScriere || !randuri || randuri.length === 0) {
    await logError({
      action: "fgo.storno",
      message: `Storno fGO emis (${serie} ${numar}), dar comanda NU s-a actualizat: ${eScriere?.message ?? "niciun rand modificat"}`,
      details: { orderId, businessId, factura: orderData.fgo_invoice_number, code: eScriere?.code },
      businessId,
      severity: "critical",
    });
  }

  return { number: numar, series: serie };
}

export async function cancelFgoInvoiceAction(
  businessId: string,
  orderId: string,
): Promise<{ success: true } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & {
    fgo_invoice_number?: string | null;
    fgo_invoice_series?: string | null;
    fgo_storno_number?: string | null;
  };

  if (!orderData.fgo_invoice_number || !orderData.fgo_invoice_series) {
    return { error: "Nu exista factura fGO pentru aceasta comanda" };
  }
  /*
   * Anularea si stornarea sunt doua acte fiscale diferite si nu se pot suprapune.
   * Fara garda asta, o factura deja stornata putea fi si anulata, iar stergerea
   * numarului de factura lasa numarul notei de credit ORFAN pe rand — o nota care
   * nu mai anuleaza nimic. In productie nu exista niciun astfel de rand (0), fiindca
   * actiunea nu e legata azi de niciun buton; garda o inchide inainte sa fie.
   */
  if (orderData.fgo_storno_number) {
    return { error: `Factura a fost deja stornata prin ${orderData.fgo_storno_number}, deci nu mai poate fi anulata. Emite direct factura noua.` };
  }

  try {
    await cancelFgoInvoice(config, orderData.fgo_invoice_number, orderData.fgo_invoice_series);

    // RAMANE deschis: `IdExtern` al documentului anulat ramane luat la fGO, deci o
    // emitere ulterioara pe aceeasi comanda ia 409 („factura pare deja emisa").
    // Reemiterea dupa STORNO nu are problema asta — acolo numarul notei de credit e
    // discriminantul. Aici nu exista niciun numar care sa supravietuiasca anularii,
    // iar un discriminant din ceas ar strica idempotenta si ar putea emite doua
    // facturi la o simpla reincercare. Se lasa asa cat timp actiunea nu e legata de
    // niciun buton si n-a rulat niciodata in productie.
    const { data: randuriAnulare, error: eAnulare } = await supabase.from("orders").update({
      fgo_invoice_number: null,
      fgo_invoice_series: null,
      fgo_invoice_link: null,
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
    if (eAnulare || !randuriAnulare || randuriAnulare.length === 0) {
      await logError({
        action: "fgo.anulareFactura",
        message: `Factura fGO a fost anulata la furnizor, dar coloanele comenzii NU s-au golit: ${eAnulare?.message ?? "niciun rand modificat"}`,
        details: { orderId, businessId, code: eAnulare?.code },
        businessId, severity: "critical",
      });
    }

    /*
     * Slotul din registru se elibereaza odata cu coloanele.
     *
     * De cand emiterea e cheiata pe `factura:fgo:cheieDocument(orderId, slot)`, iar
     * dupa anulare `slotFacturare` intoarce `{poateEmite:true}` FARA `inlocuieste`,
     * cheia urmatoarei emiteri e IDENTICA. Fara eliberare, ea ar primi `deja` si ar
     * scrie inapoi pe comanda factura tocmai ANULATA.
     *
     * (Fundatura cu `IdExtern` descrisa mai sus ramane neschimbata — asta repara doar
     * partea locala, ca registrul sa nu adauge un al doilea blocaj peste ea.)
     */
    const eliberat = await marcheazaAnulata(
      createAdminClient(), businessId,
      cheieOperatie("factura", "fgo", cheieDocument(orderId, slotFacturare({
        casa: "fGO", factura: null, storno: orderData.fgo_storno_number,
      }))),
    );
    if (!eliberat) {
      await logError({
        action: "fgo.cancelInvoice",
        message: "Factura fGO anulata, dar slotul din registru NU s-a eliberat. Urmatoarea emitere pe aceasta comanda ar putea readuce documentul anulat.",
        details: { orderId, businessId, factura: orderData.fgo_invoice_number },
        businessId,
        severity: "critical",
      });
    }

    return { success: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function refreshFgoInvoiceLink(
  businessId: string,
  orderId: string,
): Promise<{ link: string } | { error: string }> {
  const ctx = await getConfigAndOrder("comenzi.facturi", businessId, orderId);
  if ("error" in ctx) return { error: ctx.error as string };
  const { supabase, config, order } = ctx;

  const orderData = order as typeof order & {
    fgo_invoice_number?: string | null;
    fgo_invoice_series?: string | null;
  };

  if (!orderData.fgo_invoice_number || !orderData.fgo_invoice_series) {
    return { error: "Nu exista factura fGO pentru aceasta comanda" };
  }

  try {
    const link = await printFgoInvoice(config, orderData.fgo_invoice_number, orderData.fgo_invoice_series);

    await supabase.from("orders").update({
      fgo_invoice_link: link,
      updated_at: new Date().toISOString(),
    }).eq("id", orderId);

    return { link };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
