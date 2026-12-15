# 6. Backup, Wiederherstellung und OneDrive

## 6.1 Backup-Inhalt

Ein App-Backup ist eine Datei `poker-backup-2026-12-01T0430Z.tar.gz`:

```
manifest.json          # Format-Version, App-Version, Schema-Version, Zeitpunkt, Dateiliste mit SHA-256 + Größe
db/poker.db            # konsistente Kopie über die SQLite-Online-Backup-API
files/…                # alle Originaldateien (Importdateien, Handhistorien, Paste-Texte)
config/settings.json   # unkritische Einstellungen (Export aus app_settings)
```

| Enthalten                                                                                                 | Nicht enthalten                                                          |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Datenbank (Sessions, Turniere, Buchungen, Notizen, Ziele, Import-Metadaten, Audit-Log, Passwort-**Hash**) | `secrets.db`, `master.key` (falls später Geheimnisse gespeichert werden) |
| Original-Handhistorien und Importdateien                                                                  | Tailscale-Zustand                                                        |
| Einstellungen                                                                                             | aktive Login-Sitzungen (werden beim Backup aus der Kopie gelöscht)       |
|                                                                                                           | Geräte-Tokens bleiben als Hash enthalten (wertlos ohne Klartext)         |

Hinweis: Der Passwort-Hash ist enthalten, damit nach einem Restore der Login funktioniert. Er ist mit Argon2id geschützt; Klartext-Passwörter existieren nirgends.

## 6.2 Ablauf des täglichen Backups

1. Zeitplan (Standard 04:30 Uhr Europe/Berlin, konfigurierbar) über croner; verpasste Läufe (Pi war aus) werden beim Start nachgeholt.
2. `db.backup(tmp)` (Online-Backup, Schreibzugriffe laufen weiter).
3. `PRAGMA integrity_check` und `PRAGMA foreign_key_check` auf der Kopie. Fehler → Abbruch, Status `failed`, deutlich in _Einstellungen → Backup_.
4. Sitzungs-Tabelle in der Kopie leeren.
5. tar.gz erzeugen, Manifest mit SHA-256 je Datei.
6. **Verifikation:** Archiv vollständig lesen, alle Prüfsummen vergleichen, DB aus dem Archiv öffnen und `integrity_check` ausführen → `verified_at`.
7. Ablage `/data/backups/`, `backup_jobs`-Eintrag mit Gesamt-SHA-256.
8. Bereitstellung zur Abholung durch den Windows-Agenten (6.4); der lokale Erfolg ist davon unabhängig.
9. Rotation (6.3).

Manuelles Backup jederzeit per Knopf; Download über die Oberfläche (vollständiger Backup-Export).

## 6.3 Aufbewahrung (30 Tage)

- Lokal (Pi) und im OneDrive-Ordner (durch den Agenten) werden Backups gelöscht, deren Zeitstempel älter als 30 Tage ist (konfigurierbar).
- **Sicherheitsregel:** Das jüngste _verifizierte_ Backup wird nie gelöscht, auch wenn es älter als 30 Tage ist (z. B. nach langer Ausfallzeit).
- `pre_restore`- und `pre_migration`-Backups unterliegen derselben Frist.
- Getestet mit simulierter Uhr (Fake-Timer).

## 6.4 OneDrive-Anbindung (Entscheidung: einfache Variante über den Windows-Agenten)

**Entschieden am 06.12.2026:** keine Microsoft-Graph-Anbindung mit App-Registrierung, sondern der vorhandene
OneDrive-Client auf dem Windows-PC übernimmt die Cloud-Sicherung.

```mermaid
sequenceDiagram
  participant Pi as Poker-App (Pi)
  participant A as Windows-Import-Agent
  participant F as Lokaler OneDrive-Ordner
  participant OD as OneDrive (Cloud)
  Pi->>Pi: tägliches Backup erstellen + verifizieren
  A->>Pi: GET /api/agent/backups (Geräte-Token, Berechtigung backup_pull)
  Pi-->>A: Liste verifizierter Backups (Name, Größe, SHA-256)
  A->>Pi: fehlende Backups herunterladen
  A->>A: SHA-256 prüfen, erst dann umbenennen (keine halben Dateien)
  A->>F: ablegen in z. B. OneDrive\PokerTracker-Backups\
  F-->>OD: Synchronisation durch den normalen OneDrive-Client
  A->>Pi: POST Bestätigung „in OneDrive-Ordner abgelegt“
  A->>F: Dateien älter als 30 Tage löschen (nur eigene, am Namensmuster erkennbar)
```

