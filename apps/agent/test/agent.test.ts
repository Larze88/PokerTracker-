/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  apiClient,
  createTestApp,
  removeDir,
  tempDir,
  type Call,
  type TestApp,
} from '../../server/test/helpers.js';
import { Agent } from '../src/agent.js';
import { validateConfig, type AgentConfig } from '../src/config.js';
import { createLogger } from '../src/log.js';
import { loadToken, saveToken } from '../src/secret.js';
import { loadState } from '../src/state.js';

let server: TestApp;
let call: Call;
let base: string;
let work: string;

beforeEach(async () => {
  server = await createTestApp();
  call = await apiClient(server);
  base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  work = tempDir('poker-agent-');
});
afterEach(async () => {
  await server.close();
  removeDir(server.dataDir);
  removeDir(work);
});

async function makeAgent(scopes: string[], extra: Partial<AgentConfig> = {}) {
  const token = (await call('POST', '/api/tokens', { name: 'Gaming-PC', scopes })).body.token as string;
  const watch = join(work, 'hh');
  mkdirSync(watch, { recursive: true });
  const config = validateConfig({
    serverUrl: base,
    watchFolders: [{ path: watch, recursive: true, extensions: ['.txt', '.csv'] }],
    backupFolder: join(work, 'OneDrive', 'Poker-Backups'),
    stableSeconds: 60,
    statusPort: 0,
    ...extra,
  });
  const stateFile = join(work, 'state.json');
  const agent = new Agent(config, token, loadState(stateFile), stateFile, createLogger(null, false), 'test');
  return { agent, watch, config, token, stateFile };
}

const files = async () => (await call('GET', '/api/import/files')).body.items as any[];

describe('Windows-Agent: Ordnerüberwachung', () => {
  it('lädt Dateien erst hoch, wenn sie lange genug unverändert sind', async () => {
    const { agent, watch } = await makeAgent(['agent_upload'], { backupFolder: null });
    expect(await agent.checkConnection()).toBe(true);
    const f = join(watch, 'HH20261201 Table 1.txt');
    writeFileSync(f, 'Hand #1\n');
    writeFileSync(join(watch, 'ignoriert.exe'), 'x');
    writeFileSync(join(watch, '~$offen.csv'), 'x');
    const t0 = Date.now();

    let s = await agent.scanner.scan(t0);
    expect(s).toMatchObject({ files: 1, uploaded: 0, waiting: 1 });
    s = await agent.scanner.scan(t0 + 30_000);
    expect(s).toMatchObject({ uploaded: 0, waiting: 1 });
    expect(await files()).toHaveLength(0);

    s = await agent.scanner.scan(t0 + 61_000);
    expect(s.uploaded).toBe(1);
    const [uploaded] = await files();
    expect(uploaded).toMatchObject({
      originalName: 'HH20261201 Table 1.txt',
      channel: 'agent',
      status: 'stored_only',
    });
    expect(uploaded.clientPath).toBe(f);

    // unverändert → nichts mehr
    expect((await agent.scanner.scan(t0 + 120_000)).uploaded).toBe(0);

    // Datei wächst (Pokerprogramm schreibt weiter) → neue Version erst nach erneuter Ruhe
    writeFileSync(f, 'Hand #1\nHand #2\n');
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    expect((await agent.scanner.scan(t0 + 130_000)).uploaded).toBe(0);
    expect((await agent.scanner.scan(t0 + 200_000)).uploaded).toBe(1);
    expect(await files()).toHaveLength(2);
  });

  it('Vorlagen-CSV wird auf dem Server sofort importiert; Kopie im zweiten Ordner wird nicht doppelt gesendet', async () => {
    await call('POST', '/api/accounts', { name: 'bwin', openingDate: '2026-11-01' });
    const second = join(work, 'zweiter');
    mkdirSync(second);
    const { agent, watch } = await makeAgent(['agent_upload'], {
      stableSeconds: 5,
      watchFolders: [
        { path: join(work, 'hh'), recursive: true, extensions: ['.csv'] },
        { path: second, recursive: false, extensions: ['.csv'] },
      ],
    });
    const csv = 'Datum;Konto;Art;Betrag\n02.11.2026;bwin;Einzahlung;25,00\n';
    mkdirSync(join(watch, 'unter'), { recursive: true });
    writeFileSync(join(watch, 'unter', 'buchungen.csv'), csv);
    writeFileSync(join(second, 'kopie.csv'), csv);
    const t0 = Date.now();
    await agent.scanner.scan(t0);
    const s = await agent.scanner.scan(t0 + 10_000);
    expect(s.uploaded + s.duplicates).toBe(2);
    expect(s.uploaded).toBe(1);
    expect((await call('GET', '/api/bankroll')).body.total.balanceCents).toBe(2500);
  });

  it('Server nicht erreichbar → später erneut versuchen, nichts geht verloren', async () => {
    const { agent, watch, config, token, stateFile } = await makeAgent(['agent_upload'], {
      stableSeconds: 5,
    });
    writeFileSync(join(watch, 'a.txt'), 'A');
    await server.close(); // Server samt Datenbank schließen (unter Windows sonst gesperrt)
    const t0 = Date.now();
    await agent.scanner.scan(t0);
    let s = await agent.scanner.scan(t0 + 10_000);
    expect(s.failed).toBe(1);
    expect(agent.scanner.pending()[0]!.lastError).toMatch(/nicht erreichbar/);

    // Neustart des Servers auf neuem Port; Agent mit gespeichertem Zustand neu starten
    const again = await createTestApp({ dataDir: server.dataDir });
    try {
      const url = await again.app.listen({ host: '127.0.0.1', port: 0 });
      const agent2 = new Agent(
        { ...config, serverUrl: url },
        token,
        loadState(stateFile),
        stateFile,
        createLogger(null, false),
        'test',
      );
      s = await agent2.scanner.scan(t0 + 20_000); // Wartezeit (30 s) noch nicht vorbei
      expect(s.uploaded).toBe(0);
      s = await agent2.scanner.scan(t0 + 60_000);
      expect(s.uploaded).toBe(1);
      expect(agent2.scanner.pending()).toEqual([]);
    } finally {
      await again.close();
    }
    server = await createTestApp({ dataDir: server.dataDir }); // für afterEach
  });

  it('beim Einrichten vorhandene Dateien werden optional ausgelassen', async () => {
    const { agent, watch } = await makeAgent(['agent_upload'], {
      stableSeconds: 5,
      uploadExistingFiles: false,
    });
    writeFileSync(join(watch, 'alt.txt'), 'alt');
    const t0 = Date.now();
    await agent.scanner.scan(t0);
    writeFileSync(join(watch, 'neu.txt'), 'neu');
    await agent.scanner.scan(t0 + 1000);
    const s = await agent.scanner.scan(t0 + 10_000);
    expect(s.uploaded).toBe(1);
    expect((await files()).map((f) => f.originalName)).toEqual(['neu.txt']);
  });

  it('ohne Berechtigung wird nichts hochgeladen und der Grund angezeigt', async () => {
    const { agent, watch } = await makeAgent(['backup_pull'], { stableSeconds: 5 });
    expect(await agent.checkConnection()).toBe(false);
    writeFileSync(join(watch, 'a.txt'), 'A');
    const t0 = Date.now();
    await agent.scanner.scan(t0);
    expect((await agent.scanner.scan(t0 + 10_000)).failed).toBe(1);
    expect(agent.scanner.pending()[0]!.lastError).toMatch(/keine Berechtigung/);
  });
});

