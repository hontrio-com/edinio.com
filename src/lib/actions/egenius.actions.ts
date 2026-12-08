"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import {
  intrebareaDeconectariiEgenius, platiInDrumEgenius, platileEgeniusPentruPanou, ramburseazaDinPanouEgenius, verificaPlataEgeniusDinPanou,
} from "@/lib/egenius/din-panou";
import type { PlataEgeniusPanou } from "@/lib/egenius/panou";
import {
  salveazaEgenius, verificaLegaturaSalvataEgenius, type RezultatSalvareEgenius, type RezultatVerificareLegaturaEgenius,
} from "@/lib/egenius/salvare";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulRambursarii } from "@/lib/echipa/detalii-jurnal";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { VEDE_COMENZI_DIN_AFARA, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`). */
const { magazinulMeuSauNimic } = poartaIntegrarii("UniCredit eGenius");

/**
 * Actiunile panoului pentru UniCredit eGenius. Fiecare isi verifica omul: un modul "use server" e un set de capete
 * HTTP publice, deci `businessId` ori `idPlata` venite din browser nu dovedesc nimic. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠ AICI E NUMAI POARTA. Ce se intampla dupa ea sta in doua module fara "use server", probate cu baza de proba:
 * `lib/egenius/salvare.ts` (salvarea si „Verifică legătura”) si `lib/egenius/din-panou.ts` (caseta comenzii,
 * „Verifică la bancă” si rambursarea).
 *
 * ⚠ RAMBURSAREA E SINGURA ACTIUNE CARE MUTA BANI: cere `comenzi.anuleaza`, ca la ceilalti procesatori, si lasa urma
 * in jurnalul magazinului (cine, ce comanda, cat). Suma n-o alege nimeni de aici: `ramburseazaPlataEgenius` intreaba
 * intai banca ce s-a luat si ce s-a intors si trimite numai restul, sub registru.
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
  revalidatePath("/dashboard/features/egenius");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (slug) revalidatePath(`/${slug}`);
}

/**
 * Salveaza configurarea UniCredit eGenius. `input` e formularul, asa cum vine din browser (se citeste camp cu camp
 * in `salvare.ts`).
 *
 * ⚠ PAROLA API SI SECRETUL NOTIFICARILOR SE SCRIU O DATA SI NU MAI COBOARA IN PAGINA: goale in formular inseamna
 * „pastreaza-le pe cele salvate”.
 */
export async function salveazaConfigEgenius(businessId: string, input: unknown): Promise<RezultatSalvareEgenius> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, fel: "eroare", error: om.error };

  const r = await salveazaEgenius(createAdminClient(), businessId, input, { userId: om.userId });
  /* Si un refuz poate schimba ce arata paginile: datele salvate pot sa fi fost oprite. */
  if (r.success || r.fel === "refuzate") reimprospateazaIntegrarea(om.slug);
  return r;
}

/**
 * „Verifică legătura”: o intrebare la banca cu datele de acces SALVATE (nimic din formular).
 *
 * ⚠ E O SCRIERE, nu o citire: bifeaza legatura verificata ori, la refuz, opreste platile si anunta comerciantul. De
 * aceea cere dreptul de a administra integrarile, ca salvarea.
 */
export async function verificaLegaturaEgenius(businessId: string): Promise<RezultatVerificareLegaturaEgenius> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { fel: "eroare", mesaj: om.error };

  const r = await verificaLegaturaSalvataEgenius(createAdminClient(), businessId, { userId: om.userId });
  if (r.fel === "buna" || r.fel === "neingaduita" || r.fel === "credentiale") reimprospateazaIntegrarea(om.slug);
  return r;
}

export type RezultatDeconectareEgenius =
  | { success: true }
  /** Nimic nu s-a sters: magazinul are plati in drum, iar omul trebuie sa confirme ca stie ce pierde. */
  | { success: false; fel: "confirmare"; error: string; inDrum: number }
  | { success: false; fel: "eroare"; error: string };

/**
 * Deconectarea: configurarea se sterge cu totul (inclusiv parola API si secretul notificarilor). Platile deja pornite
 * raman in baza, cu istoria lor.
 *
 * ⚠⚠ DECONECTAREA TAIE SINGURUL DRUM PE CARE SE AFLA CE S-A ALES DE O PLATA: intrebarea pusa bancii, cu datele de
 * acces salvate (notificarea bancii doar grabeste intrebarea). Fara ele, o plata in drum nu mai ajunge pe comanda, iar
 * banii intorsi din portal nu mai sunt aflati. De aceea, cu plati in drum, deconectarea cere o confirmare care spune
 * cate sunt. Daca nu se pot numara, nu se sterge.
 */
export async function deconecteazaEgenius(businessId: string, confirmat?: boolean): Promise<RezultatDeconectareEgenius> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, fel: "eroare", error: om.error };

  if (confirmat !== true) {
    const inDrum = await platiInDrumEgenius(createAdminClient(), businessId);
    if (inDrum === null) {
      return { success: false, fel: "eroare", error: "Nu am putut verifica dacă ai plăți UniCredit eGenius în drum. Încearcă din nou peste câteva momente." };
    }
    if (inDrum > 0) return { success: false, fel: "confirmare", inDrum, error: intrebareaDeconectariiEgenius(inDrum) };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("store_settings").update({ egenius_config: null }).eq("business_id", businessId);
  if (error) {
    await logError({ action: "deconecteazaEgenius", message: error.message, details: { code: error.code }, businessId, userId: om.userId, severity: "error" });
    return { success: false, fel: "eroare", error: "Eroare la ștergere." };
  }
  reimprospateazaIntegrarea(om.slug);
  return { success: true };
}

// ─── Pagina comenzii ─────────────────────────────────────────────────────────

/**
 * Platile UniCredit eGenius ale unei comenzi, pentru caseta din pagina comenzii. Ce arata fiecare plata se hotaraste
 * in `plataPentruPanou` (`lib/egenius/panou`); aici e numai poarta.
 */
export async function platileEgeniusAleComenzii(
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataEgeniusPanou[] } | { error: string }> {
  const om = await magazinulOmului(VEDE_COMENZI_DIN_AFARA, businessId);
  if (!om.ok) return { error: om.error };
  return platileEgeniusPentruPanou(createAdminClient(), businessId, String(orderId ?? ""));
}

/**
 * Comanda si magazinul ei, daca omul are dreptul cerut pe el.
 *
 * ⚠ `cerinta` E PRIMUL PARAMETRU: harta permisiunilor (`lib/acces/cerinte-din-cod.ts`) citeste cerinta unui ajutator
 * din acelasi fisier numai de pe primul loc. Pe alt loc, actiunile care il cheama ar parea „socotite la rulare”.
 */
async function comandaOmului(
  cerinta: Cerinta,
  orderId: unknown,
): Promise<{ ok: true; order: { id: string; business_id: string; order_number: string }; slug: string | null; userId: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Neautorizat" };

  const { data: order } = await createAdminClient()
    .from("orders").select("id, business_id, order_number").eq("id", String(orderId ?? "")).maybeSingle();
  if (!order) return { ok: false, error: "Comanda nu există" };

  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, order.business_id, cerinta, "id, slug");
  if (!biz) return { ok: false, error: "Acces interzis" };
  return { ok: true, order, slug: biz.slug ?? null, userId: user.id };
}

/**
 * ═══ „VERIFICĂ LA BANCĂ” ═══
 *
 * Intreaba banca despre o plata a comenzii si aplica raspunsul, exact ca cronul: o plata incasata pe o comanda in
 * regula marcheaza comanda platita; banii intorsi se tin minte; ce nu se potriveste se spune, fara sa atinga comanda.
 *
 * ⚠ Cere `comenzi.editeaza`: raspunsul bancii poate marca o comanda platita. Nu muta bani si nu hotaraste nimic
 * altceva decat ar hotari cronul la urmatoarea lui trecere; doar o face acum.
 */
export async function verificaPlataEgenius(
  orderId: string,
  idPlata: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const c = await comandaOmului("comenzi.editeaza", orderId);
  if (!c.ok) return { success: false, error: c.error };

  const r = await verificaPlataEgeniusDinPanou(createAdminClient(), {
    businessId: c.order.business_id, orderId: c.order.id, idPlata: String(idPlata ?? ""),
  });

  revalidatePath(`/dashboard/orders/${c.order.id}`);
  /* Un refuz de acces a oprit platile magazinului: si paginile integrarii arata altceva. */
  if (r.accesOprit) reimprospateazaIntegrarea(c.slug);
  return r.success ? { success: true, mesaj: r.mesaj } : { success: false, error: r.error };
}

/**
 * ═══ RAMBURSAREA BANILOR PRIN UNICREDIT EGENIUS ═══
 *
 * ⚠⚠ ACTIUNE SEPARATA, nu legata de selectorul de status: acolo „rambursat” e o eticheta pusa dupa o rambursare
 * facuta de mana in portalul bancii. Legata, apasarea obisnuita ar trimite banii a doua oara.
 *
 * ⚠ SI STATUSUL NU SE SCRIE DE AICI: adevarul despre bani il da banca (totalul intors), pe ACEEASI regula ca o
 * rambursare facuta din portalul ei. Un singur drum catre „rambursat”.
 *
 * Fara `idPlata`: plata care a platit comanda (caseta „Plată”). Cu `idPlata`: o plata anume a ACESTEI comenzi, din
 * caseta platilor UniCredit eGenius (una in plus, ori una nelegata de comanda). Un `idPlata` gol NU inseamna „plata
 * comenzii”: ar intoarce banii altei plati decat cea aleasa.
 */
export async function rambourseazaPrinEgenius(
  orderId: string,
  idPlata?: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const c = await comandaOmului("comenzi.anuleaza", orderId);
  if (!c.ok) return { success: false, error: c.error };

  const r = await ramburseazaDinPanouEgenius(createAdminClient(), {
    businessId: c.order.business_id,
    orderId: c.order.id,
    ...(idPlata === undefined || idPlata === null ? {} : { idPlata: String(idPlata) }),
  });

  /* Si o rambursare oprita poate sa fi schimbat ceva: starea citita de la banca s-a aplicat, ori platile s-au oprit. */
  revalidatePath(`/dashboard/orders/${c.order.id}`);
  if (!r.success) {
    reimprospateazaIntegrarea(c.slug);
    return { success: false, error: r.error };
  }

  if (!r.deja) {
    /* Banii au plecat inapoi: in jurnalul magazinului ramane cine, pentru ce comanda si cat (PLAN.md 5.7). */
    await noteazaFaptaCuDetaliu({
      magazinId: c.order.business_id, contId: c.userId, actiune: "comenzi.plata_rambursata", permisiune: "comenzi.anuleaza",
      tintaTip: "comanda", tintaId: c.order.id, detalii: { ...detaliulRambursarii(c.order.order_number, r.sumaBani / 100, "UniCredit eGenius") },
    });
  }
  return { success: true, mesaj: r.mesaj };
}
