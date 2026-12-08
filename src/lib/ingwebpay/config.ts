/**
 * ING WebPay: plata cu cardul prin ING Bank, pe pagina de plata a bancii (`securepay.ing.ro`).
 *
 * Fisa completa, cu sursele, ce s-a masurat si ce ramane ipoteza: `docs/plati/INGWEBPAY.md`.
 *
 * Modul PUR: nici baza, nici retea. Il citesc checkoutul, actiunile de comanda si panoul, deci trebuie sa poata fi
 * importat de oriunde, inclusiv din probe.
 *
 * ═══ CARE DOCUMENTATIE E CEA BUNA (06.12.2026) ═══
 *
 * „Anexa: Ghidul Serviciilor e-commerce ING” (PDF public pe ing.ro, la documente contractuale), capitolul III,
 * „Manualul Utilizatorului API”. ING WebPay NU e in marketplace-ul `developer.ing.com` (acolo e RoPay, alt produs).
 * Platforma e din familia BPC / RBS, aceeasi cu BT iPay: se inregistreaza plata, clientul plateste pe pagina
 * bancii, iar magazinul INTREABA starea.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA ING ═══
 *
 *   Utilizatorul API    `userName`, cel mult 30 de caractere. Separat pe moneda: cel de RON nu merge pe EUR.
 *   Parola lui          `password`. SECRET.
 *   (si utilizatori de Administrare / Raportare pentru consola ING; pe aceia Edinio NU ii cere si NU ii foloseste)
 *
 * ⚠ ING WEBPAY NU TRIMITE NICIO NOTIFICARE. Starea unei plati se afla NUMAI intreband (`getOrderStatus.do`,
 * `getOrderStatusExtended.do`): la intoarcerea clientului si din cronul `ingwebpay-reconciliere`.
 *
 * ⚠ RAMBURSAREA NU E IN API. Banii se intorc numai din consola ING („Reverse” pana la inchiderea zilei, ora 22:00;
 * „Refund” dupa; ghidul nu da un termen pentru „Refund”). Edinio doar AFLA ca s-au intors, intreband.
 *
 * ═══ ⚠⚠ PAROLA GRESITA NU SE TRIMITE DE DOUA ORI ═══
 *
 * Ghidul bancii (2.3.2 si recomandarile despre parole): dupa TREI parole gresite la rand contul se blocheaza, iar
 * deblocarea o cere la telefon reprezentantul firmei; parola se schimba la cel mult 90 de zile. Ghidul scrie asta
 * despre consola; nu am masurat daca utilizatorul API se blocheaza la fel, deci ne purtam ca si cum da. Cazul de zi
 * cu zi: comerciantul isi schimba parola la ING si uita sa o scrie si aici. Fara oprire, cronul (din zece in zece
 * minute) si fiecare client de la checkout ar trimite parola veche pana la blocare.
 *
 *   1. INTRERUPATORUL. Dupa PRIMUL refuz al datelor salvate (la o plata pornita, la o intrebare, la „Verifica
 *      legatura”, ori al unei parole scrise in formular pentru ACELASI utilizator), Edinio nu mai cheama ING cu ele
 *      (`acces_refuzat_la`): metoda dispare de la checkout, cronul sare platile, iar comerciantul afla o data
 *      (`noteazaAccesulRefuzatIng`, in `server.ts`). Il ridica numai o parola scrisa de om si primita de ING.
 *   2. O VERIFICARE PLEACA NUMAI LA CEREREA OMULUI: pentru o parola SCRISA ACUM in formular, ori din butonul
 *      „Verifica legatura” cat timp datele nu sunt refuzate. O salvare care schimba doar comutatoarele nu trimite
 *      nimic la ING (`planulSalvariiIng`).
 *   3. SOCOTEALA. Fiecare verificare neprimita de ING se numara pe cont (magazin, mediu, utilizator), durabil, in
 *      tabelul `ingwebpay_refuzuri`; o verificare primita sterge socoteala. De la doua in sus, urmatoarea verificare
 *      ceruta de om pleaca numai cu confirmarea lui (`cereConfirmareIng`): a treia parola gresita poate bloca
 *      utilizatorul. Limitatorul obisnuit nu e bun aici: contoarele lui se sterg dupa 24 de ore, iar banca nu uita.
 *   4. DATE NEVERIFICATE SE SALVEAZA NUMAI PENTRU UN CONT FARA REFUZURI. Daca ING nu raspunde la verificare, datele
 *      scrise se salveaza neverificate (prima plata le incearca; un refuz pune intrerupatorul). Daca insa contul are
 *      deja verificari neprimite, nu se salveaza nimic: incercarea urmatoare nu se lasa pe seama platilor
 *      (`urmareaVerificariiIng`).
 */

