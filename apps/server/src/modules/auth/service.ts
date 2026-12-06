import { existsSync, unlinkSync } from 'node:fs';
import type { ChangePasswordRequest, LoginRequest, SetupRequest } from '@poker/shared';
import { HttpError } from '../../lib/errors.js';
import { randomToken, readableCode, safeEqual, sha256Hex } from '../../lib/crypto.js';
import { addMs, DAY, MINUTE, nowIso } from '../../lib/time.js';
import type { AuthRepository } from './repository.js';
import { getDummyHash, hashPassword, verifyPassword } from './password.js';

export const SESSION_IDLE_MS = 30 * DAY;
export const SESSION_ABSOLUTE_MS = 90 * DAY;
const SESSION_TOUCH_INTERVAL_MS = 5 * MINUTE;
export const LOGIN_WINDOW_MS = 15 * MINUTE;
export const LOGIN_MAX_FAILURES = 5;
const SETUP_CODE_MAX_FAILURES = 5;

export interface AuthContext {
  sessionId: string;
  userId: number;
  username: string;
  csrfToken: string;
}

export interface ClientInfo {
  ip: string;
  userAgent: string | null;
}

export interface NewSession {
  token: string;
  csrfToken: string;
  maxAgeSeconds: number;
}

interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

export interface AuthServiceOptions {
  resetPasswordFile: string;
  logger: Logger;
  clock?: () => Date;
}

/**
 * Anmeldung für das Ein-Benutzer-System (docs/07-sicherheit.md).
 * Der Klartext eines Sitzungstokens verlässt den Server nur im Cookie; gespeichert wird der SHA-256-Hash.
 */
export class AuthService {
  private setupMode: 'initial' | 'reset' | null = null;
  private setupCode: string | null = null;
  private setupCodeFailures = 0;
  private readonly clock: () => Date;

  constructor(
    private readonly repo: AuthRepository,
    private readonly options: AuthServiceOptions,
  ) {
    this.clock = options.clock ?? (() => new Date());
  }

  private now(): string {
    return nowIso(this.clock());
  }

  /** Muss beim Start aufgerufen werden: bestimmt den Einrichtungsmodus und gibt ggf. den Code ins Log aus. */
  init(): void {
    const user = this.repo.getUser();
    if (!user) this.setupMode = 'initial';
    else if (existsSync(this.options.resetPasswordFile)) this.setupMode = 'reset';
    else this.setupMode = null;
    if (this.setupMode) this.issueSetupCode();
    this.cleanup();
  }

  private issueSetupCode(): void {
    this.setupCode = readableCode();
    this.setupCodeFailures = 0;
    const purpose = this.setupMode === 'reset' ? 'Passwort-Zurücksetzung' : 'Ersteinrichtung';
    this.options.logger.warn(`${purpose}: Einrichtungscode = ${this.setupCode} (nur einmal gültig)`);
  }

  get currentSetupMode(): 'initial' | 'reset' | null {
    return this.setupMode;
  }

  /** Nur für Tests. */
  peekSetupCode(): string | null {
    return this.setupCode;
  }

  cleanup(): void {
    const now = this.now();
    this.repo.deleteExpiredSessions(now, addMs(now, -SESSION_IDLE_MS));
    this.repo.pruneAttempts(addMs(now, -7 * DAY));
  }

  private assertNotRateLimited(ip: string): void {
    const now = this.now();
    const failures = this.repo.failuresSince(ip, addMs(now, -LOGIN_WINDOW_MS));
    if (failures.length >= LOGIN_MAX_FAILURES) {
      const oldestRelevant = failures[failures.length - LOGIN_MAX_FAILURES]!;
      const retryAfterMs = Date.parse(oldestRelevant) + LOGIN_WINDOW_MS - Date.parse(now);
      const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
      throw new HttpError(
        429,
        'RATE_LIMITED',
        `Zu viele Fehlversuche. Bitte in ${Math.ceil(retryAfter / 60)} Minute(n) erneut versuchen.`,
        undefined,
        { 'Retry-After': String(retryAfter) },
      );
    }
  }

  private createSession(userId: number, client: ClientInfo): NewSession {
    const token = randomToken(32);
    const csrfToken = randomToken(32);
    const now = this.now();
    this.repo.insertSession({
      id: sha256Hex(token),
      user_id: userId,
      csrf_token: csrfToken,
      created_at: now,
      last_seen_at: now,
      expires_at: addMs(now, SESSION_ABSOLUTE_MS),
      user_agent: client.userAgent?.slice(0, 300) ?? null,
    });
    return { token, csrfToken, maxAgeSeconds: Math.floor(SESSION_IDLE_MS / 1000) };
  }

