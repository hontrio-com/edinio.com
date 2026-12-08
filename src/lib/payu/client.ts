import { cheieToken as cheieTokenFurnizor } from "@/lib/integrari/cheie-token";
import { textDinRaspuns } from "@/lib/plati/text-din-raspuns";
import { adresaApiPayu, clientIdPayu, type PayuConfig } from "./config";
import { citesteComandaPayu, citesteListaRambursarilor, citesteRambursareaPayu, type ComandaPayu, type RambursarePayu } from "./stari";

/**
 * Apelurile catre PayU (GPO Europe REST API). Numai pe server.
 *
 * ═══ CE S-A MASURAT PE MEDIUL LOR DE TEST (`secure.snd.payu.com`, 05.12.2026) ═══
 *
 * - Tokenul: `POST /pl/standard/user/oauth/authorize`, formular (`grant_type=client_credentials`,
 *   `client_id`, `client_secret`). Raspuns `{access_token, token_type: "bearer", expires_in: 43199,
 *   grant_type}`. Date gresite: 401 `{"error":"invalid_client","error_description":"Bad client credentials"}`.
 * - ⚠ Crearea comenzii raspunde **302** cu `Location` = `redirectUri` SI cu JSON in corp
 *   (`{status:{statusCode:"SUCCESS"}, redirectUri, orderId, extOrderId}`). Un client care urmeaza singur
 *   redirectarile primeste in schimb pagina HTML a platii, cu 200: de aici `redirect: "manual"`.
 * - Punct de vanzare in PLN, comanda in RON: 400 `ERROR_INCONSISTENT_CURRENCIES` („Order and pos currencies
 *   are inconsistent”).
 * - Citirea: `GET /api/v2_1/orders/{id}` -> `{orders:[{..., status:"NEW", totalAmount:"1234"}], status, properties}`.
 * - ⚠ Punctele PUBLICE de test in RON (491057) si BGN (404815) din documentatie raspund „Bad client
 *   credentials”; doar cel in PLN (300746) merge. Proba in lei cere un cont de test propriu.
 *
 * ═══ ERORILE (documentatia „Status Codes”) ═══
 *
 * `{status:{statusCode, code, codeLiteral, statusDesc}}`. 401 = token gresit/expirat; 403
 * `INVALID_AUTH_FOR_THIS_ORDER` = POS ID-ul din token difera de cel din comanda; 5xx si `TIMEOUT` = PayU
 * indisponibil, si atunci NU STIM daca s-a facut ceva.
 */

const TIMP_MAXIM_MS = 25_000;

type Credentiale = Pick<PayuConfig, "sandbox" | "pos_id" | "client_id" | "client_secret">;

/* ─── Tokenul OAuth (12 ore la ei), tinut in memoria instantei ─────────────── */

type TokenMemorat = { token: string; expiraLa: number };
const tokenuri = new Map<string, TokenMemorat>();
/** Se cere unul nou cu cinci minute inainte de expirare, ca un apel lung sa nu plece cu unul pe ducă. */
const MARJA_MS = 5 * 60_000;

/**
 * Cheia memoriei: mediul si client_id in clar, secretul doar prin hash (ajutorul comun, `cheie-token.ts`). Un
 * secret schimbat da alt token; un secret GRESIT nu primeste niciodata tokenul valid al altcuiva din memorie.
 */
function cheieToken(c: Credentiale): string {
  return cheieTokenFurnizor([c.sandbox ? "test" : "live", clientIdPayu(c)], [c.client_secret]);
}

export type EsecPayu = {
  /** `refuz` = PayU a raspuns ca nu (dovedit); `necunoscut` = retea, timp depasit, 5xx: poate s-a facut. */
  fel: "refuz" | "necunoscut";
  status: number;
  /** `codeLiteral` / `statusCode` / `error`, cand vine. */
  cod: string;
  mesaj: string;
};

export type RezultatToken = { ok: true; token: string } | ({ ok: false } & EsecPayu);

/**
 * Un fragment citibil din raspuns, pentru mesaj si jurnal: scurt, fara HTML, cu entitatile HTML desfacute (08.12.2026,
 * ca la ING WebPay: pagina unei porti din fata procesatorului poate scrie `Reference&#32;&#35;30...`). Nu contine
 * credentiale.
 */
function fragment(corp: string): string {
  return textDinRaspuns(corp);
}

