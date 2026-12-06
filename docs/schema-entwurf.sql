-- =====================================================================
-- PokerTracker – SQLite-Schema, ENTWURF v0.1 (Planungsphase)
-- =====================================================================
-- Konventionen
--   * Geldbeträge: INTEGER in Cent (Suffix _cents). Keine REAL-Spalten für Geld.
--   * Zeitpunkte: TEXT, ISO-8601 in UTC, z. B. '2026-12-01T19:30:00.000Z' (Suffix _at).
--   * Kalenderdaten: TEXT 'YYYY-MM-DD' in Europe/Berlin (Suffix _date).
--   * Bool: INTEGER 0/1 mit CHECK.
--   * Enums: TEXT mit CHECK-Constraint (lesbar in Backups/Exports).
--   * Jede Tabelle hat created_at / updated_at, wo sinnvoll.
--   * PRAGMA foreign_keys = ON; journal_mode = WAL (wird beim Start gesetzt).
-- Dieses Schema wird später in nummerierte Migrationen aufgeteilt
-- (001_basis.sql, 002_ledger.sql, ...). Es ist ein Entwurf zur Abstimmung.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------
-- 0. Migrationsverwaltung
-- ---------------------------------------------------------------------
CREATE TABLE schema_migrations (
  version      INTEGER PRIMARY KEY,
  name         TEXT    NOT NULL,
  checksum     TEXT    NOT NULL,            -- SHA-256 der Migrationsdatei
  applied_at   TEXT    NOT NULL
);

-- ---------------------------------------------------------------------
-- 1. Benutzer & Authentifizierung (Ein-Benutzer-System)
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id              INTEGER PRIMARY KEY,
  username        TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,         -- Argon2id (PHC-String)
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  last_login_at   TEXT,
  CHECK (id = 1)                            -- erzwingt genau einen Benutzer
);

CREATE TABLE auth_sessions (
  id              TEXT    PRIMARY KEY,      -- SHA-256 des Cookie-Tokens (Token selbst wird nie gespeichert)
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token      TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  last_seen_at    TEXT    NOT NULL,
  expires_at      TEXT    NOT NULL,
  user_agent      TEXT
);
CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);

-- Geräte-Tokens, z. B. für den Windows-Import-Agenten (nur Upload-Berechtigung)
CREATE TABLE api_tokens (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL,         -- "Windows-PC Arbeitszimmer"
  token_hash      TEXT    NOT NULL UNIQUE,  -- SHA-256 des Tokens
  token_prefix    TEXT    NOT NULL,         -- erste 8 Zeichen zur Wiedererkennung
  scope           TEXT    NOT NULL CHECK (scope IN ('agent_upload','backup_pull')),
  created_at      TEXT    NOT NULL,
  last_used_at    TEXT,
  revoked_at      TEXT
);

CREATE TABLE login_attempts (
  id              INTEGER PRIMARY KEY,
  attempted_at    TEXT    NOT NULL,
  remote_addr     TEXT,
  success         INTEGER NOT NULL CHECK (success IN (0,1))
);

