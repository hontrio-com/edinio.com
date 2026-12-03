// Storefront product search — diacritics-insensitive, typo-tolerant, ranked.
//
// Customers type without Romanian diacritics ("papusa" for "păpușă"), drop or
// swap letters ("telfon" for "telefon") and still expect results, the way the
// big marketplaces behave. This is a small dependency-free engine over the
// in-memory product list:
//
//   1. Normalization: lowercase + Unicode NFKD with combining marks stripped,
//      so query and catalog compare diacritics-free; letter/digit boundaries
//      are split so "iphone15" ≡ "iphone 15".
//   2. Per query word, best of: exact, prefix, substring, bounded
//      Damerau-Levenshtein fuzzy (1 typo for 4+ letter words, 2 for 7+) and a
//      typo-tolerant prefix for the word still being typed.
//   3. AND semantics: every query word must match somewhere in the product.
//   4. Ranking: field-weighted scores (name > category > variant options >
//      description) plus whole-phrase / name bonuses.
//   5. Un cuvant scris LIPIT din litere si cifre, cu o bucata de un caracter ori
//      numai din bucati scurte („t160”, „s3”, „pw3”), isi cauta bucatile ALATURI,
//      in acelasi camp: vezi `grupuriAncorate`.
//   6. Codurile (SKU): codul intreg bate orice; inceputul de cod sta sub „numele
//      incepe cu ce s-a scris”: vezi `scorCod`.

export type SearchableProduct = {
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  /** Variant option values (e.g. "Roșu", "XL") so queries can hit them. */
  optionValues?: string[];
  /**
   * Codurile produsului (SKU-ul lui si al variantelor), deja COMPACTE: vezi `compactCod`.
   *
   * ⚠ Nu trec prin `tokenize`, deliberat: acolo „C494” devine „c” + „494”, iar un cuvant
   * de o litera nu potriveste nimic util. Un cod se cauta lipit, intreg sau de la inceput.
   */
  codes?: string[];
};

/** `ordine` = cuvintele campului in ordinea lor, cu repetari: de ele are nevoie cautarea bucatilor ALATURATE. */
type Field = { weight: number; text: string; tokens: string[]; ordine: string[] };
type Doc = { id: string; name: Field; rest: Field[]; codes: string[] };

/**
 * Forma in care se compara codurile: fara diacritice, litere mici, DOAR litere si cifre.
 * Asa „C494-ORR S/M”, „c494orrsm” si „C494 ORR SM” sunt acelasi cod.
 *
 * ⚠ E exact `tokenize(x).join("")`, iar SQL-ul (`catalog_bucati_cod`) compune bucatile de
 * cod tot asa, din cuvintele trimise. O a doua definitie ar fi gasit codul pe un palier
 * si nu pe celalalt.
 */
export function compactCod(input: string): string {
  return normalizeSearchText(input).replace(/[^a-z0-9]/g, "");
}

/** Sub atatea caractere un cod cautat nu potriveste nimic: „c4” ar prinde jumatate de catalog. */
export const COD_MIN = 3;

/**
 * Codul INTREG: peste orice potrivire pe cuvinte (cea mai buna e 2,15), ca produsul cautat
 * dupa cod sa iasa primul.
 */
export const COD_INTREG = 4;

/**
 * INCEPUTUL de cod (cautarea e primele caractere ale unui cod mai lung): intre „numele INCEPE
 * cu ce s-a scris” si „numele CONTINE ce s-a scris”.
 *
 * ═══ DE CE NU MAI E PESTE TOATE (02.12.2026, raportat de un magazin mare) ═══
 *
 * Pana acum valora 3 - 3,5, adica peste orice potrivire pe cuvinte. La „PW3 Jacheta de iarna”
 * castigau sase produse al caror cod incepe cu PW3 (intre ele un hanorac), iar cele doua produse
 * care se numesc exact asa, cu codurile T400 si T160, cadeau pe locurile 7 si 8: in afara
 * panoului de sub caseta. „PW3” era acolo numele gamei, nu un cod scris pe jumatate.
 *
 * Treptele, de sus in jos (o proba le tine in ordinea asta):
 *   - codul intreg ............................................ 4
 *   - numele incepe cu ce s-a scris ........................... peste 1,90, pana la 2,15
 *   - inceputul de cod, singur in cautare ..................... 1,86 - 1,89
 *   - numele contine ce s-a scris, cuvintele toate in nume .... cel mult 1,85
 *
 * De ce exact acolo: „numele incepe” are bonusurile 0,6 + 0,3 + 0,25 peste o medie a cuvintelor
 * de cel putin 0,75 (ultimul cuvant poate fi scris pe jumatate), deci trece mereu de 1,90;
 * „numele contine” are 0,6 + 0,25 peste o medie de cel mult 1.
 */
