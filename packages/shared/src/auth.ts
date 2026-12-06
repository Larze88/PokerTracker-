import { z } from 'zod';

/** Mindestlänge laut Sicherheitskonzept (docs/07-sicherheit.md). */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

const username = z
  .string()
  .trim()
  .min(3, 'Benutzername: mindestens 3 Zeichen')
  .max(64, 'Benutzername: höchstens 64 Zeichen')
  .regex(/^[A-Za-z0-9._-]+$/, 'Benutzername: nur Buchstaben, Ziffern, Punkt, Unterstrich und Bindestrich');

const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Passwort: mindestens ${PASSWORD_MIN_LENGTH} Zeichen`)
  .max(PASSWORD_MAX_LENGTH, `Passwort: höchstens ${PASSWORD_MAX_LENGTH} Zeichen`);

export const setupRequestSchema = z.object({
  setupCode: z.string().trim().min(1, 'Einrichtungscode fehlt').max(32),
  username,
  password: newPassword,
});
export type SetupRequest = z.infer<typeof setupRequestSchema>;

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1, 'Benutzername fehlt').max(64),
  password: z.string().min(1, 'Passwort fehlt').max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, 'Aktuelles Passwort fehlt').max(PASSWORD_MAX_LENGTH),
  newPassword,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** Antwort von GET /api/auth/status */
export interface AuthStatus {
  /** true, solange noch kein Benutzer angelegt ist (oder ein Passwort-Reset angefordert wurde). */
  setupRequired: boolean;
  /** 'initial' = Ersteinrichtung, 'reset' = Passwort zurücksetzen über /data/reset-password */
  setupMode: 'initial' | 'reset' | null;
  authenticated: boolean;
  user: { username: string } | null;
  /** Muss bei allen schreibenden Anfragen als Header X-CSRF-Token mitgesendet werden. */
  csrfToken: string | null;
  /** true, wenn die Verbindung über HTTPS (Tailscale) läuft. */
  secureContext: boolean;
}
