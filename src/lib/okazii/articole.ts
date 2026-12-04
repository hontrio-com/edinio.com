/**
 * Un produs Edinio, dus la articolele din feedul Okazii, si la motivele pentru care unele nu pleaca.
 *
 * ═══ O SINGURA HOTARARE, CITITA DIN DOUA LOCURI ═══
 *
 * Feedul o APLICA si panoul o CITESTE („cate pleaca, si de ce nu pleaca restul”). Doua liste de reguli s-ar
 * departa la prima schimbare, iar panoul ar spune „143 eligibile” despre un feed care duce 138. Aceeasi lectie ca
 * la Pepita si la catalogul Meta.
 *
 * ⚠ Modulul e PUR: nicio citire din baza. Tot ce ii trebuie primeste, deci se poate proba.
 *
 * ═══ REGULILE LOR, CU SURSA ═══
 *
 *   UNIQUEID   cel mult 50 de caractere (manualul XML). Vezi `idArticolOkazii` pentru cum incape o varianta.
 *   TITLE      cel mult 80; peste 150 produsul nu se importa (manualul). Taiem la 80, pe cuvant.
 *              Sablonul din 2026 cere si „cel putin doua cuvinte” si sa nu fie identic cu descrierea.
 *   CATEGORY   categoria din magazinul TAU, cel mult 125; o asociezi cu catalogul lor in contul Okazii.
 *   DESCRIPTION intre CDATA; „trebuie sa contina caracteristicile produsului si nu poate fi identica cu titlul”.
 *   PRICE      cu zecimale. DISCOUNT_PRICE e luat in seama numai cand e mai mic decat PRICE.
 *   AMOUNT     1-100 in manualul XML, 1-999 in sablonul XLS 2026. Plafonul e in configurare (100 implicit).
 *              Cantitatea 0 „nu e validata”: produsul fara stoc LIPSESTE din feed, iar optiunea lor „Elimina din
 *              Okazii produsele care nu apar in feed” il inchide.
 *   PHOTOS     adrese complete; pozele sub 200x200 px nu se afiseaza.
 *   GTIN       EAN sau ISBN, 13 cifre.
 */

import { adresaPublicaImagine } from "@/lib/trendyol/mapping";
import { isValidGtin, normalizeGtin } from "@/lib/gtin";
import { pretulDinCatalogMinte } from "@/lib/customization/pretul-din-catalog-minte";
import {
  combinatiiActiveUnice, comboCompareAtPrice, comboStock, comboUnitPrice, parseVariants, type VariantCombo,
} from "@/lib/storefront/variants";
import { descriereaPentruEmag } from "@/lib/emag/descriere";
import { amprentaCombinatie } from "@/lib/pepita/identitate";
import { preturilePentruFeed, type RegimTvaMagazin } from "@/lib/pepita/pret";
import { disponibilitate } from "@/lib/pepita/stoc";
import type { CategoriePepita } from "@/lib/pepita/categorii";
import { LIMITE_OKAZII, type OkaziiConfig } from "./types";

/* ═══════════════════════════════════════════════════════════════════════════
   FORMELE
   ═══════════════════════════════════════════════════════════════════════════ */

export interface ArticolOkazii {
  /** `<UNIQUEID>`: drumul inapoi de la o comanda la produsul (si varianta) vanduta. */
  id: string;
  productId: string;
  /** Titlul combinatiei, sau '' la produsul simplu. Nu pleaca in feed. */
  combinatie: string;
  titlu: string;
  categorie: string;
  /** HTML curatat (fara atribute, fara script), pus in CDATA. */
  descriere: string;
  pret: number;
  pretRedus: number | null;
  moneda: "RON" | "EUR";
  cantitate: number;
  brand?: string;
  gtin?: string;
  /** Codul producatorului (`<SKU>` la ei e „codul unic de identificare al produsului oferit de producator”). */
  mpn?: string;
  poze: string[];
}

export type NivelProblema = "eroare" | "avertisment" | "info";

export interface ProblemaOkazii {
  nivel: NivelProblema;
  cod: string;
  /** Text pentru comerciant, cu diacritice. */
  mesaj: string;
  combinatie?: string;
}

export interface RezultatArticole {
  articole: ArticolOkazii[];
  probleme: ProblemaOkazii[];
}

