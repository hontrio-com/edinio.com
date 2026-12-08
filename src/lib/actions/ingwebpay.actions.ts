"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import {
  intrebareaDeconectariiIng, platiInDrumIngwebpay, platileIngwebpayPentruPanou, verificaPlataIngwebpayDinPanou,
} from "@/lib/ingwebpay/din-panou";
import type { PlataIngwebpayPanou } from "@/lib/ingwebpay/panou";
import {
  salveazaIngwebpay, verificaLegaturaSalvataIng, type RezultatSalvareIng, type RezultatVerificareLegaturaIng,
} from "@/lib/ingwebpay/salvare";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { VEDE_COMENZI_DIN_AFARA, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`). */
const { magazinulMeuSauNimic } = poartaIntegrarii("ING WebPay");

/**
 * Actiunile panoului pentru ING WebPay. Fiecare isi verifica omul: un modul "use server" e un set de capete HTTP
 * publice, deci `businessId` venit din browser nu dovedeste nimic. Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ⚠ AICI E NUMAI POARTA. Ce se intampla dupa ea sta in doua module fara "use server", probate cu baza de proba:
 * `lib/ingwebpay/salvare.ts` (salvarea si „Verifică legătura”) si `lib/ingwebpay/din-panou.ts` (caseta comenzii).
 *
 * ⚠ NICIO ACTIUNE DE AICI NU INTOARCE BANI: ING WebPay nu are un apel de rambursare. Banii se intorc din consola ING,
 * iar Edinio afla intreband banca.
 *
 * ⚠ DATELE DE ACCES PLEACA LA ING NUMAI LA CEREREA UNUI OM, O SINGURA DATA PE CERERE: dupa trei parole gresite la
 * rand banca blocheaza utilizatorul (ghidul ei). Regula intreaga: antetul din `lib/ingwebpay/config.ts`.
 */

async function magazinulOmului(cerinta: Cerinta, businessId: string): Promise<{ ok: true; slug: string | null; userId: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Neautorizat" };
  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug");
  if (!biz) return { ok: false, error: "Acces interzis" };
  return { ok: true, slug: biz.slug ?? null, userId: user.id };
}

/** Paginile care arata starea integrarii: lista de integrari, setarile, vitrina (metoda apare ori dispare la comanda). */
function reimprospateazaIntegrarea(slug: string | null): void {
  revalidatePath("/dashboard/features/ingwebpay");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (slug) revalidatePath(`/${slug}`);
}

/**
 * Salveaza configurarea ING WebPay.
 *
 * `input` e formularul, asa cum vine din browser (se citeste camp cu camp in `planulSalvariiIng`). `confirmat` = omul
 * a vazut ca ING nu a primit ultimele incercari si o cere totusi pe aceasta (vezi `RezultatSalvareIng`, „confirmare”).
 *
 * ⚠ PAROLA E SCRISA O DATA SI NU MAI COBOARA IN PAGINA: goala in formular inseamna „pastreaz-o pe cea salvata”, iar
 * atunci nu pleaca nimic la ING.
 */
export async function salveazaConfigIngwebpay(businessId: string, input: unknown, confirmat?: boolean): Promise<RezultatSalvareIng> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, fel: "eroare", error: om.error };

  const r = await salveazaIngwebpay(createAdminClient(), businessId, input, { confirmat: confirmat === true, userId: om.userId });
  /* Si un refuz schimba ce arata paginile: datele salvate ale aceluiasi utilizator au fost oprite. */
  if (r.success || r.fel === "refuzate") reimprospateazaIntegrarea(om.slug);
  return r;
}

/**
 * „Verifică legătura”: o intrebare la ING cu datele de acces SALVATE (nimic din formular).
 *
 * ⚠ E O SCRIERE, nu o citire: bifeaza legatura verificata ori, la refuz, opreste platile si anunta comerciantul. De
 * aceea cere dreptul de a administra integrarile, ca salvarea.
 */
export async function verificaLegaturaIngwebpay(businessId: string, confirmat?: boolean): Promise<RezultatVerificareLegaturaIng> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { fel: "eroare", mesaj: om.error };

  const r = await verificaLegaturaSalvataIng(createAdminClient(), businessId, { confirmat: confirmat === true, userId: om.userId });
  if (r.fel === "buna" || r.fel === "credentiale") reimprospateazaIntegrarea(om.slug);
  return r;
}

export type RezultatDeconectareIng =
  | { success: true }
  /** Nimic nu s-a sters: magazinul are plati in drum, iar omul trebuie sa confirme ca stie ce pierde. */
  | { success: false; fel: "confirmare"; error: string; inDrum: number }
  | { success: false; fel: "eroare"; error: string };

/**
 * Deconectarea: configurarea se sterge cu totul (inclusiv parola). Platile deja pornite raman in baza, cu istoria lor.
 *
 * ⚠⚠ LA ING, DECONECTAREA TAIE SINGURUL DRUM PE CARE SE AFLA O PLATA. Banca nu trimite notificari: fara datele de
 * acces, o plata in drum nu mai ajunge niciodata pe comanda, iar banii intorsi din consola nu mai sunt aflati. De
 * aceea, cu plati in drum, deconectarea cere o confirmare care spune cate sunt. Daca nu se pot numara, nu se sterge.
 *
 * Socoteala refuzurilor (`ingwebpay_refuzuri`) ramane: e despre utilizatorul de la banca, nu despre configurare.
 */
export async function deconecteazaIngwebpay(businessId: string, confirmat?: boolean): Promise<RezultatDeconectareIng> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, fel: "eroare", error: om.error };

  if (confirmat !== true) {
    const inDrum = await platiInDrumIngwebpay(createAdminClient(), businessId);
    if (inDrum === null) return { success: false, fel: "eroare", error: "Nu am putut verifica dacă ai plăți ING WebPay în drum. Încearcă din nou peste câteva momente." };
    if (inDrum > 0) return { success: false, fel: "confirmare", inDrum, error: intrebareaDeconectariiIng(inDrum) };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("store_settings").update({ ingwebpay_config: null }).eq("business_id", businessId);
  if (error) {
    await logError({ action: "deconecteazaIngwebpay", message: error.message, details: { code: error.code }, businessId, userId: om.userId, severity: "error" });
    return { success: false, fel: "eroare", error: "Eroare la ștergere." };
  }
  reimprospateazaIntegrarea(om.slug);
  return { success: true };
}

// ─── Pagina comenzii ─────────────────────────────────────────────────────────

/**
 * Platile ING WebPay ale unei comenzi, pentru caseta din pagina comenzii. Ce arata fiecare plata se hotaraste in
 * `plataPentruPanou` (`lib/ingwebpay/panou`); aici e numai poarta.
 */
export async function platileIngwebpayAleComenzii(
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataIngwebpayPanou[] } | { error: string }> {
  const om = await magazinulOmului(VEDE_COMENZI_DIN_AFARA, businessId);
  if (!om.ok) return { error: om.error };
  return platileIngwebpayPentruPanou(createAdminClient(), businessId, String(orderId ?? ""));
}

/**
 * ═══ „VERIFICĂ LA ING” ═══
 *
 * Intreaba banca despre o plata a comenzii si aplica raspunsul, exact ca cronul: o plata incasata pe o comanda in
 * regula marcheaza comanda platita; banii intorsi se tin minte; ce nu se potriveste se spune, fara sa atinga comanda.
 *
 * ⚠ Cere `comenzi.editeaza`: raspunsul bancii poate marca o comanda platita. Nu muta bani si nu hotaraste nimic
 * altceva decat ar hotari cronul la urmatoarea lui trecere; doar o face acum.
 */
export async function verificaPlataIngwebpay(
  orderId: string,
  idPlata: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Neautorizat" };

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders").select("id, business_id").eq("id", String(orderId ?? "")).maybeSingle();
  if (!order) return { success: false, error: "Comanda nu există" };

  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, order.business_id, "comenzi.editeaza", "id, slug");
  if (!biz) return { success: false, error: "Acces interzis" };

  const r = await verificaPlataIngwebpayDinPanou(admin, { businessId: order.business_id, orderId: order.id, idPlata: String(idPlata ?? "") });

  revalidatePath(`/dashboard/orders/${order.id}`);
  /* Un refuz de acces a oprit platile magazinului: si paginile integrarii arata altceva. */
  if (r.accesOprit) reimprospateazaIntegrarea(biz.slug ?? null);
  return r.success ? { success: true, mesaj: r.mesaj } : { success: false, error: r.error };
}