export type IngwebpayConfig = {
  enabled: boolean;
  /** Mediul de test ING (`securepay-uat.ing.ro`), nu cel real. */
  sandbox: boolean;
  /** Utilizatorul API dat de ING (cel pentru lei). */
  username: string;
  /** SECRET. Parola utilizatorului API. */
  password: string;
  /**
   * Cine da `orderNumber`: ING (asa e configurat un comerciant din oficiu) ori magazinul. Trebuie sa fie ca in
   * configurarea de la banca: ghidul spune ca o nepotrivire respinge FIECARE plata, in ambele sensuri.
   */
  numar_comanda: NumarComandaIng;
  /**
   * Trimite adresa de e-mail a clientului la ING, care ii scrie atunci o confirmare de plata. Ghidul: comerciantul
   * raspunde de acordul clientului. Oprit din oficiu.
   */
  trimite_email: boolean;
  /**
   * ING a recunoscut utilizatorul si parola la salvarea care le-a scris (o intrebare trimisa chiar atunci) ori la
   * „Verifica legatura”. NU e secret si NU vine din formular: il pune serverul (`urmareaVerificariiIng`,
   * `ingwebpay_noteaza_primire`). Datele neverificate se folosesc si ele: prima plata le incearca.
   */
  legatura_verificata: boolean;
  /**
   * Amprenta datelor de acces: un sir la intamplare, schimbat de server ori de cate ori se scriu utilizatorul, parola
   * ori mediul. NU e secret si NU vine din formular. Un refuz de acces se noteaza numai pe versiunea cu care a fost
   * primit: unul sosit tarziu, pentru date intre timp inlocuite, nu opreste datele noi.
   */
  versiune_acces: string;
  /**
   * ⚠ INTRERUPATORUL. Clipa (ISO) la care ING a refuzat utilizatorul API si parola de acum; gol = nerefuzate. Cat e
   * scris, Edinio NU mai trimite nimic la ING cu datele astea. Il scrie numai functia din baza
   * `ingwebpay_noteaza_refuz`; il sterge numai o salvare cu o parola scrisa atunci (vezi antetul).
   */
  acces_refuzat_la: string;
  /** Ce a spus ING atunci, pe scurt. Pentru panou. */
  acces_refuzat_mesaj: string;
};

export type NumarComandaIng = "ing" | "magazin";

/**
 * Ce editeaza comerciantul in panou. Parola vine mascata si, goala, inseamna „nu o schimba”. Restul configurarii
 * (`legatura_verificata`, versiunea datelor de acces, intrerupatorul) nu vine niciodata din formular.
 */
export type IngwebpayConfigInput = Pick<IngwebpayConfig, "enabled" | "sandbox" | "username" | "password" | "numar_comanda" | "trimite_email">;

/**
 * Eticheta metodei in formularul de comanda, cat timp comerciantul nu a scris alta in Setari, la Metode de plata.
 * Fara „titlu afisat” in configurare (ca la LibraPay): eticheta vine numai din `payment_methods`.
 */
export const INGWEBPAY_TITLU_IMPLICIT = "Card online (ING WebPay)";

