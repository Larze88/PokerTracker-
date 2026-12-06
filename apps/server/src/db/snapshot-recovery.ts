import { copyFileSync, existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function snapshotPath(dbFile: string): string {
  return join(dirname(dbFile), 'snapshot', 'poker.db');
}

/**
 * Nach dem Wiederherstellen eines Home-Assistant-Backups fehlt die laufende Datenbankdatei
 * (sie ist per backup_exclude ausgeschlossen), es existiert aber der konsistente Snapshot.
 * Dann wird der Snapshot als Datenbank übernommen. Gibt true zurück, wenn das passiert ist.
 */
export function recoverFromSnapshotIfNeeded(dbFile: string): boolean {
  if (existsSync(dbFile)) return false;
  const snapshot = snapshotPath(dbFile);
  if (!existsSync(snapshot)) return false;
  copyFileSync(snapshot, `${dbFile}.tmp`);
  renameSync(`${dbFile}.tmp`, dbFile);
  return true;
}
