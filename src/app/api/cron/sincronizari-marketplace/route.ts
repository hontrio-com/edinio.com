import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { logError } from "@/lib/error-logger";
import { randDeJurnal, ruleazaImpreuna } from "@/lib/cron/impreuna";
import { GET as treceEmag } from "../emag-sync/route";
import { GET as treceGoogleMerchant } from "../gmc-sync/route";
import { GET as treceTrendyol } from "../trendyol-sync/route";
import { GET as treceOkazii } from "../okazii-sync/route";
import { GET as treceAltex } from "../altex-sync/route";
import { GET as treceBaseLinker } from "../baselinker-sync/route";

/**
 * Trecerea din minut in minut a celor trei sincronizari de marketplace, pornite DEODATA.
 *
 * De ce sunt pornite impreuna si ce se pierde prin asta: `src/lib/cron/impreuna.ts`. Pe scurt: fiecare lucreaza in
 * jur de 20 de secunde pe minut, iar memoria se plateste cat timp functia are ceva in lucru. Ca trei rute separate
 * se platea suma lor; de aici se plateste cea mai lunga.
 *
 * ⚠ CELE TREI RUTE RAMAN, dar NU mai sunt programate fiecare in `vercel.json`. O trecere programata si acolo, si
 * aici, ar rula de DOUA ori pe minut (proba din `legatura.test.ts` cade daca se intampla). Pentru intoarcerea la
 * cum era: se scoate randul acestei rute din `vercel.json` si se pun la loc cele trei, fiecare cu `* * * * *`.
 *
 * ⚠ Fiecare trecere primeste ACEEASI cerere, deci acelasi antet de autorizare, si isi face singura verificarea ei
 * mai departe. Verificarea de aici e inaintea lor, ca o cerere straina sa nu porneasca nimic.
 */

/* Cea mai mare dintre limitele membrilor: sincronizarile Google Merchant si Trendyol nu aveau limita proprie, deci
   mergeau pe cea implicita, de 300 de secunde. A eMAG era de 60; aici nu se mai aplica (vezi `impreuna.ts`). */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { toateBine, rezultate } = await ruleazaImpreuna([
    { nume: "emag-sync", ruleaza: () => treceEmag(req) },
    { nume: "gmc-sync", ruleaza: () => treceGoogleMerchant(req) },
    { nume: "trendyol-sync", ruleaza: () => treceTrendyol(req) },
    /* Okazii.ro si Altex (04.12.2026): fiecare iese pe loc cand nu are niciun magazin conectat. */
    { nume: "okazii-sync", ruleaza: () => treceOkazii(req) },
    { nume: "altex-sync", ruleaza: () => treceAltex(req) },
    /* BaseLinker (04.12.2026): la fel, iese pe loc fara magazine conectate. */
    { nume: "baselinker-sync", ruleaza: () => treceBaseLinker(req) },
  ]);

  console.log(`[sincronizari-marketplace] ${randDeJurnal(rezultate)}`);

  /* O trecere care ARUNCA (in loc sa raspunda cu eroarea ei) nu a apucat sa scrie nimic in jurnalul ei. */
  for (const r of rezultate) {
    if (r.stare !== "aruncat") continue;
    await logError({
      action: "cron/sincronizari-marketplace",
      message: `trecerea ${r.nume} a aruncat: ${r.eroare ?? "fara mesaj"}`,
      details: { trecere: r.nume, ms: r.ms },
      severity: "critical",
    });
  }

  return NextResponse.json({ ok: toateBine, rezultate }, { status: toateBine ? 200 : 500 });
}
