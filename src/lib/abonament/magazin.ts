import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { magazineleContului } from "@/lib/acces/magazin-curent";
import { clientulDeServiciu } from "./serviciu";
import { getInactiveReason, type InactiveReason } from "@/lib/subscription";
import {
  ABONAMENT_LIPSA, ABONAMENT_NECITIT, COLOANE_ABONAMENT, COLOANE_ABONAMENT_PE_CONT,
  abonamentelePeConturi, abonamentulDeAratatPeCont, celMaiBunAbonament, type AbonamentMagazin, type RandAbonament,
} from "./forma";

/*
 * ABONAMENTUL MAGAZINULUI: singurul loc din care se CITESTE planul (etapa E3 din docs/magazine-si-roluri/PLAN.md).
 *
 * Pana la E3 planul statea pe CONT (`users_profile.plan` si rudele lui) si il citeau 39 de fisiere, fiecare cu
 * interogarea lui. Acum abonamentul e al MAGAZINULUI (`abonamente_magazin`): un om cu doua magazine plateste doua
 * abonamente, iar unul neplatit nu il opreste pe celalalt. Cine are nevoie de plan il cere de aici, cu magazinul.
 * `src/lib/abonament/un-singur-cititor.test.ts` nu lasa pe nimeni altcineva sa citeasca planul de pe cont.
 *
 * ═══ COMUTATORUL DE INTOARCERE ═══
 *
 * `ABONAMENT_DE_PE_CONT=1` in mediu: toate citirile de aici se intorc la coloanele de pe cont, ca inainte de E3.
 * Exista pentru lansare (codul urca citind de pe cont, se ruleaza copierea, se compara, apoi variabila se scoate) si
 * ca iesire de urgenta dupa: coloanele de pe cont raman scrise de webhook cat timp dureaza trecerea (vezi
 * `./scriere.ts`).
 *
 * ⚠ CE ACOPERA PLANUL CONTULUI (01.12.2026, ziua lansarii). Coloanele de pe cont descriu UN abonament: al celui mai
 * vechi magazin al omului. Inainte de E3 el le acoperea pe toate. De la lansare un cont poate avea magazine platite
 * separat, cu planuri diferite (primul caz: trei magazine mutate pe un cont, basic, ultra si premium): pe acelea contul
 * nu le poate descrie, iar citite de pe el, un magazin Ultra ar fi fost tratat ca Basic. De aceea, in starea asta:
 *   - magazinul cel mai vechi al contului si magazinele care nu au inca un rand al lor: planul contului, ca inainte;
 *   - un magazin care nu e cel mai vechi si are randul lui: randul lui, ca in starea obisnuita.
 * Regula sta in `acoperireaConturilor` si o urmeaza toate citirile de mai jos.
 *
 * ═══ TREI RASPUNSURI, NU DOUA ═══
 *
 * `citit` = randul exista; `lipsa` = magazinul nu are abonament (nu a platit niciodata); `necitit` = baza n-a
 * raspuns. Ultimele doua NU sunt acelasi lucru: „nu are” inchide magazinul pana la plata, „nu stiu” il lasa deschis
 * (ca pana acum: o citire cazuta nu opreste un comerciant care plateste). Cine numara limite primeste `free` la
 * amandoua, adica limita cea mai mica.
 */

type ClientBaza = SupabaseClient<Database>;

/** `true` cat timp citirile se fac de pe cont (lansare sau urgenta). Vezi antetul. */
export function abonamentulSeCitesteDePeCont(): boolean {
  return process.env.ABONAMENT_DE_PE_CONT === "1";
}

/** Abonamentul contului, in forma veche, pentru starea „de pe cont”. Cu clientul de serviciu: vezi `abonamentulMagazinului`. */
async function abonamentulDePeCont(userId: string): Promise<AbonamentMagazin> {
  const { data, error } = await clientulDeServiciu()
    .from("users_profile").select(COLOANE_ABONAMENT_PE_CONT).eq("id", userId).maybeSingle();
  if (error || !data) return ABONAMENT_NECITIT;
  return { stare: "citit", ...data, stripe_subscription_id: null };
}

