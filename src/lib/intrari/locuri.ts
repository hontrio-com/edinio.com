import { NextResponse } from "next/server";

/**
 * LOCURI PE INSTANTA: cate cereri de acelasi fel lucreaza deodata intr-o instanta Vercel.
 *
 * ═══ ⚠⚠ DE CE (09.12.2026) ═══
 *
 * Pe Vercel (Fluid) se plateste memoria fiecarei instante cat timp traieste, iar o instanta tine multe
 * cereri deodata. Cand baza raspunde greu, cererile nu se mai termina, se aduna, iar platforma porneste
 * instante noi de 2 GB care si ele asteapta. Pe 08.12 asta a costat 415 GB-ore de memorie in doua ore, la
 * un val de notificari Google Merchant (memoria `valul-gmc-a-dat-jos-baza-2026-12-08`).
 *
 * Plafonul numara cererile IN LUCRU, nu pe cele pe secunda. Cand totul merge repede, 25 de locuri duc zeci
 * de cereri pe secunda; cand baza se ineaca si fiecare cerere sta secunde, locurile se umplu, iar restul
 * sunt refuzati pe loc. Refuzul nu atinge nici baza, nici reteaua: costa o milisecunda.
 *
 * ⚠ CE RASPUNDE REFUZUL: ce raspundea deja ruta la o cadere a ei. Plafonul nu schimba hotararea nimanui.
 *   - 200, prin `{ plin }`: rutele care raspund DINADINS mereu 200, ca expeditorul sa nu ne reia la gramada,
 *     uneori zile la rand (Google Merchant, Innoship, eMAG, Trendyol, SMSO, notice.ro, Brevo, Mailchimp).
 *     Acolo un mesaj refuzat se pierde, ca la orice cadere de-a noastra; starile, comenzile si urmarirea le
 *     aduc oricum cronurile. Lista e pazita in `durate.test.ts`.
 *   - 503 cu `Retry-After` (implicit): theMarketer, About You, easySales, la care 503 era deja raspunsul
 *     ales pentru o cadere trecatoare; si semnalele din vitrina, pe care browserul nu le reia.
 *
 * ⚠ CE NU E: o margine globala. Fiecare instanta are locurile ei. Marginea pe tot proiectul o pot pune doar
 * regulile din Vercel Firewall.
 */

const ocupate = new Map<string, number>();

/** Ocupa un loc; intoarce eliberarea, sau `null` cand locurile felului sunt pline. Eliberarea e idempotenta. */
export function ocupaLoc(fel: string, maxim: number): (() => void) | null {
  const n = ocupate.get(fel) ?? 0;
  if (n >= maxim) return null;
  ocupate.set(fel, n + 1);
  let eliberat = false;
  return () => {
    if (eliberat) return;
    eliberat = true;
    const ramase = (ocupate.get(fel) ?? 1) - 1;
    if (ramase <= 0) ocupate.delete(fel);
    else ocupate.set(fel, ramase);
  };
}

/** Cate locuri ale felului sunt ocupate acum (pentru probe si jurnal). */
export function locuriOcupate(fel: string): number {
  return ocupate.get(fel) ?? 0;
}

/** Raspunsul pentru „revino mai tarziu”: 503 cu `Retry-After`, fara nimic de pastrat pe drum. */
export function raspunsAglomerat(secunde = 30, motiv = "aglomerat, reincercati mai tarziu"): NextResponse {
  return NextResponse.json(
    { error: motiv },
    { status: 503, headers: { "retry-after": String(secunde), "cache-control": "no-store" } },
  );
}

/**
 * O cadere trecatoare la o ruta care raspunde mereu 200 (baza cazuta sau prea lenta): un rand rar in jurnal,
 * iar ruta raspunde apoi cu 200-ul ei. Mesajul se pierde, ca la orice cadere de dinainte de 09.12.2026, dar
 * acum se vede.
 */
export function mesajPierdut(fel: string, motiv: string, detalii?: unknown): void {
  jurnalRar(`${fel}:${motiv}`, `[${fel}] ${motiv}; raspuns 200, mesajul se pierde`, detalii);
}

/**
 * Lucrul, intr-un loc al felului. Cu locurile pline raspunde fara sa-l porneasca: implicit
 * `raspunsAglomerat()` (503, expeditorul reia), iar la rutele care raspund mereu 200, `plin()` (vezi capul
 * fisierului). Locul se elibereaza si cand lucrul arunca.
 */
export async function cuLoc<R extends Response>(
  fel: string,
  maxim: number,
  lucru: () => Promise<R>,
  optiuni: { plin?: () => R | NextResponse } = {},
): Promise<R | NextResponse> {
  const elibereaza = ocupaLoc(fel, maxim);
  if (!elibereaza) {
    jurnalRar(`locuri-pline:${fel}`, `[intrari] ${fel}: ${maxim} cereri in lucru pe instanta, restul sunt refuzate pe loc`);
    return optiuni.plin ? optiuni.plin() : raspunsAglomerat();
  }
  try {
    return await lucru();
  } finally {
    elibereaza();
  }
}

const scrisLa = new Map<string, number>();

/**
 * Un rand in jurnal cel mult o data pe minut pentru aceeasi cheie, pe instanta. Intr-un val de mii de
 * cereri pe minut, un rand la fiecare ar fi umplut jurnalul si n-ar fi spus nimic in plus.
 */
export function jurnalRar(cheie: string, mesaj: string, detalii?: unknown): void {
  const acum = Date.now();
  if ((scrisLa.get(cheie) ?? 0) > acum - 60_000) return;
  if (scrisLa.size > 500) scrisLa.clear();
  scrisLa.set(cheie, acum);
  if (detalii === undefined) console.warn(mesaj);
  else console.warn(mesaj, detalii);
}

/** Pentru probe: locurile si jurnalul pornesc de la zero. */
export function golesteLocurile(): void {
  ocupate.clear();
  scrisLa.clear();
}
