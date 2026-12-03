import { pentruBrowser } from "@/lib/storefront/business-public";
import { incarcaMagazinul } from "@/lib/storefront/antet-magazin";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { adreseFaraSlug } from "@/lib/teme/gazde-demo";
import { after } from "next/server";
import { scrieEvenimentAnalitic } from "@/lib/analitice/scrie";
import { clientIpFromHeaders } from "@/lib/utils/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { MiniStoreRenderer } from "@/components/ministore/MiniStoreRenderer";
import { sloturiContinutLiber } from "@/components/storefront/sloturi-pe-server";
import { continuturiInSectiune, faraDesignulBrut } from "@/lib/storefront/design/continut-publicat";
import { UrmaCautarePixel } from "@/components/storefront/UrmaCautarePixel";
import { EvenimentTheMarketer } from "@/components/storefront/EvenimentTheMarketer";
import { ierarhieDupaNume } from "@/lib/themarketer/feed-categorii";
import { SuspendedStorePage } from "@/components/ministore/SuspendedStorePage";
import { CHEIE_BRAND, construiesteFateteDinJetoane, jeton, type Fateta } from "@/lib/storefront/catalog/facets";
import {
  branduriMagazin, caleBrand, dateStructurateBrand, filtruJetonBrand, jetonBrand, potrivesteBrand, valoareBrand, type BrandMagazin,
} from "@/lib/storefront/catalog/branduri-magazin";
import { alegePalier } from "@/lib/storefront/catalog/tier";
import { cautaPeServer, sortareLaCautare } from "@/lib/storefront/catalog/cauta-server";
import {
  cautareaFaraBife, fateteleCautarii, fatetelePaginii, type FiltreCatalog,
} from "@/lib/storefront/catalog/fatete-context";
import { numeSubarbore } from "@/lib/storefront/catalog/subarbore";
import { citesteSetariMagazin } from "@/lib/storefront/catalog/shop-settings";
import { COLOANE_PROIECTIE, dinProiectie, proiectieDb, type RandProiectie } from "@/lib/storefront/catalog/din-proiectie";
import { radacinaMagazinCuFiltre, slugCategorie } from "@/lib/storefront/category-href";
import { shopHref, shopOnPage } from "@/lib/storefront/design/commerce";
import { resolveDesign } from "@/lib/storefront/design/parse";
import { esteEditorDeDesign } from "@/lib/storefront/design/preview-protocol";
import { ciornaDeRandat } from "@/lib/storefront/design/ciorna-proprietarului";
import { magazinCuCiorna, pcCuCiorna } from "@/lib/storefront/design/continut-ciorna";
import { eCerereDeActiune, seMasoaraVizita } from "@/lib/storefront/vizita-de-masurat";
import { parseStoreMode } from "@/lib/storefront/store-mode";
import { citesteFiltreDinAdresa } from "@/lib/storefront/catalog/url";
// Categoriile si rezumatul: aceleasi incarcatoare, cu `cache()`, ca metadata paginii.
import { categoriiMagazin, rezumatMagazin } from "@/lib/storefront/catalog/context-descriere";
import { preturiFaraTva } from "@/lib/storefront/catalog/descriere-generata";
import { sortareEfectivaGrila } from "@/lib/storefront/catalog/sortare-efectiva";
// Ce declara pagina despre sine (JSON-LD) sta separat, intr-un modul rulat in probe.
import {
  dateStructuratePaginaCatalog, numeCategoriiDinProduse, potrivesteCategorie, type ArgumentePaginaMagazin,
} from "@/lib/storefront/catalog/metadata-magazin";
import type { StorefrontProduct } from "@/lib/storefront/product.types";
import type { Json } from "@/types/database.types";
import { parseStoreSeo, storeBaseUrl } from "@/lib/seo";
import { clasificaSursa, taraDinAnteturi, referrerScurt, primaValoare } from "@/lib/storefront/sursa-vizita";
import { permalinkuriDin } from "@/lib/storefront/permalinkuri";
import { culoareMagazin } from "@/lib/storefront/culoare-magazin";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { abonamentulOpresteVitrina } from "@/lib/abonament/forma";

/*
 * Metadata sta in `metadata-magazin.ts`, fara JSX, ca sa poata fi rulata in probe.
 * Reexportata de aici, deci rutele o importa ca pana acum.
 */
export { metadataMagazin } from "@/lib/storefront/catalog/metadata-magazin";

/**
 * Pagina de catalog si paginile de categorie, dintr-un singur loc.
 *
 * `/magazin` si `/magazin/<categorie>` sunt aceeasi pagina cu o categorie fixata
 * din cale. Scrise ca doua rute independente, ar fi trebuit tinute in sincron pe
 * sapte lucruri care n-au nimic de-a face cu categoriile — modul „un singur
 * produs", magazinul suspendat, ciorna de design, ferestrele de 1000 de randuri,
 * fatetele calculate inainte de slimuire, analitica, curatarea ciornei din
 * props. Prima nepotrivire ar fi fost una tacuta: o pagina de categorie care
 * vinde mai departe dintr-un magazin suspendat.
 */

/** Argumentele paginii; comentariul lor sta langa `metadataMagazin`. */
type Argumente = ArgumentePaginaMagazin;

type CategorieMinima = { id: string; name: string; parent_id: string | null };

/**
 * Pe pagina unui brand, filtrul „Brand” din bara laterala n-are ce cauta: brandul e
 * deja fixat de cale, iar o bifa pe alt brand ar fi dat o grila goala (SI intre chei).
 */
