"use server";

/**
 * Actiunile de panou ale integrarii eMAG (etapa 1: conectare, deconectare, stare,
 * nomenclatoare).
 *
 * Acelasi tipar ca la Trendyol si About You: o `guard()` care dovedeste
 * proprietatea magazinului, configurarea citita cu SERVICE ROLE si scrisa cu
 * clientul comerciantului, iar in afara nu pleaca niciodata acreditari — numai o
 * previzualizare mascata si booleeni.
 *
 * ⚠ Un modul `"use server"` poate exporta NUMAI functii asincrone. Constantele si
 * ajutoarele de mai jos raman neexportate dinadins: exportate, fiecare ar deveni un
 * endpoint HTTP inregistrat in manifestul global.
 */

import { refuzaCanalDeclaratLaEasySales } from "@/lib/easysales/exclusivitate";
import { revalidatePath } from "next/cache";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
/* ⚠ Numele butonului se CITEAZA, nu se scrie a doua oara: de doua ori in doua zile am
   trimis comerciantul la un buton care nu exista. */
import {
  BUTON_ADU_OFERTELE, COMUTATOR_PRET_EMAG, COMUTATOR_SINCRONIZARE_EMAG, COMUTATOR_STOC_EMAG,
} from "@/lib/emag/etichete";
import { logError } from "@/lib/error-logger";
import {
  emagGloballyEnabled, emagIpDeAlbit, emagWebhookUrl, iesireEmag, maskSecret, monedaEmag,
} from "@/lib/emag/auth";
import {
  citesteAdrese, citesteConturiCurier, descarcaEtichetaAwb, isEmagError, testeazaConexiunea,
  type EmagAuth, type FormatAwb, citesteFacturi, citesteCategoriiFacturi} from "@/lib/emag/client";
import {
  aduCategorie, aduCategorii, aduCoteTva, aduTimpiPregatire, alegeCotaTva, alegeTimpPregatire,
  caracteristiciLipsa, caracteristiciObligatorii, categoriiPentruRaft, sugereazaCategorie,
} from "@/lib/emag/taxonomy";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
/* ⚠ Strangerea paginii cerute la cate pagini exista cu adevarat. Fara ea, un `range`
   peste capatul listei intoarce 416, nu o lista goala. Vezi `fereastraPaginii`. */
import { fereastraPaginii } from "@/lib/paginare";
import { bucatiDeIduri } from "@/lib/supabase/id-chunks";
import { LIMITE_EMAG } from "@/lib/emag/limite";
import { cuMemorie, uitaAmintirile } from "@/lib/emag/memorie";
import { ceLipsestePentruPublicare, loadEmagContext } from "@/lib/emag/sync";
import { patchEmagConfig } from "@/lib/emag/config";
import {
  peticDeIntentie, propagaSetarile, stingePropagarea, type OpPropagare,
} from "@/lib/emag/propagare";
import { deCeNuSeVinde } from "@/lib/emag/de-ce-nu-se-vinde";
import { cautaCategorie } from "@/lib/emag/cauta-categorie";
import { citesteAmintirea } from "@/lib/emag/memorie";
import { trimiteElement, magazinDin} from "@/lib/emag/trimite";
import { alegereaCurierului, contPotrivit, emiteAwb } from "@/lib/emag/awb";
import { participantAwb } from "@/lib/emag/awb-adresa";
import { intregDeLaEi } from "@/lib/emag/numere";
import { schimbaStareaReturului, treceriPosibile, poateAwbRetur, PICKUP_CURIER_PROPRIU} from "@/lib/emag/rma";
import { aduComenzile, aduIstoricul, type RezultatIstoric } from "@/lib/emag/orders";
import { cuFir, firNou } from "@/lib/emag/jurnal";
import { pretPentruSmartDeals, propuneOferte } from "@/lib/emag/campanii";
/* ⚠ Regula casei pentru „cat incaseaza curierul”, scrisa dupa comanda #0033:
   105,50 lei plecati fara nicio cale de incasare. Vezi `orders/ramburs.ts`. */
import { rambursDeIncasat } from "@/lib/orders/ramburs";
/* ⚠ Aceeasi poarta ca la cei saptesprezece curieri proprii. Vezi `emiteAwbEmag`. */
import { poartaAwbPropriu } from "@/lib/orders/poarta-awb";
import { stareaPlatiiPentruRamburs } from "@/lib/emag/plata";
import {
  adunaPeCategorii, facturileLorPentruEcran, numeleCategoriilor,
  type FacturaEcran, type TotalPeCategorie,
} from "@/lib/emag/comisioane";
import {
  cePiedicaAreCampania, pregatestePropunerile, type OfertaPentruCampanie,
} from "@/lib/emag/propuneri";
import {
  leagaOferteleNoi, ruleazaImportEmag, SURSA_EMAG, type RezultatImportEmag,
} from "@/lib/emag/import-run";
import { processImport } from "@/lib/import/committer";
import {
  EMAG_ETICHETA_TARA, EMAG_TARA_IMPLICITA, EMAG_TARI, type EmagAdresa, type EmagCategorie, type EmagContCurier, type EmagCotaTva, type EmagConfig, type EmagIntrareCategorie, ceUrmeazaLaRetur, EMAG_STATUS_RETUR, EMAG_TIP_RETUR, EMAG_VALIDARE, type EmagTara, type EmagValoareTimpPregatire, type StareOferta,
} from "@/lib/emag/types";
import { traducereaPoateBloca } from "@/lib/emag/rute";
import { citesteMemoriaDerivei, sursaAdevarului } from "@/lib/emag/deriva";
import { ceSeTrimite, politicaSincronizare } from "@/lib/emag/politica-sincronizare";
import { grupeaza, VALIDARE_RA, type GrupProbleme, type Necaz } from "@/lib/emag/probleme";
import { alegeSupplyLeadTime, oferteUsoare, type ProdusDeCartografiat } from "@/lib/emag/mapping";
import { dimensiuniPropuse, numarDeColete, type LinieColet, type PropunereDimensiuni } from "@/lib/emag/colete";
import { enqueueEmagPretMany, enqueueEmagStocMany, enqueueEmagSyncMany, publicaPeEmagStrict } from "@/lib/emag/queue";
import { refuzaContFolositDeAltMagazin } from "@/lib/integrari/cont-marketplace-unic";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeu } = poartaIntegrarii("eMAG");

type ServerClient = Awaited<ReturnType<typeof createClient>>;
const FEATURE_PATH = "/dashboard/features/emag";

interface OwnBiz { id: string; slug: string; store_name: string | null; business_name: string }

async function ownedBusiness(cerinta: Cerinta, supabase: ServerClient, businessId: string, userId: string): Promise<OwnBiz | null> {
  const { data } = await magazinulMeu(supabase, userId, businessId, cerinta, "id, slug, store_name, business_name");
  return (data as OwnBiz) ?? null;
}

async function guard(cerinta: Cerinta, businessId: string): Promise<{ supabase: ServerClient; userId: string; biz: OwnBiz } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const biz = await ownedBusiness(cerinta, supabase, businessId, user.id);
  if (!biz) return { error: "Magazin negasit" };
  return { supabase, userId: user.id, biz };
}

/*
 * ⚠ CITIREA SE FACE CU SERVICE ROLE, nu cu clientul comerciantului.
 *
 * `privat.decripteaza_config` iese pe prima linie pentru `anon`/`authenticated`,
 * deci pe clientul lui vederea intoarce `password` ca `enc.v1.…`, iar eMAG
 * raspunde 401 la fiecare apel. Asimetria face defectul greu de recunoscut: cronul
 * (service role) ar merge, iar ecranele de nomenclatoare ar cadea — exact cum s-a
 * intamplat la Trendyol.
 *
 * Service role ocoleste RLS, deci proprietatea magazinului TREBUIE dovedita
 * separat. Toti apelantii de mai jos trec prin `guard()` inainte.
 */
/*
 * ⚠ O CITIRE CAZUTA NU ARE VOIE SA ARATE CA O CONFIGURARE GOALA.
 *
 * Forma dinainte ignora `error` si intorcea `{}` cand citirea dadea gres. Iar apelantii
 * fac apoi `saveConfig(...)` cu INTREGUL obiect — deci un gol inchipuit se scria peste
 * acreditari, si integrarea se deconecta singura, fara nicio eroare nicaieri.
 *
 * S-a intamplat: 24.08.2026, un magazin cu Trendyol si 1272 de listari active a ramas
 * cu `trendyol_config = {"reconcile_page": 20}`. Comerciantul n-a atins nimic.
 *
 * ⚠ `maybeSingle`, nu `single`: un magazin FARA rand e o stare legitima (nou creat), si
 * acolo `{}` e chiar raspunsul corect. Ce nu e legitim e sa nu poti citi si sa spui gol.
 * `single` le confunda: lipsa randului iesea tot ca eroare.
 *
 * ⚠ Aruncarea e voita. Apelantii au deja ramuri de esec; un gol tacut n-are.
 */
async function loadConfig(businessId: string): Promise<EmagConfig> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("emag_config").eq("business_id", businessId).maybeSingle();
  if (error) {
    throw new Error(`Configurarea nu s-a putut citi: ${error.message}`);
  }
  return ((data?.emag_config as EmagConfig) ?? {}) || {};
}

async function saveConfig(supabase: ServerClient, businessId: string, config: EmagConfig): Promise<boolean> {
  const { data: existing } = await supabase
    .from("store_settings").select("id").eq("business_id", businessId).single();
  if (existing) {
    const { error } = await supabase.from("store_settings")
      .update({ emag_config: config as never, updated_at: new Date().toISOString() })
      .eq("business_id", businessId);
    return !error;
  }
  const { error } = await supabase.from("store_settings")
    .insert({ business_id: businessId, emag_config: config as never });
  return !error;
}

