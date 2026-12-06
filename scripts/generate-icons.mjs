// Erzeugt die PNG-App-Icons aus einer SVG-Vorlage (einmalig/bei Designänderung ausführen).
// Benötigt Playwright mit Chromium: node scripts/generate-icons.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// Playwright wird nicht als Projektabhängigkeit installiert; Pfad per PLAYWRIGHT_MODULE überschreibbar
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
import { mkdirSync } from 'node:fs';

const OUT = 'apps/web/public/icons';
mkdirSync(OUT, { recursive: true });

// Motiv ohne Hintergrund, Koordinaten 0..64
const motif = `
  <path d="M32 11c-6 8-17 13-17 22a8.5 8.5 0 0 0 14.6 5.9L27 50h10l-2.6-11.1A8.5 8.5 0 0 0 49 33c0-9-11-14-17-22z" fill="#d7dee8"/>
  <path d="M10 54l12-7 9 4 11-9 12-5" fill="none" stroke="#3fb37f" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`;

const svg = ({ size, radius, scale }) => {
  const offset = (64 - 64 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    <rect width="64" height="64" rx="${radius}" fill="#0b0f14"/>
    <g transform="translate(${offset} ${offset}) scale(${scale})">${motif}</g></svg>`;
};

const icons = [
  { file: 'icon-192.png', size: 192, radius: 14, scale: 1 },
  { file: 'icon-512.png', size: 512, radius: 14, scale: 1 },
  // maskable: voller Hintergrund, Motiv in der sicheren Zone (80 %)
  { file: 'icon-maskable-512.png', size: 512, radius: 0, scale: 0.72 },
  // iOS rundet selbst ab
  { file: 'apple-touch-icon.png', size: 180, radius: 0, scale: 0.86 },
  // Symbol im Home-Assistant-Add-on-Store
  { file: '../../../../addon/poker_tracker/icon.png', size: 128, radius: 14, scale: 1 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const icon of icons) {
  await page.setViewportSize({ width: icon.size, height: icon.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(icon)}</body></html>`);
  await page.locator('svg').screenshot({ path: `${OUT}/${icon.file}`, omitBackground: true });
  console.log('erstellt', icon.file);
}
await browser.close();
