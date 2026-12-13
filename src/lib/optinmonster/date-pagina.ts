/**
 * Ce stie o campanie OptinMonster despre pagina pe care apare: felul paginii, cosul si produsul privit.
 *
 * ═══ DE CE EXISTA ═══
 *
 * Regulile „cos” din OptinMonster (valoarea cosului, numarul de produse) merg numai in aplicatiile lor de
 * Shopify, WooCommerce si BigCommerce: scriptul intreaba acolo platforma, pe nume. Pe o platforma proprie
 * raman regulile generale, iar doua dintre ele citesc date puse de pagina:
 *   - „JavaScript Variable” citeste o variabila globala, pe o cale cu puncte (`edinio.cos_gol`);
 *   - Smart Tags (`{{edinio_cos_valoare}}`) pun o valoare in textul campaniei.
 *
 * ⚠ REGULA „JavaScript Variable” COMPARA TEXTE, nu numere (citit in scriptul lor: ambele parti trec prin
 * `String`). De aceea valorile pentru REGULI sunt texte simple, bune de potrivit exact sau cu un sablon:
 * `da` / `nu`, un numar intreg. Valorile pentru TEXTE (Smart Tags) sunt scrise romaneste, cu virgula.
 *
 * ⚠ FARA DATE PERSONALE. De aici pleaca numai lucruri pe care magazinul le arata oricui: ce fel de pagina
 * e, cat e in cos, cum se numeste produsul privit. Cine e vizitatorul nu se afla de aici.
 *
 * ⚠ SE CITESTE LA CERERE, nu se tine la zi cu evenimente: cosul din stocarea lui (`cart_<slug>`), produsul
 * din datele structurate ale paginii (JSON-LD `Product`, puse oricum pentru Google). Aceeasi cale ca la
 * chatul de suport (`src/lib/suport/context-vitrina.ts`).
 *
 * Numai in browser. Fara `server-only` si fara importuri de server.
 */

export type FelPagina =
  | "acasa" | "produs" | "catalog" | "brand" | "cos" | "comanda" | "multumire" | "cautare" | "politici" | "pagina";

/** Prefixele din Setari > Permalink-uri: adresele produselor, ale catalogului si ale brandurilor. */
export type PrefixePagini = { produs: string; magazin: string; brand: string };

export const PREFIXE_IMPLICITE: PrefixePagini = { produs: "product", magazin: "magazin", brand: "brand" };

/**
 * Felul paginii, din calea ei. `baza` e prefixul magazinului in adresa: gol pe domeniul propriu,
 * `/<slug>` pe gazda platformei.
 */
