/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: hotararea de aici e chemata numai din ruta de intoarcere, care ii da
 * clientul de SISTEM si face redirectarea. Sta aici, nu in ruta, ca sa poata fi RULATA in probe, cu baza din memorie si
 * cu banca inlocuita la nivel de `fetch` (`intoarcere.test.ts`): intoarcerea e, alaturi de cron si de notificare,
 * drumul pe care o plata facuta ajunge pe comanda.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { citesteConfigEgenius } from "./config";
import {
  adreseleConfirmarii, intreabaSiAplicaEgenius, noteazaIntoarcereaEgenius, succesulPaginiiTine,
  type RandPlata, type SemnalPagina,
} from "./server";

type Admin = SupabaseClient<Database>;

const ACTIUNE = "egenius/intoarcere";

/* Mesajele de aici le citeste CUMPARATORUL, pe pagina de confirmare: fara diacritice. */

/** Plata nu s-a facut (respinsa, expirata, ori omul a renuntat pe pagina bancii): poate incerca din nou. */
export const MESAJ_PLATA_NEFINALIZATA = "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";
/** Comanda ori setarile magazinului nu s-au putut citi: nu am ajuns sa intrebam banca. */
export const MESAJ_PLATA_NEVERIFICATA =
  "Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.";

/** Ce a adus clientul in adresa de intoarcere. Nimic de aici nu e dovada (vezi `noteazaIntoarcereaEgenius`). */
export type AdusLaIntoarcere = {
  /** `resultIndicator`, pus de banca la o plata reusita. Se compara numai cu cel pastrat pe rand. */
  indicator: string | null;
  /** Ce a strigat pagina-punte cand a trimis omul inapoi. */
  semnal: SemnalPagina | null;
  /** Cauza erorii spusa de biblioteca bancii pe pagina-punte. */
  cauza: string | null;
};

/**
 * Ce a adus adresa de intoarcere, din parametrii ei: `resultIndicator` (pus de banca), `semnal` si `cauza` (puse de
 * pagina-punte). Un semnal necunoscut se arunca; forma indicatorului si a cauzei o judeca `noteazaIntoarcereaEgenius`.
 */
export function adusDinAdresa(parametri: URLSearchParams): AdusLaIntoarcere {
  const semnal = parametri.get("semnal");
  return {
    indicator: parametri.get("resultIndicator"),
    semnal: semnal === "eroare" || semnal === "renuntare" || semnal === "timp" ? semnal : null,
    cauza: parametri.get("cauza"),
  };
}

/**
 * Unde merge clientul intors de pe pagina UniCredit eGenius: adresa paginii de confirmare a magazinului (simpla, ori
 * cu `status=esuat` si un motiv), ori `null` = acasa (plata necunoscuta, magazin fara pagina, comanda stearsa).
 *
 * Starea platii se INTREABA la banca (cu datele de acces ale magazinului) si se aplica pe acelasi drum ca la cron.
 *
 * ⚠ ADRESA NU E DOVADA. Plata se gaseste dupa id-ul NOSTRU din calea rutei. Din ce a mai adus adresa se tine minte
 * numai ce a spus PAGINA (`noteazaIntoarcereaEgenius`), folosit doar in directia prudenta; hotaraste ce raspunde banca.
 *
 * ⚠ CE A SPUS PAGINA SE TINE MINTE INAINTEA ORICAREI ALTE CITIRI. „Reusit”-ul paginii opreste o a doua plata pe
 * comanda (`pornestePlataEgenius`); daca s-ar scrie abia dupa citirea comenzii si a setarilor, o baza care cade tocmai
 * atunci l-ar pierde, iar omul trimis pe pagina de esec ar putea plati din nou.
 *
 * ⚠ CAND NU SE POATE AFLA NIMIC (banca nu raspunde, datele de acces s-au schimbat, raspuns neinteles), omul merge pe
 * pagina de confirmare, nu pe cea de esec: aceea are un buton de reincercare, iar unui om care poate tocmai a platit
 * nu i se propune sa plateasca din nou. Cronul intreaba din nou in cel mult zece minute.
 *
 * ⚠ LA FEL CAT TINE „REUSIT”-UL PAGINII BANCII: chiar daca banca nu arata (inca) bani, omul caruia pagina ei i-a spus
 * ca a platit nu e trimis pe pagina de esec.
 *
 * ⚠ O PLATA FARA SESIUNE N-A AJUNS LA NIMENI (pornirea a fost refuzata ori raspunsul ei s-a pierdut; sesiunea se scrie
 * pe rand inainte ca omul sa fie trimis la plata): nimeni n-a putut plati pe ea, deci omul poate incerca din nou.
 */
export async function undeMergeClientulIntorsDeLaEgenius(admin: Admin, idPlata: string, adus: AdusLaIntoarcere): Promise<string | null> {
  const acasa = (): null => null;
  const { data: rand, error: eP } = await admin.from("egenius_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: ACTIUNE, message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "critical" });
    return acasa();
  }
  const plata = await noteazaIntoarcereaEgenius(admin, rand as RandPlata, adus);

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    plata.order_id
      ? admin.from("orders").select("id, payment_status").eq("id", plata.order_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("store_settings").select("egenius_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  /*
   * ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar da `//confirm`, adresa PROTOCOL-RELATIVA
   * pe care `new URL` o citeste ca gazda STRAINA. Clientul care tocmai a platit ar fi trimis afara din site.
   */
  if (eB || !biz?.slug || !plata.order_id) {
    if (eB) await logError({ action: ACTIUNE, message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return acasa();
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  const paginaASpusReusit = succesulPaginiiTine(plata);

  if (eO || eS) {
    await logError({ action: ACTIUNE, message: `citire picata inainte de verificare: ${(eO ?? eS)!.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return paginaASpusReusit ? pagini.reusita : pagini.esuata(MESAJ_PLATA_NEVERIFICATA);
  }
  if (!order) return acasa();
  if (order.payment_status === "paid") return pagini.reusita;
  if (!plata.sesiune_id) return pagini.esuata(MESAJ_PLATA_NEFINALIZATA);

  const cfg = citesteConfigEgenius(st?.egenius_config);
  const r = await intreabaSiAplicaEgenius(admin, cfg, plata, "intoarcere");
  if (r.fel !== "aplicata") {
    /*
     * Nu stim (banca n-a raspuns ori a refuzat intrebarea, raspuns neinteles, datele de acces s-au schimbat, baza):
     * daca a platit, cronul confirma comanda in cateva minute. Pagina de confirmare arata comanda asa cum e in baza.
     */
    await logError({ action: ACTIUNE, message: `starea platii nu s-a putut afla: ${r.fel}: ${r.mesaj}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return pagini.reusita;
  }
  /* Platita, pre-autorizata sau cu ceva inca in curs la banca (3-D Secure): pagina de confirmare (starea se citeste din baza). */
  if (r.stare === "platita" || r.stare === "preautorizata" || r.stare === "in_curs") return pagini.reusita;
  /* Banca nu arata bani, dar pagina ei a spus „reusit”: nu pagina cu butonul de reincercare (vezi capul functiei). */
  if (paginaASpusReusit) return pagini.reusita;
  /* Respinsa, expirata, ori neplatita (omul a renuntat pe pagina bancii): poate incerca din nou. */
  return pagini.esuata(MESAJ_PLATA_NEFINALIZATA);
}
