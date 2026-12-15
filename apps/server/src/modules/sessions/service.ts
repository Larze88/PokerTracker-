/**
 * Sessions, Cashgames und Turnierteilnahmen inkl. abgeleiteter Ledger-Buchungen.
 * Jede Änderung erzeugt die abgeleiteten Buchungen neu (docs/04-finanzkonzept.md §4.3).
 */
import {
  cashGameCreateSchema,
  cashGameUpdateSchema,
  parentSessionInputSchema,
  tournamentEntryCreateSchema,
  tournamentEntryUpdateSchema,
  type AuditEntry,
  type CashGame,
  type CashGameCreateInput,
  type CashGameUpdateInput,
  type ParentSessionDetail,
  type ParentSessionInput,
  type SessionPage,
  type TournamentEntry,
  type TournamentEntryCreateInput,
  type TournamentEntryUpdateInput,
} from '@poker/shared';
import {
  buildEntryItems,
  computeCashResult,
  deriveCashTransactions,
  deriveTournamentTransactions,
  limitLabel,
  minutesBetween,
  summarizeEntry,
  zonedMidnightUtc,
  type DerivedTx,
} from '@poker/shared/domain';
import { z } from 'zod';
import type { Db } from '../../db/connection.js';
import { badRequest, conflict, notFound, writeAudit, type Actor } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';
import { GameRepository } from './repository.js';

export const sessionQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  type: z.enum(['cash', 'tournament']).optional(),
  platformId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

type CashCreate = z.output<typeof cashGameCreateSchema>;
type CashUpdate = z.output<typeof cashGameUpdateSchema>;
type EntryCreate = z.output<typeof tournamentEntryCreateSchema>;
type EntryUpdate = z.output<typeof tournamentEntryUpdateSchema>;

export interface WriteOptions {
  actor?: Actor;
  source?: 'manual' | 'import';
}

export class SessionService {
  readonly games: GameRepository;

  constructor(
    private readonly db: Db,
    private readonly opts: { timezone: string; now: () => string },
  ) {
    this.games = new GameRepository(db);
  }

  // ------------------------------------------------------------ übergeordnete Sessions

