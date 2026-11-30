"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Plus, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { LOCURI_IN_BARA, baraDeJosPentru, deAdaugatPentru, type IntrareBara } from "@/lib/navigatie-panou";
import { useCalitate } from "@/components/dashboard/CalitateaMea";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

/*
  ═══════════════════════════════════════════════════════════════════════════
  BARA DE JOS, PE TELEFON
  ═══════════════════════════════════════════════════════════════════════════

  Forma din 25.11.2026, ceruta de proprietar dupa un model trimis de el („ceva de genul”, „modern si premium”):
  o bara PLUTITOARE, cu un buton rotund ridicat in mijloc, pe care bara il cuprinde cu o cocoasa.

  Sectiunile si ordinea lor raman cele cerute de el pe 20.09.2026 (`BARA_DE_JOS`, langa meniul comun). Butonul
  din mijloc nu ia locul niciuneia: e „Adauga”, acelasi ca butonul din bara de sus de pe ecran lat (`ButonAdauga`,
  aceeasi lista `DE_ADAUGAT`), mutat pe telefon acolo unde ajunge degetul. Sus, pe telefon, nu se mai deseneaza.

  ⚠ SUPRAFATA PLINA, NU STICLA. Forma veche era translucida. Proprietarul a respins de atunci fondurile
  translucide („vibe code”, 15.11.2026): alb plin, o linie de par in jur si o umbra moale. Ca pagina sa nu para
  taiata, bara pluteste, iar continutul se stinge sub ea intr-un voal de culoarea paginii.

  ⚠ FILA DESCHISA arata ca sectiunea deschisa din bara laterala: verdele de text pe o pastila verde foarte
  deschis (`bg-accent`, culoare plina). Pastila ALUNECA de la o fila la alta. Se citeste si fara culoare: eticheta
  e apasata, iar fila poarta `aria-current`.

  ⚠ ZONA SIGURA A TELEFONULUI. `env(safe-area-inset-bottom)` tine bara deasupra liniei de acasa de pe iPhone.
  ⚠ TINTELE au 64 de puncte inaltime (minimul lui Apple e 44), iar butonul rotund, 56.

  ⚠ O SINGURA BARA JOS. Cand o pagina isi pune bara ei lipita de marginea de jos (selectia de comenzi, pasul
  urmator al unei comenzi), bara aceea poarta clasa `inlocuieste-bara-de-jos` (`INLOCUIESTE_BARA_DE_JOS`), iar
  asta dispare: doua bare una peste alta acopera jumatate de ecran, iar din cea de dedesubt se vedea o fasie
  („se vede putin din Bottom bar”, 24.11.2026). Formularul de produs se recunoaste dupa adresa, ca pana acum.
  ⚠ Clasa e scrisa LITERAL in `className`-ul de mai jos: Tailwind nu vede o clasa lipita din bucati.

  Geometria, in puncte: bara are 64 inaltime si colturi de 24; butonul are 56 si centrul la 6 sub marginea de sus
  a barei, deci iese 22 deasupra ei; cocoasa e un cerc de raza 34 (butonul plus 6 de jur imprejur), legat de
  marginea dreapta a barei prin doua racordari de raza 16. Punctele de tangenta sunt socotite, nu potrivite din
  ochi: vezi `COCOASA`.
*/

/*
  Mijlocul barei, desenat: 112 latime, 92 inaltime (28 deasupra marginii barei, 64 bara).
  Marginea dreapta a barei e la y = 28. Cocoasa: cerc de raza 34 cu centrul in (56, 34). Racordarile: cercuri de
  raza 16 cu centrele in (11.1, 12) si (100.9, 12), tangente si la margine, si la cocoasa:
    distanta pe orizontala = radical((34 + 16)^2 - (6 + 16)^2) = 44.9
    punctul de tangenta cu cocoasa = centrul racordarii + 16/50 din drumul spre centrul cocoasei = (25.47, 19.04)
*/
const COCOASA = "M0 28H11.1A16 16 0 0 0 25.47 19.04A34 34 0 0 1 86.53 19.04A16 16 0 0 0 100.9 28H112V92H0Z";

const INEL = "outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card";

