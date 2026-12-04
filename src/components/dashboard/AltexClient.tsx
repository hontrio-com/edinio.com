"use client";

import { cn } from "@/lib/utils/cn";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, CalendarClock, Check, ClipboardCheck, Copy, ExternalLink, Eye, KeyRound, Package, RefreshCw,
  ShoppingCart, Tags,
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
  atributeleSetuluiAltex, categoriileAltex, conecteazaAltex, deconecteazaAltex, dezvaluieAdresaAprobarilorAltex,
  fisaProdusuluiAltex, getComenziAltex, getRetururiAltex, listaProduseAltex, opresteToateOferteleAltex,
  publicaDinNouAltex, reaprindeCoadaAltex, reiaComandaAltex, rotesteCheiaAprobarilorAltex, salveazaFisaProdusuluiAltex,
  salveazaHartaCategoriilorAltex, salveazaSetariAltex, setareProduseAltex,
  type CategoriiAltex, type FisaAltex, type RandComandaAltex, type RandProdusAltex, type RandReturAltex, type StareAltex,
} from "@/lib/actions/altex.actions";
import type { AtributAltex } from "@/lib/altex/types";
import { acumCatTimp, pluralRo } from "@/lib/utils/format";

export type ParteAltex = "prezentare" | "produse" | "categorii" | "comenzi" | "retururi" | "setari";

const INAINTE_DE_A_INCEPE = [
  { titlu: "Cheile le primești de la Altex", text: "Cheia publică și cea privată le dă echipa Altex Marketplace. Le verificăm la Altex înainte să le salvăm; cea privată rămâne criptată la noi." },
  { titlu: "Produsele pleacă prin API, cu EAN", text: "Fiecare produs (și fiecare variantă) are nevoie de un cod EAN valid. Dacă EAN-ul există deja la Altex, oferta ta se pune pe produsul lor." },
  { titlu: "Categoria și atributele cerute de ei", text: "Asociezi o dată categoriile magazinului cu cele Altex. Atributele obligatorii se completează din marcă și din specificații, iar ce lipsește completezi în fișa produsului." },
  { titlu: "Stocul și prețul se țin singure la zi", text: "Orice schimbare de stoc sau de preț pleacă la Altex în câteva minute, oricare ar fi drumul ei (comandă, import, editare)." },
  { titlu: "Comenzile intră și se acceptă singure", text: "Când toate liniile sunt legate și există stoc, comanda se acceptă la Altex. Altfel rămâne pentru tine, cu motivul scris." },
  { titlu: "AWB-ul și factura pleacă automat", text: "AWB-ul curierului tău și factura emisă din Edinio ajung la Altex. La curierul Altex, AWB-ul îl ceri din comandă." },
];

const NUME_STARE_OFERTA: Record<string, string> = {
  ciorna: "Ciornă", trimis: "Trimisă", in_aprobare: "În aprobare", aprobat: "Aprobată", respins: "Respinsă", eroare: "Eroare", retras: "Oprită",
};
const TON_STARE_OFERTA: Record<string, "bun" | "rau" | "asteptare" | "neutru" | "info"> = {
  ciorna: "neutru", trimis: "asteptare", in_aprobare: "asteptare", aprobat: "bun", respins: "rau", eroare: "rau", retras: "neutru",
};

type Cu = (cheie: string, f: () => Promise<{ error?: string } | { ok: true }>) => Promise<boolean>;

