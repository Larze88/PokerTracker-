# 7. Sicherheitskonzept

## 7.1 Bedrohungsmodell (realistisch für ein Ein-Personen-System)

| Bedrohung | Maßnahme |
|---|---|
| Zugriff aus dem Internet | Keine öffentliche Schnittstelle: kein Funnel, keine Portfreigabe. Erreichbar nur im eigenen Tailnet (optional zusätzlich LAN-Port, standardmäßig aus). |
| Fremdes Gerät im Tailnet / im LAN | Login mit Passwort ist trotzdem Pflicht; optional Tailscale-ACL. |
| Gestohlenes/verlorenes Smartphone | Sitzungen in der Oberfläche einsehen und einzeln widerrufen; Gerät im Tailnet entfernen. |
| Kompromittierter Agent-Token | Token hat nur Upload-Recht, kann nichts lesen oder löschen; Widerruf in der Oberfläche. |
| Datenabfluss über Backups/OneDrive | Keine Geheimnisse im Backup; OneDrive-Zugriff nur auf den App-Ordner. |
| Fehlbedienung (Restore, Löschen) | Pflicht-Backup vor Restore/Migration, Passwortbestätigung, `ON DELETE RESTRICT` für Finanzdaten. |

## 7.2 Maßnahmen im Detail

| Bereich | Umsetzung |
|---|---|
| Passwort | **Argon2id** (m = 19 MiB, t = 2, p = 1 laut OWASP-Minimum; auf dem Pi ca. 100–200 ms je Login – wird beim Setup gemessen und ggf. erhöht). Mindestlänge 12 Zeichen. |
| Ersteinrichtung | Beim allerersten Start existiert kein Benutzer → einmaliger Einrichtungsbildschirm zur Passwortvergabe. Bis dahin ist **nur** dieser Endpunkt erreichbar; der Einrichtungsschritt ist nach dem Anlegen dauerhaft gesperrt. Zusätzlich muss ein Einmal-Code eingegeben werden, den das Add-on ins Log schreibt (verhindert, dass ein anderes Gerät im Tailnet die Einrichtung vorwegnimmt). |
| Passwort vergessen | Kein E-Mail-Reset. Zurücksetzen über eine Datei `/data/reset-password` (nur mit Zugriff auf den Pi möglich) → beim Start Einmal-Code im Log. |
| Sitzung | Zufälliges 256-Bit-Token im Cookie `__Host-pt_session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`). In der DB nur der SHA-256-Hash. Leerlauf-Ablauf 30 Tage (PWA-tauglich), absolute Laufzeit 90 Tage, gleitende Erneuerung. Logout und „alle Sitzungen abmelden“. |
| CSRF | `SameSite=Strict` **plus** Synchronizer-Token: Jede schreibende Anfrage braucht Header `X-CSRF-Token` (aus `/api/auth/me`). Zusätzlich `Origin`-Prüfung. |
| Login-Schutz | Rate-Limit (5 Fehlversuche / 15 min → wachsende Wartezeit), Protokoll in `login_attempts`. |
| Eingabevalidierung | zod-Schemas für jeden Endpunkt (Body, Query, Params); Beträge als Ganzzahl-Cent mit Ober-/Untergrenzen; Text-Längenlimits. |
| SQL | Ausschließlich parametrisierte Abfragen (Kysely); kein String-Zusammenbau. |
| Uploads | Größenlimit, Dateien werden nie ausgeführt oder ausgeliefert mit ausführbarem Content-Type; Speicherung unter Hash-Namen (keine Pfadmanipulation über Dateinamen möglich); XLSX-Parser mit Limits gegen „Zip-Bomben“. |
| HTTP-Header | Strikte Content-Security-Policy (nur `self`, keine externen Skripte/Fonts/CDNs), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`. |
| Geheimnisse | Keine Zugangsdaten in `options.json`, Umgebungsvariablen oder Repo. OneDrive-Token verschlüsselt in `secrets.db`. Logs maskieren Tokens. |
| Agent | Token-Hash serverseitig, DPAPI clientseitig, nur HTTPS, nur Endpunkt `/api/agent/*`. |
| Abhängigkeiten | Wenige, etablierte Pakete; `npm audit` in CI; Lockfile; keine Telemetrie. |
| Externe Dienste | Ausschließlich Tailscale (Netz) und Microsoft Graph (Backup). Keine Analytics, keine CDNs, keine KI-APIs. |
