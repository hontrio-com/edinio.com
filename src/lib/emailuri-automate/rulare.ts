import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { fetchAllRowsStrict } from "@/lib/supabase/fetch-all";
import { abonamenteleMagazinelor } from "@/lib/abonament/magazin";
import { UrmaTrimiterilor, type RandUrma } from "./urma";
import {
  type AutomationEmail,
  emailOnboardingNotStarted, emailOnboardingStuck, emailOnboardingHelp, emailOnboardingLastChance,
  emailTrialTips, emailNoProducts, emailNoOrders,
  emailTrialExpires3d, emailTrialExpires1d, emailTrialExpired,
  emailInactive7d, emailInactive14d,
  emailFirstOrder, emailMilestone10, emailMilestone,
  emailReactivate3d, emailReactivate7d,
  emailStoreOffline,
} from "@/lib/email-automations";

/*
 * E-MAILURILE AUTOMATE ALE PLATFORMEI CATRE COMERCIANTI: cine primeste ce, si o singura data.
 *
 * E miezul cronului `api/cron/email-automations`, scos din ruta la etapa E4 a lucrarii „magazine si roluri”
 * (docs/magazine-si-roluri/PLAN.md) ca sa poata fi probat: isi primeste din afara baza, ceasul, lista de utilizatori si
 * expeditorul. Ruta le da pe cele adevarate; probele dau o baza in memorie si un expeditor care doar tine minte.
 *
 * Din E4 trece prin FIECARE magazin al omului, iar urma „s-a trimis deja” e pe magazin (`./urma`).
 */

/** Cat ii trebuie de la un utilizator din lista de autentificare. */
export interface UtilizatorAuth {
  id: string;
  email?: string | null;
  last_sign_in_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
}

export interface UnelteRulare {
  /** Clientul de serviciu al bazei. */
  admin: SupabaseClient<Database>;
  /** Clipa rularii. */
  acum: Date;
  /** Toti utilizatorii din autentificare (adresa, ultima intrare, rolul). */
  utilizatori: readonly UtilizatorAuth[];
  /** Trimite e-mailul. `true` cand a plecat. */
  trimite: (catre: string, email: AutomationEmail) => Promise<boolean>;
  /**
   * Doar socoteste ce AR trimite: nu scrie urma si nu trimite nimic. Pentru ziua unei schimbari mari (prima a fost
   * trecerea urmei pe magazin, etapa E4): se ruleaza o data pe datele adevarate INAINTE de prima rulare obisnuita, iar
   * un numar mare inseamna ca regula „s-a trimis deja” nu recunoaste randurile vechi si ca ar pleca un val de e-mailuri.
   */
  doarSimuleaza?: boolean;
  /** Scrie o eroare in jurnalul de erori. */
  noteazaEroare: (eroare: {
    action: string; message: string; details?: Record<string, unknown>; severity?: "critical" | "error" | "warning";
  }) => Promise<unknown>;
}

export type RezultatRulare =
  /** `deTrimis` apare doar la simulare: cate e-mailuri ar pleca, pe cheie. */
  | { ok: true; procesati: number; trimise: number; deTrimis?: Record<string, number> }
  /** O citire de care atarna cine primeste ce a cazut: nu s-a trimis nimic in plus, urmatoarea rulare reia. */
  | { ok: false; motiv: "abonamente" | "numaratori" };

function hoursBetween(a: Date, b: Date): number {
  return Math.abs(b.getTime() - a.getTime()) / 3600000;
}

function daysBetween(a: Date, b: Date): number {
  return Math.abs(b.getTime() - a.getTime()) / 86400000;
}

