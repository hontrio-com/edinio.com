import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { citesteConfigIngwebpay, ingwebpayGata, type IngwebpayConfig } from "@/lib/ingwebpay/config";
import { STARI_DESCHISE_INGWEBPAY, ZILE_PLATA_DESCHISA_INGWEBPAY } from "@/lib/ingwebpay/stari";
import IngwebpayConfigClient, { type StareIngwebpayPanou } from "@/components/dashboard/IngwebpayConfigClient";

/**
 * Pagina ING WebPay din Integrari. Parola nu coboara in pagina: formularul primeste configurarea MASCATA
 * (`mascheazaConfig`), iar ce e salvat se vede doar ca „salvat”. Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ⚠ DESCHIDEREA PAGINII NU TRIMITE NIMIC LA ING. Datele de acces pleaca la banca numai la cererea omului (salvarea cu
 * o parola scrisa atunci, ori „Verifică legătura”): dupa trei parole gresite la rand banca blocheaza utilizatorul.
 */

const ZI = 86_400_000;

async function citesteStareaIngwebpay(businessId: string) {
  const admin = createAdminClient();
  const acum = Date.now();
  const [{ data: rand }, { data: plati }, { data: inDrum }] = await Promise.all([
    admin.from("store_settings").select("ingwebpay_config").eq("business_id", businessId).maybeSingle(),
    admin.from("ingwebpay_plati")
      .select("stare, created_at")
      .eq("business_id", businessId)
      .gte("created_at", new Date(acum - 30 * ZI).toISOString())
      .order("created_at", { ascending: false })
      .limit(2000),
    /* Platile despre care banca mai are ceva de spus: aceeasi fereastra in care le intreaba cronul. */
    admin.from("ingwebpay_plati")
      .select("stare")
      .eq("business_id", businessId)
      .in("stare", [...STARI_DESCHISE_INGWEBPAY])
      .gte("created_at", new Date(acum - ZILE_PLATA_DESCHISA_INGWEBPAY * ZI).toISOString())
      .limit(2000),
  ]);
  return { rand, plati: plati ?? [], inDrum: inDrum ?? [] };
}

export default async function IngwebpayPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const mascat = mascheazaConfig("ingwebpay_config", settings?.ingwebpay_config ?? null);
  const initial: (IngwebpayConfig & { _completate?: Record<string, boolean> }) | null = mascat
    ? { ...citesteConfigIngwebpay(mascat), _completate: mascat._completate }
    : null;

  const { rand, plati, inDrum } = await citesteStareaIngwebpay(business.id);
  const salvata = citesteConfigIngwebpay(rand?.ingwebpay_config ?? null);
  const stare: StareIngwebpayPanou = {
    gata: ingwebpayGata(rand?.ingwebpay_config ?? null),
    legaturaVerificata: salvata.legatura_verificata,
    accesRefuzatLa: salvata.acces_refuzat_la || null,
    accesRefuzatMesaj: salvata.acces_refuzat_mesaj || null,
    ultimaPlata: plati[0]?.created_at ?? null,
    pornite30: plati.length,
    platite30: plati.filter((p) => p.stare === "platita").length,
    faraBani30: plati.filter((p) => p.stare === "respinsa" || p.stare === "expirata" || p.stare === "eroare").length,
    inDrum: inDrum.length,
    deIncasat: inDrum.filter((p) => p.stare === "preautorizata").length,
  };

  /* Montare noua cand se schimba ce e salvat (si starea datelor de acces): formularul isi reia starea de baza. */
  const versiune = createHash("sha1")
    .update(JSON.stringify([initial, stare.accesRefuzatLa, stare.legaturaVerificata]))
    .digest("hex").slice(0, 12);
  return <IngwebpayConfigClient key={versiune} businessId={business.id} initialConfig={initial} stare={stare} />;
}
