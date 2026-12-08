"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CircleCheck, Loader2 } from "lucide-react";
import { declaraPlataLibrapayAnulata, platileLibrapayAleComenzii } from "@/lib/actions/librapay.actions";
import { avertismenteLibrapay, type PlataLibrapayPanou } from "@/lib/librapay/panou";
import { formatPrice } from "@/lib/utils/format";
import { Button } from "@/components/ui/button";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

/**
 * Platile LibraPay ale comenzii, pe pagina comenzii: fiecare incercare, ce a spus LibraPay la fiecare si ce are
 * comerciantul de facut. Ce se arata pentru fiecare plata se hotaraste pe server (`plataPentruPanou`).
 *
 * ⚠ DE AICI NU PLEACA NICIUN BAN. LibraPay nu are un apel de incasare ori de anulare: amandoua se fac in Internet
 * Banking, la LibraPay. Singurul buton, „Am anulat plata la LibraPay”, e o DECLARATIE: Edinio tine minte ca plata
 * nelegata a fost anulata, caseta nu mai cere nimic, iar clientul poate plati din nou comanda.
 */

function data(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export function LibrapayComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [plati, setPlati] = useState<PlataLibrapayPanou[] | null | undefined>(undefined);
  const [deDeclarat, setDeDeclarat] = useState<PlataLibrapayPanou | null>(null);
  const [lucru, setLucru] = useState<string | null>(null);
  /* Declaratia cere `comenzi.anuleaza` (ca pe server). */
  const areVoieSaDeclare = useAreVoie("comenzi.anuleaza");

  useEffect(() => {
    let viu = true;
    platileLibrapayAleComenzii(businessId, orderId)
      .then((r) => { if (viu) setPlati("error" in r ? null : r.plati); })
      .catch(() => { if (viu) setPlati(null); });
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (plati === undefined) return null;
  if (plati === null) {
    return (
      <Panel title="Plăți LibraPay" className="p-5">
        <p className="text-sm text-muted-foreground">Nu am putut citi plățile LibraPay. Reîmprospătează pagina.</p>
      </Panel>
    );
  }

  async function reciteste() {
    const proaspete = await platileLibrapayAleComenzii(businessId, orderId);
    setPlati("error" in proaspete ? null : proaspete.plati);
  }

  async function declara(p: PlataLibrapayPanou) {
    setLucru(p.id);
    try {
      const r = await declaraPlataLibrapayAnulata(orderId, p.id);
      if (!r.success) toast.error(r.error ?? "Declarația nu s-a putut salva.", { duration: 12000 });
      else { toast.success(r.mesaj ?? "Am notat că plata a fost anulată la LibraPay.", { duration: 10000 }); router.refresh(); }
      await reciteste();
    } catch {
      toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina ca să vezi dacă declarația s-a salvat.", { duration: 12000 });
    } finally {
      setLucru(null);
    }
  }

  /* Ce striga deasupra: regula (cate plati, ce stare are comanda) e in `avertismenteLibrapay`, pura si probata. */
  const avertismente = avertismenteLibrapay(plati);

  return (
    <Panel title="Plăți LibraPay" className="p-5">
      {plati.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Clientul a ales plata prin LibraPay, dar plata nu a pornit încă (de exemplu a închis pagina înainte de redirecționare).
        </p>
      ) : (
        <div className="space-y-4">
          {avertismente.map((a) => (
            <Callout key={a.titlu} variant="warning" icon={AlertTriangle} title={a.titlu}>
              {a.text}
            </Callout>
          ))}
          {plati.map((p, i) => (
            <div key={p.id} className={i > 0 ? "border-t border-border pt-4" : undefined}>
              <div className="flex flex-wrap items-center gap-2">
                <EtichetaStare ton={p.ton} marime="mic">{p.eticheta}</EtichetaStare>
                {p.aComenzii && <EtichetaStare ton="bun" marime="mic">A plătit comanda</EtichetaStare>}
                {p.incasataLa && <EtichetaStare ton="bun" marime="mic">Încasată</EtichetaStare>}
                {p.mediu === "test" && <EtichetaStare ton="asteptare" marime="mic">Mod test</EtichetaStare>}
                <span className="text-xs text-muted-foreground">
                  {formatPrice(p.sumaBani / 100)} · {data(p.creata)}
                </span>
              </div>
              <p className="mt-1.5 break-all text-xs text-muted-foreground">
                ORDER {p.ordin}{p.rrn && <> · RRN {p.rrn}</>}
              </p>
              {p.refuz && <p className="mt-1.5 text-xs text-muted-foreground">Motivul: {p.refuz}</p>}
              {p.motiv && <p className="mt-1.5 text-xs text-muted-foreground">Nelegată fiindcă {p.motiv}.</p>}
              {p.incasataLa && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" /> LibraPay a anunțat încasarea la {data(p.incasataLa)}.
                </p>
              )}
              {p.indrumare && <p className="mt-2 text-xs leading-relaxed text-foreground/80">{p.indrumare}</p>}
              {p.istoric.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {p.istoric.slice(0, 8).map((e, j) => (
                    <li key={`${e.la}-${j}`}>{data(e.la)}: {e.text}</li>
                  ))}
                </ul>
              )}
              {p.poateDeclara && areVoieSaDeclare && (
                <Button type="button" variant="outline" size="sm" className="mt-3" disabled={lucru !== null} onClick={() => setDeDeclarat(p)}>
                  {lucru === p.id ? <Loader2 className="animate-spin" /> : <CircleCheck />} Am anulat plata la LibraPay
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!deDeclarat} onOpenChange={(v) => { if (!v) setDeDeclarat(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ai anulat plata în Internet Banking?</DialogTitle>
            <DialogDescription>
              {deDeclarat ? `Plata de ${formatPrice(deDeclarat.sumaBani / 100)} (ORDER ${deDeclarat.ordin}) va fi trecută ca anulată. ` : ""}
              Edinio nu anulează nimic la LibraPay: doar ține minte ce ai făcut tu acolo. Confirmă numai după ce ai anulat
              plata în Internet Banking, la LibraPay; altfel banii rămân blocați pe cardul clientului
              {/* Pe o comanda deja platita (plata in plus ori comanda marcata de mana) clientul nu mai are ce plati. */}
              {deDeclarat && (deDeclarat.inPlus || deDeclarat.marcataDeMana) ? "." : ", iar el poate plăti comanda încă o dată."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
            <Button type="button" onClick={() => { const p = deDeclarat; setDeDeclarat(null); if (p) void declara(p); }}>
              Da, am anulat-o
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
