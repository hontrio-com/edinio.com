"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logError } from "@/lib/error-logger";
import {
  OPTINMONSTER_GOL, abonatiDin, caleaWebhookului, curata, idValid, secretWebhookValid,
  type OptinMonsterConfig,
} from "@/lib/optinmonster/config";
import { citesteOptinMonsterDinBaza, secretNou } from "@/lib/optinmonster/server";
import { adresaPublica } from "@/lib/adresa-publica";
import { poartaIntegrarii } from "@/lib/acces/magazin";
import { citire, type Cerinta } from "@/lib/acces/cerinte";

/* Faptele de aici ajung in jurnalul magazinului cu numele integrarii alaturi (`poartaIntegrarii`, in lib/acces/magazin). */
const { magazinulMeuSauNimic } = poartaIntegrarii("OptinMonster");

/*
  Actiunile paginii OptinMonster.

  ⚠ "use server": FIECARE export de aici e o actiune care se poate chema din browser. Nimic altceva nu se
  exporta (vezi „use server expune fiecare export”). Fiecare incepe cu `requireOwned`.

  ⚠ ADRESA WEBHOOKULUI O DA NUMAI `adresaWebhookOptinMonster`, cui administreaza integrarile. Actiunile care
  scriu raspund doar `{ ok: true }`: pagina se reincarca si isi cere adresa din nou, prin aceeasi poarta.

  ⚠ CITIREA CU CHEIA DE SERVICIU, SCRIEREA CU CLIENTUL OMULUI. Citita cu clientul lui, configurarea vine
  cu secretul webhookului cifrat (`enc.v1.…`), iar scrisa inapoi asa ar fi fost cifrata a doua oara.
  Scrierea trece prin vederea `store_settings`, care cripteaza secretul si pe care RLS o margineste la
  magazinul lui.

  ⚠ VEDEREA NU PAZESTE SECRETUL: coloana se scrie INTREAGA, deci fiecare scriere duce secretul citit
  decriptat. Daca ar lipsi din obiect, adresa lipita de comerciant in OptinMonster ar inceta sa mearga.

  ⚠ O CITIRE CAZUTA NU SCRIE NIMIC: tratata ca „nimic salvat”, ar fi sters secretul webhookului.
*/

type Supa = Awaited<ReturnType<typeof createClient>>;

async function requireOwned(cerinta: Cerinta, businessId: string): Promise<{ supabase: Supa } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Neautorizat" };
  const { data: biz } = await magazinulMeuSauNimic(supabase, user.id, businessId, cerinta);
  if (!biz) return { error: "Magazin negăsit" };
  return { supabase };
}

async function citesteSigur(businessId: string): Promise<{ config: OptinMonsterConfig | null } | { error: string }> {
  try {
    const config = await citesteOptinMonsterDinBaza(businessId);
    /*
     * ⚠ Un secret ramas cifrat (`enc.v1.…`) inseamna ca citirea n-a fost cea decriptata. Scris inapoi asa ar
     * fi cifrat a doua oara, iar inlocuit cu unul nou ar schimba pe tacute adresa lipita in OptinMonster.
     * Se trateaza ca o citire cazuta: nu se scrie nimic.
     */
    if (config?.webhook_secret?.startsWith("enc.")) throw new Error("secretul webhookului a venit nedecriptat");
    return { config };
  } catch (e) {
    await logError({ action: "optinmonster.citire", message: e instanceof Error ? e.message : "citire", businessId, severity: "error" });
    return { error: "Setările OptinMonster nu s-au putut citi. Încearcă din nou." };
  }
}

async function scrie(supabase: Supa, businessId: string, next: OptinMonsterConfig | null): Promise<boolean> {
  const { data } = await supabase.from("store_settings").select("business_id").eq("business_id", businessId).maybeSingle();
  /* Deconectarea unui magazin care n-are inca randul de setari: nu e nimic de sters. */
  if (next === null && !data?.business_id) return true;
  const { error } = data?.business_id
    ? await supabase.from("store_settings").update({ optinmonster_config: next as never }).eq("business_id", businessId)
    : await supabase.from("store_settings").insert({ business_id: businessId, optinmonster_config: next as never });
  if (error) await logError({ action: "optinmonster.scriere", message: error.message, businessId, severity: "error" });
  return !error;
}

