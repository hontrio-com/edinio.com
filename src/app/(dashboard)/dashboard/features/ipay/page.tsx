import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { redirect } from "next/navigation";
import IPayConfigClient from "@/components/dashboard/IPayConfigClient";
import type { IPayConfig } from "@/lib/ipay";

export default async function IPayPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const ipayConfig = (mascheazaConfig("ipay_config", settings?.ipay_config) as IPayConfig | null) ?? null;

  return <IPayConfigClient businessId={business.id} initialConfig={ipayConfig} />;
}