-- ---------------------------------------------------------------------
-- 2. Stammdaten: Plattformen, Varianten, Formate
-- ---------------------------------------------------------------------
CREATE TABLE poker_platforms (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL UNIQUE,  -- "bwin", "Live Casino XY", "Home Game Freitag"
  kind            TEXT    NOT NULL CHECK (kind IN ('online','live','home')),
  adapter_key     TEXT,                     -- z. B. 'bwin' (NULL = kein Import-Adapter)
  adapter_enabled INTEGER NOT NULL DEFAULT 0 CHECK (adapter_enabled IN (0,1)),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  notes           TEXT,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

CREATE TABLE poker_variants (
  id              INTEGER PRIMARY KEY,
  code            TEXT    NOT NULL UNIQUE,  -- 'NLH', 'PLO', später 'PLO5', 'FLH', ...
  name            TEXT    NOT NULL,         -- "No Limit Hold'em"
  game_family     TEXT    NOT NULL CHECK (game_family IN ('holdem','omaha','other')),
  betting         TEXT    NOT NULL CHECK (betting IN ('no_limit','pot_limit','fixed_limit','mixed')),
  hole_cards      INTEGER NOT NULL,         -- 2 / 4 / 5 – relevant für Phase 2
  sort_order      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE game_formats (
  id              INTEGER PRIMARY KEY,
  code            TEXT    NOT NULL UNIQUE,  -- 'CASH', 'MTT', 'SNG', 'SPIN'
  name            TEXT    NOT NULL,         -- "Cash Game", "MTT", "Sit & Go", "Spin & Go"
  category        TEXT    NOT NULL CHECK (category IN ('cash','tournament')),
  sort_order      INTEGER NOT NULL DEFAULT 0
);
-- Home Games sind KEIN eigenes Format: Plattform.kind = 'home' + Format CASH oder MTT/SNG.
-- Dadurch bleiben Home-Game-Cashgames mit Cashgame-Kennzahlen vergleichbar.

-- ---------------------------------------------------------------------
-- 3. Bankroll: Konten, Buchungen (Ledger), Warnschwellen, Abgleiche
-- ---------------------------------------------------------------------
CREATE TABLE bankroll_accounts (
  id                    INTEGER PRIMARY KEY,
  name                  TEXT    NOT NULL UNIQUE,  -- "bwin", "Live-Bankroll", "Home Games"
  platform_id           INTEGER REFERENCES poker_platforms(id),
  currency              TEXT    NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),  -- Phase 1: nur EUR
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  opening_date          TEXT    NOT NULL,         -- Stichtag des Anfangsbestands
  is_archived           INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sort_order            INTEGER NOT NULL DEFAULT 0,
  notes                 TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);

-- Zentrales Hauptbuch. JEDE Kontostandsänderung ist genau eine Zeile.
-- Kontostand = opening_balance_cents + SUM(amount_cents).
CREATE TABLE bankroll_transactions (
  id                    INTEGER PRIMARY KEY,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  occurred_at           TEXT    NOT NULL,
  kind                  TEXT    NOT NULL CHECK (kind IN (
                          'deposit',          -- Einzahlung            (+)  Cashflow
                          'withdrawal',       -- Auszahlung            (-)  Cashflow
                          'transfer_out',     -- Transfer abgehend     (-)  neutral
                          'transfer_in',      -- Transfer eingehend    (+)  neutral
                          'poker_result',     -- Brutto-Pokerergebnis  (+/-)
                          'rake',             -- separat belasteter Rake (-), z. B. Time Charge
                          'tournament_fee',   -- Turniergebühr         (-)
                          'other_fee',        -- sonstige Gebühr       (-)
                          'bonus',            -- Bonus/Rakeback        (+)  separat ausgewiesen
                          'correction'        -- manuelle Korrektur    (+/-) mit Pflichtbegründung
                        )),
  amount_cents          INTEGER NOT NULL CHECK (amount_cents <> 0),
  description           TEXT,
  transfer_group_id     TEXT,                 -- UUID; verbindet transfer_out und transfer_in
  game_session_id       INTEGER REFERENCES game_sessions(id) ON DELETE RESTRICT,
  tournament_entry_id   INTEGER REFERENCES tournament_entries(id) ON DELETE RESTRICT,
  origin                TEXT    NOT NULL CHECK (origin IN ('manual','derived','reconciliation')),
                          -- derived = automatisch aus Session/Turnier erzeugt, nur über die Quelle änderbar
  correction_reason     TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  -- Vorzeichenregeln
  CHECK (kind NOT IN ('deposit','transfer_in','bonus') OR amount_cents > 0),
  CHECK (kind NOT IN ('withdrawal','transfer_out','rake','tournament_fee','other_fee') OR amount_cents < 0),
  CHECK (kind NOT IN ('transfer_out','transfer_in') OR transfer_group_id IS NOT NULL),
  CHECK (kind <> 'correction' OR correction_reason IS NOT NULL),
  CHECK (NOT (game_session_id IS NOT NULL AND tournament_entry_id IS NOT NULL))
);
CREATE INDEX idx_tx_account_time ON bankroll_transactions(account_id, occurred_at);
CREATE INDEX idx_tx_kind_time    ON bankroll_transactions(kind, occurred_at);
CREATE INDEX idx_tx_transfer     ON bankroll_transactions(transfer_group_id);
CREATE INDEX idx_tx_session      ON bankroll_transactions(game_session_id);
CREATE INDEX idx_tx_tentry       ON bankroll_transactions(tournament_entry_id);
-- Invariante (im Service + Test erzwungen): je transfer_group_id genau 2 Zeilen, Summe = 0.

-- Kontostandsabgleich: tatsächlicher Plattform-Kontostand vs. berechneter Stand.
CREATE TABLE balance_snapshots (
  id                    INTEGER PRIMARY KEY,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  observed_at           TEXT    NOT NULL,
  observed_balance_cents INTEGER NOT NULL,
  computed_balance_cents INTEGER NOT NULL,   -- Stand laut Ledger zum Zeitpunkt
  correction_tx_id      INTEGER REFERENCES bankroll_transactions(id),
  note                  TEXT,
  created_at            TEXT    NOT NULL
);

CREATE TABLE bankroll_thresholds (
  id                    INTEGER PRIMARY KEY,
  account_id            INTEGER REFERENCES bankroll_accounts(id) ON DELETE CASCADE, -- NULL = Gesamtbankroll
  min_balance_cents     INTEGER NOT NULL,
  is_active             INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
CREATE UNIQUE INDEX uq_threshold_account ON bankroll_thresholds(COALESCE(account_id, 0));

-- ---------------------------------------------------------------------
-- 4. Sessions
-- ---------------------------------------------------------------------
-- Übergeordnete Session (z. B. "Pokerabend 01.12.2026")
CREATE TABLE parent_sessions (
  id                    INTEGER PRIMARY KEY,
  session_date          TEXT    NOT NULL,     -- lokales Datum (Europe/Berlin), maßgeblich für "Gewinn nach Tag"
  title                 TEXT,
  started_at            TEXT,                 -- aus Kind-Spielen abgeleitet oder manuell
  ended_at              TEXT,
  notes                 TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
CREATE INDEX idx_parent_sessions_date ON parent_sessions(session_date);

-- Einzelnes Cashgame (ein Tisch bzw. ein Limit innerhalb der Parent-Session)
CREATE TABLE game_sessions (
  id                    INTEGER PRIMARY KEY,
  parent_session_id     INTEGER NOT NULL REFERENCES parent_sessions(id) ON DELETE RESTRICT,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  variant_id            INTEGER NOT NULL REFERENCES poker_variants(id),
  format_id             INTEGER NOT NULL REFERENCES game_formats(id),   -- category = 'cash'
  small_blind_cents     INTEGER NOT NULL CHECK (small_blind_cents > 0),
  big_blind_cents       INTEGER NOT NULL CHECK (big_blind_cents > 0),
  ante_cents            INTEGER NOT NULL DEFAULT 0,
  limit_label           TEXT,                 -- "NL10", "PLO25", "1/2 live"
  table_size            INTEGER CHECK (table_size BETWEEN 2 AND 10),     -- max. Sitze (6-max, 9-max)
  avg_players           REAL,                 -- Ø Gegneranzahl+1 (statistisch, kein Geld)
  table_name            TEXT,
  started_at            TEXT,
  ended_at              TEXT,
  duration_minutes      INTEGER CHECK (duration_minutes >= 0),
  hands_count           INTEGER CHECK (hands_count >= 0),
  -- Ergebnis: aus session_movements abgeleitet ODER manuell erfasst
  result_cents          INTEGER,              -- Tischergebnis (Cashouts - Buy-ins), Rake ist darin bereits enthalten
  rake_attributed_cents INTEGER,              -- informativ: im Ergebnis bereits enthaltener Rake (NICHT nochmals abziehen)
  fees_charged_cents    INTEGER NOT NULL DEFAULT 0 CHECK (fees_charged_cents >= 0), -- separat belastet (z. B. Time Charge)
  data_status           TEXT    NOT NULL CHECK (data_status IN ('complete','incomplete','manual')),
  incomplete_reason     TEXT,
  source                TEXT    NOT NULL CHECK (source IN ('manual','import')),
  manually_edited       INTEGER NOT NULL DEFAULT 0 CHECK (manually_edited IN (0,1)),
  notes                 TEXT,
  version               INTEGER NOT NULL DEFAULT 1,   -- optimistisches Locking
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  CHECK (data_status <> 'incomplete' OR incomplete_reason IS NOT NULL)
);
CREATE INDEX idx_gs_parent   ON game_sessions(parent_session_id);
CREATE INDEX idx_gs_filter   ON game_sessions(platform_id, variant_id, big_blind_cents, started_at);

-- Geldbewegungen am Tisch: Buy-in, Rebuy, Nachkauf (Top-up), Cashout
CREATE TABLE session_movements (
  id                    INTEGER PRIMARY KEY,
  game_session_id       INTEGER NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  kind                  TEXT    NOT NULL CHECK (kind IN ('buyin','rebuy','topup','cashout')),
  amount_cents          INTEGER NOT NULL CHECK (amount_cents > 0),
  occurred_at           TEXT,
  created_at            TEXT    NOT NULL
);

-- ---------------------------------------------------------------------
-- 5. Turniere
-- ---------------------------------------------------------------------
-- Turnier-Definition (was angeboten wurde)
CREATE TABLE tournaments (
  id                       INTEGER PRIMARY KEY,
  platform_id              INTEGER NOT NULL REFERENCES poker_platforms(id),
  platform_tournament_id   TEXT,              -- ID laut Plattform (Duplikatschlüssel bei Import)
  name                     TEXT    NOT NULL,
  variant_id               INTEGER NOT NULL REFERENCES poker_variants(id),
  format_id                INTEGER NOT NULL REFERENCES game_formats(id), -- MTT / SNG / SPIN
  buyin_cents              INTEGER NOT NULL CHECK (buyin_cents >= 0),     -- Preisgeldanteil (inkl. Bounty-Anteil)
  bounty_part_cents        INTEGER NOT NULL DEFAULT 0 CHECK (bounty_part_cents >= 0), -- davon Bounty-Anteil (info)
  fee_cents                INTEGER NOT NULL CHECK (fee_cents >= 0),       -- Turniergebühr/Rake
  table_size               INTEGER CHECK (table_size BETWEEN 2 AND 10),
  is_knockout              INTEGER NOT NULL DEFAULT 0 CHECK (is_knockout IN (0,1)),
  starts_at                TEXT,
  entrants                 INTEGER CHECK (entrants > 0),
  paid_places              INTEGER CHECK (paid_places >= 0),
  guarantee_cents          INTEGER,
  created_at               TEXT    NOT NULL,
  updated_at               TEXT    NOT NULL
);
CREATE UNIQUE INDEX uq_tournament_platform_id
  ON tournaments(platform_id, platform_tournament_id) WHERE platform_tournament_id IS NOT NULL;

-- Eigene Teilnahme an einem Turnier
CREATE TABLE tournament_entries (
  id                    INTEGER PRIMARY KEY,
  tournament_id         INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE RESTRICT,
  parent_session_id     INTEGER NOT NULL REFERENCES parent_sessions(id) ON DELETE RESTRICT,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  status                TEXT    NOT NULL CHECK (status IN ('registered','running','finished','cancelled')),
  started_at            TEXT,
  ended_at              TEXT,
  duration_minutes      INTEGER CHECK (duration_minutes >= 0),
  finish_position       INTEGER CHECK (finish_position > 0),
  is_itm                INTEGER CHECK (is_itm IN (0,1)),  -- bezahlter Platz (Bounties allein zählen NICHT als ITM)
  spin_multiplier       REAL,                 -- nur Spin & Go (informativ)
  hands_count           INTEGER CHECK (hands_count >= 0),
  data_status           TEXT    NOT NULL CHECK (data_status IN ('complete','incomplete','manual')),
  incomplete_reason     TEXT,
  source                TEXT    NOT NULL CHECK (source IN ('manual','import')),
  manually_edited       INTEGER NOT NULL DEFAULT 0 CHECK (manually_edited IN (0,1)),
  notes                 TEXT,
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
CREATE INDEX idx_te_tournament ON tournament_entries(tournament_id);
CREATE INDEX idx_te_parent     ON tournament_entries(parent_session_id);

-- Alle Geldpositionen einer Teilnahme als Einzelposten.
-- Investition = SUM(stake_cents + fee_cents) der Posten buyin/reentry/rebuy/addon
-- Rückfluss    = SUM(stake_cents) der Posten prize/bounty
CREATE TABLE tournament_entry_items (
  id                    INTEGER PRIMARY KEY,
  tournament_entry_id   INTEGER NOT NULL REFERENCES tournament_entries(id) ON DELETE CASCADE,
  kind                  TEXT    NOT NULL CHECK (kind IN ('buyin','reentry','rebuy','addon','prize','bounty')),
  stake_cents           INTEGER NOT NULL CHECK (stake_cents >= 0),   -- Einsatz- bzw. Auszahlungsbetrag
  fee_cents             INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  occurred_at           TEXT,
  created_at            TEXT    NOT NULL,
  CHECK (kind NOT IN ('prize','bounty') OR fee_cents = 0)
);
CREATE INDEX idx_tei_entry ON tournament_entry_items(tournament_entry_id);

-- ---------------------------------------------------------------------
-- 6. Nachvollziehbarkeit: Import-Originale & Änderungsprotokoll
-- ---------------------------------------------------------------------
-- Unveränderlicher Original-Datensatz eines importierten Objekts.
CREATE TABLE import_records (
  id                    INTEGER PRIMARY KEY,
  entity_type           TEXT    NOT NULL CHECK (entity_type IN ('game_session','tournament','tournament_entry','bankroll_transaction')),
  entity_id             INTEGER NOT NULL,
  import_file_id        INTEGER NOT NULL REFERENCES import_files(id),
  adapter_key           TEXT    NOT NULL,
  adapter_version       TEXT    NOT NULL,
  natural_key           TEXT    NOT NULL,     -- z. B. 'bwin:tournament:123456:entry:1'
  original_json         TEXT    NOT NULL,     -- geparster Originalzustand, wird nie verändert
  imported_at           TEXT    NOT NULL,
  conflict_status       TEXT    NOT NULL DEFAULT 'none'
                          CHECK (conflict_status IN ('none','pending_review','kept_manual','accepted_import'))
);
CREATE UNIQUE INDEX uq_import_records_key ON import_records(adapter_key, natural_key, import_file_id);
CREATE INDEX idx_import_records_entity ON import_records(entity_type, entity_id);

CREATE TABLE audit_log (
  id                    INTEGER PRIMARY KEY,
  entity_type           TEXT    NOT NULL,
  entity_id             INTEGER NOT NULL,
  action                TEXT    NOT NULL CHECK (action IN ('create','update','delete','restore')),
  changed_at            TEXT    NOT NULL,
  actor                 TEXT    NOT NULL CHECK (actor IN ('user','import','system')),
  diff_json             TEXT    NOT NULL,     -- {"feld": {"alt": .., "neu": ..}}
  reason                TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id, changed_at);

-- ---------------------------------------------------------------------
-- 7. Import-System
-- ---------------------------------------------------------------------
CREATE TABLE import_jobs (
  id                    INTEGER PRIMARY KEY,
  channel               TEXT    NOT NULL CHECK (channel IN ('upload','agent','paste','csv','xlsx','reprocess')),
  api_token_id          INTEGER REFERENCES api_tokens(id),
  status                TEXT    NOT NULL CHECK (status IN ('queued','running','done','done_with_errors','failed')),
  started_at            TEXT    NOT NULL,
  finished_at           TEXT,
  stats_json            TEXT                  -- {"files":3,"hands_new":120,"hands_dup":40,...}
);

CREATE TABLE import_files (
  id                    INTEGER PRIMARY KEY,
  import_job_id         INTEGER NOT NULL REFERENCES import_jobs(id),
  sha256                TEXT    NOT NULL UNIQUE,   -- inhaltsbasierte Duplikaterkennung auf Dateiebene
  original_name         TEXT    NOT NULL,
  client_path           TEXT,                      -- Pfad auf dem Windows-PC (nur Info)
  size_bytes            INTEGER NOT NULL,
  stored_path           TEXT    NOT NULL,          -- relativ zu /data/files, schreibgeschützt abgelegt
  detected_type         TEXT,                      -- 'text/plain', 'csv', 'xlsx', ...
  adapter_key           TEXT,                      -- erkannte Quelle oder NULL
  status                TEXT    NOT NULL CHECK (status IN ('received','stored_only','parsed','partially_parsed','failed','superseded')),
  supersedes_file_id    INTEGER REFERENCES import_files(id),  -- neuere Version einer wachsenden Datei
  received_at           TEXT    NOT NULL,
  processed_at          TEXT
);
CREATE INDEX idx_import_files_status ON import_files(status);

CREATE TABLE import_errors (
  id                    INTEGER PRIMARY KEY,
  import_file_id        INTEGER REFERENCES import_files(id),
  import_job_id         INTEGER NOT NULL REFERENCES import_jobs(id),
  occurred_at           TEXT    NOT NULL,
  stage                 TEXT    NOT NULL CHECK (stage IN ('receive','detect','identify','validate','parse','map','dedupe','store','assign')),
  code                  TEXT    NOT NULL,          -- maschinenlesbar, z. B. 'UNKNOWN_FORMAT'
  message               TEXT    NOT NULL,          -- deutsch, für die Fehlerliste
  details_json          TEXT,
  retry_count           INTEGER NOT NULL DEFAULT 0,
  resolved_at           TEXT,
  resolution            TEXT CHECK (resolution IN ('reimported','ignored_by_user','obsolete'))
);
CREATE INDEX idx_import_errors_open ON import_errors(resolved_at);

-- Rohhände (Phase 1: nur speichern; Phase 2: in hands normalisieren)
CREATE TABLE raw_hand_histories (
  id                    INTEGER PRIMARY KEY,
  import_file_id        INTEGER NOT NULL REFERENCES import_files(id),
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  platform_hand_id      TEXT,                     -- Hand-ID laut Plattform, sofern bekannt
  text_sha256           TEXT    NOT NULL,         -- Hash des normalisierten Handtexts (Fallback-Schlüssel)
  raw_text              TEXT    NOT NULL,
  played_at             TEXT,
  parse_status          TEXT    NOT NULL DEFAULT 'stored' CHECK (parse_status IN ('stored','parsed','failed')),
  created_at            TEXT    NOT NULL
);
CREATE UNIQUE INDEX uq_raw_hand_platform_id
  ON raw_hand_histories(platform_id, platform_hand_id) WHERE platform_hand_id IS NOT NULL;
CREATE UNIQUE INDEX uq_raw_hand_text ON raw_hand_histories(platform_id, text_sha256);

-- ---------------------------------------------------------------------
-- 8. Ziele
-- ---------------------------------------------------------------------
CREATE TABLE goals (
  id                    INTEGER PRIMARY KEY,
  title                 TEXT    NOT NULL,
  goal_type             TEXT    NOT NULL CHECK (goal_type IN (
                          'play_time_minutes',  -- automatisch berechnet
                          'hands_played',       -- automatisch
                          'tournaments_played', -- automatisch
                          'net_profit_cents',   -- automatisch
                          'custom'              -- manueller Fortschritt
                        )),
  period_start_date     TEXT    NOT NULL,
  period_end_date       TEXT    NOT NULL,
  target_value          INTEGER NOT NULL,
  unit_label            TEXT,                 -- nur für 'custom', z. B. "Videos"
  filter_json           TEXT,                 -- optional: {"platform_ids":[1],"format":"cash"}
  is_archived           INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  CHECK (period_end_date >= period_start_date)
);

-- Nur für 'custom'-Ziele: manuelle Fortschrittseinträge. Automatische Ziele werden live berechnet.
CREATE TABLE goal_progress (
  id                    INTEGER PRIMARY KEY,
  goal_id               INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  recorded_at           TEXT    NOT NULL,
  value_delta           INTEGER NOT NULL,
  note                  TEXT
);

-- ---------------------------------------------------------------------
-- 9. Backup & Einstellungen
-- ---------------------------------------------------------------------
CREATE TABLE backup_jobs (
  id                    INTEGER PRIMARY KEY,
  trigger               TEXT    NOT NULL CHECK (trigger IN ('scheduled','manual','pre_restore','pre_migration')),
  status                TEXT    NOT NULL CHECK (status IN ('running','ok','failed')),
  started_at            TEXT    NOT NULL,
  finished_at           TEXT,
  file_name             TEXT,
  size_bytes            INTEGER,
  sha256                TEXT,
  verified_at           TEXT,                 -- Integritätsprüfung erfolgreich
  remote_status         TEXT    NOT NULL DEFAULT 'pending'
                          CHECK (remote_status IN ('pending','uploaded','failed','disabled')),
  remote_item_id        TEXT,
  remote_uploaded_at    TEXT,
  error_message         TEXT,
  deleted_local_at      TEXT,
  deleted_remote_at     TEXT
);

CREATE TABLE app_settings (
  key                   TEXT PRIMARY KEY,     -- 'backup.time', 'backup.retention_days', 'ui.default_period', ...
  value_json            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
-- Geheimnisse (OneDrive-Refresh-Token, Sitzungsschlüssel) liegen NICHT hier,
-- sondern in /data/secrets/secrets.db (eigene Datei, nie Teil eines App-Backups).

-- =====================================================================
-- PHASE 2 – Handanalyse (Entwurf, wird erst in Ausbaustufe 2 migriert)
-- =====================================================================
CREATE TABLE positions (
  code                  TEXT PRIMARY KEY,     -- 'BTN','SB','BB','UTG','UTG1','MP','HJ','CO'
  name                  TEXT NOT NULL,
  sort_order            INTEGER NOT NULL
);

CREATE TABLE players (
  id                    INTEGER PRIMARY KEY,
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  screen_name           TEXT    NOT NULL,     -- ggf. anonymisiert ("Player 3") – dann nicht sessionübergreifend
  is_anonymous          INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0,1)),
  is_hero               INTEGER NOT NULL DEFAULT 0 CHECK (is_hero IN (0,1)),
  UNIQUE (platform_id, screen_name)
);

CREATE TABLE hands (
  id                    INTEGER PRIMARY KEY,
  raw_hand_history_id   INTEGER NOT NULL UNIQUE REFERENCES raw_hand_histories(id),
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  platform_hand_id      TEXT,
  game_session_id       INTEGER REFERENCES game_sessions(id),
  tournament_entry_id   INTEGER REFERENCES tournament_entries(id),
  variant_id            INTEGER NOT NULL REFERENCES poker_variants(id),
  played_at             TEXT    NOT NULL,
  table_name            TEXT,
  table_size            INTEGER,
  players_dealt         INTEGER NOT NULL,
  small_blind           INTEGER NOT NULL,     -- Cash: Cent; Turnier: Chips
  big_blind             INTEGER NOT NULL,
  ante                  INTEGER NOT NULL DEFAULT 0,
  amount_unit           TEXT    NOT NULL CHECK (amount_unit IN ('cents','chips')),
  button_seat           INTEGER,
  board                 TEXT,                 -- 'AhKd7c 2s 9h'
  total_pot             INTEGER,
  rake                  INTEGER,              -- informativ (im Ergebnis enthalten)
  hero_player_id        INTEGER REFERENCES players(id),
  hero_position         TEXT REFERENCES positions(code),
  hero_net              INTEGER,              -- Netto der Hand (nach Rake)
  went_to_showdown      INTEGER CHECK (went_to_showdown IN (0,1))
);
CREATE INDEX idx_hands_filter ON hands(platform_id, variant_id, big_blind, played_at);

CREATE TABLE hand_players (
  id                    INTEGER PRIMARY KEY,
  hand_id               INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  player_id             INTEGER NOT NULL REFERENCES players(id),
  seat                  INTEGER NOT NULL,
  position              TEXT REFERENCES positions(code),
  starting_stack        INTEGER NOT NULL,
  hole_cards            TEXT,
  net_amount            INTEGER,
  went_to_showdown      INTEGER CHECK (went_to_showdown IN (0,1)),
  won_at_showdown       INTEGER CHECK (won_at_showdown IN (0,1)),
  UNIQUE (hand_id, seat)
);

CREATE TABLE hand_streets (
  hand_id               INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  street                TEXT    NOT NULL CHECK (street IN ('preflop','flop','turn','river','showdown')),
  board_cards           TEXT,
  pot_at_start          INTEGER,
  players_at_start      INTEGER,
  PRIMARY KEY (hand_id, street)
);

CREATE TABLE hand_actions (
  id                    INTEGER PRIMARY KEY,
  hand_id               INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  seq                   INTEGER NOT NULL,
  street                TEXT    NOT NULL CHECK (street IN ('preflop','flop','turn','river')),
  hand_player_id        INTEGER NOT NULL REFERENCES hand_players(id),
  action                TEXT    NOT NULL CHECK (action IN ('post_sb','post_bb','post_ante','post','fold','check','call','bet','raise')),
  amount                INTEGER,
  to_amount             INTEGER,              -- bei raise: Gesamthöhe
  is_all_in             INTEGER NOT NULL DEFAULT 0 CHECK (is_all_in IN (0,1)),
  UNIQUE (hand_id, seq)
);

-- Vorberechnete Aggregate (werden aus hand_actions neu aufgebaut, nie manuell gepflegt)
CREATE TABLE opponent_stats (
  player_id             INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  variant_id            INTEGER NOT NULL REFERENCES poker_variants(id),
  format_category       TEXT    NOT NULL CHECK (format_category IN ('cash','tournament')),
  hands                 INTEGER NOT NULL,
  vpip_opps INTEGER NOT NULL, vpip_hits INTEGER NOT NULL,
  pfr_opps  INTEGER NOT NULL, pfr_hits  INTEGER NOT NULL,
  three_bet_opps INTEGER NOT NULL, three_bet_hits INTEGER NOT NULL,
  -- weitere Zähler (WTSD, W$SD, AF, C-Bet, Fold to 3-Bet ...) in Phase 2
  updated_at            TEXT    NOT NULL,
  PRIMARY KEY (player_id, variant_id, format_category)
);

CREATE TABLE hand_tags (
  id                    INTEGER PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  color                 TEXT
);
CREATE TABLE hand_tag_links (
  hand_id               INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  tag_id                INTEGER NOT NULL REFERENCES hand_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (hand_id, tag_id)
);
CREATE TABLE hand_notes (
  id                    INTEGER PRIMARY KEY,
  hand_id               INTEGER NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  body                  TEXT    NOT NULL,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
