import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { isValidTimeZone } from './lib/time.js';

export interface AppConfig {
  appVersion: string;
  dataDir: string;
  dbFile: string;
  backupDir: string;
  /** Notfall-Wiederherstellung: eine hier abgelegte Backup-Datei wird beim Start eingespielt. */
  restoreDir: string;
  /** Liegt diese Datei vor, startet die App im Passwort-Reset-Modus. */
  resetPasswordFile: string;
  migrationsDir: string;
  webDistDir: string;
  host: string;
  port: number;
  timezone: string;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /**
   * Anfragen von 127.0.0.1 kommen im Add-on ausschließlich über `tailscale serve` (HTTPS).
   * Dann werden Cookies mit `Secure` gesetzt. Direkte LAN-Anfragen (HTTP) kommen nie von Loopback.
   */
  loopbackIsHttps: boolean;
}

/** Optionen aus der Add-on-Konfiguration (/data/options.json, vom Supervisor geschrieben). */
interface AddonOptions {
  timezone?: string;
  log_level?: string;
}

const here = fileURLToPath(new URL('.', import.meta.url));
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = resolve(env.POKER_DATA_DIR ?? '/data');
  const optionsFile = join(dataDir, 'options.json');
  const options: AddonOptions = existsSync(optionsFile)
    ? (JSON.parse(readFileSync(optionsFile, 'utf8')) as AddonOptions)
    : {};

  const timezone = options.timezone ?? env.POKER_TIMEZONE ?? 'Europe/Berlin';
  if (!isValidTimeZone(timezone)) throw new Error(`Ungültige Zeitzone in der Konfiguration: ${timezone}`);

  const logLevelRaw = options.log_level ?? env.POKER_LOG_LEVEL ?? 'info';
  const logLevel = (LOG_LEVELS as readonly string[]).includes(logLevelRaw)
    ? (logLevelRaw as AppConfig['logLevel'])
    : 'info';

  const port = Number(env.POKER_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`Ungültiger Port: ${env.POKER_PORT}`);

  return {
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    dataDir,
    dbFile: join(dataDir, 'db', 'poker.db'),
    backupDir: join(dataDir, 'backups'),
    restoreDir: resolve(env.POKER_RESTORE_DIR ?? join(dataDir, 'restore')),
    resetPasswordFile: resolve(env.POKER_RESET_PASSWORD_FILE ?? join(dataDir, 'reset-password')),
    // Gleiche relative Lage in src/ (Entwicklung) und dist/ (Add-on)
    migrationsDir: resolve(env.POKER_MIGRATIONS_DIR ?? join(here, '..', 'migrations')),
    webDistDir: resolve(env.POKER_WEB_DIST ?? join(here, '..', '..', 'web', 'dist')),
    host: env.POKER_HOST ?? '0.0.0.0',
    port,
    timezone,
    logLevel,
    loopbackIsHttps: (env.POKER_LOOPBACK_IS_HTTPS ?? 'true') === 'true',
  };
}
