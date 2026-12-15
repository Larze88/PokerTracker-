/**
 * Kennzahlen aus „Fakten“ (je Cash-Session bzw. Turnierteilnahme eine Zeile).
 * Alle Definitionen: docs/04-finanzkonzept.md §4.7. Reine Funktionen, keine DB.
 */
import { ratio, sumCents } from './money.js';
import { bucketKey, mergedMinutes, type Bucket, type Interval } from './time.js';

export interface BaseFact {
  id: number;
  parentSessionId: number;
  /** lokales Datum der übergeordneten Session (maßgeblich für Tag/Woche/Monat/Jahr) */
  date: string;
  platformId: number;
  platformName: string;
  platformKind: 'online' | 'live' | 'home';
  accountId: number;
  variantCode: string;
  formatCode: string;
  tableSize: number | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number | null;
  hands: number | null;
}

export interface CashFact extends BaseFact {
  type: 'cash';
  bigBlindCents: number;
  limitLabel: string;
  complete: boolean;
  /** Tischergebnis (null wenn unvollständig) */
  resultCents: number | null;
  feesChargedCents: number;
  rakeAttributedCents: number | null;
}

export interface TournamentFact extends BaseFact {
  type: 'tournament';
  name: string;
  status: 'registered' | 'running' | 'finished' | 'cancelled';
  /** Buy-in + Gebühr eines Einstiegs (für Buy-in-Stufen) */
  entryCostCents: number;
  stakeCents: number;
  feesCents: number;
  returnCents: number;
  prizeCents: number;
  bountyCents: number;
  isItm: boolean;
  finishPosition: number | null;
  entrants: number | null;
  spinMultiplier: number | null;
}

export type Fact = CashFact | TournamentFact;

/** Gewertet wird nur, was abgeschlossen und vollständig ist. */
export function isCounted(f: Fact): boolean {
  return f.type === 'cash' ? f.complete && f.resultCents !== null : f.status === 'finished';
}

export function factNet(f: Fact): number {
  if (f.type === 'cash') return (f.resultCents ?? 0) - f.feesChargedCents;
  return f.returnCents - f.stakeCents - f.feesCents;
}
export function factGross(f: Fact): number {
  if (f.type === 'cash') return f.resultCents ?? 0;
  return f.returnCents - f.stakeCents;
}
export function factFees(f: Fact): number {
  return f.type === 'cash' ? f.feesChargedCents : f.feesCents;
}

/** Stichprobengüte (Schwellen konfigurierbar, Vorschlag aus docs/04 §4.7). */
export const SAMPLE_THRESHOLDS = {
  bb100Hands: 10_000,
  bb100MinHands: 1_000,
  roiTournaments: 200,
  itmTournaments: 100,
  hourlyHours: 50,
};

export interface Sample {
  size: number;
  unit: string;
  reliable: boolean;
  hint: string | null;
}
function sample(size: number, unit: string, threshold: number, minimum = 1): Sample {
  const reliable = size >= threshold;
  let hint: string | null = null;
  if (size < minimum) hint = `Zu wenige Daten (${size} ${unit})`;
  else if (!reliable)
    hint = `Geringe Aussagekraft: ${size.toLocaleString('de-DE')} von empfohlen ${threshold.toLocaleString('de-DE')} ${unit}`;
  return { size, unit, reliable, hint };
}

export interface Group {
  key: string;
  label: string;
  count: number;
  netCents: number;
}

function groupBy(facts: readonly Fact[], keyOf: (f: Fact) => [string, string]): Group[] {
  const map = new Map<string, Group>();
  for (const f of facts) {
    const [key, label] = keyOf(f);
    const g = map.get(key) ?? { key, label, count: 0, netCents: 0 };
    g.count++;
    g.netCents += factNet(f);
    map.set(key, g);
  }
  return [...map.values()];
}

function interval(f: Fact): Interval | null {
  if (f.startedAt && f.endedAt) return { startMs: Date.parse(f.startedAt), endMs: Date.parse(f.endedAt) };
  if (f.startedAt && f.durationMinutes != null) {
    const s = Date.parse(f.startedAt);
    return { startMs: s, endMs: s + f.durationMinutes * 60_000 };
  }
  return null;
}

/**
 * Gespielte Wandzeit: überlappende Spiele (Multitabling) zählen nur einmal.
 * Spiele nur mit Dauer (ohne Startzeit) werden addiert.
 */
