import type { FastifyInstance } from 'fastify';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  setupRequestSchema,
  type AuthStatus,
} from '@poker/shared';
import { parseInput } from '../../lib/errors.js';
import type { AuthService, ClientInfo } from './service.js';
import { clearSessionCookies, setSessionCookie } from './security.js';

export function registerAuthRoutes(app: FastifyInstance, auth: AuthService): void {
  const client = (req: { clientIp: string; headers: Record<string, unknown> }): ClientInfo => ({
    ip: req.clientIp,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  });

  app.get('/api/auth/status', { config: { access: 'public' } }, async (req): Promise<AuthStatus> => {
    const mode = auth.currentSetupMode;
    return {
      setupRequired: mode !== null,
      setupMode: mode,
      authenticated: !!req.auth,
      user: req.auth ? { username: req.auth.username } : null,
      csrfToken: req.auth?.csrfToken ?? null,
      secureContext: req.isSecure,
    };
  });

  app.post('/api/auth/setup', { config: { access: 'public', csrf: false } }, async (req, reply) => {
    const input = parseInput(setupRequestSchema, req.body);
    const session = await auth.setup(input, client(req));
    setSessionCookie(req, reply, session);
    return { ok: true, csrfToken: session.csrfToken };
  });

  app.post('/api/auth/login', { config: { access: 'public', csrf: false } }, async (req, reply) => {
    const input = parseInput(loginRequestSchema, req.body);
    const session = await auth.login(input, client(req));
    setSessionCookie(req, reply, session);
    return { ok: true, csrfToken: session.csrfToken };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    auth.logout(req.auth!);
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.post('/api/auth/logout-all', async (_req, reply) => {
    auth.logoutAll();
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.post('/api/auth/password', async (req) => {
    const input = parseInput(changePasswordRequestSchema, req.body);
    await auth.changePassword(req.auth!, input, client(req));
    return { ok: true };
  });
}
