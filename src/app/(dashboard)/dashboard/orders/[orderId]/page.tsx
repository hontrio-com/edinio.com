import { notFound, redirect } from "next/navigation";
import { DoarInMagazinul } from "@/components/dashboard/DoarInMagazinul";
import { CampuriCheckoutProvider } from "@/components/dashboard/DetaliiCheckoutAwb";
import { campuriDinConfigurare } from "@/lib/orders/detalii-pentru-awb";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { expediereInRegistru } from "@/lib/operatii/registru";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { OrderDetailClient } from "@/components/dashboard/OrderDetailClient";
import { adresaListeiDeComenzi, firstParam } from "@/lib/orders/pagination";
import { areEticheta } from "@/lib/pepita/eticheta";
import { miniaturileProduselor } from "@/lib/orders/miniaturi-produse";
import { legaturiDinSluguri, sluguriProduselor } from "@/lib/orders/legaturi-produse";
import { storeBaseUrl } from "@/lib/seo";
import { permalinkuriDin } from "@/lib/storefront/permalinkuri";
import type { SmartbillConfig } from "@/lib/smartbill";
import type { WootConfig } from "@/lib/woot";
import type { COConfig } from "@/lib/colete";
import type { OblioConfig } from "@/lib/oblio";
import type { FgoConfig } from "@/lib/fgo";
import { facturisGata } from "@/lib/facturis/config";
import { factureazaGata, mediul, type FactureazaConfig } from "@/lib/factureaza/config";
import { easybillGata } from "@/lib/easybill/config";
import { stareaPanouluiSaga } from "@/lib/saga/server";
import type { CargusConfig } from "@/lib/cargus";
import type { DpdConfig } from "@/lib/dpd";
import type { GlsConfig } from "@/lib/gls/client";
import type { PallExConfig } from "@/lib/pallex/client";
import type { EcoletConfig } from "@/lib/ecolet/client";
import type { PostaConfig } from "@/lib/posta/client";
import { curieraGata, type CurieraConfig } from "@/lib/curiera/client";
import { optiuniAwbCuriera } from "@/lib/curiera/expediere";
import { epacketGata, type EpacketConfig } from "@/lib/epacket/client";
import { optiuniAwbEpacket } from "@/lib/epacket/expediere";
import type { InnoshipConfig } from "@/lib/innoship/client";
import type { FanCourierConfig } from "@/lib/fancourier";
import type { SamedayConfig } from "@/lib/sameday/client";
import type { SmsoConfig } from "@/lib/smso";
import { magazinulMeu } from "@/lib/acces/magazin";

/*
 * Actiunile pornite din pagina comenzii ruleaza in functia ei. Unele sunt lungi: o trimitere in SAGA
 * poate tine ~55 s pe document (asteptarea lacatului magazinului si importul), iar casele care
 * intorc doar id-ul (Facturis, easybill) citesc documentul inapoi, cu reincercari. Plafonul e scris
 * aici, la fel ca la lista comenzilor, ca sa nu depinda de implicitul platformei.
 */
export const maxDuration = 300;

interface Props {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function OrderDetailPage({ params, searchParams }: Props) {
  const { orderId } = await params;
  // Pagina si filtrele listei de unde s-a deschis comanda, ca „Inapoi" sa nu duca pe pagina 1.
  const adresaListei = adresaListeiDeComenzi(firstParam((await searchParams).lista));
  const supabase = await createClient();

  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: order } = await supabase
    .from("orders")
    .select("*")
    .eq("id", orderId)
    .single();

  if (!order) notFound();

  /*
   * Slugurile produselor din comanda, pentru legaturile din „Produse comandate”. Pornite inaintea
   * celorlalte citiri si asteptate dupa ele: merg in paralel, fara sa schimbe lista de mai jos.
   * ⚠ Nu cade pagina: la o citire picata harta iese goala si numele raman text.
   */
  const sluguriInCurs = sluguriProduselor(supabase, order.business_id, order.items);

  const [{ data: biz }, { data: settings }, miniaturi] = await Promise.all([
    magazinulMeu(supabase, user.id, order.business_id, "comenzi.vede", "id, slug, custom_domain"),
    supabase
      .from("store_settings")
      .select("smartbill_config, woot_config, colete_config, oblio_config, fgo_config, facturis_config, factureaza_config, easybill_config, cargus_config, dpd_config, fan_courier_config, sameday_config, gls_config, pallex_config, ecolet_config, posta_config, curiera_config, epacket_config, innoship_config, packeta_config, smartship_config, shipo_config, fedex_config, ups_config, dhl_config, smso_config, vat_enabled, prices_include_vat, checkout:page_content->checkout_config, permalinks:page_content->permalinks")
      .eq("business_id", order.business_id)
      .single(),
    /* Pozele din „Produse comandate”, din catalog: liniile comenzii nu le poarta. ⚠ Nu cade pagina. */
    miniaturileProduselor(supabase, order.business_id, order.items),
  ]);

