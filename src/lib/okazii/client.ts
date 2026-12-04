/**
 * Clientul API-ului Okazii v2.
 *
 * ═══ CE S-A MASURAT PE VIU, CU O CHEIE ADEVARATA (04.12.2026) ═══
 *
 *   `Authorization: Bearer <cheie>`  -> 200
 *   `Authorization: <cheie>`         -> 403, `{"detail":"Access Denied."}` (application/problem+json)
 *   fara antet                       -> 401, „Full authentication is required to access this resource.”
 *
 * Deci cheia se trimite CU „Bearer ”, iar cele doua coduri de refuz inseamna acelasi lucru pentru noi: cheia nu e
 * buna. Panoul lor arata cheia gata prefixata, iar ghidul lor de integrari cere s-o copiezi „fara «Bearer »”: de
 * aceea `curataCheia` scoate prefixul daca omul l-a lipit odata cu ea.
 *
 * ⚠ Colectiile se cer ca `application/ld+json`: numai asa vine `hydra:view` cu `hydra:next`, adica singurul semn
 * sigur ca mai sunt pagini. Ca `application/json` vine o lista goala de context, fara nicio paginare.
 *
 * ⚠ VERDICTELE, ca la celelalte integrari (`operatii/eroare-furnizor`):
 *   `chei`        401/403: nu mai suna pana nu reconecteaza omul;
 *   `refuz`       400/404/405/409/415/422: ei au spus NU, dovedit; reincercat la fel, raspunde la fel;
 *   `trecatoare`  408/425/429/5xx, timp expirat, retea: nu stim ce s-a intamplat; se reia.
 */

import { logError } from "@/lib/error-logger";
import type {
  OkaziiAdresaRidicare, OkaziiCerereGdl, OkaziiComanda, OkaziiRaspunsGdl, CurierOkazii,
} from "./types";

export const OKAZII_API = "https://api.okazii.ro/v2";
const TIMP_MAXIM_MS = 20_000;
/** Plafonul de pagini pe o citire. 50 × 30 (pagina lor implicita) = 1.500 de comenzi intr-o trecere. */
const PAGINI_MAXIM = 50;

export type VerdictOkazii = "chei" | "refuz" | "trecatoare";

export type RaspunsOkazii<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; verdict: VerdictOkazii; mesaj: string };

/** Scoate „Bearer ” si spatiile, daca omul le-a lipit odata cu cheia. */
export function curataCheia(cheie: string): string {
  return (cheie ?? "").trim().replace(/^bearer\s+/i, "").trim();
}

/** O cheie are macar FORMA uneia de-ale lor? (32 de caractere hexazecimale in cheia data de ei.) */
export function formaCheiiValida(cheie: string): boolean {
  return /^[A-Za-z0-9._-]{16,256}$/.test(curataCheia(cheie));
}

export function verdictDinStatus(status: number): VerdictOkazii {
  if (status === 401 || status === 403) return "chei";
  if (status === 408 || status === 425 || status === 429 || status >= 500 || status === 0) return "trecatoare";
  return "refuz";
}

/**
 * Mesajul lor, cat se poate de limpede, din `application/problem+json` (API Platform): `detail`, `title`, si
 * incalcarile pe campuri (`violations: [{propertyPath, message}]`).
 */
export function mesajDinRaspuns(corp: unknown, status: number): string {
  const c = (corp && typeof corp === "object" ? corp : {}) as Record<string, unknown>;
  const incalcari = Array.isArray(c.violations)
    ? (c.violations as Record<string, unknown>[])
      .map((v) => [v.propertyPath, v.message].filter((x) => typeof x === "string" && x).join(": "))
      .filter(Boolean)
    : [];
  const baza = [c["hydra:description"], c.detail, c.title, c["hydra:title"]]
    .find((x) => typeof x === "string" && x.trim() !== "") as string | undefined;
  const parti = [baza, ...incalcari].filter(Boolean);
  return (parti.length ? parti.join("; ") : `Okazii a răspuns cu codul ${status}.`).slice(0, 500);
}

interface Optiuni {
  metoda?: "GET" | "PUT" | "POST";
  corp?: unknown;
  formular?: FormData;
  accept?: string;
  /** Raspunsul se intoarce ca octeti, nu ca JSON (eticheta PDF). */
  octeti?: boolean;
}

