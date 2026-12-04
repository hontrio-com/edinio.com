import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import {
  atributeleSetului, categoriileAltex, curieriiAltex, locatiileAltex, seturileAltex, type CheiAltex,
} from "./client";
import type { AtributAltex, CategorieAltex, CurierAltex, LocatieAltex, SetAtributeAltex } from "./types";

/**
 * Nomenclatoarele Altex (categorii, seturi de atribute, atributele unui set, curieri, locatii), tinute minte pe magazin.
 *
 * ⚠ PE MAGAZIN, nu globale: categoriile sunt date fiecarui vanzator in parte („Altex grants categories per seller
 * account”, iar categoria nepermisa raspunde 403). Ce vede un cont nu e neaparat ce vede altul.
 *
 * ⚠ VARSTA: categoriile si seturile se schimba rar; se recitesc la cerere (butonul din panou) sau cand au peste 7 zile.
 * Atributele unui set se recitesc dupa 24 de ore: de ele atarna refuzurile („atribut obligatoriu lipsa”).
 */

type Db = SupabaseClient<Database>;
type Fel = "categorii" | "seturi" | "atribute" | "curieri" | "locatii";

const VARSTA_MAXIMA_MS: Record<Fel, number> = {
  categorii: 7 * 24 * 3600_000,
  seturi: 7 * 24 * 3600_000,
  atribute: 24 * 3600_000,
  curieri: 24 * 3600_000,
  locatii: 24 * 3600_000,
};

async function dinCache<T>(admin: Db, businessId: string, fel: Fel, cheie = ""): Promise<{ date: T[]; cititLa: number } | null> {
  const { data, error } = await admin.from("altex_nomenclator").select("date, citit_la")
    .eq("business_id", businessId).eq("fel", fel).eq("cheie", cheie).maybeSingle();
  if (error || !data) return null;
  const r = data as { date: unknown; citit_la: string };
  return { date: Array.isArray(r.date) ? (r.date as T[]) : [], cititLa: Date.parse(r.citit_la) };
}

async function inCache(admin: Db, businessId: string, fel: Fel, cheie: string, date: unknown[]): Promise<void> {
  const { error } = await admin.from("altex_nomenclator").upsert(
    { business_id: businessId, fel, cheie, date: date as never, citit_la: new Date().toISOString() },
    { onConflict: "business_id,fel,cheie" },
  );
  if (error) await logError({ action: "altex.nomenclator", message: `nomenclatorul ${fel} nu s-a putut tine minte: ${error.message}`, businessId, severity: "warning" });
}

async function citeste<T>(
  admin: Db, businessId: string, fel: Fel, cheie: string, aduce: () => Promise<{ ok: boolean; data?: { items: T[] }; mesaj?: string }>,
  forteaza: boolean,
): Promise<{ date: T[]; din: "cache" | "altex" } | { error: string }> {
  const vechi = await dinCache<T>(admin, businessId, fel, cheie);
  if (!forteaza && vechi && Number.isFinite(vechi.cititLa) && Date.now() - vechi.cititLa < VARSTA_MAXIMA_MS[fel]) {
    return { date: vechi.date, din: "cache" };
  }
  const r = await aduce();
  if (!r.ok || !r.data) {
    /* ⚠ O lista veche e mai buna decat niciuna: panoul merge mai departe cu ea si spune ca n-a putut reciti. */
    if (vechi) return { date: vechi.date, din: "cache" };
    return { error: r.mesaj ?? "Altex nu a răspuns." };
  }
  await inCache(admin, businessId, fel, cheie, r.data.items as unknown[]);
  return { date: r.data.items, din: "altex" };
}

export const categoriile = (admin: Db, businessId: string, chei: CheiAltex, forteaza = false) =>
  citeste<CategorieAltex>(admin, businessId, "categorii", "", () => categoriileAltex(chei), forteaza);

export const seturile = (admin: Db, businessId: string, chei: CheiAltex, forteaza = false) =>
  citeste<SetAtributeAltex>(admin, businessId, "seturi", "", () => seturileAltex(chei), forteaza);

export const atributele = (admin: Db, businessId: string, chei: CheiAltex, setId: number, forteaza = false) =>
  citeste<AtributAltex>(admin, businessId, "atribute", String(setId), () => atributeleSetului(chei, setId), forteaza);

export const curierii = (admin: Db, businessId: string, chei: CheiAltex, forteaza = false) =>
  citeste<CurierAltex>(admin, businessId, "curieri", "", () => curieriiAltex(chei), forteaza);

export const locatiile = (admin: Db, businessId: string, chei: CheiAltex, forteaza = false) =>
  citeste<LocatieAltex>(admin, businessId, "locatii", "", () => locatiileAltex(chei), forteaza);

/** Atributele unui set NUMAI din cache (fara retea): pentru cronul cozii, care nu trebuie sa astepte nomenclatoare. */
export async function atributeleDinCache(admin: Db, businessId: string, setId: number): Promise<AtributAltex[] | null> {
  const r = await dinCache<AtributAltex>(admin, businessId, "atribute", String(setId));
  return r ? r.date : null;
}

/**
 * Id-ul curierului Altex pentru numele unui curier de-al nostru (`POST /sales/order/{id}/awb/` cere `courier_id` din
 * lista lor). Potrivire pe cuvinte („FAN Courier” ~ „Fan Courier”, „Cargus” ~ „Urgent Cargus”). `null` = nu e in lista.
 */
export function curierAltexPentru(nume: string, lista: CurierAltex[]): number | null {
  const n = (nume ?? "").toLowerCase();
  const chei: [RegExp, RegExp][] = [
    [/fan/, /fan/], [/sameday|easybox/, /sameday/], [/cargus|urgent/, /cargus/], [/dpd/, /dpd/], [/gls/, /gls/],
    [/dhl/, /dhl/], [/fedex/, /fedex/], [/ups/, /\bups\b/], [/po[sș]ta|prioripost/, /po[sș]ta|post/], [/packeta/, /packeta/],
  ];
  for (const [noi, ei] of chei) {
    if (!noi.test(n)) continue;
    const c = lista.find((x) => ei.test(String(x.name ?? "").toLowerCase()));
    if (c) return Number(c.id);
  }
  return null;
}
