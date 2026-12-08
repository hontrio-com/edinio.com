import { createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/*
 * NUMAI PENTRU PROBE (si pentru simulatorul GP webpay): chei RSA facute la rulare si un certificat X.509 construit pe
 * loc, ca nicio cheie privata sa nu stea scrisa in cod. Nimic de aici nu e al GPE ori al unui magazin.
 */

export type PerecheDeProba = {
  privata: KeyObject;
  publica: KeyObject;
  /** Cheia privata in clar (PKCS#8, PEM). */
  pemClar: string;
  /** Cheia privata criptata cu parola data (PEM); fara parola, aceeasi cu `pemClar`. */
  pemCriptat: string;
};

/**
 * Parolele GRESITE pe care probele le dau cheilor criptate (si parolele cheilor lor, care pentru alta cheie sunt tot
 * gresite). O parola noua intr-o proba se adauga aici.
 *
 * ⚠ O parola gresita trece uneori de umplutura (cam una din 250; masurat pe 08.12.2026): cheia descifrata e gunoi,
 * iar OpenSSL spune „unsupported”, nu „bad decrypt”. Probele cu parole gresite cadeau deci la intamplare (in proba
 * mutatiilor au ascuns sapte mutatii scapate). Acum `perecheDeProba` cripteaza cheia din nou (alta sare, alt IV)
 * pana cand fiecare parola de aici da „bad decrypt”; cazul rar se probeaza anume, cu `parolaCareTreceDeUmplutura`.
 */
export const PAROLE_GRESITE_DE_PROBA: readonly string[] = [
  "", "parola-gresita", "alta-parola", "orice", "orice-parola", "enc.v1.AAAA", "enc.v1.BBBBBBBB",
  "Parola-cheii-de-proba_1x", "Parola-noua-a-cheii_2x", "Parola-de-proba_3x", "Proba-Cheie-2026",
  "Alta-parola-de-proba_2y", "Parola-nascocita-de-poarta_3z",
];

/** Ce cod da OpenSSL cand cheia criptata data nu se deschide cu parola data (`null` = se deschide). */
function codulParolei(pem: string, parola: string): string | null {
  try {
    createPrivateKey({ key: pem, format: "pem", passphrase: parola });
    return null;
  } catch (e) {
    return String((e as { code?: unknown }).code);
  }
}

/**
 * O parola gresita care TRECE de umplutura cheii date: OpenSSL nu spune „bad decrypt”, ci „unsupported”. Se cauta
 * printre `gresita-0`, `gresita-1`, ... (cam una din 250 la AES, mai rar la 3DES).
 */
export function parolaCareTreceDeUmplutura(pem: string): string {
  for (let i = 0; i < 50_000; i++) {
    if (codulParolei(pem, `gresita-${i}`) === "ERR_OSSL_UNSUPPORTED") return `gresita-${i}`;
  }
  throw new Error("nicio parola gresita nu a trecut de umplutura");
}

/** O pereche RSA noua. `forma` = cum se scrie cheia criptata: PKCS#8 cu AES ori PKCS#1 („traditional”) cu 3DES. */
export function perecheDeProba(o: { forma?: "pkcs8" | "pkcs1"; parola?: string; biti?: number } = {}): PerecheDeProba {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: o.biti ?? 2048 });
  const pemClar = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const parola = o.parola;
  if (!parola) return { privata: privateKey, publica: publicKey, pemClar, pemCriptat: pemClar };
  const cripteaza = (p: string): string =>
    o.forma === "pkcs1"
      ? privateKey.export({ type: "pkcs1", format: "pem", cipher: "des-ede3-cbc", passphrase: p }).toString()
      : privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: p }).toString();
  const gresite = PAROLE_GRESITE_DE_PROBA.filter((p) => p !== parola);
  for (let i = 0; i < 50; i++) {
    const pemCriptat = cripteaza(parola);
    if (gresite.every((p) => codulParolei(pemCriptat, p) === "ERR_OSSL_BAD_DECRYPT")) {
      return { privata: privateKey, publica: publicKey, pemClar, pemCriptat };
    }
  }
  throw new Error("cheia de proba nu s-a putut cripta fara o parola gresita care sa treaca de umplutura");
}