  if (!biz) notFound();

  /*
   * Pagina din magazin a fiecarui produs din comanda: radacina publica a magazinului (domeniul
   * propriu, daca are) + prefixul lui de produse (`permalinkuri`) + slugul. Aceeasi compunere ca
   * la „Vezi in magazin” din formularul de produs.
   */
  const legaturiProduse = biz.slug
    ? legaturiDinSluguri(
      await sluguriInCurs,
      `${storeBaseUrl({ slug: biz.slug, custom_domain: biz.custom_domain })}/${permalinkuriDin({ permalinks: (settings as { permalinks?: unknown } | null)?.permalinks }).produs}`,
    )
    : {};

  /* Panoul SAGA (`null` = SAGA nu e conectat). Proprietarul e dovedit chiar mai sus. ⚠ Nu cade
     pagina: o citire picata a SAGA lasa comanda fara panou, nu fara pagina. */
  const saga = await stareaPanouluiSaga(createAdminClient(), biz.id, order).catch(() => null);

  const sbConfig = settings?.smartbill_config as SmartbillConfig | null;
  const smartbillEnabled = sbConfig?.enabled === true;
  const hasEstimateSeries = !!(sbConfig?.estimate_series_name);

  const wc = settings?.woot_config as WootConfig | null;
  const wootEnabled = !!(wc?.enabled && wc?.public_key && wc?.secret_key);
  const cc = settings?.colete_config as COConfig | null;
  const coleteEnabled = !!(cc?.enabled && cc?.client_id && cc?.client_secret);
  const oc = settings?.oblio_config as OblioConfig | null;
  const oblioEnabled = !!(oc?.enabled && oc?.client_id && oc?.cif && oc?.series_invoice);
  const fc = settings?.fgo_config as FgoConfig | null;
  const fgoEnabled = !!(fc?.enabled && fc?.cod_unic && fc?.private_key && fc?.serie);
  /* `facturisGata` insasi: aceeasi regula ca in Integrari, in lista comenzilor si in lot. */
  const facturisEnabled = facturisGata(settings?.facturis_config);
  /* La fel, regula fiecarei case, aceeasi ca in Integrari, in lista comenzilor si in lot. */
  const factureazaEnabled = factureazaGata(settings?.factureaza_config);
  /* Modul de test SPUS pe fila: documentele emise de aici nu sunt fiscale. */
  const factureazaTest = factureazaEnabled && mediul(settings?.factureaza_config as Pick<FactureazaConfig, "mediu"> | null) === "test";
  const easybillEnabled = easybillGata(settings?.easybill_config);
  const cg = settings?.cargus_config as CargusConfig | null;
  const cargusEnabled = !!(cg?.enabled && cg?.username && cg?.subscription_key && cg?.location_id);
  const dg = settings?.dpd_config as DpdConfig | null;
  const dpdEnabled = !!(dg?.enabled && dg?.username && dg?.client_id);
  const gl = settings?.gls_config as GlsConfig | null;
  /* Client Number-ul e obligatoriu in fiecare cerere MyGLS: fara el butonul ar
     aparea si ar esua la prima apasare. */
  const glsEnabled = !!(gl?.enabled && gl?.username && gl?.client_number);
  /* Aceeasi regula ca in orders/page.tsx, in features/page.tsx si in `pallexGata`:
     Pall-Ex se autentifica prin HTTP Basic, deci nu are ce cere fara cele doua. */
  const pe = settings?.pallex_config as PallExConfig | null;
  const pallexEnabled = !!(pe?.enabled && pe?.username);
  /* Aceeasi regula ca in `ecoletGata`, in features/page.tsx si in settings. */
  const ec = settings?.ecolet_config as EcoletConfig | null;
  const ecoletEnabled = !!(ec?.enabled && ec?.api_token);
  /* Aceeasi regula ca in `postaGata`, in orders/page.tsx si in features:
     `cod_trimitere` intra in ea desi nu e credentiala, fiindca fara el Posta
     respinge fiecare AWB. */
  const po = settings?.posta_config as PostaConfig | null;
  const postaEnabled = !!(po?.enabled && po?.username && po?.cod_trimitere);
  const postaZilePrezentare = po?.zile_pana_la_prezentare ?? 0;
  /* `curieraGata` insasi, aceeasi functie ca in lista de comenzi, in hub si in lot: cere si
     adresa de ridicare, fiindca fara ea fiecare AWB iese ciorna refuzata. */
  const cu = settings?.curiera_config as CurieraConfig | null;
  const curieraEnabled = curieraGata(cu);
  /* ⚠ Numai ce precompleteaza fereastra, NU configul intreg: el poarta cheia API, iar tot ce
     primeste o componenta de client pleaca in browser. Aceeasi functie ca in lista. */
  const curieraOptiuni = optiuniAwbCuriera(cu);
  /* `epacketGata` insasi, si numai optiunile ferestrei (FARA cheia API), ca la Curiera. */
  const ep = settings?.epacket_config as EpacketConfig | null;
  const epacketEnabled = epacketGata(ep);
  const epacketOptiuni = optiuniAwbEpacket(ep);
  /* Aceeasi regula ca in `packetaGata` si in features/page.tsx: parola API si
     eticheta de expeditor. `eshop` intra in ea desi nu e credentiala — un nume
     gresit CREEAZA tacut un expeditor nou la ei si strica facturarea. */
  const pk = settings?.packeta_config as { enabled?: boolean; api_password?: string; eshop?: string } | null;
  const packetaEnabled = !!(pk?.enabled && pk?.api_password && pk?.eshop);

