/**
 * UniCredit eGenius: plata cu cardul prin UniCredit Bank, pe pagina de plata a bancii. E „Mastercard Gateway”
 * gazduit de banca la `egenius.unicredit.ro`, cu integrarea „Hosted Checkout”.
 *
 * Fisa completa, cu sursele, ce s-a masurat si ce ramane ipoteza: `docs/plati/EGENIUS.md`.
 *
 * Modul PUR: nici baza, nici retea. Il citesc checkoutul, actiunile de comanda si panoul, deci trebuie sa poata fi
 * importat de oriunde, inclusiv din probe.
 *
 * ═══ CARE DOCUMENTATIE E CEA BUNA (07.12.2026) ═══
 *
 * Ghidul public de integrare al bancii, `https://egenius.unicredit.ro/api/documentation/` (in romana), si referinta
 * API de acolo, versiunea 100 (ghidul: „New merchants must integrate with the latest API, v100”).
 * ⚠ „UniCredit ePOS” e ALT produs (credit in rate, ca tbi). Plata cu cardul e eGenius.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA BANCA ═══
 *
 *   ID-ul de comerciant   `merchantId`. Cel de test incepe cu `TEST` si e alt cont, pe ACEEASI gazda.
 *   Parola API            o genereaza comerciantul in Merchant Administration (portalul bancii). SECRET.
 *   Secretul notificarilor  optional; il genereaza poarta cand comerciantul porneste notificarile Webhook. SECRET.
 *
 * ═══ CUM AFLA EDINIO CA S-A PLATIT ═══
 *
 * INTREBAND (`RETRIEVE ORDER`): la intoarcerea clientului, din cronul `egenius-reconciliere` si la o notificare.
 * ⚠ Notificarea bancii e numai un SEMNAL. Chiar ghidul ei spune ca nu e pentru sisteme critice ori reconciliere, deci
 * din ea nu se crede nimic: se intreaba banca si se aplica raspunsul. Fara notificari totul merge la fel, mai incet.
 *
 * ═══ RAMBURSAREA ═══
 *
 * E in API (`REFUND`), deci se face din panou, sub registrul de operatii externe. Banii intorsi din portalul bancii
 * se afla intreband. Incasarea unei pre-autorizari si eliberarea ei NU sunt in Edinio: se fac din portalul bancii.
 *
 * ═══ DATELE DE ACCES REFUZATE NU SE MAI TRIMIT ═══
 *
 * Cazul de zi cu zi: comerciantul isi genereaza alta parola API in portal si uita sa o scrie si aici. Fara oprire,
 * cronul (din zece in zece minute) si fiecare client de la checkout ar trimite parola veche la nesfarsit.
 *
 *   1. INTRERUPATORUL. Dupa PRIMUL refuz al datelor salvate (la o plata pornita, la o intrebare, la „Verifica
 *      legatura”), Edinio nu mai cheama banca cu ele (`acces_refuzat_la`): metoda dispare de la checkout, cronul sare
 *      platile, iar comerciantul afla o data. Il ridica numai o parola scrisa de om si primita de banca.
 *   2. O VERIFICARE PLEACA NUMAI LA CEREREA OMULUI: pentru o parola SCRISA ACUM in formular, ori din butonul
 *      „Verifica legatura” cat timp datele nu sunt refuzate. O salvare care schimba doar comutatoarele nu trimite
 *      nimic la banca (`planulSalvariiEgenius`).
 *
 * ⚠ Ghidul nu spune daca poarta blocheaza un cont dupa mai multe parole gresite (la ING scrie; aici nu). De aceea nu
 * exista o socoteala a refuzurilor cu confirmare, ca la ING: intrerupatorul opreste oricum cererile automate.
 */

/** Felul tranzactiei cerut la pornirea platii (`interaction.operation`). */
export type OperatieEgenius = "PURCHASE" | "AUTHORIZE";

export const OPERATII_EGENIUS: readonly OperatieEgenius[] = ["PURCHASE", "AUTHORIZE"];

