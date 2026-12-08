import type { Database } from "@/types/database.types";
import { formatPrice } from "@/lib/utils/format";
import { PREFIX_RAMBURSARE_EGENIUS } from "./cerere";
import { MONEDA_EGENIUS, type PiedicaIntrebareEgenius } from "./config";
import {
  BUTON_RAMBURSEAZA_EGENIUS, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS, BUTON_VERIFICA_EGENIUS, CUM_SE_ELIBEREAZA_EGENIUS,
  CUM_SE_INCASEAZA_EGENIUS, PORTAL_EGENIUS,
} from "./cuvinte";
import {
  ETICHETA_ANULATA_LA_BANCA_EGENIUS, ETICHETA_STARE_EGENIUS, MOTIV_ANULATA_LA_BANCA, esteStareEgenius, hotarasteBaniiEgenius,
  refuzEgeniusInCuvinte, statusEgeniusInCuvinte, toataIntoarsaEgenius, type ComandaPentruBani, type DecizieBani,
  type MotivSemnal,
} from "./stari";

/**
 * Ce spune CASETA PLATII din pagina comenzii despre o plata UniCredit eGenius. Modul PUR: din randul platii si din
 * starea comenzii iese tot ce arata caseta (eticheta, tonul, ce are omul de facut, cand apar butoanele, istoricul in
 * cuvinte), ca regula sa stea intr-un singur loc si sa poata fi probata fara baza. Textele sunt pentru COMERCIANT: cu
 * diacritice.
 *
 * ⚠ CASETA NU HOTARASTE NIMIC DESPRE BANI, dar foloseste ACEEASI regula (`hotarasteBaniiEgenius`): ce ar face Edinio
 * cu plata asta ACUM, cu comanda cum e acum. Asa nu poate spune altceva decat face cronul. Un singur lucru nu sta pe
 * rand: suma si moneda spuse de banca despre comanda ei. Pentru el se ia motivul tinut minte la ultima veste (`semnal`).
 *
 * ⚠ CE MISCA BANI STA PE SERVER. Caseta spune doar CAND are sens „Rambursează plata”; actiunea intreaba intai banca
 * ce s-a luat si ce s-a intors, si nu trimite nimic cat nu stim (`ramburseazaPlataEgenius`). Plata care a platit
 * comanda se rambureaza din caseta „Plată” a comenzii, ca la ceilalti procesatori; aici, numai cele in plus ori
 * nelegate de comanda.
 *
 * ⚠ MODULUL E CITIT SI DIN BROWSER (componenta casetei, pentru avertismente): nu importa nimic de pe server.
 */

type Rand = Database["public"]["Tables"]["egenius_plati"]["Row"];

/** Coloanele din care se face caseta (toate sunt printre cele citite de `platileEgeniusPentruPanou`). */
export type RandPentruPanou = Pick<
  Rand,
  | "id" | "stare" | "suma_bani" | "mediu" | "sesiune_id" | "created_at" | "incasat_bani" | "autorizat_bani" | "intors_bani"
  | "contestata" | "cod_refuz" | "motiv" | "semnal" | "istoric"
>;

export type TonPlataEgenius = "asteptare" | "lucru" | "bun" | "rau" | "neutru" | "info";

/* De ce nu se poate intreba banca despre o plata: regula si felurile stau in `config.ts` (`piedicaIntrebariiEgenius`). */
export type { PiedicaIntrebareEgenius };

export type PlataEgeniusPanou = {
  /** Id-ul platii = „Order ID” la banca: dupa el o gaseste comerciantul in Merchant Administration. */
  id: string;
  stare: string;
  eticheta: string;
  ton: TonPlataEgenius;
  sumaBani: number;
  mediu: "test" | "live";
  creata: string;
  /** Plata care a platit comanda (`orders.egenius_order_id`). */
  aComenzii: boolean;
  /** Banii sunt doar BLOCATI pe cardul clientului (pre-autorizare), nu incasati. */
  blocata: boolean;
  /** Pre-autorizata pe o comanda in regula: de incasat din portalul bancii. */
  deIncasat: boolean;
  /** Comanda e platita prin ALTA plata eGenius: banii platii asteia sunt in plus. */
  inPlus: boolean;
  /** Comanda e marcata platita fara nicio plata eGenius legata: plata asta poate fi a ei, ori nu. */
  marcataAltfel: boolean;
  /** Banii au intrat (ori sunt blocati), comanda n-a fost atinsa: omul are ceva de hotarat. */
  nelegata: boolean;
  /** Potrivita cu comanda, dar comanda inca nemarcata: legarea se face ori se reia singura. */
  inVerificare: boolean;
  /** Toti banii platii s-au intors. */
  intoarsaIntegral: boolean;
  /** Clientul a contestat plata la banca lui (chargeback): banii contestati sunt retinuti de banca. */
  contestata: boolean;
  /** Cat s-a intors din plata: 0 = nimic; `null` = s-au intors bani si nu stim cati. */
  intorsBani: number | null;
  /** Rambursari pornite din Edinio ramase fara raspuns de la banca (`rambursariNeincheiate`). */
  rambursariFaraRaspuns: number;
  /** Pagina bancii i-a spus clientului „reusit”, iar banca nu arata niciun ban (semnalul `succes_fara_bani`). */
  succesFaraBani: boolean;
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
  /** Cat ar intoarce rambursarea, dupa ce stie Edinio acum: ce n-a fost inca intors. */
  deRambursatBani: number;
  istoric: { la: string; text: string }[];
};

/** De ce o plata cu bani nu a fost legata de comanda, pe scurt („Nelegată fiindcă ...”). */
export const ETICHETA_MOTIV_EGENIUS: Record<MotivSemnal | "bani_intorsi" | "contestata", string> = {
  plata_dubla: "comanda era deja plătită prin altă plată UniCredit eGenius",
  platita_altfel: "comanda era deja marcată plătită, fără legătură cu plata aceasta",
  comanda_anulata: "comanda e anulată",
  comanda_stearsa: "comanda a fost ștearsă",
  alta_metoda: "comanda are acum altă metodă de plată",
  suma_diferita: "totalul comenzii s-a schimbat după pornirea plății",
  suma_banca_diferita: "UniCredit eGenius a raportat altă sumă ori altă monedă decât am cerut",
  incasare_partiala: "banca a încasat mai puțin decât suma plății",
  bani_intorsi: "din ea s-au întors bani",
  contestata: "clientul a contestat-o la banca lui",
};

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const lei = (bani: number) => formatPrice(bani / 100);
const mare = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DE_MANA = "marchează comanda plătită de mână";
const VERIFICA = `„${BUTON_VERIFICA_EGENIUS}”`;
const DUPA_ID = `în ${PORTAL_EGENIUS}, după Order ID`;
const CONTESTATIA = `Banii contestați sunt reținuți de bancă până se lămurește contestația: urmărește-o ${DUPA_ID}.`;

