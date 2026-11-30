import { requireAdmin } from "@/lib/admin-guard";
import { Suspense } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdminOverview } from "@/components/admin/AdminOverview";
import { Skeleton } from "@/components/ui/skeleton";
import { toateAbonamentele, type AbonamentCuProprietar } from "@/lib/abonament/magazin";
import { abonamentelePeConturi, abonamentelePlatitoare } from "@/lib/abonament/forma";

export const metadata = { title: "Prezentare generala" };

/**
 * Coaja paginii pleaca imediat; cifrele curg dupa ea.
 *
 * Cele 14 interogari stateau direct in corpul paginii, deci nimic nu ajungea la
 * browser pana nu raspundea si cea mai lenta dintre ele — inclusiv citirea
 * INTEGRALA a facturilor platite, care creste cu vechimea platformei.
 * Sub `<Suspense>`, cadrul pleaca acum si scheletul tine locul doar panoului.
 */
export default async function AdminPage() {
  /* ⚠ Paza pe FIECARE pagina, nu doar in aspect. Vezi nota din layout. */
  await requireAdmin();
  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <Suspense fallback={<ScheletPrezentare />}>
        <PrezentareGenerala />
      </Suspense>
    </div>
  );
}

function ScheletPrezentare() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-48 rounded-xl" />

      {/* randul de carduri mari */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-[136px] rounded-2xl" />
        ))}
      </div>

      {/* grila de statistici */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[136px] rounded-2xl" />
        ))}
      </div>

      {/* graficul de venituri */}
      <Skeleton className="h-72 rounded-2xl" />
    </div>
  );
}

async function PrezentareGenerala() {
  const admin = createAdminClient();

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();

  const [
    { count: totalUsers },
    { count: newUsersThisMonth },
    { count: newUsersLastMonth },
    { count: activeBusinesses },
    { count: totalBusinesses },
    { count: pendingSupport },
    { data: recentUsers },
    { data: recentTickets },
    { data: allInvoices },
    { data: mrrInvoices },
    { data: failedInvoices },
    { data: recentAudit },
    abonamente,
  ] = await Promise.all([
    admin.from("users_profile").select("*", { count: "exact", head: true }),
    admin.from("users_profile").select("*", { count: "exact", head: true }).gte("created_at", monthStart),
    admin.from("users_profile").select("*", { count: "exact", head: true }).gte("created_at", lastMonthStart).lt("created_at", monthStart),
    admin.from("businesses").select("*", { count: "exact", head: true }).eq("is_published", true),
    admin.from("businesses").select("*", { count: "exact", head: true }),
    admin.from("support_tickets").select("*", { count: "exact", head: true }).in("status", ["open", "in_progress"]),
    admin.from("users_profile").select("id, full_name, role, created_at").order("created_at", { ascending: false }).limit(8),
    admin.from("support_tickets").select("id, subject, status, priority, created_at").order("created_at", { ascending: false }).limit(6),
    admin.from("invoices").select("amount, created_at, plan").eq("status", "paid").order("created_at", { ascending: false }),
    admin.from("invoices").select("amount").eq("status", "paid").neq("plan", "domain").gte("created_at", thirtyDaysAgo),
    // Failed invoices (SmartBill errors)
    admin.from("invoices").select("id, smartbill_error").not("smartbill_error", "is", null),
    // Recent audit log entries
    admin.from("admin_audit_log").select("id, action, target_type, created_at").order("created_at", { ascending: false }).limit(5),
    /*
     * Abonamentele sunt ale MAGAZINELOR (etapa E3 din docs/magazine-si-roluri/PLAN.md). Din lista lor ies planul de
     * aratat pe fiecare cont si abonamentele platite expirate. La o citire cazuta panoul ramane in picioare, cu zero
     * la aceste cifre (ca atunci cand interogarile de pe cont nu raspundeau), iar eroarea se scrie in jurnal.
     */
    toateAbonamentele(admin).catch((e: unknown) => {
      console.error("[admin] abonamentele nu s-au putut citi:", e instanceof Error ? e.message : e);
      return [] as AbonamentCuProprietar[];
    }),
  ]);

  const planuri = abonamentelePeConturi(abonamente);
  const planulContului = (id: string) => planuri.get(id)?.plan ?? "free";
  // Payment health: abonamente platite cu data trecuta (pana la E3: conturi cu plan platit expirat).
  const acum = now.getTime();
  const pastDueCount = abonamentelePlatitoare(abonamente)
    .filter((a) => a.plan_expires_at !== null && new Date(a.plan_expires_at).getTime() < acum).length;

  // Revenue calculations — exclude domain invoices (one-time purchases)
  const subscriptionInvoices = (allInvoices ?? []).filter((i) => i.plan !== "domain");
  const totalRevenue = subscriptionInvoices.reduce((s, r) => s + r.amount, 0);
  const revenueThisMonth = subscriptionInvoices
    .filter((i) => i.created_at >= monthStart)
    .reduce((s, r) => s + r.amount, 0);
  const mrr = (mrrInvoices ?? []).reduce((s, r) => s + r.amount, 0);
  const arr = mrr * 12;

  // Plan distribution: un plan pe cont (cel mai bun dintre abonamentele magazinelor lui); conturile fara
  // niciun abonament sunt `free`.
  const pePlan: Record<string, number> = {};
  for (const a of planuri.values()) pePlan[a.plan] = (pePlan[a.plan] ?? 0) + 1;
  const platite = Object.entries(pePlan).filter(([plan]) => plan !== "free");
  const faraAbonament = Math.max(0, (totalUsers ?? 0) - platite.reduce((suma, [, n]) => suma + n, 0));
  const usersByPlan = [
    ...(faraAbonament > 0 ? [{ plan: "free", count: faraAbonament }] : []),
    ...platite.map(([plan, count]) => ({ plan, count })),
  ];

  // Revenue chart: last 6 months
  const revenueByMonth: Record<string, number> = {};
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    revenueByMonth[key] = 0;
  }
  for (const inv of subscriptionInvoices) {
    const key = inv.created_at.slice(0, 7);
    if (key in revenueByMonth) revenueByMonth[key] += inv.amount;
  }
  const revenueChart = Object.entries(revenueByMonth).map(([month, total]) => ({
    month: new Date(month + "-01").toLocaleDateString("ro-RO", { month: "short", year: "2-digit" }),
    total,
  }));

  return (
    <AdminOverview
      stats={{
        totalUsers: totalUsers ?? 0,
        newUsersThisMonth: newUsersThisMonth ?? 0,
        newUsersLastMonth: newUsersLastMonth ?? 0,
        totalRevenue,
        revenueThisMonth,
        mrr,
        arr,
        activeBusinesses: activeBusinesses ?? 0,
        totalBusinesses: totalBusinesses ?? 0,
        pendingSupport: pendingSupport ?? 0,
        pastDueCount,
        failedInvoicesCount: failedInvoices?.length ?? 0,
      }}
      recentUsers={(recentUsers ?? []).map((u) => ({ ...u, plan: planulContului(u.id) }))}
      recentTickets={recentTickets ?? []}
      revenueChart={revenueChart}
      usersByPlan={usersByPlan}
      allInvoices={subscriptionInvoices.map((i) => ({ amount: i.amount, created_at: i.created_at }))}
      recentAudit={(recentAudit ?? []).map((a) => ({ action: a.action, target_type: a.target_type, created_at: a.created_at }))}
    />
  );
}
