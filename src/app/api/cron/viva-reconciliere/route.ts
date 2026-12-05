import { NextRequest, NextResponse } from "next/server";
import { verificaCron } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { citesteConfigViva, type VivaConfig } from "@/lib/viva/config";
import { citesteComandaLaViva } from "@/lib/viva/client";
import { STARI_DESCHISE_VIVA } from "@/lib/viva/stari";
import { aplicaStareaViva, configPotrivita, inchidePlataDeschisaViva, intoarsaToata, verificaRambursarileViva, type RandPlata } from "@/lib/viva/server";

/**
 * Reconcilierea Viva: patru treceri. Fisa: `docs/plati/VIVA.md`.
 *
 * ═══ ⚠⚠ LA VIVA, PLASA ASTA E DRUMUL PRINCIPAL, NU REZERVA ═══
 *
 * Notificarile Viva le porneste COMERCIANTUL in contul lui (Viva nu le lasa create prin API decat platformelor ISV),
 * deci un magazin poate merge fara ele. Iar un client care plateste si inchide tabul nu se mai intoarce. Fara
 * trecerea 1, plata lui n-ar ajunge niciodata la comanda.
 *
 * ═══ 1. PLATILE DESCHISE SE INTREABA ═══
 *
 * Comanda de plata Viva traieste 30 de minute (`paymentTimeout`). Platile deschise se intreaba la fiecare rulare
 * in primele doua ore (pana expira, plus marja), apoi la trei ore, cel mult 15 zile (metodele asincrone raman
 * „in curs” zile). Raspunsul trece pe drumul intoarcerii, cu aceleasi garzi.
 *
 * ═══ 2. ⚠⚠ O COMANDA ANULATA NU LASA IN URMA O PAGINA DE PLATA DESCHISA ═══
 *
 * Plata inca deschisa a unei comenzi anulate (sau sterse) se inchide la Viva (`DELETE /api/orders/{cod}`), o data.
 *
 * ═══ 3. O PLATA INCASATA NU RAMANE NEMARCATA DIN CAUZA NOASTRA ═══
 *
 * Starea „platita” se scrie inaintea marcarii comenzii; o baza cazuta intre ele se reia aici, cu pauza, sapte zile.
 * Candidatele se aleg IN BAZA (`orders!inner` cu filtre), nu dintr-o lista a tuturor platilor incasate.
 *
 * ═══ 4. ⚠⚠ BANII CARE S-AU INTORS ═══
 *
 * Platile incasate prin Viva se intreaba despre anulari, rambursari si contestatii (facute din contul Viva ori
 * pornite din Edinio), prin ACEEASI regula ca toti ceilalti procesatori (`verificaRambursarileViva`).
 *
 * ⚠⚠ TOATE PLATILE INCASATE, PE RAND, NU „CELE MAI NOI 300 DE COMENZI” (05.12.2026). Lista veche pornea de la cele mai
 * noi 300 de comenzi platite prin Viva de pe TOATA platforma: cu cateva magazine active, o comanda iesea din paza in
 * cateva zile, iar o rambursare facuta apoi din contul Viva nu mai ajungea la comanda (fara notificari, cronul e
 * singurul care o vede). Acum fiecare plata incasata din ultimele 120 de zile sta la rand dupa `interogata_la`, cea
 * mai de demult intrebata intai: cu volumul scade doar ritmul (60 pe rulare), nu acoperirea. Tot asa se vad si banii
 * intorsi ai unei plati IN PLUS ori NELEGATE de comanda (caseta comenzii nu mai cere o rambursare deja facuta).
 *
 * ⚠ NIMIC NU RAMANE IN CAPUL RANDULUI. O plata care nu se poate intreba acum (magazin deconectat, alt cont Viva) ori
 * la care Viva n-a raspuns isi lasa locul (`amana`): altfel 60 de asemenea plati ar opri paza pentru toata lumea.
 * O plata din care s-au intors TOTI banii iese din rand de tot: nu mai are ce afla, iar altfel ar ocupa un loc la
 * fiecare trei ore, 120 de zile (cu multe rambursari, jumatate din locurile unei rulari).
 *
 * ⚠ `interogata_la` E LOCUL DIN RAND, nu doar „cand am intrebat ultima oara”: `amana` il pune si in trecut (reia
 * curand), si in viitor (iese din rand). Il citesc numai cronurile.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUGET_MS = maxDuration * 1000 - 15_000;
const MAX_INTEROGARI = 80;
const MAX_INCHIDERI = 50;
const MAX_RAMBURSARI = 60;
/** Cat de des se intreaba o plata deschisa: in primele doua ore la fiecare rulare, apoi la trei ore. */
const PRIMELE_ORE_MS = 2 * 3600_000;
const LINISTE_LA_INCEPUT_MS = 4 * 60_000;
const LINISTE_APOI_MS = 3 * 3600_000;
const ZILE_INTEROGARI = 15;
/** O plata „creata” fara raspuns de la Viva mai veche de atat nu mai are cum sa fie platita (clientul n-a avut pagina). */
const CREATA_UITATA_MS = 2 * 3600_000;
const ZILE_PLATITE_NEMARCATE = 7;
const ZILE_RAMBURSARE = 120;
const RAMBURSARI_LA_MS = 3 * 3600_000;
/** Dupa o intrebare la care Viva n-a raspuns: plata trece la coada randului si se reia peste atat, nu peste trei ore. */
const RAMBURSARI_REIA_MS = 20 * 60_000;
/**
 * Paza banilor intorsi incepe la o jumatate de ora de la pornirea platii. Mai devreme n-are ce afla, iar atingerea
 * randului (`interogata_la`) ar amana trecerea 3 tocmai la plata proaspata a unei comenzi ramase nemarcate.
 */
