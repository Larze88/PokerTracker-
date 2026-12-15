import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY, MINUTE } from '../src/lib/time.js';
import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS } from '../src/modules/auth/service.js';
import {
  createTestApp,
  LATEST_SCHEMA,
  login,
  removeDir,
  sessionCookie,
  setupUser,
  USER,
  type TestApp,
} from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
  removeDir(t.dataDir);
});

const status = async (cookie?: string) =>
  (await t.app.inject({ method: 'GET', url: '/api/auth/status', headers: cookie ? { cookie } : {} })).json();

describe('Ersteinrichtung', () => {
  it('ist erforderlich, solange kein Benutzer existiert', async () => {
    const s = await status();
    expect(s).toMatchObject({
      setupRequired: true,
      setupMode: 'initial',
      authenticated: false,
      csrfToken: null,
    });
    expect(t.auth.peekSetupCode()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  it('lehnt einen falschen Einrichtungscode ab', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { setupCode: 'AAAA-AAAA', ...USER },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('SETUP_CODE_INVALID');
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 - 1 });
  });

  it('erzwingt die Passwort-Mindestlänge', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { setupCode: t.auth.peekSetupCode(), username: 'lars', password: 'kurz' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.fields.password).toMatch(/mindestens 12/);
  });

  it('legt den Benutzer mit Argon2id-Hash an und meldet direkt an', async () => {
    const { cookie, csrf } = await setupUser(t);
    const s = await status(cookie);
    expect(s).toMatchObject({
      setupRequired: false,
      authenticated: true,
      user: { username: 'lars' },
      csrfToken: csrf,
    });
    const row = t.db.prepare('SELECT password_hash FROM users').get() as { password_hash: string };
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
    expect(row.password_hash).not.toContain(USER.password);
  });

  it('ist nach Abschluss gesperrt', async () => {
    await setupUser(t);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { setupCode: 'AAAA-AAAA', username: 'boese', password: 'noch-ein-langes-passwort' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('erzeugt nach mehreren falschen Codes einen neuen Code', async () => {
    const first = t.auth.peekSetupCode();
    for (let i = 0; i < 5; i++) {
      await t.app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { setupCode: 'XXXX-XXXX', ...USER },
        remoteAddress: `10.0.0.${i}`,
      });
    }
    expect(t.auth.peekSetupCode()).not.toBe(first);
  });
});

describe('Login', () => {
  beforeEach(async () => {
    await setupUser(t);
  });

  it('meldet mit korrekten Daten an (Benutzername ohne Groß-/Kleinschreibung)', async () => {
    const res = await login(t, { username: 'LARS', password: USER.password });
    expect(res.statusCode).toBe(200);
    expect(res.json().csrfToken).toBeTruthy();
  });

  it('lehnt falsches Passwort und unbekannten Benutzer gleich ab', async () => {
    const a = await login(t, { username: 'lars', password: 'falsch-falsch-falsch' });
    const b = await login(t, { username: 'niemand', password: USER.password });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json()).toEqual(b.json());
  });

  it('setzt über Tailscale (Loopback) ein Secure-Cookie mit __Host-Präfix', async () => {
    const res = await login(t);
    const c = res.cookies.find((x) => x.name === '__Host-pt_session')!;
    expect(c).toBeDefined();
    expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
  });

  it('setzt im LAN (HTTP) ein Cookie ohne Secure-Flag', async () => {
    const res = await login(t, USER, '192.168.1.20');
    const c = res.cookies.find((x) => x.name === 'pt_session')!;
    expect(c).toBeDefined();
    expect(c.secure).toBeFalsy();
    expect(c.httpOnly).toBe(true);
  });

  it('speichert das Sitzungstoken nur gehasht', async () => {
    const res = await login(t);
    const token = sessionCookie(res).split('=')[1]!;
    const rows = t.db.prepare('SELECT id FROM auth_sessions').all() as { id: string }[];
    expect(rows.some((r) => r.id === token)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id))).toBe(true);
  });

  it('sperrt nach zu vielen Fehlversuchen und gibt nach Ablauf des Fensters wieder frei', async () => {
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      expect((await login(t, { username: 'lars', password: 'falsch-falsch-falsch' })).statusCode).toBe(401);
    }
    const blocked = await login(t);
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // andere IP ist nicht betroffen
    expect((await login(t, USER, '192.168.1.50')).statusCode).toBe(200);
    t.clock.advance(LOGIN_WINDOW_MS + MINUTE);
    expect((await login(t)).statusCode).toBe(200);
  });

  it('setzt den Fehlerzähler nach erfolgreichem Login zurück', async () => {
    for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) {
      await login(t, { username: 'lars', password: 'falsch-falsch-falsch' });
    }
    expect((await login(t)).statusCode).toBe(200);
    expect((await login(t, { username: 'lars', password: 'falsch-falsch-falsch' })).statusCode).toBe(401);
    expect((await login(t)).statusCode).toBe(200);
  });

  it('ist während eines angeforderten Passwort-Resets gesperrt', async () => {
    writeFileSync(t.config.resetPasswordFile, '');
    t.auth.init();
    expect((await login(t)).json().error.code).toBe('SETUP_REQUIRED');
  });
});

