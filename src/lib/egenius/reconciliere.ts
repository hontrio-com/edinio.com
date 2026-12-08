/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: reconcilierea e chemata numai din ruta de cron, care isi verifica
 * secretul si ii da clientul de SISTEM. Sta aici, nu in ruta, ca sa poata fi RULATA in probe, cu baza din memorie si
 * cu banca inlocuita la nivel de `fetch` (`reconciliere.test.ts`): regulile cronului (cine se intreaba, cand, ce se
 * inchide si ce nu) se probeaza prin executie, nu doar prin recensamantul textului.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { consumaLimita } from "@/lib/utils/limita-durabila";
import { citesteConfigEgenius, type EgeniusConfig } from "./config";
import { STARI_DESCHISE_EGENIUS, ZILE_PLATA_DESCHISA_EGENIUS, socotealaTacerilorEgenius } from "./stari";
import {
  MOTIV_PORNIRE_NEINCHEIATA, configPotrivita, inchidePlataDeschisaEgenius, intoarsaToata, intreabaSiAplicaEgenius, sesiuneaAMurit,
  spuneCaEgeniusNuRaspunde, succesulPaginiiTine, type RandPlata, type RezultatIntrebare,
} from "./server";

type Admin = SupabaseClient<Database>;

/**
 * Reconcilierea UniCredit eGenius: sase treceri. Fisa: `docs/plati/EGENIUS.md`.
 *
 * ⚠⚠ CRONUL E DRUMUL, NU DOAR O PLASA. Notificarea bancii e optionala si, chiar pornita, e numai un semnal (ghidul ei:
 * nu e pentru sisteme critice ori reconciliere). O plata se afla numai INTREBAND: la intoarcerea clientului, la
 * reincercare, la un semnal, din butonul din panou si de aici. Un client care plateste si inchide fereastra inainte
 * de intoarcere, intr-un magazin fara notificari, ajunge pe comanda NUMAI prin trecerea 2.
 *
 * ═══ 1. PLATILE CU SEMNUL „DE INTREBAT ACUM” ═══
 *
 * `notificata_la` il pun notificarea bancii si o rambursare pornita din panou care nu se vede inca la banca. Ruta
 * notificarii intreaba ea insasi banca; semnul ramane numai daca intrebarea aceea n-a dus la nimic (ori n-a mai
 * apucat). Atunci plata se intreaba aici la fiecare rulare in prima ora a semnului, apoi din ora in ora o zi, apoi la
 * sase ore, cel mult trei zile. Semnul il sterge prima citire aplicata inceputa dupa el (`aplicaCitireaEgenius`).
 *
 * ═══ 2. PLATILE DESCHISE SE INTREABA PANA SE AFLA CE S-A INTAMPLAT CU ELE ═══
 *
 * La fiecare rulare (zece minute) cat pagina bancii mai poate fi folosita (o ora de la pornire, cu o marja), apoi din
 * ora in ora o zi, la sase ore trei zile, apoi zilnic, cel mult 15 zile. Raspunsul trece prin aceeasi regula ca la
 * intoarcere: platita -> comanda platita; fara bani dupa moartea paginii -> `expirata` ori `respinsa`.
 *
 * ⚠ O plata NU iese din starile deschise fara un raspuns de la banca. Daca banca nu raspunde, plata ramane la rand,
 * iar dupa sase ore comerciantul afla (o data pe zi, cu numerele comenzilor) ca are de verificat in portalul bancii.
 *
 * ═══ 3. O PLATA INCASATA NU RAMANE NEMARCATA DIN CAUZA NOASTRA ═══
 *
 * Starea „platita” se scrie inaintea marcarii comenzii. Daca baza cade intre ele, plata e incasata si comanda
 * „neplatita”. Platile incasate ale caror comenzi au ramas neplatite se intreaba din nou si regula se reia, cu
 * aceleasi garzi. Candidatele se aleg IN BAZA (`orders!inner` cu filtre); cele din care s-au intors bani ori care
 * sunt contestate nu mai marcheaza singure nimic, deci nu intra.
 *
 * ═══ 4. „NU STIM CAT S-A INTORS” NU RAMANE ASA ═══
 *
 * O rambursare in curs la banca (pornita din panou ori din portal) lasa plata cu `intors_bani` NULL: nu mai marcheaza
 * nicio comanda si nu se mai poate rambursa din panou pana se lamureste. Se intreaba la fiecare rulare in prima ora de
 * cand nu stim, din ora in ora o zi, la sase ore o saptamana; dupa aceea ramane pe seama pazei (trecerea 6).
 *
 * ═══ 5. O PLATA INCHISA FARA BANI SE MAI INTREABA (plasa) ═══
 *
 * Un rand se inchide `expirata` ori `respinsa` dupa ce clientul s-a intors fara sa plateasca ori dupa timpul paginii.
 * Dar pagina bancii poate fi inca deschisa la client (s-a intors cu „inapoi”, are alta fila), iar durata ei la banca
 * e nemasurata; nemasurat e si cititul lui „comanda necunoscuta” (fisa, „Ce nu stim”). Deci randul inchis se mai
 * intreaba: la fiecare rulare cat pagina mai poate fi folosita, apoi din ora in ora, apoi la sase ore, o zi de la
 * pornire. `platita` bate orice stare (`treceLaEgenius`).
 *
 * ═══ 6. ⚠⚠ BANII CARE S-AU INTORS (paza) ═══
 *
 * O rambursare facuta din portalul bancii si o contestatie se afla sigur numai intreband. TOATE platile incasate din
 * ultimele 120 de zile stau la rand dupa `interogata_la`, cea mai de demult intrebata intai: si cele in plus ori
 * nelegate de comanda. Cu volumul scade doar ritmul, nu acoperirea. Regula e cea comuna
 * (`lib/plati/banii-s-au-intors.ts`, chemata din `aplicaCitireaEgenius`).
 *
 * ⚠ NIMIC NU RAMANE IN CAPUL RANDULUI. O plata care nu se poate intreba acum (magazin deconectat, alt ID de
 * comerciant, date de acces refuzate) ori la care banca n-a raspuns isi lasa locul. O plata din care s-au intors TOTI
 * banii iese din rand de tot.
 *
 * ⚠ `interogata_la` E LOCUL DIN RAND, nu doar „cand am intrebat ultima oara”: `amana` il pune si in viitor.
 *
 * ⚠ CAND BANCA TACE, NU O MAI INTREBAM IN RULAREA ASTA. Fiecare intrebare fara raspuns asteapta pana la 25 de
 * secunde; dupa trei la rand, restul raman pentru rularea urmatoare. O singura socoteala: conturile de test si cele
 * reale sunt pe aceeasi gazda a bancii (`socotealaTacerilorEgenius`).
 *
 * ⚠ LOCURILE UNEI RULARI SE IMPART intre treceri (`imparte`): niciuna nu le ia pe toate.
 */