/** Randul de produs, cu tot ce citeste hotararea. */
export interface ProdusOkazii {
  id: string;
  name: string;
  description: string | null;
  price: number | string | null;
  compare_at_price: number | string | null;
  sku: string | null;
  images: unknown;
  category: string | null;
  track_inventory: boolean;
  stock_quantity: number | null;
  page_sections?: unknown;
  is_bundle?: boolean;
  /** Verdictul componentelor, pentru pachete. Il socoteste apelantul. */
  pachetDisponibil?: boolean;
}

export interface ContextArticoleOkazii {
  config: Pick<OkaziiConfig, "strategie_pret" | "safety_stock" | "cantitate_maxima">;
  magazin: RegimTvaMagazin;
  /** Moneda magazinului. Okazii primeste numai RON sau EUR. */
  moneda: string;
  /** Calea categoriei, de la parinte la copil. O da apelantul, care are arborele. */
  caleCategorie: (nume: string | null) => CategoriePepita[];
  /** Stocul de siguranta propriu al produsului, daca are unul. */
  safetyStock?: number;
}

/* ═══════════════════════════════════════════════════════════════════════════
   IDENTITATEA: CUM INCAPE O VARIANTA IN 50 DE CARACTERE
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * `<UNIQUEID>` al unui articol.
 *
 * ⚠ NU E `idArticol` de la Pepita. Acela da `<uuid>--<16 hex>`, adica 54 de caractere, iar Okazii primeste cel mult
 * 50. Aici uuid-ul pierde cratimele: produsul simplu ramane uuid-ul intreg (36), varianta e
 * `<32 hex>-<16 hex>` (49). Drumul inapoi e `desfaIdArticolOkazii`.
 *
 * ⚠ IDENTITATEA VARIANTEI e `uid`-ul combinatiei (stabil la redenumire, scris din 08.09.2026) sau, pentru
 * combinatiile mai vechi, amprenta titlului: aceeasi regula ca la Pepita, deci aceeasi varianta are aceeasi
 * identitate peste tot.
 */
export function identitateCombinatie(combo: { title: string; uid?: string }): string {
  return combo.uid && /^[0-9a-f]{16}$/.test(combo.uid) ? combo.uid : amprentaCombinatie(combo.title);
}

