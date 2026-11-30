"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deAdaugatPentru } from "@/lib/navigatie-panou";
import { useCalitate } from "@/components/dashboard/CalitateaMea";

/*
  Butonul „Adauga" din bara de sus: cele trei lucruri pe care un comerciant le
  face cel mai des, la un clic distanta din orice pagina.

  Pana acum, ca sa adaugi un produs trebuia sa mergi la Produse si sa cauti
  butonul de acolo; la un discount, si mai departe, fiindca formularul se
  deschidea doar dintr-un buton din pagina.

  ⚠ PE TELEFON NU SE VEDE AICI (25.11.2026): acelasi „Adauga" e butonul rotund din
  mijlocul barei de jos (`BottomNav`), la indemana degetului. Doua butoane cu plus pe
  acelasi ecran ar fi fost unul in plus, iar bara de sus castiga loc pentru cautare.
  Lista e una singura, `DE_ADAUGAT`, langa meniul comun.
*/

export function ButonAdauga() {
  /* Un om din echipa vede doar ce are voie sa adauge; fara nimic (agentul, operatorul), butonul nu se arata deloc. */
  const deAdaugat = deAdaugatPentru(useCalitate());
  if (deAdaugat.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Adaugă" className="hidden h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-semibold text-background transition-colors hover:bg-foreground/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:inline-flex">
        <Plus className="h-3.5 w-3.5" />
        <span>Adaugă</span>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={8} className="w-64 p-1.5">
        {deAdaugat.map(({ href, icon: Icon, titlu, detaliu }) => (
          <DropdownMenuItem
            key={href}
            className="gap-3 rounded-lg p-2.5"
            render={<Link href={href} />}
          >
            <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg bg-muted text-foreground">
              <Icon className="h-4 w-4" strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{titlu}</span>
              <span className="block text-xs text-muted-foreground">{detaliu}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
