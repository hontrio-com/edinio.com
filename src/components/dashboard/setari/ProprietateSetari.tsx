"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { mutaProprietateaMagazinului, stergeMagazinulMeu } from "@/lib/actions/proprietate.actions";
import { parasesteMagazinul } from "@/lib/actions/echipa.actions";
import { deschidePanoulDeLaCapat } from "@/components/dashboard/canal-magazin";

/*
 * SETARI > MAGAZIN > PROPRIETATE (etapa E8 din docs/magazine-si-roluri/PLAN.md, hotararea D8): mutarea magazinului
 * catre alt om si stergerea lui. Numai proprietarul vede sectiunea.
 *
 * Amandoua faptele nu se mai pot intoarce, deci cer numele magazinului scris de mana si parola contului (serverul
 * le verifica; aici doar se cer). Dupa oricare, panoul se deschide de la capat: nimic din ce era pe ecran nu mai e
 * adevarat.
 */

const CARTE = "overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10";
const CAMP = "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-10";

export interface OmDinEchipa {
  userId: string;
  nume: string;
  /** Are acces acum (nu e suspendat): doar un asemenea om poate primi magazinul. */
  activ: boolean;
}

function Confirmari({ prefix, numeMagazin, areParola, numeScris, laNume, parola, laParola }: {
  prefix: string;
  numeMagazin: string;
  areParola: boolean;
  numeScris: string;
  laNume: (v: string) => void;
  parola: string;
  laParola: (v: string) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor={`${prefix}-nume`} className="mb-1.5 block text-sm font-medium text-foreground">
          Scrie numele magazinului: <span className="font-semibold">{numeMagazin}</span>
        </label>
        <input id={`${prefix}-nume`} value={numeScris} onChange={(e) => laNume(e.target.value)} autoComplete="off" className={CAMP} />
      </div>
      {areParola && (
        <div>
          <label htmlFor={`${prefix}-parola`} className="mb-1.5 block text-sm font-medium text-foreground">Parola contului tău</label>
          <input id={`${prefix}-parola`} type="password" value={parola} onChange={(e) => laParola(e.target.value)} autoComplete="current-password" className={CAMP} />
        </div>
      )}
    </div>
  );
}