describe('Geschützte Endpunkte, CSRF und Herkunft', () => {
  let cookie: string;
  let csrf: string;
  beforeEach(async () => {
    ({ cookie, csrf } = await setupUser(t));
  });

  it('verlangen eine Anmeldung', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/system/info' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
    const ok = await t.app.inject({ method: 'GET', url: '/api/system/info', headers: { cookie } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ schemaVersion: LATEST_SCHEMA, timezone: 'Europe/Berlin' });
  });

  it('ignorieren manipulierte Cookies', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/system/info',
      headers: { cookie: 'pt_session=abc' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('lehnen schreibende Anfragen ohne gültiges CSRF-Token ab', async () => {
    const without = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(without.statusCode).toBe(403);
    expect(without.json().error.code).toBe('CSRF_INVALID');
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, 'x-csrf-token': 'falsch' },
    });
    expect(wrong.statusCode).toBe(403);
    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, 'x-csrf-token': csrf },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('lehnen schreibende Anfragen fremder Herkunft ab', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://boese.example', host: 'poker.tailnet.ts.net' },
      payload: USER,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('ORIGIN_INVALID');
    const same = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://poker.tailnet.ts.net', host: 'poker.tailnet.ts.net' },
      payload: USER,
    });
    expect(same.statusCode).toBe(200);
  });

  it('Logout beendet die Sitzung', async () => {
    await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, 'x-csrf-token': csrf },
    });
    expect((await status(cookie)).authenticated).toBe(false);
  });

  it('Sitzungen laufen nach 30 Tagen Inaktivität ab', async () => {
    t.clock.advance(29 * DAY);
    expect((await status(cookie)).authenticated).toBe(true); // Nutzung verlängert
    t.clock.advance(29 * DAY);
    expect((await status(cookie)).authenticated).toBe(true);
    t.clock.advance(31 * DAY);
    expect((await status(cookie)).authenticated).toBe(false);
  });

  it('Sitzungen enden spätestens nach 90 Tagen, auch bei Nutzung', async () => {
    for (let i = 0; i < 8; i++) {
      t.clock.advance(10 * DAY);
      expect((await status(cookie)).authenticated).toBe(true);
    }
    t.clock.advance(9 * DAY); // Tag 89
    expect((await status(cookie)).authenticated).toBe(true);
    t.clock.advance(1 * DAY); // Tag 90
    expect((await status(cookie)).authenticated).toBe(false);
  });
});

describe('Passwort ändern', () => {
  it('prüft das aktuelle Passwort und meldet andere Geräte ab', async () => {
    const { cookie, csrf } = await setupUser(t);
    const other = sessionCookie(await login(t));
    const headers = { cookie, 'x-csrf-token': csrf };

    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers,
      payload: { currentPassword: 'falsch-falsch-falsch', newPassword: 'ganz-neues-passwort-123' },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.fields.currentPassword).toBeDefined();

    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/auth/password',
      headers,
      payload: { currentPassword: USER.password, newPassword: 'ganz-neues-passwort-123' },
    });
    expect(ok.statusCode).toBe(200);
    expect((await status(cookie)).authenticated).toBe(true);
    expect((await status(other)).authenticated).toBe(false);
    expect((await login(t)).statusCode).toBe(401);
    expect((await login(t, { username: 'lars', password: 'ganz-neues-passwort-123' })).statusCode).toBe(200);
  });
});

describe('Passwort zurücksetzen über Datei', () => {
  it('erlaubt mit Einrichtungscode ein neues Passwort und beendet alle Sitzungen', async () => {
    const { cookie } = await setupUser(t);
    await t.close();
    writeFileSync(join(t.dataDir, 'reset-password'), '');
    t = await createTestApp({ dataDir: t.dataDir, clock: t.clock });

    expect(await status()).toMatchObject({ setupRequired: true, setupMode: 'reset' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        setupCode: t.auth.peekSetupCode()!.toLowerCase(),
        username: 'lars',
        password: 'zurueckgesetzt-12345',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(existsSync(join(t.dataDir, 'reset-password'))).toBe(false);
    expect((await status(cookie)).authenticated).toBe(false);
    expect((await login(t, { username: 'lars', password: 'zurueckgesetzt-12345' })).statusCode).toBe(200);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });
});

describe('System', () => {
  it('Health-Check ist ohne Login erreichbar und verrät nichts', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('unbekannte API-Pfade liefern 404 als JSON', async () => {
    const { cookie } = await setupUser(t);
    const res = await t.app.inject({ method: 'GET', url: '/api/gibtsnicht', headers: { cookie } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('setzt Sicherheits-Header', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});
