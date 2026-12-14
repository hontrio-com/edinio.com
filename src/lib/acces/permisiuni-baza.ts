import type { Permisiune } from "./permisiuni";
import { INCARCA_FISIERE, SCRIE_COMENZI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI } from "./cerinte";

/*
 * CE DESCHIDE BAZA DE DATE UNUI MEMBRU (docs/magazine-si-roluri/PLAN.md, capitolul 6.1).
 *
 * Regulile proprietarului NU se ating: fiecare tabel al magazinului ramane cu regula lui „randul e al unui magazin
 * al meu”. Pentru membri se ADAUGA reguli alaturate, generate de aici (`scripts/roluri-in-baza.mjs`):
 *   - CITIREA: randurile magazinului se vad cu oricare dintre permisiunile din `citeste`;
 *   - SCRIEREA: numai acolo unde codul scrie azi cu drepturile omului logat (masurat pe arborele de sintaxa, la E6);
 *     restul scrierilor raman pe server, sub poarta, cu cheia de serviciu.
 *
 * ⚠ Baza e al TREILEA strat, cel gros: tine pe module. Deosebirile fine (cine anuleaza o comanda, cine schimba doar
 * stocul) le tine poarta de pe server. Aici conteaza un singur lucru: un membru sa nu poata, nici chemand baza
 * direct, mai mult decat un modul pe care il are.
 *
 * ⚠ Un tabel nou cu regula de proprietar trebuie pus aici: proba `permisiuni-baza.test.ts` cade pana e pus. Fara
 * rand aici, membrii nu vad nimic din el (o lista goala, nu o eroare).
 */

export interface AccesTabel {
  /** Oricare dintre ele deschide citirea randurilor magazinului. */
  citeste: readonly Permisiune[];
  /** Scrierile deschise membrilor in baza. Lipsa = scrie doar proprietarul (si serverul). */
  adauga?: readonly Permisiune[];
  modifica?: readonly Permisiune[];
  sterge?: readonly Permisiune[];
  /**
   * Tabelul nu are `business_id`: ajunge la magazin prin alt tabel (`coloana` lui arata spre `tabel`.id, care are
   * `business_id`). Un singur caz azi: membrii unui segment de clienti.
   */
  prin?: { coloana: string; tabel: string };
}

const INTEGRARI: readonly Permisiune[] = ["integrari.vede"];
/* Aceleasi liste ca la poarta de pe server (`./cerinte`): asa poarta si baza nu pot spune lucruri diferite. */
const LISTARI: readonly Permisiune[] = VEDE_LISTARI;
const COMENZI_DIN_AFARA: readonly Permisiune[] = VEDE_COMENZI_DIN_AFARA;