const ACTIUNE = "egenius-reconciliere";
const MAX_INTREBARI = 50;
const MAX_PAZA = 60;

const MIN = 60_000;
const ORA = 3600_000;
const ZI = 86_400_000;

/** Cat timp se intreaba o plata deschisa (cat mai poate tine banca o pre-autorizare, cu o margine: `stari.ts`). */
const ZILE_DESCHISE = ZILE_PLATA_DESCHISA_EGENIUS;
/** Cat timp se tine seama de semnul „de intrebat acum”. Dupa aceea plata ramane pe seama celorlalte treceri. */
const ZILE_SEMN = 3;
/** O plata „creata” fara raspunsul bancii mai veche de atat nu mai are cum sa fie platita: clientul n-a primit pagina. */
const CREATA_UITATA_MS = 2 * ORA;
/**
 * Pana cand se intreaba o plata deschisa la FIECARE rulare: cat mai poate fi folosita pagina bancii (o ora de la
 * pornire, `sesiuneaAMurit`), cu o marja. O plata facuta pe pagina ajunge astfel pe comanda in cel mult zece minute.
 */
const PAGINA_CU_MARJA_MS = 75 * MIN;
/**
 * Pauza treptelor „la fiecare rulare”. Cronul ruleaza din zece in zece minute; pauza e numai paza impotriva unei
 * rulari dublate si a unei plati pe care tocmai a scris-o alt cititor (intoarcerea clientului, notificarea).
 *
 * ⚠ SAPTE MINUTE, NU NOUA. Pauza se socoteste de la scrierea randului, iar scrierea vine DUPA intrebare: intr-o rulare
 * inceata (banca raspunde greu, fiecare intrebare asteapta pana la 25 de secunde) randul e scris la un minut si ceva
 * de la pornire. Cu noua minute, rularea urmatoare l-ar gasi „abia intrebat” si l-ar sari: o plata facuta pe pagina
 * bancii ar ajunge pe comanda in douazeci de minute, nu in zece.
 */
