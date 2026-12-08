"use server";

import { revalidatePath } from "next/cache";
import { curataBrand } from "@/lib/dashboard/branduri";
import { dupaRaspuns } from "@/lib/marketplace/dupa-raspuns";
import { proiecteazaImediat } from "@/lib/storefront/catalog/proiector";
import { maybeSyncMailchimpProduct, maybeSyncMailchimpProductsBulk } from "@/lib/mailchimp-sync";
import { maybeSyncBrevoProduct, maybeSyncBrevoProductsBulk } from "@/lib/brevo-sync";
import { maybeSyncKlaviyoProduct, maybeSyncKlaviyoProductsBulk } from "@/lib/klaviyo-sync";
import { createClient } from "@/lib/supabase/server";
import { bucatiDeIduri } from "@/lib/supabase/id-chunks";
import { limitaDeProduse } from "@/lib/plan-limits";
import { deleteOrphanImages } from "@/lib/r2-cleanup";
import type { DefinitiePersonalizare } from "@/lib/customization/definitie";
import { logError } from "@/lib/error-logger";
import { resolveUniqueProductSlug } from "@/lib/slug";
import { readBundleConfig } from "@/lib/bundles";
import { construiesteTrepte, mesajProblemaTrepte, problemaMonotonie } from "@/lib/storefront/quantity-tiers";
import { enqueueGmcSync, enqueueGmcStergereMany, enqueueGmcSyncMany } from "@/lib/google-merchant/queue";
import {
  enqueueOlxSync, enqueueOlxStergereMany, enqueueOlxSyncMany,
  enqueueOlxRetragereInainteDeStergere,
} from "@/lib/olx/queue";
import { enqueueAboutYouSync, enqueueAboutYouStergereMany, enqueueAboutYouSyncMany } from "@/lib/aboutyou/queue";
import { enqueueTrendyolSync, enqueueTrendyolStergereMany, enqueueTrendyolSyncMany } from "@/lib/trendyol/queue";
import {
  enqueueEmagPretMany, enqueueEmagRetragereInainteDeStergere,
  enqueueEmagSync, enqueueEmagSyncMany,
} from "@/lib/emag/queue";
import { problemaPersonalizarii } from "@/lib/customization/salvare";
import { magazinulMeu } from "@/lib/acces/magazin";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulCate, detaliulPretului, detaliulPreturilorInMasa, detaliulNumelui } from "@/lib/echipa/detalii-jurnal";
import { abonamentulMagazinului, numaraProduseleMagazinului } from "@/lib/abonament/magazin";

interface ProductData {
  name: string;
  slug?: string | null;
  description?: string;
  price: number;
  compare_at_price?: number | null;
  category?: string;
  shipping_class?: string | null;
  sku?: string;
  images: string[];
  track_inventory: boolean;
  stock_quantity?: number | null;
  is_featured: boolean;
  is_active: boolean;
  weight_grams?: number | null;
  page_sections?: {
    specifications?: { label: string; value: string }[];
    quantity_tiers?: { enabled: boolean; tier2_price: number; tier2_badge: string; tier3_price: number; tier3_badge: string };
    stock_status?: string;
    /** Termenul de livrare la precomanda (vezi `lib/storefront/precomanda.ts`). */
    termen_precomanda?: string | null;
    low_stock_threshold?: number | null;
    dimensions?: { length: number; width: number; height: number };
    seo?: { title: string; description: string };
    variants?: {
      enabled: boolean;
      options: { id: string; name: string; values: string[] }[];
      combinations: { id: string; title: string; price: string; sku: string; enabled: boolean }[];
    };
    /*
     * ⚠ Forma vine din MODULUL PUR, nu se mai enumera aici.
     *
     * Cheile erau scrise de mana, iar `type` era doar `string` — deci tocmai copia care scrie in
     * baza nu prindea un tip inventat, si nici nu stia de cele patru tipuri noi. Un camp adaugat in
     * formular ar fi ajuns in `page_sections` fara ca nimic sa-l fi verificat pe drum.
     *
     * ⚠ Ce chiar apara datele e `normalizeazaDefinitia`, la CITIRE: ea arunca ce nu intelege, si
     * ruleaza si peste randurile care exista deja in baza. Tipul de aici e un contract, nu o poarta.
     */
    customization?: DefinitiePersonalizare;
    google?: {
      gtin?: string; brand?: string; mpn?: string; google_product_category?: string;
      condition?: string; gender?: string; age_group?: string;
      color?: string; size?: string; material?: string;
      custom_label_0?: string; custom_label_1?: string; custom_label_2?: string; custom_label_3?: string; custom_label_4?: string;
      unit_pricing_measure?: string; unit_pricing_base_measure?: string;
    };
  };
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

// Garanteaza slug unic per magazin: daca "tricou" e luat, returneaza "tricou-2", "tricou-3", etc.
// excludeProductId: la editare, ignora produsul curent (ca sa nu se auto-incrementeze inutil).
async function resolveUniqueSlug(
  supabase: ServerClient,
  businessId: string,
  rawSlug: string | null | undefined,
  excludeProductId?: string,
): Promise<string | null> {
  return resolveUniqueProductSlug(supabase, businessId, rawSlug, excludeProductId);
}

// Mesaj prietenos cand o coliziune de slug scapa de dedup (ex. race intre 2 salvari).
function isSlugConflict(error: { code?: string | null; message: string }) {
  return error.code === "23505" && error.message.includes("slug");
}

/**
 * Un pachet nu are voie sa coste mai putin decat o cantitate mai mica.
 *
 * Verificarea sta pe SERVER, nu doar in formular: `createProduct` si
 * `updateProduct` scriu `page_sections` cu `as never`, deci nici tipurile nu
 * apara, iar orice cale care ocoleste formularul — import, un tab vechi, un
 * viitor API — intra direct in baza.
 *
 * Se verifica pe pretul de BAZA si, la produsele variabile, pe fiecare pret de
 * combinatie: in modul suma fixa cazul cel mai defavorabil e varianta cea mai
 * scumpa, fiindca un pachet fix e cu atat mai probabil sub o bucata cu cat
 * bucata e mai scumpa.
 */
function problemaTrepteProdus(data: ProductData): string | null {
  const ps = (data.page_sections ?? null) as { quantity_tiers?: unknown; variants?: { enabled?: boolean; combinations?: Array<{ enabled?: boolean; price?: unknown }> } } | null;
  const cfg = ps?.quantity_tiers;
  if (!cfg) return null;

  const preturi = new Set<number>();
  const baza = Number(data.price);
  if (Number.isFinite(baza) && baza > 0) preturi.add(baza);
  if (ps?.variants?.enabled && Array.isArray(ps.variants.combinations)) {
    for (const c of ps.variants.combinations) {
      const n = Number(c?.price);
      if (c?.enabled && Number.isFinite(n) && n > 0) preturi.add(n);
    }
  }

  for (const unit of preturi) {
    const problema = problemaMonotonie(construiesteTrepte(cfg, unit));
    if (problema) return mesajProblemaTrepte(problema);
  }
  return null;
}

export async function createProduct(businessId: string, data: ProductData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "produse.editeaza");
  if (!biz) return { error: "Magazin negasit" };

