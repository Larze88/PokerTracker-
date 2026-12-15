import {
  goalInputSchema,
  goalProgressInputSchema,
  statsFilterSchema,
  type Dashboard,
  type Goal,
  type GoalInput,
  type StatsResponse,
} from '@poker/shared';
import {
  cashStats,
  factNet,
  isCounted,
  localDate,
  overview,
  playTime,
  timeline,
  tournamentStats,
  type Fact,
} from '@poker/shared/domain';
import { z } from 'zod';
import type { Db } from '../../db/connection.js';
import { idList, notFound, writeAudit } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';
import type { BankrollService } from '../bankroll/service.js';
import type { GameFilter, GameRepository } from '../sessions/repository.js';

export class StatsService {
  constructor(
    private readonly db: Db,
    private readonly games: GameRepository,
    private readonly bankroll: BankrollService,
    private readonly opts: { timezone: string; now: () => string },
  ) {}

  private today(): string {
    return localDate(this.opts.now(), this.opts.timezone);
  }

  stats(rawQuery: unknown): StatsResponse {
    const q = parseInput(statsFilterSchema, rawQuery);
    const filter: GameFilter = {
      ...(q.from ? { fromDate: q.from } : {}),
      ...(q.to ? { toDate: q.to } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.platformIds ? { platformIds: idList(q.platformIds) } : {}),
      ...(q.accountIds ? { accountIds: idList(q.accountIds) } : {}),
      ...(q.variants ? { variantCodes: q.variants.split(',') } : {}),
      ...(q.formats ? { formatCodes: q.formats.split(',') } : {}),
      ...(q.limits ? { limits: q.limits.split(',').filter(Boolean) } : {}),
      ...(q.tableSizes ? { tableSizes: idList(q.tableSizes) } : {}),
    };
    const facts = this.games.facts(filter);
    const limits = (
      this.db.prepare('SELECT DISTINCT limit_label FROM game_sessions ORDER BY big_blind_cents').all() as {
        limit_label: string;
      }[]
    ).map((r) => r.limit_label);
    const tableSizes = (
      this.db
        .prepare(
          `SELECT table_size FROM game_sessions WHERE table_size IS NOT NULL
           UNION SELECT table_size FROM tournaments WHERE table_size IS NOT NULL ORDER BY 1`,
        )
        .all() as { table_size: number }[]
    ).map((r) => r.table_size);
    return {
      filter: q,
      overview: overview(facts),
      cash: cashStats(facts),
      tournaments: tournamentStats(facts),
      timeline: timeline(facts, q.bucket),
      bucket: q.bucket,
      options: { limits: [...new Set(limits)], tableSizes },
    };
  }

  // ------------------------------------------------------------ Ziele

  private goalRows(includeArchived: boolean) {
    return this.db
      .prepare(
        `SELECT * FROM goals ${includeArchived ? '' : 'WHERE is_archived = 0'} ORDER BY is_archived, period_end_date, id`,
      )
      .all() as {
      id: number;
      title: string;
      goal_type: Goal['goalType'];
      period_start_date: string;
      period_end_date: string;
      target_value: number;
      unit_label: string | null;
      filter_json: string | null;
      is_archived: number;
    }[];
  }

  listGoals(includeArchived = true): Goal[] {
    const rows = this.goalRows(includeArchived);
    if (rows.length === 0) return [];
    const progress = this.db
      .prepare(
        'SELECT id, goal_id, recorded_at, value_delta, note FROM goal_progress ORDER BY recorded_at DESC, id DESC',
      )
      .all() as {
      id: number;
      goal_id: number;
      recorded_at: string;
      value_delta: number;
      note: string | null;
    }[];
    const today = this.today();
    return rows.map((r) => {
      const filter = r.filter_json ? (JSON.parse(r.filter_json) as Goal['filter']) : null;
      const own = progress.filter((p) => p.goal_id === r.id);
      let current = 0;
      if (r.goal_type === 'custom') current = own.reduce((s, p) => s + p.value_delta, 0);
      else {
        const facts = this.games
          .facts({
            fromDate: r.period_start_date,
            toDate: r.period_end_date,
            ...(filter?.type ? { type: filter.type } : {}),
            ...(filter?.platformIds?.length ? { platformIds: filter.platformIds } : {}),
          })
          .filter(isCounted);
        current = goalValue(r.goal_type, facts);
      }
      const percent = Math.max(0, Math.min(100, (current / r.target_value) * 100));
      const totalDays = dayDiff(r.period_start_date, r.period_end_date) + 1;
      const elapsed = Math.max(0, Math.min(totalDays, dayDiff(r.period_start_date, today) + 1));
      const timePercent = (elapsed / totalDays) * 100;
      let state: Goal['state'];
      if (current >= r.target_value) state = 'reached';
      else if (today < r.period_start_date) state = 'upcoming';
      else if (today > r.period_end_date) state = 'expired';
      else state = percent + 0.0001 >= timePercent ? 'on_track' : 'behind';
      return {
        id: r.id,
        title: r.title,
        goalType: r.goal_type,
        periodStartDate: r.period_start_date,
        periodEndDate: r.period_end_date,
        targetValue: r.target_value,
        unitLabel: r.unit_label,
        filter,
        isArchived: r.is_archived === 1,
        currentValue: current,
        percent,
        timePercent,
        state,
        progress: own
          .slice(0, 50)
          .map((p) => ({ id: p.id, recordedAt: p.recorded_at, valueDelta: p.value_delta, note: p.note })),
      };
    });
  }

  getGoal(id: number): Goal {
    const g = this.listGoals(true).find((x) => x.id === id);
    if (!g) throw notFound('Ziel');
    return g;
  }

