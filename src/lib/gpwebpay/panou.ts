import type { Database } from "@/types/database.types";
import { formatPrice } from "@/lib/utils/format";
import type { PiedicaIntrebareGp } from "./config";
import {
  BUTON_RAMBURSEAZA_GPWEBPAY, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY, BUTON_VERIFICA_GPWEBPAY,
  BUTON_VERIFICA_LEGATURA_GPWEBPAY, CUM_SE_ELIBEREAZA_GPWEBPAY, CUM_SE_INCASEAZA_GPWEBPAY, MOTIV_FARA_INTOARCERE,
  NUME_GPWEBPAY, PORTAL_GPWEBPAY,
} from "./cuvinte";
import {
  ETICHETA_ANULATA_LA_BANCA_GP, ETICHETA_STARE_GP, MOTIV_ANULATA_LA_BANCA_GP, MOTIV_TEXT_STRICAT_PE_DRUM_GP,
  SEMNAL_INCASARE_NECONFIRMATA_GP, esteStareGp, hotarasteBaniiGp, intoarsaToata, intorsDin, motivGpInCuvinte,
  statusGpInCuvinte, statusIntregGp, type ComandaPentruBaniGp, type DecizieBaniGp, type IntorsGp, type MotivSemnalGp,
} from "./stari";

/**
 * Ce spune CASETA PLATII din pagina comenzii despre o plata BCR GP webpay. Modul PUR: din randul platii si din starea
 * comenzii iese tot ce arata caseta (eticheta, tonul, ce are omul de facut, cand apar butoanele, istoricul in cuvinte),
 * ca regula sa stea intr-un singur loc si sa poata fi probata fara baza. Textele sunt pentru COMERCIANT: cu diacritice.
 *
 * ⚠ CASETA NU HOTARASTE NIMIC DESPRE BANI, dar foloseste ACEEASI regula (`hotarasteBaniiGp`, `intorsDin`,
 * `intoarsaToata`): ce ar face Edinio cu plata asta ACUM, cu comanda cum e acum. Asa nu poate spune altceva decat face
 * cronul. „In parte” (PARTIAL_PAYMENT) se citeste din ultimul `status_banca`, cum l-a scris citirea care l-a aflat.
 *
 * ⚠ CE MISCA BANI STA PE SERVER. Caseta spune doar CAND are sens „Rambursează plata”; actiunea intreaba intai
 * serviciul web si trimite rambursarea numai pentru o plata incasata intreaga, din care nu s-a intors nimic
 * (`ramburseazaPlataGp`). Plata care a platit comanda se rambureaza din caseta „Plată” a comenzii, ca la ceilalti
 * procesatori; aici, numai cele in plus ori nelegate de comanda.
 *
 * ⚠⚠ NUMARUL CONTESTAT (PRCODE 14 la pornire): banii aratati pentru numarul platii pot fi ai ALTEI vanzari (alt
 * program pe acelasi cont GP webpay). Caseta nu-i spune omului niciodata „intoarce-o” ori „elibereaza-i” pentru o
 * asemenea plata si n-o numara printre platile clientului: ii spune sa verifice intai in portal.
 *
 * ⚠ MODULUL E CITIT SI DIN BROWSER (componenta casetei, pentru avertismente): nu importa nimic de pe server.
 */

type Rand = Database["public"]["Tables"]["gpwebpay_plati"]["Row"];

/** Coloanele din care se face caseta (toate sunt printre cele citite de `platileGpPentruPanou`). */
export type RandPentruPanouGp = Pick<
  Rand,
  | "id" | "stare" | "suma_bani" | "mediu" | "numar" | "trimisa_la" | "created_at" | "intors_bani" | "numar_contestat"
  | "status_banca" | "cod_refuz" | "motiv" | "semnal" | "succes_semnat_la" | "istoric"
>;

export type TonPlataGp = "asteptare" | "lucru" | "bun" | "rau" | "neutru" | "info";

/* De ce nu se poate intreba banca despre o plata: regula si felurile stau in `config.ts` (`piedicaIntrebariiGp`). */
export type { PiedicaIntrebareGp };

export type PlataGpPanou = {
  id: string;
  /** Numarul platii la banca (`ORDERNUMBER`): dupa el o gaseste comerciantul in portal („Order number”). */
  numar: string;
  stare: string;
  eticheta: string;
  ton: TonPlataGp;
  sumaBani: number;
  mediu: "test" | "live";
  creata: string;
  /** Plata care a platit comanda (`orders.gpwebpay_order_id`). */
  aComenzii: boolean;
  /** Banii sunt doar BLOCATI pe cardul clientului (pre-autorizare), nu incasati. */
  blocata: boolean;
  /** Pre-autorizata pe o comanda in regula: de incasat din portal. */
  deIncasat: boolean;
  /** Comanda e platita prin ALTA plata GP webpay: banii platii asteia sunt in plus. */
  inPlus: boolean;
  /** Comanda e marcata platita fara nicio plata GP webpay legata: plata asta poate fi a ei, ori nu. */
  marcataAltfel: boolean;
  /** Banii au intrat (ori sunt blocati), comanda n-a fost atinsa: omul are ceva de hotarat. */
  nelegata: boolean;
  /** Potrivita cu comanda, dar comanda inca nemarcata: legarea se face ori se reia singura. */
  inVerificare: boolean;
  /** Toti banii platii s-au intors. */
  intoarsaIntegral: boolean;
  /** Cat s-a intors din plata: 0 = nimic; `null` = nu stim cat (de pilda, plata e in parte). */
  intorsBani: number | null;
  /** Banca arata plata incasata ori rambursata IN PARTE (PARTIAL_PAYMENT), fara sa spuna cat. */
  partiala: boolean;
  /** GPE a spus la pornire ca numarul platii era deja folosit (PRCODE 14): banii aratati pot fi ai altei vanzari. */
  numarContestat: boolean;
  /** Rambursari pornite din Edinio ramase fara raspuns de la banca (`rambursariNeincheiateGp`). */
  rambursariFaraRaspuns: number;
  /** GPE a semnat „reusit”, iar serviciul web nu arata niciun ban (semnalul `succes_fara_bani`). */
  succesFaraBani: boolean;
  /**
   * Plata e vazuta incasata (comanda poate fi platita prin ea), dar serviciul web a aratat-o apoi neincasata: banii
   * doar blocati ori deloc luati (semnalul `incasare_neconfirmata`, `spuneIncasareNeconfirmata` in `server.ts`).
   */
  incasareNeconfirmata: boolean;
  /** Fara serviciu web: clientul nu s-a intors de pe pagina bancii, deci nu stim daca a platit. */
  faraIntoarcere: boolean;
  /** De ce nu a fost legata de comanda, pe scurt. */
  motiv: string | null;
  /** Ce a spus banca la refuz, ori de ce s-a inchis / n-a pornit plata. */
  detaliu: string | null;
  /** Ce are omul de facut pentru plata asta, sau `null` cand nu are nimic. */
  indrumare: string | null;
  /** Se poate apasa „Verifică la bancă”. */
  poateVerifica: boolean;
  /** Se poate apasa „Rambursează plata” (ori „Rambursează plata în plus”) din caseta. */
  poateRambursa: boolean;
  /** Cat ar intoarce rambursarea: toata plata, cand nu s-a intors nimic din ea; altfel 0. */
  deRambursatBani: number;
  istoric: { la: string; text: string }[];
};