  /* ⚠ Aceeasi regula ca in `smartshipGata`, in features/page.tsx si in checkout:
     cheia de API SI adresa de ridicare cu id-ul ei de localitate. Fara `city` (id
     numeric) fiecare cerere cade pe validare, deci butonul ar promite ceva ce nu
     se poate face. */
  const sh = settings?.shipo_config as { enabled?: boolean; api_key?: string; sender_address_id?: number } | null;
  const shipoEnabled = !!(sh?.enabled && sh?.api_key && Number(sh?.sender_address_id) > 0);

  /* ⚠ Aceeasi regula ca in `fedexGata`, in features/page.tsx si in checkout. Codul
     postal e in ea fiindca Romania e tara „postal-aware" la FedEx: fara el cotarea
     raspunde `POSTALCODE.ZIPCODE.REQUIRED`, deci butonul ar promite ceva ce nu se
     poate face. */
  const fx = settings?.fedex_config as {
    enabled?: boolean; client_id?: string; client_secret?: string; account_number?: string;
    expeditor?: { oras?: string; cod_postal?: string };
  } | null;
  const fedexEnabled = !!(
    fx?.enabled && fx?.client_id && fx?.client_secret && fx?.account_number
    && fx?.expeditor?.oras && fx?.expeditor?.cod_postal
  );

  /* ⚠ Aceeasi regula ca in `upsGata`, in features/page.tsx si in checkout. Codul
     postal e in ea fiindca `StateProvinceCode` NU se trimite pentru Romania (UPS n-are
     nomenclator de judete romanesti, iar cotarea cere fix doua caractere) — deci codul
     postal e singurul semnal dupa care ei pot zona ruta. Fara el, butonul ar promite
     ceva ce nu se poate face. */
  const up = settings?.ups_config as {
    enabled?: boolean; client_id?: string; client_secret?: string; account_number?: string;
    expeditor?: { oras?: string; cod_postal?: string };
  } | null;
  const upsEnabled = !!(
    up?.enabled && up?.client_id && up?.client_secret && up?.account_number
    && up?.expeditor?.oras && up?.expeditor?.cod_postal
  );

  /* ⚠ Aceeasi regula ca in `dhlGata`, in features/page.tsx, in Setari → Livrare si in
     checkout. Codul postal al EXPEDITORULUI e in ea fiindca la DHL el nu e decorativ:
     `postalCode` e CHEIE OBLIGATORIE in `shipperDetails` la cotare (lipsa cheii = 400),
     iar tariful se determina, in cuvintele lor, „based on city, postal code, and
     country code". Si e mai viclean de atat: schema il declara `minLength: 0`, deci
     `""` TRECE de validare si cade abia la motorul lor, cu `340004`/`420506`. Fara el,
     butonul ar promite ceva ce nu se poate face.
     ⚠ Campurile sunt `username` / `password`, NU `client_id` / `client_secret` ca la
     FedEx si UPS de deasupra — blocul asta e copiat de acolo, iar o redenumire uitata
     ar stinge butonul de DHL pentru toata lumea, fara nicio eroare. */
  const dh = settings?.dhl_config as {
    enabled?: boolean; username?: string; password?: string; account_number?: string;
    expeditor?: { oras?: string; cod_postal?: string };
  } | null;
  const dhlEnabled = !!(
    dh?.enabled && dh?.username && dh?.password && dh?.account_number
    && dh?.expeditor?.oras && dh?.expeditor?.cod_postal
  );