const LA_FIECARE_RULARE_MS = 7 * MIN;
/** Cat timp se mai intreaba o plata inchisa fara bani (expirata ori respinsa), de la pornirea ei. */
const INCHISA_PLASA_MS = 26 * ORA;
/**
 * Cat timp se cauta platile incasate cu comanda nemarcata: cat mai poate fi incasata o pre-autorizare din portalul
 * bancii, plus o zi (banii unei pre-autorizari intra la incasare, nu la pornire).
 */
const ZILE_NEMARCATE = ZILE_PLATA_DESCHISA_EGENIUS + 1;
/**
 * Cat timp se pazeste o plata incasata pentru bani intorsi: 120 de zile, ca la ceilalti procesatori. E ALEGEREA
 * NOASTRA (ghidul bancii nu da un termen pentru rambursare). O rambursare facuta din portal dupa fereastra asta nu
 * mai e aflata (limita din fisa).
 */
const ZILE_PAZA = 120;
/** Baza randului de paza: `amana` socoteste fata de ea. */
const PAZA_LA_MS = 3 * ORA;
/** Dupa o intrebare fara raspuns: plata trece la coada randului si se reia peste atat. */
const PAZA_REIA_MS = 20 * MIN;
/** Paza incepe la o jumatate de ora de la pornirea platii: mai devreme o intreaba oricum celelalte treceri. */
const PAZA_DUPA_MS = 30 * MIN;
/** De cand nu am aflat nimic despre o plata deschisa, ca sa afle si comerciantul. */
const FARA_RASPUNS_DE_SPUS_MS = 6 * ORA;

/**
 * Cat asteapta o plata cu semnul „de intrebat acum” dupa o intrebare care n-a dus la nimic, dupa varsta semnului.
 * Zero = se intreaba la fiecare rulare.
 */
export function linisteaSemnului(varstaSemnului: number): number {
  if (varstaSemnului < ORA) return 0;
  if (varstaSemnului < ZI) return 55 * MIN;
  return 6 * ORA;
}

/**
 * Cat asteapta o plata deschisa intre doua intrebari, dupa varsta ei.
 *
 * O pre-autorizare nu se stinge singura in cateva minute: asteapta ca omul s-o incaseze din portalul bancii. Se
 * intreaba din ora in ora in prima zi, apoi la sase ore, ca incasarea sa ajunga pe comanda in aceeasi zi.
 */
export function linisteaDeschisei(stare: string, varsta: number): number {
  if (stare === "preautorizata") return varsta < ZI ? 55 * MIN : 6 * ORA;
  if (varsta < PAGINA_CU_MARJA_MS) return LA_FIECARE_RULARE_MS;
  if (varsta < ZI) return 55 * MIN;
  if (varsta < 3 * ZI) return 6 * ORA;
  return ZI;
}

/**
 * Cat asteapta intre doua intrebari o plata incasata a carei comanda a ramas nemarcata, dupa varsta ei.
 *
 * ⚠ CU PAUZA, ca platile deschise: plata unei comenzi editate dupa pornire (alt total) nu se leaga niciodata singura,
 * iar fara pauza banca ar fi intrebata la FIECARE rulare, zile la rand.
 */
export function linisteaNemarcatei(varsta: number): number {
  return varsta < ZI ? 14 * MIN : 3 * ORA;
}

/**
 * Cat asteapta intre doua intrebari o plata despre care nu stim cat s-a intors, dupa DE CAND nu stim. `null` = nu se
 * mai intreaba aici: ramane pe seama pazei.
 */
export function linisteaNestiutei(deCat: number): number | null {
  if (deCat < ORA) return LA_FIECARE_RULARE_MS;
  if (deCat < ZI) return 55 * MIN;
  if (deCat < 7 * ZI) return 6 * ORA;
  return null;
}

/**
 * Cat asteapta intre doua intrebari o plata inchisa fara bani. Cat pagina bancii mai poate fi folosita, clientul
 * inca poate plati pe ea: se intreaba la fiecare rulare. Apoi din ora in ora, pana la trei ore de la pornire, apoi la
 * sase ore.
 */
export function linisteaInchisei(p: Pick<RandPlata, "valabila_pana" | "created_at">, acum: number): number {
  if (!sesiuneaAMurit(p, acum)) return LA_FIECARE_RULARE_MS;
  return acum - Date.parse(p.created_at) < 3 * ORA ? 55 * MIN : 6 * ORA;
}

/** Cat de des se intreaba o plata incasata despre bani intorsi, dupa varsta ei. */
export function cadentaPazei(varsta: number): number {
  if (varsta < 2 * ZI) return 3 * ORA;
  if (varsta < 30 * ZI) return 12 * ORA;
  return ZI;
}

