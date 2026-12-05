"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pastreazaSecretele } from "@/lib/integrari/secrete";
import { logError } from "@/lib/error-logger";
import { formatPrice } from "@/lib/utils/format";
import {
  citesteConfigViva, greseliConfigViva, legaturaVerificataDupaSalvare, sursaPentru, VIVA_TITLU_IMPLICIT,
  type VivaConfig, type VivaConfigInput,
} from "@/lib/viva/config";
import { creeazaSursaViva, verificaDateleDeAccesViva, type CredentialeViva } from "@/lib/viva/client";
import { ETICHETA_STARE_VIVA, esteStareViva } from "@/lib/viva/stari";
import { CAI_INTOARCERE_VIVA, domeniulIntoarcerii, ramburseazaPlataViva, type RandPlata } from "@/lib/viva/server";
import { noteazaFaptaCuDetaliu } from "@/lib/acces/jurnal";
import { detaliulRambursarii } from "@/lib/echipa/detalii-jurnal";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, VEDE_COMENZI_DIN_AFARA, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`). */
const { magazinulMeuSauNimic } = poartaIntegrarii("Viva");

/**
 * Actiunile panoului pentru Viva. Fiecare isi verifica omul: un modul "use server" e un set de capete HTTP publice,
 * deci `businessId` venit din browser nu dovedeste nimic. Fisa: `docs/plati/VIVA.md`.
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
async function configSalvata(businessId: string): Promise<{ ok: true; raw: unknown; cfg: VivaConfig } | { ok: false }> {
  const { data, error } = await createAdminClient()
    .from("store_settings").select("viva_config").eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, raw: data?.viva_config ?? null, cfg: citesteConfigViva(data?.viva_config ?? null) };
}

export type VerificareViva =
  | { fel: "buna" }
  /** Datele nu au forma ceruta (Merchant ID, Client ID, spatii, un camp gol): nici n-am intrebat Viva. */
  | { fel: "forma"; mesaj: string }
  | { fel: "credentiale"; care: "smart_checkout" | "api_key"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string };

export type RezultatSalvareViva =
  | { success: true; avertisment?: string }
  | { success: false; error: string; camp?: keyof VivaConfig };

/** Un cod de sursa de patru cifre (cum le face si contul Viva), ales la intamplare. */
function codSursaNou(): string {
  return String(randomInt(1000, 10_000));
}

/**
 * Creeaza sursa de plata a magazinului in contul Viva: domeniul platformei si caile de intoarcere ale Edinio. Un cod
 * deja folosit in cont (409) se schimba (cel mult cinci incercari).
 */
async function creeazaSursa(cred: CredentialeViva): Promise<
  { fel: "creata"; cod: string; domeniu: string } | { fel: "credentiale" | "domeniu" | "necunoscut"; mesaj: string }
> {
  const { domeniu, securizat } = domeniulIntoarcerii();
  for (let i = 0; i < 5; i++) {
    const cod = codSursaNou();
    const r = await creeazaSursaViva(cred, {
      cod, nume: `Edinio ${cod}`, domeniu, securizat, caleSucces: CAI_INTOARCERE_VIVA.succes, caleEsec: CAI_INTOARCERE_VIVA.esec,
    });
    if (r.fel === "creata") return { fel: "creata", cod, domeniu };
    if (r.fel === "exista") continue;
    if (r.fel === "refuz") {
      return r.motiv === "credentiale" ? { fel: "credentiale", mesaj: "Viva nu recunoaște Merchant ID și API Key pentru mediul ales." }
        : r.motiv === "domeniu" ? { fel: "domeniu", mesaj: `Viva nu acceptă domeniul ${domeniu} pentru întoarcerea clienților (${r.mesaj}).` }
        : { fel: "necunoscut", mesaj: r.mesaj };
    }
    return { fel: "necunoscut", mesaj: r.mesaj };
  }
  return { fel: "necunoscut", mesaj: "Nu am găsit un cod liber pentru sursa de plată în contul Viva." };
}

/**
 * Salveaza configurarea Viva.
 *
 * ⚠ DATELE DE ACCES SE VERIFICA LA SALVARE, la Viva (un token SI cheia notificarilor, adica ambele perechi de chei),
 * nu la primul client. Un refuz dovedit opreste salvarea; o retea cazuta nu: se salveaza si se spune.
 *
 * ⚠ SURSA DE PLATA O CREEAZA EDINIO, in contul comerciantului, cu adresele noastre de intoarcere. Se face din nou cand
 * se schimba contul, mediul ori domeniul platformei (`sursa_pentru`, `domeniu_sursa`). Fara ea, Viva nu e „gata”
 * (`vivaGata`), deci checkoutul nu o arata.
 */
export async function salveazaConfigViva(businessId: string, input: VivaConfigInput): Promise<RezultatSalvareViva> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };

  const admin = createAdminClient();
  const { data: rand, error: eCitire } = await admin
    .from("store_settings").select("viva_config").eq("business_id", businessId).maybeSingle();
  if (eCitire) return { success: false, error: "Nu am putut citi configurarea existentă. Reîncearcă." };
  const vechea = citesteConfigViva(rand?.viva_config ?? null);

  const curat: VivaConfig = {
    enabled: input?.enabled === true,
    sandbox: input?.sandbox !== false,
    /* Taiate: o valoare copiata din contul Viva vine des cu un spatiu sau un rand nou la coada. */
    merchant_id: String(input?.merchant_id ?? "").trim().toLowerCase(),
    api_key: String(input?.api_key ?? "").trim(),
    client_id: String(input?.client_id ?? "").trim(),
    client_secret: String(input?.client_secret ?? "").trim(),
    title: String(input?.title ?? "").trim().slice(0, 40) || VIVA_TITLU_IMPLICIT,
    /* Campurile de mai jos nu vin din formular: le hotaraste serverul. */
    legatura_verificata: false,
    cod_sursa: vechea.cod_sursa,
    domeniu_sursa: vechea.domeniu_sursa,
    sursa_pentru: vechea.sursa_pentru,
    cheie_notificari: vechea.cheie_notificari,
  };
  const gresit = greseliConfigViva(curat);
  if (gresit) {
    const camp: keyof VivaConfig = gresit.startsWith("Merchant") ? "merchant_id" : gresit.startsWith("Client ID") ? "client_id"
      : gresit.startsWith("API") ? "api_key" : "client_secret";
    return { success: false, error: gresit, camp };
  }

  /* Gol = „nu schimba”. Cu ce ramane efectiv se verifica legatura si se decide daca e gata. */
  const efectiva: CredentialeViva = {
    sandbox: curat.sandbox,
    merchant_id: curat.merchant_id,
    client_id: curat.client_id,
    api_key: curat.api_key || vechea.api_key,
    client_secret: curat.client_secret || vechea.client_secret,
  };
  if (curat.enabled && (!efectiva.api_key || !efectiva.client_secret)) {
    const lipsa: string[] = [];
    if (!efectiva.api_key) lipsa.push("API Key");
    if (!efectiva.client_secret) lipsa.push("Client Secret");
    return { success: false, error: `Ca să pornești Viva lipsește: ${lipsa.join(", ")}.` };
  }

  const schimbateLaViva = efectiva.merchant_id !== vechea.merchant_id || efectiva.client_id !== vechea.client_id
    || !!curat.api_key || !!curat.client_secret || efectiva.sandbox !== vechea.sandbox;
  const { domeniu } = domeniulIntoarcerii();
  const sursaVeche = !curat.cod_sursa || curat.sursa_pentru !== sursaPentru(efectiva) || curat.domeniu_sursa !== domeniu;
  if (sursaVeche) {
    curat.cod_sursa = "";
    curat.domeniu_sursa = "";
    curat.sursa_pentru = "";
  }
  if (schimbateLaViva) curat.cheie_notificari = "";

  let avertisment: string | undefined;
  let verificare: "buna" | "necunoscut" | null = null;
  const complete = !!(efectiva.api_key && efectiva.client_secret);
  if (complete && (schimbateLaViva || sursaVeche || !curat.cheie_notificari)) {
    const v = await verificaDateleDeAccesViva(efectiva);
    if (v.fel === "credentiale") {
      return {
        success: false,
        camp: v.care === "smart_checkout" ? "client_secret" : "api_key",
        error: `${v.mesaj} Verifică ${v.care === "smart_checkout" ? "Client ID și Client Secret" : "Merchant ID și API Key"} și mediul ales (demo sau real).`,
      };
    }
    if (v.fel === "necunoscut") {
      verificare = "necunoscut";
      avertisment = `Am salvat, dar nu am putut verifica datele la Viva acum (${v.mesaj}). Apasă „Verifică legătura” și salvează din nou peste câteva minute.`;
    } else {
      verificare = "buna";
      curat.cheie_notificari = v.cheieNotificari;
      if (sursaVeche) {
        const s = await creeazaSursa(efectiva);
        if (s.fel === "creata") {
          curat.cod_sursa = s.cod;
          curat.domeniu_sursa = s.domeniu;
          curat.sursa_pentru = sursaPentru(efectiva);
        } else if (s.fel === "credentiale") {
          return { success: false, camp: "api_key", error: `${s.mesaj} Verifică Merchant ID și API Key.` };
        } else {
          avertisment = `Am salvat, dar nu am putut crea sursa de plată în contul Viva (${s.mesaj}). Până se creează, clienții nu pot plăti prin Viva: salvează din nou peste câteva minute.`;
        }
      }
    }
  }
  curat.legatura_verificata = legaturaVerificataDupaSalvare(vechea.legatura_verificata, schimbateLaViva, verificare);

  const finala = pastreazaSecretele("viva_config", curat, rand?.viva_config);
  const supabase = await createClient();
  const { error } = await supabase
    .from("store_settings")
    .update({ viva_config: finala as never, updated_at: new Date().toISOString() })
    .eq("business_id", businessId);
  if (error) {
    await logError({ action: "salveazaConfigViva", message: error.message, details: { code: error.code }, businessId, userId: om.userId, severity: "error" });
    return { success: false, error: "Configurarea nu s-a putut salva. Reîncearcă." };
  }

  revalidatePath("/dashboard/features/viva");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true, avertisment };
}

/**
 * „Verifica legatura”, din panou: cu valorile din formular, iar unde secretul e gol, cu cel salvat. Nu salveaza nimic
 * si nu atinge nimic la Viva (cere un token si cheia notificarilor).
 */
export async function verificaLegaturaViva(
  businessId: string,
  input: Pick<VivaConfig, "sandbox" | "merchant_id" | "api_key" | "client_id" | "client_secret">,
): Promise<VerificareViva> {
  const om = await magazinulOmului(citire("integrari.administreaza"), businessId);
  if (!om.ok) return { fel: "necunoscut", mesaj: om.error };
  const salvata = await configSalvata(businessId);
  if (!salvata.ok) return { fel: "necunoscut", mesaj: "Nu am putut citi configurarea salvată. Reîncearcă." };
  const cfg: CredentialeViva = {
    sandbox: input?.sandbox !== false,
    merchant_id: String(input?.merchant_id ?? "").trim().toLowerCase(),
    client_id: String(input?.client_id ?? "").trim(),
    api_key: String(input?.api_key ?? "").trim() || salvata.cfg.api_key,
    client_secret: String(input?.client_secret ?? "").trim() || salvata.cfg.client_secret,
  };
  const gresit = greseliConfigViva(cfg);
  if (gresit) return { fel: "forma", mesaj: gresit };
  if (!cfg.api_key || !cfg.client_secret) return { fel: "forma", mesaj: "Completează API Key și Client Secret." };
  const v = await verificaDateleDeAccesViva(cfg);
  return v.fel === "buna" ? { fel: "buna" } : v;
}

/**
 * Deconectarea: configurarea se sterge cu totul (inclusiv cheile). Platile deja facute raman in baza, cu istoria lor.
 * Sursa de plata ramane in contul Viva (nu strica nimic; comerciantul o poate sterge de acolo).
 */
export async function deconecteazaViva(businessId: string): Promise<{ success: boolean; error?: string }> {
  const om = await magazinulOmului("integrari.administreaza", businessId);
  if (!om.ok) return { success: false, error: om.error };
  const supabase = await createClient();
  const { error } = await supabase.from("store_settings").update({ viva_config: null }).eq("business_id", businessId);
  if (error) return { success: false, error: "Eroare la ștergere." };
  revalidatePath("/dashboard/features/viva");
  revalidatePath("/dashboard/features");
  revalidatePath("/dashboard/settings");
  if (om.slug) revalidatePath(`/${om.slug}`);
  return { success: true };
}

// ─── Pagina comenzii ─────────────────────────────────────────────────────────

export type PlataVivaPanou = {
  id: string;
  stare: string;
  eticheta: string;
  sumaBani: number;
  mediu: "test" | "live";
  orderCode: string | null;
  creata: string;
  /** Plata care a incasat comanda (`orders.viva_order_code`). */
  aComenzii: boolean;
  /** Platita, nu e plata comenzii, iar comanda E deja platita (prin alta plata): plata in plus, de rambursat. */
  inPlus: boolean;
  /** Platita, dar comanda NU e platita: Edinio n-a legat-o (total schimbat, comanda anulata ori alta metoda). */
  neatribuita: boolean;
  /** Platita si intoarsa toata clientului: nu mai cere nicio actiune. */
  intoarsaIntegral: boolean;
  rambursatBani: number;
  poateRambursa: boolean;
  motiv: string | null;
  istoric: { la: string; text: string }[];
};

function textIntrare(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  const stare = esteStareViva(i.stare) ? ETICHETA_STARE_VIVA[i.stare] : null;
  const s = Number(i.suma_bani);
  const suma = Number.isFinite(s) ? `: ${formatPrice(s / 100)}` : "";
  if (fel === "creata") return "Plata a pornit; clientul a primit pagina Viva";
  if (fel === "refuz" || fel === "necunoscut") return "Plata nu a putut fi pornită la Viva";
  if (fel === "notificare") return `Viva a anunțat (verificat în contul Viva): ${stare ?? ""}`;
  if (fel === "intoarcere") return `Clientul s-a întors de la Viva: ${stare ?? ""}${i.refuz ? ` (refuz ${String(i.refuz)})` : ""}`;
  if (fel === "cron") return `Aflat întrebând Viva: ${stare ?? ""}`;
  if (fel === "pornire") return `Verificată la o nouă încercare de plată: ${stare ?? ""}`;
  if (fel === "rambursare") return `Bani întorși prin Viva${suma}`;
  if (fel === "rambursare_ceruta") return `Rambursare cerută la Viva${suma}`;
  if (fel === "rambursare_refuzata") return `Viva a refuzat rambursarea${i.cod ? ` (cod ${String(i.cod)})` : ""}`;
  if (fel === "rambursare_nesigura") return "Viva n-a răspuns la rambursare; se verifică singur";
  if (fel === "anulare" && i.motiv === "inlocuita") return "Pagina de plată a fost închisă la Viva de Edinio (s-a pornit o plată nouă)";
  if (fel === "anulare") return "Plata deschisă a fost anulată la Viva de Edinio (comanda e anulată)";
  return fel || "Eveniment";
}

/** Platile Viva ale unei comenzi, pentru caseta din pagina comenzii. Fara pagina de plata (e doar a clientului). */
export async function platileVivaAleComenzii(
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataVivaPanou[] } | { error: string }> {
  const om = await magazinulOmului(VEDE_COMENZI_DIN_AFARA, businessId);
  if (!om.ok) return { error: om.error };
  const admin = createAdminClient();
  const [{ data, error }, { data: o, error: eO }] = await Promise.all([
    admin.from("viva_plati")
      .select("id, stare, suma_bani, mediu, order_code, created_at, rambursat_bani, motiv, istoric, anulare_ceruta_la")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("viva_order_code, payment_status").eq("id", orderId).eq("business_id", businessId).maybeSingle(),
  ]);
  if (error || eO) return { error: "Nu am putut citi plățile Viva." };
  return {
    plati: (data ?? []).map((p) => {
      const aComenzii = !!p.order_code && p.order_code === o?.viva_order_code;
      /* „In plus” NUMAI cand comanda e deja platita (lectia PayU): altfel e singura plata, nelegata. */
      const comandaPlatita = o?.payment_status === "paid" || o?.payment_status === "refunded";
      const nelegata = p.stare === "platita" && !aComenzii;
      const inPlus = nelegata && comandaPlatita;
      /*
       * ⚠ INCHIDEREA CERUTA NU E INCA O STARE CITITA DE LA VIVA (05.12.2026, masurat pe #1373).
       *
       * Edinio inchide pagina (`DELETE /api/orders/{cod}`), dar starea randului se scrie numai din ce citeste de la
       * Viva, la rularea urmatoare a cronului (peste ~10 minute). Pana atunci caseta scria „Clientul are pagina de
       * plata” chiar deasupra randului de istoric „Plata deschisa a fost anulata la Viva de Edinio”. Eticheta spune
       * acum doar ce stim sigur: am cerut inchiderea. Daca Viva a refuzat-o, comerciantul a primit deja alarma, iar
       * pagina expira oricum in 30 de minute de la pornire.
       */
      const inchidereCeruta = !!p.anulare_ceruta_la && (p.stare === "trimisa" || p.stare === "in_curs");
      /*
       * ⚠ O PLATA INTOARSA INTEGRAL NU MAI CERE NIMIC (05.12.2026, masurat pe #1374). Starea ramane „platita” (asa o
       * da Viva: rambursarea e o tranzactie noua, negativa), deci dupa „Rambursează plata” caseta tinea mai departe
       * „Viva a încasat o plată nelegată... rambursează plata”, iar comerciantul putea crede ca banii n-au plecat.
       */
      const rambursatBani = Number(p.rambursat_bani) || 0;
      const intoarsaIntegral = p.stare === "platita" && Number(p.suma_bani) > 0 && rambursatBani >= Number(p.suma_bani);
      return {
        id: p.id,
        stare: p.stare,
        eticheta: inchidereCeruta ? "Închidere cerută la Viva"
          : intoarsaIntegral ? "Rambursată integral"
          : esteStareViva(p.stare) ? ETICHETA_STARE_VIVA[p.stare] : p.stare,
        sumaBani: Number(p.suma_bani),
        mediu: p.mediu === "test" ? "test" : "live",
        orderCode: p.order_code,
        creata: p.created_at,
        aComenzii,
        inPlus: inPlus && !intoarsaIntegral,
        neatribuita: nelegata && !comandaPlatita && !intoarsaIntegral,
        intoarsaIntegral,
        rambursatBani,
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
 * ═══ RAMBURSAREA BANILOR PRIN VIVA ═══
 *
 * ⚠⚠ ACTIUNE SEPARATA, nu legata de selectorul de status: acolo „rambursat” e o eticheta pusa dupa o rambursare facuta
 * de mana in contul Viva. Legata, apasarea obisnuita ar trimite banii a doua oara.
 *
 * Fara `idPlata`: plata care a incasat comanda (`orders.viva_order_code`). Cu `idPlata`: o plata IN PLUS a aceleiasi
 * comenzi (clientul a platit de doua ori), care se rambureaza fara sa atinga starea comenzii.
 */
export async function rambourseazaPrinViva(
  orderId: string,
  idPlata?: string,
): Promise<{ success: boolean; error?: string; mesaj?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Neautorizat" };

  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, business_id, order_number, payment_status, payment_method, total, viva_order_code")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return { success: false, error: "Comanda nu există" };

  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, order.business_id, "comenzi.anuleaza", "id");
  if (!biz) return { success: false, error: "Acces interzis" };

  let plata: RandPlata | null = null;
  let aComenzii = true;
  if (!idPlata) {
    if (order.payment_method !== "viva") return { success: false, error: "Comanda nu a fost plătită prin Viva." };
    if (order.payment_status === "refunded") return { success: false, error: "Comanda e deja marcată rambursată." };
    if (order.payment_status !== "paid") return { success: false, error: "Nu se poate rambursa o comandă care nu e plătită." };
    const cod = (order.viva_order_code as string | null)?.trim();
    if (!cod) return { success: false, error: "Comanda nu are codul plății Viva, deci rambursarea trebuie făcută din contul Viva." };
    const { data: p, error } = await admin.from("viva_plati").select("*")
      .eq("business_id", order.business_id).eq("order_code", cod).maybeSingle();
    if (error) return { success: false, error: "Nu am putut citi plata Viva. Reîncearcă." };
    plata = (p as RandPlata | null) ?? null;
  } else {
    const { data: p, error } = await admin.from("viva_plati").select("*")
      .eq("id", idPlata).eq("business_id", order.business_id).eq("order_id", order.id).maybeSingle();
    if (error) return { success: false, error: "Nu am putut citi plata Viva. Reîncearcă." };
    plata = (p as RandPlata | null) ?? null;
    if (plata && plata.order_code && plata.order_code === order.viva_order_code) {
      return { success: false, error: "Aceasta e plata comenzii: rambursarea ei se face din caseta „Plată”." };
    }
    aComenzii = false;
  }
  if (!plata) return { success: false, error: "Plata Viva nu a fost găsită în Edinio; rambursarea se face din contul Viva." };
  if (plata.stare !== "platita") return { success: false, error: "Plata nu e încasată la Viva, deci nu are ce rambursa." };

  const salvata = await configSalvata(order.business_id);
  if (!salvata.ok) return { success: false, error: "Nu am putut citi configurarea Viva. Reîncearcă." };

  const r = await ramburseazaPlataViva(admin, salvata.cfg, plata, aComenzii);
  if (!r.ok) return { success: false, error: r.mesaj };

  if (!r.deja) {
    await noteazaFaptaCuDetaliu({
      magazinId: order.business_id, contId: user.id, actiune: "comenzi.plata_rambursata", permisiune: "comenzi.anuleaza",
      tintaTip: "comanda", tintaId: orderId, detalii: { ...detaliulRambursarii(order.order_number, r.sumaBani / 100, "Viva") },
    });
  }

  revalidatePath(`/dashboard/orders/${orderId}`);
  return { success: true, mesaj: r.mesaj };
}
