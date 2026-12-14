/**
 * OptinMonster in magazin (`store_settings.optinmonster_config`): ferestre, bare si formulare de abonare
 * facute de comerciant in contul lui OptinMonster si aratate in vitrina de scriptul lor.
 *
 * ═══ CE E PUBLIC SI CE E SECRET ═══
 *
 * `cont` (Account ID) si `utilizator` (User ID) sunt PUBLICE prin definitie: stau in codul de instalare,
 * deci in pagina fiecarui vizitator. Cu ele scriptul cere campaniile contului pentru domeniul paginii.
 *
 * `webhook_secret` e singura valoare care nu are voie sa ajunga la un strain: sta in adresa la care
 * OptinMonster ne trimite abonatii (webhookul lor nu are alta autentificare). In baza e criptat
 * (`privat.campuri_secrete`), dar comerciantul trebuie sa-l CITEASCA, ca sa copieze adresa: de aceea nu e
 * in `CAMPURI_SECRETE` (`src/lib/integrari/secrete.ts`, lista campurilor mascate spre browser). Ca la
 * `notice_config.webhook_secret` si `innoship_config.webhook_secret`. Sta la PRIMUL NIVEL al obiectului:
 * criptarea din baza lucreaza numai acolo. `optinmonster-legat.test.ts` compara numele cu migratia.
 *
 * ═══ NU SE CERE NICIO CHEIE API ═══
 *
 * OptinMonster nu are o documentatie publica pentru un API de server (cautat pe 12.12.2026); cheia API
 * exista doar pentru pluginul lor de WordPress. Tot ce face integrarea se sprijina pe lucruri documentate:
 * codul de instalare, API-ul de evenimente din pagina, atribuirea veniturilor din JavaScript si webhookul.
 *
 * ⚠ Fara `server-only`: il citesc si pagina din panou, si layoutul vitrinei, si probele.
 */

export type AbonatiOptinMonster = {
  /** Abonatii trimisi de webhook ajung in „Mesaje”. */
  activ: boolean;
  /** Si la furnizorii de newsletter conectati (Mailchimp, Brevo, Klaviyo, theMarketer). PORNESTE OPRIT. */
  newsletter: boolean;
  /** La furnizori pleaca numai cine a bifat acordul din campanie (`lead.privacyConsent`). */
  cere_acord: boolean;
};

export type OptinMonsterConfig = {
  activ: boolean;
  /** Account ID (`data-account`). Public. */
  cont: string;
  /** User ID (`data-user`). Public. */
  utilizator: string;
  /** Pe pagina de multumire, valoarea comenzii pleaca la OptinMonster (Revenue Attribution). */
  venituri: boolean;
  abonati: AbonatiOptinMonster;
  /** Secretul din adresa webhookului. Criptat in baza; il scrie numai serverul. */
  webhook_secret?: string;
};

/** Campurile criptate in baza. ⚠ Aceeasi lista ca in migratie (`privat.campuri_secrete`). */
export const SECRETE_OPTINMONSTER = ["webhook_secret"] as const;

export const ABONATI_IMPLICITI: AbonatiOptinMonster = { activ: false, newsletter: false, cere_acord: true };

export const OPTINMONSTER_GOL: OptinMonsterConfig = {
  activ: false,
  cont: "",
  utilizator: "",
  venituri: true,
  abonati: ABONATI_IMPLICITI,
};

/** Scriptul lor, asa cum il da codul de instalare. O singura adresa: varianta cu domeniu propriu nu e sustinuta. */
export const SCRIPT_OPTINMONSTER = "https://a.omappapi.com/app/js/api.min.js";

/* ═══ Forma identificatorilor ═══
 *
 * Ajung in atributele scriptului si in numele unei variabile globale (`om<cont>_<utilizator>`), deci se
 * primesc numai cifre. Daca numerele sunt si ale unui cont adevarat, o stie doar OptinMonster.
 */

/** Account ID sau User ID: un numar intreg pozitiv, fara zerouri in fata. */
export function idValid(v: unknown): v is string {
  return typeof v === "string" && /^[1-9][0-9]{0,11}$/.test(v);
}