export const INGWEBPAY_CONFIG_IMPLICITA: IngwebpayConfig = {
  enabled: false,
  sandbox: true,
  username: "",
  password: "",
  numar_comanda: "ing",
  trimite_email: false,
  legatura_verificata: false,
  versiune_acces: "",
  acces_refuzat_la: "",
  acces_refuzat_mesaj: "",
};

/** Adresele din ghid (capitolul 3.9, tabelul TEST / LIVE). */
export const INGWEBPAY_API_REAL = "https://securepay.ing.ro/mpi/rest";
export const INGWEBPAY_API_TEST = "https://securepay-uat.ing.ro/mpi_uat/rest";

export function adresaApiIngwebpay(sandbox: boolean): string {
  return sandbox ? INGWEBPAY_API_TEST : INGWEBPAY_API_REAL;
}

/** Edinio vinde in lei. La ING moneda e codul numeric ISO 4217: 946 = RON (978 = EUR). */
export const MONEDA_INGWEBPAY = "RON";
export const COD_MONEDA_INGWEBPAY = "946";

/** Ghidul (2.3): pagina de plata tine 10 minute, apoi „time out”. */
export const SESIUNE_PLATA_ING_MS = 10 * 60_000;

/**
 * Pagina de plata (`formUrl`) trebuie sa fie a bancii: https si o gazda de sub `ing.ro`. Clientul nu se trimite
 * niciodata la o adresa pe care o spune doar un raspuns, fara sa arate ca a bancii.
 */
export function paginaDePlataEAIng(adresa: string): boolean {
  let u: URL;
  try {
    u = new URL(adresa);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const gazda = u.hostname.toLowerCase();
  return gazda === "ing.ro" || gazda.endsWith(".ing.ro");
}

const sir = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu arunca, fiindca
 * o citeste si checkoutul.
 */
export function citesteConfigIngwebpay(raw: unknown): IngwebpayConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    sandbox: o.sandbox !== false,
    username: sir(o.username, 60),
    /* Parola cifrata (`enc.v1.…`, cand e citita cu clientul omului) e mai lunga decat una in clar. */
    password: sir(o.password, 600),
    numar_comanda: o.numar_comanda === "magazin" ? "magazin" : "ing",
    trimite_email: o.trimite_email === true,
    legatura_verificata: o.legatura_verificata === true,
    versiune_acces: sir(o.versiune_acces, 80),
    /* Orice sir negol inseamna „refuzate”: daca valoarea e stricata, greseala cade pe partea care nu cheama banca. */
    acces_refuzat_la: sir(o.acces_refuzat_la, 40),
    acces_refuzat_mesaj: sir(o.acces_refuzat_mesaj, 300),
  };
}

/**
 * Ghidul: `userName` AN..30. Se cere o forma rezonabila (fara spatii, caractere tiparibile), nu un alfabet anume:
 * un utilizator cu un semn neprevazut n-are voie sa blocheze salvarea, ING il refuza oricum daca e gresit.
 */
export const UTILIZATOR_ING_VALID = /^[\x21-\x7E]{2,30}$/;
/** Parola: orice caractere tiparibile, fara spatii la capete (se taie la citire) si fara caractere de control. */
export const PAROLA_ING_VALIDA = /^[^\x00-\x1F\x7F]{1,128}$/;
/**
 * Forma unei parole SCRISE ACUM in formular, dupa ghidul bancii: „cel putin 8 caractere [...]. Fara spatiu” (2.5) si
 * `password AN..30` (3.6.1.1). Parola de test publicata de banca are aceeasi forma.
 *
 * ⚠ DE CE SE OPRESTE AICI SI NU LA BANCA (proba in browser, 06.12.2026): o parola cu un spatiu in ea ori de 31 de
 * caractere pleca la ING si era refuzata, adica una dintre cele TREI incercari dupa care banca blocheaza utilizatorul
 * se ducea pe o greseala de copiere pe care o puteam vedea singuri. Dupa ghid o asemenea parola nu poate fi cea buna.
 *
 * ⚠ NUMAI PENTRU O PAROLA SCRISA ACUM. Pentru una deja salvata ramane regula larga de mai sus (`PAROLA_ING_VALIDA`):
 * o parola pe care banca a primit-o candva nu dispare de la comanda din pricina unei reguli de forma. Compozitia
 * (litera mare, cifra, semn) nu se verifica: e politica bancii si se poate schimba fara ca ghidul sa o spuna.
 */
