"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { magazinulCuCalitate, magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { ORICE_MEMBRU } from "@/lib/acces/cerinte";
import { revalidatePath } from "next/cache";

/*
 * „Am citit notificarile.” Randurile de notificare sunt ale PROPRIETARULUI magazinului (`user_id`), cu un singur semn
 * „citita” pe rand: el si le marcheaza pe ale lui, ca pana acum.
 *
 * Un MEMBRU al echipei vede aceleasi randuri, dar nu le poate marca (ar stinge clopotelul proprietarului). Semnul lui
 * e pe (om, magazin), in `stare_membru`: tot ce e mai vechi decat clipa asta e citit pentru el. De aceea pagina
 * trimite si magazinul: fara el, pentru un membru nu se scrie nimic.
 */
export async function markNotificationsRead(ids: string[], businessId?: string | null): Promise<{ success: true } | { error: string }> {
  if (ids.length === 0) return { success: true };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  if (businessId) {
    const { raspuns, calitate } = await magazinulCuCalitate(supabase, user.id, businessId, ORICE_MEMBRU);
    if (raspuns.error || calitate === "eroare") return { error: "Eroare la actualizare." };
    if (calitate !== null && calitate.fel === "membru") {
      /* Cu clientul de serviciu: in `stare_membru` nu se scrie din browser (nu exista nicio regula de scriere). */
      const { error } = await createAdminClient()
        .from("stare_membru")
        .upsert({ user_id: user.id, business_id: businessId, notificari_vazute_la: new Date().toISOString() }, { onConflict: "user_id,business_id" });
      if (error) return { error: "Eroare la actualizare." };
      revalidatePath("/dashboard");
      return { success: true };
    }
  }

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .in("id", ids)
    .eq("user_id", user.id);

  if (error) return { error: "Eroare la actualizare." };
  revalidatePath("/dashboard");
  return { success: true };
}

// Order notifications (pending orders shown in the bell) have no per-row DB record,
// so "mark as read" is a server-side watermark. An order is unread when its created_at
// is newer than the watermark. Persists across devices, unlike the old localStorage-only flag.
//
// Din etapa E4 a lucrarii „magazine si roluri” semnul e pe (om, MAGAZIN), in `stare_membru`: pana atunci era unul
// pe cont (`users_profile.orders_seen_at`), deci deschiderea clopotelului intr-un magazin stingea comenzile noi si
// in celalalt. Magazinul vine de la pagina si trece prin poarta: un magazin strain nu primeste nimic.
export async function markOrderNotificationsSeen(businessId: string): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const { data: magazin } = await magazinulMeuSauNimic(supabase, user.id, businessId, ORICE_MEMBRU);
  if (!magazin) return;

  /* Cu clientul de serviciu: in `stare_membru` nu se scrie din browser (nu exista nicio regula de scriere). */
  await createAdminClient()
    .from("stare_membru")
    .upsert({ user_id: user.id, business_id: magazin.id, comenzi_vazute_la: new Date().toISOString() }, { onConflict: "user_id,business_id" });

  revalidatePath("/dashboard");
}
