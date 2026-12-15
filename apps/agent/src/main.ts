/**
 * poker-agent – Windows-Import-Agent für den Poker-Tracker.
 *
 *   poker-agent setup    Einrichtung (Server, Gerätezugang, Ordner, OneDrive-Backup-Ordner)
 *   poker-agent run      Dauerbetrieb (wird von der Aufgabenplanung bei der Anmeldung gestartet)
 *   poker-agent once     Ein Durchlauf (Ordner + Backups), danach beenden – zum Testen
 *   poker-agent status   Konfiguration und Verbindung prüfen
 *
 * Der Agent liest ausschließlich Dateien. Er meldet sich bei keiner Pokerplattform an, steuert keine
 * Programme und greift nicht in laufende Spiele ein.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Agent } from './agent.js';
import { AgentClient } from './client.js';
import {
  agentDir,
  DEFAULT_EXTENSIONS,
  DEFAULTS,
  loadConfig,
  paths,
  validateConfig,
  writeJsonAtomic,
  type AgentConfig,
} from './config.js';
import { createLogger } from './log.js';
import { loadToken, saveToken } from './secret.js';
import { loadState } from './state.js';

declare const __AGENT_VERSION__: string;
const VERSION = typeof __AGENT_VERSION__ === 'string' ? __AGENT_VERSION__ : 'dev';

function ask(question: string, opts: { def?: string; hidden?: boolean } = {}): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (opts.hidden) {
    // Eingabe nicht anzeigen (Gerätezugang)
    const r = rl as unknown as { _writeToOutput: (s: string) => void };
    r._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(s);
      else if (s === '\r\n' || s === '\n') process.stdout.write(s);
    };
  }
  const q = `${question}${opts.def ? ` [${opts.def}]` : ''}: `;
  return new Promise((resolve) =>
    rl.question(q, (a) => {
      rl.close();
      if (opts.hidden) process.stdout.write('\n');
      resolve(a.trim() || opts.def || '');
    }),
  );
}

async function setup(dir: string): Promise<void> {
  const p = paths(dir);
  mkdirSync(dir, { recursive: true });
  let current: Partial<AgentConfig> = {};
  try {
    current = loadConfig(p.config);
  } catch {
    /* erste Einrichtung */
  }
  console.log('Poker-Tracker – Einrichtung des Windows-Import-Agenten\n');
  console.log('Den Gerätezugang legst du in der App unter Einstellungen → Windows-Import-Agent an.\n');
  const serverUrl = await ask('Adresse der App (z. B. https://poker.dein-tailnet.ts.net)', {
    def: current.serverUrl,
  });
  const hasToken = existsSync(p.token);
  const tokenIn = await ask(
    hasToken ? 'Gerätezugang (leer = bisherigen behalten)' : 'Gerätezugang (beginnt mit pt_)',
    {
      hidden: true,
    },
  );
  const token = tokenIn || (hasToken ? loadToken(p.token) : '');
  if (!/^pt_[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Der Gerätezugang muss mit pt_ beginnen.');

  console.log('\nOrdner, deren Dateien hochgeladen werden sollen (z. B. Hand-Historien oder Exporte).');
  console.log('Mehrere Ordner mit ; trennen. Leer lassen = keine Ordner überwachen.');
  const folders = await ask('Ordner', { def: current.watchFolders?.map((f) => f.path).join(';') });
  const exts = await ask('Dateiendungen', {
    def: (current.watchFolders?.[0]?.extensions ?? DEFAULT_EXTENSIONS).join(';'),
  });
  const oneDrive = process.env.OneDrive ?? process.env.OneDriveConsumer;
  const backupDef = current.backupFolder ?? (oneDrive ? join(oneDrive, 'Poker-Tracker-Backups') : '');
  console.log(
    '\nOrdner für Backup-Kopien (im OneDrive-Ordner, damit OneDrive sie sichert). „-“ = keine Kopien.',
  );
  const backupFolder = await ask('Backup-Ordner', { def: backupDef });

  const config = validateConfig({
    ...DEFAULTS,
    ...current,
    serverUrl,
    watchFolders: folders
      .split(';')
      .map((f) => f.trim())
      .filter(Boolean)
      .map((path) => ({ path, recursive: true, extensions: exts.split(/[;, ]+/).filter(Boolean) })),
    backupFolder: backupFolder === '-' ? null : backupFolder || null,
  });
  for (const f of config.watchFolders)
    if (!existsSync(f.path)) console.log(`Hinweis: Ordner existiert (noch) nicht: ${f.path}`);

  process.stdout.write('\nVerbindung wird geprüft … ');
  const r = await new AgentClient(config.serverUrl, token).ping();
  console.log(`ok (Gerätezugang „${r.tokenName}“, Berechtigungen: ${r.scopes.join(', ')})`);
  saveToken(p.token, token);
  writeJsonAtomic(p.config, config);
  console.log(`\nGespeichert in ${dir}`);
  console.log(
    process.platform === 'win32' ? 'Der Gerätezugang ist mit Windows-Datenschutz (DPAPI) verschlüsselt.' : '',
  );
}

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? 'run';
  const dir = agentDir();
  const p = paths(dir);
  if (cmd === 'setup') return setup(dir);
  if (cmd === '--version' || cmd === 'version') {
    console.log(VERSION);
    return;
  }
  if (!['run', 'once', 'status'].includes(cmd)) {
    console.log('Verwendung: poker-agent [setup|run|once|status]');
    process.exitCode = 2;
    return;
  }
  const config = loadConfig(p.config);
  const token = loadToken(p.token);
  const log = createLogger(cmd === 'run' ? p.log : null, true);
  const agent = new Agent(
    cmd === 'run' ? config : { ...config, statusPort: 0 },
    token,
    loadState(p.state),
    p.state,
    log,
    VERSION,
  );
  if (cmd === 'status') {
    await agent.checkConnection();
    console.log(
      JSON.stringify({ version: VERSION, configDir: dir, ...config, connection: agent['conn'] }, null, 2),
    );
    return;
  }
  if (cmd === 'once') {
    await agent.checkConnection();
    await agent.scanOnce();
    await agent.pullOnce();
    console.log(
      JSON.stringify({ scan: agent.scanner.lastSummary, backups: agent.backups.lastSummary }, null, 2),
    );
    return;
  }
  try {
    await agent.start();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      log.error(`Der Agent läuft bereits (Statusseite http://127.0.0.1:${config.statusPort}/ ist belegt).`);
      process.exit(1);
    }
    throw err;
  }
  const stop = () => void agent.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error(`Fehler: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
