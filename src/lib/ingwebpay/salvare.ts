/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/ingwebpay.actions.ts`), dupa ce si-au verificat omul.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import {
  acelasiContIng, areParolaInClar, cereConfirmareIng, citesteConfigIngwebpay, planulSalvariiIng, refuzuriDeLuatInSeama, urmareaVerificariiIng,
  type CampIngwebpay, type IngwebpayConfig, type PeticIngwebpay,
} from "./config";
import { verificaDateleDeAccesIng } from "./client";
import { noteazaAccesulRefuzatIng, noteazaPrimireaIng, noteazaVerificareaNeprimitaIng, refuzurileContuluiIng } from "./server";

/**
 * ═══ SALVAREA CONFIGURARII ING WEBPAY SI „VERIFICA LEGATURA” ═══
 *
 * Singurele doua locuri din care un OM trimite datele de acces la ING. Regula intreaga, cu motivul ei (trei parole
 * gresite la rand blocheaza utilizatorul la banca): antetul din `config.ts`. Aici e numai ordinea pasilor:
 *
 *   1. Se citeste configurarea salvata, cu cheia de serviciu (parola in clar).
 *   2. Se hotaraste ce face salvarea (`planulSalvariiIng`): gresita, numai comutatoare, ori o verificare la ING.
 *   3. ⚠ Inaintea unei verificari se citeste SOCOTEALA contului (`ingwebpay_refuzuri`). De la doua verificari
 *      neprimite in sus, cererea pleaca numai cu confirmarea omului. Daca socoteala nu se poate citi, nu pleaca nimic.
 *   4. Verificarea e O SINGURA cerere (`verificaDateleDeAccesIng`).
 *   5. Urmarea (`urmareaVerificariiIng`): primite -> se scriu, cu versiune noua si cu intrerupatorul sters;
 *      refuzate -> nu se scrie nimic, se numara, iar daca parola era pentru utilizatorul salvat se opresc si datele
 *      salvate; nelamurit -> se scriu neverificate numai pentru un cont fara refuzuri.
 *   6. Scrierea e un PETIC imbinat in baza (`jsonb_merge_config`), nu o rescriere a configurarii: comutatoarele nu
 *      pot sterge un intrerupator pus de cron cu o clipa inainte. Dupa scriere se RECITESTE: functia iese tacut cand
 *      magazinul n-are rand de setari.
 */

type Admin = SupabaseClient<Database>;

const ACTIUNE_SALVARE = "ingwebpay/salvare";
const ACTIUNE_VERIFICARE = "ingwebpay/verificare";

/** Cate verificari trimise la ING lasa un magazin intr-o ora, oricum ar raspunde banca. */
export const VERIFICARI_ING_PE_ORA = 6;

export type LimitaVerificarilorIng = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

export type OptiuniVerificareIng = {
  /** Omul a vazut cate verificari nu a primit ING si a cerut-o totusi pe aceasta. */
  confirmat?: boolean;
  /** Cine cere, pentru jurnalul de erori. */
  userId?: string | null;
  /** Limitatorul (cel durabil, din oficiu). Il inlocuiesc probele. */
  limita?: LimitaVerificarilorIng;
};

export type RezultatSalvareIng =
  | {
    success: true;
    /** `true` = ING a primit datele acum; `false` = salvate NEverificate; `null` = nu s-a trimis nimic (numai comutatoare). */
    verificata: boolean | null;
    /** Datele de acces salvate sunt refuzate de ING: platile raman oprite pana scrie omul parola din nou. */
    oprita: boolean;
    avertisment?: string;
  }
  | { success: false; fel: "gresit"; error: string; camp?: CampIngwebpay }
  /** Nimic nu a plecat la ING: omul trebuie sa confirme (a treia verificare neprimita poate bloca utilizatorul). */
  | { success: false; fel: "confirmare"; error: string; refuzuri: number }
  /** ING a refuzat datele scrise. Nimic nu s-a salvat. `oprite` = si datele salvate sunt (acum ori dinainte) oprite. */
  | { success: false; fel: "refuzate"; error: string; refuzuri: number | null; oprite: boolean }
  /** ING nu a raspuns limpede, iar contul are verificari neprimite: nimic nu s-a salvat. */
  | { success: false; fel: "nelamurit"; error: string }
  | { success: false; fel: "eroare"; error: string };

export type RezultatVerificareLegaturaIng =
  | { fel: "buna" }
  | { fel: "confirmare"; mesaj: string; refuzuri: number }
  /** ING a refuzat datele salvate ACUM: platile sunt oprite, comerciantul e anuntat. */
  | { fel: "credentiale"; mesaj: string }
  /** Datele erau deja refuzate: nu s-a trimis nimic. */
  | { fel: "oprita"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string }
  | { fel: "eroare"; mesaj: string };

const NECITITA = "Nu am putut citi configurarea salvată. Reîncearcă.";
const FARA_SOCOTEALA = "Nu am putut citi câte verificări a refuzat ING WebPay până acum, deci nu am trimis nimic. Reîncearcă.";
const PREA_DES = "Ai cerut prea multe verificări la ING WebPay într-o oră. Așteaptă puțin, apoi încearcă din nou.";
const NESCRISA = "Configurarea nu s-a putut salva. Reîncarcă pagina și încearcă din nou.";
const BLOCARE = "După trei parole greșite la rând, ING blochează utilizatorul, iar deblocarea o cere la telefon reprezentantul firmei.";

async function citesteSalvata(admin: Admin, businessId: string): Promise<{ ok: true; areRand: boolean; cfg: IngwebpayConfig } | { ok: false }> {
  const { data, error } = await admin.from("store_settings").select("ingwebpay_config").eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, areRand: !!data, cfg: citesteConfigIngwebpay(data?.ingwebpay_config ?? null) };
}

/**
 * Scrie peticul si verifica, recitind, ca fiecare camp din el a ajuns in baza. `jsonb_merge_config` iese tacut cand
 * magazinul n-are rand de setari, iar o alta salvare facuta in aceeasi clipa poate scrie peste.
 */
async function scrieSiReciteste(admin: Admin, businessId: string, petic: PeticIngwebpay, optiuni: OptiuniVerificareIng): Promise<boolean> {
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId, p_column: "ingwebpay_config", p_patch: petic as unknown as Json,
  });
  if (error) {
    await logError({
      action: ACTIUNE_SALVARE, message: `configurarea ING WebPay nu s-a scris: ${error.message}`,
      details: { campuri: Object.keys(petic).filter((k) => k !== "password") }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  const dupa = await citesteSalvata(admin, businessId);
  if (!dupa.ok) return false;
  const scrisa = dupa.cfg as Record<string, unknown>;
  const lipsa = Object.entries(petic).filter(([camp, valoare]) => scrisa[camp] !== valoare).map(([camp]) => camp);
  if (lipsa.length > 0) {
    await logError({
      action: ACTIUNE_SALVARE, message: "configurarea ING WebPay nu s-a scris intreaga (recitita, difera de petic)",
      details: { campuri: lipsa }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  return true;
}

/** Raspunsul clientului ING, incheiat ca o propozitie (unele mesaje se termina cu un fragment din raspunsul bancii). */
function propozitie(mesaj: string): string {
  const m = mesaj.trim();
  return /[.!?]$/.test(m) ? m : `${m}.`;
}

function cuvantulMediului(sandbox: boolean): string {
  return sandbox ? "mediul de test" : "mediul real";
}

function cereConfirmarea(refuzuri: number, cont: Pick<IngwebpayConfig, "sandbox" | "username">): string {
  return `ING WebPay nu a primit ultimele ${refuzuri} încercări făcute cu utilizatorul „${cont.username}” (${cuvantulMediului(cont.sandbox)}). ${BLOCARE} `
    + "Verifică utilizatorul și parola literă cu literă înainte să trimiți încă o încercare.";
}

/**
 * Salveaza configurarea ING WebPay scrisa in panou.
 *
 * ⚠ `input` VINE DIN BROWSER: se citeste numai prin `planulSalvariiIng`, care ia din el cele sase campuri ale
 * formularului. Versiunea datelor de acces, `legatura_verificata` si intrerupatorul nu se pot scrie de acolo.
 */
export async function salveazaIngwebpay(admin: Admin, businessId: string, input: unknown, optiuni: OptiuniVerificareIng = {}): Promise<RezultatSalvareIng> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { success: false, fel: "eroare", error: NECITITA };
  /* Fara rand de setari peticul n-ar avea unde se scrie: se afla INAINTE de a trimite parola la ING. */
  if (!salvata.areRand) {
    await logError({
      action: ACTIUNE_SALVARE, message: "magazinul nu are rand in store_settings: configurarea ING WebPay nu are unde se scrie",
      businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return { success: false, fel: "eroare", error: NESCRISA };
  }
  const vechea = salvata.cfg;

  const plan = planulSalvariiIng(vechea, input);
  if (plan.fel === "gresit") return { success: false, fel: "gresit", error: plan.mesaj, ...(plan.camp ? { camp: plan.camp } : {}) };

  if (plan.fel === "comutatoare") {
    /* Nimic nu pleaca la ING. Datele de acces si intrerupatorul nu sunt in petic. */
    if (!(await scrieSiReciteste(admin, businessId, plan.petic, optiuni))) return { success: false, fel: "eroare", error: NESCRISA };
    return {
      success: true, verificata: null, oprita: plan.ramaneOprita,
      ...(plan.ramaneOprita
        ? { avertisment: "Am salvat, dar plățile prin ING WebPay rămân oprite: ING a refuzat datele de acces salvate. Scrie din nou parola utilizatorului API și salvează." }
        : {}),
    };
  }

  const date = plan.date;
  const cont = { sandbox: date.sandbox, username: date.username };
  const numarate = await refuzurileContuluiIng(admin, businessId, cont);
  if (numarate === null) return { success: false, fel: "eroare", error: FARA_SOCOTEALA };
  const refuzuri = refuzuriDeLuatInSeama(vechea, cont, numarate);
  if (cereConfirmareIng(refuzuri) && optiuni.confirmat !== true) {
    return { success: false, fel: "confirmare", refuzuri, error: cereConfirmarea(refuzuri, cont) };
  }
  if (!(await (optiuni.limita ?? consumaLimita)(`ingwebpay-verificare:${businessId}`, VERIFICARI_ING_PE_ORA, 3600)).permis) {
    return { success: false, fel: "eroare", error: PREA_DES };
  }

  /* ⚠ O SINGURA cerere. De aici incolo, orice ar raspunde banca, parola scrisa nu mai pleaca a doua oara. */
  const v = await verificaDateleDeAccesIng({ sandbox: date.sandbox, username: date.username, password: date.password });

  if (v.fel === "credentiale") {
    const socoteala = await noteazaVerificareaNeprimitaIng(admin, {
      businessId, cont, versiuneSalvata: vechea.versiune_acces, dovedit: true, raspuns: v.mesaj, actiune: ACTIUNE_SALVARE,
    });
    const acum = socoteala.refuzuri ?? refuzuri + 1;
    const oprite = socoteala.opritAcum || (!!vechea.acces_refuzat_la && acelasiContIng(vechea, cont));
    return {
      success: false, fel: "refuzate", refuzuri: acum, oprite,
      error: `${propozitie(v.mesaj)} Nu am salvat nimic.`
        + (socoteala.opritAcum
          ? " Fiindcă parola era pentru același utilizator API ca cea salvată, am oprit plățile prin ING WebPay până când banca primește o parolă scrisă de tine."
          : oprite ? " Plățile prin ING WebPay rămân oprite până când banca primește o parolă scrisă de tine." : "")
        + (cereConfirmareIng(acum) ? ` Atenție: ${BLOCARE}` : ""),
    };
  }

  /* Fara niciun raspuns nu stim daca banca a judecat parola: se numara, dar nu opreste nimic. */
  if (v.fel === "necunoscut" && v.faraRaspuns) {
    await noteazaVerificareaNeprimitaIng(admin, {
      businessId, cont, versiuneSalvata: vechea.versiune_acces, dovedit: false, raspuns: v.mesaj, actiune: ACTIUNE_SALVARE,
    });
  }

  const versiuneNoua = randomUUID();
  const urmare = urmareaVerificariiIng(date, v.fel, refuzuri, versiuneNoua);
  /* Ce a spus clientul ING cand n-a putut lamuri nimic (gol cand banca a primit datele). */
  const nelamurit = v.fel === "necunoscut" ? propozitie(v.mesaj) : "";
  if (urmare.fel === "nimic") {
    /* `refuzate` s-a intors mai sus; aici ramane „nelamurit, pentru un cont care are deja verificari neprimite”. */
    return {
      success: false, fel: "nelamurit",
      error: `Nu am putut verifica datele la ING WebPay: ${nelamurit} `
        + "Fiindcă ING nu a primit încercările de dinainte făcute cu acest utilizator, nu am salvat nimic: următoarea încercare nu o lăsăm pe seama unei plăți. "
        + "Încearcă din nou peste câteva minute.",
    };
  }

  const scris = await scrieSiReciteste(admin, businessId, urmare.petic, optiuni);
  /* ING a primit datele: socoteala contului se sterge orice s-ar fi intamplat cu scrierea noastra. */
  if (v.fel === "buna") await noteazaPrimireaIng(admin, { businessId, cont, versiune: versiuneNoua, actiune: ACTIUNE_SALVARE });
  if (!scris) return { success: false, fel: "eroare", error: NESCRISA };

  if (urmare.verificata) return { success: true, verificata: true, oprita: false };
  return {
    success: true, verificata: false, oprita: false,
    avertisment: `Am salvat datele, dar nu am putut verifica legătura cu ING WebPay: ${nelamurit} `
      + "Prima plată le va încerca: dacă banca le refuză, oprim plățile și te anunțăm. Poți apăsa „Verifică legătura” când ING răspunde din nou.",
  };
}

/**
 * „Verifica legatura”: o intrebare la ING cu datele de acces SALVATE. Nu primeste nimic din formular: o parola scrisa
 * acum se verifica la salvare.
 *
 * ⚠ CU DATELE REFUZATE NU SE TRIMITE NIMIC: butonul nu e o cale de a mai incerca o data aceeasi parola.
 * ⚠ SCRIE: bifeaza legatura verificata si sterge socoteala (primite) ori pune intrerupatorul si anunta comerciantul
 * (refuzate). De aceea actiunea care o cheama cere dreptul de a administra integrarile, nu doar de a le vedea.
 */
export async function verificaLegaturaSalvataIng(admin: Admin, businessId: string, optiuni: OptiuniVerificareIng = {}): Promise<RezultatVerificareLegaturaIng> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { fel: "eroare", mesaj: NECITITA };
  const cfg = salvata.cfg;
  if (!cfg.username || !cfg.password) {
    return { fel: "eroare", mesaj: "Nu există date de acces salvate. Scrie utilizatorul API și parola, apoi salvează: le verificăm atunci." };
  }
  if (cfg.acces_refuzat_la) {
    return {
      fel: "oprita",
      mesaj: "ING WebPay a refuzat datele de acces salvate, deci nu le mai trimitem. Scrie din nou utilizatorul API și parola și salvează: le verificăm atunci.",
    };
  }
  if (!areParolaInClar(cfg)) return { fel: "eroare", mesaj: "Parola salvată nu se mai poate citi. Scrie din nou parola utilizatorului API și salvează." };

  const cont = { sandbox: cfg.sandbox, username: cfg.username };
  const numarate = await refuzurileContuluiIng(admin, businessId, cont);
  if (numarate === null) return { fel: "eroare", mesaj: FARA_SOCOTEALA };
  const refuzuri = refuzuriDeLuatInSeama(cfg, cont, numarate);
  if (cereConfirmareIng(refuzuri) && optiuni.confirmat !== true) {
    return { fel: "confirmare", refuzuri, mesaj: cereConfirmarea(refuzuri, cont) };
  }
  if (!(await (optiuni.limita ?? consumaLimita)(`ingwebpay-verificare:${businessId}`, VERIFICARI_ING_PE_ORA, 3600)).permis) {
    return { fel: "eroare", mesaj: PREA_DES };
  }

  const v = await verificaDateleDeAccesIng({ sandbox: cfg.sandbox, username: cfg.username, password: cfg.password });
  if (v.fel === "buna") {
    await noteazaPrimireaIng(admin, { businessId, cont, versiune: cfg.versiune_acces, actiune: ACTIUNE_VERIFICARE });
    return { fel: "buna" };
  }
  if (v.fel === "credentiale") {
    await noteazaAccesulRefuzatIng(admin, cfg, { businessId, raspuns: v.mesaj, actiune: ACTIUNE_VERIFICARE, deUnde: "verificare" });
    return {
      fel: "credentiale",
      mesaj: `${propozitie(v.mesaj)} Am oprit plățile prin ING WebPay până când banca primește o parolă scrisă de tine: scrie utilizatorul API și parola corecte și salvează.`,
    };
  }
  return { fel: "necunoscut", mesaj: `Nu am putut verifica legătura cu ING WebPay: ${propozitie(v.mesaj)} Nu am schimbat nimic. Încearcă din nou peste câteva minute.` };
}
