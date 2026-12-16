import { cerePersonalizarea, normalizeazaDefinitia } from "@/lib/customization/definitie";
import { pretulEstePeMetruPatrat, pretulPoateCreste } from "@/lib/customization/pret";
import { getProductPriceRange, type PriceRange } from "@/lib/utils/product-price";

/**
 * Slimuire payload catalog pentru homepage-ul storefront.
 *
 * Homepage-ul trimite TOT catalogul in browser (cautarea/filtrele sunt
 * client-side, prin design), deci fiecare byte per produs se inmulteste cu
 * numarul de produse. Masurat pe un catalog real de 1181 produse variabile:
 * ~4,6 MB bruti, din care 3 MB doar combinatiile de variante si ~0,6 MB
 * imaginile 2+ — niciuna necesara la randarea listei.
 *
 * Pastram exact ce consuma UI-ul listei:
 *  - variants.options (fatete, cautare, filtre, picker) — combinatiile se
 *    incarca LA CERERE cand se deschide quick-add-ul (VariantQuickAdd cu
 *    `deferCombinations`); intervalul de pret al cardului („De la X–Y") se
 *    precalculeaza aici, cat combinatiile sunt inca prezente;
 *  - bundle (config pachet) — stocul derivat al pachetelor;
 *  - prima imagine — card, linie de cos, fallback quick-add;
 *  - primele 300 de caractere din descriere — doar indexul de cautare o citeste.
 *
 * Pagina de produs si One Product Store isi fac fetch-ul lor complet — neatinse.
 */
const SEARCH_DESCRIPTION_CHARS = 300;

/**
 * Descrierea, pregatita pentru indexul de cautare din browser.
 *
 * Se TAIE MARCAJUL inainte de trunchiere, si asta nu e cosmetica. Masurat in
 * productie: 925 din 1049 de descrieri ale unui magazin contin etichete HTML.
 * Taiate direct la 300 de caractere, o buna parte din bugetul ala se ducea pe
 * `<p>`, `<strong>` si atribute — iar cuvintele reale erau rupte in doua de
 * etichete, deci cautarea nu le mai gasea intregi. Dupa curatare, aceleasi 300
 * de caractere contin text adevarat.
 *
 * Ca dimensiune nu schimba aproape nimic (~1 kB pe un catalog de 1000 de
 * produse): trunchierea taia oricum. Castigul e de CALITATE a cautarii.
 *
 * Descrierea afisata pe pagina de produs NU trece pe aici — acolo se face fetch
 * complet, cu marcaj cu tot.
 */
export function descriereDeCautare(brut: string): string {
  const text = brut.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > SEARCH_DESCRIPTION_CHARS ? text.slice(0, SEARCH_DESCRIPTION_CHARS) : text;
}

interface CatalogRowShape {
  price: unknown;
  description: string | null;
  images: unknown;
  page_sections: unknown;
}

/**
 * Din `page_sections` raman doar axele de varianta si pachetul.
 *
 * Combinatiile sunt partea grea — pana la 91 pe un produs, in medie 3 KB pe rand
 * — si browserul n-are ce sa faca cu ele: pretul vine gata calculat in
 * `price_range`, iar selectorul se randeaza din axe. Se cheama si din payload-ul
 * editorului de pagini, unde blob-ul brut insemna 183 KB.
 */
