"use client";

/*
  Piesele paginii de Produse: numele si starea unui produs, pretul, stocul, meniul lui, fisa de pe
  telefon, filtrele (categorie, brand, stoc), capul paginii si lista goala.

  Limbajul e cel al Comenzilor: stari fara pastile (punct si cuvant), poze de produs, inel de
  focalizare si tinte de atins la fel.

  ⚠ Piesele NU scriu in baza. Ce e de facut cu un produs (copie, stergere, activ sau inactiv) cer
  listei, prin `ActiuniProdus`: ea tine tranzitia, ferestrele de confirmare si mesajele.
*/

import { createContext, Fragment, memo, useContext, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, Check, ChevronDown, Copy, Download, Eye, Loader2, MoreHorizontal, Pencil, Plus, Power, PowerOff, Search, Star, Trash2, Upload,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils/cn";
import { pluralRo } from "@/lib/utils/format";
import { FARA_BRAND, FARA_CATEGORIE, areFiltreProduse, type FiltreProduse } from "@/lib/dashboard/produse-filtre";
import { ATINGERE, INEL, NOTA, PunctStare } from "@/components/dashboard/atomi-panou";
import { BUTON_ANTET, BUTON_FILTRU, MeniuLaCerere, StareGoala } from "@/components/dashboard/liste/navigare";
import { PozaProdus, suma } from "@/components/dashboard/liste/piese";
import { STARI_PRODUS, stareaLimitei, type LimitaPlan, type ProdusLista } from "./date";

/* ── Ce se poate face cu un produs ────────────────────────────────────────── */

/** Ce stie lista sa faca cu un produs. Piesele doar cer; lista intreaba, scrie si spune ce a iesit. */
export interface ActiuniProdus {
  /** Adresa paginii produsului, care tine minte filtrele listei pentru intoarcere. */
  adresa: (id: string) => string;
  /** De pus pe `onClick` si pe `onAuxClick` ale randului sau fisei. */
  deschide: (e: React.MouseEvent, id: string) => void;
  /** Merge in pagina produsului. */
  mergiLaProdus: (id: string) => void;
  /** Cere confirmarea, apoi creeaza o copie. */
  duplica: (produs: ProdusLista) => void;
  /** Cere confirmarea, apoi sterge produsul. */
  sterge: (produs: ProdusLista) => void;
  /** Activ devine inactiv si invers. */
  comutaActiv: (produs: ProdusLista) => void;
  /** Adevarat cat se scrie in baza: actiunile se sting, ca aceeasi apasare sa nu plece de doua ori. */
  ocupat: boolean;
  /** Ce are voie omul, dupa rolul lui in echipa. Fara ele, actiunile nu se deseneaza deloc. */
  poate: { edita: boolean; sterge: boolean };
}

const ContextActiuni = createContext<ActiuniProdus | null>(null);

/** Il pune `ListaProduse` in jurul listei. */
export const FurnizorActiuniProdus = ContextActiuni.Provider;

/** Ce se poate face cu un produs, pentru piesele si randurile de sub `FurnizorActiuniProdus`. */
export function useActiuniProdus(): ActiuniProdus {
  const actiuni = useContext(ContextActiuni);
  if (!actiuni) throw new Error("Piesele unui produs se deseneaza inauntrul listei (FurnizorActiuniProdus).");
  return actiuni;
}

/* ── Bucatile unui rand ───────────────────────────────────────────────────── */

/**
 * Numele produsului, ca legatura adevarata: drumul de la tastatura catre pagina lui. In tabel, un
 * produs recomandat poarta o stea dupa nume; in fisa, unde numele se rupe pe doua randuri si steaua
 * ar ramane agatata langa pret, recomandarea sta scrisa jos, langa stare.
 */
export function NumeProdus({ produs: p, peRanduri = false, className }: {
  produs: ProdusLista;
  /** In fisa numele se poate rupe pe doua randuri; in tabel sta pe unul, taiat. */
  peRanduri?: boolean;
  className?: string;
}) {
  const { adresa } = useActiuniProdus();
  return (
    <span className={cn("flex min-w-0 items-start gap-1.5", className)}>
      <Link
        href={adresa(p.id)}
        prefetch={false}
        title={p.nume}
        className={cn("min-w-0 rounded-sm font-medium text-foreground hover:underline", peRanduri ? "line-clamp-2 break-words" : "truncate", INEL)}
      >
        {p.nume}
      </Link>
      {p.recomandat && !peRanduri && (
        <span title="Recomandat" className="mt-[3px] flex-shrink-0">
          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
          <span className="sr-only">Recomandat</span>
        </span>
      )}
    </span>
  );
}

/** SKU-ul si brandul, pe un rand: ce deosebeste doua produse cu nume apropiate. */
export function amanunteProdus(p: ProdusLista, cuCategorie = false): string {
  return [p.sku ? `SKU ${p.sku}` : null, p.brand, cuCategorie ? p.categorie : null].filter(Boolean).join(" · ");
}

/** Punct colorat si cuvant: starea se citeste, nu sta intr-o pastila. */
export function StareProdus({ produs, className }: { produs: ProdusLista; className?: string }) {
  const stare = STARI_PRODUS[produs.activ ? "active" : "inactive"];
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap text-[13px] text-foreground", className)}>
      <PunctStare ton={stare.ton} />
      {stare.eticheta}
    </span>
  );
}

