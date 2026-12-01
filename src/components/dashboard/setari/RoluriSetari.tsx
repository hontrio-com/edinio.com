"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronDown, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import { MODULE, type Modul, type Permisiune } from "@/lib/acces/permisiuni";
import { PERMISIUNE_DE_BAZA, fapteleVederii, permisiuniIntregi, vedereaFaptei } from "@/lib/echipa/reguli";
import type { DateleEchipei, RolAfisat } from "@/lib/echipa/date";
import { salveazaRolul, stergeRolul } from "@/lib/actions/echipa.actions";
import { useCalitate } from "@/components/dashboard/CalitateaMea";

/*
 * SETARI > ECHIPA > ROLURI (etapa E8 din docs/magazine-si-roluri/PLAN.md): ce poate face fiecare rol, si rolurile
 * proprii ale magazinului.
 *
 * Rolurile de sistem se pot doar citi: sunt aceleasi in toate magazinele. Cele proprii se fac bifand fapte din
 * aceeasi lista (`lib/acces/permisiuni`).
 *
 * ⚠ O FAPTA ISI TRAGE VEDEREA DUPA EA. „Editează comenzi” fara „Vede comenzile” n-ar atinge nimic: baza ii arata
 * omului randurile unui modul doar cu vederea lui. Bifezi fapta, se bifeaza si vederea; debifezi vederea, cad si
 * faptele. Serverul face la fel (`permisiuniIntregi`), deci ce vezi bifat e ce se salveaza.
 * ⚠ Un om care nu e proprietar poate pune intr-un rol doar drepturi pe care le are: celelalte casute sunt blocate.
 */

const CARTE = "overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10";
const CAMP = "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-10";
const MODULELE = Object.keys(MODULE) as Modul[];

const permisiunileModulului = (modul: Modul): Permisiune[] =>
  Object.keys(MODULE[modul].fapte).map((f) => `${modul}.${f}` as Permisiune);
const textulFaptei = (p: Permisiune): string => {
  const modul = p.slice(0, p.lastIndexOf(".")) as Modul;
  return (MODULE[modul].fapte as Record<string, string>)[p.slice(p.lastIndexOf(".") + 1)];
};

interface Ciorna {
  id?: string;
  nume: string;
  descriere: string;
  permisiuni: Set<Permisiune>;
}

