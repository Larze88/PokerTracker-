/**
 * Import-Pipeline (docs/05-import.md):
 * empfangen → Original unverändert speichern (inhaltsadressiert, schreibgeschützt) → Typ erkennen →
 * Zeilen prüfen → Duplikate/Konflikte über natürlichen Schlüssel → Einträge anlegen/aktualisieren → Fehlerliste.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import {
  cashGameCreateSchema,
  cashGameUpdateSchema,
  tournamentEntryCreateSchema,
  tournamentEntryUpdateSchema,
  type ImportConflict,
  type ImportError,
  type ImportFile,
  type ImportResult,
  type ImportStats,
} from '@poker/shared';
import { minutesBetween } from '@poker/shared/domain';
import type { z } from 'zod';
import type { Db } from '../../db/connection.js';
import { conflict, notFound, writeAudit } from '../../lib/audit.js';
import type { SessionService } from '../sessions/service.js';
import { cashToRow, entryToRow } from './rows.js';
import { decodeText, isXlsx, looksLikeText, parseCsv, parseXlsx, type Table } from './table.js';
import {
  RowError,
  TEMPLATES,
  detectTemplate,
  normalizeName,
  parseAmount,
  parseDateTime,
  parseIntField,
  parseKind,
  parseStatus,
  parseTimes,
  localIso,
  type TemplateDef,
} from './templates.js';

export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const ADAPTER_VERSION = '1';

type Channel = 'upload' | 'agent' | 'paste' | 'reprocess';
type Rec = Record<string, string>;

interface FileRow {
  id: number;
  import_job_id: number;
  sha256: string;
  original_name: string;
  client_path: string | null;
  size_bytes: number;
  stored_path: string;
  detected_type: string | null;
  adapter_key: string | null;
  status: ImportFile['status'];
  stats_json: string | null;
  received_at: string;
  processed_at: string | null;
  channel: Channel;
  open_errors: number;
}

interface Lookup {
  accounts: Map<string, { id: number; platformId: number | null }>;
  platforms: Map<string, number>;
  variants: Map<string, number>;
  formats: Map<string, { id: number; category: string }>;
  parents: Map<string, number>;
}

export class ImportService {
  readonly storeDir: string;

  constructor(
    private readonly db: Db,
    private readonly sessions: SessionService,
    private readonly opts: { dataDir: string; timezone: string; now: () => string },
  ) {
    this.storeDir = join(opts.dataDir, 'imports', 'originals');
  }

  // ------------------------------------------------------------ Empfang

  async receive(input: {
    buffer: Buffer;
    name: string;
    channel: Channel;
    clientPath?: string | null;
    tokenId?: number | null;
  }): Promise<ImportResult> {
    const name = sanitizeName(input.name);
    const sha = createHash('sha256').update(input.buffer).digest('hex');
    const existing = this.db.prepare('SELECT id FROM import_files WHERE sha256 = ?').get(sha) as
      { id: number } | undefined;
    if (existing) return { file: this.getFile(existing.id), duplicate: true };

    const now = this.opts.now();
    const jobId = Number(
      this.db
        .prepare(
          "INSERT INTO import_jobs (channel, api_token_id, status, started_at) VALUES (?, ?, 'running', ?)",
        )
        .run(input.channel, input.tokenId ?? null, now).lastInsertRowid,
    );
    const rel = join(sha.slice(0, 2), `${sha}${safeExt(name)}`);
    const abs = join(this.storeDir, rel);
    if (!existsSync(abs)) {
      mkdirSync(dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp`;
      writeFileSync(tmp, input.buffer);
      chmodSync(tmp, 0o444); // Original schreibgeschützt
      renameSync(tmp, abs);
    }
    const fileId = Number(
      this.db
        .prepare(
          `INSERT INTO import_files (import_job_id, sha256, original_name, client_path, size_bytes, stored_path, status, received_at)
           VALUES (?, ?, ?, ?, ?, ?, 'received', ?)`,
        )
        .run(jobId, sha, name, input.clientPath ?? null, input.buffer.length, rel, now).lastInsertRowid,
    );
    await this.process(fileId, jobId, input.buffer);
    return { file: this.getFile(fileId), duplicate: false };
  }

  /** Liest eine gespeicherte Datei erneut ein (z. B. nach Anlegen fehlender Konten). */
  async reprocess(fileId: number): Promise<ImportFile> {
    const f = this.fileRow(fileId);
    const now = this.opts.now();
    const jobId = Number(
      this.db
        .prepare("INSERT INTO import_jobs (channel, status, started_at) VALUES ('reprocess', 'running', ?)")
        .run(now).lastInsertRowid,
    );
    // Offene Fehler dieser Datei gelten als erneut versucht; was weiterhin scheitert, wird neu erfasst
    const old = this.db
      .prepare(
        'SELECT code, details_json, retry_count FROM import_errors WHERE import_file_id = ? AND resolved_at IS NULL',
      )
      .all(fileId) as { code: string; details_json: string | null; retry_count: number }[];
    this.db
      .prepare(
        "UPDATE import_errors SET resolved_at = ?, resolution = 'reimported' WHERE import_file_id = ? AND resolved_at IS NULL",
      )
      .run(now, fileId);
    const retries = new Map(old.map((o) => [o.details_json ?? o.code, o.retry_count + 1]));
    await this.process(fileId, jobId, readFileSync(join(this.storeDir, f.stored_path)), retries);
    return this.getFile(fileId);
  }

  private async process(
    fileId: number,
    jobId: number,
    buf: Buffer,
    retries = new Map<string, number>(),
  ): Promise<void> {
    const stats: ImportStats & { message?: string } = {
      rows: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      conflicts: 0,
      errors: 0,
    };
    const errors: { stage: string; code: string; message: string; details: unknown }[] = [];
    let status: ImportFile['status'];
    let detectedType: string;
    let adapterKey: string | null = null;
    try {
      let table: Table | null = null;
      if (isXlsx(buf)) {
        detectedType = 'xlsx';
        table = await parseXlsx(buf);
      } else if (looksLikeText(buf)) {
        const text = decodeText(buf);
        detectedType = 'text';
        if (/[;\t,]/.test(text.split(/\r?\n/, 1)[0] ?? '')) {
          table = parseCsv(text);
          detectedType = 'csv';
        }
      } else detectedType = 'binary';

      const tpl = table && table.length ? detectTemplate(table[0]!) : null;
      if (!table || !tpl) {
        status = 'stored_only';
        stats.message =
          detectedType === 'text'
            ? 'Textdatei (z. B. Handhistorie) gespeichert. Auswertung folgt, sobald ein passender Import für echte Beispieldateien vorliegt.'
            : 'Unbekanntes Format – die Datei wurde unverändert gespeichert, aber nicht ausgewertet. Für eigene Daten bitte die Vorlagen verwenden.';
      } else {
        adapterKey = tpl.def.adapterKey;
        const lookup = this.lookup();
        const dataRows = table.slice(1);
        stats.rows = dataRows.length;
        dataRows.forEach((cells, i) => {
          const rowNo = i + 2;
          const rec: Rec = {};
          for (const [key, idx] of tpl.index) rec[key] = (cells[idx] ?? '').trim();
          try {
            const r = this.db.transaction(() => this.applyRow(tpl.def, rec, lookup, fileId))();
            stats[r]++;
          } catch (e) {
            stats.errors++;
            const msg =
              e instanceof RowError
                ? e.message
                : (zodMessage(e) ?? (e instanceof Error ? e.message : String(e)));
            const code = e instanceof RowError ? e.code : zodMessage(e) ? 'VALIDATION_FAILED' : 'ROW_FAILED';
            errors.push({
              stage: e instanceof RowError ? 'map' : 'validate',
              code,
              message: `Zeile ${rowNo}: ${msg}`,
              details: { row: rowNo, raw: rec },
            });
          }
        });
        status = stats.errors === 0 ? 'parsed' : stats.errors < stats.rows ? 'partially_parsed' : 'failed';
        if (stats.rows === 0) {
          status = 'failed';
          errors.push({
            stage: 'parse',
            code: 'NO_ROWS',
            message: 'Die Datei enthält nur die Kopfzeile.',
            details: null,
          });
        }
      }
    } catch (e) {
      status = 'failed';
      detectedType ??= 'unknown';
      errors.push({
        stage: 'parse',
        code: 'PARSE_FAILED',
        message: `Datei konnte nicht gelesen werden: ${e instanceof Error ? e.message : e}`,
        details: null,
      });
    }
    const now = this.opts.now();
    const insErr = this.db.prepare(
      `INSERT INTO import_errors (import_file_id, import_job_id, occurred_at, stage, code, message, details_json, retry_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      for (const e of errors) {
        const details = e.details ? JSON.stringify(e.details) : null;
        insErr.run(
          fileId,
          jobId,
          now,
          e.stage,
          e.code,
          e.message,
          details,
          retries.get(details ?? e.code) ?? 0,
        );
      }
      this.db
        .prepare(
          'UPDATE import_files SET status = ?, detected_type = ?, adapter_key = ?, stats_json = ?, processed_at = ? WHERE id = ?',
        )
        .run(status, detectedType!, adapterKey, JSON.stringify(stats), now, fileId);
      this.db
        .prepare('UPDATE import_jobs SET status = ?, finished_at = ?, stats_json = ? WHERE id = ?')
        .run(
          status === 'failed' ? 'failed' : errors.length ? 'done_with_errors' : 'done',
          now,
          JSON.stringify(stats),
          jobId,
        );
    })();
  }

  // ------------------------------------------------------------ Zeilen

  private lookup(): Lookup {
    const accounts = new Map(
      (
        this.db.prepare('SELECT id, name, platform_id FROM bankroll_accounts').all() as {
          id: number;
          name: string;
          platform_id: number | null;
        }[]
      ).map((a) => [normalizeName(a.name), { id: a.id, platformId: a.platform_id }]),
    );
    const platforms = new Map(
      (this.db.prepare('SELECT id, name FROM poker_platforms').all() as { id: number; name: string }[]).map(
        (p) => [normalizeName(p.name), p.id],
      ),
    );
    const variants = new Map<string, number>();
    for (const v of this.db.prepare('SELECT id, code, name FROM poker_variants').all() as {
      id: number;
      code: string;
      name: string;
    }[]) {
      variants.set(normalizeName(v.code), v.id);
      variants.set(normalizeName(v.name), v.id);
    }
    variants.set('nl', variants.get('nlh')!);
    variants.set('holdem', variants.get('nlh')!);
    variants.set('omaha', variants.get('plo')!);
    const formats = new Map<string, { id: number; category: string }>();
    for (const f of this.db.prepare('SELECT id, code, name, category FROM game_formats').all() as {
      id: number;
      code: string;
      name: string;
      category: string;
    }[]) {
      formats.set(normalizeName(f.code), f);
      formats.set(normalizeName(f.name), f);
    }
    formats.set('sitgo', formats.get('sng')!);
    formats.set('spin', formats.get('spin')!);
    formats.set('turnier', formats.get('mtt')!);
    return { accounts, platforms, variants, formats, parents: new Map() };
  }

  private account(l: Lookup, raw: string) {
    const a = l.accounts.get(normalizeName(raw));
    if (!a)
      throw new RowError(
        'UNKNOWN_ACCOUNT',
        `Konto „${raw}“ existiert nicht – bitte unter Bankroll anlegen und Datei erneut verarbeiten`,
      );
    return a;
  }
  private platform(l: Lookup, raw: string, fallback: number | null): number {
    if (!raw) {
      if (fallback) return fallback;
      throw new RowError('UNKNOWN_PLATFORM', 'Plattform fehlt (und das Konto hat keine Plattform)');
    }
    const p = l.platforms.get(normalizeName(raw));
    if (!p)
      throw new RowError(
        'UNKNOWN_PLATFORM',
        `Plattform „${raw}“ existiert nicht – bitte unter Einstellungen anlegen`,
      );
    return p;
  }
  private variant(l: Lookup, raw: string): number {
    const v = l.variants.get(normalizeName(raw || 'NLH'));
    if (!v) throw new RowError('UNKNOWN_VARIANT', `Variante „${raw}“ unbekannt (NLH oder PLO)`);
    return v;
  }

  /** Session (Pokerabend) zu einem Datum: vorhandene wiederverwenden, sonst neu anlegen. */
  private parentFor(l: Lookup, date: string): number {
    const cached = l.parents.get(date);
    if (cached) return cached;
    const existing = this.db
      .prepare('SELECT id FROM parent_sessions WHERE session_date = ? ORDER BY id LIMIT 1')
      .get(date) as { id: number } | undefined;
    const id =
      existing?.id ?? this.sessions.create({ sessionDate: date, title: null, notes: null }, 'import').id;
    l.parents.set(date, id);
    return id;
  }

  private naturalKey(rec: Rec): string {
    if (rec.id) return `id:${rec.id}`;
    const { notes: _n, ...rest } = rec;
    return `h:${createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 32)}`;
  }

  private applyRow(
    def: TemplateDef,
    rec: Rec,
    l: Lookup,
    fileId: number,
  ): 'created' | 'updated' | 'unchanged' | 'conflicts' {
    const key = this.naturalKey(rec);
    const json = JSON.stringify(rec);
    const existing = this.db
      .prepare('SELECT * FROM import_records WHERE adapter_key = ? AND natural_key = ?')
      .get(def.adapterKey, key) as
      | { id: number; entity_type: string; entity_id: number; latest_json: string; conflict_status: string }
      | undefined;
    const now = this.opts.now();

    if (def.key === 'buchungen') return this.applyTransaction(def, rec, l, fileId, key, json, existing);

    const entityType = def.key === 'cashgames' ? 'game_session' : 'tournament_entry';
    if (existing) {
      if (existing.latest_json === json) return 'unchanged';
      const exists =
        entityType === 'game_session'
          ? this.db.prepare('SELECT manually_edited FROM game_sessions WHERE id = ?').get(existing.entity_id)
          : this.db
              .prepare('SELECT manually_edited FROM tournament_entries WHERE id = ?')
              .get(existing.entity_id);
      // Vom Nutzer gelöscht → nicht wiederherstellen
      if (!exists) return 'unchanged';
      const edited = (exists as { manually_edited: number }).manually_edited === 1;
      if (edited) {
        this.db
          .prepare(
            "UPDATE import_records SET latest_json = ?, last_import_file_id = ?, updated_at = ?, conflict_status = 'pending_review' WHERE id = ?",
          )
          .run(json, fileId, now, existing.id);
        return 'conflicts';
      }
      this.applyToEntity(def, rec, l, existing.entity_id);
      this.db
        .prepare(
          "UPDATE import_records SET latest_json = ?, last_import_file_id = ?, updated_at = ?, conflict_status = 'none' WHERE id = ?",
        )
        .run(json, fileId, now, existing.id);
      return 'updated';
    }

    let entityId: number;
    if (def.key === 'cashgames') {
      const input = this.cashInput(rec, l);
      entityId = this.sessions.createCashParsed(
        cashGameCreateSchema.parse({ ...input, parentSessionId: this.parentFor(l, input.date) }),
        { actor: 'import', source: 'import' },
      );
    } else {
      const input = this.entryInput(rec, l);
      entityId = this.sessions.createEntryParsed(
        tournamentEntryCreateSchema.parse({ ...input, parentSessionId: this.parentFor(l, input.date) }),
        { actor: 'import', source: 'import' },
      );
    }
    this.db
      .prepare(
        `INSERT INTO import_records (entity_type, entity_id, adapter_key, adapter_version, natural_key, import_file_id, original_json, latest_json, last_import_file_id, imported_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(entityType, entityId, def.adapterKey, ADAPTER_VERSION, key, fileId, json, json, fileId, now, now);
    return 'created';
  }

  /** Überträgt Importdaten auf einen vorhandenen Eintrag (ohne ihn als manuell bearbeitet zu markieren). */
  private applyToEntity(
    def: TemplateDef,
    rec: Rec,
    l: Lookup,
    entityId: number,
    opts: { manuallyEdited?: boolean } = {},
  ): void {
    if (def.key === 'cashgames') {
      const cur = this.sessions.getCash(entityId);
      const { date: _d, ...input } = this.cashInput(rec, l);
      this.sessions.updateCashParsed(
        entityId,
        cashGameUpdateSchema.parse({ ...input, parentSessionId: cur.parentSessionId, version: cur.version }),
        {
          actor: 'import',
          markEdited: false,
          ...opts,
        },
      );
    } else {
      const cur = this.sessions.getEntry(entityId);
      const { date: _d, ...input } = this.entryInput(rec, l);
      this.sessions.updateEntryParsed(
        entityId,
        tournamentEntryUpdateSchema.parse({
          ...input,
          parentSessionId: cur.parentSessionId,
          version: cur.version,
        }),
        {
          actor: 'import',
          markEdited: false,
          ...opts,
        },
      );
    }
  }

  private cashInput(rec: Rec, l: Lookup) {
    const { date } = parseDateTime(rec.date ?? '', 'Datum');
    const acc = this.account(l, rec.account ?? '');
    const movements: { kind: 'buyin' | 'cashout'; amountCents: number }[] = [];
    if (rec.buyin) movements.push({ kind: 'buyin', amountCents: parseAmount(rec.buyin, 'Buy-in') });
    if (rec.cashout) movements.push({ kind: 'cashout', amountCents: parseAmount(rec.cashout, 'Cashout') });
    const times = parseTimes(date, rec.start ?? '', rec.end ?? '', this.opts.timezone);
    return {
      date,
      accountId: acc.id,
      platformId: this.platform(l, rec.platform ?? '', acc.platformId),
      variantId: this.variant(l, rec.variant ?? ''),
      smallBlindCents: parseAmount(rec.sb ?? '', 'Small Blind'),
      bigBlindCents: parseAmount(rec.bb ?? '', 'Big Blind'),
      ...times,
      durationMinutes: rec.duration
        ? parseIntField(rec.duration, 'Dauer')
        : minutesBetween(times.startedAt, times.endedAt),
      handsCount: rec.hands ? parseIntField(rec.hands, 'Hände') : null,
      tableSize: rec.tableSize ? parseIntField(rec.tableSize, 'Tischgröße') : null,
      movements,
      feesChargedCents: rec.fee ? parseAmount(rec.fee, 'Gebühr') : 0,
      rakeAttributedCents: rec.rake ? parseAmount(rec.rake, 'Rake') : null,
      notes: rec.notes || null,
    };
  }

  private entryInput(rec: Rec, l: Lookup) {
    const { date } = parseDateTime(rec.date ?? '', 'Datum');
    const acc = this.account(l, rec.account ?? '');
    const fmt = l.formats.get(normalizeName(rec.format ?? ''));
    if (!fmt || fmt.category !== 'tournament')
      throw new RowError('UNKNOWN_FORMAT', `Format „${rec.format}“ unbekannt (MTT, SNG oder SPIN)`);
    const status = parseStatus(rec.status ?? '');
    const times = parseTimes(date, rec.start ?? '', rec.end ?? '', this.opts.timezone);
    return {
      date,
      accountId: acc.id,
      platformId: this.platform(l, rec.platform ?? '', acc.platformId),
      tournament: {
        name: rec.name ?? '',
        variantId: this.variant(l, rec.variant ?? ''),
        formatId: fmt.id,
        buyinCents: parseAmount(rec.buyin ?? '', 'Buy-in'),
        feeCents: rec.fee ? parseAmount(rec.fee, 'Gebühr') : 0,
        entrants: rec.entrants ? parseIntField(rec.entrants, 'Teilnehmer') : null,
        tableSize: normalizeName(rec.format ?? '') === 'spin' ? 3 : null,
        platformTournamentId: null,
      },
      status,
      ...times,
      durationMinutes: rec.duration
        ? parseIntField(rec.duration, 'Dauer')
        : minutesBetween(times.startedAt, times.endedAt),
      finishPosition: rec.position ? parseIntField(rec.position, 'Platz') : null,
      reentries: rec.reentries ? parseIntField(rec.reentries, 'Re-Entries') : 0,
      prizeCents: rec.prize ? parseAmount(rec.prize, 'Preisgeld') : 0,
      bountyCents: rec.bounty ? parseAmount(rec.bounty, 'Bounties') : 0,
      spinMultiplier: rec.multiplier ? Number(rec.multiplier.replace(',', '.')) || null : null,
      notes: rec.notes || null,
    };
  }

  private applyTransaction(
    def: TemplateDef,
    rec: Rec,
    l: Lookup,
    fileId: number,
    key: string,
    json: string,
    existing: { id: number; entity_id: number; latest_json: string } | undefined,
  ): 'created' | 'updated' | 'unchanged' {
    if (existing && existing.latest_json === json) return 'unchanged';
    const dt = parseDateTime(rec.date ?? '', 'Datum');
    const occurredAt = localIso(dt.date, dt.time ?? '12:00', this.opts.timezone);
    const acc = this.account(l, rec.account ?? '');
    const kind = parseKind(rec.kind ?? '');
    const raw = parseAmount(rec.amount ?? '', 'Betrag', { allowNegative: true });
    if (raw === 0) throw new RowError('INVALID_AMOUNT', 'Betrag darf nicht 0 sein');
    if (kind !== 'correction' && raw < 0)
      throw new RowError('INVALID_AMOUNT', 'Betrag positiv angeben (Vorzeichen ergibt sich aus der Art)');
    const amount =
      kind === 'correction' ? raw : ['withdrawal', 'rake', 'other_fee'].includes(kind) ? -raw : raw;
    const reason = kind === 'correction' ? rec.reason || null : null;
    if (kind === 'correction' && !reason)
      throw new RowError('REASON_REQUIRED', 'Korrekturen brauchen eine Begründung (Spalte „Grund“)');
    const now = this.opts.now();
    if (
      existing &&
      this.db.prepare('SELECT 1 FROM bankroll_transactions WHERE id = ?').get(existing.entity_id)
    ) {
      this.db
        .prepare(
          'UPDATE bankroll_transactions SET account_id = ?, occurred_at = ?, kind = ?, amount_cents = ?, description = ?, correction_reason = ?, updated_at = ? WHERE id = ?',
        )
        .run(acc.id, occurredAt, kind, amount, rec.description || null, reason, now, existing.entity_id);
      this.db
        .prepare(
          'UPDATE import_records SET latest_json = ?, last_import_file_id = ?, updated_at = ? WHERE id = ?',
        )
        .run(json, fileId, now, existing.id);
      writeAudit(this.db, {
        entityType: 'transaction',
        entityId: existing.entity_id,
        action: 'update',
        before: JSON.parse(existing.latest_json),
        after: rec,
        actor: 'import',
        at: now,
      });
      return 'updated';
    }
    if (existing) return 'unchanged';
    const id = Number(
      this.db
        .prepare(
          `INSERT INTO bankroll_transactions (account_id, occurred_at, kind, amount_cents, description, origin, correction_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'import', ?, ?, ?)`,
        )
        .run(acc.id, occurredAt, kind, amount, rec.description || null, reason, now, now).lastInsertRowid,
    );
    this.db
      .prepare(
        `INSERT INTO import_records (entity_type, entity_id, adapter_key, adapter_version, natural_key, import_file_id, original_json, latest_json, last_import_file_id, imported_at, updated_at)
         VALUES ('bankroll_transaction', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, def.adapterKey, ADAPTER_VERSION, key, fileId, json, json, fileId, now, now);
    writeAudit(this.db, {
      entityType: 'transaction',
      entityId: id,
      action: 'create',
      before: null,
      after: rec,
      actor: 'import',
      at: now,
    });
    return 'created';
  }

  // ------------------------------------------------------------ Abfragen

  private fileRow(id: number): FileRow {
    const r = this.db
      .prepare(
        `SELECT f.*, j.channel,
                (SELECT COUNT(*) FROM import_errors e WHERE e.import_file_id = f.id AND e.resolved_at IS NULL) AS open_errors
           FROM import_files f JOIN import_jobs j ON j.id = f.import_job_id WHERE f.id = ?`,
      )
      .get(id) as FileRow | undefined;
    if (!r) throw notFound('Importdatei');
    return r;
  }

  getFile(id: number): ImportFile {
    return toFile(this.fileRow(id));
  }

  listFiles(limit = 50, offset = 0): { items: ImportFile[]; total: number } {
    const rows = this.db
      .prepare(
        `SELECT f.*, j.channel,
                (SELECT COUNT(*) FROM import_errors e WHERE e.import_file_id = f.id AND e.resolved_at IS NULL) AS open_errors
           FROM import_files f JOIN import_jobs j ON j.id = f.import_job_id
          ORDER BY f.received_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as FileRow[];
    const total = (this.db.prepare('SELECT COUNT(*) AS n FROM import_files').get() as { n: number }).n;
    return { items: rows.map(toFile), total };
  }

  original(id: number): { path: string; name: string } {
    const f = this.fileRow(id);
    return { path: join(this.storeDir, f.stored_path), name: f.original_name };
  }

  listErrors(onlyOpen = true): ImportError[] {
    const rows = this.db
      .prepare(
        `SELECT e.*, f.original_name FROM import_errors e LEFT JOIN import_files f ON f.id = e.import_file_id
          ${onlyOpen ? 'WHERE e.resolved_at IS NULL' : ''} ORDER BY e.occurred_at DESC, e.id DESC LIMIT 500`,
      )
      .all() as {
      id: number;
      import_file_id: number | null;
      original_name: string | null;
      occurred_at: string;
      stage: string;
      code: string;
      message: string;
      details_json: string | null;
      retry_count: number;
      resolved_at: string | null;
      resolution: string | null;
    }[];
    return rows.map((r) => {
      const d = r.details_json ? (JSON.parse(r.details_json) as { row?: number; raw?: Rec }) : null;
      return {
        id: r.id,
        importFileId: r.import_file_id,
        fileName: r.original_name,
        occurredAt: r.occurred_at,
        stage: r.stage,
        code: r.code,
        message: r.message,
        row: d?.row ?? null,
        rawRow: d?.raw ?? null,
        retryCount: r.retry_count,
        resolvedAt: r.resolved_at,
        resolution: r.resolution,
      };
    });
  }

  ignoreError(id: number): void {
    const r = this.db
      .prepare(
        "UPDATE import_errors SET resolved_at = ?, resolution = 'ignored_by_user' WHERE id = ? AND resolved_at IS NULL",
      )
      .run(this.opts.now(), id);
    if (r.changes === 0) throw notFound('Offener Importfehler');
  }

  // ------------------------------------------------------------ Konflikte

  listConflicts(): ImportConflict[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, f.original_name FROM import_records r JOIN import_files f ON f.id = r.last_import_file_id
          WHERE r.conflict_status = 'pending_review' ORDER BY r.updated_at DESC`,
      )
      .all() as {
      id: number;
      entity_type: ImportConflict['entityType'];
      entity_id: number;
      natural_key: string;
      adapter_key: string;
      latest_json: string;
      imported_at: string;
      updated_at: string;
      original_name: string;
    }[];
    const accountNames = new Map(
      (this.db.prepare('SELECT id, name FROM bankroll_accounts').all() as { id: number; name: string }[]).map(
        (a) => [a.id, a.name],
      ),
    );
    return rows.flatMap((r) => {
      const def = TEMPLATES.find((t) => t.adapterKey === r.adapter_key)!;
      const headers = Object.fromEntries(def.columns.map((c) => [c.key, c.header]));
      let current: Rec;
      let parentSessionId: number | null = null;
      let label: string;
      try {
        if (r.entity_type === 'game_session') {
          const g = this.sessions.getCash(r.entity_id);
          current = cashToRow(g, accountNames.get(g.accountId) ?? '', this.opts.timezone);
          parentSessionId = g.parentSessionId;
          label = `Cashgame ${g.limitLabel} am ${current.date}`;
        } else {
          const e = this.sessions.getEntry(r.entity_id);
          current = entryToRow(e, accountNames.get(e.accountId) ?? '', this.opts.timezone);
          parentSessionId = e.parentSessionId;
          label = `${e.tournament.name} am ${current.date}`;
        }
      } catch {
        return [];
      }
      return [
        {
          id: r.id,
          entityType: r.entity_type,
          entityId: r.entity_id,
          parentSessionId,
          naturalKey: r.natural_key,
          fileName: r.original_name,
          importedAt: r.imported_at,
          updatedAt: r.updated_at,
          current,
          incoming: JSON.parse(r.latest_json) as Rec,
          headers,
          label,
        },
      ];
    });
  }

  resolveConflict(id: number, action: 'keep_manual' | 'accept_import'): void {
    const r = this.db
      .prepare("SELECT * FROM import_records WHERE id = ? AND conflict_status = 'pending_review'")
      .get(id) as { id: number; adapter_key: string; entity_id: number; latest_json: string } | undefined;
    if (!r) throw notFound('Offener Konflikt');
    const now = this.opts.now();
    if (action === 'keep_manual') {
      this.db
        .prepare("UPDATE import_records SET conflict_status = 'kept_manual', updated_at = ? WHERE id = ?")
        .run(now, id);
      return;
    }
    const def = TEMPLATES.find((t) => t.adapterKey === r.adapter_key)!;
    try {
      this.db.transaction(() => {
        this.applyToEntity(def, JSON.parse(r.latest_json) as Rec, this.lookup(), r.entity_id, {
          manuallyEdited: false,
        });
        this.db
          .prepare(
            "UPDATE import_records SET conflict_status = 'accepted_import', updated_at = ? WHERE id = ?",
          )
          .run(now, id);
      })();
    } catch (e) {
      if (e instanceof RowError) throw conflict(`Importstand kann nicht übernommen werden: ${e.message}`);
      throw e;
    }
  }
}

function toFile(r: FileRow): ImportFile {
  const stats = r.stats_json ? (JSON.parse(r.stats_json) as ImportStats & { message?: string }) : null;
  return {
    id: r.id,
    originalName: r.original_name,
    clientPath: r.client_path,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    detectedType: r.detected_type,
    adapterKey: r.adapter_key,
    status: r.status,
    channel: r.channel,
    receivedAt: r.received_at,
    processedAt: r.processed_at,
    stats: stats
      ? {
          rows: stats.rows,
          created: stats.created,
          updated: stats.updated,
          unchanged: stats.unchanged,
          conflicts: stats.conflicts,
          errors: stats.errors,
        }
      : null,
    openErrors: r.open_errors,
    message: stats?.message ?? null,
  };
}

function sanitizeName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'datei';
  // eslint-disable-next-line no-control-regex
  const clean = base
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 200);
  return clean || 'datei';
}

function safeExt(name: string): string {
  const ext = extname(name).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

function zodMessage(e: unknown): string | null {
  const issues = (e as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (!Array.isArray(issues)) return null;
  return issues.map((i) => i.message).join('; ');
}

export type ParsedCash = z.output<typeof cashGameCreateSchema>;
