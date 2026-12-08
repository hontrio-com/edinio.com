import { X509Certificate, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { LUNGIME_MAXIMA_PEM_GP } from "./config";

/**
 * Semnatura GP webpay: cererile noastre (formularul, serviciul web) se semneaza cu cheia PRIVATA a magazinului, iar
 * raspunsurile Global Payments se verifica cu cheia PUBLICA a GPE. Modul PUR (numai `node:crypto`). Fisa:
 * `docs/plati/GPWEBPAY.md`.
 *
 * ═══ ALGORITMUL (GP webpay, „Private Key Management and Signing messages” v1.3, 4.1.3-4.1.6) ═══
 *
 *   1. sirul: valorile campurilor, unite cu `|` (fara spatii in jurul lui), in ordinea din specificatie;
 *   2. SHA-1 peste sir, codat EMSA-PKCS1-v1_5 (`01 | FF* | 00 | 30 21 30 09 06 05 2B 0E 03 02 1A 05 00 04 14 | hash`);
 *   3. RSA cu cheia privata (RSASSA-PKCS1-V1_5-SIGN), apoi base64.
 *
 * In Node asta e exact `sign("sha1", sir, cheiePrivata)` (RSA implicit PKCS#1 v1.5), verificat in probe cu o cheie
 * facuta pe loc si cu sirurile-exemplu din documentatie. Cheile GP webpay sunt RSA de 2048 de biti.
 *
 * ⚠ SIRUL E DIN OCTETI, nu din text. Valorile raspunsului vin din adresa ori din corpul unui formular, iar
 * `RESULTTEXT` poate fi in Windows-1250 (asa scrie specificatia): ce semneaza GPE sunt octetii trimisi, deci verificarea
 * se face pe octetii primiti, fara sa-i decodam in UTF-8 si inapoi.
 *
 * ⚠ O SEMNATURA CARE NU SE POATE VERIFICA E O SEMNATURA GRESITA (4.1.4: „the application ... has to identify a
 * signature as invalid also in the case, if verification of the signature has not been possible”). Nicio functie de
 * aici nu arunca: o cheie stricata, un base64 rupt ori o lungime nepotrivita dau `false`.
 */

/** Cheile GP webpay sunt de 2048 de biti (4.1.6). Mai lungi primim (o cheie de la o autoritate comerciala), mai scurte nu. */
export const BITI_MINIM_CHEIE_GP = 2048;
export const BITI_MAXIM_CHEIE_GP = 4096;

/** Cat de lunga poate fi o cheie lipita in panou (PEM): aceeasi masura ca in `config.ts`, de unde se ia. */
export const LUNGIME_MAXIMA_PEM = LUNGIME_MAXIMA_PEM_GP;

/** Separatorul din sirul semnat. ⚠ Nicio valoare trimisa de noi nu are voie sa-l contina (vezi `cerere.ts`). */
export const SEPARATOR_GP = "|";

/** Sirul de semnat: valorile unite cu `|`, ca octeti. Un text intra in UTF-8; octetii primiti intra neschimbati. */
export function sirulDeSemnatGp(valori: readonly (string | Uint8Array)[]): Buffer {
  const bucati: Buffer[] = [];
  valori.forEach((v, i) => {
    if (i > 0) bucati.push(Buffer.from(SEPARATOR_GP, "ascii"));
    bucati.push(typeof v === "string" ? Buffer.from(v, "utf8") : Buffer.from(v));
  });
  return Buffer.concat(bucati);
}

/** Semnatura (base64) a sirului, cu cheia privata a magazinului. */
export function semneazaGp(sir: Uint8Array, cheiePrivata: KeyObject): string {
  return sign("sha1", sir, cheiePrivata).toString("base64");
}

/** Base64 strict: numai alfabetul standard, `=` doar la capat, lungime multiplu de 4. */
const BASE64_STRICT = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Cati octeti are modulul cheii (semnatura RSA are exact atatia). `null` = nu e o cheie RSA citibila. */
function octetiModul(cheie: KeyObject): number | null {
  try {
    if (cheie.asymmetricKeyType !== "rsa") return null;
    const biti = cheie.asymmetricKeyDetails?.modulusLength;
    return typeof biti === "number" && biti > 0 ? Math.ceil(biti / 8) : null;
  } catch {
    return null;
  }
}

/**
 * Se verifica semnatura (base64) a sirului cu cheia publica? Numai `true` inseamna da. Semnatura trebuie sa fie base64
 * strict si sa aiba exact lungimea modulului: una taiata ori cu octeti in plus nu ajunge la verificare.
 */
export function semnaturaSeVerificaGp(sir: Uint8Array, semnatura: string, cheiePublica: KeyObject): boolean {
  if (typeof semnatura !== "string" || semnatura.length === 0 || semnatura.length > 2_000) return false;
  if (!BASE64_STRICT.test(semnatura)) return false;
  const lungime = octetiModul(cheiePublica);
  if (lungime === null) return false;
  const octeti = Buffer.from(semnatura, "base64");
  if (octeti.length !== lungime) return false;
  try {
    return verify("sha1", sir, cheiePublica, octeti) === true;
  } catch {
    return false;
  }
}

/* ─── Cheile ──────────────────────────────────────────────────────────────── */

/**
 * De ce nu se poate folosi o cheie privata:
 *
 *   lipsa    nimic scris
 *   format   nu e o cheie privata PEM (alt fisier, text rupt, cheia publica pusa in locul ei)
 *   parola   cheia e criptata, iar parola data nu o deschide (ori lipseste)
 *   tip      nu e o cheie RSA
 *   marime   RSA, dar cu alt numar de biti decat 2048-4096
 *   parola_ori_format
 *            cheia e criptata si nu se poate citi: ori fisierul nu e intreg (ori e stricat), ori parola e gresita (o
 *            parola gresita trece uneori de umplutura, cam una din 250, iar atunci OpenSSL nu spune „bad decrypt”).
 *            Nu se poate spune care.
 */
export type MotivCheiePrivataGp = "lipsa" | "format" | "parola" | "parola_ori_format" | "tip" | "marime";

export type CheiePrivataGp =
  | { ok: true; cheie: KeyObject; biti: number }
  | { ok: false; motiv: MotivCheiePrivataGp };

const ANTET_CHEIE_PRIVATA = /-----BEGIN (?:ENCRYPTED |RSA )?PRIVATE KEY-----/;
/** O cheie criptata: PKCS#8 (`ENCRYPTED PRIVATE KEY`) ori „traditionala”, cu antetul `Proc-Type: 4,ENCRYPTED`. */
const CHEIE_CRIPTATA = /-----BEGIN ENCRYPTED PRIVATE KEY-----|^Proc-Type:[ \t]*4,[ \t]*ENCRYPTED[ \t]*\r?$/m;

/**
 * Deschide cheia privata a magazinului (fisierul `gpwebpay-pvk.key` din portalul GP webpay, PEM, criptat cu parola).
 * Primeste si o cheie necriptata (atunci parola nu conteaza). Nu arunca.
 */
export function deschideCheiaPrivataGp(pem: string, parola: string): CheiePrivataGp {
  const text = typeof pem === "string" ? pem.trim() : "";
  if (!text) return { ok: false, motiv: "lipsa" };
  if (text.length > LUNGIME_MAXIMA_PEM || !ANTET_CHEIE_PRIVATA.test(text)) return { ok: false, motiv: "format" };
  let cheie: KeyObject;
  try {
    cheie = createPrivateKey({ key: text, format: "pem", passphrase: typeof parola === "string" ? parola : "" });
  } catch (e) {
    const cod = (e as { code?: unknown } | null)?.code;
    const mesaj = e instanceof Error ? e.message : "";
    /* Parola gresita (`bad decrypt`) ori lipsa pentru o cheie criptata (`interrupted or cancelled`). */
    if (cod === "ERR_OSSL_BAD_DECRYPT" || cod === "ERR_OSSL_CRYPTO_INTERRUPTED_OR_CANCELLED" || /bad decrypt|passphrase|interrupted or cancelled/i.test(mesaj)) {
      return { ok: false, motiv: "parola" };
    }
    /*
     * ⚠ O cheie CRIPTATA care nu se poate citi (`DECODER routines::unsupported`): ori fisierul nu e intreg ori e
     * stricat, ori parola e gresita, dar a trecut de umplutura (cam una din 250 de parole gresite; cheia descifrata
     * e gunoi). Masurat pe 08.12.2026 (Node 24, OpenSSL 3). Un cifru pe care OpenSSL nu-l are da alt cod
     * (`ERR_OSSL_EVP_UNSUPPORTED`) si ramane „format”.
     */
    if (cod === "ERR_OSSL_UNSUPPORTED" && CHEIE_CRIPTATA.test(text)) return { ok: false, motiv: "parola_ori_format" };
    return { ok: false, motiv: "format" };
  }
  if (cheie.asymmetricKeyType !== "rsa") return { ok: false, motiv: "tip" };
  const biti = cheie.asymmetricKeyDetails?.modulusLength ?? 0;
  if (biti < BITI_MINIM_CHEIE_GP || biti > BITI_MAXIM_CHEIE_GP) return { ok: false, motiv: "marime" };
  return { ok: true, cheie, biti };
}

/**
 * De ce nu se poate folosi cheia publica GPE:
 *
 *   lipsa     nimic scris
 *   format    nu e un certificat ori o cheie publica (PEM ori DER in base64)
 *   privata   e o cheie PRIVATA: n-are ce cauta aici (si nu se pastreaza)
 *   tip       nu e RSA
 *   marime    RSA cu alt numar de biti decat 2048-4096
 */
export type MotivCheiePublicaGp = "lipsa" | "format" | "privata" | "tip" | "marime";

export type CertificatGp = {
  subiect: string;
  emitent: string;
  /** Data de la care si pana la care e valabil certificatul, cum le scrie el (GMT). */
  valabilDe: string;
  valabilPana: string;
};

export type CheiePublicaGp =
  | { ok: true; cheie: KeyObject; biti: number; certificat: CertificatGp | null }
  | { ok: false; motiv: MotivCheiePublicaGp };

const ANTET_CERTIFICAT = /-----BEGIN CERTIFICATE-----/;
const ANTET_CHEIE_PUBLICA = /-----BEGIN (?:RSA )?PUBLIC KEY-----/;

function verificaCheiaPublica(cheie: KeyObject, certificat: CertificatGp | null): CheiePublicaGp {
  if (cheie.asymmetricKeyType !== "rsa") return { ok: false, motiv: "tip" };
  const biti = cheie.asymmetricKeyDetails?.modulusLength ?? 0;
  if (biti < BITI_MINIM_CHEIE_GP || biti > BITI_MAXIM_CHEIE_GP) return { ok: false, motiv: "marime" };
  return { ok: true, cheie, biti, certificat };
}

function dinCertificat(c: X509Certificate): CheiePublicaGp {
  const certificat: CertificatGp = {
    subiect: c.subject.replace(/\s+/g, " ").trim().slice(0, 300),
    emitent: c.issuer.replace(/\s+/g, " ").trim().slice(0, 300),
    valabilDe: c.validFrom,
    valabilPana: c.validTo,
  };
  return verificaCheiaPublica(c.publicKey, certificat);
}

/**
 * Citeste cheia publica a GPE, cea cu care se verifica raspunsurile (certificatul `gpe.signing_prod` ori
 * `gpe.signing_test` din portalul GP webpay). Primeste un certificat PEM, o cheie publica PEM ori un certificat DER scris
 * in base64 (fisierul `.cer` binar, adus la text de pagina). Nu arunca.
 *
 * ⚠ VALABILITATEA CERTIFICATULUI NU OPRESTE NIMIC: GPE il foloseste ca purtator al cheii lui publice (4.1.6), nu ca
 * certificat de site. Datele se arata in panou, ca omul sa vada ca a pus fisierul potrivit.
 */
export function citesteCheiaPublicaGpe(text: string): CheiePublicaGp {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return { ok: false, motiv: "lipsa" };
  if (/PRIVATE KEY-----/.test(t)) return { ok: false, motiv: "privata" };
  if (t.length > LUNGIME_MAXIMA_PEM) return { ok: false, motiv: "format" };
  try {
    if (ANTET_CERTIFICAT.test(t)) return dinCertificat(new X509Certificate(t));
    if (ANTET_CHEIE_PUBLICA.test(t)) return verificaCheiaPublica(createPublicKey({ key: t, format: "pem" }), null);
    const fara = t.replace(/\s+/g, "");
    if (!BASE64_STRICT.test(fara)) return { ok: false, motiv: "format" };
    return dinCertificat(new X509Certificate(Buffer.from(fara, "base64")));
  } catch {
    return { ok: false, motiv: "format" };
  }
}

/**
 * Cheia publica data e chiar perechea cheii private a magazinului? Atunci omul a pus fisierul LUI (`gpwebpay-pub.pem`)
 * in locul celui al GPE, iar niciun raspuns al bancii nu s-ar mai verifica. Se compara forma DER a cheilor publice.
 */
export function aceeasiPerecheGp(cheiePrivata: KeyObject, cheiePublica: KeyObject): boolean {
  try {
    const a = createPublicKey(cheiePrivata).export({ type: "spki", format: "der" });
    const b = cheiePublica.export({ type: "spki", format: "der" });
    return Buffer.compare(a, b) === 0;
  } catch {
    return false;
  }
}
