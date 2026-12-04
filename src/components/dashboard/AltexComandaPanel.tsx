"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import {
  cereAwbPrinAltex, optiuniAwbAltex, retrimiteDocumenteleAltex, schimbaStareaComenziiAltex, stareComandaAltex,
  type OptiuniAwbAltex, type StareComandaAltex,
} from "@/lib/actions/altex.actions";

/**
 * Panoul Altex din pagina comenzii.
 *
 * ⚠ SCHIMBARILE DE STARE PLEACA INTAI LA ALTEX (acceptare, „Gata de expediere”, anulare cu motiv), si abia dupa
 * raspunsul lor se aduce comanda la zi aici. AWB-ul propriu si factura pleaca singure; AWB-ul PRIN Altex (curierii
 * lor) se cere de aici, o singura data (registrul raspunde „deja” la a doua apasare).
 */

const STARI_LA_EI: Record<number, string> = {
  1: "Înregistrată", 2: "În lucru", 3: "Expediată parțial", 4: "Expediată", 5: "Returnată parțial", 6: "Returnată",
  7: "Anulată", 8: "Gata de expediere", 9: "Finalizată", 10: "Anulare tehnică", 11: "Anulată, rambursată",
};

const MOTIVE: [number, string][] = [[1, "Produsul nu mai este pe stoc"], [2, "Eroare de preț"], [3, "Probleme de logistică"], [0, "Alt motiv"]];

