"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { adresaTrecerii } from "@/lib/acces/alt-magazin";
import { useMagazinCurent } from "./MagazinCurent";

/*
 * Arata pagina unui lucru (o comanda, un formular) numai cand cadrul panoului e in MAGAZINUL lui
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md). De ce: `lib/acces/alt-magazin.ts`.
 *
 * Paginile acestea isi deschid lucrul dupa identificator, din orice magazin al omului. Cand cadrul e in alt magazin
 * al lui (linkul „Vezi comanda” dintr-un e-mail, o adresa tinuta minte), comanda nu se deseneaza sub numele si
 * meniul celuilalt magazin: in locul ei apare o asteptare, iar browserul pleaca la trecere, care il muta in
 * magazinul lucrului si il aduce inapoi aici.
 *
 * ⚠ Se compara cu magazinul CADRULUI (`useMagazinCurent`), nu cu cookie-ul: ce trebuie sa se potriveasca e ce vede
 * omul in jurul paginii. Asa nu costa nicio citire in plus, iar asteptarea iese deja de pe server, fara ca lucrul
 * celuilalt magazin sa apuce sa clipeasca pe ecran.
 *
 * ⚠ Nu e o paza de acces: pagina a verificat deja pe server ca magazinul lucrului e al omului.
 */
export function DoarInMagazinul({ magazin, cale, children }: {
  /** Magazinul lucrului de pe pagina. */
  magazin: string;
  /** Calea paginii, la care se intoarce dupa trecere. */
  cale: string;
  children: React.ReactNode;
}) {
  const alCadrului = useMagazinCurent();
  const inAltMagazin = alCadrului !== null && alCadrului !== magazin;

  useEffect(() => {
    /* `replace`: butonul „inapoi” nu se intoarce in asteptarea asta. */
    if (inAltMagazin) window.location.replace(new URL(adresaTrecerii(magazin, cale), window.location.origin));
  }, [inAltMagazin, magazin, cale]);

  if (!inAltMagazin) return <>{children}</>;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center gap-4 px-4 py-24 text-center" role="status">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">Pagina e din alt magazin al tău. Îl deschidem…</p>
    </div>
  );
}
