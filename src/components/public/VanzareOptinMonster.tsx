"use client";

import { useEffect } from "react";
import { CONSENT_EVENT, areAcordPentru, readConsent } from "@/lib/cookie-consent";

/** Comenzile deja trimise din documentul asta, pentru browserele in care stocarea e blocata. */
const trimise = new Set<string>();

/**
 * Atribuirea veniturilor in OptinMonster („Revenue Attribution”), pe pagina de multumire.
 *
 * Calea documentata pentru platformele fara aplicatie proprie: se pune in coada `_omq` un eveniment `sale`
 * cu valoarea, moneda si numarul comenzii. Scriptul lor citeste coada la pornire si trimite vanzarea NUMAI
 * daca vizitatorul a interactionat inainte cu o campanie (citit in scriptul lor: fara campanii in cookie-ul
 * de atribuire, nu pleaca nimic).
 *
 * ⚠ NICIO DATA PERSONALA: numai valoarea si numarul comenzii, scrise oricum pe pagina.
 * ⚠ O singura data pe comanda, ca la `ComandaTheMarketer`: o reincarcare nu trimite a doua vanzare.
 * ⚠ Numai cu acordul pentru marketing. Coada e doar o lista in pagina, dar comanda se socoteste „trimisa”
 *   abia cand acordul exista: altfel, un acord dat mai tarziu n-ar mai avea ce trimite.
 * ⚠ Se randeaza NUMAI pentru o vanzare confirmata, pe domeniul propriu al magazinului (hotarat de pagina).
 */
export function VanzareOptinMonster({ slug, orderId, numar, total, cereAcord }: {
  slug: string;
  orderId: string;
  /** Numarul comenzii, cel pe care il vede si comerciantul in lista lui. */
  numar: string;
  total: number;
  /** Magazinul are bannerul de cookie-uri pornit. */
  cereAcord: boolean;
}) {
  useEffect(() => {
    if (!orderId || !numar || !Number.isFinite(total) || total < 0) return;
    const cheie = `edinio_om_trimisa_${orderId}`;
    const trimite = () => {
      if (cereAcord && !areAcordPentru(readConsent(slug), ["marketing"])) return;
      if (trimise.has(orderId)) return;
      try {
        if (localStorage.getItem(cheie)) return;
      } catch { /* stocare blocata: ramane evidenta din document */ }
      trimise.add(orderId);
      try { localStorage.setItem(cheie, String(Date.now())); } catch { /* idem */ }
      const w = window as Window & { _omq?: unknown[] };
      w._omq = w._omq || [];
      w._omq.push(["sale", { value: total.toFixed(2), currency: "RON", transaction_id: numar, test: false }]);
    };
    trimite();
    if (!cereAcord) return;
    window.addEventListener(CONSENT_EVENT, trimite);
    return () => window.removeEventListener(CONSENT_EVENT, trimite);
  }, [slug, orderId, numar, total, cereAcord]);
  return null;
}
