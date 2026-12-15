# 9. Technische Risiken und offene Entscheidungen

## 9.1 Risiken

| #   | Risiko                                                                                          | Auswirkung                                                                   | Gegenmaßnahme                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **bwin-Dateien nicht verfügbar, unvollständig oder Nutzung durch AGB eingeschränkt**            | Kein automatischer bwin-Import                                               | App ist vollständig ohne bwin nutzbar (manuell, CSV/XLSX). Adapter erst nach Prüfung echter Dateien und Regeln.                                                                          |
| R2  | **Handhistorien erlauben keine vollständige Abrechnung** (Buy-ins/Top-ups/Cashout fehlen)       | Falsche Cashgame-Ergebnisse                                                  | Status `incomplete`, keine Ergebnisbuchung, manuelle Ergänzung; Kontostandsabgleich deckt Lücken auf.                                                                                    |
| R3  | HA OS läuft als 32-Bit (`armv7`)                                                                | Andere Prebuilds/Images nötig                                                | Wird in M2 geprüft; Unterstützung für `armv7` wäre machbar, aber Node-Images und native Prebuilds sind dort schlechter verfügbar → 64-Bit dringend empfohlen.                            |
| R4  | SD-Karte als Systemspeicher                                                                     | Verschleiß, Datenverlust                                                     | Tägliche Backups + OneDrive; Empfehlung SSD.                                                                                                                                             |
| R5  | ~~OneDrive-App-Registrierung~~ entfällt; neu: Backups landen nur in OneDrive, wenn der PC läuft | Lücke bei langer PC-Abwesenheit                                              | Abholstatus + Warnung in _Einstellungen → Backup_; lokale Backups auf dem Pi bleiben 30 Tage.                                                                                            |
| R6  | Tailscale ohne Internet / Koordinationsserver nicht erreichbar                                  | Zugriff eingeschränkt                                                        | Optionaler LAN-Port.                                                                                                                                                                     |
| R7  | Tailscale-HTTPS-Zertifikate werden in öffentlichen Certificate-Transparency-Logs gelistet       | Hostname `poker.<tailnet>.ts.net` ist öffentlich sichtbar (nicht erreichbar) | Neutralen Hostnamen und Tailnet-Namen wählen; keine Erreichbarkeit von außen.                                                                                                            |
| R8  | Wachsende Handhistorien-Dateien erzeugen viele Dateiversionen                                   | Speicherbedarf                                                               | Präfix-Erkennung → ältere Versionen `superseded`; optional später Bereinigung vollständig enthaltener Versionen (nur nach expliziter Entscheidung, da „Originale unverändert erhalten“). |
| R9  | Backup-Größe wächst mit Handhistorien (Phase 2)                                                 | Lange Backup-Zeiten, OneDrive-Platz                                          | Größe wird überwacht; inkrementelles Sichern der unveränderlichen Originaldateien als vorbereitete Option.                                                                               |
| R10 | Uhrzeit/Zeitzonen der Plattformdateien unklar                                                   | Falsche Tageszuordnung                                                       | Adapter muss Zeitzone der Quelle explizit festlegen; Tests mit Sommerzeit.                                                                                                               |
| R11 | Supervisor-Updates ändern Add-on-Verhalten                                                      | Startprobleme                                                                | Minimaler Gebrauch von Supervisor-Funktionen (kein API-Zugriff, kein Ingress), Standard-Image `node:24-alpine`.                                                                          |
| R12 | iOS-PWA-Einschränkungen (Speicher, Cookies)                                                     | Abmeldungen auf dem iPhone                                                   | Lange Sitzungsdauer, keine Abhängigkeit von Offline-Speicher.                                                                                                                            |

## 9.2 Festgelegte Regeln (bestätigt am 06.12.2026)

1. **Rakeback/Boni** zählen nicht zum Pokergewinn, sondern werden separat ausgewiesen (Kennzahl „Netto inkl. Boni“ zusätzlich).
2. **ROI und ABI** werden **inklusive Turniergebühren** berechnet; „ABI ohne Gebühr“ wird zusätzlich angezeigt.
3. **Bounties ohne bezahlten Platz** zählen nicht als ITM, aber als Rückfluss im Gewinn.
4. **Tageszuordnung** über das Startdatum der übergeordneten Session (Session über Mitternacht = Starttag).
5. **Stundenlohn** basiert auf Wandzeit (Multitabling wird nicht doppelt gezählt).
6. **Nur EUR** in Phase 1; Turniere in Fremdwährung müssen manuell in EUR erfasst werden.
7. Laufende Turniere buchen die Investition sofort, den Rückfluss bei Abschluss.

## 9.3 Entscheidungen (06.12.2026)

| Frage                        | Entscheidung                                | Auswirkung                                                                                                     |
| ---------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Hardware                     | Raspberry Pi 4, 4 GB RAM                    | Ressourcen unkritisch                                                                                          |
| Architektur / Speichermedium | noch offen                                  | Architektur wird im Probelauf geprüft ([installation.md](installation.md) §0); SD vs. SSD weiterhin offen (R4) |
| Deployment                   | Lokales Add-on wie Life-OS, Samba vorhanden | Installationsweg Variante A                                                                                    |
| Tailscale                    | Tailscale-Add-on läuft bereits              | Poker-Tracker bringt trotzdem einen eigenen, getrennten Knoten mit                                             |
| OneDrive                     | einfache Variante                           | Backups über Windows-Agent in den OneDrive-Ordner, keine App-Registrierung (R5 entfällt)                       |
| LAN-Zugriff                  | gewünscht, wenn einfach                     | Optionaler Host-Port, standardmäßig aus                                                                        |
| Annahmen 9.2                 | bestätigt                                   | gelten als feste Regeln                                                                                        |
