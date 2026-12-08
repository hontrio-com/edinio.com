/**
 * LibraPay: plata cu cardul prin Libra Internet Bank, pe pagina lor de plata (`pay_auth.php`).
 *
 * Fisa completa, cu sursele, ce s-a masurat si ce ramane ipoteza: `docs/plati/LIBRAPAY.md`.
 *
 * Modul PUR: nici `node:crypto`, nici baza, nici retea. Il citesc checkoutul, actiunile de comanda si panoul, deci
 * trebuie sa poata fi importat de oriunde, inclusiv din probe.
 *
 * ═══ CARE DOCUMENTATIE E CEA BUNA (05.12.2026) ═══
 *
 * `librapay.ro/documente/LibraPay_implementation_documentation_EN.pdf` e manualul procesatorului de carduri (formular
 * semnat, intoarcere, notificare IPN). `apibanking.librabank.ro/devportal` e portalul de API Banking al bancii
 * (conturi, plati din cont, depozite, PSD2): nu pomeneste nicaieri LibraPay si nu e un procesator de carduri.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA LIBRA (odata cu kitul; ghidul MerchantPro le numeste la fel) ═══
 *
 *   Nume merchant    MERCH_NAME, 1-50   intra in semnatura, NU pleaca in formular
 *   URL merchant     MERCH_URL, 1-50    la fel
 *   Merchant Email   EMAIL, 1-50        la fel
 *   ID Merchant      MERCHANT, 15 cifre („0000000” + Terminal, dupa manual); intra in semnatura
 *   Terminal         TERMINAL, 8 cifre  pleaca in formular si se intoarce in fiecare raspuns
 *   Merchant Key     SECRET, hexazecimal: cheia HMAC-SHA1 a fiecarui mesaj, in ambele sensuri
 *
 * ⚠ PRIMELE TREI SE SCRIU EXACT CUM LE-A DAT BANCA. Nu pleaca in formular: LibraPay isi reface sirul semnat cu
 * valorile din evidenta LUI. O litera, un spatiu ori un „www.” in plus inseamna alta semnatura, iar clientul vede o
 * eroare pe pagina LibraPay. Noi nu aflam nimic (nu exista niciun apel de verificare), deci aici nu se „curata”
 * nimic din ce a scris omul, in afara de spatiile de la capete.
 *
 * ⚠ LIBRAPAY NU ARE NICIUN API DE CITIT STAREA UNEI PLATI (in documentatia publica). Tot ce aflam vine prin doua
 * mesaje semnate cu aceeasi cheie: intoarcerea clientului (BACKREF) si notificarea IPN. De aceea „gata” nu poate
 * insemna „verificat la LibraPay”: inseamna doar ca avem tot ce cere semnatura.
 */

export type LibrapayConfig = {
  enabled: boolean;
  /** Mediul de test (`merchant.librapay.ro`), nu cel real. Pagina de test se deschide doar de pe IP-urile date de comerciant bancii. */
  sandbox: boolean;
  /** MERCH_NAME, exact cum l-a dat banca. */
  merchant_name: string;
  /** MERCH_URL, exact cum l-a dat banca. */
  merchant_url: string;
  /** EMAIL (adresa comerciantului din evidenta LibraPay), exact cum l-a dat banca. */
  merchant_email: string;
  /** MERCHANT: 15 cifre. */
  merchant_id: string;
  /** TERMINAL: 8 cifre. Gol in formular = ultimele 8 cifre din ID Merchant. */
  terminal: string;
  /** SECRET. Cheia de semnare, hexazecimala. */
  merchant_key: string;
};

/** Ce editeaza comerciantul in panou. Cheia vine mascata si, goala, inseamna „nu o schimba”. */
export type LibrapayConfigInput = LibrapayConfig;

/**
 * Eticheta metodei in formularul de comanda, cat timp comerciantul nu a scris alta in Setari, la Metode de plata.
 *
 * ⚠ FARA „TITLUL AFISAT” IN CONFIGURARE (05.12.2026). La ceilalti procesatori campul `title` se salveaza in
 * configurare si nu il citeste nimeni: eticheta vine numai din `payment_methods` (Setari, Metode de plata). Un camp
 * pe care omul il completeaza degeaba nu se mai adauga; panoul trimite direct la locul unde eticheta chiar se schimba.
 */
export const LIBRAPAY_TITLU_IMPLICIT = "Card online (LibraPay)";

export const LIBRAPAY_CONFIG_IMPLICITA: LibrapayConfig = {
  enabled: false,
  sandbox: true,
  merchant_name: "",
  merchant_url: "",
  merchant_email: "",
  merchant_id: "",
  terminal: "",
  merchant_key: "",
};

