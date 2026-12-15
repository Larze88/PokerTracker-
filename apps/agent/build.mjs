// Bündelt den Agenten in eine CommonJS-Datei (Voraussetzung für Node „Single Executable Application“).
// Die Windows-EXE entsteht im CI (windows-latest): siehe .github/workflows/agent.yml.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const rootPkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/poker-agent.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  define: { __AGENT_VERSION__: JSON.stringify(rootPkg.version) },
  logLevel: 'info',
});
