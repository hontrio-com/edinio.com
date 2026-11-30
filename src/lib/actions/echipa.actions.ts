"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { magazinulCuCalitate } from "@/lib/acces/magazin";
import { ORICE_MEMBRU, type Calitate, type Cerinta } from "@/lib/acces/cerinte";
import { noteazaInJurnal } from "@/lib/acces/jurnal";
import { PERMISIUNI, type Permisiune } from "@/lib/acces/permisiuni";
import { abonamentulMagazinului } from "@/lib/abonament/magazin";
import { sendTeamInvitationEmail } from "@/lib/email";
import { numeleMagazinului } from "@/lib/magazine-multiple/lista";
import { ZILE_INVITATIE, caleaInvitatiei } from "@/lib/echipa/jeton";
import { adreseleDinAutentificare } from "@/lib/echipa/date";
import {
  invita, pleaca, puneStarea, retrimite, revoca, salveazaRol, schimbaRolul, scoate, stergeRol,
  type Context, type Rezultat, type TrimiteInvitatia,
} from "@/lib/echipa/fapte";
import { FAPTE_CU_DETALIU, type CheieFapta } from "@/lib/echipa/etichete-jurnal";
import { consumaLimita, mesajLimita } from "@/lib/utils/limita-durabila";

/*
 * ECHIPA UNUI MAGAZIN: actiunile din Setari > Echipa (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Fiecare actiune face trei lucruri: intra prin poarta (`intrare`, cu permisiunea ei), cheama fapta din
 * `lib/echipa/fapte` (acolo sunt regulile dintre oameni si scrierile) si scrie in jurnal randul pe care il intoarce
 * fapta. Tabelele echipei se scriu doar cu cheia de serviciu, dupa poarta.
 *
 * ⚠ Magazinul vine de la PAGINA, ca la toate actiunile panoului: cu doua file pe doua magazine, invitatia pleaca din
 * magazinul filei din care a fost trimisa.
 */

export type RaspunsEchipa = { success: true; avertisment?: string } | { error: string };

const FARA_VOIE = { error: "Nu ai voie să schimbi echipa acestui magazin." } as const;

interface Intrat {
  ctx: Context;
  magazin: { id: string; user_id: string; store_name: string | null; business_name: string };
  calitate: Calitate;
  contId: string;
}

/** Omul logat, trecut prin poarta magazinului cu ce cere `cerinta`. `null` = nu are voie (sau nu e logat). */
async function intrare(cerinta: Cerinta, businessId: string): Promise<Intrat | null> {
  if (typeof businessId !== "string") return null;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { raspuns, calitate } = await magazinulCuCalitate(supabase, user.id, businessId, cerinta, "id, user_id, store_name, business_name");
  if (!raspuns.data || !calitate || calitate === "eroare") return null;
  const admin = createAdminClient();
  return {
    ctx: {
      admin,
      magazin: { id: raspuns.data.id, user_id: raspuns.data.user_id },
      calitate,
      contId: user.id,
      adrese: adreseleDinAutentificare(admin),
    },
    magazin: raspuns.data,
    calitate,
    contId: user.id,
  };
}

/** Scrie in jurnal fapta reusita si reimprospateaza pagina de Setari; o fapta refuzata intoarce motivul ei. */
async function incheie(intrat: Intrat, rezultat: Rezultat, permisiune: Permisiune): Promise<RaspunsEchipa> {
  if (!rezultat.ok) return { error: rezultat.mesaj };
  await noteazaInJurnal({
    magazinId: intrat.magazin.id,
    contId: intrat.contId,
    calitate: intrat.calitate,
    permisiune,
    ...rezultat.jurnal,
  });
  revalidatePath("/dashboard/settings");
  return { success: true };
}

