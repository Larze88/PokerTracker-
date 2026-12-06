// End-to-End-Rauchtest im echten Browser: Ersteinrichtung, Navigation (Desktop + Smartphone),
// Logout, Login, Passwort-Fehler. Startet den gebauten Server mit einem temporären Datenordner.
//   npm run build && PLAYWRIGHT_MODULE=/pfad/zu/playwright node scripts/e2e-smoke.mjs [screenshot-ordner]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'poker-e2e-'));
const port = 18080 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
let log = '';
const server = spawn(process.execPath, ['apps/server/dist/main.js'], {
  env: { ...process.env, POKER_DATA_DIR: dataDir, POKER_PORT: String(port), POKER_HOST: '127.0.0.1' },
});
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));

const step = (name) => console.log(`✓ ${name}`);
const browser = await chromium.launch();
try {
  for (let i = 0; i < 50 && !/Einrichtungscode = /.test(log); i++)
    await new Promise((r) => setTimeout(r, 100));
  const code = /Einrichtungscode = ([A-Z0-9-]+)/.exec(log)?.[1];
  assert.ok(code, `Kein Einrichtungscode im Log:\n${log}`);

  // ---------- Desktop ----------
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktop.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // HTTP-Fehler der absichtlichen Fehlversuche (403/400/401) meldet der Browser ebenfalls – die zählen nicht
  page.on(
    'console',
    (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push(m.text()),
  );

  await page.goto(base);
  await page.getByRole('heading', { name: 'Ersteinrichtung' }).waitFor();
  if (shots) await page.screenshot({ path: `${shots}/01-setup.png` });
  await page.getByLabel('Einrichtungscode').fill('FALS-CHER');
  await page.getByLabel('Benutzername').fill('lars');
  await page.getByLabel('Passwort', { exact: true }).fill('mein-langes-passwort');
  await page.getByLabel('Passwort wiederholen').fill('mein-langes-passwort');
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await page.getByText('Einrichtungscode ist falsch').waitFor();
  step('Falscher Einrichtungscode wird abgelehnt');
  await page.getByLabel('Einrichtungscode').fill(code);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  step('Ersteinrichtung → Dashboard');
  if (shots) await page.screenshot({ path: `${shots}/02-dashboard-desktop.png` });

  const sidebar = page.getByRole('complementary', { name: 'Hauptnavigation' });
  for (const name of ['Sessions', 'Bankroll', 'Statistiken', 'Handanalyse', 'Ziele', 'Einstellungen']) {
    await sidebar.getByRole('link', { name }).click();
    await page.getByRole('heading', { level: 1, name }).waitFor();
  }
  step('Desktop-Navigation: alle 7 Bereiche erreichbar');
  await page.getByRole('link', { name: 'Benutzerkonto' }).click();
  await page.getByRole('heading', { name: 'Benutzerkonto' }).waitFor();
  await page.getByLabel('Aktuelles Passwort').fill('falsches-passwort-xx');
  await page.getByLabel('Neues Passwort', { exact: true }).fill('ein-neues-passwort-1');
  await page.getByLabel('Neues Passwort wiederholen').fill('ein-neues-passwort-1');
  await page.getByRole('button', { name: 'Passwort ändern' }).click();
  await page.getByText('Das aktuelle Passwort ist falsch.').waitFor();
  step('Passwort ändern prüft aktuelles Passwort');

  await page.reload();
  await page.getByRole('heading', { name: 'Benutzerkonto' }).waitFor();
  step('Sitzung bleibt nach Neuladen erhalten (Deep-Link)');

  await sidebar.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('heading', { name: 'Anmelden' }).waitFor();
  await page.getByLabel('Benutzername').fill('lars');
  await page.getByLabel('Passwort').fill('falsch-falsch-falsch');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await page.getByText('Benutzername oder Passwort ist falsch.').waitFor();
  await page.getByLabel('Passwort').fill('mein-langes-passwort');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  // nach dem Login bleibt man auf der zuletzt geöffneten Seite
  await page.getByRole('heading', { name: 'Benutzerkonto' }).waitFor();
  await sidebar.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  step('Logout und Login');

  const manifest = await (await page.request.get(`${base}/manifest.webmanifest`)).json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.lang, 'de');
  for (const icon of manifest.icons)
    assert.equal((await page.request.get(`${base}${icon.src}`)).status(), 200);
  assert.equal((await page.request.get(`${base}/sw.js`)).status(), 200);
  step('PWA: Manifest, Icons und Service Worker vorhanden');
  assert.deepEqual(errors, [], `Browserfehler:\n${errors.join('\n')}`);
  step('Keine Konsolenfehler (Desktop)');

  // ---------- Smartphone ----------
  const mobile = await browser.newContext({
    ...devices['iPhone 13'],
    storageState: await desktop.storageState(),
  });
  const m = await mobile.newPage();
  await m.goto(base);
  await m.getByRole('heading', { name: 'Dashboard' }).waitFor();
  assert.equal(await m.getByRole('complementary', { name: 'Hauptnavigation' }).isVisible(), false);
  const bottom = m.getByRole('navigation', { name: 'Hauptnavigation mobil' });
  assert.ok(await bottom.isVisible());
  if (shots) await m.screenshot({ path: `${shots}/03-dashboard-mobil.png` });
  await bottom.getByRole('link', { name: 'Bankroll' }).click();
  await m.getByRole('heading', { level: 1, name: 'Bankroll' }).waitFor();
  await bottom.getByRole('link', { name: 'Mehr' }).click();
  await m.getByRole('heading', { name: 'Mehr' }).waitFor();
  if (shots) await m.screenshot({ path: `${shots}/04-mehr-mobil.png` });
  await m.getByRole('link', { name: 'Ziele' }).click();
  await m.getByRole('heading', { level: 1, name: 'Ziele' }).waitFor();
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'horizontales Scrollen auf dem Smartphone');
  step('Mobile Navigation (Bottom-Bar + „Mehr“), kein horizontales Scrollen');

  console.log('\nAlle E2E-Prüfungen bestanden.');
} catch (err) {
  console.error(err);
  console.error('\nServer-Log:\n' + log);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill('SIGTERM');
  await new Promise((r) => server.on('exit', r));
  rmSync(dataDir, { recursive: true, force: true });
}
