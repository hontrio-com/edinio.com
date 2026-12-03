/**
 * Fatetele catalogului: dupa ce se poate filtra, si cu ce valori.
 *
 * Magazinul are patru surse de atribute, toate deja completate de comercianti,
 * niciuna folosita pana acum la filtrare in afara primei:
 *
 *   - optiunile de varianta (`page_sections.variants.options`) — marime, culoare;
 *   - etichetele (coloana `tags`), scrise de importul CSV;
 *   - brandul (`page_sections.google.brand`), comun cu atributele de marketplace;
 *   - specificatiile (`page_sections.specifications`), perechi eticheta-valoare.
 *
 * MAREA PROBLEMA a ultimelor doua e ca sunt liste libere, fara vocabular: in
 * productie, cele mai frecvente etichete de specificatie sunt „Coduri
 * producator" (1221 valori distincte pe 1221 de produse), „Cod furnizor" (983 pe
 * 983) si „Cod de bare" (981 pe 981). Sunt identificatori, nu atribute. Aratate
 * ca filtre, ar fi umplut bara cu mii de valori care intorc fiecare un singur
 * produs.
 *
 * Regula care le desparte e cea mai simpla cu putinta, si nu are nevoie de
 * praguri ghicite: O VALOARE CARE INTOARCE UN SINGUR PRODUS NU E UN FILTRU. Se
 * numara produsele per valoare, valorile ramase singure cad, iar o fateta care
 * ramane cu mai putin de doua valori cade si ea. Identificatorii dispar singuri,
 * fiindca fiecare valoare a lor apartine exact unui produs, iar atributele reale
 * trec: „Baxare" (55 valori pe 939 de produse), „Certificari" (7 pe 405),
 * „Material" (86 pe 301).
 *
 * Un raport valori/produse ar fi parut mai destept si ar fi fost gresit:
 * etichetele sunt multiple per produs, deci raportul le poate depasi 1 fara ca
 * ele sa fie identificatori — la un magazin real, 81 de etichete pe 44 de
 * produse ar fi fost aruncate degeaba.
 */

/** Grupul din care face parte o fateta. Editorul le porneste si le ordoneaza. */
export type GrupFateta = "atribut" | "brand" | "eticheta" | "specificatie";

export interface ValoareFateta {
  valoare: string;
  /** Cate produse din catalog o au. Zero nu apare niciodata. */
  cate: number;
}

export interface Fateta {
  /**
   * Cheia din adresa. Prefixata pe grup, ca doua surse cu acelasi nume sa nu se
   * amestece: un magazin poate avea si optiunea de varianta „Material", si
   * specificatia „Material", cu valori diferite.
   */
  cheie: string;
  eticheta: string;
  grup: GrupFateta;
  valori: ValoareFateta[];
}

/** Ce se trimite in browser: dictionarul de jetoane si fatetele cu numaratori. */
export interface IndexFatete {
  /**
   * VOCABULARUL: jetoanele (`cheie` + separator + `valoare`) tuturor valorilor care sunt filtre,
   * nu doar ale celor patruzeci aratate pe tot magazinul. Produsele poarta indici in el.
   *
   * Pentru fiecare fateta, intai valorile din `fatete` (in ordinea lor), apoi restul valorilor ei
   * cu cel putin doua produse. Din el isi ia fiecare pagina valorile (`fateteInContext`), si tot
   * el spune ce valori din adresa sunt filtre adevarate (`citesteFiltreDinAdresa`).
   */
  jetoane: string[];
  /** Fatetele magazinului intreg, fiecare cu cele mai frecvente valori ale ei. */
  fatete: Fateta[];
  /** Indicii jetoanelor fiecarui produs, dupa id. Nu se serializeaza ca atare. */
  perProdus: Map<string, number[]>;
}

