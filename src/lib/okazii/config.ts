/**
 * Citirea si scrierea configurarii Okazii (`store_settings.okazii_config`).
 *
 * ⚠ CITIREA E APARATA: orice forma ajunsa in baza (un camp lipsa, un tip gresit, un JSON vechi) iese ca o
 * configurare completa, cu implicitele puse. Altfel o valoare stricata ar fi ajuns in XML-ul trimis la ei.
 *
 * ⚠ SCRIEREA SE FACE PRIN `jsonb_merge_config`: imbinare in Postgres, pe randul incuiat. In acelasi JSON scriu si
 * omul (setarile), si cronul (marcajele), si ruta feedului (clipa citirii); o citire-modificare-scriere in cod ar
 * fi sters ce a scris celalalt intre timp. Functia pastreaza si campurile criptate care vin goale.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import {
  CONFIG_IMPLICIT, SETARI_FEED_IMPLICITE, TERMENE_LIVRARE, ZILE_RETUR_PERMISE,
  type OkaziiConfig, type SetariFeedOkazii, type StrategiePretOkazii,
} from "./types";

type Db = SupabaseClient<Database>;

function obiect(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function sir(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

function intreg(v: unknown, min: number, max: number, implicit: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return implicit;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function dinLista<T extends number>(v: unknown, lista: readonly T[], implicit: T): T {
  const n = Number(v);
  return (lista as readonly number[]).includes(n) ? (n as T) : implicit;
}

/** Textele scurte din feed: fara spatii la capete, taiate la limita lor. */
function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function citesteStrategia(v: unknown): StrategiePretOkazii {
  const s = obiect(v);
  const fel = s.fel === "procent" || s.fel === "fix" ? s.fel : "identic";
  const valoare = Number(s.valoare);
  if (fel === "identic" || !Number.isFinite(valoare)) return { fel: "identic", valoare: 0 };
  /* ⚠ O strategie care ar cobori pretul sub jumatate sau l-ar inmulti de zece ori e o greseala de tastare, nu o
     politica de pret: se taie la o fereastra rezonabila, ca un zero in plus sa nu plece pe tot catalogul. */
  if (fel === "procent") return { fel, valoare: Math.min(300, Math.max(-50, valoare)) };
  return { fel, valoare: Math.min(100_000, Math.max(-100_000, valoare)) };
}

export function citesteSetarile(v: unknown): SetariFeedOkazii {
  const s = obiect(v);
  const plata = obiect(s.plata);
  const livrare = obiect(s.livrare);
  const retur = obiect(s.retur);
  const I = SETARI_FEED_IMPLICITE;
  return {
    stare: dinLista(s.stare, [1, 2, 3, 4, 5, 6] as const, I.stare),
    factura: dinLista(s.factura, [1, 2, 3] as const, I.factura),
    garantie: dinLista(s.garantie, [1, 2, 3] as const, I.garantie),
    repunere: dinLista(s.repunere, [0, 1, 2] as const, I.repunere),
    forum: dinLista(s.forum, [0, 1, 2] as const, I.forum),
    plata: {
      ramburs: typeof plata.ramburs === "boolean" ? plata.ramburs : I.plata.ramburs,
      avans: typeof plata.avans === "boolean" ? plata.avans : I.plata.avans,
      personal: typeof plata.personal === "boolean" ? plata.personal : I.plata.personal,
      detalii: text(plata.detalii, 150),
    },
    livrare: {
      personal: typeof livrare.personal === "boolean" ? livrare.personal : I.livrare.personal,
      termen: dinLista(livrare.termen, TERMENE_LIVRARE, I.livrare.termen),
      detalii: text(livrare.detalii, 150),
    },
    retur: {
      zile: dinLista(retur.zile, ZILE_RETUR_PERMISE, I.retur.zile),
      metoda: dinLista(retur.metoda, [1, 2, 3] as const, I.retur.metoda),
      cost: dinLista(retur.cost, [1, 2] as const, I.retur.cost),
      detalii: text(retur.detalii, 500),
    },
    trimite_plata_livrare: s.trimite_plata_livrare === true,
  };
}

