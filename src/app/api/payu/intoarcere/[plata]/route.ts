import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { citesteConfigPayu } from "@/lib/payu/config";
import { citesteComandaLaPayu } from "@/lib/payu/client";
import { adreseleConfirmarii, aplicaStareaPayu, configPotrivita, type RandPlata } from "@/lib/payu/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Unde se intoarce clientul de pe pagina PayU (`continueUrl`). Starea platii se INTREABA la PayU (cu
 * cheile magazinului), se aplica pe acelasi drum ca notificarea, si omul merge pe pagina de confirmare.
 *
 * ⚠ Parametrul `error` pe care PayU il adauga la esec (documentatia lor: „be prepared to handle the error
 * message passed in the query string added to the continueUrl”) NU e dovada: adresa o poate scrie oricine.
 * Hotaraste statusul citit de la PayU; `error` doar alege mesajul cand plata nu e incheiata.
 *
 * Mesajele de aici le citeste CUMPARATORUL: fara diacritice.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, ctx: { params: Promise<{ plata: string }> }) {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim() || request.nextUrl.origin;
  const acasa = () => NextResponse.redirect(new URL("/", baseUrl));
  const { plata: idPlata } = await ctx.params;
  if (!UUID.test(idPlata ?? "")) return acasa();
  const eroarePayu = request.nextUrl.searchParams.get("error");

  const admin = createAdminClient();
  const { data: rand, error: eP } = await admin.from("payu_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: "payu/intoarcere", message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "critical" });
    return acasa();
  }
  const plata = rand as RandPlata;

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    plata.order_id
      ? admin.from("orders").select("id, payment_status").eq("id", plata.order_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("store_settings").select("payu_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  /*
   * ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar da `//confirm`, adresa PROTOCOL-RELATIVA
   * pe care `new URL` o citeste ca gazda STRAINA. Clientul care tocmai a platit ar fi trimis afara din site.
   */
  if (eB || !biz?.slug || !plata.order_id) {
    if (eB) await logError({ action: "payu/intoarcere", message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return acasa();
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  const reusita = () => NextResponse.redirect(pagini.reusita);
  const esuata = (motiv: string) => NextResponse.redirect(pagini.esuata(motiv));

  if (eO || eS) {
    await logError({ action: "payu/intoarcere", message: `citire picata inainte de verificare: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return esuata("Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.");
  }
  if (!order) return acasa();
  if (order.payment_status === "paid") return reusita();

  const cfg = citesteConfigPayu(st?.payu_config);
  /* Fara orderId-ul lor (raspunsul de la pornire pierdut) sau cu alte chei: nu se poate intreba. Notificarea lamureste. */
  if (!plata.payu_order_id || !configPotrivita(cfg, plata)) {
    return eroarePayu ? esuata("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.") : reusita();
  }

  const r = await citesteComandaLaPayu({ ...cfg, sandbox: plata.mediu === "test" }, plata.payu_order_id);
  if (r.fel !== "gasita") {
    await logError({ action: "payu/intoarcere", message: `starea platii nu s-a putut citi: ${"mesaj" in r ? r.mesaj : r.fel}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    /* Nu stim: daca a platit, notificarea si cronul o confirma. Pagina de confirmare arata comanda neplatita. */
    return eroarePayu ? esuata("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.") : reusita();
  }

  const a = await aplicaStareaPayu(admin, cfg, plata, r.comanda, "intoarcere");
  const stare = a.fel === "aplicata" ? a.stare : null;
  if (stare === "anulata") return esuata("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.");
  /* Platita, autorizata sau inca in lucru (transfer, 3-D Secure): pagina de confirmare. */
  if (stare === "platita" || stare === "asteapta_confirmare" || stare === "in_curs") return reusita();
  /* NEW cu `error` = omul a renuntat sau cardul a fost refuzat pe pagina PayU. */
  if (eroarePayu) return esuata("Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.");
  return reusita();
}