export type EgeniusConfig = {
  enabled: boolean;
  /** ID-ul de comerciant dat de banca. Cel de test incepe cu `TEST`. */
  merchant_id: string;
  /** SECRET. Parola API generata in Merchant Administration. */
  api_password: string;
  /**
   * `PURCHASE` = banii se iau la plata. `AUTHORIZE` = banii se BLOCHEAZA la plata si comerciantul ii incaseaza din
   * portalul bancii (pre-autorizare). Trebuie sa fie una pe care contul o ingaduie (`operatii_ingaduite`).
   */
  operatie: OperatieEgenius;
  /**
   * Ce feluri de tranzactie ingaduie contul, cum a spus banca la ultima verificare a legaturii
   * (`supportedPaymentOperations`). `null` = banca n-a spus (ori n-a fost intrebata). NU vine din formular.
   */
  operatii_ingaduite: OperatieEgenius[] | null;
  /** Comerciantul a pornit notificarile Webhook in portal si vrea ca Edinio sa le primeasca. */
  notificari: boolean;
  /** SECRET. Secretul notificarilor, generat de poarta; soseste in antetul `X-Notification-Secret`. */
  secret_notificari: string;
  /**
   * Banca a recunoscut ID-ul si parola la salvarea care le-a scris ori la „Verifica legatura”. NU e secret si NU
   * vine din formular: il pune serverul. Datele neverificate se folosesc si ele: prima plata le incearca.
   */
  legatura_verificata: boolean;
  /**
   * Amprenta datelor de acces: un sir la intamplare, schimbat de server ori de cate ori se scriu ID-ul ori parola.
   * NU e secret si NU vine din formular. Un refuz de acces se noteaza numai pe versiunea cu care a fost primit: unul
   * sosit tarziu, pentru date intre timp inlocuite, nu opreste datele noi.
   */
  versiune_acces: string;
  /**
   * ⚠ INTRERUPATORUL. Clipa (ISO) la care banca a refuzat ID-ul si parola de acum; gol = nerefuzate. Cat e scris,
   * Edinio NU mai trimite nimic la banca cu datele astea. Il scrie numai functia din baza `egenius_noteaza_refuz`; il
   * sterge numai o salvare cu o parola scrisa atunci (vezi antetul).
   */
  acces_refuzat_la: string;
  /** Ce a spus banca atunci, pe scurt. Pentru panou. */
  acces_refuzat_mesaj: string;
};

/**
 * Ce editeaza comerciantul in panou. Secretele vin mascate si, goale, inseamna „nu il schimba”. Restul configurarii
 * (`operatii_ingaduite`, `legatura_verificata`, versiunea datelor de acces, intrerupatorul) nu vine din formular.
 */
export type EgeniusConfigInput = Pick<EgeniusConfig, "enabled" | "merchant_id" | "api_password" | "operatie" | "notificari" | "secret_notificari">;

/**
 * Eticheta metodei in formularul de comanda, cat timp comerciantul nu a scris alta in Setari, la Metode de plata.
 * Fara „titlu afisat” in configurare: eticheta vine numai din `payment_methods`.
 */
export const EGENIUS_TITLU_IMPLICIT = "Card online (UniCredit eGenius)";

export const EGENIUS_CONFIG_IMPLICITA: EgeniusConfig = {
  enabled: false,
  merchant_id: "",
  api_password: "",
  operatie: "PURCHASE",
  operatii_ingaduite: null,
  notificari: false,
  secret_notificari: "",
  legatura_verificata: false,
  versiune_acces: "",
  acces_refuzat_la: "",
  acces_refuzat_mesaj: "",
};

/** Gazda portii, aceeasi pentru conturile de test si pentru cele reale (le desparte prefixul `TEST` al ID-ului). */
export const EGENIUS_GAZDA = "https://egenius.unicredit.ro";
/** Versiunea API din cale. Ghidul: 100 e cea pentru integrari noi si primeste schimbari compatibile fara numar nou. */
export const EGENIUS_VERSIUNE_API = "100";
/** Biblioteca bancii care duce clientul pe pagina de plata (referinta „Checkout SDK”). O incarca pagina-punte. */
export const EGENIUS_SCRIPT_PLATA = `${EGENIUS_GAZDA}/static/checkout/checkout.min.js`;

/** Radacina apelurilor unui comerciant: `<gazda>/api/rest/version/100/merchant/<ID>`. */
export function adresaApiEgenius(merchantId: string): string {
  return `${EGENIUS_GAZDA}/api/rest/version/${EGENIUS_VERSIUNE_API}/merchant/${encodeURIComponent(merchantId)}`;
}