/** De ce o plata cu bani nu a fost legata de comanda, pe scurt („Nelegată fiindcă ...”). */
export const ETICHETA_MOTIV_GP: Record<MotivSemnalGp | "bani_intorsi", string> = {
  plata_dubla: `comanda era deja plătită prin altă plată ${NUME_GPWEBPAY}`,
  platita_altfel: "comanda era deja marcată plătită, fără legătură cu plata aceasta",
  comanda_anulata: "comanda e anulată",
  comanda_stearsa: "comanda a fost ștearsă",
  alta_metoda: "comanda are acum altă metodă de plată",
  suma_diferita: "totalul comenzii s-a schimbat după pornirea plății",
  plata_partiala: "banca o arată încasată ori rambursată doar în parte",
  numar_contestat: "GP webpay a spus la pornire că numărul ei fusese deja folosit",
  bani_intorsi: "din ea s-au întors bani",
};

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const lei = (bani: number) => formatPrice(bani / 100);
const mare = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DE_MANA = "marchează comanda plătită de mână";
const VERIFICA = `„${BUTON_VERIFICA_GPWEBPAY}”`;
const LA_INTEGRARE = `Integrări > ${NUME_GPWEBPAY}`;

/** Unde o gaseste omul in portal: dupa numarul ei la banca. */
const dupaNumar = (numar: string) => `în ${PORTAL_GPWEBPAY}, după Order number ${numar}`;

/** Un cod pus de noi pe plata (`GP_0_0`, `UNPAID_13`, `ANULATA_LA_BANCA`): in caseta ajung numai forme cunoscute. */
const codGp = (v: unknown): string =>
  typeof v === "string" && /^(?:GP_[0-9]{1,6}_[0-9]{1,6}|UNPAID_[0-9]{1,4}|ANULATA_LA_BANCA)$/.test(v) ? v : "";
const ID_RAMBURSARE = /^ednR([1-9][0-9]?)x[0-9a-f]{32}$/;

/** De pe ce drum a venit raspunsul serviciului web. */
const DRUM: Record<string, string> = {
  intoarcere: "La întoarcerea clientului în magazin",
  cron: "La verificarea automată",
  pornire: "La o nouă încercare de plată",
  panou: "La verificarea cerută din panou",
};

/** Ce a adus clientul la intoarcere (`noteazaIntoarcereaGp`), in cuvinte. */
function textIntoarcere(i: Record<string, unknown>): string {
  if (i.semnat !== true) {
    if (i.motiv === "fara raspunsul bancii") return "Clientul s-a întors în magazin fără răspunsul băncii";
    /* Nu e vina certificatului: textul cu diacritice al bancii nu trece intreg prin adresa (`MOTIV_TEXT_STRICAT_PE_DRUM_GP`). */
    if (i.motiv === MOTIV_TEXT_STRICAT_PE_DRUM_GP) {
      return "Clientul s-a întors cu răspunsul băncii, dar textul lui are diacritice care nu ajung întregi prin adresă, "
        + "deci nu se poate verifica; nu l-am folosit";
    }
    return "Clientul s-a întors cu un răspuns care nu se verifică cu certificatul GP webpay; nu l-am folosit";
  }
  if (i.legat === false) return "Clientul s-a întors cu un răspuns semnat de GP webpay, dar pentru altă plată; nu l-am folosit";
  const cod = codGp(i.cod);
  if (cod === "GP_0_0") return "Clientul s-a întors cu răspunsul semnat al GP webpay: plata a reușit";
  return `Clientul s-a întors cu răspunsul semnat al GP webpay${cod ? `: ${motivGpInCuvinte(cod)}` : ""}`;
}

/** O urma a unei rambursari pornite din Edinio, in cuvinte. */
function textRambursare(fel: string, i: Record<string, unknown>): string {
  const n = typeof i.id === "string" ? ID_RAMBURSARE.exec(i.id)?.[1] : undefined;
  const cererea = n ? ` (cererea ${n})` : "";
  const cod = codGp(i.cod);
  switch (fel) {
    case "rambursare_ceruta": {
      const suma = Number(i.suma_bani);
      return `Rambursare cerută din Edinio${Number.isFinite(suma) && suma > 0 ? `: ${lei(suma)}` : ""}${cererea}`;
    }
    case "rambursare": {
      const stare = typeof i.cod === "string" && /^[A-Z_]{1,40}$|^[0-9]{1,4}$/.test(i.cod) ? i.cod : "";
      return `GP webpay a primit rambursarea${stare ? ` (${/^[0-9]+$/.test(stare) ? `state ${stare}` : statusGpInCuvinte(stare)})` : ""}${cererea}`;
    }
    case "rambursare_refuzata":
      return `GP webpay a refuzat rambursarea${cod ? `: ${motivGpInCuvinte(cod)}` : ""}; banii nu au plecat${cererea}`;
    case "rambursare_nesigura":
      return `Răspunsul la rambursare nu a ajuns ori nu spune nimic sigur${cod ? ` (${motivGpInCuvinte(cod)})` : ""}; nu știm încă dacă banii au plecat${cererea}`;
    case "rambursare_oprita":
      return (i.cod === "deja_trimisa" ? "Rambursarea nu a mai plecat: fusese deja trimisă la bancă"
        : i.cod === "registru_blocat" ? "Rambursarea nu a plecat: altă operație a plății e în lucru ori a rămas fără răspuns"
          : "Rambursarea nu a plecat: registrul operațiilor nu a răspuns") + cererea;
    default:
      return `Rambursarea rămasă fără răspuns apare făcută la bancă (plata e întoarsă toată)${cererea}`;
  }
}

const URME_RAMBURSARE: ReadonlySet<string> = new Set([
  "rambursare", "rambursare_ceruta", "rambursare_refuzata", "rambursare_nesigura", "rambursare_oprita", "rambursare_lamurita",
]);

