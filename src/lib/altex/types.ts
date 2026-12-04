/**
 * Tipurile integrarii Altex Marketplace.
 *
 * ═══ SURSA (citita 04.12.2026) ═══
 *
 * Specificatia Swagger 2.0 din pagina `https://marketplace.altex.ro/api_doc/v2.0` (blocul `swagger-data`), titlul
 * „Altex Marketplace API allows vendors to publish offers and add new products on Altex website”. Masurat pe viu,
 * fara chei: orice cerere neautentificata raspunde `401 {"message":["Access Denied."],"status":"error","data":[]}`,
 * o cale necunoscuta `404 {"message":["No route found for ..."],...}` (Symfony).
 *
 * Plicul fiecarui raspuns: `{ message: string[] | object, status: "success" | "error", data }`.
 */

/* ═══════════════════════════════════════════════════════════════════════════
   STARILE, CU VALORILE DIN SPECIFICATIE
   ═══════════════════════════════════════════════════════════════════════════ */

/** Starea comenzii (`status`). */
export const STARI_COMANDA_ALTEX = {
  1: "Registered", 2: "In Progress", 3: "Partial Shipped", 4: "Shipped", 5: "Partial Returned", 6: "Returned",
  7: "Cancelled", 8: "Ready to be shipped", 9: "Completed", 10: "Technical cancelling", 11: "Cancelled - Refund accepted",
} as const;

/** Starea unei linii (`products[].status`). */
export const STARI_LINIE_ALTEX = {
  1: "Registered", 2: "In Progress", 3: "Shipped", 4: "Returned", 5: "Cancelled", 6: "Not in stock",
  7: "Technical cancelling", 9: "Completed", 10: "Partial Returned",
} as const;

/** `payment_mode`: 1 ramburs, 2 transfer, 3 online, 4 Credex (finantare). */
export const PLATI_ALTEX = { 1: "Cash on Delivery", 2: "Wire", 3: "Online", 4: "Credex" } as const;

/** `delivery_mode`: 4 curierul Altex (transportul il factureaza Altex), 5 curierul vanzatorului. */
export const LIVRARE_ALTEX = { 4: "Altex courier", 5: "Seller courier" } as const;

/** `cancellationReason` la anulare (`status = 7`). */
export const MOTIVE_ANULARE_ALTEX = {
  0: "Default", 1: "Product is out of stock", 2: "Price error", 3: "Logistics issues",
} as const;

/** Starea RMA. */
export const STARI_RETUR_ALTEX = {
  1: "Registered", 2: "In Progress", 3: "Received", 4: "Resolved", 5: "Cancelled", 6: "Visualized",
} as const;

/** `approval_status` la produs: 0 in asteptare, 1 aprobat, 2 respins. */
export const APROBARE_ALTEX = { 0: "Pending", 1: "Approved", 2: "Rejected" } as const;

/* ═══════════════════════════════════════════════════════════════════════════
   API: CE VINE DE LA EI
   ═══════════════════════════════════════════════════════════════════════════ */

export interface PlicAltex<T> {
  message?: unknown;
  status?: "success" | "error" | string;
  data?: T;
}

export interface PaginaAltex<T> {
  current_page?: number;
  items_per_page?: number;
  total_pages?: number;
  total_items?: number;
  items?: T[] | Record<string, T>;
}

export interface CategorieAltex {
  id: number;
  name?: string;
  parent_id?: number | null;
  url_path?: string | null;
  path?: string | null;
  level?: number | null;
  children_count?: number | null;
  is_active?: number | null;
  attribute_set?: { id?: number; name?: string } | Record<string, unknown> | null;
}

export interface SetAtributeAltex {
  id: number;
  name?: string;
  suggested_categories?: number[];
}

export interface AtributAltex {
  code: string;
  name?: string;
  /** `select`, `multiselect`, `text`, ... */
  value_type?: string;
  /** Seturile pentru care atributul e OBLIGATORIU. */
  required_attribute_sets?: number[] | Record<string, number>;
  attribute_values?: { id: string | number; name: string }[];
}

export interface CurierAltex {
  id: number;
  name?: string;
  forGenerateAwb?: boolean;
}

export interface LocatieAltex {
  id: number;
  address?: string;
  external_id?: string;
  courier_id?: number;
  name?: string;
}

export interface ProdusAltex {
  id: string;
  ean?: string[] | Record<string, string> | string;
  name?: string;
  description?: string;
  brand?: string;
  category_ids?: number[];
  attribute_set_id?: number;
  approval_status?: number;
  rejection_reason?: unknown;
}

export interface OfertaAltex {
  id: number;
  product_id?: string;
  seller_product_code?: string;
  seller_product_url?: string;
  status?: number;
  is_processed?: number;
  price?: number;
  selling_price?: number | null;
  min_selling_price?: number;
  vat?: number;
  stock?: unknown;
  pending_stock?: unknown;
  last_update?: string;
}

export interface LinieComandaAltex {
  /** Id-ul liniei (pentru factura: `products[]`). */
  id?: number;
  seller_product_code?: string;
  product_id?: string;
  name?: string;
  catalog_price?: number | string;
  selling_price?: number | string;
  vat?: number | string;
  row_total?: number | string;
  voucher?: number | string;
  quantity?: number | string;
  status?: number;
  commission?: number | string;
  commission_percent?: number | string;
  aditional_data?: { offer_id?: number | string } | null;
  created_at?: string;
}

