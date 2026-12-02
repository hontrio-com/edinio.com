"use client";

/*
  Actiunile pe mai multe produse: bara care apare cand e bifat macar un produs si ferestrele in
  care se aleg pretul, categoria si brandul ori se confirma stergerea.

  Bara e cea de la Comenzi: neagra, plutind jos pe ecran lat, iar pe telefon si pe tableta in
  locul barei de navigare, cu actiunile sub forma de pictograma si cuvant.

  ⚠ Nimic de aici nu scrie in baza. Fiecare buton cere listei, prin `Lot`: ea tine tranzitia,
  schimbarea aratata pe loc si mesajele.
*/

import { useState } from "react";
import { Award, ListChecks, Loader2, Percent, Power, PowerOff, Send, Star, StarOff, Tag, Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils/cn";
import { pluralRo } from "@/lib/utils/format";
import { INLOCUIESTE_BARA_DE_JOS } from "@/lib/navigatie-panou";
import { brandCanonic, curataBrand } from "@/lib/dashboard/branduri";
import { ATINGERE, BUTON_CONTUR, BUTON_PERICOL_PLIN, BUTON_PLIN } from "@/components/dashboard/atomi-panou";
import { SiglaMarketplace } from "@/components/dashboard/SiglaMarketplace";
import type { CategorieFiltru } from "./piese";

/** Marketplace-urile la care se poate publica o LISTA de produse. Vezi nota de la `publica`, in `ListaProduse`. */
export type PiataDePublicat = "olx" | "trendyol" | "emag";

const NUME_PIATA: Record<PiataDePublicat, string> = { olx: "OLX", trendyol: "Trendyol", emag: "eMAG" };

/** Cum se schimba pretul: cu un procent, cu o suma, sau pus la aceeasi valoare. */
export type ModPret = "inc_pct" | "dec_pct" | "inc_amt" | "dec_amt" | "set";

/** Selectia si ce stie lista sa faca pe produsele alese. */
export interface Lot {
  /** Cate produse sunt alese, cu tot cu cele de pe alte pagini. */
  cate: number;
  /** Selectia cuprinde TOATE paginile filtrului, nu doar pe cea de pe ecran. */
  toatePaginile: boolean;
  /** Toate produsele de pe pagina sunt bifate. */
  paginaIntreaga: boolean;
  /** Cate produse sunt pe pagina de pe ecran. */
  pePagina: number;
  /** Cate produse are filtrul curent, pe toate paginile. */
  totalFiltru: number;
  alegePagina: () => void;
  /** Cere de la server id-urile tuturor paginilor filtrului. */
  alegeToatePaginile: () => void;
  /** Adevarat cat se aduc id-urile tuturor paginilor. */
  seAducToate: boolean;
  goleste: () => void;
  /** Adevarat cat se scrie in baza: actiunile se sting. */
  ocupat: boolean;
  poate: { edita: boolean; sterge: boolean; lista: boolean };
  /** Marketplace-urile conectate. */
  piete: readonly PiataDePublicat[];
  /** Ce spune confirmarea stergerii despre marketplace-uri; gol cand magazinul nu e conectat la niciunul. */
  avertismentPiete: string;
  categorii: readonly CategorieFiltru[];
  /** Brandurile magazinului, pentru sugestii si pentru forma canonica a celui scris. */
  branduri: readonly string[];
  activeaza: (valoare: boolean) => void;
  recomanda: (valoare: boolean) => void;
  pret: (mod: ModPret, suma: number) => void;
  /** `null` scoate categoria. */
  categorie: (valoare: string | null) => void;
  /** `null` scoate brandul. */
  brand: (valoare: string | null) => void;
  publica: (piata: PiataDePublicat) => void;
  sterge: () => void;
}

/* ── Bara ─────────────────────────────────────────────────────────────────── */

/** Pe bara neagra inelul de focalizare e deschis la culoare, altfel nu s-ar vedea. */
const INEL_PE_NEGRU = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background/80";

/** Cum arata o actiune pe bara lata si pe cea de telefon. */
const ACTIUNE_LATA = `whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium text-background/90 transition hover:bg-background/15 hover:text-background disabled:cursor-not-allowed disabled:opacity-50 ${INEL_PE_NEGRU}`;
const ACTIUNE_TELEFON = `flex min-h-[52px] w-full min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium leading-none text-background/90 active:bg-background/15 disabled:opacity-50 ${INEL_PE_NEGRU}`;

type Fereastra = "pret" | "categorie" | "brand" | "sterge";

/** Butonul unei actiuni de lot: text pe bara lata, pictograma si cuvant pe telefon. */
function Actiune({ lat, eticheta, scurt, Icon }: { lat: boolean; eticheta: string; scurt: string; Icon: typeof Tag }) {
  return lat ? <>{eticheta}</> : <><Icon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" /><span className="max-w-full truncate">{scurt}</span></>;
}

/** Actiunile lotului, dupa rol: starea, pretul, categoria, brandul, publicarea si stergerea. */
function ActiunileLotului({ lat, lot, deschide }: { lat: boolean; lot: Lot; deschide: (f: Fereastra) => void }) {
  const clasa = lat ? ACTIUNE_LATA : ACTIUNE_TELEFON;
  /* Meniurile se deschid in sus: bara sta lipita de marginea de jos a ecranului. */
  const meniu = { side: "top" as const, align: "center" as const, sideOffset: 8 };
  return (
    <>
      {lot.poate.edita && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger disabled={lot.ocupat} aria-label="Schimbă starea produselor alese" className={clasa}>
              <Actiune lat={lat} eticheta="Stare" scurt="Stare" Icon={ListChecks} />
            </DropdownMenuTrigger>
            <DropdownMenuContent {...meniu} className="w-56">
              <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">Produsele alese</p>
              <DropdownMenuItem onClick={() => lot.activeaza(true)}><Power className="h-4 w-4" /> Activează</DropdownMenuItem>
              <DropdownMenuItem onClick={() => lot.activeaza(false)}><PowerOff className="h-4 w-4" /> Dezactivează</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => lot.recomanda(true)}><Star className="h-4 w-4" /> Recomandă</DropdownMenuItem>
              <DropdownMenuItem onClick={() => lot.recomanda(false)}><StarOff className="h-4 w-4" /> Scoate din recomandate</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="button" disabled={lot.ocupat} onClick={() => deschide("pret")} aria-label="Schimbă prețul produselor alese" className={clasa}>
            <Actiune lat={lat} eticheta="Preț" scurt="Preț" Icon={Percent} />
          </button>
          <button type="button" disabled={lot.ocupat} onClick={() => deschide("categorie")} aria-label="Schimbă categoria produselor alese" className={clasa}>
            <Actiune lat={lat} eticheta="Categorie" scurt="Categorie" Icon={Tag} />
          </button>
          <button type="button" disabled={lot.ocupat} onClick={() => deschide("brand")} aria-label="Schimbă brandul produselor alese" className={clasa}>
            <Actiune lat={lat} eticheta="Brand" scurt="Brand" Icon={Award} />
          </button>
        </>
      )}

      {/*
        ⚠ UN SINGUR BUTON, „Publică”, care deschide lista marketplace-urilor conectate.

        Pe 02.12.2026 le-am scos pentru cateva minute la vedere, ca butoane cu sigla pe bara, iar
        proprietarul le-a vrut inapoi aici: „Trebuia sa lasi ca inainte, doar Publica si sa se
        deschida”. Bara ramane scurta, iar numele si sigla fiecaruia stau in meniu.
      */}
      {lot.poate.lista && lot.piete.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger disabled={lot.ocupat} aria-label="Publică produsele alese pe un marketplace" className={clasa}>
            <Actiune lat={lat} eticheta="Publică" scurt="Publică" Icon={Send} />
          </DropdownMenuTrigger>
          <DropdownMenuContent {...meniu} className="w-60">
            <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">Trimite produsele alese pe</p>
            {lot.piete.map((piata) => (
              <DropdownMenuItem key={piata} onClick={() => lot.publica(piata)}>
                <span className="grid w-14 flex-shrink-0 place-items-start"><SiglaMarketplace piata={piata} inaltime={14} latimeMax={52} /></span>
                <span className="flex-1">Publică pe {NUME_PIATA[piata]}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {lot.poate.sterge && (
        <button type="button" disabled={lot.ocupat} onClick={() => deschide("sterge")} aria-label="Șterge produsele alese" className={clasa}>
          <Actiune lat={lat} eticheta="Șterge" scurt="Șterge" Icon={Trash2} />
        </button>
      )}
    </>
  );
}

/**
 * Bara care apare cand e bifat macar un produs.
 *
 * Bifa din capul tabelului alege PAGINA de pe ecran (cerut de un comerciant, 24.09.2026: de bife
 * atarna si stergerea). Toate paginile filtrului se aleg anume, de aici, ca in Gmail; id-urile lor
 * se cer de la server abia atunci.
 */
export function BaraSelectieProduse({ lot, paginaDinBara }: {
  lot: Lot;
  /** Lista e in fise, deci n-are bifa de sus a tabelului: pagina se alege de aici si pe ecran lat. */
  paginaDinBara: boolean;
}) {
  const [fereastra, setFereastra] = useState<Fereastra | null>(null);
  if (lot.cate === 0) return null;
  const alese = pluralRo(lot.cate, "produs ales", "produse alese");
  const maiMultePagini = lot.totalFiltru > lot.pePagina;
  const inchide = () => setFereastra(null);

  /* Ce urmeaza dupa selectia de acum: pagina, apoi toate paginile, apoi inapoi la pagina. */
  const pas = lot.toatePaginile
    ? (maiMultePagini ? { lung: "Doar pagina", scurt: "Doar pagina", fa: lot.alegePagina } : null)
    : !lot.paginaIntreaga
      ? { lung: `Alege pagina (${lot.pePagina})`, scurt: `Pagina (${lot.pePagina})`, fa: lot.alegePagina }
      : maiMultePagini
        ? { lung: `Alege toate cele ${lot.totalFiltru.toLocaleString("ro-RO")}`, scurt: `Toate ${lot.totalFiltru.toLocaleString("ro-RO")}`, fa: lot.alegeToatePaginile }
        : null;

  return (
    <>
      {/* Ecran lat: bara plutitoare. */}
      <div role="region" aria-label="Acțiuni pentru produsele alese" className="fixed bottom-6 left-[calc(50%+var(--sidebar-width,0px)/2)] z-40 hidden -translate-x-1/2 items-center gap-1 rounded-xl bg-foreground py-1.5 pl-4 pr-1.5 text-[13px] text-background shadow-2xl lg:flex">
        <span className="mr-1 flex items-center gap-2 whitespace-nowrap font-medium tabular-nums">
          {(lot.ocupat || lot.seAducToate) && <Loader2 className="h-4 w-4 animate-spin" aria-label="Se lucrează" />}
          {lot.toatePaginile && maiMultePagini ? `Toate cele ${alese}` : alese}
        </span>
        {/* Cu tabelul pe ecran, pagina se alege din bifa lui de sus; aici raman doar pasii despre toate paginile. */}
        {pas && (paginaDinBara || lot.paginaIntreaga || lot.toatePaginile) && (
          <button type="button" disabled={lot.ocupat || lot.seAducToate} onClick={pas.fa} className={cn("mr-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-background/70 underline decoration-background/30 underline-offset-2 transition hover:text-background disabled:opacity-50", INEL_PE_NEGRU)}>
            {pas.lung}
          </button>
        )}
        <ActiunileLotului lat lot={lot} deschide={setFereastra} />
        <button type="button" onClick={lot.goleste} aria-label="Renunță la selecție" className={cn("ml-1 grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg text-background/70 transition hover:bg-background/15 hover:text-background", INEL_PE_NEGRU)}>
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Telefon si tableta: in locul barei de navigare. */}
      <div
        role="region"
        aria-label="Acțiuni pentru produsele alese"
        /* `inlocuieste-bara-de-jos`: cat sta bara asta pe ecran, bara de navigare nu se deseneaza (vezi `BottomNav`). */
        className={cn("fixed inset-x-0 bottom-0 z-40 bg-foreground text-background lg:hidden", INLOCUIESTE_BARA_DE_JOS)}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center gap-1 pl-4 pr-1.5 pt-1.5">
          <p className="mr-auto flex min-w-0 items-center gap-2 text-[13px] font-semibold tabular-nums">
            {(lot.ocupat || lot.seAducToate) && <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" aria-label="Se lucrează" />}
            <span className="truncate">{alese}</span>
          </p>
          {pas && (
            <button type="button" disabled={lot.ocupat || lot.seAducToate} onClick={pas.fa} className={cn("h-8 flex-shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-background/80 active:bg-background/15 disabled:opacity-50", ATINGERE, INEL_PE_NEGRU)}>
              {pas.scurt}
            </button>
          )}
          <button type="button" onClick={lot.goleste} className={cn("inline-flex h-8 flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-background/80 active:bg-background/15", ATINGERE, INEL_PE_NEGRU)}>
            Renunță <X className="h-3.5 w-3.5" />
          </button>
        </div>
        {/* Coloane egale, cate actiuni are omul dupa rol si dupa ce e conectat. */}
        <div className="grid auto-cols-fr grid-flow-col px-1 pb-1.5">
          <ActiunileLotului lat={false} lot={lot} deschide={setFereastra} />
        </div>
      </div>

      <FereastraPret lot={lot} deschisa={fereastra === "pret"} laInchidere={inchide} />
      <FereastraCategorie lot={lot} deschisa={fereastra === "categorie"} laInchidere={inchide} />
      <FereastraBrand lot={lot} deschisa={fereastra === "brand"} laInchidere={inchide} />
      <FereastraStergere lot={lot} deschisa={fereastra === "sterge"} laInchidere={inchide} />
    </>
  );
}

/* ── Ferestrele ───────────────────────────────────────────────────────────── */

/* 16 px pe telefon: sub atat, Safari pe iPhone mareste toata pagina cand atingi campul. */
const CAMP = "h-10 w-full rounded-lg bg-white px-3 text-base text-foreground ring-1 ring-black/10 transition placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring md:text-[13px] lg:h-9";
const ETICHETA_CAMP = "text-xs font-medium text-muted-foreground";

interface DateFereastra {
  lot: Lot;
  deschisa: boolean;
  laInchidere: () => void;
}

/** „la 12 produse", „la un produs": pe ce se aplica schimbarea, scris in titlul ferestrei. */
const peCate = (n: number) => (n === 1 ? "la un produs" : `la ${pluralRo(n, "produs", "produse")}`);

/** Scheletul unei ferestre de lot: titlu, lamurire, campuri si cele doua butoane. Enter trimite. */
function FereastraLot({ deschisa, laInchidere, titlu, lamurire, laTrimitere, buton, pericol = false, children }: {
  deschisa: boolean;
  laInchidere: () => void;
  titlu: string;
  lamurire?: React.ReactNode;
  laTrimitere: () => void;
  /** Ce scrie pe butonul care face: verbul, nu „Da". */
  buton: React.ReactNode;
  pericol?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Dialog open={deschisa} onOpenChange={(d) => { if (!d) laInchidere(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); laTrimitere(); }}>
          <DialogHeader>
            {/* `leading-snug`: titlul dialogului are randurile lipite (`leading-none`), iar cu numarul de produse poate trece pe doua. */}
            <DialogTitle className="leading-snug">{titlu}</DialogTitle>
            {lamurire && <DialogDescription>{lamurire}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter>
            <button type="button" onClick={laInchidere} className={BUTON_CONTUR}>Renunță</button>
            <button type="submit" className={pericol ? BUTON_PERICOL_PLIN : BUTON_PLIN}>{buton}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const MODURI_PRET: readonly { cheie: ModPret; eticheta: string; unitate: string }[] = [
  { cheie: "inc_pct", eticheta: "Mărește cu un procent", unitate: "%" },
  { cheie: "dec_pct", eticheta: "Micșorează cu un procent", unitate: "%" },
  { cheie: "inc_amt", eticheta: "Mărește cu o sumă", unitate: "lei" },
  { cheie: "dec_amt", eticheta: "Micșorează cu o sumă", unitate: "lei" },
  { cheie: "set", eticheta: "Pune același preț", unitate: "lei" },
];

function FereastraPret({ lot, deschisa, laInchidere }: DateFereastra) {
  const [mod, setMod] = useState<ModPret>("inc_pct");
  const [valoare, setValoare] = useState("");
  const [gresit, setGresit] = useState(false);
  const unitate = MODURI_PRET.find((m) => m.cheie === mod)?.unitate ?? "lei";

  function trimite() {
    const n = Number(valoare.replace(",", "."));
    if (valoare.trim() === "" || !Number.isFinite(n) || n < 0) { setGresit(true); return; }
    laInchidere();
    lot.pret(mod, n);
    setValoare("");
  }

  return (
    <FereastraLot
      deschisa={deschisa}
      laInchidere={laInchidere}
      titlu={`Schimbi prețul ${peCate(lot.cate)}`}
      lamurire="Prețul nou se vede în magazin imediat. Schimbarea nu are un buton de anulare."
      laTrimitere={trimite}
      buton="Schimbă prețul"
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <label className="grid gap-1.5">
          <span className={ETICHETA_CAMP}>Cum se schimbă</span>
          <select value={mod} onChange={(e) => setMod(e.target.value as ModPret)} className={CAMP}>
            {MODURI_PRET.map((m) => <option key={m.cheie} value={m.cheie}>{m.eticheta}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5">
          <span className={ETICHETA_CAMP}>{unitate === "%" ? "Procent" : mod === "set" ? "Prețul nou" : "Suma"}</span>
          <span className="relative block">
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={valoare}
              onChange={(e) => { setValoare(e.target.value); setGresit(false); }}
              aria-invalid={gresit || undefined}
              aria-describedby={gresit ? "pret-lot-gresit" : undefined}
              className={cn(CAMP, "pr-10 tabular-nums", gresit && "ring-destructive/60")}
            />
            <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{unitate}</span>
          </span>
        </label>
      </div>
      {gresit && <p id="pret-lot-gresit" role="alert" className="-mt-1 text-xs font-medium text-destructive">Scrie o valoare, zero sau mai mare.</p>}
    </FereastraLot>
  );
}

/** Valoarea din lista care inseamna „scoate categoria": nu poate fi numele unei categorii. */
const FARA = "__fara__";

function FereastraCategorie({ lot, deschisa, laInchidere }: DateFereastra) {
  const [aleasa, setAleasa] = useState("");
  const [gresit, setGresit] = useState(false);
  const parinti = lot.categorii.filter((c) => !c.parent_id);

  function trimite() {
    if (aleasa === "") { setGresit(true); return; }
    laInchidere();
    lot.categorie(aleasa === FARA ? null : aleasa);
    setAleasa("");
  }

  return (
    <FereastraLot
      deschisa={deschisa}
      laInchidere={laInchidere}
      titlu={`Schimbi categoria ${peCate(lot.cate)}`}
      laTrimitere={trimite}
      buton="Mută produsele"
    >
      <label className="grid gap-1.5">
        <span className={ETICHETA_CAMP}>Categoria nouă</span>
        <select
          value={aleasa}
          onChange={(e) => { setAleasa(e.target.value); setGresit(false); }}
          aria-invalid={gresit || undefined}
          className={cn(CAMP, gresit && "ring-destructive/60")}
        >
          <option value="">Alege categoria</option>
          <option value={FARA}>Fără categorie</option>
          {parinti.map((parinte) => {
            const copii = lot.categorii.filter((c) => c.parent_id === parinte.id);
            return copii.length > 0 ? (
              <optgroup key={parinte.id} label={parinte.name}>
                <option value={parinte.name}>{parinte.name}</option>
                {copii.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </optgroup>
            ) : <option key={parinte.id} value={parinte.name}>{parinte.name}</option>;
          })}
        </select>
      </label>
      {gresit && <p role="alert" className="-mt-1 text-xs font-medium text-destructive">Alege o categorie.</p>}
    </FereastraLot>
  );
}

function FereastraBrand({ lot, deschisa, laInchidere }: DateFereastra) {
  const [scris, setScris] = useState("");
  const [gresit, setGresit] = useState(false);
  /*
    ⚠ Brandul scris se aduce la forma unuia existent cand difera numai prin majuscule („armaf” ->
    „Armaf”): altfel acelasi brand ar aparea de doua ori in filtrul magazinului.
  */
  const canonic = brandCanonic(scris, lot.branduri);
  const curat = curataBrand(scris);

  function trimite() {
    if (!canonic) { setGresit(true); return; }
    laInchidere();
    lot.brand(canonic);
    setScris("");
  }
  function scoate() {
    laInchidere();
    lot.brand(null);
    setScris("");
  }

  return (
    <FereastraLot
      deschisa={deschisa}
      laInchidere={laInchidere}
      titlu={`Schimbi brandul ${peCate(lot.cate)}`}
      laTrimitere={trimite}
      buton="Pune brandul"
    >
      <label className="grid gap-1.5">
        <span className={ETICHETA_CAMP}>Brandul</span>
        <input
          list="branduri-magazin"
          value={scris}
          onChange={(e) => { setScris(e.target.value); setGresit(false); }}
          maxLength={120}
          placeholder="Scrie sau alege brandul"
          aria-invalid={gresit || undefined}
          className={cn(CAMP, gresit && "ring-destructive/60")}
        />
        <datalist id="branduri-magazin">
          {lot.branduri.map((b) => <option key={b} value={b} />)}
        </datalist>
      </label>
      {gresit && <p role="alert" className="-mt-1 text-xs font-medium text-destructive">Scrie brandul.</p>}
      {curat && canonic !== curat && (
        <p className="-mt-1 text-xs text-muted-foreground">Se va folosi brandul existent „{canonic}”.</p>
      )}
      <button type="button" onClick={scoate} className="-mt-1 w-fit rounded-sm text-left text-[13px] font-medium text-foreground underline underline-offset-2 max-lg:min-h-10">
        Scoate brandul de {peCate(lot.cate)}
      </button>
    </FereastraLot>
  );
}

function FereastraStergere({ lot, deschisa, laInchidere }: DateFereastra) {
  return (
    <FereastraLot
      deschisa={deschisa}
      laInchidere={laInchidere}
      titlu={lot.cate === 1 ? "Ștergi produsul ales?" : `Ștergi ${pluralRo(lot.cate, "produs", "produse")}?`}
      lamurire={<>Produsele dispar definitiv din catalog și nu pot fi aduse înapoi.{lot.avertismentPiete}</>}
      laTrimitere={() => { laInchidere(); lot.sterge(); }}
      buton={<><Trash2 className="h-4 w-4" /> {lot.cate === 1 ? "Șterge produsul" : "Șterge produsele"}</>}
      pericol
    />
  );
}
