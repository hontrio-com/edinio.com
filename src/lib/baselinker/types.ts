/**
 * Tipurile integrarii BaseLinker (Base).
 *
 * ═══ SURSA (citita 04.12.2026) ═══
 *
 * `https://api.baselinker.com/` (API-ul cu token, „last updated 2026-12-02”): un singur capat,
 * `POST https://api.baselinker.com/connector.php`, cu antetul `X-BLToken` si doua campuri de formular, `method` si
 * `parameters` (JSON). Limita: 100 de cereri pe minut. Masurat pe viu, fara cont: orice eroare vine cu HTTP 200 si
 * `{"status":"ERROR","error_code":"ERROR_BAD_TOKEN","error_message":"Invalid user token"}`.
 */

/** Ce face Edinio cu o stare BaseLinker (starile lor le defineste comerciantul, deci harta e a lui). */
export type TintaStare = "confirmed" | "processing" | "shipped" | "delivered" | "cancelled";

export interface BaseLinkerConfig {
  connected: boolean;
  /** ⚠ Secret: criptat in repaus, nu coboara niciodata in browser. */
  token?: string;
  /** Amprenta tokenului: garda „un cont, un magazin”. */
  token_amprenta?: string;
  needs_reconnect?: boolean;
  conectat_la?: string;

  /** Catalogul (inventory) si depozitul din care se citeste stocul (`bl_123`). */
  inventory_id?: number;
  depozit?: string;
  /**
   * Id-ul INTERN al aceluiasi depozit (`internal_warehouse_id`), pus pe liniile legate din `addOrder`: comanda scade
   * stocul exact din depozitul pe care il citim. Fara el, BaseLinker alege depozitul dupa sursa comenzii, iar o
   * scadere facuta in alt depozit decat cel citit ar fi „inviat” bucata vanduta in Edinio.
   */
  depozit_intern?: number;
  /** Sursa comenzilor trimise (o sursa „personal” din contul lor); lipsa = sursa implicita. */
  sursa_id?: number;
  /** Starea in care intra comanda trimisa, si cea in care o muta „Anuleaza in BaseLinker”. */
  status_nou_id?: number;
  status_anulare_id?: number;
  /** Starea BaseLinker (id) -> ce inseamna in Edinio. Ce lipseste nu muta nimic. */
  harta_stari: Record<string, TintaStare>;
  /** Numele starilor lor (id -> nume), citite la ultima salvare a setarilor: pagina comenzii le arata fara cerere. */
  nume_stari?: Record<string, string>;
  /** Rezultatul ultimei legari a produselor. */
  legare_raport?: { legate: number; ambigue: number; nepotrivite: number; faraCod: number; produseLaEi: number; complet: boolean } | null;

  /** Comenzile vitrinei pleaca in BaseLinker (stampila la plasare). */
  comenzi_active: boolean;
  /** Contul lor a refuzat liniile cu pret negativ: reducerile pleaca topite in preturi (`OptiuniComanda`). */
  reduceri_in_preturi?: boolean;
  /** Stocul produselor legate urmeaza catalogul BaseLinker. */
  stoc_activ: boolean;

  /** Marcajele. */
  jurnal_ultimul_id?: number;
  stoc_citit_la?: string;
  legare_la?: string;
  comenzi_eroare?: string | null;
  stoc_eroare?: string | null;
  /** Anuntul despre tokenul refuzat s-a dat (o data pe deconectare). */
  token_refuzat_la?: string | null;
  /** Siguranta de masa: o citire care ar fi golit o mare parte din stoc asteapta confirmarea omului. */
  stoc_de_confirmat?: { cate: number; la: string } | null;
  stoc_confirmat_pana?: string | null;
}

export const CONFIG_IMPLICIT_BASELINKER: BaseLinkerConfig = {
  connected: false,
  harta_stari: {},
  comenzi_active: false,
  stoc_activ: false,
};

/* ═══════════════════════════════════════════════════════════════════════════
   CE VINE DE LA EI
   ═══════════════════════════════════════════════════════════════════════════ */

export interface CatalogBL {
  inventory_id: number;
  name?: string;
  warehouses?: string[];
  default_warehouse?: string;
  price_groups?: number[];
  default_price_group?: number;
  reservations?: boolean;
  is_default?: boolean;
}

export interface DepozitBL {
  warehouse_type?: string;
  warehouse_id: number;
  internal_warehouse_id?: number;
  name?: string;
  is_default?: boolean;
  stock_edition?: boolean;
}

export interface StareBL {
  id: number;
  name?: string;
  name_for_customer?: string;
  color?: string;
  group_id?: number;
  is_primary?: number;
}

/** `getOrderSources`: grupate pe fel; cheia e id-ul sursei, valoarea numele. */
export type SurseBL = Record<string, Record<string, string>>;

export interface ProdusListaBL {
  id: number;
  parent_id?: number;
  ean?: string;
  sku?: string;
  name?: string;
  prices?: Record<string, number>;
  stock?: Record<string, number>;
}

export interface StocProdusBL {
  product_id: number;
  stock?: Record<string, number>;
  reservations?: Record<string, number>;
  variants?: Record<string, Record<string, number>>;
  variant_reservations?: Record<string, Record<string, number>>;
}

export interface LinieComandaBL {
  storage?: string;
  storage_id?: number;
  order_product_id?: number;
  product_id?: string;
  variant_id?: number | string;
  name?: string;
  sku?: string;
  ean?: string;
  price_brutto?: number;
  tax_rate?: number;
  quantity?: number;
}

export interface ComandaBL {
  order_id: number;
  order_status_id?: number;
  order_source?: string;
  order_source_id?: number;
  date_add?: number;
  date_confirmed?: number;
  email?: string;
  phone?: string;
  payment_done?: number;
  currency?: string;
  delivery_package_module?: string;
  delivery_package_nr?: string;
  confirmed?: boolean;
  extra_field_1?: string;
  extra_field_2?: string;
  products?: LinieComandaBL[];
}

export interface ColetBL {
  package_id?: number;
  courier_package_nr?: string;
  courier_code?: string;
  courier_other_name?: string;
  tracking_status?: number;
  tracking_url?: string;
  /** 0 standard, 1 retur, 2 trimis la punct, 3 retur trimis la punct. */
  package_type?: number;
  is_return?: boolean;
}

export interface FacturaBL {
  invoice_id: number;
  order_id?: number;
  type?: string;
  number?: string;
  total_price_brutto?: number;
  currency?: string;
}

export interface EvenimentJurnalBL {
  id?: number;
  log_id?: number;
  log_type?: number;
  order_id?: number;
  object_id?: number;
  date?: number;
}

/**
 * Tipurile din jurnal care ne intereseaza: stergere (comanda, factura sau bon), factura, colet creat, colet sters,
 * schimbarea starii. Jurnalul e al CONTULUI intreg (si comenzile marketplace-urilor lor), deci se pastreaza numai
 * comenzile noastre.
 */
export const JURNAL_TIPURI = { stergere: 4, factura: 7, colet: 9, coletSters: 10, stare: 18 } as const;

export const LIMITE_BASELINKER = {
  /** Cereri pe minut, la ei. Tinem o rezerva: ecranele omului mai cer si ele. */
  cereriPeMinut: 100,
  cereriPeMinutNoi: 80,
  /** `getInventoryProductsList` / `getInventoryProductsStock`: 1000 pe pagina. */
  pePagina: 1000,
  /** Lungimile din `addOrder`. */
  metodaPlata: 30,
  metodaLivrare: 30,
  comentariiClient: 510,
  comentariiVanzator: 200,
  campExtra: 50,
} as const;
