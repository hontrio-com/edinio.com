/**
 * Cuvintele cu care i se spune comerciantului CE ARE DE FACUT cu o plata BCR GP webpay. Modul PUR, fara nicio
 * dependenta: il citesc si serverul (vestile), si panoul (caseta platii), ca aceleasi indrumari sa aiba aceleasi
 * cuvinte in ambele locuri. Cu diacritice: sunt pentru panou.
 *
 * ⚠ NUMELE BUTOANELOR SUNT CELE DIN CASETA PLATII SI DIN PAGINA DE CONFIGURARE, litera cu litera: omul le cauta dupa ce
 * citeste vestea. Proba de recensamant (`gpwebpay-legat-peste-tot`) le tine legate.
 */

/** Numele metodei in vestile catre comerciant. */
export const NUME_GPWEBPAY = "BCR GP webpay";

/** Portalul in care comerciantul isi vede platile (specificatia: „GP webpay Portal”). */
export const PORTAL_GPWEBPAY = "portalul GP webpay";

/** Butonul din caseta platii care intreaba banca despre plata. */
export const BUTON_VERIFICA_GPWEBPAY = "Verifică la bancă";
/** Butoanele din caseta platii care trimit banii inapoi. */
export const BUTON_RAMBURSEAZA_GPWEBPAY = "Rambursează plata";
export const BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY = "Rambursează plata în plus";

/** Cum gaseste omul plata in portal: dupa numarul ei la banca (`ORDERNUMBER`). */
export function referintaPlatiiGp(numar: string | number): string {
  return `în ${PORTAL_GPWEBPAY} o găsești după numărul comenzii (Order number) ${numar}`;
}

/**
 * Banii unei plati INCASATE se intorc din pagina comenzii (rambursarea integrala e in serviciul web) ori din portal.
 * Banii intorsi din portal se afla intreband banca, deci si ei ajung pe comanda.
 */
export const CUM_SE_INTORC_BANII_GPWEBPAY = `din pagina comenzii, cu butonul de rambursare al plății, ori din ${PORTAL_GPWEBPAY}`;

/**
 * Pre-autorizarea: banii sunt doar BLOCATI. Edinio cere incasare imediata (`DEPOSITFLAG=1`); daca banca blocheaza
 * totusi banii, incasarea si eliberarea se fac din portal.
 */
export const CUM_SE_INCASEAZA_GPWEBPAY = `din ${PORTAL_GPWEBPAY} (încasarea plății, „Deposit”), cât timp banca clientului mai ține banii blocați`;
export const CUM_SE_ELIBEREAZA_GPWEBPAY = `din ${PORTAL_GPWEBPAY} (anularea autorizării)`;

/**
 * Fara serviciu web, o plata a carei pagina a murit fara intoarcerea clientului se inchide `expirata` cu motivul asta
 * (`inchideFaraIntoarcereGp`, in `server.ts`; cronul il cauta dupa text). Sta aici fiindca il recunoaste si caseta.
 */
export const MOTIV_FARA_INTOARCERE = `Clientul nu s-a întors de pe pagina băncii, iar serviciul web GP webpay nu e pornit pentru contul tău, deci nu putem afla singuri dacă a plătit. Caută plata în ${PORTAL_GPWEBPAY}.`;

/* ─── Numele din pagina de configurare (Integrari > BCR GP webpay) ────────── */

/** Butonul care intreaba GPE daca primeste cheile salvate. */
export const BUTON_VERIFICA_LEGATURA_GPWEBPAY = "Verifică legătura";
/** Campurile pe care le completeaza omul. */
export const ETICHETA_MERCHANT_GPWEBPAY = "Numărul de comerciant";
export const ETICHETA_CHEIE_PRIVATA_GPWEBPAY = "Cheia privată a magazinului";
export const ETICHETA_PAROLA_CHEII_GPWEBPAY = "Parola cheii private";
export const ETICHETA_CHEIE_GPE_GPWEBPAY = "Certificatul GP webpay";
