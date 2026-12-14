import { strict as assert } from "node:assert";
import { test, describe } from "node:test";
import { readFileSync } from "node:fs";
import { utilizatorulPentruGoogle, normalizeazaEmailulGoogle, normalizeazaTelefonulGoogle, sha256Hex } from "./date-client";
import { parseIdConversieAds, parseEtichetaAds, conversieCumparare, cosPentruConversie, pleacaConversiaAds, pleacaCosulAds, merchantLegat } from "./conversie";
import { CAMPURI_MERCHANT_PENTRU_COS } from "./cos-comanda";
import { offerIdVarianta, idOfertaDupaTitlu } from "@/lib/google-merchant/id-oferta";
import { areAcordPentru } from "@/lib/cookie-consent";

/*
 * ═══════════════════════════════════════════════════════════════════════════
 * GOOGLE ADS: CONFORM DOCUMENTATIEI                                (18.09.2026)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠ EXPUNEREA MASURATA: un SINGUR magazin are tag Google in productie, iar acela e un `G-` (GA4), fara
 * eticheta de conversie. Zero magazine cu `AW-`, zero comenzi cu `gclid`. Integrarea n-a masurat niciodata
 * nimic in Google Ads, deci probele sunt singura plasa.
 *
 * ═══ CE A SCOS AUDITUL ═══
 *
 *  1. `send_to` se compunea din `google_tag_id`, care poate fi un ID GA4: conversia pleca intr-un container
 *     care nu stie ce e o conversie Ads. Cu datele de azi, chiar asa ar fi plecat.
 *  2. Nu existau enhanced conversions (datele hash-uite ale clientului).
 *  3. Tagul Google statea sub categoria „analiza”: cine accepta marketingul dar refuza analiza nu trimitea
 *     nicio conversie, iar `analytics_storage` pleca mereu `granted`.
 *  4. Articolele n-aveau nici `id`-ul din Merchant Center, nici `google_business_vertical`, deci
 *     remarketingul dinamic n-avea ce arata.
 */

