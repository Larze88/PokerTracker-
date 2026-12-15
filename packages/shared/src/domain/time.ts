/** Kalenderfunktionen in der App-Zeitzone (Europe/Berlin). */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Lokales Kalenderdatum 'YYYY-MM-DD' eines UTC-Zeitpunkts. */
export function localDate(iso: string, tz: string): string {
  return fmt(tz).format(new Date(iso));
}

/** ISO-Woche, z. B. '2026-W49' (Woche beginnt Montag). */
export function isoWeek(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7; // So = 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Donnerstag derselben ISO-Woche
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export type Bucket = 'day' | 'week' | 'month' | 'year';
export function bucketKey(date: string, bucket: Bucket): string {
  switch (bucket) {
    case 'day':
      return date;
    case 'week':
      return isoWeek(date);
    case 'month':
      return date.slice(0, 7);
    case 'year':
      return date.slice(0, 4);
  }
}

export interface Interval {
  startMs: number;
  endMs: number;
}

/** Fügt überlappende Intervalle zusammen und liefert die Gesamtdauer in Minuten (Wandzeit). */
export function mergedMinutes(intervals: readonly Interval[]): number {
  const sorted = intervals.filter((i) => i.endMs > i.startMs).sort((a, b) => a.startMs - b.startMs);
  let total = 0;
  let cur: Interval | null = null;
  for (const i of sorted) {
    if (!cur || i.startMs > cur.endMs) {
      if (cur) total += cur.endMs - cur.startMs;
      cur = { ...i };
    } else if (i.endMs > cur.endMs) cur.endMs = i.endMs;
  }
  if (cur) total += cur.endMs - cur.startMs;
  return Math.round(total / 60_000);
}

/** Dauer in Minuten aus Start/Ende, falls beide vorhanden. */
export function minutesBetween(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null;
  const ms = Date.parse(endIso) - Date.parse(startIso);
  return ms >= 0 ? Math.round(ms / 60_000) : null;
}

/** UTC-Zeitpunkt (ms) von 00:00 Uhr Ortszeit am Kalenderdatum `date` in Zeitzone `tz`. */
export function zonedMidnightUtc(date: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(ms));
    const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return asUtc - ms;
  };
  let result = guess - offsetAt(guess);
  result = guess - offsetAt(result); // Korrektur an Sommerzeit-Grenzen
  return result;
}

/** Kalenderdatum + n Tage */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
