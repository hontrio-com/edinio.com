import { NextRequest, NextResponse, after } from "next/server";
import { revalidatePath } from "next/cache";
import { stripe } from "@/lib/stripe";
import { createClient as createAdminClient, type SupabaseClient } from "@supabase/supabase-js";
import { emiteFacturaPlatforma, type ClientFactura } from "@/lib/billing/factura-platforma";
import { areCuiDeFacturare, clientFacturaDinMetadata, sursaFirmeiFacturii } from "@/lib/billing/firma-abonament";
import type { Database } from "@/types/database.types";
import type Stripe from "stripe";
import { logError } from "@/lib/error-logger";
import { puneLaCoada } from "@/lib/edinio-marketing/server/coada-conversii";
import { destinatiiActive } from "@/lib/edinio-marketing/server/destinatii-active";
import { validVid } from "@/lib/edinio-marketing/consimtamant/stare";
import { monedaDeIncredere } from "@/lib/edinio-marketing/moneda-incasata";
import { magazinulContului } from "@/lib/acces/magazin-curent";
import { clientulMaiTineAlteRanduri, contulClientuluiStripe } from "@/lib/abonament/client-stripe";
import { notificarileMagazinului } from "@/lib/notificari/ale-magazinului";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import type { MagazinInEmail } from "@/lib/email";
import {
  laAbonamentAnulat, laAbonamentNou, laFacturaPlatita, laPlataEsuata, omulEvenimentului, type AbonamentStripeVazut,
} from "@/lib/abonament/evenimente-stripe";
import { indiciiDinMetadate, seAnuleazaLaSchimbare } from "@/lib/abonament/eveniment";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): factura fiscala in after(); taiata la mijloc, nu se mai emite. */
export const maxDuration = 300;

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Data urmatoarei plati in functie de interval: anual = +1 an, altfel +1 luna.
// Pentru abonamentele existente (fara `interval` in metadata) ramane +1 luna.
function computeExpiry(interval?: string | null): Date {
  const d = new Date();
  if (interval === "annual") d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  return d;
}

// Sfarsitul REAL al perioadei facturate (unix sec) din liniile facturii, ca sa
// setam plan_expires_at exact cat a platit clientul la Stripe — nu aproximam cu
// now+interval (care ar drifta la reincercari intarziate). Fallback pe computeExpiry.
function invoicePeriodEnd(invoice: Stripe.Invoice): number | null {
  const lines = invoice.lines?.data ?? [];
  let maxEnd = 0;
  for (const line of lines) {
    const end = (line as { period?: { end?: number } }).period?.end;
    if (typeof end === "number" && end > maxEnd) maxEnd = end;
  }
  return maxEnd > 0 ? maxEnd : null;
}

function intervalLabel(interval?: string | null): string {
  return interval === "annual" ? "anual" : "lunar";
}

// Normalizeaza intervalul pentru stocare in DB. Abonamentele legacy (fara
// `interval` in metadata) sunt lunare.
function normalizeInterval(interval?: string | null): "monthly" | "annual" {
  return interval === "annual" ? "annual" : "monthly";
}

// Metadata-ul abonamentului (`user_id`, `plan`, `interval`) atasat unei facturi.
// CRITIC: structura difera intre moduri de facturare / versiuni API Stripe:
//   - „flexible" / API noi:  invoice.parent.subscription_details.metadata
//   - „classic" / API vechi: invoice.subscription_details.metadata (top-level)
// Contul Edinio e pe billing „flexible", deci citirea doar din top-level lasa
// metadata gol → reinnoirile nu se proceseaza. Citim din AMBELE cai; daca tot
// lipseste, cadem pe metadata-ul abonamentului (fetch dupa ID). Asa handler-ele
// invoice.payment_succeeded / _failed functioneaza indiferent de versiune.
type InvoiceCompat = Stripe.Invoice & {
  subscription_details?: { metadata?: Record<string, string> | null } | null;
  subscription?: string | { id: string } | null;
  parent?: {
    subscription_details?: {
      metadata?: Record<string, string> | null;
      subscription?: string | { id: string } | null;
    } | null;
  } | null;
};

