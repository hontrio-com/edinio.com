/*
  Datele paginii de Produse: un rand din `products` adus la forma pe care o deseneaza lista, si ce
  se intampla cu lista cand omul schimba ceva pe produsele alese, inainte sa raspunda serverul.

  ⚠ Modul PUR, fara „use client": il citesc si pagina de pe server (care aduce randurile la forma
  listei), si piesele din browser. Nimic de aici nu citeste si nu scrie in baza.

  Schimbarea listei la o apasare (`aplicaSchimbarea`) sta aici, nu in componenta, ca sa poata fi
  probata: numarul de pe o fila trebuie sa ramana numarul produselor din lista ei si in clipa
  dintre apasare si raspuns.
*/

import type { TonEticheta } from "@/components/ui/eticheta-stare";
import { primaImagine } from "@/lib/parteneri/hontrio";
import { pretVechiDeTaiat } from "@/lib/products/compare-at";
import type { FiltreProduse } from "@/lib/dashboard/produse-filtre";

/**
 * Coloanele din `products` pe care le citeste `produsDinRand`.
 *
 * ⚠ Brandul vine singur din `page_sections` (calea JSON), nu tot campul: `page_sections` are toata
 * pagina produsului, zeci de kB pe rand.
 */
export const COLOANE_PRODUS =
  "id, name, sku, price, compare_at_price, images, category, is_active, is_featured, track_inventory, stock_quantity, brand:page_sections->google->>brand";

/** Cum sta produsul cu stocul. `bucati` e `null` cand magazinul nu ii tine socoteala. */
export type StocProdus =
  | { fel: "nelimitat"; bucati: null }
  | { fel: "in"; bucati: number }
  | { fel: "epuizat"; bucati: number };

export interface ProdusLista {
  id: string;
  nume: string;
  sku: string | null;
  brand: string | null;
  categorie: string | null;
  poza: string | null;
  pret: number;
  /** Pretul vechi, de aratat taiat: doar cand e STRICT peste pretul de acum (`compare-at.ts`). */
  pretVechi: number | null;
  activ: boolean;
  recomandat: boolean;
  stoc: StocProdus;
}

/** Numele celor doua stari, cu tonul punctului de langa ele. */
export const STARI_PRODUS: Record<"active" | "inactive", { eticheta: string; ton: TonEticheta }> = {
  active: { eticheta: "Activ", ton: "bun" },
  inactive: { eticheta: "Inactiv", ton: "neutru" },
};

/** Filele listei: toate, apoi cele doua stari. */
export const FILE_PRODUSE: readonly { cheie: FiltreProduse["stare"]; eticheta: string }[] = [
  { cheie: "all", eticheta: "Toate" },
  { cheie: "active", eticheta: "Active" },
  { cheie: "inactive", eticheta: "Inactive" },
];

export const NUME_PRODUSE = ["produs", "produse"] as const;

type Rand = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const numar = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Stocul unui produs, cu aceeasi regula ca filtrul „Epuizate" din SQL (`aplicaFiltreProduse`):
 * epuizat = tine socoteala stocului SI a ajuns la zero; `stock_quantity` gol inseamna zero. Un
 * produs care nu tine socoteala stocului nu e niciodata epuizat.
 */
export function stoculDinRand(r: Rand): StocProdus {
  if (r.track_inventory !== true) return { fel: "nelimitat", bucati: null };
  const bucati = Math.trunc(numar(r.stock_quantity));
  return bucati > 0 ? { fel: "in", bucati } : { fel: "epuizat", bucati };
}

/** Aduce un rand din `products` la forma pe care o deseneaza lista. */
export function produsDinRand(r: Rand): ProdusLista {
  const pret = numar(r.price);
  return {
    id: String(r.id),
    nume: text(r.name) ?? "Produs fără nume",
    sku: text(r.sku),
    brand: text(r.brand),
    categorie: text(r.category),
    /* `images` e `jsonb`: poate fi orice. Se ia prima adresa folosibila, nu primul element. */
    poza: primaImagine(r.images),
    pret,
    pretVechi: pretVechiDeTaiat(r.compare_at_price, pret),
    activ: r.is_active === true,
    recomandat: r.is_featured === true,
    stoc: stoculDinRand(r),
  };
}

/* ── Lista, intre apasare si raspunsul serverului ─────────────────────────── */