/** Trimiterea e-mailului de invitatie, cu numele magazinului si al celui care invita. */
function trimitereaInvitatiei(intrat: Intrat): TrimiteInvitatia {
  return async ({ catre, rol, jeton }) => {
    const { data } = await intrat.ctx.admin.from("users_profile").select("full_name").eq("id", intrat.contId).maybeSingle();
    return sendTeamInvitationEmail(catre, {
      magazin: numeleMagazinului(intrat.magazin),
      rol,
      invitatDe: (data?.full_name ?? "").trim(),
      cale: caleaInvitatiei(jeton),
      zileValabila: ZILE_INVITATIE,
    });
  };
}

const NETRIMIS = "Invitația a fost creată, dar e-mailul nu a putut fi trimis. Apasă „Retrimite” peste câteva minute.";

/** Planul magazinului, cat trebuie pentru locurile din echipa. „Nu stiu” se spune, nu se ghiceste. */
async function planulPentruEchipa(intrat: Intrat): Promise<{ plan: string | null; planCitit: boolean }> {
  const abonament = await abonamentulMagazinului(intrat.ctx.admin, intrat.magazin.id);
  return { plan: abonament.stare === "citit" ? abonament.plan : null, planCitit: abonament.stare !== "necitit" };
}

/** Un magazin nu trimite mai mult de atatea invitatii pe ora: platforma nu e un serviciu de trimis e-mailuri. */
async function limitaInvitatiilor(magazinId: string): Promise<string | null> {
  const lim = await consumaLimita(`invitatii-echipa:${magazinId}`, 30, 3600, 3600);
  return lim.permis ? null : mesajLimita(lim, "Ai trimis prea multe invitații într-un timp scurt. Încearcă mai târziu.");
}

// ───────────────────────────── invitatiile ─────────────────────────────

export async function invitaInEchipa(businessId: string, date: { email: string; rolId: string }): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  const preaMulte = await limitaInvitatiilor(intrat.magazin.id);
  if (preaMulte) return { error: preaMulte };
  const rezultat = await invita(
    intrat.ctx,
    { email: date?.email, rolId: date?.rolId, ...(await planulPentruEchipa(intrat)) },
    trimitereaInvitatiei(intrat),
  );
  const raspuns = await incheie(intrat, rezultat, "echipa.administreaza");
  return rezultat.ok && !rezultat.emailTrimis && "success" in raspuns ? { success: true, avertisment: NETRIMIS } : raspuns;
}

export async function retrimiteInvitatia(businessId: string, invitatieId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  const preaMulte = await limitaInvitatiilor(intrat.magazin.id);
  if (preaMulte) return { error: preaMulte };
  const rezultat = await retrimite(intrat.ctx, { invitatieId, ...(await planulPentruEchipa(intrat)) }, trimitereaInvitatiei(intrat));
  const raspuns = await incheie(intrat, rezultat, "echipa.administreaza");
  return rezultat.ok && !rezultat.emailTrimis && "success" in raspuns ? { success: true, avertisment: NETRIMIS } : raspuns;
}

export async function revocaInvitatia(businessId: string, invitatieId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await revoca(intrat.ctx, invitatieId), "echipa.administreaza");
}

// ───────────────────────────── membrii ─────────────────────────────

export async function schimbaRolulMembrului(businessId: string, userId: string, rolId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await schimbaRolul(intrat.ctx, userId, rolId), "echipa.administreaza");
}

export async function suspendaMembrul(businessId: string, userId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await puneStarea(intrat.ctx, userId, "suspendat"), "echipa.administreaza");
}

export async function reactiveazaMembrul(businessId: string, userId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await puneStarea(intrat.ctx, userId, "activ"), "echipa.administreaza");
}

export async function scoateMembrul(businessId: string, userId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await scoate(intrat.ctx, userId), "echipa.administreaza");
}

/**
 * Omul pleaca singur din echipa magazinului. Oricine din echipa poate pleca; proprietarul nu (fapta il refuza).
 * Dupa plecare, panoul lui cade pe alt magazin in care lucreaza, daca are.
 */
