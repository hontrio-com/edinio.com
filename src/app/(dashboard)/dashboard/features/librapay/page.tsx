import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { citesteConfigLibrapay, identificatoriNeobisnuiti, librapayGata, type LibrapayConfig } from "@/lib/librapay/config";
import { adresaIntoarceriiMagazinului, adresaNotificariiLibrapay } from "@/lib/librapay/server";
import LibrapayConfigClient, { type StareLibrapayPanou } from "@/components/dashboard/LibrapayConfigClient";

/**
 * Pagina LibraPay din Integrari. Cheia nu coboara in pagina: formularul primeste configurarea MASCATA
 * (`mascheazaConfig`), iar ce e salvat se vede doar ca „salvat”. Fisa: `docs/plati/LIBRAPAY.md`.
 */

async function citesteStareaLibrapay(businessId: string) {
  const admin = createAdminClient();
  const deLa = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: rand }, { data: plati }, { data: cuNotificare }, { data: biz }] = await Promise.all([
    admin.from("store_settings").select("librapay_config").eq("business_id", businessId).maybeSingle(),
    admin.from("librapay_plati")
      .select("stare, created_at")
      .eq("business_id", businessId)
      .gte("created_at", deLa)
      .order("created_at", { ascending: false })
      .limit(2000),
    /* Ultima notificare primita VREODATA (nu doar in 30 de zile): e dovada ca adresa e trecuta la LibraPay. */
    admin.from("librapay_plati")
      .select("ultima_notificare_la")
      .eq("business_id", businessId)
      .not("ultima_notificare_la", "is", null)
      .order("ultima_notificare_la", { ascending: false })
      .limit(1),
    admin.from("businesses").select("custom_domain, custom_domain_healthy").eq("id", businessId).maybeSingle(),
  ]);
  return { rand, plati, ultimaNotificare: cuNotificare?.[0]?.ultima_notificare_la ?? null, biz };
}

export default async function LibrapayPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const mascat = mascheazaConfig("librapay_config", settings?.librapay_config ?? null);
  const initial: (LibrapayConfig & { _completate?: Record<string, boolean> }) | null = mascat
    ? { ...citesteConfigLibrapay(mascat), _completate: mascat._completate }
    : null;

  const { rand, plati, ultimaNotificare, biz } = await citesteStareaLibrapay(business.id);
  const lista = plati ?? [];
  const salvata = citesteConfigLibrapay(rand?.librapay_config ?? null);
  const stare: StareLibrapayPanou = {
    gata: librapayGata(rand?.librapay_config ?? null),
    adresaNotificari: adresaNotificariiLibrapay(),
    adresaIntoarcere: adresaIntoarceriiMagazinului(biz ?? null),
    identificatoriNeobisnuiti: identificatoriNeobisnuiti(salvata),
    ultimaNotificare,
    ultimaPlata: lista[0]?.created_at ?? null,
    pornite30: lista.length,
    aprobate30: lista.filter((p) => p.stare === "autorizata").length,
    refuzate30: lista.filter((p) => p.stare === "respinsa").length,
    neterminate30: lista.filter((p) => p.stare === "creata" || p.stare === "expirata").length,
  };

  /* Montare noua cand se schimba ce e salvat: formularul isi reia starea de baza. */
  const versiune = createHash("sha1").update(JSON.stringify(initial)).digest("hex").slice(0, 12);
  return <LibrapayConfigClient key={versiune} businessId={business.id} initialConfig={initial} stare={stare} />;
}
