/** Laufzeit des Agenten: Ordner-Durchläufe, Backup-Kopien, Statusseite. */
import type { Server } from 'node:http';
import { BackupPuller } from './backups.js';
import { AgentClient } from './client.js';
import type { AgentConfig } from './config.js';
import type { Logger } from './log.js';
import { Scanner } from './scanner.js';
import { saveState, type AgentState } from './state.js';
import { startStatusServer } from './status.js';

export class Agent {
  readonly scanner: Scanner;
  readonly backups: BackupPuller;
  private timers: NodeJS.Timeout[] = [];
  private server: Server | null = null;
  private scanning = false;
  private pulling = false;
  private conn = { ok: false, message: 'noch nicht geprüft', checkedAt: null as string | null };
  readonly startedAt = new Date().toISOString();
  private readonly client: AgentClient;

  constructor(
    readonly config: AgentConfig,
    token: string,
    state: AgentState,
    stateFile: string,
    private readonly log: Logger,
    private readonly version: string,
    fetchImpl: typeof fetch = fetch,
  ) {
    const client = new AgentClient(config.serverUrl, token, fetchImpl);
    this.client = client;
    this.scanner = new Scanner(config, state, client, log, () => saveState(stateFile, state));
    this.backups = new BackupPuller(config, client, log);
  }

  async checkConnection(): Promise<boolean> {
    try {
      const r = await this.client.ping();
      const missing = [
        this.config.watchFolders.length && !r.scopes.includes('agent_upload') ? '„Dateien hochladen“' : null,
        this.config.backupFolder && !r.scopes.includes('backup_pull') ? '„Backups abholen“' : null,
      ].filter(Boolean);
      this.conn = {
        ok: missing.length === 0,
        message: missing.length
          ? `verbunden als „${r.tokenName}“, aber Berechtigung fehlt: ${missing.join(', ')}`
          : `verbunden als „${r.tokenName}“`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      this.conn = {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        checkedAt: new Date().toISOString(),
      };
    }
    return this.conn.ok;
  }

  async scanOnce(): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    try {
      await this.scanner.scan();
    } catch (err) {
      this.log.error(`Durchlauf fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.scanning = false;
    }
  }

  async pullOnce(): Promise<void> {
    if (this.pulling) return;
    this.pulling = true;
    try {
      await this.backups.pull();
    } finally {
      this.pulling = false;
    }
  }

  async start(): Promise<void> {
    if (this.config.statusPort) {
      this.server = await startStatusServer(this.config.statusPort, {
        version: this.version,
        startedAt: this.startedAt,
        config: this.config,
        scanner: this.scanner,
        backups: this.backups,
        log: this.log,
        connection: () => this.conn,
      });
      this.log.info(`Statusseite: http://127.0.0.1:${this.config.statusPort}/`);
    }
    await this.checkConnection();
    this.log.info(`Agent gestartet – Server ${this.config.serverUrl}: ${this.conn.message}`);
    void this.scanOnce();
    void this.pullOnce();
    this.timers.push(setInterval(() => void this.scanOnce(), this.config.scanIntervalSeconds * 1000));
    this.timers.push(setInterval(() => void this.pullOnce(), this.config.backupIntervalMinutes * 60_000));
    this.timers.push(setInterval(() => void this.checkConnection(), 10 * 60_000));
  }

  async stop(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