/** Adresele din manual (capitolul I, punctele E si G): formularul se trimite prin POST din browserul clientului. */
export const LIBRAPAY_ADRESA_REALA = "https://secure.librapay.ro/pay_auth.php";
export const LIBRAPAY_ADRESA_TEST = "https://merchant.librapay.ro/pay_auth.php";
/** Gazdele catre care browserul are voie sa trimita formularul (`form-action` din CSP, `next.config.ts`). */
export const LIBRAPAY_GAZDE = ["https://secure.librapay.ro", "https://merchant.librapay.ro"] as const;

/** Manualul: „CURRENCY: It must always be RON”. */
export const MONEDA_LIBRAPAY = "RON";

export function adresaPlatiiLibrapay(sandbox: boolean): string {
  return sandbox ? LIBRAPAY_ADRESA_TEST : LIBRAPAY_ADRESA_REALA;
}

/** Textul, fara spatiile de la capete. NIMIC altceva nu se schimba: valoarea intra octet cu octet in semnatura. */
const exact = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const cifre = (v: unknown, max: number): string => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\D+/g, "").slice(0, max) : "");

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu arunca, fiindca
 * o citeste si checkoutul.
 */
export function citesteConfigLibrapay(raw: unknown): LibrapayConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    sandbox: o.sandbox !== false,
    merchant_name: exact(o.merchant_name, 120),
    merchant_url: exact(o.merchant_url, 120),
    merchant_email: exact(o.merchant_email, 120),
    merchant_id: cifre(o.merchant_id, 15),
    terminal: cifre(o.terminal, 8),
    merchant_key: exact(o.merchant_key, 200).replace(/\s+/g, ""),
  };
}

export const ID_MERCHANT_VALID = /^\d{15}$/;
export const TERMINAL_VALID = /^\d{8}$/;
/**
 * Cheia din exemplul manualului are 32 de cifre hexazecimale (`00112233445566778899AABBCCDDEEFF`). Se cere o forma
 * rezonabila, nu exact 32: o cheie de alta lungime data vreodata de banca n-are voie sa blocheze salvarea. Numar PAR
 * de cifre: `pack('H*')` din PHP ar completa singur ultima jumatate de octet, iar noi nu ghicim cum.
 */
export const CHEIE_HEX_VALIDA = /^(?:[0-9A-Fa-f]{2}){8,64}$/;
const EMAIL_VALID = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/**
 * ID Merchant si Terminalul, din ce a scris omul. Banca da de obicei numai „ID Merchant”; manualul spune ca el e
 * „0000000 + Terminal”, deci:
 *   - 15 cifre: terminalul e ultimele 8 (daca omul n-a scris altul);
 *   - 8 cifre: omul a scris terminalul in locul ID-ului, iar ID-ul se face din el.
 */
export function identificatoriLibrapay(
  idMerchant: string,
  terminal: string,
): { merchant_id: string; terminal: string } | { eroare: string } {
  const id = cifre(idMerchant, 20);
  const t = cifre(terminal, 20);
  if (t && !TERMINAL_VALID.test(t)) return { eroare: "Terminalul are exact 8 cifre." };
  if (ID_MERCHANT_VALID.test(id)) return { merchant_id: id, terminal: t || id.slice(-8) };
  if (TERMINAL_VALID.test(id)) return { merchant_id: `0000000${id}`, terminal: t || id };
  if (!id) return { eroare: "ID Merchant este obligatoriu." };
  return { eroare: "ID Merchant are 15 cifre (de obicei 0000000 urmat de cele 8 cifre ale terminalului)." };
}

/**
 * ⚠ CHEIA POATE SOSI NEDECRIPTATA (06.12.2026). `store_settings` e o vedere care decripteaza numai pentru cheia de
 * serviciu: citita cu clientul omului (Setari la Metode de plata, lista de integrari), cheia vine ca `enc.v1.…`. Forma
 * ei nu se poate verifica acolo, dar se stie ca e scrisa, iar salvarea nu lasa sa treaca decat una valida.
 */
const CHEIE_NEDECRIPTATA = /^enc\.v1\./;

/** Pornita si cu toate datele comerciantului care intra in semnatura (fara cheie). */
function dateleComerciantului(c: LibrapayConfig): boolean {
  return c.enabled
    && !!c.merchant_name && !!c.merchant_url && !!c.merchant_email
    && ID_MERCHANT_VALID.test(c.merchant_id) && TERMINAL_VALID.test(c.terminal);
}

