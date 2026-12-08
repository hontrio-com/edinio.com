/**
 * Starile platilor LibraPay si regula despre bani. Modul PUR: aici se hotaraste, in alta parte se executa.
 *
 * ═══ CE SPUNE LIBRAPAY (manualul, IV.4.2; aceleasi campuri la intoarcerea clientului si in notificarea IPN) ═══
 *
 *   TRTYPE   „In payment authorization the value will always be zero”
 *   ACTION   0 = aprobata, 1 = duplicata, 2 = respinsa, 3 = eroare de procesare
 *   RC       codul ISO 8583 al bancii cardului: „00” = aprobata, orice altceva = eroare
 *   AMOUNT, CURRENCY, ORDER, DESC, TERMINAL   „valoarea trimisa in cerere”
 *   RRN, INT_REF, APPROVAL                    referintele tranzactiei (goale la un refuz)
 *
 * ═══ ⚠⚠ CE NU ARE LIBRAPAY, SI CE URMEAZA DE AICI ═══
 *
 * 1. NU EXISTA NICIUN API DE CITIT STAREA UNEI PLATI (in documentatia publica). La ceilalti procesatori, inainte de
 *    orice marcare se intreaba „cat s-a intors din plata asta?”. Aici nu avem pe cine intreba. Deci:
 *
 *      - comanda se marcheaza platita O SINGURA DATA, la PRIMA aprobare verificata, si numai daca vestea e PROASPATA
 *        (plata a pornit de cel mult cateva ore, dupa ceasul NOSTRU). Atunci banii n-au avut cand sa se intoarca;
 *      - o plata aprobata si NELEGATA de comanda (comanda anulata, alt total, veste tarzie...) nu se mai judeca
 *        niciodata singura. Fara garda asta, o plata veche, anulata intre timp de comerciant in Internet Banking, ar
 *        marca platita comanda de cum ea redevine potrivita (reactivata, total readus): o vanzare aratata ca
 *        incasata, cu banii deja la client. Omul hotaraste, din caseta platii;
 *      - o marcare PICATA tehnic (baza cazuta) se reia, dar tot numai cat vestea e proaspata.
 *
 * 2. APROBAREA E O PRE-AUTORIZARE (manualul bancii pentru Internet Banking): banii sunt blocati pe card, iar
 *    comerciantul ii incaseaza din Internet Banking (de mana, ori automat sub o suma aleasa de el). Neincasata,
 *    autorizarea se elibereaza singura dupa 30 de zile. Comanda se marcheaza „platita” la aprobare, ca la orice
 *    integrare LibraPay (asa fac si kitul lor, si platformele care il folosesc); incasarea ramane treaba omului, iar
 *    caseta platii i-o spune.
 *
 * 3. MESAJELE DE INCASARE (TRTYPE 21) SI DE ANULARE (24 total, 25 partial) NU SUNT IN MANUAL. Numerele vin dintr-o
 *    biblioteca neoficiala, iar daca LibraPay trimite ori nu o notificare la asemenea operatii nu stim. De aceea ele
 *    doar SE TIN MINTE si OPRESC (o anulare opreste marcarea automata); nu muta niciodata singure o comanda.
 */

export const STARI_PLATA_LIBRAPAY = ["creata", "autorizata", "respinsa", "expirata"] as const;
export type StarePlataLibrapay = (typeof STARI_PLATA_LIBRAPAY)[number];

/** Ce s-a hotarat despre comanda, pentru o plata aprobata. */
export const HOTARARI_LIBRAPAY = ["in_lucru", "marcata", "de_marcat", "nelegata"] as const;
export type HotarareLibrapay = (typeof HOTARARI_LIBRAPAY)[number];

export function esteStareLibrapay(v: unknown): v is StarePlataLibrapay {
  return typeof v === "string" && (STARI_PLATA_LIBRAPAY as readonly string[]).includes(v);
}

/**
 * Starea dupa o veste noua.
 *
 *   - `autorizata` e finala si bate orice: banii chiar sunt blocati, iar un refuz ori o expirare sosite dupa nu-i
 *     pot sterge. Ce se intampla apoi cu banii (incasare, anulare) se tine in coloane, nu in stare;
 *   - `respinsa` NU e finala fata de o aprobare: pe pagina LibraPay clientul poate incerca alt card pe acelasi ORDER;
 *   - `expirata` e a noastra (nicio veste in cateva ore): o veste adevarata o inlocuieste.
 */
export function treceLaLibrapay(curenta: StarePlataLibrapay, noua: StarePlataLibrapay): StarePlataLibrapay {
  if (curenta === "autorizata" || noua === "autorizata") return "autorizata";
  if (noua === "creata") return curenta;
  if (curenta === "respinsa") return "respinsa";
  return noua;
}

