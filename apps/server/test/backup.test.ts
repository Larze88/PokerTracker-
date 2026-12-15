/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractTarGz, TarError } from '../src/modules/backup/tar.js';
import {
  apiClient,
  createTestApp,
  removeDir,
  tempDir,
  TestClock,
  type Call,
  type TestApp,
} from './helpers.js';

let t: TestApp;
let call: Call;
const DAY = 86_400_000;

beforeEach(async () => {
  t = await createTestApp();
  call = await apiClient(t);
});
afterEach(async () => {
  await t.close();
  removeDir(t.dataDir);
});

async function seed(c: Call, deposit = 100, name = 'bwin') {
  const acc = (await c('POST', '/api/accounts', { name, openingDate: '2026-11-01' })).body;
  if (!acc.id) throw new Error(JSON.stringify(acc));
  const tx = await c('POST', '/api/transactions', {
    accountId: acc.id,
    kind: 'deposit',
    amountCents: deposit * 100,
    occurredAt: '2026-11-02T10:00:00.000Z',
  });
  if (tx.status !== 200) throw new Error(JSON.stringify(tx.body));
  return acc.id as number;
}
const balance = async (c: Call = call) => (await c('GET', '/api/bankroll')).body.total.balanceCents as number;

async function upload(
  target: TestApp,
  headers: Record<string, string>,
  url: string,
  body: Buffer,
  type: string,
) {
  const res = await target.app.inject({
    method: 'POST',
    url,
    headers: { ...headers, 'content-type': type },
    payload: body,
  });
  return { status: res.statusCode, body: res.json() };
}
async function cookieHeaders(target: TestApp) {
  const res = await target.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'lars', password: 'ein-sehr-sicheres-passwort' },
  });
  const c = res.cookies.find((x) => x.name.endsWith('pt_session'))!;
  return { cookie: `${c.name}=${c.value}`, 'x-csrf-token': res.json().csrfToken as string };
}

/** Handgebautes tar mit beliebigem Namen/Typ – für Angriffstests am Leser. */
function rawTar(name: string, type: string, data = Buffer.from('x')): Buffer {
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, 100);
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512, 0);
  return gzipSync(Buffer.concat([h, data, pad, Buffer.alloc(1024, 0)]));
}

describe('Backup erstellen', () => {
  it('erstellt ein geprüftes Archiv mit Daten und Originalen, aber ohne Zugangsdaten', async () => {
    await seed(call);
    await call('POST', '/api/tokens', { name: 'PC', scopes: ['agent_upload'] });
    const h = await cookieHeaders(t);
    await upload(
      t,
      { ...h, 'x-file-name': 'notiz.txt' },
      '/api/import/upload',
      Buffer.from('Hand #1'),
      'application/octet-stream',
    );

    const r = await call('POST', '/api/backups');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', trigger: 'manual' });
    expect(r.body.verifiedAt).toBeTruthy();
    expect(r.body.fileName).toMatch(/^pokertracker-backup-2026-12-01_190000-manuell\.tar\.gz$/);

    const dir = tempDir();
    try {
      const entries = await extractTarGz(join(t.config.backupDir, r.body.fileName), dir);
      const names = entries.map((e) => e.name);
      expect(names[0]).toBe('manifest.json');
      expect(names).toContain('db/poker.db');
      expect(names.some((n) => n.startsWith('imports/originals/') && n.endsWith('.txt'))).toBe(true);
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
      expect(manifest).toMatchObject({ format: 'pokertracker-backup', formatVersion: 1, trigger: 'manual' });

      const copy = new Database(join(dir, 'db', 'poker.db'), { readonly: true });
      expect(copy.prepare('SELECT password_hash FROM users').get()).toEqual({ password_hash: '' });
      expect(copy.prepare('SELECT COUNT(*) n FROM api_tokens').get()).toEqual({ n: 0 });
      expect(copy.prepare('SELECT COUNT(*) n FROM auth_sessions').get()).toEqual({ n: 0 });
      expect(copy.prepare('SELECT COUNT(*) n FROM bankroll_transactions').get()).toEqual({ n: 1 });
      copy.close();
      // Klartext-Suche: auch gelöschte Seiten dürfen den Hash nicht mehr enthalten
      const raw = readFileSync(join(dir, 'db', 'poker.db')).toString('latin1');
      expect(raw).not.toContain('$argon2');
    } finally {
      removeDir(dir);
    }
    const ov = (await call('GET', '/api/backups')).body;
    expect(ov.items).toHaveLength(1);
    expect(ov.settings).toEqual({ dailyTime: '03:30', retentionDays: 30 });
    expect((await call('GET', '/api/dashboard')).body.lastBackup.status).toBe('ok');
  });

  it('Download liefert die Datei unverändert', async () => {
    const b = (await call('POST', '/api/backups')).body;
    const h = await cookieHeaders(t);
    const res = await t.app.inject({ method: 'GET', url: `/api/backups/${b.fileName}/download`, headers: h });
    expect(res.statusCode).toBe(200);
    expect(createHash('sha256').update(res.rawPayload).digest('hex')).toBe(b.sha256);
    expect((await call('GET', '/api/backups/..%2Fdb%2Fpoker.db/download')).status).toBe(404);
  });
});