function authDinConfig(config: EmagConfig, businessId: string): EmagAuth {
  return {
    username: config.username ?? "",
    password: config.password ?? "",
    tara: config.tara ?? EMAG_TARA_IMPLICITA,
    businessId,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   STARE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StareEmag {
  globallyEnabled: boolean;
  /** ⚠ Fara releu cu IP fix, integrarea nu poate porni deloc. Vezi `auth.ts`. */
  iesireConfigurata: boolean;
  ipDeAlbit: string | null;
  connected: boolean;
  needsReconnect: boolean;
  tara: EmagTara;
  taraEticheta: string;
  moneda: string;
  username: string | null;
  parolaMascata: string | null;
  autoSync: boolean;
  autoPublish: boolean;
  /** Ofertele publicate din Edinio intra in Genius? ⚠ Implicitul lor e DA, al nostru NU. */
  inGenius: boolean;
  /** Ce mai trebuie ales inainte de prima publicare, daca mai trebuie ceva. */
  lipsaPentruPublicare: string | null;
  /**
   * Le-am citit catalogul macar o data?
   *
   * ⚠ Se trimite SEPARAT de mesaj fiindca ecranul trebuie sa arate ALT indrumar: la
   * TVA si la timpul de expediere se coboara in setari, la asta se apasa importul.
   * Un singur indrumar pentru amandoua ar fi trimis omul in setari dupa un buton care
   * nu e acolo — chiar drumul infundat reparat pe 23.08.
   */
  catalogCitit: boolean;
  /**
   * Adresa la care eMAG poate trimite notificari.
   *
   * ⚠ NU SE INREGISTREAZA PRIN API. Cautat in tot OpenAPI-ul lor: nu exista nicio
   * ruta care sa primeasca un URL de callback. Notificarile exista, dar adresa se
   * pune din partea LOR, la cerere. De aceea se arata pe ecran cu tot cu explicatia
   * — altfel comerciantul ar astepta la nesfarsit ceva ce nimeni nu i-a cerut.
   */
  webhookUrl: string;
  /** Cand a sunat ultima data eMAG cu o notificare. `null` = niciodata. */
  ultimulWebhook: string | null;
  /** Cand s-au adus ultima data comenzile. Marcajul cronului, nu o scriere in plus. */
  ultimaSincronizare: string | null;
  vatId: number | null;
  handlingTime: number | null;
  greenTax: number | null;
  stocRezervat: number | null;
  /** Cate zile ii trebuie magazinului ca sa se reaprovizioneze. `null` = nedeclarat. */
  supplyLeadTime: number | null;
  /**
   * Datele GPSR ale magazinului.
   *
   * ⚠ Se dau ecranului DESPACHETATE, cate un camp: forma lor e o lista de entitati
   * (pana la zece), dar la nivel de magazin exista un singur producator si un singur
   * reprezentant. Trimisa ca lista, componenta ar fi trebuit sa stie sa despacheteze —
   * si atunci regula „unde stau datele" ar fi fost scrisa in doua locuri.
   */
  gpsr: {
    safety_information: string;
    producatorNume: string;
    producatorAdresa: string;
    producatorEmail: string;
    reprezentantNume: string;
    reprezentantAdresa: string;
    reprezentantEmail: string;
  };
  syncContinut: boolean;
  /**
   * Ce pleacă la ofertele care se sincronizează: stocul, prețul (12.11.2026). Nescrise = pornite.
   * Vezi `lib/emag/politica-sincronizare.ts`.
   */
  sincronizeazaStocul: boolean;
  sincronizeazaPretul: boolean;
  /**
   * Cine are ultimul cuvânt când ce e pe eMAG nu mai e ce am trimis (§69).
   *
   * ⚠ Două comutatoare, nu unul: aproape orice comerciant vrea ca Edinio să țină
   * STOCUL, dar mulți își țin PREȚUL în panoul eMAG, din campanii.
   */
  derivaPret: "edinio" | "emag";
  derivaStoc: "edinio" | "emag";
  categoriiMapate: number;
  oferte: {
    total: number;
    /** Vandabile la ei: toate cele patru conditii deodata. */
    active: number;
    /** Trimise sau in coada, asteptand verdictul lor. */
    inValidare: number;
    /** Respinse de ei. ⚠ Se citeste din `validation_status`, nu din `status`. */
    respinse: number;
    eroare: number;
    /** Preluate din contul lor la import. Nu li se trimite nimic automat. */
    preluate: number;
    /**
     * Oferte la care ce e pe eMAG nu mai e ce trimitem noi (§68).
     *
     * ⚠ Numărul ăsta e cel mai important din tot panoul, și e și cel mai ușor de
     * trecut cu vederea: ofertele derivate arată perfect sănătoase — publicate,
     * aprobate, fără nicio eroare — dar se vând la alt preț decât crede
     * comerciantul. Până acum nu le număra nimeni.
     */
    derivate: number;
    /**
     * Câte oferte în fiecare stare de la EI, exclusiv, adunându-se la total.
     *
     * ═══ ⚠ DE CE E NEVOIE DE ASTA ȘI NU AJUNG CIFRELE DE MAI SUS ═══
     *
     * Fiindcă cele de mai sus nu se exclud și nu se adună. Măsurat pe contul real:
     * „Oferte 3754”, iar dedesubt 61 + 3693 + 154 = **3908**. „În validare” număra
     * starea NOASTRĂ (`queued`/`sent`), nu verdictul lor: din cele 3.693, **3.445**
     * erau de fapt aprobate și doar 4 chiar în validare. Iar cele 154 respinse erau
     * numărate de amândouă cartonașele.
     *
     * ⚠ Și lipsea cu totul starea care privește cel mai mult catalogul: 3.089 de oferte
     * „End of Life” plus 318 oprite, care se repornesc DOAR din panoul eMAG. Ecranul nu
     * pomenea că există. Omul citea „în validare” și aștepta ceva ce nu venea.
     *
     * `numara_ofertele_emag` aplică EXACT ordinea din `deCeNuSeVinde`, deci fiecare
     * ofertă cade într-o singură găleată, iar suma e chiar totalul, prin construcție.
     */
    peStare: Record<string, number>;
    /**
     * `false` cand numaratoarea pe stari N-A PUTUT FI CITITA.
     *
     * ⚠ Fara steagul asta, o citire picata arata identic cu un catalog gol: ecranul scria
     * „Se vând pe eMAG: 0” pentru ca n-a putut intreba. Chiar minciuna reparata azi in
     * alte trei locuri, facuta de mine in al patrulea.
     */
    starileCitite: boolean;
  };
  /**
   * Comenzi livrate care n-au factura urcata la eMAG.
   *
   * ═══ ⚠ LIPSA ASTA N-AVEA NICIO SUPRAFATA (24.08.2026) ═══
   *
   * `invoice_uploaded_at` era scris si citit EXCLUSIV de filtrul cronului. Niciun ecran
   * nu arata „comenzile astea livrate n-au factura la eMAG”, desi ei o CER dupa livrare.
   * Comerciantul ar fi aflat cand i-o cereau.
   *
   * ⚠ Numai cele LIVRATE. Una abia intrata n-are de ce sa aiba factura inca, iar
   * numarata, cifra ar fi fost mereu nenula si omul ar fi invatat s-o ignore.
   */
  /** ⚠ `null` = nu s-a putut citi. Ecranul nu are voie sa scrie „0" peste „nu stiu". */
  comenziFaraFactura: number | null;
  inCoada: number;
  /**
   * Elemente oprite dupa ce si-au ars toate incercarile.
   *
   * ⚠ NU se sterg. Sterse, nimeni nu le mai putea vedea, numara sau relua — iar
   * panoul ar fi aratat „0 in asteptare” pentru un catalog intreg care nu plecase.
   */
  abandonate: number;
}

export async function getEmagStatus(businessId: string): Promise<StareEmag | { error: string }> {
  const g = await guard("integrari.vede", businessId);
  if ("error" in g) return g;

  const config = await loadConfig(businessId);
  const admin = createAdminClient();
  const tara = config.tara ?? EMAG_TARA_IMPLICITA;

  /*
   * ⚠ NUMARATORI, NU RANDURI. Citite ca `select("id")` si numarate in JavaScript,
   * ar fi lovit plafonul TACUT de 1000 al lui PostgREST: un magazin cu 4000 de
   * oferte ar fi vazut in panou 1000, si ar fi crezut ca trei sferturi din catalog
   * n-au ajuns niciodata la eMAG.
   */
  /*
   * ═══ ⚠ STARILE SE SCRIU CU TIPUL, NU CU SIRURI LIBERE ═══
   *
   * Prima forma numara dupa „activ”, „in_validare”, „respins”, „eroare” — nume
   * inventate inainte sa existe `StareOferta`, si care nu se potrivesc cu NICIUNA
   * dintre starile pe care le scrie codul.
   *
   * Deci toate cele patru numaratori intorceau ZERO. Un comerciant cu 400 de oferte
   * publicate ar fi vazut in panou „400 oferte · 0 active · 0 în validare” si ar fi
   * tras singura concluzie cu sens: ca integrarea nu merge. Nicio eroare nicaieri —
   * o interogare care nu gaseste nimic e o interogare reusita.
   *
   * Scrise cu `satisfies StareOferta`, `tsc` refuza de acum orice nume care nu e in
   * uniune. Exact pentru asta a fost facuta uniunea.
   */
  const stare = (s: StareOferta) =>
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).eq("status", s);

  const [total, active, inValidare, respinse, eroare, preluate, derivate, inCoada, abandonate, peStare,
         faraFactura] = await Promise.all([
    admin.from("emag_offers").select("*", { count: "exact", head: true }).eq("business_id", businessId),
    stare("live"),
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).in("status", ["queued", "sent"] satisfies StareOferta[]),
    /* ⚠ Respingerea se citeste din `validation_status`, unde o spun EI, nu din
       `status`, care e al nostru: 5 marca respinsa · 6 EAN respins · 8 documentatie
       respinsa · 10 blocat · 12 actualizare respinsa. */
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).in("validation_status", [5, 6, 8, 10, 12]),
    stare("error"),
    /*
     * ═══ ⚠ „PRELUATE” SE CITEȘTE DIN `auto_sync`, NU DIN `status` (24.08.2026) ═══
     *
     * Aici era `stare("imported")`. Dar `imported` e o stare de TRECERE: reconcilierea
     * mută rândul pe `live` sau `sent` în câteva minute. Măsurat pe contul real:
     * `count(*) where status = 'imported'` = **0**, iar `count(*) where not auto_sync`
     * = **3.714 din 3.754**.
     *
     * ⚠ Deci propoziția scrisă anume pentru cazul ăsta — „Prețul și stocul lor nu se
     * trimit automat" — nu s-a afișat NICIODATĂ, tocmai când era adevărată pentru 99%
     * din catalog. Iar comutatorul de deasupra ei e pornit și scrie „Când schimbi ceva
     * în magazin, pleacă și către eMAG".
     *
     * ⚠ CE COSTĂ: tot rostul integrării e un singur inventar. Panoul îi spune că îl are;
     * pentru 99% din catalog nu-l are. Vinde a doua oară marfă deja vândută și află din
     * anulările eMAG. Exact forma în care s-a văzut azi pe Trendyol, unde cele 29 de
     * listări preluate au vândut la prețul vechi.
     *
     * `auto_sync` e chiar steagul pe care se filtrează coada (`queue.ts`), deci
     * numărătoarea de aici și fapta de acolo citesc acum ACELAȘI lucru.
     */
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).eq("auto_sync", false),
    /* ⚠ Se numără pe `deriva is not null`, care are index PARȚIAL: în starea sănătoasă
       indexul e gol, deci numărătoarea nu costă nimic pe un catalog de zeci de mii. */
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).not("deriva", "is", null),
    admin.from("emag_sync_queue").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).is("abandonat_la", null),
    admin.from("emag_sync_queue").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).not("abandonat_la", "is", null),
    /* ⚠ O singură trecere prin tabelă, în bază: citite în aplicație, cele câteva mii de
       rânduri de azi ar merge, dar la cincizeci de mii prima pagină ar aduce zeci de
       megaocteți la fiecare încărcare. */
    admin.rpc("numara_ofertele_emag", { p_business_id: businessId }),
    admin.from("emag_orders").select("orders!inner(status)", { count: "exact", head: true })
      .eq("business_id", businessId).is("invoice_uploaded_at", null)
      .in("orders.status", ["delivered", "shipped"]),
  ]);

  const iesire = iesireEmag();

  return {
    globallyEnabled: emagGloballyEnabled(),
    iesireConfigurata: iesire.eroare === null,
    ipDeAlbit: emagIpDeAlbit(),
    connected: config.connected === true,
    needsReconnect: config.needs_reconnect === true,
    tara,
    taraEticheta: EMAG_ETICHETA_TARA[tara],
    moneda: monedaEmag(tara),
    username: config.username ?? null,
    parolaMascata: config.password ? maskSecret(config.password) : null,
    autoSync: config.auto_sync !== false,
    autoPublish: config.auto_publish === true,
    /* ⚠ Implicitul NOSTRU e 0. Al LOR e 1. Vezi `emag_club` din `types.ts`. */
    inGenius: config.emag_club === 1,
    lipsaPentruPublicare: ceLipsestePentruPublicare(config),
    catalogCitit: !!config.catalog_citit_la,
    webhookUrl: emagWebhookUrl(businessId),
    ultimulWebhook: config.ultimul_webhook ?? null,
    /* ⚠ Se citeste marcajul care EXISTA deja, nu se scrie unul nou la fiecare trecere.
       Un camp „ultima trecere” ar fi insemnat o scriere pe minut si pe magazin, pentru
       o informatie pe care cursorul comenzilor o poarta oricum. */
    ultimaSincronizare: config.orders_synced_at ?? null,
    vatId: config.vat_id ?? null,
    handlingTime: config.handling_time ?? null,
    greenTax: config.green_tax ?? null,
    stocRezervat: config.stoc_rezervat ?? null,
    supplyLeadTime: config.supply_lead_time ?? null,
    gpsr: {
      safety_information: config.gpsr?.safety_information ?? "",
      producatorNume: config.gpsr?.manufacturer?.[0]?.name ?? "",
      producatorAdresa: config.gpsr?.manufacturer?.[0]?.address ?? "",
      producatorEmail: config.gpsr?.manufacturer?.[0]?.email ?? "",
      reprezentantNume: config.gpsr?.eu_representative?.[0]?.name ?? "",
      reprezentantAdresa: config.gpsr?.eu_representative?.[0]?.address ?? "",
      reprezentantEmail: config.gpsr?.eu_representative?.[0]?.email ?? "",
    },
    /* ⚠ Implicit PORNIT: cine publică din Edinio se așteaptă ca fișa să vină tot de acolo. */
    syncContinut: config.sync_continut !== false,
    /* ⚠ Prin `politicaSincronizare`, aceeasi functie ca la trimitere: ecranul arata ce face
       expeditorul, nu o a doua citire a acelorasi doua campuri. */
    sincronizeazaStocul: politicaSincronizare(config).stoc,
    sincronizeazaPretul: politicaSincronizare(config).pret,
    /* ⚠ Prin `sursaAdevarului`, nu prin `?? "edinio"`. O valoare stricată în config ar
       fi ajuns pe ecran ca atare, iar comutatorul ar fi arătat altceva decât face
       cronul — care trece oricum valoarea prin aceeași funcție. */
    derivaPret: sursaAdevarului(config.deriva_pret),
    derivaStoc: sursaAdevarului(config.deriva_stoc),
    categoriiMapate: Object.keys(config.category_map ?? {}).length,
    oferte: {
      total: total.count ?? 0,
      active: active.count ?? 0,
      inValidare: inValidare.count ?? 0,
      respinse: respinse.count ?? 0,
      eroare: eroare.count ?? 0,
      preluate: preluate.count ?? 0,
      /*
       * ⚠ `{}` la o citire picată, si un STEAG care spune ca n-am putut citi.
       *
       * Numai `{}` nu era de ajuns: ecranul randeaza „Se vând” mereu, cu `?? 0`, deci o
       * citire picata arata ca un catalog gol. Comentariul de aici sustinea contrariul —
       * „un cartonaș lipsă se vede, unul cu zero minte” — dar codul de pe ecran il
       * contrazicea.
       */
      peStare: (peStare.data ?? {}) as Record<string, number>,
      starileCitite: !peStare.error && peStare.data != null,
      derivate: derivate.count ?? 0,
    },
    /* ⚠ `?? 0` peste o citire picata scrie „0 comenzi fără factură" — chiar minciuna
       denuntata de nota despre `starileCitite` din acelasi fisier. `null` inseamna
       „nu stiu", si ecranul stie sa nu arate un cartonas gol. */
    comenziFaraFactura: faraFactura.error ? null : (faraFactura.count ?? 0),
    inCoada: inCoada.count ?? 0,
    abandonate: abandonate.count ?? 0,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CONECTARE
   ═══════════════════════════════════════════════════════════════════════════ */

export async function connectEmag(
  businessId: string,
  date: { username: string; password: string; tara: EmagTara; vendorName?: string },
): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;

  if (!emagGloballyEnabled()) {
    return { error: "Integrarea eMAG este momentan indisponibilă." };
  }

  /*
   * ⚠ Se verifica IESIREA INAINTE de acreditari. Fara releu, eMAG raspunde 403 sau
   * nu raspunde deloc, iar mesajul lui nu pomeneste nimic despre IP-uri —
   * comerciantul si-ar fi cautat o zi intreaga o greseala in parola.
   */
  const iesire = iesireEmag();
  if (iesire.eroare) {
    void logError({
      action: "emag.connect",
      message: "iesirea catre eMAG nu e configurata (EMAG_PROXY_URL)",
      businessId,
      userId: g.userId,
      severity: "critical",
    });
    return { error: "Integrarea eMAG nu este pregătită pe platformă. Am fost anunțați; încearcă mai târziu." };
  }

  const username = (date.username ?? "").trim();
  const parolaPrimita = (date.password ?? "").trim();

  if (!username) {
    return { error: "Completează utilizatorul de API din contul tău eMAG (Marketplace API, nu userul de panou)." };
  }
  if (!EMAG_TARI.includes(date.tara)) {
    return { error: "Alege țara contului eMAG." };
  }

  // Acelasi cont eMAG (utilizator + tara) pe doua magazine = comenzi dublate.
  const folosit = await refuzaContFolositDeAltMagazin("emag", businessId, { id: username, tara: date.tara });
  if (folosit) return { error: folosit };
  /* Un canal, un drum: vandut si prin easySales, aceeasi comanda ar intra de doua ori. */
  const peDouaDrumuri = await refuzaCanalDeclaratLaEasySales(createAdminClient(), businessId, "emag", date.tara);
  if (peDouaDrumuri) return { error: peDouaDrumuri };

  const veche = await loadConfig(businessId);

  /*
   * ⚠ O parola goala inseamna „nu o schimba”, nu „sterge-o”. Fara regula asta, un
   * comerciant care schimba doar tara si-ar fi sters credentiala fara sa stie —
   * exact defectul descris in `lib/integrari/secrete.ts`.
   */
  const password = parolaPrimita || veche.password || "";
  if (!password) {
    return { error: "Completează parola de API." };
  }

  const auth: EmagAuth = { username, password, tara: date.tara, businessId };
  const proba = await testeazaConexiunea(auth);
  if (!proba.ok) {
    return { error: proba.error };
  }

  const noua: EmagConfig = {
    ...veche,
    connected: true,
    username,
    password,
    tara: date.tara,
    vendor_name: (date.vendorName ?? "").trim() || veche.vendor_name,
    needs_reconnect: false,
    auto_sync: veche.auto_sync ?? true,
    auto_publish: veche.auto_publish ?? false,
    warehouse_id: veche.warehouse_id ?? 1,
    warranty_default: veche.warranty_default ?? 24,
    price_band_pct: veche.price_band_pct ?? 30,
  };

  const ok = await saveConfig(g.supabase, businessId, noua);
  if (!ok) {
    void logError({
      action: "emag.connect",
      message: "conexiunea a mers, dar salvarea configuratiei a picat",
      businessId,
      userId: g.userId,
      severity: "error",
    });
    return { error: "Conexiunea a mers, dar salvarea a eșuat. Încearcă din nou." };
  }

  /*
   * ⚠ SE UITA CE STIAM. `is_allowed` e per vanzator si difera pe tara: un cont nou
   * sau o tara noua inseamna alt raft. Pastrata, memoria veche ar fi aratat categorii
   * in care comerciantul nu mai are voie sa vanda — iar produsele trimise acolo se
   * resping cu o eroare de documentatie care nu pomeneste nimic despre acces.
   */
  await uitaAmintirile(createAdminClient(), businessId);

  /*
   * ═══ ⚠ SI RAFTUL NOU SE ADUCE IMEDIAT, IN FUNDAL (28.10.2026) ═══
   *
   * Primul lucru pe care il face omul dupa conectare e sa-si lege categoriile, iar
   * pentru asta trebuie raftul lor. Lasat pe seama primei apasari, l-a asteptat el:
   * la MNY AROMA, minute intregi, cu doua 502 de la eMAG pe drum. Pornit acum, e de
   * obicei gata pana ajunge omul la categorii.
   *
   * ⚠ Dupa `uitaAmintirile`, nu inainte: altfel ar sterge chiar raftul proaspat adus.
   * O cadere aici nu strica nimic; „Sugerează” si cautarea il aduc oricum, cand lipseste.
   */
  dupaRaspuns(async () => {
    const r = await raftulEmag(createAdminClient(), businessId, { auth, config: noua });
    if (r.eroare) {
      await logError({
        action: "emag.connect.raft",
        message: `raftul de categorii nu s-a adus dupa conectare: ${r.eroare}`,
        businessId,
        severity: "warning",
      });
    }
  }, "emag.connect.raft", businessId);

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

export async function disconnectEmag(businessId: string): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;

  const ok = await saveConfig(g.supabase, businessId, {});
  if (!ok) return { error: "Nu am putut deconecta contul. Încearcă din nou." };

  /*
   * ⚠ Se sterg randurile LOCALE, nu ofertele de la eMAG. eMAG nu are stergere de
   * oferta; ce ramane acolo se opreste din vanzare separat, cu `status = 0`, si
   * numai daca o cere comerciantul. O deconectare care ar retrage tot de pe eMAG ar
   * fi o pierdere pe care nimeni n-a cerut-o.
   */
  const admin = createAdminClient();
  await admin.from("emag_sync_queue").delete().eq("business_id", businessId);
  await admin.from("emag_offers").delete().eq("business_id", businessId);
  /* ⚠ Si memoria nomenclatoarelor. Nu tinem minte raftul unui cont care nu mai e
     legat — iar la o reconectare pe alt cont, `is_allowed` e altul. */
  await uitaAmintirile(admin, businessId);

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/* ═══════════════════════════════════════════════════════════════════════════
   NOMENCLATOARE
   ═══════════════════════════════════════════════════════════════════════════ */

async function contextPentruCitire(
  cerinta: Cerinta, businessId: string,
): Promise<{ auth: EmagAuth; config: EmagConfig } | { error: string }> {
  const g = await guard(cerinta, businessId);
  if ("error" in g) return g;
  const config = await loadConfig(businessId);
  if (!config.connected || !config.username || !config.password) {
    return { error: "Conectează mai întâi contul eMAG." };
  }
  return { auth: authDinConfig(config, businessId), config };
}

export async function getEmagCoteTva(
  businessId: string,
): Promise<{ cote: EmagCotaTva[]; sugerata: number | null } | { error: string }> {
  const c = await contextPentruCitire("integrari.vede", businessId);
  if ("error" in c) return c;

  const cote = await aduCoteTva(c.auth);
  if ("error" in cote) return cote;

  /*
   * Cota magazinului, tradusa in `vat_id`-ul lor. ⚠ Cand nu se potriveste nimic,
   * `alegeCotaTva` intoarce `null` si NU cea implicita a contului: un `vat_id`
   * gresit nu da eroare, oferta se vinde cu TVA-ul altcuiva si se afla la
   * contabilitate.
   */
  /* ⚠ Citita orbeste, o cadere dadea `rata = 0`, iar `alegeCotaTva` sugera cota de ZERO.
     Comerciantul apasa pe ce i se sugera, iar ofertele plecau la eMAG cu TVA 0 — se
     publica, se vinde, si se afla din marja. */
  const { data, error: eCota } = await createAdminClient()
    .from("store_settings").select("vat_rate").eq("business_id", businessId).single();
  if (eCota) return { error: "Cota de TVA a magazinului nu s-a putut citi. Încearcă din nou." };
  const rata = Number(data?.vat_rate ?? 0);
  const potrivita = alegeCotaTva(cote, rata);

  return { cote, sugerata: potrivita?.vat_id ?? null };
}

export async function getEmagTimpiPregatire(
  businessId: string,
): Promise<{ valori: EmagValoareTimpPregatire[] } | { error: string }> {
  const c = await contextPentruCitire("integrari.vede", businessId);
  if ("error" in c) return c;
  const valori = await aduTimpiPregatire(c.auth);
  if ("error" in valori) return valori;
  return { valori };
}

export async function getEmagConturiCurier(
  businessId: string,
): Promise<{ conturi: EmagContCurier[] } | { error: string }> {
  const c = await contextPentruCitire("integrari.vede", businessId);
  if ("error" in c) return c;
  const r = await citesteConturiCurier(c.auth);
  if (isEmagError(r)) return { error: r.error };
  return { conturi: Array.isArray(r.data) ? r.data : [] };
}

export async function getEmagAdrese(
  businessId: string,
): Promise<{ adrese: EmagAdresa[] } | { error: string }> {
  const c = await contextPentruCitire("integrari.vede", businessId);
  if ("error" in c) return c;
  const r = await citesteAdrese(c.auth);
  if (isEmagError(r)) return { error: r.error };
  return { adrese: Array.isArray(r.data) ? r.data : [] };
}

/**
 * Raftul de categorii al contului: din memorie daca e proaspat, de la ei daca nu.
 *
 * ═══ ⚠ UN SINGUR DRUM, PENTRU TREI APELANTI (28.10.2026) ═══
 *
 * „Sugerează”, cautarea dupa nume si citirea din fundal de dupa conectare cer acelasi
 * lucru. Inainte, numai „Sugerează” stia sa-l aduca, iar cautarea raspundea „Apasă
 * întâi «Sugestii»”: dupa o conectare noua, comerciantul care stia ce cauta era trimis
 * la un buton care, in ziua aceea, a stat patru minute.
 *
 * ⚠ Se tine minte numai forma usoara (`categoriiPentruRaft`): id, nume, parinte si
 * `is_allowed`. Lista intreaga avea 6,7 MB la 2.928 de categorii, si se citea inapoi
 * la fiecare tasta din cautare.
 *
 * ⚠ Raftul se tine minte, nu se cere la fiecare apasare: `aduCategorii` pagineaza pana
 * la 60 de pagini, iar ritmul de 3 cereri pe secunda e acelasi prin care pleaca o
 * miscare de stoc dupa o vanzare.
 */
async function raftulEmag(
  admin: ReturnType<typeof createAdminClient>,
  businessId: string,
  c: { auth: EmagAuth; config: EmagConfig },
  fortat = false,
) {
  return cuMemorie<EmagCategorie[]>(
    admin,
    { businessId, tara: c.config.tara, cont: c.config.username, fel: "categorii" },
    async () => {
      const a = await aduCategorii(c.auth);
      const date = categoriiPentruRaft(a.categorii);
      return { date, cate: date.length, trunchiat: a.trunchiat, eroare: a.error };
    },
    { fortat },
  );
}

/**
 * Sugestii de categorie eMAG pentru categoriile magazinului.
 *
 * ⚠ NIMIC NU SE APLICA SINGUR. O categorie potrivita gresit nu da eroare —
 * produsele chiar se listeaza, dar in raftul altcuiva, cu caracteristicile altei
 * categorii, iar comerciantul afla din reclamatii. Regula e a potrivitorului
 * refolosit de la Trendyol: mai bine nicio sugestie decat una gresita.
 */
export async function sugereazaCategoriiEmag(
  businessId: string,
  optiuni: { fortat?: boolean } = {},
): Promise<
  | { sugestii: Record<string, { id: number; label: string; scor: number; incredere: string }[]>;
      trunchiat: boolean; dinMemorie: boolean; adusLa: number | null; cate: number }
  | { error: string }
> {
  const c = await contextPentruCitire(VEDE_LISTARI, businessId);
  if ("error" in c) return c;

  const admin = createAdminClient();

  /*
   * ⚠ `fortat` există pentru butonul „Reîmprospătează”: o listă veche nu strică
   * nimic, dar comerciantul care tocmai a cerut acces la o categorie nouă trebuie să
   * o poată vedea fără să aștepte o săptămână.
   */
  const memorat = await raftulEmag(admin, businessId, c, optiuni.fortat);

  /* ⚠ Fără nicio listă — nici proaspătă, nici memorată — nu se ghicește nimic. */
  if (!memorat.date) return { error: memorat.eroare ?? "Categoriile eMAG nu s-au putut citi." };

  const adus = { categorii: memorat.date, trunchiat: memorat.trunchiat };

  const { data: produse } = await admin
    .from("products").select("category").eq("business_id", businessId).not("category", "is", null);

  const numeUnice = [...new Set((produse ?? []).map((p) => (p.category ?? "").trim()).filter(Boolean))];

  const sugestii: Record<string, { id: number; label: string; scor: number; incredere: string }[]> = {};
  for (const nume of numeUnice) {
    sugestii[nume] = sugereazaCategorie(nume, adus.categorii, 3).map((s) => ({
      id: s.categoryId, label: s.label, scor: s.scor, incredere: s.incredere,
    }));
  }

  return {
    sugestii,
    trunchiat: adus.trunchiat,
    dinMemorie: memorat.dinMemorie,
    adusLa: memorat.adusLa,
    cate: memorat.date.length,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   SETARI
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Din campurile ecranului in forma pe care o cere eMAG.
 *
 * ⚠ Se taie la limitele LOR chiar aici, nu doar la trimitere: un nume de 300 de semne
 * salvat intreg ar fi aratat pe ecran ca acceptat si ar fi fost taiat abia in drum spre
 * ei — iar comerciantul n-ar fi stiut care jumatate a ajuns.
 */
function gpsrDinCampuri(g: {
  safety_information?: string;
  producatorNume?: string; producatorAdresa?: string; producatorEmail?: string;
  reprezentantNume?: string; reprezentantAdresa?: string; reprezentantEmail?: string;
}): EmagConfig["gpsr"] {
  const entitate = (nume?: string, adresa?: string, email?: string) => {
    const n = (nume ?? "").trim();
    /* ⚠ Fara nume nu e o entitate. Vezi nota de la apelant. */
    if (!n) return [];
    return [{
      name: n.slice(0, LIMITE_EMAG.gpsrNume),
      address: (adresa ?? "").trim().slice(0, LIMITE_EMAG.gpsrAdresa),
      email: (email ?? "").trim().slice(0, LIMITE_EMAG.gpsrEmail),
    }];
  };

  return {
    safety_information: (g.safety_information ?? "").trim().slice(0, LIMITE_EMAG.gpsrSiguranta),
    manufacturer: entitate(g.producatorNume, g.producatorAdresa, g.producatorEmail),
    eu_representative: entitate(g.reprezentantNume, g.reprezentantAdresa, g.reprezentantEmail),
  };
}

export async function salveazaSetariEmag(
  businessId: string,
  setari: {
    vat_id?: number;
    handling_time?: number;
    warranty_default?: number;
    price_band_pct?: number;
    auto_sync?: boolean;
    auto_publish?: boolean;
    warehouse_id?: number;
    /** ⚠ Include TVA, spre deosebire de preturi. Numai pe eMAG RO. */
    green_tax?: number | null;
    /** Cate bucati se opresc pentru magazinul propriu. */
    stoc_rezervat?: number | null;
    /**
     * Datele GPSR, in forma DESPACHETATA a ecranului.
     *
     * ⚠ Se primeste asa, si se impacheteaza aici, ca sa existe UN SINGUR loc care stie
     * cum arata `emag_config.gpsr`. Componenta trimite campuri, nu structura lor.
     */
    gpsr?: {
      safety_information?: string;
      producatorNume?: string;
      producatorAdresa?: string;
      producatorEmail?: string;
      reprezentantNume?: string;
      reprezentantAdresa?: string;
      reprezentantEmail?: string;
    };
    /** Rescrie Edinio si fisa produsului (nume, descriere, poze)? */
    sync_continut?: boolean;
    /**
     * Ofertele publicate din Edinio intra in Genius?
     *
     * ⚠ Vine ca `boolean` din comutator, se tine ca `0 | 1` fiindca asa il cere eMAG.
     * Vezi `emag_club` din `types.ts`: implicitul LOR e 1, al nostru 0.
     */
    emag_club?: boolean;
    /** Cate zile ii trebuie magazinului ca sa se reaprovizioneze (§15). */
    supply_lead_time?: number | null;
    /** Cine are ultimul cuvant la o derivare. Vezi `deriva.ts` (§69). */
    deriva_pret?: "edinio" | "emag";
    deriva_stoc?: "edinio" | "emag";
    /** Ce pleaca la ofertele care se sincronizeaza (12.11.2026). Vezi `politica-sincronizare.ts`. */
    sincronizeaza_stocul?: boolean;
    sincronizeaza_pretul?: boolean;
  },
): Promise<{ success: true } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return g;

  const veche = await loadConfig(businessId);
  if (!veche.connected) return { error: "Conectează mai întâi contul eMAG." };

  /*
   * ⚠ Banda de pret NU are voie sa fie zero. `min_sale_price` si `max_sale_price`
   * sunt obligatorii la prima salvare a unui produs, iar eMAG cere `max > min`.
   * Cu zero, FIECARE produs nou al magazinului ar fi respins, cu un mesaj care nu
   * pomeneste procentul. Se ridica aici, unde se poate spune de ce.
   */
  const banda = setari.price_band_pct;
  if (banda != null && (!Number.isFinite(banda) || banda < 1 || banda > 90)) {
    return { error: "Marja de preț trebuie să fie între 1% și 90%." };
  }

  /*
   * ⚠ REZERVA DE STOC SE MĂRGINEȘTE. Un număr uriaș pus din greșeală ar fi oprit de la
   * vânzare TOT catalogul, tăcut: `stocCuRezerva` dă zero, eMAG primește zero, iar
   * ofertele rămân publicate dar nevandabile. Nimic n-ar fi dat eroare.
   */
  const rez = setari.stoc_rezervat;
  if (rez != null && (!Number.isFinite(rez) || rez < 0 || rez > 10_000)) {
    return { error: "Rezerva de stoc trebuie să fie între 0 și 10.000 de bucăți." };
  }

  /* ⚠ Taxa verde INCLUDE TVA. Negativă n-are niciun înțeles, iar eMAG o refuză. */
  const taxa = setari.green_tax;
  if (taxa != null && (!Number.isFinite(taxa) || taxa < 0)) {
    return { error: "Taxa verde nu poate fi negativă." };
  }

  /*
   * ═══ ⚠ PETIC, NU OBIECTUL INTREG (25.08.2026) ═══
   *
   * Forma dinainte pornea de la `...veche` — configurarea citita cu cateva zeci de
   * milisecunde mai devreme — si scria inapoi TOT. Intre citire si scriere, cronul poate
   * apuca sa scrie un marcaj al lui, iar acela se pierdea.
   *
   * ⚠ Un cursor de comenzi intors inapoi se repara singur: dedublarea prinde comenzile
   * recitite. `catalog_citit_la` NU se repara: se scrie o singura data, la primul import,
   * iar pierdut face `rutaDeTrimitere` sa refuze publicarea pana la urmatorul import.
   *
   * Acum pleaca numai campurile pe care le-a atins omul, iar imbinarea o face Postgres pe
   * randul INCUIAT (vezi `jsonb_merge_config`). Ce n-a atins nimeni de aici nu se mai
   * poate pierde de aici.
   *
   * ⚠ CAMPUL GOLIT SE TRIMITE `null`, NU LIPSA. Intr-o imbinare, cheia absenta inseamna
   * „las-o cum e”, deci taxa verde stearsa de comerciant ar fi ramas pe loc. `null` e
   * singurul fel de a spune „scoate-o”, iar cititorii o iau deja drept lipsa:
   * `Number(green_tax) > 0` si `alegeSupplyLeadTime(...) != null`.
   */
  const petic: Partial<EmagConfig> = {
    ...(setari.vat_id != null ? { vat_id: setari.vat_id } : {}),
    /* ⚠ `0 | 1`, nu boolean: campul pleaca asa cum e la eMAG. */
    ...(setari.emag_club != null ? { emag_club: (setari.emag_club ? 1 : 0) as 0 | 1 } : {}),
    ...(setari.handling_time != null ? { handling_time: setari.handling_time } : {}),
    ...(setari.warranty_default != null ? { warranty_default: setari.warranty_default } : {}),
    ...(banda != null ? { price_band_pct: banda } : {}),
    ...(setari.auto_sync != null ? { auto_sync: setari.auto_sync } : {}),
    ...(setari.auto_publish != null ? { auto_publish: setari.auto_publish } : {}),
    /*
     * ═══ ⚠ „DE CAND", SCRIS LA APRINDERE ═══
     *
     * Plasa de recuperare cauta produse facute in ultimele ore, fara oferta, la magazine cu
     * `auto_publish` aprins ACUM. Fara marca asta, un produs facut cu comutatorul STINS si
     * prins de aprinderea de peste o ora ar fi plecat la eMAG — desi omul se gandea la
     * produsele de MAINE cand a apasat. Vezi `2026-10-23-publicare-de-cand.sql`.
     *
     * ⚠ NUMAI LA TRECEREA STINS → APRINS. Rescris la fiecare salvare, ar fi impins marca
     * inainte si ar fi ascuns tocmai produsele pe care plasa TREBUIE sa le prinda: cele
     * facute dupa aprindere, carora li s-a pierdut punerea in coada.
     */
    ...(setari.auto_publish === true && veche.auto_publish !== true
      ? { auto_publish_since: new Date().toISOString() } : {}),
    ...(setari.warehouse_id != null ? { warehouse_id: setari.warehouse_id } : {}),
    ...(setari.green_tax !== undefined ? { green_tax: setari.green_tax ?? null } : {}),
    ...(setari.stoc_rezervat !== undefined ? { stoc_rezervat: setari.stoc_rezervat ?? null } : {}),
    /*
     * ═══ GPSR: SE IMPACHETEAZA AICI, INTR-UN SINGUR LOC ═══
     *
     * `mapping.ts` asteapta liste de entitati (pana la zece la ei). La nivel de magazin
     * exista insa un singur producator si un singur reprezentant, deci ecranul trimite
     * campuri simple si aici se face forma.
     *
     * ⚠ O ENTITATE FARA NUME NU SE TRIMITE. eMAG cere `name` pe fiecare set; o adresa
     * completata si un nume uitat ar fi facut ca oferta INTREAGA sa fie refuzata, cu un
     * mesaj despre GPSR pe care omul l-ar fi citit ca „lipsesc datele", desi el le pusese.
     *
     * ⚠ LISTA GOALA, NU `undefined`: peticul se imbina, iar o cheie lipsa inseamna
     * „las-o cum e". Un comerciant care sterge datele trebuie sa le poata sterge.
     */
    ...(setari.gpsr !== undefined ? { gpsr: gpsrDinCampuri(setari.gpsr) } : {}),
    ...(setari.sync_continut != null ? { sync_continut: setari.sync_continut } : {}),
    /* ⚠ SE POTRIVESTE PE VALORILE LOR, nu se scrie numarul cerut. Enumul lor e
       2, 3, 5, 7, 14, 30, 60, 90, 120: un 10 pus de om ar fi fost refuzat de eMAG cu
       un mesaj despre camp, iar comerciantul ar fi cautat greseala in alta parte.
       `alegeSupplyLeadTime` rotunjeste IN SUS — promite mai incet, nu mai repede. */
    ...(setari.supply_lead_time !== undefined
      ? { supply_lead_time: alegeSupplyLeadTime(setari.supply_lead_time) ?? null }
      : {}),
    /* ⚠ Se scrie numai valoarea RECUNOSCUTA. Un sir venit de oriunde altundeva ar
       fi ajuns in config si l-ar fi facut pe `sursaAdevarului` sa cada pe implicit —
       adica setarea ar fi aratat una si ar fi facut alta. */
    ...(setari.deriva_pret === "edinio" || setari.deriva_pret === "emag"
      ? { deriva_pret: setari.deriva_pret } : {}),
    ...(setari.deriva_stoc === "edinio" || setari.deriva_stoc === "emag"
      ? { deriva_stoc: setari.deriva_stoc } : {}),
    /* ⚠ Numai un `boolean` adevarat. Un sir ajuns aici ar fi fost citit de `politicaSincronizare`
       drept „pornit” (`!== false`), iar ecranul ar fi aratat oprit ce expeditorul trimite. */
    ...(typeof setari.sincronizeaza_stocul === "boolean" ? { sincronizeaza_stocul: setari.sincronizeaza_stocul } : {}),
    ...(typeof setari.sincronizeaza_pretul === "boolean" ? { sincronizeaza_pretul: setari.sincronizeaza_pretul } : {}),
  };

  /*
   * ═══ SETARILE CARE INTRA IN INCARCATURA SE SI TRIMIT (25.08.2026) ═══
   *
   * Pana azi functia se termina la `revalidatePath`. Dar valorile astea nu sunt decor:
   * pleaca spre eMAG in chiar incarcaturile ofertelor. Salvate si netrimise, ecranul
   * spunea „Salvat." iar la ei ramanea vechiul.
   *
   * ⚠ CE COSTA, PE CAMP — si nu e ce banuia auditul:
   *
   *   `green_tax`, `supply_lead_time`   pleaca NUMAI pe ruta grea, nu sunt in amprenta de
   *   si GPSR                           continut si nu sunt in deriva. Deci nu ajung
   *                                     NICIODATA singure la ofertele deja publicate. O
   *                                     taxa verde pusa dupa publicare o plateste
   *                                     comerciantul din marja, tacut, si se vede abia la
   *                                     contabilitate. ASTA e paguba adevarata.
   *
   *   `vat_id`, `handling_time`         raman vechi pana la urmatoarea miscare de pret.
   *
   *   `stoc_rezervat`                   se repara singur prin deriva — chiar exemplul din
   *                                     audit e singurul care n-avea nevoie de reparatie.
   *
   * ⚠ SE ALEGE OPERATIA CEA MAI USOARA CARE DUCE CAMPUL. Regula casei (§1.3): o schimbare
   * de pret n-are voie sa atinga `product_offer/save`. Ruta grea o cer numai campurile care
   * chiar pleaca pe ea: `green_tax`, `supply_lead_time` si GPSR; restul merg pe rutele
   * usoare.
   *
   * ⚠ `dupaRaspuns`, nu `void`: pe serverless instanta poate fi inghetata cand raspunsul se
   * inchide. Si nu tine salvarea pe loc — comerciantul primeste „Salvat." imediat.
   */
  /* ⚠ `veche` e configul citit la INTRAREA in functie, inainte de petic. Aia e singura
     forma din care se poate afla ce s-a schimbat de fapt. */
  const vechi = (veche ?? {}) as unknown as Record<string, unknown>;
  const sASchimbat = (cheie: string) =>
    Object.prototype.hasOwnProperty.call(petic, cheie)
    && (petic as Record<string, unknown>)[cheie] !== vechi[cheie];

  /*
   * ⚠ GPSR E UN OBIECT, deci `!==` ar fi fost mereu adevarat: peticul poarta o valoare
   * NOUA de fiecare data, chiar cand omul n-a schimbat nimic si a apasat doar Salveaza.
   * Atunci catalogul intreg s-ar fi pus in coada la fiecare apasare — mii de cereri grele
   * pentru zero schimbari.
   *
   * Se compara pe forma scrisa, cu cheile in ordine fixa: singurul fel de a intreba
   * „chiar s-a schimbat ceva" pentru un obiect.
   */
  const gpsrSAChimbat = (() => {
    if (!Object.prototype.hasOwnProperty.call(petic, "gpsr")) return false;
    const stabil = (o: unknown): string => {
      const g = (o ?? {}) as { safety_information?: unknown; manufacturer?: unknown; eu_representative?: unknown };
      return JSON.stringify([g.safety_information ?? "", g.manufacturer ?? [], g.eu_representative ?? []]);
    };
    return stabil((petic as Record<string, unknown>).gpsr) !== stabil(vechi.gpsr);
  })();

  /*
   * ⚠ GPSR CERE RUTA GREA, SI LIPSEA DE AICI (indreptat 25.08.2026).
   *
   * `safety_information`, `manufacturer` si `eu_representative` pleaca NUMAI pe
   * `product_offer/save`. Nu sunt in amprenta de continut si nu sunt in deriva — deci fara
   * randul asta nu ajungeau NICIODATA singure la ofertele deja publicate.
   *
   * ⚠ Si ecranul promitea altceva: dupa Salvare scria „Datele pleacă la ofertele tale în
   * câteva minute". Adica un text care spunea ce codul nu facea — scris de mine, in aceeasi
   * zi in care reparam chiar boala asta in alte trei locuri.
   *
   * ⚠ CE COSTA: un produs respins de ei tocmai fiindca ii lipsea GPSR-ul ramanea respins
   * dupa ce comerciantul completa datele. El le vedea salvate, ei nu le primeau.
   */
  /*
   * ═══ ⚠ CE SE PORNESTE ACUM PLEACA SINGUR LA OFERTE (12.11.2026) ═══
   *
   * Aceeasi lectie ca la Trendyol pe 04.11: salvata doar in configurare, o pornire ar fi ajuns la
   * o oferta abia la urmatoarea ei vanzare sau modificare. Deci, cand stocul sau pretul INCEP sa
   * plece (comutatorul lor, sau cel mare, aprins acum), toate ofertele care se sincronizeaza le
   * primesc prin coada, cu ritmul ei.
   *
   * ⚠ SE COMPARA POLITICA, NU BIFELE. „Nescris” si „pornit” inseamna acelasi lucru (vezi
   * `politicaSincronizare`): prima scriere a unui „pornit” peste nimic nu schimba nimic si n-are
   * voie sa puna tot catalogul in coada. Iar o OPRIRE nu cere nimic: ce nu mai pleaca nu se trimite.
   */
  const polVeche = politicaSincronizare(veche);
  const polNoua = politicaSincronizare({ ...veche, ...petic });
  const pornitInainte = veche.auto_sync !== false;
  const pornitAcum = (petic.auto_sync ?? veche.auto_sync) !== false;
  const aprinsAcum = pornitAcum && !pornitInainte;
  const pornestePretul = pornitAcum && polNoua.pret && (!polVeche.pret || aprinsAcum);
  const pornesteStocul = pornitAcum && polNoua.stoc && (!polVeche.stoc || aprinsAcum);

  const cereRutaGrea = sASchimbat("green_tax") || sASchimbat("supply_lead_time") || gpsrSAChimbat;
  /* ⚠ `pret` duce pe ruta usoara si stocul, cand stocul pleaca: o singura trecere pentru amandoua. */
  const cerePret = sASchimbat("vat_id") || sASchimbat("handling_time") || pornestePretul;
  const cereStoc = sASchimbat("stoc_rezervat") || sASchimbat("warehouse_id") || pornesteStocul;

  /*
   * ═══ SI INTENTIA SE SCRIE ODATA CU DATELE, NU DUPA ELE (25.08.2026) ═══
   *
   * Pana acum clasificarea de mai sus se facea DUPA salvare, iar punerea in coada traia
   * numai in `dupaRaspuns`. Daca instanta murea intre cele doua, intentia comerciantului se
   * pierdea FARA URMA — si nu era o pierdere pe care s-o repare altcineva mai tarziu:
   *
   *   ⚠ Plasa de schimbari neplecate compara AMPRENTA DE CONTINUT a produsului. O setare de
   *   magazin nu schimba nicio amprenta, deci plasa nu vede nimic. Si asa TREBUIE sa fie —
   *   ea repara ce s-a stricat, nu porneste ce n-a fost cerut. Deci nimic nu recupera asta.
   *
   * Acum intentia calatoreste in CHIAR peticul care duce datele. `patchEmagConfig` merge
   * printr-o singura instructiune Postgres, deci `propagare_ceruta_la` devine durabil in
   * aceeasi clipa cu `green_tax`-ul care l-a cerut: ori s-au scris amandoua, ori niciunul.
   * Cronul ridica ce ramane neterminat, chemand aceeasi functie.
   *
   * ⚠ CE NU ACOPERA, si merita spus: `enqueueEmag…Many` isi inghite erorile inauntru
   * (`inghiteDarScrie`), deci o punere in coada picata tot se stampileaza ca dusa. Nu se
   * REPARA singura — dar se SPUNE: `propagaSetarile` scrie un rand care numeste a cui
   * intentie era, nu doar ca a picat o coada. Si numai ruta grea ramane chiar descoperita;
   * pretul si stocul le repara deriva.
   *
   * Ce se repara aici e moartea instantei si citirea catalogului picata —
   * `fetchAllRowsStrict` chiar arunca, deci atunci marcajul ramane nepus si cronul reia.
   */
  const opPropagare: OpPropagare | null =
    cereRutaGrea ? "oferta" : cerePret ? "pret" : cereStoc ? "stoc" : null;
  const cerutaLa = new Date().toISOString();
  const intentie = opPropagare ? peticDeIntentie(veche, opPropagare, cerutaLa) : {};

  const ok = await patchEmagConfig(createAdminClient(), businessId, { ...petic, ...intentie });
  if (!ok) return { error: "Nu am putut salva setările. Încearcă din nou." };

  if (opPropagare) {
    /*
     * ⚠ `dupaRaspuns`, nu `void`: pe serverless instanta poate fi inghetata cand raspunsul
     * se inchide. Si nu tine salvarea pe loc — comerciantul primeste „Salvat." imediat.
     *
     * ⚠ SE FOLOSESTE OPERATIA ESCALADATA (`intentie.propagare_op`), nu cea ceruta acum. Daca
     * o cerere GREA astepta inca, o salvare usoara venita peste ea n-are voie s-o stinga cu
     * o trecere usoara: taxa verde n-ar mai pleca niciodata.
     */
    dupaRaspuns(async () => {
      const admin = createAdminClient();
      const rez = await propagaSetarile(admin, businessId, intentie.propagare_op ?? opPropagare);
      /* ⚠ Daca punerea in coada a picat, intentia NU se stinge: cronul reia. Vezi pasul 5b. */
      if (!rez.sigur) return;
      /* ⚠ Se stinge NUMAI intentia servita, prin compare-and-set in Postgres: o cerere
         venita intre timp trebuie sa ramana nestinsa, altfel a doua schimbare a
         comerciantului n-ar mai pleca niciodata. */
      await stingePropagarea(admin, businessId, cerutaLa);
    }, "setariEmagPropagate", businessId);
  }

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/**
 * Timpul de pregatire, ales dintre valorile INGADUITE de eMAG.
 *
 * ⚠ Rotunjeste IN SUS. Un magazin care expediaza in trei zile si primeste „2”
 * fiindca 2 e mai aproape decat 5 promite clientului mai repede decat poate, iar
 * la eMAG intarzierea se numara si scade nota vanzatorului.
 */
export async function potrivesteTimpPregatire(
  businessId: string,
  zileDorite: number,
): Promise<{ valoare: number | null } | { error: string }> {
  const c = await contextPentruCitire(citire("integrari.administreaza"), businessId);
  if ("error" in c) return c;
  const valori = await aduTimpiPregatire(c.auth);
  if ("error" in valori) return valori;
  return { valoare: alegeTimpPregatire(valori, zileDorite) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   IMPORTUL DIN eMAG (etapa 2)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Aduce ofertele din contul eMAG al comerciantului.
 *
 * Ce leaga, leaga; ce nu e sigur, raporteaza si lasa in seama omului. Hotararile
 * sunt in `emag/import.ts`, efectele in `emag/import-run.ts`; aici e doar dovada
 * proprietatii si traducerea erorilor.
 *
 * ⚠ `creeazaProduse` e IMPLICIT `false`, si dinadins. Citirea si legarea nu ating
 * magazinul; crearea de produse noi din ofertele fara corespondent il schimba. Sunt
 * doua hotarari, si numai a doua e a comerciantului — de aceea nu se ia in numele lui.
 * Vezi `OptiuniImportEmag`.
 *
 * ⚠ NU SE INGHITE NIMIC. Un import cazut se scrie in jurnal SI se intoarce omului,
 * cu mesajul lui. La feedul de stocuri, o cadere tacuta a insemnat sase zile in
 * care comerciantul credea ca merge.
 */
export async function importaDinEmag(
  businessId: string,
  creeazaProduse = false,
): Promise<RezultatImportEmag | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  if (!emagGloballyEnabled()) return { error: "Integrarea eMAG este oprită temporar." };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  try {
    const rezultat = await ruleazaImportEmag(businessId, g.userId, { creeazaProduse });
    revalidatePath(FEATURE_PATH);
    return rezultat;
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Importul din eMAG nu a putut fi dus la capăt.";
    void logError({
      action: "emag.import",
      message: mesaj,
      /*
       * ⚠ SI STIVA, NU DOAR MESAJUL. Pe 24.08.2026, importul a picat cu „invalid input
       * syntax for type integer: «true»" si atat: niciun fisier, nicio linie, niciun
       * pas. Mesajul singur spune CE, nu UNDE — iar aici „unde” erau opt locuri
       * deopotriva de plauzibile, fiindca importul citeste si scrie in patru tabele.
       *
       * ⚠ Se taie la 2000 de caractere: o stiva intreaga in `error_logs` umple ecranul
       * de erori si il face nefolositor tocmai in ziua in care e nevoie de el.
       */
      details: {
        businessId,
        creeazaProduse,
        stiva: e instanceof Error ? (e.stack ?? "").slice(0, 2000) : String(e).slice(0, 2000),
      },
      severity: "error",
    });
    return { error: mesaj };
  }
}

/**
 * Leaga ofertele ramase fara produs, dupa ce conducta de import si-a terminat treaba.
 *
 * ⚠ EXISTA CA BUTON FIINDCA PASUL POATE RAMANE NEFACUT FARA VINA NIMANUI. Conducta
 * de import lucreaza pe bucati; cand catalogul e mare, ea e dusa la capat de bucla
 * din ecran sau de cronul de rezerva, si atunci rularea care a pornit importul s-a
 * incheiat demult. Ofertele stau scrise, doar nelegate.
 *
 * Pasul e re-derivabil (afla produsul din `products.external_id`), deci apasat de
 * doua ori nu strica nimic.
 */
export async function leagaOferteImportateEmag(
  businessId: string,
): Promise<{ legate: number } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  try {
    const legate = await leagaOferteleNoi(createAdminClient(), businessId);
    if (legate > 0) revalidatePath(FEATURE_PATH);
    return { legate };
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Legarea ofertelor nu a reușit.";
    void logError({ action: "emag.import.leaga", message: mesaj, details: { businessId }, severity: "error" });
    return { error: mesaj };
  }
}

/**
 * O bucata din crearea produselor venite de la eMAG.
 *
 * ═══ ⚠ DE CE NU SE FOLOSESTE `processImportChunk` DIN `import.actions` ═══
 *
 * Fiindca acela GHICESTE magazinul: `getOwnedBusinessId` ia primul magazin al
 * utilizatorului, dupa `created_at`. Azi merge — verificat in productie, niciun
 * utilizator nu are mai mult de un magazin — dar e o capcana care asteapta.
 *
 * In ziua in care Edinio da voie la doua magazine, importul eMAG al celui de-al
 * doilea ar fi cazut cu „Import negasit”: jobul e al magazinului B, iar verificarea
 * il compara cu A. Iar mesajul n-ar fi pomenit nimic despre magazine, deci nimeni
 * n-ar fi legat eroarea de cauza.
 *
 * Aici magazinul se PRIMESTE si se dovedeste, ca peste tot in fisierul asta.
 */
export async function continuaImportEmag(
  businessId: string,
  importId: string,
): Promise<{ facute: number; total: number; gata: boolean } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();
  const { data: job } = await admin
    .from("product_imports").select("business_id, source").eq("id", importId).maybeSingle();
  if (!job || job.business_id !== businessId) return { error: "Import negăsit" };
  /* ⚠ Si sursa se verifica: actiunea asta n-are ce cauta pe un import din CSV. */
  if (job.source !== SURSA_EMAG) return { error: "Import negăsit" };

  try {
    const r = await processImport(admin, importId);
    if (r.done) revalidatePath("/dashboard/products");
    return {
      facute: r.totals.created + r.totals.skipped + r.totals.failed,
      total: r.totals.total,
      gata: r.done,
    };
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Crearea produselor s-a oprit.";
    void logError({ action: "emag.import.bucata", message: mesaj, details: { businessId, importId }, severity: "error" });
    return { error: mesaj };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   PUBLICARE SI TRIMITERE LA CERERE (etapa 3)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Trimite un produs pe eMAG ACUM, fara sa astepte trecerea cronului.
 *
 * ═══ ⚠ DE CE NU MERGE PRIN COADA ═══
 *
 * Fiindca omul se uita la ecran. Pus in coada, ar fi vazut „se trimite” si ar fi
 * asteptat pana la un minut fara nicio veste — iar daca eMAG refuza, motivul ar fi
 * aparut abia dupa aceea, intr-un alt ecran. Aici raspunsul lor vine inapoi in
 * aceeasi apasare, cu tot cu motiv.
 *
 * ⚠ `fortat: true`. Apasarea explicita trece si peste ofertele preluate: „nu trimite
 * singur" nu inseamna „nu trimite niciodata”. Vezi `rutaDeTrimitere`.
 */
export async function trimiteAcumPeEmag(
  businessId: string,
  productId: string,
  op: "oferta" | "pret" | "stoc" | "masuratori" = "oferta",
): Promise<{ verdict: string; mesaj: string } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  if (!emagGloballyEnabled()) return { error: "Integrarea eMAG este oprită temporar." };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  /* ⚠ Se verifica INAINTE de a chema eMAG. Un produs fara cotă de TVA aleasa ar fi
     primit de la ei un refuz despre `vat_id` pe care comerciantul nu-l poate lega de
     niciun ecran de-al lui. */
  const lipsa = ceLipsestePentruPublicare(ctx.config);
  if (lipsa) return { error: lipsa };

  try {
    const r = await trimiteElement(admin, ctx, productId, op, true);
    revalidatePath(FEATURE_PATH);
    return { verdict: r.verdict, mesaj: r.mesaj };
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Trimiterea către eMAG nu a reușit.";
    void logError({
      action: "emag.trimite",
      message: mesaj,
      details: { businessId, productId, op },
      severity: "error",
    });
    return { error: mesaj };
  }
}

/**
 * Opreste o ofertă de la vânzare pe eMAG.
 *
 * ⚠ eMAG NU ARE STERGERE DE OFERTA. Se trimite `status: 0`, si oferta ramane acolo,
 * nevandabila. Butonul trebuie sa spuna asta: „Retrage”, nu „Șterge” — altfel
 * comerciantul apasa asteptand sa dispara si se sperie cand o vede tot in contul lui.
 */
export async function retrageDePeEmag(
  businessId: string,
  productId: string,
): Promise<{ verdict: string; mesaj: string } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  try {
    const r = await trimiteElement(admin, ctx, productId, "retragere", true);
    revalidatePath(FEATURE_PATH);
    return { verdict: r.verdict, mesaj: r.mesaj };
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Retragerea nu a reușit.";
    void logError({ action: "emag.retrage", message: mesaj, details: { businessId, productId }, severity: "error" });
    return { error: mesaj };
  }
}

/**
 * Porneste sau opreste sincronizarea automată a unei oferte preluate.
 *
 * ⚠ E hotararea comerciantului, si numai a lui. Importul stinge `auto_sync` pentru
 * tot ce aduce, tocmai ca sa nu-i rescriem preturile puse in panoul eMAG. Cand vrea
 * invers — sa conduca din Edinio — o aprinde de aici, si de atunci coada o ia.
 */
export async function comutaSincronizareaOfertei(
  businessId: string,
  productId: string,
  pornit: boolean,
): Promise<{ success: true } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const { error } = await createAdminClient().from("emag_offers")
    .update({ auto_sync: pornit, updated_at: new Date().toISOString() })
    .eq("business_id", businessId).eq("product_id", productId);
  if (error) return { error: error.message };

  /*
   * ═══ ⚠ APRINSUL STEAGULUI NU ERA O SINCRONIZARE (25.08.2026) ═══
   *
   * Pana azi aici se termina: UPDATE si `revalidatePath`. Butonul promite „de acum
   * conduce Edinio", dar nimic nu pleca — oferta intra in coada abia la urmatoarea
   * ATINGERE a produsului. Iar plasa de siguranta n-o prinde: ea cere
   * `last_synced_at is not null`, si o oferta preluata are exact acolo gol.
   *
   * Deci daca pretul din Edinio era altul decat cel din panoul eMAG in clipa apasarii —
   * adica motivul pentru care se apasa — ramanea altul pe termen nelimitat.
   */
  if (pornit) await enqueueEmagSyncMany(businessId, [productId]);

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/**
 * Pornește sincronizarea automată pentru TOATE ofertele preluate deodată.
 *
 * ═══ ⚠ DE CE E NEVOIE DE „TOATE” ═══
 *
 * `comutaSincronizareaOfertei` merge oferta cu oferta, și e potrivită când comerciantul
 * alege câteva. Dar măsurat pe contul real: **3.714 din 3.754** de oferte au `auto_sync`
 * stins. Una câte una înseamnă trei mii șapte sute de apăsări — adică, practic, nu se
 * face niciodată, și catalogul rămâne cu prețul de pe eMAG deslipit de cel din magazin.
 *
 * ⚠ Și NU se pornește singur, la import. Importul le stinge dinadins: un produs listat
 * de el în panoul eMAG are prețul pus de el acolo, iar noi nu-l suprascriem fără să
 * ceară. Butonul ăsta e cererea. Hotărârea rămâne a lui, doar că acum încape într-o
 * apăsare.
 *
 * ⚠ ȘI INTRĂ ÎN COADĂ ACUM, NU „la următoarea atingere”. Nota de aici spunea că a le
 * pune pe toate ar arde limita de 3 cereri/s — și era un motiv greșit: în coadă a le
 * PUNE nu înseamnă a le TRIMITE, tocmai coada și ritmul împărțit sunt cele care
 * măsoară plecările. Măsurat: `revendica_din_coada` ia 30 pe trecere, deci trei mii de
 * oferte se scurg în vreo două ore, câte 3 pe secundă în cel mai rău caz.
 *
 * ⚠ Iar temerea că ar întârzia o vânzare nu ține nici ea: coada e sortată
 * `order by prioritate, created_at`, iar `stoc` are prioritatea 1 față de 5 a lui
 * `oferta`. O mișcare de stoc de după o vânzare trece PESTE tot ce s-a pus aici.
 *
 * Fără asta, butonul aprindea un steag și nu făcea nimic — iar prețul din Edinio rămânea
 * deslipit de cel din panoul lor exact în cazul pentru care se apasă.
 */
export async function pornesteSincronizareaTuturor(
  businessId: string,
): Promise<{ success: true; cate: number } | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();

  /* ⚠ Id-urile se citesc INAINTE de UPDATE: dupa el nu mai exista niciun semn dupa care
     sa deosebesti ofertele tocmai aprinse de cele care erau deja pornite, iar `count` da
     un numar, nu o lista.
     ⚠ `fetchAllRowsStrict`: PostgREST taie la 1000 FARA sa spuna, iar aici masuratoarea
     reala e de 3.714 oferte. Citite normal, doua mii sapte sute n-ar fi intrat in coada
     si nimeni n-ar fi aflat — chiar tiparul incidentului din §12.2. */
  const stinse = await fetchAllRowsStrict<{ product_id: string | null }>(
    "emag.porneste-toate", (from, to) =>
      admin.from("emag_offers").select("product_id")
        .eq("business_id", businessId).eq("auto_sync", false)
        .order("id", { ascending: true }).range(from, to),
  );

  const { count, error } = await admin.from("emag_offers")
    .update({ auto_sync: true, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("business_id", businessId).eq("auto_sync", false);
  if (error) return { error: error.message };

  /* ⚠ Un produs poate avea mai multe oferte (o variantă = o ofertă la ei), iar coada e
     pe PRODUS. Fara `Set`, un produs cu 40 de combinatii intra de 40 de ori. */
  const produse = [...new Set(stinse.map((r) => r.product_id).filter((x): x is string => !!x))];
  await enqueueEmagSyncMany(businessId, produse);

  revalidatePath(FEATURE_PATH);
  return { success: true, cate: count ?? 0 };
}

/* ═══════════════════════════════════════════════════════════════════════════
   AWB SI RETURURI (etapa 5)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Emite AWB-ul de livrare pentru o comandă eMAG.
 *
 * ⚠ Datele destinatarului se iau din comanda SALVATA LA NOI, nu din formular. Un
 * formular ar fi lasat loc ca cineva sa trimita coletul altundeva decat a cerut
 * clientul — iar la eMAG adresa e a lor, nu a noastra, si nu se negociaza.
 */
export async function emiteAwbEmag(
  businessId: string,
  orderId: string,
  optiuni?: {
    colete?: { weight: number; length: number; width: number; height: number }[];
    /** Câte cutii pleacă. ⚠ Alt lucru decât câte dimensiuni știm. Vezi `numarDeColete`. */
    nrColete?: number;
    observatii?: string;
  },
): Promise<{ numar: string | null; deja: boolean } | { error: string }> {
  const g = await guard("comenzi.awb", businessId);
  if ("error" in g) return { error: g.error };

  /*
   * ⚠ SI POARTA AWB-ULUI, ca la ceilalti emitatori.
   *
   * Aici pleaca un AWB ADEVARAT, cu coletul ridicat de curierul lor, dar pana acum
   * butonul asta nu trecea prin nicio poarta comuna. Pe o comanda care avea deja AWB
   * la un curier propriu se putea apasa mai departe: doua etichete pe acelasi pachet,
   * doua transporturi platite, si rambursul cerut de doua ori la usa. Tot ea acopera
   * si comanda anulata sau restituita, si contul cu abonamentul expirat, care pana
   * acum se opreau doar din redirectionarea de PAGINA, adica deloc pentru o actiune
   * de server chemata dintr-o fila ramasa deschisa.
   *
   * ⚠ FARA CURIER, dinadins. eMAG nu are coloana pe `orders`: AWB-ul lui sta in
   * `emag_awb`, iar pe comanda scrie doar `tracking_number`, camp comun tuturor
   * curierilor, deci nefolosibil ca identitate. Neavand cheie in `COLOANA_AWB`, nu se
   * poate prezenta cu una, si nici nu are nevoie: fara curier, poarta refuza pe AWB-ul
   * ORICARUI curier propriu, ceea ce e exact regula care lipsea. Vezi nota de la
   * `poartaAwbPropriu` si `FARA_CURIER` din `poarta-awb.test.ts`.
   */
  const refuzAwb = await poartaAwbPropriu(businessId, orderId);
  if (refuzAwb) return { error: refuzAwb };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  const { data: rand, error: eRand } = await admin.from("emag_orders")
    .select("emag_order_id, raw").eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  /* ⚠ „N-AM PUTUT INTREBA" NU E „NU EXISTA" (25.08.2026). PostgREST intoarce
     `{ data: null, error }` la un refuz, deci fara `error` o cadere a bazei iesea pe
     acelasi drum ca lipsa randului — si omul primea un motiv fals. Nu se emite nimic
     gresit in niciunul dintre cazuri (garzile de mai jos tin), dar un motiv neadevarat
     il trimite sa caute unde nu e. Vezi `mesajul numeste butonul adevarat`. */
  if (eRand) return { error: "Baza de date nu a răspuns. Încearcă din nou peste puțin." };
  const r = rand as { emag_order_id: number; raw: unknown } | null;
  if (!r) return { error: "Comanda nu are corespondent eMAG." };

  const brut = (r.raw ?? {}) as {
    customer?: Record<string, unknown>;
    cashed_cod?: number;
    enforced_vendor_courier_accounts?: number[] | null;
    details?: { locker_id?: string };
  };

  /* ⚠ Lista impusa de comanda bate preferinta din setari: eMAG refuza orice cont din
     afara ei, iar o lista GOALA inseamna ca AWB-ul de marketplace nu se poate emite. */
  const alegere = alegereaCurierului(brut.enforced_vendor_courier_accounts ?? null);
  if (alegere.fel === "imposibil") {
    return { error: "eMAG nu permite emiterea unui AWB de marketplace pentru această comandă." };
  }

  const conturi = await citesteConturiCurier(ctx.auth);
  if (isEmagError(conturi)) return { error: conturi.error };

  const cont = contPotrivit(
    (Array.isArray(conturi.data) ? conturi.data : []) as EmagContCurier[],
    1, alegere, ctx.config.courier_account_id ?? null,
  );
  if (cont == null) return { error: "Niciun cont de curier eMAG potrivit pentru livrare. Verifică-le în contul tău eMAG." };

  /*
   * ═══ ⚠ RAMBURSUL SE IA DIN COMANDA NOASTRĂ, NU DIN `cashed_cod` ═══
   *
   * `cashed_cod` e, în schema lor, „The cashed amount from Cash on Delivery payment” —
   * adică suma DEJA încasată. Iar `payment_status` e descris ca „For COD, stays 0 until
   * the cashed amount is received by eMAG".
   *
   * Deci la momentul emiterii AWB-ului — înainte de livrare — `cashed_cod` e ZERO.
   * Iar `AWBSave.cod` e cât trebuie să ÎNCASEZE curierul.
   *
   * Rezultatul formei dinainte: o comandă cu plata la livrare de 249,99 lei pleca cu
   * `cod: 0`. Curierul livrează marfa și nu cere nimic, iar comerciantul nu mai are
   * nicio cale de încasare. Nimic nu dă eroare — zero e o valoare validă, și e chiar
   * cea corectă pentru comenzile plătite cu cardul.
   *
   * ⚠ `rambursDeIncasat` e regula casei, scrisă după comanda #0033 de la
   * Suporti-Numar.ro: 105,50 lei plecați pe 15.07.2026 fără nicio cale de încasare.
   * Întrebarea corectă nu e „ce metodă de plată a ales clientul”, ci „au intrat banii”.
   * Calea eMAG era singura care n-o folosea.
   */
  const { data: comandaLocala, error: eComanda } = await admin.from("orders")
    .select("payment_status, total, order_source").eq("id", orderId).eq("business_id", businessId).maybeSingle();
  if (eComanda) return { error: `Comanda nu s-a putut citi: ${eComanda.message}` };

  /*
   * ⚠ STAREA PLATII SE IA DE LA EI, TOTALUL DE LA NOI (25.08.2026).
   *
   * `orders.payment_status` e editabil din selectorul generic al Edinio, iar pe o comanda
   * eMAG banii nu-i incaseaza magazinul, ii incaseaza ei. Un „Platit" pus de mana facea ca
   * AWB-ul sa plece cu `cod: 0` pe o comanda cu ramburs — si spre deosebire de toti
   * ceilalti curieri, aici suma nu se poate indrepta din formular, e text.
   * Vezi `stareaPlatiiPentruRamburs` pentru toata socoteala.
   *
   * Totalul ramane al nostru: e derivat tot din comanda lor, si e cel pe care il stie si
   * factura.
   */
  const ramburs = rambursDeIncasat({
    /* ⚠ La eMAG rambursul il incaseaza curierul COMERCIANTULUI, deci comenzile lor nu poarta
       marcajul `incaseaza_marketplace`. Originea se citeste oricum, ca regula despre „cine ia
       banii" sa vina din acelasi loc pentru toate comenzile, nu sa fie presupusa aici. */
    order_source: (comandaLocala as { order_source?: unknown } | null)?.order_source ?? null,
    payment_status: stareaPlatiiPentruRamburs(
      brut as { payment_status?: unknown },
      comandaLocala as { payment_status?: string | null } | null,
    ),
    total: (comandaLocala as { total?: unknown } | null)?.total,
  });

  const cl = (brut.customer ?? {}) as Record<string, string | undefined>;

  /*
   * ⚠ `locality_id` E OBLIGATORIU la ei, si lipsea cu totul din incarcatura. Iar
   * `zipcode` pleca gol, ceea ce strica cererea de unul singur. Vezi `participantAwb`:
   * amandoua motive de refuz pe aceeasi apasare, pe un buton neincercat niciodata pe
   * date adevarate.
   */
  const destinatar = participantAwb({
    name: cl.name,
    contact: cl.shipping_contact ?? cl.name,
    phone1: cl.shipping_phone ?? cl.phone_1,
    street: cl.shipping_street,
    localityId: cl.shipping_locality_id,
    zipcode: cl.shipping_postal_code,
  });
  if (destinatar.fel === "lipseste") return { error: destinatar.mesaj };

  const rez = await emiteAwb(admin, ctx, {
    orderId,
    emagOrderId: r.emag_order_id,
    fel: 1,
    awb: {
      sender: { address_id: ctx.config.pickup_address_id },
      receiver: destinatar.participant,
      locker_id: brut.details?.locker_id,
      is_oversize: 0,
      envelope_number: 0,
      /* ⚠ Din ce a DECLARAT omul, nu din câte dimensiuni știm. Vezi `numarDeColete`:
         cu dimensiunile lăsate goale, trei cutii plecau cu o singură etichetă. */
      parcel_number: numarDeColete(optiuni?.nrColete, optiuni?.colete),
      /* ⚠ Vezi nota de deasupra: `cashed_cod` e cat s-a INCASAT deja (zero inainte de
         livrare), nu cat trebuie incasat. Se ia din comanda noastra. */
      cod: ramburs,
      courier_account_id: cont,
      observation: optiuni?.observatii,
      packages: optiuni?.colete,
    },
  });

  if (rez.fel === "esec") return { error: rez.mesaj };

  if (rez.numar) {
    await admin.from("orders").update({ tracking_number: rez.numar }).eq("id", orderId).eq("business_id", businessId);
  }
  revalidatePath("/dashboard/orders");
  return { numar: rez.numar, deja: rez.fel === "deja" };
}

/**
 * Trece un retur eMAG într-o altă stare.
 *
 * ⚠ Verificarea trecerii se face ÎNAINTE de a chema eMAG. Nu doar ca sa nu cheltuim
 * o cerere din cele 3 pe secunda, ci ca mesajul de refuz sa fie al nostru, in romana,
 * si sa spuna ce se poate face in schimb — al lor vorbeste despre un status invalid.
 */
export async function schimbaReturEmag(
  businessId: string,
  emagRmaId: number,
  inStare: number,
): Promise<{ success: true } | { error: string }> {
  const g = await guard("retururi.gestioneaza", businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  const r = await schimbaStareaReturului(admin, ctx, emagRmaId, inStare);
  if (r.fel === "esec") return { error: r.mesaj };

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/**
 * Ce preț cere eMAG pentru insigna Smart Deals.
 *
 * ⚠ NU SCHIMBĂ NIMIC. Întoarce numărul, ca să-l vadă comerciantul lângă marja lui.
 * O integrare care taie prețuri singură „ca să iasă mai bine” face exact răul pe
 * care nimeni nu-l cere.
 */
export async function pretSmartDealsEmag(
  businessId: string,
  emagId: number,
  pretDeAcumFaraTva: number,
): Promise<{ tinta: number | null; scadereProcente: number | null } | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  const r = await pretPentruSmartDeals(ctx, emagId, pretDeAcumFaraTva);
  if ("error" in r) return { error: r.error };
  return r;
}

/* ═══════════════════════════════════════════════════════════════════════════
   MAPAREA CATEGORIILOR
   ═══════════════════════════════════════════════════════════════════════════ */

export interface DetaliiCategorieEmag {
  id: number;
  nume: string;
  eanObligatoriu: boolean;
  garantieObligatorie: boolean;
  /** Ce TREBUIE completat, altfel oferta e respinsă. */
  obligatorii: {
    id: number;
    nume: string;
    valori: string[];
    /** Categoria acceptă și valori care nu-s în listă? */
    valoriNoi: boolean;
  }[];
  /** Grupurile de variante. Fără unul ales, mărimile apar ca produse separate. */
  tipuriFamilie: { id: number; nume: string }[];
}

/**
 * Ce cere o categorie eMAG ca să primească o ofertă.
 *
 * ⚠ FĂRĂ APELUL ĂSTA NU SE POATE PUBLICA NIMIC. Numai aici afli care caracteristici
 * sunt obligatorii, ce valori acceptă fiecare, și ce tipuri de familie există.
 *
 * ⚠ Se cere O SINGURĂ categorie, nu toate. `category/read` are peste zece mii; aduse
 * toate ca să se afle una, ecranul ar fi așteptat minute întregi la 3 cereri pe
 * secundă — și ar fi mâncat ritmul de care are nevoie coada.
 */
/**
 * Cauta o categorie eMAG dupa nume, in raftul deja adus.
 *
 * ═══ ⚠ DE CE, cand exista deja sugestii automate ═══
 *
 * Masurat pe 24.08.2026: potrivirea automata a dat ZERO sugestii cu incredere mare din
 * cele 13 categorii ramase nemapate ale unui magazin de animale — „Castron” -> „Casti PC”,
 * „Aditivi furajeri” -> „Aditivi auto”, iar la „Sampoane” si „Litiera” nimic. Comerciantul
 * le-a ignorat pe drept si a ramas cu 346 de produse nepublicabile.
 *
 * Raspunsul bun ERA in raftul lor. Doar ca trebuia CAUTAT, nu ghicit: omul stie ce vinde,
 * scrie „pisici” si alege.
 *
 * ⚠ Cauta in raftul MEMORAT, chiar si in unul mai vechi de o saptamana: altfel fiecare
 * tasta apasata ar arde din cele 3 cereri pe secunda ale magazinului.
 *
 * ═══ ⚠ FARA RAFT, IL ADUCE EA, NU-L MAI TRIMITE PE OM LA „SUGEREAZĂ” (28.10.2026) ═══
 *
 * Inainte raspundea „Apasă întâi «Sugestii»”. Dupa o conectare noua (care uita raftul),
 * comerciantul de la MNY AROMA a apasat „Leagă”, a scris categoria si a fost trimis la
 * un buton care in ziua aceea a stat patru minute. Acum prima cautare il aduce, o
 * singura data; urmatoarele il citesc din memorie.
 */
export async function cautaCategorieEmag(
  businessId: string,
  termen: string,
): Promise<{ gasite: { id: number; label: string }[] } | { error: string }> {
  const c = await contextPentruCitire(VEDE_LISTARI, businessId);
  if ("error" in c) return c;

  const admin = createAdminClient();
  const amintire = await citesteAmintirea<EmagCategorie[]>(admin, {
    businessId, tara: c.config.tara, cont: c.config.username, fel: "categorii",
  });

  let raft = amintire?.date ?? null;
  if (!raft) {
    const adus = await raftulEmag(admin, businessId, c);
    if (!adus.date) return { error: adus.eroare ?? "Categoriile eMAG nu s-au putut citi. Încearcă din nou." };
    raft = adus.date;
  }

  return { gasite: cautaCategorie(termen, raft, 25) };
}

export async function detaliiCategorieEmag(
  businessId: string,
  categoryId: number,
): Promise<DetaliiCategorieEmag | { error: string }> {
  const c = await contextPentruCitire(VEDE_LISTARI, businessId);
  if ("error" in c) return c;

  const cat = await aduCategorie(c.auth, categoryId);
  if ("error" in cat) return cat;

  return {
    id: cat.id,
    nume: (cat.name ?? "").trim() || `Categoria ${cat.id}`,
    eanObligatoriu: cat.is_ean_mandatory === 1,
    garantieObligatorie: cat.is_warranty_mandatory === 1,
    obligatorii: caracteristiciObligatorii(cat).map((x) => ({
      id: x.id,
      nume: (x.name ?? "").trim() || `Caracteristica ${x.id}`,
      valori: (x.values ?? []).slice(0, 200),
      valoriNoi: x.allow_new_value === 1,
    })),
    tipuriFamilie: (cat.family_types ?? []).map((f) => ({
      id: f.id,
      nume: (f.name ?? "").trim() || `Tip ${f.id}`,
    })),
  };
}

/**
 * Leagă o categorie a magazinului de una eMAG.
 *
 * ⚠ CHEIA E UN NUME, NU UN ID. `products.category` e text la noi — două produse cu
 * aceeași denumire de categorie împart maparea. Scrisă cu un id, harta n-ar fi găsit
 * niciodată nimic, iar fiecare publicare ar fi eșuat cu „categoria nu e legată”.
 *
 * ⚠ Se verifică aici că nu lipsește nicio caracteristică obligatorie. Trimisă
 * incompletă, oferta pleacă, arde din cele 3 cereri pe secundă, și se întoarce cu o
 * eroare de documentație pe care comerciantul o vede abia peste ore, în listă.
 */
export async function salveazaMapareCategorieEmag(
  businessId: string,
  numeCategorie: string,
  mapare: { category_id: number; family_type_id?: number | null; characteristics?: { id: number; value: string }[] },
): Promise<{ success: true; dinFisa: string[] } | { error: string; lipsa?: string[] }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const nume = (numeCategorie ?? "").trim();
  if (!nume) return { error: "Categoria magazinului nu are nume." };

  const c = await contextPentruCitire(SCHIMBA_LISTARI, businessId);
  if ("error" in c) return c;

  const cat = await aduCategorie(c.auth, mapare.category_id);
  if ("error" in cat) return cat;

  /* ⚠ `is_allowed !== 1` nu înseamnă „ascunde din listă”, înseamnă „produsele
     trimise acolo se resping" — iar respingerea arată exact ca o caracteristică
     lipsă, deci s-ar fi căutat zile întregi în datele produsului. */
  if (cat.is_allowed !== 1) {
    return {
      error: `Nu ai acces de vânzare în categoria „${cat.name ?? mapare.category_id}”. ` +
        "Cere-l din panoul eMAG sau alege alta.",
    };
  }

  const trimise = mapare.characteristics ?? [];

  /*
   * ═══ ⚠ AICI NU SE MAI REFUZĂ, ȘI E O SCHIMBARE DE FOND (§19) ═══
   *
   * Înainte, maparea era respinsă până când comerciantul fixa o valoare pentru fiecare
   * caracteristică obligatorie. Ceea ce e absurd tocmai la cele care contează: nu toate
   * tricourile sunt „M”, iar `Mărime` e obligatorie.
   *
   * De acum, caracteristicile se iau întâi din fișa fiecărui produs
   * (`page_sections.specifications`), iar cele fixate aici umplu golurile. Deci o
   * caracteristică fără valoare fixată NU e o greșeală — e o caracteristică care vine
   * din produs.
   *
   * ⚠ Dar NU se trece nici sub tăcere: lista se întoarce, iar ecranul spune limpede că
   * produsele fără specificația aia vor fi oprite înainte de trimitere. Verificarea
   * care oprește s-a mutat unde îi e locul — pe produs, nu pe categorie.
   */
  const dinFisa = caracteristiciLipsa(cat, trimise)
    .map((x) => (x.name ?? "").trim() || `Caracteristica ${x.id}`);

  const veche = await loadConfig(businessId);
  /*
   * ⚠ PETIC, NU OBIECTUL INTREG. Vezi nota din salvarea setarilor: `...veche` scria
   * inapoi si marcajele pe care cronul apucase sa le schimbe intre citire si scriere.
   *
   * ⚠ `category_map` pleaca INTREAGA, si asa trebuie: imbinarea `||` din Postgres e la
   * nivelul intai, deci un petic `{category_map: {noua: x}}` ar inlocui harta, nu ar
   * adauga in ea. Se citeste harta veche, se pune intrarea noua peste, si se trimite
   * toata. Aceeasi socoteala e scrisa si in `marketplace/mapare-categorii.ts`.
   */
  const petic: Partial<EmagConfig> = {
    category_map: {
      ...(veche.category_map ?? {}),
      [nume]: {
        category_id: mapare.category_id,
        ...(mapare.family_type_id ? { family_type_id: mapare.family_type_id } : {}),
        ...(trimise.length ? { characteristics: trimise.filter((x) => (x.value ?? "").trim()) } : {}),
        /* ⚠ Puse deoparte ACUM, cat avem schema categoriei in mana. Vezi nota din
           `EmagIntrareCategorie`: fara ele, verificarea de dinainte de trimitere ar fi
           trebuit sa cheme eMAG pentru fiecare produs, ca sa afle ca nu trebuie sa
           trimita — adica exact cererea pe care verificarea o scuteste. */
        ean_obligatoriu: cat.is_ean_mandatory === 1,
        garantie_obligatorie: cat.is_warranty_mandatory === 1,
        /* ⚠ Schema caracteristicilor, cu `values[]` și `is_mandatory` cu tot (§19).
           Fără ea, potrivirea din fișa produsului n-are cu ce compara, iar o valoare
           în afara listei lor ar pleca și ar face oferta întreagă respinsă. */
        characteristics_categorie: cat.characteristics ?? [],
      },
    },
  };

  const ok = await patchEmagConfig(createAdminClient(), businessId, petic);
  if (!ok) return { error: "Nu am putut salva maparea. Încearcă din nou." };

  revalidatePath(FEATURE_PATH);
  return { success: true, dinFisa };
}

/**
 * Scoate o mapare.
 *
 * ⚠ NU retrage nimic de pe eMAG. Ofertele deja publicate rămân acolo; doar nu se mai
 * pot publica produse noi din categoria aceea. Butonul trebuie să spună asta —
 * altfel comerciantul apasă crezând că își curăță contul de la ei.
 */
export async function stergeMapareCategorieEmag(
  businessId: string,
  numeCategorie: string,
): Promise<{ success: true } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const veche = await loadConfig(businessId);
  const harta = { ...(veche.category_map ?? {}) };
  delete harta[(numeCategorie ?? "").trim()];

  /* ⚠ Tot petic, si tot cu harta INTREAGA: stergerea unei chei din ea se poate spune
     numai trimitand harta fara acea cheie. */
  const ok = await patchEmagConfig(createAdminClient(), businessId, { category_map: harta });
  if (!ok) return { error: "Nu am putut șterge maparea." };

  revalidatePath(FEATURE_PATH);
  return { success: true };
}

/**
 * Categoriile magazinului, cu maparea lor și cu câte produse au.
 *
 * ⚠ Numărul de produse contează pe ecran: o categorie cu 400 de produse nemapată e
 * o urgență, una cu unul singur e o notă de subsol. Fără el, comerciantul le-ar fi
 * văzut pe toate la fel și ar fi început cu cea greșită.
 */
export async function categoriileMagazinuluiEmag(
  businessId: string,
): Promise<{ categorii: { nume: string; produse: number; mapare: EmagIntrareCategorie | null }[] } | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  const admin = createAdminClient();

  /* ⚠ `fetchAllRowsStrict`: PostgREST taie la 1000 FĂRĂ să spună. Un magazin cu 1200
     de produse ar fi avut categorii întregi invizibile pe ecranul de mapare. */
  const produse = await fetchAllRowsStrict<{ category: string | null }>(
    "emag.categorii", (from, to) =>
      admin.from("products").select("category")
        .eq("business_id", businessId).order("created_at", { ascending: true }).range(from, to),
  );

  const numarate = new Map<string, number>();
  for (const p of produse) {
    const n = (p.category ?? "").trim();
    if (!n) continue;
    numarate.set(n, (numarate.get(n) ?? 0) + 1);
  }

  const harta = config.category_map ?? {};
  const categorii = [...numarate.entries()]
    .map(([nume, produse]) => ({ nume, produse, mapare: harta[nume] ?? null }))
    /* Nemapate întâi, iar între ele cele cu mai multe produse. */
    .sort((a, b) => (a.mapare ? 1 : 0) - (b.mapare ? 1 : 0) || b.produse - a.produse);

  return { categorii };
}

/* ═══════════════════════════════════════════════════════════════════════════
   LISTA DE OFERTE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandOfertaEcran {
  id: string;
  productId: string | null;
  numeProdus: string;
  /**
   * Oferta exista la eMAG, dar produsul nu e in magazinul nostru.
   *
   * ⚠ NU inseamna „sters”. Inseamna „n-a fost niciodata aici” — comerciantul vinde pe
   * eMAG si lucruri pe care nu le tine la noi. Confundate, ecranul i-a spus pe 24.08
   * ca i-au disparut 3.334 de produse.
   */
  doarPeEmag: boolean;
  variantTitle: string | null;
  emagId: number;
  stare: StareOferta;
  stareEticheta: string;
  /** Ce are omul de facut, cand are. Gol cand nu e nimic de facut. */
  indrumare: string;
  /** Cate poze are eMAG. `null` = necitit inca, `0` = citit si n-are niciuna. */
  imaginiLaEmag: number | null;
  /** Textul lor pentru `validation_status`, întreg. Niciodată rescris de noi. */
  validare: string | null;
  /** Ce trebuie reparat, cuvânt cu cuvânt de la ei. */
  docErrors: string[];
  eroare: string | null;
  /** `false` = ofertă preluată din contul lor; nu i se trimite nimic automat. */
  autoSync: boolean;
  /** ⚠ Traducerea poate bloca publicarea chiar cu restul aprobat. Vezi `rute.ts`. */
  traducereBlocheaza: boolean;
  linkEmag: string | null;
  /**
   * Cati vanzatori au oferta pe acelasi produs, si pe ce loc suntem.
   *
   * ⚠ SE ARATA, NU SE FOLOSESTE IN NICIO DECIZIE. Datele astea sunt tentatia curata
   * pentru un pret automat care taie pana sub marja — iar lista de audit avertizeaza
   * chiar ea sa fii atent la politica eMAG inainte de orice automatizare.
   */
  concurenta: { oferte: number; loc: number | null; celMaiBunPret: number | null } | null;
  /**
   * Ce e la eMAG fata de ce am trimite noi acum (§68).
   *
   * ⚠ `null` = nicio diferenta, si asta e starea obisnuita. Cand nu e `null`, randul
   * spune ce s-a departat, cu AMANDOUA valorile: „la noi 100, la ei 89,90”. Aratata
   * ca un simplu semn de exclamare, informatia n-ar fi ajutat pe nimeni sa hotarasca
   * daca e o campanie de-a lor sau o scriere pierduta.
   */
  deriva: {
    campuri: { camp: "pret" | "stoc"; laNoi: number; laEi: number }[];
    /** ⚠ Adevarat cand s-au terminat incercarile. Atunci nu se mai trimite nimic. */
    renuntat: boolean;
    /** Cine conduce fiecare camp. ⚠ Cu „emag”, deriva NU se repara niciodata. */
    sursa: { pret: "edinio" | "emag"; stoc: "edinio" | "emag" };
    /** De cand se vede diferenta, ISO. */
    din: string;
  } | null;
}

