import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase, type Db } from '../src/db/connection.js';
import { loadMigrations, migrate } from '../src/db/migrate.js';
import type { AuthService } from '../src/modules/auth/service.js';

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');
/** Höchste vorhandene Migrationsversion – Tests bleiben bei neuen Migrationen gültig. */
export const LATEST_SCHEMA = Math.max(...loadMigrations(MIGRATIONS_DIR).map((m) => m.version));

export function tempDir(prefix = 'poker-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export class TestClock {
  constructor(public current = new Date('2026-12-01T18:00:00.000Z')) {}
  now = (): Date => this.current;
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export interface TestApp {
  app: FastifyInstance;
  auth: AuthService;
  db: Db;
  config: AppConfig;
  clock: TestClock;
  dataDir: string;
  close(): Promise<void>;
}

export async function createTestApp(opts: { dataDir?: string; clock?: TestClock } = {}): Promise<TestApp> {
  const dataDir = opts.dataDir ?? tempDir();
  const config = loadConfig({
    POKER_DATA_DIR: dataDir,
    POKER_MIGRATIONS_DIR: MIGRATIONS_DIR,
    POKER_WEB_DIST: join(dataDir, 'no-web'),
  });
  const db = openDatabase(config.dbFile);
  await migrate(db, loadMigrations(config.migrationsDir), { backupDir: config.backupDir });
  const clock = opts.clock ?? new TestClock();
  const { app, auth } = await buildApp({ config, db, logger: false, clock: clock.now });
  await app.ready();
  return {
    app,
    auth,
    db,
    config,
    clock,
    dataDir,
    async close() {
      await app.close();
      db.close();
    },
  };
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Extrahiert das Sitzungs-Cookie als Header-Wert für Folgeanfragen. */
export function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name.endsWith('pt_session') && x.value);
  if (!c) throw new Error(`Kein Sitzungs-Cookie in Antwort (${res.statusCode}): ${res.body}`);
  return `${c.name}=${c.value}`;
}

export const USER = { username: 'lars', password: 'ein-sehr-sicheres-passwort' };

/** Führt die Ersteinrichtung aus und liefert Cookie + CSRF-Token. */
export async function setupUser(t: TestApp): Promise<{ cookie: string; csrf: string }> {
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { setupCode: t.auth.peekSetupCode(), ...USER },
  });
  if (res.statusCode !== 200) throw new Error(`Setup fehlgeschlagen: ${res.body}`);
  return { cookie: sessionCookie(res), csrf: res.json().csrfToken as string };
}

export async function login(
  t: TestApp,
  creds: { username: string; password: string } = USER,
  remoteAddress?: string,
): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: creds,
    ...(remoteAddress ? { remoteAddress } : {}),
  });
}
