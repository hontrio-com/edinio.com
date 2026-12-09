import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLANS, ROLES } from "@/lib/plans";
import { logAudit } from "@/lib/audit";
import { abonamentulDeAratatAlContului } from "@/lib/abonament/magazin";
import { oglindestePeCont, scrieAbonament, tintaContului } from "@/lib/abonament/scriere";
import { magazineleTintei } from "@/lib/abonament/eveniment";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): panoul de administrare. */
export const maxDuration = 60;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await req.json() as {
    plan?: string; role?: string;
    /** Schimba planul unui SINGUR magazin al omului (pagina magazinului din admin). Fara el: al tuturor. */
    business_id?: string;
  };

  if (body.plan && !(PLANS as readonly string[]).includes(body.plan)) {
    return NextResponse.json({ error: "Plan invalid" }, { status: 400 });
  }
  if (body.role && !(ROLES as readonly string[]).includes(body.role)) {
    return NextResponse.json({ error: "Rol invalid" }, { status: 400 });
  }

  const adminClient = createAdminClient();

  // Fetch old values for audit trail
  const { data: oldProfile } = await adminClient
    .from("users_profile")
    .select("role")
    .eq("id", id)
    .single();

  /*
   * PLANUL E AL MAGAZINELOR (etapa E3 din docs/magazine-si-roluri/PLAN.md), nu al contului. Butonul de plan de pe
   * pagina unui utilizator schimba planul TUTUROR magazinelor lui (asa a lucrat mereu: planul contului le acoperea pe
   * toate); cel de pe pagina unui magazin trimite `business_id` si il schimba doar pe acela.
   *
   * ⚠ Ca inainte: se scrie DOAR planul, nu si data. Si tot ca inainte, un abonament Stripe viu il rescrie la
   * urmatoarea plata; un plan dat cu alt pret se face in Stripe (cupon + `plan` in metadatele abonamentului).
   */
  let planVechi: string | undefined;
  if (body.plan) {
    planVechi = (await abonamentulDeAratatAlContului(adminClient, id))?.plan ?? "free";
    const tinta = await tintaContului(adminClient, id, body.business_id);
    if (tinta.fel === "eroare") return NextResponse.json({ error: tinta.mesaj }, { status: 500 });
    if (tinta.fel === "necunoscuta") return NextResponse.json({ error: "Magazinul nu este al acestui utilizator." }, { status: 400 });
    const scris = await scrieAbonament(adminClient, tinta, { plan: body.plan }, "admin");
    const eroarePlan = scris.eroare ?? await oglindestePeCont(adminClient, magazineleTintei(tinta), { plan: body.plan });
    if (eroarePlan) return NextResponse.json({ error: eroarePlan }, { status: 500 });
  }

  if (body.role) {
    const { error } = await adminClient.from("users_profile").update({ role: body.role }).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (body.plan) {
    await logAudit(admin.id, "user.plan_change", "user", id, {
      old_plan: planVechi,
      new_plan: body.plan,
      ...(body.business_id ? { business_id: body.business_id } : {}),
    });
  }
  if (body.role) {
    await logAudit(admin.id, "user.role_change", "user", id, {
      old_role: oldProfile?.role,
      new_role: body.role,
    });
  }

  return NextResponse.json({ success: true });
}
