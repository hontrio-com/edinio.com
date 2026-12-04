"use client";

import { cn } from "@/lib/utils/cn";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, CalendarClock, Check, ClipboardCheck, ExternalLink, KeyRound, Link2, Package, RefreshCw, Send, ShoppingCart, Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { ButonDeconectare } from "@/components/dashboard/ButonDeconectare";
import { CardStatistica } from "@/components/dashboard/CardStatistica";
import { Paginatie } from "@/components/dashboard/Paginatie";
import { DoarCitireFara } from "@/components/dashboard/CalitateaMea";
import { NOTA_ADMINISTRARE_INTEGRARE } from "@/lib/integrari/nota-administrare";
import { marimeaRandului } from "@/lib/dashboard/cifra-pe-un-rand";
import {
  comenzileBaseLinker, confirmaStoculBaseLinker, conecteazaBaseLinker, deconecteazaBaseLinker, dezleagaBaseLinker,
  legaDeManaBaseLinker, legaProduseleBaseLinker, legaturileBaseLinker, numaraComenzileDeschiseBaseLinker, optiuniBaseLinker,
  salveazaSetarileBaseLinker, sincronizeazaBaseLinker, trimiteComenzileDeschiseBaseLinker,
  type OptiuniBaseLinker, type RandComandaBL, type RandLegaturaBL, type StareBaseLinker,
} from "@/lib/actions/baselinker.actions";
import { acumCatTimp, pluralRo } from "@/lib/utils/format";
import { numarCuDiez } from "@/lib/orders/numar";

export type ParteBaseLinker = "prezentare" | "produse" | "comenzi" | "setari";

const CUM_MERGE = [
  { titlu: "Tokenul îl iei din BaseLinker", text: "În BaseLinker: Contul meu > API, generează un token. Îl verificăm înainte să-l salvăm; rămâne criptat la noi." },
  { titlu: "Comenzile magazinului pleacă singure", text: "Fiecare comandă nouă ajunge în BaseLinker în cel mult un minut, cu produsele, adresa, plata și reducerile. Cele plătite online pleacă după încasare." },
  { titlu: "Factura și AWB-ul se fac în BaseLinker", text: "Cât comanda e acolo, Edinio nu emite factură sau AWB pentru ea. Starea, AWB-ul și factura se întorc în Edinio, iar clientul vede AWB-ul în contul lui." },
  { titlu: "Stocul vine din catalogul BaseLinker", text: "Produsele legate după SKU sau EAN primesc disponibilul depozitului ales. Ce s-a vândut în magazin și n-a ajuns încă la ei se scade." },
  { titlu: "Marketplace-urile se conectează acolo", text: "Cât timp stocul vine din BaseLinker, eMAG, Trendyol și celelalte se conectează în BaseLinker: vânzările lor trebuie să scadă stocul acolo." },
  { titlu: "Jurnalul API grăbește întoarcerea", text: "Pornește jurnalul (getJournalList) în setările API din BaseLinker: schimbările de stare ajung atunci în câteva minute, nu la o jumătate de oră." },
];

const TINTE: { valoare: string; nume: string }[] = [
  { valoare: "", nume: "Nu schimbă nimic" },
  { valoare: "confirmed", nume: "Confirmată" },
  { valoare: "processing", nume: "În procesare" },
  { valoare: "shipped", nume: "Expediată" },
  { valoare: "delivered", nume: "Livrată" },
  { valoare: "cancelled", nume: "Anulată" },
];

const TON_STARE: Record<string, "bun" | "rau" | "asteptare" | "neutru" | "info"> = {
  asteapta_plata: "asteptare", de_trimis: "asteptare", in_curs: "asteptare", trimisa: "bun", inchisa: "neutru",
  eroare: "rau", preluata: "neutru", anulata: "neutru",
};
const NUME_STARE: Record<string, string> = {
  asteapta_plata: "Așteaptă plata", de_trimis: "De trimis", in_curs: "Se trimite", trimisa: "Trimisă", inchisa: "Încheiată",
  eroare: "De verificat", preluata: "Preluată în Edinio", anulata: "Anulată",
};

const CAMP = "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm";

type Cu = (cheie: string, f: () => Promise<{ error: string } | { ok: true }>, reusit?: string) => Promise<boolean>;