/** Magazinul are un domeniu propriu? Scriptul OptinMonster se incarca numai acolo (vezi layoutul vitrinei). */
async function areDomeniuPropriu(businessId: string): Promise<boolean | null> {
  const { data, error } = await createAdminClient().from("businesses").select("custom_domain").eq("id", businessId).maybeSingle();
  if (error) return null;
  return !!((data as { custom_domain?: string | null } | null)?.custom_domain ?? "").trim();
}

function revalideaza() {
  revalidatePath("/dashboard/features/optinmonster");
  revalidatePath("/dashboard/features");
}

export type CampOptinMonster = "cont" | "utilizator" | null;
export type RaspunsOptinMonster =
  | { ok: true }
  | { error: string; camp?: CampOptinMonster };

/** Raspunsul la cererea adresei webhookului: adresa (sau `null`, cat timp nu exista una), ori refuzul portii. */
export type AdresaWebhookOptinMonster = { adresa: string | null } | { error: string };

export type IntrareOptinMonster = {
  /** Account ID, din codul de instalare la nivel de cont. */
  cont?: string;
  /** User ID, din acelasi cod. */
  utilizator?: string;
  /** Comutatorul din antet: campaniile apar in magazin. */
  activ?: boolean;
  /** Valoarea comenzii pleaca la OptinMonster pe pagina de multumire. */
  venituri?: boolean;
  abonati?: unknown;
};

/**
 * Salveaza pagina OptinMonster: cele doua numere ale contului, comutatoarele si primirea abonatilor.
 *
 * ⚠ NU SE PORNESTE FARA DOMENIU PROPRIU. Campaniile OptinMonster pot purta JavaScript scris de comerciant,
 * iar pe gazda platformei (`www.edinio.com/<magazin>`) acel cod ar rula pe aceeasi origine cu panoul si cu
 * celelalte magazine. Vitrina nu incarca oricum scriptul acolo; aici se refuza pornirea, ca pagina sa nu
 * arate „Activ” pentru ceva ce nu se vede nicaieri.
 *
 * ⚠ Secretul webhookului il scrie numai serverul: se face la prima pornire a primirii de abonati si ramane
 * acelasi cat timp nu e schimbat anume (`schimbaAdresaOptinMonster`), si cu primirea oprita, ca adresa
 * lipita in OptinMonster sa mearga din nou la repornire.
 */
export async function salveazaOptinMonster(businessId: string, intrare: IntrareOptinMonster): Promise<RaspunsOptinMonster> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;
  const citit = await citesteSigur(businessId);
  if ("error" in citit) return citit;
  const salvata: OptinMonsterConfig = citit.config ?? { ...OPTINMONSTER_GOL };

  const cont = intrare.cont === undefined ? salvata.cont : curata(intrare.cont);
  const utilizator = intrare.utilizator === undefined ? salvata.utilizator : curata(intrare.utilizator);
  if (!idValid(cont)) {
    return { error: "Account ID-ul trebuie să fie un număr. Îl găsești în codul de instalare la nivel de cont, din OptinMonster.", camp: "cont" };
  }
  if (!idValid(utilizator)) {
    return { error: "User ID-ul trebuie să fie un număr. Îl găsești în codul de instalare la nivel de cont, din OptinMonster.", camp: "utilizator" };
  }

  const activ = intrare.activ === undefined ? salvata.activ : intrare.activ === true;
  if (activ) {
    const domeniu = await areDomeniuPropriu(businessId);
    if (domeniu === null) return { error: "Nu am putut verifica domeniul magazinului. Încearcă din nou." };
    if (!domeniu) {
      return { error: "OptinMonster se poate porni numai pe domeniul propriu al magazinului. Conectează întâi un domeniu din Setări, apoi pornește-l de aici." };
    }
  }

  const abonati = intrare.abonati === undefined ? salvata.abonati : abonatiDin(intrare.abonati);
  const next: OptinMonsterConfig = {
    activ,
    cont,
    utilizator,
    venituri: intrare.venituri === undefined ? salvata.venituri : intrare.venituri === true,
    abonati,
  };
  /* Secretul: cel salvat, daca are forma buna; altfel unul nou, dar numai cand primirea e pornita. */
  const secret = secretWebhookValid(salvata.webhook_secret) ? salvata.webhook_secret : abonati.activ ? secretNou() : "";
  if (secret) next.webhook_secret = secret;

  if (!(await scrie(owned.supabase, businessId, next))) return { error: "Eroare la salvare. Încearcă din nou." };
  revalideaza();
  return { ok: true };
}

