/** Antwort von GET /api/health (ohne Login erreichbar, keine Details). */
export interface HealthResponse {
  status: 'ok';
}

/** Antwort von GET /api/system/info (nur mit Login). */
export interface SystemInfo {
  appVersion: string;
  schemaVersion: number;
  timezone: string;
  nodeVersion: string;
  startedAt: string;
}

/** Stammdaten-Codes (Seed in Migration 001). */
export const VARIANT_CODES = ['NLH', 'PLO'] as const;
export const FORMAT_CODES = ['CASH', 'MTT', 'SNG', 'SPIN'] as const;
export const PLATFORM_KINDS = ['online', 'live', 'home'] as const;
