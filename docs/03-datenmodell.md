# 3. Datenmodell (Entwurf)

Das vollständige DDL liegt in [`schema-entwurf.sql`](schema-entwurf.sql). Es wurde gegen SQLite ausgeführt (38 Tabellen, alle Constraints gültig; Vorzeichen- und Transferregeln werden bereits von der Datenbank erzwungen).

## 3.1 Konventionen

| Thema        | Regel                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Geld         | `INTEGER` in **Cent** (`*_cents`). Keine Fließkommazahlen für Geld – weder in der DB noch in der Rechenlogik. Quoten (ROI, BB/100) werden erst ganz am Ende als Dezimalzahl berechnet und nur zur Anzeige gerundet. |
| Währung      | Basis EUR. Spalte `currency` existiert bereits, ist in Phase 1 per CHECK auf `EUR` festgelegt → Mehrwährung später per Migration möglich, ohne das Modell umzubauen.                                                |
| Zeitpunkte   | `TEXT` ISO-8601 in **UTC** (`*_at`). Anzeige in Europe/Berlin (`dd.MM.yyyy HH:mm`).                                                                                                                                 |
| Kalendertage | `TEXT 'YYYY-MM-DD'` in **Europe/Berlin** (`*_date`). Zuordnung zu „Tag/Woche/Monat/Jahr“ erfolgt über `parent_sessions.session_date` → eine Session über Mitternacht zählt zum Starttag. Woche = ISO-Woche (Mo–So). |
| Enums        | `TEXT` + `CHECK`, damit Backups/Exports lesbar bleiben.                                                                                                                                                             |
| Änderbarkeit | Optimistisches Locking über `version`; jede Änderung schreibt `audit_log`.                                                                                                                                          |
| Löschen      | Finanzrelevante Datensätze werden nicht hart gelöscht, solange Buchungen daran hängen (`ON DELETE RESTRICT`).                                                                                                       |
| Migrationen  | Nummerierte SQL-Dateien, Prüfsumme in `schema_migrations`; bereits angewendete Migrationen dürfen nicht verändert werden (Start bricht sonst ab). Vor jeder Migration automatisches Backup.                         |

## 3.2 Entitäten und Abbildung auf die Anforderungsliste

