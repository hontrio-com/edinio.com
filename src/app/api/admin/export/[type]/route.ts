import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-guard";
import { createAdminClient, listAllAuthUsers } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit";
import { planurileConturilor } from "@/lib/abonament/magazin";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): lucru in masa (export sau trimitere catre toti). */
export const maxDuration = 300;

type ExportType = "users" | "invoices" | "orders";

function escapeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(values: unknown[]): string {
  return values.map(escapeCsvValue).join(",");
}

/**
 * Exporturile trebuie sa fie COMPLETE: PostgREST taie silentios orice raspuns
 * la 1000 de randuri, deci citim in ferestre .range(). Spre deosebire de
 * fetchAllRows (log + partial), aici o eroare ARUNCA — un CSV partial care
 * arata complet e mai periculos decat un export esuat.
 */
async function fetchAllOrThrow<T>(
  query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

async function exportUsers(adminClient: ReturnType<typeof createAdminClient>): Promise<string> {
  const profiles = await fetchAllOrThrow((from, to) =>
    adminClient
      .from("users_profile")
      .select("id, full_name, role, created_at, suspended_until")
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
  );

  // Fetch auth users for emails and last sign in
  const authUsers: Record<string, { email: string; last_sign_in_at: string | null }> = {};
  if (profiles.length > 0) {
    const authList = await listAllAuthUsers(adminClient);
    for (const u of authList) {
      authUsers[u.id] = {
        email: u.email ?? "",
        last_sign_in_at: u.last_sign_in_at ?? null,
      };
    }
  }

  // Fetch business counts per user
  const businesses = await fetchAllOrThrow((from, to) =>
    adminClient.from("businesses").select("user_id").order("id").range(from, to)
  );

  const businessCounts: Record<string, number> = {};
  for (const b of businesses) {
    businessCounts[b.user_id] = (businessCounts[b.user_id] ?? 0) + 1;
  }

  /*
   * Planul fiecarui om e cel mai bun dintre abonamentele magazinelor lui (etapa E3 din
   * docs/magazine-si-roluri/PLAN.md: abonamentul e al magazinului). Arunca la o citire cazuta, ca restul exportului.
   */
  const planuri = await planurileConturilor(adminClient);

  const headers = ["ID", "Email", "Nume", "Plan", "Rol", "Creat la", "Ultima autentificare", "Afaceri", "Suspendat pana la"];
  const rows = profiles.map((p) => {
    const auth = authUsers[p.id];
    return toCsvRow([
      p.id,
      auth?.email ?? "",
      p.full_name,
      planuri.get(p.id)?.plan ?? "free",
      p.role,
      p.created_at,
      auth?.last_sign_in_at ?? "",
      businessCounts[p.id] ?? 0,
      p.suspended_until ?? "",
    ]);
  });

  return [toCsvRow(headers), ...rows].join("\r\n");
}

async function exportInvoices(adminClient: ReturnType<typeof createAdminClient>): Promise<string> {
  const invoices = await fetchAllOrThrow((from, to) =>
    adminClient
      .from("invoices")
      .select("id, user_id, business_id, plan, amount, currency, status, smartbill_series, smartbill_number, stripe_invoice_id, created_at")
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
  );

  /*
   * Magazinul pentru care s-a platit (etapa E4 din docs/magazine-si-roluri/PLAN.md: factura isi poarta magazinul). Un
   * cont poate avea mai multe magazine, deci numele omului nu mai spune pentru care e factura. Citire intreaga, in
   * ferestre, ca la numele utilizatorilor; o citire cazuta opreste exportul, nu lasa coloana goala pe tacute.
   */
  const numeMagazine: Record<string, string> = {};
  if (invoices.some((inv) => inv.business_id)) {
    const magazine = await fetchAllOrThrow((from, to) =>
      adminClient.from("businesses").select("id, store_name, business_name").order("id").range(from, to)
    );
    for (const m of magazine) numeMagazine[m.id] = numeleMagazinului(m);
  }

  // Fetch user names (windowed full read — .in() cu >1000 de id-uri se
  // trunchiaza si el si depaseste limita de URL)
  const userNames: Record<string, string> = {};
  if (invoices.length > 0) {
    const profiles = await fetchAllOrThrow((from, to) =>
      adminClient.from("users_profile").select("id, full_name").order("id").range(from, to)
    );
    for (const p of profiles) {
      userNames[p.id] = p.full_name;
    }
  }

  /* „Magazin” e ULTIMA coloana: cine citea fisierul dupa pozitia coloanelor le gaseste pe cele vechi la locul lor. */
  const headers = ["ID", "Utilizator", "Nume utilizator", "Plan", "Suma", "Moneda", "Status", "SmartBill serie", "SmartBill numar", "Stripe Invoice ID", "Creat la", "Magazin"];
  const rows = invoices.map((inv) =>
    toCsvRow([
      inv.id,
      inv.user_id,
      userNames[inv.user_id] ?? "",
      inv.plan,
      inv.amount,
      inv.currency,
      inv.status,
      inv.smartbill_series ?? "",
      inv.smartbill_number ?? "",
      inv.stripe_invoice_id ?? "",
      inv.created_at,
      inv.business_id ? numeMagazine[inv.business_id] ?? "" : "",
    ])
  );

  return [toCsvRow(headers), ...rows].join("\r\n");
}

async function exportOrders(adminClient: ReturnType<typeof createAdminClient>): Promise<string> {
  const orders = await fetchAllOrThrow((from, to) =>
    adminClient
      .from("orders")
      .select("id, order_number, business_id, customer_name, customer_phone, customer_email, total, status, payment_method, payment_status, created_at")
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
  );

  // Fetch business names (windowed full read, vezi nota din exportInvoices)
  const businessNames: Record<string, string> = {};
  if (orders.length > 0) {
    const businesses = await fetchAllOrThrow((from, to) =>
      adminClient.from("businesses").select("id, business_name").order("id").range(from, to)
    );
    for (const b of businesses) {
      businessNames[b.id] = b.business_name;
    }
  }

  const headers = ["ID", "Numar comanda", "Afacere", "Client", "Telefon client", "Email client", "Total", "Status", "Metoda plata", "Status plata", "Creat la"];
  const rows = orders.map((ord) =>
    toCsvRow([
      ord.id,
      ord.order_number,
      businessNames[ord.business_id] ?? "",
      ord.customer_name,
      ord.customer_phone,
      ord.customer_email ?? "",
      ord.total,
      ord.status,
      ord.payment_method,
      ord.payment_status,
      ord.created_at,
    ])
  );

  return [toCsvRow(headers), ...rows].join("\r\n");
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { type } = await params;

  if (!["users", "invoices", "orders"].includes(type)) {
    return NextResponse.json({ error: "Tip export invalid. Folositi: users, invoices, orders" }, { status: 400 });
  }

  const exportType = type as ExportType;
  const adminClient = createAdminClient();

  try {
    let csv: string;

    switch (exportType) {
      case "users":
        csv = await exportUsers(adminClient);
        break;
      case "invoices":
        csv = await exportInvoices(adminClient);
        break;
      case "orders":
        csv = await exportOrders(adminClient);
        break;
    }

    const auditAction: AuditAction = `export.${exportType}`;
    await logAudit(admin.id, auditAction, "export", null, { type: exportType });

    const now = new Date().toISOString().slice(0, 10);
    const filename = `${exportType}_${now}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Eroare la export";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
