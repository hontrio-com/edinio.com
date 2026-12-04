import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PLATFORM_ORIGIN } from "@/lib/seo";

/**
 * Adresa la care Altex anunta aprobarea sau respingerea unui produs („API Callback Notification”: un `POST` cu
 * `action`, `product`, `rejectionReason`). O dai echipei Altex, iar ei o pun in contul tau.
 *
 * ═══ ⚠ APELUL LOR NU E CREZUT PE CUVANT ═══
 *
 * Apelul nu e semnat (specificatia nu spune nimic de vreo semnatura), deci oricine cunoaste adresa ar putea trimite
 * „approve”. De aceea:
 *   1. adresa poarta o cheie lunga, aleatoare, pe magazin; la noi se tine numai AMPRENTA ei (sha-256), comparata in
 *      timp constant, iar cheia insasi sta criptata (`altex_config.callback_token`);
 *   2. continutul apelului NU se scrie nicaieri: el doar PORNESTE o recitire autentificata a produsului de la Altex
 *      (`verificaAprobarile`). Starea o da raspunsul lor semnat, nu apelul.
 * Un apel fals poate, cel mult, sa ceara o recitire in plus (si e limitat ca frecventa).
 */

export function cheieAprobariNoua(): string {
  return randomBytes(32).toString("base64url");
}

export function amprentaCheii(cheie: string): string {
  return createHash("sha256").update(cheie, "utf8").digest("hex");
}

export function formaCheii(cheie: string | null | undefined): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test((cheie ?? "").trim());
}

export function cheiaSePotriveste(prezentata: string, amprentaPastrata: string | undefined): boolean {
  if (!amprentaPastrata || !formaCheii(prezentata)) return false;
  const a = Buffer.from(amprentaCheii(prezentata.trim()), "utf8");
  const b = Buffer.from(amprentaPastrata, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function adresaAprobarilor(businessId: string, cheie: string): string {
  return `${PLATFORM_ORIGIN}/api/altex/aprobare/${businessId}/${cheie}`;
}

/** Id-ul de produs Altex din apel, daca are forma lor (ex. `65a11f80eec78f7f2a333115`). */
export function idProdusDinApel(v: unknown): string | null {
  const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : null;
}