export function BaseLinkerClient({ businessId, stare, parte }: { businessId: string; stare: StareBaseLinker; parte: ParteBaseLinker }) {
  const router = useRouter();
  const [lucrez, setLucrez] = useState<string | null>(null);
  const c = stare.config;

  const cu: Cu = async (cheie, f, reusit) => {
    setLucrez(cheie);
    try {
      const r = await f();
      if ("error" in r) { toast.error(r.error); return false; }
      if (reusit) toast.success(reusit);
      router.refresh();
      return true;
    } catch {
      toast.error("Cererea nu a ajuns. Încearcă din nou.");
      return false;
    } finally {
      setLucrez(null);
    }
  };

  if (!c.connected || c.needs_reconnect) {
    return (
      <div className="space-y-4">
        <CumMerge />
        <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
          <Conectare
            reconectare={c.needs_reconnect === true}
            disponibila={stare.disponibila}
            easysales={stare.easysalesConectat}
            lucrez={lucrez === "conectare"}
            conecteaza={(token) => cu("conectare", () => conecteazaBaseLinker(businessId, token), "Contul BaseLinker e conectat. Alege acum catalogul și stările, în Setări.")}
          />
        </DoarCitireFara>
      </div>
    );
  }

  if (parte === "produse") return <Produse businessId={businessId} stare={stare} />;
  if (parte === "comenzi") return <Comenzi businessId={businessId} />;
  if (parte === "setari") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
        <Setari businessId={businessId} stare={stare} />
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Contul BaseLinker</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Conectat {c.conectat_la ? acumCatTimp(c.conectat_la) : ""}. Deconectat, comenzile noi se procesează din Edinio, iar cele care
            n-au plecat încă se întorc în Edinio. Cele deja trimise rămân în BaseLinker; din pagina fiecăreia le poți prelua în Edinio.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ButonDeconectare
              nume="BaseLinker"
              cePierzi="Comenzile noi nu mai pleacă în BaseLinker, starea și AWB-ul comenzilor trimise nu se mai întorc, iar stocul nu se mai citește de acolo."
              pending={lucrez === "deconectare"}
              onConfirma={() => void cu("deconectare", () => deconecteazaBaseLinker(businessId), "Contul BaseLinker s-a deconectat.")}
            />
          </div>
        </Panel>
      </DoarCitireFara>
    );
  }

  /* Prezentarea. */
  const trimise = (stare.comenzi.trimisa ?? 0) + (stare.comenzi.inchisa ?? 0);
  const asteapta = (stare.comenzi.asteapta_plata ?? 0) + (stare.comenzi.de_trimis ?? 0) + (stare.comenzi.in_curs ?? 0);
  const deVerificat = stare.comenzi.eroare ?? 0;
  const cifre = [
    { label: "Comenzi trimise", value: String(trimise), icon: ShoppingCart, explicatie: "Comenzile magazinului ajunse în BaseLinker.", gol: trimise === 0 },
    { label: "În așteptare", value: String(asteapta), icon: CalendarClock, explicatie: "Comenzi care așteaptă plata sau pleacă în cel mult un minut.", gol: asteapta === 0 },
    { label: "De verificat", value: String(deVerificat), icon: AlertTriangle, explicatie: "Comenzi care n-au putut pleca sau nu mai sunt în BaseLinker. Le vezi în fila Comenzi.", gol: deVerificat === 0 },
    { label: "Produse legate", value: String(stare.legaturi), icon: Package, explicatie: "Articolele din Edinio legate de catalogul BaseLinker (după SKU, EAN sau de mână).", gol: stare.legaturi === 0 },
  ];
  const marime = marimeaRandului(cifre.map((x) => x.value));
  const neconfigurat = !c.inventory_id || !c.depozit || !c.status_nou_id;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cifre.map((x) => <CardStatistica key={x.label} label={x.label} value={x.value} icon={x.icon} empty={x.gol} explicatie={x.explicatie} marime={marime} />)}
      </div>
      {neconfigurat && (
        <Callout variant="warning" icon={AlertTriangle}>
          Alege în Setări catalogul, depozitul și starea în care intră comenzile noi. Până atunci nu pleacă nicio comandă și nu se citește stocul.
        </Callout>
      )}
      {!neconfigurat && !c.comenzi_active && (
        <Callout variant="neutral" icon={AlertTriangle}>Trimiterea comenzilor e oprită: comenzile noi se procesează din Edinio. O pornești din Setări.</Callout>
      )}
      {c.comenzi_eroare && <Callout variant="warning" icon={AlertTriangle}>{c.comenzi_eroare}</Callout>}
      {c.stoc_eroare && (
        <Callout variant="warning" icon={AlertTriangle} title="Stocul din BaseLinker nu s-a aplicat">
          {c.stoc_eroare}
          {c.stoc_de_confirmat && (
            <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE}>
              <Button type="button" size="sm" variant="outline" className="mt-2" disabled={lucrez === "stoc"}
                onClick={() => void cu("stoc", () => confirmaStoculBaseLinker(businessId), "Stocul s-a aplicat.")}>
                {lucrez === "stoc" ? "Aplic..." : "E corect, aplică stocul"}
              </Button>
            </DoarCitireFara>
          )}
        </Callout>
      )}
      {c.comenzi_active && <ComenziDeschise businessId={businessId} />}
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE}>
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">Sincronizarea</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Comenzile pleacă în fiecare minut, starea se citește la două minute, stocul la cinci.
                {c.stoc_citit_la ? ` Stocul s-a citit ${acumCatTimp(c.stoc_citit_la)}.` : ""}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={lucrez === "sincronizare" || neconfigurat}
              onClick={() => void cu("sincronizare", () => sincronizeazaBaseLinker(businessId), "Sincronizarea s-a făcut.")}>
              <RefreshCw /> {lucrez === "sincronizare" ? "Sincronizez..." : "Sincronizează acum"}
            </Button>
          </div>
        </Panel>
      </DoarCitireFara>
      <CumMerge />
    </div>
  );
}

