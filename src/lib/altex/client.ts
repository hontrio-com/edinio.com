/**
 * Clientul API-ului Altex Marketplace v2.0.
 *
 * ═══ AUTENTIFICAREA ═══
 *
 * Fiecare cerere poarta `X-Request-Public-Key` si `X-Request-Signature` (vezi `semnatura.ts`). Semnatura se face pe
 * EXACT parametrii care pleaca: interogarea (GET/DELETE), corpul JSON (PUT/POST) sau campurile formularului fara
 * fisiere (incarcarile de PDF). De aceea fiecare forma are un singur loc unde se construieste si se semneaza.
 *
 * ⚠ ZIUA DIN SEMNATURA e in UTC (`ddmm`). La miezul noptii UTC, o cerere semnata cu o clipa inainte si primita dupa
 * poate fi refuzata: un 401 venit in primele secunde ale zilei se reincearca o data, cu semnatura noua.
 *
 * ═══ VERDICTELE (ca la celelalte integrari) ═══
 *   `chei`        401/403: nu mai suna pana nu reconecteaza omul;
 *   `refuz`       400/404/405/409/415/422, sau `status: "error"` intr-un 2xx: au spus NU;
 *   `trecatoare`  408/425/429/5xx, timp expirat, retea: nu stim; se reia.
 */

import { caLaEi, httpBuildQuery, numereCaInPhp, semnatura } from "./semnatura";
import type {
  AtributAltex, CategorieAltex, ComandaAltex, CurierAltex, LocatieAltex, OfertaAltex, PaginaAltex, PlicAltex,
  ProdusAltex, RandListaComenziAltex, ReturAltex, SetAtributeAltex,
} from "./types";

export const ALTEX_API = "https://marketplace.altex.ro/v2.0";
const TIMP_MAXIM_MS = 25_000;
const PAGINI_MAXIM = 40;

export interface CheiAltex {
  publica: string;
  privata: string;
}

export type VerdictAltex = "chei" | "refuz" | "trecatoare";

export type RaspunsAltex<T> =
  | { ok: true; status: number; data: T; mesaj: string }
  | { ok: false; status: number; verdict: VerdictAltex; mesaj: string };

export function verdictDinStatus(status: number): VerdictAltex {
  if (status === 401 || status === 403) return "chei";
  if (status === 408 || status === 425 || status === 429 || status >= 500 || status === 0) return "trecatoare";
  return "refuz";
}

/** Mesajul lor: `message` e o lista de siruri sau un obiect pe campuri (validare Symfony). */
export function mesajAltex(corp: unknown, status: number): string {
  const m = (corp && typeof corp === "object" ? (corp as Record<string, unknown>).message : null) ?? null;
  const parti: string[] = [];
  const umbla = (v: unknown, cheie?: string) => {
    if (typeof v === "string" && v.trim()) parti.push(cheie ? `${cheie}: ${v.trim()}` : v.trim());
    else if (Array.isArray(v)) v.forEach((x) => umbla(x, cheie));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) umbla(x, cheie ? `${cheie}.${k}` : k);
  };
  umbla(m);
  return (parti.length ? [...new Set(parti)].join("; ") : `Altex a răspuns cu codul ${status}.`).slice(0, 800);
}

/** Lista din `data.items`, oricum ar veni (tablou sau obiect pe id). */
export function elementele<T>(p: PaginaAltex<T> | null | undefined): T[] {
  const i = p?.items;
  if (Array.isArray(i)) return i;
  if (i && typeof i === "object") return Object.values(i);
  return [];
}

type Corp =
  | { fel: "nimic" }
  | { fel: "json"; valoare: unknown }
  | { fel: "formular"; campuri: [string, string][]; fisier?: { camp: string; octeti: Uint8Array; nume: string; tip: string } };

/** Interogarea pentru GET, construita ca `http_build_query` (aceeasi codare ca semnatura), cu `&`. */
export function interogare(parametri: Record<string, unknown> | undefined): string {
  if (!parametri) return "";
  return httpBuildQuery(caLaEi(parametri), "&");
}

