# 1. Architekturübersicht

Stand: Planungsphase (Entwurf v0.1, 01.12.2026)

## 1.1 Gesamtbild

```mermaid
flowchart TB
  subgraph Clients["Endgeräte (nur im Tailnet)"]
    PC["Windows-PC<br/>Browser"]
    Phone["Smartphone<br/>PWA"]
    Agent["Windows-Import-Agent<br/>(Ordnerüberwachung)"]
  end

  subgraph Pi["Raspberry Pi 4 – Home Assistant OS"]
    HA["Home Assistant<br/>(unverändert)"]
    LO["Life-OS<br/>(unverändert)"]
    subgraph Addon["Add-on-Container: Poker-Tracker"]
      TS["tailscaled (Userspace)<br/>eigener Tailnet-Knoten 'poker'<br/>tailscale serve → HTTPS"]
      API["Node.js-Server (Fastify)<br/>REST-API + statisches Frontend"]
      SCH["Scheduler<br/>Backup · Aufräumen · Import-Queue"]
      DB[("SQLite (WAL)<br/>/data/db/poker.db")]
      SEC[("secrets.db<br/>/data/secrets")]
      FILES[("Originaldateien<br/>/data/files")]
      BK[("Backups<br/>/data/backups")]
    end
  end

  OD["OneDrive<br/>(über Windows-Agent + OneDrive-Client)"]

  PC -- "HTTPS (Tailscale)" --> TS
  Phone -- "HTTPS (Tailscale)" --> TS
  Agent -- "HTTPS + Geräte-Token" --> TS
  TS -- "http://127.0.0.1:8080" --> API
  API --- DB
  API --- FILES
  SCH --- DB
  SCH --- BK
  Agent -- "holt Backups ab, legt sie in den OneDrive-Ordner" --> OD
  API --- SEC
```

**Kernprinzipien**

| Prinzip                       | Umsetzung                                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vollständige Unabhängigkeit   | Eigener Add-on-Container, eigenes `/data`-Volume, eigener Tailnet-Knoten, eigene DB. Keine Ports/Netzwerke/Volumes mit Life-OS oder HA geteilt.                                  |
| Eine zentrale Wahrheit        | Alle Geräte nutzen dieselbe Instanz auf dem Pi. Kein Offline-Datenstand auf Clients, keine Synchronisation.                                                                      |
| Berechnung nur im Backend     | Alle Kennzahlen kommen fertig berechnet aus der API (`/api/stats/...`). Das Frontend formatiert nur (de-DE).                                                                     |
| Ledger als einzige Geldquelle | Jeder Kontostand ergibt sich aus Anfangsbestand + Buchungen. Session- und Turnierergebnisse erzeugen _abgeleitete_ Buchungen (siehe [04-finanzkonzept.md](04-finanzkonzept.md)). |
| Originale sind heilig         | Importdateien werden inhaltsadressiert und schreibgeschützt abgelegt; geparste Originalwerte liegen unveränderlich in `import_records`.                                          |
| Keine KI                      | Nur SQL, Arithmetik und dokumentierte, feste Regeln.                                                                                                                             |

## 1.2 Technologie-Stack (Empfehlung)

Geprüft auf Eignung für Raspberry Pi 4 (ARM64, 2–8 GB RAM).

