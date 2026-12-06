// Baut das installierbare Home-Assistant-Add-on nach dist-addon/poker_tracker/.
// Dieser Ordner wird auf den Pi nach /addons/poker_tracker/ kopiert (Samba-Freigabe "addons").
//   npm run build:addon            (baut vorher Frontend + Server)
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const out = join(root, 'dist-addon', 'poker_tracker');
const app = join(out, 'app');
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const serverPkg = JSON.parse(readFileSync(join(root, 'apps/server/package.json'), 'utf8'));
const version = rootPkg.version;

if (!process.argv.includes('--skip-build')) run('npm run build');
for (const required of ['apps/web/dist/index.html', 'apps/server/dist/main.js']) {
  if (!existsSync(join(root, required))) throw new Error(`Build-Artefakt fehlt: ${required}`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(app, { recursive: true });

// Add-on-Gerüst
cpSync(join(root, 'addon/poker_tracker'), out, { recursive: true });
const configFile = join(out, 'config.yaml');
writeFileSync(
  configFile,
  readFileSync(configFile, 'utf8').replace(/^version: .*$/m, `version: "${version}"`),
);

// Anwendung
cpSync(join(root, 'apps/server/dist'), join(app, 'server/dist'), { recursive: true });
cpSync(join(root, 'apps/server/migrations'), join(app, 'server/migrations'), { recursive: true });
cpSync(join(root, 'apps/web/dist'), join(app, 'web/dist'), { recursive: true });

// Nur Laufzeitabhängigkeiten (ohne Workspace-Pakete – die sind ins Bundle eingebaut)
const dependencies = Object.fromEntries(
  Object.entries(serverPkg.dependencies).filter(([name]) => !name.startsWith('@poker/')),
);
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify(
    { name: 'poker-tracker-addon', version, private: true, type: 'module', dependencies },
    null,
    2,
  ) + '\n',
);
// Lockfile für reproduzierbares `npm ci` im Image
run('npm install --package-lock-only --ignore-scripts --no-audit --no-fund --workspaces=false', app);

console.log(`\nAdd-on ${version} gebaut: ${out}`);
