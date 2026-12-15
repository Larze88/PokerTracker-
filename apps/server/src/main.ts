import { mkdirSync } from 'node:fs';
import { loadConfig } from './config.js';
import { closeDatabase, openDatabase } from './db/connection.js';
import { loadMigrations, migrate } from './db/migrate.js';
import { recoverFromSnapshotIfNeeded } from './db/snapshot-recovery.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const config = loadConfig();
  mkdirSync(config.dataDir, { recursive: true });
  const recovered = recoverFromSnapshotIfNeeded(config.dbFile);
  const db = openDatabase(config.dbFile);

  const result = await migrate(db, loadMigrations(config.migrationsDir), { backupDir: config.backupDir });
  const { app, services } = await buildApp({ config, db });
  if (recovered)
    app.log.warn('Datenbank fehlte – aus dem Snapshot des Home-Assistant-Backups wiederhergestellt.');
  if (result.backupFile) app.log.info(`Sicherung vor Migration: ${result.backupFile}`);
  app.log.info(
    `Poker-Tracker ${config.appVersion} · Schema v${result.schemaVersion}` +
      (result.applied.length ? ` (neu angewendet: ${result.applied.join(', ')})` : '') +
      ` · Zeitzone ${config.timezone}`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info(`${signal} empfangen – fahre herunter`);
    const force = setTimeout(() => process.exit(1), 20_000);
    try {
      await app.close();
    } finally {
      closeDatabase(db);
      clearTimeout(force);
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
  services.backups.start();
}

main().catch((err) => {
  console.error('Start fehlgeschlagen:', err instanceof Error ? err.message : err);
  process.exit(1);
});
