import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { areVoie, type Calitate } from "@/lib/acces/cerinte";
import { ROLURI_DE_SISTEM } from "@/lib/acces/permisiuni";
import {
  locuriInEchipa, poateDaRolul, poateSchimbaMembrul, poateScrieRolul, type LocuriInEchipa, type RolJudecat,
} from "./reguli";

/*
 * DATELE ECHIPEI unui magazin, asa cum le arata Setari > Echipa: proprietarul, membrii, invitatiile care asteapta,
 * rolurile si locurile ramase pe plan (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Se citesc cu CHEIA DE SERVICIU, dupa poarta: numele oamenilor stau pe conturile lor, pe care un alt om nu le poate
 * citi cu drepturile lui. De aceea functia primeste magazinul deja verificat, nu un identificator venit din browser.
 *
 * Fiecare rand spune si ce POATE face cu el omul care se uita (`potSchimba`, `potDa`, `potScrie`), cu aceleasi reguli
 * pe care le aplica actiunile (`./reguli`): interfata ascunde ce oricum ar fi refuzat.
 */

type ClientBaza = SupabaseClient<Database>;

export interface RolAfisat {
  id: string;
  /** Cheia rolului de sistem; `null` la un rol propriu al magazinului. */
  cheie: string | null;
  nume: string;
  descriere: string;
  permisiuni: string[];
  deSistem: boolean;
  /** Cati oameni din echipa il au (activi sau suspendati). */
  membri: number;
  /** Il poate da omul care se uita (la invitare, la schimbarea rolului)? */
  potDa: boolean;
  /** Il poate schimba sau sterge? Doar rolurile proprii se scriu. */
  potScrie: boolean;
}

export interface MembruAfisat {
  userId: string;
  nume: string;
  email: string | null;
  rolId: string;
  stare: "activ" | "suspendat";
  dinData: string;
  euInsumi: boolean;
  /** Ii poate schimba omul care se uita rolul sau starea, ori il poate scoate? */
  potSchimba: boolean;
}

export interface InvitatieAfisata {
  id: string;
  email: string;
  rolId: string;
  trimisaLa: string;
  expiraLa: string;
  expirata: boolean;
}

export interface DateleEchipei {
  proprietar: { userId: string; nume: string; email: string | null; euInsumi: boolean };
  membri: MembruAfisat[];
  invitatii: InvitatieAfisata[];
  roluri: RolAfisat[];
  locuri: LocuriInEchipa;
  /** Omul care se uita are `echipa.administreaza` (sau e proprietarul). */
  potAdministra: boolean;
  suntProprietar: boolean;
}

/** De unde se iau adresele de e-mail ale conturilor. In probe se da una care nu atinge serviciul de autentificare. */
export type CititorDeAdrese = (ids: readonly string[]) => Promise<Map<string, string>>;

/** Adresele conturilor, de la serviciul de autentificare (adresa nu sta pe profil). O citire cazuta lasa adresa goala. */
export function adreseleDinAutentificare(admin: ClientBaza): CititorDeAdrese {
  return async (ids) => {
    const adrese = new Map<string, string>();
    await Promise.all(ids.map(async (id) => {
      try {
        const { data } = await admin.auth.admin.getUserById(id);
        const adresa = data?.user?.email;
        if (adresa) adrese.set(id, adresa.toLowerCase());
      } catch {
        /* fara adresa */
      }
    }));
    return adrese;
  };
}

const ORDINEA_SISTEM = new Map(ROLURI_DE_SISTEM.map((r, loc) => [r.cheie, loc]));

interface RandRol {
  id: string;
  cheie: string | null;
  nume: string;
  descriere: string;
  permisiuni: string[] | null;
  business_id: string | null;
}

/** Rolurile care se pot folosi intr-un magazin: cele de sistem (in ordinea din lista) si cele proprii (dupa nume). */
export async function rolurileMagazinului(admin: ClientBaza, magazinId: string): Promise<RandRol[] | null> {
  /*
   * ⚠ Numele constantei e dinadins al ei. Unealta `scripts/tests/coloane-cerute-exista.mjs` leaga orice
   * `.select(<nume>)` din proiect de constanta de sir cu acel nume: cat s-a numit `coloane`, coloanele rolurilor au
   * fost cautate in `businesses` (poarta are un parametru `coloane`) si raportate ca lipsa.
   */
  const coloaneleRolului = "id, cheie, nume, descriere, permisiuni, business_id";
  const [sistem, proprii] = await Promise.all([
    admin.from("roluri_magazin").select(coloaneleRolului).is("business_id", null),
    admin.from("roluri_magazin").select(coloaneleRolului).eq("business_id", magazinId),
  ]);
  if (sistem.error || proprii.error) return null;
  const deSistem = [...(sistem.data ?? [])].sort(
    (a, b) => (ORDINEA_SISTEM.get(a.cheie ?? "") ?? 99) - (ORDINEA_SISTEM.get(b.cheie ?? "") ?? 99),
  );
  const aleLui = [...(proprii.data ?? [])].sort((a, b) => a.nume.localeCompare(b.nume, "ro"));
  return [...deSistem, ...aleLui];
}

