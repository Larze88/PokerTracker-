import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id mit OWASP-Mindestparametern (m = 19 MiB, t = 2, p = 1).
 * @node-rs/argon2 verwendet Argon2id als Standardalgorithmus.
 */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;
/** Hash zum Zeitausgleich, wenn der Benutzername nicht existiert. */
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('dummy-password-for-timing');
  return dummyHash;
}
