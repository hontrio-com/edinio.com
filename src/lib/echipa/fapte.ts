import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import type { Calitate } from "@/lib/acces/cerinte";
import { ROLURI_DE_SISTEM } from "@/lib/acces/permisiuni";
import type { CheieFapta } from "./etichete-jurnal";
import { amprentaJetonului, expirareaInvitatiei, jetonNou } from "./jeton";
import { rolJudecat, rolurileMagazinului, type CititorDeAdrese } from "./date";
import {
  emailCurat, locuriInEchipa, numeDeRol, permisiuniIntregi, poateDaRolul, poateSchimbaMembrul, poateScrieRolul,
} from "./reguli";

/*
 * FAPTELE ECHIPEI: invitarea, retragerea unei invitatii, schimbarea rolului, suspendarea, scoaterea, plecarea si
 * rolurile proprii (etapa E8 din docs/magazine-si-roluri/PLAN.md).
 *
 * Fiecare functie primeste un CONTEXT deja verificat de poarta (magazinul, omul si calitatea lui) si scrie cu cheia
 * de serviciu: tabelele echipei nu se scriu din browser. Actiunile din `lib/actions/echipa.actions.ts` fac doar
 * intrarea (sesiunea si poarta), cheama fapta de aici si scriu randul de jurnal pe care ea il intoarce.
 *
 * De ce despartit asa: faptele se pot proba pe o baza in memorie, cu oameni si roluri adevarate, fara cerere, fara
 * cookie-uri si fara e-mail.
 *
 * ⚠ Regulile dintre doi oameni (cine pe cine poate schimba, ce rol poate da) sunt in `./reguli` si se aplica AICI,
 * la fiecare fapta: interfata doar le oglindeste.
 */

type ClientBaza = SupabaseClient<Database>;

export interface Context {
  admin: ClientBaza;
  magazin: { id: string; user_id: string };
  /** In ce calitate lucreaza in magazin omul care face fapta. */
  calitate: Calitate;
  contId: string;
  adrese: CititorDeAdrese;
  acum?: Date;
}

/** Randul de jurnal pe care il cere o fapta reusita. Il scrie actiunea, care are cererea in mana. */
export interface DeJurnal {
  actiune: CheieFapta;
  tintaTip?: string;
  tintaId?: string;
  detalii?: Record<string, unknown>;
}

export type Rezultat<T = object> = ({ ok: true; jurnal: DeJurnal } & T) | { ok: false; mesaj: string };

const refuz = (mesaj: string): { ok: false; mesaj: string } => ({ ok: false, mesaj });
const INCEARCA = "Nu am putut salva. Încearcă din nou.";
const ARATA_A_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const eId = (v: unknown): v is string => typeof v === "string" && ARATA_A_ID.test(v);

/** Cate roluri proprii poate avea un magazin. Nu e o limita de plan: tine tabelul si lista de roluri de citit. */
export const ROLURI_PROPRII_CEL_MULT = 20;

/** Trimite invitatia pe e-mail si spune daca a plecat. */
export type TrimiteInvitatia = (date: { catre: string; rol: string; jeton: string }) => Promise<boolean>;

async function numeleContului(admin: ClientBaza, contId: string, adrese: CititorDeAdrese): Promise<string> {
  const { data } = await admin.from("users_profile").select("full_name").eq("id", contId).maybeSingle();
  const nume = (data?.full_name ?? "").trim();
  if (nume) return nume;
  return (await adrese([contId])).get(contId) ?? "";
}

function mesajFaraLocuri(limita: number): string {
  if (limita === 0) return "Planul magazinului nu include o echipă. Alege un plan Basic, Premium sau Ultra ca să inviți oameni.";
  return `Echipa are deja ${limita === 1 ? "un om" : `${limita} oameni`}, cât permite planul magazinului (se numără și invitațiile care așteaptă). Treci pe un plan mai mare sau scoate pe cineva.`;
}

// ───────────────────────────── invitatiile ─────────────────────────────

