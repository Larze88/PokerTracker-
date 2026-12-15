import type { Db } from '../db/connection.js';
import { HttpError } from './errors.js';

export type AuditAction = 'create' | 'update' | 'delete' | 'restore';
export type Actor = 'user' | 'import' | 'system';

/** Feldweise Differenz zweier Datensätze (nur geänderte Felder). */
export function diffObjects(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Record<string, { from: unknown; to: unknown }> {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of keys) {
    if (k === 'updated_at' || k === 'version' || k === 'created_at') continue;
    const a = before?.[k] ?? null;
    const b = after?.[k] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a, to: b };
  }
  return out;
}

/** Schreibt einen Eintrag ins Änderungsprotokoll (nur wenn sich etwas geändert hat). */
export function writeAudit(
  db: Db,
  entry: {
    entityType: string;
    entityId: number;
    action: AuditAction;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    actor?: Actor;
    reason?: string | null;
    at: string;
  },
): void {
  const diff = diffObjects(entry.before, entry.after);
  if (entry.action === 'update' && Object.keys(diff).length === 0) return;
  db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, changed_at, actor, diff_json, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.entityType,
    entry.entityId,
    entry.action,
    entry.at,
    entry.actor ?? 'user',
    JSON.stringify(diff),
    entry.reason ?? null,
  );
}

export function notFound(what = 'Eintrag'): HttpError {
  return new HttpError(404, 'NOT_FOUND', `${what} nicht gefunden.`);
}

export function conflict(message: string): HttpError {
  return new HttpError(409, 'CONFLICT', message);
}

export function badRequest(message: string, fields?: Record<string, string>): HttpError {
  return new HttpError(400, 'VALIDATION_FAILED', message, fields);
}

/** Übersetzt SQLite-Constraint-Fehler in verständliche Meldungen. */
export function mapSqliteError(e: unknown, uniqueMessage = 'Eintrag existiert bereits.'): never {
  const err = e as { code?: string; message?: string };
  if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw conflict(uniqueMessage);
  if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY')
    throw conflict('Verknüpfter Eintrag fehlt oder wird noch verwendet.');
  throw e;
}

/** Komma-Liste "1,2,3" → Zahlen */
export function idList(v: string | undefined): number[] {
  return v
    ? v
        .split(',')
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];
}