export function RoluriSetari({ businessId, date }: { businessId: string | null; date: DateleEchipei | null }) {
  const calitate = useCalitate();
  const [inLucru, porneste] = useTransition();
  const [deschis, setDeschis] = useState<string | null>(null);
  const [ciorna, setCiorna] = useState<Ciorna | null>(null);
  const [deSters, setDeSters] = useState<RolAfisat | null>(null);

  if (!businessId || !date) {
    return <Callout variant="warning" title="Rolurile nu au putut fi încărcate">Reîncarcă pagina. Dacă se repetă, scrie-ne din Suport.</Callout>;
  }
  const magazin = businessId;
  const deSistem = date.roluri.filter((r) => r.deSistem);
  const proprii = date.roluri.filter((r) => !r.deSistem);
  /** Ce are voie sa puna intr-un rol omul care se uita: proprietarul orice, un membru doar ce are el. */
  const alMeu = (p: Permisiune) => !calitate || calitate.fel === "proprietar" || calitate.permisiuni.includes(p);

  function bifeaza(p: Permisiune, pusa: boolean) {
    setCiorna((c) => {
      if (!c) return c;
      const noi = new Set(c.permisiuni);
      if (pusa) {
        noi.add(p);
        const vedere = vedereaFaptei(p);
        if (vedere) noi.add(vedere);
      } else {
        noi.delete(p);
        for (const fapta of fapteleVederii(p)) noi.delete(fapta);
      }
      return { ...c, permisiuni: noi };
    });
  }

  function salveaza() {
    if (!ciorna) return;
    const { id, nume, descriere, permisiuni } = ciorna;
    porneste(async () => {
      const raspuns = await salveazaRolul(magazin, { id, nume, descriere, permisiuni: [...permisiuni] });
      if ("error" in raspuns) { toast.error(raspuns.error); return; }
      toast.success(id ? "Rolul a fost salvat." : "Rolul a fost creat.");
      setCiorna(null);
    });
  }

  function sterge(rol: RolAfisat) {
    porneste(async () => {
      const raspuns = await stergeRolul(magazin, rol.id);
      if ("error" in raspuns) { toast.error(raspuns.error); return; }
      toast.success(`Rolul ${rol.nume} a fost șters.`);
    });
  }

  if (ciorna) {
    const numeBun = ciorna.nume.trim().length >= 2;
    return (
      <div className="space-y-4">
        <div className={CARTE}>
          <div className="border-b border-border px-5 py-4">
            <p className="text-sm font-semibold text-foreground">{ciorna.id ? "Schimbă rolul" : "Rol nou"}</p>
          </div>
          <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
            <div>
              <label htmlFor="rol-nume" className="mb-1.5 block text-sm font-medium text-foreground">Numele rolului</label>
              <input id="rol-nume" value={ciorna.nume} maxLength={40} onChange={(e) => setCiorna({ ...ciorna, nume: e.target.value })} placeholder="de pildă: Casier" className={CAMP} />
            </div>
            <div>
              <label htmlFor="rol-descriere" className="mb-1.5 block text-sm font-medium text-foreground">Pe scurt, ce face</label>
              <input id="rol-descriere" value={ciorna.descriere} maxLength={200} onChange={(e) => setCiorna({ ...ciorna, descriere: e.target.value })} placeholder="Apare lângă rol când inviți pe cineva" className={CAMP} />
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {MODULELE.map((modul) => (
            <fieldset key={modul} className={cn(CARTE, "min-w-0")}>
              <legend className="sr-only">{MODULE[modul].nume}</legend>
              <p aria-hidden className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground">{MODULE[modul].nume}</p>
              <ul className="px-3 py-2">
                {permisiunileModulului(modul).map((p) => {
                  const deBaza = p === PERMISIUNE_DE_BAZA;
                  const blocata = deBaza || (!alMeu(p) && !ciorna.permisiuni.has(p));
                  return (
                    <li key={p}>
                      <label className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm text-foreground hover:bg-muted", blocata && "cursor-not-allowed opacity-60 hover:bg-transparent")}>
                        <input
                          type="checkbox"
                          checked={deBaza || ciorna.permisiuni.has(p)}
                          disabled={blocata}
                          onChange={(e) => bifeaza(p, e.target.checked)}
                          className="h-4 w-4 shrink-0 rounded border-border accent-primary"
                        />
                        <span className="min-w-0">{textulFaptei(p)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </div>

        <p className="text-xs text-muted-foreground">
          Panoul principal îl vede orice om din echipă. O faptă bifată bifează și vederea modulului ei: fără ea, omul n-ar avea asupra a ce să lucreze.
        </p>

        <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-border bg-background px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
          <Button className="min-h-11 sm:min-h-9" disabled={inLucru || !numeBun} onClick={salveaza}>
            {inLucru && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {ciorna.id ? "Salvează rolul" : "Creează rolul"}
          </Button>
          <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={inLucru} onClick={() => setCiorna(null)}>Renunță</Button>
        </div>
      </div>
    );
  }

  const rand = (rol: RolAfisat) => {
    const eDeschis = deschis === rol.id;
    const pe = new Set(rol.permisiuni);
    return (
      <li key={rol.id}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4">
          <button
            type="button"
            aria-expanded={eDeschis}
            onClick={() => setDeschis(eDeschis ? null : rol.id)}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", eDeschis && "rotate-180")} aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{rol.nume}</span>
              <span className="block text-sm text-muted-foreground">
                {rol.descriere || `${rol.permisiuni.length} permisiuni`}
              </span>
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm tabular-nums text-muted-foreground">
              {rol.membri === 0 ? "Niciun om" : rol.membri === 1 ? "Un om" : `${rol.membri} oameni`}
            </span>
            {rol.potScrie && (
              <>
                <Button
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={inLucru}
                  onClick={() => setCiorna({ id: rol.id, nume: rol.nume, descriere: rol.descriere, permisiuni: new Set(permisiuniIntregi(rol.permisiuni)) })}
                >
                  Schimbă
                </Button>
                <Button variant="destructive" className="min-h-11 sm:min-h-9" disabled={inLucru} onClick={() => setDeSters(rol)}>Șterge</Button>
              </>
            )}
          </div>
        </div>
        {eDeschis && (
          <div className="grid gap-x-8 gap-y-4 border-t border-border bg-background px-5 py-4 sm:grid-cols-2">
            {MODULELE.filter((modul) => permisiunileModulului(modul).some((p) => pe.has(p))).map((modul) => (
              <div key={modul} className="min-w-0">
                <p className="text-xs font-semibold text-foreground">{MODULE[modul].nume}</p>
                <ul className="mt-1 space-y-0.5 text-sm text-muted-foreground">
                  {permisiunileModulului(modul).filter((p) => pe.has(p)).map((p) => <li key={p}>{textulFaptei(p)}</li>)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div className={CARTE}>
        <div className="border-b border-border px-5 py-4">
          <p className="text-sm font-semibold text-foreground">Rolurile Edinio</p>
          <p className="mt-0.5 text-sm text-muted-foreground">Aceleași în orice magazin. Apasă pe un rol ca să vezi ce poate face.</p>
        </div>
        <ul className="divide-y divide-border">{deSistem.map(rand)}</ul>
        <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
          Proprietarul poate tot, fără rol. Numai el șterge magazinul, îi mută proprietatea și dă sau ia rolul de Administrator.
        </p>
      </div>

      <div className={CARTE}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Rolurile magazinului</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Făcute de tine, din aceleași permisiuni.</p>
          </div>
          {date.potAdministra && (
            <Button className="min-h-11 sm:min-h-9" onClick={() => setCiorna({ nume: "", descriere: "", permisiuni: new Set([PERMISIUNE_DE_BAZA]) })}>
              <Plus className="h-4 w-4" aria-hidden />
              Rol nou
            </Button>
          )}
        </div>
        {proprii.length > 0
          ? <ul className="divide-y divide-border">{proprii.map(rand)}</ul>
          : <p className="px-5 py-4 text-sm text-muted-foreground">Magazinul nu are încă roluri proprii. Fă unul când niciun rol Edinio nu se potrivește cu ce face un om din echipă.</p>}
      </div>

      <Dialog open={deSters !== null} onOpenChange={(d) => { if (!d) setDeSters(null); }}>
        <DialogContent>
          {deSters && (
            <>
              <DialogHeader>
                {/* `pr-8`: titlul poarta numele rolului si altfel intra sub butonul de inchidere din colt. */}
                <DialogTitle className="pr-8 leading-snug">
                  {deSters.membri > 0 ? `Rolul ${deSters.nume} nu se poate șterge încă` : `Ștergi rolul ${deSters.nume}?`}
                </DialogTitle>
                <DialogDescription>
                  {deSters.membri === 0
                    ? "Rolul dispare din listă. Nu atinge niciun om din echipă."
                    : deSters.membri === 1
                      ? "Îl are un om din echipă. Dă-i întâi alt rol, din Membri, apoi îl poți șterge."
                      : `Îl au ${deSters.membri} oameni din echipă. Dă-le întâi alt rol, din Membri, apoi îl poți șterge.`}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                {/* Un rol folosit nu se poate sterge (serverul refuza): fereastra spune ce e de facut, nu ofera un buton fara rost. */}
                {deSters.membri > 0 ? (
                  <DialogClose render={<Button />}>Am înțeles</DialogClose>
                ) : (
                  <>
                    <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
                    <Button type="button" variant="destructive" onClick={() => { const r = deSters; setDeSters(null); sterge(r); }}>Șterge rolul</Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
