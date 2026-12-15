/** Persistenter Zustand: welche Dateien wurden mit welchem Inhalt bereits übertragen. */
import { existsSync, readFileSync } from 'node:fs';
import { writeJsonAtomic } from './config.js';

export interface FileState {
  size: number;
  mtimeMs: number;
  /** Zeitpunkt, seit dem Größe/Änderungszeit unverändert sind */
  stableSince: number;
  /** Der aktuelle Stand (Größe/Änderungszeit) ist übertragen */
  done?: boolean;
  /** Hash des zuletzt erfolgreich übertragenen Inhalts */
  uploadedSha?: string;
  uploadedAt?: string;
  attempts?: number;
  nextAttemptAt?: number;
  lastError?: string;
  /** Endgültig nicht übertragbar (z. B. zu groß) für genau diesen Stand */
  skipped?: string;
}

export interface AgentState {
  version: 1;
  files: Record<string, FileState>;
  /** Alle jemals übertragenen Inhalte (gleiche Datei in zwei Ordnern wird nur einmal gesendet) */
  uploadedHashes: Record<string, string>;
  firstRunAt: string | null;
}

export function loadState(file: string): AgentState {
  if (!existsSync(file)) return { version: 1, files: {}, uploadedHashes: {}, firstRunAt: null };
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as AgentState;
    return {
      version: 1,
      files: s.files ?? {},
      uploadedHashes: s.uploadedHashes ?? {},
      firstRunAt: s.firstRunAt ?? null,
    };
  } catch {
    return { version: 1, files: {}, uploadedHashes: {}, firstRunAt: null };
  }
}

export function saveState(file: string, s: AgentState): void {
  writeJsonAtomic(file, s);
}
