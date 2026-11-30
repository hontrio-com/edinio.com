"use client";

import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

/*
 * ZONA BLOCATA: o bucata de ecran pe care omul o VEDE fara s-o poata schimba (etapa E8 din
 * docs/magazine-si-roluri/PLAN.md, capitolul 6.3). Un manager vede setarile de livrare si integrarile, un agent de
 * vanzari vede produsul: formularul se deseneaza intreg, cu valorile lui, dar nimic din el nu se poate apasa ori scrie.
 *
 * ⚠ DE CE NU AJUNGE `<fieldset disabled>`. Browserul blocheaza, intr-un `fieldset` stins, doar campurile lui
 * adevarate: `input`, `select`, `textarea`, `button`. Comutatorul din `./switch` e desenat de biblioteca ca un `span`
 * (masurat in @base-ui/react 1.5.0: `SwitchRoot` cheama `useRenderElement('span')`), iar editorul de text bogat e un
 * `div` cu `contenteditable`. Amandoua ramaneau vii intr-o sectiune „doar de citit”: comutatorul se muta sub deget.
 * De aceea zona are si un context, pe care piesele care nu sunt campuri adevarate il intreaba (`useZonaBlocata`).
 *
 * ⚠ CE NU SE PUNE INTR-O ZONA: o bara de file, un filtru, o cautare, o paginare. Sunt tot butoane si campuri, deci
 * s-ar stinge odata cu restul, iar omul n-ar mai putea ajunge la ce are voie sa VADA. Zona se pune in jurul unui
 * formular sau al unui panou de fapte, nu in jurul unei liste.
 *
 * Fara blocare, copiii se deseneaza neatinsi, fara niciun invelis: pentru proprietar si pentru cine are voie,
 * pagina e, element cu element, cea de dinainte.
 */

const Context = createContext(false);

/** Sta componenta intr-o zona blocata? Pentru piesele pe care `fieldset disabled` nu le stinge singur. */
export function useZonaBlocata(): boolean {
  return useContext(Context);
}

export function ZonaBlocata({ blocata, children, className }: {
  blocata: boolean;
  children: React.ReactNode;
  /** Clasele invelisului, cand parintele isi asaza copiii directi (un `space-y-*`, un `grid`). */
  className?: string;
}) {
  if (!blocata) return <>{children}</>;
  return (
    <Context.Provider value={true}>
      <fieldset disabled data-zona-blocata="" className={cn("m-0 min-w-0 border-0 p-0", className)}>
        {children}
      </fieldset>
    </Context.Provider>
  );
}
