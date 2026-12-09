import { createHash } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/utils/rate-limit";
import { MemorieScurta } from "./memorie-scurta";

type Admin = ReturnType<typeof createAdminClient>;

/** Coloanele din `store_settings` cu un `webhook_secret` dupa care un webhook isi gaseste magazinul. */
export type ColoanaCuSecret = "brevo_config" | "mailchimp_config" | "notice_config" | "innoship_config";

/**
 * Magazinul nu s-a putut cauta acum (baza cazuta, prea multe cautari). Ruta raspunde cum raspundea si inainte
 * la o cadere a ei: Brevo, Mailchimp, notice.ro si Innoship raspund mereu 200 (vezi capul fiecareia).
 */
export class CautareIndisponibila extends Error {}

/**
 * AL CUI E SECRETUL DIN ADRESA UNUI WEBHOOK, tinut minte pe instanta.
 *
 * ═══ ⚠⚠ DE CE NU SE MAI INTREABA BAZA LA FIECARE APEL (09.12.2026) ═══
 *
 * Secretul sta criptat in configurare, iar `store_settings` e o vedere care decripteaza. Filtrul
 * `<coloana>->>webhook_secret` se aplica abia DUPA decriptare, deci fiecare apel decripta configurarea
 * tuturor celor ~180 de magazine. Exact asta a dat jos baza pe 08.12, la webhook-ul Google Merchant (memoria
 * `valul-gmc-a-dat-jos-baza-2026-12-08`); aici ar fi facut-o o campanie mare, cu mii de dezabonari si
 * respingeri raportate in cateva minute.
 *
 * Acum: un secret gasit se tine minte 2 minute, unul negasit 30 de secunde. Peste 60 de cautari in baza pe
 * minut si pe instanta (secrete intamplatoare trimise la gramada), urmatoarele arunca `CautareIndisponibila`
 * fara sa ajunga in baza. Un secret rotit mai e primit cel mult 2 minute pe instantele care il tin minte.
 *
 * ⚠ In memorie sta amprenta SHA-256 a secretului, nu secretul.
 */
const memorie = new MemorieScurta<string | null>({ ttlMs: 2 * 60_000, ttlGolMs: 30_000, maxIntrari: 1000 });

const CAUTARI_PE_MINUT = 60;

export async function magazinulSecretului(admin: Admin, coloana: ColoanaCuSecret, secret: string): Promise<string | null> {
  const s = (secret ?? "").trim();
  /* Fara prag de lungime minima: secretele vechi n-au toate forma de azi (randomUUID, 24 de octeti base64url),
     iar un secret scurt si gresit costa la fel ca unul lung, adica o cautare din plafonul de pe minut. */
  if (!s || s.length > 256) return null;
  const cheie = `${coloana}:${createHash("sha256").update(s).digest("hex")}`;
  return memorie.ia(cheie, async () => {
    if (!rateLimit(`intrari:secret:${coloana}`, CAUTARI_PE_MINUT, 60_000)) {
      throw new CautareIndisponibila(`peste ${CAUTARI_PE_MINUT} de cautari de secret pe ${coloana} intr-un minut`);
    }
    const { data, error } = await admin
      .from("store_settings")
      .select("business_id")
      .eq(`${coloana}->>webhook_secret` as never, s)
      .limit(1);
    if (error) throw new CautareIndisponibila(error.message);
    return (data?.[0] as { business_id: string } | undefined)?.business_id ?? null;
  });
}
