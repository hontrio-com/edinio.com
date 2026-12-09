import type { createAdminClient } from "@/lib/supabase/admin";
import { MemorieScurta } from "@/lib/intrari/memorie-scurta";
import type { GoogleMerchantConfig } from "./types";

type Admin = ReturnType<typeof createAdminClient>;

export type MagazinGmc = { business_id: string; config: GoogleMerchantConfig };

/**
 * MAGAZINELE LEGATE DE UN CONT MERCHANT, tinute minte 5 minute pe instanta.
 *
 * ═══ ⚠⚠ DE CE NU SE MAI INTREABA BAZA LA FIECARE NOTIFICARE (09.12.2026) ═══
 *
 * `store_settings` e o VEDERE care decripteaza configurarea. Filtrul `google_merchant_config->>account_id`
 * nu se poate aplica decat DUPA decriptare, deci baza decripta configurarea Merchant a tuturor celor ~180
 * de magazine la fiecare notificare (7,6 ms la EXPLAIN ANALYZE). La ~64 de notificari pe secunda, pe
 * 08.12, asta a sufocat baza Small si a cazut-o 5 minute. Vezi memoria `valul-gmc-a-dat-jos-baza-2026-12-08`.
 *
 * Legatura cont - magazin se schimba la conectare si la deconectare, adica rar. Tinuta minte 5 minute,
 * cautarea scumpa ruleaza o data la 5 minute pe instanta, nu de zeci de ori pe secunda. Un cont fara niciun
 * magazin se tine minte doar un minut: un magazin abia conectat isi primeste notificarile repede.
 *
 * ⚠ TOATE magazinele contului, nu primul: un comerciant cu doua magazine le poate lega de acelasi cont.
 * ⚠ O cautare cazuta ARUNCA si nu se tine minte; ruta confirma notificarea, iar starea o aduce cronul.
 */
const memorie = new MemorieScurta<MagazinGmc[]>({ ttlMs: 5 * 60_000, ttlGolMs: 60_000, maxIntrari: 500 });

export async function magazineleContului(admin: Admin, accountId: string): Promise<MagazinGmc[]> {
  return memorie.ia(accountId, async () => {
    const { data, error } = await admin
      .from("store_settings")
      .select("business_id, google_merchant_config")
      .eq("google_merchant_config->>account_id", accountId)
      .limit(20);
    if (error) throw new Error(`magazinele contului Merchant nu s-au putut citi: ${error.message}`);
    return (data ?? []).map((r) => ({
      business_id: r.business_id as string,
      config: ((r.google_merchant_config ?? {}) as GoogleMerchantConfig),
    }));
  });
}

/** Dupa un token refuzat: configurarea s-a schimbat probabil (reconectare), deci se citeste din nou. */
export function uitaContul(accountId: string): void {
  memorie.uita(accountId);
}