/** O valoare aparuta la un singur produs nu filtreaza nimic — nu e un filtru. */
const MIN_PRODUSE_PER_VALOARE = 2;
/** Cu o singura valoare ramasa, fateta n-are ce alege. */
const MIN_VALORI_PER_FATETA = 2;
/**
 * Cate valori se ARATA per fateta.
 *
 * La un magazin real, etichetele au 459 de valori distincte. Toate pe ecran ar
 * insemna o lista prin care nimeni nu deruleaza; se arata cele mai frecvente, care
 * sunt si cele cautate.
 *
 * ⚠ Cele mai frecvente DE PE PAGINA, nu din magazin (04.12.2026). Pana atunci plafonul
 * taia si vocabularul: o valoare din afara primelor patruzeci ale magazinului nu se mai
 * putea bifa nicaieri. Masurat pe magazinul cel mai mare: 265 de culori cu cel putin doua
 * produse, 40 oferite; pe categoriile lui, in medie 41% din culorile categoriei, iar doua
 * categorii nu aveau niciuna dintre culorile lor. Acum pragul taie doar ce se arata, iar
 * vocabularul are plafonul lui, mai jos.
 */
const MAX_VALORI_PER_FATETA = 40;
/**
 * Cate valori ale unei fatete intra in vocabular (si deci pot fi bifate pe vreo pagina).
 *
 * Plafonul exista pentru marimea vocabularului, care calatoreste: sta in rezumatul magazinului,
 * citit la fiecare pagina de catalog, si pleaca in browser la magazinele care isi filtreaza
 * catalogul acolo. Masurat pe platforma la 04.12.2026: cea mai lunga fateta are 289 de valori
 * cu cel putin doua produse, iar numai trei magazine din 92 trec de patruzeci.
 */
const MAX_VOCABULAR_PER_FATETA = 400;
/**
 * Peste atat, valoarea nu mai e un atribut, ci o propozitie.
 *
 * Specificatia „Norme" are in productie valori de pana la 149 de caractere:
 * insiruiri de standarde, nu o valoare de bifat. Taiate aici, produsele lor
 * raman in catalog, doar ca fara acea fateta.
 */
const MAX_LUNGIME_VALOARE = 60;
/** Etichetele mai lungi de atat nu sunt nume de atribut. */
const MAX_LUNGIME_ETICHETA = 40;

export const CHEIE_BRAND = "brand";
export const CHEIE_ETICHETA = "tag";
export const PREFIX_ATRIBUT = "a.";
export const PREFIX_SPECIFICATIE = "s.";

/**
 * Separatorul dintre cheie si valoare in jeton.
 *
 * Un caracter de control, nu doua puncte sau bara: etichetele si valorile
 * sunt text scris de comerciant, iar orice semn tiparit ar putea aparea chiar
 * in ele si ar rupe despartirea. Scris ca escape, nu ca octet, ca sa se vada
 * in cod.
 */
const SEP = "\u0001";

export function jeton(cheie: string, valoare: string): string {
  return `${cheie}${SEP}${valoare}`;
}

export function despartaJeton(j: string): { cheie: string; valoare: string } {
  const i = j.indexOf(SEP);
  return i < 0 ? { cheie: j, valoare: "" } : { cheie: j.slice(0, i), valoare: j.slice(i + 1) };
}

/** Spatiile multiple si cele de la capete nu sunt diferente reale intre valori. */
function normalizeaza(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const curat = v.replace(/\s+/g, " ").trim();
  if (!curat || curat.length > MAX_LUNGIME_VALOARE) return null;
  return curat;
}

function normalizeazaEticheta(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const curat = v.replace(/\s+/g, " ").trim();
  if (!curat || curat.length > MAX_LUNGIME_ETICHETA) return null;
  return curat;
}

/** Randul de produs de care are nevoie extragerea: coloanele NEslimuite. */
export interface RandPentruFatete {
  id: string;
  tags?: unknown;
  page_sections?: unknown;
}

export interface PerecheBruta {
  cheie: string;
  eticheta: string;
  grup: GrupFateta;
  valoare: string;
}

