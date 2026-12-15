import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadToken, saveToken } from '../src/secret.js';
import { tempDir } from '../../server/test/helpers.js';

// Läuft nur unter Windows (CI-Job „agent-windows“): prüft die echte DPAPI-Verschlüsselung.
describe.runIf(process.platform === 'win32')('DPAPI', () => {
  it('Token wird verschlüsselt gespeichert und wieder gelesen', () => {
    const file = join(tempDir(), 'token.dat');
    const token = 'pt_TestTokenFuerDpapi_1234567890abcdef';
    saveToken(file, token);
    const raw = readFileSync(file, 'utf8');
    expect(raw.startsWith('dpapi:')).toBe(true);
    expect(raw).not.toContain(token);
    expect(loadToken(file)).toBe(token);
  });
});
