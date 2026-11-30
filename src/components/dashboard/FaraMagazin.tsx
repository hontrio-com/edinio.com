"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, LogOut, Store } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { vreauMagazinulMeu } from "@/lib/actions/cont-fara-magazin.actions";

/*
 * CE VEDE UN OM CARE NU LUCREAZA IN NICIUN MAGAZIN (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Se poate ajunge aici in trei feluri: omul a fost scos din echipa in care lucra, accesul lui a fost suspendat, ori
 * si-a sters singurul magazin. Contul lui e intreg si poate intra in el; doar ca panoul n-are ce magazin sa arate.
 *
 * ⚠ Pana la E8 starea asta era o bucla: panoul trimitea omul la pasii de deschidere a unui magazin, iar stratul de
 * intrare, vazand pasii incheiati, il intorcea in panou. Cadrul panoului deseneaza acum ecranul de aici in locul
 * paginii, deci nicio pagina nu mai apuca sa trimita nicaieri.
 */
export function FaraMagazin({ email, suspendate, eAdmin }: {
  email: string;
  /** Numele magazinelor in care accesul omului e suspendat. */
  suspendate: string[];
  /** Administrator al platformei: are si panoul de Admin. */
  eAdmin: boolean;
}) {
  const [lucreaza, setLucreaza] = useState(false);
  const [eroare, setEroare] = useState<string | null>(null);

  async function deschide() {
    setLucreaza(true);
    setEroare(null);
    const raspuns = await vreauMagazinulMeu();
    if ("error" in raspuns) { setEroare(raspuns.error); setLucreaza(false); return; }
    /* Incarcare intreaga: pasii de deschidere au cadrul lor, iar stratul de intrare trebuie sa intrebe baza din nou. */
    window.location.assign(new URL(raspuns.mergiLa, window.location.origin));
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="mx-auto w-full max-w-xl flex-1 px-4 py-10 sm:py-14">
        <div className="text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Store className="h-6 w-6" aria-hidden />
          </span>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Nu lucrezi în niciun magazin acum</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Contul tău este în regulă, dar nu are niciun magazin în care să intre.
          </p>
        </div>

        {suspendate.length > 0 && (
          <div className="mt-8 rounded-2xl border border-border bg-card p-5">
            <p className="text-sm font-medium text-foreground">
              {suspendate.length === 1
                ? `Accesul tău în magazinul ${suspendate[0]} a fost suspendat.`
                : "Accesul tău a fost suspendat în aceste magazine:"}
            </p>
            {suspendate.length > 1 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-foreground">
                {suspendate.map((nume) => <li key={nume}>{nume}</li>)}
              </ul>
            )}
            <p className="mt-2 text-sm text-muted-foreground">
              Îl poate porni la loc proprietarul magazinului sau un administrator al lui. Până atunci nu poți lucra acolo.
            </p>
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-medium text-foreground">Vrei un magazin al tău?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Îl deschizi în câțiva pași: datele magazinului, aspectul și planul. Dacă aștepți o invitație într-o echipă, o primești pe e-mail.
          </p>
          <Button size="lg" className="mt-4 min-h-11 w-full sm:w-auto" disabled={lucreaza} onClick={deschide}>
            {lucreaza && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Deschide un magazin
          </Button>
          {eroare && <p role="alert" className="mt-3 text-sm text-destructive">{eroare}</p>}
        </div>

        <div className="mt-8 flex flex-col items-center gap-3 border-t border-border pt-6 sm:flex-row sm:justify-between">
          <form action="/api/auth/iesire" method="post">
            <button type="submit" className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-destructive">
              <LogOut className="h-4 w-4" aria-hidden />
              Deconectează-te
            </button>
          </form>
          <div className="flex items-center gap-4">
            {eAdmin && (
              <Link href="/admin" className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}>Panou Admin</Link>
            )}
            {email && <span className="hidden text-xs text-muted-foreground sm:inline">{email}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