export interface FiltruOferteEcran {
  stare?: StareOferta;
  /** Numai cele care au ceva de reparat. */
  doarProbleme?: boolean;
  /**
   * De unde vine oferta.
   *
   * ═══ ⚠ ORIGINEA NU E O STARE, ȘI DE ACEEA E UN FILTRU SEPARAT ═══
   *
   * Ecranul avea „Preluate”, care se uita la `status = 'imported'`. Dar starea aceea
   * ține doar până la prima reconciliere: acolo oferta trece pe `live` sau `sent`,
   * după cum se vinde. Adică filtrul se golea singur în câteva minute, fără ca cineva
   * să înțeleagă de ce.
   *
   * `creat_de_edinio` nu se schimbă niciodată. După importul unui catalog de 3.754 de
   * oferte, din care 180 erau ale noastre, întrebarea „care sunt ale mele, trimise din
   * Edinio?" a devenit chiar întrebarea pe care o pune comerciantul.
   */
  origine?: "edinio" | "emag";
  cautare?: string;
  pagina?: number;
}

const OFERTE_PE_PAGINA = 50;

/**
 * Cate retururi aduce o pagina de ecran.
 *
 * ⚠ ERA UN PLAFON DE 100, NU O PAGINA (indreptat 22.09.2026). Se aduceau cele mai noi
 * o suta, iar restul nu se puteau ajunge de nicaieri: ecranul spunea printr-un mesaj
 * „pe cele vechi le vezi in panoul eMAG", adica trimitea omul din Edinio afara, chiar
 * din locul in care are butoanele de confirmare si de chemat curierul.
 *
 * Retururile cresc cu comenzile. Acum se rasfoieste, iar `total` e numarat in baza.
 */
