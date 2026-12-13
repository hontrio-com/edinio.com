import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { getProductPriceRange } from "@/lib/utils/product-price";
import { slimPageSections } from "@/lib/storefront/catalog-slim";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import type { PageProduct } from "@/components/pages/blocks/ProductsBlock";
import type { DateLegaturi } from "@/components/pages/editor/CampLink";
import type { Block, PageSeo, ProductsBlock } from "@/lib/pages/blocks.types";
import { flattenBlocks } from "@/lib/pages/block-tree";
import type { FormDef, FormField } from "@/lib/pages/forms.types";
import { permalinkuriDin } from "@/lib/storefront/permalinkuri";
import { parseStoreDesign } from "@/lib/storefront/design/parse";
import { curataHtmlPentruEditor } from "@/lib/pages/prepare-blocks";
import { shopOnPage } from "@/lib/storefront/design/commerce";
import { resolveAllBundlesBlocks, type PachetPagina } from "@/lib/pages/resolve-bundles";
import { integrariPentruPagini, type MetodaAfisata } from "@/lib/pages/integrari-pagini";
import { citestePaginaAcasa } from "@/lib/pages/pagina-acasa";
import { aplicaPaginaAcasa } from "@/lib/storefront/design/pagina-acasa";
import { parseProductSections } from "@/lib/store-sections";
import { esteContinut, schemaBlocurilor } from "@/lib/storefront/design/blocuri";
import { blocuriDinSetari } from "@/lib/storefront/design/continut-liber";
import { toateSectiunile } from "@/lib/storefront/design/edit";
import { magazinulMeuSauNimic } from "@/lib/acces/magazin";
import { citire, EDITEAZA_VITRINA } from "@/lib/acces/cerinte";

const COLOANE_PRODUS = "id, name, slug, price, compare_at_price, images, category, is_featured, page_sections, is_bundle, track_inventory, stock_quantity";

/**
 * Ce le trebuie blocurilor ca sa se regleze si sa se previzualizeze, la nivel de MAGAZIN: produsele,
 * categoriile, formularele, pachetele, integrarile, legaturile. Le folosesc paginile proprii si, din
 * etapa 9, „Conținut liber” din design (`dateBlocuriMagazin`), deci exista o singura citire.
 */
export interface DateBlocuri {
  business: {
    id: string; slug: string; custom_domain: string | null;
    store_name: string | null; business_name: string; logo_url: string | null;
    primary_color: string; phone: string | null; social: Record<string, string>;
  };
  products: PageProduct[];
  categorii: string[];
  forms: FormDef[];
  pachete: PachetPagina[];
  integrari: {
    furnizori: string[]; plati: MetodaAfisata[]; curieri: MetodaAfisata[];
    /** OptinMonster: contul legat, comutatorul pornit, si daca magazinul are domeniu propriu (numai acolo apare). */
    optinmonster: { legat: boolean; pornit: boolean; domeniu: boolean };
  };
  legaturi: Omit<DateLegaturi, "businessId">;
  randuriProduse: { id: string; titlu: string; oprit: boolean }[];
  isAdmin: boolean;
}

/** Tot ce ii trebuie editorului ca sa editeze o pagina proprie: randul ei si datele de previzualizare. */
export interface DateEditorPagina extends DateBlocuri {
  pagina: {
    id: string;
    titlu: string;
    slug: string;
    publicata: boolean;
    blocks: Block[];
    css: string;
    seo: PageSeo;
    /** `updated_at` la incarcare: garda de versiune a salvarii. */
    versiune: string;
  };
  estePaginaAcasa: boolean;
}

const COLOANE_MAGAZIN = "id, slug, custom_domain, store_name, business_name, logo_url, primary_color, phone, social";

/** Randul magazinului cu coloanele de mai sus (`COLOANE_MAGAZIN`). */
type RandMagazin = {
  id: string; slug: string; custom_domain: string | null; store_name: string | null; business_name: string;
  logo_url: string | null; primary_color: string | null; phone: string | null; social: unknown;
};

/**
 * Datele editorului pentru o pagina proprie, doar pentru PROPRIETARUL ei; `null` altfel.
 *
 * Erau ale editorului de pagini (`/dashboard/pages/[id]/edit`, retras in etapa 5 din
 * `docs/editor-magazin/PLAN.md`: ruta trimite acum in editorul unic). `supabase` e clientul
 * utilizatorului: RLS si `user_id` pazesc amandoua.
 */
