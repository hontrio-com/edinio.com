import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.types";
import { magazineleContului } from "@/lib/acces/magazin-curent";

/*
 * SCRIEREA ABONAMENTULUI (etapa E3 din docs/magazine-si-roluri/PLAN.md). Doar cu clientul de serviciu: din browser
 * nu se poate scrie nimic in `abonamente_magazin` (nu exista nicio regula de INSERT / UPDATE / DELETE).
 *
 * Trei lucruri stau aici, toate fara Stripe, ca sa poata fi probate cu un client fals:
 *
 *  1. `tintaAbonamentului`: AL CUI e un eveniment de plata. Pana la E3 raspunsul era mereu „al contului din
 *     `metadata.user_id`”. Acum abonamentul e al unui magazin, iar un cont poate avea mai multe.
 *  2. `scrieAbonament`: scrie campurile pe randurile gasite si creeaza randurile care lipsesc.
 *  3. `oglindestePeCont`: scrierea DUBLA. Cat dureaza trecerea, coloanele vechi de pe `users_profile` raman scrise,
 *     ca inainte, pentru conturile cu un singur abonament: de pe ele citeste codul cand `ABONAMENT_DE_PE_CONT=1`
 *     (lansare si iesire de urgenta) si tot ele sunt plasa daca se intoarce urcarea.
 */

type ClientBaza = SupabaseClient<Database>;

/** Ce se poate scrie pe un rand de abonament. Tot ce lipseste ramane neatins. */
export interface CampuriAbonament {
  plan?: string;
  plan_interval?: "monthly" | "annual" | null;
  plan_expires_at?: string | null;
  payment_failed_at?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
}

/** Ce stim despre un eveniment de plata, din metadatele puse de noi la deschiderea platii si din obiectele Stripe. */
export interface IndiciiAbonament {
  /** `metadata.business_id`: plata pentru un magazin care exista (reactivare, schimbare de plan). */
  businessId?: string | null;
  /** `metadata.magazin_nou === "1"`: platit INAINTE ca magazinul sa existe (inscriere sau „Adauga un magazin”). */
  magazinNou?: boolean;
  /** `metadata.user_id`: contul care a platit. */
  userId?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
}

export interface RandTinta {
  id: string;
  business_id: string | null;
  cont_in_asteptare: string | null;
  /** Abonamentul Stripe de care e legat randul acum. Gol la randurile copiate de pe cont si nelegate inca. */
  stripe_subscription_id: string | null;
}

/** Un rand care trebuie creat: al unui magazin fara rand, sau in asteptarea unui magazin. */
export type RandDeCreat = { business_id: string } | { cont_in_asteptare: string };

export type TintaAbonament =
  | { fel: "gasita"; randuri: RandTinta[]; deCreat: RandDeCreat[] }
  /** Nu e al nimanui cunoscut: se scrie in jurnal si evenimentul se inchide (nu are rost sa fie reluat). */
  | { fel: "necunoscuta"; motiv: string }
  /** Baza n-a raspuns: evenimentul trebuie RELUAT, nu inchis. */
  | { fel: "eroare"; mesaj: string };

const COLOANE_TINTA = "id, business_id, cont_in_asteptare, stripe_subscription_id" as const;

/**
 * Al cui e evenimentul. In ordine:
 *
 *  1. magazinul din metadate (platile deschise dupa E3 pentru un magazin care exista);
 *  2. randurile legate deja de abonamentul Stripe al evenimentului (orice reinnoire dupa prima);
 *  3. „magazin nou”: randul in asteptare al contului (acelasi client Stripe = o plata reluata inainte de a crea
 *     magazinul), altfel un rand nou in asteptare;
 *  4. MOSTENIT (abonamente deschise inainte de E3, fara magazin in metadate): randurile care poarta clientul Stripe
 *     al contului, copiate de pe cont la trecere;
 *  5. mostenit, fara nicio urma in tabel: magazinele contului care nu sunt legate de alt abonament SI nu poarta alt
 *     client Stripe; daca omul nu are niciun magazin, un rand in asteptare (a platit la inscriere si inca nu si-a
 *     creat magazinul).
 *
 * ⚠⚠ PASUL 5 NU ATINGE UN MAGAZIN PLATIT DE ALT CLIENT STRIPE (01.12.2026). Cat un cont avea un singur abonament,
 * „magazinele nelegate ale contului” erau chiar ale lui. De la lansare un cont poate avea mai multe magazine, fiecare
 * cu clientul lui Stripe, iar randurile copiate de pe conturi raman nelegate pana la prima lor plata. Un eveniment
 * ajuns aici (abonamentul unui magazin STERS intre timp: randul a plecat, clientul nu mai apare nicaieri) le lua pe
 * toate: anularea le punea in gratie, o plata le scria planul ei, desi fiecare e platit la zi de alt client. Gasit
 * dupa prima mutare de proprietate din productie, care a adunat trei asemenea magazine pe un cont. Un rand care
 * poarta ALT client e al altui abonament; unul fara client (plan pus de mana) ori cu acelasi client ramane aici.
 *
 * ⚠ NU hotaraste daca un rand legat de ALT abonament poate fi preluat: intoarce si randurile acelea, iar cine cheama
 * (webhookul, care poate intreba Stripe) alege. Vezi `poatePreluaRandul` din ruta webhookului.
 */
