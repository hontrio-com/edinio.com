import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { adreseFaraSlug } from "@/lib/teme/gazde-demo";
import { CheckCircle, Package, Phone, ArrowLeft, XCircle } from "lucide-react";
import { formatPrice, unitarSeInchide } from "@/lib/utils/format";
import { ConfettiEffect } from "@/components/ministore/ConfettiEffect";
import { FbPurchaseEvent } from "@/components/public/FbPurchaseEvent";
import { valoriGa4, type ValoriGa4 } from "@/lib/google-analytics/comanda-ga4";
import { StorePageShell } from "@/components/storefront/StorePageShell";
import { StorefrontThemeScope } from "@/components/storefront/StorefrontThemeScope";
import { buildChromeData, loadSearchCategories } from "@/lib/storefront/chrome-value";
import { resolveDesign } from "@/lib/storefront/design/parse";
import { radacinaCatalog } from "@/lib/storefront/design/commerce";
import type { StorePageContent } from "@/lib/storefront/store-content.types";
import type { MarketingConfig } from "@/lib/marketing-config";
import type { Metadata } from "next";
import { clientDeMarketplace } from "@/lib/orders/client-de-marketplace";
import { vanzareaEConfirmata } from "@/lib/orders/vanzare-confirmata";
import { potrivireaPentruPixel, dateDinAdresa, type DateNormalizate } from "@/lib/facebook/date-client";
import { continutComanda, titluDinNumeleLiniei, type ContinutPixel } from "@/lib/facebook/pixel-continut";
import { idOfertaDupaTitlu } from "@/lib/google-merchant/id-oferta";
import { potrivireaPentruPixelTikTok, dateDinAdresaTikTok } from "@/lib/tiktok/date-client";
import { continutTikTokComanda, type ContinutTikTok } from "@/lib/tiktok/continut";
import { utilizatorulPentruGoogle, type UtilizatorGoogle } from "@/lib/google-ads/date-client";
import { pleacaCosulAds, type CosConversie } from "@/lib/google-ads/conversie";
import { cosulComenzii, type SetariMerchantBrute } from "@/lib/google-ads/cos-comanda";
import type { ProdusVandut } from "@/lib/google-merchant/oferta-vanduta";
import { randurileInstantaneului } from "@/lib/customization/comanda";
import { ContulDupaComanda } from "@/components/storefront/cont/ContulDupaComanda";
import { setareaPermalinkurilorMagazinului } from "@/lib/storefront/permalinkuri-server";
import { ComandaTheMarketer } from "@/components/public/ComandaTheMarketer";
import { vitrinaTheMarketer, type SetariTMBrute } from "@/lib/themarketer/vitrina";
import { corpComandaFaraPersoana, liniiTM } from "@/lib/themarketer/comanda";
import { produseleLiniilor } from "@/lib/themarketer/sync";
import { culoareMagazin } from "@/lib/storefront/culoare-magazin";
import { ComandaPentruChat } from "@/components/public/ComandaPentruChat";
import { numeleMetodei } from "@/lib/cont/plata";
import { incarcaAntetMagazin, setarileDin } from "@/lib/storefront/antet-magazin";
import { vitrinaSuport, type SetariSuportBrute } from "@/lib/suport/config";
import { optinMonsterPeCerere } from "@/lib/optinmonster/vitrina";
import { VanzareOptinMonster } from "@/components/public/VanzareOptinMonster";
import { parseCookieBannerConfig } from "@/lib/cookie-consent";
import { RUTA_PORNIRE_PLATA, type PaymentProcessorType } from "@/lib/payment-methods";
import { ReincearcaPlata } from "@/components/storefront/ReincearcaPlata";
import { esteUuid } from "@/lib/supabase/ids";

/** Procesatorii care trimit aici la esec SI isi apara incercarile. Vezi nota de la `reincercare`. */
const PROCESATORI_CU_REINCERCARE: ReadonlySet<string> = new Set<PaymentProcessorType>(["stripe", "ipay", "klarna", "revolut", "payu", "viva", "librapay", "ingwebpay", "egenius", "gpwebpay"]);

// Order confirmation is personal + transient — keep it out of search.
// `openGraph`/`twitter` se sting explicit: nedeclarate, pagina ar fi mostenit
// cardul de marketing al Edinio din layout-ul radacina.
export const metadata: Metadata = { robots: { index: false }, openGraph: null, twitter: null };

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ orderId?: string; name?: string; total?: string; status?: string; motiv?: string }>;
}