/** Campurile formularului ca obiectul pe care il vede PHP in `$_POST` (`a[0]` devine lista). Pentru semnatura. */
export function campuriCaObiect(campuri: [string, string][]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [cheie, valoare] of campuri) {
    const m = cheie.match(/^([^[\]]+)\[(\d*)\]$/);
    if (!m) { out[cheie] = valoare; continue; }
    const lista = (Array.isArray(out[m[1]]) ? out[m[1]] : (out[m[1]] = [])) as string[];
    if (m[2] === "") lista.push(valoare);
    else lista[Number(m[2])] = valoare;
  }
  return out;
}

async function cere<T>(
  chei: CheiAltex, metoda: "GET" | "POST" | "PUT" | "DELETE", cale: string,
  optiuni: { parametri?: Record<string, unknown>; corp?: Corp } = {}, aDouaOara = false,
): Promise<RaspunsAltex<T>> {
  const q = interogare(optiuni.parametri);
  const url = `${ALTEX_API}${cale}${q ? `?${q}` : ""}`;
  const corp = optiuni.corp ?? { fel: "nimic" };
  const acum = new Date();

  let deSemnat: unknown = optiuni.parametri ? caLaEi(optiuni.parametri) : {};
  let body: BodyInit | undefined;
  const antete: Record<string, string> = {
    Accept: "application/json",
    "X-Request-Public-Key": chei.publica,
    "User-Agent": "Edinio/1.0 (+https://edinio.com)",
  };
  if (corp.fel === "json") {
    /* ⚠ Se semneaza CHIAR valoarea care pleaca, adusa la forma PHP (numere, null-uri, ordinea cheilor). */
    const valoare = caLaEi(numereCaInPhp(corp.valoare));
    deSemnat = valoare;
    body = JSON.stringify(valoare);
    antete["Content-Type"] = "application/json";
  } else if (corp.fel === "formular") {
    deSemnat = campuriCaObiect(corp.campuri);
    const f = new FormData();
    for (const [k, v] of corp.campuri) f.append(k, v);
    if (corp.fisier) {
      const copie = new Uint8Array(corp.fisier.octeti.byteLength);
      copie.set(corp.fisier.octeti);
      f.append(corp.fisier.camp, new Blob([copie.buffer], { type: corp.fisier.tip }), corp.fisier.nume);
    }
    body = f;
  }
  antete["X-Request-Signature"] = semnatura(chei.publica, chei.privata, deSemnat, acum);

  let res: Response;
  try {
    res = await fetch(url, { method: metoda, headers: antete, body, signal: AbortSignal.timeout(TIMP_MAXIM_MS), cache: "no-store" });
  } catch (e) {
    return {
      ok: false, status: 0, verdict: "trecatoare",
      mesaj: e instanceof Error && e.name === "TimeoutError" ? "Altex nu a răspuns la timp." : "Altex nu a putut fi contactat.",
    };
  }
  const text = await res.text().catch(() => "");
  let json: PlicAltex<T> | null = null;
  try { json = text ? (JSON.parse(text) as PlicAltex<T>) : null; } catch { json = null; }

  /* ⚠ Trecerea de miezul noptii UTC: semnatura facuta „ieri” e refuzata „azi”. Se reincearca o singura data. */
  if (res.status === 401 && !aDouaOara && acum.getUTCHours() === 23 && acum.getUTCMinutes() === 59) {
    return cere<T>(chei, metoda, cale, optiuni, true);
  }
  if (!res.ok) return { ok: false, status: res.status, verdict: verdictDinStatus(res.status), mesaj: mesajAltex(json, res.status) };
  if (!json) return { ok: false, status: res.status, verdict: "trecatoare", mesaj: "Altex a trimis un răspuns care nu se poate citi." };
  if (json.status === "error") return { ok: false, status: res.status, verdict: "refuz", mesaj: mesajAltex(json, res.status) };
  return { ok: true, status: res.status, data: json.data as T, mesaj: mesajAltex(json, res.status) };
}

