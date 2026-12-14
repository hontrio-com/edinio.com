import { titluDinNumeleLiniei } from "@/lib/facebook/pixel-continut";
import { idOferteiVandute, type ProdusVandut } from "@/lib/google-merchant/oferta-vanduta";
import { DEFAULT_CONTENT_LANGUAGE, DEFAULT_FEED_LABEL } from "@/lib/google-merchant/types";
import { esteIdExtra } from "@/lib/orders/extras";
import { cosPentruConversie, merchantLegat, type CosConversie } from "./conversie";

/*
  ═══════════════════════════════════════════════════════════════════════════════
  COSUL UNEI COMENZI, PENTRU CONVERSIA GOOGLE ADS                       (14.12.2026)
  ═══════════════════════════════════════════════════════════════════════════════

  De la randul comenzii la cosul din `gtag('event', 'purchase', …)`. Pura: comanda, produsele liniilor si
  campurile din configurarea Merchant Center le citeste apelantul (pagina de confirmare). Sta separat de
  pagina ca sa poata fi probata pe VALORI: ce linie intra, cu ce ID, la ce pret, cu ce reducere.

  Ce cere Google si de ce fara TVA: `conversie.ts`, la `cosPentruConversie`. Aici e citirea comenzii.

  ═══ CE LINIE INTRA ═══

  Numai linia care are oferta in feed, cu ID-ul ei (`idOferteiVandute`). Raman afara: extraoptiunea
  (`extra_<id>` nu e un produs), produsul sters, produsul retras din feed (pret care minte) si varianta care
  nu se mai gaseste. Varianta se citeste ca la pixeli: `variant_title`, altfel coada numelui („Husa (Rosu)”),
  fiindca liniile de vitrina n-au `variant_title`.

  `price` al liniei e pretul chiar incasat pe bucata, dupa trepte si oferte, nerotunjit (`price x quantity`
  da exact valoarea liniei). Reducerea din oferte sta deja in el (`offer_discount_amount` e doar urma ei),
  deci NU se mai scade o data.

  ═══ CE REDUCERE PLEACA ═══

  Reducerile pe comanda: cuponul, plata cu cardul si rambursul. Cu toate liniile in cos (cazul obisnuit),
  pleaca intregi. Cand o linie ramane afara, pleaca numai partea liniilor din cos, iar fiecare reducere se
  imparte pe baza pe care a socotit-o comanda (`placeOrder`):
    - cuponul se socoteste pe PRODUSE (`subtotal`), fara extraoptiuni: se imparte intre produse;
    - reducerea de plata se socoteste pe produse plus extraoptiuni, dupa cupon: se imparte intre toate.
  Trimisa intreaga, reducerea ar fi scazut din venitul produselor si bucata care priveste ambalajul cadou.
  Taxa de ramburs si transportul nu sunt marfa si nu intra nicaieri in cos.

  ⚠ Cuponul restrans la o categorie se imparte tot intre toate produsele: conteaza numai cand un produs
  ramane afara din cos, iar atunci diferenta e de cativa bani pe o cifra de raportare, nu pe un document.

  ═══ TVA ═══

  Cel INGHETAT pe comanda: cota (`vat_rate`, 0 la neplatitori) si regimul (`prices_include_vat`). `null` la
  regim inseamna o comanda dinainte de 09.09.2026 si se citeste „cu TVA inclus”, ca in `valoriGa4`.

  ⚠ Liniile vitrinei n-au cota proprie (masurat pe productie, 21.09 si 14.12.2026: zero linii cu `vat_rate`),
  deci toata comanda sta pe cota documentului. Comenzile de marketplace, care au cote pe linii, nu ajung aici:
  pentru ele nu pleaca nicio conversie din vitrina.
*/

export interface ComandaPentruCos {
  items: unknown;
  vat_rate?: number | string | null;
  prices_include_vat?: boolean | null;
  discount_amount?: number | string | null;
  card_discount_amount?: number | string | null;
  cod_discount_amount?: number | string | null;
}