export function AltexClient({ businessId, stare, parte }: { businessId: string; stare: StareAltex; parte: ParteAltex }) {
  const router = useRouter();
  const [lucrez, setLucrez] = useState<string | null>(null);
  const c = stare.config;

  const cu: Cu = async (cheie, f) => {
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
            conecteaza={(pub, priv) => cu("conectare", () => conecteazaAltex(businessId, pub, priv))}
          />
        </DoarCitireFara>
      </div>
    );
  }

  if (parte === "produse") return <Produse businessId={businessId} />;
  if (parte === "categorii") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
        <Categorii businessId={businessId} />
      </DoarCitireFara>
    );
  }
  if (parte === "comenzi") return <Comenzi businessId={businessId} />;
  if (parte === "retururi") return <Retururi businessId={businessId} />;
  if (parte === "setari") {
    return (
      <DoarCitireFara cerinta="integrari.administreaza" nota={NOTA_ADMINISTRARE_INTEGRARE} className="space-y-4">
        <Setari businessId={businessId} stare={stare} />
        <AdresaAprobari businessId={businessId} />
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-foreground">Contul Altex</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Conectat {c.conectat_la ? acumCatTimp(c.conectat_la) : ""}. Deconectat, Edinio nu mai trimite stocul și nu mai citește
            comenzile. Ofertele rămân la Altex cu ultimul stoc trimis, deci oprește-le întâi dacă nu mai vrei să vinzi acolo.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={lucrez === "opreste"} onClick={() => void cu("opreste", () => opresteToateOferteleAltex(businessId))}>
              {lucrez === "opreste" ? "Opresc..." : "Oprește toate ofertele la Altex"}
            </Button>
            <ButonDeconectare
              nume="Altex"
              cePierzi="Stocul și prețurile nu mai pleacă la Altex, comenzile noi nu mai intră în Edinio, iar AWB-urile și facturile nu mai pleacă la ei."
              pending={lucrez === "deconectare"}
              onConfirma={() => void cu("deconectare", () => deconecteazaAltex(businessId))}
            />
          </div>
        </Panel>
      </DoarCitireFara>
    );
  }

  /* Prezentarea. */
  const ofertePeStare = stare.oferte;
  const aprobate = ofertePeStare.aprobat ?? 0;
  const inAsteptare = (ofertePeStare.in_aprobare ?? 0) + (ofertePeStare.trimis ?? 0);
  const cuProbleme = (ofertePeStare.respins ?? 0) + (ofertePeStare.eroare ?? 0);
  const cifre = [
    { label: "Produse alese", value: String(stare.produseAlese), icon: Package, explicatie: "Produsele trimise spre Altex.", gol: stare.produseAlese === 0 },
    { label: "Oferte aprobate", value: String(aprobate), icon: ClipboardCheck, explicatie: `Oferte vii la Altex. ${inAsteptare} în aprobare, ${cuProbleme} respinse sau cu eroare.`, gol: aprobate === 0 },
    { label: "Comenzi Altex", value: String(stare.comenziTotal), icon: ShoppingCart, explicatie: "Toate comenzile Altex aduse în Edinio.", gol: stare.comenziTotal === 0 },
    { label: "Cu probleme", value: String(stare.comenziProblema), icon: AlertTriangle, explicatie: "Comenzi care n-au intrat întregi (o linie fără produs în catalog). Le vezi în fila Comenzi.", gol: stare.comenziProblema === 0 },
  ];
  const marime = marimeaRandului(cifre.map((x) => x.value));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cifre.map((x) => <CardStatistica key={x.label} label={x.label} value={x.value} icon={x.icon} empty={x.gol} explicatie={x.explicatie} marime={marime} />)}
      </div>
      {Object.keys(c.harta_categorii).length === 0 && (
        <Callout variant="warning" icon={AlertTriangle}>
          Nicio categorie asociată încă: produsele nu pot pleca. Deschide fila Categorii și asociază categoriile magazinului cu cele Altex.
        </Callout>
      )}
      {stare.coada.abandonate > 0 && (
        <Callout variant="warning" icon={AlertTriangle}>
          {pluralRo(stare.coada.abandonate, "trimitere a fost oprită", "trimiteri au fost oprite")} după cinci refuzuri. Repară cauza (vezi fila Produse), apoi
          <Button type="button" size="sm" variant="link" className="h-auto px-1" disabled={lucrez === "coada"} onClick={() => void cu("coada", () => reaprindeCoadaAltex(businessId))}>reia-le</Button>.
        </Callout>
      )}
      {c.comenzi_eroare && <Callout variant="warning" icon={AlertTriangle}>Ultima citire a comenzilor: {c.comenzi_eroare}</Callout>}
      <InainteDeAIncepe />
    </div>
  );
}

