import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Semnatura notificarilor PayU. Numai pe server (`node:crypto`).
 *
 * ═══ CE TRIMIT EI (documentatia „Payment Lifecycle”, „Verification of Notifications Signature”) ═══
 *
 *   OpenPayu-Signature: sender=checkout;signature=d47d8a771d558c29285887febddd9327;algorithm=MD5;content=DOCUMENT
 *
 * (si acelasi antet ca `X-OpenPayU-Signature`). Semnatura = hash(CORPUL EXACT al notificarii + second key),
 * in hex. Algoritmul e scris in antet: MD5 in toate exemplele lor, dar SDK-ul oficial PHP
 * (`OpenPayU_Util::verifySignature`) primeste si SHA-1/SHA-256/SHA-384/SHA-512, cu „SHA” citit ca SHA-256.
 * Se primesc aceleasi; altceva = refuz, nu ghicit.
 *
 * ⚠ CORPUL SE SEMNEAZA OCTET CU OCTET. Un JSON reformatat (alt spatiu, alta ordine) nu mai trece, deci se
 * verifica pe ce a sosit pe fir, inainte de orice `JSON.parse`. Modulul oficial de WooCommerce verifica pe
 * corpul cu spatiile de la capete taiate (`trim`); se primesc amandoua formele, fiindca ambele cer cheia.
 *
 * ⚠ CHEIA GOALA NU VALIDEAZA NIMIC. `md5(corp + "")` e o semnatura pe care o poate calcula oricine; fara
 * garda, o notificare falsa ar trece la orice magazin fara second key. Aceeasi lectie ca la Revolut si la
 * jetonul Netopia.
 */

const ALGORITME: Record<string, string> = {
  MD5: "md5",
  SHA: "sha256",
  SHA1: "sha1",
  "SHA-1": "sha1",
  SHA256: "sha256",
  "SHA-256": "sha256",
  SHA384: "sha384",
  "SHA-384": "sha384",
  SHA512: "sha512",
  "SHA-512": "sha512",
};

export type AntetSemnatura = {
  signature: string;
  algorithm: string;
  sender: string;
  content: string;
};

/** `cheie=valoare;cheie=valoare`, cu cheile citite fara majuscule. `null` daca lipseste semnatura. */
export function citesteAntetulSemnaturii(antet: string | null | undefined): AntetSemnatura | null {
  if (!antet || typeof antet !== "string") return null;
  const campuri = new Map<string, string>();
  for (const bucata of antet.split(";")) {
    const i = bucata.indexOf("=");
    if (i <= 0) continue;
    const cheie = bucata.slice(0, i).trim().toLowerCase();
    const valoare = bucata.slice(i + 1).trim();
    if (cheie && !campuri.has(cheie)) campuri.set(cheie, valoare);
  }
  const signature = campuri.get("signature") ?? "";
  if (!signature) return null;
  return {
    signature,
    /* Fara algoritm in antet, MD5: asa e scris in documentatie si asa trimit in toate exemplele. */
    algorithm: campuri.get("algorithm") || "MD5",
    sender: campuri.get("sender") ?? "",
    content: campuri.get("content") ?? "",
  };
}

/** Algoritmul Node pentru numele din antet, sau `null` daca nu-l stim. */
export function algoritmulNode(nume: string): string | null {
  return ALGORITME[nume.trim().toUpperCase()] ?? null;
}

function egal(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Notificarea e chiar de la PayU, pentru magazinul cu cheia asta?
 *
 * `corp` sunt octetii primiti (sau textul lor). `cheie` e „second key”-ul magazinului.
 */
export function verificaSemnaturaPayu(
  cheie: string | null | undefined,
  antet: string | null | undefined,
  corp: Buffer | string,
): boolean {
  const k = typeof cheie === "string" ? cheie.trim() : "";
  if (!k) return false;
  const a = citesteAntetulSemnaturii(antet);
  if (!a) return false;
  const alg = algoritmulNode(a.algorithm);
  if (!alg) return false;
  const primita = a.signature.trim().toLowerCase();
  if (!/^[0-9a-f]{32,128}$/.test(primita)) return false;

  const octeti = Buffer.isBuffer(corp) ? corp : Buffer.from(corp, "utf8");
  const text = octeti.toString("utf8");
  const forme: Buffer[] = [octeti];
  const taiat = text.trim();
  if (taiat !== text) forme.push(Buffer.from(taiat, "utf8"));

  for (const forma of forme) {
    const calculata = createHash(alg).update(forma).update(k, "utf8").digest("hex");
    if (egal(calculata, primita)) return true;
  }
  return false;
}

/** Antetul semnaturii din cererea primita: `OpenPayu-Signature`, sau varianta `X-OpenPayU-Signature`. */
export function antetulSemnaturii(antete: Headers): string | null {
  return antete.get("openpayu-signature") ?? antete.get("x-openpayu-signature");
}