async function cere<T>(cheie: string, cale: string, o: Optiuni = {}): Promise<RaspunsOkazii<T>> {
  const url = cale.startsWith("http") ? cale : `${OKAZII_API}${cale.startsWith("/v2/") ? cale.slice(3) : cale}`;
  /* ⚠ Numai pe domeniul lor: `hydra:next` vine de la ei, iar o adresa straina ar primi cheia in antet. */
  if (!url.startsWith(`${OKAZII_API}/`)) {
    return { ok: false, status: 0, verdict: "refuz", mesaj: "Adresă în afara API-ului Okazii." };
  }
  const antete: Record<string, string> = {
    Authorization: `Bearer ${curataCheia(cheie)}`,
    Accept: o.accept ?? "application/json",
    "User-Agent": "Edinio/1.0 (+https://edinio.com)",
  };
  let corp: BodyInit | undefined;
  if (o.formular) corp = o.formular;
  else if (o.corp !== undefined) {
    antete["Content-Type"] = "application/json";
    corp = JSON.stringify(o.corp);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: o.metoda ?? "GET",
      headers: antete,
      body: corp,
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
      cache: "no-store",
    });
  } catch (e) {
    const mesaj = e instanceof Error && e.name === "TimeoutError"
      ? "Okazii nu a răspuns la timp."
      : "Okazii nu a putut fi contactat.";
    return { ok: false, status: 0, verdict: "trecatoare", mesaj };
  }

  if (o.octeti && res.ok) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return { ok: true, status: res.status, data: buf as unknown as T };
  }

  const textul = await res.text().catch(() => "");
  let json: unknown = null;
  if (textul) {
    try { json = JSON.parse(textul); } catch { json = null; }
  }

  if (!res.ok) {
    return { ok: false, status: res.status, verdict: verdictDinStatus(res.status), mesaj: mesajDinRaspuns(json, res.status) };
  }
  /* ⚠ Un 2xx fara JSON citibil NU e un succes pe care sa-l putem folosi: nu stim ce s-a scris. */
  if (textul && json === null) {
    return { ok: false, status: res.status, verdict: "trecatoare", mesaj: "Okazii a trimis un răspuns care nu se poate citi." };
  }
  return { ok: true, status: res.status, data: json as T };
}

/* ═══════════════════════════════════════════════════════════════════════════
   CHEIA
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Cheia merge? Cel mai ieftin apel care cere autentificare: lista curierilor.
 *
 * ⚠ Raspunsul e lista VIE de curieri; o tinem si o folosim la AWB, fiindca e mai noua decat specificatia (pe viu
 * are `ups`, specificatia nu).
 */
export async function verificaCheia(cheie: string): Promise<RaspunsOkazii<string[]>> {
  const r = await cere<{ identifier?: string }[]>(cheie, "/bid_awb_couriers");
  if (!r.ok) return r;
  const lista = Array.isArray(r.data) ? r.data.map((x) => String(x?.identifier ?? "")).filter(Boolean) : [];
  return { ok: true, status: r.status, data: lista };
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface FiltruComenzi {
  /** `Y-m-d`. Filtrele lor sunt pe ZI, nu pe ora: de aici suprapunerea de o zi din `sync.ts`. */
  updated_from?: string;
  date_from?: string;
  date_to?: string;
}

export interface PaginaComenzi {
  comenzi: OkaziiComanda[];
  /** `false` cand s-a atins plafonul de pagini: atunci marcajul NU avanseaza. */
  complet: boolean;
}

/** Toate comenzile din filtru, pagina cu pagina, dupa `hydra:next`. */
export async function citesteComenzile(cheie: string, filtru: FiltruComenzi): Promise<RaspunsOkazii<PaginaComenzi>> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filtru)) if (v) q.set(k, v);
  let cale: string | null = `/export_orders${q.toString() ? `?${q}` : ""}`;
  const comenzi: OkaziiComanda[] = [];
  const vazute = new Set<string>();
  let ultimStatus = 200;

  for (let i = 0; i < PAGINI_MAXIM && cale; i++) {
    /* ⚠ Aceeasi pagina de doua ori ar fi o bucla fara sfarsit: se opreste si se spune ca citirea e incompleta. */
    if (vazute.has(cale)) return { ok: true, status: ultimStatus, data: { comenzi, complet: false } };
    vazute.add(cale);
    const r: RaspunsOkazii<Record<string, unknown>> = await cere<Record<string, unknown>>(cheie, cale, { accept: "application/ld+json" });
    if (!r.ok) return r;
    ultimStatus = r.status;
    const membri = Array.isArray(r.data["hydra:member"]) ? (r.data["hydra:member"] as OkaziiComanda[]) : [];
    comenzi.push(...membri);
    const vedere = (r.data["hydra:view"] ?? {}) as Record<string, unknown>;
    const urmatoarea = typeof vedere["hydra:next"] === "string" ? (vedere["hydra:next"] as string) : null;
    cale = urmatoarea;
  }
  return { ok: true, status: ultimStatus, data: { comenzi, complet: cale === null } };
}

export async function citesteComanda(cheie: string, id: number): Promise<RaspunsOkazii<OkaziiComanda>> {
  return cere<OkaziiComanda>(cheie, `/export_orders/${encodeURIComponent(String(id))}`);
}

/* ═══════════════════════════════════════════════════════════════════════════
   AWB, FACTURA, LIVRAREA PRIN OKAZII
   ═══════════════════════════════════════════════════════════════════════════ */

