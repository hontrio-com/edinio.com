// Derive a human-readable order origin from the captured attribution
// (order_source). Pure + defensive: any shape in, always a sensible label out,
// never throws. Older orders (no order_source) resolve to "Magazin online".

import type { OrderSource } from "@/lib/storefront/attribution";

export type OriginChannel =
  | "paid" | "search" | "social" | "email" | "referral" | "direct" | "store" | "unknown";

export interface OrderOrigin {
  label: string;         // e.g. "Facebook Ads", "Google (căutare)", "Direct"
  channel: OriginChannel;
  detail?: string;       // campaign / medium / referrer host
  device?: "Mobil" | "Tabletă" | "Desktop";
  /**
   * Cheia marketplace-ului (`trendyol`, `aboutyou`), cand comanda vine de acolo.
   *
   * `channel` ramane „store" si pentru magazinul propriu, si pentru marketplace —
   * corect ca notiune (nu e trafic platit, nici cautare), dar inutil cand vrei sa
   * DEOSEBESTI o comanda Trendyol de una din magazin. De aia cheia sta separat.
   */
  marketplace?: string;
}

/*
 * Cine sunt marketplace-urile si cum arata.
 *
 * Culorile sunt cele ale platformelor, ca eticheta sa se recunoasca dintr-o
 * privire pe un tabel plin: portocaliul Trendyol, negrul About You. Magazinul
 * propriu ramane neutru — el e cazul obisnuit, nu are de ce sa strige.
 */