export function slimPageSections(
  pageSections: unknown,
  /**
   * ⚠ Pretul de catalog, cand apelantul il are.
   *
   * Fara el nu se poate spune daca pretul afisat e o PODEA: raspunsul se da comparand podeaua
   * personalizarii cu pretul de baza. Optional dinadins — editorul de pagini cheama functia doar
   * ca sa taie combinatiile, iar acolo steagul n-ar avea cine sa-l citeasca.
   */
  pretDeBaza?: number,
): Record<string, unknown> | null {
  const ps = (pageSections ?? null) as {
    variants?: { enabled?: boolean; options?: unknown } | null;
    bundle?: unknown;
    customization?: unknown;
  } | null;

  let slim: Record<string, unknown> | null = null;
  if (ps?.variants) {
    slim = { variants: { enabled: ps.variants.enabled ?? false, options: ps.variants.options ?? [] } };
  }
  if (ps?.bundle) {
    slim = { ...(slim ?? {}), bundle: ps.bundle };
  }
  /*
   * ⚠ UN SINGUR STEAG, nu campurile.
   *
   * Cardul din grila nu deseneaza formularul; are nevoie sa stie DOAR daca produsul cere
   * personalizare, ca sa nu-l adauge direct in cos. Cu campurile intregi, un catalog de o mie de
   * produse ar fi purtat in browser si etichetele, si optiunile, si preturile lor — pe o pagina
   * care nu le foloseste.
   *
   * ⚠ Iar fara steagul asta cardul nu putea sti NIMIC: pana acum `slimPageSections` pastra doar
   * `variants` si `bundle`, deci `cerePersonalizare(product.page_sections)` raspundea „nu" pe TOATE
   * suprafetele de catalog. De acolo veneau cele doua drumuri prin care un produs personalizabil
   * ajungea in cos la pretul de baza: cardul din grila si blocul de produse din paginile proprii.
   *
   * ⚠ Celelalte suprafete erau deja aparate, si nu le-am atins: ofertele prin `needsChoice`,
   * pachetele prin filtrul de componente, cosurile abandonate la restaurare, si paginile de produs
   * prin `cerePersonalizare`. Le-am verificat una cate una inainte sa adaug ceva.
   */
  if (cerePersonalizarea({ customization: ps?.customization })) {
    /*
     * ⚠ AL DOILEA STEAG, din acelasi motiv ca primul: cardul nu poate socoti singur.
     *
     * `dePornire` spune ca numarul din `price_range` e cel mai MIC pret posibil, nu pretul.
     * Fara el, cardul unui fototapet ar fi scris „48,30 lei" ca si cum ar fi pretul — corect ca
     * cifra, mincinos ca promisiune.
     *
     * ⚠ Se scrie DOAR cand chiar difera de pretul de catalog: cele 29 de produse din productie
     * n-au niciun pret pe personalizare, deci pentru ele steagul lipseste si cardul arata exact
     * ce arata azi.
     */
    const definitie = normalizeazaDefinitia((ps as { customization?: unknown } | null)?.customization);
    /* ⚠ Vezi `pretulPoateCreste`: alta intrebare decat poarta feedurilor, dinadins. */
    const dePornire =
      definitie !== null
      && pretDeBaza !== undefined
      && pretulPoateCreste(definitie, pretDeBaza);
    /*
     * ⚠ AL TREILEA STEAG: numarul e pretul unui metru patrat, deci cardul scrie „/ m²”. Tot doar
     * cand e adevarat (vezi `pretulEstePeMetruPatrat`), ca restul produselor sa-si pastreze forma.
     *
     * ⚠ `catalog_produs.optiuni` e MATERIALIZAT: dupa livrare, produsele pe suprafata se repun in
     * `catalog_murdar`, altfel cardurile lor raman fara eticheta pana la urmatoarea lor salvare.
     */
    const peM2 = definitie !== null && pretulEstePeMetruPatrat(definitie);
    slim = {
      ...(slim ?? {}),
      customization: {
        cere: true,
        ...(dePornire ? { dePornire: true } : {}),
        ...(peM2 ? { peM2: true } : {}),
      },
    };
  }
  return slim;
}

export function slimCatalogProduct<T extends CatalogRowShape>(p: T): T & { price_range: PriceRange } {
  // Intervalul de pret se calculeaza INAINTE de a arunca combinatiile.
  const price_range = getProductPriceRange(Number(p.price), p.page_sections);
  const slim = slimPageSections(p.page_sections, Number(p.price));

  const images = Array.isArray(p.images) ? (p.images as unknown[]).slice(0, 1) : p.images;

  const description =
    typeof p.description === "string" ? descriereDeCautare(p.description) : p.description;

  return {
    ...p,
    images: images as T["images"],
    description: description as T["description"],
    page_sections: slim as T["page_sections"],
    price_range,
  };
}