export const PAROLA_ING_MINIM = 8;
export const PAROLA_ING_MAXIM = 30;

/**
 * ⚠ PAROLA POATE SOSI NEDECRIPTATA (lectia de la LibraPay, 06.12.2026). `store_settings` e o vedere care decripteaza
 * numai pentru cheia de serviciu: citita cu clientul omului (Setari la Metode de plata, lista de integrari), parola
 * vine ca `enc.v1.…`. Forma ei nu se poate verifica acolo, dar se stie ca e scrisa.
 */
const PAROLA_NEDECRIPTATA = /^enc\.v1\./;

/**
 * Gata de oferit la comanda? Pornita, cu utilizator, cu parola scrisa si cu date de acces pe care ING nu le-a refuzat.
 *
 * ⚠ RASPUNDE LA FEL CU PAROLA DECRIPTATA SI CU CEA NEDECRIPTATA: regula e citita si de pagini care citesc
 * configurarea cu clientul omului. Cine CHEAMA banca intreaba `ingwebpayPoateChema`.
 *
 * ⚠ CU DATELE DE ACCES REFUZATE METODA NU SE MAI OFERA: clientul n-ar putea plati oricum, iar fiecare incercare a lui
 * ar trimite inca o data parola gresita la banca (vezi antetul).
 */
export function ingwebpayGata(raw: unknown): boolean {
  const c = citesteConfigIngwebpay(raw);
  return c.enabled && !c.acces_refuzat_la
    && UTILIZATOR_ING_VALID.test(c.username) && (PAROLA_NEDECRIPTATA.test(c.password) || PAROLA_ING_VALIDA.test(c.password));
}

/** ING a refuzat datele de acces de acum: banca nu se mai cheama pana nu le scrie comerciantul din nou. */
export function accesRefuzatIng(c: Pick<IngwebpayConfig, "acces_refuzat_la">): boolean {
  return !!c.acces_refuzat_la;
}

/**
 * Se poate chema ING ACUM? Tot ce cere `ingwebpayGata`, cu parola in clar. O intreaba pornirea platii, intoarcerea,
 * cronul si salvarea configurarii, care citesc cu cheia de serviciu. O parola ramasa cifrata nu se trimite la banca.
 */
export function ingwebpayPoateChema(raw: unknown): boolean {
  const c = citesteConfigIngwebpay(raw);
  return ingwebpayGata(raw) && !PAROLA_NEDECRIPTATA.test(c.password);
}

/** Are o parola in clar (decriptata), buna de trimis la ING? Pentru cine are deja configurarea citita. */
export function areParolaInClar(c: Pick<IngwebpayConfig, "password">): boolean {
  return PAROLA_ING_VALIDA.test(c.password) && !PAROLA_NEDECRIPTATA.test(c.password);
}

/**
 * De ce NU se poate intreba banca, acum, despre o plata; `null` = se poate.
 *
 *   deconectat       magazinul nu mai are ING WebPay conectat (configurarea a fost stearsa ori nu are utilizator):
 *                    nu avem cu ce intreba. E spusa aparte de `alte_date` fiindca omului i se cere altceva: sa
 *                    reconecteze contul (gasit la proba in browser, 06.12.2026: caseta platii spunea „alte date de
 *                    acces decat cele salvate acum” unui magazin care nu mai avea nimic salvat)
 *   alte_date        configurarea salvata e a altui utilizator API ori a altui mediu decat cele cu care a pornit plata:
 *                    ING ar raspunde ca nu cunoaste plata
 *   acces_refuzat    ING a refuzat datele de acces salvate: nu se mai trimite nimic pana nu sunt scrise din nou (o
 *                    parola refuzata nu pleaca de doua ori; vezi antetul)
 *   parola_necitita  parola salvata nu a putut fi descifrata (ori lipseste): nu avem ce trimite
 */
