"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import { MODULE, ROLURI_DE_SISTEM, type Modul } from "@/lib/acces/permisiuni";
import { detaliileRandului, rolulDinRand, textulRandului } from "@/lib/echipa/etichete-jurnal";
import { incarcaJurnalul, type RandDeJurnal } from "@/lib/actions/echipa.actions";

/*
 * SETARI > ECHIPA > JURNAL (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 5.7): cine ce a facut in
 * magazin si cand.
 *
 * Jurnalul se scrie singur, pe server: fiecare fapta trecuta de poarta lasa un rand, iar faptele sensibile (echipa,
 * proprietatea) lasa si detaliul. Aici se doar citeste, de la cel mai nou rand, cate 50, cu doua filtre: omul si
 * partea de magazin.
 *
 * ⚠ Numele din rand e cel scris la clipa faptei: ramane de citit si dupa ce omul a plecat din echipa sau si-a sters
 * contul. Un rand facut de suportul Edinio din contul proprietarului e marcat ca atare.
 */

const CARTE = "overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10";
const CAMP = "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-10";
const MODULELE = Object.keys(MODULE) as Modul[];
const NUME_ROL = new Map<string, string>([["proprietar", "Proprietar"], ...ROLURI_DE_SISTEM.map((r) => [r.cheie, r.nume] as [string, string])]);

function clipa(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ro-RO", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" });
}

type Stare = "incarca" | "gata" | "eroare";

export function JurnalSetari({ businessId, oameni }: {
  businessId: string | null;
  /** Oamenii de acum ai magazinului (proprietarul si echipa), pentru filtru. */
  oameni: { userId: string; nume: string }[];
}) {
  const [randuri, setRanduri] = useState<RandDeJurnal[]>([]);
  const [maiSunt, setMaiSunt] = useState(false);
  const [stare, setStare] = useState<Stare>("incarca");
  const [om, setOm] = useState("");
  const [modul, setModul] = useState("");
  const [seAduc, aduce] = useTransition();

  useEffect(() => {
    if (!businessId) return;
    let viu = true;
    incarcaJurnalul(businessId, { om: om || undefined, modul: modul || undefined }).then((raspuns) => {
      if (!viu) return;
      if ("error" in raspuns) { setStare("eroare"); return; }
      setRanduri(raspuns.randuri);
      setMaiSunt(raspuns.maiSunt);
      setStare("gata");
    });
    return () => { viu = false; };
  }, [businessId, om, modul]);

  if (!businessId) return null;
  const magazin = businessId;

  function maiVechi() {
    const ultimul = randuri[randuri.length - 1];
    if (!ultimul) return;
    aduce(async () => {
      const raspuns = await incarcaJurnalul(magazin, { inainteDe: ultimul.id, om: om || undefined, modul: modul || undefined });
      if ("error" in raspuns) { setStare("eroare"); return; }
      setRanduri((vechi) => [...vechi, ...raspuns.randuri]);
      setMaiSunt(raspuns.maiSunt);
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="jurnal-om" className="mb-1.5 block text-sm font-medium text-foreground">Omul</label>
          <select id="jurnal-om" value={om} onChange={(e) => { setStare("incarca"); setOm(e.target.value); }} className={CAMP}>
            <option value="">Toți oamenii</option>
            {oameni.map((o) => <option key={o.userId} value={o.userId}>{o.nume}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="jurnal-modul" className="mb-1.5 block text-sm font-medium text-foreground">Partea de magazin</label>
          <select id="jurnal-modul" value={modul} onChange={(e) => { setStare("incarca"); setModul(e.target.value); }} className={CAMP}>
            <option value="">Tot magazinul</option>
            {MODULELE.map((m) => <option key={m} value={m}>{MODULE[m].nume}</option>)}
          </select>
        </div>
      </div>

      {stare === "eroare" && (
        <Callout variant="warning" title="Jurnalul nu a putut fi citit">Reîncarcă pagina. Dacă se repetă, scrie-ne din Suport.</Callout>
      )}

      {stare !== "eroare" && (
        <div className={CARTE}>
          {stare === "incarca" ? (
            <p className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Se încarcă jurnalul
            </p>
          ) : randuri.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">
              {om || modul
                ? "Nimic în jurnal pentru alegerea asta."
                : "Jurnalul e gol. Se umple singur, din clipa în care magazinul are un om în echipă: fiecare schimbare făcută de cineva lasă aici un rând."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {randuri.map((r) => {
                const detalii = detaliileRandului(r.detalii);
                const rol = rolulDinRand(r.detalii);
                return (
                  <li key={r.id} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                      <p className="min-w-0 text-sm font-medium text-foreground">{textulRandului(r.actiune)}</p>
                      <time dateTime={r.la} className="shrink-0 text-xs tabular-nums text-muted-foreground">{clipa(r.la)}</time>
                    </div>
                    {detalii && <p className="mt-0.5 break-words text-sm text-foreground">{detalii}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                      <span>{r.om.trim() || "Cont șters"}</span>
                      {rol && <span>{NUME_ROL.get(rol) ?? rol}</span>}
                      {r.caSuport && <EtichetaStare ton="info">Suport Edinio</EtichetaStare>}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {stare === "gata" && maiSunt && (
        <Button variant="outline" className="min-h-11 w-full sm:min-h-9 sm:w-auto" disabled={seAduc} onClick={maiVechi}>
          {seAduc && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Arată rânduri mai vechi
        </Button>
      )}
    </div>
  );
}
