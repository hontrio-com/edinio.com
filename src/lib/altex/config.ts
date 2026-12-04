/**
 * Citirea si scrierea configurarii Altex (`store_settings.altex_config`).
 *
 * ⚠ Citirea e aparata (orice forma iese o configurare completa), iar scrierea se face prin `jsonb_merge_config`:
 * imbinare in Postgres, pe randul incuiat, care pastreaza si campurile criptate venite goale.
 *
 * ⚠ HARTA CATEGORIILOR SE SCRIE INTREAGA: `jsonb_merge_config` imbina numai la nivelul de sus, deci un petic
 * `{harta_categorii: {X: ...}}` ar STERGE restul hartii (aceeasi lectie ca la Pepita, cu `piete`).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { CONFIG_IMPLICIT_ALTEX, type AltexConfig, type CategorieMapata } from "./types";

type Db = SupabaseClient<Database>;

function obiect(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function sir(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}
function intreg(v: unknown, min: number, max: number, implicit: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : implicit;
}

export function citesteHarta(v: unknown): Record<string, CategorieMapata> {
  const out: Record<string, CategorieMapata> = {};
  for (const [nume, x] of Object.entries(obiect(v))) {
    const o = obiect(x);
    const c = Number(o.categorie_id);
    const s = Number(o.set_atribute_id);
    /* Numele categoriei vine din browser: gol sau peste 200 de caractere nu e o categorie de-a magazinului. */
    if (!nume.trim() || nume.length > 200 || !Number.isSafeInteger(c) || c <= 0 || !Number.isSafeInteger(s) || s <= 0) continue;
    out[nume] = { categorie_id: c, set_atribute_id: s, ...(typeof o.nume === "string" ? { nume: o.nume.slice(0, 200) } : {}) };
  }
  return out;
}

export function citesteConfigAltex(brut: unknown): AltexConfig {
  const c = obiect(brut);
  const I = CONFIG_IMPLICIT_ALTEX;
  const strategie = obiect(c.strategie_pret);
  const fel = strategie.fel === "procent" || strategie.fel === "fix" ? strategie.fel : "identic";
  const valoare = Number(strategie.valoare);
  const tva = Number(c.tva);
  const livrareMin = intreg(c.livrare_min, 1, 60, I.livrare_min);
  return {
    connected: c.connected === true,
    public_key: sir(c.public_key),
    private_key: sir(c.private_key),
    needs_reconnect: c.needs_reconnect === true,
    conectat_la: sir(c.conectat_la),
    callback_token: sir(c.callback_token),
    callback_amprenta: sir(c.callback_amprenta),
    harta_categorii: citesteHarta(c.harta_categorii),
    tva: Number.isFinite(tva) && tva >= 0 && tva <= 100 ? tva : undefined,
    livrare_min: livrareMin,
    livrare_max: Math.max(livrareMin, intreg(c.livrare_max, 1, 90, I.livrare_max)),
    maxim_pe_comanda: c.maxim_pe_comanda == null ? undefined : intreg(c.maxim_pe_comanda, 1, 999, 10),
    strategie_pret: fel === "identic" || !Number.isFinite(valoare)
      ? { fel: "identic", valoare: 0 }
      : { fel, valoare: fel === "procent" ? Math.min(300, Math.max(-50, valoare)) : Math.min(100_000, Math.max(-100_000, valoare)) },
    marja_minima: intreg(c.marja_minima, 0, 50, I.marja_minima),
    safety_stock: intreg(c.safety_stock, 0, 10_000, 0),
    factureaza_clientul: c.factureaza_clientul === true,
    accepta_automat: c.accepta_automat !== false,
    comenzi_citite_la: sir(c.comenzi_citite_la),
    zile_comenzi: intreg(c.zile_comenzi, 3, 90, I.zile_comenzi),
    retururi_citite_la: sir(c.retururi_citite_la),
    oferte_citite_la: sir(c.oferte_citite_la),
    comenzi_eroare: sir(c.comenzi_eroare) ?? null,
  };
}

/** Configurarea fara secrete: ce poate cobori in browser. */
export function configAltexFaraSecrete(c: AltexConfig): Omit<AltexConfig, "private_key" | "callback_token" | "callback_amprenta"> & {
  areCheiePrivata: boolean; areAdresaAprobari: boolean;
} {
  const { private_key, callback_token, callback_amprenta, ...rest } = c;
  void callback_amprenta;
  return { ...rest, areCheiePrivata: !!private_key, areAdresaAprobari: !!callback_token };
}

export async function patchAltexConfig(admin: Db, businessId: string, petic: Record<string, unknown>): Promise<boolean> {
  if (Object.keys(petic).length === 0) return true;
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId, p_column: "altex_config", p_patch: petic as never,
  });
  if (error) {
    await logError({
      action: "altex.config", message: `peticul de configurare nu s-a scris: ${error.message}`,
      details: { campuri: Object.keys(petic) }, businessId, severity: "error",
    });
    return false;
  }
  return true;
}

/** Configurarea unui magazin, cu cheia de serviciu. `null` = fara rand de setari; arunca la o citire cazuta. */
export async function citesteConfigulAltex(admin: Db, businessId: string): Promise<AltexConfig | null> {
  const { data, error } = await admin.from("store_settings").select("altex_config").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return citesteConfigAltex((data as { altex_config?: unknown }).altex_config);
}

/** Intrerupatorul general (implicit PORNIT). `ALTEX_LIVE=false` opreste cronul si conectarile noi. */
export function altexGloballyEnabled(): boolean {
  return process.env.ALTEX_LIVE !== "false";
}