function jsonDin(textCorp: string): unknown {
  const t = textCorp.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

export async function obtineTokenPayu(c: Credentiale, fortat = false): Promise<RezultatToken> {
  const cheie = cheieToken(c);
  const memorat = tokenuri.get(cheie);
  if (!fortat && memorat && memorat.expiraLa - MARJA_MS > Date.now()) return { ok: true, token: memorat.token };

  let r: Response;
  try {
    r = await fetch(`${adresaApiPayu(c.sandbox)}/pl/standard/user/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientIdPayu(c), client_secret: c.client_secret }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMP_MAXIM_MS),
    });
  } catch (e) {
    return { ok: false, fel: "necunoscut", status: 0, cod: "RETEA", mesaj: `PayU nu a răspuns la cererea tokenului (${(e as Error).name}).` };
  }
  const corp = await r.text().catch(() => "");
  const j = jsonDin(corp) as { access_token?: unknown; expires_in?: unknown; error?: unknown; error_description?: unknown } | null;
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
        ? "PayU nu recunoaște POS ID-ul (client_id) și client_secret-ul pentru mediul ales."
        : `PayU a refuzat cererea tokenului (${cod || `HTTP ${r.status}`}).`,
    };
  }
  return { ok: false, fel: "necunoscut", status: r.status, cod: cod || `HTTP_${r.status}`, mesaj: `PayU a răspuns neașteptat la cererea tokenului: ${fragment(corp) || `HTTP ${r.status}`}` };
}

/** Uita tokenurile (probe, sau dupa deconectare). */
export function uitaTokenurilePayu(): void {
  tokenuri.clear();
}

/* ─── Un apel cu token ─────────────────────────────────────────────────────── */

type Raspuns = { status: number; corp: string; json: unknown; antete: Headers };

/**
 * Un apel autentificat. Un 401 (token expirat sau revocat inainte de vreme) cere un token nou si se repeta
 * O SINGURA data. Arunca doar la retea / timp depasit.
 */
async function cere(c: Credentiale, metoda: "GET" | "POST" | "DELETE", cale: string, corp?: unknown): Promise<Raspuns | ({ ok: false } & EsecPayu)> {
  for (let incercare = 0; incercare < 2; incercare++) {
    const t = await obtineTokenPayu(c, incercare > 0);
    if (!t.ok) return t;
    let r: Response;
    try {
      r = await fetch(`${adresaApiPayu(c.sandbox)}${cale}`, {
        method: metoda,
        /* `Content-Type` si fara corp: asa arata toate exemplele lor (captura, anularea, citirea). */
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${t.token}` },
        /* ⚠ GET fara corp: PayU respinge cu 403 un GET cu corp (RFC 9110, scris in documentatia lor). */
        body: corp !== undefined ? JSON.stringify(corp) : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMP_MAXIM_MS),
      });
    } catch (e) {
      return { ok: false, fel: "necunoscut", status: 0, cod: "RETEA", mesaj: `PayU nu a răspuns (${(e as Error).name}).` };
    }
    const text = await r.text().catch(() => "");
    if (r.status === 401 && incercare === 0) {
      tokenuri.delete(cheieToken(c));
      continue;
    }
    return { status: r.status, corp: text, json: jsonDin(text), antete: r.headers };
  }
  return { ok: false, fel: "refuz", status: 401, cod: "UNAUTHORIZED", mesaj: "PayU refuză tokenul chiar și după reînnoire." };
}

function esteEsec(x: Raspuns | ({ ok: false } & EsecPayu)): x is { ok: false } & EsecPayu {
  return (x as { ok?: unknown }).ok === false;
}

/** Esecul, fara campul `ok` (pentru rezultatele care nu-l poarta). */
function esec(e: EsecPayu): EsecPayu {
  return { fel: e.fel, status: e.status, cod: e.cod, mesaj: e.mesaj };
}

/** `status.statusCode` / `codeLiteral` / `statusDesc` din raspuns. */
function stareaRaspunsului(j: unknown): { statusCode: string; codeLiteral: string; statusDesc: string; code: string } {
  const s = j && typeof j === "object" ? (j as { status?: unknown }).status : null;
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const t = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  return { statusCode: t(o.statusCode), codeLiteral: t(o.codeLiteral), statusDesc: t(o.statusDesc), code: t(o.code) };
}

