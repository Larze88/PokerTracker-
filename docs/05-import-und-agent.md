# 5. Import-System und Windows-Import-Agent

## 5.1 Adapter-Architektur

Jede Quelle ist ein Adapter mit fester Schnittstelle. Der Kern der Pipeline kennt keine plattformspezifischen Details.

```ts
interface ImportAdapter {
  key: string; // 'generic-csv', 'bwin', …
  version: string; // wird in import_records gespeichert
  /** Erkennt, ob die Datei zu diesem Adapter gehört (Signatur, Kopfzeile, Struktur). Keine Seiteneffekte. */
  detect(file: ReceivedFile): DetectResult; // { match: boolean; confidence; reason }
  /** Prüft Struktur/Pflichtfelder, ohne zu speichern. */
  validate(file: ReceivedFile): ValidationIssue[];
  /** Erzeugt das interne Importmodell. Darf keine DB-Zugriffe machen. */
  parse(file: ReceivedFile): ImportBatch;
  /** Dokumentierte Regel, wie Ergebnis und Rake dieser Quelle zu interpretieren sind (siehe 04-finanzkonzept 4.4). */
  resultSemantics: ResultSemantics;
}

interface ImportBatch {
  // internes, plattformunabhängiges Modell
  cashSessions: ImportedCashSession[]; // jeweils mit naturalKey
  tournaments: ImportedTournament[];
  tournamentEntries: ImportedEntry[];
  hands: ImportedRawHand[]; // Rohtext + platformHandId + playedAt
  transactions: ImportedTransaction[]; // z. B. aus Kassenbuch-Exports
  warnings: ImportWarning[];
}
```

Adapter sind einzeln aktivier-/deaktivierbar (`poker_platforms.adapter_enabled`). Ein deaktivierter Adapter wird bei der Erkennung übersprungen; Dateien bleiben trotzdem gespeichert.

## 5.2 Pipeline (10 Schritte)

| #   | Schritt               | Details                                                                                                                                                                                                                      | Fehlerverhalten                                                          |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | Empfangen             | Upload (multipart, max. 50 MB/Datei konfigurierbar), Paste (Textfeld), Agent (`POST /api/agent/files`). SHA-256 wird beim Empfang berechnet. **Original sofort schreibgeschützt nach `/data/files/<sha[0:2]>/<sha>` legen.** | Fehler → `import_errors(stage='receive')`                                |
| 2   | Dateityp erkennen     | Magic Bytes (ZIP/XLSX), Textkodierung (UTF-8 / UTF-16 BOM / Windows-1252), Zeilenenden                                                                                                                                       | unbekannt → Status `stored_only`                                         |
| 3   | Quelle identifizieren | alle aktiven Adapter `detect()`; höchste Konfidenz gewinnt; Mehrdeutigkeit = Fehler                                                                                                                                          | kein Adapter → `stored_only` + sichtbarer Eintrag „Format nicht erkannt“ |
| 4   | Validieren            | Adapter `validate()`                                                                                                                                                                                                         | `failed` + Fehlerliste                                                   |
| 5   | Parsen                | Adapter `parse()`, isoliert pro Datei                                                                                                                                                                                        | Teilerfolg möglich: `partially_parsed` mit Fehlern je Datensatz          |
| 6   | Internes Modell       | Normalisierung (Beträge → Cent, Zeiten → UTC, Varianten/Formate → Stammdaten-IDs)                                                                                                                                            | unbekannte Variante → Fehler, kein Raten                                 |
| 7   | Duplikate             | siehe 5.3                                                                                                                                                                                                                    | Duplikate sind **kein** Fehler, werden gezählt                           |
| 8   | Speichern             | eine SQLite-Transaktion je Datei; `import_records` mit Original-JSON                                                                                                                                                         | Rollback der Datei bei Fehler                                            |
| 9   | Zuordnen              | Parent-Session finden/erzeugen (gleicher lokaler Tag + Zeitfenster-Überlappung, konfigurierbar), Konto über Plattform                                                                                                        | nicht zuordenbar → Session ohne Parent-Vorschlag, Hinweis                |
| 10  | Status                | `import_jobs.stats_json`, `import_files.status`                                                                                                                                                                              |                                                                          |