export function idArticolOkazii(productId: string, combo: { title: string; uid?: string } | null): string {
  if (!combo) return productId.toLowerCase();
  return `${productId.toLowerCase().replace(/-/g, "")}-${identitateCombinatie(combo)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Produsul (cu cratime) si identitatea variantei, din `<UNIQUEID>`, sau `null` daca nu e unul de-al nostru. */
export function desfaIdArticolOkazii(brut: unknown): { productId: string; identitate: string | null } | null {
  const s = typeof brut === "string" ? brut.trim().toLowerCase() : "";
  if (UUID.test(s)) return { productId: s, identitate: null };
  const m = s.match(/^([0-9a-f]{32})-([0-9a-f]{16})$/);
  if (!m) return null;
  const h = m[1];
  const productId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return { productId, identitate: m[2] };
}

/* ═══════════════════════════════════════════════════════════════════════════
   AJUTOARE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Taie la `max` caractere, pe granita unui cuvant cand se poate. Fara puncte de suspensie. */
export function taiePeCuvant(text: string, max: number): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const bucata = t.slice(0, max);
  const spatiu = bucata.lastIndexOf(" ");
  return (spatiu >= Math.floor(max * 0.6) ? bucata.slice(0, spatiu) : bucata).trim();
}

/**
 * Titlul pentru Okazii: numele produsului si, la variante, combinatia.
 *
 * ⚠ LA VARIANTE SE SCURTEAZA NUMELE, nu combinatia. Taiat la 80 la coada, „Tricou bumbac organic cu imprimeu ... - M”
 * si „... - L” ar fi iesit cu ACELASI titlu, iar cumparatorul n-ar mai fi stiut ce marime alege.
 */
export function titluOkazii(nume: string, combinatie: string): string {
  const baza = (nume ?? "").replace(/\s+/g, " ").trim();
  const coada = (combinatie ?? "").replace(/\s+/g, " ").trim();
  if (!coada) return taiePeCuvant(baza, LIMITE_OKAZII.titlu);
  const sufix = ` - ${coada}`;
  if (baza.length + sufix.length <= LIMITE_OKAZII.titlu) return `${baza}${sufix}`;
  const loc = LIMITE_OKAZII.titlu - sufix.length;
  if (loc < 10) return taiePeCuvant(`${baza}${sufix}`, LIMITE_OKAZII.titlu);
  return `${taiePeCuvant(baza, loc)}${sufix}`;
}

/** Textul fara marcaj, pentru comparatii („titlul nu poate fi identic cu descrierea”). */
function faraMarcaj(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Adresele de poza folosibile: absolute, https, fara dubluri. */
export function pozeOkazii(images: unknown): string[] {
  const brute = Array.isArray(images) ? images : [];
  const vazute = new Set<string>();
  const out: string[] = [];
  for (const x of brute) {
    const u = adresaPublicaImagine(String(x ?? "").trim());
    /* ⚠ Okazii isi aduce singur pozele de la adresa data: una relativa, `data:` sau `blob:` nu se deschide. */
    if (!/^https:\/\//i.test(u) || vazute.has(u)) continue;
    vazute.add(u);
    out.push(u);
  }
  return out;
}

/**
 * GTIN-ul in forma ceruta de ei: 13 cifre.
 *
 * ⚠ UPC-ul de 12 cifre devine EAN-13 cu un zero in fata (acelasi cod, aceeasi cifra de control). EAN-8 si GTIN-14
 * nu au o forma de 13 cifre si nu se trimit: un cod schimbat ar identifica alt produs.
 */
export function gtinOkazii(brut: unknown): { gtin?: string; problema?: string } {
  const s = normalizeGtin(typeof brut === "string" ? brut : brut == null ? "" : String(brut));
  if (!s) return {};
  if (!isValidGtin(s)) return { problema: `Codul „${s}” nu este un EAN valid (cifra de control nu se potrivește).` };
  if (s.length === 13) return { gtin: s };
  if (s.length === 12) return { gtin: `0${s}` };
  return { problema: `Codul „${s}” are ${s.length} cifre, iar Okazii primește numai coduri EAN de 13 cifre.` };
}

/** Specificatiile produsului (`page_sections.specifications`, `{label, value}`). */
function specificatii(p: ProdusOkazii): { label: string; value: string }[] {
  const s = (p.page_sections as { specifications?: unknown } | null)?.specifications;
  if (!Array.isArray(s)) return [];
  return s
    .map((x) => ({ label: String((x as { label?: unknown })?.label ?? "").trim(), value: String((x as { value?: unknown })?.value ?? "").trim() }))
    .filter((x) => x.label && x.value);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Plafonul descrierii. Okazii nu da unul; il punem ca un catalog mare sa nu treaca de cei 30 MB ai fisierului. */
const DESCRIERE_MAXIM = 20_000;

/**
 * Descrierea: HTML-ul produsului, curatat ca pentru eMAG (fara atribute, fara script, numai marcaje de text), plus
 * specificatiile cand descrierea lipseste sau e chiar titlul.
 */
export function descriereOkazii(p: ProdusOkazii, titlu: string): string {
  const curata = descriereaPentruEmag(p.description) ?? "";
  const spec = specificatii(p);
  const lista = spec.length
    ? `<ul>${spec.slice(0, 40).map((s) => `<li><strong>${escapeHtml(s.label)}:</strong> ${escapeHtml(s.value)}</li>`).join("")}</ul>`
    : "";
  const textCurat = faraMarcaj(curata);
  const doarTitlul = textCurat === "" || textCurat === titlu.trim().toLowerCase();
  const corp = doarTitlul ? lista : curata;
  if (!corp) return "";
  return corp.length > DESCRIERE_MAXIM ? corp.slice(0, DESCRIERE_MAXIM) : corp;
}

function eroare(cod: string, mesaj: string, combinatie?: string): ProblemaOkazii {
  return { nivel: "eroare", cod, mesaj, combinatie };
}
function avertisment(cod: string, mesaj: string, combinatie?: string): ProblemaOkazii {
  return { nivel: "avertisment", cod, mesaj, combinatie };
}
function info(cod: string, mesaj: string, combinatie?: string): ProblemaOkazii {
  return { nivel: "info", cod, mesaj, combinatie };
}

function numarPozitiv(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   HOTARAREA
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Articolele produsului si problemele lui.
 *
 * ⚠ O EROARE OPRESTE PRODUSUL (sau varianta), un avertisment nu. Se opreste numai ce Okazii refuza dupa
 * documentatia lor (titlu, categorie, descriere, poza, pret lipsa) sau ce ar duce la o vanzare pe care
 * comerciantul n-o poate onora (pret care minte, fara stoc).
 */
export function articoleleOkazii(p: ProdusOkazii, ctx: ContextArticoleOkazii): RezultatArticole {
  const probleme: ProblemaOkazii[] = [];
  const nume = (p.name ?? "").replace(/\s+/g, " ").trim();
  const moneda = (ctx.moneda ?? "").trim().toUpperCase();
  const pozeProdus = pozeOkazii(p.images).slice(0, LIMITE_OKAZII.pozeMaxim);
  const cale = ctx.caleCategorie(p.category);
  const categorie = taiePeCuvant(cale.map((c) => c.nume).join(" > "), LIMITE_OKAZII.categorie) || "Fără categorie";

  if (moneda !== "RON" && moneda !== "EUR") {
    probleme.push(eroare("moneda", `Okazii primește prețuri numai în RON sau EUR, iar magazinul lucrează în ${moneda || "altă monedă"}.`));
  }
  if (!nume) probleme.push(eroare("fara-nume", "Produsul nu are nume."));
  if (nume && nume.split(" ").filter(Boolean).length < 2) {
    probleme.push(avertisment("titlu-un-cuvant", "Okazii cere ca titlul să aibă cel puțin două cuvinte. Completează numele produsului."));
  }
  if (nume.length > LIMITE_OKAZII.titlu) {
    probleme.push(info("titlu-taiat", `Numele are ${nume.length} caractere; pe Okazii titlul se taie la ${LIMITE_OKAZII.titlu}.`));
  }
  if (cale.length === 0) {
    probleme.push(avertisment("fara-categorie", "Produsul nu are categorie. Pleacă în „Fără categorie”, pe care o asociezi în contul Okazii."));
  }
  if (pozeProdus.length === 0) {
    probleme.push(eroare("fara-imagine", "Produsul nu are nicio imagine cu adresă publică https. Okazii nu afișează produsele fără fotografii."));
  }
  if (pretulDinCatalogMinte(p)) {
    probleme.push(eroare(
      "pret-care-minte",
      "Prețul din catalog nu este cel plătit de client: personalizarea schimbă suma finală. Produsul nu pleacă pe Okazii.",
    ));
  }

  const google = ((p.page_sections as { google?: { brand?: string; gtin?: string; mpn?: string } } | null)?.google) ?? {};
  const brand = taiePeCuvant(String(google.brand ?? "").trim(), LIMITE_OKAZII.brand) || undefined;
  if (!brand) probleme.push(avertisment("fara-brand", "Produsul nu are marcă. Pe Okazii marca ajută la căutare și la filtre."));
  const mpn = String(google.mpn ?? "").trim().slice(0, LIMITE_OKAZII.sku) || undefined;
  const gtinProdus = gtinOkazii(google.gtin);
  if (gtinProdus.problema) probleme.push(avertisment("ean-nevalid", `${gtinProdus.problema} Nu se trimite.`));

  const siguranta = ctx.safetyStock ?? ctx.config.safety_stock ?? 0;
  const plafon = Math.max(1, Math.floor(ctx.config.cantitate_maxima || 100));

  /** Cantitatea trimisa, sau `null` cand nu e nimic de vandut (articolul nu pleaca). */
  const cantitateaDeTrimis = (stoc: number | null | undefined, impus?: boolean): number | null => {
    const d = disponibilitate({ tineEvidenta: !!p.track_inventory, stoc, siguranta, disponibilImpus: impus });
    if (!d.disponibil) return null;
    if (d.cantitate == null) return plafon;
    return d.cantitate > 0 ? Math.min(d.cantitate, plafon) : null;
  };

  const variante = parseVariants(p.page_sections);
  const combinatii = combinatiiActiveUnice(variante);
  const pretBaza = Number(p.price) || 0;
  const pretTaiatBaza = numarPozitiv(p.compare_at_price);
  const monedaFeed: "RON" | "EUR" = moneda === "EUR" ? "EUR" : "RON";

  const opritDinCapul = probleme.some((x) => x.nivel === "eroare");

  if (!variante || combinatii.length === 0) {
    const preturi = preturilePentruFeed(pretBaza, pretTaiatBaza, ctx.config.strategie_pret, ctx.magazin, null);
    if (preturi.pret <= 0) probleme.push(eroare("pret-zero", "Prețul pentru Okazii este 0."));
    const titlu = titluOkazii(nume, "");
    const descriere = descriereOkazii(p, titlu);
    if (!descriere) {
      probleme.push(eroare("fara-descriere", "Produsul nu are descriere și nici specificații. Okazii cere caracteristicile produsului în descriere."));
    }
    const cantitate = cantitateaDeTrimis(p.stock_quantity, p.is_bundle ? p.pachetDisponibil !== false : undefined);
    if (cantitate == null) probleme.push(info("fara-stoc", "Nu are stoc disponibil, deci nu apare în feed până revine pe stoc."));
    if (opritDinCapul || probleme.some((x) => x.nivel === "eroare") || cantitate == null) return { articole: [], probleme };
    return {
      articole: [{
        id: idArticolOkazii(p.id, null),
        productId: p.id,
        combinatie: "",
        titlu,
        categorie,
        descriere,
        pret: preturi.pret,
        pretRedus: preturi.pretRedus,
        moneda: monedaFeed,
        cantitate,
        brand,
        gtin: gtinProdus.gtin,
        mpn,
        poze: pozeProdus,
      }],
      probleme,
    };
  }

  /* ⚠ APLATIZARE: fiecare combinatie e un articol de sine statator, cu `<UNIQUEID>`-ul ei. */
  const articole: ArticolOkazii[] = [];
  const iduri = new Map<string, string>();
  const eanuri = new Map<string, string>();

  for (const combo of combinatii as VariantCombo[]) {
    const titluCombo = combo.title;
    const id = idArticolOkazii(p.id, combo);
    const deja = iduri.get(id);
    if (deja !== undefined) {
      probleme.push(eroare("combinatii-cu-acelasi-cod", `Variantele „${deja}” și „${titluCombo}” ajung la același identificator. Redenumește una dintre ele.`, titluCombo));
      continue;
    }
    iduri.set(id, titluCombo);

    const preturi = preturilePentruFeed(
      comboUnitPrice(combo, pretBaza), comboCompareAtPrice(combo, pretTaiatBaza), ctx.config.strategie_pret, ctx.magazin, null,
    );
    if (preturi.pret <= 0) {
      probleme.push(eroare("pret-zero", `Varianta „${titluCombo}” ajunge la prețul 0.`, titluCombo));
      continue;
    }
    const cantitate = cantitateaDeTrimis(comboStock(combo) ?? p.stock_quantity);
    if (cantitate == null) {
      probleme.push(info("fara-stoc", `Varianta „${titluCombo}” nu are stoc, deci nu apare în feed până revine.`, titluCombo));
      continue;
    }

    const gtinCombo = combo.gtin ? gtinOkazii(combo.gtin) : gtinProdus;
    if (combo.gtin && gtinCombo.problema) probleme.push(avertisment("ean-nevalid", `${gtinCombo.problema} (varianta „${titluCombo}”)`, titluCombo));
    const gtin = gtinCombo.gtin;
    if (gtin) {
      const alta = eanuri.get(gtin);
      if (alta !== undefined && alta !== titluCombo) eanuri.set(gtin, "__duplicat__");
      else if (alta === undefined) eanuri.set(gtin, titluCombo);
    }

    const pozaCombo = adresaPublicaImagine((combo.image ?? "").trim());
    const poze = /^https:\/\//i.test(pozaCombo)
      ? [pozaCombo, ...pozeProdus.filter((u) => u !== pozaCombo)].slice(0, LIMITE_OKAZII.pozeMaxim)
      : pozeProdus;
    const titlu = titluOkazii(nume, titluCombo);
    const descriere = descriereOkazii(p, titlu);
    if (!descriere) {
      probleme.push(eroare("fara-descriere", "Produsul nu are descriere și nici specificații. Okazii cere caracteristicile produsului în descriere."));
      break;
    }

    articole.push({
      id, productId: p.id, combinatie: titluCombo, titlu, categorie, descriere,
      pret: preturi.pret, pretRedus: preturi.pretRedus, moneda: monedaFeed, cantitate,
      brand, gtin, mpn, poze,
    });
  }

  /* ⚠ Acelasi EAN pe doua variante: se trimit amandoua FARA cod. Un cod identifica un articol anume, nu o familie. */
  for (const a of articole) {
    if (a.gtin && eanuri.get(a.gtin) === "__duplicat__") {
      probleme.push(avertisment("ean-duplicat", `Mai multe variante au același cod EAN (${a.gtin}); codul nu se trimite pentru ele.`, a.combinatie));
      a.gtin = undefined;
    }
  }

  if (opritDinCapul || probleme.some((x) => x.nivel === "eroare" && !x.combinatie)) return { articole: [], probleme };
  return { articole, probleme };
}
