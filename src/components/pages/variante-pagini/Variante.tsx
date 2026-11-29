"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { PagesListClient } from "@/components/pages/PagesListClient";
import { PaginaNoua } from "@/components/pages/PaginaNoua";
import { INEL } from "./piese";
import { usePagini, type DatePagini } from "./usePagini";
import { VariantaA } from "./VariantaA";
import { VariantaB } from "./VariantaB";
import { VariantaC } from "./VariantaC";

/*
  PROTOTIP (26.11.2026), NECOMIS. Variantele de design ale sectiunii „Pagini”, aratate proprietarului ca sa aleaga.

  Bara punctata de sus comuta intre pagina de azi (`PagesListClient`, neatinsa) si cele trei variante, care lucreaza
  cu aceleasi date si aceleasi actiuni de server. Varianta aleasa se tine minte in browser, ca sa ramana si dupa un
  drum la „Formulare” sau la „Mesaje”, si sta si in adresa (`?v=b`), ca sa se poata deschide direct pe telefon.
*/

const VARIANTE = [
  { id: "a", nume: "Tabel" },
  { id: "b", nume: "Structură" },
  { id: "c", nume: "Previzualizare" },
] as const;

type IdVarianta = (typeof VARIANTE)[number]["id"];
const eVarianta = (v: string | null): v is IdVarianta => VARIANTE.some((x) => x.id === v);

const CHEIE = "edinio:varianta-pagini";
const SEMNAL = "edinio:varianta-pagini";
const asculta = (anunta: () => void) => {
  window.addEventListener("storage", anunta);
  window.addEventListener(SEMNAL, anunta);
  return () => {
    window.removeEventListener("storage", anunta);
    window.removeEventListener(SEMNAL, anunta);
  };
};
const tinutaMinte = () => {
  try { return window.localStorage.getItem(CHEIE); } catch { return null; }
};

export function VariantePagini(date: DatePagini) {
  const dinAdresa = useSearchParams().get("v");
  const tinuta = useSyncExternalStore(asculta, tinutaMinte, () => null);
  /* Ce a apasat omul in sesiunea asta bate adresa, iar adresa bate ce s-a tinut minte de data trecuta. */
  const [apasata, setApasata] = useState<IdVarianta | null | undefined>(undefined);
  const cruda = apasata !== undefined ? apasata : dinAdresa ?? tinuta;
  const aleasa: IdVarianta | null = eVarianta(cruda) ? cruda : null;

  const comuta = (id: IdVarianta | null) => {
    setApasata(id);
    try {
      if (id) window.localStorage.setItem(CHEIE, id);
      else window.localStorage.removeItem(CHEIE);
    } catch { /* fara stocare, alegerea tine cat pagina */ }
    window.dispatchEvent(new Event(SEMNAL));
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("v", id);
    else p.delete("v");
    const coada = p.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${coada ? `?${coada}` : ""}`);
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <div className="border-b border-dashed border-foreground/30 bg-background px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="mr-1 text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">Variante de design</span>
          <ButonVarianta aleasa={aleasa === null} laApasare={() => comuta(null)}>Azi</ButonVarianta>
          {VARIANTE.map((x) => (
            <ButonVarianta key={x.id} aleasa={aleasa === x.id} laApasare={() => comuta(x.id)}>
              <span className="uppercase">{x.id}</span> · {x.nume}
            </ButonVarianta>
          ))}
        </div>
      </div>
      {aleasa === null ? <PagesListClient {...date} /> : <Varianta v={aleasa} date={date} />}
    </>
  );
}

function Varianta({ v, date }: { v: IdVarianta; date: DatePagini }) {
  const h = usePagini(date);
  return (
    <>
      {v === "a" ? <VariantaA h={h} /> : v === "b" ? <VariantaB h={h} /> : <VariantaC h={h} />}
      {h.nouDeschis && <PaginaNoua businessId={h.magazin.id} adresaBaza={h.bazaPublica} onClose={() => h.setNouDeschis(false)} />}
    </>
  );
}

function ButonVarianta({ aleasa, laApasare, children }: { aleasa: boolean; laApasare: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={laApasare}
      aria-pressed={aleasa}
      className={cn(
        "h-7 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
        aleasa ? "border-foreground bg-foreground text-background" : "border-dashed border-foreground/30 text-muted-foreground hover:text-foreground",
        INEL,
      )}
    >
      {children}
    </button>
  );
}
