import type { Database } from "@/types/database.types";
import { formatPrice } from "@/lib/utils/format";
import { ETICHETA_MOTIV_LIBRAPAY, explicatieRc, toataIntoarsa, type MotivNelegare } from "./stari";

/**
 * Ce spune CASETA PLATII din pagina comenzii despre o plata LibraPay. Modul PUR: din randul platii si din starea
 * comenzii iese tot ce arata caseta (eticheta, tonul, ce are omul de facut, istoricul in cuvinte), ca regula sa stea
 * intr-un singur loc si sa poata fi probata fara baza. Textele sunt pentru COMERCIANT: cu diacritice.
 *
 * ⚠ CASETA NU HOTARASTE NIMIC DESPRE BANI. Hotararea e luata o data, la aprobare (`hotarasteBanii`), si sta scrisa pe
 * rand (`hotarare`, `motiv`). Aici doar se citeste.
 *
 * ⚠ APROBAREA E O PRE-AUTORIZARE (manualul bancii pentru Internet Banking, 4.1.1): banii sunt blocati pe cardul
 * clientului, iar comerciantul ii incaseaza din Internet Banking; neincasati, se deblocheaza singuri dupa 30 de zile.
 * O comanda aratata „platita” ai carei bani n-au fost incasati e o paguba pe care Edinio nu o poate vedea (LibraPay nu
 * are un API de intrebat), deci caseta o spune la fiecare plata aprobata.
 */

type Rand = Database["public"]["Tables"]["librapay_plati"]["Row"];

/** Coloanele din care se face caseta (toate sunt printre cele citite de actiune). */
export type RandPentruPanou = Pick<
  Rand,
  | "id" | "stare" | "hotarare" | "motiv" | "suma_bani" | "mediu" | "ordin" | "rrn" | "rc" | "mesaj" | "created_at"
  | "autorizata_la" | "formular_la" | "incasata_la" | "intors_la" | "intors_bani" | "declarata_anulata_la" | "istoric"
>;

/**
 * Comanda, cat ii trebuie casetei. `null` = n-am gasit-o. `librapay_order` = `ORDER`-ul platii LibraPay care a
 * platit-o (gol la o comanda neplatita ori platita altfel: de mana, prin alta metoda).
 */
export type ComandaPentruPanou = { payment_status: string | null; status: string | null; librapay_order?: string | null } | null;

export type TonPlataLibrapay = "asteptare" | "lucru" | "bun" | "rau" | "neutru" | "info";

export type PlataLibrapayPanou = {
  id: string;
  stare: string;
  eticheta: string;
  ton: TonPlataLibrapay;
  sumaBani: number;
  mediu: "test" | "live";
  /** `ORDER`-ul platii: dupa el o gaseste comerciantul in Internet Banking, la LibraPay. */
  ordin: string;
  /** Referinta bancii (RRN), cand plata a fost aprobata. */
  rrn: string | null;
  creata: string;
  /** Plata care a marcat comanda platita. */
  aComenzii: boolean;
  /** Aprobata, comanda neatinsa, banii (din cate stim) inca blocati: omul are ceva de hotarat. */
  nelegata: boolean;
  /** Nelegata fiindca la aprobare comanda era deja platita: clientul a platit de doua ori. */
  inPlus: boolean;
  /** Nelegata, iar comanda a fost marcata platita DE MANA dupa aprobare (plata poate fi a comenzii, ori nu). */
  marcataDeMana: boolean;
  /** De ce nu a fost legata de comanda, pe scurt. */
  motiv: string | null;
  /** Ce are omul de facut pentru plata asta (o propozitie), sau `null` cand nu are nimic. */
  indrumare: string | null;
  /** Aprobata, iar legarea de comanda inca se face (ori a picat tehnic si se reia singura). */
  inVerificare: boolean;
  /** Toti banii platii s-au intors (anulare anuntata de LibraPay ori declarata de comerciant). */
  intoarsaIntegral: boolean;
  /** LibraPay a anuntat o anulare partiala: s-a intors ceva, nu stim cat. */
  anulareNeclara: boolean;
  /** Clipa in care LibraPay a anuntat incasarea banilor blocati, daca a anuntat-o. */
  incasataLa: string | null;
  /** De ce a fost refuzata, in cuvinte (codul bancii si mesajul LibraPay). */
  refuz: string | null;
  /** Se poate apasa „Am anulat plata la LibraPay”. */
  poateDeclara: boolean;
  istoric: { la: string; text: string }[];
};

