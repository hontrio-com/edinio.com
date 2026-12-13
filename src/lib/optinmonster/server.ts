import "server-only";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { citesteOptinMonster, type OptinMonsterConfig } from "./config";

/**
 * Configurarea OptinMonster a magazinului, citita cu cheia de serviciu (deci DECRIPTATA: secretul
 * webhookului in clar). Numai pe server, si numai dupa ce apelantul a hotarat ca are voie.
 *
 * ⚠ O CITIRE CAZUTA ARUNCA. Nu e „nu are OptinMonster”: o salvare din panou nu are voie sa scrie peste o
 * configurare pe care n-a citit-o (coloana se scrie INTREAGA, deci ar pierde secretul webhookului, iar
 * adresa lipita de comerciant in OptinMonster ar inceta sa mai mearga fara ca el sa afle).
 *
 * `null` = magazinul nu are inca nicio configurare OptinMonster.
 */
export async function citesteOptinMonsterDinBaza(businessId: string): Promise<OptinMonsterConfig | null> {
  const { data, error } = await createAdminClient()
    .from("store_settings")
    .select("optinmonster_config")
    .eq("business_id", businessId)
    .maybeSingle();
  if (error) throw new Error(`configurarea OptinMonster nu s-a putut citi: ${error.message}`);
  const brut = (data as { optinmonster_config?: unknown } | null)?.optinmonster_config;
  return brut && typeof brut === "object" ? citesteOptinMonster(brut) : null;
}

/** Un secret nou pentru adresa webhookului: 24 de octeti intamplatori, scrisi in base64url (32 de caractere). */
export function secretNou(): string {
  return randomBytes(24).toString("base64url");
}
