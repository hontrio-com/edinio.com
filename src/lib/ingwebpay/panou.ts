import type { Database } from "@/types/database.types";
import { formatPrice } from "@/lib/utils/format";
import { COD_MONEDA_INGWEBPAY, type PiedicaIntrebareIng } from "./config";
import {
  ETICHETA_STARE_INGWEBPAY, esteStareIngwebpay, hotarasteBanii, statusIngInCuvinte, toataIntoarsa,
  type ComandaPentruBani, type DecizieBani, type MotivSemnal,
} from "./stari";

/**
 * Ce spune CASETA PLATII din pagina comenzii despre o plata ING WebPay. Modul PUR: din randul platii si din starea
 * comenzii iese tot ce arata caseta (eticheta, tonul, ce are omul de facut, istoricul in cuvinte), ca regula sa stea
 * intr-un singur loc si sa poata fi probata fara baza. Textele sunt pentru COMERCIANT: cu diacritice.
 *
 * ⚠ CASETA NU HOTARASTE NIMIC DESPRE BANI, dar foloseste ACEEASI regula (`hotarasteBanii`): ce ar face Edinio cu plata
 * asta ACUM, cu comanda cum e acum. Asa nu poate spune altceva decat face cronul. Doua lucruri nu stau pe rand si
 * nu se pot afla de aici (suma spusa de ING si daca incasarea s-a putut citi): pentru ele se ia motivul tinut minte
 * la ultima veste (`semnal`).
 *
 * ⚠ DE AICI NU SE INTORC BANI. ING WebPay nu are un apel de rambursare: banii se intorc numai din consola ING, iar
 * Edinio afla intreband. Singurul buton al casetei, „Verifică la ING”, intreaba banca si aplica raspunsul.
 */

type Rand = Database["public"]["Tables"]["ingwebpay_plati"]["Row"];

/** Coloanele din care se face caseta (toate sunt printre cele citite de actiune). */
export type RandPentruPanou = Pick<
  Rand,
  | "id" | "stare" | "suma_bani" | "mediu" | "ing_order_id" | "numar_ing" | "numar_trimis" | "created_at" | "intors_bani"
  | "status_ing" | "action_code" | "action_code_descriere" | "motiv" | "semnal" | "istoric"
>;

export type TonPlataIngwebpay = "asteptare" | "lucru" | "bun" | "rau" | "neutru" | "info";

/* De ce nu se poate intreba banca despre o plata: regula si felurile stau in `config.ts` (`piedicaIntrebariiIng`). */
export type { PiedicaIntrebareIng };

export type PlataIngwebpayPanou = {
  id: string;
  stare: string;
  eticheta: string;
  ton: TonPlataIngwebpay;
  sumaBani: number;
  mediu: "test" | "live";
  /** Numarul comenzii la ING: dupa el o gaseste comerciantul in consola ING. */
  numarLaIng: string | null;
  /** Id-ul platii la ING. */
  ingOrderId: string | null;
  creata: string;
  /** Plata care a platit comanda (`orders.ingwebpay_order_id`). */
  aComenzii: boolean;
  /** Banii sunt doar BLOCATI pe cardul clientului (pre-autorizare), nu incasati. */
  blocata: boolean;
  /** Pre-autorizata pe o comanda in regula: de incasat din consola ING. */
  deIncasat: boolean;
  /** Comanda e platita prin ALTA plata ING: banii platii asteia sunt in plus. */
  inPlus: boolean;
  /** Comanda e marcata platita fara nicio plata ING legata (de mana, alta metoda): plata asta poate fi a ei, ori nu. */
  marcataAltfel: boolean;
  /** Banii au intrat (ori sunt blocati), comanda n-a fost atinsa: omul are ceva de hotarat. */
  nelegata: boolean;
  /** Potrivita cu comanda, dar comanda inca nemarcata: legarea se face ori se reia singura. */
  inVerificare: boolean;
  /** Toti banii platii s-au intors. */
  intoarsaIntegral: boolean;
  /** Cat s-a intors din plata: 0 = nimic; `null` = s-au intors bani si nu stim cati. */
  intorsBani: number | null;
  /** De ce nu a fost legata de comanda, pe scurt. */
  motiv: string | null;
  /** Ce a spus banca la refuz, ori de ce s-a inchis / n-a pornit plata. */
  detaliu: string | null;
  /** Ce are omul de facut pentru plata asta, sau `null` cand nu are nimic. */
  indrumare: string | null;
  /** Se poate apasa „Verifică la ING”. */
  poateVerifica: boolean;
  istoric: { la: string; text: string }[];
};