export function ProprietateSetari({ businessId, numeMagazin, oameni, areParola }: {
  businessId: string | null;
  numeMagazin: string;
  oameni: OmDinEchipa[];
  /** Contul are o parola (altfel a intrat doar cu Google si n-are ce parola sa scrie). */
  areParola: boolean;
}) {
  const [inLucru, porneste] = useTransition();
  const [catre, setCatre] = useState("");
  const [numeMutare, setNumeMutare] = useState("");
  const [parolaMutare, setParolaMutare] = useState("");
  const [numeStergere, setNumeStergere] = useState("");
  const [parolaStergere, setParolaStergere] = useState("");
  const [intreaba, setIntreaba] = useState<"muta" | "sterge" | null>(null);

  if (!businessId) return null;
  const magazin = businessId;
  const activi = oameni.filter((o) => o.activ);
  const ales = activi.find((o) => o.userId === catre);
  const acelasiNume = (scris: string) => scris.trim().toLocaleLowerCase("ro") === numeMagazin.trim().toLocaleLowerCase("ro");
  const potMuta = !!ales && acelasiNume(numeMutare) && (!areParola || parolaMutare !== "");
  const potSterge = acelasiNume(numeStergere) && (!areParola || parolaStergere !== "");

  function muta() {
    if (!ales) return;
    porneste(async () => {
      const raspuns = await mutaProprietateaMagazinului(magazin, { catre: ales.userId, numeScris: numeMutare, parola: parolaMutare || undefined });
      if ("error" in raspuns) { toast.error(raspuns.error, { duration: 10_000 }); return; }
      toast.success(`Magazinul este acum al lui ${ales.nume}. Tu rămâi în echipă, ca Administrator.`);
      deschidePanoulDeLaCapat();
    });
  }

  function sterge() {
    porneste(async () => {
      const raspuns = await stergeMagazinulMeu(magazin, { numeScris: numeStergere, parola: parolaStergere || undefined });
      if ("error" in raspuns) { toast.error(raspuns.error, { duration: 20_000 }); return; }
      toast.success(`Magazinul ${numeMagazin} a fost șters.`);
      deschidePanoulDeLaCapat();
    });
  }

  return (
    <div className="space-y-4">
      {/* ── Mutarea proprietatii ── */}
      <div className={CARTE}>
        <div className="border-b border-border px-5 py-4">
          <p className="text-sm font-semibold text-foreground">Mută proprietatea</p>
          <p className="mt-0.5 text-sm text-muted-foreground">Dai magazinul altui om din echipă. El devine proprietar, iar tu rămâi în echipă ca Administrator.</p>
        </div>
        <div className="space-y-4 px-5 py-5">
          {activi.length === 0 ? (
            <Callout variant="info" title="Nu ai cui să dai magazinul">
              Proprietatea se mută doar către un om care e deja în echipă și are acces. Invită-l întâi din Setări &gt; Echipă &gt; Membri.
            </Callout>
          ) : (
            <>
              <div>
                <label htmlFor="proprietate-catre" className="mb-1.5 block text-sm font-medium text-foreground">Noul proprietar</label>
                <select id="proprietate-catre" value={catre} onChange={(e) => setCatre(e.target.value)} className={`${CAMP} sm:max-w-sm`}>
                  <option value="">Alege un om din echipă</option>
                  {activi.map((o) => <option key={o.userId} value={o.userId}>{o.nume}</option>)}
                </select>
              </div>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                <li>Noul proprietar poate tot, inclusiv să te scoată din echipă și să șteargă magazinul.</li>
                <li>Abonamentul și cardul salvat sunt ale magazinului și rămân ale lui: plata următoare se ia de pe același card, până îl schimbă noul proprietar.</li>
                <li>Nu poți lua magazinul înapoi singur. Ți-l poate da înapoi doar noul proprietar.</li>
              </ul>
              <Confirmari prefix="muta" numeMagazin={numeMagazin} areParola={areParola} numeScris={numeMutare} laNume={setNumeMutare} parola={parolaMutare} laParola={setParolaMutare} />
              <Button variant="destructive" className="min-h-11 sm:min-h-9" disabled={!potMuta || inLucru} onClick={() => setIntreaba("muta")}>
                {inLucru && intreaba === null && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Mută proprietatea
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ── Stergerea magazinului ── */}
      <div className={CARTE}>
        <div className="border-b border-border px-5 py-4">
          <p className="text-sm font-semibold text-foreground">Șterge magazinul</p>
          <p className="mt-0.5 text-sm text-muted-foreground">Magazinul {numeMagazin} dispare cu tot ce ține de el. Contul tău și celelalte magazine ale tale rămân.</p>
        </div>
        <div className="space-y-4 px-5 py-5">
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Se șterg produsele, comenzile, clienții, paginile, setările și legăturile cu integrările.</li>
            <li>Magazinul nu se mai deschide la adresa lui, iar domeniul propriu e scos din rutare.</li>
            <li>Abonamentul magazinului se anulează pe loc și nu se mai reînnoiește.</li>
            <li>Oamenii din echipă își pierd accesul la el.</li>
            <li>Facturile abonamentului rămân în contul tău.</li>
          </ul>
          <Callout variant="danger" title="Ștergerea nu se poate întoarce">Nici noi nu mai putem aduce magazinul înapoi după aceea.</Callout>
          <Confirmari prefix="sterge" numeMagazin={numeMagazin} areParola={areParola} numeScris={numeStergere} laNume={setNumeStergere} parola={parolaStergere} laParola={setParolaStergere} />
          <Button variant="destructive" className="min-h-11 sm:min-h-9" disabled={!potSterge || inLucru} onClick={() => setIntreaba("sterge")}>
            Șterge magazinul definitiv
          </Button>
        </div>
      </div>

      <Dialog open={intreaba !== null} onOpenChange={(d) => { if (!d) setIntreaba(null); }}>
        <DialogContent>
          {intreaba && (
            <>
              <DialogHeader>
                <DialogTitle className="pr-8 leading-snug">{intreaba === "muta" ? `Dai magazinul ${numeMagazin} lui ${ales?.nume ?? ""}?` : `Ștergi definitiv magazinul ${numeMagazin}?`}</DialogTitle>
                <DialogDescription>
                  {intreaba === "muta"
                    ? "Din clipa asta el e proprietarul, iar tu ești Administrator în echipa lui. Nu se poate întoarce fără el."
                    : "Tot ce ține de magazin se șterge acum, iar abonamentul lui se anulează. Nu se mai poate întoarce."}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
                <Button type="button" variant="destructive" onClick={() => { const ce = intreaba; setIntreaba(null); if (ce === "muta") muta(); else sterge(); }}>
                  {intreaba === "muta" ? "Da, mută proprietatea" : "Da, șterge magazinul"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {inLucru && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Se lucrează. Nu închide pagina.
        </p>
      )}
    </div>
  );
}

/** Cardul din „General” al unui om din echipa: in ce magazin lucreaza, cu ce rol, si drumul de plecare. */
export function PleacaDinEchipa({ businessId, numeMagazin, rol }: { businessId: string; numeMagazin: string; rol: string }) {
  const [inLucru, porneste] = useTransition();
  const [intreaba, setIntreaba] = useState(false);

  function pleaca() {
    porneste(async () => {
      const raspuns = await parasesteMagazinul(businessId);
      if ("error" in raspuns) { toast.error(raspuns.error); return; }
      toast.success(`Ai plecat din echipa magazinului ${numeMagazin}.`);
      deschidePanoulDeLaCapat();
    });
  }

  return (
    <div className={CARTE}>
      <div className="border-b border-border px-5 py-4">
        <p className="text-sm font-semibold text-foreground">Echipa magazinului {numeMagazin}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5">
        <p className="min-w-0 text-sm text-muted-foreground">
          Lucrezi aici cu rolul <span className="font-medium text-foreground">{rol}</span>. Vezi în panou doar ce ține de rolul tău.
        </p>
        <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={inLucru} onClick={() => setIntreaba(true)}>
          {inLucru && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Pleacă din echipă
        </Button>
      </div>
      <Dialog open={intreaba} onOpenChange={setIntreaba}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="pr-8 leading-snug">Pleci din echipa magazinului {numeMagazin}?</DialogTitle>
            <DialogDescription>Nu vei mai putea intra în acest magazin. Contul tău rămâne. Te poate invita din nou proprietarul sau un administrator.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
            <Button type="button" variant="destructive" onClick={() => { setIntreaba(false); pleaca(); }}>Pleacă din echipă</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