export type PiedicaIntrebareIng = "deconectat" | "alte_date" | "acces_refuzat" | "parola_necitita" | null;

/**
 * Se poate intreba ING despre plata asta cu datele salvate ACUM? E SINGURA regula: o citesc poarta prin care trece
 * orice intrebare (`configPotrivita`, in `server.ts`) si caseta platii, care ii spune omului de ce nu are buton.
 *
 * Ordinea: intai contul (fara cont ori cu alt cont plata nu se poate intreba oricate date am scrie), apoi
 * intrerupatorul, apoi parola.
 */
export function piedicaIntrebariiIng(
  cfg: Pick<IngwebpayConfig, "sandbox" | "username" | "password" | "acces_refuzat_la"> | null,
  plata: { mediu: string; utilizator: string | null },
): PiedicaIntrebareIng {
  if (!cfg || !cfg.username) return "deconectat";
  if (cfg.username !== plata.utilizator || (cfg.sandbox ? "test" : "live") !== plata.mediu) return "alte_date";
  if (cfg.acces_refuzat_la) return "acces_refuzat";
  if (!areParolaInClar(cfg)) return "parola_necitita";
  return null;
}

/** Campurile pe care le completeaza omul (fara comutatoare). */
export type CampIngwebpay = "username" | "password";

/**
 * Prima greseala din forma configurarii: campul si textul pentru comerciant (cu diacritice), sau `null`. Parola
 * goala e acceptata aici: inseamna „pastreaz-o pe cea salvata”.
 */
export function gresealaConfigIngwebpay(c: Pick<IngwebpayConfig, "username" | "password">): { camp: CampIngwebpay; mesaj: string } | null {
  if (!c.username) return { camp: "username", mesaj: "Utilizatorul API este obligatoriu." };
  if (!UTILIZATOR_ING_VALID.test(c.username)) {
    return {
      camp: "username",
      mesaj: "Utilizatorul API are cel mult 30 de caractere, fără spații. Copiază-l exact din e-mailul primit de la ING.",
    };
  }
  if (c.password && !PAROLA_ING_VALIDA.test(c.password)) {
    return { camp: "password", mesaj: "Parola utilizatorului API nu poate conține rânduri noi ori caractere de control. Copiaz-o din nou." };
  }
  /* Forma din ghid, pentru o parola scrisa acum (vezi `PAROLA_ING_MINIM`). Fiecare text spune ca nimic nu a plecat. */
  if (c.password && /\s/u.test(c.password)) {
    return { camp: "password", mesaj: "Parola are un spațiu în ea, iar parolele ING nu conțin spații. Copiaz-o din nou, întreagă. Nu am trimis nimic la ING." };
  }
  if (c.password && c.password.length < PAROLA_ING_MINIM) {
    return { camp: "password", mesaj: `Parola e prea scurtă: parolele ING au cel puțin ${PAROLA_ING_MINIM} caractere. Verifică dacă ai copiat-o întreagă. Nu am trimis nimic la ING.` };
  }
  if (c.password.length > PAROLA_ING_MAXIM) {
    return { camp: "password", mesaj: `Parola e prea lungă: parola utilizatorului API are cel mult ${PAROLA_ING_MAXIM} de caractere. Verifică dacă nu ai copiat și alt text. Nu am trimis nimic la ING.` };
  }
  return null;
}

/* ─── Salvarea din panou ──────────────────────────────────────────────────── */

/** Ce scrie o salvare in `ingwebpay_config`: numai campurile numite (imbinarea se face in baza, `jsonb_merge_config`). */
export type PeticIngwebpay = Partial<IngwebpayConfig>;

