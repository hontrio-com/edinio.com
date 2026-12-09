import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import { citesteConfigViva } from "@/lib/viva/config";
import { citesteComandaLaViva } from "@/lib/viva/client";
import { codComandaViva, MESAJ_PLATA_NEFINALIZATA, mesajRefuzViva, ultimulRefuzViva } from "@/lib/viva/stari";
import { adreseleConfirmarii, aplicaStareaViva, configPotrivita, type RandPlata } from "@/lib/viva/server";

/* Plafonul functiei (09.12.2026, vezi src/lib/intrari/durate.test.ts): plata: procesatorul raspunde in cateva secunde. */
export const maxDuration = 60;

/**
 * Unde se intoarce clientul de pe pagina Viva: caile sursei de plata create de Edinio (`/succes` ori `/esec`). Viva
 * adauga `t` (tranzactia), `s` (codul comenzii de plata), `lang`, `eventId` si `eci` (masurat pe demo, 05.12.2026:
 * `.../succes?t=055cfa1c-…&s=6907067782745478&lang=ro-RO&eventId=0&eci=1`; la cardul refuzat `.../esec?…&eventId=10006`).
 *
 * ⚠ ADRESA NU E DOVADA: o poate scrie oricine. Starea se INTREABA la Viva (cu cheile magazinului) dupa codul
 * comenzii, se aplica pe acelasi drum ca notificarea, si omul merge pe pagina de confirmare. `eventId` doar alege
 * mesajul unui refuz.
 *
 * Mesajele de aici le citeste CUMPARATORUL: fara diacritice.
 */

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, ctx: { params: Promise<{ rezultat: string }> }) {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim() || request.nextUrl.origin;
  const acasa = () => NextResponse.redirect(new URL("/", baseUrl));
  const { rezultat } = await ctx.params;
  if (rezultat !== "succes" && rezultat !== "esec") return acasa();
  const sp = request.nextUrl.searchParams;
  const orderCode = codComandaViva(sp.get("s") ?? "");
  if (!orderCode) return acasa();
  const evParam = Number(sp.get("eventId"));
  const eventId = Number.isInteger(evParam) && evParam > 0 ? evParam : null;

  const admin = createAdminClient();
  const { data: rand, error: eP } = await admin.from("viva_plati").select("*").eq("order_code", orderCode).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: "viva/intoarcere", message: `plata nu s-a putut citi: ${eP.message}`, details: { orderCode }, severity: "critical" });
    return acasa();
  }
  const plata = rand as RandPlata;

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    plata.order_id
      ? admin.from("orders").select("id, payment_status").eq("id", plata.order_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("store_settings").select("viva_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  /* ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar trimite clientul pe o gazda straina. */
  if (eB || !biz?.slug || !plata.order_id) {
    if (eB) await logError({ action: "viva/intoarcere", message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return acasa();
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  const reusita = () => NextResponse.redirect(pagini.reusita);
  const esuata = (motiv: string) => NextResponse.redirect(pagini.esuata(motiv));

  if (eO || eS) {
    await logError({ action: "viva/intoarcere", message: `citire picata inainte de verificare: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return esuata("Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.");
  }
  if (!order) return acasa();
  /*
   * ═══ ⚠ COMANDA DEJA PLATITA NU SARE PESTE O PLATA INCA DESCHISA (05.12.2026, masurat pe demo, comanda #1375) ═══
   *
   * Scurtatura veche era „comanda e platita, deci direct confirmarea”. Sarea insa si peste a DOUA plata a aceleiasi
   * comenzi (pagina veche, ramasa deschisa in alta fila, platita dupa cea noua): clientul se intorcea, iar plata lui
   * ramanea „trimisa” la noi. Comerciantul afla de plata dubla abia de la cron, peste pana la un sfert de ora; la Viva
   * notificarile sunt optionale, deci cronul era singurul care o mai vedea. Acum se sare numai cand chiar plata ASTA
   * e deja scrisa platita (nimic nou de aflat). Altfel se intreaba Viva, iar regula banilor hotaraste
   * (`hotarasteBaniiViva`: plata dubla se spune, comanda nu se atinge).
   *
   * Omul vede confirmarea oricum: comanda lui e platita, orice ar fi patit pagina de pe care se intoarce.
   */
  const comandaPlatita = order.payment_status === "paid";
  if (comandaPlatita && plata.stare === "platita") return reusita();
  const nereusita = (motiv: string) => (comandaPlatita ? reusita() : esuata(motiv));

  const cfg = citesteConfigViva(st?.viva_config);
  if (!configPotrivita(cfg, plata)) {
    return rezultat === "esec" ? nereusita(MESAJ_PLATA_NEFINALIZATA) : reusita();
  }

  const r = await citesteComandaLaViva({ ...cfg, sandbox: plata.mediu === "test" }, orderCode);
  if (r.fel !== "gasita") {
    await logError({ action: "viva/intoarcere", message: `starea platii nu s-a putut citi: ${"mesaj" in r ? r.mesaj : r.fel}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    /* Nu stim: daca a platit, cronul o confirma. Pagina de confirmare arata comanda neplatita. */
    return rezultat === "esec" ? nereusita(MESAJ_PLATA_NEFINALIZATA) : reusita();
  }

  const a = await aplicaStareaViva(admin, cfg, plata, r.comanda, "intoarcere");
  if (comandaPlatita) return reusita();
  const stare = a.fel === "aplicata" ? a.stare : null;
  /* Platita, ori inca in lucru (o metoda asincrona): pagina de confirmare. */
  if (stare === "platita" || stare === "in_curs") return reusita();
  if (stare === "anulata") return esuata(MESAJ_PLATA_NEFINALIZATA);
  /* Deschisa (cardul refuzat lasa comanda deschisa): esecul spune motivul, daca il stim. */
  if (rezultat === "esec") return esuata(mesajRefuzViva(eventId ?? ultimulRefuzViva(r.comanda)));
  return reusita();
}
