# Abnahmetest – was du prüfen solltest

Alles hier wurde automatisiert getestet (Rechenlogik, API, echter Browser auf Desktop und iPhone-Größe, Agent gegen
einen echten Server). **Nicht** automatisch prüfbar waren: dein Raspberry Pi, Home Assistant, Tailscale, Windows
mit OneDrive und echte Pokerdaten. Darum geht es hier. Installation: [installation.md](installation.md).

Bitte je Zeile ✅ / ❌ und bei ❌ eine kurze Beschreibung (bei Server-Problemen die letzten ~30 Zeilen des
Add-on-Protokolls) zurückmelden.

## A. Installation und Zugang

| #   | Prüfung                                      | Erwartung                                                   | Ergebnis |
| --- | -------------------------------------------- | ----------------------------------------------------------- | -------- |
| A1  | Systeminformationen in HA                    | Architektur `aarch64`; Speichermedium (SD/SSD) notieren     |          |
| A2  | Add-on installieren und starten              | startet, Protokoll ohne Fehler                              |          |
| A3  | Tailscale-Link, Knoten `poker`               | Adresse `https://poker.….ts.net` im Protokoll               |          |
| A4  | Adresse im Browser                           | Schloss-Symbol (gültiges Zertifikat), Einrichtung erscheint |          |
| A5  | Ersteinrichtung, Login auf PC und Smartphone | funktioniert                                                |          |
| A6  | PWA auf dem Smartphone installieren          | App-Symbol, startet ohne Browserleiste                      |          |
| A7  | Add-on neu starten                           | weiterhin angemeldet, Daten vorhanden                       |          |
| A8  | Home Assistant und Life-OS                   | laufen unverändert weiter                                   |          |
| A9  | RAM des Add-ons (Reiter Info) nach einem Tag | notieren                                                    |          |
| A10 | Optional: LAN-Port                           | `http://<IP>:<Port>` funktioniert                           |          |

## B. Bankroll – mit echten Zahlen

| #   | Prüfung                                                                     | Erwartung                                                  | Ergebnis |
| --- | --------------------------------------------------------------------------- | ---------------------------------------------------------- | -------- |
| B1  | Plattformen und Konten mit echtem Anfangsbestand anlegen                    | Gesamtbankroll = Summe der Konten                          |          |
| B2  | Einzahlung erfassen                                                         | Cashflow steigt, **Nettogewinn unverändert**               |          |
| B3  | Transfer zwischen zwei Konten (mit Gebühr)                                  | Gesamtbankroll sinkt nur um die Gebühr; Gewinn unverändert |          |
| B4  | Kontostand abgleichen (Waage-Symbol) mit dem echten Stand bei der Plattform | Differenz korrekt; Korrektur nur mit Begründung            |          |
| B5  | Warnschwelle über dem aktuellen Stand setzen                                | Warnhinweis erscheint (Bankroll und Dashboard)             |          |

## C. Sessions, Turniere, Statistik

| #   | Prüfung                                               | Erwartung                                                        | Ergebnis |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------- | -------- |
| C1  | Einen echten Pokerabend erfassen (Cashgame + Turnier) | Ergebnis und Kontostand stimmen mit der Plattform überein        |          |
| C2  | Cashgame mit separater Gebühr (Live: Time Charge)     | Gebühr unter „Rake & Gebühren“, Netto = Ergebnis − Gebühr        |          |
| C3  | Turnier mit Re-Entry und Bounty                       | ROI, ITM, Netto plausibel                                        |          |
| C4  | Laufendes Turnier, später als beendet eintragen       | erst Einsatz gebucht, danach Endergebnis                         |          |
| C5  | Spiel bearbeiten                                      | Symbol „Änderungsprotokoll“ zeigt die Änderung                   |          |
| C6  | Statistik mit Filtern (Zeitraum, Plattform, Format)   | Werte passen; bei wenigen Spielen Hinweis „Geringe Aussagekraft“ |          |
| C7  | Ziel anlegen                                          | Fortschritt bewegt sich mit neuen Sessions                       |          |
| C8  | Bedienung am Smartphone: ein Spiel erfassen           | gut bedienbar, nichts abgeschnitten                              |          |