/* ─── Mesajul, citit camp cu camp ─────────────────────────────────────────── */

/** Campurile unui raspuns LibraPay DEJA VERIFICAT prin semnatura, ca text. */
export type MesajLibrapay = {
  terminal: string;
  trtype: string;
  order: string;
  amount: string;
  currency: string;
  desc: string;
  action: string;
  rc: string;
  message: string;
  rrn: string;
  intRef: string;
  approval: string;
  timestamp: string;
};

export type FelMesaj =
  /** Plata a fost aprobata: TRTYPE 0, ACTION 0 SI RC 00. Singurul fel care poate marca o comanda. */
  | "aprobare"
  /** Plata nu a fost aprobata (respinsa, eroare, timp expirat). */
  | "refuz"
  /** ACTION 1: LibraPay a mai vazut cererea asta. Nu spune nimic nou despre bani. */
  | "duplicat"
  /** Aprobata dupa un camp, respinsa dupa altul. Nu se ghiceste: nu marcheaza si nici nu respinge. */
  | "contradictoriu"
  /** TRTYPE 21, reusita: banii autorizati au fost incasati. */
  | "incasare"
  /** TRTYPE 24, reusita: plata a fost anulata toata. */
  | "anulare_totala"
  /** TRTYPE 25, reusita: s-a intors o parte. */
  | "anulare_partiala"
  /** O incasare ori o anulare care NU a reusit (ACTION ori RC spun eroare): nu s-a intamplat nimic cu banii. */
  | "operatie_esuata"
  /** Alt TRTYPE decat cele stiute. Nu se aplica. */
  | "necunoscut";

/**
 * Ce fel de veste e mesajul.
 *
 * ⚠ APROBAREA CERE TOATE TREI: TRTYPE „0”, ACTION „0” SI RC „00”. O biblioteca publica scrie „platita cand ACTION = 0
 * SAU RC = 00”; la bani, „sau” e gresit: un mesaj aprobat dupa un camp si respins dupa altul nu e o aprobare.
 *
 * ⚠ TRTYPE SE CITESTE. O incasare ori o anulare poarta si ele ACTION 0 si RC 00 („operatia a reusit”); fara TRTYPE,
 * o anulare reusita ar parea o plata aprobata.
 */
export function felulMesajului(m: Pick<MesajLibrapay, "trtype" | "action" | "rc">): FelMesaj {
  const trtype = m.trtype.trim();
  const action = m.action.trim();
  const rc = m.rc.trim();
  const reusita = action === "0" && rc === "00";

  if (trtype === "21") return reusita ? "incasare" : "operatie_esuata";
  if (trtype === "24") return reusita ? "anulare_totala" : "operatie_esuata";
  if (trtype === "25") return reusita ? "anulare_partiala" : "operatie_esuata";
  if (trtype !== "0" && trtype !== "") return "necunoscut";

  if (action === "1") return "duplicat";
  if (trtype === "0" && reusita) return "aprobare";
  /* De aici, mesajul NU e o aprobare. E un refuz curat numai daca niciun camp nu spune „aprobat”. */
  if (action === "0" || rc === "00") return "contradictoriu";
  return "refuz";
}

/* ─── Regula despre bani ──────────────────────────────────────────────────── */

