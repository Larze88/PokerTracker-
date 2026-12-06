# 7. Sicherheitskonzept

## 7.1 Bedrohungsmodell (realistisch für ein Ein-Personen-System)

| Bedrohung | Maßnahme |
|---|---|
| Zugriff aus dem Internet | Keine öffentliche Schnittstelle: kein Funnel, keine Portfreigabe. Erreichbar nur im eigenen Tailnet (optional zusätzlich LAN-Port, standardmäßig aus). |
| Fremdes Gerät im Tailnet / im LAN | Login mit Passwort ist trotzdem Pflicht; optional Tailscale-ACL. |
| Gestohlenes/verlorenes Smartphone | Sitzungen in der Oberfläche einsehen und einzeln widerrufen; Gerät im Tailnet entfernen. |
| Kompromittierter Agent-Token | Token kann nur Dateien hochladen und Backups abholen (Backups enthalten Pokerdaten, aber keine Geheimnisse); Widerruf in der Oberfläche. |
| Datenabfluss über Backups/OneDrive | Keine Geheimnisse im Backup; die App hat keinen Zugriff auf OneDrive, nur der Agent legt Dateien in einen lokalen Ordner. |
| Fehlbedienung (Restore, Löschen) | Pflicht-Backup vor Restore/Migration, Passwortbestätigung, `ON DELETE RESTRICT` für Finanzdaten. |

## 7.2 Maßnahmen im Detail

| Bereich | Umsetzung |
|---|---|
| Passwort | **Argon2id** (m = 19 MiB, t = 2, p = 1 laut OWASP-Minimum; auf dem Pi ca. 100–200 ms je Login – wird beim Setup gemessen und ggf. erhöht). Mindestlänge 12 Zeichen. |
| Ersteinrichtung | Beim allerersten Start existiert kein Benutzer → einmaliger Einrichtungsbildschirm zur Passwortvergabe. Bis dahin ist **nur** dieser Endpunkt erreichbar; der Einrichtungsschritt ist nach dem Anlegen dauerhaft gesperrt. Zusätzlich muss ein Einmal-Code eingegeben werden, den das Add-on ins Log schreibt (nach 5 Fehlversuchen wird ein neuer erzeugt) (verhindert, dass ein anderes Gerät im Tailnet die Einrichtung vorwegnimmt). |
| Passwort vergessen | Kein E-Mail-Reset. Zurücksetzen über eine Datei `reset-password` im Add-on-Konfigurationsordner (Samba-Freigabe `addon_configs`, nur mit Zugriff auf den Pi möglich) → beim Start Einmal-Code im Log, alle Sitzungen werden beendet. |
| Sitzung | Zufälliges 256-Bit-Token im Cookie `__Host-pt_session` (`HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`); beim optionalen LAN-Zugang über HTTP `pt_session` ohne `Secure`. In der DB nur der SHA-256-Hash. Leerlauf-Ablauf 30 Tage (PWA-tauglich), absolute Laufzeit 90 Tage, gleitende Erneuerung. Logout und „alle Sitzungen abmelden“. |
| CSRF | `SameSite=Strict` **plus** Synchronizer-Token: Jede schreibende Anfrage braucht Header `X-CSRF-Token` (aus `/api/auth/me`). Zusätzlich `Origin`-Prüfung. |
| Login-Schutz | Rate-Limit je Client-IP: 5 Fehlversuche / 15 min, danach Sperre bis zum Ablauf des Fensters (`Retry-After`); Zähler setzt bei erfolgreichem Login zurück. Protokoll in `login_attempts`. Gilt auch für Einrichtungscode und Passwortänderung. |
| Eingabevalidierung | zod-Schemas für jeden Endpunkt (Body, Query, Params); Beträge als Ganzzahl-Cent mit Ober-/Untergrenzen; Text-Längenlimits. |
| SQL | Ausschließlich parametrisierte, vorbereitete Statements (better-sqlite3); kein String-Zusammenbau. |
| Uploads | Größenlimit, Dateien werden nie ausgeführt oder ausgeliefert mit ausführbarem Content-Type; Speicherung unter Hash-Namen (keine Pfadmanipulation über Dateinamen möglich); XLSX-Parser mit Limits gegen „Zip-Bomben“. |
| HTTP-Header | Strikte Content-Security-Policy (nur `self`, keine externen Skripte/Fonts/CDNs), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`. |
| Geheimnisse | Keine Zugangsdaten in `options.json`, Umgebungsvariablen oder Repo. Sitzungs- und Geräte-Tokens nur als SHA-256-Hash in der DB. Logs enthalten keine Cookies/Tokens. |
| Agent | Token-Hash serverseitig, DPAPI clientseitig, nur HTTPS, nur Endpunkte `/api/agent/*`; Berechtigungen `agent_upload` und `backup_pull` getrennt. |
| Abhängigkeiten | Wenige, etablierte Pakete; `npm audit` in CI; Lockfile; keine Telemetrie. |
| Externe Dienste | Ausschließlich Tailscale (Netz). OneDrive wird nur indirekt über den OneDrive-Client auf dem PC genutzt. Keine Analytics, keine CDNs, keine KI-APIs. |