export function playTime(facts: readonly Fact[]): { minutes: number; timedCount: number } {
  const intervals: Interval[] = [];
  let loose = 0;
  let timedCount = 0;
  for (const f of facts) {
    const i = interval(f);
    if (i) {
      intervals.push(i);
      timedCount++;
    } else if (f.durationMinutes != null) {
      loose += f.durationMinutes;
      timedCount++;
    }
  }
  return { minutes: mergedMinutes(intervals) + loose, timedCount };
}

export interface Hourly {
  centsPerHour: number | null;
  minutes: number;
  basedOn: number;
  of: number;
  sample: Sample;
}
export function hourly(facts: readonly Fact[]): Hourly {
  const counted = facts.filter(isCounted);
  const timed = counted.filter((f) => interval(f) || f.durationMinutes != null);
  const { minutes } = playTime(timed);
  const net = sumCents(timed.map(factNet));
  const r = ratio(net * 60, minutes);
  return {
    centsPerHour: r === null ? null : Math.round(r),
    minutes,
    basedOn: timed.length,
    of: counted.length,
    sample: sample(Math.floor(minutes / 60), 'Stunden', SAMPLE_THRESHOLDS.hourlyHours),
  };
}

export interface OverviewStats {
  netCents: number;
  grossCents: number;
  feesCents: number;
  count: number;
  cashCount: number;
  tournamentCount: number;
  incompleteCount: number;
  runningCount: number;
  playMinutes: number;
  hourly: Hourly;
  byPlatform: Group[];
  byVariant: Group[];
  byFormat: Group[];
}

const FORMAT_LABEL: Record<string, string> = {
  CASH: 'Cash Game',
  MTT: 'MTT',
  SNG: 'Sit & Go',
  SPIN: 'Spin & Go',
};

export function overview(facts: readonly Fact[]): OverviewStats {
  const counted = facts.filter(isCounted);
  return {
    netCents: sumCents(counted.map(factNet)),
    grossCents: sumCents(counted.map(factGross)),
    feesCents: sumCents(counted.map(factFees)),
    count: counted.length,
    cashCount: counted.filter((f) => f.type === 'cash').length,
    tournamentCount: counted.filter((f) => f.type === 'tournament').length,
    incompleteCount: facts.filter((f) => f.type === 'cash' && !f.complete).length,
    runningCount: facts.filter(
      (f) => f.type === 'tournament' && (f.status === 'running' || f.status === 'registered'),
    ).length,
    playMinutes: playTime(counted).minutes,
    hourly: hourly(counted),
    byPlatform: groupBy(counted, (f) => [String(f.platformId), f.platformName]).sort(
      (a, b) => b.netCents - a.netCents,
    ),
    byVariant: groupBy(counted, (f) => [f.variantCode, f.variantCode]),
    byFormat: groupBy(counted, (f) => [f.formatCode, FORMAT_LABEL[f.formatCode] ?? f.formatCode]),
  };
}

export interface TimelinePoint {
  key: string;
  netCents: number;
  cumulativeCents: number;
  count: number;
  minutes: number;
}

/** Gewinn je Tag/Woche/Monat/Jahr mit kumulierter Entwicklung. */
export function timeline(facts: readonly Fact[], bucket: Bucket): TimelinePoint[] {
  const counted = facts.filter(isCounted);
  const map = new Map<string, Fact[]>();
  for (const f of counted) {
    const k = bucketKey(f.date, bucket);
    map.set(k, [...(map.get(k) ?? []), f]);
  }
  let cumulative = 0;
  return [...map.keys()].sort().map((key) => {
    const group = map.get(key)!;
    const net = sumCents(group.map(factNet));
    cumulative += net;
    return {
      key,
      netCents: net,
      cumulativeCents: cumulative,
      count: group.length,
      minutes: playTime(group).minutes,
    };
  });
}

// ---------------------------------------------------------------- Cashgame

export interface LimitGroup extends Group {
  hands: number;
  bb100: number | null;
}

export interface CashStats {
  netCents: number;
  grossCents: number;
  feesChargedCents: number;
  rakeAttributedCents: number;
  sessions: number;
  incomplete: number;
  hands: number;
  bb100: number | null;
  bb100BasedOn: number;
  bb100Sample: Sample;
  hourly: Hourly;
  byLimit: LimitGroup[];
  byVariant: Group[];
}

