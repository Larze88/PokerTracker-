import { randomUUID } from 'node:crypto';
import {
  accountInputSchema,
  reconcileInputSchema,
  thresholdsInputSchema,
  transactionInputSchema,
  transactionQuerySchema,
  transferInputSchema,
  type Account,
  type AccountInput,
  type BalancePoint,
  type BankrollOverview,
  type BankrollWarning,
  type ReconcileInput,
  type ReconcileResult,
  type ThresholdsInput,
  type Transaction,
  type TransactionInput,
  type TransactionPage,
  type TransferInput,
} from '@poker/shared';
import {
  addDays,
  bucketKey,
  localDate,
  signIsValid,
  summarizeLedger,
  zonedMidnightUtc,
  type Bucket,
  type LedgerRow,
  type LedgerSummary,
  type TxKind,
} from '@poker/shared/domain';
import type { Db } from '../../db/connection.js';
import { badRequest, conflict, mapSqliteError, notFound, writeAudit } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';

interface AccountRow {
  id: number;
  name: string;
  platform_id: number | null;
  platform_name: string | null;
  opening_balance_cents: number;
  opening_date: string;
  is_archived: number;
  notes: string | null;
}

interface TxRow {
  id: number;
  account_id: number;
  account_name: string;
  occurred_at: string;
  kind: string;
  amount_cents: number;
  description: string | null;
  origin: Transaction['origin'];
  transfer_group_id: string | null;
  counter_account_name: string | null;
  game_session_id: number | null;
  tournament_entry_id: number | null;
  parent_session_id: number | null;
  correction_reason: string | null;
  running_balance: number | null;
}

/** Buchungsarten, die manuell angelegt und bearbeitet werden dürfen. */
const EDITABLE_ORIGINS = new Set(['manual', 'reconciliation']);

export class BankrollService {
  constructor(
    private readonly db: Db,
    private readonly opts: { timezone: string; now: () => string },
  ) {}

  // ------------------------------------------------------------ Konten

  private accountRows(): AccountRow[] {
    return this.db
      .prepare(
        `SELECT a.id, a.name, a.platform_id, p.name AS platform_name, a.opening_balance_cents,
                a.opening_date, a.is_archived, a.notes
           FROM bankroll_accounts a LEFT JOIN poker_platforms p ON p.id = a.platform_id
          ORDER BY a.is_archived, a.sort_order, a.name COLLATE NOCASE`,
      )
      .all() as AccountRow[];
  }

  private sumsByAccount(): Map<number, LedgerRow[]> {
    const rows = this.db
      .prepare(
        'SELECT account_id, kind, SUM(amount_cents) AS amount FROM bankroll_transactions GROUP BY account_id, kind',
      )
      .all() as { account_id: number; kind: TxKind; amount: number }[];
    const map = new Map<number, LedgerRow[]>();
    for (const r of rows)
      map.set(r.account_id, [...(map.get(r.account_id) ?? []), { kind: r.kind, amountCents: r.amount }]);
    return map;
  }

  private thresholds(): { total: number | null; byAccount: Map<number, number> } {
    const rows = this.db
      .prepare('SELECT account_id, min_balance_cents FROM bankroll_thresholds WHERE is_active = 1')
      .all() as { account_id: number | null; min_balance_cents: number }[];
    const byAccount = new Map<number, number>();
    let total: number | null = null;
    for (const r of rows) {
      if (r.account_id === null) total = r.min_balance_cents;
      else byAccount.set(r.account_id, r.min_balance_cents);
    }
    return { total, byAccount };
  }

  listAccounts(): Account[] {
    const sums = this.sumsByAccount();
    const { byAccount } = this.thresholds();
    const recon = new Map(
      (
        this.db
          .prepare(
            `SELECT account_id, observed_at, observed_balance_cents, computed_balance_cents FROM balance_snapshots s
              WHERE id = (SELECT id FROM balance_snapshots WHERE account_id = s.account_id ORDER BY observed_at DESC, id DESC LIMIT 1)`,
          )
          .all() as {
          account_id: number;
          observed_at: string;
          observed_balance_cents: number;
          computed_balance_cents: number;
        }[]
      ).map((r) => [
        r.account_id,
        {
          observedAt: r.observed_at,
          observedBalanceCents: r.observed_balance_cents,
          differenceCents: r.observed_balance_cents - r.computed_balance_cents,
        },
      ]),
    );
    return this.accountRows().map((a) => ({
      id: a.id,
      name: a.name,
      platformId: a.platform_id,
      platformName: a.platform_name,
      openingBalanceCents: a.opening_balance_cents,
      openingDate: a.opening_date,
      isArchived: a.is_archived === 1,
      notes: a.notes,
      summary: summarizeLedger(a.opening_balance_cents, sums.get(a.id) ?? []),
      lastReconciliation: recon.get(a.id) ?? null,
      threshold: byAccount.get(a.id) ?? null,
    }));
  }

