"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { logError } from "@/lib/error-logger";
import { formatPrice } from "@/lib/utils/format";
import {
  citesteConfigPayu, greseliConfigPayu, legaturaVerificataDupaSalvare, PAYU_TITLU_IMPLICIT, type PayuConfig, type PayuConfigInput,
} from "@/lib/payu/config";
import { verificaDateleDeAccesPayu } from "@/lib/payu/client";
import { ETICHETA_STARE_PAYU, esteStarePayu } from "@/lib/payu/stari";
import { ramburseazaPlataPayu, type RandPlata } from "@/lib/payu/server";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulRambursarii } from "@/lib/echipa/detalii-jurnal";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, VEDE_COMENZI_DIN_AFARA, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeuSauNimic } = poartaIntegrarii("PayU");

/**
 * Actiunile panoului pentru PayU. Fiecare isi verifica omul: un modul "use server" e un set de capete HTTP
 * publice, deci `businessId` venit din browser nu dovedeste nimic. Fisa: `docs/plati/PAYU.md`.
 */

async function magazinulOmului(cerinta: Cerinta, businessId: string): Promise<{ ok: true; slug: string | null; userId: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Neautorizat" };
  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta, "id, slug");
  if (!biz) return { ok: false, error: "Acces interzis" };
  return { ok: true, slug: biz.slug ?? null, userId: user.id };
}

/** Configurarea salvata, cu secretele DECRIPTATE (service role), dupa garda de proprietate. */
async function configSalvata(businessId: string): Promise<{ ok: true; raw: unknown; cfg: PayuConfig } | { ok: false }> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("payu_config").eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, raw: data?.payu_config ?? null, cfg: citesteConfigPayu(data?.payu_config ?? null) };
}

export type VerificarePayu = { fel: "buna" } | { fel: "credentiale" | "necunoscut"; mesaj: string };

async function verificaLaPayu(cfg: Pick<PayuConfig, "sandbox" | "pos_id" | "client_id" | "client_secret">): Promise<VerificarePayu> {
  const r = await verificaDateleDeAccesPayu(cfg);
  if (r.ok) return { fel: "buna" };
  return { fel: r.fel === "refuz" ? "credentiale" : "necunoscut", mesaj: r.mesaj };
}

export type RezultatSalvarePayu =
  | { success: true; avertisment?: string }
  | { success: false; error: string; camp?: keyof PayuConfig };

/**
 * Salveaza configurarea PayU.
 *
 * ⚠ DATELE DE ACCES SE VERIFICA LA SALVARE, la PayU (un token cerut chiar atunci), nu la primul client. Un
 * refuz dovedit opreste salvarea; o retea cazuta nu: se salveaza si se spune. „Second key” nu se poate
 * verifica asa (semneaza doar notificarile): o cheie gresita se vede la prima notificare, si se spune atunci.
 */