/** O intrare din istoricul platii, in cuvintele comerciantului. */
export function textIntrareGp(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  if (fel === "pornita") return "Plata a pornit; Edinio a pregătit formularul semnat";
  if (fel === "formular") return "Clientul a primit formularul semnat și a plecat spre pagina de plată GP webpay";
  /* Urma intoarcerii are `prin`; citirea serviciului web facuta la intoarcere are `stare`. */
  if (fel === "intoarcere" && typeof i.prin === "string") return textIntoarcere(i);
  if (URME_RAMBURSARE.has(fel)) return textRambursare(fel, i);
  if (fel === "semnat") {
    const cum = i.din === "cron" ? " (adus de client, aplicat la verificarea automată)" : ", adus de client";
    if (i.stare === "platita") return `Răspunsul semnat al GP webpay${cum}: plata a reușit`;
    const cod = codGp(i.cod);
    const de = cod ? `: ${motivGpInCuvinte(cod)}` : "";
    if (i.stare === "respinsa") return `Răspunsul semnat al GP webpay${cum}: plata a fost refuzată${de}`;
    if (i.stare === "expirata") return `Răspunsul semnat al GP webpay${cum}: plata nu a fost terminată${de}`;
    return `Răspunsul semnat al GP webpay${cum}`;
  }
  if (fel === "inchisa") {
    if (i.stare === "eroare") {
      const cod = codGp(i.cod);
      return cod ? `Închisă ca nepornită: ${motivGpInCuvinte(cod)}` : "Închisă de Edinio ca nepornită";
    }
    if (i.motiv === "fara_intoarcere") return "Închisă fără răspuns: clientul nu s-a întors, iar serviciul web GP webpay nu e pornit (nu știm dacă a plătit)";
    return "Închisă de Edinio ca neterminată";
  }
  const drum = DRUM[fel];
  if (!drum) return fel || "Eveniment";
  if (i.banca === "necunoscuta") {
    return `${drum}: GP webpay nu cunoaște plata${i.stare === "expirata" ? ", deci a fost socotită neterminată" : ""}`;
  }
  const bucati = [`${drum}: banca spune „${statusGpInCuvinte(typeof i.status === "string" ? i.status : null)}”`];
  if (i.stare === "respinsa") {
    const motiv = motivGpInCuvinte(codGp(i.cod) || null);
    if (motiv) bucati.push(`motivul: ${motiv}`);
  }
  if (i.stare === "expirata") bucati.push("plata a fost socotită neterminată");
  if (i.intors === "nimic") bucati.push("nimic întors");
  else if (i.intors === "tot") bucati.push("întoarsă toată");
  else if (i.intors === "nestiut") bucati.push("încasată ori întoarsă în parte, nu știm cât");
  return bucati.join(", ");
}

/** Cate intrari de istoric arata caseta, cele mai noi intai. */
const ISTORIC_ARATAT = 12;

type Legatura = "a_comenzii" | "in_plus" | "marcata_altfel" | "nelegata" | "bani_intorsi" | "se_leaga" | "de_incasat" | "fara";

/** Cum sta plata fata de comanda, din ce ar hotari regula acum. */
function legatura(d: DecizieBaniGp): { fel: Legatura; motiv: MotivSemnalGp | null } {
  switch (d.fel) {
    case "deja_platita": return { fel: "a_comenzii", motiv: null };
    case "marcheaza_platita": return { fel: "se_leaga", motiv: null };
    case "asteapta_incasarea": return { fel: "de_incasat", motiv: null };
    case "bani_intorsi": return { fel: "bani_intorsi", motiv: null };
    case "semnaleaza":
      if (d.motiv === "plata_dubla") return { fel: "in_plus", motiv: d.motiv };
      if (d.motiv === "platita_altfel") return { fel: "marcata_altfel", motiv: d.motiv };
      return { fel: "nelegata", motiv: d.motiv };
    default: return { fel: "fara", motiv: null };
  }
}

/** De ce nu mai poate Edinio intreba banca, si ce poate face omul ca sa poata din nou (gol: nimic, e alt cont). */
function deCeNuPoateIntreba(piedica: Exclude<PiedicaIntrebareGp, null>): { deCe: string; repara: string } {
  switch (piedica) {
    case "chei_refuzate":
      return { deCe: "GP webpay a respins cheile salvate", repara: `scrie din nou cheia privată și parola ei în ${LA_INTEGRARE}` };
    case "cheie_necitita":
      return { deCe: "cheia privată salvată nu se mai poate citi", repara: `scrie din nou cheia privată și parola ei în ${LA_INTEGRARE}` };
    case "fara_serviciu":
      return {
        deCe: "serviciul web GP webpay nu e pornit pentru contul tău",
        repara: `cere băncii să-l pornească, apoi apasă „${BUTON_VERIFICA_LEGATURA_GPWEBPAY}” în ${LA_INTEGRARE}`,
      };
    case "deconectat":
      return { deCe: `${NUME_GPWEBPAY} nu mai e conectat la magazin`, repara: `reconectează contul cu care a pornit plata, din ${LA_INTEGRARE}` };
    default:
      return { deCe: "plata a pornit cu alt număr de comerciant ori în alt mediu (test ori real) decât cele salvate acum", repara: "" };
  }
}

/**
 * Plata, asa cum o arata caseta.
 *
 * ═══ CE SE VEDE, PE STARI ═══
 *
 *   creata / trimisa / in_curs     plata e in drum; se poate intreba banca (cu serviciul web)
 *   trimisa cu „reusit” semnat     clientul s-a intors cu raspunsul semnat; se asteapta banii la serviciul web
 *   respinsa / expirata / eroare   fara bani; motivul bancii ori al nostru
 *   expirata fara intoarcere       fara serviciu web, clientul nu s-a intors: NU STIM daca a platit
 *   preautorizata                  banii sunt BLOCATI: de incasat din portal (ori de eliberat)
 *   platita, a comenzii            a platit comanda; ce s-a intors din ea (ori „in parte”) se spune
 *   platita, nelegata              comanda neatinsa: motivul si ce e de facut
 *   platita, in plus               comanda e platita prin alta plata GP webpay: de intors
 *   platita, comanda marcata altfel  poate fi a comenzii, ori in plus: omul stie
 *   platita, numar contestat       banii pot fi ai altei vanzari: de verificat in portal, nimic de intors de aici
 *
 * ⚠ „IN PLUS” NUMAI CAND SE STIE (regula 2 din `hotarasteBaniiGp`): pe o comanda marcata platita de mana, plata asta
 * poate fi chiar plata ei.
 *
 * ⚠ „INTOARSA INTEGRAL” BATE ORICE (lectia de la PayU si Viva, 05.12.2026): o plata ai carei bani s-au intors toti nu
 * mai cere nimic. Socoteala e `intoarsaToata` (`stari.ts`), aceeasi pe server.
 *
 * ⚠ „RAMBURSEAZA” NUMAI CAND ARE SENS SI SE POATE (aceleasi conditii ca `ramburseazaPlataGp`): plata e incasata, nu e
 * a comenzii (aceea are butonul ei in caseta „Plată”), nu se leaga chiar acum de comanda, nu are numarul contestat, nu
 * e „in parte”, nu s-a intors nimic din ea, serviciul web se poate intreba (actiunea il intreaba intai) si nicio
 * rambursare de dinainte nu a ramas fara raspuns.
 *
 * `piedica`: de ce nu se poate intreba banca despre plata asta acum (`null` = se poate). Cu o piedica, caseta o spune
 * in loc sa arate un buton care nu merge, si nu pomeneste butoanele in indrumari.
 *
 * `rambursariFaraRaspuns`: cate rambursari pornite din Edinio n-au soarta scrisa in istoric (`rambursariNeincheiateGp`
 * din `server.ts`, socotite de apelant: modulul asta nu importa nimic de pe server).
 */
