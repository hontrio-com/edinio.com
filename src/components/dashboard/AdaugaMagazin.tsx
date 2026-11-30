"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils/cn";
import { slugify } from "@/lib/utils/slugify";
import { ButonContinua, LinkInapoi, campCls } from "@/components/onboarding/campuri";
import { usePlataAbonament } from "@/components/dashboard/PlataAbonament";
import { anuntaMagazinulAles, deschidePanoulDeLaCapat } from "@/components/dashboard/canal-magazin";
import { checkSlugAvailability, createBusiness } from "@/lib/actions/business.actions";
import { alegeMagazinul } from "@/lib/actions/magazin-curent.actions";
import { CULOARE_IMPLICITA, normalizeazaTelefon, telefonValid } from "@/lib/onboarding/aspect";
import { ANNUAL_FREE_MONTHS, PLAN_LABELS, getAnnualMonthlyEquivalent, getAnnualPrice, type BillingInterval } from "@/lib/plans";
import { PLANURI_DE_ALES, PUNCTE_COMUNE, type PlanDeAles } from "@/lib/magazine-multiple/planuri";
import {
  ciornaMagazinNouCompleta, citesteCiornaMagazinNou, scrieCiornaMagazinNou, stergeCiornaMagazinNou,
  type CiornaMagazinNou,
} from "@/lib/magazine-multiple/ciorna";

/*
 * „ADAUGĂ UN MAGAZIN”, in panou (etapa E5 din docs/magazine-si-roluri/PLAN.md). Starile paginii si de ce plata vine
 * inaintea magazinului: `app/(dashboard)/dashboard/magazin-nou/page.tsx`.
 *
 * Campurile si regulile lor sunt cele de la inscriere (nume, adresa, telefon), iar plata merge pe acelasi drum
 * (`usePlataAbonament`, cu fereastra de CUI), cu semnul `magazin_nou`: abonamentul platit asteapta pe cont pana cand
 * `createBusiness` creeaza magazinul.
 *
 * ⚠ AICI NU SE MASOARA NIMIC. Pasii inscrierii trimit evenimente catre masuratoarea platformei (palnia unui cont
 * nou). Un comerciant care isi deschide al doilea magazin nu e un cont nou, iar panoul nu incarca niciun pixel.
 */

type StareAdresa = "idle" | "checking" | "available" | "taken";
type Pas = "date" | "plan" | "creare" | "neconfirmat";
type Intoarcere = { fel: "platit"; sesiune: string } | { fel: "anulat" } | null;

const PAUZE_CONFIRMARE = [1500, 3000, 5000, 8000];

const adresaDeVerificat = (v: string | undefined): v is string => !!v && v.length >= 3 && /^[a-z0-9-]+$/.test(v);

type RezultatCreare =
  | { fel: "creat" }
  /** Stripe n-a confirmat inca plata, nici dupa reluari: omul reincearca, NU plateste din nou. */
  | { fel: "neconfirmat" }
  | { fel: "eroare"; mesaj: string }
  /** Ciorna din browser nu mai e intreaga: se cer datele din nou. */
  | { fel: "fara-ciorna" };

/**
 * Creeaza magazinul din ciorna contului si trece browserul in el. Serverul intreaba Stripe (sau gaseste abonamentul
 * care asteapta): `sesiune` e doar un identificator, nu un „am platit” pe cuvantul browserului.
 *
 * In afara componentei, dinadins: vorbeste cu serverul si intoarce un rezultat, iar ecranul isi schimba starea numai
 * din el.
 */