/** Configurarea completa, din orice a ajuns in baza. */
export function citesteConfig(brut: unknown): OkaziiConfig {
  const c = obiect(brut);
  return {
    connected: c.connected === true,
    api_key: sir(c.api_key),
    api_key_amprenta: sir(c.api_key_amprenta),
    needs_reconnect: c.needs_reconnect === true,
    conectat_la: sir(c.conectat_la),
    feed_activ: c.feed_activ === true,
    feed_token: sir(c.feed_token),
    feed_amprenta: sir(c.feed_amprenta),
    feed_citit_la: sir(c.feed_citit_la),
    feed_articole: Number.isFinite(Number(c.feed_articole)) ? Number(c.feed_articole) : undefined,
    mod_includere: c.mod_includere === "toate" ? "toate" : CONFIG_IMPLICIT.mod_includere,
    strategie_pret: citesteStrategia(c.strategie_pret),
    safety_stock: intreg(c.safety_stock, 0, 10_000, 0),
    cantitate_maxima: intreg(c.cantitate_maxima, 1, 999, CONFIG_IMPLICIT.cantitate_maxima),
    setari: citesteSetarile(c.setari),
    factureaza_clientul: c.factureaza_clientul === true,
    comenzi_citite_pana: sir(c.comenzi_citite_pana),
    zile_prima_citire: intreg(c.zile_prima_citire, 1, 60, CONFIG_IMPLICIT.zile_prima_citire),
    comenzi_eroare: sir(c.comenzi_eroare) ?? null,
    curieri: Array.isArray(c.curieri) ? (c.curieri as unknown[]).filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{2,40}$/.test(x)).slice(0, 50) : undefined,
  };
}

/**
 * Configurarea fara secrete: ce poate cobori in browser.
 *
 * ⚠ CHEILE NU PLEACA NICIODATA CU PAGINA. Ar ramane in sarcina RSC a fiecarei incarcari, adica in memoria
 * browserului, in extensii si in orice partajare de ecran. Cheia feedului se cere separat, la „Arată”.
 */
export function configFaraSecrete(c: OkaziiConfig): Omit<OkaziiConfig, "api_key" | "feed_token" | "feed_amprenta" | "api_key_amprenta"> & {
  areCheieApi: boolean; areFeed: boolean;
} {
  const { api_key, feed_token, feed_amprenta, api_key_amprenta, ...rest } = c;
  void api_key_amprenta;
  return { ...rest, areCheieApi: !!api_key, areFeed: !!(feed_token && feed_amprenta) };
}

/**
 * Scrie un petic in `okazii_config`. Intoarce daca a mers, dar nu arunca: cronul o cheama dupa lucrari care chiar
 * au reusit, iar o exceptie acolo ar pierde si ce a mers. Ecranele citesc raspunsul.
 */
export async function patchOkaziiConfig(admin: Db, businessId: string, petic: Record<string, unknown>): Promise<boolean> {
  if (Object.keys(petic).length === 0) return true;
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId,
    p_column: "okazii_config",
    p_patch: petic as never,
  });
  if (error) {
    await logError({
      action: "okazii.config",
      message: `peticul de configurare nu s-a scris: ${error.message}`,
      details: { campuri: Object.keys(petic) },
      businessId,
      severity: "error",
    });
    return false;
  }
  return true;
}

/**
 * Configurarea unui magazin, citita cu cheia de serviciu (vederea decripteaza numai pentru ea).
 *
 * ⚠ TREI RASPUNSURI: configul, `null` (magazinul nu are rand de setari) sau EXCEPTIE (citirea a picat). Confundate,
 * o pana de o secunda ar fi aratat un magazin conectat ca deconectat.
 */
export async function citesteConfigulMagazinului(admin: Db, businessId: string): Promise<OkaziiConfig | null> {
  const { data, error } = await admin
    .from("store_settings").select("okazii_config").eq("business_id", businessId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return citesteConfig((data as { okazii_config?: unknown }).okazii_config);
}

/**
 * Intrerupatorul general al integrarii (implicit PORNIT). `OKAZII_LIVE=false` opreste cronul si conectarile noi,
 * fara sa atinga configurarea magazinelor: la repornire, totul continua de unde a ramas.
 */
export function okaziiGloballyEnabled(): boolean {
  return process.env.OKAZII_LIVE !== "false";
}
