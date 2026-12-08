/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/egenius.actions.ts`), dupa ce si-au verificat omul.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigEgenius, piedicaIntrebariiEgenius, type EgeniusConfig } from "./config";
import { PORTAL_EGENIUS } from "./cuvinte";
import { mesajDupaVerificareEgenius, plataPentruPanou, type PlataEgeniusPanou } from "./panou";
import { intreabaSiAplicaEgenius, rambursariNeincheiate, ramburseazaPlataEgenius, type RandPlata } from "./server";
import { STARI_DESCHISE_EGENIUS, ZILE_PLATA_DESCHISA_EGENIUS } from "./stari";

/**
 * ═══ CE FACE PANOUL CU PLATILE UNICREDIT EGENIUS ALE UNEI COMENZI ═══
 *
 * Patru lucruri, toate dupa poarta actiunii:
 *
 *   1. caseta platii: randurile comenzii, trecute prin `plataPentruPanou` (regula pura din `panou.ts`);
 *   2. „Verifică la bancă”: o intrebare pusa bancii despre O plata, cu raspunsul aplicat pe loc. E ACEEASI intrebare
 *      ca a cronului (`intreabaSiAplicaEgenius`): butonul nu are o regula a lui despre bani;
 *   3. rambursarea: alege plata (a comenzii ori una anume a ei) si o trimite la `ramburseazaPlataEgenius`, care
 *      intreaba intai banca ce s-a luat si ce s-a intors. Aici nu se socoteste nicio suma;
 *   4. numaratoarea platilor in drum, pentru deconectare.
 *
 * ⚠ ID-UL PLATII VINE DIN BROWSER: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. Altfel un om cu
 * drept pe comenzile unui magazin ar putea porni o intrebare (ori o rambursare) pentru plata altuia.
 */

type Admin = SupabaseClient<Database>;

/** Cate intrebari pe ora lasa butonul din panou, pe magazin. Cronul intreaba oricum singur. */
export const VERIFICARI_PLATA_EGENIUS_PE_ORA = 60;

export type LimitaPanouEgenius = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

/** Forma unui id de plata (uuid). Altceva nu se cauta: baza ar raspunde cu o eroare, nu cu „nu exista”. */
const ID_PLATA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Configurarea magazinului: `null` = fara UniCredit eGenius; `undefined` = setarile nu s-au putut citi acum. */
async function configul(admin: Admin, businessId: string): Promise<EgeniusConfig | null | undefined> {
  const { data, error } = await admin.from("store_settings").select("egenius_config").eq("business_id", businessId).maybeSingle();
  if (error) return undefined;
  return data?.egenius_config ? citesteConfigEgenius(data.egenius_config) : null;
}

/**
 * Platile UniCredit eGenius ale unei comenzi, pentru caseta din pagina ei. Fara nimic din configurare: din ea se
 * afla numai DACA banca se mai poate intreba despre fiecare plata.
 */
export async function platileEgeniusPentruPanou(
  admin: Admin,
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataEgeniusPanou[] } | { error: string }> {
  const [{ data, error }, { data: o, error: eO }, cfg] = await Promise.all([
    admin.from("egenius_plati")
      .select("id, stare, suma_bani, mediu, merchant_id, sesiune_id, created_at, incasat_bani, autorizat_bani, intors_bani, contestata, cod_refuz, motiv, semnal, istoric")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("status, payment_status, payment_method, total, egenius_order_id")
      .eq("id", orderId).eq("business_id", businessId).maybeSingle(),
    configul(admin, businessId),
  ]);
  /* Fara configurare citita nu stim daca banca se poate intreba: nu se ghiceste un buton. */
  if (error || eO || cfg === undefined) return { error: "Nu am putut citi plățile UniCredit eGenius." };
  return {
    plati: (data ?? []).map((p) => plataPentruPanou(p, o ?? null, piedicaIntrebariiEgenius(cfg, p), rambursariNeincheiate(p.istoric).length)),
  };
}

export type RezultatVerificarePlataEgenius = {
  success: boolean;
  /** Ce a raspuns banca, pe scurt (cand intrebarea a lamurit ceva). */
  mesaj?: string;
  error?: string;
  /** Intrebarea a primit un refuz de acces: platile magazinului au fost oprite (se reimprospateaza si pagina integrarii). */
  accesOprit: boolean;
};

const nimic = (error: string): RezultatVerificarePlataEgenius => ({ success: false, error, accesOprit: false });

/**
 * „Verifică la bancă”: intreaba banca despre o plata a comenzii si aplica raspunsul (comanda platita se marcheaza,
 * banii intorsi se tin minte, comerciantul afla ce nu se potriveste), exact ca la cron.
 *
 * ⚠ CU O PIEDICA NU PLEACA NIMIC LA BANCA (alt cont, date de acces refuzate, parola necitita): aceeasi regula ca in
 * `configPotrivita`, verificata aici ca omul sa afle DE CE.
 */
export async function verificaPlataEgeniusDinPanou(
  admin: Admin,
  p: { businessId: string; orderId: string; idPlata: string },
  optiuni: { limita?: LimitaPanouEgenius } = {},
): Promise<RezultatVerificarePlataEgenius> {
  if (!ID_PLATA.test(p.idPlata)) return nimic("Plata nu a fost găsită la această comandă.");
  const { data: plata, error } = await admin.from("egenius_plati").select("*")
    .eq("id", p.idPlata).eq("business_id", p.businessId).eq("order_id", p.orderId).maybeSingle();
  if (error) return nimic("Plata nu s-a putut citi. Încearcă din nou peste câteva momente.");
  if (!plata) return nimic("Plata nu a fost găsită la această comandă.");
  if (!plata.sesiune_id) return nimic("Plata nu a ajuns la UniCredit eGenius, deci banca nu are ce spune despre ea.");

  const cfg = await configul(admin, p.businessId);
  if (cfg === undefined) return nimic("Nu am putut citi configurarea UniCredit eGenius. Încearcă din nou peste câteva momente.");
  const piedica = piedicaIntrebariiEgenius(cfg, plata);
  if (piedica === "deconectat" || !cfg) {
    return nimic(`UniCredit eGenius nu mai e conectat la magazin, deci nu putem verifica plata. Reconectează contul cu care a pornit, din Integrări > UniCredit eGenius, ori caut-o în ${PORTAL_EGENIUS}, după Order ID.`);
  }
  if (piedica === "alte_date") {
    return nimic(`Plata a pornit cu alt ID de comerciant UniCredit eGenius decât cel salvat acum, deci nu o putem verifica. Caut-o în ${PORTAL_EGENIUS}, la contul cu care a pornit, după Order ID.`);
  }
  if (piedica === "acces_refuzat") {
    return nimic("UniCredit eGenius a refuzat datele de acces salvate, deci nu mai trimitem nimic până nu scrii din nou parola API în Integrări > UniCredit eGenius.");
  }
  if (piedica === "parola_necitita") {
    return nimic("Parola API UniCredit eGenius salvată nu se mai poate citi. Scrie-o din nou în Integrări > UniCredit eGenius, apoi verifică plata.");
  }

  if (!(await (optiuni.limita ?? consumaLimita)(`egenius-panou:${p.businessId}`, VERIFICARI_PLATA_EGENIUS_PE_ORA, 3600)).permis) {
    return nimic("Ai cerut prea multe verificări la UniCredit eGenius într-o oră. Plățile se verifică oricum singure, la câteva minute.");
  }

  const r = await intreabaSiAplicaEgenius(admin, cfg, plata as RandPlata, "panou");
  const { lamurit, mesaj } = mesajDupaVerificareEgenius(r);
  const accesOprit = r.fel === "refuz" && r.deAcces;
  return lamurit ? { success: true, mesaj, accesOprit } : { success: false, error: mesaj, accesOprit };
}

export type RezultatRambursarePanouEgenius =
  | {
    success: true;
    mesaj: string;
    /** Cat s-a trimis la banca, in bani (0 cand nu a mai fost nimic de intors). */
    sumaBani: number;
    /** Nu a plecat nimic acum: banii erau deja intorsi, ori cererea fusese deja trimisa. */
    deja: boolean;
  }
  | { success: false; error: string };

const esec = (error: string): RezultatRambursarePanouEgenius => ({ success: false, error });

/**
 * ═══ RAMBURSAREA DIN PAGINA COMENZII ═══
 *
 * Fara `idPlata`: plata care a platit comanda (`orders.egenius_order_id`), din caseta „Plată”. Cu `idPlata`: o plata
 * anume a ACESTEI comenzi, din caseta platilor eGenius (una in plus, ori una nelegata de comanda).
 *
 * ⚠ „A COMENZII” SE AFLA DIN COMANDA, NU DIN BUTONUL APASAT: e plata din `orders.egenius_order_id`. Spune doar ce i
 * se scrie omului despre starea comenzii; starea insasi o misca numai banca, prin regula comuna, dupa ce arata banii
 * intorsi (`ramburseazaPlataEgenius`).
 *
 * ⚠ AICI NU SE SOCOTESTE NICIO SUMA: `ramburseazaPlataEgenius` intreaba intai banca ce s-a luat si ce s-a intors si
 * trimite numai restul, sub registru. Un al doilea clic, ori o rambursare facuta intre timp din portal, nu trimit
 * banii de doua ori.
 */
export async function ramburseazaDinPanouEgenius(
  admin: Admin,
  p: { businessId: string; orderId: string; idPlata?: string },
): Promise<RezultatRambursarePanouEgenius> {
  const { data: order, error: eO } = await admin.from("orders")
    .select("id, payment_status, payment_method, egenius_order_id")
    .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle();
  if (eO) return esec("Nu am putut citi comanda. Reîncearcă.");
  if (!order) return esec("Comanda nu există");

  let idPlata: string;
  if (p.idPlata === undefined) {
    if (order.payment_method !== "egenius") return esec("Comanda nu a fost plătită prin UniCredit eGenius.");
    if (order.payment_status === "refunded") return esec("Comanda e deja marcată rambursată.");
    if (order.payment_status !== "paid") return esec("Nu se poate rambursa o comandă care nu e plătită.");
    if (!order.egenius_order_id?.trim()) return esec(`Comanda nu are legată nicio plată UniCredit eGenius, deci rambursarea se face din ${PORTAL_EGENIUS}.`);
    /* Valoarea din comanda, neatinsa: dupa ea se cauta plata si tot dupa ea se afla mai jos daca plata e „a comenzii”. */
    idPlata = order.egenius_order_id;
  } else {
    idPlata = p.idPlata;
  }
  if (!ID_PLATA.test(idPlata)) return esec(`Plata UniCredit eGenius nu a fost găsită în Edinio; rambursarea se face din ${PORTAL_EGENIUS}.`);

  const { data: plata, error: eP } = await admin.from("egenius_plati").select("*")
    .eq("id", idPlata).eq("business_id", p.businessId).eq("order_id", order.id).maybeSingle();
  if (eP) return esec("Nu am putut citi plata UniCredit eGenius. Reîncearcă.");
  if (!plata) return esec(`Plata UniCredit eGenius nu a fost găsită în Edinio; rambursarea se face din ${PORTAL_EGENIUS}.`);

  const cfg = await configul(admin, p.businessId);
  if (cfg === undefined) return esec("Nu am putut citi configurarea UniCredit eGenius. Reîncearcă.");

  /* Fara configurare (magazin deconectat), regula din `ramburseazaPlataEgenius` spune de unde se intorc banii. */
  const r = await ramburseazaPlataEgenius(admin, cfg ?? citesteConfigEgenius(null), plata as RandPlata, plata.id === order.egenius_order_id);
  if (!r.ok) return esec(r.mesaj);
  return { success: true, mesaj: r.mesaj, sumaBani: r.sumaBani, deja: r.deja };
}

/**
 * Cate plati UniCredit eGenius ale magazinului sunt inca IN DRUM (clientul are pagina de plata, e la 3-D Secure, ori
 * banii sunt blocati si asteapta incasarea). `null` = nu s-a putut numara.
 *
 * ⚠ DE CE SE NUMARA INAINTEA DECONECTARII: ce s-a ales de o plata se afla numai intreband banca, cu datele de acces
 * salvate (notificarea bancii, cand magazinul o are, doar grabeste intrebarea). Odata sterse, despre platile astea
 * nu mai afla nimeni nimic: un client care plateste peste un minut ramane cu comanda neplatita in Edinio.
 */
export async function platiInDrumEgenius(admin: Admin, businessId: string): Promise<number | null> {
  const { count, error } = await admin.from("egenius_plati")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .in("stare", [...STARI_DESCHISE_EGENIUS])
    .gte("created_at", new Date(Date.now() - ZILE_PLATA_DESCHISA_EGENIUS * 86_400_000).toISOString());
  if (error) return null;
  return count ?? 0;
}

/** Ce i se spune omului inainte sa deconecteze UniCredit eGenius cu plati in drum. */
export function intrebareaDeconectariiEgenius(inDrum: number): string {
  return `${inDrum === 1 ? "O plată UniCredit eGenius e încă în drum" : `${inDrum} plăți UniCredit eGenius sunt încă în drum`} `
    + "(clientul are pagina de plată deschisă, ori banii sunt blocați și așteaptă încasarea). "
    + "Ce s-a ales de o plată aflăm numai întrebând banca, cu datele de acces pe care le ștergi acum (notificările băncii doar ne spun când să întrebăm). "
    + `După deconectare, Edinio nu mai află dacă ${inDrum === 1 ? "plata a fost făcută" : "plățile au fost făcute"}: `
    + (inDrum === 1
      ? `verific-o în ${PORTAL_EGENIUS} și, dacă e încasată, marchează comanda plătită de mână.`
      : `verifică-le în ${PORTAL_EGENIUS} și marchează de mână comenzile plătite.`);
}