/** Tabelele cu regula de proprietar din schema `public`, fiecare cu permisiunile lui. */
export const TABELE_ALE_MAGAZINULUI: Readonly<Record<string, AccesTabel>> = {
  // ── comenzi, retururi, decontari
  orders: { citeste: ["comenzi.vede"], modifica: SCRIE_COMENZI },
  return_requests: { citeste: ["retururi.vede"], modifica: ["retururi.gestioneaza"], sterge: ["retururi.gestioneaza"] },
  courier_settlements: { citeste: ["decontari.vede"] },
  tbi_cereri: { citeste: COMENZI_DIN_AFARA },
  /* Platile PayU si Viva (05.12.2026), cate una pe incercare: se citesc ca cererile tbi; scrie numai serverul. */
  payu_plati: { citeste: COMENZI_DIN_AFARA },
  viva_plati: { citeste: COMENZI_DIN_AFARA },
  /* LibraPay, ING WebPay, UniCredit eGenius si BCR GP webpay (08.12.2026), la fel. `ingwebpay_refuzuri` nu e aici:
     n-are regula de proprietar, il citeste si il scrie numai serverul. */
  librapay_plati: { citeste: COMENZI_DIN_AFARA },
  ingwebpay_plati: { citeste: COMENZI_DIN_AFARA },
  egenius_plati: { citeste: COMENZI_DIN_AFARA },
  gpwebpay_plati: { citeste: COMENZI_DIN_AFARA },
  saga_exporturi: { citeste: COMENZI_DIN_AFARA },

  // ── produse
  products: {
    citeste: ["produse.vede"],
    adauga: ["produse.editeaza", "produse.import"],
    /* `produse.sterge` si aici: stergerea unui produs sau a unei categorii le schimba pe cele legate de el (pachete, categoria). */
    modifica: ["produse.editeaza", "produse.stoc", "produse.import", "produse.sterge"],
    sterge: ["produse.sterge"],
  },
  categories: { citeste: ["produse.vede"], adauga: ["produse.editeaza"], modifica: ["produse.editeaza"], sterge: ["produse.sterge"] },
  brands: { citeste: ["produse.vede"], adauga: ["produse.editeaza"] },
  product_imports: { citeste: ["produse.import"] },
  product_import_rows: { citeste: ["produse.import"] },
  stock_feed_sources: { citeste: ["produse.stoc"] },

  // ── clienti
  customers: { citeste: ["clienti.vede"] },
  customer_segments: { citeste: ["clienti.vede"], adauga: ["clienti.editeaza"], sterge: ["clienti.editeaza"] },
  customer_segment_members: {
    citeste: ["clienti.vede"],
    adauga: ["clienti.editeaza"],
    prin: { coloana: "segment_id", tabel: "customer_segments" },
  },
  customer_imports: { citeste: ["clienti.vede"] },

  // ── promotii
  discounts: { citeste: ["discounturi.vede"], adauga: ["discounturi.editeaza"], modifica: ["discounturi.editeaza"], sterge: ["discounturi.editeaza"] },
  discount_customer_uses: { citeste: ["discounturi.vede"] },
  offers: { citeste: ["oferte.vede"], adauga: ["oferte.editeaza"], modifica: ["oferte.editeaza"], sterge: ["oferte.editeaza"] },

  // ── cosuri abandonate
  abandoned_carts: { citeste: ["cosuri.vede"], modifica: ["cosuri.recupereaza"], sterge: ["cosuri.recupereaza"] },
  recovery_sends: { citeste: ["cosuri.vede"] },
  recovery_optout: { citeste: ["cosuri.vede"] },

  // ── SMS
  sms_campaigns: { citeste: ["sms.vede"] },
  sms_campaign_destinatari: { citeste: ["sms.vede"] },
  sms_templates: { citeste: ["sms.vede"], adauga: ["sms.trimite"], sterge: ["sms.trimite"] },
  sms_optout: { citeste: ["sms.vede"] },
  notice_sms_log: { citeste: ["sms.vede"] },
  notice_inbox: { citeste: ["sms.vede"] },

  // ── statistici
  site_analytics: { citeste: ["statistici.vede"] },
  analitice_zilnic: { citeste: ["statistici.vede"] },
  analitice_zilnic_sursa: { citeste: ["statistici.vede"] },
  business_daily_stats: { citeste: ["statistici.vede"] },

  // ── continut: media, pagini, formulare, mesaje
  /* Un fisier urcat in timpul lucrului (poza unui produs) intra in biblioteca si fara `media.incarca`: altfel n-ar mai putea fi sters de nimeni. */
  media_library: { citeste: ["media.vede"], adauga: INCARCA_FISIERE, modifica: ["media.incarca"], sterge: ["media.sterge"] },
  custom_pages: {
    citeste: ["pagini.editeaza", "design.editeaza"],
    adauga: ["pagini.editeaza"],
    modifica: ["pagini.editeaza"],
    sterge: ["pagini.editeaza"],
  },
  forms: {
    citeste: ["formulare.editeaza", "pagini.editeaza", "design.editeaza", "mesaje.vede"],
    adauga: ["formulare.editeaza"],
    modifica: ["formulare.editeaza"],
    sterge: ["formulare.editeaza"],
  },
  page_form_submissions: { citeste: ["mesaje.vede"], modifica: ["mesaje.raspunde"] },

  // ── integrari: marketing
  brevo_suppressions: { citeste: INTEGRARI },
  mailchimp_suppressions: { citeste: INTEGRARI },
  intentii_publicare: { citeste: INTEGRARI },

  // ── integrari: About You
  aboutyou_listings: { citeste: LISTARI },
  aboutyou_variants: { citeste: LISTARI },
  aboutyou_orders: { citeste: COMENZI_DIN_AFARA },
  aboutyou_retururi: { citeste: COMENZI_DIN_AFARA },
  aboutyou_batches: { citeste: INTEGRARI },
  aboutyou_bulk_jobs: { citeste: INTEGRARI },
  aboutyou_ceas_stare: { citeste: INTEGRARI },
  aboutyou_intentii: { citeste: INTEGRARI },
  aboutyou_listari_scoase: { citeste: INTEGRARI },
  aboutyou_sku_istoric: { citeste: INTEGRARI },
  aboutyou_sync_queue: { citeste: INTEGRARI },
  aboutyou_veghe: { citeste: INTEGRARI },
  aboutyou_webhook_inbox: { citeste: INTEGRARI },

  // ── integrari: easySales
  easysales_produse: { citeste: LISTARI },
  easysales_comenzi: { citeste: COMENZI_DIN_AFARA },
  easysales_caracteristici: { citeste: INTEGRARI },
  easysales_categorii: { citeste: INTEGRARI },
  easysales_joburi: { citeste: INTEGRARI },
  easysales_request_log: { citeste: INTEGRARI },
  easysales_sync_queue: { citeste: INTEGRARI },
  easysales_webhook_inbox: { citeste: INTEGRARI },

  // ── integrari: BaseLinker
  baselinker_legaturi: { citeste: LISTARI },
  baselinker_comenzi: { citeste: COMENZI_DIN_AFARA },

  // ── integrari: Altex
  altex_produse: { citeste: LISTARI },
  altex_oferte: { citeste: LISTARI },
  altex_comenzi: { citeste: COMENZI_DIN_AFARA },
  altex_retururi: { citeste: ["retururi.vede"] },
  altex_nomenclator: { citeste: INTEGRARI },
  altex_sync_queue: { citeste: INTEGRARI },

  // ── integrari: eMAG
  emag_offers: { citeste: LISTARI },
  emag_orders: { citeste: COMENZI_DIN_AFARA },
  emag_awb: { citeste: COMENZI_DIN_AFARA },
  emag_rma: { citeste: COMENZI_DIN_AFARA },
  emag_nomenclatoare: { citeste: INTEGRARI },
  emag_request_log: { citeste: INTEGRARI },
  emag_sync_queue: { citeste: INTEGRARI },

  // ── integrari: Google Merchant, Okazii, OLX, Pepita
  gmc_products: { citeste: LISTARI },
  gmc_sync_queue: { citeste: INTEGRARI },
  okazii_listari: { citeste: LISTARI },
  okazii_comenzi: { citeste: COMENZI_DIN_AFARA },
  olx_adverts: { citeste: LISTARI },
  olx_sync_queue: { citeste: INTEGRARI },
  olx_statistici_zilnice: { citeste: INTEGRARI },
  pepita_listari: { citeste: LISTARI },
  pepita_articole: { citeste: LISTARI },
  pepita_comenzi: { citeste: COMENZI_DIN_AFARA },

  // ── integrari: Trendyol
  trendyol_listings: { citeste: LISTARI },
  trendyol_variants: { citeste: LISTARI },
  trendyol_orders: { citeste: COMENZI_DIN_AFARA },
  trendyol_claims: { citeste: COMENZI_DIN_AFARA },
  trendyol_claim_items: { citeste: COMENZI_DIN_AFARA },
  trendyol_batches: { citeste: INTEGRARI },
  trendyol_sync_queue: { citeste: INTEGRARI },
};