  const problemaTrepte = problemaTrepteProdus(data);
  if (problemaTrepte) return { error: problemaTrepte };
  /*
   * ⚠ Aceeasi regula ca la trepte: ce nu se poate SERVI nu se salveaza in tacere.
   * Vezi `problemaPersonalizarii` — se raporteaza, nu se rescrie.
   */
  const problemaPers = problemaPersonalizarii(data.page_sections);
  if (problemaPers) return { error: problemaPers };

  // Check plan product limit. Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md), deci si
  // limita se numara pe magazin: al doilea magazin are abonamentul si limita lui. Vezi `lib/abonament/magazin.ts`.
  // Din abonamentul intreg: in testarea gratuita limita e a planului Basic (`limitaDeProduse`).
  const limit = limitaDeProduse(await abonamentulMagazinului(supabase, businessId));
  const count = await numaraProduseleMagazinului(supabase, businessId);

  if (limit !== Infinity && count >= limit) {
    return { error: `Ai atins limita de ${limit} produse pentru planul tau. Upgradeaza planul pentru mai multe produse.` };
  }

  const slug = await resolveUniqueSlug(supabase, businessId, data.slug);

  const { data: created, error } = await supabase.from("products").insert({
    business_id: businessId,
    name: data.name.trim(),
    slug,
    description: data.description?.trim() || null,
    price: data.price,
    compare_at_price: data.compare_at_price || null,
    category: data.category?.trim() || null,
    shipping_class: data.shipping_class ?? null,
    sku: data.sku?.trim() || null,
    images: data.images,
    track_inventory: data.track_inventory,
    stock_quantity: data.track_inventory ? (data.stock_quantity ?? 0) : null,
    is_featured: data.is_featured,
    is_active: data.is_active,
    weight_grams: data.weight_grams ?? null,
    page_sections: (data.page_sections ?? {}) as never,
  }).select("id").single();