/**
 * De cand tine randul „nu stim cat s-a intors”: clipa ultimei intrari din istoric care a schimbat suma intoarsa.
 * ⚠ De chemat numai pentru un rand care TINE „nu stim cat” (`intors_bani` NULL).
 *
 * `intors_bani` il scrie numai o citire aplicata, odata cu intrarea ei din istoric (`aplicaCitireaEgenius`). Cand
 * intrarea spune „necunoscut”, de atunci nu stim. Cand spune o SUMA iar randul tine totusi NULL, vestea despre suma
 * aceea n-a putut fi dusa la capat si scrierea a fost data inapoi (`faEfectul`): tot de atunci e de intrebat din nou,
 * si repede. `null` = nu se poate afla din istoric (intrarea a iesit din cele pastrate): plata ramane pe seama pazei.
 */
export function deCandNuSeStie(istoric: Json): number | null {
  const lista = Array.isArray(istoric) ? istoric : [];
  for (let i = lista.length - 1; i >= 0; i--) {
    const x = lista[i];
    if (!x || typeof x !== "object" || Array.isArray(x) || !("intors" in x)) continue;
    const la = typeof x.la === "string" ? Date.parse(x.la) : NaN;
    return Number.isFinite(la) ? la : null;
  }
  return null;
}

type CuComanda = RandPlata & { orders: { status: string | null; payment_status: string | null; payment_method: string | null } | null };

/**
 * Locurile unei rulari se impart intre treceri, ca niciuna sa nu le ia pe toate (o zi cu multe plati deschise nu are
 * voie sa tina la coada o plata incasata si nemarcata). Ce ramane liber se da in ordinea trecerilor.
 */
export function imparte<T>(max: number, ...grupe: readonly (readonly [readonly T[], number])[]): T[] {
  const alese: T[] = [];
  const rest: T[] = [];
  for (const [lista, parte] of grupe) {
    alese.push(...lista.slice(0, parte));
    rest.push(...lista.slice(parte));
  }
  return [...alese, ...rest].slice(0, max);
}

/** Ce intoarce o rulare. `ok: false` = platile nu s-au putut citi: ruta raspunde 503, ca programatorul sa vada caderea. */
export type RezultatReconciliere =
  | {
    ok: true;
    /** Platile deschise citite (nu toate se intreaba: fiecare are pauza ei). */
    cercetate: number;
    /** Intrebari aplicate in trecerile 1-5; `pazite` le numara pe cele din paza (trecerea 6). */
    intrebate: number;
    /** Plati „creata” fara raspunsul bancii, inchise. */
    uitate: number;
    /** Plati deschise inchise fara bani in rularea asta. */
    inchise: number;
    /** Plati incasate ale caror comenzi erau nemarcate si au fost marcate acum. */
    legate: number;
    pazite: number;
    /** Plati la care rularea a schimbat ce stim despre banii intorsi (`intorsSchimbat`: bani noi, ori „nimic” dupa „nu stim cat”). */
    intoarse: number;
    /** Plati ramase pentru rularea urmatoare (neintrebate, ori intrebate fara un raspuns de folosit). */
    sarite: number;
  }
  | { ok: false; error: "citire esuata" };

/**
 * O rulare a reconcilierii. `admin` e clientul de SISTEM: ruta de cron il da dupa ce si-a verificat secretul.
 * `bugetMs` = cat timp mai porneste rularea intrebari noi. Ruta il socoteste din `maxDuration`, ca ultima intrebare
 * pornita (un apel de cel mult 25 de secunde, apoi scrierile) sa aiba loc sa se termine.
 */