/** Un cod al bancii (`DECLINED`, `INVALID_REQUEST`): istoricul vine din baza, dar in caseta ajung numai forme cunoscute. */
const codBanca = (v: unknown): string => (typeof v === "string" && /^[A-Z0-9_]{1,40}$/.test(v) ? v : "");
const ID_RAMBURSARE = new RegExp(`^${PREFIX_RAMBURSARE_EGENIUS}[1-9][0-9]{0,3}$`);

/** De pe ce drum a venit raspunsul bancii. */
const DRUM: Record<string, string> = {
  intoarcere: "La întoarcerea clientului în magazin",
  cron: "La verificarea automată",
  pornire: "La o nouă încercare de plată",
  panou: "La verificarea cerută din panou",
  notificare: "La notificarea băncii",
};

/** Ce a spus pagina-punte (semnalul nu e un raspuns al bancii: il poate scrie oricine in adresa). */
function textPagina(i: Record<string, unknown>): string {
  if (i.semnal === "reusit") return "Pagina băncii i-a spus clientului că plata a reușit; se așteaptă confirmarea băncii";
  if (i.semnal === "eroare") {
    const cauza = codBanca(i.cauza);
    return `Pagina de plată a raportat o eroare${cauza ? ` (${cauza})` : ""}; clientul s-a întors în magazin`;
  }
  if (i.semnal === "renuntare") return "Pagina de plată a raportat că clientul a renunțat";
  if (i.semnal === "timp") return "Pagina de plată a raportat că timpul clientului a expirat";
  return "Clientul s-a întors de pe pagina de plată";
}

/** O urma a unei rambursari pornite din Edinio, in cuvinte. */
function textRambursare(fel: string, i: Record<string, unknown>): string {
  const id = typeof i.id === "string" && ID_RAMBURSARE.test(i.id) ? i.id : "";
  const tranzactia = id ? ` (tranzacția ${id})` : "";
  const cod = codBanca(i.cod);
  switch (fel) {
    case "rambursare_ceruta": {
      const suma = Number(i.suma_bani);
      return `Rambursare cerută din Edinio${Number.isFinite(suma) && suma > 0 ? `: ${lei(suma)}` : ""}${tranzactia}`;
    }
    case "rambursare": return `Rambursarea a ajuns la bancă (rezultat ${cod || "nespus"})${tranzactia}`;
    case "rambursare_refuzata": return `Banca a refuzat rambursarea${cod ? ` (${cod})` : ""}; banii nu au plecat${tranzactia}`;
    case "rambursare_nesigura": return `Răspunsul băncii la rambursare nu a ajuns; nu știm încă dacă banii au plecat${tranzactia}`;
    case "rambursare_oprita":
      return (i.cod === "deja_trimisa" ? "Rambursarea nu a mai plecat: fusese deja trimisă la bancă"
        : i.cod === "registru_blocat" ? "Rambursarea nu a plecat: altă operație a plății e în lucru ori a rămas fără răspuns"
          : "Rambursarea nu a plecat: registrul operațiilor nu a răspuns") + tranzactia;
    default:
      return i.rezultat === "SUCCESS"
        ? `Rambursarea rămasă fără răspuns a ajuns la bancă și a reușit${tranzactia}`
        : `Rambursarea rămasă fără răspuns a fost respinsă la bancă${cod ? ` (${cod})` : ""}; banii nu au plecat${tranzactia}`;
  }
}

/** O intrare din istoricul platii, in cuvintele comerciantului. */
export function textIntrareEgenius(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  if (fel === "inregistrata") return "Plata a pornit; clientul a primit pagina de plată a băncii";
  if (fel === "refuz") {
    const cod = codBanca(i.cod);
    return `Banca a refuzat pornirea plății${cod ? ` (${cod})` : ""}`;
  }
  if (fel === "necunoscut") {
    const status = typeof i.status === "number" && i.status > 0 ? ` (HTTP ${i.status})` : "";
    return `Banca nu a dat un răspuns de folosit la pornirea plății${status}`;
  }
  if (fel === "inchisa") return i.stare === "eroare" ? "Închisă de Edinio ca nepornită" : "Închisă de Edinio ca neterminată";
  if (fel === "pagina") return textPagina(i);
  if (fel === "rambursare_lamurita" || fel === "rambursare" || fel.startsWith("rambursare_")) {
    if (["rambursare", "rambursare_ceruta", "rambursare_refuzata", "rambursare_nesigura", "rambursare_oprita", "rambursare_lamurita"].includes(fel)) {
      return textRambursare(fel, i);
    }
  }
  /* Semnul unei notificari (fara stare): banca a anuntat ca s-a schimbat ceva; ce anume se afla intreband-o. */
  if (fel === "notificare" && i.stare === undefined && i.banca === undefined) {
    const n = typeof i.incercare === "number" && Number.isInteger(i.incercare) && i.incercare > 1 ? ` (a ${i.incercare}-a încercare)` : "";
    return `Banca a trimis o notificare${n}; Edinio întreabă banca ce s-a schimbat`;
  }
  const drum = DRUM[fel];
  if (!drum) return fel || "Eveniment";
  if (i.banca === "necunoscuta") {
    return `${drum}: banca nu are nicio încercare de plată pentru ea${i.stare === "expirata" ? ", deci a fost socotită neterminată" : ""}`;
  }
  const bucati = [`${drum}: banca spune „${statusEgeniusInCuvinte(typeof i.status === "string" ? i.status : null)}”`];
  if (i.stare === "respinsa") {
    const motiv = refuzEgeniusInCuvinte(codBanca(i.cod) || null);
    if (motiv) bucati.push(`motivul: ${motiv}`);
  }
  if (i.stare === "expirata") bucati.push("plata a fost socotită neterminată");
  if (typeof i.incasat === "number" && Number.isFinite(i.incasat)) bucati.push(`încasat ${lei(i.incasat)}`);
  if (i.intors === 0) bucati.push("nimic întors");
  else if (typeof i.intors === "number" && Number.isFinite(i.intors)) bucati.push(`întors ${lei(i.intors)}`);
  else if (i.intors === "necunoscut") bucati.push("s-au întors bani, nu știm câți");
  if (i.contestatie === true) bucati.push("clientul a contestat plata la banca lui");
  return bucati.join(", ");
}