export async function tintaAbonamentului(admin: ClientBaza, indicii: IndiciiAbonament): Promise<TintaAbonament> {
  const { businessId, magazinNou, userId, customerId, subscriptionId } = indicii;
  const tabel = () => admin.from("abonamente_magazin").select(COLOANE_TINTA);

  if (businessId) {
    const { data: rand, error } = await tabel().eq("business_id", businessId).maybeSingle();
    if (error) return { fel: "eroare", mesaj: error.message };
    if (rand) return { fel: "gasita", randuri: [rand], deCreat: [] };
    const { data: magazin, error: eMagazin } = await admin.from("businesses").select("id").eq("id", businessId).maybeSingle();
    if (eMagazin) return { fel: "eroare", mesaj: eMagazin.message };
    if (!magazin) return { fel: "necunoscuta", motiv: "magazinul din metadate nu mai exista" };
    return { fel: "gasita", randuri: [], deCreat: [{ business_id: businessId }] };
  }

  if (subscriptionId) {
    const { data: randuri, error } = await tabel().eq("stripe_subscription_id", subscriptionId);
    if (error) return { fel: "eroare", mesaj: error.message };
    if (randuri?.length) return { fel: "gasita", randuri, deCreat: [] };
  }

  if (magazinNou) {
    if (!userId) return { fel: "necunoscuta", motiv: "plata pentru un magazin nou, fara cont in metadate" };
    if (customerId) {
      const { data: randuri, error } = await tabel()
        .eq("cont_in_asteptare", userId).is("business_id", null).eq("stripe_customer_id", customerId);
      if (error) return { fel: "eroare", mesaj: error.message };
      if (randuri?.length) return { fel: "gasita", randuri, deCreat: [] };
    }
    return { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: userId }] };
  }

  if (customerId) {
    const { data: randuri, error } = await tabel().eq("stripe_customer_id", customerId);
    if (error) return { fel: "eroare", mesaj: error.message };
    if (randuri?.length) return { fel: "gasita", randuri, deCreat: [] };
  }

  if (userId) {
    const { data: magazine, error } = await magazineleContului(admin, userId, "id");
    if (error) return { fel: "eroare", mesaj: error.message };
    const iduri = (magazine ?? []).map((m) => m.id);
    if (iduri.length === 0) return { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: userId }] };

    const { data: randuriCuClient, error: eRanduri } = await admin
      .from("abonamente_magazin").select(`${COLOANE_TINTA}, stripe_customer_id`).in("business_id", iduri);
    if (eRanduri) return { fel: "eroare", mesaj: eRanduri.message };
    const cuRand = new Set((randuriCuClient ?? []).map((r) => r.business_id));
    /*
     * Un magazin legat deja de ALT abonament si-l plateste pe al lui: abonamentul mostenit al contului nu il atinge.
     * La fel unul care poarta ALT client Stripe (vezi antetul): e platit de altcineva, chiar daca randul lui nu e
     * inca legat de abonament.
     */
    const nelegate: RandTinta[] = (randuriCuClient ?? [])
      .filter((r) => !r.stripe_subscription_id && (!r.stripe_customer_id || !customerId || r.stripe_customer_id === customerId))
      .map(({ stripe_customer_id: _clientul, ...rand }) => { void _clientul; return rand; });
    const faraRand = iduri.filter((id) => !cuRand.has(id)).map((id) => ({ business_id: id }));
    if (nelegate.length === 0 && faraRand.length === 0) {
      return { fel: "necunoscuta", motiv: "toate magazinele contului au deja alt abonament" };
    }
    return { fel: "gasita", randuri: nelegate, deCreat: faraRand };
  }

  return { fel: "necunoscuta", motiv: "fara magazin, abonament, client sau cont in eveniment" };
}

