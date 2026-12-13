import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { SettingsClient } from "@/components/dashboard/SettingsClient";
import { Skeleton } from "@/components/ui/skeleton";
import { processorReadiness, resolvePaymentMethods, parseCardDiscountConfig, parseCodFeeConfig } from "@/lib/payment-methods";
import { parseCookieBannerConfig, detectConsentCategories, magazinulAreGoogleAds } from "@/lib/cookie-consent";
import { furnizorPornit, suportGata } from "@/lib/suport/config";
import { numeleFurnizorului } from "@/lib/suport/furnizori";
import { vitrinaTheMarketer, type SetariTMBrute } from "@/lib/themarketer/vitrina";
import { vitrinaOptinMonster, type SetariOMBrute } from "@/lib/optinmonster/config";
import { incarcaStareaConturilor } from "@/lib/actions/cont-client.actions";
import { parseShippingClasses, parseShippingRules } from "@/lib/shipping/rules";
import type { MarketingConfig } from "@/lib/marketing-config";
import { parseStoreSeo, deriveStoreTitle, deriveStoreDescription, storeBaseUrl } from "@/lib/seo";
import { parseEmailConfig } from "@/lib/email/config";
import { parseStoreMode } from "@/lib/storefront/store-mode";
import type { Database } from "@/types/database.types";
import { permalinkuriDin } from "@/lib/storefront/permalinkuri";
import { curieraGata, type CurieraConfig } from "@/lib/curiera/client";
import { epacketGata, type EpacketConfig } from "@/lib/epacket/client";
import { adresaSetarii, FILE_MUTATE_IN_EDITOR } from "@/lib/editor-magazin/setari";
import { rezumateSetari } from "@/lib/dashboard/setari-rezumate";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { ORICE_MEMBRU, areVoie, type Calitate } from "@/lib/acces/cerinte";
import { calitateaDeMembru } from "@/lib/acces/magazin";
import { dateleEchipei } from "@/lib/echipa/date";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { ABONAMENT_NECITIT, eTestareActiva, type RandAbonament } from "@/lib/abonament/forma";

interface Props {
  searchParams: Promise<{ plan_success?: string; domain_success?: string; sectiune?: string }>;
}

/** Exact campurile citite de pe cont: aceleasi cu selectul de mai jos. */
type ProfilCont = Pick<Database["public"]["Tables"]["users_profile"]["Row"], "full_name" | "mfa_email_enabled">;

/**
 * Ce primeste ecranul: contul, plus abonamentul MAGAZINULUI in care esti (etapa E3 din
 * docs/magazine-si-roluri/PLAN.md). Aceeasi forma ca atunci cand planul statea pe cont, deci componenta nu se schimba.
 */
type ProfilSetari = ProfilCont & Pick<RandAbonament, "plan" | "plan_interval" | "plan_expires_at" | "payment_failed_at">;

/**
 * Setarile se despart in DOUA, nu pe sectiuni.
 *
 * Ecranul e o singura Client Component cu 14 file care primesc totul dintr-un
 * foc, deci nu se poate livra fila cu fila fara sa o rup in bucati. Ce se poate
 * insa: interogarea grea sa nu mai tina coaja pe loc. Selectul de magazin cere
 * ~30 de coloane de setari, iar lista de produse pentru „Tip magazin" umbla
 * baza in ferestre de cate 1000 de randuri — la un catalog mare, mai multe
 * dus-intors inainte sa apara ceva pe ecran.
 *
 * Profilul ramane in parinte fiindca de el atarna `redirect("/login")`: un
 * `redirect` de sub `<Suspense>` ar ajunge dupa ce coaja a plecat deja. Costa o
 * interogare de un rand pusa inaintea celorlalte (inainte mergeau in paralel) —
 * in schimb scheletul pleaca imediat, nu dupa produse.
 */

