import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { abonamentulOpresteVitrina } from "@/lib/abonament/forma";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { esteDomeniulPropriu } from "@/lib/platform-hosts";
import { incarcaAntetMagazin, setarileDin } from "@/lib/storefront/antet-magazin";
import { optinMonsterPeGazda, type SetariOMBrute, type VitrinaOM } from "./config";

/**
 * Magazinul e oprit de abonament? (fara abonament, sau testarea gratuita trecuta)
 *
 * Aceeasi regula cu care paginile vitrinei arata ecranul „Magazinul este momentan indisponibil”
 * (`abonamentulOpresteVitrina`; vezi `[slug]/page.tsx`, cosul, finalizarea comenzii). `cache` din React:
 * o singura citire pe randare, oricate locuri ar intreba (scriptul din layout, blocurile, pagina de multumire).
 *
 * ⚠ O citire cazuta NU opreste nimic (`necitit`), ca la vitrina insasi.
 *
 * ⚠ GASIT LA PROBA DIN BROWSER (13.12.2026): prima forma a integrarii se uita doar la `suspended_until`, iar
 * scriptul se incarca si peste ecranul de indisponibilitate al unui magazin cu testarea gratuita trecuta.
 */
export const magazinOpritDeAbonament = cache(async (businessId: string): Promise<boolean> =>
  abonamentulOpresteVitrina(await abonamentulMagazinului(createAdminClient(), businessId)));

/**
 * OptinMonster pe CEREREA curenta, pentru magazinul cu acest slug, sau `null`. Raspunsul intreg, pentru
 * PAGINI (blocurile „Campanie OptinMonster”, pagina de multumire).
 *
 * Doua trepte:
 *   1. `optinMonsterPeGazda` (pura): pornit si legat, pe domeniul propriu al magazinului, nesuspendat;
 *   2. abonamentul magazinului: un magazin fara abonament arata ecranul de indisponibilitate, iar o fereastra
 *      de abonare deasupra lui ar promite un magazin care nu vinde.
 *
 * ⚠ Treapta 2 costa o citire, deci se face NUMAI cand treapta 1 a zis da: magazinele fara OptinMonster si
 * orice cerere de pe gazda platformei nu platesc nimic. Antetul magazinului e tinut minte pe randare
 * (`cache`), deci pentru el nu se face niciun drum nou la baza.
 *
 * ⚠ Layoutul vitrinei NU cheama functia asta: acolo treapta 1 se judeca pe loc (bannerul are nevoie de ea),
 * iar treapta 2 o face `DoarLaMagazinPornit` in jurul scriptului, in paralel cu pagina. Asteptata in layout,
 * citirea ar fi intarziat fiecare pagina a magazinului cu un drum la baza.
 */
export async function optinMonsterPeCerere(slug: string): Promise<VitrinaOM | null> {
  const antet = await incarcaAntetMagazin(slug);
  if (!antet) return null;
  const om = optinMonsterPeGazda({
    setari: setarileDin<SetariOMBrute>(antet),
    peDomeniuPropriu: esteDomeniulPropriu((await headers()).get("host"), (antet.custom_domain as string | null) ?? null),
    suspendatPana: (antet.suspended_until as string | null) ?? null,
  });
  if (!om) return null;
  return (await magazinOpritDeAbonament(antet.id as string)) ? null : om;
}