/** Cate identificatoare incap intr-un `.in()`: lista merge in ADRESA cererii, iar adresa are o lungime maxima. */
const TRANSA = 200;

/** Ce acopera planul fiecarui cont, in starea „de pe cont”. */
interface AcoperireaConturilor {
  /** Pentru fiecare cont, magazinele lui acoperite de planul CONTULUI. */
  acoperite: Map<string, Set<string>>;
  /** Randurile magazinelor platite separat de planul contului lor (cele neacoperite), dupa magazin. */
  separate: Map<string, RandAbonament>;
}

/**
 * In starea „de pe cont”: ce acopera planul fiecarui cont dat (vezi antetul), cu randurile magazinelor platite
 * separat. `null` = magazinele nu s-au putut citi. Cu clientul de serviciu; cateva citiri, oricate conturi ar fi.
 *
 * ⚠ Daca RANDURILE de abonament nu se pot citi, planul contului le acopera pe toate, adica starea de dinainte de E3.
 * Comutatorul e iesirea de urgenta tocmai pentru ziua in care tabelul abonamentelor nu e de incredere: atunci planul
 * contului e tot ce se stie, iar „necitit” ar fi lasat magazinele cu limitele planului gratuit.
 */
async function acoperireaConturilor(admin: ClientBaza, conturi: readonly string[]): Promise<AcoperireaConturilor | null> {
  const PAGINA = 1000;
  /* Magazinele fiecarui cont, de la cel mai vechi: primul e cel pe care il descriu coloanele contului. */
  const ale = new Map<string, string[]>();
  for (let i = 0; i < conturi.length; i += TRANSA) {
    const transa = conturi.slice(i, i + TRANSA);
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await admin
        .from("businesses").select("id, user_id").in("user_id", transa)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(de, de + PAGINA - 1);
      if (error) return null;
      for (const m of data ?? []) ale.set(m.user_id, [...(ale.get(m.user_id) ?? []), m.id]);
      if (!data || data.length < PAGINA) break;
    }
  }

  /* Un rand propriu conteaza numai la magazinele care NU sunt cel mai vechi al contului lor. */
  const deIntrebat = [...ale.values()].flatMap((magazine) => magazine.slice(1));
  const separate = new Map<string, RandAbonament>();
  for (let i = 0; i < deIntrebat.length; i += TRANSA) {
    const { data, error } = await admin
      .from("abonamente_magazin").select(`business_id, ${COLOANE_ABONAMENT}`).in("business_id", deIntrebat.slice(i, i + TRANSA));
    /* Randurile nu se pot citi: niciun magazin nu mai e socotit „cu randul lui”, deci planul contului le acopera pe toate. */
    if (error) { separate.clear(); break; }
    for (const { business_id, ...a } of data ?? []) if (business_id) separate.set(business_id, a);
  }

  const acoperite = new Map<string, Set<string>>();
  for (const cont of conturi) {
    acoperite.set(cont, new Set((ale.get(cont) ?? []).filter((id, k) => k === 0 || !separate.has(id))));
  }
  return { acoperite, separate };
}

/**
 * Abonamentul unui magazin.
 *
 * ⚠ NU verifica cine intreaba: cine cheama a dovedit deja ca are voie in magazin (poarta din `lib/acces`). Cu
 * clientul de sesiune il mai apara si regula din baza (proprietarul isi citeste doar randul lui). In starea „de pe
 * cont” citirea se face cu clientul de serviciu, fiindca planul sta pe randul PROPRIETARULUI, iar cel care intreaba
 * poate fi altcineva (un membru al echipei, un cron).
 */
export async function abonamentulMagazinului(db: ClientBaza, businessId: string): Promise<AbonamentMagazin> {
  if (abonamentulSeCitesteDePeCont()) {
    const admin = clientulDeServiciu();
    const { data: magazin, error } = await admin.from("businesses").select("user_id").eq("id", businessId).maybeSingle();
    if (error || !magazin?.user_id) return ABONAMENT_NECITIT;
    const acoperire = await acoperireaConturilor(admin, [magazin.user_id]);
    if (acoperire === null) return ABONAMENT_NECITIT;
    /* Platit separat de planul contului: randul lui. Altfel il acopera planul contului. */
    const separat = acoperire.separate.get(businessId);
    return separat ? { stare: "citit", ...separat } : abonamentulDePeCont(magazin.user_id);
  }
  const { data, error } = await db
    .from("abonamente_magazin").select(COLOANE_ABONAMENT).eq("business_id", businessId).maybeSingle();
  if (error) return ABONAMENT_NECITIT;
  if (!data) return ABONAMENT_LIPSA;
  return { stare: "citit", ...data };
}

