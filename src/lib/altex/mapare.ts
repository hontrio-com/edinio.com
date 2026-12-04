/**
 * Un produs Edinio, dus la produsele si ofertele Altex, si la motivele pentru care unele nu pleaca. PUR.
 *
 * ═══ CE CERE ALTEX (specificatia v2.0, `POST /catalog/product/`) ═══
 *
 *   attribute_set_id, category_id + category_ids, ean, name, description (min 50 de caractere), attributes, images,
 *   offer: seller_product_code (max 50), status, price, min_selling_price (<= price), min/max_delivery_interval,
 *          vat, stock; optional selling_price (<= price), seller_product_url, max_products_on_order.
 *
 * ⚠ FIECARE VARIANTA E UN PRODUS ALTEX SEPARAT, cu EAN-ul ei. Altex stie si produse „configurabile” (stoc pe
 * marimi), dar linia de comanda nu spune ce marime s-a vandut: am scadea stocul de pe alta marime. Separat, codul
 * vanzatorului duce exact la varianta vanduta.
 *
 * ⚠ CODUL VANZATORULUI e identitatea articolului, aceeasi ca `<UNIQUEID>` la Okazii: uuid-ul produsului, sau
 * `<32 hex>-<16 hex>` la varianta. Determinist, deci drumul inapoi de la o comanda nu atarna de nicio evidenta.
 *
 * ⚠ PRETUL PLEACA CU TVA (ca pe altex.ro si ca `catalog_price` din comenzile lor, „tva included”), cota in `vat`.
 *
 * ⚠ FARA PROMOTII: `price` si `selling_price` pleaca AMANDOUA egale cu pretul de vanzare. Promotiile Altex au date
 * de inceput si de sfarsit, „do not have promotions bigger than 30 days”, iar pretul taiat cere pretul minim din
 * ultimele 30 de zile (Omnibus; Altex il socoteste singur, `cmmp`). Un pret taiat trimis fara date ar fi fost o
 * promotie fara capat, iar unul cu date ar fi expirat tacut. `selling_price` se trimite totusi, egal cu pretul,
 * ca o promotie veche pusa din contul Altex sa nu ramana agatata peste pretul nou.
 */

import { isValidGtin, normalizeGtin } from "@/lib/gtin";
import { pretulDinCatalogMinte } from "@/lib/customization/pretul-din-catalog-minte";
import {
  combinatiiActiveUnice, comboCompareAtPrice, comboStock, comboUnitPrice, parseVariants, type VariantCombo,
} from "@/lib/storefront/variants";
import { descriereaPentruEmag } from "@/lib/emag/descriere";
import { normalizeaza } from "@/lib/emag/caracteristici";
import { cotaTva, preturilePentruFeed, rotunjeste2, type RegimTvaMagazin } from "@/lib/pepita/pret";
import { disponibilitate } from "@/lib/pepita/stoc";
import { adresaPublicaImagine, STOC_NELIMITAT } from "@/lib/trendyol/mapping";
import { idArticolOkazii } from "@/lib/okazii/articole";
import { LIMITE_ALTEX, type AltexConfig, type AtributAltex, type CategorieMapata } from "./types";

export interface ProdusDeMapat {
  id: string;
  name: string;
  slug?: string | null;
  description: string | null;
  price: number | string | null;
  compare_at_price: number | string | null;
  sku?: string | null;
  images: unknown;
  category: string | null;
  track_inventory: boolean;
  stock_quantity: number | null;
  page_sections?: unknown;
  is_active?: boolean;
  is_bundle?: boolean | null;
}

export interface AlegeriProdus {
  categorie_id?: number | null;
  set_atribute_id?: number | null;
  /** Valorile alese de om, pe codul atributului. */
  atribute?: Record<string, unknown>;
}

