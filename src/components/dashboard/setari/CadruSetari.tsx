"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Search, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { RezumateSetari } from "@/lib/dashboard/setari-rezumate";
import { GRUPA, GRUPE, SECTIUNE, cautaSectiuni, celeMaiBunePotriviri, type IdSectiuneSetari, type Sectiune } from "@/lib/dashboard/setari-sectiuni";
import { useSectiuneDeschisa } from "./sectiune-deschisa";

/*
  CADRUL PAGINII DE SETARI: navigarea intre sectiuni si locul in care sta corpul sectiunii deschise.

  `SettingsClient` tine toate sectiunile si toata starea lor intr-o singura componenta; aici e numai ce e in JURUL
  lor. Forma e cea aleasa de proprietar pe 26.11.2026 dintre cinci variante incercate pe pagina adevarata, aceeasi
  pagina asezata dupa ecran:
    - pe ecran lat (de la 1280 de puncte): doua panouri. Lista ramane in stanga, pe zone, cu cautare si cu starea
      salvata a fiecarei sectiuni, iar sectiunea aleasa sta in dreapta, pe mijloc. Fara nimic ales se arata „General”.
    - sub 1280: setarile incep cu cuprinsul (o lista pe zone pe telefon, carduri pe tableta), iar o sectiune se
      deschide pe pagina ei, cu drumul inapoi sus si cu vecinele jos.

  ⚠ Corpul sectiunii se deseneaza O SINGURA DATA, in acelasi loc pentru ambele asezari: doua copii ar insemna
  formulare dublate, cu aceleasi `id`-uri.
  ⚠ Suprafetele sunt pline si pictogramele neutre, dinadins: fara fonduri colorate translucide (regula proprietarului).
  ⚠ Lista, cautarea si vecinele umbla printre sectiunile OMULUI (`sectiuni`), nu printre toate: un om din echipa are
  in lista doar ce tine de rolul lui (etapa E8 a lucrarii „magazine si roluri”).
*/

export interface PieseCadruSetari {
  /** Sectiunea pe care `SettingsClient` o socoteste deschisa (din adresa, din `#…` sau dupa o plata). */
  activa: IdSectiuneSetari;
  /** Spune-i lui `SettingsClient` ce sectiune e deschisa acum. */
  alege: (id: IdSectiuneSetari) => void;
  /** Corpul unei sectiuni: formularele ei, cu starea si salvarile adevarate. */
  corp: (id: IdSectiuneSetari) => ReactNode;
  /** Starea salvata a fiecarei sectiuni, intr-un rand; socotita pe server. */
  rezumate: RezumateSetari;
  /** Sectiunile pe care le are omul in lista, in ordinea lor (`sectiunilePentru`). */
  sectiuni: readonly Sectiune[];
}