export async function reconciliazaEgenius(admin: Admin, optiuni: { bugetMs: number }): Promise<RezultatReconciliere> {
  const inceput = Date.now();
  const termen = inceput + optiuni.bugetMs;
  const iso = (ms: number) => new Date(ms).toISOString();

  const [notificate, deschise, nemarcate, nestiute, inchiseFaraBani] = await Promise.all([
    /*
     * ⚠ CELE MAI NOI SEMNE INTAI. Semnele care nu se pot stinge (magazin deconectat, banca tacuta) stau pana la trei
     * zile; luate de la cel mai vechi, o suta dintre ele ar tine afara din lista orice semn nou. Platile fara semn nu
     * trec de `gte` (NULL nu trece de nicio comparatie).
     */
    admin
      .from("egenius_plati")
      .select("*")
      .gte("notificata_la", iso(inceput - ZILE_SEMN * ZI))
      .order("notificata_la", { ascending: false })
      .limit(200),
    admin
      .from("egenius_plati")
      .select("*")
      .in("stare", [...STARI_DESCHISE_EGENIUS])
      .gte("created_at", iso(inceput - ZILE_DESCHISE * ZI))
      .order("updated_at", { ascending: true })
      .limit(500),
    /*
     * ⚠ NUMAI CANDIDATELE, ALESE IN BAZA: plata incasata, din care nu stim sa se fi intors nimic si necontestata, a
     * unei comenzi eGenius inca neplatite si neanulate. `updated_at` il muta fiecare scriere, deci o lista „cele mai
     * vechi 200 de plati incasate” ar tine la coada tocmai plata nemarcata.
     */
    admin
      .from("egenius_plati")
      .select("*, orders!inner(status, payment_status, payment_method)")
      .eq("stare", "platita")
      .eq("intors_bani", 0)
      .eq("contestata", false)
      .gte("created_at", iso(inceput - ZILE_NEMARCATE * ZI))
      .eq("orders.payment_method", "egenius")
      .not("orders.payment_status", "in", "(paid,refunded)")
      .not("orders.status", "in", "(cancelled,refunded)")
      .order("updated_at", { ascending: true })
      .limit(200),
    admin
      .from("egenius_plati")
      .select("*")
      .eq("stare", "platita")
      .is("intors_bani", null)
      .gte("created_at", iso(inceput - ZILE_PAZA * ZI))
      .order("updated_at", { ascending: true })
      .limit(100),
    admin
      .from("egenius_plati")
      .select("*")
      .in("stare", ["expirata", "respinsa"])
      .gte("created_at", iso(inceput - INCHISA_PLASA_MS))
      .order("updated_at", { ascending: true })
      .limit(200),
  ]);
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: o baza cazuta n-are voie sa arate ca „nimic de facut”. */
  const eCitire = notificate.error ?? deschise.error ?? nemarcate.error ?? nestiute.error ?? inchiseFaraBani.error;
  if (eCitire) {
    await logError({ action: ACTIUNE, message: `citirea platilor a esuat: ${eCitire.message}`, severity: "critical" });
    return { ok: false, error: "citire esuata" };
  }

  const configuri = new Map<string, EgeniusConfig | null>();
  /** Configurarea magazinului: `null` = fara UniCredit eGenius; `undefined` = setarile nu s-au putut citi acum. */
  const configul = async (businessId: string): Promise<EgeniusConfig | null | undefined> => {
    if (!configuri.has(businessId)) {
      const { data: st, error } = await admin.from("store_settings").select("egenius_config").eq("business_id", businessId).maybeSingle();
      if (error) return undefined;
      configuri.set(businessId, st?.egenius_config ? citesteConfigEgenius(st.egenius_config) : null);
    }
    return configuri.get(businessId);
  };

  let intrebate = 0;
  let uitate = 0;
  let inchise = 0;
  let legate = 0;
  let pazite = 0;
  let intoarse = 0;
  let sarite = 0;
  /* Intrebarile la rand ramase fara raspuns: banca tace, deci restul platilor raman pentru rularea urmatoare. */
  const taceri = socotealaTacerilorEgenius();
  const gata = () => Date.now() > termen || taceri.oprit();
  /** Platile despre care banca a raspuns limpede in rularea asta (randurile citite la inceput nu le mai arata starea noua). */
  const lamurite = new Set<string>();
  /** Platile la care intrebarea din rularea asta n-a dus la nimic: paza nu le mai intreaba a doua oara. */
  const incercate = new Set<string>();
  /** Platile DESCHISE la care intrebarea din rularea asta n-a dus la nimic, pe magazine. */
  const neverificate = new Map<string, Set<string>>();
  const ramaneNeverificata = (p: RandPlata) => {
    const ale = neverificate.get(p.business_id) ?? new Set<string>();
    ale.add(p.id);
    neverificate.set(p.business_id, ale);
  };

  /**
   * O intrebare care n-a dus la nimic, pentru socoteala tacerilor: fara raspuns (de la banca ori de la baza) e tacere;
   * un raspuns neinteles si un refuz sunt raspunsuri. Refuzul de acces a pus deja intrerupatorul si i-a scris
   * comerciantului (`intreabaSiAplicaEgenius`); raspunsul neinteles a lasat deja urma lui (`aplicaCitireaEgenius`).
   *
   * ⚠ Un refuz care NU e al datelor de acces e semn ca citim gresit un raspuns al bancii (cel pentru o comanda fara
   * nicio incercare e nemasurat: fisa, „Ce nu stim”). Plata ramane la rand si intrebata; urma e pentru noi, cel mult
   * una la sase ore pe magazin.
   */
  const faraRaspunsDeFolosit = async (p: RandPlata, r: Exclude<RezultatIntrebare, { fel: "aplicata" }>) => {
    if (r.fel === "reincearca") taceri.tace();
    else if (r.fel === "nelamurita" || r.fel === "refuz") taceri.raspunde();
    if (r.fel === "refuz" && !r.deAcces && (await consumaLimita(`egenius-refuz-intrebare:${p.business_id}`, 1, 6 * 3600)).permis) {
      await logError({
        action: ACTIUNE,
        message: `UniCredit eGenius a refuzat intrebarea despre o plata: ${r.mesaj}`,
        details: { plata: p.id, stare: p.stare },
        businessId: p.business_id,
        severity: "error",
      });
    }
  };

  /**
   * Randul isi lasa locul: scrierea muta `updated_at` (declansatorul), deci plata trece la coada si asteapta pauza
   * ei obisnuita, in loc sa ramana in capul listei, in fata celorlalte magazine.
   */
  const atinge = async (id: string) => {
    await admin.from("egenius_plati").update({ interogata_la: new Date().toISOString() }).eq("id", id);
  };
  /**
   * Locul platii in randul de paza (trecerea 6): urmatoarea intrebare a pazei vine peste `pesteMs`. Scrierea muta si
   * `updated_at`, ca `atinge`.
   */
  const amana = async (id: string, pesteMs: number) => {
    await admin.from("egenius_plati").update({ interogata_la: iso(Date.now() - PAZA_LA_MS + pesteMs) }).eq("id", id);
  };

  const toateDeschise = (deschise.data ?? []) as RandPlata[];
  /* O plata sta intr-o singura trecere: prima care o cere, in ordinea de mai jos. */
  const puse = new Set<string>();
  const laRandul = (lista: RandPlata[], p: RandPlata) => {
    lista.push(p);
    puse.add(p.id);
  };

  // ─── 1. Platile cu semnul „de intrebat acum” ───────────────────────────────
  const semnateLaRand: RandPlata[] = [];
  for (const p of (notificate.data ?? []) as RandPlata[]) {
    /* Fara sesiune plata n-a pornit la banca: nu e nimic de intrebat, orice ar spune semnul. */
    if (!p.sesiune_id || !p.notificata_la) continue;
    const liniste = linisteaSemnului(inceput - Date.parse(p.notificata_la));
    if (liniste > 0 && inceput - Date.parse(p.updated_at) <= liniste) continue;
    laRandul(semnateLaRand, p);
  }
  // ─── 2. Platile deschise ───────────────────────────────────────────────────
  const deschiseLaRand: RandPlata[] = [];
  for (const p of toateDeschise) {
    const varsta = inceput - Date.parse(p.created_at);
    if (!p.sesiune_id) {
      /* Functia de pornire a murit inainte de raspunsul bancii: clientul n-a primit nicio pagina de plata. */
      if (p.stare === "creata" && varsta > CREATA_UITATA_MS
        && await inchidePlataDeschisaEgenius(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)) uitate++;
      continue;
    }
    if (puse.has(p.id)) continue;
    if (inceput - Date.parse(p.updated_at) > linisteaDeschisei(p.stare, varsta)) laRandul(deschiseLaRand, p);
  }
  // ─── 3. Plati incasate ale caror comenzi au ramas neplatite ────────────────
  /* Conditiile sunt si in interogare (acolo se aleg candidatele); aici raman ca a doua paza, pe randul citit. */
  const nemarcateLaRand: RandPlata[] = [];
  for (const p of (nemarcate.data ?? []) as CuComanda[]) {
    if (puse.has(p.id) || !p.sesiune_id || p.intors_bani === null || Number(p.intors_bani) !== 0 || p.contestata) continue;
    if (!p.orders || p.orders.payment_method !== "egenius" || p.orders.status === "cancelled" || p.orders.status === "refunded"
      || p.orders.payment_status === "paid" || p.orders.payment_status === "refunded") continue;
    if (inceput - Date.parse(p.updated_at) > linisteaNemarcatei(inceput - Date.parse(p.created_at))) laRandul(nemarcateLaRand, p);
  }
  // ─── 4. Plati despre care nu stim cat s-a intors ───────────────────────────
  const nestiuteLaRand: RandPlata[] = [];
  for (const p of (nestiute.data ?? []) as RandPlata[]) {
    if (puse.has(p.id) || !p.sesiune_id || p.intors_bani !== null) continue;
    const deCand = deCandNuSeStie(p.istoric);
    const liniste = deCand === null ? null : linisteaNestiutei(inceput - deCand);
    if (liniste !== null && inceput - Date.parse(p.updated_at) > liniste) laRandul(nestiuteLaRand, p);
  }
  // ─── 5. Platile inchise fara bani: expirate ori respinse (plasa) ───────────
  const inchiseLaRand: RandPlata[] = [];
  for (const p of (inchiseFaraBani.data ?? []) as RandPlata[]) {
    if (puse.has(p.id) || !p.sesiune_id) continue;
    if (inceput - Date.parse(p.updated_at) > linisteaInchisei(p, inceput)) laRandul(inchiseLaRand, p);
  }

  const laRand = semnateLaRand.length + deschiseLaRand.length + nemarcateLaRand.length + nestiuteLaRand.length + inchiseLaRand.length;
  const deIntrebat = imparte<RandPlata>(
    MAX_INTREBARI, [semnateLaRand, 10], [deschiseLaRand, 20], [nemarcateLaRand, 10], [nestiuteLaRand, 5], [inchiseLaRand, 5],
  );
  for (const p of deIntrebat) {
    if (gata()) { sarite++; continue; }
    const deschisa = (STARI_DESCHISE_EGENIUS as readonly string[]).includes(p.stare);
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg || !configPotrivita(cfg, p)) {
      /*
       * Magazin deconectat de la UniCredit eGenius, trecut pe alt ID de comerciant, ori cu datele de acces REFUZATE de
       * banca: plata nu se poate intreba cu datele de acum. ⚠ Dupa un refuz de acces nu se mai trimite nimic (o parola
       * refuzata nu pleaca de doua ori): `cfg` e marcat pe loc de `intreabaSiAplicaEgenius`, deci si restul platilor
       * magazinului din rularea asta se opresc aici.
       */
      sarite++;
      if (deschisa) ramaneNeverificata(p);
      await atinge(p.id);
      continue;
    }
    const r = await intreabaSiAplicaEgenius(admin, cfg, p, "cron");
    if (r.fel === "aplicata") {
      taceri.raspunde();
      intrebate++;
      lamurite.add(p.id);
      if (p.stare === "platita" && r.decizie === "marcheaza_platita") legate++;
      if (deschisa && (r.stare === "expirata" || r.stare === "respinsa")) inchise++;
      if (r.intorsSchimbat) intoarse++;
      continue;
    }
    sarite++;
    incercate.add(p.id);
    await faraRaspunsDeFolosit(p, r);
    /* ⚠ Fara un raspuns de folosit, plata NU se inchide si NU se trage nicio concluzie: ramane la rand si se intreaba din nou. */
    if (deschisa) ramaneNeverificata(p);
    /*
     * O plata INCASATA sta si in randul de paza: intrebarea picata nu se socoteste intrebata nici acolo, deci plata se
     * reia peste douazeci de minute, ca dupa o intrebare picata a pazei. Celelalte isi lasa doar locul.
     */
    if (p.stare === "platita") await amana(p.id, PAZA_REIA_MS);
    else await atinge(p.id);
  }
  sarite += laRand - deIntrebat.length;

  /*
   * ⚠ COMERCIANTUL AFLA cand despre o plata deschisa nu am putut afla nimic de sase ore: altfel n-ar afla decat de la
   * un client care a platit si nu si-a primit comanda. Se spun platile la care intrebarea de ACUM n-a dus la nimic si,
   * odata cu ele, celelalte plati inca „trimise” ale magazinului, la fel de vechi: o plata ramasa „trimisa” dupa
   * atata timp e una despre care banca n-a raspuns niciodata limpede (cu un raspuns, ar fi fost de mult inchisa ori
   * platita). Afara de cele tinute deschise de „reusit”-ul paginii: despre ele comerciantul afla altfel
   * (`spuneSuccesFaraBani`), iar banca a raspuns.
   */
  for (const [businessId, cazute] of neverificate) {
    const vechi = toateDeschise.filter((p) => p.business_id === businessId && !!p.sesiune_id && !lamurite.has(p.id)
      && (p.stare === "trimisa" || p.stare === "in_curs") && inceput - Date.parse(p.created_at) > FARA_RASPUNS_DE_SPUS_MS
      && (cazute.has(p.id) || (p.stare === "trimisa" && !succesulPaginiiTine(p, inceput))));
    /* Fara nicio plata veche de spus, `spuneCaEgeniusNuRaspunde` nu face nimic (nici plafonul zilei nu-l atinge). */
    await spuneCaEgeniusNuRaspunde(admin, businessId, vechi.map((p) => p.order_number), ACTIUNE);
  }

  // ─── 6. Banii care s-au intors ─────────────────────────────────────────────
  /* Randul de paza: toate platile incasate din ultimele 120 de zile, cea mai de demult intrebata intai (vezi antetul). */
  const { data: deVerificat, error: eVerificat } = await admin
    .from("egenius_plati")
    .select("*")
    .eq("stare", "platita")
    .gte("created_at", iso(Date.now() - ZILE_PAZA * ZI))
    .lt("created_at", iso(Date.now() - PAZA_DUPA_MS))
    .or(`interogata_la.is.null,interogata_la.lt."${iso(Date.now() - PAZA_LA_MS)}"`)
    .order("interogata_la", { ascending: true, nullsFirst: true })
    .limit(MAX_PAZA);
  if (eVerificat) {
    /* Paza care nu-si poate citi randul nu pazeste nimic: rularea raspunde ca o citire picata, nu ca „nimic de facut”. */
    await logError({
      action: ACTIUNE,
      message: `platile incasate nu s-au putut citi pentru paza banilor intorsi: ${eVerificat.message}`,
      details: { intrebate, uitate, inchise, legate, intoarse, sarite },
      severity: "critical",
    });
    return { ok: false, error: "citire esuata" };
  }
  for (const p of (deVerificat ?? []) as RandPlata[]) {
    if (gata()) { sarite++; continue; }
    const cadenta = cadentaPazei(Date.now() - Date.parse(p.created_at));
    /* Intoarsa toata: nu mai are ce afla. Iese din rand de tot, fara niciun apel la banca. */
    if (intoarsaToata(p)) { await amana(p.id, (ZILE_PAZA + 1) * ZI); continue; }
    /*
     * Intrebata deja in rularea asta, de alta trecere: cu raspuns, paza si-a primit intrebarea. Fara raspuns, trecerea
     * aceea a pus-o deja peste douazeci de minute (nu mai apare aici); ramane aici numai daca scrierea aceea a picat,
     * iar atunci NU se intreaba a doua oara in aceeasi rulare.
     */
    if (lamurite.has(p.id)) { await amana(p.id, cadenta); continue; }
    if (incercate.has(p.id)) { await amana(p.id, PAZA_REIA_MS); continue; }
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. Magazin deconectat: la cadenta obisnuita. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg) { sarite++; await amana(p.id, cadenta); continue; }
    /*
     * Aceeasi intrebare ca in celelalte treceri: tine minte ce s-a intors si reia regula despre bani (o plata intrata
     * a carei comanda a ramas nemarcata se leaga acum, daca din ea nu s-a intors nimic).
     */
    const r = await intreabaSiAplicaEgenius(admin, cfg, p, "cron");
    if (r.fel === "aplicata") {
      taceri.raspunde();
      pazite++;
      if (r.decizie === "marcheaza_platita") legate++;
      if (r.intorsSchimbat) intoarse++;
      await amana(p.id, cadenta);
      continue;
    }
    sarite++;
    /*
     * Plata nu se poate intreba cu datele de acum (alt ID de comerciant, date de acces refuzate, parola necitita: le
     * verifica intai `intreabaSiAplicaEgenius`, deci nicio cerere n-a plecat) ori n-a pornit la banca (fara sesiune).
     * Nu e o intrebare picata: isi lasa locul la cadenta obisnuita, nu ramane in capul randului.
     */
    if (r.fel === "sarita") { await amana(p.id, cadenta); continue; }
    /* O intrebare picata NU inseamna „nu s-a intors nimic”: nu se socoteste intrebata; se reia curand, de la coada randului. */
    await faraRaspunsDeFolosit(p, r);
    await amana(p.id, PAZA_REIA_MS);
  }

  if (taceri.oprit() && (await consumaLimita("egenius-banca-tace", 1, 3600)).permis) {
    await logError({
      action: ACTIUNE,
      message: "trei intrebari la rand despre plati au ramas fara raspuns (de la UniCredit eGenius ori de la baza); restul platilor raman pentru rularea urmatoare",
      details: { intrebate, pazite, sarite },
      severity: "warning",
    });
  }
  if (sarite > 0) console.log(`[${ACTIUNE}] ${sarite} plati raman pentru rularea urmatoare${taceri.oprit() ? " (intrebarile raman fara raspuns)" : ""}`);
  return {
    ok: true,
    cercetate: toateDeschise.length,
    intrebate, uitate, inchise, legate, pazite, intoarse, sarite,
  };
}
