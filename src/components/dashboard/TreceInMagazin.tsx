"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { alegeMagazinul } from "@/lib/actions/magazin-curent.actions";
import { anuntaMagazinulAles } from "./canal-magazin";

/*
 * Trece browserul in magazinul unui lucru deschis dupa identificator (o comanda dintr-un e-mail) si se intoarce la el
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md). Vezi `app/(dashboard)/dashboard/alt-magazin/page.tsx`.
 *
 * Trecerea porneste singura: omul a cerut pagina, iar magazinul ei e al lui. Daca serverul refuza sau nu raspunde,
 * ramane un mesaj cu cele doua iesiri, nu o rotita fara sfarsit.
 */
export function TreceInMagazin({ magazin, nume, inapoi }: { magazin: string; nume: string; inapoi: string }) {
  const [eroare, setEroare] = useState<string | null>(null);
  const [incercare, setIncercare] = useState(0);
  const pornita = useRef(-1);

  useEffect(() => {
    if (pornita.current === incercare) return;
    pornita.current = incercare;
    alegeMagazinul(magazin)
      .then((r) => {
        if ("error" in r) { setEroare(r.error); return; }
        anuntaMagazinulAles(r.magazin);
        /* Incarcare intreaga: cadrul panoului (numele, meniul, clopotelul) se reface pe magazinul nou. */
        window.location.assign(new URL(inapoi, window.location.origin));
      })
      .catch(() => setEroare("Nu am putut schimba magazinul. Verifică conexiunea și încearcă din nou."));
  }, [magazin, inapoi, incercare]);

  if (eroare) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-16">
        <div className="rounded-2xl border border-border bg-surface p-6 text-center" role="alert">
          <h1 className="text-lg font-semibold text-foreground">Pagina e din magazinul {nume}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{eroare}</p>
          <div className="mt-5 grid gap-2">
            <Button type="button" className="w-full" onClick={() => { setEroare(null); setIncercare((n) => n + 1); }}>
              Încearcă din nou
            </Button>
            <Link href="/dashboard" className={cn(buttonVariants({ variant: "outline" }), "w-full")}>
              Rămâi în magazinul de acum
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-4 px-4 py-24 text-center" role="status">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">
        Pagina e din magazinul <strong className="font-semibold text-foreground">{nume}</strong>. Îl deschidem…
      </p>
    </div>
  );
}
