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
import { citesteConfigGpwebpay, piedicaIntrebariiGp, type GpwebpayConfig } from "./config";
import { STARI_DESCHISE_GP, ZILE_PLATA_DESCHISA_GP, socotealaTacerilorGp } from "./stari";
import {
  MOTIV_FARA_INTOARCERE, MOTIV_PORNIRE_NEINCHEIATA, aplicaRezultatSemnatGp, inchideFaraIntoarcereGp, inchidePlataDeschisaGp,
  intoarsaToata, intreabaSiAplicaGp, sesiuneaAMurit, spuneCaGpNuRaspunde, spuneFaraIntoarcereGp, succesulSemnatTine,
  type RandPlata, type RezultatIntrebare,
} from "./server";

type Admin = SupabaseClient<Database>;

/**
 * Reconcilierea BCR GP webpay: sase treceri, ca la eGenius, plus ce cere o plata fara serviciu web. Fisa:
 * `docs/plati/GPWEBPAY.md`.
 *
 * ⚠⚠ DOUA FELURI DE MAGAZINE. Cu serviciul web pornit, cronul INTREABA: o plata facuta de un client care a inchis
 * fereastra inainte de intoarcere ajunge pe comanda numai de aici. Fara serviciu web (GPE a raspuns ca nu e ingaduit
 * contului, PRCODE 25), Edinio afla o plata numai din raspunsul semnat adus de client: cronul nu are pe cine intreba,
 * deci (a) duce la capat un „reusit” semnat ramas neaplicat, (b) inchide `expirata` plata a carei pagina a murit fara
 * intoarcere (`MOTIV_FARA_INTOARCERE`) si (c) ii spune comerciantului, adunat, ce are de cautat in portal.
 *
 * ═══ 1. PLATILE CU SEMNUL „DE INTREBAT ACUM” ═══
 *
 * `de_intrebat_la` il pune o rambursare pornita din panou care nu se vede inca la serviciul web. Plata se intreaba aici
 * la fiecare rulare in prima ora a semnului, apoi din ora in ora o zi, apoi la sase ore, cel mult trei zile. Semnul il
 * sterge prima citire aplicata inceputa dupa el (`aplicaCitireaGp`).
 *
 * ═══ 2. PLATILE DESCHISE SE INTREABA PANA SE AFLA CE S-A INTAMPLAT CU ELE ═══
 *
 * La fiecare rulare (zece minute) cat pagina bancii mai poate fi folosita, apoi din ora in ora o zi, la sase ore trei
 * zile, apoi zilnic, cel mult 15 zile. O plata „creata” (formularul necerut) mai veche de o jumatate de ora nu mai are
 * cum sa porneasca (`formularulPlatiiGp` nu-l mai da dupa zece minute): se inchide `eroare`.
 *
 * ⚠ O plata NU iese din starile deschise fara un raspuns de la banca (ori, fara serviciu web, fara moartea paginii).
 * Daca serviciul web nu raspunde, plata ramane la rand, iar dupa sase ore comerciantul afla (o data pe zi).
 *
 * ═══ 3. O PLATA INCASATA NU RAMANE NEMARCATA DIN CAUZA NOASTRA ═══
 *
 * Starea „platita” se scrie inaintea marcarii comenzii. Daca baza cade intre ele, plata e incasata si comanda
 * „neplatita”: se reia regula despre bani (prin intrebare, ori, fara serviciu web, peste starea tinuta minte).
 *
 * ═══ 4. „NU STIM CAT S-A INTORS” NU RAMANE ASA ═══ (PARTIAL_PAYMENT, ori o rambursare in curs)
 *
 * ═══ 5. O PLATA INCHISA FARA BANI SE MAI INTREABA (plasa), o zi de la pornire ═══
 *
 * ═══ 6. ⚠⚠ BANII CARE S-AU INTORS (paza): toate platile incasate din ultimele 120 de zile, la rand ═══
 *
 * O rambursare facuta din portal se afla numai intreband serviciul web. Fara serviciu web, Edinio nu o afla: caseta
 * platii o spune.
 *
 * ⚠ NIMIC NU RAMANE IN CAPUL RANDULUI (`atinge`, `amana`, ca la eGenius). `interogata_la` e locul din rand.
 *
 * ⚠ CAND BANCA TACE, NU O MAI INTREBAM IN RULAREA ASTA. Dupa trei intrebari la rand fara raspuns, restul raman pentru
 * rularea urmatoare. ⚠ O socoteala pe MEDIU: gazda de test si cea reala sunt altele (`test.3dsecure.gpwebpay.com`,
 * `3dsecure.gpwebpay.com`); una tacuta nu opreste intrebarile celeilalte.
 */

