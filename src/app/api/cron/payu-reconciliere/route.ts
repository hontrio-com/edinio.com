import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { citesteConfigPayu, type PayuConfig } from "@/lib/payu/config";
import { citesteComandaLaPayu } from "@/lib/payu/client";
import { STARI_DESCHISE_PAYU } from "@/lib/payu/stari";
import { aplicaStareaPayu, configPotrivita, inchidePlataDeschisaPayu, intoarsaToata, verificaRambursarilePayu, type RandPlata } from "@/lib/payu/server";

/**
 * Reconcilierea PayU: patru treceri. Fisa: `docs/plati/PAYU.md`.
 *
 * ═══ 1. O NOTIFICARE PIERDUTA NU LASA O PLATA DESCHISA PENTRU TOTDEAUNA ═══
 *
 * PayU reia notificarile 72 de ore, dar un „second key” gresit, o pana mai lunga sau o adresa blocata le pot
 * pierde pe toate. Platile deschise (NEW, PENDING, WAITING_FOR_CONFIRMATION) care n-au mai auzit nimic se
 * intreaba la PayU, iar raspunsul trece pe drumul notificarii, cu aceleasi garzi: platita -> comanda platita,
 * autorizata -> captura, plata in plus -> anulata la PayU. Un sfert de ora in prima zi, apoi la trei ore,
 * cel mult 15 zile (transferurile bancare raman PENDING zile intregi).
 *
 * ═══ 2. ⚠⚠ O COMANDA ANULATA NU LASA IN URMA O PAGINA DE PLATA DESCHISA ═══
 *
 * Legatura PayU traieste 24 de ore. Daca magazinul anuleaza comanda intre timp (din panou, din lot, sau
 * clientul din contul lui), omul ar putea plati o marfa care nu mai vine. Drumurile de anulare sunt multe;
 * trecerea asta le prinde pe toate: plata NEW / PENDING a unei comenzi anulate (sau sterse) se anuleaza la
 * PayU, o singura data.
 *
 * ═══ 3. O PLATA INCASATA NU RAMANE NEMARCATA DIN CAUZA NOASTRA ═══
 *
 * Starea „platita” se scrie inaintea marcarii comenzii. Daca baza cade intre ele si PayU nu mai repeta
 * notificarea, plata e incasata si comanda „neplatita”. Platile incasate in ultima saptamana ale caror
 * comenzi au ramas neplatite se intreaba din nou: regula se reia, cu aceleasi garzi.
 * Candidatele se aleg IN BAZA (`orders!inner` cu filtre), nu dintr-o lista a tuturor platilor incasate.
 *
 * ═══ 4. ⚠⚠ BANII CARE S-AU INTORS ═══
 *
 * Platile incasate prin PayU se intreaba despre rambursari (facute din panoul PayU, sau pornite din Edinio),
 * prin ACEEASI regula ca toti ceilalti procesatori (`lib/plati/banii-s-au-intors.ts`, chemata din
 * `verificaRambursarilePayu`). PayU trimite si notificari de rambursare; trecerea asta e plasa lor.
 *
 * ⚠⚠ TOATE PLATILE INCASATE, PE RAND, NU „CELE MAI NOI 300 DE COMENZI” (05.12.2026, ca la Viva). Lista veche pornea
 * de la cele mai noi 300 de comenzi platite prin PayU de pe TOATA platforma si lua numai plata de pe comanda. Doua
 * goluri: cu mai multe magazine active, o comanda iesea din paza in cateva zile; iar banii intorsi ai unei plati IN
 * PLUS ori NELEGATE de comanda nu se vedeau niciodata (masurat pe sandbox: plata in plus a comenzii #1365, rambursata
 * din panou, a ramas „de rambursat” in caseta comenzii). Acum fiecare plata incasata din ultimele 120 de zile sta la
 * rand dupa `interogata_la`, cea mai de demult intrebata intai: cu volumul scade doar ritmul (60 pe rulare), nu
 * acoperirea.
 *
 * ⚠ NIMIC NU RAMANE IN CAPUL RANDULUI. O plata care nu se poate intreba acum (magazin deconectat, alt punct de
 * vanzare) ori la care PayU n-a raspuns isi lasa locul: altfel 60 de asemenea plati ar opri plasa pentru toata lumea.
 * O plata din care s-au intors TOTI banii iese din rand de tot: nu mai are ce afla.
 *
 * ⚠ `interogata_la` E LOCUL DIN RAND, nu doar „cand am intrebat ultima oara”: `amana` il pune si in trecut (reia
 * curand), si in viitor (iese din rand). Il citesc numai cronurile.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUGET_MS = maxDuration * 1000 - 15_000;
const MAX_INTEROGARI = 60;
const MAX_INCHIDERI = 50;
const MAX_RAMBURSARI = 60;
/** Cat asteapta o plata deschisa notificarea, inainte sa fie intrebata (din nou). */
const LINISTE_PRIMA_ZI_MS = 15 * 60_000;
const LINISTE_APOI_MS = 3 * 3600_000;
/** Peste atat, o plata deschisa nu se mai intreaba: PayU o inchide oricum (transferurile, in 10-14 zile). */
const ZILE_INTEROGARI = 15;
/** O plata „creata” fara raspuns de la PayU mai veche de atat nu mai are cum sa fie platita. */
const CREATA_UITATA_MS = 2 * 3600_000;
const ZILE_PLATITE_NEMARCATE = 7;
/** Cat timp se pazeste o comanda platita pentru rambursari, si cat de des se intreaba fiecare. */
const ZILE_RAMBURSARE = 120;
const RAMBURSARI_LA_MS = 3 * 3600_000;
/** Dupa o intrebare la care PayU n-a raspuns: plata trece la coada randului si se reia peste atat, nu peste trei ore. */
const RAMBURSARI_REIA_MS = 20 * 60_000;
/**
 * Paza banilor intorsi incepe la o jumatate de ora de la pornirea platii. Mai devreme n-are ce afla, iar atingerea
 * randului (`interogata_la`) ar amana trecerea 3 tocmai la plata proaspata a unei comenzi ramase nemarcate.
 */
