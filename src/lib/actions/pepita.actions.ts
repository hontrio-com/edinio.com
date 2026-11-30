"use server";

/**
 * Actiunile panoului Pepita.
 *
 * ═══ ⚠ CE NU INTOARCE NICIODATA NIMIC DE AICI ═══
 *
 * Cheile. Ele stau criptate in `pepita_config` si nu coboara in browser odata cu
 * pagina: ar fi ramas in sarcina RSC a fiecarei incarcari, adica in memoria
 * browserului, in orice extensie si in orice partajare de ecran. Se cer separat,
 * prin `dezvaluieAdresele`, si numai cand omul apasa „Arata”.
 *
 * ⚠ SI CITIREA LOR SE FACE CU CHEIA DE SERVICIU, dupa ce proprietatea a fost
 * dovedita: vederea `store_settings` nu decripteaza pentru `authenticated`, deci pe
 * clientul comerciantului ar fi iesit sirul `enc.v1.…`, iar el l-ar fi lipit in
 * mesajul catre Pepita si nimic n-ar fi mers.
 */

import { refuzaCanalDeclaratLaEasySales } from "@/lib/easysales/exclusivitate";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { includeToateActive } from "@/lib/pepita/includere-in-masa";
import { reproceseaza } from "@/lib/pepita/ingest";
import { randuriCitite } from "@/lib/supabase/rand-citit";
import { fereastraPaginii } from "@/lib/paginare";
import { articolelePentruProdus, type ProblemaPepita, type ProdusPepita } from "@/lib/pepita/articole";
import { adresaComenzi, adresaFeedProduse, adresaFeedStoc, cheieNoua, amprentaCheii, revocaToate, stingeCheileVechi } from "@/lib/pepita/chei";
import { citesteConfig, configFaraChei, peticDePornire } from "@/lib/pepita/config";
import { COLOANE_PRODUS, pregateste } from "@/lib/pepita/feed";
import { ORDINEA_PIETELOR, PIETE, type PepitaConfig, type PiataPepita } from "@/lib/pepita/types";
import { aceeasiMoneda, opreste } from "@/lib/pepita/piete";
import { CITIRI_PANOU, TIPURI_GARANTIE, type TipGarantie } from "@/lib/pepita/types";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { SCHIMBA_LISTARI, VEDE_COMENZI_DIN_AFARA, VEDE_LISTARI, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeuSauNimic } = poartaIntegrarii("Pepita");

const CALE = "/dashboard/features/pepita";

type ServerClient = Awaited<ReturnType<typeof createClient>>;
interface Magazin { id: string; slug: string; store_name: string | null; business_name: string }

/**
 * Poarta fiecarei actiuni: exista un om conectat, si magazinul e al lui.
 *
 * ⚠ SE VERIFICA LA FIECARE ACTIUNE, nu o data la incarcarea paginii. Actiunile de
 * server se cheama direct, dintr-un manifest global; o poarta pusa numai in pagina
 * n-ar fi fost pe drumul lor.
 */
async function poarta(cerinta: Cerinta, businessId: string): Promise<{ supabase: ServerClient; biz: Magazin } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const { data, error } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug, store_name, business_name");
  /* ⚠ O citire cazuta nu e „nu e magazinul tau”: mesajele trebuie sa fie diferite. */
  if (error) return { error: "Nu am putut verifica magazinul. Încearcă din nou." };
  if (!data) return { error: "Magazin negăsit" };
  return { supabase, biz: data as Magazin };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CONFIGURARE
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Moneda in care sunt preturile magazinului.
 *
 * ⚠ NU SE PRESUPUNE „RON". Platforma are si magazine pe alta moneda, iar de ea
 * atarna cine are nevoie de curs si cine nu: pentru un magazin in euro, piata
 * Germania nu cere niciunul, iar Romania da.
 */
async function monedaMagazinului(businessId: string): Promise<string> {
  const { data } = await createAdminClient()
    .from("store_settings").select("currency").eq("business_id", businessId).maybeSingle();
  const m = (data as { currency?: string | null } | null)?.currency;
  return String(m ?? "RON").trim() || "RON";
}

async function citesteConfigul(businessId: string): Promise<PepitaConfig> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("pepita_config").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  return citesteConfig((data as { pepita_config?: unknown } | null)?.pepita_config);
}

/**
 * Configurarea asa cum sta ea in JSON, fara sa fie completata cu implicite.
 *
 * ⚠ SINGURUL LOC DIN CARE SE POATE AFLA CA UN CAMP N-A FOST SCRIS NICIODATA.
 * `citesteConfig` intoarce mereu forma completa, deci prin ea „campul lipseste” si
 * „campul e scris cu valoarea implicita” arata identic. Pentru `mod_includere`
 * deosebirea e chiar diferenta dintre un feed plin si unul gol: vezi `activeazaPepita`.
 */
