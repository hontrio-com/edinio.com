/*
 * FARA "use server", INTENTIONAT: intr-un modul "use server" fiecare export devine un capat HTTP public. Functiile
 * de aici primesc clientul de SISTEM si un `businessId` ales de apelant; se cheama numai din actiunile panoului
 * (`lib/actions/ingwebpay.actions.ts`), dupa ce si-au verificat omul.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigIngwebpay, piedicaIntrebariiIng, type IngwebpayConfig } from "./config";
import { mesajDupaVerificareIng, plataPentruPanou, type PlataIngwebpayPanou } from "./panou";
import { intreabaSiAplicaIngwebpay, type RandPlata } from "./server";
import { STARI_DESCHISE_INGWEBPAY, ZILE_PLATA_DESCHISA_INGWEBPAY } from "./stari";

/**
 * ═══ CE FACE PANOUL CU PLATILE ING WEBPAY ALE UNEI COMENZI ═══
 *
 * Trei lucruri, toate dupa poarta actiunii:
 *
 *   1. caseta platii: randurile comenzii, trecute prin `plataPentruPanou` (regula pura din `panou.ts`);
 *   2. „Verifică la ING”: o intrebare pusa bancii despre O plata, cu raspunsul aplicat pe loc. E ACEEASI intrebare ca
 *      a cronului (`intreabaSiAplicaIngwebpay`): butonul nu are o regula a lui despre bani;
 *   3. numaratoarea platilor in drum, pentru deconectare.
 *
 * ⚠ DE AICI NU SE INTORC BANI. ING WebPay nu are un apel de rambursare: banii se intorc numai din consola ING.
 *
 * ⚠ ID-UL PLATII VINE DIN BROWSER: se cauta numai printre platile ACESTEI comenzi a ACESTUI magazin. Altfel un om cu
 * drept pe comenzile unui magazin ar putea porni o intrebare (si o marcare) pentru plata altuia.
 */

type Admin = SupabaseClient<Database>;

/** Cate intrebari pe ora lasa butonul din panou, pe magazin. Cronul intreaba oricum singur. */
export const VERIFICARI_PLATA_ING_PE_ORA = 60;

export type LimitaPanouIng = (cheie: string, limita: number, fereastraSec: number) => Promise<{ permis: boolean }>;

/** Configurarea magazinului: `null` = fara ING WebPay; `undefined` = setarile nu s-au putut citi acum. */
async function configul(admin: Admin, businessId: string): Promise<IngwebpayConfig | null | undefined> {
  const { data, error } = await admin.from("store_settings").select("ingwebpay_config").eq("business_id", businessId).maybeSingle();
  if (error) return undefined;
  return data?.ingwebpay_config ? citesteConfigIngwebpay(data.ingwebpay_config) : null;
}

/**
 * Platile ING WebPay ale unei comenzi, pentru caseta din pagina ei. Fara adresa paginii de plata (e doar a
 * clientului) si fara nimic din configurare: din ea se afla numai DACA banca se mai poate intreba despre fiecare plata.
 */
export async function platileIngwebpayPentruPanou(
  admin: Admin,
  businessId: string,
  orderId: string,
): Promise<{ plati: PlataIngwebpayPanou[] } | { error: string }> {
  const [{ data, error }, { data: o, error: eO }, cfg] = await Promise.all([
    admin.from("ingwebpay_plati")
      .select("id, stare, suma_bani, mediu, utilizator, ing_order_id, numar_ing, numar_trimis, created_at, intors_bani, status_ing, action_code, action_code_descriere, motiv, semnal, istoric")
      .eq("business_id", businessId).eq("order_id", orderId)
      .order("created_at", { ascending: false }).limit(20),
    admin.from("orders").select("status, payment_status, payment_method, total, ingwebpay_order_id")
      .eq("id", orderId).eq("business_id", businessId).maybeSingle(),
    configul(admin, businessId),
  ]);
  /* Fara configurare citita nu stim daca banca se poate intreba: nu se ghiceste un buton. */
  if (error || eO || cfg === undefined) return { error: "Nu am putut citi plățile ING WebPay." };
  return { plati: (data ?? []).map((p) => plataPentruPanou(p, o ?? null, piedicaIntrebariiIng(cfg, p))) };
}

export type RezultatVerificarePlataIng = {
  success: boolean;
  /** Ce a raspuns banca, pe scurt (cand intrebarea a lamurit ceva). */
  mesaj?: string;
  error?: string;
  /** Intrebarea a primit un refuz de acces: platile magazinului au fost oprite (se reimprospateaza si pagina integrarii). */
  accesOprit: boolean;
};

const nimic = (error: string): RezultatVerificarePlataIng => ({ success: false, error, accesOprit: false });