describe('Wiederherstellung', () => {
  it('stellt den Stand wieder her, sichert vorher und behält Anmeldung und Gerätezugänge', async () => {
    await seed(call);
    const h = await cookieHeaders(t);
    await upload(
      t,
      { ...h, 'x-file-name': 'a.txt' },
      '/api/import/upload',
      Buffer.from('Original A'),
      'application/octet-stream',
    );
    const b = (await call('POST', '/api/backups')).body;
    expect(await balance()).toBe(10_000);

    // Danach weiterarbeiten
    t.clock.advance(60_000);
    await seed(call, 50, 'Stars');
    await upload(
      t,
      { ...h, 'x-file-name': 'b.txt' },
      '/api/import/upload',
      Buffer.from('Original B'),
      'application/octet-stream',
    );
    const tok = (await call('POST', '/api/tokens', { name: 'PC', scopes: ['backup_pull'] })).body;
    expect(await balance()).toBe(15_000);

    expect((await call('POST', `/api/backups/${b.fileName}/restore`, { confirm: 'ja' })).status).toBe(400);
    const r = await call('POST', `/api/backups/${b.fileName}/restore`, { confirm: 'WIEDERHERSTELLEN' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ restoredFrom: b.fileName, importOriginals: 1 });
    expect(r.body.preRestoreBackup).toMatch(/vor-wiederherstellung/);

    expect(await balance()).toBe(10_000); // gleiche Sitzung funktioniert weiter
    expect((await call('GET', '/api/accounts')).body).toHaveLength(1);
    const files = (await call('GET', '/api/import/files')).body.items;
    expect(files.map((f: any) => f.originalName)).toEqual(['a.txt']);
    const orig = await t.app.inject({
      method: 'GET',
      url: `/api/import/files/${files[0].id}/original`,
      headers: h,
    });
    expect(orig.body).toBe('Original A');
    expect((await call('GET', '/api/tokens')).body.map((x: any) => x.id)).toEqual([tok.id]);
    expect((await cookieHeaders(t)).cookie).toBeTruthy(); // Passwort unverändert

    const ov = (await call('GET', '/api/backups')).body;
    expect(ov.items.map((i: any) => i.trigger).sort()).toEqual(['manual', 'pre_restore']);
    expect(ov.lastRestore.backupCreatedAt).toBe(b.startedAt);

    // Rückweg: die automatische Sicherung bringt den späteren Stand zurück
    await call('POST', `/api/backups/${r.body.preRestoreBackup}/restore`, { confirm: 'WIEDERHERSTELLEN' });
    expect(await balance()).toBe(15_000);
    expect((await call('GET', '/api/import/files')).body.items).toHaveLength(2);
  });

  it('Backup auf ein anderes Gerät übertragen (Upload) und dort einspielen', async () => {
    await seed(call, 77);
    const b = (await call('POST', '/api/backups')).body;
    const bytes = readFileSync(join(t.config.backupDir, b.fileName));

    const other = await createTestApp();
    try {
      const c2 = await apiClient(other);
      const h2 = await cookieHeaders(other);
      const up = await upload(other, h2, '/api/backups/upload', bytes, 'application/gzip');
      expect(up.status).toBe(200);
      expect(up.body).toMatchObject({ trigger: 'uploaded', status: 'ok', sha256: b.sha256 });
      // erneuter Upload derselben Datei → kein Duplikat
      expect((await upload(other, h2, '/api/backups/upload', bytes, 'application/gzip')).body.id).toBe(
        up.body.id,
      );
      const r = await c2('POST', `/api/backups/${up.body.fileName}/restore`, { confirm: 'WIEDERHERSTELLEN' });
      expect(r.status).toBe(200);
      expect(await balance(c2)).toBe(7_700);
    } finally {
      await other.close();
      removeDir(other.dataDir);
    }
  });

  it('beschädigte oder fremde Dateien werden abgelehnt, ohne Daten zu ändern', async () => {
    await seed(call);
    const b = (await call('POST', '/api/backups')).body;
    const h = await cookieHeaders(t);
    const good = readFileSync(join(t.config.backupDir, b.fileName));

    const notGzip = await upload(t, h, '/api/backups/upload', Buffer.from('hallo'), 'application/gzip');
    expect(notGzip.status).toBe(400);
    const truncated = await upload(
      t,
      h,
      '/api/backups/upload',
      good.subarray(0, good.length - 200),
      'application/gzip',
    );
    expect(truncated.status).toBe(400);
    const evil = await upload(
      t,
      h,
      '/api/backups/upload',
      rawTar('../../boese.txt', '0'),
      'application/gzip',
    );
    expect(evil.status).toBe(400);
    expect(evil.body.error.message).toContain('Unzulässiger Dateiname');
    const noManifest = await upload(t, h, '/api/backups/upload', rawTar('x.txt', '0'), 'application/gzip');
    expect(noManifest.body.error.message).toContain('kein Poker-Tracker-Backup');

    expect(await balance()).toBe(10_000);
    expect((await call('GET', '/api/backups')).body.items).toHaveLength(1);
    expect(readdirSync(t.config.backupDir).filter((f) => !f.startsWith('pokertracker-backup'))).toEqual([]);
  });
});