/**
 * Tinta unei schimbari facute de un ADMINISTRATOR din panoul platformei:
 *  - cu `businessId`: acel magazin, daca e al contului;
 *  - fara: TOATE magazinele contului (butonul de plan de pe pagina unui utilizator a insemnat mereu „planul
 *    contului”, adica al tuturor magazinelor lui). Daca omul nu are niciun magazin, platile care isi asteapta
 *    magazinul, iar daca nu are nici de acelea, un rand nou in asteptare.
 */
export async function tintaContului(admin: ClientBaza, userId: string, businessId?: string | null): Promise<TintaAbonament> {
  const { data: magazine, error } = await magazineleContului(admin, userId, "id");
  if (error) return { fel: "eroare", mesaj: error.message };
  let iduri = (magazine ?? []).map((m) => m.id);
  if (businessId) {
    if (!iduri.includes(businessId)) return { fel: "necunoscuta", motiv: "magazinul nu este al acestui cont" };
    iduri = [businessId];
  }

  if (iduri.length > 0) {
    const { data: randuri, error: eRanduri } = await admin.from("abonamente_magazin").select(COLOANE_TINTA).in("business_id", iduri);
    if (eRanduri) return { fel: "eroare", mesaj: eRanduri.message };
    const cuRand = new Set((randuri ?? []).map((r) => r.business_id));
    return { fel: "gasita", randuri: randuri ?? [], deCreat: iduri.filter((id) => !cuRand.has(id)).map((id) => ({ business_id: id })) };
  }

  const { data: inAsteptare, error: eAsteptare } = await admin
    .from("abonamente_magazin").select(COLOANE_TINTA).eq("cont_in_asteptare", userId).is("business_id", null);
  if (eAsteptare) return { fel: "eroare", mesaj: eAsteptare.message };
  if (inAsteptare?.length) return { fel: "gasita", randuri: inAsteptare, deCreat: [] };
  return { fel: "gasita", randuri: [], deCreat: [{ cont_in_asteptare: userId }] };
}

export interface RezultatScriere {
  eroare: string | null;
  /** Magazinele ale caror randuri s-au scris (fara randurile in asteptare). */
  magazine: string[];
  /** Conturile ale caror randuri IN ASTEPTARE s-au scris. */
  conturiInAsteptare: string[];
}

/**
 * Scrie campurile pe randurile tintei si creeaza randurile care lipsesc.
 *
 * ⚠ Randurile existente se scriu dupa `id`, nu dupa magazin: un rand citit „in asteptare” poate fi revendicat de un
 * magazin nou intre citire si scriere, iar scrierea trebuie sa-l urmeze.
 *
 * ⚠ La creare, 23505 inseamna ca randul a aparut intre timp (al doilea eveniment al aceleiasi plati, sau
 * `createBusiness` care l-a scris din sesiunea verificata): se scrie pe cel existent, nu se renunta.
 */