const MOTIVE = Object.keys(ETICHETA_MOTIV_LIBRAPAY) as MotivNelegare[];
const esteMotiv = (v: unknown): v is MotivNelegare => typeof v === "string" && (MOTIVE as string[]).includes(v);

const UNDE = "în Internet Banking, la LibraPay";
const APASA = "apasă „Am anulat plata la LibraPay”";
const DECLARA = `apoi ${APASA}`;
/**
 * ⚠ „PASTREZI PLATA” INSEAMNA SI „INCASEAZA BANII” (gasit la proba din 06.12.2026). Aprobarea e o pre-autorizare: o plata
 * nelegata pe care omul o pastreaza si isi marcheaza comanda de mana ramane NEINCASATA daca nu i se spune, iar banii
 * se deblocheaza singuri dupa 30 de zile. La plata care a platit comanda caseta o spunea; la cea pastrata de mana, nu.
 */
const PASTREAZA = `încasează banii ${UNDE}, și marchează comanda plătită de mână`;

/**
 * Ce are de facut comerciantul la o plata aprobata si nelegata, pe motiv. Aceeasi indrumare ca in notificarea primita
 * la aprobare (`mesajNelegare`, in `server.ts`), pe scurt.
 */
const INDRUMARE: Record<MotivNelegare, string> = {
  alta_suma: `Verifică plata ${UNDE}. Dacă o păstrezi, încasează banii acolo și marchează comanda plătită de mână; dacă o anulezi, ${APASA}.`,
  comanda_stearsa: `Anulează plata ${UNDE}.`,
  plata_in_plus: `Anulează plata în plus ${UNDE}, ${DECLARA}.`,
  comanda_anulata: `Anulează plata ${UNDE}, ${DECLARA}. Dacă totuși trimiți comanda, reactiveaz-o, marcheaz-o plătită de mână și încasează banii acolo.`,
  alta_metoda: `Lămurește cu clientul cum plătește. Dacă rămâne la plata aceasta, ${PASTREAZA}; dacă e în plus, anuleaz-o acolo, ${DECLARA}.`,
  total_schimbat: `Lămurește diferența cu clientul. Dacă păstrezi plata, ${PASTREAZA}; dacă o anulezi acolo, ${APASA}.`,
  bani_intorsi: `Pentru plata aceasta a venit și o anulare. Verifică ${UNDE} cât a rămas; dacă păstrezi ce a rămas, încasează suma acolo și marchează comanda plătită de mână.`,
  veste_tarzie: `Verifică plata ${UNDE}. Dacă e în regulă, încasează banii acolo și marchează comanda plătită de mână; dacă ai anulat-o, ${APASA}.`,
};

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** De pe ce drum a venit mesajul. */
function drum(sursa: unknown): string {
  return sursa === "notificare" ? "prin notificarea LibraPay" : sursa === "intoarcere" ? "la întoarcerea clientului în magazin" : "";
}

/** „24.13” (cum scrie LibraPay suma) -> „24,13 lei”; altceva -> nimic. */
function sumaDinMesaj(v: unknown): string {
  const s = text(v, 16);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return "";
  return formatPrice(Number(s));
}

/** Refuzul, in cuvinte: codul bancii cu intelesul lui si mesajul LibraPay. */
function refuzInCuvinte(rc: unknown, mesaj: unknown): string | null {
  const cod = text(rc, 8);
  const m = text(mesaj, 80);
  const inteles = explicatieRc(cod);
  const bucati = [cod ? `cod ${cod}${inteles ? `, ${inteles}` : ""}` : "", m ? `„${m}”` : ""].filter(Boolean);
  return bucati.length ? bucati.join(" · ") : null;
}