export function plataGpPentruPanou(
  p: RandPentruPanouGp,
  comanda: ComandaPentruBaniGp,
  piedica: PiedicaIntrebareGp,
  rambursariFaraRaspuns = 0,
): PlataGpPanou {
  const sePoateIntreba = piedica === null;
  const stare = esteStareGp(p.stare) ? p.stare : null;
  const sumaBani = Number(p.suma_bani);
  const numar = String(p.numar);
  const unde = dupaNumar(numar);
  const intrata = stare === "platita";
  const blocata = stare === "preautorizata";
  const numarContestat = p.numar_contestat === true;
  /* Numai o plata intrata poate avea bani intorsi (o pre-autorizare se elibereaza, nu se rambureaza). */
  const intorsGp: IntorsGp = intrata ? intorsDin(p) : "nimic";
  const intors = intorsGp === "nimic" ? 0 : intorsGp === "tot" ? sumaBani : null;
  const partiala = intrata && statusIntregGp(p.status_banca) === "PARTIAL_PAYMENT";
  const intoarsaIntegral = intoarsaToata(p);

  const d: DecizieBaniGp = (intrata || blocata) && stare
    ? hotarasteBaniiGp({
      stare,
      idPlata: p.id,
      sumaCerutaBani: sumaBani,
      intors: intorsGp,
      partiala,
      numarContestat,
      comanda,
    })
    : { fel: "nimic" };
  const l = intrata || blocata ? legatura(d) : { fel: "fara" as Legatura, motiv: null };

  const comandaPlatita = comanda?.payment_status === "paid" || comanda?.payment_status === "refunded";
  /*
   * ⚠ PLATA PURTATA DE COMANDA E A EI, orice ar spune regula (regula se opreste la numarul contestat inaintea oricarei
   * intrebari despre comanda): altfel plata comenzii ar aparea „nelegata”.
   */
  const aComenzii = l.fel === "a_comenzii" || (intrata && comandaPlatita && comanda?.gpwebpay_order_id === p.id);
  const deHotarat = !aComenzii && !intoarsaIntegral;
  const inPlus = l.fel === "in_plus" && deHotarat;
  const marcataAltfel = l.fel === "marcata_altfel" && deHotarat;
  const nelegata = (l.fel === "nelegata" || l.fel === "bani_intorsi") && deHotarat;
  const inVerificare = l.fel === "se_leaga";
  const deIncasat = l.fel === "de_incasat";
  const succesFaraBani = !intrata && !blocata && p.semnal === "succes_fara_bani";
  const incasareNeconfirmata = intrata && !intoarsaIntegral && p.semnal === SEMNAL_INCASARE_NECONFIRMATA_GP;
  const faraIntoarcere = stare === "expirata" && p.motiv === MOTIV_FARA_INTOARCERE;
  /* Clientul s-a intors cu „reusit” semnat, iar serviciul web nu arata inca banii (se asteapta; dupa un sfert de ora, alarma). */
  const succesSemnat = (stare === "trimisa" || stare === "in_curs") && !!p.succes_semnat_la && !succesFaraBani;

  const deRambursatBani = intrata && intorsGp === "nimic" && Number.isFinite(sumaBani) ? sumaBani : 0;
  const poateRambursa = intrata && !aComenzii && !inVerificare && !intoarsaIntegral && !numarContestat && !partiala
    && sePoateIntreba && !!p.trimisa_la && rambursariFaraRaspuns === 0 && deRambursatBani > 0;

  const catSAIntors = !intrata || intorsGp === "nimic" || intorsGp === "tot" ? ""
    : partiala
      ? "GP webpay arată plata încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât"
      : "Din plată s-au întors bani, dar banca nu ne-a spus câți";
  /* Ce s-a intors deja din ea se spune intai: omul are de intors doar restul. */
  const dejaIntors = catSAIntors ? `${catSAIntors}. ` : "";
  /* Cum se intoarce plata asta, cu butonul pe care omul il vede chiar sub text. */
  const intoarceO = poateRambursa
    ? `cu „${inPlus ? BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY : BUTON_RAMBURSEAZA_GPWEBPAY}”, mai jos, ori din ${PORTAL_GPWEBPAY}`
    : unde;
  const nu = piedica === null ? null : deCeNuPoateIntreba(piedica);
  /*
   * „Verifică la bancă” se arata (si se pomeneste in texte) numai pentru o plata pe care banca o poate lamuri acum: o
   * plata nepornita n-a ajuns la GP webpay; una intoarsa toata nu mai are ce afla.
   */
  const poateVerifica = sePoateIntreba && !!p.trimisa_la && !!stare && stare !== "eroare" && stare !== "creata" && !intoarsaIntegral;
  /* „Caut-o in portal”, la contul potrivit. */
  const cautaO = `caut-o în ${PORTAL_GPWEBPAY}${piedica === "alte_date" ? ", la contul cu care a pornit" : ""}, după Order number ${numar}`;
  /*
   * „Clientul poate plati comanda din nou” numai cand pornirea chiar ar primi-o (aceleasi reguli ca `pornestePlataGp`):
   * comanda exista, are aleasa plata prin BCR GP webpay si nu e platita, anulata ori rambursata.
   */
  const comandaSePoatePlati = !!comanda && comanda.payment_method === "gpwebpay" && !comandaPlatita
    && comanda.status !== "cancelled" && comanda.status !== "refunded";
  const CONTESTAT = `La pornire, GP webpay a spus că numărul acestei plăți fusese deja folosit (PRCODE 14), deci banii arătați pentru el pot fi ai altei vânzări (alt program legat de același cont GP webpay).`;

  let eticheta: string;
  let ton: TonPlataGp;
  let indrumare: string | null = null;

  if (!stare) {
    eticheta = p.stare;
    ton = "neutru";
  } else if (!intrata && !blocata) {
    /* Anulata la banca (o pre-autorizare eliberata) nu e un refuz: vezi `ETICHETA_ANULATA_LA_BANCA_GP`. */
    eticheta = stare === "respinsa" && text(p.cod_refuz, 40) === MOTIV_ANULATA_LA_BANCA_GP
      ? ETICHETA_ANULATA_LA_BANCA_GP
      : ETICHETA_STARE_GP[stare];
    ton = stare === "respinsa" || stare === "eroare" ? "rau" : stare === "expirata" ? "neutru" : "asteptare";
    if (succesFaraBani) {
      ton = "rau";
      indrumare = `GP webpay i-a trimis clientului un răspuns semnat că plata a reușit, dar serviciul web nu arată niciun ban luat pentru ea. `
        + `Verific-o ${unde}, înainte să-i ceri clientului să plătească din nou; `
        + (poateVerifica ? `dacă e încasată, apasă ${VERIFICA}.` : `dacă e încasată, ${DE_MANA}.`);
    } else if (succesSemnat) {
      eticheta = "Reușită, se confirmă la bancă";
      ton = "lucru";
      indrumare = "GP webpay i-a trimis clientului un răspuns semnat că plata a reușit. Edinio așteaptă ca banca să arate banii, apoi marchează comanda plătită singur."
        + (poateVerifica ? ` Cu ${VERIFICA} afli pe loc.` : "");
    } else if (faraIntoarcere) {
      eticheta = "Nelămurită: clientul nu s-a întors";
      ton = "asteptare";
      indrumare = poateVerifica
        ? `Clientul a primit pagina de plată, dar nu s-a întors în magazin. Serviciul web GP webpay e acum pornit: apasă ${VERIFICA} ca să afli ce s-a ales de ea.`
        : `Clientul a primit pagina de plată, dar nu s-a întors în magazin, iar Edinio nu poate întreba banca${nu ? ` (${nu.deCe})` : ""}, deci nu știm dacă a plătit. `
          + `Caut-o ${unde}: dacă e încasată, ${DE_MANA}.`;
    } else if ((stare === "trimisa" || stare === "in_curs") && nu) {
      indrumare = piedica === "fara_serviciu"
        ? `Serviciul web GP webpay nu e pornit pentru contul tău, deci aflăm ce s-a ales de plată numai dacă clientul se întoarce în magazin. `
          + `Dacă nu se întoarce, caut-o ${unde}; dacă e încasată, ${DE_MANA}.`
        : `Edinio nu mai poate verifica plata: ${nu.deCe}. `
          + (nu.repara ? `Ca verificarea să se reia, ${nu.repara}; până atunci, ${cautaO}` : mare(cautaO))
          + `; dacă e încasată, ${DE_MANA}.`;
    }
  } else if (blocata) {
    ton = "asteptare";
    if (l.fel === "nelegata" && l.motiv === "numar_contestat") {
      eticheta = "Pre-autorizată, de verificat";
      ton = "rau";
      indrumare = `${CONTESTAT} Edinio nu o leagă de comandă. Verific-o ${unde}: dacă e plata acestei comenzi, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY} și ${DE_MANA}; `
        + "dacă e a altei vânzări, n-o atinge.";
    } else if (deIncasat) {
      eticheta = "Pre-autorizată, de încasat";
      indrumare = `Banii sunt blocați pe cardul clientului, nu încasați (pre-autorizare). Ca să-i primești, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}; `
        + `altfel eliberează-i ${CUM_SE_ELIBEREAZA_GPWEBPAY}. `
        + (poateVerifica
          ? `După încasare, comanda se marchează plătită singură; cu ${VERIFICA} afli pe loc.`
          : nu
            ? `După încasare, ${DE_MANA}: Edinio nu poate întreba banca (${nu.deCe}).${nu.repara ? ` Ca să poată, ${nu.repara}.` : ""}`
            : `După încasare, ${DE_MANA}.`);
    } else if (l.fel === "in_plus") {
      eticheta = "Pre-autorizare în plus";
      ton = "rau";
      indrumare = `Comanda e plătită prin altă plată ${NUME_GPWEBPAY}, iar plata aceasta ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_GPWEBPAY}.`;
    } else if (l.fel === "marcata_altfel") {
      eticheta = "Pre-autorizată, comandă marcată fără ea";
      ton = "info";
      indrumare = `Comanda e marcată plătită fără legătură cu plata aceasta, care ține bani blocați pe cardul clientului. `
        + `Dacă e plata comenzii, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}; dacă e în plus, eliberează banii ${CUM_SE_ELIBEREAZA_GPWEBPAY}.`;
    } else if (l.fel === "nelegata") {
      eticheta = "Pre-autorizată, nelegată de comandă";
      indrumare = l.motiv === "comanda_anulata"
        ? `Comanda e anulată, iar plata ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_GPWEBPAY}. `
          + `Dacă totuși trimiți comanda, reactiveaz-o și încasează plata ${CUM_SE_INCASEAZA_GPWEBPAY}.`
        : l.motiv === "comanda_stearsa"
          ? `Comanda a fost ștearsă, iar plata ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_GPWEBPAY}.`
          : `Lămurește cu clientul (${ETICHETA_MOTIV_GP[l.motiv ?? "alta_metoda"]}). Dacă păstrezi plata, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY} și ${DE_MANA}; `
            + `altfel eliberează banii ${CUM_SE_ELIBEREAZA_GPWEBPAY}.`;
    } else {
      eticheta = ETICHETA_STARE_GP.preautorizata;
    }
  } else if (aComenzii) {
    if (intoarsaIntegral) {
      eticheta = "Plătită, apoi întoarsă integral";
      ton = "neutru";
      indrumare = comanda?.payment_status === "refunded"
        ? "Toți banii plății s-au întors la client, iar comanda e trecută la „Rambursată”."
        : "Toți banii plății s-au întors la client, dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei.";
    } else if (intors === null) {
      eticheta = partiala ? "Plătită, încasată ori întoarsă în parte" : "Plătită, cu bani întorși";
      ton = "asteptare";
      indrumare = `${catSAIntors}. Comanda rămâne plătită. `
        + (poateVerifica
          ? `Edinio întreabă banca din nou, singur; când s-au întors toți banii, comanda trece singură la „Rambursată”. Dacă vrei să întorci și restul, întoarce-l ${unde}.`
          : `Verifică plata ${unde}: dacă s-au întors toți banii, schimbă tu starea plății comenzii în „Rambursată”.`);
    } else if (incasareNeconfirmata) {
      eticheta = "Plătită, neconfirmată la bancă";
      ton = "rau";
      indrumare = "Comanda e marcată plătită prin plata aceasta, dar la ultima verificare banca nu o arăta încasată: banii sunt doar blocați "
        + `pe cardul clientului (pre-autorizare) ori nu au fost luați. Verific-o ${unde}, înainte să trimiți comanda. `
        + `Dacă e pre-autorizată, încaseaz-o ${CUM_SE_INCASEAZA_GPWEBPAY}; dacă nu e încasată deloc, schimbă starea plății comenzii în „Neplătită”.`
        + (poateVerifica ? ` După încasare, cu ${VERIFICA} afli pe loc.` : "");
    } else {
      eticheta = "Plătită";
      ton = "bun";
    }
  } else if (intoarsaIntegral) {
    eticheta = "Întoarsă integral";
    ton = "neutru";
    indrumare = comandaSePoatePlati
      ? "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea; clientul poate plăti comanda din nou."
      : "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.";
  } else if (l.fel === "nelegata" && l.motiv === "numar_contestat") {
    eticheta = "Plătită, de verificat";
    ton = "rau";
    indrumare = `${dejaIntors}${CONTESTAT} Edinio nu o leagă de comandă și nu o rambursează. Verific-o ${unde}: dacă e plata acestei comenzi, ${DE_MANA}; `
      + "dacă e a altei vânzări, n-o atinge.";
  } else if (inPlus) {
    eticheta = "Plată în plus";
    ton = "rau";
    indrumare = intors === 0
      ? `Comanda e plătită prin altă plată ${NUME_GPWEBPAY}, deci banii acestei plăți sunt în plus: întoarce-i ${intoarceO}.`
      : `${catSAIntors}. Plata e în plus (comanda e plătită prin altă plată ${NUME_GPWEBPAY}): întoarce ce a rămas ${unde}.`;
  } else if (marcataAltfel) {
    eticheta = "Plătită, comandă marcată fără ea";
    ton = "info";
    indrumare = `${dejaIntors}Comanda e marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
      + `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut; dacă clientul a plătit și altfel, plata e în plus: întoarce-o ${intoarceO}.`;
  } else if (inVerificare) {
    eticheta = "Plătită, se leagă de comandă";
    ton = "lucru";
    indrumare = poateVerifica
      ? `GP webpay a încasat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva minute; o poți porni și tu, cu ${VERIFICA}.`
      : `GP webpay a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu poate întreba banca${nu ? `: ${nu.deCe}` : ""}. `
        + (nu?.repara
          ? `${mare(nu.repara)} (legarea se reia apoi singură), ori verifică plata ${unde} și ${DE_MANA}.`
          : `Verifică plata ${unde} și ${DE_MANA}.`);
  } else if (l.fel === "bani_intorsi") {
    eticheta = "Plătită, cu bani întorși";
    ton = "asteptare";
    indrumare = `${catSAIntors || "Din plată s-au întors bani"}, deci Edinio nu o mai leagă singur de comandă. `
      + `Verific-o ${unde}: dacă a rămas încasată și o păstrezi ca plată a comenzii, ${DE_MANA}; altfel întoarce restul din ${PORTAL_GPWEBPAY}.`;
  } else if (nelegata) {
    eticheta = "Plătită, nelegată de comandă";
    ton = "asteptare";
    const total = Number(comanda?.total);
    switch (l.motiv) {
      case "comanda_anulata":
        indrumare = `Comanda e anulată, deci nu a fost marcată plătită. Întoarce plata ${intoarceO}. Dacă totuși trimiți comanda, reactiveaz-o și `
          + (poateVerifica ? `apasă ${VERIFICA}, ca plata să se lege de ea.` : `${DE_MANA}.`);
        break;
      case "comanda_stearsa":
        indrumare = `Comanda a fost ștearsă din Edinio. Întoarce plata ${intoarceO}.`;
        break;
      case "alta_metoda":
        indrumare = `Metoda de plată a comenzii a fost schimbată după pornirea plății. Lămurește cu clientul cum plătește: dacă rămâne la plata aceasta, ${DE_MANA}; `
          + `dacă e în plus, întoarce-o ${intoarceO}.`;
        break;
      case "suma_diferita":
        indrumare = `Plata e de ${lei(sumaBani)}, iar comanda are acum ${Number.isFinite(total) ? formatPrice(total) : "alt total"} (a fost modificată după pornirea plății). `
          + `Lămurește diferența cu clientul: dacă păstrezi plata, ${DE_MANA}; altfel întoarce-o ${intoarceO}.`;
        break;
      case "plata_partiala":
        /* „In parte” se spune o singura data: `catSAIntors` nu mai intra si in fata. */
        indrumare = `GP webpay arată plata încasată ori rambursată doar în parte (PARTIAL_PAYMENT) și nu spune cât, deci comanda nu a fost marcată plătită. `
          + `Verific-o ${unde}: dacă suma încasată e cea bună, ${DE_MANA}; altfel lămurește diferența cu clientul și întoarce restul din ${PORTAL_GPWEBPAY}.`;
        break;
      default:
        indrumare = `Verifică plata ${unde}.`;
    }
    if (l.motiv !== "plata_partiala") indrumare = dejaIntors + indrumare;
  } else {
    eticheta = ETICHETA_STARE_GP.platita;
    ton = "neutru";
  }

  /* O rambursare ramasa fara raspuns se spune inaintea oricarei alte indrumari: pana se lamureste, nu se porneste alta. */
  if (intrata && rambursariFaraRaspuns > 0) {
    const cate = rambursariFaraRaspuns === 1 ? "O rambursare pornită din Edinio a rămas" : `${rambursariFaraRaspuns} rambursări pornite din Edinio au rămas`;
    const lamurire = !poateVerifica
      ? `Verifică plata ${unde}, înainte să încerci din nou.`
      : `Edinio ${rambursariFaraRaspuns === 1 ? "o" : "le"} lămurește singur, întrebând banca; până atunci nu porni alta.`;
    indrumare = `${cate} fără răspuns de la bancă: nu știm încă dacă banii au plecat. ${lamurire}${indrumare ? ` ${indrumare}` : ""}`;
  }

  /* Motivul bancii (la refuz) ori al nostru (neterminata, nepornita). */
  let detaliu: string | null = null;
  if (stare === "respinsa") detaliu = motivGpInCuvinte(codGp(text(p.cod_refuz, 40)) || null) || null;
  else if ((stare === "expirata" && !faraIntoarcere) || stare === "eroare") detaliu = text(p.motiv, 300) || null;

  const motivScurt: keyof typeof ETICHETA_MOTIV_GP | null = l.fel === "bani_intorsi" ? "bani_intorsi" : l.motiv;
  const nelegataDeComanda = !aComenzii && !intoarsaIntegral
    && (intrata ? l.fel !== "se_leaga" && l.fel !== "fara" : blocata && l.fel !== "de_incasat" && l.fel !== "fara");

  const istoric = (Array.isArray(p.istoric) ? (p.istoric as unknown[]) : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && !Array.isArray(i) && typeof (i as Record<string, unknown>).la === "string")
    .map((i) => ({ la: String(i.la), text: textIntrareGp(i) }))
    .reverse()
    .slice(0, ISTORIC_ARATAT);

  return {
    id: p.id,
    numar,
    stare: p.stare,
    eticheta,
    ton,
    sumaBani,
    mediu: p.mediu === "test" ? "test" : "live",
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
    partiala,
    numarContestat: (intrata || blocata) && numarContestat,
    rambursariFaraRaspuns: intrata ? rambursariFaraRaspuns : 0,
    succesFaraBani,
    incasareNeconfirmata,
    faraIntoarcere,
    motiv: nelegataDeComanda && motivScurt ? ETICHETA_MOTIV_GP[motivScurt] : null,
    detaliu,
    indrumare,
    poateVerifica,
    poateRambursa,
    deRambursatBani,
    istoric,
  };
}

/**
 * Ce a iesit dintr-o intrebare pusa bancii, cat ii trebuie textului de mai jos. Are forma lui `RezultatIntrebare`
 * (`server.ts`), scrisa aici ca modulul sa ramana pur.
 */
export type RaspunsIntrebareGp =
  | {
    fel: "aplicata";
    stare: string;
    decizie: DecizieBaniGp["fel"];
    /** Ce stim ca s-a intors din plata, dupa intrebare. */
    intors: IntorsGp;
    /** Intrebarea asta a schimbat ce stim despre banii intorsi. */
    intorsSchimbat: boolean;
  }
  | { fel: "nelamurita" }
  | { fel: "refuz"; deChei: boolean }
  /** `cod` = GPE a raspuns, semnat, cu o eroare pe care n-o putem folosi (`GP_<PRCODE>_<SRCODE>`). */
  | { fel: "reincearca"; cod?: string }
  /**
   * Apelantul (`verificaPlataGpDinPanou`) opreste inainte fiecare piedica a casetei si spune singur serviciul web
   * oprit chiar acum (PRCODE 25); aici ajunge numai o pereche de chei care nu se poate deschide (`cheileDeschiseGp`).
   */
  | { fel: "sarita" };

/**
 * Ce i se spune omului dupa „Verifică la bancă”. `lamurit: false` = intrebarea n-a aflat nimic despre plata.
 *
 * ⚠ SPUNE NUMAI CE S-A INTAMPLAT ACUM, pe scurt: ce are omul de facut scrie caseta, care se reciteste dupa apasare
 * (`plataGpPentruPanou`, pe aceeasi regula). Doua texte lungi despre acelasi lucru ajung sa se contrazica.
 *
 * ⚠ „Comanda a fost marcata platita” se spune numai cand marcarea chiar s-a facut la intrebarea asta
 * (`marcheaza_platita` se intoarce abia dupa ce `finalizeazaPlataComenzii` a reusit).
 */
export function mesajDupaVerificareGp(r: RaspunsIntrebareGp, numar: string | number): { lamurit: boolean; mesaj: string } {
  const unde = dupaNumar(String(numar));
  if (r.fel === "nelamurita") {
    return {
      lamurit: false,
      mesaj: `Răspunsul GP webpay despre plată nu ajunge pentru o hotărâre. Nu am schimbat nimic; verifică plata ${unde}.`,
    };
  }
  if (r.fel === "refuz") {
    return {
      lamurit: false,
      mesaj: r.deChei
        ? `GP webpay a respins cheile salvate. Ca să nu mai trimitem cereri semnate cu ele, plățile prin ${NUME_GPWEBPAY} se opresc până scrii din nou cheia privată și parola ei în ${LA_INTEGRARE}.`
        : `GP webpay a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o ${unde}.`,
    };
  }
  if (r.fel === "reincearca") {
    /* Un cod de alta forma nu ajunge in mesaj. */
    const cod = typeof r.cod === "string" && /^GP_\d{1,6}_\d{1,6}$/.test(r.cod) ? r.cod : null;
    return {
      lamurit: false,
      mesaj: cod
        ? `GP webpay a răspuns cu o eroare: ${motivGpInCuvinte(cod)}. Nu am schimbat nimic; încearcă din nou peste câteva minute.`
        : "GP webpay nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute.",
    };
  }
  if (r.fel === "sarita") {
    return {
      lamurit: false,
      mesaj: "Cheia privată salvată nu se poate deschide cu parola ei, ori certificatul GP webpay salvat nu se poate citi, deci nu putem întreba banca. "
        + `Scrie din nou cheia privată, parola ei și certificatul în ${LA_INTEGRARE}, apoi salvează.`,
    };
  }

  let mesaj: string;
  if (r.stare === "platita") {
    if (r.decizie === "marcheaza_platita") {
      mesaj = "GP webpay: plata e încasată. Comanda a fost marcată plătită.";
    } else if (r.intors === "tot") {
      /* Banii intorsi bat orice alta veste: ce urmeaza scrie caseta. */
      mesaj = r.intorsSchimbat
        ? "GP webpay: toți banii plății s-au întors la client (am aflat acum). Vezi mai jos ce urmează."
        : "GP webpay: nimic nou. Toți banii plății s-au întors la client, cum știam deja.";
    } else if (r.intors === "nestiut") {
      mesaj = r.intorsSchimbat
        ? "GP webpay: plata e încasată ori rambursată doar în parte (am aflat acum). Vezi mai jos ce ai de făcut."
        : "GP webpay: nimic nou. Plata e încasată ori rambursată doar în parte, cum știam deja; vezi mai jos.";
    } else if (r.intorsSchimbat) {
      /* Nimic intors, dupa ce stiam ca e „in parte”: banca arata iar plata incasata intreaga. */
      mesaj = "GP webpay arată acum plata încasată întreagă, fără bani întorși.";
    } else if (r.decizie === "deja_platita") {
      mesaj = "GP webpay: plata e încasată și e plata acestei comenzi.";
    } else if (r.decizie === "semnaleaza") {
      mesaj = "GP webpay: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.";
    } else {
      mesaj = "GP webpay: plata e încasată.";
    }
  } else if (r.stare === "preautorizata") {
    mesaj = r.decizie === "semnaleaza"
      ? "GP webpay: banii sunt blocați pe cardul clientului (pre-autorizare), dar plata nu se potrivește cu comanda. Vezi mai jos de ce."
      : "GP webpay: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.";
  } else if (r.stare === "trimisa") {
    mesaj = "GP webpay: clientul nu a plătit încă.";
  } else if (r.stare === "in_curs") {
    mesaj = "GP webpay: clientul e în mijlocul plății (de pildă la autentificarea 3-D Secure); plata nu e încheiată.";
  } else if (r.stare === "respinsa") {
    mesaj = "GP webpay: plata e închisă fără bani luați (refuzată ori anulată la bancă); motivul e mai jos.";
  } else if (r.stare === "expirata") {
    mesaj = "GP webpay: plata nu a fost terminată. Nu s-au luat bani.";
  } else {
    mesaj = "GP webpay a răspuns; starea plății e cea de mai jos.";
  }
  return { lamurit: true, mesaj };
}

/** Un avertisment de deasupra casetei: titlul si ce are omul de facut. */
export type AvertismentGp = { titlu: string; text: string };

/**
 * Avertismentele de deasupra casetei: ce striga, pe scurt, cand comanda are plati care cer o hotarare.
 *
 * Regula sta aici (pura, deci probata), nu in componenta, fiindca textul trebuie sa spuna ADEVARUL despre CATE plati
 * sunt si despre STAREA comenzii (lectia de la LibraPay, 06.12.2026).
 *
 * ⚠⚠ PLATILE CU NUMARUL CONTESTAT NU SE NUMARA PRINTRE ALE CLIENTULUI: banii lor pot fi ai altei vanzari. „Clientul a
 * platit de doua ori; intoarce-o pe cealalta” ar trimite banii altcuiva. Au avertismentul lor, care cere verificarea.
 *
 * Ordinea: intai banii de intors (platile in plus, cele de hotarat), apoi numerele contestate, apoi ce nu se stie
 * despre bani (rambursari fara raspuns, „reusit” fara bani, plata comenzii neconfirmata la banca, clientul neintors),
 * apoi banii blocati.
 *
 * ⚠ UN BUTON SE POMENESTE NUMAI CAND E PE ECRAN, la toate platile despre care vorbeste avertismentul.
 */
export function avertismenteGp(plati: readonly PlataGpPanou[]): AvertismentGp[] {
  const ale = plati.filter((p) => !p.numarContestat);
  const incasate = ale.filter((p) => !p.blocata);
  const inPlus = incasate.filter((p) => p.inPlus);
  const deHotarat = incasate.filter((p) => p.nelegata);
  const peMarcata = incasate.filter((p) => p.marcataAltfel);
  const contestate = plati.filter((p) => p.numarContestat && !p.aComenzii && !p.intoarsaIntegral).length;
  const faraRaspuns = plati.reduce((n, p) => n + p.rambursariFaraRaspuns, 0);
  const succesFaraBani = plati.filter((p) => p.succesFaraBani).length;
  /* Numai plata comenzii: celelalte (in plus, nelegate) au deja, mai sus, avertismentul care cere verificarea. */
  const neconfirmata = plati.some((p) => p.incasareNeconfirmata && p.aComenzii);
  const faraIntoarcere = plati.filter((p) => p.faraIntoarcere).length;
  const blocate = ale.filter((p) => p.blocata);
  const deIncasat = blocate.filter((p) => p.deIncasat).length;
  const blocateNelegate = blocate.filter((p) => p.inPlus || p.marcataAltfel || p.nelegata).length;
  /* Cum se intorc platile unui avertisment: cu butonul din caseta, cand il are fiecare dintre ele; altfel din portal. */
  const cum = (lista: readonly PlataGpPanou[], buton: string) => (lista.every((p) => p.poateRambursa)
    ? `cu „${buton}”, mai jos, ori din ${PORTAL_GPWEBPAY}`
    : `din ${PORTAL_GPWEBPAY}, după Order number (scris la fiecare plată, mai jos)`);
  const intoarceRestul = (lista: readonly PlataGpPanou[]) =>
    `Cel mult una poate fi a comenzii; pe celelalte întoarce-le ${cum(lista, BUTON_RAMBURSEAZA_GPWEBPAY)}.`;
  const a: AvertismentGp[] = [];
  if (inPlus.length > 0) {
    a.push({
      titlu: "Clientul a plătit de mai multe ori",
      text: `${inPlus.length === 1 ? "O plată e" : `${inPlus.length} plăți sunt`} în plus față de plata care a plătit comanda. `
        + `${inPlus.length === 1 ? "Întoarce-o" : "Întoarce-le"} ${cum(inPlus, BUTON_RAMBURSEAZA_IN_PLUS_GPWEBPAY)}.`,
    });
  }
  if (deHotarat.length === 1) {
    a.push({
      titlu: `${NUME_GPWEBPAY} a încasat o plată nelegată de comandă`,
      text: "Banii au intrat, dar Edinio nu a legat plata de comandă. Motivul și ce e de făcut sunt scrise mai jos, la plată, și în notificarea primită.",
    });
  } else if (deHotarat.length > 1) {
    a.push({
      titlu: `${NUME_GPWEBPAY} a încasat ${deHotarat.length} plăți nelegate de comandă`,
      text: `Clientul a plătit de ${deHotarat.length} ori, iar Edinio nu a legat plățile de comandă. ${intoarceRestul(deHotarat)} `
        + "Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.",
    });
  }
  if (peMarcata.length > 1) {
    a.push({
      titlu: `Comanda are mai multe plăți ${NUME_GPWEBPAY} încasate`,
      text: `Comanda e marcată plătită, dar ${peMarcata.length} plăți ${NUME_GPWEBPAY} încasate au rămas nelegate de ea. ${intoarceRestul(peMarcata)}`,
    });
  }
  if (contestate > 0) {
    a.push({
      titlu: contestate === 1 ? "O plată trebuie verificată în portal" : `${contestate} plăți trebuie verificate în portal`,
      text: `La pornire, GP webpay a spus că numărul ${contestate === 1 ? "plății fusese" : "acestor plăți fusese"} deja folosit, iar acum arată bani pentru ${contestate === 1 ? "el" : "ele"}. `
        + `Pot fi ai altei vânzări (alt program legat de același cont GP webpay): verifică în ${PORTAL_GPWEBPAY}, după Order number, `
        + "înainte să marchezi comanda plătită ori să întorci ceva.",
    });
  }
  if (faraRaspuns > 0) {
    a.push({
      titlu: faraRaspuns === 1 ? "O rambursare a rămas fără răspuns de la bancă" : `${faraRaspuns} rambursări au rămas fără răspuns de la bancă`,
      text: `Nu știm încă dacă banii au plecat. Verifică în ${PORTAL_GPWEBPAY}, după Order number, înainte să pornești altă rambursare; `
        + `Edinio ${faraRaspuns === 1 ? "o" : "le"} lămurește și singur, cât poate întreba banca.`,
    });
  }
  if (succesFaraBani > 0) {
    a.push({
      titlu: "GP webpay a semnat „reușit”, dar banca nu arată bani",
      text: (succesFaraBani === 1
        ? "Clientul a primit răspunsul semnat că plata a reușit, dar serviciul web GP webpay nu arată niciun ban luat pentru ea. "
        : `Clientul a primit răspunsul semnat că ${succesFaraBani} plăți au reușit, dar serviciul web GP webpay nu arată niciun ban luat pentru ele. `)
        + `Verifică în ${PORTAL_GPWEBPAY}, după Order number, înainte să-i ceri clientului să plătească din nou.`,
    });
  }
  if (neconfirmata) {
    a.push({
      titlu: "Comanda e marcată plătită, dar banca nu arată banii încasați",
      text: "La ultima verificare, banca arăta plata comenzii doar pre-autorizată (bani blocați) ori neîncasată. "
        + `Verifică în ${PORTAL_GPWEBPAY}, după Order number, înainte să trimiți comanda; ce e de făcut e scris mai jos, la plată.`,
    });
  }
  if (faraIntoarcere > 0) {
    a.push({
      titlu: faraIntoarcere === 1 ? "Nu știm dacă o plată a fost făcută" : `Nu știm dacă ${faraIntoarcere} plăți au fost făcute`,
      text: `Clientul a primit pagina de plată, dar nu s-a întors în magazin, iar Edinio nu poate întreba banca. `
        + `Verifică în ${PORTAL_GPWEBPAY}, după Order number (scris mai jos), dacă banii au intrat; dacă da, marchează comanda plătită de mână.`,
    });
  }
  if (deIncasat > 0) {
    a.push({
      titlu: deIncasat === 1 ? "O plată e pre-autorizată: banii nu sunt încă încasați" : `${deIncasat} plăți sunt pre-autorizate: banii nu sunt încă încasați`,
      text: `GP webpay a blocat banii pe cardul clientului, dar nu i-a încasat. ${deIncasat === 1 ? "Încaseaz-o" : "Încasează una"} ${CUM_SE_INCASEAZA_GPWEBPAY}; `
        + `neîncasați, banii se deblochează, iar comanda rămâne neplătită.${deIncasat > 1 ? ` Pe celelalte eliberează-le ${CUM_SE_ELIBEREAZA_GPWEBPAY}.` : ""}`,
    });
  }
  if (blocateNelegate > 0) {
    a.push({
      titlu: blocateNelegate === 1 ? "O pre-autorizare nelegată de comandă ține bani blocați" : `${blocateNelegate} pre-autorizări nelegate de comandă țin bani blocați`,
      text: `Banii sunt blocați pe cardul clientului pentru ${blocateNelegate === 1 ? "o plată pe care Edinio nu a legat-o" : "plăți pe care Edinio nu le-a legat"} de comandă. `
        + `Ce e de făcut e scris mai jos, la plată: de cele mai multe ori, eliberarea banilor ${CUM_SE_ELIBEREAZA_GPWEBPAY}.`,
    });
  }
  return a;
}

/**
 * Ce intreaba dialogul de dinaintea unei rambursari din caseta. GP webpay rambureaza din Edinio numai TOATA plata:
 * serverul intreaba intai serviciul web si trimite numai pentru o plata incasata intreaga, din care nu s-a intors nimic.
 */
export function dialogRambursareGp(p: Pick<PlataGpPanou, "inPlus" | "marcataAltfel" | "deRambursatBani">): { titlu: string; text: string } {
  return {
    titlu: p.inPlus ? `Rambursezi plata în plus prin ${NUME_GPWEBPAY}?` : `Rambursezi plata prin ${NUME_GPWEBPAY}?`,
    text: `Se întorc cumpărătorului, prin ${NUME_GPWEBPAY}, toți banii plății: ${lei(p.deRambursatBani)}. `
      + "Edinio întreabă întâi banca și trimite rambursarea numai dacă plata e încasată întreagă, fără bani întorși. Banii pleacă acum și nu pot fi rechemați. "
      + (p.inPlus
        ? "Comanda rămâne plătită, prin cealaltă plată."
        : p.marcataAltfel
          ? "Starea comenzii nu se schimbă: dacă ai marcat-o plătită chiar pentru plata aceasta, schimb-o tu după rambursare."
          : "Starea comenzii nu se schimbă."),
  };
}
