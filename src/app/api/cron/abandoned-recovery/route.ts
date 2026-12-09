import { NextRequest, NextResponse } from "next/server";
import { motivulSuprimarii, type RandSuprimare } from "@/lib/abandoned/suprimare";
import { furnizorulAles, furnizoriSms } from "@/lib/abandoned/furnizori-sms";
import { fapteleCosului, fapteleMagazinului, nevoiDeIstoric } from "@/lib/abandoned/dosar";
import { refuzulRegulilor } from "@/lib/abandoned/reguli";
import { COLOANELE_STARII, doarFolosibile } from "@/lib/discounts/stare";
import { logError } from "@/lib/error-logger";
import { pragulComenzilor } from "@/app/api/cron/curata-fisiere/reguli";
import { verificaCron } from "@/lib/cron-auth";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { sendAbandonedCartRecovery } from "@/lib/email";
import { getStoreEmailSender } from "@/lib/email/sender";
import { type SmsoConfig } from "@/lib/smso";
import { trimiteSiLasaUrma } from "@/lib/smso-urma";
import { sendNoticeAbandonedSms } from "@/lib/notice-notify";
import type { NoticeConfig } from "@/lib/notice";
import { storeBaseUrl, PLATFORM_ORIGIN } from "@/lib/seo";
import { isPremiumPlan } from "@/lib/plans";
import {
  readAutomationConfig, isQuietHour, buildRecoverUrl, defaultRecoverySms, interpolateRecoveryMessage,
  ABANDON_MINUTES, cosRecuperabil, type AbandonedCartItem,
} from "@/lib/abandoned-cart";
import { urlDezabonare } from "@/lib/recovery-unsubscribe";
import { abonamenteleMagazinelor } from "@/lib/abonament/magazin";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): cron: lucru pe loturi, cat plafonul platformei. */
export const maxDuration = 300;

type Admin = SupabaseClient<Database>;

function verifyCron(req: NextRequest): boolean {
  // Vezi src/lib/cron-auth.ts: varianta de dinainte trecea cand CRON_SECRET
  // lipsea din mediu (undefined === undefined).
  return verificaCron(req);
}

// Advance a cart's automation pointer; record the send when a channel fired.
/**
 * Revendica pasul urmator al unui cos, prin compare-and-swap.
 *
 * ═══ SE REVENDICA INAINTE DE TRIMITERE, NU DUPA ═══
 *
 * Pana acum se trimitea intai si se avansa pe urma, iar rezultatul scrierii nici
 * nu se verifica. Doua defecte dintr-o data:
 *
 *   * scrierea pica -> pasul ramane pe loc -> la urmatoarea rulare (15 minute)
 *     ACELASI email pleaca din nou, si tot asa;
 *   * doua rulari care se suprapun apuca amandoua acelasi cos inainte ca vreuna
 *     sa-l avanseze, si clientul primeste mesajul de doua ori.
 *
 * Inversat, cel mai rau caz devine un email de marketing PIERDUT — mult mai ieftin
 * decat unul trimis de doua ori unui om care abia si-a abandonat cosul.
 *
 * `.eq("automation_step", pasCurent)` e chiar compare-and-swap-ul: daca alt
 * lucrator a luat cosul intre timp, nu se potriveste niciun rand si primim
 * `false`. Fara lease, fara tabela noua, o singura instructiune.
 */
async function revendicaPasul(
  admin: Admin, cartId: string,
  cart: { automation_step: number },
  now: Date,
): Promise<boolean> {
  const pasCurent = cart.automation_step ?? 0;
  const { data, error } = await admin
    .from("abandoned_carts")
    .update({
      automation_step: pasCurent + 1,
      last_recovery_at: now.toISOString(),
      updated_at: now.toISOString(),
    } as never)
    .eq("id", cartId)
    .eq("automation_step", pasCurent)
    .select("id");
  if (error) {
    // Nu stim daca am luat pasul, deci NU trimitem: la indoiala, tacere.
    console.error("[abandoned-recovery] revendicarea pasului a esuat:", cartId, error.message);
    return false;
  }
  return (data ?? []).length > 0;
}

