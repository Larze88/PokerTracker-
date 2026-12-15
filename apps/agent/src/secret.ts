/**
 * Sichere Ablage des Gerätezugangs.
 * Windows: DPAPI (CurrentUser) über PowerShell – die Datei ist nur für denselben Windows-Benutzer
 * auf demselben PC entschlüsselbar. Andere Systeme (nur Entwicklung/Tests): Datei mit Rechten 0600.
 * Das Token wird über stdin übergeben, nie über die Kommandozeile (wäre in der Prozessliste sichtbar).
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const PS_PROTECT = `
Add-Type -AssemblyName System.Security
$plain = [Console]::In.ReadToEnd().Trim()
$bytes = [Text.Encoding]::UTF8.GetBytes($plain)
$enc = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
[Convert]::ToBase64String($enc)`;

const PS_UNPROTECT = `
Add-Type -AssemblyName System.Security
$b64 = [Console]::In.ReadToEnd().Trim()
$dec = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($b64), $null, 'CurrentUser')
[Text.Encoding]::UTF8.GetString($dec)`;

function powershell(script: string, input: string): string {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  });
  if (r.status !== 0)
    throw new Error(
      `Windows-Datenschutz (DPAPI) fehlgeschlagen: ${(r.stderr || r.error?.message || '').trim()}`,
    );
  return r.stdout.trim();
}

export function saveToken(file: string, token: string, platform = process.platform): void {
  if (platform === 'win32') writeFileSync(file, `dpapi:${powershell(PS_PROTECT, token)}\n`, { mode: 0o600 });
  else {
    writeFileSync(file, `plain:${token}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  }
}

export function loadToken(file: string): string {
  if (!existsSync(file))
    throw new Error('Kein Gerätezugang gespeichert. Bitte „poker-agent setup“ ausführen.');
  const raw = readFileSync(file, 'utf8').trim();
  if (raw.startsWith('dpapi:')) return powershell(PS_UNPROTECT, raw.slice(6));
  if (raw.startsWith('plain:')) return raw.slice(6);
  throw new Error('token.dat ist beschädigt. Bitte „poker-agent setup“ erneut ausführen.');
}
