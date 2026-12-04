/**
 * Tipurile integrarii Okazii.ro.
 *
 * ═══ CE E OKAZII, PE SCURT (citit 04.12.2026) ═══
 *
 * Doua drumuri, fiecare cu documentatia lui:
 *
 *   PRODUSELE  pleaca printr-un FEED XML pe care il citesc EI de la o adresa a noastra, la intervalul ales de
 *              comerciant in contul Okazii („Import automat”, „Feed URL”). Sursa: manualul lor de import XML
 *              (ajutor.okazii.ro, versiunea din noiembrie 2019) si sablonul de import din noiembrie 2026.
 *   COMENZILE  se citesc prin API-ul v2, `https://api.okazii.ro/v2` (API Platform, specificatia OpenAPI din
 *              `/v2/docs.json`). Tot de acolo pleaca AWB-ul, factura si AWB-ul facut prin Okazii („GDL”).
 *
 * ⚠ CE NU EXISTA IN API (verificat in specificatie, 04.12.2026): nicio operatie pe produse si nicio schimbare de
 * stare a comenzii. Confirmarea si anularea se fac in contul Okazii; starea o citim de la ei.
 */

/* ═══════════════════════════════════════════════════════════════════════════
   API v2: COMENZILE
   ═══════════════════════════════════════════════════════════════════════════ */

/** `Price` din specificatie. Moneda e RON sau EUR. */
export interface OkaziiPret {
  amount?: number | string | null;
  currency?: string | null;
}

/** Starea unei linii (bid). Lista e cea din specificatie; o valoare noua nu rupe citirea. */
export type StareBid = "new" | "confirmed" | "delivered" | "finished" | "canceled" | "returned";

/** Metoda de plata a unei linii. Aceeasi rezerva: o valoare noua se pastreaza si se semnaleaza. */
export type PlataBid = "card" | "ramburs_okazii" | "predare_personala" | "ramburs" | "avans";

