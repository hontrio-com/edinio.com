import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { expiraPlatileLibrapay, reiaHotararileLibrapay, semnaleazaNotificariLipsaLibrapay } from "@/lib/librapay/server";

/**
 * Reconcilierea LibraPay: trei treceri. Fisa: `docs/plati/LIBRAPAY.md`.
 *
 * ═══ ⚠⚠ CE NU POATE FACE CRONUL ASTA ═══
 *
 * LibraPay nu are un API la care sa intrebam starea unei plati (manualul are numai formularul si raspunsul semnat).
 * Deci cronul NU afla plati noi si NU afla bani intorsi: singurele vesti sunt intoarcerea clientului si notificarea
 * (IPN). De aceea trecerea 3 exista: fara notificari, plata unui client care inchide pagina nu ajunge nicaieri.
 *
 * ═══ 1. HOTARARILE NEINCHEIATE SE REIAU ═══
 *
 * O plata aprobata a carei comanda n-a putut fi marcata (baza cazuta, proces mort) se reia aici, prin aceeasi regula
 * ca la primire. Dincolo de fereastra de prospetime plata ramane nelegata si comerciantul e anuntat: fara un API de
 * intrebat, o veste veche nu mai marcheaza singura o comanda.
 *
 * ═══ 2. PLATILE UITATE SE INCHID ═══
 *
 * O plata pornita si ramasa fara nicio veste dincolo de fereastra devine „expirata” (doar o eticheta).
 *
 * ═══ 3. NOTIFICARILE CARE NU VIN ═══
 *
 * Adresa de notificare o pune comerciantul, la LibraPay. Cand platile unui magazin se confirma numai la intoarcerea
 * clientului, comerciantul afla (o data pe saptamana) ca adresa lipseste, cu adresa de pus.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUGET_MS = maxDuration * 1000 - 15_000;
const MAX_RELUARI = 100;

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const termen = Date.now() + BUGET_MS;

  const reluari = await reiaHotararileLibrapay(admin, { limita: MAX_RELUARI, termen });
  const expirari = await expiraPlatileLibrapay(admin);
  const lipsa = Date.now() < termen ? await semnaleazaNotificariLipsaLibrapay(admin) : ({ ok: true, semnalate: 0 } as const);

  /* O plasa de siguranta care tace e mai rea decat una care lipseste: o baza cazuta n-are voie sa arate ca „nimic de facut”. */
  const cazute = [
    !reluari.ok ? `reluarea hotararilor: ${reluari.mesaj}` : null,
    !expirari.ok ? `expirarea platilor: ${expirari.mesaj}` : null,
    !lipsa.ok ? `notificarile lipsa: ${lipsa.mesaj}` : null,
  ].filter((x): x is string => x !== null);
  if (cazute.length > 0) {
    await logError({ action: "librapay-reconciliere", message: `treceri picate: ${cazute.join("; ")}`, severity: "critical" });
  }
  if (reluari.ok && reluari.nereusite > 0) {
    await logError({ action: "librapay-reconciliere", message: `${reluari.nereusite} plati aprobate au ramas cu comanda nemarcata; se reiau la rularea urmatoare`, severity: "error" });
  }
  if (reluari.ok && reluari.sarite > 0) console.log(`[librapay-reconciliere] ${reluari.sarite} hotarari raman pentru rularea urmatoare`);

  return NextResponse.json(
    {
      ok: cazute.length === 0,
      reluate: reluari.ok ? reluari.reluate : null,
      nereusite: reluari.ok ? reluari.nereusite : null,
      sarite: reluari.ok ? reluari.sarite : null,
      expirate: expirari.ok ? expirari.expirate : null,
      semnalate: lipsa.ok ? lipsa.semnalate : null,
    },
    { status: cazute.length === 0 ? 200 : 503 },
  );
}
