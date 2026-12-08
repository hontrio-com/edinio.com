/**
 * Viva.com: platile online prin Smart Checkout (pagina lor de plata), cu contul de comerciant AL MAGAZINULUI.
 *
 * Fisa completa, cu tot ce s-a masurat pe fir si ce ramane ipoteza: `docs/plati/VIVA.md`.
 *
 * Modul PUR: nici `node:crypto`, nici baza, nici retea. Il citesc checkoutul, actiunile de comanda si panoul,
 * deci trebuie sa poata fi importat de oriunde, inclusiv din probe.
 *
 * ═══ VARIANTA ALEASA DE PROPRIETAR (05.12.2026): „B”, FIECARE MAGAZIN CU CONTUL LUI ═══
 *
 * Viva are si un program pentru platforme (ISV: conturi conectate, comision al platformei). Proprietarul a ales
 * varianta in care fiecare comerciant isi deschide singur contul Viva si isi pune cheile in Edinio, ca la PayU.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA VIVA (contul lui: Settings > API Access) ═══
 *
 *   Merchant ID (merchant_id)    identifica contul; nu e secret;
 *   API Key (api_key)            SECRET: autentificarea Basic (rambursari, anularea comenzii, sursele de plata,
 *                                cheia de verificare a notificarilor);
 *   Client ID (client_id)        „Smart Checkout credentials”; nu e secret;
 *   Client Secret                SECRET: tokenul OAuth2 pentru crearea platii si citirea tranzactiilor.
 *
 * ⚠ Contul trebuie sa fie in LEI: comanda pleaca in RON (946). Masurat pe contul de proba al proprietarului:
 * portofelul principal are `CurrencyCode: "946"`.
 *
 * ═══ CE FACE EDINIO SINGUR, LA SALVARE ═══
 *
 * - creeaza „sursa de plata” (`POST /api/sources`): domeniul platformei si cele doua cai de intoarcere. Viva
 *   intoarce clientul pe ele dupa plata (succes / esec), cu `t` (tranzactia) si `s` (codul comenzii);
 * - citeste cheia de verificare a notificarilor (`GET /api/messages/config/token`), pe care adresa noastra o
 *   arata cand Viva o verifica. Notificarile insele le porneste COMERCIANTUL in contul lui (Viva nu le lasa
 *   create prin API decat platformelor ISV); panoul ii arata adresa si evenimentele.
 */

export type VivaConfig = {
  enabled: boolean;
  /** Mediul demo Viva (`demo.vivapayments.com`), nu cel real. */
  sandbox: boolean;
  /** Merchant ID (UUID). Nu e secret. */
  merchant_id: string;
  /** SECRET. API Key: autentificarea Basic. */
  api_key: string;
  /** Client ID din „Smart Checkout credentials”. Nu e secret. */
  client_id: string;
  /** SECRET. Client Secret din „Smart Checkout credentials”: cere tokenul OAuth2. */
  client_secret: string;
  /** Eticheta din formularul de comanda (o gestioneaza si „Metode de plata”). */
  title: string;
  /**
   * Viva a primit datele de acces la salvarea care le-a scris (token OAuth2 SI cheia notificarilor, ceruta prin
   * Basic). NU vine din formular: il pune serverul (`legaturaVerificataDupaSalvare`).
   */
  legatura_verificata: boolean;
  /** Codul sursei de plata creata de Edinio in contul Viva. NU vine din formular. */
  cod_sursa: string;
  /** Domeniul cu care s-a creat sursa (intoarcerea clientului). Altul acum = sursa se creeaza din nou. */
  domeniu_sursa: string;
  /** Mediul si contul pentru care s-a creat sursa: alt cont ori alt mediu = alta sursa. */
  sursa_pentru: string;
  /** Cheia de verificare a notificarilor (o arata adresa noastra cand Viva o verifica). NU vine din formular. */
  cheie_notificari: string;
};

