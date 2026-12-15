import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Account,
  BalancePoint,
  BankrollOverview,
  Catalog,
  Dashboard,
  Goal,
  ParentSessionDetail,
  Platform,
  SessionPage,
  StatsResponse,
  TransactionPage,
} from '@poker/shared';
import { api } from './client';

export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useCatalog = () =>
  useQuery({ queryKey: ['catalog'], queryFn: () => api<Catalog>('/catalog'), staleTime: 60_000 });
export const usePlatforms = () =>
  useQuery({ queryKey: ['platforms'], queryFn: () => api<Platform[]>('/platforms') });
export const useDashboard = () =>
  useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard') });
export const useBankroll = () =>
  useQuery({ queryKey: ['bankroll'], queryFn: () => api<BankrollOverview>('/bankroll') });
export const useAccount = (id: number) =>
  useQuery({ queryKey: ['account', id], queryFn: () => api<Account>(`/accounts/${id}`) });
export const useBalanceHistory = (bucket: string, accountId?: number) =>
  useQuery({
    queryKey: ['bankroll-history', bucket, accountId],
    queryFn: () => api<BalancePoint[]>(`/bankroll/history${qs({ bucket, accountId })}`),
  });
export const useTransactions = (params: Record<string, string | number | undefined>) =>
  useQuery({
    queryKey: ['transactions', params],
    queryFn: () => api<TransactionPage>(`/transactions${qs(params)}`),
    placeholderData: (prev) => prev,
  });
export const useSessions = (params: Record<string, string | number | undefined>) =>
  useQuery({
    queryKey: ['sessions', params],
    queryFn: () => api<SessionPage>(`/sessions${qs(params)}`),
    placeholderData: (prev) => prev,
  });
export const useSession = (id: number) =>
  useQuery({ queryKey: ['session', id], queryFn: () => api<ParentSessionDetail>(`/sessions/${id}`) });
export const useStats = (params: Record<string, string | undefined>) =>
  useQuery({
    queryKey: ['stats', params],
    queryFn: () => api<StatsResponse>(`/stats${qs(params)}`),
    placeholderData: (prev) => prev,
  });
export const useGoals = () => useQuery({ queryKey: ['goals'], queryFn: () => api<Goal[]>('/goals') });

/**
 * Schreibende Anfrage. Nach Erfolg werden alle Daten neu geladen –
 * Buchungen wirken auf Bankroll, Statistik, Ziele und Dashboard zugleich.
 */
export function useSave<TBody, TResult = unknown>(method: string, path: string | ((b: TBody) => string)) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) =>
      api<TResult>(typeof path === 'function' ? path(body) : path, {
        method,
        ...(method === 'DELETE' ? {} : { body }),
      }),
    onSuccess: () => qc.invalidateQueries(),
  });
}
