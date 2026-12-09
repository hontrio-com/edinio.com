import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refuzaDacaMfaNeconfirmat } from "@/lib/auth/cere-mfa";
import { parseShippingClasses } from "@/lib/shipping/rules";
import { magazinulNumit } from "@/lib/acces/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): lucru in masa (export sau trimitere catre toti). */
export const maxDuration = 300;

// Complete product catalogue export → CSV.
// Column headers intentionally match the import auto-mapper synonyms (see
// src/lib/import/presets.ts), so an exported file re-imports cleanly (round-trip).

const PAGE = 1000;

type Cat = { id: string; name: string; parent_id: string | null };

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function num(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : "";
}

// ── Variants (page_sections.variants) → 2 CSV columns ───────────────────────
// Combination price/stock can be either string (saved from the product form) or
// number (saved from an import), so everything goes through num()/String().
//  • "Optiuni variante": axis defs  → "Marime: S, M, L | Culoare: Rosu, Negru"
//  • "Variante": one combination per line →
//      "S / Rosu | pret=79.99 | pret_vechi=99 | sku=ABC | ean=594... | stoc=10 | activ=da | imagine=URL"
type VOpt = { name?: string; values?: unknown };
type VCombo = {
  title?: string;
  price?: number | string | null;
  compare_at_price?: number | string | null;
  sku?: string;
  /** Codul de bare al combinatiei. Fara el, un dus-intors export-import il pierde. */
  gtin?: string;
  stock_quantity?: number | string | null;
  image?: string;
  enabled?: boolean;
};
type VS = { enabled?: boolean; options?: VOpt[]; combinations?: VCombo[] };

function variantOptionsCell(v: VS | null | undefined): string {
  if (!v?.enabled || !Array.isArray(v.options)) return "";
  return v.options
    .map((o) => {
      const name = (o?.name ?? "").trim();
      const vals = Array.isArray(o?.values)
        ? (o!.values as unknown[]).map((x) => String(x).trim()).filter(Boolean)
        : [];
      return name && vals.length ? `${name}: ${vals.join(", ")}` : "";
    })
    .filter(Boolean)
    .join(" | ");
}

