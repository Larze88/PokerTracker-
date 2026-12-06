# 8. Roadmap Ausbaustufe 1 (priorisiert)

**Stand 06.12.2026:** ✅ erledigt · 🔶 vorbereitet, Probelauf auf dem echten Pi steht aus.
M2: Add-on-Image wurde in einer Testumgebung gebaut und betrieben (Start, Persistenz, Neustart, sauberes Stoppen,
HA-Backup-Snapshot und Wiederherstellung). Nicht testbar waren dort Tailscale und die Alpine-Pakete (Paketserver
durch die Netzwerkrichtlinie der Testumgebung gesperrt) – das prüft der Probelauf ([installation.md](installation.md) §8).

Grundsatz: **Zuerst das Risiko klären, dann die Fachlogik.** Deshalb kommt der Deployment-Durchstich auf den echten Pi vor dem ersten Fachmodul. Jeder Meilenstein endet mit: Tests geschrieben und grün, Funktion dokumentiert, Commit.

| # | Meilenstein | Inhalt | Abnahme / Tests |
|---|---|---|---|
| **M0** ✅ | Projektbasis | Monorepo, TypeScript strict, ESLint/Prettier, Vitest, CI (GitHub Actions), `packages/shared` | CI grün |
| **M1** ✅ | Server-Grundgerüst + DB | Fastify, Config aus `/data/options.json`, better-sqlite3 + PRAGMAs, Migrationsrunner mit Prüfsummen, Stammdaten-Seed, Logger, `/health` | Migrationen idempotent; geänderte Migration → Startabbruch |
| **M2** 🔶 | **Deployment-Durchstich** | Add-on-Ordner, Dockerfile, Start-Skript, Tailscale-Userspace + `serve`, CI-Build für arm64/musl; auf dem Pi installieren | Prüfliste [02 §2.8](02-deployment-ha-os.md) vollständig auf dem echten Pi erfüllt |
| **M3** ✅ | Login & Sicherheit | Ersteinrichtung mit Einmal-Code, Argon2id, Sitzungen, CSRF, Rate-Limit, Security-Header | Integrationstests: Login, Logout, abgelaufene Sitzung, CSRF fehlt → 403, Rate-Limit |
| **M4** ✅ | Frontend-Grundgerüst + PWA | Vite/React, Dark-Theme-Design-Tokens, Layout Desktop (Sidebar) / Mobil (Bottom-Navigation), 7 Hauptbereiche als Seiten, Login-Seite, Manifest + Icons + Service Worker | Playwright: Login, Navigation Desktop + Mobil; Lighthouse-PWA-Kriterien |
| **M5** | **Bankroll-Kern (Ledger)** | Plattformen, Konten, Einzahlung/Auszahlung/Transfer/Gebühr/Bonus/Korrektur, Kontostand, Gesamtbankroll, Kontostandsabgleich, Kontoauszug | **Alle Bankroll-Pflichttests** inkl. Bilanzgleichung als Property-Test |
| **M6** | Sessions & Cashgames | Parent-Sessions, Cashgame-Erfassung (Movements), abgeleitete Buchungen, Vollständigkeitsstatus, Bearbeiten mit Audit-Log | Rake-einmal-Tests, unvollständige Session ohne Buchung, Audit-Einträge |
| **M7** | Turniere | Turnier + Teilnahme + Posten (Buy-in, Re-Entry, Rebuy, Add-on, Preisgeld, Bounty), MTT/SNG/Spin, laufende Turniere | **Alle Turnier-Pflichttests** (getrennte Gebühr, Re-Entry, Add-on, Bounty, ROI, ITM, ABI) |
| **M8** | Statistiken & Dashboard | Stats-Service mit kombinierbaren Filtern (Zeitraum, Plattform, Limit, Variante, Format, Tischgröße), Zeitreihen Tag/Woche/Monat/Jahr, Stichprobenkennzeichnung; Dashboard mit Gesamtbankroll, Gewinn, Charts, letzte Sessions, Formatübersicht | KPI-Tests gegen handberechnete Testdaten-Sätze (`testdata/`) |
| **M9** | Ziele & Warnschwellen | Zieltypen, Fortschritt, Bankroll-Untergrenzen gesamt/je Konto, Warnhinweis | Grenzfälle (genau auf Schwelle, Zeitraumgrenzen, Zeitzone) |
| **M10** | Import-Pipeline (generisch) | Upload, Paste, Ablage der Originale, Adapter-Registry, CSV-/XLSX-Vorlagenadapter, Duplikaterkennung, `import_records`, Konfliktansicht, Importfehlerliste mit erneutem Import, Speicherung von Handhistorien-Dateien | **Alle Import-Pflichttests** |
| **M11** | Windows-Import-Agent | Watcher, Stabilitätsprüfung, Queue, Uploader mit Retry, DPAPI, Statusseite, `install.ps1`, SEA-Build; Agent-Endpunkt + Token-Verwaltung im Server | Tests mit Temp-Ordnern und Mock-Server (Offline → Queue → Nachlieferung) |
| **M12** | Backup & Restore (lokal) | Täglicher Job, Online-Backup, Verifikation, Rotation, manuelles Backup, Download, Restore mit `pre_restore`, Notfall-Restore, `backup_pre` für HA | **Alle Backup-Pflichttests** (mit Fake-Timer für 30 Tage) |
| **M13** | OneDrive (über Agent) | Agent holt verifizierte Backups ab, legt sie im OneDrive-Ordner ab, Rotation 30 Tage, Abholstatus in der App | Tests mit Mock-Server und Temp-Ordner; ein manueller Test mit echtem OneDrive-Ordner |
| **M14** | XLSX-Export | Alle Exportbereiche, Formatierung | Export öffnen und Werte gegen API vergleichen (automatisiert über exceljs-Lesen) |
| **M15** | Mobile-Feinschliff | Optimierte Eingabemasken (Schnellerfassung Session/Turnier), Touch-Ziele, PWA-Installation iOS/Android | Playwright mit Mobil-Viewports, manueller Installationstest |
| **M16** | bwin-Adapter (optional) | erst nach Prüfplan [05 §5.7](05-import-und-agent.md) mit echten Dateien | Tests ausschließlich mit echten (anonymisierten) Beispieldateien |
| **M17** | Installations- und Betriebsanleitung | Installation, Konfiguration, Start/Stopp, Tailscale, Backup, Restore, Updates, Fehlerdiagnose | Anleitung einmal komplett auf dem Pi durchgespielt |

Ab **M8** ist die App mit manuellen Daten sinnvoll nutzbar und kann produktiv laufen (Backups aus M12 sollten dann zeitnah folgen – alternativ M12 vor M8 ziehen, wenn du früh echte Daten erfassen möchtest).

## Testdaten

`testdata/` enthält synthetische, handberechnete Szenarien, u. a.:

- Pokerabend mit NL10 + NL20 parallel (überlappende Zeiten → Wandzeit), drei MTTs (eins mit Re-Entry + Add-on, eins Bounty mit Bounties außerhalb ITM, eins mit Cash), ein SNG, ein Spin & Go.
- Cashgame mit mehreren Rebuys und Top-ups; Cashgame ohne Cashout (unvollständig); Live-Session mit Time Charge.
- Transferketten zwischen drei Konten, Ein-/Auszahlungen, Korrektur nach Kontostandsabgleich.
- Zeitgrenzfälle: Session über Mitternacht, Sommerzeitumstellung, Jahreswechsel.

Zu jedem Szenario existiert eine Datei mit den erwarteten Kennzahlen (Kontostände, Netto, ROI, ITM, ABI, BB/100, Stundenlohn), gegen die die Tests prüfen.