/** Un raspuns care nu e reusita, citit: 4xx = refuz dovedit; 5xx si restul = nu stim. */
function esecDin(r: Raspuns, ce: string): EsecPayu {
  const s = stareaRaspunsului(r.json);
  const cod = s.codeLiteral || s.statusCode || `HTTP_${r.status}`;
  const detaliu = s.statusDesc || fragment(r.corp) || `HTTP ${r.status}`;
  const refuz = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429;
  return { fel: refuz ? "refuz" : "necunoscut", status: r.status, cod, mesaj: `PayU a ${refuz ? "refuzat" : "răspuns neașteptat la"} ${ce}: ${detaliu} (${cod}).` };
}

/* ─── Crearea comenzii (pornirea platii) ──────────────────────────────────── */

export type RezultatCreare =
  | { fel: "creata"; orderId: string; redirectUri: string }
  /** Comanda exista la PayU (avem `orderId`), dar n-a venit adresa paginii: clientul nu poate fi trimis. */
  | { fel: "fara_pagina"; orderId: string; status: number; mesaj: string }
  | ({ motiv: "moneda" | "credentiale" | "date" | "duplicat" | "antifrauda" | "altul" } & EsecPayu & { fel: "refuz" })
  | (EsecPayu & { fel: "necunoscut" });