export default async function SettingsPage({ searchParams }: Props) {
  const { plan_success, domain_success, sectiune } = await searchParams;
  /*
   * Filele mutate in editor (etapa 8, lista lui de pe 27.10.2026): o adresa veche (semn de carte, ghid,
   * legatura din alt ecran) duce la setarea lor din fila „Setări” a editorului, nu la „General”.
   */
  const mutata = sectiune ? FILE_MUTATE_IN_EDITOR[sectiune] : undefined;
  if (mutata) redirect(adresaSetarii(mutata));
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  /*
   * NU `select("*")`: randul intreg ajungea in payload-ul RSC al unei Client
   * Component, cu tot cu `admin_notes` — notitele INTERNE ale platformei despre
   * acel comerciant — plus `role`, `suspended_until`, `stripe_customer_id` si
   * hash-ul OTP. Componenta citeste cinci campuri.
   *
   * ATENTIE, ca sa nu se inchida constatarea prea devreme: asta e igiena de
   * payload, NU remedierea. Comerciantul poate citi `admin_notes` oricum, direct
   * din browser cu cheia anon, fiindca SELECT pe `users_profile` n-a fost
   * niciodata revocat de la `authenticated`. Remedierea reala e revocarea la
   * nivel de coloana — e RESTRICTIVA, deci se aplica DUPA deploy
   * (migrations/2026-08-04-DUPA-DEPLOY-coloane-profil.sql).
   */
  const { data: profile } = await supabase
    .from("users_profile")
    .select("full_name, mfa_email_enabled")
    .eq("id", user.id)
    .single();

  if (!profile) redirect("/login");

  return (
    <Suspense fallback={<ScheletSetari />}>
      <ContinutSetari
        profile={profile}
        userId={user.id}
        email={user.email ?? ""}
        /* Contul are o parola? Altfel a intrat doar printr-un furnizor (Google) si n-are ce parola sa scrie la confirmari. */
        contulAreParola={((user.app_metadata?.providers as string[] | undefined) ?? [user.app_metadata?.provider]).includes("email")}
        planSuccess={plan_success === "1"}
        domainSuccess={domain_success === "1"}
        /* ⚠ Ca redirectarea din paza blogului sa AJUNGA unde spune. Fara asta,
           omul era trimis in Setari si lasat sa caute fila „Securitate". */
        sectiuneCeruta={sectiune}
      />
    </Suspense>
  );
}

/*
 * Tine locul paginii cat se incarca datele, in asezarea din `CadruSetari`: pe ecran lat (de la 1280 de puncte),
 * lista din stanga si sectiunea din dreapta; sub 1280, o singura coloana (cuprinsul sau sectiunea ceruta).
 */
function ScheletSetari() {
  return (
    <div className="xl:grid xl:min-h-[calc(100dvh-3.5rem)] xl:grid-cols-[20rem_minmax(0,1fr)]">
      <aside className="hidden border-r border-border bg-card px-4 pt-5 xl:block">
        <Skeleton className="h-6 w-20" />
        <Skeleton className="mt-3 h-10 rounded-xl" />
        <div className="mt-5 space-y-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="h-11 rounded-xl" />
          ))}
        </div>
      </aside>
      <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-10 sm:px-8 xl:pt-8">
        <div className="space-y-2">
          <Skeleton className="h-7 w-28" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <div className="mt-8 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-[4.5rem] rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