export function felulPaginii(cale: string, prefixe: PrefixePagini = PREFIXE_IMPLICITE, baza = ""): FelPagina {
  let c = (cale || "/").split(/[?#]/)[0];
  if (baza && (c === baza || c.startsWith(`${baza}/`))) c = c.slice(baza.length);
  const segmente = c.split("/").filter(Boolean);
  const primul = (segmente[0] ?? "").toLowerCase();
  if (!primul) return "acasa";
  if (primul === prefixe.produs) return segmente.length > 1 ? "produs" : "pagina";
  if (primul === prefixe.magazin) return "catalog";
  if (primul === prefixe.brand) return "brand";
  if (primul === "cos") return "cos";
  if (primul === "checkout") return "comanda";
  if (primul === "confirm") return "multumire";
  if (primul === "cautare") return "cautare";
  if (primul === "politici") return "politici";
  return "pagina";
}

export type CosPagina = { produse: number; valoare: number };

/** Cosul magazinului, din stocarea lui: cate bucati si cat costa, la preturile de la adaugare. */
export function cosulDinStocare(slug: string, stocare: Pick<Storage, "getItem"> | null): CosPagina {
  const gol: CosPagina = { produse: 0, valoare: 0 };
  if (!stocare) return gol;
  try {
    const brut = stocare.getItem(`cart_${slug}`);
    if (!brut) return gol;
    const linii = JSON.parse(brut) as unknown;
    if (!Array.isArray(linii)) return gol;
    let produse = 0;
    let valoare = 0;
    for (const l of linii) {
      if (!l || typeof l !== "object") continue;
      const linie = l as { quantity?: unknown; price?: unknown };
      const q = typeof linie.quantity === "number" && Number.isFinite(linie.quantity) && linie.quantity > 0 ? linie.quantity : 0;
      const p = typeof linie.price === "number" && Number.isFinite(linie.price) && linie.price >= 0 ? linie.price : 0;
      produse += q;
      valoare += q * p;
    }
    return { produse, valoare: Math.round(valoare * 100) / 100 };
  } catch {
    return gol;
  }
}

export type ProdusPagina = { nume: string; pret: number | null };

const LUNGIME_NUME = 120;

/** Produsul din datele structurate ale paginii, sau `null` cand pagina nu e una de produs. */
export function produsulDinPagina(doc: Pick<Document, "querySelectorAll">): ProdusPagina | null {
  for (const el of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    let date: unknown;
    try {
      date = JSON.parse(el.textContent ?? "");
    } catch {
      continue;
    }
    const graf = (date as { "@graph"?: unknown } | null)?.["@graph"];
    const candidati = Array.isArray(date) ? date : [date, ...(Array.isArray(graf) ? graf : [])];
    for (const c of candidati) {
      if (!c || typeof c !== "object") continue;
      const o = c as Record<string, unknown>;
      const tip = o["@type"];
      if (!(tip === "Product" || (Array.isArray(tip) && tip.includes("Product")))) continue;
      const nume = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim().slice(0, LUNGIME_NUME) : "";
      if (!nume) continue;
      const oferta = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      const of = (oferta && typeof oferta === "object" ? oferta : {}) as Record<string, unknown>;
      const brut = of.price ?? of.lowPrice;
      const n = typeof brut === "number" ? brut : Number.parseFloat(String(brut ?? ""));
      return { nume, pret: Number.isFinite(n) && n >= 0 ? n : null };
    }
  }
  return null;
}

/** O suma scrisa romaneste, fara moneda: `249,90`, `1.250`. Moneda o scrie comerciantul in textul campaniei. */
export function sumaScrisa(suma: number): string {
  if (!Number.isFinite(suma) || suma < 0) return "";
  const [intreg, zecimale] = suma.toFixed(2).split(".");
  const cuMii = intreg.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return zecimale === "00" ? cuMii : `${cuMii},${zecimale}`;
}

export type StarePagina = { fel: FelPagina; cos: CosPagina; produs: ProdusPagina | null };

/**
 * Valorile pentru REGULI (`window.edinio.<nume>`): numai texte, comparate exact sau cu un sablon.
 * `cos_valoare` e in lei intregi, rotunjit in jos: „cel putin 200” se scrie `^([2-9]\d{2}|\d{4,})$`.
 */
export function valoriPentruReguli(s: StarePagina): Record<string, string> {
  return {
    pagina: s.fel,
    cos_gol: s.cos.produse > 0 ? "nu" : "da",
    cos_produse: String(Math.floor(s.cos.produse)),
    cos_valoare: String(Math.floor(s.cos.valoare)),
    produs: s.fel === "produs" && s.produs ? s.produs.nume : "",
  };
}

/** Numele variabilelor pentru reguli, in ordinea in care le arata panoul. */
export const NUME_REGULI = ["pagina", "cos_gol", "cos_produse", "cos_valoare", "produs"] as const;

/**
 * Valorile pentru TEXTE (Smart Tags, `{{edinio_<nume>}}`). ⚠ Numai texte: `setCustomVariable` din
 * OptinMonster primeste siruri.
 */
export function valoriPentruTexte(s: StarePagina): Record<string, string> {
  const produs = s.fel === "produs" ? s.produs : null;
  return {
    edinio_cos_produse: String(Math.floor(s.cos.produse)),
    edinio_cos_valoare: sumaScrisa(s.cos.valoare),
    edinio_produs: produs ? produs.nume : "",
    edinio_produs_pret: produs && produs.pret !== null ? sumaScrisa(produs.pret) : "",
  };
}

/** Numele Smart Tag-urilor, in ordinea in care le arata panoul. */
export const NUME_TEXTE = ["edinio_cos_produse", "edinio_cos_valoare", "edinio_produs", "edinio_produs_pret"] as const;