/** Cate intrari de istoric arata caseta, cele mai noi intai. */
const ISTORIC_ARATAT = 12;

type Legatura = "a_comenzii" | "in_plus" | "marcata_altfel" | "nelegata" | "bani_intorsi" | "se_leaga" | "de_incasat" | "fara";

/** Cum sta plata fata de comanda, din ce ar hotari regula acum si din motivul tinut minte. */
function legatura(d: DecizieBani, semnal: string | null): { fel: Legatura; motiv: MotivSemnal | null } {
  /* Ce nu se poate afla de pe rand: suma si moneda spuse de banca despre comanda ei. */
  const necitit: MotivSemnal | null = semnal === "suma_banca_diferita" ? "suma_banca_diferita" : null;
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

/** De ce nu mai poate Edinio intreba banca, si ce poate face omul ca sa poata din nou (gol: nimic, e alt cont). */
function deCeNuPoateIntreba(piedica: Exclude<PiedicaIntrebareEgenius, null>): { deCe: string; repara: string } {
  switch (piedica) {
    case "acces_refuzat":
      return { deCe: "UniCredit eGenius a refuzat datele de acces salvate", repara: "scrie din nou parola API în Integrări > UniCredit eGenius" };
    case "parola_necitita":
      return { deCe: "parola API salvată nu se mai poate citi", repara: "scrie din nou parola API în Integrări > UniCredit eGenius" };
    case "deconectat":
      return { deCe: "UniCredit eGenius nu mai e conectat la magazin", repara: "reconectează contul cu care a pornit plata, din Integrări > UniCredit eGenius" };
    default:
      return { deCe: "plata a pornit cu alt ID de comerciant decât cel salvat acum", repara: "" };
  }
}

/** „caut-o in portal”, la contul potrivit. */
const cautaO = (piedica: PiedicaIntrebareEgenius) =>
  `caut-o în ${PORTAL_EGENIUS}${piedica === "alte_date" ? ", la contul cu care a pornit" : ""}, după Order ID`;

/**
 * Plata, asa cum o arata caseta.
 *
 * ═══ CE SE VEDE, PE STARI ═══
 *
 *   creata / trimisa / in_curs     plata e in drum; se poate intreba banca
 *   respinsa / expirata / eroare   fara bani; motivul bancii ori al nostru
 *   preautorizata                  banii sunt BLOCATI: de incasat din portalul bancii (ori de eliberat)
 *   platita, a comenzii            a platit comanda; ce s-a intors din ea (ori contestatia) se spune
 *   platita, nelegata              comanda neatinsa: motivul si ce e de facut
 *   platita, in plus               comanda e platita prin alta plata eGenius: de intors
 *   platita, comanda marcata altfel  poate fi a comenzii, ori in plus: omul stie
 *   platita, contestata            banii contestati sunt retinuti de banca: nimic de intors de aici
 *
 * ⚠ „IN PLUS” NUMAI CAND SE STIE (regula 2 din `hotarasteBaniiEgenius`): pe o comanda marcata platita de mana, plata
 * asta poate fi chiar plata ei. Caseta nu-i spune omului „intoarce-o” decat cand alta plata eGenius a platit comanda.
 *
 * ⚠ „INTOARSA INTEGRAL” BATE ORICE (lectia de la PayU si Viva, 05.12.2026): o plata ai carei bani s-au intors toti nu
 * mai cere nimic. Socoteala e cea din `intoarsaToata` (`server.ts`); proba le tine legate.
 *
 * ⚠ „RAMBURSEAZA” NUMAI CAND ARE SENS SI SE POATE: plata e incasata, nu e a comenzii (aceea are butonul ei in caseta
 * „Plată”), nu e contestata, nu se leaga chiar acum de comanda, stim cat s-a intors (`null` opreste si serverul), a
 * ramas ceva de intors, banca se poate intreba (actiunea o intreaba intai) si nicio rambursare de dinainte nu a
 * ramas fara raspuns.
 *
 * `piedica`: de ce nu se poate intreba banca despre plata asta acum (`null` = se poate). Cu o piedica, caseta o spune
 * in loc sa arate un buton care nu merge, si nu pomeneste butoanele in indrumari.
 *
 * `rambursariFaraRaspuns`: cate rambursari pornite din Edinio n-au soarta scrisa in istoric (`rambursariNeincheiate`
 * din `server.ts`, socotite de apelant: modulul asta nu importa nimic de pe server).
 */
export function plataPentruPanou(
  p: RandPentruPanou,
  comanda: ComandaPentruBani,
  piedica: PiedicaIntrebareEgenius,
  rambursariFaraRaspuns = 0,
): PlataEgeniusPanou {
  const sePoateIntreba = piedica === null;
  const stare = esteStareEgenius(p.stare) ? p.stare : null;
  const sumaBani = Number(p.suma_bani);
  const intrata = stare === "platita";
  const blocata = stare === "preautorizata";
  const contestata = intrata && p.contestata === true;
  const incasat = p.incasat_bani === null || p.incasat_bani === undefined ? null : Number(p.incasat_bani);
  const autorizat = p.autorizat_bani === null || p.autorizat_bani === undefined ? null : Number(p.autorizat_bani);
  /* Numai o plata intrata poate avea bani intorsi (o pre-autorizare se elibereaza, nu se rambureaza). */
  const intors = intrata ? (p.intors_bani === null || p.intors_bani === undefined ? null : Number(p.intors_bani)) : 0;
  /* Cat a luat banca: cel mai mare total vazut (ca in `intoarsaToata`); fara el, suma platii. */
  const luat = incasat ?? sumaBani;
  const intoarsaIntegral = intrata && toataIntoarsaEgenius({ incasatBani: luat, intorsBani: intors });

  const d: DecizieBani = (intrata || blocata) && stare
    ? hotarasteBaniiEgenius({
      stare,
      idPlata: p.id,
      sumaBancaBani: sumaBani,
      monedaBanca: MONEDA_EGENIUS,
      sumaCerutaBani: sumaBani,
      confirmatBani: intrata ? luat : (autorizat ?? sumaBani),
      intorsBani: intors,
      contestata,
      comanda,
    })
    : { fel: "nimic" };
  const l = intrata || blocata ? legatura(d, p.semnal) : { fel: "fara" as Legatura, motiv: null };

  const comandaPlatita = comanda?.payment_status === "paid" || comanda?.payment_status === "refunded";
  /*
   * ⚠ PLATA PURTATA DE COMANDA E A EI, orice ar spune regula: regula se opreste la o suma luata peste cea ceruta
   * inaintea oricarei intrebari despre comanda (regula 1), deci altfel plata comenzii ar aparea „nelegata”, cu un
   * buton care intoarce toata plata unei comenzi platite.
   */
  const aComenzii = l.fel === "a_comenzii" || (intrata && comandaPlatita && comanda?.egenius_order_id === p.id);
  /* O plata contestata nu cere „intoarce-o”: banii contestati sunt deja retinuti de banca. */
  const deHotarat = !aComenzii && !intoarsaIntegral && !contestata;
  const inPlus = l.fel === "in_plus" && deHotarat;
  const marcataAltfel = l.fel === "marcata_altfel" && deHotarat;
  const nelegata = (l.fel === "nelegata" || l.fel === "bani_intorsi") && deHotarat;
  const inVerificare = l.fel === "se_leaga";
  const deIncasat = l.fel === "de_incasat";
  const succesFaraBani = !intrata && !blocata && p.semnal === "succes_fara_bani";

  const deRambursatBani = intrata && intors !== null && Number.isFinite(intors) && Number.isFinite(luat) ? Math.max(0, luat - intors) : 0;
  const poateRambursa = intrata && !aComenzii && !inVerificare && !intoarsaIntegral && !contestata && sePoateIntreba && !!p.sesiune_id
    && rambursariFaraRaspuns === 0 && deRambursatBani > 0;

  const catSAIntors = intors === null
    ? "Din plată s-au întors bani, dar banca nu ne-a spus încă câți"
    : intors > 0 ? `Din plată s-au întors ${lei(intors)} din ${lei(luat)}` : "";
  /* Ce s-a intors deja din ea se spune intai: omul are de intors doar restul. */
  const dejaIntors = catSAIntors ? `${catSAIntors}. ` : "";
  /* Cum se intoarce plata asta, cu butonul pe care omul il vede chiar sub text. */
  const intoarceO = poateRambursa
    ? `cu „${inPlus ? BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS : BUTON_RAMBURSEAZA_EGENIUS}”, mai jos, ori din ${PORTAL_EGENIUS}`
    : `din ${PORTAL_EGENIUS}, după Order ID`;
  const nu = piedica === null ? null : deCeNuPoateIntreba(piedica);
  /*
   * „Verifică la bancă” se arata (si se pomeneste in texte) numai pentru o plata pe care banca o poate lamuri acum: o
   * plata nepornita n-a ajuns la client; una intoarsa toata nu mai are ce afla.
   */
  const poateVerifica = sePoateIntreba && !!p.sesiune_id && !!stare && stare !== "eroare" && stare !== "creata" && !intoarsaIntegral;
  const anulataComanda = comanda?.status === "cancelled" || comanda?.status === "refunded";
  /*
   * „Clientul poate plati comanda din nou” numai cand pornirea chiar ar primi-o (aceleasi reguli ca `pornestePlataEgenius`):
   * comanda exista, are aleasa plata prin UniCredit eGenius si nu e platita, anulata ori rambursata. Gasit in proba din
   * Chrome (07.12.2026): #PEGN21, anulata cat timp clientul platea si rambursata apoi din caseta, primea
   * „clientul poate plăti comanda din nou”, desi pornirea o refuza („Comanda a fost anulata.”).
   */
  const comandaSePoatePlati = !!comanda && comanda.payment_method === "egenius" && !comandaPlatita
    && comanda.status !== "cancelled" && comanda.status !== "refunded";
  const SUMA_ALTFEL = "UniCredit eGenius a raportat pentru plata aceasta altă sumă ori altă monedă decât am cerut";

  let eticheta: string;
  let ton: TonPlataEgenius;
  let indrumare: string | null = null;

  if (!stare) {
    eticheta = p.stare;
    ton = "neutru";
  } else if (!intrata && !blocata) {
    /* Anulata la banca (o pre-autorizare eliberata, de pilda) nu e un refuz: vezi `ETICHETA_ANULATA_LA_BANCA_EGENIUS`. */
    eticheta = stare === "respinsa" && text(p.cod_refuz, 40) === MOTIV_ANULATA_LA_BANCA
      ? ETICHETA_ANULATA_LA_BANCA_EGENIUS
      : ETICHETA_STARE_EGENIUS[stare];
    ton = stare === "respinsa" || stare === "eroare" ? "rau" : stare === "expirata" ? "neutru" : "asteptare";
    if (succesFaraBani) {
      ton = "rau";
      indrumare = `Pagina băncii i-a spus clientului că plata a reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ea. `
        + `Verific-o ${DUPA_ID}, înainte să-i ceri clientului să plătească din nou; `
        + (poateVerifica ? `dacă e încasată, apasă ${VERIFICA}.` : `dacă e încasată, ${DE_MANA}.`);
    } else if ((stare === "trimisa" || stare === "in_curs") && nu) {
      indrumare = `Edinio nu mai poate verifica plata: ${nu.deCe}. `
        + (nu.repara ? `Ca verificarea să se reia, ${nu.repara}; până atunci, ${cautaO(piedica)}` : mare(cautaO(piedica)))
        + `; dacă e încasată, ${DE_MANA}.`;
    }
  } else if (blocata) {
    ton = "asteptare";
    if (deIncasat) {
      eticheta = "Pre-autorizată, de încasat";
      indrumare = `Banii sunt blocați pe cardul clientului, nu încasați (pre-autorizare). Ca să-i primești, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS}; `
        + `altfel eliberează-i ${CUM_SE_ELIBEREAZA_EGENIUS}. `
        + (poateVerifica
          ? `După încasare, comanda se marchează plătită singură; cu ${VERIFICA} afli pe loc.`
          : nu
            ? `După încasare, ${DE_MANA}: Edinio nu mai poate întreba banca (${nu.deCe}).${nu.repara ? ` Ca să poată, ${nu.repara}.` : ""}`
            : `După încasare, ${DE_MANA}.`);
    } else if (l.fel === "in_plus") {
      eticheta = "Pre-autorizare în plus";
      ton = "rau";
      indrumare = `Comanda e plătită prin altă plată UniCredit eGenius, iar plata aceasta ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_EGENIUS}.`;
    } else if (l.fel === "marcata_altfel") {
      eticheta = "Pre-autorizată, comandă marcată fără ea";
      ton = "info";
      indrumare = `Comanda e marcată plătită fără legătură cu plata aceasta, care ține bani blocați pe cardul clientului. `
        + `Dacă e plata comenzii, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS}; dacă e în plus, eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}.`;
    } else if (l.fel === "nelegata") {
      eticheta = "Pre-autorizată, nelegată de comandă";
      indrumare = l.motiv === "comanda_anulata"
        ? `Comanda e anulată, iar plata ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_EGENIUS}. Dacă totuși trimiți comanda, reactiveaz-o și încasează plata ${CUM_SE_INCASEAZA_EGENIUS}.`
        : l.motiv === "comanda_stearsa"
          ? `Comanda a fost ștearsă, iar plata ține bani blocați pe cardul clientului: eliberează-i ${CUM_SE_ELIBEREAZA_EGENIUS}.`
          : l.motiv === "suma_banca_diferita"
            /* Regula se opreste la suma inaintea oricarei intrebari despre comanda: aici se spune si cum sta comanda. */
            ? (!comanda
              ? `${SUMA_ALTFEL}, iar comanda a fost ștearsă: eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}.`
              : anulataComanda
                ? `${SUMA_ALTFEL}, iar comanda e anulată: eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}.`
                : comandaPlatita
                  ? `${SUMA_ALTFEL}, iar comanda e deja marcată plătită. Verific-o ${DUPA_ID}; dacă e în plus, eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}.`
                  : `${SUMA_ALTFEL}. Verific-o ${DUPA_ID}, înainte să o încasezi.`)
            : `Lămurește cu clientul (${ETICHETA_MOTIV_EGENIUS[l.motiv ?? "alta_metoda"]}). Dacă păstrezi plata, încaseaz-o ${CUM_SE_INCASEAZA_EGENIUS} și ${DE_MANA}; `
              + `altfel eliberează banii ${CUM_SE_ELIBEREAZA_EGENIUS}.`;
    } else {
      eticheta = ETICHETA_STARE_EGENIUS.preautorizata;
    }
  } else if (aComenzii) {
    if (intoarsaIntegral) {
      eticheta = "Plătită, apoi întoarsă integral";
      ton = "neutru";
      indrumare = comanda?.payment_status === "refunded"
        ? "Toți banii plății s-au întors la client, iar comanda e trecută la „Rambursată”."
        : "Toți banii plății s-au întors la client, dar comanda nu e trecută la „Rambursată”: schimbă tu starea plății ei.";
    } else if (contestata) {
      eticheta = "Plătită, contestată de client";
      ton = "rau";
      indrumare = `${dejaIntors}Clientul a contestat plata la banca lui. ${CONTESTATIA} Cât e contestată, Edinio nu trimite nicio rambursare pentru ea.`;
    } else if (luat > sumaBani) {
      eticheta = "Plătită, luat mai mult la bancă";
      ton = "rau";
      indrumare = `${dejaIntors}UniCredit eGenius arată încasați ${lei(luat)} pentru plata aceasta, mai mult decât suma ei (${lei(sumaBani)}). `
        + `Verific-o ${DUPA_ID} și întoarce diferența de acolo: rambursarea din Edinio întoarce toată plata, nu numai diferența.`;
    } else if (intors === null) {
      eticheta = "Plătită, cu bani întorși";
      ton = "asteptare";
      indrumare = poateVerifica
        ? `${catSAIntors}. Edinio întreabă banca din nou, singur; cu ${VERIFICA} afli pe loc. Când s-au întors toți, comanda trece singură la „Rambursată”.`
        : `${catSAIntors}${nu ? `, iar Edinio nu mai poate întreba banca (${nu.deCe})` : ""}. Verifică plata ${DUPA_ID}: dacă s-au întors toți, schimbă tu starea plății comenzii în „Rambursată”.`;
    } else if (intors !== 0) {
      eticheta = "Plătită, întoarsă în parte";
      ton = "asteptare";
      indrumare = `${catSAIntors}. Comanda rămâne plătită.`;
    } else {
      eticheta = "Plătită";
      ton = "bun";
    }
  } else if (intoarsaIntegral) {
    eticheta = "Întoarsă integral";
    ton = "neutru";
    indrumare = comandaSePoatePlati ? "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea; clientul poate plăti comanda din nou." : "Toți banii plății s-au întors la client. Nu mai e nimic de făcut pentru ea.";
  } else if (contestata) {
    eticheta = "Contestată de client";
    ton = "rau";
    indrumare = `${dejaIntors}Clientul a contestat plata la banca lui${l.fel === "in_plus" ? " (plata era în plus: comanda e plătită prin altă plată UniCredit eGenius)" : ""}. `
      + `${CONTESTATIA} Cât e contestată, Edinio nu trimite nicio rambursare pentru ea și nu o leagă singur de comandă.`;
  } else if (inPlus) {
    eticheta = "Plată în plus";
    ton = "rau";
    indrumare = intors === 0
      ? `Comanda e plătită prin altă plată UniCredit eGenius, deci banii acestei plăți sunt în plus: întoarce-i ${intoarceO}.`
      : intors === null
        ? `${catSAIntors}. Plata e în plus (comanda e plătită prin altă plată UniCredit eGenius): verifică ${DUPA_ID} că s-a întors toată.`
        : `${catSAIntors}. Plata e în plus (comanda e plătită prin altă plată UniCredit eGenius): întoarce și restul ${intoarceO}.`;
  } else if (marcataAltfel) {
    eticheta = "Plătită, comandă marcată fără ea";
    ton = "info";
    indrumare = `${dejaIntors}Comanda e marcată plătită fără legătură cu plata aceasta (de mână ori prin altă metodă). `
      + `Dacă ai marcat-o plătită chiar pentru plata aceasta, nu mai e nimic de făcut; dacă clientul a plătit și altfel, plata e în plus: întoarce-o ${intoarceO}.`;
  } else if (inVerificare) {
    eticheta = "Plătită, se leagă de comandă";
    ton = "lucru";
    indrumare = poateVerifica
      ? `UniCredit eGenius a încasat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva minute; o poți porni și tu, cu ${VERIFICA}.`
      : `UniCredit eGenius a încasat plata, dar comanda nu e marcată plătită, iar Edinio nu mai poate întreba banca${nu ? `: ${nu.deCe}` : ""}. `
        + (nu?.repara
          ? `${mare(nu.repara)} (legarea se reia apoi singură), ori verifică plata ${DUPA_ID} și ${DE_MANA}.`
          : `Verifică plata ${DUPA_ID} și ${DE_MANA}.`);
  } else if (l.fel === "bani_intorsi") {
    eticheta = "Plătită, cu bani întorși";
    ton = "asteptare";
    indrumare = intors === null
      ? `${catSAIntors}, deci Edinio nu o mai leagă singur de comandă. Verific-o ${DUPA_ID}: dacă a rămas încasată și o păstrezi, ${DE_MANA}.`
      : `${catSAIntors}, deci Edinio nu o mai leagă singur de comandă. Dacă păstrezi restul ca plată a comenzii, ${DE_MANA}; altfel întoarce și restul ${intoarceO}.`;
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
      case "suma_banca_diferita":
        /* Regula se opreste la suma inaintea oricarei intrebari despre comanda: aici se spune si cum sta comanda. */
        indrumare = !comanda
          ? `${SUMA_ALTFEL}, iar comanda a fost ștearsă din Edinio. Verific-o ${DUPA_ID}, apoi întoarce-o ${intoarceO}.`
          : anulataComanda
            ? `${SUMA_ALTFEL}, iar comanda e anulată. Verific-o ${DUPA_ID}, apoi întoarce-o ${intoarceO}. Dacă totuși trimiți comanda, reactiveaz-o și ${DE_MANA}.`
            : comandaPlatita
              ? `${SUMA_ALTFEL}, iar comanda e deja marcată plătită. Verific-o ${DUPA_ID}; dacă e în plus, întoarce-o ${intoarceO}.`
              : `${SUMA_ALTFEL}. Verific-o ${DUPA_ID}, apoi hotărăște: dacă o păstrezi ca plată a comenzii, ${DE_MANA}; altfel întoarce-o ${intoarceO}.`;
        break;
      case "incasare_partiala":
        indrumare = `Banca a încasat din plată ${lei(luat)}, mai puțin decât suma ei (${lei(sumaBani)}), deci comanda nu a fost marcată plătită. `
          + `Lămurește cu clientul: dacă păstrezi suma încasată ca plată a comenzii, ${DE_MANA}; altfel întoarce-o ${intoarceO}.`;
        break;
      default:
        indrumare = `Verifică plata ${DUPA_ID}.`;
    }
    indrumare = dejaIntors + indrumare;
  } else {
    eticheta = ETICHETA_STARE_EGENIUS.platita;
    ton = "neutru";
  }

  /* O rambursare ramasa fara raspuns se spune inaintea oricarei alte indrumari: pana se lamureste, nu se porneste alta. */
  if (intrata && rambursariFaraRaspuns > 0) {
    const cate = rambursariFaraRaspuns === 1 ? "O rambursare pornită din Edinio a rămas" : `${rambursariFaraRaspuns} rambursări pornite din Edinio au rămas`;
    const lamurire = !poateVerifica
      ? `Verifică plata ${DUPA_ID}, înainte să încerci din nou.`
      : `Edinio ${rambursariFaraRaspuns === 1 ? "o" : "le"} lămurește singur, întrebând banca; până atunci nu porni alta.`;
    indrumare = `${cate} fără răspuns de la bancă: nu știm încă dacă banii au plecat. ${lamurire}${indrumare ? ` ${indrumare}` : ""}`;
  }

  /* Motivul bancii (la refuz) ori al nostru (neterminata, nepornita). */
  let detaliu: string | null = null;
  if (stare === "respinsa") detaliu = refuzEgeniusInCuvinte(text(p.cod_refuz, 40) || null) || null;
  else if (stare === "expirata" || stare === "eroare") detaliu = text(p.motiv, 300) || null;

  const motivScurt: keyof typeof ETICHETA_MOTIV_EGENIUS | null = l.fel === "bani_intorsi"
    ? (intors === 0 && contestata ? "contestata" : "bani_intorsi")
    : l.motiv;
  const nelegataDeComanda = !aComenzii && !intoarsaIntegral
    && (intrata ? l.fel !== "se_leaga" && l.fel !== "fara" : blocata && l.fel !== "de_incasat" && l.fel !== "fara");

  const istoric = (Array.isArray(p.istoric) ? (p.istoric as unknown[]) : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && !Array.isArray(i) && typeof (i as Record<string, unknown>).la === "string")
    .map((i) => ({ la: String(i.la), text: textIntrareEgenius(i) }))
    .reverse()
    .slice(0, ISTORIC_ARATAT);

  return {
    id: p.id,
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
    contestata,
    intorsBani: intors,
    rambursariFaraRaspuns: intrata ? rambursariFaraRaspuns : 0,
    succesFaraBani,
    motiv: nelegataDeComanda && motivScurt ? ETICHETA_MOTIV_EGENIUS[motivScurt] : null,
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
export type RaspunsIntrebareEgenius =
  | {
    fel: "aplicata";
    stare: string;
    decizie: DecizieBani["fel"];
    /** Cat stim ca s-a intors din plata (0 = nimic; `null` = nu stim cat). */
    intors: number | null;
    /**
     * Intrebarea asta a schimbat ce stim despre banii intorsi: bani intorsi pe care nu-i stiam, ori „nimic intors”
     * dupa un „nu stim cat” (o rambursare ori o anulare inceputa a cazut).
     */
    intorsSchimbat: boolean;
  }
  | { fel: "nelamurita" }
  | { fel: "refuz"; deAcces: boolean }
  | { fel: "reincearca" }
  | { fel: "sarita" };

/**
 * Ce i se spune omului dupa „Verifică la bancă”. `lamurit: false` = intrebarea n-a aflat nimic despre plata.
 *
 * ⚠ SPUNE NUMAI CE S-A INTAMPLAT ACUM, pe scurt: ce are omul de facut scrie caseta, care se reciteste dupa apasare
 * (`plataPentruPanou`, pe aceeasi regula). Doua texte lungi despre acelasi lucru ajung sa se contrazica.
 *
 * ⚠ „Comanda a fost marcata platita” se spune numai cand marcarea chiar s-a facut la intrebarea asta
 * (`marcheaza_platita` se intoarce abia dupa ce `finalizeazaPlataComenzii` a reusit).
 */
export function mesajDupaVerificareEgenius(r: RaspunsIntrebareEgenius): { lamurit: boolean; mesaj: string } {
  if (r.fel === "nelamurita") {
    return {
      lamurit: false,
      mesaj: `Răspunsul UniCredit eGenius despre plată nu ajunge pentru o hotărâre (se contrazice ori îi lipsesc sumele). Nu am schimbat nimic; verifică plata ${DUPA_ID}.`,
    };
  }
  if (r.fel === "refuz") {
    return {
      lamurit: false,
      mesaj: r.deAcces
        ? "UniCredit eGenius a refuzat datele de acces salvate. Ca să nu trimitem din nou date greșite, plățile prin UniCredit eGenius se opresc până scrii din nou parola API în Integrări > UniCredit eGenius."
        : `UniCredit eGenius a refuzat întrebarea despre plata aceasta. Nu am schimbat nimic; caut-o ${DUPA_ID}.`,
    };
  }
  if (r.fel === "reincearca") {
    return { lamurit: false, mesaj: "UniCredit eGenius nu a răspuns, ori răspunsul nu s-a putut aplica. Nu am schimbat nimic; încearcă din nou peste câteva minute." };
  }
  if (r.fel === "sarita") {
    return { lamurit: false, mesaj: "Plata nu se poate verifica acum cu datele de acces salvate. Vezi mai jos de ce." };
  }

  let mesaj: string;
  if (r.stare === "platita") {
    if (r.decizie === "marcheaza_platita") {
      mesaj = "UniCredit eGenius: plata e încasată. Comanda a fost marcată plătită.";
    } else if (r.intors !== 0) {
      /* Banii intorsi bat orice alta veste: cat si ce urmeaza scrie caseta. */
      mesaj = r.intorsSchimbat
        ? "UniCredit eGenius: din plată s-au întors bani (am aflat acum). Vezi mai jos cât și ce ai de făcut."
        : "UniCredit eGenius: nimic nou. Din plată s-au întors bani, cum știam deja; vezi mai jos.";
    } else if (r.decizie === "bani_intorsi") {
      /* Nimic intors, dar regula nu o leaga: singura cauza ramasa e contestatia. */
      mesaj = "UniCredit eGenius: plata e încasată, dar e contestată de client. Vezi mai jos.";
    } else if (r.intorsSchimbat) {
      /*
       * Nimic intors (`r.intors === 0`, ramurile de mai sus au luat restul), dupa ce stiam ca se intorc bani fara
       * sa stim cati: o rambursare ori o anulare inceputa a cazut. Gasit in proba din Chrome (07.12.2026): #PEGN04,
       * o rambursare din panou ramasa PENDING si respinsa apoi de banca, primea „plata e încasată și e plata acestei
       * comenzi”, fara un cuvant despre rambursarea cazuta.
       */
      mesaj = "UniCredit eGenius: nu s-a întors niciun ban din plată (o rambursare ori o anulare începută nu s-a făcut), deci banii sunt tot la tine. Dacă voiai să-i întorci, încearcă din nou.";
    } else if (r.decizie === "deja_platita") {
      mesaj = "UniCredit eGenius: plata e încasată și e plata acestei comenzi.";
    } else if (r.decizie === "semnaleaza") {
      mesaj = "UniCredit eGenius: plata e încasată, dar nu am legat-o de comandă. Vezi mai jos de ce.";
    } else {
      mesaj = "UniCredit eGenius: plata e încasată.";
    }
  } else if (r.stare === "preautorizata") {
    mesaj = r.decizie === "semnaleaza"
      ? "UniCredit eGenius: banii sunt blocați pe cardul clientului (pre-autorizare), dar plata nu se potrivește cu comanda. Vezi mai jos de ce."
      : "UniCredit eGenius: banii sunt blocați pe cardul clientului (pre-autorizare), nu încasați.";
  } else if (r.stare === "trimisa") {
    mesaj = "UniCredit eGenius: clientul nu a plătit încă.";
  } else if (r.stare === "in_curs") {
    mesaj = "UniCredit eGenius: clientul e în mijlocul plății (de pildă la autentificarea 3-D Secure); plata nu e încheiată.";
  } else if (r.stare === "respinsa") {
    /* Respinsa ori anulata la banca (pre-autorizare eliberata): raspunsul nu poarta motivul; il spune caseta. */
    mesaj = "UniCredit eGenius: plata e închisă fără bani luați (respinsă ori anulată la bancă); motivul e mai jos.";
  } else if (r.stare === "expirata") {
    mesaj = "UniCredit eGenius: plata nu a fost terminată. Nu s-au luat bani.";
  } else {
    mesaj = "UniCredit eGenius a răspuns; starea plății e cea de mai jos.";
  }
  return { lamurit: true, mesaj };
}

/** Un avertisment de deasupra casetei: titlul si ce are omul de facut. */
export type AvertismentEgenius = { titlu: string; text: string };

/**
 * Avertismentele de deasupra casetei: ce striga, pe scurt, cand comanda are plati care cer o hotarare.
 *
 * Regula sta aici (pura, deci probata), nu in componenta, fiindca textul trebuie sa spuna ADEVARUL despre CATE plati
 * sunt si despre STAREA comenzii (lectia de la LibraPay, 06.12.2026): doua plati incasate nelegate inseamna ca omul a
 * platit de doua ori, deci cel mult una poate fi a comenzii; pe o comanda marcata platita de mana, „comanda nu a fost
 * marcata platita” ar fi o minciuna.
 *
 * Ordinea: intai banii de intors (platile in plus, cele de hotarat), apoi ce nu se stie despre bani (contestatii,
 * rambursari fara raspuns, „reusit” fara bani), apoi banii blocati.
 *
 * ⚠ „NELEGATA” NU INSEAMNA „COMANDA NEPLATITA”: regula se opreste la o suma raportata altfel de banca inaintea oricarei
 * intrebari despre comanda, deci o plata nelegata poate sta si pe o comanda platita. Textul spune numai ce e sigur:
 * Edinio nu a legat-o.
 *
 * ⚠ UN BUTON SE POMENESTE NUMAI CAND E PE ECRAN, la toate platile despre care vorbeste avertismentul. Altfel omul
 * cauta un buton care nu exista (fara acces la banca, cu o rambursare fara raspuns, cand nu stim cat s-a intors).
 */
export function avertismenteEgenius(plati: readonly PlataEgeniusPanou[]): AvertismentEgenius[] {
  const incasate = plati.filter((p) => !p.blocata);
  const inPlus = incasate.filter((p) => p.inPlus);
  const deHotarat = incasate.filter((p) => p.nelegata);
  const peMarcata = incasate.filter((p) => p.marcataAltfel);
  const contestate = plati.filter((p) => p.contestata).length;
  const faraRaspuns = plati.reduce((n, p) => n + p.rambursariFaraRaspuns, 0);
  const succesFaraBani = plati.filter((p) => p.succesFaraBani).length;
  const blocate = plati.filter((p) => p.blocata);
  const deIncasat = blocate.filter((p) => p.deIncasat).length;
  const blocateNelegate = blocate.filter((p) => p.inPlus || p.marcataAltfel || p.nelegata).length;
  /* Cum se intorc platile unui avertisment: cu butonul din caseta, cand il are fiecare dintre ele; altfel din portal. */
  const cum = (lista: readonly PlataEgeniusPanou[], buton: string) => (lista.every((p) => p.poateRambursa)
    ? `cu „${buton}”, mai jos, ori din ${PORTAL_EGENIUS}`
    : `din ${PORTAL_EGENIUS}, după Order ID`);
  const intoarceRestul = (lista: readonly PlataEgeniusPanou[]) =>
    `Cel mult una poate fi a comenzii; pe celelalte întoarce-le ${cum(lista, BUTON_RAMBURSEAZA_EGENIUS)}.`;
  const a: AvertismentEgenius[] = [];
  if (inPlus.length > 0) {
    a.push({
      titlu: "Clientul a plătit de mai multe ori",
      text: `${inPlus.length === 1 ? "O plată e" : `${inPlus.length} plăți sunt`} în plus față de plata care a plătit comanda. `
        + `${inPlus.length === 1 ? "Întoarce-o" : "Întoarce-le"} ${cum(inPlus, BUTON_RAMBURSEAZA_IN_PLUS_EGENIUS)}.`,
    });
  }
  if (deHotarat.length === 1) {
    a.push({
      titlu: "UniCredit eGenius a încasat o plată nelegată de comandă",
      text: "Banii au intrat, dar Edinio nu a legat plata de comandă. Motivul și ce e de făcut sunt scrise mai jos, la plată, și în notificarea primită.",
    });
  } else if (deHotarat.length > 1) {
    a.push({
      titlu: `UniCredit eGenius a încasat ${deHotarat.length} plăți nelegate de comandă`,
      text: `Clientul a plătit de ${deHotarat.length} ori, iar Edinio nu a legat plățile de comandă. ${intoarceRestul(deHotarat)} `
        + "Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.",
    });
  }
  if (peMarcata.length > 1) {
    a.push({
      titlu: "Comanda are mai multe plăți UniCredit eGenius încasate",
      text: `Comanda e marcată plătită, dar ${peMarcata.length} plăți UniCredit eGenius încasate au rămas nelegate de ea. ${intoarceRestul(peMarcata)}`,
    });
  }
  if (contestate > 0) {
    a.push({
      titlu: contestate === 1 ? "Clientul a contestat o plată" : `Clientul a contestat ${contestate} plăți`,
      text: contestate === 1
        ? `Banca clientului a deschis o contestație (chargeback). Banii contestați sunt reținuți de bancă până se lămurește: urmărește contestația în ${PORTAL_EGENIUS}. `
          + "Cât durează, Edinio nu trimite rambursări pentru ea."
        : `Banca clientului a deschis contestații (chargeback). Banii contestați sunt reținuți de bancă până se lămuresc: urmărește contestațiile în ${PORTAL_EGENIUS}. `
          + "Cât durează, Edinio nu trimite rambursări pentru ele.",
    });
  }
  if (faraRaspuns > 0) {
    a.push({
      titlu: faraRaspuns === 1 ? "O rambursare a rămas fără răspuns de la bancă" : `${faraRaspuns} rambursări au rămas fără răspuns de la bancă`,
      text: `Nu știm încă dacă banii au plecat. Verifică ${DUPA_ID}, înainte să pornești altă rambursare; `
        + `Edinio ${faraRaspuns === 1 ? "o" : "le"} lămurește și singur, cât poate întreba banca.`,
    });
  }
  if (succesFaraBani > 0) {
    a.push({
      titlu: "Pagina băncii a spus „reușit”, dar banca nu arată bani",
      text: (succesFaraBani === 1
        ? "Clientul a văzut că plata a reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ea. "
        : `Clientul a văzut că ${succesFaraBani} plăți au reușit, dar UniCredit eGenius nu arată niciun ban luat pentru ele. `)
        + `Verifică ${DUPA_ID}, înainte să-i ceri clientului să plătească din nou.`,
    });
  }
  if (deIncasat > 0) {
    a.push({
      titlu: deIncasat === 1 ? "O plată e pre-autorizată: banii nu sunt încă încasați" : `${deIncasat} plăți sunt pre-autorizate: banii nu sunt încă încasați`,
      text: `UniCredit eGenius a blocat banii pe cardul clientului, dar nu i-a încasat. ${deIncasat === 1 ? "Încaseaz-o" : "Încasează una"} ${CUM_SE_INCASEAZA_EGENIUS}; `
        + `neîncasați, banii se deblochează, iar comanda rămâne neplătită.${deIncasat > 1 ? ` Pe celelalte eliberează-le ${CUM_SE_ELIBEREAZA_EGENIUS}.` : ""}`,
    });
  }
  if (blocateNelegate > 0) {
    a.push({
      titlu: blocateNelegate === 1 ? "O pre-autorizare nelegată de comandă ține bani blocați" : `${blocateNelegate} pre-autorizări nelegate de comandă țin bani blocați`,
      text: `Banii sunt blocați pe cardul clientului pentru ${blocateNelegate === 1 ? "o plată pe care Edinio nu a legat-o" : "plăți pe care Edinio nu le-a legat"} de comandă. `
        + `Ce e de făcut e scris mai jos, la plată: de cele mai multe ori, eliberarea banilor ${CUM_SE_ELIBEREAZA_EGENIUS}.`,
    });
  }
  return a;
}

/**
 * Ce intreaba dialogul de dinaintea unei rambursari din caseta. Suma e cea stiuta acum de Edinio; serverul intreaba
 * intai banca si intoarce numai ce a ramas de intors acolo.
 */
export function dialogRambursareEgenius(p: Pick<PlataEgeniusPanou, "inPlus" | "marcataAltfel" | "deRambursatBani">): { titlu: string; text: string } {
  return {
    titlu: p.inPlus ? "Rambursezi plata în plus prin UniCredit eGenius?" : "Rambursezi plata prin UniCredit eGenius?",
    text: `Se întorc cumpărătorului, prin UniCredit eGenius, banii plății care nu s-au întors încă: ${lei(p.deRambursatBani)}. `
      + "Edinio întreabă întâi banca, deci nu trimite mai mult decât a rămas de întors acolo. Banii pleacă acum și nu pot fi rechemați. "
      + (p.inPlus
        ? "Comanda rămâne plătită, prin cealaltă plată."
        : p.marcataAltfel
          ? "Starea comenzii nu se schimbă: dacă ai marcat-o plătită chiar pentru plata aceasta, schimb-o tu după rambursare."
          : "Starea comenzii nu se schimbă."),
  };
}
