"use client";

import { createContext, useContext } from "react";

/*
 * MAGAZINUL IN CARE E RANDAT PANOUL, la indemana componentelor de client
 * (etapa E5 din docs/magazine-si-roluri/PLAN.md).
 *
 * ⚠ DE CE EXISTA. Actiunile de server nu-si mai afla singure magazinul din cookie: il primesc de la pagina si il
 * verifica. Cele mai multe componente il au ca proprietate, de la pagina lor. Selectorul de imagini si incarcarile de
 * fisiere sunt insa randate in 14 locuri, la adancime, si ar fi cerut o proprietate trecuta prin zeci de componente.
 * Ele il iau de aici.
 *
 * ⚠ E MAGAZINUL CADRULUI, nu al paginii: cadrul nu se reface la navigare. Daca omul schimba magazinul in ALTA fila,
 * valoarea de aici ramane cea veche pana la reincarcare; fila afla de schimbare (`VegheMagazin`) si cere o alegere.
 * De aceea aici stau numai lucrurile care nu strica nimic daca ajung in celalalt magazin al aceluiasi om (biblioteca
 * media). Faptele care scriu date ale magazinului (categorii, importuri, feeduri) primesc magazinul de la PAGINA lor.
 */

const Context = createContext<string | null>(null);

export function MagazinCurentProvider({ magazin, children }: { magazin: string | null; children: React.ReactNode }) {
  return <Context.Provider value={magazin}>{children}</Context.Provider>;
}

/** Identificatorul magazinului in care e randat panoul, sau `null` in afara lui (ori cand contul n-are magazin). */
export function useMagazinCurent(): string | null {
  return useContext(Context);
}
