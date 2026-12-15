/**
 * Minimales tar.gz (ustar) – bewusst nur reguläre Dateien.
 *
 * Eigene Implementierung statt einer Bibliothek: Backups enthalten nur Dateien, die die App selbst
 * erzeugt. Beim Lesen werden Links, Geräte, absolute Pfade und „..“ abgelehnt, damit eine
 * manipulierte Datei beim Wiederherstellen nichts außerhalb des Zielordners schreiben kann.
 */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, mkdirSync, statSync, type WriteStream } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { finished, pipeline } from 'node:stream/promises';
import { createGunzip, createGzip, type Gzip } from 'node:zlib';

const BLOCK = 512;
const SAFE_NAME = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

export class TarError extends Error {}

export function isSafeEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    SAFE_NAME.test(name) &&
    !name.split('/').some((seg) => seg === '.' || seg === '..')
  );
}

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function header(name: string, size: number, mtime: Date): Buffer {
  if (!isSafeEntryName(name)) throw new TarError(`Ungültiger Dateiname im Archiv: ${name}`);
  const h = Buffer.alloc(BLOCK, 0);
  let base = name;
  let prefix = '';
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', 155);
    if (cut <= 0 || name.length - cut - 1 > 100) throw new TarError(`Dateiname zu lang: ${name}`);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
  }
  h.write(base, 0, 100, 'utf8');
  h.write(octal(0o644, 8), 100, 'ascii');
  h.write(octal(0, 8), 108, 'ascii');
  h.write(octal(0, 8), 116, 'ascii');
  h.write(octal(size, 12), 124, 'ascii');
  h.write(octal(Math.floor(mtime.getTime() / 1000), 12), 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write('0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(octal(sum, 7) + ' ', 148, 'ascii');
  return h;
}

/** Schreibt ein tar.gz-Archiv sequenziell (speicherschonend, auch für große Dateien). */
export class TarGzWriter {
  private readonly gzip: Gzip;
  private readonly out: WriteStream;

  constructor(path: string) {
    this.gzip = createGzip({ level: 6 });
    this.out = createWriteStream(path, { mode: 0o600 });
    this.gzip.pipe(this.out);
  }

  private async write(chunk: Buffer): Promise<void> {
    if (!this.gzip.write(chunk)) await once(this.gzip, 'drain');
  }

  private async pad(size: number): Promise<void> {
    const rest = size % BLOCK;
    if (rest) await this.write(Buffer.alloc(BLOCK - rest, 0));
  }

  async addBuffer(name: string, data: Buffer, mtime = new Date()): Promise<void> {
    await this.write(header(name, data.length, mtime));
    await this.write(data);
    await this.pad(data.length);
  }

  async addFile(name: string, path: string): Promise<void> {
    const st = statSync(path);
    if (!st.isFile()) throw new TarError(`Keine reguläre Datei: ${path}`);
    await this.write(header(name, st.size, st.mtime));
    let written = 0;
    for await (const chunk of createReadStream(path)) {
      written += (chunk as Buffer).length;
      await this.write(chunk as Buffer);
    }
    if (written !== st.size) throw new TarError(`Datei hat sich beim Sichern verändert: ${path}`);
    await this.pad(st.size);
  }

  async finish(): Promise<void> {
    await this.write(Buffer.alloc(BLOCK * 2, 0));
    this.gzip.end();
    await finished(this.out);
  }

  /** Bei Fehlern: Streams schließen, ohne auf Daten zu warten. */
  abort(): void {
    this.gzip.destroy();
    this.out.destroy();
  }
}

export interface ExtractedEntry {
  name: string;
  size: number;
  sha256: string;
}

function parseOctal(buf: Buffer): number {
  const s = buf.toString('ascii').replace(/\0.*$/s, '').trim();
  if (!/^[0-7]*$/.test(s)) throw new TarError('Beschädigter Archivkopf');
  return s ? parseInt(s, 8) : 0;
}

function readHeader(h: Buffer): { name: string; size: number } | null {
  if (h.every((b) => b === 0)) return null;
  const stored = parseOctal(h.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
  if (sum !== stored) throw new TarError('Prüfsumme eines Archivkopfs stimmt nicht – Datei beschädigt?');
  const type = String.fromCharCode(h[156]!);
  if (type !== '0' && type !== '\0')
    throw new TarError('Archiv enthält unzulässige Einträge (nur reguläre Dateien erlaubt).');
  const base = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
  const magic = h.subarray(257, 262).toString('ascii');
  const prefix = magic === 'ustar' ? h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '') : '';
  const name = prefix ? `${prefix}/${base}` : base;
  if (!isSafeEntryName(name)) throw new TarError(`Unzulässiger Dateiname im Archiv: „${name}“`);
  return { name, size: parseOctal(h.subarray(124, 136)) };
}

/**
 * Entpackt ein tar.gz in `destDir`. Jede Datei wird beim Schreiben gehasht.
 * Grenzen schützen vor „Zip-Bomben“.
 */
export async function extractTarGz(
  archive: string,
  destDir: string,
  limits: { maxEntries?: number; maxBytes?: number } = {},
): Promise<ExtractedEntry[]> {
  const maxEntries = limits.maxEntries ?? 200_000;
  const maxBytes = limits.maxBytes ?? 64 * 1024 ** 3;
  const root = resolve(destDir);
  mkdirSync(root, { recursive: true });
  const entries: ExtractedEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let buf: Buffer = Buffer.alloc(0);
  let current: {
    name: string;
    size: number;
    left: number;
    hash: ReturnType<typeof createHash>;
    out: WriteStream;
  } | null = null;
  let padLeft = 0;
  let ended = false;

  const closeCurrent = async () => {
    if (!current) return;
    current.out.end();
    await finished(current.out);
    entries.push({ name: current.name, size: current.size, sha256: current.hash.digest('hex') });
    padLeft = (BLOCK - (current.size % BLOCK)) % BLOCK;
    current = null;
  };

  const source = createGunzip();
  // pipeline sorgt dafür, dass bei Fehlern/Abbruch beide Streams sauber geschlossen werden;
  // Fehler kommen zusätzlich über die Iteration von `source` an.
  pipeline(createReadStream(archive), source).catch(() => undefined);
  try {
    for await (const chunk of source) {
      buf = buf.length ? Buffer.concat([buf, chunk as Buffer]) : (chunk as Buffer);
      while (buf.length > 0 && !ended) {
        if (current) {
          const take = Math.min(current.left, buf.length);
          const part = buf.subarray(0, take);
          current.hash.update(part);
          if (!current.out.write(part)) await once(current.out, 'drain');
          current.left -= take;
          buf = buf.subarray(take);
          if (current.left === 0) await closeCurrent();
          continue;
        }
        if (padLeft) {
          const take = Math.min(padLeft, buf.length);
          padLeft -= take;
          buf = buf.subarray(take);
          continue;
        }
        if (buf.length < BLOCK) break;
        const h = readHeader(buf.subarray(0, BLOCK));
        buf = buf.subarray(BLOCK);
        if (!h) {
          ended = true;
          break;
        }
        if (seen.has(h.name)) throw new TarError(`Datei doppelt im Archiv: ${h.name}`);
        seen.add(h.name);
        if (entries.length + 1 > maxEntries) throw new TarError('Archiv enthält zu viele Dateien.');
        total += h.size;
        if (total > maxBytes) throw new TarError('Archiv ist zu groß.');
        const target = resolve(join(root, h.name));
        if (!target.startsWith(root + sep)) throw new TarError(`Unzulässiger Pfad: ${h.name}`);
        mkdirSync(dirname(target), { recursive: true });
        const out = createWriteStream(target, { mode: 0o600, flags: 'wx' });
        // Fehler werden über finished()/write() ausgewertet; ohne Listener würde ein Schreibfehler
        // nach einem Abbruch den Prozess beenden.
        out.on('error', () => undefined);
        current = { name: h.name, size: h.size, left: h.size, hash: createHash('sha256'), out };
        if (h.size === 0) await closeCurrent();
      }
      if (ended) break;
    }
  } catch (err) {
    const c = current as { out: WriteStream } | null;
    c?.out.destroy();
    source.destroy();
    if (err instanceof TarError) throw err;
    throw new TarError(
      `Archiv kann nicht gelesen werden (${err instanceof Error ? err.message : String(err)}) – ist es ein Poker-Tracker-Backup (.tar.gz)?`,
    );
  }
  if (current || !ended) throw new TarError('Archiv ist unvollständig (abgeschnitten?).');
  return entries;
}