| Schicht          | Wahl                                                                                                                  | Begründung                                                                                                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Laufzeit         | **Node.js 24 LTS** (offizielles `node:24-alpine`, arm64)                                                              | Aktuelle LTS-Linie (Support bis 2028). Offizielles Image statt Alpine-Paket → Node-Version unabhängig von der Alpine-Release.                                                                                                                      |
| Sprache          | TypeScript (strict)                                                                                                   | Überall, auch im Agenten.                                                                                                                                                                                                                          |
| HTTP             | **Fastify**                                                                                                           | Schlank, schnell, JSON-Schema-Validierung, gutes Plugin-System (Cookies, Multipart, Rate-Limit, Static).                                                                                                                                           |
| Validierung      | **zod** (geteilt zwischen Frontend und Backend)                                                                       | Eine Schemadefinition für Formulare und API.                                                                                                                                                                                                       |
| Datenbank        | **SQLite** über **better-sqlite3**                                                                                    | Synchron, sehr schnell, bewährt, Prebuilds für linux-arm64 (glibc + musl). Online-Backup-API für konsistente Sicherungen im laufenden Betrieb.                                                                                                     |
| Query-Schicht    | **better-sqlite3 direkt** (vorbereitete, parametrisierte Statements je Repository) + handgeschriebene SQL-Migrationen | „Klassische Datenbankabfragen“, synchrone atomare Transaktionen für Buchungen, keine ORM-Magie. Migrationen als nummerierte `.sql`-Dateien mit Prüfsumme. _(Geändert gegenüber Entwurf: Kysely entfällt, siehe [entwicklung.md](entwicklung.md).)_ |
| Passwort-Hashing | **Argon2id** (`@node-rs/argon2`, Prebuilds arm64)                                                                     | Aktueller Standard (OWASP).                                                                                                                                                                                                                        |
| Scheduler        | **croner**                                                                                                            | Leichtgewichtig, ohne Abhängigkeiten, Zeitzonen-fähig (Europe/Berlin).                                                                                                                                                                             |
| XLSX             | **exceljs**                                                                                                           | Formatierung, Zahlenformate, Spaltenbreiten, Streaming-Writer.                                                                                                                                                                                     |
| Archivierung     | **tar** (npm `tar`) + gzip                                                                                            | Backups als `.tar.gz` mit Manifest.                                                                                                                                                                                                                |
| Frontend         | **React 19 + Vite + TypeScript**                                                                                      | Standard, schnelle Builds (Build erfolgt **nicht** auf dem Pi, s. Deployment).                                                                                                                                                                     |
| Routing/Daten    | React Router, **TanStack Query**                                                                                      | Caching, Refetch nach Mutationen.                                                                                                                                                                                                                  |
| UI               | Eigenes, schlankes Komponentenset + CSS-Variablen (Dark Theme als Standard)                                           | Keine schwere UI-Bibliothek; volle Kontrolle über Zahlen-Typografie (tabellarische Ziffern).                                                                                                                                                       |
| Charts           | **Recharts**                                                                                                          | Ausreichend für Linien-/Balken-/Flächencharts; rendert im Browser, belastet den Pi nicht.                                                                                                                                                          |
| PWA              | **vite-plugin-pwa** (Workbox)                                                                                         | Manifest, Icons, Service Worker (nur App-Shell-Cache, keine Offline-Daten).                                                                                                                                                                        |
| Tests            | **Vitest** (Unit/Integration), **Playwright** (E2E, Desktop + Mobile-Viewport)                                        | Finanzlogik mit hoher Abdeckung.                                                                                                                                                                                                                   |
| Windows-Agent    | Node.js 24 + TypeScript, **chokidar** (Ordnerüberwachung), ausgeliefert als **Node SEA** (Single Executable)          | Keine Node-Installation auf dem PC nötig. Siehe [05-import-und-agent.md](05-import-und-agent.md).                                                                                                                                                  |

**Bewusst nicht verwendet:** ORMs mit Auto-Migration, Next.js/SSR, Redis, Postgres, Message-Broker, Electron, externe Analytics/CDNs, jegliche KI-Bibliotheken.

**Ressourcenabschätzung auf dem Pi 4**

| Komponente                  | RAM (typisch)         | CPU                                    |
| --------------------------- | --------------------- | -------------------------------------- |
| Node-Server im Leerlauf     | 60–100 MB             | ~0 %                                   |
| tailscaled (Userspace)      | 25–50 MB              | gering                                 |
| Backup-Lauf (täglich)       | +50 MB kurzzeitig     | 1 Kern für Sekunden bis wenige Minuten |
| XLSX-Export großer Tabellen | +50–150 MB kurzzeitig | kurz                                   |

→ Unkritisch neben HA und Life-OS, auch auf einem 2-GB-Modell. Phase 2 (Millionen Hände) ist für SQLite unproblematisch, braucht aber Speicherplatz (≈ 1,5–3 GB pro 1 Mio. Hände inkl. Indizes und Rohtext) – siehe Risiken.