const fixe = new Map<string, PerecheDeProba>();

/** Aceeasi pereche la fiecare chemare cu acelasi nume, in aceeasi rulare (o cheie de 2048 de biti se face greu). */
export function perecheFixa(nume: string): PerecheDeProba {
  let p = fixe.get(nume);
  if (!p) {
    p = perecheDeProba();
    fixe.set(nume, p);
  }
  return p;
}

/* ─── DER, cat trebuie pentru un certificat ──────────────────────────────── */

function lungime(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const octeti: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) octeti.unshift(x % 256);
  return Buffer.from([0x80 | octeti.length, ...octeti]);
}

const tlv = (eticheta: number, continut: Buffer): Buffer => Buffer.concat([Buffer.from([eticheta]), lungime(continut.length), continut]);
const secventa = (...parti: Buffer[]): Buffer => tlv(0x30, Buffer.concat(parti));
const multime = (...parti: Buffer[]): Buffer => tlv(0x31, Buffer.concat(parti));
const nul = (): Buffer => Buffer.from([0x05, 0x00]);
const utf8 = (s: string): Buffer => tlv(0x0c, Buffer.from(s, "utf8"));

function oid(punctat: string): Buffer {
  const p = punctat.split(".").map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const bucati = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) bucati.unshift((x & 0x7f) | 0x80);
    out.push(...bucati);
  }
  return tlv(0x06, Buffer.from(out));
}

/** Un INTEGER pozitiv din octeti (fara zerourile de prisos, cu un zero in fata daca primul bit e 1). */
function intreg(octeti: Buffer): Buffer {
  let x = octeti;
  while (x.length > 1 && x[0] === 0 && x[1] < 0x80) x = x.subarray(1);
  if (x[0] & 0x80) x = Buffer.concat([Buffer.from([0]), x]);
  return tlv(0x02, x);
}

/** UTCTime intre 1950 si 2049, GeneralizedTime altfel (RFC 5280, 4.1.2.5). */
function timp(d: Date): Buffer {
  const z = (n: number) => String(n).padStart(2, "0");
  const an = d.getUTCFullYear();
  const rest = `${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  return an >= 1950 && an < 2050 ? tlv(0x17, Buffer.from(`${z(an % 100)}${rest}`, "ascii")) : tlv(0x18, Buffer.from(`${an}${rest}`, "ascii"));
}

const rdn = (id: string, valoare: string): Buffer => multime(secventa(oid(id), utf8(valoare)));
/** Numele (subiect si emitent): partile date (OID punctat, valoare), apoi CN. */
const nume = (cn: string, inainte: ReadonlyArray<readonly [string, string]> = []): Buffer =>
  secventa(...inainte.map(([id, v]) => rdn(id, v)), rdn("2.5.4.3", cn));

/**
 * Un certificat X.509 v3 semnat de el insusi, cu cheia publica data (PEM). `cn` ajunge in subiect si in emitent, cu
 * partile din `inainte` (OID punctat si valoare, ca `C=CZ` ori `O=...`) puse inaintea lui. Ca la certificatul GPE, e
 * numai purtatorul cheii publice.
 */
export function certificatDeProba(privata: KeyObject, publica: KeyObject, o: { cn: string; de?: Date; pana?: Date; inainte?: ReadonlyArray<readonly [string, string]> }): string {
  const algoritm = secventa(oid("1.2.840.113549.1.1.11"), nul());
  const tbs = secventa(
    tlv(0xa0, intreg(Buffer.from([2]))),
    intreg(randomBytes(8)),
    algoritm,
    nume(o.cn, o.inainte),
    secventa(timp(o.de ?? new Date("2025-01-01T00:00:00Z")), timp(o.pana ?? new Date("2035-01-01T00:00:00Z"))),
    nume(o.cn, o.inainte),
    publica.export({ type: "spki", format: "der" }),
  );
  const der = secventa(tbs, algoritm, tlv(0x03, Buffer.concat([Buffer.from([0]), sign("sha256", tbs, privata)])));
  const randuri = der.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${randuri.join("\n")}\n-----END CERTIFICATE-----\n`;
}
