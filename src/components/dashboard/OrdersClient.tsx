"use client";

import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X, ShoppingCart, ChevronRight, ChevronLeft, FileText, FileCheck, XCircle, Loader2, Download, Package, CheckSquare, Printer, Upload } from "lucide-react";
import { printeazaEticheta } from "@/lib/orders/printeaza-eticheta";
import { WootBulkModal } from "./WootBulkModal";
import { toast } from "sonner";
import { exportaComenzileAction } from "@/lib/actions/export-comenzi.actions";
import { foaiaExportului } from "@/lib/orders/export-comenzi";
import type { SheetData } from "write-excel-file/browser";
import { cn } from "@/lib/utils/cn";
import { useCalitate } from "@/components/dashboard/CalitateaMea";
import { ZonaBlocata } from "@/components/ui/zona-blocata";
import { areVoie, cerintaStariiComenzii } from "@/lib/acces/cerinte";
import { formatDate, formatPrice, pluralRo } from "@/lib/utils/format";
import { claseSursa, deriveOrigin, monedaComenzii, MARKETPLACE_ORIGINI, procesataInBaseLinker, procesataInEasySales } from "@/lib/orders/origin";
import { awburiDinRand, deCeNuSePoateAwbPropriu, type CurierPropriu } from "@/lib/orders/awb-propriu";
import {
  bulkGenerateInvoices, bulkGenerateAwbs, bulkUpdateOrderStatus,
  type BulkResult, type InvoiceProvider, type BulkCourier,
} from "@/lib/actions/bulk-orders.actions";
import { generateOrderInvoice } from "@/lib/actions/smartbill.actions";
import { generateOblioInvoice, generateOblioProforma, stornoOblioInvoice } from "@/lib/actions/oblio.actions";
import { generateFgoInvoice, stornoFgoInvoiceAction } from "@/lib/actions/fgo.actions";
import { generateFacturisInvoice } from "@/lib/actions/facturis.actions";
import { generateFactureazaInvoice } from "@/lib/actions/factureaza.actions";
import { generateEasybillInvoice } from "@/lib/actions/easybill.actions";
import { exportaComenzileInSaga } from "@/lib/actions/saga.actions";
import { eDocumentDeTestFactureaza } from "@/lib/factureaza/config";
import { CelulaCaseiCuCheie } from "@/components/dashboard/facturare/CelulaCaseiCuCheie";
import { CargusAwbModal } from "@/components/dashboard/CargusAwbModal";
import { DpdAwbModal } from "@/components/dashboard/DpdAwbModal";
import { GlsAwbModal } from "@/components/dashboard/GlsAwbModal";
import { PallexAwbModal } from "@/components/dashboard/PallexAwbModal";
import { EcoletAwbModal } from "@/components/dashboard/EcoletAwbModal";
import { FanCourierAwbModal } from "@/components/dashboard/FanCourierAwbModal";
import { FanCourierPickupModal } from "@/components/dashboard/FanCourierPickupModal";
import { DpdPickupModal } from "@/components/dashboard/DpdPickupModal";
import { CargusPickupModal } from "@/components/dashboard/CargusPickupModal";
import { SamedayAwbModal } from "@/components/dashboard/SamedayAwbModal";
import { WootAwbModal } from "@/components/dashboard/WootAwbModal";
import { ColeteAwbModal } from "@/components/dashboard/ColeteAwbModal";
import { CurieraAwbModal, type OptiuniAwbCuriera } from "@/components/dashboard/CurieraAwbModal";
import { NUME_CURIER_EPACKET } from "@/lib/epacket/client";
import { EpacketAwbModal, type OptiuniAwbEpacket } from "@/components/dashboard/EpacketAwbModal";
import { PostaAwbModal } from "@/components/dashboard/PostaAwbModal";
import { PacketaAwbModal } from "@/components/dashboard/PacketaAwbModal";
import { SmartshipAwbModal } from "@/components/dashboard/SmartshipAwbModal";
import { ShipoAwbModal } from "@/components/dashboard/ShipoAwbModal";
import { FedexAwbModal } from "@/components/dashboard/FedexAwbModal";
import { UpsAwbModal } from "@/components/dashboard/UpsAwbModal";
import { DhlAwbModal } from "@/components/dashboard/DhlAwbModal";
import { InnoshipAwbModal } from "@/components/dashboard/InnoshipAwbModal";
import { Button } from "@/components/ui/button";
import { ORDER_STATUS, orderStatus, type OrderStatus } from "@/lib/orders/status";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { ORDERS_PAGE_SIZE, adresaDetaliuluiComenzii } from "@/lib/orders/pagination";
import { readBillingCompany } from "@/lib/billing/company";
import type { Database } from "@/types/database.types";
import type { ContulComenzii } from "@/lib/cont/panou";
import {
  FurnizorActiuniComenzi, FurnizorLotComenzi, type ActiuniComenzi, type LotSiSelectie,
} from "@/components/dashboard/comenzi/actiuni";
import {
  comandaDinRand, cuCeilaltiCurieri, cuContul, documentulComenzii, legaturaDocumentului, surseleFiltrului, type Integrari,
} from "@/components/dashboard/comenzi/date";
import {
  adresaFiltrelor, coadaFiltrelor, COOKIE_ASEZARE, filtreGoale, stariFiltrului, type Asezare, type FiltreComenzi,
} from "@/components/dashboard/comenzi/filtre";
import { ListaComenzi } from "@/components/dashboard/comenzi/ListaComenzi";
import { PlasaAsezarii } from "@/components/dashboard/comenzi/PlasaAsezarii";
import { descarcaPdfDeLaCasa } from "@/components/dashboard/facturare/descarcaPdf";
import type { RezultatCasa } from "@/components/dashboard/facturare/FilaCaseiCuCheie";
import { CASE_FACTURARE, CURIERI, siglaCurierului, type CasaFacturare } from "@/lib/integrari/parteneri";
import { siglaMica, type Sigla } from "@/lib/integrari/sigle";

type Order = Database["public"]["Tables"]["orders"]["Row"];

/**
 * Apasarea pe „Creeaza AWB" cand serverul ar refuza oricum.
 *
 * ⚠ BUTONUL NU MAI E STINS, si e o hotarare luata pe 13.09.2026, nu o scapare.
 *
 * Stins, singura explicatie era atributul nativ `title`, iar pe un element `disabled`
 * nu se poate conta pe el: pe telefon si pe tableta nu exista hover deloc, deci acolo
 * motivul nu aparea NICIODATA. Masurat in baza: 101 comenzi anulate si 20 restituite.
 * Omul vedea un rand de butoane gri, fara niciun cuvant, si deschidea comenzile una
 * cate una ca sa afle ce-i lipseste.
 *
 * `refuz` e deja o propozitie intreaga, si e CHIAR cea pe care o da poarta de pe server
 * (`deCeNuSePoateAwbPropriu`, acelasi modul). Pagina comenzii o arata de mult intr-un
 * panou; lista o arata acum la apasare. Doua ecrane, acelasi adevar, si niciunul nu-si
 * face copia lui.
 *
 * ⚠ `aria-disabled`, nu `disabled`: cititorul de ecran afla ca butonul e refuzat, dar
 * apasarea tot ajunge la noi, ca sa avem unde spune de ce.
 */
function apasaAwb(refuz: string | null, deschide: () => void): void {
  if (refuz) {
    toast.error(refuz);
    return;
  }
  deschide();
}

/** Valori implicite cu ACEEASI identitate la fiecare desenare: altfel listele memorate s-ar reface degeaba. */
const FARA_CULOARE: { cheie: string; comenzi: Order[]; total: number }[] = [];
const FARA_POZE: Record<string, string> = {};

/**
 * Manerele de factura ale tabelului primesc evenimentul apasarii, ca sa-l opreasca din a
 * deschide comanda. Asezarile noi il opresc ele, inainte de a cere emiterea: aici ajunge unul gol.
 */
const FARA_EVENIMENT = { stopPropagation() {} } as unknown as React.MouseEvent;

/** Casele care intorc la emitere doar cheia documentului, cu numele lor din mesaje. */
const CASE_CU_CHEIE = { facturis: "Facturis", factureaza: "Factureaza.ro", easybill: "easybill" } as const;

const STATUS_TABS = [
  { key: "all",        label: "Toate" },
  { key: "pending",    label: "In asteptare" },
  { key: "confirmed",  label: "Confirmate" },
  { key: "processing", label: "In procesare" },
  { key: "shipped",    label: "Expediate" },
  { key: "delivered",  label: "Livrate" },
  { key: "cancelled",  label: "Anulate" },
  { key: "refunded",   label: "Rambursate" },
];

/**
 * Numele sub care serverul a trimis fisierul.
 *
 * ⚠ Se ia din antet, nu se compune in browser: serverul stie cate etichete au intrat
 * cu adevarat in document, iar browserul stie doar cate au fost cerute. Compus aici,
 * numele ar fi spus „etichete-18" despre un fisier cu cincisprezece pagini.
 */
function numeDinAntet(raspuns: Response): string | null {
  const brut = raspuns.headers.get("Content-Disposition") ?? "";
  const m = /filename="([^"]+)"/.exec(brut);
  return m ? m[1] : null;
}