export async function invita(
  ctx: Context,
  date: { email: unknown; rolId: unknown; plan: string | null; planCitit: boolean },
  trimite: TrimiteInvitatia,
): Promise<Rezultat<{ emailTrimis: boolean }>> {
  const email = emailCurat(date.email);
  if (!email) return refuz("Scrie o adresă de e-mail validă.");
  if (!eId(date.rolId)) return refuz("Alege un rol.");
  const { admin, magazin } = ctx;

  const roluri = await rolurileMagazinului(admin, magazin.id);
  if (!roluri) return refuz(INCEARCA);
  const rol = roluri.find((r) => r.id === date.rolId);
  if (!rol) return refuz("Rolul ales nu mai există.");
  const verdict = poateDaRolul(ctx.calitate, rolJudecat(rol), magazin.id);
  if (!verdict.voie) return refuz(verdict.motiv);

  const { data: membri, error: eMembri } = await admin.from("membri_magazin").select("user_id").eq("business_id", magazin.id);
  if (eMembri) return refuz(INCEARCA);
  const conturi = [magazin.user_id, ...(membri ?? []).map((m) => m.user_id)];
  const adrese = await ctx.adrese(conturi);
  if (adrese.get(magazin.user_id) === email) return refuz("Adresa aceasta este a proprietarului magazinului.");
  if ((membri ?? []).some((m) => adrese.get(m.user_id) === email)) return refuz("Omul acesta face deja parte din echipă.");

  /* „Nu stiu ce plan are magazinul” nu deschide un loc in echipa. */
  if (!date.planCitit) return refuz("Nu am putut verifica planul magazinului. Încearcă din nou.");
  const acum = ctx.acum ?? new Date();
  const { data: deschise, error: eDeschise } = await admin
    .from("invitatii_magazin").select("id, email, expira_la")
    .eq("business_id", magazin.id).is("acceptata_la", null).is("revocata_la", null);
  if (eDeschise) return refuz(INCEARCA);
  /* Invitatia veche pe aceeasi adresa nu se numara: cea noua ii ia locul. */
  const careAsteapta = (deschise ?? []).filter((i) => i.email !== email && new Date(i.expira_la).getTime() > acum.getTime()).length;
  const locuri = locuriInEchipa(date.plan, (membri ?? []).length, careAsteapta);
  if (locuri.limita !== null && locuri.libere !== null && locuri.libere < 1) return refuz(mesajFaraLocuri(locuri.limita));

  /* O singura invitatie deschisa pe adresa, intr-un magazin (asa cere si baza): cea veche se retrage. */
  const vechi = (deschise ?? []).filter((i) => i.email === email).map((i) => i.id);
  if (vechi.length > 0) {
    const { error } = await admin.from("invitatii_magazin").update({ revocata_la: acum.toISOString() }).in("id", vechi);
    if (error) return refuz(INCEARCA);
  }

  const jeton = jetonNou();
  const { data: noua, error: eNoua } = await admin
    .from("invitatii_magazin")
    .insert({
      business_id: magazin.id,
      email,
      rol_id: rol.id,
      amprenta_jeton: amprentaJetonului(jeton),
      invitat_de: ctx.contId,
      expira_la: expirareaInvitatiei(acum).toISOString(),
    })
    .select("id")
    .single();
  if (eNoua || !noua) return refuz(INCEARCA);

  const emailTrimis = await trimite({ catre: email, rol: rol.nume, jeton });
  return {
    ok: true,
    emailTrimis,
    jurnal: { actiune: "echipa.invitatie_trimisa", tintaTip: "invitatie", tintaId: noua.id, detalii: { email, rol_nou: rol.nume } },
  };
}