describe('tar-Leser', () => {
  it('lehnt Links, absolute Pfade und Pfadausbrüche ab', async () => {
    const dir = tempDir();
    const src = tempDir();
    try {
      for (const [name, type] of [
        ['/etc/passwd', '0'],
        ['a/../../x', '0'],
        ['link', '2'],
        ['hard', '1'],
        ['ordner', '5'],
      ] as const) {
        const f = join(src, `${type}.tar.gz`);
        writeFileSync(f, rawTar(name, type));
        await expect(extractTarGz(f, dir)).rejects.toBeInstanceOf(TarError);
      }
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      removeDir(dir);
      removeDir(src);
    }
  });
});

describe('Zeitplan und Aufbewahrung', () => {
  it('tägliche Sicherung zur eingestellten Zeit, auch nachholend', async () => {
    const svc = t.services.backups;
    t.clock.current = new Date('2026-12-02T01:00:00.000Z'); // 02:00 Berlin
    expect(await svc.tick()).toBeNull();
    expect(svc.nextRunAt()).toBe('2026-12-02T02:30:00.000Z');
    t.clock.current = new Date('2026-12-02T02:31:00.000Z');
    expect((await svc.tick())?.trigger).toBe('scheduled');
    expect(await svc.tick()).toBeNull();
    expect(svc.nextRunAt()).toBe('2026-12-03T02:30:00.000Z');
    // Pi war nachts aus → wird beim nächsten Prüfen nachgeholt
    t.clock.current = new Date('2026-12-03T17:00:00.000Z');
    expect((await svc.tick())?.trigger).toBe('scheduled');

    expect(
      (await call('PUT', '/api/backups/settings', { dailyTime: '25:00', retentionDays: 30 })).status,
    ).toBe(400);
    await call('PUT', '/api/backups/settings', { dailyTime: '22:15', retentionDays: 14 });
    expect(svc.nextRunAt()).toBe('2026-12-04T21:15:00.000Z');
  });

  it('Sommerzeit: geplante Zeit bleibt lokal 03:30', async () => {
    const svc = t.services.backups;
    t.clock.current = new Date('2027-03-28T00:00:00.000Z'); // Tag der Zeitumstellung, 01:00 MEZ
    expect(svc.nextRunAt()).toBe('2027-03-28T01:30:00.000Z'); // 03:30 MESZ
  });

  it('löscht Backups nach Ablauf der Frist, das neueste geprüfte bleibt', async () => {
    const first = (await call('POST', '/api/backups')).body;
    t.clock.advance(40 * DAY);
    expect(t.services.backups.applyRetention()).toBe(0); // einziges Backup bleibt trotz Alter
    const second = await t.services.backups.create('manual'); // Anmeldung ist nach 40 Tagen abgelaufen
    const names = t.services.backups.overview().items.map((i) => i.fileName);
    expect(names).toEqual([second.fileName]);
    expect(existsSync(join(t.config.backupDir, first.fileName))).toBe(false);
  });
});

