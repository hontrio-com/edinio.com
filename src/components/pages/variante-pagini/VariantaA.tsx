"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils/cn";
import {
  ActiuniPagina, AlegeAcasa, ButonDesign, ButonEditeaza, CARD, CapGrupa, CapPagini, EditorMeniu, FereastraStergere, INEL, NicioPagina,
  OrdineaDinAntet, Pictograma, SemnAcasa, StarePagina, StareSistem, VeziPagina, fileleCelorlalteEcrane, type Fila,
} from "./piese";
import type { Pagini, PaginaProprie } from "./usePagini";

/*
  PROTOTIP (26.11.2026), NECOMIS. Varianta A, „Tabel”.

  Paginile ca intr-un registru: un tabel curat (pagina, starea, daca e in meniu, cand a fost schimbata), cu
  actiunile la capatul randului. Meniul are fila lui, ca tabelul sa ramana scurt. Pe telefon, tabelul devine
  o lista de fise, cu actiunile in „⋯”.
*/
export function VariantaA({ h }: { h: Pagini }) {
  const [fila, setFila] = useState<"pagini" | "meniu">("pagini");
  const [deSters, setDeSters] = useState<PaginaProprie | null>(null);
  const file: Fila[] = [
    { id: "pagini", eticheta: "Pagini", numar: h.pagini.length },
    { id: "meniu", eticheta: "Meniu", numar: h.meniu.length },
    ...fileleCelorlalteEcrane(h),
  ];

  return (
    <div className="pb-10">
      <CapPagini h={h} file={file} fila={fila} laFila={(id) => setFila(id === "meniu" ? "meniu" : "pagini")} />

      <div className="mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6 lg:px-8">
        {fila === "pagini" ? (
          <>
            <TabelPagini h={h} laStergere={setDeSters} />
            <CapGrupa className="mt-9" titlu="Paginile magazinului" lamurire="Prima pagină, catalogul, coșul și comanda. Există la orice magazin; aici le alegi designul." />
            <TabelSistem h={h} />
          </>
        ) : (
          <FilaMeniu h={h} />
        )}
      </div>

      <FereastraStergere h={h} pagina={deSters} laInchidere={() => setDeSters(null)} />
    </div>
  );
}

function adresaScurta(h: Pagini, p: PaginaProprie) {
  return h.faraProtocol(h.adresaPaginii(p));
}

