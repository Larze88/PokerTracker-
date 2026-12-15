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

  // ---------- Fachlicher Ablauf: Plattform → Konto → Buchung → Cashgame → Turnier → Auswertung ----------
  const dlg = page.getByRole('dialog');
  await sidebar.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: 'Pokerplattformen' }).click();
  await page.getByRole('button', { name: 'Plattform' }).click();
  await dlg.getByLabel('Name').fill('bwin');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('0 Verwendungen').waitFor();
  step('Plattform angelegt');

  await sidebar.getByRole('link', { name: 'Bankroll' }).click();
  await page.getByRole('button', { name: 'Erstes Konto anlegen' }).click();
  await dlg.getByLabel('Name').fill('bwin');
  await dlg.getByLabel('Plattform').selectOption({ label: 'bwin' });
  await dlg.getByLabel('Anfangsbestand (€)').fill('100');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await dlg.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Buchung' }).click();
  await dlg.getByLabel('Betrag (€)').fill('50');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await dlg.waitFor({ state: 'detached' });
  await page.getByRole('cell', { name: 'Einzahlung' }).waitFor();
  step('Konto und Einzahlung erfasst');

  await sidebar.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('button', { name: 'Spiel erfassen' }).click();
  await dlg.getByLabel('Buy-in gesamt (€)').fill('10');
  await dlg.getByLabel('Cashout / Endstand (€)').fill('25,50');
  await dlg.getByText('+15,50').waitFor();
  await dlg.getByLabel('Hände').fill('120');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Cashgame NL10').waitFor();
  step('Cashgame erfasst (Ergebnisvorschau + Session-Ansicht)');

  await page.getByRole('button', { name: 'Spiel', exact: true }).click();
  await dlg.getByRole('radio', { name: /Turnier/ }).click();
  await dlg.getByLabel('Turniername').fill('Sunday Test');
  await dlg.getByLabel('Buy-in ohne Gebühr (€)').fill('10');
  await dlg.getByLabel('Gebühr (€)', { exact: true }).fill('1');
  await dlg.getByLabel('Platzierung').fill('3');
  await dlg.getByLabel('Preisgeld (€)').fill('40');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('Sunday Test').waitFor();
  await page.getByText('ITM').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/05-session-desktop.png`, fullPage: true });
  step('Turnier in derselben Session erfasst');

  await sidebar.getByRole('link', { name: 'Bankroll' }).click();
  await page
    .getByText(/194,50\s€/)
    .first()
    .waitFor();
  await page
    .getByText(/\+44,50\s€/)
    .first()
    .waitFor();
  if (shots) await page.screenshot({ path: `${shots}/06-bankroll-desktop.png`, fullPage: true });
  step('Bankroll: 100 + 50 Einzahlung + 15,50 Cash + 29 Turnier = 194,50 €; Nettogewinn +44,50 €');

  await sidebar.getByRole('link', { name: 'Statistiken' }).click();
  await page
    .getByText(/\+44,50\s€/)
    .first()
    .waitFor();
  await page.getByRole('tab', { name: 'Turniere' }).click();
  await page.locator('.kpi-label', { hasText: 'ROI' }).waitFor();
  await page
    .getByText(/\+263,6\s%/)
    .first()
    .waitFor();
  if (shots) await page.screenshot({ path: `${shots}/07-statistik-desktop.png`, fullPage: true });
  step('Statistik: Nettogewinn und ROI korrekt');

  await sidebar.getByRole('link', { name: 'Ziele' }).click();
  await page.getByRole('button', { name: 'Ziel', exact: true }).click();
  await dlg.getByLabel('Titel').fill('Spielzeit');
  await dlg.getByLabel('Ziel (Stunden)').fill('10');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await page.getByText('von 10:00 h').waitFor();
  step('Ziel angelegt');
  // Import per Datei-Upload (Vorlage Cashgames) mit einer fehlerhaften Zeile
  await sidebar.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: 'Import', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Import' }).waitFor();
  const csv =
    'Datum;Konto;Small Blind;Big Blind;Buy-in;Cashout;ID\n' +
    '01.12.2026;bwin;0,05;0,10;10,00;12,00;E2E-1\n' +
    '02.12.2026;Unbekannt;0,05;0,10;10,00;12,00;E2E-2\n';
  await page.locator('input[type=file]').setInputFiles({
    name: 'cash.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByText('teilweise importiert').first().waitFor();
  await page.getByText(/1 neu · 1 Fehler/).waitFor();
  if (shots) await page.screenshot({ path: `${shots}/11-import-desktop.png`, fullPage: true });
  await page.getByRole('tab', { name: 'Fehler (1)' }).click();
  await page.getByText('Konto „Unbekannt“ existiert nicht').waitFor();
  await page.getByRole('button', { name: 'Ignorieren' }).click();
  await page.getByText('Keine offenen Fehler').waitFor();
  await page.getByRole('tab', { name: 'Dateien' }).click();
  await page.getByText('cash.csv').waitFor();
  step('Import: CSV hochgeladen, Fehlerzeile gemeldet und ignoriert');

  await sidebar.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: 'Windows-Import-Agent' }).click();
  await page.getByRole('button', { name: 'Gerätezugang' }).click();
  await dlg.getByRole('button', { name: 'Anlegen' }).click();
  const token = await dlg.locator('code.secret').textContent();
  assert.match(token ?? '', /^pt_/);
  await dlg.getByRole('button', { name: 'Fertig' }).click();
  await page.getByText('noch nie verwendet').waitFor();
  const ping = await fetch(`${base}/api/agent/ping`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(ping.status, 200);
  step('Gerätezugang für den Windows-Agenten angelegt und gültig');

  // Backup erstellen, Export herunterladen
  await sidebar.getByRole('link', { name: 'Einstellungen' }).click();
  await page.getByRole('link', { name: 'Backup & Wiederherstellung' }).click();
  await page.getByRole('button', { name: 'Jetzt sichern' }).click();
  await page.getByText('geprüft').first().waitFor();
  const [xlsx] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'XLSX herunterladen' }).click(),
  ]);
  assert.match(xlsx.suggestedFilename(), /^pokertracker-export-\d{4}-\d{2}-\d{2}\.xlsx$/);
  if (shots) await page.screenshot({ path: `${shots}/12-backup-desktop.png`, fullPage: true });
  // Wiederherstellen: Bestätigung erforderlich, Daten bleiben gleich (gleicher Stand)
  await page.getByRole('button', { name: 'Wiederherstellen' }).first().click();
  await dlg.getByLabel('Zur Bestätigung WIEDERHERSTELLEN eingeben').fill('WIEDERHERSTELLEN');
  await dlg.getByRole('button', { name: 'Wiederherstellen' }).click();
  await page.getByText(/wiederhergestellt\. Der vorherige Stand wurde/).waitFor();
  await page.getByText('vor Wiederherstellung').first().waitFor();
  step('Backup erstellt und geprüft, XLSX-Export, Wiederherstellung mit Vorab-Sicherung');

  await sidebar.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByText('Letzte Sessions').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/08-dashboard-daten.png`, fullPage: true });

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

  for (const path of [
    '/',
    '/sessions',
    '/bankroll',
    '/statistiken?view=tournaments',
    '/einstellungen/import?tab=dateien',
    '/einstellungen/agent',
  ]) {
    await m.goto(base + path);
    await m.waitForLoadState('networkidle');
    const o = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(o, false, `horizontales Scrollen auf ${path}`);
  }
  await m.goto(base + '/sessions');
  await m
    .getByRole('link', { name: /Sunday Test|NL10/ })
    .first()
    .click();
  await m.getByText('Cashgame NL10').waitFor();
  if (shots) await m.screenshot({ path: `${shots}/09-session-mobil.png`, fullPage: true });
  await m.getByRole('button', { name: 'Cashgame bearbeiten' }).click();
  await m.getByRole('dialog').getByLabel('Cashout / Endstand (€)').waitFor();
  if (shots) await m.screenshot({ path: `${shots}/10-dialog-mobil.png` });
  step('Mobil: Fachseiten ohne horizontales Scrollen, Dialog als Vollbild');
  if (shots) {
    for (const [path, name] of [
      ['/einstellungen/import', '13-import-mobil'],
      ['/einstellungen/backup', '14-backup-mobil'],
      ['/einstellungen/agent', '15-agent-mobil'],
    ]) {
      await m.goto(base + path);
      await m.waitForLoadState('networkidle');
      await m.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
    }
  }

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