const COD_INCEPUT_BAZA = 1.86;
const COD_INCEPUT_PLUS = 0.03;

/**
 * Scorul unui cod: `COD_INTREG`, treapta inceputului de cod, ori 0.
 *
 * Inceputul de cod se accepta doar cand cautarea are o CIFRA: „vesta” nu e un cod, si ar
 * fi prins orice SKU care incepe asa. Aceeasi regula sta in SQL.
 */
function scorCod(qCod: string, codes: string[]): number {
  if (qCod.length < COD_MIN || codes.length === 0) return 0;
  if (codes.includes(qCod)) return COD_INTREG;
  if (!/\d/.test(qCod)) return 0;
  let best = 0;
  for (const c of codes) {
    if (c.length > qCod.length && c.startsWith(qCod)) {
      best = Math.max(best, COD_INCEPUT_BAZA + COD_INCEPUT_PLUS * (qCod.length / c.length));
    }
  }
  return best;
}

/** Cate cuvinte alaturate pot forma un cod: „C494-ORR S/M” are cinci. Acelasi plafon in SQL. */
export const COD_CUVINTE_MAX = 8;

/**
 * Bucatile din interogare care pot fi un cod: orice sir de cuvinte ALATURATE (cel mult
 * `COD_CUVINTE_MAX`), lipite la loc, de cel putin `COD_MIN` caractere. `i`..`j` sunt
 * pozitiile cuvintelor acoperite, inclusiv.
 *
 * ⚠ De ce nu doar toata interogarea lipita: „vesta C494” ar fi devenit „vestac494”, care nu
 * e codul nimanui (eSAFE, 05.11.2026). Cu bucati, „c494” e codul, iar „vesta” trebuie sa
 * potriveasca pe cuvinte, ca orice alt cuvant. SQL-ul (`catalog_potriveste_cuvintele`)
 * genereaza aceleasi bucati din aceleasi cuvinte.
 */
export function bucatiDeCod(tokens: string[]): { i: number; j: number; cod: string }[] {
  const out: { i: number; j: number; cod: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let cod = "";
    for (let j = i; j < tokens.length && j - i < COD_CUVINTE_MAX; j++) {
      cod += tokens[j];
      if (cod.length >= COD_MIN) out.push({ i, j, cod });
    }
  }
  return out;
}

export type ProductSearchIndex = { docs: Doc[] };

/** Below this per-word score a product does not count as a match at all. */
const MATCH_MIN = 0.35;
/** Long free-text fields are capped so per-keystroke work stays bounded. */
const MAX_FIELD_TOKENS = 80;

const COMBINING_MARKS = /\p{M}+/gu;

export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/đ/g, "d")
    .replace(/ł/g, "l");
}

/**
 * Cuvintele unei interogari sau ale unui camp.
 *
 * Exportata fiindca palierul server trebuie sa trimita in SQL EXACT cuvintele
 * pe care le-ar folosi motorul de aici: vocabularul din `catalog_cuvant` e
 * despicat de o oglinda a acestei functii (vezi `catalog_reface_cuvinte`), deci
 * orice a doua tokenizare ar caut cuvinte care nu exista in index.
 */
