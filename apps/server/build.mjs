// Bündelt den Server-Code (inkl. @poker/shared) in eine Datei.
// Alle npm-Abhängigkeiten bleiben extern und werden im Add-on-Image per `npm ci` installiert.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const rootPkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@poker/'));

await build({
  entryPoints: { main: 'src/main.ts', snapshot: 'src/cli/snapshot.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external,
  define: { __APP_VERSION__: JSON.stringify(rootPkg.version) },
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});
