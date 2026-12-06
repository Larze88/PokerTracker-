# Entwicklung

## Voraussetzungen

- Node.js 24 (≥ 22.12 funktioniert ebenfalls), npm 10+
- Für den Browser-Test: Playwright mit Chromium (nicht als Projektabhängigkeit installiert)

## Befehle

| Befehl | Zweck |
|---|---|
| `npm ci` | Abhängigkeiten installieren |
| `npm run dev:server` | Backend mit Auto-Reload auf `127.0.0.1:8080`, Daten in `./.data` |
| `npm run dev:web` | Frontend auf `http://localhost:5173` (leitet `/api` an das Backend weiter) |
| `npm run typecheck` | TypeScript (strict) für alle Pakete |
| `npm test` | Unit- und Integrationstests (Vitest) |
| `npm run build` | Frontend (`apps/web/dist`) und Server-Bundle (`apps/server/dist`) bauen |
| `npm run build:addon` | Installierbares Add-on nach `dist-addon/poker_tracker/` |
| `npm run e2e` | Browser-Rauchtest gegen den gebauten Server (vorher `npm run build`; ggf. `PLAYWRIGHT_MODULE=<pfad>`) |
| `npm run format` | Prettier |

Beim ersten Start des Dev-Servers steht der Einrichtungscode in der Konsole.

## Aufbau

Siehe [01-architektur.md](01-architektur.md). Kurzfassung:

- `packages/shared` – API-Typen und zod-Schemas, von Frontend und Backend gemeinsam genutzt (keine Berechnungen).
- `apps/server` – Fastify-Server. Schichten je Modul: `routes` → `service` → `repository` (SQL).
  Neue Datenbankänderungen nur als neue Datei `apps/server/migrations/NNN_name.sql`; bestehende Migrationen
  niemals ändern (Prüfsumme, Start bricht sonst ab).
- `apps/web` – React-PWA.
- `addon/poker_tracker` – Home-Assistant-Add-on-Gerüst (Dockerfile, Startskript, `config.yaml`).

## Abweichungen vom Planungsstand

| Plan | Umsetzung | Grund |
|---|---|---|
| Kysely als Query-Builder | **better-sqlite3 direkt** mit vorbereiteten, parametrisierten Statements | Synchrone, atomare Transaktionen (`db.transaction`) sind für Buchungslogik einfacher und sicherer; eine Abhängigkeit weniger. |
| Build-Werkzeuge im Image für native Module | **keine**, `npm ci --ignore-scripts` | better-sqlite3 liefert Binärdateien für `linuxmusl-arm64` mit; auf dem Pi wird nichts kompiliert. |
| OneDrive über Microsoft Graph | **Windows-Agent kopiert Backups in den lokalen OneDrive-Ordner** | Deine Entscheidung „lieber einfach“ – keine Azure-App-Registrierung. |

## Bekannte Hinweise

- `npm audit` meldet 4 „moderate“ Befunde in `workbox-build` (glob/minimatch). Das betrifft nur das Erzeugen des
  Service Workers beim Build auf dem Entwicklungsrechner/CI, nicht die Anwendung auf dem Pi. Wird bei einem
  Update von `vite-plugin-pwa` erneut geprüft.