/**
 * Schimba adresa webhookului: un secret nou in locul celui vechi. Adresa veche inceteaza sa mai primeasca
 * abonati (cel mult un minut mai merge pe serverele care o tin minte), deci cea noua trebuie lipita in
 * fiecare campanie OptinMonster.
 */
export async function schimbaAdresaOptinMonster(businessId: string): Promise<RaspunsOptinMonster> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;
  const citit = await citesteSigur(businessId);
  if ("error" in citit) return citit;
  if (!citit.config) return { error: "Salvează întâi setările OptinMonster." };

  const next: OptinMonsterConfig = { ...citit.config, webhook_secret: secretNou() };
  if (!(await scrie(owned.supabase, businessId, next))) return { error: "Eroare la salvare. Încearcă din nou." };
  revalideaza();
  return { ok: true };
}

/**
 * Adresa webhookului, de lipit in integrarea „Webhook” din OptinMonster. `null` cat timp primirea abonatilor
 * n-a fost pornita niciodata (nu exista inca un secret).
 *
 * ⚠ SE INTOARCE NUMAI CUI ADMINISTREAZA INTEGRARILE: adresa e o CAPABILITATE, nu o informatie. OptinMonster nu
 * semneaza nimic, deci cine o are poate scrie abonati in „Mesaje” si, cu „Trimite-i si la newsletter” pornit,
 * la furnizorul de newsletter al magazinului. Cine doar VEDE integrarile (managerul) afla din pagina ca
 * primirea e pornita, fara adresa. Aceeasi regula ca la adresa SMSO (`getSmsoWebhookUrl`).
 * Gasit la proba din 14.12.2026: pagina compunea adresa pentru oricine o putea deschide.
 *
 * E o citire: cerinta e invelita in `citire(...)`, deci deschiderea paginii nu lasa urma in jurnal.
 */
export async function adresaWebhookOptinMonster(businessId: string): Promise<AdresaWebhookOptinMonster> {
  const owned = await requireOwned(citire("integrari.administreaza"), businessId);
  if ("error" in owned) return owned;
  const citit = await citesteSigur(businessId);
  if ("error" in citit) return citit;
  const secret = citit.config?.webhook_secret;
  return { adresa: secretWebhookValid(secret) ? `${adresaPublica()}${caleaWebhookului(businessId, secret)}` : null };
}

/**
 * Deconecteaza OptinMonster: sterge numerele contului si secretul webhookului. Scriptul iese din magazin,
 * iar adresa webhookului nu mai primeste nimic. Contul si campaniile din OptinMonster raman neatinse.
 */
export async function deconecteazaOptinMonster(businessId: string): Promise<RaspunsOptinMonster> {
  const owned = await requireOwned("integrari.administreaza", businessId);
  if ("error" in owned) return owned;
  /* Coloana intreaga devine `null`: nu ramane nimic de pastrat, deci nu e nevoie de o citire inainte. */
  if (!(await scrie(owned.supabase, businessId, null))) return { error: "Eroare la salvare. Încearcă din nou." };
  revalideaza();
  return { ok: true };
}
