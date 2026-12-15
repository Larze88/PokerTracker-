/**
 * Darstellung gespeicherter Einträge als Vorlagen-Zeile (für Konfliktansicht und Export).
 */
import type { CashGame, TournamentEntry } from '@poker/shared';
import { localDate } from '@poker/shared/domain';

function euro(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  const neg = cents < 0;
  const a = Math.abs(cents);
  return `${neg ? '-' : ''}${Math.floor(a / 100)},${String(a % 100).padStart(2, '0')}`;
}
function hhmm(iso: string | null, tz: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}
function dayDe(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}
function timeField(date: string, iso: string | null, tz: string): string {
  if (!iso) return '';
  const local = localDate(iso, tz);
  return local === date ? hhmm(iso, tz) : `${dayDe(local)} ${hhmm(iso, tz)}`;
}

const STATUS_DE = {
  finished: 'beendet',
  running: 'läuft',
  registered: 'angemeldet',
  cancelled: 'storniert',
} as const;

export function cashToRow(g: CashGame, accountName: string, tz: string): Record<string, string> {
  return {
    date: dayDe(g.sessionDate),
    account: accountName,
    platform: g.platformName,
    variant: g.variantCode,
    sb: euro(g.smallBlindCents),
    bb: euro(g.bigBlindCents),
    buyin: g.investedCents ? euro(g.investedCents) : '',
    cashout: euro(g.cashedOutCents),
    start: timeField(g.sessionDate, g.startedAt, tz),
    end: timeField(g.sessionDate, g.endedAt, tz),
    duration: g.startedAt && g.endedAt ? '' : (g.durationMinutes?.toString() ?? ''),
    hands: g.handsCount?.toString() ?? '',
    tableSize: g.tableSize?.toString() ?? '',
    fee: g.feesChargedCents ? euro(g.feesChargedCents) : '',
    rake: euro(g.rakeAttributedCents),
    notes: g.notes ?? '',
  };
}

export function entryToRow(e: TournamentEntry, accountName: string, tz: string): Record<string, string> {
  return {
    date: dayDe(e.sessionDate),
    account: accountName,
    platform: e.platformName,
    format: e.tournament.formatCode,
    variant: e.tournament.variantCode,
    name: e.tournament.name,
    buyin: euro(e.tournament.buyinCents),
    fee: euro(e.tournament.feeCents),
    reentries: e.reentries ? String(e.reentries) : '',
    status: STATUS_DE[e.status],
    position: e.finishPosition?.toString() ?? '',
    entrants: e.tournament.entrants?.toString() ?? '',
    prize: e.prizeCents ? euro(e.prizeCents) : '',
    bounty: e.bountyCents ? euro(e.bountyCents) : '',
    multiplier: e.spinMultiplier ? String(e.spinMultiplier).replace('.', ',') : '',
    start: timeField(e.sessionDate, e.startedAt, tz),
    end: timeField(e.sessionDate, e.endedAt, tz),
    duration: e.startedAt && e.endedAt ? '' : (e.durationMinutes?.toString() ?? ''),
    notes: e.notes ?? '',
  };
}

export { euro as centsToDe, dayDe };