export interface OkaziiExpediere {
  awbCode?: string | null;
  awbType?: string | null;
  status?: string | null;
  courier?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** O linie a comenzii. La Okazii fiecare produs cumparat e o „licitatie” castigata (bid). */
export interface OkaziiBid {
  bidId?: number | null;
  auctionId?: number | null;
  auctionTitle?: string | null;
  auctionSku?: string | null;
  /** Ce am trimis noi in `<UNIQUEID>`: drumul inapoi spre produs. */
  auctionUniqueId?: string | null;
  gdlOption?: "enabled" | "disabled" | string | null;
  /** Atributele stocului ales (`{"Culoare":"rosu","Marime":"M"}`), cand produsul a avut `<STOCKS>`. */
  stocks?: Record<string, string> | null;
  amount?: number | string | null;
  paymentMethod?: PlataBid | string | null;
  status?: StareBid | string | null;
  courier?: string | null;
  itemPrice?: OkaziiPret | null;
  shipment?: OkaziiExpediere | null;
}

export interface OkaziiAdresa {
  city?: string | null;
  county?: string | null;
  zipcode?: string | null;
  street?: string | null;
  streetNr?: string | null;
  building?: string | null;
  entrance?: string | null;
  floor?: string | null;
  apartment?: string | null;
  observations?: string | null;
  lockerid?: string | null;
  address?: string | null;
}

export interface OkaziiFacturare {
  type?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  cui?: string | null;
  city?: string | null;
  county?: string | null;
  address?: string | null;
}

export interface OkaziiContact {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
}

/** `ExportOrder` din specificatie. */
export interface OkaziiComanda {
  id?: number | null;
  bids?: OkaziiBid[] | null;
  billingInfo?: OkaziiFacturare | null;
  deliveryAddress?: OkaziiAdresa | null;
  buyerContact?: OkaziiContact | null;
  deliveryPrice?: OkaziiPret | null;
  orderValue?: OkaziiPret | null;
  commercialDiscount?: OkaziiPret | null;
  totalValue?: OkaziiPret | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  gdlOption?: "enabled" | "disabled" | "mixed" | string | null;
}

/** Adresa de ridicare a vanzatorului (`/seller_pickup_addresses/me`). */
export interface OkaziiAdresaRidicare {
  id?: "me" | string;
  firstname?: string | null;
  lastname?: string | null;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  countyCode?: string | null;
  countryCode?: string | null;
  zip?: string | null;
  address?: string | null;
  street?: string | null;
  streetNo?: string | null;
  building?: string | null;
  entrance?: string | null;
  floor?: string | null;
  apartment?: string | null;
}

/** Ce trimitem ca sa ceara Okazii AWB-ul prin contractul lor (`POST /order_awb_gdls`). */
export interface OkaziiCerereGdl {
  orderid: number;
  /** Kilograme. */
  weight: number;
  /** Centimetri, intregi. */
  width: number;
  length: number;
  height: number;
  /** Obligatoriu in specificatie. Il trimitem din `commercialDiscount` al comenzii (de obicei 0). */
  commercialDiscount: number;
  bids?: number[] | null;
}

export interface OkaziiRaspunsGdl {
  code?: string | null;
  shipment?: OkaziiExpediere | null;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CONFIGURAREA (okazii_config)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Strategia de pret, aceeasi forma ca la Pepita (`pepita/pret.ts` o aplica). */
export interface StrategiePretOkazii {
  fel: "identic" | "procent" | "fix";
  valoare: number;
}

/** `<STATE>`: starea produsului. */
export type StareProdusOkazii = 1 | 2 | 3 | 4 | 5 | 6;
/** `<INVOICE>`: 1 emit factura, 2 fara factura, 3 factura veche. */
export type FacturaOkazii = 1 | 2 | 3;
/** `<WARRANTY>`: 1 cu garantie, 2 fara garantie, 3 garantie de la vanzatorul initial. */
export type GarantieOkazii = 1 | 2 | 3;
/** `<REPOST>`: 0 fara repunere, 1 o singura repunere, 2 pana la epuizarea cantitatii. */
export type RepunereOkazii = 0 | 1 | 2;
/** `<FORUM>`: 0 fara, 1 public, 2 privat. */
export type ForumOkazii = 0 | 1 | 2;
/** `<RETURN><METHOD>`: 1 bani inapoi, 2 inlocuire, 3 la alegerea cumparatorului. */
export type MetodaReturOkazii = 1 | 2 | 3;
/** `<RETURN><COST>`: 1 vanzatorul, 2 cumparatorul. */
export type CostReturOkazii = 1 | 2;

/**
 * Zilele de retur PERMISE de ei: 3, 7, 10, 15, 30, 60.
 *
 * ⚠ IN PANOU SE OFERA NUMAI 15, 30 SI 60. La vanzarea la distanta cumparatorul are prin lege (OUG 34/2014) cel
 * putin 14 zile ca sa se razgandeasca, iar 14 nu e in lista lor: 3, 7 si 10 ar scrie pe pagina de produs o
 * promisiune mai mica decat legea. 15 e cea mai mica valoare care o respecta.
 */
export const ZILE_RETUR_PERMISE = [15, 30, 60] as const;
export type ZileReturOkazii = (typeof ZILE_RETUR_PERMISE)[number];

/** `<DELIVERY_TIME>`: zile lucratoare. Ce trece de 15 ei il scriu 30. */
export const TERMENE_LIVRARE = [0, 1, 2, 3, 4, 5, 7, 10, 15] as const;
export type TermenLivrareOkazii = (typeof TERMENE_LIVRARE)[number];

export interface SetariFeedOkazii {
  stare: StareProdusOkazii;
  factura: FacturaOkazii;
  garantie: GarantieOkazii;
  repunere: RepunereOkazii;
  forum: ForumOkazii;
  plata: { ramburs: boolean; avans: boolean; personal: boolean; detalii: string };
  livrare: { personal: boolean; termen: TermenLivrareOkazii; detalii: string };
  retur: { zile: ZileReturOkazii; metoda: MetodaReturOkazii; cost: CostReturOkazii; detalii: string };
  /**
   * Plata si livrarea pleaca din Edinio, sau raman cele din contul Okazii?
   *
   * ⚠ IMPLICIT RAMAN ALE LOR. Curierii si tarifele se aleg oricum in contul Okazii (pasul 3 al importului
   * automat), iar manualul spune ca o setare lipsa din feed se ia din setarile magazinului de la ei. Trimise de
   * aici, le-ar suprascrie pe cele alese acolo.
   */
  trimite_plata_livrare: boolean;
}

export interface OkaziiConfig {
  connected: boolean;
  /** ⚠ Secret: criptat in repaus, nu coboara niciodata in browser. */
  api_key?: string;
  /** Amprenta cheii: identitatea contului (API-ul nu ne spune cine e vanzatorul). */
  api_key_amprenta?: string;
  needs_reconnect?: boolean;
  conectat_la?: string;

