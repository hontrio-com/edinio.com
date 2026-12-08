/*
 * FARA "use server" SI FARA NEXT, INTENTIONAT: reconcilierea e chemata numai din ruta de cron, care isi verifica
 * secretul si ii da clientul de SISTEM. Sta aici, nu in ruta, ca sa poata fi RULATA in probe, cu baza din memorie si
 * cu ING inlocuit la nivel de `fetch` (`reconciliere.test.ts`): la ING cronul e drumul pe care o plata ajunge pe
 * comanda, deci regulile lui (cine se intreaba, cand, ce se inchide si ce nu) se probeaza prin executie, nu doar prin
 * recensamantul textului.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { logError } from "@/lib/error-logger";
import { citesteConfigIngwebpay, type IngwebpayConfig } from "./config";
import { STARI_DESCHISE_INGWEBPAY, ZILE_PLATA_DESCHISA_INGWEBPAY, socotealaTacerilorIng } from "./stari";
import {
  MOTIV_NECUNOSCUTA_LA_ING, MOTIV_PORNIRE_NEINCHEIATA, configPotrivita, inchidePlataDeschisaIngwebpay, intoarsaToata, intreabaSiAplicaIngwebpay,
  sesiuneaAMurit,
  spuneCaIngNuRaspunde, verificaBaniiIntorsiIngwebpay, type RandPlata,
} from "./server";

type Admin = SupabaseClient<Database>;

/**
 * Reconcilierea ING WebPay: patru treceri. Fisa: `docs/plati/INGWEBPAY.md`.
 *
 * ⚠⚠ LA ING, CRONUL NU E O PLASA: E DRUMUL. Banca nu trimite nicio notificare (ghidul ei are doar inregistrarea si
 * intrebarea despre stare). O plata se afla numai intreband: la intoarcerea clientului, la reincercare, din butonul
 * din panou si de aici. Un client care plateste si inchide fereastra inainte de intoarcere ajunge pe comanda NUMAI
 * prin trecerea 1.
 *
 * ═══ 1. PLATILE DESCHISE SE INTREABA PANA SE AFLA CE S-A INTAMPLAT CU ELE ═══
 *
 * La fiecare rulare (zece minute) in prima ora, apoi din ora in ora o zi, la sase ore trei zile, apoi zilnic, cel
 * mult 15 zile (o pre-autorizare traieste 14). Raspunsul trece prin aceeasi regula ca la intoarcere: platita ->
 * comanda platita; „neplatita” dupa moartea paginii de plata -> `expirata`; respinsa -> `respinsa`.
 *
 * ⚠ O plata NU iese din starile deschise fara un raspuns de la ING. Daca banca nu raspunde, plata ramane la rand,
 * iar dupa sase ore comerciantul afla (o data pe zi, cu numerele comenzilor) ca are de verificat in consola ING.
 *
 * ═══ 2. O PLATA INCHISA FARA BANI SE MAI INTREABA (plasa) ═══
 *
 * „Expirata” se hotaraste din durata paginii de plata scrisa in ghid (zece minute), pe care nu am masurat-o. Daca
 * banca tine pagina mai mult, un client ar putea plati dupa ce am inchis plata, si nu ar mai intreba nimeni. La fel
 * „respinsa”: o spune banca, dar nu am masurat daca pagina ei mai lasa o incercare dupa un card refuzat. Deci o
 * plata expirata ori respinsa se mai intreaba o zi: la o ora dupa inchidere, apoi la sase ore. `platita` bate
 * amandoua (`treceLaIng`).
 *
 * ═══ 3. O PLATA INCASATA NU RAMANE NEMARCATA DIN CAUZA NOASTRA ═══
 *
 * Starea „platita” se scrie inaintea marcarii comenzii. Daca baza cade intre ele, plata e incasata si comanda
 * „neplatita”. Platile incasate in ultima saptamana ale caror comenzi au ramas neplatite se intreaba din nou si
 * regula se reia, cu aceleasi garzi. Candidatele se aleg IN BAZA (`orders!inner` cu filtre), nu dintr-o lista a
 * tuturor platilor incasate; cele din care s-au intors bani nu mai marcheaza singure nimic, deci nu intra.
 *
 * ═══ 4. ⚠⚠ BANII CARE S-AU INTORS ═══
 *
 * Rambursarea se face din consola ING (Edinio nu are un apel pentru ea), deci se afla tot intreband. TOATE platile
 * incasate din ultimele 120 de zile stau la rand dupa `interogata_la`, cea mai de demult intrebata intai: si cele
 * in plus ori nelegate de comanda. Cu volumul scade doar ritmul, nu acoperirea. Regula e cea comuna
 * (`lib/plati/banii-s-au-intors.ts`, chemata din `aplicaStareaIngwebpay`).
 *
 * ⚠ NIMIC NU RAMANE IN CAPUL RANDULUI. O plata care nu se poate intreba acum (magazin deconectat, alt utilizator
 * API) ori la care ING n-a raspuns isi lasa locul. O plata din care s-au intors TOTI banii iese din rand de tot.
 *
 * ⚠ `interogata_la` E LOCUL DIN RAND, nu doar „cand am intrebat ultima oara”: `amana` il pune si in viitor.
 *
 * ⚠ CAND BANCA TACE, NU O MAI INTREBAM IN RULAREA ASTA. Fiecare intrebare fara raspuns asteapta pana la 25 de
 * secunde; dupa trei la rand, restul raman pentru rularea urmatoare. ⚠ Socoteala e PE MEDIU (`socotealaTacerilorIng`):
 * mediul de test al bancii cazut nu opreste intrebarile despre platile reale.
 */

