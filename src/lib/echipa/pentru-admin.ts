import type { SupabaseClient } from "@supabase/supabase-js";

/*
 * ECHIPA, VAZUTA DIN PANOUL DE ADMIN (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Suportul Edinio trebuie sa poata raspunde la doua intrebari fara sa intre in contul nimanui:
 *   - cine lucreaza in magazinul acesta (pagina unui magazin);
 *   - in ce magazine lucreaza omul acesta, pe langa ale lui (pagina unui utilizator).
 * Doar citiri, cu cheia de serviciu: paginile de Admin sunt pazite de `requireAdmin`. Adresele de e-mail vin din
 * autentificare, printr-un cititor dat din afara (ca sa se poata proba fara ea).
 *
 * ⚠ O citire cazuta se intoarce ca `null` („nu stiu”), nu ca lista goala: in Admin, „n-are echipa” si „n-am putut
 * citi echipa” sunt doua lucruri, iar al doilea se spune pe ecran.
 */

type RolAlaturat = { cheie: string | null; nume: string } | { cheie: string | null; nume: string }[] | null;

function numeleRolului(rol: RolAlaturat): string {
  const r = Array.isArray(rol) ? rol[0] : rol;
  return r?.nume ?? "Rol necunoscut";
}

export interface MembruInAdmin {
  id: string;
  nume: string;
  email: string;
  rol: string;
  stare: string;
  /** De cand e in echipa (ISO). */
  din: string;
}

export interface EchipaInAdmin {
  membri: MembruInAdmin[];
  /** Invitatii trimise, neacceptate, neretrase si inca valabile. */
  invitatiiCareAsteapta: number;
}

/** Oamenii din echipa unui magazin, cei activi intai, apoi dupa vechime. `null` = echipa nu s-a putut citi. */
export async function echipaMagazinuluiPentruAdmin(
  admin: SupabaseClient,
  magazinId: string,
  adrese: (ids: string[]) => Promise<Map<string, string>>,
  acum: Date = new Date(),
): Promise<EchipaInAdmin | null> {
  const [membri, invitatii] = await Promise.all([
    admin.from("membri_magazin").select("user_id, stare, created_at, roluri_magazin(cheie, nume)").eq("business_id", magazinId),
    admin.from("invitatii_magazin").select("expira_la, acceptata_la, revocata_la").eq("business_id", magazinId),
  ]);
  if (membri.error || invitatii.error) return null;
  const randuri = (membri.data ?? []) as { user_id: string; stare: string; created_at: string; roluri_magazin: RolAlaturat }[];
  const ids = randuri.map((m) => m.user_id);
  const [profile, adreseleLor] = await Promise.all([
    ids.length > 0 ? admin.from("users_profile").select("id, full_name").in("id", ids) : Promise.resolve({ data: [], error: null }),
    ids.length > 0 ? adrese(ids) : Promise.resolve(new Map<string, string>()),
  ]);
  const nume = new Map<string, string>(((profile.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, (p.full_name ?? "").trim()]));
  const asteapta = ((invitatii.data ?? []) as { expira_la: string; acceptata_la: string | null; revocata_la: string | null }[])
    .filter((i) => i.acceptata_la === null && i.revocata_la === null && new Date(i.expira_la).getTime() > acum.getTime()).length;
  return {
    membri: randuri
      .map((m) => ({
        id: m.user_id,
        nume: nume.get(m.user_id) ?? "",
        email: adreseleLor.get(m.user_id) ?? "",
        rol: numeleRolului(m.roluri_magazin),
        stare: m.stare,
        din: m.created_at,
      }))
      .sort((a, b) => (a.stare === b.stare ? a.din.localeCompare(b.din) : a.stare === "activ" ? -1 : 1)),
    invitatiiCareAsteapta: asteapta,
  };
}

export interface LocInEchipa {
  magazinId: string;
  magazin: string;
  rol: string;
  stare: string;
  din: string;
}

/** Magazinele ALTORA in care lucreaza un cont, cu rolul lui in fiecare. `null` = nu s-au putut citi. */
export async function locurileContuluiPentruAdmin(admin: SupabaseClient, contId: string): Promise<LocInEchipa[] | null> {
  const { data, error } = await admin
    .from("membri_magazin")
    .select("business_id, stare, created_at, roluri_magazin(cheie, nume)")
    .eq("user_id", contId);
  if (error) return null;
  const randuri = (data ?? []) as { business_id: string; stare: string; created_at: string; roluri_magazin: RolAlaturat }[];
  if (randuri.length === 0) return [];
  const { data: magazine, error: eMagazine } = await admin
    .from("businesses").select("id, store_name, business_name").in("id", randuri.map((m) => m.business_id));
  if (eMagazine) return null;
  const nume = new Map<string, string>(((magazine ?? []) as { id: string; store_name: string | null; business_name: string | null }[])
    .map((m) => [m.id, (m.store_name ?? "").trim() || (m.business_name ?? "").trim() || "Magazin"]));
  return randuri
    .map((m) => ({
      magazinId: m.business_id,
      magazin: nume.get(m.business_id) ?? "Magazin",
      rol: numeleRolului(m.roluri_magazin),
      stare: m.stare,
      din: m.created_at,
    }))
    .sort((a, b) => a.magazin.localeCompare(b.magazin, "ro"));
}
