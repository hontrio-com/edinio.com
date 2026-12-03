import { cautaPeServer, type PaginaGasita } from "@/lib/storefront/catalog/cauta-server";
import { proiectieDb } from "@/lib/storefront/catalog/din-proiectie";
import {
  despartaJeton, fateteInContext, grupuriDinJetoane, numaraJetoaneInContext, numaratoriDinRaspuns,
  type Fateta, type SelectieFatete,
} from "@/lib/storefront/catalog/facets";

/**
 * Bara de filtre a unei pagini de catalog de pe palierul server: fatetele PAGINII, nu ale magazinului.
 *
 * ═══ DE CE (04.12.2026) ═══
 *
 * Pe palierul server pagina primeste o felie de produse, deci bara de filtre nu se poate numara din
 * ele. Se desena din rezumat: fatetele si numaratorile magazinului INTREG, aceleasi pe orice
 * categorie, pe orice brand, la orice cautare si dupa orice bifa. Raportat de proprietarul unui
 * magazin mare: categorie cu 17 produse, filtrul „Varianta” oferea „1.5 m (2)”, iar bifat dadea
 * „Niciun produs gasit”. Cele doua produse stateau in alta categorie.
 *
 * ═══ CINE NUMARA ═══
 *
 *   - Fara cautare: baza, cu `catalog_fatete`, pe ACELASI obiect de filtre pe care il primeste
 *     `catalog_pagina`. Pleaca odata cu ea, deci pagina nu asteapta in plus.
 *   - Cu `?q=`: aici, peste produsele gasite de motor (`PaginaGasita.jetoaneGasite`), fiindca numai
 *     motorul stie ce a gasit. Cand sunt si filtre bifate, cautarea se mai intreaba o data FARA ele:
 *     numaratoarea unei fatete nu tine seama de bifele ei, deci are nevoie si de produsele pe care
 *     bifele le-au scos din grila.
 *   - Pagina intregului magazin, fara niciun filtru: nimeni. Rezumatul descrie exact multimea aceea.
 *
 * Regula insasi (ce inseamna „context”, de ce o fateta nu-si numara propriile bife, ce se arata) sta
 * in `facets.ts`, langa `fateteInContext`.
 *
 * ═══ CAND NUMARATOAREA NU IESE ═══
 *
 * O functie cazuta nu are voie sa goleasca bara: raman fatetele magazinului, ca pana la 04.12.2026,
 * si eroarea se scrie in jurnal. E mai putin exact, dar filtrele raman de folosit; bara de filtre e
 * o unealta a paginii, nu singurul drum catre produse.
 */

/**
 * Obiectul de filtre trimis lui `catalog_pagina`, `catalog_cauta` si `catalog_fatete`.
 *
 * `type`, nu `interface`: pleaca intr-un argument JSON, iar o interfata nu are semnatura de index.
 */
export type FiltreCatalog = {
  /** Numele categoriei cerute si ale subcategoriilor ei; `null` = orice categorie. */
  categorii: string[] | null;
  pretMin: string;
  pretMax: string;
  reduceri: boolean;
  stoc: boolean;
  faraImagini: boolean;
  faraStocAscuns: boolean;
  /** Grupurile bifate: SAU inauntrul unui grup, SI intre ele. Si brandul paginii de brand. */
  fatete: string[][];
};

/**
 * Nimic nu ingusteaza catalogul: pagina arata tot magazinul, deci rezumatul e chiar raspunsul.
 *
 * ⚠ Comutatoarele de vizibilitate (`faraImagini`, `faraStocAscuns`) NU ingusteaza nimic aici:
 * rezumatul e deja cel al combinatiei lor. O lista de categorii goala e „orice categorie”, cum o
 * citeste si baza.
 */
export function eTotMagazinul(f: FiltreCatalog): boolean {
  return (!f.categorii || f.categorii.length === 0)
    && !f.pretMin && !f.pretMax && !f.reduceri && !f.stoc
    && f.fatete.every((g) => g.length === 0);
}

