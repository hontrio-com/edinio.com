"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, MailPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EtichetaStare } from "@/components/ui/eticheta-stare";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import type { DateleEchipei, InvitatieAfisata, MembruAfisat, RolAfisat } from "@/lib/echipa/date";
import {
  invitaInEchipa, reactiveazaMembrul, retrimiteInvitatia, revocaInvitatia, schimbaRolulMembrului, scoateMembrul,
  suspendaMembrul, type RaspunsEchipa,
} from "@/lib/actions/echipa.actions";

/*
 * SETARI > ECHIPA > MEMBRI (etapa E8 din docs/magazine-si-roluri/PLAN.md): oamenii din echipa magazinului,
 * invitatiile care asteapta si locurile de pe plan.
 *
 * Datele vin de la server (`lib/echipa/date`), cu tot cu ce POATE face cu fiecare rand omul care se uita: butoanele
 * pe care oricum le-ar refuza serverul nu se arata. Fiecare apasare cheama o actiune (`echipa.actions`), care trece
 * prin poarta, aplica regulile si reimprospateaza pagina.
 */

const CAMP = "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 sm:h-10";
const CARTE = "overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10";

function ziua(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ro-RO", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Bucharest" });
}

const numeleOmului = (nume: string, email: string | null) => nume.trim() || email || "Fără nume";

type Confirmare =
  | { fel: "scoate"; membru: MembruAfisat }
  | { fel: "suspenda"; membru: MembruAfisat }
  | { fel: "retrage"; invitatie: InvitatieAfisata };