/**
 * Gata de oferit la comanda? Pornita si cu TOT ce intra in semnatura: fara oricare dintre ele, pagina LibraPay refuza
 * cererea, iar fara cheie nu putem verifica nici raspunsul.
 *
 * ⚠ RASPUNDE LA FEL CU CHEIA DECRIPTATA SI CU CEA NEDECRIPTATA. Regula e citita si de pagini care citesc configurarea
 * cu clientul omului: cu o regula care cerea cheia in clar, Setarile nu aratau randul LibraPay la Metode de plata
 * (eticheta si ordinea nu se puteau schimba), iar lista de integrari il arata oprit, desi magazinul incasa prin el
 * (vazut pe demo, 06.12.2026). Cine SEMNEAZA intreaba `librapayPoateSemna`.
 */
export function librapayGata(raw: unknown): boolean {
  const c = citesteConfigLibrapay(raw);
  return dateleComerciantului(c) && (CHEIE_HEX_VALIDA.test(c.merchant_key) || CHEIE_NEDECRIPTATA.test(c.merchant_key));
}

/**
 * Se poate semna o cerere ACUM? Tot ce cere `librapayGata`, cu cheia in clar (decriptata, hexazecimala). O intreaba
 * pornirea platii, pagina formularului si salvarea configurarii, care citesc cu cheia de serviciu.
 */
export function librapayPoateSemna(raw: unknown): boolean {
  const c = citesteConfigLibrapay(raw);
  return dateleComerciantului(c) && CHEIE_HEX_VALIDA.test(c.merchant_key);
}

/** Lungimea in OCTETI (UTF-8): asa numara `strlen` din PHP, iar manualul da limitele in caractere de un octet. */
function octeti(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** Campurile pe care le completeaza omul (fara comutatoare). */
export type CampLibrapay = "merchant_name" | "merchant_url" | "merchant_email" | "merchant_id" | "terminal" | "merchant_key";

/**
 * Prima greseala din forma configurarii: campul si textul pentru comerciant, sau `null`. Cheia goala e acceptata aici:
 * inseamna „pastreaz-o pe cea salvata”.
 */
export function gresealaConfigLibrapay(c: LibrapayConfig): { camp: CampLibrapay; mesaj: string } | null {
  if (!c.merchant_name) return { camp: "merchant_name", mesaj: "Numele comerciantului (Nume merchant) este obligatoriu." };
  if (octeti(c.merchant_name) > 50) {
    return { camp: "merchant_name", mesaj: "Numele comerciantului are cel mult 50 de caractere. Copiază-l exact din datele primite de la Libra." };
  }
  if (!c.merchant_url) return { camp: "merchant_url", mesaj: "Adresa site-ului (URL merchant) este obligatorie." };
  if (octeti(c.merchant_url) > 50) {
    return { camp: "merchant_url", mesaj: "URL merchant are cel mult 50 de caractere. Copiază-l exact din datele primite de la Libra." };
  }
  if (!c.merchant_email) return { camp: "merchant_email", mesaj: "Adresa de e-mail (Merchant Email) este obligatorie." };
  if (octeti(c.merchant_email) > 50 || !EMAIL_VALID.test(c.merchant_email)) {
    return {
      camp: "merchant_email",
      mesaj: "Merchant Email nu arată ca o adresă de e-mail de cel mult 50 de caractere. Copiaz-o exact din datele primite de la Libra.",
    };
  }
  if (!ID_MERCHANT_VALID.test(c.merchant_id)) {
    return { camp: "merchant_id", mesaj: "ID Merchant are 15 cifre (de obicei 0000000 urmat de cele 8 cifre ale terminalului)." };
  }
  if (!TERMINAL_VALID.test(c.terminal)) return { camp: "terminal", mesaj: "Terminalul are exact 8 cifre." };
  if (c.merchant_key && !CHEIE_HEX_VALIDA.test(c.merchant_key)) {
    return {
      camp: "merchant_key",
      mesaj: "Merchant Key nu arată ca o cheie LibraPay: are doar cifre și litere de la A la F (de obicei 32), fără spații.",
    };
  }
  return null;
}

/** Ce e gresit in forma configurarii, ca text pentru comerciant, sau `null`. */
export function greseliConfigLibrapay(c: LibrapayConfig): string | null {
  return gresealaConfigLibrapay(c)?.mesaj ?? null;
}

/** ID Merchant nu e „0000000 + Terminal”, cum spune manualul. Nu e o greseala sigura, deci panoul doar o arata. */
export function identificatoriNeobisnuiti(c: Pick<LibrapayConfig, "merchant_id" | "terminal">): boolean {
  return ID_MERCHANT_VALID.test(c.merchant_id) && TERMINAL_VALID.test(c.terminal) && c.merchant_id !== `0000000${c.terminal}`;
}
