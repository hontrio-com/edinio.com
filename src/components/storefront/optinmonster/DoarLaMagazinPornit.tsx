import "server-only";

import type { ReactNode } from "react";
import { magazinOpritDeAbonament } from "@/lib/optinmonster/vitrina";

/**
 * Deseneaza continutul numai la un magazin pe care abonamentul NU il opreste.
 *
 * Sta in jurul scriptului OptinMonster din layoutul vitrinei. Un magazin fara abonament (sau cu testarea
 * gratuita trecuta) arata pe toate paginile ecranul „Magazinul este momentan indisponibil”; o fereastra de
 * abonare deasupra lui ar promite un magazin care nu vinde.
 *
 * ⚠ DE CE E O COMPONENTA SI NU UN `await` IN LAYOUT. Raspunsul cere o citire din baza. Asteptata in corpul
 * layoutului, ar fi stat in fata FIECAREI pagini a magazinului (pagina incepe sa se deseneze abia dupa ce
 * layoutul isi termina asteptarile). Aici citirea porneste odata cu pagina si merge in paralel cu ea; pagina
 * face oricum aceeasi citire si inca altele, deci raspunsul nu intarzie nimic.
 *
 * ⚠ Componenta de SERVER, asincrona. Poate sta sub componente de client (`DoarInMagazinReal`), fiindca
 * ajunge la ele gata desenata, ca `children`.
 */
export async function DoarLaMagazinPornit({ magazin, children }: { magazin: string; children: ReactNode }) {
  if (await magazinOpritDeAbonament(magazin)) return null;
  return <>{children}</>;
}
