/**
 * Backups (M12): tägliche, geprüfte Vollsicherung als tar.gz mit
 *   manifest.json        – Format, App-/Schema-Version, Prüfsummen aller Dateien
 *   db/poker.db          – konsistente Kopie der Datenbank, OHNE Zugangsdaten
 *   imports/originals/…  – unveränderte Originaldateien der Importe
 *
 * Nicht enthalten: Passwort-Hash, Anmeldesitzungen, Gerätetokens, Anmeldeversuche.
 * Wiederherstellung: Archiv prüfen → Sicherung des aktuellen Stands → Daten in einer einzigen
 * Transaktion ersetzen. Benutzerkonto, Gerätezugänge und Backup-Liste bleiben dabei erhalten.
 */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative } from 'node:path';
import Database from 'better-sqlite3';
import {
  backupSettingsSchema,
  type BackupInfo,
  type BackupOverview,
  type BackupSettings,
  type BackupTrigger,
  type RestoreResult,
} from '@poker/shared';
import { zonedMidnightUtc } from '@poker/shared/domain';
import type { Db } from '../../db/connection.js';
import { currentSchemaVersion, migrate, type MigrationFile } from '../../db/migrate.js';
import { badRequest, conflict, notFound, writeAudit } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';
import { extractTarGz, TarError, TarGzWriter } from './tar.js';

export const BACKUP_FORMAT = 'pokertracker-backup';
const FORMAT_VERSION = 1;
const FILE_RE = /^pokertracker-backup-\d{4}-\d{2}-\d{2}_\d{6}(-[a-z0-9-]+)?\.tar\.gz$/;
const DEFAULT_SETTINGS: BackupSettings = { dailyTime: '03:30', retentionDays: 30 };

/** Diese Tabellen gehören zum Gerät, nicht zu den Pokerdaten – sie werden weder gesichert noch ersetzt. */
const DEVICE_TABLES = new Set([
  'users',
  'auth_sessions',
  'login_attempts',
  'api_tokens',
  'schema_migrations',
  'backup_jobs',
  'app_settings',
]);

const FILE_LABEL: Record<BackupTrigger, string> = {
  scheduled: 'taeglich',
  manual: 'manuell',
  pre_restore: 'vor-wiederherstellung',
  pre_migration: 'vor-update',
  uploaded: 'hochgeladen',
};

export interface Manifest {
  format: string;
  formatVersion: number;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  trigger: BackupTrigger;
  timezone: string;
  files: { name: string; size: number; sha256: string }[];
}

export interface BackupServiceOptions {
  dataDir: string;
  backupDir: string;
  restoreDir: string;
  appVersion: string;
  timezone: string;
  migrations: MigrationFile[];
  now: () => string;
  logger: { info: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };
}

interface Row {
  id: number;
  trigger: BackupTrigger;
  status: BackupInfo['status'];
  started_at: string;
  finished_at: string | null;
  file_name: string | null;
  size_bytes: number | null;
  sha256: string | null;
  verified_at: string | null;
  picked_up_at: string | null;
  error_message: string | null;
}

const toDto = (r: Row): BackupInfo => ({
  id: r.id,
  trigger: r.trigger,
  status: r.status,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  fileName: r.file_name,
  sizeBytes: r.size_bytes,
  sha256: r.sha256,
  verifiedAt: r.verified_at,
  pickedUpAt: r.picked_up_at,
  errorMessage: r.error_message,
});

async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else if (e.isFile()) out.push(p);
  }
  return out.sort();
}

export class BackupService {
  private busy: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly tmpRoot: string;
  private readonly originalsDir: string;

  constructor(
    private readonly db: Db,
    private readonly opts: BackupServiceOptions,
  ) {
    this.tmpRoot = join(opts.dataDir, 'tmp');
    this.originalsDir = join(opts.dataDir, 'imports', 'originals');
  }

