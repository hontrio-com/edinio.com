/*
  ═══════════════════════════════════════════════════════════════════════════════
  CONVERSIA GOOGLE ADS: UNDE PLEACA SI CU CE
  ═══════════════════════════════════════════════════════════════════════════════

  ⚠⚠ DEFECTUL REPARAT AICI (18.09.2026). `send_to` se compunea din `google_tag_id`, campul in care
  comerciantul poate pune ORICE tag Google: `G-…` (GA4), `GT-…` sau `AW-…`. Cu un `G-`, adresa iesea
  `G-76XBCVV0P2/eticheta`, iar Google Ads nu primea nimic: conversia pleca intr-un container care nu stie ce
  e o conversie Ads. Singurul magazin cu tag din productie avea exact asa ceva.

  Documentatia conversiilor: fragmentul de eveniment e
  `gtag('event', 'conversion', {'send_to': 'AW-CONVERSION_ID/CONVERSION_LABEL', ...})`. Deci ID-ul de
  conversie e intotdeauna unul `AW-`, iar eticheta n-are niciun inteles fara el.

  ⚠ `transaction_id` = id-ul comenzii: asa isi da Google seama ca o pagina de confirmare reincarcata e
  aceeasi conversie, nu inca una.
*/

/** ID-ul de conversie Google Ads: numai `AW-…`. Un `G-` sau `GT-` nu e un cont de Ads. */
export function parseIdConversieAds(brut?: string | null): string | null {
  if (!brut) return null;
  const c = brut.trim().toUpperCase();
  /* Si forma lipita intreaga, „AW-123/eticheta”: se pastreaza doar ID-ul. */
  const doarId = c.includes("/") ? c.split("/")[0] : c;
  return /^AW-[A-Z0-9]{4,20}$/.test(doarId) ? doarId : null;
}

/** Eticheta de conversie, din forma scurta sau din „AW-123/eticheta”. */
export function parseEtichetaAds(brut?: string | null): string | null {
  if (!brut) return null;
  const c = brut.trim();
  const eticheta = c.includes("/") ? (c.split("/").pop() ?? "") : c;
  return /^[A-Za-z0-9_-]{3,40}$/.test(eticheta) ? eticheta : null;
}

export interface ConversieAds {
  send_to: string;
  value: number;
  currency: string;
  transaction_id: string;
}

/*
  ═══════════════════════════════════════════════════════════════════════════════
  COSUL IN CONVERSIE („conversions with cart data”)       (25.10.2026, refacut 14.12.2026)
  ═══════════════════════════════════════════════════════════════════════════════

  Documentatia Google Ads, recitita pe 14.12.2026 („Conversions with cart data parameters” si exemplul de
  cod din „Step 1: Choose and deploy an appropriate implementation method”):
   - evenimentul TREBUIE sa fie `purchase`: „Only "purchase" events will be processed for cart data.” Cu
     `conversion`, cosul nu se citeste. Exemplul lor: `gtag('event', 'purchase', { "send_to": "AW-…/…", … })`;
   - `items[]`, pe fiecare articol: `id` („It must match the item ID used in the Merchant Center”),
     `quantity` (intreg) si `price`, adica „Sales price of a single item, excluding tax, shipping, and any
     transaction level discounts”;
   - `discount`: reducerea „applied to the whole order”;
   - `aw_merchant_id` (intreg), `aw_feed_country` („CLDR territory codes”), `aw_feed_language` („ISO 639-1”,
     in exemplul lor cu majuscule: "EN"): din ce cont si din ce feed sunt articolele. `aw_feed_label` e numai
     pentru conversiile importate din Analytics, deci nu se trimite.

  Ce socoteste Google din cos („Metrics available with conversions with cart data”): venitul e „adding the
  prices of sold products reported in your cart data minus any discounts”, iar profitul brut scade din el
  costul din Merchant Center (`cost_of_goods_sold`, pe care Hontrio il trimite FARA TVA). De aceea pretul si
  reducerea pleaca amandoua fara TVA: altfel s-ar scadea dintr-un venit fara TVA o reducere cu TVA.

  ⚠ VALOAREA CONVERSIEI RAMANE TOTALUL COMENZII, ca pana acum: licitarea pe valoare si pragul de profit din
  Hontrio se sprijina pe ea. Cosul doar adauga produsele.

  ⚠ COSUL PLEACA NUMAI CAND MERCHANT CENTER E LEGAT IN EDINIO (`pleacaCosulAds`). ID-urile articolelor sunt
  ale noastre si ajung la Google pe un singur drum: feedul trimis de Edinio in contul legat. Fara el, niciun
  ID n-ar fi de gasit („Only sales of items from a Google Merchant Center ID that is linked to the Google Ads
  account are processed”), iar comerciantul ar vedea in contul de reclame o semnalare („Needs attention”) pe
  care n-are cum s-o repare. Atunci conversia pleaca exact ca inainte, drept `conversion`.

  Ce linie a comenzii intra in cos, cu ce ID si cu ce parte din reducere: `cosulComenzii` (`cos-comanda.ts`).
*/
export interface ArticolCos {
  id: string;
  quantity: number;
  price: number;
}

export interface CosConversie {
  items: ArticolCos[];
  discount?: number;
  aw_merchant_id?: number;
  aw_feed_country?: string;
  aw_feed_language?: string;
}

const laBan = (n: number) => Math.round(n * 100) / 100;

