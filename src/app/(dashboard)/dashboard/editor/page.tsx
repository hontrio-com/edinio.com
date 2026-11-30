import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { MarkEditorVisited } from "@/components/dashboard/MarkEditorVisited";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { parseStoreDesign } from "@/lib/storefront/design/parse";
import { tipulComenzii } from "@/lib/storefront/design/tip-comanda";
import { curataContinutulPentruEditor } from "@/lib/storefront/design/continut-pentru-editor";
import { ciornaCuContinut, contextCuCiorna, continutDinCiorna } from "@/lib/storefront/design/continut-ciorna";
import { parseStoreMode } from "@/lib/storefront/store-mode";
import { permalinkuriDin } from "@/lib/storefront/permalinkuri";
import { citestePaginaAcasa } from "@/lib/pages/pagina-acasa";
import { contextDesign } from "@/lib/editor-magazin/derivare";
import { iesireaEditorului, paginaCeruta as paginaDinAdresa, type PaginaProprieEditor } from "@/lib/editor-magazin/pagini";
import { catalogDinPageContent, setareDinAdresa } from "@/lib/editor-magazin/setari";
import { dateleMagazinuluiDinRand } from "@/lib/dashboard/datele-magazinului";
import { vitrinaSuport, type SetariSuportBrute } from "@/lib/suport/config";
import { formularDinPageContent } from "@/lib/dashboard/formular-comanda";
import { EditorMagazin } from "@/components/editor-magazin/EditorMagazin";
import { ScheletEditor } from "@/components/editor-magazin/ScheletEditor";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { EDITEAZA_VITRINA } from "@/lib/acces/cerinte";
import { planulMagazinului } from "@/lib/abonament/magazin";

export const metadata = { title: "Editează magazinul" };

/**
 * Editorul unic al magazinului (etapa 2, 25.10.2026).
 *
 * Un singur ecran in locul a trei: „Design magazin" (panourile de continut),
 * „Ordinea sectiunilor" si „Design sectiuni" (ciorna de design). Rutele lor
 * vechi redirectioneaza aici. Vezi `docs/editor-magazin/PLAN.md`.
 */
interface Props {
  searchParams: Promise<{ pagina?: string; sectiune?: string; din?: string; fila?: string; setare?: string }>;
}

export default async function EditorPage({ searchParams }: Props) {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const sp = await searchParams;

  return (
    <>
      <MarkEditorVisited />
      <Suspense fallback={<ScheletEditor />}>
        <ContinutEditor
          userId={user.id}
          // Validata in `ContinutEditor`, fata de paginile magazinului (o pagina proprie straina nu se deschide).
          paginaCeruta={typeof sp.pagina === "string" ? sp.pagina : null}
          sectiuneCeruta={typeof sp.sectiune === "string" && sp.sectiune.length <= 64 ? sp.sectiune : null}
          iesire={iesireaEditorului(sp.din)}
          /* Fila „Setări” (etapa 8): din Setari, din ghiduri, din semnele de carte vechi. */
          setareCeruta={setareDinAdresa(sp.fila, sp.setare)}
        />
      </Suspense>
    </>
  );
}