export function AltexComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [stare, setStare] = useState<StareComandaAltex | null | undefined>(undefined);
  const [lucrez, setLucrez] = useState<string | null>(null);
  const [repet, setRepet] = useState(0);
  const [motiv, setMotiv] = useState<number | null>(null);
  const [formular, setFormular] = useState(false);

  useEffect(() => {
    let viu = true;
    stareComandaAltex(businessId, orderId).then((r) => {
      if (!viu) return;
      setStare("error" in r ? null : r.comanda);
    }).catch(() => viu && setStare(null));
    return () => { viu = false; };
  }, [businessId, orderId, repet]);

  if (!stare) return null;

  const schimba = async (status: 2 | 7 | 8) => {
    if (status === 7 && motiv == null) { toast.error("Alege motivul anulării."); return; }
    setLucrez(`stare-${status}`);
    try {
      const r = await schimbaStareaComenziiAltex(businessId, orderId, status, status === 7 ? motiv ?? 0 : undefined);
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.mesaj);
      setMotiv(null);
      setRepet((x) => x + 1);
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  const retrimite = async () => {
    setLucrez("retrimite");
    try {
      const r = await retrimiteDocumenteleAltex(businessId, orderId);
      if ("error" in r) toast.error(r.error); else { toast.success("Se retrimit la următoarea trecere, în câteva minute."); setRepet((x) => x + 1); }
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  const s = stare.statusLaEi ?? 0;
  const deschisa = [1, 2, 8].includes(s);
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Truck className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Altex</h3>
        <span className="text-xs text-muted-foreground">comanda {stare.altexId}{stare.cod ? ` (${stare.cod})` : ""}</span>
        {s > 0 && <EtichetaStare ton={s === 7 || s === 10 || s === 11 ? "rau" : s === 1 ? "asteptare" : "bun"} marime="mic">{STARI_LA_EI[s] ?? `Stare ${s}`}</EtichetaStare>}
        {stare.livrarePrinAltex && <EtichetaStare ton="info" marime="mic">Curierul Altex</EtichetaStare>}
      </div>

      {stare.motiv && <p className="mt-2 text-xs text-warning">De verificat: {stare.motiv}</p>}

      <dl className="mt-3 grid gap-1.5 text-xs">
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">AWB</dt>
          <dd className="text-foreground">
            {stare.awbNumar
              ? `${stare.awbGeneratPrinAltex ? "generat prin Altex" : "trimis la Altex"} (${stare.awbNumar})`
              : stare.livrarePrinAltex ? "se generează prin Altex, mai jos" : "pleacă automat după ce emiți AWB-ul"}
            {stare.awbEroare && <span className="block text-destructive">{stare.awbEroare}</span>}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">Factura</dt>
          <dd className="text-foreground">
            {stare.facturaNumar ? `trimisă la Altex (${stare.facturaNumar})` : "pleacă automat după ce o emiți"}
            {stare.facturaEroare && <span className="block text-destructive">{stare.facturaEroare}</span>}
          </dd>
        </div>
      </dl>

      {stare.etichetaUrl && (
        <a className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline" href={stare.etichetaUrl} target="_blank" rel="noopener noreferrer">
          <Download className="h-3.5 w-3.5" />Eticheta AWB (PDF)
        </a>
      )}

      {(stare.awbEroare || stare.facturaEroare) && (
        <Button type="button" variant="outline" size="sm" className="mt-3" disabled={lucrez === "retrimite"} onClick={() => void retrimite()}>
          Reîncearcă trimiterea
        </Button>
      )}

      {deschisa && (
        <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
          {s === 1 && (
            <Button type="button" size="sm" disabled={lucrez !== null} onClick={() => void schimba(2)}>
              {lucrez === "stare-2" ? "Accept..." : "Acceptă comanda"}
            </Button>
          )}
          {(s === 1 || s === 2) && (
            <Button type="button" size="sm" variant="outline" disabled={lucrez !== null} onClick={() => void schimba(8)}>
              {lucrez === "stare-8" ? "Trimit..." : "Gata de expediere"}
            </Button>
          )}
          <div className="flex items-end gap-2">
            <Field label="Motivul anulării">
              <select
                className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                value={motiv ?? ""}
                onChange={(e) => setMotiv(e.target.value === "" ? null : Number(e.target.value))}
              >
                <option value="">Alege</option>
                {MOTIVE.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Button type="button" size="sm" variant="destructive" disabled={lucrez !== null || motiv == null} onClick={() => void schimba(7)}>
              {lucrez === "stare-7" ? "Anulez..." : "Anulează la Altex"}
            </Button>
          </div>
        </div>
      )}

      {deschisa && !stare.awbNumar && (
        <div className="mt-4 border-t border-border pt-4">
          {!formular ? (
            <Button type="button" size="sm" variant={stare.livrarePrinAltex ? "default" : "outline"} onClick={() => setFormular(true)}>
              Generează AWB prin Altex
            </Button>
          ) : (
            <FormularAwb businessId={businessId} orderId={orderId} gata={() => { setFormular(false); setRepet((x) => x + 1); router.refresh(); }} />
          )}
        </div>
      )}
    </section>
  );
}

function FormularAwb({ businessId, orderId, gata }: { businessId: string; orderId: string; gata: () => void }) {
  const [o, setO] = useState<OptiuniAwbAltex | null>(null);
  const [eroare, setEroare] = useState<string | null>(null);
  const [trimit, setTrimit] = useState(false);
  const [f, setF] = useState({ curierId: "", locatieId: "", colete: "1", greutateKg: "1", lungimeCm: "30", latimeCm: "20", inaltimeCm: "10", valoare: "", asigurare: false, format: "A4" as "A4" | "10x14" });
  const [exp, setExp] = useState<OptiuniAwbAltex["expeditor"] | null>(null);
  const [dest, setDest] = useState<OptiuniAwbAltex["destinatar"] | null>(null);

  useEffect(() => {
    let viu = true;
    optiuniAwbAltex(businessId, orderId).then((r) => {
      if (!viu) return;
      if ("error" in r) { setEroare(r.error); return; }
      setO(r.optiuni);
      setExp(r.optiuni.expeditor);
      setDest(r.optiuni.destinatar);
      setF((x) => ({
        ...x, valoare: String(r.optiuni.valoare || ""),
        curierId: r.optiuni.curieri.length === 1 ? String(r.optiuni.curieri[0].id) : "",
        locatieId: r.optiuni.locatii.length === 1 ? String(r.optiuni.locatii[0].id) : "",
      }));
    }).catch(() => viu && setEroare("Cererea nu a ajuns."));
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (eroare) return <p className="text-xs text-destructive">{eroare}</p>;
  if (!o || !exp || !dest) return <p className="text-xs text-muted-foreground">Aduc curierii și locațiile de la Altex...</p>;

  const camp = "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm";
  const nr = (v: string) => Number(v.replace(",", "."));
  const trimite = async () => {
    setTrimit(true);
    try {
      const r = await cereAwbPrinAltex(businessId, orderId, {
        curierId: Number(f.curierId), locatieId: Number(f.locatieId), colete: Number(f.colete),
        greutateKg: nr(f.greutateKg), lungimeCm: nr(f.lungimeCm), latimeCm: nr(f.latimeCm), inaltimeCm: nr(f.inaltimeCm),
        valoareDeclarata: nr(f.valoare || "0"), asigurare: f.asigurare, format: f.format, expeditor: exp, destinatar: dest,
      });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.awb ? `AWB Altex: ${r.awb}` : "AWB-ul a fost cerut.");
      if (r.url) window.open(r.url, "_blank", "noopener,noreferrer");
      gata();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setTrimit(false); }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        AWB-ul se face cu un curier contractat de Altex, de la locația ta înregistrată la ei. Altex nu dă codul poștal în comandă:
        completează-l pe al destinatarului.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Curierul">
          <select className={camp} value={f.curierId} onChange={(e) => setF({ ...f, curierId: e.target.value })}>
            <option value="">Alege</option>
            {o.curieri.map((c) => <option key={c.id} value={c.id}>{c.nume}</option>)}
          </select>
        </Field>
        <Field label="Locația de ridicare">
          <select className={camp} value={f.locatieId} onChange={(e) => setF({ ...f, locatieId: e.target.value })}>
            <option value="">Alege</option>
            {o.locatii.map((l) => <option key={l.id} value={l.id}>{l.nume}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <Field label="Colete"><Input inputMode="numeric" value={f.colete} onChange={(e) => setF({ ...f, colete: e.target.value })} /></Field>
        <Field label="Greutate (kg)"><Input inputMode="decimal" value={f.greutateKg} onChange={(e) => setF({ ...f, greutateKg: e.target.value })} /></Field>
        <Field label="Lungime (cm)"><Input inputMode="numeric" value={f.lungimeCm} onChange={(e) => setF({ ...f, lungimeCm: e.target.value })} /></Field>
        <Field label="Lățime (cm)"><Input inputMode="numeric" value={f.latimeCm} onChange={(e) => setF({ ...f, latimeCm: e.target.value })} /></Field>
        <Field label="Înălțime (cm)"><Input inputMode="numeric" value={f.inaltimeCm} onChange={(e) => setF({ ...f, inaltimeCm: e.target.value })} /></Field>
        <Field label="Valoare declarată"><Input inputMode="decimal" value={f.valoare} onChange={(e) => setF({ ...f, valoare: e.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset className="space-y-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-xs font-medium text-foreground">Expeditor</legend>
          {([["nume", "Firma"], ["persoana", "Persoana de contact"], ["telefon", "Telefon (10 cifre)"], ["adresa", "Adresa"], ["judet", "Județul"], ["oras", "Orașul"], ["codPostal", "Codul poștal"]] as const).map(([k, e]) => (
            <Field key={k} label={e}><Input value={exp[k]} onChange={(ev) => setExp({ ...exp, [k]: ev.target.value })} maxLength={200} /></Field>
          ))}
        </fieldset>
        <fieldset className="space-y-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-xs font-medium text-foreground">Destinatar</legend>
          {([["persoana", "Nume"], ["telefon", "Telefon"], ["adresa", "Adresa"], ["judet", "Județul"], ["oras", "Orașul"], ["codPostal", "Codul poștal"]] as const).map(([k, e]) => (
            <Field key={k} label={e}><Input value={dest[k]} onChange={(ev) => setDest({ ...dest, [k]: ev.target.value })} maxLength={200} /></Field>
          ))}
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-foreground">
          <Switch checked={f.asigurare} onCheckedChange={(v) => setF({ ...f, asigurare: v === true })} aria-label="Asigurare" /> Asigurare
        </label>
        <label className="flex items-center gap-2 text-xs text-foreground">
          Format
          <select className="h-8 rounded-lg border border-input bg-background px-2 text-xs" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value === "10x14" ? "10x14" : "A4" })}>
            <option value="A4">A4</option>
            <option value="10x14">10 x 14 cm</option>
          </select>
        </label>
      </div>
      <Button type="button" size="sm" disabled={trimit || !f.curierId || !f.locatieId} onClick={() => void trimite()}>
        {trimit ? "Cer AWB-ul..." : "Cere AWB-ul prin Altex"}
      </Button>
    </div>
  );
}
