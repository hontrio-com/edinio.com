import { cheieToken as cheieTokenFurnizor } from "@/lib/integrari/cheie-token";
import { textDinRaspuns } from "@/lib/plati/text-din-raspuns";
import { COD_MONEDA_VIVA, adreseViva, type VivaConfig } from "./config";
import { citesteComandaViva, codComandaViva, baniDinViva, jsonVivaSigur, type ComandaViva } from "./stari";

/**
 * Apelurile catre Viva. Numai pe server.
 *
 * ═══ CE S-A MASURAT PE CONTUL DEMO AL PROPRIETARULUI (05.12.2026) ═══
 *
 * - Tokenul: `POST demo-accounts.vivapayments.com/connect/token`, Basic `client_id:client_secret`, formular
 *   `grant_type=client_credentials`. Raspuns `{access_token, expires_in: 3600, token_type: "Bearer", scope}`, cu
 *   scope-urile `...:redirectcheckout`, `...:acquiring`, `...:acquiring:transactions` si altele.
 * - Basic (`merchant_id:api_key`): `GET /api/messages/config/token` -> `{Key}` (40 de caractere); `GET /api/wallets`
 *   -> portofelul principal in `CurrencyCode: "946"` (lei).
 * - `POST /checkout/v2/orders` (Bearer) -> `{"orderCode":2707049885171471}` (NUMAR in JSON: se citeste ca text).
 * - `GET /checkout/v2/transactions?orderCode=` (Bearer) -> `{orderCode, stateId, transactions[]}`: un singur apel da
 *   si starea comenzii, si tranzactiile (plata, refuzul, anularea).
 * - `DELETE /api/orders/{cod}` (Basic) -> `{Success: true, ...}`, iar comanda trece in `StateId: 2`.
 * - ⚠⚠ `DELETE /api/transactions/{id}?amount=` (Basic) raspunde **HTTP 200 si la REFUZ**: `{Success: false,
 *   StatusId: "E", ErrorCode: 452, ErrorText: "PaymentsInsufficientFundsForReversal", EventId: 2050}`. Deci
 *   raspunsul se judeca dupa `Success`, nu dupa codul HTTP.
 * - ⚠⚠ Idempotenta lor (`idempotencyKey`) REDA si un refuz: aceeasi cheie, a doua oara, a intors exact acelasi
 *   raspuns (acelasi `TimeStamp`). O noua incercare dupa un refuz cere o cheie NOUA.
 * - Anularea INTEGRALA din aceeasi zi a mers fara sold (`TransactionTypeId: 7`, „CardVoid”, `Success: true`); cea
 *   partiala a cerut sold in portofel (452). Rambursarile se platesc din soldul contului Viva.
 * - `POST /api/sources` (Basic): domeniul `localhost` (cu ori fara port) e refuzat cu 400; `127.0.0.1:3010` si
 *   domeniile obisnuite trec (200, corp gol).
 */

const TIMP_MAXIM_MS = 25_000;

export type CredentialeViva = Pick<VivaConfig, "sandbox" | "merchant_id" | "api_key" | "client_id" | "client_secret">;

export type EsecViva = {
  /** `refuz` = Viva a raspuns ca nu (dovedit); `necunoscut` = retea, timp depasit, 5xx: poate s-a facut. */
  fel: "refuz" | "necunoscut";
  status: number;
  /** `ErrorCode` / `error` / `HTTP_<n>`. */
  cod: string;
  mesaj: string;
};

/* ─── Tokenul OAuth2 (o ora la ei), tinut in memoria instantei ────────────── */

type TokenMemorat = { token: string; expiraLa: number };
const tokenuri = new Map<string, TokenMemorat>();
const MARJA_MS = 5 * 60_000;

function cheieToken(c: CredentialeViva): string {
  return cheieTokenFurnizor([c.sandbox ? "test" : "live", c.client_id], [c.client_secret]);
}

/**
 * Un fragment citibil din raspuns, pentru mesaj si jurnal: scurt, fara HTML, cu entitatile HTML desfacute (08.12.2026,
 * ca la ING WebPay: pagina unei porti din fata procesatorului poate scrie `Reference&#32;&#35;30...`). Nu contine
 * credentiale.
 */
function fragment(corp: string): string {
  return textDinRaspuns(corp);
}