  async setup(input: SetupRequest, client: ClientInfo): Promise<NewSession> {
    if (!this.setupMode || !this.setupCode) {
      throw new HttpError(409, 'SETUP_NOT_ALLOWED', 'Die Einrichtung ist bereits abgeschlossen.');
    }
    this.assertNotRateLimited(client.ip);
    const given = input.setupCode.trim().toUpperCase().replace(/\s/g, '');
    if (!safeEqual(given, this.setupCode)) {
      this.repo.recordAttempt(client.ip, false, this.now());
      this.setupCodeFailures++;
      if (this.setupCodeFailures >= SETUP_CODE_MAX_FAILURES) {
        this.options.logger.warn('Zu viele falsche Einrichtungscodes – neuer Code wird erzeugt.');
        this.issueSetupCode();
      }
      throw new HttpError(
        403,
        'SETUP_CODE_INVALID',
        'Der Einrichtungscode ist falsch. Er steht im Add-on-Log.',
      );
    }

    const passwordHash = await hashPassword(input.password);
    const now = this.now();
    if (this.setupMode === 'initial') {
      this.repo.createUser(input.username, passwordHash, now);
    } else {
      this.repo.updateCredentials(input.username, passwordHash, now);
      this.repo.deleteAllSessions();
      try {
        unlinkSync(this.options.resetPasswordFile);
      } catch {
        this.options.logger.warn(
          'Datei reset-password konnte nicht gelöscht werden – bitte manuell entfernen.',
        );
      }
    }
    this.options.logger.info(
      this.setupMode === 'initial' ? 'Ersteinrichtung abgeschlossen.' : 'Passwort wurde zurückgesetzt.',
    );
    this.setupMode = null;
    this.setupCode = null;
    this.repo.recordAttempt(client.ip, true, now);
    this.repo.setLastLogin(now);
    return this.createSession(1, client);
  }

  async login(input: LoginRequest, client: ClientInfo): Promise<NewSession> {
    if (this.setupMode) {
      throw new HttpError(409, 'SETUP_REQUIRED', 'Bitte zuerst die Einrichtung abschließen.');
    }
    this.assertNotRateLimited(client.ip);
    const user = this.repo.getUser();
    const usernameMatches = !!user && user.username.toLowerCase() === input.username.toLowerCase();
    // Bei unbekanntem Benutzer trotzdem einen Hash prüfen → gleiche Antwortzeit
    const passwordOk = await verifyPassword(
      usernameMatches ? user.password_hash : await getDummyHash(),
      input.password,
    );
    const now = this.now();
    if (!user || !usernameMatches || !passwordOk) {
      this.repo.recordAttempt(client.ip, false, now);
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Benutzername oder Passwort ist falsch.');
    }
    this.repo.recordAttempt(client.ip, true, now);
    this.repo.setLastLogin(now);
    return this.createSession(user.id, client);
  }

  /** Prüft ein Sitzungstoken aus dem Cookie; abgelaufene Sitzungen werden entfernt. */
  resolveSession(token: string): AuthContext | null {
    if (!token || token.length > 200) return null;
    const id = sha256Hex(token);
    const session = this.repo.findSession(id);
    if (!session) return null;
    const nowMs = this.clock().getTime();
    const expired =
      Date.parse(session.expires_at) <= nowMs || Date.parse(session.last_seen_at) + SESSION_IDLE_MS <= nowMs;
    if (expired) {
      this.repo.deleteSession(id);
      return null;
    }
    if (nowMs - Date.parse(session.last_seen_at) > SESSION_TOUCH_INTERVAL_MS) {
      this.repo.touchSession(id, nowIso(new Date(nowMs)));
    }
    const user = this.repo.getUser();
    if (!user) return null;
    return { sessionId: id, userId: user.id, username: user.username, csrfToken: session.csrf_token };
  }

  logout(auth: AuthContext): void {
    this.repo.deleteSession(auth.sessionId);
  }

  logoutAll(): void {
    this.repo.deleteAllSessions();
  }

  async changePassword(auth: AuthContext, input: ChangePasswordRequest, client: ClientInfo): Promise<void> {
    this.assertNotRateLimited(client.ip);
    const user = this.repo.getUser();
    if (!user || !(await verifyPassword(user.password_hash, input.currentPassword))) {
      this.repo.recordAttempt(client.ip, false, this.now());
      throw new HttpError(400, 'VALIDATION_FAILED', 'Eingaben sind ungültig.', {
        currentPassword: 'Das aktuelle Passwort ist falsch.',
      });
    }
    if (input.currentPassword === input.newPassword) {
      throw new HttpError(400, 'VALIDATION_FAILED', 'Eingaben sind ungültig.', {
        newPassword: 'Das neue Passwort muss sich vom aktuellen unterscheiden.',
      });
    }
    this.repo.updatePassword(await hashPassword(input.newPassword), this.now());
    // Alle anderen Geräte abmelden
    this.repo.deleteAllSessions(auth.sessionId);
  }
}
