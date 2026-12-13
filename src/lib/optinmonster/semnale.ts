/**
 * Numele prin care isi vorbesc bucatile OptinMonster din pagina, fara sa se importe una pe alta.
 *
 * ⚠ DE CE UN FISIER SEPARAT. Blocul „Campanie OptinMonster” ajunge in pachetul de JavaScript al oricarei
 * pagini cu blocuri, la orice magazin. Daca ar importa `runtime.ts` (care porneste si opreste scriptul),
 * tot codul acela ar fi descarcat si de magazinele fara OptinMonster. Asa, blocul trimite doar un semnal,
 * iar cine il asculta exista numai acolo unde OptinMonster chiar e pornit.
 */

/**
 * Marcajul invelisului pus de bloc in jurul locului campaniei, cu identificatorul ei. La oprire locul
 * dinauntru se scoate, iar invelisul ramane: dupa el se pune locul la loc cand OptinMonster reporneste.
 */
export const ATRIBUT_INLINE = "data-edinio-om-inline";

/** Eveniment pe `window`: locul unei campanii inline a aparut in pagina. `detail` = identificatorul campaniei. */
export const SEMNAL_LOC = "edinio-optinmonster-loc";
