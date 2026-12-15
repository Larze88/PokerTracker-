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

const pct = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const dec = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const int = new Intl.NumberFormat('de-DE');

export function formatPercent(v: number | null | undefined, opts: { signed?: boolean } = {}): string {
  if (v === null || v === undefined) return '–';
  return `${opts.signed && v > 0 ? '+' : ''}${pct.format(v)} %`;
}
export function formatDecimal(v: number | null | undefined): string {
  return v === null || v === undefined ? '–' : dec.format(v);
}
export function formatInt(v: number | null | undefined): string {
  return v === null || v === undefined ? '–' : int.format(v);
}
export function formatEuroOrDash(cents: number | null | undefined, opts: { signed?: boolean } = {}): string {
  return cents === null || cents === undefined ? '–' : formatEuro(cents, opts);
}

/** 135 → „2:15 h“ */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return '–';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}:${String(m).padStart(2, '0')} h`;
}

/** Kalenderdatum 'YYYY-MM-DD' → „20.11.2026“ */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}

const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' });
export function formatDayLong(date: string): string {
  return `${weekday.format(new Date(`${date}T12:00:00Z`))}, ${formatDay(date)}`;
}

export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat('de-DE', { timeZone: TZ, timeStyle: 'short' }).format(new Date(iso));
}

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
/** Zeitreihen-Schlüssel (Tag, Woche, Monat, Jahr) lesbar machen */
export function formatBucket(key: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return formatDay(key).slice(0, 6);
  if (/^\d{4}-W\d{2}$/.test(key)) return `KW ${key.slice(6)}/${key.slice(2, 4)}`;
  if (/^\d{4}-\d{2}$/.test(key)) return `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(2, 4)}`;
  return key;
}

/**
 * Euro-Eingabe → Cent. Akzeptiert „12,50“, „1.234,56“, „12.5“, „-3“.
 * Liefert null bei leerer oder ungültiger Eingabe.
 */
export function parseEuro(input: string): number | null {
  let s = input.trim().replace(/\s|€/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Cent → Eingabetext „12,50“ */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const s =
    abs % 100 === 0 ? String(abs / 100) : `${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

/** ISO (UTC) → Wert für <input type="datetime-local"> in Ortszeit */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function localInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Heutiges Datum (Ortszeit des Geräts) als 'YYYY-MM-DD' */
export function todayLocal(): string {
  return isoToLocalInput(new Date().toISOString()).slice(0, 10);
}
export function nowLocalInput(): string {
  return isoToLocalInput(new Date().toISOString());
}
