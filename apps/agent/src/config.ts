/**
 * Konfiguration des Agenten. Liegt unter %APPDATA%\PokerTracker-Agent\config.json.
 * Der Gerätezugang (Token) steht NICHT in dieser Datei, sondern geschützt in token.dat (siehe secret.ts).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface WatchFolder {
  path: string;
  /** Unterordner einbeziehen */
  recursive: boolean;
  /** Dateiendungen (klein, mit Punkt), z. B. [".txt", ".csv", ".xlsx"] */
  extensions: string[];
}

export interface AgentConfig {
  serverUrl: string;
  watchFolders: WatchFolder[];
  /** Zielordner für Backup-Kopien, z. B. C:\Users\…\OneDrive\Poker-Backups – leer = aus */
  backupFolder: string | null;
  backupRetentionDays: number;
  /** Eine Datei wird erst hochgeladen, wenn sie so lange unverändert ist (läuft noch ein Spiel, wächst die Datei). */
  stableSeconds: number;
  scanIntervalSeconds: number;
  backupIntervalMinutes: number;
  /** Lokale Statusseite auf 127.0.0.1 (0 = aus) */
  statusPort: number;
  /** Dateien, die beim ersten Start schon älter sind, werden nur hochgeladen, wenn true */
  uploadExistingFiles: boolean;
}

export const DEFAULT_EXTENSIONS = ['.txt', '.csv', '.xlsx'];
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export const DEFAULTS: Omit<AgentConfig, 'serverUrl'> = {
  watchFolders: [],
  backupFolder: null,
  backupRetentionDays: 30,
  stableSeconds: 300,
  scanIntervalSeconds: 30,
  backupIntervalMinutes: 60,
  statusPort: 47823,
  uploadExistingFiles: true,
};

export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.POKER_AGENT_DIR) return env.POKER_AGENT_DIR;
  const base = env.APPDATA ?? join(homedir(), '.config');
  return join(base, 'PokerTracker-Agent');
}

export const paths = (dir: string) => ({
  dir,
  config: join(dir, 'config.json'),
  token: join(dir, 'token.dat'),
  state: join(dir, 'state.json'),
  log: join(dir, 'agent.log'),
});

export function validateConfig(raw: unknown): AgentConfig {
  const c = { ...DEFAULTS, ...(raw as Partial<AgentConfig>) } as AgentConfig;
  const errors: string[] = [];
  let url: URL | null = null;
  try {
    url = new URL(String(c.serverUrl));
  } catch {
    errors.push('serverUrl ist keine gültige Adresse');
  }
  if (url && url.protocol !== 'https:' && url.protocol !== 'http:')
    errors.push('serverUrl muss mit https:// beginnen');
  if (!Array.isArray(c.watchFolders)) errors.push('watchFolders muss eine Liste sein');
  else
    c.watchFolders = c.watchFolders.map((f) => ({
      path: String(f.path),
      recursive: f.recursive !== false,
      extensions: (Array.isArray(f.extensions) && f.extensions.length
        ? f.extensions
        : DEFAULT_EXTENSIONS
      ).map((e) => (String(e).startsWith('.') ? String(e) : `.${e}`).toLowerCase()),
    }));
  const num = (k: keyof AgentConfig, min: number, max: number) => {
    const v = Number(c[k]);
    if (!Number.isFinite(v) || v < min || v > max) errors.push(`${k} muss zwischen ${min} und ${max} liegen`);
    else (c as unknown as Record<string, number>)[k] = v;
  };
  num('backupRetentionDays', 1, 3650);
  num('stableSeconds', 5, 86_400);
  num('scanIntervalSeconds', 5, 3600);
  num('backupIntervalMinutes', 1, 1440);
  num('statusPort', 0, 65535);
  if (c.backupFolder === '') c.backupFolder = null;
  if (errors.length) throw new Error(`Konfiguration ungültig: ${errors.join('; ')}`);
  c.serverUrl = url!.origin;
  return c;
}

export function loadConfig(file: string): AgentConfig {
  if (!existsSync(file))
    throw new Error(`Keine Konfiguration gefunden (${file}). Bitte zuerst „poker-agent setup“ ausführen.`);
  return validateConfig(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
}

/** Atomar schreiben: erst temporäre Datei, dann umbenennen – nie eine halbe Datei. */
export function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}