/** Invitatia DESCHISA a magazinului, cu rolul ei. `null` = nu exista, e a altui magazin, ori e deja inchisa. */
async function invitatiaDeschisa(ctx: Context, invitatieId: unknown) {
  if (!eId(invitatieId)) return null;
  const { data } = await ctx.admin
    .from("invitatii_magazin").select("id, email, rol_id, expira_la")
    .eq("id", invitatieId).eq("business_id", ctx.magazin.id).is("acceptata_la", null).is("revocata_la", null)
    .maybeSingle();
  if (!data) return null;
  const roluri = await rolurileMagazinului(ctx.admin, ctx.magazin.id);
  const rol = roluri?.find((r) => r.id === data.rol_id);
  return rol ? { invitatie: data, rol } : null;
}

/**
 * Retrimite o invitatie: jeton NOU (cel vechi nu mai merge), inca 7 zile. O invitatie expirata isi reia locul in
 * echipa, deci se verifica din nou locurile de pe plan.
 */
export async function retrimite(
  ctx: Context,
  date: { invitatieId: unknown; plan: string | null; planCitit: boolean },
  trimite: TrimiteInvitatia,
): Promise<Rezultat<{ emailTrimis: boolean }>> {
  const gasita = await invitatiaDeschisa(ctx, date.invitatieId);
  if (!gasita) return refuz("Invitația nu mai există.");
  const { invitatie, rol } = gasita;
  const verdict = poateDaRolul(ctx.calitate, rolJudecat(rol), ctx.magazin.id);
  if (!verdict.voie) return refuz(verdict.motiv);

  const acum = ctx.acum ?? new Date();
  if (new Date(invitatie.expira_la).getTime() <= acum.getTime()) {
    if (!date.planCitit) return refuz("Nu am putut verifica planul magazinului. Încearcă din nou.");
    const [{ data: membri, error: eMembri }, { data: deschise, error: eDeschise }] = await Promise.all([
      ctx.admin.from("membri_magazin").select("user_id").eq("business_id", ctx.magazin.id),
      ctx.admin.from("invitatii_magazin").select("id, expira_la")
        .eq("business_id", ctx.magazin.id).is("acceptata_la", null).is("revocata_la", null),
    ]);
    if (eMembri || eDeschise) return refuz(INCEARCA);
    const careAsteapta = (deschise ?? []).filter((i) => i.id !== invitatie.id && new Date(i.expira_la).getTime() > acum.getTime()).length;
    const locuri = locuriInEchipa(date.plan, (membri ?? []).length, careAsteapta);
    if (locuri.limita !== null && locuri.libere !== null && locuri.libere < 1) return refuz(mesajFaraLocuri(locuri.limita));
  }

  const jeton = jetonNou();
  const { data: scrisa, error } = await ctx.admin
    .from("invitatii_magazin")
    .update({ amprenta_jeton: amprentaJetonului(jeton), expira_la: expirareaInvitatiei(acum).toISOString(), invitat_de: ctx.contId })
    .eq("id", invitatie.id).is("acceptata_la", null).is("revocata_la", null)
    .select("id");
  if (error || (scrisa ?? []).length !== 1) return refuz("Invitația nu mai există.");

  const emailTrimis = await trimite({ catre: invitatie.email, rol: rol.nume, jeton });
  return {
    ok: true,
    emailTrimis,
    jurnal: { actiune: "echipa.invitatie_retrimisa", tintaTip: "invitatie", tintaId: invitatie.id, detalii: { email: invitatie.email, rol_nou: rol.nume } },
  };
}

export async function revoca(ctx: Context, invitatieId: unknown): Promise<Rezultat> {
  const gasita = await invitatiaDeschisa(ctx, invitatieId);
  if (!gasita) return refuz("Invitația nu mai există.");
  /* Cine n-ar putea da rolul acesta nu poate nici sa-i retraga invitatia (de pilda cea a unui administrator). */
  const verdict = poateDaRolul(ctx.calitate, rolJudecat(gasita.rol), ctx.magazin.id);
  if (!verdict.voie) return refuz(verdict.motiv);
  const { data: scrisa, error } = await ctx.admin
    .from("invitatii_magazin")
    .update({ revocata_la: (ctx.acum ?? new Date()).toISOString() })
    .eq("id", gasita.invitatie.id).is("acceptata_la", null).is("revocata_la", null)
    .select("id");
  if (error || (scrisa ?? []).length !== 1) return refuz("Invitația nu mai există.");
  return {
    ok: true,
    jurnal: { actiune: "echipa.invitatie_revocata", tintaTip: "invitatie", tintaId: gasita.invitatie.id, detalii: { email: gasita.invitatie.email } },
  };
}