export async function ruleazaEmailurileAutomate(unelte: UnelteRulare): Promise<RezultatRulare> {
  const { admin, trimite, noteazaEroare } = unelte;
  const now = unelte.acum;
  let sent = 0;
  const deTrimis: Record<string, number> = {};

  // Get all sent automation keys to avoid duplicates. Windowed (.range):
  // taiat la 1000 de cap-ul PostgREST, dedup-ul uita emailuri deja trimise
  // si automatiile ajung sa RETRIMITA aceleasi mailuri.
  const allSent = await fetchAllRowsStrict<RandUrma>("cron.emailAutomations.sent", (f, t) =>
    admin.from("email_automations").select("user_id, business_id, email_key").order("user_id").order("email_key").range(f, t));
  /*
   * Urma e pe MAGAZIN (etapa E4 din docs/magazine-si-roluri/PLAN.md): un e-mail despre un magazin se trimite o data
   * pe magazin, unul al contului o data pe cont. Regula si randurile de dinainte: `lib/emailuri-automate/urma.ts`.
   */
  const urma = new UrmaTrimiterilor(allSent);

  /**
   * Revendica dreptul de a trimite, INAINTE de trimitere.
   *
   * ═══ CE REPARA ═══
   *
   * Era `markSent`, chemata DUPA trimitere, cu insertul inghitit:
   *
   *     .insert(...).then(() => {}, () => {})
   *
   * Doua greseli. Intai, `.then(succes, esec)` nu prinde nimic: clientul Supabase
   * NU ARUNCA la eroare de SQL, intoarce `{ error }`, deci ramura de esec nu se
   * executa niciodata. Al doilea, si mai important: ordinea. Email trimis ->
   * marcaj picat -> la rularea urmatoare omul primeste ACELASI email. Constrangerea
   * de unicitate nu salveaza ordinea; ea opreste randul dublat, nu mesajul dublat.
   *
   * Inversat, cel mai rau caz devine un email de automatizare PIERDUT. Aceeasi
   * alegere ca la recuperarea cosurilor: pentru marketing, o trimitere lipsa costa
   * mai putin decat una repetata.
   *
   * `23505` (unicitate incalcata) inseamna „altcineva l-a luat deja, sau s-a
   * trimis": nu e o eroare, e raspunsul corect. Orice ALTA eroare inseamna „nu
   * stim", si atunci nu se trimite: la indoiala, tacere.
   */
  async function revendicaTrimiterea(userId: string, magazin: string | null, key: string): Promise<boolean> {
    const rand = urma.randNou(userId, magazin, key);
    const { error } = await admin.from("email_automations").insert(rand);
    if (error) {
      if (error.code !== "23505") {
        await noteazaEroare({
          action: "email-automations",
          message: `marcajul de trimitere nu s-a putut scrie, deci NU s-a trimis: ${error.message}`,
          details: { userId, magazin, key, code: error.code }, severity: "critical",
        });
      }
      return false;
    }
    urma.noteaza(rand);
    return true;
  }

  /**
   * Trimite un e-mail automat cel mult o data: pe magazinul dat, sau pe cont cand `magazin` e gol. Ordinea e cea de
   * mai sus: intai se revendica, apoi se trimite. `cheie` difera de a e-mailului doar la „magazin oprit”, care poarta
   * in cheie data suspendarii.
   */
  async function trimiteOData(
    userId: string, magazin: string | null, catre: string,
    e: AutomationEmail, cheie: string = e.key,
  ): Promise<void> {
    if (urma.trimis(userId, magazin, cheie)) return;
    if (unelte.doarSimuleaza) {
      /* Tinut minte doar in memoria rularii, ca acelasi e-mail sa nu fie numarat de doua ori. */
      urma.noteaza(urma.randNou(userId, magazin, cheie));
      deTrimis[e.key] = (deTrimis[e.key] ?? 0) + 1;
      return;
    }
    if (await revendicaTrimiterea(userId, magazin, cheie) && await trimite(catre, e)) sent++;
  }

  // ── Fetch all users with auth data (windowed, vezi nota de la allSent) ────
  const profiles = await fetchAllRowsStrict("cron.emailAutomations.profiles", (f, t) =>
    admin
      .from("users_profile")
      .select("id, full_name, onboarding_step, onboarding_completed, created_at")
      .order("id").range(f, t));

  const authList = unelte.utilizatori;
  const authMap = new Map(authList.map(u => [u.id, u]));

  // ── Fetch businesses + product counts + order counts ───────────────────────
  const businesses = await fetchAllRowsStrict("cron.emailAutomations.businesses", (f, t) =>
    admin.from("businesses").select("id, user_id, slug, business_name, created_at, suspended_until").order("id").range(f, t));
  /*
   * TOATE magazinele fiecarui om, de la cel mai vechi (etapa E4). Pana atunci cronul tinea UN magazin de om
   * (`new Map(...)` pe `user_id`: ultimul din lista castiga), deci al doilea magazin nu primea niciun e-mail.
   */
  const magazinePe = new Map<string, typeof businesses>();
  for (const b of [...businesses].sort((x, y) => x.created_at.localeCompare(y.created_at))) {
    magazinePe.set(b.user_id, [...(magazinePe.get(b.user_id) ?? []), b]);
  }

  /*
   * Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md), nu al contului: fiecare magazin se
   * judeca dupa abonamentul lui.
   *
   * O citire cazuta opreste rularea, ca la numaratorile de mai jos: cu „nu stiu”, toata lumea ar arata „fara
   * abonament” si ar primi e-mailurile de reactivare. Urmatoarea ora reia de unde a ramas.
   */
  const abonamente = await abonamenteleMagazinelor(admin, businesses.map(b => b.id));
  if (abonamente.necitite) {
    console.error("[cron.emailAutomations] abonamentele nu s-au putut citi");
    return { ok: false, motiv: "abonamente" };
  }

  /*
   * Cate produse si cate comenzi are fiecare magazin, NUMARATE IN BAZA.
   *
   * Se citeau TOATE randurile de produse si TOATE cele de comenzi, cate o
   * coloana, doar ca sa fie numarate aici. Masurat: 5.862 de randuri de produse
   * in SASE dus-intorsuri secventiale (fereastra PostgREST e de 1000) plus inca
   * unul pentru comenzi, la fiecare ora, pentru doua numere pe magazin. Acum e un
   * singur apel care intoarce ~3,5 kB.
   *
   * Semantica e IDENTICA (toate randurile, fara filtru pe `is_active` sau pe
   * starea comenzii), verificata pe productie grup cu grup: 49 din 49 si 18 din
   * 18, zero nepotriviri. Conteaza fiindca de numerele astea atarna cine primeste
   * „nu ai niciun produs" si „nu ai nicio comanda".
   *
   * RPC-ul intoarce `jsonb`, un singur rand, si nu `setof`: `db-max-rows` taie si
   * rezultatele procedurilor, deci un `setof` ar fi facut magazinul numarul 1001
   * sa para cu zero produse, adica exact emailul gresit, trimis automat.
   */
  const { data: numarRaw, error: eNumar } = await admin.rpc("numar_produse_si_comenzi");
  if (eNumar) {
    // Fara numere, automatiile „nu ai produse"/„nu ai comenzi" ar suna la toata
    // lumea. Se opreste rularea; urmatoarea ora reia de unde a ramas, fiindca
    // dedup-ul e in `email_automations`, nu in memoria rularii.
    console.error("[cron.emailAutomations] numaratorile au esuat:", eNumar.message);
    return { ok: false, motiv: "numaratori" };
  }
  const numar = (numarRaw ?? {}) as { produse?: Record<string, number>; comenzi?: Record<string, number> };
  const prodCountMap: Record<string, number> = numar.produse ?? {};
  const orderCountMap: Record<string, number> = numar.comenzi ?? {};

  // ── Process each user ──────────────────────────────────────────────────────
  for (const profile of profiles) {
    const auth = authMap.get(profile.id);
    if (!auth?.email) continue;

    const email = auth.email;
    const name = profile.full_name ?? "";
    const createdAt = new Date(profile.created_at);
    const magazineleLui = magazinePe.get(profile.id) ?? [];
    const lastSignIn = auth.last_sign_in_at ? new Date(auth.last_sign_in_at) : null;

    // Skip admins
    if (auth.app_metadata?.role === "admin") continue;

    // ── A. ONBOARDING ABANDONAT (fara magazin) ────────────────────────────
    if (!profile.onboarding_completed && magazineleLui.length === 0) {
      const hoursOld = hoursBetween(createdAt, now);
      const daysOld = daysBetween(createdAt, now);

      // A1: +2 ore, nu a inceput onboarding
      if (hoursOld >= 2 && profile.onboarding_step === "registered") {
        const e = emailOnboardingNotStarted(name);
        await trimiteOData(profile.id, null, email, e);
      }

      /*
        A2: +24 ore, oprit inainte de a avea magazin.

        ⚠ CONDITIA CEREA `"customize"`, o valoare care NU SE POATE SCRIE NICIODATA:
        `trackOnboardingStep` (auth.actions.ts:550) primeste doar `"details" | "plan"`,
        iar `stepOrder` de acolo n-are `customize`. Masurat in baza pe 01.09.2026:
        zero randuri cu valoarea aia, vreodata.

        ⚠ SI LIPSEA `"plan"`, care exista si e chiar pasul urmator. Masurat: 9
        oameni opriti la alegerea planului fara magazin, toti mai vechi de 24 de
        ore, niciunul n-a primit ghiontul asta, fata de 19 din 19 la `details`.
        (Ceilalti 98 opriti la `plan` AU magazin, deci merg pe cealalta cale de
        cod si nu-i priveste ramura asta.)

        Ei primeau A3 la trei zile si A4 la sapte; pierdut era doar cel de la 24h,
        adica exact cel de la care se intorc cei mai multi.
      */
      /* ⚠ `aspect` e pasul nou din 27.09.2026 (intre date si plan): fara el, cine se oprea acolo n-ar fi primit ghiontul. */
      const pasOprit = profile.onboarding_step === "details" || profile.onboarding_step === "aspect" || profile.onboarding_step === "plan"
        ? profile.onboarding_step
        : null;
      if (hoursOld >= 24 && pasOprit) {
        const e = emailOnboardingStuck(name, pasOprit);
        await trimiteOData(profile.id, null, email, e);
      }

      // A3: +3 zile
      if (daysOld >= 3) {
        const e = emailOnboardingHelp(name);
        await trimiteOData(profile.id, null, email, e);
      }

      // A4: +7 zile
      if (daysOld >= 7) {
        const e = emailOnboardingLastChance(name);
        await trimiteOData(profile.id, null, email, e);
      }

      continue; // Skip other checks for users without business
    }

    /* Fiecare magazin al omului, pe rand: e-mailurile de mai jos sunt despre UN magazin si se trimit o data pe magazin. */
    for (const biz of magazineleLui) {

      const bizCreatedAt = new Date(biz.created_at);
      const bizDaysOld = daysBetween(bizCreatedAt, now);
      const productCount = prodCountMap[biz.id] ?? 0;
      const orderCount = orderCountMap[biz.id] ?? 0;

      // ── F. MAGAZIN OPRIT (gratie expirata dupa plata esuata) ─────────────
      // Abonament platit anulat de Stripe → suspended_until = start + 15 zile.
      // Cand a trecut, magazinul devine invizibil public: anuntam userul o
      // singura data per ciclu (cheie versionata pe suspended_until, care se
      // schimba la fiecare noua suspendare, deci re-notifica daca lapseaza iar).
      if (biz.suspended_until && new Date(biz.suspended_until) < now) {
        const offlineKey = `store_offline:${biz.suspended_until}`;
        await trimiteOData(profile.id, biz.id, email, emailStoreOffline(name, biz.business_name, biz.id), offlineKey);
      }

      // ── B. TRIAL ACTIV ───────────────────────────────────────────────────
      const abonament = abonamente.deLa(biz.id);
      if (abonament.plan === "free" && abonament.plan_expires_at) {
        const expiresAt = new Date(abonament.plan_expires_at);
        const daysUntilExpiry = (expiresAt.getTime() - now.getTime()) / 86400000;
        const daysSinceExpiry = (now.getTime() - expiresAt.getTime()) / 86400000;

        // B5: +3 zile dupa creare magazin
        if (bizDaysOld >= 3 && daysUntilExpiry > 3) {
          const e = emailTrialTips(name, biz.slug, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // B6: 0 produse, +2 zile
        if (productCount === 0 && bizDaysOld >= 2) {
          const e = emailNoProducts(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // B7: Are produse, 0 comenzi, +5 zile
        if (productCount > 0 && orderCount === 0 && bizDaysOld >= 5) {
          const e = emailNoOrders(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // B8: Trial expira in 3 zile
        if (daysUntilExpiry <= 3 && daysUntilExpiry > 1) {
          const e = emailTrialExpires3d(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // B9: Trial expira maine
        if (daysUntilExpiry <= 1 && daysUntilExpiry > 0) {
          const e = emailTrialExpires1d(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // B10: Trial expirat (ziua 0)
        if (daysSinceExpiry >= 0 && daysSinceExpiry < 1) {
          const e = emailTrialExpired(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // E17: +3 zile dupa expirare
        if (daysSinceExpiry >= 3) {
          const e = emailReactivate3d(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }

        // E18: +7 zile dupa expirare
        if (daysSinceExpiry >= 7) {
          const e = emailReactivate7d(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e);
        }
      }

      // ── C. RETENTIE (plan platit sau free activ) ─────────────────────────
      // Despre OM, nu despre magazin („n-ai mai intrat de o saptamana”): urma e pe CONT, deci un om cu doua magazine
      // il primeste o data, cu numele primului magazin platit.
      if (lastSignIn && abonament.plan !== "free") {
        const inactiveDays = daysBetween(lastSignIn, now);

        // C11: 7 zile inactivitate
        if (inactiveDays >= 7 && inactiveDays < 14) {
          const e = emailInactive7d(name, biz.business_name);
          await trimiteOData(profile.id, null, email, e);
        }

        // C12: 14 zile inactivitate
        if (inactiveDays >= 14) {
          const e = emailInactive14d(name, biz.business_name);
          await trimiteOData(profile.id, null, email, e);
        }
      }

      // ── D. MILESTONES ────────────────────────────────────────────────────
      if (orderCount >= 1) {
        // D15: 10 comenzi
        if (orderCount >= 10) {
          const e10 = emailMilestone10(name, biz.business_name, biz.id);
          await trimiteOData(profile.id, biz.id, email, e10);
        }
        // D16: 50 comenzi
        if (orderCount >= 50) {
          const e50 = emailMilestone(name, biz.business_name, 50, biz.id);
          await trimiteOData(profile.id, biz.id, email, e50);
        }
        // D16: 100 comenzi
        if (orderCount >= 100) {
          const e100 = emailMilestone(name, biz.business_name, 100, biz.id);
          await trimiteOData(profile.id, biz.id, email, e100);
        }
      }
    }
  }

  // ── D14: Prima comanda (check recent orders) ──────────────────────────────
  // This checks orders placed in the last 2 hours
  const twoHoursAgo = new Date(now.getTime() - 2 * 3600000).toISOString();
  const recentOrders = await fetchAllRowsStrict("cron.emailAutomations.recentOrders", (f, t) =>
    admin
      .from("orders")
      .select("id, business_id, order_number, customer_name, total, created_at")
      .gte("created_at", twoHoursAgo)
      .order("id").range(f, t));

  for (const order of recentOrders) {
    const biz = businesses.find(b => b.id === order.business_id);
    if (!biz) continue;
    const profile = profiles.find(p => p.id === biz.user_id);
    if (!profile) continue;
    const auth = authMap.get(profile.id);
    if (!auth?.email) continue;

    // Check if this is their first order ever
    const totalOrders = orderCountMap[biz.id] ?? 0;
    if (totalOrders === 1) {
      const e = emailFirstOrder(profile.full_name ?? "", biz.business_name, order.order_number, order.customer_name, order.total, biz.id);
      await trimiteOData(profile.id, biz.id, auth.email, e);
    }
  }

  console.log(`[email-automations] Processed ${profiles.length} users, sent ${sent} emails`);
  if (unelte.doarSimuleaza) return { ok: true, procesati: profiles.length, trimise: 0, deTrimis };
  return { ok: true, procesati: profiles.length, trimise: sent };
}
