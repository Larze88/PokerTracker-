import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiErrorBody } from '@poker/shared';
import type { AppConfig } from './config.js';
import type { Db } from './db/connection.js';
import { HttpError } from './lib/errors.js';
import { nowIso, HOUR } from './lib/time.js';
import { AuthRepository } from './modules/auth/repository.js';
import { AuthService } from './modules/auth/service.js';
import { registerSecurity } from './modules/auth/security.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerSystemRoutes } from './modules/system/routes.js';
import { BankrollService } from './modules/bankroll/service.js';
import { CatalogService } from './modules/catalog/service.js';
import { registerCoreRoutes, type CoreServices } from './modules/core-routes.js';
import { SessionService } from './modules/sessions/service.js';
import { StatsService } from './modules/stats/service.js';
import { registerImportRoutes } from './modules/import/routes.js';
import { ImportService } from './modules/import/service.js';
import { TokenService } from './modules/tokens/service.js';
import { BackupService } from './modules/backup/service.js';
import { registerBackupRoutes } from './modules/backup/routes.js';
import { loadMigrations } from './db/migrate.js';
import { ExportService } from './modules/export/xlsx.js';
import { contentDisposition } from './modules/import/routes.js';

export interface BuildAppOptions {
  config: AppConfig;
  db: Db;
  logger?: FastifyServerOptions['logger'];
  clock?: () => Date;
}

export interface BuiltApp {
  app: FastifyInstance;
  auth: AuthService;
  services: CoreServices & { imports: ImportService; tokens: TokenService; backups: BackupService };
}

export async function buildApp({ config, db, logger, clock }: BuildAppOptions): Promise<BuiltApp> {
  const app = Fastify({
    logger: logger ?? { level: config.logLevel },
    trustProxy: false,
    bodyLimit: 1024 * 1024,
    // Einzelne Anfragen nur im Debug-Modus protokollieren – hält das Add-on-Log übersichtlich
    logController: new LogController({ disableRequestLogging: config.logLevel !== 'debug' }),
  });

  const auth = new AuthService(new AuthRepository(db), {
    resetPasswordFile: config.resetPasswordFile,
    logger: { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m) },
    ...(clock ? { clock } : {}),
  });
  auth.init();
  const cleanupTimer = setInterval(() => auth.cleanup(), HOUR);
  cleanupTimer.unref();
  app.addHook('onClose', async () => clearInterval(cleanupTimer));

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        // bewusst KEIN upgrade-insecure-requests: der optionale LAN-Zugang läuft über HTTP
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    hsts: false, // HTTPS terminiert Tailscale; HSTS würde den LAN-Zugang (HTTP) nicht betreffen, bringt hier aber nichts
  });

  const tokens = new TokenService(db, { now: () => nowIso(clock ? clock() : new Date()) });
  registerSecurity(app, auth, {
    loopbackIsHttps: config.loopbackIsHttps,
    resolveToken: (t) => tokens.resolve(t),
  });

  app.setErrorHandler((error, req, reply) => {
    let status = 500;
    let body: ApiErrorBody = { error: { code: 'INTERNAL_ERROR', message: 'Interner Fehler.' } };
    if (error instanceof HttpError) {
      status = error.statusCode;
      body = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.fields ? { fields: error.fields } : {}),
        },
      };
      if (error.headers) reply.headers(error.headers);
    } else if (typeof (error as { statusCode?: number }).statusCode === 'number') {
      const e = error as { statusCode: number; message: string };
      status = e.statusCode;
      if (status === 413) body = { error: { code: 'VALIDATION_FAILED', message: 'Anfrage ist zu groß.' } };
      else if (status < 500) body = { error: { code: 'VALIDATION_FAILED', message: 'Ungültige Anfrage.' } };
    }
    if (status >= 500) req.log.error(error);
    reply.status(status).send(body);
  });

  registerSystemRoutes(app, { config, db, startedAt: nowIso() });
  registerAuthRoutes(app, auth);

  const svcOpts = { timezone: config.timezone, now: () => nowIso(clock ? clock() : new Date()) };
  const catalog = new CatalogService(db, svcOpts);
  const bankroll = new BankrollService(db, svcOpts);
  const sessions = new SessionService(db, svcOpts);
  const stats = new StatsService(db, sessions.games, bankroll, svcOpts);
  const imports = new ImportService(db, sessions, { ...svcOpts, dataDir: config.dataDir });
  const backups = new BackupService(db, {
    dataDir: config.dataDir,
    backupDir: config.backupDir,
    restoreDir: config.restoreDir,
    appVersion: config.appVersion,
    timezone: config.timezone,
    migrations: loadMigrations(config.migrationsDir),
    now: svcOpts.now,
    logger: { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (m) => app.log.error(m) },
  });
  app.addHook('onClose', async () => backups.stop());
  const services = { catalog, bankroll, sessions, stats, imports, tokens, backups };
  registerCoreRoutes(app, services);
  registerImportRoutes(app, imports, tokens);
  registerBackupRoutes(app, backups, config.backupDir);
  const exporter = new ExportService(db, bankroll, sessions, { ...svcOpts, appVersion: config.appVersion });
  app.get('/api/export/xlsx', async (req, reply) => {
    const body = await exporter.workbook(req.query);
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', contentDisposition(exporter.fileName(req.query)))
      .send(body);
  });

  // Frontend (gebaute PWA) ausliefern, falls vorhanden
  const hasWeb = existsSync(join(config.webDistDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      wildcard: false,
      setHeaders(res, path) {
        if (/[\\/]assets[\\/]/.test(path)) res.header('Cache-Control', 'public, max-age=31536000, immutable');
        else res.header('Cache-Control', 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || !hasWeb || req.method !== 'GET') {
      const body: ApiErrorBody = { error: { code: 'NOT_FOUND', message: 'Nicht gefunden.' } };
      return reply.status(404).send(body);
    }
    // SPA-Routing: unbekannte Pfade liefern die App aus
    reply.header('Cache-Control', 'no-cache');
    return reply.sendFile('index.html');
  });

  return { app, auth, services };
}