export interface ComandaAltex {
  order_id: number;
  order_code?: string;
  status?: number;
  payment_mode?: number;
  delivery_mode?: number;
  gift_card_number?: string | null;
  gift_card_amount?: number | string | null;
  total_price?: number | string;
  products_price?: number | string;
  shipping_tax?: number | string;
  payment_tax?: number | string;
  billing_customer_name?: string;
  shipping_customer_name?: string;
  billing_phone_number?: string;
  shipping_phone_number?: string;
  billing_address?: string;
  billing_city?: string;
  billing_company_name?: string | null;
  billing_company_code?: string | null;
  billing_company_registration_number?: string | null;
  billing_company_bank?: string | null;
  billing_company_iban?: string | null;
  billing_region?: string;
  shipping_country?: string;
  shipping_address?: string;
  shipping_city?: string;
  shipping_company_name?: string | null;
  shipping_company_code?: string | null;
  shipping_region?: string;
  delivery_address?: string;
  delivery_city?: string;
  order_date?: string;
  products?: LinieComandaAltex[] | Record<string, LinieComandaAltex>;
  invoices?: unknown;
  awbs?: unknown;
}

/** Randul din lista de comenzi (`GET /sales/order/`). */
export interface RandListaComenziAltex {
  order_id: number;
  order_code?: string;
  status?: number;
  total_price?: number;
  order_date?: string;
  payment_mode?: number;
}

export interface ReturAltex {
  rma_id: number;
  order_id?: number;
  rma_status?: number;
  customer_name?: string;
  customer_phone_number?: string | number;
  /** Secunde Unix in exemplul lor (`1702383361`). */
  created_date?: string | number;
  customer_street?: string;
  customer_city?: string;
  customer_region?: string;
  bank_name?: string;
  bank_iban?: string;
  bank_account_owner?: string;
  products?: { id?: string; name?: string; action?: number; reason?: number; rma_line_id?: number }[];
}

/* ═══════════════════════════════════════════════════════════════════════════
   CONFIGURAREA (altex_config)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Categoria Edinio (dupa nume) -> categoria si setul de atribute Altex. */
export interface CategorieMapata {
  categorie_id: number;
  set_atribute_id: number;
  nume?: string;
}

export interface AltexConfig {
  connected: boolean;
  public_key?: string;
  /** ⚠ Secret: criptat in repaus, nu coboara niciodata in browser. */
  private_key?: string;
  needs_reconnect?: boolean;
  conectat_la?: string;
  /** ⚠ Secret: cheia adresei de aprobari (apelul lor invers). Amprenta ei se compara la fiecare apel. */
  callback_token?: string;
  callback_amprenta?: string;

  /** Harta categoriilor: numele categoriei Edinio -> categoria si setul Altex. */
  harta_categorii: Record<string, CategorieMapata>;
  /** Cota de TVA trimisa pe oferte (implicit cea a magazinului). */
  tva?: number;
  /** Zilele de livrare aratate cumparatorului (`min_delivery_interval` / `max_delivery_interval`). */
  livrare_min: number;
  livrare_max: number;
  /** Cate bucati poate cumpara un client intr-o comanda (`max_products_on_order`), sau nimic. */
  maxim_pe_comanda?: number;
  /** Ajustarea pretului pe Altex, peste cel din magazin. */
  strategie_pret: { fel: "identic" | "procent" | "fix"; valoare: number };
  /**
   * Cat poate cobori Altex pretul (`min_selling_price`), in procente sub pretul de vanzare. 0 = deloc.
   *
   * ⚠ Campul e OBLIGATORIU la ei si „mai mic sau egal cu pretul”. Implicit 0: pretul minim e chiar pretul de vanzare,
   * deci nimeni nu vinde sub ce a hotarat comerciantul.
   */
  marja_minima: number;
  safety_stock: number;
  factureaza_clientul: boolean;
  /**
   * Comenzile noi se accepta singure (`status = 2`) cand totul e limpede: toate liniile legate si stocul ajuns.
   * Implicit PORNIT, ca la eMAG (confirmarea automata). Vezi `sync.ts`, `acceptaAutomat`.
   */
  accepta_automat: boolean;

  /** Marcajele. */
  comenzi_citite_la?: string;
  zile_comenzi: number;
  retururi_citite_la?: string;
  oferte_citite_la?: string;
  comenzi_eroare?: string | null;
}

export const CONFIG_IMPLICIT_ALTEX: AltexConfig = {
  connected: false,
  harta_categorii: {},
  livrare_min: 1,
  livrare_max: 3,
  strategie_pret: { fel: "identic", valoare: 0 },
  marja_minima: 0,
  safety_stock: 0,
  factureaza_clientul: false,
  accepta_automat: true,
  zile_comenzi: 30,
};

export const LIMITE_ALTEX = {
  /** `seller_product_code`: „max 50 chars”. */
  codVanzator: 50,
  /** Descrierea: „min 50 characters”. */
  descriereMinim: 50,
  /** Fisierele urcate (factura, AWB): „max size: 2MB”. */
  fisierOcteti: 2 * 1024 * 1024,
  /** `items_per_page`: implicit 100. */
  pePagina: 100,
} as const;