/**
 * BB/100 = (Σ Netto_i / BB_i) / Σ Hände_i × 100, nur Sessions mit Händezahl.
 * Jede Session wird in ihrer eigenen Big Blind umgerechnet.
 */
export function bb100(facts: readonly CashFact[]): { value: number | null; hands: number; basedOn: number } {
  const withHands = facts.filter((f) => isCounted(f) && f.hands != null && f.hands > 0);
  const hands = withHands.reduce((a, f) => a + (f.hands ?? 0), 0);
  const bbWon = withHands.reduce((a, f) => a + factNet(f) / f.bigBlindCents, 0);
  const r = ratio(bbWon * 100, hands);
  return { value: r, hands, basedOn: withHands.length };
}

export function cashStats(all: readonly Fact[]): CashStats {
  const facts = all.filter((f): f is CashFact => f.type === 'cash');
  const counted = facts.filter(isCounted);
  const b = bb100(counted);
  const limits = new Map<string, CashFact[]>();
  for (const f of counted) {
    const key = `${f.variantCode}|${f.bigBlindCents}`;
    limits.set(key, [...(limits.get(key) ?? []), f]);
  }
  const byLimit: LimitGroup[] = [...limits.entries()]
    .map(([key, group]) => {
      const lb = bb100(group);
      return {
        key,
        label: group[0]!.limitLabel,
        count: group.length,
        netCents: sumCents(group.map(factNet)),
        hands: lb.hands,
        bb100: lb.value,
      };
    })
    .sort((a, b2) => {
      const [va, ba] = a.key.split('|');
      const [vb, bb] = b2.key.split('|');
      return va === vb ? Number(ba) - Number(bb) : va!.localeCompare(vb!);
    });
  return {
    netCents: sumCents(counted.map(factNet)),
    grossCents: sumCents(counted.map(factGross)),
    feesChargedCents: sumCents(counted.map((f) => f.feesChargedCents)),
    rakeAttributedCents: sumCents(counted.map((f) => f.rakeAttributedCents ?? 0)),
    sessions: counted.length,
    incomplete: facts.length - counted.length,
    hands: counted.reduce((a, f) => a + (f.hands ?? 0), 0),
    bb100: b.value,
    bb100BasedOn: b.basedOn,
    bb100Sample: sample(b.hands, 'Hände', SAMPLE_THRESHOLDS.bb100Hands, SAMPLE_THRESHOLDS.bb100MinHands),
    hourly: hourly(counted),
    byLimit,
    byVariant: groupBy(counted, (f) => [f.variantCode, f.variantCode]),
  };
}

// ---------------------------------------------------------------- Turniere

export const BUYIN_LEVELS_CENTS = [100, 500, 1_100, 2_200, 5_500, 11_000];

export function buyinLevelLabel(cents: number): string {
  const eur = (c: number) => `${(c / 100).toLocaleString('de-DE')} €`;
  for (let i = 0; i < BUYIN_LEVELS_CENTS.length; i++) {
    const upper = BUYIN_LEVELS_CENTS[i]!;
    if (cents <= upper)
      return i === 0 ? `bis ${eur(upper)}` : `${eur(BUYIN_LEVELS_CENTS[i - 1]! + 1)} – ${eur(upper)}`;
  }
  return `über ${eur(BUYIN_LEVELS_CENTS[BUYIN_LEVELS_CENTS.length - 1]!)}`;
}
function buyinLevelKey(cents: number): string {
  const i = BUYIN_LEVELS_CENTS.findIndex((u) => cents <= u);
  return String(i === -1 ? BUYIN_LEVELS_CENTS.length : i).padStart(2, '0');
}

export interface TournamentGroup extends Group {
  investmentCents: number;
  roi: number | null;
}

export interface TournamentStats {
  count: number;
  running: number;
  investmentCents: number;
  stakeCents: number;
  feesCents: number;
  returnCents: number;
  bountyCents: number;
  netCents: number;
  /** ROI in Prozent (Gebühren inklusive) */
  roi: number | null;
  roiSample: Sample;
  /** ITM in Prozent (nur bezahlte Plätze; Bounties allein zählen nicht) */
  itm: number | null;
  itmCount: number;
  itmSample: Sample;
  /** Ø Investition je Turnier inkl. Gebühren und Re-Entries */
  abiCents: number | null;
  /** Ø Einsatz je Turnier ohne Gebühren */
  abiWithoutFeeCents: number | null;
  biggestWinCents: number | null;
  biggestWinName: string | null;
  avgPosition: number | null;
  /** Ø Platz/Teilnehmer in Prozent (kleiner = besser) */
  avgRelativePosition: number | null;
  positionBasedOn: number;
  hourly: Hourly;
  byBuyinLevel: TournamentGroup[];
  byFormat: TournamentGroup[];
  spin: {
    count: number;
    wins: number;
    winRate: number | null;
    multipliers: { multiplier: number; count: number }[];
  } | null;
}

