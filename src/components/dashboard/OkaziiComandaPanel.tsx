"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { cereAwbPrinOkazii, retrimiteDocumenteleOkazii, stareComandaOkazii, type StareComandaOkazii } from "@/lib/actions/okazii.actions";

/**
 * Panoul Okazii din pagina comenzii.
 *
 * ⚠ CONFIRMAREA SI ANULAREA NU SUNT AICI, dinadins: API-ul lor nu le are. Panoul spune ce a plecat la ei (AWB,
 * factura) si, la livrarea prin Okazii, cere AWB-ul prin contractul lor. Un buton care ar parea ca anuleaza la ei,
 * fara sa poata, ar fi mai rau decat lipsa lui.
 */
export function OkaziiComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [stare, setStare] = useState<StareComandaOkazii | null | undefined>(undefined);
  const [lucrez, setLucrez] = useState<string | null>(null);
  const [colet, setColet] = useState({ greutateKg: "1", latimeCm: "20", lungimeCm: "30", inaltimeCm: "10" });
  const [repet, setRepet] = useState(0);

  useEffect(() => {
    let viu = true;
    stareComandaOkazii(businessId, orderId).then((r) => {
      if (!viu) return;
      setStare("error" in r ? null : r.comanda);
    }).catch(() => viu && setStare(null));
    return () => { viu = false; };
  }, [businessId, orderId, repet]);

  if (stare === undefined) return null;
  if (stare === null) return null;

  const ceraAwb = async () => {
    setLucrez("awb");
    try {
      const r = await cereAwbPrinOkazii(businessId, orderId, {
        greutateKg: Number(colet.greutateKg.replace(",", ".")), latimeCm: Number(colet.latimeCm),
        lungimeCm: Number(colet.lungimeCm), inaltimeCm: Number(colet.inaltimeCm),
      });
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.awb ? `AWB Okazii: ${r.awb}` : "AWB-ul a fost cerut.");
      setRepet((x) => x + 1);
      router.refresh();
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  const retrimite = async () => {
    setLucrez("retrimite");
    try {
      const r = await retrimiteDocumenteleOkazii(businessId, orderId);
      if ("error" in r) toast.error(r.error); else { toast.success("Se retrimit la următoarea trecere, în câteva minute."); setRepet((x) => x + 1); }
    } catch { toast.error("Cererea nu a ajuns. Încearcă din nou."); } finally { setLucrez(null); }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Truck className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Okazii.ro</h3>
        <span className="text-xs text-muted-foreground">comanda {stare.okaziiId}</span>
        {stare.gdl && <EtichetaStare ton="info" marime="mic">Livrare prin Okazii</EtichetaStare>}
      </div>

      {stare.motiv && <p className="mt-2 text-xs text-warning">De verificat: {stare.motiv}</p>}

      <dl className="mt-3 grid gap-1.5 text-xs">
        {!stare.gdl && (
          <div className="flex gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">AWB</dt>
            <dd className="text-foreground">
              {stare.awbTrimis ? `trimis la Okazii (${stare.awbTrimis}${stare.awbCurier ? `, ${stare.awbCurier}` : ""})` : "pleacă automat după ce emiți AWB-ul"}
              {stare.awbEroare && <span className="block text-destructive">{stare.awbEroare}</span>}
            </dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">Factura</dt>
          <dd className="text-foreground">
            {stare.facturaTrimisa ? `trimisă la Okazii (${stare.facturaTrimisa})` : "pleacă automat după ce o emiți"}
            {stare.facturaEroare && <span className="block text-destructive">{stare.facturaEroare}</span>}
          </dd>
        </div>
      </dl>

      {(stare.awbEroare || stare.facturaEroare) && (
        <Button type="button" variant="outline" size="sm" className="mt-3" disabled={lucrez === "retrimite"} onClick={() => void retrimite()}>
          Reîncearcă trimiterea
        </Button>
      )}

      {stare.gdl && (
        <div className="mt-4 border-t border-border pt-4">
          {stare.gdlAwb ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-foreground">AWB Okazii: <strong>{stare.gdlAwb}</strong></span>
              <a
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                href={`/api/okazii/eticheta?business=${encodeURIComponent(businessId)}&comanda=${encodeURIComponent(orderId)}`}
                target="_blank" rel="noopener noreferrer"
              >
                <Download className="h-3.5 w-3.5" />Eticheta (PDF)
              </a>
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Coletul îl duce curierul contractat de Okazii. Spune-ne greutatea și dimensiunile, iar AWB-ul îl cerem la Okazii.
                Ridicarea se face de la adresa din Integrări, Okazii, Setări.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Field label="Greutate (kg)"><Input inputMode="decimal" value={colet.greutateKg} onChange={(e) => setColet({ ...colet, greutateKg: e.target.value })} /></Field>
                <Field label="Lungime (cm)"><Input inputMode="numeric" value={colet.lungimeCm} onChange={(e) => setColet({ ...colet, lungimeCm: e.target.value })} /></Field>
                <Field label="Lățime (cm)"><Input inputMode="numeric" value={colet.latimeCm} onChange={(e) => setColet({ ...colet, latimeCm: e.target.value })} /></Field>
                <Field label="Înălțime (cm)"><Input inputMode="numeric" value={colet.inaltimeCm} onChange={(e) => setColet({ ...colet, inaltimeCm: e.target.value })} /></Field>
              </div>
              <Button type="button" size="sm" className="mt-3" disabled={lucrez === "awb"} onClick={() => void ceraAwb()}>
                {lucrez === "awb" ? "Cer AWB-ul..." : "Cere AWB prin Okazii"}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