/** Edinio vinde in lei. La eGenius moneda e codul ISO 4217 din litere. */
export const MONEDA_EGENIUS = "RON";

/**
 * Cat are clientul pe pagina de plata (`interaction.timeout`, in secunde). Referinta: intre 600 si 1800, „best
 * effort” (o autentificare 3-D Secure inceputa nu e intrerupta).
 */
export const SESIUNE_PLATA_EGENIUS_S = 1800;
export const SESIUNE_PLATA_EGENIUS_MS = SESIUNE_PLATA_EGENIUS_S * 1000;

/** Prefixul ID-urilor de test (ghidul: „ID-ul de comerciant al contului de testare este prefixat cu TEST”). */
const PREFIX_TEST = "TEST";

export type MediuEgenius = "test" | "live";

/** Mediul unui ID de comerciant. NU e o bifa: il spune numai prefixul ID-ului. */
export function mediulEgenius(merchantId: string): MediuEgenius {
  return String(merchantId ?? "").startsWith(PREFIX_TEST) ? "test" : "live";
}

const sir = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

function operatiiDin(v: unknown): OperatieEgenius[] | null {
  if (!Array.isArray(v)) return null;
  const gasite = OPERATII_EGENIUS.filter((op) => v.includes(op));
  return gasite.length > 0 ? gasite : null;
}

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu arunca, fiindca
 * o citeste si checkoutul.
 */
export function citesteConfigEgenius(raw: unknown): EgeniusConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    merchant_id: sir(o.merchant_id, 60),
    /* Un secret cifrat (`enc.v1.…`, cand e citit cu clientul omului) e mai lung decat unul in clar. */
    api_password: sir(o.api_password, 600),
    operatie: o.operatie === "AUTHORIZE" ? "AUTHORIZE" : "PURCHASE",
    operatii_ingaduite: operatiiDin(o.operatii_ingaduite),
    notificari: o.notificari === true,
    secret_notificari: sir(o.secret_notificari, 600),
    legatura_verificata: o.legatura_verificata === true,
    versiune_acces: sir(o.versiune_acces, 80),
    /* Orice sir negol inseamna „refuzate”: daca valoarea e stricata, greseala cade pe partea care nu cheama banca. */
    acces_refuzat_la: sir(o.acces_refuzat_la, 40),
    acces_refuzat_mesaj: sir(o.acces_refuzat_mesaj, 300),
  };
}

/**
 * Referinta: `merchantId` e din `0-9`, `a-z`, `A-Z`, `-` si `_`, cel mult 40 de caractere. ID-ul intra in calea
 * fiecarei cereri si in numele utilizatorului de autentificare (`merchant.<ID>`), deci forma lui se tine strict.
 */
export const MERCHANT_ID_EGENIUS_VALID = /^[A-Za-z0-9_-]{1,40}$/;
/**
 * Parola API: caractere ASCII tiparibile, fara spatii. Cea generata de portal e un sir lung de cifre si litere; nu
 * se cere o forma anume, ca o schimbare a portalului sa nu blocheze salvarea. Banca o refuza oricum daca e gresita.
 */
export const PAROLA_EGENIUS_VALIDA = /^[\x21-\x7E]{8,128}$/;
/** Secretul notificarilor: ghidul il da ca sir de 32 de caractere generat de poarta. Aceeasi forma larga. */
export const SECRET_NOTIFICARI_EGENIUS_VALID = /^[\x21-\x7E]{8,128}$/;

/**
 * ⚠ UN SECRET POATE SOSI NEDECRIPTAT (lectia de la LibraPay, 06.12.2026). `store_settings` e o vedere care
 * decripteaza numai pentru cheia de serviciu: citita cu clientul omului (Setari la Metode de plata, lista de
 * integrari), parola vine ca `enc.v1.…`. Forma ei nu se poate verifica acolo, dar se stie ca e scrisa.
 */
const NEDECRIPTAT = /^enc\.v1\./;