/**
 * Ce editeaza comerciantul in panou. Secretele vin mascate si, goale, inseamna „nu le schimba”. Campurile puse de
 * server (`legatura_verificata`, sursa, cheia notificarilor) venite de aici se ignora.
 */
export type VivaConfigInput = Pick<VivaConfig, "enabled" | "sandbox" | "merchant_id" | "api_key" | "client_id" | "client_secret" | "title">;

export const VIVA_TITLU_IMPLICIT = "Card online (Viva)";

export const VIVA_CONFIG_IMPLICITA: VivaConfig = {
  enabled: false,
  sandbox: true,
  merchant_id: "",
  api_key: "",
  client_id: "",
  client_secret: "",
  title: VIVA_TITLU_IMPLICIT,
  legatura_verificata: false,
  cod_sursa: "",
  domeniu_sursa: "",
  sursa_pentru: "",
  cheie_notificari: "",
};

/** Vitrinele Edinio vand in lei. */
export const MONEDA_VIVA = "RON";
/** Codul numeric ISO 4217 al leului, cum il cere si il intoarce Viva. */
export const COD_MONEDA_VIVA = "946";

/** Suma minima acceptata de Viva pentru o comanda de plata (30 de subunitati, documentatia `amount >= 30`). */
export const SUMA_MINIMA_VIVA_BANI = 30;

export type AdreseViva = {
  /** Tokenul OAuth2 (`/connect/token`). */
  conturi: string;
  /** API-ul nou (`/checkout/v2/...`), cu token. */
  api: string;
  /** API-ul clasic (`/api/...`), cu Basic; tot aici e si pagina de plata. */
  clasic: string;
};

export function adreseViva(sandbox: boolean): AdreseViva {
  return sandbox
    ? { conturi: "https://demo-accounts.vivapayments.com", api: "https://demo-api.vivapayments.com", clasic: "https://demo.vivapayments.com" }
    : { conturi: "https://accounts.vivapayments.com", api: "https://api.vivapayments.com", clasic: "https://www.vivapayments.com" };
}

/** Pagina Smart Checkout a unei comenzi de plata. Codul se tine ca TEXT (16 cifre, peste `MAX_SAFE_INTEGER` la unele). */
export function paginaDePlataViva(sandbox: boolean, orderCode: string): string {
  return `${adreseViva(sandbox).clasic}/web/checkout?ref=${encodeURIComponent(orderCode)}`;
}

const sir = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu arunca, fiindca
 * o citeste si checkoutul.
 */
export function citesteConfigViva(raw: unknown): VivaConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    sandbox: o.sandbox !== false,
    merchant_id: sir(o.merchant_id, 60).toLowerCase(),
    api_key: sir(o.api_key, 200),
    client_id: sir(o.client_id, 200),
    client_secret: sir(o.client_secret, 200),
    title: sir(o.title, 40) || VIVA_TITLU_IMPLICIT,
    legatura_verificata: o.legatura_verificata === true,
    cod_sursa: sir(o.cod_sursa, 40),
    domeniu_sursa: sir(o.domeniu_sursa, 200),
    sursa_pentru: sir(o.sursa_pentru, 120),
    cheie_notificari: sir(o.cheie_notificari, 200),
  };
}

/** Pentru ce cont si mediu e sursa de plata: `test:<merchant>` / `live:<merchant>`. */
export function sursaPentru(c: Pick<VivaConfig, "sandbox" | "merchant_id">): string {
  return `${c.sandbox ? "test" : "live"}:${c.merchant_id}`;
}

/**
 * Gata de incasat? Pornita, cu toate cele patru date de acces SI cu sursa de plata creata pentru contul si mediul de
 * acum. Fara sursa, Viva n-ar sti unde sa intoarca clientul dupa plata (ar folosi sursa implicita a contului, cu
 * adresele comerciantului, nu ale noastre).
 */
