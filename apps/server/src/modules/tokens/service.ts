/**
 * Geräte-Tokens für den Windows-Import-Agenten. Gespeichert wird nur der SHA-256-Hash;
 * der Klartext wird genau einmal beim Anlegen angezeigt.
 */
import { tokenInputSchema, type ApiToken, type NewApiToken, TOKEN_SCOPES } from '@poker/shared';
import type { Db } from '../../db/connection.js';
import { notFound, writeAudit } from '../../lib/audit.js';
import { randomToken, sha256Hex } from '../../lib/crypto.js';
import { parseInput } from '../../lib/errors.js';

export type TokenScope = (typeof TOKEN_SCOPES)[number];
export interface TokenContext {
  id: number;
  name: string;
  scopes: TokenScope[];
}

interface Row {
  id: number;
  name: string;
  token_prefix: string;
  scopes: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export class TokenService {
  constructor(
    private readonly db: Db,
    private readonly opts: { now: () => string },
  ) {}

  list(): ApiToken[] {
    return (
      this.db
        .prepare('SELECT * FROM api_tokens ORDER BY revoked_at IS NOT NULL, created_at DESC')
        .all() as Row[]
    ).map(toDto);
  }

  create(raw: unknown): NewApiToken {
    const input = parseInput(tokenInputSchema, raw);
    const token = `pt_${randomToken(32)}`;
    const now = this.opts.now();
    const scopes = [...new Set(input.scopes)];
    const id = Number(
      this.db
        .prepare(
          'INSERT INTO api_tokens (name, token_hash, token_prefix, scope, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(input.name, sha256Hex(token), token.slice(0, 10), scopes[0], scopes.join(','), now)
        .lastInsertRowid,
    );
    writeAudit(this.db, {
      entityType: 'api_token',
      entityId: id,
      action: 'create',
      before: null,
      after: { name: input.name, scopes },
      at: now,
    });
    const row = this.db.prepare('SELECT * FROM api_tokens WHERE id = ?').get(id) as Row;
    return { ...toDto(row), token };
  }

  revoke(id: number): void {
    const r = this.db
      .prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(this.opts.now(), id);
    if (r.changes === 0) throw notFound('Aktives Token');
    writeAudit(this.db, {
      entityType: 'api_token',
      entityId: id,
      action: 'delete',
      before: { id },
      after: null,
      at: this.opts.now(),
    });
  }

  /** Prüft ein Bearer-Token; liefert null bei unbekanntem/widerrufenem Token. */
  resolve(token: string): TokenContext | null {
    if (!token.startsWith('pt_') || token.length > 100) return null;
    const row = this.db
      .prepare('SELECT * FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL')
      .get(sha256Hex(token)) as Row | undefined;
    if (!row) return null;
    this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(this.opts.now(), row.id);
    return { id: row.id, name: row.name, scopes: row.scopes.split(',') as TokenScope[] };
  }
}

function toDto(r: Row): ApiToken {
  return {
    id: r.id,
    name: r.name,
    prefix: r.token_prefix,
    scopes: r.scopes.split(',') as TokenScope[],
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
  };
}
