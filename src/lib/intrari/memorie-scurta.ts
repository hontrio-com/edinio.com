/**
 * MEMORIE SCURTA PE INSTANTA: un raspuns al bazei tinut cateva minute in memoria procesului.
 *
 * ═══ ⚠⚠ DE CE EXISTA (09.12.2026) ═══
 *
 * Pe 08.12 Google a trimis peste 100 de mii de notificari in 45 de minute (~64 pe secunda), dupa
 * revendicarea site-ului eSAFE. Webhook-ul cauta la FIECARE notificare magazinele contului Merchant prin
 * vederea `store_settings`, care decripteaza configurarea pe toate cele ~180 de randuri ca sa poata filtra
 * pe un camp din ea. Baza Small s-a sufocat si a cazut 5 minute, iar functiile Vercel care o asteptau s-au
 * inmultit (memoria lor se plateste si in asteptare). Vezi memoria `valul-gmc-a-dat-jos-baza-2026-12-08`.
 *
 * Raspunsul la „ce magazine are contul X” sau „al cui e secretul Y” se schimba o data la cateva saptamani,
 * deci se poate tine minte cateva minute: o instanta calda intreaba baza o data, nu la fiecare cerere.
 *
 * ⚠ CE NU FACE:
 * - nu tine minte ERORILE: o cautare cazuta arunca, iar urmatoarea cerere intreaba din nou;
 * - nu e memorie comuna: fiecare instanta are a ei, deci dupa o schimbare (secret rotit, magazin
 *   deconectat) raspunsul vechi mai traieste cel mult `ttlMs` pe instantele calde;
 * - cererile simultane pentru aceeasi cheie asteapta O SINGURA cautare. Altfel, pe o instanta rece, un val
 *   de 200 de cereri ar fi pornit 200 de cautari identice deodata, adica exact varful de evitat.
 */

type Intrare<V> = { valoare: V; expiraLa: number };

export type OptiuniMemorie<V> = {
  /** Cat traieste un raspuns, in ms. */
  ttlMs: number;
  /** Cat traieste un raspuns „gol” (niciun magazin), in ms. Mai scurt: un magazin abia conectat sa nu astepte. */
  ttlGolMs?: number;
  /** Ce inseamna „gol”. Implicit: `null`, `undefined` sau o lista goala. */
  eGol?: (v: V) => boolean;
  /** Plafonul de chei; peste el pleaca intai cele expirate, apoi cele mai vechi. */
  maxIntrari?: number;
};

const toate = new Set<{ goleste(): void }>();

const golImplicit = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

export class MemorieScurta<V> {
  private readonly harta = new Map<string, Intrare<V>>();
  private readonly inZbor = new Map<string, Promise<V>>();
  private readonly ttlMs: number;
  private readonly ttlGolMs: number;
  private readonly eGol: (v: V) => boolean;
  private readonly maxIntrari: number;

  constructor(optiuni: OptiuniMemorie<V>) {
    this.ttlMs = optiuni.ttlMs;
    this.ttlGolMs = optiuni.ttlGolMs ?? optiuni.ttlMs;
    this.eGol = optiuni.eGol ?? golImplicit;
    this.maxIntrari = optiuni.maxIntrari ?? 500;
    toate.add(this);
  }

  /** Raspunsul tinut minte, sau `aduce()` o singura data pentru toti cei care il cer deodata. */
  async ia(cheie: string, aduce: () => Promise<V>): Promise<V> {
    const gasit = this.harta.get(cheie);
    if (gasit && gasit.expiraLa > Date.now()) return gasit.valoare;
    const pornit = this.inZbor.get(cheie);
    if (pornit) return pornit;
    const cautare = (async () => {
      try {
        const valoare = await aduce();
        this.pune(cheie, valoare);
        return valoare;
      } finally {
        this.inZbor.delete(cheie);
      }
    })();
    this.inZbor.set(cheie, cautare);
    return cautare;
  }

  /** Exista un raspuns proaspat pentru cheie? */
  are(cheie: string): boolean {
    const gasit = this.harta.get(cheie);
    return !!gasit && gasit.expiraLa > Date.now();
  }

  pune(cheie: string, valoare: V): void {
    const acum = Date.now();
    if (this.harta.size >= this.maxIntrari && !this.harta.has(cheie)) {
      for (const [k, v] of this.harta) if (v.expiraLa <= acum) this.harta.delete(k);
      while (this.harta.size >= this.maxIntrari) {
        const primul = this.harta.keys().next();
        if (primul.done) break;
        this.harta.delete(primul.value);
      }
    }
    this.harta.delete(cheie);
    this.harta.set(cheie, { valoare, expiraLa: acum + (this.eGol(valoare) ? this.ttlGolMs : this.ttlMs) });
  }

  uita(cheie: string): void {
    this.harta.delete(cheie);
  }

  goleste(): void {
    this.harta.clear();
    this.inZbor.clear();
  }
}

/** Pentru probe: fiecare proba porneste fara nimic tinut minte. */
export function golesteMemoriileScurte(): void {
  for (const m of toate) m.goleste();
}
