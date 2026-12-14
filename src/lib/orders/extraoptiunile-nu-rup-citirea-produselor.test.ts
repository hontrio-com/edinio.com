import { strict as assert } from "node:assert";
import { test, describe, afterEach } from "node:test";
import { readFileSync } from "node:fs";
import { raporteazaCumparareaMeta } from "./meta-comanda";
import { raporteazaCumparareaTikTok } from "./tiktok-comanda";

/*
 * ════════════════════════════════════════════════════════════════════════
 * EXTRAOPTIUNILE NU RUP CITIREA PRODUSELOR                         (14.12.2026)
 * ════════════════════════════════════════════════════════════════════════
 *
 * O extraoptiune (ambalaj cadou, comanda cu prioritate) sta in `orders.items` ca linie obisnuita, cu
 * `product_id` de forma `extra_<id>`. Trei locuri strangeau ID-urile liniilor si le cereau din `products`
 * cu `.in("id", …)`: pagina de confirmare (pixelii din browser), Conversions API (Meta) si Events API
 * (TikTok). Coloana e `uuid`, iar PostgREST refuza TOT raspunsul cand o valoare nu se poate converti
 * (400, 22P02). `supabase-js` nu arunca, deci `produse ?? []` facea din refuz o lista goala: variantele
 * comenzii plecau cu ID-ul PRODUSULUI, pe care niciun articol din catalog nu-l poarta.
 *
 * ⚠ MASURAT pe productie, 14.12.2026: cererea `products?id=in.(<uuid>,extra_ambalaj)` raspunde 400 cu
 * `invalid input syntax for type uuid: "extra_ambalaj"`. In 90 de zile: 35 de comenzi de vitrina cu
 * extraoptiuni, 12 dintre ele la un magazin cu pixel, niciuna cu un produs cu variante. Deci defectul era
 * armat, nu a apucat sa strice ceva.
 *
 * ⚠ Baza de proba de aici se poarta ca PostgREST: celelalte baze de proba ale acestor module intorc
 * linistite randurile potrivite, deci n-aveau cum sa vada defectul.
 */

const viu = (cale: string) => readFileSync(cale, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });

