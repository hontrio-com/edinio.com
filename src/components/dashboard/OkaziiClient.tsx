"use client";

import { cn } from "@/lib/utils/cn";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, CalendarClock, Check, ClipboardCheck, Copy, ExternalLink, Eye, KeyRound, Package, RefreshCw,
  ShoppingCart,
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
  conecteazaOkazii, deconecteazaOkazii, dezvaluieAdresaFeeduluiOkazii, getComenziOkazii, listaProduseOkazii,
  pornesteFeedulOkazii, reiaComandaOkazii, rotesteCheiaFeeduluiOkazii, salveazaSetariOkazii, setareProduseOkazii,
  verificaProduseleOkazii, citesteAdresaRidicareOkazii, salveazaAdresaRidicareOkazii,
  type RandComandaOkazii, type RandProdusOkazii, type RezumatProduseOkazii, type StareOkazii,
} from "@/lib/actions/okazii.actions";
import { TERMENE_LIVRARE, ZILE_RETUR_PERMISE, type SetariFeedOkazii } from "@/lib/okazii/types";
import { acumCatTimp, pluralRo } from "@/lib/utils/format";

export type ParteOkazii = "prezentare" | "produse" | "comenzi" | "feed" | "setari";

/** Ce face legatura, in patru randuri. Doua lucruri NU se fac din Edinio: le spunem limpede. */
const INAINTE_DE_A_INCEPE = [
  {
    titlu: "Produsele pleacă printr-un feed",
    text: "Okazii citește singur, de la o adresă a ta, produsele, prețurile și stocul, la intervalul pe care îl alegi în contul Okazii (Import produse, Import automat).",
  },
  {
    titlu: "Comenzile intră singure",
    text: "Le citim prin API-ul Okazii cu cheia ta, scădem stocul și le vezi în Comenzi, cu eticheta Okazii.ro.",
  },
  {
    titlu: "AWB-ul și factura pleacă automat",
    text: "Cele emise din Edinio ajung la Okazii fără să mai faci nimic. La plata cu cardul, AWB-ul e obligatoriu la ei.",
  },
  {
    titlu: "Confirmarea și anularea rămân la Okazii",
    text: "API-ul lor nu le are. Le faci în contul Okazii, iar noi citim starea comenzii de acolo.",
  },
];

