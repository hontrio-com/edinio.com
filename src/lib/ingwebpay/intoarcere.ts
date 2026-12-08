/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: hotararea de aici e chemata numai din ruta de intoarcere, care ii da
 * clientul de SISTEM si face redirectarea. Sta aici, nu in ruta, ca sa poata fi RULATA in probe, cu baza din memorie si
 * cu ING inlocuit la nivel de `fetch` (`intoarcere.test.ts`): ING nu trimite notificari, deci intoarcerea e, alaturi de
 * cron, drumul pe care o plata facuta ajunge pe comanda.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { citesteConfigIngwebpay } from "./config";
import { adreseleConfirmarii, intreabaSiAplicaIngwebpay, type RandPlata } from "./server";

type Admin = SupabaseClient<Database>;

/* Mesajele de aici le citeste CUMPARATORUL, pe pagina de confirmare: fara diacritice. */

/** Plata nu s-a facut (respinsa, expirata, ori omul a renuntat pe pagina bancii): poate incerca din nou. */
export const MESAJ_PLATA_NEFINALIZATA = "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";
/** Comanda ori setarile magazinului nu s-au putut citi: nu am ajuns sa intrebam banca. */
export const MESAJ_PLATA_NEVERIFICATA =
  "Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.";

/**
 * Unde merge clientul intors de pe pagina ING WebPay: adresa paginii de confirmare a magazinului (simpla, ori cu
 * `status=esuat` si un motiv), ori `null` = acasa (plata necunoscuta, magazin fara pagina, comanda stearsa).
 *
 * Starea platii se INTREABA la ING (cu datele de acces ale magazinului) si se aplica pe acelasi drum ca la cron.
 *
 * ⚠ ADRESA NU E DOVADA. Functia primeste numai id-ul NOSTRU al platii, din calea rutei. Ce a mai adaugat banca ori
 * altcineva in adresa (`orderId`, `status`) si corpul unui POST nu ajung aici deloc: hotaraste numai ce raspunde ING.
 *
 * ⚠ CAND NU SE POATE AFLA NIMIC (ING nu raspunde, datele de acces s-au schimbat), omul merge pe pagina de confirmare,
 * nu pe cea de esec: aceea are un buton de reincercare, iar unui om care poate tocmai a platit nu i se propune sa
 * plateasca din nou. Cronul intreaba din nou in cel mult zece minute.
 */
export async function undeMergeClientulIntorsDeLaIng(admin: Admin, idPlata: string): Promise<string | null> {
  const acasa = (): null => null;
  const { data: rand, error: eP } = await admin.from("ingwebpay_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: "ingwebpay/intoarcere", message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "critical" });
    return acasa();
  }
  const plata = rand as RandPlata;

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    plata.order_id
      ? admin.from("orders").select("id, payment_status").eq("id", plata.order_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("store_settings").select("ingwebpay_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  /*
   * ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar da `//confirm`, adresa PROTOCOL-RELATIVA
   * pe care `new URL` o citeste ca gazda STRAINA. Clientul care tocmai a platit ar fi trimis afara din site.
   */
  if (eB || !biz?.slug || !plata.order_id) {
    if (eB) await logError({ action: "ingwebpay/intoarcere", message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return acasa();
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  const reusita = () => pagini.reusita;
  const esuata = (motiv: string) => pagini.esuata(motiv);

  if (eO || eS) {
    await logError({ action: "ingwebpay/intoarcere", message: `citire picata inainte de verificare: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return esuata(MESAJ_PLATA_NEVERIFICATA);
  }
  if (!order) return acasa();
  if (order.payment_status === "paid") return reusita();

  const cfg = citesteConfigIngwebpay(st?.ingwebpay_config);
  const r = await intreabaSiAplicaIngwebpay(admin, cfg, plata, "intoarcere");
  if (r.fel !== "aplicata") {
    /*
     * Nu stim (ING n-a raspuns, datele de acces s-au schimbat, baza): daca a platit, cronul confirma comanda in
     * cateva minute. Pagina de confirmare arata comanda asa cum e in baza. ⚠ Nu pagina de esec: are un buton de
     * reincercare, iar unui om care poate tocmai a platit nu i se propune sa plateasca din nou.
     */
    await logError({ action: "ingwebpay/intoarcere", message: `starea platii nu s-a putut afla: ${r.fel}: ${r.mesaj}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return reusita();
  }
  /* Platita, pre-autorizata sau inca in verificare 3-D Secure: pagina de confirmare (starea se citeste din baza). */
  if (r.stare === "platita" || r.stare === "preautorizata" || r.stare === "in_curs") return reusita();
  /* Respinsa, expirata, ori inca neplatita (omul a renuntat pe pagina bancii): poate incerca din nou. */
  return esuata(MESAJ_PLATA_NEFINALIZATA);
}