/** AWB-ul curierului propriu, pe toata comanda (`PUT /order_awbs/{orderid}`). */
export async function trimiteAwbComanda(
  cheie: string, orderId: number, courier: CurierOkazii | string, awb: string,
): Promise<RaspunsOkazii<{ orderid?: number; courier?: string; awb?: string }>> {
  return cere(cheie, `/order_awbs/${encodeURIComponent(String(orderId))}`, {
    metoda: "PUT", corp: { courier, awb },
  });
}

/** AWB-ul pe o singura linie (`PUT /bid_awbs/{bidid}`), cand liniile pleaca in colete diferite. */
export async function trimiteAwbLinie(
  cheie: string, bidId: number, courier: CurierOkazii | string, awb: string,
): Promise<RaspunsOkazii<{ bidid?: number; courier?: string; awb?: string }>> {
  return cere(cheie, `/bid_awbs/${encodeURIComponent(String(bidId))}`, { metoda: "PUT", corp: { courier, awb } });
}

export async function citesteAwbComanda(cheie: string, orderId: number): Promise<RaspunsOkazii<{ courier?: string; awb?: string }>> {
  return cere(cheie, `/order_awbs/${encodeURIComponent(String(orderId))}`);
}

/**
 * Factura comenzii (`POST /export_order_invoices/{orderid}`, multipart, campul `file`).
 *
 * ⚠ Se trimit OCTETII unui PDF verificat de apelant (`%PDF-`), niciodata o adresa: o adresa care cere logare
 * raspunde 200 cu pagina de login, iar la ei ar fi ajuns o pagina HTML drept document fiscal.
 */
export async function urcaFactura(
  cheie: string, orderId: number, pdf: Uint8Array, numeFisier: string,
): Promise<RaspunsOkazii<{ orderid?: number; dateSent?: string }>> {
  const f = new FormData();
  const copie = new Uint8Array(pdf.byteLength);
  copie.set(pdf);
  f.append("file", new Blob([copie.buffer], { type: "application/pdf" }), numeFisier);
  return cere(cheie, `/export_order_invoices/${encodeURIComponent(String(orderId))}`, { metoda: "POST", formular: f });
}

export async function citesteFactura(cheie: string, orderId: number): Promise<RaspunsOkazii<{ orderid?: number; dateSent?: string }>> {
  return cere(cheie, `/export_order_invoices/${encodeURIComponent(String(orderId))}`);
}

/** AWB facut de Okazii, prin contractul lor de curierat (`POST /order_awb_gdls`). */
export async function creeazaAwbOkazii(cheie: string, cerere: OkaziiCerereGdl): Promise<RaspunsOkazii<OkaziiRaspunsGdl>> {
  return cere(cheie, "/order_awb_gdls", { metoda: "POST", corp: cerere });
}

export async function citesteAwbOkazii(cheie: string, cod: string): Promise<RaspunsOkazii<OkaziiRaspunsGdl>> {
  return cere(cheie, `/order_awb_gdls/${encodeURIComponent(cod)}`);
}

/**
 * Eticheta AWB-ului facut prin Okazii.
 *
 * ⚠ Specificatia descrie raspunsul ca un obiect GOL (`OrderAwbGdlPdf-read` n-are niciun camp), deci forma reala nu
 * se stie din documentatie. Se cere ca PDF si se primeste ce vine: apelantul verifica antetul `%PDF-` si, daca nu e
 * PDF, nu pastreaza nimic.
 */
export async function descarcaEtichetaOkazii(cheie: string, cod: string): Promise<RaspunsOkazii<Uint8Array>> {
  return cere<Uint8Array>(cheie, `/order_awb_gdl_pdfs/${encodeURIComponent(cod)}`, {
    accept: "application/pdf, application/json;q=0.5", octeti: true,
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   ADRESA DE RIDICARE SI NOMENCLATOARELE
   ═══════════════════════════════════════════════════════════════════════════ */

export async function citesteAdresaRidicare(cheie: string): Promise<RaspunsOkazii<OkaziiAdresaRidicare>> {
  return cere(cheie, "/seller_pickup_addresses/me");
}

export async function salveazaAdresaRidicare(
  cheie: string, adresa: OkaziiAdresaRidicare,
): Promise<RaspunsOkazii<OkaziiAdresaRidicare>> {
  return cere(cheie, "/seller_pickup_addresses/me", { metoda: "PUT", corp: { ...adresa, id: "me" } });
}

export async function citesteJudetele(cheie: string): Promise<RaspunsOkazii<{ code: string; name: string }[]>> {
  return cere(cheie, "/counties");
}

/** Jurnalul unei cereri refuzate, fara cheie si fara date personale. */
export async function noteazaRefuzul(
  businessId: string, actiune: string, r: { status: number; verdict: VerdictOkazii; mesaj: string }, detalii?: Record<string, unknown>,
): Promise<void> {
  await logError({
    action: `okazii.${actiune}`,
    message: `Okazii (${r.status}, ${r.verdict}): ${r.mesaj}`,
    details: detalii,
    businessId,
    severity: r.verdict === "trecatoare" ? "warning" : "error",
  });
}
