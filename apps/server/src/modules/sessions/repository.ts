/**
 * Lesezugriff auf Spiele (Cash-Sessions und Turnierteilnahmen) – gemeinsame Grundlage
 * für Session-Ansichten, Statistik, Ziele und Export.
 */
import type {
  CashGame,
  DataStatus,
  Game,
  ParentSessionSummary,
  Source,
  TournamentEntry,
} from '@poker/shared';
import {
  cashNetCents,
  computeCashResult,
  playTime,
  summarizeEntry,
  type CashFact,
  type EntryItem,
  type Fact,
  type Movement,
  type TournamentFact,
} from '@poker/shared/domain';
import type { Db } from '../../db/connection.js';

export interface GameFilter {
  parentIds?: number[];
  gameIds?: number[];
  entryIds?: number[];
  fromDate?: string;
  toDate?: string;
  platformIds?: number[];
  accountIds?: number[];
  variantCodes?: string[];
  formatCodes?: string[];
  tableSizes?: number[];
  limits?: string[];
  type?: 'cash' | 'tournament';
}

interface CashRow {
  id: number;
  parent_session_id: number;
  session_date: string;
  account_id: number;
  platform_id: number;
  platform_name: string;
  platform_kind: 'online' | 'live' | 'home';
  variant_id: number;
  variant_code: string;
  small_blind_cents: number;
  big_blind_cents: number;
  ante_cents: number;
  limit_label: string;
  table_size: number | null;
  table_name: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_minutes: number | null;
  hands_count: number | null;
  result_cents: number | null;
  rake_attributed_cents: number | null;
  fees_charged_cents: number;
  data_status: DataStatus;
  incomplete_reason: string | null;
  source: Source;
  manually_edited: number;
  notes: string | null;
  version: number;
}

interface EntryRow {
  id: number;
  parent_session_id: number;
  session_date: string;
  account_id: number;
  platform_id: number;
  platform_name: string;
  platform_kind: 'online' | 'live' | 'home';
  tournament_id: number;
  t_name: string;
  t_variant_id: number;
  t_variant_code: string;
  t_format_id: number;
  t_format_code: string;
  t_buyin_cents: number;
  t_fee_cents: number;
  t_bounty_part_cents: number;
  t_table_size: number | null;
  t_is_knockout: number;
  t_starts_at: string | null;
  t_entrants: number | null;
  t_paid_places: number | null;
  t_guarantee_cents: number | null;
  t_platform_tournament_id: string | null;
  status: TournamentEntry['status'];
  started_at: string | null;
  ended_at: string | null;
  duration_minutes: number | null;
  hands_count: number | null;
  finish_position: number | null;
  is_itm: number;
  spin_multiplier: number | null;
  data_status: DataStatus;
  incomplete_reason: string | null;
  source: Source;
  manually_edited: number;
  notes: string | null;
  version: number;
}

function inList(col: string, values: readonly unknown[], where: string[], params: unknown[]): void {
  if (values.length === 0) {
    where.push('0');
    return;
  }
  where.push(`${col} IN (${values.map(() => '?').join(',')})`);
  params.push(...values);
}

export class GameRepository {
  constructor(private readonly db: Db) {}

  private common(f: GameFilter, alias: string, where: string[], params: unknown[]): void {
    if (f.parentIds) inList(`${alias}.parent_session_id`, f.parentIds, where, params);
    if (f.fromDate) {
      where.push('ps.session_date >= ?');
      params.push(f.fromDate);
    }
    if (f.toDate) {
      where.push('ps.session_date <= ?');
      params.push(f.toDate);
    }
    if (f.platformIds?.length) inList('p.id', f.platformIds, where, params);
    if (f.accountIds?.length) inList(`${alias}.account_id`, f.accountIds, where, params);
  }

