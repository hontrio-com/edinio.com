/**
 * BCR GP webpay: plata cu cardul prin BCR, pe pagina de plata Global Payments (`3dsecure.gpwebpay.com`).
 *
 * Fisa completa, cu sursele, hotararile si ce ramane ipoteza: `docs/plati/GPWEBPAY.md`.
 *
 * Modul PUR: nici baza, nici retea, nici chei deschise. Il citesc checkoutul, actiunile de comanda si panoul, deci
 * trebuie sa poata fi importat de oriunde, inclusiv din probe.
 *
 * ⚠⚠ FARA NICIUN IMPORT DIN `node:` (si fara `semnatura.ts`): `lib/payment-methods.ts` il importa, iar pe acela il
 * importa componente care ruleaza in BROWSER (formularul de comanda, pagina comenzii, setarile). Cheile se deschid
 * numai pe server (`semnatura.ts`); aici se citeste doar FORMA textelor lipite (`formaCheiiGpe`). Proba de recensamant
 * (`gpwebpay-legat-peste-tot`) tine regula.
 *
 * ═══ CE PRIMESTE COMERCIANTUL DE LA BCR / GLOBAL PAYMENTS ═══
 *
 *   Numarul de comerciant     `MERCHANTNUMBER`, cel mult 10 caractere (de regula 10 cifre).
 *   Cheia privata             facuta de el in portalul GP webpay (fisierul `gpwebpay-pvk.key`, PEM criptat). SECRET.
 *   Parola cheii              aleasa de el cand a facut cheia. SECRET.
 *   Cheia publica a GPE       certificatul `gpe.signing_test.cer` / `gpe.signing_prod.cer`, din acelasi portal. Cu el
 *                             se verifica raspunsurile bancii. NU e secret (e acelasi pentru toti comerciantii).
 *
 * Partea publica a cheii magazinului o tine GPE (portalul o trimite cand se face cheia); Edinio n-are nevoie de ea.
 *
 * ⚠ CHEIA PRIVATA NU PLEACA NICIODATA DIN SERVER si nu ajunge inapoi in panou (se scrie, nu se citeste). Semneaza
 * formularul de plata si cererile catre serviciul web; cine o are poate porni plati si rambursari in numele magazinului.
 */

/** Cat de lunga poate fi o cheie lipita in panou (PEM): o cheie RSA de 4096 de biti criptata are sub 4 KB. */
export const LUNGIME_MAXIMA_PEM_GP = 12_000;

/**
 * Ce stim despre serviciul web al portii pentru contul asta (il afla verificarea legaturii). NU vine din formular.
 *
 *   ""   nestiut (inca neverificat ori banca n-a raspuns)
 *   da   GPE a raspuns semnat la o intrebare: starea platilor se poate afla si rambursarea pleaca din Edinio
 *   nu   GPE a spus ca operatia nu e ingaduita contului (PRCODE 25): platile merg, dar starea lor se afla NUMAI din
 *        raspunsul semnat adus de client, iar rambursarea se face din portalul GP webpay
 */
export type ServiciuWebGp = "" | "da" | "nu";

export type GpwebpayConfig = {
  enabled: boolean;
  /** Mediul de test GP webpay (`test.3dsecure.gpwebpay.com`), nu cel real. */
  sandbox: boolean;
  /** `MERCHANTNUMBER`, dat de banca. */
  merchant_number: string;
  /** SECRET. Cheia privata a magazinului, PEM (de regula criptata). */
  cheie_privata: string;
  /** SECRET. Parola cheii private. */
  parola_cheii: string;
  /** Certificatul (ori cheia publica) GPE pentru mediul ales, PEM ori DER in base64. NU e secret. */
  cheie_publica_gpe: string;
  /** Vezi `ServiciuWebGp`. Il pune serverul. */
  serviciu_web: ServiciuWebGp;
  /**
   * GPE a primit semnatura noastra si a raspuns semnat cu cheia pe care o avem, la salvarea care le-a scris ori la
   * „Verifica legatura”. NU vine din formular. Datele neverificate se folosesc si ele: prima plata le incearca.
   */
  legatura_verificata: boolean;
  /**
   * Amprenta datelor de semnare: un sir la intamplare, schimbat de server ori de cate ori se scriu numarul de
   * comerciant, cheile ori mediul. NU e secret. Un refuz se noteaza numai pe versiunea cu care a fost semnata plata.
   */
  versiune_chei: string;
  /**
   * ⚠ INTRERUPATORUL. Clipa (ISO) la care GPE a respins, semnat, semnatura noastra (PRCODE 31) ori numarul de
   * comerciant (PRCODE 11) pentru datele de acum; gol = nerespinse. Cat e scris, metoda nu se ofera la comanda si nu
   * se mai trimite nimic semnat cu ele. Il scrie numai serverul; il sterge o salvare care schimba datele de semnare.
   */
  chei_refuzate_la: string;
  /** Ce a spus GPE atunci, pe scurt. Pentru panou. */
  chei_refuzate_mesaj: string;
};

