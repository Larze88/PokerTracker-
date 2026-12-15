import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../../lib/errors.js';
import { safeEqual } from '../../lib/crypto.js';
import type { AuthContext, AuthService, NewSession } from './service.js';
import type { TokenContext, TokenScope } from '../tokens/service.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /**
     * 'user' (Standard): Login erforderlich. 'public': ohne Login erreichbar.
     * 'token': Geräte-Token (Windows-Agent) per `Authorization: Bearer …` mit Berechtigung `tokenScope`.
     */
    access?: 'public' | 'user' | 'token';
    tokenScope?: TokenScope;
    /** CSRF-Prüfung für schreibende Anfragen (Standard: true). */
    csrf?: boolean;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
    apiToken: TokenContext | null;
    /** Client-IP; bei Anfragen über `tailscale serve` aus X-Forwarded-For. */
    clientIp: string;
    /** true, wenn die Anfrage über HTTPS (Tailscale) kam. */
    isSecure: boolean;
  }
}

export const COOKIE_SECURE = '__Host-pt_session';
export const COOKIE_PLAIN = 'pt_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isLoopback(addr: string | undefined): boolean {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v?.split(',')[0]?.trim() || undefined;
}

/**
 * Sicherheits-Hooks für alle /api-Routen: Herkunftsprüfung, Sitzung aus Cookie, Zugriffsschutz, CSRF.
 */
export function registerSecurity(
  app: FastifyInstance,
  auth: AuthService,
  opts: { loopbackIsHttps: boolean; resolveToken?: (token: string) => TokenContext | null },
) {
  app.decorateRequest('auth', null);
  app.decorateRequest('apiToken', null);
  app.decorateRequest('clientIp', '');
  app.decorateRequest('isSecure', false);

  app.addHook('onRequest', async (req) => {
    const remote = req.socket.remoteAddress;
    const viaLocalProxy = isLoopback(remote);
    req.isSecure = viaLocalProxy && opts.loopbackIsHttps;
    req.clientIp = (viaLocalProxy && firstHeader(req.headers['x-forwarded-for'])) || remote || 'unbekannt';

    if (!req.url.startsWith('/api/')) return;
    const unsafe = !SAFE_METHODS.has(req.method);

    if (unsafe) {
      const origin = firstHeader(req.headers.origin);
      if (origin) {
        let originHost: string;
        try {
          originHost = new URL(origin).host;
        } catch {
          throw new HttpError(403, 'ORIGIN_INVALID', 'Ungültige Herkunft der Anfrage.');
        }
        const allowed = [firstHeader(req.headers.host)];
        if (viaLocalProxy) allowed.push(firstHeader(req.headers['x-forwarded-host']));
        if (!allowed.includes(originHost)) {
          req.log.warn({ origin, host: req.headers.host }, 'Anfrage mit fremder Herkunft abgelehnt');
          throw new HttpError(403, 'ORIGIN_INVALID', 'Ungültige Herkunft der Anfrage.');
        }
      }
    }

    const config = req.routeOptions.config;
    if (config.access === 'token') {
      // Geräte-Token: kein Cookie, daher auch kein CSRF-Risiko
      const header = firstHeader(req.headers.authorization) ?? '';
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      const ctx = m && opts.resolveToken ? opts.resolveToken(m[1]!) : null;
      if (!ctx) throw new HttpError(401, 'UNAUTHENTICATED', 'Gerätetoken fehlt oder ist ungültig.');
      if (config.tokenScope && !ctx.scopes.includes(config.tokenScope))
        throw new HttpError(403, 'FORBIDDEN', 'Dem Gerätetoken fehlt die nötige Berechtigung.');
      req.apiToken = ctx;
      return;
    }

    const token = req.cookies[COOKIE_SECURE] ?? req.cookies[COOKIE_PLAIN];
    req.auth = token ? auth.resolveSession(token) : null;

    if ((config.access ?? 'user') === 'user' && !req.auth) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Bitte anmelden.');
    }
    if (unsafe && req.auth && config.csrf !== false) {
      const header = firstHeader(req.headers['x-csrf-token']);
      if (!header || !safeEqual(header, req.auth.csrfToken)) {
        throw new HttpError(
          403,
          'CSRF_INVALID',
          'Sicherheitstoken fehlt oder ist ungültig. Bitte Seite neu laden.',
        );
      }
    }
  });
}

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, session: NewSession): void {
  clearSessionCookies(reply);
  reply.setCookie(req.isSecure ? COOKIE_SECURE : COOKIE_PLAIN, session.token, {
    httpOnly: true,
    secure: req.isSecure,
    sameSite: 'strict',
    path: '/',
    maxAge: session.maxAgeSeconds,
  });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(COOKIE_SECURE, { path: '/', secure: true, httpOnly: true, sameSite: 'strict' });
  reply.clearCookie(COOKIE_PLAIN, { path: '/', httpOnly: true, sameSite: 'strict' });
}