export interface ContextMapare {
  config: Pick<AltexConfig, "harta_categorii" | "tva" | "livrare_min" | "livrare_max" | "maxim_pe_comanda" | "strategie_pret" | "marja_minima" | "safety_stock">;
  magazin: RegimTvaMagazin;
  /** Atributele setului, din nomenclator. `null` = necitite inca. */
  atributeSet: AtributAltex[] | null;
  /** Adresa produsului in magazin (pentru `seller_product_url`), sau `null`. */
  adresaProdus?: (p: ProdusDeMapat) => string | null;
}

export interface ArticolAltex {
  cod: string;
  productId: string;
  combinatie: string;
  ean: string;
  categorieId: number;
  setId: number;
  /** Corpul pentru `POST /catalog/product/` (produs + oferta). */
  produs: Record<string, unknown>;
  /** Oferta singura: pentru `POST /catalog/product/{id}/offer/` si (fara `stock`) `PUT /catalog/offer/`. */
  oferta: Record<string, unknown>;
  stoc: number;
  pret: number;
  /** Amprentele: ce s-a trimis ultima oara, ca o retrimitere identica sa nu plece degeaba. */
  amprentaContinut: string;
  amprentaOferta: string;
}

export interface ProblemaAltex {
  nivel: "eroare" | "avertisment" | "info";
  cod: string;
  mesaj: string;
  combinatie?: string;
}

/* ═══════════════════════════════════════════════════════════════════════════
   AJUTOARE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Amprenta FNV-1a pe doua jumatati de 32 de biti, fara dependinte. Pentru „s-a schimbat ceva?”, nu pentru securitate. */