/** Ce tine lista pe ecran: pagina de produse si numerele din jurul ei. */
export interface StareLista {
  produse: ProdusLista[];
  /** Cate produse are magazinul: `active`, `inactive` si `epuizate`. */
  numarari: Record<string, number>;
  /** Toate produsele magazinului (fara pachete). */
  total: number;
  /** Cate produse are filtrul curent, pe toate paginile. */
  totalFiltru: number;
}

/**
 * Schimbarile al caror rezultat se stie dinainte: activ sau inactiv, recomandat, categoria si
 * brandul puse pe o valoare aleasa de om.
 *
 * ⚠ Pretul NU e aici (rotunjirea o face serverul), nici stergerea (dezactiveaza si pachetele care
 * contin produsele, deci lista de dupa nu e complet previzibila).
 */
export type SchimbareProduse =
  | { fel: "activ"; iduri: readonly string[]; valoare: boolean }
  | { fel: "recomandat"; iduri: readonly string[]; valoare: boolean }
  | { fel: "categorie"; iduri: readonly string[]; valoare: string | null }
  | { fel: "brand"; iduri: readonly string[]; valoare: string | null };

/**
 * Lista asa cum arata dupa `schimbare`, pana raspunde serverul.
 *
 * La activare si dezactivare se misca si numerele de pe file, iar pe o fila de stare produsul care
 * nu mai tine de ea pleaca din lista (fila „Active", un produs dezactivat). Celelalte schimbari se
 * vad pe rand si atat: daca filtrul de categorie sau de brand nu mai cuprinde produsul, il scoate
 * pagina adusa de server.
 *
 * ⚠ Se socotesc doar produsele de PE PAGINA: pentru o selectie de pe toate paginile nu stim in ce
 * stare era fiecare produs nevazut, deci lista nu ghiceste (vezi `ListaProduse`: acolo schimbarea
 * se arata abia la raspuns).
 */
export function aplicaSchimbarea(stare: StareLista, s: SchimbareProduse, filtruStare: FiltreProduse["stare"]): StareLista {
  const vizate = new Set(s.iduri);
  if (s.fel !== "activ") {
    return {
      ...stare,
      produse: stare.produse.map((p) => {
        if (!vizate.has(p.id)) return p;
        if (s.fel === "recomandat") return { ...p, recomandat: s.valoare };
        if (s.fel === "categorie") return { ...p, categorie: s.valoare };
        return { ...p, brand: s.valoare };
      }),
    };
  }

  /* Cate produse de pe pagina isi schimba cu adevarat starea: cele deja in starea ceruta nu misca niciun numar. */
  const schimbate = stare.produse.filter((p) => vizate.has(p.id) && p.activ !== s.valoare);
  if (schimbate.length === 0) return stare;
  const n = schimbate.length;
  const spre = s.valoare ? "active" : "inactive";
  const dinspre = s.valoare ? "inactive" : "active";
  const numarari = {
    ...stare.numarari,
    [spre]: (stare.numarari[spre] ?? 0) + n,
    [dinspre]: Math.max(0, (stare.numarari[dinspre] ?? 0) - n),
  };
  const idSchimbate = new Set(schimbate.map((p) => p.id));
  /* Pe o fila de stare, produsul trecut in cealalta stare nu mai tine de lista ei. */
  const pleaca = filtruStare !== "all" && filtruStare !== spre;
  return {
    ...stare,
    numarari,
    produse: pleaca
      ? stare.produse.filter((p) => !idSchimbate.has(p.id))
      : stare.produse.map((p) => (idSchimbate.has(p.id) ? { ...p, activ: s.valoare } : p)),
    totalFiltru: pleaca ? Math.max(0, stare.totalFiltru - n) : stare.totalFiltru,
  };
}

/* ── Limita de produse a planului ─────────────────────────────────────────── */

/** Limita de produse a magazinului. Un plan fara limita nu are una (`null`, la cine o primeste). */
export interface LimitaPlan {
  limita: number;
  /** Numele planului, cum il stie omul („Basic"); `null` la un magazin fara abonament si in testarea gratuita. */
  plan: string | null;
  /** Testarea gratuita: limita e a planului Basic, iar nota vorbeste de testare (vezi `limitaDeProduse`). */
  testare?: boolean;
}

/** La limita, aproape de ea (de la 90%), sau departe. Fara limita, mereu departe. */
export function stareaLimitei(total: number, limita: LimitaPlan | null): "atinsa" | "aproape" | "departe" {
  if (!limita) return "departe";
  if (total >= limita.limita) return "atinsa";
  return total >= Math.floor(limita.limita * 0.9) ? "aproape" : "departe";
}