export const MARKETPLACE_ORIGINI: Record<string, { label: string; badge: string }> = {
  trendyol: { label: "Trendyol", badge: "bg-orange-100 text-orange-700 border-orange-200" },
  aboutyou: { label: "About You", badge: "bg-neutral-900 text-white border-neutral-900" },
  /* Albastrul eMAG. ⚠ Fara randul asta, o comanda eMAG s-ar fi vazut in tabel cu
     eticheta implicita — adica exact ca una din magazin. Iar deosebirea e chiar ce
     hotaraste daca omul poate factura si expedia comanda cum e obisnuit, sau daca
     trebuie sa treaca prin panoul eMAG. */
  emag: { label: "eMAG", badge: "bg-blue-100 text-blue-800 border-blue-200" },
  /* Verdele Pepita. Fara randul asta, o comanda Pepita s-ar vedea in tabel cu eticheta
     implicita, adica exact ca una din magazinul propriu. */
  pepita: { label: "Pepita", badge: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  /* easySales: comenzile altor canale aduse de bucla de stoc (E4), cu `marketplace: "easysales"`. */
  easysales: { label: "easySales", badge: "bg-sky-100 text-sky-800 border-sky-200" },
  /* Okazii.ro (04.12.2026): portocaliul lor. Altex: rosul lor. Fara randuri aici, comenzile lor s-ar fi vazut in
     tabel exact ca cele din magazinul propriu. */
  okazii: { label: "Okazii.ro", badge: "bg-amber-100 text-amber-800 border-amber-200" },
  altex: { label: "Altex", badge: "bg-red-100 text-red-800 border-red-200" },
};

/*
 * ═══ MARKETPLACE-URILE CARE CER O MISCARE IN PANOUL LOR ═══
 *
 * ⚠ NU E ACELASI LUCRU CU `MARKETPLACE_CU_CICLU_PROPRIU`, si deosebirea conteaza.
 *
 * Acolo sunt cele care ne spun ele starea, deci butoanele noastre se INCHID: apasate, ar
 * fi sterse la prima recitire, iar carligele pornite intre timp ar ramane pornite.
 *
 * Pepita e pe dos: nu exista NICIO cale prin care sa aflam sau sa trimitem starea. Deci
 * butoanele raman deschise, fiindca la noi comanda chiar se administreaza de aici, si
 * pentru factura si AWB avem nevoie de ele. Ce se adauga e un memento: aceeasi miscare
 * trebuie facuta si la ei.
 *
 * ⚠ INCHISE, butoanele l-ar fi lasat pe comerciant fara nicio cale de a-si duce comanda
 * la capat. O comanda pe care n-o poti nici onora, nici anula e mai rea decat una
 * administrata in doua locuri.
 */
export const MEMENTO_LA_MARKETPLACE: Record<string, string> = {
  pepita: "Comanda vine de la Pepita. Statusul pe care îl pui aici NU ajunge la ei: "
    + "confirmarea și expedierea se operează și în Pepita Admin, în cel mult o zi de la primirea comenzii.",
};

/**
 * Ce trebuie amintit comerciantului pe comanda asta, sau `null`.
 *
 * ⚠ SE CITESTE DIN `order_source`, ca si `marketplaceCareTineComanda`, si nu din
 * `payment_method`: acolo o comanda Pepita cu ramburs scrie „cash_on_delivery", exact ca
 * una din magazin.
 */
export function mementoulMarketplace(orderSource: unknown): string | null {
  const m = (orderSource as { marketplace?: string } | null)?.marketplace;
  return m ? MEMENTO_LA_MARKETPLACE[m] ?? null : null;
}

/*
 * ═══ ⚠ CINE TINE CICLUL DE VIATA AL COMENZII ═══
 *
 * La o comanda din magazin, adevarul despre stare e la noi. La una de marketplace, nu:
 * acolo furnizorul e cel care stie daca s-a livrat si daca s-au incasat banii, iar
 * reconcilierea ne aduce raspunsul lui la fiecare citire.
 *
 * ⚠ CE S-A INTAMPLAT FARA REGULA ASTA. Selectorul generic de status si cel de plata se
 * randau si pe comenzile eMAG, iar `updateOrder` le ducea pana la baza fara sa se uite la
 * origine. Trei feluri de pagube, toate tacute:
 *
 *   - „Platit" pus de mana pe o comanda cu ramburs golea rambursul AWB-ului. Banii nu se
 *     mai incasau la usa. (Inchis separat, in `stareaPlatiiPentruRamburs`.)
 *   - „Anulat" elibera stocul local, iar recitirea revendica marfa inapoi — daca intre
 *     timp se vanduse, stocul intra pe minus si ramanea doar un rand in jurnal.
 *   - Orice stare pusa de om era stearsa la prima recitire, fara nicio eroare pe ecran.
 *     Dar carligele pornite intre timp — factura, instiintarea — RAMANEAU pornite.
 *
 * ⚠ SI NU EXISTA DRUM INAPOI: `salveazaComenzi` (POST /order/save) e scrisa in client si
 * n-are niciun apelant. Deci nimic din ce se apasa aici nu ajunge vreodata la ei.
 *
 * ═══ ⚠ SI TRENDYOL, DE PE 26.08.2026 ═══
 *
 * A stat pe dinafara o zi, si nota de aici spunea de ce: „ar lua un buton pe care comerciantii
 * il folosesc azi". Argumentul era bun si a incetat sa fie, fiindca butonul are acum inlocuitor
 * adevarat — `nuPotFurniza`, care anuleaza INTAI la ei si abia apoi la noi.
 *
 * ⚠ SI ASTA E ORDINEA CARE CONTEAZA: intai calea oficiala, pe urma blocarea celei gresite.
 * Invers, comerciantul ar fi ramas fara nicio cale de a spune „nu pot furniza" — iar o comanda
 * pe care n-o poti nici onora, nici anula e mai rea decat una anulata stramb.
 *
 * ⚠ CE FACEA „ANULAT" DIN SELECTOR PE O COMANDA TRENDYOL: elibera stocul la noi, iar la ei
 * comanda ramanea activa si pleca la client. La prima recitire, reconcilierea o aducea inapoi
 * si revendica marfa — daca intre timp se vanduse, stocul intra pe minus si ramanea doar un
 * rand in jurnal.
 */
/*
 * ═══ ⚠ SI OKAZII, SI ALTEX, DE PE 04.12.2026 ═══
 *
 * Amandoua ne spun starea (o citim la fiecare trecere), deci un buton de stare de aici ar fi sters la prima recitire.
 * La Okazii, confirmarea si anularea se fac in contul lor (API-ul n-are nicio schimbare de stare). La Altex, starea o
 * misca vanzatorul PRIN API, deci are butoanele ei adevarate, in panoul Altex al comenzii (acceptare, gata de
 * expediere, anulare cu motiv), care trimit intai la ei si abia apoi scriu la noi.
 */
export const MARKETPLACE_CU_CICLU_PROPRIU = new Set(["emag", "trendyol", "easysales", "okazii", "altex"]);

/**
 * ═══ ⚠ LA OKAZII SI ALTEX, PLATA O CONFIRMA COMERCIANTUL (04.12.2026) ═══
 *
 * Starea comenzii e a lor (o citim la fiecare trecere), dar PLATA nu: recitirea nu scrie niciodata `payment_status`
 * pe o comanda deja intrata (`okazii/ingest.ts`, `altex/ingest.ts`), iar la plata in avans (Okazii, transfer direct
 * la comerciant) si prin transfer (Altex) numai comerciantul vede banii. Blocata ca la eMAG, plata n-ar fi putut fi
 * marcata niciodata, iar AWB-ul propriu, care o asteapta (`deCeNuSePoateAwbPropriu`), ar fi ramas oprit pe veci.
 */
export const MARKETPLACE_CU_PLATA_DE_AICI = new Set(["okazii", "altex"]);

export function plataSeSchimbaDeAici(marketplace: string | null | undefined): boolean {
  return !!marketplace && MARKETPLACE_CU_PLATA_DE_AICI.has(marketplace);
}

/**
 * Comanda VITRINEI se proceseaza in easySales? Stampila `order_source.easysales`, pusa de
 * declansatorul `easysales_stampileaza_comanda` la inserare (migratia comenzilor easySales).
 *
 * ═══ ⚠ NU E UN MARKETPLACE, SI DE-AIA E O ALTA INTREBARE ═══
 *
 * Comanda e a magazinului si ramane in magazin (atribuire, client, bani). Numai FACTURA si AWB-ul
 * se fac in easySales, iar starea vine de acolo dupa trimitere. Deci `deriveOrigin` o arata tot
 * „Magazin online", iar portile de factura si AWB intreaba functia asta.
 *
 * ⚠ `stapan: "edinio"` (dupa „Preia in Edinio" sau dupa intoarcerea unei comenzi refuzate)
 * inseamna ca se proceseaza din nou de aici, ca orice comanda.
 */
export function procesataInEasySales(orderSource: unknown): boolean {
  const es = (orderSource as { easysales?: unknown } | null)?.easysales;
  return !!es && typeof es === "object" && !Array.isArray(es) && (es as { stapan?: unknown }).stapan === "easysales";
}

/**
 * Comanda VITRINEI se proceseaza in BaseLinker? Stampila `order_source.baselinker`, pusa de declansatorul
 * `hub_baselinker_stampileaza` la inserare (migratia BaseLinker). Aceeasi forma si acelasi inteles ca la easySales:
 * factura si AWB-ul se fac acolo, starea vine de acolo; „Preia in Edinio” muta stapanul inapoi.
 */
export function procesataInBaseLinker(orderSource: unknown): boolean {
  const bl = (orderSource as { baselinker?: unknown } | null)?.baselinker;
  return !!bl && typeof bl === "object" && !Array.isArray(bl) && (bl as { stapan?: unknown }).stapan === "baselinker";
}

/** Ce i se spune omului cand incearca sa factureze sau sa expedieze din Edinio o comanda BaseLinker. */
export const MESAJ_PROCESATA_IN_BASELINKER =
  "Comanda se procesează în BaseLinker: factura și AWB-ul se fac acolo. Ca s-o procesezi din Edinio, "
  + "folosește „Preia în Edinio” din pagina comenzii.";

/** Ce i se spune cand incearca sa-i schimbe starea de aici. */
export const MESAJ_STAREA_IN_BASELINKER =
  "Starea acestei comenzi vine din BaseLinker. Ca s-o anulezi, folosește „Anulează în BaseLinker”; "
  + "ca s-o procesezi din Edinio, „Preia în Edinio”, din pagina comenzii.";

/** Ce i se spune omului cand incearca sa factureze sau sa expedieze din Edinio o comanda easySales. */
export const MESAJ_PROCESATA_IN_EASYSALES =
  "Comanda se procesează în easySales: factura și AWB-ul se fac acolo. Ca s-o procesezi din Edinio, "
  + "folosește „Preia în Edinio” din pagina comenzii.";

/** Ce i se spune cand incearca sa-i schimbe starea de aici. */
export const MESAJ_STAREA_IN_EASYSALES =
  "Starea acestei comenzi vine din easySales. Ca s-o anulezi, folosește „Anulează în easySales”; "
  + "ca s-o procesezi din Edinio, „Preia în Edinio”, din pagina comenzii.";

/**
 * Cheia marketplace-ului care tine ciclul comenzii, sau `null` daca il tinem noi.
 *
 * ⚠ Se citeste din `order_source`, care e scris la ingest si nu se mai schimba. Nu din
 * `payment_method`: acolo o comanda eMAG scrie „emag", dar una Trendyol nu neaparat.
 */
/**
 * Coletul e dus de curierul contractat de MARKETPLACE, nu de al comerciantului?
 *
 * ═══ ⚠ ATUNCI UN AWB PROPRIU E UN AL DOILEA COLET ═══
 *
 * La Pepita Delivery (orice mod de livrare `gls*`) transportul e in fluxul lor, cu eticheta lor.
 * Un AWB emis de comerciant inseamna doua etichete pe acelasi pachet, si un al doilea transport
 * platit. Rambursul e deja aparat — `rambursDeIncasat` intoarce zero pe comenzile astea — dar
 * eticheta nu era.
 *
 * ⚠ Se citeste din `order_source.livrare_pepita`, scris la ingest, cu cadere pe modul de livrare
 * pentru comenzile de dinainte de 08.09.2026, care n-au inca steagul.
 */
export function livrareaEDusaDeMarketplace(orderSource: unknown): boolean {
  const src = orderSource as { livrare_pepita?: unknown; pepita_delivery_mode?: unknown; livrare_marketplace?: unknown } | null;
  /* ⚠ Steagul general (Okazii cu livrarea lor, Altex cu curierul lor), scris la ingest. Pepita ramane pe al ei. */
  if (src?.livrare_marketplace === true) return true;
  if (src?.livrare_pepita === true) return true;
  if (src?.livrare_pepita === false) return false;
  const mod = src?.pepita_delivery_mode;
  return typeof mod === "string" && mod.toLowerCase().startsWith("gls");
}

export function marketplaceCareTineComanda(orderSource: unknown): string | null {
  const m = (orderSource as { marketplace?: string } | null)?.marketplace;
  return m && MARKETPLACE_CU_CICLU_PROPRIU.has(m) ? m : null;
}

/**
 * Ce i se spune omului cand incearca sa schimbe de aici o comanda tinuta de ei.
 *
 * ⚠ Mesajul SPUNE UNDE SE FACE, nu doar ca nu se poate. Un „nu se poate" fara urmatoarea
 * miscare l-a pus deja pe comerciant sa apese de 208 ori un buton care n-avea cum sa
 * meargă. Vezi `etichete.ts`.
 */
export function deCeNuDeAici(marketplace: string, ce: "starea" | "plata" | "stergerea"): string {
  const nume = MARKETPLACE_ORIGINI[marketplace]?.label ?? marketplace;
  /* ⚠ Text pe care il citeste comerciantul: cu diacritice, si fara linii de dialog. */
  if (ce === "stergerea") {
    return `Comanda vine din ${nume} și nu se poate șterge de aici: la ei rămâne. `
      + "Ștearsă la noi, s-ar rupe legătura cu factura și s-ar întoarce pe raft marfă "
      + "care a plecat deja la client. Ca s-o scoți din listele tale, folosește filtrele.";
  }
  const lucrul = ce === "plata" ? "Starea plății" : "Starea";
  return `${lucrul} unei comenzi ${nume} se schimbă în contul ${nume}, nu de aici — noi o `
    + "citim de la ei la fiecare trecere. Schimbată aici, ar fi ștearsă la prima "
    + "sincronizare, dar factura și înștiințările pornite între timp ar rămâne pornite.";
}

/**
 * Ce scrie in panoul comenzii, deasupra butoanelor de stare.
 *
 * ═══ ⚠ NUMELE SE IA DIN COMANDA, NU SE SCRIE DE MANA (26.08.2026) ═══
 *
 * Textul din `OrderDetailClient` spunea „eMAG" oricare ar fi fost marketplace-ul, fiindca
 * atunci eMAG era singurul din lista. In clipa in care a intrat si Trendyol, o comanda
 * Trendyol si-ar fi trimis comerciantul in contul eMAG sa caute o comanda care acolo nu
 * exista.
 *
 * ⚠ E A TREIA OARA IN TREI ZILE cand un text de-al meu a ramas in urma codului pe care il
 * descria. De-aia nu mai sta in ecran: sta langa lista pe care o citeste.
 *
 * ⚠ SI URMATOAREA MISCARE E ALTA LA FIECARE. La eMAG, AWB-ul si factura se fac tot la noi;
 * la Trendyol, expedierea o duce curierul lor si anularea are butonul ei in panoul de
 * expediere. Un text comun ar fi fost adevarat pe jumatate la fiecare.
 */
export function cineTineComanda(marketplace: string): { titlu: string; urmator: string } {
  const nume = MARKETPLACE_ORIGINI[marketplace]?.label ?? marketplace;
  const titlu = plataSeSchimbaDeAici(marketplace)
    ? `Starea acestei comenzi o ține ${nume}, iar noi o citim de acolo la fiecare trecere. Plata o marchezi tu, după ce vezi banii.`
    : `Starea și plata acestei comenzi le ține ${nume}. Se schimbă în contul ${nume}, `
      + "iar noi le citim de acolo la fiecare trecere.";
  if (marketplace === "easysales") {
    return { titlu, urmator: "AWB-ul și factura se fac în easySales." };
  }
  if (marketplace === "trendyol") {
    return {
      titlu,
      urmator: "Expedierea o pornești din panoul „Expediere Trendyol” de mai jos, tot de acolo "
        + "trimiți AWB-ul dacă folosești curierul tău, și tot de acolo anulezi comanda dacă nu "
        + "o poți onora.",
    };
  }
  if (marketplace === "okazii") {
    return {
      titlu,
      urmator: "Confirmarea și anularea se fac în contul Okazii. AWB-ul și factura le emiți de aici și pleacă "
        + "automat la Okazii; la livrarea prin Okazii, AWB-ul se cere din panoul „Okazii” de mai jos.",
    };
  }
  if (marketplace === "altex") {
    return {
      titlu,
      urmator: "Acceptarea, pregătirea și anularea comenzii le faci din panoul „Altex” de mai jos, care trimite "
        + "întâi la Altex. AWB-ul și factura le emiți de aici și pleacă automat la Altex.",
    };
  }
  return { titlu, urmator: "AWB-ul și factura se fac de aici." };
}

const BADGE_IMPLICIT = "bg-muted text-muted-foreground border-transparent";

/** Clasele etichetei de sursa pentru o comanda. */
export function claseSursa(origin: OrderOrigin): string {
  if (origin.marketplace) return MARKETPLACE_ORIGINI[origin.marketplace]?.badge ?? "bg-primary/10 text-primary border-primary/20";
  return BADGE_IMPLICIT;
}

/*
 * Moneda in care s-a incasat comanda.
 *
 * `orders.total` e citit peste tot ca lei, dar comenzile de pe About You vin in
 * euro: o comanda de 40 EUR se afisa „40 lei", adica sub jumatate din cat era.
 * Ingestul noteaza moneda in `order_source`, iar afisarea o foloseste. Lipsa ei
 * inseamna lei — asa sunt toate comenzile din magazin si toate cele vechi.
 */
export function monedaComenzii(raw: unknown): string | null {
  const src = asSource(raw) as ({ currency?: string; moneda_necitita?: unknown } | null);
  /*
   * ⚠ SI CAND N-AM PUTUT CITI CODUL. Marketplace-ul a trimis o moneda pe care n-am inteles-o;
   * `currency` de pe comanda e cea mai buna presupunere, si poate fi chiar „RON". Fara semnul
   * asta, lista arata o comanda obisnuita — desi cele doua porti de bani o refuza deja:
   * rambursul nu se precompleteaza si factura automata nu pleaca. Comerciantul ar fi cautat
   * degeaba de ce nu merge.
   */
  if (src?.moneda_necitita === true) return "?";
  const c = src?.currency;
  return typeof c === "string" && c.toUpperCase() !== "RON" ? c.toUpperCase() : null;
}

function asSource(raw: unknown): OrderSource | null {
  if (!raw || typeof raw !== "object") return null;
  return raw as OrderSource;
}

function titleCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function deviceFromUA(ua?: string): OrderOrigin["device"] | undefined {
  if (!ua) return undefined;
  const s = ua.toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(s)) return "Tabletă";
  if (/mobile|android|iphone|ipod|windows phone/.test(s)) return "Mobil";
  return "Desktop";
}