/** Toate perechile (fateta, valoare) ale unui produs, inainte de filtrare. */
export function perechileProdusului(rand: RandPentruFatete): PerecheBruta[] {
  const out: PerecheBruta[] = [];
  const ps = (rand.page_sections ?? null) as {
    variants?: { enabled?: boolean; options?: unknown } | null;
    google?: { brand?: unknown } | null;
    specifications?: unknown;
  } | null;

  // Optiunile de varianta. Aceeasi sursa ca filtrele de azi, ca sa nu apara doua
  // liste diferite pentru acelasi lucru.
  if (ps?.variants?.enabled && Array.isArray(ps.variants.options)) {
    for (const o of ps.variants.options as { name?: unknown; values?: unknown }[]) {
      const eticheta = normalizeazaEticheta(o?.name);
      if (!eticheta || !Array.isArray(o?.values)) continue;
      for (const v of o.values) {
        const valoare = normalizeaza(v);
        if (valoare) out.push({ cheie: `${PREFIX_ATRIBUT}${eticheta}`, eticheta, grup: "atribut", valoare });
      }
    }
  }

  const brand = normalizeaza(ps?.google?.brand);
  if (brand) out.push({ cheie: CHEIE_BRAND, eticheta: "Brand", grup: "brand", valoare: brand });

  if (Array.isArray(rand.tags)) {
    for (const t of rand.tags) {
      const valoare = normalizeaza(t);
      if (valoare) out.push({ cheie: CHEIE_ETICHETA, eticheta: "Etichete", grup: "eticheta", valoare });
    }
  }

  if (Array.isArray(ps?.specifications)) {
    for (const s of ps.specifications as { label?: unknown; value?: unknown }[]) {
      const eticheta = normalizeazaEticheta(s?.label);
      const valoare = normalizeaza(s?.value);
      if (eticheta && valoare) {
        out.push({ cheie: `${PREFIX_SPECIFICATIE}${eticheta}`, eticheta, grup: "specificatie", valoare });
      }
    }
  }

  return out;
}

const ORDINE_GRUP: Record<GrupFateta, number> = { atribut: 0, brand: 1, eticheta: 2, specificatie: 3 };

/**
 * Doua fatete cu acelasi nume si exact aceleasi valori sunt aceeasi fateta.
 *
 * Nu e o curatenie teoretica: un magazin real are si atributul de marketplace
 * `google.brand`, si o specificatie scrisa „Brand", cu aceleasi treisprezece
 * valori pe aceleasi 813 produse — importul CSV le-a scris in ambele locuri.
 * Aratate amandoua, comerciantul ar fi avut doua filtre identice unul sub altul
 * si niciun mod de a sterge unul.
 *
 * Se compara SI numele SI multimea de valori. Doar numele n-ar fi de ajuns:
 * optiunea de varianta „Material" (bumbac, poliester) si specificatia
 * „Material" (piele, cauciuc) sunt lucruri diferite si trebuie sa ramana
 * amandoua. Castiga prima din ordinea deja stabilita, adica sursa cea mai
 * dedicata: atribut, brand, eticheta, specificatie.
 */
function scoateDublurile(fatete: Fateta[]): Fateta[] {
  const vazute: { nume: string; valori: string }[] = [];
  const out: Fateta[] = [];
  for (const f of fatete) {
    const nume = f.eticheta.toLocaleLowerCase("ro");
    const valori = f.valori.map((v) => v.valoare).sort().join(SEP);
    if (vazute.some((v) => v.nume === nume && v.valori === valori)) continue;
    vazute.push({ nume, valori });
    out.push(f);
  }
  return out;
}

/**
 * Construieste fatetele catalogului si jetoanele fiecarui produs.
 *
 * Se ruleaza pe SERVER, peste randurile brute: brandul si specificatiile nu
 * supravietuiesc slimuirii payload-ului, deci in browser n-ar mai avea de unde
 * fi calculate.
 */
export function construiesteFatete(randuri: RandPentruFatete[]): IndexFatete {
  return agregaFatete(randuri.map((r) => ({ id: r.id, perechi: perechileProdusului(r) })));
}

/**
 * Reface o pereche din jetonul stocat in proiectie.
 *
 * `eticheta` si `grup` NU se stocheaza: sunt determinate de cheie, si le duplica
 * degeaba pe fiecare rand. `a.Marime` e atributul „Marime", `s.Certificari` e
 * specificatia „Certificari", `brand` si `tag` sunt fixe. Aceleasi prefixe pe care
 * le scrie `perechileProdusului`, deci drumul e reversibil prin constructie.
 */