/**
 * Banii se intorc numai din consola ING; Edinio nu are un apel pentru asta. Aceleasi cuvinte si in notificari.
 *
 * ⚠ FARA UN TERMEN PENTRU „Refund”: ghidul bancii (2.4.4, 2.4.5) spune doar „Reverse” pana la inchiderea zilei (22:00)
 * si „Refund” dupa. Cele 120 de zile din ghid sunt termenul in care clientul poate DISPUTA plata, nu unul de
 * rambursare, deci nu se scriu aici (pana pe 06.12.2026 textul le dadea drept termen de rambursare).
 */
export const CUM_SE_INTORC_BANII_ING = "din consola ING WebPay („Reverse” în aceeași zi, până la ora 22:00; „Refund” după aceea)";
const CONSOLA = "în consola ING WebPay";
const ELIBEREAZA = "eliberează banii din consola ING WebPay, cu „Reverse”";
const INCASEAZA = "încaseaz-o din consola ING WebPay, cu „Complete”, în cel mult 14 zile de la plată (7 la cardurile Maestro)";
const DE_MANA = "marchează comanda plătită de mână";
const VERIFICA = "„Verifică la ING”";

/** De ce o plata intrata nu a fost legata de comanda, pe scurt („Nelegată fiindcă ...”). */
export const ETICHETA_MOTIV_INGWEBPAY: Record<MotivSemnal | "bani_intorsi", string> = {
  plata_dubla: "comanda era deja plătită prin altă plată ING WebPay",
  platita_altfel: "comanda era deja marcată plătită, fără legătură cu plata aceasta",
  comanda_anulata: "comanda e anulată",
  comanda_stearsa: "comanda a fost ștearsă",
  alta_metoda: "comanda are acum altă metodă de plată",
  suma_diferita: "totalul comenzii s-a schimbat după pornirea plății",
  suma_ing_diferita: "ING WebPay a raportat altă sumă ori altă monedă decât am cerut",
  incasare_necitita: "ING WebPay nu ne-a spus cât este încasat",
  bani_intorsi: "din ea s-au întors bani",
};

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const lei = (bani: number) => formatPrice(bani / 100);

/** De pe ce drum a venit raspunsul bancii. */
const DRUM: Record<string, string> = {
  intoarcere: "La întoarcerea clientului în magazin",
  cron: "La verificarea automată",
  pornire: "La o nouă încercare de plată",
  panou: "La verificarea cerută din panou",
};

/** O intrare din istoricul platii, in cuvintele comerciantului. */
export function textIntrareIngwebpay(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  if (fel === "inregistrata") return "Plata a pornit; clientul a primit pagina de plată ING";
  if (fel === "fara_pagina") return "ING a înregistrat plata, dar nu a trimis o pagină de plată bună; clientul nu a fost trimis la plată";
  if (fel === "refuz") {
    const cod = typeof i.cod === "number" || typeof i.cod === "string" ? String(i.cod).slice(0, 8) : "";
    return `ING a refuzat pornirea plății${cod ? ` (cod ${cod})` : ""}`;
  }
  if (fel === "necunoscut") {
    const status = typeof i.status === "number" && i.status > 0 ? ` (HTTP ${i.status})` : "";
    return `ING nu a dat un răspuns de folosit la pornirea plății${status}`;
  }
  if (fel === "inchisa") {
    return i.stare === "eroare" ? "Închisă de Edinio ca nepornită" : "Închisă de Edinio ca neterminată";
  }
  const drum = DRUM[fel];
  if (!drum) return fel || "Eveniment";
  const status = typeof i.status === "number" ? i.status : null;
  const bucati = [`${drum}: ING spune „${statusIngInCuvinte(status)}”`];
  if (status === 0 && i.stare === "expirata") bucati.push("iar pagina de plată a expirat");
  if (status === 6) {
    const descriere = text(i.descriere, 120);
    const cod = typeof i.cod === "number" ? ` (cod ${i.cod})` : "";
    if (descriere || cod) bucati.push(`motivul băncii: ${descriere || "nespus"}${cod}`);
  }
  if (typeof i.incasat === "number" && Number.isFinite(i.incasat)) bucati.push(`încasat ${lei(i.incasat)}`);
  if (typeof i.intors === "number" && Number.isFinite(i.intors)) bucati.push(`întors ${lei(i.intors)}`);
  else if (i.intors === "necunoscut") bucati.push("s-au întors bani, nu știm câți");
  return bucati.join(", ");
}

/** Cate intrari de istoric arata caseta, cele mai noi intai. */
const ISTORIC_ARATAT = 12;

type Legatura = "a_comenzii" | "in_plus" | "marcata_altfel" | "nelegata" | "bani_intorsi" | "se_leaga" | "de_incasat" | "fara";

