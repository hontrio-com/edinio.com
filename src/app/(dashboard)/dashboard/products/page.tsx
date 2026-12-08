import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { fereastraPaginii } from "@/lib/paginare";
import { aplicaFiltreProduse, citesteFiltreProduse, ordoneazaProduse, PRODUSE_PE_PAGINA, type FiltreProduse } from "@/lib/dashboard/produse-filtre";
import { COLOANE_PRODUS, produsDinRand, type LimitaPlan } from "@/components/dashboard/produse/date";
import { ListaProduse } from "@/components/dashboard/produse/ListaProduse";
import type { PiataDePublicat } from "@/components/dashboard/produse/lot";
import { limitaDeProduse } from "@/lib/plan-limits";
import { PLAN_LABELS } from "@/lib/plans";
import { Skeleton } from "@/components/ui/skeleton";
import { magazinulCurent } from "@/lib/acces/magazin-curent";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { eTestareActiva } from "@/lib/abonament/forma";

export const metadata = { title: "Produse" };

/**
 * Cadrul pleaca imediat; catalogul curge dupa el.
 *
 * Identitatea magazinului, planul si limita de produse se stiu dupa PRIMA
 * interogare, deci sub `<Suspense>` intra doar lista.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; page?: string; cat?: string; stare?: string; stoc?: string; brand?: string }>;
}) {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const [{ data: bizRow }, sp, antete] = await Promise.all([
    magazinulCurent(supabase, user.id, "produse.vede", "id, store_settings(olx_config, trendyol_config, emag_config)"),
    searchParams,
    headers(),
  ]);

  if (!bizRow) redirect("/dashboard");

  /* Planul si limita lui sunt ale MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md). */
  const abonament = await abonamentulMagazinului(supabase, bizRow.id);
  const plan = abonament.plan;
  /* In testarea gratuita, limita planului Basic (`limitaDeProduse`), iar nota vorbeste de testare, nu de un plan. */
  const limitaPlanului = limitaDeProduse(abonament);
  const testare = eTestareActiva(abonament);
  /* Un magazin fara abonament n-are un plan de numit: nota spune atunci „fara abonament”, nu „planul Fără abonament”. */
  const limita: LimitaPlan | null = Number.isFinite(limitaPlanului)
    ? { limita: limitaPlanului, plan: testare || plan === "free" || plan === "trial" ? null : PLAN_LABELS[plan] ?? null, testare }
    : null;

  const setari = Array.isArray(bizRow.store_settings) ? bizRow.store_settings[0] : bizRow.store_settings;
  /*
   * ⚠ NUMAI `connected`. Restul configurarilor poarta acreditari, iar citite cu clientul
   * comerciantului vin criptate — regula casei despre `createAdminClient`. Aici nu ne trebuie
   * decat sa stim ce marketplace-uri sa aratam in bara de selectie.
   *
   * ⚠ About You lipseste dinadins: coada lui atinge numai produsele care AU deja o listare, deci
   * un buton „Publica pe About You" ar fi sarit tacut exact produsele pe care le-ar bifa cineva.
   * Vezi nota de la `publica`, in `ListaProduse`.
   */
  const conectat = (cheie: "olx_config" | "trendyol_config" | "emag_config") => !!(setari?.[cheie] as { connected?: boolean } | null)?.connected;
  const piete: PiataDePublicat[] = [
    ...(conectat("olx_config") ? ["olx" as const] : []),
    ...(conectat("trendyol_config") ? ["trendyol" as const] : []),
    ...(conectat("emag_config") ? ["emag" as const] : []),
  ];

  const filtre = citesteFiltreProduse(sp);
  /* Un telefon are mereu loc doar pentru fise, deci lui nu i se mai trimite si tabelul. */
  const telefon = /Mobi/i.test(antete.get("user-agent") ?? "");

  return (
    <div className="p-6">
      {/*
        ═══ ⚠ `key` PE FILTRE PIERDEA FOCUSUL LA FIECARE LITERA (30.08.2026) ═══

        Cheia cuprindea si textul cautat. Deci fiecare litera care ajungea la server schimba
        cheia, iar React DEMONTA toata lista si o facea din nou: caseta de cautare devenea alt nod
        DOM, focusul se ducea, si intre timp se vedea scheletul.

        ⚠ Un om care scrie repede nu simtea nimic — asteptarea de 400 ms ii aduna literele
        intr-o singura cerere. Unul care scrie incet trecea de fiecare data de prag, deci
        pierdea focusul DUPA FIECARE LITERA si trebuia sa dea click inapoi in caseta.
        Reclamat de un comerciant cu dificultati locomotorii; defectul lovea exact pe cine
        scrie mai greu.

        ⚠ Remontarea avea un rost adevarat — sa nu ramana bifate produse care nu mai sunt in
        lista. Rostul ramane, mijlocul se schimba: selectia se goleste in `ListaProduse`, cand se
        schimba filtrele. Vezi nota de acolo.

        ⚠ Si fara cheie, tranzitia din client isi face treaba: lista veche ramane pe ecran,
        estompata, in loc sa fie inlocuita de schelet la fiecare tasta.
      */}
      <Suspense fallback={<ScheletProduse />}>
        <Lista idMagazin={bizRow.id} filtre={filtre} limita={limita} piete={piete} telefon={telefon} />
      </Suspense>
    </div>
  );
}