/** O intrare din istoricul platii, in cuvintele comerciantului. */
export function textIntrareLibrapay(i: Record<string, unknown>): string {
  const fel = String(i.fel ?? "");
  const pe = drum(i.sursa);
  const cuDrum = (t: string) => (pe ? `${t} (${pe})` : t);
  const suma = sumaDinMesaj(i.suma);
  const rrn = text(i.rrn, 40);
  switch (fel) {
    case "pornita": return "Plata a pornit din magazin";
    case "formular": return "Clientul a fost trimis pe pagina de plată LibraPay";
    case "aprobare": return cuDrum(`LibraPay a aprobat plata${suma ? ` de ${suma}` : ""}${rrn ? `, RRN ${rrn}` : ""}`);
    case "aprobare_repetata": return cuDrum("Aprobarea a sosit din nou");
    case "aprobare_alt_rrn": return cuDrum(`A doua aprobare, cu altă referință a băncii${rrn ? ` (RRN ${rrn})` : ""}`);
    case "refuz": {
      const r = refuzInCuvinte(i.rc, i.mesaj);
      return cuDrum(`LibraPay a refuzat plata${r ? `: ${r}` : ""}`);
    }
    case "duplicat": return cuDrum("LibraPay a răspuns „tranzacție duplicată”: cererea de plată a mai fost trimisă o dată");
    case "contradictoriu":
      return cuDrum(`Răspuns neclar de la LibraPay (ACTION ${text(i.action, 8) || "gol"}, RC ${text(i.rc, 8) || "gol"}): comanda nu a fost atinsă`);
    case "incasare": return cuDrum(`LibraPay a anunțat încasarea${suma ? `: ${suma}` : ""}`);
    case "anulare_totala": return cuDrum("LibraPay a anunțat anularea plății");
    case "anulare_partiala": return cuDrum("LibraPay a anunțat o anulare parțială");
    case "operatie_esuata": return cuDrum(`LibraPay a anunțat o operație nereușită (tip ${text(i.trtype, 8) || "necunoscut"}, RC ${text(i.rc, 8) || "gol"})`);
    case "necunoscut": return cuDrum(`Mesaj LibraPay de un tip necunoscut (${text(i.trtype, 8) || "fără tip"}): ținut minte, neaplicat`);
    case "declarata_anulata": return "Declarată anulată la LibraPay, din Edinio";
    default: return fel || "Eveniment";
  }
}

/** Cate intrari de istoric arata caseta, cele mai noi intai. */
const ISTORIC_ARATAT = 12;

/**
 * Plata, asa cum o arata caseta.
 *
 * ═══ CE SE VEDE, PE STARI ═══
 *
 *   creata                      clientul are (ori n-a mai deschis) pagina de plata
 *   respinsa / expirata         refuzata, cu motivul bancii / neterminata
 *   autorizata + marcata        a platit comanda; banii sunt blocati si trebuie incasati din Internet Banking
 *   autorizata + nelegata       comanda neatinsa: motivul, ce e de facut si „Am anulat plata la LibraPay”
 *   autorizata + in_lucru / de_marcat   se leaga de comanda chiar acum, ori se reia singura
 *
 * ⚠ „INTOARSA INTEGRAL” BATE „NELEGATA” (lectia de la PayU si Viva, 05.12.2026): o plata ai carei bani s-au intors
 * toti nu mai cere nimic, deci caseta nu mai striga si butonul dispare.
 */