  feed_activ: boolean;
  /** ⚠ Secret: criptat; se arata omului doar la cerere, ca sa-l copieze in contul Okazii. */
  feed_token?: string;
  /** SHA-256 al cheii feedului: dupa el se recunoaste adresa, fara sa se decripteze nimic. */
  feed_amprenta?: string;
  /** Ultima oara cand cineva a citit feedul cu cheia buna (de obicei Okazii). */
  feed_citit_la?: string;
  /** Cate articole a avut ultimul feed servit. */
  feed_articole?: number;

  mod_includere: "toate" | "alese";
  strategie_pret: StrategiePretOkazii;
  safety_stock: number;
  /**
   * Plafonul cantitatii pe articol.
   *
   * ⚠ 100, si de ce: manualul XML scrie „AMOUNT: intre 1 si 100”, sablonul XLS din 2026 scrie „1 - 999”. Sub
   * plafonul mai strict nu se refuza nimic; peste el, produsul poate fi respins. Cine are mai mult pe stoc apare
   * cu 100 si vinde mai departe: feedul se reciteste la intervalul lor.
   */
  cantitate_maxima: number;
  setari: SetariFeedOkazii;

  /**
   * Edinio emite AUTOMAT factura comenzilor Okazii (prin casa de facturare a magazinului)?
   *
   * ⚠ STINS DIN START. Comerciantul factureaza oricum clientul final; aici alege doar daca s-o faca Edinio in locul
   * lui. Pornit peste o facturare facuta in alta parte, ar iesi doua documente fiscale pentru aceeasi marfa. Urcarea
   * facturii la Okazii merge oricum, pentru orice factura emisa pe comanda.
   */
  factureaza_clientul: boolean;
  /** Clipa pana la care comenzile s-au citit sigur (ISO). */
  comenzi_citite_pana?: string;
  /** Cate zile in urma se citesc la prima trecere. */
  zile_prima_citire: number;
  /** Lista VIE de curieri, citita la conectare (`GET /bid_awb_couriers`). */
  curieri?: string[];
  /** Ultima eroare a citirii comenzilor, pentru panou. */
  comenzi_eroare?: string | null;
}

export const SETARI_FEED_IMPLICITE: SetariFeedOkazii = {
  stare: 1,
  factura: 1,
  garantie: 1,
  repunere: 2,
  forum: 1,
  plata: { ramburs: true, avans: true, personal: false, detalii: "" },
  livrare: { personal: false, termen: 2, detalii: "" },
  retur: { zile: 15, metoda: 3, cost: 2, detalii: "" },
  trimite_plata_livrare: false,
};

export const CONFIG_IMPLICIT: OkaziiConfig = {
  connected: false,
  feed_activ: false,
  mod_includere: "alese",
  strategie_pret: { fel: "identic", valoare: 0 },
  safety_stock: 0,
  cantitate_maxima: 100,
  setari: SETARI_FEED_IMPLICITE,
  factureaza_clientul: false,
  zile_prima_citire: 7,
};

/* ═══════════════════════════════════════════════════════════════════════════
   LIMITELE DIN DOCUMENTATIA LOR
   ═══════════════════════════════════════════════════════════════════════════ */

export const LIMITE_OKAZII = {
  /** `<UNIQUEID>`: „Maxim 50 de caractere”. */
  idUnic: 50,
  /** `<TITLE>`: „Maxim 80 de caractere”; peste 150 produsul nu se importa. Taiem la 80. */
  titlu: 80,
  /** `<CATEGORY>`: 125. */
  categorie: 125,
  /** `<BRAND>`: 150. */
  brand: 150,
  /** `<SUBTITLE>`: 100. */
  subtitlu: 100,
  /** `<SKU>`: sablonul nu da o limita; o tinem rezonabila. */
  sku: 100,
  /** `<DETAILS>` la plata si livrare: 150; la retur: 500. */
  detaliiPlataLivrare: 150,
  detaliiRetur: 500,
  /** Fisierul de import: „Dimensiunea maxima permisa a fisierului este de 30 Mb” (sablonul XLS 2026). */
  fisierOcteti: 30 * 1024 * 1024,
  /** Pozele: „mai mica de 200x200 px nu vor fi afisate”. Nu le masuram; o spunem in panou. */
  pozeMaxim: 10,
} as const;

/** Identificatorii curierilor la ei (`GET /v2/bid_awb_couriers`, citit pe viu 04.12.2026: are si `ups`). */
export const CURIERI_OKAZII = [
  "prioripost", "cargus", "fancourier", "dpd", "gls", "sameday", "bookurier", "dhl", "dhl-germany",
  "dpd-poland", "fedex", "gebrder-weiss-gw", "ptt", "packeta", "ups", "econt",
] as const;
export type CurierOkazii = (typeof CURIERI_OKAZII)[number];
