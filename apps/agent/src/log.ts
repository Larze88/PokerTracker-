/** Einfaches Protokoll mit Größenbegrenzung (agent.log, eine Vorgängerdatei agent.log.1). */
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs';

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
  recent(): { at: string; level: string; msg: string }[];
}

export function createLogger(file: string | null, echo = true, maxBytes = 1024 * 1024): Logger {
  const ring: { at: string; level: string; msg: string }[] = [];
  const write = (level: string, msg: string) => {
    const at = new Date().toISOString();
    ring.push({ at, level, msg });
    if (ring.length > 200) ring.shift();
    const line = `${at} ${level.toUpperCase().padEnd(5)} ${msg}\n`;
    if (echo) (level === 'error' ? process.stderr : process.stdout).write(line);
    if (!file) return;
    try {
      if (existsSync(file) && statSync(file).size > maxBytes) renameSync(file, `${file}.1`);
      appendFileSync(file, line);
    } catch {
      /* Protokoll darf den Agenten nie stoppen */
    }
  };
  return {
    info: (m) => write('info', m),
    warn: (m) => write('warn', m),
    error: (m) => write('error', m),
    recent: () => [...ring],
  };
}