/** Stocul, in cuvinte: cate bucati, „Nelimitat" cand nu i se tine socoteala, „Epuizat" la zero. */
export function StocText({ produs: p, className }: { produs: ProdusLista; className?: string }) {
  if (p.stoc.fel === "nelimitat") return <span className={cn("whitespace-nowrap text-muted-foreground", className)}>Nelimitat</span>;
  if (p.stoc.fel === "epuizat") return <span className={cn("whitespace-nowrap font-medium text-destructive", className)}>Epuizat</span>;
  return <span className={cn("whitespace-nowrap tabular-nums text-foreground", className)}>{p.stoc.bucati.toLocaleString("ro-RO")} buc.</span>;
}

/** Pretul, si dedesubt cel vechi, taiat, cand produsul e la reducere. */
export function PretProdus({ produs: p, className }: { produs: ProdusLista; className?: string }) {
  return (
    <span className={cn("block", className)}>
      <span className="block whitespace-nowrap font-semibold tabular-nums text-foreground">{suma(p.pret)}</span>
      {p.pretVechi !== null && (
        <span className="block whitespace-nowrap text-xs tabular-nums text-muted-foreground line-through">
          <span className="sr-only">Preț vechi: </span>{suma(p.pretVechi)}
        </span>
      )}
    </span>
  );
}

const BUTON_RAND = "grid h-8 w-8 flex-shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground";

/**
 * Meniul „⋯" al unui produs: editarea, copia, activ sau inactiv, stergerea. Fiecare cu numele
 * scris: pana pe 02.12.2026 randul avea trei pictograme fara text, iar copia si stergerea se
 * apasau una in locul alteia (reclamat de un comerciant, 21.10.2026).
 *
 * Cine doar VEDE produsele primeste in loc un ochi care deschide produsul: un meniu cu un singur
 * rand n-ar avea ce alege, iar un creion ar promite o editare pe care formularul blocat n-o da.
 */
export function MeniuProdus({ produs: p, className }: { produs: ProdusLista; className?: string }) {
  const { adresa, mergiLaProdus, duplica, sterge, comutaActiv, ocupat, poate } = useActiuniProdus();
  if (!poate.edita && !poate.sterge) {
    return (
      <Link
        href={adresa(p.id)}
        prefetch={false}
        title="Vezi produsul"
        aria-label={`Vezi produsul ${p.nume}`}
        className={cn(BUTON_RAND, INEL, ATINGERE, className)}
      >
        <Eye className="h-4 w-4" />
      </Link>
    );
  }
  return (
    <MeniuLaCerere
      eticheta={`Acțiuni pentru ${p.nume}`}
      clasaButon={cn(BUTON_RAND, INEL, ATINGERE, className)}
      buton={<MoreHorizontal className="h-4 w-4" />}
      aliniere="end"
      clasaMeniu="w-52"
    >
      {/* Editarea e PRIMA: ce apasa omul din obisnuinta trebuie sa fie ce nu creeaza si nu sterge nimic. */}
      <DropdownMenuItem onClick={() => mergiLaProdus(p.id)}>
        {poate.edita ? <><Pencil className="h-4 w-4" /> Editează</> : <><Eye className="h-4 w-4" /> Vezi produsul</>}
      </DropdownMenuItem>
      {poate.edita && (
        <>
          <DropdownMenuItem disabled={ocupat} onClick={() => duplica(p)}>
            <Copy className="h-4 w-4" /> Duplică
          </DropdownMenuItem>
          <DropdownMenuItem disabled={ocupat} onClick={() => comutaActiv(p)}>
            {p.activ ? <><PowerOff className="h-4 w-4" /> Dezactivează</> : <><Power className="h-4 w-4" /> Activează</>}
          </DropdownMenuItem>
        </>
      )}
      {poate.sterge && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={ocupat} onClick={() => sterge(p)}>
            <Trash2 className="h-4 w-4" /> Șterge
          </DropdownMenuItem>
        </>
      )}
    </MeniuLaCerere>
  );
}

