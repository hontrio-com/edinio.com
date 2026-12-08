"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { logError } from "@/lib/error-logger";
import {
  CHEIE_HEX_VALIDA, citesteConfigLibrapay, gresealaConfigLibrapay, identificatoriLibrapay, librapayGata,
  type CampLibrapay, type LibrapayConfig, type LibrapayConfigInput,
} from "@/lib/librapay/config";
import { plataPentruPanou, type PlataLibrapayPanou } from "@/lib/librapay/panou";
import { declaraPlataAnulataLibrapay } from "@/lib/librapay/server";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulPlatiiDeclarateAnulate } from "@/lib/echipa/detalii-jurnal";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { VEDE_COMENZI_DIN_AFARA, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`). */
const { magazinulMeuSauNimic } = poartaIntegrarii("LibraPay");

/**
 * Actiunile panoului pentru LibraPay. Fiecare isi verifica omul: un modul "use server" e un set de capete HTTP publice,
 * deci `businessId` venit din browser nu dovedeste nimic. Fisa: `docs/plati/LIBRAPAY.md`.
 *
 * ⚠ NICIO ACTIUNE DE AICI NU MUTA BANI. LibraPay nu are (in documentatia publica) niciun apel de incasare, de anulare
 * ori de citire a starii: incasarea si anularea le face comerciantul in Internet Banking, la LibraPay.
 */

async function magazinulOmului(cerinta: Cerinta, businessId: string): Promise<{ ok: true; slug: string | null; userId: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Neautorizat" };
  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug");
  if (!biz) return { ok: false, error: "Acces interzis" };
  return { ok: true, slug: biz.slug ?? null, userId: user.id };
}

export type RezultatSalvareLibrapay =
  | { success: true; avertisment?: string }
  | { success: false; error: string; camp?: CampLibrapay };

const sir = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/**
 * Salveaza configurarea LibraPay.
 *
 * ⚠ NIMIC NU SE POATE VERIFICA LA LIBRAPAY: nu exista niciun apel de proba. Se verifica doar FORMA (lungimi, cifre,
 * cheie hexazecimala); ca datele sunt chiar cele din evidenta bancii se vede abia la prima plata, pe pagina LibraPay.
 * De aceea Numele, URL-ul si e-mailul se pastreaza exact cum le-a scris omul (intra octet cu octet in semnatura).
 *
 * ⚠ CHEIA E SCRISA O DATA SI NU MAI COBOARA IN PAGINA: goala in formular inseamna „pastreaz-o pe cea salvata”.
 */
export async function salveazaConfigLibrapay(businessId: string, input: LibrapayConfigInput): Promise<RezultatSalvareLibrapay> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };

  /* Cheia veche se citeste DECRIPTATA (service role), dupa garda de mai sus. */
  const admin = createAdminClient();
  const { data: rand, error: eCitire } = await admin
    .from("store_settings").select("librapay_config").eq("business_id", businessId).maybeSingle();
  if (eCitire) return { success: false, error: "Nu am putut citi configurarea existentă. Reîncearcă." };
  const vechea = citesteConfigLibrapay(rand?.librapay_config ?? null);

  /* Omul poate scrie numai ID Merchant (terminalul e ultimele lui 8 cifre) ori numai terminalul. */
  const ident = identificatoriLibrapay(sir(input?.merchant_id), sir(input?.terminal));
  if ("eroare" in ident) {
    return { success: false, error: ident.eroare, camp: ident.eroare.startsWith("Terminal") ? "terminal" : "merchant_id" };
  }

  /* Prin acelasi cititor ca la plata: ce se salveaza e exact ce se va semna. */
  const curat: LibrapayConfig = citesteConfigLibrapay({
    enabled: input?.enabled === true,
    sandbox: input?.sandbox !== false,
    merchant_name: sir(input?.merchant_name),
    merchant_url: sir(input?.merchant_url),
    merchant_email: sir(input?.merchant_email),
    merchant_id: ident.merchant_id,
    terminal: ident.terminal,
    merchant_key: sir(input?.merchant_key),
  });
  const gresit = gresealaConfigLibrapay(curat);
  if (gresit) return { success: false, error: gresit.mesaj, camp: gresit.camp };

  /* Gol = „nu schimba”. Cu cheia care ramane efectiv se hotaraste daca LibraPay poate fi pornit. */
  const cheieEfectiva = curat.merchant_key || vechea.merchant_key;
  if (curat.enabled && !cheieEfectiva) {
    return { success: false, camp: "merchant_key", error: "Ca să pornești LibraPay lipsește Merchant Key." };
  }
  if (curat.enabled && !CHEIE_HEX_VALIDA.test(cheieEfectiva)) {
    return { success: false, camp: "merchant_key", error: "Cheia salvată nu are forma unei chei LibraPay. Scrie din nou Merchant Key primită de la Libra." };
  }
  /* Plasa: „pornit” trebuie sa insemne ca checkoutul chiar il arata (`librapayGata`, regula citita peste tot). */
  if (curat.enabled && !librapayGata({ ...curat, merchant_key: cheieEfectiva })) {
    return { success: false, error: "Configurarea LibraPay nu e completă. Verifică fiecare câmp și salvează din nou." };
  }

  /*
   * Terminalul, ID-ul ori mediul s-au schimbat, iar cheia a ramas cea veche: nu stim daca Libra a dat alta cheie
   * pentru ele (manualul nu spune), deci nu oprim salvarea, dar o spunem. Cu o cheie nepotrivita clientul vede o
   * eroare pe pagina LibraPay, iar noi nu aflam nimic.
   */
  const contSchimbat = !!vechea.merchant_key && !curat.merchant_key
    && (curat.terminal !== vechea.terminal || curat.merchant_id !== vechea.merchant_id || curat.sandbox !== vechea.sandbox);
  const avertisment = contSchimbat
    ? "Am salvat. Ai schimbat terminalul, ID Merchant ori mediul și ai păstrat cheia de dinainte: dacă Libra ți-a dat altă Merchant Key pentru ele, scrie-o acum. Cu o cheie nepotrivită, clienții văd o eroare pe pagina LibraPay."
    : undefined;

  const finala = pastreazaSecretele("librapay_config", curat, rand?.librapay_config);
  const supabase = await createClient();
  const { error } = await supabase
    .from("store_settings")
    .update({ librapay_config: finala as never, updated_at: new Date().toISOString() })
    .eq("business_id", businessId);
  if (error) {
    await logError({ action: "salveazaConfigLibrapay", message: error.message, details: { code: error.code }, businessId, userId: om.userId, severity: "error" });
    return { success: false, error: "Configurarea nu s-a putut salva. Reîncearcă." };
  }

  revalidatePath("/dashboard/features/librapay");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true, avertisment };
}

/**
 * Deconectarea: configurarea se sterge cu totul (inclusiv cheia). Platile deja facute raman in baza, cu istoria lor;
 * un raspuns LibraPay care mai vine pentru ele nu se mai poate verifica (fara cheie) si se spune comerciantului.
 */
export async function deconecteazaLibrapay(businessId: string): Promise<{ success: boolean; error?: string }> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };
  const supabase = await createClient();
  const { error } = await supabase.from("store_settings").update({ librapay_config: null }).eq("business_id", businessId);
  if (error) return { success: false, error: "Eroare la ștergere." };
  revalidatePath("/dashboard/features/librapay");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true };
}

// ─── Pagina comenzii ─────────────────────────────────────────────────────────

/**
 * Platile LibraPay ale unei comenzi, pentru caseta din pagina comenzii. Ce arata fiecare plata se hotaraste in
 * `plataPentruPanou` (`lib/librapay/panou`); aici doar se citesc randurile. Fara `backref` (adresa de intoarcere e a
 * clientului) si fara nimic din configurare.
 */
export async function platileLibrapayAleComenzii(
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataLibrapayPanou[] } | { error: string }> {
  const om = await magazinulOmului(VEDE_COMENZI_DIN_AFARA, businessId);
  if (!om.ok) return { error: om.error };
  const admin = createAdminClient();
  const [{ data, error }, { data: o, error: eO }] = await Promise.all([
    admin.from("librapay_plati")
      .select("id, stare, hotarare, motiv, suma_bani, mediu, ordin, rrn, rc, mesaj, created_at, autorizata_la, formular_la, incasata_la, intors_la, intors_bani, declarata_anulata_la, istoric")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("payment_status, status, librapay_order").eq("id", orderId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (error || eO) return { error: "Nu am putut citi plățile LibraPay." };
  return { plati: (data ?? []).map((p) => plataPentruPanou(p, o ?? null)) };
}

/**
 * ═══ „AM ANULAT PLATA LA LIBRAPAY” ═══
 *
 * Comerciantul declara ca a anulat, in Internet Banking, o plata aprobata care NU a platit comanda (plata in plus,
 * comanda anulata, total schimbat...). Regula si textele stau in `declaraPlataAnulataLibrapay` (`lib/librapay/server`).
 *
 * ⚠⚠ NU MUTA BANI SI NU ATINGE COMANDA. E o declaratie: Edinio tine minte ca banii s-au intors, caseta nu mai cere
 * nimic, iar clientul poate plati din nou comanda. Banii se intorc numai din Internet Banking, la LibraPay.
 *
 * ⚠ Cere `comenzi.anuleaza`, ca o rambursare: e o afirmatie despre banii unei comenzi si ramane scrisa in jurnal.
 */
export async function declaraPlataLibrapayAnulata(
  orderId: string,
  idPlata: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Neautorizat" };

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders").select("id, business_id, order_number").eq("id", String(orderId ?? "")).maybeSingle();
  if (!order) return { success: false, error: "Comanda nu există" };

  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, order.business_id, "comenzi.anuleaza", "id");
  if (!biz) return { success: false, error: "Acces interzis" };

  /* Plata trebuie sa fie a ACESTEI comenzi: id-ul vine din browser. */
  const { data: plata, error: ePlata } = await admin
    .from("librapay_plati").select("id, suma_bani")
    .eq("id", String(idPlata ?? "")).eq("business_id", order.business_id).eq("order_id", order.id).maybeSingle();
  if (ePlata) return { success: false, error: "Plata nu s-a putut citi. Încearcă din nou peste câteva momente." };
  if (!plata) return { success: false, error: "Plata nu a fost găsită la această comandă." };

  const r = await declaraPlataAnulataLibrapay(admin, plata.id, order.business_id);
  if (!r.ok) return { success: false, error: r.mesaj };

  /* Urma se scrie numai cand declaratia chiar a schimbat ceva (o a doua apasare gaseste plata deja trecuta ca anulata). */
  if (r.schimbat) {
    await noteazaFaptaCuDetaliu({
      magazinId: order.business_id, contId: user.id, actiune: "comenzi.plata_declarata_anulata", permisiune: "comenzi.anuleaza",
      tintaTip: "comanda", tintaId: order.id,
      detalii: { ...detaliulPlatiiDeclarateAnulate(order.order_number, Number(plata.suma_bani) / 100, "LibraPay") },
    });
  }

  revalidatePath(`/dashboard/orders/${order.id}`);
  return { success: true, mesaj: r.mesaj };
}