async function configulBrut(businessId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("pepita_config").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  const v = (data as { pepita_config?: unknown } | null)?.pepita_config;
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

async function scrieConfigul(businessId: string, petic: Record<string, unknown>): Promise<void> {
  if (Object.keys(petic).length === 0) return;
  /*
   * ⚠ IMBINARE IN POSTGRES, pe randul incuiat, nu citire-modificare-scriere in cod.
   * In acelasi JSON scriu si omul (setarile), si rotirea cheilor; o citire veche
   * rescrisa peste ar fi sters o cheie tocmai generata. `jsonb_merge_config` stie si
   * sa pastreze campurile criptate care vin goale.
   */
  const { error } = await createAdminClient().rpc("jsonb_merge_config", {
    p_business_id: businessId,
    p_column: "pepita_config",
    p_patch: petic as never,
  });
  if (error) throw error;
}

/**
 * Porneste sau opreste o piata, si ii scrie cursul.
 *
 * ⚠ SE SCRIE INTREAGA HARTA `piete`, nu doar piata atinsa. `jsonb_merge_config`
 * imbina la nivelul de sus: un petic `{piete: {hu: ...}}` ar fi INLOCUIT toata
 * harta cu una de un singur rand, si celelalte piete ar fi disparut in tacere -
 * adica feedurile lor ar fi murit la Pepita, fara nicio eroare la noi.
 *
 * ⚠ CURSUL SE VERIFICA AICI, NU DOAR PE ECRAN. Ecranul e o inlesnire; un
 * `0` sau un `-3` ajuns in baza ar fi trecut drept „curs scris" si feedul ar fi
 * plecat cu preturi de nimic. `null` inseamna „sters".
 */
export async function salveazaPiataPepita(
  businessId: string,
  piata: PiataPepita,
  setari: { activa: boolean; curs: number | null },
): Promise<{ ok: true } | { error: string }> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  if (!(piata in PIETE)) return { error: "Piață necunoscută." };

  try {
    const config = await citesteConfigul(businessId);
    const moneda = await monedaMagazinului(businessId);

    const curs = setari.curs == null ? null : Number(setari.curs);
    if (curs != null && !(Number.isFinite(curs) && curs > 0)) {
      return { error: "Cursul trebuie să fie un număr mai mare ca zero." };
    }

    /*
     * ⚠ PIATA CU ACEEASI MONEDA NU PASTREAZA NICIUN CURS. Salvat, ar fi stat
     * acolo nefolosit pana in ziua in care magazinul isi schimba moneda - si
     * atunci ar fi inceput sa inmulteasca preturile cu un numar scris cu luni
     * in urma, pentru alta pereche de monede.
     */
    const cursDePastrat = aceeasiMoneda(piata, moneda) ? null : curs;

    const piete = { ...config.piete, [piata]: { activa: setari.activa, curs: cursDePastrat } };
    await scrieConfigul(businessId, { piete });
  } catch (e) {
    await logError({
      action: "pepita/piata", message: e instanceof Error ? e.message : String(e),
      details: { piata }, businessId, severity: "error",
    });
    return { error: "Piața nu s-a putut salva." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

export interface SetariPepita {
  strategie_fel: "identic" | "procent" | "fix";
  strategie_valoare: number;
  safety_stock: number;
  shipping_delay: number | null;
  shipping_price: number | null;
  garantie_tip: TipGarantie | "";
  garantie_durata: number;
  mod_includere: "toate" | "selectate";
  factureaza_clientul: boolean;
  /**
   * „Trimite prețul la Pepita” (12.11.2026). Oprit, feedul trimite pretul de vitrina de la ultima
   * trimitere. Vezi `PepitaConfig.sincronizeaza_pretul`. Lipsa = nu se atinge.
   */
  sincronizeaza_pretul?: boolean;
}

export async function salveazaSetariPepita(businessId: string, s: SetariPepita) {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };

  const tip = TIPURI_GARANTIE.includes(s.garantie_tip as TipGarantie) ? (s.garantie_tip as TipGarantie) : null;
  const durata = Math.max(0, Math.floor(Number(s.garantie_durata) || 0));

  try {
    await scrieConfigul(businessId, {
      strategie_pret: { fel: s.strategie_fel, valoare: Number(s.strategie_valoare) || 0 },
      safety_stock: Math.max(0, Math.floor(Number(s.safety_stock) || 0)),
      shipping_delay: s.shipping_delay == null ? null : Math.max(0, Math.floor(Number(s.shipping_delay) || 0)),
      shipping_price: s.shipping_price == null ? null : Math.max(0, Number(s.shipping_price) || 0),
      /* ⚠ `null` explicit, nu camp lipsa: intr-o imbinare, cheia absenta inseamna „las-o cum e”,
         deci o garantie stearsa de om ar fi ramas pe loc. */
      garantie: tip && tip !== "None" && durata > 0 ? { tip, durata } : null,
      mod_includere: s.mod_includere === "toate" ? "toate" : "selectate",
      factureaza_clientul: s.factureaza_clientul === true,
      /* ⚠ Numai un `boolean` adevarat; altfel cheia nu se atinge. `citesteConfig` ia orice
         altceva drept PORNIT, deci un sir ajuns aici ar fi aratat oprit ce feedul trimite. */
      ...(typeof s.sincronizeaza_pretul === "boolean" ? { sincronizeaza_pretul: s.sincronizeaza_pretul } : {}),
    });
  } catch (e) {
    await logError({
      action: "pepita/setari", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Setările nu s-au putut salva." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

/**
 * Porneste integrarea: genereaza cheile care lipsesc si o marcheaza activa.
 *
 * ⚠ CHEILE SE GENEREAZA O SINGURA DATA CAT TIMP EXISTA IN CONFIGURARE. O a doua
 * apasare pe „pornește”, sau o repornire dupa o pana la mijlocul activarii, nu le
 * schimba: adresele lipite la Pepita ar fi murit, si comerciantul ar fi trebuit sa
 * ceara din nou activarea de la ei, fara sa afle de ce.
 *
 * ⚠ DAR DUPA O OPRIRE ADEVARATA, ADRESELE SUNT ALTELE, si asta e nou din
 * 09.09.2026. Randul de mai sus spunea „repornirea unei integrari OPRITE nu le
 * schimba", iar `deconecteazaPepita` spunea, zece randuri mai jos, exact pe dos:
 * „cheile din configurare SE STERG, altfel o repornire ar fi reinviat exact adresele
 * pe care omul le-a inchis". Amandoua nu puteau fi adevarate.
 *
 * Adevarata era prima, dar din greseala: `jsonb_merge_config` trata un `null` pe o
 * cale secreta ca pe „lasa valoarea veche", deci oprirea nu stergea nimic. Cine isi
 * oprea integrarea fiindca i se scursese adresa si-o rearma la repornire. Migratia
 * `2027-01-06-null-pe-un-secret-inseamna-sterge.sql` desparte cele doua intelesuri,
 * si acum stergerea chiar se intampla.
 *
 * ⚠ CE INSEAMNA PENTRU COMERCIANT: dupa „Oprește integrarea", repornirea da adrese
 * NOI, iar cele vechi raman moarte. Trebuie trimise din nou la Pepita. E pretul
 * pentru ca o oprire sa insemne cu adevarat o oprire.
 *
 * ═══ ⚠ SI SCRIE MODUL DE INCLUDERE, ALTFEL FEEDUL PLEACA GOL ═══
 *
 * Pana pe 09.09.2026 aici se scria numai `{activ: true}` plus cheile. `mod_includere`
 * ramanea NESCRIS, iar `citesteConfig` citeste campul lipsa ca „selectate”, adica
 * „doar ce a bifat omul”. Cine pornea integrarea si trimitea adresele fara sa treaca
 * si prin formularul de Setari primea deci un `<Catalog>` valid si GOL, oricat de mare
 * ii era magazinul.
 *
 * ⚠ NU E O IPOTEZA: s-a intamplat la TOATE cele trei magazine cu Pepita pornit, iar
 * defectul l-a gasit Pepita, prin email („fluxurile trimise sunt goale”), nu noi. Un
 * magazin cu 1.353 de produse active anunta ca n-are niciunul.
 *
 * ⚠ SE SCRIE DOAR CAND LIPSESTE, si de aceea se citeste JSON-ul BRUT. Un comerciant
 * care a ales dinadins „doar produsele alese de mine”, apoi a oprit si a repornit
 * integrarea, si-ar fi vazut tot catalogul plecand la Pepita fara sa fi cerut asta.
 * Alegerea lui, odata scrisa, nu se atinge.
 */
export async function activeazaPepita(businessId: string) {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();
  /* Un canal, un drum: Pepita vanduta si prin easySales ar aduce aceleasi comenzi de doua ori. */
  const peDouaDrumuri = await refuzaCanalDeclaratLaEasySales(admin, businessId, "pepita", null);
  if (peDouaDrumuri) return { error: peDouaDrumuri };

  try {
    const brut = await configulBrut(businessId);
    const config = citesteConfig(brut);
    /* Regula, cu motivul ei intreg si cu ramura care nu face nimic, sta in `peticDePornire`. */
    const petic: Record<string, unknown> = { activ: true, ...peticDePornire(brut) };

    for (const [fel, camp] of [["feed", "feed_token"], ["comenzi", "order_key"]] as const) {
      const existenta = camp === "feed_token" ? config.feed_token : config.order_key;
      if (existenta) {
        /*
         * ⚠ CHEIA EXISTA IN CONFIGURARE, dar amprenta ei poate lipsi sau poate fi
         * revocata (deconectare urmata de reconectare). Se reasaza, ca adresa veche
         * sa functioneze din nou fara sa se schimbe.
         */
        const { error } = await admin.from("pepita_chei").upsert({
          business_id: businessId, fel, amprenta: amprentaCheii(existenta), revocat_la: null,
        } as never, { onConflict: "amprenta" });
        if (error) throw error;
        continue;
      }
      const cheie = cheieNoua();
      const { error } = await admin.from("pepita_chei")
        .insert({ business_id: businessId, fel, amprenta: amprentaCheii(cheie) } as never);
      if (error) throw error;
      petic[camp] = cheie;
    }

    await scrieConfigul(businessId, petic);
  } catch (e) {
    await logError({
      action: "pepita/activare", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Integrarea nu s-a putut porni." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

/**
 * Opreste integrarea si revoca toate cheile.
 *
 * ⚠ COMENZILE SI FACTURILE RAMAN. Se sting numai adresele: feedul raspunde 404 si
 * adresa de comenzi refuza. Istoricul, `order_source.marketplace = "pepita"`,
 * facturile si AWB-urile nu se ating, fiindca ele descriu vanzari care chiar s-au
 * facut.
 *
 * ⚠ SI CHEILE DIN CONFIGURARE SE STERG, nu doar amprentele: altfel o repornire ar
 * fi reinviat exact adresele pe care omul le-a inchis.
 */
export async function deconecteazaPepita(businessId: string) {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  try {
    await revocaToate(createAdminClient(), businessId);
    await scrieConfigul(businessId, { activ: false, feed_token: null, order_key: null, trimis_la: null });
  } catch (e) {
    await logError({
      action: "pepita/deconectare", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Integrarea nu s-a putut opri." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

/**
 * Cheie noua, cea veche moare imediat.
 *
 * ⚠ ADRESA VECHE INCETEAZA SA MEARGA IN ACEEASI CLIPA, si asta e chiar rostul. De
 * aceea ecranul cere o confirmare si spune ce urmeaza: trimis la Pepita, noua adresa
 * trebuie pusa in locul celei vechi, altfel feedul lor se opreste.
 */
export async function rotestePepita(businessId: string, fel: "feed" | "comenzi") {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  try {
    /*
     * ⚠ ORDINEA: cheia noua se pune, se SCRIE in configurare, si abia apoi se revoca cea
     * veche.
     *
     * Scrisa invers, o pana intre revocare si salvare ar fi lasat magazinul cu adresa veche
     * moarta si cu cea noua pierduta pentru totdeauna: feedul oprit, comenzile refuzate, si
     * nimic de copiat pentru Pepita. De aceea `roteste` primeste aici sarcina de a scrie
     * INTAI, si daca scrierea nu merge, cheia proaspata se stinge la loc.
     */
    const admin = createAdminClient();
    const cheie = cheieNoua();
    const { error: eNoua } = await admin.from("pepita_chei")
      .insert({ business_id: businessId, fel, amprenta: amprentaCheii(cheie) } as never);
    if (eNoua) throw eNoua;

    try {
      await scrieConfigul(businessId, fel === "feed" ? { feed_token: cheie } : { order_key: cheie });
    } catch (eScriere) {
      /* ⚠ Cheia noua se stinge, cea veche ramane in picioare: integrarea continua sa mearga. */
      await admin.from("pepita_chei")
        .update({ revocat_la: new Date().toISOString() } as never)
        .eq("amprenta", amprentaCheii(cheie));
      throw eScriere;
    }

    await stingeCheileVechi(admin, businessId, fel, amprentaCheii(cheie));
  } catch (e) {
    await logError({
      action: "pepita/rotire", message: e instanceof Error ? e.message : String(e),
      details: { fel }, businessId, severity: "error",
    });
    return { error: "Cheia nu s-a putut schimba." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

export interface AdresePepita {
  feedProduse: string;
  feedStoc: string;
  comenzi: string;
}

/** Adresele unei piete pornite, plus cum sta cu cursul. */
export interface AdresePiata {
  piata: PiataPepita;
  eticheta: string;
  moneda: string;
  adresaLor: string;
  feedProduse: string;
  feedStoc: string;
  /** Cursul scris de comerciant, sau `null` cand piata are moneda magazinului. */
  curs: number | null;
  /** De ce nu trimite piata asta. `null` inseamna ca trimite. */
  opritPentru: string | null;
}

/**
 * Adresele complete, cu chei. Se cer explicit, la apasare.
 *
 * ⚠ SINGURUL LOC DIN APLICATIE DE UNDE IES CHEILE. Daca vreodata mai apare unul,
 * regula „cheia nu coboara odata cu pagina” se pierde fara ca nimic sa dea eroare.
 */
export async function dezvaluieAdresele(
  businessId: string,
): Promise<{ adrese: AdresePepita; piete: AdresePiata[]; monedaMagazinului: string } | { error: string }> {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  try {
    const config = await citesteConfigul(businessId);
    if (!config.feed_token || !config.order_key) {
      return { error: "Integrarea nu are încă adrese. Pornește-o mai întâi." };
    }
    /*
     * ⚠ ADRESA PIETEI DE BAZA SE SCRIE FARA SEGMENT DE TARA, fiindca aia e
     * adresa pe care comerciantul a trimis-o deja la Pepita. Scrisa cu segment,
     * el ar fi trimis-o a doua oara pe cea noua, iar cea veche ar fi ramas si ea
     * vie - doua adrese pentru aceeasi tara, citite amandoua.
     */
    const moneda = await monedaMagazinului(businessId);
    const piete: AdresePiata[] = ORDINEA_PIETELOR
      .filter((p) => config.piete[p]?.activa)
      .map((p) => {
        const deBaza = p === config.piata;
        const stop = opreste(p, config.piete[p], moneda);
        return {
          piata: p,
          eticheta: PIETE[p].eticheta,
          moneda: PIETE[p].moneda,
          adresaLor: PIETE[p].adresa,
          feedProduse: adresaFeedProduse(config.feed_token!, deBaza ? null : p),
          feedStoc: adresaFeedStoc(config.feed_token!, deBaza ? null : p),
          curs: aceeasiMoneda(p, moneda) ? null : (config.piete[p]?.curs ?? null),
          opritPentru: stop?.text ?? null,
        };
      });

    return {
      adrese: {
        feedProduse: adresaFeedProduse(config.feed_token),
        feedStoc: adresaFeedStoc(config.feed_token),
        comenzi: adresaComenzi(config.order_key),
      },
      piete,
      monedaMagazinului: moneda,
    };
  } catch (e) {
    await logError({
      action: "pepita/adrese", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Adresele nu s-au putut citi." };
  }
}

/** Comerciantul a marcat ca a trimis datele catre Pepita. */
export async function marcheazaTrimis(businessId: string, trimis: boolean) {
  const g = await poarta("integrari.administreaza", businessId);
  if ("error" in g) return { error: g.error };
  try {
    await scrieConfigul(businessId, { trimis_la: trimis ? new Date().toISOString() : null });
  } catch {
    return { error: "Nu s-a putut salva." };
  }
  revalidatePath(CALE);
  return { ok: true as const };
}

/* ═══════════════════════════════════════════════════════════════════════════
   STAREA INTEGRARII
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StarePepita {
  config: ReturnType<typeof configFaraChei>;
  /**
   * Moneda in care sunt preturile magazinului.
   *
   * ⚠ Ecranul are nevoie de ea ca sa stie CINE cere curs: pentru un magazin in
   * euro, Germania nu cere niciunul, iar Romania da. Presupusa „RON" pe ecran,
   * ar fi cerut curs acolo unde nu trebuie si l-ar fi ascuns unde trebuie.
   */
  monedaMagazinului: string;
  /**
   * Cand a citit Pepita ultima oara un feed. `null` = niciodata SAU nu s-a putut citi:
   * cele doua se deosebesc dupa `citiriPicate`.
   */
  ultimaCitire: string | null;
  /**
   * ⚠ POT FI `null`, SI ASTA E TOATA IDEEA.
   *
   * Erau `number`, cu `count ?? 0` peste raspuns. Dar o interogare PostgREST cazuta nu ARUNCA:
   * intoarce `{ count: null, error }`, iar `catch`-ul de mai jos nu se aprindea niciodata. Deci
   * o pana a bazei arata in panou exact ca un magazin fara nicio comanda: „0 comenzi primite,
   * 0 cu probleme". Cifra care lipseste nu se mai inventeaza.
   */
  comenziTotal: number | null;
  comenziCarantina: number | null;
  ultimaComanda: string | null;
  /**
   * Cate produse ACTIVE sunt alese sa plece in feed. `null` = nu s-a putut citi.
   *
   * ═══ ⚠ DE CE EXISTA CIFRA ASTA ═══
   *
   * Pana pe 09.09.2026 panoul nu ducea NIMIC despre catalog: cele patru numere erau despre
   * citiri si despre comenzi. Starea din „Conexiune" se socotea din `activ && areFeedToken &&
   * areOrderKey` plus ultima citire, deci arata bifa verde si „Pepita citește feedul" peste un
   * `<Catalog>` gol. Trei magazine din trei au stat asa, iar defectul l-a gasit Pepita, printr-un
   * email catre comerciant, nu noi.
   *
   * ⚠ E NUMARUL DE PRODUSE ALESE, nu de articole care chiar ies. Validarea fiecarui produs
   * (nume, descriere, categorie, poza, pret) se face abia in feed si costa o parcurgere a
   * catalogului; ea sta in „Verifică produsele". Cifra de aici raspunde la o intrebare mai
   * ingusta, dar exact la aia care lipsea: pleaca ceva, sau nu pleaca nimic?
   *
   * ⚠ SI POATE FI `null`, ca celelalte. Un zero inventat dintr-o citire cazuta ar aprinde o
   * alarma de feed gol peste un feed plin. Vezi nota de la `comenziTotal`.
   */
  produseAlese: number | null;
  /** Ce nu s-a putut citi. Gol inseamna ca tot ce e mai sus e adevarat. */
  citiriPicate: string[];
}

export async function getStarePepita(businessId: string): Promise<StarePepita | { error: string }> {
  const g = await poarta("integrari.vede", businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();

  try {
    const config = await citesteConfigul(businessId);

    /*
     * ⚠ CATE PRODUSE PLEACA, SOCOTIT DIN DOUA NUMARATORI, nu dintr-o parcurgere.
     *
     * Amandoua sunt `head: true`, deci Postgres numara si nu trimite niciun rand: costul nu
     * creste cu marimea catalogului. Hotararea e chiar cea din `inclus()` (`lib/pepita/feed.ts`),
     * scrisa in interogari:
     *
     *   „toate"     : toate produsele active, MINUS cele scoase anume printr-o listare
     *   „selectate" : numai cele bifate anume, si numai daca produsul mai e activ
     *
     * ⚠ `products!inner` cu `is_active` NU e o podoaba. Fara el, o listare ramasa pe un produs
     * dezactivat s-ar fi numarat: pe „toate" ar fi scazut din total un produs care oricum nu
     * pleaca, iar pe „selectate" ar fi umflat cifra. Cifra din panou trebuie sa fie chiar ce
     * iese pe usa, altfel devine inca un semn verde care linisteste degeaba.
     */
    const alegeToate = config.mod_includere === "toate";
    const [chei, total, carantina, ultima, active, exceptii] = await Promise.all([
      admin.from("pepita_chei").select("ultima_folosire")
        .eq("business_id", businessId).eq("fel", "feed").is("revocat_la", null)
        .order("ultima_folosire", { ascending: false, nullsFirst: false }).limit(1),
      admin.from("pepita_comenzi").select("id", { count: "exact", head: true }).eq("business_id", businessId),
      admin.from("pepita_comenzi").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).neq("stare", "importata"),
      admin.from("pepita_comenzi").select("primit_la")
        .eq("business_id", businessId).order("primit_la", { ascending: false }).limit(1),
      admin.from("products").select("id", { count: "exact", head: true })
        .eq("business_id", businessId).eq("is_active", true),
      admin.from("pepita_listari").select("product_id, products!inner(id)", { count: "exact", head: true })
        .eq("business_id", businessId).eq("inclus", !alegeToate).eq("products.is_active", true),
    ]);

    /*
     * ⚠ DEGRADARE PE CAMP, nu o cadere in bloc. Setarile si adresele trebuie sa ramana
     * lucrabile chiar cand tabela de comenzi nu raspunde; ce nu s-a putut citi se arata ca
     * necunoscut, nu ca zero.
     */
    const citiriPicate: string[] = [];
    if (chei.error) citiriPicate.push(CITIRI_PANOU.feed);
    if (total.error) citiriPicate.push(CITIRI_PANOU.comenzi);
    if (carantina.error) citiriPicate.push(CITIRI_PANOU.carantina);
    if (ultima.error) citiriPicate.push(CITIRI_PANOU.ultimaComanda);
    /* Amandoua numaratorile intra in aceeasi cifra, deci oricare picata o face necunoscuta. */
    if (active.error || exceptii.error) citiriPicate.push(CITIRI_PANOU.produse);

    if (citiriPicate.length > 0) {
      /* Fara randul asta, o pana a panoului nu lasa nicio urma nicaieri. */
      await logError({
        action: "pepita/stare", message: "starea integrarii s-a citit doar in parte",
        details: {
          citiriPicate,
          erori: [chei.error, total.error, carantina.error, ultima.error, active.error, exceptii.error]
            .filter(Boolean).map((e) => (e as { message?: string }).message ?? String(e)),
        },
        businessId, severity: "error",
      });
    }

    return {
      config: configFaraChei(config),
      monedaMagazinului: await monedaMagazinului(businessId),
      ultimaCitire: (chei.data?.[0] as { ultima_folosire: string | null } | undefined)?.ultima_folosire ?? null,
      comenziTotal: total.error ? null : total.count ?? 0,
      comenziCarantina: carantina.error ? null : carantina.count ?? 0,
      /* ⚠ Si aici: o citire cazuta nu inseamna „nicio comanda". Vezi `citiriPicate`. */
      ultimaComanda: ultima.error ? null : (ultima.data?.[0] as { primit_la: string } | undefined)?.primit_la ?? null,
      /* ⚠ `Math.max(0, …)`: pe „toate", numaratorile vin din doua cereri, deci pot fi facute
         la clipe usor diferite. Un produs dezactivat intre ele ar da un numar NEGATIV, adica
         o cifra care nu inseamna nimic in panou. Zero e cel mai rau adevar posibil aici, si
         oricum aprinde avertismentul, ceea ce e directia buna. */
      produseAlese: active.error || exceptii.error
        ? null
        : alegeToate
          ? Math.max(0, (active.count ?? 0) - (exceptii.count ?? 0))
          : exceptii.count ?? 0,
      citiriPicate,
    };
  } catch (e) {
    await logError({
      action: "pepita/stare", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Starea integrării nu s-a putut citi." };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ProdusInPanou {
  id: string;
  nume: string;
  inclus: boolean;
  articole: number;
  probleme: ProblemaPepita[];
}

export interface RezumatProduse {
  /** Cate produse active are magazinul. */
  active: number;
  /** Cate ar pleca in feed. */
  incluse: number;
  /** Cate dintre cele incluse au cel putin o eroare. */
  cuErori: number;
  /**
   * Cate dintre cele incluse pleaca FARA cod EAN.
   *
   * ⚠ NU E O EROARE, si nu opreste nimic — vezi nota lunga din `articole.ts`, cu cele trei
   * documente ale lor care nu spun acelasi lucru. Dar e singura cifra care ii arata
   * comerciantului cat de expus e in categoriile unde Pepita chiar cere GTIN. Un avertisment pe
   * produs, intr-un catalog de mii, nu se vede; un numar se vede.
   */
  faraEan: number;
  /** Cate articole ar avea feedul (o combinatie aplatizata e un articol). */
  articole: number;
  /**
   * Verificarea s-a oprit inainte de capatul catalogului.
   *
   * ⚠ SE SPUNE, NU SE ASCUNDE. Un „143 eligibile” calculat pe primele zece mii de
   * produse dintr-un catalog de treizeci de mii ar fi o cifra linistitoare si falsa.
   */
  partial: boolean;
  /**
   * Articole trimise candva la Pepita si care azi nu se mai produc.
   *
   * ⚠ CEL MAI DES E O REDENUMIRE. In Edinio, schimbarea unei valori de varianta CHIAR
   * distruge combinatia (`generateCombinations` o cauta dupa titlu), deci la Pepita apare un
   * produs nou, iar cel vechi ramane acolo, orfan, si se poate vinde in continuare.
   *
   * ⚠ NU-L PUTEM STERGE NOI: feedul nu are cum sa spuna „scoate produsul asta", si nu exista
   * niciun API. Singurul lucru cinstit e sa i-l ARATAM comerciantului.
   */
  /**
   * ⚠ `null` = NU S-A PUTUT SOCOTI, si nu se amesteca cu zero: verificarea a fost taiata la
   * plafon, sau citirea evidentei a cazut. Zero inseamna „am numarat si nu e niciunul".
   */
  orfane: number | null;
  exempleOrfane: string[];
  produse: ProdusInPanou[];
  /**
   * Cate produse incluse au cel putin o problema, eroare sau atentionare.
   *
   * ⚠ EXISTA CA SA SE VADA CA LISTA E TAIATA. `produse` se opreste la `plafonListate`
   * (100 acum), iar pana pe 22.09.2026 nu se spunea nicaieri: un magazin cu 400 de
   * produse cu probleme vedea 100 de randuri si le repara pe toate, crezand ca a
   * terminat. Cifra nu e `cuErori`: acolo se numara doar erorile care OPRESC produsul
   * din feed, aici si atentionarile, fiindca amandoua ajung in lista.
   */
  cuProbleme: number;
}

/** Cate produse se verifica cel mult intr-o trecere. */
const PLAFON_VERIFICARE = 10_000;
const PAGINA = 500;

/**
 * Verifica produsele si spune ce pleaca si ce nu.
 *
 * ⚠ ACEEASI HOTARARE CA FEEDUL, nu una scrisa pentru ecran: se cheama
 * `articolelePentruProdus`, chiar functia pe care o foloseste generatorul. O a doua
 * lista de reguli s-ar fi departat de prima, si atunci panoul ar fi spus „toate
 * pleaca" despre un feed care sare produse.
 */
export async function verificaProdusePepita(
  businessId: string, plafonListate = 100,
): Promise<RezumatProduse | { error: string }> {
  const g = await poarta(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();

  try {
    const pre = await pregateste(admin, businessId);
    if (!pre) return { error: "Integrarea nu este pornită." };

    /*
     * ⚠ CELELALTE PIETE PORNITE, ca verificarea sa nu spuna „totul e in regula"
     * despre un catalog din care Ungaria arunca produse. Se strang o data, nu
     * la fiecare produs, si nu costa nicio citire in plus: cursurile sunt deja
     * in configurare.
     *
     * ⚠ Se sare piata pentru care s-a pregatit feedul (cea de baza): preturile
     * ei sunt chiar cele verificate mai sus, si ar fi raportata de doua ori.
     */
    const monedaMag = await monedaMagazinului(businessId);
    const pieteDeVerificat = ORDINEA_PIETELOR
      .filter((pi) => pi !== pre.config.piata && pre.config.piete[pi]?.activa)
      .filter((pi) => !opreste(pi, pre.config.piete[pi], monedaMag))
      .map((pi) => ({
        eticheta: PIETE[pi].eticheta,
        moneda: PIETE[pi].moneda,
        curs: aceeasiMoneda(pi, monedaMag) ? null : (pre.config.piete[pi]?.curs ?? null),
      }));

    let active = 0, incluse = 0, cuErori = 0, articole = 0, faraEan = 0, cuProbleme = 0;
    let partial = false;
    const produse: ProdusInPanou[] = [];
    /* Id-urile pe care feedul le-ar trimite ACUM. Se compara cu ce s-a trimis vreodata. */
    const deAcum = new Set<string>();

    /*
     * ⚠ PLIMBARE PE CHEIE, nu pe offset. `products.id` e uuid aleator, iar `.range()` numara
     * randurile DUPA ordonare: un import care insereaza in acelasi timp un id mai mic muta
     * fereastra si SARE un produs. Aici asta nu e doar o citire incompleta: articolele
     * produsului sarit raman in evidenta si sunt numarate ORFANE, iar comerciantului i se
     * spune sa ceara scoaterea lor de la Pepita — adica sa-si stinga listari vii.
     */
    let dupaId: string | null = null;
    for (let citite = 0; citite < PLAFON_VERIFICARE; citite += PAGINA) {
      let q = admin.from("products").select(COLOANE_PRODUS)
        .eq("business_id", businessId).eq("is_active", true)
        .order("id").limit(PAGINA);
      if (dupaId) q = q.gt("id", dupaId);
      const randuri = randuriCitite<ProdusPepita & { is_active: boolean }>(
        "pepita.verificaProduse",
        /* ⚠ ACEEASI lista de coloane ca feedul, din acelasi loc. O a doua copie s-ar fi
           departat, iar panoul ar fi judecat produsul dupa alte campuri decat generatorul. */
        await q as never,
      );
      if (randuri.length === 0) break;
      /* ⚠ Cursorul care nu inainteaza opreste bucla. Vezi aceeasi paza in `feed.ts`. */
      const ultimulProdus = randuri[randuri.length - 1].id;
      if (ultimulProdus === dupaId) break;
      dupaId = ultimulProdus;
      active += randuri.length;

      for (const p of randuri) {
        const rand = pre.listari.get(p.id);
        const eInclus = pre.config.mod_includere === "toate" ? (rand ? rand.inclus : true) : (rand ? rand.inclus : false);
        if (!eInclus) continue;
        incluse++;

        const r = articolelePentruProdus(
          { ...p, price: rand?.pret_override ?? p.price },
          { ...pre.ctx, safetyStock: rand?.safety_stock ?? pre.config.safety_stock, pieteDeVerificat },
        );
        articole += r.articole.length;
        for (const a of r.articole) deAcum.add(a.id);
        const areErori = r.probleme.some((x) => x.nivel === "eroare");
        if (areErori) cuErori++;
        /* ⚠ Se numara PRODUSUL, nu problemele: un produs cu variante poate raporta „fara-ean" de
           zece ori, si zece nu e un numar despre care sa se poata spune ceva. */
        if (r.probleme.some((x) => x.cod === "fara-ean")) faraEan++;
        /*
         * ⚠ In lista se aduna intai produsele cu probleme: comerciantul deschide
         * ecranul ca sa afle ce nu merge, nu ca sa se uite la ce merge.
         */
        if (r.probleme.length > 0) {
          /* ⚠ SE NUMARA TOATE, si abia apoi se pun in lista primele. Numarate doar cat
             incape lista, cifra ar fi spus mereu „100 din 100”, adica tocmai minciuna
             pe care e pusa sa o dea in vileag. */
          cuProbleme++;
          if (produse.length < plafonListate) {
            produse.push({ id: p.id, nume: p.name, inclus: true, articole: r.articole.length, probleme: r.probleme });
          }
        }
      }

      if (randuri.length < PAGINA) break;
      /*
       * ⚠ PLAFONUL SE DECLARA ATINS DOAR DACA CHIAR MAI E CEVA DUPA EL. Pus pe „am citit
       * PLAFON randuri", un magazin cu fix atatea produse primea `partial: true` desi
       * catalogul fusese parcurs intreg: i se spunea ca verificarea s-a oprit, si tot blocul
       * de orfani era sarit tacut, pentru totdeauna.
       */
      if (citite + PAGINA >= PLAFON_VERIFICARE) {
        const { data: maiE, error: eSondaj } = await admin.from("products").select("id")
          .eq("business_id", businessId).eq("is_active", true)
          .gt("id", dupaId).order("id").limit(1);
        /*
         * ⚠ O CITIRE CAZUTA INSEAMNA „NU STIU", si „nu stiu" se trateaza ca „taiat".
         *
         * Inghitita, ea ar fi dat `partial: false`, adica „am parcurs tot catalogul" — iar de
         * asta atarna blocul de orfani, care compara evidenta cu ce s-a citit. Pe un catalog
         * citit pe jumatate, produsele nevazute apar ca articole ORFANE, si comerciantului i se
         * spune sa ceara scoaterea lor de la Pepita: adica sa-si stinga listari vii.
         */
        partial = eSondaj ? true : ((maiE ?? []) as { id: string }[]).length > 0;
      }
    }

    /*
     * ⚠ Orfanii se socotesc DUPA ce s-a trecut prin tot catalogul, si numai daca s-a trecut
     * prin tot: pe o verificare taiata la plafon, orice articol dintr-o pagina necitita ar fi
     * parut orfan. Un avertisment fals despre produse care se vand foarte bine se invata
     * repede sa fie ignorat.
     */
    const exempleOrfane: string[] = [];
    /*
     * ⚠ `null` INSEAMNA „nu s-a putut socoti", si nu se amesteca cu zero.
     *
     * Blocul asta e o adaugire tarzie si NEESENTIALA: numara articole ramase la ei. O citire
     * cazuta aici, sau migratia `pepita-articole-exportate` neaplicata inca, arunca dintr-un
     * `throw` care urca in `catch`-ul functiei si sterge TOT ecranul — cate produse active,
     * cate incluse, ce eroare are fiecare — pentru ceva ce nu exista ieri. Deci isi are
     * propriul `catch`.
     */
    let orfane: number | null = partial ? null : 0;
    if (!partial) {
      try {
        /* Plimbare pe cheie, ca la produse: `articol_id` e cheia lor, si nu se schimba. */
        let dupaArticol: string | null = null;
        for (;;) {
          let qa = admin.from("pepita_articole").select("articol_id, combinatie")
            .eq("business_id", businessId).order("articol_id").limit(1000);
          if (dupaArticol) qa = qa.gt("articol_id", dupaArticol);
          const { data, error } = await qa;
          if (error) throw error;
          const randuri = (data ?? []) as { articol_id: string; combinatie: string }[];
          if (randuri.length === 0) break;
          const ultimulArticol = randuri[randuri.length - 1].articol_id;
          if (ultimulArticol === dupaArticol) break;
          dupaArticol = ultimulArticol;
          for (const r of randuri) {
            if (deAcum.has(r.articol_id)) continue;
            orfane = (orfane ?? 0) + 1;
            if (exempleOrfane.length < 20) exempleOrfane.push(r.combinatie || r.articol_id);
          }
          if (randuri.length < 1000) break;
        }
      } catch (e) {
        orfane = null;
        exempleOrfane.length = 0;
        await logError({
          action: "pepita/verificare-orfani",
          message: e instanceof Error ? e.message : String(e),
          businessId, severity: "warning",
        });
      }
    }

    return { active, incluse, cuErori, faraEan, articole, partial, orfane, exempleOrfane, produse, cuProbleme };
  } catch (e) {
    await logError({
      action: "pepita/verificare", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Produsele nu s-au putut verifica." };
  }
}

export interface RandProdusPepita {
  id: string;
  nume: string;
  sku: string | null;
  inclus: boolean;
}

/** Cate produse se arata pe o pagina in alegerea produselor. */
const PRODUSE_PE_PAGINA = 50;

/**
 * Produsele active ale magazinului, cu bifa „pleaca pe Pepita”.
 *
 * ⚠ SE CITESTE O SINGURA PAGINA, cu cautare. Un ecran care ar incarca toate cele
 * zece mii de produse ar fi o pagina care nu se mai deschide de pe telefon, si
 * niciun comerciant nu bifeaza zece mii de randuri cu mana. Pentru „toate” exista
 * comutatorul din setari.
 *
 * ═══ ⚠ DE CE SE NUMARA INTAI, SI DE CE PAGINA E 1-BAZATA ═══
 *
 * Pana pe 22.09.2026 se cerea o felie de 51 de randuri si se spunea doar „mai sunt”:
 * ecranul avea „Înapoi/Înainte” si „Pagina 3”, fara sa stie NICIODATA cate pagini
 * exista. Pe un catalog de 3.351 de produse active, adica 68 de pagini, singura cale
 * spre pagina 60 era sa apesi „Înainte” de 59 de ori. Cu numaratoarea exacta, ecranul
 * poate arata bara casei, cu numere.
 *
 * ⚠ SE NUMARA INAINTE SA SE CEARA FELIA, si pagina se STRANGE la cate exista. Peste
 * capatul randurilor, PostgREST raspunde 416, iar `postgrest-js` arunca atunci chiar
 * numarul pe care serverul tocmai i-l trimisese. Vezi `fereastraPaginii`.
 */
export async function listaProdusePepita(
  businessId: string, cauta = "", pagina = 1,
): Promise<
  { produse: RandProdusPepita[]; pagina: number; pagini: number; total: number; pePagina: number }
  | { error: string }
> {
  const g = await poarta(VEDE_LISTARI, businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();

  try {
    const termen = cauta.trim();
    /* ⚠ Termenul se curata de `%`, `_` si virgula: primele doua sunt joker in `ilike`, iar
       virgula desparte filtrele in PostgREST si ar rupe cererea. */
    const cautare = `%${termen.replace(/[%_,]/g, " ")}%`;

    let qNumar = admin.from("products").select("id", { count: "exact", head: true })
      .eq("business_id", businessId).eq("is_active", true);
    if (termen) qNumar = qNumar.ilike("name", cautare);
    const { count, error: eNumar } = await qNumar;
    if (eNumar) throw eNumar;

    const total = count ?? 0;
    const f = fereastraPaginii(pagina, total, PRODUSE_PE_PAGINA);

    let q = admin.from("products").select("id, name, sku")
      .eq("business_id", businessId).eq("is_active", true);
    if (termen) q = q.ilike("name", cautare);

    /* ⚠ SI DUPA `id`, nu doar dupa nume. Doua produse cu acelasi nume se pot aseza altfel
       la fiecare cerere, iar atunci unul apare pe doua pagini si altul pe niciuna. */
    const { data, error } = await q.order("name").order("id").range(f.deLa, f.panaLa);
    if (error) throw error;
    const felie = (data ?? []) as { id: string; name: string; sku: string | null }[];

    const config = await citesteConfigul(businessId);
    const listari = new Map<string, boolean>();
    if (felie.length > 0) {
      const { data: l, error: eL } = await admin.from("pepita_listari").select("product_id, inclus")
        .eq("business_id", businessId).in("product_id", felie.map((p) => p.id));
      if (eL) throw eL;
      for (const r of (l ?? []) as { product_id: string; inclus: boolean }[]) listari.set(r.product_id, r.inclus);
    }

    return {
      produse: felie.map((p) => ({
        id: p.id, nume: p.name, sku: p.sku,
        inclus: listari.has(p.id)
          ? listari.get(p.id)!
          : config.mod_includere === "toate",
      })),
      pagina: f.pagina,
      pagini: f.pagini,
      total,
      pePagina: PRODUSE_PE_PAGINA,
    };
  } catch (e) {
    await logError({
      action: "pepita/lista-produse", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Lista de produse nu s-a putut citi." };
  }
}

/**
 * Include toate produsele active ale magazinului.
 *
 * ⚠ SCRIE RANDURI, nu schimba modul. Comerciantul poate apoi scoate produse anume,
 * iar modul „doar cele alese” ramane cel care hotaraste ce se intampla cu produsele
 * ADAUGATE MAINE: pe „toate” ar pleca singure, pe „alese” nu. Doua intelesuri
 * diferite, deci doua comenzi diferite.
 */
export async function includeToateProdusePepita(businessId: string, dupa?: string | null) {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();

  try {
    const r = await includeToateActive(admin, businessId, dupa ?? null, new Date().toISOString());

    /*
     * NUMITORUL. O citire ieftina, doar numaratoare, ca omul sa vada „12.000 din 25.000" in loc
     * de un numar singur din care nu se poate afla daca s-a terminat.
     */
    const { count } = await admin.from("products")
      .select("id", { count: "exact", head: true })
      .eq("business_id", businessId).eq("is_active", true);

    revalidatePath(CALE);
    return { ok: true as const, scrise: r.scrise, incomplet: r.incomplet, dupa: r.dupa, dinCate: count ?? null };
  } catch (e) {
    await logError({
      action: "pepita/include-toate", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Produsele nu s-au putut include." };
  }
}

/** Include sau scoate produse din feed. */
export async function setareProdusePepita(
  businessId: string, productIds: string[], inclus: boolean,
) {
  const g = await poarta(SCHIMBA_LISTARI, businessId);
  if ("error" in g) return { error: g.error };
  const ids = [...new Set(productIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true as const, atinse: 0 };
  if (ids.length > 5000) return { error: "Prea multe produse deodată. Alege cel mult 5000." };

  const admin = createAdminClient();
  try {
    /*
     * ⚠ SE VERIFICA CA PRODUSELE SUNT ALE MAGAZINULUI. Citim cu cheia de serviciu,
     * deci RLS nu mai apara, iar lista de id-uri vine din browser. Fara pasul asta,
     * un id strain ar fi scris un rand care leaga magazinul A de produsul lui B.
     */
    const aleLui = new Set<string>();
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await admin.from("products").select("id")
        .eq("business_id", businessId).in("id", ids.slice(i, i + 200));
      if (error) throw error;
      for (const r of (data ?? []) as { id: string }[]) aleLui.add(r.id);
    }
    const bune = ids.filter((id) => aleLui.has(id));
    if (bune.length === 0) return { error: "Niciun produs valid." };

    const acum = new Date().toISOString();
    const { error } = await admin.from("pepita_listari").upsert(
      bune.map((product_id) => ({ business_id: businessId, product_id, inclus, actualizat_la: acum })) as never,
      { onConflict: "business_id,product_id" },
    );
    if (error) throw error;
    revalidatePath(CALE);
    return { ok: true as const, atinse: bune.length };
  } catch (e) {
    await logError({
      action: "pepita/listari", message: e instanceof Error ? e.message : String(e),
      details: { cate: ids.length, inclus }, businessId, severity: "error",
    });
    return { error: "Produsele nu s-au putut salva." };
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE PROBLEMATICE
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Incearca din nou o comanda ramasa in carantina.
 *
 * ⚠ IDEMPOTENTA SI DIN AFARA: a doua apasare pe o comanda deja reparata nu face nimic si
 * spune asta. Socoteala e in `reproceseaza`, aceeasi pe care o foloseste si retrimiterea lor,
 * ca sa nu existe doua adevaruri despre aceeasi comanda.
 */
export async function reproceseazaComandaPepita(businessId: string, externalId: string) {
  const g = await poarta(["integrari.administreaza", "comenzi.editeaza"], businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();
  try {
    /* ⚠ `currency` cerut anume: fara el, moneda magazinului ar veni `undefined`. */
    const { data: setari } = await admin
      .from("store_settings").select("currency").eq("business_id", businessId).maybeSingle();
    const monedaMagazin = String((setari as { currency?: string } | null)?.currency ?? "RON").toUpperCase();

    const r = await reproceseaza(admin, { businessId, monedaMagazin }, externalId);
    revalidatePath(CALE);
    return r;
  } catch (e) {
    await logError({
      action: "pepita/reprocesare", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Comanda nu s-a putut reprocesa." };
  }
}

export interface ComandaProblema {
  externalId: string;
  primitLa: string;
  stare: string;
  motiv: string | null;
  orderId: string | null;
}

/** Cate comenzi in verificare se arata pe o pagina. */
const COMENZI_PE_PAGINA = 20;

/**
 * Comenzile Pepita care au nevoie de verificare.
 *
 * ⚠ SE PAGINEAZA, NU SE TAIE LA 50. Lista se cerea cu `.limit(50)` si atat: peste
 * cincizeci, cardul de sus spunea „73 de comenzi au nevoie de verificare” iar lista
 * de dedesubt arata 50, fara sa spuna nimic, si la restul nu se putea ajunge in
 * niciun fel. O comanda din carantina e o comanda care nu se expediaza: cele
 * nevazute stau pe loc pana le vede cineva.
 */
export async function getComenziProblemaPepita(
  businessId: string, pagina = 1,
): Promise<
  { randuri: ComandaProblema[]; pagina: number; pagini: number; total: number; pePagina: number }
  | { error: string }
> {
  const g = await poarta(VEDE_COMENZI_DIN_AFARA, businessId);
  if ("error" in g) return { error: g.error };
  const admin = createAdminClient();
  try {
    /* ⚠ Acelasi filtru ca la cifra „Cu probleme” din panou: doua filtre diferite ar da doua
       numere diferite pe acelasi ecran. Vezi `getStarePepita`. */
    const { count, error: eNumar } = await admin
      .from("pepita_comenzi").select("id", { count: "exact", head: true })
      .eq("business_id", businessId).neq("stare", "importata");
    if (eNumar) throw eNumar;

    const total = count ?? 0;
    const f = fereastraPaginii(pagina, total, COMENZI_PE_PAGINA);

    const { data, error } = await admin
      .from("pepita_comenzi").select("external_order_id, primit_la, stare, motiv, order_id")
      .eq("business_id", businessId).neq("stare", "importata")
      .order("primit_la", { ascending: false }).order("external_order_id")
      .range(f.deLa, f.panaLa);
    if (error) throw error;
    return {
      randuri: (data ?? []).map((r) => {
        const x = r as { external_order_id: string; primit_la: string; stare: string; motiv: string | null; order_id: string | null };
        return { externalId: x.external_order_id, primitLa: x.primit_la, stare: x.stare, motiv: x.motiv, orderId: x.order_id };
      }),
      pagina: f.pagina,
      pagini: f.pagini,
      total,
      pePagina: COMENZI_PE_PAGINA,
    };
  } catch (e) {
    await logError({
      action: "pepita/comenzi-problema", message: e instanceof Error ? e.message : String(e),
      businessId, severity: "error",
    });
    return { error: "Lista nu s-a putut citi." };
  }
}
