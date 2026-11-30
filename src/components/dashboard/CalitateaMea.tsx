"use client";

import { createContext, useContext } from "react";
import { areVoie, type Calitate, type Cerinta } from "@/lib/acces/cerinte";

/*
 * IN CE CALITATE LUCREAZA OMUL in magazinul in care e randat panoul (proprietar, sau membru cu rolul si permisiunile
 * lui), la indemana componentelor de client (etapa E8 din docs/magazine-si-roluri/PLAN.md, capitolul 6.3).
 *
 * Cu ea, interfata ASCUNDE ce omul nu poate face: butonul „Șterge” pentru cine nu are voie sa stearga, „Adaugă
 * produs” pentru cine doar vede produsele. E doar confort: adevarul e la poarta de pe server si in baza, care refuza
 * fapta oricum.
 *
 * ⚠ E CALITATEA DIN CADRU, citita cand s-a incarcat panoul. Daca rolul omului se schimba cat are fila deschisa,
 * butoanele raman cele vechi pana la reincarcare, iar apasarea unuia care nu mai e al lui e refuzata de server.
 * ⚠ In afara panoului (nicio calitate) nimic nu e ingaduit: o componenta folosita in alt loc nu arata butoane „pe
 * incredere”.
 */

const Context = createContext<Calitate | null>(null);

export function CalitateProvider({ calitate, children }: { calitate: Calitate | null; children: React.ReactNode }) {
  return <Context.Provider value={calitate}>{children}</Context.Provider>;
}

/** Calitatea omului in magazinul panoului, sau `null` in afara lui. */
export function useCalitate(): Calitate | null {
  return useContext(Context);
}

/** Are omul ce cere `cerinta`? Pentru ascunderea butoanelor si a legaturilor. */
export function useAreVoie(cerinta: Cerinta): boolean {
  return areVoie(useContext(Context), cerinta);
}

/** Arata copiii doar celui care are ce cere `cerinta`. Pentru componentele de server, care nu pot chema `useAreVoie`. */
export function DoarCu({ cerinta, children, altfel = null }: { cerinta: Cerinta; children: React.ReactNode; altfel?: React.ReactNode }) {
  return <>{areVoie(useContext(Context), cerinta) ? children : altfel}</>;
}