/* ── Fisa unui produs, acolo unde tabelul n-are loc ───────────────────────── */

/**
 * Un produs, ca fisa: forma listei pe telefon si pe tableta. ⚠ Memorata: la o bifa se redeseneaza
 * doar fisa ei, nu toate.
 */
export const CardProdus = memo(function CardProdus({ produs: p, aleasa, laComutare }: {
  produs: ProdusLista;
  /** Bifata sau nu. */
  aleasa: boolean;
  /** Comuta bifa; lipseste cand omul n-are ce face cu o selectie. ⚠ Aceeasi functie la fiecare desenare. */
  laComutare?: (id: string) => void;
}) {
  const { deschide } = useActiuniProdus();
  const amanunte = amanunteProdus(p, true);
  return (
    <article
      onClick={(e) => deschide(e, p.id)}
      onAuxClick={(e) => deschide(e, p.id)}
      className={cn(
        "min-w-0 cursor-pointer rounded-lg bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 transition hover:ring-black/20",
        aleasa ? "ring-foreground/60 hover:ring-foreground/60" : "ring-black/[0.07]",
      )}
    >
      <div className="flex items-start gap-1.5">
        {laComutare && (
          /* Eticheta lata cat degetul (44 px sub `lg`): bifa nimerita pe alaturi nu deschide produsul. */
          <label className={cn("-my-1.5 -ml-1.5 flex-shrink-0 cursor-pointer p-2", ATINGERE)}>
            <input
              type="checkbox"
              checked={aleasa}
              onChange={() => laComutare(p.id)}
              aria-label={`Selectează ${p.nume}`}
              className="block h-4 w-4 cursor-pointer rounded border-border accent-foreground"
            />
          </label>
        )}
        <PozaProdus poza={p.poza} nume={p.nume} marime={44} />
        <div className="min-w-0 flex-1 pl-1.5">
          <NumeProdus produs={p} peRanduri />
          {amanunte && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={amanunte}>{amanunte}</p>}
        </div>
        <PretProdus produs={p} className="flex-shrink-0 pl-1 text-right" />
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/70 pt-2">
        <span className="flex min-w-0 items-center gap-3 text-xs">
          <StareProdus produs={p} className="text-xs" />
          <StocText produs={p} />
          {p.recomandat && (
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
              <Star className="h-3.5 w-3.5 flex-shrink-0 fill-amber-400 text-amber-400" aria-hidden="true" />
              <span className="truncate">Recomandat</span>
            </span>
          )}
        </span>
        <MeniuProdus produs={p} />
      </div>
    </article>
  );
});

/* ── Filtrele listei ──────────────────────────────────────────────────────── */

/** O categorie a magazinului, cat trebuie filtrului: numele si parintele. */
export interface CategorieFiltru {
  id: string;
  name: string;
  parent_id: string | null;
}

/** Locul unui filtru in rand: pe telefon trei filtre impart un rand in treimi. */
export const LOC_FILTRU_PRODUSE = "min-w-0 flex-1 basis-[28%] sm:max-w-[260px] sm:flex-none sm:basis-auto";

interface Optiune {
  valoare: string;
  eticheta: string;
  /** Cate produse are, cand se stie. */
  numar?: number;
  /** O subcategorie sta un pas mai la dreapta. */
  subordonata?: boolean;
  /** Vine dupa o linie: optiunile speciale („fara categorie") stau despartite de nume. */
  dupaLinie?: boolean;
}

