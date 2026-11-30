"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ChevronsUpDown, Loader2, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils/cn";
import { alegeMagazinul } from "@/lib/actions/magazin-curent.actions";
import { CAUTARE_DE_LA, filtreazaMagazine, type MagazinDeAles } from "@/lib/magazine-multiple/lista";
import { anuntaMagazinulAles, deschidePanoulDeLaCapat } from "./canal-magazin";

/*
 * CARDUL MAGAZINULUI, care e si COMUTATORUL de magazin (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * Sta in capul barei laterale si in sertarul de pe telefon. Pentru cine are un singur magazin si nu poate adauga
 * altul, e exact cardul de pana acum: fara sageata, fara meniu. Cu mai multe magazine (sau cu „Adaugă un magazin”
 * pornit), cardul se deschide intr-o lista: magazinele omului, cel curent bifat, si adaugarea.
 *
 * ⚠ TRECEREA REINCARCA PANOUL. Tot ce e pe ecran (lista de comenzi, un formular inceput, cautarea) e al magazinului
 * de dinainte; lasat pe loc langa magazinul nou, ar fi aratat datele unuia sub numele celuilalt. Dupa ce serverul a
 * scris alegerea, pagina se deschide de la capat pe prima pagina a magazinului ales.
 */

export const ADRESA_MAGAZIN_NOU = "/dashboard/magazin-nou";

/** Sigla magazinului; fara sigla incarcata, initiala pe culoarea lui (un patrat gol ar arata a lipsa). */
function Sigla({ magazin, mare = false }: { magazin: Pick<MagazinDeAles, "nume" | "sigla" | "culoare">; mare?: boolean }) {
  const cutie = mare ? "h-9 w-9 rounded-xl text-sm" : "h-7 w-7 rounded-lg text-xs";
  if (magazin.sigla) {
    return (
      /*
        `<img>` simplu, nu `next/image`: siglele stau pe domenii de magazin care nu sunt in lista de gazde
        ingaduite, iar optimizatorul le-ar refuza. E o imagine de cel mult 36 de pixeli.
      */
      // eslint-disable-next-line @next/next/no-img-element
      <img src={magazin.sigla} alt="" className={cn(cutie, "flex-shrink-0 bg-card object-contain ring-1 ring-foreground/10")} />
    );
  }
  return (
    <div
      className={cn(cutie, "flex flex-shrink-0 items-center justify-center font-bold text-white")}
      style={{ backgroundColor: magazin.culoare }}
    >
      {magazin.nume[0]?.toUpperCase() ?? "M"}
    </div>
  );
}

/** Numele si adresa, cu bulina de stare: aceleasi in card si in fiecare rand al listei. */
function NumeSiAdresa({ magazin }: { magazin: MagazinDeAles }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-[13px] font-semibold text-foreground">{magazin.nume}</div>
      {magazin.adresa && (
        <div className="mt-0.5 flex items-center gap-1.5" title={magazin.stare.text}>
          <span className={cn("h-1.5 w-1.5 flex-shrink-0 rounded-full", magazin.stare.culoare)} />
          <span className="truncate text-[11px] text-muted-foreground">{magazin.adresa}</span>
          <span className="sr-only">{magazin.stare.text}</span>
        </div>
      )}
    </div>
  );
}

function fundalCard(culoare: string): React.CSSProperties {
  return { background: `linear-gradient(135deg, ${culoare}12, ${culoare}06)` };
}

const CARD = "relative block w-full overflow-hidden rounded-xl p-3 text-left";

function FataCard({ magazin, cuSageata }: { magazin: MagazinDeAles; cuSageata: boolean }) {
  return (
    <>
      <div className="absolute -top-3 -right-3 h-16 w-16 rounded-full" style={{ backgroundColor: magazin.culoare, opacity: 0.06 }} />
      <div className="relative flex items-center gap-3">
        <Sigla magazin={magazin} mare />
        <NumeSiAdresa magazin={magazin} />
        {cuSageata && <ChevronsUpDown aria-hidden className="h-4 w-4 flex-shrink-0 text-muted-foreground" />}
      </div>
    </>
  );
}

