"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { CONSENT_EVENT, areAcordPentru, readConsent } from "@/lib/cookie-consent";
import { opresteOptinMonster, paginaSchimbata, pornesteOptinMonster } from "@/lib/optinmonster/runtime";
import type { PrefixePagini } from "@/lib/optinmonster/date-pagina";

/**
 * OptinMonster in magazin: incarca scriptul lor si il tine la zi cu pagina. Nu deseneaza nimic.
 *
 * ⚠ UNDE SE MONTEAZA (layoutul vitrinei): numai pe domeniul propriu al magazinului, numai in magazinul real
 * (nu in previzualizarea din editor), in afara zonei de cont si dupa acordul pentru marketing. Vezi
 * `OptinMonsterLaCerere` pentru de ce codul asta sta in bucata lui.
 *
 * ⚠ ACORDUL RETRAS. `ConsentGate` deschide o singura data si nu mai inchide; scriptul lor, odata incarcat,
 * nu se mai poate scoate din pagina. De aceea componenta asculta ea schimbarea acordului si opreste
 * campaniile pe loc (`opresteOptinMonster`); de la urmatoarea incarcare scriptul nu mai vine deloc.
 *
 * ⚠ `usePathname` se foloseste NUMAI in efect (pagina s-a schimbat fara reincarcare), niciodata in ce se
 * deseneaza: pe o pagina prerandata calea din browser poate fi alta decat cea de pe server.
 */
export function OptinMonster({ cont, utilizator, slug, prefixe, cereAcord }: {
  cont: string;
  utilizator: string;
  slug: string;
  prefixe: PrefixePagini;
  /** Magazinul are bannerul de cookie-uri pornit: acordul pentru marketing se urmareste si dupa montare. */
  cereAcord: boolean;
}) {
  const cale = usePathname();
  /** Calea pentru care campaniile au pornit deja. `undefined` = componenta abia s-a montat. */
  const caleaPornita = useRef<string | null | undefined>(undefined);
  const { produs, magazin, brand } = prefixe;

  useEffect(() => {
    const optiuni = { cont, utilizator, slug, prefixe: { produs, magazin, brand } };
    const areAcord = () => !cereAcord || areAcordPentru(readConsent(slug), ["marketing"]);
    const aliniaza = () => {
      if (areAcord()) pornesteOptinMonster(optiuni);
      else opresteOptinMonster();
    };
    aliniaza();
    if (cereAcord) window.addEventListener(CONSENT_EVENT, aliniaza);
    return () => {
      if (cereAcord) window.removeEventListener(CONSENT_EVENT, aliniaza);
      opresteOptinMonster();
    };
  }, [cont, utilizator, slug, produs, magazin, brand, cereAcord]);

  useEffect(() => {
    /*
     * Prima cale e chiar incarcarea paginii: scriptul lor porneste singur pentru ea.
     *
     * ⚠ Se tine minte CALEA, nu „a fost prima rulare”. In dezvoltare React ruleaza efectele de doua ori la
     * montare, iar un simplu „prima data sar” facea din a doua rulare o schimbare de pagina: campaniile
     * erau repornite imediat dupa incarcare. Gasit la proba din browser (13.12.2026). Asa, un efect rulat
     * din nou pe ACEEASI cale nu reporneste nimic, oricare ar fi motivul.
     */
    if (caleaPornita.current === undefined || caleaPornita.current === cale) {
      caleaPornita.current = cale;
      return;
    }
    caleaPornita.current = cale;
    paginaSchimbata();
  }, [cale]);

  return null;
}