  // ---------------------------------------------------------------- Zeit
  private local(iso: string): { date: string; time: string; stamp: string } {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: this.opts.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(new Date(iso))
        .map((p) => [p.type, p.value]),
    );
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    return {
      date,
      time: `${parts.hour}:${parts.minute}`,
      stamp: `${date}_${parts.hour}${parts.minute}${parts.second}`,
    };
  }

  /** UTC-Zeitpunkt einer lokalen Uhrzeit an einem lokalen Datum (DST-sicher). */
  private localToUtc(date: string, hm: string): string {
    const [h, m] = hm.split(':').map(Number) as [number, number];
    let t = zonedMidnightUtc(date, this.opts.timezone) + (h * 60 + m) * 60_000;
    const actual = this.local(new Date(t).toISOString()).time.split(':').map(Number) as [number, number];
    t += (h * 60 + m - (actual[0] * 60 + actual[1])) * 60_000;
    return new Date(t).toISOString();
  }

  // ---------------------------------------------------------------- Einstellungen
  settings(): BackupSettings {
    const row = this.db.prepare("SELECT value_json FROM app_settings WHERE key = 'backup'").get() as
      { value_json: string } | undefined;
    if (!row) return DEFAULT_SETTINGS;
    const parsed = backupSettingsSchema.safeParse(JSON.parse(row.value_json));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  }

  setSettings(raw: unknown): BackupSettings {
    const input = parseInput(backupSettingsSchema, raw);
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('backup', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(input), this.opts.now());
    return input;
  }

  private lastRestore(): BackupOverview['lastRestore'] {
    const row = this.db.prepare("SELECT value_json FROM app_settings WHERE key = 'last_restore'").get() as
      { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as BackupOverview['lastRestore']) : null;
  }

  // ---------------------------------------------------------------- Liste
  overview(): BackupOverview {
    const items = (
      this.db
        .prepare(
          'SELECT * FROM backup_jobs WHERE deleted_at IS NULL ORDER BY started_at DESC, id DESC LIMIT 200',
        )
        .all() as Row[]
    ).map(toDto);
    return {
      items,
      settings: this.settings(),
      busy: this.busy !== null,
      nextRunAt: this.nextRunAt(),
      totalBytes: items.reduce((s, b) => s + (b.status === 'ok' ? (b.sizeBytes ?? 0) : 0), 0),
      restoreDirHint: this.opts.restoreDir,
      lastRestore: this.lastRestore(),
    };
  }

  /** Geprüfte, vorhandene Backups – für den Windows-Agenten (OneDrive-Kopie). */
  availableForPickup(): BackupInfo[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM backup_jobs WHERE status = 'ok' AND deleted_at IS NULL AND verified_at IS NOT NULL
            ORDER BY started_at DESC`,
        )
        .all() as Row[]
    )
      .map(toDto)
      .filter((b) => existsSync(join(this.opts.backupDir, b.fileName!)));
  }

  private byFile(fileName: string): Row {
    if (!FILE_RE.test(fileName)) throw notFound('Backup');
    const row = this.db
      .prepare("SELECT * FROM backup_jobs WHERE file_name = ? AND deleted_at IS NULL AND status = 'ok'")
      .get(fileName) as Row | undefined;
    if (!row || !existsSync(join(this.opts.backupDir, fileName))) throw notFound('Backup');
    return row;
  }

  filePath(fileName: string): { path: string; size: number } {
    this.byFile(fileName);
    const path = join(this.opts.backupDir, fileName);
    return { path, size: statSync(path).size };
  }

  markPickedUp(fileName: string): BackupInfo {
    const row = this.byFile(fileName);
    this.db.prepare('UPDATE backup_jobs SET picked_up_at = ? WHERE id = ?').run(this.opts.now(), row.id);
    return toDto({ ...row, picked_up_at: this.opts.now() });
  }

  delete(fileName: string): void {
    const row = this.byFile(fileName);
    rmSync(join(this.opts.backupDir, fileName), { force: true });
    this.db.prepare('UPDATE backup_jobs SET deleted_at = ? WHERE id = ?').run(this.opts.now(), row.id);
  }

  // ---------------------------------------------------------------- Sperre
  private async exclusive<T>(what: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw conflict(`Es läuft bereits: ${this.busy}. Bitte kurz warten.`);
    this.busy = what;
    try {
      return await fn();
    } finally {
      this.busy = null;
    }
  }

  /** Dateiname, der weder auf der Platte noch in der Backup-Liste vorkommt. */
  private uniqueName(base: string): string {
    const taken = (n: string) =>
      existsSync(join(this.opts.backupDir, n)) ||
      !!this.db.prepare('SELECT 1 FROM backup_jobs WHERE file_name = ? AND deleted_at IS NULL').get(n);
    let name = `${base}.tar.gz`;
    for (let i = 2; taken(name); i++) name = `${base}-${i}.tar.gz`;
    return name;
  }

  private tmpDir(label: string): string {
    const dir = join(this.tmpRoot, `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  // ---------------------------------------------------------------- Erstellen
  create(trigger: BackupTrigger = 'manual'): Promise<BackupInfo> {
    return this.exclusive('Sicherung', () => this.createUnlocked(trigger));
  }

  private async createUnlocked(trigger: BackupTrigger): Promise<BackupInfo> {
    const startedAt = this.opts.now();
    const id = Number(
      this.db
        .prepare("INSERT INTO backup_jobs (trigger, status, started_at) VALUES (?, 'running', ?)")
        .run(trigger, startedAt).lastInsertRowid,
    );
    const work = this.tmpDir('backup');
    mkdirSync(this.opts.backupDir, { recursive: true });
    const fileName = this.uniqueName(
      `pokertracker-backup-${this.local(startedAt).stamp}-${FILE_LABEL[trigger]}`,
    );
    const partFile = join(this.opts.backupDir, `${fileName}.part`);
    let writer: TarGzWriter | null = null;
    try {
      // 1. Konsistente Kopie der laufenden Datenbank, danach Zugangsdaten entfernen
      const dbCopy = join(work, 'poker.db');
      await this.db.backup(dbCopy);
      const copy = new Database(dbCopy);
      try {
        copy.pragma('journal_mode = DELETE');
        copy.exec(`DELETE FROM auth_sessions; DELETE FROM login_attempts; DELETE FROM api_tokens;
                   UPDATE users SET password_hash = '';`);
        copy.exec('VACUUM'); // gelöschte Daten auch physisch entfernen
      } finally {
        copy.close();
      }

      // 2. Manifest mit Prüfsummen
      const originals = walkFiles(this.originalsDir);
      const files: Manifest['files'] = [
        { name: 'db/poker.db', size: statSync(dbCopy).size, sha256: await sha256File(dbCopy) },
      ];
      for (const p of originals) {
        const name = `imports/originals/${relative(this.originalsDir, p).split('\\').join('/')}`;
        files.push({ name, size: statSync(p).size, sha256: await sha256File(p) });
      }
      const manifest: Manifest = {
        format: BACKUP_FORMAT,
        formatVersion: FORMAT_VERSION,
        appVersion: this.opts.appVersion,
        schemaVersion: currentSchemaVersion(this.db),
        createdAt: startedAt,
        trigger,
        timezone: this.opts.timezone,
        files,
      };

      // 3. Archiv schreiben
      writer = new TarGzWriter(partFile);
      await writer.addBuffer('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
      await writer.addFile('db/poker.db', dbCopy);
      for (let i = 0; i < originals.length; i++) await writer.addFile(files[i + 1]!.name, originals[i]!);
      await writer.finish();
      writer = null;

      // 4. Prüfen: vollständig entpacken und alles gegen das Manifest abgleichen
      const verifyDir = this.tmpDir('verify');
      try {
        await this.verifyArchive(partFile, verifyDir);
      } finally {
        rmSync(verifyDir, { recursive: true, force: true });
      }

      const finalPath = join(this.opts.backupDir, fileName);
      renameSync(partFile, finalPath);
      const size = statSync(finalPath).size;
      const sha = await sha256File(finalPath);
      const now = this.opts.now();
      this.db
        .prepare(
          `UPDATE backup_jobs SET status = 'ok', finished_at = ?, file_name = ?, size_bytes = ?, sha256 = ?, verified_at = ?
            WHERE id = ?`,
        )
        .run(now, fileName, size, sha, now, id);
      this.opts.logger.info(`Backup erstellt und geprüft: ${fileName} (${Math.round(size / 1024)} KB)`);
      this.applyRetention();
      return toDto(this.db.prepare('SELECT * FROM backup_jobs WHERE id = ?').get(id) as Row);
    } catch (err) {
      writer?.abort();
      rmSync(partFile, { force: true });
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare("UPDATE backup_jobs SET status = 'failed', finished_at = ?, error_message = ? WHERE id = ?")
        .run(this.opts.now(), msg.slice(0, 1000), id);
      this.opts.logger.error(`Backup fehlgeschlagen: ${msg}`);
      throw err;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /** Entpackt ein Archiv nach `dir` und prüft es vollständig. Gibt das Manifest zurück. */
  private async verifyArchive(archive: string, dir: string): Promise<Manifest> {
    const entries = await extractTarGz(archive, dir);
    if (!entries.some((e) => e.name === 'manifest.json'))
      throw badRequest('Die Datei ist kein Poker-Tracker-Backup (manifest.json fehlt).');
    let manifest: Manifest;
    try {
      manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
    } catch {
      throw badRequest('manifest.json im Backup ist beschädigt.');
    }
    if (manifest.format !== BACKUP_FORMAT || !Array.isArray(manifest.files))
      throw badRequest('Die Datei ist kein Poker-Tracker-Backup.');
    if (manifest.formatVersion > FORMAT_VERSION)
      throw badRequest(
        'Das Backup stammt von einer neueren App-Version. Bitte zuerst die App aktualisieren.',
      );
    const byName = new Map(entries.map((e) => [e.name, e]));
    if (byName.size !== manifest.files.length + 1)
      throw badRequest('Backup unvollständig: Dateien fehlen oder sind zusätzlich enthalten.');
    for (const f of manifest.files) {
      const e = byName.get(f.name);
      if (!e) throw badRequest(`Backup unvollständig: ${f.name} fehlt.`);
      if (e.size !== f.size || e.sha256 !== f.sha256)
        throw badRequest(`Backup beschädigt: Prüfsumme von ${f.name} stimmt nicht.`);
    }
    if (!byName.has('db/poker.db')) throw badRequest('Backup enthält keine Datenbank.');
    const check = new Database(join(dir, 'db', 'poker.db'), { readonly: true });
    try {
      const ok = check.pragma('integrity_check', { simple: true });
      if (ok !== 'ok') throw badRequest(`Datenbank im Backup ist beschädigt (${String(ok)}).`);
      const v = currentSchemaVersion(check);
      if (v !== manifest.schemaVersion) throw badRequest('Schema-Version im Backup ist widersprüchlich.');
    } finally {
      check.close();
    }
    return manifest;
  }

  // ---------------------------------------------------------------- Aufbewahrung
  /** Löscht Backups älter als die Aufbewahrungsfrist – das neueste geprüfte bleibt immer erhalten. */
  applyRetention(): number {
    const { retentionDays } = this.settings();
    const cutoff = new Date(Date.parse(this.opts.now()) - retentionDays * 86_400_000).toISOString();
    const newest = this.db
      .prepare(
        "SELECT id FROM backup_jobs WHERE status = 'ok' AND verified_at IS NOT NULL AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1",
      )
      .get() as { id: number } | undefined;
    const old = this.db
      .prepare(
        "SELECT id, file_name FROM backup_jobs WHERE status = 'ok' AND deleted_at IS NULL AND started_at < ? AND id <> ?",
      )
      .all(cutoff, newest?.id ?? -1) as { id: number; file_name: string }[];
    for (const r of old) {
      rmSync(join(this.opts.backupDir, r.file_name), { force: true });
      this.db.prepare('UPDATE backup_jobs SET deleted_at = ? WHERE id = ?').run(this.opts.now(), r.id);
    }
    // Fehlgeschlagene Läufe nur als Protokoll behalten, nicht ewig
    this.db.prepare("DELETE FROM backup_jobs WHERE status = 'failed' AND started_at < ?").run(cutoff);
    // Sicherungen vor Datenbank-Updates (Migration) ebenfalls nach Frist entfernen
    if (existsSync(this.opts.backupDir)) {
      for (const f of readdirSync(this.opts.backupDir)) {
        if (!/^pre-migration-.*\.db$/.test(f)) continue;
        const p = join(this.opts.backupDir, f);
        if (statSync(p).mtime.toISOString() < cutoff) rmSync(p, { force: true });
      }
    }
    if (old.length) this.opts.logger.info(`Aufbewahrung: ${old.length} alte Backups gelöscht.`);
    return old.length;
  }

  // ---------------------------------------------------------------- Zeitplan
  nextRunAt(): string | null {
    const { dailyTime } = this.settings();
    const now = this.opts.now();
    const today = this.local(now).date;
    if (!this.hasDailyBackupOn(today)) {
      const at = this.localToUtc(today, dailyTime);
      return at > now ? at : now;
    }
    const tomorrow = new Date(zonedMidnightUtc(today, this.opts.timezone) + 36 * 3_600_000).toISOString();
    return this.localToUtc(this.local(tomorrow).date, dailyTime);
  }

  /** Eine manuelle Sicherung am selben Tag ersetzt die automatische. */
  private hasDailyBackupOn(localDay: string): boolean {
    const from = new Date(zonedMidnightUtc(localDay, this.opts.timezone)).toISOString();
    return !!this.db
      .prepare(
        "SELECT 1 FROM backup_jobs WHERE trigger IN ('scheduled','manual') AND status = 'ok' AND started_at >= ? LIMIT 1",
      )
      .get(from);
  }

  /**
   * Prüft, ob die tägliche Sicherung fällig ist (auch nachholend, wenn der Pi zur geplanten Zeit aus war).
   * Nach einem Fehlschlag wird frühestens nach einer Stunde erneut versucht.
   */
  async tick(): Promise<BackupInfo | null> {
    if (this.busy) return null;
    const now = this.opts.now();
    const { date, time } = this.local(now);
    if (time < this.settings().dailyTime || this.hasDailyBackupOn(date)) return null;
    const recentFail = this.db
      .prepare(
        "SELECT 1 FROM backup_jobs WHERE trigger = 'scheduled' AND status = 'failed' AND started_at > ?",
      )
      .get(new Date(Date.parse(now) - 3_600_000).toISOString());
    if (recentFail) return null;
    try {
      return await this.create('scheduled');
    } catch {
      return null; // bereits protokolliert und in backup_jobs vermerkt
    }
  }

  /** Startet Zeitplan und Notfall-Wiederherstellung (nur im echten Betrieb, nicht in Tests). */
  start(): void {
    rmSync(this.tmpRoot, { recursive: true, force: true });
    // Abgebrochene Läufe (z. B. Stromausfall) als fehlgeschlagen markieren
    this.db
      .prepare(
        "UPDATE backup_jobs SET status = 'failed', finished_at = ?, error_message = 'Abgebrochen (Neustart)' WHERE status = 'running'",
      )
      .run(this.opts.now());
    for (const f of existsSync(this.opts.backupDir) ? readdirSync(this.opts.backupDir) : [])
      if (f.endsWith('.part') || f.endsWith('.upload')) rmSync(join(this.opts.backupDir, f), { force: true });
    const run = () => {
      void this.tick();
    };
    setTimeout(() => {
      void this.restoreFromDropFolder().finally(run);
    }, 30_000).unref();
    this.timer = setInterval(run, 5 * 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---------------------------------------------------------------- Hochladen
  /**
   * Übernimmt eine hochgeladene Backup-Datei nach vollständiger Prüfung in die Backup-Liste.
   * Die Wiederherstellung ist ein eigener, ausdrücklich zu bestätigender Schritt.
   */
  importUploaded(tempFile: string): Promise<BackupInfo> {
    return this.exclusive('Prüfung eines hochgeladenen Backups', async () => {
      const dir = this.tmpDir('upload');
      try {
        let manifest: Manifest;
        try {
          manifest = await this.verifyArchive(tempFile, dir);
        } catch (err) {
          if (err instanceof TarError) throw badRequest(err.message);
          throw err;
        }
        const sha = await sha256File(tempFile);
        const existing = this.db
          .prepare("SELECT * FROM backup_jobs WHERE sha256 = ? AND status = 'ok' AND deleted_at IS NULL")
          .get(sha) as Row | undefined;
        if (existing && existsSync(join(this.opts.backupDir, existing.file_name!))) {
          rmSync(tempFile, { force: true });
          return toDto(existing);
        }
        const fileName = this.uniqueName(
          `pokertracker-backup-${this.local(manifest.createdAt).stamp}-${FILE_LABEL.uploaded}`,
        );
        mkdirSync(this.opts.backupDir, { recursive: true });
        renameSync(tempFile, join(this.opts.backupDir, fileName));
        const now = this.opts.now();
        const id = Number(
          this.db
            .prepare(
              `INSERT INTO backup_jobs (trigger, status, started_at, finished_at, file_name, size_bytes, sha256, verified_at)
               VALUES ('uploaded', 'ok', ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              manifest.createdAt,
              now,
              fileName,
              statSync(join(this.opts.backupDir, fileName)).size,
              sha,
              now,
            ).lastInsertRowid,
        );
        return toDto(this.db.prepare('SELECT * FROM backup_jobs WHERE id = ?').get(id) as Row);
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(tempFile, { force: true });
      }
    });
  }

  // ---------------------------------------------------------------- Wiederherstellen
  restore(fileName: string, source = 'Backup-Liste'): Promise<RestoreResult> {
    this.byFile(fileName);
    return this.exclusive('Wiederherstellung', () => this.restoreUnlocked(fileName, source));
  }

  private async restoreUnlocked(fileName: string, source: string): Promise<RestoreResult> {
    const archive = join(this.opts.backupDir, fileName);
    const staging = this.tmpDir('restore');
    try {
      // 1. Archiv vollständig prüfen und Datenbank auf den aktuellen Schema-Stand bringen
      let manifest: Manifest;
      try {
        manifest = await this.verifyArchive(archive, staging);
      } catch (err) {
        if (err instanceof TarError) throw badRequest(err.message);
        throw err;
      }
      const current = currentSchemaVersion(this.db);
      if (manifest.schemaVersion > current)
        throw badRequest(
          'Das Backup stammt von einer neueren App-Version. Bitte zuerst die App aktualisieren.',
        );
      const stagedDb = join(staging, 'db', 'poker.db');
      const staged = new Database(stagedDb);
      try {
        await migrate(staged, this.opts.migrations);
      } finally {
        staged.close();
      }

      // 2. Erst den aktuellen Stand sichern – ohne diese Sicherung keine Wiederherstellung
      const pre = await this.createUnlocked('pre_restore');

      // 3. Pokerdaten in einer Transaktion ersetzen (Gerätedaten bleiben)
      this.replaceData(stagedDb);

      // 4. Originaldateien der Importe austauschen
      const stagedOriginals = join(staging, 'imports', 'originals');
      const old = `${this.originalsDir}.alt-${Date.now()}`;
      if (existsSync(this.originalsDir)) renameSync(this.originalsDir, old);
      mkdirSync(join(this.opts.dataDir, 'imports'), { recursive: true });
      if (existsSync(stagedOriginals)) renameSync(stagedOriginals, this.originalsDir);
      else mkdirSync(this.originalsDir, { recursive: true });
      const originals = walkFiles(this.originalsDir);
      for (const p of originals) chmodSync(p, 0o444);
      rmSync(old, { recursive: true, force: true });

      const now = this.opts.now();
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('last_restore', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        )
        .run(
          JSON.stringify({ at: now, source: `${source}: ${fileName}`, backupCreatedAt: manifest.createdAt }),
          now,
        );
      writeAudit(this.db, {
        entityType: 'backup',
        entityId: 0,
        action: 'restore',
        before: null,
        after: { fileName, backupCreatedAt: manifest.createdAt, preRestoreBackup: pre.fileName },
        actor: 'user',
        reason: source,
        at: now,
      });
      this.opts.logger.warn(
        `Daten aus Backup ${fileName} wiederhergestellt (vorher gesichert: ${pre.fileName}).`,
      );
      return {
        restoredFrom: fileName,
        backupCreatedAt: manifest.createdAt,
        preRestoreBackup: pre.fileName!,
        schemaVersionBefore: manifest.schemaVersion,
        importOriginals: originals.length,
      };
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  private replaceData(stagedDb: string): void {
    const db = this.db;
    const tables = (
      db
        .prepare(
          "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as { name: string }[]
    )
      .map((r) => r.name)
      .filter((t) => !DEVICE_TABLES.has(t));
    db.pragma('foreign_keys = OFF');
    db.prepare('ATTACH DATABASE ? AS r').run(stagedDb);
    try {
      db.transaction(() => {
        const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
        for (const t of tables) {
          const cols = (db.prepare(`PRAGMA main.table_info(${q(t)})`).all() as { name: string }[])
            .map((c) => q(c.name))
            .join(', ');
          db.exec(`DELETE FROM main.${q(t)}`);
          db.exec(`INSERT INTO main.${q(t)} (${cols}) SELECT ${cols} FROM r.${q(t)}`);
        }
        const hasSeq = (schema: string) =>
          !!db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE name = 'sqlite_sequence'`).get();
        if (hasSeq('main') && hasSeq('r')) {
          const list = tables.map(() => '?').join(',');
          db.prepare(`DELETE FROM main.sqlite_sequence WHERE name IN (${list})`).run(...tables);
          db.prepare(
            `INSERT INTO main.sqlite_sequence SELECT * FROM r.sqlite_sequence WHERE name IN (${list})`,
          ).run(...tables);
        }
        const fk = db.prepare('PRAGMA main.foreign_key_check').all();
        if (fk.length)
          throw badRequest('Backup-Daten sind widersprüchlich (Fremdschlüssel). Nichts wurde geändert.');
      })();
    } finally {
      db.prepare('DETACH DATABASE r').run();
      db.pragma('foreign_keys = ON');
    }
  }

  // ---------------------------------------------------------------- Notfall
  /**
   * Notfall-Wiederherstellung ohne Weboberfläche: Liegt beim Start eine *.tar.gz im Ordner
   * `restore`, wird sie geprüft und eingespielt. Danach wird sie umbenannt, damit sie nicht
   * erneut eingespielt wird.
   */
  async restoreFromDropFolder(): Promise<RestoreResult | null> {
    const dir = this.opts.restoreDir;
    if (!existsSync(dir)) return null;
    const candidates = readdirSync(dir)
      .filter((f) => f.endsWith('.tar.gz'))
      .sort();
    const file = candidates.at(-1);
    if (!file) return null;
    const src = join(dir, file);
    const stamp = this.local(this.opts.now()).stamp;
    try {
      const tmp = join(this.opts.backupDir, `${basename(file)}.${Date.now()}.upload`);
      mkdirSync(this.opts.backupDir, { recursive: true });
      copyFileSync(src, tmp);
      const info = await this.importUploaded(tmp);
      const result = await this.restore(info.fileName!, 'Notfall-Wiederherstellung');
      renameSync(src, `${src}.erledigt-${stamp}`);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.opts.logger.error(`Notfall-Wiederherstellung aus ${file} fehlgeschlagen: ${msg}`);
      renameSync(src, `${src}.fehler-${stamp}`);
      writeFileSync(`${src}.fehler-${stamp}.txt`, `Wiederherstellung fehlgeschlagen: ${msg}\n`);
      return null;
    }
  }
}
