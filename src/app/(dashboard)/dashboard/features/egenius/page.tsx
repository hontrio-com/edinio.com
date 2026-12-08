import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCachedUser, getCachedBusinessWithSettings } from "@/lib/supabase/cached-queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { mascheazaConfig } from "@/lib/integrari/secrete";
import { citesteConfigEgenius, egeniusGata, type EgeniusConfig } from "@/lib/egenius/config";
import { STARI_DESCHISE_EGENIUS, ZILE_PLATA_DESCHISA_EGENIUS } from "@/lib/egenius/stari";
import EgeniusConfigClient, { type StareEgeniusPanou } from "@/components/dashboard/EgeniusConfigClient";

/**
 * Pagina UniCredit eGenius din Integrari. Secretele (parola API, secretul notificarilor) nu coboara in pagina:
 * formularul primeste configurarea MASCATA (`mascheazaConfig`), iar ce e salvat se vede doar ca „salvat”.
 * Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠ DESCHIDEREA PAGINII NU TRIMITE NIMIC LA BANCA. Datele de acces pleaca numai la cererea omului (salvarea cu o
 * parola scrisa atunci, ori „Verifică legătura”).
 */

const ZI = 86_400_000;

async function citesteStareaEgenius(businessId: string) {
  const admin = createAdminClient();
  const acum = Date.now();
  const [{ data: rand }, { data: plati }, { data: inDrum }] = await Promise.all([
    admin.from("store_settings").select("egenius_config").eq("business_id", businessId).maybeSingle(),
    admin.from("egenius_plati")
      .select("stare, created_at")
      .eq("business_id", businessId)
      .gte("created_at", new Date(acum - 30 * ZI).toISOString())
      .order("created_at", { ascending: false })
      .limit(2000),
    /* Platile despre care banca mai are ceva de spus: aceeasi fereastra in care le intreaba cronul. */
    admin.from("egenius_plati")
      .select("stare")
      .eq("business_id", businessId)
      .in("stare", [...STARI_DESCHISE_EGENIUS])
      .gte("created_at", new Date(acum - ZILE_PLATA_DESCHISA_EGENIUS * ZI).toISOString())
      .limit(2000),
  ]);
  return { rand, plati: plati ?? [], inDrum: inDrum ?? [] };
}

export default async function EgeniusPage() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const { business, settings } = await getCachedBusinessWithSettings(user.id, "integrari.vede");
  if (!business) redirect("/dashboard");

  const mascat = mascheazaConfig("egenius_config", settings?.egenius_config ?? null);
  const initial: (EgeniusConfig & { _completate?: Record<string, boolean> }) | null = mascat
    ? { ...citesteConfigEgenius(mascat), _completate: mascat._completate }
    : null;

  const { rand, plati, inDrum } = await citesteStareaEgenius(business.id);
  const salvata = citesteConfigEgenius(rand?.egenius_config ?? null);
  const stare: StareEgeniusPanou = {
    gata: egeniusGata(rand?.egenius_config ?? null),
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
  return <EgeniusConfigClient key={versiune} businessId={business.id} initialConfig={initial} stare={stare} />;
}