async function creeazaMagazinul(cont: string, sesiune: string | null): Promise<RezultatCreare> {
  const ciorna = citesteCiornaMagazinNou(cont);
  if (!ciornaMagazinNouCompleta(ciorna)) return { fel: "fara-ciorna" };

  const cheama = () => createBusiness({
    business_name: ciorna.nume,
    phone: ciorna.telefon,
    slug: ciorna.adresa,
    primary_color: CULOARE_IMPLICITA,
    sesiuneStripe: sesiune ?? undefined,
    firma: ciorna.firma,
  });

  let raspuns: Awaited<ReturnType<typeof createBusiness>>;
  try {
    raspuns = await cheama();
    /* Cand Stripe nu raspunde se reia AICI: retrimis la planuri, omul ar plati a doua oara. */
    for (const pauza of PAUZE_CONFIRMARE) {
      if (!("plataNeconfirmata" in raspuns && raspuns.plataNeconfirmata)) break;
      await new Promise((r) => setTimeout(r, pauza));
      raspuns = await cheama();
    }
  } catch {
    return { fel: "eroare", mesaj: "Nu am putut crea magazinul. Verifică conexiunea și încearcă din nou." };
  }

  if ("error" in raspuns && raspuns.error) {
    if ("plataNeconfirmata" in raspuns && raspuns.plataNeconfirmata) return { fel: "neconfirmat" };
    return { fel: "eroare", mesaj: raspuns.error };
  }
  const magazinNou = "businessId" in raspuns ? raspuns.businessId : undefined;
  if (!magazinNou) return { fel: "eroare", mesaj: "Nu am putut crea magazinul. Încearcă din nou." };

  stergeCiornaMagazinNou();
  /* Saltul in magazinul nou. Daca alegerea cade, magazinul exista oricum si se gaseste in lista de magazine. */
  const ales = await alegeMagazinul(magazinNou).catch(() => null);
  if (ales && "magazin" in ales) anuntaMagazinulAles(ales.magazin);
  else toast.message("Magazinul a fost creat. Îl găsești în lista de magazine.");
  return { fel: "creat" };
}

interface Proprietati {
  /** Contul logat: ciorna din browser e a lui si numai a lui. */
  cont: string;
  /** Planul unui abonament platit care inca isi asteapta magazinul, sau `null`. */
  platitDeja: string | null;
  intoarcere: Intoarcere;
}

const faraAbonare = () => () => {};

/**
 * Ciorna sta in depozitul browserului, pe care serverul nu il vede. Pana la hidratare se arata o asteptare (aceeasi
 * pe server si in browser), apoi formularul porneste direct cu datele pastrate.
 */
export function AdaugaMagazin(props: Proprietati) {
  const inBrowser = useSyncExternalStore(faraAbonare, () => true, () => false);
  if (!inBrowser) return <Asteptare text={props.intoarcere?.fel === "platit" ? "Îți creăm magazinul…" : null} />;
  return <Formular {...props} ciornaInitiala={citesteCiornaMagazinNou(props.cont)} />;
}

function Asteptare({ text }: { text: string | null }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-4 px-4 py-24 text-center" role="status">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      {text ? <p className="text-sm text-muted-foreground">{text}</p> : <span className="sr-only">Se încarcă</span>}
    </div>
  );
}