// ───────────────────────────── membrii ─────────────────────────────

/** Randul de membru al unui om din echipa magazinului, cu rolul lui de acum. */
async function membrul(ctx: Context, userId: unknown) {
  if (!eId(userId)) return null;
  const { data } = await ctx.admin
    .from("membri_magazin").select("user_id, rol_id, stare")
    .eq("business_id", ctx.magazin.id).eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;
  const roluri = await rolurileMagazinului(ctx.admin, ctx.magazin.id);
  if (!roluri) return null;
  const rol = roluri.find((r) => r.id === data.rol_id);
  return rol ? { rand: data, rol, roluri } : null;
}

export async function schimbaRolul(ctx: Context, userId: unknown, rolId: unknown): Promise<Rezultat> {
  const gasit = await membrul(ctx, userId);
  if (!gasit) return refuz("Omul nu mai face parte din echipă.");
  const poate = poateSchimbaMembrul(ctx.calitate, ctx.contId, { userId: gasit.rand.user_id, rol: rolJudecat(gasit.rol) });
  if (!poate.voie) return refuz(poate.motiv);
  const nou = eId(rolId) ? gasit.roluri.find((r) => r.id === rolId) : undefined;
  if (!nou) return refuz("Rolul ales nu mai există.");
  const da = poateDaRolul(ctx.calitate, rolJudecat(nou), ctx.magazin.id);
  if (!da.voie) return refuz(da.motiv);
  if (nou.id === gasit.rol.id) return refuz("Omul are deja rolul acesta.");

  const { data: scris, error } = await ctx.admin
    .from("membri_magazin").update({ rol_id: nou.id })
    .eq("business_id", ctx.magazin.id).eq("user_id", gasit.rand.user_id)
    .select("user_id");
  if (error || (scris ?? []).length !== 1) return refuz(INCEARCA);
  return {
    ok: true,
    jurnal: {
      actiune: "echipa.rol_schimbat", tintaTip: "membru", tintaId: gasit.rand.user_id,
      detalii: { nume: await numeleContului(ctx.admin, gasit.rand.user_id, ctx.adrese), rol_vechi: gasit.rol.nume, rol_nou: nou.nume },
    },
  };
}

export async function puneStarea(ctx: Context, userId: unknown, stare: "activ" | "suspendat"): Promise<Rezultat> {
  const gasit = await membrul(ctx, userId);
  if (!gasit) return refuz("Omul nu mai face parte din echipă.");
  const poate = poateSchimbaMembrul(ctx.calitate, ctx.contId, { userId: gasit.rand.user_id, rol: rolJudecat(gasit.rol) });
  if (!poate.voie) return refuz(poate.motiv);
  if (gasit.rand.stare === stare) return refuz(stare === "suspendat" ? "Accesul omului este deja suspendat." : "Omul are deja acces.");

  const { data: scris, error } = await ctx.admin
    .from("membri_magazin").update({ stare })
    .eq("business_id", ctx.magazin.id).eq("user_id", gasit.rand.user_id)
    .select("user_id");
  if (error || (scris ?? []).length !== 1) return refuz(INCEARCA);
  return {
    ok: true,
    jurnal: {
      actiune: stare === "suspendat" ? "echipa.membru_suspendat" : "echipa.membru_reactivat",
      tintaTip: "membru", tintaId: gasit.rand.user_id,
      detalii: { nume: await numeleContului(ctx.admin, gasit.rand.user_id, ctx.adrese) },
    },
  };
}

