import type { FastifyInstance } from 'fastify';
import type { HealthResponse, SystemInfo } from '@poker/shared';
import type { AppConfig } from '../../config.js';
import type { Db } from '../../db/connection.js';
import { currentSchemaVersion } from '../../db/migrate.js';

export function registerSystemRoutes(
  app: FastifyInstance,
  deps: { config: AppConfig; db: Db; startedAt: string },
) {
  app.get('/api/health', { config: { access: 'public' } }, async (): Promise<HealthResponse> => {
    deps.db.prepare('SELECT 1').get();
    return { status: 'ok' };
  });

  app.get('/api/system/info', async (): Promise<SystemInfo> => ({
    appVersion: deps.config.appVersion,
    schemaVersion: currentSchemaVersion(deps.db),
    timezone: deps.config.timezone,
    nodeVersion: process.version,
    startedAt: deps.startedAt,
  }));
}
