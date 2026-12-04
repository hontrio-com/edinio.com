/**
 * Clientul API-ului BaseLinker: `POST https://api.baselinker.com/connector.php`, antetul `X-BLToken`, formular cu
 * `method` si `parameters` (JSON).
 *
 * ═══ ⚠ HTTP 200 NU INSEAMNA SUCCES ═══
 *
 * Masurat pe 04.12.2026: tokenul gresit raspunde `200 {"status":"ERROR","error_code":"ERROR_BAD_TOKEN",...}`, iar
 * metoda necunoscuta `200 {"status":"ERROR","error_code":"ERROR_UNKNOWN_METHOD",...}`. Verdictul se citeste din corp.
 *
 * ═══ VERDICTELE (ca la celelalte integrari) ═══
 *   `chei`        tokenul refuzat sau contul blocat: nu mai suna pana nu reconecteaza omul;
 *   `trecatoare`  limita de cereri, retea, timp expirat, 5xx, raspuns necitibil: nu stim, se reia;
 *   `refuz`       orice alt `ERROR`: au spus NU.
 *
 * ⚠ LIMITA LOR E 100 DE CERERI PE MINUT, PE CONT. Aici se tine o socoteala pe proces (`LIMITE_BASELINKER`
 * `cereriPeMinutNoi`), ca un cron sa nu manance tot minutul si sa lase ecranele omului fara raspuns.
 */

import { createHash } from "node:crypto";
import {
  LIMITE_BASELINKER, type CatalogBL, type ColetBL, type ComandaBL, type DepozitBL, type EvenimentJurnalBL,
  type FacturaBL, type ProdusListaBL, type StareBL, type StocProdusBL, type SurseBL,
} from "./types";

export const BASELINKER_API = "https://api.baselinker.com/connector.php";
const TIMP_MAXIM_MS = 25_000;

export type VerdictBL = "chei" | "refuz" | "trecatoare";

export type RaspunsBL<T> =
  | { ok: true; data: T }
  | { ok: false; verdict: VerdictBL; mesaj: string; cod: string | null };

const CODURI_CHEI = new Set(["ERROR_BAD_TOKEN", "ERROR_USER_ACCOUNT_BLOCKED", "ERROR_ACCOUNT_BLOCKED", "ERROR_TOKEN_EXPIRED"]);

/** Verdictul unei erori de-a lor, dupa cod si mesaj. */
export function verdictDinEroare(cod: string | null | undefined, mesaj: string | null | undefined): VerdictBL {
  const c = String(cod ?? "").toUpperCase();
  const m = String(mesaj ?? "");
  /*
   * ⚠ LIMITA INAINTEA CHEII: un cont blocat pentru ca a depasit cota se deblocheaza singur; luat drept token refuzat,
   * ar fi oprit integrarea pana la o reconectare de care nu era nevoie. Tiparul e ingust dinadins: un refuz de
   * validare care pomeneste o „limita” de lungime nu e trecator, si reluat ar fi cazut la nesfarsit.
   */
  if (/LIMIT_EXCEEDED|TOO_MANY/.test(c) || /query limit|request limit|limit exceeded|too many requests|try again later|blocked until/i.test(m)) {
    return "trecatoare";
  }
  if (CODURI_CHEI.has(c) || /TOKEN/.test(c)) return "chei";
  return "refuz";
}

/* ── Socoteala cererilor, pe token (amprenta), in procesul curent ── */
const cereri = new Map<string, number[]>();
function amprenta(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}
export function maiAvemCereri(token: string, acum = Date.now(), limita: number = LIMITE_BASELINKER.cereriPeMinutNoi): boolean {
  const a = amprenta(token);
  const lista = (cereri.get(a) ?? []).filter((t) => acum - t < 60_000);
  cereri.set(a, lista);
  return lista.length < limita;
}
function noteaza(token: string): void {
  const a = amprenta(token);
  const lista = cereri.get(a) ?? [];
  lista.push(Date.now());
  cereri.set(a, lista);
}

