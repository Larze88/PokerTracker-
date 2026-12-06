-- 001_basis: Benutzer, Anmeldung, Einstellungen, Stammdaten
-- Konventionen siehe docs/03-datenmodell.md (Geld in Cent, Zeitpunkte ISO-8601 UTC).

CREATE TABLE users (
  id              INTEGER PRIMARY KEY,
  username        TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  last_login_at   TEXT,
  CHECK (id = 1)
);

CREATE TABLE auth_sessions (
  id              TEXT    PRIMARY KEY,   -- SHA-256 (hex) des Cookie-Tokens
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token      TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  last_seen_at    TEXT    NOT NULL,
  expires_at      TEXT    NOT NULL,      -- absolute Obergrenze
  user_agent      TEXT
);
CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);

CREATE TABLE login_attempts (
  id              INTEGER PRIMARY KEY,
  attempted_at    TEXT    NOT NULL,
  remote_addr     TEXT    NOT NULL,
  success         INTEGER NOT NULL CHECK (success IN (0,1))
);
CREATE INDEX idx_login_attempts_addr_time ON login_attempts(remote_addr, attempted_at);

CREATE TABLE api_tokens (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL,
  token_hash      TEXT    NOT NULL UNIQUE,
  token_prefix    TEXT    NOT NULL,
  scope           TEXT    NOT NULL CHECK (scope IN ('agent_upload','backup_pull')),
  created_at      TEXT    NOT NULL,
  last_used_at    TEXT,
  revoked_at      TEXT
);

CREATE TABLE app_settings (
  key             TEXT PRIMARY KEY,
  value_json      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE poker_platforms (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL UNIQUE,
  kind            TEXT    NOT NULL CHECK (kind IN ('online','live','home')),
  adapter_key     TEXT,
  adapter_enabled INTEGER NOT NULL DEFAULT 0 CHECK (adapter_enabled IN (0,1)),
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  notes           TEXT,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

CREATE TABLE poker_variants (
  id              INTEGER PRIMARY KEY,
  code            TEXT    NOT NULL UNIQUE,
  name            TEXT    NOT NULL,
  game_family     TEXT    NOT NULL CHECK (game_family IN ('holdem','omaha','other')),
  betting         TEXT    NOT NULL CHECK (betting IN ('no_limit','pot_limit','fixed_limit','mixed')),
  hole_cards      INTEGER NOT NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE game_formats (
  id              INTEGER PRIMARY KEY,
  code            TEXT    NOT NULL UNIQUE,
  name            TEXT    NOT NULL,
  category        TEXT    NOT NULL CHECK (category IN ('cash','tournament')),
  sort_order      INTEGER NOT NULL DEFAULT 0
);

INSERT INTO poker_variants (code, name, game_family, betting, hole_cards, sort_order) VALUES
  ('NLH', 'No Limit Hold''em', 'holdem', 'no_limit', 2, 10),
  ('PLO', 'Pot Limit Omaha',   'omaha',  'pot_limit', 4, 20);

INSERT INTO game_formats (code, name, category, sort_order) VALUES
  ('CASH', 'Cash Game',  'cash',       10),
  ('MTT',  'MTT',        'tournament', 20),
  ('SNG',  'Sit & Go',   'tournament', 30),
  ('SPIN', 'Spin & Go',  'tournament', 40);
