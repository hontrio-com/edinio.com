"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { platileIngwebpayAleComenzii, verificaPlataIngwebpay } from "@/lib/actions/ingwebpay.actions";
import { avertismenteIngwebpay, type PlataIngwebpayPanou } from "@/lib/ingwebpay/panou";
import { formatPrice } from "@/lib/utils/format";
import { Button } from "@/components/ui/button";
import { useAreVoie } from "@/components/dashboard/CalitateaMea";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { EtichetaStare } from "@/components/ui/eticheta-stare";

/**
 * Platile ING WebPay ale comenzii, pe pagina comenzii: fiecare incercare, ce a spus banca despre fiecare si ce are
 * comerciantul de facut. Ce se arata pentru fiecare plata se hotaraste pe server (`plataPentruPanou`).
 *
 * ⚠ DE AICI NU PLEACA NICIUN BAN. ING WebPay nu are un apel de rambursare: banii se intorc din consola ING. Singurul
 * buton, „Verifică la ING”, INTREABA banca despre plata si aplica raspunsul, exact ca verificarea automata: o plata
 * incasata pe o comanda in regula marcheaza comanda platita. De aceea il vede numai cine poate edita comenzi.
 */

function data(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export function IngwebpayComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [plati, setPlati] = useState<PlataIngwebpayPanou[] | null | undefined>(undefined);
  const [lucru, setLucru] = useState<string | null>(null);
  /* Raspunsul bancii poate marca o comanda platita: cere `comenzi.editeaza` (ca pe server). */
  const areVoieSaVerifice = useAreVoie("comenzi.editeaza");

  useEffect(() => {
    let viu = true;
    platileIngwebpayAleComenzii(businessId, orderId)
      .then((r) => { if (viu) setPlati("error" in r ? null : r.plati); })
      .catch(() => { if (viu) setPlati(null); });
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (plati === undefined) return null;
  if (plati === null) {
    return (
      <Panel title="Plăți ING WebPay" className="p-5">
        <p className="text-sm text-muted-foreground">Nu am putut citi plățile ING WebPay. Reîmprospătează pagina.</p>
      </Panel>
    );
  }

  async function reciteste() {
    const proaspete = await platileIngwebpayAleComenzii(businessId, orderId);
    setPlati("error" in proaspete ? null : proaspete.plati);
  }

  async function verifica(p: PlataIngwebpayPanou) {
    setLucru(p.id);
    try {
      const r = await verificaPlataIngwebpay(orderId, p.id);
      if (!r.success) toast.error(r.error ?? "Nu am putut verifica plata la ING WebPay.", { duration: 12000 });
      else toast.success(r.mesaj ?? "ING WebPay a răspuns.", { duration: 10000 });
      /* Si dupa un esec: un refuz de acces a schimbat ce arata caseta (butonul dispare). */
      router.refresh();
      await reciteste();
    } catch {
      toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina ca să vezi starea plății.", { duration: 12000 });
    } finally {
      setLucru(null);
    }
  }

  /* Ce striga deasupra: regula (cate plati, ce stare are comanda) e in `avertismenteIngwebpay`, pura si probata. */
  const avertismente = avertismenteIngwebpay(plati);

  return (
    <Panel title="Plăți ING WebPay" className="p-5">
      {plati.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Clientul a ales plata prin ING WebPay, dar plata nu a pornit încă (de exemplu a închis pagina înainte de redirecționare).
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
                {p.mediu === "test" && <EtichetaStare ton="asteptare" marime="mic">Mod test</EtichetaStare>}
                <span className="text-xs text-muted-foreground">
                  {formatPrice(p.sumaBani / 100)} · {data(p.creata)}
                </span>
              </div>
              {(p.numarLaIng || p.ingOrderId) && (
                <p className="mt-1.5 break-all text-xs text-muted-foreground">
                  {p.numarLaIng && <>Comanda la ING {p.numarLaIng}</>}
                  {p.numarLaIng && p.ingOrderId && " · "}
                  {p.ingOrderId && <>id {p.ingOrderId}</>}
                </p>
              )}
              {p.detaliu && <p className="mt-1.5 text-xs text-muted-foreground">{p.detaliu}</p>}
              {p.motiv && <p className="mt-1.5 text-xs text-muted-foreground">Nelegată fiindcă {p.motiv}.</p>}
              {p.indrumare && <p className="mt-2 text-xs leading-relaxed text-foreground/80">{p.indrumare}</p>}
              {p.istoric.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                  {p.istoric.slice(0, 8).map((e, j) => (
                    <li key={`${e.la}-${j}`}>{data(e.la)}: {e.text}</li>
                  ))}
                </ul>
              )}
              {p.poateVerifica && areVoieSaVerifice && (
                <Button type="button" variant="outline" size="sm" className="mt-3" disabled={lucru !== null} onClick={() => void verifica(p)}>
                  {lucru === p.id ? <Loader2 className="animate-spin" /> : <RefreshCw />} Verifică la ING
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