export async function cere<T = Record<string, unknown>>(token: string, metoda: string, parametri: Record<string, unknown> = {}): Promise<RaspunsBL<T>> {
  if (!maiAvemCereri(token)) {
    return { ok: false, verdict: "trecatoare", cod: "LIMITA_LOCALA", mesaj: "Am atins limita de cereri pe minut pentru contul BaseLinker; se reia peste un minut." };
  }
  noteaza(token);
  const corp = new URLSearchParams({ method: metoda, parameters: JSON.stringify(parametri) });
  let res: Response;
  try {
    res = await fetch(BASELINKER_API, {
      method: "POST",
      headers: {
        "X-BLToken": token,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": "Edinio/1.0 (+https://edinio.com)",
      },
      body: corp.toString(),
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
      cache: "no-store",
    });
  } catch (e) {
    return {
      ok: false, verdict: "trecatoare", cod: null,
      mesaj: e instanceof Error && e.name === "TimeoutError" ? "BaseLinker nu a răspuns la timp." : "BaseLinker nu a putut fi contactat.",
    };
  }
  const text = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try { json = text ? (JSON.parse(text) as Record<string, unknown>) : null; } catch { json = null; }
  if (res.status === 429 || res.status >= 500) return { ok: false, verdict: "trecatoare", cod: `HTTP_${res.status}`, mesaj: `BaseLinker a răspuns cu codul ${res.status}.` };
  if (!json) return { ok: false, verdict: "trecatoare", cod: null, mesaj: "BaseLinker a trimis un răspuns care nu se poate citi." };
  if (json.status !== "SUCCESS") {
    const cod = typeof json.error_code === "string" ? json.error_code : null;
    const mesaj = typeof json.error_message === "string" && json.error_message.trim() ? json.error_message.trim().slice(0, 500) : "BaseLinker a refuzat cererea.";
    return { ok: false, verdict: verdictDinEroare(cod, mesaj), cod, mesaj };
  }
  return { ok: true, data: json as T };
}

/* ═══════════════════════════════════════════════════════════════════════════
   METODELE FOLOSITE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Valorile unui obiect pe chei (`products`, `sources`), oricum ar veni. */
export function valori<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v && typeof v === "object") return Object.values(v as Record<string, T>);
  return [];
}

export async function cataloagele(token: string): Promise<RaspunsBL<CatalogBL[]>> {
  const r = await cere<{ inventories?: unknown }>(token, "getInventories");
  return r.ok ? { ok: true, data: valori<CatalogBL>(r.data.inventories) } : r;
}

export async function depozitele(token: string): Promise<RaspunsBL<DepozitBL[]>> {
  const r = await cere<{ warehouses?: unknown }>(token, "getInventoryWarehouses");
  return r.ok ? { ok: true, data: valori<DepozitBL>(r.data.warehouses) } : r;
}

export async function sursele(token: string): Promise<RaspunsBL<SurseBL>> {
  const r = await cere<{ sources?: unknown }>(token, "getOrderSources");
  if (!r.ok) return r;
  const s = r.data.sources && typeof r.data.sources === "object" && !Array.isArray(r.data.sources) ? (r.data.sources as SurseBL) : {};
  return { ok: true, data: s };
}

export async function starile(token: string): Promise<RaspunsBL<StareBL[]>> {
  const r = await cere<{ statuses?: unknown }>(token, "getOrderStatusList");
  return r.ok ? { ok: true, data: valori<StareBL>(r.data.statuses) } : r;
}

/** O pagina din lista produselor catalogului, cu variantele (ca produse cu `parent_id`). */
export async function paginaProduse(token: string, inventoryId: number, pagina: number): Promise<RaspunsBL<ProdusListaBL[]>> {
  const r = await cere<{ products?: unknown }>(token, "getInventoryProductsList", { inventory_id: inventoryId, page: pagina, include_variants: true });
  return r.ok ? { ok: true, data: valori<ProdusListaBL>(r.data.products) } : r;
}