export function OkaziiClient({ businessId, stare, parte }: { businessId: string; stare: StareOkazii; parte: ParteOkazii }) {
  const router = useRouter();
  const [lucrez, setLucrez] = useState<string | null>(null);
  const c = stare.config;

  const cu = async (cheie: string, f: () => Promise<{ error?: string } | { ok: true }>) => {
    setLucrez(cheie);
    try {
      const r = await f();
      if ("error" in r && r.error) { toast.error(r.error); return false; }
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
        <InainteDeAIncepe />
        <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
          <Conectare
            reconectare={c.needs_reconnect === true}
            disponibila={stare.disponibila}
            lucrez={lucrez === "conectare"}
            conecteaza={(cheie) => cu("conectare", () => conecteazaOkazii(businessId, cheie))}
          />
        </DoarCitireFara>
      </div>
    );
  }

  if (parte === "produse") return <Produse businessId={businessId} modul={c.mod_includere} />;
  if (parte === "comenzi") return <Comenzi businessId={businessId} />;
  if (parte === "feed") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
        <Feed businessId={businessId} stare={stare} lucrez={lucrez} cu={cu} />
      </DoarCitireFara>
    );
  }
  if (parte === "setari") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
        <Setari businessId={businessId} stare={stare} />
        <AdresaRidicare businessId={businessId} />
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Contul Okazii</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Conectat {c.conectat_la ? acumCatTimp(c.conectat_la) : ""}. Deconectat, Edinio nu mai citește comenzile, iar feedul răspunde
            „negăsit” (Okazii păstrează produsele de ieri, nu le șterge).
          </p>
          <div className="mt-4">
            <ButonDeconectare
              nume="Okazii.ro"
              cePierzi="Comenzile noi nu mai intră în Edinio, AWB-urile și facturile nu mai pleacă la Okazii, iar feedul se oprește."
              pending={lucrez === "deconectare"}
              onConfirma={() => void cu("deconectare", () => deconecteazaOkazii(businessId))}
            />
          </div>
        </Panel>
      </DoarCitireFara>
    );
  }

  /* Prezentarea. */
  const cifre = [
    /* Pe „toate produsele active”, alegerea care conteaza e ce s-a SCOS; bifatele nu mai spun nimic acolo. */
    c.mod_includere === "toate"
      ? { label: "Scoase din feed", value: String(stare.scoase), icon: Package, explicatie: "Pe „toate produsele active”, pleacă toate cele active, în afară de acestea. Le scoți din fila Produse.", gol: stare.scoase === 0 }
      : { label: "Produse alese", value: String(stare.alese), icon: Package, explicatie: "Produsele bifate pentru Okazii: numai ele pleacă în feed.", gol: stare.alese === 0 },
    { label: "În ultimul feed", value: c.feed_articole != null ? String(c.feed_articole) : "-", icon: ClipboardCheck, explicatie: "Câte produse (și variante) a avut feedul ultima dată când l-a citit Okazii. „-” înseamnă că nu l-a citit încă.", gol: !c.feed_articole },
    { label: "Comenzi Okazii", value: String(stare.comenziTotal), icon: ShoppingCart, explicatie: "Toate comenzile Okazii aduse în Edinio.", gol: stare.comenziTotal === 0 },
    { label: "Cu probleme", value: String(stare.comenziProblema), icon: AlertTriangle, explicatie: "Comenzi care n-au intrat întregi (o linie fără produs în catalog, monedă necitită). Le vezi în fila Comenzi.", gol: stare.comenziProblema === 0 },
  ];
  const marime = marimeaRandului(cifre.map((x) => x.value));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cifre.map((x) => (
          <CardStatistica key={x.label} label={x.label} value={x.value} icon={x.icon} empty={x.gol} explicatie={x.explicatie} marime={marime} />
        ))}
      </div>
      {!c.feed_activ && (
        <Callout variant="warning" icon={AlertTriangle}>
          Feedul e oprit: Okazii nu primește produse. Pornește-l din fila Feed și pune adresa lui în contul Okazii.
        </Callout>
      )}
      {c.comenzi_eroare && (
        <Callout variant="warning" icon={AlertTriangle}>Ultima citire a comenzilor: {c.comenzi_eroare}</Callout>
      )}
      <InainteDeAIncepe />
    </div>
  );
}

