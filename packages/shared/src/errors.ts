/** Maschinenlesbare Fehlercodes der API. Meldungstexte sind deutsch. */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'CSRF_INVALID',
  'ORIGIN_INVALID',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'SETUP_REQUIRED',
  'SETUP_NOT_ALLOWED',
  'SETUP_CODE_INVALID',
  'INVALID_CREDENTIALS',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    /** Feldbezogene Validierungsfehler: Pfad → Meldung */
    fields?: Record<string, string>;
  };
}