/** Doar planul, pentru limite si functii pe plan. `free` cand magazinul n-are abonament sau citirea a cazut. */
export async function planulMagazinului(db: ClientBaza, businessId: string): Promise<string> {
  return (await abonamentulMagazinului(db, businessId)).plan;
}

/** Abonamentele mai multor magazine, dintr-o citire. `deLa(id)` raspunde pentru fiecare, cu aceleasi trei stari. */
export interface AbonamenteCitite {
  necitite: boolean;
  deLa(businessId: string): AbonamentMagazin;
}

/**
 * Abonamentele unei liste de magazine (pagini de admin, cronuri, liste). O citire cazuta nu se ascunde: `necitite`
 * devine `true` si fiecare `deLa()` raspunde `necitit`, nu „fara abonament”.
 */
export async function abonamenteleMagazinelor(db: ClientBaza, businessIds: readonly string[]): Promise<AbonamenteCitite> {
  const iduri = [...new Set(businessIds)];
  const gasite = new Map<string, AbonamentMagazin>();
  let necitite = false;

  if (abonamentulSeCitesteDePeCont()) {
    const admin = clientulDeServiciu();
    const proprietari = new Map<string, string>();
    for (let i = 0; i < iduri.length && !necitite; i += TRANSA) {
      const { data, error } = await admin.from("businesses").select("id, user_id").in("id", iduri.slice(i, i + TRANSA));
      if (error) necitite = true;
      for (const m of data ?? []) proprietari.set(m.id, m.user_id);
    }
    const conturi = [...new Set(proprietari.values())];
    const peCont = new Map<string, AbonamentMagazin>();
    for (let i = 0; i < conturi.length && !necitite; i += TRANSA) {
      const { data, error } = await admin
        .from("users_profile").select(`id, ${COLOANE_ABONAMENT_PE_CONT}`).in("id", conturi.slice(i, i + TRANSA));
      if (error) necitite = true;
      for (const { id, ...p } of data ?? []) peCont.set(id, { stare: "citit", ...p, stripe_subscription_id: null });
    }
    /*
     * Magazinele platite separat de planul contului isi citesc randul (vezi `acoperireaConturilor`). Un cont cu un
     * singur magazin printre cele cerute poate avea si altele, deci „e cel mai vechi al contului?” se afla de la baza.
     */
    const acoperire = necitite ? null : await acoperireaConturilor(admin, conturi);
    if (acoperire === null) necitite = true;
    for (const [magazin, cont] of proprietari) {
      const separat = acoperire?.separate.get(magazin);
      gasite.set(magazin, separat ? { stare: "citit", ...separat } : peCont.get(cont) ?? ABONAMENT_NECITIT);
    }
  } else {
    for (let i = 0; i < iduri.length && !necitite; i += TRANSA) {
      const { data, error } = await db
        .from("abonamente_magazin").select(`business_id, ${COLOANE_ABONAMENT}`).in("business_id", iduri.slice(i, i + TRANSA));
      if (error) necitite = true;
      for (const { business_id, ...a } of data ?? []) if (business_id) gasite.set(business_id, { stare: "citit", ...a });
    }
  }

  const lipsa = abonamentulSeCitesteDePeCont() ? ABONAMENT_NECITIT : ABONAMENT_LIPSA;
  return { necitite, deLa: (id) => (necitite ? ABONAMENT_NECITIT : gasite.get(id) ?? lipsa) };
}

/**
 * Abonamentul PLATIT care asteapta un magazin: omul a platit (la inscriere sau la „Adauga un magazin”) si inca nu a
 * creat magazinul. `null` daca nu asteapta niciunul. Cand sunt mai multe, cel mai bun: platit si neexpirat intai.
 *
 * In starea „de pe cont” e planul contului, ca inainte de E3 (acolo plata se scria pe cont si atat).
 */
