/** Lokale Statusseite (nur 127.0.0.1) – zeigt, was der Agent tut. Keine Steuerfunktionen. */
import { createServer, type Server } from 'node:http';
import type { BackupPuller } from './backups.js';
import type { AgentConfig } from './config.js';
import type { Logger } from './log.js';
import type { Scanner } from './scanner.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' }) : '–';

export interface StatusSources {
  version: string;
  startedAt: string;
  config: AgentConfig;
  scanner: Scanner;
  backups: BackupPuller;
  log: Logger;
  connection: () => { ok: boolean; message: string; checkedAt: string | null };
}

export function statusJson(s: StatusSources) {
  return {
    version: s.version,
    startedAt: s.startedAt,
    server: s.config.serverUrl,
    connection: s.connection(),
    folders: s.config.watchFolders.map((f) => f.path),
    backupFolder: s.config.backupFolder,
    lastScan: s.scanner.lastSummary,
    pending: s.scanner.pending(),
    lastBackupCopy: s.backups.lastSummary,
    log: s.log.recent().slice(-30).reverse(),
  };
}

function html(s: StatusSources): string {
  const j = statusJson(s);
  const conn = j.connection;
  const scan = j.lastScan;
  const rows = (items: [string, string][]) =>
    items.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join('');
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="refresh" content="30">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Poker-Tracker Agent</title>
<style>body{font:15px system-ui,sans-serif;background:#0b0f14;color:#e6ebf2;margin:0;padding:24px;max-width:900px}
h1{font-size:20px}h2{font-size:15px;margin-top:28px;color:#8a97a8}table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #243040;vertical-align:top}th{width:220px;color:#8a97a8;font-weight:500}
.ok{color:#3fb37f}.err{color:#e5636b}.warn{color:#d9a441}code{font-size:13px;word-break:break-all}</style></head><body>
<h1>Poker-Tracker – Windows-Import-Agent</h1>
<table>${rows([
    ['Version', esc(j.version)],
    ['Läuft seit', fmt(j.startedAt)],
    ['Server', `<code>${esc(j.server)}</code>`],
    [
      'Verbindung',
      `<span class="${conn.ok ? 'ok' : 'err'}">${esc(conn.message)}</span> (geprüft ${fmt(conn.checkedAt)})`,
    ],
    [
      'Überwachte Ordner',
      j.folders.map((f) => `<code>${esc(f)}</code>`).join('<br>') || '<span class="warn">keine</span>',
    ],
    ['Backup-Ordner (OneDrive)', j.backupFolder ? `<code>${esc(j.backupFolder)}</code>` : 'aus'],
  ])}</table>
<h2>Letzter Durchlauf</h2><table>${
    scan
      ? rows([
          ['Zeitpunkt', fmt(scan.at)],
          ['Dateien gesehen', String(scan.files)],
          ['Übertragen', String(scan.uploaded)],
          ['Bereits vorhanden', String(scan.duplicates)],
          ['Warten auf Ruhe (Datei wird noch geschrieben)', String(scan.waiting)],
          ['Fehler (wird erneut versucht)', String(scan.failed)],
          ...scan.folderErrors.map((e): [string, string] => [
            'Ordnerproblem',
            `<span class="err">${esc(e)}</span>`,
          ]),
        ])
      : '<tr><td>noch keiner</td></tr>'
  }</table>
${
  j.pending.length
    ? `<h2>Ausstehend (${j.pending.length})</h2><table>${j.pending
        .slice(0, 50)
        .map(
          (p) =>
            `<tr><td><code>${esc(p.path)}</code>${p.lastError ? `<br><span class="err">${esc(p.lastError)}</span>` : ''}</td></tr>`,
        )
        .join('')}</table>`
    : ''
}
<h2>Backup-Kopie</h2><table>${
    j.lastBackupCopy
      ? rows([
          ['Zeitpunkt', fmt(j.lastBackupCopy.at)],
          ['Kopiert', String(j.lastBackupCopy.copied.length)],
          ['Alte gelöscht', String(j.lastBackupCopy.deleted.length)],
          [
            'Fehler',
            j.lastBackupCopy.error ? `<span class="err">${esc(j.lastBackupCopy.error)}</span>` : 'keiner',
          ],
        ])
      : `<tr><td>${j.backupFolder ? 'noch keine' : 'nicht eingerichtet'}</td></tr>`
  }</table>
<h2>Protokoll</h2><table>${j.log
    .map(
      (l) =>
        `<tr><td style="width:170px">${fmt(l.at)}</td><td class="${l.level === 'error' ? 'err' : l.level === 'warn' ? 'warn' : ''}">${esc(l.msg)}</td></tr>`,
    )
    .join('')}</table>
<p style="color:#8a97a8;font-size:13px">Der Agent liest ausschließlich Dateien aus den genannten Ordnern. Er steuert keine Programme und greift nicht in Spiele ein.</p>
</body></html>`;
}

export function startStatusServer(port: number, s: StatusSources): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    // Nur lokale Aufrufe; Host-Prüfung schützt vor DNS-Rebinding
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') {
      res.writeHead(403).end();
      return;
    }
    const headers = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    };
    if (req.url === '/status.json') {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(statusJson(s)));
    } else if (req.url === '/' || req.url?.startsWith('/?')) {
      res.writeHead(200, {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      });
      res.end(html(s));
    } else res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