export async function salveazaConfigPayu(businessId: string, input: PayuConfigInput): Promise<RezultatSalvarePayu> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };

  /* Secretele vechi se citesc DECRIPTATE (service role), dupa garda de proprietate de mai sus. */
  const admin = createAdminClient();
  const { data: rand, error: eCitire } = await admin
    .from("store_settings").select("payu_config").eq("business_id", businessId).maybeSingle();
  if (eCitire) return { success: false, error: "Nu am putut citi configurarea existentă. Reîncearcă." };
  const vechea = citesteConfigPayu(rand?.payu_config ?? null);

  const curat: PayuConfig = {
    enabled: input?.enabled === true,
    sandbox: input?.sandbox !== false,
    /* Taiate: o valoare copiata din panoul PayU vine des cu un spatiu sau un rand nou la coada. */
    pos_id: String(input?.pos_id ?? "").trim(),
    client_id: String(input?.client_id ?? "").trim(),
    client_secret: String(input?.client_secret ?? "").trim(),
    second_key: String(input?.second_key ?? "").trim(),
    title: String(input?.title ?? "").trim().slice(0, 40) || PAYU_TITLU_IMPLICIT,
    /* Nu se ia din formular: se hotaraste mai jos, dupa verificarea la PayU. */
    legatura_verificata: false,
  };
  const gresit = greseliConfigPayu(curat);
  if (gresit) {
    const camp: keyof PayuConfig = gresit.startsWith("POS") ? "pos_id" : gresit.startsWith("client_id") ? "client_id"
      : gresit.startsWith("client_secret") ? "client_secret" : "second_key";
    return { success: false, error: gresit, camp };
  }
  /* client_id identic cu POS ID-ul nu se pastreaza separat: gol inseamna „acelasi”. */
  if (curat.client_id === curat.pos_id) curat.client_id = "";

  /* Gol = „nu schimba”. Cu ce ramane efectiv se verifica legatura si se decide daca e gata. */
  const efectiva = {
    sandbox: curat.sandbox,
    pos_id: curat.pos_id,
    client_id: curat.client_id,
    client_secret: curat.client_secret || vechea.client_secret,
    second_key: curat.second_key || vechea.second_key,
  };
  if (curat.enabled && (!efectiva.client_secret || !efectiva.second_key)) {
    const lipsa: string[] = [];
    if (!efectiva.client_secret) lipsa.push("client_secret");
    if (!efectiva.second_key) lipsa.push("Second key");
    return { success: false, error: `Ca să pornești PayU lipsește: ${lipsa.join(", ")}.` };
  }

  /* Se verifica numai cand s-a schimbat ceva din ce ajunge la PayU: un comutator sau titlul nu asteapta PayU. */
  const schimbateLaPayu = efectiva.pos_id !== vechea.pos_id || efectiva.client_id !== vechea.client_id
    || !!curat.client_secret || efectiva.sandbox !== vechea.sandbox;
  let avertisment: string | undefined;
  let verificare: "buna" | "necunoscut" | null = null;
  if (efectiva.client_secret && schimbateLaPayu) {
    const v = await verificaLaPayu(efectiva);
    if (v.fel === "credentiale") {
      return { success: false, camp: "client_secret", error: `${v.mesaj} Verifică POS ID-ul, client_secret și mediul ales (test sau real).` };
    }
    if (v.fel === "necunoscut") {
      avertisment = `Am salvat, dar nu am putut verifica datele la PayU acum (${v.mesaj}). Apasă „Verifică legătura” peste câteva minute.`;
    }
    verificare = v.fel === "buna" ? "buna" : "necunoscut";
  }
  curat.legatura_verificata = legaturaVerificataDupaSalvare(vechea.legatura_verificata, schimbateLaPayu, verificare);

  const finala = pastreazaSecretele("payu_config", curat, rand?.payu_config);
  const supabase = await createClient();
  const { error } = await supabase
    .from("store_settings")
    .update({ payu_config: finala as never, updated_at: new Date().toISOString() })
    .eq("business_id", businessId);
  if (error) {
    await logError({ action: "salveazaConfigPayu", message: error.message, details: { code: error.code }, businessId, userId: om.userId, severity: "error" });
    return { success: false, error: "Configurarea nu s-a putut salva. Reîncearcă." };
  }

  revalidatePath("/dashboard/features/payu");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true, avertisment };
}

/**
 * „Verifica legatura”, din panou: cu valorile din formular, iar unde secretul e gol, cu cel salvat. Nu salveaza
 * nimic si nu atinge nimic la PayU (cere doar un token).
 */