export function OrdersClient({ orders, conturi = {}, totalCount, statusCounts, page, searchQuery, statusFilter, sourceFilter, dateFrom = "", dateTo = "", sourceCounts, pendingCount, smartbillEnabled, wootEnabled, coleteEnabled, oblioEnabled, fgoEnabled, facturisEnabled, factureazaEnabled, easybillEnabled, sagaEnabled, cargusEnabled, dpdEnabled, glsEnabled, pallexEnabled, pallexZile, ecoletEnabled, postaEnabled, postaZilePrezentare, curieraEnabled, curieraOptiuni, epacketEnabled, epacketOptiuni, packetaEnabled, smartshipEnabled, shipoEnabled, fedexEnabled, upsEnabled, dhlEnabled, innoshipEnabled, fanCourierEnabled, samedayEnabled, businessId, fanPickup, filtre, culoare = FARA_CULOARE, poze = FARA_POZE, telefon = false }: {
  /** Pagina curenta de comenzi (max ORDERS_PAGE_SIZE), gata filtrata pe server. */
  orders: Order[];
  /**
   * Contul din care s-a plasat fiecare comanda a paginii (comanda -> cont). ⚠ Optional, cu `{}`
   * implicit: lipsa lui inseamna doar o coloana goala, nu o lista rupta.
   */
  conturi?: Record<string, ContulComenzii>;
  /** Total comenzi pentru filtrul+cautarea curenta (count exact din DB). */
  totalCount: number;
  /** Comenzi per status, pe tot magazinul (pentru tab-uri). */
  statusCounts: Record<string, number>;
  page: number;
  searchQuery: string;
  statusFilter: string;
  sourceFilter: string;
  /** Perioada din filtru, zile romanesti „YYYY-MM-DD"; `""` = fara capatul acela. */
  dateFrom?: string;
  dateTo?: string;
  sourceCounts: Record<string, number>;
  pendingCount: number;
  smartbillEnabled?: boolean;
  wootEnabled?: boolean;
  coleteEnabled?: boolean;
  oblioEnabled?: boolean;
  fgoEnabled?: boolean;
  facturisEnabled?: boolean;
  factureazaEnabled?: boolean;
  easybillEnabled?: boolean;
  /** SAGA e conectat: lotul poate trimite documentele comenzilor in contabilitate. */
  sagaEnabled?: boolean;
  cargusEnabled?: boolean;
  dpdEnabled?: boolean;
  glsEnabled?: boolean;
  pallexEnabled?: boolean;
  postaEnabled?: boolean;
  /** Zilele pana la prezentare din configurarea Posta; aceeasi valoare ca pe pagina comenzii. */
  postaZilePrezentare?: number;
  curieraEnabled?: boolean;
  /** Ce precompleteaza fereastra AWB Curiera. Fara cheia API: vezi pagina. */
  curieraOptiuni?: OptiuniAwbCuriera;
  epacketEnabled?: boolean;
  /** Ce precompleteaza fereastra AWB e-packet. Fara cheia API: vezi pagina. */
  epacketOptiuni?: OptiuniAwbEpacket;
  packetaEnabled?: boolean;
  smartshipEnabled?: boolean;
  shipoEnabled?: boolean;
  fedexEnabled?: boolean;
  upsEnabled?: boolean;
  dhlEnabled?: boolean;
  innoshipEnabled?: boolean;
  pallexZile?: { ridicare: number; livrare: number };
  ecoletEnabled?: boolean;
  fanCourierEnabled?: boolean;
  samedayEnabled?: boolean;
  businessId?: string;
  fanPickup?: { lastDate: string | null; lastId: string | null };
  /**
   * Filtrele citite din adresa, cu asezarea aleasa. Fara ele (sau cu asezarea „clasic") se
   * deseneaza tabelul de dinainte; cu ele, una dintre asezarile noi din `comenzi/`.
   */
  filtre?: FiltreComenzi;
  /** Culoarele asezarii „Flux": primele comenzi ale fiecarei etape (randuri intregi) si cate are etapa. */
  culoare?: { cheie: string; comenzi: Order[]; total: number }[];
  /** Prima poza a fiecarui produs din comenzile de pe ecran, pe id de produs. */
  poze?: Record<string, string>;
  /** Ghicit pe server dupa agentul de utilizator: un telefon primeste doar forma de fise. */
  telefon?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startNavTransition] = useTransition();
  const [searchInput, setSearchInput] = useState(searchQuery);
  const lastNavQ = useRef(searchQuery);
  const [generatingOrderId, setGeneratingOrderId] = useState<string | null>(null);
  const [, startGenerateTransition] = useTransition();
  const [wootModalOrder, setWootModalOrder] = useState<Order | null>(null);
  const [coleteModalOrder, setColeteModalOrder] = useState<Order | null>(null);
  const [oblioActionOrderId, setOblioActionOrderId] = useState<string | null>(null);
  const [oblioAction, setOblioAction] = useState<"invoice" | "proforma" | "storno" | null>(null);
  const [, startOblioTransition] = useTransition();
  const [cargusModalOrder, setCargusModalOrder] = useState<Order | null>(null);
  const [dpdModalOrder, setDpdModalOrder] = useState<Order | null>(null);
  const [glsModalOrder, setGlsModalOrder] = useState<Order | null>(null);
  const [pallexModalOrder, setPallexModalOrder] = useState<Order | null>(null);
  const [ecoletModalOrder, setEcoletModalOrder] = useState<Order | null>(null);
  const [fanCourierModalOrder, setFanCourierModalOrder] = useState<Order | null>(null);
  const [fanPickupOpen, setFanPickupOpen] = useState(false);
  const [dpdPickupOpen, setDpdPickupOpen] = useState(false);
  const [cargusPickupOpen, setCargusPickupOpen] = useState(false);
  const [samedayModalOrder, setSamedayModalOrder] = useState<Order | null>(null);
  const [curieraModalOrder, setCurieraModalOrder] = useState<Order | null>(null);
  const [epacketModalOrder, setEpacketModalOrder] = useState<Order | null>(null);
  const [postaModalOrder, setPostaModalOrder] = useState<Order | null>(null);
  const [packetaModalOrder, setPacketaModalOrder] = useState<Order | null>(null);
  const [smartshipModalOrder, setSmartshipModalOrder] = useState<Order | null>(null);
  const [shipoModalOrder, setShipoModalOrder] = useState<Order | null>(null);
  const [fedexModalOrder, setFedexModalOrder] = useState<Order | null>(null);
  const [upsModalOrder, setUpsModalOrder] = useState<Order | null>(null);
  const [dhlModalOrder, setDhlModalOrder] = useState<Order | null>(null);
  const [innoshipModalOrder, setInnoshipModalOrder] = useState<Order | null>(null);
  const [fgoActionOrderId, setFgoActionOrderId] = useState<string | null>(null);
  const [fgoAction, setFgoAction] = useState<"invoice" | "storno" | null>(null);
  const [, startFgoTransition] = useTransition();

  // ── Bulk selection ──
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  /* Exportul .xlsx: o citire, deci steag separat, ca la descarcarea etichetelor. */
  const [exportBusy, setExportBusy] = useState(false);
  /*
   * CE POATE FACE OMUL CU COMENZILE, dupa rolul lui in echipa (etapa E8 din docs/magazine-si-roluri/PLAN.md, 6.3).
   * Exportul, starile de anulare, facturile si AWB-urile se arata doar celui care le poate face; poarta de pe
   * server refuza oricum. Proprietarul le are pe toate.
   */
  const calitate = useCalitate();
  const poateExporta = areVoie(calitate, "comenzi.exporta");
  const poateAwb = areVoie(calitate, "comenzi.awb");
  const poateFactura = areVoie(calitate, "comenzi.facturi");
  /* Starile in care omul poate trece comenzile bifate: ca la o singura comanda (`cerintaStariiComenzii`). */
  /* `=== true`: compilatorul React trebuie sa le vada ca valori simple, altfel nu mai poate tine memorarea de mai jos. */
  const poateEdita = areVoie(calitate, "comenzi.editeaza") === true;
  const poateAnula = areVoie(calitate, "comenzi.anuleaza") === true;
  const stariInMasa = STATUS_TABS.filter((t) => t.key !== "all"
    && (cerintaStariiComenzii({ stare: t.key }) === "comenzi.anuleaza" ? poateAnula : poateEdita));

  /**
   * Descarca .xlsx: comenzile bifate, sau, fara bifa, toate comenzile filtrului de pe ecran.
   * Tabelul il face serverul (`exportaComenzileAction`), fisierul browserul; biblioteca se
   * incarca abia la apasare.
   */
  async function descarcaExcel(peSelectie: boolean) {
    if (!businessId || exportBusy) return;
    setExportBusy(true);
    try {
      const r = await exportaComenzileAction(
        businessId,
        /* `stari`: asezarile care filtreaza pe o GRUPA de stari („De lucru”) o trimit ca lista; goala = toate. */
        peSelectie ? { ids: [...selected] } : { filtre: { status: statusFilter, source: sourceFilter, q: searchQuery, deLa: dateFrom, panaLa: dateTo }, stari: filtre ? [...stariFiltrului(filtre)] : [] },
      );
      if (!r.ok) { toast.error(r.error); return; }
      const { default: writeExcelFile } = await import("write-excel-file/browser");
      const foaia: SheetData = foaiaExportului(r.tabel);
      await writeExcelFile(foaia, {
        sheet: "Comenzi",
        columns: r.tabel.latimi.map((width) => ({ width })),
        stickyRowsCount: 1,
      }).toFile(`comenzi-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success(`${r.tabel.randuri.length} ${r.tabel.randuri.length === 1 ? "comanda exportata" : "comenzi exportate"}`);
    } catch {
      toast.error("Fisierul nu s-a putut face. Incearca din nou.");
    } finally {
      setExportBusy(false);
    }
  }
  const [bulkResult, setBulkResult] = useState<{ title: string; result: BulkResult } | null>(null);
  const [invoiceProvider, setInvoiceProvider] = useState<InvoiceProvider>("auto");
  const [awbCourier, setAwbCourier] = useState<BulkCourier>("auto");
  /*
   * ⚠ Descarcarea etichetelor isi tine starea ei, separat de `bulkBusy`.
   *
   * Cele doua nu sunt acelasi fel de lucru: emiterea SCHIMBA la curier si costa bani,
   * descarcarea e o citire. Pe acelasi steag, un lot de AWB-uri pornit ar fi blocat si
   * descarcarea etichetelor deja emise — tocmai lucrul pe care omul il vrea imediat dupa.
   */
  const [eticheteBusy, setEticheteBusy] = useState(false);
  const [eticheteFormat, setEticheteFormat] = useState<"A4" | "A6">("A4");
  const [eticheteSarite, setEticheteSarite] = useState<{ comanda: string; motiv: string }[]>([]);
  const [eticheteInPlus, setEticheteInPlus] = useState(0);
  /*
    ⚠ Lotul Woot are fereastra LUI, nu intra in „Generează AWB-uri".

    Woot e broker: serviciul vine dintr-o cotatie live si nu se poate deduce din
    comanda. Bagat in acelasi buton, ar fi cerut o intrebare in mijlocul unui lot
    care pana acum n-a intrebat nimic — sau, mai rau, ar fi ghicit. Vezi
    `@/lib/woot/lot.ts`.
  */
  const [lotWootDeschis, setLotWootDeschis] = useState(false);
  const [bulkStatus, setBulkStatus] = useState("");
  const [, startStatusTransition] = useTransition();

  /*
   * Doar schimbarea de status merge optimist: valoarea noua e aleasa din lista, deci
   * o stim inainte sa raspunda serverul si eticheta din tabel se poate misca imediat.
   * Facturile si AWB-urile NU intra aici — numarul documentului vine de la furnizor,
   * nu avem ce afisa pana nu raspunde.
   *
   * DOUA EXCEPTII, si nu sunt cosmetice. „Anulata" si „Rambursata" nu sunt simple
   * etichete: pe server declanseaza emiterea automata a unui document fiscal si
   * eliberarea cuponului folosit (bulk-orders.actions.ts). Nu aratam „Rambursata"
   * inainte sa stim ca s-a intamplat.
   */
  const STATUSURI_CU_EFECTE = new Set(["cancelled", "refunded"]);
  const [comenzi, aplicaOptimistStatus] = useOptimistic(
    orders,
    (stare: Order[], a: { ids: string[]; status: string }) => {
      if (STATUSURI_CU_EFECTE.has(a.status)) return stare;
      const vizate = new Set(a.ids);
      return stare.map((o) => (vizate.has(o.id) ? { ...o, status: a.status } : o));
    },
  );

  const invoiceProviders = useMemo(() => {
    const list: { key: InvoiceProvider; label: string }[] = [];
    if (smartbillEnabled) list.push({ key: "smartbill", label: "SmartBill" });
    if (oblioEnabled) list.push({ key: "oblio", label: "Oblio" });
    if (fgoEnabled) list.push({ key: "fgo", label: "fGO" });
    if (facturisEnabled) list.push({ key: "facturis", label: "Facturis" });
    if (factureazaEnabled) list.push({ key: "factureaza", label: "Factureaza.ro" });
    if (easybillEnabled) list.push({ key: "easybill", label: "easybill" });
    return list;
  }, [smartbillEnabled, oblioEnabled, fgoEnabled, facturisEnabled, factureazaEnabled, easybillEnabled]);
  const anyInvoice = invoiceProviders.length > 0;

  const awbCouriers = useMemo(() => {
    const list: { key: BulkCourier; label: string }[] = [];
    if (cargusEnabled) list.push({ key: "cargus", label: "Cargus" });
    if (samedayEnabled) list.push({ key: "sameday", label: "Sameday" });
    if (fanCourierEnabled) list.push({ key: "fancourier", label: "FAN Courier" });
    if (dpdEnabled) list.push({ key: "dpd", label: "DPD" });
    if (glsEnabled) list.push({ key: "gls", label: "GLS" });
    if (pallexEnabled) list.push({ key: "pallex", label: "Pall-Ex" });
    if (postaEnabled) list.push({ key: "posta", label: "Poșta Română" });
    if (curieraEnabled) list.push({ key: "curiera", label: "Curiera" });
    if (epacketEnabled) list.push({ key: "epacket", label: "e-packet" });
    if (packetaEnabled) list.push({ key: "packeta", label: "Packeta" });
    if (smartshipEnabled) list.push({ key: "smartship", label: "SmartShip" });
    if (shipoEnabled) list.push({ key: "shipo", label: "Shipo.ro" });
    if (fedexEnabled) list.push({ key: "fedex", label: "FedEx" });
    if (upsEnabled) list.push({ key: "ups", label: "UPS" });
    if (dhlEnabled) list.push({ key: "dhl", label: "DHL Express" });
    if (innoshipEnabled) list.push({ key: "innoship", label: "Innoship" });
    return list;
    /* ⚠ Steagul nou TREBUIE trecut si in vectorul de dependinte. Lipsa lui nu produce
       nicio eroare: `useMemo` pastreaza lista veche, deci meniul „Genereaza AWB" pe lot
       ramane fara DHL pana la urmatoarea rerandare care schimba altceva din vector.
       Comerciantul vede o optiune care lipseste fara motiv si crede ca nu e configurat. */
  }, [cargusEnabled, samedayEnabled, fanCourierEnabled, dpdEnabled, glsEnabled, pallexEnabled, postaEnabled, curieraEnabled, epacketEnabled, packetaEnabled, smartshipEnabled, shipoEnabled, fedexEnabled, upsEnabled, dhlEnabled, innoshipEnabled]);
  const anyAwb = awbCouriers.length > 0;

  const pageOrderIds = useMemo(() => orders.map((o) => o.id), [orders]);
  const selectedOnPage = pageOrderIds.filter((id) => selected.has(id));
  const allPageSelected = pageOrderIds.length > 0 && selectedOnPage.length === pageOrderIds.length;

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAllPage() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pageOrderIds.forEach((id) => next.delete(id));
      else pageOrderIds.forEach((id) => next.add(id));
      return next;
    });
  }
  function clearSelection() { setSelected(new Set()); setBulkResult(null); }

  async function runBulk(title: string, fn: () => Promise<BulkResult | { error: string }>) {
    if (selected.size === 0) return;
    /*
     * ⚠ `try/catch/finally`, nu o stingere pe randul de dupa apel.
     *
     * Actiunea de server nu raspunde intotdeauna cu `{ error }`: taiata de platforma la
     * `maxDuration` (300s, `dashboard/orders/page.tsx:27`) sau cu reteaua cazuta, ea
     * RESPINGE. Atunci `setBulkBusy(false)` nu se mai executa, bara de lot ramane cu toate
     * butoanele stinse pana la o reincarcare, si nu apare niciun mesaj.
     *
     * Ce facea omul: credea ca lotul inca lucreaza, reincarca, apasa din nou, si pornea un
     * al doilea lot peste primul. Comenzile deja emise se sar corect, dar cele lasate
     * `in_curs` raspund „deja in lucru", deci al doilea lot arata ca unul care esueaza fara
     * motiv.
     */
    setBulkBusy(true);
    setBulkResult(null);
    let res: BulkResult | { error: string };
    try {
      res = await fn();
    } catch (e) {
      /* ⚠ Mesajul spune ca NU STIM: o parte din comenzi pot fi deja emise la curier. */
      toast.error(
        `${title}: nu stim cate s-au facut, cererea nu a ajuns la capat`
        + `${e instanceof Error && e.message ? ` (${e.message})` : ""}. `
        + "Reincarca pagina si uita-te pe comenzi inainte sa incerci din nou.",
      );
      router.refresh();
      return;
    } finally {
      setBulkBusy(false);
    }
    if ("error" in res) { toast.error(res.error); return; }
    setBulkResult({ title, result: res });
    const parts = [`${res.done} reușite`];
    if (res.skipped) parts.push(`${res.skipped} sărite`);
    if (res.failed) parts.push(`${res.failed} eșuate`);
    /*
     * ⚠ LOTUL OPRIT LA TIMP NU E UN ESEC, SI NICI UN SUCCES (13.09.2026).
     *
     * Serverul are acum un buget propriu sub `maxDuration` si se opreste singur in loc sa fie
     * taiat fara raspuns. Comenzile ramase n-au fost NICI MACAR incercate, deci se pot relua in
     * siguranta, dar asta trebuie SPUS. Fara randul de fata, o selectie de 50 din care s-au
     * apucat 12 ar fi aratat „12 reușite" si atât, iar omul ar fi crezut ca celelalte 38 au
     * disparut sau, mai rau, ca s-au facut.
     */
    if (res.oprit) {
      const ramase = res.total - res.done - res.skipped - res.failed;
      const neincercate = `${ramase} ${ramase === 1 ? "comandă nu a fost încercată" : "comenzi nu au fost încercate"}`;
      /* ⚠ Motivul ADEVARAT, cand serverul il da (SAGA: cheie refuzata, pana); altfel e timpul. */
      toast.warning(
        res.motivOprire
          ? `${title}: ${parts.join(", ")}. Lotul s-a oprit: ${res.motivOprire} ${neincercate}.`
          : `${title}: ${parts.join(", ")}. Lotul s-a oprit la timp, iar ${neincercate}. `
            + "Selectează-le din nou și reia: nimic nu s-a trimis de două ori.",
        { duration: 12000 },
      );
    } else if (res.failed > 0) toast.error(`${title}: ${parts.join(", ")}`);
    else toast.success(`${title}: ${parts.join(", ")}`);
    /* Ce s-a emis, dar cere atentie (sandbox, total diferit, incasare): spus, nu inghitit. */
    if (res.avertismente?.length) {
      const primele = res.avertismente.slice(0, 3).join(" ");
      const rest = res.avertismente.length - 3;
      toast.warning(`${primele}${rest > 0 ? ` Și încă ${rest}.` : ""}`, { duration: 20000 });
    }
    router.refresh();
  }

  /**
   * Etichetele comenzilor alese, intr-un singur PDF.
   *
   * ⚠ NU TRECE PRIN `runBulk`. Acela asteapta un `BulkResult` de la o actiune de
   * server; aici raspunsul e un FISIER, iar ce s-a sarit vine intr-un antet. Fortata
   * in aceeasi forma, descarcarea ar fi trebuit sa intoarca octetii printr-o actiune
   * de server, adica un corp base64 peste pragul de 4,5 MB al Vercel la optsprezece
   * etichete. Vezi nota din `api/etichete/route.ts`.
   *
   * ⚠ E o CITIRE: nu creeaza nimic la curier si nu cheltuie nimic, deci nu cere
   * confirmare si se poate relua oricand. Fix pe dos fata de butonul de alaturi.
   */
  async function descarcaEtichetele(
    mod: "descarca" | "printeaza" = "descarca",
    /* Implicit comenzile bifate; asezarile noi cer si eticheta UNEI comenzi, din meniul ei. */
    iduri: readonly string[] = [...selected],
    format: "A4" | "A6" = eticheteFormat,
  ) {
    const ids = [...iduri];
    setEticheteBusy(true);
    let raspuns: Response;
    try {
      raspuns = await fetch("/api/etichete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId, orderIds: ids, format }),
      });
    } catch {
      setEticheteBusy(false);
      toast.error("Nu am primit răspuns de la server. Încearcă din nou.");
      return;
    }
    setEticheteBusy(false);

    if (!raspuns.ok) {
      /* Raspunsul de refuz e JSON si poarta si motivele, cand le are. */
      const date = await raspuns.json().catch(() => null) as
        { error?: string; sarite?: { comanda: string; motiv: string }[]; inPlus?: number } | null;
      toast.error(date?.error ?? "Etichetele nu au putut fi descărcate.", { duration: 12000 });
      if (date?.sarite?.length) { setEticheteSarite(date.sarite); setEticheteInPlus(date.inPlus ?? 0); }
      return;
    }

    /*
     * ⚠ Antetul se citeste INAINTE de a atinge corpul: dupa `blob()` raspunsul e
     * consumat, iar o ordine gresita ar fi pierdut tacut lista celor sarite.
     */
    let rezumat: { incluse?: number; sarite?: { comanda: string; motiv: string }[]; inPlus?: number; oprit?: boolean } = {};
    try {
      const brut = raspuns.headers.get("X-Etichete");
      if (brut) rezumat = JSON.parse(decodeURIComponent(brut));
    } catch { /* Fisierul e bun si fara rezumat; nu se opreste descarcarea pentru el. */ }

    const blob = await raspuns.blob();
    /*
     * ⚠ „Printeaza" deschide documentul direct in fereastra de printare, fara fisier pe disc.
     * Daca nu se poate (nu e PDF, sau browserul a blocat tabul), se DESCARCA, ca inainte:
     * lotul a fost deja adus, si nu se pierde din cauza drumului de afisare.
     */
    let printat = false;
    if (mod === "printeaza") {
      const rezultat = await printeazaEticheta(blob).catch(() => false as const);
      printat = rezultat === "printare" || rezultat === "tab-nou";
      if (rezultat === "blocat") {
        toast.error("Browserul a blocat deschiderea etichetelor, așa că le-am descărcat. Permite ferestrele pop-up pentru acest site ca să se deschidă direct.", { duration: 12000 });
      }
    }
    if (!printat) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = numeDinAntet(raspuns) ?? "etichete.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      /* ⚠ Se elibereaza, altfel fiecare lot lasa in memorie un PDF pana la reincarcare. */
      URL.revokeObjectURL(url);
    }
    const verb = printat ? "trimise la printare" : "descărcate";

    setEticheteSarite(rezumat.sarite ?? []);
    setEticheteInPlus(rezumat.inPlus ?? 0);
    const cate = rezumat.incluse ?? 0;
    if (rezumat.oprit) {
      toast.warning(
        `${cate} etichete ${verb}. Lotul s-a oprit la timp, restul nu au fost cerute: `
        + "selectează-le din nou și reia. E o citire, nu se întâmplă nimic de două ori.",
        { duration: 12000 },
      );
    } else if ((rezumat.sarite?.length ?? 0) > 0) {
      const sarite = (rezumat.sarite?.length ?? 0) + (rezumat.inPlus ?? 0);
      toast.warning(`${cate} etichete în document, ${sarite} sărite.`, { duration: 10000 });
    } else {
      toast.success(cate === 1
        ? `1 etichetă ${printat ? "trimisă la printare" : "descărcată"}.`
        : `${cate} etichete ${verb}.`);
    }
  }

  /* SAGA primeste documente DEJA emise (o copie in contabilitate), nu emite nimic fiscal. Comenzile
     fara factura, sau cu documentele deja trimise, ies „sărite”. */
  function runBulkSaga() {
    const n = selected.size;
    /* Nu emite nimic fiscal, dar cu importul automat pornit documentele intra pe loc in contabilitate. */
    if (!window.confirm(`Trimiți în SAGA documentele a ${n} ${n === 1 ? "comandă" : "comenzi"}? Un document trimis nu mai pleacă a doua oară.`)) return;
    void runBulk("SAGA", () => exportaComenzileInSaga(businessId!, [...selected]));
  }
  function runBulkInvoices(casa: InvoiceProvider = invoiceProvider) {
    const n = selected.size;
    if (!window.confirm(`Generezi facturi pentru ${n} ${n === 1 ? "comandă" : "comenzi"}? Se emit documente fiscale reale (nu pot fi șterse, doar stornate).`)) return;
    void runBulk("Facturi", () => bulkGenerateInvoices(businessId!, [...selected], casa));
  }
  function runBulkAwbs(curierCerut?: BulkCourier) {
    /*
     * ⚠ SE CERE CONFIRMARE, CA LA FACTURI (14.09.2026).
     *
     * O singura apasare emitea pana la 50 de expedieri REALE, platite la curier, fara nicio
     * intrebare, in timp ce butonul de alaturi cere confirmare pentru facturi. Iar aici
     * greseala e mai greu de desfacut decat o factura: o factura se storneaza, un colet emis
     * la Packeta sau DHL NU se poate anula prin API. Vezi `bulk-orders.actions.ts` la Packeta
     * („API-ul lor nu are anulare, deci fiecare colet creat din greseala trebuie sters de mana
     * din contul lor") si `dhl.actions.ts` („DHL nu are anulare de expediere").
     *
     * ⚠ Textul spune CE se intampla, nu doar „esti sigur?": numarul de expedieri, ca sunt
     * platite, si care sunt curierii fara drum inapoi.
     */
    const n = selected.size;
    if (!window.confirm(
      `Emiti AWB-uri pentru ${n} ${n === 1 ? "comandă" : "comenzi"}? `
      + "Sunt expedieri REALE, plătite la curier. La Packeta și DHL nu există anulare prin API: "
      + "un colet emis din greșeală se șterge doar de mână din contul lor, sau deloc.",
    )) return;
    // With a single connected courier, target it directly; otherwise honor the
    // dropdown ("după client" = each order's checkout courier).
    const courier: BulkCourier = awbCouriers.length === 1 ? awbCouriers[0].key : curierCerut ?? awbCourier;
    void runBulk("AWB-uri", () => bulkGenerateAwbs(businessId!, [...selected], courier));
  }
  function runBulkStatus(stareCeruta: string = bulkStatus, iduri: readonly string[] = [...selected]) {
    if (!stareCeruta) { toast.error("Alege un status."); return; }
    const label = ORDER_STATUS[stareCeruta as OrderStatus]?.nume ?? stareCeruta;
    const ids = [...iduri];
    if (ids.length === 0) return;
    setBulkBusy(true);
    setBulkResult(null);
    startStatusTransition(async () => {
      aplicaOptimistStatus({ ids, status: stareCeruta });
      /* ⚠ In `try` DOAR apelul; ramificarea si mesajele raman afara. Vezi
         `callbackul-de-tranzitie-prinde-caderea`. */
      let res: Awaited<ReturnType<typeof bulkUpdateOrderStatus>>;
      try {
        res = await bulkUpdateOrderStatus(businessId!, ids, stareCeruta);
      } catch {
        /*
         * ⚠ Aici nu ajunge sa spunem „nu stim”. Randurile sunt DEJA colorate de
         * `aplicaOptimistStatus`, iar `useOptimistic` da starea aceea inapoi cand
         * tranzitia se incheie, deci ar arata statusul VECHI. Amandoua mint, doar
         * in directii opuse: una spune ca s-a mutat, cealalta ca nu s-a mutat, si
         * nici una nu stie. Adevarul se cere de pe server.
         */
        toast.error(
          "Nu am primit raspuns de la server, deci nu stim cate comenzi s-au mutat. "
          + "Lista se reincarca: uita-te la statusuri inainte sa incerci din nou.",
        );
        router.refresh();
        return;
      } finally {
        setBulkBusy(false);
      }
      if ("error" in res) { toast.error(res.error); return; }
      /*
       * Cate au picat se SPUNE, nu se tace.
       *
       * Actualizarea optimista de mai sus a colorat deja TOATE randurile, iar
       * mesajul vechi numara doar reusitele — deci un lot in care doua comenzi
       * n-au fost mutate deloc arata pe ecran ca mutat complet. `router.refresh()`
       * readuce adevarul din server, dar nimeni nu se uita la un rand care
       * „tocmai a mers".
       */
      /*
       * ⚠ SI CATE AU FOST SARITE. Comenzile ținute de un marketplace nu se mută de aici —
       * starea lor vine de la ei. Fără vorba asta, o selecție de 30 din care 10 sunt eMAG
       * ar fi arătat „20 comenzi → Livrat" și atât, iar omul ar fi căutat celelalte zece
       * prin filtre.
       */
      const sarite = res.sarite ? ` ${res.sarite} sunt din marketplace și se schimbă din contul de acolo.` : "";
      const mutate = `${pluralRo(res.updated, "comandă", "comenzi")} → ${label}`;
      if (res.esuate) {
        toast.error(`${mutate}. ${res.esuate} NU s-au putut muta, vezi Jurnalul.${sarite}`);
      } else if (res.sarite) {
        toast.warning(`${mutate}.${sarite}`);
      } else {
        toast.success(mutate);
      }
      /* Ies din selectie doar comenzile mutate: starea UNEI comenzi, schimbata din meniul ei, nu goleste bifele celorlalte. */
      setSelected((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      router.refresh();
    });
  }

  // Datele vin gata filtrate si paginate de pe server; interactiunile devin
  // parametri de URL (q, status, page), deci functioneaza la orice volum.
  const totalPages = Math.max(1, Math.ceil(totalCount / ORDERS_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const allCount = Object.values(statusCounts).reduce((s, n) => s + n, 0);

  const buildUrl = useCallback((next: { q?: string; status?: string; source?: string; deLa?: string; panaLa?: string; page?: number }) => {
    const params = new URLSearchParams();
    const nq = next.q ?? searchQuery;
    const nstatus = next.status ?? statusFilter;
    const nsource = next.source ?? sourceFilter;
    /* Perioada se poarta prin toate navigarile (pagina, stare, cautare), ca restul filtrelor. */
    const ndeLa = next.deLa ?? dateFrom;
    const npanaLa = next.panaLa ?? dateTo;
    const npage = next.page ?? page;
    if (nq) params.set("q", nq);
    if (nstatus !== "all") params.set("status", nstatus);
    if (nsource !== "all") params.set("source", nsource);
    if (ndeLa) params.set("de_la", ndeLa);
    if (npanaLa) params.set("pana_la", npanaLa);
    if (npage > 1) params.set("page", String(npage));
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, searchQuery, statusFilter, sourceFilter, dateFrom, dateTo, page]);

  // Navigare externa (back/forward, link cu ?q=) → resincronizeaza inputul.
  useEffect(() => {
    if (searchQuery !== lastNavQ.current) {
      lastNavQ.current = searchQuery;
      setSearchInput(searchQuery);
    }
  }, [searchQuery]);

  // Cautarea e debounced si dusa in URL; filtrarea o face serverul, in SQL.
  useEffect(() => {
    if (searchInput === searchQuery) return;
    const t = setTimeout(() => {
      lastNavQ.current = searchInput;
      setSelected(new Set());
      setBulkResult(null);
      startNavTransition(() => router.replace(buildUrl({ q: searchInput, page: 1 }), { scroll: false }));
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput, searchQuery, buildUrl, router]);

  function goTo(next: { q?: string; status?: string; source?: string; deLa?: string; panaLa?: string; page?: number }) {
    // Selection is per-view — reset it when changing page / filter so a bulk
    // action never spans invisible orders on other pages.
    setSelected(new Set());
    setBulkResult(null);
    startNavTransition(() => router.push(buildUrl(next), { scroll: false }));
  }

  function handleFilterChange(key: string) {
    goTo({ status: key, page: 1 });
  }

  function handleSourceChange(key: string) {
    goTo({ source: key, page: 1 });
  }

  // Sursele care chiar au comenzi in magazinul asta. „Magazin" intra in lista
  // doar daca exista si un marketplace de deosebit de el.
  const marketplacePrezent = Object.keys(MARKETPLACE_ORIGINI).filter((k) => (sourceCounts[k] ?? 0) > 0);
  // Coloana „Sursă" are rost doar unde exista mai multe surse. Intr-un magazin
  // fara marketplace ar fi o coloana cu aceeasi valoare pe fiecare rand.
  const arataSursa = marketplacePrezent.length > 0;
  const sursePrezente = marketplacePrezent.length === 0 ? [] : [
    { key: "store", label: "Magazin" },
    ...marketplacePrezent.map((k) => ({ key: k, label: MARKETPLACE_ORIGINI[k].label })),
  ];

  function handleSearch(q: string) {
    setSearchInput(q);
  }

  function handleOblioAction(e: React.MouseEvent, orderId: string, action: "invoice" | "proforma" | "storno") {
    e.stopPropagation();
    if (!businessId) return;
    setOblioActionOrderId(orderId);
    setOblioAction(action);
    startOblioTransition(async () => {
      let result: { error: string } | { number: string; series: string } | { success: true };
      try {
        if (action === "invoice") result = await generateOblioInvoice(businessId, orderId);
        else if (action === "proforma") result = await generateOblioProforma(businessId, orderId);
        else result = await stornoOblioInvoice(businessId, orderId);
      } catch {
        /*
         * ⚠⚠ AICI MESAJUL NU ARE VOIE SA INVITE LA REINCERCARE.
         *
         * `generateOblioInvoice` trece prin `slotFacturare`, care tine slotul ocupat
         * cat timp exista o factura FARA storno, deci o a doua apasare dupa o emitere
         * REUSITA e refuzata. Dar garda aceea citeste `orders.oblio_invoice_number`,
         * scris DUPA ce raspunde Oblio. Cand actiunea arunca, documentul poate sa
         * existe la ei fara ca numarul sa fi ajuns la noi: slotul e liber, si o
         * reincercare emite un AL DOILEA document fiscal real.
         */
        const ce = action === "invoice" ? "factura" : action === "proforma" ? "proforma" : "stornarea";
        toast.error(
          `Nu am primit raspuns de la Oblio, deci nu stim daca ${ce} s-a emis. Verifica in contul Oblio INAINTE sa incerci din nou: daca documentul e acolo, dar numarul nu s-a scris pe comanda, o a doua apasare emite inca unul.`,
          { duration: 12000 },
        );
        router.refresh();
        return;
      } finally {
        setOblioActionOrderId(null);
        setOblioAction(null);
      }
      if ("error" in result) {
        toast.error(result.error);
      } else if ("number" in result) {
        const labels = { invoice: "Factura", proforma: "Proforma", storno: "Storno" };
        toast.success(`${labels[action]} Oblio ${result.series}${result.number} generata`);
        router.refresh();
      }
    });
  }

  function handleFgoAction(e: React.MouseEvent, orderId: string, action: "invoice" | "storno") {
    e.stopPropagation();
    if (!businessId) return;
    setFgoActionOrderId(orderId);
    setFgoAction(action);
    startFgoTransition(async () => {
      let result:
        | Awaited<ReturnType<typeof generateFgoInvoice>>
        | Awaited<ReturnType<typeof stornoFgoInvoiceAction>>;
      try {
        result = action === "invoice"
          ? await generateFgoInvoice(businessId, orderId)
          : await stornoFgoInvoiceAction(businessId, orderId);
      } catch {
        /* ⚠⚠ Aceeasi fereastra ca la Oblio, cu `orders.fgo_invoice_number`: slotul
           se ocupa abia dupa ce raspunde fGO, deci o reincercare oarba poate emite
           un al doilea document fiscal real. */
        const ce = action === "invoice" ? "factura" : "stornarea";
        toast.error(
          `Nu am primit raspuns de la fGO, deci nu stim daca ${ce} s-a emis. Verifica in contul fGO INAINTE sa incerci din nou: daca documentul e acolo, dar numarul nu s-a scris pe comanda, o a doua apasare emite inca unul.`,
          { duration: 12000 },
        );
        router.refresh();
        return;
      } finally {
        setFgoActionOrderId(null);
        setFgoAction(null);
      }
      if ("error" in result) {
        toast.error(result.error);
      } else if ("number" in result) {
        const label = action === "invoice" ? "Factura fGO" : "Storno fGO";
        toast.success(`${label} ${result.series}${result.number} generata`);
        router.refresh();
      }
    });
  }

  function handleGenerateInvoice(e: React.MouseEvent, orderId: string) {
    e.stopPropagation();
    if (!businessId) return;
    setGeneratingOrderId(orderId);
    startGenerateTransition(async () => {
      let result: Awaited<ReturnType<typeof generateOrderInvoice>>;
      try {
        result = await generateOrderInvoice(businessId, orderId);
      } catch {
        /* ⚠⚠ `generateOrderInvoice` sta in `smartbill.actions.ts` si isi ia slotul cu
           `casa: "SmartBill"`. Aceeasi fereastra ca la Oblio si fGO. */
        toast.error(
          "Nu am primit raspuns de la SmartBill, deci nu stim daca factura s-a emis. "
          + "Verifica in contul SmartBill INAINTE sa incerci din nou: daca documentul e "
          + "acolo, dar numarul nu s-a scris pe comanda, o a doua apasare emite inca una.",
          { duration: 12000 },
        );
        router.refresh();
        return;
      } finally {
        setGeneratingOrderId(null);
      }
      if ("error" in result) {
        toast.error(result.error);
      } else {
        toast.success(`Factura ${result.series}${result.number} generata.`);
        router.refresh();
      }
    });
  }

  /* ══════════════════════════════════════════════════════════════════════════
     ASEZARILE NOI ALE LISTEI (25.11.2026)
     ══════════════════════════════════════════════════════════════════════════

     Tabelul de mai jos ramane cum era: e asezarea „Tabelul de dinainte". Celelalte patru
     („Registru", „Flux", „Două panouri", „Pe zile") se deseneaza in `comenzi/`, din ACELEASI
     randuri si prin ACELEASI manere: ferestrele curierilor, facturile, lotul si confirmarile
     lui stau tot aici. Legatura dintre ele sunt cele doua contexte din `comenzi/actiuni.tsx`.
  */
  const asezareNoua = filtre !== undefined && filtre.asezare !== "clasic";

  /** Ce are magazinul pornit, cu siglele de panou: din aceleasi steaguri ca tabelul de dinainte. */
  const pornite = useMemo<Integrari>(() => {
    /* `Record` pe TOATE cheile: un curier sau o casa noua, uitate aici, opresc compilarea. */
    const curieriPorniti: Record<CurierPropriu, boolean | undefined> = {
      fancourier: fanCourierEnabled, sameday: samedayEnabled, cargus: cargusEnabled, dpd: dpdEnabled, gls: glsEnabled,
      posta: postaEnabled, curiera: curieraEnabled, pallex: pallexEnabled, fedex: fedexEnabled, ups: upsEnabled, dhl: dhlEnabled,
      colete: coleteEnabled, woot: wootEnabled, ecolet: ecoletEnabled, smartship: smartshipEnabled, shipo: shipoEnabled,
      packeta: packetaEnabled, innoship: innoshipEnabled, epacket: epacketEnabled,
    };
    const casePornite: Record<CasaFacturare, boolean | undefined> = {
      smartbill: smartbillEnabled, oblio: oblioEnabled, fgo: fgoEnabled, facturis: facturisEnabled, factureaza: factureazaEnabled,
      easybill: easybillEnabled,
    };
    return {
      curieri: (Object.keys(CURIERI) as CurierPropriu[])
        .filter((cheie) => curieriPorniti[cheie])
        .map((cheie) => siglaCurierului(cheie))
        .filter((sigla): sigla is Sigla => sigla !== null),
      case_: CASE_FACTURARE
        .filter((c) => casePornite[c.cheie])
        .map(({ cheie, nume, logo, inversat }) => ({ cheie, nume, logo: siglaMica(logo), ...(inversat ? { inversat: true } : null) })),
    };
  }, [
    fanCourierEnabled, samedayEnabled, cargusEnabled, dpdEnabled, glsEnabled, postaEnabled, curieraEnabled, pallexEnabled, fedexEnabled,
    upsEnabled, dhlEnabled, coleteEnabled, wootEnabled, ecoletEnabled, smartshipEnabled, shipoEnabled, packetaEnabled, innoshipEnabled,
    epacketEnabled, smartbillEnabled, oblioEnabled, fgoEnabled, facturisEnabled, factureazaEnabled, easybillEnabled,
  ]);

  /*
    Randurile raman INTREGI (ferestrele de AWB le cer asa); forma simpla pe care o deseneaza
    asezarile se face in browser, o data pe lista primita. ⚠ Functia se CHEAMA in `ListaComenzi`,
    sub `PlasaAsezarii`: o comanda cu o forma neasteptata, care ar arunca la citire, lasa in loc
    tabelul de dinainte, nu o pagina de eroare.
  */
  const laForma = useCallback(
    (o: Order) => cuContul(cuCeilaltiCurieri(comandaDinRand(o as unknown as Record<string, unknown>, pornite, poze), pornite), conturi[o.id]),
    [pornite, poze, conturi],
  );
  const surseLista = useMemo(() => surseleFiltrului(sourceCounts), [sourceCounts]);
  /** Randul intreg al fiecarei comenzi de pe ecran, dupa id: din el se deschide fereastra curierului. */
  const randDupaId = useMemo(() => {
    const dupaId = new Map<string, Order>();
    for (const o of comenzi) dupaId.set(o.id, o);
    for (const cu of culoare) for (const o of cu.comenzi) dupaId.set(o.id, o);
    return dupaId;
  }, [comenzi, culoare]);

  /*
   * ⚠ BIFELE TIN DOAR COMENZI CARE SE VAD. O comanda bifata poate iesi din lista fara ca omul sa
   * navigheze: primeste AWB si trece in alta stare, deci in alta fila. Ramasa bifata fara sa se
   * mai vada, ar fi intrat in urmatorul lot: „2 comenzi alese" pe bara, cinci facturi emise.
   * Cand randurile de pe ecran se schimba, selectia se strange la ele.
   *
   * Starea se potriveste in timpul desenarii, dupa randurile de dinainte (tiparul din
   * documentatia React pentru „stare care depinde de o proprietate"), nu intr-un efect: un efect
   * ar fi lasat o desenare in care bara de selectie numara o comanda care nu mai e pe ecran.
   */
  const [randuriVazute, setRanduriVazute] = useState(randDupaId);
  if (randuriVazute !== randDupaId) {
    setRanduriVazute(randDupaId);
    setSelected((prev) => {
      const ramase = [...prev].filter((id) => randDupaId.has(id));
      return ramase.length === prev.size ? prev : new Set(ramase);
    });
  }

  /** Fereastra fiecarui curier. `Record` pe toate cheile: un curier nou fara fereastra aici opreste compilarea. */
  const ferestreAwb: Record<CurierPropriu, (o: Order) => void> = {
    woot: setWootModalOrder, cargus: setCargusModalOrder, dpd: setDpdModalOrder, gls: setGlsModalOrder, pallex: setPallexModalOrder,
    ecolet: setEcoletModalOrder, fancourier: setFanCourierModalOrder, sameday: setSamedayModalOrder, colete: setColeteModalOrder,
    curiera: setCurieraModalOrder, epacket: setEpacketModalOrder, posta: setPostaModalOrder, packeta: setPacketaModalOrder,
    smartship: setSmartshipModalOrder, shipo: setShipoModalOrder, fedex: setFedexModalOrder, ups: setUpsModalOrder, dhl: setDhlModalOrder,
    innoship: setInnoshipModalOrder,
  };

  /* Facturis, Factureaza.ro, easybill: aceeasi emitere ca in `CelulaCaseiCuCheie`, pentru butonul asezarilor noi. */
  const [cheieInLucru, setCheieInLucru] = useState<string | null>(null);
  const [, startCheieTransition] = useTransition();
  function emiteLaCasaCuCheie(casa: keyof typeof CASE_CU_CHEIE, orderId: string) {
    if (!businessId) return;
    const nume = CASE_CU_CHEIE[casa];
    setCheieInLucru(orderId);
    startCheieTransition(async () => {
      let rezultat: RezultatCasa;
      try {
        rezultat = casa === "facturis" ? await generateFacturisInvoice(businessId, orderId)
          : casa === "factureaza" ? await generateFactureazaInvoice(businessId, orderId)
            : await generateEasybillInvoice(businessId, orderId);
      } catch {
        /* ⚠ Nu invita la reincercare oarba: un document emis si nelegat de comanda se lamureste din contul casei. */
        toast.error(
          `Nu am primit răspuns de la server, deci nu știm dacă factura s-a emis în ${nume}. Verifică în contul ${nume} înainte să încerci din nou.`,
          { duration: 12000 },
        );
        router.refresh();
        return;
      } finally {
        setCheieInLucru(null);
      }
      if ("error" in rezultat) {
        toast.error(rezultat.error, { duration: 10000 });
        return;
      }
      const numarul = [rezultat.series, rezultat.number].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
      toast.success(numarul ? `Factura ${nume} ${numarul} a fost emisă.` : `Factura ${nume} a fost emisă.`);
      if (rezultat.avertisment) toast.warning(rezultat.avertisment, { duration: 15000 });
      router.refresh();
    });
  }

  /**
   * Manerele de mai sus, in forma in care le cer asezarile noi. Se reface la fiecare desenare,
   * deci citeste mereu starea la zi (comenzile bifate, formatul etichetelor).
   */
  const manere = {
    awb(idComanda: string, curier: CurierPropriu, emite: boolean) {
      const o = randDupaId.get(idComanda);
      if (!o) return;
      const deschide = () => ferestreAwb[curier](o);
      /* AWB-ul emis se deschide oricand: fereastra lui arata eticheta, urmarirea si anularea. */
      if (!emite) { deschide(); return; }
      const rand = o as unknown as Record<string, unknown>;
      /* Aceeasi poarta ca pe server, intrebata pentru CURIERUL apasat: asa propriul AWB nu se opreste singur. */
      const refuz = deCeNuSePoateAwbPropriu({
        order_source: rand["order_source"] ?? null,
        payment_status: (o.payment_status as string | null) ?? null,
        status: (o.status as string | null) ?? null,
        awburi: awburiDinRand(rand),
      }, curier);
      apasaAwb(refuz, deschide);
    },
    emiteFactura(idComanda: string, casa: CasaFacturare) {
      if (casa === "smartbill") handleGenerateInvoice(FARA_EVENIMENT, idComanda);
      else if (casa === "oblio") handleOblioAction(FARA_EVENIMENT, idComanda, "invoice");
      else if (casa === "fgo") handleFgoAction(FARA_EVENIMENT, idComanda, "invoice");
      else emiteLaCasaCuCheie(casa, idComanda);
    },
    deschideDocumentul(idComanda: string) {
      const o = randDupaId.get(idComanda);
      if (!o) return;
      const rand = o as unknown as Record<string, unknown>;
      const emis = documentulComenzii(rand);
      const legatura = emis ? legaturaDocumentului(rand, emis) : null;
      if (legatura?.fel === "adresa") window.open(legatura.adresa, "_blank", "noopener,noreferrer");
      else if (legatura?.fel === "pdf") void descarcaPdfDeLaCasa(legatura.ruta, legatura.casa, idComanda, legatura.tip);
      /* Lista n-are de unde deschide documentul (SmartBill fara adresa, o stornare): il arata pagina comenzii. */
      else router.push(adresaDetaliuluiComenzii(idComanda, filtre ? coadaFiltrelor(filtre) : undefined));
    },
    schimbaStarea(iduri: readonly string[], stare: string) { runBulkStatus(stare, iduri); },
    eticheta(idComanda: string) { void descarcaEtichetele("printeaza", [idComanda]); },
    cheamaCurierul(curier: CurierPropriu) {
      if (curier === "fancourier") setFanPickupOpen(true);
      else if (curier === "dpd") setDpdPickupOpen(true);
      else if (curier === "cargus") setCargusPickupOpen(true);
    },
    exporta() { void descarcaExcel(false); },
    /**
     * Asezarea se tine intr-un cookie, citit de server la fiecare incarcare a listei: o data
     * aleasa, ramane si la urmatoarea intrare din meniu. Filtrele se golesc, fiecare asezare le
     * are pe ale ei.
     */
    alegeAsezarea(asezare: Asezare, cu?: Partial<Pick<FiltreComenzi, "status">>) {
      document.cookie = `${COOKIE_ASEZARE}=${asezare}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
      setSelected(new Set());
      setBulkResult(null);
      const tinta = adresaFiltrelor(pathname, { ...filtreGoale(asezare), ...cu });
      startNavTransition(() => {
        router.push(tinta, { scroll: false });
        /* Adresa poate fi aceeasi (fara filtre): pagina se cere din nou, ca serverul sa citeasca asezarea aleasa. */
        router.refresh();
      });
    },
    facturi(casa: InvoiceProvider) { runBulkInvoices(casa); },
    awburi(curier: BulkCourier) { runBulkAwbs(curier); },
    saga() { runBulkSaga(); },
    woot() { setLotWootDeschis(true); },
    etichete(mod: "descarca" | "printeaza", format: "A4" | "A6") { void descarcaEtichetele(mod, [...selected], format); },
    exportaAlese() { void descarcaExcel(true); },
  };
  /*
    ⚠ Contextele raman ACELEASI de la o desenare la alta (altfel fiecare bifa ar redesena toate
    butoanele din toate randurile), dar apasarea trebuie sa ajunga la manerele de ACUM. De aceea
    functiile din context cheama prin aceasta referinta, adusa la zi dupa fiecare desenare.
  */
  const manereLaZi = useRef(manere);
  useEffect(() => { manereLaZi.current = manere; });

  const facturaInLucru = generatingOrderId ?? oblioActionOrderId ?? fgoActionOrderId ?? cheieInLucru;
  const cuRidicare = useMemo<CurierPropriu[]>(() => {
    const curieri: CurierPropriu[] = [];
    if (fanCourierEnabled) curieri.push("fancourier");
    if (dpdEnabled) curieri.push("dpd");
    if (cargusEnabled) curieri.push("cargus");
    return curieri;
  }, [fanCourierEnabled, dpdEnabled, cargusEnabled]);

  const actiuni = useMemo<ActiuniComenzi>(() => ({
    awb: (id, curier, emite) => manereLaZi.current.awb(id, curier, emite),
    emiteFactura: (id, casa) => manereLaZi.current.emiteFactura(id, casa),
    facturaInLucru,
    deschideDocumentul: (id) => manereLaZi.current.deschideDocumentul(id),
    schimbaStarea: (iduri, stare) => manereLaZi.current.schimbaStarea(iduri, stare),
    stareInLucru: bulkBusy,
    eticheta: (id) => manereLaZi.current.eticheta(id),
    cheamaCurierul: (curier) => manereLaZi.current.cheamaCurierul(curier),
    cuRidicare: businessId ? cuRidicare : [],
    exporta: () => manereLaZi.current.exporta(),
    poate: {
      awb: poateAwb,
      facturi: poateFactura,
      exporta: poateExporta,
      stare: (stare: string) => (cerintaStariiComenzii({ stare }) === "comenzi.anuleaza" ? poateAnula : poateEdita),
    },
    exportInLucru: exportBusy,
    alegeAsezarea: (asezare, cu) => manereLaZi.current.alegeAsezarea(asezare, cu),
  }), [facturaInLucru, bulkBusy, cuRidicare, businessId, exportBusy, poateAwb, poateFactura, poateExporta, poateAnula, poateEdita]);

  /* Selectia pentru asezarile noi: aceleasi comenzi bifate ca ale tabelului, cu functii care nu se schimba. */
  const comutaSelectia = useCallback((id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const puneInSelectie = useCallback((iduri: readonly string[], alese: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    for (const id of iduri) {
      if (alese) next.add(id); else next.delete(id);
    }
    return next;
  }), []);
  const golesteSelectia = useCallback(() => {
    /* Fara nimic bifat se intoarce chiar multimea de dinainte: o navigare obisnuita nu redeseneaza lista pentru nimic. */
    setSelected((prev) => (prev.size === 0 ? prev : new Set()));
    setBulkResult(null);
  }, []);

  const lotSiSelectie = useMemo<LotSiSelectie>(() => ({
    selectie: { alese: selected, comuta: comutaSelectia, pune: puneInSelectie, goleste: golesteSelectia },
    lot: {
      case_: invoiceProviders,
      curieri: awbCouriers,
      facturi: (casa) => manereLaZi.current.facturi(casa),
      awburi: (curier) => manereLaZi.current.awburi(curier),
      saga: sagaEnabled && businessId ? () => manereLaZi.current.saga() : undefined,
      woot: wootEnabled && businessId ? () => manereLaZi.current.woot() : undefined,
      etichete: (mod, format) => manereLaZi.current.etichete(mod, format),
      exporta: () => manereLaZi.current.exportaAlese(),
      ocupat: bulkBusy,
      eticheteInLucru: eticheteBusy,
      rezultat: bulkResult,
      inchideRezultatul: () => setBulkResult(null),
      eticheteSarite,
      eticheteInPlus,
      inchideEtichetele: () => { setEticheteSarite([]); setEticheteInPlus(0); },
    },
  }), [
    selected, comutaSelectia, puneInSelectie, golesteSelectia, invoiceProviders, awbCouriers, sagaEnabled, wootEnabled, businessId,
    bulkBusy, eticheteBusy, bulkResult, eticheteSarite, eticheteInPlus,
  ]);

  /*
   * Tabelul de dinainte, neschimbat. E si asezarea „Tabelul de dinainte", si REZERVA asezarilor
   * noi: daca una dintre ele cade la desenare, `PlasaAsezarii` il arata pe el in locul unei pagini
   * de eroare. De aceea sta intr-o constanta, nu intr-o ramura a desenarii.
   */
  const tabelulDeDinainte = (
        <>
      {/* Din tabelul de dinainte se ajunge inapoi la asezarile noi printr-o apasare. */}
      {filtre && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-surface px-3 py-2 text-xs text-muted-foreground ring-1 ring-black/10">
          Vezi comenzile în tabelul de dinainte.
          <button type="button" onClick={() => manere.alegeAsezarea("registru")} className="font-medium text-foreground underline underline-offset-2 hover:no-underline">
            Treci la așezarea nouă
          </button>
        </p>
      )}
      {/* Header */}
      <div className="flex flex-col gap-3 mb-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Comenzi</h1>
            <p className="text-sm text-muted-foreground mt-0.5">Toate comenzile primite</p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {fanCourierEnabled && businessId && (
              <button
                type="button"
                onClick={() => setFanPickupOpen(true)}
                className="px-3 py-1.5 text-xs font-semibold rounded-full ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors"
              >
                Cheama curierul FAN
              </button>
            )}
            {dpdEnabled && businessId && (
              <button
                type="button"
                onClick={() => setDpdPickupOpen(true)}
                className="px-3 py-1.5 text-xs font-semibold rounded-full ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors"
              >
                Cheama curierul DPD
              </button>
            )}
            {cargusEnabled && businessId && (
              <button
                type="button"
                onClick={() => setCargusPickupOpen(true)}
                className="px-3 py-1.5 text-xs font-semibold rounded-full ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors"
              >
                Cheama curierul Cargus
              </button>
            )}
            {pendingCount > 0 && (
              <span className="px-3 py-1.5 bg-warning/10 text-warning text-xs font-semibold rounded-full border border-warning/20">
                {pendingCount} in asteptare
              </span>
            )}
          </div>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="search"
            value={searchInput}
            onChange={e => handleSearch(e.target.value)}
            placeholder="Cauta comanda, client..."
            className="w-full pl-9 pr-8 py-2 text-sm border border-border rounded-xl bg-muted/40 text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => handleSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Status tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 mb-4 scrollbar-hide">
        {STATUS_TABS.map(tab => {
          const count = tab.key === "all" ? allCount : (statusCounts[tab.key] ?? 0);
          if (count === 0 && tab.key !== "all") return null;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleFilterChange(tab.key)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors",
                statusFilter === tab.key
                  ? "bg-primary text-white"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
              <span className={cn(
                "px-1.5 py-0.5 rounded-full text-[10px] font-bold",
                statusFilter === tab.key ? "bg-white/20 text-white" : "bg-background text-muted-foreground"
              )}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/*
        * Filtrele de sursa apar DOAR daca magazinul chiar vinde si pe un
        * marketplace. Pentru cei care vand doar prin magazinul propriu, un rand
        * de filtre cu un singur buton n-ar spune nimic si ar incarca ecranul.
        */}
      {sursePrezente.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-1 mb-4 scrollbar-hide">
          {[{ key: "all", label: "Toate sursele" }, ...sursePrezente].map((tab) => {
            const count = tab.key === "all"
              ? Object.values(sourceCounts).reduce((s, n) => s + n, 0)
              : (sourceCounts[tab.key] ?? 0);
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleSourceChange(tab.key)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors",
                  sourceFilter === tab.key
                    ? "bg-foreground text-background"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                )}
              >
                {tab.label}
                <span className={cn(
                  "px-1.5 py-0.5 rounded-full text-[10px] font-bold",
                  sourceFilter === tab.key ? "bg-background/20 text-background" : "bg-background text-muted-foreground"
                )}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Search result info */}
      {searchQuery.trim() && (
        <p className="text-sm text-muted-foreground mb-3">
          {totalCount === 0
            ? `Niciun rezultat pentru "${searchQuery}"`
            : `${totalCount} ${totalCount === 1 ? "rezultat" : "rezultate"} pentru "${searchQuery}"`}
        </p>
      )}

      {/*
        * Perioada (cerut de un magazin, 23.11.2026): raportul „de la / pana la" e lista filtrata
        * plus exportul de alaturi, care ia exact comenzile filtrului. Zilele sunt romanesti si
        * amandoua capetele sunt incluse; filtrarea o face serverul, ca la stare si cautare.
        */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Perioada</span>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          de la
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(e) => goTo({ deLa: e.target.value, page: 1 })}
            aria-label="Comenzi de la data"
            className="rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          până la
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => goTo({ panaLa: e.target.value, page: 1 })}
            aria-label="Comenzi până la data"
            className="rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
          />
        </label>
        {(dateFrom || dateTo) && (
          <>
            <button
              type="button"
              onClick={() => goTo({ deLa: "", panaLa: "", page: 1 })}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" /> Șterge perioada
            </button>
            {/* ⚠ Totalul poarta TOATE filtrele (fila de status, sursa, cautarea), nu doar perioada:
                cu alt filtru activ, „in perioada" singur ar fi spus mai mult decat e adevarat. */}
            <span className="text-xs text-muted-foreground">
              {pluralRo(totalCount, "comandă", "comenzi")} în perioadă
              {statusFilter !== "all" || sourceFilter !== "all" || searchQuery ? ", cu filtrele alese" : ""}
            </span>
          </>
        )}
      </div>

      {/* Fara bifa: exportul tuturor comenzilor din filtrul de acum. */}
      {poateExporta && selected.size === 0 && businessId && totalCount > 0 && (
        <div className="mb-3 flex justify-end">
          <button
            type="button"
            onClick={() => void descarcaExcel(false)}
            disabled={exportBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
          >
            {exportBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Descarcă .xlsx ({totalCount} {totalCount === 1 ? "comandă" : "comenzi"} din filtru)
          </button>
        </div>
      )}

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="sticky top-2 z-20 mb-3 rounded-xl border border-primary/30 bg-surface shadow-sm">
          <div className="flex flex-wrap items-center gap-2 p-3">
            <div className="mr-auto flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <CheckSquare className="h-4 w-4 text-primary" />
                {selected.size} {selected.size === 1 ? "selectată" : "selectate"}
              </span>
              <button type="button" onClick={clearSelection} className="text-xs text-muted-foreground underline hover:text-foreground">
                Deselectează
              </button>
            </div>

            {/* Status change: doar starile in care omul are voie sa treaca o comanda. */}
            {stariInMasa.length > 0 && <div className="flex items-center gap-1.5">
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value)}
                disabled={bulkBusy}
                aria-label="Schimbă statusul"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg ring-1 ring-foreground/10 bg-card text-foreground disabled:opacity-50"
              >
                <option value="">Schimbă status…</option>
                {stariInMasa.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runBulkStatus()}
                disabled={bulkBusy || !bulkStatus}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              >
                Aplică
              </button>
            </div>}

            {/* Export .xlsx al comenzilor bifate */}
            {businessId && poateExporta && (
              <button
                type="button"
                onClick={() => void descarcaExcel(true)}
                disabled={exportBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              >
                {exportBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Descarcă .xlsx
              </button>
            )}

            {/* Bulk invoices */}
            {anyInvoice && businessId && poateFactura && (
              <div className="flex items-center gap-1.5">
                {invoiceProviders.length > 1 && (
                  <select
                    value={invoiceProvider}
                    onChange={(e) => setInvoiceProvider(e.target.value as InvoiceProvider)}
                    disabled={bulkBusy}
                    aria-label="Furnizor factură"
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg ring-1 ring-foreground/10 bg-card text-foreground disabled:opacity-50"
                  >
                    <option value="auto">Factură: automat</option>
                    {invoiceProviders.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => runBulkInvoices()}
                  disabled={bulkBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <FileCheck className="h-3.5 w-3.5" /> Generează facturi
                </button>
              </div>
            )}

            {/* SAGA: documentele emise pleaca in contabilitate */}
            {sagaEnabled && businessId && poateFactura && (
              <button
                type="button"
                onClick={runBulkSaga}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" /> Trimite în SAGA
              </button>
            )}

            {/* Bulk AWBs */}
            {anyAwb && businessId && poateAwb && (
              <div className="flex items-center gap-1.5">
                {awbCouriers.length > 1 && (
                  <select
                    value={awbCourier}
                    onChange={(e) => setAwbCourier(e.target.value as BulkCourier)}
                    disabled={bulkBusy}
                    aria-label="Curier AWB"
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg ring-1 ring-foreground/10 bg-card text-foreground disabled:opacity-50"
                  >
                    <option value="auto">AWB: după client</option>
                    {awbCouriers.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => runBulkAwbs()}
                  disabled={bulkBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <Package className="h-3.5 w-3.5" /> Generează AWB{awbCouriers.length === 1 ? ` ${awbCouriers[0].label}` : "-uri"}
                </button>
              </div>
            )}

            {/*
              Lotul Woot, separat fiindca cere o alegere.

              ⚠ Apare doar cand Woot e pornit pe magazin: un buton care deschide o
              fereastra ce raspunde „Woot nu este configurat" e mai rau decat lipsa lui.
            */}
            {wootEnabled && businessId && poateAwb && (
              <button
                type="button"
                onClick={() => setLotWootDeschis(true)}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              >
                <Package className="h-3.5 w-3.5" /> AWB-uri Woot
              </button>
            )}

            {/*
              Descarcarea etichetelor deja emise.

              ⚠ Nu cere confirmare, spre deosebire de butonul de alaturi: e o CITIRE
              la curier, nu creeaza nimic si nu costa nimic. Se poate relua oricand.
            */}
            {businessId && (
              <div className="flex items-center gap-1.5">
                <select
                  value={eticheteFormat}
                  onChange={(e) => setEticheteFormat(e.target.value as "A4" | "A6")}
                  disabled={eticheteBusy}
                  aria-label="Formatul etichetelor"
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg ring-1 ring-foreground/10 bg-card text-foreground disabled:opacity-50"
                >
                  <option value="A4">A4</option>
                  <option value="A6">Etichetă mică</option>
                </select>
                <button
                  type="button"
                  onClick={() => void descarcaEtichetele()}
                  disabled={eticheteBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                >
                  {eticheteBusy
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <Download className="h-3.5 w-3.5" />}
                  Descarcă etichetele
                </button>
                <button
                  type="button"
                  onClick={() => void descarcaEtichetele("printeaza")}
                  disabled={eticheteBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg ring-1 ring-foreground/10 bg-card text-foreground hover:bg-muted transition-colors disabled:opacity-50"
                >
                  {eticheteBusy
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <Printer className="h-3.5 w-3.5" />}
                  Printează etichetele
                </button>
              </div>
            )}

            {bulkBusy && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          </div>

          {/*
            ⚠ CE S-A SARIT SE VEDE PE ECRAN, nu doar intr-un mesaj care trece.
            Fisierul se descarca singur, deci fara lista asta comerciantul ar fi
            ramas cu un document de cincisprezece pagini dintr-o selectie de
            optsprezece si fara nicio cale sa afle care trei lipsesc.
          */}
          {eticheteSarite.length > 0 && (
            <div className="border-t border-border px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  Etichete nedescărcate: {eticheteSarite.length + eticheteInPlus}
                </p>
                <button
                  type="button"
                  onClick={() => { setEticheteSarite([]); setEticheteInPlus(0); }}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Închide
                </button>
              </div>
              <ul className="mt-1.5 space-y-1">
                {eticheteSarite.map((x) => (
                  <li key={x.comanda} className="text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">{x.comanda}</span>: {x.motiv}
                  </li>
                ))}
                {eticheteInPlus > 0 && (
                  /* ⚠ Se SPUNE ca lista e taiata: altfel numarul de sus si randurile de
                     jos s-ar contrazice, si omul ar crede ca ecranul se inseala. */
                  <li className="text-[11px] text-muted-foreground">
                    și încă {eticheteInPlus} {eticheteInPlus === 1 ? "comandă" : "comenzi"}.
                    Descarcă-le pe rând, din tabel.
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* Results (esp. failures) */}
          {bulkResult && (
            <div className="border-t border-border px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{bulkResult.title}:</span>{" "}
                  <span className="text-success">{bulkResult.result.done} reușite</span>
                  {bulkResult.result.skipped > 0 && <span> · {bulkResult.result.skipped} sărite</span>}
                  {bulkResult.result.failed > 0 && <span className="text-destructive"> · {bulkResult.result.failed} eșuate</span>}
                </p>
                <button type="button" onClick={() => setBulkResult(null)} className="text-muted-foreground hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {bulkResult.result.errors.length > 0 && (
                <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto">
                  {bulkResult.result.errors.slice(0, 20).map((er, i) => (
                    <li key={i} className="text-[11px] text-destructive">
                      <span className="font-mono font-semibold">{er.order}</span>: {er.message}
                    </li>
                  ))}
                  {/* ⚠ TAIEREA SE SPUNE. Lista arata primele douazeci de motive; peste atat,
                      omul repara ce vede, apasa din nou si cade iar, fara sa afle ca restul
                      aveau ALT motiv. Randul asta nu rezolva taierea, dar o face vizibila. */}
                  {bulkResult.result.errors.length > 20 && (
                    <li className="text-[11px] font-semibold text-destructive">
                      si inca {bulkResult.result.errors.length - 20}
                      {bulkResult.result.errors.length - 20 === 1 ? " motiv nearatat" : " motive nearatate"}
                      {" "}(pot fi altele decat cele de mai sus)
                    </li>
                  )}
                </ul>
              )}
              {/*
                ⚠ „SARITE" SE DESFACE PE MOTIVE (14.09.2026).
                Randul de dinainte spunea o singura propozitie peste trei motive care cer
                miscari OPUSE, si numea doi curieri anume („Woot / Colete") desi lista era mai
                lunga. Comerciantul citea „7 sărite" si nu avea cum sa stie daca mai are ceva de
                facut. Acum fiecare motiv isi spune numarul, iar cel care CERE o miscare e
                singurul scris apasat.
              */}
              {bulkResult.result.motiveSarite && bulkResult.result.skipped > 0 && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                  {bulkResult.result.motiveSarite.dejaAreAwb > 0 && (
                    <li>{bulkResult.result.motiveSarite.dejaAreAwb} aveau deja AWB la acest curier. Nimic de făcut.</li>
                  )}
                  {bulkResult.result.motiveSarite.duseDeMarketplace > 0 && (
                    <li>{bulkResult.result.motiveSarite.duseDeMarketplace} au transportul în fluxul marketplace-ului. Eticheta o face el.</li>
                  )}
                  {bulkResult.result.motiveSarite.faraCurierPotrivit > 0 && (
                    <li className="text-foreground">
                      <span className="font-semibold">{bulkResult.result.motiveSarite.faraCurierPotrivit}</span>
                      {" "}au un curier care nu intră în generarea în masă sau nu e conectat:
                      {" "}acelea cer emitere individuală, din rândul comenzii. Numerele lor sunt în lista de mai sus.
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Table */}
      <div className={cn("bg-surface border border-border rounded-xl overflow-hidden transition-opacity", isPending && "opacity-60")}>
        {comenzi.length > 0 ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className="px-4 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        ref={(el) => { if (el) el.indeterminate = selectedOnPage.length > 0 && !allPageSelected; }}
                        onChange={toggleAllPage}
                        aria-label="Selectează toate comenzile de pe pagină"
                        className="h-4 w-4 rounded border-border accent-primary cursor-pointer align-middle"
                      />
                    </th>
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Comanda</th>
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden sm:table-cell">Client</th>
                    {/* ⚠ Ordinea din <thead> si din <tbody> trebuie sa fie aceeasi (vezi nota de mai jos). */}
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden md:table-cell">Email</th>
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden md:table-cell">Cont</th>
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Total</th>
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">Status</th>
                    {arataSursa && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden sm:table-cell">Sursă</th>
                    )}
                    <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden md:table-cell">Data</th>
                    {wootEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Woot</th>
                    )}
                    {cargusEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Cargus</th>
                    )}
                    {dpdEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB DPD</th>
                    )}
                    {glsEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB GLS</th>
                    )}
                    {/* ⚠ Ordinea coloanelor din <thead> si din <tbody> trebuie sa fie
                        ACEEASI: gardate de acelasi steag dar asezate altfel, tabelul
                        se decaleaza pe latime si nimic nu semnaleaza asta. */}
                    {pallexEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Partida Pall-Ex</th>
                    )}
                    {ecoletEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB eColet</th>
                    )}
                    {fanCourierEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB FAN Courier</th>
                    )}
                    {samedayEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Sameday</th>
                    )}
                    {coleteEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Colete</th>
                    )}
                    {curieraEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Curiera</th>
                    )}
                    {epacketEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB e-packet</th>
                    )}
                    {postaEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Poșta Română</th>
                    )}
                    {packetaEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Colet Packeta</th>
                    )}
                    {smartshipEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB SmartShip</th>
                    )}
                    {shipoEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Shipo.ro</th>
                    )}
                    {fedexEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB FedEx</th>
                    )}
                    {upsEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB UPS</th>
                    )}
                    {dhlEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB DHL Express</th>
                    )}
                    {innoshipEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">AWB Innoship</th>
                    )}
                    {oblioEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Oblio</th>
                    )}
                    {fgoEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">fGO</th>
                    )}
                    {facturisEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Facturis</th>
                    )}
                    {factureazaEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Factureaza.ro</th>
                    )}
                    {easybillEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">easybill</th>
                    )}
                    {smartbillEnabled && (
                      <th className="text-left px-5 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Documente</th>
                    )}
                    <th className="px-5 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {comenzi.map((order) => {
                    const status = orderStatus(order.status);
                    const origine = deriveOrigin(order.order_source);
                    const moneda = monedaComenzii(order.order_source);
                    /*
                     * ⚠ ACELASI ADEVAR CA PE PAGINA COMENZII.
                     *
                     * Lista arata „Creeaza AWB" pe orice comanda fara numar, deci si pe
                     * cele pe care serverul le refuza INTOTDEAUNA: livrare dusa de
                     * marketplace, plata in avans neconfirmata, comanda anulata, sau un
                     * colet dus deja de alt curier. Omul apasa, primeste eroare, si nu
                     * intelege de ce, mai ales in lot, unde apasa pe multe deodata.
                     *
                     * Se cheama chiar functia pe care o cheama si poarta de pe server,
                     * cu aceeasi harta de coloane: doua adevaruri despre aceeasi comanda
                     * s-ar fi despartit la primul curier nou.
                     */
                    const randComanda = order as unknown as Record<string, unknown>;
                    const refuzAwbLista = deCeNuSePoateAwbPropriu({
                      order_source: randComanda["order_source"] ?? null,
                      payment_status: (order.payment_status as string | null) ?? null,
                      status: (order.status as string | null) ?? null,
                      awburi: awburiDinRand(randComanda),
                    });
                    return (
                      <tr
                        key={order.id}
                        className={cn("hover:bg-muted/30 transition-colors cursor-pointer group", selected.has(order.id) && "bg-primary/5")}
                        onClick={() => window.location.href = adresaDetaliuluiComenzii(order.id, buildUrl({}).split("?")[1])}
                      >
                        <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(order.id)}
                            onChange={() => toggleOne(order.id)}
                            aria-label={`Selectează comanda ${order.order_number}`}
                            className="h-4 w-4 rounded border-border accent-primary cursor-pointer align-middle"
                          />
                        </td>
                        <td className="px-5 py-3.5 font-mono text-sm font-semibold text-foreground">{order.order_number}</td>
                        <td className="px-5 py-3.5 text-muted-foreground hidden sm:table-cell">
                          <div className="font-medium text-foreground">{order.customer_name}</div>
                          {/* Numele ramane al persoanei de contact; denumirea firmei
                              e pe randul de sub el, ca sa se vada dintr-o privire
                              pe ce se emite factura. */}
                          {(() => {
                            const firma = readBillingCompany(order.billing_company);
                            return firma ? (
                              <div className="text-xs text-foreground/80">
                                {firma.company_name}
                                <span className="ml-1.5 px-1 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary align-middle">PJ</span>
                              </div>
                            ) : null;
                          })()}
                          <div className="text-xs">{order.customer_phone}</div>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-muted-foreground hidden md:table-cell max-w-[14rem] truncate" title={order.customer_email ?? undefined}>
                          {order.customer_email || <span className="text-muted-foreground/60">-</span>}
                        </td>
                        {/* Contul din care s-a plasat comanda: un client cu cont poate comanda pentru mai
                            multe persoane, iar numele si emailul de pe comanda sunt ale destinatarului.
                            Legatura duce la fisa contului, cu toate comenzile lui.
                            ⚠ NUMELE titularului, nu emailul (cerut de un magazin, 23.11.2026): emailul
                            e deja in coloana de alaturi cand e al destinatarului, iar aici omul isi
                            recunoaste clientii dupa nume. Contul fara nume ramane cu emailul. */}
                        <td className="px-5 py-3.5 text-xs hidden md:table-cell max-w-[14rem]" onClick={(e) => e.stopPropagation()}>
                          {conturi[order.id] ? (
                            <a
                              href={`/dashboard/customers/conturi/${conturi[order.id].contId}`}
                              className="block truncate font-medium text-primary hover:underline"
                              title={[conturi[order.id].email, `ID cont: ${conturi[order.id].contId}`].filter(Boolean).join(" · ")}
                            >
                              {conturi[order.id].nume || conturi[order.id].email || "Cont client"}
                            </a>
                          ) : (
                            <span className="text-muted-foreground/60">-</span>
                          )}
                        </td>
                        <td
                          className={cn(
                            "px-5 py-3.5 font-medium whitespace-nowrap",
                            moneda === "?" ? "text-warning" : "text-foreground",
                          )}
                          /*
                            ⚠ „?" INSEAMNA CA NU STIM IN CE MONEDA E. Marketplace-ul a trimis un cod
                            pe care nu l-am putut citi; rambursul si factura automata refuza deja pe
                            comanda asta, iar fara semnul de aici comerciantul ar fi cautat degeaba
                            de ce nu merg.
                          */
                          title={moneda === "?" ? "Moneda comenzii nu a putut fi citită. Verific-o înainte de a emite AWB cu ramburs sau factură." : undefined}
                        >
                          {/* Comenzile de marketplace vin in moneda lor: „40 lei"
                              pe o comanda de 40 EUR ar fi mai putin de jumatate. */}
                          {moneda ? `${Number(order.total).toFixed(2)} ${moneda}` : formatPrice(Number(order.total))}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <EtichetaStare ton={status.ton}>{status.label}</EtichetaStare>
                        </td>
                        {arataSursa && (
                          <td className="px-5 py-3.5 hidden sm:table-cell">
                            <span className={cn(
                              "inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap",
                              claseSursa(origine),
                            )}>
                              {origine.label}
                            </span>
                            {/* Comanda vitrinei procesata in easySales: factura si AWB-ul se fac acolo. */}
                            {procesataInEasySales(order.order_source) && (
                              <span className={cn(
                                "ml-1 inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap",
                                MARKETPLACE_ORIGINI.easysales.badge,
                              )}>
                                easySales
                              </span>
                            )}
                            {procesataInBaseLinker(order.order_source) && (
                              <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap bg-indigo-100 text-indigo-800 border-indigo-200">
                                BaseLinker
                              </span>
                            )}
                          </td>
                        )}
                        <td className="px-5 py-3.5 text-muted-foreground hidden md:table-cell">
                          {formatDate(new Date(order.created_at))}
                        </td>
                        {wootEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {order.woot_awb_number ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setWootModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {order.woot_awb_number}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setWootModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {cargusEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {order.cargus_awb_number ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setCargusModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {order.cargus_awb_number}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setCargusModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {dpdEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["dpd_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setDpdModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["dpd_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setDpdModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {glsEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["gls_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setGlsModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["gls_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setGlsModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {pallexEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["pallex_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setPallexModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["pallex_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setPallexModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza partida
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {ecoletEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["ecolet_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setEcoletModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["ecolet_awb_number"] as string}
                              </button>
                            ) : (order as unknown as Record<string, unknown>)["ecolet_order_to_send_id"] ? (
                              /* Starea proprie eColet: expedierea a plecat, AWB-ul inca nu exista.
                                 Fara randul asta comerciantul ar vedea „Creeaza AWB" pe o comanda
                                 care are deja un transport real in curs — si ar apasa. */
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setEcoletModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-warning/10 text-warning hover:bg-warning/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                se emite...
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setEcoletModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {fanCourierEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["fan_courier_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setFanCourierModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["fan_courier_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setFanCourierModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {samedayEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["sameday_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setSamedayModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["sameday_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setSamedayModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {coleteEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["colete_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setColeteModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {(order as unknown as Record<string, unknown>)["colete_awb_number"] as string}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setColeteModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {curieraEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {order.curiera_awb_number ? (
                              <>
                                <button
                                  type="button"
                                  onClick={e => { e.stopPropagation(); setCurieraModalOrder(order); }}
                                  title={order.curiera_status_label ?? undefined}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                                >
                                  <Package className="h-3 w-3" />
                                  {order.curiera_awb_number}
                                </button>
                                {/* AWB-ul partenerului (de ex. DPD), cand Curiera preda coletul mai departe. */}
                                {order.curiera_partener_awb && (
                                  <div className="mt-1 whitespace-nowrap font-mono text-[10px] text-muted-foreground">
                                    {(order.curiera_partener ?? "").trim() || "partener"} {order.curiera_partener_awb}
                                  </div>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setCurieraModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {epacketEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {order.epacket_awb_number ? (
                              <>
                                <button
                                  type="button"
                                  onClick={e => { e.stopPropagation(); setEpacketModalOrder(order); }}
                                  title={order.epacket_status_label ?? undefined}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                                >
                                  <Package className="h-3 w-3" />
                                  {order.epacket_awb_number}
                                </button>
                                {/* Curierul de dedesubt: AWB-ul e chiar al lui. */}
                                {order.epacket_curier && (
                                  <div className="mt-1 whitespace-nowrap text-[10px] text-muted-foreground">
                                    {NUME_CURIER_EPACKET[order.epacket_curier as keyof typeof NUME_CURIER_EPACKET] ?? order.epacket_curier}
                                    {order.epacket_test ? " · test" : ""}
                                  </div>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setEpacketModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {postaEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["posta_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setPostaModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["posta_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setPostaModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {packetaEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["packeta_packet_id"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setPacketaModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["packeta_packet_id"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setPacketaModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {smartshipEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["smartship_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setSmartshipModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["smartship_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setSmartshipModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {shipoEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["shipo_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setShipoModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["shipo_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setShipoModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {fedexEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["fedex_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setFedexModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["fedex_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setFedexModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {upsEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["ups_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setUpsModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["ups_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setUpsModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {dhlEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["dhl_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setDhlModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["dhl_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setDhlModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {innoshipEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateAwb}>
                            {(order as unknown as Record<string, unknown>)["innoship_awb_number"] ? (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setInnoshipModalOrder(order); }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info hover:bg-info/20 transition-colors"
                              >
                                <Package className="h-3 w-3" />
                                {String((order as unknown as Record<string, unknown>)["innoship_awb_number"])}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); apasaAwb(refuzAwbLista, () => setInnoshipModalOrder(order)); }}
                                aria-disabled={!!refuzAwbLista}
                                className={cn(
                                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors",
                                  refuzAwbLista
                                    ? "border-border/60 bg-muted/20 text-muted-foreground cursor-pointer"
                                    : "border-border bg-muted/40 hover:bg-muted text-foreground",
                                )}
                              >
                                <Package className="h-3 w-3" />
                                Creeaza AWB
                              </button>
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {oblioEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {order.oblio_storno_number ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-destructive/10 text-destructive">
                                  <XCircle className="h-3 w-3" />
                                  Storno {order.oblio_storno_series}{order.oblio_storno_number}
                                </span>
                              ) : order.oblio_invoice_number ? (
                                <>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-success/10 text-success">
                                    <FileCheck className="h-3 w-3" />
                                    Factura {order.oblio_invoice_series}{order.oblio_invoice_number}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={e => handleOblioAction(e, order.id, "storno")}
                                    disabled={oblioActionOrderId === order.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border border-destructive/20 bg-destructive/5 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                                  >
                                    {oblioActionOrderId === order.id && oblioAction === "storno" ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                                    Storno
                                  </button>
                                </>
                              ) : order.oblio_proforma_number ? (
                                <>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info">
                                    <FileText className="h-3 w-3" />
                                    Proforma {order.oblio_proforma_series}{order.oblio_proforma_number}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={e => handleOblioAction(e, order.id, "invoice")}
                                    disabled={oblioActionOrderId === order.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border border-success/20 bg-success/5 text-success hover:bg-success/10 transition-colors disabled:opacity-50"
                                  >
                                    {oblioActionOrderId === order.id && oblioAction === "invoice" ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileCheck className="h-3 w-3" />}
                                    Factura
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={e => handleOblioAction(e, order.id, "invoice")}
                                    disabled={oblioActionOrderId === order.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors disabled:opacity-50"
                                  >
                                    {oblioActionOrderId === order.id && oblioAction === "invoice" ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileCheck className="h-3 w-3" />}
                                    Factura
                                  </button>
                                  <button
                                    type="button"
                                    onClick={e => handleOblioAction(e, order.id, "proforma")}
                                    disabled={oblioActionOrderId === order.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors disabled:opacity-50"
                                  >
                                    {oblioActionOrderId === order.id && oblioAction === "proforma" ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                                    Proforma
                                  </button>
                                </>
                              )}
                            </div>
                            </ZonaBlocata>
                          </td>
                        )}
                        {fgoEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(order as unknown as Record<string, unknown>)["fgo_storno_number"] ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-destructive/10 text-destructive">
                                  <XCircle className="h-3 w-3" />
                                  Storno {(order as unknown as Record<string, unknown>)["fgo_storno_series"] as string}{(order as unknown as Record<string, unknown>)["fgo_storno_number"] as string}
                                </span>
                              ) : (order as unknown as Record<string, unknown>)["fgo_invoice_number"] ? (
                                <>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-success/10 text-success">
                                    <FileCheck className="h-3 w-3" />
                                    {(order as unknown as Record<string, unknown>)["fgo_invoice_series"] as string}{(order as unknown as Record<string, unknown>)["fgo_invoice_number"] as string}
                                  </span>
                                  {(order as unknown as Record<string, unknown>)["fgo_invoice_link"] && (
                                    <a
                                      href={(order as unknown as Record<string, unknown>)["fgo_invoice_link"] as string}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={e => e.stopPropagation()}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors"
                                    >
                                      <FileText className="h-3 w-3" />
                                      PDF
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={e => handleFgoAction(e, order.id, "storno")}
                                    disabled={fgoActionOrderId === order.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border border-destructive/20 bg-destructive/5 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                                  >
                                    {fgoActionOrderId === order.id && fgoAction === "storno" ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                                    Storno
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={e => handleFgoAction(e, order.id, "invoice")}
                                  disabled={fgoActionOrderId === order.id}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors disabled:opacity-50"
                                >
                                  {fgoActionOrderId === order.id && fgoAction === "invoice" ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileCheck className="h-3 w-3" />}
                                  Factura
                                </button>
                              )}
                            </div>
                            </ZonaBlocata>
                          </td>
                        )}
                        {/*
                          Casele „cu cheie” (Facturis, Factureaza.ro, easybill): aceeasi celula,
                          `CelulaCaseiCuCheie`. ⚠ Fara stornare din lista, dinadins (vezi componenta).
                        */}
                        {facturisEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            {businessId && (
                              <CelulaCaseiCuCheie
                                casa="Facturis"
                                ruta="/api/facturis/pdf"
                                orderId={order.id}
                                factura={{ cheie: order.facturis_invoice_key, serie: order.facturis_invoice_series, numar: order.facturis_invoice_number }}
                                storno={{ cheie: order.facturis_storno_key, serie: order.facturis_storno_series, numar: order.facturis_storno_number }}
                                emite={() => generateFacturisInvoice(businessId, order.id)}
                              />
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {factureazaEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            {businessId && (
                              <CelulaCaseiCuCheie
                                casa="Factureaza.ro"
                                ruta="/api/factureaza/pdf"
                                orderId={order.id}
                                factura={{ cheie: order.factureaza_invoice_key, serie: order.factureaza_invoice_series, numar: order.factureaza_invoice_number }}
                                storno={{ cheie: order.factureaza_storno_key, serie: order.factureaza_storno_series, numar: order.factureaza_storno_number }}
                                deTest={eDocumentDeTestFactureaza(order.factureaza_storno_key ?? order.factureaza_invoice_key)}
                                emite={() => generateFactureazaInvoice(businessId, order.id)}
                              />
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {easybillEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            {businessId && (
                              <CelulaCaseiCuCheie
                                casa="easybill"
                                ruta="/api/easybill/pdf"
                                orderId={order.id}
                                factura={{ cheie: order.easybill_invoice_key, serie: order.easybill_invoice_series, numar: order.easybill_invoice_number }}
                                storno={{ cheie: order.easybill_storno_key, serie: order.easybill_storno_series, numar: order.easybill_storno_number }}
                                emite={() => generateEasybillInvoice(businessId, order.id)}
                              />
                            )}
                            </ZonaBlocata>
                          </td>
                        )}
                        {smartbillEnabled && (
                          <td className="px-5 py-3.5 hidden lg:table-cell">
                            <ZonaBlocata blocata={!poateFactura}>
                            <div className="flex items-center gap-1.5">
                              {order.smartbill_storno_number ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-destructive/10 text-destructive">
                                  <XCircle className="h-3 w-3" />
                                  Storno
                                </span>
                              ) : order.smartbill_invoice_number ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-success/10 text-success">
                                  <FileCheck className="h-3 w-3" />
                                  Factura
                                </span>
                              ) : order.smartbill_estimate_number ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-info/10 text-info">
                                  <FileText className="h-3 w-3" />
                                  Proforma
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={e => handleGenerateInvoice(e, order.id)}
                                  disabled={generatingOrderId === order.id}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors disabled:opacity-50"
                                >
                                  {generatingOrderId === order.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <img src="/integrations/smartbill.webp" alt="SmartBill" className="h-3.5 w-auto" style={{ maxWidth: 14, objectFit: "contain" }} />
                                  )}
                                  Factura
                                </button>
                              )}
                            </div>
                            </ZonaBlocata>
                          </td>
                        )}
                        <td className="px-5 py-3.5">
                          <ChevronRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-border">
                <p className="text-xs text-muted-foreground">
                  {(currentPage - 1) * ORDERS_PAGE_SIZE + 1}–{Math.min(currentPage * ORDERS_PAGE_SIZE, totalCount)} din {totalCount} comenzi
                </p>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => goTo({ page: Math.max(1, currentPage - 1) })}
                    disabled={currentPage === 1}
                    className="p-1.5 rounded-lg border border-border hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                    .reduce<(number | "...")[]>((acc, p, idx, arr) => {
                      if (idx > 0 && p - (arr[idx - 1] as number) > 1) acc.push("...");
                      acc.push(p);
                      return acc;
                    }, [])
                    .map((item, idx) =>
                      item === "..." ? (
                        <span key={`ellipsis-${idx}`} className="px-1 text-xs text-muted-foreground">...</span>
                      ) : (
                        <button
                          key={item}
                          type="button"
                          onClick={() => goTo({ page: item as number })}
                          className={cn(
                            "min-w-[28px] h-7 px-2 rounded-lg text-xs font-medium border transition-colors",
                            currentPage === item
                              ? "bg-primary text-white border-primary"
                              : "border-border hover:bg-muted text-muted-foreground"
                          )}
                        >
                          {item}
                        </button>
                      )
                    )}
                  <button
                    type="button"
                    onClick={() => goTo({ page: Math.min(totalPages, currentPage + 1) })}
                    disabled={currentPage === totalPages}
                    className="p-1.5 rounded-lg border border-border hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="py-16 text-center">
            {searchQuery.trim() ? (
              <>
                <Search className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground mb-1">Niciun rezultat</p>
                <p className="text-xs text-muted-foreground mb-4">Incearca un alt termen de cautare</p>
                <Button variant="outline" onClick={() => handleSearch("")}>
                  <X />
                  Sterge cautarea
                </Button>
              </>
            ) : dateFrom || dateTo ? (
              /* ⚠ Cu o perioada aleasa, lista goala nu inseamna „nicio comanda inca": magazinul
                 poate avea sute, doar ca nu in zilele alese. */
              <>
                <ShoppingCart className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground mb-1">Nicio comandă în perioada aleasă</p>
                <p className="text-xs text-muted-foreground mb-4">Schimbă zilele sau șterge perioada ca să vezi toate comenzile</p>
                <Button variant="outline" onClick={() => goTo({ deLa: "", panaLa: "", page: 1 })}>
                  <X />
                  Șterge perioada
                </Button>
              </>
            ) : (
              <>
                <ShoppingCart className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
                <p className="text-sm font-medium text-foreground mb-1">
                  {statusFilter === "all" ? "Nicio comanda inca" : `Nicio comanda cu statusul "${ORDER_STATUS[statusFilter as OrderStatus]?.label}"`}
                </p>
                <p className="text-xs text-muted-foreground">Comenzile clientilor vor aparea aici</p>
              </>
            )}
          </div>
        )}
      </div>
        </>
  );

  /** O asezare noua a cazut: lista trece pe tabelul de dinainte, si acum, si la urmatoarele intrari. */
  const laCadereaAsezarii = () => {
    toast.error(
      "Așezarea nouă nu s-a putut afișa pe comenzile de acum, așa că am trecut lista pe tabelul de dinainte. "
      + "Am primit eroarea și o reparăm; până atunci poți lucra de aici.",
      { duration: 15000 },
    );
    manere.alegeAsezarea("clasic");
  };

  return (
    <>
      {lotWootDeschis && businessId && (
        <WootBulkModal
          open={lotWootDeschis}
          onClose={() => setLotWootDeschis(false)}
          businessId={businessId}
          /*
            ⚠ Selectia se citeste LA DESCHIDERE si ramane fixa cat sta fereastra:
            altfel o schimbare in tabel ar muta lotul sub ochii omului, intre ce a
            vazut in lista celor sarite si ce apasa pe buton.
          */
          orderIds={[...selected]}
          onDone={() => router.refresh()}
        />
      )}
      {wootModalOrder && businessId && (
        <WootAwbModal
          open={!!wootModalOrder}
          onClose={() => setWootModalOrder(null)}
          order={wootModalOrder}
          businessId={businessId}
          onSuccess={() => { setWootModalOrder(null); router.refresh(); }}
        />
      )}
      {cargusModalOrder && businessId && (
        <CargusAwbModal
          open={!!cargusModalOrder}
          onClose={() => setCargusModalOrder(null)}
          order={cargusModalOrder}
          businessId={businessId}
          onSuccess={() => { setCargusModalOrder(null); router.refresh(); }}
        />
      )}
      {dpdModalOrder && businessId && (
        <DpdAwbModal
          open={!!dpdModalOrder}
          onClose={() => setDpdModalOrder(null)}
          order={dpdModalOrder}
          businessId={businessId}
          onSuccess={() => { setDpdModalOrder(null); router.refresh(); }}
        />
      )}
      {glsModalOrder && businessId && (
        <GlsAwbModal
          open={!!glsModalOrder}
          onClose={() => setGlsModalOrder(null)}
          order={glsModalOrder}
          businessId={businessId}
          onSuccess={() => { setGlsModalOrder(null); router.refresh(); }}
        />
      )}
      {pallexModalOrder && businessId && (
        <PallexAwbModal
          zile={pallexZile}
          open={!!pallexModalOrder}
          onClose={() => setPallexModalOrder(null)}
          order={pallexModalOrder}
          businessId={businessId}
          onSuccess={() => { setPallexModalOrder(null); router.refresh(); }}
        />
      )}
      {ecoletModalOrder && businessId && (
        <EcoletAwbModal
          open={!!ecoletModalOrder}
          onClose={() => setEcoletModalOrder(null)}
          order={ecoletModalOrder}
          businessId={businessId}
          onSuccess={() => { setEcoletModalOrder(null); router.refresh(); }}
        />
      )}
      {fanCourierModalOrder && businessId && (
        <FanCourierAwbModal
          open={!!fanCourierModalOrder}
          onClose={() => setFanCourierModalOrder(null)}
          order={fanCourierModalOrder}
          businessId={businessId}
          onSuccess={() => { setFanCourierModalOrder(null); router.refresh(); }}
        />
      )}
      {fanPickupOpen && businessId && (
        <FanCourierPickupModal
          open={fanPickupOpen}
          onClose={() => setFanPickupOpen(false)}
          businessId={businessId}
          lastPickupDate={fanPickup?.lastDate}
          lastPickupId={fanPickup?.lastId}
          onChanged={() => router.refresh()}
        />
      )}
      {dpdPickupOpen && businessId && (
        <DpdPickupModal
          open={dpdPickupOpen}
          onClose={() => setDpdPickupOpen(false)}
          businessId={businessId}
        />
      )}
      {cargusPickupOpen && businessId && (
        <CargusPickupModal
          open={cargusPickupOpen}
          onClose={() => setCargusPickupOpen(false)}
          businessId={businessId}
        />
      )}
      {coleteModalOrder && businessId && (
        <ColeteAwbModal
          open={!!coleteModalOrder}
          onClose={() => setColeteModalOrder(null)}
          order={coleteModalOrder}
          businessId={businessId}
          onSuccess={() => { setColeteModalOrder(null); router.refresh(); }}
        />
      )}
      {samedayModalOrder && businessId && (
        <SamedayAwbModal
          open={!!samedayModalOrder}
          onClose={() => setSamedayModalOrder(null)}
          order={samedayModalOrder}
          businessId={businessId}
          onSuccess={() => { setSamedayModalOrder(null); router.refresh(); }}
        />
      )}
      {/*
        ⚠ Fereastra Curiera RAMANE DESCHISA dupa emitere, cu butonul de eticheta (tine AWB-ul
        in starea ei), ca pe pagina comenzii. Deci `onSuccess` doar reimprospateaza lista.
      */}
      {curieraModalOrder && businessId && (
        <CurieraAwbModal
          open={!!curieraModalOrder}
          onClose={() => setCurieraModalOrder(null)}
          order={curieraModalOrder}
          businessId={businessId}
          optiuni={curieraOptiuni}
          onSuccess={() => router.refresh()}
        />
      )}
      {/* La fel ca Curiera: fereastra ramane deschisa dupa emitere, cu eticheta. */}
      {epacketModalOrder && businessId && (
        <EpacketAwbModal
          open={!!epacketModalOrder}
          onClose={() => setEpacketModalOrder(null)}
          order={epacketModalOrder}
          businessId={businessId}
          optiuni={epacketOptiuni}
          onSuccess={() => router.refresh()}
        />
      )}
      {postaModalOrder && businessId && (
        <PostaAwbModal zilePrezentare={postaZilePrezentare}
          open={!!postaModalOrder}
          onClose={() => setPostaModalOrder(null)}
          order={postaModalOrder}
          businessId={businessId}
          onSuccess={() => { setPostaModalOrder(null); router.refresh(); }}
        />
      )}
      {packetaModalOrder && businessId && (
        <PacketaAwbModal
          open={!!packetaModalOrder}
          onClose={() => setPacketaModalOrder(null)}
          order={packetaModalOrder}
          businessId={businessId}
          onSuccess={() => { setPacketaModalOrder(null); router.refresh(); }}
        />
      )}
      {smartshipModalOrder && businessId && (
        <SmartshipAwbModal
          open={!!smartshipModalOrder}
          onClose={() => setSmartshipModalOrder(null)}
          order={smartshipModalOrder}
          businessId={businessId}
          onSuccess={() => { setSmartshipModalOrder(null); router.refresh(); }}
        />
      )}
      {shipoModalOrder && businessId && (
        <ShipoAwbModal
          open={!!shipoModalOrder}
          onClose={() => setShipoModalOrder(null)}
          order={shipoModalOrder}
          businessId={businessId}
          onSuccess={() => { setShipoModalOrder(null); router.refresh(); }}
        />
      )}
      {fedexModalOrder && businessId && (
        <FedexAwbModal
          open={!!fedexModalOrder}
          onClose={() => setFedexModalOrder(null)}
          order={fedexModalOrder}
          businessId={businessId}
          onSuccess={() => { setFedexModalOrder(null); router.refresh(); }}
        />
      )}
      {upsModalOrder && businessId && (
        <UpsAwbModal
          open={!!upsModalOrder}
          onClose={() => setUpsModalOrder(null)}
          order={upsModalOrder}
          businessId={businessId}
          onSuccess={() => { setUpsModalOrder(null); router.refresh(); }}
        />
      )}
      {dhlModalOrder && businessId && (
        <DhlAwbModal
          open={!!dhlModalOrder}
          onClose={() => setDhlModalOrder(null)}
          order={dhlModalOrder}
          businessId={businessId}
          onSuccess={() => { setDhlModalOrder(null); router.refresh(); }}
        />
      )}
      {innoshipModalOrder && businessId && (
        <InnoshipAwbModal
          open={!!innoshipModalOrder}
          onClose={() => setInnoshipModalOrder(null)}
          order={innoshipModalOrder}
          businessId={businessId}
          onSuccess={() => { setInnoshipModalOrder(null); router.refresh(); }}
        />
      )}
      {asezareNoua && filtre ? (
        <PlasaAsezarii rezerva={tabelulDeDinainte} laCadere={laCadereaAsezarii}>
          <FurnizorActiuniComenzi value={actiuni}>
            <FurnizorLotComenzi value={lotSiSelectie}>
              <ListaComenzi
                filtre={filtre}
                telefon={telefon}
                randuri={comenzi}
                laForma={laForma}
                totalFiltru={totalCount}
                culoare={culoare}
                numarari={statusCounts}
                total={allCount}
                surse={surseLista}
              />
            </FurnizorLotComenzi>
          </FurnizorActiuniComenzi>
        </PlasaAsezarii>
      ) : tabelulDeDinainte}
    </>
  );
}
