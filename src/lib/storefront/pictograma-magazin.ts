import { createAdminClient } from "@/lib/supabase/admin";
import { PICTOGRAME_DIN_OFICIU } from "@/lib/segmente-rezervate";

/**
 * Pictograma magazinului: cea incarcata in editor (`page_content.favicon_url`), altfel logo-ul.
 *
 * O folosesc DOUA locuri, eticheta din `<head>`-ul vitrinei (`[slug]/layout.tsx`) si `/favicon.ico` de pe domeniul
 * propriu (rutele de mai jos), deci regula sta aici, ca sa nu se desparta.
 */
export function pictogramaDin(pageContent: unknown, logoUrl: string | null | undefined): string | null {
  const dinEditor = pageContent && typeof pageContent === "object"
    ? (pageContent as { favicon_url?: unknown }).favicon_url
    : null;
  if (typeof dinEditor === "string" && dinEditor.trim()) return dinEditor.trim();
  if (typeof logoUrl === "string" && logoUrl.trim()) return logoUrl.trim();
  return null;
}

/*
 * ═══ DE CE EXISTA: GOOGLE ARATA PICTOGRAMA EDINIO LANGA DOMENIUL COMERCIANTULUI (10.12.2026) ═══
 *
 * Browserele si robotii cer `/favicon.ico` (iar iOS `/apple-touch-icon.png`) DIN OFICIU, la radacina domeniului. In
 * `public/` acele fisiere sunt ale Edinio, iar proxy-ul le lasa statice, deci `esafe.ro/favicon.ico` era pictograma
 * Edinio, octet cu octet aceeasi ca pe edinio.com.
 *
 * Masurat pe eSAFE: pana pe 03.11 magazinul n-avea pictograma, deci pagina anunta logo-ul (300x130, nepatrat). Google
 * cere o pictograma PATRATA, l-a respins si a luat `/favicon.ico`: rezultatul „esafe.ro” din cautare purta „e”-ul verde
 * Edinio si dupa ce magazinul si-a pus casca lui.
 *
 * Acum proxy-ul rescrie pe un domeniu propriu cele trei cai (`PICTOGRAME_DIN_OFICIU`) spre `/<slug>/...`, iar rutele de
 * acolo raspund de aici: trimit la pictograma magazinului sau dau 404. NICIODATA pictograma platformei pe domeniul unui
 * comerciant.
 */

/**
 * Unde trimite redirectarea, sau `null` cand adresa nu se poate folosi.
 *
 * - adresa absoluta http(s): asa cum e (incarcarile din editor sunt pe edinio-cdn.com sau pe R2);
 * - cale de la radacina (`/teme/jupiter/favicon.png`, magazinele demo ale temelor): ramane relativa, deci se rezolva
 *   pe gazda cererii, unde fisierul din `public/` se serveste oricum;
 * - ⚠ orice adresa a carei cale e chiar una din `PICTOGRAME_DIN_OFICIU` e refuzata: pe domeniul propriu, o pictograma
 *   pusa la `/favicon.ico` ar trimite cererea inapoi in aceeasi ruta, la nesfarsit;
 * - restul (`data:`, `javascript:`, `//gazda`, text oarecare): refuzat.
 */
export function tintaPictogramei(adresa: string): string | null {
  const relativa = adresa.startsWith("/") && !adresa.startsWith("//") && !adresa.includes("\\");
  let u: URL;
  try {
    u = relativa ? new URL(adresa, "https://gazda.invalid") : new URL(adresa);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (PICTOGRAME_DIN_OFICIU.has(u.pathname)) return null;
  return relativa ? `${u.pathname}${u.search}` : u.toString();
}

/** Ce a iesit din citirea magazinului: randul (`null` cand slugul nu exista) ori o eroare a bazei. */
export type CitirePictograma =
  | { eroare: true }
  | { eroare: false; rand: { is_published: boolean | null; logo_url: string | null; favicon_url: string | null } | null };

/**
 * Raspunsul pentru o cale de pictograma, din ce s-a citit. Pura, ca sa se poata proba fara baza.
 *
 * - baza picata: 503 fara cache (o pana de o clipa nu se tine minte ca „nu are pictograma”);
 * - magazin inexistent, nepublicat, fara pictograma sau cu o adresa refuzata: 404, niciodata pictograma Edinio;
 * - altfel 307 catre pictograma lui. Temporar, fiindca pictograma se poate schimba din editor; o zi in browser,
 *   o ora in CDN.
 */
export function raspunsPictograma(citire: CitirePictograma): Response {
  if (citire.eroare) {
    return new Response("Serviciu indisponibil temporar", {
      status: 503,
      headers: { "cache-control": "no-store", "retry-after": "30" },
    });
  }
  const rand = citire.rand;
  const adresa = rand && rand.is_published === true ? pictogramaDin({ favicon_url: rand.favicon_url }, rand.logo_url) : null;
  const tinta = adresa ? tintaPictogramei(adresa) : null;
  if (!tinta) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=3600" } });
  }
  return new Response(null, {
    status: 307,
    headers: { location: tinta, "cache-control": "public, max-age=86400, s-maxage=3600" },
  });
}

/**
 * Raspunsul rutelor `/<slug>/favicon.ico`, `/<slug>/apple-touch-icon.png` si `/<slug>/apple-touch-icon-precomposed.png`.
 *
 * Citire ingusta: publicarea, logo-ul si `favicon_url` scos din `page_content` chiar in baza, nu tot antetul magazinului
 * (`incarcaAntetMagazin` aduce `page_content` intreg si zeci de coloane).
 */
export async function raspunsPictogramaMagazin(slug: string): Promise<Response> {
  const { data, error } = await createAdminClient()
    .from("businesses")
    .select("is_published, logo_url, store_settings(favicon_url:page_content->>favicon_url)")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return raspunsPictograma({ eroare: true });
  if (!data) return raspunsPictograma({ eroare: false, rand: null });
  const setari: unknown = Array.isArray(data.store_settings) ? data.store_settings[0] : data.store_settings;
  const favicon = setari && typeof setari === "object" ? (setari as { favicon_url?: unknown }).favicon_url : null;
  return raspunsPictograma({
    eroare: false,
    rand: {
      is_published: data.is_published,
      logo_url: data.logo_url,
      favicon_url: typeof favicon === "string" ? favicon : null,
    },
  });
}
