/**
 * Reine Darstellungsfunktionen (de-DE). Hier wird NICHTS berechnet –
 * alle Kennzahlen kommen fertig aus dem Backend (docs/01-architektur.md).
 */
const TZ = 'Europe/Berlin';

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const euroSigned = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero',
});

export function formatEuro(cents: number, opts: { signed?: boolean } = {}): string {
  return (opts.signed ? euroSigned : euro).format(cents / 100);
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('de-DE', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('de-DE', { timeZone: TZ, dateStyle: 'medium' }).format(new Date(iso));
}

export function toneClass(cents: number): string {
  return cents > 0 ? 'profit' : cents < 0 ? 'loss' : '';
}
