/**
 * Codarile textelor GP webpay: UTF-8 si Windows-1250 (in care GPE scrie `RESULTTEXT` prin adresa si, pentru unele
 * texte, semneaza). Modul PUR.
 */

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });

/**
 * Decodorul Windows-1250 al platformei (cere ICU complet, ca in Node-ul oficial). ⚠ Daca lipseste, modulul se incarca
 * totusi: textul se citeste ca Latin-1, iar a doua incercare (recodarea) nu se mai face. Verificarea ramane stricta.
 */
const CP1250: TextDecoder | null = (() => {
  try {
    return new TextDecoder("windows-1250");
  } catch {
    return null;
  }
})();

/** Caracter -> octet in Windows-1250, facut din decodorul platformei (aceeasi tabela, fara una scrisa de mana). */
const IN_CP1250: Map<string, number> | null = (() => {
  if (!CP1250) return null;
  const m = new Map<string, number>();
  const toti = CP1250.decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  for (let i = 0; i < 256; i++) if (!m.has(toti[i])) m.set(toti[i], i);
  return m;
})();

export const areNonAsciiGp = (b: Uint8Array): boolean => b.some((x) => x > 0x7f);

/** Octetii ca text, daca sunt UTF-8 valid; altfel `null`. */
export function utf8ValidGp(b: Uint8Array): string | null {
  try {
    return UTF8_STRICT.decode(b);
  } catch {
    return null;
  }
}

/** Textul in Windows-1250; `null` daca are un caracter pe care codarea nu-l are (ori platforma n-are codarea). */
export function inCp1250Gp(text: string): Buffer | null {
  if (!IN_CP1250) return null;
  const out: number[] = [];
  for (const ch of text) {
    const b = IN_CP1250.get(ch);
    if (b === undefined) return null;
    out.push(b);
  }
  return Buffer.from(out);
}

/** Octetii Windows-1250 ca text; `null` daca platforma n-are codarea. */
export function dinCp1250Gp(b: Uint8Array): string | null {
  return CP1250 ? CP1250.decode(b) : null;
}

/** Octetii ca text pentru om: UTF-8 daca sunt UTF-8 valid, altfel Windows-1250 (ori Latin-1, fara ICU). */
export function textDinOctetiGp(b: Uint8Array): string {
  return utf8ValidGp(b) ?? dinCp1250Gp(b) ?? Buffer.from(b).toString("latin1");
}