const RETURURI_PE_PAGINA = 50;

/**
 * Ofertele magazinului, pentru ecran.
 *
 * ═══ ⚠ MOTIVUL RESPINGERII SE ARATĂ ÎNTREG, NU REZUMAT ═══
 *
 * `doc_errors` e SINGURUL loc din care află comerciantul ce are de reparat. La
 * Trendyol, motivul respingerii n-a fost arătat niciodată, iar produsele au stat „în
 * aprobare" la nesfârșit — cu comerciantul convins că noi le ținem pe loc.
 *
 * Deci textul lor pleacă spre ecran neatins. Un rezumat scris de noi ar fi pierdut
 * exact detaliul care spune CE câmp și CE valoare.
 *
 * ⚠ Numărul total vine dintr-un `count`, nu din lungimea paginii: PostgREST taie
 * tăcut la 1000, iar un magazin cu 4000 de oferte ar fi văzut „1000” și ar fi crezut
 * că trei sferturi din catalog n-au ajuns niciodată la eMAG.
 */
export async function listaOferteEmag(
  businessId: string,
  filtru: FiltruOferteEcran = {},
): Promise<{
  randuri: RandOfertaEcran[]; total: number; pagina: number; pePagina: number;
  /**
   * Ce pleaca la o oferta care se sincronizeaza, dupa comutatoarele magazinului (12.11.2026).
   * Butonul de pe rand („Trimite automat” / „Nu mai trimite”) il spune pe nume, ca omul sa nu
   * creada ca porneste pretul cand pretul e oprit din Setari.
   */
  ceTrimite: ReturnType<typeof ceSeTrimite>;
} | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();
  /* ⚠ Se citeste config-ul ca sa se stie CINE conduce fiecare camp: cu sursa pe eMAG,
     deriva nu se repara niciodata, si randul trebuie sa spuna asta. */
  const config = await loadConfig(businessId);
  const pol = politicaSincronizare(config);
  const pagina = Math.max(1, Math.floor(filtru.pagina ?? 1));
  const de_la = (pagina - 1) * OFERTE_PE_PAGINA;

  let q = admin
    .from("emag_offers")
    .select(
      "id, product_id, variant_title, emag_id, status, validation_status, offer_validation_status, translation_validation_status, doc_errors, error, auto_sync, part_number_key, number_of_offers, buy_button_rank, best_offer_sale_price, deriva, nume_emag, creat_de_edinio, status_la_ei, stoc_la_ei, imagini_la_ei, products(name)",
      { count: "exact" },
    )
    .eq("business_id", businessId);

  if (filtru.stare) q = q.eq("status", filtru.stare);
  if (filtru.origine) q = q.eq("creat_de_edinio", filtru.origine === "edinio");
  /* „Probleme” = respinse de ei SAU căzute la noi. Două întrebări diferite, aceeași
     urgență pentru omul care se uită: ambele înseamnă „produsul nu se vinde”. */
  /*
   * ⚠ SI DERIVA E O PROBLEMA, chiar daca oferta arata perfect sanatoasa.
   *
   * O oferta cu `validation_status: 9` si fara nicio eroare, dar cu pretul de la ei
   * ramas altul decat al nostru, e chiar cazul cel mai scump: se vinde, si se vinde
   * la alt pret decat crede comerciantul. Lasata in afara filtrului, ar fi fost
   * singura problema pe care „Doar cu probleme” NU o arata.
   */
  if (filtru.doarProbleme) q = q.or("status.eq.error,validation_status.in.(5,6,8,10,12),deriva.not.is.null");
  if (filtru.cautare?.trim()) {
    const c = filtru.cautare.trim();
    q = q.or(`part_number.ilike.%${c}%,ean.ilike.%${c}%,part_number_key.ilike.%${c}%`);
  }

  const { data, count, error } = await q
    .order("updated_at", { ascending: false })
    .range(de_la, de_la + OFERTE_PE_PAGINA - 1);

  if (error) return { error: error.message };

  type Rand = {
    id: string; product_id: string | null; variant_title: string | null; emag_id: number;
    status: string; validation_status: number | null; translation_validation_status: number | null;
    doc_errors: unknown; error: string | null; auto_sync: boolean; part_number_key: string | null;
    nume_emag: string | null; creat_de_edinio: boolean;
    offer_validation_status: number | null; status_la_ei: number | null; stoc_la_ei: number | null;
    imagini_la_ei: number | null;
    number_of_offers: number | null; buy_button_rank: number | null; best_offer_sale_price: number | null;
    deriva: unknown;
    products: { name: string } | { name: string }[] | null;
  };

  const randuri: RandOfertaEcran[] = ((data ?? []) as Rand[]).map((r) => {
    const p = Array.isArray(r.products) ? r.products[0] : r.products;
    const stare = r.status as StareOferta;
    const motivul = deCeNuSeVinde({
      validation_status: r.validation_status,
      offer_validation_status: r.offer_validation_status,
      status_la_ei: r.status_la_ei,
      stoc_la_ei: r.stoc_la_ei,
      doc_errors: normalizeazaDocErrors(r.doc_errors),
      creat_de_edinio: r.creat_de_edinio,
    });
    return {
      id: r.id,
      productId: r.product_id,
      /*
       * ═══ ⚠ TREI CAZURI, NU DOUA — ȘI PÂNĂ PE 24.08.2026 ERAU TOATE UNUL ═══
       *
       * Până la importul din contul comerciantului, orice rând avea un produs de-al
       * nostru în spate, deci `product_id` gol însemna un singur lucru: produsul a
       * fost șters. Importul a schimbat asta dintr-odată — din 3.754 de oferte
       * preluate, 3.334 n-au pereche la noi, fiindcă omul le vinde pe eMAG și nu le
       * ține în magazin.
       *
       * Ecranul le-a arătat pe toate ca „Produs șters din magazin”. Comerciantul le-a
       * văzut și a crezut că i-au dispărut produsele — apoi a apăsat săgeata și a
       * ajuns la „un produs random care nici nu cred că e de la mine”. Era chiar al
       * lui; doar că rândul nu-i spunea care.
       *
       *   are produs la noi        → numele produsului
       *   preluată de la ei        → numele LOR (`nume_emag`)
       *   făcută de noi, fără produs → produsul chiar a fost șters
       */
      numeProdus:
        p?.name ?? ((r.nume_emag ?? "").trim() || "Produs șters din magazin"),
      /* Se spune și de unde vine numele, ca omul să nu caute în magazin ceva ce n-a
         fost niciodată acolo. */
      doarPeEmag: !p?.name && r.creat_de_edinio === false,
      variantTitle: r.variant_title,
      emagId: r.emag_id,
      stare,
      /*
       * ═══ ⚠ MOTIVUL ADEVARAT, NU O ETICHETA PENTRU TOT (24.08.2026) ═══
       *
       * `EMAG_ETICHETA_STARE` traduce starea NOASTRA: „sent” devine „Trimis, in
       * validare". Dar starea noastra spune doar ce am facut noi, nu ce e la ei — iar
       * masurat in ziua aceea, 3.469 de oferte APROBATE de eMAG apareau asa, cand de
       * fapt erau scoase din vanzare in contul lui.
       *
       * Acum eticheta se socoteste din ce ne-au spus EI: validare, stare, pret, stoc.
       * Vezi `deCeNuSeVinde` pentru ordinea motivelor si de ce conteaza.
       */
      stareEticheta: motivul.eticheta,
      /** Ce are omul de facut, cand are. Gol cand nu e nimic de facut. */
      indrumare: motivul.indrumare,
      /*
       * ⚠ CATE POZE ARE EMAG, nu cate am trimis noi.
       *
       * Comerciantul a intrebat pe 24.08.2026 de ce vede produsele fara imagine in
       * panoul lor, iar raspunsul n-a putut fi dat decat dupa ce am pastrat numarul:
       * `EmagOfertaCitita.images` exista in tipuri de la inceput si nu se scria nicaieri.
       *
       * `null` = n-am citit inca. Deosebit de `0` = am citit si n-au niciuna.
       */
      imaginiLaEmag: r.imagini_la_ei,
      validare: r.validation_status != null ? (EMAG_VALIDARE[r.validation_status] ?? `Stare ${r.validation_status}`) : null,
      docErrors: normalizeazaDocErrors(r.doc_errors),
      eroare: r.error,
      autoSync: r.auto_sync,
      traducereBlocheaza: traducereaPoateBloca({
        validation_status: r.validation_status,
        translation_validation_status: r.translation_validation_status,
      }),
      /*
       * ═══ ⚠ SĂGEATA E STINSĂ, ȘI ASTA E O ALEGERE (24.08.2026) ═══
       *
       * Ducea la `https://www.emag.ro/-/pd/{part_number_key}`. Comerciantul a apăsat-o
       * și a ajuns la „un produs random care nici nu cred că e de la mine”. Avea
       * dreptate: din 3 chei verificate pe emag.ro, toate 3 duceau la produse străine —
       * o folie de vidat și două mese DKD Home Decor.
       *
       * ⚠ Formatul adresei NU e de vină — verificat: o cheie inventată dă 404, deci
       * `/pd/` caută exact, iar o cheie luată dintr-un link real duce fix unde trebuie.
       * Cheile pe care le avem noi sunt reale, doar că ale altor produse.
       *
       * Un link care duce aiurea e mai rău decât niciun link: primul îl trimite pe om
       * să caute o problemă unde nu e, al doilea îl lasă să întrebe. Se aprinde la loc
       * când se lămurește de unde vin cheile — vezi nota din `mapping.ts`.
       *
       * ⚠ O JUMĂTATE DE RĂSPUNS, MĂSURATĂ PE 25.08.2026. Există și un al doilea izvor de
       * chei: cele pe care eMAG le rostește chiar în mesajul de refuz („associate the
       * offer to product with PNK …”). Două dintre ele, verificate pe emag.ro, duceau
       * fix la produsele noastre — spre deosebire de 3 din 3 greșite luate din coloană.
       * Deci nu formatul și nu eMAG sunt de vină, ci felul în care ajunge cheia în
       * `part_number_key`. Vezi `pnkDinMesaj` în `errors.ts`.
       */
      linkEmag: null,
      /* ⚠ Numai cand chiar sunt CONCURENTI. Cu un singur vanzator, „locul 1 din 1” nu
         spune nimic si doar incarca randul. */
      /* ⚠ Se citeste prin `citesteMemoriaDerivei`, nu prin `as`. Un `jsonb` scris de o
         versiune mai veche, sau atins din consola, ar fi ajuns pe ecran ca obiect
         stalcit — si randul ar fi aratat „la noi undefined, la ei undefined”. */
      deriva: (() => {
        const m = citesteMemoriaDerivei(r.deriva);
        if (!m) return null;
        /*
         * ⚠ SURSA MERGE PE RAND, si nu e decor.
         *
         * Cand comerciantul a ales „eMAG conduce” pentru un camp, deriva NU se repara
         * niciodata: `deReparat` iese goala, nu se incearca nimic, iar marcajul de
         * renuntare nici nu se aprinde. Fara valoarea asta pe rand, ecranul ii scria
         * „Se repara singur la urmatoarele treceri” si il punea sa astepte o reparatie
         * pe care chiar el o oprise, fara sa stie ca asta a oprit.
         */
        return {
          campuri: m.campuri,
          renuntat: m.renuntatLa != null,
          din: m.prima,
          /* ⚠ Un camp oprit din Setari (12.11.2026) nu se repara, la fel ca unul condus de eMAG:
             fara asta, o memorie veche de deriva ar fi promis o reparatie care nu mai vine. */
          sursa: {
            pret: pol.pret ? sursaAdevarului(config.deriva_pret) : "emag",
            stoc: pol.stoc ? sursaAdevarului(config.deriva_stoc) : "emag",
          },
        };
      })(),
      concurenta: (r.number_of_offers ?? 0) > 1
        ? {
            oferte: r.number_of_offers ?? 0,
            loc: r.buy_button_rank,
            celMaiBunPret: r.best_offer_sale_price != null ? Number(r.best_offer_sale_price) : null,
          }
        : null,
    };
  });

  return { randuri, total: count ?? 0, pagina, pePagina: OFERTE_PE_PAGINA, ceTrimite: ceSeTrimite(pol) };
}

