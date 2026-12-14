import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { GOOGLE_MERCHANT_LIVE } from "@/lib/google-merchant/types";
import { Lock, ArrowRight } from "lucide-react";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { LegaturaDePanou } from "@/components/dashboard/LegaturaDePanou";
import type { SmsoConfig } from "@/lib/smso";
import type { SmartbillConfig } from "@/lib/smartbill";
import type { StripeConfig } from "@/components/dashboard/StripeConnectClient";
import type { NetopiaConfig } from "@/lib/netopia";
import type { IPayConfig } from "@/lib/ipay";
import type { KlarnaConfig } from "@/lib/klarna";
import type { RevolutConfig } from "@/lib/revolut";
import { tbiGata } from "@/lib/tbi/config";
import { payuGata } from "@/lib/payu/config";
import { vivaGata } from "@/lib/viva/config";
import { librapayGata } from "@/lib/librapay/config";
import { ingwebpayGata } from "@/lib/ingwebpay/config";
import { egeniusGata } from "@/lib/egenius/config";
import { gpwebpayGata } from "@/lib/gpwebpay/config";
import type { WootConfig } from "@/lib/woot";
import type { COConfig } from "@/lib/colete";
import type { GlsConfig } from "@/lib/gls/client";
import type { PallExConfig } from "@/lib/pallex/client";
import type { EcoletConfig } from "@/lib/ecolet/client";
import type { PostaConfig } from "@/lib/posta/client";
import { curieraGata, type CurieraConfig } from "@/lib/curiera/client";
import { epacketGata, type EpacketConfig } from "@/lib/epacket/client";
import type { InnoshipConfig } from "@/lib/innoship/client";
import type { OblioConfig } from "@/lib/oblio";
import type { FgoConfig } from "@/lib/fgo";
import { facturisGata } from "@/lib/facturis/config";
import { factureazaGata } from "@/lib/factureaza/config";
import { easybillGata } from "@/lib/easybill/config";
import { sagaGata } from "@/lib/saga/config";
import type { CargusConfig } from "@/lib/cargus";
import type { DpdConfig } from "@/lib/dpd";
import type { FanCourierConfig } from "@/lib/fancourier";
import type { SamedayConfig } from "@/lib/sameday/client";
import type { MarketingConfig } from "@/lib/marketing-config";
import type { NoticeConfig } from "@/lib/notice";
import type { MailchimpConfig } from "@/lib/mailchimp";
import type { BrevoConfig } from "@/lib/brevo";
import type { KlaviyoConfig } from "@/lib/klaviyo";
import { theMarketerGata } from "@/lib/themarketer/config";
import { optinMonsterGata, optinMonsterPrimeste } from "@/lib/optinmonster/config";
import { aboutyouGloballyEnabled } from "@/lib/aboutyou/auth";
import { trendyolGloballyEnabled } from "@/lib/trendyol/auth";
import { easysalesPermisPentru } from "@/lib/easysales/constante";
import { emagGloballyEnabled, iesireEmag } from "@/lib/emag/auth";
import { okaziiGloballyEnabled } from "@/lib/okazii/config";
import { altexGloballyEnabled } from "@/lib/altex/config";
import { baselinkerGloballyEnabled } from "@/lib/baselinker/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { HONTRIO_LIVE } from "@/lib/hontrio/config";
import { conexiuneaActiva } from "@/lib/hontrio/conexiuni";
import { BannerHontrio } from "@/components/dashboard/BannerHontrio";
import { furnizorPornit, type FurnizorSuport } from "@/lib/suport/config";

type Integration = {
  name: string;
  logo: string;
  /**
   * Corectie pentru siglele desenate in ALB, pentru fundal inchis: pe cardul
   * deschis ies invizibile. `invert(1)` le face negre. Asa stau Netopia, Oblio
   * si Facturis — ultima e alba 100%, masurat, si cardul ei era gol.
   */
  filter?: string;
  /**
   * Marire peste locasul siglei. Nimeni nu o mai foloseste azi — locasul de
   * 64px face singur treaba pentru care fusese pusa (vezi comentariul lung de
   * la locas, in `CardInCurand`).
   *
   * ⚠ Daca se pune la loc pe ceva: `scale` INMULTESTE latimea locasului, deci
   * aceeasi valoare inseamna altceva dupa fiecare schimbare a acestuia, iar
   * sigla intra peste nume fara sa se planga nimic. Exact asta a patit
   * `Smso.ro`, care avea 1,3 potrivit pe locasul vechi de 40px.
   */
  scale?: number;
  id?: string;
  /**
   * Anuntata, dar nelivrata inca: se vede sigla si numele, cu eticheta
   * „IN CURAND", si cardul nu duce nicaieri.
   *
   * NU e acelasi lucru cu un card fara `id`, desi amandoua ajung tot pe o
   * ramura fara link. Cardul cu LACAT spune „exista, dar nu ai tu acces" — asa
   * arata About You si Trendyol cand steagul lor global e stins. Asta spune
   * „vine". Cine vede lacatul cauta de unde sa-l deschida, cine vede „IN
   * CURAND" asteapta; sunt doua mesaje diferite catre acelasi om.
   *
   * Cand integrarea se livreaza: se scoate `soon`, se pune `id`, id-ul se adauga
   * in lanturile `isUnlocked` / `href` de mai jos — si cardul SE MUTA la locul
   * lui, printre cele livrate. Vezi regula de la `SECTIONS`.
   */
  soon?: true;
};

/**
 * ⚠ IN FIECARE RUBRICA: INTAI CE E LIVRAT, LA URMA CE E „IN CURAND".
 *
 * Lista se randeaza in ordinea scrisa aici, deci ordinea din fisier E ordinea de
 * pe ecran. Un card livrat lasat printre cele „in curand" (unde statea cat timp
 * era doar anuntat) rupe sirul: omul citeste rubrica de sus in jos, se opreste la
 * primul „IN CURAND" si nu mai afla ca sub el mai e ceva ce poate folosi CHIAR
 * ACUM.
 *
 * S-a intamplat la Posta Romana: livrata, dar ramasa intre UPS si Packeta,
 * fiindca acolo statea inainte si acolo i s-a schimbat steagul.
 */
