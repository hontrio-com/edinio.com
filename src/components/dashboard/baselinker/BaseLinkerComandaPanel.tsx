"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ExternalLink, Loader2, RotateCcw, Send, Undo2, XCircle } from "lucide-react";
import {
  anuleazaInBaseLinker, preiaInEdinioBaseLinker, retrimiteInBaseLinker, stareaBaseLinkerAComenzii, trimiteInBaseLinker,
  type StareComandaBaseLinker,
} from "@/lib/actions/baselinker.actions";
import { Button } from "@/components/ui/button";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { acumCatTimp } from "@/lib/utils/format";

/**
 * Comanda in BaseLinker, pe pagina ei: unde e, ce stare, AWB si factura are la ei, si miscarile care se pot face DE
 * AICI: „Anuleaza in BaseLinker”, „Preia in Edinio”, „Retrimite”, „Trimite din nou in BaseLinker”.
 *
 * ⚠ Starea, factura si AWB-ul nu se schimba din Edinio cat comanda e a lor: serverul refuza (`baselinker/paza.ts`),
 * iar panoul spune unde se face.
 */

export const STARE_BL: Record<string, string> = {
  asteapta_plata: "Așteaptă plata; pleacă în BaseLinker după încasare.",
  de_trimis: "Pleacă în BaseLinker în cel mult un minut.",
  in_curs: "Se trimite în BaseLinker; verificăm că a ajuns.",
  trimisa: "E în BaseLinker: factura și AWB-ul se fac acolo.",
  inchisa: "Încheiată în BaseLinker (livrată sau anulată acolo).",
  eroare: "N-a putut pleca sau nu mai e în BaseLinker.",
  preluata: "Se procesează din Edinio.",
  anulata: "Anulată înainte să plece în BaseLinker.",
};