  const ss = settings?.smartship_config as { enabled?: boolean; api_key?: string; expeditor?: { name?: string; address?: string; phone?: string; city?: number } } | null;
  const smartshipEnabled = !!(
    ss?.enabled && ss?.api_key && ss?.expeditor?.name && ss?.expeditor?.address
    && ss?.expeditor?.phone && Number(ss?.expeditor?.city) > 0
  );
  const io = settings?.innoship_config as InnoshipConfig | null;
  const innoshipEnabled = !!(io?.enabled && io?.api_key && io?.external_client_location);
  /* Termenele implicite ale formularului de partida: aceleasi pe care le
     foloseste si serverul cand datele lipsesc din cerere. */
  const pallexZile = { ridicare: pe?.zile_pana_la_ridicare ?? 1, livrare: pe?.zile_pana_la_livrare ?? 2 };
  const fg = settings?.fan_courier_config as FanCourierConfig | null;
  const fanCourierEnabled = !!(fg?.enabled && fg?.username && fg?.client_id);
  const sg = settings?.sameday_config as SamedayConfig | null;
  const samedayEnabled = !!(sg?.enabled && sg?.username && sg?.pickup_point_id);
  const sm = settings?.smso_config as SmsoConfig | null;
  const smsoEnabled = !!(sm?.enabled && sm?.api_key && sm?.sender_id);

  /*
   * Regimul de preturi decide daca randul de TVA din caseta de totaluri se ADUNA
   * sau doar se arata. Pagina nu il cerea deloc, iar caseta presupunea „se aduna
   * mereu": pe 20 din cele 96 de comenzi din productie randurile dadeau altceva
   * decat Totalul de sub ele. Implicitele sunt cele din `store_settings`
   * (`prices_include_vat` implicit adevarat), ca un magazin fara rand de setari
   * sa nu inceapa dintr-odata sa adune TVA-ul peste total.
   */
  const setariTva = {
    vat_enabled: settings?.vat_enabled ?? false,
    prices_include_vat: settings?.prices_include_vat ?? true,
  };

  /*
   * ⚠ SE INTREABA DEPOZITUL, SI NUMAI PENTRU COMENZILE PEPITA.
   *
   * Eticheta nu are nicio coloana in baza: cheia ei se deriva din magazin si comanda (vezi
   * `eticheta.ts`), tocmai ca sa nu fie nevoie de o migratie. Deci singurul fel de a sti daca a
   * venit e un HEAD in depozit.
   *
   * ⚠ SI NU CADE PAGINA DIN ASTA. O pana de depozit ar fi lasat comerciantul fara pagina de
   * comanda, pentru un buton. Cade in „n-are eticheta", iar ruta care o serveste spune adevarul
   * intreg — ea deosebeste „nu e acolo" de „depozitul n-a raspuns".
   */
  let areEtichetaPepita = false;
  /*
   * ═══ ⚠ „N-AU TRIMIS" SI „AM PIERDUT-O" NU SUNT ACELASI LUCRU (09.09.2026) ═══
   *
   * Depozitul raspunde la o singura intrebare: e acolo sau nu. Cele doua situatii de mai jos ii
   * cer comerciantului lucruri OPUSE, si pana azi aratau identic — adica nu aratau nimic:
   *
   *   * Pepita n-a trimis eticheta (livrare cu curierul lui): nu are ce face;
   *   * Pepita a trimis-o, iar noi n-am putut s-o pastram: are ce face, si anume „Resend order"
   *     in panoul lor, care aduce sarcina inapoi si noi o reincercam.
   *
   * Semnul se citeste din `pepita_comenzi`, unde ingestul il scrie. Vezi `scrieStareaEtichetei`.
   */
  let stareEtichetaPepita: string | null = null;
  if ((order.order_source as { marketplace?: string } | null)?.marketplace === "pepita") {
    try {
      areEtichetaPepita = await areEticheta(biz.id, order.id as string);
    } catch {
      areEtichetaPepita = false;
    }
    /* ⚠ Cu SERVICE ROLE: `pepita_comenzi` n-are politica de citire pentru nimeni. Proprietatea
       magazinului e deja dovedita mai sus, deci ocolirea RLS de aici nu deschide alt magazin. */
    try {
      const { data: randPepita } = await createAdminClient()
        .from("pepita_comenzi").select("eticheta_stare")
        .eq("business_id", biz.id).eq("order_id", order.id as string).maybeSingle();
      stareEtichetaPepita = (randPepita as { eticheta_stare?: string | null } | null)?.eticheta_stare ?? null;
    } catch {
      /* ⚠ Nu cade pagina pentru o insemnare. Fara ea se arata exact ce se arata pana acum. */
      stareEtichetaPepita = null;
    }
  }