describe('Windows-Agent: Backups abholen', () => {
  it('listet, lädt und quittiert Backups nur mit Berechtigung backup_pull', async () => {
    const b = (await call('POST', '/api/backups')).body;
    const pull = (await call('POST', '/api/tokens', { name: 'PC', scopes: ['backup_pull'] })).body.token;
    const up = (await call('POST', '/api/tokens', { name: 'PC2', scopes: ['agent_upload'] })).body.token;
    const auth = (tok: string) => ({ authorization: `Bearer ${tok}` });

    expect(
      (await t.app.inject({ method: 'GET', url: '/api/agent/backups', headers: auth(up) })).statusCode,
    ).toBe(403);
    const list = await t.app.inject({ method: 'GET', url: '/api/agent/backups', headers: auth(pull) });
    expect(list.json()).toEqual([
      expect.objectContaining({ fileName: b.fileName, sha256: b.sha256, pickedUpAt: null }),
    ]);
    const dl = await t.app.inject({
      method: 'GET',
      url: `/api/agent/backups/${b.fileName}`,
      headers: auth(pull),
    });
    expect(createHash('sha256').update(dl.rawPayload).digest('hex')).toBe(b.sha256);
    const ack = await t.app.inject({
      method: 'POST',
      url: `/api/agent/backups/${b.fileName}/picked-up`,
      headers: auth(pull),
    });
    expect(ack.json().pickedUpAt).toBeTruthy();
    expect((await call('GET', '/api/backups')).body.items[0].pickedUpAt).toBeTruthy();
  });
});

describe('Notfall-Wiederherstellung', () => {
  it('spielt eine im Ordner „restore“ abgelegte Datei beim Start ein', async () => {
    await seed(call, 42);
    const b = (await call('POST', '/api/backups')).body;
    const dataDir = tempDir();
    const fresh = await createTestApp({ dataDir, clock: new TestClock() });
    try {
      const c2 = await apiClient(fresh);
      mkdirSync(fresh.config.restoreDir, { recursive: true });
      copyFileSync(join(t.config.backupDir, b.fileName), join(fresh.config.restoreDir, 'mein-backup.tar.gz'));
      const r = await fresh.services.backups.restoreFromDropFolder();
      expect(r?.restoredFrom).toMatch(/hochgeladen/);
      expect(await balance(c2)).toBe(4_200);
      expect(readdirSync(fresh.config.restoreDir)[0]).toMatch(/^mein-backup\.tar\.gz\.erledigt-/);
      expect(await fresh.services.backups.restoreFromDropFolder()).toBeNull();

      writeFileSync(join(fresh.config.restoreDir, 'kaputt.tar.gz'), 'kein backup');
      expect(await fresh.services.backups.restoreFromDropFolder()).toBeNull();
      expect(
        readdirSync(fresh.config.restoreDir).some((f) => /kaputt\.tar\.gz\.fehler-.*\.txt$/.test(f)),
      ).toBe(true);
      expect(await balance(c2)).toBe(4_200);
    } finally {
      await fresh.close();
      removeDir(dataDir);
    }
  });
});

describe('Zeitplan: manuelle Sicherung', () => {
  it('eine manuelle Sicherung am selben Tag ersetzt die automatische', async () => {
    t.clock.current = new Date('2026-12-02T08:00:00.000Z');
    await t.services.backups.create('manual');
    expect(await t.services.backups.tick()).toBeNull();
    expect(t.services.backups.nextRunAt()).toBe('2026-12-03T02:30:00.000Z');
  });
});