function Confirmare({ deschis, setDeschis, titlu, text, eticheta, onConfirma }: {
  deschis: boolean; setDeschis: (v: boolean) => void; titlu: string; text: string; eticheta: string; onConfirma: () => void;
}) {
  return (
    <Dialog open={deschis} onOpenChange={setDeschis}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titlu}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
          <Button type="button" variant="destructive" onClick={() => { setDeschis(false); onConfirma(); }}>{eticheta}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type RaspunsActiune = { ok: true; avertisment?: string | null; mesaj?: string } | { error: string };

export function BaseLinkerComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [s, setS] = useState<StareComandaBaseLinker | null | undefined>(undefined);
  const [lucru, setLucru] = useState<string | null>(null);
  const [confirmPreia, setConfirmPreia] = useState(false);
  const [confirmAnuleaza, setConfirmAnuleaza] = useState(false);
  /* Anularea cere `comenzi.anuleaza`; preluarea si retrimiterea, `comenzi.editeaza` (ca pe server). */
  const poateAnula = useAreVoie("comenzi.anuleaza");
  const poateEdita = useAreVoie("comenzi.editeaza");

  useEffect(() => {
    let viu = true;
    stareaBaseLinkerAComenzii(businessId, orderId).then((r) => {
      if (viu) setS("error" in r ? null : r.comanda);
    }).catch(() => { if (viu) setS(null); });
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (s === undefined || s === null) return null;

  async function faCu(eticheta: string, fn: () => Promise<RaspunsActiune>, reusit: string) {
    setLucru(eticheta);
    try {
      const r = await fn();
      if ("error" in r) { toast.error(r.error); return; }
      toast.success(r.mesaj ?? reusit);
      if (r.avertisment) toast.warning(r.avertisment, { duration: 12_000 });
      router.refresh();
      const nou = await stareaBaseLinkerAComenzii(businessId, orderId);
      setS("error" in nou ? null : nou.comanda);
    } catch {
      toast.error("A apărut o eroare. Încearcă din nou.");
    } finally {
      setLucru(null);
    }
  }

  const trimisa = s.stare === "trimisa" || s.stare === "inchisa";
  const anulareLaEi = s.stare === "trimisa" && s.conectat && s.areStareDeAnulare;
  const poatePrelua = ["asteapta_plata", "de_trimis", "eroare", "trimisa", "inchisa"].includes(s.stare);
  return (
    <Panel title="BaseLinker" className="p-5">
      <p className="text-sm">{STARE_BL[s.stare] ?? s.stare}{s.statusBl ? ` Starea la ei: ${s.statusBl}.` : ""}</p>
      {(s.blOrderId || s.awb || s.factura || s.trimisaLa) && (
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {s.blOrderId && (<><dt className="text-muted-foreground">Id în BaseLinker</dt><dd>{s.blOrderId}</dd></>)}
          {s.awb && (
            <>
              <dt className="text-muted-foreground">AWB</dt>
              <dd className="min-w-0 break-words">
                {s.awb}{s.curier ? ` (${s.curier})` : ""}
                {s.trackingUrl && /^https:\/\//.test(s.trackingUrl) && (
                  <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer" className="ml-1.5 inline-flex items-center gap-0.5 text-primary hover:underline">
                    urmărire <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </dd>
            </>
          )}
          {s.factura && (<><dt className="text-muted-foreground">Factură</dt><dd>{s.factura}</dd></>)}
          {s.trimisaLa && (<><dt className="text-muted-foreground">Trimisă</dt><dd>{acumCatTimp(s.trimisaLa)}</dd></>)}
        </dl>
      )}
      {s.eroare && s.stare === "eroare" && <Callout variant="danger" icon={AlertTriangle} className="mt-3">{s.eroare}</Callout>}
      {s.eroare && s.stare === "trimisa" && <p className="mt-2 text-xs text-muted-foreground">{s.eroare}</p>}
      {s.stare === "trimisa" && !s.conectat && (
        <Callout variant="warning" icon={AlertTriangle} className="mt-3">Contul BaseLinker nu e conectat: starea și AWB-ul nu se mai citesc până îl reconectezi.</Callout>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {anulareLaEi && poateAnula && (
          <Button variant="outline" size="sm" disabled={lucru !== null} onClick={() => setConfirmAnuleaza(true)}>
            {lucru === "anuleaza" ? <Loader2 className="animate-spin" /> : <XCircle />} Anulează în BaseLinker
          </Button>
        )}
        {poatePrelua && poateEdita && (
          <Button variant="outline" size="sm" disabled={lucru !== null}
            onClick={() => (trimisa ? setConfirmPreia(true) : void faCu("preia", () => preiaInEdinioBaseLinker(businessId, orderId, false), "Comanda se procesează acum din Edinio."))}>
            {lucru === "preia" ? <Loader2 className="animate-spin" /> : <Undo2 />} Preia în Edinio
          </Button>
        )}
        {s.stare === "eroare" && poateEdita && (
          <Button variant="outline" size="sm" disabled={lucru !== null} onClick={() => void faCu("retrimite", () => retrimiteInBaseLinker(businessId, orderId), "Comanda pleacă în BaseLinker.")}>
            {lucru === "retrimite" ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retrimite
          </Button>
        )}
        {s.stare === "preluata" && poateEdita && (
          <Button variant="outline" size="sm" disabled={lucru !== null} onClick={() => void faCu("trimite", () => trimiteInBaseLinker(businessId, orderId), "Comanda pleacă din nou în BaseLinker.")}>
            {lucru === "trimite" ? <Loader2 className="animate-spin" /> : <Send />} Trimite din nou în BaseLinker
          </Button>
        )}
      </div>
      <Confirmare
        deschis={confirmAnuleaza} setDeschis={setConfirmAnuleaza}
        titlu="Anulezi comanda în BaseLinker?"
        text="Comanda trece în BaseLinker în starea de anulare aleasă în setări, apoi se anulează și în Edinio, cu stocul pus înapoi dacă n-a plecat."
        eticheta="Anulează comanda"
        onConfirma={() => void faCu("anuleaza", () => anuleazaInBaseLinker(businessId, orderId), "Comanda s-a anulat.")}
      />
      <Confirmare
        deschis={confirmPreia} setDeschis={setConfirmPreia}
        titlu="Preiei comanda în Edinio?"
        text={anulareLaEi
          ? "Comanda e deja în BaseLinker. O trecem acolo în starea de anulare, apoi factura și AWB-ul se fac din Edinio."
          : "Comanda e deja în BaseLinker și n-o putem anula noi acolo (contul nu e conectat, comanda e încheiată sau n-ai ales starea de anulare). Anuleaz-o de mână în BaseLinker, altfel s-ar procesa de două ori."}
        eticheta={anulareLaEi ? "Anulează acolo și preia" : "Preia în Edinio"}
        onConfirma={() => void faCu("preia", () => preiaInEdinioBaseLinker(businessId, orderId, true), "Comanda se procesează acum din Edinio.")}
      />
    </Panel>
  );
}