export function vivaGata(raw: unknown): boolean {
  const c = citesteConfigViva(raw);
  return c.enabled && !!c.merchant_id && !!c.api_key && !!c.client_id && !!c.client_secret
    && !!c.cod_sursa && c.sursa_pentru === sursaPentru(c);
}

/**
 * Ce se scrie in `legatura_verificata` la o salvare.
 *
 * - Viva a dat un token SI cheia notificarilor chiar acum: verificata.
 * - S-a schimbat ceva din ce ajunge la Viva (cont, chei, mediu), dar nu s-a putut verifica: NEverificata.
 * - Nu s-a schimbat nimic din ce ajunge la Viva (titlul, comutatorul): ramane ce era.
 */
export function legaturaVerificataDupaSalvare(
  vechea: boolean,
  schimbateLaViva: boolean,
  verificare: "buna" | "necunoscut" | null,
): boolean {
  if (verificare === "buna") return true;
  if (schimbateLaViva) return false;
  return vechea;
}

/* ─── Verificarea formei, la salvare ──────────────────────────────────────── */

export const MERCHANT_ID_VALID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ex. `h19mdy4o…5fzl5.apps.vivapayments.com`. Litere, cifre, puncte, cratime. */
export const CLIENT_ID_VALID = /^[A-Za-z0-9._-]{8,200}$/;
/**
 * ⚠ API Key-ul Viva NU e alfanumeric: cel din contul de proba are semne (`^`, `&`, `%`, paranteze) si doar 6
 * caractere. Se cere numai „fara spatii”: o regula mai stricta ar refuza chei bune.
 */
export const API_KEY_VALID = /^\S{4,200}$/;
export const CLIENT_SECRET_VALID = /^\S{8,200}$/;
/**
 * ⚠ MARCAJUL SECRETELOR CIFRATE (lectia de la LibraPay si GP webpay, adusa aici pe 08.12.2026). Ce incepe cu `enc.v1.`
 * NU se cifreaza in baza (`privat.cripteaza` il socoteste deja cifrat): ar sta acolo in clar, iar la citire s-ar
 * decripta in nimic, deci Viva ar refuza fiecare plata. Regulile de forma de mai sus il lasau sa treaca (n-are spatii).
 */
const MARCAJ_CIFRAT = /^enc\.v1\./;

/**
 * Ce e gresit in forma configurarii, ca text pentru comerciant, sau `null`. Secretele goale sunt acceptate aici:
 * inseamna „pastreaza-le pe cele salvate” (vezi `pastreazaSecretele`).
 */
export function greseliConfigViva(c: Pick<VivaConfig, "merchant_id" | "api_key" | "client_id" | "client_secret">): string | null {
  if (!c.merchant_id) return "Merchant ID este obligatoriu.";
  if (!MERCHANT_ID_VALID.test(c.merchant_id)) return "Merchant ID are forma 1a2b3c4d-…-…-…-… (îl găsești în contul Viva, la Settings > API Access).";
  if (!c.client_id) return "Client ID este obligatoriu.";
  if (!CLIENT_ID_VALID.test(c.client_id)) return "Client ID nu arată ca unul Viva (se termină de obicei în .apps.vivapayments.com).";
  if (c.api_key && !API_KEY_VALID.test(c.api_key)) return "API Key nu poate conține spații.";
  if (MARCAJ_CIFRAT.test(c.api_key)) {
    return "API Key nu poate începe cu „enc.v1.”: așa ar rămâne necifrat. Copiază-l din nou din contul Viva, de la Settings > API Access.";
  }
  if (c.client_secret && !CLIENT_SECRET_VALID.test(c.client_secret)) return "Client Secret nu arată ca o cheie Viva: are cel puțin 8 caractere, fără spații.";
  if (MARCAJ_CIFRAT.test(c.client_secret)) {
    return "Client Secret nu poate începe cu „enc.v1.”: așa ar rămâne necifrat. Copiază-l din nou din contul Viva, de la Settings > API Access.";
  }
  return null;
}
