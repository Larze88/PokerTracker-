# Entwicklung

## Voraussetzungen

- Node.js 24 (≥ 22.12 funktioniert ebenfalls), npm 10+
- Für den Browser-Test: Playwright mit Chromium (nicht als Projektabhängigkeit installiert)

## Befehle

| Befehl                          | Zweck                                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `npm ci`                        | Abhängigkeiten installieren                                                                           |
| `npm run dev:server`            | Backend mit Auto-Reload auf `127.0.0.1:8080`, Daten in `./.data`                                      |
| `npm run dev:web`               | Frontend auf `http://localhost:5173` (leitet `/api` an das Backend weiter)                            |
| `npm run typecheck`             | TypeScript (strict) für alle Pakete                                                                   |
| `npm test`                      | Unit- und Integrationstests (Vitest)                                                                  |
| `npm run build`                 | Frontend (`apps/web/dist`) und Server-Bundle (`apps/server/dist`) bauen                               |
| `npm run build:addon`           | Installierbares Add-on nach `dist-addon/poker_tracker/`                                               |
| `npm run e2e`                   | Browser-Rauchtest gegen den gebauten Server (vorher `npm run build`; ggf. `PLAYWRIGHT_MODULE=<pfad>`) |
| `npm run build -w @poker/agent` | Windows-Agent bündeln (`apps/agent/dist/poker-agent.cjs`); die EXE baut der CI-Job „Windows-Agent“    |
| `npm run format`                | Prettier                                                                                              |

Beim ersten Start des Dev-Servers steht der Einrichtungscode in der Konsole.

## Aufbau

Siehe [01-architektur.md](01-architektur.md). Kurzfassung:

- `packages/shared` – API-Typen und zod-Schemas sowie die reine Fachlogik (`@poker/shared/domain`: Geld, Ledger,
  Cash/Turnier-Kennzahlen, Statistik, Zeit), von Frontend und Backend gemeinsam genutzt.
- `apps/server` – Fastify-Server. Schichten je Modul: `routes` → `service` → `repository` (SQL).
  Neue Datenbankänderungen nur als neue Datei `apps/server/migrations/NNN_name.sql`; bestehende Migrationen
  niemals ändern (Prüfsumme, Start bricht sonst ab).
- `apps/web` – React-PWA.
- `apps/agent` – Windows-Import-Agent (nur Node-Bordmittel, als Single Executable Application ausgeliefert).
- `addon/poker_tracker` – Home-Assistant-Add-on-Gerüst (Dockerfile, Startskript, `config.yaml`).

## Abweichungen vom Planungsstand

| Plan                                       | Umsetzung                                                                | Grund                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Kysely als Query-Builder                   | **better-sqlite3 direkt** mit vorbereiteten, parametrisierten Statements | Synchrone, atomare Transaktionen (`db.transaction`) sind für Buchungslogik einfacher und sicherer; eine Abhängigkeit weniger. |
| Build-Werkzeuge im Image für native Module | **keine**, `npm ci --ignore-scripts`                                     | better-sqlite3 liefert Binärdateien für `linuxmusl-arm64` mit; auf dem Pi wird nichts kompiliert.                             |
| OneDrive über Microsoft Graph              | **Windows-Agent kopiert Backups in den lokalen OneDrive-Ordner**         | Deine Entscheidung „lieber einfach“ – keine Azure-App-Registrierung.                                                          |

## Bekannte Hinweise

- `npm audit` meldet „moderate“ Befunde in `workbox-build` und in `archiver-utils` (über exceljs), jeweils
  glob/minimatch. Beides wird von der App nicht mit fremden Eingaben genutzt (Service-Worker-Build bzw.
  ZIP-Erzeugung beim XLSX-Export). Hohe Befunde von exceljs sind per `overrides` in der Wurzel-`package.json`
  behoben.
- Backups sind tar.gz mit eigener, minimaler Implementierung (`apps/server/src/modules/backup/tar.ts`): nur
  reguläre Dateien, sichere Pfade, Größenlimits – keine Abhängigkeit mit bekannten Entpack-Schwachstellen.