function perecheaDinJeton(j: string): PerecheBruta | null {
  const { cheie, valoare } = despartaJeton(j);
  if (!cheie || !valoare) return null;
  if (cheie === CHEIE_BRAND) return { cheie, eticheta: "Brand", grup: "brand", valoare };
  if (cheie === CHEIE_ETICHETA) return { cheie, eticheta: "Etichete", grup: "eticheta", valoare };
  if (cheie.startsWith(PREFIX_ATRIBUT)) {
    return { cheie, eticheta: cheie.slice(PREFIX_ATRIBUT.length), grup: "atribut", valoare };
  }
  if (cheie.startsWith(PREFIX_SPECIFICATIE)) {
    return { cheie, eticheta: cheie.slice(PREFIX_SPECIFICATIE.length), grup: "specificatie", valoare };
  }
  return null;
}

/**
 * Aceleasi fatete, dar din jetoanele deja calculate de proiector.
 *
 * Politica ramane NESCHIMBATA — praguri, deduplicare, ordonare — fiindca trece
 * prin exact aceeasi agregare. Ce se schimba e doar de unde vin perechile: din
 * `catalog_produs.fatete` in loc de `page_sections` brut. Asta e singurul motiv
 * pentru care pagina de catalog nu mai are nevoie de randul intreg.
 */
export function construiesteFateteDinJetoane(
  randuri: { id: string; fatete: string[] | null }[],
): IndexFatete {
  return agregaFatete(randuri.map((r) => ({
    id: r.id,
    perechi: (r.fatete ?? []).map(perecheaDinJeton).filter((p): p is PerecheBruta => p !== null),
  })));
}

/** Ordinea valorilor unei fatete: cele cu mai multe produse sus, la egalitate dupa nume. */
function dupaCateApoiNume(a: ValoareFateta, b: ValoareFateta): number {
  return b.cate - a.cate || a.valoare.localeCompare(b.valoare, "ro", { numeric: true });
}