function InainteDeAIncepe() {
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Cum merge legătura cu Okazii</h2>
      </div>
      <ul className="mt-4 grid gap-x-10 gap-y-3.5 sm:grid-cols-2">
        {INAINTE_DE_A_INCEPE.map((p) => (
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

function Conectare({ reconectare, disponibila, lucrez, conecteaza }: {
  reconectare: boolean; disponibila: boolean; lucrez: boolean; conecteaza: (cheie: string) => Promise<boolean>;
}) {
  const [cheie, setCheie] = useState("");
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">{reconectare ? "Reconectează contul Okazii" : "Conectează contul Okazii"}</h2>
      </div>
      {reconectare && (
        <Callout variant="danger" icon={AlertTriangle} className="mt-3">
          Okazii a refuzat cheia API salvată. Comenzile nu se mai citesc până pui o cheie bună.
        </Callout>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Cheia API o generezi în Okazii, la Contul meu, Setări API. Copiaz-o fără cuvântul „Bearer”. O verificăm la Okazii
        înainte să o salvăm.
      </p>
      <form
        className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => { e.preventDefault(); void conecteaza(cheie).then((ok) => { if (ok) setCheie(""); }); }}
      >
        <Field label="Cheia API Okazii" className="min-w-0 flex-1">
          <Input type="password" value={cheie} onChange={(e) => setCheie(e.target.value)} placeholder="Lipește cheia aici" maxLength={300} />
        </Field>
        <Button type="submit" disabled={!disponibila || lucrez || cheie.trim().length < 16}>
          {lucrez ? "Verific cheia..." : reconectare ? "Reconectează" : "Conectează"}
        </Button>
      </form>
      {!disponibila && <p className="mt-2 text-xs text-destructive">Integrarea Okazii este oprită temporar pe platformă.</p>}
      <a
        href="https://www.okazii.ro/contul-meu/setari/api/" target="_blank" rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        Deschide Setări API în Okazii <ExternalLink className="h-3 w-3" />
      </a>
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   FEEDUL
   ═══════════════════════════════════════════════════════════════════════════ */

function Feed({ businessId, stare, lucrez, cu }: {
  businessId: string; stare: StareOkazii; lucrez: string | null;
  cu: (cheie: string, f: () => Promise<{ error?: string } | { ok: true }>) => Promise<boolean>;
}) {
  const c = stare.config;
  const [adresa, setAdresa] = useState<string | null>(null);
  const [aduc, setAduc] = useState(false);

  const arata = async () => {
    setAduc(true);
    try {
      const r = await dezvaluieAdresaFeeduluiOkazii(businessId);
      if ("error" in r) toast.error(r.error);
      else setAdresa(r.adresa);
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setAduc(false); }
  };
  const copiaza = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success("Adresa feedului a fost copiată."); } catch { toast.error("Nu am putut copia. Selectează adresa și copiaz-o de mână."); }
  };

  return (
    <div className="space-y-4">
      <Panel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Feedul de produse</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {c.feed_citit_la ? `Citit ultima dată ${acumCatTimp(c.feed_citit_la)}, cu ${pluralRo(c.feed_articole ?? 0, "produs", "produse")}.` : "Okazii nu l-a citit încă."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{c.feed_activ ? "Pornit" : "Oprit"}</span>
            <Switch
              checked={c.feed_activ}
              disabled={lucrez === "feed"}
              onCheckedChange={(v) => void cu("feed", () => pornesteFeedulOkazii(businessId, v === true))}
              aria-label="Pornește feedul Okazii"
            />
          </div>
        </div>
        {c.feed_articole === 0 && c.feed_citit_la && (
          <Callout variant="warning" icon={AlertTriangle} className="mt-3">
            La ultima citire feedul n-avea niciun produs eligibil. Ca să nu se șteargă catalogul de la Okazii, am răspuns
            „indisponibil”, iar Okazii a păstrat produsele de dinainte. Verifică fila Produse.
          </Callout>
        )}
        <div className="mt-4 space-y-2">
          <p className="text-xs font-medium text-foreground">Adresa feedului</p>
          {adresa ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input readOnly value={adresa} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={() => void copiaza(adresa)}><Copy className="h-4 w-4" />Copiază</Button>
            </div>
          ) : (
            <Button type="button" variant="outline" disabled={aduc || !stare.config.areFeed} onClick={() => void arata()}>
              <Eye className="h-4 w-4" />{aduc ? "Aduc adresa..." : "Arată adresa"}
            </Button>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Pune adresa în Okazii, la Import produse, Import automat, „Feed URL”, apoi alege livrarea, plata și frecvența
            actualizării. Bifează și „Elimină din Okazii produsele care nu apar în feed”: așa ies de la vânzare produsele
            fără stoc. Adresa conține o cheie: nu o pune în locuri publice.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button" variant="outline" size="sm" disabled={lucrez === "roteste"}
            onClick={() => void cu("roteste", async () => {
              const r = await rotesteCheiaFeeduluiOkazii(businessId);
              if ("ok" in r) setAdresa(r.adresa);
              return r;
            })}
          >
            <RefreshCw className="h-4 w-4" />Schimbă cheia feedului
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Cu o cheie nouă, adresa veche nu mai merge: pune-o pe cea nouă în contul Okazii.
        </p>
      </Panel>
      <Callout variant="info">
        După primul import, asociază în Okazii categoriile din feed cu cele din catalogul lor (Administrare catalog,
        Categorii feed), apoi pornește o actualizare. Produsele intră la vânzare abia după asociere.
      </Callout>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SETARILE FEEDULUI
   ═══════════════════════════════════════════════════════════════════════════ */

const NUME_STARE: Record<number, string> = { 1: "Nou", 2: "Folosit", 4: "Recondiționat", 5: "Aproape nou", 6: "Deteriorat" };

function Setari({ businessId, stare }: { businessId: string; stare: StareOkazii }) {
  const router = useRouter();
  const c = stare.config;
  const [mod, setMod] = useState(c.mod_includere);
  const [fel, setFel] = useState(c.strategie_pret.fel);
  const [valoare, setValoare] = useState(String(c.strategie_pret.valoare));
  const [siguranta, setSiguranta] = useState(String(c.safety_stock));
  const [maxim, setMaxim] = useState(String(c.cantitate_maxima));
  const [s, setS] = useState<SetariFeedOkazii>(c.setari);
  const [factureaza, setFactureaza] = useState(c.factureaza_clientul);
  const [salvez, setSalvez] = useState(false);

  const salveaza = async () => {
    setSalvez(true);
    try {
      const r = await salveazaSetariOkazii(businessId, {
        mod_includere: mod, strategie_pret: { fel, valoare: Number(valoare.replace(",", ".")) || 0 },
        safety_stock: Number(siguranta) || 0, cantitate_maxima: Number(maxim) || 100, setari: s, factureaza_clientul: factureaza,
      });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success("Setările s-au salvat. Okazii le preia la următoarea citire a feedului.");
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };

  const camp = "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm";
  return (
    <Panel className="p-5">
      <h2 className="text-sm font-semibold text-foreground">Ce pleacă pe Okazii, și cum</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Produsele din feed">
          <select className={camp} value={mod} onChange={(e) => setMod(e.target.value === "toate" ? "toate" : "alese")}>
            <option value="alese">Doar produsele alese de mine</option>
            <option value="toate">Toate produsele active</option>
          </select>
        </Field>
        <Field label="Prețul pe Okazii" hint="Ajustarea se aplică peste prețul din magazin, de exemplu ca să acopere comisionul.">
          <div className="flex gap-2">
            <select className={cn(camp, "w-40")} value={fel} onChange={(e) => setFel(e.target.value as typeof fel)}>
              <option value="identic">Ca în magazin</option>
              <option value="procent">Plus procent</option>
              <option value="fix">Plus sumă fixă</option>
            </select>
            {fel !== "identic" && <Input inputMode="decimal" value={valoare} onChange={(e) => setValoare(e.target.value)} className="w-28" />}
          </div>
        </Field>
        <Field label="Stoc de siguranță" hint="Atâtea bucăți rămân rezervate pentru magazinul tău și nu apar pe Okazii.">
          <Input inputMode="numeric" value={siguranta} onChange={(e) => setSiguranta(e.target.value)} />
        </Field>
        <Field label="Cantitatea maximă pe produs" hint="Manualul lor XML cere cel mult 100. Cine are mai mult apare cu 100.">
          <Input inputMode="numeric" value={maxim} onChange={(e) => setMaxim(e.target.value)} />
        </Field>
        <Field label="Starea produselor">
          <select className={camp} value={s.stare} onChange={(e) => setS({ ...s, stare: Number(e.target.value) as SetariFeedOkazii["stare"] })}>
            {Object.entries(NUME_STARE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Termen de expediere" hint="Zile lucrătoare de la comandă până predai coletul.">
          <select className={camp} value={s.livrare.termen} onChange={(e) => setS({ ...s, livrare: { ...s.livrare, termen: Number(e.target.value) as SetariFeedOkazii["livrare"]["termen"] } })}>
            {TERMENE_LIVRARE.map((z) => <option key={z} value={z}>{z === 0 ? "Imediat" : pluralRo(z, "zi", "zile")}</option>)}
          </select>
        </Field>
        <Field label="Zile pentru retur" hint="Legea cere cel puțin 14 zile la vânzarea online; Okazii primește 15, 30 sau 60.">
          <select className={camp} value={s.retur.zile} onChange={(e) => setS({ ...s, retur: { ...s.retur, zile: Number(e.target.value) as SetariFeedOkazii["retur"]["zile"] } })}>
            {ZILE_RETUR_PERMISE.map((z) => <option key={z} value={z}>{z} zile</option>)}
          </select>
        </Field>
        <Field label="Cine plătește returul">
          <select className={camp} value={s.retur.cost} onChange={(e) => setS({ ...s, retur: { ...s.retur, cost: Number(e.target.value) === 1 ? 1 : 2 } })}>
            <option value={2}>Cumpărătorul</option>
            <option value={1}>Eu, vânzătorul</option>
          </select>
        </Field>
      </div>
      <div className="mt-4 space-y-3 border-t border-border pt-4">
        <RandComutator
          titlu="Trimite plata și livrarea din Edinio"
          text="Oprit, Okazii folosește ce ai ales în contul tău la import (recomandat: acolo alegi și curierii cu tarifele lor)."
          pornit={s.trimite_plata_livrare}
          schimba={(v) => setS({ ...s, trimite_plata_livrare: v })}
        />
        {s.trimite_plata_livrare && (
          <div className="grid gap-3 pl-1 sm:grid-cols-3">
            <RandComutator titlu="Ramburs" pornit={s.plata.ramburs} schimba={(v) => setS({ ...s, plata: { ...s.plata, ramburs: v } })} />
            <RandComutator titlu="Plată în avans" pornit={s.plata.avans} schimba={(v) => setS({ ...s, plata: { ...s.plata, avans: v } })} />
            <RandComutator titlu="Predare personală" pornit={s.livrare.personal} schimba={(v) => setS({ ...s, livrare: { ...s.livrare, personal: v }, plata: { ...s.plata, personal: v } })} />
          </div>
        )}
        <RandComutator
          titlu="Edinio emite automat factura comenzilor Okazii"
          text="Prin casa ta de facturare, ca la comenzile din magazin. Oprit, o emiți tu; oricum, factura emisă pe comandă pleacă automat la Okazii."
          pornit={factureaza}
          schimba={setFactureaza}
        />
      </div>
      <div className="mt-5">
        <Button type="button" onClick={() => void salveaza()} disabled={salvez}>{salvez ? "Salvez..." : "Salvează setările"}</Button>
      </div>
    </Panel>
  );
}

function RandComutator({ titlu, text, pornit, schimba }: { titlu: string; text?: string; pornit: boolean; schimba: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-foreground">{titlu}</span>
        {text && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{text}</span>}
      </span>
      <Switch checked={pornit} onCheckedChange={(v) => schimba(v === true)} aria-label={titlu} />
    </label>
  );
}

function AdresaRidicare({ businessId }: { businessId: string }) {
  const [a, setA] = useState<Record<string, string> | null>(null);
  const [eroare, setEroare] = useState<string | null>(null);
  const [salvez, setSalvez] = useState(false);
  useEffect(() => {
    let viu = true;
    citesteAdresaRidicareOkazii(businessId).then((r) => {
      if (!viu) return;
      if ("error" in r) setEroare(r.error);
      else setA(Object.fromEntries(Object.entries(r.adresa).map(([k, v]) => [k, v == null ? "" : String(v)])));
    }).catch(() => viu && setEroare("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId]);

  const salveaza = async () => {
    if (!a) return;
    setSalvez(true);
    try {
      const r = await salveazaAdresaRidicareOkazii(businessId, a);
      if ("error" in r) toast.error(r.error); else toast.success("Adresa de ridicare s-a salvat la Okazii.");
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };
  const campuri: [string, string][] = [
    ["company", "Firmă"], ["firstname", "Prenume"], ["lastname", "Nume"], ["phone", "Telefon"], ["email", "E-mail"],
    ["countyCode", "Cod județ (ex. B, CJ)"], ["city", "Oraș"], ["zip", "Cod poștal"], ["street", "Stradă"], ["streetNo", "Număr"],
  ];
  return (
    <Panel className="p-5">
      <h2 className="text-sm font-semibold text-foreground">Adresa de ridicare (livrarea prin Okazii)</h2>
      <p className="mt-1 text-xs text-muted-foreground">De aici ridică curierul coletele comenzilor cu livrare prin Okazii. Se salvează direct în contul tău Okazii.</p>
      {eroare && <p className="mt-3 text-xs text-destructive">{eroare}</p>}
      {a && (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {campuri.map(([k, eticheta]) => (
              <Field key={k} label={eticheta}>
                <Input value={a[k] ?? ""} onChange={(e) => setA({ ...a, [k]: e.target.value })} maxLength={200} />
              </Field>
            ))}
          </div>
          <Button type="button" className="mt-4" variant="outline" onClick={() => void salveaza()} disabled={salvez}>
            {salvez ? "Salvez..." : "Salvează adresa la Okazii"}
          </Button>
        </>
      )}
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE
   ═══════════════════════════════════════════════════════════════════════════ */

function Produse({ businessId, modul }: { businessId: string; modul: "toate" | "alese" }) {
  const [pagina, setPagina] = useState(1);
  const [cautare, setCautare] = useState("");
  const [cautat, setCautat] = useState("");
  const [date, setDate] = useState<{ produse: RandProdusOkazii[]; pagini: number; total: number } | null>(null);
  const [rezumat, setRezumat] = useState<RezumatProduseOkazii | null>(null);
  const [lucrez, setLucrez] = useState<string | null>(null);
  /* „Se incarca” se socoteste din cererea pentru care a venit ultimul raspuns, nu se scrie din efect. */
  const cerere = `${businessId}|${pagina}|${cautat}`;
  const [raspunsPentru, setRaspunsPentru] = useState<string | null>(null);
  const incarc = raspunsPentru !== cerere;

  useEffect(() => {
    let viu = true;
    listaProduseOkazii(businessId, { pagina, cautare: cautat }).then((r) => {
      if (!viu) return;
      if ("error" in r) toast.error(r.error);
      else setDate({ produse: r.produse, pagini: r.pagini, total: r.total });
    }).catch(() => { if (viu) toast.error("Cererea nu a ajuns."); }).finally(() => { if (viu) setRaspunsPentru(cerere); });
    return () => { viu = false; };
  }, [businessId, pagina, cautat, cerere]);

  const schimba = async (id: string, inclus: boolean) => {
    setLucrez(id);
    try {
      const r = await setareProduseOkazii(businessId, [id], inclus);
      if ("error" in r) { toast.error(r.error); return; }
      setDate((d) => d && { ...d, produse: d.produse.map((p) => (p.id === id ? { ...p, inclus } : p)) });
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  const verifica = async () => {
    setLucrez("verifica");
    try {
      const r = await verificaProduseleOkazii(businessId);
      if ("error" in r) toast.error(r.error); else setRezumat(r.rezumat);
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  return (
    <div className="space-y-4">
      <Panel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Verificarea catalogului</h2>
            <p className="mt-1 text-xs text-muted-foreground">Aceeași regulă ca feedul: ce pleacă, și de ce nu pleacă restul.</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={lucrez === "verifica"} onClick={() => void verifica()}>
            {lucrez === "verifica" ? "Verific..." : "Verifică tot catalogul"}
          </Button>
        </div>
        {rezumat && (
          <div className="mt-4 space-y-3 text-sm">
            <p className="text-foreground">
              {pluralRo(rezumat.cuArticole, "produs pleacă", "produse pleacă")} ({pluralRo(rezumat.articole, "articol", "articole")} cu variantele),
              din {pluralRo(rezumat.incluse, "produs ales", "produse alese")}. {rezumat.faraStoc > 0 ? `${rezumat.faraStoc} fără stoc acum.` : ""}
              {rezumat.partial ? " Catalogul e foarte mare: cifrele sunt pe primele 20.000 de produse." : ""}
            </p>
            {rezumat.probleme.length > 0 && (
              <ul className="space-y-1.5">
                {rezumat.probleme.map((p) => (
                  <li key={p.cod} className="flex gap-2 text-xs">
                    <EtichetaStare ton={p.nivel === "eroare" ? "rau" : p.nivel === "avertisment" ? "asteptare" : "neutru"} marime="mic">{p.produse}</EtichetaStare>
                    <span className="text-muted-foreground">{p.mesaj}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Panel>
      <Panel className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-foreground">Produsele {modul === "toate" ? "(pleacă toate cele active, în afară de cele scoase)" : "(pleacă doar cele bifate)"}</h2>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setPagina(1); setCautat(cautare); }}>
            <Input value={cautare} onChange={(e) => setCautare(e.target.value)} placeholder="Caută după nume" className="w-56" />
            <Button type="submit" variant="outline">Caută</Button>
          </form>
        </div>
        <div className="mt-4 divide-y divide-border">
          {incarc && !date && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
          {date?.produse.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Niciun produs activ{cautat ? " pentru căutarea asta" : ""}.</p>}
          {date?.produse.map((p) => {
            const erori = p.probleme.filter((x) => x.nivel === "eroare");
            const alte = p.probleme.filter((x) => x.nivel !== "eroare");
            return (
              <div key={p.id} className="flex items-start gap-3 py-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {p.poza ? <img src={p.poza} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover ring-1 ring-border" /> : <div className="h-10 w-10 shrink-0 rounded-md bg-muted" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{p.nume}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {!p.inclus ? "Nu pleacă pe Okazii." : p.articole > 0 ? `Pleacă: ${pluralRo(p.articole, "articol", "articole")}.` : "Nu pleacă acum."}
                  </p>
                  {p.inclus && [...erori, ...alte].slice(0, 3).map((x, i) => (
                    <p key={i} className={`mt-0.5 text-xs ${x.nivel === "eroare" ? "text-destructive" : "text-muted-foreground"}`}>{x.combinatie ? `${x.combinatie}: ` : ""}{x.mesaj}</p>
                  ))}
                </div>
                <Switch
                  checked={p.inclus} disabled={lucrez === p.id}
                  onCheckedChange={(v) => void schimba(p.id, v === true)}
                  aria-label={`Trimite pe Okazii: ${p.nume}`}
                />
              </div>
            );
          })}
        </div>
        {date && <Paginatie pagina={pagina} pagini={date.pagini} laSchimbare={setPagina} seIncarca={incarc} />}
      </Panel>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

const NUME_STARE_COMANDA: Record<string, string> = { importata: "Importată", carantina: "De verificat", parcata: "Neimportată" };

function Comenzi({ businessId }: { businessId: string }) {
  const [doarProbleme, setDoarProbleme] = useState(false);
  const [comenzi, setComenzi] = useState<RandComandaOkazii[] | null>(null);
  const [lucrez, setLucrez] = useState<number | null>(null);
  const [repet, setRepet] = useState(0);

  useEffect(() => {
    let viu = true;
    getComenziOkazii(businessId, doarProbleme).then((r) => {
      if (!viu) return;
      if ("error" in r) toast.error(r.error); else setComenzi(r.comenzi);
    }).catch(() => viu && toast.error("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId, doarProbleme, repet]);

  const reia = async (id: number) => {
    setLucrez(id);
    try {
      const r = await reiaComandaOkazii(businessId, id);
      if ("error" in r) toast.error(r.error); else { toast.success("Comanda s-a recitit de la Okazii."); setRepet((x) => x + 1); }
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  return (
    <Panel className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Comenzile Okazii</h2>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Doar cele cu probleme
          <Switch checked={doarProbleme} onCheckedChange={(v) => setDoarProbleme(v === true)} aria-label="Doar comenzile cu probleme" />
        </label>
      </div>
      <div className="mt-4 divide-y divide-border">
        {!comenzi && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
        {comenzi?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nicio comandă{doarProbleme ? " cu probleme" : ""}.</p>}
        {comenzi?.map((o) => (
          <div key={o.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">OKZ-{o.okaziiId}</span>
                <EtichetaStare ton={o.stare === "importata" ? "bun" : "asteptare"} marime="mic">{NUME_STARE_COMANDA[o.stare] ?? o.stare}</EtichetaStare>
                {o.gdl && <EtichetaStare ton="info" marime="mic">Livrare prin Okazii</EtichetaStare>}
                <span className="text-xs text-muted-foreground"><CalendarClock className="mr-1 inline h-3 w-3" />{acumCatTimp(o.creatLa)}</span>
              </div>
              {o.motiv && <p className="mt-1 text-xs text-muted-foreground">{o.motiv}</p>}
              <p className="mt-1 text-xs text-muted-foreground">
                AWB: {o.awbTrimis ? `trimis (${o.awbTrimis})` : o.gdl ? "prin Okazii" : "netrimis încă"}{o.awbEroare ? `, ${o.awbEroare}` : ""}.
                {" "}Factura: {o.facturaTrimisa ? `trimisă (${o.facturaTrimisa})` : "netrimisă încă"}{o.facturaEroare ? `, ${o.facturaEroare}` : ""}.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {o.orderId && <a href={`/dashboard/orders/${o.orderId}`} className="text-xs text-primary hover:underline">Deschide comanda</a>}
              {o.stare !== "importata" && (
                <Button type="button" size="sm" variant="outline" disabled={lucrez === o.okaziiId} onClick={() => void reia(o.okaziiId)}>
                  {lucrez === o.okaziiId ? "Recitesc..." : "Recitește de la Okazii"}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
