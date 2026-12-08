/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: hotararea de aici e chemata numai din ruta de intoarcere, care ii da
 * clientul de SISTEM si face redirectarea. Sta aici, nu in ruta, ca sa poata fi RULATA in probe, cu baza din memorie si
 * cu banca inlocuita la nivel de `fetch` (`intoarcere.test.ts`): intoarcerea e, alaturi de cron, drumul pe care o
 * plata facuta ajunge pe comanda. Fara serviciu web, e SINGURUL drum.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigGpwebpay, mediulGp, type GpwebpayConfig } from "./config";
import { citesteCheiaPublicaGpe } from "./semnatura";
import { MOTIV_SEMNATURA_NEVERIFICATA_GP, desfaCampurileGp, verificaIntoarcereaGp, type VerdictIntoarcereGp } from "./raspuns";
import { sensulIntoarceriiGp, type StarePlataGp } from "./stari";
import {
  adreseleConfirmarii, aplicaRezultatSemnatGp, inchideNepornitaGp, intreabaSiAplicaGp, noteazaIntoarcereaGp,
  spuneSemnaturaNeverificata, succesulSemnatTine,
  type NepornitaGp, type RandPlata,
} from "./server";

type Admin = SupabaseClient<Database>;

const ACTIUNE = "gpwebpay/intoarcere";

/* Mesajele de aici le citeste CUMPARATORUL, pe pagina de confirmare: fara diacritice. */

/** Plata nu s-a facut (respinsa, expirata, ori omul a renuntat pe pagina bancii): poate incerca din nou. */
export const MESAJ_PLATA_NEFINALIZATA = "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";
/** Banca a respins formularul platii: plata n-a pornit. */
export const MESAJ_PLATA_NEPORNITA = "Banca nu a putut porni plata. Incearca din nou peste cateva momente sau alege alta metoda de plata.";
/** Comanda ori setarile magazinului nu s-au putut citi: nu am ajuns sa aflam ce s-a intamplat. */
export const MESAJ_PLATA_NEVERIFICATA =
  "Nu am putut verifica plata. Daca ai platit, comanda se confirma in cateva minute; altfel scrie magazinului.";

/** Ce a adus clientul la intoarcere: octetii raspunsului bancii (partea de dupa `?`, ori corpul formularului). */
export type AdusLaIntoarcereGp = { octeti: Uint8Array; prin: "adresa" | "corp" };

/**
 * Cate intoarceri ale ACELEIASI plati se lamuresc intr-o ora (cu intrebare la banca si cu urma in istoric). Un om se
 * intoarce o data, de doua ori; adresa insa o poate chema oricine are id-ul platii, iar fiecare intoarcere intreaba
 * serviciul web cu cheile magazinului. Peste plafon, un raspuns SEMNAT se aplica tot (fara intrebare); restul nu mai
 * lasa nicio urma, iar omul merge dupa ce stie deja randul.
 */
const INTOARCERI_PE_ORA = 12;

/** Ce SCRIE in raspuns, fara sa fie verificat: numai pentru urma platii. */
function campScris(primite: readonly (readonly [string, Buffer])[], nume: string): string {
  const v = primite.find(([n]) => n === nume)?.[1];
  return v ? v.toString("latin1").replace(/[^\x20-\x7E]/g, "?").slice(0, 10) : "";
}

/**
 * Verdictul raspunsului adus de client (`verificaIntoarcereaGp`), cu configurarea de acum.
 *
 * ⚠ SE VERIFICA NUMAI CU CERTIFICATUL GPE AL ACELUIASI CONT SI MEDIU CA PLATA. Dupa o trecere de la test la real
 * (ori alt numar de comerciant), semnatura ar „pica” din pricina certificatului, nu a raspunsului: plata ramane
 * neverificata din raspuns, si se lamureste intreband serviciul web (ori din portal).
 */
export function verdictulIntoarcerii(plata: Pick<RandPlata, "id" | "numar" | "merchant_number" | "mediu">, cfg: GpwebpayConfig | null, adus: AdusLaIntoarcereGp): VerdictIntoarcereGp {
  const desfacute = desfaCampurileGp(adus.octeti);
  if (!desfacute.ok) return { fel: "neverificat", motiv: desfacute.motiv, prcode: "", srcode: "", necunoscute: [] };
  const primite = desfacute.campuri;
  if (primite.length === 0) return { fel: "fara_date" };
  const neverificat = (motiv: string): VerdictIntoarcereGp =>
    ({ fel: "neverificat", motiv, prcode: campScris(primite, "PRCODE"), srcode: campScris(primite, "SRCODE"), necunoscute: [] });
  if (!cfg) return neverificat("setarile magazinului nu s-au putut citi");
  if (!cfg.merchant_number || cfg.merchant_number !== plata.merchant_number || mediulGp(cfg) !== plata.mediu) {
    return neverificat("configurarea GP webpay e alta decat cea cu care a pornit plata");
  }
  const cheie = citesteCheiaPublicaGpe(cfg.cheie_publica_gpe);
  if (!cheie.ok) return neverificat("certificatul GP webpay salvat nu se poate citi");
  return verificaIntoarcereaGp(primite, { idPlata: plata.id, numar: String(plata.numar), merchantNumber: plata.merchant_number }, cheie.cheie);
}

