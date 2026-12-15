/** HTTP-Routen für Stammdaten, Bankroll, Sessions, Statistik, Ziele und Dashboard. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseInput } from '../lib/errors.js';
import type { BankrollService } from './bankroll/service.js';
import type { CatalogService } from './catalog/service.js';
import type { SessionService } from './sessions/service.js';
import { bucketQuerySchema, type StatsService } from './stats/service.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const twoIds = z.object({ id: z.coerce.number().int().positive(), pid: z.coerce.number().int().positive() });
const id = (params: unknown) => parseInput(idParam, params).id;

export interface CoreServices {
  catalog: CatalogService;
  bankroll: BankrollService;
  sessions: SessionService;
  stats: StatsService;
}

export function registerCoreRoutes(app: FastifyInstance, s: CoreServices): void {
  // Stammdaten
  app.get('/api/catalog', async () => s.catalog.catalog());
  app.get('/api/platforms', async () => s.catalog.listPlatforms());
  app.post('/api/platforms', async (req) => s.catalog.createPlatform(req.body as never));
  app.put('/api/platforms/:id', async (req) => s.catalog.updatePlatform(id(req.params), req.body as never));
  app.delete('/api/platforms/:id', async (req) => {
    s.catalog.deletePlatform(id(req.params));
    return { ok: true };
  });

  // Bankroll
  app.get('/api/bankroll', async () => s.bankroll.overview());
  app.get('/api/bankroll/history', async (req) => {
    const q = parseInput(bucketQuerySchema, req.query);
    return s.bankroll.history(q.bucket, q.accountId);
  });
  app.put('/api/bankroll/thresholds', async (req) => s.bankroll.setThresholds(req.body as never));
  app.get('/api/accounts', async () => s.bankroll.listAccounts());
  app.post('/api/accounts', async (req) => s.bankroll.createAccount(req.body as never));
  app.get('/api/accounts/:id', async (req) => s.bankroll.getAccount(id(req.params)));
  app.put('/api/accounts/:id', async (req) => s.bankroll.updateAccount(id(req.params), req.body as never));
  app.delete('/api/accounts/:id', async (req) => {
    s.bankroll.deleteAccount(id(req.params));
    return { ok: true };
  });
  app.post('/api/accounts/:id/reconcile', async (req) =>
    s.bankroll.reconcile(id(req.params), req.body as never),
  );
  app.get('/api/transactions', async (req) => s.bankroll.listTransactions(req.query));
  app.post('/api/transactions', async (req) => s.bankroll.createTransaction(req.body as never));
  app.put('/api/transactions/:id', async (req) =>
    s.bankroll.updateTransaction(id(req.params), req.body as never),
  );
  app.delete('/api/transactions/:id', async (req) => {
    s.bankroll.deleteTransaction(id(req.params));
    return { ok: true };
  });
  app.post('/api/transfers', async (req) => s.bankroll.createTransfer(req.body as never));

  // Sessions
  app.get('/api/sessions', async (req) => s.sessions.list(req.query));
  app.post('/api/sessions', async (req) => s.sessions.create(req.body as never));
  app.get('/api/sessions/:id', async (req) => s.sessions.get(id(req.params)));
  app.put('/api/sessions/:id', async (req) => s.sessions.update(id(req.params), req.body as never));
  app.delete('/api/sessions/:id', async (req) => {
    s.sessions.delete(id(req.params));
    return { ok: true };
  });
  app.get('/api/sessions/:id/history', async (req) => s.sessions.history('parent_session', id(req.params)));

  app.post('/api/cash-games', async (req) => s.sessions.createCash(req.body as never));
  app.get('/api/cash-games/:id', async (req) => s.sessions.getCash(id(req.params)));
  app.put('/api/cash-games/:id', async (req) => s.sessions.updateCash(id(req.params), req.body as never));
  app.delete('/api/cash-games/:id', async (req) => {
    s.sessions.deleteCash(id(req.params));
    return { ok: true };
  });
  app.get('/api/cash-games/:id/history', async (req) => s.sessions.history('game_session', id(req.params)));

  app.post('/api/tournament-entries', async (req) => s.sessions.createEntry(req.body as never));
  app.get('/api/tournament-entries/:id', async (req) => s.sessions.getEntry(id(req.params)));
  app.put('/api/tournament-entries/:id', async (req) =>
    s.sessions.updateEntry(id(req.params), req.body as never),
  );
  app.delete('/api/tournament-entries/:id', async (req) => {
    s.sessions.deleteEntry(id(req.params));
    return { ok: true };
  });
  app.get('/api/tournament-entries/:id/history', async (req) =>
    s.sessions.history('tournament_entry', id(req.params)),
  );

  // Statistik, Ziele, Dashboard
  app.get('/api/stats', async (req) => s.stats.stats(req.query));
  app.get('/api/dashboard', async () => s.stats.dashboard());
  app.get('/api/goals', async () => s.stats.listGoals(true));
  app.post('/api/goals', async (req) => s.stats.createGoal(req.body as never));
  app.put('/api/goals/:id', async (req) => s.stats.updateGoal(id(req.params), req.body as never));
  app.delete('/api/goals/:id', async (req) => {
    s.stats.deleteGoal(id(req.params));
    return { ok: true };
  });
  app.post('/api/goals/:id/progress', async (req) => s.stats.addProgress(id(req.params), req.body));
  app.delete('/api/goals/:id/progress/:pid', async (req) => {
    const p = parseInput(twoIds, req.params);
    return s.stats.deleteProgress(p.id, p.pid);
  });
}