function TabelPagini({ h, laStergere }: { h: Pagini; laStergere: (p: PaginaProprie) => void }) {
  if (h.pagini.length === 0) return <div className={CARD}><NicioPagina h={h} /></div>;
  return (
    <div className={CARD}>
      {/* Ecran lat: tabel cu coloane hotarate, ca textele lungi sa se taie in loc sa impinga tabelul din cadru. */}
      <table className="hidden w-full table-fixed border-collapse md:table">
        <thead>
          <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
            <th className="py-2.5 pr-3 pl-4 font-medium">Pagină</th>
            <th className="w-[116px] py-2.5 pr-3 font-medium">Stare</th>
            <th className="w-[96px] py-2.5 pr-3 font-medium">În meniu</th>
            <th className="w-[128px] py-2.5 pr-3 font-medium">Modificată</th>
            <th className="w-[212px] py-2.5 pr-3"><span className="sr-only">Acțiuni</span></th>
          </tr>
        </thead>
        <tbody>
          {h.pagini.map((p) => (
            <tr key={p.id} className="border-b border-border/70 transition-colors last:border-0 hover:bg-muted/40">
              <td className="overflow-hidden py-3 pr-3 pl-4">
                <div className="flex min-w-0 items-center gap-2">
                  <Link href={h.editorulPaginii(p)} className={cn("truncate rounded-sm text-[15px] font-medium text-foreground hover:underline", INEL)}>{p.title}</Link>
                  {h.ePaginaAcasa(p) && <SemnAcasa className="shrink-0" />}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {h.ePaginaAcasa(p) && !p.is_published ? "Cât timp e ciornă, la adresa magazinului se vede pagina cu secțiuni." : adresaScurta(h, p)}
                </div>
              </td>
              <td className="py-3 pr-3"><StarePagina pagina={p} /></td>
              <td className="py-3 pr-3">
                <Switch size="sm" checked={h.eInMeniu(p.slug)} onCheckedChange={() => h.comutaInMeniu(p)} aria-label={`Arată „${p.title}” în meniu`} />
              </td>
              <td className="truncate py-3 pr-3 text-[13px] text-muted-foreground">{p.modificata}</td>
              <td className="py-2 pr-3">
                <div className="flex items-center justify-end gap-1">
                  <ButonEditeaza h={h} pagina={p} />
                  <VeziPagina href={h.adresaPaginii(p)} eticheta={`Vezi pagina ${p.title}`} />
                  <ActiuniPagina h={h} pagina={p} laStergere={laStergere} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Telefon: fise, cu tot ce avea randul. */}
      <ul className="divide-y divide-border md:hidden">
        {h.pagini.map((p) => (
          <li key={p.id} className="flex items-start gap-2 py-3.5 pr-2 pl-4">
            <div className="min-w-0 flex-1">
              <Link href={h.editorulPaginii(p)} className={cn("block truncate rounded-sm text-[15px] font-semibold text-foreground", INEL)}>{p.title}</Link>
              <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{adresaScurta(h, p)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                <StarePagina pagina={p} />
                {h.ePaginaAcasa(p) && <SemnAcasa />}
                <label className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
                  <Switch size="sm" checked={h.eInMeniu(p.slug)} onCheckedChange={() => h.comutaInMeniu(p)} />
                  În meniu
                </label>
              </div>
            </div>
            <ActiuniPagina h={h} pagina={p} laStergere={laStergere} cuEditare />
          </li>
        ))}
      </ul>
    </div>
  );
}

function TabelSistem({ h }: { h: Pagini }) {
  return (
    <div className={cn(CARD, "mt-3")}>
      <ul className="divide-y divide-border">
        {h.sistem.map((s) => (
          <li key={s.cheie} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <Pictograma icon={s.icon} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-medium text-foreground">{s.titlu}</span>
                  <StareSistem pagina={s} />
                </div>
                <p className="mt-0.5 text-[13px] text-muted-foreground sm:truncate">{s.adresa ? h.faraProtocol(s.adresa) : s.explicatie}</p>
                {s.nota && <p className="mt-0.5 text-[13px] text-muted-foreground">{s.nota}</p>}
                {s.cheie === "acasa" && <AlegeAcasa h={h} className="mt-2.5" />}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1 sm:justify-end">
              {/* Pe telefon butonul ia latimea randului; legatura spre pagina ramane langa el. */}
              <ButonDesign pagina={s} className="flex-1 sm:flex-none" />
              {s.adresa && <VeziPagina href={s.adresa} eticheta={`Vezi pagina ${s.titlu}`} />}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Fila „Meniu”: ordinea si etichetele din antet, si paginile care inca nu sunt in el. Folosita si de varianta C. */
export function FilaMeniu({ h }: { h: Pagini }) {
  const afara = h.pagini.filter((p) => !h.eInMeniu(p.slug));
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-6">
      <div className="min-w-0">
        <CapGrupa titlu="Meniul din antet" lamurire="Ordinea de aici e cea din antetul magazinului: pe un rând pe calculator, în meniul ascuns pe telefon." />
        <div className={cn(CARD, "mt-3")}>
          <EditorMeniu h={h} />
        </div>
        <OrdineaDinAntet h={h} className="mt-3 px-1" />
      </div>

      <div className="min-w-0">
        <CapGrupa titlu="Pagini care nu sunt în meniu" lamurire="Se pot deschide doar cu adresa lor." />
        <div className={cn(CARD, "mt-3")}>
          {afara.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{h.pagini.length === 0 ? "Nu ai încă nicio pagină." : "Toate paginile tale sunt în meniu."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {afara.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{p.title}</p>
                    <div className="mt-1"><StarePagina pagina={p} /></div>
                  </div>
                  <Button type="button" variant="outline" disabled={h.ocupat} onClick={() => h.comutaInMeniu(p)} aria-label={`Adaugă „${p.title}” în meniu`}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Adaugă
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
