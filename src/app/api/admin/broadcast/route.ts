import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { planurileConturilor } from "@/lib/abonament/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): lucru in masa (export sau trimitere catre toti). */
export const maxDuration = 300;

interface BroadcastBody {
  subject: string;
  message: string;
  filter?: {
    plan?: string;
    role?: string;
  };
}

export async function POST(req: NextRequest) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json()) as BroadcastBody;

  if (!body.subject || !body.message) {
    return NextResponse.json({ error: "subject si message sunt obligatorii" }, { status: 400 });
  }

  const adminClient = createAdminClient();

  /*
   * Filtrul pe plan: planul e al MAGAZINELOR (etapa E3 din docs/magazine-si-roluri/PLAN.md), deci „conturile de pe
   * planul X” sunt cele al caror plan de aratat e X (cel mai bun dintre abonamentele magazinelor lor); `free` = cele
   * fara niciun abonament platit. Pana la E3 filtrul era pe coloana de pe cont.
   *
   * O citire cazuta opreste trimiterea: cu planuri necunoscute, mesajul ar pleca la altcineva decat a ales adminul.
   */
  let planuri: Awaited<ReturnType<typeof planurileConturilor>> | null = null;
  if (body.filter?.plan) {
    try {
      planuri = await planurileConturilor(adminClient);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "planurile nu s-au putut citi" }, { status: 500 });
    }
  }

  // Toti userii care se potrivesc filtrului, in ferestre .range(): un query
  // simplu e taiat silentios la 1000 si broadcast-ul ar sari peste restul.
  const users: { id: string }[] = [];
  for (let from = 0; ; from += 1000) {
    let query = adminClient.from("users_profile").select("id");
    if (body.filter?.role) {
      query = query.eq("role", body.filter.role);
    }
    const { data, error } = await query.order("id").range(from, from + 999);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    users.push(...(data ?? []).filter((u) => !planuri || (planuri.get(u.id)?.plan ?? "free") === body.filter?.plan));
    if (!data || data.length < 1000) break;
  }

  const recipientCount = users.length;

  // Insert notifications for each user
  if (recipientCount > 0) {
    const rows = users.map((u) => ({
      user_id: u.id,
      /* Un mesaj al platformei e al CONTULUI, nu al unui magazin: fara magazin, se vede in oricare dintre magazinele omului. */
      business_id: null,
      title: body.subject,
      message: body.message,
      type: "broadcast",
    }));

    // Insert in batches of 500
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500);
      await adminClient.from("notifications").insert(batch);
    }
  }

  await logAudit(admin.id, "broadcast.send", "broadcast", null, {
    subject: body.subject,
    message: body.message,
    filter: body.filter ?? null,
    recipients: recipientCount,
  });

  return NextResponse.json({ success: true, recipients: recipientCount });
}
