import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { citesteConfigViva, vivaGata, type VivaConfig } from "@/lib/viva/config";
import { adresaNotificarilorViva } from "@/lib/viva/server";
import VivaConfigClient, { type StareVivaPanou } from "@/components/dashboard/VivaConfigClient";

/**
 * Pagina Viva din Integrari. Secretele nu coboara in pagina: formularul primeste configurarea MASCATA
 * (`mascheazaConfig`), iar ce e salvat se vede doar ca „salvat”. Fisa: `docs/plati/VIVA.md`.
 */

async function citesteStareaViva(businessId: string) {
  const admin = createAdminClient();
  const deLa = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: rand }, { data: plati }] = await Promise.all([
    admin.from("store_settings").select("viva_config").eq("business_id", businessId).maybeSingle(),
    admin.from("viva_plati")
      .select("stare, created_at, ultima_notificare_la")
      .eq("business_id", businessId)
      .gte("created_at", deLa)
      .order("created_at", { ascending: false })
      .limit(2000),
  ]);
  return { rand, plati };
}

export default async function VivaPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const mascat = mascheazaConfig("viva_config", settings?.viva_config ?? null);
  const initial: (VivaConfig & { _completate?: Record<string, boolean> }) | null = mascat
    ? { ...citesteConfigViva(mascat), _completate: mascat._completate }
    : null;

  const { rand, plati } = await citesteStareaViva(business.id);
  const lista = plati ?? [];
  const ultimaNotificare = lista.map((p) => p.ultima_notificare_la).filter((x): x is string => !!x).sort().pop() ?? null;
  const salvata = citesteConfigViva(rand?.viva_config ?? null);
  const stare: StareVivaPanou = {
    gata: vivaGata(rand?.viva_config ?? null),
    sursa: salvata.cod_sursa || null,
    adresaNotificari: adresaNotificarilorViva(business.id),
    ultimaNotificare,
    ultimaPlata: lista[0]?.created_at ?? null,
    pornite30: lista.length,
    platite30: lista.filter((p) => p.stare === "platita").length,
    anulate30: lista.filter((p) => p.stare === "anulata").length,
    deschise30: lista.filter((p) => p.stare === "trimisa" || p.stare === "in_curs" || p.stare === "creata").length,
  };

  /* Montare noua cand se schimba ce e salvat: formularul isi reia starea de baza. */
  const versiune = createHash("sha1").update(JSON.stringify(initial)).digest("hex").slice(0, 12);
  return <VivaConfigClient key={versiune} businessId={business.id} initialConfig={initial} stare={stare} />;
}
