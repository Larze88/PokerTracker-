# 6. Backup, Wiederherstellung und OneDrive

## 6.1 Backup-Inhalt

Ein App-Backup ist eine Datei `poker-backup-2026-12-01T0430Z.tar.gz`:

```
manifest.json          # Format-Version, App-Version, Schema-Version, Zeitpunkt, Dateiliste mit SHA-256 + Größe
db/poker.db            # konsistente Kopie über die SQLite-Online-Backup-API
files/…                # alle Originaldateien (Importdateien, Handhistorien, Paste-Texte)
config/settings.json   # unkritische Einstellungen (Export aus app_settings)
```

| Enthalten | Nicht enthalten |
|---|---|
| Datenbank (Sessions, Turniere, Buchungen, Notizen, Ziele, Import-Metadaten, Audit-Log, Passwort-**Hash**) | `secrets.db` (OneDrive-Refresh-Token), `master.key` |
| Original-Handhistorien und Importdateien | Tailscale-Zustand |
| Einstellungen | aktive Login-Sitzungen (werden beim Backup aus der Kopie gelöscht) |
| | Geräte-Tokens bleiben als Hash enthalten (wertlos ohne Klartext) |

Hinweis: Der Passwort-Hash ist enthalten, damit nach einem Restore der Login funktioniert. Er ist mit Argon2id geschützt; Klartext-Passwörter existieren nirgends.

## 6.2 Ablauf des täglichen Backups

1. Zeitplan (Standard 04:30 Uhr Europe/Berlin, konfigurierbar) über croner; verpasste Läufe (Pi war aus) werden beim Start nachgeholt.
2. `db.backup(tmp)` (Online-Backup, Schreibzugriffe laufen weiter).
3. `PRAGMA integrity_check` und `PRAGMA foreign_key_check` auf der Kopie. Fehler → Abbruch, Status `failed`, deutlich in *Einstellungen → Backup*.
4. Sitzungs-Tabelle in der Kopie leeren.
5. tar.gz erzeugen, Manifest mit SHA-256 je Datei.
6. **Verifikation:** Archiv vollständig lesen, alle Prüfsummen vergleichen, DB aus dem Archiv öffnen und `integrity_check` ausführen → `verified_at`.
7. Ablage `/data/backups/`, `backup_jobs`-Eintrag mit Gesamt-SHA-256.
8. OneDrive-Upload (6.4). Fehler → Retry stündlich bis zum nächsten Backup; der lokale Erfolg bleibt davon unberührt.
9. Rotation (6.3).

Manuelles Backup jederzeit per Knopf; Download über die Oberfläche (vollständiger Backup-Export).

## 6.3 Aufbewahrung (30 Tage)

- Lokal und in OneDrive werden Backups gelöscht, deren Zeitstempel älter als 30 Tage ist (konfigurierbar).
- **Sicherheitsregel:** Das jüngste *verifizierte* Backup wird nie gelöscht, auch wenn es älter als 30 Tage ist (z. B. nach langer Ausfallzeit).
- `pre_restore`- und `pre_migration`-Backups unterliegen derselben Frist.
- Getestet mit simulierter Uhr (Fake-Timer).

## 6.4 OneDrive-Anbindung

**Offizieller Weg: Microsoft Graph API** mit OAuth 2.0.