export function plataPentruPanou(p: RandPentruPanou, comanda: ComandaPentruPanou): PlataLibrapayPanou {
  const sumaBani = Number(p.suma_bani);
  const intors = p.intors_bani === null ? null : Number(p.intors_bani);
  const aprobata = p.stare === "autorizata";
  const intoarsaIntegral = aprobata && toataIntoarsa({ sumaBani, intorsBani: intors });
  const aComenzii = aprobata && p.hotarare === "marcata";
  const nelegataScrisa = aprobata && p.hotarare === "nelegata";
  const nelegata = nelegataScrisa && !intoarsaIntegral;
  const inVerificare = aprobata && (p.hotarare === "in_lucru" || p.hotarare === "de_marcat");
  const motiv = nelegataScrisa && esteMotiv(p.motiv) ? p.motiv : null;
  const comandaPlatita = comanda?.payment_status === "paid" || comanda?.payment_status === "refunded";
  /*
   * ⚠ COMANDA A FOST PLATITA INTRE TIMP PRIN ALTA PLATA LIBRAPAY (se stie care: `librapay_order`). Atunci banii platii
   * asteia sunt in plus, oricare a fost motivul de la aprobare: clientul a platit de doua ori (doua file de plata
   * deschise; una aprobata tarziu ori cu alt total, cealalta a platit comanda). E un FAPT citit de pe comanda, nu o
   * banuiala: o comanda marcata platita de mana (fara `librapay_order`) ramane pe ramura „marcata de mana”.
   */
  const platitaPrinAlta = nelegata && comandaPlatita && !!comanda?.librapay_order && comanda.librapay_order !== p.ordin;
  const inPlus = nelegata && (motiv === "plata_in_plus" || platitaPrinAlta);
  const anulareNeclara = aprobata && intors === null;
  /* Comanda a fost marcata platita DUPA aprobare (la aprobare nu era: altfel motivul ar fi fost „plata in plus”). */
  const comandaPlatitaDupa = nelegata && !inPlus && comandaPlatita;

  let eticheta: string;
  let ton: TonPlataLibrapay;
  if (p.stare === "creata") {
    eticheta = p.formular_la ? "Clientul are pagina de plată" : "Pornită, pagina de plată nedeschisă";
    ton = "asteptare";
  } else if (p.stare === "respinsa") {
    eticheta = "Refuzată";
    ton = "rau";
  } else if (p.stare === "expirata") {
    eticheta = "Neterminată";
    ton = "neutru";
  } else if (!aprobata) {
    eticheta = p.stare;
    ton = "neutru";
  } else if (aComenzii) {
    eticheta = intoarsaIntegral ? "Aprobată, apoi anulată la LibraPay" : "Aprobată";
    ton = intoarsaIntegral || anulareNeclara ? "asteptare" : "bun";
  } else if (inVerificare) {
    eticheta = "Aprobată, se leagă de comandă";
    ton = "lucru";
  } else if (intoarsaIntegral) {
    eticheta = p.declarata_anulata_la ? "Declarată anulată" : "Anulată la LibraPay";
    ton = "neutru";
  } else if (inPlus) {
    eticheta = "Plată în plus";
    ton = "rau";
  } else if (comandaPlatitaDupa) {
    eticheta = "Aprobată, comandă marcată de mână";
    ton = "info";
  } else {
    eticheta = "Aprobată, nelegată de comandă";
    ton = "asteptare";
  }

  let indrumare: string | null = null;
  if (aComenzii && intoarsaIntegral) {
    indrumare = "LibraPay a anunțat anularea plății care a plătit comanda. Dacă banii s-au întors la client, anulează comanda ori marcheaz-o rambursată.";
  } else if (aComenzii && anulareNeclara) {
    indrumare = `LibraPay a anunțat o anulare parțială a plății care a plătit comanda. Verifică ${UNDE} cât s-a întors.`;
  } else if (aComenzii && !p.incasata_la) {
    indrumare = `Banii sunt blocați pe cardul clientului (pre-autorizare). Încasează-i ${UNDE}, la „Tranzacții spre aprobare”: neîncasați, se deblochează singuri după 30 de zile de la aprobare.`;
  } else if (platitaPrinAlta && motiv !== "plata_in_plus") {
    indrumare = `Comanda a fost plătită între timp prin altă plată LibraPay, deci banii acestei plăți sunt în plus. Anuleaz-o ${UNDE}, ${DECLARA}.`;
  } else if (comandaPlatitaDupa) {
    /* Marcata de mana NU inseamna incasata: pana nu anunta LibraPay incasarea, omului i se spune s-o faca. */
    indrumare = p.incasata_la
      ? `Comanda a fost marcată plătită după aprobarea acestei plăți, iar LibraPay a anunțat încasarea banilor ei. Dacă plata e a comenzii, nu mai e nimic de făcut; dacă ai anulat-o ${UNDE}, ${APASA}.`
      : `Comanda a fost marcată plătită după aprobarea acestei plăți. Dacă plata e a comenzii, încasează banii ${UNDE}, la „Tranzacții spre aprobare”: neîncasați, se deblochează singuri după 30 de zile de la aprobare. Dacă ai anulat-o, ${APASA}.`;
  } else if (nelegata) {
    indrumare = motiv ? INDRUMARE[motiv] : `Verifică plata ${UNDE}.`;
  } else if (inVerificare) {
    indrumare = "LibraPay a aprobat plata, iar Edinio o leagă de comandă. Dacă legarea a picat, se reia singură la câteva minute; dacă nu reușește, primești o notificare cu ce e de făcut.";
  }

  const istoric = (Array.isArray(p.istoric) ? (p.istoric as unknown[]) : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && !Array.isArray(i) && typeof (i as Record<string, unknown>).la === "string")
    .map((i) => ({ la: String(i.la), text: textIntrareLibrapay(i) }))
    .reverse()
    .slice(0, ISTORIC_ARATAT);

  return {
    id: p.id,
    stare: p.stare,
    eticheta,
    ton,
    sumaBani,
    mediu: p.mediu === "test" ? "test" : "live",
    ordin: p.ordin,
    rrn: aprobata && p.rrn ? p.rrn : null,
    creata: p.created_at,
    aComenzii,
    nelegata,
    inPlus,
    marcataDeMana: comandaPlatitaDupa,
    motiv: motiv && nelegata ? ETICHETA_MOTIV_LIBRAPAY[motiv] : null,
    indrumare,
    inVerificare,
    intoarsaIntegral,
    anulareNeclara,
    incasataLa: aprobata ? p.incasata_la : null,
    refuz: p.stare === "respinsa" || p.stare === "expirata" ? refuzInCuvinte(p.rc, p.mesaj) : null,
    poateDeclara: nelegata,
    istoric,
  };
}