type Apel = { url: string; corp?: Record<string, unknown> };
function fetchFals(json: unknown) {
  const apeluri: Apel[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    apeluri.push({ url: String(url), corp: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return apeluri;
}

/* Scris aici de mana, nu luat din cod: proba nu are voie sa creada regula pe care o pazeste. */
const UUID_POSTGRES = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ca PostgREST: o singura valoare din `.in("id", …)` care nu e uuid refuza tot raspunsul. */
function bazaCaPostgrest(tabele: Record<string, Record<string, unknown>[]>) {
  const cerute: unknown[][] = [];
  const admin = {
    from(tabel: string) {
      const randuri = tabele[tabel] ?? [];
      const filtre: [string, unknown][] = [];
      const lant: Record<string, unknown> = {
        select: () => lant,
        eq: (c: string, v: unknown) => { filtre.push([c, v]); return lant; },
        in: (c: string, v: unknown[]) => {
          if (tabel === "products") cerute.push(v);
          const strain = c === "id" ? v.find((x) => typeof x !== "string" || !UUID_POSTGRES.test(x)) : undefined;
          if (strain !== undefined) {
            return Promise.resolve({ data: null, error: { code: "22P02", message: `invalid input syntax for type uuid: "${String(strain)}"` } });
          }
          return Promise.resolve({ data: randuri.filter((r) => v.includes(r[c])), error: null });
        },
        maybeSingle: async () => ({ data: randuri.find((r) => filtre.every(([c, v]) => r[c] === v)) ?? null, error: null }),
        upsert: async () => ({ error: null }),
        update: () => ({ eq: async () => ({ error: null }) }),
      };
      return lant;
    },
  };
  return { admin: admin as never, cerute };
}

const PID = "9fca598b-313b-471f-b365-738b02bef486";
const cuVariante = {
  variants: {
    enabled: true,
    options: [{ id: "o1", name: "Culoare", values: ["Gri", "Rosu"] }],
    combinations: [
      { id: "gri", title: "Gri", price: "", compare_at_price: "", sku: "", stock_quantity: "", image: "", enabled: true },
      { id: "rosu-vechi", title: "Rosu", price: "", compare_at_price: "", sku: "", stock_quantity: "", image: "", enabled: true },
    ],
  },
};

/* O husa cu varianta (linie de vitrina: varianta e coapta in nume) si un ambalaj cadou. */
const comanda = {
  id: "33333333-4444-4555-8666-777777777777", business_id: "biz", total: 105,
  items: [
    { product_id: PID, name: "Husa (Rosu)", price: 90, quantity: 1 },
    { product_id: "extra_ambalaj", name: "Ambalaj cadou", price: 15, quantity: 1 },
  ],
  customer_name: "Ion Popescu", customer_email: "ion@exemplu.ro", customer_phone: "0722123456",
  shipping_address: { city: "Cluj-Napoca", county: "Cluj", postal_code: "400001" },
  order_source: { user_agent: "Mozilla/5.0", client_ip: "86.120.1.2" },
  payment_method: "cash_on_delivery", payment_status: "unpaid",
};
const magazin = { id: "biz", slug: "m", custom_domain: "m.ro" };

describe("o comanda cu extraoptiune isi pastreaza ID-urile de varianta", () => {
  test("⚠ Meta, de pe server: varianta pleaca cu ID-ul ei din catalog, nu cu al produsului", async () => {
    const apeluri = fetchFals({ events_received: 1 });
    const { admin, cerute } = bazaCaPostgrest({
      orders: [comanda], businesses: [magazin], meta_comenzi_raportate: [],
      store_settings: [{
        business_id: "biz", marketing_config: { facebook_pixel_id: "123456789012345", facebook_capi_activ: true },
        meta_capi_config: { access_token: "EAAtoken", pixel_id: "123456789012345" }, cookie_banner_config: { enabled: false },
      }],
      products: [{ id: PID, page_sections: cuVariante }],
    });
    assert.equal(await raporteazaCumparareaMeta(comanda.id, admin), "trimisa");
    assert.deepEqual(cerute, [[PID]], "extraoptiunea a ajuns in `.in()`: PostgREST refuza toata citirea");
    const date = (apeluri[0].corp?.data as { custom_data?: { content_ids?: string[] } }[])[0].custom_data;
    assert.ok(date?.content_ids?.includes(`${PID}-rosu-vechi`), `varianta a plecat fara ID-ul ei: ${JSON.stringify(date?.content_ids)}`);
    assert.ok(!date?.content_ids?.includes(PID), "varianta a plecat cu ID-ul produsului, care nu e un articol din catalog");
  });

  test("⚠ TikTok, de pe server: la fel", async () => {
    const apeluri = fetchFals({ code: 0 });
    const { admin, cerute } = bazaCaPostgrest({
      orders: [comanda], businesses: [magazin], tiktok_comenzi_raportate: [],
      store_settings: [{
        business_id: "biz", marketing_config: { tiktok_pixel_id: "D69ESQRC77U0KGAU8B90", tiktok_capi_activ: true },
        tiktok_capi_config: { access_token: "TTtoken", pixel_id: "D69ESQRC77U0KGAU8B90" }, cookie_banner_config: { enabled: false },
      }],
      products: [{ id: PID, page_sections: cuVariante }],
    });
    assert.equal(await raporteazaCumparareaTikTok(comanda.id, admin), "trimisa");
    assert.deepEqual(cerute, [[PID]], "extraoptiunea a ajuns in `.in()`: PostgREST refuza toata citirea");
    const date = (apeluri[0].corp?.data as { properties?: { content_ids?: string[] } }[])[0].properties;
    assert.ok(date?.content_ids?.includes(`${PID}-rosu-vechi`), `varianta a plecat fara ID-ul ei: ${JSON.stringify(date?.content_ids)}`);
    assert.ok(!date?.content_ids?.includes(PID), "varianta a plecat cu ID-ul produsului, care nu e un articol din catalog");
  });

  test("⚠ pagina de confirmare (pixelii din browser) cere din `products` numai uuid-uri", () => {
    const confirmare = viu("src/app/(public)/[slug]/confirm/page.tsx");
    assert.match(confirmare, /const idsProduse = \[\.\.\.new Set\(orderItems\.map\(\(i\) => i\.product_id\)\.filter\(esteUuid\)\)\];/);
    assert.match(confirmare, /\.in\("id", idsProduse\)/);
    assert.doesNotMatch(confirmare, /i\.product_id\)\.filter\(\(x\): x is string => !!x\)/, "filtrul vechi lasa extraoptiunile sa treaca");
  });
});