function tournamentGroups(
  facts: readonly TournamentFact[],
  keyOf: (f: TournamentFact) => [string, string],
): TournamentGroup[] {
  const map = new Map<string, TournamentFact[]>();
  const labels = new Map<string, string>();
  for (const f of facts) {
    const [k, l] = keyOf(f);
    map.set(k, [...(map.get(k) ?? []), f]);
    labels.set(k, l);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => {
      const inv = sumCents(group.map((f) => f.stakeCents + f.feesCents));
      const net = sumCents(group.map(factNet));
      const r = ratio(net * 100, inv);
      return {
        key,
        label: labels.get(key)!,
        count: group.length,
        netCents: net,
        investmentCents: inv,
        roi: r,
      };
    });
}

export function tournamentStats(all: readonly Fact[]): TournamentStats {
  const facts = all.filter((f): f is TournamentFact => f.type === 'tournament');
  const done = facts.filter(isCounted) as TournamentFact[];
  const count = done.length;
  const stakeCents = sumCents(done.map((f) => f.stakeCents));
  const feesCents = sumCents(done.map((f) => f.feesCents));
  const investmentCents = stakeCents + feesCents;
  const returnCents = sumCents(done.map((f) => f.returnCents));
  const netCents = returnCents - investmentCents;
  const itmCount = done.filter((f) => f.isItm).length;
  const nets = done.map((f) => ({ f, net: factNet(f) }));
  const best = nets.length ? nets.reduce((a, b) => (b.net > a.net ? b : a)) : null;
  const withPos = done.filter((f) => f.finishPosition != null);
  const withRel = withPos.filter((f) => f.entrants != null && f.entrants > 0);
  const roi = ratio(netCents * 100, investmentCents);
  const itm = ratio(itmCount * 100, count);
  const abi = ratio(investmentCents, count);
  const abiWithout = ratio(stakeCents, count);
  const spins = done.filter((f) => f.formatCode === 'SPIN');
  const multipliers = new Map<number, number>();
  for (const s of spins)
    if (s.spinMultiplier) multipliers.set(s.spinMultiplier, (multipliers.get(s.spinMultiplier) ?? 0) + 1);
  const spinWins = spins.filter((s) => s.finishPosition === 1).length;
  return {
    count,
    running: facts.filter((f) => f.status === 'running' || f.status === 'registered').length,
    investmentCents,
    stakeCents,
    feesCents,
    returnCents,
    bountyCents: sumCents(done.map((f) => f.bountyCents)),
    netCents,
    roi,
    roiSample: sample(count, 'Turniere', SAMPLE_THRESHOLDS.roiTournaments),
    itm,
    itmCount,
    itmSample: sample(count, 'Turniere', SAMPLE_THRESHOLDS.itmTournaments),
    abiCents: abi === null ? null : Math.round(abi),
    abiWithoutFeeCents: abiWithout === null ? null : Math.round(abiWithout),
    biggestWinCents: best && best.net > 0 ? best.net : null,
    biggestWinName: best && best.net > 0 ? best.f.name : null,
    avgPosition: ratio(
      withPos.reduce((a, f) => a + f.finishPosition!, 0),
      withPos.length,
    ),
    avgRelativePosition: ratio(
      withRel.reduce((a, f) => a + (f.finishPosition! / f.entrants!) * 100, 0),
      withRel.length,
    ),
    positionBasedOn: withPos.length,
    hourly: hourly(done),
    byBuyinLevel: tournamentGroups(done, (f) => [
      buyinLevelKey(f.entryCostCents),
      buyinLevelLabel(f.entryCostCents),
    ]),
    byFormat: tournamentGroups(done, (f) => [f.formatCode, FORMAT_LABEL[f.formatCode] ?? f.formatCode]),
    spin: spins.length
      ? {
          count: spins.length,
          wins: spinWins,
          winRate: ratio(spinWins * 100, spins.length),
          multipliers: [...multipliers.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([multiplier, c]) => ({ multiplier, count: c })),
        }
      : null,
  };
}
