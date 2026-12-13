/**
 * Abonatul trimis de OptinMonster prin webhook, adus la forma noastra. Pur: fara retea, fara baza.
 *
 * ═══ CE TRIMIT EI (optinmonster.com/docs, „How to Connect OptinMonster with a Webhook”) ═══
 *
 *   { lead: { email, ipAddress, referrer, timestamp, privacyConsent, firstName, lastName, phone },
 *     lead_options: { list, tags[], data{} },
 *     campaign: { id, title },
 *     meta: { <id camp>: valoare },            campurile in plus ale formularului
 *     smart_tags: { page_url, coupon_code, coupon_label, ... } }
 *
 * Integrarile facute inainte de 30.11.2023 (versiunea 1) nu au `privacyConsent`. `ipAddress` lipseste
 * cand comerciantul a oprit „Store IP Addresses?” in OptinMonster.
 *
 * ⚠ TOT CE VINE E TEXT SCRIS DE UN STRAIN (vizitatorul, prin formularul campaniei). Se taie la lungimi
 * fixe, se pastreaza numai valori simple (text, numar, da/nu), iar in panou se afiseaza ca text.
 *
 * ⚠ ADRESA IP NU SE PASTREAZA. Nu e de folos comerciantului in „Mesaje”, iar a o tine ar fi o data
 * personala in plus fara rost.
 */

export type AbonatOM = {
  /** Adresa de email, sau sirul gol la o campanie care cere numai telefonul. */
  email: string;
  nume: string;
  telefon: string;
  /** Identificatorul campaniei (20 de litere si cifre) sau sirul gol. */
  campanieId: string;
  /** Titlul campaniei, cum l-a scris comerciantul in OptinMonster. */
  campanie: string;
  /** Pagina pe care s-a completat formularul. */
  pagina: string;
  /** `true` / `false` din `privacyConsent`; `null` cand campul lipseste (integrare veche sau fara bifa). */
  acord: boolean | null;
  cupon: string;
  /** Campurile in plus ale formularului (`meta`), cel mult `MAX_CAMPURI`. */
  campuri: { label: string; value: string }[];
  /** Momentul trimiterii, cum l-au scris ei; pentru recunoasterea unei retrimiteri. */
  moment: string;
};

const MAX_CAMPURI = 12;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

function obiect(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** O valoare simpla, ca text pe un rand, taiata la `max`. Orice altceva (obiecte, liste) devine sirul gol. */
function text(v: unknown, max: number): string {
  const s = typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? (v ? "Da" : "Nu") : "";
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Adresa unei pagini: numai `http(s)`, fara ce urmeaza dupa `#`. */
function adresa(v: unknown): string {
  const s = text(v, 500);
  return /^https?:\/\//i.test(s) ? s.split("#")[0] : "";
}

/** Adresa de email in forma in care o comparam si o pastram: fara spatii, cu litere mici. */
export function emailCurat(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase().slice(0, 200) : "";
  return EMAIL.test(s) ? s : "";
}

/**
 * Abonatul din corpul cererii, sau `null` cand corpul nu poarta nici o adresa de email buna, nici un telefon
 * (asa arata si o cerere de proba a conexiunii, fara date).
 */
export function citesteAbonatul(corp: unknown): AbonatOM | null {
  const c = obiect(corp);
  const lead = obiect(c.lead);
  const email = emailCurat(lead.email);
  const telefon = text(lead.phone, 40);
  if (!email && !telefon) return null;

  const campanie = obiect(c.campaign);
  const etichete = obiect(c.smart_tags);
  const idBrut = text(campanie.id, 40);

  const campuri: { label: string; value: string }[] = [];
  for (const [cheie, valoare] of Object.entries(obiect(c.meta))) {
    if (campuri.length >= MAX_CAMPURI) break;
    const label = text(cheie, 60);
    const value = text(valoare, 300);
    if (label && value) campuri.push({ label, value });
  }

  const prenume = text(lead.firstName, 60);
  const familie = text(lead.lastName, 60);

  return {
    email,
    nume: [prenume, familie].filter(Boolean).join(" ").slice(0, 120),
    telefon,
    campanieId: /^[a-z0-9]{20}$/i.test(idBrut) ? idBrut.toLowerCase() : "",
    campanie: text(campanie.title, 120),
    pagina: adresa(etichete.page_url) || adresa(lead.referrer),
    acord: typeof lead.privacyConsent === "boolean" ? lead.privacyConsent : null,
    cupon: text(etichete.coupon_code, 60),
    campuri,
    moment: text(lead.timestamp, 20),
  };
}

/** Randurile aratate in „Mesaje”, in ordinea in care le citeste omul. */
export function campuriMesaj(a: AbonatOM): { label: string; value: string }[] {
  return [
    ...(a.email ? [{ label: "Email", value: a.email }] : []),
    ...(a.nume ? [{ label: "Nume", value: a.nume }] : []),
    ...(a.telefon ? [{ label: "Telefon", value: a.telefon }] : []),
    ...(a.campanie ? [{ label: "Campanie", value: a.campanie }] : []),
    ...(a.pagina ? [{ label: "Pagina", value: a.pagina }] : []),
    ...(a.acord === null ? [] : [{ label: "Acord (bifa din campanie)", value: a.acord ? "Da" : "Nu" }]),
    ...(a.cupon ? [{ label: "Cod cupon", value: a.cupon }] : []),
    ...a.campuri,
  ];
}

/**
 * Cheia dupa care se recunoaste aceeasi trimitere venita a doua oara (o reluare a lor): campania, adresa (sau
 * telefonul, cand adresa lipseste) si momentul scris de ei. Fara moment, raman campania si adresa.
 */
export function cheiaTrimiterii(a: AbonatOM): string {
  return [a.campanieId || a.campanie, a.email || a.telefon, a.moment].join("|").slice(0, 300);
}

/** Etichetele cu care abonatul pleaca la furnizorul de newsletter (acolo unde furnizorul are etichete). */
export function eticheteAbonat(a: AbonatOM): string[] {
  return ["OptinMonster", ...(a.campanie ? [a.campanie.slice(0, 60)] : [])];
}

/**
 * Abonatul pleaca si la furnizorii de newsletter? Numai cu o adresa de email, cand comerciantul a pornit
 * trimiterea si, daca cere acordul, numai cu bifa din campanie pusa (`privacyConsent: true`). Un acord lipsa
 * nu e un acord.
 */
export function pleacaLaNewsletter(a: AbonatOM, reguli: { newsletter: boolean; cere_acord: boolean }): boolean {
  if (!reguli.newsletter || !a.email) return false;
  return reguli.cere_acord ? a.acord === true : true;
}
