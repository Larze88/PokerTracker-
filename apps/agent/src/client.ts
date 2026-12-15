/** HTTP-Zugriff auf den Poker-Tracker-Server (nur die Agent-Schnittstelle). */
import { createHash } from 'node:crypto';
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
  /** Fehler, bei denen ein späterer Versuch sinnvoll ist (Netz weg, Server startet neu …) */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export interface RemoteBackup {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  trigger: string;
  pickedUpAt: string | null;
}

export interface UploadResult {
  duplicate: boolean;
  file: { id: number; status: string; message: string | null };
}

export class AgentClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${this.token}`, ...(init.headers as Record<string, string>) },
        signal: AbortSignal.timeout(5 * 60_000),
      });
    } catch (err) {
      throw new ApiError(0, `Server nicht erreichbar (${err instanceof Error ? err.message : String(err)})`);
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body.error?.message) msg = body.error.message;
      } catch {
        /* keine JSON-Antwort */
      }
      if (res.status === 401) msg = `Gerätezugang ungültig oder widerrufen (${msg})`;
      if (res.status === 403) msg = `Gerätezugang hat keine Berechtigung dafür (${msg})`;
      throw new ApiError(res.status, msg);
    }
    return res;
  }

  async ping(): Promise<{ tokenName: string; scopes: string[] }> {
    return (await (await this.request('/api/agent/ping', { method: 'POST' })).json()) as {
      tokenName: string;
      scopes: string[];
    };
  }

  async upload(data: Buffer, fileName: string, clientPath: string): Promise<UploadResult> {
    const res = await this.request('/api/agent/files', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(fileName),
        'x-client-path': encodeURIComponent(clientPath),
      },
      body: new Uint8Array(data),
    });
    return (await res.json()) as UploadResult;
  }

  async listBackups(): Promise<RemoteBackup[]> {
    return (await (await this.request('/api/agent/backups')).json()) as RemoteBackup[];
  }

  /** Lädt ein Backup herunter und prüft die Prüfsumme, bevor die Datei ihren endgültigen Namen bekommt. */
  async downloadBackup(b: RemoteBackup, target: string): Promise<void> {
    const res = await this.request(`/api/agent/backups/${encodeURIComponent(b.fileName)}`);
    if (!res.body) throw new ApiError(0, 'Leere Antwort beim Herunterladen');
    const part = `${target}.part`;
    const hash = createHash('sha256');
    const body = Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
    body.on('data', (c: Buffer) => hash.update(c));
    try {
      await pipeline(body, createWriteStream(part));
      const sha = hash.digest('hex');
      if (sha !== b.sha256)
        throw new ApiError(0, `Prüfsumme von ${b.fileName} stimmt nicht – Download wird wiederholt.`);
      renameSync(part, target);
    } catch (err) {
      rmSync(part, { force: true });
      throw err;
    }
  }

  async markPickedUp(fileName: string): Promise<void> {
    await this.request(`/api/agent/backups/${encodeURIComponent(fileName)}/picked-up`, { method: 'POST' });
  }
}