/**
 * `doc_errors` adus la o listă de texte.
 *
 * ⚠ eMAG îl trimite când ca tablou de șiruri, când ca tablou de obiecte, când ca
 * obiect cu chei. Citit pe o singură formă, motivul respingerii ar fi ajuns pe ecran
 * ca „[object Object]” — adică exact la fel de nefolositor ca lipsa lui, dar cu aerul
 * că i s-a spus omului ceva.
 */
function normalizeazaDocErrors(brut: unknown): string[] {
  const unText = (x: unknown): string | null => {
    if (typeof x === "string") return x.trim() || null;
    if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      const t = [o.message, o.text, o.error, o.description].find((v) => typeof v === "string" && v.trim());
      if (typeof t === "string") {
        const camp = typeof o.field === "string" && o.field.trim() ? `${o.field}: ` : "";
        return `${camp}${t.trim()}`;
      }
      return JSON.stringify(x).slice(0, 300);
    }
    return null;
  };

  if (Array.isArray(brut)) return brut.map(unText).filter((x): x is string => !!x);
  if (brut && typeof brut === "object") {
    return Object.values(brut as Record<string, unknown>).flatMap((v) =>
      Array.isArray(v) ? v.map(unText).filter((x): x is string => !!x) : [unText(v)].filter((x): x is string => !!x),
    );
  }
  const singur = unText(brut);
  return singur ? [singur] : [];
}

/**
 * Publică pe eMAG toate produsele dintr-o categorie mapată.
 *
 * ⚠ TRECE PRIN COADĂ, nu prin trimitere directă. O categorie poate avea sute de
 * produse, iar trimise pe loc ar fi depășit timpul funcției și ar fi ars într-o
 * secundă tot ritmul de 3 cereri pe secundă al magazinului — inclusiv cel de care
 * au nevoie mișcările de stoc după vânzări.
 */
export async function publicaCategoriaPeEmag(
  businessId: string,
  numeCategorie: string,
): Promise<{ puse: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  const lipsa = ceLipsestePentruPublicare(config);
  if (lipsa) return { error: lipsa };

  if (!config.category_map?.[(numeCategorie ?? "").trim()]) {
    return { error: "Categoria nu e legată de nicio categorie eMAG. Leag-o întâi." };
  }

  const admin = createAdminClient();
  const produse = await fetchAllRowsStrict<{ id: string }>(
    "emag.publicaCategoria", (from, to) =>
      admin.from("products").select("id")
        .eq("business_id", businessId).eq("category", numeCategorie.trim()).eq("is_active", true)
        .order("created_at", { ascending: true }).range(from, to),
  );

  if (produse.length === 0) return { puse: 0 };

  /* ⚠ Cate au INTRAT, nu cate s-au gasit — aceeasi regula ca la felii. Coada poate
     primi zero cand sincronizarea automata e stinsa sau cand toate ofertele sunt
     preluate, iar „N produse puse la rand” ar fi fost o reusita raportata cu efect
     zero: chiar forma incidentului VetDepo. */
  /*
   * ⚠ `publicaPeEmagMany`, nu `enqueueEmagSyncMany`. Butonul ăsta spune „publică”, deci
   * are voie să atingă și produsele care n-au fost NICIODATĂ pe eMAG.
   *
   * Cu funcția obișnuită, la prima folosire nu se punea nimic la rând — coada
   * filtrează la produsele care au deja ofertă — iar mesajul de eroare dădea vina pe
   * comutatorul de sincronizare automată. Diagnostic greșit, care trimitea omul să
   * caute unde nu era nimic. Măsurat pe un catalog de 1353 de produse: zero puse.
   */
  const verdict = await publicaPeEmagStrict(businessId, produse.map((p) => p.id));
  /*
   * De ce ar putea iesi zero DUPA 25.08.2026: comutatorul mare (`auto_sync`) nu mai e
   * un motiv — o apasare pe „Publică" trece peste el (vezi `enqueueMany`). Deci raman
   * doua, si se deosebesc, fiindca duc in locuri diferite:
   *
   *   magazin neconectat        -> se conecteaza contul
   *   toate ofertele preluate   -> „Trimite acum", oferta cu oferta
   *
   * ⚠ Textul vechi dadea drept cauza „ofertele sunt preluate din contul tău eMAG" — pentru
   * o lista care, prin definitie, contine produse FARA niciun rand in `emag_offers`. Adica
   * exact singurul lucru care nu putea fi adevarat acolo.
   */
  /*
   * ⚠ VERDICT, NU NUMAR (25.08.2026, auditul 9.6). Zero mai poate insemna si „scrierea in
   * coada a picat" — iar atunci mesajele de mai jos ar fi dat o cauza care nu e adevarata
   * si l-ar fi trimis pe om sa caute unde nu e nimic. O pana se spune ca pana.
   */
  if (verdict.fel === "eroare") {
    return { error: "Nu am putut pune produsele la rând. Încearcă din nou." };
  }
  const puse = verdict.fel === "puse" ? verdict.cate : 0;
  if (puse === 0) {
    return {
      error: !config.connected
        ? "Nu s-a pus nimic la rând: contul eMAG nu e conectat. Conectează-l din setările integrării."
        : "Nu s-a pus nimic la rând: ofertele produselor din categoria asta sunt " +
          "preluate din contul tău eMAG, iar acelea nu se rescriu automat. " +
          "Folosește „Trimite acum” pe produsul care te interesează.",
    };
  }

  revalidatePath(FEATURE_PATH);
  return { puse };
}

/**
 * Publica pe eMAG produsele BIFATE in lista din panou.
 *
 * ⚠ ACELASI MIEZ CA LA PUBLICAREA PE CATEGORIE, dinadins: `publicaPeEmagStrict`, nu
 * `enqueueEmagSyncMany`. Butonul spune „publica", deci are voie sa atinga si produsele care n-au
 * fost NICIODATA pe eMAG — coada obisnuita le-ar fi sarit pe toate, si la prima folosire nu s-ar
 * fi pus nimic la rand, cu un mesaj de eroare care da vina pe altceva.
 *
 * ⚠ SE INTOARCE CATE AU INTRAT, nu cate s-au bifat. Un „25 de produse puse la rand" peste o coada
 * care n-a primit nimic e chiar forma incidentului VetDepo.
 */
export async function publicaSelectiaPeEmag(
  businessId: string,
  productIds: string[],
): Promise<{ puse: number; sarite: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  const lipsa = ceLipsestePentruPublicare(config);
  if (lipsa) return { error: lipsa };

  const ids = [...new Set((productIds ?? []).filter(Boolean))];
  if (ids.length === 0) return { error: "Niciun produs selectat." };

  const verdict = await publicaPeEmagStrict(businessId, ids);
  if (verdict.fel === "eroare") {
    return { error: "Nu am putut pune produsele la rând. Încearcă din nou." };
  }
  const puse = verdict.fel === "puse" ? verdict.cate : 0;
  if (puse === 0) {
    return {
      error: !config.connected
        ? "Nu s-a pus nimic la rând: contul eMAG nu e conectat. Conectează-l din setările integrării."
        : "Nu s-a pus nimic la rând: ofertele produselor selectate sunt preluate din contul tău " +
          "eMAG, iar acelea nu se rescriu automat. Folosește „Trimite acum” pe produsul care te interesează.",
    };
  }

  revalidatePath(FEATURE_PATH);
  return { puse, sarite: ids.length - puse };
}

/* ═══════════════════════════════════════════════════════════════════════════
   AWB: CE SE ȘTIE ÎNAINTE DE APĂSARE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface PregatireAwbEmag {
  /** Comanda are corespondent eMAG și se poate lucra la ea? */
  emagOrderId: number;
  /** ⚠ 2 = onorată de eMAG (FBE). Vânzătorul NU poate emite AWB pentru ea. */
  tipComanda: number | null;
  /** Cât cere eMAG să se încaseze la livrare. `0` la plata online. */
  ramburs: number;
  /** Numele curierului care va fi folosit, sau `null` dacă niciunul nu e potrivit. */
  curier: string | null;
  curierId: number | null;
  /** Ce oprește emiterea, în cuvintele omului. `null` = se poate. */
  piedica: string | null;
  /** AWB-ul deja emis pentru comanda asta, dacă există. */
  awbExistent: { numar: string | null; emagId: number } | null;
  /** Livrare la easybox: adresa e a lockerului, nu a omului. */
  locker: string | null;
  /**
   * Dimensiunile propuse din catalog (§47), în centimetri.
   *
   * ⚠ Se propun DOAR când chiar se știu: un singur produs, o bucată, cu toate trei
   * laturile completate. Greutățile se adună, dimensiunile nu — vezi `dimensiuniPropuse`.
   * Când nu se știe, vine motivul scris, ca ecranul să spună de ce câmpurile sunt goale.
   */
  dimensiuni: PropunereDimensiuni;
}

/**
 * Dimensiunile propuse pentru coletul unei comenzi (§47).
 *
 * ⚠ HOTĂRÂREA e în `dimensiuniPropuse`, care e curată și probată. Aici e doar
 * citirea: liniile comenzii și laturile produselor lor.
 *
 * ⚠ O citire căzută dă „nu se știe”, nu niște dimensiuni de rezervă. Chiar defectul
 * reparat înainte: `20×15×10` scrise în cod arătau exact ca o măsurătoare adevărată,
 * iar curierul refactura banda pe care o găsea la depozit.
 */
async function dimensiunileComenzii(
  admin: ReturnType<typeof createAdminClient>,
  businessId: string,
  orderId: string,
): Promise<PropunereDimensiuni> {
  /* ⚠ Lista goala inseamna „comanda n-are produse", iar coletul ar pleca fara continut si
     fara greutate. Citita orbeste, o cadere a bazei arata exact la fel. */
  const { data: order, error: eComanda } = await admin.from("orders")
    .select("items").eq("business_id", businessId).eq("id", orderId).maybeSingle();
  /* ⚠ Tipul are deja raspunsul potrivit: „nu se stie", cu motivul scris. Ecranul lasa
     campurile goale si spune de ce, in loc sa propuna niste masuri inventate. */
  if (eComanda) return { fel: "nu_se_stie", motiv: "Comanda nu s-a putut citi. Încearcă din nou." };

  const items = Array.isArray(order?.items) ? (order.items as unknown[]) : [];
  const linii: LinieColet[] = items.map((x) => {
    const o = (x ?? {}) as { product_id?: unknown; quantity?: unknown };
    return {
      productId: typeof o.product_id === "string" ? o.product_id : null,
      cantitate: Number(o.quantity) || 0,
    };
  });

  const ids = [...new Set(linii.map((l) => l.productId).filter((x): x is string => !!x))];
  if (ids.length === 0) return dimensiuniPropuse(linii, new Map());

  /* ⚠ Fara dimensiuni, coletul pleaca cu masuri lipsa — iar curierul factureaza dupa
     volumetrie. O cadere a bazei arata identic cu „produsele n-au dimensiuni completate". */
  const { data: produse, error: eProduse } = await admin.from("products")
    .select("id, page_sections").eq("business_id", businessId).in("id", ids);
  if (eProduse) {
    return { fel: "nu_se_stie", motiv: "Dimensiunile produselor nu s-au putut citi. Încearcă din nou." };
  }

  const catalog = new Map<string, { length?: number | null; width?: number | null; height?: number | null }>();
  for (const p of (produse ?? []) as { id: string; page_sections: unknown }[]) {
    /* ⚠ Dimensiunile stau în `page_sections.dimensions`, în CENTIMETRI — aceeași sursă
       pe care o folosește `masuratoriEmag`, care le preface în milimetri pentru ei. */
    const ps = (p.page_sections ?? {}) as { dimensions?: { length?: number; width?: number; height?: number } };
    if (ps.dimensions) catalog.set(p.id, ps.dimensions);
  }

  return dimensiuniPropuse(linii, catalog);
}

/**
 * Ce se știe despre AWB-ul unei comenzi eMAG, înainte să apese cineva.
 *
 * ═══ ⚠ DE CE NU E DE AJUNS UN BUTON ═══
 *
 * Emiterea unui AWB e un efect cu un singur foc care costă bani: curierul vine, iar
 * un al doilea AWB înseamnă al doilea transport plătit. Deci ecranul trebuie să
 * spună DINAINTE prin ce curier pleacă și cât se încasează — nu să afle omul din
 * rezultat.
 *
 * ⚠ Și mai ales trebuie să spună când NU se poate, și de ce. Trei motive, toate
 * invizibile altfel:
 *
 *   `type: 2` (FBE)  — comanda e onorată de eMAG din depozitele lor. Vânzătorul nu
 *                      are ce expedia și nu poate emite nimic.
 *   listă impusă goală — eMAG nu îngăduie AWB de marketplace pe comanda asta.
 *   niciun cont potrivit — conturile există, dar niciunul nu e activ ȘI de tipul
 *                      cerut (1 = retur, 2 = comandă, 3 = amândouă).
 *
 * Fără ele, butonul ar fi fost apăsat și ar fi întors un refuz de la eMAG despre un
 * cont — iar omul ar fi căutat greșeala în setările lui de curierat.
 */