| Gefordert                                              | Tabelle(n)                                                           | Bemerkung                                                                                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User                                                   | `users`, `auth_sessions`, `login_attempts`, `api_tokens`             | `CHECK (id = 1)` erzwingt Ein-Benutzer-System.                                                                                                          |
| PokerPlatform                                          | `poker_platforms`                                                    | `kind`: online / live / home. Home Games = Plattformtyp, kein eigenes Format.                                                                           |
| PokerVariant                                           | `poker_variants`                                                     | NLH, PLO; erweiterbar (PLO5, FLH …) ohne Schemaänderung.                                                                                                |
| GameFormat                                             | `game_formats`                                                       | CASH, MTT, SNG, SPIN (Jackpot-SNG); `category` cash/tournament.                                                                                         |
| BankrollAccount                                        | `bankroll_accounts`                                                  | Anfangsbestand + Stichtag.                                                                                                                              |
| BankrollTransaction                                    | `bankroll_transactions`                                              | Zentrales Hauptbuch, siehe [04-finanzkonzept.md](04-finanzkonzept.md).                                                                                  |
| –                                                      | `balance_snapshots`                                                  | Abgleich mit dem tatsächlichen Plattform-Kontostand.                                                                                                    |
| (Warnschwellen)                                        | `bankroll_thresholds`                                                | `account_id NULL` = Gesamtbankroll.                                                                                                                     |
| ParentSession                                          | `parent_sessions`                                                    | Pokerabend; enthält Cashgames und Turnierteilnahmen.                                                                                                    |
| GameSession                                            | `game_sessions` + `session_movements`                                | Ein Cashgame-Tisch/Limit; Buy-in, Rebuy, Nachkauf, Cashout als Einzelbewegungen.                                                                        |
| Tournament                                             | `tournaments`                                                        | Definition (Name, Buy-in, Gebühr, Teilnehmer …). Duplikatschlüssel `(platform_id, platform_tournament_id)`.                                             |
| TournamentEntry                                        | `tournament_entries` + `tournament_entry_items`                      | Eigene Teilnahme; alle Geldpositionen (Buy-in, Re-Entry, Rebuy, Add-on, Preisgeld, Bounty) als Einzelposten mit getrenntem Einsatz- und Gebührenanteil. |
| ImportJob / ImportFile / ImportError                   | `import_jobs`, `import_files`, `import_errors`                       | Datei-Duplikate über `sha256 UNIQUE`.                                                                                                                   |
| RawHandHistory                                         | `raw_hand_histories`                                                 | Phase 1: Rohtext pro Hand (sofern Format bekannt) mit Duplikatschlüsseln; sonst nur Datei gespeichert.                                                  |
| –                                                      | `import_records`                                                     | Unveränderlicher Originalzustand jedes importierten Objekts + Konfliktstatus.                                                                           |
| –                                                      | `audit_log`                                                          | Nachvollziehbare Änderungen (alt/neu je Feld, Akteur, Grund).                                                                                           |
| Goal / GoalProgress                                    | `goals`, `goal_progress`                                             | Automatische Zieltypen werden live berechnet; `goal_progress` nur für freie Ziele.                                                                      |
| BackupJob                                              | `backup_jobs`                                                        | Lokaler und OneDrive-Status getrennt.                                                                                                                   |
| AppSettings                                            | `app_settings`                                                       | Key/Value (JSON). Geheimnisse **nicht** hier.                                                                                                           |
| Hand, HandPlayer, HandAction, HandStreet, HandPosition | `hands`, `hand_players`, `hand_actions`, `hand_streets`, `positions` | Phase 2. Beträge je nach Spielart in Cent oder Chips (`amount_unit`).                                                                                   |
| OpponentStats                                          | `players`, `opponent_stats`                                          | Phase 2; Zähler (Gelegenheiten/Treffer) statt Prozentwerte → exakt neu aggregierbar.                                                                    |
| HandTag, HandNote                                      | `hand_tags`, `hand_tag_links`, `hand_notes`                          | Phase 2.                                                                                                                                                |

## 3.3 Beziehungen (vereinfacht)

```mermaid
erDiagram
  poker_platforms ||--o{ bankroll_accounts : "optional"
  bankroll_accounts ||--o{ bankroll_transactions : bucht
  bankroll_accounts ||--o{ balance_snapshots : abgleich
  parent_sessions ||--o{ game_sessions : enthält
  parent_sessions ||--o{ tournament_entries : enthält
  game_sessions ||--o{ session_movements : hat
  game_sessions ||--o{ bankroll_transactions : "erzeugt (derived)"
  tournaments ||--o{ tournament_entries : hat
  tournament_entries ||--o{ tournament_entry_items : hat
  tournament_entries ||--o{ bankroll_transactions : "erzeugt (derived)"
  import_jobs ||--o{ import_files : umfasst
  import_files ||--o{ import_errors : hat
  import_files ||--o{ raw_hand_histories : enthält
  import_files ||--o{ import_records : liefert
  raw_hand_histories ||--o| hands : "Phase 2"
  hands ||--o{ hand_players : hat
  hands ||--o{ hand_actions : hat
  goals ||--o{ goal_progress : hat
```

## 3.4 Offene Modellierungsentscheidungen (mit Vorschlag)

1. **Cent-Auflösung reicht?** Online-Mikrolimits verwenden kleinste Einheiten von 0,01 €. Sollte eine Plattform in Handhistorien Bruchteile von Cent ausweisen (z. B. Rake-Anteile), werden diese in Phase 2 in `hands` als Ganzzahl in einer feineren Einheit gespeichert; das Ledger bleibt in Cent. → Entscheidung, sobald echte Dateien vorliegen.
2. **Ø Spieleranzahl am Tisch** (`avg_players`) ist die einzige REAL-Spalte außerhalb von Phase-2-Statistikfeldern – bewusst, da kein Geldwert.
3. **Turnier ohne Plattform-ID (manuell):** keine automatische Duplikatsperre, aber Warnung bei gleichem Datum + Name + Buy-in.
