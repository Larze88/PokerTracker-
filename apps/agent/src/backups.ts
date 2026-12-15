/**
 * Kopiert geprüfte Backups vom Server in einen lokalen Ordner (z. B. im OneDrive-Verzeichnis).
 * OneDrive synchronisiert den Ordner selbst – der Agent braucht keinen Cloud-Zugang.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentClient, RemoteBackup } from './client.js';
import type { AgentConfig } from './config.js';
import type { Logger } from './log.js';

const NAME = /^pokertracker-backup-(\d{4}-\d{2}-\d{2})_\d{6}(-[a-z0-9-]+)?\.tar\.gz$/;

export interface BackupSummary {
  at: string;
  copied: string[];
  deleted: string[];
  error: string | null;
}

export class BackupPuller {
  lastSummary: BackupSummary | null = null;

  constructor(
    private readonly config: AgentConfig,
    private readonly client: AgentClient,
    private readonly log: Logger,
  ) {}

  async pull(now = Date.now()): Promise<BackupSummary | null> {
    const folder = this.config.backupFolder;
    if (!folder) return null;
    const summary: BackupSummary = { at: new Date(now).toISOString(), copied: [], deleted: [], error: null };
    try {
      mkdirSync(folder, { recursive: true });
      const remote = await this.client.listBackups();
      const cutoff = new Date(now - this.config.backupRetentionDays * 86_400_000).toISOString().slice(0, 10);
      const newest = remote[0]?.fileName;
      for (const b of [...remote].reverse()) {
        const m = NAME.exec(b.fileName);
        if (!m) continue; // nur bekannte Dateinamen – nie beliebige Pfade schreiben
        if (m[1]! < cutoff && b.fileName !== newest) continue;
        const target = join(folder, b.fileName);
        if (!(existsSync(target) && statSync(target).size === b.sizeBytes)) {
          await this.client.downloadBackup(b, target);
          summary.copied.push(b.fileName);
          this.log.info(`Backup kopiert: ${target}`);
        }
        if (!b.pickedUpAt) await this.client.markPickedUp(b.fileName);
      }
      summary.deleted = this.retention(folder, remote, cutoff);
    } catch (err) {
      summary.error = err instanceof Error ? err.message : String(err);
      this.log.error(`Backup-Kopie fehlgeschlagen: ${summary.error}`);
    }
    this.lastSummary = summary;
    return summary;
  }

  /** Löscht im Zielordner nur eigene Backup-Dateien älter als die Frist; die neueste bleibt immer. */
  private retention(folder: string, remote: RemoteBackup[], cutoff: string): string[] {
    const local = readdirSync(folder)
      .map((f) => ({ f, m: NAME.exec(f) }))
      .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
      .sort((a, b) => a.f.localeCompare(b.f));
    const keep = new Set([local.at(-1)?.f, ...remote.slice(0, 1).map((r) => r.fileName)]);
    const deleted: string[] = [];
    for (const { f, m } of local) {
      if (m[1]! >= cutoff || keep.has(f)) continue;
      rmSync(join(folder, f), { force: true });
      deleted.push(f);
    }
    for (const f of readdirSync(folder))
      if (f.endsWith('.tar.gz.part')) rmSync(join(folder, f), { force: true });
    if (deleted.length) this.log.info(`Alte Backup-Kopien gelöscht: ${deleted.length}`);
    return deleted;
  }
}