Importe laufen in einer **seriellen In-Process-Warteschlange** (ein Import gleichzeitig) – einfach, deterministisch, für einen Benutzer ausreichend.

## 5.3 Duplikaterkennung

| Ebene                                         | Schlüssel                                                                                                                                                                                                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Datei                                         | `SHA-256` des Inhalts (`import_files.sha256 UNIQUE`). Identische Datei → sofort „bereits importiert“.                                                                                                                                                        |
| Wachsende Datei (gleicher Pfad, neuer Inhalt) | Neue Version wird als neue Datei gespeichert, `supersedes_file_id` verweist auf die alte. Ist die alte Version ein exakter **Präfix** der neuen, wird sie als `superseded` markiert (Inhalt vollständig in der neuen enthalten). Originale bleiben erhalten. |
| Hand                                          | `(platform_id, platform_hand_id)`; Fallback `(platform_id, SHA-256 des normalisierten Handtexts)`                                                                                                                                                            |
| Turnier                                       | `(platform_id, platform_tournament_id)`                                                                                                                                                                                                                      |
| Turnierteilnahme / Cashgame-Session           | natürlicher Schlüssel des Adapters (z. B. Turnier-ID + Entry-Nr.; Tisch-ID + Startzeit) in `import_records`                                                                                                                                                  |
| Manuelle Einträge                             | keine harte Sperre; Warnung bei auffälliger Ähnlichkeit (gleicher Tag, Plattform, Limit/Buy-in)                                                                                                                                                              |

## 5.4 Manuelle Änderungen vs. Re-Import

- Jeder importierte Datensatz hat genau einen unveränderlichen Originalzustand in `import_records.original_json`.
- Bearbeitet der Benutzer den Datensatz, wird `manually_edited = 1` gesetzt, alte/neue Werte landen im `audit_log`.
- Erneuter Import desselben natürlichen Schlüssels:
  - Datensatz **nicht** manuell bearbeitet und neue Daten identisch → nichts passiert.
  - **nicht** bearbeitet, neue Daten abweichend (z. B. vorher unvollständig, jetzt vollständig) → Aktualisierung, Audit-Eintrag mit `actor='import'`.
  - **manuell bearbeitet** → **keine** Änderung; `conflict_status = 'pending_review'`, Anzeige im Importbereich mit Feldvergleich „Ihr Wert / Importwert“ und Wahl „Behalten“ oder „Importwert übernehmen“.
- „Auf Importzustand zurücksetzen“ ist jederzeit möglich.

## 5.5 Generische Importformate (Phase 1)

Da Plattformformate ohne echte Beispieldateien **nicht** angenommen werden, liefert Phase 1 ein **eigenes, dokumentiertes Vorlagenformat**:

- **CSV** (Trennzeichen `;`, UTF-8, Dezimalkomma oder -punkt erkannt) und **XLSX** mit identischen Spalten.
- Drei Vorlagen zum Download in der App: `cashgames`, `turniere`, `buchungen`.
- Beispiel `turniere.csv`: `datum;start;ende;plattform;konto;name;variante;format;buyin;gebuehr;reentries;rebuy_summe;addon_summe;preisgeld;bounties;platz;teilnehmer;itm;turnier_id;notiz`
- Mit diesem Format lassen sich auch historische Excel-Aufzeichnungen übernehmen.
- **Copy & Paste**: Text wird wie eine Datei behandelt (gespeichert als `paste-<zeitstempel>.txt`, gleicher Pipeline-Weg).

## 5.6 Speicherung von Handhistorien in Phase 1