  cashGames(f: GameFilter = {}): CashGame[] {
    if (f.type === 'tournament' || f.entryIds) return [];
    if (f.formatCodes?.length && !f.formatCodes.includes('CASH')) return [];
    const where: string[] = [];
    const params: unknown[] = [];
    this.common(f, 'g', where, params);
    if (f.gameIds) inList('g.id', f.gameIds, where, params);
    if (f.variantCodes?.length) inList('v.code', f.variantCodes, where, params);
    if (f.tableSizes?.length) inList('g.table_size', f.tableSizes, where, params);
    if (f.limits?.length) inList('g.limit_label', f.limits, where, params);
    const rows = this.db
      .prepare(
        `SELECT g.*, ps.session_date, p.name AS platform_name, p.kind AS platform_kind, v.code AS variant_code
           FROM game_sessions g
           JOIN parent_sessions ps ON ps.id = g.parent_session_id
           JOIN poker_platforms p ON p.id = g.platform_id
           JOIN poker_variants v ON v.id = g.variant_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY ps.session_date, COALESCE(g.started_at, g.created_at), g.id`,
      )
      .all(...params) as CashRow[];
    if (rows.length === 0) return [];
    const movements = new Map<number, Movement[]>();
    const mRows = this.db
      .prepare(
        `SELECT game_session_id, kind, amount_cents FROM session_movements
          WHERE game_session_id IN (${rows.map(() => '?').join(',')}) ORDER BY id`,
      )
      .all(...rows.map((r) => r.id)) as {
      game_session_id: number;
      kind: Movement['kind'];
      amount_cents: number;
    }[];
    for (const m of mRows)
      movements.set(m.game_session_id, [
        ...(movements.get(m.game_session_id) ?? []),
        { kind: m.kind, amountCents: m.amount_cents },
      ]);
    return rows.map((r) => {
      const ms = movements.get(r.id) ?? [];
      const calc = computeCashResult(ms);
      return {
        id: r.id,
        type: 'cash',
        parentSessionId: r.parent_session_id,
        sessionDate: r.session_date,
        accountId: r.account_id,
        platformId: r.platform_id,
        platformName: r.platform_name,
        platformKind: r.platform_kind,
        variantId: r.variant_id,
        variantCode: r.variant_code,
        smallBlindCents: r.small_blind_cents,
        bigBlindCents: r.big_blind_cents,
        anteCents: r.ante_cents,
        limitLabel: r.limit_label,
        tableSize: r.table_size,
        tableName: r.table_name,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationMinutes: r.duration_minutes,
        handsCount: r.hands_count,
        movements: ms,
        investedCents: calc.investedCents,
        cashedOutCents: calc.cashedOutCents,
        resultCents: r.result_cents,
        feesChargedCents: r.fees_charged_cents,
        rakeAttributedCents: r.rake_attributed_cents,
        netCents: r.result_cents === null ? null : cashNetCents(r.result_cents, r.fees_charged_cents),
        dataStatus: r.data_status,
        incompleteReason: r.incomplete_reason,
        source: r.source,
        manuallyEdited: r.manually_edited === 1,
        notes: r.notes,
        version: r.version,
      } satisfies CashGame;
    });
  }