const PAID_MEDIA = /^(cpc|ppc|paid|paidsocial|paid_social|cpm|display|retargeting)$/;

// utm_source token -> {label, channel}. Paid variants handled separately.
function fromUtmSource(source: string, paid: boolean): { label: string; channel: OriginChannel } {
  const s = source.toLowerCase();
  if (/(google)/.test(s)) return paid ? { label: "Google Ads", channel: "paid" } : { label: "Google", channel: "search" };
  if (/(facebook|fb|meta)/.test(s)) return paid ? { label: "Facebook Ads", channel: "paid" } : { label: "Facebook", channel: "social" };
  if (/(instagram|^ig$)/.test(s)) return paid ? { label: "Instagram Ads", channel: "paid" } : { label: "Instagram", channel: "social" };
  if (/tiktok/.test(s)) return paid ? { label: "TikTok Ads", channel: "paid" } : { label: "TikTok", channel: "social" };
  if (/youtube/.test(s)) return { label: "YouTube", channel: paid ? "paid" : "social" };
  if (/(pinterest)/.test(s)) return { label: "Pinterest", channel: "social" };
  if (/(twitter|^x$|t\.co)/.test(s)) return { label: "X (Twitter)", channel: "social" };
  if (/(email|newsletter|mailchimp|klaviyo|brevo|sendgrid|mail)/.test(s)) return { label: "Email", channel: "email" };
  if (/(bing)/.test(s)) return { label: "Bing", channel: "search" };
  return { label: titleCase(source), channel: paid ? "paid" : "referral" };
}