/** Identificatorul unei campanii: 20 de litere si cifre (aceeasi regula ca in scriptul lor). */
export function campanieValida(v: unknown): v is string {
  return typeof v === "string" && /^[a-z0-9]{20}$/i.test(v);
}

/** Secretul din adresa webhookului: 24 de octeti in base64url, scrisi de server. */
export function secretWebhookValid(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{24,64}$/.test(v);
}

/** Valorile scrise de om se curata o singura data: spatiile de la copiere nu fac parte din numar. */
export function curata(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : "";
}

/** Numele obiectului global pe care il face scriptul lor: `om<cont>_<utilizator>` (documentat, cu `reset()`). */
export function numeleGlobal(cont: string, utilizator: string): string {
  return `om${cont}_${utilizator}`;
}

/* ═══ Ce a lipit omul ═══ */

export type CodCitit =
  /** Codul de instalare la nivel de cont („Account-Wide Embed Code”): are ambele numere. */
  | { fel: "cont"; cont: string; utilizator: string }
  /** Codul unei singure campanii: are utilizatorul si campania, dar NU contul. */
  | { fel: "campanie"; campanie: string }
  | null;

/**
 * Scoate identificatorii din codul de instalare lipit de comerciant.
 *
 * Formele documentate (optinmonster.com/docs, „embed”): fragmentul care se termina in
 * `})(document,<utilizator>,<cont>);` si, la o singura campanie, in `})(document,<utilizator>,'<campanie>');`.
 * Se accepta si un `<script data-user="…" data-account="…">`. ⚠ ORDINEA: intai utilizatorul, apoi contul.
 *
 * Nu se executa nimic din ce s-a lipit: se citesc doar numerele.
 */
