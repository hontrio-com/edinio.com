import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { citesteConfigGpwebpay, gpwebpayGata, type GpwebpayConfig } from "@/lib/gpwebpay/config";
import { STARI_DESCHISE_GP, ZILE_PLATA_DESCHISA_GP } from "@/lib/gpwebpay/stari";
import GpwebpayConfigClient, { type StareGpPanou } from "@/components/dashboard/GpwebpayConfigClient";

/**
 * Pagina BCR GP webpay din Integrari. Secretele (cheia privata si parola ei) nu coboara in pagina: formularul primeste
 * configurarea MASCATA (`mascheazaConfig`), iar ce e salvat se vede doar ca „salvat”. Fisa: `docs/plati/GPWEBPAY.md`.
 *
 * ⚠ DESCHIDEREA PAGINII NU TRIMITE NIMIC LA BANCA. Cheile pleaca numai la cererea omului (salvarea cu date de semnare
 * schimbate, ori „Verifică legătura”).
 *
 * ⚠ STAREA SE CITESTE FARA SECRETE: din configurare se cer numai campurile ei nesecrete (cele de mai jos), deci cheia
 * privata nu se decripteaza ca sa se deseneze pagina. „Gata” se socoteste din configurarea mascata, cu aceeasi regula
 * ca la checkout (`gpwebpayGata` primeste si secretele nedecriptate, `enc.v1.…`, ori semnul „salvat”).
 */

const ZI = 86_400_000;

async function citesteStareaGp(businessId: string) {
  const admin = createAdminClient();
  const acum = Date.now();
  const [{ data: rand }, { data: plati }, { data: inDrum }] = await Promise.all([
    admin.from("store_settings")
      .select("serviciu_web:gpwebpay_config->>serviciu_web, legatura_verificata:gpwebpay_config->>legatura_verificata, chei_refuzate_la:gpwebpay_config->>chei_refuzate_la, chei_refuzate_mesaj:gpwebpay_config->>chei_refuzate_mesaj")
      .eq("business_id", businessId).maybeSingle(),
    admin.from("gpwebpay_plati")
      .select("stare, created_at")
      .eq("business_id", businessId)
      .gte("created_at", new Date(acum - 30 * ZI).toISOString())
      .order("created_at", { ascending: false })
      .limit(2000),
    /* Platile despre care banca mai are ceva de spus: aceeasi fereastra in care le intreaba cronul. */
    admin.from("gpwebpay_plati")
      .select("stare")
      .eq("business_id", businessId)
      .in("stare", [...STARI_DESCHISE_GP])
      .gte("created_at", new Date(acum - ZILE_PLATA_DESCHISA_GP * ZI).toISOString())
      .limit(2000),
  ]);
  return { rand, plati: plati ?? [], inDrum: inDrum ?? [] };
}

export default async function GpwebpayPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const mascat = mascheazaConfig("gpwebpay_config", settings?.gpwebpay_config ?? null);
  const initial: (GpwebpayConfig & { _completate?: Record<string, boolean> }) | null = mascat
    ? { ...citesteConfigGpwebpay(mascat), _completate: mascat._completate }
    : null;

  const { rand, plati, inDrum } = await citesteStareaGp(business.id);
  /* Campurile nesecrete ale configurarii, citite cu cheia de serviciu (le vede si cine n-are voie sa le schimbe). */
  const salvata = citesteConfigGpwebpay({
    serviciu_web: rand?.serviciu_web ?? "",
    legatura_verificata: rand?.legatura_verificata === "true",
    chei_refuzate_la: rand?.chei_refuzate_la ?? "",
    chei_refuzate_mesaj: rand?.chei_refuzate_mesaj ?? "",
  });
  const stare: StareGpPanou = {
    gata: gpwebpayGata(settings?.gpwebpay_config ?? null),
    legaturaVerificata: salvata.legatura_verificata,
    serviciuWeb: salvata.serviciu_web,
    cheiRefuzateLa: salvata.chei_refuzate_la || null,
    cheiRefuzateMesaj: salvata.chei_refuzate_mesaj || null,
    ultimaPlata: plati[0]?.created_at ?? null,
    pornite30: plati.length,
    platite30: plati.filter((p) => p.stare === "platita").length,
    faraBani30: plati.filter((p) => p.stare === "respinsa" || p.stare === "expirata" || p.stare === "eroare").length,
    inDrum: inDrum.length,
    deIncasat: inDrum.filter((p) => p.stare === "preautorizata").length,
  };

  /* Montare noua cand se schimba ce e salvat (si starea cheilor): formularul isi reia starea de baza. */
  const versiune = createHash("sha1")
    .update(JSON.stringify([initial, stare.cheiRefuzateLa, stare.legaturaVerificata, stare.serviciuWeb]))
    .digest("hex").slice(0, 12);
  return <GpwebpayConfigClient key={versiune} businessId={business.id} initialConfig={initial} stare={stare} />;
}
