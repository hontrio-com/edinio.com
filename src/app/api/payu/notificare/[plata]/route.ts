import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { logError } from "@/lib/error-logger";
import { proprietariiMagazinelor, semnaleazaExpedierea } from "@/lib/orders/semnalarea-ajunge-la-om";
import { citesteConfigPayu } from "@/lib/payu/config";
import { antetulSemnaturii, verificaSemnaturaPayu } from "@/lib/payu/semnatura";
import { citesteNotificareaPayu } from "@/lib/payu/stari";
import { aplicaStareaPayu, confirmaVesteaLaPayu, verificaRambursarilePayu, type RandPlata } from "@/lib/payu/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Notificarile PayU („IPN”): fiecare schimbare de stare a unei plati (PENDING, WAITING_FOR_CONFIRMATION,
 * COMPLETED, CANCELED) si a rambursarilor ei. Adresa (`notifyUrl`) e data de noi la crearea platii, cu id-ul
 * ei: `/api/payu/notificare/<plata>`.
 *
 * ═══ CUM SE DOVEDESTE O NOTIFICARE (trei lacate, in ordinea asta) ═══
 *
 *   1. PLATA DIN ADRESA trebuie sa existe la noi (altfel 404, inainte de orice citire a corpului).
 *   2. SEMNATURA: `OpenPayu-Signature` = hash(corpul EXACT + „second key”-ul magazinului platii). Fara cheie
 *      sau cu semnatura gresita, nimic nu se atinge.
 *   3. Notificarea trebuie sa fie CHIAR despre plata din adresa: `extOrderId`-ul nostru (si, odata stiut,
 *      `orderId`-ul lor). O notificare adevarata a unei plati n-ar putea fi rejucata pe adresa alteia.
 *   4. O veste care ar MISCA BANI (COMPLETED, WAITING_FOR_CONFIRMATION) se confirma la API-ul PayU, cu tokenul
 *      magazinului, si se aplica plata citita de acolo: „second key” singur nu ajunge ca sa marchezi o plata.
 *
 * ═══ CE RASPUNDE ═══
 *
 *   200  aplicata (sau repeta ce stiam);
 *   400  nu se poate citi, sau e despre alta plata: repetata, ar da la fel;
 *   401  semnatura lipsa sau gresita (ori cheia lipseste): PayU reia notificarea pana la 72 de ore, deci
 *        daca omul isi repara cheia intre timp, notificarea ajunge;
 *   404  plata necunoscuta;
 *   503  baza (sau PayU, la captura) n-a raspuns: o repetare are sens.
 *
 * PayU reia orice raspuns care nu e 200 (de 20 de ori, in 72 de ore). Plasa de dupa e cronul
 * `payu-reconciliere`, care intreaba starea platilor ramase deschise.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O notificare are cativa kiloocteti; plafonul taie corpurile care n-au ce cauta aici. */
const CORP_MAXIM = 256 * 1024;