| Aspekt            | Lösung                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Zugangsdaten      | Keine Microsoft-Zugangsdaten in der App. Der Agent nutzt nur sein Geräte-Token (zusätzliche Berechtigung `backup_pull`, getrennt widerrufbar).                                             |
| Übertragung       | HTTPS über Tailscale, Integritätsprüfung per SHA-256. Synchronisation nach OneDrive per TLS durch Microsoft.                                                                               |
| Status in der App | Je Backup: lokal ✓ / auf PC abgeholt ✓ (Zeitpunkt). Warnung in _Einstellungen → Backup_, wenn das jüngste Backup länger als 3 Tage nicht abgeholt wurde (PC aus). Keine Dashboard-Meldung. |
| Aufbewahrung      | Pi: 30 Tage. OneDrive-Ordner: 30 Tage, Rotation durch den Agenten. Das jüngste verifizierte Backup wird nie gelöscht.                                                                      |
| Grenze            | Funktioniert nur, wenn der PC regelmäßig läuft. Fällt der Pi aus, liegen die Backups bis zum letzten Abholzeitpunkt in OneDrive.                                                           |
| Später möglich    | Direkte Graph-Anbindung (Device-Code-Flow, App-Ordner-Berechtigung) kann nachgerüstet werden, ohne das Backup-Format zu ändern.                                                            |

## 6.5 Wiederherstellung

Restore ist der gefährlichste Vorgang und daher streng abgesichert:

1. Backup auswählen (aus der Liste oder per Upload einer Backup-Datei, z. B. aus dem OneDrive-Ordner).
2. **Prüfung vor dem Restore:** Manifest lesen, alle Prüfsummen, `integrity_check`, Schema-Version ≤ App-Version (neuere Backups werden abgelehnt), Format-Version kompatibel.
3. Anzeige einer Zusammenfassung (Zeitpunkt, Anzahl Sessions/Turniere/Buchungen, Größe) → Bestätigung durch erneute Passworteingabe.
4. **Automatisches `pre_restore`-Backup des aktuellen Zustands** – schlägt es fehl, wird der Restore abgebrochen.
5. App wechselt in den Wartungsmodus (API antwortet 503).
6. Entpacken in ein Staging-Verzeichnis, DB-Datei und `files/` per atomarem Verzeichnistausch einsetzen.
7. Migrationen auf die aktuelle Schema-Version anwenden.
8. Neustart des Servers; Abschlussprüfung; alle Sitzungen ungültig → neuer Login.

**Notfall-Restore ohne funktionierende Oberfläche:** Backup-Datei über die Samba-Freigabe `addon_configs` in den Unterordner `restore/` des Poker-Trackers legen → beim nächsten Start erkennt die App die Datei und führt denselben Ablauf (inkl. `pre_restore`) aus. Wird in der Installationsanleitung dokumentiert.

## 6.6 Zusätzliche Sicherheitsnetze

- HA-Backups enthalten das Add-on inkl. konsistentem DB-Snapshot (siehe [02-deployment-ha-os.md](02-deployment-ha-os.md), 2.6).
- Restore-Test als Integrationstest: Backup erzeugen → Daten ändern → Restore → Daten identisch zum Backup-Zeitpunkt, `pre_restore` vorhanden.

## 6.7 XLSX-Export

- Bibliothek exceljs, Erzeugung im Backend (Streaming für große Tabellen), Download über die Oberfläche.
- Blätter: _Übersicht_ (Zeitraum, Filter, Erstellzeitpunkt, Kennzahlen), _Konten_, _Buchungen_, _Sessions_, _Cashgames_, _Turniere_, _Statistik gesamt_, _Statistik nach Plattform_.
- Formatierung: Kopfzeile fixiert, AutoFilter, Spaltenbreiten, Zahlenformat `#.##0,00 €`, Datumsformat `TT.MM.JJJJ hh:mm`, negative Beträge rot, Prozentformat für ROI/ITM.
- Beträge werden als echte Zahlen (nicht als Text) exportiert, damit in Excel weitergerechnet werden kann; jede Kennzahl erhält eine Definitionszeile.