export async function abonamentulInAsteptare(db: ClientBaza, userId: string): Promise<AbonamentMagazin | null> {
  if (abonamentulSeCitesteDePeCont()) {
    const a = await abonamentulDePeCont(userId);
    return a.stare === "citit" ? a : null;
  }
  const { data, error } = await db
    .from("abonamente_magazin").select(COLOANE_ABONAMENT).eq("cont_in_asteptare", userId).is("business_id", null);
  if (error || !data?.length) return null;
  const celMaiBun = celMaiBunAbonament(data);
  return celMaiBun ? { stare: "citit", ...celMaiBun } : null;
}

/**
 * De ce nu mai are voie magazinul sa lucreze, sau `null`. Aceeasi regula ca `getInactiveReason`, plus cazul nou:
 * un magazin FARA abonament (`lipsa`) e inactiv, cu acelasi motiv ca un plan gratuit expirat („nu are abonament”).
 *
 * ⚠ `necitit` NU inchide nimic: plan `free` fara data, adica activ. Asa era si inainte (`profile?.plan ?? "free"`).
 */
export function motivInactivMagazin(
  abonament: AbonamentMagazin,
  suspendari: readonly (string | null | undefined)[],
): InactiveReason | null {
  return getInactiveReason({
    plan: abonament.plan,
    planExpiresAt: abonament.plan_expires_at,
    suspendedUntils: [...suspendari],
    faraAbonament: abonament.stare === "lipsa",
  });
}

/**
 * Cate produse are magazinul, pentru limita planului.
 *
 * Planul e al magazinului, deci si limita se numara pe magazin: al doilea magazin are abonamentul si limita lui.
 * In starea „de pe cont” se numara peste magazinele pe care le acopera planul CONTULUI (`acoperireaConturilor`), ca
 * inainte de E3: acolo planul e unul singur, iar numaratoarea pe magazin ar fi lasat al doilea magazin sa dubleze
 * limita. Un magazin platit separat se numara singur si acolo, fata de planul lui.
 */
export async function numaraProduseleMagazinului(db: ClientBaza, businessId: string): Promise<number> {
  let magazine = [businessId];
  if (abonamentulSeCitesteDePeCont()) {
    const admin = clientulDeServiciu();
    const { data: magazin } = await admin.from("businesses").select("user_id").eq("id", businessId).maybeSingle();
    if (magazin?.user_id) {
      const acoperite = (await acoperireaConturilor(admin, [magazin.user_id]))?.acoperite.get(magazin.user_id);
      if (acoperite?.has(businessId)) magazine = [...acoperite];
    }
  }
  const { count } = await db.from("products").select("id", { count: "exact", head: true }).in("business_id", magazine);
  return count ?? 0;
}

/** Un abonament, cu al cui e: al unui magazin (cu proprietarul lui) sau in asteptarea unuia. */
export interface AbonamentCuProprietar extends RandAbonament {
  business_id: string | null;
  /** Proprietarul magazinului, sau contul care a platit si asteapta. */
  cont: string;
}

/**
 * TOATE abonamentele platformei, cu proprietarii lor: pentru paginile de admin si pentru cronuri. Cu clientul de
 * serviciu. Arunca la o citire cazuta: o lista pe jumatate nu se poate deosebi de una intreaga, iar de pe ea se
 * numara venituri si se trimit e-mailuri.
 */