/*
 * CADRUL PANOULUI: ce citeste ORICE pagina, deci ce vede orice membru activ al magazinului, indiferent de rol.
 *
 *  - `businesses`: magazinul insusi (numele, adresa, starea). Modificarea ramane a proprietarului in baza; membrii cu
 *    `setari.*` scriu prin server.
 *  - `privat.store_settings` (prin vederea `public.store_settings`): setarile le citeste aproape fiecare pagina (106
 *    fisiere). Pentru un om logat vederea NU decripteaza cheile integrarilor: le intoarce criptate, cum le intoarce
 *    si proprietarului. Ce poate SCRIE un membru in ele tine de coloana: vezi `COLOANE_SETARI`.
 *  - `abonamente_magazin`: planul si starea platii. Cadrul le citeste la fiecare pagina (magazin inactiv, limitele
 *    planului); fara ele, un membru ar fi trimis la pagina de reactivare a unui magazin platit.
 */
export const TABELE_DE_CADRU = ["businesses", "privat.store_settings", "abonamente_magazin"] as const;

/** Notificarile magazinului (clopotelul) si facturile abonamentului lui: ale contului pana acum, vazute de membri dupa permisiune. */
export const TABELE_ALE_CONTULUI_VAZUTE_DE_MEMBRI: Readonly<Record<string, readonly Permisiune[]>> = {
  notifications: ["panou.vede"],
  invoices: ["abonament.vede"],
};

/*
 * COLOANELE DIN SETARILE MAGAZINULUI, fiecare cu permisiunile care lasa un MEMBRU sa o schimbe (oricare dintre ele).
 *
 * De ce pe coloane: `store_settings` e un singur rand in care stau si cheile integrarilor, si continutul paginilor,
 * si TVA-ul. O regula pe rand i-ar fi lasat unui om care are voie doar la pagini sa rescrie, chemand baza direct,
 * cheia de la facturare. Un declansator pe tabel verifica fiecare coloana schimbata.
 *
 * ⚠ O coloana care nu e aici o poate schimba doar proprietarul (si serverul). Asa porneste orice coloana noua.
 * ⚠ `page_content` tine de multe module (meniu si sectiuni, campurile de la checkout, adresele paginilor, preferinte
 * de export): o schimba oricine are voie la unul dintre ele. Nu contine secrete.
 */
const VANZARE: readonly Permisiune[] = ["setari.vanzare.editeaza"];
const LEGAL: readonly Permisiune[] = ["setari.legal.editeaza"];
const MAGAZIN: readonly Permisiune[] = ["setari.magazin.editeaza"];
const DESIGN: readonly Permisiune[] = ["design.editeaza"];
const COSURI: readonly Permisiune[] = ["cosuri.recupereaza"];
const CHEI: readonly Permisiune[] = ["integrari.administreaza"];

