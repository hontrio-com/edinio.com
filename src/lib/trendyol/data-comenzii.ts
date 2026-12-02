import type { TrendyolShipmentPackage } from "./types";

/**
 * Cand a fost pusa, CU ADEVARAT, o comanda Trendyol.
 *
 * ═══ DE CE EXISTA (01.12.2026) ═══
 *
 * Comanda se scria cu `created_at` = clipa in care o vedeam noi. Cat timp o vedeam la un minut dupa ce era pusa, era
 * totuna. Dar un pachet poate fi vazut prima oara cu saptamani intarziere: la conectare, dupa o intrerupere, ori cand
 * vine doar prin notificare (comenzile din alte tari, pe care citirea nu le cerea). Atunci comanda aparea drept
 * „de azi”: un magazin a avut intr-o zi 84 de comenzi „noi”, din care 74 erau livrate de mult.
 *
 * ═══ ⚠ `orderDate` VINE DECALAT CU TREI ORE, restul datelor NU ═══
 *
 * Citat din documentatia lor (getShipmentPackages): „orderDate, Timestamp (milliseconds) formatinda GMT +3 olarak
 * iletilir. createdDate bilgileri ise GMT formatinda iletilir.” Adica `orderDate` e ora Turciei scrisa ca epoca, iar
 * `packageHistories[].createdDate` si `lastModifiedDate` sunt epoca obisnuita. In exemplul lor, `orderDate` e cu
 * 2 ore si 59 de minute peste prima intrare din istoric.
 *
 * ⚠ SE VERIFICA PE PACHET, nu se crede pe cuvant: forma raspunsului lor a mai diferit de documentatie. Cand pachetul
 * isi aduce istoricul, prima lui intrare spune care dintre cele doua citiri e cea buna. Fara istoric, ramane cea din
 * documentatie, dar marcata nesigura, iar apelantul cere atunci o intarziere mare inainte sa se atinga de data.
 */

/** Cu cat e `orderDate` peste ora adevarata (GMT+3, fara ora de vara din 2016). */
export const DECALAJ_ORDER_DATE_MS = 3 * 60 * 60 * 1000;

/** Cat de aproape trebuie sa fie doua ceasuri ca sa spunem „aceeasi clipa”. */
const TOLERANTA_MS = 10 * 60 * 1000;

/** Sub intarzierea asta, comanda e „vazuta la timp” si isi pastreaza clipa scrierii. */
export const INTARZIERE_SIGURA_MS = 15 * 60 * 1000;

/**
 * Cand citirea lui `orderDate` NU s-a putut verifica pe istoric, greseala posibila e de trei ore. Sub sase ore de
 * intarziere nu se atinge nimic: o comanda proaspata nu are voie sa fie mutata cu trei ore in urma pe o presupunere.
 */
export const INTARZIERE_NESIGURA_MS = 6 * 60 * 60 * 1000;

/** Nimic din viitor (peste marja ceasurilor) si nimic mai vechi de doi ani: acelea sunt date stricate. */
const MARJA_VIITOR_MS = 5 * 60 * 1000;
const CEL_MAI_VECHI_MS = 2 * 365 * 24 * 60 * 60 * 1000;

function epoca(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Cea mai veche intrare din istoricul pachetului (epoca obisnuita), sau `null` cand nu vine istoric. */
function primaIntrareDinIstoric(pkg: TrendyolShipmentPackage): number | null {
  const istoric = (pkg as { packageHistories?: unknown }).packageHistories;
  if (!Array.isArray(istoric)) return null;
  let prima: number | null = null;
  for (const intrare of istoric) {
    const t = epoca((intrare as { createdDate?: unknown } | null)?.createdDate);
    if (t != null && (prima == null || t < prima)) prima = t;
  }
  return prima;
}

export interface DataComenzii {
  /** Clipa in care a fost pusa comanda, epoca obisnuita in milisecunde. */
  ms: number;
  /** Citirea a fost verificata pe istoricul pachetului (ori vine chiar din el). */
  sigura: boolean;
}

/** Clipa in care a fost pusa comanda, sau `null` cand pachetul nu spune nimic folositor. */
export function dataComenziiTrendyol(pkg: TrendyolShipmentPackage): DataComenzii | null {
  const data = epoca(pkg.orderDate);
  const istoric = primaIntrareDinIstoric(pkg);

  if (data == null) return istoric != null ? { ms: istoric, sigura: true } : null;

  if (istoric != null) {
    /* Cum scrie documentatia: `orderDate` e cu trei ore peste clipa in care s-a nascut pachetul. */
    if (Math.abs(data - DECALAJ_ORDER_DATE_MS - istoric) <= TOLERANTA_MS) {
      return { ms: data - DECALAJ_ORDER_DATE_MS, sigura: true };
    }
    /* Altfel decat scrie documentatia: `orderDate` vine deja ca epoca obisnuita. */
    if (Math.abs(data - istoric) <= TOLERANTA_MS) return { ms: data, sigura: true };
    /* Istoricul incepe in alta parte (un pachet spart ori refacut mai tarziu): nu dovedeste nimic. */
  }
  return { ms: data - DECALAJ_ORDER_DATE_MS, sigura: false };
}

/**
 * Data de scris pe comanda, ori `null` = „las-o pe clipa scrierii”.
 *
 * ⚠ `null` pentru o comanda vazuta la timp, DINADINS: tot ce asteapta comenzi noi dupa `created_at` (liste, contoare)
 * o gaseste exact ca pana acum. Se muta in urma numai comanda vazuta cu intarziere adevarata.
 */
export function dataDeScris(pkg: TrendyolShipmentPackage, acumMs: number = Date.now()): string | null {
  const d = dataComenziiTrendyol(pkg);
  if (!d) return null;
  if (d.ms > acumMs + MARJA_VIITOR_MS || d.ms < acumMs - CEL_MAI_VECHI_MS) return null;
  const prag = d.sigura ? INTARZIERE_SIGURA_MS : INTARZIERE_NESIGURA_MS;
  return acumMs - d.ms > prag ? new Date(d.ms).toISOString() : null;
}

/**
 * Pentru o comanda DEJA scrisa: data buna si pragul peste care data scrisa e socotita gresita.
 *
 * Se indreapta numai intr-un sens: o comanda scrisa MAI TARZIU decat a fost pusa. `created_at` mai devreme decat data
 * lor nu se atinge (n-are cum sa vina din intarzierea noastra).
 */
export function indreptareaDatei(
  pkg: TrendyolShipmentPackage, acumMs: number = Date.now(),
): { data: string; scrisaDupa: string } | null {
  const d = dataComenziiTrendyol(pkg);
  if (!d) return null;
  if (d.ms > acumMs + MARJA_VIITOR_MS || d.ms < acumMs - CEL_MAI_VECHI_MS) return null;
  const prag = d.sigura ? INTARZIERE_SIGURA_MS : INTARZIERE_NESIGURA_MS;
  return { data: new Date(d.ms).toISOString(), scrisaDupa: new Date(d.ms + prag).toISOString() };
}
