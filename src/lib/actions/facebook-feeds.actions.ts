"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cheieDinNume, numeCuDescendenti, produseDinFeed, type RegulaFeed } from "@/lib/facebook/feeduri";
import { lasateAfaraDinCatalog } from "@/lib/facebook/catalog-feed";
import type { ProdusLasatAfara } from "@/lib/facebook/lasate-afara";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
import type { StoreCategoryNode } from "@/lib/storefront/store-content.types";
import type { Json } from "@/types/database.types";
import { FARA_PRODUSE_DEMO } from "@/lib/teme/produse-demo";
import { escapeLike } from "@/lib/orders/pagination";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import type { Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeuSauNimic } = poartaIntegrarii("Catalog Facebook");

/**
 * Feedurile Meta segmentate, salvate din panou — si intrebarea pe care si-o pune panoul despre
 * feedul INTREG: cine ramane afara din el.
 *
 * ⚠ Fisier cu `"use server"`: FIECARE export devine un endpoint apelabil de
 * oriunde, cu un simplu POST. De aia n-are ajutoare exportate — doar actiuni
 * care isi verifica singure omul. Regulile pure stau in `lib/facebook/feeduri.ts`.
 */

/** Cate feeduri poate avea un magazin. */
const MAX_FEEDURI = 25;
/** Cate produse alese manual incap intr-un feed. */
const MAX_PRODUSE = 5000;

async function magazinulMeu(cerinta: Cerinta, magazinCerut: string): Promise<{ id: string } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await magazinulMeuSauNimic(supabase, user.id, magazinCerut, cerinta);
  return data ?? null;
}

/** Curata o regula venita din browser. Nu se salveaza nimic necurat. */
function curata(brut: unknown, cheiLuate: string[]): RegulaFeed | null {
  if (!brut || typeof brut !== "object") return null;
  const o = brut as Record<string, unknown>;
  const nume = String(o.nume ?? "").trim().slice(0, 60);
  if (!nume) return null;

  const lista = (v: unknown, max: number) =>
    Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))].slice(0, max) : [];
  /*
   * ⚠ Aceeasi regula ca in `feeduri.ts`, si din acelasi motiv: `Number(null)` e
   * ZERO. Panoul trimite `null` cand casuta e goala, deci fara verificarea de
   * mai jos „fara limita de pret" se salva ca „cel mult 0 lei" — si feedul iesea
   * gol, fara nicio eroare. Scrisa aici pe langa citire, ca datele noi sa fie
   * curate, nu doar interpretate corect.
   */
  const numar = (v: unknown) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const cheieExistenta = String(o.cheie ?? "").trim().toLowerCase();
  return {
    /* Cheia unui feed SALVAT nu se schimba la redenumire: e lipita in Commerce
       Manager, iar schimbata ar rupe tacut sursa de date a comerciantului. */
    cheie: cheieExistenta || cheieDinNume(nume, cheiLuate),
    nume,
    categorii: lista(o.categorii, 500),
    produse: lista(o.produse, MAX_PRODUSE),
    excluse: lista(o.excluse, MAX_PRODUSE),
    doarInStoc: o.doarInStoc === true,
    pretMin: numar(o.pretMin),
    pretMax: numar(o.pretMax),
  };
}

export async function salveazaFeeduriFacebook(
  magazinCerut: string, feeduri: unknown[],
): Promise<{ success: true; feeduri: RegulaFeed[] } | { error: string }> {
  const biz = await magazinulMeu("integrari.administreaza", magazinCerut);
  if (!biz) return { error: "Neautorizat" };

  if (!Array.isArray(feeduri)) return { error: "Date invalide" };
  if (feeduri.length > MAX_FEEDURI) {
    return { error: `Cel mult ${MAX_FEEDURI} feeduri pe magazin.` };
  }

  const curatate: RegulaFeed[] = [];
  for (const f of feeduri) {
    const r = curata(f, curatate.map((x) => x.cheie));
    if (!r) continue;
    /*
     * ⚠ Cheia duplicata se REZOLVA, nu se refuza: `?feed=x` ar fi ajuns sa
     * depinda de ordinea din tablou, iar comerciantul care si-a numit doua
     * feeduri la fel n-a gresit cu nimic.
     */
    if (curatate.some((x) => x.cheie === r.cheie)) {
      r.cheie = cheieDinNume(r.nume, curatate.map((x) => x.cheie));
    }
    curatate.push(r);
  }

  const { error } = await createAdminClient()
    .from("store_settings")
    .update({ facebook_feeds: curatate as unknown as Json, updated_at: new Date().toISOString() })
    .eq("business_id", biz.id);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/features/facebook-catalog");
  return { success: true, feeduri: curatate };
}

