/**
 * Corpurile cererilor catre UniCredit eGenius. Modul PUR: din datele comenzii iese corpul cererii, camp cu camp, ca
 * regula sa poata fi probata fara retea. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ═══ PORNIREA PLATII: `INITIATE_CHECKOUT` (referinta, „Hosted Checkout > Initiate Checkout”, versiunea 100) ═══
 *
 *   apiOperation                      `INITIATE_CHECKOUT`
 *   interaction.operation             `PURCHASE` (banii se iau) ori `AUTHORIZE` (banii se blocheaza)
 *   interaction.merchant.name         numele magazinului, 1-40 de caractere; apare pe pagina de plata
 *   interaction.returnUrl             unde aduce banca clientul dupa plata (isi adauga singura `resultIndicator`)
 *   interaction.cancelUrl             unde il aduce daca renunta
 *   interaction.timeoutUrl            unde il aduce daca nu plateste la timp
 *   interaction.timeout               cate secunde are clientul (600-1800)
 *   interaction.displayControl        adresa de facturare si e-mailul nu se cer pe pagina bancii (`HIDE`)
 *   order.id                          id-ul platii NOASTRE (unic pe contul comerciantului, cel mult 40 de caractere)
 *   order.amount                      suma ca sir zecimal: 102,31 lei = "102.31"
 *   order.currency                    `RON`
 *   order.description                 cel mult 127 de caractere
 *   order.reference                   numarul comenzii, cel mult 40 de caractere (dupa el o gaseste omul in portal)
 *   order.notificationUrl             NUMAI cand magazinul primeste notificari (vezi `config.ts`)
 *
 * ⚠ TOATE CELE TREI ADRESE SUNT ACEEASI: ruta noastra de intoarcere a platii. Acolo se INTREABA banca si se
 * hotaraste; faptul ca omul a venit pe adresa „de renuntare” nu dovedeste ca nu a platit.
 *
 * ⚠ FARA DATE PERSONALE: nici numele clientului, nici e-mailul, nici adresa lui nu pleaca la banca.
 *
 * ⚠ FARA `interaction.locale`. Referinta: fara el, pagina bancii ia limba browserului platitorului. Ghidul nu spune
 * ce limbi are pagina, nici ce face poarta cu una pe care n-o are; o valoare neprimita ar opri TOATE platile. Limba
 * nu merita riscul asta.
 *
 * ⚠ NUMAI CAMPURI DIN REFERINTA, cu valori din listele ei. Fiecare camp in plus e inca un motiv pentru care poarta
 * poate respinge pornirea.
 *
 * ⚠ FARA DIACRITICE. Ghidul: orice camp trimis procesatorului de carduri e restrans la ISO-8859-1, iar poarta
 * respinge caracterele pe care nu le poate reprezenta („ș”, „ț” si „ă” nu sunt in ISO-8859-1). Numele magazinului
 * si descrierea pleaca in ASCII tiparibil.
 *
 * ═══ RAMBURSAREA: `REFUND` ═══
 *
 *   apiOperation          `REFUND`
 *   transaction.amount    suma de intors, sir zecimal
 *   transaction.currency  `RON`
 *
 * Comanda si tranzactia sunt in CALEA cererii (`PUT .../order/<id>/transaction/<id tranzactie>`). Id-ul tranzactiei
 * il alegem noi (`idTranzactieiDeRambursare`): aceeasi cerere retrimisa cu acelasi id nu intoarce banii a doua oara
 * (ghidul: „tranzactia bancara nu se repeta si nu se transfera fonduri duplicate”).
 */

import { MONEDA_EGENIUS, SESIUNE_PLATA_EGENIUS_S, type OperatieEgenius } from "./config";