/**
 * Ce editeaza comerciantul in panou. Cheia privata si parola vin goale si, goale, inseamna „pastreaza-le”. Restul
 * (`serviciu_web`, verificarea, versiunea, intrerupatorul) nu vine niciodata din formular.
 */
export type GpwebpayConfigInput = Pick<
  GpwebpayConfig,
  "enabled" | "sandbox" | "merchant_number" | "cheie_privata" | "parola_cheii" | "cheie_publica_gpe"
>;

/** Eticheta metodei in formularul de comanda, cat timp comerciantul nu a scris alta in Setari, la Metode de plata. */
export const GPWEBPAY_TITLU_IMPLICIT = "Card online (BCR)";

export const GPWEBPAY_CONFIG_IMPLICITA: GpwebpayConfig = {
  enabled: false,
  sandbox: true,
  merchant_number: "",
  cheie_privata: "",
  parola_cheii: "",
  cheie_publica_gpe: "",
  serviciu_web: "",
  legatura_verificata: false,
  versiune_chei: "",
  chei_refuzate_la: "",
  chei_refuzate_mesaj: "",
};

/* ─── Adresele (HTTP API 2.x si WS API 3, v1.19) ─────────────────────────── */

export const GP_GAZDA_REALA = "3dsecure.gpwebpay.com";
export const GP_GAZDA_TEST = "test.3dsecure.gpwebpay.com";

/** Unde trimite browserul formularul semnat (`CREATE_ORDER`). */
export function adresaPortiiGp(sandbox: boolean): string {
  return `https://${sandbox ? GP_GAZDA_TEST : GP_GAZDA_REALA}/pgw/order.do`;
}

/** Serviciul web (SOAP): starea platii, rambursarea. */
export function adresaServiciuluiGp(sandbox: boolean): string {
  return `https://${sandbox ? GP_GAZDA_TEST : GP_GAZDA_REALA}/pay-ws/v1/PaymentService`;
}

/** Furnizorul serviciilor de plata pentru Romania (WS API, anexa 5: „Global Payments s.r.o. - RO”). */
export const GP_FURNIZOR = "0870";

/** Edinio vinde in lei. Moneda e codul numeric ISO 4217: 946 = RON. */
export const MONEDA_GP = "RON";
export const COD_MONEDA_GP = "946";

/**
 * Cat traieste pagina de plata GPE. Specificatia nu da o cifra; spune doar ca, daca raspunsul nu vine „in aproximativ
 * 15 minute”, se intreaba serviciul web. Peste asta se pun marjele din `server.ts`.
 */
export const SESIUNE_PLATA_GP_MS = 15 * 60_000;

/* ─── Citirea configurarii ───────────────────────────────────────────────── */

const sir = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
/**
 * ⚠ UN TEXT DE CHEIE PREA LUNG NU SE TAIE: taiat, ar fi alta cheie (ori un certificat care pare intreg, cu antetul
 * pastrat). Se citeste gol, adica „lipsa”. Salvarea nu lasa sa ajunga in baza unul prea lung.
 */
const textDeCheie = (v: unknown, max: number): string => {
  const t = typeof v === "string" ? v.trim() : "";
  return t.length <= max ? t : "";
};

/**
 * Configurarea citita din baza, adusa la forma ei. Orice camp lipsa ia valoarea implicita; nimic nu arunca, fiindca
 * o citeste si checkoutul.
 */