/**
 * Cate produse ar intra intr-un feed, fara sa-l salvezi.
 *
 * ⚠ Numarul e jumatate din valoarea ecranului. Un feed care se dovedeste GOL
 * abia dupa ce a fost lipit in Commerce Manager inseamna un catalog gol si
 * reclame oprite, fara ca nimic sa dea eroare — exact felul de tacere pe care
 * integrarea asta il produce cel mai usor.
 */
export async function numaraProduseFeed(
  magazinCerut: string, regula: unknown,
): Promise<{ total: number } | { error: string }> {
  const biz = await magazinulMeu("integrari.vede", magazinCerut);
  if (!biz) return { error: "Neautorizat" };

  const r = curata(regula, []);
  if (!r) return { error: "Feed incomplet" };

  const admin = createAdminClient();
  const [{ data: produse, error: eProd }, { data: categorii }] = await Promise.all([
    admin.from("products")
      .select("id, category, price, track_inventory, stock_quantity, is_bundle")
      // Ca fluxul: produsele demo (etapa 18.1) nu intra in el, deci nici in numaratoare.
      .eq("business_id", biz.id).eq("is_active", true).or(FARA_PRODUSE_DEMO),
    admin.from("categories").select("id, name, parent_id").eq("business_id", biz.id),
  ]);
  if (eProd) return { error: "Nu am putut citi produsele." };

  const nume = numeCuDescendenti((categorii ?? []) as unknown as StoreCategoryNode[], r.categorii ?? []);
  /*
   * ⚠ Numaratoarea nu tine cont de disponibilitatea PACHETELOR, care se
   * calculeaza din componente si cere lista intreaga cu `page_sections`. Un
   * pachet fara stoc poate fi numarat aici si sa lipseasca din feed cand
   * `doarInStoc` e pornit. Diferenta e de cel mult cateva articole si costa mult
   * mai putin decat inca o citire a intregului catalog la fiecare tastare.
   */
  return { total: produseDinFeed(r, produse ?? [], nume).length };
}

export interface ProdusPentruAles {
  id: string;
  name: string;
  category: string | null;
  price: number;
  imagine: string | null;
}

/**
 * Produse pentru selectorul din constructorul de feeduri.
 *
 * ⚠ Se cauta pe SERVER, cu plafon, nu se trimite catalogul in browser: cel mai
 * mare magazin are 3351 de produse active, iar ecranul are nevoie de cateva zeci
 * odata. Un catalog intreg trimis la fiecare deschidere ar fi facut panoul de
 * nefolosit exact la magazinele care au nevoie de selectie.
 */