const ACTIUNE = "ingwebpay-reconciliere";
const MAX_INTREBARI = 40;
const MAX_PAZA = 60;

const MIN = 60_000;
const ORA = 3600_000;
const ZI = 86_400_000;

/** Cat timp se intreaba o plata deschisa (o pre-autorizare traieste 14 zile). */
const ZILE_DESCHISE = ZILE_PLATA_DESCHISA_INGWEBPAY;
/** O plata „creata” fara raspuns de la ING mai veche de atat nu mai are cum sa fie platita: clientul n-a primit pagina. */
const CREATA_UITATA_MS = 2 * ORA;
/** Cat timp se mai intreaba o plata inchisa fara bani (expirata ori respinsa). */
const INCHISA_PLASA_MS = 26 * ORA;
const ZILE_NEMARCATE = 7;
/**
 * Cat timp se pazeste o plata incasata pentru bani intorsi: 120 de zile, ca la ceilalti procesatori. E ALEGEREA
 * NOASTRA: ghidul bancii nu da un termen pentru „Refund” (cele 120 de zile din el sunt termenul in care clientul
 * poate disputa plata). O rambursare facuta din consola dupa fereastra asta nu mai e aflata (limita din fisa).
 */
const ZILE_PAZA = 120;
/** Baza randului de paza: `amana` socoteste fata de ea. */
const PAZA_LA_MS = 3 * ORA;
/** Dupa o intrebare fara raspuns: plata trece la coada randului si se reia peste atat. */
const PAZA_REIA_MS = 20 * MIN;
/** Paza incepe la o jumatate de ora de la pornirea platii: mai devreme o intreaba oricum trecerile 1 si 3. */
const PAZA_DUPA_MS = 30 * MIN;
/** De cand nu am aflat nimic despre o plata deschisa, ca sa afle si comerciantul. */
const FARA_RASPUNS_DE_SPUS_MS = 6 * ORA;

/**
 * Cat asteapta o plata deschisa intre doua intrebari, dupa varsta ei.
 *
 * O pre-autorizare nu se stinge singura in cateva minute: asteapta ca omul s-o incaseze din consola ING (cel mult 14
 * zile). Se intreaba din ora in ora in prima zi, apoi la sase ore, ca incasarea sa ajunga pe comanda in aceeasi zi.
 */
export function linisteaDeschisei(stare: string, varsta: number): number {
  if (stare === "preautorizata") return varsta < ZI ? 55 * MIN : 6 * ORA;
  if (varsta < ORA) return 9 * MIN;
  if (varsta < ZI) return 55 * MIN;
  if (varsta < 3 * ZI) return 6 * ORA;
  return ZI;
}

/** Cat de des se intreaba o plata incasata despre bani intorsi, dupa varsta ei. */
export function cadentaPazei(varsta: number): number {
  if (varsta < 2 * ZI) return 3 * ORA;
  if (varsta < 30 * ZI) return 12 * ORA;
  return ZI;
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
    intrebate: number; uitate: number; inchise: number; legate: number; pazite: number; intoarse: number; sarite: number;
  }
  | { ok: false; error: "citire esuata" };

/**
 * O rulare a reconcilierii. `admin` e clientul de SISTEM: ruta de cron il da dupa ce si-a verificat secretul.
 * `bugetMs` = cat timp mai porneste rularea intrebari noi. Ruta il socoteste din `maxDuration`, ca ultima intrebare
 * pornita (doua apeluri, de cel mult 25 si 10 secunde) sa aiba loc sa se termine.
 */