export type PlanSalvareIng =
  | { fel: "gresit"; camp?: CampIngwebpay; mesaj: string }
  /**
   * Nimic nu pleaca la ING: se scriu numai comutatoarele. Datele de acces, versiunea lor si intrerupatorul NU sunt in
   * petic, deci un refuz notat chiar atunci de cron nu se pierde. `ramaneOprita` = datele sunt (inca) refuzate.
   */
  | { fel: "comutatoare"; petic: PeticIngwebpay; ramaneOprita: boolean }
  /** Datele de acces scrise ACUM se verifica la ING inaintea oricarei scrieri (`urmareaVerificariiIng`). */
  | { fel: "verifica"; date: IngwebpayConfigInput };

/**
 * Ce face o salvare, hotarat inainte de orice apel si de orice scriere. `vechea` = configurarea salvata, citita cu
 * cheia de serviciu (parola in clar).
 *
 * ⚠ O VERIFICARE LA ING PLEACA NUMAI PENTRU O PAROLA SCRISA ACUM. Fiecare verificare cu o parola gresita e un pas
 * spre blocarea utilizatorului la banca (vezi antetul), deci nu se trimite niciodata, pe tacute, parola salvata: nici
 * cand datele sunt refuzate si omul apasa „Salveaza” fara sa fi scris ceva.
 *
 * ⚠ ALT UTILIZATOR ORI ALT MEDIU CER SI PAROLA LOR. Utilizatorul de test si cel real sunt conturi diferite la ING:
 * parola unuia, trimisa pentru celalalt, e o parola gresita.
 */
export function planulSalvariiIng(vechea: IngwebpayConfig, input: unknown): PlanSalvareIng {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const c = citesteConfigIngwebpay({
    enabled: o.enabled === true, sandbox: o.sandbox !== false, username: o.username, password: o.password,
    numar_comanda: o.numar_comanda, trimite_email: o.trimite_email === true,
  });
  const date: IngwebpayConfigInput = {
    enabled: c.enabled, sandbox: c.sandbox, username: c.username, password: c.password,
    numar_comanda: c.numar_comanda, trimite_email: c.trimite_email,
  };
  const gresit = gresealaConfigIngwebpay(date);
  if (gresit) return { fel: "gresit", ...gresit };

  const acelasiCont = !!vechea.username && date.username === vechea.username && date.sandbox === vechea.sandbox;
  if (date.password) {
    /* Baza nu cifreaza un sir care arata deja cifrat: o asemenea parola ar ramane scrisa in clar si n-ar mai pleca niciodata. */
    if (PAROLA_NEDECRIPTATA.test(date.password)) {
      return { fel: "gresit", camp: "password", mesaj: "Parola nu poate începe cu „enc.v1.”. Copiaz-o din nou din e-mailul primit de la ING." };
    }
    return { fel: "verifica", date };
  }

  /* Parola nescrisa = se pastreaza cea salvata, deci trebuie sa existe si sa fie a aceluiasi cont. */
  if (!vechea.password) return { fel: "gresit", camp: "password", mesaj: "Parola utilizatorului API este obligatorie." };
  if (!acelasiCont) {
    return {
      fel: "gresit", camp: "password",
      mesaj: "Ai schimbat utilizatorul API ori mediul: scrie și parola lui. Utilizatorul de test și cel real sunt conturi diferite la ING, fiecare cu parola lui.",
    };
  }
  if (date.enabled && !areParolaInClar(vechea)) {
    return { fel: "gresit", camp: "password", mesaj: "Parola salvată nu se mai poate citi. Scrie din nou parola utilizatorului API." };
  }
  return {
    fel: "comutatoare",
    petic: { enabled: date.enabled, numar_comanda: date.numar_comanda, trimite_email: date.trimite_email },
    ramaneOprita: !!vechea.acces_refuzat_la,
  };
}

/* ─── Verificarea datelor de acces: socoteala si urmarea ei ───────────────── */

/** Contul ING: mediul si utilizatorul API cu litere mici, cum se tin in `ingwebpay_refuzuri`. */
export function contulIng(c: Pick<IngwebpayConfig, "sandbox" | "username">): { mediu: "test" | "live"; utilizator: string } {
  return { mediu: c.sandbox ? "test" : "live", utilizator: c.username.trim().toLowerCase() };
}

