"use client";

/*
  Pagina de Produse, in asezarea „Registru" a Comenzilor (ceruta de proprietar pe 02.12.2026:
  „tot in stilul ala vreau si pagina asta"): produsele intr-un tabel curat, cu filele starilor
  deasupra, cautarea si filtrele pe un rand, numaratoarea si paginile sub lista. Un rand se
  deschide la clic oriunde pe el; ce se face rar cu un produs sta sub „⋯". Pe telefon si pe
  tableta, unde tabelul n-are loc, produsele devin fise.

  Filtrele (cautare, fila, categorie, brand, stoc, pagina) stau in ADRESA: filtrarea si paginarea
  le face serverul in SQL, iar lista vine gata. Un link catre „produsele epuizate din categoria X"
  se poate trimite mai departe, iar Inapoi face ce scrie pe el.

  ═══ CE SCRIE IN BAZA ═══

  Totul prin actiunile de server: copia si stergerea unui produs, schimbarile pe produsele alese
  (activ, recomandat, pret, categorie, brand, stergere) si publicarea lor pe un marketplace.
  Schimbarile al caror rezultat se stie dinainte se vad PE LOC (`useOptimistic` peste
  `aplicaSchimbarea`), cu numerele de pe file miscate odata cu randurile; cand raspunde serverul,
  pagina adusa de el le ia locul.

  ⚠ In `try` sta DOAR apelul. O actiune de server poate si sa ARUNCE (desfasurare in curs, retea
  cazuta), iar neprinsa intr-o tranzitie ea urca la bariera de erori si inlocuieste tot panoul cu
  o pagina „500". Prinsa, spunem cinstit ca nu stim daca s-a scris si cerem starea adevarata.
*/