## 1.3 Projektordnerstruktur (Monorepo, npm workspaces)

```
PokerTracker-/
├── package.json                 # Workspaces, gemeinsame Scripts (lint, test, build)
├── tsconfig.base.json
├── .editorconfig / .gitignore / .nvmrc
├── .github/workflows/ci.yml     # Lint, Typecheck, Tests, Build, Add-on-Paket
│
├── apps/
│   ├── server/                  # Node.js-Backend
│   │   ├── src/
│   │   │   ├── main.ts                  # Einstieg: Config laden, DB öffnen, Migrationen, Server starten
│   │   │   ├── app.ts                   # Fastify-Instanz, Plugins, Routen-Registrierung
│   │   │   ├── config/                  # Laden von /data/options.json + Defaults, Pfade
│   │   │   ├── db/
│   │   │   │   ├── connection.ts        # better-sqlite3, PRAGMAs (WAL, foreign_keys, busy_timeout)
│   │   │   │   ├── migrate.ts           # Migrationsrunner (Prüfsummen, Backup vor Migration)
│   │   │   │   ├── migrations/          # 001_basis.sql, 002_ledger.sql, ...
│   │   │   │   └── seed/                # Stammdaten (Varianten, Formate, Positionen)
│   │   │   ├── domain/                  # REINE Funktionen, keine I/O – Kern der Finanzlogik
│   │   │   │   ├── money.ts             # Cent-Arithmetik, Rundung, Parsing "12,50"
│   │   │   │   ├── ledger.ts            # Kontostand, Cashflow, Brutto/Netto
│   │   │   │   ├── cash-result.ts       # Cashgame-Ergebnis aus Movements, Vollständigkeit
│   │   │   │   ├── tournament-result.ts # Investition, Rückfluss, Netto
│   │   │   │   ├── kpi.ts               # ROI, ITM, ABI, BB/100, Stundenlohn, Stichprobengüte
│   │   │   │   └── time.ts              # Zeitzonen, Wandzeit-Zusammenführung bei Multitabling
│   │   │   ├── modules/                 # je Modul: routes.ts · service.ts · repository.ts · schema.ts
│   │   │   │   ├── auth/
│   │   │   │   ├── platforms/
│   │   │   │   ├── accounts/            # Konten, Buchungen, Transfers, Abgleich, Warnschwellen
│   │   │   │   ├── sessions/            # Parent-Sessions, Cashgames
│   │   │   │   ├── tournaments/
│   │   │   │   ├── stats/               # Statistik-Abfragen mit Filtern
│   │   │   │   ├── imports/             # Pipeline, Jobs, Fehler, Agent-Endpunkt
│   │   │   │   ├── goals/
│   │   │   │   ├── backup/              # Erstellen, Prüfen, Rotation, Restore
│   │   │   │   ├── export/              # XLSX
│   │   │   │   └── settings/
│   │   │   ├── adapters/                # Import-Adapter (Plugin-Schnittstelle)
│   │   │   │   ├── types.ts             # ImportAdapter-Interface, internes Importmodell
│   │   │   │   ├── registry.ts
│   │   │   │   ├── generic-csv/         # Eigenes, dokumentiertes Vorlagenformat (CSV/XLSX)
│   │   │   │   └── bwin/                # erst nach Vorliegen echter Beispieldateien
│   │   │   ├── jobs/                    # Scheduler-Definitionen
│   │   │   └── lib/                     # Logger, Fehlerklassen, Hashing, Dateiablage
│   │   └── test/
│   │       ├── unit/                    # domain/* – Finanzlogik
│   │       ├── integration/             # API + echte SQLite (In-Memory/Temp)
│   │       └── fixtures/
│   │
│   ├── web/                     # React-PWA
│   │   ├── index.html
│   │   ├── public/icons/        # App-Icons (192, 512, maskable), apple-touch-icon
│   │   └── src/
│   │       ├── main.tsx / App.tsx / router.tsx
│   │       ├── api/             # typisierter Fetch-Client (CSRF-Header, Fehlerbehandlung)
│   │       ├── layout/          # Sidebar (Desktop), Bottom-Navigation (Mobil)
│   │       ├── pages/
│   │       │   ├── dashboard/
│   │       │   ├── sessions/
│   │       │   ├── bankroll/
│   │       │   ├── statistiken/
│   │       │   ├── handanalyse/ # Platzhalter bis Phase 2
│   │       │   ├── ziele/
│   │       │   └── einstellungen/   # Plattformen, Import, Importfehler, Backup, Export, Konto
│   │       ├── components/      # Tabellen, KPI-Kacheln, Charts, Formulare, Filterleiste
│   │       ├── format/          # Intl.NumberFormat/DateTimeFormat de-DE (nur Darstellung!)
│   │       └── styles/          # Design-Tokens (Dark Theme), Typografie
│   │
│   └── agent/                   # Windows-Import-Agent
│       ├── src/
│       │   ├── main.ts          # Start, Single-Instance-Lock
│       │   ├── config.ts        # %APPDATA%\PokerTrackerAgent\config.json
│       │   ├── watcher.ts       # chokidar + Stabilitätsprüfung
│       │   ├── queue.ts         # persistente Warteschlange (JSON-Lines + Index)
│       │   ├── uploader.ts      # HTTPS-Upload, Retry mit Backoff
│       │   ├── credentials.ts   # Token via Windows DPAPI
│       │   └── status-server.ts # Statusseite auf 127.0.0.1
│       ├── scripts/             # install.ps1 / uninstall.ps1 (Aufgabenplanung)
│       └── test/
│
├── packages/
│   └── shared/                  # API-Typen, zod-Schemas, Enums, Fehlercodes (KEINE Berechnungen)
│
├── addon/                       # Home-Assistant-Add-on-Repository
│   ├── repository.yaml
│   └── poker_tracker/
│       ├── config.yaml          # Add-on-Manifest (Name, Version, arch: aarch64, map, backup_exclude …)
│       ├── Dockerfile           # kopiert vorgebaute Artefakte, installiert Produktionsabhängigkeiten
│       ├── rootfs/              # Startskripte (tailscaled + node), Healthcheck
│       ├── DOCS.md              # Anleitung im HA-Add-on-Store
│       ├── icon.png / logo.png
│       └── translations/de.yaml
│
├── testdata/                    # Synthetische Testdaten: Cashgame-/Turnier-Konstellationen, CSV-Vorlagen
│   └── bwin/                    # leer bis echte (anonymisierte) Beispieldateien vorliegen
│
└── docs/                        # Diese Planungsdokumente, später Installations- und Benutzeranleitung
```

