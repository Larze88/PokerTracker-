# Poker-Tracker – Planungsdokumente

Stand: 01.12.2026 · Phase: **Schritt 1 – Architekturplanung** (noch kein Anwendungscode)

| Dokument | Inhalt |
|---|---|
| [01-architektur.md](01-architektur.md) | Gesamtarchitektur, Technologie-Stack, Projektordnerstruktur, Datenflüsse, API-Grobentwurf |
| [02-deployment-ha-os.md](02-deployment-ha-os.md) | Empfehlung für den Betrieb auf Raspberry Pi 4 / HA OS, Add-on-Aufbau, Tailscale & HTTPS |
| [03-datenmodell.md](03-datenmodell.md) | Datenmodell-Erläuterung, Konventionen, ER-Diagramm |
| [schema-entwurf.sql](schema-entwurf.sql) | Vollständiger SQLite-Schema-Entwurf (gegen SQLite validiert) |
| [04-finanzkonzept.md](04-finanzkonzept.md) | Trennung Cashflow / Kontostand / Brutto / Gebühren / Netto, Rake-Regeln, KPI-Definitionen |
| [05-import-und-agent.md](05-import-und-agent.md) | Import-Pipeline, Duplikaterkennung, bwin-Prüfplan, Windows-Import-Agent |
| [06-backup-onedrive.md](06-backup-onedrive.md) | Backup, 30-Tage-Rotation, Restore, OneDrive via Microsoft Graph, XLSX-Export |
| [07-sicherheit.md](07-sicherheit.md) | Sicherheitskonzept |
| [08-roadmap-stufe1.md](08-roadmap-stufe1.md) | Priorisierte Meilensteine für Ausbaustufe 1 |
| [09-risiken-und-offene-fragen.md](09-risiken-und-offene-fragen.md) | Risiken, getroffene Annahmen |

## Kernentscheidungen in einem Satz

Die App läuft als **eigenes lokales Home-Assistant-Add-on** (vom Supervisor verwalteter, isolierter Container) mit **Node.js 24 + Fastify + SQLite (better-sqlite3)**, einem **eigenen Tailscale-Knoten im Userspace-Modus** mit HTTPS über `tailscale serve`, einem **React-PWA-Frontend** und einem **Ledger**, aus dem sich Kontostände, Cashflow und Pokergewinn strikt getrennt ableiten.

## Offene Fragen

1. Raspberry Pi 4: RAM-Größe, Speichermedium (SD/SSD) und HA-OS-Architektur (`aarch64`?).
2. Wie ist Life-OS installiert (lokales Add-on?) und gibt es bereits ein Tailscale-Add-on auf dem Pi?
3. OneDrive: Microsoft-Graph mit eigener App-Registrierung oder Umweg über Windows-Agent + OneDrive-Client?
4. Optionaler LAN-Zugriff ohne Tailscale gewünscht?
5. Bestätigung der Annahmen in [09 §9.2](09-risiken-und-offene-fragen.md) (v. a. ROI/ABI inkl. Gebühr, Boni separat).