/** Un avertisment de deasupra casetei: titlul si ce are omul de facut. */
export type AvertismentLibrapay = { titlu: string; text: string };

/**
 * Avertismentele de deasupra casetei: ce striga, pe scurt, cand comanda are plati aprobate care cer o hotarare.
 *
 * Regula sta aici (pura, deci probata), nu in componenta, fiindca textul trebuie sa spuna ADEVARUL despre doua lucruri
 * (gasite la proba din 06.12.2026, cand caseta spunea „o plata” la doua si „comanda nu a fost marcata” la una marcata):
 *
 *   CATE plati sunt     doua aprobari nelegate pe aceeasi comanda inseamna ca omul a platit de doua ori (doua pagini de
 *                       plata deschise), deci cel mult una poate fi a comenzii, iar restul trebuie anulate;
 *   STAREA comenzii     pe o comanda marcata platita de mana, „comanda nu a fost marcata platita” ar fi o minciuna:
 *                       o singura plata nu mai striga (isi are eticheta si indrumarea), mai multe striga altceva.
 *
 * Ordinea: intai platile in plus (sigur de anulat), apoi cele de hotarat.
 */
export function avertismenteLibrapay(plati: readonly PlataLibrapayPanou[]): AvertismentLibrapay[] {
  const inPlus = plati.filter((p) => p.inPlus).length;
  const nelegate = plati.filter((p) => p.nelegata && !p.inPlus);
  const deHotarat = nelegate.filter((p) => !p.marcataDeMana).length;
  const peMarcata = nelegate.filter((p) => p.marcataDeMana).length;
  const anuleazaRestul = `Cel mult una poate fi a comenzii; pe celelalte anulează-le ${UNDE}, ${DECLARA}.`;
  const a: AvertismentLibrapay[] = [];
  if (inPlus > 0) {
    a.push({
      titlu: "Clientul a plătit de mai multe ori",
      text: `${inPlus === 1 ? "O plată e" : `${inPlus} plăți sunt`} în plus față de plata care a plătit comanda, iar banii ${inPlus === 1 ? "ei" : "lor"} sunt blocați pe cardul clientului. `
        + `${inPlus === 1 ? "Anuleaz-o" : "Anulează-le"} ${UNDE}, ${DECLARA}. De aici nu se poate anula.`,
    });
  }
  if (deHotarat === 1) {
    a.push({
      titlu: "LibraPay a aprobat o plată nelegată de comandă",
      text: "Banii sunt blocați pe cardul clientului, dar comanda nu a fost marcată plătită. Motivul și ce e de făcut sunt scrise mai jos, la plată, și în notificarea primită.",
    });
  } else if (deHotarat > 1) {
    a.push({
      titlu: `LibraPay a aprobat ${deHotarat} plăți nelegate de comandă`,
      text: `Clientul a plătit de ${deHotarat} ori: banii sunt blocați pe cardul lui pentru fiecare plată, dar comanda nu a fost marcată plătită. `
        + `${anuleazaRestul} Motivul fiecăreia e scris mai jos, la plată, și în notificările primite.`,
    });
  }
  if (peMarcata > 1) {
    a.push({
      titlu: "Comanda are mai multe plăți LibraPay aprobate",
      text: `Comanda a fost marcată plătită de mână, dar ${peMarcata} plăți LibraPay aprobate au rămas nelegate de ea, cu banii blocați pe cardul clientului pentru fiecare. ${anuleazaRestul}`,
    });
  }
  return a;
}