**Schichtenregel im Backend:** `routes` (HTTP, Validierung, Auth) → `service` (Geschäftslogik, Transaktionen) → `repository` (SQL). `domain/` enthält reine Rechenfunktionen ohne DB-Zugriff und wird von den Services genutzt. Nur Services öffnen DB-Transaktionen.

## 1.4 Datenflüsse

### Manuelle Erfassung einer Cashgame-Session

```mermaid
sequenceDiagram
  participant UI as Web/PWA
  participant API as REST-API
  participant S as SessionService
  participant D as domain/cash-result
  participant DB as SQLite
  UI->>API: POST /api/sessions/cash (zod-validiert, CSRF)
  API->>S: createCashSession(dto)
  S->>D: berechne Ergebnis + Vollständigkeit
  D-->>S: result, data_status
  S->>DB: BEGIN
  S->>DB: INSERT game_sessions, session_movements
  S->>DB: INSERT abgeleitete bankroll_transactions (poker_result, ggf. Gebühren)
  S->>DB: INSERT audit_log
  S->>DB: COMMIT
  API-->>UI: 201 + Session inkl. berechneter Werte
```

### Import (Upload, Paste, Agent)

```mermaid
flowchart LR
  A["1 Empfangen<br/>(Upload/Paste/Agent)"] --> B["2 Dateityp erkennen<br/>(Magic Bytes, Encoding)"]
  B --> C["3 Quelle identifizieren<br/>(Adapter.detect)"]
  C --> D["4 Format validieren"]
  D --> E["5 Parsen"]
  E --> F["6 Internes Importmodell"]
  F --> G["7 Duplikate erkennen<br/>(SHA-256, natürliche Schlüssel)"]
  G --> H["8 Speichern<br/>(1 DB-Transaktion)"]
  H --> I["9 Zuordnen<br/>(Parent-Session, Konto)"]
  I --> J["10 Status dokumentieren<br/>(import_jobs/errors)"]
  A -. "Original sofort schreibgeschützt ablegen" .-> K[("/data/files")]
  C -- "kein Adapter" --> L["Status: nur gespeichert<br/>(kein Fehler, kein Datenverlust)"]
  D -- "ungültig" --> M["import_errors"]
  E -- "Parserfehler" --> M
```