function agregaFatete(randuri: { id: string; perechi: PerecheBruta[] }[]): IndexFatete {
  // Un produs poate repeta aceeasi pereche (doua specificatii cu acelasi nume);
  // se numara o singura data, altfel „cate" ar minti.
  const perProdusBrut = new Map<string, Set<string>>();
  const meta = new Map<string, { eticheta: string; grup: GrupFateta }>();
  const numaratori = new Map<string, number>();

  for (const rand of randuri) {
    const alePerechii = new Set<string>();
    for (const p of rand.perechi) {
      const j = jeton(p.cheie, p.valoare);
      if (alePerechii.has(j)) continue;
      alePerechii.add(j);
      if (!meta.has(p.cheie)) meta.set(p.cheie, { eticheta: p.eticheta, grup: p.grup });
      numaratori.set(j, (numaratori.get(j) ?? 0) + 1);
    }
    if (alePerechii.size > 0) perProdusBrut.set(rand.id, alePerechii);
  }

  // Valorile ramase singure cad, apoi fatetele fara doua valori cad si ele.
  const peCheie = new Map<string, ValoareFateta[]>();
  for (const [j, cate] of numaratori) {
    if (cate < MIN_PRODUSE_PER_VALOARE) continue;
    const { cheie, valoare } = despartaJeton(j);
    const lista = peCheie.get(cheie) ?? [];
    lista.push({ valoare, cate });
    peCheie.set(cheie, lista);
  }

  const fatete: Fateta[] = [];
  // Valorile de dincolo de cele aratate pe tot magazinul: raman filtre, pentru paginile pe care
  // ajung printre cele mai frecvente (o categorie, un brand, o cautare).
  const restulValorilor = new Map<string, ValoareFateta[]>();
  for (const [cheie, valori] of peCheie) {
    if (valori.length < MIN_VALORI_PER_FATETA) continue;
    const m = meta.get(cheie);
    if (!m) continue;
    valori.sort(dupaCateApoiNume);
    fatete.push({ cheie, eticheta: m.eticheta, grup: m.grup, valori: valori.slice(0, MAX_VALORI_PER_FATETA) });
    if (valori.length > MAX_VALORI_PER_FATETA) {
      restulValorilor.set(cheie, valori.slice(MAX_VALORI_PER_FATETA, MAX_VOCABULAR_PER_FATETA));
    }
  }

  // Atributele intai, specificatiile la urma; in interiorul grupului, fatetele
  // care acopera mai multe produse sus.
  fatete.sort(
    (a, b) =>
      ORDINE_GRUP[a.grup] - ORDINE_GRUP[b.grup]
      || b.valori.reduce((s, v) => s + v.cate, 0) - a.valori.reduce((s, v) => s + v.cate, 0)
      || a.eticheta.localeCompare(b.eticheta, "ro"),
  );

  const raman = scoateDublurile(fatete);

  // Dictionarul contine DOAR jetoanele supravietuitoare: restul n-ar fi
  // niciodata cerute, iar la 1221 de produse fiecare jeton in plus se inmulteste
  // cu numarul de produse care il poarta.
  //
  // „Supravietuitoare” = valorile cu cel putin doua produse ale fatetelor ramase, TOATE: si cele
  // de dincolo de primele patruzeci, pe care le arata paginile unde sunt frecvente. Valorile
  // unui singur produs si fatetele cazute (ori sterse ca dubluri) raman pe dinafara.
  const indexJeton = new Map<string, number>();
  const jetoane: string[] = [];
  for (const f of raman) {
    for (const v of [...f.valori, ...(restulValorilor.get(f.cheie) ?? [])]) {
      const j = jeton(f.cheie, v.valoare);
      indexJeton.set(j, jetoane.length);
      jetoane.push(j);
    }
  }

  const perProdus = new Map<string, number[]>();
  for (const [id, set] of perProdusBrut) {
    const indici: number[] = [];
    for (const j of set) {
      const i = indexJeton.get(j);
      if (i !== undefined) indici.push(i);
    }
    if (indici.length > 0) perProdus.set(id, indici);
  }

  return { jetoane, fatete: raman, perProdus };
}

// ---------------------------------------------------------------------------
// Filtrare (client)
// ---------------------------------------------------------------------------

/** Alegerea vizitatorului: pentru fiecare cheie de fateta, valorile bifate. */
export type SelectieFatete = Record<string, string[]>;

/**
 * Traduce selectia in indici de jeton, o data per randare.
 *
 * Fara pasul asta, fiecare produs ar compara siruri: la 1221 de produse ori
 * zece jetoane ori cateva fatete bifate, sunt zeci de mii de comparatii de
 * siruri la fiecare tasta din caseta de cautare.
 */
export function indiciSelectati(
  selectie: SelectieFatete,
  jetoane: string[],
): Map<string, Set<number>> {
  const dupaCheie = new Map<string, Set<number>>();
  const cautate = new Map<string, string>();
  for (const [cheie, valori] of Object.entries(selectie)) {
    for (const v of valori) cautate.set(jeton(cheie, v), cheie);
  }
  if (cautate.size === 0) return dupaCheie;

  for (let i = 0; i < jetoane.length; i++) {
    const cheie = cautate.get(jetoane[i]);
    if (!cheie) continue;
    const set = dupaCheie.get(cheie) ?? new Set<number>();
    set.add(i);
    dupaCheie.set(cheie, set);
  }
  // O cheie ale carei valori nu mai exista in dictionar (catalogul s-a schimbat
  // sub un link vechi) NU trebuie sa goleasca lista: se ignora, ca un filtru
  // care nu mai are ce filtra.
  return dupaCheie;
}

/**
 * Produsul trece filtrele? SAU in interiorul unei fatete, SI intre ele.
 *
 * Aceeasi semantica pe care o au deja optiunile de varianta pe pagina
 * principala: „marimea M sau L" si „culoarea rosie", nu „M si L".
 */