/** Scoate randul de membru si urma lui din magazin („ultimul magazin folosit”, clopotelul). */
async function scoateRandul(ctx: Context, userId: string): Promise<boolean> {
  const { data: sters, error } = await ctx.admin
    .from("membri_magazin").delete()
    .eq("business_id", ctx.magazin.id).eq("user_id", userId)
    .select("user_id");
  if (error || (sters ?? []).length !== 1) return false;
  /* Urma e doar o tinere de minte: daca nu se poate sterge, omul tot nu mai are acces. */
  await ctx.admin.from("stare_membru").delete().eq("business_id", ctx.magazin.id).eq("user_id", userId);
  return true;
}

export async function scoate(ctx: Context, userId: unknown): Promise<Rezultat> {
  const gasit = await membrul(ctx, userId);
  if (!gasit) return refuz("Omul nu mai face parte din echipă.");
  const poate = poateSchimbaMembrul(ctx.calitate, ctx.contId, { userId: gasit.rand.user_id, rol: rolJudecat(gasit.rol) });
  if (!poate.voie) return refuz(poate.motiv);
  const nume = await numeleContului(ctx.admin, gasit.rand.user_id, ctx.adrese);
  if (!(await scoateRandul(ctx, gasit.rand.user_id))) return refuz(INCEARCA);
  return {
    ok: true,
    jurnal: { actiune: "echipa.membru_scos", tintaTip: "membru", tintaId: gasit.rand.user_id, detalii: { nume, rol_vechi: gasit.rol.nume } },
  };
}

/** Omul pleaca singur din echipa. Proprietarul nu poate pleca: isi muta proprietatea sau isi sterge magazinul. */
export async function pleaca(ctx: Context): Promise<Rezultat> {
  if (ctx.calitate.fel !== "membru") {
    return refuz("Ești proprietarul magazinului. Ca să pleci, mută proprietatea către alt om din echipă sau șterge magazinul.");
  }
  if (!(await scoateRandul(ctx, ctx.contId))) return refuz(INCEARCA);
  return {
    ok: true,
    jurnal: { actiune: "echipa.a_plecat", tintaTip: "membru", tintaId: ctx.contId, detalii: { rol_vechi: ctx.calitate.rol.nume } },
  };
}

// ───────────────────────────── rolurile proprii ─────────────────────────────

const NUME_DE_SISTEM = new Set(ROLURI_DE_SISTEM.map((r) => r.nume.toLocaleLowerCase("ro")).concat("proprietar"));