async function ContinutSetari({
  profile: cont,
  userId,
  email,
  contulAreParola,
  planSuccess,
  domainSuccess,
  sectiuneCeruta,
}: {
  profile: ProfilCont;
  userId: string;
  email: string;
  contulAreParola: boolean;
  planSuccess: boolean;
  domainSuccess: boolean;
  sectiuneCeruta?: string;
}) {
  const supabase = await createClient();

  /*
   * Pagina se deschide ORICUI lucreaza in magazin (etapa E8 a lucrarii „magazine si roluri”): are si setarile
   * contului omului (nume, parola, securitate), si echipa, si jurnalul, fiecare cu permisiunea ei. Ce sectiuni are
   * omul in lista hotaraste rolul lui (`setari-sectiuni.ts`); ce poate SALVA hotaraste serverul, la fiecare actiune.
   * Setarile magazinului le citeste oricum orice om din echipa (asa e si in baza): aici nu ajunge niciun secret.
   */
  const { data: bizRow } = await magazinulCurent(supabase, userId, ORICE_MEMBRU, "id, user_id, business_name, slug, store_name, store_city, store_address, store_county, tagline, description, cover_url, logo_url, primary_color, address, city, county, phone, whatsapp, email, cui, reg_com, custom_domain, social, features, store_settings(store_policies, order_number_format, vat_enabled, vat_rate, prices_include_vat, show_vat_breakdown, notifications_config, shipping_enabled, free_shipping_threshold, min_order_amount, shipping_zones, shipping_classes, shipping_rules, fan_courier_config, dpd_config, cargus_config, sameday_config, woot_config, colete_config, gls_config, pallex_config, ecolet_config, posta_config, curiera_config, epacket_config, innoship_config, packeta_config, smartship_config, shipo_config, fedex_config, ups_config, dhl_config, payment_methods, netopia_config, stripe_config, ipay_config, klarna_config, revolut_config, tbi_config, payu_config, viva_config, librapay_config, ingwebpay_config, egenius_config, gpwebpay_config, card_discount_config, cod_discount_config, cod_fee_config, cookie_banner_config, marketing_config, email_config, page_content, suport_config, tm_activ:themarketer_config->enabled, tm_cheie:themarketer_config->>tracking_key, tm_urmarire:themarketer_config->urmarire, om_activ:optinmonster_config->activ, om_cont:optinmonster_config->>cont, om_utilizator:optinmonster_config->>utilizator)");

  /* Planul e al magazinului curent; fara magazin, „fara abonament” (ca un cont nou). */
  const abonament = bizRow ? await abonamentulMagazinului(supabase, bizRow.id) : ABONAMENT_NECITIT;
  const profile: ProfilSetari = {
    ...cont,
    plan: abonament.plan,
    plan_interval: abonament.plan_interval,
    plan_expires_at: abonament.plan_expires_at,
    payment_failed_at: abonament.payment_failed_at,
  };

  /* In ce calitate lucreaza omul aici: proprietar, sau membru cu rolul lui (o citire in plus, doar pentru membri). */
  let calitate: Calitate | null = null;
  if (bizRow) {
    if (bizRow.user_id === userId) calitate = { fel: "proprietar" };
    else {
      const membru = await calitateaDeMembru(supabase, userId, bizRow.id);
      calitate = membru.fel === "membru" ? membru : null;
    }
  }
  /*
   * Echipa (membri, invitatii, roluri, locuri pe plan): doar pentru cine o vede. Se citeste cu cheia de serviciu, dupa
   * poarta de mai sus: numele oamenilor stau pe conturile lor. O citire cazuta lasa sectiunea cu un mesaj, nu rupe pagina.
   */
  const echipa = bizRow && calitate && areVoie(calitate, "echipa.vede")
    ? await dateleEchipei(createAdminClient(), { id: bizRow.id, user_id: bizRow.user_id }, abonament.stare === "citit" ? abonament.plan : null, calitate, userId).catch(() => null)
    : null;

  const business = bizRow ? { id: bizRow.id, business_name: bizRow.business_name, address: bizRow.address, city: bizRow.city, county: bizRow.county, phone: bizRow.phone, email: bizRow.email, cui: bizRow.cui, reg_com: bizRow.reg_com, custom_domain: bizRow.custom_domain } : null;
  const rawSettings = bizRow?.store_settings;
  const storeSettings = Array.isArray(rawSettings) ? rawSettings[0] ?? null : rawSettings ?? null;
  /*
   * Ce aprinde categoria „Marketing” a bannerului, in afara pixelilor: aceleasi doua reguli ca in vitrina.
   *
   * ⚠ Campurile vin prin cale JSON din select (`tm_*`, `om_*`). Pana pe 13.12.2026 pagina citea
   * `storeSettings.themarketer_config`, coloana care NU era in select: valoarea lipsea mereu, deci un magazin
   * care avea numai theMarketer nu vedea „Marketing” aici, desi bannerul din vitrina o arata.
   *
   * ⚠ OptinMonster se incarca numai pe domeniul propriu (`optinMonsterPeGazda`), deci fara domeniu nu aprinde nimic.
   */
  const tmInVitrina = vitrinaTheMarketer(storeSettings as SetariTMBrute | null) !== null;
  const omInVitrina = !!bizRow?.custom_domain && vitrinaOptinMonster(storeSettings as SetariOMBrute | null) !== null;
  /* Numele de sub „Marketing”, in aceeasi ordine ca in bannerul din vitrina (layoutul magazinului). */
  const mcBanner = (storeSettings?.marketing_config ?? null) as MarketingConfig | null;
  const furnizoriMarketing = [
    magazinulAreGoogleAds(mcBanner) && "Google Ads",
    mcBanner?.facebook_pixel_id?.trim() && "Facebook",
    mcBanner?.tiktok_pixel_id?.trim() && "TikTok",
    tmInVitrina && "theMarketer",
    omInVitrina && "OptinMonster",
  ].filter((x): x is string => !!x);
  /* ⚠ Pornita ACUM, ca sa mearga in paralel cu produsele de mai jos; asteptata la sfarsit. */
  const stareConturiPromisa = business?.id
    ? incarcaStareaConturilor(business.id).catch(() => null)
    : Promise.resolve(null);

  /*
   * ═══ ⚠ CHEIA SMSO NU SE MAI CITESTE AICI, SI NU MAI PLEACA IN BROWSER (14.09.2026) ═══
   *
   * Pagina citea `smso_config` cu service role, deci DECRIPTAT, si dadea `api_key` mai
   * departe ca prop catre `SettingsClient`. De acolo credentiala ajungea in payloadul RSC,
   * apoi in starea React. Era singurul loc din platforma unde o credentiala de integrare
   * cobora in clar la client.
   *
   * ⚠ SI NU ERA NEVOIE DE EA NICI MACAR PENTRU CE O JUSTIFICA. Nota de aici sustinea ca
   * „fila SMS din SettingsClient trimite cheia mai departe catre SMSO pentru SMS-ul de
   * test". Verificat pe 14.09.2026, cu o cautare netaiata: in `SettingsClient` nu exista
   * niciun camp si niciun buton de SMS. `saveSmso` si `sendTestSms` erau definite si nu
   * le chema NIMIC. Era a doua copie, moarta, a unei integrari care are deja panoul ei
   * viu si corect (`SmsoConfigClient`), unde cheia vine mascata, validarea foloseste
   * `secretulEsteSalvat` si proba trimite `businessId` ca ruta sa ia cheia din baza.
   *
   * Justificarea ramasese in urma codului pe care il descria. Asa se nasc scurgerile care
   * par intemeiate.
   */

  /*
   * Datele magazinului, formularul de comanda si catalogul nu se mai citesc aici: din 27.10.2026 stau in
   * fila „Setări” a editorului (etapa 8), care le citeste singura (`dashboard/editor/page.tsx`).
   */

  // One Product Store (Settings > Tip magazin): current mode + active products picker.
  const storeMode = parseStoreMode(storeSettings?.page_content ?? null);
  // Windowed: la cataloage mari, un query simplu e taiat silentios la 1000 de
  // randuri (cap PostgREST) si produse valide ar lipsi din selectorul One Product.
  const opsProducts: { id: string; name: string; category: string | null }[] = [];
  if (bizRow?.id) {
    for (let from = 0; ; from += 1000) {
      const { data } = await supabase
        .from("products")
        .select("id, name, category")
        .eq("business_id", bizRow.id)
        .eq("is_active", true)
        .order("is_featured", { ascending: false })
        .order("sort_order")
        .order("id")
        .range(from, from + 999);
      opsProducts.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
  }
  // Categoriile distincte folosite de produse — pentru conditia „Categorie" din regulile de transport.
  const shippingCategories = [...new Set(opsProducts.map((p) => p.category).filter((c): c is string => !!c && c.trim() !== ""))].sort();

  // Store-level SEO: current overrides + the auto-derived defaults shown as
  // placeholders / in the live Google preview (single source of truth: @/lib/seo).
  const displayName = bizRow?.store_name ?? bizRow?.business_name ?? "magazin";
  const storeSeo = parseStoreSeo(storeSettings?.page_content ?? null);
  const seoDefaults = {
    title: deriveStoreTitle(displayName, bizRow?.store_city ?? null),
    description: deriveStoreDescription({ tagline: bizRow?.tagline ?? null, description: bizRow?.description ?? null, displayName }),
    ogImage: bizRow?.cover_url ?? null,
  };
  const seoPreviewUrl = bizRow?.slug
    ? storeBaseUrl({ slug: bizRow.slug, custom_domain: bizRow.custom_domain })
    : "https://www.edinio.com";

  // Custom email (SMTP) — send the config WITHOUT the password (write-only field).
  const emailCfg = parseEmailConfig(storeSettings?.email_config);
  const emailSmtp = emailCfg.smtp ?? {};
  const emailInitial = {
    enabled: !!emailSmtp.enabled,
    host: emailSmtp.host ?? "",
    port: emailSmtp.port ?? 465,
    secure: emailSmtp.secure ?? true,
    user: emailSmtp.user ?? "",
    from_email: emailSmtp.from_email ?? "",
    from_name: emailSmtp.from_name ?? "",
    reply_to: emailSmtp.reply_to ?? "",
    hasPassword: !!emailSmtp.pass,
    templates: emailCfg.templates ?? {},
    branding: {
      storeName: bizRow?.store_name || bizRow?.business_name || "Magazinul meu",
      logoUrl: bizRow?.logo_url ?? null,
      color: bizRow?.primary_color || "#07c527",
      storeUrl: seoPreviewUrl,
    },
    emailBranding: {
      logo: emailCfg.branding?.logo ?? null,
      color: emailCfg.branding?.color ?? null,
    },
  };

  type CourierCfg = Record<string, unknown>;
  const fc = storeSettings?.fan_courier_config as CourierCfg | null;
  const dg = storeSettings?.dpd_config as CourierCfg | null;
  const cg = storeSettings?.cargus_config as CourierCfg | null;
  const sg = storeSettings?.sameday_config as CourierCfg | null;
  const wc = storeSettings?.woot_config as CourierCfg | null;
  const cc = storeSettings?.colete_config as CourierCfg | null;
  const gl = storeSettings?.gls_config as CourierCfg | null;
  const pe = storeSettings?.pallex_config as CourierCfg | null;
  const ec = storeSettings?.ecolet_config as CourierCfg | null;
  const po = storeSettings?.posta_config as CourierCfg | null;
  const io = storeSettings?.innoship_config as CourierCfg | null;
  const pk = storeSettings?.packeta_config as CourierCfg | null;
  const ss = storeSettings?.smartship_config as CourierCfg | null;
  const sh = storeSettings?.shipo_config as CourierCfg | null;
  const fx = storeSettings?.fedex_config as CourierCfg | null;
  const up = storeSettings?.ups_config as CourierCfg | null;
  const dh = storeSettings?.dhl_config as CourierCfg | null;

  const activeCourierIds: string[] = [
    ...(fc?.enabled && fc?.username && fc?.client_id ? ["fan-courier"] : []),
    ...(dg?.enabled && dg?.username && dg?.client_id ? ["dpd"] : []),
    ...(cg?.enabled && cg?.username && cg?.subscription_key && cg?.location_id ? ["cargus"] : []),
    ...(sg?.enabled && sg?.username && sg?.pickup_point_id ? ["sameday"] : []),
    ...(wc?.enabled && wc?.public_key && wc?.secret_key ? ["woot"] : []),
    ...(cc?.enabled && cc?.client_id && cc?.client_secret ? ["colete"] : []),
    /*
     * Aceeasi regula de „configurat" ca in pagina comenzii si ca in checkout:
     * `client_number` e obligatoriu fiindca fara el MyGLS nu stie pe ce contract
     * sa emita. Cele trei locuri trebuie sa spuna acelasi lucru, altfel panoul
     * ofera o metoda pe care magazinul n-o poate folosi.
     */
    ...(gl?.enabled && gl?.username && gl?.client_number ? ["gls"] : []),
    /* Aceeasi regula ca in `pallexGata`, in pagina de integrari si in cea de
       comanda: Pall-Ex se autentifica prin HTTP Basic, atat. */
    ...(pe?.enabled && pe?.username ? ["pallex"] : []),
    /* Aceeasi regula ca in `ecoletGata`: eColet are o singura credentiala, un
       token de acces. */
    ...(ec?.enabled && ec?.api_token ? ["ecolet"] : []),
    /* Aceeasi regula ca in `postaGata`, in pagina de integrari si in cea de
       comanda. `cod_trimitere` intra in ea desi nu e credentiala: fara el Posta
       respinge fiecare AWB, deci metoda ar aparea in checkout fara sa poata
       produce vreo trimitere. */
    ...(po?.enabled && po?.username && po?.cod_trimitere ? ["posta"] : []),
    /* `curieraGata` insasi, nu o copie: aceeasi functie hotaraste in checkout, deci metoda
       nu poate aparea aici pornibila si lipsi de acolo. Cere si adresa de ridicare. */
    ...(curieraGata(storeSettings?.curiera_config as CurieraConfig | null) ? ["curiera"] : []),
    /* `epacketGata` insasi: aceeasi functie hotaraste in checkout (cheia si adresa de ridicare). */
    ...(epacketGata(storeSettings?.epacket_config as EpacketConfig | null) ? ["epacket"] : []),
    /* Aceeasi regula ca in `innoshipGata`: cheia si id-ul depozitului. */
    ...(io?.enabled && io?.api_key && io?.external_client_location ? ["innoship"] : []),
    /*
     * ⚠ PACKETA LIPSEA DE AICI, si asta o facea imposibil de pornit.
     *
     * Metoda ei exista in `SHIPPING_METHODS`, dar `isIntegrated` se citeste din
     * lista asta — deci randul ramanea stins si dezactivat, iar zona `packeta` nu
     * se putea activa niciodata. Fara zona activa, `getShippingOptions` nici nu
     * ajunge la ramura Packeta: integrarea era livrata si totusi de neatins din
     * checkout. Gasita 2026-09-05, la cablarea SmartShip.
     *
     * Aceeasi regula ca in `packetaGata`: parola API si eticheta de expeditor.
     */
    ...(pk?.enabled && pk?.api_password && pk?.eshop ? ["packeta"] : []),
    /*
     * Aceeasi regula ca in `smartshipGata`: cheia de API SI adresa de ridicare cu
     * id-ul ei NUMERIC de localitate. Fara `city`, fiecare cerere cade pe
     * validare, deci metoda ar aparea in checkout fara sa poata produce nimic.
     */
    ...(ss?.enabled && ss?.api_key
      && (ss?.expeditor as { name?: string; address?: string; phone?: string; city?: number } | null)?.name
      && (ss?.expeditor as { name?: string; address?: string; phone?: string; city?: number } | null)?.address
      && (ss?.expeditor as { name?: string; address?: string; phone?: string; city?: number } | null)?.phone
      && Number((ss?.expeditor as { city?: number } | null)?.city) > 0
      ? ["smartship"] : []),
    /*
     * Aceeasi regula ca in `shipoGata`: cheia de API SI adresa de ridicare.
     *
     * ⚠ `sender_address_id` NU e un oras, e id-ul unei adrese salvate in contul
     * lor — si el se trimite si ca `sender_city` la cotare. Fara el, `POST /rates`
     * nici nu se poate forma, deci metoda ar aparea in checkout fara sa poata
     * produce vreun pret. Vezi si capcana Packeta de mai sus: o metoda adaugata
     * in `SHIPPING_METHODS` dar NU aici ramane vesnic stinsa.
     */
    ...(sh?.enabled && sh?.api_key && Number((sh as { sender_address_id?: number } | null)?.sender_address_id) > 0
      ? ["shipo"] : []),
    /*
     * Aceeasi regula ca in `fedexGata`: amandoua credentialele, numarul de cont SI
     * adresa de expeditie cu cod postal.
     *
     * ⚠ Codul postal nu e un moft: Romania e tara „postal-aware" la FedEx (sablonul
     * lor e `NNNNNN`, sase cifre), iar fara el `POST /rate/v1/rates/quotes` raspunde
     * `POSTALCODE.ZIPCODE.REQUIRED`. Metoda ar aparea in checkout fara sa poata
     * produce vreun pret. Vezi si capcana Packeta de mai sus: o metoda adaugata in
     * `SHIPPING_METHODS` dar NU aici ramane vesnic stinsa.
     */
    ...(fx?.enabled && fx?.client_id && fx?.client_secret && fx?.account_number
      && (fx as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.oras
      && (fx as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.cod_postal
      ? ["fedex"] : []),
    /*
     * Aceeasi regula ca in `upsGata`: amandoua credentialele, numarul de cont SI adresa
     * de expeditie cu cod postal.
     *
     * ⚠ Codul postal nu e un moft. In schema UPS el e „optional" pentru Romania — dar
     * `StateProvinceCode` NU se trimite (ei n-au nomenclator de judete romanesti, iar
     * cotarea cere fix doua caractere), deci codul postal ramane singurul semnal dupa
     * care pot zona ruta. Vezi si capcana Packeta de mai sus: o metoda adaugata in
     * `SHIPPING_METHODS` dar NU aici ramane vesnic stinsa.
     */
    ...(up?.enabled && up?.client_id && up?.client_secret && up?.account_number
      && (up as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.oras
      && (up as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.cod_postal
      ? ["ups"] : []),
    /*
     * Aceeasi regula ca in `dhlGata`: utilizatorul, parola, numarul de cont SI adresa
     * de expeditie cu cod postal.
     *
     * ⚠ Campurile se numesc `username` / `password`, NU `client_id` / `client_secret`
     * ca la FedEx si UPS de deasupra — blocul asta e copiat de acolo. O redenumire
     * uitata face conditia vesnic falsa, iar metoda ramane stinsa pentru toata lumea
     * fara nicio eroare de tip (`CourierCfg` e `Record<string, unknown>`).
     *
     * ⚠ Codul postal nu e un moft: `postalCode` e CHEIE OBLIGATORIE in `shipperDetails`
     * la cotare (lipsa cheii = 400), iar tariful se determina, in cuvintele lor, „based
     * on city, postal code, and country code". Si schema il declara `minLength: 0`,
     * deci `""` trece de validare si cade abia la motorul lor (`340004`/`420506`) —
     * adica metoda ar aparea in checkout fara sa poata produce vreun pret. Vezi si
     * capcana Packeta de mai sus: o metoda adaugata in `SHIPPING_METHODS` dar NU aici
     * ramane vesnic stinsa.
     */
    ...(dh?.enabled && dh?.username && dh?.password && dh?.account_number
      && (dh as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.oras
      && (dh as { expeditor?: { oras?: string; cod_postal?: string } | null } | null)?.expeditor?.cod_postal
      ? ["dhl"] : []),
    "own",
    "pickup",
  ];

  // Acelasi ajutor ca magazinul si ca verificarea de la plasarea comenzii: „gata"
  // trebuie sa insemne acelasi lucru in toate trei, altfel panoul arata o metoda
  // pe care comanda o refuza.
  const paymentReadiness = processorReadiness(storeSettings);
  const paymentMethods = resolvePaymentMethods(storeSettings?.payment_methods, paymentReadiness);

  /*
    ⚠ Se incarca separat si se INGHITE eroarea: o pana la citirea starii
    conturilor n-are de ce sa rupa restul Setarilor, unde stau livrarea, taxele
    si platile. Fila spune atunci ca n-a putut incarca.
  */
  /* ⚠ `try`: citirea foloseste `randCitit`, care ARUNCA la o pana de baza. Fara el,
     comentariul de mai sus mintea, iar o pana la conturi dadea jos toate Setarile. */
  const stareConturi = await stareConturiPromisa;
  const stareaConturilor = stareConturi && !("error" in stareConturi) ? stareConturi : undefined;

  /* Starea salvata a fiecarei sectiuni, intr-un rand, pentru lista sectiunilor (vezi `setari-rezumate.ts`). */
  const notificari = (storeSettings?.notifications_config as Record<string, unknown> | null) ?? {};
  const rezumate = rezumateSetari({
    numeCont: profile.full_name,
    plan: profile.plan,
    planAnual: profile.plan_interval === "annual",
    urmatoareaPlata: profile.plan_expires_at,
    plataRestanta: !!profile.payment_failed_at,
    verificareInDoiPasi: profile.mfa_email_enabled ?? false,
    unSingurProdus: storeMode.mode === "one_product",
    produsUnic: opsProducts.find((p) => p.id === storeMode.productId)?.name ?? null,
    domeniu: business?.custom_domain ?? null,
    seo: storeSeo,
    permalinkuri: permalinkuriDin(storeSettings?.page_content),
    livrare: { pornita: storeSettings?.shipping_enabled ?? false, gratuitDeLa: storeSettings?.free_shipping_threshold ?? null },
    tva: { platitor: storeSettings?.vat_enabled ?? false, cota: storeSettings?.vat_rate ?? 19, inclus: storeSettings?.prices_include_vat ?? true },
    plati: paymentMethods,
    smtp: { pornit: emailInitial.enabled, dePe: emailInitial.from_email },
    notificari: { comenziNoi: notificari.new_order !== false, adresa: typeof notificari.notification_email === "string" ? notificari.notification_email : "" },
    politici: (storeSettings?.store_policies as Record<string, unknown> | null) ?? {},
    banner: parseCookieBannerConfig(storeSettings?.cookie_banner_config),
    conturi: stareaConturilor ? { pornite: stareaConturilor.config.enabled, obligatorii: stareaConturilor.config.obligatoriu } : null,
    echipa: echipa
      ? {
          oameni: echipa.membri.length,
          invitatii: echipa.invitatii.filter((i) => !i.expirata).length,
          roluriProprii: echipa.roluri.filter((r) => !r.deSistem).length,
        }
      : null,
  });

  return (
    <SettingsClient
      sectiuneCeruta={sectiuneCeruta}
      rezumate={rezumate}
      profile={profile}
      testareActiva={eTestareActiva(abonament)}
      email={email}
      businessId={business?.id ?? null}
      businessData={business ?? null}
      storePolicies={(storeSettings?.store_policies as Record<string, unknown>) ?? {}}
      vatSettings={{
        vat_enabled: storeSettings?.vat_enabled ?? false,
        vat_rate: storeSettings?.vat_rate ?? 19,
        prices_include_vat: storeSettings?.prices_include_vat ?? true,
        show_vat_breakdown: storeSettings?.show_vat_breakdown ?? true,
        show_vat_label: storeSettings?.show_vat_label ?? true,
      }}
      notificationsConfig={{
        notification_email: (storeSettings?.notifications_config as Record<string, unknown>)?.notification_email as string ?? "",
        new_order: (storeSettings?.notifications_config as Record<string, unknown>)?.new_order !== false,
      }}
      shippingConfig={{
        shipping_enabled: storeSettings?.shipping_enabled ?? false,
        free_shipping_threshold: storeSettings?.free_shipping_threshold ?? null,
        min_order_amount: storeSettings?.min_order_amount ?? null,
        shipping_zones: (storeSettings?.shipping_zones as Record<string, { enabled: boolean; price: number; label?: string }> | null) ?? {},
        shipping_classes: parseShippingClasses(storeSettings?.shipping_classes),
        shipping_rules: parseShippingRules(storeSettings?.shipping_rules),
        /* Termenul de livrare sta in `page_content`, langa comutatorul de
           afisare din editor — vezi `@/lib/shipping/delivery-time`. */
        delivery_time: (storeSettings?.page_content as { delivery_time?: unknown } | null)?.delivery_time ?? null,
      }}
      activeCourierIds={activeCourierIds}
      paymentMethods={paymentMethods}
      paymentReadiness={paymentReadiness}
      cardDiscount={parseCardDiscountConfig(storeSettings?.card_discount_config)}
      codDiscount={parseCardDiscountConfig(storeSettings?.cod_discount_config)}
      codFee={parseCodFeeConfig(storeSettings?.cod_fee_config)}
      cookieBanner={parseCookieBannerConfig(storeSettings?.cookie_banner_config)}
      areGoogleAds={magazinulAreGoogleAds(storeSettings?.marketing_config as MarketingConfig | null)}
      stareaConturilor={stareaConturilor}
      cookieCategories={detectConsentCategories(
        storeSettings?.marketing_config as MarketingConfig | null,
        undefined,
        /* Aceeasi regula ca in vitrina: theMarketer cu urmarirea pornita sau OptinMonster aduc categoria „Marketing”. */
        tmInVitrina || omInVitrina,
        /* Chatul de suport pornit aduce categoria „Functionale”, ca in vitrina (`suportGata`: aceeasi regula). */
        suportGata(storeSettings?.suport_config),
      )}
      furnizoriMarketing={furnizoriMarketing}
      furnizorChat={(() => {
        const f = furnizorPornit(storeSettings?.suport_config);
        return f ? numeleFurnizorului(f) : undefined;
      })()}
      storeSeo={storeSeo}
      seoDefaults={seoDefaults}
      seoPreviewUrl={seoPreviewUrl}
      permalinkuri={permalinkuriDin(storeSettings?.page_content)}
      adresaMagazin={seoPreviewUrl.replace(/^https?:\/\//, "").replace(/^www\./, "")}
      numeMagazin={bizRow ? numeleMagazinului(bizRow) : ""}
      echipa={echipa}
      contulAreParola={contulAreParola}
      emailInitial={emailInitial}
      storeMode={storeMode.mode}
      oneProductId={storeMode.productId}
      products={opsProducts}
      shippingCategories={shippingCategories}
      mfaEmailEnabled={profile?.mfa_email_enabled ?? false}
      planSuccess={planSuccess}
      domainSuccess={domainSuccess}
    />
  );
}
