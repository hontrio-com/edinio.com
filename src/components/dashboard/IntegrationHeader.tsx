import { ArrowLeft } from "lucide-react";
import { LegaturaDePanou } from "@/components/dashboard/LegaturaDePanou";

// Single source of truth for integration logos, so every integration page shows
// the same header: a "← Integrari" back link + the brand logo (no redundant name).
const LOGOS: Record<string, { src: string; alt: string; filter?: string }> = {
  "fan-courier": { src: "/integrations/fan-courier.svg", alt: "FAN Courier" },
  dpd: { src: "/integrations/dpd.svg", alt: "DPD" },
  cargus: { src: "/integrations/cargus.svg", alt: "Cargus" },
  sameday: { src: "/integrations/sameday.webp", alt: "Sameday" },
  woot: { src: "/integrations/woot.webp", alt: "Woot" },
  colete: { src: "/integrations/colete-online.svg", alt: "Colete Online" },
  gls: { src: "/integrations/gls.svg", alt: "GLS" },
  /*
   * ⚠ `pallex.avif` E RECOLORAT DE NOI, nu e fisierul de la Pall-Ex.
   *
   * Cel oficial e ALB (94% din cerneala) si era invizibil peste tot, fiindca
   * toate cele cinci locuri unde apare un logo randeaza pe alb: `bg-surface` e
   * #FFFFFF si in `.dark`, iar pe site pastilele sunt `bg-white`.
   *
   * `filter: invert(1)`, cum e la Oblio si Netopia, NU merge aici: logo-ul are un
   * accent rosu #E02020 pe care inversarea l-ar face CYAN. S-a inversat doar
   * LUMINOZITATEA (HSL), pastrand nuanta — albul devine negru, rosul ramane rosu,
   * iar aureolele roz deschis dintre ele devin rosu inchis si se topesc in
   * cerneala. Originalul alb sta in `pallex-alb.avif`, pentru cand va exista o
   * suprafata intunecata.
   */
  pallex: { src: "/integrations/pallex.avif", alt: "Pall-Ex" },
  ecolet: { src: "/integrations/ecolet.png", alt: "eColet" },
  posta: { src: "/integrations/posta_romana.svg", alt: "Poșta Română" },
  /* Transparenta, verde si galben pe fond gol: nu cere `filter`. */
  curiera: { src: "/integrations/curiera.webp", alt: "Curiera" },
  /* Albastru inchis si rosu, pe fond gol: nu cere `filter`. */
  epacket: { src: "/integrations/e-packet.svg", alt: "e-packet" },
  packeta: { src: "/integrations/packeta.png", alt: "Packeta" },
  innoship: { src: "/integrations/innoship.svg", alt: "Innoship" },
  smartship: { src: "/integrations/smartship.png", alt: "SmartShip.ro" },
  /* ⚠ Cheia trebuie sa fie EXACT `id`-ul pasat de pagina (`<IntegrationHeader id="shipo">`).
     Nepotrivita, pagina se randeaza fara nicio eroare, doar fara sigla. */
  shipo: { src: "/integrations/shipo.ro.svg", alt: "Shipo.ro" },
  fedex: { src: "/integrations/fedex.svg", alt: "FedEx" },
  ups: { src: "/integrations/ups.svg", alt: "UPS" },
  dhl: { src: "/integrations/dhl.svg", alt: "DHL Express" },
  smartbill: { src: "/integrations/smartbill.webp", alt: "SmartBill" },
  oblio: { src: "/integrations/oblio.webp", alt: "Oblio", filter: "invert(1)" },
  fgo: { src: "/integrations/fgo.svg", alt: "fGO" },
  /* Sigla Facturis e ALBA 100% (masurat): pe placa alba a antetului ar fi invizibila. Inversata,
     ramane un cuvant negru, fara alta culoare de pierdut (spre deosebire de Pall-Ex). */
  facturis: { src: "/integrations/facturis.png", alt: "Facturis Online", filter: "invert(1)" },
  /* Cerneala inchisa si culoare pe fond gol (masurat): nu cer `filter`. */
  factureaza: { src: "/integrations/factureaza.ro.webp", alt: "Factureaza.ro" },
  easybill: { src: "/integrations/easybill.png", alt: "easybill" },
  saga: { src: "/integrations/saga.svg", alt: "SAGA" },
  smso: { src: "/integrations/smso.svg", alt: "Smso.ro" },
  notice: { src: "/integrations/notice.ro.png", alt: "Notice.ro" },
  stripe: { src: "/integrations/stripe.svg", alt: "Stripe" },
  netopia: { src: "/integrations/netopia.svg", alt: "Netopia Payments", filter: "invert(1)" },
  ipay: { src: "/integrations/ipay.webp", alt: "BT iPay" },
  klarna: { src: "/integrations/klarna.svg", alt: "Klarna" },
  revolut: { src: "/integrations/revolut.svg", alt: "Revolut" },
  tbi: { src: "/integrations/tbi.svg", alt: "tbi bank" },
  payu: { src: "/integrations/payu.png", alt: "PayU" },
  viva: { src: "/integrations/viva.png", alt: "Viva" },
  librapay: { src: "/integrations/librapay.png", alt: "LibraPay" },
  /* Sigla mica (400×99): cea mare, `ing.webp`, are 3840×955 px pentru un locas de 32 px inaltime. */
  ingwebpay: { src: "/integrations/ing-mic.webp", alt: "ING WebPay" },
  /* Sigla UniCredit (272×53): simbolul si cuvantul, fara margini goale. */
  egenius: { src: "/integrations/unicredit.png", alt: "UniCredit eGenius" },
  /* Sigla BCR mica (400×146): cuvantul si simbolul, fara margini goale. */
  gpwebpay: { src: "/integrations/bcr-mic.webp", alt: "BCR GP webpay" },
  mailchimp: { src: "/integrations/mailchimp.svg", alt: "Mailchimp" },
  brevo: { src: "/integrations/brevo.svg", alt: "Brevo" },
  klaviyo: { src: "/integrations/klaviyo.svg", alt: "Klaviyo" },
  "facebook-pixel": { src: "/integrations/facebook-pixel.svg", alt: "Facebook Pixel" },
  "facebook-catalog": { src: "/integrations/facebook-pixel.svg", alt: "Facebook Catalog" },
  "tiktok-pixel": { src: "/integrations/tiktok-pixel.svg", alt: "TikTok Pixel" },
  "google-ads": { src: "/integrations/google-ads.svg", alt: "Google Ads" },
  "google-analytics": { src: "/integrations/google-analytics.svg", alt: "Google Analytics" },
  "google-merchant": { src: "/integrations/google-merchant-center.svg", alt: "Google Merchant Center" },
  /* Aici cuvantul „HONTRIO", la 32px inaltime. Cardul din lista foloseste semnul patrat (`hontrio.png`):
     cuvantul are raportul 7,3 si in locasul cardului ar fi iesit de 9px. */
  hontrio: { src: "/integrations/hontrio-text.png", alt: "Hontrio" },
  olx: { src: "/integrations/olx.svg", alt: "OLX" },
  aboutyou: { src: "/integrations/aboutyou.png", alt: "About You" },
  trendyol: { src: "/integrations/trendyol.svg", alt: "Trendyol" },
  emag: { src: "/integrations/emag.webp", alt: "eMAG Marketplace" },
  pepita: { src: "/integrations/pepita.svg", alt: "Pepita.com" },
  okazii: { src: "/integrations/okazii.ro.svg", alt: "Okazii.ro" },
  altex: { src: "/integrations/altex.webp", alt: "Altex" },
  /* Portocaliu si albastru pe fond gol: nu cere `filter`. */
  compari: { src: "/integrations/compari.ro.png", alt: "Compari.ro" },
  easysales: { src: "/integrations/easysales.webp", alt: "easySales" },
  baselinker: { src: "/integrations/baselinker.png", alt: "BaseLinker" },
  /* Chatul din magazin (22.11.2026). Cheile sunt id-urile din `lib/suport/config.ts` (`FURNIZORI_SUPORT`):
     acelasi id e si ruta paginii, si furnizorul din configurare. */
  tidio: { src: "/integrations/tidio.png", alt: "Tidio" },
  tawkto: { src: "/integrations/tawkto.png", alt: "tawk.to" },
  intercom: { src: "/integrations/intercom.svg", alt: "Intercom" },
  zendesk: { src: "/integrations/zendesk.svg", alt: "Zendesk" },
  optinmonster: { src: "/integrations/optinmonster.png", alt: "OptinMonster" },
};