const RAMBURSARI_DUPA_MS = 30 * 60_000;

type CuComanda = RandPlata & {
  orders: { status: string | null; payment_status: string | null; payment_method: string | null; viva_order_code: string | null } | null;
};

export async function GET(req: NextRequest) {
  if (!verificaCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const termen = Date.now() + BUGET_MS;

  const [deschise, nemarcate] = await Promise.all([
    admin
      .from("viva_plati")
      .select("*, orders(status, payment_status, payment_method, viva_order_code)")
      .in("stare", [...STARI_DESCHISE_VIVA])
      .gte("created_at", new Date(Date.now() - ZILE_INTEROGARI * 86_400_000).toISOString())
      .order("updated_at", { ascending: true })
      .limit(500),
    /*
     * ⚠ NUMAI CANDIDATELE, ALESE IN BAZA (05.12.2026): plata incasata a unei comenzi Viva inca neplatite si neanulate.
     * Lista veche lua cele mai vechi 200 de plati incasate dupa `updated_at` si alegea in cod. Dar paza rambursarilor
     * (trecerea 4) atinge fiecare plata incasata la trei ore, deci toate ramaneau in fereastra: peste 200 de plati,
     * una nemarcata astepta la coada pana ii venea randul (ore, apoi zile, cu volumul). Fereastra e acum dupa
     * `created_at`: sapte zile de la pornirea platii, nu „sapte zile de la ultima atingere” (care nu se mai termina).
     */
    admin
      .from("viva_plati")
      .select("*, orders!inner(status, payment_status, payment_method, viva_order_code)")
      .eq("stare", "platita")
      .gte("created_at", new Date(Date.now() - ZILE_PLATITE_NEMARCATE * 86_400_000).toISOString())
      .eq("orders.payment_method", "viva")
      .not("orders.payment_status", "in", "(paid,refunded)")
      .neq("orders.status", "cancelled")
      .order("updated_at", { ascending: true })
      .limit(200),
  ]);
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: o baza cazuta n-are voie sa arate ca „nimic de facut”. */
  if (deschise.error || nemarcate.error) {
    await logError({
      action: "viva-reconciliere",
      message: `citirea platilor a esuat: ${(deschise.error ?? nemarcate.error)!.message}`,
      severity: "critical",
    });
    return NextResponse.json({ ok: false, error: "citire esuata" }, { status: 503 });
  }

  const configuri = new Map<string, VivaConfig | null>();
  const configul = async (businessId: string): Promise<VivaConfig | null | undefined> => {
    if (!configuri.has(businessId)) {
      const { data: st, error } = await admin.from("store_settings").select("viva_config").eq("business_id", businessId).maybeSingle();
      if (error) return undefined;
      configuri.set(businessId, st?.viva_config ? citesteConfigViva(st.viva_config) : null);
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
    .filter((p) => (p.stare === "trimisa" || p.stare === "in_curs") && !p.anulare_ceruta_la && !!p.order_code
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
      const r = await inchidePlataDeschisaViva(admin, cfg, p);
      if (r.ok) { inchise++; continue; }
      nereusite++;
      await semnaleazaExpedierea(admin, {
        userId: proprietari.get(p.business_id) ?? null,
        businessId: p.business_id,
        orderId: p.order_id,
        orderNumber: p.order_number,
        tip: "plata",
        titlu: `Plata Viva a comenzii ${p.order_number} n-a putut fi oprită`,
        mesaj: `Comanda ${p.order_number} e anulată, dar plata ei Viva e încă deschisă și nu am putut-o anula automat: ${r.mesaj} `
          + "Anuleaz-o din contul Viva, ca clientul să nu poată plăti o comandă anulată (oricum expiră în 30 de minute de la pornire).",
        actiune: "viva-reconciliere",
        detalii: { plata: p.id, order_code: p.order_code, necunoscut: r.necunoscut },
      });
    }
  }

  // ─── 1. Plati deschise ─────────────────────────────────────────────────────
  const deIntrebat: CuComanda[] = [];
  for (const p of toateDeschise) {
    if (inchiseAcum.has(p.id)) continue;
    const varsta = Date.now() - Date.parse(p.created_at);
    if (!p.order_code) {
      /* Raspunsul de la pornire s-a pierdut: clientul n-a avut pagina de plata. */
      if (p.stare === "creata" && varsta > CREATA_UITATA_MS) {
        const { error } = await admin.from("viva_plati")
          .update({ stare: "eroare", motiv: "Răspunsul Viva de la pornire nu a ajuns; clientul nu a primit pagina de plată." })
          .eq("id", p.id).eq("stare", "creata").is("order_code", null);
        if (!error) uitate++;
      }
      continue;
    }
    const ultima = Date.parse(p.interogata_la ?? p.updated_at);
    if (Date.now() - ultima > (varsta < PRIMELE_ORE_MS ? LINISTE_LA_INCEPUT_MS : LINISTE_APOI_MS)) deIntrebat.push(p);
  }
  // ─── 3. Plati incasate ale caror comenzi au ramas neplatite (cu pauza) ─────
  /* Conditiile sunt si in interogare (acolo aleg candidatele); aici raman ca a doua paza, pe randul citit. */
  for (const p of (nemarcate.data ?? []) as CuComanda[]) {
    /* Intoarsa toata, plata nu mai poate incasa comanda (regula banilor, punctul 5): n-are rost intrebata. */
    if (intoarsaToata(p)) continue;
    if (p.order_code && p.orders && p.orders.payment_status !== "paid" && p.orders.payment_status !== "refunded"
      && p.orders.status !== "cancelled" && p.orders.payment_method === "viva") {
      const varsta = Date.now() - Date.parse(p.created_at);
      const ultima = Date.parse(p.interogata_la ?? p.updated_at);
      if (Date.now() - ultima > (varsta < 86_400_000 ? 15 * 60_000 : LINISTE_APOI_MS)) deIntrebat.push(p);
    }
  }

  for (const p of deIntrebat.slice(0, MAX_INTEROGARI)) {
    if (Date.now() > termen) { sarite++; continue; }
    const cfg = await configul(p.business_id);
    if (!cfg || !configPotrivita(cfg, p)) {
      sarite++;
      /*
       * Magazin deconectat de la Viva ori trecut pe alt cont: plata nu se poate intreba cu cheile de acum. Se noteaza
       * clipa (cand configurarea s-a putut citi), ca randul sa intre in pauza obisnuita si sa nu ramana in capul listei.
       */
      if (cfg !== undefined) await admin.from("viva_plati").update({ interogata_la: new Date().toISOString() }).eq("id", p.id);
      continue;
    }
    const r = await citesteComandaLaViva({ ...cfg, sandbox: p.mediu === "test" }, p.order_code!);
    if (r.fel !== "gasita") {
      sarite++;
      /* Comanda pe care Viva n-o (mai) cunoaste nu se intreaba la nesfarsit: se noteaza clipa intrebarii. */
      await admin.from("viva_plati").update({ interogata_la: new Date().toISOString() }).eq("id", p.id);
      continue;
    }
    const a = await aplicaStareaViva(admin, cfg, p, r.comanda, "cron");
    if (a.fel === "aplicata") {
      intrebate++;
      if (p.stare === "platita") reluate++;
      if (a.stare === "platita") {
        const { data: proaspata } = await admin.from("viva_plati").select("*").eq("id", p.id).maybeSingle();
        if (proaspata) await verificaRambursarileViva(admin, cfg, proaspata as RandPlata, "viva-reconciliere", r.comanda);
      }
    } else sarite++;
  }
  if (deIntrebat.length > MAX_INTEROGARI) sarite += deIntrebat.length - MAX_INTEROGARI;

  // ─── 4. Banii care s-au intors ─────────────────────────────────────────────
  /* Randul de paza: toate platile incasate din ultimele 120 de zile, cea mai de demult intrebata intai (vezi antetul). */
  const { data: deVerificat, error: eVerificat } = await admin
    .from("viva_plati")
    .select("*")
    .eq("stare", "platita")
    .gte("created_at", new Date(Date.now() - ZILE_RAMBURSARE * 86_400_000).toISOString())
    .lt("created_at", new Date(Date.now() - RAMBURSARI_DUPA_MS).toISOString())
    .or(`interogata_la.is.null,interogata_la.lt."${new Date(Date.now() - RAMBURSARI_LA_MS).toISOString()}"`)
    .order("interogata_la", { ascending: true, nullsFirst: true })
    .limit(MAX_RAMBURSARI);
  if (eVerificat) {
    await logError({ action: "viva-reconciliere", message: `platile incasate nu s-au putut citi: ${eVerificat.message}`, severity: "warning" });
  }
  /** Plata isi lasa locul din rand: urmatoarea intrebare vine peste `pesteMs` (trei ore, daca nu se spune altfel). */
  const amana = async (id: string, pesteMs = RAMBURSARI_LA_MS) => {
    await admin.from("viva_plati").update({ interogata_la: new Date(Date.now() - RAMBURSARI_LA_MS + pesteMs).toISOString() }).eq("id", id);
  };
  for (const p of (deVerificat ?? []) as RandPlata[]) {
    if (Date.now() > termen) { sarite++; continue; }
    /* Intoarsa toata: nu mai are ce afla. Iese din rand de tot (dincolo de fereastra de paza), fara niciun apel la Viva. */
    if (intoarsaToata(p)) { await amana(p.id, (ZILE_RAMBURSARE + 1) * 86_400_000); continue; }
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. Magazin deconectat ori alt cont Viva: peste trei ore. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg || !configPotrivita(cfg, p)) { sarite++; await amana(p.id); continue; }
    const r = await verificaRambursarileViva(admin, cfg, p, "viva-reconciliere");
    /* O interogare picata NU inseamna „nu s-a rambursat”: nu se socoteste intrebata; se reia curand, de la coada randului. */
    if (r.fel !== "ok") { sarite++; await amana(p.id, RAMBURSARI_REIA_MS); continue; }
    if (r.schimbat) rambursariVazute++;
    await amana(p.id);
  }

  if (sarite > 0) console.log(`[viva-reconciliere] ${sarite} plati raman pentru rularea urmatoare`);
  return NextResponse.json({
    ok: true,
    cercetate: toateDeschise.length,
    intrebate, uitate, inchise, nereusite, reluate, rambursari: rambursariVazute, sarite,
  });
}
