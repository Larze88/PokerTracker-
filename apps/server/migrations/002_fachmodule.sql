-- 002_fachmodule: Bankroll-Ledger, Sessions, Turniere, Import, Ziele, Backups, Änderungsprotokoll
-- Konventionen siehe docs/03-datenmodell.md und docs/04-finanzkonzept.md.

-- Geräte-Tokens: mehrere Berechtigungen je Token (Upload + Backup-Abholung)
ALTER TABLE api_tokens ADD COLUMN scopes TEXT NOT NULL DEFAULT 'agent_upload,backup_pull';

-- ---------------------------------------------------------------------
-- Bankroll
-- ---------------------------------------------------------------------
CREATE TABLE bankroll_accounts (
  id                    INTEGER PRIMARY KEY,
  name                  TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  platform_id           INTEGER REFERENCES poker_platforms(id),
  currency              TEXT    NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  opening_date          TEXT    NOT NULL,
  is_archived           INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  sort_order            INTEGER NOT NULL DEFAULT 0,
  notes                 TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);

CREATE TABLE bankroll_transactions (
  id                    INTEGER PRIMARY KEY,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  occurred_at           TEXT    NOT NULL,
  kind                  TEXT    NOT NULL CHECK (kind IN (
                          'deposit','withdrawal','transfer_out','transfer_in','poker_result',
                          'rake','tournament_fee','other_fee','bonus','correction')),
  amount_cents          INTEGER NOT NULL CHECK (amount_cents <> 0),
  description           TEXT,
  transfer_group_id     TEXT,
  game_session_id       INTEGER REFERENCES game_sessions(id) ON DELETE RESTRICT,
  tournament_entry_id   INTEGER REFERENCES tournament_entries(id) ON DELETE RESTRICT,
  origin                TEXT    NOT NULL CHECK (origin IN ('manual','derived','reconciliation','import')),
  correction_reason     TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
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

CREATE TABLE balance_snapshots (
  id                     INTEGER PRIMARY KEY,
  account_id             INTEGER NOT NULL REFERENCES bankroll_accounts(id) ON DELETE CASCADE,
  observed_at            TEXT    NOT NULL,
  observed_balance_cents INTEGER NOT NULL,
  computed_balance_cents INTEGER NOT NULL,
  correction_tx_id       INTEGER REFERENCES bankroll_transactions(id) ON DELETE SET NULL,
  note                   TEXT,
  created_at             TEXT    NOT NULL
);

CREATE TABLE bankroll_thresholds (
  id                    INTEGER PRIMARY KEY,
  account_id            INTEGER REFERENCES bankroll_accounts(id) ON DELETE CASCADE,
  min_balance_cents     INTEGER NOT NULL,
  is_active             INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
CREATE UNIQUE INDEX uq_threshold_account ON bankroll_thresholds(COALESCE(account_id, 0));

-- ---------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------
CREATE TABLE parent_sessions (
  id                    INTEGER PRIMARY KEY,
  session_date          TEXT    NOT NULL,
  title                 TEXT,
  notes                 TEXT,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL
);
CREATE INDEX idx_parent_sessions_date ON parent_sessions(session_date);

CREATE TABLE game_sessions (
  id                    INTEGER PRIMARY KEY,
  parent_session_id     INTEGER NOT NULL REFERENCES parent_sessions(id) ON DELETE RESTRICT,
  account_id            INTEGER NOT NULL REFERENCES bankroll_accounts(id),
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  variant_id            INTEGER NOT NULL REFERENCES poker_variants(id),
  format_id             INTEGER NOT NULL REFERENCES game_formats(id),
  small_blind_cents     INTEGER NOT NULL CHECK (small_blind_cents > 0),
  big_blind_cents       INTEGER NOT NULL CHECK (big_blind_cents > 0),
  ante_cents            INTEGER NOT NULL DEFAULT 0 CHECK (ante_cents >= 0),
  limit_label           TEXT    NOT NULL,
  table_size            INTEGER CHECK (table_size BETWEEN 2 AND 10),
  table_name            TEXT,
  started_at            TEXT,
  ended_at              TEXT,
  duration_minutes      INTEGER CHECK (duration_minutes >= 0),
  hands_count           INTEGER CHECK (hands_count >= 0),
  result_cents          INTEGER,
  rake_attributed_cents INTEGER CHECK (rake_attributed_cents >= 0),
  fees_charged_cents    INTEGER NOT NULL DEFAULT 0 CHECK (fees_charged_cents >= 0),
  data_status           TEXT    NOT NULL CHECK (data_status IN ('complete','incomplete','manual')),
  incomplete_reason     TEXT,
  source                TEXT    NOT NULL CHECK (source IN ('manual','import')),
  manually_edited       INTEGER NOT NULL DEFAULT 0 CHECK (manually_edited IN (0,1)),
  notes                 TEXT,
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  CHECK (data_status <> 'incomplete' OR incomplete_reason IS NOT NULL),
  CHECK (data_status = 'incomplete' OR result_cents IS NOT NULL),
  CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX idx_gs_parent ON game_sessions(parent_session_id);
CREATE INDEX idx_gs_filter ON game_sessions(platform_id, variant_id, big_blind_cents, started_at);

CREATE TABLE session_movements (
  id                    INTEGER PRIMARY KEY,
  game_session_id       INTEGER NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  kind                  TEXT    NOT NULL CHECK (kind IN ('buyin','rebuy','topup','cashout')),
  amount_cents          INTEGER NOT NULL CHECK (amount_cents >= 0),
  occurred_at           TEXT,
  created_at            TEXT    NOT NULL,
  CHECK (kind = 'cashout' OR amount_cents > 0)
);
CREATE INDEX idx_sm_session ON session_movements(game_session_id);

-- ---------------------------------------------------------------------
-- Turniere
-- ---------------------------------------------------------------------
CREATE TABLE tournaments (
  id                       INTEGER PRIMARY KEY,
  platform_id              INTEGER NOT NULL REFERENCES poker_platforms(id),
  platform_tournament_id   TEXT,
  name                     TEXT    NOT NULL,
  variant_id               INTEGER NOT NULL REFERENCES poker_variants(id),
  format_id                INTEGER NOT NULL REFERENCES game_formats(id),
  buyin_cents              INTEGER NOT NULL CHECK (buyin_cents >= 0),
  bounty_part_cents        INTEGER NOT NULL DEFAULT 0 CHECK (bounty_part_cents >= 0),
  fee_cents                INTEGER NOT NULL CHECK (fee_cents >= 0),
  table_size               INTEGER CHECK (table_size BETWEEN 2 AND 10),
  is_knockout              INTEGER NOT NULL DEFAULT 0 CHECK (is_knockout IN (0,1)),
  starts_at                TEXT,
  entrants                 INTEGER CHECK (entrants > 0),
  paid_places              INTEGER CHECK (paid_places >= 0),
  guarantee_cents          INTEGER CHECK (guarantee_cents >= 0),
  created_at               TEXT    NOT NULL,
  updated_at               TEXT    NOT NULL,
  CHECK (bounty_part_cents <= buyin_cents)
);
CREATE UNIQUE INDEX uq_tournament_platform_id
  ON tournaments(platform_id, platform_tournament_id) WHERE platform_tournament_id IS NOT NULL;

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
  is_itm                INTEGER NOT NULL DEFAULT 0 CHECK (is_itm IN (0,1)),
  spin_multiplier       REAL CHECK (spin_multiplier > 0),
  hands_count           INTEGER CHECK (hands_count >= 0),
  data_status           TEXT    NOT NULL CHECK (data_status IN ('complete','incomplete','manual')),
  incomplete_reason     TEXT,
  source                TEXT    NOT NULL CHECK (source IN ('manual','import')),
  manually_edited       INTEGER NOT NULL DEFAULT 0 CHECK (manually_edited IN (0,1)),
  notes                 TEXT,
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX idx_te_tournament ON tournament_entries(tournament_id);
CREATE INDEX idx_te_parent     ON tournament_entries(parent_session_id);

CREATE TABLE tournament_entry_items (
  id                    INTEGER PRIMARY KEY,
  tournament_entry_id   INTEGER NOT NULL REFERENCES tournament_entries(id) ON DELETE CASCADE,
  kind                  TEXT    NOT NULL CHECK (kind IN ('buyin','reentry','rebuy','addon','prize','bounty')),
  stake_cents           INTEGER NOT NULL CHECK (stake_cents >= 0),
  fee_cents             INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  occurred_at           TEXT,
  created_at            TEXT    NOT NULL,
  CHECK (kind NOT IN ('prize','bounty') OR fee_cents = 0)
);
CREATE INDEX idx_tei_entry ON tournament_entry_items(tournament_entry_id);

-- ---------------------------------------------------------------------
-- Nachvollziehbarkeit
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  id                    INTEGER PRIMARY KEY,
  entity_type           TEXT    NOT NULL,
  entity_id             INTEGER NOT NULL,
  action                TEXT    NOT NULL CHECK (action IN ('create','update','delete','restore')),
  changed_at            TEXT    NOT NULL,
  actor                 TEXT    NOT NULL CHECK (actor IN ('user','import','system')),
  diff_json             TEXT    NOT NULL,
  reason                TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id, changed_at);

-- ---------------------------------------------------------------------
-- Import
-- ---------------------------------------------------------------------
CREATE TABLE import_jobs (
  id                    INTEGER PRIMARY KEY,
  channel               TEXT    NOT NULL CHECK (channel IN ('upload','agent','paste','reprocess')),
  api_token_id          INTEGER REFERENCES api_tokens(id) ON DELETE SET NULL,
  status                TEXT    NOT NULL CHECK (status IN ('running','done','done_with_errors','failed')),
  started_at            TEXT    NOT NULL,
  finished_at           TEXT,
  stats_json            TEXT
);

CREATE TABLE import_files (
  id                    INTEGER PRIMARY KEY,
  import_job_id         INTEGER NOT NULL REFERENCES import_jobs(id),
  sha256                TEXT    NOT NULL UNIQUE,
  original_name         TEXT    NOT NULL,
  client_path           TEXT,
  size_bytes            INTEGER NOT NULL,
  stored_path           TEXT    NOT NULL,
  detected_type         TEXT,
  adapter_key           TEXT,
  status                TEXT    NOT NULL CHECK (status IN ('received','stored_only','parsed','partially_parsed','failed','superseded')),
  supersedes_file_id    INTEGER REFERENCES import_files(id),
  stats_json            TEXT,
  received_at           TEXT    NOT NULL,
  processed_at          TEXT
);
CREATE INDEX idx_import_files_status ON import_files(status);
CREATE INDEX idx_import_files_client_path ON import_files(client_path);

CREATE TABLE import_errors (
  id                    INTEGER PRIMARY KEY,
  import_file_id        INTEGER REFERENCES import_files(id),
  import_job_id         INTEGER NOT NULL REFERENCES import_jobs(id),
  occurred_at           TEXT    NOT NULL,
  stage                 TEXT    NOT NULL CHECK (stage IN ('receive','detect','identify','validate','parse','map','dedupe','store','assign')),
  code                  TEXT    NOT NULL,
  message               TEXT    NOT NULL,
  details_json          TEXT,
  retry_count           INTEGER NOT NULL DEFAULT 0,
  resolved_at           TEXT,
  resolution            TEXT CHECK (resolution IN ('reimported','ignored_by_user','obsolete'))
);
CREATE INDEX idx_import_errors_open ON import_errors(resolved_at);

-- Unveränderlicher Originalzustand je importiertem Objekt (ein Eintrag je natürlichem Schlüssel)
CREATE TABLE import_records (
  id                    INTEGER PRIMARY KEY,
  entity_type           TEXT    NOT NULL CHECK (entity_type IN ('game_session','tournament_entry','bankroll_transaction')),
  entity_id             INTEGER NOT NULL,
  adapter_key           TEXT    NOT NULL,
  adapter_version       TEXT    NOT NULL,
  natural_key           TEXT    NOT NULL,
  import_file_id        INTEGER NOT NULL REFERENCES import_files(id),
  original_json         TEXT    NOT NULL,
  latest_json           TEXT    NOT NULL,
  last_import_file_id   INTEGER NOT NULL REFERENCES import_files(id),
  imported_at           TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  conflict_status       TEXT    NOT NULL DEFAULT 'none'
                          CHECK (conflict_status IN ('none','pending_review','kept_manual','accepted_import'))
);
CREATE UNIQUE INDEX uq_import_records_key ON import_records(adapter_key, natural_key);
CREATE INDEX idx_import_records_entity ON import_records(entity_type, entity_id);

CREATE TABLE raw_hand_histories (
  id                    INTEGER PRIMARY KEY,
  import_file_id        INTEGER NOT NULL REFERENCES import_files(id),
  platform_id           INTEGER NOT NULL REFERENCES poker_platforms(id),
  platform_hand_id      TEXT,
  text_sha256           TEXT    NOT NULL,
  raw_text              TEXT    NOT NULL,
  played_at             TEXT,
  parse_status          TEXT    NOT NULL DEFAULT 'stored' CHECK (parse_status IN ('stored','parsed','failed')),
  created_at            TEXT    NOT NULL
);
CREATE UNIQUE INDEX uq_raw_hand_platform_id
  ON raw_hand_histories(platform_id, platform_hand_id) WHERE platform_hand_id IS NOT NULL;
CREATE UNIQUE INDEX uq_raw_hand_text ON raw_hand_histories(platform_id, text_sha256);

-- ---------------------------------------------------------------------
-- Ziele
-- ---------------------------------------------------------------------
CREATE TABLE goals (
  id                    INTEGER PRIMARY KEY,
  title                 TEXT    NOT NULL,
  goal_type             TEXT    NOT NULL CHECK (goal_type IN (
                          'play_time_minutes','hands_played','sessions_played','tournaments_played',
                          'net_profit_cents','custom')),
  period_start_date     TEXT    NOT NULL,
  period_end_date       TEXT    NOT NULL,
  target_value          INTEGER NOT NULL CHECK (target_value > 0),
  unit_label            TEXT,
  filter_json           TEXT,
  is_archived           INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  created_at            TEXT    NOT NULL,
  updated_at            TEXT    NOT NULL,
  CHECK (period_end_date >= period_start_date)
);

CREATE TABLE goal_progress (
  id                    INTEGER PRIMARY KEY,
  goal_id               INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  recorded_at           TEXT    NOT NULL,
  value_delta           INTEGER NOT NULL,
  note                  TEXT
);

-- ---------------------------------------------------------------------
-- Backups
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
  verified_at           TEXT,
  picked_up_at          TEXT,                 -- vom Windows-Agenten in den OneDrive-Ordner übernommen
  error_message         TEXT,
  deleted_at            TEXT
);
CREATE INDEX idx_backup_jobs_started ON backup_jobs(started_at);