## D. Import

| #   | Prüfung                                                                                          | Erwartung                                                                              | Ergebnis |
| --- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------- |
| D1  | Vorlage „Buchungen“ herunterladen, in Excel ausfüllen, als XLSX hochladen                        | Buchungen erscheinen                                                                   |          |
| D2  | Dieselbe Datei erneut hochladen                                                                  | „bereits importiert“, keine Doppelbuchung                                              |          |
| D3  | Zeile mit unbekanntem Konto                                                                      | Fehlerliste mit Zeilennummer; nach Anlegen des Kontos „Erneut verarbeiten“             |          |
| D4  | Importierten Eintrag in der App ändern, dann Datei mit geänderter Zeile (gleiche ID) importieren | Konflikt, nichts überschrieben; „Manuell behalten“ / „Import übernehmen“ funktionieren |          |
| D5  | Tabelle aus Excel kopieren und unter „Text einfügen“ einfügen                                    | wird importiert                                                                        |          |
| D6  | Eine Hand-Historie oder beliebige Datei hochladen                                                | „nur gespeichert“, Original herunterladbar und identisch                               |          |

## E. Windows-Agent und OneDrive

| #   | Prüfung                                                  | Erwartung                                                                                                     | Ergebnis |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------- |
| E1  | `installieren.cmd` ausführen                             | Einrichtung klappt, „Verbindung … ok“                                                                         |          |
| E2  | <http://127.0.0.1:47823/>                                | „verbunden als …“, Ordner sichtbar                                                                            |          |
| E3  | CSV-Vorlage in den überwachten Ordner legen              | nach gut 5 Minuten in der App unter Import → Dateien (Kanal „Windows-Agent“)                                  |          |
| E4  | PC neu starten, anmelden                                 | Agent läuft wieder (Statusseite)                                                                              |          |
| E5  | In der App „Jetzt sichern“                               | innerhalb von 60 Minuten liegt die Datei im OneDrive-Ordner und wird synchronisiert; in der App „in OneDrive“ |          |
| E6  | Pi kurz aus / Tailscale am PC aus, Datei in Ordner legen | Agent wartet; danach automatisch nachgeliefert                                                                |          |
| E7  | Während eines echten Spiels                              | keinerlei Einfluss auf den Pokerclient                                                                        |          |

## F. Backup und Wiederherstellung

| #   | Prüfung                                                                                              | Erwartung                                                                          | Ergebnis |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------- |
| F1  | Am nächsten Morgen                                                                                   | automatische Sicherung „täglich“ vorhanden, „geprüft“                              |          |
| F2  | Testbuchung anlegen, dann Wiederherstellen auf den Stand davor                                       | Testbuchung weg, Sicherung „vor Wiederherstellung“ vorhanden, weiterhin angemeldet |          |
| F3  | Diese Sicherung „vor Wiederherstellung“ wiederherstellen                                             | Testbuchung wieder da                                                              |          |
| F4  | XLSX-Export öffnen                                                                                   | Werte stimmen mit der App überein                                                  |          |
| F5  | HA-Backup (_Einstellungen → System → Backups_)                                                       | läuft ohne Fehler                                                                  |          |
| F6  | Optional (Notfall): Backup-Datei in `addon_configs/…poker_tracker/restore` legen, Add-on neu starten | Datei wird zu `….erledigt-…`, Daten entsprechen dem Backup                         |          |

## Was danach kommt

- **bwin-Import (M16):** Sobald du echte Beispieldateien von bwin hast (Kontoauszug/Transaktionsliste,
  Turnier-Zusammenfassung, Hand-Historie), bitte anonymisiert schicken – erst dann wird ein Adapter gebaut.
  Bis dahin werden solche Dateien unverändert gespeichert und können später nachträglich ausgewertet werden.
- **Handanalyse (Phase 2):** baut auf den gespeicherten Hand-Historien auf.