/** Acelasi cont ING: acelasi mediu si acelasi utilizator, fara deosebire de litere mari (ca in baza). */
export function acelasiContIng(a: Pick<IngwebpayConfig, "sandbox" | "username">, b: Pick<IngwebpayConfig, "sandbox" | "username">): boolean {
  const x = contulIng(a);
  const y = contulIng(b);
  return !!x.utilizator && x.mediu === y.mediu && x.utilizator === y.utilizator;
}

/** Cate verificari neprimite la rand trec fara ca omul sa fie intrebat: a treia parola gresita poate bloca utilizatorul la ING. */
export const VERIFICARI_ING_FARA_CONFIRMARE = 2;

/**
 * Cate verificari neprimite are de luat in seama o verificare noua pentru contul din `date`: socoteala din baza
 * (`numarate`) si, daca datele sunt ale contului salvat iar acesta e oprit, cel putin una. Intrerupatorul e el insusi
 * un refuz tinut minte, chiar daca randul din socoteala lipseste.
 */
export function refuzuriDeLuatInSeama(
  vechea: Pick<IngwebpayConfig, "sandbox" | "username" | "acces_refuzat_la">,
  date: Pick<IngwebpayConfig, "sandbox" | "username">,
  numarate: number,
): number {
  const n = Number.isFinite(numarate) && numarate > 0 ? Math.floor(numarate) : 0;
  return vechea.acces_refuzat_la && acelasiContIng(vechea, date) ? Math.max(n, 1) : n;
}

/** Urmatoarea verificare ceruta de om pleaca numai cu confirmarea lui? (regula 3 din antet) */
export function cereConfirmareIng(refuzuri: number): boolean {
  return refuzuri >= VERIFICARI_ING_FARA_CONFIRMARE;
}

export type UrmareVerificareIng =
  /** Datele scrise se salveaza: date noi, versiune noua, intrerupator sters. `verificata` = ING le-a primit. */
  | { fel: "scrie"; petic: PeticIngwebpay; verificata: boolean }
  /**
   * Nu se scrie nimic.
   *   refuzate                  ING a refuzat datele scrise
   *   nelamurit_dupa_refuzuri   ING nu a raspuns limpede, iar contul are deja verificari neprimite
   */
  | { fel: "nimic"; motiv: "refuzate" | "nelamurit_dupa_refuzuri" };

/**
 * Ce se face dupa ce ING a raspuns la verificarea datelor scrise acum. `refuzuri` = verificarile neprimite ale
 * contului dinaintea acesteia (`refuzuriDeLuatInSeama`).
 *
 * - `buna`: datele noi, bifate verificate, cu versiune noua si cu intrerupatorul sters.
 * - `credentiale`: nimic nu se scrie.
 * - `necunoscut`, cont fara refuzuri: datele noi se scriu NEverificate, cu versiune noua. Sunt date noi, isi merita
 *   prima incercare: prima plata le incearca, iar un refuz pune intrerupatorul.
 * - ⚠ `necunoscut`, cont CU refuzuri: nimic nu se scrie. Altfel prima plata ori cronul ar trimite, pe nevazute, inca
 *   o parola pentru un utilizator pe care banca a inceput deja sa-l numere (regula 4 din antet).
 */
export function urmareaVerificariiIng(
  date: IngwebpayConfigInput,
  verificare: "buna" | "credentiale" | "necunoscut",
  refuzuri: number,
  versiuneNoua: string,
): UrmareVerificareIng {
  if (verificare === "credentiale") return { fel: "nimic", motiv: "refuzate" };
  if (verificare === "necunoscut" && refuzuri > 0) return { fel: "nimic", motiv: "nelamurit_dupa_refuzuri" };
  return {
    fel: "scrie",
    petic: { ...date, legatura_verificata: verificare === "buna", versiune_acces: versiuneNoua, acces_refuzat_la: "", acces_refuzat_mesaj: "" },
    verificata: verificare === "buna",
  };
}
