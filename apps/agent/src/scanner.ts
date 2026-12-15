/**
 * Überwacht Ordner per Abfrage (robuster als Dateisystem-Ereignisse, auch bei OneDrive- und
 * Netzwerkordnern). Dateien werden ausschließlich gelesen. Eine Datei wird erst übertragen,
 * wenn Größe und Änderungszeit `stableSeconds` lang unverändert sind – solange ein Pokerprogramm
 * noch hineinschreibt, passiert nichts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { ApiError, type AgentClient } from './client.js';
import { MAX_FILE_BYTES, type AgentConfig } from './config.js';
import type { Logger } from './log.js';
import type { AgentState, FileState } from './state.js';

export interface ScanSummary {
  at: string;
  files: number;
  uploaded: number;
  duplicates: number;
  waiting: number;
  failed: number;
  folderErrors: string[];
}

const IGNORE = (name: string) =>
  name.startsWith('~$') || name.startsWith('.') || name.endsWith('.part') || name.endsWith('.tmp');

function listFiles(dir: string, recursive: boolean, exts: string[], out: string[], depth = 0): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (recursive && depth < 20) {
        try {
          listFiles(p, recursive, exts, out, depth + 1);
        } catch {
          /* Ordner ohne Leserecht überspringen */
        }
      }
    } else if (e.isFile() && exts.includes(extname(e.name).toLowerCase())) out.push(p);
  }
}

export class Scanner {
  lastSummary: ScanSummary | null = null;

  constructor(
    private readonly config: AgentConfig,
    private readonly state: AgentState,
    private readonly client: AgentClient,
    private readonly log: Logger,
    private readonly persist: () => void,
  ) {}

  async scan(now = Date.now()): Promise<ScanSummary> {
    const summary: ScanSummary = {
      at: new Date(now).toISOString(),
      files: 0,
      uploaded: 0,
      duplicates: 0,
      waiting: 0,
      failed: 0,
      folderErrors: [],
    };
    const firstRun = this.state.firstRunAt === null;
    const seen = new Set<string>();

    for (const folder of this.config.watchFolders) {
      if (!existsSync(folder.path)) {
        summary.folderErrors.push(`Ordner nicht gefunden: ${folder.path}`);
        continue;
      }
      const files: string[] = [];
      try {
        listFiles(folder.path, folder.recursive, folder.extensions, files);
      } catch (err) {
        summary.folderErrors.push(`${folder.path}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      for (const path of files) {
        seen.add(path);
        summary.files++;
        let st;
        try {
          st = statSync(path);
        } catch {
          continue; // gerade gelöscht
        }
        const prev = this.state.files[path];
        if (!prev || prev.size !== st.size || prev.mtimeMs !== st.mtimeMs) {
          const next: FileState = { size: st.size, mtimeMs: st.mtimeMs, stableSince: now };
          if (prev?.uploadedSha) {
            next.uploadedSha = prev.uploadedSha;
            if (prev.uploadedAt) next.uploadedAt = prev.uploadedAt;
          }
          if (firstRun && !this.config.uploadExistingFiles)
            next.skipped = 'war beim Einrichten schon vorhanden';
          this.state.files[path] = next;
          if (!next.skipped) summary.waiting++;
          continue;
        }
        if (prev.skipped) continue;
        if (prev.done) continue;
        if (now - prev.stableSince < this.config.stableSeconds * 1000) {
          summary.waiting++;
          continue;
        }
        if (prev.nextAttemptAt && prev.nextAttemptAt > now) {
          summary.failed++;
          continue;
        }
        await this.transfer(path, prev, summary, now);
      }
    }

    for (const p of Object.keys(this.state.files)) if (!seen.has(p)) delete this.state.files[p];
    if (firstRun) this.state.firstRunAt = new Date(now).toISOString();
    this.persist();
    this.lastSummary = summary;
    if (summary.uploaded || summary.failed || summary.folderErrors.length)
      this.log.info(
        `Durchlauf: ${summary.uploaded} übertragen, ${summary.duplicates} bereits vorhanden, ${summary.waiting} warten, ${summary.failed} mit Fehler`,
      );
    return summary;
  }

  private async transfer(path: string, fs: FileState, summary: ScanSummary, now: number): Promise<void> {
    if (fs.size > MAX_FILE_BYTES) {
      fs.skipped = 'größer als 50 MB';
      this.log.warn(`Übersprungen (größer als 50 MB): ${path}`);
      return;
    }
    let data: Buffer;
    try {
      data = readFileSync(path);
    } catch (err) {
      // z. B. vom Pokerprogramm exklusiv geöffnet – später erneut
      this.fail(fs, `Datei nicht lesbar: ${err instanceof Error ? err.message : String(err)}`, now, true);
      summary.failed++;
      return;
    }
    const sha = createHash('sha256').update(data).digest('hex');
    const done = () => {
      fs.done = true;
      fs.uploadedSha = sha;
      fs.uploadedAt = new Date(now).toISOString();
      delete fs.attempts;
      delete fs.nextAttemptAt;
      delete fs.lastError;
      this.state.uploadedHashes[sha] = fs.uploadedAt;
    };
    if (fs.uploadedSha === sha || this.state.uploadedHashes[sha]) {
      done();
      summary.duplicates++;
      return;
    }
    try {
      const r = await this.client.upload(data, basename(path), path);
      done();
      if (r.duplicate) summary.duplicates++;
      else {
        summary.uploaded++;
        this.log.info(`Übertragen: ${path} → ${r.file.status}`);
      }
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, String(err));
      // 401/403: Zugang prüfen – trotzdem später erneut versuchen, damit nach Korrektur nichts fehlt
      const retry = e.retryable || e.status === 401 || e.status === 403;
      this.fail(fs, e.message, now, retry);
      if (!retry) fs.skipped = e.message;
      summary.failed++;
      this.log.error(`Übertragung fehlgeschlagen (${path}): ${e.message}`);
    }
  }

  private fail(fs: FileState, msg: string, now: number, retry: boolean): void {
    fs.attempts = (fs.attempts ?? 0) + 1;
    fs.lastError = msg;
    if (retry) fs.nextAttemptAt = now + Math.min(30_000 * 2 ** (fs.attempts - 1), 3_600_000);
  }

  pending(): { path: string; lastError?: string; attempts?: number; nextAttemptAt?: number }[] {
    return Object.entries(this.state.files)
      .filter(([, f]) => !f.skipped && !f.done)
      .map(([path, f]) => ({
        path,
        ...(f.lastError ? { lastError: f.lastError } : {}),
        ...(f.attempts ? { attempts: f.attempts } : {}),
        ...(f.nextAttemptAt ? { nextAttemptAt: f.nextAttemptAt } : {}),
      }));
  }
}
