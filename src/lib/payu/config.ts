/**
 * PayU: platile online prin platforma PayU „GPO Europe” (numita de ei si „Single Platform”).
 *
 * Fisa completa, cu tot ce s-a masurat pe fir si ce ramane ipoteza: `docs/plati/PAYU.md`.
 *
 * Modul PUR: nici `node:crypto`, nici baza, nici retea. Il citesc checkoutul, actiunile de comanda si
 * panoul, deci trebuie sa poata fi importat de oriunde, inclusiv din probe.
 *
 * ═══ DE CE ACEASTA PLATFORMA SI NU `secure.payu.ro` (05.12.2026) ═══
 *
 * PayU are pentru Romania doua documentatii. Cea veche, `secure.payu.ro/docs` („API v4”,
 * `POST /v4/payments/authorize`, semnatura HMAC), e platforma GECAD a fostului PayU Romania. Ghidul lor
 * „GECAD Reintegration Tips” (developers.payu.com/europe/docs/gecad-singleplatform-reintegration) spune
 * ca ea se muta pe platforma unica GPO Europe: OAuth2, `POST /api/v2_1/orders`, notificari semnate.
 * Pe aceea o folosim: e cea pe care sunt adusi si comerciantii vechi.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA PAYU (panoul lor, punctul de vanzare / POS) ═══
 *
 *   POS ID (pos_id)            identifica punctul de vanzare; nu e secret;
 *   client_id (OAuth)          aproape mereu IDENTIC cu POS ID; PayU refuza o comanda la care difera
 *                              (403 `INVALID_AUTH_FOR_THIS_ORDER`), deci gol = POS ID;
 *   client_secret (OAuth)      SECRET: cu el se cere tokenul pentru orice apel;
 *   second key (MD5)           SECRET: semneaza notificarile PayU (`OpenPayu-Signature`).
 *
 * ⚠ Punctul de vanzare trebuie sa fie in LEI: comanda pleaca mereu in RON, iar un punct in alta moneda
 * o refuza (`ERROR_INCONSISTENT_CURRENCIES`, masurat pe mediul lor de test).
 */

export type PayuConfig = {
  enabled: boolean;
  /** Mediul de test PayU (`secure.snd.payu.com`), nu cel real. */
  sandbox: boolean;
  /** Punctul de vanzare (POS ID). Numai cifre. */
  pos_id: string;
  /** `client_id` pentru OAuth. Gol = acelasi cu POS ID, cum e la aproape toate punctele. */
  client_id: string;
  /** SECRET. `client_secret` pentru OAuth. */
  client_secret: string;
  /** SECRET. „Second key (MD5)”: cu el se verifica semnatura fiecarei notificari. */
  second_key: string;
  /** Eticheta din formularul de comanda (o gestioneaza si „Metode de plata”). */
  title: string;
  /**
   * PayU a primit datele de acces la salvarea care le-a scris (un token cerut chiar atunci). NU e secret si NU
   * vine din formular: il pune serverul (`legaturaVerificataDupaSalvare`). Panoul bifeaza „Legatura cu PayU
   * verificata” numai pe el, nu pe „configurat”: o salvare facuta cand PayU n-a raspuns nu e o legatura verificata.
   */
  legatura_verificata: boolean;
};

/**
 * Ce editeaza comerciantul in panou. Secretele vin mascate si, goale, inseamna „nu le schimba”.
 * `legatura_verificata` venit de aici se ignora: il hotaraste serverul.
 */
export type PayuConfigInput = PayuConfig;

export const PAYU_TITLU_IMPLICIT = "Card online (PayU)";

export const PAYU_CONFIG_IMPLICITA: PayuConfig = {
  enabled: false,
  sandbox: true,
  pos_id: "",
  client_id: "",
  client_secret: "",
  second_key: "",
  title: PAYU_TITLU_IMPLICIT,
  legatura_verificata: false,
};

export const PAYU_PROD_URL = "https://secure.payu.com";
export const PAYU_SANDBOX_URL = "https://secure.snd.payu.com";

/** Vitrinele Edinio vand in lei; punctul de vanzare PayU trebuie sa fie in lei. */
export const MONEDA_PAYU = "RON";

