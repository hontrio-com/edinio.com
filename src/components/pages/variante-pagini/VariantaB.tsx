"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import type { MenuItem } from "@/lib/pages/menu";
import {
  ActiuniPagina, AlegeAcasa, ButonDesign, ButonEditeaza, CARD, CapGrupa, CapPagini, EditorMeniu, FereastraStergere, INEL, NicioPagina,
  Pictograma, SemnAcasa, StarePagina, StareSistem, VeziPagina, fileleCelorlalteEcrane, type Fila,
} from "./piese";
import type { Pagini, PaginaProprie } from "./usePagini";

/*
  PROTOTIP (26.11.2026), NECOMIS. Varianta B, „Structură”.

  Paginile sunt asezate dupa LOCUL lor in magazin, nu dupa felul lor: intai ce e in meniul din antet, in ordinea
  de acolo (se trage de maner ca sa o schimbi), apoi paginile care nu sunt in meniu, apoi paginile pe care le are
  orice magazin. Pagina de azi spune acelasi lucru de doua ori (lista cu bifa „În meniu” si, mai jos, editorul
  meniului); aici e spus o singura data: o pagina ori e in meniu, ori nu.
*/
export function VariantaB({ h }: { h: Pagini }) {
  const [deSters, setDeSters] = useState<PaginaProprie | null>(null);
  const file: Fila[] = [{ id: "pagini", eticheta: "Pagini", numar: h.pagini.length }, ...fileleCelorlalteEcrane(h)];
  const afara = h.pagini.filter((p) => !h.eInMeniu(p.slug));
  const paginaIntrarii = (m: MenuItem) => (m.type === "page" ? h.pagini.find((p) => p.slug === m.target) ?? null : null);

  return (
    <div className="pb-10">
      <CapPagini h={h} file={file} fila="pagini" lat="max-w-5xl" />

      <div className="mx-auto w-full max-w-5xl px-4 pt-6 sm:px-6 lg:px-8">
        <CapGrupa titlu="În meniul magazinului" lamurire="Așa apar în antet, de la stânga la dreapta. Trage de mâner ca să schimbi ordinea." />
        <div className={cn(CARD, "mt-3")}>
          <EditorMeniu
            h={h}
            detalii={(m) => {
              const p = paginaIntrarii(m);
              if (!p) return null;
              /* Actiunile paginii, chiar pe intrarea ei din meniu. Pe telefon raman in „⋯”, ca eticheta sa aiba loc. */
              return (
                <div className="flex shrink-0 items-center gap-1.5">
                  <StarePagina pagina={p} className="hidden md:inline-flex" />
                  <ButonEditeaza h={h} pagina={p} className="hidden md:inline-flex" />
                  <ActiuniPagina h={h} pagina={p} laStergere={setDeSters} cuEditare />
                </div>
              );
            }}
          />
        </div>

        <CapGrupa className="mt-9" titlu="În afara meniului" lamurire="Pagini la care se ajunge doar cu adresa lor sau dintr-o legătură pusă de tine." />
        <div className={cn(CARD, "mt-3")}>
          {h.pagini.length === 0 ? (
            <NicioPagina h={h} />
          ) : afara.length === 0 ? (
            <p className="px-4 py-7 text-center text-[13px] text-muted-foreground">Toate paginile tale sunt în meniu.</p>
          ) : (
            <ul className="divide-y divide-border">
              {afara.map((p) => (
                <li key={p.id} className="flex items-start gap-3 py-3 pr-2 pl-3 sm:items-center sm:pr-3">
                  <Pictograma icon={FileText} mic className="mt-0.5 sm:mt-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <Link href={h.editorulPaginii(p)} className={cn("truncate rounded-sm text-[15px] font-medium text-foreground hover:underline", INEL)}>{p.title}</Link>
                      <StarePagina pagina={p} />
                      {h.ePaginaAcasa(p) && <SemnAcasa />}
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{h.faraProtocol(h.adresaPaginii(p))}</p>
                    {/* Pe telefon butonul sta sub text, pe toata latimea: langa titlu l-ar fi strans. */}
                    <Button type="button" variant="outline" disabled={h.ocupat} onClick={() => h.comutaInMeniu(p)} className="mt-2.5 w-full sm:hidden">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Adaugă în meniu
                    </Button>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button type="button" variant="outline" disabled={h.ocupat} onClick={() => h.comutaInMeniu(p)} className="hidden sm:inline-flex">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Adaugă în meniu
                    </Button>
                    <ButonEditeaza h={h} pagina={p} className="hidden md:inline-flex" />
                    <ActiuniPagina h={h} pagina={p} laStergere={setDeSters} cuEditare />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <CapGrupa className="mt-9" titlu="Paginile magazinului" lamurire="Prima pagină, catalogul, coșul și comanda. Există la orice magazin; aici le alegi designul." />
        <div className={cn(CARD, "mt-3")}>
          <ul className="divide-y divide-border">
            {h.sistem.map((s) => (
              <li key={s.cheie} className="flex flex-col gap-3 px-3 py-3.5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Pictograma icon={s.icon} mic className="mt-0.5" />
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
                  <ButonDesign pagina={s} className="flex-1 sm:flex-none" />
                  {s.adresa && <VeziPagina href={s.adresa} eticheta={`Vezi pagina ${s.titlu}`} />}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <FereastraStergere h={h} pagina={deSters} laInchidere={() => setDeSters(null)} />
    </div>
  );
}