import { memo, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Loader2, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { pluralRo } from "@/lib/utils/format";
import { bulkProductAction, deleteProduct, duplicateProduct, type BulkAction } from "@/lib/actions/product.actions";
import { bulkPublishTrendyol } from "@/lib/actions/trendyol.actions";
import { publicaSelectiaPeEmag } from "@/lib/actions/emag.actions";
import { publishProductsToOlx } from "@/lib/actions/olx.actions";
import { idurileProduselorFiltrate } from "@/lib/actions/produse-selectie.actions";
import {
  adresaProduselor, areFiltreProduse, coadaFiltrelorProduse, FILTRE_PRODUSE_GOALE, PRODUSE_PE_PAGINA, type FiltreProduse,
} from "@/lib/dashboard/produse-filtre";
import { SCHIMBA_LISTARI, areVoie } from "@/lib/acces/cerinte";
import { useCalitate } from "@/components/dashboard/CalitateaMea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BUTON_CONTUR, BUTON_PERICOL_PLIN, BUTON_PLIN } from "@/components/dashboard/atomi-panou";
import { FileSubliniate, Paginare, RandCautare, undeSeDeschide, useNavigare, type Navigare } from "@/components/dashboard/liste/navigare";
import { PozaProdus } from "@/components/dashboard/liste/piese";
import { aplicaSchimbarea, FILE_PRODUSE, NUME_PRODUSE, type LimitaPlan, type ProdusLista, type SchimbareProduse, type StareLista } from "./date";
import { BaraSelectieProduse, type Lot, type ModPret, type PiataDePublicat } from "./lot";
import {
  ActiuniAntetProduse, amanunteProdus, AntetProduse, CardProdus, FiltruBrand, FiltruCategorie, FiltruStoc, FurnizorActiuniProdus, ListaGoala,
  LOC_FILTRU_PRODUSE, MeniuProdus, NotaLimita, NumeProdus, PretProdus, StareProdus, StocText, useActiuniProdus,
  type ActiuniProdus, type CategorieFiltru,
} from "./piese";

/** Ce primeste lista de la server. */
export interface DateProduse {
  idMagazin: string;
  filtre: FiltreProduse;
  /** Ghicit pe server dupa agentul de utilizator: un telefon primeste doar forma de fise. */
  telefon: boolean;
  /** Pagina curenta de produse, gata filtrata. */
  produse: ProdusLista[];
  /** Cate produse are filtrul curent, pe toate paginile. */
  totalFiltru: number;
  /** Cate produse are magazinul: `active`, `inactive` si `epuizate`. */
  numarari: Record<string, number>;
  /** Toate produsele magazinului (fara pachete): pe el se masoara si limita planului. */
  total: number;
  categorii: CategorieFiltru[];
  /** Brandurile magazinului, cu cate produse are fiecare. */
  branduri: { brand: string; produse: number }[];
  /** Limita de produse a planului; `null` cand planul nu are limita. */
  limita: LimitaPlan | null;
  /** Marketplace-urile conectate la care se poate publica o lista de produse. */
  piete: PiataDePublicat[];
}

/** De la ce latime a locului incape tabelul. ⚠ Acelasi prag ca `@[61rem]` din clasele de mai jos. */
const PRAG_TABEL = 976;

/** Numele optiunii din ecranul de import care schimba produsele existente, intocmai ca acolo: altfel omul cauta altceva decat vede. */
const OPTIUNEA_DE_ACTUALIZARE = "„Actualizeaza produsele importate anterior”";

/** Cand actiunea a aruncat: nu stim daca serverul a apucat sa scrie, deci nu pretindem nici ca da, nici ca nu. */
const faraRaspuns = (ce: string) =>
  `Nu am primit răspuns de la server, deci nu știm dacă ${ce}. Pagina se reîncarcă și arată starea adevărată.`;

export function ListaProduse({ idMagazin, filtre, telefon, produse, totalFiltru, numarari, total, categorii, branduri, limita, piete }: DateProduse) {
  const router = useRouter();
  const { inAsteptare, mergiLa } = useNavigare(filtre, adresaProduselor);

  /*
   * CE POATE FACE OMUL CU PRODUSELE, dupa rolul lui in echipa (etapa E8 din docs/magazine-si-roluri/PLAN.md, 6.3).
   * Un agent de vanzari ori un operator de comenzi doar le vede: fara „Adaugă produs”, „Importă”, copie, stergere si
   * fara bife (n-ar avea ce face cu selectia). Poarta de pe server refuza oricum; proprietarul le are pe toate.
   */
  const calitate = useCalitate();
  const poateEdita = areVoie(calitate, "produse.editeaza");
  const poateSterge = areVoie(calitate, "produse.sterge");
  const poateImporta = areVoie(calitate, ["produse.import", "produse.stoc"]);
  const poateListari = areVoie(calitate, SCHIMBA_LISTARI);
  /* Bifele apar doar cui are ce face cu ele: cu dreptul de listare, dar fara niciun marketplace conectat, bara ar fi goala. */
  const poateInMasa = poateEdita || poateSterge || (poateListari && piete.length > 0);

  /*
    ⚠ A DOUA TRANZITIE, nu cea a navigarii. `ocupat` stinge actiunile cat se scrie in baza;
    rasfoirea n-are nicio treaba cu el, iar impartita, o stergere in curs ar fi stins si lista.

    ⚠ Numele incepe cu `start`: asa o gaseste `callbackul-de-tranzitie-prinde-caderea.test.ts`,
    care cere ca fiecare asteptare dintr-o tranzitie sa stea intr-un `try`.
  */
  const [ocupat, startScriere] = useTransition();
  const deLaServer = useMemo<StareLista>(() => ({ produse, numarari, total, totalFiltru }), [produse, numarari, total, totalFiltru]);
  const [lista, aplicaPeLoc] = useOptimistic(deLaServer, (stare: StareLista, s: SchimbareProduse) => aplicaSchimbarea(stare, s, filtre.stare));

  /* ── Selectia ───────────────────────────────────────────────────────────── */

  const [alese, setAlese] = useState<ReadonlySet<string>>(() => new Set());
  /** Selectia cuprinde toate paginile filtrului (aleasa anume, din bara), nu doar pe cea de pe ecran. */
  const [toatePaginile, setToatePaginile] = useState(false);
  const [seAducToate, setSeAducToate] = useState(false);
  const golesteSelectia = useCallback(() => { setAlese(new Set()); setToatePaginile(false); }, []);

  /*
    ⚠ SELECTIA SE GOLESTE CAND SE SCHIMBA CE SE VEDE: alt filtru, alta fila, alta pagina. Altfel ar
    ramane bifate produse care nu mai sunt in lista, iar actiunile pe mai multe produse, inclusiv
    STERGEREA, ar lucra pe ele. Se hotaraste la desenare, dupa adresa: prinde si Inapoi din browser.

    ⚠ Nu printr-o cheie pe `Suspense`, in pagina: aceea remonta toata lista, cu tot cu campul de
    cautare, iar cine scrie incet pierdea focusul dupa fiecare litera (reclamat, 30.08.2026).
  */
  const semnaturaFiltre = JSON.stringify(filtre);
  const [semnaturaVazuta, setSemnaturaVazuta] = useState(semnaturaFiltre);
  if (semnaturaFiltre !== semnaturaVazuta) {
    setSemnaturaVazuta(semnaturaFiltre);
    golesteSelectia();
  }
  /** Lista de pe ecran, pentru raspunsurile care sosesc tarziu. */
  const semnaturaAcum = useRef(semnaturaFiltre);
  useEffect(() => { semnaturaAcum.current = semnaturaFiltre; }, [semnaturaFiltre]);

  const iduriPagina = useMemo(() => lista.produse.map((p) => p.id), [lista.produse]);
  /*
    Selectia e a produselor care SE VAD, sau a tuturor paginilor alese anume. Un produs bifat care a
    iesit intre timp din lista (dezactivat pe fila „Active", sters) nu mai e al nimanui.
  */
  const alesePePagina = useMemo(() => iduriPagina.filter((id) => alese.has(id)), [iduriPagina, alese]);
  const cateAlese = toatePaginile ? alese.size : alesePePagina.length;
  const paginaIntreaga = iduriPagina.length > 0 && alesePePagina.length === iduriPagina.length;
  const iduriAlese = useCallback(() => (toatePaginile ? [...alese] : alesePePagina), [toatePaginile, alese, alesePePagina]);

  /* ⚠ Aceeasi functie la fiecare desenare: randurile sunt memorate, deci la o bifa se redeseneaza doar randul ei. */
  const paginaAcum = useRef(iduriPagina);
  useEffect(() => { paginaAcum.current = iduriPagina; }, [iduriPagina]);
  const comuta = useCallback((id: string) => {
    /* Un produs scos sau adaugat de mana: selectia nu mai e „toate paginile", ci pagina de pe ecran, ca in Gmail. */
    setAlese((inainte) => {
      const pePagina = new Set(paginaAcum.current.filter((x) => inainte.has(x)));
      if (pePagina.has(id)) pePagina.delete(id); else pePagina.add(id);
      return pePagina;
    });
    setToatePaginile(false);
  }, []);
  const alegePagina = useCallback(() => { setAlese(new Set(paginaAcum.current)); setToatePaginile(false); }, []);

  /*
    Id-urile tuturor paginilor se cer de la server numai CAND SE APASA butonul din bara.

    ⚠ Filtrele se pot schimba cat asteptam raspunsul, iar schimbarea goleste selectia. Un raspuns
    intarziat ar fi bifat la loc produsele listei VECHI, nevazute, pe care ar fi lucrat apoi
    actiunile pe mai multe produse. Deci raspunsul se primeste numai daca lista e tot aceeasi.
  */
  const alegeToatePaginile = useCallback(async () => {
    const ceruta = semnaturaFiltre;
    setSeAducToate(true);
    let r: Awaited<ReturnType<typeof idurileProduselorFiltrate>>;
    try {
      r = await idurileProduselorFiltrate(idMagazin, filtre);
    } catch {
      toast.error("Nu am putut aduce produsele de pe celelalte pagini. Încearcă din nou.");
      return;
    } finally {
      setSeAducToate(false);
    }
    if (semnaturaAcum.current !== ceruta) return;
    if ("error" in r) { toast.error(r.error); return; }
    setAlese(new Set(r.ids));
    setToatePaginile(true);
  }, [semnaturaFiltre, idMagazin, filtre]);

  /* ── Navigarea ──────────────────────────────────────────────────────────── */

  const mergi = useCallback<Navigare<FiltreProduse>["mergiLa"]>((urmator, optiuni) => {
    golesteSelectia();
    mergiLa(urmator, optiuni);
  }, [mergiLa, golesteSelectia]);
  const nav = useMemo<Navigare<FiltreProduse>>(() => ({ filtre, inAsteptare, mergiLa: mergi }), [filtre, inAsteptare, mergi]);

  /*
    Adresa paginii unui produs poarta filtrele listei, TOATE: dupa „Salvează", omul se intoarce in
    lista din care a plecat (aceeasi cautare, aceeasi fila, aceeasi pagina), nu la inceputul catalogului.
  */
  const coada = useMemo(() => coadaFiltrelorProduse(filtre), [filtre]);
  const adresaProdusului = useCallback((id: string) => `/dashboard/products/${id}/edit${coada ? `?${coada}` : ""}`, [coada]);

  /* ── Un produs: copie, stergere, activ sau inactiv ──────────────────────── */

  /*
    ═══ ⚠ COPIA SI STERGEREA CER CONFIRMARE, CU NUMELE PRODUSULUI SCRIS (21.10.2026) ═══

    Reclamat de un comerciant nou: „sterg produsul si nu se sterge”, „salvez si se face copie”.
    Serverul era corect. Copia pornea la o singura apasare si deschidea editarea COPIEI, care arata
    ca originalul; omul apasa acolo „Sterge produsul” si stergea copia. In doua zile: 16 copii, 9
    sterse la cateva secunde dupa, originalul neatins.

    De atunci amandoua intreaba intai, iar copia NU mai deschide nimic: apare in lista, iar
    notificarea are „Deschide copia” pentru cine chiar o vrea.
  */
  const [intrebare, setIntrebare] = useState<{ fel: "duplica" | "sterge"; produs: ProdusLista } | null>(null);
  const cereCopia = useCallback((produs: ProdusLista) => setIntrebare({ fel: "duplica", produs }), []);
  const cereStergerea = useCallback((produs: ProdusLista) => setIntrebare({ fel: "sterge", produs }), []);

  /* Se cheama numai din „Creează copia”. */
  function duplica(p: ProdusLista) {
    setIntrebare(null);
    startScriere(async () => {
      let res: Awaited<ReturnType<typeof duplicateProduct>>;
      try {
        res = await duplicateProduct(p.id, idMagazin);
      } catch {
        /* ⚠ Se poate sa fi fost duplicat totusi: a doua apasare ar scoate a doua copie. */
        toast.error(
          "Nu am primit răspuns de la server, deci nu știm dacă produsul s-a duplicat. Lista se reîncarcă: uită-te acolo înainte să "
          + "apeși din nou, ca să nu iasă două copii.",
          { duration: 12000 },
        );
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      const idCopie = res.id;
      /* ⚠ Opt secunde, nu cele 1,8 implicite: mesajul spune ce s-a intamplat si are un buton. */
      toast.success(`Copie creată: „${p.nume} (copie)”. E inactivă, iar originalul a rămas neschimbat.`, {
        duration: 8000,
        action: { label: "Deschide copia", onClick: () => router.push(adresaProdusului(idCopie)) },
      });
      router.refresh();
    });
  }

  /* Se cheama numai din „Șterge produsul”. Stergerea e chiar cea din pagina produsului. */
  function sterge(p: ProdusLista) {
    setIntrebare(null);
    startScriere(async () => {
      let res: Awaited<ReturnType<typeof deleteProduct>>;
      try {
        res = await deleteProduct(p.id, idMagazin);
      } catch {
        toast.error(faraRaspuns("produsul s-a șters"), { duration: 12000 });
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      /* Un produs sters nu ramane bifat: actiunile pe mai multe produse ar lucra pe un id care nu mai exista. */
      setAlese((inainte) => {
        if (!inainte.has(p.id)) return inainte;
        const n = new Set(inainte);
        n.delete(p.id);
        return n;
      });
      toast.success(`Produs șters: „${p.nume}”.`, { duration: 5000 });
      router.refresh();
    });
  }

  const comutaActiv = useCallback((p: ProdusLista) => {
    const valoare = !p.activ;
    startScriere(async () => {
      aplicaPeLoc({ fel: "activ", iduri: [p.id], valoare });
      let res: Awaited<ReturnType<typeof bulkProductAction>>;
      try {
        res = await bulkProductAction(idMagazin, [p.id], { kind: "active", value: valoare });
      } catch {
        toast.error(faraRaspuns(valoare ? "produsul s-a activat" : "produsul s-a dezactivat"), { duration: 12000 });
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(valoare ? `Produs activat: „${p.nume}”.` : `Produs dezactivat: „${p.nume}”.`);
      router.refresh();
    });
  }, [aplicaPeLoc, idMagazin, router]);

  const actiuni = useMemo<ActiuniProdus>(() => ({
    adresa: adresaProdusului,
    mergiLaProdus: (id) => router.push(adresaProdusului(id)),
    deschide(e, id) {
      const unde = undeSeDeschide(e);
      if (unde === "fila-noua") window.open(adresaProdusului(id), "_blank", "noopener");
      else if (unde === "aici") router.push(adresaProdusului(id));
    },
    duplica: cereCopia,
    sterge: cereStergerea,
    comutaActiv,
    ocupat,
    poate: { edita: poateEdita, sterge: poateSterge },
  }), [adresaProdusului, router, cereCopia, cereStergerea, comutaActiv, ocupat, poateEdita, poateSterge]);

  /* ── Mai multe produse ──────────────────────────────────────────────────── */

  /**
   * O schimbare pe produsele alese.
   *
   * @param peLoc Cum arata lista pana raspunde serverul. ⚠ Doar cand toata selectia e pe ecran: pentru o selectie
   *   de pe toate paginile nu stim in ce stare era fiecare produs nevazut, deci lista asteapta raspunsul.
   */
  function peProduseleAlese(actiune: BulkAction, gata: (n: number) => string, peLoc?: (iduri: string[]) => SchimbareProduse) {
    const iduri = iduriAlese();
    if (iduri.length === 0) return;
    startScriere(async () => {
      if (peLoc && !toatePaginile) aplicaPeLoc(peLoc(iduri));
      let res: Awaited<ReturnType<typeof bulkProductAction>>;
      try {
        res = await bulkProductAction(idMagazin, iduri, actiune);
      } catch {
        toast.error(faraRaspuns("schimbarea s-a aplicat pe produsele alese"), { duration: 12000 });
        router.refresh();
        return;
      }
      if ("error" in res) { toast.error(res.error); return; }
      toast.success(gata(res.count));
      golesteSelectia();
      router.refresh();
    });
  }

  /*
    ⚠ CE MARKETPLACE SE POATE PUBLICA DE AICI, SI CE NU (30.08.2026)

    Numai acolo unde exista o cale care chiar publica o LISTA de id-uri: OLX, Trendyol, eMAG.

    ⚠ ABOUT YOU LIPSESTE DINADINS. Caile lui in masa pornesc de la listarile deja facute, deci un
    buton aici ar fi sarit tacut exact produsele pe care le-ar bifa cineva care vrea sa le publice
    (chiar defectul documentat la eMAG, unde „la prima folosire nu se punea nimic la rand”). Pana
    exista o cale pe id-uri, publicarea pe About You ramane in pagina integrarii.
  */
  function publica(piata: PiataDePublicat) {
    const iduri = iduriAlese();
    if (iduri.length === 0) return;
    startScriere(async () => {
      if (piata === "trendyol") {
        let res: Awaited<ReturnType<typeof bulkPublishTrendyol>>;
        try {
          res = await bulkPublishTrendyol(idMagazin, iduri);
        } catch {
          toast.error(faraRaspuns("produsele au plecat spre Trendyol"), { duration: 12000 });
          router.refresh();
          return;
        }
        if ("error" in res) { toast.error(res.error); return; }
        if (res.submitted === 0) {
          toast.error(res.failed > 0
            ? `Niciun produs trimis. ${pluralRo(res.failed, "a fost respins", "au fost respinse")}: vezi motivele în pagina Trendyol.`
            : "Niciun produs de trimis.");
          return;
        }
        toast.success(`${pluralRo(res.submitted, "produs trimis", "produse trimise")} la Trendyol.${res.failed > 0 ? ` ${pluralRo(res.failed, "respins", "respinse")}.` : ""}`);
      } else if (piata === "emag") {
        let res: Awaited<ReturnType<typeof publicaSelectiaPeEmag>>;
        try {
          res = await publicaSelectiaPeEmag(idMagazin, iduri);
        } catch {
          toast.error(faraRaspuns("produsele au plecat spre eMAG"), { duration: 12000 });
          router.refresh();
          return;
        }
        if ("error" in res) { toast.error(res.error); return; }
        toast.success(`${pluralRo(res.puse, "produs trimis", "produse trimise")} la eMAG.${res.sarite > 0 ? ` ${pluralRo(res.sarite, "sărit", "sărite")} (oferte preluate din contul tău).` : ""}`);
      } else {
        let res: Awaited<ReturnType<typeof publishProductsToOlx>>;
        try {
          res = await publishProductsToOlx(idMagazin, iduri);
        } catch {
          toast.error(faraRaspuns("produsele au plecat spre OLX"), { duration: 12000 });
          router.refresh();
          return;
        }
        if ("error" in res) { toast.error(res.error); return; }
        if (res.queued === 0) {
          toast.error(res.skipped > 0 ? "Niciun produs eligibil: sunt inactive sau categoria lor nu e legată de una din OLX." : "Niciun produs de publicat.");
          return;
        }
        toast.success(`${pluralRo(res.queued, "produs trimis", "produse trimise")} la OLX.${res.skipped > 0 ? ` ${pluralRo(res.skipped, "sărit", "sărite")} (inactive sau cu categoria nelegată).` : ""}`);
      }
      golesteSelectia();
      router.refresh();
    });
  }

  /*
    ═══ ⚠ STERGEREA SCOATE PRODUSUL SI DE PE MARKETPLACE (14.11.2026) ═══

    Un magazin si-a sters tot catalogul ca sa-l reimporte: produsele au iesit de la vanzare pe
    Trendyol, iar ofertele de pe eMAG au ramas fara produs, cu stocul inghetat. Confirmarile o spun
    acum, cu calea buna, cand magazinul e conectat la un marketplace.
  */
  const pieteConectate = [piete.includes("emag") ? "eMAG" : null, piete.includes("trendyol") ? "Trendyol" : null].filter(Boolean).join(" și ");
  const numeBranduri = useMemo(() => branduri.map((b) => b.brand), [branduri]);

  const lot: Lot = {
    cate: cateAlese,
    toatePaginile,
    paginaIntreaga,
    pePagina: iduriPagina.length,
    totalFiltru: lista.totalFiltru,
    alegePagina,
    alegeToatePaginile,
    seAducToate,
    goleste: golesteSelectia,
    ocupat,
    poate: { edita: poateEdita, sterge: poateSterge, lista: poateListari },
    piete,
    avertismentPiete: pieteConectate
      ? ` Cele de pe ${pieteConectate} se scot de la vânzare și acolo. Ca să schimbi produse existente, folosește importul cu ${OPTIUNEA_DE_ACTUALIZARE}, nu ștergerea și reimportul.`
      : "",
    categorii,
    branduri: numeBranduri,
    activeaza: (valoare) => peProduseleAlese(
      { kind: "active", value: valoare },
      (n) => (valoare ? pluralRo(n, "produs activat", "produse activate") : pluralRo(n, "produs dezactivat", "produse dezactivate")),
      (iduri) => ({ fel: "activ", iduri, valoare }),
    ),
    recomanda: (valoare) => peProduseleAlese(
      { kind: "featured", value: valoare },
      (n) => (valoare ? pluralRo(n, "produs recomandat", "produse recomandate") : `Recomandarea a fost scoasă de la ${pluralRo(n, "produs", "produse")}`),
      (iduri) => ({ fel: "recomandat", iduri, valoare }),
    ),
    /* Pretul nu se arata pe loc: rotunjirea o face serverul. */
    pret: (mod: ModPret, suma) => peProduseleAlese({ kind: "price", mode: mod, amount: suma }, (n) => `Preț schimbat la ${pluralRo(n, "produs", "produse")}`),
    categorie: (valoare) => peProduseleAlese(
      { kind: "category", value: valoare },
      (n) => (valoare ? `${pluralRo(n, "produs mutat", "produse mutate")} în „${valoare}”` : `Categoria a fost scoasă de la ${pluralRo(n, "produs", "produse")}`),
      (iduri) => ({ fel: "categorie", iduri, valoare }),
    ),
    brand: (valoare) => peProduseleAlese(
      { kind: "brand", value: valoare },
      (n) => (valoare ? `Brandul „${valoare}” a fost pus la ${pluralRo(n, "produs", "produse")}` : `Brandul a fost scos de la ${pluralRo(n, "produs", "produse")}`),
      (iduri) => ({ fel: "brand", iduri, valoare }),
    ),
    publica,
    /* Stergerea nu se arata pe loc: dezactiveaza si pachetele care contin produsele. */
    sterge: () => peProduseleAlese({ kind: "delete" }, (n) => pluralRo(n, "produs șters", "produse șterse")),
  };

  /* ── Exportul ───────────────────────────────────────────────────────────── */

  const [exportInLucru, setExportInLucru] = useState(false);
  async function exporta() {
    setExportInLucru(true);
    try {
      /* Magazinul paginii, nu cel din cookie: exportul e al catalogului pe care il arata fila asta. */
      const res = await fetch(`/api/products/export?magazin=${encodeURIComponent(idMagazin)}`);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const nume = cd.match(/filename="?([^"]+)"?/)?.[1] ?? "produse.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nume;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Export gata. Verifică fișierul descărcat.");
    } catch {
      toast.error("Exportul nu a reușit. Încearcă din nou.");
    } finally {
      setExportInLucru(false);
    }
  }

  /*
    Tabel sau fise? Hotaraste latimea LOCULUI, nu a ecranului (bara laterala ia si ea 240 px).
    Pana la prima masuratoare stau amandoua in pagina si CSS-ul o arata pe cea buna, ca sa nu
    clipeasca nimic la incarcare; dupa ea ramane DOAR forma care se vede. Unui telefon (ghicit pe
    server) i se trimit din capul locului doar fisele.
  */
  const loc = useRef<HTMLDivElement>(null);
  const [forma, setForma] = useState<"tabel" | "fise" | null>(telefon ? "fise" : null);
  useEffect(() => {
    const el = loc.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setForma(el.clientWidth >= PRAG_TABEL ? "tabel" : "fise"));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const epuizate = lista.numarari.epuizate ?? 0;
  const laLimita = limita !== null && lista.total >= limita.limita;
  const sterg = intrebare?.fel === "sterge";

  return (
    <FurnizorActiuniProdus value={actiuni}>
      {/*
        Cat e ceva bifat, lista primeste loc dedesubt: pe telefon bara de selectie e mai inalta
        decat bara de navigare pe care o inlocuieste, iar pe ecran lat bara plutitoare ar acoperi
        paginarea cand ajungi la capatul listei.
      */}
      <div className={cn("text-[13px]", cateAlese > 0 && "pb-10 lg:pb-20")}>
        <AntetProduse total={lista.total} epuizate={epuizate} limita={limita} laEpuizate={() => mergi({ ...FILTRE_PRODUSE_GOALE, stoc: "out" })}>
          <ActiuniAntetProduse
            poateImporta={poateImporta}
            poateEdita={poateEdita}
            laLimita={laLimita}
            areProduse={lista.total > 0}
            exporta={exporta}
            exportInLucru={exportInLucru}
          />
        </AntetProduse>

        <NotaLimita className="mt-4" total={lista.total} limita={limita} />

        {/* Starile, ca file subliniate: cuvant si numar, fara pastile. */}
        <FileSubliniate
          className="mt-5"
          eticheta="Starea produselor"
          activa={filtre.stare}
          laAlegere={(cheie) => mergi({ stare: cheie as FiltreProduse["stare"], page: 1 })}
          file={FILE_PRODUSE.map((f) => ({ cheie: f.cheie, eticheta: f.eticheta, numar: f.cheie === "all" ? lista.total : lista.numarari[f.cheie] ?? 0 }))}
        />

        <RandCautare className="mt-4" nav={nav} cuFiltre={areFiltreProduse(filtre)} laGolire={() => mergi(FILTRE_PRODUSE_GOALE)} locCautare="Caută nume, SKU, categorie">
          <FiltruCategorie categorii={categorii} valoare={filtre.categorie} laAlegere={(categorie) => mergi({ categorie, page: 1 })} className={LOC_FILTRU_PRODUSE} />
          <FiltruBrand branduri={branduri} valoare={filtre.brand} laAlegere={(brand) => mergi({ brand, page: 1 })} className={LOC_FILTRU_PRODUSE} />
          <FiltruStoc valoare={filtre.stoc} total={lista.total} epuizate={epuizate} laAlegere={(stoc) => mergi({ stoc, page: 1 })} className={LOC_FILTRU_PRODUSE} />
        </RandCautare>

        <div ref={loc} className={cn("@container mt-3 transition-opacity", inAsteptare && "opacity-60")} aria-busy={inAsteptare || ocupat}>
          {lista.produse.length === 0 ? (
            <ListaGoala filtre={filtre} total={lista.total} laGolire={() => mergi(FILTRE_PRODUSE_GOALE)} />
          ) : (
            <>
              {/*
                ⚠ Coloane cu latimi HOTARATE (`table-fixed`), nu lasate dupa continut: numele taiate cu
                „…" isi cer altfel toata lungimea si scot tabelul din cadru. „Produs" ia ce ramane, iar
                „Categorie" creste odata cu locul (`cqw` = sutimi din latimea lui).

                ⚠ Clasele care ascund o forma dupa latime (`hidden @[61rem]:block`) se pun DOAR cat stau
                amandoua in pagina. Odata aleasa forma, ea ramane la vedere orice ar fi.
              */}
              {forma !== "fise" && (
                <div className={cn("overflow-hidden rounded-xl bg-white ring-1 ring-black/10", forma === null && "hidden @[61rem]:block")}>
                  <table className="w-full table-fixed border-collapse">
                    <thead>
                      <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
                        {poateInMasa && (
                          <th className="relative w-11 p-0">
                            <label className="absolute inset-0 flex cursor-pointer items-center pl-4">
                              <input
                                type="checkbox"
                                checked={paginaIntreaga}
                                ref={(el) => { if (el) el.indeterminate = alesePePagina.length > 0 && !paginaIntreaga; }}
                                onChange={() => (paginaIntreaga ? golesteSelectia() : alegePagina())}
                                aria-label="Selectează produsele de pe pagina curentă"
                                className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
                              />
                            </label>
                          </th>
                        )}
                        <th scope="col" className={cn("py-2.5 pr-4 font-medium", poateInMasa ? "pl-1" : "pl-4")}>Produs</th>
                        <th scope="col" className="w-[clamp(124px,17cqw,260px)] py-2.5 pr-4 font-medium">Categorie</th>
                        <th scope="col" className="w-[118px] py-2.5 pr-5 text-right font-medium">Preț</th>
                        <th scope="col" className="w-[104px] py-2.5 pr-4 font-medium">Stoc</th>
                        <th scope="col" className="w-[100px] py-2.5 pr-3 font-medium">Stare</th>
                        <th scope="col" className="w-12 py-2.5 pr-3"><span className="sr-only">Acțiuni</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lista.produse.map((p) => <RandProdus key={p.id} produs={p} aleasa={alese.has(p.id)} comuta={poateInMasa ? comuta : undefined} />)}
                    </tbody>
                  </table>
                </div>
              )}

              {/* `grid-cols-1` scris anume: o coloana lasata pe „auto" se intinde dupa cel mai lung text si scoate fisa din ecran. */}
              {forma !== "tabel" && (
                <div className={cn("grid grid-cols-1 items-start gap-2 @[40rem]:grid-cols-2", forma === null && "@[61rem]:hidden")}>
                  {lista.produse.map((p) => <CardProdus key={p.id} produs={p} aleasa={alese.has(p.id)} laComutare={poateInMasa ? comuta : undefined} />)}
                </div>
              )}

              <Paginare
                className="mt-4 px-1"
                ce={NUME_PRODUSE}
                pePagina={PRODUSE_PE_PAGINA}
                pagina={filtre.page}
                total={lista.totalFiltru}
                /* Pagina noua incepe de sus: ramas la capatul listei, omul ar vedea sfarsitul paginii urmatoare. */
                laPagina={(p) => { mergi({ page: p }); window.scrollTo({ top: 0 }); }}
              />
            </>
          )}
        </div>

        {poateInMasa && <BaraSelectieProduse lot={lot} paginaDinBara={forma !== "tabel"} />}
      </div>

      {/*
        Copia si stergerea cer o confirmare in fereastra panoului, cu NUMELE produsului scris:
        „ștergi definitiv” fara nume ar lasa loc exact greselii din nota de mai sus.
      */}
      <Dialog open={intrebare !== null} onOpenChange={(deschis) => { if (!deschis) setIntrebare(null); }}>
        <DialogContent showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader>
            {/* `leading-snug`: titlul dialogului are randurile lipite (`leading-none`), iar cu numele produsului el trece pe doua. */}
            <DialogTitle className="break-words leading-snug">
              {sterg ? `Ștergi produsul „${intrebare?.produs.nume ?? ""}”?` : `Creezi o copie a produsului „${intrebare?.produs.nume ?? ""}”?`}
            </DialogTitle>
            <DialogDescription>
              {sterg
                ? `Produsul dispare definitiv din catalog și nu poate fi adus înapoi.${pieteConectate
                  ? ` Dacă e pe ${pieteConectate}, se scoate de la vânzare și acolo. Ca să-l schimbi, folosește importul cu ${OPTIUNEA_DE_ACTUALIZARE}, nu ștergerea și reimportul.`
                  : ""}`
                : "Copia pornește inactivă, iar originalul rămâne neschimbat."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" onClick={() => setIntrebare(null)} className={BUTON_CONTUR}>Renunță</button>
            {/* Scrie CE face: pe un buton rosu, „Da” cere sa-ti amintesti intrebarea. */}
            <button
              type="button"
              disabled={ocupat}
              onClick={() => {
                if (!intrebare) return;
                if (sterg) sterge(intrebare.produs);
                else duplica(intrebare.produs);
              }}
              className={sterg ? BUTON_PERICOL_PLIN : BUTON_PLIN}
            >
              {ocupat ? <Loader2 className="h-4 w-4 animate-spin" /> : sterg ? <Trash2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {sterg ? "Șterge produsul" : "Creează copia"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FurnizorActiuniProdus>
  );
}

/**
 * Un rand al tabelului. ⚠ Memorat: primeste doar produsul, daca e bifat si o functie care nu se
 * schimba, deci la o bifa se redeseneaza randul ei, nu toate.
 */
const RandProdus = memo(function RandProdus({ produs: p, aleasa, comuta }: {
  produs: ProdusLista;
  aleasa: boolean;
  /** Lipseste cand omul n-are ce face cu o selectie: randul nu mai are bifa. */
  comuta?: (id: string) => void;
}) {
  const { deschide } = useActiuniProdus();
  const amanunte = amanunteProdus(p);
  return (
    <tr
      onClick={(e) => deschide(e, p.id)}
      onAuxClick={(e) => deschide(e, p.id)}
      className={cn(
        "cursor-pointer border-b border-border/70 transition-colors last:border-0 hover:bg-muted/40",
        aleasa && "bg-muted/60",
      )}
    >
      {comuta && (
        /* Eticheta cat toata celula: bifa nimerita pe alaturi nu deschide produsul. */
        <td className="relative p-0">
          <label className="absolute inset-0 flex cursor-pointer items-center pl-4">
            <input
              type="checkbox"
              checked={aleasa}
              onChange={() => comuta(p.id)}
              aria-label={`Selectează ${p.nume}`}
              className="h-4 w-4 cursor-pointer rounded border-border accent-foreground"
            />
          </label>
        </td>
      )}
      <td className={cn("py-2.5 pr-4", comuta ? "pl-1" : "pl-4")}>
        <div className="flex items-center gap-3">
          <PozaProdus poza={p.poza} nume={p.nume} marime={40} />
          <div className="min-w-0">
            <NumeProdus produs={p} />
            {amanunte && <div className="mt-0.5 truncate text-xs text-muted-foreground" title={amanunte}>{amanunte}</div>}
          </div>
        </div>
      </td>
      <td className="py-2.5 pr-4">
        {p.categorie
          ? <div className="truncate text-muted-foreground" title={p.categorie}>{p.categorie}</div>
          : <span className="text-muted-foreground/60"><span aria-hidden="true">–</span><span className="sr-only">Fără categorie</span></span>}
      </td>
      <td className="py-2.5 pr-5 text-right"><PretProdus produs={p} /></td>
      <td className="py-2.5 pr-4"><StocText produs={p} /></td>
      <td className="py-2.5 pr-3"><StareProdus produs={p} /></td>
      <td className="py-2.5 pr-3"><MeniuProdus produs={p} className="ml-auto" /></td>
    </tr>
  );
});