- Jede Handhistorien-Datei wird gespeichert, auch wenn das Format unbekannt ist (`stored_only`).
- Ist das Format eines Adapters bekannt, zerlegt Phase 1 die Datei bereits in einzelne Hände (`raw_hand_histories`, Rohtext + Hand-ID + Zeitpunkt) für die Duplikaterkennung und die Händezählung. Die vollständige Analyse (Aktionen, Positionen) folgt in Phase 2.
- Beim Aktivieren eines neuen Adapters können bereits gespeicherte Dateien über „Erneut verarbeiten“ nachträglich importiert werden – kein erneutes Hochladen nötig.

## 5.7 bwin-Adapter – Vorgehen

**Es wird nichts implementiert, bevor echte Beispieldateien vorliegen.** Prüfplan:

| #   | Frage                               | Wie geprüft                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Welche offiziellen Exporte gibt es? | Im bwin-Poker-Client und im Kontobereich nachsehen: lokale Handhistorien-Dateien, „Spielverlauf“/„Hand History“-Funktion, Kontoauszug/Transaktionshistorie (Download?), Turnierübersicht. Du schaust nach, ich werte die Dateien aus.                                                                                                                                                                                                                                                         |
| 2   | Dateiformate                        | anhand der Dateien (Text, HTML, XML, CSV …)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 3   | Inhalte                             | Händeformat, Hand-IDs, Zeitstempel/Zeitzone, Blinds, Stacks, Rake, Turnier-IDs, Buy-in/Fee, Platzierung                                                                                                                                                                                                                                                                                                                                                                                       |
| 4   | Anonymisierte Gegner?               | anhand der Dateien – wichtig für Phase 2 (Gegnerstatistiken nur, wenn Namen stabil sind)                                                                                                                                                                                                                                                                                                                                                                                                      |
| 5   | Sessions/Ergebnisse ableitbar?      | Prüfen, ob Buy-in, Nachkäufe und Endstand je Tisch vollständig enthalten sind. Wenn nicht: Ergebnis = `incomplete`, manuelle Ergänzung.                                                                                                                                                                                                                                                                                                                                                       |
| 6   | Zulässigkeit                        | Aktuelle AGB/Fair-Play-Regeln von bwin Poker zu Drittsoftware lesen. Nach meinem Kenntnisstand (ohne Gewähr, gehört zum Prüfauftrag) hat das Pokernetzwerk, auf dem bwin betrieben wird, in der Vergangenheit HUDs und Tracking-Software während des Spiels stark eingeschränkt. Eine **nachträgliche, rein lokale Auswertung eigener Dateien ohne Echtzeitfunktion** ist der zurückhaltendste mögliche Ansatz – die Zulässigkeit muss trotzdem anhand der aktuellen Regeln bestätigt werden. |

Benötigt von dir (später, nicht blockierend): 2–3 echte Dateien je Typ (Cashgame-Session, MTT, Sit & Go/Spin), gern mit unkenntlich gemachten Gegnernamen – aber mit unveränderter Struktur.

Rahmenbedingungen, die der Adapter garantiert: keine Anmeldung bei bwin, keine Zugangsdaten, keine Verbindung zum Konto, keine Interaktion mit dem Client, keine Echtzeitfunktion, nur lokale Dateien.

## 5.8 Windows-Import-Agent

### Zweck und Grenzen

Überwacht ausgewählte Ordner und überträgt neue/geänderte Dateien an die Poker-App. **Er liest nur Dateien.** Kein Zugriff auf Pokerprogramme, keine Fenster-/Prozessinteraktion, keine Bildschirmauswertung, kein Overlay.

### Aufbau