/** Marcheaza CE s-a trimis, dupa ce chiar a plecat. Pasul e deja revendicat. */
async function marcheazaTrimis(
  admin: Admin, cartId: string,
  cart: { recovery_count: number }, now: Date, channel: "email" | "sms",
  urma?: { businessId: string; pas: number; mesajId: string },
): Promise<void> {
  /*
   * ⚠ Randul din `recovery_sends` NU e apararea de aici - apararea e
   * compare-and-swap-ul de pe `automation_step`, care se face inaintea
   * trimiterii. Randul e JURNALUL: cine, pe ce canal, la ce pas. Fara el, tot
   * ce ramane in urma unei automatizari sunt doua date si un contor, din care
   * nu se poate spune ce mesaj anume a plecat.
   *
   * ⚠ Se scrie cu `pas:<n>` drept cheie, deci daca vreodata se pierde
   * compare-and-swap-ul, indexul unic prinde a doua incercare a aceluiasi pas.
   */
  if (urma) {
    const { error } = await admin.from("recovery_sends").insert({
      /* ⚠ Acelasi id care a intrat in link, ca deschiderea sa gaseasca randul. */
      id: urma.mesajId,
      business_id: urma.businessId, cart_id: cartId, canal: channel,
      sursa: "automatizare", cheie: `pas:${urma.pas}`, pas: urma.pas, confirmat: true,
    } as never);
    /* Jurnalul care nu se scrie nu are voie sa opreasca nimic: mesajul a plecat deja. */
    if (error) console.error("[abandoned-recovery] jurnalul trimiterii a esuat:", cartId, error.message);
  }

  const patch: Record<string, unknown> = { recovery_count: (cart.recovery_count ?? 0) + 1 };
  if (channel === "email") patch.recovery_email_sent_at = now.toISOString();
  else patch.recovery_sms_sent_at = now.toISOString();
  const { error } = await admin.from("abandoned_carts").update(patch as never).eq("id", cartId);
  if (error) {
    // Contorul ramane in urma, dar pasul e avansat, deci NU se retrimite nimic.
    // Se vede in loguri fiindca raportarea catre comerciant iese mai mica.
    console.error("[abandoned-recovery] marcarea trimiterii a esuat:", cartId, error.message);
  }
}