export function rolJudecat(rol: Pick<RandRol, "cheie" | "business_id" | "permisiuni">): RolJudecat {
  return { cheie: rol.cheie, business_id: rol.business_id, permisiuni: rol.permisiuni ?? [] };
}

export async function dateleEchipei(
  admin: ClientBaza,
  magazin: { id: string; user_id: string },
  plan: string | null | undefined,
  calitate: Calitate,
  contId: string,
  optiuni: { adrese?: CititorDeAdrese; acum?: Date } = {},
): Promise<DateleEchipei | null> {
  const acum = (optiuni.acum ?? new Date()).getTime();
  const [membriR, invitatiiR, roluri] = await Promise.all([
    admin.from("membri_magazin").select("user_id, rol_id, stare, created_at").eq("business_id", magazin.id).order("created_at", { ascending: true }),
    admin.from("invitatii_magazin").select("id, email, rol_id, created_at, expira_la")
      .eq("business_id", magazin.id).is("acceptata_la", null).is("revocata_la", null).order("created_at", { ascending: false }),
    rolurileMagazinului(admin, magazin.id),
  ]);
  if (membriR.error || invitatiiR.error || !roluri) return null;

  /*
   * Ordinea oamenilor nu are voie sa se schimbe dupa o apasare: dupa clipa intrarii in echipa, iar la aceeasi clipa
   * (oameni adusi deodata) dupa cont. Cu un singur criteriu, baza ii intorcea pe cei de la aceeasi clipa cum ii avea
   * la indemana, iar omul caruia tocmai i s-a schimbat rolul sarea la coada listei (vazut in browser, 01.12.2026).
   */
  const membriBruti = [...(membriR.data ?? [])].sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
    return a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0;
  });
  const conturi = [magazin.user_id, ...membriBruti.map((m) => m.user_id)];
  const [profileR, adrese] = await Promise.all([
    admin.from("users_profile").select("id, full_name").in("id", conturi),
    (optiuni.adrese ?? adreseleDinAutentificare(admin))(conturi),
  ]);
  const nume = new Map((profileR.data ?? []).map((p) => [p.id, (p.full_name ?? "").trim()]));
  const rolDupaId = new Map(roluri.map((r) => [r.id, r]));

  const membri: MembruAfisat[] = membriBruti.map((m) => {
    const rol = rolDupaId.get(m.rol_id);
    return {
      userId: m.user_id,
      nume: nume.get(m.user_id) ?? "",
      email: adrese.get(m.user_id) ?? null,
      rolId: m.rol_id,
      stare: m.stare === "suspendat" ? "suspendat" : "activ",
      dinData: m.created_at,
      euInsumi: m.user_id === contId,
      potSchimba: !!rol && areVoie(calitate, "echipa.administreaza")
        && poateSchimbaMembrul(calitate, contId, { userId: m.user_id, rol: rolJudecat(rol) }).voie,
    };
  });

  const invitatii: InvitatieAfisata[] = (invitatiiR.data ?? []).map((i) => ({
    id: i.id,
    email: i.email,
    rolId: i.rol_id,
    trimisaLa: i.created_at,
    expiraLa: i.expira_la,
    expirata: new Date(i.expira_la).getTime() <= acum,
  }));

  const cati = new Map<string, number>();
  for (const m of membriBruti) cati.set(m.rol_id, (cati.get(m.rol_id) ?? 0) + 1);
  const potAdministra = areVoie(calitate, "echipa.administreaza");

  return {
    proprietar: {
      userId: magazin.user_id,
      nume: nume.get(magazin.user_id) ?? "",
      email: adrese.get(magazin.user_id) ?? null,
      euInsumi: magazin.user_id === contId,
    },
    membri,
    invitatii,
    roluri: roluri.map((r) => ({
      id: r.id,
      cheie: r.cheie,
      nume: r.nume,
      descriere: r.descriere,
      permisiuni: r.permisiuni ?? [],
      deSistem: r.business_id === null,
      membri: cati.get(r.id) ?? 0,
      potDa: potAdministra && poateDaRolul(calitate, rolJudecat(r), magazin.id).voie,
      potScrie: potAdministra && r.business_id !== null && poateScrieRolul(calitate, r.permisiuni ?? [], r.permisiuni ?? []).voie,
    })),
    locuri: locuriInEchipa(plan, membriBruti.length, invitatii.filter((i) => !i.expirata).length),
    potAdministra,
    suntProprietar: calitate.fel === "proprietar",
  };
}
