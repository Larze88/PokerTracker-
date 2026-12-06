# Poker-Tracker – Planungsdokumente

Stand: 06.12.2026 · Phase: **Schritt 2 – Technische Basis** (M0–M4 umgesetzt, Probelauf auf dem Pi ausstehend)

| Dokument | Inhalt |
|---|---|
| [01-architektur.md](01-architektur.md) | Gesamtarchitektur, Technologie-Stack, Projektordnerstruktur, Datenflüsse, API-Grobentwurf |
| [02-deployment-ha-os.md](02-deployment-ha-os.md) | Empfehlung für den Betrieb auf Raspberry Pi 4 / HA OS, Add-on-Aufbau, Tailscale & HTTPS |
| [03-datenmodell.md](03-datenmodell.md) | Datenmodell-Erläuterung, Konventionen, ER-Diagramm |
| [schema-entwurf.sql](schema-entwurf.sql) | Vollständiger SQLite-Schema-Entwurf (gegen SQLite validiert) |
| [04-finanzkonzept.md](04-finanzkonzept.md) | Trennung Cashflow / Kontostand / Brutto / Gebühren / Netto, Rake-Regeln, KPI-Definitionen |
| [05-import-und-agent.md](05-import-und-agent.md) | Import-Pipeline, Duplikaterkennung, bwin-Prüfplan, Windows-Import-Agent |
| [06-backup-onedrive.md](06-backup-onedrive.md) | Backup, 30-Tage-Rotation, Restore, OneDrive über Windows-Agent, XLSX-Export |
| [07-sicherheit.md](07-sicherheit.md) | Sicherheitskonzept |
| [08-roadmap-stufe1.md](08-roadmap-stufe1.md) | Priorisierte Meilensteine für Ausbaustufe 1 |
| [09-risiken-und-offene-fragen.md](09-risiken-und-offene-fragen.md) | Risiken, festgelegte Regeln, Entscheidungen |
| [installation.md](installation.md) | Installation des Add-ons auf dem Pi (Probelauf) |
| [entwicklung.md](entwicklung.md) | Entwicklerhinweise, Befehle, Abweichungen vom Plan |

## Kernentscheidungen in einem Satz

Die App läuft als **eigenes lokales Home-Assistant-Add-on** (vom Supervisor verwalteter, isolierter Container) mit **Node.js 24 + Fastify + SQLite (better-sqlite3)**, einem **eigenen Tailscale-Knoten im Userspace-Modus** mit HTTPS über `tailscale serve`, einem **React-PWA-Frontend**, Backups in OneDrive über den **Windows-Agenten** und einem **Ledger**, aus dem sich Kontostände, Cashflow und Pokergewinn strikt getrennt ableiten.

## Offene Punkte

1. Architektur des Pi (`aarch64`?) und Speichermedium (SD/SSD) – Prüfung im Probelauf.
2. bwin-Beispieldateien – werden erst für Meilenstein M16 benötigt.