const ACTIUNE = "gpwebpay-reconciliere";
const MAX_INTREBARI = 50;
const MAX_PAZA = 60;

const MIN = 60_000;
const ORA = 3600_000;
const ZI = 86_400_000;

const ZILE_DESCHISE = ZILE_PLATA_DESCHISA_GP;
const ZILE_SEMN = 3;
/** O plata „creata” mai veche de atat nu mai primeste formularul (zece minute, cu o marja): n-a pornit. */
const CREATA_UITATA_MS = 30 * MIN;
/**
 * Pana cand se intreaba o plata deschisa la FIECARE rulare: cat mai poate fi folosita pagina bancii (`sesiuneaAMurit`:
 * 15 minute din specificatie si o marja de 15), cu inca o marja.
 */
const PAGINA_CU_MARJA_MS = 45 * MIN;
/** Pauza treptelor „la fiecare rulare” (vezi nota de la eGenius: sapte minute, nu noua). */
const LA_FIECARE_RULARE_MS = 7 * MIN;
const INCHISA_PLASA_MS = 26 * ORA;
const ZILE_NEMARCATE = ZILE_PLATA_DESCHISA_GP + 1;
/**
 * Cat timp se pazeste o plata incasata pentru bani intorsi: 120 de zile, ca la ceilalti procesatori. GPE primeste
 * rambursari 13 luni dupa autorizare (WS API 4.2.7 si anexa 6; termenul il tine GPE, nu Edinio); una facuta din
 * portal dupa 120 de zile nu mai e aflata.
 */
const ZILE_PAZA = 120;
const PAZA_LA_MS = 3 * ORA;
const PAZA_REIA_MS = 20 * MIN;
const PAZA_DUPA_MS = 30 * MIN;
const FARA_RASPUNS_DE_SPUS_MS = 6 * ORA;

/** Cat asteapta o plata cu semnul „de intrebat acum” dupa o intrebare care n-a dus la nimic. Zero = la fiecare rulare. */
export function linisteaSemnului(varstaSemnului: number): number {
  if (varstaSemnului < ORA) return 0;
  if (varstaSemnului < ZI) return 55 * MIN;
  return 6 * ORA;
}

/**
 * Cat asteapta o plata deschisa intre doua intrebari, dupa varsta paginii (de la primirea formularului). O
 * pre-autorizare asteapta ca omul s-o incaseze din portal: din ora in ora in prima zi, apoi la sase ore.
 */
export function linisteaDeschisei(stare: string, varsta: number): number {
  if (stare === "preautorizata") return varsta < ZI ? 55 * MIN : 6 * ORA;
  if (varsta < PAGINA_CU_MARJA_MS) return LA_FIECARE_RULARE_MS;
  if (varsta < ZI) return 55 * MIN;
  if (varsta < 3 * ZI) return 6 * ORA;
  return ZI;
}

/** Cat asteapta intre doua intrebari o plata incasata a carei comanda a ramas nemarcata. */
export function linisteaNemarcatei(varsta: number): number {
  return varsta < ZI ? 14 * MIN : 3 * ORA;
}