/** Fara diacritice si cu litere mici: „lumânări" se gaseste si scris „lumanari". */
const simplu = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** De la cate optiuni in sus lista primeste un camp de cautare. */
const PRAG_CAUTARE = 8;

/**
 * Un filtru cu multe valori (categoria, brandul): buton in randul de filtre si, la apasare, lista
 * de valori cu un camp de cautare deasupra. Un magazin poate avea peste o suta de categorii.
 *
 * Lista se parcurge si de la tastatura: sageata jos din camp intra in lista, sagetile sus si jos
 * merg prin ea, Enter alege.
 */
function FiltruLista({ nume, toate, optiuni, valoare, laAlegere, locCautare, className }: {
  /** Numele filtrului, pe buton: „Categorie". */
  nume: string;
  /** Prima optiune, care scoate filtrul: „Toate categoriile". */
  toate: string;
  optiuni: Optiune[];
  /** Valoarea aleasa; `""` = toate. */
  valoare: string;
  laAlegere: (valoare: string) => void;
  locCautare: string;
  className?: string;
}) {
  const [deschis, setDeschis] = useState(false);
  const [cautat, setCautat] = useState("");
  const camp = useRef<HTMLInputElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const aleasa = optiuni.find((o) => o.valoare === valoare);
  const cuCautare = optiuni.length >= PRAG_CAUTARE;
  const termen = simplu(cautat.trim());
  const aratate = useMemo(
    () => (termen ? optiuni.filter((o) => simplu(o.eticheta).includes(termen)) : optiuni),
    [optiuni, termen],
  );

  const alege = (v: string) => {
    setDeschis(false);
    if (v !== valoare) laAlegere(v);
  };
  const optiuniDom = () => Array.from(lista.current?.querySelectorAll<HTMLButtonElement>("[role='option']") ?? []);
  /* Sagetile merg prin lista; din prima optiune, sageata sus se intoarce in campul de cautare. */
  const laTastaInLista = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const toateDom = optiuniDom();
    const i = toateDom.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    if (e.key === "Home") toateDom[0]?.focus();
    else if (e.key === "End") toateDom[toateDom.length - 1]?.focus();
    else if (e.key === "ArrowDown") toateDom[Math.min(i + 1, toateDom.length - 1)]?.focus();
    else if (i <= 0) camp.current?.focus();
    else toateDom[i - 1]?.focus();
  };

  return (
    <div className={className}>
      <Popover open={deschis} onOpenChange={(d) => { setDeschis(d); if (!d) setCautat(""); }}>
        <PopoverTrigger className={BUTON_FILTRU}>
          {/* Pe telefon butonul are o treime de rand: fara nimic ales arata numele filtrului, cu ceva ales arata valoarea. */}
          <span className={cn("text-muted-foreground", aleasa && "hidden sm:inline")}>{nume}</span>
          <span className={cn("truncate font-medium", !aleasa && "hidden sm:inline")}>{aleasa?.eticheta ?? "Toate"}</span>
          <ChevronDown className="ml-auto h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-72 max-w-[calc(100vw-2rem)] gap-0 p-0"
          /* Cu degetul nu se sare in camp: tastatura telefonului ar acoperi lista inainte ca omul sa o vada. */
          initialFocus={(fel) => (fel === "touch" ? false : cuCautare ? camp.current : true)}
        >
          {cuCautare && (
            <label className="relative block border-b border-border p-1.5">
              <span className="sr-only">{locCautare}</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={camp}
                value={cautat}
                onChange={(e) => setCautat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); optiuniDom()[0]?.focus(); }
                  /* Enter alege prima potrivire: scrii „lum", Enter, si esti in „Lumânări". */
                  if (e.key === "Enter" && termen && aratate.length > 0) { e.preventDefault(); alege(aratate[0].valoare); }
                }}
                placeholder={locCautare}
                className="h-10 w-full rounded-md bg-muted/60 pl-9 pr-2 text-base text-foreground placeholder:text-muted-foreground focus:bg-white focus:outline-none focus:ring-2 focus:ring-ring md:h-8 md:text-[13px]"
              />
            </label>
          )}
          <div
            ref={lista}
            role="listbox"
            aria-label={nume}
            onKeyDown={laTastaInLista}
            className="max-h-[min(52vh,340px)] overflow-y-auto overscroll-contain p-1.5"
          >
            {!termen && (
              <OptiuneLista eticheta={toate} aleasa={valoare === ""} laAlegere={() => alege("")} />
            )}
            {aratate.map((o) => (
              <Fragment key={o.valoare}>
                {o.dupaLinie && !termen && <div role="presentation" className="my-1 h-px bg-border" />}
                <OptiuneLista
                  eticheta={o.eticheta}
                  numar={o.numar}
                  /* La cautare nu mai e arbore: fiecare potrivire sta la margine. */
                  subordonata={o.subordonata && !termen}
                  aleasa={o.valoare === valoare}
                  laAlegere={() => alege(o.valoare)}
                />
              </Fragment>
            ))}
            {termen && aratate.length === 0 && (
              <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">Nimic nu se potrivește cu „{cautat.trim()}”.</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function OptiuneLista({ eticheta, numar, subordonata, aleasa, laAlegere }: {
  eticheta: string;
  numar?: number;
  subordonata?: boolean;
  aleasa: boolean;
  laAlegere: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={aleasa}
      onClick={laAlegere}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-2.5 text-left text-[13px] text-foreground hover:bg-muted focus-visible:bg-muted lg:py-1.5",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        subordonata && "pl-6",
        aleasa && "font-medium",
      )}
    >
      <span className="min-w-0 flex-1 truncate" title={eticheta}>{eticheta}</span>
      {numar !== undefined && <span className="flex-shrink-0 text-xs tabular-nums text-muted-foreground">{numar.toLocaleString("ro-RO")}</span>}
      {aleasa && <Check className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
    </button>
  );
}