| Aspekt | Lösung |
|---|---|
| Anmeldung | **Device-Code-Flow**: Die App zeigt einen Code und `microsoft.com/devicelogin`; du meldest dich auf PC oder Handy an. Kein Redirect auf den Pi nötig (der wäre nur im Tailnet erreichbar). |
| Berechtigung | `Files.ReadWrite.AppFolder` + `offline_access` – die App sieht **nur ihren eigenen App-Ordner** (`/Apps/<App-Name>/`), nicht den Rest deines OneDrive. |
| App-Registrierung | Erforderlich: eine eigene „App-Registrierung“ im Microsoft-Entra-Admin-Center (öffentlicher Client, „Public client flows“ aktiviert, Kontotyp „persönliche Microsoft-Konten“ bzw. passend zum Konto). Es entsteht eine Client-ID (kein Geheimnis). **Achtung:** Für App-Registrierungen verlangt Microsoft inzwischen in der Regel ein Verzeichnis (Tenant); mit einem rein privaten Microsoft-Konto bedeutet das meist, einmalig ein kostenloses Azure-Konto anzulegen. Ich liefere dafür eine Schritt-für-Schritt-Anleitung. → offene Frage. |
| Token-Speicherung | Refresh-Token AES-256-GCM-verschlüsselt in `/data/secrets/secrets.db`, Schlüssel in `/data/secrets/master.key` (Dateirechte 0600). Beides nie in App-Backups, nie in Logs, nie in der API-Ausgabe. |
| Upload | Graph **Upload-Session** (für Dateien > 4 MB vorgeschrieben), Chunks à 10 MiB (Vielfaches von 320 KiB), Wiederaufnahme nach Abbruch. Nach dem Upload Größe/Hash der Remote-Datei prüfen (`quickXorHash` laut Graph). |
| Verbindung | ausschließlich HTTPS zu `login.microsoftonline.com` und `graph.microsoft.com`. |
| Trennen | „OneDrive trennen“ löscht das Token lokal. |

**Alternative ohne App-Registrierung (falls gewünscht):** Der Windows-Agent lädt nach jedem erfolgreichen Backup die neueste Sicherung vom Pi herunter und legt sie in einen lokalen Ordner, den der normale OneDrive-Client synchronisiert. Vorteil: keine Azure-Registrierung. Nachteil: funktioniert nur, wenn der PC läuft; Rotation in OneDrive übernimmt dann der Agent. → offene Frage.

## 6.5 Wiederherstellung

Restore ist der gefährlichste Vorgang und daher streng abgesichert:

1. Backup auswählen (aus der Liste oder per Upload einer Backup-Datei, z. B. aus OneDrive heruntergeladen).
2. **Prüfung vor dem Restore:** Manifest lesen, alle Prüfsummen, `integrity_check`, Schema-Version ≤ App-Version (neuere Backups werden abgelehnt), Format-Version kompatibel.
3. Anzeige einer Zusammenfassung (Zeitpunkt, Anzahl Sessions/Turniere/Buchungen, Größe) → Bestätigung durch erneute Passworteingabe.
4. **Automatisches `pre_restore`-Backup des aktuellen Zustands** – schlägt es fehl, wird der Restore abgebrochen.
5. App wechselt in den Wartungsmodus (API antwortet 503).
6. Entpacken in ein Staging-Verzeichnis, DB-Datei und `files/` per atomarem Verzeichnistausch einsetzen.
7. Migrationen auf die aktuelle Schema-Version anwenden.
8. Neustart des Servers; Abschlussprüfung; alle Sitzungen ungültig → neuer Login.

**Notfall-Restore ohne funktionierende Oberfläche:** Backup-Datei nach `/data/restore/` legen (über das Terminal-Add-on) → beim nächsten Start erkennt die App die Datei und führt denselben Ablauf (inkl. `pre_restore`) aus. Wird in der Installationsanleitung dokumentiert.

## 6.6 Zusätzliche Sicherheitsnetze

- HA-Backups enthalten das Add-on inkl. konsistentem DB-Snapshot (siehe [02-deployment-ha-os.md](02-deployment-ha-os.md), 2.6).
- Restore-Test als Integrationstest: Backup erzeugen → Daten ändern → Restore → Daten identisch zum Backup-Zeitpunkt, `pre_restore` vorhanden.

## 6.7 XLSX-Export

- Bibliothek exceljs, Erzeugung im Backend (Streaming für große Tabellen), Download über die Oberfläche.
- Blätter: *Übersicht* (Zeitraum, Filter, Erstellzeitpunkt, Kennzahlen), *Konten*, *Buchungen*, *Sessions*, *Cashgames*, *Turniere*, *Statistik gesamt*, *Statistik nach Plattform*.
- Formatierung: Kopfzeile fixiert, AutoFilter, Spaltenbreiten, Zahlenformat `#.##0,00 €`, Datumsformat `TT.MM.JJJJ hh:mm`, negative Beträge rot, Prozentformat für ROI/ITM.
- Beträge werden als echte Zahlen (nicht als Text) exportiert, damit in Excel weitergerechnet werden kann; jede Kennzahl erhält eine Definitionszeile.