export async function salveazaRol(
  ctx: Context,
  date: { id?: unknown; nume: unknown; descriere: unknown; permisiuni: unknown },
): Promise<Rezultat<{ rolId: string }>> {
  const nume = numeDeRol(date.nume);
  if (!nume) return refuz("Numele rolului are între 2 și 40 de caractere.");
  if (NUME_DE_SISTEM.has(nume.toLocaleLowerCase("ro"))) return refuz("Numele acesta e al unui rol care există deja. Alege altul.");
  const descriere = typeof date.descriere === "string" ? date.descriere.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (!Array.isArray(date.permisiuni)) return refuz("Alege ce poate face rolul.");
  const permisiuni = permisiuniIntregi(date.permisiuni);
  const { admin, magazin } = ctx;

  if (date.id === undefined || date.id === null) {
    const verdict = poateScrieRolul(ctx.calitate, permisiuni);
    if (!verdict.voie) return refuz(verdict.motiv);
    const { data: proprii, error: eProprii } = await admin.from("roluri_magazin").select("id").eq("business_id", magazin.id);
    if (eProprii) return refuz(INCEARCA);
    if ((proprii ?? []).length >= ROLURI_PROPRII_CEL_MULT) return refuz(`Un magazin poate avea cel mult ${ROLURI_PROPRII_CEL_MULT} de roluri proprii.`);
    const { data: nou, error } = await admin
      .from("roluri_magazin").insert({ business_id: magazin.id, nume, descriere, permisiuni }).select("id").single();
    if (error?.code === "23505") return refuz("Există deja un rol cu numele acesta.");
    if (error || !nou) return refuz(INCEARCA);
    return {
      ok: true,
      rolId: nou.id,
      jurnal: { actiune: "echipa.rol_creat", tintaTip: "rol", tintaId: nou.id, detalii: { nume, ce: `${permisiuni.length} permisiuni` } },
    };
  }

  if (!eId(date.id)) return refuz("Rolul nu mai există.");
  /* Doar rolurile PROPRII ale acestui magazin se scriu: cele de sistem sunt ale tuturor magazinelor. */
  const { data: vechi } = await admin
    .from("roluri_magazin").select("id, nume, permisiuni").eq("id", date.id).eq("business_id", magazin.id).maybeSingle();
  if (!vechi) return refuz("Rolul nu mai există.");
  const verdict = poateScrieRolul(ctx.calitate, permisiuni, vechi.permisiuni ?? []);
  if (!verdict.voie) return refuz(verdict.motiv);
  const { data: scris, error } = await admin
    .from("roluri_magazin").update({ nume, descriere, permisiuni })
    .eq("id", vechi.id).eq("business_id", magazin.id)
    .select("id");
  if (error?.code === "23505") return refuz("Există deja un rol cu numele acesta.");
  if (error || (scris ?? []).length !== 1) return refuz(INCEARCA);
  return {
    ok: true,
    rolId: vechi.id,
    jurnal: { actiune: "echipa.rol_editat", tintaTip: "rol", tintaId: vechi.id, detalii: { nume, ce: `${permisiuni.length} permisiuni` } },
  };
}

export async function stergeRol(ctx: Context, rolId: unknown): Promise<Rezultat> {
  if (!eId(rolId)) return refuz("Rolul nu mai există.");
  const { admin, magazin } = ctx;
  const { data: rol } = await admin
    .from("roluri_magazin").select("id, nume, permisiuni").eq("id", rolId).eq("business_id", magazin.id).maybeSingle();
  if (!rol) return refuz("Rolul nu mai există.");
  const verdict = poateScrieRolul(ctx.calitate, [], rol.permisiuni ?? []);
  if (!verdict.voie) return refuz(verdict.motiv);

  const [{ data: cuRol, error: eMembri }, { data: invitati, error: eInvitati }] = await Promise.all([
    admin.from("membri_magazin").select("user_id").eq("business_id", magazin.id).eq("rol_id", rol.id),
    admin.from("invitatii_magazin").select("id").eq("business_id", magazin.id).eq("rol_id", rol.id).is("acceptata_la", null).is("revocata_la", null),
  ]);
  if (eMembri || eInvitati) return refuz(INCEARCA);
  if ((cuRol ?? []).length > 0) {
    const n = (cuRol ?? []).length;
    return refuz(n === 1
      ? "Rolul e folosit de un om din echipă. Dă-i alt rol înainte să-l ștergi."
      : `Rolul e folosit de ${n} oameni din echipă. Dă-le alt rol înainte să-l ștergi.`);
  }
  if ((invitati ?? []).length > 0) return refuz("Există invitații trimise cu rolul acesta. Retrage-le înainte să-l ștergi.");

  const { data: sters, error } = await admin
    .from("roluri_magazin").delete().eq("id", rol.id).eq("business_id", magazin.id).select("id");
  /* 23503: intre timp cineva a primit rolul. Baza tine rolul cat timp il are un om. */
  if (error?.code === "23503") return refuz("Rolul e folosit de cineva din echipă. Dă-i alt rol înainte să-l ștergi.");
  if (error || (sters ?? []).length !== 1) return refuz(INCEARCA);
  return { ok: true, jurnal: { actiune: "echipa.rol_sters", tintaTip: "rol", tintaId: rol.id, detalii: { nume: rol.nume } } };
}