export function amprenta(v: unknown): string {
  const s = JSON.stringify(v);
  let h1 = 0x811c9dc5, h2 = 0x050c5d1f;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193) >>> 0;
    h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function pozeAltex(images: unknown): string[] {
  const out: string[] = [];
  const vazute = new Set<string>();
  for (const x of Array.isArray(images) ? images : []) {
    const u = adresaPublicaImagine(String(x ?? "").trim());
    if (!/^https:\/\//i.test(u) || vazute.has(u)) continue;
    vazute.add(u);
    out.push(u);
  }
  return out;
}

/** `images`: `main` e prima, restul numerotate de la 0 (ca in exemplul lor). */
export function imaginiAltex(poze: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (poze[0]) out.main = poze[0];
  poze.slice(1, 15).forEach((u, i) => { out[String(i)] = u; });
  return out;
}

function eanBun(brut: unknown): string | null {
  const s = normalizeGtin(typeof brut === "string" ? brut : brut == null ? "" : String(brut));
  return s && isValidGtin(s) ? s : null;
}

function specificatii(p: ProdusDeMapat): { label: string; value: string }[] {
  const s = (p.page_sections as { specifications?: unknown } | null)?.specifications;
  if (!Array.isArray(s)) return [];
  return s.map((x) => ({
    label: String((x as { label?: unknown })?.label ?? "").trim(),
    value: String((x as { value?: unknown })?.value ?? "").trim(),
  })).filter((x) => x.label && x.value);
}

/** Atributul e obligatoriu pentru setul dat? `required_attribute_sets` vine ca lista sau ca obiect. */
export function obligatoriu(a: AtributAltex, setId: number): boolean {
  const r = a.required_attribute_sets;
  const lista = Array.isArray(r) ? r : r && typeof r === "object" ? Object.values(r) : [];
  return lista.map(Number).includes(setId);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Textul fara etichete, cu spatiile stranse: lungimea pe care o masoara ei. */
export function textVizibil(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

/** Descrierea: HTML curatat; sub 50 de caractere vizibile i se adauga specificatiile. */
export function descriereAltex(p: ProdusDeMapat): string {
  const curata = descriereaPentruEmag(p.description) ?? "";
  if (textVizibil(curata).length >= LIMITE_ALTEX.descriereMinim) return curata;
  const spec = specificatii(p);
  const lista = spec.length ? `<ul>${spec.slice(0, 40).map((s) => `<li><strong>${esc(s.label)}:</strong> ${esc(s.value)}</li>`).join("")}</ul>` : "";
  return `${curata}${lista}`.trim();
}

/**
 * Valoarea unui atribut, in forma ceruta de tipul lui. `null` = nu se poate potrivi.
 *
 * ⚠ LA LISTE NU SE GHICESTE: o valoare care nu e chiar una din lista lor nu se trimite (si se spune). Trimisa
 * aproximativ, produsul ar fi respins pentru un atribut, fara ca omul sa stie care valoare a cazut.
 */
export function valoareAtribut(a: AtributAltex, brut: unknown): number | string | string[] | null {
  if (brut == null || brut === "" || (Array.isArray(brut) && brut.length === 0)) return null;
  const tip = String(a.value_type ?? "").toLowerCase();
  const valori = a.attribute_values ?? [];
  const peNume = (text: string) => valori.find((v) => normalizeaza(String(v.name)) === normalizeaza(text));
  const peId = (x: unknown) => valori.find((v) => String(v.id) === String(x));
  if (tip === "multiselect") {
    const bucati = Array.isArray(brut) ? brut.map(String) : String(brut).split(/[,;/]/).map((x) => x.trim()).filter(Boolean);
    const ids = bucati.map((b) => (peId(b) ?? peNume(b))?.id).filter((x) => x != null).map(String);
    return ids.length === bucati.length && ids.length > 0 ? ids : null;
  }
  if (tip === "select" || valori.length > 0) {
    const v = peId(brut) ?? peNume(String(brut));
    if (!v) return null;
    const n = Number(v.id);
    return Number.isSafeInteger(n) ? n : String(v.id);
  }
  if (/int|decimal|number|price|float|weight/.test(tip)) {
    const n = Number(String(brut).replace(",", ".").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) && String(brut).trim() !== "" ? n : null;
  }
  return String(brut).trim().slice(0, 255) || null;
}

/**
 * Atributele pentru un set: alegerile omului, apoi marca (`google.brand`), apoi specificatiile cu acelasi nume.
 * Intoarce valorile si ce lipseste dintre cele OBLIGATORII.
 */
export function atributeleProdusului(
  p: ProdusDeMapat, setId: number, atribute: AtributAltex[], alese: Record<string, unknown> = {},
): { valori: Record<string, unknown>; lipsa: string[]; nepotrivite: string[] } {
  const valori: Record<string, unknown> = {};
  const lipsa: string[] = [];
  const nepotrivite: string[] = [];
  const brand = String(((p.page_sections as { google?: { brand?: string } } | null)?.google?.brand) ?? "").trim();
  const spec = specificatii(p);
  for (const a of atribute) {
    if (!a?.code) continue;
    const oblig = obligatoriu(a, setId);
    let sursa: unknown = alese[a.code];
    const numeAtr = normalizeaza(a.name ?? "");
    if ((sursa == null || sursa === "") && (a.code === "brand" || numeAtr === "brand" || numeAtr === "marca")) sursa = brand || null;
    if (sursa == null || sursa === "") {
      const s = spec.find((x) => normalizeaza(x.label) === normalizeaza(a.name ?? a.code));
      sursa = s?.value ?? null;
    }
    const v = valoareAtribut(a, sursa);
    if (v != null) valori[a.code] = v;
    else if (oblig) {
      if (sursa != null && sursa !== "") nepotrivite.push(`${a.name ?? a.code} („${String(sursa).slice(0, 60)}”)`);
      else lipsa.push(a.name ?? a.code);
    }
  }
  return { valori, lipsa, nepotrivite };
}

/** Eanurile unui produs Altex, oricum ar veni (sir, lista, obiect). */
export function eanurileLor(v: unknown): string[] {
  const lista = Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v as Record<string, unknown>) : v == null ? [] : [v];
  return lista.map((x) => normalizeGtin(String(x ?? ""))).filter(Boolean);
}

/* ═══════════════════════════════════════════════════════════════════════════
   HOTARAREA
   ═══════════════════════════════════════════════════════════════════════════ */

export function articoleleAltex(
  p: ProdusDeMapat, ctx: ContextMapare, alegeri: AlegeriProdus = {},
): { articole: ArticolAltex[]; probleme: ProblemaAltex[] } {
  const probleme: ProblemaAltex[] = [];
  const err = (cod: string, mesaj: string, combinatie?: string) => probleme.push({ nivel: "eroare", cod, mesaj, combinatie });
  const nume = (p.name ?? "").replace(/\s+/g, " ").trim();

  const harta: CategorieMapata | undefined = p.category ? ctx.config.harta_categorii[p.category] : undefined;
  const categorieId = Number(alegeri.categorie_id ?? harta?.categorie_id ?? 0);
  const setId = Number(alegeri.set_atribute_id ?? harta?.set_atribute_id ?? 0);
  if (p.is_bundle) {
    err("pachet", "Pachetele (produse compuse din alte produse) nu pleacă pe Altex: stocul lor atârnă de componente, iar Altex cere un EAN propriu pentru fiecare produs.");
  }
  if (!categorieId || !setId) err("fara-categorie", `Categoria „${p.category ?? "fără categorie"}” nu e asociată cu o categorie Altex. Asociaz-o în fila Categorii.`);
  if (!nume) err("fara-nume", "Produsul nu are nume.");
  const poze = pozeAltex(p.images);
  if (poze.length === 0) err("fara-imagine", "Produsul nu are nicio imagine cu adresă publică https.");
  const descriere = descriereAltex(p);
  if (textVizibil(descriere).length < LIMITE_ALTEX.descriereMinim) {
    err("descriere-scurta", "Altex cere o descriere de cel puțin 50 de caractere. Completează descrierea sau specificațiile.");
  }
  if (pretulDinCatalogMinte(p)) err("pret-care-minte", "Prețul din catalog nu este cel plătit de client (personalizare). Produsul nu pleacă pe Altex.");

  let valoriAtribute: Record<string, unknown> = {};
  if (setId) {
    if (!ctx.atributeSet) err("atribute-necitite", "Atributele setului Altex nu s-au citit încă. Deschide fila Categorii și reîncarcă.");
    else {
      const a = atributeleProdusului(p, setId, ctx.atributeSet, alegeri.atribute ?? {});
      valoriAtribute = a.valori;
      for (const l of a.lipsa) err("atribut-lipsa", `Lipsește atributul obligatoriu „${l}”. Completează-l în fișa Altex a produsului.`);
      for (const n of a.nepotrivite) err("atribut-nepotrivit", `Valoarea pentru ${n} nu e în lista Altex. Alege una din listă.`);
    }
  }
  if (probleme.some((x) => x.nivel === "eroare")) return { articole: [], probleme };

  const tva = ctx.config.tva ?? cotaTva(ctx.magazin);
  const siguranta = ctx.config.safety_stock ?? 0;
  const adresa = ctx.adresaProdus?.(p) ?? null;
  const pretBaza = Number(p.price) || 0;
  const taiatBaza = Number(p.compare_at_price) > 0 ? Number(p.compare_at_price) : null;
  const eanProdus = eanBun(((p.page_sections as { google?: { gtin?: string } } | null)?.google?.gtin));
  const variante = parseVariants(p.page_sections);
  const combinatii = combinatiiActiveUnice(variante);

  const construieste = (combo: VariantCombo | null): ArticolAltex | null => {
    const titlu = combo?.title ?? "";
    const ean = combo ? eanBun(combo.gtin) ?? (combinatii.length === 1 ? eanProdus : null) : eanProdus;
    if (!ean) {
      err("fara-ean", combo
        ? `Varianta „${titlu}” n-are cod EAN valid. Altex cere EAN la fiecare produs, iar variantele pleacă separat.`
        : "Produsul n-are cod EAN valid (câmpul GTIN din fișa produsului). Altex cere EAN la fiecare produs.", titlu || undefined);
      return null;
    }
    const preturi = preturilePentruFeed(
      combo ? comboUnitPrice(combo, pretBaza) : pretBaza,
      combo ? comboCompareAtPrice(combo, taiatBaza) : taiatBaza,
      ctx.config.strategie_pret, ctx.magazin, null,
    );
    /* Pretul de VANZARE (cel redus, cand exista pret taiat): acela il plateste clientul. Vezi antetul, „FARA PROMOTII”. */
    const vanzare = preturi.pretRedus ?? preturi.pret;
    if (!(vanzare > 0)) { err("pret-zero", `Prețul pentru Altex ajunge 0${titlu ? ` (${titlu})` : ""}.`, titlu || undefined); return null; }
    const minim = rotunjeste2(Math.min(vanzare, vanzare * (1 - (ctx.config.marja_minima ?? 0) / 100)));
    const d = disponibilitate({ tineEvidenta: !!p.track_inventory, stoc: combo ? comboStock(combo) ?? p.stock_quantity : p.stock_quantity, siguranta });
    /* Stocul neurmarit pleaca `STOC_NELIMITAT` (ca la Trendyol): Altex cere un numar. Cel urmarit pleaca cat e. */
    const stoc = d.cantitate == null ? (d.disponibil ? STOC_NELIMITAT : 0) : Math.max(0, Math.min(99_999, d.cantitate));
    const cod = idArticolOkazii(p.id, combo);
    const oferta: Record<string, unknown> = {
      seller_product_code: cod,
      ...(adresa ? { seller_product_url: adresa } : {}),
      status: 1,
      price: vanzare,
      selling_price: vanzare,
      min_selling_price: minim,
      min_delivery_interval: ctx.config.livrare_min,
      max_delivery_interval: ctx.config.livrare_max,
      vat: tva,
      ...(ctx.config.maxim_pe_comanda ? { max_products_on_order: ctx.config.maxim_pe_comanda } : {}),
      stock: stoc,
    };
    const imagineCombo = combo ? adresaPublicaImagine((combo.image ?? "").trim()) : "";
    const pozeCombo = /^https:\/\//i.test(imagineCombo) ? [imagineCombo, ...poze.filter((u) => u !== imagineCombo)] : poze;
    const continut = {
      name: combo ? `${nume} - ${titlu}`.slice(0, 255) : nume.slice(0, 255),
      description: descriere,
      attributes: valoriAtribute,
      images: imaginiAltex(pozeCombo),
    };
    const { stock: _s, ...ofertaFaraStoc } = oferta;
    void _s;
    return {
      cod, productId: p.id, combinatie: titlu, ean, categorieId, setId,
      produs: { attribute_set_id: setId, category_id: categorieId, category_ids: [categorieId], ean, ...continut, offer: oferta },
      oferta, stoc, pret: vanzare,
      amprentaContinut: amprenta(continut),
      amprentaOferta: amprenta(ofertaFaraStoc),
    };
  };

  const articole: ArticolAltex[] = [];
  if (!variante || combinatii.length === 0) {
    const a = construieste(null);
    if (a) articole.push(a);
  } else {
    const eanuri = new Set<string>();
    for (const combo of combinatii) {
      const a = construieste(combo);
      if (!a) continue;
      if (eanuri.has(a.ean)) { err("ean-duplicat", `Mai multe variante au același EAN (${a.ean}); Altex nu primește EAN-uri duplicate.`, a.combinatie); continue; }
      eanuri.add(a.ean);
      articole.push(a);
    }
  }
  if (articole.some((a) => a.cod.length > LIMITE_ALTEX.codVanzator)) {
    return { articole: [], probleme: [...probleme, { nivel: "eroare", cod: "cod-lung", mesaj: "Codul vânzătorului depășește 50 de caractere." }] };
  }
  return { articole, probleme };
}