export function trecefiltrele(indiciProdus: number[] | undefined, selectie: Map<string, Set<number>>): boolean {
  if (selectie.size === 0) return true;
  if (!indiciProdus || indiciProdus.length === 0) return false;
  for (const set of selectie.values()) {
    if (!indiciProdus.some((i) => set.has(i))) return false;
  }
  return true;
}

/** Cate filtre are bifate vizitatorul, pentru insigna de pe butonul de filtre. */
export function numaraSelectia(selectie: SelectieFatete): number {
  return Object.values(selectie).reduce((s, v) => s + v.length, 0);
}

// ---------------------------------------------------------------------------
// Fatetele in CONTEXTUL paginii
// ---------------------------------------------------------------------------

/*
 * ⚠⚠ 04.12.2026, raportat de proprietarul unui magazin mare: pe pagina unei categorii cu 17 produse,
 * filtrul „Varianta” oferea „1.5 m (2)”; bifat, pagina raspundea „Niciun produs gasit”.
 *
 * Fatetele si numaratorile lor descriau TOT magazinul (rezumatul, respectiv tot catalogul din browser)
 * si se aratau neschimbate pe orice categorie, pe orice brand, la orice cautare si dupa orice bifa.
 * Cele doua produse cu „1.5 m” stateau in alta categorie. Deci bara de filtre promitea produse pe care
 * pagina nu le avea: orice valoare din afara contextului era o fundatura.
 *
 * Regula de acum: o valoare se arata numai daca, bifata, mai lasa produse pe pagina, iar numarul de
 * langa ea e numarul acela. „Contextul” e tot ce a ales deja vizitatorul: categoria (cu subcategoriile
 * ei), brandul paginii, cautarea, pretul, stocul, reducerile si CELELALTE fatete bifate.
 *
 * ⚠ CELELALTE, nu toate. Inauntrul unei fatete valorile se aduna (SAU): cu „Negru” bifat, „Rosu” mai
 * poate fi bifat si el. Deci numaratoarea unei fatete NU tine seama de bifele din ea insasi, doar de
 * ale celorlalte; altfel, la prima culoare bifata, toate celelalte culori ar fi disparut.
 *
 * CE E FILTRU ramane hotarat pe tot magazinul (pragurile de mai sus: o valoare cu un singur produs
 * in TOT magazinul e un identificator, nu un filtru; o fateta cu o singura valoare n-are ce alege).
 * Asta e vocabularul (`IndexFatete.jetoane`). CE SE ARATA se hotaraste pe pagina: din vocabular,
 * valorile care au produse aici, cele mai frecvente de aici.
 *
 * Trei locuri fac aceeasi socoteala, fiecare pe ce are la indemana:
 *   - baza, cu `catalog_fatete`, pentru paginile care primesc doar o felie de produse;
 *   - serverul, cu `numaraJetoaneInContext`, peste produsele gasite de cautare;
 *   - browserul, tot cu ea, la magazinele care isi filtreaza catalogul acolo.
 * Proba `fatetele-paginii.test.ts` le tine la un loc.
 */

/** Un grup bifat: cheia fatetei si jetoanele valorilor bifate (SAU intre ele). */
export interface GrupBifat<T> {
  cheie: string;
  jetoane: ReadonlySet<T>;
}

/**
 * Grupurile trimise bazei (`p_filtre.fatete`), ca grupuri bifate.
 *
 * Cheia unui grup e cheia primului jeton, exact cum o citeste si `catalog_fatete`; un grup gol
 * nu e un grup. Aici intra si brandul paginii de brand, care e un grup in plus pe cheia `brand`.
 */
export function grupuriDinJetoane(grupuri: readonly (readonly string[])[]): GrupBifat<string>[] {
  const out: GrupBifat<string>[] = [];
  for (const g of grupuri) {
    if (g.length > 0) out.push({ cheie: despartaJeton(g[0]).cheie, jetoane: new Set(g) });
  }
  return out;
}

