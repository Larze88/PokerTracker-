/** Aktueller Zeitpunkt als ISO-8601 in UTC – einheitliches Speicherformat. */
export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

export function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}

/** Zeitstempel für Dateinamen, z. B. 2026-12-06T0430Z */
export function fileTimestamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 16).replace(':', '') + 'Z';
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('de-DE', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
