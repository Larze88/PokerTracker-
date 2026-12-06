import type { Db } from '../../db/connection.js';

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
}

export interface SessionRow {
  id: string;
  user_id: number;
  csrf_token: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

/** Alle SQL-Zugriffe des Auth-Moduls. Ausschließlich parametrisierte Statements. */
export class AuthRepository {
  constructor(private readonly db: Db) {}

  getUser(): UserRow | undefined {
    return this.db.prepare('SELECT id, username, password_hash FROM users WHERE id = 1').get() as
      UserRow | undefined;
  }

  createUser(username: string, passwordHash: string, now: string): void {
    this.db
      .prepare(
        'INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)',
      )
      .run(username, passwordHash, now, now);
  }

  updateCredentials(username: string, passwordHash: string, now: string): void {
    this.db
      .prepare('UPDATE users SET username = ?, password_hash = ?, updated_at = ? WHERE id = 1')
      .run(username, passwordHash, now);
  }

  updatePassword(passwordHash: string, now: string): void {
    this.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = 1').run(passwordHash, now);
  }

  setLastLogin(now: string): void {
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = 1').run(now);
  }

  insertSession(row: SessionRow & { user_agent: string | null }): void {
    this.db
      .prepare(
        `INSERT INTO auth_sessions (id, user_id, csrf_token, created_at, last_seen_at, expires_at, user_agent)
         VALUES (@id, @user_id, @csrf_token, @created_at, @last_seen_at, @expires_at, @user_agent)`,
      )
      .run(row);
  }

  findSession(id: string): SessionRow | undefined {
    return this.db
      .prepare(
        'SELECT id, user_id, csrf_token, created_at, last_seen_at, expires_at FROM auth_sessions WHERE id = ?',
      )
      .get(id) as SessionRow | undefined;
  }

  touchSession(id: string, now: string): void {
    this.db.prepare('UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?').run(now, id);
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM auth_sessions WHERE id = ?').run(id);
  }

  deleteAllSessions(exceptId?: string): void {
    if (exceptId) this.db.prepare('DELETE FROM auth_sessions WHERE id <> ?').run(exceptId);
    else this.db.prepare('DELETE FROM auth_sessions').run();
  }

  deleteExpiredSessions(now: string, idleCutoff: string): void {
    this.db
      .prepare('DELETE FROM auth_sessions WHERE expires_at <= ? OR last_seen_at <= ?')
      .run(now, idleCutoff);
  }

  recordAttempt(remoteAddr: string, success: boolean, now: string): void {
    this.db
      .prepare('INSERT INTO login_attempts (attempted_at, remote_addr, success) VALUES (?, ?, ?)')
      .run(now, remoteAddr, success ? 1 : 0);
  }

  /** Fehlversuche seit `since` und nach der letzten erfolgreichen Anmeldung, älteste zuerst. */
  failuresSince(remoteAddr: string, since: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT attempted_at FROM login_attempts
         WHERE remote_addr = ? AND success = 0 AND attempted_at > ?
           AND id > COALESCE((SELECT MAX(id) FROM login_attempts WHERE remote_addr = ? AND success = 1), 0)
         ORDER BY attempted_at`,
      )
      .all(remoteAddr, since, remoteAddr) as { attempted_at: string }[];
    return rows.map((r) => r.attempted_at);
  }

  pruneAttempts(before: string): void {
    this.db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').run(before);
  }
}
