import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { currentSchemaVersion, loadMigrations, migrate } from '../src/db/migrate.js';
import { recoverFromSnapshotIfNeeded, snapshotPath } from '../src/db/snapshot-recovery.js';
import { LATEST_SCHEMA, MIGRATIONS_DIR, removeDir, tempDir } from './helpers.js';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach(removeDir));

describe('HA-Backup-Snapshot', () => {
  it('Snapshot-CLI erzeugt eine konsistente Kopie, die nach Verlust der DB übernommen wird', async () => {
    const dataDir = tempDir();
    dirs.push(dataDir);
    const dbFile = join(dataDir, 'db', 'poker.db');
    const db = openDatabase(dbFile);
    await migrate(db, loadMigrations(MIGRATIONS_DIR));
    db.prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('test', '42', 'x')").run();

    // Snapshot bei geöffneter Datenbank (wie im laufenden Betrieb)
    execFileSync(process.execPath, ['--import', 'tsx', 'src/cli/snapshot.ts'], {
      env: { ...process.env, POKER_DATA_DIR: dataDir },
      cwd: join(import.meta.dirname, '..'),
    });
    db.close();
    expect(existsSync(snapshotPath(dbFile))).toBe(true);

    // Simuliert HA-Restore: laufende DB-Dateien fehlen (backup_exclude)
    for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });
    expect(recoverFromSnapshotIfNeeded(dbFile)).toBe(true);

    const restored = openDatabase(dbFile);
    expect(currentSchemaVersion(restored)).toBe(LATEST_SCHEMA);
    expect(restored.prepare("SELECT value_json FROM app_settings WHERE key = 'test'").get()).toEqual({
      value_json: '42',
    });
    restored.close();
  });

  it('überschreibt niemals eine vorhandene Datenbank', async () => {
    const dataDir = tempDir();
    dirs.push(dataDir);
    const dbFile = join(dataDir, 'db', 'poker.db');
    openDatabase(dbFile).close();
    expect(recoverFromSnapshotIfNeeded(dbFile)).toBe(false);
  });
});