function fromReferrer(host: string): { label: string; channel: OriginChannel } {
  const h = host.toLowerCase();
  if (/google\./.test(h)) return { label: "Google (căutare)", channel: "search" };
  if (/bing\./.test(h)) return { label: "Bing", channel: "search" };
  if (/(yahoo)\./.test(h)) return { label: "Yahoo", channel: "search" };
  if (/duckduckgo/.test(h)) return { label: "DuckDuckGo", channel: "search" };
  if (/(facebook|fb)\.|l\.facebook|lm\.facebook/.test(h)) return { label: "Facebook", channel: "social" };
  if (/instagram/.test(h)) return { label: "Instagram", channel: "social" };
  if (/tiktok/.test(h)) return { label: "TikTok", channel: "social" };
  if (/youtube|youtu\.be/.test(h)) return { label: "YouTube", channel: "social" };
  if (/pinterest/.test(h)) return { label: "Pinterest", channel: "social" };
  if (/(twitter|t\.co|^x\.com)/.test(h)) return { label: "X (Twitter)", channel: "social" };
  return { label: host, channel: "referral" };
}

export function deriveOrigin(raw: unknown): OrderOrigin {
  const src = asSource(raw);
  const device = deviceFromUA(src?.user_agent);

  // No attribution at all (older orders): we only know it's from the store.
  /* ⚠ `easysales` e stampila procesarii, nu atribuire: fara filtrul asta, o comanda fara nicio
     atribuire ar fi trecut din „Magazin online" in „Direct" doar fiindca a plecat in easySales. */
  if (!src || Object.keys(src).filter((k) => k !== "user_agent" && k !== "easysales").length === 0) {
    return { label: "Magazin online", channel: "store", device };
  }

  // Marketplace orders (About You, Trendyol, ...) carry an explicit channel marker.
  const marketplace = (src as { marketplace?: string }).marketplace;
  if (marketplace) {
    return {
      label: MARKETPLACE_ORIGINI[marketplace]?.label ?? titleCase(marketplace),
      channel: "store",
      marketplace,
      device,
    };
  }

  const medium = (src.utm_medium ?? "").toLowerCase();
  const hasClickId = !!(src.gclid || src.fbclid || src.ttclid);
  const paid = hasClickId || PAID_MEDIA.test(medium);

  // Recovery campaigns (abandoned-cart emails/SMS).
  const campaign = (src.utm_campaign ?? "").toLowerCase();
  if (/recover|abandon|cos-abandonat|cart/.test(campaign) || (src.utm_source ?? "").toLowerCase() === "recovery") {
    return { label: "Coș recuperat", channel: "email", detail: src.utm_campaign, device };
  }

  if (src.utm_source) {
    const { label, channel } = fromUtmSource(src.utm_source, paid);
    const detail = src.utm_campaign || src.utm_medium || undefined;
    return { label, channel, detail, device };
  }

  // Click ids without an explicit utm_source.
  if (src.gclid) return { label: "Google Ads", channel: "paid", device };
  if (src.fbclid) return { label: "Facebook Ads", channel: "paid", device };
  if (src.ttclid) return { label: "TikTok Ads", channel: "paid", device };

  if (src.referrer) {
    const { label, channel } = fromReferrer(src.referrer);
    return { label, channel, detail: src.referrer, device };
  }

  // Explicit direct touch, or attribution with only landing/device info.
  return { label: "Direct", channel: "direct", device };
}
