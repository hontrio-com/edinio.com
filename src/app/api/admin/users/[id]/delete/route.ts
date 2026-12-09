import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { clientiiStripeAiContului } from "@/lib/abonament/client-stripe";
import { anuleazaAbonamenteleClientilor, platileStripe } from "@/lib/abonament/plati-stripe";
import { echipeleMagazinelorContului } from "@/lib/echipa/stergere-cont";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): stergerea contului anuleaza abonamentele Stripe si sterge in cascada. */
export const maxDuration = 300;

/*
 * STERGEREA UNUI CONT DIN PANOUL DE ADMIN.
 *
 * ⚠ PANA LA 01.12.2026 RUTA STERGEA DIRECT UTILIZATORUL, si atat. Stergerea ia in cascada magazinele omului, cu
 * randurile lor de abonament, deci dupa ea nu mai ramane de unde afla ce abonamente de plata avea. Doua urmari:
 *   - abonamentele lui Stripe ramaneau in viata: omul era taxat luna de luna pentru un cont sters, iar fiecare plata
 *     ajungea la un webhook care nu mai avea pe cine s-o scrie;
 *   - magazinele lui cu echipa dispareau de sub oamenii care lucrau in ele, fara niciun cuvant.
 * Stergerea contului de catre omul insusi (`deleteAccount`) le verifica pe amandoua; de aici treceau neverificate.
 * Acum ruta trece prin aceleasi doua porti, in aceeasi ordine, si se opreste la „nu stiu”:
 *   1. niciun magazin al contului nu are oameni in echipa (altfel intai se muta proprietatea ori se scot oamenii);
 *   2. tot ce ar mai putea taxa omul se anuleaza (`anuleazaAbonamenteleClientilor`); un esec opreste stergerea.
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminApi();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  // Prevent self-deletion
  if (admin.id === id) return NextResponse.json({ error: "Nu te poti sterge pe tine insuti" }, { status: 400 });

  const adminClient = createAdminClient();

  // 1. echipele magazinelor lui
  const echipe = await echipeleMagazinelorContului(adminClient, id);
  if (echipe === null) {
    return NextResponse.json({ error: "Nu am putut verifica echipele magazinelor acestui cont, deci nu l-am șters. Încearcă din nou." }, { status: 500 });
  }
  const cuEchipa = echipe.filter((m) => m.membri > 0);
  if (cuEchipa.length > 0) {
    return NextResponse.json({
      error: `Contul are magazine cu oameni în echipă (${cuEchipa.map((m) => `„${m.nume}”`).join(", ")}): ar rămâne fără magazin. `
        + "Mută întâi proprietatea către unul dintre ei ori scoate oamenii din echipă.",
    }, { status: 409 });
  }

  // 2. abonamentele de plata
  const { clienti, necitit } = await clientiiStripeAiContului(adminClient, id);
  if (necitit) {
    return NextResponse.json({ error: "Nu am putut verifica abonamentele acestui cont, deci nu l-am șters. Încearcă din nou." }, { status: 500 });
  }
  let abonamenteAnulate = 0;
  if (clienti.length > 0) {
    const plati = platileStripe();
    const anulare = plati ? await anuleazaAbonamenteleClientilor(plati, clienti) : { anulate: 0, esec: true };
    abonamenteAnulate = anulare.anulate;
    if (anulare.esec) {
      await logAudit(admin.id, "user.delete_oprit", "user", id, { motiv: "abonament neanulat", abonamente_anulate: anulare.anulate });
      return NextResponse.json({
        error: anulare.anulate > 0
          ? "O parte din abonamentele contului au fost anulate, dar nu toate, deci contul NU a fost șters. Anulează restul din Stripe, apoi încearcă din nou."
          : "Abonamentul contului nu a putut fi anulat la Stripe, deci contul nu a fost șters. Încearcă din nou peste câteva minute.",
      }, { status: 502 });
    }
  }

  const { error } = await adminClient.auth.admin.deleteUser(id);
  if (error) {
    return NextResponse.json({
      error: abonamenteAnulate > 0 ? `${error.message} (abonamentele contului au fost deja anulate)` : error.message,
    }, { status: 500 });
  }

  await logAudit(admin.id, "user.delete", "user", id, { abonamente_anulate: abonamenteAnulate });

  return NextResponse.json({ success: true });
}
