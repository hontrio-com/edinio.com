"use client";

import { createContext, useContext } from "react";
import { areVoie, type Calitate, type Cerinta } from "@/lib/acces/cerinte";
import { Callout } from "@/components/ui/callout";
import { ZonaBlocata } from "@/components/ui/zona-blocata";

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

/**
 * Un formular sau un panou de fapte pe care omul il VEDE, dar il poate schimba numai cu `cerinta`: fara ea, copiii
 * se deseneaza intr-o zona blocata (`ui/zona-blocata`), sub o nota care spune de ce nu se poate apasa nimic.
 *
 * Pentru liste (cautare, filtre, pagini) NU se foloseste: acolo se ascund butoanele de fapte, cu `useAreVoie`.
 * `nota` goala (`null`) cand locul isi spune singur povestea ori cand nota ar aparea de mai multe ori pe ecran.
 */
export function DoarCitireFara({ cerinta, nota, children, className }: {
  cerinta: Cerinta;
  /** Ce nu poate schimba omul, pe intelesul lui. Implicit: textul general. */
  nota?: React.ReactNode | null;
  children: React.ReactNode;
  /** Clasele zonei blocate, cand parintele isi asaza copiii directi. */
  className?: string;
}) {
  const poate = areVoie(useContext(Context), cerinta);
  return (
    <>
      {!poate && nota !== null && (
        <Callout variant="info" title="Poți doar să vezi" className="mb-4">
          {nota ?? "Rolul tău în echipă nu îți dă voie să schimbi ce e aici. Vorbește cu proprietarul magazinului sau cu un administrator."}
        </Callout>
      )}
      <ZonaBlocata blocata={!poate} className={className}>{children}</ZonaBlocata>
    </>
  );
}
