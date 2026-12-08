import type { Permisiune } from "./permisiuni";

/*
 * CE NU TRECE PRIN POARTA MAGAZINULUI, SI DE CE (etapa E7 din docs/magazine-si-roluri/PLAN.md, capitolul 6.2).
 *
 * Regula: fiecare functie exportata dintr-un fisier „use server”, fiecare metoda de ruta si fiecare pagina a panoului
 * isi declara permisiunea chemand poarta (`./magazin`). Ce nu o cheama sta AICI, cu motivul scris. Proba
 * `permisiuni-pe-functii.test.ts` cade daca o functie n-are nici poarta, nici rand aici, si cade si daca un rand de
 * aici nu mai are functie.
 *
 * ⚠ O exceptie nu inseamna „fara paza”: inseamna „alta paza decat a magazinului”. Unde paza se poate citi din sursa
 * (administratorul platformei, secretul cronului, omul logat), exceptia cere si DOVADA ei: o expresie care trebuie sa
 * se gaseasca in textul functiei.
 *
 * Modul PUR, numai date. Il citesc probele si scriptul care scrie lista „functie → permisiune”.
 */

export interface FelExceptie {
  motiv: string;
  /** Ce trebuie sa se gaseasca in textul functiei (sau al fisierului, la rute) ca exceptia sa fie adevarata. */
  dovada?: RegExp;
}

const OM_LOGAT = /auth\.getUser\(\)|getCachedUser\(\)/;