/**
 * Filtrul de categorie. O categorie cu subcategorii le cuprinde si pe ele (un nivel, ca in SQL:
 * `subarboreUnNivel`); subcategoriile stau sub ea, un pas mai la dreapta.
 */
export function FiltruCategorie({ categorii, valoare, laAlegere, className }: {
  categorii: CategorieFiltru[];
  valoare: string;
  laAlegere: (valoare: string) => void;
  className?: string;
}) {
  const optiuni = useMemo<Optiune[]>(() => {
    const iesire: Optiune[] = [];
    for (const parinte of categorii.filter((c) => !c.parent_id)) {
      iesire.push({ valoare: parinte.name, eticheta: parinte.name });
      for (const copil of categorii.filter((c) => c.parent_id === parinte.id)) {
        iesire.push({ valoare: copil.name, eticheta: copil.name, subordonata: true });
      }
    }
    /* ⚠ La coada, dupa o linie, dar mereu in lista: e singurul drum catre produsele ramase fara categorie. */
    iesire.push({ valoare: FARA_CATEGORIE, eticheta: "Fără categorie", dupaLinie: true });
    return iesire;
  }, [categorii]);
  /* Un magazin fara categorii n-are ce alege. */
  if (!categorii.some((c) => !c.parent_id)) return null;
  return (
    <FiltruLista
      nume="Categorie"
      toate="Toate categoriile"
      optiuni={optiuni}
      valoare={valoare}
      laAlegere={laAlegere}
      locCautare="Caută o categorie"
      className={className}
    />
  );
}

/** Filtrul de brand, cu numarul de produse al fiecaruia. */
export function FiltruBrand({ branduri, valoare, laAlegere, className }: {
  branduri: { brand: string; produse: number }[];
  valoare: string;
  laAlegere: (valoare: string) => void;
  className?: string;
}) {
  const optiuni = useMemo<Optiune[]>(() => [
    /* Un brand ramas fara produse nu are ce arata; cel ales ramane in lista, altfel butonul n-ar mai sti cum il cheama. */
    ...branduri.filter((b) => b.produse > 0 || b.brand === valoare).map((b) => ({ valoare: b.brand, eticheta: b.brand, numar: b.produse })),
    { valoare: FARA_BRAND, eticheta: "Fără brand", dupaLinie: true },
  ], [branduri, valoare]);
  if (branduri.length === 0) return null;
  return (
    <FiltruLista
      nume="Brand"
      toate="Toate brandurile"
      optiuni={optiuni}
      valoare={valoare}
      laAlegere={laAlegere}
      locCautare="Caută un brand"
      className={className}
    />
  );
}