export function CardMagazin({ magazine, curent, poateAdauga }: {
  /** Magazinele omului, cel curent primul (`magazinePentruComutator`). */
  magazine: MagazinDeAles[];
  curent: string | null;
  /** „Adaugă un magazin” e la vedere pentru contul acesta. */
  poateAdauga: boolean;
}) {
  const [deschis, setDeschis] = useState(false);
  const [cautat, setCautat] = useState("");
  const [inLucru, setInLucru] = useState<string | null>(null);

  const magazin = magazine.find((m) => m.id === curent) ?? magazine[0] ?? null;
  if (!magazin) return null;

  /* Un singur magazin si nimic de adaugat: cardul de pana acum, fara nimic de apasat. */
  if (magazine.length < 2 && !poateAdauga) {
    return (
      <div className={CARD} style={fundalCard(magazin.culoare)}>
        <FataCard magazin={magazin} cuSageata={false} />
      </div>
    );
  }

  async function trece(tinta: MagazinDeAles) {
    if (inLucru) return;
    if (tinta.id === magazin?.id) { setDeschis(false); return; }
    setInLucru(tinta.id);
    let raspuns: Awaited<ReturnType<typeof alegeMagazinul>>;
    try {
      raspuns = await alegeMagazinul(tinta.id);
    } catch {
      raspuns = { error: "Nu am putut schimba magazinul. Verifică conexiunea și încearcă din nou." };
    }
    if ("error" in raspuns) {
      toast.error(raspuns.error);
      setInLucru(null);
      return;
    }
    anuntaMagazinulAles(raspuns.magazin);
    /* Incarcare intreaga, nu navigare: nimic din magazinul de dinainte nu ramane pe ecran. */
    deschidePanoulDeLaCapat();
  }

  const aratate = filtreazaMagazine(magazine, cautat);

  return (
    <Popover open={deschis} onOpenChange={(o) => { setDeschis(o); if (!o) setCautat(""); }}>
      <PopoverTrigger
        className={cn(CARD, "outline-none transition-shadow hover:ring-1 hover:ring-foreground/10 focus-visible:ring-2 focus-visible:ring-ring")}
        style={fundalCard(magazin.culoare)}
        aria-label={`Magazinul ${magazin.nume}. Schimbă magazinul`}
      >
        <FataCard magazin={magazin} cuSageata />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-(--anchor-width) min-w-64 gap-0 p-0">
        <div className="px-3 pt-2.5 pb-1.5 text-[11px] font-medium text-muted-foreground">Magazinele tale</div>

        {magazine.length >= CAUTARE_DE_LA && (
          <div className="px-2 pb-1.5">
            <label className="flex items-center gap-2 rounded-md border border-input bg-background px-2.5">
              <Search aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
              <input
                value={cautat}
                onChange={(e) => setCautat(e.target.value)}
                placeholder="Caută un magazin"
                aria-label="Caută un magazin"
                /* 16 px pe telefon: sub atat, Safari mareste pagina la atingerea campului. */
                className="h-9 w-full bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground lg:h-8 lg:text-[13px]"
              />
            </label>
          </div>
        )}

        <div className="max-h-[min(20rem,55vh)] overflow-y-auto px-1.5 pb-1.5">
          {aratate.map((m) => {
            const eCurent = m.id === magazin.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => trece(m)}
                disabled={inLucru !== null}
                aria-current={eCurent ? "true" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-1.5 py-2 text-left outline-none transition-colors",
                  "hover:bg-muted focus-visible:bg-muted disabled:cursor-default",
                  inLucru !== null && inLucru !== m.id && "opacity-50",
                )}
              >
                <Sigla magazin={m} />
                <NumeSiAdresa magazin={m} />
                {inLucru === m.id ? (
                  <Loader2 aria-label="Se schimbă magazinul" className="h-4 w-4 flex-shrink-0 animate-spin text-muted-foreground" />
                ) : eCurent ? (
                  <Check aria-label="Magazinul în care ești" className="h-4 w-4 flex-shrink-0 text-foreground" />
                ) : m.abonament === "inchis" ? (
                  <span className="flex-shrink-0 text-[11px] font-medium text-destructive">Inactiv</span>
                ) : m.abonament === "restant" ? (
                  <span className="flex-shrink-0 text-[11px] font-medium text-warning">Plată restantă</span>
                ) : null}
              </button>
            );
          })}
          {aratate.length === 0 && (
            <p className="px-2 py-3 text-[13px] text-muted-foreground">Niciun magazin cu numele acesta.</p>
          )}
        </div>

        {poateAdauga && (
          <div className="border-t border-border p-1.5">
            <Link
              href={ADRESA_MAGAZIN_NOU}
              onClick={() => setDeschis(false)}
              className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-2 text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:bg-muted"
            >
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground">
                <Plus aria-hidden className="h-4 w-4" />
              </span>
              Adaugă un magazin
            </Link>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
