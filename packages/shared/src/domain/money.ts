/** Geldbeträge sind immer ganze Cent (sichere Ganzzahlen). Keine Fließkommaarithmetik für Geld. */
export function assertCents(value: number, label = 'Betrag'): number {
  if (!Number.isSafeInteger(value))
    throw new Error(`${label} muss ein ganzzahliger Centbetrag sein (erhalten: ${value})`);
  return value;
}

export function sumCents(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) total += assertCents(v);
  if (!Number.isSafeInteger(total)) throw new Error('Summe außerhalb des sicheren Zahlenbereichs');
  return total;
}

/**
 * Quotient für Kennzahlen (ROI, BB/100 …). Erst ganz am Ende aus Cent-Summen berechnet;
 * gerundet wird nur bei der Anzeige. Liefert null bei Division durch 0.
 */
export function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return numerator / denominator;
}
