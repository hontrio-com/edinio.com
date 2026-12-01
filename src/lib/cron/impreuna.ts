/**
 * Mai multe treceri de cron pornite DEODATA, intr-o singura rulare.
 *
 * ═══ DE CE EXISTA (01.12.2026) ═══
 *
 * Vercel taxeaza memoria unei functii cat timp aceasta are o cerere in lucru, inclusiv cat doar ASTEAPTA raspunsul
 * altcuiva (o piata, baza). Trei sincronizari de marketplace lucrau fiecare in jur de 20 de secunde in FIECARE minut,
 * si cand nu aveau nimic de trimis: intreaba piata de comenzi si de stari. Fiind trei rute, erau trei functii, deci
 * se platea SUMA lor (masurat: 24 + 22 + 19 = 65 de secunde de functie pe minut, cam 80% din toata memoria platita).
 *
 * Pornite deodata, in aceeasi rulare, se plateste cea mai LUNGA dintre ele, nu suma. Nimic din ce face fiecare nu se
 * schimba: acelasi ritm (o trecere pe minut), aceiasi pasi, aceeasi cerere primita.
 *
 * ═══ CE SE PIERDE, SI DE CE E ACCEPTAT ═══
 *
 * Izolarea de proces: trecerile impart acum acelasi proces. O exceptie ARUNCATA de una e prinsa aici si nu le atinge
 * pe celelalte; o cadere a procesului intreg (memorie, o promisiune respinsa si neprinsa) le opreste pe toate pentru
 * minutul acela, pana la rularea urmatoare. De aceea aici intra numai treceri care suporta deja doi lucratori deodata
 * (isi revendica munca din coada cu termen) si care nu tin stare comuna la nivel de modul.
 *
 * ⚠ `maxDuration` al unui membru NU se mai aplica: limita e a rutei care le porneste. O trecere care depasea limita ei
 * era oprita de platforma; aici merge pana la capat ori pana la limita rutei comune.
 */

/** O trecere: numele ei (pentru jurnal) si pornirea. */
export interface Membru {
  nume: string;
  ruleaza: () => Promise<Response> | Response;
}

export interface RezultatMembru {
  nume: string;
  /** Codul raspunsului, sau `aruncat` cand trecerea a aruncat in loc sa raspunda. */
  stare: number | "aruncat";
  /** Cat a durat, in milisecunde. */
  ms: number;
  /** Ce a raspuns (corpul JSON), cand a raspuns cu JSON. */
  raspuns?: unknown;
  /** Mesajul exceptiei, cand a aruncat. */
  eroare?: string;
}

export interface RezultatImpreuna {
  /** Toate au raspuns, si niciuna cu eroare (cod sub 400). */
  toateBine: boolean;
  /** In ordinea in care au fost date, nu in cea in care s-au terminat. */
  rezultate: RezultatMembru[];
}

async function ruleazaUnul(membru: Membru, acum: () => number): Promise<RezultatMembru> {
  const inceput = acum();
  try {
    /* `await` pe chemare, nu pe o promisiune facuta dinainte: o trecere care arunca pe loc (inainte de primul ei
       `await`) e prinsa tot aici, nu scapa in afara. */
    const raspuns = await membru.ruleaza();
    let corp: unknown;
    try {
      corp = await raspuns.clone().json();
    } catch {
      corp = undefined;
    }
    return { nume: membru.nume, stare: raspuns.status, ms: acum() - inceput, ...(corp === undefined ? {} : { raspuns: corp }) };
  } catch (e) {
    return {
      nume: membru.nume,
      stare: "aruncat",
      ms: acum() - inceput,
      eroare: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Porneste toate trecerile in acelasi moment si le asteapta pe toate.
 *
 * ⚠ NU se opreste la prima care cade si nu arunca niciodata: o trecere stricata nu are voie sa le lase pe celelalte
 * fara rularea lor din minutul acesta.
 */
export async function ruleazaImpreuna(
  membri: readonly Membru[],
  acum: () => number = Date.now,
): Promise<RezultatImpreuna> {
  const rezultate = await Promise.all(membri.map((m) => ruleazaUnul(m, acum)));
  const toateBine = rezultate.every((r) => typeof r.stare === "number" && r.stare < 400);
  return { toateBine, rezultate };
}

/** Un rand de jurnal pentru toata rularea: `nume=cod/durata`, in ordinea membrilor. */
export function randDeJurnal(rezultate: readonly RezultatMembru[]): string {
  return rezultate.map((r) => `${r.nume}=${r.stare}/${r.ms}ms`).join(" ");
}
