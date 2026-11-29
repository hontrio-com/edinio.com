"use client";

import { useId, type ReactNode } from "react";
import Link from "next/link";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown, ArrowUp, Copy, ExternalLink, FileText, GripVertical, Home, Link2, MoreHorizontal, Pencil, Plus, Store, Tag,
  Trash2, X, type LucideIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { cn } from "@/lib/utils/cn";
import type { MenuItem } from "@/lib/pages/menu";
import type { Pagini, PaginaProprie, PaginaSistem } from "./usePagini";

/* PROTOTIP (26.11.2026), NECOMIS: piesele comune ale variantelor de design ale sectiunii „Pagini”. */

export const INEL = "outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background";
export const CARD = "overflow-hidden rounded-2xl bg-card ring-1 ring-foreground/10";

/* ── Capul sectiunii: titlul, actiunea principala si filele ─────────────────────────────────────────────── */

export interface Fila {
  id: string;
  eticheta: string;
  /** Cate sunt (pagini, formulare). */
  numar?: number;
  /** Cate cer atentie (mesaje necitite). Zero nu se arata. */
  semn?: number;
  /** Fila e alt ecran al sectiunii: se merge acolo. Fara `href`, fila se schimba pe loc. */
  href?: string;
}

export function CapPagini({ h, file, fila, laFila, lat = "max-w-6xl" }: {
  h: Pagini;
  file: Fila[];
  fila: string;
  laFila?: (id: string) => void;
  lat?: string;
}) {
  return (
    <div className={cn("mx-auto w-full px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8", lat)}>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Pagini</h1>
          <p className="mt-1 text-sm text-muted-foreground">Paginile magazinului tău și meniul din antetul lui.</p>
        </div>
        {/* Pe telefon butonul ia toata latimea: unul ingust ar lasa jumatate de rand gol langa el. */}
        <Button type="button" size="lg" onClick={() => h.setNouDeschis(true)} className="w-full sm:w-auto">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Pagină nouă
        </Button>
      </header>

      <nav aria-label="Secțiunea Pagini" className="mt-5 flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {file.map((f) => {
          const aleasa = f.id === fila;
          const continut = (
            <>
              {f.eticheta}
              {typeof f.numar === "number" && <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{f.numar}</span>}
              {!!f.semn && (
                <span className="ml-1.5 inline-grid h-[18px] min-w-[18px] place-items-center rounded-full bg-foreground px-1 text-[11px] leading-none font-semibold text-background tabular-nums">
                  {f.semn}
                  <span className="sr-only"> necitite</span>
                </span>
              )}
            </>
          );
          const clase = cn(
            /* `relative`: textul ascuns al semnului (pentru cititoarele de ecran) e pozitionat absolut; fara un stramos
               pozitionat in interiorul randului care se deruleaza, iesea din el si latea pagina pe telefoanele inguste. */
            "relative -mb-px inline-flex shrink-0 items-center border-b-2 py-3 text-sm font-medium whitespace-nowrap transition-colors",
            aleasa ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            INEL, "focus-visible:ring-offset-0",
          );
          return f.href
            ? <Link key={f.id} href={f.href} className={clase}>{continut}</Link>
            : <button key={f.id} type="button" onClick={() => laFila?.(f.id)} aria-current={aleasa ? "page" : undefined} className={clase}>{continut}</button>;
        })}
      </nav>
    </div>
  );
}

/** Filele care duc la celelalte doua ecrane ale sectiunii. */
export function fileleCelorlalteEcrane(h: Pagini): Fila[] {
  return [
    { id: "formulare", eticheta: "Formulare", numar: h.numarFormulare, href: "/dashboard/pages/forms" },
    { id: "mesaje", eticheta: "Mesaje", semn: h.mesajeNecitite, href: "/dashboard/pages/messages" },
  ];
}

/* ── Starea unei pagini ─────────────────────────────────────────────────────────────────────────────────── */

export function StarePagina({ pagina, className }: { pagina: PaginaProprie; className?: string }) {
  return pagina.is_published
    ? <EtichetaStare ton="bun" marime="mic" className={className}>Publicată</EtichetaStare>
    : <EtichetaStare ton="asteptare" marime="mic" className={className} title="Clienții nu o văd până nu o publici din editor">Ciornă</EtichetaStare>;
}

export function StareSistem({ pagina, className }: { pagina: PaginaSistem; className?: string }) {
  return <EtichetaStare ton={pagina.activa ? "bun" : "neutru"} marime="mic" className={className}>{pagina.stare}</EtichetaStare>;
}

