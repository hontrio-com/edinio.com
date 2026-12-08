/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/gpwebpay.actions.ts`), dupa ce si-au verificat omul.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigGpwebpay, piedicaIntrebariiGp, type GpwebpayConfig } from "./config";
import { BUTON_VERIFICA_LEGATURA_GPWEBPAY, NUME_GPWEBPAY, PORTAL_GPWEBPAY } from "./cuvinte";
import { mesajDupaVerificareGp, plataGpPentruPanou, type PlataGpPanou } from "./panou";
import { intreabaSiAplicaGp, rambursariNeincheiateGp, ramburseazaPlataGp, type RandPlata } from "./server";
import { STARI_DESCHISE_GP, ZILE_PLATA_DESCHISA_GP } from "./stari";

/**
 * ═══ CE FACE PANOUL CU PLATILE BCR GP WEBPAY ALE UNEI COMENZI ═══
 *
 * Patru lucruri, toate dupa poarta actiunii:
 *
 *   1. caseta platii: randurile comenzii, trecute prin `plataGpPentruPanou` (regula pura din `panou.ts`);
 *   2. „Verifică la bancă”: o intrebare pusa serviciului web despre O plata, cu raspunsul aplicat pe loc. E ACEEASI
 *      intrebare ca a cronului (`intreabaSiAplicaGp`): butonul nu are o regula a lui despre bani;
 *   3. rambursarea: alege plata (a comenzii ori una anume a ei) si o trimite la `ramburseazaPlataGp`, care intreaba
 *      intai serviciul web si trimite numai pentru o plata incasata intreaga. Aici nu se socoteste nicio suma;
 *   4. numaratoarea platilor in drum, pentru deconectare.
 *
 * ⚠ ID-UL PLATII VINE DIN BROWSER: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. Altfel un om cu
 * drept pe comenzile unui magazin ar putea porni o intrebare (ori o rambursare) pentru plata altuia.
 */

type Admin = SupabaseClient<Database>;

/** Cate intrebari pe ora lasa butonul din panou, pe magazin. Cronul intreaba oricum singur. */
export const VERIFICARI_PLATA_GPWEBPAY_PE_ORA = 60;

export type LimitaPanouGp = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

/** Forma unui id de plata (uuid). Altceva nu se cauta: baza ar raspunde cu o eroare, nu cu „nu exista”. */
const ID_PLATA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Configurarea magazinului: `null` = fara BCR GP webpay; `undefined` = setarile nu s-au putut citi acum. Citita cu
 * cheia de serviciu, deci cu cheia si parola in clar: raman aici, pe server (din ele se afla numai piedica).
 */
async function configul(admin: Admin, businessId: string): Promise<GpwebpayConfig | null | undefined> {
  const { data, error } = await admin.from("store_settings").select("gpwebpay_config").eq("business_id", businessId).maybeSingle();
  if (error) return undefined;
  return data?.gpwebpay_config ? citesteConfigGpwebpay(data.gpwebpay_config) : null;
}

/**
 * Platile BCR GP webpay ale unei comenzi, pentru caseta din pagina ei. Fara nimic din configurare: din ea se afla
 * numai DACA banca se mai poate intreba despre fiecare plata.
 */
export async function platileGpPentruPanou(
  admin: Admin,
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataGpPanou[] } | { error: string }> {
  const [{ data, error }, { data: o, error: eO }, cfg] = await Promise.all([
    /* Coloanele casetei (`RandPentruPanouGp`) si cele din care se afla piedica (`piedicaIntrebariiGp`). */
    admin.from("gpwebpay_plati")
      .select("id, stare, suma_bani, mediu, merchant_number, numar, trimisa_la, created_at, intors_bani, numar_contestat, status_banca, cod_refuz, motiv, semnal, succes_semnat_la, istoric")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("status, payment_status, payment_method, total, gpwebpay_order_id")
      .eq("id", orderId).eq("business_id", businessId).maybeSingle(),
    configul(admin, businessId),
  ]);
  /* Fara configurare citita nu stim daca banca se poate intreba: nu se ghiceste un buton. */
  if (error || eO || cfg === undefined) return { error: `Nu am putut citi plățile ${NUME_GPWEBPAY}.` };
  return {
    plati: (data ?? []).map((p) => plataGpPentruPanou(p, o ?? null, piedicaIntrebariiGp(cfg, p), rambursariNeincheiateGp(p.istoric).length)),
  };
}

export type RezultatVerificarePlataGp = {
  success: boolean;
  /** Ce a raspuns banca, pe scurt (cand intrebarea a lamurit ceva). */
  mesaj?: string;
  error?: string;
  /** GPE a respins cheile: platile magazinului au fost oprite (se reimprospateaza si pagina integrarii). */
  cheiOprite: boolean;
};

const nimic = (error: string): RezultatVerificarePlataGp => ({ success: false, error, cheiOprite: false });

/** Ce i se spune omului cand serviciul web nu e pornit (ori GPE tocmai a spus ca nu e). */
const faraServiciu = (numar: string | number) =>
  `Serviciul web GP webpay nu e pornit pentru contul tău, deci Edinio nu poate întreba banca. Caută plata în ${PORTAL_GPWEBPAY}, după Order number ${numar}. `
  + `După ce banca pornește serviciul web, apasă „${BUTON_VERIFICA_LEGATURA_GPWEBPAY}” în Integrări > ${NUME_GPWEBPAY}.`;

/**
 * „Verifică la bancă”: intreaba serviciul web despre o plata a comenzii si aplica raspunsul (comanda platita se
 * marcheaza, banii intorsi se tin minte, comerciantul afla ce nu se potriveste), exact ca la cron.
 *
 * ⚠ CU O PIEDICA NU PLEACA NIMIC LA BANCA (alt cont ori alt mediu, chei respinse, serviciu web oprit, cheie necitita):
 * aceeasi regula ca poarta din `server.ts` (`piedicaIntrebariiGp`), verificata aici ca omul sa afle DE CE.
 */
export async function verificaPlataGpDinPanou(
  admin: Admin,
  p: { businessId: string; orderId: string; idPlata: string },
  optiuni: { limita?: LimitaPanouGp } = {},
): Promise<RezultatVerificarePlataGp> {
  if (!ID_PLATA.test(p.idPlata)) return nimic("Plata nu a fost găsită la această comandă.");
  const { data: plata, error } = await admin.from("gpwebpay_plati").select("*")
    .eq("id", p.idPlata).eq("business_id", p.businessId).eq("order_id", p.orderId).maybeSingle();
  if (error) return nimic("Plata nu s-a putut citi. Încearcă din nou peste câteva momente.");
  if (!plata) return nimic("Plata nu a fost găsită la această comandă.");
  if (!plata.trimisa_la) return nimic("Clientul nu a primit pagina de plată, deci GP webpay nu știe de plata aceasta.");
  if (plata.stare === "eroare") return nimic("Plata nu a pornit la GP webpay (formularul ei a fost respins ori nu a plecat), deci banca nu are ce spune despre ea.");

  const cfg = await configul(admin, p.businessId);
  if (cfg === undefined) return nimic(`Nu am putut citi configurarea ${NUME_GPWEBPAY}. Încearcă din nou peste câteva momente.`);
  const piedica = piedicaIntrebariiGp(cfg, plata);
  if (piedica === "deconectat" || !cfg) {
    return nimic(`${NUME_GPWEBPAY} nu mai e conectat la magazin, deci nu putem verifica plata. Reconectează contul cu care a pornit, din Integrări > ${NUME_GPWEBPAY}, `
      + `ori caut-o în ${PORTAL_GPWEBPAY}, după Order number ${plata.numar}.`);
  }
  if (piedica === "alte_date") {
    return nimic("Plata a pornit cu alt număr de comerciant ori în alt mediu (test ori real) decât cele salvate acum, deci nu o putem verifica. "
      + `Caut-o în ${PORTAL_GPWEBPAY}, la contul cu care a pornit, după Order number ${plata.numar}.`);
  }
  if (piedica === "chei_refuzate") {
    return nimic(`GP webpay a respins cheile salvate, deci nu mai trimitem nimic semnat cu ele până nu scrii din nou cheia privată și parola ei în Integrări > ${NUME_GPWEBPAY}.`);
  }
  if (piedica === "fara_serviciu") return nimic(faraServiciu(plata.numar));
  if (piedica === "cheie_necitita") {
    return nimic(`Cheia privată salvată nu se poate citi. Scrie-o din nou, cu parola ei, în Integrări > ${NUME_GPWEBPAY}, apoi verifică plata.`);
  }

  if (!(await (optiuni.limita ?? consumaLimita)(`gpwebpay-panou:${p.businessId}`, VERIFICARI_PLATA_GPWEBPAY_PE_ORA, 3600)).permis) {
    return nimic(`Ai cerut prea multe verificări la ${NUME_GPWEBPAY} într-o oră. Plățile se verifică oricum singure, la câteva minute.`);
  }

  const r = await intreabaSiAplicaGp(admin, cfg, plata as RandPlata, "panou");
  /* PRCODE 25 chiar acum: `intreabaSiAplicaGp` l-a notat si pe configurarea citita. */
  if (r.fel === "sarita" && cfg.serviciu_web === "nu") return nimic(faraServiciu(plata.numar));
  const { lamurit, mesaj } = mesajDupaVerificareGp(r, plata.numar);
  const cheiOprite = r.fel === "refuz" && r.deChei;
  return lamurit ? { success: true, mesaj, cheiOprite } : { success: false, error: mesaj, cheiOprite };
}

export type RezultatRambursarePanouGp =
  | {
    success: true;
    mesaj: string;
    /** Cat s-a trimis la banca, in bani (0 cand nu a mai fost nimic de intors). */
    sumaBani: number;
    /** Nu a plecat nimic acum: banii erau deja intorsi, ori cererea fusese deja trimisa. */
    deja: boolean;
  }
  | { success: false; error: string };

const esec = (error: string): RezultatRambursarePanouGp => ({ success: false, error });

/**
 * ═══ RAMBURSAREA DIN PAGINA COMENZII ═══
 *
 * Fara `idPlata`: plata care a platit comanda (`orders.gpwebpay_order_id`), din caseta „Plată”. Cu `idPlata`: o plata
 * anume a ACESTEI comenzi, din caseta platilor GP webpay (una in plus, ori una nelegata de comanda).
 *
 * ⚠ „A COMENZII” SE AFLA DIN COMANDA, NU DIN BUTONUL APASAT: e plata din `orders.gpwebpay_order_id`. Spune doar ce i se
 * scrie omului despre starea comenzii; starea insasi o misca numai banca, prin regula comuna, dupa ce arata banii
 * intorsi (`ramburseazaPlataGp`).
 *
 * ⚠ AICI NU SE SOCOTESTE NICIO SUMA: `ramburseazaPlataGp` intreaba intai serviciul web si trimite toata plata numai
 * cand e incasata intreaga si nimic nu s-a intors, sub registru. Un al doilea clic, ori o rambursare facuta intre timp
 * din portal, nu trimit banii de doua ori.
 */
export async function ramburseazaDinPanouGp(
  admin: Admin,
  p: { businessId: string; orderId: string; idPlata?: string },
): Promise<RezultatRambursarePanouGp> {
  const { data: order, error: eO } = await admin.from("orders")
    .select("id, payment_status, payment_method, gpwebpay_order_id")
    .eq("id", p.orderId).eq("business_id", p.businessId).maybeSingle();
  if (eO) return esec("Nu am putut citi comanda. Reîncearcă.");
  if (!order) return esec("Comanda nu există");

  let idPlata: string;
  if (p.idPlata === undefined) {
    if (order.payment_method !== "gpwebpay") return esec(`Comanda nu a fost plătită prin ${NUME_GPWEBPAY}.`);
    if (order.payment_status === "refunded") return esec("Comanda e deja marcată rambursată.");
    if (order.payment_status !== "paid") return esec("Nu se poate rambursa o comandă care nu e plătită.");
    if (!order.gpwebpay_order_id?.trim()) return esec(`Comanda nu are legată nicio plată ${NUME_GPWEBPAY}, deci rambursarea se face din ${PORTAL_GPWEBPAY}.`);
    /* Valoarea din comanda, neatinsa: dupa ea se cauta plata si tot dupa ea se afla mai jos daca plata e „a comenzii”. */
    idPlata = order.gpwebpay_order_id;
  } else {
    idPlata = p.idPlata;
  }
  if (!ID_PLATA.test(idPlata)) return esec(`Plata ${NUME_GPWEBPAY} nu a fost găsită în Edinio; rambursarea se face din ${PORTAL_GPWEBPAY}.`);

  const { data: plata, error: eP } = await admin.from("gpwebpay_plati").select("*")
    .eq("id", idPlata).eq("business_id", p.businessId).eq("order_id", order.id).maybeSingle();
  if (eP) return esec(`Nu am putut citi plata ${NUME_GPWEBPAY}. Reîncearcă.`);
  if (!plata) return esec(`Plata ${NUME_GPWEBPAY} nu a fost găsită în Edinio; rambursarea se face din ${PORTAL_GPWEBPAY}.`);

  const cfg = await configul(admin, p.businessId);
  if (cfg === undefined) return esec(`Nu am putut citi configurarea ${NUME_GPWEBPAY}. Reîncearcă.`);

  /* Fara configurare (magazin deconectat), regula din `ramburseazaPlataGp` spune de unde se intorc banii. */
  const r = await ramburseazaPlataGp(admin, cfg ?? citesteConfigGpwebpay(null), plata as RandPlata, plata.id === order.gpwebpay_order_id);
  if (!r.ok) return esec(r.mesaj);
  return { success: true, mesaj: r.mesaj, sumaBani: r.sumaBani, deja: r.deja };
}

/**
 * Cate plati BCR GP webpay ale magazinului sunt inca IN DRUM (clientul are pagina de plata, e la 3-D Secure, ori banii
 * sunt blocati si asteapta incasarea). `null` = nu s-a putut numara.
 *
 * ⚠ DE CE SE NUMARA INAINTEA DECONECTARII: ce s-a ales de o plata se afla intreband serviciul web (cu cheile salvate)
 * ori din raspunsul semnat adus de client (verificat cu certificatul GP webpay salvat). Odata sterse, despre platile
 * astea nu mai afla nimeni nimic: un client care plateste peste un minut ramane cu comanda neplatita in Edinio.
 */
export async function platiInDrumGp(admin: Admin, businessId: string): Promise<number | null> {
  const { count, error } = await admin.from("gpwebpay_plati")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .in("stare", [...STARI_DESCHISE_GP])
    .gte("created_at", new Date(Date.now() - ZILE_PLATA_DESCHISA_GP * 86_400_000).toISOString());
  if (error) return null;
  return count ?? 0;
}

/** Ce i se spune omului inainte sa deconecteze BCR GP webpay cu plati in drum. */
export function intrebareaDeconectariiGp(inDrum: number): string {
  return `${inDrum === 1 ? `O plată ${NUME_GPWEBPAY} e încă în drum` : `${inDrum} plăți ${NUME_GPWEBPAY} sunt încă în drum`} `
    + "(clientul are pagina de plată deschisă, ori banii sunt blocați și așteaptă încasarea). "
    + "Ce s-a ales de o plată aflăm întrebând banca, cu cheile pe care le ștergi acum, ori din răspunsul semnat adus de client, pe care îl verificăm cu certificatul salvat. "
    + `După deconectare, Edinio nu mai află dacă ${inDrum === 1 ? "plata a fost făcută" : "plățile au fost făcute"}: `
    + (inDrum === 1
      ? `verific-o în ${PORTAL_GPWEBPAY} și, dacă e încasată, marchează comanda plătită de mână.`
      : `verifică-le în ${PORTAL_GPWEBPAY} și marchează de mână comenzile plătite.`);
}