// Emite factura fiscala Smartbill + salveaza inregistrarea, pentru o plata de
// abonament reusita. Rulata DEFERAT (dupa raspunsul catre Stripe) prin `after()`
// ca sa nu blocheze webhook-ul cu apelul lent Smartbill. Idempotenta: sare daca
// factura e deja emisa, iar unique(stripe_invoice_id) previne duplicate.
async function emitSubscriptionInvoice(
  admin: SupabaseClient,
  invoice: Stripe.Invoice,
  meta: {
    userId: string; plan: string; interval?: string; stripeInvoiceId: string; metaAbonament?: Record<string, string>;
    /** Magazinul platit. Factura iese pe FIRMA LUI: un om cu doua magazine poate avea doua firme. */
    magazinId?: string | null;
  },
): Promise<void> {
  const { userId, plan, interval, stripeInvoiceId, metaAbonament, magazinId } = meta;

  const { data: existingInvoice } = await admin
    .from("invoices")
    .select("id, smartbill_series")
    .eq("stripe_invoice_id", stripeInvoiceId)
    .maybeSingle();

  if (existingInvoice?.smartbill_series) {
    console.log("[webhook] Invoice already fully processed, skipping:", stripeInvoiceId);
    return;
  }

  /*
   * Firma de pe factura: a magazinului platit; la o plata facuta pentru un magazin care inca nu exista, cea data la
   * plata (NU a altui magazin al contului: al doilea magazin poate fi al altei firme); altfel, a contului. Regula si
   * povestea ei: `sursaFirmeiFacturii`.
   */
  const sursaFirmei = sursaFirmeiFacturii(magazinId, metaAbonament);
  const [{ data: authUserData }, { data: bizData }, { data: profileData }] = await Promise.all([
    admin.auth.admin.getUserById(userId),
    sursaFirmei === "magazin"
      ? admin.from("businesses").select("business_name, address, city, county, cui").eq("id", magazinId as string).maybeSingle()
      : sursaFirmei === "plata"
        ? Promise.resolve({ data: null })
        : magazinulContului(admin, userId, "business_name, address, city, county, cui"),
    admin.from("users_profile").select("full_name").eq("id", userId).maybeSingle(),
  ]);

  const userEmail = authUserData?.user?.email ?? "";
  const clientName = bizData?.business_name || profileData?.full_name || userEmail || "Client";
  /*
    Firma de pe magazin are intaietate. Cand magazinul n-are CUI, cel mai des la
    prima plata din onboarding (magazinul se creeaza abia DUPA plata, deci la ora
    asta poate lipsi de tot), se foloseste firma verificata in ANAF la plata si
    purtata in metadata abonamentului (vezi `lib/billing/firma-abonament.ts`).
  */
  const dinPlata = areCuiDeFacturare(bizData?.cui) ? null : clientFacturaDinMetadata(metaAbonament, userEmail);
  const clientFactura: ClientFactura = dinPlata ?? {
    name: clientName,
    email: userEmail,
    vatCode: bizData?.cui ?? undefined,
    address: bizData?.address ?? undefined,
    city: bizData?.city ?? undefined,
    county: bizData?.county ?? undefined,
  };

  // Suma reala incasata de Stripe (bani → lei). Acopera lunar, anual (lunar×9) si
  // eventualele proratari/discounturi. FARA fallback pe pretul de lista: factura
  // fiscala reflecta DOAR bani incasati efectiv — o factura Stripe de 0 lei
  // (inchidere/proratare la anulare) nu emite nimic (incident FC 0489, 24.07:
  // 249 lei facturati fiscal fara nicio incasare).
  const amountPaid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
  if (amountPaid <= 0) {
    console.log("[webhook] factura Stripe fara incasare (0 lei) — nu emit Smartbill:", stripeInvoiceId);
    return;
  }
  const planPrice = amountPaid / 100;

  /*
    ⚠ SI MONEDA SE INTREABA, NU SE AFIRMA. Randul care insereaza factura scria
    `currency: "RON"` literal, langa o suma luata din `invoice.amount_paid` — adica
    din subunitatile monedei in care a incasat CHIAR Stripe. Daca cele doua se
    despart, randul din baza spune „RON" peste bani care nu sunt lei, iar de pe el
    se emite si factura FISCALA.

    ⚠ ACEEASI REGULA CA LA CONVERSIE, si tocmai de aia e aici: pe 03.09.2026 s-a
    scos turnarea `session.currency ?? "ron"` din conversia de mai jos, si a ramas
    aceeasi afirmatie cu doua sute de randuri mai sus — pe bani care ajung pe hartie.
    „Nota buna nu trece singura la urmatoarea integrare", a patra oara.

    ⚠ CE SE INTAMPLA CAND NU E LEU: nu se emite nimic si se striga. O factura
    fiscala gresita nu se poate lua inapoi.
  */
  const monedaFacturii = monedaDeIncredere(invoice.currency);
  if (!monedaFacturii) {
    await logError({
      action: "factura.monedaNecunoscuta",
      message: `factura Stripe incasata in "${invoice.currency ?? "(fara moneda)"}" — nu se emite`,
      details: { stripeInvoiceId },
      userId,
      severity: "critical",
    });
    return;
  }

  let sbSeries: string | null = null;
  let sbNumber: string | null = null;
  let sbError: string | null = null;

  const sbResult = await emiteFacturaPlatforma(
    admin as unknown as SupabaseClient<Database>,
    stripeInvoiceId,
    existingInvoice?.id ?? null,
    clientFactura,
    {
      name: `Abonament Edinio ${capitalize(plan)} (${intervalLabel(interval)})`,
      price: planPrice,
      quantity: 1,
    },
  );

  if (sbResult.fel === "eroare") {
    sbError = sbResult.mesaj;
    console.error("[webhook] Smartbill failed:", sbError, "| invoice:", stripeInvoiceId);
  } else {
    // `adoptata` inseamna ca documentul exista de la o incercare anterioara si NU
    // s-a mai chemat SmartBill. Se scrie la fel: scrierea e chiar recuperarea
    // legaturii pierdute.
    sbSeries = sbResult.series || null;
    sbNumber = sbResult.number || null;
  }

  if (existingInvoice) {
    await admin.from("invoices").update({
      smartbill_series: sbSeries,
      smartbill_number: sbNumber,
      smartbill_error: sbError,
    }).eq("id", existingInvoice.id);
    console.log("[webhook] Invoice updated:", { sbSeries, sbNumber, sbError });
  } else {
    const { error: invoiceError } = await admin.from("invoices").insert({
      user_id: userId,
      /* Magazinul platit (etapa E4). Gol la plata dinaintea magazinului: il pune baza cand magazinul isi ia abonamentul. */
      business_id: magazinId ?? null,
      plan,
      amount: planPrice,
      currency: monedaFacturii,
      smartbill_series: sbSeries,
      smartbill_number: sbNumber,
      smartbill_error: sbError,
      stripe_invoice_id: stripeInvoiceId,
      status: "paid",
    });
    if (invoiceError) {
      console.error("[webhook] Failed to save invoice record:", invoiceError);
    } else {
      console.log("[webhook] Invoice saved:", { userId, plan, sbSeries, sbNumber, sbError });
    }
  }
}

// Factura fiscala Smartbill + notificarea catre admin pentru o comanda de
// domeniu PLATITA. Rulata DEFERAT (dupa raspunsul catre Stripe) prin `after()`:
// facut inline, apelul Smartbill (lib/smartbill.ts — fetch fara timeout, care
// inghite erorile) tinea handlerul agatat pana expira functia, iar Stripe relua
// acelasi checkout.session.completed. Asa se emitea A DOUA factura fiscala pe
// aceeasi incasare, care cere storno la ANAF.
// Idempotenta, ca la abonamente: daca incasarea are deja factura emisa, nu se
// mai emite nimic si nu se mai trimite emailul.
type DomainInvoiceMeta = {
  userId: string;
  businessId: string;
  orderId: string | null;
  domain: string;
  tld: string;
  period: number;
  totalPrice: number;
  contactInfo: Record<string, string>;
  paymentIntentId: string | null;
  sessionEmail: string | null;
};

async function emitDomainOrderInvoice(admin: SupabaseClient, o: DomainInvoiceMeta): Promise<void> {
  let existingInvoice: { id: string; smartbill_series: string | null } | null = null;
  if (o.paymentIntentId) {
    const { data } = await admin
      .from("invoices")
      .select("id, smartbill_series")
      .eq("stripe_invoice_id", o.paymentIntentId)
      .maybeSingle();
    existingInvoice = data ?? null;
    if (existingInvoice?.smartbill_series) {
      console.log("[webhook] domain: factura deja emisa pentru aceasta incasare, sar:", o.paymentIntentId);
      return;
    }
  }

  const [{ data: bizData }, { data: profileData }, { data: authUserData }] = await Promise.all([
    admin.from("businesses").select("business_name, address, city, county, cui").eq("id", o.businessId).maybeSingle(),
    admin.from("users_profile").select("full_name").eq("id", o.userId).maybeSingle(),
    admin.auth.admin.getUserById(o.userId),
  ]);

  const userEmail = authUserData?.user?.email ?? "";
  const clientName = bizData?.business_name || profileData?.full_name || userEmail || "Client";

  let sbSeries: string | null = null;
  let sbNumber: string | null = null;
  let sbError: string | null = null;

  const sbResult = await emiteFacturaPlatforma(
    admin as unknown as SupabaseClient<Database>,
    o.paymentIntentId,
    existingInvoice?.id ?? null,
    {
      name: clientName,
      email: userEmail,
      vatCode: bizData?.cui ?? undefined,
      address: bizData?.address ?? undefined,
      city: bizData?.city ?? undefined,
      county: bizData?.county ?? undefined,
    },
    {
      name: `Domeniu ${o.domain} (${o.period} ${o.period === 1 ? "an" : "ani"})`,
      price: o.totalPrice,
      quantity: 1,
    },
  );

  if (sbResult.fel === "eroare") {
    sbError = sbResult.mesaj;
    console.error("[webhook] domain Smartbill failed:", sbError);
  } else {
    sbSeries = sbResult.series || null;
    sbNumber = sbResult.number || null;
  }

  if (existingInvoice) {
    // Randul exista dintr-o incercare anterioara in care Smartbill a esuat;
    // il actualizam in loc sa inseram al doilea rand pe aceeasi incasare.
    await admin.from("invoices").update({
      smartbill_series: sbSeries,
      smartbill_number: sbNumber,
      smartbill_error: sbError,
    }).eq("id", existingInvoice.id);
  } else {
    const { error: invoiceError } = await admin.from("invoices").insert({
      user_id: o.userId,
      business_id: o.businessId,
      plan: "domain",
      amount: o.totalPrice,
      currency: "RON",
      smartbill_series: sbSeries,
      smartbill_number: sbNumber,
      smartbill_error: sbError,
      stripe_invoice_id: o.paymentIntentId,
      status: "paid",
    });
    if (invoiceError) {
      console.error("[webhook] domain invoice insert failed:", invoiceError);
    } else {
      console.log("[webhook] domain invoice saved:", { domain: o.domain, sbSeries, sbNumber });
    }
  }

  const { sendDomainOrderToAdmin } = await import("@/lib/email");
  const ci = o.contactInfo;
  // Titularul poate fi persoana fizica (nume) sau juridica (firma).
  const registrantName = ci.entityType === "pj"
    ? (ci.companyname || "").trim()
    : (ci.fullname || `${ci.firstname ?? ""} ${ci.lastname ?? ""}`).trim();
  await sendDomainOrderToAdmin({
    orderId: o.orderId ?? o.domain,
    domain: o.domain,
    tld: o.tld,
    period: o.period,
    totalPrice: o.totalPrice,
    customerName: registrantName || ci.email || "N/A",
    customerEmail: ci.email ?? o.sessionEmail ?? "",
    businessName: bizData?.business_name ?? "N/A",
    entityType: ci.entityType === "pj" ? "pj" : "pf",
    cnp: ci.cnp ?? "",
    cui: ci.cui ?? "",
  }).catch((err) => console.error("[webhook] domain admin email failed:", err));
}