/** Cat asteapta o plata despre care nu stim cat s-a intors, dupa DE CAND nu stim. `null` = ramane pe seama pazei. */
export function linisteaNestiutei(deCat: number): number | null {
  if (deCat < ORA) return LA_FIECARE_RULARE_MS;
  if (deCat < ZI) return 55 * MIN;
  if (deCat < 7 * ZI) return 6 * ORA;
  return null;
}

/** Cat asteapta intre doua intrebari o plata inchisa fara bani. */
export function linisteaInchisei(p: Pick<RandPlata, "trimisa_la" | "created_at">, acum: number): number {
  if (!sesiuneaAMurit(p, acum)) return LA_FIECARE_RULARE_MS;
  return acum - Date.parse(p.trimisa_la ?? p.created_at) < 3 * ORA ? 55 * MIN : 6 * ORA;
}

/** Cat de des se intreaba o plata incasata despre bani intorsi, dupa varsta ei. */
export function cadentaPazei(varsta: number): number {
  if (varsta < 2 * ZI) return 3 * ORA;
  if (varsta < 30 * ZI) return 12 * ORA;
  return ZI;
}

/**
 * De cand tine randul „nu stim cat s-a intors”: clipa ultimei intrari din istoric care a schimbat ce stim despre banii
 * intorsi (`intors`). `null` = nu se poate afla din istoric: plata ramane pe seama pazei.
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

/** Locurile unei rulari se impart intre treceri (ca la eGenius). Ce ramane liber se da in ordinea trecerilor. */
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
    cercetate: number;
    intrebate: number;
    /** Plati „creata” al caror formular nu s-a cerut, inchise. */
    uitate: number;
    /** Plati deschise inchise fara bani in rularea asta (si cele inchise fara intoarcere, fara serviciu web). */
    inchise: number;
    /** Plati incasate ale caror comenzi erau nemarcate si au fost marcate acum. */
    legate: number;
    pazite: number;
    intoarse: number;
    /** „Reusit”-uri semnate, ramase neaplicate, aplicate acum (fara raspuns de la serviciul web). */
    semnate: number;
    /** Plati inchise fara intoarcere spuse acum comerciantilor (adunat). */
    spuseFaraIntoarcere: number;
    sarite: number;
  }
  | { ok: false; error: "citire esuata" };

/**
 * O rulare a reconcilierii. `admin` e clientul de SISTEM. `bugetMs` = cat timp mai porneste rularea intrebari noi.
 */