export function BottomNav({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname();
  const calitate = useCalitate();
  const [adaugaDeschis, setAdaugaDeschis] = useState(false);

  /*
    Formularul de produs are bara lui de salvare, lipita jos. Doua bare una
    peste alta ar fi acoperit jumatate din ecran, deci aici nu se arata.
    (Pachetele folosesc alt formular, fara bara fixa, deci raman cu meniul.)
  */
  const eFormularDeProdus =
    pathname === "/dashboard/products/new" ||
    /^\/dashboard\/products\/[^/]+\/edit$/.test(pathname);
  if (eFormularDeProdus) return null;

  /*
    Filele si lista „Adaugă” sunt ale OMULUI (etapa E8 a lucrarii „magazine si roluri”): proprietarul are bara aleasa
    de el; un om din echipa are filele pe care rolul lui le deschide si poate adauga doar ce ii lasa rolul.
  */
  const bara = baraDeJosPentru(calitate);
  const deAdaugat = deAdaugatPentru(calitate);
  const deschisa = bara.findIndex(({ href }) => (href === "/dashboard" ? pathname === "/dashboard" : pathname.startsWith(href)));
  /* Coloana filei deschise, din cele cinci: butonul rotund tine coloana din mijloc. */
  const coloana = deschisa < 0 ? -1 : deschisa < 2 ? deschisa : deschisa + 1;
  const inchide = () => setAdaugaDeschis(false);
  /*
    Forma cu butonul rotund la mijloc cere patru file si ceva de pus in spatele butonului. Un om din echipa cu un rol
    ingust (trei file, ori nimic de adaugat) primeste o bara dreapta, cu filele lui asezate egal: un buton rotund care
    nu deschide nimic ar fi fost un buton mort in mijlocul ecranului.
  */
  const cuButonRotund = bara.length === LOCURI_IN_BARA && (deAdaugat.length > 0 || isAdmin);

  /* Foaia „Adaugă”: aceeasi pentru amandoua formele barei. */
  const foaia = (
    <Sheet open={adaugaDeschis} onOpenChange={setAdaugaDeschis}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="mx-auto max-w-md gap-0 rounded-t-[28px] border-x border-border px-4 pt-2.5 pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <span aria-hidden="true" className="mx-auto mb-3 h-1 w-9 rounded-full bg-foreground/15" />
        <div className="mb-3 flex items-start justify-between gap-3 px-0.5">
          <div>
            <SheetTitle className="text-[17px] font-semibold">Adaugă</SheetTitle>
            <SheetDescription className="mt-0.5 text-[13px]">Alege ce vrei să adaugi în magazin.</SheetDescription>
          </div>
          <SheetClose
            render={<button type="button" aria-label="Închide" className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-colors active:bg-foreground/10", INEL)} />}
          >
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </SheetClose>
        </div>

        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {deAdaugat.map(({ href, icon, titlu, detaliu }) => (
            <li key={href}>
              <RandFoaie catre={href} icon={icon} titlu={titlu} lamurire={detaliu} laApasare={inchide} />
            </li>
          ))}
        </ul>

        {/* Administratorul platformei isi avea legatura in bara; aici o gaseste la o apasare in plus. */}
        {isAdmin && (
          <ul className="mt-3 overflow-hidden rounded-2xl border border-border bg-card">
            <li>
              <RandFoaie catre="/admin" icon={ShieldCheck} titlu="Administrare" lamurire="Panoul platformei Edinio" laApasare={inchide} />
            </li>
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );

  if (!cuButonRotund) {
    const coloane = bara.length + (deAdaugat.length > 0 ? 1 : 0);
    return (
      <>
        <nav
          aria-label="Navigare principală"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-3 lg:hidden [body:has(.inlocuieste-bara-de-jos)_&]:hidden"
          style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
        >
          <div aria-hidden="true" className="absolute inset-x-0 -top-2 -bottom-px bg-gradient-to-t from-background from-45% to-transparent" />
          <div className="relative mx-auto max-w-md">
            {/* Aceeasi suprafata plina, aceeasi linie de par si aceeasi umbra ca la forma cu buton rotund, fara cocoasa. */}
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-[24px] bg-card [filter:drop-shadow(0_0_0.5px_rgb(15_23_42/0.38))_drop-shadow(0_1px_2px_rgb(15_23_42/0.06))_drop-shadow(0_10px_22px_rgb(15_23_42/0.10))]"
            />
            <div className="pointer-events-auto relative grid h-16" style={{ gridTemplateColumns: `repeat(${coloane}, minmax(0, 1fr))` }}>
              {bara.map((intrare, i) => <Fila key={intrare.href} intrare={intrare} deschisa={deschisa === i} cuPastila />)}
              {deAdaugat.length > 0 && (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={adaugaDeschis}
                  onClick={() => setAdaugaDeschis(true)}
                  className={cn("group relative flex h-16 flex-col items-center justify-center gap-1 rounded-2xl text-muted-foreground", INEL)}
                >
                  <span className="grid h-[30px] w-12 place-items-center">
                    <Plus className="h-[22px] w-[22px] transition-transform duration-150 group-active:scale-90 motion-reduce:transition-none" strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span className="text-[11px] leading-3 font-medium tracking-[0.01em]">Adaugă</span>
                </button>
              )}
            </div>
          </div>
        </nav>
        {foaia}
      </>
    );
  }

  return (
    <>
      <nav
        aria-label="Navigare principală"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-3 lg:hidden [body:has(.inlocuieste-bara-de-jos)_&]:hidden"
        style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
      >
        {/* Voalul: continutul paginii se stinge sub bara, in loc sa treaca pe langa ea. */}
        <div aria-hidden="true" className="absolute inset-x-0 -top-2 -bottom-px bg-gradient-to-t from-background from-45% to-transparent" />

        <div className="relative mx-auto max-w-md pt-7">
          {/* Forma barei, din trei bucati de aceeasi culoare. Umbra si linia de par sunt ale formei intregi. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 flex [filter:drop-shadow(0_0_0.5px_rgb(15_23_42/0.38))_drop-shadow(0_1px_2px_rgb(15_23_42/0.06))_drop-shadow(0_10px_22px_rgb(15_23_42/0.10))]"
          >
            <div className="mt-7 flex-1 rounded-l-[24px] bg-card" />
            <svg width="112" height="92" viewBox="0 0 112 92" className="-mx-px shrink-0 fill-card">
              <path d={COCOASA} />
            </svg>
            <div className="mt-7 flex-1 rounded-r-[24px] bg-card" />
          </div>

          <div className="pointer-events-auto relative grid h-16 grid-cols-5">
            {/* Pastila filei deschise, in spatele pictogramei: aluneca de la o fila la alta. */}
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute top-[9px] left-0 flex w-1/5 justify-center transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                coloana < 0 && "opacity-0",
              )}
              style={{ transform: `translateX(${Math.max(coloana, 0) * 100}%)` }}
            >
              <span className="h-[30px] w-12 rounded-full bg-accent" />
            </span>

            <Fila intrare={bara[0]} deschisa={deschisa === 0} />
            <Fila intrare={bara[1]} deschisa={deschisa === 1} />

            {/* Butonul rotund si cuvantul de sub el sunt un singur buton: se apasa oriunde in coloana. */}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={adaugaDeschis}
              onClick={() => setAdaugaDeschis(true)}
              className="group relative flex h-16 flex-col items-center justify-end pb-[9px] text-muted-foreground outline-none"
            >
              <span
                className={cn(
                  "absolute -top-[22px] left-1/2 grid h-14 w-14 -translate-x-1/2 place-items-center rounded-full bg-primary text-primary-foreground",
                  "shadow-[inset_0_1px_0_rgb(255_255_255/0.28),0_1px_2px_rgb(15_23_42/0.18),0_6px_14px_-4px_rgb(15_23_42/0.32)]",
                  "transition-transform duration-150 group-active:scale-[0.94] motion-reduce:transition-none",
                  "group-focus-visible:ring-2 group-focus-visible:ring-primary/60 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-card",
                )}
              >
                <Plus className="h-[26px] w-[26px]" strokeWidth={2.25} aria-hidden="true" />
              </span>
              <span className="text-[11px] leading-3 font-medium tracking-[0.01em]">Adaugă</span>
            </button>

            <Fila intrare={bara[2]} deschisa={deschisa === 2} />
            <Fila intrare={bara[3]} deschisa={deschisa === 3} />
          </div>
        </div>
      </nav>

      {foaia}
    </>
  );
}

/** O fila a barei. `cuPastila`: in bara dreapta fila deschisa isi poarta singura pastila (acolo nu exista una care aluneca). */
function Fila({ intrare: { href, icon: Icon, label }, deschisa, cuPastila = false }: { intrare: IntrareBara; deschisa: boolean; cuPastila?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={deschisa ? "page" : undefined}
      className={cn(
        "group relative flex h-16 flex-col items-center justify-center gap-1 rounded-2xl transition-colors duration-200",
        deschisa ? "text-[var(--primary-text)]" : "text-muted-foreground",
        INEL,
      )}
    >
      <span className={cn("grid h-[30px] w-12 place-items-center", cuPastila && deschisa && "rounded-full bg-accent")}>
        <Icon
          aria-hidden="true"
          className="h-[22px] w-[22px] transition-transform duration-150 group-active:scale-90 motion-reduce:transition-none"
          strokeWidth={deschisa ? 2.1 : 1.8}
        />
      </span>
      <span className={cn("text-[11px] leading-3 tracking-[0.01em]", deschisa ? "font-semibold" : "font-medium")}>{label}</span>
    </Link>
  );
}

function RandFoaie({ catre, icon: Icon, titlu, lamurire, laApasare }: {
  catre: string; icon: LucideIcon; titlu: string; lamurire: string; laApasare: () => void;
}) {
  return (
    <Link
      href={catre}
      onClick={laApasare}
      className={cn("flex min-h-[68px] items-center gap-3.5 px-3.5 py-3 transition-colors active:bg-muted", INEL)}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground">
        <Icon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 font-semibold text-foreground">{titlu}</span>
        <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{lamurire}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
    </Link>
  );
}