/** Toate paginile unei liste, pana la plafon. `complet: false` cand s-a oprit la plafon. */
async function toatePaginile<T>(
  chei: CheiAltex, cale: string, parametri: Record<string, unknown> = {}, maxPagini = PAGINI_MAXIM,
): Promise<RaspunsAltex<{ items: T[]; complet: boolean }>> {
  const items: T[] = [];
  let ultim = 200;
  for (let pagina = 1; pagina <= maxPagini; pagina++) {
    const r = await cere<PaginaAltex<T>>(chei, "GET", cale, { parametri: { ...parametri, page_nr: pagina, items_per_page: 100 } });
    if (!r.ok) return r;
    ultim = r.status;
    const bucata = elementele(r.data);
    items.push(...bucata);
    const total = Number(r.data?.total_pages);
    if (bucata.length === 0 || (Number.isFinite(total) && pagina >= total) || bucata.length < 100) {
      return { ok: true, status: ultim, data: { items, complet: true }, mesaj: "" };
    }
  }
  return { ok: true, status: ultim, data: { items, complet: false }, mesaj: "" };
}

/* ═══════════════════════════════════════════════════════════════════════════
   NOMENCLATOARE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Cheile merg? Cea mai ieftina cerere autentificata: prima pagina de curieri. */
export async function verificaCheileAltex(chei: CheiAltex): Promise<RaspunsAltex<PaginaAltex<CurierAltex>>> {
  return cere(chei, "GET", "/sales/courier/");
}

export const categoriileAltex = (chei: CheiAltex) => toatePaginile<CategorieAltex>(chei, "/catalog/category/");
export const categoriaAltex = (chei: CheiAltex, id: number) => cere<CategorieAltex>(chei, "GET", `/catalog/category/${Math.floor(id)}/`);
export const seturileAltex = (chei: CheiAltex) => toatePaginile<SetAtributeAltex>(chei, "/catalog/sets/");
export const atributeleSetului = (chei: CheiAltex, setId: number) => toatePaginile<AtributAltex>(chei, `/catalog/sets/${Math.floor(setId)}/attributes/`);
export const curieriiAltex = (chei: CheiAltex) => toatePaginile<CurierAltex>(chei, "/sales/courier/", {}, 5);
export const locatiileAltex = (chei: CheiAltex) => toatePaginile<LocatieAltex>(chei, "/sales/location/", {}, 5);

/* ═══════════════════════════════════════════════════════════════════════════
   PRODUSE SI OFERTE
   ═══════════════════════════════════════════════════════════════════════════ */

export async function produseleAltex(chei: CheiAltex, filtru: { product_ids?: string[]; eans?: string[]; approval_status?: number }) {
  return toatePaginile<ProdusAltex>(chei, "/catalog/product/", filtru, 10);
}

/** `POST /catalog/product/`: produse noi (cu oferta lor), pana la cateva odata, cheiate „0”, „1”... */
export async function adaugaProduse(chei: CheiAltex, produse: Record<string, unknown>[]) {
  const corp: Record<string, unknown> = {};
  produse.forEach((p, i) => { corp[String(i)] = p; });
  return cere<{ product?: unknown; offer?: unknown; stock?: unknown }>(chei, "POST", "/catalog/product/", { corp: { fel: "json", valoare: corp } });
}

export const actualizeazaProdus = (chei: CheiAltex, productId: string, petic: Record<string, unknown>) =>
  cere<unknown>(chei, "PUT", `/catalog/product/${encodeURIComponent(productId)}/`, { corp: { fel: "json", valoare: petic } });

export const actualizeazaImagini = (chei: CheiAltex, productId: string, imagini: Record<string, string>) =>
  cere<unknown>(chei, "PUT", `/catalog/product/${encodeURIComponent(productId)}/image/`, { corp: { fel: "json", valoare: { images: imagini } } });

/** Oferta pe un produs care EXISTA deja la Altex (al altcuiva, sau al nostru fara oferta). */
export const adaugaOferta = (chei: CheiAltex, productId: string, oferta: Record<string, unknown>) =>
  cere<unknown>(chei, "POST", `/catalog/product/${encodeURIComponent(productId)}/offer/`, { corp: { fel: "json", valoare: oferta } });

/** `PUT /catalog/offer/`: mai multe oferte odata, cheiate „0”, „1”... fiecare cu `offer_id`. */
export async function actualizeazaOferte(chei: CheiAltex, oferte: Record<string, unknown>[]) {
  const corp: Record<string, unknown> = {};
  oferte.forEach((o, i) => { corp[String(i)] = o; });
  return cere<unknown>(chei, "PUT", "/catalog/offer/", { corp: { fel: "json", valoare: corp } });
}