export async function toateAbonamentele(admin: ClientBaza): Promise<AbonamentCuProprietar[]> {
  const PAGINA = 1000;
  const magazine = new Map<string, string>();
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await admin.from("businesses").select("id, user_id").order("id").range(de, de + PAGINA - 1);
    if (error) throw new Error(`magazinele nu s-au putut citi: ${error.message}`);
    for (const m of data ?? []) magazine.set(m.id, m.user_id);
    if (!data || data.length < PAGINA) break;
  }

  const toate: AbonamentCuProprietar[] = [];
  if (abonamentulSeCitesteDePeCont()) {
    const peCont = new Map<string, RandAbonament>();
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await admin
        .from("users_profile").select(`id, ${COLOANE_ABONAMENT_PE_CONT}`).order("id").range(de, de + PAGINA - 1);
      if (error) throw new Error(`conturile nu s-au putut citi: ${error.message}`);
      for (const { id, ...p } of data ?? []) peCont.set(id, { ...p, stripe_subscription_id: null });
      if (!data || data.length < PAGINA) break;
    }
    /* Magazinele platite separat de planul contului isi poarta randul lor (vezi `acoperireaConturilor`). */
    const acoperire = await acoperireaConturilor(admin, [...new Set(magazine.values())]);
    if (acoperire === null) throw new Error("magazinele nu s-au putut citi: nu se stie ce acopera planul fiecarui cont");
    const cuMagazin = new Set<string>();
    for (const [magazin, cont] of magazine) {
      const a = acoperire.separate.get(magazin) ?? peCont.get(cont);
      cuMagazin.add(cont);
      if (a) toate.push({ ...a, business_id: magazin, cont });
    }
    /* Conturile fara magazin care au ceva de aratat (plan platit sau client Stripe): „in asteptare”, ca in tabel. */
    for (const [cont, a] of peCont) {
      if (!cuMagazin.has(cont) && (a.plan !== "free" || a.stripe_customer_id)) toate.push({ ...a, business_id: null, cont });
    }
    return toate;
  }

  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await admin
      .from("abonamente_magazin").select(`business_id, cont_in_asteptare, ${COLOANE_ABONAMENT}`).order("id").range(de, de + PAGINA - 1);
    if (error) throw new Error(`abonamentele nu s-au putut citi: ${error.message}`);
    for (const { business_id, cont_in_asteptare, ...a } of data ?? []) {
      const cont = business_id ? magazine.get(business_id) : cont_in_asteptare;
      if (cont) toate.push({ ...a, business_id, cont });
    }
    if (!data || data.length < PAGINA) break;
  }
  return toate;
}

/**
 * Planul de aratat pentru fiecare cont (lista de utilizatori din admin, exportul, statisticile pe conturi): cel mai
 * bun dintre abonamentele magazinelor lui. Conturile fara abonament lipsesc din harta (`free`). Cu clientul de
 * serviciu; arunca la o citire cazuta, ca `toateAbonamentele`.
 */
export async function planurileConturilor(admin: ClientBaza): Promise<Map<string, AbonamentCuProprietar>> {
  return abonamentelePeConturi(await toateAbonamentele(admin));
}

/**
 * Abonamentul de aratat pentru UN cont (pagina unui utilizator din admin): cel mai bun dintre abonamentele
 * magazinelor lui si ale platilor care isi asteapta magazinul. `null` daca nu are niciunul. Cu clientul de serviciu.
 */
export async function abonamentulDeAratatAlContului(admin: ClientBaza, userId: string): Promise<RandAbonament | null> {
  if (abonamentulSeCitesteDePeCont()) {
    const { stare, ...rand } = await abonamentulDePeCont(userId);
    const alContului = stare === "citit" ? rand : null;
    /* Cu magazine platite separat de planul contului, se arata cel mai bun dintre planul contului si randurile lor. */
    const separate = [...((await acoperireaConturilor(clientulDeServiciu(), [userId]))?.separate.values() ?? [])];
    if (separate.length === 0) return alContului;
    return abonamentulDeAratatPeCont([...(alContului ? [alContului] : []), ...separate]) ?? alContului;
  }
  const { data: magazine } = await magazineleContului(admin, userId, "id");
  const iduri = (magazine ?? []).map((m) => m.id);
  const randuri: RandAbonament[] = [];
  if (iduri.length > 0) {
    const { data } = await admin.from("abonamente_magazin").select(COLOANE_ABONAMENT).in("business_id", iduri);
    randuri.push(...(data ?? []));
  }
  const { data: inAsteptare } = await admin.from("abonamente_magazin").select(COLOANE_ABONAMENT).eq("cont_in_asteptare", userId);
  randuri.push(...(inAsteptare ?? []));
  return abonamentulDeAratatPeCont(randuri);
}