/**
 * Cate produse din context poarta fiecare jeton, cu fiecare fateta numarata fara bifele ei.
 *
 * `produse` = jetoanele fiecarui produs care trece de tot ce NU e fateta (categorie, cautare, pret,
 * stoc, reduceri). Un produs caruia ii lipseste un singur grup bifat conteaza numai la jetoanele
 * acelui grup (daca vizitatorul ar bifa si valoarea lui, ar intra); unuia caruia ii lipsesc doua nu
 * i-ar ajunge o singura bifa, deci nu conteaza nicaieri.
 *
 * Generica peste felul jetonului: siruri pe server (din proiectie), indici in dictionar in browser.
 * Aceeasi socoteala o face in baza `catalog_fatete`, pentru paginile care nu-si aduc toate produsele.
 */
export function numaraJetoaneInContext<T>(
  produse: Iterable<readonly T[] | null | undefined>,
  grupuri: readonly GrupBifat<T>[],
  cheiaJetonului: (j: T) => string,
): Map<T, number> {
  const numar = new Map<T, number>();
  for (const jetoane of produse) {
    if (!jetoane || jetoane.length === 0) continue;
    let picate = 0;
    let cheiePicata = "";
    for (const g of grupuri) {
      if (jetoane.some((j) => g.jetoane.has(j))) continue;
      picate += 1;
      cheiePicata = g.cheie;
      if (picate > 1) break;
    }
    if (picate > 1) continue;
    // Aceeasi pereche scrisa de doua ori la un produs se numara o data.
    for (const j of new Set(jetoane)) {
      if (picate === 1 && cheiaJetonului(j) !== cheiePicata) continue;
      numar.set(j, (numar.get(j) ?? 0) + 1);
    }
  }
  return numar;
}

/**
 * Fatetele unei pagini: ale magazinului, cu valorile si numaratorile din contextul ei.
 *
 * `fatete` da ce fatete are magazinul si in ce ordine (rezumatul, ori agregarea din browser);
 * `vocabular` da toate valorile care sunt filtre; `cate` raspunde, pentru un jeton din vocabular
 * (si pentru locul lui acolo), cate produse din context il poarta.
 *
 * Din fiecare fateta pleaca valorile fara niciun produs aici, raman cele mai frecvente
 * `MAX_VALORI_PER_FATETA`, iar fateta ramasa cu mai putin de doua valori cade: aceleasi doua
 * reguli ca pe tot magazinul, aplicate paginii. Ordinea fatetelor ramane a magazinului, ca bara
 * sa nu-si mute grupurile de la o pagina la alta.
 *
 * ⚠ O valoare BIFATA ramane mereu, chiar cu zero produse ori dincolo de plafon, si isi tine fateta
 * in viata: fara ea, omul venit dintr-un link cu un filtru care aici nu are produse n-ar mai avea
 * de unde sa-l scoata.
 */
export function fateteInContext(
  fatete: readonly Fateta[],
  vocabular: readonly string[],
  cate: (jeton: string, loc: number) => number,
  selectie: SelectieFatete,
): Fateta[] {
  const chei = new Set(fatete.map((f) => f.cheie));
  const peCheie = new Map<string, ValoareFateta[]>();
  for (let loc = 0; loc < vocabular.length; loc++) {
    const { cheie, valoare } = despartaJeton(vocabular[loc]);
    if (!chei.has(cheie)) continue;
    const n = cate(vocabular[loc], loc);
    const lista = peCheie.get(cheie) ?? [];
    lista.push({ valoare, cate: Number.isFinite(n) && n > 0 ? n : 0 });
    peCheie.set(cheie, lista);
  }

  const out: Fateta[] = [];
  const vazute: { nume: string; valori: string }[] = [];
  for (const f of fatete) {
    const bifate = new Set(selectie[f.cheie] ?? []);
    const cuProduse = (peCheie.get(f.cheie) ?? []).filter((v) => v.cate > 0 || bifate.has(v.valoare));
    const areBifa = cuProduse.some((v) => bifate.has(v.valoare));
    if (cuProduse.length < MIN_VALORI_PER_FATETA && !areBifa) continue;
    cuProduse.sort(dupaCateApoiNume);
    const valori = [
      ...cuProduse.slice(0, MAX_VALORI_PER_FATETA),
      ...cuProduse.slice(MAX_VALORI_PER_FATETA).filter((v) => bifate.has(v.valoare)),
    ];
    /*
     * Dublura, judecata si pe pagina (aceeasi regula ca `scoateDublurile`: acelasi nume, aceleasi valori).
     *
     * In magazinul intreg, brandul de marketplace si specificatia „Brand” pot diferi printr-o singura
     * valoare, deci raman amandoua. Pe pagina unei categorii ajung des la EXACT aceleasi valori:
     * doua filtre identice, unul sub altul. Ramane primul, adica sursa cea mai dedicata. Fateta in
     * care e ceva bifat nu se sterge niciodata: omul trebuie sa-si poata scoate bifa.
     */
    const nume = f.eticheta.toLocaleLowerCase("ro");
    const semnatura = valori.map((v) => v.valoare).sort().join(SEP);
    if (!areBifa && vazute.some((v) => v.nume === nume && v.valori === semnatura)) continue;
    vazute.push({ nume, valori: semnatura });
    out.push({ ...f, valori });
  }
  return out;
}

