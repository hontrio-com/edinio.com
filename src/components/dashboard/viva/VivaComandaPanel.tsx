"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Undo2 } from "lucide-react";
import { platileVivaAleComenzii, rambourseazaPrinViva, type PlataVivaPanou } from "@/lib/actions/viva.actions";
import { formatPrice } from "@/lib/utils/format";
import { Button } from "@/components/ui/button";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { EtichetaStare, type TonEticheta } from "@/components/ui/eticheta-stare";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

/**
 * Platile Viva ale comenzii, pe pagina comenzii: fiecare incercare, ce a spus Viva la fiecare, si rambursarea
 * unei plati IN PLUS (clientul a platit de doua ori) ori a uneia NELEGATE de comanda (incasata, dar comanda n-a
 * fost marcata platita: alt total, anulata, alta metoda). Plata care a incasat comanda se rambureaza din caseta
 * „Plată” de alaturi, ca la ceilalti procesatori.
 *
 * ⚠ Rambursarea are buton PROPRIU, nu e legata de selectorul de stare al comenzii: o schimbare de stare n-are
 * voie sa porneasca singura un apel care muta bani.
 */

const TON: Record<string, TonEticheta> = {
  creata: "lucru",
  trimisa: "asteptare",
  in_curs: "lucru",
  platita: "bun",
  anulata: "neutru",
  eroare: "rau",
};

function data(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export function VivaComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [plati, setPlati] = useState<PlataVivaPanou[] | null | undefined>(undefined);
  const [deRambursat, setDeRambursat] = useState<PlataVivaPanou | null>(null);
  const [lucru, setLucru] = useState<string | null>(null);
  /* Rambursarea cere `comenzi.anuleaza` (ca pe server). */
  const areVoieSaRamburseze = useAreVoie("comenzi.anuleaza");

  useEffect(() => {
    let viu = true;
    platileVivaAleComenzii(businessId, orderId)
      .then((r) => { if (viu) setPlati("error" in r ? null : r.plati); })
      .catch(() => { if (viu) setPlati(null); });
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (plati === undefined) return null;
  if (plati === null) {
    return (
      <Panel title="Plăți Viva" className="p-5">
        <p className="text-sm text-muted-foreground">Nu am putut citi plățile Viva. Reîmprospătează pagina.</p>
      </Panel>
    );
  }

  async function reciteste() {
    const proaspete = await platileVivaAleComenzii(businessId, orderId);
    setPlati("error" in proaspete ? null : proaspete.plati);
  }

  async function ramburseaza(p: PlataVivaPanou) {
    setLucru(p.id);
    try {
      const r = await rambourseazaPrinViva(orderId, p.id);
      if (!r.success) toast.error(r.error ?? "Rambursarea nu a putut fi trimisă.", { duration: 12000 });
      else { toast.success(r.mesaj ?? "Rambursarea a fost trimisă la Viva.", { duration: 12000 }); router.refresh(); }
      await reciteste();
    } catch {
      toast.error("Nu am primit răspuns, deci nu știm dacă rambursarea a ajuns la Viva. Verifică în contul Viva înainte să încerci din nou.", { duration: 14000 });
    } finally {
      setLucru(null);
    }
  }

  const inPlus = plati.filter((p) => p.inPlus);
  const neatribuite = plati.filter((p) => p.neatribuita);

  return (
    <Panel title="Plăți Viva" className="p-5">
      {plati.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Clientul a ales plata prin Viva, dar plata nu a pornit încă (de exemplu a închis pagina înainte de redirecționare).
        </p>
      ) : (
        <div className="space-y-4">
          {inPlus.length > 0 && (
            <Callout variant="warning" icon={AlertTriangle} title="Clientul a plătit de mai multe ori">
              {inPlus.length === 1 ? "O plată e" : `${inPlus.length} plăți sunt`} în plus față de plata care a încasat comanda.{" "}
              {inPlus.length === 1 ? "Rambursează-o" : "Rambursează-le"} de aici sau din contul Viva.
            </Callout>
          )}
          {neatribuite.length > 0 && (
            <Callout variant="warning" icon={AlertTriangle} title="Viva a încasat o plată nelegată de comandă">
              Comanda nu a fost marcată plătită: de pildă totalul s-a schimbat după ce clientul a pornit plata, comanda e
              anulată ori are altă metodă de plată. Motivul e în notificarea primită. Dacă e în ordine, marchează comanda
              plătită din caseta „Plată”; altfel rambursează plata de aici sau din contul Viva.
            </Callout>
          )}
          {plati.map((p, i) => (
            <div key={p.id} className={i > 0 ? "border-t border-border pt-4" : undefined}>
              <div className="flex flex-wrap items-center gap-2">
                <EtichetaStare ton={p.inPlus ? "rau" : p.neatribuita ? "asteptare" : p.intoarsaIntegral ? "neutru" : TON[p.stare] ?? "neutru"} marime="mic">
                  {p.inPlus ? "Plată în plus" : p.neatribuita ? "Încasată, nelegată de comandă" : p.eticheta}
                </EtichetaStare>
                {p.aComenzii && <EtichetaStare ton="bun" marime="mic">A încasat comanda</EtichetaStare>}
                {p.mediu === "test" && <EtichetaStare ton="asteptare" marime="mic">Mod demo</EtichetaStare>}
                <span className="text-xs text-muted-foreground">
                  {formatPrice(p.sumaBani / 100)} · {data(p.creata)}
                  {p.orderCode && <> · comanda Viva {p.orderCode}</>}
                </span>
              </div>
              {p.motiv && (
                <p className="mt-1.5 text-xs text-muted-foreground">Motivul: {p.motiv}</p>
              )}
              {p.rambursatBani > 0 && (
                <p className="mt-1.5 text-xs text-muted-foreground">Întors la client: {formatPrice(p.rambursatBani / 100)} din {formatPrice(p.sumaBani / 100)}.</p>
              )}
              {p.istoric.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {p.istoric.slice(0, 8).map((e, j) => (
                    <li key={`${e.la}-${j}`}>{data(e.la)}: {e.text}</li>
                  ))}
                </ul>
              )}
              {p.poateRambursa && areVoieSaRamburseze && (
                <Button type="button" variant="outline" size="sm" className="mt-3" disabled={lucru !== null} onClick={() => setDeRambursat(p)}>
                  {lucru === p.id ? <Loader2 className="animate-spin" /> : <Undo2 />} {p.inPlus ? "Rambursează plata în plus" : "Rambursează plata"}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!deRambursat} onOpenChange={(v) => { if (!v) setDeRambursat(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{deRambursat?.inPlus ? "Rambursezi plata în plus prin Viva?" : "Rambursezi plata prin Viva?"}</DialogTitle>
            <DialogDescription>
              {deRambursat ? `Se trimit ${formatPrice((deRambursat.sumaBani - deRambursat.rambursatBani) / 100)} înapoi cumpărătorului, prin Viva. ` : ""}
              Banii pleacă acum și nu pot fi rechemați.{" "}
              {deRambursat?.inPlus ? "Comanda rămâne plătită, prin cealaltă plată." : "Starea comenzii nu se schimbă."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
            <Button type="button" variant="destructive" onClick={() => { const p = deRambursat; setDeRambursat(null); if (p) void ramburseaza(p); }}>
              Confirmă rambursarea
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
