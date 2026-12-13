"use client";

import { useEffect } from "react";
import { ATRIBUT_INLINE, SEMNAL_LOC } from "@/lib/optinmonster/semnale";

/**
 * Locul unei campanii „Inline” din OptinMonster: `<div id="om-<campanie>-holder"></div>`, intr-un invelis
 * care ii poarta identificatorul.
 *
 * ⚠ Locul e scris ca HTML brut, dinadins. Scriptul OptinMonster il umple, ii poate schimba id-ul (la un
 * test A/B) si il poate goli; React nu are voie sa-l „repare” la urmatoarea randare. Invelisul ramane al
 * lui React si e reperul dupa care locul se regaseste (`src/lib/optinmonster/runtime.ts`).
 *
 * ⚠ `campanie` ajunge aici deja verificata (20 de litere si cifre): intra intr-un sir de HTML.
 *
 * Componenta nu importa nimic din codul care porneste OptinMonster: trimite doar un semnal, ascultat numai
 * acolo unde scriptul lor e pornit (vezi `semnale.ts`).
 */
export function LocOptinMonster({ campanie }: { campanie: string }) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(SEMNAL_LOC, { detail: campanie }));
  }, [campanie]);

  return (
    <div
      {...{ [ATRIBUT_INLINE]: campanie }}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: `<div id="om-${campanie}-holder"></div>` }}
    />
  );
}