/**
 * Unde merge clientul intors de pe pagina GP webpay: adresa paginii de confirmare a magazinului (simpla, ori cu
 * `status=esuat` si un motiv), ori `null` = acasa (plata necunoscuta, magazin fara pagina, comanda stearsa).
 *
 * ═══ CE SE CREDE ═══
 *
 * Raspunsul adus de client se crede NUMAI verificat (`DIGEST` si `DIGEST1` cu certificatul GPE, numarul si `MD` ale
 * platii din adresa). Adevarul despre bani il spune serviciul web, cand se poate intreba; raspunsul semnat se APLICA
 * numai cand serviciul web nu poate raspunde (nu e pornit pentru cont, tace, cheile i-au fost respinse). E mecanismul
 * principal al specificatiei: pentru un magazin fara serviciu web, e singura stire despre plata.
 *
 * ⚠ CE A ADUS CLIENTUL SE TINE MINTE INAINTEA ORICAREI HOTARARI (`noteazaIntoarcereaGp`): „reusit”-ul semnat opreste o
 * a doua plata pe comanda (`pornestePlataGp`) si inchiderea randului dupa timp, chiar daca restul cade.
 *
 * ⚠ UN „FORMULAR RESPINS” SEMNAT (`nepornita`) SE INTREABA INTAI LA SERVICIUL WEB, cand se poate: clientul poate
 * trimite din nou la GPE, modificat, formularul unei plati deja facute, iar raspunsul semnat al GPE ar spune atunci
 * „semnatura gresita” pentru o plata platita. Serviciul web stie adevarul (`intreabaSiAplicaGp` cu `nepornita`).
 *
 * ⚠ CAND NU SE POATE AFLA NIMIC, omul merge pe pagina de confirmare, nu pe cea de esec (ca la eGenius): aceea are un
 * buton de reincercare, iar unui om care poate tocmai a platit nu i se propune sa plateasca din nou. La fel cat tine
 * „reusit”-ul semnat (`succesulSemnatTine`).
 */