// Metadata + starea abonamentului din spatele unei facturi. Metadata (user_id,
// plan, interval) vine din subscription_details (ambele forme de billing) sau,
// in lipsa, de pe abonament. Statusul e citit MEREU de pe abonament: facturile
// pot apartine unui abonament deja ANULAT — factura de inchidere/proratare pe
// care Stripe o genereaza la anulare si o finalizeaza automat ~1h mai tarziu,
// tipic 0 lei — iar handlerele decid cu el daca evenimentul e o plata reala.
type InvoiceSubInfo = {
  meta: Record<string, string>;
  subStatus: Stripe.Subscription.Status | null;
  /** Abonamentul Stripe al facturii si clientul lui: cu ele se afla AL CARUI MAGAZIN e plata. */
  subId: string | null;
  /** Cand a fost creat abonamentul (unix sec). `null` cand Stripe n-a raspuns. */
  subCreated: number | null;
  customerId: string | null;
};

async function resolveInvoiceSub(invoice: Stripe.Invoice): Promise<InvoiceSubInfo> {
  const inv = invoice as InvoiceCompat;
  const direct = inv.parent?.subscription_details?.metadata ?? inv.subscription_details?.metadata ?? null;
  const subRef = inv.parent?.subscription_details?.subscription ?? inv.subscription ?? null;
  const subId = typeof subRef === "string" ? subRef : subRef?.id ?? null;

  let sub: Stripe.Subscription | null = null;
  if (subId) {
    try {
      sub = await stripe.subscriptions.retrieve(subId);
    } catch (err) {
      console.error("[webhook] subscription retrieve failed:", err);
    }
  }

  const meta = (direct?.user_id
    ? direct
    : sub?.metadata?.user_id
      ? sub.metadata
      : (direct ?? {})) as Record<string, string>;
  const clientRef = invoice.customer ?? sub?.customer ?? null;
  const customerId = typeof clientRef === "string" ? clientRef : clientRef?.id ?? null;
  return { meta, subStatus: sub?.status ?? null, subId, subCreated: sub?.created ?? null, customerId };
}

/*
 * ═══ ABONAMENTUL E AL MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md) ═══
 *
 * Pana la E3 fiecare ramura de mai jos scria planul pe CONT (`users_profile`, dupa `metadata.user_id`) si ridica sau
 * punea suspendarea pe TOATE magazinele contului. Acum planul se scrie pe abonamentul magazinului platit, iar
 * suspendarea se atinge numai la magazinele acelui abonament.
 *
 * Ce face fiecare eveniment cu abonamentul sta in `lib/abonament/evenimente-stripe.ts`, unde se poate proba fara
 * semnatura Stripe si fara chei. Aici raman semnatura, e-mailurile, factura fiscala si conversiile.
 */

/** Abonamentul Stripe, cat ii trebuie regulii „randul urmeaza abonamentul viu cel mai nou”. Arunca daca Stripe tace. */
async function citesteAbonamentStripe(id: string): Promise<AbonamentStripeVazut> {
  const sub = await stripe.subscriptions.retrieve(id);
  return { status: sub.status, created: sub.created };
}

/*
 * Notificarile de plata ale UNUI abonament (etapa E4) sunt ale magazinului lui: `notificarileMagazinului`. Un abonament
 * care acopera mai multe magazine, sau unul care inca isi asteapta magazinul, are notificarea pe cont (fara magazin).
 *
 * La un magazin se potrivesc si notificarile FARA magazin: cele scrise inainte de E4 nu-l au, iar o plata esuata atunci
 * si recuperata acum trebuie sa-si gaseasca notificarea, altfel ramane necitita si e-mailul de „plata recuperata” nu
 * mai pleaca.
 */

/** Magazinul pe care se scrie notificarea unui eveniment: cel platit, cand e unul singur; altfel niciunul (contul). */
function magazinulNotificarii(magazine: readonly string[]): string | null {
  return magazine.length === 1 ? magazine[0] : null;
}

/**
 * Magazinul despre care e un E-MAIL de abonament (etapa E5: un om poate avea mai multe magazine, fiecare cu abonamentul
 * lui). Cu el, mesajul spune despre ce magazin e vorba, iar butonul deschide panoul in ACEL magazin: altfel
 * „Actualizeaza metoda de plata” i-ar fi aratat omului abonamentul celuilalt magazin, cel platit.
 *
 * Aceeasi regula ca la notificari: un eveniment care priveste un singur magazin. Cu mai multe (un abonament vechi care
 * le acopera pe toate), sau cand numele nu se poate citi, e-mailul pleaca fara magazin, ca inainte.
 */
async function magazinulPentruEmail(admin: SupabaseClient, magazine: readonly string[]): Promise<MagazinInEmail | null> {
  const id = magazinulNotificarii(magazine);
  if (!id) return null;
  const { data } = await admin.from("businesses").select("store_name, business_name").eq("id", id).maybeSingle();
  return data ? { id, nume: numeleMagazinului(data as { store_name: string | null; business_name: string }) } : null;
}

// Rezolva userul Edinio pentru un abonament: intai din metadata.user_id (setat la
// checkout), altfel dupa stripe_customer_id. Fara acest fallback, o anulare a unui
// abonament fara user_id in metadata (abonamente vechi / cazuri limita) ar fi
// pierduta silentios — exact tipul de bug care lasa un cont anulat marcat „activ".
async function resolveSubUserId(admin: SupabaseClient, sub: Stripe.Subscription): Promise<string | null> {
  if (sub.metadata?.user_id) return sub.metadata.user_id;
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null;
  if (!customerId) return null;
  return contulClientuluiStripe(admin, customerId);
}

// Revendica evenimentul in registrul `stripe_events`. Stripe livreaza
// AT-LEAST-ONCE si retrimite ACELASI event.id la orice raspuns non-2xx sau
// timeout; fara registru, relivrarea rejoaca tot handlerul (a doua comanda de
// domeniu, a doua factura fiscala pe aceeasi incasare, inca un email).
// `event_id` e PRIMARY KEY, deci a doua scriere se loveste de 23505.
// NU tratam orice eroare drept duplicat: daca tabelul inca lipseste (migratia se
// aplica separat) sau baza e indisponibila, lasam evenimentul sa treaca — un
// duplicat rar e mai putin grav decat pierderea tacuta a TUTUROR platilor.
async function revendicaEveniment(admin: SupabaseClient, event: Stripe.Event): Promise<boolean> {
  const { error } = await admin.from("stripe_events").insert({ event_id: event.id, type: event.type });
  if (!error) return true;
  if (error.code === "23505") return false;
  console.error("[webhook] registrul de evenimente indisponibil, procesez fara dedupe:", error.message);
  return true;
}

