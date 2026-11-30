import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { redirect } from "next/navigation";
import KlarnaConfigClient from "@/components/dashboard/KlarnaConfigClient";
import type { KlarnaConfig } from "@/lib/klarna";

export default async function KlarnaPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const klarnaConfig = (mascheazaConfig("klarna_config", settings?.klarna_config) as KlarnaConfig | null) ?? null;

  return <KlarnaConfigClient businessId={business.id} initialConfig={klarnaConfig} />;
}