function variantCombosCell(v: VS | null | undefined): string {
  if (!v?.enabled || !Array.isArray(v.combinations)) return "";
  const lines: string[] = [];
  for (const c of v.combinations) {
    const title = (c?.title ?? "").trim();
    if (!title) continue;
    const parts = [title];
    const price = num(c.price);
    if (price !== "") parts.push(`pret=${price}`);
    const cmp = num(c.compare_at_price);
    if (cmp !== "") parts.push(`pret_vechi=${cmp}`);
    const sku = (c.sku ?? "").trim();
    if (sku) parts.push(`sku=${sku}`);
    const ean = (c.gtin ?? "").trim();
    if (ean) parts.push(`ean=${ean}`);
    const stoc = num(c.stock_quantity);
    if (stoc !== "") parts.push(`stoc=${stoc}`);
    parts.push(`activ=${c.enabled === false ? "nu" : "da"}`);
    const img = (c.image ?? "").trim();
    if (img) parts.push(`imagine=${img}`);
    lines.push(parts.join(" | "));
  }
  return lines.join("\n");
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Neautorizat" }, { status: 401 });

  // Al doilea strat de poarta MFA (primul e in proxy). Ruta scoate TOT catalogul
  // — preturi, stocuri, SKU/EAN, variante — deci merita verificata de doua ori.
  const refuz = await refuzaDacaMfaNeconfirmat(user.id);
  if (refuz) return refuz;

  /*
   * Magazinul il numeste pagina (`?magazin=`), nu cookie-ul (etapa E5 a lucrarii „magazine si roluri”): cu doua file
   * pe doua magazine, exportul ar fi scos catalogul celuilalt magazin, sub numele de fisier al acestuia.
   */
  const numit = await magazinulNumit(supabase, user.id, new URL(request.url).searchParams.get("magazin"), "produse.vede", "id, slug");
  if (numit.fel === "eroare") return NextResponse.json({ error: "Magazinul nu a putut fi verificat. Incearca din nou." }, { status: 500 });
  if (numit.fel === "nenumit") return NextResponse.json({ error: "Reincarca pagina si incearca din nou." }, { status: 400 });
  if (numit.fel !== "gasit") return NextResponse.json({ error: "Magazin negasit" }, { status: 404 });
  const biz = numit.magazin;

  // Shipping classes live as JSON on store_settings; map id -> name so the export
  // is human-readable and re-imports by name (see the committer's reverse lookup).
  const { data: settings, error: eSettings } = await supabase
    .from("store_settings")
    .select("shipping_classes")
    .eq("business_id", biz.id)
    .maybeSingle();
  /*
   * ⚠ Acelasi dus-intors, aceeasi paguba ca la categorii.
   *
   * Fara `error`, o citire picata da `settings` null, harta ramane goala, si
   * coloana „Clasa transport" iese GOALA pentru toate produsele. Reimportat,
   * fisierul le muta pe toate pe clasa standard — adica preturile de livrare ale
   * magazinului, rescrise in tacere. Un export incomplet e mai rau decat unul
   * care nu se face.
   */
  if (eSettings) {
    return NextResponse.json(
      { error: "Nu am putut citi setarile magazinului. Exportul s-a oprit ca sa nu iasa un fisier cu clasele de transport pierdute." },
      { status: 500 },
    );
  }
  const shipClassName = new Map<string, string>();
  for (const c of parseShippingClasses(settings?.shipping_classes ?? [])) {
    shipClassName.set(c.id, c.name);
  }

  // Categories → resolve full hierarchical path (Parinte > Copil) for round-trip.
  // Windowed: cataloagele importate pot depasi cap-ul de 1000 de randuri PostgREST.
  const catRows: Cat[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("categories")
      .select("id, name, parent_id")
      .eq("business_id", biz.id)
      .order("id")
      .range(from, from + PAGE - 1);
    /*
     * ⚠ `error` verificat, nu doar `data`.
     *
     * La o citire picata, `data` e `null`, iar `?? []` il preface in „magazinul
     * n-are categorii" — bucla se opreste la prima fereastra scurta si
     * `categoryPath()` intoarce numele brut in loc de calea „Parinte > Copil".
     * CSV-ul iese cu 200, cu toate produsele, si doar cu ierarhia pierduta.
     *
     * Fisierul e facut ANUME pentru dus-intors export/import: reimportat, ar
     * reconstrui arborele gresit — categorii aplatizate sau duplicate. Deci un
     * export incomplet e mai rau decat unul care nu se face. Interogarea de
     * produse de mai jos verifica deja `error` si da 500; asta n-o facea.
     */
    if (error) {
      return NextResponse.json(
        { error: "Nu am putut citi categoriile. Exportul s-a oprit ca sa nu iasa un fisier cu ierarhia pierduta." },
        { status: 500 },
      );
    }
    catRows.push(...((data ?? []) as Cat[]));
    if (!data || data.length < PAGE) break;
  }
  const cats = catRows;
  const catById = new Map(cats.map((c) => [c.id, c]));
  const catByName = new Map<string, Cat>();
  for (const c of cats) if (!catByName.has(c.name)) catByName.set(c.name, c);

  function categoryPath(name: string | null): string {
    if (!name) return "";
    const row = catByName.get(name);
    if (!row) return name; // free-text category not in the categories table
    const parts: string[] = [];
    let cur: Cat | undefined = row;
    let guard = 0;
    while (cur && guard++ < 8) {
      parts.unshift(cur.name);
      cur = cur.parent_id ? catById.get(cur.parent_id) : undefined;
    }
    return parts.join(" > ");
  }

  // Fetch every (non-bundle) product, paginated so large catalogues export fully.
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select("name, price, compare_at_price, description, sku, category, tags, images, stock_quantity, track_inventory, weight_grams, is_active, is_featured, slug, external_id, shipping_class, page_sections")
      .eq("business_id", biz.id)
      .eq("is_bundle", false)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return NextResponse.json({ error: "Eroare la export." }, { status: 500 });
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  type PS = {
    short_description?: string;
    stock_status?: string;
    low_stock_threshold?: number;
    dimensions?: { length?: number; width?: number; height?: number };
    specifications?: { label?: string; value?: string }[];
    quantity_tiers?: { enabled?: boolean; mode?: string; tier2_price?: number; tier2_percent?: number; tier2_badge?: string; tier3_price?: number; tier3_percent?: number; tier3_badge?: string };
    seo?: { title?: string; description?: string };
    google?: { gtin?: string; brand?: string };
  };
  const ssOut: Record<string, string> = { in_stock: "in stoc", out_of_stock: "epuizat", preorder: "precomanda" };

  // Full column set — keep in sync with the import template (src/lib/import/templates.ts).
  const header = [
    "Nume", "Pret", "Pret vechi", "Descriere scurta", "Descriere", "SKU", "EAN", "Brand", "Categorie",
    "Etichete", "Imagini", "Stoc", "Prag stoc redus", "Status stoc", "Greutate",
    "Lungime (cm)", "Latime (cm)", "Inaltime (cm)", "Clasa transport", "Publicat", "Recomandat",
    "Specificatii", "Upsell - mod", "Upsell 2 buc - valoare", "Upsell 2 buc - eticheta",
    "Upsell 3 buc - valoare", "Upsell 3 buc - eticheta", "Slug", "ID extern",
    "Titlu SEO", "Descriere SEO", "Optiuni variante", "Variante",
  ];

  const lines = [header.map(csvCell).join(",")];
  for (const p of rows) {
    const images = Array.isArray(p.images) ? (p.images as string[]).filter(Boolean) : [];
    const tags = Array.isArray(p.tags) ? (p.tags as string[]).filter(Boolean) : [];
    const tracked = p.track_inventory === true;
    const ps = (p.page_sections ?? {}) as PS;
    const dim = ps.dimensions ?? {};
    const specs = Array.isArray(ps.specifications)
      ? ps.specifications.filter((s) => s?.label && s?.value).map((s) => `${s.label}: ${s.value}`).join(" | ")
      : "";
    const variants = ((p.page_sections ?? {}) as { variants?: VS }).variants;
    const qt = ps.quantity_tiers;
    const upsellOn = !!(qt && qt.enabled);
    const isPct = qt?.mode === "percent";
    const tierVal = (price?: number, pct?: number): string => {
      if (!upsellOn) return "";
      const v = isPct ? pct : price;
      return v != null && v > 0 ? num(v) : "";
    };
    lines.push([
      csvCell(p.name as string),
      num(p.price as number),
      num(p.compare_at_price as number | null),
      csvCell(ps.short_description ?? ""),
      csvCell(p.description as string | null),
      csvCell(p.sku as string | null),
      csvCell(ps.google?.gtin ?? ""),
      csvCell(ps.google?.brand ?? ""),
      csvCell(categoryPath(p.category as string | null)),
      csvCell(tags.join(", ")),
      csvCell(images.join(" | ")),
      tracked ? num(p.stock_quantity as number | null) : "",
      ps.low_stock_threshold != null ? num(ps.low_stock_threshold) : "",
      ps.stock_status ? (ssOut[ps.stock_status] ?? ps.stock_status) : "",
      p.weight_grams != null ? `${p.weight_grams} g` : "",
      dim.length ? num(dim.length) : "",
      dim.width ? num(dim.width) : "",
      dim.height ? num(dim.height) : "",
      csvCell(p.shipping_class ? (shipClassName.get(p.shipping_class as string) ?? "") : ""),
      p.is_active ? "Da" : "Nu",
      p.is_featured ? "Da" : "Nu",
      csvCell(specs),
      upsellOn ? (isPct ? "procent" : "suma") : "",
      tierVal(qt?.tier2_price, qt?.tier2_percent),
      upsellOn ? csvCell(qt?.tier2_badge ?? "") : "",
      tierVal(qt?.tier3_price, qt?.tier3_percent),
      upsellOn ? csvCell(qt?.tier3_badge ?? "") : "",
      csvCell(p.slug as string | null),
      csvCell(p.external_id as string | null),
      csvCell(ps.seo?.title ?? ""),
      csvCell(ps.seo?.description ?? ""),
      csvCell(variantOptionsCell(variants)),
      csvCell(variantCombosCell(variants)),
    ].join(","));
  }

  // UTF-8 BOM so Excel renders Romanian diacritics correctly; CRLF line endings.
  const csv = "﻿" + lines.join("\r\n");
  const date = new Date().toISOString().slice(0, 10);
  const filename = `produse-${biz.slug ?? "magazin"}-${date}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