/**
 * Numaratoarea venita din baza (`catalog_fatete`): un obiect `jeton -> cate`. Orice altceva (o
 * functie cazuta, un raspuns gol) da `null`, iar apelantul ramane pe fatetele magazinului.
 */
export function numaratoriDinRaspuns(raspuns: unknown): ((jeton: string) => number) | null {
  if (!raspuns || typeof raspuns !== "object" || Array.isArray(raspuns)) return null;
  const harta = raspuns as Record<string, unknown>;
  return (j) => {
    const n = Object.hasOwn(harta, j) ? Number(harta[j]) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
}

/** O optiune de varianta din filtrele paginii principale: numele ei si valorile oferite. */
export interface OptiuneDeFiltru {
  name: string;
  values: string[];
}

/**
 * Pastilele de varianta ale paginii principale, in contextul celorlalte filtre.
 *
 * Sunt alt sistem decat fatetele (se deriva in browser din produsele trimise si n-au numaratori),
 * dar aveau aceeasi fundatura: valorile se strangeau din TOT catalogul, deci cu o categorie aleasa
 * ramaneau pe ecran pastile pe care niciun produs al ei nu le purta. Aceeasi regula, aceeasi
 * socoteala: ramane valoarea care, apasata, mai lasa produse; o optiune fara nicio valoare cade.
 *
 * `produse` = optiunile fiecarui produs care trece de celelalte filtre (categorie, cautare, pret,
 * stoc, reduceri, fatete), citite ca in filtrarea grilei: toate optiunile produsului, cu valorile
 * trecute prin `String`.
 */
export function optiuniInContext(
  optiuni: readonly OptiuneDeFiltru[],
  produse: Iterable<readonly { name?: unknown; values?: unknown }[] | null | undefined>,
  selectie: Readonly<Record<string, readonly string[]>>,
): OptiuneDeFiltru[] {
  const grupuri: GrupBifat<string>[] = [];
  for (const [nume, valori] of Object.entries(selectie)) {
    if (valori.length > 0) grupuri.push({ cheie: nume, jetoane: new Set(valori.map((v) => jeton(nume, v))) });
  }
  const jetoanePeProdus: string[][] = [];
  for (const aleProdusului of produse) {
    const js: string[] = [];
    for (const o of aleProdusului ?? []) {
      if (typeof o?.name !== "string" || !Array.isArray(o.values)) continue;
      for (const v of o.values) js.push(jeton(o.name, String(v)));
    }
    jetoanePeProdus.push(js);
  }
  const numar = numaraJetoaneInContext(jetoanePeProdus, grupuri, (j) => despartaJeton(j).cheie);

  const out: OptiuneDeFiltru[] = [];
  for (const o of optiuni) {
    const alese = selectie[o.name] ?? [];
    const values = o.values.filter((v) => (numar.get(jeton(o.name, v)) ?? 0) > 0 || alese.includes(v));
    if (values.length > 0) out.push({ name: o.name, values });
  }
  return out;
}
