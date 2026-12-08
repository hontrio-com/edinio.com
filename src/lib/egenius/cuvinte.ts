/**
 * Cuvintele cu care i se spune comerciantului CE ARE DE FACUT cu o plata UniCredit eGenius. Modul PUR, fara nicio
 * dependenta: il citesc si serverul (notificarile), si panoul (caseta platii), ca aceleasi indrumari sa aiba aceleasi
 * cuvinte in ambele locuri. Cu diacritice: sunt pentru panou.
 *
 * ⚠ NUMELE BUTOANELOR SUNT CELE DIN CASETA PLATII (`EgeniusComandaPanel`), litera cu litera: omul le cauta dupa ce
 * citeste vestea. Proba de recensamant le tine legate.
 */

/** Portalul bancii in care comerciantul isi vede platile (ghidul: „Merchant Administration”). */
export const PORTAL_EGENIUS = "Merchant Administration";

/** Butonul din caseta platii care intreaba banca despre plata. */
export const BUTON_VERIFICA_EGENIUS = "Verifică la bancă";
/** Butoanele din caseta platii care trimit banii inapoi. */
export const BUTON_RAMBURSEAZA_EGENIUS = "Rambursează plata";
export const BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS = "Rambursează plata în plus";

/** Cum gaseste omul plata in portal: `order.id` trimis bancii e id-ul platii noastre. */
export function referintaPlatiiEgenius(idPlata: string): string {
  return `în ${PORTAL_EGENIUS} o găsești după Order ID ${idPlata}`;
}

/**
 * Banii unei plati INCASATE se intorc din pagina comenzii (rambursarea e in API) ori din portalul bancii. Banii intorsi
 * din portal se afla intreband banca, deci si ei ajung pe comanda.
 *
 * ⚠ FARA NUMELE UNUI SINGUR BUTON: plata care a platit comanda se rambureaza din caseta „Plată” („Rambursează banii
 * prin UniCredit eGenius”, ca la ceilalti procesatori), iar celelalte din caseta platilor eGenius
 * („Rambursează plata”, „Rambursează plata în plus”). Vestea nu stie mereu care dintre ele e plata ei.
 */
export const CUM_SE_INTORC_BANII_EGENIUS = `din pagina comenzii, cu butonul de rambursare al plății, ori din ${PORTAL_EGENIUS}`;

/**
 * Pre-autorizarea: banii sunt doar BLOCATI. Incasarea si eliberarea NU sunt in Edinio: se fac din portalul bancii.
 *
 * ⚠ FARA UN TERMEN IN ZILE SCRIS CA REGULA: ghidul spune numai ca o autorizare tine banii blocati „in general 5-8
 * zile de procesare”, dupa banca emitenta. Textul o spune ca atare, nu ca termen garantat.
 */
export const CUM_SE_INCASEAZA_EGENIUS = `din ${PORTAL_EGENIUS} (operația Capture), cât timp banca clientului mai ține banii blocați (în general 5-8 zile)`;
export const CUM_SE_ELIBEREAZA_EGENIUS = `din ${PORTAL_EGENIUS} (operația Void)`;

/* ─── Numele din pagina de configurare (Integrari > UniCredit eGenius) ─────── */

/** Butonul care intreaba banca daca primeste datele de acces. */
export const BUTON_VERIFICA_LEGATURA_EGENIUS = "Verifică legătura";
/** Campul din care se alege incasarea directa ori pre-autorizarea. */
export const ETICHETA_FELUL_PLATII_EGENIUS = "Felul plății";
/** Bifa cu care comerciantul spune ca a pornit notificarile in portalul bancii. */
export const ETICHETA_NOTIFICARI_EGENIUS = "Primesc notificări de la bancă";