/** Cum sta plata fata de comanda, din ce ar hotari regula acum si din motivul tinut minte. */
function legatura(d: DecizieBani, semnal: string | null): { fel: Legatura; motiv: MotivSemnal | null } {
  /* Ce nu se poate afla de pe rand: suma spusa de ING (la orice plata) si incasarea necitita (la una intrata). */
  const necitit: MotivSemnal | null = semnal === "suma_ing_diferita" ? "suma_ing_diferita"
    : semnal === "incasare_necitita" && d.fel === "marcheaza_platita" ? "incasare_necitita" : null;
  switch (d.fel) {
    case "deja_platita": return { fel: "a_comenzii", motiv: null };
    case "marcheaza_platita": return necitit ? { fel: "nelegata", motiv: necitit } : { fel: "se_leaga", motiv: null };
    case "asteapta_incasarea": return necitit ? { fel: "nelegata", motiv: necitit } : { fel: "de_incasat", motiv: null };
    case "bani_intorsi": return { fel: "bani_intorsi", motiv: null };
    case "semnaleaza":
      if (d.motiv === "plata_dubla") return { fel: "in_plus", motiv: d.motiv };
      if (d.motiv === "platita_altfel") return { fel: "marcata_altfel", motiv: d.motiv };
      return { fel: "nelegata", motiv: d.motiv };
    default: return { fel: "fara", motiv: null };
  }
}

/**
 * Plata, asa cum o arata caseta.
 *
 * ═══ CE SE VEDE, PE STARI ═══
 *
 *   creata / trimisa / in_curs     plata e in drum; se poate intreba banca
 *   respinsa / expirata / eroare   fara bani; motivul bancii ori al nostru
 *   preautorizata                  banii sunt BLOCATI: de incasat din consola ING (ori de eliberat)
 *   platita, a comenzii            a platit comanda; ce s-a intors din ea se spune
 *   platita, nelegata              comanda neatinsa: motivul si ce e de facut
 *   platita, in plus               comanda e platita prin alta plata ING: de intors din consola
 *   platita, comanda marcata altfel  poate fi a comenzii, ori in plus: omul stie
 *
 * ⚠ „IN PLUS” NUMAI CAND SE STIE (regula 2 din `hotarasteBanii`): pe o comanda marcata platita de mana, plata asta
 * poate fi chiar plata ei. Caseta nu-i spune omului „intoarce-o” decat cand alta plata ING a platit comanda.
 *
 * ⚠ „INTOARSA INTEGRAL” BATE ORICE (lectia de la PayU si Viva, 05.12.2026): o plata ai carei bani s-au intors toti nu
 * mai cere nimic.
 *
 * `piedica`: de ce nu se poate intreba banca despre plata asta acum (`null` = se poate: configurarea salvata e cea cu
 * care a pornit plata, are parola, iar ING nu i-a refuzat datele de acces). Cu o piedica, caseta o spune in loc sa
 * arate un buton care nu merge, si nu pomeneste butonul in indrumari.
 */