const INEL = "outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function CadruSetari({ activa, alege, corp, rezumate, sectiuni }: PieseCadruSetari) {
  const { deschisa, deschide, inchide } = useSectiuneDeschisa({ activa, alege });
  const [cautare, setCautare] = useState("");
  const gasite = cautaSectiuni(cautare, sectiuni);

  /*
    Pe ecran lat, doua panouri fara nimic ales ar lasa dreapta goala: se arata „General”. La fel cand adresa cere o
    sectiune pe care omul n-o are in lista (un semn de carte vechi, o legatura primita de la un coleg cu alt rol).
  */
  const s = sectiuni.find((x) => x.id === deschisa) ?? SECTIUNE.general;
  const loc = sectiuni.indexOf(s);
  const inainte = loc > 0 ? sectiuni[loc - 1] : undefined;
  const dupa = loc >= 0 ? sectiuni[loc + 1] : undefined;

  const mergiLa = (id: IdSectiuneSetari) => {
    deschide(id);
    window.scrollTo({ top: 0 });
  };
  const laCuprins = () => {
    inchide();
    window.scrollTo({ top: 0 });
  };
  /* Enter in cautare deschide cea mai buna potrivire. */
  const laEnter = () => {
    const prima = cautare.trim() ? celeMaiBunePotriviri(cautare, sectiuni)[0] : undefined;
    if (prima) mergiLa(prima.id);
  };

  /*
    Randul ales ramane la vedere in lista din stanga: la o adresa deschisa direct pe o sectiune de jos („Banner
    Cookies”) lista s-ar fi aratat de sus, cu alegerea ascunsa. Se deruleaza numai lista, nu pagina.
  */
  const lista = useRef<HTMLElement>(null);
  const idAles = s.id;
  useEffect(() => {
    const cutie = lista.current;
    const rand = cutie?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!cutie || !rand) return;
    const c = cutie.getBoundingClientRect();
    const r = rand.getBoundingClientRect();
    if (r.top < c.top) cutie.scrollTop -= c.top - r.top + 8;
    else if (r.bottom > c.bottom) cutie.scrollTop += r.bottom - c.bottom + 8;
  }, [idAles]);

  return (
    <div className="xl:grid xl:min-h-[calc(100dvh-3.5rem)] xl:grid-cols-[20rem_minmax(0,1fr)]">
      {/* ── Ecran lat: lista din stanga ── */}
      <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] flex-col border-r border-border bg-card xl:flex">
        <div className="shrink-0 px-4 pt-5 pb-3">
          {/* Titlul paginii e numele sectiunii din dreapta; aici e doar eticheta listei. */}
          <p className="px-1 text-lg font-semibold tracking-tight text-foreground">Setări</p>
          <CampCautare valoare={cautare} laSchimbare={setCautare} laEnter={laEnter} className="mt-3" />
        </div>
        <nav ref={lista} aria-label="Setări" className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-5">
          {gasite.length === 0 && <NimicGasit cautare={cautare} laStergere={() => setCautare("")} />}
          {GRUPE.map((g) => {
            const aleGrupei = gasite.filter((x) => x.grupa === g.id);
            if (aleGrupei.length === 0) return null;
            return (
              <div key={g.id} className="mt-4 first:mt-1">
                <p className="px-2.5 pb-1.5 text-xs font-semibold text-muted-foreground">{g.nume}</p>
                <ul className="space-y-0.5">
                  {aleGrupei.map((x) => {
                    const aleasa = x.id === s.id;
                    return (
                      <li key={x.id}>
                        <button
                          type="button"
                          onClick={() => mergiLa(x.id)}
                          aria-current={aleasa ? "page" : undefined}
                          className={cn("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors", aleasa ? "bg-accent" : "hover:bg-muted", INEL)}
                        >
                          <Pictograma icon={x.icon} marime="mic" className={aleasa ? "bg-card text-[var(--primary-text)] ring-1 ring-foreground/10" : undefined} />
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-sm leading-5 font-medium", aleasa ? "text-[var(--primary-text)]" : "text-foreground")}>{x.nume}</span>
                            {rezumate[x.id] && <span className="block truncate text-xs leading-4 text-muted-foreground">{rezumate[x.id]}</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="min-w-0">
        {/* ── Sub 1280: cuprinsul, cat timp nu e deschisa nicio sectiune ── */}
        {!deschisa && (
          <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-10 sm:px-6 lg:px-8 lg:pt-8 xl:hidden">
            <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground">Setări</h1>
                <p className="mt-1 text-sm text-muted-foreground">Tot ce ține de cont, de magazin și de felul în care vinzi.</p>
              </div>
              <CampCautare valoare={cautare} laSchimbare={setCautare} laEnter={laEnter} className="w-full sm:w-72" />
            </header>

            {gasite.length === 0 && (
              <NimicGasit cautare={cautare} laStergere={() => setCautare("")} className="mt-8 rounded-2xl bg-card ring-1 ring-foreground/10" />
            )}

            {GRUPE.map((g) => {
              const aleGrupei = gasite.filter((x) => x.grupa === g.id);
              if (aleGrupei.length === 0) return null;
              return (
                <section key={g.id} aria-labelledby={`grupa-${g.id}`} className="mt-8">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-1">
                    <h2 id={`grupa-${g.id}`} className="text-sm font-semibold text-foreground">{g.nume}</h2>
                    <p className="text-[13px] text-muted-foreground">{g.lamurire}</p>
                  </div>
                  {/* Pe telefon: o lista cu linii intre randuri. Pe tableta si pe laptop ingust: carduri pe doua coloane. */}
                  <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl bg-card ring-1 ring-foreground/10 sm:grid sm:grid-cols-2 sm:gap-3 sm:divide-y-0 sm:overflow-visible sm:rounded-none sm:bg-transparent sm:ring-0">
                    {aleGrupei.map((x) => (
                      <li key={x.id} className="sm:flex">
                        <button
                          type="button"
                          onClick={() => mergiLa(x.id)}
                          className={cn(
                            "group flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition active:bg-muted",
                            "sm:flex-col sm:items-stretch sm:gap-0 sm:rounded-2xl sm:bg-card sm:p-4 sm:ring-1 sm:ring-foreground/10 sm:hover:shadow-[0_4px_16px_-6px_rgb(15_23_42/0.14)] sm:hover:ring-foreground/25 sm:active:bg-card",
                            INEL,
                          )}
                        >
                          <span className="flex shrink-0 items-start justify-between sm:mb-3.5">
                            <Pictograma icon={x.icon} />
                            <ChevronRight className="hidden h-4 w-4 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none sm:block" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1 sm:flex sm:flex-col">
                            <span className="block text-[15px] leading-5 font-semibold text-foreground">{x.nume}</span>
                            <span className="mt-1 hidden text-[13px] leading-[18px] text-muted-foreground sm:block">{x.lamurire}</span>
                            {rezumate[x.id] && (
                              /* Starea salvata: sub nume pe telefon; pe card, jos, sub o linie, la aceeasi inaltime pe tot randul. */
                              <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted-foreground sm:mt-auto sm:pt-3.5">
                                <span className="sm:block sm:truncate sm:border-t sm:border-border sm:pt-3 sm:font-medium sm:text-foreground">{rezumate[x.id]}</span>
                              </span>
                            )}
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70 sm:hidden" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}

        {/*
          ── Sectiunea ──
          Pe ecran lat se vede mereu (fara alegere: „General”). Sub 1280 se vede numai cand e deschisa; altfel
          locul ei e al cuprinsului, iar corpul ramane ascuns.
        */}
        <div className={cn("mx-auto w-full max-w-3xl px-4 pt-4 pb-10 sm:px-8 xl:pt-8", !deschisa && "hidden xl:block")}>
          <button type="button" onClick={laCuprins} className={cn("-ml-2 mb-3 inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground xl:hidden", INEL)}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Setări
          </button>

          <header className="flex items-start gap-4">
            {/* Sta pe fundalul paginii, nu pe un card alb: locasul e alb, cu contur, ca sa se desparta de fundal. */}
            <Pictograma icon={s.icon} marime="mare" className="bg-card ring-1 ring-foreground/10" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{GRUPA[s.grupa].nume}</p>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">{s.nume}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{s.lamurire}</p>
            </div>
          </header>

          <div className="mt-6">{corp(s.id)}</div>

          {/* Vecinele sectiunii, sub 1280: pe ecran lat lista din stanga e la vedere, deci n-ar adauga nimic. */}
          <nav aria-label="Alte setări" className="mt-10 grid gap-3 border-t border-border pt-5 sm:grid-cols-2 xl:hidden">
            {inainte ? (
              <button type="button" onClick={() => mergiLa(inainte.id)} className={cn("group flex items-center gap-3 rounded-2xl bg-card p-4 text-left ring-1 ring-foreground/10 transition hover:ring-foreground/25", INEL)}>
                <ArrowLeft className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">Înainte</span>
                  <span className="block truncate text-sm font-semibold text-foreground">{inainte.nume}</span>
                </span>
              </button>
            ) : <span className="hidden sm:block" />}
            {dupa && (
              <button type="button" onClick={() => mergiLa(dupa.id)} className={cn("group flex items-center justify-end gap-3 rounded-2xl bg-card p-4 text-right ring-1 ring-foreground/10 transition hover:ring-foreground/25", INEL)}>
                <span className="min-w-0">
                  <span className="block text-xs text-muted-foreground">Urmează</span>
                  <span className="block truncate text-sm font-semibold text-foreground">{dupa.nume}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
              </button>
            )}
          </nav>
        </div>
      </div>
    </div>
  );
}

/** Locasul pictogramei unei sectiuni: neutru, fara culoarea brandului. */
function Pictograma({ icon: Icon, marime = "mediu", className }: { icon: LucideIcon; marime?: "mic" | "mediu" | "mare"; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center bg-muted text-foreground",
        marime === "mic" && "h-8 w-8 rounded-lg",
        marime === "mediu" && "h-10 w-10 rounded-xl",
        marime === "mare" && "h-12 w-12 rounded-2xl",
        className,
      )}
    >
      <Icon className={marime === "mare" ? "h-6 w-6" : marime === "mic" ? "h-4 w-4" : "h-5 w-5"} strokeWidth={1.75} />
    </span>
  );
}

function CampCautare({ valoare, laSchimbare, laEnter, className }: { valoare: string; laSchimbare: (v: string) => void; laEnter: () => void; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={valoare}
        onChange={(e) => laSchimbare(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") laEnter();
          if (e.key === "Escape") laSchimbare("");
        }}
        placeholder="Caută o setare"
        aria-label="Caută o setare"
        /* 16 px pe telefon: sub atat, Safari mareste pagina cand campul primeste focalizarea. */
        className={cn(
          "h-10 w-full rounded-xl border border-border bg-card pr-9 pl-9 text-base text-foreground placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden",
          INEL,
        )}
      />
      {valoare && (
        <button type="button" onClick={() => laSchimbare("")} aria-label="Șterge căutarea" className={cn("absolute top-1/2 right-1.5 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:text-foreground", INEL)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function NimicGasit({ cautare, laStergere, className }: { cautare: string; laStergere: () => void; className?: string }) {
  return (
    <div className={cn("px-4 py-8 text-center", className)}>
      <p className="text-sm font-medium text-foreground">Nicio setare nu se potrivește cu „{cautare}”.</p>
      <button type="button" onClick={laStergere} className={cn("mt-2 rounded-md text-sm font-medium text-[var(--primary-text)] hover:underline", INEL)}>
        Arată toate setările
      </button>
    </div>
  );
}