const RAMBURSARI_DUPA_MS = 30 * 60_000;

type CuComanda = RandPlata & {
  orders: { status: string | null; payment_status: string | null; payment_method: string | null; payu_order_id: string | null } | null;
};

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const termen = Date.now() + BUGET_MS;

  const [deschise, nemarcate] = await Promise.all([
    admin
      .from("payu_plati")
      .select("*, orders(status, payment_status, payment_method, payu_order_id)")
      .in("stare", [...STARI_DESCHISE_PAYU])
      .gte("created_at", new Date(Date.now() - ZILE_INTEROGARI * 86_400_000).toISOString())
      .order("updated_at", { ascending: true })
      .limit(500),
    /*
     * ⚠ NUMAI CANDIDATELE, ALESE IN BAZA (05.12.2026): plata incasata a unei comenzi PayU inca neplatite si neanulate.
     * Lista veche lua cele mai vechi 200 de plati incasate dupa `updated_at` si alegea in cod. Dar `updated_at` il
     * muta fiecare scriere (declansatorul `set_updated_at`), iar paza rambursarilor atinge fiecare plata incasata la
     * trei ore: toate ramaneau in fereastra, deci peste 200 de plati una nemarcata astepta la coada (ore, apoi zile,
     * cu volumul), iar fereastra de „sapte zile” nu se mai termina. Fereastra e acum dupa `created_at`: sapte zile
     * de la pornirea platii.
     */
    admin
      .from("payu_plati")
      .select("*, orders!inner(status, payment_status, payment_method, payu_order_id)")
      .eq("stare", "platita")
      .gte("created_at", new Date(Date.now() - ZILE_PLATITE_NEMARCATE * 86_400_000).toISOString())
      .eq("orders.payment_method", "payu")
      .not("orders.payment_status", "in", "(paid,refunded)")
      .neq("orders.status", "cancelled")
      .order("updated_at", { ascending: true })
      .limit(200),
  ]);
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: o baza cazuta n-are voie sa arate ca „nimic de facut”. */
  if (deschise.error || nemarcate.error) {
    await logError({
      action: "payu-reconciliere",
      message: `citirea platilor a esuat: ${(deschise.error ?? nemarcate.error)!.message}`,
      severity: "critical",
    });
    return NextResponse.json({ ok: false, error: "citire esuata" }, { status: 503 });
  }

  const configuri = new Map<string, PayuConfig | null>();
  const configul = async (businessId: string): Promise<PayuConfig | null | undefined> => {
    if (!configuri.has(businessId)) {
      const { data: st, error } = await admin.from("store_settings").select("payu_config").eq("business_id", businessId).maybeSingle();
      if (error) return undefined;
      configuri.set(businessId, st?.payu_config ? citesteConfigPayu(st.payu_config) : null);
    }
    return configuri.get(businessId);
  };

  let intrebate = 0;
  let uitate = 0;
  let inchise = 0;
  let nereusite = 0;
  let reluate = 0;
  let rambursariVazute = 0;
  let sarite = 0;

  const toateDeschise = (deschise.data ?? []) as CuComanda[];

  // ─── 2. Plati deschise ale comenzilor anulate sau sterse ────────────────────
  const deInchis = toateDeschise
    .filter((p) => (p.stare === "trimisa" || p.stare === "in_curs") && !p.anulare_ceruta_la && !!p.payu_order_id
      && (!p.order_id || p.orders?.status === "cancelled" || p.orders?.status === "refunded"))
    .slice(0, MAX_INCHIDERI);
  const inchiseAcum = new Set<string>();
  if (deInchis.length > 0) {
    const proprietari = await proprietariiMagazinelor(admin, deInchis.map((p) => p.business_id));
    for (const p of deInchis) {
      if (Date.now() > termen) { sarite++; continue; }
      const cfg = await configul(p.business_id);
      if (!cfg || !configPotrivita(cfg, p)) { sarite++; continue; }
      inchiseAcum.add(p.id);
      const r = await inchidePlataDeschisaPayu(admin, cfg, p);
      if (r.ok) { inchise++; continue; }
      nereusite++;
      await semnaleazaExpedierea(admin, {
        userId: proprietari.get(p.business_id) ?? null,
        businessId: p.business_id,
        orderId: p.order_id,
        orderNumber: p.order_number,
        tip: "plata",
        titlu: `Plata PayU a comenzii ${p.order_number} n-a putut fi oprită`,
        mesaj: `Comanda ${p.order_number} e anulată, dar plata ei PayU e încă deschisă și nu am putut-o anula automat: ${r.mesaj} `
          + "Anuleaz-o din panoul PayU, ca clientul să nu poată plăti o comandă anulată.",
        actiune: "payu-reconciliere",
        detalii: { plata: p.id, payu_order_id: p.payu_order_id, necunoscut: r.necunoscut },
      });
    }
  }

  // ─── 1. Plati deschise care n-au mai auzit nimic ───────────────────────────
  const deIntrebat: CuComanda[] = [];
  for (const p of toateDeschise) {
    if (inchiseAcum.has(p.id)) continue;
    const varsta = Date.now() - Date.parse(p.created_at);
    if (!p.payu_order_id) {
      /* Raspunsul de la pornire s-a pierdut si nicio notificare n-a venit: clientul n-a avut pagina de plata. */
      if (p.stare === "creata" && varsta > CREATA_UITATA_MS) {
        const { error } = await admin.from("payu_plati")
          .update({ stare: "eroare", motiv: "Răspunsul PayU de la pornire nu a ajuns; clientul nu a primit pagina de plată." })
          .eq("id", p.id).eq("stare", "creata").is("payu_order_id", null);
        if (!error) uitate++;
      }
      continue;
    }
    if (Date.now() - Date.parse(p.updated_at) > (varsta < 86_400_000 ? LINISTE_PRIMA_ZI_MS : LINISTE_APOI_MS)) deIntrebat.push(p);
  }
  // ─── 3. Plati incasate ale caror comenzi au ramas neplatite ────────────────
  /*
   * ⚠ CU PAUZA, ca platile deschise (gasit la proba cu punctul de test, 05.12.2026): plata unei comenzi editate dupa
   * pornirea platii (alt total) nu se leaga niciodata singura, iar fara pauza PayU era intrebat la FIECARE rulare,
   * sapte zile (peste o mie de citiri pentru o singura plata). Reluarea dupa o baza cazuta nu pierde nimic: PayU
   * reia el notificarea (raspunsul a fost 503), iar intoarcerea clientului o aplica si ea.
   * Conditiile sunt si in interogare (acolo aleg candidatele); aici raman ca a doua paza, pe randul citit.
   */
  for (const p of (nemarcate.data ?? []) as CuComanda[]) {
    /* Intoarsa toata, plata nu mai poate incasa comanda (regula banilor, punctul 5): n-are rost intrebata. */
    if (intoarsaToata(p)) continue;
    if (p.payu_order_id && p.orders && p.orders.payment_status !== "paid" && p.orders.payment_status !== "refunded"
      && p.orders.status !== "cancelled" && p.orders.payment_method === "payu") {
      const varsta = Date.now() - Date.parse(p.created_at);
      const ultima = Date.parse(p.interogata_la ?? p.updated_at);
      if (Date.now() - ultima > (varsta < 86_400_000 ? LINISTE_PRIMA_ZI_MS : LINISTE_APOI_MS)) deIntrebat.push(p);
    }
  }

  for (const p of deIntrebat.slice(0, MAX_INTEROGARI)) {
    if (Date.now() > termen) { sarite++; continue; }
    const cfg = await configul(p.business_id);
    if (!cfg || !configPotrivita(cfg, p)) {
      sarite++;
      /*
       * Magazin deconectat de la PayU ori trecut pe alt punct de vanzare (de pilda de la test la real): plata nu se
       * poate intreba cu cheile de acum. Se noteaza clipa (cand configurarea s-a putut citi): scrierea muta si
       * `updated_at`, deci randul intra in pauza obisnuita si nu ramane in capul listei, in fata celorlalte magazine.
       */
      if (cfg !== undefined) await admin.from("payu_plati").update({ interogata_la: new Date().toISOString() }).eq("id", p.id);
      continue;
    }
    const r = await citesteComandaLaPayu({ ...cfg, sandbox: p.mediu === "test" }, p.payu_order_id!);
    if (r.fel !== "gasita") {
      sarite++;
      /* PayU n-a raspuns ori nu (mai) cunoaste plata: nu se intreaba la fiecare rulare; se noteaza clipa intrebarii. */
      await admin.from("payu_plati").update({ interogata_la: new Date().toISOString() }).eq("id", p.id);
      continue;
    }
    const a = await aplicaStareaPayu(admin, cfg, p, r.comanda, "cron");
    if (a.fel === "aplicata") {
      intrebate++;
      if (p.stare === "platita") reluate++;
      /*
       * Platile intrebate aici nu mai ajung la paza rambursarilor cat stau in trecerile 1 si 3 (intrebarea le muta
       * mereu la coada randului), deci banii intorsi se cauta pe loc. Asa afla comerciantul si de rambursarea unei
       * plati nelegate de comanda, iar caseta comenzii nu mai cere o rambursare deja facuta.
       */
      if (a.stare === "platita") {
        const { data: proaspata } = await admin.from("payu_plati").select("*").eq("id", p.id).maybeSingle();
        if (proaspata) {
          const v = await verificaRambursarilePayu(admin, cfg, proaspata as RandPlata, "payu-reconciliere");
          if (v.fel === "ok" && v.schimbat) rambursariVazute++;
        }
      }
    } else sarite++;
  }
  if (deIntrebat.length > MAX_INTEROGARI) sarite += deIntrebat.length - MAX_INTEROGARI;

  // ─── 4. Banii care s-au intors ─────────────────────────────────────────────
  /* Randul de paza: toate platile incasate din ultimele 120 de zile, cea mai de demult intrebata intai (vezi antetul). */
  const { data: deVerificat, error: eVerificat } = await admin
    .from("payu_plati")
    .select("*")
    .eq("stare", "platita")
    .gte("created_at", new Date(Date.now() - ZILE_RAMBURSARE * 86_400_000).toISOString())
    .lt("created_at", new Date(Date.now() - RAMBURSARI_DUPA_MS).toISOString())
    .or(`interogata_la.is.null,interogata_la.lt."${new Date(Date.now() - RAMBURSARI_LA_MS).toISOString()}"`)
    .order("interogata_la", { ascending: true, nullsFirst: true })
    .limit(MAX_RAMBURSARI);
  if (eVerificat) {
    await logError({ action: "payu-reconciliere", message: `platile incasate nu s-au putut citi: ${eVerificat.message}`, severity: "warning" });
  }
  /** Plata isi lasa locul din rand: urmatoarea intrebare vine peste `pesteMs` (trei ore, daca nu se spune altfel). */
  const amana = async (id: string, pesteMs = RAMBURSARI_LA_MS) => {
    await admin.from("payu_plati").update({ interogata_la: new Date(Date.now() - RAMBURSARI_LA_MS + pesteMs).toISOString() }).eq("id", id);
  };
  for (const p of (deVerificat ?? []) as RandPlata[]) {
    if (Date.now() > termen) { sarite++; continue; }
    /* Intoarsa toata (rambursari FINALIZATE cat toata plata): nu mai are ce afla. Iese din rand de tot, fara niciun apel la PayU. */
    if (intoarsaToata(p)) { await amana(p.id, (ZILE_RAMBURSARE + 1) * 86_400_000); continue; }
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. Magazin deconectat ori alt punct de vanzare: peste trei ore. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg || !configPotrivita(cfg, p)) { sarite++; await amana(p.id); continue; }
    const r = await verificaRambursarilePayu(admin, cfg, p, "payu-reconciliere");
    /* O interogare picata NU inseamna „nu s-a rambursat”: nu se socoteste intrebata; se reia curand, de la coada randului. */
    if (r.fel !== "ok") { sarite++; await amana(p.id, RAMBURSARI_REIA_MS); continue; }
    if (r.schimbat) rambursariVazute++;
    await amana(p.id);
  }

  if (sarite > 0) console.log(`[payu-reconciliere] ${sarite} plati raman pentru rularea urmatoare`);
  return NextResponse.json({
    ok: true,
    cercetate: toateDeschise.length,
    intrebate, uitate, inchise, nereusite, reluate, rambursari: rambursariVazute, sarite,
  });
}