export function citesteConfigGpwebpay(raw: unknown): GpwebpayConfig {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const sw = o.serviciu_web;
  return {
    enabled: o.enabled === true,
    sandbox: o.sandbox !== false,
    merchant_number: sir(o.merchant_number, 20),
    /*
     * O cheie cifrata (`enc.v1.…`, citita cu clientul omului) e mai lunga decat cea in clar: cea mai lunga primita
     * (12 000 de semne) da 16 306 (masurat pe baza DEMO, 08.12.2026).
     */
    cheie_privata: textDeCheie(o.cheie_privata, LUNGIME_MAXIMA_PEM_GP * 2),
    /*
     * Citita cu clientul omului, parola e CIFRATA: `enc.v1.` si base64 rupt pe randuri de 76 de semne, mult mai lunga
     * decat cea in clar (cel mult 128 de semne). Masurat pe baza DEMO (08.12.2026, `privat.cripteaza`): 128 de semne
     * de trei octeti (`€`) dau 606. Peste margine se citeste goala, adica „lipsa”.
     */
    parola_cheii: typeof o.parola_cheii === "string" && o.parola_cheii.length <= 1024 ? o.parola_cheii : "",
    cheie_publica_gpe: textDeCheie(o.cheie_publica_gpe, LUNGIME_MAXIMA_PEM_GP),
    serviciu_web: sw === "da" || sw === "nu" ? sw : "",
    legatura_verificata: o.legatura_verificata === true,
    versiune_chei: sir(o.versiune_chei, 80),
    /* Orice sir negol inseamna „refuzate”: daca valoarea e stricata, greseala cade pe partea care nu semneaza nimic. */
    chei_refuzate_la: sir(o.chei_refuzate_la, 40),
    chei_refuzate_mesaj: sir(o.chei_refuzate_mesaj, 300),
  };
}

/**
 * `MERCHANTNUMBER`: „character 10”. In exemple e numar de 10 cifre; se primesc si litere, fiindca tipul e „character”.
 * Intra in sirul semnat si in XML, deci nu are voie sa poarte `|` ori semne de marcaj.
 */
export const MERCHANT_GP_VALID = /^[A-Za-z0-9]{2,10}$/;

/**
 * Parola cheii: orice caractere tiparibile, fara caractere de control. Portalul cere cel putin 8 caractere din trei
 * feluri, dar o cheie facuta altfel (OpenSSL) poate avea alta parola: nu se cere o forma anume.
 */
export const PAROLA_CHEII_GP_VALIDA = /^[^\x00-\x1F\x7F]{1,128}$/;

/** Antetul unei chei private PEM (ce primeste `deschideCheiaPrivataGp`). */
const PEM_PRIVAT = /-----BEGIN (?:ENCRYPTED |RSA )?PRIVATE KEY-----/;

/**
 * Forma textului lipit drept certificat GPE, FARA criptografie:
 *
 *   ok        arata a certificat ori a cheie publica: PEM cu antet si capat, ori DER in base64 (fisierul `.cer` binar,
 *             adus la text de pagina)
 *   lipsa     nimic scris
 *   privata   o cheie PRIVATA (n-are ce cauta aici)
 *   format    altceva
 *
 * ⚠ „ok” NU INSEAMNA „CHEIE BUNA”: daca textul chiar poarta o cheie RSA de 2048-4096 de biti se afla pe server, la
 * salvare (`citesteCheiaPublicaGpe`, inaintea oricarei scrieri), iar pornirea platii deschide cheile din nou.
 *
 * ⚠⚠ TOT CE PRIMESTE SERVERUL E „ok” AICI, pe aceleasi ramuri si in aceeasi ordine ca `citesteCheiaPublicaGpe`
 * (antetul oriunde in text, ca acolo: un fisier exportat poate avea randuri inainte de el). Altfel checkoutul ar
 * ascunde metoda unui magazin cu un certificat bun. Proba (`config.test.ts`) le compara pe aceleasi texte.
 */
export type FormaCheiiGpe = "ok" | "lipsa" | "privata" | "format";

const BASE64_STRICT_GP = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function formaCheiiGpe(text: string): FormaCheiiGpe {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return "lipsa";
  if (/PRIVATE KEY-----/.test(t)) return "privata";
  if (t.length > LUNGIME_MAXIMA_PEM_GP) return "format";
  if (/-----BEGIN CERTIFICATE-----/.test(t) || /-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(t)) return "ok";
  const fara = t.replace(/\s+/g, "");
  /* Numai modulul unei chei de 2048 de biti are 256 de octeti (344 de semne in base64): un certificat e mai lung. */
  return fara.length >= 400 && BASE64_STRICT_GP.test(fara) ? "ok" : "format";
}

/**
 * ⚠ UN SECRET POATE SOSI NEDECRIPTAT (lectia de la LibraPay, 06.12.2026). `store_settings` e o vedere care decripteaza
 * numai pentru cheia de serviciu: citita cu clientul omului, cheia si parola vin ca `enc.v1.…`. Forma lor nu se poate
 * verifica acolo, dar se stie ca sunt scrise.
 */
const NEDECRIPTAT = /^enc\.v1\./;

const cheieScrisa = (v: string): boolean => NEDECRIPTAT.test(v) || PEM_PRIVAT.test(v);
const parolaScrisa = (v: string): boolean => NEDECRIPTAT.test(v) || PAROLA_CHEII_GP_VALIDA.test(v);