/** Felurile de exceptie. Fiecare functie exceptata tine de unul dintre ele. */
export const FELURI_EXCEPTIE = {
  vitrina: { motiv: "vitrina: o cheama cumparatorul sau un vizitator, fara cont de comerciant" },
  autentificare: { motiv: "intrarea in cont: inca nu exista un om logat" },
  cont: { motiv: "contul omului logat, nu un magazin: fiecare isi atinge doar randurile lui", dovada: OM_LOGAT },
  platforma: { motiv: "panoul platformei: doar administratorii si redactorii Edinio", dovada: /require(?:Admin|BlogEditor)(?:Api)?\(/ },
  cron: { motiv: "cron: il cheama doar planificatorul, cu secretul lui", dovada: /verificaCron\(|verifyCron\(/ },
  furnizor: { motiv: "chemat de un furnizor (webhook, intoarcere de la plata, feed): il pazeste semnatura, secretul sau cheia lui" },
  cumparator: { motiv: "contul CUMPARATORULUI din vitrina: are sesiunea lui, separata de a comerciantului (`lib/cont`)" },
  intern: { motiv: "functie interna de server: nu atinge un magazin decat prin altele, care trec prin poarta" },
  trimitere: { motiv: "pagina doar trimite mai departe, spre una care trece prin poarta" },
} as const satisfies Record<string, FelExceptie>;

export type NumeFel = keyof typeof FELURI_EXCEPTIE;

const A = "src/lib/actions/";
const pe = (fisier: string, fel: NumeFel, ...functii: string[]): Array<[string, NumeFel]> =>
  functii.map((f) => [`${A}${fisier}.actions.ts::${f}`, fel]);

/** Actiunile de server care nu trec prin poarta, fiecare cu felul ei. Cheia: `fisier::functie`. */
export const ACTIUNI_EXCEPTATE: Readonly<Record<string, NumeFel>> = Object.fromEntries([
  // ── vitrina
  ...pe("abandoned-cart", "vitrina", "trackAbandonedCart", "getRecoverableCart"),
  ...pe("anaf", "vitrina", "lookupCuiPublic"),
  ...pe("announcement", "vitrina", "getPublishedAnnouncements", "getLatestAnnouncement", "getLatestAnnouncements"),
  ...pe("blog-abonati", "vitrina", "aboneazaLaBlog", "confirmaAbonarea", "dezaboneazaDinBlog"),
  ...pe("blog-public", "vitrina", "numaraCitirea"),
  ...pe("branding", "vitrina", "getEdinioBadgeHidden"),
  ...pe("business", "vitrina", "checkSlugAvailability"),
  ...pe("cautare-storefront", "vitrina", "cautaSugestii"),
  ...pe("contact", "vitrina", "submitContactMessage"),
  ...pe("discount", "vitrina", "validateDiscount"),
  ...pe("migration", "vitrina", "submitMigrationLead"),
  ...pe("netopia", "vitrina", "getNetopiaBadge"),
  ...pe("offer", "vitrina", "recordOfferImpressions", "getCheckoutBumps", "getCartCrossSell"),
  ...pe("order", "vitrina", "placeOrder", "placeCartOrder"),
  ...pe("page", "vitrina", "submitPageForm", "aboneazaNewsletter"),
  ...pe("return", "vitrina", "lookupReturnableOrder", "submitReturnRequest"),
  ...pe("shipping", "vitrina", "getLockers"),
  ...pe("store", "vitrina", "getPublicStoreConfig", "getCartPricing"),
  /* Refuzul cererii Hontrio: sterge doar cookie-ul cererii din browserul celui care refuza. */
  ...pe("hontrio", "vitrina", "refuzaHontrio"),

  // ── intrarea in cont si contul omului logat
  ...pe("auth", "autentificare", "login", "register", "forgotPassword", "resetPassword"),
  ...pe("auth", "cont", "sendMfaOtp", "verifyAndEnableMfaEmail", "verifyAndDisableMfaEmail", "schimbaParola", "deleteAccount", "trackOnboardingStep"),
  ...pe("announcement", "cont", "markAnnouncementsSeen", "getUnreadAnnouncementsCount"),
  ...pe("plata-onboarding", "cont", "verificaPlataOnboarding"),
  /*
   * Pagina de plan intreaba ce-i poate oferi omului pe langa planuri (testarea gratuita, ori un plan platit care ii
   * asteapta deja magazinul): raspunde doar despre contul lui.
   */
  ...pe("testare", "cont", "ofertaPasuluiDePlan"),
  ...pe("store", "cont", "updateProfileName"),
  ...pe("tur-actualizare", "cont", "marcheazaTurulVazut"),
  /* Omul fara niciun magazin isi redeschide pasii de deschidere a unui magazin: atinge doar contul lui. */
  ...pe("cont-fara-magazin", "cont", "vreauMagazinulMeu"),
  /*
   * Acceptarea unei invitatii in echipa: omul nu e INCA in echipa, deci nu are cum trece prin poarta magazinului. Paza
   * e jetonul din e-mail, adresa contului si folosirea unica, verificate de baza (`accepta_invitatia_in_echipa`).
   */
  ...pe("invitatie", "cont", "acceptaInvitatiaMea"),
  ...pe("invitatie", "autentificare", "inregistreazaInvitatul"),
  /* Orice om logat poate urca un fisier (cu limita de rata). In biblioteca unui magazin intra prin `registerMedia`, care trece prin poarta. */
  ...pe("upload", "cont", "uploadImage", "createVideoUpload"),

  // ── panoul platformei
  ...pe("admin-analytics", "platforma", "porneste", "deconecteaza"),
  ...pe("announcement", "platforma", "listAnnouncements", "createAnnouncement", "updateAnnouncement", "deleteAnnouncement", "togglePublishAnnouncement", "togglePinAnnouncement"),
  ...pe("blog", "platforma",
    "listeazaAutori", "creeazaAutor", "actualizeazaAutor", "stergeAutor", "articoleAleAutorului", "listeazaCategorii",
    "creeazaCategorie", "actualizeazaCategorie", "stergeCategorie", "articoleAleCategoriei", "eticheteleArticolului",
    "listeazaEtichete", "stergeEticheta", "listeazaArticole", "iaArticol", "articolDePrevizualizat", "creeazaArticol",
    "actualizeazaArticol", "stergeArticol", "listeazaVersiuni", "iaVersiune", "revinoLaVersiune"),
  ...pe("blog-abonati", "platforma", "listeazaAbonati", "exportaAbonati", "stergeAbonat"),
  ...pe("blog-redactori", "platforma", "listeazaRedactori", "faRedactor", "scoateRedactor"),

  // ── interne
  /* Dispecerul facturarii automate: alege casa, iar functia casei alese trece prin poarta (`ORICE_FAPTA_PE_COMENZI`). */
  ...pe("invoice-auto", "intern", "maybeAutoInvoice"),
  /* Primeste clientul bazei ca argument, deci nu se poate chema din browser; o cheama doar cronul de urmarire. */
  ...pe("packeta", "intern", "actualizeazaUrmarirePacketa"),
]);

/** Rutele care nu trec prin poarta: prima regula potrivita pe drumul fisierului. */
export const RUTE_EXCEPTATE: ReadonlyArray<{ tipar: RegExp; fel: NumeFel; nota?: string }> = [
  { tipar: /^src\/app\/api\/cron\//, fel: "cron" },
  { tipar: /^src\/app\/api\/admin\//, fel: "platforma" },
  { tipar: /^src\/app\/api\/cont\//, fel: "cumparator" },
  { tipar: /^src\/app\/api\/auth\/(iesire)\//, fel: "autentificare" },
  { tipar: /^src\/app\/api\/auth\/mfa\//, fel: "cont" },
  { tipar: /\/webhook\//, fel: "furnizor" },
  { tipar: /^src\/app\/api\/(ipay|klarna|netopia|revolut|tbi)\/(start|return|callback|notify|notificare)\//, fel: "furnizor", nota: "plata cumparatorului si intoarcerea de la procesator" },
  { tipar: /^src\/app\/api\/payu\/(start|intoarcere|notificare)\//, fel: "furnizor", nota: "plata cumparatorului prin PayU, intoarcerea si notificarile semnate" },
  { tipar: /^src\/app\/api\/viva\/(start|intoarcere|notificare)\//, fel: "furnizor", nota: "plata cumparatorului prin Viva, intoarcerea si notificarile (verificate in API)" },
  { tipar: /^src\/app\/api\/librapay\/(start|formular|intoarcere|notificare)\//, fel: "furnizor", nota: "plata cumparatorului prin LibraPay: formularul semnat, intoarcerea si notificarile (verificate prin semnatura)" },
  { tipar: /^src\/app\/api\/ingwebpay\/(start|intoarcere)\//, fel: "furnizor", nota: "plata cumparatorului prin ING WebPay si intoarcerea lui (starea se intreaba la banca, adresa nu dovedeste nimic)" },
  { tipar: /^src\/app\/api\/egenius\/(start|plata|intoarcere|notificare)\//, fel: "furnizor", nota: "plata cumparatorului prin UniCredit eGenius: pagina-punte, intoarcerea si notificarile (starea se intreaba la banca; adresa si notificarea nu dovedesc nimic)" },
  { tipar: /^src\/app\/api\/gpwebpay\/(start|plata|intoarcere)\//, fel: "furnizor", nota: "plata cumparatorului prin BCR GP webpay: formularul semnat si intoarcerea clientului (raspunsul se verifica cu certificatul GP webpay; adresa singura nu dovedeste nimic)" },
  { tipar: /^src\/app\/api\/stripe\/(order-checkout|return)\//, fel: "furnizor", nota: "plata cumparatorului prin Stripe Connect" },
  { tipar: /^src\/app\/api\/hontrio\/v1\//, fel: "furnizor", nota: "API-ul pentru Hontrio: jetonul lui" },
  { tipar: /^src\/app\/api\/pepita\/(comenzi|produse|stoc)\//, fel: "furnizor", nota: "feedurile si comenzile Pepita: cheia din adresa" },
  { tipar: /^src\/app\/api\/themarketer\/\[cheie\]\//, fel: "furnizor", nota: "feedurile theMarketer: cheia din adresa" },
  { tipar: /^src\/app\/api\/okazii\/feed\/\[magazin\]\/\[cheie\]\//, fel: "furnizor", nota: "feedul Okazii.ro: cheia din adresa, comparata dupa amprenta" },
  { tipar: /^src\/app\/api\/altex\/aprobare\/\[magazin\]\/\[cheie\]\//, fel: "furnizor", nota: "anuntul aprobarilor Altex: cheia din adresa; continutul doar porneste o recitire autentificata" },
  { tipar: /^src\/app\/api\/innoship\/track\//, fel: "furnizor", nota: "urmarirea Innoship: secretul din adresa" },
  { tipar: /^src\/app\/api\/(analitice\/eveniment|meta\/eveniment|tiktok\/eveniment|consimtamant|recovery\/unsubscribe|img|upload-customization|woot\/(cities|counties))\//, fel: "vitrina" },
  { tipar: /^src\/app\/api\/(anaf\/lookup|domains\/lookup|domains\/pricing|notifications\/test|upload)\//, fel: "cont", nota: "orice om logat, fara magazin" },
  { tipar: /^src\/app\/api\/support\/tickets\/\[id\]\//, fel: "cont", nota: "tichetul omului logat" },
];

/** Paginile panoului care nu trec prin poarta. */
export const PAGINI_EXCEPTATE: Readonly<Record<string, NumeFel>> = {
  "src/app/(dashboard)/dashboard/editor/design/page.tsx": "trimitere",
  "src/app/(dashboard)/dashboard/editor/sectiuni/page.tsx": "trimitere",
  "src/app/(dashboard)/dashboard/pages/[pageId]/edit/page.tsx": "trimitere",
  "src/app/(dashboard)/dashboard/store/page.tsx": "trimitere",
  /* „Adauga un magazin” tine de cont (omul isi face un magazin nou), nu de magazinul in care lucreaza acum. */
  "src/app/(dashboard)/dashboard/magazin-nou/page.tsx": "cont",
  /* Tichetele de suport sunt ale omului: fiecare si le vede pe ale lui (regula bazei, pe `user_id`). */
  "src/app/(dashboard)/dashboard/suport/[id]/page.tsx": "cont",
};

/**
 * Functiile a caror cerinta nu e scrisa pe loc, ci socotita din ce se cere. Fiecare cu permisiunile care pot iesi si
 * cu regula, pe scurt.
 */
export const CERINTE_CALCULATE: Readonly<Record<string, { pot: readonly Permisiune[]; cum: string }>> = {
  [`${A}order.actions.ts::updateOrder`]: {
    pot: ["comenzi.editeaza", "comenzi.anuleaza"],
    cum: "anularea si rambursarea (starea comenzii sau a platii) cer `comenzi.anuleaza`; orice alta schimbare, `comenzi.editeaza`",
  },
  [`${A}bulk-orders.actions.ts::bulkUpdateOrderStatus`]: {
    pot: ["comenzi.editeaza", "comenzi.anuleaza"],
    cum: "ca la o singura comanda: trecerea in „Anulata” sau „Rambursata” cere `comenzi.anuleaza`",
  },
  [`${A}product.actions.ts::bulkProductAction`]: {
    pot: ["produse.editeaza", "produse.sterge"],
    cum: "stergerea in masa cere `produse.sterge`; restul schimbarilor in masa, `produse.editeaza`",
  },
  [`${A}store.actions.ts::updatePageContent`]: {
    pot: ["setari.vanzare.editeaza", "setari.magazin.editeaza", "design.editeaza"],
    cum: "fiecare cheie trimisa isi cere permisiunea ei (`PERMISIUNEA_CHEII`); o cheie necunoscuta cere `design.editeaza`",
  },
  [`${A}business.actions.ts::updateBusiness`]: {
    pot: ["integrari.administreaza", "setari.magazin.editeaza", "design.editeaza"],
    cum: "fiecare coloana trimisa isi cere permisiunea ei (`CERINTA_COLOANEI`): comutatoarele integrarilor, infatisarea si publicarea, datele magazinului",
  },
};