export async function cautaProduseFeed(
  magazinCerut: string, q: string,
  idAlese: string[] = [],
): Promise<{ produse: ProdusPentruAles[]; total: number } | { error: string }> {
  const biz = await magazinulMeu("integrari.vede", magazinCerut);
  if (!biz) return { error: "Neautorizat" };

  const admin = createAdminClient();
  const termen = String(q ?? "").trim().slice(0, 80);

  let cerere = admin
    .from("products")
    .select("id, name, category, price, images", { count: "exact" })
    .eq("business_id", biz.id)
    .eq("is_active", true)
    // Produsele demo (etapa 18.1) nu se pot alege: nu pleaca din magazin.
    .or(FARA_PRODUSE_DEMO);

  /*
   * ⚠ `%` si `_` se escapeaza: intr-un `ilike` sunt metacaractere, deci o cautare
   * dupa „50%” ar fi intors tot catalogul in loc de nimic. Cu `escapeLike`, ca in restul
   * panoului: scaparea scrisa aici pe loc (backslash-dolar intr-un sir sablon) dadea literal
   * „${c}”, deci „50%” nu gasea nimic (vazut 29.10).
   */
  if (termen) {
    cerere = cerere.ilike("name", `%${escapeLike(termen)}%`);
  }

  const { data, count, error } = await cerere.order("name").limit(40);
  if (error) return { error: "Nu am putut citi produsele." };

  const randuri = (data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    price: Number(p.price) || 0,
    imagine: Array.isArray(p.images) ? (p.images[0] as string | undefined) ?? null : null,
  }));

  /*
   * Produsele DEJA alese se aduc chiar daca nu se potrivesc cautarii: altfel, cu
   * o cautare pe ecran, ele ar disparea din lista si comerciantul ar crede ca le-a
   * pierdut — sau le-ar bifa a doua oara.
   */
  const lipsa = idAlese.filter((id) => !randuri.some((r) => r.id === id)).slice(0, 60);
  if (lipsa.length > 0) {
    const { data: dinAles } = await admin
      .from("products")
      .select("id, name, category, price, images")
      .eq("business_id", biz.id)
      .in("id", lipsa);
    for (const p of dinAles ?? []) {
      randuri.push({
        id: p.id,
        name: p.name,
        category: p.category,
        price: Number(p.price) || 0,
        imagine: Array.isArray(p.images) ? (p.images[0] as string | undefined) ?? null : null,
      });
    }
  }

  return { produse: randuri, total: count ?? randuri.length };
}

/** Cate produse lasate afara se arata pe ecran. Numarul TOTAL se spune oricum. */
const MAX_LASATE_AFARA = 20;

/**
 * Ce NU pleaca in feedul intreg, si de ce.
 *
 * ⚠ Se socoteste LA CERERE, din produse: n-am adaugat nicio tabela si nimic de tinut in acord cu
 * realitatea. Un tabel de „produse lipsa" ar fi fost un al doilea adevar, care ramane in urma
 * exact cand comerciantul repara ceva si vrea sa vada ca s-a reparat.
 *
 * ⚠ Se citeste cu `fetchAllRowsStrict`, ca si feedul: PostgREST taie tacut la 1000 de randuri, iar
 * un magazin cu 1200 de produse ar fi primit un numar mai mic decat adevarul — adica exact
 * linistea pe care ecranul asta o repara. Iar o citire cazuta ARUNCA, si atunci panoul spune ca
 * n-a putut verifica, in loc sa arate „zero produse afara" pe o citire pe jumatate.
 *
 * ⚠ Aceleasi filtre ca ruta feedului (`is_active`, aceeasi ordine): altfel numarul de aici si
 * feedul ar vorbi despre doua magazine diferite.
 */
export async function produseleLasateAfaraDinCatalog(magazinCerut: string): Promise<
  { total: number; produse: ProdusLasatAfara[] } | { error: string }
> {
  /*
   * ⚠ SI VERIFICAREA OMULUI E INAUNTRU. `magazinulMeu()` vorbeste cu Supabase, deci poate arunca —
   * iar o actiune de server care arunca respinge promisiunea din browser, nu intoarce `{ error }`.
   * Panoul ar fi ramas atunci fara niciun raspuns, adica fara nicio linie: exact tacerea care se
   * citeste „pleaca toate".
   */
  try {
    const biz = await magazinulMeu("integrari.vede", magazinCerut);
    if (!biz) return { error: "Neautorizat" };

    const admin = createAdminClient();
    const produse = await fetchAllRowsStrict("fbCatalog.lasateAfara", (from, to) =>
      admin
        .from("products")
        .select("id, name, price, images, page_sections")
        /* ⚠ Citirea e cu clientul ADMIN, deci trece peste RLS: filtrul asta e SINGURA granita
           dintre magazine. Fara el, fiecare comerciant ar vedea numele produselor tuturor. */
        .eq("business_id", biz.id)
        .eq("is_active", true)
        // Ca fluxul: produsele demo (etapa 18.1) nu sunt nici in el, nici „lasate afara” din el.
        .or(FARA_PRODUSE_DEMO)
        .order("id")
        .range(from, to),
    );
    return lasateAfaraDinCatalog(produse, MAX_LASATE_AFARA);
  } catch {
    return { error: "Nu am putut citi produsele." };
  }
}