/** `PUT /catalog/stock/`: stocul mai multor oferte odata. */
export async function actualizeazaStocuri(chei: CheiAltex, stocuri: { offer_id: number; stock: number }[]) {
  const corp: Record<string, unknown> = {};
  stocuri.forEach((s, i) => { corp[String(i)] = { offer_id: s.offer_id, stock: s.stock }; });
  return cere<unknown>(chei, "PUT", "/catalog/stock/", { corp: { fel: "json", valoare: corp } });
}

export async function oferteleAltex(chei: CheiAltex, filtru: Record<string, unknown> = {}, maxPagini = PAGINI_MAXIM) {
  return toatePaginile<OfertaAltex>(chei, "/catalog/offer/", filtru, maxPagini);
}

/* ═══════════════════════════════════════════════════════════════════════════
   COMENZI
   ═══════════════════════════════════════════════════════════════════════════ */

export const comenzileAltex = (chei: CheiAltex, filtru: { start_date?: string; end_date?: string; status?: number }) =>
  toatePaginile<RandListaComenziAltex>(chei, "/sales/order/", filtru, 30);

export const comandaAltex = (chei: CheiAltex, id: number) => cere<ComandaAltex>(chei, "GET", `/sales/order/${Math.floor(id)}/`);

/** Schimba starea comenzii la Altex. `motiv` numai la anulare (7). */
export async function schimbaStareaComenzii(chei: CheiAltex, id: number, status: number, motiv?: number) {
  const corp: Record<string, unknown> = { status };
  if (status === 7) corp.cancellationReason = motiv ?? 0;
  return cere<unknown>(chei, "PUT", `/sales/order/${Math.floor(id)}/`, { corp: { fel: "json", valoare: corp } });
}

/**
 * Factura comenzii (`POST /sales/order/{id}/invoice/`, multipart).
 *
 * ⚠ `invoice_number` e INTREG la ei. Din „EDN 0123” pleaca 123 (cifrele de la coada); seria intra in `name`.
 */
export async function urcaFacturaAltex(
  chei: CheiAltex, orderId: number, f: { pdf: Uint8Array; numeFisier: string; nume: string; numar: number; linii: number[]; comentariu?: string },
) {
  const campuri: [string, string][] = [["name", f.nume], ...(f.comentariu ? [["comments", f.comentariu] as [string, string]] : [])];
  f.linii.forEach((id, i) => campuri.push([`products[${i}]`, String(id)]));
  campuri.push(["invoice_number", String(f.numar)]);
  return cere<unknown>(chei, "POST", `/sales/order/${Math.floor(orderId)}/invoice/`, {
    corp: { fel: "formular", campuri, fisier: { camp: "media", octeti: f.pdf, nume: f.numeFisier, tip: "application/pdf" } },
  });
}

/** AWB extern (curierul vanzatorului): numarul, curierul din lista lor si un PDF (max 2 MB). */
export async function urcaAwbAltex(chei: CheiAltex, orderId: number, a: { numar: string; curierId: number; pdf: Uint8Array; numeFisier: string }) {
  return cere<unknown>(chei, "POST", `/sales/order/${Math.floor(orderId)}/awb/`, {
    corp: {
      fel: "formular",
      campuri: [["number", a.numar], ["courier_id", String(a.curierId)]],
      fisier: { camp: "media", octeti: a.pdf, nume: a.numeFisier, tip: "application/pdf" },
    },
  });
}

/** AWB generat prin Altex (curierii lor cu `forGenerateAwb`). Raspunsul are numarul si PDF-ul in Base64. */
export async function genereazaAwbAltex(chei: CheiAltex, orderId: number, campuri: [string, string][]) {
  return cere<{ awb_number?: string; document?: string; document_type?: string }>(
    chei, "POST", `/sales/order/${Math.floor(orderId)}/awb/generate`, { corp: { fel: "formular", campuri } },
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   RETURURI
   ═══════════════════════════════════════════════════════════════════════════ */

export const retururileAltex = (chei: CheiAltex, filtru: { created_at?: string; status?: number } = {}) =>
  toatePaginile<{ rma_id?: number; id?: number; status?: number; created_at?: string; phone_number?: string }>(chei, "/sales/rma/", filtru, 10);

export const returAltex = (chei: CheiAltex, id: number) => cere<ReturAltex>(chei, "GET", `/sales/rma/${Math.floor(id)}/`);