export async function undeMergeClientulIntorsDeLaGp(admin: Admin, idPlata: string, adus: AdusLaIntoarcereGp): Promise<string | null> {
  const acasa = (): null => null;
  const { data: rand, error: eP } = await admin.from("gpwebpay_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP || !rand) {
    if (eP) await logError({ action: ACTIUNE, message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "critical" });
    return acasa();
  }
  let plata = rand as RandPlata;

  const [{ data: biz, error: eB }, { data: order, error: eO }, { data: st, error: eS }] = await Promise.all([
    admin.from("businesses").select("slug").eq("id", plata.business_id).maybeSingle(),
    plata.order_id
      ? admin.from("orders").select("id, payment_status").eq("id", plata.order_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    admin.from("store_settings").select("gpwebpay_config").eq("business_id", plata.business_id).maybeSingle(),
  ]);
  const cfg = eS ? null : citesteConfigGpwebpay(st?.gpwebpay_config ?? null);
  const v = verdictulIntoarcerii(plata, cfg, adus);
  const permis = (await consumaLimita(`gpwebpay-intoarcere:${plata.id}`, INTOARCERI_PE_ORA, 3600)).permis;
  if (permis || v.fel === "verificat") plata = await noteazaIntoarcereaGp(admin, plata, v, adus.prin);
  /* Numai semnatura care chiar nu se verifica: un text stricat pe drum de server nu e vina certificatului. */
  if (permis && v.fel === "neverificat" && v.motiv === MOTIV_SEMNATURA_NEVERIFICATA_GP) {
    await spuneSemnaturaNeverificata(admin, plata, ACTIUNE, "intoarcere");
  }

  /*
   * ⚠ Fara slug nu exista pagina de confirmare: `/${""}/confirm` ar da `//confirm`, adresa PROTOCOL-RELATIVA pe care
   * `new URL` o citeste ca gazda STRAINA. Clientul care tocmai a platit ar fi trimis afara din site.
   */
  if (eB || !biz?.slug || !plata.order_id) {
    if (eB) await logError({ action: ACTIUNE, message: `magazinul nu s-a putut citi: ${eB.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return acasa();
  }
  const pagini = adreseleConfirmarii(biz.slug, plata.order_id);
  const scrisReusit = v.fel === "neverificat" && v.prcode === "0";
  if (eO || !cfg) {
    await logError({ action: ACTIUNE, message: `citire picata inainte de verificare: ${(eO ?? eS)?.message ?? "fara raspuns"}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "critical" });
    return succesulSemnatTine(plata) || scrisReusit ? pagini.reusita : pagini.esuata(MESAJ_PLATA_NEVERIFICATA);
  }
  if (!order) return acasa();
  const sens = v.fel === "verificat" ? sensulIntoarceriiGp(v.prcode, v.srcode) : null;
  /* Comanda e deja platita: fara un raspuns semnat nu e nimic de aflat (o plata in plus o gaseste cronul). */
  if (order.payment_status === "paid" && !sens) return pagini.reusita;
  /* Formularul nu s-a dat niciodata: nimeni n-a putut plati pe plata asta. */
  if (!plata.trimisa_la) return pagini.esuata(MESAJ_PLATA_NEFINALIZATA);

  const nepornita: NepornitaGp | undefined = v.fel === "verificat" && sens?.fel === "nepornita" ? { prcode: v.prcode, srcode: v.srcode } : undefined;
  const semnat = sens && (sens.fel === "platita" || sens.fel === "respinsa" || sens.fel === "expirata") ? sens : null;
  let stare: StarePlataGp | null = null;
  if (permis) {
    const r = await intreabaSiAplicaGp(admin, cfg, plata, "intoarcere", nepornita);
    if (r.fel === "aplicata") {
      stare = r.stare;
    } else {
      if (r.fel !== "sarita") {
        await logError({ action: ACTIUNE, message: `starea platii nu s-a putut afla de la serviciul web: ${r.fel}: ${r.mesaj}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
      }
      /*
       * Serviciul web nu poate lamuri (nu e pornit, cheile i-au fost respinse, tace): raspunsul semnat e stirea. Nu si
       * cand a raspuns ceva neinteles (`nelamurita`): doua raspunsuri ale bancii care nu se potrivesc nu marcheaza nimic.
       */
      if (nepornita && (r.fel === "sarita" || r.fel === "refuz")) {
        stare = (await inchideNepornitaGp(admin, plata, { ...nepornita, cheile: r.fel === "refuz" || cfg.chei_refuzate_la ? "refuzate" : "nestiute" })).stare as StarePlataGp;
      } else if (semnat && r.fel !== "nelamurita") {
        const a = await aplicaRezultatSemnatGp(admin, plata, semnat);
        if (a.fel === "aplicata") stare = a.stare;
      }
    }
  } else if (semnat) {
    /* Peste plafon: fara intrebare la banca, dar raspunsul semnat se aplica (e al platii, si nu costa nimic). */
    const a = await aplicaRezultatSemnatGp(admin, plata, semnat);
    if (a.fel === "aplicata") stare = a.stare;
  } else {
    stare = plata.stare as StarePlataGp;
  }

  /* Platita, pre-autorizata sau cu ceva inca in curs la banca (3-D Secure): pagina de confirmare (citeste din baza). */
  if (stare === "platita" || stare === "preautorizata" || stare === "in_curs") return pagini.reusita;
  /* GPE a semnat „reusit” (ori banca n-a confirmat inca): nu pagina cu butonul de reincercare. */
  if (succesulSemnatTine(plata)) return pagini.reusita;
  if (stare === "eroare" || (stare === null && nepornita)) return pagini.esuata(MESAJ_PLATA_NEPORNITA);
  if (stare === "respinsa" || stare === "expirata") return pagini.esuata(MESAJ_PLATA_NEFINALIZATA);
  /* Raspunsul semnat spune ca plata nu s-a facut, iar randul nu s-a putut scrie: omul poate incerca din nou. */
  if (stare === null && semnat && semnat.fel !== "platita") return pagini.esuata(MESAJ_PLATA_NEFINALIZATA);
  /*
   * Nu stim (serviciul web tace ori nu e pornit, raspuns neverificat, baza): daca a platit, comanda se confirma cand
   * aflam. Pagina de confirmare arata comanda asa cum e in baza, cu butonul de reincercare.
   */
  return pagini.reusita;
}