const viu = (cale: string) => readFileSync(cale, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ── 1. Enhanced conversions: normalizarea si hash-ul, pe exemplele lor ────────────
describe("enhanced conversions: datele omului", () => {
  test("⚠ exact hash-urile din documentatie (email, telefon E.164, prenume, nume)", () => {
    assert.equal(sha256Hex("jdoe@example.com"), "a8af8341993604f29cd4e0e5a5a4b5d48c575436c38b28abbfd7d481f345d5db");
    assert.equal(sha256Hex("+11231234567"), "e9d3eef677f9a3b19820f92696be53d646ac4cea500e5f8fd08b00bc6ac773b1");
    assert.equal(sha256Hex("john"), "96d9632f363564cc3032521409cf22a852f2032eec099ed5967c0d000cec607a");
    assert.equal(sha256Hex("doe"), "799ef92a11af918e3fb741df42934f3b568ed2d93ac1df74f1b8d41a27932a6f");
    const u = utilizatorulPentruGoogle({ email: "  JDoe@Example.com " })!;
    assert.equal(u.sha256_email_address, "a8af8341993604f29cd4e0e5a5a4b5d48c575436c38b28abbfd7d481f345d5db");
  });

  test("⚠ punctele se scot DOAR din gmail.com si googlemail.com", () => {
    assert.equal(normalizeazaEmailulGoogle("j.o.h.n.doe@gmail.com"), "johndoe@gmail.com");
    assert.equal(normalizeazaEmailulGoogle("J.Doe@GoogleMail.com"), "jdoe@googlemail.com");
    assert.equal(normalizeazaEmailulGoogle("j.doe@yahoo.com"), "j.doe@yahoo.com", "punctul e parte din adresa la alt furnizor");
    assert.equal(normalizeazaEmailulGoogle("nu-e-email"), undefined);
    assert.equal(normalizeazaEmailulGoogle("  ION@exemplu.RO "), "ion@exemplu.ro");
  });

  test("telefonul in E.164, cu `+` si prefixul tarii", () => {
    assert.equal(normalizeazaTelefonulGoogle("0722 123 456"), "+40722123456");
    assert.equal(normalizeazaTelefonulGoogle("(+1) 123-123-4567", "US"), "+11231234567");
    assert.equal(normalizeazaTelefonulGoogle("123"), undefined);
    assert.equal(normalizeazaTelefonulGoogle("0722 123 456 789 012 345"), undefined, "peste 15 cifre nu e E.164");
    assert.equal(normalizeazaTelefonulGoogle("0722123456", "romania"), "+40722123456", "o tara fara forma a inlocuit Romania");
    const u = utilizatorulPentruGoogle({ email: "a@b.ro", telefon: "0722123456" })!;
    assert.equal(u.sha256_phone_number, sha256Hex("+40722123456"));
  });

  test("⚠ fara email nu se trimite nimic: telefonul singur nu e o potrivire valida", () => {
    assert.equal(utilizatorulPentruGoogle({ telefon: "0722123456" }), null);
    assert.equal(utilizatorulPentruGoogle({}), null);
    const doarEmail = utilizatorulPentruGoogle({ email: "a@b.ro" })!;
    assert.deepEqual(Object.keys(doarEmail), ["sha256_email_address"]);
    for (const v of Object.values(doarEmail)) assert.match(v, /^[0-9a-f]{64}$/);
  });
});

// ── 2. Conversia: unde pleaca ─────────────────────────────────────────────────────
describe("conversia Google Ads", () => {
  test("⚠⚠ un ID GA4 NU primeste conversii: fara `AW-` nu pleaca nimic", () => {
    assert.equal(conversieCumparare("G-76XBCVV0P2", "abc123XYZ", { orderId: "c1", valoare: 10 }), null);
    assert.equal(conversieCumparare("GT-ABCD123", "abc123XYZ", { orderId: "c1", valoare: 10 }), null);
    assert.equal(parseIdConversieAds("G-76XBCVV0P2"), null);
    assert.equal(parseIdConversieAds("aw-123456789"), "AW-123456789");
    assert.equal(parseIdConversieAds("AW-123456789/abc123XYZ"), "AW-123456789", "forma lipita intreaga");
  });

  test("forma trimisa: `send_to`, valoarea rotunjita, moneda si `transaction_id`", () => {
    const c = conversieCumparare("AW-123456789", "abc123XYZ", { orderId: "11111111-2222", valoare: 189.905 })!;
    assert.deepEqual(c, {
      send_to: "AW-123456789/abc123XYZ",
      value: 189.91,
      currency: "RON",
      transaction_id: "11111111-2222",
    });
  });

  test("fara eticheta, sau fara comanda, nu se trimite nimic", () => {
    assert.equal(conversieCumparare("AW-123456789", null, { orderId: "c1", valoare: 10 }), null);
    assert.equal(conversieCumparare("AW-123456789", "ab", { orderId: "c1", valoare: 10 }), null, "eticheta prea scurta");
    assert.equal(conversieCumparare("AW-123456789", "abc123XYZ", { orderId: "", valoare: 10 }), null);
    assert.equal(parseEtichetaAds("AW-123/abc123XYZ"), "abc123XYZ");
    assert.equal(parseEtichetaAds("are spatii"), null);
  });
});

// ── 2b. Cosul din conversie („conversions with cart data”) ───────────────────────
/*
 * ⚠ EXPUNEREA MASURATA pe productie, 14.12.2026: 4 magazine trimit conversii (ID `AW-` si eticheta), toate cu
 * Merchant Center legat; in septembrie nu era niciunul. Documentatia a fost recitita in aceeasi zi
 * (support.google.com/google-ads, raspunsurile 14943675, 14944137, 16564103 si 16300258).
 */
describe("cosul din conversia Google Ads", () => {
  const FARA_TVA = { cota: 0, preturiCuTva: true };

  test("⚠ exact exemplul din documentatie: aceleasi chei, aceleasi valori", () => {
    /* „Example of Google tag implementation with cart data”: partea dintre „Start” si „End of CwCD Parameters”. */
    const cos = cosPentruConversie(
      [{ id: "P12345", quantity: 2, price: 12.5 }, { id: "P67890", quantity: 1, price: 30 }],
      { reducere: 1.5, tva: FARA_TVA, merchant: { contId: "98765", tara: "us", limba: "en" } },
    );
    assert.deepEqual(cos, {
      items: [{ id: "P12345", quantity: 2, price: 12.5 }, { id: "P67890", quantity: 1, price: 30 }],
      discount: 1.5,
      aw_merchant_id: 98765,
      aw_feed_country: "US",
      aw_feed_language: "EN",
    });
    assert.equal(typeof cos!.aw_merchant_id, "number", "`aw_merchant_id` e un intreg, nu un text");
  });

  test("⚠ pretul e al unei bucati, FARA TVA: „excluding tax, shipping, and any transaction level discounts”", () => {
    const cuTva = cosPentruConversie([{ id: "a", price: 121, quantity: 3 }], { reducere: 12.1, tva: { cota: 21, preturiCuTva: true } })!;
    assert.deepEqual(cuTva, { items: [{ id: "a", quantity: 3, price: 100 }], discount: 10 });
    /* Preturi fara TVA (TVA-ul se adauga la total): suma de pe linie e deja cea ceruta. */
    const peste = cosPentruConversie([{ id: "a", price: 121, quantity: 3 }], { reducere: 12.1, tva: { cota: 21, preturiCuTva: false } })!;
    assert.deepEqual(peste, { items: [{ id: "a", quantity: 3, price: 121 }], discount: 12.1 });
    const cota9 = cosPentruConversie([{ id: "a", price: 10.9, quantity: 1 }], { reducere: 0, tva: { cota: 9, preturiCuTva: true } })!;
    assert.equal(cota9.items[0].price, 10);
  });

  test("cantitatea e un intreg („Integer”), iar fara articole nu exista cos", () => {
    const cos = cosPentruConversie([{ id: "a", price: 10, quantity: 2.9 }, { id: "b", price: 10, quantity: 0 }, { id: "", price: 10, quantity: 1 }], { reducere: 0, tva: FARA_TVA })!;
    assert.deepEqual(cos.items, [{ id: "a", quantity: 2, price: 10 }]);
    assert.equal(cosPentruConversie([], { reducere: 5, tva: FARA_TVA }), null);
    assert.equal(cosPentruConversie([{ id: "a", price: 10, quantity: 0 }], { reducere: 5, tva: FARA_TVA }), null);
    /* Un pret negativ nu e un pret: nu scade venitul celorlalte articole. */
    assert.equal(cosPentruConversie([{ id: "a", price: -5, quantity: 1 }], { reducere: 0, tva: FARA_TVA })!.items[0].price, 0);
  });

  test("⚠ campurile optionale lipsesc cand n-au o forma valida, nu pleaca goale", () => {
    const linie = [{ id: "a", price: 10, quantity: 1 }];
    assert.deepEqual(Object.keys(cosPentruConversie(linie, { reducere: 0, tva: FARA_TVA })!), ["items"]);
    assert.deepEqual(Object.keys(cosPentruConversie(linie, { reducere: 0, tva: FARA_TVA, merchant: null })!), ["items"]);
    const stricat = cosPentruConversie(linie, { reducere: -3, tva: FARA_TVA, merchant: { contId: "12ab", tara: "Romania", limba: "romana" } })!;
    assert.deepEqual(Object.keys(stricat), ["items"]);
    /* Contul: numai cifre („1e3” si „0x1F” sunt numere pentru JavaScript, nu conturi) si un intreg exact. */
    for (const contId of ["1e3", "0x1F", "12.5", " 123 ", "", "12345678901234567890"]) {
      assert.equal("aw_merchant_id" in cosPentruConversie(linie, { reducere: 0, tva: FARA_TVA, merchant: { contId } })!, false, contId);
    }
    assert.equal(cosPentruConversie(linie, { reducere: 0, tva: FARA_TVA, merchant: { contId: "5332871645" } })!.aw_merchant_id, 5332871645);
    /* Reducerea nu poate trece de marfa din cos. */
    assert.equal(cosPentruConversie(linie, { reducere: 999, tva: FARA_TVA })!.discount, 10);
  });

  test("⚠ cosul nu calca nicio cheie a conversiei: valoarea ramane totalul comenzii", () => {
    const conversie = conversieCumparare("AW-123456789", "abc123XYZ", { orderId: "c1", valoare: 189.9 })!;
    const cos = cosPentruConversie([{ id: "a", price: 10, quantity: 1 }], { reducere: 1, tva: FARA_TVA, merchant: { contId: "1", tara: "RO", limba: "ro" } })!;
    assert.deepEqual(Object.keys(cos).filter((k) => k in conversie), []);
    const eveniment = { ...conversie, ...cos };
    assert.equal(eveniment.value, 189.9);
    assert.equal(eveniment.send_to, "AW-123456789/abc123XYZ");
    assert.equal(eveniment.transaction_id, "c1");
  });

  test("⚠ „pleaca o conversie?” raspunde exact ca functia care o compune", () => {
    const cazuri = [
      {},
      { google_tag_id: "G-76XBCVV0P2", google_ads_conversion_label: "abc123XYZ" },
      { google_tag_id: "AW-5550001", google_ads_conversion_label: "abc123XYZ" },
      { google_tag_id: "AW-5550001" },
      { google_ads_conversion_id: "AW-123456789" },
      { google_ads_conversion_id: "AW-123456789", google_ads_conversion_label: "ab" },
      { google_ads_conversion_id: "AW-123456789", google_ads_conversion_label: "abc123XYZ" },
      { google_ads_conversion_id: "AW-123456789/abc123XYZ", google_ads_conversion_label: "AW-123456789/abc123XYZ" },
      /* ID-ul de conversie scris, dar stricat: tagul NU il inlocuieste (`??`, nu `||`), ca in `FbPurchaseEvent`. */
      { google_ads_conversion_id: "nu-e-id", google_tag_id: "AW-5550001", google_ads_conversion_label: "abc123XYZ" },
      { google_ads_conversion_id: null, google_tag_id: "AW-5550001", google_ads_conversion_label: "abc123XYZ" },
      { google_ads_conversion_id: "", google_tag_id: "AW-5550001", google_ads_conversion_label: "abc123XYZ" },
    ];
    const raspunsuri = cazuri.map((mk) => pleacaConversiaAds(mk));
    assert.deepEqual(raspunsuri, [false, false, true, false, false, false, true, true, false, true, false]);
    for (const mk of cazuri) {
      const c = mk as { google_ads_conversion_id?: string | null; google_tag_id?: string; google_ads_conversion_label?: string };
      const compusa = conversieCumparare(c.google_ads_conversion_id ?? c.google_tag_id, c.google_ads_conversion_label, { orderId: "c1", valoare: 10 });
      assert.equal(pleacaConversiaAds(mk), compusa !== null, JSON.stringify(mk));
    }
    assert.equal(pleacaConversiaAds(null), false);
    assert.equal(pleacaConversiaAds(undefined), false);
  });

  test("⚠⚠ cosul pleaca numai cu Merchant Center legat in Edinio", () => {
    const mk = { google_ads_conversion_id: "AW-123456789", google_ads_conversion_label: "abc123XYZ" };
    assert.equal(pleacaCosulAds(mk, true), true);
    assert.equal(pleacaCosulAds(mk, "true"), true, "cum il citeste si cronul feedului: `->>connected = 'true'`");
    for (const nelegat of [false, null, undefined, "false", "", 1, {}]) assert.equal(pleacaCosulAds(mk, nelegat), false, String(nelegat));
    assert.equal(pleacaCosulAds({ google_ads_conversion_id: "AW-123456789" }, true), false, "fara eticheta nu pleaca nicio conversie");
    assert.equal(pleacaCosulAds(null, true), false);
    assert.equal(merchantLegat(true), true);
    assert.equal(merchantLegat("TRUE"), false);
  });
});

// ── 3. Remarketingul dinamic: ID-ul din Merchant Center ───────────────────────────
describe("remarketing dinamic", () => {
  const PID = "9fca598b-313b-471f-b365-738b02bef486";
  const cuVariante = {
    variants: {
      enabled: true,
      options: [{ id: "o1", name: "Marime", values: ["S", "M"] }],
      combinations: [
        { id: "s", title: "S", uid: "aaaabbbbccccdddd", enabled: true },
        { id: "m", title: "M", uid: "eeeeffff00001111", enabled: true },
      ],
    },
  };

  test("⚠ ID-ul articolului e CHIAR oferta din Merchant Center", () => {
    assert.equal(idOfertaDupaTitlu(PID, cuVariante, "S"), offerIdVarianta(PID, { id: "s", title: "S", uid: "aaaabbbbccccdddd" }));
    assert.equal(idOfertaDupaTitlu(PID, cuVariante, "S"), `${PID}-s`);
    assert.equal(idOfertaDupaTitlu(PID, {}, null), PID, "produsul simplu are ca oferta chiar ID-ul lui");
    assert.equal(idOfertaDupaTitlu(PID, cuVariante, "o marime stearsa"), PID, "o combinatie negasita nu inventeaza alta oferta");
  });

  test("⚠ combinatia cu slug lung pastreaza forma stabila, nu una taiata", () => {
    const lung = { id: "180x200-cm-alb-cu-model-imprimat", title: "180x200 cm alb", uid: "1234567890abcdef" };
    const id = offerIdVarianta(PID, lung);
    assert.ok(id.length <= 50, `ID-ul are ${id.length} caractere`);
    assert.equal(id, `${PID.replace(/-/g, "")}-1234567890abcdef`);
  });
});

// ── 4. Poarta de consimtamant: regula, nu componenta ─────────────────────────────
describe("ce se incarca sub ce acord", () => {
  const acord = (analytics: boolean, marketing: boolean) => ({ necessary: true as const, analytics, marketing, functional: false });

  test("⚠ o poarta cu mai multe categorii se deschide la ORICARE dintre ele", () => {
    /*
     * Regula a fost scrisa pentru tagul Google (18.09.2026). Din 25.11.2026 el nu mai sta dupa poarta: se
     * incarca la orice vizita, in consent mode avansat (`lib/eticheta-google/corp.test.ts`). Regula ramane a
     * portii, pentru orice tracker pus sub mai multe categorii.
     */
    assert.equal(areAcordPentru(acord(true, false), ["analytics", "marketing"]), true);
    assert.equal(areAcordPentru(acord(false, true), ["analytics", "marketing"]), true, "acordul de marketing nu ajungea la Google Ads");
    assert.equal(areAcordPentru(acord(false, false), ["analytics", "marketing"]), false);
    assert.equal(areAcordPentru(null, ["analytics", "marketing"]), false, "fara nicio decizie nu se incarca nimic");
    assert.equal(areAcordPentru(acord(true, true), []), false);
    assert.equal(areAcordPentru(acord(true, false), ["marketing"]), false, "pixelii de marketing nu pleaca pe acordul de analiza");
  });
});

// ── 5. Cablarea care cere un browser ──────────────────────────────────────────────
describe("cablarea din pagini", () => {
  test("⚠ tagul Google nu mai sta dupa poarta, iar semnalele urmeaza fiecare categoria lui", () => {
    /*
     * Din 25.11.2026 eticheta nu mai sta dupa `ConsentGate`: scriptul ei e scris de server in pagina, iar la
     * magazinele cu reclame Google eticheta de reclame poate porni cu semnalele refuzate (Google Ads nu o gasea
     * pe site). Ordinea comenzilor si fiecare fel de raspuns sunt RULATE in `lib/eticheta-google/corp.test.ts`;
     * aici ramane legatura dintre semnale si categorii.
     */
    const invelis = viu("src/app/(public)/[slug]/layout.tsx");
    assert.doesNotMatch(invelis, /<ConsentGate[^>]*>\s*<GoogleTag/, "eticheta Google a ajuns iar dupa poarta de consimtamant");
    const corp = readFileSync("src/lib/eticheta-google/corp.ts", "utf8");
    /* `a` e acordul pentru analiza, `m` cel pentru marketing: vezi `spune(a, m)` din script. */
    assert.match(corp, /analytics_storage: a \? 'granted' : 'denied'/);
    assert.match(corp, /ad_storage: m \? 'granted' : 'denied'/);
    assert.match(corp, /ad_user_data: m \? 'granted' : 'denied'/);
    assert.match(corp, /ad_personalization: m \? 'granted' : 'denied'/);
    /* Semnalele pleaca INAINTEA oricarui `config`, altfel tagul apuca sa masoare fara ele. */
    assert.ok(corp.indexOf("${consimtamant}") > 0 && corp.indexOf("${consimtamant}") < corp.indexOf("gtag('config'"), "consimtamantul se declara dupa config");
  });

  test("⚠ ID-ul de conversie e un tag in sine si ajunge in runtime", () => {
    const invelis = viu("src/app/(public)/[slug]/layout.tsx");
    assert.match(invelis, /const adsConversionId = parseIdConversieAds\(mc\?\.google_ads_conversion_id\) \?\? parseIdConversieAds\(googleTagId\);/);
    assert.match(invelis, /\[googleTagId, gaMeasurementId, adsConversionId\]/, "ID-ul Ads nu primeste `config`, deci conversia n-are unde ajunge");
    assert.ok(readFileSync("src/lib/eticheta-google/corp.ts", "utf8").includes("w.__edinioGoogleAds = { id: '${ads}' };"));
  });

  test("⚠ achizitia: datele hash-uite se pun INAINTEA conversiei", () => {
    const eveniment = viu("src/components/public/FbPurchaseEvent.tsx");
    /* Prin `gtagDateleClientului`: datele omului pleaca numai cu acordul de marketing (eticheta se incarca la toti). */
    assert.match(eveniment, /gtagDateleClientului\(utilizatorGoogle\);/);
    assert.doesNotMatch(eveniment, /gtagRaw\("set", "user_data"/, "datele clientului ocolesc intrebarea despre acord");
    assert.match(eveniment, /const conversie = conversieCumparare\(googleAdsConversionId \?\? googleTagId, googleAdsConversionLabel,/);
    assert.ok(
      eveniment.indexOf("gtagDateleClientului(utilizatorGoogle)") > 0
        && eveniment.indexOf("gtagDateleClientului(utilizatorGoogle)") < eveniment.indexOf("conversieCumparare("),
      "`user_data` se pune dupa conversie, deci conversia pleaca fara potrivire",
    );
    const confirmare = viu("src/app/(public)/[slug]/confirm/page.tsx");
    assert.match(confirmare, /utilizatorGoogle = utilizatorulPentruGoogle\(\{/);
    assert.match(confirmare, /if \(marketingConfig\?\.google_ads_conversion_id\) \{/, "datele se calculeaza si fara ID de conversie");
  });

  test("⚠ articolele poarta ID-ul de oferta, iar `google_business_vertical` se pune intr-un singur loc", () => {
    const runtime = viu("src/lib/marketing.ts");
    assert.match(runtime, /google_business_vertical: "retail"/);
    assert.match(runtime, /const ads = \(window as unknown as \{ __edinioGoogleAds\?: \{ id\?: string \} \}\)\.__edinioGoogleAds;/);
    assert.match(runtime, /if \(!ads\?\.id \|\| !Array\.isArray\(data\.items\) \|\| data\.items\.length === 0\) return data;/);
    for (const pagina of ["ProductPageClassic", "ProductPageDetailed"]) {
      const cod = viu(`src/components/storefront/sections/product/${pagina}.tsx`);
      assert.match(cod, /idOferta: selectedCombo \? offerIdVarianta\(product\.id, selectedCombo\) : \(variantsData \? null : product\.id\)/, pagina);
      assert.match(cod, /\.\.\.\(produsCuVariante \? \{\} : \{ id: productId \}\)/, `${pagina}: view_item`);
    }
    assert.match(viu("src/lib/storefront/cart/track-add.ts"), /\.\.\.\(idOferta \? \{ id: idOferta \} : \{\}\)/);
    assert.match(viu("src/components/ministore/MiniStoreRenderer.tsx"), /idOfertaDupaTitlu\(line\.productId, quickAddProduct\?\.page_sections, line\.variantTitle\)/);
    const confirmare = viu("src/app/(public)/[slug]/confirm/page.tsx");
    assert.match(confirmare, /idOfertaDupaTitlu\(i\.product_id, ps, i\.variant_title \|\| titluDinNumeleLiniei\(i\.name, ps\)\)/);
    assert.match(confirmare, /const idOferta = iduriOferta\[k\];/, "ID-urile calculate nu ajung in articolele achizitiei");
    assert.match(confirmare, /\.\.\.\(idOferta \? \{ id: idOferta \} : \{\}\)/);
  });

  test("⚠ cu cos, evenimentul e `purchase`; fara el, ramane `conversion`", () => {
    const eveniment = viu("src/components/public/FbPurchaseEvent.tsx");
    /* „Only "purchase" events will be processed for cart data.” */
    assert.ok(
      eveniment.includes(`if (conversie) gtagRaw("event", cosGoogle ? "purchase" : "conversion", cosGoogle ? { ...conversie, ...cosGoogle } : conversie);`),
      "cosul nu mai pleaca odata cu conversia, sau pleaca sub alt nume de eveniment",
    );
    assert.match(eveniment, /continutMeta, continutTikTok, cosGoogle\]\);/, "cosul lipseste din dependintele efectului");
    assert.match(eveniment, /cosGoogle\?: CosConversie \| null;/);
  });

  test("⚠ pagina de confirmare: cosul se socoteste sub aceeasi regula ca in conector, din comanda inghetata", () => {
    const confirmare = viu("src/app/(public)/[slug]/confirm/page.tsx");
    assert.match(confirmare, /const setariMerchant = storeSettings as SetariMerchantBrute \| null;/);
    assert.match(confirmare, /const cuCosAds = pleacaCosulAds\(marketingConfig, setariMerchant\?\.gmc_conectat\);/);
    assert.match(confirmare, /if \(cuCosAds\) \{\s*cosGoogle = cosulComenzii\(/, "cosul se socoteste si cand nu pleaca");
    /* Fara `cuCosAds` aici, un magazin doar cu tag `AW-` si eticheta n-ar mai citi produsele, deci n-ar avea ID-uri. */
    assert.match(confirmare, /\|\| !!marketingConfig\?\.google_ads_conversion_id \|\| cuCosAds;/);
    assert.match(confirmare, /cosGoogle=\{cosGoogle\}/, "cosul socotit nu ajunge la eveniment");
    /* Regimul si cota de pe COMANDA, nu setarea de azi a magazinului. */
    assert.match(confirmare, /regimPretComanda = order\.prices_include_vat \?\? null;/);
    assert.match(confirmare, /items: orderItems, vat_rate: vatRate, prices_include_vat: regimPretComanda,/);
    assert.match(confirmare, /discount_amount: discountAmount, card_discount_amount: cardDiscountAmount, cod_discount_amount: codDiscountAmount,/);
    /* Poarta feedului are nevoie de pretul din catalog (`pretulDinCatalogMinte`), nu doar de variante. */
    assert.match(confirmare, /\.select\("id, price, page_sections"\)\.in\("id", idsProduse\)/);
    assert.match(confirmare, /produseCitite\.set\(p\.id, p\);/);
  });

  test("⚠ din configurarea Merchant Center pagina cere numai patru campuri: tokenul contului nu ajunge in ea", () => {
    const confirmare = viu("src/app/(public)/[slug]/confirm/page.tsx");
    const cereri = [...confirmare.matchAll(/\.select\("([^"]*)"\)/g)].map((m) => m[1]).filter((s) => s.includes("google_merchant_config"));
    assert.equal(cereri.length, 1, "configurarea Merchant Center se citeste intr-un singur loc");
    const coloane = cereri[0].split(",").map((c) => c.trim());
    const deMerchant = coloane.filter((c) => c.includes("google_merchant_config"));
    assert.deepEqual(deMerchant.sort(), Object.entries(CAMPURI_MERCHANT_PENTRU_COS).map(([nume, cale]) => `${nume}:${cale}`).sort());
    for (const c of deMerchant) assert.match(c, /^gmc_[a-z]+:google_merchant_config->>?[a-z_]+$/, `„${c}” nu e un camp anume`);
    assert.ok(!cereri[0].includes("refresh_token"));
  });

  test("⚠ conectorul Hontrio anunta cosul cu aceeasi regula", () => {
    assert.match(viu("src/lib/hontrio/magazin.ts"), /cos: pleacaCosulAds\(mk, gmc\?\.connected\)/);
  });

  test("eticheta nu se poate salva fara ID-ul de conversie", () => {
    const actiuni = viu("src/lib/actions/marketing.actions.ts");
    assert.match(actiuni, /const idAds = parseIdConversieAds\(config\.google_ads_conversion_id\);/);
    assert.match(actiuni, /if \(!idAds\) \{\s*return \{ ok: false, error: "Eticheta de conversie are nevoie de ID-ul de conversie Google Ads/);
  });
});