### Statistikabfrage

`GET /api/stats/cash?from=2026-01-01&to=2026-12-31&platform=1&variant=NLH&limit=NL10` → `StatsService` baut parametrisiertes SQL über Kysely, aggregiert in Cent-Integern, `domain/kpi.ts` berechnet Quoten und **Stichprobenhinweise** (`sample: { hands: 812, reliable: false, hinweis: "unter 10.000 Händen" }`) → Frontend zeigt Werte + Kennzeichnung.

### Backup

Scheduler 04:30 Uhr (konfigurierbar) → SQLite-Online-Backup in Temp-Datei → `PRAGMA integrity_check` auf der Kopie → tar.gz mit DB + Originaldateien + Manifest (SHA-256 aller Dateien) → Archiv erneut entpacken & prüfen → in `/data/backups` ablegen → Windows-Agent holt ab und legt es in den OneDrive-Ordner → Rotation (30 Tage). Details: [06-backup-onedrive.md](06-backup-onedrive.md).

## 1.5 REST-API (Grobentwurf)

Alle Pfade unter `/api`, JSON, Beträge **als Cent-Integer**, Zeitpunkte ISO-8601 UTC.

| Bereich                 | Endpunkte (Auszug)                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth                    | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password`                                                                     |
| Plattformen             | `GET/POST /platforms`, `PATCH /platforms/:id`                                                                                                      |
| Konten                  | `GET/POST /accounts`, `GET /accounts/:id/ledger`, `POST /accounts/:id/snapshots`                                                                   |
| Buchungen               | `POST /transactions` (Einzahlung, Auszahlung, Gebühr, Korrektur), `POST /transfers`, `PATCH/DELETE /transactions/:id` (nur `origin=manual`)        |
| Sessions                | `GET/POST /parent-sessions`, `GET/POST/PATCH /sessions/cash`, `GET /sessions/:id/history`                                                          |
| Turniere                | `GET/POST /tournaments`, `POST /tournaments/:id/entries`, `PATCH /entries/:id`                                                                     |
| Statistiken             | `GET /stats/overview`, `/stats/cash`, `/stats/tournaments`, `/stats/timeline?bucket=day                                                            | week | month | year`, `/stats/bankroll-history` |
| Dashboard               | `GET /dashboard` (ein Aufruf, alle Kacheln)                                                                                                        |
| Import                  | `POST /imports/upload` (multipart), `POST /imports/paste`, `GET /imports/jobs`, `GET /imports/errors`, `POST /imports/files/:id/reprocess`         |
| Agent                   | `POST /agent/files` (Bearer-Geräte-Token, nur dieser Endpunkt), `GET /agent/ping`                                                                  |
| Ziele                   | `GET/POST/PATCH /goals`, `POST /goals/:id/progress`, `GET/PUT /thresholds`                                                                         |
| Backup                  | `GET /backups`, `POST /backups`, `POST /backups/:id/verify`, `POST /backups/restore` (Upload oder vorhandenes Backup), `GET /backups/:id/download` |
| Backup-Abholung (Agent) | `GET /agent/backups`, `GET /agent/backups/:id`, `POST /agent/backups/:id/picked-up` (Geräte-Token mit `backup_pull`)                               |
| Export                  | `GET /export/xlsx?bereiche=...&from=...&to=...`                                                                                                    |
| System                  | `GET /health` (ohne Auth, ohne Details)                                                                                                            |