function Formular({ cont, platitDeja, intoarcere, ciornaInitiala }: Proprietati & { ciornaInitiala: Partial<CiornaMagazinNou> | null }) {
  const sesiune = intoarcere?.fel === "platit" ? intoarcere.sesiune : null;
  /* Plata e facuta: fie tocmai s-a intors de la ea, fie un abonament platit isi asteapta magazinul. */
  const platit = sesiune !== null || platitDeja !== null;
  const ciornaIntreaga = ciornaMagazinNouCompleta(ciornaInitiala);

  /*
   * Starea porneste din ciorna (o plata anulata, o fila redeschisa, intoarcerea de la plata):
   *  - dupa plata, cu ciorna intreaga: magazinul se creeaza singur;
   *  - dupa plata, fara ciorna (alt browser): doar datele, fara alta plata;
   *  - plata anulata, cu ciorna intreaga: inapoi la planuri.
   */
  const [pas, setPas] = useState<Pas>(() =>
    sesiune && ciornaIntreaga ? "creare" : intoarcere?.fel === "anulat" && ciornaIntreaga ? "plan" : "date");
  const [nume, setNume] = useState(() => ciornaInitiala?.nume ?? "");
  const [telefon, setTelefon] = useState(() => ciornaInitiala?.telefon ?? "");
  const [adresa, setAdresa] = useState(() => ciornaInitiala?.adresa ?? "");
  const [adresaAtinsa, setAdresaAtinsa] = useState(() => !!ciornaInitiala?.adresa);
  const [stareAdresa, setStareAdresa] = useState<StareAdresa>(() => (adresaDeVerificat(ciornaInitiala?.adresa) ? "checking" : "idle"));
  const [erori, setErori] = useState<{ nume?: string; telefon?: string; adresa?: string }>({});
  const [eroareCreare, setEroareCreare] = useState<string | null>(null);
  const [interval, setIntervalPlata] = useState<BillingInterval>("monthly");
  const [planInLucru, setPlanInLucru] = useState<PlanDeAles | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pornit = useRef(false);
  const plata = usePlataAbonament();

  const verificaAdresa = useCallback((valoare: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (!adresaDeVerificat(valoare)) { setStareAdresa("idle"); return; }
    setStareAdresa("checking");
    timer.current = setTimeout(async () => {
      const libera = await checkSlugAvailability(valoare).catch(() => true);
      setStareAdresa(libera ? "available" : "taken");
    }, 500);
  }, []);

  /** Ce face ecranul cu raspunsul crearii. */
  const dupaCreare = useCallback((r: RezultatCreare) => {
    if (r.fel === "creat") { deschidePanoulDeLaCapat(); return; }
    if (r.fel === "neconfirmat") { setPas("neconfirmat"); return; }
    if (r.fel === "eroare") setEroareCreare(r.mesaj);
    setPas("date");
  }, []);

  /*
   * La intrare, o singura data: dupa plata, crearea; dupa o plata anulata, vestea; iar adresa pastrata in ciorna se
   * verifica din nou (intre timp o putea lua altcineva). Starea se schimba doar din raspunsurile serverului.
   */
  useEffect(() => {
    if (pornit.current) return;
    pornit.current = true;

    if (sesiune && ciornaIntreaga) {
      void creeazaMagazinul(cont, sesiune).then((r) => dupaCreare(r));
      return;
    }
    if (intoarcere?.fel === "anulat") toast.error("Plata a fost anulată. Alege un plan ca să continui.");
    const pastrata = ciornaInitiala?.adresa;
    if (adresaDeVerificat(pastrata)) {
      checkSlugAvailability(pastrata)
        .then((libera) => setStareAdresa(libera ? "available" : "taken"))
        .catch(() => setStareAdresa("available"));
    }
  }, [cont, sesiune, ciornaIntreaga, intoarcere, ciornaInitiala, dupaCreare]);

  function schimbaNume(v: string) {
    setNume(v);
    if (erori.nume) setErori((e) => ({ ...e, nume: undefined }));
    if (!adresaAtinsa) {
      const s = slugify(v).slice(0, 50);
      setAdresa(s);
      verificaAdresa(s);
    }
  }

  function schimbaAdresa(v: string) {
    const s = v.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 50);
    setAdresa(s);
    setAdresaAtinsa(true);
    if (erori.adresa) setErori((e) => ({ ...e, adresa: undefined }));
    verificaAdresa(s);
  }

  function valideaza(): boolean {
    const e: typeof erori = {};
    const n = nume.trim();
    if (n.length < 2) e.nume = "Scrie numele magazinului (cel puțin 2 caractere).";
    else if (n.length > 100) e.nume = "Numele poate avea cel mult 100 de caractere.";
    if (!telefonValid(normalizeazaTelefon(telefon))) e.telefon = "Scrie un număr de telefon românesc, de exemplu 0722 123 456.";
    if (adresa.length < 3) e.adresa = "Adresa trebuie să aibă cel puțin 3 caractere.";
    else if (stareAdresa === "taken") e.adresa = "Adresa e deja folosită de alt magazin. Încearcă alta.";
    setErori(e);
    return Object.keys(e).length === 0;
  }

  function trimiteDatele(ev: React.FormEvent) {
    ev.preventDefault();
    if (stareAdresa === "checking" || !valideaza()) return;
    scrieCiornaMagazinNou(cont, { nume: nume.trim(), telefon: normalizeazaTelefon(telefon), adresa });
    if (platit) { pornesteCrearea(); return; }
    setPas("plan");
  }

  /** Crearea pornita de om (din formular sau din „Reîncearcă”): intai ecranul de asteptare, apoi cererea. */
  function pornesteCrearea() {
    setEroareCreare(null);
    setPas("creare");
    void creeazaMagazinul(cont, sesiune).then((r) => dupaCreare(r));
  }

  async function plateste(plan: PlanDeAles) {
    if (planInLucru) return;
    setPlanInLucru(plan);
    try {
      const pornita = await plata.asteapta({ plan, interval, return_to: "magazin-nou", magazin_nou: true });
      if (!pornita?.url) { setPlanInLucru(null); return; }
      if (pornita.firma) scrieCiornaMagazinNou(cont, { firma: pornita.firma });
      window.location.assign(pornita.url);
    } catch {
      toast.error("Nu am putut porni plata. Încearcă din nou.");
      setPlanInLucru(null);
    }
  }

  // ── Se creeaza magazinul ─────────────────────────────────────────────────────
  if (pas === "creare") return <Asteptare text="Îți creăm magazinul…" />;

  // ── Stripe n-a confirmat inca plata ──────────────────────────────────────────
  if (pas === "neconfirmat") {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16">
        <div className="rounded-2xl border border-border bg-surface p-6 text-center" role="alert">
          <h1 className="text-lg font-semibold text-foreground">Confirmăm plata</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Stripe nu ne-a confirmat încă plata. Datele magazinului sunt păstrate, nu plăti din nou. Reîncearcă peste câteva secunde.
          </p>
          <div className="mt-5">
            <ButonContinua type="button" onClick={pornesteCrearea}>Reîncearcă</ButonContinua>
          </div>
        </div>
      </div>
    );
  }

  // ── Pasul 2: planul si plata ─────────────────────────────────────────────────
  if (pas === "plan") {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        {plata.fereastra}
        <div className="mx-auto max-w-xl">
          <Pasi curent={2} />
        </div>
        <div className="text-center">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-foreground sm:text-[30px]">Alege planul magazinului nou</h1>
          <p className="mx-auto mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
            Fiecare magazin are abonamentul lui. Cel al magazinului în care ești acum rămâne neschimbat.
          </p>

          <div className="mt-6 inline-flex rounded-lg border border-border bg-muted/50 p-1" role="radiogroup" aria-label="Perioada de facturare">
            {(["monthly", "annual"] as const).map((i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={interval === i}
                onClick={() => setIntervalPlata(i)}
                disabled={planInLucru !== null}
                className={cn(
                  "flex items-center gap-2 rounded-md px-4 py-1.5 text-sm font-medium transition-colors disabled:opacity-60",
                  interval === i ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {i === "monthly" ? "Lunar" : "Anual"}
                {i === "annual" && (
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-semibold text-primary">{ANNUAL_FREE_MONTHS} luni gratis</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PLANURI_DE_ALES.map((plan) => {
            const peLuna = interval === "annual" ? getAnnualMonthlyEquivalent(plan.id) : plan.price;
            const seDuce = planInLucru === plan.id;
            const recomandat = plan.id === "premium";
            return (
              <div
                key={plan.id}
                className={cn("relative flex flex-col rounded-2xl border bg-surface p-6", recomandat ? "border-primary ring-1 ring-primary" : "border-border")}
              >
                {recomandat && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground">
                    Recomandat
                  </span>
                )}
                <h2 className="text-base font-semibold text-foreground">{plan.name}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{plan.pentru}</p>
                <p className="mt-5">
                  <span className="text-4xl font-semibold tracking-tight text-foreground">{peLuna}</span>
                  <span className="ml-1 text-sm text-muted-foreground">lei/lună</span>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {interval === "annual" ? `${getAnnualPrice(plan.id)} lei, facturat anual` : "Facturat lunar"}
                </p>
                <ul className="mt-5 flex-1 space-y-2 text-sm text-muted-foreground">
                  {[...plan.puncte, ...PUNCTE_COMUNE].map((t) => (
                    <li key={t} className="flex items-center gap-2">
                      <Check className={cn("h-4 w-4 shrink-0", recomandat ? "text-primary" : "text-foreground/50")} strokeWidth={2.5} />
                      {t}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => void plateste(plan.id)}
                  disabled={planInLucru !== null}
                  className={cn(
                    "mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50",
                    recomandat ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border border-foreground/80 bg-surface text-foreground hover:bg-muted",
                  )}
                >
                  {seDuce && <Loader2 className="h-4 w-4 animate-spin" />}
                  {seDuce ? "Te ducem la plată…" : `Alege ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>
        <p className="mt-5 text-center text-xs text-muted-foreground">
          Magazinul se creează imediat după plată. Plata se face securizat prin Stripe.
        </p>
        <LinkInapoi onClick={() => setPas("date")} />
      </div>
    );
  }

  // ── Pasul 1: datele magazinului ──────────────────────────────────────────────
  const adresaGresita = !!erori.adresa || stareAdresa === "taken";
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8 sm:px-6 sm:py-10">
      {!platit && <Pasi curent={1} />}
      <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-foreground sm:text-[30px]">Adaugă un magazin</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
        Un magazin nou, cu produsele, comenzile și abonamentul lui. Contul rămâne același, iar între magazine treci din
        cardul din capul meniului.
      </p>

      {platit && (
        <p className="mt-5 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-foreground">
          {platitDeja
            ? <>Ai un abonament <strong className="font-semibold">{PLAN_LABELS[platitDeja] ?? platitDeja}</strong> plătit, care își așteaptă magazinul. Completează datele și îl creăm pe loc.</>
            : <>Plata a fost primită. Completează datele și creăm magazinul pe loc, fără altă plată.</>}
        </p>
      )}
      {eroareCreare && (
        <p className="mt-5 rounded-xl border border-destructive/40 bg-surface px-4 py-3 text-sm text-destructive" role="alert">
          {eroareCreare}
        </p>
      )}

      <form onSubmit={trimiteDatele} noValidate className="mt-8 space-y-6">
        <div>
          <label htmlFor="magazin_nou_nume" className="mb-1.5 block text-sm font-medium text-foreground">Numele magazinului</label>
          <input
            id="magazin_nou_nume"
            type="text"
            autoComplete="organization"
            placeholder="De exemplu: Florăria Mirei"
            value={nume}
            onChange={(e) => schimbaNume(e.target.value)}
            aria-invalid={!!erori.nume}
            aria-describedby={erori.nume ? "magazin_nou_eroare_nume" : undefined}
            className={campCls(!!erori.nume)}
          />
          {erori.nume && <p id="magazin_nou_eroare_nume" className="mt-1.5 text-xs text-destructive">{erori.nume}</p>}
        </div>

        <div>
          <label htmlFor="magazin_nou_adresa" className="mb-1.5 block text-sm font-medium text-foreground">Adresa web (URL) a magazinului</label>
          <div
            className={cn(
              "flex items-center overflow-hidden rounded-lg border bg-surface transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
              adresaGresita ? "border-destructive" : "border-border",
            )}
          >
            <span className="select-none border-r border-border bg-muted/50 px-3 py-3 text-sm text-muted-foreground">edinio.com/</span>
            <input
              id="magazin_nou_adresa"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="magazinul-tau"
              value={adresa}
              onChange={(e) => schimbaAdresa(e.target.value)}
              aria-invalid={adresaGresita}
              aria-describedby="magazin_nou_stare_adresa"
              className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <span className="pr-3" aria-hidden>
              {stareAdresa === "checking" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              {stareAdresa === "available" && <Check className="h-4 w-4 text-primary" />}
              {stareAdresa === "taken" && <X className="h-4 w-4 text-destructive" />}
            </span>
          </div>
          <p id="magazin_nou_stare_adresa" className={cn("mt-1.5 text-xs", adresaGresita ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
            {erori.adresa
              ?? (stareAdresa === "taken" ? "Adresa e deja folosită de alt magazin. Încearcă alta."
                : stareAdresa === "available" ? "Adresa e liberă."
                : "Poți conecta mai târziu și un domeniu propriu, de exemplu magazinul-tau.ro.")}
          </p>
        </div>

        <div>
          <label htmlFor="magazin_nou_telefon" className="mb-1.5 block text-sm font-medium text-foreground">Telefonul magazinului</label>
          <input
            id="magazin_nou_telefon"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="0722 123 456"
            value={telefon}
            onChange={(e) => { setTelefon(e.target.value); if (erori.telefon) setErori((x) => ({ ...x, telefon: undefined })); }}
            aria-invalid={!!erori.telefon}
            aria-describedby={erori.telefon ? "magazin_nou_eroare_telefon" : undefined}
            className={campCls(!!erori.telefon)}
          />
          {erori.telefon && <p id="magazin_nou_eroare_telefon" className="mt-1.5 text-xs text-destructive">{erori.telefon}</p>}
        </div>

        <ButonContinua dezactivat={stareAdresa === "checking"}>{platit ? "Creează magazinul" : "Continuă"}</ButonContinua>
      </form>

      <Link href="/dashboard" className="mx-auto mt-4 block w-fit rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
        Renunță
      </Link>
    </div>
  );
}

const PASI = ["Datele magazinului", "Planul"] as const;

/** Unde e omul in cei doi pasi. Fara cifre in cercuri colorate: doua linii si numele pasului. */
function Pasi({ curent }: { curent: 1 | 2 }) {
  return (
    <nav aria-label="Pașii adăugării" className="mb-8 select-none">
      <p className="mb-3 text-xs font-medium text-muted-foreground">Pasul {curent} din {PASI.length}</p>
      <ol className="flex items-center gap-2">
        {PASI.map((eticheta, i) => {
          const numar = i + 1;
          const gata = curent > numar;
          const activ = curent === numar;
          return (
            <li key={eticheta} className="flex min-w-0 flex-1 flex-col gap-2" aria-current={activ ? "step" : undefined}>
              <span className={cn("h-1 rounded-full transition-colors", gata || activ ? "bg-primary" : "bg-border")} />
              <span className={cn("flex items-center gap-1 truncate text-xs", activ ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {gata && <Check className="h-3 w-3 shrink-0 text-primary" strokeWidth={3} />}
                {eticheta}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