export function plataPentruPanou(p: RandPentruPanou, comanda: ComandaPentruBani, piedica: PiedicaIntrebareIng): PlataIngwebpayPanou {
  const sePoateIntreba = piedica === null;
  const stare = esteStareIngwebpay(p.stare) ? p.stare : null;
  const sumaBani = Number(p.suma_bani);
  const intrata = stare === "platita";
  const blocata = stare === "preautorizata";
  /* Numai o plata intrata poate avea bani intorsi (o pre-autorizare se elibereaza, nu se rambureaza). */
  const intors = intrata ? (p.intors_bani === null ? null : Number(p.intors_bani)) : 0;
  const intoarsaIntegral = intrata && toataIntoarsa({ sumaBani, intorsBani: intors });
  const cuBani = (intrata || blocata) && !!p.ing_order_id;

  const d: DecizieBani = cuBani && stare
    ? hotarasteBanii({
      stare,
      ingOrderId: p.ing_order_id ?? "",
      sumaIngBani: sumaBani,
      monedaIng: COD_MONEDA_INGWEBPAY,
      sumaCerutaBani: sumaBani,
      monedaCeruta: COD_MONEDA_INGWEBPAY,
      intorsBani: intors,
      incasareNecitita: false,
      comanda,
    })
    : { fel: "nimic" };
  const l = cuBani ? legatura(d, p.semnal) : { fel: "fara" as Legatura, motiv: null };

  const aComenzii = l.fel === "a_comenzii";
  const inPlus = l.fel === "in_plus" && !intoarsaIntegral;
  const marcataAltfel = l.fel === "marcata_altfel" && !intoarsaIntegral;
  const nelegata = (l.fel === "nelegata" || (l.fel === "bani_intorsi" && !intoarsaIntegral)) && !intoarsaIntegral;
  const inVerificare = l.fel === "se_leaga";
  const deIncasat = l.fel === "de_incasat";
  const comandaPlatita = comanda?.payment_status === "paid" || comanda?.payment_status === "refunded";
  /*
   * „Clientul poate plati comanda din nou” numai cand pornirea chiar ar primi-o (aceleasi reguli ca `pornestePlataIngwebpay`):
   * comanda exista, are aleasa plata prin ING WebPay si nu e platita, anulata ori rambursata. Gasit in proba din
   * Chrome (07.12.2026): #PEGN21, anulata cat timp clientul platea si rambursata apoi din caseta, primea
   * „clientul poate plăti comanda din nou”, desi pornirea o refuza („Comanda a fost anulata.”).
   */
  const comandaSePoatePlati = !!comanda && comanda.payment_method === "ingwebpay" && !comandaPlatita
    && comanda.status !== "cancelled" && comanda.status !== "refunded";

  const catSAIntors = intors === null
    ? "Din plată s-au întors bani, dar ING WebPay nu ne-a spus câți"
    : intors > 0 ? `Din plată s-au întors ${lei(intors)} din ${lei(sumaBani)}` : "";

  let eticheta: string;
  let ton: TonPlataIngwebpay;
  let indrumare: string | null = null;

  if (!stare) {
    eticheta = p.stare;
    ton = "neutru";
  } else if (!intrata && !blocata) {
    eticheta = ETICHETA_STARE_INGWEBPAY[stare];
    ton = stare === "respinsa" || stare === "eroare" ? "rau" : stare === "expirata" ? "neutru" : "asteptare";
    if ((stare === "trimisa" || stare === "in_curs") && !sePoateIntreba) {
      indrumare = piedica === "acces_refuzat"
        ? `ING WebPay a refuzat datele de acces salvate, deci Edinio nu mai poate verifica plata până nu le scrii din nou în Integrări > ING WebPay. Până atunci, caut-o ${CONSOLA}; dacă e încasată, ${DE_MANA}.`
        : piedica === "parola_necitita"
          ? `Parola ING WebPay salvată nu se mai poate citi, deci Edinio nu mai poate verifica plata până nu o scrii din nou în Integrări > ING WebPay. Până atunci, caut-o ${CONSOLA}; dacă e încasată, ${DE_MANA}.`
          : piedica === "deconectat"
            ? `ING WebPay nu mai e conectat la magazin, deci Edinio nu mai poate verifica plata. Reconectează contul cu care a pornit, din Integrări > ING WebPay (verificarea se reia apoi singură), ori caut-o ${CONSOLA}; dacă e încasată, ${DE_MANA}.`
            : `Plata a fost pornită cu alte date de acces ING WebPay decât cele salvate acum (alt utilizator API ori alt mediu), deci Edinio nu o mai poate verifica. Caut-o ${CONSOLA}, la contul cu care a pornit; dacă e încasată, ${DE_MANA}.`;
    }
  } else if (blocata) {
    ton = "asteptare";
    if (deIncasat) {
      eticheta = "Pre-autorizată, de încasat";
      indrumare = `Banii sunt blocați pe cardul clientului, nu încasați (pre-autorizare). Ca să-i primești, ${INCASEAZA}; altfel ${ELIBEREAZA}. `
        + (sePoateIntreba
          ? `După încasare comanda se marchează plătită singură; cu ${VERIFICA} afli pe loc.`
          : piedica === "acces_refuzat"
            ? `După încasare, ${DE_MANA}: Edinio nu mai poate întreba banca până nu scrii din nou datele de acces în Integrări > ING WebPay (ING le-a refuzat pe cele salvate).`
            : piedica === "parola_necitita"
              ? `După încasare, ${DE_MANA}: Edinio nu mai poate întreba banca până nu scrii din nou parola în Integrări > ING WebPay (cea salvată nu se mai poate citi).`
              : piedica === "deconectat"
                ? `După încasare, ${DE_MANA}: Edinio nu mai poate întreba banca, fiindcă ING WebPay nu mai e conectat la magazin.`
                : `După încasare, ${DE_MANA}: Edinio nu mai poate întreba banca despre plata aceasta (a pornit cu alte date de acces decât cele salvate acum).`);
    } else if (l.fel === "in_plus") {
      eticheta = "Pre-autorizare în plus";
      ton = "rau";
      indrumare = `Comanda e plătită prin altă plată ING WebPay, iar plata aceasta ține bani blocați pe cardul clientului: ${ELIBEREAZA}.`;
    } else if (l.fel === "marcata_altfel") {
      eticheta = "Pre-autorizată, comandă marcată fără ea";
      ton = "info";
      indrumare = `Comanda e marcată plătită fără legătură cu plata aceasta, care ține bani blocați pe cardul clientului. Dacă e plata comenzii, ${INCASEAZA}; dacă e în plus, ${ELIBEREAZA}.`;
    } else if (l.fel === "nelegata") {
      eticheta = "Pre-autorizată, nelegată de comandă";
      indrumare = l.motiv === "comanda_anulata"
        ? `Comanda e anulată, iar plata ține bani blocați pe cardul clientului: ${ELIBEREAZA}. Dacă totuși o trimiți, reactiveaz-o și încasează plata din consolă.`
        : l.motiv === "comanda_stearsa"
          ? `Comanda a fost ștearsă, iar plata ține bani blocați pe cardul clientului: ${ELIBEREAZA}.`
          : l.motiv === "suma_ing_diferita"
            ? `ING WebPay a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut. Verific-o ${CONSOLA} înainte să o încasezi.`
            : `Lămurește cu clientul (${ETICHETA_MOTIV_INGWEBPAY[l.motiv ?? "alta_metoda"]}). Dacă păstrezi plata, ${INCASEAZA} și ${DE_MANA}; altfel ${ELIBEREAZA}.`;
    } else {
      eticheta = ETICHETA_STARE_INGWEBPAY.preautorizata;
    }
  } else if (aComenzii) {
    if (intoarsaIntegral) {
      eticheta = "Plătită, apoi întoarsă integral";
      ton = "neutru";
      indrumare = comanda?.payment_status === "refunded"
        ? "Toți banii plății s-au întors la client, iar comanda e trecută la „Rambursată”."
        : "Toți banii plății s-au întors la client, dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei.";
    } else if (intors !== 0) {
      eticheta = intors === null ? "Plătită, cu bani întorși" : "Plătită, întoarsă în parte";
      ton = "asteptare";
      indrumare = intors === null
        ? `${catSAIntors}. Verifică plata ${CONSOLA}: dacă s-au întors toți, schimbă tu starea plății comenzii în „Rambursată”.`
        : `${catSAIntors}. Comanda rămâne plătită.`;
    } else {
      eticheta = "Plătită";
      ton = "bun";
    }
  } else if (intoarsaIntegral) {
    eticheta = "Întoarsă integral";
    ton = "neutru";
    indrumare = comandaSePoatePlati ? "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea; clientul poate plăti comanda din nou." : "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.";
  } else if (inPlus) {
    eticheta = "Plată în plus";
    ton = "rau";
    indrumare = intors === 0
      ? `Comanda e plătită prin altă plată ING WebPay, deci banii acestei plăți sunt în plus: întoarce-o ${CUM_SE_INTORC_BANII_ING}. De aici nu se pot întoarce.`
      : `${catSAIntors}. Plata e în plus (comanda e plătită prin altă plată ING WebPay): verifică ${CONSOLA} că s-a întors toată.`;
  } else if (marcataAltfel) {
    eticheta = "Plătită, comandă marcată fără ea";
    ton = "info";
    indrumare = `${catSAIntors ? `${catSAIntors}. ` : ""}Comanda e marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
      + `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut; dacă clientul a plătit și altfel, plata e în plus: întoarce-o ${CUM_SE_INTORC_BANII_ING}.`;
  } else if (inVerificare) {
    eticheta = "Plătită, se leagă de comandă";
    ton = "lucru";
    indrumare = sePoateIntreba
      ? `ING WebPay a încasat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva minute; o poți porni și tu, cu ${VERIFICA}.`
      : piedica === "acces_refuzat"
        ? `ING WebPay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca: ING a refuzat datele de acces salvate. Scrie-le din nou în Integrări > ING WebPay (legarea se reia apoi singură), ori verifică plata ${CONSOLA} și ${DE_MANA}.`
        : piedica === "parola_necitita"
          ? `ING WebPay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca: parola salvată nu se mai poate citi. Scrie-o din nou în Integrări > ING WebPay (legarea se reia apoi singură), ori verifică plata ${CONSOLA} și ${DE_MANA}.`
          : piedica === "deconectat"
            ? `ING WebPay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca: ING WebPay nu mai e conectat la magazin. Reconectează contul cu care a pornit plata, din Integrări > ING WebPay (legarea se reia apoi singură), ori verifică plata ${CONSOLA} și ${DE_MANA}.`
            : `ING WebPay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca (datele de acces ING WebPay salvate acum sunt altele decât cele cu care a pornit plata). Verific-o ${CONSOLA} și ${DE_MANA}.`;
  } else if (l.fel === "bani_intorsi") {
    eticheta = "Plătită, cu bani întorși";
    ton = "asteptare";
    indrumare = intors === null
      ? `${catSAIntors}, deci Edinio nu o mai leagă singură de comandă. Verific-o ${CONSOLA}: dacă a rămas încasată și o păstrezi, ${DE_MANA}.`
      : `${catSAIntors}, deci Edinio nu o mai leagă singură de comandă. Dacă păstrezi restul ca plată a comenzii, ${DE_MANA}; altfel întoarce și restul ${CUM_SE_INTORC_BANII_ING}.`;
  } else if (nelegata) {
    eticheta = "Plătită, nelegată de comandă";
    ton = "asteptare";
    const total = Number(comanda?.total);
    /* Ce s-a intors deja din ea se spune intai: omul are de intors doar restul. */
    const dejaIntors = catSAIntors ? `${catSAIntors}. ` : "";
    switch (l.motiv) {
      case "comanda_anulata":
        indrumare = `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${CUM_SE_INTORC_BANII_ING}. Dacă totuși trimiți comanda, reactiveaz-o și `
          + (sePoateIntreba ? `apasă ${VERIFICA}, ca plata să se lege de ea.` : `${DE_MANA}.`);
        break;
      case "comanda_stearsa":
        indrumare = `Comanda a fost ștearsă din Edinio. Întoarce plata ${CUM_SE_INTORC_BANII_ING}.`;
        break;
      case "alta_metoda":
        indrumare = `Metoda de plată a comenzii a fost schimbată după pornirea plății. Lămurește cu clientul cum plătește: dacă rămâne la plata aceasta, ${DE_MANA}; dacă e în plus, întoarce-o ${CUM_SE_INTORC_BANII_ING}.`;
        break;
      case "suma_diferita":
        indrumare = `Plata e de ${lei(sumaBani)}, iar comanda are acum ${Number.isFinite(total) ? formatPrice(total) : "alt total"} (a fost modificată după pornirea plății). `
          + `Lămurește diferența cu clientul: dacă păstrezi plata, ${DE_MANA}; altfel întoarce-o ${CUM_SE_INTORC_BANII_ING}.`;
        break;
      case "suma_ing_diferita":
        indrumare = `ING WebPay a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut. Verific-o ${CONSOLA}; dacă e în regulă, ${DE_MANA}.`;
        break;
      case "incasare_necitita":
        indrumare = `ING WebPay spune că plata e autorizată, dar nu ne-a spus cât este încasat acum. Verific-o ${CONSOLA}: dacă banii sunt încasați, ${DE_MANA}.`;
        break;
      default:
        indrumare = `Verifică plata ${CONSOLA}.`;
    }
    indrumare = dejaIntors + indrumare;
  } else {
    eticheta = ETICHETA_STARE_INGWEBPAY.platita;
    ton = "neutru";
  }

  /* Motivul bancii (la refuz) ori al nostru (neterminata, nepornita). */
  let detaliu: string | null = null;
  if (stare === "respinsa") {
    const descriere = text(p.action_code_descriere, 160);
    const cod = typeof p.action_code === "number" ? `cod ${p.action_code}` : "";
    detaliu = [descriere, cod].filter(Boolean).join(" · ") || null;
  } else if (stare === "expirata" || stare === "eroare") {
    detaliu = text(p.motiv, 300) || null;
  }

  const motivScurt: MotivSemnal | "bani_intorsi" | null = l.fel === "bani_intorsi" ? "bani_intorsi" : l.motiv;

  const istoric = (Array.isArray(p.istoric) ? (p.istoric as unknown[]) : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && !Array.isArray(i) && typeof (i as Record<string, unknown>).la === "string")
    .map((i) => ({ la: String(i.la), text: textIntrareIngwebpay(i) }))
    .reverse()
    .slice(0, ISTORIC_ARATAT);

  return {
    id: p.id,
    stare: p.stare,
    eticheta,
    ton,
    sumaBani,
    mediu: p.mediu === "test" ? "test" : "live",
    numarLaIng: text(p.numar_ing, 40) || text(p.numar_trimis, 40) || null,
    ingOrderId: p.ing_order_id,
    creata: p.created_at,
    aComenzii,
    blocata,
    deIncasat,
    inPlus,
    marcataAltfel,
    nelegata,
    inVerificare,
    intoarsaIntegral,
    intorsBani: intors,
    motiv: (nelegata || inPlus || marcataAltfel || (blocata && l.fel !== "de_incasat" && l.fel !== "fara")) && motivScurt ? ETICHETA_MOTIV_INGWEBPAY[motivScurt] : null,
    detaliu,
    indrumare,
    /* O plata nepornita n-a ajuns la client; una intoarsa toata nu mai are ce afla. */
    poateVerifica: sePoateIntreba && !!p.ing_order_id && !!stare && stare !== "eroare" && stare !== "creata" && !intoarsaIntegral,
    istoric,
  };
}

/**
 * Ce a iesit dintr-o intrebare pusa bancii, cat ii trebuie textului de mai jos. Are forma lui `RezultatIntrebare`
 * (`server.ts`), scrisa aici ca modulul sa ramana pur.
 */
export type RaspunsIntrebareIng =
  | {
    fel: "aplicata";
    stare: string;
    decizie: DecizieBani["fel"];
    /** Cat stim ca s-a intors din plata (0 = nimic; `null` = nu stim cat). */
    intors: number | null;
    /** Intrebarea asta a aflat bani intorsi pe care nu-i stiam. */
    intorsSchimbat: boolean;
  }
  | { fel: "negasita" }
  | { fel: "refuz"; deAcces: boolean }
  | { fel: "reincearca" }
  | { fel: "sarita" };

/**
 * Ce i se spune omului dupa „Verifică la ING”. `lamurit: false` = intrebarea n-a aflat nimic despre plata.
 *
 * ⚠ SPUNE NUMAI CE S-A INTAMPLAT ACUM, pe scurt: ce are omul de facut scrie caseta, care se reciteste dupa apasare
 * (`plataPentruPanou`, pe aceeasi regula). Doua texte lungi despre acelasi lucru ajung sa se contrazica.
 *
 * ⚠ „Comanda a fost marcata platita” se spune numai cand marcarea chiar s-a facut la intrebarea asta
 * (`marcheaza_platita` se intoarce abia dupa ce `finalizeazaPlataComenzii` a reusit).
 */
export function mesajDupaVerificareIng(r: RaspunsIntrebareIng): { lamurit: boolean; mesaj: string } {
  if (r.fel === "negasita") {
    return { lamurit: false, mesaj: "ING WebPay a răspuns că nu cunoaște plata aceasta. Nu am schimbat nimic; caut-o în consola ING WebPay." };
  }
  if (r.fel === "refuz") {
    return {
      lamurit: false,
      mesaj: r.deAcces
        ? "ING WebPay a refuzat datele de acces salvate. Ca să nu trimitem din nou o parolă greșită, am oprit plățile prin ING WebPay până le scrii din nou în Integrări > ING WebPay."
        : "ING WebPay a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o în consola ING WebPay.",
    };
  }
  if (r.fel === "reincearca") {
    return { lamurit: false, mesaj: "ING WebPay nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute." };
  }
  if (r.fel === "sarita") {
    return { lamurit: false, mesaj: "Plata nu se poate verifica acum cu datele de acces salvate. Vezi mai jos de ce." };
  }

  let mesaj: string;
  if (r.stare === "platita") {
    if (r.decizie === "marcheaza_platita") {
      mesaj = "ING WebPay: plata e încasată. Comanda a fost marcată plătită.";
    } else if (r.intors !== 0) {
      /* Banii intorsi bat orice alta veste: cat si ce urmeaza scrie caseta. */
      mesaj = r.intorsSchimbat
        ? "ING WebPay: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut."
        : "ING WebPay: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.";
    } else if (r.decizie === "deja_platita") {
      mesaj = "ING WebPay: plata e încasată și e plata acestei comenzi.";
    } else if (r.decizie === "semnaleaza") {
      mesaj = "ING WebPay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.";
    } else {
      mesaj = "ING WebPay: plata e încasată.";
    }
  } else if (r.stare === "preautorizata") {
    mesaj = r.decizie === "semnaleaza"
      ? "ING WebPay: banii sunt blocați pe cardul clientului (pre-autorizare), dar plata nu se potrivește cu comanda. Vezi mai jos de ce."
      : "ING WebPay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.";
  } else if (r.stare === "trimisa") {
    mesaj = "ING WebPay: plata nu a fost făcută încă.";
  } else if (r.stare === "in_curs") {
    mesaj = "ING WebPay: clientul e la autentificarea 3-D Secure; plata nu e încheiată.";
  } else if (r.stare === "respinsa") {
    mesaj = "ING WebPay: plata a fost respinsă. Nu s-au luat bani.";
  } else if (r.stare === "expirata") {
    mesaj = "ING WebPay: plata nu a fost terminată. Nu s-au luat bani.";
  } else {
    mesaj = "ING WebPay a răspuns; starea plății e cea de mai jos.";
  }
  return { lamurit: true, mesaj };
}

/** Un avertisment de deasupra casetei: titlul si ce are omul de facut. */
export type AvertismentIngwebpay = { titlu: string; text: string };

/**
 * Avertismentele de deasupra casetei: ce striga, pe scurt, cand comanda are plati care cer o hotarare.
 *
 * Regula sta aici (pura, deci probata), nu in componenta, fiindca textul trebuie sa spuna ADEVARUL despre CATE plati
 * sunt si despre STAREA comenzii (lectia de la LibraPay, 06.12.2026): doua plati incasate nelegate inseamna ca omul a
 * platit de doua ori, deci cel mult una poate fi a comenzii; pe o comanda marcata platita de mana, „comanda nu a fost
 * marcata platita” ar fi o minciuna.
 *
 * Ordinea: intai platile in plus (sigur de intors), apoi cele de hotarat, apoi banii blocati.
 */
export function avertismenteIngwebpay(plati: readonly PlataIngwebpayPanou[]): AvertismentIngwebpay[] {
  const incasate = plati.filter((p) => !p.blocata);
  const inPlus = incasate.filter((p) => p.inPlus).length;
  const deHotarat = incasate.filter((p) => p.nelegata).length;
  const peMarcata = incasate.filter((p) => p.marcataAltfel).length;
  const blocate = plati.filter((p) => p.blocata);
  const deIncasat = blocate.filter((p) => p.deIncasat).length;
  const blocateNelegate = blocate.filter((p) => p.inPlus || p.marcataAltfel || p.nelegata).length;
  const intoarceRestul = `Cel mult una poate fi a comenzii; pe celelalte întoarce-le ${CUM_SE_INTORC_BANII_ING}.`;
  const a: AvertismentIngwebpay[] = [];
  if (inPlus > 0) {
    a.push({
      titlu: "Clientul a plătit de mai multe ori",
      text: `${inPlus === 1 ? "O plată e" : `${inPlus} plăți sunt`} în plus față de plata care a plătit comanda. `
        + `${inPlus === 1 ? "Întoarce-o" : "Întoarce-le"} ${CUM_SE_INTORC_BANII_ING}. De aici nu se pot întoarce: ING WebPay nu oferă magazinelor un apel de rambursare.`,
    });
  }
  if (deHotarat === 1) {
    a.push({
      titlu: "ING WebPay a încasat o plată nelegată de comandă",
      text: "Banii au intrat, dar comanda nu a fost marcată plătită. Motivul și ce e de făcut sunt scrise mai jos, la plată, și în notificarea primită.",
    });
  } else if (deHotarat > 1) {
    a.push({
      titlu: `ING WebPay a încasat ${deHotarat} plăți nelegate de comandă`,
      text: `Clientul a plătit de ${deHotarat} ori, dar comanda nu a fost marcată plătită. ${intoarceRestul} Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.`,
    });
  }
  if (peMarcata > 1) {
    a.push({
      titlu: "Comanda are mai multe plăți ING WebPay încasate",
      text: `Comanda e marcată plătită, dar ${peMarcata} plăți ING WebPay încasate au rămas nelegate de ea. ${intoarceRestul}`,
    });
  }
  if (deIncasat > 0) {
    a.push({
      titlu: deIncasat === 1 ? "O plată e pre-autorizată: banii nu sunt încă încasați" : `${deIncasat} plăți sunt pre-autorizate: banii nu sunt încă încasați`,
      text: `ING WebPay a blocat banii pe cardul clientului, dar nu i-a încasat. ${deIncasat === 1 ? "Încaseaz-o" : "Încasează una"} din consola ING WebPay, cu „Complete”, în cel mult 14 zile de la plată (7 la cardurile Maestro); `
        + `neîncasați, banii se deblochează, iar comanda rămâne neplătită.${deIncasat > 1 ? " Pe celelalte eliberează-le cu „Reverse”." : ""}`,
    });
  }
  if (blocateNelegate > 0) {
    a.push({
      titlu: blocateNelegate === 1 ? "O pre-autorizare nelegată de comandă ține bani blocați" : `${blocateNelegate} pre-autorizări nelegate de comandă țin bani blocați`,
      text: "Banii sunt blocați pe cardul clientului pentru o plată pe care Edinio nu a legat-o de comandă. Ce e de făcut e scris mai jos, la plată: de cele mai multe ori, eliberarea banilor din consola ING WebPay, cu „Reverse”.",
    });
  }
  return a;
}