  if (error) {
    logError({ action: "createProduct", message: error.message, details: { code: error.code, hint: error.hint, businessId }, userId: user.id });
    return { error: isSlugConflict(error) ? "Exista deja un produs cu acest link (slug). Alege altul." : "Eroare la salvare. Incearca din nou." };
  }
  if (created?.id) dupaRaspuns(() => enqueueGmcSync(businessId, created.id, created.id, "upsert"), "enqueueGmcSync", businessId);
  if (created?.id) dupaRaspuns(() => enqueueOlxSync(businessId, created.id, created.id, "upsert"), "enqueueOlxSync", businessId);
  if (created?.id) dupaRaspuns(() => enqueueAboutYouSync(businessId, created.id, created.id, "upsert"), "enqueueAboutYouSync", businessId);
  if (created?.id) dupaRaspuns(() => enqueueTrendyolSync(businessId, created.id, created.id, "upsert", true), "enqueueTrendyolSync", businessId);
  if (created?.id) dupaRaspuns(() => enqueueEmagSync(businessId, created.id, created.id, "oferta", true), "enqueueEmagSync", businessId);
  if (created?.id) dupaRaspuns(() => maybeSyncMailchimpProduct({ businessId, action: "upsert", product: { id: created.id, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncMailchimpProduct", businessId);
  if (created?.id) dupaRaspuns(() => maybeSyncBrevoProduct({ businessId, action: "upsert", product: { id: created.id, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncBrevoProduct", businessId);
  if (created?.id) dupaRaspuns(() => maybeSyncKlaviyoProduct({ businessId, action: "upsert", product: { id: created.id, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncKlaviyoProduct", businessId);
  // Proiectia catalogului se face SINCRON, inainte de revalidare: altfel
  // comerciantul salveaza si isi vede magazinul cu datele vechi pana trece
  // cronul. Nu arunca niciodata — randul e deja in coada.
  await proiecteazaImediat(businessId);
  revalidatePath("/dashboard/products");
  return { success: true };
}

export async function updateProduct(productId: string, businessId: string, data: ProductData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "produse.editeaza");
  if (!biz) return { error: "Magazin negasit" };

  const problemaTrepte = problemaTrepteProdus(data);
  if (problemaTrepte) return { error: problemaTrepte };
  /*
   * ⚠ Aceeasi regula ca la trepte: ce nu se poate SERVI nu se salveaza in tacere.
   * Vezi `problemaPersonalizarii` — se raporteaza, nu se rescrie.
   */
  const problemaPers = problemaPersonalizarii(data.page_sections);
  if (problemaPers) return { error: problemaPers };

  /*
   * ⚠ SI `is_active`, nu doar imaginile.
   *
   * Din el se afla daca produsul TOCMAI a fost activat — singurul moment in care un
   * produs care n-a fost niciodata pe marketplace trebuie publicat. Vezi mai jos.
   */
  const { data: oldProduct } = await supabase
    .from("products")
    .select("images, is_active, price, name")
    .eq("id", productId)
    .eq("business_id", businessId)
    .single();

  const slug = await resolveUniqueSlug(supabase, businessId, data.slug, productId);

  const { data: randeAtinse, error } = await supabase.from("products").update({
    name: data.name.trim(),
    slug,
    description: data.description?.trim() || null,
    price: data.price,
    compare_at_price: data.compare_at_price || null,
    category: data.category?.trim() || null,
    shipping_class: data.shipping_class ?? null,
    sku: data.sku?.trim() || null,
    images: data.images,
    track_inventory: data.track_inventory,
    stock_quantity: data.track_inventory ? (data.stock_quantity ?? 0) : null,
    is_featured: data.is_featured,
    is_active: data.is_active,
    weight_grams: data.weight_grams ?? null,
    page_sections: (data.page_sections ?? {}) as never,
    updated_at: new Date().toISOString(),
  })
    .eq("id", productId).eq("business_id", businessId)
    /*
     * `is_bundle: false` — pe SCRIERE, nu doar pe citire.
     *
     * Formularul obisnuit reconstruieste `page_sections` de la zero si nu cunoaste
     * cheia `bundle`, iar aici se scrie inlocuire: o singura salvare lasa
     * `is_bundle = true` cu configul sters, pachetul continua sa se vanda la
     * pretul lui inghetat, iar `expandBundleStock` scade stocul RANDULUI DE
     * PACHET in loc de componente. Filtrul pus doar pe pagina de editare acopera
     * doar ce se deschide de acolo: functia asta e export dintr-un modul
     * „use server”, deci un tab ramas deschis inainte de deploy sau o cerere
     * reluata ajung direct aici.
     */
    .eq("is_bundle", false)
    .select("id");

  if (error) {
    logError({ action: "updateProduct", message: error.message, details: { code: error.code, hint: error.hint, productId, businessId }, userId: user.id });
    return { error: isSlugConflict(error) ? "Exista deja un produs cu acest link (slug). Alege altul." : "Eroare la salvare. Incearca din nou." };
  }
  // Zero randuri inseamna ca tinta e un pachet: altfel salvarea „reuseste” mut.
  if (!randeAtinse || randeAtinse.length === 0) {
    return { error: "Pachetele se editeaza din sectiunea Pachete, nu din formularul de produs." };
  }

  // Clean up removed images from R2 — but only those no other product still
  // references (duplicated products share the same image URLs).
  if (oldProduct?.images && Array.isArray(oldProduct.images)) {
    const newSet = new Set(data.images);
    const removed = (oldProduct.images as string[]).filter((url) => !newSet.has(url));
    void deleteOrphanImages(supabase, businessId, removed, { excludeProductId: productId });
  }

  dupaRaspuns(() => enqueueGmcSync(businessId, productId, productId, "upsert"), "enqueueGmcSync", businessId);
  dupaRaspuns(() => enqueueOlxSync(businessId, productId, productId, "upsert"), "enqueueOlxSync", businessId);
  dupaRaspuns(() => enqueueAboutYouSync(businessId, productId, productId, "upsert"), "enqueueAboutYouSync", businessId);
  /*
   * ═══ ⚠ ACTIVAREA E NASTEREA, PENTRU MARKETPLACE (24.08.2026) ═══
   *
   * `publicaSiFaraOferta` e steagul care ingaduie publicarea automata, si e restrans
   * dinadins: fara el, orice atingere a unui produs — o marire de pret in masa, o
   * schimbare de categorie — ar fi trimis pe eMAG tot ce a atins.
   *
   * Dar `createProduct` il da, iar `updateProduct` nu — si atunci un produs care intra in
   * magazin INACTIV nu se publica niciodata. Asta se intampla la:
   *
   *   duplicare      — `duplicateProduct` scrie `is_active: false` si nu anunta pe nimeni
   *   import CSV     — produsele pot veni inactive
   *   creare ca ciorna, activata mai tarziu
   *
   * ⚠ Si nu se poate da la creare in schimb: un produs inactiv NU e sarit la trimitere, e
   * publicat cu `status: 0`. Deci am fi creat oferte in catalogul lor pentru ciorne pe
   * care comerciantul nu s-a hotarat inca sa le vanda.
   *
   * Momentul corect e cel in care el spune „da”: trecerea din inactiv in activ.
   */
  const tocmaiActivat = oldProduct?.is_active === false && data.is_active === true;

  dupaRaspuns(() => enqueueTrendyolSync(businessId, productId, productId, "upsert", tocmaiActivat), "enqueueTrendyolSync", businessId);
  dupaRaspuns(() => enqueueEmagSync(businessId, productId, productId, "oferta", tocmaiActivat), "enqueueEmagSync", businessId);
  dupaRaspuns(() => maybeSyncMailchimpProduct({ businessId, action: "upsert", product: { id: productId, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncMailchimpProduct", businessId);
  dupaRaspuns(() => maybeSyncBrevoProduct({ businessId, action: "upsert", product: { id: productId, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncBrevoProduct", businessId);
  dupaRaspuns(() => maybeSyncKlaviyoProduct({ businessId, action: "upsert", product: { id: productId, name: data.name, price: data.price, slug, image: (data.images?.[0] as string | undefined) ?? null } }), "maybeSyncKlaviyoProduct", businessId);
  // Proiectia catalogului se face SINCRON, inainte de revalidare: altfel
  // comerciantul salveaza si isi vede magazinul cu datele vechi pana trece
  // cronul. Nu arunca niciodata — randul e deja in coada.
  await proiecteazaImediat(businessId);
  /* Pretul e o fapta sensibila: in jurnalul magazinului ramane de la cat la cat (PLAN.md 5.7). Neschimbat, nimic. */
  const pretSchimbat = detaliulPretului(data.name, oldProduct?.price, data.price);
  if (pretSchimbat) {
    await noteazaFaptaCuDetaliu({
      magazinId: businessId, contId: user.id, actiune: "produse.pret_schimbat", permisiune: "produse.editeaza",
      tintaTip: "produs", tintaId: productId, detalii: { ...pretSchimbat },
    });
  }
  revalidatePath("/dashboard/products");
  return { success: true };
}

export async function duplicateProduct(productId: string, businessId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "produse.editeaza");
  if (!biz) return { error: "Magazin negasit" };

  // Check plan product limit. Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md), deci si
  // limita se numara pe magazin: al doilea magazin are abonamentul si limita lui. Vezi `lib/abonament/magazin.ts`.
  // Din abonamentul intreg: in testarea gratuita limita e a planului Basic (`limitaDeProduse`).
  const limit = limitaDeProduse(await abonamentulMagazinului(supabase, businessId));
  const count = await numaraProduseleMagazinului(supabase, businessId);

  if (limit !== Infinity && count >= limit) {
    return { error: `Ai atins limita de ${limit} produse. Upgradeaza planul.` };
  }

  /*
   * ⚠ `.eq("is_bundle", false)`, ca in `updateProduct` — gasit verificand auditul, nu de el.
   *
   * Fara filtru, duplicarea unui PACHET citea randul de pachet si il insera fara `is_bundle`,
   * iar coloana are `default false`. Iesea un produs SIMPLU la pretul inghetat al pachetului,
   * purtand un `page_sections.bundle` pe care nimeni nu-l mai citeste (toti cititorii se uita
   * intai la coloana). Copia se vindea la pretul unui set, dar livra o singura bucata — si prima
   * salvare din formular i-ar fi sters tacut si cheia `bundle`.
   *
   * Astazi butonul nici nu se ofera pe pachete (`produse-filtre.ts` le scoate din lista), deci
   * poarta inchide un cap care se deschide la prima schimbare de filtru.
   */
  const { data: original } = await supabase
    .from("products")
    .select("*")
    .eq("id", productId)
    .eq("business_id", businessId)
    .eq("is_bundle", false)
    .single();

  if (!original) return { error: "Produs negasit" };

  const slug = await resolveUniqueSlug(
    supabase,
    businessId,
    original.slug ? `${original.slug}-copie` : null,
  );

  const { data: created, error } = await supabase.from("products").insert({
    business_id: businessId,
    name: `${original.name} (copie)`,
    slug,
    description: original.description,
    price: original.price,
    compare_at_price: original.compare_at_price,
    category: original.category,
    shipping_class: original.shipping_class,
    sku: original.sku ? `${original.sku}-COPY` : null,
    images: original.images,
    track_inventory: original.track_inventory,
    stock_quantity: original.stock_quantity,
    is_featured: false,
    is_active: false,
    weight_grams: original.weight_grams,
    page_sections: original.page_sections as never,
  }).select("id").single();

  if (error) {
    logError({ action: "duplicateProduct", message: error.message, details: { code: error.code, hint: error.hint, productId, businessId }, userId: user.id });
    return { error: isSlugConflict(error) ? "Exista deja un produs cu acest link (slug). Alege altul." : "Eroare la duplicare." };
  }
  // Proiectia catalogului se face SINCRON, inainte de revalidare: altfel
  // comerciantul salveaza si isi vede magazinul cu datele vechi pana trece
  // cronul. Nu arunca niciodata — randul e deja in coada.
  await proiecteazaImediat(businessId);
  revalidatePath("/dashboard/products");
  // Intoarcem id-ul ca UI-ul sa deschidă direct editarea copiei.
  return { success: true, id: created.id };
}

/**
 * Pachetele care contin produsul asta si care ar ramane incomplete fara el.
 *
 * `deleteProduct` stergea componenta si pleca: pachetul ramanea publicat, cu
 * pretul lui, listand randuri „Produs indisponibil” si refuzand orice comanda la
 * ultimul pas. Asa a ajuns „Pachet Femei” nevandabil pe 2026-07-28, fara ca
 * cineva sa afle. Sunt 12 pachete in tot sistemul, deci interogarea e gratuita.
 */
async function dezactiveazaPacheteleCu(
  supabase: Awaited<ReturnType<typeof createClient>>, businessId: string, productIds: string[],
): Promise<void> {
  if (productIds.length === 0) return;
  const { data: pachete } = await supabase
    .from("products").select("id, page_sections")
    .eq("business_id", businessId).eq("is_bundle", true).eq("is_active", true);
  const sters = new Set(productIds);
  const afectate = (pachete ?? [])
    .filter((b) => (readBundleConfig(b.page_sections)?.items ?? []).some((i) => sters.has(i.product_id)))
    .map((b) => b.id);
  if (afectate.length === 0) return;
  // Fail-closed: mai bine un pachet ascuns decat unul publicat pe care nimeni
  // nu-l poate cumpara. Comerciantul il vede in lista de pachete, marcat.
  // Pe bucati, ca peste tot unde id-urile ajung in adresa (vezi `id-chunks.ts`):
  // aici lista e de obicei scurta, dar „de obicei” nu e o limita.
  for (const bucata of bucatiDeIduri(afectate)) {
    const { error } = await supabase.from("products").update({ is_active: false }).in("id", bucata).eq("business_id", businessId);
    if (error) {
      logError({ action: "dezactiveazaPacheteleCu", message: error.message, details: { businessId, afectate: bucata }, severity: "error" });
      return;
    }
  }
  // Feedurile sunt cozi de PUSH: fara sincronizare, oferta ramane activa si „in
  // stoc" in Merchant Center dupa ce magazinul tocmai a stins pachetul — adica
  // exact divergenta pagina-vs-feed din care ies suspendarile. Toate celelalte
  // cai de scriere din fisierul asta sincronizeaza; asta nu o facea.
  dupaRaspuns(() => enqueueGmcSyncMany(businessId, afectate), "enqueueGmcSyncMany", businessId);
  dupaRaspuns(() => enqueueOlxSyncMany(businessId, afectate), "enqueueOlxSyncMany", businessId);
  dupaRaspuns(() => enqueueAboutYouSyncMany(businessId, afectate), "enqueueAboutYouSyncMany", businessId);
  dupaRaspuns(() => enqueueTrendyolSyncMany(businessId, afectate), "enqueueTrendyolSyncMany", businessId);
  /* ⚠ „pret”, nu „oferta”: functia asta schimba DOAR `is_active` pe pachetele care
     contineau produsul atins. La eMAG asta e `status` pe oferta, adica `offer/save`.
     Pe ruta grea ar fi plecat documentatia intreaga a fiecarui pachet, ca sa se
     schimbe un singur numar. */
  dupaRaspuns(() => enqueueEmagPretMany(businessId, afectate), "enqueueEmagPretMany", businessId);
}

export async function deleteProduct(productId: string, businessId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, "produse.sterge");
  if (!biz) return { error: "Magazin negasit" };

  // Fetch images before deleting
  const { data: product } = await supabase
    .from("products")
    .select("images, name")
    .eq("id", productId)
    .eq("business_id", businessId)
    .single();

  /*
   * ═══ ⚠ OFERTELE eMAG SE CITESC ÎNAINTE DE ȘTERGERE (audit 24.08.2026) ═══
   *
   * `emag_offers.product_id` devine `null` la ștergere (`on delete set null`), deci după
   * linia de mai jos nu se mai poate afla ce oferte avea produsul. Iar retragerea pusă la
   * coadă cu `product_id: null` era ȘTEARSĂ de cron înainte să trimită ceva.
   *
   * ⚠ Rezultatul, până azi: comerciantul ștergea produsul din magazin și continua să
   * primească comenzi eMAG pentru marfă pe care n-o mai avea. Anulările le plătea el, în
   * bani și în punctaj la ei.
   *
   * Se face ÎNAINTE și se așteaptă: pus cu `void` după ștergere, ar fi citit o legătură
   * deja ruptă.
   */
  /*
   * ═══ ⚠ SI SE OPRESTE DACA NU S-A PUTUT PROGRAMA (25.08.2026) ═══
   *
   * Pana acum functia intorcea `void`, deci raspunsul ei nu se putea citi: o citire
   * picata a `emag_offers` dadea `data: null`, lista de oferte iesea goala, si totul
   * arata exact ca „produsul asta n-a fost niciodata pe eMAG”. Produsul se stergea, iar
   * oferta ramanea la VANZARE acolo.
   *
   * ⚠ Iar dupa stergere nu mai e nimic de reparat: `on delete set null` rupe
   * `emag_offers.product_id`, deci nici macar nu se mai poate afla ce oferte erau ale
   * lui. Comerciantul afla cand primeste o comanda pentru marfa pe care n-o mai are.
   *
   * ⚠ NU se asteapta dupa eMAG — ar fi o legatura de retea intre „sterg un produs” si
   * „raspunde marketplace-ul”. Se asteapta doar ca lucrarea sa fie SCRISA in coada; de
   * acolo cronul o duce singur, cu reincercari.
   */
  const retragerea = await enqueueEmagRetragereInainteDeStergere(businessId, [productId]);
  if (retragerea.fel === "nesigur") {
    return {
      error: "Produsul n-a fost șters: retragerea ofertei de pe eMAG nu s-a putut programa "
        + `(${retragerea.motiv}) Încearcă din nou peste câteva momente.`,
    };
  }
  /*
   * ⚠ SI OLX, DIN ACELASI MOTIV (30.08.2026, tarziu). Retragerea lui se punea la coada DUPA
   * stergere, prin `dupaRaspuns`, iar `enqueueOlxSync` e dinadins non-throwing: o punere la coada
   * picata lasa anuntul ACTIV la OLX pentru un produs care nu mai exista nicaieri. Marfa se vinde
   * acolo, iar comerciantul afla cand primeste comanda.
   *
   * ⚠ Nu se asteapta dupa OLX — doar ca lucrarea sa fie SCRISA.
   */
  const retragereaOlx = await enqueueOlxRetragereInainteDeStergere(businessId, [productId]);
  if (retragereaOlx.fel === "nesigur") {
    return {
      error: "Produsul n-a fost șters: retragerea anunțului de pe OLX nu s-a putut programa "
        + `(${retragereaOlx.motiv}) Încearcă din nou peste câteva momente.`,
    };
  }

  const { error } = await supabase.from("products").delete()
    .eq("id", productId).eq("business_id", businessId);

  if (error) {
    logError({ action: "deleteProduct", message: error.message, details: { code: error.code, hint: error.hint, productId, businessId }, userId: user.id });
    return { error: "Eroare la stergere." };
  }
  await dezactiveazaPacheteleCu(supabase, businessId, [productId]);

  // Clean up R2 images — but only those no other product still references
  // (the deleted product's row is already gone, so it won't self-match).
  if (product?.images && Array.isArray(product.images)) {
    void deleteOrphanImages(supabase, businessId, product.images as string[]);
  }

  // Remove from Google Merchant + OLX too (product_id is null — the row is now gone).
  dupaRaspuns(() => enqueueGmcSync(businessId, null, productId, "delete"), "enqueueGmcSync", businessId);
  dupaRaspuns(() => enqueueOlxSync(businessId, null, productId, "delete"), "enqueueOlxSync", businessId);
  dupaRaspuns(() => enqueueAboutYouSync(businessId, null, productId, "delete"), "enqueueAboutYouSync", businessId);
  dupaRaspuns(() => enqueueTrendyolSync(businessId, null, productId, "delete"), "enqueueTrendyolSync", businessId);
  /* ⚠ Retragerea eMAG s-a pus la coada MAI SUS, inainte de stergere: vezi nota de
     acolo. Pusa aici, ar fi citit o legatura deja rupta si n-ar fi trimis nimic. */
  dupaRaspuns(() => maybeSyncMailchimpProduct({ businessId, action: "delete", product: { id: productId, name: "", price: 0 } }), "maybeSyncMailchimpProduct", businessId);
  dupaRaspuns(() => maybeSyncBrevoProduct({ businessId, action: "delete", product: { id: productId, name: "", price: 0 } }), "maybeSyncBrevoProduct", businessId);
  dupaRaspuns(() => maybeSyncKlaviyoProduct({ businessId, action: "delete", product: { id: productId, name: "", price: 0 } }), "maybeSyncKlaviyoProduct", businessId);
  // Proiectia catalogului se face SINCRON, inainte de revalidare: altfel
  // comerciantul salveaza si isi vede magazinul cu datele vechi pana trece
  // cronul. Nu arunca niciodata — randul e deja in coada.
  await proiecteazaImediat(businessId);
  await noteazaFaptaCuDetaliu({
    magazinId: businessId, contId: user.id, actiune: "produse.produs_sters", permisiune: "produse.sterge",
    tintaTip: "produs", tintaId: productId, detalii: { ...detaliulNumelui(product?.name) },
  });
  revalidatePath("/dashboard/products");
  return { success: true };
}

// ── Bulk actions (Produsele mele: select many → one action) ──────────────────
export type BulkAction =
  | { kind: "active"; value: boolean }
  | { kind: "featured"; value: boolean }
  | { kind: "category"; value: string | null }
  /** Brandul (`page_sections.google.brand`); `null` il scoate. */
  | { kind: "brand"; value: string | null }
  | { kind: "price"; mode: "inc_pct" | "dec_pct" | "inc_amt" | "dec_amt" | "set"; amount: number }
  | { kind: "delete" };

/**
 * Plafonul de siguranta, ridicat de la 1000 (2026-08-11).
 *
 * ⚠ Vechiul 1000 nu era doar strimt, era GRESIT: `.in("id", ids)` pleaca in
 * ADRESA, iar marginea o respinge intre 600 si 700 de id-uri (masurat, vezi
 * `id-chunks.ts`). Deci plafonul statea PESTE pragul la care platforma cedeaza —
 * o selectie de exact 1000 trecea de verificare si pica dupa aceea cu „Eroare la
 * actiunea in masa", care il trimitea pe om sa reincerce ce n-avea cum sa mearga.
 *
 * Acum fiecare cerere merge pe bucati de `ID_PER_CERERE`, deci lungimea adresei
 * nu mai depinde de cate produse a ales omul. Ce ramane de pazit e TIMPUL: o
 * bucata inseamna un dus-intors, iar functia are un buget. La 20000 ies 100 de
 * cereri pentru pornit/oprit, ceea ce intra confortabil; peste, lucrarea
 * trebuie mutata pe o coada, nu strecurata intr-o apasare de buton.
 *
 * Cel mai mare catalog de azi are 3351 de produse.
 */
const MAX_BULK = 20000;

export async function bulkProductAction(
  businessId: string,
  productIds: string[],
  action: BulkAction,
): Promise<{ success: true; count: number } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };

  const ids = [...new Set((productIds ?? []).filter(Boolean))];
  if (ids.length === 0) return { error: "Niciun produs selectat." };
  if (ids.length > MAX_BULK) return { error: `Poti modifica cel mult ${MAX_BULK} produse odata.` };

  // Verify the business belongs to the user.
  /* Stergerea in masa cere `produse.sterge`, ca stergerea unui singur produs. */
  const cerinta = action?.kind === "delete" ? "produse.sterge" : "produse.editeaza";
  const { data: biz } = await magazinulMeu(supabase, user.id, businessId, cerinta);
  if (!biz) return { error: "Magazin negasit" };

  const now = new Date().toISOString();

  try {
    if (action.kind === "active" || action.kind === "featured") {
      const patch = action.kind === "active" ? { is_active: action.value } : { is_featured: action.value };
      /* Pe bucati: `.in()` intra in adresa, iar peste ~650 de id-uri cererea e
         respinsa la margine. Vezi `id-chunks.ts`. */
      let count = 0;
      for (const bucata of bucatiDeIduri(ids)) {
        const res = await supabase
          .from("products").update({ ...patch, updated_at: now }, { count: "exact" })
          .eq("business_id", businessId).in("id", bucata);
        if (res.error) throw res.error;
        count += res.count ?? bucata.length;
      }
      dupaRaspuns(() => enqueueGmcSyncMany(businessId, ids), "enqueueGmcSyncMany", businessId);
      dupaRaspuns(() => enqueueOlxSyncMany(businessId, ids), "enqueueOlxSyncMany", businessId);
      dupaRaspuns(() => enqueueAboutYouSyncMany(businessId, ids), "enqueueAboutYouSyncMany", businessId);
      dupaRaspuns(() => enqueueTrendyolSyncMany(businessId, ids), "enqueueTrendyolSyncMany", businessId);
      /*
       * ⚠ „pret”, nu „oferta”, si numai la ACTIVARE.
       *
       * `is_active` devine `status` pe oferta eMAG, iar starea se schimba prin
       * `offer/save` — ruta usoara. Trimisa pe `product_offer/save`, ar fi plecat
       * toata documentatia produsului ca sa se schimbe un singur numar.
       *
       * `is_featured` NU are corespondent la eMAG. Pus si el in coada, ar fi mancat
       * din cele 3 cereri pe secunda ale magazinului fara sa schimbe nimic acolo.
       */
      if (action.kind === "active") dupaRaspuns(() => enqueueEmagPretMany(businessId, ids), "enqueueEmagPretMany", businessId);
      if (action.kind === "active" && action.value === false) dupaRaspuns(() => maybeSyncMailchimpProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncMailchimpProductsBulk", businessId);
      else dupaRaspuns(() => maybeSyncMailchimpProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncMailchimpProductsBulk", businessId);
      if (action.kind === "active" && action.value === false) dupaRaspuns(() => maybeSyncBrevoProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncBrevoProductsBulk", businessId);
      else dupaRaspuns(() => maybeSyncBrevoProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncBrevoProductsBulk", businessId);
      if (action.kind === "active" && action.value === false) dupaRaspuns(() => maybeSyncKlaviyoProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncKlaviyoProductsBulk", businessId);
      else dupaRaspuns(() => maybeSyncKlaviyoProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncKlaviyoProductsBulk", businessId);
      await proiecteazaImediat(businessId);
      revalidatePath("/dashboard/products");
      return { success: true, count };
    }

    if (action.kind === "category") {
      const value = action.value?.trim() || null;
      let count = 0;
      for (const bucata of bucatiDeIduri(ids)) {
        const res = await supabase
          .from("products").update({ category: value, updated_at: now }, { count: "exact" })
          .eq("business_id", businessId).in("id", bucata);
        if (res.error) throw res.error;
        count += res.count ?? bucata.length;
      }
      dupaRaspuns(() => enqueueGmcSyncMany(businessId, ids), "enqueueGmcSyncMany", businessId);
      dupaRaspuns(() => enqueueOlxSyncMany(businessId, ids), "enqueueOlxSyncMany", businessId);
      dupaRaspuns(() => enqueueAboutYouSyncMany(businessId, ids), "enqueueAboutYouSyncMany", businessId);
      dupaRaspuns(() => enqueueTrendyolSyncMany(businessId, ids), "enqueueTrendyolSyncMany", businessId);
      dupaRaspuns(() => enqueueEmagSyncMany(businessId, ids), "enqueueEmagSyncMany", businessId);
      await proiecteazaImediat(businessId);
      revalidatePath("/dashboard/products");
      return { success: true, count };
    }

    if (action.kind === "brand") {
      /*
       * Prin functia din baza, nu printr-un `update` de aici: brandul sta ADANC in
       * `page_sections`, iar un `update` pe toata coloana ar fi rescris si restul
       * campurilor Google ale fiecarui produs cu ce stia browserul. Functia schimba
       * numai cheia `brand` (vezi `produse_seteaza_brandul`). Id-urile pleaca in
       * CORPUL cererii (RPC), deci n-au plafonul de adresa al lui `.in()`.
       */
      const brand = curataBrand(action.value) || null;
      const { data: atinse, error } = await supabase.rpc("produse_seteaza_brandul", {
        p_business: businessId, p_ids: ids, p_brand: brand,
      });
      if (error) throw error;
      const count = (atinse ?? []).length;
      /* Aceleasi cozi ca la categorie: brandul pleaca in toate feedurile si pe marketplace-uri. */
      dupaRaspuns(() => enqueueGmcSyncMany(businessId, ids), "enqueueGmcSyncMany", businessId);
      dupaRaspuns(() => enqueueOlxSyncMany(businessId, ids), "enqueueOlxSyncMany", businessId);
      dupaRaspuns(() => enqueueAboutYouSyncMany(businessId, ids), "enqueueAboutYouSyncMany", businessId);
      dupaRaspuns(() => enqueueTrendyolSyncMany(businessId, ids), "enqueueTrendyolSyncMany", businessId);
      dupaRaspuns(() => enqueueEmagSyncMany(businessId, ids), "enqueueEmagSyncMany", businessId);
      await proiecteazaImediat(businessId);
      revalidatePath("/dashboard/products");
      revalidatePath("/dashboard/products/brands");
      return { success: true, count };
    }

    if (action.kind === "delete") {
      /* Si citirea, si stergerea merg pe bucati: amandoua duc id-urile in
         adresa. Imaginile se strang din toate bucatile INAINTE de stergere —
         dupa aceea randurile nu mai exista si nu mai stie nimeni ce fisiere
         erau ale lor. */
      const rows: { id: string; images: unknown }[] = [];
      for (const bucata of bucatiDeIduri(ids)) {
        const res = await supabase
          .from("products").select("id, images").eq("business_id", businessId).in("id", bucata);
        if (res.error) throw res.error;
        rows.push(...((res.data ?? []) as { id: string; images: unknown }[]));
      }
      /* ⚠ Ofertele eMAG, din acelasi motiv ca imaginile de mai sus: `product_id` devine
         `null` la stergere, deci dupa bucla urmatoare nu se mai stie ce oferte erau ale
         lor. Se asteapta, nu se pune cu `void`. Vezi `deleteProduct`. */
      /* ⚠ Fail-closed, ca la stergerea unui singur produs: vezi nota lunga din
         `deleteProduct`. Aici cantareste si mai mult, fiindca o stergere in masa poate
         lasa sute de oferte la vanzare deodata. */
      const retragerea = await enqueueEmagRetragereInainteDeStergere(businessId, ids);
      if (retragerea.fel === "nesigur") {
        return {
          error: "Produsele n-au fost șterse: retragerea ofertelor de pe eMAG nu s-a putut "
            + `programa (${retragerea.motiv}) Încearcă din nou peste câteva momente.`,
        };
      }
      /* ⚠ Si OLX, la fel. Aici cantareste si mai mult: o stergere in masa poate lasa sute de
         anunturi la vanzare deodata. */
      const retragereaOlx = await enqueueOlxRetragereInainteDeStergere(businessId, ids);
      if (retragereaOlx.fel === "nesigur") {
        return {
          error: "Produsele n-au fost șterse: retragerea anunțurilor de pe OLX nu s-a putut "
            + `programa (${retragereaOlx.motiv}) Încearcă din nou peste câteva momente.`,
        };
      }

      for (const bucata of bucatiDeIduri(ids)) {
        const { error } = await supabase
          .from("products").delete().eq("business_id", businessId).in("id", bucata);
        if (error) throw error;
      }
      await dezactiveazaPacheteleCu(supabase, businessId, ids);
      // Reference-safe R2 cleanup + remove from Google Merchant.
      for (const r of rows ?? []) {
        if (Array.isArray(r.images)) void deleteOrphanImages(supabase, businessId, r.images as string[]);
      }
      /*
       * ═══ ⚠ ERAU 1360 DE CHEMARI, FIECARE CU CITIREA EI DE CONFIG (27.08.2026) ═══
       *
       * Cate una PE PRODUS, pe fiecare din cele patru integrari: la 340 de produse inseamna 1360
       * de drumuri la baza, toate DUPA raspuns. `after` tine instanta pana se termina, dar peste
       * durata maxima a functiei ce n-a apucat se TAIE — iar ce se taie sunt tocmai retragerile.
       * Produsul e sters la noi si ramane la vanzare pe marketplace, tacut.
       *
       * O citire de config si un lot de scriere, pe integrare. Aceeasi treaba, patru drumuri.
       */
      dupaRaspuns(() => enqueueGmcStergereMany(businessId, ids), "enqueueGmcStergereMany", businessId);
      dupaRaspuns(() => enqueueOlxStergereMany(businessId, ids), "enqueueOlxStergereMany", businessId);
      dupaRaspuns(() => enqueueAboutYouStergereMany(businessId, ids), "enqueueAboutYouStergereMany", businessId);
      dupaRaspuns(() => enqueueTrendyolStergereMany(businessId, ids), "enqueueTrendyolStergereMany", businessId);
      dupaRaspuns(() => maybeSyncMailchimpProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncMailchimpProductsBulk", businessId);
      dupaRaspuns(() => maybeSyncBrevoProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncBrevoProductsBulk", businessId);
      dupaRaspuns(() => maybeSyncKlaviyoProductsBulk({ businessId, ids, action: "delete" }), "maybeSyncKlaviyoProductsBulk", businessId);
      await proiecteazaImediat(businessId);
      await noteazaFaptaCuDetaliu({
        magazinId: businessId, contId: user.id, actiune: "produse.produse_sterse", permisiune: "produse.sterge",
        detalii: { ...detaliulCate((rows ?? []).length || ids.length, "produs", "produse") },
      });
      revalidatePath("/dashboard/products");
      return { success: true, count: (rows ?? []).length || ids.length };
    }

    // Price: needs per-product computation, so read → compute → update.
    if (action.kind === "price") {
      const amt = Number(action.amount);
      if (!Number.isFinite(amt) || amt < 0) return { error: "Valoare invalida." };
      /* Scrierile erau deja pe bucati de 20, dar CITIREA lua toate id-urile
         intr-un singur `.in()` — deci calea de pret cadea la fel de sus ca
         celelalte, doar ca la primul pas. */
      const rows: { id: string; price: number }[] = [];
      for (const bucata of bucatiDeIduri(ids)) {
        const res = await supabase
          .from("products").select("id, price").eq("business_id", businessId).in("id", bucata);
        if (res.error) throw res.error;
        rows.push(...((res.data ?? []) as { id: string; price: number }[]));
      }

      const compute = (price: number): number => {
        let p = price;
        switch (action.mode) {
          case "inc_pct": p = price * (1 + amt / 100); break;
          case "dec_pct": p = price * (1 - amt / 100); break;
          case "inc_amt": p = price + amt; break;
          case "dec_amt": p = price - amt; break;
          case "set": p = amt; break;
        }
        return Math.max(0, Math.round(p * 100) / 100);
      };

      let count = 0;
      // Update in small concurrent batches to avoid a long serial loop.
      const batch = 20;
      for (let i = 0; i < (rows ?? []).length; i += batch) {
        const slice = (rows ?? []).slice(i, i + batch);
        const results = await Promise.all(slice.map((r) =>
          supabase.from("products")
            .update({ price: compute(Number(r.price) || 0), updated_at: now })
            .eq("id", r.id).eq("business_id", businessId),
        ));
        count += results.filter((res) => !res.error).length;
      }
      dupaRaspuns(() => enqueueGmcSyncMany(businessId, ids), "enqueueGmcSyncMany", businessId);
      dupaRaspuns(() => enqueueOlxSyncMany(businessId, ids), "enqueueOlxSyncMany", businessId);
      dupaRaspuns(() => enqueueAboutYouSyncMany(businessId, ids), "enqueueAboutYouSyncMany", businessId);
      dupaRaspuns(() => enqueueTrendyolSyncMany(businessId, ids), "enqueueTrendyolSyncMany", businessId);
      /*
       * ⚠⚠ „pret”, NU „oferta”. AICI ERA CHIAR DEFECTUL VETDEPO, MUTAT LA eMAG.
       *
       * O schimbare de pret in masa punea in coada `op: "oferta"`, adica ruta
       * `product_offer/save` — cea care trimite documentatia INTREAGA a produsului.
       * La Trendyol, exact confuzia asta a raportat succes pe 1051 de produse fara
       * sa schimbe niciun pret, si s-a aflat abia cand a intrebat comerciantul.
       *
       * Scrisesem in `queue.ts` ca „o schimbare de pret nu are CUM sa ajunga pe ruta
       * grea". Mecanismul era bun; firul era legat gresit.
       */
      dupaRaspuns(() => enqueueEmagPretMany(businessId, ids), "enqueueEmagPretMany", businessId);
      dupaRaspuns(() => maybeSyncMailchimpProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncMailchimpProductsBulk", businessId);
      dupaRaspuns(() => maybeSyncBrevoProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncBrevoProductsBulk", businessId);
      dupaRaspuns(() => maybeSyncKlaviyoProductsBulk({ businessId, ids, action: "upsert" }), "maybeSyncKlaviyoProductsBulk", businessId);
      await proiecteazaImediat(businessId);
      await noteazaFaptaCuDetaliu({
        magazinId: businessId, contId: user.id, actiune: "produse.preturi_schimbate", permisiune: "produse.editeaza",
        detalii: { ...detaliulPreturilorInMasa(count, action.mode, amt) },
      });
      revalidatePath("/dashboard/products");
      return { success: true, count };
    }

    return { error: "Actiune necunoscuta." };
  } catch (e) {
    logError({ action: "bulkProductAction", message: (e as Error).message, details: { businessId, kind: action.kind, n: ids.length }, userId: user.id });
    return { error: "Eroare la actiunea in masa. Incearca din nou." };
  }
}