/**
 * „Verifică la ING”: intreaba banca despre o plata a comenzii si aplica raspunsul (comanda platita se marcheaza,
 * banii intorsi se tin minte, comerciantul afla ce nu se potriveste), exact ca la cron.
 *
 * ⚠ CU O PIEDICA NU PLEACA NIMIC LA ING (alt cont, date de acces refuzate, parola necitita): aceeasi regula ca in
 * `configPotrivita`, verificata aici ca omul sa afle DE CE.
 */
export async function verificaPlataIngwebpayDinPanou(
  admin: Admin,
  p: { businessId: string; orderId: string; idPlata: string },
  optiuni: { limita?: LimitaPanouIng } = {},
): Promise<RezultatVerificarePlataIng> {
  const { data: plata, error } = await admin.from("ingwebpay_plati").select("*")
    .eq("id", p.idPlata).eq("business_id", p.businessId).eq("order_id", p.orderId).maybeSingle();
  if (error) return nimic("Plata nu s-a putut citi. Încearcă din nou peste câteva momente.");
  if (!plata) return nimic("Plata nu a fost găsită la această comandă.");
  if (!plata.ing_order_id) return nimic("Plata nu a ajuns la ING WebPay, deci banca nu are ce spune despre ea.");

  const cfg = await configul(admin, p.businessId);
  if (cfg === undefined) return nimic("Nu am putut citi configurarea ING WebPay. Încearcă din nou peste câteva momente.");
  const piedica = piedicaIntrebariiIng(cfg, plata);
  if (piedica === "deconectat" || !cfg) {
    return nimic("ING WebPay nu mai e conectat la magazin, deci nu putem verifica plata. Reconectează contul cu care a pornit, din Integrări > ING WebPay, ori caut-o în consola ING WebPay.");
  }
  if (piedica === "alte_date") {
    return nimic("Plata a pornit cu alte date de acces ING WebPay decât cele salvate acum (alt utilizator API ori alt mediu), deci nu o putem verifica. Caut-o în consola ING WebPay, la contul cu care a pornit.");
  }
  if (piedica === "acces_refuzat") {
    return nimic("ING WebPay a refuzat datele de acces salvate, deci nu mai trimitem nimic până nu le scrii din nou în Integrări > ING WebPay.");
  }
  if (piedica === "parola_necitita") {
    return nimic("Parola ING WebPay salvată nu se mai poate citi. Scrie-o din nou în Integrări > ING WebPay, apoi verifică plata.");
  }

  if (!(await (optiuni.limita ?? consumaLimita)(`ingwebpay-panou:${p.businessId}`, VERIFICARI_PLATA_ING_PE_ORA, 3600)).permis) {
    return nimic("Ai cerut prea multe verificări la ING WebPay într-o oră. Plățile se verifică oricum singure, la câteva minute.");
  }

  const r = await intreabaSiAplicaIngwebpay(admin, cfg, plata as RandPlata, "panou");
  const { lamurit, mesaj } = mesajDupaVerificareIng(r);
  const accesOprit = r.fel === "refuz" && r.deAcces;
  return lamurit ? { success: true, mesaj, accesOprit } : { success: false, error: mesaj, accesOprit };
}

/**
 * Cate plati ING WebPay ale magazinului sunt inca IN DRUM (clientul are pagina de plata, e la 3-D Secure, ori banii
 * sunt blocati si asteapta incasarea). `null` = nu s-a putut numara.
 *
 * ⚠ DE CE SE NUMARA INAINTEA DECONECTARII: ING nu trimite notificari, deci o plata se afla numai intreband, cu datele
 * de acces salvate. Odata sterse, despre platile astea nu mai afla nimeni nimic: un client care plateste peste un
 * minut ramane cu comanda neplatita in Edinio.
 */
export async function platiInDrumIngwebpay(admin: Admin, businessId: string): Promise<number | null> {
  const { count, error } = await admin.from("ingwebpay_plati")
    .select("id", { count: "exact", head: true })
    .eq("business_id", businessId)
    .in("stare", [...STARI_DESCHISE_INGWEBPAY])
    .gte("created_at", new Date(Date.now() - ZILE_PLATA_DESCHISA_INGWEBPAY * 86_400_000).toISOString());
  if (error) return null;
  return count ?? 0;
}

/** Ce i se spune omului inainte sa deconecteze ING WebPay cu plati in drum. */
export function intrebareaDeconectariiIng(inDrum: number): string {
  return `${inDrum === 1 ? "O plată ING WebPay e încă în drum" : `${inDrum} plăți ING WebPay sunt încă în drum`} `
    + "(clientul are pagina de plată deschisă, ori banii sunt blocați și așteaptă încasarea). "
    + "ING nu ne anunță când o plată se încheie: aflăm numai întrebând banca, cu datele de acces pe care le ștergi acum. "
    + `După deconectare, Edinio nu mai află dacă ${inDrum === 1 ? "plata a fost făcută" : "plățile au fost făcute"}: `
    + (inDrum === 1
      ? "verific-o în consola ING WebPay și, dacă e făcută, marchează comanda plătită de mână."
      : "verifică-le în consola ING WebPay și marchează de mână comenzile plătite.");
}
