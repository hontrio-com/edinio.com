/**
 * Citirea si scrierea configurarii BaseLinker (`store_settings.baselinker_config`).
 *
 * ⚠ Citirea e aparata (orice forma iese o configurare completa), scrierea trece prin `jsonb_merge_config` (imbinare
 * in Postgres, pe randul incuiat, care pastreaza campurile criptate venite goale). Harta starilor se scrie INTREAGA:
 * imbinarea e numai la nivelul de sus.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { CONFIG_IMPLICIT_BASELINKER, type BaseLinkerConfig, type TintaStare } from "./types";

type Db = SupabaseClient<Database>;

const TINTE: readonly TintaStare[] = ["confirmed", "processing", "shipped", "delivered", "cancelled"];

function obiect(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function sir(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}
function idPozitiv(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function citesteHartaStarilor(v: unknown): Record<string, TintaStare> {
  const out: Record<string, TintaStare> = {};
  for (const [id, t] of Object.entries(obiect(v))) {
    if (!idPozitiv(id) || !TINTE.includes(t as TintaStare)) continue;
    out[String(Number(id))] = t as TintaStare;
  }
  return out;
}

function citesteNumeleStarilor(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, nume] of Object.entries(obiect(v))) {
    if (!idPozitiv(id) || typeof nume !== "string") continue;
    out[String(Number(id))] = nume.slice(0, 100);
  }
  return out;
}

function citesteRaportul(v: unknown): BaseLinkerConfig["legare_raport"] {
  const r = obiect(v);
  const n = (x: unknown) => (Number.isFinite(Number(x)) ? Math.max(0, Math.floor(Number(x))) : 0);
  if (!Object.keys(r).length) return null;
  return { legate: n(r.legate), ambigue: n(r.ambigue), nepotrivite: n(r.nepotrivite), faraCod: n(r.faraCod), produseLaEi: n(r.produseLaEi), complet: r.complet === true };
}

export function citesteConfigBaseLinker(brut: unknown): BaseLinkerConfig {
  const c = obiect(brut);
  const deConfirmat = obiect(c.stoc_de_confirmat);
  const depozit = sir(c.depozit);
  return {
    ...CONFIG_IMPLICIT_BASELINKER,
    connected: c.connected === true,
    token: sir(c.token),
    token_amprenta: sir(c.token_amprenta),
    needs_reconnect: c.needs_reconnect === true,
    conectat_la: sir(c.conectat_la),
    inventory_id: idPozitiv(c.inventory_id),
    depozit: depozit && /^[a-z]+_\d+$/.test(depozit) ? depozit : undefined,
    depozit_intern: idPozitiv(c.depozit_intern),
    sursa_id: idPozitiv(c.sursa_id),
    status_nou_id: idPozitiv(c.status_nou_id),
    status_anulare_id: idPozitiv(c.status_anulare_id),
    harta_stari: citesteHartaStarilor(c.harta_stari),
    nume_stari: citesteNumeleStarilor(c.nume_stari),
    legare_raport: citesteRaportul(c.legare_raport),
    comenzi_active: c.comenzi_active === true,
    reduceri_in_preturi: c.reduceri_in_preturi === true,
    stoc_activ: c.stoc_activ === true,
    jurnal_ultimul_id: idPozitiv(c.jurnal_ultimul_id),
    stoc_citit_la: sir(c.stoc_citit_la),
    legare_la: sir(c.legare_la),
    comenzi_eroare: sir(c.comenzi_eroare) ?? null,
    stoc_eroare: sir(c.stoc_eroare) ?? null,
    stoc_de_confirmat: Number.isFinite(Number(deConfirmat.cate)) && sir(deConfirmat.la)
      ? { cate: Number(deConfirmat.cate), la: String(deConfirmat.la) } : null,
    stoc_confirmat_pana: sir(c.stoc_confirmat_pana) ?? null,
    token_refuzat_la: sir(c.token_refuzat_la) ?? null,
  };
}

/** Configurarea fara secrete: ce poate cobori in browser. */
export function configBaseLinkerFaraSecrete(c: BaseLinkerConfig): Omit<BaseLinkerConfig, "token" | "token_amprenta"> & { areToken: boolean } {
  const { token, token_amprenta, ...rest } = c;
  void token_amprenta;
  return { ...rest, areToken: !!token };
}

/** Gata de lucru: conectat, cu tokenul bun si cu catalogul ales. */
export function configuratComplet(c: BaseLinkerConfig): boolean {
  return c.connected && !!c.token && !c.needs_reconnect && !!c.inventory_id && !!c.depozit && !!c.status_nou_id;
}

export async function patchBaseLinkerConfig(admin: Db, businessId: string, petic: Record<string, unknown>): Promise<boolean> {
  if (Object.keys(petic).length === 0) return true;
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId, p_column: "baselinker_config", p_patch: petic as never,
  });
  if (error) {
    await logError({ action: "baselinker.config", message: `peticul de configurare nu s-a scris: ${error.message}`, details: { campuri: Object.keys(petic) }, businessId, severity: "error" });
    return false;
  }
  return true;
}

/** Configurarea unui magazin, cu cheia de serviciu. `null` = fara rand de setari; arunca la o citire cazuta. */
export async function citesteConfigulBaseLinker(admin: Db, businessId: string): Promise<BaseLinkerConfig | null> {
  const { data, error } = await admin.from("store_settings").select("baselinker_config").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return citesteConfigBaseLinker((data as { baselinker_config?: unknown }).baselinker_config);
}

/** Intrerupatorul general (implicit PORNIT). `BASELINKER_LIVE=false` opreste cronul si conectarile noi. */
export function baselinkerGloballyEnabled(): boolean {
  return process.env.BASELINKER_LIVE !== "false";
}