export function tokenize(input: string): string[] {
  return normalizeSearchText(input)
    .replace(/(\d)(?=[a-z])/g, "$1 ")
    .replace(/([a-z])(?=\d)/g, "$1 ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Cuvintele asa cum au fost SCRISE, fiecare cu bucatile in care il despica `tokenize` la
 * granita dintre litere si cifre: „pw3 jacheta” da [["pw","3"],["jacheta"]].
 *
 * ⚠ Puse cap la cap, bucatile sunt EXACT `tokenize(input)` (o proba tine egalitatea): aici se
 * afla doar care cuvinte din lista aceea au fost scrise lipit.
 */
export function cuvinteScrise(input: string): string[][] {
  return normalizeSearchText(input)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.replace(/(\d)(?=[a-z])/g, "$1 ").replace(/([a-z])(?=\d)/g, "$1 ").split(" "));
}

/** Pana la atatea caractere, o bucata dintr-un cuvant lipit nu spune nimic de una singura. */
const BUCATA_SCURTA = 2;

/** Un cuvant scris lipit: bucatile lui si pozitia primei bucati in lista de cuvinte a cautarii. */
type GrupAncorat = { i: number; piese: string[] };

/**
 * Un cuvant scris lipit isi tine bucatile ALATURI cand una dintre ele are un singur caracter
 * („t160”, „ffp2”, „a283”) ori cand toate sunt scurte („s3”, „pw3”, „3xl”, „5w30”, „fw09”).
 */
function seAncoreaza(piese: string[]): boolean {
  return piese.length > 1 && (piese.some((p) => p.length === 1) || piese.every((p) => p.length <= BUCATA_SCURTA));
}

/**
 * Cuvintele scrise lipit ale caror bucati trebuie gasite ALATURI, in aceeasi ordine, in acelasi
 * camp al produsului.
 *
 * ═══ DE CE (02.12.2026) ═══
 *
 * Despicat, „t160” e „t” + „160”, iar fiecare se cauta oriunde in produs: „t” potriveste orice
 * cuvant care incepe cu t, „160” orice numar care il contine. Masurat pe catalogul magazinului care a raportat (3.941 de produse), cu
 * regula veche: „T160” potrivea 30 de produse fara nicio legatura (tricouri de 160 g), „S3” 1.884
 * (jumatate de catalog, fata de 258 care chiar scriu S3), „A4” peste 1.900 (fata de 16). Cine scrie
 * lipit cauta un singur lucru, deci bucatile raman impreuna: „T 160”, „T-160” si „T160” sunt
 * acelasi text, iar „tricou 160 g” nu.
 *
 * ⚠ NU orice cuvant lipit, ci doar cele din `seAncoreaza`. Un caracter singur, ori doua bucati
 * scurte, nu spun nimic despartite. In schimb doua litere langa un numar lung pot fi un cuvant
 * adevarat cu altceva intre ele in textul produsului: „en20471” trebuie sa gaseasca in continuare
 * cele 58 de produse care scriu „EN ISO 20471” (alaturi, ramanea unul). La fel „tricou2024” ori
 * „abc1234”: bucatile lungi spun destul si separat.
 *
 * ⚠ Codul produsului NU trece pe aici: se compara lipit, cu `scorCod`. Regula asta e doar pentru
 * textul produsului (nume, categorie, optiuni, descriere).
 */
function grupuriAncorate(scrise: string[][]): GrupAncorat[] {
  const out: GrupAncorat[] = [];
  let i = 0;
  for (const piese of scrise) {
    if (seAncoreaza(piese)) out.push({ i, piese });
    i += piese.length;
  }
  return out;
}

/**
 * Cuvintele scrise lipit facute NUMAI din bucati scurte („s3”, „pw3”, „s1p”, „5w30”), pentru SQL.
 *
 * Pe palierul server, o cautare doar din cuvinte scurte nu poate folosi vocabularul (incepe de la
 * trei litere), deci baza citeste textul produselor. Fara sa stie ca bucatile au fost scrise
 * lipit, „s3” ar aduce jumatate de catalog drept candidati, pe care apoi i-ar cerne motorul de
 * aici; cu lista asta, baza cere si ea bucatile alaturi (`catalog_candidati`, cheia `lipite`).
 * La bucati scurte regula din SQL e EXACT cea de aici: bucatile dinainte intregi, ultima ca
 * inceput de cuvant. Cu o bucata lunga in grup n-ar mai fi (numerele se potrivesc si la mijloc),
 * iar acolo candidatii vin oricum din vocabular.
 *
 * ⚠ Orice grup de aici e si ancorat (`seAncoreaza`): altfel baza ar cere alaturi ce motorul cauta
 * oriunde, si ar pierde candidati.
 */
export function grupuriLipiteScurte(rawQuery: string): string[][] {
  return cuvinteScrise(rawQuery).filter((piese) => piese.length > 1 && piese.every((p) => p.length <= BUCATA_SCURTA));
}

function makeField(raw: string, weight: number): Field {
  const all = tokenize(raw).slice(0, MAX_FIELD_TOKENS);
  return { weight, text: all.join(" "), tokens: [...new Set(all)], ordine: all };
}

/** How many typos a query word of this length is allowed. */
function typoBudget(len: number): number {
  if (len >= 7) return 2;
  if (len >= 4) return 1;
  return 0;
}

// Optimal-string-alignment distance (Levenshtein + adjacent transposition),
// banded: returns null as soon as the distance is provably above `max`.
function editDistanceWithin(a: string, b: string, max: number): number | null {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return null;
  let prev2: number[] | null = null;
  let prev: number[] = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur: number[] = new Array(lb + 1);
    cur[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (
        prev2 && i > 1 && j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return null;
    prev2 = prev;
    prev = cur;
  }
  return prev[lb] <= max ? prev[lb] : null;
}

const NUMERIC = /^\d+$/;

// Score one query word against one catalog word (0 = no match, 1 = exact).
// `isTyping` marks the last query word while it is still being typed, which
// unlocks typo-tolerant prefix matching ("telfo" → "telefon").
function tokenScore(q: string, d: string, isTyping: boolean): number {
  if (q === d) return 1;
  const ql = q.length;
  const dl = d.length;
  if (NUMERIC.test(q) || NUMERIC.test(d)) {
    // Digits change meaning with a single typo ("15" vs "16") — literal only.
    if (d.startsWith(q)) return 0.75 + 0.2 * (ql / dl);
    if (ql >= 3 && d.includes(q)) return 0.6;
    return 0;
  }
  let best = 0;
  if (d.startsWith(q)) best = 0.75 + 0.2 * (ql / dl);
  else if (ql >= 3 && d.includes(q)) best = 0.55 + 0.15 * (ql / dl);
  const budget = typoBudget(ql);
  if (budget > 0) {
    const dist = editDistanceWithin(q, d, budget);
    if (dist != null) best = Math.max(best, 0.85 * (1 - dist / Math.max(ql, dl)));
    if (isTyping && dl > ql && best < 0.62) {
      for (let len = ql - 1; len <= Math.min(dl - 1, ql + budget); len++) {
        if (len < 1) continue;
        const dp = editDistanceWithin(q, d.slice(0, len), budget);
        if (dp != null) best = Math.max(best, 0.62 * (1 - dp / ql));
      }
    }
  }
  return best;
}

function bestFieldScore(q: string, field: Field, isTyping: boolean): number {
  let best = 0;
  for (const t of field.tokens) {
    const s = tokenScore(q, t, isTyping);
    if (s > best) {
      best = s;
      if (best >= 1) break;
    }
  }
  return best;
}

/**
 * O bucata din MIJLOCUL unui cuvant lipit, fata de un cuvant al produsului: intreaga, ori cu
 * greselile de tastare iertate oricarui cuvant de lungimea ei. NU ca inceput de cuvant: dupa ea
 * urmeaza lipit alta bucata, deci e terminata („t” din „t160” nu e inceputul lui „tricou”).
 */
function bucataIntreaga(q: string, d: string): boolean {
  if (q === d) return true;
  if (NUMERIC.test(q) || NUMERIC.test(d)) return false;
  const budget = typoBudget(q.length);
  return budget > 0 && editDistanceWithin(q, d, budget) != null;
}

/** Bucatile unui cuvant lipit, gasite una dupa alta in campul dat. Ultima se judeca precum orice cuvant al cautarii. */
function suntAlaturi(field: Field, piese: string[], ultimaSeScrie: boolean): boolean {
  const t = field.ordine;
  const m = piese.length;
  for (let p = 0; p + m <= t.length; p++) {
    let ok = true;
    for (let k = 0; k < m - 1; k++) {
      if (!bucataIntreaga(piese[k], t[p + k])) { ok = false; break; }
    }
    if (ok && tokenScore(piese[m - 1], t[p + m - 1], ultimaSeScrie) >= MATCH_MIN) return true;
  }
  return false;
}

export function buildProductSearchIndex(products: SearchableProduct[]): ProductSearchIndex {
  return {
    docs: products.map((p) => {
      const rest: Field[] = [];
      if (p.category) rest.push(makeField(p.category, 0.85));
      if (p.optionValues && p.optionValues.length > 0) rest.push(makeField(p.optionValues.join(" "), 0.7));
      if (p.description) rest.push(makeField(p.description, 0.45));
      return { id: p.id, name: makeField(p.name, 1), rest, codes: p.codes ?? [] };
    }),
  };
}

/**
 * Runs a query against the index. Returns null for an empty/blank query (no
 * filtering), otherwise a map of product id → relevance score containing only
 * the products that match every query word.
 */
export function queryProductSearchIndex(
  index: ProductSearchIndex,
  rawQuery: string,
): Map<string, number> | null {
  const qTokens = tokenize(rawQuery);
  if (qTokens.length === 0) return null;
  // A trailing space means the last word was committed, not mid-typing.
  const lastCommitted = /\s$/.test(rawQuery);
  const phrase = qTokens.join(" ");
  const scrise = cuvinteScrise(rawQuery);
  const ancorate = grupuriAncorate(scrise);
  /*
   * O bucata de cod nu incepe si nu se termina in MIJLOCUL unui cuvant scris lipit: cine a scris
   * „t160” n-a cerut codul „160”. Fara asta, la „T160” produsul cu codul „160” iesea la egalitate
   * cu cel cautat (cod intreg amandoua), fiindca „t” ramas pe dinafara potrivea un cuvant oarecare.
   * SQL-ul alege candidatii dupa toate bucatile (un set mai larg e voie); aici se hotaraste.
   */
  const inceput = new Set<number>();
  const sfarsit = new Set<number>();
  for (let k = 0, w = 0; w < scrise.length; w++) {
    inceput.add(k);
    k += scrise[w].length;
    sfarsit.add(k - 1);
  }
  const bucati = bucatiDeCod(qTokens).filter((b) => inceput.has(b.i) && sfarsit.has(b.j));
  const out = new Map<string, number>();

  for (const doc of index.docs) {
    // Fiecare cuvant scris lipit, cautat o singura data pe produs: il cer si potrivirea pe
    // cuvinte, si verificarea cuvintelor de langa un cod.
    const alaturi: (boolean | undefined)[] = [];
    const grupAlaturi = (g: number) => {
      let a = alaturi[g];
      if (a !== undefined) return a;
      const { i, piese } = ancorate[g];
      const seScrie = i + piese.length === qTokens.length && !lastCommitted;
      a = suntAlaturi(doc.name, piese, seScrie) || doc.rest.some((f) => suntAlaturi(f, piese, seScrie));
      alaturi[g] = a;
      return a;
    };

    // Scorul fiecarui cuvant, calculat o singura data si doar cand e nevoie de el: il
    // cer si potrivirea pe cuvinte, si verificarea cuvintelor de langa un cod.
    const scoruri: ({ raw: number; nameRaw: number; weighted: number } | undefined)[] = [];
    const scorCuvant = (k: number) => {
      let s = scoruri[k];
      if (s) return s;
      const q = qTokens[k];
      const isTyping = k === qTokens.length - 1 && !lastCommitted;
      const nameRaw = bestFieldScore(q, doc.name, isTyping);
      let raw = nameRaw;
      let weighted = nameRaw * doc.name.weight;
      for (const f of doc.rest) {
        const r = bestFieldScore(q, f, isTyping);
        if (r > raw) raw = r;
        const w = r * f.weight;
        if (w > weighted) weighted = w;
      }
      s = { raw, nameRaw, weighted };
      scoruri[k] = s;
      return s;
    };

    /*
     * Codul se judeca separat de cuvinte: „C494” cautat pe cuvinte inseamna „c” si „494”,
     * care nu potrivesc numele produsului (eSAFE, 05.11.2026). O bucata de cod conteaza
     * doar daca TOATE celelalte cuvinte potrivesc produsul, ca la cautarea pe cuvinte.
     */
    let cod = 0;
    if (doc.codes.length > 0) {
      for (const b of bucati) {
        const c = scorCod(b.cod, doc.codes);
        // `c` e cel mult cat poate aduce bucata asta (amestecul de mai jos doar il scade).
        if (c <= cod) continue;
        let restulPotriveste = true;
        let sumaRestului = 0;
        for (let k = 0; k < qTokens.length; k++) {
          if (k >= b.i && k <= b.j) continue;
          const s = scorCuvant(k);
          if (s.raw < MATCH_MIN) { restulPotriveste = false; break; }
          sumaRestului += s.weighted;
        }
        // Un cuvant lipit ramas in afara codului isi tine bucatile alaturi, ca la cautarea pe cuvinte.
        // (Un cuvant scris e ori cu totul in bucata, ori cu totul in afara ei: vezi `bucati`.)
        for (let g = 0; restulPotriveste && g < ancorate.length; g++) {
          const { i } = ancorate[g];
          if ((i > b.j || i < b.i) && !grupAlaturi(g)) restulPotriveste = false;
        }
        if (!restulPotriveste) continue;
        /*
         * Codul intreg hotaraste singur, si langa alte cuvinte. Inceputul de cod isi ia treapta
         * doar cand e TOATA cautarea. Langa alte cuvinte nu mai e decat felul in care produsul a
         * fost GASIT: bucatile acoperite de cod se socotesc cuvinte potrivite intocmai (1), iar
         * restul isi aduc scorul lor adevarat, in aceeasi medie ca la cautarea pe cuvinte. Asa, la
         * „PW3 Jacheta de iarna”, un hanorac cu codul PW321 si cuvantul „jacheta” doar in categorie
         * nu mai trece in fata unei jachete care are toate cuvintele in nume.
         */
        const acoperite = b.j - b.i + 1;
        const scor = c >= COD_INTREG || acoperite === qTokens.length
          ? c
          : (acoperite + sumaRestului) / qTokens.length;
        if (scor > cod) cod = scor;
      }
    }

    let total = 0;
    let allInName = true;
    let matchedAll = true;
    for (let i = 0; i < qTokens.length; i++) {
      const { raw, nameRaw, weighted } = scorCuvant(i);
      if (raw < MATCH_MIN) {
        matchedAll = false;
        break;
      }
      if (nameRaw < MATCH_MIN) allInName = false;
      total += weighted;
    }
    // Cuvintele scrise lipit: bucatile lor alaturi, nu risipite prin produs. Vezi `grupuriAncorate`.
    for (let g = 0; matchedAll && g < ancorate.length; g++) {
      if (!grupAlaturi(g)) matchedAll = false;
    }
    if (!matchedAll) {
      if (cod > 0) out.set(doc.id, cod);
      continue;
    }

    // Normalize by word count so short and long queries score comparably.
    let score = total / qTokens.length;
    if (doc.name.text.includes(phrase)) {
      score += 0.6;
      if (doc.name.text === phrase || doc.name.text.startsWith(phrase)) score += 0.3;
    }
    if (allInName) score += 0.25;
    out.set(doc.id, Math.max(score, cod));
  }
  return out;
}