  createGoal(raw: GoalInput): Goal {
    const input = parseInput(goalInputSchema, raw);
    const now = this.opts.now();
    const id = Number(
      this.db
        .prepare(
          `INSERT INTO goals (title, goal_type, period_start_date, period_end_date, target_value, unit_label, filter_json, is_archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title,
          input.goalType,
          input.periodStartDate,
          input.periodEndDate,
          input.targetValue,
          input.unitLabel,
          input.filter ? JSON.stringify(input.filter) : null,
          input.isArchived ? 1 : 0,
          now,
          now,
        ).lastInsertRowid,
    );
    writeAudit(this.db, {
      entityType: 'goal',
      entityId: id,
      action: 'create',
      before: null,
      after: input,
      at: now,
    });
    return this.getGoal(id);
  }

  updateGoal(id: number, raw: GoalInput): Goal {
    const before = this.getGoal(id);
    const input = parseInput(goalInputSchema, raw);
    const now = this.opts.now();
    this.db
      .prepare(
        `UPDATE goals SET title = ?, goal_type = ?, period_start_date = ?, period_end_date = ?, target_value = ?, unit_label = ?,
                filter_json = ?, is_archived = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        input.title,
        input.goalType,
        input.periodStartDate,
        input.periodEndDate,
        input.targetValue,
        input.unitLabel,
        input.filter ? JSON.stringify(input.filter) : null,
        input.isArchived ? 1 : 0,
        now,
        id,
      );
    const { progress: _p, currentValue: _c, percent: _pc, timePercent: _t, state: _s, ...plain } = before;
    writeAudit(this.db, {
      entityType: 'goal',
      entityId: id,
      action: 'update',
      before: plain,
      after: input,
      at: now,
    });
    return this.getGoal(id);
  }

  deleteGoal(id: number): void {
    const g = this.getGoal(id);
    this.db.prepare('DELETE FROM goals WHERE id = ?').run(id);
    writeAudit(this.db, {
      entityType: 'goal',
      entityId: id,
      action: 'delete',
      before: { title: g.title },
      after: null,
      at: this.opts.now(),
    });
  }

  addProgress(goalId: number, raw: unknown): Goal {
    const g = this.getGoal(goalId);
    if (g.goalType !== 'custom') throw notFound('Manuelles Ziel');
    const input = parseInput(goalProgressInputSchema, raw);
    this.db
      .prepare('INSERT INTO goal_progress (goal_id, recorded_at, value_delta, note) VALUES (?, ?, ?, ?)')
      .run(goalId, input.recordedAt, input.valueDelta, input.note);
    return this.getGoal(goalId);
  }

  deleteProgress(goalId: number, progressId: number): Goal {
    const r = this.db
      .prepare('DELETE FROM goal_progress WHERE id = ? AND goal_id = ?')
      .run(progressId, goalId);
    if (r.changes === 0) throw notFound('Fortschrittseintrag');
    return this.getGoal(goalId);
  }

  // ------------------------------------------------------------ Dashboard

  dashboard(): Dashboard {
    const today = this.today();
    const monthStart = `${today.slice(0, 7)}-01`;
    const yearStart = `${today.slice(0, 4)}-01-01`;
    const all = this.games.facts();
    const inRange = (from: string) => all.filter((f) => f.date >= from && f.date <= today);
    const twelveMonthsAgo = `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`;
    const recentIds = (
      this.db.prepare('SELECT id FROM parent_sessions ORDER BY session_date DESC, id DESC LIMIT 5').all() as {
        id: number;
      }[]
    ).map((r) => r.id);
    const lastBackup = this.db
      .prepare(
        "SELECT finished_at, status FROM backup_jobs WHERE status <> 'running' ORDER BY started_at DESC LIMIT 1",
      )
      .get() as { finished_at: string; status: string } | undefined;
    return {
      bankroll: this.bankroll.overview(),
      month: overview(inRange(monthStart)),
      year: overview(inRange(yearStart)),
      all: overview(all),
      timeline: timeline(
        all.filter((f) => f.date >= twelveMonthsAgo),
        'month',
      ),
      recentSessions: this.games.summaries(recentIds),
      goals: this.listGoals(false).filter((g) => g.state !== 'expired' || g.periodEndDate >= monthStart),
      openImportErrors: (
        this.db.prepare('SELECT COUNT(*) AS n FROM import_errors WHERE resolved_at IS NULL').get() as {
          n: number;
        }
      ).n,
      pendingConflicts: (
        this.db
          .prepare("SELECT COUNT(*) AS n FROM import_records WHERE conflict_status = 'pending_review'")
          .get() as { n: number }
      ).n,
      lastBackup: lastBackup ? { finishedAt: lastBackup.finished_at, status: lastBackup.status } : null,
    };
  }
}

export function goalValue(type: Goal['goalType'], counted: Fact[]): number {
  switch (type) {
    case 'play_time_minutes':
      return playTime(counted).minutes;
    case 'hands_played':
      return counted.reduce((s, f) => s + (f.hands ?? 0), 0);
    case 'sessions_played':
      return counted.filter((f) => f.type === 'cash').length;
    case 'tournaments_played':
      return counted.filter((f) => f.type === 'tournament').length;
    case 'net_profit_cents':
      return counted.reduce((s, f) => s + factNet(f), 0);
    default:
      return 0;
  }
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export const bucketQuerySchema = z.object({
  bucket: z.enum(['day', 'week', 'month', 'year']).default('month'),
  accountId: z.coerce.number().int().positive().optional(),
});