/**
 * Campurile din `google_merchant_config` de care are nevoie cosul, sub numele cu care le cere pagina de
 * confirmare in `select`. Cu cale JSON, nu cu toata coloana: vederea `store_settings` o decripteaza, iar
 * tokenul contului (`refresh_token`) n-are ce cauta in pagina.
 *
 * ⚠ O oferta se gaseste la Google dupa cont, limba, eticheta feedului si ID (`getProduct` din cronul
 * `gmc-sync`). De aceea „tara feedului” e ETICHETA cu care trimitem produsele (`feed_label`), nu tara
 * sursei de date.
 */
export const CAMPURI_MERCHANT_PENTRU_COS = {
  gmc_conectat: "google_merchant_config->connected",
  gmc_cont: "google_merchant_config->>account_id",
  gmc_eticheta: "google_merchant_config->>feed_label",
  gmc_limba: "google_merchant_config->>content_language",
} as const;

export type SetariMerchantBrute = Partial<Record<keyof typeof CAMPURI_MERCHANT_PENTRU_COS, unknown>>;

const bani = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pozitiv = (v: unknown): number => Math.max(0, bani(v));
const sir = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** Cosul comenzii, sau `null`: Merchant Center nelegat, ori nicio linie cu oferta in feed. */
export function cosulComenzii(
  comanda: ComandaPentruCos,
  produse: ReadonlyMap<string, ProdusVandut>,
  setari: SetariMerchantBrute | null | undefined,
): CosConversie | null {
  if (!merchantLegat(setari?.gmc_conectat)) return null;

  const linii = (Array.isArray(comanda.items) ? comanda.items : []) as ({
    product_id?: unknown; name?: unknown; variant_title?: unknown; price?: unknown; quantity?: unknown;
  } | null)[];

  let valoareProduse = 0;
  let valoareExtra = 0;
  let valoareCos = 0;
  const articole: { id: string; price: number; quantity: number }[] = [];
  for (const l of linii) {
    const cantitate = Math.floor(bani(l?.quantity));
    if (!l || cantitate < 1) continue;
    const pret = pozitiv(l.price);
    const valoare = pret * cantitate;
    if (esteIdExtra(l.product_id)) { valoareExtra += valoare; continue; }
    valoareProduse += valoare;
    const produs = typeof l.product_id === "string" ? produse.get(l.product_id) : undefined;
    const id = produs
      ? idOferteiVandute(produs, sir(l.variant_title) ?? titluDinNumeleLiniei(typeof l.name === "string" ? l.name : null, produs.page_sections))
      : null;
    if (!id) continue;
    valoareCos += valoare;
    articole.push({ id, price: pret, quantity: cantitate });
  }
  if (!articole.length) return null;

  /* Plafonul (reducerea nu trece de marfa din cos) il pune `cosPentruConversie`. */
  const cupon = pozitiv(comanda.discount_amount);
  const parteCupon = valoareProduse > 0 ? cupon * (valoareCos / valoareProduse) : 0;
  const plata = pozitiv(comanda.card_discount_amount) + pozitiv(comanda.cod_discount_amount);
  const bazaPlata = valoareProduse + valoareExtra - cupon;
  const partePlata = bazaPlata > 0 ? plata * ((valoareCos - parteCupon) / bazaPlata) : 0;

  return cosPentruConversie(articole, {
    reducere: parteCupon + partePlata,
    tva: { cota: bani(comanda.vat_rate), preturiCuTva: comanda.prices_include_vat !== false },
    /* Eticheta si limba au aceleasi valori implicite ca feedul (`mapping.ts`). */
    merchant: {
      contId: sir(setari?.gmc_cont),
      tara: sir(setari?.gmc_eticheta) ?? DEFAULT_FEED_LABEL,
      limba: sir(setari?.gmc_limba) ?? DEFAULT_CONTENT_LANGUAGE,
    },
  });
}