  getAccount(id: number): Account {
    const a = this.listAccounts().find((x) => x.id === id);
    if (!a) throw notFound('Konto');
    return a;
  }

  private assertAccount(id: number): void {
    if (!this.db.prepare('SELECT 1 FROM bankroll_accounts WHERE id = ?').get(id)) throw notFound('Konto');
  }

  private assertPlatform(id: number | null): void {
    if (id !== null && !this.db.prepare('SELECT 1 FROM poker_platforms WHERE id = ?').get(id))
      throw badRequest('Plattform existiert nicht.', { platformId: 'Plattform existiert nicht' });
  }

  createAccount(raw: AccountInput): Account {
    const input = parseInput(accountInputSchema, raw);
    this.assertPlatform(input.platformId);
    const now = this.opts.now();
    try {
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO bankroll_accounts (name, platform_id, opening_balance_cents, opening_date, is_archived, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.name,
            input.platformId,
            input.openingBalanceCents,
            input.openingDate,
            input.isArchived ? 1 : 0,
            input.notes,
            now,
            now,
          ).lastInsertRowid,
      );
      writeAudit(this.db, {
        entityType: 'account',
        entityId: id,
        action: 'create',
        before: null,
        after: input,
        at: now,
      });
      return this.getAccount(id);
    } catch (e) {
      mapSqliteError(e, 'Ein Konto mit diesem Namen existiert bereits.');
    }
  }

  updateAccount(id: number, raw: AccountInput): Account {
    const before = this.getAccount(id);
    const input = parseInput(accountInputSchema, raw);
    this.assertPlatform(input.platformId);
    const now = this.opts.now();
    try {
      this.db
        .prepare(
          `UPDATE bankroll_accounts SET name = ?, platform_id = ?, opening_balance_cents = ?, opening_date = ?,
                  is_archived = ?, notes = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.name,
          input.platformId,
          input.openingBalanceCents,
          input.openingDate,
          input.isArchived ? 1 : 0,
          input.notes,
          now,
          id,
        );
    } catch (e) {
      mapSqliteError(e, 'Ein Konto mit diesem Namen existiert bereits.');
    }
    const { summary: _s, lastReconciliation: _l, threshold: _t, platformName: _p, ...plain } = before;
    writeAudit(this.db, {
      entityType: 'account',
      entityId: id,
      action: 'update',
      before: plain,
      after: { ...plain, ...input },
      at: now,
    });
    return this.getAccount(id);
  }

  deleteAccount(id: number): void {
    const a = this.getAccount(id);
    const used =
      (
        this.db.prepare('SELECT COUNT(*) AS n FROM bankroll_transactions WHERE account_id = ?').get(id) as {
          n: number;
        }
      ).n +
      (
        this.db.prepare('SELECT COUNT(*) AS n FROM game_sessions WHERE account_id = ?').get(id) as {
          n: number;
        }
      ).n +
      (
        this.db.prepare('SELECT COUNT(*) AS n FROM tournament_entries WHERE account_id = ?').get(id) as {
          n: number;
        }
      ).n;
    if (used > 0) throw conflict('Konto hat Buchungen oder Spiele und kann nur archiviert werden.');
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM bankroll_thresholds WHERE account_id = ?').run(id);
      this.db.prepare('DELETE FROM balance_snapshots WHERE account_id = ?').run(id);
      this.db.prepare('DELETE FROM bankroll_accounts WHERE id = ?').run(id);
      writeAudit(this.db, {
        entityType: 'account',
        entityId: id,
        action: 'delete',
        before: { name: a.name },
        after: null,
        at: this.opts.now(),
      });
    })();
  }

  // ------------------------------------------------------------ Übersicht

  overview(): BankrollOverview {
    const accounts = this.listAccounts();
    // Gesamtwerte immer über ALLE Konten (auch archivierte), sonst würden Gewinne „verschwinden“
    const sums = this.sumsByAccount();
    const total = summarizeLedger(
      accounts.reduce((s, a) => s + a.openingBalanceCents, 0),
      accounts.flatMap((a) => sums.get(a.id) ?? []),
    );
    const t = this.thresholds();
    const warnings: BankrollWarning[] = [];
    if (t.total !== null && total.balanceCents < t.total)
      warnings.push({
        scope: 'total',
        accountId: null,
        name: 'Gesamtbankroll',
        balanceCents: total.balanceCents,
        thresholdCents: t.total,
      });
    for (const a of accounts) {
      if (!a.isArchived && a.threshold !== null && a.summary.balanceCents < a.threshold)
        warnings.push({
          scope: 'account',
          accountId: a.id,
          name: a.name,
          balanceCents: a.summary.balanceCents,
          thresholdCents: a.threshold,
        });
    }
    return { total, accounts, warnings, totalThresholdCents: t.total };
  }

  /** Kennzahlen eines Zeitraums (lokale Kalenderdaten), optional für ein Konto. */
  periodSummary(from: string | null, to: string | null, accountId?: number): LedgerSummary {
    const where: string[] = [];
    const params: unknown[] = [];
    if (from) {
      where.push('occurred_at >= ?');
      params.push(new Date(zonedMidnightUtc(from, this.opts.timezone)).toISOString());
    }
    if (to) {
      where.push('occurred_at < ?');
      params.push(new Date(zonedMidnightUtc(addDays(to, 1), this.opts.timezone)).toISOString());
    }
    if (accountId) {
      where.push('account_id = ?');
      params.push(accountId);
    }
    const rows = this.db
      .prepare(
        `SELECT kind, SUM(amount_cents) AS amountCents FROM bankroll_transactions
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY kind`,
      )
      .all(...params) as LedgerRow[];
    return summarizeLedger(0, rows);
  }

  // ------------------------------------------------------------ Buchungen

  listTransactions(rawQuery: unknown): TransactionPage {
    const q = parseInput(transactionQuerySchema, rawQuery);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.accountId) {
      where.push('t.account_id = ?');
      params.push(q.accountId);
    }
    if (q.kind) {
      if (q.kind === 'transfer') where.push("t.kind IN ('transfer_in','transfer_out')");
      else if (q.kind === 'fees') where.push("t.kind IN ('rake','tournament_fee','other_fee')");
      else {
        where.push('t.kind = ?');
        params.push(q.kind);
      }
    }
    if (q.from) {
      where.push('t.occurred_at >= ?');
      params.push(new Date(zonedMidnightUtc(q.from, this.opts.timezone)).toISOString());
    }
    if (q.to) {
      where.push('t.occurred_at < ?');
      params.push(new Date(zonedMidnightUtc(addDays(q.to, 1), this.opts.timezone)).toISOString());
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM bankroll_transactions t ${whereSql}`).get(...params) as {
        n: number;
      }
    ).n;
    // Laufender Kontostand: über ALLE Buchungen des Kontos berechnet (nicht nur die gefilterten)
    const running = q.accountId
      ? `(SELECT a2.opening_balance_cents + SUM(t2.amount_cents) FROM bankroll_transactions t2
            JOIN bankroll_accounts a2 ON a2.id = t2.account_id
           WHERE t2.account_id = t.account_id
             AND (t2.occurred_at < t.occurred_at OR (t2.occurred_at = t.occurred_at AND t2.id <= t.id)))`
      : 'NULL';
    const rows = this.db
      .prepare(
        `SELECT t.id, t.account_id, a.name AS account_name, t.occurred_at, t.kind, t.amount_cents, t.description,
                t.origin, t.transfer_group_id, t.game_session_id, t.tournament_entry_id, t.correction_reason,
                COALESCE(g.parent_session_id, e.parent_session_id) AS parent_session_id,
                (SELECT a3.name FROM bankroll_transactions t3 JOIN bankroll_accounts a3 ON a3.id = t3.account_id
                  WHERE t.transfer_group_id IS NOT NULL AND t3.transfer_group_id = t.transfer_group_id
                    AND t3.id <> t.id AND t3.kind IN ('transfer_in','transfer_out') LIMIT 1) AS counter_account_name,
                ${running} AS running_balance
           FROM bankroll_transactions t
           JOIN bankroll_accounts a ON a.id = t.account_id
           LEFT JOIN game_sessions g ON g.id = t.game_session_id
           LEFT JOIN tournament_entries e ON e.id = t.tournament_entry_id
           ${whereSql}
          ORDER BY t.occurred_at DESC, t.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, q.limit, q.offset) as TxRow[];
    return { total, items: rows.map(toTransaction) };
  }

  getTransaction(id: number): Transaction {
    const row = this.db
      .prepare(
        `SELECT t.*, a.name AS account_name, NULL AS counter_account_name, NULL AS running_balance,
                COALESCE(g.parent_session_id, e.parent_session_id) AS parent_session_id
           FROM bankroll_transactions t JOIN bankroll_accounts a ON a.id = t.account_id
           LEFT JOIN game_sessions g ON g.id = t.game_session_id
           LEFT JOIN tournament_entries e ON e.id = t.tournament_entry_id
          WHERE t.id = ?`,
      )
      .get(id) as TxRow | undefined;
    if (!row) throw notFound('Buchung');
    return toTransaction(row);
  }

  private signed(kind: TxKind, amountCents: number): number {
    const signedAmount =
      kind === 'correction'
        ? amountCents
        : Math.abs(amountCents) * (['withdrawal', 'rake', 'other_fee'].includes(kind) ? -1 : 1);
    if (!signIsValid(kind, signedAmount))
      throw badRequest('Ungültiges Vorzeichen.', { amountCents: 'Ungültiger Betrag' });
    return signedAmount;
  }

  createTransaction(raw: TransactionInput): Transaction {
    const input = parseInput(transactionInputSchema, raw);
    this.assertAccount(input.accountId);
    const amount = this.signed(input.kind, input.amountCents);
    const now = this.opts.now();
    const id = this.db.transaction(() => {
      const newId = Number(
        this.db
          .prepare(
            `INSERT INTO bankroll_transactions (account_id, occurred_at, kind, amount_cents, description, origin, correction_reason, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
          )
          .run(
            input.accountId,
            input.occurredAt,
            input.kind,
            amount,
            input.description,
            input.kind === 'correction' ? input.correctionReason : null,
            now,
            now,
          ).lastInsertRowid,
      );
      writeAudit(this.db, {
        entityType: 'transaction',
        entityId: newId,
        action: 'create',
        before: null,
        after: { ...input, amountCents: amount },
        at: now,
      });
      return newId;
    })();
    return this.getTransaction(id);
  }

  private editableTx(id: number): Transaction {
    const tx = this.getTransaction(id);
    if (!EDITABLE_ORIGINS.has(tx.origin) || tx.kind === 'transfer_in' || tx.kind === 'transfer_out') {
      if (tx.origin === 'derived')
        throw conflict('Diese Buchung wird aus einer Session/einem Turnier erzeugt. Bitte dort ändern.');
      if (tx.transferGroupId) throw conflict('Transfers bitte als Ganzes löschen und neu anlegen.');
      throw conflict('Diese Buchung kann hier nicht geändert werden.');
    }
    return tx;
  }

  updateTransaction(id: number, raw: TransactionInput): Transaction {
    const before = this.editableTx(id);
    if (before.transferGroupId)
      throw conflict('Transfergebühren bitte mit dem Transfer löschen und neu anlegen.');
    const input = parseInput(transactionInputSchema, raw);
    this.assertAccount(input.accountId);
    const amount = this.signed(input.kind, input.amountCents);
    const now = this.opts.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE bankroll_transactions SET account_id = ?, occurred_at = ?, kind = ?, amount_cents = ?, description = ?,
                  correction_reason = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.accountId,
          input.occurredAt,
          input.kind,
          amount,
          input.description,
          input.kind === 'correction' ? input.correctionReason : null,
          now,
          id,
        );
      writeAudit(this.db, {
        entityType: 'transaction',
        entityId: id,
        action: 'update',
        before: {
          accountId: before.accountId,
          occurredAt: before.occurredAt,
          kind: before.kind,
          amountCents: before.amountCents,
          description: before.description,
          correctionReason: before.correctionReason,
        },
        after: {
          accountId: input.accountId,
          occurredAt: input.occurredAt,
          kind: input.kind,
          amountCents: amount,
          description: input.description,
          correctionReason: input.kind === 'correction' ? input.correctionReason : null,
        },
        at: now,
      });
    })();
    return this.getTransaction(id);
  }

  /** Löscht eine manuelle Buchung bzw. einen kompletten Transfer (beide Seiten + Gebühr). */
  deleteTransaction(id: number): void {
    const tx = this.getTransaction(id);
    if (tx.origin === 'derived')
      throw conflict('Diese Buchung wird aus einer Session/einem Turnier erzeugt. Bitte dort ändern.');
    if (tx.origin === 'import')
      throw conflict('Importierte Buchungen bitte über eine Korrektur ausgleichen.');
    const now = this.opts.now();
    this.db.transaction(() => {
      const ids = tx.transferGroupId
        ? (
            this.db
              .prepare('SELECT id FROM bankroll_transactions WHERE transfer_group_id = ?')
              .all(tx.transferGroupId) as { id: number }[]
          ).map((r) => r.id)
        : [id];
      for (const txId of ids) {
        const row = this.db.prepare('SELECT * FROM bankroll_transactions WHERE id = ?').get(txId) as Record<
          string,
          unknown
        >;
        this.db
          .prepare('UPDATE balance_snapshots SET correction_tx_id = NULL WHERE correction_tx_id = ?')
          .run(txId);
        this.db.prepare('DELETE FROM bankroll_transactions WHERE id = ?').run(txId);
        writeAudit(this.db, {
          entityType: 'transaction',
          entityId: txId,
          action: 'delete',
          before: row,
          after: null,
          at: now,
        });
      }
    })();
  }

  /** Interner Transfer: beide Seiten in EINER Datenbanktransaktion, optionale Gebühr beim Quellkonto. */
  createTransfer(raw: TransferInput): { transferGroupId: string } {
    const input = parseInput(transferInputSchema, raw);
    this.assertAccount(input.fromAccountId);
    this.assertAccount(input.toAccountId);
    const group = randomUUID();
    const now = this.opts.now();
    const names = new Map(this.accountRows().map((a) => [a.id, a.name]));
    const desc =
      input.description ?? `Transfer ${names.get(input.fromAccountId)} → ${names.get(input.toAccountId)}`;
    this.db.transaction(() => {
      const ins = this.db.prepare(
        `INSERT INTO bankroll_transactions (account_id, occurred_at, kind, amount_cents, description, transfer_group_id, origin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
      );
      const outId = Number(
        ins.run(
          input.fromAccountId,
          input.occurredAt,
          'transfer_out',
          -input.amountCents,
          desc,
          group,
          now,
          now,
        ).lastInsertRowid,
      );
      ins.run(input.toAccountId, input.occurredAt, 'transfer_in', input.amountCents, desc, group, now, now);
      if (input.feeCents > 0)
        ins.run(
          input.fromAccountId,
          input.occurredAt,
          'other_fee',
          -input.feeCents,
          `Transfergebühr: ${desc}`,
          group,
          now,
          now,
        );
      writeAudit(this.db, {
        entityType: 'transfer',
        entityId: outId,
        action: 'create',
        before: null,
        after: { ...input, transferGroupId: group },
        at: now,
      });
    })();
    return { transferGroupId: group };
  }

  // ------------------------------------------------------------ Abgleich

  balanceAt(accountId: number, atIso: string): number {
    const r = this.db
      .prepare(
        `SELECT a.opening_balance_cents + COALESCE((SELECT SUM(amount_cents) FROM bankroll_transactions
                 WHERE account_id = a.id AND occurred_at <= ?), 0) AS b
           FROM bankroll_accounts a WHERE a.id = ?`,
      )
      .get(atIso, accountId) as { b: number } | undefined;
    if (!r) throw notFound('Konto');
    return r.b;
  }

  reconcile(accountId: number, raw: ReconcileInput): ReconcileResult {
    const input = parseInput(reconcileInputSchema, raw);
    this.assertAccount(accountId);
    const now = this.opts.now();
    return this.db.transaction(() => {
      const computed = this.balanceAt(accountId, input.observedAt);
      const diff = input.observedBalanceCents - computed;
      let correctionTxId: number | null = null;
      if (input.bookCorrection && diff !== 0) {
        correctionTxId = Number(
          this.db
            .prepare(
              `INSERT INTO bankroll_transactions (account_id, occurred_at, kind, amount_cents, description, origin, correction_reason, created_at, updated_at)
               VALUES (?, ?, 'correction', ?, 'Kontoabgleich', 'reconciliation', ?, ?, ?)`,
            )
            .run(accountId, input.observedAt, diff, input.reason, now, now).lastInsertRowid,
        );
        writeAudit(this.db, {
          entityType: 'transaction',
          entityId: correctionTxId,
          action: 'create',
          before: null,
          after: { kind: 'correction', amountCents: diff },
          reason: input.reason,
          at: now,
        });
      }
      this.db
        .prepare(
          `INSERT INTO balance_snapshots (account_id, observed_at, observed_balance_cents, computed_balance_cents, correction_tx_id, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          accountId,
          input.observedAt,
          input.observedBalanceCents,
          computed,
          correctionTxId,
          input.note,
          now,
        );
      return {
        computedBalanceCents: computed,
        observedBalanceCents: input.observedBalanceCents,
        differenceCents: diff,
        correctionTxId,
      };
    })();
  }

  // ------------------------------------------------------------ Warnschwellen

  setThresholds(raw: ThresholdsInput): BankrollOverview {
    const input = parseInput(thresholdsInputSchema, raw);
    for (const a of input.accounts) this.assertAccount(a.accountId);
    const now = this.opts.now();
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM bankroll_thresholds').run();
      const ins = this.db.prepare(
        'INSERT INTO bankroll_thresholds (account_id, min_balance_cents, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
      );
      if (input.total !== null) ins.run(null, input.total, now, now);
      const seen = new Set<number>();
      for (const a of input.accounts) {
        if (seen.has(a.accountId)) continue;
        seen.add(a.accountId);
        ins.run(a.accountId, a.minBalanceCents, now, now);
      }
    })();
    return this.overview();
  }

  // ------------------------------------------------------------ Verlauf

  /** Gesamtkontostand am Ende jedes Zeitabschnitts (lokale Zeitzone). */
  history(bucket: Bucket, accountId?: number): BalancePoint[] {
    const accounts = this.accountRows().filter((a) => !accountId || a.id === accountId);
    if (accountId && accounts.length === 0) throw notFound('Konto');
    const ids = new Set(accounts.map((a) => a.id));
    const rows = (
      this.db
        .prepare(
          'SELECT account_id, occurred_at, kind, amount_cents FROM bankroll_transactions ORDER BY occurred_at, id',
        )
        .all() as {
        account_id: number;
        occurred_at: string;
        kind: TxKind;
        amount_cents: number;
      }[]
    ).filter((r) => ids.has(r.account_id));
    const events: { key: string; date: string; balance: number; cashflow: number; netPoker: number }[] = [];
    for (const a of accounts) {
      if (a.opening_balance_cents !== 0)
        events.push({
          key: bucketKey(a.opening_date, bucket),
          date: a.opening_date,
          balance: a.opening_balance_cents,
          cashflow: 0,
          netPoker: 0,
        });
    }
    for (const r of rows) {
      const date = localDate(r.occurred_at, this.opts.timezone);
      const cash = r.kind === 'deposit' || r.kind === 'withdrawal' ? r.amount_cents : 0;
      const poker = ['poker_result', 'rake', 'tournament_fee', 'other_fee'].includes(r.kind)
        ? r.amount_cents
        : 0;
      events.push({
        key: bucketKey(date, bucket),
        date,
        balance: r.amount_cents,
        cashflow: cash,
        netPoker: poker,
      });
    }
    events.sort((a, b) => a.date.localeCompare(b.date));
    const out: BalancePoint[] = [];
    let balance = 0;
    for (const e of events) {
      balance += e.balance;
      const last = out[out.length - 1];
      if (last && last.date === e.key) {
        last.balanceCents = balance;
        last.cashflowCents += e.cashflow;
        last.netPokerCents += e.netPoker;
      } else
        out.push({
          date: e.key,
          balanceCents: balance,
          cashflowCents: e.cashflow,
          netPokerCents: e.netPoker,
        });
    }
    return out;
  }
}

function toTransaction(r: TxRow): Transaction {
  return {
    id: r.id,
    accountId: r.account_id,
    accountName: r.account_name,
    occurredAt: r.occurred_at,
    kind: r.kind,
    amountCents: r.amount_cents,
    description: r.description,
    origin: r.origin,
    transferGroupId: r.transfer_group_id,
    counterAccountName: r.counter_account_name,
    gameSessionId: r.game_session_id,
    tournamentEntryId: r.tournament_entry_id,
    parentSessionId: r.parent_session_id,
    correctionReason: r.correction_reason,
    runningBalanceCents: r.running_balance,
  };
}