  /*
   * ⚠ CE SPUNE REGISTRUL DESPRE EXPEDIERE, socotit AICI si coborat pe ecran.
   *
   * Cartea de stergere se hotaraste cu `deCeNuSeStergeComanda`, iar de azi regula aceea cere si
   * martorul din registru: starea comenzii se schimba dintr-un selector si nu intreaba curierul.
   * Ecranul e componenta de CLIENT, deci n-are cum sa citeasca `operatii_externe`. Lasat sa se
   * descurce singur, ar fi aratat „se poate sterge" pe o comanda pe care serverul o refuza, adica
   * exact cele doua adevaruri pe care `stergerea-comenzii.test.ts` le tine despartite.
   *
   * ⚠ Pretul, pe fata: o interogare in plus la fiecare deschidere a paginii. E o citire indexata
   * pe `(order_id)`, iar alternativa e un buton rosu care da eroare abia dupa apasare.
   *
   * ⚠ Si NU cade pagina pentru ea: la o citire picata, `expediereInRegistru` intoarce `null`,
   * adica „nu stiu nimic", si regula se poarta exact ca pana acum.
   */
  const expediereComenzii = await expediereInRegistru(createAdminClient(), biz.id, order.id as string);

  return (
    /*
     * Comanda e deschisa dupa identificator, din orice magazin al omului (asa ajunge aici linkul din e-mail). Cand
     * cadrul panoului e in ALT magazin al lui, comanda nu se deseneaza sub numele celuilalt: browserul trece intai in
     * magazinul ei. Vezi `DoarInMagazinul`.
     */
    <DoarInMagazinul magazin={biz.id} cale={`/dashboard/orders/${orderId}`}>
    {/* Campurile de checkout, pentru observatiile si codul postal din ferestrele de AWB. */}
    <CampuriCheckoutProvider campuri={campuriDinConfigurare((settings as { checkout?: unknown } | null)?.checkout)}>
    <OrderDetailClient
      order={order}
      businessId={biz.id}
      miniaturi={miniaturi}
      legaturiProduse={legaturiProduse}
      expediere={expediereComenzii}
      areEtichetaPepita={areEtichetaPepita}
      stareEtichetaPepita={stareEtichetaPepita}
      setariTva={setariTva}
      smartbillEnabled={smartbillEnabled}
      hasEstimateSeries={hasEstimateSeries}
      wootEnabled={wootEnabled}
      coleteEnabled={coleteEnabled}
      oblioEnabled={oblioEnabled}
      fgoEnabled={fgoEnabled}
      facturisEnabled={facturisEnabled}
      factureazaEnabled={factureazaEnabled}
      factureazaTest={factureazaTest}
      easybillEnabled={easybillEnabled}
      saga={saga}
      cargusEnabled={cargusEnabled}
      dpdEnabled={dpdEnabled}
      glsEnabled={glsEnabled}
      pallexEnabled={pallexEnabled}
      ecoletEnabled={ecoletEnabled}
      postaEnabled={postaEnabled}
      curieraEnabled={curieraEnabled}
      curieraOptiuni={curieraOptiuni}
      epacketEnabled={epacketEnabled}
      epacketOptiuni={epacketOptiuni}
      packetaEnabled={packetaEnabled}
      smartshipEnabled={smartshipEnabled}
      shipoEnabled={shipoEnabled}
      fedexEnabled={fedexEnabled}
      upsEnabled={upsEnabled}
      dhlEnabled={dhlEnabled}
      postaZilePrezentare={postaZilePrezentare}
      innoshipEnabled={innoshipEnabled}
      pallexZile={pallexZile}
      fanCourierEnabled={fanCourierEnabled}
      samedayEnabled={samedayEnabled}
      smsoEnabled={smsoEnabled}
      adresaListei={adresaListei}
    />
    </CampuriCheckoutProvider>
    </DoarInMagazinul>
  );
}