/**
 * Gata de oferit la comanda? Pornita, cu numar de comerciant, cu cheia privata si parola ei scrise, cu o cheie
 * publica GPE citibila si cu date pe care GPE nu le-a respins.
 *
 * ⚠ RASPUNDE LA FEL CU SECRETELE DECRIPTATE SI CU CELE NEDECRIPTATE: regula e citita si de pagini care citesc
 * configurarea cu clientul omului. Cine SEMNEAZA intreaba `gpwebpayPoateSemna`.
 *
 * ⚠ CU DATELE RESPINSE METODA NU SE MAI OFERA: clientul ar ajunge la poarta si ar primi o pagina de eroare.
 */
export function gpwebpayGata(raw: unknown): boolean {
  const c = citesteConfigGpwebpay(raw);
  return c.enabled && !c.chei_refuzate_la
    && MERCHANT_GP_VALID.test(c.merchant_number)
    && cheieScrisa(c.cheie_privata) && parolaScrisa(c.parola_cheii)
    && formaCheiiGpe(c.cheie_publica_gpe) === "ok";
}

/** Are cheia privata si parola in clar (decriptate)? Pentru cine are deja configurarea citita cu cheia de serviciu. */
export function areCheiaInClarGp(c: Pick<GpwebpayConfig, "cheie_privata" | "parola_cheii">): boolean {
  return PEM_PRIVAT.test(c.cheie_privata) && !NEDECRIPTAT.test(c.cheie_privata)
    && PAROLA_CHEII_GP_VALIDA.test(c.parola_cheii) && !NEDECRIPTAT.test(c.parola_cheii);
}

/**
 * Se poate semna ACUM? Tot ce cere `gpwebpayGata`, cu cheia si parola in clar. O intreaba pornirea platii (formularul),
 * intrebarile catre serviciul web, cronul si rambursarea, care citesc cu cheia de serviciu. Daca cheia chiar se
 * deschide cu parola se afla abia la semnare (`server.ts`); la salvare se verifica.
 */
export function gpwebpayPoateSemna(raw: unknown): boolean {
  return gpwebpayGata(raw) && areCheiaInClarGp(citesteConfigGpwebpay(raw));
}

/** Mediul unei plati, cum se scrie pe randul ei. */
export type MediuGp = "test" | "live";

export const mediulGp = (c: Pick<GpwebpayConfig, "sandbox">): MediuGp => (c.sandbox ? "test" : "live");

/**
 * De ce NU se poate intreba serviciul web, acum, despre o plata; `null` = se poate.
 *
 *   deconectat        magazinul nu mai are GP webpay conectat (configurarea stearsa ori fara numar de comerciant)
 *   alte_date         configurarea salvata e a altui numar de comerciant ori a altui mediu decat cele cu care a
 *                     pornit plata: GPE n-ar cunoaste plata
 *   chei_refuzate     GPE a respins datele de acum: nu se trimite nimic semnat cu ele
 *   fara_serviciu     GPE a spus ca serviciul web nu e ingaduit contului: starea se afla numai din raspunsul semnat
 *   cheie_necitita    cheia privata ori parola nu au putut fi descifrate (ori lipsesc): n-avem cu ce semna
 */
export type PiedicaIntrebareGp = "deconectat" | "alte_date" | "chei_refuzate" | "fara_serviciu" | "cheie_necitita" | null;

/**
 * Se poate intreba GPE despre plata asta cu datele salvate ACUM? E SINGURA regula: o citesc poarta prin care trece
 * orice intrebare (`server.ts`) si caseta platii, care ii spune omului de ce nu are buton.
 *
 * Ordinea: intai contul, apoi intrerupatorul, apoi serviciul web, apoi cheia.
 */
export function piedicaIntrebariiGp(
  cfg: Pick<GpwebpayConfig, "sandbox" | "merchant_number" | "cheie_privata" | "parola_cheii" | "chei_refuzate_la" | "serviciu_web"> | null,
  plata: { mediu: string; merchant_number: string | null },
): PiedicaIntrebareGp {
  if (!cfg || !cfg.merchant_number) return "deconectat";
  if (cfg.merchant_number !== plata.merchant_number || mediulGp(cfg) !== plata.mediu) return "alte_date";
  if (cfg.chei_refuzate_la) return "chei_refuzate";
  if (cfg.serviciu_web === "nu") return "fara_serviciu";
  if (!areCheiaInClarGp(cfg)) return "cheie_necitita";
  return null;
}