export async function dateEditorPagina(
  supabase: SupabaseClient<Database>,
  pageId: string,
  userId: string,
): Promise<DateEditorPagina | null> {
  const { data: page } = await supabase.from("custom_pages").select("*").eq("id", pageId).maybeSingle();
  if (!page) return null;

  const { data: business } = await magazinulMeuSauNimic(supabase, userId, page.business_id, citire(EDITEAZA_VITRINA), COLOANE_MAGAZIN);
  if (!business) return null; // nu e proprietarul

  const { data: ss } = await supabase.from("store_settings").select("page_content, storefront_design").eq("business_id", business.id).maybeSingle();
  const blocks = (page.blocks as unknown as Block[]) ?? [];
  const comune = await incarcaDateBlocuri(supabase, business, userId, blocks, page.id, ss);
  return {
    pagina: {
      id: page.id,
      titlu: page.title,
      slug: page.slug,
      publicata: page.is_published,
      blocks: curataHtmlPentruEditor(blocks),
      css: page.page_css ?? "",
      seo: (page.seo ?? {}) as PageSeo,
      versiune: page.updated_at,
    },
    ...comune,
    estePaginaAcasa: citestePaginaAcasa(ss?.page_content) === page.id,
  };
}

/**
 * Datele blocurilor pentru „Conținut liber” (etapa 9), doar pentru PROPRIETAR; `null` altfel. Produsele
 * alese de mana in blocurile de produse se aduc din toate continuturile designului (ciorna, altfel cel
 * publicat), ca la o pagina proprie.
 */
export async function dateBlocuriMagazin(
  supabase: SupabaseClient<Database>,
  businessId: string,
  userId: string,
): Promise<DateBlocuri | null> {
  const { data: business } = await magazinulMeuSauNimic(supabase, userId, businessId, citire(EDITEAZA_VITRINA), COLOANE_MAGAZIN);
  if (!business) return null;
  const { data: ss } = await supabase
    .from("store_settings").select("page_content, storefront_design, storefront_design_draft").eq("business_id", business.id).maybeSingle();
  const design = parseStoreDesign(ss?.storefront_design_draft ?? ss?.storefront_design, {
    primaryColor: business.primary_color ?? "#07c527",
    pageContent: (ss?.page_content ?? {}) as Record<string, unknown>,
    features: {},
  });
  const blocuri = toateSectiunile(design).flatMap((s) => {
    if (s.kind === "continut_liber") return blocuriDinSetari(s.settings);
    const schema = schemaBlocurilor(s.kind, s.variant);
    return (s.blocks ?? []).flatMap((b) => (schema && esteContinut(schema, b.type) ? blocuriDinSetari(b.settings) : []));
  });
  return incarcaDateBlocuri(supabase, business, userId, blocuri, null, ss);
}