export async function creeazaComandaPayu(c: Credentiale, corp: Record<string, unknown>): Promise<RezultatCreare> {
  const r = await cere(c, "POST", "/api/v2_1/orders", corp);
  if (esteEsec(r)) {
    /* Pana aici se ajunge doar fara token (sau fara raspuns): refuzul tokenului inseamna datele de acces. */
    if (r.fel === "refuz") return { ...esec(r), fel: "refuz", motiv: "credentiale" };
    return { ...esec(r), fel: "necunoscut" };
  }
  const s = stareaRaspunsului(r.json);
  const j = (r.json && typeof r.json === "object" ? r.json : {}) as { orderId?: unknown; redirectUri?: unknown };
  const orderId = typeof j.orderId === "string" ? j.orderId.trim() : "";
  const redirectUri = typeof j.redirectUri === "string" ? j.redirectUri.trim() : (r.antete.get("location") ?? "").trim();
  const reusit = (r.status === 302 || r.status === 201 || r.status === 200)
    && (s.statusCode === "SUCCESS" || s.statusCode.startsWith("WARNING_CONTINUE"));
  if (reusit && orderId) {
    if (/^https:\/\//i.test(redirectUri)) return { fel: "creata", orderId, redirectUri };
    return { fel: "fara_pagina", orderId, status: r.status, mesaj: `PayU a creat plata (${orderId}), dar n-a trimis adresa paginii de plată (${s.statusCode}).` };
  }
  const e = esecDin(r, "crearea plății");
  if (e.fel === "necunoscut") return { ...e, fel: "necunoscut" };
  const cod = `${s.statusCode} ${s.codeLiteral} ${s.statusDesc}`.toUpperCase();
  const motiv = cod.includes("INCONSISTENT_CURRENC") ? "moneda"
    : r.status === 401 || r.status === 403 ? "credentiale"
    : cod.includes("ORDER_NOT_UNIQUE") ? "duplicat"
    : cod.includes("ANTIFRAUD") ? "antifrauda"
    : s.statusCode.startsWith("ERROR_VALUE") || s.statusCode === "ERROR_SYNTAX" ? "date"
    : "altul";
  return { ...e, fel: "refuz", motiv };
}

/* ─── Citirea comenzii ─────────────────────────────────────────────────────── */

export type RezultatCitire =
  | { fel: "gasita"; comanda: ComandaPayu }
  | { fel: "negasita"; status: number }
  | (EsecPayu & { fel: "refuz" | "necunoscut" });

export async function citesteComandaLaPayu(c: Credentiale, orderId: string): Promise<RezultatCitire> {
  const r = await cere(c, "GET", `/api/v2_1/orders/${encodeURIComponent(orderId)}`);
  if (esteEsec(r)) return esec(r) as EsecPayu & { fel: "refuz" | "necunoscut" };
  if (r.status === 404) return { fel: "negasita", status: 404 };
  if (r.status !== 200) return esecDin(r, "citirea plății") as EsecPayu & { fel: "refuz" | "necunoscut" };
  const lista = r.json && typeof r.json === "object" ? (r.json as { orders?: unknown }).orders : null;
  const prima = Array.isArray(lista) ? lista.find((x) => citesteComandaPayu(x)?.orderId === orderId) ?? lista[0] : null;
  const comanda = citesteComandaPayu(prima);
  if (!comanda) return { fel: "necunoscut", status: r.status, cod: "FORMA", mesaj: `Răspunsul PayU la citirea plății nu are forma așteptată: ${fragment(r.corp)}` };
  return { fel: "gasita", comanda };
}

/* ─── Captura si anularea (doar pentru WAITING_FOR_CONFIRMATION) ───────────── */

export type RezultatOperatie = { ok: true } | ({ ok: false } & EsecPayu);

/**
 * Captura INTREAGA, cand punctul are „auto-receive” oprit. Corpul GOL e chiar forma lor pentru captura
 * intreaga (schema `Full` din referinta API e `null`; un corp cu `amount` ar fi captura partiala).
 */
export async function captureazaComandaPayu(c: Credentiale, orderId: string): Promise<RezultatOperatie> {
  const r = await cere(c, "POST", `/api/v2_1/orders/${encodeURIComponent(orderId)}/captures`);
  if (esteEsec(r)) return r;
  if (r.status === 200 && stareaRaspunsului(r.json).statusCode === "SUCCESS") return { ok: true };
  return { ok: false, ...esecDin(r, "captura plății") };
}

/** Anularea unei plati necapturate: banii blocati se elibereaza catre client. */
export async function anuleazaComandaPayu(c: Credentiale, orderId: string): Promise<RezultatOperatie> {
  const r = await cere(c, "DELETE", `/api/v2_1/orders/${encodeURIComponent(orderId)}`);
  if (esteEsec(r)) return r;
  if (r.status === 200 && stareaRaspunsului(r.json).statusCode === "SUCCESS") return { ok: true };
  return { ok: false, ...esecDin(r, "anularea plății") };
}

/* ─── Rambursari ───────────────────────────────────────────────────────────── */

export type RezultatRambursare =
  | { ok: true; rambursare: RambursarePayu }
  | ({ ok: false } & EsecPayu);

/**
 * `POST /api/v2_1/orders/{id}/refunds`. ⚠ Idempotenta LA EI pe `extRefundId`: acelasi `extRefundId` cu
 * aceleasi date intoarce rambursarea deja creata (`REFUND_IDEMPOTENCY_MISMATCH` daca datele difera).
 */
export async function creeazaRambursarePayu(
  c: Credentiale,
  orderId: string,
  p: { sumaBani: number; extRefundId: string; descriere: string },
): Promise<RezultatRambursare> {
  const r = await cere(c, "POST", `/api/v2_1/orders/${encodeURIComponent(orderId)}/refunds`, {
    refund: {
      description: p.descriere.slice(0, 255),
      amount: String(p.sumaBani),
      extRefundId: p.extRefundId,
      currencyCode: "RON",
    },
  });
  if (esteEsec(r)) return r;
  const s = stareaRaspunsului(r.json);
  const rambursare = citesteRambursareaPayu(r.json && typeof r.json === "object" ? (r.json as { refund?: unknown }).refund : null);
  if (r.status === 200 && s.statusCode === "SUCCESS" && rambursare) return { ok: true, rambursare };
  return { ok: false, ...esecDin(r, "rambursarea") };
}

export type RezultatRambursari =
  | { ok: true; rambursari: RambursarePayu[] }
  | ({ ok: false } & EsecPayu);

/** Toate rambursarile unei plati. Un raspuns necitibil e `necunoscut`, NU „nicio rambursare”. */
export async function citesteRambursarilePayu(c: Credentiale, orderId: string): Promise<RezultatRambursari> {
  const r = await cere(c, "GET", `/api/v2_1/orders/${encodeURIComponent(orderId)}/refunds`);
  if (esteEsec(r)) return r;
  if (r.status !== 200) return { ok: false, ...esecDin(r, "citirea rambursărilor") };
  const rambursari = citesteListaRambursarilor(r.json);
  if (!rambursari) return { ok: false, fel: "necunoscut", status: r.status, cod: "FORMA", mesaj: `Lista rambursărilor PayU nu are forma așteptată: ${fragment(r.corp)}` };
  return { ok: true, rambursari };
}

/* ─── Verificarea datelor de acces ────────────────────────────────────────── */

/**
 * „Verifica legatura”: un token nou, cerut chiar acum (nu din memorie). Nu atinge nimic la PayU.
 * ⚠ Nu poate dovedi si „second key”-ul (el semneaza doar notificarile) si nici moneda punctului.
 */
export async function verificaDateleDeAccesPayu(c: Credentiale): Promise<RezultatToken> {
  return obtineTokenPayu(c, true);
}