/**
 * Gata de oferit la comanda? Pornita, cu ID, cu parola scrisa si cu date de acces pe care banca nu le-a refuzat.
 *
 * ⚠ RASPUNDE LA FEL CU PAROLA DECRIPTATA SI CU CEA NEDECRIPTATA: regula e citita si de pagini care citesc
 * configurarea cu clientul omului. Cine CHEAMA banca intreaba `egeniusPoateChema`.
 *
 * ⚠ CU DATELE DE ACCES REFUZATE METODA NU SE MAI OFERA: clientul n-ar putea plati oricum, iar fiecare incercare a lui
 * ar trimite inca o data parola gresita la banca (vezi antetul).
 */
export function egeniusGata(raw: unknown): boolean {
  const c = citesteConfigEgenius(raw);
  return c.enabled && !c.acces_refuzat_la
    && MERCHANT_ID_EGENIUS_VALID.test(c.merchant_id)
    && (NEDECRIPTAT.test(c.api_password) || PAROLA_EGENIUS_VALIDA.test(c.api_password));
}

/** Banca a refuzat datele de acces de acum: nu se mai cheama pana nu le scrie comerciantul din nou. */
export function accesRefuzatEgenius(c: Pick<EgeniusConfig, "acces_refuzat_la">): boolean {
  return !!c.acces_refuzat_la;
}

/** Are o parola in clar (decriptata), buna de trimis la banca? Pentru cine are deja configurarea citita. */
export function areParolaInClarEgenius(c: Pick<EgeniusConfig, "api_password">): boolean {
  return PAROLA_EGENIUS_VALIDA.test(c.api_password) && !NEDECRIPTAT.test(c.api_password);
}

/**
 * Se poate chema banca ACUM? Tot ce cere `egeniusGata`, cu parola in clar. O intreaba pornirea platii, intoarcerea,
 * cronul si salvarea configurarii, care citesc cu cheia de serviciu. O parola ramasa cifrata nu se trimite la banca.
 */
export function egeniusPoateChema(raw: unknown): boolean {
  return egeniusGata(raw) && areParolaInClarEgenius(citesteConfigEgenius(raw));
}

/**
 * Secretul notificarilor, in clar, daca magazinul primeste notificari; altfel `null`.
 *
 * ⚠ FARA SECRET NU SE PRIMESTE NICIO NOTIFICARE si nu se trimite bancii nicio adresa de notificare: secretul e
 * dovada ca omul a pornit notificarile in portal (referinta: adresa din cerere merge numai cu ele pornite).
 */
export function secretulNotificarilorEgenius(c: Pick<EgeniusConfig, "notificari" | "secret_notificari">): string | null {
  if (!c.notificari) return null;
  if (NEDECRIPTAT.test(c.secret_notificari) || !SECRET_NOTIFICARI_EGENIUS_VALID.test(c.secret_notificari)) return null;
  return c.secret_notificari;
}

/**
 * De ce NU se poate intreba banca, acum, despre o plata; `null` = se poate.
 *
 *   deconectat       magazinul nu mai are eGenius conectat (configurarea a fost stearsa ori nu are ID): nu avem cu
 *                    ce intreba. E spusa aparte de `alte_date` fiindca omului i se cere altceva: sa reconecteze contul
 *   alte_date        configurarea salvata e a altui ID de comerciant decat cel cu care a pornit plata: banca ar
 *                    raspunde ca nu cunoaste plata (un ID de test si unul real sunt conturi diferite)
 *   acces_refuzat    banca a refuzat datele de acces salvate: nu se mai trimite nimic pana nu sunt scrise din nou
 *   parola_necitita  parola salvata nu a putut fi descifrata (ori lipseste): nu avem ce trimite
 */
export type PiedicaIntrebareEgenius = "deconectat" | "alte_date" | "acces_refuzat" | "parola_necitita" | null;

/**
 * Se poate intreba banca despre plata asta cu datele salvate ACUM? E SINGURA regula: o citesc poarta prin care trece
 * orice cerere despre o plata (`configPotrivita`, in `server.ts`) si caseta platii, care ii spune omului de ce nu are
 * buton.
 *
 * Ordinea: intai contul (fara cont ori cu alt cont plata nu se poate intreba oricate date am scrie), apoi
 * intrerupatorul, apoi parola.
 */