export async function verificaLegaturaPayu(
  businessId: string,
  input: Pick<PayuConfig, "sandbox" | "pos_id" | "client_id" | "client_secret">,
): Promise<VerificarePayu> {
  const om = await magazinulOmului(citire("integrari.administreaza"), businessId);
  if (!om.ok) return { fel: "necunoscut", mesaj: om.error };
  const salvata = await configSalvata(businessId);
  if (!salvata.ok) return { fel: "necunoscut", mesaj: "Nu am putut citi configurarea salvată. Reîncearcă." };
  const cfg = {
    sandbox: input?.sandbox !== false,
    pos_id: String(input?.pos_id ?? "").trim(),
    client_id: String(input?.client_id ?? "").trim(),
    client_secret: String(input?.client_secret ?? "").trim() || salvata.cfg.client_secret,
  };
  if (!cfg.pos_id || !cfg.client_secret) return { fel: "necunoscut", mesaj: "Completează POS ID și client_secret." };
  const gresit = greseliConfigPayu({ ...salvata.cfg, ...cfg, second_key: "" });
  if (gresit) return { fel: "credentiale", mesaj: gresit };
  return verificaLaPayu(cfg);
}

/**
 * Deconectarea: configurarea se sterge cu totul (inclusiv cheile). Platile deja facute raman in baza, cu
 * istoria lor; o notificare care mai vine pentru ele nu se mai poate verifica (fara „second key”) si se spune.
 */
export async function deconecteazaPayu(businessId: string): Promise<{ success: boolean; error?: string }> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };
  const supabase = await createClient();
  const { error } = await supabase.from("store_settings").update({ payu_config: null }).eq("business_id", businessId);
  if (error) return { success: false, error: "Eroare la ștergere." };
  revalidatePath("/dashboard/features/payu");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true };
}

// ─── Pagina comenzii ─────────────────────────────────────────────────────────

export type PlataPayuPanou = {
  id: string;
  stare: string;
  eticheta: string;
  sumaBani: number;
  mediu: "test" | "live";
  payuOrderId: string | null;
  creata: string;
  /** Plata care a incasat comanda (`orders.payu_order_id`). */
  aComenzii: boolean;
  /** Platita, nu e plata comenzii, iar comanda E deja platita (prin alta plata): plata in plus (dubla), de rambursat. */
  inPlus: boolean;
  /**
   * Platita, dar comanda NU e platita: Edinio n-a legat-o de comanda (totalul s-a schimbat dupa pornirea platii,
   * comanda e anulata ori are alta metoda). Nu e „in plus”: e singura plata, iar comerciantul hotaraste.
   */
  neatribuita: boolean;
  /** Platita si intoarsa toata clientului: nu mai cere nicio actiune. */
  intoarsaIntegral: boolean;
  rambursatBani: number;
  poateRambursa: boolean;
  /** De ce n-a pornit plata (raspunsul PayU, ori al nostru), pentru comerciant. Doar la `eroare`. */
  motiv: string | null;
  istoric: { la: string; text: string }[];
};

function textIntrare(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  const stare = esteStarePayu(i.stare) ? ETICHETA_STARE_PAYU[i.stare] : null;
  if (fel === "creata") return "Plata a pornit; clientul a primit pagina PayU";
  if (fel === "fara_pagina") return "PayU a creat plata, dar nu a trimis pagina de plată";
  if (fel === "refuz" || fel === "necunoscut") return "Plata nu a putut fi pornită la PayU";
  if (fel === "notificare") return `PayU a anunțat: ${stare ?? String(i.status ?? "")}`;
  if (fel === "intoarcere") return `Clientul s-a întors de la PayU: ${stare ?? String(i.status ?? "")}`;
  if (fel === "cron") return `Aflat întrebând PayU: ${stare ?? String(i.status ?? "")}`;
  if (fel === "pornire") return `Verificată la o nouă încercare de plată: ${stare ?? String(i.status ?? "")}`;
  if (fel === "captura") return "Plata autorizată a fost confirmată (capturată) automat";
  if (fel === "anulare") return "Plata a fost anulată la PayU de Edinio";
  if (fel === "rambursare") {
    const s = Number(i.suma_bani);
    return `Rambursare trimisă la PayU${Number.isFinite(s) ? `: ${formatPrice(s / 100)}` : ""}`;
  }
  if (fel === "rambursare_anulata") return "PayU a anulat o rambursare (banii nu s-au întors)";
  return fel || "Eveniment";
}