export async function POST(request: NextRequest, ctx: { params: Promise<{ plata: string }> }) {
  if (!rateLimit(`payu-notificare:${clientIp(request)}`, 240, 60_000)) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return NextResponse.json({ ok: false }, { status: 404 });

  const admin = createAdminClient();
  const { data: rand, error: eP } = await admin.from("payu_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP) {
    await logError({ action: "payu/notificare", message: `plata nu s-a putut citi: ${eP.message}`, severity: "critical" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  if (!rand) return NextResponse.json({ ok: false }, { status: 404 });
  const plata = rand as RandPlata;

  const octeti = Buffer.from(await request.arrayBuffer());
  if (octeti.length === 0 || octeti.length > CORP_MAXIM) return NextResponse.json({ ok: false }, { status: 400 });

  const { data: st, error: eS } = await admin
    .from("store_settings").select("payu_config").eq("business_id", plata.business_id).maybeSingle();
  if (eS) {
    await logError({ action: "payu/notificare", message: `configurarea nu s-a putut citi: ${eS.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  const cfg = citesteConfigPayu(st?.payu_config);

  /*
   * ⚠ O NOTIFICARE CARE NU SE POATE VERIFICA SE SPUNE, nu se pierde in tacere (lectia Revolut). Cauza aproape
   * sigura e „second key”-ul gresit, schimbat sau sters. Cat ramane asa, NICIO plata nu ajunge la comanda pe
   * calea asta: o prind doar intoarcerea clientului si cronul. Comerciantul afla o data la sase ore.
   */
  const strigaCheia = async (motiv: string) => {
    await logError({
      action: "payu/notificare",
      message: `notificare PayU neverificata: ${motiv}`,
      details: { plata: plata.id, orderId: plata.order_id },
      businessId: plata.business_id,
      severity: "warning",
    });
    if ((await consumaLimita(`payu-cheie:${plata.business_id}`, 1, 6 * 3600)).permis) {
      const proprietari = await proprietariiMagazinelor(admin, [plata.business_id]);
      await semnaleazaExpedierea(admin, {
        userId: proprietari.get(plata.business_id) ?? null,
        businessId: plata.business_id,
        orderId: plata.order_id,
        orderNumber: plata.order_number,
        tip: "plata",
        titlu: "Notificările PayU nu trec verificarea",
        mesaj: "PayU a trimis starea unei plăți, dar semnătura nu se potrivește cu „Second key” salvat în Integrări > PayU. "
          + "Copiază din nou cheia din panoul PayU, de la punctul de vânzare. Până atunci, plățile se confirmă mai încet (la întoarcerea clientului sau la verificarea periodică).",
        actiune: "payu/notificare",
        detalii: { plata: plata.id, motiv },
      });
    }
  };

  if (!cfg.second_key) {
    await strigaCheia("second key lipseste din configurare");
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const valid = verificaSemnaturaPayu(cfg.second_key, antetulSemnaturii(request.headers), octeti);
  if (!valid) {
    await strigaCheia(antetulSemnaturii(request.headers) ? "semnatura nu se potriveste" : "lipseste antetul OpenPayu-Signature");
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const n = citesteNotificareaPayu(octeti.toString("utf8"));
  if ("eroare" in n) {
    await logError({ action: "payu/notificare", message: `notificarea nu se poate citi: ${n.eroare}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  if (n.fel === "comanda") {
    /* Lacatul 3: notificarea poarta chiar plata de pe adresa. */
    if (n.comanda.extOrderId !== plata.ext_order_id || (plata.payu_order_id && n.comanda.orderId !== plata.payu_order_id)) {
      await logError({
        action: "payu/notificare",
        message: "notificarea e despre alta plata decat cea de pe adresa: ignorata",
        details: { plata: plata.id, extOrderId: n.comanda.extOrderId.slice(0, 60), orderId: n.comanda.orderId.slice(0, 60) },
        businessId: plata.business_id,
        severity: "critical",
      });
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    /* Lacatul 4: o veste care ar misca bani se confirma la API (vezi `confirmaVesteaLaPayu`). */
    const conf = await confirmaVesteaLaPayu(cfg, plata, n.comanda);
    if (conf.fel === "reincearca") {
      await logError({ action: "payu/notificare", message: `notificarea nu s-a putut confirma la PayU: ${conf.mesaj}`, details: { plata: plata.id, status: n.comanda.status }, businessId: plata.business_id, severity: "error" });
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    if (conf.fel === "straina") {
      await logError({ action: "payu/notificare", message: `notificare semnata, dar API-ul PayU n-o confirma: ${conf.mesaj}`, details: { plata: plata.id, status: n.comanda.status }, businessId: plata.business_id, severity: "critical" });
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    if (conf.fel === "nu_inca") {
      await logError({ action: "payu/notificare", message: `notificarea spune ${n.comanda.status}, dar PayU arata ${conf.comanda.status}: banii nu se misca, notificarea se reia`, details: { plata: plata.id }, businessId: plata.business_id, severity: "warning" });
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    const r = await aplicaStareaPayu(admin, cfg, plata, conf.comanda, "notificare");
    if (r.fel === "reincearca") {
      await logError({ action: "payu/notificare", message: `notificarea nu s-a putut aplica: ${r.mesaj}`, details: { plata: plata.id, status: n.comanda.status }, businessId: plata.business_id, severity: "critical" });
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    if (r.fel === "straina") return NextResponse.json({ ok: false }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  /* Rambursare: aceeasi plata (orderId-ul lor), apoi se intreaba lista rambursarilor, care e autoritatea. */
  if (!plata.payu_order_id || n.orderId !== plata.payu_order_id) {
    await logError({
      action: "payu/notificare",
      message: "notificarea de rambursare e despre alta plata decat cea de pe adresa: ignorata",
      details: { plata: plata.id, orderId: n.orderId.slice(0, 60) },
      businessId: plata.business_id,
      severity: "critical",
    });
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const r = await verificaRambursarilePayu(admin, cfg, plata, "payu/notificare");
  if (r.fel === "reincearca") {
    await logError({ action: "payu/notificare", message: `rambursarea nu s-a putut verifica: ${r.mesaj}`, details: { plata: plata.id, refundId: n.rambursare.refundId, status: n.rambursare.status }, businessId: plata.business_id, severity: "error" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