export const COLOANE_SETARI: Readonly<Record<string, readonly Permisiune[]>> = {
  // vanzare: moneda, livrare, plati, TVA, numerotare
  currency: VANZARE, shipping_enabled: VANZARE, free_shipping_threshold: VANZARE, default_shipping_cost: VANZARE,
  shipping_zones: VANZARE, shipping_classes: VANZARE, shipping_rules: VANZARE, payment_methods: VANZARE,
  min_order_amount: VANZARE, vat_enabled: VANZARE, vat_rate: VANZARE,
  prices_include_vat: VANZARE, show_vat_breakdown: VANZARE, show_vat_label: VANZARE, card_discount_config: VANZARE,
  cod_discount_config: VANZARE, cod_fee_config: VANZARE, returns_config: VANZARE,
  // legal
  store_policies: LEGAL, cookie_banner_config: LEGAL, gpsr_config: LEGAL,
  // magazin (formatul numarului de comanda se alege in Setari > General, langa datele magazinului)
  notifications_config: MAGAZIN, order_number_format: MAGAZIN,
  // conturile de client
  cont_client_config: ["setari.clienti.editeaza"],
  // design si continut
  storefront_design: DESIGN, storefront_design_draft: DESIGN, storefront_design_pub_at: DESIGN,
  page_content: [
    "design.editeaza", "pagini.editeaza", "setari.magazin.editeaza", "setari.vanzare.editeaza", "setari.legal.editeaza",
    "setari.clienti.editeaza", "comenzi.editeaza", "comenzi.exporta", "integrari.administreaza",
  ],
  // cosuri abandonate
  abandoned_cart_enabled: COSURI, abandoned_cart_automation: COSURI,
  // integrari: curieri
  cargus_config: CHEI, colete_config: CHEI, curiera_config: CHEI, dhl_config: CHEI, dpd_config: CHEI, ecolet_config: CHEI,
  epacket_config: CHEI, fan_courier_config: CHEI, fedex_config: CHEI, gls_config: CHEI, innoship_config: CHEI,
  packeta_config: CHEI, pallex_config: CHEI, posta_config: CHEI, sameday_config: CHEI, shipo_config: CHEI,
  smartship_config: CHEI, ups_config: CHEI, woot_config: CHEI,
  // integrari: facturare
  easybill_config: CHEI, factureaza_config: CHEI, facturis_config: CHEI, fgo_config: CHEI, oblio_config: CHEI,
  saga_config: CHEI, smartbill_config: CHEI,
  // integrari: plati
  egenius_config: CHEI, gpwebpay_config: CHEI, ingwebpay_config: CHEI, ipay_config: CHEI, klarna_config: CHEI,
  librapay_config: CHEI, netopia_config: CHEI, payu_config: CHEI, revolut_config: CHEI, stripe_config: CHEI,
  tbi_config: CHEI, viva_config: CHEI,
  // integrari: marketplace-uri si feeduri
  aboutyou_config: CHEI, altex_config: CHEI, baselinker_config: CHEI, easysales_config: CHEI, emag_config: CHEI,
  facebook_feeds: CHEI, google_merchant_config: CHEI, okazii_config: CHEI, olx_config: CHEI, pepita_config: CHEI,
  trendyol_config: CHEI,
  // integrari: marketing, mesaje, masurare
  brevo_config: CHEI, email_config: CHEI, google_analytics_config: CHEI, klaviyo_config: CHEI, mailchimp_config: CHEI,
  marketing_config: CHEI, meta_capi_config: CHEI, notice_config: CHEI, optinmonster_config: CHEI, smso_config: CHEI,
  suport_config: CHEI, themarketer_config: CHEI, tiktok_capi_config: CHEI,
};

/** Coloanele pe care baza le schimba singura la orice scriere: nu cer nicio permisiune. */
export const COLOANE_SETARI_DE_SISTEM = ["updated_at"] as const;

/**
 * Coloanele pe care un membru nu le schimba niciodata din browser: identitatea randului si contorul de comenzi (il
 * urca serverul, la plasarea unei comenzi). Sunt numite aici ca proba sa stie ca lipsa lor din `COLOANE_SETARI` e voita.
 */
export const COLOANE_SETARI_DOAR_PROPRIETAR = ["id", "business_id", "created_at", "order_counter"] as const;

/** Toate permisiunile care lasa un membru sa schimbe CEVA in setari: cu oricare dintre ele trece de regula pe rand. */
export const PERMISIUNI_SCRIERE_SETARI: readonly Permisiune[] = [
  ...new Set(Object.values(COLOANE_SETARI).flat()),
].sort();