export async function scrieAbonament(
  admin: ClientBaza,
  tinta: { randuri: readonly RandTinta[]; deCreat: readonly RandDeCreat[] },
  campuri: CampuriAbonament,
  sursa: "stripe" | "admin",
): Promise<RezultatScriere> {
  const magazine = new Set<string>();
  const conturi = new Set<string>();
  const cuSursa = { ...campuri, sursa };

  for (const rand of tinta.randuri) {
    const { data, error } = await admin
      .from("abonamente_magazin").update(cuSursa).eq("id", rand.id).select("business_id, cont_in_asteptare").maybeSingle();
    if (error) return { eroare: error.message, magazine: [...magazine], conturiInAsteptare: [...conturi] };
    if (data?.business_id) magazine.add(data.business_id);
    else if (data?.cont_in_asteptare) conturi.add(data.cont_in_asteptare);
  }

  for (const nou of tinta.deCreat) {
    const { data, error } = await admin
      .from("abonamente_magazin").insert({ ...nou, ...cuSursa }).select("business_id, cont_in_asteptare").maybeSingle();
    if (!error) {
      if (data?.business_id) magazine.add(data.business_id);
      else if (data?.cont_in_asteptare) conturi.add(data.cont_in_asteptare);
      continue;
    }
    if (error.code !== "23505") return { eroare: error.message, magazine: [...magazine], conturiInAsteptare: [...conturi] };

    /* Randul exista deja: al magazinului (unic pe magazin) sau, in asteptare, al aceleiasi plati (unic pe abonament). */
    const existent = "business_id" in nou
      ? admin.from("abonamente_magazin").update(cuSursa).eq("business_id", nou.business_id)
      : campuri.stripe_subscription_id
        ? admin.from("abonamente_magazin").update(cuSursa).eq("stripe_subscription_id", campuri.stripe_subscription_id)
        : null;
    if (!existent) return { eroare: error.message, magazine: [...magazine], conturiInAsteptare: [...conturi] };
    const { data: scrise, error: eExistent } = await existent.select("business_id, cont_in_asteptare");
    if (eExistent) return { eroare: eExistent.message, magazine: [...magazine], conturiInAsteptare: [...conturi] };
    for (const r of scrise ?? []) {
      if (r.business_id) magazine.add(r.business_id);
      else if (r.cont_in_asteptare) conturi.add(r.cont_in_asteptare);
    }
  }

  return { eroare: null, magazine: [...magazine], conturiInAsteptare: [...conturi] };
}

/** Campurile care exista si pe cont. Abonamentul Stripe nu s-a tinut niciodata acolo. */
export type CampuriPeCont = Omit<CampuriAbonament, "stripe_subscription_id">;

/**
 * SCRIEREA DUBLA: aceleasi campuri, pe coloanele vechi de pe `users_profile`.
 *
 * Coloanele de pe cont au insemnat mereu „abonamentul contului”, adica al SINGURULUI lui abonament. Regula pastreaza
 * intelesul asta si dupa ce un cont poate avea mai multe:
 *  - o plata pentru magazine se scrie pe contul proprietarului DOAR daca intre ele e CEL MAI VECHI magazin al lui
 *    (cel pe care il descriau coloanele pana acum). Al doilea magazin, platit separat, nu calca planul primului;
 *  - o plata in asteptarea unui magazin se scrie pe cont DOAR daca omul nu are inca niciun magazin (inscrierea).
 * Pentru un cont cu un singur magazin iese exact ce scria codul dinainte de E3.
 *
 * Intoarce mesajul primei erori, sau `null`. O eroare aici se trateaza ca una de scriere: webhookul raspunde 500 si
 * Stripe reia evenimentul, ca cele doua locuri sa nu ramana despartite.
 */
export async function oglindestePeCont(
  admin: ClientBaza,
  scris: { magazine: readonly string[]; conturiInAsteptare: readonly string[] },
  campuri: CampuriPeCont,
): Promise<string | null> {
  if (Object.keys(campuri).length === 0) return null;
  const conturi = new Set<string>();

  if (scris.magazine.length > 0) {
    const { data: magazine, error } = await admin.from("businesses").select("id, user_id").in("id", [...scris.magazine]);
    if (error) return error.message;
    for (const proprietar of new Set((magazine ?? []).map((m) => m.user_id))) {
      /* `magazineleContului` le da de la cel mai nou la cel mai vechi: ultimul e cel pe care il descriau coloanele. */
      const { data: aleLui, error: eAleLui } = await magazineleContului(admin, proprietar, "id");
      if (eAleLui) return eAleLui.message;
      const celMaiVechi = aleLui?.[aleLui.length - 1];
      if (celMaiVechi && scris.magazine.includes(celMaiVechi.id)) conturi.add(proprietar);
    }
  }

  for (const cont of scris.conturiInAsteptare) {
    const { data: aleLui, error } = await magazineleContului(admin, cont, "id");
    if (error) return error.message;
    if ((aleLui ?? []).length === 0) conturi.add(cont);
  }

  for (const cont of conturi) {
    const { error } = await admin.from("users_profile").update(campuri).eq("id", cont);
    if (error) return error.message;
  }
  return null;
}

/** Curata un obiect de campuri de cheia care nu exista pe cont. */
export function campuriPentruCont(campuri: CampuriAbonament): CampuriPeCont {
  const { stripe_subscription_id: _doarPeMagazin, ...peCont } = campuri;
  void _doarPeMagazin;
  return peCont;
}