/** Lei -> bani, cu rotunjire (o comanda de 24,13 lei = 2413). */
export function inBani(lei: unknown): number {
  const n = Number(lei);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/**
 * Cat de veche poate fi PORNIREA platii ca prima ei aprobare sa mai marcheze singura comanda. Dupa ceasul nostru
 * (`created_at` al platii), nu dupa `TIMESTAMP`-ul lor.
 *
 * Drumul cinstit cel mai lung: formularul se deschide in cel mult 20 de minute de la pornire, `TIMESTAMP`-ul lui e
 * primit de LibraPay o ora (manualul, IV.1), clientul plateste, iar notificarea vine dupa un timp pe care manualul nu
 * il spune. Singura cifra publica e din ghidul MerchantPro, despre confirmarea unei INCASARI: vine pe adresa de
 * notificare „in aproximativ 20 de minute”. Trei ore le cuprind pe toate, cu rezerva. O veste mai tarzie nu e pierduta:
 * comerciantul e anuntat sa verifice plata in Internet Banking si sa marcheze comanda de mana.
 */
export const FEREASTRA_PROASPETIMII_MS = 3 * 3600_000;

/** Comanda Edinio, asa cum o vede regula. `null` = stearsa. */
export type ComandaPentruBani = {
  status: string | null;
  payment_status: string | null;
  payment_method: string | null;
  total: number | string | null;
  librapay_order: string | null;
} | null;

export type MotivNelegare =
  | "alta_suma" | "comanda_stearsa" | "plata_in_plus" | "comanda_anulata" | "alta_metoda" | "total_schimbat"
  | "bani_intorsi" | "veste_tarzie";

export type DecizieBani =
  /** Aprobare proaspata pe o comanda in regula: se marcheaza platita (`finalizeazaPlataComenzii`, idempotenta). */
  | { fel: "marcheaza_platita" }
  /** Comanda e deja platita CHIAR prin plata asta. Nimic. */
  | { fel: "deja_platita" }
  /** Plata e aprobata, dar comanda NU se atinge. `tacut`: nu mai e nimic de cerut (banii s-au intors toti). */
  | { fel: "nelegata"; motiv: MotivNelegare; tacut: boolean };

const anulata = (status: string | null) => status === "cancelled" || status === "refunded";
const platita = (ps: string | null) => ps === "paid" || ps === "refunded";

/** Din plata s-au intors TOTI banii, cat stim noi. `null` (o anulare cu suma nestiuta) nu e „toti”. */
export function toataIntoarsa(p: { sumaBani: number; intorsBani: number | null }): boolean {
  return p.intorsBani !== null && p.sumaBani > 0 && p.intorsBani >= p.sumaBani;
}

/**
 * Cat stim ca s-a intors, dupa un mesaj de anulare REUSITA.
 *
 *   - anulare totala: toata suma;
 *   - anulare partiala: `null`, adica „s-a intors ceva, nu stim cat”. Suma din mesaj nu se crede: nu stim daca e
 *     partea intoarsa ori suma platii (mesajul nu e in manual). `null` opreste marcarea, dar nu spune „toti banii”.
 */
export function intorsDupaAnulare(p: { sumaBani: number; intorsBani: number | null; totala: boolean }): number | null {
  if (p.totala) return p.sumaBani;
  return toataIntoarsa(p) ? p.intorsBani : null;
}

/**
 * Ce facem cu comanda la o plata APROBATA. Se cheama o singura data pe plata (la prima aprobare) si, daca marcarea a
 * picat tehnic, la reluarea ei.
 *
 * ═══ HOTARARILE, IN ORDINE, SI DE CE ═══
 *
 * 1. ⚠ SUMA APROBATA = SUMA CERUTA, in lei. LibraPay intoarce „valoarea trimisa”, semnata; daca tot difera (ori nu se
 *    poate citi), comanda nu se atinge. „Nu stiu” nu e „aceeasi suma”.
 * 2. Comanda STEARSA: nu avem ce marca.
 * 3. ⚠ PLATA IN PLUS. Comanda deja platita prin altceva (alta plata LibraPay, alta metoda, marcata de mana): banii
 *    sunt blocati a doua oara. Platita chiar prin plata asta: nimic de facut.
 * 4. ⚠ BANII INTORSI TOTI: plata nu mai are ce cere si nu mai marcheaza nimic. Tacut.
 * 5. ⚠ COMANDA ANULATA NU SE MARCHEAZA PLATITA: ar porni facturarea automata si ar aparea ca vanzare.
 * 6. Comanda cu ALTA metoda de plata intre timp: nu se marcheaza.
 * 7. ⚠ TOTALUL DE ACUM = SUMA CERUTA. O comanda editata dupa pornirea platii are alt total, iar o plata cu alta suma
 *    nu inchide comanda (ca la Revolut, tbi si PayU).
 * 8. ⚠⚠ ORICE BAN INTORS OPRESTE MARCAREA: `!== 0`, nu `> 0`. `null` („s-a intors ceva, nu stim cat”) opreste si el.
 * 9. ⚠⚠ VESTEA TARZIE NU MARCHEAZA. Vezi capul fisierului: fara un API de intrebat, prospetimea e singura dovada ca
 *    banii n-au avut cand sa se intoarca. O varsta necitibila e „tarzie”.
 */
export function hotarasteBanii(p: {
  ordin: string;
  /** Ce am cerut la pornirea platii. */
  sumaCerutaBani: number;
  monedaCeruta: string;
  /** Ce spune LibraPay ca a aprobat. `null` = necitibil. */
  sumaAprobataBani: number | null;
  monedaAprobata: string;
  /** Cat stim ca s-a intors: 0 = nicio anulare vazuta; `null` = o anulare vazuta, suma nestiuta. */
  intorsBani: number | null;
  /** Cat a trecut de la pornirea platii, dupa ceasul nostru. */
  varstaMs: number;
  comanda: ComandaPentruBani;
}): DecizieBani {
  const altaSuma = p.sumaAprobataBani === null
    || p.sumaAprobataBani !== p.sumaCerutaBani
    || (p.monedaAprobata || "").toUpperCase() !== (p.monedaCeruta || "").toUpperCase();
  if (altaSuma) return { fel: "nelegata", motiv: "alta_suma", tacut: false };

  const toata = toataIntoarsa({ sumaBani: p.sumaCerutaBani, intorsBani: p.intorsBani });

  const c = p.comanda;
  if (!c) return { fel: "nelegata", motiv: toata ? "bani_intorsi" : "comanda_stearsa", tacut: toata };

  if (platita(c.payment_status)) {
    if (c.librapay_order && c.librapay_order === p.ordin) return { fel: "deja_platita" };
    return { fel: "nelegata", motiv: toata ? "bani_intorsi" : "plata_in_plus", tacut: toata };
  }
  if (toata) return { fel: "nelegata", motiv: "bani_intorsi", tacut: true };
  if (anulata(c.status)) return { fel: "nelegata", motiv: "comanda_anulata", tacut: false };
  if (c.payment_method !== "librapay") return { fel: "nelegata", motiv: "alta_metoda", tacut: false };
  if (inBani(c.total) !== p.sumaCerutaBani) return { fel: "nelegata", motiv: "total_schimbat", tacut: false };

  /* `!== 0`, nu `> 0`: si `null`, si o valoare necitibila opresc marcarea. La bani, „nu stiu” nu inseamna „nimic intors”. */
  if (p.intorsBani !== 0) return { fel: "nelegata", motiv: "bani_intorsi", tacut: false };
  /* Negat anume: `NaN <= x` e fals, deci o varsta necitibila cade tot aici. */
  if (!(p.varstaMs >= 0 && p.varstaMs <= FEREASTRA_PROASPETIMII_MS)) return { fel: "nelegata", motiv: "veste_tarzie", tacut: false };

  return { fel: "marcheaza_platita" };
}

/* ─── Cuvintele ───────────────────────────────────────────────────────────── */

/** Pentru panou: fiecare stare, in cuvintele comerciantului. */
export const ETICHETA_STARE_LIBRAPAY: Record<StarePlataLibrapay, string> = {
  creata: "Clientul are pagina de plată",
  autorizata: "Aprobată",
  respinsa: "Refuzată",
  expirata: "Neterminată",
};

/** De ce o plata aprobata nu a marcat comanda, pe scurt (caseta platii). */
export const ETICHETA_MOTIV_LIBRAPAY: Record<MotivNelegare, string> = {
  alta_suma: "LibraPay a aprobat altă sumă decât cea cerută",
  comanda_stearsa: "comanda a fost ștearsă",
  plata_in_plus: "comanda era deja plătită",
  comanda_anulata: "comanda era anulată",
  alta_metoda: "comanda avea altă metodă de plată",
  total_schimbat: "totalul comenzii s-a schimbat după pornirea plății",
  bani_intorsi: "din plată s-au întors bani",
  veste_tarzie: "confirmarea a ajuns prea târziu ca să fie aplicată automat",
};

/**
 * Ce inseamna codul bancii (RC), pentru comerciant. Din manual sunt doar 00, 19 si 51; restul sunt intelesurile
 * obisnuite ale standardului ISO 8583, date ca indrumare langa mesajul LibraPay, nu in locul lui.
 */
const EXPLICATII_RC: Record<string, string> = {
  "05": "banca emitentă a refuzat plata",
  "14": "număr de card nevalid",
  "19": "autentificare eșuată",
  "41": "card declarat pierdut",
  "43": "card declarat furat",
  "51": "fonduri insuficiente",
  "54": "card expirat",
  "57": "tranzacție nepermisă pentru acest card",
  "61": "limita de sumă a cardului a fost depășită",
  "65": "limita de tranzacții a cardului a fost depășită",
  "91": "banca emitentă nu a răspuns",
  "96": "eroare de sistem la procesare",
  "990": "timpul pentru plată a expirat",
};

export function explicatieRc(rc: string | null | undefined): string | null {
  return EXPLICATII_RC[(rc ?? "").trim()] ?? null;
}

/**
 * De ce n-a mers plata, in cuvintele CUMPARATORULUI (vitrina: fara diacritice). Numai cauzele pe care le poate
 * indrepta el; restul primesc textul general.
 */
export function motivPentruClient(rc: string | null | undefined): string {
  switch ((rc ?? "").trim()) {
    case "51": return "Plata a fost refuzata: fonduri insuficiente pe card. Poti incerca din nou cu alt card sau alege alta metoda de plata.";
    case "54": return "Plata a fost refuzata: cardul este expirat. Poti incerca din nou cu alt card sau alege alta metoda de plata.";
    case "990": return "Timpul pentru plata a expirat. Poti incerca din nou sau alege alta metoda de plata.";
    default: return "Plata nu a fost finalizata. Poti incerca din nou sau alege alta metoda de plata.";
  }
}