function InainteDeAIncepe() {
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Cum merge legătura cu Altex</h2>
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
  reconectare: boolean; disponibila: boolean; lucrez: boolean; conecteaza: (publica: string, privata: string) => Promise<boolean>;
}) {
  const [publica, setPublica] = useState("");
  const [privata, setPrivata] = useState("");
  return (
    <Panel className="p-5">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">{reconectare ? "Reconectează contul Altex" : "Conectează contul Altex"}</h2>
      </div>
      {reconectare && (
        <Callout variant="danger" icon={AlertTriangle} className="mt-3">
          Altex a refuzat cheile salvate. Stocul nu mai pleacă și comenzile nu se mai citesc până pui chei bune.
        </Callout>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Cheia publică și cheia privată le primești de la echipa Altex Marketplace (marketplace@altex.ro). Le verificăm la Altex înainte să le salvăm.
      </p>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => { e.preventDefault(); void conecteaza(publica, privata).then((ok) => { if (ok) { setPublica(""); setPrivata(""); } }); }}
      >
        <Field label="Cheia publică"><Input value={publica} onChange={(e) => setPublica(e.target.value)} autoComplete="off" maxLength={200} /></Field>
        <Field label="Cheia privată"><Input type="password" value={privata} onChange={(e) => setPrivata(e.target.value)} autoComplete="new-password" maxLength={200} /></Field>
        <Button type="submit" disabled={!disponibila || lucrez || publica.trim().length < 8 || privata.trim().length < 8}>
          {lucrez ? "Verific cheile..." : reconectare ? "Reconectează" : "Conectează"}
        </Button>
      </form>
      {!disponibila && <p className="mt-2 text-xs text-destructive">Integrarea Altex este oprită temporar pe platformă.</p>}
      <a href="https://marketplace.altex.ro/" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs text-primary hover:underline">
        Deschide Altex Marketplace <ExternalLink className="h-3 w-3" />
      </a>
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SETARILE
   ═══════════════════════════════════════════════════════════════════════════ */

function Setari({ businessId, stare }: { businessId: string; stare: StareAltex }) {
  const router = useRouter();
  const c = stare.config;
  const [f, setF] = useState({
    livrare_min: String(c.livrare_min), livrare_max: String(c.livrare_max), maxim_pe_comanda: c.maxim_pe_comanda != null ? String(c.maxim_pe_comanda) : "",
    tva: c.tva != null ? String(c.tva) : "", safety_stock: String(c.safety_stock), marja_minima: String(c.marja_minima),
    fel: c.strategie_pret.fel, valoare: String(c.strategie_pret.valoare), zile_comenzi: String(c.zile_comenzi),
  });
  const [factureaza, setFactureaza] = useState(c.factureaza_clientul);
  const [accepta, setAccepta] = useState(c.accepta_automat);
  const [salvez, setSalvez] = useState(false);
  const camp = "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm";

  const salveaza = async () => {
    setSalvez(true);
    try {
      const r = await salveazaSetariAltex(businessId, {
        livrare_min: f.livrare_min, livrare_max: f.livrare_max, maxim_pe_comanda: f.maxim_pe_comanda, tva: f.tva,
        safety_stock: f.safety_stock, marja_minima: f.marja_minima, zile_comenzi: f.zile_comenzi,
        strategie_pret: { fel: f.fel, valoare: Number(f.valoare.replace(",", ".")) || 0 },
        factureaza_clientul: factureaza, accepta_automat: accepta,
      });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success("Setările s-au salvat. Ofertele se actualizează la Altex în câteva minute.");
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };

  return (
    <Panel className="p-5">
      <h2 className="text-sm font-semibold text-foreground">Ofertele și comenzile Altex</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Prețul pe Altex" hint="Ajustarea se aplică peste prețul de vânzare din magazin. Prețul tăiat nu se trimite: Altex cere promoții cu dată de cel mult 30 de zile.">
          <div className="flex gap-2">
            <select className={cn(camp, "w-40")} value={f.fel} onChange={(e) => setF({ ...f, fel: e.target.value as typeof f.fel })}>
              <option value="identic">Ca în magazin</option>
              <option value="procent">Plus procent</option>
              <option value="fix">Plus sumă fixă</option>
            </select>
            {f.fel !== "identic" && <Input inputMode="decimal" value={f.valoare} onChange={(e) => setF({ ...f, valoare: e.target.value })} className="w-28" />}
          </div>
        </Field>
        <Field label="Cât poate coborî Altex prețul (%)" hint="Prețul minim de vânzare cerut de Altex. 0 înseamnă că nimeni nu vinde sub prețul tău.">
          <Input inputMode="numeric" value={f.marja_minima} onChange={(e) => setF({ ...f, marja_minima: e.target.value })} />
        </Field>
        <Field label="Cota de TVA pe oferte" hint="Gol: cota magazinului. Prețurile pleacă cu TVA inclus.">
          <Input inputMode="decimal" value={f.tva} onChange={(e) => setF({ ...f, tva: e.target.value })} placeholder="ca în magazin" />
        </Field>
        <Field label="Stoc de siguranță" hint="Atâtea bucăți rămân rezervate pentru magazinul tău și nu apar pe Altex.">
          <Input inputMode="numeric" value={f.safety_stock} onChange={(e) => setF({ ...f, safety_stock: e.target.value })} />
        </Field>
        <Field label="Livrare, minim (zile)"><Input inputMode="numeric" value={f.livrare_min} onChange={(e) => setF({ ...f, livrare_min: e.target.value })} /></Field>
        <Field label="Livrare, maxim (zile)"><Input inputMode="numeric" value={f.livrare_max} onChange={(e) => setF({ ...f, livrare_max: e.target.value })} /></Field>
        <Field label="Bucăți pe comandă, maxim" hint="Gol: fără limită.">
          <Input inputMode="numeric" value={f.maxim_pe_comanda} onChange={(e) => setF({ ...f, maxim_pe_comanda: e.target.value })} placeholder="fără limită" />
        </Field>
        <Field label="Câte zile în urmă se recitesc comenzile" hint="Ca să prindem anulările și retururile comenzilor mai vechi.">
          <Input inputMode="numeric" value={f.zile_comenzi} onChange={(e) => setF({ ...f, zile_comenzi: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4 space-y-3 border-t border-border pt-4">
        <RandComutator
          titlu="Acceptă singur comenzile noi"
          text="Numai când toate liniile sunt legate de catalog și există stoc. Altfel comanda rămâne pentru tine."
          pornit={accepta} schimba={setAccepta}
        />
        <RandComutator
          titlu="Edinio emite automat factura comenzilor Altex"
          text="Prin casa ta de facturare. Oprit, o emiți tu; oricum, factura emisă pe comandă pleacă automat la Altex."
          pornit={factureaza} schimba={setFactureaza}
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

function AdresaAprobari({ businessId }: { businessId: string }) {
  const [adresa, setAdresa] = useState<string | null>(null);
  const [lucrez, setLucrez] = useState(false);
  const arata = async (noua = false) => {
    setLucrez(true);
    try {
      const r = noua ? await rotesteCheiaAprobarilorAltex(businessId) : await dezvaluieAdresaAprobarilorAltex(businessId);
      if ("error" in r) toast.error(r.error); else { setAdresa(r.adresa); if (noua) toast.success("Adresa nouă e activă. Trimite-o echipei Altex; cea veche nu mai merge."); }
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(false); }
  };
  const copiaza = async () => {
    if (!adresa) return;
    try { await navigator.clipboard.writeText(adresa); toast.success("Adresa a fost copiată."); } catch { toast.error("Nu am putut copia. Selectează adresa și copiaz-o de mână."); }
  };
  return (
    <Panel className="p-5">
      <h2 className="text-sm font-semibold text-foreground">Anunțul aprobărilor (opțional)</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Altex poate anunța o adresă când aprobă sau respinge un produs. Trimite-o echipei Altex; fără ea, verificăm aprobările singuri, la câteva minute.
      </p>
      {adresa ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Input readOnly value={adresa} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button type="button" variant="outline" onClick={() => void copiaza()}><Copy className="mr-1 h-3.5 w-3.5" />Copiază</Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="mt-3" disabled={lucrez} onClick={() => void arata()}><Eye className="mr-1 h-3.5 w-3.5" />Arată adresa</Button>
      )}
      <Button type="button" variant="link" className="mt-2 h-auto px-0 text-xs" disabled={lucrez} onClick={() => void arata(true)}>
        <RefreshCw className="mr-1 h-3 w-3" />Generează o adresă nouă
      </Button>
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   CATEGORIILE
   ═══════════════════════════════════════════════════════════════════════════ */

function Categorii({ businessId }: { businessId: string }) {
  const router = useRouter();
  const [date, setDate] = useState<CategoriiAltex | null>(null);
  const [harta, setHarta] = useState<Record<string, { categorie_id: number; set_atribute_id: number; nume?: string }>>({});
  /* Prima citire porneste „in lucru”; reincarcarea o porneste butonul (deci nicio stare scrisa direct din efect). */
  const [incarc, setIncarc] = useState(true);
  const [salvez, setSalvez] = useState(false);
  const [filtru, setFiltru] = useState("");

  const primeste = (r: Awaited<ReturnType<typeof categoriileAltex>>) => {
    if ("error" in r) { toast.error(r.error); return; }
    setDate(r.date);
    setHarta(r.date.harta);
  };
  const incarca = async (forteaza = false) => {
    setIncarc(true);
    try { primeste(await categoriileAltex(businessId, forteaza)); }
    catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setIncarc(false); }
  };
  useEffect(() => {
    let viu = true;
    categoriileAltex(businessId, false)
      .then((r) => { if (viu) primeste(r); })
      .catch(() => { if (viu) toast.error("Cererea nu a ajuns. Încearcă din nou."); })
      .finally(() => { if (viu) setIncarc(false); });
    return () => { viu = false; };
  }, [businessId]);

  const categoriiFiltrate = useMemo(() => {
    const f = filtru.trim().toLowerCase();
    const toate = date?.categorii ?? [];
    return (f ? toate.filter((x) => x.cale.toLowerCase().includes(f) || x.nume.toLowerCase().includes(f)) : toate).slice(0, 400);
  }, [date, filtru]);

  const alege = (numeEdinio: string, categorieId: string) => {
    if (!date) return;
    if (!categorieId) { const h = { ...harta }; delete h[numeEdinio]; setHarta(h); return; }
    const cat = date.categorii.find((x) => x.id === Number(categorieId));
    const setId = cat?.setId ?? date.seturi.find((s) => s.sugerate.includes(Number(categorieId)))?.id ?? harta[numeEdinio]?.set_atribute_id ?? 0;
    setHarta({ ...harta, [numeEdinio]: { categorie_id: Number(categorieId), set_atribute_id: setId, nume: cat?.cale } });
  };

  const salveaza = async () => {
    const lipsaSet = Object.entries(harta).filter(([, v]) => !v.set_atribute_id).map(([k]) => k);
    if (lipsaSet.length) { toast.error(`Alege setul de atribute pentru: ${lipsaSet.slice(0, 3).join(", ")}.`); return; }
    setSalvez(true);
    try {
      const r = await salveazaHartaCategoriilorAltex(businessId, harta);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.retrimise > 0 ? `Harta s-a salvat. ${pluralRo(r.retrimise, "produs pleacă", "produse pleacă")} din nou spre Altex.` : "Harta s-a salvat.");
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };

  const camp = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm";
  return (
    <Panel className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Tags className="h-4 w-4 text-muted-foreground" />Categoriile magazinului, la Altex</h2>
          <p className="mt-1 text-xs text-muted-foreground">Categoriile Altex sunt cele permise contului tău. Setul de atribute se alege singur din categorie, când Altex îl spune.</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={incarc} onClick={() => void incarca(true)}>
          <RefreshCw className="mr-1 h-3.5 w-3.5" />{incarc ? "Citesc..." : "Recitește de la Altex"}
        </Button>
      </div>
      {!date && <p className="py-6 text-center text-sm text-muted-foreground">{incarc ? "Citesc categoriile de la Altex..." : "Categoriile nu s-au putut citi."}</p>}
      {date && (
        <>
          <Input className="mt-4" value={filtru} onChange={(e) => setFiltru(e.target.value)} placeholder="Filtrează categoriile Altex (ex. „telefoane”)" />
          <div className="mt-4 divide-y divide-border">
            {date.aleMagazinului.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Produsele active n-au categorii.</p>}
            {date.aleMagazinului.map((m) => {
              const ales = harta[m.nume];
              return (
                <div key={m.nume} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] sm:items-center">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{m.nume}</p>
                    <p className="text-xs text-muted-foreground">{pluralRo(m.produse, "produs", "produse")}</p>
                  </div>
                  <select className={camp} value={ales?.categorie_id ?? ""} onChange={(e) => alege(m.nume, e.target.value)} aria-label={`Categoria Altex pentru ${m.nume}`}>
                    <option value="">Neasociată</option>
                    {ales && !categoriiFiltrate.some((x) => x.id === ales.categorie_id) && <option value={ales.categorie_id}>{ales.nume ?? `Categoria ${ales.categorie_id}`}</option>}
                    {categoriiFiltrate.map((x) => <option key={x.id} value={x.id}>{x.cale || x.nume}</option>)}
                  </select>
                  <select
                    className={camp} value={ales?.set_atribute_id || ""} disabled={!ales} aria-label={`Setul de atribute pentru ${m.nume}`}
                    onChange={(e) => ales && setHarta({ ...harta, [m.nume]: { ...ales, set_atribute_id: Number(e.target.value) } })}
                  >
                    <option value="">Setul de atribute</option>
                    {date.seturi.map((s) => <option key={s.id} value={s.id}>{s.nume}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
          <Button type="button" className="mt-4" disabled={salvez} onClick={() => void salveaza()}>{salvez ? "Salvez..." : "Salvează asocierea"}</Button>
        </>
      )}
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSELE
   ═══════════════════════════════════════════════════════════════════════════ */

function Produse({ businessId }: { businessId: string }) {
  const [pagina, setPagina] = useState(1);
  const [cautare, setCautare] = useState("");
  const [cautat, setCautat] = useState("");
  const [doarAlese, setDoarAlese] = useState(false);
  const [date, setDate] = useState<{ produse: RandProdusAltex[]; pagini: number; total: number } | null>(null);
  const [lucrez, setLucrez] = useState<string | null>(null);
  const [fisa, setFisa] = useState<string | null>(null);
  const [repet, setRepet] = useState(0);
  /* „Se incarca” se socoteste din cererea pentru care a venit ultimul raspuns, nu se scrie din efect. */
  const cerere = `${businessId}|${pagina}|${cautat}|${doarAlese}|${repet}`;
  const [raspunsPentru, setRaspunsPentru] = useState<string | null>(null);
  const incarc = raspunsPentru !== cerere;

  useEffect(() => {
    let viu = true;
    listaProduseAltex(businessId, { pagina, cautare: cautat, doarAlese }).then((r) => {
      if (!viu) return;
      if ("error" in r) toast.error(r.error); else setDate({ produse: r.produse, pagini: r.pagini, total: r.total });
    }).catch(() => { if (viu) toast.error("Cererea nu a ajuns."); }).finally(() => { if (viu) setRaspunsPentru(cerere); });
    return () => { viu = false; };
  }, [businessId, pagina, cautat, doarAlese, repet, cerere]);

  const schimba = async (id: string, inclus: boolean) => {
    setLucrez(id);
    try {
      const r = await setareProduseAltex(businessId, [id], inclus);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(inclus ? "Produsul pleacă spre Altex în câteva minute." : "Ofertele produsului se opresc la Altex.");
      setDate((d) => d && { ...d, produse: d.produse.map((p) => (p.id === id ? { ...p, inclus } : p)) });
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };
  const republica = async (id: string) => {
    setLucrez(`r-${id}`);
    try {
      const r = await publicaDinNouAltex(businessId, [id]);
      if ("error" in r) toast.error(r.error); else toast.success("Pleacă din nou spre Altex în câteva minute.");
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  return (
    <div className="space-y-4">
      <Panel className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-foreground">Produsele pe Altex</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              Doar cele alese
              <Switch checked={doarAlese} onCheckedChange={(v) => { setPagina(1); setDoarAlese(v === true); }} aria-label="Doar produsele alese" />
            </label>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setPagina(1); setCautat(cautare); }}>
              <Input value={cautare} onChange={(e) => setCautare(e.target.value)} placeholder="Caută după nume" className="w-56" />
              <Button type="submit" variant="outline">Caută</Button>
            </form>
          </div>
        </div>
        <div className="mt-4 divide-y divide-border">
          {incarc && !date && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
          {date?.produse.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Niciun produs{cautat ? " pentru căutarea asta" : ""}.</p>}
          {date?.produse.map((p) => {
            const erori = p.probleme.filter((x) => x.nivel === "eroare");
            const eroriLor = p.oferte.filter((o) => o.eroare);
            return (
              <div key={p.id} className="py-3">
                <div className="flex items-start gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {p.poza ? <img src={p.poza} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover ring-1 ring-border" /> : <div className="h-10 w-10 shrink-0 rounded-md bg-muted" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{p.nume}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {p.oferte.length === 0 && <span className="text-xs text-muted-foreground">{p.inclus ? "Se trimite..." : "Nu e pe Altex."}</span>}
                      {p.oferte.map((o) => (
                        <EtichetaStare key={o.cod} ton={TON_STARE_OFERTA[o.stare] ?? "neutru"} marime="mic">
                          {o.combinatie ? `${o.combinatie}: ` : ""}{NUME_STARE_OFERTA[o.stare] ?? o.stare}{o.stoc != null ? `, stoc ${o.stoc}` : ""}
                        </EtichetaStare>
                      ))}
                    </div>
                    {(p.inclus ? erori : []).slice(0, 3).map((x, i) => (
                      <p key={i} className="mt-0.5 text-xs text-destructive">{x.combinatie ? `${x.combinatie}: ` : ""}{x.mesaj}</p>
                    ))}
                    {eroriLor.slice(0, 2).map((o) => <p key={o.cod} className="mt-0.5 text-xs text-destructive">Altex: {o.eroare}</p>)}
                    <div className="mt-1 flex gap-3">
                      <button type="button" className="text-xs text-primary hover:underline" onClick={() => setFisa(fisa === p.id ? null : p.id)}>
                        {fisa === p.id ? "Închide fișa Altex" : "Fișa Altex (categorie, atribute)"}
                      </button>
                      {p.inclus && (erori.length > 0 || eroriLor.length > 0) && (
                        <button type="button" className="text-xs text-primary hover:underline" disabled={lucrez === `r-${p.id}`} onClick={() => void republica(p.id)}>
                          Trimite din nou
                        </button>
                      )}
                    </div>
                  </div>
                  <Switch checked={p.inclus} disabled={lucrez === p.id} onCheckedChange={(v) => void schimba(p.id, v === true)} aria-label={`Trimite pe Altex: ${p.nume}`} />
                </div>
                {fisa === p.id && <FisaProdus businessId={businessId} productId={p.id} salvat={() => { setFisa(null); setRepet((x) => x + 1); }} />}
              </div>
            );
          })}
        </div>
        {date && <Paginatie pagina={pagina} pagini={date.pagini} laSchimbare={setPagina} seIncarca={incarc} />}
      </Panel>
    </div>
  );
}

function FisaProdus({ businessId, productId, salvat }: { businessId: string; productId: string; salvat: () => void }) {
  const [fisa, setFisa] = useState<FisaAltex | null>(null);
  const [atribute, setAtribute] = useState<AtributAltex[] | null>(null);
  const [valori, setValori] = useState<Record<string, unknown>>({});
  const [salvez, setSalvez] = useState(false);

  useEffect(() => {
    let viu = true;
    fisaProdusuluiAltex(businessId, productId).then(async (r) => {
      if (!viu) return;
      if ("error" in r) { toast.error(r.error); return; }
      setFisa(r.fisa);
      setValori(r.fisa.atribute);
      const setId = r.fisa.setId ?? r.fisa.dinHarta?.set_atribute_id ?? null;
      if (r.fisa.atributeSet) setAtribute(r.fisa.atributeSet);
      else if (setId) {
        const a = await atributeleSetuluiAltex(businessId, setId);
        if (viu && !("error" in a)) setAtribute(a.atribute);
      }
    }).catch(() => viu && toast.error("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId, productId]);

  if (!fisa) return <p className="mt-3 text-xs text-muted-foreground">Se încarcă fișa...</p>;
  const setId = fisa.setId ?? fisa.dinHarta?.set_atribute_id ?? null;
  const obligatorii = (atribute ?? []).filter((a) => {
    const r = a.required_attribute_sets;
    const lista = Array.isArray(r) ? r : r && typeof r === "object" ? Object.values(r) : [];
    return setId != null && lista.map(Number).includes(setId);
  });

  const salveaza = async () => {
    setSalvez(true);
    try {
      const r = await salveazaFisaProdusuluiAltex(businessId, productId, { categorie_id: fisa.categorieId, set_atribute_id: fisa.setId, atribute: valori });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success("Fișa s-a salvat. Produsul pleacă din nou spre Altex.");
      salvat();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setSalvez(false); }
  };

  const camp = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm";
  return (
    <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
      {!setId && <p className="text-xs text-destructive">Categoria „{fisa.produs.categorie ?? "fără categorie"}” nu e asociată. Asociaz-o în fila Categorii.</p>}
      {setId && !atribute && <p className="text-xs text-muted-foreground">Citesc atributele setului de la Altex...</p>}
      {atribute && obligatorii.length === 0 && <p className="text-xs text-muted-foreground">Setul nu are atribute obligatorii.</p>}
      {obligatorii.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {obligatorii.map((a) => {
            const v = valori[a.code];
            const lista = a.attribute_values ?? [];
            const multi = String(a.value_type ?? "").toLowerCase() === "multiselect";
            return (
              <Field key={a.code} label={a.name ?? a.code}>
                {lista.length > 0 && !multi ? (
                  <select className={camp} value={v == null ? "" : String(v)} onChange={(e) => setValori({ ...valori, [a.code]: e.target.value || null })}>
                    <option value="">Din marcă / specificații</option>
                    {lista.slice(0, 2000).map((x) => <option key={String(x.id)} value={String(x.id)}>{x.name}</option>)}
                  </select>
                ) : lista.length > 0 && multi ? (
                  <select
                    multiple className="min-h-[72px] w-full rounded-lg border border-input bg-background px-2 text-sm"
                    value={Array.isArray(v) ? v.map(String) : []}
                    onChange={(e) => setValori({ ...valori, [a.code]: [...e.target.selectedOptions].map((o) => o.value) })}
                  >
                    {lista.slice(0, 2000).map((x) => <option key={String(x.id)} value={String(x.id)}>{x.name}</option>)}
                  </select>
                ) : (
                  <Input value={v == null ? "" : String(v)} onChange={(e) => setValori({ ...valori, [a.code]: e.target.value })} placeholder="Din specificații, dacă e gol" />
                )}
              </Field>
            );
          })}
        </div>
      )}
      {fisa.probleme.filter((x) => x.nivel === "eroare").map((x, i) => <p key={i} className="mt-2 text-xs text-destructive">{x.combinatie ? `${x.combinatie}: ` : ""}{x.mesaj}</p>)}
      {fisa.oferte.filter((o) => o.stare === "respins").map((o) => (
        <p key={o.cod} className="mt-2 text-xs text-destructive">Respins de Altex{o.combinatie ? ` (${o.combinatie})` : ""}: {Array.isArray(o.motive) ? o.motive.map(String).join("; ") : String(o.motive ?? "")}</p>
      ))}
      <Button type="button" size="sm" className="mt-3" disabled={salvez || !setId} onClick={() => void salveaza()}>{salvez ? "Salvez..." : "Salvează și trimite"}</Button>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE SI RETURURILE
   ═══════════════════════════════════════════════════════════════════════════ */

const NUME_STARE_COMANDA: Record<string, string> = { importata: "Importată", carantina: "De verificat", parcata: "Neimportată" };
const STARI_LA_EI: Record<number, string> = {
  1: "Înregistrată", 2: "În lucru", 3: "Expediată parțial", 4: "Expediată", 5: "Returnată parțial", 6: "Returnată",
  7: "Anulată", 8: "Gata de expediere", 9: "Finalizată", 10: "Anulare tehnică", 11: "Anulată, rambursată",
};

function Comenzi({ businessId }: { businessId: string }) {
  const [doarProbleme, setDoarProbleme] = useState(false);
  const [comenzi, setComenzi] = useState<RandComandaAltex[] | null>(null);
  const [lucrez, setLucrez] = useState<number | null>(null);
  const [repet, setRepet] = useState(0);

  useEffect(() => {
    let viu = true;
    getComenziAltex(businessId, doarProbleme).then((r) => {
      if (!viu) return;
      if ("error" in r) toast.error(r.error); else setComenzi(r.comenzi);
    }).catch(() => viu && toast.error("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId, doarProbleme, repet]);

  const reia = async (id: number) => {
    setLucrez(id);
    try {
      const r = await reiaComandaAltex(businessId, id);
      if ("error" in r) toast.error(r.error); else { toast.success("Comanda s-a recitit de la Altex."); setRepet((x) => x + 1); }
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  return (
    <Panel className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">Comenzile Altex</h2>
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
                <span className="text-sm font-medium text-foreground">ALX-{o.altexId}</span>
                <EtichetaStare ton={o.stare === "importata" ? "bun" : "asteptare"} marime="mic">{NUME_STARE_COMANDA[o.stare] ?? o.stare}</EtichetaStare>
                {o.statusLaEi != null && <EtichetaStare ton="neutru" marime="mic">La Altex: {STARI_LA_EI[o.statusLaEi] ?? o.statusLaEi}</EtichetaStare>}
                {o.livrarePrinAltex && <EtichetaStare ton="info" marime="mic">Curierul Altex</EtichetaStare>}
                <span className="text-xs text-muted-foreground"><CalendarClock className="mr-1 inline h-3 w-3" />{acumCatTimp(o.creatLa)}</span>
              </div>
              {o.motiv && <p className="mt-1 text-xs text-muted-foreground">{o.motiv}</p>}
              <p className="mt-1 text-xs text-muted-foreground">
                AWB: {o.awbNumar ? `trimis (${o.awbNumar})` : "netrimis încă"}{o.awbEroare ? `, ${o.awbEroare}` : ""}.
                {" "}Factura: {o.facturaNumar ? `trimisă (${o.facturaNumar})` : "netrimisă încă"}{o.facturaEroare ? `, ${o.facturaEroare}` : ""}.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {o.orderId && <a href={`/dashboard/orders/${o.orderId}`} className="text-xs text-primary hover:underline">Deschide comanda</a>}
              {o.stare !== "importata" && (
                <Button type="button" size="sm" variant="outline" disabled={lucrez === o.altexId} onClick={() => void reia(o.altexId)}>
                  {lucrez === o.altexId ? "Recitesc..." : "Recitește de la Altex"}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

const STARI_RETUR: Record<number, string> = { 1: "Înregistrat", 2: "În lucru", 3: "Primit", 4: "Rezolvat", 5: "Anulat", 6: "Văzut" };

function Retururi({ businessId }: { businessId: string }) {
  const [retururi, setRetururi] = useState<RandReturAltex[] | null>(null);
  const [eroare, setEroare] = useState<string | null>(null);
  useEffect(() => {
    let viu = true;
    getRetururiAltex(businessId).then((r) => {
      if (!viu) return;
      if ("error" in r) setEroare(r.error); else setRetururi(r.retururi);
    }).catch(() => viu && setEroare("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId]);

  return (
    <Panel className="p-5">
      <h2 className="text-sm font-semibold text-foreground">Retururile Altex</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Rambursarea o faci tu, în contul indicat de client. Marfa nu se pune singură înapoi pe stoc: verific-o și ajustează stocul.
        Altex nu primește facturi de stornare prin integrare; acestea se reglează direct cu Altex.
      </p>
      {eroare && <p className="mt-3 text-xs text-destructive">{eroare}</p>}
      <div className="mt-4 divide-y divide-border">
        {!retururi && !eroare && <p className="py-6 text-center text-sm text-muted-foreground">Se încarcă...</p>}
        {retururi?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Niciun retur.</p>}
        {retururi?.map((r) => {
          const c = r.client as { nume?: string; telefon?: string; banca?: string; iban?: string; titular?: string };
          const linii = Array.isArray(r.linii) ? (r.linii as { nume?: string }[]) : [];
          return (
            <div key={r.id} className="py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-foreground">Retur {r.rmaId}</span>
                {r.status != null && <EtichetaStare ton={r.status === 4 ? "bun" : r.status === 5 ? "neutru" : "asteptare"} marime="mic">{STARI_RETUR[r.status] ?? r.status}</EtichetaStare>}
                {r.altexOrderId && <span className="text-muted-foreground">comanda ALX-{r.altexOrderId}</span>}
                {r.creatLaEi && <span className="text-muted-foreground">{acumCatTimp(r.creatLaEi)}</span>}
              </div>
              <p className="mt-1 text-muted-foreground">{linii.map((l) => l.nume).filter(Boolean).join("; ") || "Produse nespecificate"}</p>
              <p className="mt-1 text-foreground">
                {c.nume ?? "Client"}{c.telefon ? `, ${c.telefon}` : ""}{c.iban ? `. Rambursare: ${c.iban}${c.banca ? ` (${c.banca})` : ""}${c.titular ? `, titular ${c.titular}` : ""}` : ""}
              </p>
              {r.orderId && <a href={`/dashboard/orders/${r.orderId}`} className="mt-1 inline-block text-primary hover:underline">Deschide comanda</a>}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