export async function GET(req: NextRequest) {
  if (!verifyCron(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const now = new Date();
  const nowHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", hour: "2-digit", hour12: false }).format(now),
  );
  const thresholdIso = new Date(now.getTime() - ABANDON_MINUTES * 60_000).toISOString();
  /*
   * ═══ ⚠ SI O MARGINE DE JOS, NU DOAR UNA DE SUS ═══
   *
   * Pana acum se cerea doar „mai vechi de o ora". Deci automatizarea trimitea si pe cosuri de sapte
   * luni: email, si la magazinele cu SMS pornit un mesaj PLATIT. Clientul apasa, iar la capat
   * `getRecoverableCart` refuza cosul (e chiar fereastra dupa care cronul de fisiere sterge pozele
   * lui), vitrina scoate parametrul din adresa si il lasa pe prima pagina fara nicio explicatie.
   *
   * Comerciantul platea, asadar, ca sa-si trimita clientul intr-un zid.
   *
   * ⚠ ACELASI PRAG CA LINKUL SI CA TRIMITEREA DE MANA, dintr-o singura sursa: trei numere care se
   * apropie ar fi lasat exact fereastra pe care o inchidem aici.
   */
  const pragRecuperare = pragulComenzilor(now).toISOString();
  let sent = 0;

  // Stores opted in + with automation enabled. Windowed — un query simplu e
  // taiat silentios la 1000 de randuri (cap PostgREST).
  const settingsRows: { business_id: string; abandoned_cart_automation: unknown; smso_config: unknown; notice_config: unknown }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin
      .from("store_settings")
      .select("business_id, abandoned_cart_automation, smso_config, notice_config")
      .eq("abandoned_cart_enabled", true)
      .order("business_id")
      .range(from, from + 999);
    settingsRows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const active = settingsRows
    .map((s) => ({
      businessId: s.business_id,
      automation: readAutomationConfig(s.abandoned_cart_automation),
      smso: s.smso_config as SmsoConfig | null,
      notice: s.notice_config as NoticeConfig | null,
    }))
    .filter((s) => s.automation.enabled && s.automation.steps.length > 0);

  if (active.length === 0) return NextResponse.json({ ok: true, sent: 0 });

  // Lookup-urile pe .in() merg in chunk-uri de 500 de id-uri: o lista mai mare
  // depaseste limita de URL si raspunsul oricum se taie la 1000 de randuri.
  const bizIds = active.map((a) => a.businessId);
  const businesses: { id: string; user_id: string; slug: string; custom_domain: string | null; store_name: string | null; business_name: string; primary_color: string | null }[] = [];
  for (let i = 0; i < bizIds.length; i += 500) {
    const { data } = await admin
      .from("businesses").select("id, user_id, slug, custom_domain, store_name, business_name, primary_color").in("id", bizIds.slice(i, i + 500));
    businesses.push(...(data ?? []));
  }
  const bizMap = new Map(businesses.map((b) => [b.id, b]));

  // Automations are a Premium feature: skip stores that aren't on Premium/Ultra.
  // Planul e al MAGAZINULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md), nu al proprietarului: cu doua magazine,
  // doar cel pe Premium trimite. O citire cazuta da `free` la toate, deci nu pleaca nimic (ca inainte).
  const abonamente = await abonamenteleMagazinelor(admin, businesses.map((b) => b.id));

  /*
   * ═══ DEZABONARILE: O CITIRE PICATA OPRESTE TOT ═══
   *
   * `const { data } = ...` fara `error`: la o interogare picata iesea o lista
   * GOALA, iar `optoutSet` gol inseamna „nimeni nu s-a dezabonat". Adica exact
   * oamenii care ceruse sa nu mai fie contactati primeau email.
   *
   * Asta nu e o scapare tehnica ca celelalte — e o promisiune incalcata, si una
   * pe care legea o ia in serios. Deci aici nu se degradeaza nimic: daca nu putem
   * citi dezabonarile, cronul se opreste si nu pleaca NICIUN mesaj. Se reia peste
   * un sfert de ora.
   */
  const optouts: ({ business_id: string } & RandSuprimare)[] = [];
  for (let i = 0; i < bizIds.length; i += 500) {
    const chunk = bizIds.slice(i, i + 500);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin
        .from("recovery_optout").select("business_id, email, phone, motiv").in("business_id", chunk)
        .order("business_id").order("id").range(from, from + 999);
      if (error) {
        await logError({
          action: "abandoned-recovery",
          message: `Lista de dezabonari nu s-a putut citi; NU s-a trimis nimic: ${error.message}`,
          severity: "critical",
        });
        return NextResponse.json({ ok: false, error: "optout indisponibil" }, { status: 503 });
      }
      optouts.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
  }
  /*
    ⚠ SE STRANG PE MAGAZIN, nu intr-o singura multime de chei de email.
    Suprimarea are acum si TELEFON, deci potrivirea nu mai e o simpla cheie:
    un cos e oprit daca ORICARE dintre cele doua contacte ale lui e in lista.
    Regula sta in `motivulSuprimarii`, aceeasi pe care o cheama si trimiterea
    de mana din panou - ca sa nu existe iar doua raspunsuri la aceeasi intrebare.
  */
  const suprimatePeMagazin = new Map<string, RandSuprimare[]>();
  for (const o of optouts) {
    const lista = suprimatePeMagazin.get(o.business_id) ?? [];
    lista.push({ email: o.email, phone: o.phone, motiv: o.motiv });
    suprimatePeMagazin.set(o.business_id, lista);
  }

  for (const store of active) {
    const biz = bizMap.get(store.businessId);
    if (!biz) continue;
    if (!isPremiumPlan(abonamente.deLa(biz.id).plan)) continue; // Premium-only
    const storeUrl = storeBaseUrl({ slug: biz.slug, custom_domain: biz.custom_domain });
    const storeName = biz.store_name ?? biz.business_name;
    const smsoReady = !!(store.smso?.enabled && store.smso.api_key && store.smso.sender_id);
    const noticeReady = !!(store.notice?.enabled && store.notice.api_token && store.notice.abandoned?.enabled);

    /*
     * ⚠ O DATA PE MAGAZIN, nu o data pe cos. Cinci dintre fapte sunt despre
     * intregul magazin (cate SMS-uri luna asta, cate mesaje azi, cate
     * dezabonari), iar bucla de mai jos trece prin sute de cosuri: citite pe
     * fiecare, ar fi fost sute de interogari identice, si cifra s-ar fi
     * schimbat pe parcursul aceleiasi rulari.
     */
    const fapte = await fapteleMagazinului(admin, store.businessId, now);

    /*
     * ⚠⚠ CODUL SE RECITESTE LA TRIMITERE, nu se crede pasul.
     *
     * `step.discount_code` e un SIR salvat in configuratia automatizarii, in
     * ziua in care comerciantul a asezat pasul. De atunci codul poate sa fi
     * expirat, sa fi fost stins, sa-si fi atins plafonul — sau, de azi, sa fie
     * inca PROGRAMAT pentru o data viitoare. Pana acum nimic nu se uita inapoi:
     * sirul pleca in email oricum.
     *
     * Ce se intampla apoi e tacut de doua ori: cumparatorul da clic pe linkul
     * de recuperare, auto-aplicarea din vitrina cheama `validateDiscount`,
     * primeste `ESEC_CUPON` si pune cuponul pe `null` FARA sa arate vreun
     * mesaj. Omul plateste intreg dupa ce i s-a promis o reducere in scris.
     *
     * ⚠ O interogare pe magazin, nu pe cos: cel mai mare magazin masurat are
     * cinci coduri.
     *
     * ⚠ Fara codurile generate de theMarketer (18.11.2026): pot fi MII, iar peste
     * plafonul de o mie de randuri codul pasului ar fi lipsit din multime si ar fi
     * plecat emailul fara el. Niciunul nu poate fi codul unui pas: alegerea din
     * panou nu le arata.
     */
    const { data: coduriMagazin } = await admin
      .from("discounts")
      .select(`code, ${COLOANELE_STARII}`)
      .eq("business_id", store.businessId)
      .eq("is_active", true)
      .is("generat_de", null);
    const coduriBune = new Set(doarFolosibile(coduriMagazin).map((d) => d.code.toUpperCase()));

    const { data: carts, error: eCarts } = await admin
      .from("abandoned_carts")
      .select("id, customer_name, email, phone, items, subtotal, created_at, automation_step, recovery_count, last_recovery_at")
      .eq("business_id", store.businessId)
      .eq("status", "open")
      /* ⚠ Cosurile ignorate raman in cifre, dar nu mai primesc niciun mesaj. */
      .is("ignorat_la", null)
      .lt("last_activity_at", thresholdIso)
      .gte("last_activity_at", pragRecuperare)
      .limit(500);
      if (eCarts) {
        // Magazinul asta se sare, dar SE SPUNE: altfel un magazin cu o citire
        // picata n-ar mai trimite niciodata nimic si nimeni n-ar sti de ce.
        await logError({ action: "abandoned-recovery", message: `cosurile nu s-au putut citi: ${eCarts.message}`, businessId: store.businessId, severity: "critical" });
        continue;
      }

    for (const cart of carts ?? []) {
      const step = store.automation.steps[cart.automation_step];
      if (!step) continue; // sequence finished

      const hoursOld = (now.getTime() - new Date(cart.created_at).getTime()) / 3_600_000;
      if (hoursOld < step.delay_hours) continue;
      // Anti-spam: never send two automation messages within an hour of each other
      // (matters when automation is enabled on already-old carts that catch up).
      if (cart.last_recovery_at && now.getTime() - new Date(cart.last_recovery_at).getTime() < 3_600_000) continue;

      /*
       * Pregatirile IEFTINE ale canalului stau inaintea drumului la catalog: un cos
       * fara adresa, fara telefon sau prins de orele linistite se sare oricum, si
       * n-are de ce sa coste o interogare la fiecare rulare. Ce urmeaza dupa ele e
       * comun amandurora.
       */
      const optedOut = motivulSuprimarii(suprimatePeMagazin.get(store.businessId) ?? [], cart) !== null;
      const canal = step.channel === "email"
        ? (cart.email && !optedOut ? ({ fel: "email", email: cart.email } as const) : null)
        : (cart.phone && (smsoReady || noticeReady) ? ({ fel: "sms", phone: cart.phone } as const) : null);
      if (!canal) { await revendicaPasul(admin, cart.id, cart, now); continue; }
      // Orele linistite AMANA SMS-ul fara sa revendice pasul: se reia mai tarziu.
      if (canal.fel === "sms" && isQuietHour(store.automation.quiet_hours, nowHour)) continue;

      /*
       * ⚠ COSUL PROASPAT SE SOCOTESTE O SINGURA DATA, PENTRU AMANDOUA CANALELE.
       *
       * Preturile din `cart.items` sunt cele inghetate in localStorage la captura.
       * Mesajul e semnat de magazin, deci nu are voie sa republice un pret pe care
       * magazinul nu-l mai onoreaza: se repretuiesc din catalog, prin acelasi calcul
       * ca linkul de recuperare.
       *
       * ⚠ Si mai ales: pana acum poarta traia DOAR pe ramura de email, iar SMS-ul
       * pleca de-a dreptul cu `recoverUrl`. La un produs care cere personalizare
       * (fototapetul la lei/m2) butonul de cos e ascuns, deci singurul drum de
       * cumparare e formularul de comanda — si tot el captureaza cosul abandonat, cu
       * o singura linie: exact linia pe care `liniiRecuperabile` o arunca. Adica
       * TOATE SMS-urile de recuperare pentru asemenea cosuri duceau garantat intr-un
       * cos gol: vitrina iese pe `items.length === 0` inainte de `restoreCart` si
       * sterge si parametrul `recover` din adresa, deci omul ajunge pe prima pagina
       * fara cos si fara nicio explicatie — dupa un SMS PLATIT. Pe rand se scria
       * totusi `recovery_sms_sent_at` si `recovery_count + 1`, deci si raportul de
       * recuperari iesea umflat.
       *
       * Fara nicio linie ramasa se revendica pasul si se trece mai departe: secventa
       * avanseaza FARA sa numere o trimitere si fara sa se blocheze pe cosul asta la
       * fiecare rulare.
       */
      const proaspat = await cosRecuperabil(admin, store.businessId, (Array.isArray(cart.items) ? cart.items : []) as unknown as AbandonedCartItem[]);
      if (proaspat.items.length === 0) { await revendicaPasul(admin, cart.id, cart, now); continue; }

      /*
       * ═══ ⚠ PRAGUL COMERCIANTULUI SE JUDECA PE VALOAREA AUTORITARA ═══
       *
       * Statea mai sus, inaintea drumului la catalog, si se uita la `cart.subtotal`. Doua lucruri
       * rele intr-unul singur:
       *
       *   1. `cart.subtotal` il socoteste `trackAbandonedCart` din preturile trimise de BROWSER,
       *      iar aceea e o actiune publica. Cine vrea sa primeasca mesajele isi declara ce suma
       *      pofteste; cine nu vrea, isi declara zero.
       *
       *   2. Chiar cinstit fiind, numarul era gresit pentru produsele personalizate: cosul salva
       *      pretul de CATALOG, deci un fototapet de 910 lei intra in baza cu 89. Cu pragul pus la
       *      300, mesajul nu pleca niciodata, si comerciantul nu avea cum sa afle de ce tocmai
       *      comenzile lui mari nu se recuperau.
       *
       * `proaspat.total` e repretuit din catalog cu aceeasi socoteala ca linkul de recuperare, deci
       * e chiar suma pe care omul ar plati-o daca s-ar intoarce. Aia e valoarea despre care
       * comerciantul a spus „peste 300 de lei".
       *
       * ⚠ COSTA O INTEROGARE IN PLUS pentru cosurile care oricum n-ar fi trecut pragul. Se plateste
       * dinadins: singura alternativa ieftina era sa credem browserul.
       */
      /*
       * ⚠⚠ TOATE REGULILE INTR-O SINGURA HOTARARE. Aici statea doar pragul de
       * valoare; de pe 21.09.2026 sunt vreo doisprezece (cine primeste, cand,
       * si pana la ce plafon), iar imprastiate prin `if`-uri pe fiecare drum
       * ar fi ajuns sa nu se mai potriveasca intre ele: un cos oprit de cron ar
       * fi putut pleca din panou, si nimeni n-ar fi stiut de ce.
       *
       * ⚠ VALOAREA E `proaspat.total`, REPRETUITA DIN CATALOG, nu `subtotal`-ul
       * salvat de browser. Vezi mai sus de ce - e chiar suma pe care omul ar
       * plati-o daca s-ar intoarce.
       */
      const dosar = await fapteleCosului(
        admin,
        store.businessId,
        { ...cart, subtotal: proaspat.total, items: cart.items },
        canal.fel === "email" ? "email" : "sms",
        fapte,
        nevoiDeIstoric(store.automation),
        now,
      );
      const refuz = refuzulRegulilor(store.automation, dosar);
      if (refuz) {
        /*
         * ⚠ SE SPUNE DE CE, chiar si in loguri: un cron care sare tacut sute de
         * cosuri arata identic cu unul care merge. La plafoane si la pragul de
         * dezabonare se si opreste tot magazinul, deci trebuie sa se vada.
         */
        if (refuz.cheie === "plafon-sms" || refuz.cheie === "plafon-zilnic" || refuz.cheie === "prag-dezabonare") {
          console.warn(`[abandoned-recovery] ${store.businessId}: ${refuz.motiv}`);
        }
        continue;
      }

      // Pasul se ia INAINTE de trimitere. Daca alt lucrator l-a luat deja, se sare:
      // asa nu poate pleca acelasi mesaj de doua ori.
      if (!(await revendicaPasul(admin, cart.id, cart, now))) continue;

      /*
       * ⚠ Randul de jurnal se scrie ABIA DUPA trimitere (vezi `marcheazaTrimis`),
       * fiindca apararea automatizarilor e compare-and-swap-ul de pe pas, nu el.
       * Deci cheia mesajului nu exista inca in clipa cand se face linkul: se
       * face AICI, si se duce in amandoua locurile.
       */
      const mesajId = crypto.randomUUID();

      /*
       * ⚠ UN COD CARE NU MERGE NU PLEACA, DAR MESAJUL PLEACA.
       *
       * Oprita toata trimiterea, un cod expirat ar fi taiat in tacere
       * recuperarea intregului magazin. Asa, cumparatorul primeste emailul lui
       * si linkul catre cos, doar fara promisiunea care n-ar fi fost tinuta.
       *
       * ⚠ SE SPUNE IN JURNAL, altfel comerciantul ar fi crezut ca trimite
       * reduceri saptamani la rand, fara sa le trimita.
       */
      const codulPasului = step.discount_code?.trim() || null;
      const codDeTrimis = codulPasului && coduriBune.has(codulPasului.toUpperCase()) ? codulPasului : null;
      if (codulPasului && !codDeTrimis) {
        console.warn(`[abandoned-recovery] ${store.businessId}: codul „${codulPasului}” nu se poate folosi acum (oprit, expirat, epuizat sau inca programat) — mesajul pleaca fara el`);
      }

      const recoverUrl = buildRecoverUrl(storeUrl, cart.id, codDeTrimis, mesajId);

      if (canal.fel === "email") {
        try {
          const emailSender = await getStoreEmailSender(admin, store.businessId);
          await sendAbandonedCartRecovery(canal.email, {
            storeName,
            recoverUrl,
            customerName: cart.customer_name,
            items: proaspat.items,
            total: proaspat.total,
            /* ⚠ Vezi `preturiSigure`: o linie cazuta pe catalog nu are voie sa devina promisiune. */
            preturiSigure: proaspat.sigur,
            color: biz.primary_color ?? "#07c527",
            message: step.message ? interpolateRecoveryMessage(step.message, { name: cart.customer_name, store: storeName }) : undefined,
            discountCode: codDeTrimis ?? undefined,
            unsubscribeUrl: urlDezabonare(PLATFORM_ORIGIN, store.businessId, canal.email),
          }, emailSender);
          await marcheazaTrimis(admin, cart.id, cart, now, "email", { businessId: store.businessId, pas: cart.automation_step, mesajId });
          sent++;
        } catch {
          /*
           * Trimiterea a picat DUPA ce pasul a fost revendicat, deci mesajul asta
           * e pierdut si nu se reincearca. Aleg pierderea: alternativa —
           * intoarcerea pasului — ar face ca doua rulari suprapuse sa poata trimite
           * de doua ori, iar un email de marketing dublat unui om care abia si-a
           * abandonat cosul costa mai mult decat unul lipsa.
           */
        }
      } else {
        const body = step.message
          ? `${interpolateRecoveryMessage(step.message, { name: cart.customer_name, store: storeName })} ${recoverUrl}`
          : defaultRecoverySms({ name: cart.customer_name, storeName, url: recoverUrl, code: codDeTrimis });
        // Prefer notice.ro when enabled for abandoned carts, else SMSO.
        let smsOk = false;
        /*
         * ⚠ PE FURNIZORUL ALES IN PAS, nu pe primul dintr-un `if`. Pana pe
         * 21.09.2026 scria `if (noticeReady)`, deci cu amandoi pornite notice.ro
         * castiga mereu - si comerciantul care alesese SMSO n-avea de unde afla.
         *
         * ⚠ Cand alegerea nu mai e gata (chei expirate), pasul se SARE si se
         * spune in loguri; nu se trece tacit pe celalalt, unde ar plati la alt
         * furnizor si ar aparea alt expeditor in telefonul clientului.
         */
        const cine = furnizorulAles(furnizoriSms(store.smso, store.notice), step.furnizor);
        if ("eroare" in cine) {
          console.error("[abandoned-recovery] furnizor SMS indisponibil:", store.businessId, cine.eroare);
          continue;
        }
        if (cine.furnizor === "notice") {
          const r = await sendNoticeAbandonedSms(admin, store.notice, { businessId: store.businessId, phone: canal.phone, body });
          smsOk = r.success;
        } else {
          /* ⚠ Prin locul care lasa urma: altfel `responseToken` se pierde si nu se poate afla
             niciodata daca mesajul a AJUNS. Si tot el tine minte un `405`. */
          const res = await trimiteSiLasaUrma(admin, store.smso!.api_key, {
            businessId: store.businessId, phone: canal.phone, sender: store.smso!.sender_id,
            body, type: "marketing", motiv: "cos_abandonat",
          });
          smsOk = res.success;
        }
        if (smsOk) { await marcheazaTrimis(admin, cart.id, cart, now, "sms", { businessId: store.businessId, pas: cart.automation_step, mesajId }); sent++; }
      }
    }
  }

  console.log(`[abandoned-recovery] sent ${sent}`);
  return NextResponse.json({ ok: true, sent });
}