/** Litere fara diacritice si numai caractere ASCII tiparibile. */
function ascii(text: string, max: number): string {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/["\\<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** `interaction.merchant.name` e obligatoriu si are 1-40 de caractere: un nume gol devine „Magazin”. */
export function numeleMagazinuluiEgenius(numeMagazin: string): string {
  return ascii(numeMagazin, 40) || "Magazin";
}

/** `order.description`: „Comanda 0123 - Casa Lumen”. Fara date personale. Cel mult 127 de caractere. */
export function descriereaPlatiiEgenius(numarComanda: string, numeMagazin: string): string {
  const nr = ascii(String(numarComanda ?? "").replace(/^#/, ""), 40);
  const magazin = ascii(numeMagazin, 60);
  return [`Comanda ${nr || "fara numar"}`, magazin].filter(Boolean).join(" - ").slice(0, 127);
}

/** `order.reference`: numarul comenzii, fara „#”, cel mult 40 de caractere; gol daca nu ramane nimic. */
export function referintaComenziiEgenius(numarComanda: string): string {
  return ascii(String(numarComanda ?? "").replace(/^#/, ""), 40);
}

/**
 * Bani -> sirul zecimal cerut de banca: 10231 -> "102.31". Arunca la orice nu e un intreg pozitiv: o suma gresita nu
 * pleaca la banca.
 */
export function sumaZecimalaEgenius(bani: number): string {
  if (!Number.isSafeInteger(bani) || bani <= 0) throw new Error("Suma nu e un numar intreg pozitiv de bani.");
  return `${Math.floor(bani / 100)}.${String(bani % 100).padStart(2, "0")}`;
}

/** O adresa a noastra data bancii: https, fara parametri si fara fragment (banca isi adauga singura parametrii). */
const ADRESA_HTTPS = /^https:\/\/[^\s?#]+$/;
/** Masina proprie, pe http: `localhost`, `127.0.0.1`, `[::1]` ori un nume `*.localhost`, cu port ori fara. */
const ADRESA_LOCALA = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(?::\d{1,5})?\/[^\s?#]*$/;

/**
 * E buna adresa de intoarcere?
 *
 * ⚠ IN PRODUCTIE NUMAI HTTPS. O variabila de mediu gresita (`NEXT_PUBLIC_APP_URL` ramasa pe http ori pe o masina de
 * dezvoltare) trebuie sa opreasca pornirea platii, cu o urma in jurnal: altfel clientul ar plati si ar fi trimis
 * intr-un loc din care nu se mai intoarce in magazin.
 *
 * `ingaduieLocala` (numai in dezvoltare, `next dev`): serverul local nu are https, deci adresa poate fi http, dar
 * NUMAI pe masina proprie. Fara asta fluxul nu se poate incerca local deloc.
 */
export function adresaDeIntoarcereBunaEgenius(adresa: string, ingaduieLocala = false): boolean {
  return ADRESA_HTTPS.test(adresa) || (ingaduieLocala && ADRESA_LOCALA.test(adresa));
}

/** Adresa de notificare se da bancii NUMAI pe https (referinta o cere asa; secretul nu pleaca pe http). */
export function adresaDeNotificareBunaEgenius(adresa: string): boolean {
  return ADRESA_HTTPS.test(adresa);
}

/** `order.id` e id-ul platii noastre: un UUID (36 de caractere, sub cele 40 primite de banca). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type DateInitiere = {
  operatie: OperatieEgenius;
  sumaBani: number;
  /** Adresa noastra de intoarcere a platii, fara parametri. */
  adresaIntoarcere: string;
  /** Adresa noastra de notificare a platii; `null` = magazinul nu primeste notificari. */
  adresaNotificare: string | null;
  numarComanda: string;
  numeMagazin: string;
  /** Id-ul randului din `egenius_plati`: devine `order.id` la banca. */
  idPlata: string;
  /** Numai in dezvoltare: adresa de intoarcere poate fi http pe masina proprie. */
  ingaduieIntoarcereaLocala?: boolean;
};

export type CorpInitiere = {
  apiOperation: "INITIATE_CHECKOUT";
  interaction: {
    operation: OperatieEgenius;
    merchant: { name: string };
    returnUrl: string;
    cancelUrl: string;
    timeoutUrl: string;
    timeout: number;
    displayControl: { billingAddress: "HIDE"; customerEmail: "HIDE" };
  };
  order: {
    id: string;
    amount: string;
    currency: string;
    description: string;
    reference?: string;
    notificationUrl?: string;
  };
};

/**
 * Corpul cererii `INITIATE_CHECKOUT`. Arunca la o suma, un id ori o adresa gresita: o cerere stricata nu pleaca la
 * banca (cine cheama scrie randul platii „eroare”, cu motivul).
 */
export function corpulInitieriiEgenius(d: DateInitiere): CorpInitiere {
  if (!UUID.test(d.idPlata)) throw new Error("Id-ul platii nu e un UUID.");
  if (d.operatie !== "PURCHASE" && d.operatie !== "AUTHORIZE") throw new Error("Felul tranzactiei nu e unul cunoscut.");
  if (!adresaDeIntoarcereBunaEgenius(d.adresaIntoarcere, d.ingaduieIntoarcereaLocala === true)) {
    throw new Error("Adresa de intoarcere nu e o adresa https fara parametri.");
  }
  if (d.adresaNotificare !== null && !adresaDeNotificareBunaEgenius(d.adresaNotificare)) {
    throw new Error("Adresa de notificare nu e o adresa https fara parametri.");
  }
  const referinta = referintaComenziiEgenius(d.numarComanda);
  const corp: CorpInitiere = {
    apiOperation: "INITIATE_CHECKOUT",
    interaction: {
      operation: d.operatie,
      merchant: { name: numeleMagazinuluiEgenius(d.numeMagazin) },
      returnUrl: d.adresaIntoarcere,
      cancelUrl: d.adresaIntoarcere,
      timeoutUrl: d.adresaIntoarcere,
      timeout: SESIUNE_PLATA_EGENIUS_S,
      displayControl: { billingAddress: "HIDE", customerEmail: "HIDE" },
    },
    order: {
      id: d.idPlata,
      amount: sumaZecimalaEgenius(d.sumaBani),
      currency: MONEDA_EGENIUS,
      description: descriereaPlatiiEgenius(d.numarComanda, d.numeMagazin),
    },
  };
  if (referinta) corp.order.reference = referinta;
  if (d.adresaNotificare !== null) corp.order.notificationUrl = d.adresaNotificare;
  return corp;
}

/* ─── Rambursarea ─────────────────────────────────────────────────────────── */

/** Prefixul tranzactiilor de rambursare pornite din Edinio; dupa el se recunosc in portalul bancii. */
export const PREFIX_RAMBURSARE_EGENIUS = "edn-r-";

/** Un id de tranzactie pus de noi: prefixul si un numar. */
const ID_AL_NOSTRU = /^edn-r-([1-9][0-9]{0,3})$/;

/**
 * Id-ul urmatoarei tranzactii de rambursare: `edn-r-<n>`, cu `n` = cel mai mare numar pus de noi pe comanda asta la
 * banca, plus unu. `idExistente` = id-urile TUTUROR tranzactiilor comenzii, cum le-a spus banca acum.
 *
 * ⚠ DE CE DIN CE E LA BANCA, nu dintr-un contor al nostru. O cerere al carei raspuns s-a pierdut poate sa fi ajuns
 * ori nu. Daca a ajuns, intrebarea de dinaintea reincercarii o vede: numarul creste, iar suma ramasa de intors scade
 * (de regula la zero). Daca nu a ajuns, numarul e acelasi, deci reincercarea pleaca sub ACELASI id: banca o
 * recunoaste drept aceeasi cerere si nu intoarce banii de doua ori.
 *
 * ⚠ O tranzactie a noastra RESPINSA ramane la banca sub id-ul ei, deci incercarea urmatoare ia numarul urmator
 * (referinta: dupa un esec e nevoie de un id nou). Rambursarile facute din portalul bancii poarta id-urile ei si nu
 * schimba numaratoarea.
 */
export function idTranzactieiDeRambursare(idExistente: readonly string[]): string {
  let maxim = 0;
  for (const id of idExistente) {
    const m = ID_AL_NOSTRU.exec(String(id ?? ""));
    if (m) maxim = Math.max(maxim, Number(m[1]));
  }
  if (maxim >= 9999) throw new Error("Prea multe rambursari pornite din Edinio pe aceeasi plata.");
  return `${PREFIX_RAMBURSARE_EGENIUS}${maxim + 1}`;
}

export type CorpRambursare = {
  apiOperation: "REFUND";
  transaction: { amount: string; currency: string };
};

/** Corpul cererii `REFUND`. Arunca la o suma care nu e un intreg pozitiv de bani. */
export function corpulRambursariiEgenius(sumaBani: number): CorpRambursare {
  return { apiOperation: "REFUND", transaction: { amount: sumaZecimalaEgenius(sumaBani), currency: MONEDA_EGENIUS } };
}
