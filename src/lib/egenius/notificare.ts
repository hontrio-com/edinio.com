/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: primirea unei notificari se hotaraste aici, ca sa poata fi RULATA in
 * probe, cu baza din memorie si cu banca inlocuita la nivel de `fetch` (`notificare.test.ts`). Ruta
 * `/api/egenius/notificare/<plata>` e numai poarta: id-ul din cale, antetele, clientul de SISTEM si raspunsul.
 *
 * ═══ CE E O NOTIFICARE (ghidul bancii, „Notificari Webhook”) ═══
 *
 * Banca trimite un POST la adresa data in cererea platii (`order.notificationUrl`) cand creeaza ori schimba o
 * tranzactie a comenzii. Livrarea e reusita la un raspuns 200 primit repede (ghidul: in doua secunde); altfel reia,
 * de cel mult 20 de ori in trei zile. Antete: `X-Notification-Secret` (secretul generat de poarta, pe care
 * comerciantul il scrie in configurare), `X-Notification-ID` (acelasi la reluari), `X-Notification-Attempt`.
 *
 * ⚠ DIN NOTIFICARE NU SE CREDE NIMIC: nici starea, nici sumele. Chiar ghidul spune ca notificarile nu sunt pentru
 * sisteme critice ori reconciliere. Corpul NU se citeste deloc. O notificare primita pune numai SEMNUL ca plata e de
 * intrebat (`noteazaNotificareaEgenius`); apoi se intreaba banca si se aplica raspunsul ei, ca pe orice alt drum.
 *
 * ⚠ SE RASPUNDE INAINTE DE A INTREBA BANCA. Intrebarea poate tine pana la 25 de secunde, iar banca asteapta
 * raspunsul nostru numai doua. Semnul e deja scris cand raspundem: daca intrebarea de dupa nu se mai face (functia e
 * oprita) ori nu afla nimic, cronul intreaba plata la rularea urmatoare.
 *
 * ═══ CINE E PRIMIT ═══
 *
 * Numai o cerere care poarta, in antet, secretul notificarilor salvat ACUM de magazinul platii, comparat in timp
 * constant. Fara secret salvat (magazinul nu primeste notificari), cu notificarile oprite, cu alt ID de comerciant
 * decat al platii (secretul e al contului) ori cu un secret nepotrivit: 401, nimic scris.
 *
 * ⚠ UN ID DE PLATA NECUNOSCUT PRIMESTE ACELASI 401: raspunsul nu spune daca plata exista.
 */

import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigEgenius, secretulNotificarilorEgenius } from "./config";
import { intreabaSiAplicaEgenius, noteazaNotificareaEgenius, type RandPlata } from "./server";

type Admin = SupabaseClient<Database>;

const ACTIUNE = "egenius/notificare";

/** Ce a adus cererea in antete. */
export type AnteteNotificare = {
  /** `X-Notification-Secret`. */
  secret: string | null;
  /** `X-Notification-ID`: acelasi la reluarile aceleiasi notificari. */
  id: string | null;
  /** `X-Notification-Attempt`: a cata incercare de livrare e. */
  incercare: string | null;
};

export type RaspunsNotificare =
  /** Semnul e scris: se raspunde 200, apoi se cheama `dupa` (intreaba banca si aplica raspunsul). */
  | { fel: "primita"; dupa: () => Promise<void> }
  /** Nu e o notificare a bancii pentru o plata de-a noastra (ori nu o putem dovedi): 401, nimic scris. */
  | { fel: "neautorizata" }
  /** Baza n-a raspuns: 503, banca reia. */
  | { fel: "reincearca" };

/** Secretul primit e chiar cel salvat? Comparat in timp constant. */
function acelasiSecret(salvat: string, primit: string | null): boolean {
  if (!primit) return false;
  const a = Buffer.from(salvat, "utf8");
  const b = Buffer.from(primit, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Primeste o notificare a bancii despre plata `idPlata` (vezi capul fisierului).
 *
 * ⚠ UN SECRET NEPOTRIVIT PE O PLATA A UNUI MAGAZIN CARE ASTEAPTA NOTIFICARI lasa o urma in jurnal (de cel mult trei
 * ori pe ora pe magazin): cazul de zi cu zi e un secret copiat gresit, cu care NICIO notificare nu mai e primita.
 * Platile merg si fara ele (intoarcerea clientului si cronul), deci altfel nu ar afla nimeni.
 */
export async function primesteNotificareaEgenius(admin: Admin, idPlata: string, antete: AnteteNotificare): Promise<RaspunsNotificare> {
  const { data: rand, error: eP } = await admin.from("egenius_plati").select("*").eq("id", idPlata).maybeSingle();
  if (eP) {
    await logError({ action: ACTIUNE, message: `plata nu s-a putut citi: ${eP.message}`, details: { plata: idPlata }, severity: "error" });
    return { fel: "reincearca" };
  }
  if (!rand) return { fel: "neautorizata" };
  const plata = rand as RandPlata;

  const { data: st, error: eS } = await admin.from("store_settings").select("egenius_config").eq("business_id", plata.business_id).maybeSingle();
  if (eS) {
    await logError({ action: ACTIUNE, message: `setarile magazinului nu s-au putut citi: ${eS.message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { fel: "reincearca" };
  }
  const cfg = citesteConfigEgenius(st?.egenius_config);
  /* Secretul e al contului de comerciant: unul salvat pentru alt ID nu dovedeste nimic despre plata asta. */
  const secret = cfg.merchant_id === plata.merchant_id ? secretulNotificarilorEgenius(cfg) : null;
  if (secret === null) return { fel: "neautorizata" };
  if (!acelasiSecret(secret, antete.secret)) {
    if ((await consumaLimita(`egenius-notificare-secret:${plata.business_id}`, 3, 3600)).permis) {
      await logError({
        action: ACTIUNE,
        message: antete.secret
          ? "notificare cu alt secret decat cel salvat de magazin; nu a fost primita"
          : "notificare fara antetul secretului; nu a fost primita",
        details: { plata: plata.id },
        businessId: plata.business_id,
        severity: "warning",
      });
    }
    return { fel: "neautorizata" };
  }

  const notata = await noteazaNotificareaEgenius(admin, plata, { idNotificare: antete.id, incercare: antete.incercare });
  if (!notata) {
    await logError({ action: ACTIUNE, message: "semnul notificarii nu s-a putut scrie; banca o va trimite din nou", details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
    return { fel: "reincearca" };
  }
  return {
    fel: "primita",
    dupa: async () => {
      try {
        /* Orice alt rezultat decat „aplicata” lasa semnul pe plata: cronul o intreaba la rularea urmatoare. */
        await intreabaSiAplicaEgenius(admin, cfg, notata, "notificare");
      } catch (e) {
        await logError({ action: ACTIUNE, message: `intrebarea de dupa notificare a cazut: ${(e as Error).message}`, details: { plata: plata.id }, businessId: plata.business_id, severity: "error" });
      }
    },
  };
}
