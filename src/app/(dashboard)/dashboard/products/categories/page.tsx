import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/supabase/cached-queries";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { citesteDescrierileCategoriilor } from "@/lib/categories/descrieri-panou";
import { CategoriesClient } from "@/components/dashboard/CategoriesClient";
import { magazinulCurent } from "@/lib/acces/magazin-curent";

export default async function CategoriesPage() {
  const supabase = await createClient();
  const user = await getCachedUser();
  if (!user) redirect("/login");

  const { data: business } = await magazinulCurent(supabase, user.id, "produse.vede");

  if (!business) redirect("/dashboard");

  // Windowed read: a plain select silently truncates at the 1000-row
  // PostgREST cap and would hide categories from the management UI.
  const [categories, descrieri] = await Promise.all([
    fetchAllRows("dashboard.categories", (from, to) =>
      supabase
        .from("categories")
        .select("id, business_id, parent_id, name, sort_order, is_active, image_url, created_at, updated_at")
        .eq("business_id", business.id)
        .order("sort_order")
        .order("created_at")
        .order("id")
        .range(from, to)
    ),
    // ⚠ Descrierile pentru Google, SEPARAT si tolerant, niciodata in selectul de mai sus: o
    // eroare acolo (coloana lipsa inaintea migratiei) ar fi golit lista. Vezi functia.
    citesteDescrierileCategoriilor(supabase, business.id),
  ]);

  return (
    <CategoriesClient
      businessId={business.id}
      initialCategories={categories}
      descrieriInitiale={descrieri.descrieri}
      descrieriCitite={descrieri.citite}
    />
  );
}
