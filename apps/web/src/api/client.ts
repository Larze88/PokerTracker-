import type { ApiErrorBody, ErrorCode } from '@poker/shared';

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    public readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** Wird ausgelöst, wenn der Server eine Anfrage wegen fehlender Anmeldung ablehnt. */
export const UNAUTHENTICATED_EVENT = 'pt:unauthenticated';

/** Lädt eine Datei unverändert (Rohbytes) hoch. */
export function uploadFile<T>(
  path: string,
  file: File,
  contentType = 'application/octet-stream',
): Promise<T> {
  return api<T>(path, {
    method: 'POST',
    raw: file,
    headers: { 'Content-Type': contentType, 'X-File-Name': encodeURIComponent(file.name) },
  });
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; raw?: Blob; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(init.raw !== undefined
        ? { body: init.raw }
        : init.body !== undefined
          ? { body: JSON.stringify(init.body) }
          : {}),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Server nicht erreichbar. Besteht eine Verbindung (Tailscale)?');
  }

  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    if (res.status === 401 && !path.startsWith('/auth/'))
      window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
    throw new ApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Fehler ${res.status}`,
      err?.fields,
    );
  }
  return data as T;
}