export function piedicaIntrebariiEgenius(
  cfg: Pick<EgeniusConfig, "merchant_id" | "api_password" | "acces_refuzat_la"> | null,
  plata: { merchant_id: string | null },
): PiedicaIntrebareEgenius {
  if (!cfg || !cfg.merchant_id) return "deconectat";
  if (cfg.merchant_id !== plata.merchant_id) return "alte_date";
  if (cfg.acces_refuzat_la) return "acces_refuzat";
  if (!areParolaInClarEgenius(cfg)) return "parola_necitita";
  return null;
}

/** Campurile pe care le completeaza omul. */
export type CampEgenius = "merchant_id" | "api_password" | "operatie" | "secret_notificari";

/** Felul tranzactiei, in cuvintele comerciantului. */
export const ETICHETA_OPERATIE_EGENIUS: Record<OperatieEgenius, string> = {
  PURCHASE: "încasare directă",
  AUTHORIZE: "pre-autorizare",
};

/**
 * Prima greseala din FORMA configurarii: campul si textul pentru comerciant (cu diacritice), sau `null`. Secretele
 * goale sunt acceptate aici: inseamna „pastreaza-l pe cel salvat”.
 */
export function gresealaConfigEgenius(
  c: Pick<EgeniusConfig, "merchant_id" | "api_password" | "secret_notificari">,
): { camp: CampEgenius; mesaj: string } | null {
  if (!c.merchant_id) return { camp: "merchant_id", mesaj: "ID-ul de comerciant este obligatoriu." };
  if (!MERCHANT_ID_EGENIUS_VALID.test(c.merchant_id)) {
    return {
      camp: "merchant_id",
      mesaj: "ID-ul de comerciant are numai litere, cifre, „-” și „_”, fără spații, cel mult 40 de caractere. Copiază-l exact cum l-ai primit de la bancă.",
    };
  }
  if (c.api_password) {
    /* Baza nu cifreaza un sir care arata deja cifrat: ar ramane scris in clar si n-ar mai pleca niciodata. */
    if (NEDECRIPTAT.test(c.api_password)) {
      return { camp: "api_password", mesaj: "Parola API nu poate începe cu „enc.v1.”. Copiaz-o din nou din Merchant Administration." };
    }
    if (/\s/u.test(c.api_password)) {
      return { camp: "api_password", mesaj: "Parola API are un spațiu în ea. Copiaz-o din nou, întreagă. Nu am trimis nimic la bancă." };
    }
    if (!PAROLA_EGENIUS_VALIDA.test(c.api_password)) {
      return {
        camp: "api_password",
        mesaj: "Parola API are între 8 și 128 de caractere, fără diacritice ori semne speciale neobișnuite. Verifică dacă ai copiat-o întreagă. Nu am trimis nimic la bancă.",
      };
    }
  }
  if (c.secret_notificari) {
    if (NEDECRIPTAT.test(c.secret_notificari)) {
      return { camp: "secret_notificari", mesaj: "Secretul notificărilor nu poate începe cu „enc.v1.”. Copiază-l din nou din Merchant Administration." };
    }
    if (!SECRET_NOTIFICARI_EGENIUS_VALID.test(c.secret_notificari)) {
      return {
        camp: "secret_notificari",
        mesaj: "Secretul notificărilor are între 8 și 128 de caractere, fără spații. Copiază-l exact din Merchant Administration, de la Notificări Webhook.",
      };
    }
  }
  return null;
}

/* ─── Salvarea din panou ──────────────────────────────────────────────────── */

/**
 * Ce scrie o salvare in `egenius_config`: numai campurile numite (imbinarea se face in baza, `jsonb_merge_config`).
 *
 * `secret_notificari: null` STERGE secretul salvat (asa cere functia din baza: un sir gol pe un camp secret inseamna
 * „pastreaza-l”, numai `null` il scoate).
 */
export type PeticEgenius = Partial<Omit<EgeniusConfig, "secret_notificari">> & { secret_notificari?: string | null };

export type PlanSalvareEgenius =
  | { fel: "gresit"; camp?: CampEgenius; mesaj: string }
  /**
   * Nimic nu pleaca la banca: se scriu numai comutatoarele (si secretul notificarilor, daca a fost scris). ID-ul,
   * parola, versiunea lor si intrerupatorul NU sunt in petic, deci un refuz notat chiar atunci de cron nu se pierde.
   * `ramaneOprita` = datele de acces sunt (inca) refuzate.
   */
  | { fel: "comutatoare"; petic: PeticEgenius; ramaneOprita: boolean }
  /**
   * Datele de acces scrise ACUM se verifica la banca inaintea oricarei scrieri (`urmareaVerificariiEgenius`).
   * `contNou` = ID-ul scris e altul decat cel salvat (ori nu era niciunul salvat).
   */
  | { fel: "verifica"; date: EgeniusConfigInput; contNou: boolean };

