import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";

/**
 * Ce i se spune comerciantului despre BaseLinker: clopotelul din panou (`notifications`) INTAI, apoi jurnalul.
 *
 * ⚠ O SEMNALARE CARE NU AJUNGE LA OM NU E O SEMNALARE (aceeasi regula ca la easySales): o comanda care n-a putut
 * pleca, un token refuzat sau un stoc oprit, scrise numai in `error_logs`, nu le vede nimeni.
 *
 * ⚠ Si a doua jumatate: apelantii anunta la SCHIMBAREA unei stari (scrierea cu compare-and-set a prins, sau mesajul
 * de eroare din configurare e altul decat cel de dinainte), nu la fiecare trecere a cronului.
 *
 * Nu arunca: o notificare picata nu opreste lucrul.
 */

type Admin = SupabaseClient<Database>;

export interface AnuntBaseLinker {
  titlu: string;
  mesaj: string;
  severitate?: "info" | "warning" | "error" | "critical";
  detalii?: Record<string, unknown>;
}

export async function anuntaBaseLinker(admin: Admin, businessId: string, a: AnuntBaseLinker): Promise<void> {
  try {
    const { data } = await admin.from("businesses").select("user_id").eq("id", businessId).maybeSingle();
    const userId = (data as { user_id?: string | null } | null)?.user_id ?? null;
    if (userId) {
      const { error } = await admin.from("notifications").insert({
        user_id: userId, business_id: businessId, type: "baselinker", title: a.titlu.slice(0, 200), message: a.mesaj.slice(0, 1000),
      });
      if (error) console.error("[baselinker] notificarea nu s-a scris:", error.message);
    }
  } catch (e) {
    console.error("[baselinker] notificarea a cazut:", (e as Error).message);
  }
  await logError({
    action: "baselinker", message: `${a.titlu}: ${a.mesaj}`.slice(0, 1000),
    details: a.detalii, businessId, severity: a.severitate ?? "warning",
  });
}
