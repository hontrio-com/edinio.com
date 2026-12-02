import { TRENDYOL_STOREFRONTS, type TrendyolShipmentPackage, type TrendyolStoreFront } from "./types";

/**
 * Din ce vitrina (tara) vine o comanda, cand NU e cea de origine a magazinului.
 *
 * ═══ DE CE EXISTA (01.12.2026) ═══
 *
 * Comenzile din alte tari (Cross Country) se citesc cu vitrina de DESTINATIE, iar citirea stia asta de mult
 * (`pollPackagesToateVitrinele`, pe `cross_country_storefronts`). Dar nimic nu scria lista aceea: era goala la toti,
 * deci comenzile din Bulgaria si Grecia ajungeau doar prin notificari, iar cele mai vechi abia la livrare.
 *
 * De aici lista se umple singura, din dovada: primul pachet vazut dintr-o alta tara porneste citirea acelei vitrine.
 *
 * ═══ ⚠ ADRESA DE LIVRARE NU E DE AJUNS ═══
 *
 * O parte din comenzile din strainatate vin cu adresa depozitului lor din Romania (marfa pleaca intai acolo), deci
 * `shipmentAddress.countryCode` spune „RO” la o comanda greceasca. Tara clientului e in `orderCountryCode`
 * („musterinin bulundugu, siparis verdigi ulke”). Adresa ramane a doua sursa, numai cand campul acela lipseste.
 */

const COD_CUNOSCUT = new Set<string>(TRENDYOL_STOREFRONTS.map((s) => s.code));

function cod(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim().toUpperCase() : null;
}

/** Vitrina de destinatie a pachetului, sau `null`: e a magazinului, ori nu se poate sti. */
export function vitrinaDeDestinatie(
  pkg: TrendyolShipmentPackage, origine: TrendyolStoreFront,
): TrendyolStoreFront | null {
  const taraClientului = cod((pkg as { orderCountryCode?: unknown }).orderCountryCode);
  /* ⚠ Cand tara clientului E spusa, ea hotaraste, chiar daca e cea de origine: adresa nu o mai contrazice. */
  const tara = taraClientului ?? cod((pkg.shipmentAddress as Record<string, unknown> | undefined)?.countryCode);
  if (!tara || tara === origine) return null;
  return COD_CUNOSCUT.has(tara) ? (tara as TrendyolStoreFront) : null;
}