/**
 * Cosul pentru conversia Google Ads, sau `null` cand nu ramane niciun articol (atunci conversia pleaca
 * fara cos, ca inainte).
 *
 * `articole` sunt liniile care au oferta in feed, la pretul chiar incasat pe bucata. `reducere` e partea
 * din reducerile pe comanda care le priveste pe ele. Amandoua in forma in care sunt scrise pe comanda (cu
 * sau fara TVA, dupa regim): aici se scoate TVA-ul.
 *
 * `tva.cota` e in procente (21 = 21%), cea INGHETATA pe comanda, cu regimul ei, nu setarea de azi a
 * magazinului. Fara TVA, sau cu preturi fara TVA, sumele sunt deja cele fara TVA.
 */
export function cosPentruConversie(
  articole: readonly { id: string; price: number; quantity: number }[],
  opts: {
    reducere: number;
    tva: { cota: number; preturiCuTva: boolean };
    merchant?: { contId?: string | null; tara?: string | null; limba?: string | null } | null;
  },
): CosConversie | null {
  const cota = Number(opts.tva.cota) || 0;
  const factor = opts.tva.preturiCuTva && cota > 0 ? 1 + cota / 100 : 1;
  const faraTva = (n: number) => laBan(n / factor);

  let valoare = 0;
  const items: ArticolCos[] = [];
  for (const a of articole) {
    /* „Number of units sold”: intreg. O cantitate care nu e macar 1 nu e o vanzare. */
    const cantitate = Math.floor(Number(a.quantity) || 0);
    if (!a.id || cantitate < 1) continue;
    const pret = Math.max(0, Number(a.price) || 0);
    valoare += pret * cantitate;
    items.push({ id: a.id, quantity: cantitate, price: faraTva(pret) });
  }
  if (!items.length) return null;

  /* Plafonul: reducerea nu poate trece de marfa din cos, altfel venitul socotit de Google ar iesi negativ. */
  const reducere = faraTva(Math.min(Number(opts.reducere) || 0, valoare));

  const m = opts.merchant;
  const cont = m?.contId && /^\d+$/.test(m.contId) ? Number(m.contId) : null;
  const tara = (m?.tara ?? "").trim().toUpperCase();
  const limba = (m?.limba ?? "").trim().toUpperCase();
  return {
    items,
    ...(reducere > 0 ? { discount: reducere } : {}),
    ...(cont && Number.isSafeInteger(cont) ? { aw_merchant_id: cont } : {}),
    ...(/^[A-Z]{2}$/.test(tara) ? { aw_feed_country: tara } : {}),
    ...(/^[A-Z]{2}$/.test(limba) ? { aw_feed_language: limba } : {}),
  };
}

/**
 * Pleaca din vitrina o conversie de cumparare catre Google Ads? Aceeasi alegere ca in `FbPurchaseEvent`
 * (`conversieCumparare(idConversie ?? tagulMagazinului, eticheta, …)`): ID-ul de conversie, altfel tagul
 * magazinului, numai `AW-`, SI eticheta.
 */
export function pleacaConversiaAds(
  mk: { google_ads_conversion_id?: string | null; google_tag_id?: string | null; google_ads_conversion_label?: string | null } | null | undefined,
): boolean {
  return !!parseIdConversieAds(mk?.google_ads_conversion_id ?? mk?.google_tag_id)
    && !!parseEtichetaAds(mk?.google_ads_conversion_label);
}

/**
 * Merchant Center e legat? `google_merchant_config.connected`, citit ca in cronul feedului
 * (`google_merchant_config->>connected = 'true'`), ca sa nu existe un magazin cu feed si fara cos.
 */
export function merchantLegat(conectat: unknown): boolean {
  return conectat === true || conectat === "true";
}

/**
 * Pleaca si cosul odata cu conversia? Numai cand conversia pleaca SI Merchant Center e legat in Edinio.
 *
 * ⚠ O SINGURA REGULA, citita in doua locuri: pagina de confirmare (cosul se socoteste numai atunci) si
 * conectorul Hontrio (`google_ads.cos`). Scrisa de doua ori, conectorul ar fi putut anunta un cos pe care
 * pagina nu-l trimite.
 */
export function pleacaCosulAds(
  mk: Parameters<typeof pleacaConversiaAds>[0],
  merchantConectat: unknown,
): boolean {
  return pleacaConversiaAds(mk) && merchantLegat(merchantConectat);
}

/**
 * Sarcina evenimentului de conversie (`conversion`, sau `purchase` cand pleaca si cosul), sau `null` cand nu
 * e nimic de trimis.
 *
 * ⚠ Amandoua sunt obligatorii: fara ID de conversie `AW-` sau fara eticheta, evenimentul ar pleca intr-o
 * adresa care nu exista. Mai bine nimic decat o conversie pierduta in tacere.
 */
export function conversieCumparare(
  idConversie: string | null | undefined,
  eticheta: string | null | undefined,
  comanda: { orderId: string; valoare: number; moneda?: string },
): ConversieAds | null {
  const id = parseIdConversieAds(idConversie);
  const label = parseEtichetaAds(eticheta);
  if (!id || !label || !comanda.orderId) return null;
  return {
    send_to: `${id}/${label}`,
    value: Math.round((Number(comanda.valoare) || 0) * 100) / 100,
    currency: comanda.moneda || "RON",
    transaction_id: comanda.orderId,
  };
}
