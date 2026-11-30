/*
 * NOTIFICARILE UNUI MAGAZIN (etapa E4 din docs/magazine-si-roluri/PLAN.md).
 *
 * Pana la E4 o notificare era a CONTULUI (`notifications.user_id`). Cu doua magazine pe un cont, expedierea
 * returnata a unuia aparea si in clopotelul celuilalt. Acum notificarea isi poarta magazinul (`business_id`).
 *
 * O notificare FARA magazin e a contului: mesajele platformei catre toata lumea si tot ce s-a scris inainte de E4 la
 * un om cu mai multe magazine. Se vede in oricare dintre magazinele lui, ca pana acum.
 */

/** Cat ii trebuie filtrului dintr-un lant PostgREST. */
interface LantFiltrabil<Q> {
  or(filtru: string): Q;
  is(coloana: string, valoare: null): Q;
}

const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lasa in lant notificarile magazinului dat, plus cele ale contului (fara magazin). Fara magazin: doar ale contului.
 *
 * ⚠ Identificatorul intra in textul unui filtru `or(...)`, deci se primeste numai in forma lui (UUID). Orice altceva
 * e tratat ca „fara magazin”: mai bine mai putine notificari decat un filtru rescris de o valoare venita din afara.
 */
export function notificarileMagazinului<Q extends LantFiltrabil<Q>>(lant: Q, magazin: string | null | undefined): Q {
  return magazin && ARATA_A_ID.test(magazin)
    ? lant.or(`business_id.eq.${magazin},business_id.is.null`)
    : lant.is("business_id", null);
}
