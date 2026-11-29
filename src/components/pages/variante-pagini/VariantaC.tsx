"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { FileText, Monitor, Pencil, Smartphone, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { RamaPreview } from "@/components/store-editor/RamaPreview";
import { cn } from "@/lib/utils/cn";
import type { CheiePagina } from "@/lib/editor-magazin/pagini";
import {
  ActiuniPagina, AlegeAcasa, ButonDesign, CARD, CapPagini, FereastraStergere, INEL, NicioPagina, Pictograma, SemnAcasa, StarePagina,
  StareSistem, VeziPagina, fileleCelorlalteEcrane, type Fila,
} from "./piese";
import { FilaMeniu } from "./VariantaA";
import type { Pagini, PaginaProprie } from "./usePagini";

/*
  PROTOTIP (26.11.2026), NECOMIS. Varianta C, „Previzualizare”.

  Lista paginilor in stanga si PAGINA ADEVARATA in dreapta: alegi o pagina si o vezi cum o vad clientii, pe
  telefon sau pe calculator, cu actiunile ei deasupra. E acelasi cadru de previzualizare ca in „Editează
  magazinul” (`RamaPreview`): pagina se deseneaza la latimea unui dispozitiv adevarat si se micsoreaza.
  Pe telefon nu e loc de doua coloane: pagina aleasa urca intr-o foaie, cu previzualizarea ei.
*/

type Aleasa = { fel: "proprie"; id: string } | { fel: "sistem"; cheie: CheiePagina };

