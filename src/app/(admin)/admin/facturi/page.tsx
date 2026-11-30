import { requireAdmin } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdminInvoicesClient } from "@/components/admin/AdminInvoicesClient";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";

export const metadata = { title: "Facturi" };

export default async function AdminInvoicesPage() {
  /* ⚠ Paza pe FIECARE pagina, nu doar in aspect. Vezi nota din layout. */
  await requireAdmin();
  const admin = createAdminClient();

  // Lista ramane la ultimele 500; harta de nume trebuie completa (peste 1000
  // de useri, numele apareau "—" din cauza cap-ului PostgREST).
  const [{ data: invoices }, profiles] = await Promise.all([
    admin
      .from("invoices")
      .select("id, user_id, business_id, plan, amount, currency, smartbill_series, smartbill_number, stripe_invoice_id, status, created_at, smartbill_error")
      .order("created_at", { ascending: false })
      .limit(500),
    fetchAllRows("admin.invoices.profiles", (f, t) =>
      admin.from("users_profile").select("id, full_name").order("id").range(f, t)),
  ]);

  const profileMap = new Map(profiles.map((p) => [p.id, p.full_name]));

  /*
   * Magazinul pentru care s-a platit (etapa E4 a lucrarii „magazine si roluri”: factura isi poarta magazinul). Un cont
   * poate avea mai multe magazine, deci numele omului nu mai spune pentru care e factura. Se cer doar magazinele din
   * lista aratata; o citire cazuta lasa coloana goala, nu opreste pagina.
   */
  const idMagazine = [...new Set((invoices ?? []).map((inv) => inv.business_id).filter((id): id is string => !!id))];
  const { data: magazine } = idMagazine.length > 0
    ? await admin.from("businesses").select("id, store_name, business_name").in("id", idMagazine)
    : { data: [] as { id: string; store_name: string | null; business_name: string }[] };
  const magazinMap = new Map((magazine ?? []).map((m) => [m.id, numeleMagazinului(m)]));

  const enriched = (invoices ?? []).map((inv) => ({
    ...inv,
    user_name: profileMap.get(inv.user_id) ?? "—",
    business_name: inv.business_id ? magazinMap.get(inv.business_id) ?? null : null,
  }));

  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <AdminInvoicesClient invoices={enriched} />
    </div>
  );
}