export function citesteCodul(text: unknown): CodCitit {
  if (typeof text !== "string") return null;
  const t = text.slice(0, 8000);

  const apel = /\(\s*document\s*,\s*([0-9]{1,12})\s*,\s*([0-9]{1,12})\s*\)/.exec(t);
  if (apel) {
    const [, utilizator, cont] = apel;
    return idValid(utilizator) && idValid(cont) ? { fel: "cont", cont, utilizator } : null;
  }

  const atributUtilizator = /data-user\s*=\s*["']?([0-9]{1,12})/i.exec(t);
  const atributCont = /data-account\s*=\s*["']?([0-9]{1,12})/i.exec(t);
  if (atributUtilizator && atributCont) {
    const utilizator = atributUtilizator[1];
    const cont = atributCont[1];
    return idValid(utilizator) && idValid(cont) ? { fel: "cont", cont, utilizator } : null;
  }

  const oCampanie =
    /\(\s*document\s*,\s*[0-9]{1,12}\s*,\s*(?:["']|&#0?39;|&quot;)([a-z0-9]{20})(?:["']|&#0?39;|&quot;)\s*\)/i.exec(t)
    ?? /data-campaign\s*=\s*["']?([a-z0-9]{20})(?![a-z0-9])/i.exec(t);
  if (oCampanie) return { fel: "campanie", campanie: oCampanie[1].toLowerCase() };

  return null;
}

/**
 * Identificatorul unei campanii, din ce a lipit omul in blocul „Campanie OptinMonster”: numai
 * identificatorul, locul din pagina dat de OptinMonster (`<div id="om-…-holder"></div>`), codul campaniei
 * sau o legatura MonsterLink. Sirul gol cand nu se recunoaste nimic.
 */
export function campaniaDin(text: unknown): string {
  if (typeof text !== "string") return "";
  const t = text.trim().slice(0, 8000);
  if (campanieValida(t)) return t.toLowerCase();
  const loc = /om-([a-z0-9]{20})-holder/i.exec(t);
  if (loc) return loc[1].toLowerCase();
  const legatura = /monstercampaigns\.com\/c\/([a-z0-9]{20})(?![a-z0-9])/i.exec(t);
  if (legatura) return legatura[1].toLowerCase();
  const cod = citesteCodul(t);
  return cod?.fel === "campanie" ? cod.campanie : "";
}

/* ═══ Citirea din baza ═══ */

function bool(v: unknown, implicit: boolean): boolean {
  return typeof v === "boolean" ? v : implicit;
}

export function abonatiDin(brut: unknown): AbonatiOptinMonster {
  const a = (brut && typeof brut === "object" ? brut : {}) as Partial<Record<keyof AbonatiOptinMonster, unknown>>;
  return {
    activ: bool(a.activ, ABONATI_IMPLICITI.activ),
    newsletter: bool(a.newsletter, ABONATI_IMPLICITI.newsletter),
    cere_acord: bool(a.cere_acord, ABONATI_IMPLICITI.cere_acord),
  };
}

/**
 * Configurarea citita din baza, adusa la forma ei: campurile lipsa iau implicitul, valorile necunoscute se
 * arunca. Secretul trece neatins (poate fi in clar, cifrat `enc.v1.…` sau lipsa, dupa cine a citit).
 */
export function citesteOptinMonster(brut: unknown): OptinMonsterConfig {
  if (!brut || typeof brut !== "object") return { ...OPTINMONSTER_GOL, abonati: { ...ABONATI_IMPLICITI } };
  const b = brut as Record<string, unknown>;
  const iesire: OptinMonsterConfig = {
    activ: b.activ === true,
    cont: curata(b.cont),
    utilizator: curata(b.utilizator),
    venituri: bool(b.venituri, OPTINMONSTER_GOL.venituri),
    abonati: abonatiDin(b.abonati),
  };
  if (typeof b.webhook_secret === "string" && b.webhook_secret) iesire.webhook_secret = b.webhook_secret;
  return iesire;
}

/** Contul e legat: ambele numere, in forma buna. */
export function optinMonsterLegat(c: unknown): boolean {
  if (!c || typeof c !== "object") return false;
  const s = c as Partial<OptinMonsterConfig>;
  return idValid(curata(s.cont)) && idValid(curata(s.utilizator));
}

/**
 * OptinMonster e pornit si legat. ⚠ Nu spune ca se si VEDE in magazin: scriptul se incarca numai pe
 * domeniul propriu al magazinului (vezi `vitrinaOptinMonster` si layoutul vitrinei). Cardul din Integrari
 * cere si domeniul.
 */
export function optinMonsterGata(c: unknown): boolean {
  return optinMonsterLegat(c) && (c as Partial<OptinMonsterConfig>).activ === true;
}

/**
 * Abonatii trimisi prin webhook se primesc: contul e legat si primirea e pornita.
 *
 * ⚠ NU TINE de comutatorul „Campaniile in magazin” (`activ`). Acela scoate scriptul din vitrina; primirea are
 * comutatorul ei. Cat au fost legate, un magazin cu campaniile oprite (sau fara domeniu propriu, unde nici nu
 * se pot porni) arata in panou adresa webhookului si bifa „Abonatii ajung in Mesaje”, iar serverul arunca in
 * tacere abonatii trimisi la ea: masurat la proba cu sesiune din 14.12.2026.
 */
export function optinMonsterPrimeste(c: unknown): boolean {
  return optinMonsterLegat(c) && abonatiDin((c as Partial<OptinMonsterConfig>).abonati).activ;
}

/* ═══ Ce stie vitrina ═══ */

/** Campurile aduse in antetul magazinului, prin cale JSON (`om_*` in `incarcaAntetMagazin`). */
export type SetariOMBrute = {
  om_activ?: unknown;
  om_cont?: unknown;
  om_utilizator?: unknown;
  om_venituri?: unknown;
};

/** Ce primeste vitrina: NUMAI cele doua numere publice si comutatorul veniturilor. */
export type VitrinaOM = { cont: string; utilizator: string; venituri: boolean };

/**
 * Starea OptinMonster pentru vitrina, sau `null` cand scriptul nu are ce cauta in pagina. Pura.
 *
 * ⚠ Secretul webhookului nici nu ajunge aici: citirea de antet cere doar caile JSON de mai sus.
 * ⚠ Gazda NU se judeca aici: vitrina intreaba `optinMonsterPeCerere` (`vitrina.ts`), care adauga domeniul
 *   propriu si magazinul oprit. Functia asta ramane pentru locurile care vor doar „e pornit si legat?”.
 */
export function vitrinaOptinMonster(s: SetariOMBrute | null | undefined): VitrinaOM | null {
  if (!s || s.om_activ !== true) return null;
  const cont = curata(s.om_cont);
  const utilizator = curata(s.om_utilizator);
  if (!idValid(cont) || !idValid(utilizator)) return null;
  return { cont, utilizator, venituri: bool(s.om_venituri, OPTINMONSTER_GOL.venituri) };
}

/**
 * OptinMonster pe gazda cererii, sau `null`: partea PURA a hotararii, fara nicio citire. Peste ea vine
 * abonamentul magazinului (o citire, facuta numai cand aici raspunsul e „da”): paginile intreaba
 * `optinMonsterPeCerere` (`vitrina.ts`), iar layoutul vitrinei pune scriptul sub `DoarLaMagazinPornit`.
 *
 * ⚠ NUMAI PE DOMENIUL PROPRIU AL MAGAZINULUI. Campaniile OptinMonster pot purta JavaScript scris de
 * comerciant („Custom JavaScript”), iar scriptul lor tine minte vizitatorul in cookie-uri puse pe tot
 * domeniul (`path=/`). Pe gazda platformei (`www.edinio.com/<magazin>`) toate magazinele si panoul stau pe
 * ACEEASI origine: codul unui comerciant ar rula cu sesiunea altuia, iar cookie-urile unui magazin s-ar
 * amesteca cu ale celorlalte. Aceeasi regula ca la contul de client si la chatul de suport.
 *
 * ⚠ Un magazin oprit nu primeste scriptul: paginile lui arata ecranul de indisponibilitate, iar o fereastra
 * de abonare deasupra lui ar promite un magazin care nu vinde. Aici se vede numai suspendarea (termenul de
 * gratie trecut); magazinul fara abonament il opresc `optinMonsterPeCerere` si `DoarLaMagazinPornit`.
 */
export function optinMonsterPeGazda(intrare: {
  setari: SetariOMBrute | null | undefined;
  /** Cererea e servita chiar pe domeniul propriu al magazinului (`esteDomeniulPropriu`). */
  peDomeniuPropriu: boolean;
  suspendatPana: string | null | undefined;
  acum?: Date;
}): VitrinaOM | null {
  if (!intrare.peDomeniuPropriu) return null;
  if (intrare.suspendatPana) {
    const pana = new Date(intrare.suspendatPana);
    if (!Number.isNaN(pana.getTime()) && pana < (intrare.acum ?? new Date())) return null;
  }
  return vitrinaOptinMonster(intrare.setari);
}

/* ═══ Adresa webhookului ═══ */

/** Calea la care OptinMonster trimite abonatii. Magazinul se gaseste dupa id, secretul se compara. */
export function caleaWebhookului(businessId: string, secret: string): string {
  return `/api/optinmonster/webhook/${businessId}/${secret}`;
}

/* ═══ Texte pentru panou ═══ */

/** Paragraful pentru Politica de confidentialitate a magazinului. Cu diacritice: il citeste clientul final. */
export function paragrafPolitica(abonatiLaNoi: boolean, venituri: boolean): string {
  const parti = [
    "Magazinul folosește OptinMonster (serviciu al Retyp, LLC, cu servere în Statele Unite) pentru ferestre, bare și formulare de abonare. " +
    "Scriptul se încarcă numai după acordul tău pentru cookie-urile de marketing și folosește cookie-uri și " +
    "stocare locală proprii magazinului ca să țină minte ce campanii ai văzut, ai închis sau ai completat.",
    "Datele pe care le scrii într-un formular (de exemplu adresa de email) ajung la OptinMonster" +
    (abonatiLaNoi ? " și în evidența magazinului." : "."),
  ];
  if (venituri) parti.push("După o comandă, valoarea și numărul ei sunt trimise la OptinMonster, ca magazinul să știe ce campanie a dus la vânzare.");
  return parti.join(" ");
}
