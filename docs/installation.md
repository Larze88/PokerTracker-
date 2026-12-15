# Installation und Betrieb (Version 0.1)

Diese Anleitung führt durch Installation, Einrichtung, Windows-Agent, Backups, Updates und Fehlerdiagnose.
Home Assistant und Life-OS werden dabei nicht verändert: Der Poker-Tracker läuft als eigenes lokales Add-on mit
eigenem Container, eigenem Datenordner, eigener Datenbank und eigenem Tailscale-Knoten – auch neben dem bereits
installierten Tailscale-Add-on.

Die Prüfliste zum Durchtesten steht in [abnahmetest.md](abnahmetest.md).

---

## 1. Voraussetzungen (einmalig)

1. **Architektur:** Home Assistant → _Einstellungen → System → Reparaturen → ⋮ → Systeminformationen_. Bei
   **Architektur** muss `aarch64` stehen (bei `armv7` bitte melden – dann ist das Add-on „nicht verfügbar“).
2. **Samba-Add-on** (oder Terminal/SSH) ist installiert – für Life-OS bereits vorhanden.
3. **Tailscale-Admin** (<https://login.tailscale.com/admin/dns>): **MagicDNS** und **HTTPS Certificates** aktiv.

## 2. Add-on installieren

1. Add-on-Paket besorgen: GitHub → **Actions** → letzter grüner Lauf „CI“ → Artefakt **poker_tracker-addon**
   herunterladen und entpacken (Ordner `poker_tracker`). Alternativ selbst bauen: `npm ci && npm run build:addon`
   → `dist-addon/poker_tracker/`.
2. Im Windows-Explorer `\\<IP-des-Pi>\addons` öffnen und den Ordner **`poker_tracker`** hineinkopieren
   (`\\<IP>\addons\poker_tracker\config.yaml` muss existieren).
3. Home Assistant → _Einstellungen → Add-ons → Add-on-Store_ → **⋮ → Nach Updates suchen**. Unter
   **Lokale Add-ons** erscheint **Poker-Tracker** → **Installieren** (beim ersten Mal einige Minuten).
4. Reiter **Info**: **Watchdog** einschalten → **Starten**.

## 3. Tailscale verbinden (einmalig)

1. Reiter **Protokoll**: Nach einigen Sekunden steht dort `To authenticate, visit: https://login.tailscale.com/a/…`.
2. Link öffnen und den neuen Knoten **poker** dem Tailnet hinzufügen.
3. Tailscale-Admin → _Machines_ → **poker** → ⋯ → **Disable key expiry**.
4. Im Protokoll erscheint `Poker-Tracker erreichbar unter: https://poker.<tailnet>.ts.net`.

## 4. Ersteinrichtung

1. Adresse aus Schritt 3 öffnen.
2. Den **Einrichtungscode** aus dem Protokoll (`Einrichtungscode = XXXX-XXXX`) eingeben, Benutzername und Passwort
   (mindestens 12 Zeichen) festlegen.
3. Als App installieren: Android/Chrome _⋮ → App installieren_; iPhone/Safari _Teilen → Zum Home-Bildschirm_;
   Windows/Edge/Chrome Symbol „App installieren“ in der Adressleiste. (Nur über die `https://…ts.net`-Adresse.)

## 5. Erste Schritte in der App

1. _Einstellungen → Pokerplattformen_: z. B. „bwin“ (Online), „Casino …“ (Live), „Homegame“.
2. _Bankroll → Konto_: je Plattform/Geldort ein Konto mit **Anfangsbestand** und Stichtag.
3. Einzahlungen/Auszahlungen als _Buchung_, Geldbewegungen zwischen eigenen Konten als _Transfer_.
4. _Spiel erfassen_ (Dashboard oder Sessions): Cashgames und Turniere; Spiele desselben Abends gehören zu einer
   Session.
5. Optional: _Bankroll → Warnschwellen_, _Ziele_.
6. Kontostand abgleichen (Waage-Symbol am Konto): echten Kontostand eintragen – Differenzen werden angezeigt und
   auf Wunsch als begründete Korrektur gebucht.

Begriffe und Rechenregeln: [04-finanzkonzept.md](04-finanzkonzept.md).

## 6. Import

_Einstellungen → Import_: Dateien hochladen (auch mehrere, per Ziehen), Tabellen aus Excel einfügen, Vorlagen
herunterladen. Fehler und Konflikte stehen in eigenen Reitern; das Dashboard weist darauf hin.
Spalten und Regeln: [import-vorlagen.md](import-vorlagen.md).

## 7. Windows-Import-Agent (optional)

Der Agent lädt Dateien aus gewählten Ordnern automatisch hoch und kopiert die täglichen Backups in einen
OneDrive-Ordner. Er liest nur Dateien – keine Anmeldung bei Pokerseiten, keine Steuerung von Programmen, kein
Eingriff in laufende Spiele.

1. GitHub → **Actions** → Workflow **Windows-Agent** → Artefakt **poker-tracker-agent-windows** herunterladen und
   entpacken.
2. App: _Einstellungen → Windows-Import-Agent → Gerätezugang_. Berechtigungen „Dateien hochladen“ und
   „Backups abholen“ → **Schlüssel kopieren** (wird nur einmal angezeigt).
3. Auf dem PC **`installieren.cmd`** doppelklicken. SmartScreen-Warnung (Datei nicht signiert):
   _Weitere Informationen → Trotzdem ausführen_. Keine Administratorrechte nötig.
4. Fragen beantworten:
   - Adresse: `https://poker.<tailnet>.ts.net` (Tailscale muss auf dem PC laufen)
   - Schlüssel: aus Schritt 2 (Eingabe wird nicht angezeigt)
   - Ordner: z. B. Exportordner deiner Tabellen oder Hand-Historien; mehrere mit `;` trennen
   - Dateiendungen: Standard `.txt;.csv;.xlsx`
   - Backup-Ordner: Vorschlag `…\OneDrive\Poker-Tracker-Backups`, `-` für keine Kopien
5. Der Agent startet sofort und bei jeder Anmeldung (Aufgabenplanung „PokerTracker-Agent“, ohne Fenster).
   Status: <http://127.0.0.1:47823/>

Verhalten: Eine Datei wird erst hochgeladen, wenn sie **5 Minuten unverändert** ist (schreibt ein Pokerprogramm
noch hinein, wartet der Agent). Ist der Pi nicht erreichbar, wird automatisch später erneut versucht. Gleicher
Inhalt wird nie doppelt gesendet. Backups werden nach dem Herunterladen per Prüfsumme kontrolliert; Kopien älter
als 30 Tage löscht der Agent (die neueste bleibt immer).

Der Schlüssel liegt mit Windows-Datenschutz (DPAPI) verschlüsselt in `%APPDATA%\PokerTracker-Agent\token.dat`,
nie im Klartext in der Konfiguration. Einstellungen ändern: `poker-agent.exe setup`, Testlauf:
`poker-agent.exe once`, Entfernen: `deinstallieren.cmd` (`-Alles` löscht auch die Einstellungen; den
Gerätezugang zusätzlich in der App widerrufen).

## 8. Backups

_Einstellungen → Backup & Wiederherstellung_

- **Täglich** zur eingestellten Uhrzeit (Standard 03:30). War der Pi zu dieser Zeit aus, wird die Sicherung beim
  nächsten Start nachgeholt. Eine manuelle Sicherung am selben Tag ersetzt die automatische.
- Inhalt: Datenbank und alle Original-Importdateien. **Nicht** enthalten: Passwort, Anmeldesitzungen,
  Gerätezugänge.
- Jede Sicherung wird nach dem Schreiben vollständig entpackt und geprüft (Prüfsummen, Datenbank-Integrität).
- Aufbewahrung: 30 Tage (einstellbar); die neueste geprüfte Sicherung wird nie automatisch gelöscht.
- Ablage auf dem Pi im Add-on-Datenordner (`/data/backups`), zusätzlich über den Agenten in OneDrive.
- Home-Assistant-Backups enthalten das Add-on ebenfalls (mit konsistentem Datenbank-Snapshot).

### Wiederherstellen

1. In der Liste beim gewünschten Stand **↺ Wiederherstellen** – oder eine Backup-Datei (`.tar.gz`, z. B. aus
   OneDrive) mit **Backup hochladen** einspielen.
2. `WIEDERHERSTELLEN` eintippen und bestätigen.
3. Vorher wird **automatisch eine Sicherung des aktuellen Stands** erstellt („vor Wiederherstellung“). Damit lässt
   sich die Wiederherstellung rückgängig machen.
4. Benutzerkonto, Anmeldung und Gerätezugänge bleiben unverändert.

### Notfall (App startet nicht oder neues Gerät)

1. Add-on (neu) installieren und Ersteinrichtung durchführen (neues Passwort).
2. Über Samba **`addon_configs`** → Unterordner `…poker_tracker` → Ordner **`restore`** anlegen und die
   Backup-Datei (`pokertracker-backup-….tar.gz`) hineinkopieren.
3. Add-on neu starten. Nach etwa 30 Sekunden wird die Datei geprüft und eingespielt und anschließend in
   `….erledigt-<Zeitpunkt>` umbenannt. Bei einem Fehler heißt sie `….fehler-<Zeitpunkt>`, daneben liegt eine
   `.txt` mit dem Grund; die vorhandenen Daten bleiben dann unverändert.

## 9. Export

_Backup & Export → Datenexport (Excel)_: XLSX mit Übersicht, Konten, Cashgames, Turnieren und dem vollständigen
Kontobuch – optional für einen Zeitraum. Beträge sind Zahlen (zum Weiterrechnen). Der Export ist für Auswertung
und Archiv gedacht; zum Wiederherstellen dient das Backup.

## 10. Optional: Zugriff im Heimnetz ohne Tailscale

Add-on → _Konfiguration_ → _Netzwerk_: bei `8080/tcp` einen freien Port eintragen (z. B. `8765`) → Neustart.
Erreichbar unter `http://<IP-des-Pi>:8765` (HTTP, daher keine PWA-Installation). _Einstellungen → System_ zeigt,
welche Verbindung gerade genutzt wird.

## 11. Updates

Neuen `poker_tracker`-Ordner über den alten kopieren → Add-on-Store → ⋮ → _Nach Updates suchen_ → im Add-on
**Aktualisieren**. Vor jeder Datenbankänderung (Migration) legt die App automatisch eine Sicherung an
(`backups/pre-migration-….db`). Es empfiehlt sich trotzdem, vorher _Jetzt sichern_ zu drücken.

Agent-Update: neues ZIP entpacken, `installieren.cmd` erneut ausführen (Einstellungen bleiben erhalten; bei der
Schlüsselabfrage Enter drücken, um den bisherigen zu behalten).

## 12. Passwort vergessen

Über Samba **addon_configs** → Unterordner `…poker_tracker` eine leere Datei **`reset-password`** anlegen und das
Add-on neu starten. Im Protokoll erscheint ein Einrichtungscode für ein neues Passwort. Alle Geräte werden dabei
abgemeldet; die Datei wird automatisch gelöscht. Daten bleiben erhalten.

## 13. Fehlerdiagnose

| Problem                                   | Prüfen / Lösung                                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Add-on startet nicht                      | Reiter _Protokoll_: letzte Zeilen lesen. „Schema-Version … nicht kennt“ = Backup/Datenbank einer neueren Version → neuere App installieren. |
| Kein Tailscale-Link                       | Add-on neu starten; `tailscale_enabled` in der Konfiguration prüfen.                                                                        |
| `https://poker…` ohne gültiges Zertifikat | MagicDNS und HTTPS Certificates im Tailscale-Admin aktivieren; Add-on neu starten.                                                          |
| Ständig abgemeldet                        | Datum/Uhrzeit des Geräts prüfen; im LAN-Modus (HTTP) und über Tailscale sind es getrennte Anmeldungen.                                      |
| Import „teilweise importiert“             | _Import → Fehler_: Zeile und Grund; Ursache beheben → _Dateien → Erneut verarbeiten_.                                                       |
| Datei „nur gespeichert“                   | Kein unterstütztes Format (z. B. Hand-Historie). Sie ist sicher abgelegt und kann später ausgewertet werden.                                |
| Agent lädt nichts hoch                    | <http://127.0.0.1:47823/> öffnen: Verbindung, Ordner, „warten auf Ruhe“, Fehler. Protokoll: `%APPDATA%\PokerTracker-Agent\agent.log`.       |
| Agent: „Gerätezugang ungültig“            | In der App neuen Gerätezugang anlegen → `poker-agent.exe setup`.                                                                            |
| Backup fehlgeschlagen                     | _Backup & Wiederherstellung_: Fehlermeldung in der Liste; häufig voller Speicher (HA: _Einstellungen → System → Speicher_).                 |
| App sehr langsam                          | Reiter _Info_ des Add-ons: RAM/CPU. Sehr viele Originaldateien vergrößern nur die Backups, nicht die App.                                   |

Für Rückfragen die letzten ~30 Zeilen des Add-on-Protokolls schicken (enthält keine Passwörter; den
Einrichtungscode schwärzen).

## 14. Entfernen

Add-on-Seite → **Deinstallieren**. Achtung: Home Assistant löscht dabei den Datenordner (Datenbank, Originale,
Backups auf dem Pi). Vorher ein Backup herunterladen bzw. die OneDrive-Kopie prüfen. Danach den Tailscale-Knoten
`poker` im Tailscale-Admin entfernen.