/** Campurile pe care le completeaza omul. */
export type CampGpwebpay = "merchant_number" | "cheie_privata" | "parola_cheii" | "cheie_publica_gpe";

/**
 * Prima greseala din FORMA configurarii: campul si textul pentru comerciant (cu diacritice), sau `null`. Cheia privata
 * si parola goale sunt acceptate aici: inseamna „pastreaza-le pe cele salvate”. Daca cheia se deschide cu parola si
 * daca certificatul GPE poarta o cheie RSA buna se verifica la salvare, pe server (`salvare.ts`).
 */
export function gresealaConfigGpwebpay(
  c: Pick<GpwebpayConfig, "merchant_number" | "cheie_privata" | "parola_cheii" | "cheie_publica_gpe">,
): { camp: CampGpwebpay; mesaj: string } | null {
  if (!c.merchant_number) return { camp: "merchant_number", mesaj: "Numărul de comerciant este obligatoriu." };
  if (!MERCHANT_GP_VALID.test(c.merchant_number)) {
    return {
      camp: "merchant_number",
      mesaj: "Numărul de comerciant are cel mult 10 caractere, numai litere și cifre. Copiază-l exact din contractul ori din e-mailul primit de la bancă.",
    };
  }
  if (c.cheie_privata) {
    if (c.cheie_privata.length > LUNGIME_MAXIMA_PEM_GP) {
      return { camp: "cheie_privata", mesaj: "Textul cheii private e prea lung. Lipește numai conținutul fișierului gpwebpay-pvk.key." };
    }
    if (/-----BEGIN (?:RSA )?PUBLIC KEY-----|-----BEGIN CERTIFICATE-----/.test(c.cheie_privata)) {
      return {
        camp: "cheie_privata",
        mesaj: "Ai lipit o cheie publică ori un certificat. Aici intră cheia PRIVATĂ a magazinului (fișierul gpwebpay-pvk.key).",
      };
    }
    /*
     * ⚠ Ce incepe cu marcajul `enc.v1.` NU s-ar cifra in baza (`privat.cripteaza` il socoteste deja cifrat): ar sta
     * acolo in clar si s-ar citi gol. O cheie adevarata nu incepe asa.
     */
    if (!PEM_PRIVAT.test(c.cheie_privata) || NEDECRIPTAT.test(c.cheie_privata)) {
      return {
        camp: "cheie_privata",
        mesaj: "Nu recunosc cheia privată. Lipește tot conținutul fișierului gpwebpay-pvk.key, de la „-----BEGIN” până la „-----END ...-----”.",
      };
    }
  }
  if (c.parola_cheii && !PAROLA_CHEII_GP_VALIDA.test(c.parola_cheii)) {
    return { camp: "parola_cheii", mesaj: "Parola cheii nu poate conține rânduri noi ori caractere de control și are cel mult 128 de caractere." };
  }
  /* La fel pentru parola: cu marcajul in fata ar ramane in clar in baza. */
  if (NEDECRIPTAT.test(c.parola_cheii)) {
    return { camp: "parola_cheii", mesaj: "Parola cheii nu poate începe cu „enc.v1.”: așa ar rămâne necifrată. Fă cheia din nou în portalul GP webpay, cu altă parolă." };
  }
  const forma = formaCheiiGpe(c.cheie_publica_gpe);
  if (forma !== "ok") return { camp: "cheie_publica_gpe", mesaj: MESAJ_CHEIE_GPE[forma] };
  return null;
}

/**
 * Ce i se spune omului despre un certificat GPE care nu se poate folosi: dupa forma lui (aici) ori dupa cheia din el
 * (`citesteCheiaPublicaGpe`, la salvare, pe server).
 */
export const MESAJ_CHEIE_GPE: Record<"lipsa" | "format" | "privata" | "tip" | "marime", string> = {
  lipsa: "Cheia publică a GP webpay este obligatorie: certificatul gpe.signing_test (pentru test) ori gpe.signing_prod (real), din portalul GP webpay.",
  format: "Nu recunosc certificatul GP webpay. Lipește conținutul fișierului gpe.signing_test.pem ori gpe.signing_prod.pem (ori al fișierului .cer).",
  privata: "Ai lipit o cheie PRIVATĂ în locul certificatului GP webpay. Cheia privată nu se pune aici; certificatul GP webpay e public.",
  tip: "Certificatul lipit nu poartă o cheie RSA, ca cel al GP webpay.",
  marime: "Certificatul lipit poartă o cheie de altă mărime decât cea a GP webpay (2048 de biți).",
};
