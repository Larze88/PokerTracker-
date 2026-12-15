import { createReadStream } from 'node:fs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { conflictResolutionSchema, pasteInputSchema } from '@poker/shared';
import { z } from 'zod';
import { badRequest, notFound } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';
import type { TokenService } from '../tokens/service.js';
import { MAX_IMPORT_BYTES, type ImportService } from './service.js';
import { TEMPLATES, templateCsv } from './templates.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

function fileName(req: FastifyRequest): string {
  const raw = req.headers['x-file-name'];
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v) throw badRequest('Dateiname fehlt (Header X-File-Name).');
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function bodyBuffer(req: FastifyRequest): Buffer {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Die Datei ist leer.');
  return req.body;
}

/** RFC 5987: Dateiname mit Umlauten im Download-Header */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function registerImportRoutes(
  app: FastifyInstance,
  imports: ImportService,
  tokens: TokenService,
): void {
  // Rohdaten-Upload (Browser und Agent senden die Datei unverändert als Body)
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: MAX_IMPORT_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post('/api/import/upload', { bodyLimit: MAX_IMPORT_BYTES }, async (req) =>
    imports.receive({ buffer: bodyBuffer(req), name: fileName(req), channel: 'upload' }),
  );
  app.post('/api/import/paste', { bodyLimit: 6 * 1024 * 1024 }, async (req) => {
    const input = parseInput(pasteInputSchema, req.body);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    return imports.receive({
      buffer: Buffer.from(input.text, 'utf8'),
      name: input.name ?? `eingefuegt-${stamp}.txt`,
      channel: 'paste',
    });
  });
  app.get('/api/import/files', async (req) => {
    const q = parseInput(
      z.object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return imports.listFiles(q.limit, q.offset);
  });
  app.get('/api/import/files/:id', async (req) => imports.getFile(parseInput(idParam, req.params).id));
  app.get('/api/import/files/:id/original', async (req, reply) => {
    const f = imports.original(parseInput(idParam, req.params).id);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', contentDisposition(f.name));
    return reply.send(createReadStream(f.path));
  });
  app.post('/api/import/files/:id/reprocess', async (req) =>
    imports.reprocess(parseInput(idParam, req.params).id),
  );
  app.get('/api/import/errors', async (req) =>
    imports.listErrors((req.query as { all?: string }).all !== '1'),
  );
  app.post('/api/import/errors/:id/ignore', async (req) => {
    imports.ignoreError(parseInput(idParam, req.params).id);
    return { ok: true };
  });
  app.get('/api/import/conflicts', async () => imports.listConflicts());
  app.post('/api/import/conflicts/:id', async (req) => {
    const { action } = parseInput(conflictResolutionSchema, req.body);
    imports.resolveConflict(parseInput(idParam, req.params).id, action);
    return { ok: true };
  });
  app.get('/api/import/templates/:file', async (req, reply) => {
    const file = (req.params as { file: string }).file;
    const def = TEMPLATES.find((t) => `vorlage-${t.key}.csv` === file);
    if (!def) throw notFound('Vorlage');
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', contentDisposition(file));
    return templateCsv(def);
  });

  // Geräte-Tokens (Verwaltung durch angemeldeten Nutzer)
  app.get('/api/tokens', async () => tokens.list());
  app.post('/api/tokens', async (req) => tokens.create(req.body));
  app.delete('/api/tokens/:id', async (req) => {
    tokens.revoke(parseInput(idParam, req.params).id);
    return { ok: true };
  });

  // Windows-Import-Agent (Gerätetoken statt Login)
  app.post('/api/agent/ping', { config: { access: 'token' } }, async (req) => ({
    ok: true,
    tokenName: req.apiToken!.name,
    scopes: req.apiToken!.scopes,
    serverTime: new Date().toISOString(),
  }));
  app.post(
    '/api/agent/files',
    { config: { access: 'token', tokenScope: 'agent_upload' }, bodyLimit: MAX_IMPORT_BYTES },
    async (req) => {
      const rawPath = req.headers['x-client-path'];
      const clientPath = typeof rawPath === 'string' ? safeDecode(rawPath).slice(0, 500) : null;
      return imports.receive({
        buffer: bodyBuffer(req),
        name: fileName(req),
        channel: 'agent',
        clientPath,
        tokenId: req.apiToken!.id,
      });
    },
  );
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