export async function reconciliazaIngwebpay(admin: Admin, optiuni: { bugetMs: number }): Promise<RezultatReconciliere> {
  const inceput = Date.now();
  const termen = inceput + optiuni.bugetMs;
  const iso = (ms: number) => new Date(ms).toISOString();

  const [deschise, inchiseFaraBani, nemarcate] = await Promise.all([
    admin
      .from("ingwebpay_plati")
      .select("*")
      .in("stare", [...STARI_DESCHISE_INGWEBPAY])
      .gte("created_at", iso(inceput - ZILE_DESCHISE * ZI))
      .order("updated_at", { ascending: true })
      .limit(500),
    admin
      .from("ingwebpay_plati")
      .select("*")
      .in("stare", ["expirata", "respinsa"])
      .gte("created_at", iso(inceput - INCHISA_PLASA_MS))
      .lt("updated_at", iso(inceput - ORA))
      .order("updated_at", { ascending: true })
      .limit(100),
    /*
     * ⚠ NUMAI CANDIDATELE, ALESE IN BAZA: plata incasata, din care nu stim sa se fi intors nimic, a unei comenzi ING
     * inca neplatite si neanulate. `updated_at` il muta fiecare scriere, deci o lista „cele mai vechi 200 de plati
     * incasate” ar tine la coada tocmai plata nemarcata. Fereastra e dupa `created_at`: sapte zile de la pornire.
     */
    admin
      .from("ingwebpay_plati")
      .select("*, orders!inner(status, payment_status, payment_method)")
      .eq("stare", "platita")
      .eq("intors_bani", 0)
      .gte("created_at", iso(inceput - ZILE_NEMARCATE * ZI))
      .eq("orders.payment_method", "ingwebpay")
      .not("orders.payment_status", "in", "(paid,refunded)")
      .neq("orders.status", "cancelled")
      .order("updated_at", { ascending: true })
      .limit(200),
  ]);
  /* O plasa de siguranta care tace e mai rea decat una care lipseste: o baza cazuta n-are voie sa arate ca „nimic de facut”. */
  const eCitire = deschise.error ?? inchiseFaraBani.error ?? nemarcate.error;
  if (eCitire) {
    await logError({ action: ACTIUNE, message: `citirea platilor a esuat: ${eCitire.message}`, severity: "critical" });
    return { ok: false, error: "citire esuata" };
  }

  const configuri = new Map<string, IngwebpayConfig | null>();
  /** Configurarea magazinului: `null` = fara ING WebPay; `undefined` = setarile nu s-au putut citi acum. */
  const configul = async (businessId: string): Promise<IngwebpayConfig | null | undefined> => {
    if (!configuri.has(businessId)) {
      const { data: st, error } = await admin.from("store_settings").select("ingwebpay_config").eq("business_id", businessId).maybeSingle();
      if (error) return undefined;
      configuri.set(businessId, st?.ingwebpay_config ? citesteConfigIngwebpay(st.ingwebpay_config) : null);
    }
    return configuri.get(businessId);
  };

  let intrebate = 0;
  let uitate = 0;
  let inchise = 0;
  let legate = 0;
  /** Plati incasate intrebate de randul de paza (trecerea 4); `intrebate` le numara pe cele din trecerile 1-3. */
  let pazite = 0;
  let intoarse = 0;
  let sarite = 0;
  /* Intrebarile la rand ramase fara raspuns, pe mediu: banca tace acolo, deci restul platilor lui raman pentru rularea urmatoare. */
  const taceri = socotealaTacerilorIng();
  const gata = (p: Pick<RandPlata, "mediu">) => Date.now() > termen || taceri.oprit(p.mediu);
  /** Magazinele la care, in rularea asta, o plata deschisa nu s-a putut verifica. */
  const neverificate = new Set<string>();
  /** Platile despre care banca a raspuns in rularea asta (randurile citite la inceput nu le mai arata starea noua). */
  const lamurite = new Set<string>();

  /**
   * Randul isi lasa locul: scrierea muta `updated_at` (declansatorul), deci plata trece la coada si asteapta pauza
   * ei obisnuita, in loc sa ramana in capul listei, in fata celorlalte magazine.
   */
  const atinge = async (id: string) => {
    await admin.from("ingwebpay_plati").update({ interogata_la: new Date().toISOString() }).eq("id", id);
  };

  const toateDeschise = (deschise.data ?? []) as RandPlata[];

  // ─── 1. Platile deschise ───────────────────────────────────────────────────
  const deschiseLaRand: RandPlata[] = [];
  const inchiseLaRand: RandPlata[] = [];
  const nemarcateLaRand: RandPlata[] = [];
  for (const p of toateDeschise) {
    const varsta = inceput - Date.parse(p.created_at);
    if (!p.ing_order_id) {
      /* Functia de pornire a murit inainte de raspunsul bancii: clientul n-a primit nicio pagina de plata. */
      if (p.stare === "creata" && varsta > CREATA_UITATA_MS
        && await inchidePlataDeschisaIngwebpay(admin, p, "eroare", MOTIV_PORNIRE_NEINCHEIATA)) uitate++;
      continue;
    }
    if (inceput - Date.parse(p.updated_at) > linisteaDeschisei(p.stare, varsta)) deschiseLaRand.push(p);
  }
  // ─── 2. Platile inchise fara bani: expirate ori respinse (plasa) ───────────
  for (const p of (inchiseFaraBani.data ?? []) as RandPlata[]) {
    if (!p.ing_order_id) continue;
    const varsta = inceput - Date.parse(p.created_at);
    if (inceput - Date.parse(p.updated_at) > (varsta < 2 * ORA ? ORA : 6 * ORA)) inchiseLaRand.push(p);
  }
  // ─── 3. Plati incasate ale caror comenzi au ramas neplatite ────────────────
  /*
   * ⚠ CU PAUZA, ca platile deschise: plata unei comenzi editate dupa pornire (alt total) nu se leaga niciodata
   * singura, iar fara pauza ING ar fi intrebat la FIECARE rulare, sapte zile. Conditiile sunt si in interogare
   * (acolo se aleg candidatele); aici raman ca a doua paza, pe randul citit.
   */
  for (const p of (nemarcate.data ?? []) as CuComanda[]) {
    if (!p.ing_order_id || intoarsaToata(p) || p.intors_bani !== 0) continue;
    if (!p.orders || p.orders.payment_method !== "ingwebpay" || p.orders.status === "cancelled"
      || p.orders.payment_status === "paid" || p.orders.payment_status === "refunded") continue;
    const varsta = inceput - Date.parse(p.created_at);
    if (inceput - Date.parse(p.updated_at) > (varsta < ZI ? 14 * MIN : 3 * ORA)) nemarcateLaRand.push(p);
  }

  const laRand = deschiseLaRand.length + nemarcateLaRand.length + inchiseLaRand.length;
  const deIntrebat = imparte<RandPlata>(MAX_INTREBARI, [deschiseLaRand, 25], [nemarcateLaRand, 10], [inchiseLaRand, 5]);
  for (const p of deIntrebat) {
    if (gata(p)) { sarite++; continue; }
    const deschisa = (STARI_DESCHISE_INGWEBPAY as readonly string[]).includes(p.stare);
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg || !configPotrivita(cfg, p)) {
      /*
       * Magazin deconectat de la ING, trecut pe alt utilizator API, ori cu datele de acces REFUZATE de banca: plata nu
       * se poate intreba cu datele de acum. ⚠ Dupa un refuz de acces nu se mai trimite nimic (o parola gresita nu
       * pleaca de doua ori): `cfg` e marcat pe loc de `intreabaSiAplicaIngwebpay`, deci si restul platilor
       * magazinului din rularea asta se opresc aici.
       */
      sarite++;
      if (deschisa) neverificate.add(p.business_id);
      await atinge(p.id);
      continue;
    }
    const r = await intreabaSiAplicaIngwebpay(admin, cfg, p, "cron");
    if (r.fel === "aplicata") {
      taceri.raspunde(p.mediu);
      intrebate++;
      lamurite.add(p.id);
      if (p.stare === "platita" && r.decizie === "marcheaza_platita") legate++;
      if (r.intorsSchimbat) intoarse++;
      continue;
    }
    sarite++;
    if (r.fel === "negasita") {
      /* Banca a raspuns: nu stie de plata asta. Odata moarta si pagina ei, plata se inchide (si mai e intrebata, la trecerea 2). */
      taceri.raspunde(p.mediu);
      if (deschisa && sesiuneaAMurit(p) && await inchidePlataDeschisaIngwebpay(admin, p, "expirata", MOTIV_NECUNOSCUTA_LA_ING)) {
        inchise++;
        lamurite.add(p.id);
      } else await atinge(p.id);
      continue;
    }
    /* Refuzul de acces a pus deja intrerupatorul si i-a scris comerciantului (in `intreabaSiAplicaIngwebpay`). */
    if (r.fel === "refuz") taceri.raspunde(p.mediu);
    else if (r.fel === "reincearca") taceri.tace(p.mediu);
    /* ⚠ Fara raspuns, plata NU se inchide si NU se trage nicio concluzie: ramane la rand si se intreaba din nou. */
    if (deschisa) neverificate.add(p.business_id);
    await atinge(p.id);
  }
  sarite += laRand - deIntrebat.length;

  /*
   * ⚠ COMERCIANTUL AFLA cand despre o plata deschisa nu am putut afla nimic de sase ore: fara notificari de la banca,
   * altfel n-ar afla decat de la un client care a platit si nu si-a primit comanda. O plata inca „neplatita” dupa
   * atata timp e una la care ING n-a raspuns niciodata (cu raspuns, ar fi fost de mult expirata ori respinsa).
   */
  for (const businessId of neverificate) {
    const vechi = toateDeschise.filter((p) => p.business_id === businessId && !!p.ing_order_id && !lamurite.has(p.id)
      && (p.stare === "trimisa" || p.stare === "in_curs") && inceput - Date.parse(p.created_at) > FARA_RASPUNS_DE_SPUS_MS);
    if (vechi.length > 0) await spuneCaIngNuRaspunde(admin, businessId, vechi.map((p) => p.order_number), ACTIUNE);
  }

  // ─── 4. Banii care s-au intors ─────────────────────────────────────────────
  /* Randul de paza: toate platile incasate din ultimele 120 de zile, cea mai de demult intrebata intai (vezi antetul). */
  const { data: deVerificat, error: eVerificat } = await admin
    .from("ingwebpay_plati")
    .select("*")
    .eq("stare", "platita")
    .gte("created_at", iso(Date.now() - ZILE_PAZA * ZI))
    .lt("created_at", iso(Date.now() - PAZA_DUPA_MS))
    .or(`interogata_la.is.null,interogata_la.lt."${iso(Date.now() - PAZA_LA_MS)}"`)
    .order("interogata_la", { ascending: true, nullsFirst: true })
    .limit(MAX_PAZA);
  if (eVerificat) {
    await logError({ action: ACTIUNE, message: `platile incasate nu s-au putut citi: ${eVerificat.message}`, severity: "warning" });
  }
  /** Plata isi lasa locul din rand: urmatoarea intrebare vine peste `pesteMs`. */
  const amana = async (id: string, pesteMs: number) => {
    await admin.from("ingwebpay_plati").update({ interogata_la: iso(Date.now() - PAZA_LA_MS + pesteMs) }).eq("id", id);
  };
  for (const p of (deVerificat ?? []) as RandPlata[]) {
    if (gata(p)) { sarite++; continue; }
    const cadenta = cadentaPazei(Date.now() - Date.parse(p.created_at));
    /* Intoarsa toata: nu mai are ce afla. Iese din rand de tot, fara niciun apel la ING. */
    if (intoarsaToata(p)) { await amana(p.id, (ZILE_PAZA + 1) * ZI); continue; }
    const cfg = await configul(p.business_id);
    /* Setarile nu s-au putut citi: se reia la rularea urmatoare. Magazin deconectat, alt utilizator API ori date de acces refuzate: la cadenta obisnuita. */
    if (cfg === undefined) { sarite++; continue; }
    if (!cfg || !configPotrivita(cfg, p)) { sarite++; await amana(p.id, cadenta); continue; }
    const r = await verificaBaniiIntorsiIngwebpay(admin, cfg, p, "cron");
    /* O intrebare picata NU inseamna „nu s-a intors nimic”: nu se socoteste intrebata; se reia curand, de la coada randului. */
    if (r.fel !== "ok") {
      sarite++;
      if (r.fel === "reincearca") {
        if (r.tacere) taceri.tace(p.mediu); else taceri.raspunde(p.mediu);
      }
      await amana(p.id, PAZA_REIA_MS);
      continue;
    }
    taceri.raspunde(p.mediu);
    pazite++;
    if (r.schimbat) intoarse++;
    await amana(p.id, cadenta);
  }

  const tacute = taceri.oprite();
  if (sarite > 0) console.log(`[${ACTIUNE}] ${sarite} plati raman pentru rularea urmatoare${tacute.length > 0 ? ` (ING nu raspunde: ${tacute.join(", ")})` : ""}`);
  return {
    ok: true,
    cercetate: toateDeschise.length,
    intrebate, uitate, inchise, legate, pazite, intoarse, sarite,
  };
}