export async function reconciliazaGp(admin: Admin, optiuni: { bugetMs: number }): Promise<RezultatReconciliere> {
  const inceput = Date.now();
  const termen = inceput + optiuni.bugetMs;
  const iso = (ms: number) => new Date(ms).toISOString();

  const [semnate, deschise, nemarcate, nestiute, inchiseFaraBani, faraIntoarcere] = await Promise.all([
    /* ⚠ CELE MAI NOI SEMNE INTAI (vezi eGenius). Platile fara semn nu trec de `gte`. */
    admin
      .from("gpwebpay_plati")
      .select("*")
      .gte("de_intrebat_la", iso(inceput - ZILE_SEMN * ZI))
      .order("de_intrebat_la", { ascending: false })
      .limit(200),
    admin
      .from("gpwebpay_plati")
      .select("*")
      .in("stare", [...STARI_DESCHISE_GP])
      .gte("created_at", iso(inceput - ZILE_DESCHISE * ZI))
      .order("updated_at", { ascending: true })
      .limit(500),
    /* ⚠ NUMAI CANDIDATELE, ALESE IN BAZA (vezi eGenius): incasata, nimic intors, numar necontestat, comanda GP neplatita. */
    admin
      .from("gpwebpay_plati")
      .select("*, orders!inner(status, payment_status, payment_method)")
      .eq("stare", "platita")
      .eq("intors_bani", 0)
      .eq("numar_contestat", false)
      .gte("created_at", iso(inceput - ZILE_NEMARCATE * ZI))
      .eq("orders.payment_method", "gpwebpay")
      .not("orders.payment_status", "in", "(paid,refunded)")
      .not("orders.status", "in", "(cancelled,refunded)")
      .order("updated_at", { ascending: true })
      .limit(200),
    admin
      .from("gpwebpay_plati")
      .select("*")
      .eq("stare", "platita")
      .is("intors_bani", null)
      .gte("created_at", iso(inceput - ZILE_PAZA * ZI))
      .order("updated_at", { ascending: true })
      .limit(100),
    admin
      .from("gpwebpay_plati")
      .select("*")
      .in("stare", ["expirata", "respinsa"])
      .gte("created_at", iso(inceput - INCHISA_PLASA_MS))
      .order("updated_at", { ascending: true })
      .limit(200),
    /* Magazinele cu plati inchise fara intoarcere, inca nespuse (vestea lor e adunata, la cel mult sase ore). */
    admin
      .from("gpwebpay_plati")
      .select("business_id")
      .eq("stare", "expirata")
      .eq("motiv", MOTIV_FARA_INTOARCERE)
      .is("semnal", null)
      .gte("created_at", iso(inceput - ZILE_DESCHISE * ZI))
      .limit(200),
  ]);
  /* O plasa de siguranta care tace e mai rea decat una care lipseste. */
  const eCitire = semnate.error ?? deschise.error ?? nemarcate.error ?? nestiute.error ?? inchiseFaraBani.error ?? faraIntoarcere.error;
  if (eCitire) {
    await logError({ action: ACTIUNE, message: `citirea platilor a esuat: ${eCitire.message}`, severity: "critical" });
    return { ok: false, error: "citire esuata" };
  }

  const configuri = new Map<string, GpwebpayConfig | null>();
  /** Configurarea magazinului: `null` = fara GP webpay; `undefined` = setarile nu s-au putut citi acum. */
  const configul = async (businessId: string): Promise<GpwebpayConfig | null | undefined> => {
    if (!configuri.has(businessId)) {
      const { data: st, error } = await admin.from("store_settings").select("gpwebpay_config").eq("business_id", businessId).maybeSingle();
      if (error) return undefined;
      configuri.set(businessId, st?.gpwebpay_config ? citesteConfigGpwebpay(st.gpwebpay_config) : null);
    }
    return configuri.get(businessId);
  };

  let intrebate = 0;
  let uitate = 0;
  let inchise = 0;
  let legate = 0;
  let pazite = 0;
  let intoarse = 0;
  let aplicateSemnate = 0;
  let sarite = 0;
  const taceri = { test: socotealaTacerilorGp(), live: socotealaTacerilorGp() };
  const tacerea = (p: RandPlata) => (p.mediu === "test" ? taceri.test : taceri.live);
  const pesteTermen = () => Date.now() > termen;
  const lamurite = new Set<string>();
  const incercate = new Set<string>();
  /** Magazinele la care rularea asta a inchis plati fara intoarcere (vestea lor adunata pleaca la sfarsitul trecerilor). */
  const inchiseFaraIntoarcere = new Set<string>();
  const neverificate = new Map<string, Set<string>>();
  const ramaneNeverificata = (p: RandPlata) => {
    const ale = neverificate.get(p.business_id) ?? new Set<string>();
    ale.add(p.id);
    neverificate.set(p.business_id, ale);
  };

  /**
   * O intrebare care n-a dus la nimic, pentru socoteala tacerilor: fara raspuns (de la banca ori de la baza) e tacere;
   * un raspuns neinteles si un refuz sunt raspunsuri. Refuzul cheilor a pus deja intrerupatorul.
   *
   * ⚠ O EROARE SEMNATA PE CARE N-O PUTEM FOLOSI (`cod`: tehnic, ori cererea noastra stricata) se socoteste tacere: la
   * fiecare plata ar veni aceeasi. Plata ramane la rand si intrebata; urma e pentru noi, cel mult una la sase ore pe
   * magazin.
   */
  const faraRaspunsDeFolosit = async (p: RandPlata, r: Exclude<RezultatIntrebare, { fel: "aplicata" }>) => {
    if (r.fel === "reincearca") tacerea(p).tace();
    else if (r.fel === "nelamurita" || r.fel === "refuz") tacerea(p).raspunde();
    if (r.fel === "reincearca" && r.cod && (await consumaLimita(`gpwebpay-eroare-intrebare:${p.business_id}`, 1, 6 * 3600)).permis) {
      await logError({
        action: ACTIUNE,
        message: `serviciul web GP webpay a raspuns cu o eroare la intrebarea despre o plata: ${r.mesaj}`,
        details: { plata: p.id, stare: p.stare, cod: r.cod },
        businessId: p.business_id,
        severity: "error",
      });
    }
  };

  const atinge = async (id: string) => {
    await admin.from("gpwebpay_plati").update({ interogata_la: new Date().toISOString() }).eq("id", id);
  };
  const amana = async (id: string, pesteMs: number) => {
    await admin.from("gpwebpay_plati").update({ interogata_la: iso(Date.now() - PAZA_LA_MS + pesteMs) }).eq("id", id);
  };

  /**
   * ⚠ „REUSIT”-UL SEMNAT RAMAS NEAPLICAT. Clientul a adus raspunsul semnat al GPE ca plata a reusit, dar aplicarea lui
   * n-a ajuns la capat (baza a cazut chiar atunci). Daca serviciul web nu poate lamuri (nu e pornit, tace, cheile i-au
   * fost respinse), raspunsul semnat se aplica de aici, pe aceeasi regula ca la intoarcere. Nu si dupa un raspuns
   * neinteles ori o contrazicere: acolo comerciantul afla (`spuneSuccesFaraBani`).
   *
   * ⚠ SI PE O PLATA INCHISA FARA VORBA BANCII (`status_banca` gol: inchisa fara intoarcere, ori de un refuz
   * semnat). La intoarcere „reusit”-ul semnat o face platita (banii bat orice), deci si de aici; pana la proba
   * mutatiilor (08.12.2026) ramanea inchisa, cu banii luati. Nu una inchisa de serviciul web (doua raspunsuri ale
   * bancii care se bat cap in cap), nici o pre-autorizare, una platita ori una nepornita.
   */
  const aplicaSemnatulRamas = async (p: RandPlata): Promise<boolean> => {
    const inchisaFaraBanca = (p.stare === "respinsa" || p.stare === "expirata") && p.status_banca === null;
    if (!p.succes_semnat_la || (p.stare !== "trimisa" && p.stare !== "in_curs" && !inchisaFaraBanca)) return false;
    const a = await aplicaRezultatSemnatGp(admin, p, { fel: "platita" }, "cron");
    if (a.fel !== "aplicata") return false;
    aplicateSemnate++;
    lamurite.add(p.id);
    if (a.decizie === "marcheaza_platita") legate++;
    return true;
  };

  const toateDeschise = (deschise.data ?? []) as RandPlata[];
  const puse = new Set<string>();
  const laRandul = (lista: RandPlata[], p: RandPlata) => {
    lista.push(p);
    puse.add(p.id);
  };

  // ─── 1. Platile cu semnul „de intrebat acum” ───────────────────────────────
  const semnateLaRand: RandPlata[] = [];
  for (const p of (semnate.data ?? []) as RandPlata[]) {
    /* Fara formular dat, plata n-a ajuns la GPE: nu e nimic de intrebat, orice ar spune semnul. */
    if (!p.trimisa_la || !p.de_intrebat_la) continue;
    const liniste = linisteaSemnului(inceput - Date.parse(p.de_intrebat_la));
    if (liniste > 0 && inceput - Date.parse(p.updated_at) <= liniste) continue;
    laRandul(semnateLaRand, p);
  }
  // ─── 2. Platile deschise ───────────────────────────────────────────────────
  const deschiseLaRand: RandPlata[] = [];
  for (const p of toateDeschise) {
    if (!p.trimisa_la) {
      /* Formularul nu s-a cerut (ori nu s-a mai putut da): clientul n-a ajuns la GPE. */
      if (p.stare === "creata" && inceput - Date.parse(p.created_at) > CREATA_UITATA_MS
        && await inchidePlataDeschisaGp(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)) uitate++;
      continue;
    }
    if (puse.has(p.id)) continue;
    const varsta = inceput - Date.parse(p.trimisa_la);
    if (inceput - Date.parse(p.updated_at) > linisteaDeschisei(p.stare, varsta)) laRandul(deschiseLaRand, p);
  }
  // ─── 3. Plati incasate ale caror comenzi au ramas neplatite ────────────────
  const nemarcateLaRand: RandPlata[] = [];
  for (const p of (nemarcate.data ?? []) as CuComanda[]) {
    if (puse.has(p.id) || !p.trimisa_la || p.intors_bani === null || Number(p.intors_bani) !== 0 || p.numar_contestat) continue;
    if (!p.orders || p.orders.payment_method !== "gpwebpay" || p.orders.status === "cancelled" || p.orders.status === "refunded"
      || p.orders.payment_status === "paid" || p.orders.payment_status === "refunded") continue;
    if (inceput - Date.parse(p.updated_at) > linisteaNemarcatei(inceput - Date.parse(p.created_at))) laRandul(nemarcateLaRand, p);
  }
  // ─── 4. Plati despre care nu stim cat s-a intors ───────────────────────────
  const nestiuteLaRand: RandPlata[] = [];
  for (const p of (nestiute.data ?? []) as RandPlata[]) {
    if (puse.has(p.id) || !p.trimisa_la || p.intors_bani !== null) continue;
    const deCand = deCandNuSeStie(p.istoric);
    const liniste = deCand === null ? null : linisteaNestiutei(inceput - deCand);
    if (liniste !== null && inceput - Date.parse(p.updated_at) > liniste) laRandul(nestiuteLaRand, p);
  }
  // ─── 5. Platile inchise fara bani (plasa) ──────────────────────────────────
  const inchiseLaRand: RandPlata[] = [];
  for (const p of (inchiseFaraBani.data ?? []) as RandPlata[]) {
    if (puse.has(p.id) || !p.trimisa_la) continue;
    if (inceput - Date.parse(p.updated_at) > linisteaInchisei(p, inceput)) laRandul(inchiseLaRand, p);
  }

  const laRand = semnateLaRand.length + deschiseLaRand.length + nemarcateLaRand.length + nestiuteLaRand.length + inchiseLaRand.length;
  const deIntrebat = imparte<RandPlata>(
    MAX_INTREBARI, [semnateLaRand, 10], [deschiseLaRand, 20], [nemarcateLaRand, 10], [nestiuteLaRand, 5], [inchiseLaRand, 5],
  );
  for (const p of deIntrebat) {
    if (pesteTermen() || tacerea(p).oprit()) { sarite++; continue; }
    const deschisa = (STARI_DESCHISE_GP as readonly string[]).includes(p.stare);
    const cfg = await configul(p.business_id);
    if (cfg === undefined) { sarite++; continue; }
    const piedica = cfg ? piedicaIntrebariiGp(cfg, p) : "deconectat";
    if (piedica === "fara_serviciu") {
      /*
       * ⚠ FARA SERVICIU WEB: nu are pe cine intreba. Un „reusit” semnat ramas neaplicat se aplica; o plata incasata
       * nemarcata isi reia regula despre bani (peste starea tinuta minte); o plata a carei pagina a murit fara
       * intoarcere se inchide (`inchideFaraIntoarcereGp`). Restul isi asteapta randul.
       */
      if (await aplicaSemnatulRamas(p)) continue;
      if (p.stare === "platita" && !intoarsaToata(p)) {
        const a = await aplicaRezultatSemnatGp(admin, p, { fel: "platita" }, "cron");
        if (a.fel === "aplicata" && a.decizie === "marcheaza_platita") legate++;
        await amana(p.id, cadentaPazei(inceput - Date.parse(p.created_at)));
        continue;
      }
      if (await inchideFaraIntoarcereGp(admin, p)) {
        inchise++;
        inchiseFaraIntoarcere.add(p.business_id);
        continue;
      }
      sarite++;
      await atinge(p.id);
      continue;
    }
    if (piedica) {
      /*
       * Magazin deconectat, trecut pe alt numar de comerciant ori alt mediu, cu cheile REFUZATE de GPE ori cu cheia
       * necitita: plata nu se poate intreba cu datele de acum. ⚠ Dupa un refuz al cheilor nu se mai trimite nimic:
       * `cfg` e marcat pe loc, deci si restul platilor magazinului din rularea asta se opresc aici.
       */
      if (await aplicaSemnatulRamas(p)) continue;
      sarite++;
      if (deschisa) ramaneNeverificata(p);
      await atinge(p.id);
      continue;
    }
    const r = await intreabaSiAplicaGp(admin, cfg!, p, "cron");
    if (r.fel === "aplicata") {
      tacerea(p).raspunde();
      intrebate++;
      lamurite.add(p.id);
      if (p.stare === "platita" && r.decizie === "marcheaza_platita") legate++;
      if (deschisa && (r.stare === "expirata" || r.stare === "respinsa")) inchise++;
      if (r.intorsSchimbat) intoarse++;
      continue;
    }
    incercate.add(p.id);
    await faraRaspunsDeFolosit(p, r);
    /* Serviciul web nu poate lamuri: un „reusit” semnat ramas neaplicat se aplica (nu si dupa un raspuns neinteles). */
    if (r.fel !== "nelamurita" && await aplicaSemnatulRamas(p)) continue;
    sarite++;
    if (deschisa) ramaneNeverificata(p);
    if (p.stare === "platita") await amana(p.id, PAZA_REIA_MS);
    else await atinge(p.id);
  }
  sarite += laRand - deIntrebat.length;

  /*
   * ⚠ COMERCIANTUL AFLA cand despre o plata deschisa nu am putut afla nimic de sase ore (ca la eGenius): cele intrebate
   * acum fara un raspuns de folosit, si cele ramase „trimise” de tot atata timp. Dintre cele neintrebate acum, NU cele
   * tinute deschise de „reusit”-ul semnat: despre ele afla altfel (`spuneSuccesFaraBani`). ⚠ O plata cu „reusit” semnat
   * intrebata acum se spune: daca serviciul web n-a putut lamuri, raspunsul semnat s-a aplicat mai sus (nu mai e aici),
   * deci a ramas numai cea la care serviciul web a raspuns ceva ce nu se intelege; acolo comerciantul trebuie sa caute.
   */
  for (const [businessId, cazute] of neverificate) {
    const vechi = toateDeschise.filter((p) => p.business_id === businessId && !!p.trimisa_la && !lamurite.has(p.id)
      && (p.stare === "trimisa" || p.stare === "in_curs") && inceput - Date.parse(p.trimisa_la) > FARA_RASPUNS_DE_SPUS_MS
      && (cazute.has(p.id) || (p.stare === "trimisa" && !succesulSemnatTine(p, inceput))));
    await spuneCaGpNuRaspunde(admin, businessId, vechi.map((p) => p.order_number), ACTIUNE);
  }

  /* Platile inchise fara intoarcere (fara serviciu web): o veste adunata pe magazin, cel mult la sase ore. */
  let spuseFaraIntoarcere = 0;
  const cuFaraIntoarcere = new Set<string>([...(faraIntoarcere.data ?? []).map((x) => x.business_id), ...inchiseFaraIntoarcere]);
  for (const businessId of cuFaraIntoarcere) spuseFaraIntoarcere += await spuneFaraIntoarcereGp(admin, businessId, ACTIUNE);

  // ─── 6. Banii care s-au intors ─────────────────────────────────────────────
  const { data: deVerificat, error: eVerificat } = await admin
    .from("gpwebpay_plati")
    .select("*")
    .eq("stare", "platita")
    .gte("created_at", iso(Date.now() - ZILE_PAZA * ZI))
    .lt("created_at", iso(Date.now() - PAZA_DUPA_MS))
    .or(`interogata_la.is.null,interogata_la.lt."${iso(Date.now() - PAZA_LA_MS)}"`)
    .order("interogata_la", { ascending: true, nullsFirst: true })
    .limit(MAX_PAZA);
  if (eVerificat) {
    await logError({
      action: ACTIUNE,
      message: `platile incasate nu s-au putut citi pentru paza banilor intorsi: ${eVerificat.message}`,
      details: { intrebate, uitate, inchise, legate, intoarse, sarite },
      severity: "critical",
    });
    return { ok: false, error: "citire esuata" };
  }
  for (const p of (deVerificat ?? []) as RandPlata[]) {
    if (pesteTermen() || tacerea(p).oprit()) { sarite++; continue; }
    const cadenta = cadentaPazei(Date.now() - Date.parse(p.created_at));
    if (intoarsaToata(p)) { await amana(p.id, (ZILE_PAZA + 1) * ZI); continue; }
    if (lamurite.has(p.id)) { await amana(p.id, cadenta); continue; }
    if (incercate.has(p.id)) { await amana(p.id, PAZA_REIA_MS); continue; }
    const cfg = await configul(p.business_id);
    if (cfg === undefined) { sarite++; continue; }
    /* Fara GP webpay ori fara serviciu web: paza n-are pe cine intreba. La cadenta obisnuita. */
    if (!cfg || piedicaIntrebariiGp(cfg, p) === "fara_serviciu") { sarite++; await amana(p.id, cadenta); continue; }
    const r = await intreabaSiAplicaGp(admin, cfg, p, "cron");
    if (r.fel === "aplicata") {
      tacerea(p).raspunde();
      pazite++;
      if (r.decizie === "marcheaza_platita") legate++;
      if (r.intorsSchimbat) intoarse++;
      await amana(p.id, cadenta);
      continue;
    }
    sarite++;
    if (r.fel === "sarita") { await amana(p.id, cadenta); continue; }
    await faraRaspunsDeFolosit(p, r);
    await amana(p.id, PAZA_REIA_MS);
  }

  const tacute = (["test", "live"] as const).filter((m) => taceri[m].oprit());
  if (tacute.length > 0 && (await consumaLimita("gpwebpay-banca-tace", 1, 3600)).permis) {
    await logError({
      action: ACTIUNE,
      message: `trei intrebari la rand despre plati au ramas fara raspuns (de la serviciul web GP webpay ori de la baza), pe ${tacute.join(" si ")}; restul platilor raman pentru rularea urmatoare`,
      details: { intrebate, pazite, sarite },
      severity: "warning",
    });
  }
  if (sarite > 0) console.log(`[${ACTIUNE}] ${sarite} plati raman pentru rularea urmatoare${tacute.length > 0 ? " (intrebarile raman fara raspuns)" : ""}`);
  return {
    ok: true,
    cercetate: toateDeschise.length,
    intrebate, uitate, inchise, legate, pazite, intoarse, semnate: aplicateSemnate, spuseFaraIntoarcere, sarite,
  };
}