// Sterge revendicarea cand evenimentul NU a fost dus la capat. Obligatoriu:
// un raspuns non-2xx (sau o exceptie) ii cere lui Stripe sa reia evenimentul,
// iar reluarea ar fi respinsa ca duplicat — adica o plata reusita ar ramane
// neprocesata pentru totdeauna, tacut.
async function elibereazaEveniment(admin: SupabaseClient, eventId: string): Promise<void> {
  const { error } = await admin.from("stripe_events").delete().eq("event_id", eventId);
  if (error) console.error("[webhook] eliberarea evenimentului a esuat:", eventId, error.message);
}

export async function POST(req: NextRequest) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");

  if (!sig) return NextResponse.json({ error: "No signature" }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  // Dedupe INAINTE de orice scriere sau apel extern.
  if (!(await revendicaEveniment(admin, event))) {
    console.log("[webhook] eveniment deja procesat, ignorat:", event.id, event.type);
    return NextResponse.json({ received: true, duplicate: true });
  }

  let res: NextResponse;
  try {
    res = await proceseazaEveniment(admin, event);
  } catch (err) {
    await elibereazaEveniment(admin, event.id);
    throw err;
  }
  if (!res.ok) await elibereazaEveniment(admin, event.id);
  return res;
}

async function proceseazaEveniment(admin: SupabaseClient, event: Stripe.Event): Promise<NextResponse> {
  // ── checkout.session.completed ─────────────────────────────────────────────
  // Fires once when a new subscription is created via Checkout.
  // We update the plan, store the Stripe customer ID, and clear any suspension.
  // NOTE: invoice.payment_succeeded also fires for the same payment — that
  // event handles Smartbill invoice creation to avoid duplicates.
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;

    // ── Domain order payment ────────────────────────────────────────────────
    if (session.metadata?.type === "domain_order") {
      const { user_id, business_id, domain, tld, period, price_per_year, total_price, contact } = session.metadata;

      if (!user_id || !business_id || !domain || !tld || !period || !total_price) {
        console.error("[webhook] domain_order: incomplete metadata", session.metadata);
        return NextResponse.json({ received: true });
      }

      let contactInfo = {};
      try { contactInfo = JSON.parse(contact ?? "{}"); } catch { /* ignore */ }

      const domainPrice = Number(total_price) || 0;
      const periodYears = Number(period) || 1;

      // A doua plasa dupa registrul de evenimente, pe cheia platii: aceeasi
      // sesiune de checkout nu poate produce doua comenzi, indiferent din cate
      // evenimente diferite ajunge aici.
      const { data: existingOrder, error: lookupError } = await admin
        .from("domain_orders")
        .select("id")
        .eq("stripe_session_id", session.id)
        .maybeSingle();

      if (lookupError) {
        console.error("[webhook] domain_order: cautarea dupa stripe_session_id a esuat:", lookupError.message);
      } else if (existingOrder) {
        console.log("[webhook] domain_order exista deja pentru sesiunea:", session.id);
        return NextResponse.json({ received: true });
      }

      /*
       * ⚠ COMANDA SI FACTURA SE SCRIU PE NUMELE PROPRIETARULUI DE ACUM AL MAGAZINULUI (01.12.2026), nu al celui care a
       * platit. `user_id` din metadate e omul care a deschis plata: cu echipe, poate fi un membru cu voie la abonament.
       * Comenzile si domeniile se citesc cu drepturile omului, dupa `user_id`, si se muta odata cu proprietatea; scrise
       * pe numele unui membru, proprietarul nu si-ar fi vazut domeniul, iar contul membrului, sters, l-ar fi luat cu el.
       * Aceeasi regula ca la platile de abonament: `omulEvenimentului`. Daca magazinul nu se poate citi, ramane platitorul.
       */
      const omul = await omulEvenimentului(admin, [business_id], user_id);

      const orderRow = {
        user_id: omul,
        business_id,
        domain,
        tld,
        period: periodYears,
        price_per_year: Number(price_per_year) || 0,
        total_price: domainPrice,
        status: "pending",
        contact_info: contactInfo,
      };

      let { data: createdOrder, error: orderError } = await admin
        .from("domain_orders")
        .insert({ ...orderRow, stripe_session_id: session.id })
        .select("id")
        .single();

      // Migratia care adauga `stripe_session_id` se aplica separat de deploy. Cat
      // timp coloana lipseste, PostgREST respinge insertul INTREG (PGRST204/42703)
      // si o comanda de domeniu PLATITA ar disparea fara urma. Reincercam fara
      // coloana: mai bine fara dedupe decat fara comanda.
      if (orderError && (orderError.code === "PGRST204" || orderError.code === "42703")) {
        console.error("[webhook] domain_order: stripe_session_id lipseste din schema — migratia nu e aplicata");
        ({ data: createdOrder, error: orderError } = await admin
          .from("domain_orders").insert(orderRow).select("id").single());
      }

      if (orderError) {
        console.error("[webhook] domain_order insert failed:", orderError);
        return NextResponse.json({ received: true });
      }

      console.log("[webhook] domain_order created:", domain, createdOrder?.id);

      // Factura fiscala + emailul catre admin DEFERAT, ca la abonamente: comanda
      // (starea care conteaza) e deja salvata sincron, iar Stripe primeste 200
      // fara sa astepte apelul lent Smartbill.
      after(() => emitDomainOrderInvoice(admin, {
        userId: omul,
        businessId: business_id,
        orderId: createdOrder?.id ?? null,
        domain,
        tld,
        period: periodYears,
        totalPrice: domainPrice,
        contactInfo: contactInfo as Record<string, string>,
        paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
        sessionEmail: session.customer_email ?? null,
      }));

      return NextResponse.json({ received: true });
    }

    // ── Subscription plan payment ───────────────────────────────────────────
    const userId = session.metadata?.user_id;
    const plan = session.metadata?.plan;
    const interval = session.metadata?.interval;

    console.log("[webhook] checkout.session.completed", { userId, plan, interval });

    if (!userId || !plan) {
      console.error("[webhook] Missing userId or plan in metadata");
      return NextResponse.json({ received: true });
    }

    const expiresAt = computeExpiry(interval);

    const idClient = typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;
    const idAbonament = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;

    /*
     * Planul se scrie pe MAGAZINUL platit (sau pe randul care asteapta magazinul nou) si i se ridica suspendarea:
     * `laAbonamentNou`. Pana la E3 se scria pe cont si se ridica suspendarea tuturor magazinelor contului.
     *
     * ⚠ Un om care tocmai a platit si ramane suspendat e chiar cazul in care tacerea costa cel mai mult: el vede ca a
     * platit, si magazinul lui e tot inchis. Deci orice scriere cazuta raspunde 500 si Stripe reia evenimentul.
     */
    const urmare = await laAbonamentNou(admin, {
      metadata: session.metadata,
      customerId: idClient,
      subscriptionId: idAbonament,
      plan,
      interval: normalizeInterval(interval),
      expiraLa: expiresAt.toISOString(),
    });
    if (urmare.fel === "eroare") {
      console.error("[webhook] checkout.session.completed: abonamentul nu s-a putut scrie:", urmare.mesaj);
      return NextResponse.json({ error: "DB update failed" }, { status: 500 });
    }
    if (urmare.fel === "fara-tinta") {
      /* O plata incasata pe care n-o putem aseza nicaieri trebuie vazuta de un om: nu se reia (n-ar gasi altceva). */
      await logError({
        action: "abonament.plataFaraTinta",
        message: `abonament platit, dar fara magazin sau cont pe care sa fie scris: ${urmare.motiv}`,
        details: { sessionId: session.id, plan },
        userId,
        severity: "critical",
      });
    }
    const magazinePlatite = urmare.fel === "scris" ? urmare.magazine : [];

    /*
      ═══ ⚠ CONVERSIA CATRE META SI TIKTOK, DE UNDE SE STIE CA BANII AU INTRAT ═══

      Browserul trage si el `purchase` cand omul se intoarce din Stripe, cu ACELASI
      `event_id` — id-ul sesiunii, purtat inapoi prin `?sid=` — deci furnizorii unesc
      cele doua drumuri si numara UN abonament. Drumul din browser se pierde la
      blocantele de reclame; asta nu.

      ⚠ SUMA E CEA INCASATA, nu cea din tabelul de preturi. `amount_total` include
      ce s-a intamplat cu adevarat: reduceri, proratii, cupoane. Un pret citit din
      cod ar fi o presupunere raportata ca venit.

      ⚠ NU SE TRIMITE IP-UL SI NICI BROWSERUL. Aici ele ar fi ale lui Stripe, nu ale
      omului — deci ar aseza conversia in tara serverelor lor si ar strica potrivirea
      in loc s-o ajute. Ce nu stim lipseste; campurile goale se scot singure.

      ⚠ SI NU POATE STRICA PLATA: `puneLaCoada` isi inghite singura greselile si le
      scrie in jurnal. Abonamentul e deja scris in profil cand se ajunge aici.
    */
    /*
      ⚠ MONEDA SE VERIFICA, NU SE TURNA. Taxonomia cunoaste doar `RON`, fiindca
      atat facturam. Daca Stripe intoarce vreodata altceva, o conversie trimisa cu
      eticheta `RON` ar raporta o suma in alta moneda ca lei — un venit fals, si
      nimic care sa arate de ce. Mai bine netrimisa si strigata.
    */
    /*
      ⚠ SI AICI NU SE MAI TOARNA, dupa ce titlul de deasupra a promis-o o vreme
      degeaba. Randul de sub el scria `session.currency ?? "ron"` — adica exact
      turnarea pe care o interzicea. O sesiune cu `currency` gol trecea drept
      „ron" si conversia pleca etichetata `RON`.

      ⚠ SI DE CE E O CAPCANA, NU O PAGUBA DE AZI. Ca sa se deschida, ar trebui
      `currency` gol IMPREUNA cu `amount_total > 0` — iar un abonament cu linii de
      plata are intotdeauna moneda. Ce se poate intampla azi (Adaptive Pricing,
      unde Stripe incaseaza in „eur") era deja prins. Se repara fiindca geamana
      din browser a fost reparata SI probata, iar asta a ramas — chiar tiparul
      „nota buna nu trece la urmatoarea integrare".

      ⚠ „NU STIU" SE POARTA CA „ALTCEVA": amandoua opresc trimiterea si striga.
    */
    /*
      ⚠ SI BANII SA FI INTRAT CHIAR. `checkout.session.completed` se aprinde cand
      FORMULARUL s-a incheiat, nu cand plata s-a incasat: pentru metodele cu
      decontare intarziata (transfer bancar, SEPA), sesiunea vine „completed" cu
      `payment_status: "unpaid"`, iar banii sosesc mai tarziu, la
      `checkout.session.async_payment_succeeded`.

      ⚠ PANA PE 03.09.2026 FISIERUL ASTA NU SE UITA DELOC LA `payment_status`
      (cautare nefiltrata: zero potriviri). Deci browserul ajunsese mai STRICT decat
      serverul — `verdictulPlatii` cere de mult `payment_status === "paid"`, iar
      aici trecea orice. Pe cardurile de azi nu se poate intampla; la prima metoda
      cu decontare intarziata s-ar fi raportat un venit neincasat.

      ⚠ SE TAIE NUMAI CONVERSIA, nu si planul. Ce se scrie in profil e o hotarare
      de produs, deosebita de ce se raporteaza la Meta si TikTok; n-o schimb dintr-o
      reparatie de masuratoare.
    */
    const baniiAuIntrat = session.payment_status === "paid";
    const monedaIncasata = monedaDeIncredere(session.currency);
    if (session.amount_total && session.amount_total > 0 && baniiAuIntrat && !monedaIncasata) {
      await logError({
        action: "conversii.monedaNecunoscuta",
        message: `abonament incasat in "${session.currency ?? "(fara moneda)"}" — conversia nu s-a trimis`,
        details: { sessionId: session.id, plan },
        userId,
        severity: "warning",
      });
    } else if (session.amount_total && session.amount_total > 0 && baniiAuIntrat) {
      await puneLaCoada(
        {
          name: "purchase",
          plan_id: plan,
          billing_period: normalizeInterval(interval) === "annual" ? "annual" : "monthly",
          value: session.amount_total / 100,
          currency: "RON",
          event_id: session.id,
        },
        /*
          ═══ ⚠ ACEEASI SAMANTA CA LA INSCRIERE, SI DE CE CONTEAZA ═══

          `sign_up` foloseste `consim?.vid ?? idCont`. Aici statea doar `userId` —
          deci acelasi om ajungea la Meta si TikTok cu DOUA identitati pseudonime:
          una la inscriere, alta la plata. Cele doua nu se leaga intre ele, si
          tocmai legatura aia e ce foloseste unei conversii.

          ⚠ NU E ATRIBUIRE la prima sau la ultima atingere — aia am respins-o si
          nu se intoarce pe usa din dos. E doar continuitatea aceleiasi persoane
          intre doua evenimente ale ei.

          ⚠ SI SE VERIFICA FORMA. `vid`-ul vine din metadata unei sesiuni Stripe,
          adica dintr-un camp pe care l-am scris noi dar care trece prin ei. Ce nu
          arata a id valid se ignora, si se cade pe `userId`.
        */
        {
          ctx: {},
          amprentaOmului: validVid(session.metadata?.vid) ? session.metadata.vid : userId,
        },
        destinatiiActive(),
        /*
          ⚠ AICI NU EXISTA COOKIE. Webhook-ul vine de la serverele Stripe, nu de la
          browserul omului — deci hotararea lui trebuie sa fi calatorit cu sesiunea,
          in metadata, pusa acolo la deschiderea platii, cand omul chiar era de fata.

          ⚠ SI LIPSA EI NU E UN ACORD. O sesiune deschisa inainte de poarta n-are
          campul; atunci `marketing` e fals si conversia nu pleaca. Se pierde o
          masuratoare pentru cateva plati aflate in zbor la desfasurare — pretul
          corect fata de a trimite pentru cine n-a fost intrebat.
        */
        {
          fel: "carat",
          unde: "stripe.session.metadata",
          marketing: session.metadata?.cs === "1",
          ...(session.metadata?.vid ? { vid: session.metadata.vid } : {}),
        },
      );
    }

    // Anuleaza orice ALT abonament al clientului (planul vechi la upgrade/reactivare).
    // Il anulam ABIA acum, dupa ce noua plata a reusit — daca l-am fi anulat inainte
    // de checkout si userul abandona plata, ar fi ramas fara abonament (si fara
    // subscription.deleted → cont in limbo). Marcam `switching=1` ca deletion-ul lor
    // sa sara peste perioada de gratie/email. Deferat: nu blocheaza raspunsul.
    if (session.customer && session.subscription) {
      const newSubId = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
      const customerId = typeof session.customer === "string" ? session.customer : session.customer.id;
      const magazinPlatit = indiciiDinMetadate(session.metadata, customerId, newSubId).businessId ?? null;
      after(async () => {
        try {
          /*
           * Clientul Stripe e al unui singur magazin, deci „celelalte abonamente ale clientului” sunt planul vechi al
           * ACELUIASI magazin. Exceptia: un client mostenit de pe cont, impartit de mai multe magazine. Acolo
           * abonamentul comun nu se anuleaza fiindca unul dintre magazine a platit separat (`seAnuleazaLaSchimbare`).
           */
          const maiTineSiAltele = await clientulMaiTineAlteRanduri(admin, customerId, { magazine: magazinePlatite, cont: userId });

          const subs = await stripe.subscriptions.list({ customer: customerId, limit: 20 });
          for (const sub of subs.data) {
            if (sub.id === newSubId || sub.status === "canceled") continue;
            if (!seAnuleazaLaSchimbare(sub.metadata, magazinPlatit, maiTineSiAltele)) {
              console.log("[webhook] abonament al altui magazin pe acelasi client, lasat in viata:", sub.id);
              continue;
            }
            try {
              await stripe.subscriptions.update(sub.id, { metadata: { ...sub.metadata, switching: "1" } });
            } catch { /* continua anularea chiar daca update-ul de metadata esueaza */ }
            await stripe.subscriptions.cancel(sub.id, { prorate: true });
            console.log("[webhook] old subscription cancelled after switch:", sub.id);
          }
        } catch (err) {
          console.error("[webhook] cancel old subscriptions failed:", err);
          /*
           * ⚠ UN ESEC AICI INSEAMNA DOUA ABONAMENTE VII PENTRU ACELASI MAGAZIN (01.12.2026): cel nou e platit, iar cel
           * vechi isi face reinnoirile mai departe. Pana acum ramanea doar in jurnalul functiei, unde nu se uita
           * nimeni. Se striga, ca abonamentul vechi sa fie anulat de mana din Stripe inaintea urmatoarei lui plati.
           */
          await logError({
            action: "abonament.anulareaVechiuluiEsuata",
            message: `abonamentul vechi nu a putut fi anulat dupa plata celui nou: ${err instanceof Error ? err.message : "eroare necunoscuta"}`,
            details: { client: customerId, abonamentNou: newSubId, magazin: magazinPlatit },
            userId,
            severity: "critical",
          });
        }
      });
    }

    // Send subscription activated email
    const { data: authData } = await admin.auth.admin.getUserById(userId);
    const { data: profileForEmail } = await admin.from("users_profile").select("full_name").eq("id", userId).maybeSingle();
    if (authData?.user?.email) {
      const magazinActivat = await magazinulPentruEmail(admin, magazinePlatite);
      import("@/lib/email").then(({ sendSubscriptionActivatedEmail }) => {
        sendSubscriptionActivatedEmail(authData.user!.email!, {
          name: profileForEmail?.full_name ?? "",
          plan: capitalize(plan),
          expiresAt: expiresAt.toISOString(),
          magazin: magazinActivat,
        }).catch((err) => console.error("[webhook] subscription email failed:", err));
      }).catch(() => {});
    }

    // Revalidate dashboard so user sees updated plan immediately
    revalidatePath("/dashboard", "layout");

    console.log("[webhook] checkout.session.completed — plan updated, suspension cleared:", { userId, plan });
  }

  // ── customer.subscription.deleted ─────────────────────────────────────────
  // Fires when all Stripe payment retries are exhausted and subscription is cancelled.
  // We give a 15-day grace period before suspending the store publicly.
  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object as Stripe.Subscription;

    // Anulare intentionata pentru schimbarea planului/intervalului (marcata de
    // ruta de checkout inainte de cancel). NU e churn, deci sarim perioada de
    // gratie si email-ul de suspendare — noul abonament preia imediat.
    if (sub.metadata?.switching === "1") {
      console.log("[webhook] subscription.deleted — schimbare plan in curs, skip grace");
      return NextResponse.json({ received: true });
    }

    // Contul: din metadata SAU dupa stripe_customer_id tinut pe cont (fallback pentru abonamentele vechi).
    const contDinEveniment = await resolveSubUserId(admin, sub);

    /*
     * Intra in gratie NUMAI magazinele acestui abonament (`laAbonamentAnulat`). Pana la E3 intrau toate magazinele
     * contului; acum un om cu doua magazine si doua abonamente ramane cu celalalt deschis. Iar un magazin care si-a
     * luat intre timp alt abonament (randul lui e legat de acela) nu se suspenda fiindca a murit cel vechi.
     */
    const graceUntil = new Date();
    graceUntil.setDate(graceUntil.getDate() + 15);

    const urmare = await laAbonamentAnulat(admin, {
      metadata: { ...sub.metadata, ...(contDinEveniment ? { user_id: contDinEveniment } : {}) },
      customerId: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
      subscriptionId: sub.id,
      gratiePanaLa: graceUntil.toISOString(),
    });
    if (urmare.fel === "eroare") {
      console.error("[webhook] Failed to set grace period:", urmare.mesaj);
      return NextResponse.json({ error: "Grace period update failed" }, { status: 500 });
    }
    if (urmare.fel === "fara-tinta") {
      console.error("[webhook] subscription.deleted: abonament al nimanui:", sub.id, urmare.motiv);
      return NextResponse.json({ received: true });
    }
    const magazineInGratie = urmare.magazine;
    if (magazineInGratie.length === 0) {
      console.log("[webhook] subscription.deleted: niciun magazin de suspendat (abonament in asteptare sau inlocuit):", sub.id);
      return NextResponse.json({ received: true });
    }

    // Send store suspended email, proprietarului de ACUM al magazinelor (dupa o mutare de proprietate, contul din
    // metadatele abonamentului e cel vechi). Daca citirea cade, ramane contul din eveniment.
    const { data: proprietari } = await admin.from("businesses").select("user_id").in("id", magazineInGratie);
    const deAnuntat = [...new Set<string>(((proprietari ?? []) as { user_id: string }[]).map((p) => p.user_id))];
    if (deAnuntat.length === 0 && contDinEveniment) deAnuntat.push(contDinEveniment);
    const magazinSuspendat = await magazinulPentruEmail(admin, magazineInGratie);
    for (const userId of deAnuntat) {
      const { data: suspAuthData } = await admin.auth.admin.getUserById(userId);
      const { data: suspProfile } = await admin.from("users_profile").select("full_name").eq("id", userId).maybeSingle();
      if (suspAuthData?.user?.email) {
        import("@/lib/email").then(({ sendStoreSuspendedEmail }) => {
          sendStoreSuspendedEmail(suspAuthData.user!.email!, {
            name: suspProfile?.full_name ?? "",
            graceUntil: graceUntil.toISOString(),
            magazin: magazinSuspendat,
          }).catch((err) => console.error("[webhook] suspended email failed:", err));
        }).catch(() => {});
      }
    }

    console.log("[webhook] subscription.deleted: grace period set:", { magazine: magazineInGratie, graceUntil });
  }

  // ── invoice.payment_succeeded ──────────────────────────────────────────────
  // Fires for EVERY successful payment: initial subscription + all renewals.
  // This is where we update the plan expiry, clear suspension, and emit
  // the Smartbill invoice for accounting purposes.
  if (event.type === "invoice.payment_succeeded") {
    const invoice = event.data.object as Stripe.Invoice;

    const { meta: subMeta, subStatus, subId, subCreated, customerId: idClient } = await resolveInvoiceSub(invoice);
    const userId = subMeta.user_id;
    const plan = subMeta.plan;
    const interval = subMeta.interval;

    if (!userId || !plan) return NextResponse.json({ received: true });

    const stripeInvoiceId = invoice.id;
    const amountPaid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;

    // Facturile de 0 lei ale unui abonament care NU e viu sunt facturi de
    // inchidere/proratare la anulare, nu plati. Fara acest guard, un asemenea
    // eveniment intarziat (Stripe le finalizeaza automat ~1h dupa anulare)
    // calca planul NOU al clientului cu cel vechi si emitea factura fiscala
    // pentru bani neincasati — incidentul din 24.07: upgrade-ul Ultra al unui
    // client a fost suprascris inapoi pe Premium la 17:38 + FC 0489 fantoma.
    // 0 lei pe abonament VIU (ex. reinnoire acoperita integral din creditul de
    // proratare) ramane valid: prelungeste planul, dar nu emite Smartbill.
    const subIsLive = subStatus === "active" || subStatus === "trialing" || subStatus === "past_due";
    if (amountPaid <= 0 && !subIsLive) {
      console.log(`[webhook] invoice.payment_succeeded ignorat (0 lei, abonament ${subStatus ?? "necunoscut"}):`, stripeInvoiceId);
      return NextResponse.json({ received: true });
    }

    const periodEnd = invoicePeriodEnd(invoice);
    const expiresAt = periodEnd ? new Date(periodEnd * 1000) : computeExpiry(interval);

    /*
     * ═══ ⚠ RAMURA DE REINNOIRE ERA SINGURA SURDA (28.08.2026, noaptea tarziu) ═══
     *
     * Aceleasi doua scrieri, pe `checkout.session.completed` si pe `subscription.deleted`, isi
     * citesc raspunsul si intorc 500 ca Stripe sa reia. Aici nu — iar ruta iese cu
     * `{ received: true }` orice s-ar intampla, deci Stripe nu mai relivreaza NICIODATA.
     *
     * Ce se pierdea, la fiecare reinnoire:
     *   `plan_expires_at` nu se prelungea, deci un client platitor pica din plan
     *   o schimbare de plan facuta la reinnoire nu se scria
     *   `payment_failed_at` ramanea aprins dupa o recuperare din dunning, iar bannerul
     *     „plată restantă" statea pe un cont platit si la zi
     *
     * ⚠ SI NIMIC NU REPARA PE URMA. `reconcile-subscriptions` filtreaza
     * `.is("payment_failed_at", null)` si DOAR suspenda: nu prelungeste, nu curata semnul, nu
     * ridica suspendarea. Mai rau, cu semnul ramas aprins userul iese definitiv si din
     * interogarea lui — deci tocmai contul stricat devine invizibil pentru plasa.
     *
     * ⚠ SI RELUAREA E SIGURA. Factura fiscala se emite mai jos, DEFERAT prin `after()`, deci un
     * `500` de aici se intoarce inainte ca ea sa fie programata. Iar `emitSubscriptionInvoice` e
     * oricum idempotenta (sare daca exista serie, plus `unique(stripe_invoice_id)`).
     */
    // 1 + 2. Update plan + expiry + interval, curata `payment_failed_at` si ridica suspendarea: orice plata
    // reusita (initiala, reinnoire normala sau recuperare in dunning) inseamna ca
    // abonamentul e la zi → bannerul/badge-ul de plata restanta dispare.
    //
    // Pe MAGAZINUL (sau magazinele) acestui abonament, nu pe cont: `laFacturaPlatita`. Un rand legat intre timp de
    // un abonament MAI NOU nu se scrie cu planul celui vechi.
    const urmare = await laFacturaPlatita(admin, citesteAbonamentStripe, {
      metadata: subMeta,
      customerId: idClient,
      subscriptionId: subId,
      subscriptionCreated: subCreated,
      plan,
      interval: normalizeInterval(interval),
      expiraLa: expiresAt.toISOString(),
    });
    if (urmare.fel === "eroare") {
      console.error("[webhook] invoice.payment_succeeded: planul nu s-a putut scrie:", urmare.mesaj);
      return NextResponse.json({ error: "DB update failed" }, { status: 500 });
    }
    if (urmare.fel === "fara-tinta") {
      /* Bani incasati pe care nu-i putem aseza pe niciun magazin: factura fiscala se emite oricum mai jos. */
      await logError({
        action: "abonament.plataFaraTinta",
        message: `factura de abonament platita, dar fara magazin sau cont pe care sa fie scrisa: ${urmare.motiv}`,
        details: { stripeInvoiceId, plan },
        userId,
        severity: "critical",
      });
    }
    const magazinePlatite = urmare.fel === "scris" ? urmare.magazine : [];

    /*
     * ⚠ BANI INCASATI PE UN ABONAMENT INLOCUIT (01.12.2026). Randul magazinului e legat de un abonament viu mai NOU,
     * deci plata asta nu s-a scris nicaieri: omul plateste doua abonamente pentru acelasi magazin. Se intampla cand
     * anularea abonamentului vechi a cazut la schimbarea planului (vezi mai jos, la `checkout.session.completed`).
     * Pana acum trecea cu un rand in jurnalul functiei si cu o factura fiscala emisa. Un om o vede acum: abonamentul
     * vechi se anuleaza din Stripe, iar plata se da inapoi.
     */
    if (urmare.fel === "scris" && urmare.sarite && urmare.sarite.length > 0 && amountPaid > 0) {
      await logError({
        action: "abonament.plataPeAbonamentInlocuit",
        message: "s-a incasat o plata pe un abonament inlocuit de altul mai nou: de anulat in Stripe si de returnat",
        details: { stripeInvoiceId, abonament: subId, client: idClient, magazine: urmare.sarite, plan },
        userId,
        severity: "critical",
      });
    }

    /*
     * ⚠ OMUL PLATII E PROPRIETARUL DE ACUM AL MAGAZINULUI, nu contul din metadatele abonamentului (01.12.2026).
     *
     * `userId` e contul care a DESCHIS plata. Dupa o mutare de proprietate acela e fostul proprietar, iar cand plata
     * a deschis-o un administrator din echipa, e un membru. Factura scrisa pe numele lui nu aparea la proprietar
     * (lista din Setari o citeste dupa `user_id`), iar vestea recuperarii pleca la cine nu mai raspunde de magazin.
     * De aici in jos, tot ce e despre OM foloseste `omul`. Regula si cazurile ei: `omulEvenimentului`.
     */
    const omul = await omulEvenimentului(admin, magazinePlatite, userId);

    // 3. Revalidate dashboard
    revalidatePath("/dashboard", "layout");

    // 3b. Detecteaza recuperarea unei plati esuate. Semnal: exista o notificare
    // de esec necitita (marcata de noi la payment_failed). Marcarea ei ca citita
    // face detectia IDEMPOTENTA — o re-livrare a webhook-ului nu mai gaseste
    // notificarea necitita, deci nu retrimite emailul. (Nu folosim
    // invoice.attempt_count: acesta e neschimbat la retry-uri de webhook si ar
    // duce la email-uri duplicate; o plata initiala/reinnoire normala nu are
    // oricum notificare de esec.)
    const magazinRecuperat = magazinulNotificarii(magazinePlatite);
    const { data: pendingFailure } = await notificarileMagazinului(admin
      .from("notifications")
      .select("id")
      .eq("user_id", omul)
      .eq("type", "payment")
      .eq("is_read", false), magazinRecuperat)
      .limit(1);

    if (pendingFailure && pendingFailure.length > 0) {
      await notificarileMagazinului(admin.from("notifications").update({ is_read: true })
        .eq("user_id", omul).eq("type", "payment").eq("is_read", false), magazinRecuperat);

      const { data: recAuth } = await admin.auth.admin.getUserById(omul);
      const { data: recProfile } = await admin.from("users_profile").select("full_name").eq("id", omul).maybeSingle();
      if (recAuth?.user?.email) {
        const magazinPlatit = await magazinulPentruEmail(admin, magazinePlatite);
        import("@/lib/email").then(({ sendPaymentRecoveredEmail }) => {
          sendPaymentRecoveredEmail(recAuth.user!.email!, {
            name: recProfile?.full_name ?? "",
            plan: capitalize(plan),
            expiresAt: expiresAt.toISOString(),
            magazin: magazinPlatit,
          }).catch((err) => console.error("[webhook] payment recovered email failed:", err));
        }).catch(() => {});
      }
      console.log("[webhook] invoice.payment_succeeded, recovery detected:", { userId: omul, plan });
    }

    // 3. Emite factura fiscala Smartbill DEFERAT (dupa raspuns) prin `after()`, ca
    // sa returnam 200 rapid la Stripe fara risc de timeout/retry din cauza apelului
    // lent Smartbill. Starea critica (plan/expirare/suspendare) e deja salvata
    // sincron mai sus, deci un esec Smartbill nu afecteaza accesul userului.
    // DOAR pentru incasari reale — 0 lei (acoperit din credit) nu se factureaza.
    if (amountPaid > 0) {
      const magazinId = magazinePlatite.length === 1 ? magazinePlatite[0] : null;
      after(() => emitSubscriptionInvoice(admin, invoice, { userId: omul, plan, interval, stripeInvoiceId, metaAbonament: subMeta, magazinId }));
    } else {
      console.log("[webhook] plata 0 lei (credit de proratare) — fara factura Smartbill:", stripeInvoiceId);
    }

    console.log("[webhook] invoice.payment_succeeded processed (Smartbill deferred):", { userId: omul, contulPlatii: userId, plan });
  }

  // ── invoice.payment_failed ───────────────────────────────────────────────
  // Fires when Stripe fails to charge the customer's payment method.
  if (event.type === "invoice.payment_failed") {
    const invoice = event.data.object as Stripe.Invoice;

    const { meta: subMeta, subStatus, subId, customerId: idClient } = await resolveInvoiceSub(invoice);
    const userId = subMeta.user_id;
    const plan = subMeta.plan;

    // Esecul unei facturi ramase de la un abonament deja ANULAT nu e dunning:
    // clientul poate avea intre timp un abonament nou, activ — nu-i aprindem
    // bannerul de plata restanta pentru un abonament mort.
    if (subStatus === "canceled") {
      console.log("[webhook] invoice.payment_failed ignorat (abonament anulat):", invoice.id);
      return NextResponse.json({ received: true });
    }

    if (userId && plan) {
      // Marcheaza starea REALA de plata restanta (dunning Stripe). Acesta e semnalul
      // pe care se leaga bannerul + badge-ul din Setari — nu `plan_expires_at < now()`,
      // care devine true si in fereastra draft/finalizare a Stripe (inainte de orice
      // incercare de plata), producand un fals „plata esuata". Setat abia cand Stripe
      // chiar a incercat si a esuat plata; sters la urmatoarea plata reusita.
      /*
       * ⚠ RASPUNSUL SE CITESTE, si nu e o formalitate: scrierea asta e SINGURUL lucru pe care se
       * leaga bannerul de plata restanta si badge-ul din Setari. Picata in tacere, comerciantul nu
       * afla niciodata ca i-a esuat plata, iar cand Stripe termina reincercarile magazinul se
       * suspenda fara nicio prevenire.
       *
       * ⚠ `500`, deci Stripe RELIVREAZA. Emailul si notificarea de mai jos nu s-au trimis inca, deci
       * o reluare nu produce duplicate; iar daca s-ar produce, dedupe-ul de evenimente le opreste.
       */
      /* Semnul se aprinde pe MAGAZINUL acestui abonament, nu pe cont: `laPlataEsuata`. */
      const urmare = await laPlataEsuata(admin, {
        metadata: subMeta,
        customerId: idClient,
        subscriptionId: subId,
        laOra: new Date().toISOString(),
      });
      if (urmare.fel === "eroare") {
        console.error("[webhook] invoice.payment_failed: semnul de plata restanta nu s-a putut scrie:", urmare.mesaj);
        return NextResponse.json({ error: "DB update failed" }, { status: 500 });
      }
      if (urmare.fel === "fara-tinta") {
        console.error("[webhook] invoice.payment_failed: abonament al nimanui:", invoice.id, urmare.motiv);
        return NextResponse.json({ received: true });
      }

      /* Vestea merge la proprietarul de ACUM al magazinului, nu la contul din metadatele abonamentului (dupa o mutare
         de proprietate acela e fostul proprietar). Aceeasi regula ca la plata reusita: `omulEvenimentului`. */
      const omul = await omulEvenimentului(admin, urmare.magazine, userId);

      const { data: failedAuthData } = await admin.auth.admin.getUserById(omul);
      const { data: failedProfile } = await admin.from("users_profile").select("full_name").eq("id", omul).maybeSingle();
      if (failedAuthData?.user?.email) {
        const magazinNeplatit = await magazinulPentruEmail(admin, urmare.magazine);
        import("@/lib/email").then(({ sendPaymentFailedEmail }) => {
          sendPaymentFailedEmail(failedAuthData.user!.email!, {
            name: failedProfile?.full_name ?? "",
            plan: capitalize(plan),
            magazin: magazinNeplatit,
          }).catch((err) => console.error("[webhook] payment failed email failed:", err));
        }).catch(() => {});
      }

      // Notificare persistenta in clopotel (nu doar email efemer). Stripe reincearca
      // plata de mai multe ori pe parcursul dunning-ului — nu inseram duplicate cat
      // timp exista deja una necitita din ultimele 3 zile.
      //
      // A MAGAZINULUI cu plata esuata (etapa E4): cu doua magazine, banda si notificarea apar la cel neplatit.
      const magazinRestant = magazinulNotificarii(urmare.magazine);
      const { data: existingNotif } = await notificarileMagazinului(admin
        .from("notifications")
        .select("id")
        .eq("user_id", omul)
        .eq("type", "payment")
        .eq("is_read", false)
        .gte("created_at", new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()), magazinRestant)
        .limit(1);

      if (!existingNotif || existingNotif.length === 0) {
        const { error: notifError } = await admin.from("notifications").insert({
          user_id: omul,
          business_id: magazinRestant,
          type: "payment",
          title: "Plata abonamentului a esuat",
          message: `Nu am putut procesa plata pentru abonamentul ${capitalize(plan)}. Reia plata sau actualizeaza cardul din Setari > Abonament ca sa iti pastrezi magazinul activ.`,
        });
        if (notifError) console.error("[webhook] payment failed notification insert failed:", notifError);
      }

      // Actualizeaza dashboard-ul ca bannerul de plata restanta sa apara imediat.
      revalidatePath("/dashboard", "layout");

      console.log("[webhook] invoice.payment_failed, email + notification:", { userId: omul, contulPlatii: userId, plan });
    }
  }

  return NextResponse.json({ received: true });
}
