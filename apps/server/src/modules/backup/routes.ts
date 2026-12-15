import { createReadStream, createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { restoreConfirmSchema } from '@poker/shared';
import { z } from 'zod';
import { badRequest } from '../../lib/audit.js';
import { HttpError, parseInput } from '../../lib/errors.js';
import { contentDisposition } from '../import/routes.js';
import type { BackupService } from './service.js';

const MAX_UPLOAD_BYTES = 4 * 1024 ** 3;
const fileParam = z.object({ file: z.string().min(1).max(200) });

export function registerBackupRoutes(app: FastifyInstance, backups: BackupService, backupDir: string): void {
  // Backup-Uploads können groß sein – als Datenstrom direkt auf die Platte, nicht in den Arbeitsspeicher
  app.addContentTypeParser(['application/gzip', 'application/x-gzip'], (_req, payload, done) =>
    done(null, payload),
  );

  const send = (reply: FastifyReply, file: string) => {
    const { path, size } = backups.filePath(file);
    return reply
      .header('Content-Type', 'application/gzip')
      .header('Content-Length', size)
      .header('Content-Disposition', contentDisposition(file))
      .send(createReadStream(path));
  };

  app.get('/api/backups', async () => backups.overview());
  app.post('/api/backups', async () => backups.create('manual'));
  app.put('/api/backups/settings', async (req) => backups.setSettings(req.body));
  app.get('/api/backups/:file/download', async (req, reply) =>
    send(reply, parseInput(fileParam, req.params).file),
  );
  app.delete('/api/backups/:file', async (req) => {
    backups.delete(parseInput(fileParam, req.params).file);
    return { ok: true };
  });
  app.post('/api/backups/:file/restore', async (req) => {
    parseInput(restoreConfirmSchema, req.body);
    return backups.restore(parseInput(fileParam, req.params).file);
  });
  app.post('/api/backups/upload', async (req) => {
    const body = req.body as Readable | undefined;
    if (!body || typeof (body as Readable).pipe !== 'function')
      throw badRequest('Bitte eine Backup-Datei (.tar.gz) hochladen.');
    mkdirSync(backupDir, { recursive: true });
    const tmp = join(backupDir, `upload-${Date.now()}.upload`);
    let total = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        total += chunk.length;
        if (total > MAX_UPLOAD_BYTES)
          cb(new HttpError(413, 'VALIDATION_FAILED', 'Backup-Datei ist zu groß.'));
        else cb(null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(tmp, { mode: 0o600 }));
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
    if (total === 0) {
      rmSync(tmp, { force: true });
      throw badRequest('Die Datei ist leer.');
    }
    return backups.importUploaded(tmp);
  });

  // Windows-Agent: Backups in den OneDrive-Ordner übernehmen
  const agent = { config: { access: 'token' as const, tokenScope: 'backup_pull' as const } };
  app.get('/api/agent/backups', agent, async () =>
    backups.availableForPickup().map((b) => ({
      fileName: b.fileName,
      sizeBytes: b.sizeBytes,
      sha256: b.sha256,
      createdAt: b.startedAt,
      trigger: b.trigger,
      pickedUpAt: b.pickedUpAt,
    })),
  );
  app.get('/api/agent/backups/:file', agent, async (req, reply) =>
    send(reply, parseInput(fileParam, req.params).file),
  );
  app.post('/api/agent/backups/:file/picked-up', agent, async (req) =>
    backups.markPickedUp(parseInput(fileParam, req.params).file),
  );
}