/** Partea de magazin, pentru un proprietar deja verificat; `blocuri` = cele editate (pentru produsele alese de mana). */
async function incarcaDateBlocuri(
  supabase: SupabaseClient<Database>,
  business: RandMagazin,
  userId: string,
  blocuri: Block[],
  faraPagina: string | null,
  ss: { page_content: unknown; storefront_design: unknown } | null,
): Promise<DateBlocuri> {
  const { data: profile } = await supabase.from("users_profile").select("role").eq("id", userId).single();
  const isAdmin = profile?.role === "admin";

  // Categories windowed past the 1000-row PostgREST cap (big imported taxonomies).
  const [{ data: productsRaw }, cats, { data: formsRaw }, { data: pagini }] = await Promise.all([
    supabase.from("products").select(COLOANE_PRODUS)
      .eq("business_id", business.id).eq("is_active", true).order("is_featured", { ascending: false }).order("sort_order").limit(60),
    fetchAllRows("dashboard.page-edit.categories", (from, to) =>
      supabase.from("categories").select("id, name").eq("business_id", business.id)
        .order("sort_order").order("id").range(from, to)
    ),
    supabase.from("forms").select("id, name, fields, submit_label, success_message, email_enabled, email_to, mailchimp_enabled, brevo_enabled, klaviyo_enabled, themarketer_enabled")
      .eq("business_id", business.id).order("created_at"),
    /* Pentru sugestiile de link: paginile magazinului (fara cea deschisa) si prefixele adreselor. */
    (faraPagina
      ? supabase.from("custom_pages").select("title, slug, is_published").eq("business_id", business.id).neq("id", faraPagina)
      : supabase.from("custom_pages").select("title, slug, is_published").eq("business_id", business.id))
      .order("sort_order").order("created_at").limit(500),
  ]);

  /*
    Pachetele (pentru previzualizarea blocului „Pachete”) si integrarile active
    (ce blocuri de integrare se pot adauga). Pachetele: cel mult 12, ca pe pagina.
  */
  const [pacheteMap, integrari] = await Promise.all([
    resolveAllBundlesBlocks(supabase, business.id, [{ id: "editor", type: "bundles", mode: "all", limit: 12, showRecentSales: true }]),
    integrariPentruPagini(business.id),
  ]);
  const furnizori = [
    integrari.newsletter.mailchimp && "Mailchimp", integrari.newsletter.brevo && "Brevo", integrari.newsletter.klaviyo && "Klaviyo",
    integrari.newsletter.themarketer && "theMarketer",
  ].filter((x): x is string => !!x);

  const pc = (ss?.page_content ?? {}) as Record<string, unknown>;
  const permalinkuri = permalinkuriDin(pc);
  // Cu o pagina proprie ca pagina principala, catalogul are pagina lui (`aplicaPaginaAcasa`).
  const catalogPePagina = shopOnPage(aplicaPaginaAcasa(parseStoreDesign(ss?.storefront_design, { primaryColor: business.primary_color ?? "#07c527", pageContent: pc, features: {} }), pc));

  /*
    Previzualizarea blocurilor de produse (26.09.2026, auditul paginilor): editorul
    incarca primele 60 de produse, iar blocurile „alese de mana” sau „pe categorie”
    cu produse din afara lor ieseau goale in editor, desi pe magazin aveau produse.
    Se aduc si acelea, marginit.
  */
  const blocuriProduse = flattenBlocks(blocuri).filter((b): b is ProductsBlock => b.type === "products");
  const incarcate = new Set((productsRaw ?? []).map((p) => p.id));
  const lipsa = [...new Set(blocuriProduse.flatMap((b) => (b.mode === "selected" ? b.productIds ?? [] : [])))].filter((id) => !incarcate.has(id)).slice(0, 200);
  const categoriiBlocuri = [...new Set(blocuriProduse.flatMap((b) => (b.mode === "category" && b.category ? [b.category] : [])))].slice(0, 20);
  const extra = await Promise.all([
    lipsa.length ? supabase.from("products").select(COLOANE_PRODUS).eq("business_id", business.id).eq("is_active", true).in("id", lipsa) : null,
    ...categoriiBlocuri.map((c) => supabase.from("products").select(COLOANE_PRODUS).eq("business_id", business.id).eq("is_active", true)
      .eq("category", c).order("sort_order").limit(24)),
  ]);
  const toateProdusele = [...(productsRaw ?? [])];
  for (const r of extra) for (const p of r?.data ?? []) if (!incarcate.has(p.id)) { incarcate.add(p.id); toateProdusele.push(p); }

  const products: PageProduct[] = toateProdusele.map((p) => ({
    id: p.id, name: p.name, slug: p.slug,
    price: Number(p.price), compare_at_price: p.compare_at_price != null ? Number(p.compare_at_price) : null,
    images: Array.isArray(p.images) ? (p.images as unknown[]).map(String).filter(Boolean) : [],
    category: p.category, is_featured: !!p.is_featured,
    // Slimuit, nu brut: previzualizarea are nevoie doar de axe, ca sa aleaga intre
    // „Alege optiunile” si „Adauga in cos”. Brut, cele 60 de randuri insemnau
    // 183 KB in payload-ul editorului la un singur magazin.
    page_sections: slimPageSections(p.page_sections),
    // Acelasi pret ca pagina publicata: altfel comerciantul aseaza blocul dupa un
    // numar pe care clientul nu-l vede.
    price_range: getProductPriceRange(Number(p.price), p.page_sections ?? null),
    epuizat: !p.is_bundle && !!p.track_inventory && p.stock_quantity === 0,
  }));

  const forms: FormDef[] = (formsRaw ?? []).map((f) => ({
    id: f.id, name: f.name,
    fields: Array.isArray(f.fields) ? (f.fields as unknown as FormField[]) : [],
    submit_label: f.submit_label, success_message: f.success_message,
    email_enabled: f.email_enabled, email_to: f.email_to, mailchimp_enabled: f.mailchimp_enabled, brevo_enabled: f.brevo_enabled ?? false, klaviyo_enabled: f.klaviyo_enabled ?? false, themarketer_enabled: f.themarketer_enabled ?? false,
  }));

  return {
    business: {
      id: business.id, slug: business.slug, custom_domain: business.custom_domain,
      store_name: business.store_name, business_name: business.business_name,
      logo_url: business.logo_url, primary_color: business.primary_color ?? "#07c527", phone: business.phone,
      social: (business.social ?? {}) as Record<string, string>,
    },
    products,
    categorii: cats.map((c) => c.name),
    forms,
    pachete: pacheteMap.editor ?? [],
    integrari: {
      furnizori, plati: integrari.plati, curieri: integrari.curieri,
      optinmonster: { ...integrari.optinmonster, domeniu: !!business.custom_domain },
    },
    legaturi: {
      pagini: (pagini ?? []).map((p) => ({ titlu: p.title, slug: p.slug, publicata: p.is_published })),
      categorii: cats.map((c) => c.name),
      radacinaCatalog: catalogPePagina ? `/${permalinkuri.magazin}` : "",
      prefixProdus: permalinkuri.produs,
    },
    randuriProduse: parseProductSections(pc.product_sections).map((r) => ({ id: r.id, titlu: r.title, oprit: !r.enabled })),
    isAdmin,
  };
}