function faraFatetaBrand(fatete: Fateta[], pePaginaBrand: boolean): Fateta[] {
  return pePaginaBrand ? fatete.filter((f) => f.cheie !== CHEIE_BRAND) : fatete;
}

export async function RandeazaMagazin({ slug, sp, categorieSlug, brandSlug, esteCautare }: Argumente) {
  const supabase = await createClient();
  /*
   * Randul de magazin vine din citirea DEDUPLICATA a antetului, nu dintr-o a doua
   * interogare. Layout-ul l-a adus deja in aceeasi randare, cu `cache()` din React.
   *
   * `incarcaMagazinul` poarta si refuzul: citirea de dinainte trecea prin RLS
   * (`is_published = true`), deci pentru un strain un magazin nepublicat intorcea
   * nimic si pagina raspundea 404. Aceeasi purtare, acum scrisa explicit.
   */
  const { data: { user } } = await supabase.auth.getUser();
  const acces = await incarcaMagazinul(slug, user?.id);
  if (!acces) notFound();
  const { business, esteProprietar: isOwner } = acces;

  const admin = createAdminClient();
  const { data: setariCitite } = await admin
    .from("store_settings")
    // Coloanele de TVA: descrierea din `CollectionPage` scrie „fără TVA" langa pret
    // exact cand o scrie si `<head>`-ul (`preturiFaraTva`). Nu pleaca in browser,
    // vezi `setariDeTrimis`.
    .select("id, business_id, page_content, store_policies, default_shipping_cost, free_shipping_threshold, min_order_amount, storefront_design, vat_enabled, prices_include_vat")
    .eq("business_id", business.id)
    .single();

  const host = (await headers()).get("host")?.split(":")[0] ?? "";
  const basePath = adreseFaraSlug(host, { slug, custom_domain: business.custom_domain }) ? "" : `/${slug}`;

  // Ciorna se randeaza DOAR in editorul de design, exact ca pe pagina
  // principala; pana la Publica, vizitatorii vad versiunea publicata.
  //
  // ⚠ Nu pe `preview=1`: il pune si „Editeaza magazinul", care nu stie nimic
  // despre ciorne. Regula sta intr-un singur loc, in `preview-protocol.ts`,
  // fiindca prima oara cele doua suprafete au divergat tacut exact aici.
  const isPreview = sp.preview === "1";
  const esteEditorDesign = esteEditorDeDesign(sp as { preview?: string; editor?: string }, isOwner);
  // Ciorna se citeste separat (`ciornaDeRandat`), nu in randul de setari care pleaca in browser.
  // Etapa 6: in editor, si continutul ei nepublicat, peste `page_content` si `business`.
  const ciorna = await ciornaDeRandat(admin, business.id, esteEditorDesign);
  const storeSettings = setariCitite && {
    ...setariCitite,
    page_content: pcCuCiorna((setariCitite.page_content ?? {}) as Record<string, unknown>, ciorna.continut) as typeof setariCitite.page_content,
  };
  const magazin = magazinCuCiorna(business, ciorna.continut);
  const resolved = resolveDesign(ciorna.ciorna ?? storeSettings?.storefront_design, {
    primaryColor: culoareMagazin(magazin.primary_color),
    pageContent: (storeSettings?.page_content as Record<string, unknown>) ?? {},
    features: (business.features as Record<string, unknown>) ?? {},
    coverUrl: magazin.cover_url,
    tagline: business.tagline,
  });
  // Citite o data, aici: le cer si felierea de pe server (`perPage`), si titlul
  // catalogului din firimituri si din `CollectionPage`.
  const setari = citesteSetariMagazin(resolved.design);

  /*
   * Magazinul cu un singur produs n-are catalog, prin definitie.
   *
   * Verificarea NU e in tiparul copiat de la cos, si lipsa ei ar fi anulat
   * dintr-o data cele trei reguli ale modului: pagina principala randeaza
   * produsul in locul catalogului, `/product/*` face 301 catre ea, iar sitemapul
   * nu listeaza produse. O pagina care le arata pe toate, indexabila, ar fi
   * ocolit toate trei. Se verifica INAINTEA gate-ului de design.
   */
  if (parseStoreMode((storeSettings?.page_content as Json) ?? null).mode === "one_product") {
    redirect(radacinaMagazinCuFiltre(basePath, sp));
  }

  /*
   * Magazinul are produsele pe pagina principala: pagina de CATALOG n-are ce cauta.
   * Redirect, nu 404 — un link vechi trebuie sa duca in magazin, nu intr-o pagina de
   * eroare.
   *
   * ⚠ PAGINA DE REZULTATE FACE EXCEPTIE, si asta e chiar rostul ei.
   *
   * Cautarea din header e in toate cele sapte design-uri. Daca rezultatele ar depinde
   * de o alegere de design, ar fi dus la o pagina adevarata la unii comercianti si
   * inapoi pe pagina principala — peste erou, peste randurile de produse — la altii.
   * Chiar ce a raportat eSAFE: „sunt tot pe pagina principala".
   */
  const pc = (storeSettings?.page_content as Record<string, unknown>) ?? {};
  // Prefixele din Setari > Permalink-uri (implicit `magazin` si `brand`).
  const prefixe = permalinkuriDin(pc);
  const faraImagini = pc.hide_products_without_images === true;
  const faraStocAscuns = pc.hide_out_of_stock_products === true;

  /*
   * Brandul din cale, cand pagina e a unui brand. Aceeasi lista (cu `cache()`) ca
   * metadata, deci aceeasi potrivire.
   *
   * ⚠ `null` = lista N-A PUTUT fi citita, nu „nu exista": atunci eroare (500), nu 404.
   * Un 404 pe o pagina adevarata o scoate din index; un 500 il face pe Google sa revina.
   */
  let brandPagina: BrandMagazin | null = null;
  if (brandSlug) {
    const branduri = await branduriMagazin(business.id, faraImagini, faraStocAscuns);
    if (!branduri) throw new Error(`[branduri] lista magazinului ${business.slug} n-a putut fi citita`);
    brandPagina = potrivesteBrand(branduri, brandSlug);
    if (!brandPagina) notFound();
  }

  // Fara pagina de catalog, brandul pleaca pe prima pagina ca filtru (`?brand=`).
  //
  // ⚠ In editorul de design NU. Previzualizarea vine aici in clipa in care
  // proprietarul alege un design de tip pagina pentru „Pagina Magazin”, iar
  // ciorna ajunge in baza abia dupa o secunda: redirectat pe ciorna veche, cadrul
  // ramanea pe prima pagina (vazut 25.10.2026, ca la cos). Varianta o da designul
  // primit prin mesaj.
  if (!esteCautare && !shopOnPage(resolved.design) && !esteEditorDesign) {
    redirect(radacinaMagazinCuFiltre(basePath, brandPagina ? { ...sp, [CHEIE_BRAND]: valoareBrand(brandPagina.nume) } : sp));
  }

  if (!business.is_published && !isOwner) redirect(radacinaMagazinCuFiltre(basePath, sp));

  // Magazin suspendat sau abonament expirat: pagina principala arata deja
  // „suspendat", dar de aici se putea cumpara mai departe. Aceeasi verificare ca
  // pe rutele frate de cos si de finalizare; proprietarul trece.
  if (!isOwner) {
    let suspendat = business.suspended_until ? new Date(business.suspended_until) < new Date() : false;
    /* Abonamentul MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md), nu al contului. */
    if (!suspendat) suspendat = abonamentulOpresteVitrina(await abonamentulMagazinului(admin, business.id));
    if (suspendat) {
      return (
        <SuspendedStorePage
          businessName={business.store_name ?? business.business_name}
          primaryColor={culoareMagazin(business.primary_color)}
          phone={business.phone}
        />
      );
    }
  }

  /*
   * Ordinea: agregatele INTAI, decizia, apoi produsele.
   *
   * Decizia „cine feliaza" are nevoie de numarul total, care sta in rezumat.
   * Citit dupa produse, palierul server ar fi citit si tot catalogul, SI pagina —
   * adica exact invers decat scopul. Rezumatul si categoriile sunt amandoua
   * ieftine (un rand, respectiv cateva zeci), deci valul asta nu costa nimic.
   */
  /*
   * ⚠ Prin ACELEASI incarcatoare ca metadata (`context-descriere.ts`), cu `cache()`.
   *
   * `generateMetadata` le-a cerut deja in aceeasi randare, cu aceleasi argumente,
   * deci aici nu mai costa nimic. Selectul si ordinea sunt cele de dinainte
   * (`sort_order`, `id`), iar filtrul rezumatului e pe AMBELE comutatoare.
   *
   * Categoriile se citesc acum cu cheia de serviciu, nu cu clientul vizitatorului.
   * Randurile sunt aceleasi: politica publica da categoriile magazinelor PUBLICATE,
   * iar proprietarul le vede pe ale lui; un strain ajunge aici numai pe un magazin
   * publicat (nepublicatul a fost redirectat mai sus).
   */
  const [rezumat, categoriiCitite] = await Promise.all([
    rezumatMagazin(business.id, faraImagini, faraStocAscuns),
    categoriiMagazin(business.id),
  ]);

  /*
   * Ce pleaca in browser: lista FARA subarborii stinsi, plus numele lor.
   *
   * Amandoua se calculeaza pe server (`categoriiMagazin`). Trimisa intreaga, lista
   * ar fi ajuns in HTML-ul fiecarui vizitator cu tot cu raioanele scoase din
   * magazin: randuri pe care browserul nu le randeaza niciodata, dar care se citesc
   * din sursa paginii. Numele stinse merg separat, fiindca grila are nevoie de ele
   * ca sa scoata produsele acelor categorii.
   */
  const categoriiDeNavigat = categoriiCitite.vizibile;
  const numeStinse = categoriiCitite.stinse;

  /*
   * Fara rezumat, palierul client — si nu e un caz teoretic: un magazin nou n-are
   * randuri pana la prima trecere a cronului. Calea veche merge oricum, deci
   * lipsa rezumatului intarzie castigul, nu strica pagina.
   */
  const palier = rezumat
    ? alegePalier({ pageContent: pc, totalProduse: rezumat.total, publicat: business.is_published === true })
    : "client";
  const peServer = palier === "server";



  /*
   * Categoria din cale, daca pagina e a unei categorii.
   *
   * Se cauta si printre numele de categorie purtate DOAR de produse: importurile
   * lasa des categorii care nu exista in tabel, iar acelea apar in navigare ca
   * „orfane". O pagina 404 pentru un link pe care magazinul singur il arata ar
   * fi cel mai prost raspuns cu putinta.
   */
  let categorieDinCale: (CategorieMinima & { areCopii: boolean; numeParinte: string | null }) | null = null;
  let numeCategorie = "";
  if (categorieSlug) {
    // Cautarea se face in lista VIZIBILA: pagina unei categorii stinse trebuie sa
    // raspunda 404, nu sa-si arate raftul pe alta usa.
    const gasita = potrivesteCategorie(categoriiDeNavigat, categorieSlug);
    if (gasita) {
      numeCategorie = gasita.name;
      categorieDinCale = {
        id: gasita.id,
        name: gasita.name,
        parent_id: gasita.parent_id,
        areCopii: categoriiDeNavigat.some((c) => c.parent_id === gasita.id),
        numeParinte: categoriiDeNavigat.find((c) => c.id === gasita.parent_id)?.name ?? null,
      };
    } else {
      // Categoriile purtate DOAR de produse. Pe palierul server vin din rezumat;
      // pe client se citesc dintr-o interogare dedicata, ca sa nu depinda de
      // produsele care se incarca abia mai jos. Numele stinse ies si de aici,
      // altfel o categorie stinsa si-ar fi gasit pagina pe usa din dos.
      const orfane = (rezumat
        ? rezumat.categorii
        : (await numeCategoriiDinProduse(business.id)).map((c) => c.name))
        .filter((n) => !numeStinse.has(n));
      const numeOrfan = potrivesteCategorie(orfane.map((n) => ({ name: n })), categorieSlug)?.name;
      if (!numeOrfan) notFound();
      numeCategorie = numeOrfan;
    }
  }

  /*
   * Fatetele vin din jetoanele deja calculate de proiector.
   *
   * Se calculau aici, pe randul BRUT, fiindca brandul si specificatiile stau in
   * `page_sections` si nu supravietuiau slimuirii — deci pagina trebuia sa
   * citeasca tot randul doar ca sa afle dupa ce se poate filtra. Acum perechile
   * sunt scrise o data, la salvarea produsului, si se citesc ca `text[]`.
   *
   * Politica ramane NESCHIMBATA: aceleasi praguri, aceeasi deduplicare, aceeasi
   * ordonare. `construiesteFateteDinJetoane` trece prin exact aceeasi agregare ca
   * `construiesteFatete`; difera doar de unde vin perechile.
   */
  /*
   * Fatetele, filtrele si produsele — pe calea palierului.
   *
   * DEPENDENTA CIRCULARA, si cum se rupe: RPC-ul are nevoie de filtrele parsate;
   * `citesteFiltreDinAdresa` are nevoie de lista de fatete, ca sa stie ce chei din
   * adresa sunt valide; iar fatetele se construiau din produse. Pe server nu se
   * pot astepta produsele. Deci pe server fatetele vin din REZUMAT (exista deja),
   * iar pe client raman construite din produse, ca pana acum. Doua cai, fiecare cu
   * sursa ei de adevar.
   *
   * Politica de fatete e aceeasi in ambele: `construiesteFateteDinJetoane` a scris
   * rezumatul, si tot ea ruleaza pe calea client.
   */
  // Valori de pornire, nu implicite cu inteles: a doua ramura ruleaza ori de cate
  // ori prima n-a reusit, deci amandoua le rescriu. Sunt aici doar fiindca `tsc`
  // nu poate dovedi ca `if (...) {} if (!reusit) {}` acopera totul.
  let fateteDePagina: Fateta[] = [];
  let jetoaneDePagina: string[] = [];
  let cheiFateteMagazin: string[] | undefined;
  let products: StorefrontProduct[] = [];
  let totalVizibile = 0;
  let totalFiltrate = 0;
  let filtre = citesteFiltreDinAdresa(sp, []);

  let reusitPeServer = false;
  if (peServer && rezumat) {
    /*
     * Rezumatul spune CE E FILTRU in magazinul asta: fatetele lui si vocabularul (toate valorile cu
     * cel putin doua produse). Din ele se valideaza adresa. CE SE ARATA in bara se hotaraste mai
     * jos, din contextul paginii (`fatete-context.ts`): aratat ca atare, rezumatul oferea pe pagina
     * unei categorii valori pe care niciun produs al ei nu le avea.
     */
    const fateteMagazin = faraFatetaBrand(rezumat.fatete?.fatete ?? [], !!brandPagina);
    const vocabular = rezumat.fatete?.jetoane ?? [];
    filtre = citesteFiltreDinAdresa(sp, fateteMagazin, vocabular);

    // EXACT marimea pe care o calculeaza si renderer-ul (`PRODUCTS_PER_PAGE`).
    // Diferite, felierea de pe server si numarul de pagini din browser s-ar
    // contrazice: ultima pagina ar fi goala, sau ar lipsi produse de pe ea.
    const perPagina = setari.perPage;

    /*
     * Sortarea EFECTIVA, nu cea din adresa.
     *
     * Clientul o compune ca `sortare || sortareImplicita || default_sort`
     * (MiniStoreRenderer). Trimis brut, un `?sort=` lipsa insemna pe server
     * „ordinea de catalog" si in browser „newest" — aceleasi produse, alta
     * ordine, deci alte pagini. Testul diferential a prins asta pe 20 din 20 de
     * carduri pe prima pagina.
     */
    // Formula sta in `sortare-efectiva.ts`: aceeasi ordine o cere si descrierea
    // paginii, care numeste primele produse din grila.
    const sortareEfectiva = sortareEfectivaGrila(filtre.sortare, setari.sortareImplicita, pc);

    /*
     * Categoria vine SI din `?cat=`, nu doar din cale.
     *
     * `?cat=` poate purta numele categoriei sau ID-ul ei (linkurile de meniu).
     * Ignorate aici, serverul intorcea tot catalogul in timp ce browserul filtra
     * — server 20, client 7. Aceeasi traducere ca `initialCategory` de mai jos;
     * calea bate interogarea, fiindca pagina se numeste dupa ea.
     */
    const categoriaCeruta = numeCategorie
      || (filtre.categorie && categoriiDeNavigat.find((c) => c.id === filtre.categorie)?.name)
      || filtre.categorie
      || "";
    // Subarborele se ia din lista vizibila: o subcategorie stinsa n-are ce cauta
    // in filtrul parintelui ei aprins. RPC-ul taie oricum si el, pe aceeasi
    // regula (`public.categorii_ascunse`); aici e ca cele doua sa ceara la fel.
    const numeleFiltrate = categoriaCeruta ? numeSubarbore(categoriiDeNavigat, categoriaCeruta) : null;
    // Grupate pe cheie: SAU inauntru, SI intre chei — ca `trecefiltrele`.
    const filtreRpc: FiltreCatalog = {
      categorii: numeleFiltrate,
      pretMin: filtre.pretMin,
      pretMax: filtre.pretMax,
      reduceri: filtre.reduceri,
      stoc: filtre.stoc,
      faraImagini,
      faraStocAscuns,
      fatete: [
        ...Object.entries(filtre.fatete).map(([cheie, valori]) => valori.map((v) => jeton(cheie, v))),
        // Brandul paginii: un grup de SI in plus, pe jetonul pe care il poarta fiecare produs al lui.
        ...(brandPagina ? [[jetonBrand(brandPagina.nume)]] : []),
      ],
    };

    let pag: { randuri: RandProiectie[]; total: number } | null = null;
    // Bara de filtre a paginii. Porneste de la a magazinului si e inlocuita de fiecare ramura cu
    // numaratoarea ei; ramane a magazinului numai daca numaratoarea n-a iesit.
    let fateteInContextulPaginii = fateteMagazin;
    const cerereFatete = {
      businessId: business.id, slug: business.slug,
      fatete: fateteMagazin, vocabular, selectie: filtre.fatete, filtre: filtreRpc,
    };
    if (filtre.cautare.trim()) {
      /*
       * Cu `?q=`, pagina vine din cautare, nu din `catalog_pagina`.
       *
       * Sortarea e ALTA aici: cat timp se cauta si adresa nu cere explicit o
       * sortare, ordinea e RELEVANTA — nu implicitul magazinului. Vezi
       * `sortareLaCautare`, unde sta motivul si de ce e o functie cu nume.
       *
       * `null` inseamna „nu pot raspunde" (magazin neindexat, cuvant prea comun,
       * RPC picat), NU „zero rezultate": atunci `reusitPeServer` ramane fals si
       * pagina cade pe calea veche, cu catalogul intreg si cautarea in browser.
       */
      /*
       * Cu filtre bifate, cautarea se intreaba de doua ori, in paralel: o data cu ele (grila) si o
       * data fara (numaratoarea filtrelor, care nu tine seama de bifele propriei fatete). Fara
       * bife, a doua intrebare nu pleaca. Vezi `fatete-context.ts`.
       */
      const [gasita, faraBife] = await Promise.all([
        cautaPeServer({
          businessId: business.id,
          q: filtre.cautare,
          filtre: filtreRpc,
          sortare: sortareLaCautare(filtre.sortare),
          limit: perPagina,
          offset: (filtre.pagina - 1) * perPagina,
          slug: business.slug,
        }),
        cautareaFaraBife({ businessId: business.id, slug: business.slug, q: filtre.cautare, filtre: filtreRpc }),
      ]);
      pag = gasita;
      if (gasita) {
        fateteInContextulPaginii = fateteleCautarii({
          fatete: fateteMagazin, vocabular, selectie: filtre.fatete,
          grupuri: filtreRpc.fatete,
          gasite: gasita.jetoaneGasite,
          gasiteFaraBife: faraBife?.jetoaneGasite ?? null,
        });
      }
    } else {
      // Numaratoarea filtrelor pleaca odata cu pagina, pe ACELASI obiect de filtre: pagina nu
      // asteapta in plus, iar bara nu poate numara altceva decat arata grila.
      const [{ data: raspuns, error: eroareRpc }, fateteNumarate] = await Promise.all([
        proiectieDb().rpc("catalog_pagina", {
          p_business: business.id,
          p_filtre: { ...filtreRpc, sortare: sortareEfectiva },
          p_limit: perPagina,
          p_offset: (filtre.pagina - 1) * perPagina,
        }),
        fatetelePaginii(cerereFatete),
      ]);
      fateteInContextulPaginii = fateteNumarate;
      /*
       * Un RPC stricat NU are voie sa randeze un catalog gol.
       *
       * Exact asta s-a intamplat la prima aprindere: `categorii: null` facea
       * functia sa arunce (`jsonb_array_elements` pe un null JSON), clientul
       * Supabase inghitea eroarea in `data: null`, si magazinul afisa
       * „0 din 1049 produse" — fara nicio urma nicaieri. Un catalog gol arata a
       * magazin fara marfa, nu a defect, deci nu-l raporteaza nimeni.
       *
       * De acum orice esec se scrie in loguri SI cade pe calea veche. Aia e mai
       * lenta, dar e intreaga; palierul server e o optimizare, si o optimizare
       * n-are voie sa fie singurul drum catre produse.
       */
      if (eroareRpc || !raspuns) {
        console.error(`[catalog] catalog_pagina a esuat pentru ${business.slug}:`, eroareRpc?.message ?? "raspuns gol");
      }
      pag = (raspuns ?? null) as { randuri: RandProiectie[]; total: number } | null;
    }
    /*
     * Fara indici de fateta (`f`) si fara dictionar, pe palierul server.
     *
     * Amandoua exista pentru filtrarea din BROWSER (`trecefiltrele`), iar aici filtreaza baza:
     * browserul nu le citea. Plecau totusi in HTML-ul fiecarei pagini de catalog, cu dictionarul
     * intreg al magazinului. De cand dictionarul poarta tot vocabularul (nu doar primele patruzeci
     * de valori ale fiecarei fatete), ar fi plecat de doua ori mai mult, tot degeaba.
     */
    products = (pag?.randuri ?? []).map(dinProiectie);
    if (pag) {
      totalVizibile = rezumat.total;
      totalFiltrate = pag.total;
      reusitPeServer = true;
      fateteDePagina = fateteInContextulPaginii;
      jetoaneDePagina = [];
      // Bara arata doar fatetele cu produse AICI; ce e parametru al catalogului in adresa se
      // judeca in continuare dupa toate fatetele magazinului.
      cheiFateteMagazin = fateteMagazin.map((f) => f.cheie);

      /*
       * O pagina dincolo de ultima e 404, nu o pagina goala.
       *
       * `?page=500` pe un catalog de 53 de pagini randa un catalog fara niciun
       * produs, cu raspuns 200. Search Console citeste asta ca SOFT 404 si ii
       * scade increderea in restul paginilor de acelasi fel — adica exact in
       * paginile 2..N pentru care s-a facut toata paginarea crawlabila.
       *
       * `notFound()` se cheama AICI, in componenta care randeaza pagina, nu
       * intr-o bucata de sub `<Suspense>`: aruncat de acolo, invelisul ar fi fost
       * deja trimis cu 200 si raspunsul ar fi ramas 200 cu un 404 desenat
       * inauntru. Vezi [[suspense-coaja-pagini]].
       *
       * Pagina 1 goala NU e 404: un magazin fara produse, sau un filtru fara
       * rezultate, sunt raspunsuri valide si trebuie sa arate mesajul lor.
       */
      if (filtre.pagina > 1 && products.length === 0) notFound();
    }
  }

  if (!reusitPeServer) {
    const productsRaw = await fetchAllRows("storefront.magazin.products", (from, to) => {
      let q = proiectieDb()
        .from("catalog_produs")
        .select(COLOANE_PROIECTIE)
        .eq("business_id", business.id);
      // Pe pagina unui brand, browserul primeste numai produsele lui: acelasi jeton ca pe server.
      // `text[]`: literalul cu ghilimele, nu `.contains(..., [jeton])` (vezi `filtruJetonBrand`).
      if (brandPagina) q = q.filter("fatete", "cs", filtruJetonBrand(brandPagina.nume));
      return q
        .order("is_featured", { ascending: false })
        .order("sort_order")
        .order("product_id")
        .range(from, to);
    });
    const randuri = productsRaw as unknown as RandProiectie[];
    const index = construiesteFateteDinJetoane(
      randuri.map((r) => ({ id: r.product_id, fatete: r.fatete })),
    );
    // Fatetele si vocabularul magazinului; pe pagina lui, browserul le numara din nou la fiecare
    // filtru (`MiniStoreRenderer`, `fateteAratate`): aici are toate produsele in mana.
    fateteDePagina = faraFatetaBrand(index.fatete, !!brandPagina);
    jetoaneDePagina = index.jetoane;
    filtre = citesteFiltreDinAdresa(sp, fateteDePagina, jetoaneDePagina);
    // Adnotarea tabloului, nu un cast: `as StorefrontProduct` ar fi trecut chiar
    // daca lipsea un camp, fiindca tipul tinta e asignabil catre forme mai sarace.
    products = randuri.map((r) => {
      const p = dinProiectie(r);
      const f = index.perProdus.get(r.product_id);
      return f ? { ...p, f } : p;
    });
    // Pe palierul client numerele se calculeaza oricum in browser; astea sunt
    // doar valorile de pornire.
    totalVizibile = products.length;
    totalFiltrate = products.length;
  }

  /*
   * DACA S-A CAZUT PE CALEA VECHE, BROWSERUL TREBUIE SA AFLE.
   *
   * `palier` spune ce s-a DECIS; asta spune ce s-a INTAMPLAT, si numai al doilea
   * are voie sa ajunga la renderer. Trimis „server" peste un `products` care e
   * catalogul INTREG, renderer-ul nu mai filtreaza, nu mai sorteaza si mai ales nu
   * mai feliaza — deci pagina ar fi randat toate cele 1.049 de carduri deodata,
   * nefiltrate si necautate, la o adresa care cerea douazeci.
   *
   * Defectul exista deja pe calea de eroare a RPC-ului, unde era rar. Cautarea il
   * face obisnuit: un cuvant prea comun cade pe calea veche prin proiectare.
   */
  const palierRandat = reusitPeServer ? palier : "client";

  // Analitica: aterizarile directe pe pagina de catalog sunt vizite reale, la
  // fel ca cele pe pagina principala. Aceleasi excluderi — proprietarul si
  // gazdele care nu sunt de productie, ca preview-ul sa nu scrie in statistici.
  // Si santinela: regula intreaga, cu motivul ei, sta in `vizita-de-masurat.ts`.
  const anteturi = await headers();
  const ua = anteturi.get("user-agent") ?? "";
  if (seMasoaraVizita({ esteProprietar: isOwner, host, userAgent: ua, dinActiune: eCerereDeActiune(anteturi) })) {
    const device = /mobile/i.test(ua) ? "mobile" : /tablet/i.test(ua) ? "tablet" : "desktop";
    /*
      ═══ ⚠ SURSA SE MASOARA, NU SE PRESUPUNE (02.09.2026) ═══

      `source`, `referrer` si `metadata` nu se scriau NICIODATA: 0 randuri
      completate din 15.306. Dar panoul comerciantului are o sectiune „Surse de
      trafic", iar acolo lipsa devenea afirmatie (`e.source ?? "direct"`).

      Deci fiecare comerciant vedea „Direct 100%" — o cifra pe care se taie
      bugete de reclama. Nu lipsea o cifra; era una FALSA.

      Iar `country` era scris in cod ca `"RO"`, pentru orice vizitator din lume.

      ⚠ TOT CE SE CITESTE DIN ANTETURI SE CITESTE AICI, in randare. In `after`
      nu se mai poate — vezi nota de mai jos.
    */
    const referrerBrut = anteturi.get("referer");
    const sursaVizitei = clasificaSursa({
      utmSource: primaValoare(sp.utm_source),
      gclid: primaValoare(sp.gclid),
      fbclid: primaValoare(sp.fbclid),
      ttclid: primaValoare(sp.ttclid),
      referrer: referrerBrut,
      gazdaProprie: host,
    });
    const taraVizitatorului = taraDinAnteturi(anteturi);
    const referrerVizitei = referrerScurt(referrerBrut);

    // `after`, ca pe pagina principala: un `.then()` lasat sa atarne nu tine
    // raspunsul, dar nici nu e garantat sa apuce sa se scrie. Antetele se citesc
    // AICI, nu in callback. Nu face ruta dinamica.
    //
    // Scriem cu SERVICE ROLE, nu cu clientul vizitatorului. Politica publica de
    // INSERT (`with_check true`) a fost stearsa: permitea oricui cu cheia anon
    // sa injecteze evenimente pentru ORICE magazin — statistici otravite si
    // crestere necontrolata a bazei. Serverul stie deja ce magazin randeaza.
    const ipVizitator = clientIpFromHeaders(anteturi);
    /*
     * Limita pe IP inaintea scrierii.
     *
     * Scrierea de analitice era SINGURA scriere publica fara NICIUN limitator —
     * nici in memorie, nici durabil. Un script care cere `/{slug}` in bucla
     * insereaza un rand la fiecare cerere, cu service role, deci ocolind si RLS-ul
     * si orice plafon. Tabela a ajuns a cincea ca marime a bazei doar din trafic
     * NORMAL; e cel mai ieftin mod de a umfla baza platformei si de a otravi
     * statisticile unui comerciant.
     *
     * Exact atacul pentru care s-a sters deja politica publica de INSERT — doar ca
     * atunci s-a inchis usa clientului si a ramas deschisa cea a serverului.
     *
     * Sta INAUNTRUL lui `after`, deci nu intra pe drumul raspunsului. Iar `ip` se
     * citeste AICI, in randare: antetele nu se pot citi din callback.
     */
    after(async () => {
      /* ⚠ Un singur loc scrie evenimentele, ca sesiunea si vizitatorul sa nu
         ajunga iar in doua copii: vezi `@/lib/analitice/scrie`. */
      await scrieEvenimentAnalitic({
        businessId: business.id,
        fel: "visit",
        ip: ipVizitator,
        userAgent: ua,
        device,
        source: sursaVizitei,
        referrer: referrerVizitei,
        country: taraVizitatorului,
        /* Calea, cat sa se poata deosebi catalogul de o categorie anume. */
        path: brandPagina
          ? `/${prefixe.brand}/${brandPagina.segment}`
          : categorieSlug ? `/${prefixe.magazin}/${categorieSlug}` : `/${prefixe.magazin}`,
      });
    });
  }

  // `?cat=` poate purta numele categoriei (headere, footer) sau id-ul ei
  // (linkurile de meniu de tip categorie). Filtrul lucreaza pe nume, deci
  // id-urile se traduc aici; altfel linkul din meniu ar duce la un catalog gol.
  // Categoria din cale bate orice `?cat=`: pagina se numeste dupa ea.
  const initialCategory = numeCategorie
    || (filtre.categorie && categoriiDeNavigat.find((c) => c.id === filtre.categorie)?.name)
    || filtre.categorie
    || "toate";

  /*
   * `storeSettings` ajunge INTREG ca prop la o componenta de client, iar React serializeaza
   * props-urile in HTML. Coloana de ciorna nici nu se mai cere in rand (o citeste
   * `ciornaDeRandat`, numai pentru proprietar in editor).
   */
  const setariDeTrimis = storeSettings
    ? (() => {
        // Coloanele de TVA s-au cerut doar pentru descriere. Grila nu le citeste, deci
        // n-au ce cauta in props: ce e acolo ajunge in HTML-ul fiecarui vizitator.
        const { vat_enabled: _tva, prices_include_vat: _preturiCuTva, ...rest } = storeSettings;
        // Nici designul brut (etapa 9): ar fi dus in HTML toate blocurile „Conținut liber”, necuratate.
        return faraDesignulBrut(rest);
      })()
    : null;

  /*
   * Datele structurate se compun in `dateStructuratePaginaCatalog` (fara JSX, deci
   * rulat in probe). Acolo stau si regula „contextul descrierii se cere NUMAI cand
   * pagina isi scrie datele structurate" (ciorna, `/cautare`, `?cat=`, adresele filtrate
   * si categoriile fara produse nu platesc cele doua RPC-uri), si descrierea, prin
   * ACELASI `descrierePaginiiCatalog` ca `<head>`-ul: `CollectionPage` spune EXACT ce
   * spune meta.
   *
   * ⚠ Aici raman doar intrarile, fiecare cu sursa ei din randare.
   */
  const dateStructurate = brandPagina
    ? dateStructurateBrand({
        brand: brandPagina,
        business,
        radacina: storeBaseUrl(business),
        titluCatalog: setari.titlu,
        sp,
        noindexMagazin: !!parseStoreSeo(storeSettings?.page_content ?? null).noindex,
        esteCiorna: isPreview || !business.is_published,
        permalinkuri: prefixe,
      })
    : await dateStructuratePaginaCatalog({
    business,
    pageContent: storeSettings?.page_content ?? null,
    faraTva: preturiFaraTva(storeSettings),
    setari,
    sp,
    // Filtrele PARSATE, nu `sp` brut: cheile care nu sunt fatete reale ale magazinului
    // (`utm_source`, `gclid`, adica aterizarea din orice reclama) au fost aruncate.
    filtre,
    numeCategorie,
    parinteCategorie: categorieDinCale?.numeParinte ?? null,
    products,
    reusitPeServer,
    esteCiorna: isPreview || !business.is_published,
    // ⚠ Pierdut, `/cautare` ar emite iar `CollectionPage` pentru catalogul intreg, pe o pagina `noindex`.
    esteCautare: esteCautare === true,
    // Decizia 6: ACEEASI regula ca `robots` din `<head>` si ca sitemapul.
    categorii: categoriiDeNavigat,
    categoriiCuProduse: rezumat?.categorii,
  });

  /*
   * „Conținut liber” deasupra si sub produse (etapa 9), numai pe `/magazin`: nu pe o categorie, un
   * brand sau o cautare (decizia lui din 27.10: „Doar pe /magazin”).
   */
  const continutMagazin = !categorieSlug && !brandSlug && !esteCautare;
  const sloturiContinut = continutMagazin
    ? sloturiContinutLiber(continuturiInSectiune(resolved.continut, resolved.design.shop.page.id), {
      supabase,
      businessId: business.id,
      hideNoImage: pc.hide_products_without_images === true,
      hideOutOfStock: pc.hide_out_of_stock_products === true,
      color: culoareMagazin(magazin.primary_color),
      basePath,
      storeSlug: business.slug,
      social: (business.social ?? {}) as Record<string, string>,
    })
    : undefined;

  return (
    <>
      {dateStructurate ? (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: dateStructurate }} />
      ) : null}
      {esteCautare && filtre.cautare.trim() ? (
        /* Meta `Search`. Rezultatele numai cand serverul chiar le-a cautat: altfel `products` e catalogul intreg. */
        <UrmaCautarePixel
          termen={filtre.cautare}
          rezultate={reusitPeServer ? products.slice(0, 10).map((p) => ({ id: p.id, pret: Number(p.price) || 0 })) : []}
        />
      ) : null}
      {/*
        theMarketer: pagina de brand, sau de categorie cu ierarhia COMPLETA („Barbati|Incaltaminte|Sneakers”,
        cum o cer ei si cum pleaca in feed). Cautarea si-o trimite `UrmaCautarePixel`.
      */}
      {brandPagina ? (
        <EvenimentTheMarketer event="__sm__view_brand" date={{ name: brandPagina.nume }} />
      ) : !esteCautare && initialCategory !== "toate" ? (
        <EvenimentTheMarketer event="__sm__view_category"
          date={{ category: ierarhieDupaNume(categoriiDeNavigat)(initialCategory) ?? initialCategory }} />
      ) : null}
    <MiniStoreRenderer
      surface="shop"
      sloturiContinut={sloturiContinut}
      continutMagazin={continutMagazin}
      business={pentruBrowser(magazin)}
      products={products}
      storeSettings={setariDeTrimis as never}
      basePath={basePath}
      categories={categoriiDeNavigat}
      design={resolved.design}
      designStyle={resolved.style}
      editorDesign={esteEditorDesign}

      fatete={fateteDePagina}
      jetoane={jetoaneDePagina}
      cheiFatete={cheiFateteMagazin}
      palier={palierRandat}
      totalVizibileServer={totalVizibile}
      totalFiltrateServer={totalFiltrate}
      // Numele de categorie cu produse vin din rezumat: derivate din pagina
      // curenta, ar disparea din meniu toate categoriile fara produse pe ea.
      numeCategoriiCuProduse={reusitPeServer ? rezumat?.categorii : undefined}
      // Numai cand filtrarea chiar se face in browser: pe palierul server
      // produsele vin deja taiate de RPC, iar numele stinse ar fi singurul loc
      // din HTML din care s-ar afla ce raioane si-a stins comerciantul.
      numeCategoriiStinse={reusitPeServer ? undefined : [...numeStinse]}
      // Capetele filtrului de pret descriu TOT catalogul, nu pagina trimisa.
      intervalServer={reusitPeServer && rezumat
        ? { min: Number(rezumat.price_min), max: Number(rezumat.price_max) }
        : undefined}
      initialPage={filtre.pagina}
      initialSearch={filtre.cautare}
      initialCategory={initialCategory}
      initialOnSale={filtre.reduceri}
      initialInStock={filtre.stoc}
      initialPriceMin={filtre.pretMin}
      initialPriceMax={filtre.pretMax}
      initialSelectieFatete={filtre.fatete}
      initialSort={filtre.sortare}
      // Calea se compune din numele gasit, nu din segmentul cerut: „Bocanci" si
      // „bocanci" duc la aceeasi pagina, iar paginarea si filtrele trebuie sa
      // ramana pe adresa canonica a categoriei.
      caleCategorie={brandPagina
        ? caleBrand(basePath, brandPagina.nume, prefixe.brand) ?? undefined
        : numeCategorie
          ? `${shopHref(basePath, prefixe.magazin)}/${slugCategorie(numeCategorie)}`
          : undefined}
      paginaBrand={brandPagina
        ? { nume: brandPagina.nume, logo: brandPagina.logo, descriere: brandPagina.descriere }
        : undefined}
      initialDrillParentId={categorieDinCale
        ? (categorieDinCale.areCopii ? categorieDinCale.id : categorieDinCale.parent_id)
        : null}
      parinteCategorie={categorieDinCale?.numeParinte ?? null}
    />
    </>
  );
}