```mermaid
flowchart LR
  W["Watcher<br/>(chokidar, + periodischer Scan alle 5 min)"] --> S["Stabilitätsprüfung<br/>Größe/mtime 30 s unverändert"]
  S --> H["SHA-256 berechnen<br/>Vergleich mit lokalem Index"]
  H -- "neu/geändert" --> Q[("Persistente Queue<br/>%LOCALAPPDATA%\\PokerTrackerAgent\\queue")]
  Q --> U["Uploader<br/>HTTPS + Geräte-Token"]
  U -- "201/200 (neu oder Duplikat)" --> X["als übertragen markieren"]
  U -- "Netzwerkfehler/5xx" --> R["Retry mit exp. Backoff<br/>30 s … max. 30 min"]
  U -- "4xx (z. B. Token ungültig)" --> E["Fehler, kein Endlos-Retry<br/>Status: Eingriff nötig"]
  R --> Q
```

| Thema             | Lösung                                                                                                                                                                                                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Technik           | Node.js 24 + TypeScript, ausgeliefert als **Single Executable (Node SEA)** – keine Node-Installation nötig. Nur reine JS-Abhängigkeiten (chokidar), keine nativen Module.                                                                                                                             |
| Autostart         | **Aufgabenplanung „Bei Anmeldung“** im Benutzerkontext (nicht als SYSTEM-Dienst): Pokerdateien liegen im Benutzerprofil, ein Dienst unter LocalSystem hätte darauf keinen sauberen Zugriff. Unsichtbar im Hintergrund, Neustart bei Absturz durch die Aufgabenplanung. `install.ps1` richtet das ein. |
| Wachsende Dateien | Handhistorien werden während des Spiels fortgeschrieben → Upload erst nach 30 s ohne Änderung; jede neue Version wird übertragen, der Server dedupliziert auf Hand-Ebene (5.3). Datei wird nur lesend mit Freigabe für andere Prozesse geöffnet.                                                      |
| Warteschlange     | Append-only JSON-Lines + Index-Datei; übersteht Neustart/Absturz.                                                                                                                                                                                                                                     |
| Duplikate (lokal) | Index `Pfad → letzter übertragener SHA-256`; zusätzlich prüft der Server inhaltsbasiert.                                                                                                                                                                                                              |
| Authentifizierung | Geräte-Token, in der Web-App unter _Einstellungen → Import → Agent_ erzeugt (nur einmal angezeigt; Server speichert nur den Hash). Berechtigung ausschließlich `agent_upload`. Auf dem PC per **Windows DPAPI** (benutzergebunden) verschlüsselt gespeichert.                                         |
| Transport         | Ausschließlich `https://poker.<tailnet>.ts.net` (Tailscale + TLS). HTTP-URLs werden abgelehnt.                                                                                                                                                                                                        |
| Konfiguration     | `config.json`: Server-URL, Ordnerliste mit Dateimustern (z. B. `*.txt`), Ausschlüsse. Bearbeitung über die lokale Statusseite oder Datei.                                                                                                                                                             |
| Statusübersicht   | Lokale Seite `http://127.0.0.1:<port>` (nur Loopback): Verbindung, überwachte Ordner, Warteschlange, letzte Übertragungen, Fehler. Zusätzlich sieht die Web-App unter _Import_ die Agent-Uploads (`import_jobs.channel='agent'`) und den letzten Kontakt des Tokens.                                  |
| Protokoll         | Rotierende Logdatei in `%LOCALAPPDATA%\PokerTrackerAgent\logs` (max. 5 × 5 MB).                                                                                                                                                                                                                       |
| Ressourcen        | Ereignisbasiert, im Leerlauf ~0 % CPU, ca. 40–70 MB RAM.                                                                                                                                                                                                                                              |

Server-Endpunkt: `POST /api/agent/files` mit Headern `Authorization: Bearer <token>`, `X-Content-SHA256`, `X-Client-Path`; Body = Dateiinhalt (Streaming). Antwort `201 { status: 'neu', importFileId }` oder `200 { status: 'duplikat' }`. Idempotent: gleicher SHA-256 → gleicher Effekt.
