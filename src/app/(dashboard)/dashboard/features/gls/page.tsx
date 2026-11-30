import { redirect } from "next/navigation";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { GlsConfigClient } from "@/components/dashboard/GlsConfigClient";
import type { GlsConfig } from "@/lib/gls/client";

export default async function GlsPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  /*
   * ⚠ `mascheazaConfig` inlocuieste parola cu un substituent inainte sa ajunga in
   * browser. Fara ea, parola MyGLS ar pleca in HTML-ul paginii la fiecare
   * incarcare a setarilor.
   */
  const config = (mascheazaConfig("gls_config", settings?.gls_config) as GlsConfig | null) ?? null;

  return <GlsConfigClient businessId={business.id} initialConfig={config} />;
}