/** Sigla unei integrari, pentru antetul nou (`PaginaIntegrare`). Aceeasi lista ca antetul vechi. */
export function logoIntegrare(id: string): { src: string; alt: string; filter?: string } | null {
  return LOGOS[id] ?? null;
}

export function IntegrationHeader({ id, description }: { id: string; description?: string }) {
  const logo = LOGOS[id];
  return (
    <div className="mb-6">
      {/*
        ⚠ Sageata de intoarcere e chiar drumul pe care l-a aratat el ca „se misca
        greu": masurat pe productie, 498 ms in care nu se schimba nimic pe ecran.
        `LegaturaDePanou` aprinde o bara subtire la apasare; dupa reparatie, 67 ms.
        Vezi componenta pentru cifre si pentru cauza.
      */}
      <LegaturaDePanou
        href="/dashboard/features"
        className="relative inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-3"
        clasaInAsteptare="-bottom-0.5 top-auto rounded-none"
      >
        <ArrowLeft className="h-4 w-4" />
        Integrari
      </LegaturaDePanou>
      <div className="flex items-center gap-3">
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo.src}
            alt={logo.alt}
            className="h-8 w-auto object-contain"
            style={logo.filter ? { filter: logo.filter } : undefined}
          />
        )}
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
    </div>
  );
}
