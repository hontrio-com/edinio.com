/**
 * Numarul comenzii pentru om, cu UN SINGUR „#” in fata.
 *
 * ⚠ In baza, comenzile vitrinei il poarta deja („#1042”, masurat 04.12.2026: 1.496 din 1.534 in productie), iar
 * altele nu („1042”). Un `#${order_number}` scris in text dadea deci „##1042” in liste, in clopotel si in eticheta
 * trimisa in BaseLinker.
 */
export function numarCuDiez(n: unknown): string {
  const s = String(n ?? "").trim().replace(/^#+/, "").trim();
  return s ? `#${s}` : "#?";
}
