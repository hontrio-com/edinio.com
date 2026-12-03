/**
 * Poza VARIANTEI vandute pe o linie de comanda (03.12.2026).
 *
 * Raportat de un comerciant: la „Produse comandate” linia scria culoarea aleasa de client, iar
 * miniatura arata alta culoare. Miniatura era mereu PRIMA poza a produsului, oricare ar fi fost
 * varianta. Masurat pe productie, pe 90 de zile: din 796 de linii cu varianta, 781 aveau varianta cu
 * poza ei, iar la 490 (217 comenzi, 4 magazine) poza aceea era alta decat prima a produsului.
 *
 * ⚠ LINIA NU POARTA NICI POZA, NICI VARIANTA. `orders.items` tine `name`, `price`, `quantity` si
 * `product_id`; varianta e coapta in nume de server, `${nume} (${titlu})` (`pretulLiniei` din
 * `variant-guard.ts`). Numai liniile venite de la eMAG au si `variant_title`. Deci varianta se
 * regaseste din nume, iar poza ei din catalogul de AZI (`page_sections.variants.combinations`).
 *
 * Aceeasi regula peste tot unde se vede o linie de comanda: pagina comenzii, lista de comenzi, lista
 * de retururi (panou) si contul cumparatorului. Fisier pur, fara React si fara baza: il incarca si
 * piesele din browser.
 */

/** Ce se citeste dintr-o linie de comanda (sau de cerere de retur: au aceeasi forma). */
export interface LiniePentruPoza {
  product_id?: unknown;
  name?: unknown;
  variant_title?: unknown;
}

/** Ce se citeste din produsul de azi. `variante` = `page_sections.variants`, asa cum e in baza. */
export interface ProdusPentruPoza {
  name?: unknown;
  images?: unknown;
  variante?: unknown;
}

interface Combinatie {
  titlu: string;
  poza: string | null;
  pornita: boolean;
}

/**
 * Combinatiile produsului, cu titlu. ⚠ SI cele oprite, si cand variantele sunt oprite cu totul:
 * comanda s-a dat cand erau pornite, iar o marime scoasa din vanzare ieri are tot culoarea ei.
 */
function combinatiile(variante: unknown): Combinatie[] {
  const lista = variante && typeof variante === "object" ? (variante as { combinations?: unknown }).combinations : null;
  if (!Array.isArray(lista)) return [];
  const out: Combinatie[] = [];
  for (const c of lista) {
    if (!c || typeof c !== "object") continue;
    const { title, image, enabled } = c as { title?: unknown; image?: unknown; enabled?: unknown };
    if (typeof title !== "string" || title === "") continue;
    out.push({ titlu: title, poza: typeof image === "string" && image.trim() !== "" ? image.trim() : null, pornita: enabled === true });
  }
  return out;
}

/** Pozele din galeria produsului: numai sirurile nevide. */
function galeria(images: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(images)) return out;
  for (const p of images) if (typeof p === "string" && p.trim() !== "") out.add(p.trim());
  return out;
}

/**
 * Linia ar putea purta o varianta? Raspunsul ieftin, dat INAINTE de a citi variantele din baza: fara
 * `variant_title` si fara o paranteza la capatul numelui, n-are cum, deci produsul ei nu se mai cere.
 */
export function liniaPoatePurtaVarianta(linie: LiniePentruPoza): boolean {
  if (typeof linie.variant_title === "string" && linie.variant_title !== "") return true;
  return typeof linie.name === "string" && linie.name.endsWith(")");
}

/**
 * Titlul variantei vandute pe linie, dintre combinatiile produsului, sau `null`.
 *
 * 1. `variant_title`, cand linia il poarta si produsul chiar are combinatia (comenzile eMAG).
 * 2. Altfel paranteza de la capatul numelui. Numele produsului s-a putut schimba de la comanda
 *    incoace (125 din 796 de linii pe productie), deci se cauta capatul ` (titlu)`, nu numele intreg.
 *    Dintre titlurile care se potrivesc castiga cel mai LUNG.
 *
 * ⚠ O linie care poarta exact numele de azi al produsului n-are nicio varianta in nume, oricum s-ar
 * termina el: „Cercei (M3)” e produsul, nu marimea M3 a lui.
 */
export function titlulVariantei(linie: LiniePentruPoza, produs: ProdusPentruPoza): string | null {
  const combinatii = combinatiile(produs.variante);
  if (combinatii.length === 0) return null;
  const titluri = new Set(combinatii.map((c) => c.titlu));
  if (typeof linie.variant_title === "string" && titluri.has(linie.variant_title)) return linie.variant_title;
  const nume = typeof linie.name === "string" ? linie.name : "";
  if (!nume.endsWith(")")) return null;
  if (typeof produs.name === "string" && nume === produs.name) return null;
  let ales: string | null = null;
  for (const t of titluri) {
    if (nume.endsWith(` (${t})`) && (ales === null || t.length > ales.length)) ales = t;
  }
  return ales;
}

/**
 * Poza combinatiei cu titlul dat, sau `null` cand n-are una.
 *
 * ⚠ Numai o poza care e INCA in galeria produsului, ca pe pagina lui din magazin
 * (`ProductPageClassic`): pozele variantelor se aleg din galerie, deci una din afara ei e ramasa
 * dintr-o poza scoasa de comerciant (94 de combinatii pe productie), poate chiar stearsa de tot.
 *
 * Doua combinatii cu acelasi titlu nu sunt teoretice (`combinatiiActiveUnice`): castiga prima PORNITA
 * care are poza, ca la alegerea din magazin; una oprita vine abia dupa.
 */
export function pozaVariantei(produs: ProdusPentruPoza, titlu: string): string | null {
  const inGalerie = galeria(produs.images);
  let dePeOprita: string | null = null;
  for (const c of combinatiile(produs.variante)) {
    if (c.titlu !== titlu || !c.poza || !inGalerie.has(c.poza)) continue;
    if (c.pornita) return c.poza;
    dePeOprita ??= c.poza;
  }
  return dePeOprita;
}

/**
 * Poza variantei vandute pe linie, sau `null`: linia n-are varianta, sau varianta n-are poza ei.
 * `null` inseamna „ramane prima poza a produsului”, adica exact ce arata si pagina produsului cand
 * varianta aleasa n-are poza.
 */
export function pozaVarianteiDePeLinie(linie: LiniePentruPoza, produs: ProdusPentruPoza): string | null {
  const titlu = titlulVariantei(linie, produs);
  return titlu === null ? null : pozaVariantei(produs, titlu);
}

/**
 * Cheia sub care sta poza variantei in harta de poze, langa cheile de produs (`id` -> prima poza).
 * Doua linii ale aceluiasi produs cu variante diferite au chei diferite; un id de produs nu contine
 * niciodata un rand nou, deci cheile nu se pot calca intre ele.
 */
export function cheiaPozeiDeVarianta(idProdus: string, linie: LiniePentruPoza): string {
  const titlu = typeof linie.variant_title === "string" ? linie.variant_title : "";
  const nume = typeof linie.name === "string" ? linie.name : "";
  return `${idProdus.toLowerCase()}\n${titlu}\n${nume}`;
}

/** Id-ul produsului dintr-o cheie facuta de `cheiaPozeiDeVarianta`. */
export function produsulCheii(cheie: string): string {
  return cheie.slice(0, cheie.indexOf("\n"));
}
