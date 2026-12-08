"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Loader2, RefreshCw, Undo2 } from "lucide-react";
import { platileGpwebpayAleComenzii, rambourseazaPrinGpwebpay, verificaPlataGpwebpay } from "@/lib/actions/gpwebpay.actions";
import { avertismenteGp, dialogRambursareGp, type PlataGpPanou } from "@/lib/gpwebpay/panou";
import {
  BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY, BUTON_VERIFICA_GPWEBPAY, NUME_GPWEBPAY, PORTAL_GPWEBPAY,
} from "@/lib/gpwebpay/cuvinte";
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
 * Platile BCR GP webpay ale comenzii, pe pagina comenzii: fiecare incercare, ce a spus banca despre fiecare si ce are
 * comerciantul de facut. Ce se arata pentru fiecare plata (eticheta, indrumarea, butoanele) se hotaraste pe server, in
 * regula pura si probata `plataGpPentruPanou`; aici nu se mai judeca nimic.
 *
 * Doua butoane, fiecare cu dreptul lui (ca pe server):
 *   - „Verifică la bancă” (`comenzi.editeaza`) INTREABA serviciul web GP webpay despre plata si aplica raspunsul, exact
 *     ca verificarea automata: o plata incasata pe o comanda in regula marcheaza comanda platita. Nu muta bani.
 *   - „Rambursează plata” / „Rambursează plata în plus” (`comenzi.anuleaza`) TRIMITE BANI inapoi, numai pentru o plata
 *     care NU e a comenzii (una in plus, ori una nelegata de comanda). Plata care a platit comanda se rambureaza din
 *     caseta „Plată” de alaturi, ca la ceilalti procesatori. Inainte de trimitere, un dialog spune ce pleaca.
 *
 * ⚠ Rambursarea are buton PROPRIU, nu e legata de selectorul de stare al comenzii: o schimbare de stare n-are voie sa
 * porneasca singura un apel care muta bani.
 *
 * ⚠ NUMELE BUTOANELOR VIN DIN `cuvinte.ts`: aceleasi cuvinte le citeste comerciantul in indrumari si in notificari.
 *
 * ⚠ IN PORTAL PLATA SE CAUTA DUPA „Order number” (numarul ei la banca, `ORDERNUMBER`), nu dupa id-ul din Edinio: de
 * aceea caseta il scrie la fiecare plata, iar indrumarile il pomenesc.
 */

function data(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("ro-RO", { dateStyle: "medium", timeStyle: "short" });
}

export function GpwebpayComandaPanel({ businessId, orderId }: { businessId: string; orderId: string }) {
  const router = useRouter();
  const [plati, setPlati] = useState<PlataGpPanou[] | null | undefined>(undefined);
  const [lucru, setLucru] = useState<string | null>(null);
  const [deRambursat, setDeRambursat] = useState<PlataGpPanou | null>(null);
  /* Raspunsul bancii poate marca o comanda platita: cere `comenzi.editeaza` (ca pe server). */
  const areVoieSaVerifice = useAreVoie("comenzi.editeaza");
  /* Rambursarea muta bani: cere `comenzi.anuleaza` (ca pe server). */
  const areVoieSaRamburseze = useAreVoie("comenzi.anuleaza");

  useEffect(() => {
    let viu = true;
    platileGpwebpayAleComenzii(businessId, orderId)
      .then((r) => { if (viu) setPlati("error" in r ? null : r.plati); })
      .catch(() => { if (viu) setPlati(null); });
    return () => { viu = false; };
  }, [businessId, orderId]);

  if (plati === undefined) return null;
  if (plati === null) {
    return (
      <Panel title={`Plăți ${NUME_GPWEBPAY}`} className="p-5">
        <p className="text-sm text-muted-foreground">Nu am putut citi plățile {NUME_GPWEBPAY}. Reîmprospătează pagina.</p>
      </Panel>
    );
  }

  async function reciteste() {
    const proaspete = await platileGpwebpayAleComenzii(businessId, orderId);
    setPlati("error" in proaspete ? null : proaspete.plati);
  }

  async function verifica(p: PlataGpPanou) {
    setLucru(p.id);
    try {
      const r = await verificaPlataGpwebpay(orderId, p.id);
      if (!r.success) toast.error(r.error ?? `Nu am putut verifica plata la ${NUME_GPWEBPAY}.`, { duration: 12000 });
      else toast.success(r.mesaj ?? "GP webpay a răspuns.", { duration: 10000 });
      /* Si dupa un esec: cheile respinse au schimbat ce arata caseta (butoanele dispar). */
      router.refresh();
      await reciteste();
    } catch {
      toast.error("Nu am primit răspuns de la server. Reîmprospătează pagina ca să vezi starea plății.", { duration: 12000 });
    } finally {
      setLucru(null);
    }
  }

  async function ramburseaza(p: PlataGpPanou) {
    setLucru(p.id);
    try {
      const r = await rambourseazaPrinGpwebpay(orderId, p.id);
      if (!r.success) toast.error(r.error ?? "Rambursarea nu a putut fi trimisă.", { duration: 14000 });
      else toast.success(r.mesaj ?? `Rambursarea a fost trimisă la ${NUME_GPWEBPAY}.`, { duration: 12000 });
      router.refresh();
      await reciteste();
    } catch {
      /* ⚠ Cererea poate sa fi ajuns la banca: a doua apasare o opreste registrul, dar omul trebuie sa stie ca nu stim. */
      toast.error(
        `Nu am primit răspuns, deci nu știm dacă rambursarea a ajuns la bancă. Reîmprospătează pagina și verifică plata în ${PORTAL_GPWEBPAY}, `
        + `după Order number ${p.numar}, înainte să încerci din nou.`,
        { duration: 14000 },
      );
    } finally {
      setLucru(null);
    }
  }

  /* Ce striga deasupra: regula (cate plati, ce stare are comanda, ce butoane sunt pe ecran) e in `avertismenteGp`. */
  const avertismente = avertismenteGp(plati);
  const dialog = deRambursat ? dialogRambursareGp(deRambursat) : null;

  return (
    <Panel title={`Plăți ${NUME_GPWEBPAY}`} className="p-5">
      {plati.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Clientul a ales plata prin {NUME_GPWEBPAY}, dar plata nu a pornit încă (de exemplu a închis pagina înainte de redirecționare).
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
              {/* Dupa „Order number” gaseste comerciantul plata in portalul GP webpay. */}
              <p className="mt-1.5 break-all text-xs text-muted-foreground">Order number {p.numar}</p>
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
              {((p.poateVerifica && areVoieSaVerifice) || (p.poateRambursa && areVoieSaRamburseze)) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.poateVerifica && areVoieSaVerifice && (
                    <Button type="button" variant="outline" size="sm" disabled={lucru !== null} onClick={() => void verifica(p)}>
                      {lucru === p.id ? <Loader2 className="animate-spin" /> : <RefreshCw />} {BUTON_VERIFICA_GPWEBPAY}
                    </Button>
                  )}
                  {p.poateRambursa && areVoieSaRamburseze && (
                    <Button type="button" variant="outline" size="sm" disabled={lucru !== null} onClick={() => setDeRambursat(p)}>
                      {lucru === p.id ? <Loader2 className="animate-spin" /> : <Undo2 />} {p.inPlus ? BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY : BUTON_RAMBURSEAZA_GPWEBPAY}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!deRambursat} onOpenChange={(v) => { if (!v) setDeRambursat(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog?.titlu}</DialogTitle>
            <DialogDescription>{dialog?.text}</DialogDescription>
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