describe('Windows-Agent: Backups nach OneDrive', () => {
  it('kopiert geprüfte Backups, quittiert sie und räumt alte Kopien auf', async () => {
    const b = (await call('POST', '/api/backups')).body;
    const { agent, config } = await makeAgent(['backup_pull'], { watchFolders: [] });
    expect(await agent.checkConnection()).toBe(true);
    const s = await agent.backups.pull();
    expect(s).toMatchObject({ copied: [b.fileName], error: null });
    const copy = readFileSync(join(config.backupFolder!, b.fileName));
    expect(createHash('sha256').update(copy).digest('hex')).toBe(b.sha256);
    expect((await call('GET', '/api/backups')).body.items[0].pickedUpAt).toBeTruthy();
    expect((await agent.backups.pull())!.copied).toEqual([]);

    // alte Kopie (40 Tage) wird gelöscht, fremde Dateien bleiben unangetastet
    writeFileSync(join(config.backupFolder!, 'pokertracker-backup-2020-01-01_033000-taeglich.tar.gz'), 'alt');
    writeFileSync(join(config.backupFolder!, 'meine-notiz.txt'), 'bleibt');
    const s2 = await agent.backups.pull();
    expect(s2!.deleted).toEqual(['pokertracker-backup-2020-01-01_033000-taeglich.tar.gz']);
    expect(readdirSync(config.backupFolder!).sort()).toEqual([b.fileName, 'meine-notiz.txt'].sort());
  });

  it('beschädigter Download wird verworfen', async () => {
    await call('POST', '/api/backups');
    const { config, token } = await makeAgent(['backup_pull'], { watchFolders: [] });
    const evilFetch: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (String(input).includes('/api/agent/backups/'))
        return new Response(new TextEncoder().encode('manipuliert'), { status: 200 });
      return res;
    };
    const agent = new Agent(
      config,
      token,
      loadState(join(work, 's2.json')),
      join(work, 's2.json'),
      createLogger(null, false),
      't',
      evilFetch,
    );
    const s = await agent.backups.pull();
    expect(s!.error).toMatch(/Prüfsumme/);
    expect(readdirSync(config.backupFolder!)).toEqual([]);
  });
});

describe('Windows-Agent: Gerätezugang', () => {
  it('Token-Datei: außerhalb von Windows mit eingeschränkten Rechten, nie in config.json', async () => {
    const file = join(work, 'token.dat');
    saveToken(file, 'pt_abcdefghijklmnopqrstuvwxyz', 'linux');
    expect(loadToken(file)).toBe('pt_abcdefghijklmnopqrstuvwxyz');
    if (process.platform !== 'win32') expect((await import('node:fs')).statSync(file).mode & 0o077).toBe(0);
    rmSync(file);
    expect(() => loadToken(file)).toThrow(/setup/);
    expect(existsSync(file)).toBe(false);
  });

  it('Konfiguration wird geprüft', () => {
    expect(() => validateConfig({ serverUrl: 'kein-url' })).toThrow(/serverUrl/);
    expect(() => validateConfig({ serverUrl: 'https://x.ts.net', stableSeconds: 1 })).toThrow(
      /stableSeconds/,
    );
    const c = validateConfig({
      serverUrl: 'https://poker.x.ts.net/irgendwas',
      watchFolders: [{ path: 'C:\\HH', extensions: ['TXT'] }],
    });
    expect(c.serverUrl).toBe('https://poker.x.ts.net');
    expect(c.watchFolders[0]).toEqual({ path: 'C:\\HH', recursive: true, extensions: ['.txt'] });
  });
});
