/**
 * Erstellt einen konsistenten Snapshot der Datenbank für Home-Assistant-Backups.
 * Wird vom Supervisor vor jedem HA-Backup aufgerufen (config.yaml: backup_pre).
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { loadConfig } from '../config.js';
import { snapshotPath } from '../db/snapshot-recovery.js';

async function run(): Promise<void> {
  const config = loadConfig();
  if (!existsSync(config.dbFile)) {
    console.log('Keine Datenbank vorhanden – nichts zu sichern.');
    return;
  }
  const target = snapshotPath(config.dbFile);
  mkdirSync(dirname(target), { recursive: true });
  const db = new Database(config.dbFile, { fileMustExist: true });
  try {
    db.pragma('busy_timeout = 10000');
    await db.backup(`${target}.tmp`);
  } finally {
    db.close();
  }
  const check = new Database(`${target}.tmp`, { readonly: true });
  const result = check.pragma('integrity_check', { simple: true });
  check.close();
  if (result !== 'ok') throw new Error(`Integritätsprüfung des Snapshots fehlgeschlagen: ${String(result)}`);
  renameSync(`${target}.tmp`, target);
  console.log(`Snapshot erstellt: ${target}`);
}

run().catch((err) => {
  console.error('Snapshot fehlgeschlagen:', err instanceof Error ? err.message : err);
  process.exit(1);
});