/** Scheletul paginii: antetul, filele, randul de filtre si lista, la locurile lor, ca nimic sa nu sara cand vin datele. */
function ScheletProduse() {
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-4 w-56" />
        </div>
        <Skeleton className="h-10 w-full rounded-lg sm:w-80 lg:h-9" />
      </div>
      <div className="mt-5 flex gap-6 border-b border-border pb-2.5">
        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-5 w-20" />)}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Skeleton className="h-10 w-full rounded-lg sm:w-80 lg:h-9" />
        <Skeleton className="h-10 w-28 rounded-lg lg:h-9" />
        <Skeleton className="h-10 w-28 rounded-lg lg:h-9" />
      </div>
      <Skeleton className="mt-3 h-[560px] rounded-xl" />
    </>
  );
}

async function Lista({ idMagazin, filtre, limita, piete, telefon }: {
  idMagazin: string;
  filtre: FiltreProduse;
  limita: LimitaPlan | null;
  piete: PiataDePublicat[];
  telefon: boolean;
}) {
  const supabase = await createClient();

  /*
   * O PAGINA de produse, filtrata in SQL — nu tot catalogul, filtrat in browser.
   *
   * Se citea TOT: la un magazin mare, 4,9 MB de randuri (3.351 de produse) ca sa se arate
   * douazeci si cinci. Acum filtrarea si felierea se fac in baza, iar aici ajunge o pagina.
   *
   * Categoriile raman citite intregi: sunt cateva zeci, alimenteaza filtrul si trebuie sa fie
   * toate acolo, nu doar cele de pe pagina curenta.
   */
  const categoriiBrute = await fetchAllRows("dashboard.products.categories", (from, to) =>
    supabase
      .from("categories")
      .select("id, name, parent_id, sort_order")
      .eq("business_id", idMagazin)
      .order("sort_order")
      .order("id")
      .range(from, to)
  );

  const produseleMagazinului = () => supabase.from("products").select("id", { count: "exact", head: true }).eq("business_id", idMagazin);
  /* O pagina de randuri, cu aceleasi filtre si aceeasi ordine ca numaratoarea si ca „alege toate paginile". */
  const paginaDeLa = (deLa: number) =>
    ordoneazaProduse(aplicaFiltreProduse(supabase.from("products").select(COLOANE_PRODUS).eq("business_id", idMagazin), filtre, categoriiBrute))
      .range(deLa, deLa + PRODUSE_PE_PAGINA - 1);

  const [numarFiltru, paginaCeruta, { count: totalCatalog }, { count: active }, { count: epuizate }, { data: branduriBrute }] = await Promise.all([
    /* Cate produse are filtrul, pe toate paginile: aceeasi functie de filtre ca pagina, deci acelasi raspuns. */
    aplicaFiltreProduse(produseleMagazinului(), filtre, categoriiBrute),
    paginaDeLa((filtre.page - 1) * PRODUSE_PE_PAGINA),
    /*
     * Numerele magazinului, FARA filtre: totalul (pe el se masoara si limita planului), cele active
     * (fila) si cele epuizate (antetul si filtrul de stoc). Fara pachete: au pagina lor.
     */
    produseleMagazinului().eq("is_bundle", false),
    produseleMagazinului().eq("is_bundle", false).eq("is_active", true),
    /* Aceeasi regula ca filtrul „Epuizate" din `aplicaFiltreProduse`: tine socoteala stocului SI a ajuns la zero. */
    produseleMagazinului().eq("is_bundle", false).eq("track_inventory", true).or("stock_quantity.lte.0,stock_quantity.is.null"),
    /* Brandurile magazinului, cu cate produse are fiecare: filtrul si sugestiile din fereastra de brand. */
    supabase.rpc("produse_branduri", { p_business: idMagazin }),
  ]);

  const totalFiltru = numarFiltru.count ?? 0;
  const total = totalCatalog ?? 0;

  /*
   * ⚠ PAGINA SE STRANGE LA CATE EXISTA. Un `?page=` dincolo de capat (tastat, sau ramas din urma
   * dupa ce ai sters ori ai dezactivat produsele ultimei pagini) face PostgREST sa raspunda 416,
   * fara randuri: lista aparea goala, fara paginare, deci fara drum inapoi. Pagina ceruta s-a
   * cerut deodata cu numaratoarea, ca drumul obisnuit sa nu astepte de doua ori; numai cand ea
   * cade dincolo de capat se cere inca o data, cea din urma care exista.
   */
  const fereastra = fereastraPaginii(filtre.page, totalFiltru, PRODUSE_PE_PAGINA);
  const randuri: Record<string, unknown>[] = totalFiltru === 0
    ? []
    : fereastra.pagina === filtre.page
      ? (paginaCeruta.data ?? [])
      : ((await paginaDeLa(fereastra.deLa)).data ?? []);

  const categorii = [...categoriiBrute]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name))
    .map((c) => ({ id: c.id, name: c.name, parent_id: c.parent_id }));

  return (
    <ListaProduse
      idMagazin={idMagazin}
      filtre={{ ...filtre, page: fereastra.pagina }}
      telefon={telefon}
      produse={randuri.map(produsDinRand)}
      totalFiltru={totalFiltru}
      numarari={{ active: active ?? 0, inactive: Math.max(0, total - (active ?? 0)), epuizate: epuizate ?? 0 }}
      total={total}
      categorii={categorii}
      branduri={(branduriBrute ?? []).map((b) => ({ brand: b.brand, produse: Number(b.produse) }))}
      limita={limita}
      piete={piete}
    />
  );
}