const STOCURI: readonly { cheie: FiltreProduse["stoc"]; eticheta: string; scurt: string }[] = [
  { cheie: "all", eticheta: "Tot stocul", scurt: "Toate" },
  { cheie: "in", eticheta: "În stoc", scurt: "În stoc" },
  { cheie: "out", eticheta: "Epuizate", scurt: "Epuizate" },
];

/** Filtrul de stoc, cu numarul de produse al fiecarei parti. */
export function FiltruStoc({ valoare, total, epuizate, laAlegere, className }: {
  valoare: FiltreProduse["stoc"];
  total: number;
  epuizate: number;
  laAlegere: (valoare: FiltreProduse["stoc"]) => void;
  className?: string;
}) {
  const aleasa = STOCURI.find((s) => s.cheie === valoare && s.cheie !== "all");
  /* „In stoc" e tot ce nu e epuizat: cele doua parti se aduna la catalogul intreg. */
  const numere: Record<FiltreProduse["stoc"], number> = { all: total, in: Math.max(0, total - epuizate), out: epuizate };
  return (
    <div className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger className={BUTON_FILTRU}>
          <span className={cn("text-muted-foreground", aleasa && "hidden sm:inline")}>Stoc</span>
          <span className={cn("truncate font-medium", !aleasa && "hidden sm:inline")}>{aleasa?.scurt ?? "Toate"}</span>
          <ChevronDown className="ml-auto h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {STOCURI.map((s) => (
            <DropdownMenuItem key={s.cheie} onClick={() => { if (s.cheie !== valoare) laAlegere(s.cheie); }}>
              <span className="flex-1">{s.eticheta}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{numere[s.cheie].toLocaleString("ro-RO")}</span>
              {s.cheie === valoare && <Check className="h-4 w-4" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/* ── Capul paginii ────────────────────────────────────────────────────────── */

/**
 * Capul paginii: titlul si, dedesubt, fapte despre magazin (cate produse are, cate sunt epuizate,
 * cat include planul), nu lamuriri despre ecran. Numarul celor epuizate duce la ele.
 */
export function AntetProduse({ total, epuizate, limita, laEpuizate, children }: {
  total: number;
  epuizate: number;
  limita: LimitaPlan | null;
  /** Arata produsele epuizate (pune filtrul de stoc). */
  laEpuizate: () => void;
  /** Butoanele din dreapta. */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Produse</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {pluralRo(total, "produs", "produse")}
          {epuizate > 0 && (
            <>
              , dintre care{" "}
              <button
                type="button"
                onClick={laEpuizate}
                className={cn("rounded-sm font-medium text-foreground underline decoration-black/25 underline-offset-2 hover:decoration-foreground", INEL, ATINGERE)}
              >
                {epuizate.toLocaleString("ro-RO")} {epuizate === 1 ? "epuizat" : "epuizate"}
              </button>
            </>
          )}
          {/*
            Aproape de limita si la limita o spune nota de sub antet, cu drumul catre planuri. In testarea gratuita
            planul e tot `free`, dar limita e a testarii: nota o spune pe nume, nu „fara abonament” (10 produse).
          */}
          {limita && stareaLimitei(total, limita) === "departe" && (
            <>. {limita.testare ? "Testarea gratuită include" : limita.plan ? `Planul ${limita.plan} include` : "Fără abonament, magazinul poate avea"} {pluralRo(limita.limita, "produs", "produse")}.</>
          )}
        </p>
      </div>
      {children}
    </div>
  );
}

/** Butonul verde al paginii. Unul singur pe ecran: restul sunt albe, cu contur. */
const BUTON_VERDE = `inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 ${INEL}`;

/**
 * Dreapta antetului: importul, exportul si produsul nou. Pe telefon umplu latimea: importul si
 * exportul impart un rand, iar „Adaugă produs" il ia pe al doilea intreg.
 */
export function ActiuniAntetProduse({ poateImporta, poateEdita, laLimita, areProduse, exporta, exportInLucru }: {
  poateImporta: boolean;
  poateEdita: boolean;
  /** Planul nu mai primeste produse: butonul de adaugare ramane la vedere, stins, cu motivul. */
  laLimita: boolean;
  /** Magazinul are macar un produs: fara niciunul, exportul n-ar avea ce scrie. */
  areProduse: boolean;
  exporta: () => void;
  exportInLucru: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      {poateImporta && (
        <Link href="/dashboard/products/import" className={BUTON_ANTET}>
          <Upload className="h-4 w-4" /> Importă
        </Link>
      )}
      <button
        type="button"
        onClick={exporta}
        disabled={exportInLucru || !areProduse}
        title={areProduse ? "Descarcă .csv cu toate produsele magazinului" : "Magazinul nu are încă produse de exportat"}
        /* Singur pe rand (fara import), ia toata latimea: un buton ingust cu jumatate de rand gol langa el arata uitat acolo. */
        className={cn(BUTON_ANTET, !poateImporta && "col-span-2")}
      >
        {exportInLucru ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Exportă
      </button>
      {poateEdita && (laLimita ? (
        <button type="button" disabled title="Ai atins limita de produse a planului" className={cn(BUTON_VERDE, "col-span-2")}>
          <Plus className="h-4 w-4" /> Adaugă produs
        </button>
      ) : (
        <Link href="/dashboard/products/new" className={cn(BUTON_VERDE, "col-span-2")}>
          <Plus className="h-4 w-4" /> Adaugă produs
        </Link>
      ))}
    </div>
  );
}

/**
 * Nota despre limita planului: apare doar aproape de limita (de la 90%) si la limita. Cutie alba
 * cu contur; culoarea o poarta doar pictograma.
 */
export function NotaLimita({ total, limita, className }: { total: number; limita: LimitaPlan | null; className?: string }) {
  const stare = stareaLimitei(total, limita);
  if (!limita || stare === "departe") return null;
  const atinsa = stare === "atinsa";
  const cate = pluralRo(limita.limita, "produs", "produse");
  return (
    <div role="status" className={cn(NOTA, "items-center text-[13px]", className)}>
      <AlertTriangle className={cn("h-4 w-4 flex-shrink-0", atinsa ? "text-destructive" : "text-warning")} aria-hidden="true" />
      <p className="min-w-0 flex-1">
        {atinsa
          ? (limita.testare
            ? `Ai atins limita de ${cate} a testării gratuite. Ca să adaugi altele, alege un plan cu mai multe produse.`
            : limita.plan
            ? `Ai atins limita de ${cate} a planului ${limita.plan}. Ca să adaugi altele, treci la un plan mai mare.`
            : `Ai atins limita de ${cate} a unui magazin fără abonament. Ca să adaugi altele, alege un plan.`)
          : (limita.testare
            ? `Ai ${total.toLocaleString("ro-RO")} din cele ${cate} incluse în testarea gratuită.`
            : limita.plan
            ? `Ai ${total.toLocaleString("ro-RO")} din cele ${cate} incluse în planul ${limita.plan}.`
            : `Ai ${total.toLocaleString("ro-RO")} din cele ${cate} pe care le poate avea un magazin fără abonament.`)}
      </p>
      <Link href="/dashboard/settings#abonament" className={cn("flex-shrink-0 whitespace-nowrap rounded-sm font-medium text-foreground underline underline-offset-2", INEL, ATINGERE)}>
        Vezi planurile
      </Link>
    </div>
  );
}

/* ── Lista goala ──────────────────────────────────────────────────────────── */

/** Lista goala spune DE CE e goala: n-ai niciun produs, sau filtrul ales n-are niciunul. */
export function ListaGoala({ filtre, total, laGolire }: { filtre: FiltreProduse; total: number; laGolire: () => void }) {
  if (total === 0) {
    return <StareGoala titlu="Niciun produs încă" lamurire="Produsele adăugate sau importate apar aici." />;
  }
  /* Doar fila, fara alt filtru: magazinul chiar n-are produse in starea aceea. */
  const doarFila = filtre.stare !== "all" && !areFiltreProduse({ ...filtre, stare: "all" });
  return (
    <StareGoala
      titlu={filtre.q ? `Nimic nu se potrivește cu „${filtre.q}”` : "Niciun produs în filtrul ales"}
      lamurire={doarFila
        ? `Magazinul nu are acum niciun produs ${filtre.stare === "active" ? "activ" : "inactiv"}.`
        : "Încearcă alt cuvânt sau scoate din filtre."}
      laStergere={areFiltreProduse(filtre) ? laGolire : undefined}
    />
  );
}