  tournamentEntries(f: GameFilter = {}): TournamentEntry[] {
    if (f.type === 'cash' || f.gameIds || f.limits?.length) return [];
    if (f.formatCodes?.length && f.formatCodes.every((c) => c === 'CASH')) return [];
    const where: string[] = [];
    const params: unknown[] = [];
    this.common(f, 'e', where, params);
    if (f.entryIds) inList('e.id', f.entryIds, where, params);
    if (f.variantCodes?.length) inList('v.code', f.variantCodes, where, params);
    if (f.formatCodes?.length) inList('fm.code', f.formatCodes, where, params);
    if (f.tableSizes?.length) inList('t.table_size', f.tableSizes, where, params);
    const rows = this.db
      .prepare(
        `SELECT e.*, ps.session_date, p.id AS platform_id, p.name AS platform_name, p.kind AS platform_kind,
                t.name AS t_name, t.variant_id AS t_variant_id, v.code AS t_variant_code, t.format_id AS t_format_id,
                fm.code AS t_format_code, t.buyin_cents AS t_buyin_cents, t.fee_cents AS t_fee_cents,
                t.bounty_part_cents AS t_bounty_part_cents, t.table_size AS t_table_size, t.is_knockout AS t_is_knockout,
                t.starts_at AS t_starts_at, t.entrants AS t_entrants, t.paid_places AS t_paid_places,
                t.guarantee_cents AS t_guarantee_cents, t.platform_tournament_id AS t_platform_tournament_id
           FROM tournament_entries e
           JOIN tournaments t ON t.id = e.tournament_id
           JOIN parent_sessions ps ON ps.id = e.parent_session_id
           JOIN poker_platforms p ON p.id = t.platform_id
           JOIN poker_variants v ON v.id = t.variant_id
           JOIN game_formats fm ON fm.id = t.format_id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY ps.session_date, COALESCE(e.started_at, t.starts_at, e.created_at), e.id`,
      )
      .all(...params) as EntryRow[];
    if (rows.length === 0) return [];
    const items = new Map<number, EntryItem[]>();
    const iRows = this.db
      .prepare(
        `SELECT tournament_entry_id, kind, stake_cents, fee_cents FROM tournament_entry_items
          WHERE tournament_entry_id IN (${rows.map(() => '?').join(',')}) ORDER BY id`,
      )
      .all(...rows.map((r) => r.id)) as {
      tournament_entry_id: number;
      kind: EntryItem['kind'];
      stake_cents: number;
      fee_cents: number;
    }[];
    for (const i of iRows)
      items.set(i.tournament_entry_id, [
        ...(items.get(i.tournament_entry_id) ?? []),
        { kind: i.kind, stakeCents: i.stake_cents, feeCents: i.fee_cents },
      ]);
    return rows.map((r) => {
      const its = items.get(r.id) ?? [];
      const s = summarizeEntry(its);
      const first = (k: EntryItem['kind']) => its.find((i) => i.kind === k);
      return {
        id: r.id,
        type: 'tournament',
        parentSessionId: r.parent_session_id,
        sessionDate: r.session_date,
        accountId: r.account_id,
        platformId: r.platform_id,
        platformName: r.platform_name,
        platformKind: r.platform_kind,
        tournamentId: r.tournament_id,
        tournament: {
          name: r.t_name,
          variantId: r.t_variant_id,
          variantCode: r.t_variant_code,
          formatId: r.t_format_id,
          formatCode: r.t_format_code,
          buyinCents: r.t_buyin_cents,
          feeCents: r.t_fee_cents,
          bountyPartCents: r.t_bounty_part_cents,
          tableSize: r.t_table_size,
          isKnockout: r.t_is_knockout === 1,
          startsAt: r.t_starts_at,
          entrants: r.t_entrants,
          paidPlaces: r.t_paid_places,
          guaranteeCents: r.t_guarantee_cents,
          platformTournamentId: r.t_platform_tournament_id,
        },
        status: r.status,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationMinutes: r.duration_minutes,
        handsCount: r.hands_count,
        finishPosition: r.finish_position,
        isItm: r.is_itm === 1,
        spinMultiplier: r.spin_multiplier,
        reentries: s.reentries,
        rebuys: s.rebuys,
        rebuyCostCents: first('rebuy')?.stakeCents ?? 0,
        rebuyFeeCents: first('rebuy')?.feeCents ?? 0,
        addons: s.addons,
        addonCostCents: first('addon')?.stakeCents ?? 0,
        addonFeeCents: first('addon')?.feeCents ?? 0,
        prizeCents: s.prizeCents,
        bountyCents: s.bountyCents,
        stakeCents: s.stakeCents,
        feesCents: s.feesCents,
        investmentCents: s.investmentCents,
        returnCents: s.returnCents,
        netCents: r.status === 'finished' ? s.netCents : null,
        dataStatus: r.data_status,
        incompleteReason: r.incomplete_reason,
        source: r.source,
        manuallyEdited: r.manually_edited === 1,
        notes: r.notes,
        version: r.version,
      } satisfies TournamentEntry;
    });
  }

  games(f: GameFilter = {}): Game[] {
    return [...this.cashGames(f), ...this.tournamentEntries(f)].sort(
      (a, b) =>
        a.sessionDate.localeCompare(b.sessionDate) ||
        (a.startedAt ?? '').localeCompare(b.startedAt ?? '') ||
        a.type.localeCompare(b.type) ||
        a.id - b.id,
    );
  }