export function adresaApiPayu(sandbox: boolean): string {
  return sandbox ? PAYU_SANDBOX_URL : PAYU_PROD_URL;
}

const sir = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu
 * arunca, fiindca o citeste si checkoutul.
 */
export function citesteConfigPayu(raw: unknown): PayuConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    sandbox: o.sandbox !== false,
    pos_id: sir(o.pos_id, 40),
    client_id: sir(o.client_id, 80),
    client_secret: sir(o.client_secret, 200),
    second_key: sir(o.second_key, 200),
    title: sir(o.title, 40) || PAYU_TITLU_IMPLICIT,
    legatura_verificata: o.legatura_verificata === true,
  };
}

/**
 * Ce se scrie in `legatura_verificata` la o salvare.
 *
 * - PayU a dat un token chiar acum: verificata.
 * - S-a schimbat ceva din ce ajunge la PayU (POS ID, client_id, client_secret, mediul), dar nu s-a putut
 *   verifica (PayU n-a raspuns, ori nu exista secret): NEverificata. Bifa veche era pentru alte date.
 * - Nu s-a schimbat nimic din ce ajunge la PayU (titlul, comutatorul, second key): ramane ce era.
 */
export function legaturaVerificataDupaSalvare(
  vechea: boolean,
  schimbateLaPayu: boolean,
  verificare: "buna" | "necunoscut" | null,
): boolean {
  if (verificare === "buna") return true;
  if (schimbateLaPayu) return false;
  return vechea;
}

/** `client_id`-ul cu care se cere tokenul: cel scris, sau POS ID cand e gol. */
export function clientIdPayu(c: Pick<PayuConfig, "pos_id" | "client_id">): string {
  return c.client_id || c.pos_id;
}

/**
 * Gata de incasat? Pornita, cu punctul de vanzare, cu secretul OAuth SI cu cheia notificarilor.
 *
 * ⚠ Fara „second key”, notificarile PayU nu se pot verifica, deci o plata facuta de un client care
 * inchide tabul inainte de intoarcere ar ajunge la comanda abia prin cron. Ca la tbi (cheia de
 * criptare): o integrare care nu-si poate citi vestile nu e gata.
 */
export function payuGata(raw: unknown): boolean {
  const c = citesteConfigPayu(raw);
  return c.enabled && !!c.pos_id && !!c.client_secret && !!c.second_key;
}

/* ─── Verificarea formei, la salvare ──────────────────────────────────────── */

export const POS_ID_VALID = /^\d{1,12}$/;
export const CLIENT_ID_VALID = /^[A-Za-z0-9_-]{1,80}$/;
/**
 * Cheile PayU sunt 32 de caractere hexazecimale (pagina lor de intrebari: „32 characters (digits or
 * lowercase letters a-f)”). Se cere doar o forma rezonabila, nu exact 32: o cheie de alta lungime
 * data vreodata de PayU n-are voie sa blocheze salvarea. Spatiul din mijloc e insa sigur o greseala.
 */
export const CHEIE_VALIDA = /^[A-Za-z0-9]{16,128}$/;

/**
 * Ce e gresit in forma configurarii, ca text pentru comerciant, sau `null`. Secretele goale sunt
 * acceptate aici: inseamna „pastreaza-le pe cele salvate” (vezi `pastreazaSecretele`).
 */
export function greseliConfigPayu(c: PayuConfig): string | null {
  if (!c.pos_id) return "POS ID este obligatoriu.";
  if (!POS_ID_VALID.test(c.pos_id)) return "POS ID are numai cifre (îl găsești în panoul PayU, la punctul de vânzare).";
  if (c.client_id && !CLIENT_ID_VALID.test(c.client_id)) return "client_id are doar litere și cifre.";
  if (c.client_secret && !CHEIE_VALIDA.test(c.client_secret)) {
    return "client_secret nu arată ca o cheie PayU: are 32 de litere și cifre, fără spații.";
  }
  if (c.second_key && !CHEIE_VALIDA.test(c.second_key)) {
    return "Second key nu arată ca o cheie PayU: are 32 de litere și cifre, fără spații.";
  }
  return null;
}