interface CererePagina {
  businessId: string;
  /** Pentru jurnal; nu intra in interogare. */
  slug: string;
  /** Fatetele magazinului, din rezumat (pe pagina unui brand, deja fara „Brand”). */
  fatete: Fateta[];
  /** Vocabularul magazinului: `rezumat.fatete.jetoane`. */
  vocabular: string[];
  /** Ce a bifat vizitatorul, validat deja din adresa. */
  selectie: SelectieFatete;
  filtre: FiltreCatalog;
}

/**
 * Fatetele unei pagini FARA cautare.
 *
 * Nu arunca niciodata: se cheama in paralel cu `catalog_pagina`, iar o promisiune respinsa inainte
 * sa fie asteptata ar fi o eroare fara stapan.
 */
export async function fatetelePaginii(c: CererePagina): Promise<Fateta[]> {
  if (c.fatete.length === 0 || eTotMagazinul(c.filtre)) return c.fatete;
  try {
    const { data, error } = await proiectieDb().rpc("catalog_fatete", {
      p_business: c.businessId,
      p_filtre: c.filtre,
    });
    const cate = error ? null : numaratoriDinRaspuns(data);
    if (!cate) {
      console.error(`[catalog] catalog_fatete a esuat pentru ${c.slug}:`, error?.message ?? "raspuns neasteptat");
      return c.fatete;
    }
    return fateteInContext(c.fatete, c.vocabular, cate, c.selectie);
  } catch (e) {
    console.error(`[catalog] catalog_fatete a esuat pentru ${c.slug}:`, e instanceof Error ? e.message : e);
    return c.fatete;
  }
}

/**
 * Fatetele unei pagini de CAUTARE, din produsele gasite.
 *
 * `gasite` = jetoanele produselor din grila (cautarea cu toate filtrele). `gasiteFaraBife` = ale
 * produselor gasite de aceeasi cautare fara grupurile de fatete; lipseste cand nu e nimic bifat
 * (atunci cele doua liste sunt aceeasi) sau cand a doua intrebare n-a putut raspunde.
 *
 * ⚠ Fara a doua lista si cu bife, numaratoarea se face pe ce e in grila. E mai saraca (intr-o fateta
 * bifata raman doar valorile pe care le au si produsele deja alese), dar nu promite nimic fals:
 * fiecare valoare aratata are produse.
 */
export function fateteleCautarii(c: {
  fatete: Fateta[];
  vocabular: string[];
  selectie: SelectieFatete;
  grupuri: string[][];
  gasite: (string[] | null)[];
  gasiteFaraBife: (string[] | null)[] | null;
}): Fateta[] {
  if (c.fatete.length === 0) return c.fatete;
  const cheia = (j: string) => despartaJeton(j).cheie;
  const numar = c.gasiteFaraBife
    ? numaraJetoaneInContext(c.gasiteFaraBife, grupuriDinJetoane(c.grupuri), cheia)
    : numaraJetoaneInContext(c.gasite, [], cheia);
  return fateteInContext(c.fatete, c.vocabular, (j) => numar.get(j) ?? 0, c.selectie);
}

/**
 * A doua intrebare a unei cautari cu filtre bifate: aceeasi cautare, fara grupurile de fatete.
 *
 * `null` cand nu e nimic bifat (nu e nevoie de ea) ori cand cautarea mai larga nu poate raspunde
 * (prea multi candidati, de pilda): `fateteleCautarii` stie ce face atunci.
 */
export async function cautareaFaraBife(c: {
  businessId: string;
  slug: string;
  q: string;
  filtre: FiltreCatalog;
}): Promise<PaginaGasita | null> {
  if (c.filtre.fatete.every((g) => g.length === 0)) return null;
  try {
    return await cautaPeServer({
      businessId: c.businessId,
      q: c.q,
      filtre: { ...c.filtre, fatete: [] },
      // Doar se numara: ordinea n-are importanta si nu se cere nicio felie.
      sortare: "relevance",
      limit: 0,
      offset: 0,
      slug: c.slug,
      rost: "filtre",
    });
  } catch (e) {
    console.error(`[cautare] numaratoarea filtrelor a esuat pentru ${c.slug}:`, e instanceof Error ? e.message : e);
    return null;
  }
}