const SECTIONS: { id: string; label: string; integrations: Integration[] }[] = [
  {
    id: "curieri",
    label: "Curieri",
    integrations: [
      /* ═══ INTAI TRANSPORTATORII (1-11), APOI BROKERII (12-19) ═══
         Cei unsprezece de sus duc coletul cu reteaua LOR si se conecteaza pe contractul
         pe care il ai direct cu ei; cei opt de jos revand transportul altora, si
         acolo acelasi curier poate aparea a doua oara, la alt pret. De aia stau
         despartiti, nu amestecati dupa data livrarii integrarii.
         In prima jumatate ordinea e cea a raspandirii pe piata romaneasca, cu cei
         patru locali inaintea celor internationali. Curiera (29.09.2026) sta dupa Posta:
         transportator local, cu reteaua de puncte FANbox, dar cu contract direct cu el. */
      { name: "Fan Courier",   logo: "/integrations/fan-courier.svg", id: "fan-courier" },
      { name: "Cargus",        logo: "/integrations/cargus.svg", id: "cargus" },
      { name: "Sameday",       logo: "/integrations/sameday.webp", id: "sameday" },
      { name: "DPD",           logo: "/integrations/dpd.svg", id: "dpd" },
      { name: "GLS",           logo: "/integrations/gls.svg", id: "gls" },
      { name: "Poșta Română", logo: "/integrations/posta_romana.svg", id: "posta" },
      { name: "Curiera",       logo: "/integrations/curiera.webp", id: "curiera" },
      { name: "Pall-Ex",       logo: "/integrations/pallex.avif", id: "pallex" },
      { name: "FedEx",         logo: "/integrations/fedex.svg", id: "fedex" },
      { name: "UPS",           logo: "/integrations/ups.svg", id: "ups" },
      { name: "DHL",           logo: "/integrations/dhl.svg", id: "dhl" },
      { name: "Colete Online", logo: "/integrations/colete-online.svg", id: "colete" },
      { name: "Woot",          logo: "/integrations/woot.webp",    id: "woot" },
      { name: "eColet",        logo: "/integrations/ecolet.png", id: "ecolet" },
      { name: "SmartShip",     logo: "/integrations/smartship.png", id: "smartship" },
      { name: "Shipo.ro",      logo: "/integrations/shipo.ro.svg", id: "shipo" },
      { name: "Packeta",       logo: "/integrations/packeta.png", id: "packeta" },
      { name: "Innoship",      logo: "/integrations/innoship.svg", id: "innoship" },
      /* e-packet (07.10.2026): broker, un cont si un credit pentru DPD, Sameday, Cargus, FAN,
         Dragon Star si TCE. Ultimul livrat, deci la coada brokerilor. */
      { name: "e-packet",      logo: "/integrations/e-packet.svg", id: "epacket" },
      /* ⚠ Rubrica asta nu mai are NICIUN card „IN CURAND": DHL, ultimul anuntat, s-a
         livrat si a urcat aici. Urmatorul curier doar anuntat se pune SUB linia asta,
         nu pe locul unde statea cat era doar o promisiune. */
    ],
  },
  {
    id: "facturare",
    label: "Facturare",
    integrations: [
      { name: "SmartBill", logo: "/integrations/smartbill.webp", id: "smartbill" },
      { name: "Oblio",     logo: "/integrations/oblio.webp",    filter: "invert(1)", id: "oblio" },
      { name: "fGo",       logo: "/integrations/fgo.svg", id: "fgo" },
      /* Facturis Online (17.11.2026): livrata, deci urca din „IN CURAND" langa fGo. Sigla lor e
         ALBA 100% (masurat), de aici `invert(1)`, ca la Oblio. */
      { name: "Facturis",  logo: "/integrations/facturis.png", filter: "invert(1)", id: "facturis" },
      /* Factureaza.ro si easybill (17.11.2026): case de facturare, ca Facturis. SAGA: contabilitatea,
         primeste documentele emise de oricare casa. Siglele lor au cerneala inchisa sau culoare pe fond
         gol (masurat), deci fara `filter`. */
      { name: "Factureaza.ro", logo: "/integrations/factureaza.ro.webp", id: "factureaza" },
      { name: "easybill",      logo: "/integrations/easybill.png", id: "easybill" },
      { name: "SAGA",          logo: "/integrations/saga.svg", id: "saga" },
    ],
  },
  {
    id: "sms",
    label: "SMS",
    integrations: [
      { name: "Notice.ro", logo: "/integrations/notice.ro.png", id: "notice" },
      /* Avea `scale: 1.3`. Doua schimbari l-au facut de prisos, fiecare venita
         pe alta ramura: viewBox-ul din smso.svg s-a strans pe litere, deci nu
         mai sunt margini goale de compensat, iar locasul a crescut de la 40 la
         64px, deci ii da singur cu 60% mai mult decat inainte. */
      { name: "Smso.ro", logo: "/integrations/smso.svg", id: "smso" },
    ],
  },
  {
    id: "email-marketing",
    label: "Email marketing",
    integrations: [
      { name: "Mailchimp", logo: "/integrations/mailchimp.svg", id: "mailchimp" },
      { name: "Brevo", logo: "/integrations/brevo.svg", id: "brevo" },
      { name: "Klaviyo", logo: "/integrations/klaviyo.svg", id: "klaviyo" },
      /* TheMarketer e automatizare de marketing (email, SMS, recomandari), deci
         sta langa Klaviyo, nu la „Marketing" — acolo sunt pixeli si feed-uri. */
      { name: "TheMarketer", logo: "/integrations/themarketer.svg", id: "themarketer" },
    ],
  },
  {
    id: "plati",
    label: "Procesatori de plati",
    integrations: [
      { name: "Stripe",           logo: "/integrations/stripe.svg", id: "stripe" },
      { name: "Netopia Payments", logo: "/integrations/netopia.svg", filter: "invert(1)", id: "netopia" },
      { name: "BT iPay",          logo: "/integrations/ipay.webp", id: "ipay" },
      { name: "Klarna",           logo: "/integrations/klarna.svg", id: "klarna" },
      { name: "Revolut",          logo: "/integrations/revolut.svg", id: "revolut" },
      /* tbi bank (15.11.2026): plata in rate. Livrata, deci urca din „IN CURAND" langa Revolut. */
      { name: "tbi bank",         logo: "/integrations/tbi.svg", id: "tbi" },
      /* PayU (05.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "PayU",             logo: "/integrations/payu.png", id: "payu" },
      /* Viva (05.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "Viva.com",         logo: "/integrations/viva.png", id: "viva" },
      /* LibraPay (05.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "Libra Pay",        logo: "/integrations/librapay.png", id: "librapay" },
      /* ING WebPay (06.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "ING WebPay",       logo: "/integrations/ing.webp", id: "ingwebpay" },
      /* UniCredit eGenius (07.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "UniCredit eGenius", logo: "/integrations/unicredit.png", id: "egenius" },
      /* BCR GP webpay (07.12.2026): livrata, deci urca din „IN CURAND" langa ceilalti procesatori activi. */
      { name: "BCR GP webpay",    logo: "/integrations/bcr.webp", id: "gpwebpay" },
      { name: "EuPlatesc",        logo: "/integrations/euplatesc.svg", soon: true },
    ],
  },
  {
    id: "marketplace",
    label: "Marketplace",
    integrations: [
      { name: "OLX", logo: "/integrations/olx.svg", id: "olx" },
      { name: "About You", logo: "/integrations/aboutyou.png", id: "aboutyou" },
      { name: "Trendyol", logo: "/integrations/trendyol.svg", id: "trendyol" },
      { name: "eMAG", logo: "/integrations/emag.webp", id: "emag" },
      /* ⚠ CE MERGE AZI STA INAINTEA LUI „IN CURAND", in fiecare rubrica. Pepita a fost livrata
         pe 08.09.2026 si a ramas trei randuri mai jos, sub trei integrari care nu exista inca:
         un comerciant care se uita peste rubrica se opreste la primul „In curand" si crede ca de
         acolo incolo nu mai e nimic de folosit. Paza e `ordinea-integrarilor.test.ts`. */
      { name: "Pepita.com",  logo: "/integrations/pepita.svg", id: "pepita" },
      { name: "easySales",   logo: "/integrations/easysales.webp", id: "easysales" },
      /* Compari.ro (23.11.2026): livrata, deci urca din „IN CURAND" langa easySales. Nu e marketplace in
         sens strict: e comparator de preturi (trimite trafic in magazinul TAU, ca Google Merchant Center)
         si isi ia produsele dintr-un feed, `{magazin}/compari.xml`. Sta aici fiindca e cea mai apropiata
         rubrica si fiindca aici o cauta un comerciant. */
      { name: "Compari.ro",  logo: "/integrations/compari.ro.png", id: "compari" },
      /* Altex si Okazii.ro (04.12.2026): livrate, deci urca din „IN CURAND” langa Compari.ro. */
      { name: "Altex",       logo: "/integrations/altex.webp", id: "altex" },
      { name: "Okazii.ro",   logo: "/integrations/okazii.ro.svg", id: "okazii" },
      /* Nici BaseLinker nu e marketplace in sens strict: e un administrator de comenzi peste mai
         multe canale. Daca se face vreodata o rubrica „Canale de vanzare" sau „Comparatoare",
         acolo se muta, impreuna cu Compari.ro. Livrata pe 04.12.2026. */
      { name: "BaseLinker",  logo: "/integrations/baselinker.png", id: "baselinker" },
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    integrations: [
      { name: "Facebook Pixel", logo: "/integrations/facebook-pixel.svg", id: "facebook-pixel" },
      { name: "TikTok Pixel",   logo: "/integrations/tiktok-pixel.svg", id: "tiktok-pixel" },
      { name: "Google Ads",     logo: "/integrations/google-ads.svg", id: "google-ads" },
      { name: "Google Merchant Center", logo: "/integrations/google-merchant-center.svg", id: "google-merchant" },
      { name: "Facebook Catalog", logo: "/integrations/facebook-pixel.svg", id: "facebook-catalog" },
      /* Hontrio (25.10.2026): campanii Google Ads conduse din catalog si din vanzari. Cat timp
         `HONTRIO_LIVE` e stins, cardul il vad doar magazinele deja conectate: lor trebuie sa le ramana
         la vedere legatura si butonul care o opreste. Vezi `hontrioVizibil`. */
      { name: "Hontrio",          logo: "/integrations/hontrio.png", id: "hontrio" },
      /* OptinMonster (13.12.2026): ferestre, bare si formulare de abonare facute in contul comerciantului.
         „Activ” cere si domeniu propriu: scriptul lor se incarca numai acolo (`optinMonsterPeGazda`). */
      { name: "OptinMonster",     logo: "/integrations/optinmonster.png", id: "optinmonster" },
    ],
  },
  {
    id: "statistici",
    label: "Statistici",
    integrations: [
      { name: "Google Analytics", logo: "/integrations/google-analytics.svg", id: "google-analytics" },
    ],
  },
  {
    /* Ferestre de chat: altceva decat marketingul. Acolo vorbesti TU catre client,
       aici clientul catre tine. Livrate toate patru pe 22.11.2026: fiecare isi pune
       butonul de chat in magazin, iar „Activ” sta pe cel mult una, fiindca doua
       chaturi in aceeasi pagina se calca intre ele. Vezi `lib/suport/config.ts`. */
    id: "suport",
    label: "Suport clienti",
    integrations: [
      { name: "Tidio",    logo: "/integrations/tidio.png", id: "tidio" },
      { name: "Intercom", logo: "/integrations/intercom.svg", id: "intercom" },
      { name: "Zendesk",  logo: "/integrations/zendesk.svg", id: "zendesk" },
      { name: "Tawk.to",  logo: "/integrations/tawkto.png", id: "tawkto" },
    ],
  },
];

/**
 * Citeste rolul, si o face doar cand chiar e nevoie.
 *
 * ⚠ Se cheama din a doua ramura a lui `||`, deci cat timp `GOOGLE_MERCHANT_LIVE`
 * e aprins nu se executa deloc: niciun drum catre baza. Scoasa afara ca functie
 * tocmai ca sa nu se poata strecura inapoi in corpul paginii, unde ar rula mereu.
 */
async function esteAdmin(userId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.from("users_profile").select("role").eq("id", userId).single();
  return data?.role === "admin";
}

export default async function IntegrationsPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { business, settings: preloadedSettings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  /*
   * Fara magazin (poarta l-a refuzat: un membru fara `integrari.vede`, sau un cont fara niciun magazin), pagina nu se
   * arata: pana la etapa E7 lista se desena oricum, goala de date, iar un om fara voie la integrari ar fi vazut-o.
   */
  if (!business) redirect("/dashboard");

  /*
    Google Merchant e deschis tuturor (verificarea OAuth aprobata pe 21.07.2026).
    `GOOGLE_MERCHANT_LIVE` a ramas intrerupatorul de avarie: stins, cardul se vede
    doar de catre admini.

    ⚠⚠ INTEROGAREA SE FACE DOAR CAND CHIAR SE FOLOSESTE RASPUNSUL (22.09.2026).

    Era `GOOGLE_MERCHANT_LIVE || profile?.role === "admin"`, cu citirea rolului
    facuta INAINTE, neconditionat. Cat timp intrerupatorul e aprins, `||` se opreste
    la primul operand si rolul nu se citeste niciodata — dar drumul pana la baza se
    facea oricum, la FIECARE deschidere a paginii.

    ⚠ Si e chiar pagina la care comerciantul se intoarce dupa fiecare integrare, cu
    sageata din antet. Masurat pe productie, raspunsul RSC al paginii asta lua intre
    378 si 631 ms, cu un prag de retea de 65 ms: restul sunt drumuri catre server si
    catre baza, iar asta era unul dintre ele, pe degeaba.
  */
  const gmcAvailable = GOOGLE_MERCHANT_LIVE || await esteAdmin(user.id);
  const aboutyouAvailable = aboutyouGloballyEnabled();
  const trendyolAvailable = trendyolGloballyEnabled();
  /* easySales: comutatorul de lansare; administratorii il vad si stins, pentru proba de dinaintea lansarii. */
  const easysalesAvailable = easysalesPermisPentru(business?.id) || await esteAdmin(user.id);
  /*
   * ⚠ eMAG cere DOUA conditii, nu una. Pe langa intrerupatorul obisnuit, are
   * nevoie de releul cu IP fix: eMAG accepta apeluri numai de la adrese albite,
   * iar Vercel n-are IP de iesire. Fara `EMAG_PROXY_URL` nu merge pentru NIMENI,
   * deci lacatul e raspunsul cinstit — mai bine decat sa lasam pe cineva sa intre
   * si sa completeze un formular care n-are cum sa reuseasca.
   */
  const emagAvailable = emagGloballyEnabled() && iesireEmag().eroare === null;
  /* Okazii.ro si Altex (04.12.2026): intrerupatoarele lor (`OKAZII_LIVE`, `ALTEX_LIVE`), pornite implicit. */
  const okaziiAvailable = okaziiGloballyEnabled();
  const altexAvailable = altexGloballyEnabled();
  /* BaseLinker (04.12.2026): intrerupatorul lui (`BASELINKER_LIVE`), pornit implicit. */
  const baselinkerAvailable = baselinkerGloballyEnabled();
  // Google Analytics is unlocked for everyone: the manual Measurement ID path
  // works without OAuth, so the card no longer waits for verification.

  let smsoActive = false;
  let noticeActive = false;
  let smartbillActive = false;
  let stripeActive = false;
  let netopiaActive = false;
  let ipayActive = false;
  let klarnaActive = false;
  let revolutActive = false;
  let tbiActive = false;
  let payuActive = false;
  let vivaActive = false;
  let librapayActive = false;
  let ingwebpayActive = false;
  let egeniusActive = false;
  let gpwebpayActive = false;
  let wootActive = false;
  let coleteActive = false;
  let glsActive = false;
  let pallexActive = false;
  let ecoletActive = false;
  let postaActive = false;
  let curieraActive = false;
  let epacketActive = false;
  let packetaActive = false;
  let smartshipActive = false;
  let shipoActive = false;
  let fedexActive = false;
  let upsActive = false;
  let dhlActive = false;
  let innoshipActive = false;
  let oblioActive = false;
  let fgoActive = false;
  let facturisActive = false;
  let factureazaActive = false;
  let easybillActive = false;
  let sagaActive = false;
  let cargusActive = false;
  let dpdActive = false;
  let fanCourierActive = false;
  let samedayActive = false;
  let fbActive = false;
  let ttActive = false;
  let googleActive = false;
  let googleMerchantActive = false;
  let googleAnalyticsActive = false;
  let olxActive = false;
  let aboutyouActive = false;
  let trendyolActive = false;
  let emagActive = false;
  let pepitaActive = false;
  let easysalesActive = false;
  let okaziiActive = false;
  let altexActive = false;
  let baselinkerActive = false;
  let mailchimpActive = false;
  let brevoActive = false;
  let klaviyoActive = false;
  let theMarketerActive = false;
  /* Chatul de suport: un singur furnizor poate fi pornit, deci „Activ” sta pe cel mult un card din rubrica. */
  let chatPornit: FurnizorSuport | null = null;
  if (business) {
    const settings = preloadedSettings;
    smsoActive = (settings?.smso_config as SmsoConfig | null)?.enabled === true;
    noticeActive = (settings?.notice_config as NoticeConfig | null)?.enabled === true;
    smartbillActive = (settings?.smartbill_config as SmartbillConfig | null)?.enabled === true;
    const sc = settings?.stripe_config as StripeConfig | null;
    stripeActive = !!(sc?.enabled && sc?.charges_enabled);
    const nc = settings?.netopia_config as NetopiaConfig | null;
    netopiaActive = !!(nc?.enabled && nc?.pos_signature && nc?.api_key);
    const ic = settings?.ipay_config as IPayConfig | null;
    ipayActive = !!(ic?.enabled && ic?.username && ic?.password);
    const kc = settings?.klarna_config as KlarnaConfig | null;
    klarnaActive = !!(kc?.enabled && kc?.username && kc?.password);
    const rc = settings?.revolut_config as RevolutConfig | null;
    revolutActive = !!(rc?.enabled && rc?.secret_key);
    /* `tbiGata` insasi: aceeasi regula ca la checkout si in Setari (si cheia privata, fara de care
       o aprobare n-ar ajunge la comanda). */
    tbiActive = tbiGata(settings?.tbi_config);
    /* `payuGata` insasi: aceeasi regula ca la checkout si in Setari (si „second key”, fara de care notificarile nu se verifica). */
    payuActive = payuGata(settings?.payu_config);
    /* `vivaGata` insasi: aceeasi regula ca la checkout si in Setari (si sursa de plata creata de Edinio). */
    vivaActive = vivaGata(settings?.viva_config);
    /* `librapayGata` insasi: aceeasi regula ca la checkout si in Setari (datele comerciantului si cheia de semnare). */
    librapayActive = librapayGata(settings?.librapay_config);
    /* `ingwebpayGata` insasi: aceeasi regula ca la checkout si in Setari (si cu datele de acces nerefuzate de ING). */
    ingwebpayActive = ingwebpayGata(settings?.ingwebpay_config);
    /* `egeniusGata` insasi: aceeasi regula ca la checkout si in Setari (si cu datele de acces nerefuzate de banca). */
    egeniusActive = egeniusGata(settings?.egenius_config);
    /* `gpwebpayGata` insasi: aceeasi regula ca la checkout si in Setari (si cu cheile nerefuzate de banca). */
    gpwebpayActive = gpwebpayGata(settings?.gpwebpay_config);
    const wc = settings?.woot_config as WootConfig | null;
    wootActive = !!(wc?.enabled && wc?.public_key && wc?.secret_key);
    const cc = settings?.colete_config as COConfig | null;
    coleteActive = !!(cc?.enabled && cc?.client_id && cc?.client_secret);
    /* Aceeasi regula de „configurat" ca in orders/[orderId]/page.tsx si in
       settings/page.tsx: fara `client_number` MyGLS nu stie pe ce contract emite. */
    const gc = settings?.gls_config as GlsConfig | null;
    glsActive = !!(gc?.enabled && gc?.username && gc?.client_number);
    /* Aceeasi regula de „configurat" ca in orders/[orderId]/page.tsx, in
       settings/page.tsx si in `pallexGata`: ClientPlus se autentifica prin HTTP
       Basic, deci fara utilizator si parola nu se poate crea nicio partida. */
    const pe = settings?.pallex_config as PallExConfig | null;
    pallexActive = !!(pe?.enabled && pe?.username);
    /* Aceeasi regula ca in `ecoletGata` si ca in settings/page.tsx: eColet are o
       singura credentiala, tokenul din panel.ecolet.ro. */
    const ec = settings?.ecolet_config as EcoletConfig | null;
    ecoletActive = !!(ec?.enabled && ec?.api_token);
    /* Aceeasi regula ca in `postaGata` si ca in settings/page.tsx. `cod_trimitere`
       intra in ea desi nu e credentiala: fara el nu pleaca niciun AWB, deci un
       card verde ar minti. */
    const ioc = settings?.innoship_config as InnoshipConfig | null;
    /* Aceeasi regula ca in `innoshipGata`: cheia si id-ul depozitului. */
    innoshipActive = !!(ioc?.enabled && ioc?.api_key && ioc?.external_client_location);
    const poc = settings?.posta_config as PostaConfig | null;
    postaActive = !!(poc?.enabled && poc?.username && poc?.cod_trimitere);
    /* ⚠ `curieraGata` INSASI, nu o copie: aceeasi functie hotaraste in Setari, in pagina
       comenzii, in checkout si in lot. Cere si adresa de ridicare: fara ea orice AWB iese
       ciorna refuzata, deci un card verde ar minti. */
    curieraActive = curieraGata(settings?.curiera_config as CurieraConfig | null);
    /* `epacketGata` insasi: aceeasi regula ca in Setari, pagina comenzii, checkout si lot. */
    epacketActive = epacketGata(settings?.epacket_config as EpacketConfig | null);
    /* Aceeasi regula ca in `packetaGata`: parola API si eticheta de expeditor.
       `eshop` intra in ea desi nu e credentiala — fara el nu pleaca niciun colet,
       iar un nume gresit CREEAZA tacut un expeditor nou la ei. */
    const pkc = settings?.packeta_config as { enabled?: boolean; api_password?: string; eshop?: string } | null;
    packetaActive = !!(pkc?.enabled && pkc?.api_password && pkc?.eshop);

    /* ⚠ Aceeasi regula ca in `smartshipGata`, in pagina comenzii si in checkout:
       cheia de API SI adresa de ridicare cu id-ul ei NUMERIC de localitate. Fara
       `city`, fiecare cerere cade pe validare, deci cardul ar arata „conectat"
       pentru o integrare care nu poate emite nimic. */
    const ssc = settings?.smartship_config as { enabled?: boolean; api_key?: string; expeditor?: { name?: string; address?: string; phone?: string; city?: number } } | null;
    smartshipActive = !!(
      ssc?.enabled && ssc?.api_key && ssc?.expeditor?.name && ssc?.expeditor?.address
      && ssc?.expeditor?.phone && Number(ssc?.expeditor?.city) > 0
    );
    /* ⚠ Aceeasi regula ca in `shipoGata`, in Setari → Livrare si in checkout:
       cheia de API SI adresa de ridicare. Fara `sender_address_id`, `POST /rates`
       nici nu se poate forma, deci cardul ar arata „conectat" pentru o integrare
       care nu poate produce niciun pret. */
    const shc = settings?.shipo_config as { enabled?: boolean; api_key?: string; sender_address_id?: number } | null;
    shipoActive = !!(shc?.enabled && shc?.api_key && Number(shc?.sender_address_id) > 0);

    /* ⚠ Aceeasi regula ca in `fedexGata`, in Setari → Livrare, in pagina comenzii
       si in checkout: amandoua credentialele, numarul de cont SI adresa de
       expeditie cu cod postal. Romania e tara „postal-aware" la FedEx — fara codul
       postal cotarea raspunde `POSTALCODE.ZIPCODE.REQUIRED`, deci cardul ar arata
       „conectat" pentru o integrare care nu poate produce niciun pret. */
    const fxc = settings?.fedex_config as {
      enabled?: boolean; client_id?: string; client_secret?: string; account_number?: string;
      expeditor?: { oras?: string; cod_postal?: string };
    } | null;
    fedexActive = !!(
      fxc?.enabled && fxc?.client_id && fxc?.client_secret && fxc?.account_number
      && fxc?.expeditor?.oras && fxc?.expeditor?.cod_postal
    );

    /* ⚠ Aceeasi regula ca in `upsGata`, in Setari → Livrare, in pagina comenzii si in
       checkout: amandoua credentialele, numarul de cont SI adresa de expeditie cu cod
       postal. UPS nu are nomenclator de judete romanesti, iar cotarea lor cere un cod de
       judet de exact doua caractere — deci codul postal ramane singurul semnal dupa care
       pot zona ruta, iar fara el cardul ar arata „conectat" pentru o integrare care nu
       poate produce niciun pret. */
    const upc = settings?.ups_config as {
      enabled?: boolean; client_id?: string; client_secret?: string; account_number?: string;
      expeditor?: { oras?: string; cod_postal?: string };
    } | null;
    upsActive = !!(
      upc?.enabled && upc?.client_id && upc?.client_secret && upc?.account_number
      && upc?.expeditor?.oras && upc?.expeditor?.cod_postal
    );

    /* ⚠ Aceeasi regula ca in `dhlGata`, in Setari → Livrare, in pagina comenzii si in
       checkout: utilizatorul, parola, numarul de cont SI adresa de expeditie cu cod
       postal. Codul postal e in ea fiindca `postalCode` e cheie obligatorie in
       `shipperDetails` la cotare — fara el DHL nu intoarce niciun tarif, deci cardul ar
       arata „conectat" pentru o integrare care nu poate produce niciun pret.
       ⚠ Campurile se numesc `username` / `password`, NU `client_id` / `client_secret` ca
       la FedEx si UPS de deasupra. Copiat de acolo fara redenumire, blocul ar citi
       campuri inexistente si cardul ar ramane vesnic „Configureaza", oricat de bine ar fi
       configurat DHL-ul — fara nicio eroare, fiindca `settings` e citit ca `unknown`. */
    const dhc = settings?.dhl_config as {
      enabled?: boolean; username?: string; password?: string; account_number?: string;
      expeditor?: { oras?: string; cod_postal?: string };
    } | null;
    dhlActive = !!(
      dhc?.enabled && dhc?.username && dhc?.password && dhc?.account_number
      && dhc?.expeditor?.oras && dhc?.expeditor?.cod_postal
    );

    const oc = settings?.oblio_config as OblioConfig | null;
    oblioActive = !!(oc?.enabled && oc?.client_id && oc?.cif && oc?.series_invoice);
    const fc = settings?.fgo_config as FgoConfig | null;
    fgoActive = !!(fc?.enabled && fc?.cod_unic && fc?.private_key && fc?.serie);
    /* `facturisGata` insasi: aceeasi regula ca in pagina comenzii, lista, lotul si facturarea automata. */
    facturisActive = facturisGata(settings?.facturis_config);
    /* La fel: regula fiecarei integrari, aceeasi ca in pagina comenzii, lista, lot si cronuri. */
    factureazaActive = factureazaGata(settings?.factureaza_config);
    easybillActive = easybillGata(settings?.easybill_config);
    sagaActive = sagaGata(settings?.saga_config);
    const cg = settings?.cargus_config as CargusConfig | null;
    cargusActive = !!(cg?.enabled && cg?.username && cg?.subscription_key && cg?.location_id);
    const dg = settings?.dpd_config as DpdConfig | null;
    dpdActive = !!(dg?.enabled && dg?.username && dg?.client_id);
    const fg = settings?.fan_courier_config as FanCourierConfig | null;
    fanCourierActive = !!(fg?.enabled && fg?.username && fg?.client_id);
    const sg = settings?.sameday_config as SamedayConfig | null;
    samedayActive = !!(sg?.enabled && sg?.username && sg?.pickup_point_id);
    const mg = settings?.marketing_config as MarketingConfig | null;
    fbActive = !!mg?.facebook_pixel_id?.trim();
    ttActive = !!mg?.tiktok_pixel_id?.trim();
    googleActive = !!mg?.google_tag_id?.trim();
    const gmc = settings?.google_merchant_config as { connected?: boolean } | null;
    googleMerchantActive = !!gmc?.connected;
    const ga = settings?.google_analytics_config as { connected?: boolean } | null;
    googleAnalyticsActive = !!ga?.connected;
    const olx = settings?.olx_config as { connected?: boolean } | null;
    olxActive = !!olx?.connected;
    const ay = settings?.aboutyou_config as { connected?: boolean } | null;
    aboutyouActive = !!ay?.connected;
    const ty = settings?.trendyol_config as { connected?: boolean } | null;
    trendyolActive = !!ty?.connected;
    const em = settings?.emag_config as { connected?: boolean } | null;
    emagActive = !!em?.connected;
    /* ⚠ La Pepita nu exista `connected`: nu avem cum sa aflam ca EI au acceptat conexiunea.
       Steagul spune doar ca integrarea e pornita la noi si ca are adresele generate. */
    const pep = settings?.pepita_config as { activ?: boolean } | null;
    pepitaActive = pep?.activ === true;
    const okz = (settings as { okazii_config?: { connected?: boolean; needs_reconnect?: boolean } | null } | null)?.okazii_config;
    okaziiActive = okz?.connected === true && okz?.needs_reconnect !== true;
    const alx = (settings as { altex_config?: { connected?: boolean; needs_reconnect?: boolean } | null } | null)?.altex_config;
    altexActive = alx?.connected === true && alx?.needs_reconnect !== true;
    const bl = (settings as { baselinker_config?: { connected?: boolean; needs_reconnect?: boolean } | null } | null)?.baselinker_config;
    baselinkerActive = bl?.connected === true && bl?.needs_reconnect !== true;
    const es = (settings as { easysales_config?: { connected?: boolean } | null } | null)?.easysales_config;
    easysalesActive = es?.connected === true;
    const mch = settings?.mailchimp_config as MailchimpConfig | null;
    mailchimpActive = !!(mch?.enabled && mch?.audience_id);
    const bv = settings?.brevo_config as BrevoConfig | null;
    brevoActive = !!(bv?.enabled && bv?.list_id);
    const kv = settings?.klaviyo_config as KlaviyoConfig | null;
    klaviyoActive = !!(kv?.enabled && kv?.list_id);
    /* theMarketer: pornit cu cele trei chei (citit cu clientul omului, deci cheia REST e `enc.v1.…`, nevida). */
    theMarketerActive = theMarketerGata(settings?.themarketer_config);
    /* `furnizorPornit` insasi: aceeasi regula ca in vitrina (pornit, cu identificatorul furnizorului ales in forma buna). */
    chatPornit = furnizorPornit(settings?.suport_config);
  }

  /*
   * Hontrio n-are configurare in `store_settings`: legatura sta in `hontrio_conexiuni`, care are RLS
   * fara politici, deci se citeste cu cheia de serviciu (magazinul e al omului, din
   * `getCachedBusinessWithSettings`). O citire cazuta inseamna doar card ascuns, nu o pagina picata.
   */
  let hontrioActive = false;
  if (business) {
    try {
      hontrioActive = !!(await conexiuneaActiva(createAdminClient(), business.id));
    } catch {
      hontrioActive = false;
    }
  }
  const hontrioVizibil = HONTRIO_LIVE || hontrioActive;

  /*
   * OptinMonster: „Activ” cand face ceva pentru magazin. Ori primeste abonati prin webhook (nu cere domeniu),
   * ori are campaniile pornite pe domeniul propriu, fiindca scriptul lor se incarca numai acolo (vezi
   * `optinMonsterPeGazda`). Domeniul se citeste doar cand campaniile sunt pornite si primirea nu a hotarat
   * deja: magazinele fara OptinMonster nu platesc drumul la baza (vezi nota de mai sus despre interogarile
   * facute degeaba).
   */
  let optinMonsterActive = !!business && optinMonsterPrimeste(preloadedSettings?.optinmonster_config);
  if (business && !optinMonsterActive && optinMonsterGata(preloadedSettings?.optinmonster_config)) {
    const { data: cuDomeniu } = await createAdminClient().from("businesses").select("custom_domain").eq("id", business.id).maybeSingle();
    optinMonsterActive = !!((cuDomeniu as { custom_domain?: string | null } | null)?.custom_domain ?? "").trim();
  }

  return (
    <div className="p-6 max-w-4xl">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-foreground mb-1">Integrari</h1>
        <p className="text-sm text-muted-foreground">
          Conecteaza-ti magazinul cu servicii externe pentru a automatiza livrarea, facturarea, platile si marketingul.
        </p>
      </div>

      {/*
        Bannerul Hontrio (24.11.2026), in capul paginii, cerut de proprietar.

        ⚠ PENTRU TOATA LUMEA, si pentru magazinele deja conectate (25.11.2026).
        Prima forma il ascundea celor conectati, iar proprietarul l-a cautat si
        nu l-a mai gasit: „era un banner promotional practic, ar trebui sa apara
        la toata lumea”. Celui conectat butonul principal ii deschide aplicatia
        Hontrio, nu formularul de cont nou (`conectat`).

        ⚠ NU ATARNA DE `HONTRIO_LIVE`. Intrerupatorul acela hotaraste daca se vede
        CARDUL din rubrica; bannerul e promovarea ceruta acum, pentru toata lumea.
      */}
      <BannerHontrio businessId={business?.id ?? null} conectat={hontrioActive} />

      <div className="space-y-8">
        {SECTIONS.map((section) => (
          <div key={section.id}>
            <div className="flex items-center gap-3 mb-3">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">
                {section.label}
              </span>
              <div className="flex-1 h-px bg-border" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {/*
                ⚠ CE MERGE AZI, INTAI; „IN CURAND", LA FINAL — si sortat AICI, nu doar scris
                asa in lista. Pepita a fost livrata pe 08.09.2026 si a ramas sub trei
                integrari care nu exista inca: un comerciant care se uita peste rubrica se
                opreste la primul „In curand" si crede ca de acolo incolo nu mai e nimic de
                folosit. Scrisa doar in lista, regula se pierde la prima integrare adaugata
                la coada.

                ⚠ SE SORTEAZA DUPA `soon`, NU dupa `isUnlocked`. Lacatul si „In curand" spun
                doua lucruri diferite: una exista si asteapta o conditie, cealalta nu exista.
                Si `isUnlocked` atarna de intrerupatoare de mediu, deci ordinea ar fi sarit
                de la o desfasurare la alta.

                Sortarea e STABILA (ES2019), deci ordinea scrisa in fiecare grupa ramane.
              */}
              {[...section.integrations]
                .filter((i) => i.id !== "hontrio" || hontrioVizibil)
                .sort((a, b) => (a.soon ? 1 : 0) - (b.soon ? 1 : 0))
                .map((integration) => {
                /* Decis INAINTE de lanturile de mai jos. Fara `id` ar cadea
                   oricum pe ramura fara link, dar ar iesi cu LACAT — vezi
                   comentariul de la `soon` in tipul `Integration`: lacatul si
                   „IN CURAND" spun doua lucruri diferite. */
                if (integration.soon) {
                  return <CardInCurand key={integration.name} integration={integration} />;
                }

                const isUnlocked = integration.id === "notice" || integration.id === "smso" || integration.id === "smartbill" || integration.id === "stripe" || integration.id === "netopia" || integration.id === "ipay" || integration.id === "klarna" || integration.id === "revolut" || integration.id === "tbi" || integration.id === "payu" || integration.id === "viva" || integration.id === "librapay" || integration.id === "ingwebpay" || integration.id === "egenius" || integration.id === "gpwebpay" || integration.id === "woot" || integration.id === "colete" || integration.id === "gls" || integration.id === "pallex" || integration.id === "ecolet" || integration.id === "posta" || integration.id === "curiera" || integration.id === "epacket" || integration.id === "innoship" || integration.id === "packeta" || integration.id === "smartship" || integration.id === "shipo" || integration.id === "fedex" || integration.id === "ups" || integration.id === "dhl" || integration.id === "oblio" || integration.id === "fgo" || integration.id === "facturis" || integration.id === "factureaza" || integration.id === "easybill" || integration.id === "saga" || integration.id === "cargus" || integration.id === "dpd" || integration.id === "fan-courier" || integration.id === "sameday" || integration.id === "facebook-pixel" || integration.id === "tiktok-pixel" || integration.id === "google-ads" || integration.id === "facebook-catalog" || integration.id === "mailchimp" || integration.id === "brevo" || integration.id === "klaviyo" || integration.id === "themarketer" || (integration.id === "google-merchant" && gmcAvailable) || integration.id === "google-analytics" || integration.id === "olx" || (integration.id === "aboutyou" && aboutyouAvailable) || (integration.id === "trendyol" && trendyolAvailable) || (integration.id === "emag" && emagAvailable) || (integration.id === "okazii" && okaziiAvailable) || (integration.id === "altex" && altexAvailable) || (integration.id === "baselinker" && baselinkerAvailable) || integration.id === "pepita" || integration.id === "compari" || (integration.id === "easysales" && easysalesAvailable) || integration.id === "hontrio" || integration.id === "tidio" || integration.id === "tawkto" || integration.id === "intercom" || integration.id === "zendesk" || integration.id === "optinmonster";
                const isActive = integration.id === "notice" ? noticeActive : integration.id === "smso" ? smsoActive : integration.id === "smartbill" ? smartbillActive : integration.id === "stripe" ? stripeActive : integration.id === "netopia" ? netopiaActive : integration.id === "ipay" ? ipayActive : integration.id === "klarna" ? klarnaActive : integration.id === "revolut" ? revolutActive : integration.id === "tbi" ? tbiActive : integration.id === "payu" ? payuActive : integration.id === "viva" ? vivaActive : integration.id === "librapay" ? librapayActive : integration.id === "ingwebpay" ? ingwebpayActive : integration.id === "egenius" ? egeniusActive : integration.id === "gpwebpay" ? gpwebpayActive : integration.id === "woot" ? wootActive : integration.id === "colete" ? coleteActive : integration.id === "gls" ? glsActive : integration.id === "pallex" ? pallexActive : integration.id === "ecolet" ? ecoletActive : integration.id === "posta" ? postaActive : integration.id === "curiera" ? curieraActive : integration.id === "epacket" ? epacketActive : integration.id === "innoship" ? innoshipActive : integration.id === "packeta" ? packetaActive : integration.id === "smartship" ? smartshipActive : integration.id === "shipo" ? shipoActive : integration.id === "fedex" ? fedexActive : integration.id === "ups" ? upsActive : integration.id === "dhl" ? dhlActive : integration.id === "oblio" ? oblioActive : integration.id === "fgo" ? fgoActive : integration.id === "facturis" ? facturisActive : integration.id === "factureaza" ? factureazaActive : integration.id === "easybill" ? easybillActive : integration.id === "saga" ? sagaActive : integration.id === "cargus" ? cargusActive : integration.id === "dpd" ? dpdActive : integration.id === "fan-courier" ? fanCourierActive : integration.id === "sameday" ? samedayActive : integration.id === "facebook-pixel" ? fbActive : integration.id === "tiktok-pixel" ? ttActive : integration.id === "google-ads" ? googleActive : integration.id === "google-merchant" ? googleMerchantActive : integration.id === "mailchimp" ? mailchimpActive : integration.id === "brevo" ? brevoActive : integration.id === "klaviyo" ? klaviyoActive : integration.id === "themarketer" ? theMarketerActive : integration.id === "google-analytics" ? googleAnalyticsActive : integration.id === "olx" ? olxActive : integration.id === "aboutyou" ? aboutyouActive : integration.id === "trendyol" ? trendyolActive : integration.id === "emag" ? emagActive : integration.id === "pepita" ? pepitaActive : integration.id === "okazii" ? okaziiActive : integration.id === "altex" ? altexActive : integration.id === "baselinker" ? baselinkerActive : integration.id === "easysales" ? easysalesActive : integration.id === "hontrio" ? hontrioActive : integration.id === "optinmonster" ? optinMonsterActive : integration.id === "tidio" || integration.id === "tawkto" || integration.id === "intercom" || integration.id === "zendesk" ? chatPornit === integration.id : false;
                const href = integration.id === "notice" ? "/dashboard/features/notice" : integration.id === "smso" ? "/dashboard/features/smso" : integration.id === "smartbill" ? "/dashboard/features/smartbill" : integration.id === "stripe" ? "/dashboard/features/stripe" : integration.id === "netopia" ? "/dashboard/features/netopia" : integration.id === "ipay" ? "/dashboard/features/ipay" : integration.id === "klarna" ? "/dashboard/features/klarna" : integration.id === "revolut" ? "/dashboard/features/revolut" : integration.id === "tbi" ? "/dashboard/features/tbi" : integration.id === "payu" ? "/dashboard/features/payu" : integration.id === "viva" ? "/dashboard/features/viva" : integration.id === "librapay" ? "/dashboard/features/librapay" : integration.id === "ingwebpay" ? "/dashboard/features/ingwebpay" : integration.id === "egenius" ? "/dashboard/features/egenius" : integration.id === "gpwebpay" ? "/dashboard/features/gpwebpay" : integration.id === "woot" ? "/dashboard/features/woot" : integration.id === "colete" ? "/dashboard/features/colete" : integration.id === "gls" ? "/dashboard/features/gls" : integration.id === "pallex" ? "/dashboard/features/pallex" : integration.id === "ecolet" ? "/dashboard/features/ecolet" : integration.id === "posta" ? "/dashboard/features/posta" : integration.id === "curiera" ? "/dashboard/features/curiera" : integration.id === "epacket" ? "/dashboard/features/epacket" : integration.id === "innoship" ? "/dashboard/features/innoship" : integration.id === "packeta" ? "/dashboard/features/packeta" : integration.id === "smartship" ? "/dashboard/features/smartship" : integration.id === "shipo" ? "/dashboard/features/shipo" : integration.id === "fedex" ? "/dashboard/features/fedex" : integration.id === "ups" ? "/dashboard/features/ups" : integration.id === "dhl" ? "/dashboard/features/dhl" : integration.id === "oblio" ? "/dashboard/features/oblio" : integration.id === "fgo" ? "/dashboard/features/fgo" : integration.id === "facturis" ? "/dashboard/features/facturis" : integration.id === "factureaza" ? "/dashboard/features/factureaza" : integration.id === "easybill" ? "/dashboard/features/easybill" : integration.id === "saga" ? "/dashboard/features/saga" : integration.id === "cargus" ? "/dashboard/features/cargus" : integration.id === "dpd" ? "/dashboard/features/dpd" : integration.id === "fan-courier" ? "/dashboard/features/fan-courier" : integration.id === "sameday" ? "/dashboard/features/sameday" : integration.id === "facebook-pixel" ? "/dashboard/features/facebook-pixel" : integration.id === "tiktok-pixel" ? "/dashboard/features/tiktok-pixel" : integration.id === "google-ads" ? "/dashboard/features/google-ads" : integration.id === "facebook-catalog" ? "/dashboard/features/facebook-catalog" : integration.id === "google-merchant" ? "/dashboard/features/google-merchant" : integration.id === "mailchimp" ? "/dashboard/features/mailchimp" : integration.id === "brevo" ? "/dashboard/features/brevo" : integration.id === "klaviyo" ? "/dashboard/features/klaviyo" : integration.id === "themarketer" ? "/dashboard/features/themarketer" : integration.id === "google-analytics" ? "/dashboard/features/google-analytics" : integration.id === "olx" ? "/dashboard/features/olx" : integration.id === "aboutyou" ? "/dashboard/features/aboutyou" : integration.id === "trendyol" ? "/dashboard/features/trendyol" : integration.id === "emag" ? "/dashboard/features/emag" : integration.id === "pepita" ? "/dashboard/features/pepita" : integration.id === "okazii" ? "/dashboard/features/okazii" : integration.id === "altex" ? "/dashboard/features/altex" : integration.id === "baselinker" ? "/dashboard/features/baselinker" : integration.id === "compari" ? "/dashboard/features/compari" :integration.id === "easysales" ? "/dashboard/features/easysales" : integration.id === "hontrio" ? "/dashboard/features/hontrio" : integration.id === "tidio" ? "/dashboard/features/tidio" : integration.id === "tawkto" ? "/dashboard/features/tawkto" : integration.id === "intercom" ? "/dashboard/features/intercom" : integration.id === "zendesk" ? "/dashboard/features/zendesk" : integration.id === "optinmonster" ? "/dashboard/features/optinmonster" : "#";

                if (isUnlocked) {
                  return (
                    /*
                      ⚠ `LegaturaDePanou`, NU `Link` gol: cardul aprinde o bara la
                      apasare, deci clicul se vede pe loc. Fara ea, ecranul statea
                      nemiscat 312 pana la 498 ms, fiindca raspunsurile panoului vin
                      cu `no-store` si routerul nu preia nimic dinainte. Cifrele si
                      ce am incercat si am scos stau in componenta.
                    */
                    <LegaturaDePanou
                      key={integration.name}
                      href={href}
                      className="relative overflow-hidden flex items-center gap-3.5 p-4 rounded-xl border border-primary/30 bg-surface hover:border-primary hover:shadow-sm transition-all group"
                    >
                      <div className="w-16 h-10 flex-shrink-0 flex items-center justify-center">
                        <img
                          src={integration.logo}
                          alt={integration.name}
                          className="w-full h-full object-contain"
                          style={{
                            filter: integration.filter ?? undefined,
                            transform: integration.scale ? `scale(${integration.scale})` : undefined,
                            transformOrigin: "center",
                          }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        {/*
                          ⚠ ETICHETA „NOU” A FOST SCOASA (16.09.2026), la cererea proprietarului,
                          de pe toate cele douazeci de integrari care o purtau. Nu e o
                          curatenie de cod: era o hotarare despre ce vede comerciantul, iar
                          integrarile nu mai sunt noi.

                          Se pastreaza aici masuratoarea care a costat-o, fiindca cine o pune
                          inapoi are nevoie de ea: eticheta lua 38,6px din nume (32,6 ea + 6
                          spatiu), masurati in Geist, iar zona numelui are 122px pe cardul de
                          la trei coloane (274 card - 32 padding - 64 locas sigla - 14 - 14 -
                          28 sageata). Dintre cei unsprezece curieri care o purtau, ZECE
                          incapeau pe un rand; singurul care nu incapea era „Poșta Română”,
                          94,5px singur si 133,1 cu eticheta.

                          ⚠ De aia randul RAMANE `flex-wrap`, desi azi are un singur copil:
                          numele lungi tot trebuie sa poata cobori intreg pe randul al doilea,
                          iar un nume taiat („Poșta Rom”…) nu mai spune omului ce curier e.
                        */}
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          <p className="text-sm font-semibold text-foreground">{integration.name}</p>
                        </div>
                        {isActive ? (
                          /* ⚠ Iconita a iesit: punctul colorat spune acelasi lucru, iar
                             cartonasele de integrari stau unul langa altul - cu pastile
                             pline de culoare, pagina intreaga tipa. */
                          <EtichetaStare ton="bun" marime="mic" className="mt-0.5">Activ</EtichetaStare>
                        ) : (
                          <EtichetaStare ton="neutru" marime="mic" className="mt-0.5">
                            Configureaza
                          </EtichetaStare>
                        )}
                      </div>
                      <div className="flex-shrink-0 w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center group-hover:bg-primary/20 transition-colors">
                        <ArrowRight className="h-3.5 w-3.5 text-primary" />
                      </div>
                    </LegaturaDePanou>
                  );
                }

                return (
                  <div
                    key={integration.name}
                    className="relative flex items-center gap-3.5 p-4 rounded-xl ring-1 ring-foreground/10 bg-card opacity-60 cursor-not-allowed select-none"
                  >
                    <div className="w-16 h-10 flex-shrink-0 flex items-center justify-center">
                      <img
                        src={integration.logo}
                        alt={integration.name}
                        className="w-full h-full object-contain"
                        style={{
                          filter: integration.filter ?? undefined,
                          transform: integration.scale ? `scale(${integration.scale})` : undefined,
                          transformOrigin: "center",
                        }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-foreground truncate">{integration.name}</p>
                    </div>
                    <div className="flex-shrink-0 w-7 h-7 rounded-lg bg-muted flex items-center justify-center">
                      <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-10 p-4 rounded-xl bg-primary/5 border border-primary/15">
        <p className="text-sm font-medium text-foreground mb-1">Vrei o integrare specifica mai repede?</p>
        <p className="text-xs text-muted-foreground">
          Contacteaza-ne si o vom prioritiza in roadmap-ul nostru.
        </p>
      </div>
    </div>
  );
}

/**
 * Cardul unei integrari anuntate, dar nelivrate inca.
 *
 * Trei lucruri sunt dinadins asa:
 *
 * 1. **Chenar intrerupt, nu lacat.** Lacatul e semnul pentru „exista, dar nu ai
 *    tu acces". Aici nu exista inca, deci n-are ce debloca nimeni.
 * 2. **Sigla la culoarea ei, nestinsa.** Rostul randului asta e sa se vada ce
 *    marci vin; o sigla pala nu se recunoaste, si atunci cardul nu mai spune
 *    nimic. Ce recede e cardul (fundal, chenar), nu sigla.
 * 3. **`alt=""`.** Numele e chiar langa, ca text. Cu `alt={name}` cititoarele
 *    de ecran il spun de doua ori la rand. Cardurile de mai sus inca fac asta;
 *    daca se umbla la ele, e de reparat si acolo.
 */
function CardInCurand({ integration }: { integration: Integration }) {
  return (
    <div className="relative flex items-center gap-3.5 p-4 rounded-xl border border-dashed border-border bg-muted/20 select-none">
      {/*
        ═══ LOCASUL SIGLEI: 64 lat, 40 inalt. Aceleasi numere in toate cele trei
        feluri de card, si asta e obligatoriu. ═══

        Latimea e FIXA dinadins. Daca fiecare sigla si-ar lua latimea ei, numele
        de alaturi ar incepe fiecare in alt loc si marginea din stanga a coloanei
        ar iesi zimtata.

        De ce 64 si nu 40, cat era: locasul patrat plus `object-contain` potriveste
        latura MARE, deci un wordmark cu raportul 6 iesea de 40 lat si 6,7 inalt —
        o mazgalitura. Zece sigle erau sub 10px. La 64 aceleasi ajung la 10-17px.

        De ce nu si mai lat: 64 e ultima treapta care nu costa nimic. Masurat pe
        cardul real (275px la trei coloane), singurul nume care se taie la 64 e
        „Google Merchant Center", care se taia si la 40; urmatorul cel mai lung,
        „Netopia Payments", cere 123px si are 125. La 72 ar incepe sa se taie si
        el.

        ⚠ Ce NU rezolva latimea: peste raportul ~6 tot iese mic (OptinMonster
        9,6px, si About You, care are raportul 9,13, ajunge la 6,5). Acolo e
        nevoie de alt FISIER — semnul patrat al marcii in loc de wordmark.
      */}
      <div className="w-16 h-10 flex-shrink-0 flex items-center justify-center">
        <img
          src={integration.logo}
          alt=""
          className="w-full h-full object-contain"
          style={{
            filter: integration.filter ?? undefined,
            transform: integration.scale ? `scale(${integration.scale})` : undefined,
            transformOrigin: "center",
          }}
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground truncate">{integration.name}</p>
        <span className="inline-block text-[10px] font-bold uppercase tracking-wide bg-muted text-muted-foreground px-1.5 py-0.5 rounded mt-0.5">
          In curand
        </span>
      </div>
    </div>
  );
}
