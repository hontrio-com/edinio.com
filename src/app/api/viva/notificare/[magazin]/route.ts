import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, clientIp } from "@/lib/utils/rate-limit";
import { logError } from "@/lib/error-logger";
import { citesteConfigViva } from "@/lib/viva/config";
import { cheiaNotificarilorViva, citesteComandaLaViva, codulComenziiTranzactieiViva } from "@/lib/viva/client";
import { citesteNotificareaViva } from "@/lib/viva/stari";
import { aplicaStareaViva, configPotrivita, verificaRambursarileViva, type RandPlata } from "@/lib/viva/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Notificarile Viva („webhooks”) ale unui magazin: o singura adresa pe magazin, pusa de comerciant in contul lui
 * (Settings > API Access > Webhooks), pentru evenimentele 1796 (plata reusita), 1798 (plata refuzata) si 1797
 * (rambursare / anulare).
 *
 * ═══ GET: VERIFICAREA ADRESEI ═══
 *
 * Cand comerciantul adauga adresa, Viva o cheama cu GET si asteapta `{"Key": "<cheia contului>"}` (cheia o da
 * `GET /api/messages/config/token`, cu Merchant ID + API Key). Edinio o citeste la salvarea configurarii; daca
 * lipseste, o cere acum.
 *
 * ═══ POST: CE SE CREDE DINTR-O NOTIFICARE ═══
 *
 * ⚠⚠ NIMIC DIN CE SPUNE. Viva nu semneaza notificarile; documentatia cere chiar ea: „before updating a transaction's
 * status on your system, you SHOULD always retrieve its details from Viva”. Din corp se iau numai codul comenzii de
 * plata (ori tranzactia), ca sa stim CE sa intrebam. Starea si suma se citesc din API cu cheile magazinului, pe
 * drumul intoarcerii si al cronului. O notificare falsa costa deci o citire, nu o plata.
 *
 * ═══ CE RASPUNDE ═══
 *
 *   200  aplicata, repeta ce stiam, ori nu e despre o plata Edinio (nimic de reluat);
 *   400  nu se poate citi: repetata, ar da la fel;
 *   404  magazin necunoscut sau fara Viva;
 *   503  baza sau Viva n-au raspuns: o repetare are sens (Viva reia din ora in ora, de 24 de ori).
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CORP_MAXIM = 256 * 1024;

async function configuratia(businessId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.from("store_settings").select("viva_config").eq("business_id", businessId).maybeSingle();
  return { admin, error, raw: data?.viva_config ?? null };
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ magazin: string }> }) {
  if (!rateLimit(`viva-cheie:${clientIp(request)}`, 30, 60_000)) return NextResponse.json({ ok: false }, { status: 429 });
  const { magazin } = await ctx.params;
  if (!UUID.test(magazin ?? "")) return NextResponse.json({ ok: false }, { status: 404 });
  const { error, raw } = await configuratia(magazin);
  if (error) return NextResponse.json({ ok: false }, { status: 503 });
  const cfg = citesteConfigViva(raw);
  if (!cfg.merchant_id || !cfg.api_key) return NextResponse.json({ ok: false }, { status: 404 });
  if (cfg.cheie_notificari) return NextResponse.json({ Key: cfg.cheie_notificari });
  /* ⚠ Adresa e publica: aici doar se CITESTE (cheia se salveaza la salvarea din panou), nu se rescriu setari. */
  const k = await cheiaNotificarilorViva(cfg);
  if (!k.ok) return NextResponse.json({ ok: false }, { status: k.fel === "refuz" ? 404 : 503 });
  return NextResponse.json({ Key: k.cheie });
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ magazin: string }> }) {
  if (!rateLimit(`viva-notificare:${clientIp(request)}`, 240, 60_000)) return NextResponse.json({ ok: false }, { status: 429 });
  const { magazin } = await ctx.params;
  if (!UUID.test(magazin ?? "")) return NextResponse.json({ ok: false }, { status: 404 });

  const octeti = Buffer.from(await request.arrayBuffer());
  if (octeti.length === 0 || octeti.length > CORP_MAXIM) return NextResponse.json({ ok: false }, { status: 400 });
  const n = citesteNotificareaViva(octeti.toString("utf8"));
  if ("eroare" in n) {
    await logError({ action: "viva/notificare", message: `notificarea nu se poate citi: ${n.eroare}`, businessId: magazin, severity: "warning" });
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const { admin, error: eS, raw } = await configuratia(magazin);
  if (eS) {
    await logError({ action: "viva/notificare", message: `configurarea nu s-a putut citi: ${eS.message}`, businessId: magazin, severity: "critical" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  const cfg = citesteConfigViva(raw);
  if (!cfg.merchant_id || !cfg.client_secret) return NextResponse.json({ ok: false }, { status: 404 });
  /* Alt cont decat al magazinului: adresa a fost pusa gresit in alt cont Viva. Nu e treaba noastra; nu se reia. */
  if (n.merchantId && n.merchantId !== cfg.merchant_id) {
    await logError({ action: "viva/notificare", message: "notificare din alt cont Viva decat cel configurat: ignorata", details: { eveniment: n.eventTypeId }, businessId: magazin, severity: "warning" });
    return NextResponse.json({ ok: true });
  }

  let orderCode = n.orderCode;
  if (!orderCode) {
    const r = await codulComenziiTranzactieiViva(cfg, n.transactionId);
    if (!r.ok) {
      if (r.fel === "necunoscut") return NextResponse.json({ ok: false }, { status: 503 });
      return NextResponse.json({ ok: true });
    }
    orderCode = r.orderCode;
  }

  const { data: rand, error: eP } = await admin.from("viva_plati").select("*")
    .eq("business_id", magazin).eq("order_code", orderCode).maybeSingle();
  if (eP) {
    await logError({ action: "viva/notificare", message: `plata nu s-a putut citi: ${eP.message}`, details: { orderCode }, businessId: magazin, severity: "critical" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  /* O vanzare a comerciantului facuta pe alt drum (alt magazin al lui, un link de plata din contul Viva): nu e a noastra. */
  if (!rand) return NextResponse.json({ ok: true });
  const plata = rand as RandPlata;
  if (!configPotrivita(cfg, plata)) return NextResponse.json({ ok: true });

  const r = await citesteComandaLaViva({ ...cfg, sandbox: plata.mediu === "test" }, orderCode);
  if (r.fel !== "gasita") {
    await logError({ action: "viva/notificare", message: `comanda Viva nu s-a putut citi: ${"mesaj" in r ? r.mesaj : r.fel}`, details: { plata: plata.id, eveniment: n.eventTypeId }, businessId: magazin, severity: "error" });
    return NextResponse.json({ ok: false }, { status: r.fel === "negasita" ? 200 : 503 });
  }
  const a = await aplicaStareaViva(admin, cfg, plata, r.comanda, "notificare");
  if (a.fel === "reincearca") {
    await logError({ action: "viva/notificare", message: `notificarea nu s-a putut aplica: ${a.mesaj}`, details: { plata: plata.id, eveniment: n.eventTypeId }, businessId: magazin, severity: "critical" });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  /* Banii intorsi (1797) se citesc din aceeasi comanda Viva; la o plata incasata se verifica la orice veste. */
  if (a.fel === "aplicata" && a.stare === "platita") {
    const { data: proaspata } = await admin.from("viva_plati").select("*").eq("id", plata.id).maybeSingle();
    const v = await verificaRambursarileViva(admin, cfg, (proaspata as RandPlata | null) ?? plata, "viva/notificare", r.comanda);
    if (v.fel === "reincearca") return NextResponse.json({ ok: false }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