  facts(f: GameFilter = {}): Fact[] {
    return this.games(f).map(toFact);
  }

  summaries(parentIds: number[]): ParentSessionSummary[] {
    if (parentIds.length === 0) return [];
    const parents = this.db
      .prepare(
        `SELECT id, session_date, title, notes FROM parent_sessions WHERE id IN (${parentIds.map(() => '?').join(',')})`,
      )
      .all(...parentIds) as {
      id: number;
      session_date: string;
      title: string | null;
      notes: string | null;
    }[];
    const games = this.games({ parentIds });
    const byParent = new Map<number, Game[]>();
    for (const g of games) byParent.set(g.parentSessionId, [...(byParent.get(g.parentSessionId) ?? []), g]);
    const map = new Map(parents.map((p) => [p.id, summarize(p, byParent.get(p.id) ?? [])]));
    return parentIds.map((id) => map.get(id)).filter((x): x is ParentSessionSummary => !!x);
  }
}

export function toFact(g: Game): Fact {
  const base = {
    id: g.id,
    parentSessionId: g.parentSessionId,
    date: g.sessionDate,
    platformId: g.platformId,
    platformName: g.platformName,
    platformKind: g.platformKind,
    accountId: g.accountId,
    startedAt: g.startedAt,
    endedAt: g.endedAt,
    durationMinutes: g.durationMinutes,
    hands: g.handsCount,
  };
  if (g.type === 'cash') {
    return {
      ...base,
      type: 'cash',
      variantCode: g.variantCode,
      formatCode: 'CASH',
      tableSize: g.tableSize,
      bigBlindCents: g.bigBlindCents,
      limitLabel: g.limitLabel,
      complete: g.dataStatus !== 'incomplete' && g.resultCents !== null,
      resultCents: g.resultCents,
      feesChargedCents: g.feesChargedCents,
      rakeAttributedCents: g.rakeAttributedCents,
    } satisfies CashFact;
  }
  return {
    ...base,
    type: 'tournament',
    variantCode: g.tournament.variantCode,
    formatCode: g.tournament.formatCode,
    tableSize: g.tournament.tableSize,
    name: g.tournament.name,
    status: g.status,
    entryCostCents: g.tournament.buyinCents + g.tournament.feeCents,
    stakeCents: g.stakeCents,
    feesCents: g.feesCents,
    returnCents: g.returnCents,
    prizeCents: g.prizeCents,
    bountyCents: g.bountyCents,
    isItm: g.isItm,
    finishPosition: g.finishPosition,
    entrants: g.tournament.entrants,
    spinMultiplier: g.spinMultiplier,
  } satisfies TournamentFact;
}

function summarize(
  p: { id: number; session_date: string; title: string | null; notes: string | null },
  games: Game[],
): ParentSessionSummary {
  const facts = games.map(toFact);
  const counted = games.filter(
    (g) =>
      g.netCents !== null && (g.type === 'cash' ? g.dataStatus !== 'incomplete' : g.status === 'finished'),
  );
  return {
    id: p.id,
    sessionDate: p.session_date,
    title: p.title,
    notes: p.notes,
    cashCount: games.filter((g) => g.type === 'cash').length,
    tournamentCount: games.filter((g) => g.type === 'tournament').length,
    incompleteCount: games.filter((g) => g.type === 'cash' && g.dataStatus === 'incomplete').length,
    runningCount: games.filter(
      (g) => g.type === 'tournament' && (g.status === 'running' || g.status === 'registered'),
    ).length,
    netCents: counted.reduce((s, g) => s + (g.netCents ?? 0), 0),
    feesCents: counted.reduce((s, g) => s + (g.type === 'cash' ? g.feesChargedCents : g.feesCents), 0),
    minutes: playTime(facts).minutes,
    platforms: [...new Set(games.map((g) => g.platformName))],
    labels: [...new Set(games.map((g) => (g.type === 'cash' ? g.limitLabel : g.tournament.name)))].slice(
      0,
      6,
    ),
  };
}