/** Semnul paginii care se deschide la adresa magazinului. */
export function SemnAcasa({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-foreground/80 ring-1 ring-foreground/8", className)}>
      <Home className="h-3 w-3" aria-hidden="true" />
      Pagina principală
    </span>
  );
}

/** Locasul pictogramei: neutru, fara culoarea brandului. */
export function Pictograma({ icon: Icon, mic = false, className }: { icon: LucideIcon; mic?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid shrink-0 place-items-center bg-muted text-foreground", mic ? "h-8 w-8 rounded-lg" : "h-10 w-10 rounded-xl", className)}>
      <Icon className={mic ? "h-4 w-4" : "h-5 w-5"} strokeWidth={1.75} />
    </span>
  );
}

/* ── Actiunile unei pagini ──────────────────────────────────────────────────────────────────────────────── */

/**
 * Meniul „⋯” al unei pagini. Ce nu incape la vedere pe rand sta aici; pe telefon, tot.
 * `cuEditare`: pune si „Editează” in meniu (acolo unde randul nu are buton de editare la vedere).
 */
export function ActiuniPagina({ h, pagina, laStergere, cuEditare = false, cuMeniu = false, className }: {
  h: Pagini;
  pagina: PaginaProprie;
  laStergere: (p: PaginaProprie) => void;
  cuEditare?: boolean;
  /** Pune si „Arată în meniu / Scoate din meniu”. */
  cuMeniu?: boolean;
  className?: string;
}) {
  const inMeniu = h.eInMeniu(pagina.slug);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Acțiuni pentru pagina ${pagina.title}`}
        className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[popup-open]:bg-muted data-[popup-open]:text-foreground", INEL, className)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-52 p-1.5">
        {cuEditare && (
          <DropdownMenuItem className="gap-2.5 rounded-md px-2 py-2" render={<Link href={h.editorulPaginii(pagina)} />}>
            <Pencil className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Editează
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="gap-2.5 rounded-md px-2 py-2" render={<a href={h.adresaPaginii(pagina)} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLink className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Vezi pagina
        </DropdownMenuItem>
        {cuMeniu && (
          <DropdownMenuItem className="gap-2.5 rounded-md px-2 py-2" disabled={h.ocupat} onClick={() => h.comutaInMeniu(pagina)}>
            <Link2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> {inMeniu ? "Scoate din meniu" : "Arată în meniu"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="gap-2.5 rounded-md px-2 py-2" disabled={h.ocupat} onClick={() => h.duplica(pagina)}>
          <Copy className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Duplică
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" className="gap-2.5 rounded-md px-2 py-2" disabled={h.ocupat} onClick={() => laStergere(pagina)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Șterge
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Intrebarea dinaintea stergerii, in fereastra panoului (nu in cea a browserului). */
export function FereastraStergere({ h, pagina, laInchidere }: { h: Pagini; pagina: PaginaProprie | null; laInchidere: () => void }) {
  return (
    <Dialog open={pagina !== null} onOpenChange={(deschis) => { if (!deschis) laInchidere(); }}>
      {/* Fara X-ul din colt: eticheta lui e in engleza, iar „Renunță” face acelasi lucru. */}
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Ștergi pagina „{pagina?.title}”?</DialogTitle>
          <DialogDescription>
            Pagina dispare din magazin{pagina && h.eInMeniu(pagina.slug) ? " și din meniu" : ""}. Acțiunea nu poate fi anulată.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
          {/* Rosu si cu ce face scris pe el: pe un buton rosu, „Da” cere sa-ti amintesti intrebarea. */}
          <Button type="button" variant="destructive" onClick={() => { if (pagina) h.sterge(pagina); laInchidere(); }}>
            Șterge pagina
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── Pagina principala ──────────────────────────────────────────────────────────────────────────────────── */

/** Ce se deschide la adresa magazinului: pagina cu sectiuni sau o pagina proprie publicata. */
export function AlegeAcasa({ h, className }: { h: Pagini; className?: string }) {
  const id = useId();
  return (
    <div className={cn("flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2.5", className)}>
      <label htmlFor={id} className="shrink-0 text-[13px] text-muted-foreground">La adresa magazinului se deschide</label>
      <select
        id={id}
        value={h.paginaAcasaId ?? ""}
        disabled={h.ocupat}
        onChange={(e) => h.alegeAcasa(e.target.value || null)}
        className={cn("h-9 w-full max-w-full rounded-lg border border-border bg-card px-2.5 text-[13px] text-foreground sm:w-auto sm:max-w-xs", INEL)}
      >
        <option value="">Pagina cu secțiuni (din Editează magazinul)</option>
        {h.candidateAcasa.map((p) => (
          <option key={p.id} value={p.id}>{p.title}{p.is_published ? "" : " (ciornă)"}</option>
        ))}
      </select>
    </div>
  );
}

/* ── Meniul magazinului ─────────────────────────────────────────────────────────────────────────────────── */

const PICTOGRAMA_INTRARII: Record<MenuItem["type"], LucideIcon> = { acasa: Home, home: Store, page: FileText, category: Tag, link: Link2 };

/** Unde duce o intrare de meniu, spus in cuvinte. */
export function undeDuce(h: Pagini, m: MenuItem): string {
  switch (m.type) {
    case "acasa": return "Prima pagină a magazinului";
    case "home": return "Produsele magazinului";
    case "category": return "O categorie de produse";
    case "link": return m.target ?? "";
    case "page": {
      const p = h.pagini.find((x) => x.slug === m.target);
      return p ? `Pagina „${p.title}”${p.is_published ? "" : " (ciornă)"}` : `/${m.target ?? ""}`;
    }
  }
}

const CAMP = "h-9 w-full min-w-0 rounded-lg border border-border bg-card px-2.5 text-base text-foreground placeholder:text-muted-foreground sm:text-sm";

/**
 * Meniul din antetul magazinului: ordinea se schimba tragand de maner (sau cu sagetile), eticheta se scrie pe loc.
 * `detalii`: ce se arata in dreapta fiecarei intrari de tip pagina (varianta B pune acolo actiunile paginii).
 */
export function EditorMeniu({ h, detalii }: { h: Pagini; detalii?: (m: MenuItem, i: number) => ReactNode }) {
  /* Fara un id stabil, dnd-kit il numara cu un contor al modulului, care pe server creste la fiecare randare. */
  const idTragere = useId();
  const senzori = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const laSfarsit = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) h.asazaInMeniu(String(e.active.id), String(e.over.id));
  };

  return (
    <div>
      {h.meniu.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">Meniul e gol: antetul magazinului nu arată nicio legătură.</p>
      ) : (
        <DndContext id={idTragere} sensors={senzori} collisionDetection={closestCenter} onDragEnd={laSfarsit}>
          <SortableContext items={h.meniu.map((m) => m.id)} strategy={verticalListSortingStrategy}>
            <ul className="divide-y divide-border">
              {h.meniu.map((m, i) => <IntrareMeniu key={m.id} h={h} m={m} i={i} detalii={detalii?.(m, i)} />)}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-3 sm:px-4">
        <Button type="button" variant="outline" size="sm" onClick={h.adaugaLegatura} disabled={h.ocupat}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Legătură
        </Button>
        {!h.areAcasaInMeniu && (
          <Button type="button" variant="outline" size="sm" onClick={h.adaugaAcasa} disabled={h.ocupat} title="O legătură către prima pagină a magazinului">
            <Home className="h-3.5 w-3.5" aria-hidden="true" /> Acasă
          </Button>
        )}
        {!h.areMagazinInMeniu && (
          <Button type="button" variant="outline" size="sm" onClick={h.adaugaMagazin} disabled={h.ocupat} title="O legătură către produsele magazinului">
            <Store className="h-3.5 w-3.5" aria-hidden="true" /> Magazin
          </Button>
        )}
        <p className="ml-auto text-xs text-muted-foreground">Paginile se adaugă din lista de pagini.</p>
      </div>
    </div>
  );
}

function IntrareMeniu({ h, m, i, detalii }: { h: Pagini; m: MenuItem; i: number; detalii?: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: m.id });
  const Icon = PICTOGRAMA_INTRARII[m.type] ?? Link2;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("flex items-start gap-2 bg-card px-2 py-2.5 sm:gap-3 sm:px-3", isDragging && "relative z-10 shadow-[0_8px_24px_-8px_rgb(15_23_42/0.25)] ring-1 ring-foreground/10")}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Mută „${m.label}” în meniu`}
        /* `touch-none`: pe telefon, tragerea de maner muta intrarea, nu deruleaza pagina. */
        className={cn("mt-0.5 grid h-8 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground/70 hover:text-foreground active:cursor-grabbing", INEL)}
      >
        <GripVertical className="h-4 w-4" aria-hidden="true" />
      </button>
      {/* Sub 360 de puncte pictograma lasa locul etichetei: altfel campul ei ar ramane de un cuvant. */}
      <Pictograma icon={Icon} mic className="mt-0.5 hidden min-[360px]:grid" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            value={m.label}
            onChange={(e) => h.scrieInIntrare(i, { label: e.target.value })}
            onBlur={h.salveazaMeniul}
            aria-label="Eticheta din meniu"
            placeholder="Eticheta"
            className={cn(CAMP, "font-medium sm:max-w-[16rem]", INEL)}
          />
          {m.type === "link" && (
            <input
              value={m.target ?? ""}
              onChange={(e) => h.scrieInIntrare(i, { target: e.target.value })}
              onBlur={h.salveazaMeniul}
              aria-label="Adresa legăturii"
              placeholder="https://..."
              inputMode="url"
              className={cn(CAMP, INEL)}
            />
          )}
        </div>
        {m.type !== "link" && <p className="mt-1 truncate text-xs text-muted-foreground">{undeDuce(h, m)}</p>}
      </div>
      {detalii}
      <div className="flex shrink-0 items-center">
        <button type="button" onClick={() => h.mutaInMeniu(i, -1)} disabled={i === 0 || h.ocupat} aria-label={`Urcă „${m.label}”`}
          className={cn("hidden h-8 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30 sm:grid", INEL)}>
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => h.mutaInMeniu(i, 1)} disabled={i === h.meniu.length - 1 || h.ocupat} aria-label={`Coboară „${m.label}”`}
          className={cn("hidden h-8 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30 sm:grid", INEL)}>
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => h.scoateDinMeniu(i)} disabled={h.ocupat} aria-label={`Scoate „${m.label}” din meniu`} title="Scoate din meniu"
          className={cn("grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40", INEL)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

/** Ordinea meniului, pe un rand, cum o vede clientul in antet. */
export function OrdineaDinAntet({ h, className }: { h: Pagini; className?: string }) {
  if (h.meniu.length === 0) return null;
  return (
    <p className={cn("text-[13px] leading-5 text-muted-foreground", className)}>
      <span className="text-foreground">În antet:</span>{" "}
      {h.meniu.map((m, i) => (
        <span key={m.id}>
          {i > 0 && <span aria-hidden="true" className="mx-1.5 text-muted-foreground/50">·</span>}
          {m.label || "(fără etichetă)"}
        </span>
      ))}
    </p>
  );
}

/* ── Bucati mici, comune ────────────────────────────────────────────────────────────────────────────────── */

/** Legatura catre editorul paginii, ca buton cu contur. */
export function ButonEditeaza({ h, pagina, className }: { h: Pagini; pagina: PaginaProprie; className?: string }) {
  return (
    <Link href={h.editorulPaginii(pagina)} className={cn(buttonVariants({ variant: "outline" }), className)}>
      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Editează
    </Link>
  );
}

/** Legatura catre locul unde se alege designul (sau tipul) unei pagini de sistem. */
export function ButonDesign({ pagina, className }: { pagina: PaginaSistem; className?: string }) {
  return (
    <Link href={pagina.actiune.href} className={cn(buttonVariants({ variant: "outline" }), className)}>
      {pagina.actiune.eticheta}
    </Link>
  );
}

export function VeziPagina({ href, eticheta, className }: { href: string; eticheta: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={eticheta} title={eticheta}
      className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", INEL, className)}>
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
    </a>
  );
}

/** Lista goala de pagini proprii. */
export function NicioPagina({ h }: { h: Pagini }) {
  return (
    <div className="px-6 py-12 text-center">
      <Pictograma icon={FileText} className="mx-auto" />
      <p className="mt-3 text-sm font-medium text-foreground">Nicio pagină încă</p>
      <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">Fă o pagină de contact, una despre magazin sau una cu întrebări frecvente, din blocuri gata făcute.</p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => h.setNouDeschis(true)}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Pagină nouă
      </Button>
    </div>
  );
}

/** Capul unei grupe: titlu, lamurire si, in dreapta, ce mai are de pus varianta. */
export function CapGrupa({ titlu, lamurire, children, className }: { titlu: string; lamurire?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-1", className)}>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-foreground">{titlu}</h2>
        {lamurire && <p className="mt-0.5 text-[13px] text-muted-foreground">{lamurire}</p>}
      </div>
      {children}
    </div>
  );
}