async function ContinutEditor({ userId, paginaCeruta, sectiuneCeruta, iesire, setareCeruta }: {
  userId: string;
  paginaCeruta: string | null;
  sectiuneCeruta: string | null;
  iesire: string;
  /** `null` = fila obisnuita; „lista” = fila „Setări” fara o setare anume. */
  setareCeruta: ReturnType<typeof setareDinAdresa>;
}) {
  const supabase = await createClient();

  /*
   * Coloane numite, nu `*`: tot ce se citeste aici pleaca intr-o componenta de
   * client, deci in HTML. `store_settings` aduce doar cele trei coloane de care
   * are nevoie editorul; restul (inclusiv parola SMTP) ramane pe server.
   * Acelasi magazin ca editorul vechi: cel mai nou al contului.
   */
  /*
   * Din etapa 8 si datele filei „Setări” (contactul, adresele, retelele, firma, numerotarea comenzilor):
   * le vede doar proprietarul, ca in Setari, de unde au venit.
   */
  const { data: rand } = await magazinulCurent(supabase, userId, EDITEAZA_VITRINA, "id, slug, custom_domain, is_published, logo_url, cover_url, primary_color, tagline, description, features, gallery, store_name, business_name, phone, whatsapp, email, store_address, store_city, store_county, social, cui, reg_com, address, city, county, store_settings(page_content, storefront_design, storefront_design_draft, order_number_format, sp_activ:suport_config->activ, sp_furnizor:suport_config->>furnizor, sp_conturi:suport_config->conturi, sp_aspect:suport_config->aspect, sp_date:suport_config->date)");
  if (!rand) redirect("/dashboard");

  const { store_settings: brut, ...magazin } = rand;
  const setari = Array.isArray(brut) ? brut[0] ?? null : brut ?? null;
  const pageContent = (setari?.page_content as Record<string, unknown> | null) ?? {};

  const [planulMagazinuluiCurent, categorii, { data: produs }, paginaAcasa, { data: paginiRanduri }] = await Promise.all([
    /* Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md). */
    planulMagazinului(supabase, magazin.id),
    // Peste plafonul de 1000 de randuri al PostgREST: taxonomii importate mari.
    fetchAllRows("dashboard.editor.categories", (from, to) =>
      supabase.from("categories").select("id, name, parent_id, sort_order").eq("business_id", magazin.id)
        .order("sort_order").order("id").range(from, to)
    ),
    // Un produs activ oarecare, pentru previzualizarea paginii de produs.
    supabase.from("products").select("slug").eq("business_id", magazin.id)
      .eq("is_active", true).not("slug", "is", null)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    // O pagina din „Pagini” aleasa ca pagina principala: Acasa trimite la ea.
    (async () => {
      const id = citestePaginaAcasa(pageContent);
      if (!id) return null;
      const { data } = await supabase.from("custom_pages").select("id, title, is_published")
        .eq("id", id).eq("business_id", magazin.id).maybeSingle();
      return data ? { id: data.id, titlu: data.title, publicata: data.is_published } : null;
    })(),
    // Paginile proprii, pentru „Editezi” (etapa 5), in ordinea din „Pagini”.
    supabase.from("custom_pages").select("id, title, slug, is_published")
      .eq("business_id", magazin.id).order("sort_order").order("created_at").limit(500),
  ]);
  const paginiProprii: PaginaProprieEditor[] = (paginiRanduri ?? []).map((p) => ({ id: p.id, titlu: p.title, slug: p.slug, publicata: p.is_published }));

  const ctx = contextDesign({
    primaryColor: magazin.primary_color,
    pageContent,
    features: magazin.features,
    coverUrl: magazin.cover_url,
    tagline: magazin.tagline,
  });
  /*
   * Ciorna, daca exista; altfel designul publicat: comerciantul reia de unde a
   * ramas. Ciorna se trimite SI ca ea insasi: salvarea o cere ca „baza”, iar
   * diferenta dintre „coloana goala” si „coloana cu designul publicat” decide
   * daca prima salvare trece. Vezi `draft-guard.ts`.
   *
   * Din etapa 6 ciorna tine si continutul nepublicat (`continut`): designul ei se parseaza CU el
   * (altfel un rand de produse care exista doar in ciorna ar cadea ca orfan), iar baza garzii il
   * poarta si ea.
   */
  const publicat = parseStoreDesign(setari?.storefront_design, ctx);
  const continutCiorna = continutDinCiorna(setari?.storefront_design_draft);
  const ciorna = setari?.storefront_design_draft
    ? parseStoreDesign(setari.storefront_design_draft, contextCuCiorna(ctx, continutCiorna))
    : null;
  const permalinkuri = permalinkuriDin(pageContent);
  /*
   * „Conținut liber” (etapa 9): blocurile din design se curata pentru editor, ca ale paginilor proprii.
   * Fara ciorna, acelasi obiect pentru amandoua, ca pana acum. Baza garzii (`cioarnaInitiala`) ramane cum
   * e in coloana.
   */
  const publicatPentruEditor = curataContinutulPentruEditor(publicat);
  const initialPentruEditor = ciorna ? curataContinutulPentruEditor(ciorna) : publicatPentruEditor;

  return (
    <EditorMagazin
      // Comutatoarele catalogului se citesc ca in magazin (`=== true`), in `catalogDinPageContent`.
      setariInitiale={{
        generale: dateleMagazinuluiDinRand(magazin),
        formatComanda: setari?.order_number_format ?? "sequential",
        formular: formularDinPageContent(pageContent),
        // Fara tip salvat in Setări > Comanda (etapa 15): al designului publicat, adica ce vad clientii azi.
        tipComandaImplicit: tipulComenzii(publicat),
        catalog: catalogDinPageContent(pageContent),
        // Felul butonului de chat, citit ca in vitrina (numai campurile publice): panoul „Butoane flotante” il spune.
        chat: vitrinaSuport(setari as SetariSuportBrute | null)?.aspect.buton ?? "fara",
      }}
      filaInitiala={setareCeruta ? "setari" : "sectiuni"}
      setareInitiala={setareCeruta && setareCeruta !== "lista" ? setareCeruta : null}
      magazin={{
        id: magazin.id,
        slug: magazin.slug,
        nume: magazin.store_name || magazin.business_name,
        customDomain: magazin.custom_domain,
        isPublished: magazin.is_published,
        logoUrl: magazin.logo_url,
        coverUrl: magazin.cover_url,
        primaryColor: magazin.primary_color,
        tagline: magazin.tagline,
        features: magazin.features,
        gallery: magazin.gallery,
      }}
      pageContent={pageContent}
      designInitial={initialPentruEditor}
      designPublicat={publicatPentruEditor}
      // Coloana asa cum e (designul parsat, cu continutul alaturi): baza garzii de concurenta.
      cioarnaInitiala={ciorna ? ciornaCuContinut(ciorna, continutCiorna) : null}
      continutCiornaInitial={continutCiorna}
      categorii={categorii}
      planGratuit={planulMagazinuluiCurent === "free" || planulMagazinuluiCurent === "trial"}
      pagini={{
        slug: magazin.slug,
        produsSlug: produs?.slug ?? null,
        prefixProdus: permalinkuri.produs,
        prefixMagazin: permalinkuri.magazin,
        unSingurProdus: parseStoreMode(pageContent as never).mode === "one_product",
        paginiProprii,
      }}
      paginaAcasa={paginaAcasa}
      paginaInitiala={paginaDinAdresa(paginaCeruta, { paginiProprii })}
      sectiuneInitiala={sectiuneCeruta}
      iesire={iesire}
    />
  );
}