export function VariantaC({ h }: { h: Pagini }) {
  const [fila, setFila] = useState<"pagini" | "meniu">("pagini");
  const [alegere, setAlegere] = useState<Aleasa | null>(null);
  const [dispozitiv, setDispozitiv] = useState<"mobil" | "desktop">("desktop");
  const [foaie, setFoaie] = useState(false);
  const [deSters, setDeSters] = useState<PaginaProprie | null>(null);
  const file: Fila[] = [
    { id: "pagini", eticheta: "Pagini", numar: h.pagini.length },
    { id: "meniu", eticheta: "Meniu", numar: h.meniu.length },
    ...fileleCelorlalteEcrane(h),
  ];

  /* Alegerea de pe ecran: cea facuta de om, daca pagina ei mai exista (poate tocmai a fost stearsa); altfel
     prima pagina proprie, iar fara pagini proprii, „Acasă”. */
  const proprie = alegere?.fel === "proprie" ? h.pagini.find((p) => p.id === alegere.id) ?? null : null;
  const sistem = alegere?.fel === "sistem" ? h.sistem.find((s) => s.cheie === alegere.cheie) ?? null : null;
  const paginaAleasa = proprie ?? (sistem ? null : h.pagini[0] ?? null);
  const sistemAleasa = sistem ?? (paginaAleasa ? null : h.sistem[0]);

  const alege = (a: Aleasa) => {
    setAlegere(a);
    /* Sub 1280 de puncte previzualizarea nu sta langa lista: urca intr-o foaie. */
    if (!window.matchMedia("(min-width: 1280px)").matches) setFoaie(true);
  };

  const titlu = paginaAleasa?.title ?? sistemAleasa?.titlu ?? "";
  const cale = paginaAleasa ? h.caleaPaginii(paginaAleasa) : sistemAleasa?.cale ?? null;
  const adresa = paginaAleasa ? h.adresaPaginii(paginaAleasa) : sistemAleasa?.adresa ?? null;

  const actiuni = () => (paginaAleasa ? (
    <>
      <label className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
        <Switch size="sm" checked={h.eInMeniu(paginaAleasa.slug)} onCheckedChange={() => h.comutaInMeniu(paginaAleasa)} />
        În meniu
      </label>
      <span className="ml-auto flex items-center gap-1">
        <Link href={h.editorulPaginii(paginaAleasa)} className={cn(buttonVariants())}>
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Editează
        </Link>
        <VeziPagina href={h.adresaPaginii(paginaAleasa)} eticheta={`Vezi pagina ${paginaAleasa.title}`} />
        <ActiuniPagina h={h} pagina={paginaAleasa} laStergere={(p) => { setFoaie(false); setDeSters(p); }} />
      </span>
    </>
  ) : sistemAleasa ? (
    <span className="ml-auto flex items-center gap-1">
      <ButonDesign pagina={sistemAleasa} />
      {sistemAleasa.adresa && <VeziPagina href={sistemAleasa.adresa} eticheta={`Vezi pagina ${sistemAleasa.titlu}`} />}
    </span>
  ) : null);

  const capPrevizualizare = (
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="truncate text-[15px] font-semibold text-foreground">{titlu}</span>
        {paginaAleasa && <StarePagina pagina={paginaAleasa} />}
        {paginaAleasa && h.ePaginaAcasa(paginaAleasa) && <SemnAcasa />}
        {sistemAleasa && <StareSistem pagina={sistemAleasa} />}
      </div>
      <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{adresa ? h.faraProtocol(adresa) : sistemAleasa?.explicatie}</p>
    </div>
  );

  const cadru = (dispozitivCerut: "mobil" | "desktop"): ReactNode => (cale ? (
    <RamaPreview key={cale} src={`${cale}?preview=1`} dispozitiv={dispozitivCerut} titlu={`Previzualizarea paginii ${titlu}`} />
  ) : (
    /* Cosul in sertar, comanda in fereastra, produsele pe prima pagina: nu exista o pagina de aratat. */
    <div className="grid h-full place-items-center px-6 text-center">
      <div className="max-w-sm">
        {sistemAleasa && <Pictograma icon={sistemAleasa.icon} className="mx-auto" />}
        <p className="mt-3 text-sm font-medium text-foreground">„{titlu}” nu are pagina ei acum</p>
        <p className="mt-1 text-[13px] text-muted-foreground">{sistemAleasa?.explicatie}</p>
        {sistemAleasa?.nota && <p className="mt-1 text-[13px] text-muted-foreground">{sistemAleasa.nota}</p>}
      </div>
    </div>
  ));

  return (
    <div className="pb-10">
      <CapPagini h={h} file={file} fila={fila} laFila={(id) => setFila(id === "meniu" ? "meniu" : "pagini")} lat="max-w-[92rem]" />

      <div className="mx-auto w-full max-w-[92rem] px-4 pt-6 sm:px-6 lg:px-8">
        {fila === "meniu" ? <FilaMeniu h={h} /> : (
          <div className="xl:grid xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] xl:items-start xl:gap-6">
            {/* ── Lista ── */}
            <div className={CARD}>
              <p className="px-4 pt-3.5 pb-1.5 text-xs font-semibold text-muted-foreground">Paginile tale</p>
              {h.pagini.length === 0 ? <NicioPagina h={h} /> : (
                <ul>
                  {h.pagini.map((p) => (
                    <li key={p.id}>
                      <RandLista
                        aleasa={paginaAleasa?.id === p.id}
                        laApasare={() => alege({ fel: "proprie", id: p.id })}
                        icon={<Pictograma icon={FileText} mic />}
                        titlu={p.title}
                        semne={<>{!p.is_published && <StarePagina pagina={p} />}{h.ePaginaAcasa(p) && <SemnAcasa />}</>}
                        subtitlu={h.faraProtocol(h.adresaPaginii(p))}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 border-t border-border px-4 pt-3.5 pb-1.5 text-xs font-semibold text-muted-foreground">Paginile magazinului</p>
              <ul className="pb-1.5">
                {h.sistem.map((s) => (
                  <li key={s.cheie}>
                    <RandLista
                      aleasa={sistemAleasa?.cheie === s.cheie}
                      laApasare={() => alege({ fel: "sistem", cheie: s.cheie })}
                      icon={<Pictograma icon={s.icon} mic />}
                      titlu={s.titlu}
                      semne={!s.activa ? <StareSistem pagina={s} /> : null}
                      subtitlu={s.adresa ? h.faraProtocol(s.adresa) : s.explicatie}
                    />
                  </li>
                ))}
              </ul>
            </div>

            {/* ── Previzualizarea, pe ecran lat ── */}
            <div className={cn(CARD, "sticky top-[4.5rem] hidden h-[calc(100dvh-5.5rem)] min-h-[32rem] flex-col xl:flex")}>
              <div className="shrink-0 border-b border-border px-4 py-3">
                <div className="flex items-start gap-3">
                  {capPrevizualizare}
                  {cale && (
                    <div role="group" aria-label="Lățimea previzualizării" className="flex shrink-0 rounded-lg bg-foreground/[0.06] p-0.5">
                      {([["desktop", Monitor, "Calculator"], ["mobil", Smartphone, "Telefon"]] as const).map(([id, Icon, nume]) => (
                        <button key={id} type="button" onClick={() => setDispozitiv(id)} aria-pressed={dispozitiv === id} aria-label={nume} title={nume}
                          className={cn("grid h-8 w-9 place-items-center rounded-md transition-colors", dispozitiv === id ? "bg-card text-foreground shadow-[0_1px_2px_rgb(15_23_42/0.10)] ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground", INEL)}>
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">{actiuni()}</div>
                {sistemAleasa?.cheie === "acasa" && <AlegeAcasa h={h} className="mt-2.5" />}
              </div>
              <div className="min-h-0 flex-1 bg-muted/40">{cadru(dispozitiv)}</div>
            </div>
          </div>
        )}
      </div>

      {/* ── Previzualizarea, pe telefon si tableta: urca de jos ── */}
      <Sheet open={foaie} onOpenChange={setFoaie}>
        <SheetContent side="bottom" showCloseButton={false} /* Inaltimea se scrie cu acelasi prefix ca in componenta foii (`data-[side=bottom]:h-auto`), altfel pierde in fata ei. */
          className="mx-auto max-w-2xl gap-0 rounded-t-[28px] border-x border-border p-0 data-[side=bottom]:h-[92dvh] xl:hidden">
          <span aria-hidden="true" className="mx-auto mt-2.5 mb-2 h-1 w-9 shrink-0 rounded-full bg-foreground/15" />
          <div className="shrink-0 border-b border-border px-4 pb-3">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <SheetTitle className="sr-only">{titlu}</SheetTitle>
                <SheetDescription className="sr-only">Previzualizarea paginii și acțiunile ei.</SheetDescription>
                {capPrevizualizare}
              </div>
              <SheetClose render={<button type="button" aria-label="Închide" className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-colors active:bg-foreground/10", INEL)} />}>
                <X className="h-[18px] w-[18px]" aria-hidden="true" />
              </SheetClose>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">{actiuni()}</div>
            {sistemAleasa?.cheie === "acasa" && <AlegeAcasa h={h} className="mt-3" />}
          </div>
          <div className="min-h-0 flex-1 bg-muted/40">{foaie && cadru("mobil")}</div>
        </SheetContent>
      </Sheet>

      <FereastraStergere h={h} pagina={deSters} laInchidere={() => setDeSters(null)} />
    </div>
  );
}

function RandLista({ aleasa, laApasare, icon, titlu, semne, subtitlu }: {
  aleasa: boolean;
  laApasare: () => void;
  icon: ReactNode;
  titlu: string;
  semne?: ReactNode;
  subtitlu: string;
}) {
  return (
    <button
      type="button"
      onClick={laApasare}
      aria-current={aleasa ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        /* Alegerea se vede numai unde previzualizarea sta langa lista; pe telefon randul doar se apasa. */
        aleasa ? "xl:bg-accent" : "hover:bg-muted/60",
        "active:bg-muted", INEL, "focus-visible:ring-inset focus-visible:ring-offset-0",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("truncate text-[15px] leading-5 font-medium text-foreground", aleasa && "xl:text-[var(--primary-text)]")}>{titlu}</span>
          {semne}
        </span>
        <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted-foreground">{subtitlu}</span>
      </span>
    </button>
  );
}