export default async function ConfirmPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { orderId, name, total, status, motiv } = await searchParams;

  const supabase = await createClient();
  const { data: business } = await supabase
    .from("businesses")
    .select("id, user_id, slug, business_name, store_name, tagline, description, phone, whatsapp, email, address, city, county, cui, reg_com, store_address, store_city, store_county, logo_url, cover_url, primary_color, is_published, custom_domain, social, gallery, features")
    .eq("slug", slug)
    .single();
  if (!business) notFound();

  const color = culoareMagazin(business.primary_color);

  // Detect custom domain access
  const headersList = await headers();
  const basePath = adreseFaraSlug(headersList.get("host"), business) ? "" : `/${business.slug}`;

  // Fetch order details via admin client (orders RLS restricts anonymous SELECT)
  let orderItems: {
    product_id?: string; name: string; price: number; quantity: number;
    /*
     * ⚠ Vitrina lipeste combinatia in `name` (de pilda „Rochie … (S)"); cheia separata o scriu azi
     * doar comenzile de marketplace — masurat pe 07.09.2026: 0 linii de vitrina o au, 91 de eMAG.
     * Se citeste oricum, ca un drum nou care o scrie separat sa n-o piarda de pe ecran.
     */
    variant_title?: string | null;
    /*
     * Instantaneul scris de `verificaPersonalizarea`. Se citeste ca `unknown`: ecranul n-are de ce
     * sa creada forma lui pe cuvant — vezi `randurileInstantaneului`, care o verifica el.
     */
    customization?: unknown;
  }[] = [];
  let shippingCost = 0;
  let discountAmount = 0;
  let cardDiscountAmount = 0;
  let codDiscountAmount = 0;
  let codFeeAmount = 0;
  let offerDiscountAmount = 0;
  let vatAmount = 0;
  let vatRate = 0;
  /* Regimul de pret INGHETAT pe comanda (nu setarea de azi a magazinului): pentru cosul Google Ads. */
  let regimPretComanda: boolean | null = null;
  let discountCode: string | null = null;
  let orderNumber: string | null = null;
  /* Felul platii, pentru operatorul de chat („Ramburs la livrare”). Fara legatura cu starea platii. */
  let metodaPlata: string | null = null;
  /* Starea platii si a comenzii, din baza: hotarasc daca pagina de esec poate porni o noua incercare. */
  let platitaStare: string | null = null;
  let stareComanda: string | null = null;
  // Customer identifiers for pixel Advanced Matching (hashed client-side).
  let customerName: string | null = null;
  let customerEmail: string | null = null;
  let customerPhone: string | null = null;
  /*
    ⚠ ORIGINEA COMENZII, ceruta anume. De ea atarna daca potrivirea avansata a pixelilor
    primeste sau nu datele omului. Pagina asta citeste ORICE comanda a magazinului dupa id,
    cu clientul admin si fara sesiune, deci si una venita dintr-un marketplace: cumparatorul
    de pe Pepita nu ajunge niciodata aici, dar comerciantul are id-ul in adresa panoului.
    Vezi `clientDeMarketplace`.
  */
  let sursaComenzii: unknown = null;
  let adresaLivrare: unknown = null;
  let totalComanda: number | null = null;
  /*
    ⚠ PORNESTE DE LA `false`, dinadins. Fara `orderId`, sau daca randul nu se
    gaseste, nu stim nimic despre plata — si atunci nu se raporteaza. Pornita de la
    `true`, orice cale pe care citirea cade ar fi trimis o conversie pe nestiute.
  */
  let vanzareConfirmata = false;
  /*
    ⚠ Valorile GA4 ale achizitiei, din ACEEASI functie ca serverul (`valoriGa4`). GA4 pastreaza un
    singur `purchase` pe `transaction_id`; calculate diferit, venitul ar fi depins de care ajunge primul.
  */
  let valoriGa4Comanda: ValoriGa4 | undefined;

  if (orderId) {
    const adminClient = createAdminClient();
    const { data: order } = await adminClient
      .from("orders")
      .select("order_number, items, shipping_cost, discount_amount, discount_code, card_discount_amount, cod_discount_amount, cod_fee_amount, vat_amount, vat_rate, prices_include_vat, subtotal, total, customer_name, customer_email, customer_phone, payment_method, payment_status, status, order_source, shipping_address, offer_discount_amount")
      .eq("id", orderId)
      .eq("business_id", business.id)
      .single();

    if (order) {
      /*
        ⚠ DE AICI SE HOTARASTE DACA PLEACA CONVERSIA, si nu din adresa.

        Regula e in `lib/orders/vanzare-confirmata.ts`, unde e scris pe larg si de
        ce exista. Pe scurt: la ramburs comanda ESTE vanzarea; la plata online,
        vanzarea e incasarea.
      */
      vanzareConfirmata = vanzareaEConfirmata(
        order.payment_method as string | null,
        order.payment_status as string | null,
      );
      orderItems = (order.items as typeof orderItems) ?? [];
      shippingCost = order.shipping_cost ?? 0;
      discountAmount = order.discount_amount ?? 0;
      cardDiscountAmount = order.card_discount_amount ?? 0;
      codDiscountAmount = order.cod_discount_amount ?? 0;
      codFeeAmount = order.cod_fee_amount ?? 0;
      offerDiscountAmount = Number((order as { offer_discount_amount?: unknown }).offer_discount_amount ?? 0) || 0;
      vatAmount = Number(order.vat_amount ?? 0);
      vatRate = Number(order.vat_rate ?? 0);
      regimPretComanda = order.prices_include_vat ?? null;
      discountCode = order.discount_code ?? null;
      orderNumber = order.order_number ?? null;
      metodaPlata = (order.payment_method as string | null) ?? null;
      platitaStare = (order.payment_status as string | null) ?? null;
      stareComanda = (order.status as string | null) ?? null;
      customerName = order.customer_name ?? null;
      customerEmail = order.customer_email ?? null;
      customerPhone = order.customer_phone ?? null;
      sursaComenzii = order.order_source ?? null;
      adresaLivrare = (order as { shipping_address?: unknown }).shipping_address ?? null;
      totalComanda = order.total != null ? Number(order.total) : null;
      valoriGa4Comanda = valoriGa4(order);
    }
  }

  const numItems = orderItems.reduce((s, i) => s + (i.quantity || 1), 0);

  const subtotal = orderItems.reduce((s, i) => s + i.price * i.quantity, 0);
  // Totalul SALVAT al comenzii, nu unul recalculat din linii: recalcularea nu
  // stie de TVA-ul adaugat, deci magazinele cu preturi fara TVA aratau
  // clientului mai putin decat s-a comandat si decat scrie pe factura. Suma din
  // adresa ramane ultima rezerva, pentru linkurile vechi.
  const computedTotal = subtotal + shippingCost - discountAmount - cardDiscountAmount - codDiscountAmount + codFeeAmount;
  const displayTotal = totalComanda ?? (computedTotal || Number(total) || 0);
  /*
   * Magazinul are chat, cu „Comanda abia plasata” pornita? ⚠ `incarcaAntetMagazin` e invelit in `cache` din React si
   * l-a chemat deja layoutul in aceasta randare, deci aici nu se face niciun drum nou la baza.
   */
  const comandaPentruChat =
    vitrinaSuport(setarileDin<SetariSuportBrute>(await incarcaAntetMagazin(slug)))?.date.comanda === true;
  /*
   * OptinMonster, „Atribuirea veniturilor”: valoarea si numarul comenzii pleaca la OptinMonster, ca
   * comerciantul sa vada ce campanie a dus la vanzare. ⚠ Aceeasi hotarare ca in layout
   * (`optinMonsterPeCerere`: numai pe domeniul propriu, niciodata la un magazin oprit), tinuta minte pe
   * randare, deci nici aici nu e un drum nou la baza. Bannerul de cookie-uri se citeste din acelasi rand de
   * antet: evenimentul asteapta acordul pentru marketing.
   */
  const omVenituri = (await optinMonsterPeCerere(slug))?.venituri === true;
  const cereAcordMarketing = parseCookieBannerConfig(
    setarileDin<{ cookie_banner_config?: unknown }>(await incarcaAntetMagazin(slug))?.cookie_banner_config,
  ).enabled;

  const { data: storeSettings } = await createAdminClient()
    .from("store_settings")
    .select("marketing_config, page_content, storefront_design, default_shipping_cost, free_shipping_threshold, min_order_amount, vat_enabled, vat_rate, prices_include_vat, show_vat_breakdown, tm_activ:themarketer_config->enabled, tm_cheie:themarketer_config->>tracking_key, tm_urmarire:themarketer_config->urmarire, gmc_conectat:google_merchant_config->connected, gmc_cont:google_merchant_config->>account_id, gmc_eticheta:google_merchant_config->>feed_label, gmc_limba:google_merchant_config->>content_language")
    .eq("business_id", business.id)
    .single();
  const marketingConfig = (storeSettings?.marketing_config as MarketingConfig | null) ?? null;

  /*
   * theMarketer: `__sm__order` pentru o vanzare confirmata, ca la pixeli. Serverul da numai partea FARA
   * date personale (numar, sume, produse cu SKU-ul variantei); omul se adauga in browser, din ce a scris
   * el la checkout (`ComandaTheMarketer`). O citire cazuta inseamna doar ca evenimentul din browser nu
   * pleaca: comanda ajunge oricum prin `save_order`.
   */
  let corpTheMarketer: Record<string, unknown> | null = null;
  if (orderId && vanzareConfirmata && orderNumber && vitrinaTheMarketer(storeSettings as SetariTMBrute | null)
    && !clientDeMarketplace(sursaComenzii)) {
    try {
      const produse = await produseleLiniilor(business.id, orderItems);
      corpTheMarketer = corpComandaFaraPersoana({
        order_number: orderNumber,
        discount_code: discountCode,
        discount_amount: discountAmount,
        card_discount_amount: cardDiscountAmount,
        offer_discount_amount: offerDiscountAmount,
        cod_discount_amount: codDiscountAmount,
        cod_fee_amount: codFeeAmount,
        shipping_cost: shippingCost,
        vat_amount: vatAmount,
        total: totalComanda ?? displayTotal,
      }, liniiTM(orderItems, produse));
    } catch {
      corpTheMarketer = null;
    }
  }

  /*
   * ═══ ⚠ PIXELUL META: POTRIVIREA IN `init` SI ID-URILE DIN CATALOG (17.09.2026) ═══
   *
   * 1. Datele omului pleaca in codul de BAZA al pixelului, nu intr-un `init` al doilea: altfel „the values
   *    will not be treated as manual advanced matching values”. Se hash-uiesc AICI, pe server, ca numele si
   *    telefonul sa nu stea in clar in HTML; scriptul de mai jos le pune in `window.__edinioAM` inainte sa
   *    ruleze pixelul (vezi `FacebookPixel`).
   * 2. `content_ids` sunt ID-urile articolelor din catalogul Meta: al variantei, rezolvat din titlul liniei.
   *    Pixelul trimitea ID-ul produsului, pe care niciun articol cu variante nu-l poarta.
   *
   * ⚠ Doar pentru o vanzare confirmata, cu pixel, si nu pentru o comanda de marketplace.
   */
  let potrivireMeta: DateNormalizate | null = null;
  let continutMeta: ContinutPixel | undefined;
  /* ⚠ TikTok are ALTE reguli de normalizare (telefonul cu `+`, orasul nehashat): vezi `tiktok/date-client.ts`. */
  let potrivireTikTok: { email?: string; phone_number?: string } | null = null;
  let continutTikTok: ContinutTikTok | undefined;
  /* Enhanced conversions Google Ads: doar hash-uri, si numai cu ID de conversie. Vezi `google-ads/date-client.ts`. */
  let utilizatorGoogle: UtilizatorGoogle | undefined;
  /* ⚠ Pe INDEX, nu pe o cheie compusa: titlul se poate reface doar cu `page_sections`, care se citesc mai jos. */
  let iduriOferta: (string | undefined)[] = [];
  /* Cosul pentru Google Ads: produsele comenzii, fara TVA, cu ID-ul ofertei din feed. Vezi `cosulComenzii`. */
  let cosGoogle: CosConversie | null = null;
  /*
   * ⚠ Din configurarea Merchant Center se citesc numai patru campuri, cu cale JSON in `select`: tokenul contului
   * nu ajunge deloc in pagina. Numele lor stau in `CAMPURI_MERCHANT_PENTRU_COS`.
   */
  const setariMerchant = storeSettings as SetariMerchantBrute | null;
  /* ⚠ Aceeasi regula ca in conectorul Hontrio (`google_ads.cos`): conversia pleaca SI Merchant Center e legat. */
  const cuCosAds = pleacaCosulAds(marketingConfig, setariMerchant?.gmc_conectat);
  const arePixel = !!marketingConfig?.facebook_pixel_id || !!marketingConfig?.tiktok_pixel_id
    || !!marketingConfig?.google_ads_conversion_id || cuCosAds;
  if (orderId && vanzareConfirmata && arePixel && !clientDeMarketplace(sursaComenzii)) {
    /*
     * ⚠ Numai uuid-uri: o extraoptiune (`extra_<id>`, ambalajul cadou) in `.in()` rupe TOATA citirea (PostgREST
     * raspunde 400, iar `produse` vine `null`), si atunci variantele pleaca la pixeli cu ID-ul produsului.
     */
    const idsProduse = [...new Set(orderItems.map((i) => i.product_id).filter(esteUuid))];
    const sectiuni = new Map<string, unknown>();
    /* Randul produsului, cat ii trebuie portii feedului (`price` + `page_sections`): pentru cosul Google Ads. */
    const produseCitite = new Map<string, ProdusVandut>();
    if (idsProduse.length) {
      const { data: produse } = await createAdminClient().from("products").select("id, price, page_sections").in("id", idsProduse);
      for (const p of (produse ?? []) as ProdusVandut[]) {
        sectiuni.set(p.id, p.page_sections);
        produseCitite.set(p.id, p);
      }
    }
    if (marketingConfig?.facebook_pixel_id) {
      potrivireMeta = potrivireaPentruPixel({
        email: customerEmail, telefon: customerPhone, nume: customerName, ...dateDinAdresa(adresaLivrare),
      });
      /* Aceeasi functie ca achizitia de pe server (`evenimentCumparare`): acelasi continut pe amandoua drumurile. */
      continutMeta = continutComanda(orderItems, sectiuni);
    }
    if (marketingConfig?.tiktok_pixel_id) {
      potrivireTikTok = potrivireaPentruPixelTikTok({
        email: customerEmail, telefon: customerPhone, nume: customerName, ...dateDinAdresaTikTok(adresaLivrare),
      });
      continutTikTok = continutTikTokComanda(orderItems, sectiuni);
    }
    /*
     * ⚠ `id` = oferta din Merchant Center, pentru remarketingul dinamic Google Ads. `item_id` ramane ID-ul
     * produsului, adica exact ce trimite GA4 de la inceput: cele doua nu se amesteca.
     */
    iduriOferta = orderItems.map((i) => {
      if (!i.product_id) return undefined;
      const ps = sectiuni.get(i.product_id);
      return idOfertaDupaTitlu(i.product_id, ps, i.variant_title || titluDinNumeleLiniei(i.name, ps));
    });
    if (marketingConfig?.google_ads_conversion_id) {
      utilizatorGoogle = utilizatorulPentruGoogle({
        email: customerEmail, telefon: customerPhone,
        tara: (dateDinAdresaTikTok(adresaLivrare).tara ?? undefined),
      }) ?? undefined;
    }
    /*
     * ═══ ⚠ COSUL PENTRU GOOGLE ADS (25.10.2026, refacut 14.12.2026) ═══
     *
     * Produsele comenzii, cu ID-ul ofertei din Merchant Center, la pretul unei bucati fara TVA; reducerile pe
     * comanda (cupon, card, ramburs) pleaca separat, tot fara TVA. Cu el Google vede ce produse vinde fiecare
     * reclama si, cu costul din Merchant Center, profitul brut. Regulile: `cosulComenzii` si `cosPentruConversie`.
     *
     * ⚠ TVA-ul e cel INGHETAT pe comanda (cota si regimul), nu setarea de azi a magazinului.
     */
    if (cuCosAds) {
      cosGoogle = cosulComenzii(
        {
          items: orderItems, vat_rate: vatRate, prices_include_vat: regimPretComanda,
          discount_amount: discountAmount, card_discount_amount: cardDiscountAmount, cod_discount_amount: codDiscountAmount,
        },
        produseCitite,
        setariMerchant,
      );
    }
  }

  // GA4/Meta/TikTok item payloads for the purchase conversion (item-level revenue).
  const purchaseItems = orderItems.map((i, k) => {
    const idOferta = iduriOferta[k];
    return { item_id: i.product_id, ...(idOferta ? { id: idOferta } : {}), item_name: i.name, price: i.price, quantity: i.quantity };
  });

  // Acelasi header, footer si culori ca pe restul magazinului. Era singura pagina
  // publica fara invelis, deci clientul care tocmai platise nu avea pe ecran nici
  // datele de identificare ale vanzatorului, nici insignele ANPC, nici politicile.
  const pageContent = (storeSettings?.page_content ?? {}) as StorePageContent;
  const resolved = resolveDesign(storeSettings?.storefront_design, {
    primaryColor: color,
    pageContent: pageContent as Record<string, unknown>,
    features: (business.features as Record<string, unknown>) ?? {},
    coverUrl: business.cover_url,
    tagline: business.tagline,
  });
  const searchCategories = await loadSearchCategories(business.id, resolved.design);
  /*
   * „Inapoi la magazin" duce la PRODUSE, nu la radacina.
   *
   * Cel mai scump dintre cele opt linkuri de intoarcere: aici ajunge clientul
   * caruia i-a fost refuzata plata si care trebuie sa reia cumparaturile. Cand
   * catalogul si-a luat pagina lui, radacina nu mai are niciun produs.
   */
  const catreProduse = radacinaCatalog(basePath, resolved.design, (await setareaPermalinkurilorMagazinului(slug)).magazin);

  const chrome = buildChromeData({
    searchCategories, business: business as never, pageContent, basePath, design: resolved.design,
    // Transportul, pragul de livrare gratuita si comanda minima: sertarul de cos
    // se deschide acum si pe paginile fara catalog, iar fara ele n-ar putea arata
    // un total. Vezi `StoreCartPanels`.
    comert: {
      shippingCost: Number(storeSettings?.default_shipping_cost ?? 0),
      freeShippingThreshold: storeSettings?.free_shipping_threshold ?? null,
      minOrderAmount: storeSettings?.min_order_amount ?? null,
      vat: {
        vat_enabled: storeSettings?.vat_enabled ?? false,
        vat_rate: Number(storeSettings?.vat_rate ?? 19),
        prices_include_vat: storeSettings?.prices_include_vat ?? true,
        show_vat_breakdown: storeSettings?.show_vat_breakdown ?? true,
      },
    },
  });

  /*
   * ═══ ⚠ „INCEARCA DIN NOU” DUPA O PLATA ESUATA (05.12.2026) ═══
   *
   * Pana azi pagina de esec avea doar „Inapoi la magazin”, deci cumparatorul refuzat isi refacea toata comanda.
   * Butonul porneste din nou plata ACELEIASI comenzi, prin ruta de pornire a procesatorului ei.
   *
   * ⚠ Numai la procesatorii care trimit aici la esec SI isi apara incercarile: Stripe si PayU refolosesc pagina
   * deschisa, iar iPay, Revolut si Klarna refuza o incercare noua cat timp cea veche mai poate aduce bani.
   * LibraPay (05.12.2026): o plata aprobata opreste alta, iar una refuzata nu mai poate aduce bani; despre o pagina
   * LibraPay lasata deschisa nu putem afla nimic (n-au API de intrebat), deci o a doua plata a aceleiasi comenzi nu
   * se atinge de comanda si ajunge la comerciant ca plata in plus (`docs/plati/LIBRAPAY.md`).
   * ING WebPay (06.12.2026): pornirea intreaba intai banca despre platile deschise ale comenzii. Una platita duce
   * la confirmare, una cu pagina inca vie se refoloseste, si abia apoi se inregistreaza una noua
   * (`pornestePlataIngwebpay`, `docs/plati/INGWEBPAY.md`).
   * UniCredit eGenius (07.12.2026): la fel, pornirea intreaba intai banca despre platile deschise ale comenzii, si nu
   * porneste alta cat pagina bancii i-a spus clientului „reusit” fara bani vazuti (`pornestePlataEgenius`,
   * `docs/plati/EGENIUS.md`).
   * BCR GP webpay (07.12.2026): pornirea intreaba intai serviciul web despre fiecare plata deschisa a comenzii (una
   * platita duce la confirmare, una fara raspuns opreste plata noua) si nu porneste alta cat GP webpay a semnat
   * „reusit” fara bani vazuti (`pornestePlataGp`, `docs/plati/GPWEBPAY.md`).
   * Netopia nu trimite niciodata aici, iar tbi e o cerere de CREDIT: un buton de un clic dupa un refuz al
   * bancii ar fi insemnat cereri repetate pe numele omului.
   *
   * ⚠ Starea comenzii se citeste din baza, nu din adresa: o comanda platita intre timp (webhook sosit dupa
   * intoarcere) nu mai arata deloc pagina de esec, ci confirmarea.
   */
  const reincercare = status === "esuat" && orderId && !vanzareConfirmata
    && platitaStare === "unpaid" && stareComanda !== "cancelled" && stareComanda !== "refunded"
    && metodaPlata && PROCESATORI_CU_REINCERCARE.has(metodaPlata)
    ? RUTA_PORNIRE_PLATA[metodaPlata as PaymentProcessorType]
    : null;

  // Payment failure screen (used by iPay declines, where the reason is shown to the customer).
  if (status === "esuat" && !vanzareConfirmata) {
    return (
      <StorefrontThemeScope style={resolved.style}>
        <StorePageShell chrome={chrome} design={resolved.design} className="min-h-screen flex flex-col">
          <main className="flex-1 w-full flex flex-col items-center justify-center px-4 py-12">
            <div className="w-full max-w-md">
              <div className="bg-[var(--st-surface)] rounded-2xl shadow-lg border border-[var(--st-border)] overflow-hidden">
                <div className="px-8 py-10 text-center">
                  <div className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-5 bg-red-50">
                    <XCircle className="h-10 w-10 text-red-500" />
                  </div>
                  <h1 className="text-2xl font-black text-[var(--st-text)] mb-2 tracking-tight">Plata nu a reusit</h1>
                  <p className="text-[var(--st-muted)] text-sm leading-relaxed">
                    {motiv || "Tranzactia a fost refuzata. Te rugam incearca din nou sau foloseste alt card."}
                  </p>
                  {orderNumber && <p className="text-xs text-[var(--st-muted)] font-medium mt-3">{orderNumber}</p>}
                </div>
              </div>
              {reincercare && orderId ? (
                <>
                  <ReincearcaPlata ruta={reincercare} orderId={orderId} businessId={business.id} color={color} />
                  <a href={catreProduse}
                    className="mt-3 flex items-center justify-center gap-2 w-full py-3.5 text-sm font-semibold text-[var(--st-text)] rounded-xl border border-[var(--st-border)] transition-all hover:opacity-80">
                    <ArrowLeft className="h-4 w-4" />
                    Inapoi la magazin
                  </a>
                </>
              ) : (
                <a href={catreProduse}
                  className="mt-6 flex items-center justify-center gap-2 w-full py-3.5 text-sm font-semibold text-white rounded-xl transition-all hover:opacity-90"
                  style={{ backgroundColor: color }}>
                  <ArrowLeft className="h-4 w-4" />
                  Inapoi la magazin
                </a>
              )}
            </div>
          </main>
        </StorePageShell>
      </StorefrontThemeScope>
    );
  }

  /*
   * ═══ ⚠ O COMANDA ANULATA NU SE FELICITA (05.12.2026, masurat pe demo, comanda #1374) ═══
   *
   * Comerciantul a anulat comanda cat clientul era inca pe pagina Viva. Pagina procesatorului ramane deschisa pana
   * o inchide cronul (la Viva cel mult ~10 minute), deci clientul a putut plati. Banii n-au fost legati de comanda
   * (motivul `comanda_anulata`, la Viva ca la PayU), iar comerciantul a primit alarma si are buton de rambursare;
   * clientul insa ajungea aici pe „Comanda plasata! ... va fi trimisa la curier”, cu confetti.
   *
   * Starea se citeste din baza, nu din adresa, deci acelasi ecran il vede si cine redeschide linkul unei comenzi
   * anulate, la orice metoda de plata. ⚠ Fara pixeli si fara confetti: o comanda anulata nu e o vanzare.
   */
  if (stareComanda === "cancelled") {
    return (
      <StorefrontThemeScope style={resolved.style}>
        <StorePageShell chrome={chrome} design={resolved.design} className="min-h-screen flex flex-col">
          <main className="flex-1 w-full flex flex-col items-center justify-center px-4 py-12">
            <div className="w-full max-w-md">
              <div className="bg-[var(--st-surface)] rounded-2xl shadow-lg border border-[var(--st-border)] overflow-hidden">
                <div className="px-8 py-10 text-center">
                  <div className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-5 bg-red-50">
                    <XCircle className="h-10 w-10 text-red-500" />
                  </div>
                  <h1 className="text-2xl font-black text-[var(--st-text)] mb-2 tracking-tight">Comanda a fost anulata</h1>
                  {orderNumber && <p className="text-xs text-[var(--st-muted)] font-medium mb-2">{orderNumber}</p>}
                  <p className="text-[var(--st-muted)] text-sm leading-relaxed">
                    Daca ai platit-o deja, banii iti vor fi returnati. Pentru detalii, contacteaza magazinul.
                  </p>
                  {business.phone && (
                    <a href={`tel:${business.phone}`} className="inline-flex items-center gap-1.5 mt-4 text-sm font-semibold hover:underline" style={{ color }}>
                      <Phone className="h-4 w-4" />
                      {business.phone}
                    </a>
                  )}
                </div>
              </div>
              <a href={catreProduse}
                className="mt-6 flex items-center justify-center gap-2 w-full py-3.5 text-sm font-semibold text-white rounded-xl transition-all hover:opacity-90"
                style={{ backgroundColor: color }}>
                <ArrowLeft className="h-4 w-4" />
                Inapoi la magazin
              </a>
            </div>
          </main>
        </StorePageShell>
      </StorefrontThemeScope>
    );
  }

  return (
    <StorefrontThemeScope style={resolved.style}>
      <StorePageShell chrome={chrome} design={resolved.design} className="min-h-screen flex flex-col">
        <main className="flex-1 w-full flex flex-col items-center justify-center px-4 py-12">
          <ConfettiEffect color={color} />
          {/*
            ═══════════════════════════════════════════════════════════════════
            ⚠ CONVERSIA PLEACA DOAR CAND VANZAREA E ADEVARATA
            ═══════════════════════════════════════════════════════════════════

            Pana pe 03.09.2026 conditia era doar `orderId &&`. Netopia e singurul
            procesator fara ruta de intoarcere — ceilalti patru trimit
            `?status=esuat` la esec, el trimite direct aici, la orice deznodamant.
            Deci o plata REFUZATA ajungea pe ecranul de izbanda si trimitea in
            contul de reclame al COMERCIANTULUI Meta `Purchase`, TikTok
            `PlaceAnOrder` + `CompletePayment`, GA4 `purchase` si conversia Google
            Ads, cu valoarea intreaga. Masurat: 15 din 32 de comenzi Netopia sunt
            neplatite.

            ⚠ SI RAMBURSUL RAMANE NEATINS: acolo comanda ESTE vanzarea, banii vin
            curierului mai tarziu. 165 din 343 de comenzi sunt asa. O regula „doar
            platit" ar fi taiat conversia celei mai umblate cai din magazine — de
            aia regula are doua brate, nu unul.

            ⚠ CE SE PIERDE, spus cinstit: daca notificarea procesatorului intarzie
            peste clipa in care omul ajunge aici, conversia din browser nu pleaca.
            Nu e pierduta de tot — cea de pe server pleaca la confirmarea platii,
            cu acelasi `transaction_id`. Iar directia in care greseste e cea care se
            poate repara: o conversie lipsa se vede, una falsa intra in licitatie.
          */}
          {potrivireMeta && (
            /* Numai hash-uri hex: nimic din ce a scris omul nu ajunge in HTML in clar. */
            <script dangerouslySetInnerHTML={{ __html: `window.__edinioAM=${JSON.stringify(potrivireMeta)};` }} />
          )}
          {potrivireTikTok && (
            <script dangerouslySetInnerHTML={{ __html: `window.__edinioTTAM=${JSON.stringify(potrivireTikTok)};` }} />
          )}
          {orderId && corpTheMarketer && <ComandaTheMarketer orderId={orderId} corp={corpTheMarketer} />}
          {/*
            Chatul de suport: comanda abia plasata, ca operatorul sa stie despre ce e vorba. ⚠ Numai numarul si
            valoarea ei (scrise oricum pe pagina), numai la magazinele cu chat si cu „Comanda abia plasata” pornita.
          */}
          {orderNumber && comandaPentruChat && <ComandaPentruChat slug={slug} numar={orderNumber} total={formatPrice(displayTotal)} plata={numeleMetodei(metodaPlata) ?? undefined} />}
          {/*
            OptinMonster: vanzarea, pentru atribuirea veniturilor. ⚠ Numai pentru o vanzare confirmata, ca la
            pixeli, si nu pentru o comanda de marketplace (clientul aceleia n-a vazut nicio campanie din magazin).
          */}
          {orderId && orderNumber && vanzareConfirmata && omVenituri && !clientDeMarketplace(sursaComenzii) && (
            <VanzareOptinMonster slug={slug} orderId={orderId} numar={orderNumber} total={displayTotal} cereAcord={cereAcordMarketing} />
          )}
          {orderId && vanzareConfirmata && (
            <FbPurchaseEvent
              continutMeta={continutMeta}
              continutTikTok={continutTikTok}
              orderId={orderId}
              total={displayTotal}
              numItems={numItems}
              items={purchaseItems}
              ga4={valoriGa4Comanda}
              googleTagId={marketingConfig?.google_tag_id}
              googleAdsConversionId={marketingConfig?.google_ads_conversion_id}
              googleAdsConversionLabel={marketingConfig?.google_ads_conversion_label}
              utilizatorGoogle={utilizatorGoogle}
              cosGoogle={cosGoogle}
              fbPixelId={marketingConfig?.facebook_pixel_id}
              ttPixelId={marketingConfig?.tiktok_pixel_id}
              /*
                ⚠ `undefined`, nu un obiect cu campuri goale: `FbPurchaseEvent` face
                `customer && {...}`, iar un obiect e mereu adevarat, deci potrivirea avansata
                s-ar chema oricum. Venitul pleaca mai departe (asta e hotarat in
                `vanzare-confirmata.ts`); omul nu.
              */
            />
          )}

          <div className="w-full max-w-md">
            {/* Success card */}
            <div className="bg-[var(--st-surface)] rounded-2xl shadow-lg border border-[var(--st-border)] overflow-hidden">
              <div className="px-8 py-10 text-center">
                <div className="w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-5"
                  style={{ backgroundColor: `${color}20` }}>
                  <CheckCircle className="h-10 w-10" style={{ color }} />
                </div>

                <h1 className="text-2xl font-black text-[var(--st-text)] mb-2 tracking-tight">
                  Comanda plasata!
                </h1>
                {orderNumber && (
                  <p className="text-xs text-[var(--st-muted)] font-medium mb-2">{orderNumber}</p>
                )}
                {/* Numele vine din comanda, nu din adresa: e sursa sigura si nu
                    cere ca fiecare din cele opt cai catre pagina asta sa il puna
                    in URL. `?name=` ramane refugiu pentru linkurile vechi. */}
                <p className="text-[var(--st-muted)] text-sm leading-relaxed">
                  Multumim{customerName || name ? `, ${customerName ?? name}` : ""}! Comanda ta va fi pregatita si trimisa la curier cat mai rapid posibil.
                </p>
              </div>

              {/* Order summary */}
              {orderItems.length > 0 && (
                <div className="px-8 pb-6">
                  <div className="rounded-xl border border-[var(--st-border)] overflow-hidden">
                    <div className="px-4 py-3 bg-[var(--st-bg)] border-b border-[var(--st-border)]">
                      <p className="text-xs font-semibold text-[var(--st-muted)] uppercase tracking-wide">Sumar comanda</p>
                    </div>
                    <div className="divide-y divide-[var(--st-border)]">
                      {orderItems.map((item, i) => (
                        <div key={i} className="flex items-start justify-between px-4 py-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-[var(--st-text)] truncate">{item.name}</p>
                            {item.variant_title && (
                              <p className="text-xs text-[var(--st-muted)] truncate">{item.variant_title}</p>
                            )}
                            {/*
                              ⚠ PERSONALIZAREA, PE ULTIMUL ECRAN AL VANZARII.
                              Aici se randa doar numele, cantitatea si pretul — deci cine tocmai
                              scrisese o gravura si incarcase o poza vedea un rand identic cu al
                              unui produs obisnuit, si n-avea de unde sti daca alegerile lui au
                              ajuns in comanda.

                              ⚠ IMAGINEA NU SE ARATA, si asa trebuie: octetii se servesc numai prin
                              `/api/customization-file`, care cere sesiune de comerciant si
                              proprietatea magazinului. Cumparatorul de aici e anonim. Ce-i lipseste
                              nu e poza — o are pe telefon —, ci confirmarea ca a ajuns. Vezi
                              `randurileInstantaneului`.
                            */}
                            {randurileInstantaneului(item.customization).map((r, ri) => (
                              <p key={ri} className="text-xs text-[var(--st-muted)] mt-0.5 break-words">
                                {r.eticheta ? `${r.eticheta}: ` : ""}{r.text}
                              </p>
                            ))}
                            {item.quantity > 1 && (
                              <p className="text-xs text-[var(--st-muted)] mt-0.5">
                                {unitarSeInchide(item.price, item.quantity)
                                  ? `${item.quantity} x ${formatPrice(item.price)}`
                                  : `${item.quantity} buc.`}
                              </p>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-[var(--st-text)] ml-4 shrink-0">
                            {formatPrice(item.price * item.quantity)}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="border-t border-[var(--st-border)] px-4 py-3 space-y-2">
                      {shippingCost > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Transport</span>
                          <span className="font-medium text-[var(--st-text)]">{formatPrice(shippingCost)}</span>
                        </div>
                      )}
                      {shippingCost === 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Transport</span>
                          <span className="font-medium text-green-600">Gratuit</span>
                        </div>
                      )}
                      {discountAmount > 0 && discountCode && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Reducere ({discountCode})</span>
                          <span className="font-medium text-green-600">- {formatPrice(discountAmount)}</span>
                        </div>
                      )}
                      {cardDiscountAmount > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Reducere plata cu cardul</span>
                          <span className="font-medium text-green-600">- {formatPrice(cardDiscountAmount)}</span>
                        </div>
                      )}
                      {codDiscountAmount > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Reducere plata ramburs</span>
                          <span className="font-medium text-green-600">- {formatPrice(codDiscountAmount)}</span>
                        </div>
                      )}
                      {codFeeAmount > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[var(--st-muted)]">Taxa plata ramburs</span>
                          <span className="font-medium text-[var(--st-text)]">{formatPrice(codFeeAmount)}</span>
                        </div>
                      )}
                      {vatAmount > 0 && (
                        <div className="flex items-center justify-between text-sm">
                          {/* Cu preturi FARA TVA, taxa se adauga peste randurile de deasupra: fara
                              randul asta, ele nu dadeau „Total de plata" si clientul n-avea din ce
                              intelege diferenta. Cu preturi CU TVA inclus, cuvantul „inclus" spune
                              ca suma e deja in total. */}
                          <span className="text-[var(--st-muted)]">TVA ({vatRate}%){(storeSettings?.prices_include_vat ?? true) ? " inclus" : ""}</span>
                          <span className="font-medium text-[var(--st-text)]">{formatPrice(vatAmount)}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-2 border-t border-[var(--st-border)]">
                        <span className="text-sm font-semibold text-[var(--st-text)]">Total de plata</span>
                        <span className="font-black text-lg" style={{ color }}>{formatPrice(displayTotal)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Fallback total (no order details fetched) */}
              {orderItems.length === 0 && (total) && (
                <div className="px-8 pb-6">
                  <div className="p-4 rounded-xl bg-[var(--st-bg)] border border-[var(--st-border)]">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[var(--st-muted)] font-medium">Total de plata la livrare</span>
                      <span className="font-black text-lg" style={{ color }}>{formatPrice(Number(total))}</span>
                    </div>
                  </div>
                </div>
              )}

              <div className="border-t border-[var(--st-border)] px-8 py-6 space-y-3">
                <div className="flex items-start gap-3">
                  <Package className="h-5 w-5 text-[var(--st-muted)] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[var(--st-text)]">Livrare 24-48h</p>
                    <p className="text-xs text-[var(--st-muted)]">Curierul te va contacta la adresa furnizata</p>
                  </div>
                </div>
                {business.phone && (
                  <div className="flex items-start gap-3">
                    <Phone className="h-5 w-5 text-[var(--st-muted)] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-[var(--st-text)]">Suport clienti</p>
                      <a href={`tel:${business.phone}`} className="text-xs font-medium hover:underline" style={{ color }}>
                        {business.phone}
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Drumul spre contul de client, numai unde contul exista (vezi componenta). */}
            {vanzareConfirmata && <ContulDupaComanda areEmail={!!customerEmail} />}

            <a href={catreProduse}
              className="mt-6 flex items-center justify-center gap-2 w-full py-3.5 text-sm font-semibold text-white rounded-xl transition-all hover:opacity-90"
              style={{ backgroundColor: color }}>
              <ArrowLeft className="h-4 w-4" />
              Inapoi la magazin
            </a>

            {/* Linkul de retragere ramane si aici, nu doar in subsol: pe pagina asta
                poate duce numarul comenzii mai departe, ca formularul sa vina completat. */}
            <p className="text-center text-xs text-[var(--st-muted)] mt-4">
              Te-ai razgandit? Ai dreptul sa te{" "}
              <a href={`${basePath}/retur${orderNumber ? `?order=${encodeURIComponent(orderNumber)}` : ""}`} className="underline hover:opacity-70">retragi din contract</a>{" "}
              in 14 zile de la primire.
            </p>
          </div>
        </main>
      </StorePageShell>
    </StorefrontThemeScope>
  );
}
