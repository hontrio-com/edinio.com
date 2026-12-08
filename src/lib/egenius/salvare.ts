/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/egenius.actions.ts`), dupa ce si-au verificat omul.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import {
  areParolaInClarEgenius, citesteConfigEgenius, ETICHETA_OPERATIE_EGENIUS, planulSalvariiEgenius, urmareaVerificariiEgenius,
  type CampEgenius, type EgeniusConfig, type PeticEgenius,
} from "./config";
import { verificaDateleDeAccesEgenius } from "./client";
import { noteazaAccesulRefuzatEgenius, noteazaPrimireaEgenius } from "./server";

/**
 * ═══ SALVAREA CONFIGURARII UNICREDIT EGENIUS SI „VERIFICA LEGATURA” ═══
 *
 * Singurele doua locuri din care un OM trimite datele de acces la banca. Regula intreaga, cu motivul ei: antetul din
 * `config.ts` („Datele de acces refuzate nu se mai trimit”). Aici e numai ordinea pasilor:
 *
 *   1. Se citeste configurarea salvata, cu cheia de serviciu (secretele in clar).
 *   2. Se hotaraste ce face salvarea (`planulSalvariiEgenius`): gresita, numai comutatoare, ori o verificare la banca.
 *   3. Verificarea e O SINGURA cerere (`verificaDateleDeAccesEgenius`), sub un plafon pe magazin (sase pe ora).
 *   4. Urmarea (`urmareaVerificariiEgenius`): primite -> se scriu, cu versiune noua, cu intrerupatorul sters si cu
 *      felurile de plata ingaduite contului; refuzate ori fel neingaduit -> nu se scrie nimic; nelamurit -> se scriu
 *      neverificate (prima plata le incearca, iar un refuz pune intrerupatorul).
 *   5. Scrierea e un PETIC imbinat in baza (`jsonb_merge_config`): comutatoarele nu pot sterge un intrerupator pus de
 *      cron cu o clipa inainte. Dupa scriere se RECITESTE: functia iese tacut cand magazinul n-are rand de setari.
 *
 * ⚠ O PAROLA REFUZATA LA SALVARE NU OPRESTE DATELE SALVATE: ea nu spune nimic despre parola de dinainte. (La ING le
 * oprea, fiindca ING blocheaza utilizatorul dupa trei parole gresite; ghidul eGenius nu spune asa ceva.)
 */

type Admin = SupabaseClient<Database>;

const ACTIUNE_SALVARE = "egenius/salvare";
const ACTIUNE_VERIFICARE = "egenius/verificare";

/** Cate verificari trimise la banca lasa un magazin intr-o ora, oricum ar raspunde ea. */
export const VERIFICARI_EGENIUS_PE_ORA = 6;

export type LimitaVerificarilorEgenius = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

export type OptiuniVerificareEgenius = {
  /** Cine cere, pentru jurnalul de erori. */
  userId?: string | null;
  /** Limitatorul (cel durabil, din oficiu). Il inlocuiesc probele. */
  limita?: LimitaVerificarilorEgenius;
};

export type RezultatSalvareEgenius =
  | {
    success: true;
    /** `true` = banca a primit datele acum; `false` = salvate NEverificate; `null` = nu s-a trimis nimic (numai comutatoare). */
    verificata: boolean | null;
    /** Datele de acces salvate sunt refuzate de banca: platile raman oprite pana scrie omul parola din nou. */
    oprita: boolean;
    avertisment?: string;
  }
  /** Nimic nu s-a salvat. La `operatie`, felul de plata ales nu e ingaduit contului (spus de banca ori stiut). */
  | { success: false; fel: "gresit"; error: string; camp?: CampEgenius }
  /** Banca a refuzat datele scrise. Nimic nu s-a salvat. `oprite` = datele salvate erau deja refuzate. */
  | { success: false; fel: "refuzate"; error: string; oprite: boolean }
  | { success: false; fel: "eroare"; error: string };

export type RezultatVerificareLegaturaEgenius =
  | { fel: "buna" }
  /** Banca a primit datele salvate, dar felul de plata ales nu e ingaduit contului: platile ar fi respinse. */
  | { fel: "neingaduita"; mesaj: string }
  /** Banca a refuzat datele salvate ACUM: platile sunt oprite, comerciantul e anuntat. */
  | { fel: "credentiale"; mesaj: string }
  /** Datele erau deja refuzate: nu s-a trimis nimic. */
  | { fel: "oprita"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string }
  | { fel: "eroare"; mesaj: string };

const NECITITA = "Nu am putut citi configurarea salvată. Reîncearcă.";
const PREA_DES = "Ai cerut prea multe verificări la UniCredit eGenius într-o oră. Așteaptă puțin, apoi încearcă din nou.";
const NESCRISA = "Configurarea nu s-a putut salva. Reîncarcă pagina și încearcă din nou.";

async function citesteSalvata(admin: Admin, businessId: string): Promise<{ ok: true; areRand: boolean; cfg: EgeniusConfig } | { ok: false }> {
  const { data, error } = await admin.from("store_settings").select("egenius_config").eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, areRand: !!data, cfg: citesteConfigEgenius(data?.egenius_config ?? null) };
}

/**
 * Scrie peticul si verifica, recitind, ca fiecare camp din el a ajuns in baza. `jsonb_merge_config` iese tacut cand
 * magazinul n-are rand de setari, iar o alta salvare facuta in aceeasi clipa poate scrie peste.
 *
 * Ce se asteapta la recitire e peticul trecut prin ACELASI cititor (`citesteConfigEgenius`): un secret sters anume
 * (`null`) se citeste gol, iar felurile ingaduite se citesc in ordinea lor stiuta.
 */
async function scrieSiReciteste(admin: Admin, businessId: string, petic: PeticEgenius, optiuni: OptiuniVerificareEgenius): Promise<boolean> {
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId, p_column: "egenius_config", p_patch: petic as unknown as Json,
  });
  if (error) {
    await logError({
      action: ACTIUNE_SALVARE, message: `configurarea UniCredit eGenius nu s-a scris: ${error.message}`,
      details: { campuri: Object.keys(petic) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  const dupa = await citesteSalvata(admin, businessId);
  if (!dupa.ok) {
    await logError({
      action: ACTIUNE_SALVARE, message: "configurarea UniCredit eGenius s-a trimis la scriere, dar nu s-a putut reciti",
      details: { campuri: Object.keys(petic) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  const scrisa = dupa.cfg as Record<string, unknown>;
  const asteptata = citesteConfigEgenius(petic) as Record<string, unknown>;
  const lipsa = Object.keys(petic).filter((camp) => JSON.stringify(scrisa[camp]) !== JSON.stringify(asteptata[camp]));
  if (lipsa.length > 0) {
    await logError({
      action: ACTIUNE_SALVARE, message: "configurarea UniCredit eGenius nu s-a scris intreaga (recitita, difera de petic)",
      details: { campuri: lipsa }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  return true;
}

/** Raspunsul clientului bancii, incheiat ca o propozitie (unele mesaje se termina cu un fragment din raspuns). */
function propozitie(mesaj: string): string {
  const m = mesaj.trim();
  return /[.!?]$/.test(m) ? m : `${m}.`;
}

/**
 * Salveaza configurarea UniCredit eGenius scrisa in panou.
 *
 * ⚠ `input` VINE DIN BROWSER: se citeste numai prin `planulSalvariiEgenius`, care ia din el cele sase campuri ale
 * formularului. Versiunea datelor de acces, `legatura_verificata`, felurile ingaduite si intrerupatorul nu se pot
 * scrie de acolo.
 */
export async function salveazaEgenius(
  admin: Admin,
  businessId: string,
  input: unknown,
  optiuni: OptiuniVerificareEgenius = {},
): Promise<RezultatSalvareEgenius> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { success: false, fel: "eroare", error: NECITITA };
  /* Fara rand de setari peticul n-ar avea unde se scrie: se afla INAINTE de a trimite parola la banca. */
  if (!salvata.areRand) {
    await logError({
      action: ACTIUNE_SALVARE, message: "magazinul nu are rand in store_settings: configurarea UniCredit eGenius nu are unde se scrie",
      businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return { success: false, fel: "eroare", error: NESCRISA };
  }
  const vechea = salvata.cfg;

  const plan = planulSalvariiEgenius(vechea, input);
  if (plan.fel === "gresit") return { success: false, fel: "gresit", error: plan.mesaj, ...(plan.camp ? { camp: plan.camp } : {}) };

  if (plan.fel === "comutatoare") {
    /* Nimic nu pleaca la banca. Datele de acces si intrerupatorul nu sunt in petic. */
    if (!(await scrieSiReciteste(admin, businessId, plan.petic, optiuni))) return { success: false, fel: "eroare", error: NESCRISA };
    return {
      success: true, verificata: null, oprita: plan.ramaneOprita,
      ...(plan.ramaneOprita
        ? { avertisment: "Am salvat, dar plățile prin UniCredit eGenius rămân oprite: banca a refuzat datele de acces salvate. Scrie din nou parola API și salvează." }
        : {}),
    };
  }

  const date = plan.date;
  if (!(await (optiuni.limita ?? consumaLimita)(`egenius-verificare:${businessId}`, VERIFICARI_EGENIUS_PE_ORA, 3600)).permis) {
    return { success: false, fel: "eroare", error: PREA_DES };
  }

  /* ⚠ O SINGURA cerere. De aici incolo, orice ar raspunde banca, parola scrisa nu mai pleaca a doua oara. */
  const v = await verificaDateleDeAccesEgenius({ merchant_id: date.merchant_id, api_password: date.api_password });
  if (v.fel === "credentiale") {
    const oprite = !!vechea.acces_refuzat_la;
    return {
      success: false, fel: "refuzate", oprite,
      error: `${propozitie(v.mesaj)} Nu am salvat nimic.`
        + (oprite
          ? " Plățile prin UniCredit eGenius rămân oprite până când banca primește o parolă scrisă de tine."
          : vechea.merchant_id ? " Datele de acces salvate înainte au rămas neschimbate." : ""),
    };
  }

  const urmare = urmareaVerificariiEgenius(date, v, randomUUID(), plan.contNou);
  /* `refuzate` s-a intors mai sus: aici „nimic” e numai felul de plata pe care banca nu-l ingaduie contului. */
  if (urmare.fel === "nimic") return { success: false, fel: "gresit", camp: "operatie", error: "mesaj" in urmare ? urmare.mesaj : NESCRISA };

  if (!(await scrieSiReciteste(admin, businessId, urmare.petic, optiuni))) return { success: false, fel: "eroare", error: NESCRISA };
  if (v.fel === "buna") return { success: true, verificata: true, oprita: false };
  return {
    success: true, verificata: false, oprita: false,
    avertisment: `Am salvat datele, dar nu am putut verifica legătura cu UniCredit eGenius: ${propozitie(v.mesaj)} `
      + "Prima plată le va încerca: dacă banca le refuză, oprim plățile și te anunțăm. Poți apăsa „Verifică legătura” când banca răspunde din nou.",
  };
}

/**
 * „Verifica legatura”: o intrebare la banca cu datele de acces SALVATE. Nu primeste nimic din formular: o parola
 * scrisa acum se verifica la salvare.
 *
 * ⚠ CU DATELE REFUZATE NU SE TRIMITE NIMIC: butonul nu e o cale de a mai incerca o data aceeasi parola.
 * ⚠ SCRIE: bifeaza legatura verificata (primite) ori pune intrerupatorul si anunta comerciantul (refuzate). De aceea
 * actiunea care o cheama cere dreptul de a administra integrarile, nu doar de a le vedea.
 * ⚠ Felurile ingaduite aflate aici NU se scriu (le scrie numai salvarea unei parole): daca felul ales nu e printre
 * ele, omul afla, iar alegerea o face el, salvand.
 */
export async function verificaLegaturaSalvataEgenius(
  admin: Admin,
  businessId: string,
  optiuni: OptiuniVerificareEgenius = {},
): Promise<RezultatVerificareLegaturaEgenius> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { fel: "eroare", mesaj: NECITITA };
  const cfg = salvata.cfg;
  if (!cfg.merchant_id || !cfg.api_password) {
    return { fel: "eroare", mesaj: "Nu există date de acces salvate. Scrie ID-ul de comerciant și parola API, apoi salvează: le verificăm atunci." };
  }
  if (cfg.acces_refuzat_la) {
    return {
      fel: "oprita",
      mesaj: "UniCredit eGenius a refuzat datele de acces salvate, deci nu le mai trimitem. Scrie din nou parola API și salvează: o verificăm atunci.",
    };
  }
  if (!areParolaInClarEgenius(cfg)) return { fel: "eroare", mesaj: "Parola salvată nu se mai poate citi. Scrie din nou parola API și salvează." };
  if (!(await (optiuni.limita ?? consumaLimita)(`egenius-verificare:${businessId}`, VERIFICARI_EGENIUS_PE_ORA, 3600)).permis) {
    return { fel: "eroare", mesaj: PREA_DES };
  }

  const v = await verificaDateleDeAccesEgenius({ merchant_id: cfg.merchant_id, api_password: cfg.api_password });
  if (v.fel === "buna") {
    await noteazaPrimireaEgenius(admin, { businessId, merchantId: cfg.merchant_id, versiune: cfg.versiune_acces, actiune: ACTIUNE_VERIFICARE });
    if (v.operatii && !v.operatii.includes(cfg.operatie)) {
      const ce = v.operatii.map((op) => ETICHETA_OPERATIE_EGENIUS[op]).join(" și ");
      return {
        fel: "neingaduita",
        mesaj: `Legătura merge, dar banca spune că acest cont îngăduie numai: ${ce}. Ai ales ${ETICHETA_OPERATIE_EGENIUS[cfg.operatie]}, `
          + "deci plățile ar fi respinse. Alege felul îngăduit și salvează, ori cere băncii să-l deschidă pe celălalt.",
      };
    }
    return { fel: "buna" };
  }
  if (v.fel === "credentiale") {
    const urma = await noteazaAccesulRefuzatEgenius(admin, cfg, { businessId, raspuns: v.mesaj, actiune: ACTIUNE_VERIFICARE, deUnde: "verificare" });
    /*
     * „Am oprit” numai daca oprirea chiar s-a pus acum: un refuz sosit pentru date inlocuite intre timp (alta salvare)
     * nu opreste datele noi, iar o baza care n-a putut nota refuzul n-a oprit nimic.
     */
    return {
      fel: "credentiale",
      mesaj: `${propozitie(v.mesaj)} `
        + (urma.opritAcum
          ? "Am oprit plățile prin UniCredit eGenius până când banca primește o parolă scrisă de tine: scrie parola API corectă și salvează."
          : "Scrie parola API corectă și salvează."),
    };
  }
  return { fel: "necunoscut", mesaj: `Nu am putut verifica legătura cu UniCredit eGenius: ${propozitie(v.mesaj)} Nu am schimbat nimic. Încearcă din nou peste câteva minute.` };
}