/** Textul cu care se refuza un fel de tranzactie pe care banca nu il ingaduie contului. */
export function mesajOperatieNeingaduita(ceruta: OperatieEgenius, ingaduite: readonly OperatieEgenius[]): string {
  const ce = ingaduite.map((op) => ETICHETA_OPERATIE_EGENIUS[op]).join(" și ");
  const urmare = ingaduite.includes("AUTHORIZE") && !ingaduite.includes("PURCHASE")
    ? " La pre-autorizare banii se blochează la plată și îi încasezi tu din Merchant Administration; comanda se marchează plătită după ce îi încasezi."
    : "";
  return `Banca spune că acest cont îngăduie numai: ${ce}. Ai ales ${ETICHETA_OPERATIE_EGENIUS[ceruta]}. Alege felul îngăduit ori cere băncii să-l deschidă pe celălalt.${urmare} Nu am salvat nimic.`;
}

/**
 * Ce face o salvare, hotarat inainte de orice apel si de orice scriere. `vechea` = configurarea salvata, citita cu
 * cheia de serviciu (secretele in clar).
 *
 * ⚠ O VERIFICARE LA BANCA PLEACA NUMAI PENTRU O PAROLA SCRISA ACUM. Nu se trimite niciodata, pe tacute, parola
 * salvata: nici cand datele sunt refuzate si omul apasa „Salveaza” fara sa fi scris ceva.
 *
 * ⚠ ALT ID CERE SI PAROLA LUI. ID-ul de test si cel real sunt conturi diferite: parola unuia, trimisa pentru
 * celalalt, e o parola gresita.
 *
 * ⚠ NOTIFICARILE SE PORNESC NUMAI CU SECRET (scris acum ori deja salvat): fara el nu am putea deosebi o notificare
 * a bancii de una scrisa de altcineva, iar bancii nu i se trimite o adresa de notificare pe care n-o asteapta.
 */
export function planulSalvariiEgenius(vechea: EgeniusConfig, input: unknown): PlanSalvareEgenius {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const c = citesteConfigEgenius({
    enabled: o.enabled === true, merchant_id: o.merchant_id, api_password: o.api_password,
    operatie: o.operatie, notificari: o.notificari === true, secret_notificari: o.secret_notificari,
  });
  const date: EgeniusConfigInput = {
    enabled: c.enabled, merchant_id: c.merchant_id, api_password: c.api_password,
    operatie: c.operatie, notificari: c.notificari, secret_notificari: c.secret_notificari,
  };
  if (o.operatie !== "PURCHASE" && o.operatie !== "AUTHORIZE") {
    return { fel: "gresit", camp: "operatie", mesaj: "Alege felul plății: încasare directă ori pre-autorizare." };
  }
  const gresit = gresealaConfigEgenius(date);
  if (gresit) return { fel: "gresit", ...gresit };

  const acelasiCont = !!vechea.merchant_id && date.merchant_id === vechea.merchant_id;
  /* Secretul notificarilor e al contului: unul salvat pentru alt ID nu se mosteneste. */
  const areSecret = !!date.secret_notificari || (acelasiCont && !!vechea.secret_notificari);
  if (date.notificari && !areSecret) {
    return {
      fel: "gresit", camp: "secret_notificari",
      mesaj: "Ca să primești notificările băncii, scrie secretul lor: îl găsești în Merchant Administration, la Notificări Webhook, după ce le pornești acolo.",
    };
  }

  if (date.api_password) return { fel: "verifica", date, contNou: !acelasiCont };

  /* Parola nescrisa = se pastreaza cea salvata, deci trebuie sa existe si sa fie a aceluiasi cont. */
  if (!vechea.api_password) return { fel: "gresit", camp: "api_password", mesaj: "Parola API este obligatorie." };
  if (!acelasiCont) {
    return {
      fel: "gresit", camp: "api_password",
      mesaj: "Ai schimbat ID-ul de comerciant: scrie și parola lui API. ID-ul de test și cel real sunt conturi diferite, fiecare cu parola lui.",
    };
  }
  if (date.enabled && !areParolaInClarEgenius(vechea)) {
    return { fel: "gresit", camp: "api_password", mesaj: "Parola salvată nu se mai poate citi. Scrie din nou parola API." };
  }
  if (vechea.operatii_ingaduite && !vechea.operatii_ingaduite.includes(date.operatie)) {
    return { fel: "gresit", camp: "operatie", mesaj: mesajOperatieNeingaduita(date.operatie, vechea.operatii_ingaduite) };
  }
  const petic: PeticEgenius = { enabled: date.enabled, operatie: date.operatie, notificari: date.notificari };
  if (date.secret_notificari) petic.secret_notificari = date.secret_notificari;
  return { fel: "comutatoare", petic, ramaneOprita: !!vechea.acces_refuzat_la };
}