export async function parasesteMagazinul(businessId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare(ORICE_MEMBRU, businessId);
  if (!intrat) return { error: "Nu faci parte din echipa acestui magazin." };
  const rezultat = await pleaca(intrat.ctx);
  if (!rezultat.ok) return { error: rezultat.mesaj };
  await noteazaInJurnal({ magazinId: intrat.magazin.id, contId: intrat.contId, calitate: intrat.calitate, ...rezultat.jurnal });
  revalidatePath("/dashboard", "layout");
  return { success: true };
}

// ───────────────────────────── rolurile proprii ─────────────────────────────

export async function salveazaRolul(
  businessId: string,
  date: { id?: string; nume: string; descriere: string; permisiuni: string[] },
): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(
    intrat,
    await salveazaRol(intrat.ctx, { id: date?.id, nume: date?.nume, descriere: date?.descriere, permisiuni: date?.permisiuni }),
    "echipa.administreaza",
  );
}

export async function stergeRolul(businessId: string, rolId: string): Promise<RaspunsEchipa> {
  const intrat = await intrare("echipa.administreaza", businessId);
  if (!intrat) return FARA_VOIE;
  return incheie(intrat, await stergeRol(intrat.ctx, rolId), "echipa.administreaza");
}

// ───────────────────────────── jurnalul ─────────────────────────────

export interface RandDeJurnal {
  id: number;
  la: string;
  /** Numele scris in rand la clipa faptei: ramane de citit si dupa ce contul omului a fost sters. */
  om: string;
  userId: string | null;
  caSuport: boolean;
  actiune: string;
  detalii: unknown;
}

/** Cate randuri de jurnal vin la o cerere. */
const PAGINA_JURNAL = 50;

/** Cheile din jurnal care tin de un modul: permisiunile lui si faptele cu detaliu trecute la el. */
function cheileModulului(modul: string): string[] {
  const permisiuni = PERMISIUNI.filter((p) => p.slice(0, p.lastIndexOf(".")) === modul);
  const cuDetaliu = (Object.keys(FAPTE_CU_DETALIU) as CheieFapta[]).filter((c) => FAPTE_CU_DETALIU[c].modul === modul);
  return [...permisiuni, ...cuDetaliu];
}

/**
 * O pagina din jurnalul magazinului, de la cel mai nou rand. `inainteDe` e identificatorul ultimului rand deja aratat
 * (jurnalul creste, deci „pagina 2” numarata de la inceput ar sari sau ar repeta randuri).
 */
export async function incarcaJurnalul(
  businessId: string,
  filtru?: { inainteDe?: number; om?: string; modul?: string },
): Promise<{ randuri: RandDeJurnal[]; maiSunt: boolean } | { error: string }> {
  const intrat = await intrare("jurnal.vede", businessId);
  if (!intrat) return { error: "Nu ai voie să vezi jurnalul acestui magazin." };

  let cerere = intrat.ctx.admin
    .from("jurnal_magazin")
    .select("id, created_at, nume_om, user_id, ca_suport, actiune, detalii")
    .eq("business_id", intrat.magazin.id);
  if (typeof filtru?.inainteDe === "number" && Number.isSafeInteger(filtru.inainteDe)) cerere = cerere.lt("id", filtru.inainteDe);
  if (typeof filtru?.om === "string" && /^[0-9a-f-]{36}$/i.test(filtru.om)) cerere = cerere.eq("user_id", filtru.om);
  if (typeof filtru?.modul === "string" && filtru.modul !== "") {
    const chei = cheileModulului(filtru.modul);
    if (chei.length === 0) return { randuri: [], maiSunt: false };
    cerere = cerere.in("actiune", chei);
  }
  const { data, error } = await cerere.order("id", { ascending: false }).limit(PAGINA_JURNAL + 1);
  if (error) return { error: "Nu am putut citi jurnalul. Încearcă din nou." };

  const randuri = (data ?? []).slice(0, PAGINA_JURNAL).map((r) => ({
    id: r.id,
    la: r.created_at,
    om: r.nume_om,
    userId: r.user_id,
    caSuport: r.ca_suport,
    actiune: r.actiune,
    detalii: r.detalii,
  }));
  return { randuri, maiSunt: (data ?? []).length > PAGINA_JURNAL };
}