/** Articolele catalogului cu un anumit cod (SKU, EAN sau id), cu variantele lor: legarea de mana. */
export async function cautaProduse(
  token: string, inventoryId: number, filtru: { filter_sku?: string; filter_ean?: string; filter_id?: number },
): Promise<RaspunsBL<ProdusListaBL[]>> {
  const r = await cere<{ products?: unknown }>(token, "getInventoryProductsList", { inventory_id: inventoryId, include_variants: true, ...filtru });
  return r.ok ? { ok: true, data: valori<ProdusListaBL>(r.data.products) } : r;
}

export async function paginaStoc(token: string, inventoryId: number, pagina: number): Promise<RaspunsBL<StocProdusBL[]>> {
  const r = await cere<{ products?: unknown }>(token, "getInventoryProductsStock", { inventory_id: inventoryId, page: pagina });
  return r.ok ? { ok: true, data: valori<StocProdusBL>(r.data.products) } : r;
}

export async function adaugaComanda(token: string, parametri: Record<string, unknown>): Promise<RaspunsBL<{ order_id: number }>> {
  const r = await cere<{ order_id?: unknown }>(token, "addOrder", parametri);
  if (!r.ok) return r;
  const id = Number(r.data.order_id);
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, verdict: "trecatoare", cod: null, mesaj: "BaseLinker a confirmat, dar fără numărul comenzii." };
  return { ok: true, data: { order_id: id } };
}

export async function comenzile(token: string, filtru: Record<string, unknown>): Promise<RaspunsBL<ComandaBL[]>> {
  const r = await cere<{ orders?: unknown }>(token, "getOrders", filtru);
  return r.ok ? { ok: true, data: valori<ComandaBL>(r.data.orders) } : r;
}

export async function comanda(token: string, orderId: number): Promise<RaspunsBL<ComandaBL | null>> {
  const r = await comenzile(token, { order_id: orderId, get_unconfirmed_orders: true });
  return r.ok ? { ok: true, data: r.data.find((o) => Number(o.order_id) === orderId) ?? null } : r;
}

export async function schimbaStarea(token: string, orderId: number, statusId: number): Promise<RaspunsBL<true>> {
  const r = await cere(token, "setOrderStatus", { order_id: orderId, status_id: statusId });
  return r.ok ? { ok: true, data: true } : r;
}

export async function coletele(token: string, orderId: number): Promise<RaspunsBL<ColetBL[]>> {
  const r = await cere<{ packages?: unknown }>(token, "getOrderPackages", { order_id: orderId });
  return r.ok ? { ok: true, data: valori<ColetBL>(r.data.packages) } : r;
}

export async function facturile(token: string, orderId: number): Promise<RaspunsBL<FacturaBL[]>> {
  const r = await cere<{ invoices?: unknown }>(token, "getInvoices", { order_id: orderId });
  return r.ok ? { ok: true, data: valori<FacturaBL>(r.data.invoices) } : r;
}

/** PDF-ul facturii: „data:<base64>” la ei; aici, octetii. */
export async function fisierulFacturii(token: string, invoiceId: number): Promise<RaspunsBL<{ octeti: Buffer; numar: string | null }>> {
  const r = await cere<{ invoice?: unknown; invoice_number?: unknown }>(token, "getInvoiceFile", { invoice_id: invoiceId, get_external: true });
  if (!r.ok) return r;
  const brut = typeof r.data.invoice === "string" ? r.data.invoice : "";
  const b64 = brut.startsWith("data:") ? brut.slice(brut.indexOf(",") >= 0 ? brut.indexOf(",") + 1 : 5) : brut;
  const octeti = Buffer.from(b64, "base64");
  if (octeti.byteLength === 0) return { ok: false, verdict: "refuz", cod: null, mesaj: "Factura nu are fișier la BaseLinker." };
  return { ok: true, data: { octeti, numar: typeof r.data.invoice_number === "string" ? r.data.invoice_number : null } };
}

export async function jurnalul(token: string, ultimulId: number | undefined, tipuri: number[]): Promise<RaspunsBL<EvenimentJurnalBL[]>> {
  const r = await cere<{ logs?: unknown }>(token, "getJournalList", { ...(ultimulId ? { last_log_id: ultimulId } : {}), logs_types: tipuri });
  return r.ok ? { ok: true, data: valori<EvenimentJurnalBL>(r.data.logs) } : r;
}