/** Ce a aflat verificarea legaturii la banca (`verificaDateleDeAccesEgenius`, in `client.ts`), pe scurt. */
export type VerificareEgenius =
  /** Banca a primit ID-ul si parola. `operatii` = felurile ingaduite contului, ori `null` daca nu le-a spus. */
  | { fel: "buna"; operatii: OperatieEgenius[] | null }
  | { fel: "credentiale" }
  | { fel: "necunoscut" };

export type UrmareVerificareEgenius =
  /** Datele scrise se salveaza: date noi, versiune noua, intrerupator sters. `verificata` = banca le-a primit. */
  | { fel: "scrie"; petic: PeticEgenius; verificata: boolean }
  /**
   * Nu se scrie nimic.
   *   refuzate      banca a refuzat ID-ul si parola scrise
   *   neingaduita   banca a primit datele, dar felul de plata ales nu e ingaduit contului
   */
  | { fel: "nimic"; motiv: "refuzate" }
  | { fel: "nimic"; motiv: "neingaduita"; mesaj: string };

/**
 * Ce se face dupa ce banca a raspuns la verificarea datelor scrise acum.
 *
 * - `buna`: datele noi, bifate verificate, cu versiune noua, cu intrerupatorul sters si cu felurile ingaduite.
 *   ⚠ Daca banca spune ca felul ales NU e ingaduit contului, nu se scrie nimic: fiecare plata ar fi respinsa, iar
 *   alegerea intre a lua banii si a-i bloca o face omul, nu serverul in locul lui.
 * - `credentiale`: nimic nu se scrie.
 * - `necunoscut` (banca n-a raspuns limpede): datele noi se scriu NEverificate, cu versiune noua si fara felurile
 *   ingaduite. Prima plata le incearca, iar un refuz pune intrerupatorul.
 *
 * ⚠ ID-ul ori parola schimbate sterg ce stiam despre contul vechi: felurile ingaduite se scriu mereu (ale contului
 * verificat acum, ori `null`), iar la un ID NOU (`contNou`) secretul notificarilor salvat pentru cel vechi se sterge
 * daca nu s-a scris altul: notificarile contului nou poarta alt secret.
 */
export function urmareaVerificariiEgenius(
  date: EgeniusConfigInput,
  verificare: VerificareEgenius,
  versiuneNoua: string,
  contNou: boolean,
): UrmareVerificareEgenius {
  if (verificare.fel === "credentiale") return { fel: "nimic", motiv: "refuzate" };
  const operatii = verificare.fel === "buna" ? verificare.operatii : null;
  if (operatii && !operatii.includes(date.operatie)) {
    return { fel: "nimic", motiv: "neingaduita", mesaj: mesajOperatieNeingaduita(date.operatie, operatii) };
  }
  const petic: PeticEgenius = {
    enabled: date.enabled, merchant_id: date.merchant_id, api_password: date.api_password,
    operatie: date.operatie, notificari: date.notificari,
    operatii_ingaduite: operatii,
    legatura_verificata: verificare.fel === "buna", versiune_acces: versiuneNoua,
    acces_refuzat_la: "", acces_refuzat_mesaj: "",
  };
  if (date.secret_notificari) petic.secret_notificari = date.secret_notificari;
  else if (contNou) petic.secret_notificari = null;
  return { fel: "scrie", petic, verificata: verificare.fel === "buna" };
}
