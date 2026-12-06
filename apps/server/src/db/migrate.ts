import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './connection.js';
import { nowIso, fileTimestamp } from '../lib/time.js';

export interface MigrationFile {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationResult {
  applied: number[];
  schemaVersion: number;
  backupFile: string | null;
}

const FILE_PATTERN = /^(\d{3,})_([a-z0-9_]+)\.sql$/;

export function loadMigrations(dir: string): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const migrations: MigrationFile[] = [];
  for (const file of files) {
    const match = FILE_PATTERN.exec(file);
    if (!match) throw new Error(`Ungültiger Migrationsdateiname: ${file} (erwartet: 001_name.sql)`);
    const sql = readFileSync(join(dir, file), 'utf8');
    migrations.push({
      version: Number(match[1]),
      name: match[2]!,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    });
  }
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(
        `Migrationen müssen lückenlos nummeriert sein; erwartet ${i + 1}, gefunden ${m.version}`,
      );
    }
  });
  return migrations;
}

export function currentSchemaVersion(db: Db): number {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!exists) return 0;
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
  return row.v ?? 0;
}

/**
 * Wendet ausstehende Migrationen an.
 * - Bereits angewendete Migrationen dürfen sich nicht verändern (Prüfsumme) → sonst Abbruch.
 * - Vor dem Migrieren einer bestehenden Datenbank wird eine Sicherungskopie erstellt.
 * - Jede Migration läuft in einer eigenen Transaktion.
 */
export async function migrate(
  db: Db,
  migrations: MigrationFile[],
  options: { backupDir?: string } = {},
): Promise<MigrationResult> {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const applied = db
    .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
    .all() as {
    version: number;
    name: string;
    checksum: string;
  }[];

  for (const row of applied) {
    const file = migrations.find((m) => m.version === row.version);
    if (!file) {
      throw new Error(
        `Datenbank hat Schema-Version ${row.version} (${row.name}), die diese App-Version nicht kennt. ` +
          'Bitte eine neuere App-Version installieren.',
      );
    }
    if (file.checksum !== row.checksum) {
      throw new Error(
        `Migration ${row.version}_${row.name} wurde nach dem Anwenden verändert (Prüfsumme weicht ab). Start abgebrochen.`,
      );
    }
  }

  const pending = migrations.filter((m) => !applied.some((a) => a.version === m.version));
  let backupFile: string | null = null;

  if (pending.length > 0 && applied.length > 0 && options.backupDir) {
    mkdirSync(options.backupDir, { recursive: true });
    const target = join(options.backupDir, `pre-migration-v${applied.length}-${fileTimestamp()}.db`);
    await db.backup(`${target}.tmp`);
    renameSync(`${target}.tmp`, target);
    backupFile = target;
  }

  const insert = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
  );
  for (const m of pending) {
    db.transaction(() => {
      db.exec(m.sql);
      insert.run(m.version, m.name, m.checksum, nowIso());
    })();
  }

  const fk = db.prepare('PRAGMA foreign_key_check').all();
  if (fk.length > 0)
    throw new Error(`Fremdschlüsselprüfung nach Migration fehlgeschlagen: ${JSON.stringify(fk)}`);

  return { applied: pending.map((m) => m.version), schemaVersion: currentSchemaVersion(db), backupFile };
}