const basic = (a: string, b: string) => `Basic ${Buffer.from(`${a}:${b}`, "utf8").toString("base64")}`;

export type RezultatToken = { ok: true; token: string } | ({ ok: false } & EsecViva);

export async function obtineTokenViva(c: CredentialeViva, fortat = false): Promise<RezultatToken> {
  const cheie = cheieToken(c);
  const memorat = tokenuri.get(cheie);
  if (!fortat && memorat && memorat.expiraLa - MARJA_MS > Date.now()) return { ok: true, token: memorat.token };
  let r: Response;
  try {
    r = await fetch(`${adreseViva(c.sandbox).conturi}/connect/token`, {
      method: "POST",
      headers: {
        Authorization: basic(c.client_id, c.client_secret),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
    });
  } catch (e) {
    return { ok: false, fel: "necunoscut", status: 0, cod: "RETEA", mesaj: `Viva nu a răspuns la cererea tokenului (${(e as Error).name}).` };
  }
  const corp = await r.text().catch(() => "");
  const j = jsonVivaSigur(corp) as { access_token?: unknown; expires_in?: unknown; error?: unknown } | null;
  if (r.ok && j && typeof j.access_token === "string" && j.access_token) {
    const secunde = typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : 3600;
    tokenuri.set(cheie, { token: j.access_token, expiraLa: Date.now() + secunde * 1000 });
    return { ok: true, token: j.access_token };
  }
  tokenuri.delete(cheie);
  const cod = typeof j?.error === "string" ? j.error : "";
  if (r.status === 400 || r.status === 401 || r.status === 403) {
    return {
      ok: false, fel: "refuz", status: r.status, cod: cod || `HTTP_${r.status}`,
      mesaj: cod === "invalid_client"
        ? "Viva nu recunoaște Client ID și Client Secret (Smart Checkout) pentru mediul ales."
        : `Viva a refuzat cererea tokenului (${cod || `HTTP ${r.status}`}).`,
    };
  }
  return { ok: false, fel: "necunoscut", status: r.status, cod: cod || `HTTP_${r.status}`, mesaj: `Viva a răspuns neașteptat la cererea tokenului: ${fragment(corp) || `HTTP ${r.status}`}` };
}

/** Uita tokenurile (probe, sau dupa deconectare). */
export function uitaTokenurileViva(): void {
  tokenuri.clear();
}

/* ─── Apelurile ────────────────────────────────────────────────────────────── */

type Raspuns = { status: number; corp: string; json: unknown };
type Esuat = { ok: false } & EsecViva;

function esteEsec(x: Raspuns | Esuat): x is Esuat {
  return (x as { ok?: unknown }).ok === false;
}

function esec(e: EsecViva): EsecViva {
  return { fel: e.fel, status: e.status, cod: e.cod, mesaj: e.mesaj };
}

/** Un apel cu tokenul OAuth2 (API-ul nou). Un 401 cere un token nou si se repeta O SINGURA data. */
async function cuToken(c: CredentialeViva, metoda: "GET" | "POST", cale: string, corp?: unknown): Promise<Raspuns | Esuat> {
  for (let incercare = 0; incercare < 2; incercare++) {
    const t = await obtineTokenViva(c, incercare > 0);
    if (!t.ok) return t;
    let r: Response;
    try {
      r = await fetch(`${adreseViva(c.sandbox).api}${cale}`, {
        method: metoda,
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${t.token}` },
        body: corp !== undefined ? JSON.stringify(corp) : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMP_MAXIM_MS),
      });
    } catch (e) {
      return { ok: false, fel: "necunoscut", status: 0, cod: "RETEA", mesaj: `Viva nu a răspuns (${(e as Error).name}).` };
    }
    const textCorp = await r.text().catch(() => "");
    if (r.status === 401 && incercare === 0) {
      tokenuri.delete(cheieToken(c));
      continue;
    }
    return { status: r.status, corp: textCorp, json: jsonVivaSigur(textCorp) };
  }
  return { ok: false, fel: "refuz", status: 401, cod: "UNAUTHORIZED", mesaj: "Viva refuză tokenul chiar și după reînnoire." };
}

/** Un apel Basic (`merchant_id:api_key`), pe API-ul clasic. */
async function cuBasic(c: CredentialeViva, metoda: "GET" | "POST" | "DELETE", caleSiInterogare: string, corp?: unknown): Promise<Raspuns | Esuat> {
  let r: Response;
  try {
    r = await fetch(`${adreseViva(c.sandbox).clasic}${caleSiInterogare}`, {
      method: metoda,
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: basic(c.merchant_id, c.api_key) },
      body: corp !== undefined ? JSON.stringify(corp) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
    });
  } catch (e) {
    return { ok: false, fel: "necunoscut", status: 0, cod: "RETEA", mesaj: `Viva nu a răspuns (${(e as Error).name}).` };
  }
  const textCorp = await r.text().catch(() => "");
  return { status: r.status, corp: textCorp, json: jsonVivaSigur(textCorp) };
}

/** Un raspuns care nu e reusita, citit: 4xx = refuz dovedit (afara de 408/429); 5xx si restul = nu stim. */
function esecDin(r: Raspuns, ce: string): EsecViva {
  const j = (r.json && typeof r.json === "object" ? r.json : {}) as Record<string, unknown>;
  const cod = typeof j.ErrorCode === "number" && j.ErrorCode !== 0 ? String(j.ErrorCode)
    : typeof j.code === "string" ? j.code : typeof j.error === "string" ? j.error : `HTTP_${r.status}`;
  const detaliu = (typeof j.ErrorText === "string" && j.ErrorText) || (typeof j.message === "string" && j.message)
    || (typeof j.Message === "string" && j.Message) || fragment(r.corp) || `HTTP ${r.status}`;
  const refuz = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429;
  return { fel: refuz ? "refuz" : "necunoscut", status: r.status, cod, mesaj: `Viva a ${refuz ? "refuzat" : "răspuns neașteptat la"} ${ce}: ${detaliu} (${cod}).` };
}

/* ─── Crearea comenzii de plata ───────────────────────────────────────────── */

export type RezultatCreare =
  | { fel: "creata"; orderCode: string }
  | ({ motiv: "credentiale" | "date" | "altul" } & EsecViva & { fel: "refuz" })
  | (EsecViva & { fel: "necunoscut" });

export async function creeazaComandaViva(c: CredentialeViva, corp: Record<string, unknown>): Promise<RezultatCreare> {
  const r = await cuToken(c, "POST", "/checkout/v2/orders", corp);
  if (esteEsec(r)) {
    if (r.fel === "refuz") return { ...esec(r), fel: "refuz", motiv: "credentiale" };
    return { ...esec(r), fel: "necunoscut" };
  }
  const orderCode = r.json && typeof r.json === "object" ? codComandaViva((r.json as { orderCode?: unknown }).orderCode) : "";
  if (r.status === 200 && orderCode) return { fel: "creata", orderCode };
  if (r.status === 200) return { fel: "necunoscut", status: 200, cod: "FORMA", mesaj: `Viva a răspuns fără codul comenzii: ${fragment(r.corp)}` };
  const e = esecDin(r, "crearea plății");
  if (e.fel === "necunoscut") return { ...e, fel: "necunoscut" };
  return { ...e, fel: "refuz", motiv: r.status === 401 || r.status === 403 ? "credentiale" : r.status === 400 ? "date" : "altul" };
}

/* ─── Citirea comenzii (starea + tranzactiile) ────────────────────────────── */

export type RezultatCitire =
  | { fel: "gasita"; comanda: ComandaViva }
  | { fel: "negasita"; status: number }
  | (EsecViva & { fel: "refuz" | "necunoscut" });

export async function citesteComandaLaViva(c: CredentialeViva, orderCode: string): Promise<RezultatCitire> {
  const r = await cuToken(c, "GET", `/checkout/v2/transactions?orderCode=${encodeURIComponent(orderCode)}`);
  if (esteEsec(r)) return esec(r) as EsecViva & { fel: "refuz" | "necunoscut" };
  if (r.status === 404) return { fel: "negasita", status: 404 };
  if (r.status !== 200) return esecDin(r, "citirea plății") as EsecViva & { fel: "refuz" | "necunoscut" };
  const comanda = citesteComandaViva(r.json);
  if (!comanda) return { fel: "necunoscut", status: 200, cod: "FORMA", mesaj: `Răspunsul Viva la citirea plății nu are forma așteptată: ${fragment(r.corp)}` };
  if (comanda.orderCode !== orderCode) {
    return { fel: "necunoscut", status: 200, cod: "ALTA_COMANDA", mesaj: `Viva a răspuns despre altă comandă (${comanda.orderCode}) decât cea cerută (${orderCode}).` };
  }
  return { fel: "gasita", comanda };
}

/** Codul comenzii unei tranzactii (pentru o notificare fara `OrderCode`). */
export async function codulComenziiTranzactieiViva(c: CredentialeViva, transactionId: string): Promise<{ ok: true; orderCode: string } | ({ ok: false } & EsecViva)> {
  const r = await cuToken(c, "GET", `/checkout/v2/transactions/${encodeURIComponent(transactionId)}`);
  if (esteEsec(r)) return r;
  if (r.status !== 200) return { ok: false, ...esecDin(r, "citirea tranzacției") };
  const orderCode = r.json && typeof r.json === "object" ? codComandaViva((r.json as { orderCode?: unknown }).orderCode) : "";
  if (!orderCode) return { ok: false, fel: "necunoscut", status: 200, cod: "FORMA", mesaj: "Tranzacția Viva nu are codul comenzii." };
  return { ok: true, orderCode };
}

/* ─── Anularea comenzii deschise ──────────────────────────────────────────── */

export type RezultatOperatie = { ok: true } | ({ ok: false } & EsecViva);

/** Inchide o comanda de plata inca neplatita: pagina ei nu mai primeste plati. */
export async function anuleazaComandaViva(c: CredentialeViva, orderCode: string): Promise<RezultatOperatie> {
  const r = await cuBasic(c, "DELETE", `/api/orders/${encodeURIComponent(orderCode)}`);
  if (esteEsec(r)) return r;
  const j = (r.json && typeof r.json === "object" ? r.json : {}) as { Success?: unknown };
  if (r.status === 200 && j.Success === true) return { ok: true };
  if (r.status === 200) return { ok: false, ...esecDin({ ...r, status: 409 }, "anularea plății") };
  return { ok: false, ...esecDin(r, "anularea plății") };
}

/* ─── Rambursarea (si anularea) unei plati incasate ───────────────────────── */

export type RezultatRambursare =
  | { ok: true; transactionId: string; sumaBani: number | null; tip: number | null }
  /** `cod` 452 = sold insuficient in contul Viva; 403 = deja anulata ori suma peste ce a ramas. */
  | ({ ok: false } & EsecViva);

/**
 * `DELETE /api/transactions/{id}?amount=&sourceCode=&idempotencyKey=` (Basic). In aceeasi zi e o ANULARE (fara sold
 * pentru suma intreaga), dupa aceea o rambursare din soldul contului.
 *
 * ⚠ `idempotencyKey` reda si refuzul: dupa un refuz, apelantul trebuie sa vina cu alta cheie.
 */
export async function ramburseazaTranzactiaViva(
  c: CredentialeViva,
  transactionId: string,
  p: { sumaBani: number; codSursa: string; cheieIdempotenta: string; merchantTrns?: string },
): Promise<RezultatRambursare> {
  if (!Number.isSafeInteger(p.sumaBani) || p.sumaBani <= 0) {
    return { ok: false, fel: "refuz", status: 400, cod: "SUMA", mesaj: "Suma rambursării trebuie să fie un număr întreg pozitiv de bani." };
  }
  const q = new URLSearchParams({ amount: String(p.sumaBani), currencyCode: COD_MONEDA_VIVA, idempotencyKey: p.cheieIdempotenta });
  if (p.codSursa) q.set("sourceCode", p.codSursa);
  if (p.merchantTrns) q.set("merchantTrns", p.merchantTrns.slice(0, 200));
  const r = await cuBasic(c, "DELETE", `/api/transactions/${encodeURIComponent(transactionId)}?${q}`);
  if (esteEsec(r)) return r;
  const j = (r.json && typeof r.json === "object" ? r.json : null) as Record<string, unknown> | null;
  if (r.status === 200 && j && j.Success === true && String(j.StatusId ?? "").toUpperCase() === "F" && typeof j.TransactionId === "string") {
    const tip = Number(j.TransactionTypeId);
    return { ok: true, transactionId: j.TransactionId.toLowerCase(), sumaBani: baniDinViva(j.Amount), tip: Number.isInteger(tip) ? tip : null };
  }
  if (r.status === 200 && j && j.Success === false) {
    /* Masurat: refuzul vine cu 200. E un raspuns dovedit (nu s-a intors nimic). */
    return { ok: false, ...esecDin({ ...r, status: 409 }, "rambursarea"), fel: "refuz" };
  }
  if (r.status === 200) {
    return { ok: false, fel: "necunoscut", status: 200, cod: "FORMA", mesaj: `Răspunsul Viva la rambursare nu are forma așteptată: ${fragment(r.corp)}` };
  }
  return { ok: false, ...esecDin(r, "rambursarea") };
}

/* ─── Sursa de plata si cheia notificarilor ───────────────────────────────── */

export type RezultatSursa =
  | { fel: "creata" }
  /** Codul exista deja in cont (409): poate e chiar sursa noastra, poate nu; apelantul alege alt cod. */
  | { fel: "exista" }
  | ({ fel: "refuz"; motiv: "domeniu" | "credentiale" | "altul" } & Omit<EsecViva, "fel">)
  | (EsecViva & { fel: "necunoscut" });

export async function creeazaSursaViva(
  c: CredentialeViva,
  s: { cod: string; nume: string; domeniu: string; securizat: boolean; caleSucces: string; caleEsec: string },
): Promise<RezultatSursa> {
  const r = await cuBasic(c, "POST", "/api/sources", {
    domain: s.domeniu,
    isSecure: s.securizat,
    name: s.nume.slice(0, 100),
    pathSuccess: s.caleSucces,
    pathFail: s.caleEsec,
    sourceCode: s.cod,
  });
  if (esteEsec(r)) return { ...esec(r), fel: "necunoscut" };
  if (r.status === 200 || r.status === 201 || r.status === 204) return { fel: "creata" };
  if (r.status === 409) return { fel: "exista" };
  const e = esecDin(r, "crearea sursei de plată");
  if (e.fel === "necunoscut") return { ...e, fel: "necunoscut" };
  return { ...e, fel: "refuz", motiv: r.status === 400 ? "domeniu" : r.status === 401 || r.status === 403 ? "credentiale" : "altul" };
}

/** Cheia pe care adresa noastra o arata cand Viva verifica notificarile (`{Key}`). */
export async function cheiaNotificarilorViva(c: CredentialeViva): Promise<{ ok: true; cheie: string } | ({ ok: false } & EsecViva)> {
  const r = await cuBasic(c, "GET", "/api/messages/config/token");
  if (esteEsec(r)) return r;
  const j = (r.json && typeof r.json === "object" ? r.json : {}) as { Key?: unknown; key?: unknown };
  const cheie = typeof j.Key === "string" ? j.Key : typeof j.key === "string" ? j.key : "";
  if (r.status === 200 && cheie) return { ok: true, cheie };
  if (r.status === 401 || r.status === 403) {
    return { ok: false, fel: "refuz", status: r.status, cod: `HTTP_${r.status}`, mesaj: "Viva nu recunoaște Merchant ID și API Key pentru mediul ales." };
  }
  return { ok: false, ...esecDin(r, "cererea cheii notificărilor") };
}

/* ─── Verificarea datelor de acces ────────────────────────────────────────── */

export type VerificareAcces =
  | { fel: "buna"; cheieNotificari: string }
  | { fel: "credentiale"; care: "smart_checkout" | "api_key"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string };

/**
 * „Verifica legatura”: un token nou (Client ID + Client Secret) SI cheia notificarilor (Merchant ID + API Key).
 * Amandoua perechile se folosesc la fiecare plata, deci amandoua se dovedesc. Nu atinge nimic la Viva.
 */
export async function verificaDateleDeAccesViva(c: CredentialeViva): Promise<VerificareAcces> {
  const t = await obtineTokenViva(c, true);
  if (!t.ok) return t.fel === "refuz" ? { fel: "credentiale", care: "smart_checkout", mesaj: t.mesaj } : { fel: "necunoscut", mesaj: t.mesaj };
  const k = await cheiaNotificarilorViva(c);
  if (!k.ok) return k.fel === "refuz" ? { fel: "credentiale", care: "api_key", mesaj: k.mesaj } : { fel: "necunoscut", mesaj: k.mesaj };
  return { fel: "buna", cheieNotificari: k.cheie };
}