export async function pregatireAwbEmag(
  businessId: string,
  orderId: string,
): Promise<PregatireAwbEmag | { error: string }> {
  const g = await guard(citire("comenzi.awb"), businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();
  const { data: rand, error: eRand } = await admin.from("emag_orders")
    .select("emag_order_id, order_type, raw").eq("business_id", businessId).eq("order_id", orderId).maybeSingle();

  /* ⚠ „N-AM PUTUT INTREBA" NU E „NU EXISTA" (25.08.2026). PostgREST intoarce
     `{ data: null, error }` la un refuz, deci fara `error` o cadere a bazei iesea pe
     acelasi drum ca lipsa randului — si omul primea un motiv fals. Nu se emite nimic
     gresit in niciunul dintre cazuri (garzile de mai jos tin), dar un motiv neadevarat
     il trimite sa caute unde nu e. Vezi `mesajul numeste butonul adevarat`. */
  if (eRand) return { error: "Baza de date nu a răspuns. Încearcă din nou peste puțin." };
  const r = rand as { emag_order_id: number; order_type: number | null; raw: unknown } | null;
  if (!r) return { error: "Comanda nu are corespondent eMAG." };

  const brut = (r.raw ?? {}) as {
    cashed_cod?: number;
    enforced_vendor_courier_accounts?: number[] | null;
    details?: { locker_id?: string; locker_name?: string };
  };

  const { data: awb, error: eAwb } = await admin.from("emag_awb")
    .select("emag_id, awb_number").eq("business_id", businessId).eq("order_id", orderId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  /* ⚠ `null` inseamna „comanda n-are inca AWB", iar ecranul ofera atunci emiterea unuia.
     Peste o citire picata, comerciantul ar fi emis al DOILEA AWB pentru aceeasi comanda. */
  if (eAwb) return { error: "AWB-ul comenzii nu s-a putut citi. Încearcă din nou." };

  const existent = awb as { emag_id: number; awb_number: string | null } | null;

  /* ⚠ Comanda NOASTRA, pentru ramburs. Vezi nota din `emiteAwbEmag`: `cashed_cod` e cat
     s-a incasat deja, deci zero inainte de livrare. */
  const { data: comandaPentruRamburs, error: eRamburs } = await admin.from("orders")
    .select("payment_status, total, order_source").eq("id", orderId).eq("business_id", businessId).maybeSingle();
  /*
   * ⚠ AICI SE PIERD BANI, SI S-AU MAI PIERDUT O DATA.
   *
   * `rambursDeIncasat({})` intoarce zero. Deci o citire picata face ca AWB-ul sa plece cu
   * ramburs ZERO pentru o comanda cu plata la livrare: curierul livreaza si nu incaseaza
   * nimic. Chiar comanda #0033, 105,50 lei plecati fara nicio cale de incasare.
   */
  if (eRamburs) return { error: "Comanda nu s-a putut citi pentru ramburs. Încearcă din nou." };

  const baza = {
    emagOrderId: r.emag_order_id,
    tipComanda: r.order_type,
    /* ⚠ Acelasi izvor ca la emitere. Aratat din `cashed_cod`, ecranul spunea „Nimic —
       platit deja" pentru o comanda cu plata la livrare, intr-un camp needitabil. */
    /* ⚠ ACELASI IZVOR CA LA EMITERE, si trebuie sa ramana asa: ecranul arata suma
       needitabil, deci daca cele doua socoteli s-ar departa, omul ar vedea o cifra si ar
       pleca alta. Vezi `stareaPlatiiPentruRamburs`. */
    ramburs: rambursDeIncasat({
      order_source: (comandaPentruRamburs as { order_source?: unknown } | null)?.order_source ?? null,
      payment_status: stareaPlatiiPentruRamburs(
        brut as { payment_status?: unknown },
        comandaPentruRamburs as { payment_status?: string | null } | null,
      ),
      total: (comandaPentruRamburs as { total?: unknown } | null)?.total,
    }),
    awbExistent: existent ? { numar: existent.awb_number, emagId: existent.emag_id } : null,
    locker: brut.details?.locker_name ?? brut.details?.locker_id ?? null,
    /* ⚠ PE ACELAȘI DRUM, fără o a doua chemare din modal. Formularul cerea deja
       pregătirea; dimensiunile citite separat ar fi fost încă un dus-întors pentru o
       informație care se află din aceleași rânduri. */
    dimensiuni: await dimensiunileComenzii(admin, businessId, orderId),
  };

  /* ⚠ FBE se verifică ÎNAINTE de orice apel la eMAG: e o proprietate a comenzii, nu
     a contului, iar o cerere trimisă degeaba arde din cele 3 pe secundă. */
  if (r.order_type === 2) {
    return {
      ...baza, curier: null, curierId: null,
      piedica: "Comanda e onorată de eMAG (FBE). Ei se ocupă de livrare — tu nu emiți AWB.",
    };
  }

  const alegere = alegereaCurierului(brut.enforced_vendor_courier_accounts ?? null);
  if (alegere.fel === "imposibil") {
    return {
      ...baza, curier: null, curierId: null,
      piedica: "eMAG nu permite AWB de marketplace pentru comanda asta. Expediaz-o cu curierul tău și trimite numărul.",
    };
  }

  const c = await contextPentruCitire(citire("comenzi.awb"), businessId);
  if ("error" in c) return c;

  const conturi = await citesteConturiCurier(c.auth);
  if (isEmagError(conturi)) return { error: conturi.error };

  const lista = (Array.isArray(conturi.data) ? conturi.data : []) as EmagContCurier[];
  const ales = contPotrivit(lista, 1, alegere, c.config.courier_account_id ?? null);

  if (ales == null) {
    return {
      ...baza, curier: null, curierId: null,
      piedica: alegere.fel === "din_lista"
        ? "eMAG impune anumite conturi de curier pentru comanda asta, iar niciunul nu e activ în contul tău."
        : "Niciun cont de curier eMAG activ și potrivit pentru livrare. Verifică-le în panoul eMAG.",
    };
  }

  const contAles = lista.find((x) => x.account_id === ales);
  return {
    ...baza,
    curier: (contAles?.account_display_name ?? contAles?.courier_name ?? `Cont #${ales}`).trim(),
    curierId: ales,
    piedica: null,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   RETURURILE, PENTRU ECRAN
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandReturEcran {
  emagRmaId: number;
  emagOrderId: number | null;
  orderId: string | null;
  stare: number | null;
  stareEticheta: string;
  /** Ce se poate face acum, după chiar tabelul lor de treceri. */
  treceri: { stare: number; eticheta: string }[];
  produse: { nume: string; cantitate: number; motiv: number | null; observatii: string | null }[];
  motiv: number | null;
  /** Textul liber scris de client. ⚠ Singurul loc din care se afla CE anume nu i-a plăcut. */
  observatii: string | null;
  /** Vezi `EMAG_TIP_RETUR`. `null` = nu ne-au spus. */
  tip: number | null;
  tipEticheta: string | null;
  /** Ce urmează să facă comerciantul. `null` = nu se știe, și se spune așa. */
  ceUrmeaza: string | null;
  /**
   * Contul în care se întorc banii, când eMAG chiar ni l-a trimis.
   *
   * ⚠ SE APRINDE DE LA „EI NE-AU TRIMIS UN IBAN”, nu de la tipul returului. Un tip
   * necunoscut, sau unul nou, ar fi ascuns un IBAN pe care ei chiar ni l-au dat — iar
   * comerciantul ar fi avut de întors bani și ecranul ar fi tăcut.
   */
  cont: { iban: string; banca: string | null; beneficiar: string | null } | null;
  actualizat: string;
  /**
   * Se poate chema curierul pentru ridicarea de la client? (§53)
   *
   * ⚠ Când nu se poate, vine MOTIVUL, nu doar un `false`. Un buton lipsă fără
   * explicație l-ar fi pus pe om să caute în cod de ce nu-l vede — iar de cele mai
   * multe ori motivul e o veste bună: ridicarea o face deja curierul eMAG.
   */
  ridicare: { sePoate: boolean; motiv: string | null }
}

/**
 * Retururile magazinului.
 *
 * ⚠ BUTOANELE VIN DIN TABELUL LOR DE TRECERI, nu dintr-o listă scrisă de noi. O
 * trecere nepermisă nu strică nimic la ei — o refuză — dar strică încrederea
 * omului în panou: apasă un buton, primește o eroare în engleză despre un câmp, și
 * nu înțelege că pur și simplu nu era rândul acelei acțiuni.
 */
export async function listaRetururiEmag(
  businessId: string,
  filtru: { pagina?: number } = {},
): Promise<
  | {
      randuri: RandReturEcran[];
      /** Cate retururi are magazinul cu totul, numarate in baza. */
      total: number;
      pagina: number;
      pePagina: number;
    }
  | { error: string }
> {
  const g = await guard(VEDE_COMENZI_DIN_AFARA, businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();

  /*
   * ⚠ SE NUMARA INTAI, apoi se cere fereastra. Un `range` peste capatul listei nu
   * intoarce zero randuri, ci 416 cu `PGRST103` — iar `postgrest-js` citeste `count`
   * DOAR cand raspunsul e bun, deci s-ar fi pierdut chiar numarul din `Content-Range`.
   * Ecranul ar fi ramas gol si fara bara de paginare, adica fara drum inapoi. Aceeasi
   * cadere ca la lista de abonati; de-aia strangerea sta in `fereastraPaginii`, unde o
   * probeaza cineva.
   */
  const numarate = await admin.from("emag_rma")
    .select("emag_rma_id", { count: "exact", head: true })
    .eq("business_id", businessId);
  if (numarate.error) return { error: numarate.error.message };

  const total = numarate.count ?? 0;
  const fereastra = fereastraPaginii(filtru.pagina ?? 1, total, RETURURI_PE_PAGINA);

  const { data, error } = await admin.from("emag_rma")
    .select("emag_rma_id, emag_order_id, order_id, request_status, return_reason, return_type, products, awbs, raw, updated_at")
    .eq("business_id", businessId)
    .order("updated_at", { ascending: false })
    .range(fereastra.deLa, fereastra.panaLa);

  if (error) return { error: error.message };

  type Rand = {
    emag_rma_id: number; emag_order_id: number | null; order_id: string | null;
    request_status: number | null; return_reason: number | null; return_type: number | null;
    products: unknown; awbs: unknown; raw: unknown; updated_at: string;
  };

  const brute = (data ?? []) as Rand[];

  /*
   * ═══ ⚠ SE CITESC DOAR COMENZILE CARE CHIAR TREBUIE ═══
   *
   * Adresa clientului stă în comandă, nu în retur — returul poartă doar localitatea.
   * Dar `pickup_method` e de cele mai multe ori `1` (vine curierul eMAG), și pentru
   * acelea nu se emite nimic, deci adresa nu foloseste la nimic.
   *
   * Citite toate, ar fi fost o interogare peste o sută de comenzi la fiecare
   * deschidere a ecranului, pentru un buton care apare la câteva.
   */
  const idComenziDeCitit = [...new Set(brute
    .filter((r) => (r.raw as { pickup_method?: number } | null)?.pickup_method === PICKUP_CURIER_PROPRIU)
    .map((r) => r.order_id)
    .filter((x): x is string => !!x))];

  const adrese = new Map<string, { strada: string; localitate: number | null }>();
  if (idComenziDeCitit.length > 0) {
    /* ⚠ Lista goala inseamna „nicio adresa", iar AWB-urile ar pleca fara destinatar. */
    const { data: comenzi, error: eComenzi } = await admin.from("emag_orders")
      .select("order_id, raw").eq("business_id", businessId).in("order_id", idComenziDeCitit);
    if (eComenzi) return { error: "Adresele comenzilor nu s-au putut citi. Încearcă din nou." };
    for (const c of (comenzi ?? []) as { order_id: string | null; raw: unknown }[]) {
      if (!c.order_id) continue;
      const cl = (((c.raw ?? {}) as { customer?: Record<string, unknown> }).customer ?? {}) as Record<string, unknown>;
      adrese.set(c.order_id, {
        strada: String(cl.shipping_street ?? "").trim(),
        localitate: Number(cl.shipping_locality_id) || null,
      });
    }
  }

  const randuri: RandReturEcran[] = brute.map((r) => ({
    emagRmaId: r.emag_rma_id,
    emagOrderId: r.emag_order_id,
    orderId: r.order_id,
    stare: r.request_status,
    stareEticheta: r.request_status != null
      ? (EMAG_STATUS_RETUR[r.request_status] ?? `Stare ${r.request_status}`)
      : "Necunoscută",
    treceri: treceriPosibile(r.request_status).map((s) => ({
      stare: s,
      eticheta: EMAG_STATUS_RETUR[s] ?? `Stare ${s}`,
    })),
    produse: Array.isArray(r.products)
      ? (r.products as { product_name?: string; quantity?: number; return_reason?: number; observations?: string }[])
          .map((p) => ({
            nume: (p?.product_name ?? "").trim() || "Produs",
            cantitate: Number(p?.quantity ?? 0) || 0,
            motiv: Number.isFinite(p?.return_reason) ? (p!.return_reason as number) : null,
            observatii: (p?.observations ?? "").trim() || null,
          }))
      : [],
    motiv: r.return_reason,
    observatii: ((r.raw as { observations?: string } | null)?.observations ?? "").trim() || null,
    tip: r.return_type,
    tipEticheta: r.return_type != null ? (EMAG_TIP_RETUR[r.return_type] ?? null) : null,
    ceUrmeaza: ceUrmeazaLaRetur(r.return_type),
    /*
     * ⚠ Se ia din `raw`, si numai cand IBAN-ul chiar e acolo. Aprins dupa tipul
     * returului, un tip necunoscut ar fi ascuns un cont pe care ei ni l-au trimis.
     */
    cont: contulDinRetur(r.raw),
    /* ⚠ Hotărârea e a lui `poateAwbRetur`, care e curată și probată. Aici e doar
       adunatul datelor: fiecare „nu” de acolo înseamnă un curier neplătit degeaba. */
    ridicare: (() => {
      const adr = r.order_id ? adrese.get(r.order_id) : undefined;
      const brutRma = (r.raw ?? {}) as { pickup_method?: number; pickup_locality_id?: number };
      const v = poateAwbRetur({
        pickupMethod: brutRma.pickup_method,
        stare: r.request_status,
        awbs: r.awbs,
        emagOrderId: r.emag_order_id,
        pickupLocalityId: brutRma.pickup_locality_id,
        localitateComanda: adr?.localitate ?? null,
        areStrada: !!adr?.strada,
      });
      return v.se_poate
        ? { sePoate: true, motiv: null }
        : { sePoate: false, motiv: v.motiv };
    })(),
    actualizat: r.updated_at,
  }));

  /*
   * ⚠ NU SE MAI TRUNCHIAZA DELOC, SI DE-AIA NU MAI E NIMIC DE SPUS.
   *
   * Pana pe 22.09.2026 se aduceau cele mai noi 100 de retururi, iar trunchierea se
   * anunta printr-un mesaj. Anuntul era bun, dar nu tinea loc de drum: un retur nevazut
   * inseamna marfa care se intoarce fara ca cineva sa stie, si un client care asteapta
   * banii. Acum lista se rasfoieste cu numere, iar `total` e numarat in baza, nu
   * ghicit din lungimea paginii.
   */
  return { randuri, total, pagina: fereastra.pagina, pePagina: RETURURI_PE_PAGINA };
}

/* ═══════════════════════════════════════════════════════════════════════════
   ETICHETA AWB
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Eticheta AWB-ului, gata de tipărit.
 *
 * ═══ ⚠ FĂRĂ EA, AWB-UL NU FOLOSEȘTE LA NIMIC ═══
 *
 * Un AWB emis și fără etichetă e un număr într-o bază de date: coletul n-are ce să
 * poarte, iar curierul nu-l ia. Lipsa asta n-ar fi dat nicio eroare — butonul de
 * emitere ar fi spus „AWB emis”, și abia la depozit s-ar fi văzut că nu e nimic de
 * lipit.
 *
 * ⚠ Se întoarce ca base64, nu ca adresă. O adresă publică spre eticheta unui colet
 * ar fi purtat numele, adresa și telefonul CUMPĂRĂTORULUI — exact ce evită ruta care
 * servește etichetele celorlalți curieri, cu `Cache-Control: private, no-store`.
 * Trecută prin acțiune, eticheta ajunge direct în fila care a cerut-o, iar nimic nu
 * rămâne pe internet.
 *
 * ⚠ Merge NUMAI pentru AWB-uri emise prin API. Documentația lor: „Only AWBs issued
 * via API can be read". Cele emise din panoul eMAG n-au `emag_id` la noi, deci se
 * spune limpede, nu se încearcă degeaba.
 */
export async function descarcaEtichetaAwbEmag(
  businessId: string,
  orderId: string,
  format: FormatAwb = "A4",
): Promise<{ base64: string; tip: string; nume: string } | { error: string }> {
  const g = await guard(VEDE_COMENZI_DIN_AFARA, businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const { data, error: eAwbRand } = await admin.from("emag_awb")
    .select("emag_id, awb_number").eq("business_id", businessId).eq("order_id", orderId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();

  /* ⚠ „N-AM PUTUT INTREBA" NU E „NU EXISTA" (25.08.2026). PostgREST intoarce
     `{ data: null, error }` la un refuz, deci fara `error` o cadere a bazei iesea pe
     acelasi drum ca lipsa randului — si omul primea un motiv fals. Nu se emite nimic
     gresit in niciunul dintre cazuri (garzile de mai jos tin), dar un motiv neadevarat
     il trimite sa caute unde nu e. Vezi `mesajul numeste butonul adevarat`. */
  if (eAwbRand) return { error: "Baza de date nu a răspuns. Încearcă din nou peste puțin." };
  const awb = data as { emag_id: number; awb_number: string | null } | null;
  if (!awb) {
    return { error: "Comanda nu are AWB emis prin eMAG. Eticheta se descarcă doar pentru cele emise de aici." };
  }

  const c = await contextPentruCitire(VEDE_COMENZI_DIN_AFARA, businessId);
  if ("error" in c) return c;

  const r = await descarcaEtichetaAwb(c.auth, awb.emag_id, format);
  if ("error" in r) return { error: r.error };

  return {
    base64: Buffer.from(r.octeti).toString("base64"),
    tip: r.tip,
    nume: `AWB-${awb.awb_number ?? awb.emag_id}.${format === "ZPL" ? "zpl" : "pdf"}`,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   „SINCRONIZEAZĂ ACUM”, PE FELII
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Ce se poate cere la o sincronizare pornită de om.
 *
 * ═══ ⚠ DE CE NU UN SINGUR BUTON „SINCRONIZEAZĂ TOT” ═══
 *
 * Fiindcă feliile costă foarte diferit, iar omul apasă din motive foarte diferite.
 *
 * „Am schimbat prețurile la 400 de produse și vreau să plece acum” e o cerere de
 * câteva secunde pe ruta ușoară. „Retrimite documentația tuturor produselor” e ruta
 * grea, sute de cereri la 3 pe secundă, și ține ocupat ritmul magazinului minute
 * întregi — inclusiv pentru mișcările de stoc de după vânzări.
 *
 * Un singur buton le-ar fi făcut pe amândouă de fiecare dată. Comerciantul care voia
 * doar prețurile ar fi plătit costul întreg, n-ar fi știut de ce durează, și a doua
 * oară n-ar mai fi apăsat.
 */
export type FelieSincronizare = "preturi" | "stocuri" | "produse";

/**
 * Pune la coadă o felie, pentru toate ofertele sincronizabile ale magazinului.
 *
 * ⚠ NUMAI OFERTELE CU `auto_sync`. Cele preluate din contul lor au prețul pus de
 * comerciant în panoul eMAG; luate în „sincronizează prețurile”, chiar apăsarea
 * asta le-ar fi șters. Cine vrea să le trimită totuși are butonul „Trimite acum” pe
 * fiecare, care e o cerere explicită pentru un produs anume.
 *
 * ⚠ NU trimite nimic pe loc: pune în coadă. O felie poate atinge mii de produse, iar
 * trimise sincron ar fi depășit timpul funcției și ar fi ars într-o clipă tot ritmul
 * de 3 cereri pe secundă — inclusiv cel de care are nevoie o vânzare.
 */
export async function sincronizeazaFelieEmag(
  businessId: string,
  felie: FelieSincronizare,
): Promise<{ puse: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  if (!config.connected) return { error: "Contul eMAG nu este conectat." };
  if (config.needs_reconnect) return { error: "eMAG a refuzat acreditările. Reconectează contul." };

  /*
   * ⚠ JUMĂTATEA OPRITĂ DIN SETĂRI SE SPUNE, NU SE PUNE LA RÂND (12.11.2026). Pusă în coadă, felia
   * „prețuri” ar fi plecat fără niciun preț (expeditorul îl taie), iar ecranul ar fi scris „400 de
   * produse puse la rând” pentru o apăsare care nu schimbă nimic la eMAG.
   */
  const pol = politicaSincronizare(config);
  if (felie === "preturi" && !pol.pret) {
    return { error: `„${COMUTATOR_PRET_EMAG}” e oprit în Setări, deci prețurile nu pleacă. Pornește-l, dacă vrei ca Edinio să le conducă.` };
  }
  if (felie === "stocuri" && !pol.stoc) {
    return { error: `„${COMUTATOR_STOC_EMAG}” e oprit în Setări, deci stocurile nu pleacă. Pornește-l, dacă vrei ca Edinio să le conducă.` };
  }

  const admin = createAdminClient();

  /*
   * ⚠ Se citesc ofertele, nu produsele. Un produs fără ofertă n-a fost publicat
   * niciodată, iar pus la coadă ar fi plecat pe ruta grea — adică „sincronizează
   * prețurile" ar fi publicat produse pe care nimeni nu ceruse să le publice.
   */
  const randuri = await fetchAllRowsStrict<{ product_id: string | null }>(
    "emag.felie", (from, to) =>
      admin.from("emag_offers").select("product_id")
        .eq("business_id", businessId).eq("auto_sync", true).not("product_id", "is", null)
        .order("emag_id", { ascending: true }).range(from, to),
  );

  const ids = [...new Set(randuri.map((r) => r.product_id).filter((x): x is string => !!x))];
  if (ids.length === 0) return { puse: 0 };

  /*
   * ═══ ⚠ SE RAPORTEAZĂ CÂTE AU INTRAT, NU CÂTE S-AU CERUT ═══
   *
   * Prima formă scria `{ puse: ids.length }` — câte găsise, nu câte pusese. Dar coada
   * poate primi ZERO din motive întemeiate: magazinul și-a stins sincronizarea
   * automată, sau toate ofertele sunt preluate din contul lor.
   *
   * În oricare dintre ele, ecranul ar fi spus „400 de produse puse la rând” și nu s-ar
   * fi pus niciunul. Adică exact forma incidentului VetDepo — răspuns de succes, efect
   * zero, și nimeni nu află.
   */
  const puse = felie === "stocuri"
    ? await enqueueEmagStocMany(businessId, ids)
    : felie === "preturi"
      ? await enqueueEmagPretMany(businessId, ids)
      : await enqueueEmagSyncMany(businessId, ids);

  /*
   * ⚠ Zero puse din N găsite cere o EXPLICAȚIE, nu un număr. Cel mai des e comutatorul
   * de sincronizare automată, iar omul care tocmai a apăsat un buton de sincronizare
   * n-are cum să bănuiască un comutator din altă carte a aceleiași pagini.
   */
  if (puse === 0) {
    return {
      error: config.auto_sync === false
        ? `„${COMUTATOR_SINCRONIZARE_EMAG}” e oprit, așa că nu s-a pus nimic la rând. ` +
          "Pornește-l, sau folosește „Trimite acum” pe produsul care te interesează."
        : "Nu s-a pus nimic la rând: ofertele tale sunt preluate din eMAG, iar acelea nu se " +
          "trimit automat. Folosește „Trimite acum” pe produsul care te interesează.",
    };
  }

  revalidatePath(FEATURE_PATH);
  return { puse };
}

/**
 * Aduce comenzile acum, fără să aștepte trecerea cronului.
 *
 * ⚠ NU atinge marcajul de timp al cronului. Fereastra de aici e scurtă și pornită de
 * om; mutat de ea, cursorul cronului ar fi sărit peste comenzi pe care nu le-a citit
 * nimeni. Se citește în PLUS, niciodată în locul lui.
 */
export async function aduComenzileAcumEmag(
  businessId: string,
): Promise<{ noi: number; actualizate: number } | { error: string }> {
  const g = await guard(["integrari.administreaza", "comenzi.editeaza"], businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  try {
    /* Două ore în urmă: destul cât să prindă ce a scăpat, destul de puțin cât să nu
       ardă ritmul magazinului la fiecare apăsare. */
    const rez = await aduComenzile(admin, ctx, new Date(Date.now() - 2 * 60 * 60 * 1000));
    revalidatePath("/dashboard/orders");
    return { noi: rez.noi, actualizate: rez.actualizate };
  } catch (e) {
    const mesaj = e instanceof Error ? e.message : "Comenzile nu s-au putut aduce.";
    void logError({ action: "emag.comenzi.acum", message: mesaj, details: { businessId }, severity: "error" });
    return { error: mesaj };
  }
}

/**
 * Reia elementele oprite după ce și-au ars toate încercările.
 *
 * ═══ ⚠ DE CE E UN BUTON, NU O RELUARE AUTOMATĂ ═══
 *
 * Un element abandonat a fost refuzat de cinci ori pentru același motiv. Reluat
 * singur, ar fi ars încă cinci cereri pentru același răspuns — și tot așa, la
 * nesfârșit, pe cele 3 cereri pe secundă ale magazinului.
 *
 * Abandonul înseamnă „ceva trebuie schimbat”. Butonul se apasă DUPĂ schimbare, iar
 * apăsarea e chiar dovada că omul a făcut-o.
 *
 * ⚠ Contorul se pune la zero odată cu reluarea. Lăsat pe cinci, primul refuz de după
 * reparație ar fi abandonat elementul din nou, imediat.
 */
export async function reiaAbandonateleEmag(
  businessId: string,
): Promise<{ reluate: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const { data, error } = await createAdminClient().from("emag_sync_queue")
    .update({ abandonat_la: null, attempts: 0, next_retry_at: null, revendicat_pana: null })
    .eq("business_id", businessId).not("abandonat_la", "is", null)
    .select("id");

  if (error) return { error: error.message };

  revalidatePath(FEATURE_PATH);
  return { reluate: (data ?? []).length };
}

/**
 * Contul bancar dintr-un retur, cand eMAG chiar ni l-a trimis.
 *
 * ⚠ IBAN-UL E DATA PERSONALA. Se scoate din `raw` doar la cerere, si pleacă spre ecran
 * numai el, banca și beneficiarul — nu tot obiectul brut, care poartă și numele,
 * telefonul și adresa clientului.
 */
function contulDinRetur(brut: unknown): { iban: string; banca: string | null; beneficiar: string | null } | null {
  if (!brut || typeof brut !== "object") return null;
  const o = brut as Record<string, unknown>;
  const iban = typeof o.customer_account_iban === "string" ? o.customer_account_iban.trim() : "";
  if (!iban) return null;
  return {
    iban,
    banca: typeof o.customer_account_bank === "string" ? o.customer_account_bank.trim() || null : null,
    beneficiar: typeof o.customer_account_beneficiary === "string"
      ? o.customer_account_beneficiary.trim() || null : null,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   JURNALUL DE CERERI (§65, §66)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RandJurnalEcran {
  id: string;
  cand: string;
  metoda: string;
  cale: string;
  status: number;
  verdict: string;
  verdictEticheta: string;
  durataMs: number | null;
  emagIds: number[];
  mesaje: string[];
  eroare: string | null;
  /** Firul lucrării (§66). Apăsat, arată toate cererile ei. */
  fir: string | null;
}

/**
 * Cum se citește un verdict, în cuvinte.
 *
 * ⚠ „Salvat, cu observații” NU e o eroare, și e chiar capcana eMAG: pe
 * `product_offer/save`, `isError: true` înseamnă că oferta E salvată, cu observații de
 * documentație. Scris „eșuat”, comerciantul ar fi retrimis la nesfârșit o ofertă care
 * există deja acolo — și ar fi făcut duplicate.
 */
const ETICHETA_VERDICT: Record<string, string> = {
  reusit: "Reușit",
  reusit_cu_observatii: "Salvat, cu observații",
  refuz: "Refuzat",
  trecatoare: "Nu a răspuns — se reia",
  chei: "Acreditări",
};

const JURNAL_PE_PAGINA = 50;

/**
 * Ce a plecat spre eMAG și ce au răspuns.
 *
 * ═══ ⚠ CE NU ARATĂ, ȘI DE CE ═══
 *
 * Nu arată corpul cererii și nici al răspunsului. `awb/save` duce numele, adresa și
 * telefonul cumpărătorului; `order/read` întoarce comenzi întregi. Păstrate, jurnalul
 * ar fi devenit o A DOUA copie a datelor clienților — cu altă păstrare, alte drepturi
 * de citire și niciun motiv să existe.
 *
 * Arată în schimb ruta, verdictul, codul, durata, ofertele atinse și mesajele LOR —
 * care vorbesc despre câmpuri, nu despre oameni, și sunt partea folositoare.
 *
 * ⚠ Citirile reușite nu sunt aici, fiindcă nu se scriu deloc. Cronul bate din minut în
 * minut; scrise, ar fi fost zeci de mii de rânduri pe zi din care niciunul nu spune
 * nimic. Se spune pe ecran, ca nimeni să nu creadă că lipsesc din greșeală.
 */
export async function jurnalCereriEmag(
  businessId: string,
  filtru: { doarProbleme?: boolean; fir?: string; emagId?: number; pagina?: number } = {},
): Promise<{ randuri: RandJurnalEcran[]; total: number; pagina: number; pePagina: number } | { error: string }> {
  const g = await guard("integrari.vede", businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();
  const pagina = Math.max(1, Math.floor(filtru.pagina ?? 1));
  const de_la = (pagina - 1) * JURNAL_PE_PAGINA;

  let q = admin.from("emag_request_log")
    .select("id, created_at, metoda, cale, status, verdict, durata_ms, emag_ids, mesaje, eroare, corelatie",
      { count: "exact" })
    .eq("business_id", businessId);

  /* ⚠ `neq`, nu o listă de verdicte rele. O listă ar fi rămas în urmă la primul verdict
     nou — și verdictul nou e tocmai cel despre care nimeni nu știe încă nimic. */
  if (filtru.doarProbleme) q = q.neq("verdict", "reusit");
  if (filtru.fir) q = q.eq("corelatie", filtru.fir);
  /* ⚠ `contains` pe tabloul de id-uri, care are index GIN. Fără el, căutarea după o
     ofertă ar fi citit tabelul întreg. */
  if (filtru.emagId != null && Number.isFinite(filtru.emagId)) {
    q = q.contains("emag_ids", [filtru.emagId]);
  }

  const { data, count, error } = await q
    .order("created_at", { ascending: false })
    .range(de_la, de_la + JURNAL_PE_PAGINA - 1);

  if (error) return { error: error.message };

  type Rand = {
    id: string; created_at: string; metoda: string; cale: string; status: number;
    verdict: string; durata_ms: number | null; emag_ids: number[] | null;
    mesaje: unknown; eroare: string | null; corelatie: string | null;
  };

  const randuri: RandJurnalEcran[] = ((data ?? []) as Rand[]).map((r) => ({
    id: r.id,
    cand: r.created_at,
    metoda: r.metoda,
    cale: r.cale,
    status: r.status,
    verdict: r.verdict,
    verdictEticheta: ETICHETA_VERDICT[r.verdict] ?? r.verdict,
    durataMs: r.durata_ms,
    emagIds: Array.isArray(r.emag_ids) ? r.emag_ids : [],
    /* ⚠ Mesajele lor pleacă spre ecran NEATINSE. Un rezumat scris de noi ar fi pierdut
       exact câmpul și valoarea care spun ce e de reparat. */
    mesaje: Array.isArray(r.mesaje) ? (r.mesaje as unknown[]).filter((m): m is string => typeof m === "string") : [],
    eroare: r.eroare,
    fir: r.corelatie,
  }));

  return { randuri, total: count ?? 0, pagina, pePagina: JURNAL_PE_PAGINA };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CENTRUL PROBLEMELOR (§64)
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Câte rânduri se citesc ca să se facă grupele din text liber.
 *
 * ⚠ SE MĂRGINEȘTE, ȘI SE SPUNE PE ECRAN CÂND S-A ATINS MARGINEA.
 *
 * Un catalog cu zeci de mii de oferte cu probleme ar fi însemnat zeci de mii de
 * rânduri citite la fiecare deschidere a panoului. Dar o margine TĂCUTĂ e mai rea
 * decât una lată: „3 grupuri” calculat din primele 1000 de rânduri dintr-un catalog
 * de 40.000 arată exact ca adevărul, și nu e.
 *
 * ⚠ Numărătorile pe stările de validare NU trec pe aici: ele sunt `count` exacte, pe
 * index, fără să citească niciun rând.
 */
const PROBLEME_MAXIM_RANDURI = 1000;

export interface CentruProblemeEcran {
  grupuri: GrupProbleme[];
  /** ⚠ Adevărat când grupele din text s-au făcut dintr-o parte, nu din tot. */
  taiat: boolean;
  /** Câte oferte au fost citite ca să se facă grupele din text. */
  citite: number;
}

/**
 * Ce e stricat, adunat pe feluri, ca să se repare o dată în loc de o sută.
 *
 * ═══ ⚠ TREI SURSE, CARE NU SE REPARĂ ÎN ACELAȘI LOC ═══
 *
 *   `emag`     — ei au respins ceva. Se repară în fișa produsului.
 *   `edinio`   — n-am putut trimite: lipsește ceva la noi.
 *   `legatura` — n-am ajuns la ei. Se reia singur; n-ai ce repara.
 *
 * Amestecate, comerciantul ar fi căutat în panoul greșit. De aceea sursa desparte
 * grupele chiar și când textul e identic.
 */
export async function centrulProblemelorEmag(
  businessId: string,
): Promise<CentruProblemeEcran | { error: string }> {
  const g = await guard("integrari.vede", businessId);
  if ("error" in g) return { error: g.error };

  const admin = createAdminClient();

  /*
   * ⚠ NUMĂRĂTORI EXACTE pentru stările de validare, nu rânduri citite și numărate în
   * JavaScript. PostgREST taie tăcut la 1000: un magazin cu 4000 de oferte respinse
   * ar fi văzut „1000” și ar fi crezut că restul sunt în regulă.
   */
  const stariRele = Object.keys(VALIDARE_RA).map(Number);
  const numaratori = await Promise.all(stariRele.map((s) =>
    admin.from("emag_offers").select("*", { count: "exact", head: true })
      .eq("business_id", businessId).eq("validation_status", s)
      .then((r) => ({ stare: s, cate: r.count ?? 0 }))));

  /* Textul liber: al lor (`doc_errors`) și al nostru (`error`). */
  /*
   * ═══ ⚠ UN PANOU DE NECAZURI CARE IESE GOL LA O CADERE E CEL MAI RAU DINTRE TOATE ═══
   *
   * Citite orbeste, cele doua liste de mai jos ies goale la o pana a bazei — iar ecranul
   * scrie atunci „nu e nimic de reparat" unui magazin care are 152 de oferte respinse.
   *
   * Un raspuns increzator si fals, chiar in locul in care comerciantul vine sa afle
   * adevarul. Mai bine o eroare limpede decat o liniste mincinoasa.
   */
  const { data: randuri, error: eRanduri } = await admin.from("emag_offers")
    .select("emag_id, doc_errors, issues, error, deriva")
    .eq("business_id", businessId)
    .or("error.not.is.null,deriva.not.is.null,doc_errors.neq.[],issues.neq.[]")
    .order("updated_at", { ascending: false })
    .limit(PROBLEME_MAXIM_RANDURI);

  /* Elementele abandonate din coadă: n-au ajuns niciodată la eMAG. */
  const { data: abandonate, error: eAbandonate } = await admin.from("emag_sync_queue")
    .select("last_error, op")
    .eq("business_id", businessId)
    .not("abandonat_la", "is", null)
    .limit(PROBLEME_MAXIM_RANDURI);

  /*
   * ═══ COMENZI CU LINII NELEGATE: MARFA VANDUTA FARA SCADERE DE STOC ═══
   *
   * Legarea se refuza anume cand cei doi martori nu se potrivesc — o linie legata GRESIT
   * scade stocul altui produs, si aia nu se mai vede niciodata. Refuzul e bun; tacerea nu:
   * comanda intra, se vede, se factureaza si se expediaza, iar magazinul si celelalte canale
   * vand mai departe ce tocmai a plecat din depozit.
   *
   * ⚠ Se citesc numai comenzile din ultimele 30 de zile: una veche de un an n-are ce sa mai
   * repare nimeni, iar lista de probleme e despre ce se poate face ACUM.
   */
  const acum30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: comenziEmag, error: eComenzi } = await admin.from("orders")
    .select("order_number, items")
    .eq("business_id", businessId)
    .like("order_number", "EMAG-%")
    .gte("created_at", acum30)
    .order("created_at", { ascending: false })
    .limit(PROBLEME_MAXIM_RANDURI);

  if (eRanduri || eAbandonate || eComenzi) {
    return { error: "Lista de probleme nu s-a putut citi. Reîncarcă pagina." };
  }

  const necazuri: Necaz[] = [];

  for (const n of numaratori) {
    if (n.cate === 0) continue;
    /* ⚠ Numărul se POARTĂ, nu se numără element cu element. Un magazin cu patruzeci de
       mii de oferte respinse ar fi cerut altfel un tablou de patruzeci de mii de
       elemente identice, construit în memorie doar ca gruparea să numere până acolo.
       Nu se ține niciun id: n-am citit rândurile, și tocmai de aia numărătorile sunt
       ieftine — dar starea are deja filtrul ei în lista de oferte. */
    necazuri.push({
      sursa: "emag",
      cheie: `validare:${n.stare}`,
      titlu: VALIDARE_RA[n.stare],
      mesaj: VALIDARE_RA[n.stare],
      cate: n.cate,
    });
  }

  type RandProblema = {
    emag_id: number; doc_errors: unknown; issues: unknown; error: string | null; deriva: unknown;
  };
  for (const r of (randuri ?? []) as RandProblema[]) {
    for (const m of normalizeazaDocErrors(r.doc_errors)) {
      necazuri.push({ sursa: "emag", mesaj: m, emagId: r.emag_id });
    }
    /* ⚠ `issues` sunt ce am găsit NOI în fișa produsului (§19), nu ce spun ei. De
       aceea sursa e `edinio`: se repară în fișă, nu în panoul eMAG. */
    for (const m of normalizeazaDocErrors(r.issues)) {
      necazuri.push({ sursa: "edinio", mesaj: m, emagId: r.emag_id });
    }
    if (r.error) necazuri.push({ sursa: "edinio", mesaj: r.error, emagId: r.emag_id });

    /* ⚠ Numai derivele la care S-A RENUNȚAT. Cele care încă se repară singure nu sunt
       de făcut nimic cu ele — puse aici, ar fi umplut centrul cu treabă care se face
       singură, și l-ar fi făcut pe om să nu se mai uite. */
    const d = citesteMemoriaDerivei(r.deriva);
    if (d?.renuntatLa) {
      necazuri.push({
        sursa: "emag",
        cheie: "deriva-nereparata",
        titlu: "eMAG nu acceptă prețul sau stocul pe care îl trimitem",
        mesaj: d.campuri.map((c) => `${c.camp}: la tine ${c.laNoi}, pe eMAG ${c.laEi}`).join(" · "),
        emagId: r.emag_id,
      });
    }
  }

  for (const a of (abandonate ?? []) as { last_error: string | null; op: string }[]) {
    if (!a.last_error) continue;
    /* ⚠ Sursa e `edinio`: un element abandonat n-a mai ajuns la ei deloc. Pus pe
       `emag`, omul ar fi căutat reparația în panoul lor, unde nu e nimic de găsit. */
    necazuri.push({ sursa: "edinio", mesaj: a.last_error });
  }

  /*
   * ═══ ⚠ CE OFERTE SUNT LEGATE STRAMB (26.08.2026) ═══
   *
   * O linie nelegata spune „stocul n-a scazut", dar nu spune DE CE. Iar masurat pe primele
   * patru comenzi eMAG reale, toate patru aveau linia nelegata — deci nu e un caz rar, e
   * regula. Cauza s-a vazut abia punand alaturi trei nume:
   *
   *   oferta 158        la ei „Set protectie jante AVEX"   la noi „Calibra Dog EN Energy"
   *   oferta 433        la ei „Calibra Dog Life"           in comanda „Vas wc Mondial"
   *   oferta 50014810   la ei „Josera Active"              la noi „Josera Adult Ctive"
   *
   * Primele doua sunt legaturi GRESITE: id-ul lor s-a reciclat, iar randul nostru arata spre
   * alt produs. Acolo refuzul de legare a APARAT stocul — legata, comanda de vas de WC ar fi
   * scazut hrana pentru caini. A treia e aceeasi marfa, doar codurile difera.
   *
   * ⚠ De-aia mesajul numeste acum cele doua nume. Fara ele, comerciantul stie doar ca ceva
   * n-a mers; cu ele, vede dintr-o privire care oferta e legata de alt produs si o poate
   * relega.
   */
  const numeOferte = new Map<number, { la_ei: string | null; al_nostru: string | null }>();
  const idLor = new Set<number>();
  for (const o of (comenziEmag ?? []) as { items: unknown }[]) {
    const linii = Array.isArray(o.items) ? o.items as { product_id?: unknown; emag_product_id?: unknown }[] : [];
    for (const l of linii) {
      if (l?.product_id) continue;
      const id = Number(l?.emag_product_id);
      if (Number.isFinite(id)) idLor.add(id);
    }
  }
  if (idLor.size > 0) {
    const { data: oferte } = await admin.from("emag_offers")
      .select("emag_id, nume_emag, products(name)")
      .eq("business_id", businessId).in("emag_id", [...idLor].slice(0, 200));
    for (const r of (oferte ?? []) as { emag_id: number; nume_emag: string | null; products: { name?: string } | null }[]) {
      numeOferte.set(r.emag_id, { la_ei: r.nume_emag ?? null, al_nostru: r.products?.name ?? null });
    }
  }

  for (const o of (comenziEmag ?? []) as { order_number: string; items: unknown }[]) {
    const linii = Array.isArray(o.items) ? o.items as { product_id?: unknown; name?: unknown; emag_product_id?: unknown }[] : [];
    const nelegate = linii.filter((l) => !l?.product_id);
    if (nelegate.length === 0) continue;
    /* ⚠ Sursa e `edinio`: reparatia e la noi — produsul trebuie legat de oferta, ori stocul
       corectat de mana. In panoul eMAG nu e nimic de gasit. */
    necazuri.push({
      sursa: "edinio",
      cheie: "linie-nelegata",
      titlu: "Comenzi la care stocul NU a scăzut",
      mesaj:
        `${o.order_number}: `
        + nelegate.map((l) => {
          const nume = String(l?.name ?? "produs necunoscut");
          const p = numeOferte.get(Number(l?.emag_product_id));
          /* ⚠ Numai cand chiar avem oferta si numele DIFERA: pus mereu, randul ar fi devenit
             lung si nimeni nu l-ar mai fi citit. */
          if (p?.al_nostru && p.la_ei && p.al_nostru.trim().toLowerCase() !== p.la_ei.trim().toLowerCase()) {
            return `${nume} (oferta e legată la tine de „${p.al_nostru}”, dar pe eMAG e „${p.la_ei}”)`;
          }
          return nume;
        }).join(", ")
        + ". Stocul a rămas neatins. Apasă „" + BUTON_ADU_OFERTELE + "” ca să refacem legătura.",
    });
  }

  const citite = (randuri ?? []).length;
  return {
    grupuri: grupeaza(necazuri),
    taiat: citite >= PROBLEME_MAXIM_RANDURI,
    citite,
  };
}

/**
 * Cheamă curierul să ridice marfa de la client (§53).
 *
 * ═══ ⚠ TOATE PIEDICILE SE VERIFICĂ ÎNAINTE DE ORICE CERERE ═══
 *
 * Un AWB emis cheamă curierul și se plătește. Deci hotărârea „se poate?” e o funcție
 * curată, probată (`poateAwbRetur`), și se ia din datele pe care le avem deja — nu
 * din răspunsul lor, și nu după ce am ars o cerere din cele 3 pe secundă.
 *
 * ⚠ Ecranul arată butonul doar când `poateAwbRetur` spune da. Verificarea de aici NU
 * e o dublură: ecranul poate fi vechi de câteva minute, iar între timp returul își
 * poate schimba starea sau poate primi un AWB de la ei.
 */
export async function emiteAwbReturEmag(
  businessId: string,
  emagRmaId: number,
): Promise<{ numar: string | null; deja: boolean } | { error: string }> {
  const g = await guard("retururi.gestioneaza", businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  const { data: randRma, error: eRma } = await admin.from("emag_rma")
    .select("order_id, emag_order_id, request_status, awbs, raw")
    .eq("business_id", businessId).eq("emag_rma_id", emagRmaId).maybeSingle();

  /* ⚠ „N-AM PUTUT INTREBA" NU E „NU EXISTA" (25.08.2026). PostgREST intoarce
     `{ data: null, error }` la un refuz, deci fara `error` o cadere a bazei iesea pe
     acelasi drum ca lipsa randului — si omul primea un motiv fals. Nu se emite nimic
     gresit in niciunul dintre cazuri (garzile de mai jos tin), dar un motiv neadevarat
     il trimite sa caute unde nu e. Vezi `mesajul numeste butonul adevarat`. */
  if (eRma) return { error: "Baza de date nu a răspuns. Încearcă din nou peste puțin." };
  const rma = randRma as {
    order_id: string | null; emag_order_id: number | null;
    request_status: number | null; awbs: unknown; raw: unknown;
  } | null;
  if (!rma) return { error: "Returul nu a fost găsit." };

  const brutRma = (rma.raw ?? {}) as {
    pickup_method?: number; pickup_locality_id?: number;
    customer_name?: string; customer_phone?: string;
  };

  /* Adresa clientului vine din COMANDĂ: returul poartă doar localitatea, nu strada. */
  const { data: randComanda, error: eComandaRma } = rma.order_id
    ? await admin.from("emag_orders").select("raw")
        .eq("business_id", businessId).eq("order_id", rma.order_id).maybeSingle()
    : { data: null, error: null };

  /* ⚠ AICI CADEREA E MAI VICLEANA DECAT LA CELELALTE: fara `error`, o citire picata dadea
     `strada` goala, iar refuzul venea de la `poateAwbRetur` cu motivul „nu are strada" —
     adica o vina pusa pe datele clientului pentru o pana a bazei noastre. Nu se emitea un
     AWB gresit (garda tine), dar comerciantul ar fi umblat sa repare o adresa buna. */
  if (eComandaRma) return { error: "Baza de date nu a răspuns. Încearcă din nou peste puțin." };

  const brutComanda = ((randComanda as { raw?: unknown } | null)?.raw ?? {}) as {
    customer?: Record<string, string | number | undefined>;
  };
  const cl = (brutComanda.customer ?? {}) as Record<string, string | number | undefined>;
  const strada = String(cl.shipping_street ?? "").trim();

  const verdict = poateAwbRetur({
    pickupMethod: brutRma.pickup_method,
    stare: rma.request_status,
    awbs: rma.awbs,
    emagOrderId: rma.emag_order_id,
    pickupLocalityId: brutRma.pickup_locality_id,
    localitateComanda: Number(cl.shipping_locality_id) || null,
    areStrada: strada.length > 0,
  });
  if (!verdict.se_poate) return { error: verdict.motiv };
  if (!rma.order_id) return { error: "Returul nu e legat de o comandă din Edinio." };

  /*
   * ⚠ Numele și telefonul din RETUR, nu din comandă: clientul poate da alt contact
   * pentru ridicare decât cel de la livrare. Strada nu e în retur, deci aceea rămâne din
   * comandă — și tocmai de aia `poateAwbRetur` verifică localitatea mai sus.
   *
   * ⚠ Iar `locality_id` se și TRIMITE acum, nu doar se verifică: e obligatoriu la ei și
   * lipsea din amândouă încărcăturile de AWB. Vezi `participantAwb`.
   */
  const expeditor = participantAwb({
    name: brutRma.customer_name || cl.name,
    contact: brutRma.customer_name || cl.name,
    phone1: brutRma.customer_phone || cl.shipping_phone || cl.phone_1,
    street: strada,
    localityId: brutRma.pickup_locality_id ?? cl.shipping_locality_id,
    zipcode: cl.shipping_postal_code,
  });
  if (expeditor.fel === "lipseste") return { error: expeditor.mesaj };

  /*
   * ⚠ TIP 2 LA `contPotrivit`, nu 1. Conturile de curier au `courier_account_type`:
   * 1 = numai RMA, 2 = numai comenzi, 3 = amândouă. Un cont de livrare trimis pentru o
   * ridicare e refuzat, iar mesajul lor vorbește despre cont, nu despre tip —
   * comerciantul ar fi căutat greșeala în altă parte.
   */
  const conturi = await citesteConturiCurier(ctx.auth);
  if (isEmagError(conturi)) return { error: conturi.error };
  const cont = contPotrivit(
    (Array.isArray(conturi.data) ? conturi.data : []) as EmagContCurier[],
    2, { fel: "oricare" }, ctx.config.courier_account_id ?? null,
  );
  if (cont == null) {
    return { error: "Niciun cont de curier eMAG potrivit pentru ridicări. Verifică-le în contul tău eMAG." };
  }

  const rez = await emiteAwb(admin, ctx, {
    orderId: rma.order_id,
    emagOrderId: verdict.emagOrderId,
    emagRmaId,
    fel: 2,
    awb: {
      /* Vezi `expeditor` mai sus: se verifica INAINTE de cerere. */
      /*
       * ═══ ⚠ SENSUL E INVERS FAȚĂ DE LIVRARE ═══
       *
       * La retur, marfa pleacă DE LA client CĂTRE noi. Deci clientul e `sender` și noi
       * suntem `receiver`. Copiat din emiterea de livrare fără să se întoarcă sensul,
       * curierul ar fi plecat din depozitul nostru către client cu un colet gol — și
       * s-ar fi plătit oricum.
       */
      sender: expeditor.participant,
      receiver: { address_id: ctx.config.pickup_address_id },
      is_oversize: 0,
      envelope_number: 0,
      parcel_number: 1,
      /* ⚠ ZERO. La o ridicare nu se încasează nimic de la client; un ramburs copiat din
         comandă i-ar fi cerut banii a doua oară, la ușă, pentru marfa pe care o dă înapoi. */
      cod: 0,
      courier_account_id: cont,
    },
  });

  if (rez.fel === "esec") return { error: rez.mesaj };
  revalidatePath(FEATURE_PATH);
  return { numar: rez.numar, deja: rez.fel === "deja" };
}

/**
 * Aduce comenzile vechi din eMAG, marcate ca istoric (§87).
 *
 * ═══ ⚠ NU SCADE STOC SI NU EMITE FACTURI ═══
 *
 * O comanda de acum trei luni si-a miscat marfa atunci si a fost facturata atunci.
 * Repetate, stocul ar fi ajuns pe minus in cateva secunde, iar facturile duplicate ar
 * fi plecat la ANAF cu serii noi — raul cel mai greu de desfacut din toate.
 *
 * Vezi `OptiuniIngest.istoric`: hotararea e acolo, langa efectele pe care le opreste.
 *
 * ⚠ Cursorul sincronizarii NU se atinge. Importul merge INAPOI; mutat de el,
 * cronul ar fi recitit un trimestru la fiecare minut, sau ar fi sarit peste comenzile
 * dintre timp.
 */
export async function importaIstoricEmag(
  businessId: string,
  zile: number,
): Promise<RezultatIstoric | { error: string }> {
  const g = await guard("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  /* ⚠ Fir propriu (§66): un import de istoric face zeci de cereri, iar amestecate cu
     ale cronului n-ar mai fi putut fi urmarite. */
  const r = await cuFir(firNou("istoric"), () => aduIstoricul(admin, ctx, zile));

  revalidatePath(FEATURE_PATH);
  revalidatePath("/dashboard/orders");
  return r;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CAMPANIILE (§56, §57)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RezultatPropunereEcran {
  propuse: number;
  /** Ofertele sărite, cu motivul. ⚠ Se arată; sărite tăcut, nimeni n-ar afla. */
  sarite: { emagId: number; motiv: string }[];
  /**
   * S-au citit primele N oferte si atat, fiindca magazinul are mai multe.
   *
   * ⚠ SE ARATA. Un plafon tacut face ca raportul „1000 propuse” sa semene cu „toate
   * propuse", iar comerciantul afla ca jumatate din catalog a ramas afara din campanie
   * abia cand se uita in panoul lor.
   */
  atinsPlafonul?: number;
}

/** Câte oferte se propun dintr-o apăsare. ⚠ Loturi de 50, deci 20 de cereri. */
const OFERTE_PE_PROPUNERE = 1000;

/**
 * Propune ofertele magazinului într-o campanie eMAG.
 *
 * ═══ ⚠ NUMĂRUL CAMPANIEI SE IA DIN PANOUL LOR ═══
 *
 * Căutat în tot OpenAPI-ul lor: nu există nicio rută care să listeze campaniile. Deci
 * nu se poate face un meniu, iar comerciantul trebuie să copieze numărul. E scris pe
 * ecran ca atare — altfel ar căuta o listă care nu poate exista.
 *
 * ═══ ⚠ SE PROPUN DOAR OFERTELE CARE CHIAR SE VÂND ═══
 *
 * O ofertă în validare, respinsă sau retrasă n-are ce căuta într-o campanie: eMAG o
 * refuză, iar refuzul contează la ei. Se filtrează aici, nu acolo.
 */
export async function propuneInCampanieEmag(
  businessId: string,
  cerere: { campaignId: number; reducere: number; stocMaxim?: number | null; maxPeComanda?: number | null },
): Promise<RezultatPropunereEcran | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  /* ⚠ Piedicile se ridică ÎNAINTE de orice cerere: mesajele lor vorbesc despre câmpuri,
     iar un `campaign_id` greșit întoarce ceva ce nu spune „nu există campania asta”. */
  const piedica = cePiedicaAreCampania(cerere);
  if (piedica) return { error: piedica };

  const iesire = iesireEmag();
  if (iesire.eroare) return { error: iesire.eroare };

  const admin = createAdminClient();
  const ctx = await loadEmagContext(admin, businessId);
  if (!ctx) return { error: "Contul eMAG nu este conectat." };

  /*
   * ═══ ⚠ PREȚUL ȘI STOCUL VIN DIN `oferteUsoare`, NU DIN `products` ═══
   *
   * Prima formă lua `products.price` și `products.stock_quantity` pentru TOATE
   * rândurile, inclusiv cele cu `variant_title`. Adică prețul PRODUSULUI pentru
   * fiecare variantă.
   *
   * Costul, măsurat pe date reale: la produsele venite din importul eMAG,
   * `products.price` e ANUME cel mai MIC dintre combinații — vezi `import-produse.ts`,
   * unde fișa spune „de la X lei”. Deci un produs cu S la 100 și XXL la 300 are
   * `price = 100`, iar o campanie de −20% ar fi trimis XXL cu 65,57 lei net în loc de
   * 198,35. Se vinde XXL la o treime din preț.
   *
   * Și mai rău: `post_campaign_sale_price` primea același preț greșit — deci după
   * campanie eMAG ar fi lăsat XXL definitiv la prețul lui S. eMAG acceptă tot: sunt
   * numere valide, în schema lor. Niciun mesaj, nicăieri.
   *
   * ⚠ Se folosește CHIAR funcția care trimite. Aceeași regulă ca la derivă: un calcul
   * paralel al prețului rămâne în urmă la prima schimbare, iar aici „în urmă” înseamnă
   * marfă vândută sub cost.
   */
  /*
   * ═══ ⚠ CU `order`, SI CU TRUNCHIEREA SPUSA (audit 24.08.2026) ═══
   *
   * Forma dinainte avea `.limit(1000)` si niciun `order`. Doua lucruri rele deodata:
   *
   *   1. FEREASTRA ERA LA VOIA BAZEI. PostgREST intoarce o mie de randuri, dar care
   *      o mie nu se stie si difera intre rulari. Adica ce produse intra in campanie
   *      se hotara la intamplare — iar campania e o hotarare comerciala.
   *   2. TRUNCHIEREA ERA TACUTA. Magazinul din ziua auditului are 3.754 de oferte.
   *      Doua mii sapte sute cincizeci si patru ramaneau afara, iar ecranul spunea
   *      „1000 propuse” — un raport care arata a izbanda.
   *
   * Aceeasi regula ca la reconciliere si la feedul de stocuri: verdictul se citeste
   * din ce s-a potrivit, iar ce n-a incaput se SPUNE.
   */
  /* ⚠ Lista goala inseamna „n-ai nicio ofertă de propus", si asta e o hotarare. O citire
     picata n-are voie s-o ia in locul comerciantului. */
  const { data: randuri, error: eOferte } = await admin.from("emag_offers")
    .select("emag_id, variant_title, product_id")
    .eq("business_id", businessId)
    .eq("status", "live" satisfies StareOferta)
    .eq("auto_sync", true)
    .not("product_id", "is", null)
    .order("emag_id", { ascending: true })
    .limit(OFERTE_PE_PROPUNERE);

  if (eOferte) return { error: "Ofertele nu s-au putut citi. Încearcă din nou." };

  type Rand = { emag_id: number; variant_title: string | null; product_id: string | null };
  const brute = (randuri ?? []) as Rand[];

  /* Ofertele se grupează pe produs: prețul unei variante se naște din combinația ei. */
  const peProdus = new Map<string, Rand[]>();
  for (const r of brute) {
    if (!r.product_id) continue;
    const lista = peProdus.get(r.product_id);
    if (lista) lista.push(r); else peProdus.set(r.product_id, [r]);
  }

  const oferte: OfertaPentruCampanie[] = [];
  for (const bucata of bucatiDeIduri([...peProdus.keys()])) {
    const { data: produse, error: eProduse } = await admin.from("products")
      .select("id, name, description, price, compare_at_price, images, category, sku, weight_grams, stock_quantity, is_active, page_sections")
      .eq("business_id", businessId).in("id", bucata);
    if (eProduse) return { error: eProduse.message };

    for (const produs of (produse ?? []) as ProdusDeCartografiat[]) {
      const aleLui = peProdus.get(produs.id) ?? [];
      const amTrimite = oferteUsoare(
        produs,
        magazinDin(ctx, produs),
        aleLui.map((r) => ({ variant_title: r.variant_title, emag_id: r.emag_id })),
      );
      for (const o of amTrimite) {
        /* `sale_price` de acolo e DEJA fără TVA — chiar valoarea care pleacă la eMAG. */
        if (o.sale_price == null) continue;
        oferte.push({
          emagId: o.id,
          pretNet: o.sale_price,
          stoc: o.stock?.[0]?.value ?? 0,
        });
      }
    }
  }

  if (oferte.length === 0) {
    return { error: "N-ai nicio ofertă care se vinde pe eMAG. Publică întâi produsele." };
  }

  const { propuneri, sarite } = pregatestePropunerile(oferte, cerere);
  if (propuneri.length === 0) {
    return { error: "Nicio ofertă nu poate intra în campanie. Verifică stocurile și prețurile." };
  }

  /* ⚠ Fir propriu (§66): o propunere face zeci de cereri în loturi de 50. */
  const r = await cuFir(firNou("campanie"), () => propuneOferte(ctx, propuneri));
  if (r.fel === "esec") return { error: r.mesaj };

  revalidatePath(FEATURE_PATH);
  /* ⚠ Plafonul atins inseamna ca au mai fost oferte pe care nici nu le-am citit. */
  return {
    propuse: propuneri.length,
    sarite,
    ...(brute.length >= OFERTE_PE_PROPUNERE ? { atinsPlafonul: OFERTE_PE_PROPUNERE } : {}),
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CE ȚI-A FACTURAT eMAG (§89)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface FacturiLorEcran {
  facturi: FacturaEcran[];
  totaluri: TotalPeCategorie[];
  /** Monedele întâlnite. ⚠ Nu se adună între ele; se spune când sunt mai multe. */
  monede: string[];
  /**
   * `true` când n-am putut aduna TOATE facturile din perioadă.
   *
   * ⚠ Fără steagul ăsta, un total incomplet arată identic cu unul complet — chiar
   * greșeala care se repară aici, doar cu alt număr de pagini. Pe un ecran de costuri,
   * asta împinge prețurile în jos și nimic nu spune de ce.
   */
  partial: boolean;
  /** Câte facturi spun EI că sunt în perioadă. */
  dinCate: number;
}

/**
 * Câte facturi se cer pe pagină.
 *
 * ⚠ ERA 100, ȘI SE CEREA O SINGURĂ PAGINĂ (îndreptat 24.08.2026)
 *
 * Comentariul spunea „o sută acoperă un an”. Nu acoperă: eMAG emite facturi de comision,
 * de servicii, de storno, mai multe pe lună. Pe „Ultimul an”, tot ce trecea de a 100-a
 * factură pur și simplu nu se aduna — iar rezultatul arăta identic cu unul corect.
 *
 * ⚠ CE COSTĂ: e chiar ecranul care spune „cât te costă eMAG”, scris ca să dea fapte, nu
 * estimări. Un cost subestimat împinge prețurile în jos. Toate celelalte rute paginate
 * din integrare se parcurg până la capăt; facturile erau singura excepție.
 *
 * 1000 e maximul lor pe ruta asta, scris în schemă. Cu el, un an încape de obicei într-o
 * cerere, iar paginarea de dedesubt e plasa pentru cine are mai multe.
 */
const FACTURI_PE_CERERE = 1000;

/**
 * Câte pagini se cer cel mult.
 *
 * ⚠ Un plafon, nu o limită așteptată: la 1000 pe pagină, zece pagini înseamnă zece mii de
 * facturi într-un an. Există ca bucla să nu poată deveni infinită dacă `total_results`
 * vine altfel decât credem — răspunsul lor nu e în schema lor, iar ziua în care
 * `ownership` a venit `boolean` a arătat cât valorează o presupunere.
 */
const PAGINI_FACTURI_MAXIM = 10;

/**
 * Facturile pe care ți le-a emis eMAG.
 *
 * ═══ ⚠ DE CE DIN FACTURILE LOR, ȘI NU DINTR-UN TABEL DE COMISIOANE ═══
 *
 * Căutat în tot OpenAPI-ul lor: NU există nicio rută care să spună cât e comisionul pe
 * o categorie. Un tabel de procente ținut de noi ar îmbătrâni tăcut și ar arăta sume
 * care nu se potrivesc cu extrasul de cont — cel mai prost fel de a greși cu bani.
 *
 * Facturile lor sunt fapte.
 *
 * ═══ ⚠ MARJA NU SE POATE SOCOTI, ȘI SE SPUNE PE ECRAN ═══
 *
 * Marja cere prețul de ACHIZIȚIE, iar `products` n-are nicio coloană de cost —
 * verificat. „Încasări minus comision” nu e marjă; arătată drept marjă, comerciantul
 * ar fi luat hotărâri de preț pe un număr care nu înseamnă ce scrie pe el.
 */
export async function facturileEmag(
  businessId: string,
  luni = 3,
): Promise<FacturiLorEcran | { error: string }> {
  const c = await contextPentruCitire("integrari.vede", businessId);
  if ("error" in c) return c;

  const acum = new Date();
  const de = new Date(acum);
  de.setMonth(de.getMonth() - Math.max(1, Math.min(Math.floor(luni) || 1, 24)));

  const zi = (d: Date) => d.toISOString().slice(0, 10);

  /* ⚠ Numele categoriilor și facturile se cer împreună: fără nume, ecranul ar fi arătat
     coduri („FC”, „FT”) pe care nu le știe nimeni. O cerere în plus, o dată. */
  const [categorii, primaPagina] = await Promise.all([
    citesteCategoriiFacturi(c.auth),
    citesteFacturi(c.auth, {
      date_start: zi(de),
      date_end: zi(acum),
      itemsPerPage: FACTURI_PE_CERERE,
      currentPage: 1,
    }),
  ]);

  if (isEmagError(primaPagina)) return { error: primaPagina.error };

  /* ⚠ O cădere la CATEGORII nu oprește nimic: se arată codurile lor, care sunt tot
     adevărul, doar mai scurt. Facturile sunt partea care contează. */
  const nume = isEmagError(categorii) ? {} : numeleCategoriilor(categorii.data);

  const facturi = facturileLorPentruEcran(primaPagina.data, nume);

  /*
   * ═══ ⚠ SE MERGE PÂNĂ LA CAPĂT, CA PE TOATE CELELALTE RUTE (24.08.2026) ═══
   *
   * Se cerea o singură pagină, fără `currentPage` și fără să se uite la `total_results`.
   * Tot ce trecea de prima pagină nu se aduna, iar rezultatul arăta la fel de credibil.
   *
   * ⚠ Pe ecranul ăsta comerciantul își socotește prețurile. Un cost subestimat le împinge
   * în jos, și nimic nu i-ar fi spus.
   */
  const cate = intregDeLaEi((primaPagina.data as { total_results?: unknown })?.total_results);
  if (cate != null && cate > facturi.length) {
    const pagini = Math.min(Math.ceil(cate / FACTURI_PE_CERERE), PAGINI_FACTURI_MAXIM);
    for (let p = 2; p <= pagini; p++) {
      const urm = await citesteFacturi(c.auth, {
        date_start: zi(de),
        date_end: zi(acum),
        itemsPerPage: FACTURI_PE_CERERE,
        currentPage: p,
      });
      /*
       * ⚠ O pagină picată OPREȘTE, dar nu aruncă ce s-a strâns. Iar `partial` merge pe
       * ecran: un total incomplet arătat drept complet e chiar greșeala care se repară
       * aici, doar cu alt număr de pagini.
       */
      if (isEmagError(urm)) break;
      const bucata = facturileLorPentruEcran(urm.data, nume);
      if (bucata.length === 0) break;
      facturi.push(...bucata);
    }
  }

  /* ⚠ Se spune când NU s-a putut aduna tot: plafonul atins, sau o pagină care n-a venit. */
  const partial = cate != null && facturi.length < cate;
  const monede = [...new Set(facturi.map((f) => f.moneda).filter(Boolean))];

  return { facturi, totaluri: adunaPeCategorii(facturi), monede, partial, dinCate: cate ?? facturi.length };
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE CARE NU-S ÎNCĂ PE eMAG
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ProdusDePublicat {
  id: string;
  nume: string;
  sku: string | null;
  categorie: string | null;
  /** ⚠ Fără categorie mapată, publicarea e refuzată. Se arată, nu se ascunde. */
  categorieMapata: boolean;
  pret: number;
  stoc: number;
  /**
   * Marca, din `page_sections.google.brand`.
   *
   * ⚠ SE ARATA SI CAND LIPSESTE, si de-aia e in lista: eMAG cere marca la ORICE produs nou
   * (`ceLipseste`), iar fara ea publicarea se opreste. Pana acum omul afla asta din mesaj si
   * trebuia sa deschida fisa produsului ca s-o scrie — pentru un camp de un cuvant.
   */
  marca: string | null;
}

export interface ListaDePublicat {
  produse: ProdusDePublicat[];
  total: number;
  pagina: number;
  pePagina: number;
  /** Categoriile magazinului, cu semn dacă sunt legate de eMAG. */
  categorii: { nume: string; mapata: boolean; cate: number }[];
}

const DE_PUBLICAT_PE_PAGINA = 50;

/**
 * Produsele din catalog care n-au încă nicio ofertă pe eMAG.
 *
 * ═══ ⚠ DE CE ARE NEVOIE DE UN ECRAN AL LOR ═══
 *
 * Lista de oferte arată doar ce EXISTĂ deja pe eMAG. Un produs nepublicat nu apare
 * nicăieri în ecranele eMAG — deci nu există niciun loc din care să-l trimiți.
 *
 * Pentru un catalog care n-a fost niciodată acolo, asta însemna că nu exista NICIO
 * cale în masă. Măsurat: 1353 de produse, 0 oferte, niciun drum.
 *
 * ⚠ Se citesc produsele care NU au rând în `emag_offers`, nu cele „fără ofertă activă”.
 * Un produs retras rămâne cu rândul lui (eMAG n-are ștergere de oferte), iar arătat
 * aici ar fi fost republicat de cineva care credea că nu e acolo.
 */
export async function produseDePublicatEmag(
  businessId: string,
  filtru: { categorie?: string; cautare?: string; pagina?: number } = {},
): Promise<ListaDePublicat | { error: string }> {
  const g = await guard(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  const admin = createAdminClient();
  const harta = config.category_map ?? {};

  /*
   * ⚠ Id-urile ofertelor se citesc INTEGRAL, cu `fetchAllRowsStrict`. PostgREST taie
   * tăcut la 1000: cu o simplă interogare, un magazin cu 4000 de oferte ar fi văzut
   * 3000 de produse „nepublicate” care sunt de fapt pe eMAG — și le-ar fi publicat a
   * doua oară.
   */
  const randuriOferte = await fetchAllRowsStrict<{ product_id: string | null }>(
    "emag.dePublicat", (from, to) =>
      admin.from("emag_offers").select("product_id")
        .eq("business_id", businessId).not("product_id", "is", null)
        .order("emag_id", { ascending: true }).range(from, to),
  );
  const publicate = new Set(randuriOferte.map((r) => r.product_id).filter((x): x is string => !!x));

  /* Catalogul activ, întreg — din el se scad cele publicate. */
  const produse = await fetchAllRowsStrict<{
    id: string; name: string; sku: string | null; category: string | null;
    price: number | null; stock_quantity: number | null; page_sections: unknown;
  }>(
    "emag.catalogDePublicat", (from, to) =>
      admin.from("products")
        .select("id, name, sku, category, price, stock_quantity, page_sections")
        .eq("business_id", businessId).eq("is_active", true)
        .order("created_at", { ascending: true }).range(from, to),
  );

  const nepublicate = produse.filter((p) => !publicate.has(p.id));

  /* Categoriile se numără pe TOT ce e nepublicat, nu pe pagina arătată: altfel
     numerele din meniu s-ar fi schimbat la fiecare răsfoire. */
  const peCategorie = new Map<string, number>();
  for (const p of nepublicate) {
    const c = (p.category ?? "").trim() || "—";
    peCategorie.set(c, (peCategorie.get(c) ?? 0) + 1);
  }

  const cautare = (filtru.cautare ?? "").trim().toLowerCase();
  const filtrate = nepublicate.filter((p) => {
    if (filtru.categorie && (p.category ?? "").trim() !== filtru.categorie) return false;
    if (!cautare) return true;
    return (p.name ?? "").toLowerCase().includes(cautare)
      || (p.sku ?? "").toLowerCase().includes(cautare);
  });

  const pagina = Math.max(1, Math.floor(filtru.pagina ?? 1));
  const de_la = (pagina - 1) * DE_PUBLICAT_PE_PAGINA;

  return {
    produse: filtrate.slice(de_la, de_la + DE_PUBLICAT_PE_PAGINA).map((p) => ({
      id: p.id,
      nume: p.name,
      sku: p.sku,
      categorie: p.category,
      categorieMapata: !!harta[(p.category ?? "").trim()]?.category_id,
      pret: Number(p.price ?? 0) || 0,
      stoc: Number(p.stock_quantity ?? 0) || 0,
      marca: (((p.page_sections ?? {}) as { google?: { brand?: unknown } })
        .google?.brand as string | undefined)?.trim() || null,
    })),
    total: filtrate.length,
    pagina,
    pePagina: DE_PUBLICAT_PE_PAGINA,
    categorii: [...peCategorie.entries()]
      .map(([nume, cate]) => ({ nume, cate, mapata: !!harta[nume]?.category_id }))
      .sort((a, b) => b.cate - a.cate),
  };
}

/**
 * Pune la rând produsele alese, ca să fie publicate pe eMAG.
 *
 * ⚠ Se refuză din start produsele fără categorie mapată. Trimise, eMAG le-ar fi
 * respins una câte una, iar comerciantul ar fi văzut o sută de eșecuri identice în loc
 * de un singur mesaj care spune ce are de legat.
 */
/**
 * Scrie marca produsului, din chiar ecranul eMAG.
 *
 * ═══ ⚠ DE CE EXISTA SCURTATURA ASTA ═══
 *
 * eMAG cere marca la ORICE produs nou, iar fara ea publicarea se opreste cu „Produsul n-are
 * marcă". Mesajul era corect, dar drumul era lung: omul inchidea ecranul eMAG, deschidea
 * fisa produsului, cauta sectiunea Google, scria un cuvant, salva, se intorcea. Pentru zece
 * produse, de zece ori.
 *
 * ⚠ SI NU E CA LA TRENDYOL. Acolo marca e un ID din CATALOGUL lor, deci trebuie ales dintr-o
 * lista pe care o cauti la ei. eMAG primeste text liber, deci un camp de scris e de ajuns —
 * un selector ar fi fost o unealta pentru o problema pe care eMAG n-o are.
 *
 * ⚠ SE SCRIE IN ACELASI LOC ca din fisa produsului (`page_sections.google.brand`), nu
 * intr-un camp al integrarii. Doua locuri pentru aceeasi valoare se despart, iar despartirea
 * s-ar fi vazut abia cand eMAG ar fi primit alta marca decat cea de pe site.
 */
export async function salveazaMarcaEmag(
  businessId: string,
  productId: string,
  marca: string,
): Promise<{ success: true; marca: string } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const curata = marca.trim().slice(0, 255);
  if (!curata) return { error: "Scrie marca produsului." };

  const admin = createAdminClient();

  /*
   * ⚠ SE CITESTE INTAI, si numai `page_sections`. Scris de-a gata, obiectul ar fi sters tot
   * ce mai sta acolo — specificatii, dimensiuni, variante. Un camp de un cuvant nu are voie
   * sa taie fisa produsului.
   */
  const { data: rand, error: eCitire } = await admin
    .from("products").select("page_sections")
    .eq("id", productId).eq("business_id", businessId).maybeSingle();

  /* ⚠ O citire picata NU se citeste ca „fisa e goala": asa s-ar fi sters restul sectiunilor
     exact in clipa in care baza nu e in apele ei. */
  if (eCitire) return { error: "Nu am putut citi fișa produsului. Încearcă din nou." };
  if (!rand) return { error: "Produsul nu există în magazinul tău." };

  const ps = (rand.page_sections ?? {}) as Record<string, unknown>;
  const google = (ps.google ?? {}) as Record<string, unknown>;

  const { error: eScriere } = await admin.from("products")
    .update({
      page_sections: { ...ps, google: { ...google, brand: curata } } as never,
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId).eq("business_id", businessId);

  if (eScriere) return { error: "Marca nu s-a putut salva. Încearcă din nou." };

  /*
   * ⚠ SE PUNE LA COADA, prin calea OMULUI, nu prin cea a plaselor.
   *
   * Omul tocmai a atins produsul: atingerea lui chiar inseamna date noi, deci un element
   * abandonat pe motiv de marca trebuie reaprins. Cu `reluaAutomatEmagMany` ar fi ramas
   * abandonat, si reparatia lui n-ar fi plecat niciodata.
   */
  await enqueueEmagSyncMany(businessId, [productId]);

  revalidatePath(FEATURE_PATH);
  return { success: true, marca: curata };
}

export async function publicaProduseleEmag(
  businessId: string,
  productIds: string[],
): Promise<{ puse: number; faraCategorie: string[] } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  if (!config.connected) return { error: "Contul eMAG nu este conectat." };
  if (config.needs_reconnect) return { error: "eMAG a refuzat acreditările. Reconectează contul." };

  const lipsa = ceLipsestePentruPublicare(config);
  if (lipsa) return { error: lipsa };

  const ids = [...new Set((productIds ?? []).filter((x) => typeof x === "string" && x))];
  if (ids.length === 0) return { error: "N-ai ales niciun produs." };

  const admin = createAdminClient();
  const harta = config.category_map ?? {};

  /* ⚠ `bucatiDeIduri`: peste ~650 de id-uri, `.in()` cade cu 400 în text simplu —
     măsurat pe proiectul real. Vezi `id-chunks.ts`. */
  const randuri: { id: string; category: string | null }[] = [];
  for (const bucata of bucatiDeIduri(ids)) {
    const { data, error } = await admin.from("products")
      .select("id, category").eq("business_id", businessId).in("id", bucata);
    if (error) return { error: error.message };
    randuri.push(...((data ?? []) as { id: string; category: string | null }[]));
  }

  const faraCategorie = [...new Set(
    randuri.filter((r) => !harta[(r.category ?? "").trim()]?.category_id)
      .map((r) => (r.category ?? "").trim() || "—"),
  )];
  const deTrimis = randuri
    .filter((r) => harta[(r.category ?? "").trim()]?.category_id)
    .map((r) => r.id);

  if (deTrimis.length === 0) {
    return {
      error: `Niciun produs ales n-are categoria legată de eMAG. Leagă întâi: ${faraCategorie.join(", ")}.`,
    };
  }

  const verdict = await publicaPeEmagStrict(businessId, deTrimis);
  /*
   * De ce ar putea iesi zero DUPA 25.08.2026: comutatorul mare (`auto_sync`) nu mai e
   * un motiv — o apasare pe „Publică" trece peste el (vezi `enqueueMany`). Deci raman
   * doua, si se deosebesc, fiindca duc in locuri diferite:
   *
   *   magazin neconectat        -> se conecteaza contul
   *   toate ofertele preluate   -> „Trimite acum", oferta cu oferta
   *
   * ⚠ Textul vechi dadea drept cauza „ofertele sunt preluate din contul tău eMAG" — pentru
   * o lista care, prin definitie, contine produse FARA niciun rand in `emag_offers`. Adica
   * exact singurul lucru care nu putea fi adevarat acolo.
   */
  /*
   * ⚠ VERDICT, NU NUMAR (25.08.2026, auditul 9.6). Zero mai poate insemna si „scrierea in
   * coada a picat" — iar atunci mesajele de mai jos ar fi dat o cauza care nu e adevarata
   * si l-ar fi trimis pe om sa caute unde nu e nimic. O pana se spune ca pana.
   */
  if (verdict.fel === "eroare") {
    return { error: "Nu am putut pune produsele la rând. Încearcă din nou." };
  }
  const puse = verdict.fel === "puse" ? verdict.cate : 0;
  if (puse === 0) {
    return {
      error: !config.connected
        ? "Nu s-a pus nimic la rând: contul eMAG nu e conectat. Conectează-l din setările integrării."
        : "Nu s-a pus nimic la rând. Ofertele produselor alese sunt preluate din contul " +
          "tău eMAG, iar acelea nu se rescriu automat. Folosește „Trimite acum” pe " +
          "produsul care te interesează.",
    };
  }

  revalidatePath(FEATURE_PATH);
  return { puse, faraCategorie };
}

/**
 * Pune la rând ofertele alese din listă.
 *
 * ⚠ Trece prin COADĂ, nu prin trimitere directă. „Trimite acum” de pe un rând ține
 * omul pe loc cât durează cererea — acceptabil pentru unul, absurd pentru cincizeci:
 * funcția ar fi depășit limita de timp a platformei și ar fi lăsat jumătate trimise,
 * fără să spună care.
 *
 * ⚠ Se folosește `enqueueEmagSyncMany`, nu `publicaPeEmagMany`: aici sunt oferte care
 * EXISTĂ deja. Un produs fără ofertă n-are ce căuta în lista asta, iar dacă ajunge
 * cumva, nu vrem să-l publicăm dintr-un buton care spune „retrimite”.
 */
export async function trimiteSelectiaEmag(
  businessId: string,
  productIds: string[],
  op: "oferta" | "pret" | "stoc" = "oferta",
): Promise<{ puse: number } | { error: string }> {
  const g = await guard(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };

  const config = await loadConfig(businessId);
  if (!config.connected) return { error: "Contul eMAG nu este conectat." };
  if (config.needs_reconnect) return { error: "eMAG a refuzat acreditările. Reconectează contul." };

  const ids = [...new Set((productIds ?? []).filter((x) => typeof x === "string" && x))];
  if (ids.length === 0) return { error: "N-ai ales nicio ofertă." };

  const puse = op === "stoc"
    ? await enqueueEmagStocMany(businessId, ids)
    : op === "pret"
      ? await enqueueEmagPretMany(businessId, ids)
      : await enqueueEmagSyncMany(businessId, ids);

  /* ⚠ Zero puse din N alese cere o explicație, nu un număr. Cel mai des: ofertele alese
     sunt preluate din contul lor, iar acelea nu se rescriu automat. */
  if (puse === 0) {
    return {
      error: "Nu s-a pus nimic la rând. Ofertele alese sunt preluate din contul tău eMAG " +
        "(sincronizarea lor e oprită), iar acelea nu se rescriu automat.",
    };
  }

  revalidatePath(FEATURE_PATH);
  return { puse };
}