function CumMerge() {
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Cum merge legătura cu BaseLinker</h2>
      </div>
      <ul className="mt-4 grid gap-x-10 gap-y-3.5 sm:grid-cols-2">
        {CUM_MERGE.map((p) => (
          <li key={p.titlu} className="flex gap-2.5">
            <Check className="mt-[3px] h-4 w-4 flex-shrink-0 text-primary" strokeWidth={2.5} />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium text-foreground">{p.titlu}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{p.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Conectare({ reconectare, disponibila, easysales, lucrez, conecteaza }: {
  reconectare: boolean; disponibila: boolean; easysales: boolean; lucrez: boolean; conecteaza: (token: string) => Promise<boolean>;
}) {
  const [token, setToken] = useState("");
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">{reconectare ? "Reconectează contul BaseLinker" : "Conectează contul BaseLinker"}</h2>
      </div>
      {reconectare && (
        <Callout variant="danger" icon={AlertTriangle} className="mt-3">
          BaseLinker a refuzat tokenul salvat. Comenzile noi rămân în Edinio, iar stocul nu se mai citește până pui un token bun.
        </Callout>
      )}
      {easysales && (
        <Callout variant="warning" icon={AlertTriangle} className="mt-3">
          Magazinul e conectat la easySales. Comenzile se pot procesa într-un singur loc: deconectează întâi easySales.
        </Callout>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Tokenul îl generezi în BaseLinker, la Contul meu &gt; API. Îl verificăm la BaseLinker înainte să-l salvăm.
      </p>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"
        onSubmit={(e) => { e.preventDefault(); void conecteaza(token).then((ok) => { if (ok) setToken(""); }); }}
      >
        <Field label="Tokenul API"><Input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="new-password" maxLength={200} /></Field>
        <Button type="submit" disabled={!disponibila || easysales || lucrez || token.trim().length < 16}>
          {lucrez ? "Verific tokenul..." : reconectare ? "Reconectează" : "Conectează"}
        </Button>
      </form>
      {!disponibila && <p className="mt-2 text-xs text-destructive">Integrarea BaseLinker este oprită temporar pe platformă.</p>}
      <a href="https://panel.baselinker.com/" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
        Deschide BaseLinker <ExternalLink className="h-3 w-3" />
      </a>
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE DESCHISE DE DINAINTE
   ═══════════════════════════════════════════════════════════════════════════ */

function ComenziDeschise({ businessId }: { businessId: string }) {
  const router = useRouter();
  const [zile, setZile] = useState(7);
  const [numar, setNumar] = useState<{ zile: number; cate: number } | null>(null);
  const [trimit, setTrimit] = useState(false);

  useEffect(() => {
    let viu = true;
    numaraComenzileDeschiseBaseLinker(businessId, zile).then((r) => {
      if (viu && !("error" in r)) setNumar({ zile, cate: r.cate });
    }).catch(() => {});
    return () => { viu = false; };
  }, [businessId, zile]);

  const cate = numar && numar.zile === zile ? numar.cate : null;
  if (cate === 0 && zile === 7) return null;
  const trimite = async () => {
    setTrimit(true);
    try {
      const r = await trimiteComenzileDeschiseBaseLinker(businessId, zile);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(`${pluralRo(r.trimise, "comandă pleacă", "comenzi pleacă")} în BaseLinker${r.sarite ? `; ${r.sarite} n-au putut pleca` : ""}.`);
      setNumar(null);
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setTrimit(false); }
  };

  return (
    <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE}>
      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Comenzile deschise de dinainte</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Comenzile plasate înainte de pornirea trimiterii, încă deschise, fără factură și fără AWB în Edinio, pot pleca și ele în BaseLinker.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select className={cn(CAMP, "w-44")} value={zile} onChange={(e) => setZile(Number(e.target.value))} aria-label="Din ultimele zile">
            {[3, 7, 14, 30].map((z) => <option key={z} value={z}>Din ultimele {z} zile</option>)}
          </select>
          <Button type="button" size="sm" disabled={trimit || !cate} onClick={() => void trimite()}>
            <Send /> {trimit ? "Trimit..." : cate === null ? "Număr..." : `Trimite ${pluralRo(cate, "comandă", "comenzi")}`}
          </Button>
        </div>
      </Panel>
    </DoarCitireFara>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

const PE_PAGINA_COMENZI = 30;

function Comenzi({ businessId }: { businessId: string }) {
  const [filtru, setFiltru] = useState("");
  const [pagina, setPagina] = useState(1);
  const [date, setDate] = useState<{ cheie: string; randuri: RandComandaBL[]; total: number } | null>(null);
  const cheie = `${filtru}|${pagina}`;
  const incarc = date?.cheie !== cheie;

  useEffect(() => {
    let viu = true;
    comenzileBaseLinker(businessId, filtru, pagina - 1).then((r) => {
      if (!viu) return;
      if ("error" in r) { toast.error(r.error); setDate({ cheie: `${filtru}|${pagina}`, randuri: [], total: 0 }); }
      else setDate({ cheie: `${filtru}|${pagina}`, randuri: r.randuri, total: r.total });
    }).catch(() => { if (viu) toast.error("Cererea nu a ajuns."); });
    return () => { viu = false; };
  }, [businessId, filtru, pagina]);

  const pagini = Math.max(1, Math.ceil((date?.total ?? 0) / PE_PAGINA_COMENZI));
  return (
    <Panel className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Comenzile trimise în BaseLinker</h2>
        <select className={cn(CAMP, "w-48")} value={filtru} onChange={(e) => { setFiltru(e.target.value); setPagina(1); }} aria-label="Starea trimiterii">
          <option value="">Toate</option>
          {Object.entries(NUME_STARE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="mt-4 divide-y divide-border">
        {incarc && !date && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
        {date && date.randuri.length === 0 && !incarc && <p className="py-6 text-center text-sm text-muted-foreground">Nicio comandă{filtru ? " în starea aleasă" : ""}.</p>}
        {date?.randuri.map((o) => (
          <div key={o.orderId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">{numarCuDiez(o.numar)}</span>
                <EtichetaStare ton={TON_STARE[o.stare] ?? "neutru"} marime="mic">{NUME_STARE[o.stare] ?? o.stare}</EtichetaStare>
                {o.statusBl && <EtichetaStare ton="neutru" marime="mic">La ei: {o.statusBl}</EtichetaStare>}
                <span className="text-xs text-muted-foreground"><CalendarClock className="mr-1 inline h-3 w-3" />{acumCatTimp(o.actualizatLa)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {o.blOrderId ? `Id în BaseLinker: ${o.blOrderId}. ` : ""}
                AWB: {o.awb ?? "încă nu"}. Factura: {o.factura ?? "încă nu"}.
              </p>
              {o.eroare && <p className={`mt-1 text-xs ${o.stare === "eroare" ? "text-destructive" : "text-muted-foreground"}`}>{o.eroare}</p>}
            </div>
            <a href={`/dashboard/orders/${o.orderId}`} className="shrink-0 text-xs text-primary hover:underline">Deschide comanda</a>
          </div>
        ))}
      </div>
      {date && <Paginatie pagina={pagina} pagini={pagini} laSchimbare={setPagina} seIncarca={incarc} />}
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE LEGATE
   ═══════════════════════════════════════════════════════════════════════════ */

const PE_PAGINA_LEGATURI = 50;

function Produse({ businessId, stare }: { businessId: string; stare: StareBaseLinker }) {
  const router = useRouter();
  const c = stare.config;
  const [cautare, setCautare] = useState("");
  const [cerere, setCerere] = useState({ text: "", pagina: 1, repet: 0 });
  const [date, setDate] = useState<{ cheie: string; randuri: RandLegaturaBL[]; total: number } | null>(null);
  const [lucrez, setLucrez] = useState<string | null>(null);
  const [skuEdinio, setSkuEdinio] = useState("");
  const [codBl, setCodBl] = useState("");
  const cheie = `${cerere.text}|${cerere.pagina}|${cerere.repet}`;
  const incarc = date?.cheie !== cheie;

  useEffect(() => {
    let viu = true;
    const k = `${cerere.text}|${cerere.pagina}|${cerere.repet}`;
    legaturileBaseLinker(businessId, cerere.pagina - 1, cerere.text).then((r) => {
      if (!viu) return;
      if ("error" in r) { toast.error(r.error); setDate({ cheie: k, randuri: [], total: 0 }); }
      else setDate({ cheie: k, randuri: r.randuri, total: r.total });
    }).catch(() => { if (viu) toast.error("Cererea nu a ajuns."); });
    return () => { viu = false; };
  }, [businessId, cerere]);

  const reia = () => setCerere((x) => ({ ...x, repet: x.repet + 1 }));
  const fa = async (ce: string, f: () => Promise<{ error: string } | { ok: true }>, reusit: string) => {
    setLucrez(ce);
    try {
      const r = await f();
      if ("error" in r) { toast.error(r.error); return false; }
      toast.success(reusit);
      reia();
      router.refresh();
      return true;
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); return false; } finally { setLucrez(null); }
  };
  const leaga = async () => {
    setLucrez("legare");
    try {
      const r = await legaProduseleBaseLinker(businessId);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(`${pluralRo(r.raport.legate, "articol legat", "articole legate")} din ${pluralRo(r.raport.produseLaEi, "articol", "articole")} BaseLinker.`);
      reia();
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  const raport = c.legare_raport;
  const pagini = Math.max(1, Math.ceil((date?.total ?? 0) / PE_PAGINA_LEGATURI));
  return (
    <div className="space-y-4">
      <Panel className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">Legarea după SKU și EAN</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Fiecare produs și fiecare variantă din Edinio se leagă de articolul din BaseLinker cu același SKU, apoi cu același EAN. Un cod găsit pe
              două articole nu leagă nimic. Legarea se reface singură o dată pe zi.
            </p>
            {raport && (
              <p className="mt-2 text-xs text-muted-foreground">
                Ultima legare{c.legare_la ? ` (${acumCatTimp(c.legare_la)})` : ""}: {pluralRo(raport.legate, "articol legat", "articole legate")},
                {" "}{pluralRo(raport.nepotrivite, "articol fără pereche", "articole fără pereche")}, {pluralRo(raport.ambigue, "cod găsit de mai multe ori", "coduri găsite de mai multe ori")},
                {" "}{pluralRo(raport.faraCod, "articol fără SKU și EAN", "articole fără SKU și EAN")}.
                {!raport.complet && " Catalogul lor e prea mare pentru o singură citire: legăturile vechi n-au fost curățate."}
              </p>
            )}
          </div>
          <DoarCitireFara cerinta={["integrari.administreaza", "produse.editeaza"]} nota={NOTA_ADMINISTRARE_INTEGRARE}>
            <Button type="button" size="sm" variant="outline" disabled={lucrez === "legare" || !c.inventory_id} onClick={() => void leaga()}>
              <Link2 /> {lucrez === "legare" ? "Leg..." : "Leagă acum"}
            </Button>
          </DoarCitireFara>
        </div>
        {!c.inventory_id && <Callout variant="warning" icon={AlertTriangle} className="mt-3">Alege întâi catalogul BaseLinker, în Setări.</Callout>}
        {c.stoc_eroare && <Callout variant="warning" icon={AlertTriangle} className="mt-3">{c.stoc_eroare}</Callout>}
      </Panel>

      <DoarCitireFara cerinta={["integrari.administreaza", "produse.editeaza"]} nota={NOTA_ADMINISTRARE_INTEGRARE}>
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Leagă de mână</h2>
          <p className="mt-1 text-xs text-muted-foreground">Când codurile diferă: SKU-ul articolului din Edinio și SKU-ul, EAN-ul sau id-ul articolului din BaseLinker.</p>
          <form className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            onSubmit={(e) => { e.preventDefault(); void fa("manual", () => legaDeManaBaseLinker(businessId, skuEdinio, codBl), "Articolul s-a legat.").then((ok) => { if (ok) { setSkuEdinio(""); setCodBl(""); } }); }}>
            <Field label="SKU în Edinio"><Input value={skuEdinio} onChange={(e) => setSkuEdinio(e.target.value)} maxLength={100} /></Field>
            <Field label="Codul în BaseLinker"><Input value={codBl} onChange={(e) => setCodBl(e.target.value)} maxLength={50} /></Field>
            <Button type="submit" disabled={lucrez === "manual" || !skuEdinio.trim() || !codBl.trim() || !c.inventory_id}>{lucrez === "manual" ? "Leg..." : "Leagă"}</Button>
          </form>
        </Panel>
      </DoarCitireFara>

      <Panel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">Articolele legate</h2>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setCerere({ text: cautare.trim(), pagina: 1, repet: cerere.repet }); }}>
            <Input value={cautare} onChange={(e) => setCautare(e.target.value)} placeholder="SKU, EAN sau variantă" className="h-9 w-52" maxLength={60} aria-label="Caută în legături" />
            <Button type="submit" size="sm" variant="outline">Caută</Button>
          </form>
        </div>
        <div className="mt-4 divide-y divide-border">
          {incarc && !date && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
          {date && date.randuri.length === 0 && !incarc && <p className="py-6 text-center text-sm text-muted-foreground">Niciun articol legat{cerere.text ? " cu acest cod" : ""}.</p>}
          {date?.randuri.map((l) => (
            <div key={l.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{l.produs}{l.combinatie ? `, ${l.combinatie}` : ""}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {l.sku ? `SKU ${l.sku}` : l.ean ? `EAN ${l.ean}` : `Id ${l.blVariantId || l.blProductId}`}
                  {" · "}{l.prin === "manual" ? "legat de mână" : l.prin === "ean" ? "după EAN" : "după SKU"}
                  {" · "}stoc la ei: {l.stocBl ?? "necitit"}{l.stocAplicat != null ? `, aplicat ${l.stocAplicat}` : ""}
                </p>
              </div>
              <DoarCitireFara cerinta={["integrari.administreaza", "produse.editeaza"]} nota={NOTA_ADMINISTRARE_INTEGRARE}>
                <Button type="button" size="sm" variant="ghost" disabled={lucrez === l.id}
                  onClick={() => void fa(l.id, () => dezleagaBaseLinker(businessId, l.id), l.prin === "manual" ? "Legătura s-a scos." : "Legătura s-a scos; revine la următoarea legare dacă codurile se potrivesc încă.")}>
                  <Unlink /> Dezleagă
                </Button>
              </DoarCitireFara>
            </div>
          ))}
        </div>
        {date && <Paginatie pagina={cerere.pagina} pagini={pagini} laSchimbare={(p) => setCerere((x) => ({ ...x, pagina: p }))} seIncarca={incarc} />}
      </Panel>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SETARILE
   ═══════════════════════════════════════════════════════════════════════════ */

function Setari({ businessId, stare }: { businessId: string; stare: StareBaseLinker }) {
  const [optiuni, setOptiuni] = useState<OptiuniBaseLinker | null>(null);
  const [eroare, setEroare] = useState<string | null>(null);
  const [incercare, setIncercare] = useState(0);

  useEffect(() => {
    let viu = true;
    optiuniBaseLinker(businessId).then((r) => {
      if (!viu) return;
      if ("error" in r) setEroare(r.error); else setOptiuni(r.optiuni);
    }).catch(() => { if (viu) setEroare("Cererea nu a ajuns."); });
    return () => { viu = false; };
  }, [businessId, incercare]);

  if (eroare) {
    return (
      <Callout variant="danger" icon={AlertTriangle}>
        {eroare}
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => { setEroare(null); setIncercare((x) => x + 1); }}>
          <RefreshCw /> Reîncearcă
        </Button>
      </Callout>
    );
  }
  if (!optiuni) return <Panel className="p-5"><p className="text-sm text-muted-foreground">Citesc cataloagele și stările din BaseLinker...</p></Panel>;
  return <FormularSetari businessId={businessId} stare={stare} optiuni={optiuni} />;
}

function FormularSetari({ businessId, stare, optiuni }: { businessId: string; stare: StareBaseLinker; optiuni: OptiuniBaseLinker }) {
  const router = useRouter();
  const c = stare.config;
  const [f, setF] = useState(() => {
    const catalog = c.inventory_id ?? optiuni.cataloage[0]?.id ?? 0;
    const cat = optiuni.cataloage.find((x) => x.id === catalog);
    return {
      inventory_id: catalog,
      depozit: c.depozit ?? cat?.implicit ?? optiuni.depozite.find((d) => d.implicit)?.cheie ?? optiuni.depozite[0]?.cheie ?? "",
      sursa_id: c.sursa_id ? String(c.sursa_id) : "",
      status_nou_id: String(c.status_nou_id ?? optiuni.propuneri.statusNou ?? ""),
      status_anulare_id: c.status_anulare_id ? String(c.status_anulare_id) : optiuni.propuneri.statusAnulare ? String(optiuni.propuneri.statusAnulare) : "",
      harta: { ...(Object.keys(c.harta_stari).length ? c.harta_stari : optiuni.propuneri.harta) } as Record<string, string>,
      comenzi_active: c.comenzi_active,
      stoc_activ: c.stoc_activ,
    };
  });
  const [salvez, setSalvez] = useState(false);
  const catalog = optiuni.cataloage.find((x) => x.id === f.inventory_id);
  const depozite = optiuni.depozite.filter((d) => !catalog || catalog.depozite.length === 0 || catalog.depozite.includes(d.cheie));
  const blocatStoc = stare.canaleDirecte.length > 0;

  const salveaza = async () => {
    setSalvez(true);
    try {
      const r = await salveazaSetarileBaseLinker(businessId, {
        inventory_id: f.inventory_id, depozit: f.depozit, sursa_id: f.sursa_id ? Number(f.sursa_id) : null,
        status_nou_id: Number(f.status_nou_id), status_anulare_id: f.status_anulare_id ? Number(f.status_anulare_id) : null,
        harta_stari: Object.fromEntries(Object.entries(f.harta).filter(([, v]) => !!v)), comenzi_active: f.comenzi_active, stoc_activ: f.stoc_activ,
      });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.intoarse ? `Setările s-au salvat. ${pluralRo(r.intoarse, "comandă netrimisă se procesează", "comenzi netrimise se procesează")} acum din Edinio.` : "Setările s-au salvat.");
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };

  return (
    <div className="space-y-4">
      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Catalogul și depozitul</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Catalogul BaseLinker" hint="De aici se leagă produsele și se citește stocul. Schimbat, legăturile se refac.">
            <select className={CAMP} value={f.inventory_id} onChange={(e) => {
              const id = Number(e.target.value);
              const cat = optiuni.cataloage.find((x) => x.id === id);
              setF({ ...f, inventory_id: id, depozit: cat?.implicit ?? cat?.depozite[0] ?? f.depozit });
            }}>
              {optiuni.cataloage.map((x) => <option key={x.id} value={x.id}>{x.nume}</option>)}
            </select>
          </Field>
          <Field label="Depozitul" hint="Stocul se citește din el, iar comenzile trimise scad stocul tot din el.">
            <select className={CAMP} value={f.depozit} onChange={(e) => setF({ ...f, depozit: e.target.value })}>
              {depozite.map((d) => <option key={d.cheie} value={d.cheie}>{d.nume}</option>)}
            </select>
          </Field>
        </div>
        {catalog && !catalog.rezervari && (
          <p className="mt-3 text-xs text-muted-foreground">Catalogul nu are rezervări pornite: verifică în BaseLinker că stocul scade când intră o comandă din sursa aleasă.</p>
        )}
      </Panel>

      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Comenzile</h2>
        <label className="mt-4 flex items-start justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-medium text-foreground">Trimite comenzile magazinului în BaseLinker</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">Oprită, comenzile noi se procesează din Edinio, iar cele care n-au plecat încă se întorc în Edinio.</span>
          </span>
          <Switch checked={f.comenzi_active} onCheckedChange={(v) => setF({ ...f, comenzi_active: v === true })} aria-label="Trimite comenzile în BaseLinker" />
        </label>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Field label="Starea comenzilor noi">
            <select className={CAMP} value={f.status_nou_id} onChange={(e) => setF({ ...f, status_nou_id: e.target.value })}>
              <option value="">Alege starea</option>
              {optiuni.stari.map((x) => <option key={x.id} value={x.id}>{x.nume}</option>)}
            </select>
          </Field>
          <Field label="Starea de anulare" hint="Folosită de „Anulează în BaseLinker” și de „Preia în Edinio”.">
            <select className={CAMP} value={f.status_anulare_id} onChange={(e) => setF({ ...f, status_anulare_id: e.target.value })}>
              <option value="">Fără (anulezi tu acolo)</option>
              {optiuni.stari.map((x) => <option key={x.id} value={x.id}>{x.nume}</option>)}
            </select>
          </Field>
          <Field label="Sursa comenzilor" hint="O sursă proprie din BaseLinker, ca să le recunoști ușor.">
            <select className={CAMP} value={f.sursa_id} onChange={(e) => setF({ ...f, sursa_id: e.target.value })}>
              <option value="">Sursa implicită</option>
              {optiuni.surse.map((x) => <option key={x.id} value={x.id}>{x.nume}</option>)}
            </select>
          </Field>
        </div>
      </Panel>

      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Ce înseamnă stările lor în Edinio</h2>
        <p className="mt-1 text-xs text-muted-foreground">Când o comandă trece în BaseLinker într-o stare de aici, comanda din Edinio trece în starea aleasă. Starea nu coboară niciodată.</p>
        <div className="mt-4 divide-y divide-border">
          {optiuni.stari.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm text-foreground">{x.nume}</span>
              <select className={cn(CAMP, "w-48")} value={f.harta[String(x.id)] ?? ""} aria-label={`În Edinio, pentru ${x.nume}`}
                onChange={(e) => setF({ ...f, harta: { ...f.harta, [String(x.id)]: e.target.value } })}>
                {TINTE.map((t) => <option key={t.valoare} value={t.valoare}>{t.nume}</option>)}
              </select>
            </div>
          ))}
        </div>
      </Panel>

      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-foreground">Stocul</h2>
        <label className="mt-4 flex items-start justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-medium text-foreground">Ia stocul produselor legate din BaseLinker</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">La cinci minute, din depozitul ales. Scăderile trec pe loc; o creștere după o vânzare recentă așteaptă o trecere.</span>
          </span>
          <Switch checked={f.stoc_activ} disabled={blocatStoc && !f.stoc_activ} onCheckedChange={(v) => setF({ ...f, stoc_activ: v === true })} aria-label="Ia stocul din BaseLinker" />
        </label>
        {blocatStoc && (
          <Callout variant="warning" icon={AlertTriangle} className="mt-3">
            {stare.canaleDirecte.join(", ")} {stare.canaleDirecte.length === 1 ? "vinde" : "vând"} direct din Edinio. Vânzările de acolo nu ajung în BaseLinker,
            deci stocul nu se poate lua de acolo: conectează marketplace-urile în BaseLinker sau lasă stocul în Edinio.
          </Callout>
        )}
      </Panel>

      <div className="flex justify-end">
        <Button type="button" disabled={salvez || !f.status_nou_id || !f.depozit} onClick={() => void salveaza()}>{salvez ? "Salvez..." : "Salvează setările"}</Button>
      </div>
    </div>
  );
}