  list(rawQuery: unknown): SessionPage {
    const q = parseInput(sessionQuerySchema, rawQuery);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.from) {
      where.push('ps.session_date >= ?');
      params.push(q.from);
    }
    if (q.to) {
      where.push('ps.session_date <= ?');
      params.push(q.to);
    }
    const cashExists = (extra: string) =>
      `EXISTS (SELECT 1 FROM game_sessions g WHERE g.parent_session_id = ps.id${extra})`;
    const tourExists = (extra: string) =>
      `EXISTS (SELECT 1 FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id WHERE e.parent_session_id = ps.id${extra})`;
    const plat = q.platformId ? ' AND platform_id = ?' : '';
    const platT = q.platformId ? ' AND t.platform_id = ?' : '';
    if (q.type === 'cash') {
      where.push(cashExists(plat.replace('platform_id', 'g.platform_id')));
      if (q.platformId) params.push(q.platformId);
    } else if (q.type === 'tournament') {
      where.push(tourExists(platT));
      if (q.platformId) params.push(q.platformId);
    } else if (q.platformId) {
      where.push(`(${cashExists(' AND g.platform_id = ?')} OR ${tourExists(platT)})`);
      params.push(q.platformId, q.platformId);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM parent_sessions ps ${whereSql}`).get(...params) as {
        n: number;
      }
    ).n;
    const ids = (
      this.db
        .prepare(
          `SELECT ps.id FROM parent_sessions ps ${whereSql} ORDER BY ps.session_date DESC, ps.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, q.limit, q.offset) as { id: number }[]
    ).map((r) => r.id);
    return { total, items: this.games.summaries(ids) };
  }

  get(id: number): ParentSessionDetail {
    const [summary] = this.games.summaries([id]);
    if (!summary) throw notFound('Session');
    return { ...summary, games: this.games.games({ parentIds: [id] }) };
  }

  create(raw: ParentSessionInput, actor: Actor = 'user'): ParentSessionDetail {
    const input = parseInput(parentSessionInputSchema, raw);
    const id = this.db.transaction(() => this.insertParent(input, actor))();
    return this.get(id);
  }

  private insertParent(input: z.output<typeof parentSessionInputSchema>, actor: Actor): number {
    const now = this.opts.now();
    const id = Number(
      this.db
        .prepare(
          'INSERT INTO parent_sessions (session_date, title, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(input.sessionDate, input.title, input.notes, now, now).lastInsertRowid,
    );
    writeAudit(this.db, {
      entityType: 'parent_session',
      entityId: id,
      action: 'create',
      before: null,
      after: input,
      actor,
      at: now,
    });
    return id;
  }

  update(id: number, raw: ParentSessionInput): ParentSessionDetail {
    const before = this.get(id);
    const input = parseInput(parentSessionInputSchema, raw);
    const now = this.opts.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          'UPDATE parent_sessions SET session_date = ?, title = ?, notes = ?, updated_at = ? WHERE id = ?',
        )
        .run(input.sessionDate, input.title, input.notes, now, id);
      writeAudit(this.db, {
        entityType: 'parent_session',
        entityId: id,
        action: 'update',
        before: { sessionDate: before.sessionDate, title: before.title, notes: before.notes },
        after: input,
        at: now,
      });
      // Buchungszeitpunkte ohne eigene Uhrzeit hängen am Session-Datum
      if (before.sessionDate !== input.sessionDate) {
        for (const g of before.games) this.regenerate(g.type, g.id);
      }
    })();
    return this.get(id);
  }

  /** Löscht eine Session samt aller enthaltenen Spiele und deren Buchungen. */
  delete(id: number): void {
    const s = this.get(id);
    const now = this.opts.now();
    this.db.transaction(() => {
      for (const g of s.games) {
        if (g.type === 'cash') this.deleteCashInTx(g, now);
        else this.deleteEntryInTx(g, now);
      }
      this.db.prepare('DELETE FROM parent_sessions WHERE id = ?').run(id);
      writeAudit(this.db, {
        entityType: 'parent_session',
        entityId: id,
        action: 'delete',
        before: { sessionDate: s.sessionDate, title: s.title, games: s.games.length },
        after: null,
        at: now,
      });
    })();
  }

  private resolveParent(
    input: { parentSessionId: number | null; newParent: z.output<typeof parentSessionInputSchema> | null },
    actor: Actor,
  ): number {
    if (input.parentSessionId) {
      if (!this.db.prepare('SELECT 1 FROM parent_sessions WHERE id = ?').get(input.parentSessionId))
        throw badRequest('Session existiert nicht.', { parentSessionId: 'Session existiert nicht' });
      return input.parentSessionId;
    }
    return this.insertParent(input.newParent!, actor);
  }

  // ------------------------------------------------------------ Prüfungen / Hilfen

  private assertRefs(r: { accountId: number; platformId: number; variantId: number; formatId?: number }): {
    variantCode: string;
    formatCategory: string | null;
  } {
    const fields: Record<string, string> = {};
    if (!this.db.prepare('SELECT 1 FROM bankroll_accounts WHERE id = ?').get(r.accountId))
      fields.accountId = 'Konto existiert nicht';
    if (!this.db.prepare('SELECT 1 FROM poker_platforms WHERE id = ?').get(r.platformId))
      fields.platformId = 'Plattform existiert nicht';
    const v = this.db.prepare('SELECT code FROM poker_variants WHERE id = ?').get(r.variantId) as
      { code: string } | undefined;
    if (!v) fields.variantId = 'Variante existiert nicht';
    let category: string | null = null;
    if (r.formatId !== undefined) {
      const f = this.db.prepare('SELECT category FROM game_formats WHERE id = ?').get(r.formatId) as
        { category: string } | undefined;
      if (!f) fields['tournament.formatId'] = 'Format existiert nicht';
      else if (f.category !== 'tournament') fields['tournament.formatId'] = 'Kein Turnierformat';
      category = f?.category ?? null;
    }
    if (Object.keys(fields).length) throw badRequest('Eingaben sind ungültig.', fields);
    return { variantCode: v!.code, formatCategory: category };
  }

  private cashFormatId(): number {
    return (this.db.prepare("SELECT id FROM game_formats WHERE code = 'CASH'").get() as { id: number }).id;
  }

  private sessionDate(parentId: number): string {
    return (
      this.db.prepare('SELECT session_date FROM parent_sessions WHERE id = ?').get(parentId) as {
        session_date: string;
      }
    ).session_date;
  }

  /** Buchungszeitpunkt: Ende, sonst Start, sonst 12:00 Uhr lokal am Session-Tag. */
  private bookingTime(parentId: number, startedAt: string | null, endedAt: string | null): string {
    if (endedAt) return endedAt;
    if (startedAt) return startedAt;
    return new Date(
      zonedMidnightUtc(this.sessionDate(parentId), this.opts.timezone) + 12 * 3_600_000,
    ).toISOString();
  }

  private duration(i: {
    startedAt: string | null;
    endedAt: string | null;
    durationMinutes: number | null;
  }): number | null {
    return minutesBetween(i.startedAt, i.endedAt) ?? i.durationMinutes;
  }

  private writeDerived(
    link: { gameSessionId?: number; tournamentEntryId?: number },
    accountId: number,
    occurredAt: string,
    txs: DerivedTx[],
  ): void {
    const now = this.opts.now();
    if (link.gameSessionId)
      this.db
        .prepare("DELETE FROM bankroll_transactions WHERE game_session_id = ? AND origin = 'derived'")
        .run(link.gameSessionId);
    if (link.tournamentEntryId)
      this.db
        .prepare("DELETE FROM bankroll_transactions WHERE tournament_entry_id = ? AND origin = 'derived'")
        .run(link.tournamentEntryId);
    const ins = this.db.prepare(
      `INSERT INTO bankroll_transactions (account_id, occurred_at, kind, amount_cents, description, game_session_id, tournament_entry_id, origin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'derived', ?, ?)`,
    );
    for (const t of txs)
      ins.run(
        accountId,
        occurredAt,
        t.kind,
        t.amountCents,
        t.description,
        link.gameSessionId ?? null,
        link.tournamentEntryId ?? null,
        now,
        now,
      );
  }

  /** Erzeugt die abgeleiteten Buchungen eines Spiels aus dem gespeicherten Zustand neu. */
  regenerate(type: 'cash' | 'tournament', id: number): void {
    if (type === 'cash') {
      const g = this.games.cashGames({ gameIds: [id] })[0];
      if (!g) return;
      const txs = deriveCashTransactions({
        resultCents: g.resultCents,
        feesChargedCents: g.feesChargedCents,
        complete: g.dataStatus !== 'incomplete',
        label: g.limitLabel,
      });
      this.writeDerived(
        { gameSessionId: id },
        g.accountId,
        this.bookingTime(g.parentSessionId, g.startedAt, g.endedAt),
        txs,
      );
    } else {
      const e = this.games.tournamentEntries({ entryIds: [id] })[0];
      if (!e) return;
      const items = this.db
        .prepare(
          'SELECT kind, stake_cents AS stakeCents, fee_cents AS feeCents FROM tournament_entry_items WHERE tournament_entry_id = ?',
        )
        .all(id) as Parameters<typeof summarizeEntry>[0];
      const txs = deriveTournamentTransactions(e.status, summarizeEntry(items), e.tournament.name);
      this.writeDerived(
        { tournamentEntryId: id },
        e.accountId,
        this.bookingTime(e.parentSessionId, e.startedAt, e.endedAt),
        txs,
      );
    }
  }

  private checkVersion(current: number, given: number): void {
    if (current !== given)
      throw conflict(
        'Der Eintrag wurde zwischenzeitlich geändert (z. B. durch einen Import). Bitte neu laden und erneut bearbeiten.',
      );
  }

  // ------------------------------------------------------------ Cashgames

  getCash(id: number): CashGame {
    const g = this.games.cashGames({ gameIds: [id] })[0];
    if (!g) throw notFound('Cashgame');
    return g;
  }

  private cashColumns(input: CashCreate | CashUpdate, variantCode: string) {
    const calc = computeCashResult(input.movements);
    return {
      account_id: input.accountId,
      platform_id: input.platformId,
      variant_id: input.variantId,
      format_id: this.cashFormatId(),
      small_blind_cents: input.smallBlindCents,
      big_blind_cents: input.bigBlindCents,
      ante_cents: input.anteCents,
      limit_label: limitLabel(variantCode, input.smallBlindCents, input.bigBlindCents),
      table_size: input.tableSize,
      table_name: input.tableName,
      started_at: input.startedAt,
      ended_at: input.endedAt,
      duration_minutes: this.duration(input),
      hands_count: input.handsCount,
      result_cents: calc.resultCents,
      rake_attributed_cents: input.rakeAttributedCents,
      fees_charged_cents: input.feesChargedCents,
      data_status: calc.complete ? 'complete' : 'incomplete',
      incomplete_reason: calc.incompleteReason,
      notes: input.notes,
    };
  }

  createCash(raw: CashGameCreateInput, opts: WriteOptions = {}): CashGame {
    const input = parseInput(cashGameCreateSchema, raw);
    return this.getCash(this.createCashParsed(input, opts));
  }

  /** Für Importe: bereits validierte Eingabe. */
  createCashParsed(input: CashCreate, opts: WriteOptions = {}): number {
    const { variantCode } = this.assertRefs(input);
    const actor = opts.actor ?? 'user';
    return this.db.transaction(() => {
      const parentId = this.resolveParent(input, actor);
      const now = this.opts.now();
      const cols = {
        ...this.cashColumns(input, variantCode),
        parent_session_id: parentId,
        source: opts.source ?? 'manual',
        created_at: now,
        updated_at: now,
      };
      const keys = Object.keys(cols);
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO game_sessions (${keys.join(',')}) VALUES (${keys.map((k) => `@${k}`).join(',')})`,
          )
          .run(cols).lastInsertRowid,
      );
      this.writeMovements(id, input.movements);
      this.regenerate('cash', id);
      writeAudit(this.db, {
        entityType: 'game_session',
        entityId: id,
        action: 'create',
        before: null,
        after: cols,
        actor,
        at: now,
      });
      return id;
    })();
  }

  private writeMovements(id: number, movements: CashCreate['movements']): void {
    const now = this.opts.now();
    this.db.prepare('DELETE FROM session_movements WHERE game_session_id = ?').run(id);
    const ins = this.db.prepare(
      'INSERT INTO session_movements (game_session_id, kind, amount_cents, created_at) VALUES (?, ?, ?, ?)',
    );
    for (const m of movements) ins.run(id, m.kind, m.amountCents, now);
  }

  updateCash(id: number, raw: CashGameUpdateInput, opts: WriteOptions & { reason?: string } = {}): CashGame {
    const input = parseInput(cashGameUpdateSchema, raw);
    return this.updateCashParsed(id, input, opts);
  }

  updateCashParsed(
    id: number,
    input: CashUpdate,
    opts: WriteOptions & { reason?: string; markEdited?: boolean; manuallyEdited?: boolean } = {},
  ): CashGame {
    const before = this.db.prepare('SELECT * FROM game_sessions WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    if (!before) throw notFound('Cashgame');
    this.checkVersion(before.version as number, input.version);
    const { variantCode } = this.assertRefs(input);
    if (!this.db.prepare('SELECT 1 FROM parent_sessions WHERE id = ?').get(input.parentSessionId))
      throw badRequest('Session existiert nicht.', { parentSessionId: 'Session existiert nicht' });
    const actor = opts.actor ?? 'user';
    const markEdited = opts.markEdited ?? (actor === 'user' && before.source === 'import');
    const beforeMovements = this.db
      .prepare('SELECT kind, amount_cents FROM session_movements WHERE game_session_id = ? ORDER BY id')
      .all(id);
    this.db.transaction(() => {
      const now = this.opts.now();
      const cols = {
        ...this.cashColumns(input, variantCode),
        parent_session_id: input.parentSessionId,
        manually_edited:
          opts.manuallyEdited !== undefined
            ? opts.manuallyEdited
              ? 1
              : 0
            : markEdited
              ? 1
              : (before.manually_edited as number),
        updated_at: now,
      };
      this.db
        .prepare(
          `UPDATE game_sessions SET ${Object.keys(cols)
            .map((k) => `${k} = @${k}`)
            .join(', ')}, version = version + 1 WHERE id = @id`,
        )
        .run({ ...cols, id });
      this.writeMovements(id, input.movements);
      this.regenerate('cash', id);
      writeAudit(this.db, {
        entityType: 'game_session',
        entityId: id,
        action: 'update',
        before: { ...before, movements: beforeMovements },
        after: {
          ...before,
          ...cols,
          movements: input.movements.map((m) => ({ kind: m.kind, amount_cents: m.amountCents })),
        },
        actor,
        reason: opts.reason ?? null,
        at: now,
      });
    })();
    return this.getCash(id);
  }

  deleteCash(id: number): void {
    const g = this.getCash(id);
    this.db.transaction(() => this.deleteCashInTx(g, this.opts.now()))();
  }

  private deleteCashInTx(g: CashGame, now: string): void {
    this.db
      .prepare("DELETE FROM bankroll_transactions WHERE game_session_id = ? AND origin = 'derived'")
      .run(g.id);
    this.db
      .prepare('UPDATE bankroll_transactions SET game_session_id = NULL WHERE game_session_id = ?')
      .run(g.id);
    this.db
      // Importzuordnung bleibt erhalten: ein erneuter Import stellt gelöschte Einträge nicht still wieder her
      .prepare(
        "UPDATE import_records SET conflict_status = 'kept_manual' WHERE entity_type = 'game_session' AND entity_id = ?",
      )
      .run(g.id);
    this.db.prepare('DELETE FROM game_sessions WHERE id = ?').run(g.id);
    writeAudit(this.db, {
      entityType: 'game_session',
      entityId: g.id,
      action: 'delete',
      before: { ...g },
      after: null,
      at: now,
    });
  }

  // ------------------------------------------------------------ Turniere

  getEntry(id: number): TournamentEntry {
    const e = this.games.tournamentEntries({ entryIds: [id] })[0];
    if (!e) throw notFound('Turnierteilnahme');
    return e;
  }

  private tournamentColumns(input: EntryCreate | EntryUpdate) {
    const t = input.tournament;
    return {
      platform_id: input.platformId,
      platform_tournament_id: t.platformTournamentId,
      name: t.name,
      variant_id: t.variantId,
      format_id: t.formatId,
      buyin_cents: t.buyinCents,
      bounty_part_cents: t.bountyPartCents,
      fee_cents: t.feeCents,
      table_size: t.tableSize,
      is_knockout: t.isKnockout ? 1 : 0,
      starts_at: t.startsAt,
      entrants: t.entrants,
      paid_places: t.paidPlaces,
      guarantee_cents: t.guaranteeCents,
    };
  }

  private entryColumns(input: EntryCreate | EntryUpdate) {
    return {
      account_id: input.accountId,
      status: input.status,
      started_at: input.startedAt,
      ended_at: input.endedAt,
      duration_minutes: this.duration(input),
      hands_count: input.handsCount,
      finish_position: input.status === 'finished' ? input.finishPosition : null,
      // ITM standardmäßig „Preisgeld > 0“ – reine Bounty-Gewinne zählen nicht
      is_itm: input.status === 'finished' ? ((input.isItm ?? input.prizeCents > 0) ? 1 : 0) : 0,
      spin_multiplier: input.spinMultiplier,
      data_status: 'complete',
      incomplete_reason: null,
      notes: input.notes,
    };
  }

  private writeItems(entryId: number, input: EntryCreate | EntryUpdate): void {
    const now = this.opts.now();
    this.db.prepare('DELETE FROM tournament_entry_items WHERE tournament_entry_id = ?').run(entryId);
    const items = buildEntryItems({
      buyinCents: input.tournament.buyinCents,
      feeCents: input.tournament.feeCents,
      reentries: input.reentries,
      rebuys: input.rebuys,
      rebuyCostCents: input.rebuyCostCents,
      rebuyFeeCents: input.rebuyFeeCents,
      addons: input.addons,
      addonCostCents: input.addonCostCents,
      addonFeeCents: input.addonFeeCents,
      prizeCents: input.status === 'finished' ? input.prizeCents : 0,
      bountyCents: input.status === 'finished' ? input.bountyCents : 0,
    });
    const ins = this.db.prepare(
      'INSERT INTO tournament_entry_items (tournament_entry_id, kind, stake_cents, fee_cents, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const i of items) ins.run(entryId, i.kind, i.stakeCents, i.feeCents, now);
  }

  createEntry(raw: TournamentEntryCreateInput, opts: WriteOptions = {}): TournamentEntry {
    const input = parseInput(tournamentEntryCreateSchema, raw);
    return this.getEntry(this.createEntryParsed(input, opts));
  }

  createEntryParsed(input: EntryCreate, opts: WriteOptions = {}): number {
    this.assertRefs({ ...input, variantId: input.tournament.variantId, formatId: input.tournament.formatId });
    const actor = opts.actor ?? 'user';
    return this.db.transaction(() => {
      const parentId = this.resolveParent(input, actor);
      const now = this.opts.now();
      const tCols = { ...this.tournamentColumns(input), created_at: now, updated_at: now };
      let tournamentId: number;
      const existing = tCols.platform_tournament_id
        ? (this.db
            .prepare('SELECT id FROM tournaments WHERE platform_id = ? AND platform_tournament_id = ?')
            .get(tCols.platform_id, tCols.platform_tournament_id) as { id: number } | undefined)
        : undefined;
      if (existing) {
        tournamentId = existing.id;
        const { created_at: _c, ...upd } = tCols;
        this.db
          .prepare(
            `UPDATE tournaments SET ${Object.keys(upd)
              .map((k) => `${k} = @${k}`)
              .join(', ')} WHERE id = @id`,
          )
          .run({ ...upd, id: tournamentId });
      } else {
        const tk = Object.keys(tCols);
        tournamentId = Number(
          this.db
            .prepare(`INSERT INTO tournaments (${tk.join(',')}) VALUES (${tk.map((k) => `@${k}`).join(',')})`)
            .run(tCols).lastInsertRowid,
        );
      }
      const eCols = {
        ...this.entryColumns(input),
        tournament_id: tournamentId,
        parent_session_id: parentId,
        source: opts.source ?? 'manual',
        created_at: now,
        updated_at: now,
      };
      const ek = Object.keys(eCols);
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO tournament_entries (${ek.join(',')}) VALUES (${ek.map((k) => `@${k}`).join(',')})`,
          )
          .run(eCols).lastInsertRowid,
      );
      this.writeItems(id, input);
      this.regenerate('tournament', id);
      writeAudit(this.db, {
        entityType: 'tournament_entry',
        entityId: id,
        action: 'create',
        before: null,
        after: { ...eCols, tournament: tCols },
        actor,
        at: now,
      });
      return id;
    })();
  }

  updateEntry(
    id: number,
    raw: TournamentEntryUpdateInput,
    opts: WriteOptions & { reason?: string } = {},
  ): TournamentEntry {
    const input = parseInput(tournamentEntryUpdateSchema, raw);
    return this.updateEntryParsed(id, input, opts);
  }

  updateEntryParsed(
    id: number,
    input: EntryUpdate,
    opts: WriteOptions & { reason?: string; markEdited?: boolean; manuallyEdited?: boolean } = {},
  ): TournamentEntry {
    const before = this.getEntry(id);
    this.checkVersion(before.version, input.version);
    this.assertRefs({ ...input, variantId: input.tournament.variantId, formatId: input.tournament.formatId });
    if (!this.db.prepare('SELECT 1 FROM parent_sessions WHERE id = ?').get(input.parentSessionId))
      throw badRequest('Session existiert nicht.', { parentSessionId: 'Session existiert nicht' });
    const actor = opts.actor ?? 'user';
    const markEdited = opts.markEdited ?? (actor === 'user' && before.source === 'import');
    this.db.transaction(() => {
      const now = this.opts.now();
      const tCols = { ...this.tournamentColumns(input), updated_at: now };
      const shared =
        (
          this.db
            .prepare('SELECT COUNT(*) AS n FROM tournament_entries WHERE tournament_id = ?')
            .get(before.tournamentId) as { n: number }
        ).n > 1;
      let tournamentId = before.tournamentId;
      if (shared) {
        // Turnierdefinition wird von weiteren Teilnahmen genutzt → eigene Kopie anlegen
        const tk = Object.keys(tCols);
        const copy = { ...tCols, platform_tournament_id: null, created_at: now };
        tournamentId = Number(
          this.db
            .prepare(
              `INSERT INTO tournaments (${[...tk, 'created_at'].join(',')}) VALUES (${[...tk, 'created_at'].map((k) => `@${k}`).join(',')})`,
            )
            .run(copy).lastInsertRowid,
        );
      } else {
        this.db
          .prepare(
            `UPDATE tournaments SET ${Object.keys(tCols)
              .map((k) => `${k} = @${k}`)
              .join(', ')} WHERE id = @id`,
          )
          .run({ ...tCols, id: tournamentId });
      }
      const eCols = {
        ...this.entryColumns(input),
        tournament_id: tournamentId,
        parent_session_id: input.parentSessionId,
        manually_edited:
          opts.manuallyEdited !== undefined
            ? opts.manuallyEdited
              ? 1
              : 0
            : markEdited || before.manuallyEdited
              ? 1
              : 0,
        updated_at: now,
      };
      this.db
        .prepare(
          `UPDATE tournament_entries SET ${Object.keys(eCols)
            .map((k) => `${k} = @${k}`)
            .join(', ')}, version = version + 1 WHERE id = @id`,
        )
        .run({ ...eCols, id });
      this.writeItems(id, input);
      this.regenerate('tournament', id);
      const { version: _v, ...beforePlain } = before;
      const after = this.getEntry(id);
      const { version: _v2, ...afterPlain } = after;
      writeAudit(this.db, {
        entityType: 'tournament_entry',
        entityId: id,
        action: 'update',
        before: beforePlain,
        after: afterPlain,
        actor,
        reason: opts.reason ?? null,
        at: now,
      });
    })();
    return this.getEntry(id);
  }

  deleteEntry(id: number): void {
    const e = this.getEntry(id);
    this.db.transaction(() => this.deleteEntryInTx(e, this.opts.now()))();
  }

  private deleteEntryInTx(e: TournamentEntry, now: string): void {
    this.db
      .prepare("DELETE FROM bankroll_transactions WHERE tournament_entry_id = ? AND origin = 'derived'")
      .run(e.id);
    this.db
      .prepare('UPDATE bankroll_transactions SET tournament_entry_id = NULL WHERE tournament_entry_id = ?')
      .run(e.id);
    this.db
      .prepare(
        "UPDATE import_records SET conflict_status = 'kept_manual' WHERE entity_type = 'tournament_entry' AND entity_id = ?",
      )
      .run(e.id);
    this.db.prepare('DELETE FROM tournament_entries WHERE id = ?').run(e.id);
    const left = (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM tournament_entries WHERE tournament_id = ?')
        .get(e.tournamentId) as { n: number }
    ).n;
    if (left === 0) this.db.prepare('DELETE FROM tournaments WHERE id = ?').run(e.tournamentId);
    writeAudit(this.db, {
      entityType: 'tournament_entry',
      entityId: e.id,
      action: 'delete',
      before: { ...e },
      after: null,
      at: now,
    });
  }

  // ------------------------------------------------------------ Protokoll

  history(entityType: 'game_session' | 'tournament_entry' | 'parent_session', id: number): AuditEntry[] {
    const rows = this.db
      .prepare(
        'SELECT id, action, changed_at, actor, diff_json, reason FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY changed_at DESC, id DESC LIMIT 200',
      )
      .all(entityType, id) as {
      id: number;
      action: AuditEntry['action'];
      changed_at: string;
      actor: AuditEntry['actor'];
      diff_json: string;
      reason: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      changedAt: r.changed_at,
      actor: r.actor,
      diff: JSON.parse(r.diff_json),
      reason: r.reason,
    }));
  }
}
