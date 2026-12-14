import { pretulDinCatalogMinte } from "@/lib/customization/pretul-din-catalog-minte";
import { combinatiiActiveUnice, parseVariants } from "@/lib/storefront/variants";
import { offerIdVarianta } from "./id-oferta";

/*
  ═══════════════════════════════════════════════════════════════════════════════
  ID-UL OFERTEI UNEI LINII VANDUTE                                      (14.12.2026)
  ═══════════════════════════════════════════════════════════════════════════════

  Cosul din conversia Google Ads cere, pe fiecare articol, ID-ul ofertei din Merchant Center: „It must match
  the item ID used in the Merchant Center”. Iar Google semnaleaza in diagnosticele contului de reclame orice
  ID pe care nu-l gaseste in feed („Mismatched product IDs”, starea „Needs attention”). Deci aici raspunsul
  are doua forme: ID-ul ofertei, sau `null` cand linia NU are oferta in feed si nu se trimite deloc.

  ⚠ ACEEASI HOTARARE CA FEEDUL, pas cu pas (`expandProductOffers` din `mapping.ts`):
    - produsul al carui pret din catalog minte (personalizare cu pret) e RETRAS din feed: fara oferta;
    - produsul fara variante, sau fara nicio combinatie activa: o singura oferta, cu ID-ul produsului;
    - produsul cu variante: cate o oferta pe combinatie activa, prima la titluri duplicate. Combinatia care
      nu se mai gaseste (stinsa sau redenumita de la comanda) n-are oferta.
  Proba `cosul-are-id-urile-feedului.test.ts` le tine legate: orice ID intors de aici trebuie sa fie printre
  ofertele pe care le-ar trimite mapperul pentru acelasi produs.

  ⚠ `idOfertaDupaTitlu` (remarketingul dinamic) ramane cum e: acolo combinatia necunoscuta cade pe ID-ul
  produsului, care e `itemGroupId`. Pentru cos, un ID despre care stim ca nu e oferta ar fi doar o
  semnalare in contul comerciantului, pe care el n-are cum s-o repare.

  Fara dependinte de server, dar NU in `id-oferta.ts`: acela intra si in browser, iar regulile
  personalizarii n-au ce cauta acolo.
*/

/** Cat se citeste din randul produsului: aceleasi doua coloane pe care le citeste si poarta feedului. */
export interface ProdusVandut {
  id: string;
  price: number | string | null;
  page_sections?: unknown;
}

/** ID-ul ofertei din feed pentru o linie vanduta, sau `null` cand linia n-are oferta in feed. */
export function idOferteiVandute(produs: ProdusVandut, titlu: string | null | undefined): string | null {
  if (pretulDinCatalogMinte(produs)) return null;
  const active = combinatiiActiveUnice(parseVariants(produs.page_sections));
  if (active.length === 0) return produs.id;
  const combo = titlu ? active.find((c) => c.title === titlu) : undefined;
  return combo ? offerIdVarianta(produs.id, combo) : null;
}