/** Platile PayU ale unei comenzi, pentru caseta din pagina comenzii. Fara pagina de plata (e doar a clientului). */
export async function platilePayuAleComenzii(
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataPayuPanou[] } | { error: string }> {
  const om = await magazinulOmului(VEDE_COMENZI_DIN_AFARA, businessId);
  if (!om.ok) return { error: om.error };
  const admin = createAdminClient();
  const [{ data, error }, { data: o, error: eO }] = await Promise.all([
    admin.from("payu_plati")
      .select("id, stare, suma_bani, mediu, payu_order_id, created_at, rambursat_bani, motiv, istoric")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("payu_order_id, payment_status").eq("id", orderId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (error || eO) return { error: "Nu am putut citi plățile PayU." };
  return {
    plati: (data ?? []).map((p) => {
      const aComenzii = !!p.payu_order_id && p.payu_order_id === o?.payu_order_id;
      /*
       * ⚠ „IN PLUS” NUMAI CAND COMANDA E DEJA PLATITA (prins la proba cu punctul de test, 05.12). Pana atunci orice
       * plata incasata care nu era a comenzii se numea „in plus”, si pe o comanda editata dupa pornirea platii
       * (singura plata, alta suma) caseta scria „clientul a platit de mai multe ori”: comerciantul putea rambursa
       * singura plata crezand ca e dubla.
       */
      const comandaPlatita = o?.payment_status === "paid" || o?.payment_status === "refunded";
      const nelegata = p.stare === "platita" && !aComenzii;
      const inPlus = nelegata && comandaPlatita;
      /*
       * ⚠ O PLATA INTOARSA INTEGRAL NU MAI CERE NIMIC (05.12.2026, prins la proba Viva pe #1374, aceeasi regula aici).
       * Starea ramane „platita”, iar rambursarea se tine in `rambursat_bani`: fara garda, caseta cerea mai departe
       * „rambursează plata” dupa ce banii plecasera, iar comerciantul putea crede ca n-au plecat.
       */
      const rambursatBani = Number(p.rambursat_bani) || 0;
      const intoarsaIntegral = p.stare === "platita" && Number(p.suma_bani) > 0 && rambursatBani >= Number(p.suma_bani);
      return {
        id: p.id,
        stare: p.stare,
        eticheta: intoarsaIntegral ? "Rambursată integral" : esteStarePayu(p.stare) ? ETICHETA_STARE_PAYU[p.stare] : p.stare,
        sumaBani: Number(p.suma_bani),
        mediu: p.mediu === "test" ? "test" : "live",
        payuOrderId: p.payu_order_id,
        creata: p.created_at,
        aComenzii,
        inPlus: inPlus && !intoarsaIntegral,
        neatribuita: nelegata && !comandaPlatita && !intoarsaIntegral,
        intoarsaIntegral,
        rambursatBani,
        /* Plata comenzii se rambureaza din caseta „Plată”; aici platile in plus si cele nelegate de comanda. */
        poateRambursa: nelegata && rambursatBani < Number(p.suma_bani),
        motiv: p.stare === "eroare" && typeof p.motiv === "string" && p.motiv.trim() ? p.motiv.trim().slice(0, 300) : null,
        istoric: (Array.isArray(p.istoric) ? (p.istoric as Record<string, unknown>[]) : [])
          .filter((i) => i && typeof i === "object" && typeof i.la === "string")
          .map((i) => ({ la: String(i.la), text: textIntrare(i) }))
          .reverse()
          .slice(0, 12),
      };
    }),
  };
}

/**
 * ═══ RAMBURSAREA BANILOR PRIN PAYU ═══
 *
 * ⚠⚠ ACTIUNE SEPARATA, nu legata de selectorul de status: acolo „rambursat” e o eticheta pusa dupa o
 * rambursare facuta de mana in panoul lor. Legata, apasarea obisnuita ar trimite banii a doua oara.
 *
 * ⚠ SI STATUSUL NU SE SCRIE DE AICI: adevarul despre bani il da PayU (rambursarea FINALIZATA), prin notificare
 * sau prin cron, pe ACEEASI regula ca o rambursare facuta in panoul lor. Un singur drum catre „rambursat”.
 *
 * Fara `idPlata`: plata care a incasat comanda (`orders.payu_order_id`). Cu `idPlata`: o plata IN PLUS a
 * aceleiasi comenzi (clientul a platit de doua ori), care se rambureaza fara sa atinga starea comenzii.
 */
export async function rambourseazaPrinPayu(
  orderId: string,
  idPlata?: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Neautorizat" };

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, business_id, order_number, payment_status, payment_method, total, payu_order_id")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return { success: false, error: "Comanda nu există" };

  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, order.business_id, "comenzi.anuleaza", "id");
  if (!biz) return { success: false, error: "Acces interzis" };

  let plata: RandPlata | null = null;
  let aComenzii = true;
  if (!idPlata) {
    if (order.payment_method !== "payu") {
      return { success: false, error: "Comanda nu a fost plătită prin PayU." };
    }
    if (order.payment_status === "refunded") {
      return { success: false, error: "Comanda e deja marcată rambursată." };
    }
    if (order.payment_status !== "paid") {
      return { success: false, error: "Nu se poate rambursa o comandă care nu e plătită." };
    }
    const payuOrderId = (order.payu_order_id as string | null)?.trim();
    if (!payuOrderId) {
      return { success: false, error: "Comanda nu are identificatorul plății PayU, deci rambursarea trebuie făcută din panoul PayU." };
    }
    const { data: p, error } = await admin.from("payu_plati").select("*")
      .eq("business_id", order.business_id).eq("payu_order_id", payuOrderId).maybeSingle();
    if (error) return { success: false, error: "Nu am putut citi plata PayU. Reîncearcă." };
    plata = (p as RandPlata | null) ?? null;
  } else {
    const { data: p, error } = await admin.from("payu_plati").select("*")
      .eq("id", idPlata).eq("business_id", order.business_id).eq("order_id", order.id).maybeSingle();
    if (error) return { success: false, error: "Nu am putut citi plata PayU. Reîncearcă." };
    plata = (p as RandPlata | null) ?? null;
    if (plata && plata.payu_order_id === order.payu_order_id) {
      return { success: false, error: "Aceasta e plata comenzii: rambursarea ei se face din caseta „Plată”." };
    }
    aComenzii = false;
  }
  if (!plata) return { success: false, error: "Plata PayU nu a fost găsită în Edinio; rambursarea se face din panoul PayU." };
  if (plata.stare !== "platita") return { success: false, error: "Plata nu e încasată la PayU, deci nu are ce rambursa." };

  const salvata = await configSalvata(order.business_id);
  if (!salvata.ok) return { success: false, error: "Nu am putut citi configurarea PayU. Reîncearcă." };

  const r = await ramburseazaPlataPayu(admin, salvata.cfg, plata, aComenzii);
  if (!r.ok) return { success: false, error: r.mesaj };

  if (!r.deja) {
    /* Banii au plecat inapoi: in jurnalul magazinului ramane cine, pentru ce comanda si cat (PLAN.md 5.7). */
    await noteazaFaptaCuDetaliu({
      magazinId: order.business_id, contId: user.id, actiune: "comenzi.plata_rambursata", permisiune: "comenzi.anuleaza",
      tintaTip: "comanda", tintaId: orderId, detalii: { ...detaliulRambursarii(order.order_number, r.sumaBani / 100, "PayU") },
    });
  }

  revalidatePath(`/dashboard/orders/${orderId}`);
  return { success: true, mesaj: r.mesaj };
}
