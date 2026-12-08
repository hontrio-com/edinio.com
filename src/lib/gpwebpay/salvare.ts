/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/gpwebpay.actions.ts`), dupa ce si-au verificat omul.
 */

import { randomUUID, type KeyObject } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { verificaLegaturaGp, type RezultatVerificareGp } from "./client";
import {
  MESAJ_CHEIE_GPE, areCheiaInClarGp, citesteConfigGpwebpay, gresealaConfigGpwebpay, mediulGp,
  type CampGpwebpay, type GpwebpayConfig, type GpwebpayConfigInput,
} from "./config";
import { NUME_GPWEBPAY, PORTAL_GPWEBPAY } from "./cuvinte";
import { aceeasiPerecheGp, citesteCheiaPublicaGpe, deschideCheiaPrivataGp, type MotivCheiePrivataGp } from "./semnatura";
import { cheileDeschiseGp, noteazaCeAAratatGpe, noteazaCheileRefuzateGp } from "./server";

/**
 * ═══ SALVAREA CONFIGURARII BCR GP WEBPAY SI „VERIFICA LEGATURA” ═══
 *
 * Singurele doua locuri din care un OM trimite datele de semnare la GPE. Regula intrerupatorului, cu motivul ei:
 * `config.ts` (`chei_refuzate_la`). Aici e ordinea pasilor:
 *
 *   1. Se citeste configurarea salvata, cu cheia de serviciu (cheia privata si parola in clar).
 *   2. Se hotaraste ce face salvarea (`planulSalvariiGp`): gresita, numai comutatorul, ori o verificare la GPE.
 *      ⚠ CHEILE SE DESCHID AICI, PE SERVER, INAINTEA ORICAREI CERERI: cheia privata cu parola ei, certificatul GPE.
 *      O cheie care nu se deschide, ori cheia publica a magazinului pusa in locul certificatului GPE, nu pleaca nicaieri.
 *   3. Verificarea e O SINGURA cerere: starea unui numar de plata NOU (`verificaLegaturaGp`), sub un plafon pe magazin
 *      (sase pe ora). GPE raspunde semnat „plata negasita” (PRCODE 15) cand numarul de comerciant, cheia si serviciul
 *      web sunt bune, iar raspunsul se verifica cu certificatul dat.
 *   4. Urmarea (`urmareaVerificariiGp`):
 *        primite (15)              se scriu, verificate, cu serviciul web pornit, versiune noua, intrerupatorul sters
 *        fara serviciu web (25)    se scriu NEverificate, cu serviciul web oprit: platile merg, starea lor se afla numai
 *                                  din intoarcerea clientului, rambursarea se face din portal
 *        refuzate (31, 11)         nu se scrie nimic
 *        semnatura raspunsului     nu se scrie nimic: certificatul dat nu verifica raspunsurile GPE (de regula e al
 *        nu se verifica            celuilalt mediu), deci nicio plata n-ar mai putea fi confirmata
 *        nelamurit                 se scriu NEverificate: prima plata le incearca, iar un refuz pune intrerupatorul
 *   5. Scrierea e un PETIC imbinat in baza (`jsonb_merge_config`): comutatorul nu poate sterge un intrerupator pus de
 *      cron cu o clipa inainte. Dupa scriere se RECITESTE: functia iese tacut cand magazinul n-are rand de setari.
 *
 * ⚠ UN REFUZ LA SALVARE NU OPRESTE DATELE SALVATE: el spune ceva numai despre datele scrise acum.
 */

type Admin = SupabaseClient<Database>;

const ACTIUNE_SALVARE = "gpwebpay/salvare";
const ACTIUNE_VERIFICARE = "gpwebpay/verificare";

/** Cate verificari trimise la GPE lasa un magazin intr-o ora, oricum ar raspunde. */
export const VERIFICARI_GPWEBPAY_PE_ORA = 6;

export type LimitaVerificarilorGp = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

export type OptiuniVerificareGp = {
  /** Cine cere, pentru jurnalul de erori. */
  userId?: string | null;
  /** Limitatorul (cel durabil, din oficiu). Il inlocuiesc probele. */
  limita?: LimitaVerificarilorGp;
};

export type RezultatSalvareGp =
  | {
    success: true;
    /** `true` = GPE a primit datele acum; `false` = salvate NEverificate; `null` = nu s-a trimis nimic (numai comutatorul). */
    verificata: boolean | null;
    /** Datele salvate sunt respinse de GPE: platile raman oprite pana scrie omul cheile din nou. */
    oprita: boolean;
    avertisment?: string;
  }
  /** Nimic nu s-a salvat: o greseala in formular (ori certificatul GPE nu verifica raspunsul bancii). */
  | { success: false; fel: "gresit"; error: string; camp?: CampGpwebpay }
  /** GPE a refuzat datele scrise. Nimic nu s-a salvat. `oprite` = datele salvate erau deja refuzate. */
  | { success: false; fel: "refuzate"; error: string; oprite: boolean }
  | { success: false; fel: "eroare"; error: string };

export type RezultatVerificareLegaturaGp =
  /** GPE a primit datele salvate si serviciul web raspunde. `mesaj` = ceva de spus totusi (numarul nou era folosit). */
  | { fel: "buna"; mesaj?: string }
  /** GPE spune ca serviciul web nu e ingaduit contului: platile merg, dar starea lor nu se poate afla de aici. */
  | { fel: "fara_serviciu"; mesaj: string }
  /** GPE a refuzat datele salvate ACUM: platile sunt oprite, comerciantul e anuntat. */
  | { fel: "credentiale"; mesaj: string }
  /** Datele erau deja refuzate: nu s-a trimis nimic. */
  | { fel: "oprita"; mesaj: string }
  | { fel: "necunoscut"; mesaj: string }
  | { fel: "eroare"; mesaj: string };

const NECITITA = "Nu am putut citi configurarea salvată. Reîncearcă.";
const PREA_DES = `Ai cerut prea multe verificări la ${NUME_GPWEBPAY} într-o oră. Așteaptă puțin, apoi încearcă din nou.`;
const NESCRISA = "Configurarea nu s-a putut salva. Reîncarcă pagina și încearcă din nou.";
const FARA_NUMAR = "Nu am putut pregăti verificarea la GP webpay (baza de date nu a răspuns), deci nu am trimis nimic. Încearcă din nou peste un minut.";
const OPRITE_SALVATE = `GP webpay a respins cheile salvate, deci nu le mai trimitem. Lipește din nou cheia privată și parola ei (ori cele noi, dacă ai făcut altă cheie în ${PORTAL_GPWEBPAY}) și salvează: le verificăm atunci.`;
const CERTIFICAT_GRESIT = "Răspunsul GP webpay nu se verifică cu certificatul lipit. Pentru mediul real pune certificatul gpe.signing_prod, pentru mediul de test gpe.signing_test (amândouă se descarcă din portalul GP webpay).";

/** Ce face comerciantul cand serviciul web nu e pornit: o singura fraza, folosita la salvare si la verificare. */
const FARA_SERVICIU_URMARE = "Plățile merg, dar starea lor o aflăm numai când clientul se întoarce din pagina băncii, iar rambursările le faci din "
  + `${PORTAL_GPWEBPAY}. Cere băncii să pornească serviciul web GP webpay pentru contul tău, apoi apasă „Verifică legătura”.`;

async function citesteSalvata(admin: Admin, businessId: string): Promise<{ ok: true; areRand: boolean; cfg: GpwebpayConfig } | { ok: false }> {
  const { data, error } = await admin.from("store_settings").select("gpwebpay_config").eq("business_id", businessId).maybeSingle();
  if (error) return { ok: false };
  return { ok: true, areRand: !!data, cfg: citesteConfigGpwebpay(data?.gpwebpay_config ?? null) };
}

/** Peticul scris in `gpwebpay_config`: numai campuri cunoscute. */
export type PeticGp = Partial<GpwebpayConfig>;

/**
 * Scrie peticul si verifica, recitind, ca fiecare camp din el a ajuns in baza. `jsonb_merge_config` iese tacut cand
 * magazinul n-are rand de setari, iar o alta salvare facuta in aceeasi clipa poate scrie peste.
 */
async function scrieSiReciteste(admin: Admin, businessId: string, petic: PeticGp, optiuni: OptiuniVerificareGp): Promise<boolean> {
  const { error } = await admin.rpc("jsonb_merge_config", {
    p_business_id: businessId, p_column: "gpwebpay_config", p_patch: petic as unknown as Json,
  });
  if (error) {
    await logError({
      action: ACTIUNE_SALVARE, message: `configurarea BCR GP webpay nu s-a scris: ${error.message}`,
      details: { campuri: Object.keys(petic) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  const dupa = await citesteSalvata(admin, businessId);
  if (!dupa.ok) {
    await logError({
      action: ACTIUNE_SALVARE, message: "configurarea BCR GP webpay s-a trimis la scriere, dar nu s-a putut reciti",
      details: { campuri: Object.keys(petic) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  const scrisa = dupa.cfg as Record<string, unknown>;
  const asteptata = citesteConfigGpwebpay(petic) as Record<string, unknown>;
  const lipsa = Object.keys(petic).filter((camp) => JSON.stringify(scrisa[camp]) !== JSON.stringify(asteptata[camp]));
  if (lipsa.length > 0) {
    await logError({
      action: ACTIUNE_SALVARE, message: "configurarea BCR GP webpay nu s-a scris intreaga (recitita, difera de petic)",
      details: { campuri: lipsa }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return false;
  }
  return true;
}

/** Un mesaj al clientului GPE, incheiat ca o propozitie. */
function propozitie(mesaj: string): string {
  const m = mesaj.trim();
  return /[.!?]$/.test(m) ? m : `${m}.`;
}

/** Datele de semnare scrise ACUM, cu secretele lasate goale inlocuite de cele salvate. */
export type DateSalvareGp = GpwebpayConfigInput;

export type PlanSalvareGp =
  | { fel: "gresit"; camp?: CampGpwebpay; mesaj: string }
  /**
   * Nimic nu pleaca la GPE: se scrie numai comutatorul. Numarul de comerciant, mediul, cheile, versiunea lor si
   * intrerupatorul NU sunt in petic, deci un refuz notat chiar atunci de cron nu se pierde. `ramaneOprita` = datele
   * de semnare sunt (inca) refuzate.
   */
  | { fel: "comutatoare"; petic: PeticGp; ramaneOprita: boolean }
  /** Datele scrise ACUM se verifica la GPE inaintea oricarei scrieri, cu cheile deja deschise. */
  | { fel: "verifica"; date: DateSalvareGp; chei: { privata: KeyObject; publica: KeyObject } };

/** Textul unei chei private care nu se deschide, dupa ce a scris omul acum (`scrisa`) si ce a lasat sa se pastreze. */
function cheiaNuSeDeschide(motiv: MotivCheiePrivataGp, cheieScrisa: boolean, parolaScrisa: boolean): { camp: CampGpwebpay; mesaj: string } {
  /*
   * Cheia scrisa ACUM, criptata, nu se poate citi: ori fisierul nu e intreg, ori parola nu e a ei (`semnatura.ts`); se
   * spun amandoua. O cheie pastrata s-a deschis cand a fost salvata, deci acolo e parola.
   */
  if (motiv === "parola_ori_format" && cheieScrisa) {
    return {
      camp: "cheie_privata",
      mesaj: "Cheia privată nu se deschide: ori nu e lipit tot fișierul gpwebpay-pvk.key (de la „-----BEGIN” până la „-----END ...-----”), ori parola nu e a ei. Verifică-le pe amândouă.",
    };
  }
  if (motiv === "parola" || motiv === "parola_ori_format") {
    if (!parolaScrisa && cheieScrisa) {
      return { camp: "parola_cheii", mesaj: "Cheia nouă nu se deschide cu parola salvată: scrie și parola ei (aleasă când ai făcut cheia în portalul GP webpay)." };
    }
    if (parolaScrisa) {
      return { camp: "parola_cheii", mesaj: "Parola nu deschide cheia privată. Scrie parola aleasă când ai făcut cheia în portalul GP webpay." };
    }
    return { camp: "cheie_privata", mesaj: "Cheia salvată nu se mai deschide cu parola salvată. Lipește din nou cheia privată și parola ei." };
  }
  if (motiv === "tip" || motiv === "marime") {
    return { camp: "cheie_privata", mesaj: "Cheia privată nu e o cheie RSA de 2048 până la 4096 de biți, ca cele făcute de portalul GP webpay." };
  }
  if (!cheieScrisa) return { camp: "cheie_privata", mesaj: "Cheia privată salvată nu se mai poate citi. Lipește din nou cheia privată și parola ei." };
  return {
    camp: "cheie_privata",
    mesaj: "Nu recunosc cheia privată. Lipește tot conținutul fișierului gpwebpay-pvk.key, de la „-----BEGIN” până la „-----END ...-----”.",
  };
}

/**
 * Ce face o salvare, hotarat inainte de orice apel si de orice scriere. `vechea` = configurarea salvata, citita cu
 * cheia de serviciu (secretele in clar).
 *
 * ⚠ CHEIA SI PAROLA LASATE GOALE INSEAMNA „PASTREAZA-LE” (panoul nu le primeste inapoi niciodata).
 *
 * ⚠ O VERIFICARE PLEACA NUMAI CAND SE SCHIMBA CEVA DIN CE VEDE GPE: o cheie ori o parola scrise acum, alt numar de
 * comerciant, alt mediu, alt certificat GPE. Numai comutatorul (pornit / oprit) nu trimite nimic.
 *
 * ⚠ CU DATELE REFUZATE DE GPE, NUMAI CERTIFICATUL SCHIMBAT NU LE TRIMITE DIN NOU: GPE a respins semnatura ori numarul
 * de comerciant, iar certificatul nu schimba nici una, nici alta. Pleaca numai cu o cheie (ori o parola) scrisa acum,
 * ori cu alt numar de comerciant ori alt mediu.
 *
 * ⚠ OPRIREA METODEI MERGE MEREU: comutatorul pus pe „oprit” nu cere nicio cheie care sa se deschida.
 */
export function planulSalvariiGp(vechea: GpwebpayConfig, input: unknown): PlanSalvareGp {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const enabled = o.enabled === true;
  /* Mediul de test e cel din oficiu: o valoare lipsa ori stricata nu muta magazinul pe bani adevarati. */
  const sandbox = o.sandbox !== false;
  const merchant_number = typeof o.merchant_number === "string" ? o.merchant_number.trim() : "";
  const cheieScrisa = typeof o.cheie_privata === "string" ? o.cheie_privata.trim() : "";
  /* Parola NU se taie: spatiile pot fi ale ei. */
  const parolaScrisa = typeof o.parola_cheii === "string" ? o.parola_cheii : "";
  const cheie_publica_gpe = typeof o.cheie_publica_gpe === "string" ? o.cheie_publica_gpe.trim() : "";

  const gresit = gresealaConfigGpwebpay({ merchant_number, cheie_privata: cheieScrisa, parola_cheii: parolaScrisa, cheie_publica_gpe });
  if (gresit) return { fel: "gresit", ...gresit };

  const semnareNoua = !!cheieScrisa || !!parolaScrisa || merchant_number !== vechea.merchant_number || sandbox !== vechea.sandbox;
  const certificatNou = cheie_publica_gpe !== vechea.cheie_publica_gpe;

  if (!semnareNoua && !certificatNou) {
    if (enabled) {
      const d = deschideCheiaPrivataGp(vechea.cheie_privata, vechea.parola_cheii);
      if (!d.ok) return { fel: "gresit", ...cheiaNuSeDeschide(d.motiv, false, false) };
    }
    return { fel: "comutatoare", petic: { enabled }, ramaneOprita: !!vechea.chei_refuzate_la };
  }
  if (!semnareNoua && vechea.chei_refuzate_la) return { fel: "gresit", camp: "cheie_privata", mesaj: OPRITE_SALVATE };

  const cheia = cheieScrisa || vechea.cheie_privata;
  const parola = parolaScrisa || vechea.parola_cheii;
  if (!cheia) {
    return { fel: "gresit", camp: "cheie_privata", mesaj: `Cheia privată este obligatorie: lipește conținutul fișierului gpwebpay-pvk.key din ${PORTAL_GPWEBPAY}.` };
  }
  if (!parola) {
    return { fel: "gresit", camp: "parola_cheii", mesaj: `Parola cheii este obligatorie: e parola aleasă când ai făcut cheia în ${PORTAL_GPWEBPAY}.` };
  }
  const privata = deschideCheiaPrivataGp(cheia, parola);
  if (!privata.ok) return { fel: "gresit", ...cheiaNuSeDeschide(privata.motiv, !!cheieScrisa, !!parolaScrisa) };
  /* `gresealaConfigGpwebpay` a citit numai forma (e si in browser); cheia din certificat se citeste aici. */
  const publica = citesteCheiaPublicaGpe(cheie_publica_gpe);
  if (!publica.ok) return { fel: "gresit", camp: "cheie_publica_gpe", mesaj: MESAJ_CHEIE_GPE[publica.motiv] };
  if (aceeasiPerecheGp(privata.cheie, publica.cheie)) {
    return {
      fel: "gresit", camp: "cheie_publica_gpe",
      mesaj: "Ai pus cheia publică a magazinului (perechea cheii private) în locul certificatului GP webpay. Aici intră gpe.signing_test (test) ori gpe.signing_prod (real), din portalul GP webpay.",
    };
  }
  return {
    fel: "verifica",
    date: { enabled, sandbox, merchant_number, cheie_privata: cheia, parola_cheii: parola, cheie_publica_gpe },
    chei: { privata: privata.cheie, publica: publica.cheie },
  };
}

export type UrmareVerificareGp =
  /** Datele scrise se salveaza: date noi, versiune noua, intrerupator sters. `verificata` = GPE le-a primit. */
  | { fel: "scrie"; petic: PeticGp; verificata: boolean; avertisment?: string }
  /**
   * Nu se scrie nimic.
   *   refuzate     GPE a respins semnatura ori numarul de comerciant
   *   certificat   raspunsul GPE nu se verifica cu certificatul dat
   */
  | { fel: "nimic"; motiv: "refuzate"; mesaj: string }
  | { fel: "nimic"; motiv: "certificat"; mesaj: string };

/** Textul unui refuz la salvare: despre datele SCRISE ACUM (clientul GPE vorbeste despre cele salvate). */
function refuzulLaSalvare(prcode: number): string {
  if (prcode === 11) {
    return "GP webpay nu cunoaște numărul de comerciant (PRCODE 11) în mediul ales. Verifică numărul de comerciant și mediul ales (Test ori Real).";
  }
  return "GP webpay a respins semnătura (PRCODE 31): cheia privată nu e cea a cărei parte publică o are banca pentru acest număr de comerciant, "
    + "în mediul ales. Verifică dacă ai lipit cheia făcută în portalul GP webpay pentru acest număr și dacă ai ales mediul potrivit.";
}

/** Ce se spune cand numarul nou de verificare era deja al unei plati la GPE. */
function ciocnirea(numar: string): string {
  return `GP webpay cunoaște deja numărul de plată nou cu care am verificat legătura (${numar}): pare că alt program trimite plăți pe același `
    + `număr de comerciant, cu numere din șirul folosit de Edinio. Plățile pot fi respinse ori încurcate cu ale lui. Caută numărul în ${PORTAL_GPWEBPAY} `
    + "înainte să primești plăți prin Edinio.";
}

/**
 * Ce se face dupa ce GPE a raspuns la verificarea datelor scrise acum. Fiecare scriere poarta TOATE datele de
 * semnare, versiunea noua si intrerupatorul sters: ce stiam despre datele vechi nu se mosteneste.
 */
export function urmareaVerificariiGp(date: DateSalvareGp, v: RezultatVerificareGp, versiuneNoua: string, numar: string): UrmareVerificareGp {
  if (v.fel === "chei_refuzate") return { fel: "nimic", motiv: "refuzate", mesaj: refuzulLaSalvare(v.prcode) };
  if (v.fel === "necunoscut" && v.cod === "SEMNATURA") return { fel: "nimic", motiv: "certificat", mesaj: CERTIFICAT_GRESIT };
  const petic: PeticGp = {
    enabled: date.enabled, sandbox: date.sandbox, merchant_number: date.merchant_number,
    cheie_privata: date.cheie_privata, parola_cheii: date.parola_cheii, cheie_publica_gpe: date.cheie_publica_gpe,
    versiune_chei: versiuneNoua, chei_refuzate_la: "", chei_refuzate_mesaj: "",
  };
  if (v.fel === "buna") {
    return {
      fel: "scrie", petic: { ...petic, legatura_verificata: true, serviciu_web: "da" }, verificata: true,
      ...(v.ciocnire ? { avertisment: `Am salvat și legătura merge. Atenție: ${ciocnirea(numar)}` } : {}),
    };
  }
  if (v.fel === "fara_serviciu") {
    return {
      fel: "scrie", petic: { ...petic, legatura_verificata: false, serviciu_web: "nu" }, verificata: false,
      avertisment: `Am salvat, dar ${v.mesaj} Cheile se verifică abia la prima plată. ${FARA_SERVICIU_URMARE}`,
    };
  }
  return {
    fel: "scrie", petic: { ...petic, legatura_verificata: false, serviciu_web: "" }, verificata: false,
    avertisment: `Am salvat datele, dar nu am putut verifica legătura cu GP webpay: ${propozitie(v.mesaj)} `
      + "Prima plată le va încerca: dacă banca le refuză, oprim plățile și te anunțăm. Poți apăsa „Verifică legătura” când banca răspunde din nou.",
  };
}

/** Un numar de plata nou, nefolosit, din acelasi sir ca platile. `null` = baza n-a raspuns. */
async function numarNou(admin: Admin): Promise<string | null> {
  const { data, error } = await admin.rpc("gpwebpay_numar_nou");
  if (error || data === null || data === undefined) return null;
  const n = String(data);
  return /^[1-9][0-9]{0,14}$/.test(n) ? n : null;
}

/**
 * Salveaza configurarea BCR GP webpay scrisa in panou.
 *
 * ⚠ `input` VINE DIN BROWSER: se citeste numai prin `planulSalvariiGp`, care ia din el cele sase campuri ale
 * formularului. Serviciul web, `legatura_verificata`, versiunea datelor si intrerupatorul nu se pot scrie de acolo.
 */
export async function salveazaGp(
  admin: Admin,
  businessId: string,
  input: unknown,
  optiuni: OptiuniVerificareGp = {},
): Promise<RezultatSalvareGp> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { success: false, fel: "eroare", error: NECITITA };
  /* Fara rand de setari peticul n-ar avea unde se scrie: se afla INAINTE de a trimite ceva la GPE. */
  if (!salvata.areRand) {
    await logError({
      action: ACTIUNE_SALVARE, message: "magazinul nu are rand in store_settings: configurarea BCR GP webpay nu are unde se scrie",
      businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return { success: false, fel: "eroare", error: NESCRISA };
  }
  const vechea = salvata.cfg;

  const plan = planulSalvariiGp(vechea, input);
  if (plan.fel === "gresit") return { success: false, fel: "gresit", error: plan.mesaj, ...(plan.camp ? { camp: plan.camp } : {}) };

  if (plan.fel === "comutatoare") {
    if (!(await scrieSiReciteste(admin, businessId, plan.petic, optiuni))) return { success: false, fel: "eroare", error: NESCRISA };
    return {
      success: true, verificata: null, oprita: plan.ramaneOprita,
      ...(plan.ramaneOprita && plan.petic.enabled ? { avertisment: `Am salvat, dar plățile prin ${NUME_GPWEBPAY} rămân oprite: ${OPRITE_SALVATE}` } : {}),
    };
  }

  const date = plan.date;
  if (!(await (optiuni.limita ?? consumaLimita)(`gpwebpay-verificare:${businessId}`, VERIFICARI_GPWEBPAY_PE_ORA, 3600)).permis) {
    return { success: false, fel: "eroare", error: PREA_DES };
  }
  const numar = await numarNou(admin);
  if (!numar) return { success: false, fel: "eroare", error: FARA_NUMAR };

  /* ⚠ O SINGURA cerere. Orice ar raspunde GPE, datele scrise nu mai pleaca a doua oara din salvarea asta. */
  const v = await verificaLegaturaGp(
    { sandbox: date.sandbox, merchantNumber: date.merchant_number, cheiePrivata: plan.chei.privata, cheiePublicaGpe: plan.chei.publica },
    numar,
  );
  const urmare = urmareaVerificariiGp(date, v, randomUUID(), numar);
  if (urmare.fel === "nimic") {
    if (urmare.motiv === "certificat") {
      await logError({
        action: ACTIUNE_SALVARE, message: "raspunsul GPE la verificarea legaturii nu se verifica cu certificatul dat la salvare",
        details: { mediu: date.sandbox ? "test" : "live" }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
      });
      return { success: false, fel: "gresit", camp: "cheie_publica_gpe", error: `${urmare.mesaj} Nu am salvat nimic.` };
    }
    const oprite = !!vechea.chei_refuzate_la;
    return {
      success: false, fel: "refuzate", oprite,
      error: `${urmare.mesaj} Nu am salvat nimic.`
        + (oprite
          ? ` Plățile prin ${NUME_GPWEBPAY} rămân oprite până când GP webpay primește cheile scrise de tine.`
          : vechea.merchant_number ? " Datele salvate înainte au rămas neschimbate." : ""),
    };
  }
  if (v.fel === "buna" && v.ciocnire) {
    await logError({
      action: ACTIUNE_SALVARE, message: "numarul nou de verificare era deja al unei plati la GPE: alt program foloseste numerele noastre pe acelasi cont",
      details: { mediu: date.sandbox ? "test" : "live" }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
  }

  if (!(await scrieSiReciteste(admin, businessId, urmare.petic, optiuni))) return { success: false, fel: "eroare", error: NESCRISA };
  return {
    success: true, verificata: urmare.verificata, oprita: false,
    ...(urmare.avertisment ? { avertisment: urmare.avertisment } : {}),
  };
}

/**
 * „Verifica legatura”: o intrebare la GPE cu datele SALVATE, despre un numar de plata nou. Nu primeste nimic din
 * formular: datele scrise acum se verifica la salvare.
 *
 * ⚠ CU DATELE REFUZATE NU SE TRIMITE NIMIC: butonul nu e o cale de a mai incerca o data aceeasi cheie.
 * ⚠ SCRIE: bifeaza legatura verificata si serviciul web (primite), serviciul web oprit (25) ori pune intrerupatorul si
 * anunta comerciantul (refuzate). De aceea actiunea care o cheama cere dreptul de a administra integrarile.
 * ⚠ CU SERVICIUL WEB STIUT OPRIT SE TRIMITE: e chiar calea prin care afla Edinio ca banca l-a pornit intre timp.
 */
export async function verificaLegaturaSalvataGp(
  admin: Admin,
  businessId: string,
  optiuni: OptiuniVerificareGp = {},
): Promise<RezultatVerificareLegaturaGp> {
  const salvata = await citesteSalvata(admin, businessId);
  if (!salvata.ok) return { fel: "eroare", mesaj: NECITITA };
  const cfg = salvata.cfg;
  if (!cfg.merchant_number || !cfg.cheie_privata) {
    return { fel: "eroare", mesaj: "Nu există date salvate. Scrie numărul de comerciant, cheia privată, parola ei și certificatul GP webpay, apoi salvează: le verificăm atunci." };
  }
  if (cfg.chei_refuzate_la) return { fel: "oprita", mesaj: OPRITE_SALVATE };
  if (!areCheiaInClarGp(cfg)) {
    return { fel: "eroare", mesaj: "Cheia salvată nu se mai poate citi. Lipește din nou cheia privată și parola ei, apoi salvează." };
  }
  const chei = cheileDeschiseGp(cfg);
  if (!chei.ok) {
    return { fel: "eroare", mesaj: "Cheile salvate nu se mai pot folosi (cheia nu se deschide cu parola ei ori certificatul nu se citește). Scrie-le din nou și salvează." };
  }
  if (!(await (optiuni.limita ?? consumaLimita)(`gpwebpay-verificare:${businessId}`, VERIFICARI_GPWEBPAY_PE_ORA, 3600)).permis) {
    return { fel: "eroare", mesaj: PREA_DES };
  }
  const numar = await numarNou(admin);
  if (!numar) return { fel: "eroare", mesaj: FARA_NUMAR };

  const v = await verificaLegaturaGp(
    { sandbox: cfg.sandbox, merchantNumber: cfg.merchant_number, cheiePrivata: chei.cheiePrivata, cheiePublicaGpe: chei.cheiePublicaGpe },
    numar,
  );
  const versiune = cfg.versiune_chei;
  if (v.fel === "buna") {
    await noteazaCeAAratatGpe(admin, cfg, { businessId, versiune, serviciuWeb: "da", verificata: true, actiune: ACTIUNE_VERIFICARE });
    if (!v.ciocnire) return { fel: "buna" };
    await logError({
      action: ACTIUNE_VERIFICARE, message: "numarul nou de verificare era deja al unei plati la GPE: alt program foloseste numerele noastre pe acelasi cont",
      details: { mediu: mediulGp(cfg) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return { fel: "buna", mesaj: `Legătura merge. Atenție: ${ciocnirea(numar)}` };
  }
  if (v.fel === "fara_serviciu") {
    await noteazaCeAAratatGpe(admin, cfg, { businessId, versiune, serviciuWeb: "nu", verificata: false, actiune: ACTIUNE_VERIFICARE });
    return { fel: "fara_serviciu", mesaj: `${v.mesaj} ${FARA_SERVICIU_URMARE}` };
  }
  if (v.fel === "chei_refuzate") {
    const urma = await noteazaCheileRefuzateGp(admin, cfg, { businessId, versiune, raspuns: v.mesaj, actiune: ACTIUNE_VERIFICARE, deUnde: "verificare" });
    /*
     * „Am oprit” numai daca oprirea chiar s-a pus acum: un refuz sosit pentru date inlocuite intre timp (alta salvare)
     * nu opreste datele noi, iar o baza care n-a putut nota refuzul n-a oprit nimic.
     */
    return {
      fel: "credentiale",
      mesaj: `${propozitie(v.mesaj)} `
        + (urma.opritAcum
          ? `Am oprit plățile prin ${NUME_GPWEBPAY} până când salvezi cheile corecte: lipește cheia privată și parola ei și salvează.`
          : "Lipește cheia privată corectă și parola ei, apoi salvează."),
    };
  }
  if (v.cod === "SEMNATURA") {
    await logError({
      action: ACTIUNE_VERIFICARE, message: "raspunsul GPE la verificarea legaturii nu se verifica cu certificatul salvat",
      details: { mediu: mediulGp(cfg) }, businessId, userId: optiuni.userId ?? undefined, severity: "error",
    });
    return { fel: "necunoscut", mesaj: `${CERTIFICAT_GRESIT} Pune certificatul potrivit și salvează. Nu am schimbat nimic.` };
  }
  return {
    fel: "necunoscut",
    mesaj: `Nu am putut verifica legătura cu GP webpay: ${propozitie(v.mesaj)} Nu am schimbat nimic. Încearcă din nou peste câteva minute.`,
  };
}
