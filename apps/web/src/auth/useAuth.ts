import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { AuthStatus } from '@poker/shared';
import { api, setCsrfToken, UNAUTHENTICATED_EVENT } from '../api/client';

export const AUTH_KEY = ['auth', 'status'] as const;

export function useAuthStatus() {
  const qc = useQueryClient();
  useEffect(() => {
    const onUnauth = () => void qc.invalidateQueries({ queryKey: AUTH_KEY });
    window.addEventListener(UNAUTHENTICATED_EVENT, onUnauth);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, onUnauth);
  }, [qc]);

  return useQuery({
    queryKey: AUTH_KEY,
    queryFn: async () => {
      const status = await api<AuthStatus>('/auth/status');
      setCsrfToken(status.csrfToken);
      return status;
    },
    staleTime: 60_000,
  });
}

/** Nach Login/Setup/Logout: Status neu laden und alle Daten-Caches verwerfen. */
export function useRefreshAuth() {
  const qc = useQueryClient();
  return async () => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    await qc.invalidateQueries({ queryKey: AUTH_KEY });
  };
}