export function EchipaSetari({ businessId, date, numeMagazin }: {
  businessId: string | null;
  date: DateleEchipei | null;
  numeMagazin: string;
}) {
  const router = useRouter();
  const [inLucru, porneste] = useTransition();
  /** Randul asupra caruia se lucreaza acum: butoanele lui arata ca asteapta, restul raman apasabile dupa. */
  const [tinta, setTinta] = useState<string | null>(null);
  const [confirmare, setConfirmare] = useState<Confirmare | null>(null);
  const [invita, setInvita] = useState(false);
  const [email, setEmail] = useState("");
  const [rolAles, setRolAles] = useState("");

  if (!businessId || !date) {
    return <Callout variant="warning" title="Echipa nu a putut fi încărcată">Reîncarcă pagina. Dacă se repetă, scrie-ne din Suport.</Callout>;
  }
  const magazin = businessId;
  const { locuri, roluri, membri, invitatii, proprietar, potAdministra } = date;
  const rolDupaId = new Map(roluri.map((r) => [r.id, r]));
  const deDat = roluri.filter((r) => r.potDa);
  const faraLocuri = locuri.libere !== null && locuri.libere < 1;

  /** Cheama o actiune a echipei si arata ce a raspuns. `la` e randul care arata ca asteapta. */
  function fa(la: string, actiune: () => Promise<RaspunsEchipa>, reusit: string, dupa?: () => void) {
    setTinta(la);
    porneste(async () => {
      const raspuns = await actiune();
      setTinta(null);
      if ("error" in raspuns) {
        toast.error(raspuns.error);
        /*
         * Un refuz inseamna de obicei ca lista de pe ecran e veche (alt om a ocupat locul, rolul s-a schimbat intre
         * timp): se reimprospateaza, ca omul sa vada starea de acum, nu „0 din 1 locuri” langa „nu mai sunt locuri”.
         */
        router.refresh();
        return;
      }
      if (raspuns.avertisment) toast.warning(raspuns.avertisment, { duration: 10_000 });
      else toast.success(reusit);
      dupa?.();
    });
  }

  function trimiteInvitatia(e: React.FormEvent) {
    e.preventDefault();
    const adresa = email.trim();
    if (!adresa || !rolAles) return;
    fa("invitatie-noua", () => invitaInEchipa(magazin, { email: adresa, rolId: rolAles }), `Invitația a plecat către ${adresa}.`, () => {
      setEmail("");
      setRolAles("");
      setInvita(false);
    });
  }

  const asteapta = (la: string) => inLucru && tinta === la;

  return (
    <div className="space-y-4">
      {/* ── Locurile de pe plan si invitarea ── */}
      <div className={CARTE}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Echipa magazinului {numeMagazin}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {locuri.limita === null
                ? `${locuri.ocupate === 1 ? "Un loc ocupat" : `${locuri.ocupate} locuri ocupate`}. Planul tău nu are limită de oameni.`
                : locuri.limita === 0
                  ? "Planul magazinului nu include o echipă."
                  : `${locuri.ocupate} din ${locuri.limita} ${locuri.limita === 1 ? "loc ocupat" : "locuri ocupate"} pe planul tău.`}
            </p>
          </div>
          {potAdministra && !invita && (
            <Button className="min-h-11 sm:min-h-9" disabled={faraLocuri || deDat.length === 0} onClick={() => setInvita(true)}>
              <MailPlus className="h-4 w-4" aria-hidden />
              Invită un om
            </Button>
          )}
        </div>

        {potAdministra && faraLocuri && (
          <div className="border-t border-border px-5 py-4">
            <Callout variant="info" title={locuri.limita === 0 ? "Ai nevoie de un plan cu echipă" : "Nu mai sunt locuri în echipă"}>
              {locuri.limita === 0
                ? "Alege un plan Basic, Premium sau Ultra din Setări > Plan ca să poți invita oameni."
                : "Se numără oamenii din echipă și invitațiile care așteaptă. Treci pe un plan mai mare din Setări > Plan, retrage o invitație sau scoate pe cineva."}
            </Callout>
          </div>
        )}

        {invita && (
          <form onSubmit={trimiteInvitatia} className="space-y-4 border-t border-border px-5 py-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="echipa-email" className="mb-1.5 block text-sm font-medium text-foreground">Adresa de e-mail</label>
                <input
                  id="echipa-email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nume@exemplu.ro"
                  className={CAMP}
                  required
                />
              </div>
              <div>
                <label htmlFor="echipa-rol" className="mb-1.5 block text-sm font-medium text-foreground">Rolul</label>
                {/* Rolul se ALEGE: primul din lista e „Administrator”, iar o invitatie trimisa din graba n-are voie sa dea tot. */}
                <select id="echipa-rol" value={rolAles} onChange={(e) => setRolAles(e.target.value)} className={CAMP} required>
                  <option value="">Alege rolul</option>
                  {deDat.map((r) => <option key={r.id} value={r.id}>{r.nume}</option>)}
                </select>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {rolDupaId.get(rolAles)?.descriere || "Omul vede în panou doar ce ține de rolul lui."}
            </p>
            <p className="text-xs text-muted-foreground">
              Omul primește un e-mail cu o legătură valabilă 7 zile. Dacă nu are cont Edinio, își face unul din aceeași pagină, fără să deschidă un magazin.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11 sm:min-h-9" disabled={asteapta("invitatie-noua") || !email.trim() || !rolAles}>
                {asteapta("invitatie-noua") && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Trimite invitația
              </Button>
              <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setInvita(false)}>Renunță</Button>
            </div>
          </form>
        )}
      </div>

      {/* ── Oamenii ── */}
      <div className={CARTE}>
        <div className="border-b border-border px-5 py-4">
          <p className="text-sm font-semibold text-foreground">Oameni</p>
        </div>
        <ul className="divide-y divide-border">
          <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4">
            <Om nume={numeleOmului(proprietar.nume, proprietar.email)} email={proprietar.email} tu={proprietar.euInsumi} />
            <span className="text-sm font-medium text-foreground">Proprietar</span>
          </li>
          {membri.map((m) => {
            const rol = rolDupaId.get(m.rolId);
            const alegeri = alegerileDeRol(deDat, rol);
            return (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <Om nume={numeleOmului(m.nume, m.email)} email={m.email} tu={m.euInsumi} />
                  {m.stare === "suspendat" && <EtichetaStare ton="rau">Suspendat</EtichetaStare>}
                </div>
                {m.potSchimba ? (
                  <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                    <select
                      aria-label={`Rolul lui ${numeleOmului(m.nume, m.email)}`}
                      value={m.rolId}
                      disabled={asteapta(m.userId)}
                      onChange={(e) => {
                        const nou = rolDupaId.get(e.target.value);
                        if (nou) fa(m.userId, () => schimbaRolulMembrului(magazin, m.userId, nou.id), `${numeleOmului(m.nume, m.email)} are acum rolul ${nou.nume}.`);
                      }}
                      className={`${CAMP} sm:w-52`}
                    >
                      {alegeri.map((r) => <option key={r.id} value={r.id}>{r.nume}</option>)}
                    </select>
                    {m.stare === "suspendat" ? (
                      <Button
                        variant="outline"
                        className="min-h-11 sm:min-h-10"
                        disabled={asteapta(m.userId)}
                        onClick={() => fa(m.userId, () => reactiveazaMembrul(magazin, m.userId), `${numeleOmului(m.nume, m.email)} are din nou acces.`)}
                      >
                        Reactivează
                      </Button>
                    ) : (
                      <Button variant="outline" className="min-h-11 sm:min-h-10" disabled={asteapta(m.userId)} onClick={() => setConfirmare({ fel: "suspenda", membru: m })}>
                        Suspendă
                      </Button>
                    )}
                    <Button variant="destructive" className="min-h-11 sm:min-h-10" disabled={asteapta(m.userId)} onClick={() => setConfirmare({ fel: "scoate", membru: m })}>
                      Scoate
                    </Button>
                    {asteapta(m.userId) && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Se salvează" />}
                  </div>
                ) : (
                  <span className="text-sm text-foreground">{rol?.nume ?? "Rol necunoscut"}</span>
                )}
              </li>
            );
          })}
        </ul>
        {membri.length === 0 && (
          <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
            Deocamdată lucrezi singur în magazin. Invită pe cineva și alege-i un rol: va vedea doar ce ține de rolul lui.
          </p>
        )}
      </div>

      {/* ── Invitatiile care asteapta ── */}
      {invitatii.length > 0 && (
        <div className={CARTE}>
          <div className="border-b border-border px-5 py-4">
            <p className="text-sm font-semibold text-foreground">Invitații care așteaptă</p>
          </div>
          <ul className="divide-y divide-border">
            {invitatii.map((i) => {
              const rol = rolDupaId.get(i.rolId);
              const potAtinge = potAdministra && !!rol?.potDa;
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{i.email}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                      <span>{rol?.nume ?? "Rol necunoscut"}</span>
                      {i.expirata
                        ? <EtichetaStare ton="asteptare">A expirat pe {ziua(i.expiraLa)}</EtichetaStare>
                        : <span>valabilă până pe {ziua(i.expiraLa)}</span>}
                    </p>
                  </div>
                  {potAtinge && (
                    <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                      <Button
                        variant="outline"
                        className="min-h-11 sm:min-h-10"
                        disabled={asteapta(i.id) || (i.expirata && faraLocuri)}
                        onClick={() => fa(i.id, () => retrimiteInvitatia(magazin, i.id), `Invitația a fost retrimisă către ${i.email}.`)}
                      >
                        {asteapta(i.id) && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                        Retrimite
                      </Button>
                      <Button variant="outline" className="min-h-11 sm:min-h-10" disabled={asteapta(i.id)} onClick={() => setConfirmare({ fel: "retrage", invitatie: i })}>
                        Retrage
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Dialog open={confirmare !== null} onOpenChange={(deschis) => { if (!deschis) setConfirmare(null); }}>
        <DialogContent>
          {confirmare && (
            <>
              <DialogHeader>
                {/* `pr-8`: titlul poarta un nume ori o adresa si altfel intra sub butonul de inchidere din colt. */}
                <DialogTitle className="pr-8 leading-snug">{titlulConfirmarii(confirmare)}</DialogTitle>
                <DialogDescription>{textulConfirmarii(confirmare, numeMagazin)}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button variant="outline" />}>Renunță</DialogClose>
                <Button
                  type="button"
                  variant={confirmare.fel === "suspenda" ? "default" : "destructive"}
                  onClick={() => {
                    const c = confirmare;
                    setConfirmare(null);
                    if (c.fel === "scoate") fa(c.membru.userId, () => scoateMembrul(magazin, c.membru.userId), `${numeleOmului(c.membru.nume, c.membru.email)} a fost scos din echipă.`);
                    else if (c.fel === "suspenda") fa(c.membru.userId, () => suspendaMembrul(magazin, c.membru.userId), `Accesul lui ${numeleOmului(c.membru.nume, c.membru.email)} a fost suspendat.`);
                    else fa(c.invitatie.id, () => revocaInvitatia(magazin, c.invitatie.id), `Invitația către ${c.invitatie.email} a fost retrasă.`);
                  }}
                >
                  {confirmare.fel === "scoate" ? "Scoate din echipă" : confirmare.fel === "suspenda" ? "Suspendă accesul" : "Retrage invitația"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Rolurile din lista unui om: cele pe care le poate da cel care se uita, plus rolul de acum al omului (ca lista sa-l arate). */
function alegerileDeRol(deDat: readonly RolAfisat[], acum: RolAfisat | undefined): RolAfisat[] {
  if (!acum || deDat.some((r) => r.id === acum.id)) return [...deDat];
  return [acum, ...deDat];
}

function titlulConfirmarii(c: Confirmare): string {
  if (c.fel === "scoate") return `Scoți pe ${numeleOmului(c.membru.nume, c.membru.email)} din echipă?`;
  if (c.fel === "suspenda") return `Suspenzi accesul lui ${numeleOmului(c.membru.nume, c.membru.email)}?`;
  return `Retragi invitația către ${c.invitatie.email}?`;
}

function textulConfirmarii(c: Confirmare, numeMagazin: string): string {
  if (c.fel === "scoate") {
    return `Nu va mai putea intra în magazinul ${numeMagazin}, de la prima apăsare. Contul lui Edinio rămâne. Îl poți invita din nou oricând.`;
  }
  if (c.fel === "suspenda") {
    return `Nu va mai putea lucra în magazinul ${numeMagazin} până îl reactivezi. Rolul și locul lui în echipă rămân.`;
  }
  return "Legătura din e-mail nu va mai funcționa. Poți trimite altă invitație oricând.";
}

function Om({ nume, email, tu }: { nume: string; email: string | null; tu: boolean }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-foreground">
        {nume}
        {tu && <span className="ml-2 text-xs font-normal text-muted-foreground">(tu)</span>}
      </p>
      {email && email !== nume && <p className="truncate text-sm text-muted-foreground">{email}</p>}
    </div>
  );
}
